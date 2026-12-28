// Merge: several adjoining panels treated as one piece of paper or fabric.
//
// In Cut & Join, the round control on the left is the Merge switch while the
// tool is idle (no solid chosen for joining; once a face is chosen, the Lift
// joystick shows instead, as before). It starts off. With Merge on, a tap on
// the edge between two panels makes them one pattern piece; a tap on another
// edge of the piece adds the panel beyond it. The whole piece lights up for
// a moment with its outer boundary outlined. It works in 3D and in 2D.
//
// The panels keep their own geometry, fold angles, face ids and hinges:
// a merged edge is a hinge that always stays a hinge. Its line is not drawn
// on the model. Guides (the small button under Merge) shows merged edges as
// teal dashes, and with Guides on, a tap on one releases it. Each merge and
// each release is one Undo step. What is merged is kept in the project
// (comp.merged: the edges, by the panels and sides they join).
//
// Nets: every net search (the default net, alternate layouts, the layout
// count after 2D, the paper pattern's layouts) grows its spanning trees from
// the merged edges first, so a merged piece is never cut apart; a merge that
// would make its piece overlap itself when laid flat (or close a ring of
// panels, which cannot lie flat) is shown before it is made: the faces that
// would overlap in red, the edges where the piece could stay open instead in
// orange. A tap on one of those keeps that edge open (releasing it if it was
// merged) and makes the merge; a tap on empty space makes no change.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { Shell } from './shell.js';
import { Composition } from './composition.js';
import { patternLayout, patternOverlaps, patternPath } from './pattern.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const S = Shell.prototype;

const pairKey = (e) => e.uses.map((u) => `${u.panel.id}#${u.i}`).sort().join('|');
const ident = (m) => { const e = m.elements; return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1].every((v, i) => Math.abs(e[i] - v) < 1e-9); };

// ------------------------------------------------------------ storage

Object.defineProperty(Composition.prototype, 'merged', {
  get() { return this._merged || (this._merged = new Set()); },
  set(v) { this._merged = v instanceof Set ? v : new Set(v || []); },
  configurable: true,
});
const cser0 = Composition.prototype.serialize;
Composition.prototype.serialize = function () {
  const o = cser0.call(this);
  if (this._merged && this._merged.size) o.merged = [...this._merged].sort();
  return o;
};
const cres0 = Composition.prototype.restore;
Composition.prototype.restore = function (data) {
  const r = cres0.call(this, data);
  this._merged = new Set(data && Array.isArray(data.merged) ? data.merged.filter((k) => typeof k === 'string') : []);
  return r;
};

// The merged edges of a shell, from the set of keys (`src`): each a hinge,
// locked as one (so the overlap repair and the edge tools leave it whole).
function sync(sh, src) {
  sh.pmSrc = src || null;
  for (const e of sh.edges) {
    const on = !!(src && src.size && e.shared && !e.locked && e.uses.length === 2 && src.has(pairKey(e)));
    if (on) { e.pm = true; e.type = 'hinge'; if (e.userLock !== 'hinge') { e.userLock = 'hinge'; } e.pmLock = true; }
    else if (e.pm || e.pmLock) { e.pm = false; if (e.pmLock && e.userLock === 'hinge') e.userLock = undefined; e.pmLock = false; }
  }
}
const hasPm = (sh) => !!(sh.pmSrc && sh.pmSrc.size) && sh.edges.some((e) => e.pm);

// A shell built for an object's own net search (a fresh composition) takes
// the merged edges of the workspace it was made for (Shell.mergedNow).
Shell.mergedNow = null;
const build0 = S.build;
S.build = function (composition) {
  const r = build0.call(this, composition);
  const own = composition && composition._merged;
  sync(this, own && own.size ? own : (Shell.mergedNow || (composition ? composition.merged : null)));
  return r;
};
const restore0 = S.restore;
S.restore = function (data) {
  const r = restore0.call(this, data);
  if (this.pmSrc && this.pmSrc.size) { sync(this, this.pmSrc); this.classify(); }
  return r;
};

// ------------------------------------------------------- net searches

// Merged edges always stay hinges.
const setLayout0 = S.setLayout;
S.setLayout = function (h) {
  setLayout0.call(this, h);
  if (hasPm(this)) for (const e of this.edges) if (e.pm) e.type = 'hinge';
};

