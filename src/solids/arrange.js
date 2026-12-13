import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { Composition } from './composition.js';
import { Shell } from './shell.js';
import { resolveNow } from './suggest.js';
import { TEMPLATES } from './polyhedra.js';
import { matchClosure } from './pieces.js';

// Arrange and Unfold.
//
// Arrange in Solid: every intact assembly is set down on the surface at its
// current tilt (moved straight down until its lowest point touches), and an
// assembly that would pass through another is first moved sideways, the
// least that clears it. Sizes, orientation and joins are untouched. The move
// is animated from where each assembly is.
//
// Unfold: "Single net" looks for one connected, overlap-free net per
// assembly (keeping the current one when it is; saying so, and leaving the
// assembly as it is, when none is found). "Multiple nets" splits an assembly
// where its net overlaps, with the fewest additional cuts found, keeping
// every panel; the pieces are then spread so none overlaps. Unfolding starts
// from where the assemblies are now.

const W = SolidsWorkspace.prototype;
const pairKey = (e) => e.uses.map((u) => `${u.panel.id}#${u.i}`).sort().join('|');
const isId = (m) => m.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9);
const CLOSE_TYPES = ['cube', 'tetra', 'octa', 'cubocta', 'icosa', 'dodeca'];

// ------------------------------------------------------ the motion (shift)

const stepAnim0 = W.stepAnim;
W.stepAnim = function (a, t) {
  if (a.kind !== 'shift') return stepAnim0.call(this, a, t);
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const rem = t >= 1 ? 0 : 1 - e;
  this.updateMatrices();
  if (rem > 0) {
    for (const it of a.items) {
      const p = this.shell.panelById.get(it.id);
      const m = p && this.meshes.get(p);
      if (m) m.group.matrix.premultiply(new THREE.Matrix4().makeTranslation(-it.d.x * rem, -it.d.y * rem, -it.d.z * rem));
    }
  }
};

const finishAnim0 = W.finishAnim;
W.finishAnim = function (a) {
  if (a.label !== 'shift') return finishAnim0.call(this, a);
  this.updateMatrices();
  this.afterMotion(false);
  this.checkOverlaps?.();
  this.refreshStyles();
  this.frameView?.(true);
  if (a.msg) this.app.toast(a.msg, 6000);
  this.app.notify?.();
};

// ------------------------------------------------------- Arrange in Solid