// A spanning tree grown a merged piece at a time: reaching one panel of a
// piece takes the whole piece across its merged edges.
const treeFrom0 = S.treeFrom;
S.treeFrom = function (prefer, depthFirst, pieces = this.pieces()) {
  if (!hasPm(this)) return treeFrom0.call(this, prefer, depthFirst, pieces);
  const hinges = new Set();
  for (const comp of pieces) {
    const root = comp.find((p) => this.isBase(p)) || comp[0];
    const seen = new Set();
    const list = [];
    const reach = (p) => {
      seen.add(p); list.push(p);
      const st = [p];
      while (st.length) {
        const x = st.pop();
        for (const e of x.edges) {
          if (!e.pm) continue;
          const q = this.other(e, x);
          if (!q || seen.has(q)) continue;
          seen.add(q); hinges.add(e); list.push(q); st.push(q);
        }
      }
    };
    reach(root);
    while (list.length) {
      const p = depthFirst ? list.pop() : list.shift();
      const es = p.edges.filter((e) => e.shared && !e.locked && !e.pm).sort(prefer);
      for (const e of es) {
        const q = this.other(e, p);
        if (!q || seen.has(q)) continue;
        hinges.add(e);
        reach(q);
      }
    }
  }
  return hinges;
};

// Random spanning forests take the merged edges first.
const randomTree0 = S.randomTree;
S.randomTree = function (edges, rng) {
  if (!hasPm(this)) return randomTree0.call(this, edges, rng);
  const w = new Map(edges.map((e) => [e, e.pm ? -10 : rng() - (this.isCoplanar(e) ? 0.6 : 0)]));
  const sorted = edges.slice().sort((a, b) => w.get(a) - w.get(b));
  const uf = new Map(this.panels.map((p) => [p, p]));
  const find = (p) => { while (uf.get(p) !== p) { uf.set(p, uf.get(uf.get(p))); p = uf.get(p); } return p; };
  const hinges = new Set();
  for (const e of sorted) {
    const a = find(e.uses[0].panel), b = find(e.uses[1].panel);
    if (a === b) continue;
    uf.set(a, b);
    hinges.add(e);
  }
  return hinges;
};

// The local repair swaps hinges, never a merged one.
function treePath(hinges, a, b, sh) {
  const prev = new Map([[a, null]]);
  const queue = [a];
  while (queue.length) {
    const p = queue.shift();
    if (p === b) break;
    for (const e of p.edges) {
      if (!hinges.has(e)) continue;
      const q = sh.other(e, p);
      if (q && !prev.has(q)) { prev.set(q, { p, e }); queue.push(q); }
    }
  }
  if (!prev.has(b)) return null;
  const path = [];
  for (let x = b; prev.get(x); x = prev.get(x).p) path.push(prev.get(x).e);
  return path;
}
const repairNet0 = S.repairNet;
S.repairNet = function (best, edges, score, rng, deadline, now) {
  if (!hasPm(this)) return repairNet0.call(this, best, edges, score, rng, deadline, now);
  let cur = new Set(best.hinges);
  let curScore = best.score;
  while (now() < deadline && curScore > 0) {
    const off = edges.filter((e) => !cur.has(e));
    if (!off.length) break;
    const e = off[Math.floor(rng() * off.length)];
    const path = (treePath(cur, e.uses[0].panel, e.uses[1].panel, this) || []).filter((x) => !x.pm);
    if (!path.length) continue;
    const f = path[Math.floor(rng() * path.length)];
    cur.delete(f); cur.add(e);
    const sc = score(cur);
    if (sc <= curScore || rng() < 0.04) {
      curScore = sc;
      if (sc < best.score) { best.score = sc; best.hinges = new Set(cur); }
    } else {
      cur.delete(e); cur.add(f);
    }
  }
  return best.score === 0;
};

// Searches in an object's own shell see the workspace's merged edges.
const withMerged = (ws, fn) => {
  const was = Shell.mergedNow;
  Shell.mergedNow = ws.comp && ws.comp._merged && ws.comp._merged.size ? ws.comp._merged : null;
  try { return fn(); } finally { Shell.mergedNow = was; }
};
for (const name of ['unfoldSub', 'findAlternate', 'unfoldPlan', 'layoutList', 'unfoldNets', 'applyAlternate']) {
  const f0 = W[name];
  if (typeof f0 !== 'function') continue;
  W[name] = function (...args) { return withMerged(this, () => f0.apply(this, args)); };
}

// Types and locks carried over a rebuild by panel: merged edges stay merged.
const restoreById0 = W.restoreById;
W.restoreById = function (st, opts) {
  const r = restoreById0.call(this, st, opts);
  sync(this.shell, this.comp.merged);
  return r;
};

// A merged edge refuses the edge tools with its own reason.
const lockRefusal0 = W.lockRefusal;
W.lockRefusal = function (e) {
  if (e && e.pm) return `Edge ${e.no} is merged: its two panels are one pattern piece. To part them, choose Cut & Join, turn Merge on, show Guides and tap the edge to release it.`;
  return lockRefusal0.call(this, e);
};

// Undo, Redo and Open bring back what was merged then; the layouts counted
// for the old set are counted again.
const restoreSnap0 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  const was = [...(this.comp.merged || [])].sort().join(';');
  this.mergeConflictEnd?.(true);
  const r = restoreSnap0.call(this, snap);
  if ([...(this.comp.merged || [])].sort().join(';') !== was && this.layoutCache) this.layoutCache.clear();
  return r;
};

// ------------------------------------------------------------ pieces

// The panels joined to P by merged edges (P included).
W.mergePieceOf = function (P, skip = null) {
  const out = new Set([P]);
  const st = [P];
  while (st.length) {
    const x = st.pop();
    for (const e of x.edges) {
      if (!e.pm || (skip && skip.has(e))) continue;
      const q = this.shell.other(e, x);
      if (q && !out.has(q)) { out.add(q); st.push(q); }
    }
  }
  return out;
};

// Every merged piece (two panels or more).
W.mergePieces = function () {
  const seen = new Set(), out = [];
  for (const p of this.shell.panels) {
    if (seen.has(p) || !p.edges.some((e) => e.pm)) continue;
    const g = this.mergePieceOf(p);
    for (const q of g) seen.add(q);
    out.push([...g]);
  }
  return out;
};

// What merging edge e (keeping the edges in `open` apart) would do:
// { ok, group } or a conflict { loop | overlap, faces, choices }.
W.mergeCheck = function (e, open = new Set()) {
  const sh = this.shell;
  const [P, Q] = e.uses.map((u) => u.panel);
  const inPiece = (x) => (x.pm && !open.has(x)) || x === e;
  // (a ring: P and Q already in one piece)
  const gP = this.mergePieceOf(P, open);
  if (gP.has(Q)) {
    const lay = patternLayout(sh, P, gP, (x) => (x.pm && !open.has(x) && x !== e ? 0 : -1));
    const path = patternPath(lay, P, Q);
    return { loop: true, faces: [P, Q], choices: new Set([...path, e]), group: gP };
  }
  const group = new Set([...gP, ...this.mergePieceOf(Q, open)]);
  const lay = patternLayout(sh, P, group, (x) => (inPiece(x) ? 0 : -1));
  const pairs = patternOverlaps(lay, this.edgeLen * 2e-3);
  if (!pairs.length) return { ok: true, group, lay };
  const [A, B] = pairs[0];
  const choices = new Set(patternPath(lay, A, B));
  const faces = [...new Set(pairs.flat())];
  return { overlap: true, faces, choices, group, pairs };
};

// The tool is idle when no face is chosen for joining and the joystick is
// not held.
W.mergeIdle = function () {
  const pv = this.palm;
  return !this.joy && (!pv || pv.stage === 'A');
};

W.setMergeOn = function (on) {
  on = !!on;
  if (!!this.mergeOn === on) return;
  this.mergeConflictEnd(true);
  this.mergeOn = on;
  if (!on) this.mergeGuides = false;
  else if (this.palm && this.palm.stage !== 'A') { this.palmClearView?.(); this.palm = { stage: 'A' }; }
  this.selComp = null;
  this.refreshStyles();
  const n = this.mergePieces().length;
  this.app.toast(on
    ? `Merge on: tap the edge between two panels to make them one piece; tap another edge of the piece to add the panel beyond it.${n ? ' Guides shows merged edges; with Guides on, a tap on one releases it.' : ''}`
    : 'Merge off.', on ? 6000 : 1800);
  this.app.notify?.();
};