W.setDownAll = function () {
  const sh = this.shell;
  const before = this.snapshot();
  const tol = this.edgeLen * 1e-6;
  const ed = this.edgeLen;
  const start = new Map(sh.panels.map((p) => [p.id, p.centroid.clone().applyMatrix4(p.M)]));
  // Lowest first, so that what sits low is set down before what is above it.
  const objs = sh.pieces().map((c) => ({ ids: c.map((p) => p.id), low: this.lowestY(c) })).sort((a, b) => a.low - b.low);
  let down = 0, aside = 0;
  const stuck = [];
  for (const o of objs) {
    const comp = o.ids.map((id) => sh.panelById.get(id)).filter(Boolean);
    if (!comp.length) continue;
    const low = this.lowestY(comp);
    const job = this.moveStart(comp, new THREE.Vector3());
    const drop = new THREE.Matrix4().makeTranslation(0, -low, 0);
    const needs = Math.abs(low) > tol || !!this.snapProblem(job, new THREE.Matrix4());
    if (!needs) continue;
    let T = drop, shifted = false;
    let bad = this.snapProblem(job, drop);
    if (bad) {
      // The least sideways move that clears the others: rings outward, every direction.
      T = null;
      for (let r = 1; r <= 16 && !T; r++) {
        const cands = [];
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2 + 0.2;
          const T2 = new THREE.Matrix4().makeTranslation(Math.cos(a) * r * ed * 0.25, -low, Math.sin(a) * r * ed * 0.25);
          if (!this.snapProblem(job, T2)) cands.push(T2);
        }
        if (cands.length) T = cands[0];
      }
      shifted = !!T;
    }
    if (!T) { stuck.push(bad.replace(/^it /, '')); continue; }
    this.transformComponent(comp, T);
    if (shifted) aside++; else down++;
  }
  const moved = down + aside;
  if (!moved) {
    this.app.toast(`Everything already rests on the surface.${stuck.length ? ` ${stuck.length} object${stuck.length === 1 ? ' stays where it is: it' : 's stay where they are: they'} ${stuck[0]}, wherever it is moved.` : ''}`, 5000);
    this.app.notify?.();
    return;
  }
  this.pushHistory(before);
  // Animate from where each assembly was.
  const items = [];
  for (const p of sh.panels) {
    const s = start.get(p.id);
    if (!s) continue;
    const d = p.centroid.clone().applyMatrix4(p.M).sub(s);
    if (d.length() > 1e-9) items.push({ id: p.id, d });
  }
  const tail = stuck.length ? ` ${stuck.length} object${stuck.length === 1 ? ' stays where it is: it' : 's stay where they are: they'} ${stuck[0]}.` : '';
  const msg = `Set ${moved} object${moved === 1 ? '' : 's'} down on the surface, turned as ${moved === 1 ? 'it was' : 'they were'}${aside ? `; ${aside} moved sideways to clear ${aside === 1 ? 'another object' : 'others'}` : ''}. Sizes and joins are unchanged.${tail}`;
  if (items.length) { this.anim = { kind: 'shift', items, t: 0, dur: 0.9, label: 'shift', msg }; this.stepAnim(this.anim, 0); }
  else { this.app.toast(msg, 6000); this.app.notify?.(); }
};

// ---------------------------------------------------------------- Unfold

// The form of an object as a shell of its own (closed, when it is a net of a
// known solid), to search other layouts in.
W.unfoldSub = function (comp) {
  const sh = this.shell;
  const ids = new Set(comp.map((p) => p.id));
  let closed = null;
  if (this.restFlat(comp)) {
    // a net of a known solid unfolds from that solid; any other net built
    // from shapes lies flat as it was built (its own layout is its net)
    if (sh.hingeComponent(comp[0]).size !== comp.length) return { error: 'some faces are held only by cut edges' };
    const m = matchClosure(comp, CLOSE_TYPES, (p) => sh.worldPoly(p));
    if (m.reason) return { error: 'it does not fold into a known solid, so it has no other layout to try' };
    closed = new Map(comp.map((p) => [p.id, m.closed.get(p)]));
  }
  // (open forms unfold from their rest form too: a box with an opening has a net)
  const tc = new Composition();
  let maxId = 0;
  for (const pc of this.objectPieces(comp)) {
    const verts = (closed && closed.get(`${pc.id}:0`)) || pc.verts;
    tc.pieces.push({ id: pc.id, n: verts.length, kind: pc.kind, origin: pc.origin, verts: verts.map((v) => v.clone()) });
    maxId = Math.max(maxId, pc.id);
  }
  tc.nextId = maxId + 1;
  const sub = new Shell();
  sub.build(tc);
  // every face of the object once, and nothing else
  if (sub.panels.length !== comp.length || !comp.every((p) => sub.panelById.has(p.id))) return { error: 'some of its faces lie on top of one another' };
  const curKeys = new Set(sh.edges.filter((e) => e.uses.length === 2 && e.type === 'hinge' && e.uses.every((u) => ids.has(u.panel.id))).map(pairKey));
  const curSet = new Set(sub.edges.filter((e) => curKeys.has(pairKey(e))));
  const flatPose = (h) => {
    sub.setLayout(h);
    for (const p of sub.panels) p.M.identity();
    const F = sub.forest();
    sub.applyForest(F, sub.flatAngles(F));
    return F;
  };
  return { sub, ids, closed, curKeys, curSet, flatPose };
};