W.setMergeGuides = function (on) {
  this.mergeGuides = !!on;
  this.refreshStyles();
  const n = this.shell.edges.filter((e) => e.pm).length;
  if (this.mergeGuides) this.app.toast(n ? `Guides on: ${n} merged edge${n === 1 ? '' : 's'} shown as teal dashes. Tap one to release it.` : 'Guides on: no edges are merged yet.', 4000);
  this.app.notify?.();
};

// ------------------------------------------------------------ taps

W.mergeTap = function (ptr) {
  const sh = this.shell;
  const hit = ptr && ptr.pick ? ptr.pick() : null;
  const cf = this.mergeConflict;
  const P = hit && hit.panel && sh.panelById.get(hit.panel.id) === hit.panel ? hit.panel : null;
  const e = P && hit.local ? this.edgeNear(P, hit.local, 0.3) : null;
  if (cf) {
    if (e && cf.choices.has(e)) {
      if (e === cf.e) { this.mergeConflictEnd(true); this.app.toast(`Edge ${e.no} stays open: nothing merged.`, 3500); return; }
      const open = new Set([...cf.open, e]);
      this.mergeConflictEnd(true);
      this.mergePropose(cf.e, open);
      return;
    }
    this.mergeConflictEnd(true);
    this.app.toast('Nothing merged: everything is as it was.', 3000);
    return;
  }
  if (!P) { this.app.toast('Merge: tap the edge between two panels.', 3000); return; }
  if (!e) { this.app.toast(`Merge: tap nearer an edge of P${P.no}, where it meets the panel to merge it with.`, 3500); return; }
  if (e.pm) {
    if (this.mergeGuides) { this.mergeRelease(e); return; }
    this.app.toast(`Edge ${e.no} is already merged (its line is hidden). Turn on Guides, under Merge, to see merged edges; then tap one to release it.`, 5000);
    this.mergeFlash([...this.mergePieceOf(P)]);
    return;
  }
  this.mergePropose(e, new Set());
};

// Merge e, or show why it cannot be merged as it is.
W.mergePropose = function (e, open) {
  const sh = this.shell;
  if (!e.shared || e.locked || e.uses.length !== 2) { this.app.toast(`Edge ${e.no || ''} ${e.locked ? 'joins more than two panels' : 'is a free edge'}, so there is nothing to merge across it.`, 4000); return; }
  const [P, Q] = e.uses.map((u) => u.panel);
  if (!sh.intact(e)) { this.app.toast(`P${P.no} and P${Q.no} are apart along edge ${e.no} as the object lies now. Merge across an edge where the two panels meet (fold them together first).`, 5000); return; }
  if (e.type !== 'hinge') {
    const comp = this.componentOf(P);
    if (!comp.every((p) => ident(p.M))) { this.app.toast(`Edge ${e.no} is a cut in this layout. Merge across a hinge, or fold the object closed (Refold) to merge across this seam.`, 5000); return; }
  }
  const res = this.mergeCheck(e, open);
  if (res.ok) { this.mergeCommit(e, open, res.group); return; }
  this.mergeConflictShow(e, open, res);
};

// The merge made: one Undo step.
W.mergeCommit = function (e, open, group) {
  const sh = this.shell;
  const before = this.snapshot();
  const [P, Q] = e.uses.map((u) => u.panel);
  const comp = this.componentOf(P);
  const released = [...open].filter((x) => x.pm);
  for (const x of released) this.comp.merged.delete(pairKey(x));
  this.comp.merged.add(pairKey(e));
  let note = '';
  if (e.type !== 'hinge') {
    // A seam of the net becomes a hinge: a hinge on the ring it closes is
    // cut instead (one that keeps the net flat without overlaps, if any).
    e.type = 'hinge';
    sync(sh, this.comp.merged);
    note = this.mergeOpenRing(e, comp);
  }
  sync(sh, this.comp.merged);
  sh.classify();
  if (this.layoutCache) this.layoutCache.clear();
  this.netCycle = null;
  this.pushHistory(before);
  this.refreshStyles();
  this.app.layoutTable?.();
  const piece = [...this.mergePieceOf(P)];
  this.mergeFlash(piece);
  const rel = released.length ? ` Edge${released.length === 1 ? '' : 's'} ${released.map((x) => x.no).join(', ')} released to keep it flat.` : '';
  this.app.toast(`P${P.no} and P${Q.no} merged: one piece of ${piece.length} panels (${piece.map((p) => `P${p.no}`).join(', ')}).${rel}${note} Undo takes it back.`, 5000);
  this.app.ui2?.logDetail?.(`Merge: edge ${e.no} between P${P.no} and P${Q.no}. Piece: ${piece.map((p) => `P${p.no}`).join(', ')}.${rel}${note}`);
  this.app.notify?.();
};

// After a seam of a closed object became a hinge: cut one hinge on the
// ring it closed. The cut is the one that leaves the object's net flat
// without overlaps, else the one with the fewest; then, if the net still
// overlaps, a new layout is searched with the merged edges kept.
W.mergeOpenRing = function (e, comp) {
  const sh = this.shell;
  const [P, Q] = e.uses.map((u) => u.panel);
  const path = this.hingePath(P, Q, e);
  if (!path) return '';
  const ids = new Set(comp.map((p) => p.id));
  const mine = (a, b) => ids.has(a.id) || ids.has(b.id);
  const score = () => {
    const saved = sh.panels.map((p) => p.M.clone());
    for (const p of sh.panels) p.M.identity();
    const F = sh.forest();
    sh.applyForest(F, sh.flatAngles(F));
    const rootOf = sh.pieceRoots(F);
    const n = sh.overlaps((a, b) => mine(a, b) && rootOf.get(a) === rootOf.get(b)).pairs.length;
    sh.panels.forEach((p, i) => p.M.copy(saved[i]));
    return n + F.loops.length * 100;
  };
  let best = null;
  for (const h of path.filter((x) => !x.pm)) {
    h.type = 'cut';
    const s = score();
    if (!best || s < best.s) best = { h, s };
    h.type = 'hinge';
    if (best.s === 0) break;
  }
  if (!best) return '';
  best.h.type = 'cut';
  let note = ` Edge ${best.h.no} became a cut, so the net still unfolds.`;
  if (best.s > 0) {
    // (a search over this object's edges, merged edges first, near the layout it had)
    const edges = sh.sharedEdges().filter((x) => x.uses.every((u) => ids.has(u.panel.id)));
    const cur = new Set(edges.filter((x) => x.type === 'hinge'));
    let seed = 97;
    const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const t0 = performance.now();
    let found = null;
    const others = sh.edges.filter((x) => x.shared && !x.locked && !edges.includes(x));
    const keepOthers = new Set(others.filter((x) => x.type === 'hinge'));
    while (!found && performance.now() - t0 < 500) {
      const w = new Map(edges.map((x) => [x, x.pm ? -10 : rng() - (cur.has(x) ? 0.5 : 0)]));
      const order = edges.slice().sort((a, b) => w.get(a) - w.get(b));
      const uf = new Map(comp.map((p) => [p, p]));
      const find = (p) => { while (uf.get(p) !== p) { uf.set(p, uf.get(uf.get(p))); p = uf.get(p); } return p; };
      const h = new Set(keepOthers);
      for (const x of order) { const a = find(x.uses[0].panel), b = find(x.uses[1].panel); if (a === b) continue; uf.set(a, b); h.add(x); }
      sh.setLayout(h);
      if (score() === 0) found = h;
    }
    if (found) note = ' The net was laid out again around the merged piece so it still unfolds without overlaps.';
    else { sh.setLayout(new Set([...keepOthers, ...cur].filter((x) => x !== best.h).concat([e]))); note = ` Edge ${best.h.no} became a cut; this net now overlaps when laid flat, so try another layout after 2D.`; }
  }
  return note;
};