// What Unfold would do to one object, in `mode` ('auto' | 'single' | 'multiple').
// auto (the Unfold button): keep a layout that already unfolds without
// overlaps (cuts included); else look for one overlap-free single net; else
// split with the fewest additional cuts; else leave it, saying why.
// Returns { keep: true } (its hinge layout is fine), { hinges, cuts, pieces }
// (a layout to use) or { none: true, why }.
W.unfoldPlan = function (comp, mode, budgetMs) {
  const f = this.unfoldSub(comp);
  if (f.error) {
    // no closed form to search in: judge the layout it has, as it would lie
    // flat (not as it stands now)
    const self = this.flatPlan([comp]).self.length;
    const single = this.shell.hingeComponent(comp[0]).size === comp.length;
    if (mode !== 'single' || single) return { keep: true, flatSelf: self, why: f.error };
    return { none: true, why: self ? `its net overlaps itself and ${f.error}` : f.error };
  }
  const { sub, curSet, flatPose } = f;
  flatPose(curSet);
  const ov = sub.flatOverlaps();
  const okNow = ov.pairs === 0 && ov.loops === 0;
  const whole = sub.pieces().length;
  if (okNow && (mode !== 'single' || ov.pieces === 1) && (mode !== 'auto' || ov.pieces <= whole)) return { keep: true, pieces: ov.pieces };
  const keyOf = (h) => [...h].map(pairKey).sort().join(';');
  const near = (nets) => nets.slice().sort((a, b) => [...b].filter((e) => curSet.has(e)).length - [...a].filter((e) => curSet.has(e)).length)[0];
  const rootOf = (h) => { flatPose(h); const r = sub.forest().roots[0]; return r ? r.id : null; };
  const splitPlan = (ms) => {
    flatPose(curSet);
    const res = resolveNow(sub, { budgetMs: Math.max(150, ms), keep: 4 });
    const top = (res.suggestions || []).find((x) => x.valid);
    if (!top) return null;
    const Ms = new Map(sub.panels.map((p, i) => [p.id, top.Ms[i].clone()]));
    return { how: 'split', hinges: new Set(top.hinges), cuts: top.cuts.length, pieces: top.pieces, tried: res.nodes, ms: res.ms, Ms, sub, closed: f.closed, root: rootOf(new Set(top.hinges)) };
  };
  const singlePlan = (ms) => {
    const found = sub.findNets(24, Math.max(150, ms), 11);
    if (!found.nets.length) return { fail: found };
    const h = near(found.nets);
    flatPose(h);
    const Ms = new Map(sub.panels.map((p) => [p.id, p.M.clone()]));
    const root = sub.forest().roots[0];
    return { how: 'single', hinges: h, cuts: 0, pieces: 1, tried: found.tries, ms: found.ms, Ms, sub, closed: f.closed, root: root ? root.id : null };
  };
  // Seams: grow overlap-free pieces edge by edge, keeping an edge as a hinge
  // only while its piece stays free of overlaps. It always ends: at worst
  // every face is a piece of its own. Several orders are tried, and the one
  // with the fewest pieces is kept. The pieces lie face down side by side.
  const seamPlan = (ms) => {
    const now = () => performance.now();
    const t0 = now();
    const edges = this.unfoldTest === 'pieces' ? [] : sub.sharedEdges();
    const whole = sub.pieces().length;
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    let best = null;
    for (let k = 0; k < 60 && (k === 0 || now() - t0 < ms); k++) {
      const w = new Map(edges.map((e) => [e, (k ? rnd() : 0) - (sub.isCoplanar(e) ? 0.6 : 0)]));
      const order = edges.slice().sort((a, b) => w.get(a) - w.get(b));
      const uf = new Map(sub.panels.map((p) => [p, p]));
      const find = (p) => { while (uf.get(p) !== p) { uf.set(p, uf.get(uf.get(p))); p = uf.get(p); } return p; };
      const h = new Set();
      for (const e of order) {
        const a = find(e.uses[0].panel), b = find(e.uses[1].panel);
        if (a === b) continue;
        h.add(e);
        sub.setLayout(h);
        if (sub.flatOverlaps().pairs === 0) uf.set(a, b); else h.delete(e);
      }
      const n = new Set(sub.panels.map(find)).size;
      if (!best || n < best.n) best = { h, n };
      if (best.n <= whole) break;
    }
    const F = flatPose(best.h);
    // each piece face down, side by side in a row
    const pieces = sub.hingePieces(F);
    const gap = sub.edgeLen * 0.3;
    const down = new THREE.Vector3(0, -1, 0);
    let x = 0;
    for (const piece of pieces) {
      const n0 = sub.worldNormal(piece[0]).normalize();
      const R = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(n0, down));
      const box = new THREE.Box3();
      for (const p of piece) for (const v of sub.worldPoly(p)) box.expandByPoint(v.applyMatrix4(R));
      const T = new THREE.Matrix4().makeTranslation(x - box.min.x, -box.min.y, -box.min.z);
      for (const p of piece) p.M.premultiply(R).premultiply(T);
      x += box.max.x - box.min.x + gap;
    }
    const Ms = new Map(sub.panels.map((p) => [p.id, p.M.clone()]));
    const root = sub.forest().roots[0];
    return { how: 'seams', hinges: best.h, cuts: best.n - whole, pieces: best.n, seams: sub.sharedEdges().length - best.h.size, ms: Math.round(now() - t0), Ms, sub, closed: f.closed, root: root ? root.id : null };
  };
  if (mode === 'auto') {
    // (the test harness can ask for seams straight away)
    if (this.unfoldTest) return seamPlan(budgetMs * 0.3);
    // one overlap-free single net first; if none turns up in its share of the
    // time, the fewest extra cuts; else seams, which always give flat pieces
    const s = singlePlan(budgetMs * 0.5);
    if (!s.fail) return s;
    // (a layout already in pieces that lie flat without overlaps stays)
    if (okNow) return { keep: true, pieces: ov.pieces };
    const sp = ov.loops === 0 ? splitPlan(budgetMs * 0.3) : null;
    if (sp) return { ...sp, singleTried: s.fail.tries, singleMs: s.fail.ms };
    return { ...seamPlan(Math.max(120, budgetMs * 0.3)), singleTried: s.fail.tries, singleMs: s.fail.ms };
  }
  if (mode === 'multiple' && ov.loops === 0) {
    // the fewest additional cuts that separate every overlapping pair, keeping the rest
    flatPose(curSet);
    const res = resolveNow(sub, { budgetMs: Math.max(200, budgetMs * 0.6), keep: 4 });
    const top = (res.suggestions || []).find((x) => x.valid);
    if (top) {
      const Ms = new Map(sub.panels.map((p, i) => [p.id, top.Ms[i].clone()]));
      return { hinges: new Set(top.hinges), cuts: top.cuts.length, pieces: top.pieces, tried: res.nodes, ms: res.ms, Ms, sub, closed: f.closed, root: (() => { flatPose(new Set(top.hinges)); const r = sub.forest().roots[0]; return r ? r.id : null; })() };
    }
  }
  const found = sub.findNets(24, Math.max(200, budgetMs), 11);
  if (found.nets.length) {
    const h = near(found.nets);
    flatPose(h);
    const Ms = new Map(sub.panels.map((p) => [p.id, p.M.clone()]));
    const root = sub.forest().roots[0];
    return { hinges: h, cuts: 0, pieces: 1, tried: found.tries, ms: found.ms, Ms, sub, closed: f.closed, root: root ? root.id : null };
  }
  return { none: true, why: `no ${mode === 'single' ? 'single ' : ''}overlap-free net found (${found.tries} layouts tried in ${found.ms} ms)`, tried: found.tries, ms: found.ms };
};