// Release a merged edge (Guides on): one Undo step.
W.mergeRelease = function (e) {
  const before = this.snapshot();
  const [P, Q] = e.uses.map((u) => u.panel);
  this.comp.merged.delete(pairKey(e));
  sync(this.shell, this.comp.merged);
  this.shell.classify();
  if (this.layoutCache) this.layoutCache.clear();
  this.pushHistory(before);
  this.refreshStyles();
  const a = [...this.mergePieceOf(P)], b = [...this.mergePieceOf(Q)];
  this.mergeFlash([...a, ...b].filter((p, i, l) => l.indexOf(p) === i), { color: '#2fb5a8' });
  this.app.toast(`Edge ${e.no} released: P${P.no} and P${Q.no} are separate pieces again (still hinged, as before). Undo merges them again.`, 4500);
  this.app.notify?.();
};

// ------------------------------------------------------------ conflicts

W.mergeConflictShow = function (e, open, res) {
  this.mergeConflictEnd(true);
  this.mergeConflict = { e, open, ...res };
  const [P, Q] = e.uses.map((u) => u.panel);
  const g = new THREE.Group();
  g.userData.ui = true;
  this.mergeDraw(g, res.faces, { fill: '#ff3b2f', fillO: 0.34 });
  for (const x of res.choices) this.mergeEdgeMark(g, x, x === e ? '#3f8cff' : '#ff9b2f');
  this.mergeConflict.group3 = g;
  this.refreshStyles();
  const names = res.faces.map((p) => `P${p.no}`).join(' and ');
  const others = [...res.choices].filter((x) => x !== e).map((x) => x.no);
  this.app.toast(res.loop
    ? `Merging edge ${e.no} would close a ring of panels (P${P.no} and P${Q.no} are already one piece), which cannot lie flat. Tap an orange edge (${others.join(', ')}) to keep it open instead, or tap empty space to cancel.`
    : `Merging edge ${e.no} would make the piece overlap itself when laid flat (${names}, in red). Tap an orange edge (${others.join(', ')}) to keep that one open instead, the blue one to leave edge ${e.no} open, or empty space to cancel.`, 9000);
  this.app.notify?.();
};

W.mergeConflictEnd = function (quiet = false) {
  const cf = this.mergeConflict;
  if (!cf) return;
  this.mergeConflict = null;
  if (cf.group3) this.mergeDrop(cf.group3);
  if (!quiet) this.app.toast('Nothing merged.', 2000);
  this.app.notify?.();
};

// ------------------------------------------------------------ drawing

const mats = new Map();
const mat = (color, o) => {
  const k = `${color}|${o}`;
  if (!mats.has(k)) mats.set(k, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10, toneMapped: false }));
  return mats.get(k);
};

// Shapes drawn on panels (in each panel's own group, so they follow it as it
// folds); all of them hang off `g`'s list for removal.
W.mergeDraw = function (g, faces, { fill = null, fillO = 0.3, boundary = null, w = null } = {}) {
  const sh = this.shell;
  const set = new Set(faces);
  g.userData.parts = g.userData.parts || [];
  for (const p of faces) {
    const m = this.meshes && this.meshes.get(p);
    if (!m) continue;
    const n = p.verts.length;
    const nn = p.normal.clone().normalize();
    const off = this.edgeLen * 0.004;
    if (fill) {
      const pos = [];
      for (let i = 1; i < n - 1; i++) for (const v of [p.verts[0], p.verts[i], p.verts[i + 1]]) pos.push(v.x, v.y, v.z);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      for (const s of [1, -1]) {
        const o = new THREE.Mesh(geo, mat(fill, fillO));
        o.position.copy(nn).multiplyScalar(off * s);
        o.renderOrder = 8; o.raycast = () => {}; o.userData.ui = true; if (s < 0) o.userData.shared = true;
        m.group.add(o); g.userData.parts.push(o);
      }
    }
    if (boundary) {
      const ww = w || this.edgeLen * 0.045;
      const cen = p.centroid;
      for (let i = 0; i < n; i++) {
        const e = p.edges[i];
        const q = e && e.shared ? sh.other(e, p) : null;
        if (q && set.has(q) && e.pm) continue;   // (inside the piece)
        const a = p.verts[i], b = p.verts[(i + 1) % n];
        const d = b.clone().sub(a);
        const k = new THREE.Vector3().crossVectors(nn, d).normalize();
        if (k.dot(cen.clone().sub(a)) < 0) k.negate();
        const pos = [];
        const A2 = a.clone().addScaledVector(k, ww), B2 = b.clone().addScaledVector(k, ww);
        for (const v of [a, b, B2, a, B2, A2]) pos.push(v.x, v.y, v.z);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        for (const s of [1, -1]) {
          const o = new THREE.Mesh(geo, mat(boundary, 1));
          o.position.copy(nn).multiplyScalar(off * 1.5 * s);
          o.renderOrder = 9; o.raycast = () => {}; o.userData.ui = true; if (s < 0) o.userData.shared = true;
          m.group.add(o); g.userData.parts.push(o);
        }
      }
    }
  }
  return g;
};

// A thick mark along an edge, on both panels beside it.
W.mergeEdgeMark = function (g, e, color) {
  g.userData.parts = g.userData.parts || [];
  const ww = this.edgeLen * 0.06;
  for (const u of e.uses) {
    const p = u.panel, m = this.meshes && this.meshes.get(p);
    if (!m) continue;
    const n = p.verts.length, nn = p.normal.clone().normalize();
    const a = p.verts[u.i], b = p.verts[(u.i + 1) % n];
    const d = b.clone().sub(a);
    const k = new THREE.Vector3().crossVectors(nn, d).normalize();
    if (k.dot(p.centroid.clone().sub(a)) < 0) k.negate();
    const A2 = a.clone().addScaledVector(k, ww), B2 = b.clone().addScaledVector(k, ww);
    const pos = [];
    for (const v of [a, b, B2, a, B2, A2]) pos.push(v.x, v.y, v.z);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    for (const s of [1, -1]) {
      const o = new THREE.Mesh(geo, mat(color, 1));
      o.position.copy(nn).multiplyScalar(this.edgeLen * 0.006 * s);
      o.renderOrder = 10; o.raycast = () => {}; o.userData.ui = true; if (s < 0) o.userData.shared = true;
      m.group.add(o); g.userData.parts.push(o);
    }
  }
  return g;
};

W.mergeDrop = function (g) {
  for (const o of g.userData.parts || []) { o.parent?.remove(o); if (!o.userData.shared) o.geometry.dispose(); }
  g.userData.parts = [];
};

// The whole piece lit for a moment, its outer boundary outlined.
W.mergeFlash = function (faces, { color = '#f0b44c' } = {}) {
  if (this.mergeFlashG) { clearTimeout(this.mergeFlashG.t); this.mergeDrop(this.mergeFlashG); }
  const g = new THREE.Group();
  this.mergeDraw(g, faces, { fill: color, fillO: 0.3, boundary: color });
  this.mergeFlashG = g;
  const parts = g.userData.parts.slice();
  const fade = (k) => { for (const o of parts) { if (o.material.opacity > 0.5) o.material = mat(color, 0.55 * k + 0.05); else o.material = mat(color, Math.max(0.04, 0.3 * k)); } };
  g.t = setTimeout(() => { fade(0.5); g.t = setTimeout(() => { if (this.mergeFlashG === g) { this.mergeDrop(g); this.mergeFlashG = null; } }, 450); }, 1300);
};

// ------------------------------------------------------------ edges

// Merged edges are not drawn; with Guides (Merge on), teal dashes.
const style0 = W.edgeStyle;
W.edgeStyle = function (p, e, okEdges) {
  if (e && e.pm) {
    const w = this.edgeLen * 0.022;
    if (this.mergeGuides && this.mergeOn && this.palmApplies?.()) return { color: '#2fb5a8', w: w * 1.8, dashed: true };
    return { color: '#000000', w: 0, hidden: true };
  }
  return style0.call(this, p, e, okEdges);
};

// The soft bands and haloes drawn beside edges over paint and in 2D leave
// merged edges alone too (their strips, one per edge, are folded away).
const ribbon0 = W.buildRibbon;
W.buildRibbon = function (p, m, okEdges) {
  const r = ribbon0.call(this, p, m, okEdges);
  const hide = p.edges.map((e) => !!(e && e.pm) && !(this.mergeGuides && this.mergeOn && this.palmApplies?.()));
  if (!hide.some(Boolean) || !m.paintRib) return r;
  const n = p.edges.length;
  const done = new Set();
  for (const o of m.paintRib) {
    const g = o.geometry;
    if (!g || done.has(g)) continue;
    done.add(g);
    const pa = g.getAttribute('position');
    if (!pa || pa.count !== 4 * n) continue;
    for (let i = 0; i < n; i++) {
      if (!hide[i]) continue;
      const x = pa.getX(4 * i), y = pa.getY(4 * i), z = pa.getZ(4 * i);
      for (let k = 1; k < 4; k++) pa.setXYZ(4 * i + k, x, y, z);
    }
    pa.needsUpdate = true;
  }
  return r;
};