// Use a hinge layout for an object without moving any face.
W.applyHingeKeys = function (comp, keys) {
  const ids = new Set(comp.map((p) => p.id));
  this.rebuildKeep((st) => {
    for (const k of [...st.edges.keys()]) if (k.split('|').some((u) => ids.has(u.slice(0, u.lastIndexOf('#'))))) st.edges.delete(k);
    st.bases = st.bases.filter((id) => !ids.has(id));
  }, { hinges: keys, after: () => this.tidyBases() });
};

W.setUnfoldReport = function (summary, rows) {
  this.lastUnfold = { summary, rows: rows.map((r) => r.line), objects: rows, at: Date.now() };
};

// Unfold with a choice of nets. Each assembly is judged on its own.
W.unfoldNets = function (mode) {
  if (this.comp.isEmpty()) { this.app.toast('Nothing to unfold yet.'); return; }
  this.tools.finishAll(); this.stopAnim(); this.placing = null; this.hidePlacePreview(); this.clearDetach(false);
  this.modeIssues = [];
  const sh = this.shell;
  const before = this.snapshot();
  const t0 = performance.now();
  const order = sh.pieces().map((c, k) => ({ k, ids: c.map((p) => p.id) }));
  const eligible = order.filter((o) => o.ids.length >= 2);
  const budget = Math.max(250, Math.min(1500, 3000 / Math.max(1, eligible.length)));
  const rows = [];
  const flatten = [];            // objects to lay flat afterwards (animated, from where they are)
  let changed = false;
  for (const o of order) {
    const label = `Object ${o.k + 1}`;
    const get = () => o.ids.map((id) => this.shell.panelById.get(id)).filter(Boolean);
    let comp = get();
    if (comp.length < 2) {
      // a lone face is already a net; one standing up is still laid flat
      if (comp.length && !this.lyingFlat(comp[0])) flatten.push(o);
      rows.push({ k: o.k, label, ids: o.ids, line: `${label}: a single face is already a net${comp.length && !this.lyingFlat(comp[0]) ? ', laid flat' : ''}`, state: 'single' });
      continue;
    }
    const folded = comp.every((p) => isId(p.M)) && !comp.every((p) => this.lyingFlat(p));
    const plan = this.unfoldPlan(comp, mode, budget);
    if (plan.none) { rows.push({ k: o.k, label, ids: o.ids, line: `${label}: left as it was (${comp.length} panels, nothing moved): ${plan.why}`, state: 'none', why: plan.why }); continue; }
    if (plan.keep) {
      if (comp.some((p) => !this.lyingFlat(p))) flatten.push(o);
      rows.push({ k: o.k, label, ids: o.ids, line: plan.flatSelf
        ? `${label}: laid flat as it is, but ${plan.flatSelf} face pair${plan.flatSelf === 1 ? ' overlaps' : 's overlap'} inside one piece (red; see Error); no other layout was searched because ${plan.why}`
        : `${label}: kept as it is, its layout already unfolds without overlaps${plan.pieces > 1 ? ` (${plan.pieces} pieces, your cuts kept)` : ''}`, state: 'kept' });
      continue;
    }
    const keys = [...plan.hinges].map(pairKey);
    if (folded) {
      this.applyHingeKeys(comp, keys);       // faces stay where they are; only which edges hinge changes
      flatten.push(o);
    } else {
      // already unfolded: lay the new layout flat where the old one was
      const r = { sub: plan.sub, choice: { hinges: plan.hinges, Ms: plan.Ms, cuts: plan.cuts, pieces: plan.pieces }, closed: plan.closed, root: plan.root };
      const mid = this.snapshot();
      const ok = this.applyAlternate(comp, r);
      if (!ok.ok) { this.restoreSnapshot(mid); rows.push({ k: o.k, label, ids: o.ids, line: `${label}: stays as it is, ${ok.why}`, state: 'none', why: ok.why }); continue; }
    }
    changed = true;
    if (plan.how === 'seams') {
      rows.push({ k: o.k, label, ids: o.ids, line: plan.pieces > 1 ? `${label}: no single net without overlaps was found${plan.singleTried ? ` (${plan.singleTried} layouts tried)` : ''}, so it is cut along ${plan.seams} seam${plan.seams === 1 ? '' : 's'} into ${plan.pieces} flat pieces, laid apart; each of its ${comp.length} faces appears once` : `${label}: laid flat as one net; each of its ${comp.length} faces appears once`, state: 'changed', how: 'seams', cuts: plan.cuts || 0, pieces: plan.pieces || 1 });
      continue;
    }
    rows.push({ k: o.k, label, ids: o.ids, line: plan.cuts ? `${label}: it overlapped; no single net within the time budget${plan.singleTried ? ` (${plan.singleTried} layouts tried in ${plan.singleMs} ms)` : ''}, so split into ${plan.pieces} pieces with ${plan.cuts} extra cut${plan.cuts === 1 ? '' : 's'}, all ${comp.length} panels kept` : `${label}: it overlapped; found a single overlap-free net (${plan.tried} layouts tried in ${plan.ms} ms), all ${comp.length} panels kept`, state: 'changed', how: plan.how, cuts: plan.cuts || 0, pieces: plan.pieces || 1 });
  }
  rows.sort((a, b) => a.k - b.k);
  const label = mode === 'single' ? 'Single net' : mode === 'multiple' ? 'Multiple nets' : 'Unfold';
  const nNone = rows.filter((r) => r.state === 'none').length;
  const nDone = rows.filter((r) => r.state === 'changed' || r.state === 'kept').length;
  const nCh = rows.filter((r) => r.state === 'changed').length;
  const comps = this.shell.pieces().filter((c) => c.some((p) => !this.lyingFlat(p)) && flatten.some((o) => o.ids.includes(c[0].id)));
  const anyMove = comps.length > 0 || changed;
  const first = rows.find((r) => r.state === 'none');
  const tail = nNone ? ` ${nNone} left as ${nNone === 1 ? 'it was' : 'they were'}` : '';
  const nSingle = rows.filter((r) => r.state === 'changed' && !r.cuts).length, nSplit = rows.filter((r) => r.state === 'changed' && r.cuts).length, nKept = rows.filter((r) => r.state === 'kept').length;
  const bits = [nKept && `${nKept} kept`, nSingle && `${nSingle} new single net${nSingle === 1 ? '' : 's'}`, nSplit && `${nSplit} split`].filter(Boolean).join(', ');
  let msg;
  if (mode === 'auto') msg = !anyMove ? `Unfold: nothing to change.${tail}${tail ? ' ·' : ''} details in Info` : `Unfolded ${nDone} of ${eligible.length} assembl${eligible.length === 1 ? 'y' : 'ies'}${bits ? `: ${bits}` : ''}.${tail ? `${tail} ·` : ''} details in Info`;
  else if (!anyMove) msg = `${label}: nothing to unfold.${tail || ' Every net is already flat and fine.'}`;
  else msg = `${label}: ${nDone} of ${eligible.length} assembl${eligible.length === 1 ? 'y' : 'ies'} unfolded${nCh ? `, ${nCh} with a different net` : ''}.${tail}`;
  this.setUnfoldReport(msg, rows);
  if (!anyMove) { this.app.toast(msg, 6500); this.app.notify?.(); return; }
  this.pushHistory(before);
  if (comps.length) {
    const r = this.unfoldComps(comps);
    if (this.anim) this.anim.msg = `${msg}${/overlap/.test(this.anim.msg || '') ? ' Some faces still overlap in the flat layout (red): see Error.' : ''}`;
    else if (r.blocked) {
      // what keeps it from lying flat, in Info
      const why = this.modeIssues.map((m) => m.text).join(' ');
      this.setUnfoldReport(`Not laid flat: ${why}`, rows);
      this.app.toast(`Not laid flat: ${why}`, 6500);
    } else this.app.toast(msg, 6500);
  } else { this.refreshStyles(); this.app.toast(msg, 6500); }
  this.ms_unfold = Math.round(performance.now() - t0);
  this.app.notify?.();
};