// A painted face's highlight frame (paintedges.js) leaves out its merged
// edges too, so a selected piece is framed round its outside only.
// The Preview ghost hides the lines inside merged pieces too (Guides shows them).
W.previewEdgeHidden = function (id, i) {
  if (!id || (this.mergeGuides && this.mergeOn)) return false;
  const P = this.shell && this.shell.panelById.get(id);
  const e = P && P.edges[i];
  return !!(e && e.pm);
};

const tint0 = W.paintTintSync;
if (tint0) {
  W.paintTintSync = function () {
    if (!this.meshes) return tint0.call(this);
    const show = this.mergeGuides && this.mergeOn && this.palmApplies?.();
    const maskOf = (p) => p.edges.map((e) => (e && e.pm && !show ? 1 : 0)).join('');
    for (const [p, m] of this.meshes) {
      const o = m.paintTint;
      if (o && o.userData.pmMask !== undefined && o.userData.pmMask !== maskOf(p)) { m.group.remove(o); o.geometry.dispose(); m.paintTint = null; }
    }
    const r = tint0.call(this);
    for (const [p, m] of this.meshes) {
      const o = m.paintTint;
      if (!o) continue;
      const mask = maskOf(p);
      if (o.userData.pmMask === mask) continue;
      o.userData.pmMask = mask;
      if (!mask.includes('1')) continue;
      const pa = o.geometry.getAttribute('position');
      if (!pa || pa.count !== 4 * p.edges.length) continue;
      for (let i = 0; i < p.edges.length; i++) {
        if (mask[i] !== '1') continue;
        const x = pa.getX(4 * i), y = pa.getY(4 * i), z = pa.getZ(4 * i);
        for (let k = 1; k < 4; k++) pa.setXYZ(4 * i + k, x, y, z);
      }
      pa.needsUpdate = true;
    }
    return r;
  };
}

// ------------------------------------------------- the round control

const kind0 = W.roundKind;
W.roundKind = function () {
  if (this.palmApplies?.() && !this.placing && (this.mergeOn || this.mergeIdle())) return 'merge';
  return kind0.call(this);
};
const on0 = W.roundOn;
W.roundOn = function () {
  if (this.roundKind() === 'merge') return !!this.mergeOn;
  return on0.call(this);
};
const roundTap0 = W.roundTap;
W.roundTap = function () {
  if (this.roundKind() === 'merge') { if (this.tools?.active?.size) return; this.setMergeOn(!this.mergeOn); return; }
  return roundTap0.call(this);
};

// The joystick gives way to Merge while it is on.
W.mergeHidesJoy = function () { return !!(this.mergeOn && this.palmApplies?.()); };

// A tap with Merge on merges (or releases); a drag moves the view.
const tap0 = W.tap;
W.tap = function (ptr) {
  if (this.mergeOn && this.palmApplies?.() && !this.placing) { if (this.anim) return; this.mergeTap(ptr); return; }
  return tap0.call(this, ptr);
};
const down0 = T.down;
T.down = function (ptr, override) {
  if (this.ws.mergeOn && this.ws.palmApplies?.() && !override) return false;
  return down0.call(this, ptr, override);
};

// Choosing a tool (Cut & Join included) starts with Merge off.
const setTool0 = W.setModeTool;
W.setModeTool = function (key) {
  this.mergeConflictEnd(true);
  this.mergeOn = false;
  this.mergeGuides = false;
  return setTool0.call(this, key);
};
const off0 = W.toolsOff;
W.toolsOff = function () { this.mergeConflictEnd(true); this.mergeOn = false; this.mergeGuides = false; return off0.call(this); };
const undo0 = W.undo;
W.undo = function () { if (this.mergeConflict) { this.mergeConflictEnd(); return; } return undo0.call(this); };
