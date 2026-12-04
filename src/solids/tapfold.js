// Fold: tap to fold and unfold, one hinge at a time.
//
// With Fold on, a tap on a panel works its hinge:
//  - The hinge: a tap near one of the panel's hinges takes that one; a panel
//    with one hinge uses it; with several, they are outlined in colour and
//    the bar asks which (tap one there, or tap the panel near it).
//  - Flat (0° between the two panels): it folds to the angle it had before
//    it was laid flat (the same angle and direction), else to the angle the
//    form is made for: its own 3D form (a 3D object, or a form closed with
//    Refold or by hand), the solid its net closes into, or 90° in a net of
//    squares (a cube net), folding up. Otherwise the angle is not known
//    (triangles alone can make several solids): drag the panel to set it.
//  - Folded: it goes back to flat, and its angle is remembered for the next
//    tap.
// Whatever swings is the side away from the panel that stays on the table.
// Edges that come together where it lands are joined (as on releasing a
// drag), and a form that closes becomes a solid. Those joins are snaps: a
// tap that would pull a snap apart releases it (see snapopen.js); any other
// joined seam the motion would pull apart (Refold's, a 3D object's own) is
// outlined red and opened only after a yes. A motion that would pass a panel
// through another is refused, with the panel named.
// Each tap (with any seam it opens or joins) is one Undo step. The bar shows
// the active hinge and its direction; Reverse folds it the other way.
// Dragging a panel still folds it freely; Unfold and Refold still work on
// the whole form.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { MODE_TOOLS } from './modes.js';
import { matchClosure } from './pieces.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const deg = THREE.MathUtils.radToDeg;
const rad = THREE.MathUtils.degToRad;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const $ = (s) => (typeof document === 'undefined' ? null : document.querySelector(s));
const FLAT = rad(0.5);
const CLOSE_TYPES = ['cube', 'tetra', 'octa', 'cubocta', 'icosa', 'dodeca'];
const CHOICE = ['#4f8fff', '#c46bff', '#21c7b4', '#ff6fa8', '#9ccc3c', '#ffb020'];
const COL = { active: '#f0b44c', seam: '#e0452b' };

{
  const t = MODE_TOOLS.shape && MODE_TOOLS.shape.find((x) => x.key === 'fold');
  if (t) t.tip = 'Tap a panel to fold it about its hinge (tap again to lay it flat, and again to fold it back); drag a panel to fold it by hand. Edges that meet snap together and hold; pull a snapped panel further (or tap it) to open it again';
}

// ------------------------------------------------------------ hinges

const ids = (e) => e.uses.map((u) => u.panel).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const keyOf = (e) => ids(e).map((p) => p.id).join('|');
const useKey = (p, i) => `${p.id}#${i}`;

// The hinge between two panels, by their ids (edges are rebuilt often).
W.hingeByKey = function (key) {
  if (!key) return null;
  const [a, b] = key.split('|');
  const A = this.shell.panelById.get(a);
  if (!A) return null;
  return A.edges.find((e) => e.shared && e.uses.length === 2 && e.uses.some((u) => u.panel.id === b)) || null;
};

// Signed fold of a hinge away from flat (0 = the two panels in one plane),
// seen from the panel with the smaller id, so it means the same thing
// whichever side swings and whatever the form's rest shape is.
W.foldOf = function (e) {
  const sh = this.shell;
  const [A, B] = ids(e);
  return wrap(sh.angle(e, A, B) - sh.flatAngle(e, A, B));
};

// What swings when hinge e turns: the side away from the base panel.
W.tapPlan = function (e) {
  const sh = this.shell;
  const [A, B] = e.uses.map((u) => u.panel);
  const a = sh.plan(A, e, 'group');
  if (!a.error) return a;
  const b = sh.plan(B, e, 'group');
  if (!b.error) return b;
  return a.loop ? a : b.loop ? b : a;
};

// The hinges a tap on P can work: { opts: [{ e, plan }], why }.
W.tapHinges = function (P) {
  const opts = [];
  let why = '';
  for (const e of P.edges) {
    if (!e.shared || e.type !== 'hinge' || e.uses.length !== 2) continue;
    const plan = this.tapPlan(e);
    if (plan.error) { why = why || plan.error; continue; }
    opts.push({ e, plan });
  }
  return { opts, why };
};

// Run fn with the plan's side turned to a fold (canonical, see foldOf), then
// put it back.
W.withFold = function (plan, fold, fn) {
  const saved = plan.moving.map((p) => p.M.clone());
  try { this.setFold(plan, fold); return fn(); } finally { plan.moving.forEach((p, k) => p.M.copy(saved[k])); }
};

// The plan's own angle (shell.angle of its P about Q) for a canonical fold.
W.planAngleFor = function (plan, fold) {
  const sh = this.shell;
  const { e, P, Q } = plan;
  const a0 = sh.angle(e, P, Q), f0 = this.foldOf(e);
  const saved = plan.moving.map((p) => p.M.clone());
  sh.setAngle(plan, a0 + 1e-3);
  const s = Math.sign(wrap(this.foldOf(e) - f0)) || 1;
  plan.moving.forEach((p, k) => p.M.copy(saved[k]));
  return a0 + s * (fold - f0);
};

W.setFold = function (plan, fold) { this.shell.setAngle(plan, this.planAngleFor(plan, fold)); };

// Which way the swinging panel goes at a fold: 'up'/'down' when the panel
// it hangs from lies flat, else 'in' (toward the back of that panel, where
// a form closes) or 'out'.
W.foldDir = function (plan, fold) {
  if (Math.abs(fold) < FLAT) return '';
  const sh = this.shell;
  const { e, P, Q } = plan;
  return this.withFold(plan, fold, () => {
    const a = sh.axis(e, P).a.clone().applyMatrix4(P.M);
    const c = P.centroid.clone().applyMatrix4(P.M).sub(a);
    const n = sh.worldNormal(Q).normalize();
    if (Math.abs(n.y) > 0.9) return c.y > 0 ? 'up' : 'down';
    return c.dot(n) < 0 ? 'in' : 'out';
  });
};

const isSquare = (p) => {
  if (p.verts.length !== 4) return false;
  const L = p.verts[0].distanceTo(p.verts[1]);
  for (let k = 0; k < 4; k++) {
    const a = p.verts[k], b = p.verts[(k + 1) % 4], c = p.verts[(k + 2) % 4];
    if (Math.abs(a.distanceTo(b) - L) > L * 1e-4) return false;
    if (Math.abs(b.clone().sub(a).normalize().dot(c.clone().sub(b).normalize())) > 1e-4) return false;
  }
  return true;
};

// The fold this hinge is made for, when the workspace knows it:
// { fold, why } or { why } (not known).
W.intendedFold = function (plan) {
  const sh = this.shell;
  const e = plan.e;
  const comp = this.componentOf(plan.P);
  // its own 3D form (a 3D object, a form closed with Refold or by hand)
  if (!this.restFlat(comp)) {
    const [A, B] = ids(e);
    const f = wrap(-sh.flatAngle(e, A, B));
    if (Math.abs(f) >= FLAT) return { fold: f, why: 'as in its 3D form' };
  }
  // the folding direction that closes a form: the swinging side goes to the
  // back of the panel it hangs from (up, for a net lying on the table)
  const inward = (mag) => {
    const d = this.foldDir(plan, mag);
    return d === 'up' || d === 'in' ? mag : -mag;
  };
  // the solid the net closes into
  if (comp.every((p) => this.isPiecePanel(p))) {
    let r = null;
    try { r = matchClosure(comp, CLOSE_TYPES, (p) => sh.worldPoly(p)); } catch (err) { r = null; }
    if (r && r.closed) {
      const nrm = (vs) => vs[1].clone().sub(vs[0]).cross(vs[2].clone().sub(vs[0])).normalize();
      const [A, B] = ids(e);
      const ca = r.closed.get(A), cb = r.closed.get(B);
      if (ca && cb) {
        const mag = Math.acos(THREE.MathUtils.clamp(nrm(ca).dot(nrm(cb)), -1, 1));
        if (mag >= FLAT) return { fold: inward(mag), why: `as in the ${r.type === 'tetra' ? 'tetrahedron' : r.type === 'octa' ? 'octahedron' : r.type === 'icosa' ? 'icosahedron' : r.type === 'dodeca' ? 'dodecahedron' : r.type === 'cubocta' ? 'cuboctahedron' : r.type} it folds into` };
      }
    }
  }
  // a net of squares: a cube net
  if (comp.every(isSquare)) return { fold: inward(Math.PI / 2), why: 'a cube net' };
  return { why: comp.some((p) => p.verts.length === 3) ? 'triangles can fold into different solids, so the angle depends on which one you are making' : 'the solid this net makes is not known' };
};

// --------------------------------------------------------------- state

const mem = (ws) => ws.foldMemory || (ws.foldMemory = new Map());

W.tapClear = function (all = false) {
  this.tapPending = null;
  this.tapMarks = null;
  if (this.tapBlock) { this.blockPanels = null; this.tapBlock = false; }
  if (all) this.tapActive = null;
};

W.setTapActive = function (e, plan, via) {
  this.tapActive = { key: keyOf(e), via: via ? via.id : null, x: plan ? plan.P.id : null };
};

// ---------------------------------------------------------------- taps

W.foldTap = function (hit) {
  const P = hit && hit.panel;
  if (!P) return;
  if (this.anim) this.stopAnim();
  this.tapClear();
  const { opts, why } = this.tapHinges(P);
  if (!opts.length) {
    this.tapActive = null;
    this.app.toast(`P${P.no} has no hinge to fold about${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ' (its edges are cut or free). Join it to a neighbour with a hinge first.'}`, 5000);
    this.refreshStyles();
    return;
  }
  let pick = null;
  const near = hit.local ? this.edgeNear(P, hit.local, 0.3) : null;
  if (near) pick = opts.find((o) => o.e === near) || null;
  const act = this.tapActive && this.hingeByKey(this.tapActive.key);
  if (!pick && act && (this.tapActive.via === P.id || this.tapActive.x === P.id)) pick = opts.find((o) => o.e === act) || null;
  if (!pick && opts.length === 1) pick = opts[0];
  if (!pick) { this.tapAskHinge(P, opts); return; }
  this.tapAct(pick.e, P);
};

W.tapAskHinge = function (P, opts) {
  const marks = new Map();
  const choices = opts.map((o, k) => {
    const color = CHOICE[k % CHOICE.length];
    for (const u of o.e.uses) marks.set(useKey(u.panel, u.i), color);
    return { key: keyOf(o.e), no: o.e.no, swings: o.plan.P.no, color };
  });
  this.tapMarks = marks;
  this.tapPending = { kind: 'choose', pid: P.id, choices };
  this.app.toast(`P${P.no} has ${opts.length} hinges (outlined in colour): choose one in the bar, or tap P${P.no} near it.`, 5000);
  this.refreshStyles();
};

W.tapChoose = function (key) {
  const p = this.tapPending;
  if (!p || p.kind !== 'choose') return;
  const e = this.hingeByKey(key);
  const P = this.shell.panelById.get(p.pid);
  this.tapClear();
  if (!e || !P) { this.refreshStyles(); return; }
  this.tapAct(e, P);
};

// Fold or unfold hinge e (tapped on panel `via`).
W.tapAct = function (e, via) {
  const plan = this.tapPlan(e);
  if (plan.error) { this.app.toast(plan.error, 5000); return; }
  this.setTapActive(e, plan, via);
  const key = keyOf(e);
  const f0 = this.foldOf(e);
  if (Math.abs(f0) >= FLAT) { this.tapMove(plan, 0, { remember: f0, verb: 'flat' }); return; }
  const m = mem(this).get(key);
  if (m != null) { this.tapMove(plan, m, { verb: 'back' }); return; }
  const it = this.intendedFold(plan);
  if (it.fold == null) {
    this.app.toast(`Hinge ${e.no}: the fold angle is not known here (${it.why}). Drag P${plan.P.no} to the angle you want; after that a tap lays it flat, and the next tap folds it back to that angle.`, 7000);
    this.refreshStyles();
    return;
  }
  this.tapMove(plan, it.fold, { verb: 'fold', why: it.why });
};

// The joined edges a turn of the plan to `fold` would pull apart: glued
// seams and cut edges whose two sides meet now, across the moving side.
W.tapSeamsOpened = function (plan, fold) {
  const sh = this.shell;
  const mov = new Set(plan.moving.map((p) => p.id));
  const side = (k) => k.slice(0, k.lastIndexOf('#'));
  const glued = this.comp.seams.filter(([a, b]) => mov.has(side(a)) !== mov.has(side(b)));
  const cuts = sh.edges.filter((e) => e.shared && e.uses.length === 2 && e.type !== 'hinge' && sh.intact(e) && mov.has(e.uses[0].panel.id) !== mov.has(e.uses[1].panel.id));
  if (!glued.length && !cuts.length) return { glued: [], cuts: [] };
  const tol = this.edgeLen * 1e-4;
  const meets = (k1, k2) => {
    const A = sh.panelById.get(side(k1)), B = sh.panelById.get(side(k2));
    if (!A || !B) return false;
    const i = +k1.slice(k1.lastIndexOf('#') + 1), j = +k2.slice(k2.lastIndexOf('#') + 1);
    const wa = sh.worldPoly(A), wb = sh.worldPoly(B);
    return wa[i].distanceTo(wb[(j + 1) % wb.length]) < tol && wa[(i + 1) % wa.length].distanceTo(wb[j]) < tol;
  };
  return this.withFold(plan, fold, () => ({
    glued: glued.filter(([a, b]) => !meets(a, b)),
    cuts: cuts.filter((e) => !sh.intact(e)),
  }));
};

// The first panel the swinging side would pass through on its way to
// `fold`: { blocker, at } or null. Pairs already overlapping are ignored.
W.tapSweep = function (plan, fold) {
  const sh = this.shell;
  const mov = new Set(plan.moving);
  const filter = (a, b) => mov.has(a) !== mov.has(b);
  const before = new Set(sh.overlaps(filter).pairs.map(([a, b]) => `${a.id}|${b.id}`));
  const f0 = this.foldOf(plan.e);
  const n = Math.max(2, Math.ceil(Math.abs(fold - f0) / rad(4)));
  for (let k = 1; k <= n; k++) {
    const f = f0 + (fold - f0) * (k / n);
    const hitPair = this.withFold(plan, f, () => sh.overlaps(filter).pairs.find(([a, b]) => !before.has(`${a.id}|${b.id}`)));
    if (hitPair) return { blocker: mov.has(hitPair[0]) ? hitPair[1] : hitPair[0], at: f };
  }
  return null;
};

const angleText = (f) => `${Math.round(Math.abs(deg(f)) * 10) / 10}°`;

// Turn the plan's side to `fold` (animated, one Undo step), after checks.
W.tapMove = function (plan, fold, opts = {}) {
  const e = plan.e;
  const dir = this.foldDir(plan, Math.abs(fold) >= FLAT ? fold : (opts.remember || 0));
  const hit = this.tapSweep(plan, fold);
  if (hit) {
    this.blockPanels = new Set([hit.blocker]);
    this.tapBlock = true;
    this.refreshStyles();
    this.app.toast(`Not folded: P${plan.P.no} would pass through P${hit.blocker.no} (red) at ${angleText(hit.at)}${Math.abs(fold) >= FLAT ? ` on its way to ${angleText(fold)} ${dir}` : ' on its way to flat'}. Reverse folds it the other way; drag it for finer control.`, 7000);
    return false;
  }
  const open = this.tapSeamsOpened(plan, fold);
  // Snaps (joins Fold made on its own) are released without asking; any
  // other join it would open asks first.
  const snapK = this.snapSet ? this.snapSet() : new Set();
  const pk = (a, b) => [a, b].sort().join('~');
  const cutK = (c) => pk(useKey(c.uses[0].panel, c.uses[0].i), useKey(c.uses[1].panel, c.uses[1].i));
  const askGlued = open.glued.filter(([a, b]) => !snapK.has(pk(a, b)));
  const askCuts = open.cuts.filter((c) => !snapK.has(cutK(c)));
  const snapKeys = [...open.glued.filter(([a, b]) => snapK.has(pk(a, b))).map(([a, b]) => pk(a, b)), ...open.cuts.filter((c) => snapK.has(cutK(c))).map(cutK)];
  if ((askGlued.length || askCuts.length) && !opts.confirmed) {
    const marks = new Map();
    const names = [];
    const noOf = (k) => { const q = this.shell.panelById.get(k.slice(0, k.lastIndexOf('#'))); return q ? q.no : '?'; };
    for (const [a, b] of askGlued) { marks.set(a, COL.seam); marks.set(b, COL.seam); names.push(`P${noOf(a)}–P${noOf(b)}`); }
    for (const c of askCuts) { for (const u of c.uses) marks.set(useKey(u.panel, u.i), COL.seam); names.push(`P${c.uses[0].panel.no}–P${c.uses[1].panel.no}`); }
    const n = names.length;
    this.tapMarks = marks;
    this.tapPending = { kind: 'seams', key: keyOf(e), fold, opts, n, names };
    this.app.toast(`${opts.verb === 'flat' ? 'Laying' : 'Folding'} P${plan.P.no} opens ${n} joined seam${n === 1 ? '' : 's'} (red): ${names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ')}. Open ${n === 1 ? 'it' : 'them'} and fold, or ✕ to leave it closed.`, 7000);
    this.refreshStyles();
    return false;
  }
  const before = this.snapshot();
  if (open.glued.length) {
    const gone = new Set(open.glued.map((x) => x.join('~')));
    this.rememberPartners?.(open.glued);
    this.comp.seams = this.comp.seams.filter((x) => !gone.has(x.join('~')));
  }
  if (snapKeys.length && this.dropSnaps) this.dropSnaps(this.seamSnapKeys(snapKeys));
  this.pushHistory(before);
  if (opts.remember != null) mem(this).set(keyOf(e), opts.remember);
  plan.tap = { key: keyOf(e), fold, verb: opts.verb, why: opts.why, dir, opened: askGlued.length + askCuts.length, snaps: snapKeys.length, from: this.foldOf(e) };
  this.moving = new Set(plan.moving);
  const from = this.shell.angle(e, plan.P, plan.Q);
  this.anim = { kind: 'hinge', plan, from, to: this.planAngleFor(plan, fold), t: 0, dur: 0.45 };
  this.tapClear();
  this.refreshStyles();
  return true;
};

W.tapConfirm = function () {
  const p = this.tapPending;
  if (!p || p.kind !== 'seams') return;
  const e = this.hingeByKey(p.key);
  this.tapClear();
  if (!e) { this.refreshStyles(); return; }
  const plan = this.tapPlan(e);
  if (plan.error) { this.app.toast(plan.error, 5000); this.refreshStyles(); return; }
  this.tapMove(plan, p.fold, { ...p.opts, confirmed: true });
};

W.foldReverse = function () {
  if (this.anim) this.stopAnim();
  const e = this.tapActive && this.hingeByKey(this.tapActive.key);
  if (!e) { this.app.toast('Tap a panel first: Reverse turns its hinge the other way.'); return; }
  this.tapClear();
  const plan = this.tapPlan(e);
  if (plan.error) { this.app.toast(plan.error, 5000); return; }
  const f0 = this.foldOf(e);
  if (Math.abs(f0) >= FLAT) { this.tapMove(plan, -f0, { verb: 'reverse' }); return; }
  const key = keyOf(e);
  const m = mem(this).get(key);
  const next = m != null ? m : this.intendedFold(plan).fold;
  if (next == null) { this.app.toast(`Hinge ${e.no}: no angle to reverse yet. Drag P${plan.P.no} to fold it.`, 5000); return; }
  mem(this).set(key, -next);
  this.app.toast(`Hinge ${e.no}: the next tap folds P${plan.P.no} ${angleText(next)} ${this.foldDir(plan, -next)}.`, 4000);
  this.refreshStyles();
};

// After a tap's motion lands: join edges that meet there, close the form
// if it closed, report.
const endTurn1 = W.endTurn;
W.endTurn = function (plan, snap = true) {
  const s = this.foldSwing && this.foldSwing.plan === plan ? this.foldSwing : null;
  const start = s && s.tapFrom != null ? s.tapFrom : null;
  const tap = plan && plan.tap;
  endTurn1.call(this, plan, tap ? false : snap);
  if (!tap) {
    // A drag: its hinge becomes the active one. Laid flat by the drag, the
    // angle it had is remembered for the next tap.
    if (s && plan.e && !plan.error) {
      const e = this.hingeByKey(`${[plan.P.id, plan.Q.id].sort().join('|')}`);
      if (e) {
        const f = this.foldOf(e);
        if (Math.abs(f) < FLAT && start != null && Math.abs(start) >= FLAT) mem(this).set(keyOf(e), start);
        this.tapActive = { key: keyOf(e), via: plan.P.id, x: plan.P.id };
        this.tapClear();
        this.refreshStyles();
      }
    }
    return;
  }
  const sh = this.shell;
  const pid = plan.P.id, qid = plan.Q.id;
  const moved = new Set(plan.moving.map((p) => p.id));
  // edges that meet where it landed
  let comp = this.componentOf(sh.panelById.get(pid));
  const uses = this.openUses(comp);
  const pairs = [];
  const taken = new Set();
  for (const m of uses) {
    if (!moved.has(m.p.id) || taken.has(useKey(m.p, m.i))) continue;
    const f = uses.find((x) => !moved.has(x.p.id) && !taken.has(useKey(x.p, x.i)) && this.usesMeet(m, x, this.edgeLen * 1e-4));
    if (f) { pairs.push([m, f]); taken.add(useKey(m.p, m.i)); taken.add(useKey(f.p, f.i)); }
  }
  let closed = false, said = '';
  if (pairs.length) {
    this.recordSeams(pairs);
    const t0 = this.app.toast;
    this.app.toast = (m) => { said = m; };
    try { closed = this.checkClosure(sh.panelById.get(pid)); } finally { this.app.toast = t0; }
    this.refreshStyles();
  }
  const e = this.hingeByKey(tap.key);
  const P = sh.panelById.get(pid), Q = sh.panelById.get(qid);
  const no = e ? e.no : '?';
  const joined = pairs.length ? ` ${pairs.length} edge${pairs.length === 1 ? '' : 's'} met and ${pairs.length === 1 ? 'was' : 'were'} joined (${pairs.slice(0, 4).map(([m, f]) => `P${m.p.no}–P${f.p.no}`).join(', ')}${pairs.length > 4 ? ' …' : ''})${closed ? '; the form is closed' : ''}.` : '';
  const opened = `${tap.snaps ? ` Released the ${tap.snaps === 1 ? 'snap' : `${tap.snaps} snaps`} that held it shut; its hinge stays.` : ''}${tap.opened ? ` ${tap.opened} seam${tap.opened === 1 ? '' : 's'} opened.` : ''}`;
  let msg;
  if (tap.verb === 'flat') msg = `P${P ? P.no : '?'} laid flat on P${Q ? Q.no : '?'} (hinge ${no} at 0°).${opened} Tap it again to fold it back ${angleText(tap.from)} ${tap.dir}.`;
  else if (tap.verb === 'reverse') msg = `Hinge ${no} reversed: P${P ? P.no : '?'} is folded ${angleText(tap.fold)} ${tap.dir}.${opened}${joined}`;
  else msg = `P${P ? P.no : '?'} folded ${angleText(tap.fold)} ${tap.dir} about hinge ${no}${tap.verb === 'back' ? ' (back to where it was)' : tap.why ? ` (${tap.why})` : ''}.${opened}${joined} Tap it again to lay it flat.`;
  if (said && !closed) msg += ` ${said}`;
  this.app.toast(msg, 6000);
  this.refreshStyles();
  this.app.notify?.();
};

// The drag's starting fold, for the memory above.
const startSwing1 = T.startSwing;
T.startSwing = function (ptr, hit) {
  const s = startSwing1.call(this, ptr, hit);
  if (s && s.plan && s.plan.e) {
    const ws = this.ws;
    s.tapFrom = ws.foldOf(s.plan.e);
    // the dragged hinge is the active one from now on
    ws.tapClear();
    ws.tapActive = { key: keyOf(s.plan.e), via: s.plan.P.id, x: s.plan.P.id };
    ws.refreshStyles();
  }
  return s;
};

// Fold tool: a press that does not move is a tap.
const beginOpen1 = T.beginOpen;
T.beginOpen = function (ptr, hit, grip = false) {
  const ws = this.ws;
  const g = beginOpen1.call(this, ptr, hit, grip);
  if (!g || grip || ws.state.mtool !== 'fold') return g;
  const det = this.dragDetector(ptr, hit);
  let dragged = false;
  const move0 = g.move, end0 = g.end, rebase0 = g.rebase;
  g.rebase = (p) => { if (!dragged && det.rebase) det.rebase(p); if (rebase0) rebase0(p); };
  g.move = (p) => { if (!dragged && det(p)) dragged = true; move0(p); };
  g.end = (p) => {
    if (dragged) return end0(p);
    ws.hideTag();
    ws.showHingeLine(null);
    ws.foldTap(hit);
  };
  return g;
};

// A drag on a glued panel: say how to open it.
const beginTurn1 = W.beginTurn;
W.beginTurn = function () {
  if (this.state.mtool === 'fold' && this.comp.seams.length) {
    const plan = this.plan();
    if (!plan.error) {
      const mov = new Set(plan.moving.map((p) => p.id));
      const side = (k) => k.slice(0, k.lastIndexOf('#'));
      const glued = this.comp.seams.filter(([a, b]) => mov.has(side(a)) !== mov.has(side(b)));
      if (glued.length) {
        const marks = new Map();
        for (const [a, b] of glued) { marks.set(a, COL.seam); marks.set(b, COL.seam); }
        this.tapMarks = marks;
        this.refreshStyles();
        this.app.toast(`P${plan.P.no} is held by ${glued.length} joined seam${glued.length === 1 ? '' : 's'} (red). Tap P${plan.P.no} to open ${glued.length === 1 ? 'it' : 'them'} (it asks first), or cut ${glued.length === 1 ? 'that edge' : 'those edges'} with Cut.`, 6000);
        return null;
      }
    }
  }
  return beginTurn1.call(this);
};

// ---------------------------------------------------------- appearance

const edgeStyle1 = W.edgeStyle;
W.edgeStyle = function (p, e, okEdges) {
  if (this.state.mtool === 'fold' && !this.clean) {
    const u = e.uses.find((x) => x.panel === p);
    const k = u && useKey(p, u.i);
    if (this.tapMarks && k && this.tapMarks.has(k)) return { color: this.tapMarks.get(k), w: this.edgeLen * 0.022 * 2.8 };
    if (this.tapActive && !this.tapPending && e.shared && e.uses.length === 2 && keyOf(e) === this.tapActive.key) return { color: COL.active, w: this.edgeLen * 0.022 * 3 };
    // the hinge last dragged keeps its own 'chosen' outline in the older
    // drag code; once a tap has moved on to another hinge, show only that one
    const sh = this.sel.hinge;
    if (this.tapActive && sh === e && sh.uses.length === 2 && keyOf(sh) !== this.tapActive.key) {
      this.sel.hinge = null;
      try { return edgeStyle1.call(this, p, e, okEdges); } finally { this.sel.hinge = sh; }
    }
  }
  return edgeStyle1.call(this, p, e, okEdges);
};

// The bar: the active hinge and its direction, Reverse; or the question.
W.foldBarSync = function () {
  const bar = $('#foldBar');
  if (!bar) return;
  const on = this.state.mtool === 'fold' && !this.placing;
  if (!on && (this.tapActive || this.tapPending)) { this.tapClear(true); }
  const p = on ? this.tapPending : null;
  const e = on && this.tapActive ? this.hingeByKey(this.tapActive.key) : null;
  if (on && this.tapActive && !e) this.tapActive = null;
  const show = !!(p || e);
  bar.hidden = !show;
  document.body.classList.toggle('folding', show);
  if (!show) return;
  const text = $('#foldText'), choices = $('#foldChoices'), go = $('#foldGo'), rev = $('#foldReverse');
  let html = '';
  if (p && p.kind === 'choose') {
    const P = this.shell.panelById.get(p.pid);
    text.textContent = `P${P ? P.no : ''}: which hinge?`;
    html = p.choices.map((c) => `<button type="button" data-fold-hinge="${c.key}" style="border:2px solid ${c.color}" title="Fold about hinge ${c.no}: P${c.swings} swings">Hinge ${c.no} · P${c.swings}</button>`).join('');
    go.hidden = true; rev.hidden = true;
  } else if (p && p.kind === 'seams') {
    text.textContent = `Opens ${p.n} joined seam${p.n === 1 ? '' : 's'} (red): ${p.names.slice(0, 3).join(', ')}${p.n > 3 ? ' …' : ''}`;
    go.textContent = `Open seam${p.n === 1 ? '' : 's'} & ${p.opts.verb === 'flat' ? 'unfold' : 'fold'}`;
    go.hidden = false; rev.hidden = true;
  } else {
    const plan = this.tapPlan(e);
    const f = this.foldOf(e);
    const swing = plan.error ? '' : ` · P${plan.P.no} on P${plan.Q.no}`;
    let state;
    if (Math.abs(f) >= FLAT) state = `${angleText(f)} ${plan.error ? '' : this.foldDir(plan, f)}`;
    else {
      const m = mem(this).get(keyOf(e));
      let next = m;
      if (next == null && !plan.error) {
        // (the intended angle looks at the whole net: worked out once per change)
        const sig = `${keyOf(e)}|${this.changes || 0}|${this.shell.panels.length}`;
        if (!this.tapNextCache || this.tapNextCache.sig !== sig) this.tapNextCache = { sig, fold: this.intendedFold(plan).fold };
        next = this.tapNextCache.fold;
      }
      state = next == null ? 'flat · angle not known: drag to set it' : `flat · tap folds ${angleText(next)} ${this.foldDir(plan, next)}`;
    }
    text.textContent = `Hinge ${e.no}${swing}: ${state}`;
    go.hidden = true; rev.hidden = false;
  }
  if (choices.dataset.html !== html) { choices.innerHTML = html; choices.dataset.html = html; }
  document.body.style.setProperty('--foldbar', `${Math.round(bar.getBoundingClientRect().height)}px`);
};

const refreshStyles1 = W.refreshStyles;
W.refreshStyles = function () {
  const r = refreshStyles1.call(this);
  this.foldBarSync();
  return r;
};

// Another tool, adding shapes, Undo: nothing stays asked.
const setModeTool1 = W.setModeTool;
W.setModeTool = function (key) {
  this.tapClear(key !== 'fold');
  return setModeTool1.call(this, key);
};
const restoreSnapshot1 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  this.tapClear();
  return restoreSnapshot1.call(this, snap);
};
for (const k of ['undo', 'redo']) {
  const f = W[k];
  if (f) W[k] = function (...a) { const r = f.apply(this, a); this.foldBarSync(); return r; };
}

if (typeof document !== 'undefined') {
  const ws = () => window.app && window.app.solids;
  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('#foldBar button');
    if (!t) return;
    ev.stopPropagation();
    const w = ws();
    if (!w) return;
    if (t.dataset.foldHinge) w.tapChoose(t.dataset.foldHinge);
    else if (t.id === 'foldReverse') w.foldReverse();
    else if (t.id === 'foldGo') w.tapConfirm();
    else if (t.id === 'foldCancel') { const had = w.tapPending; w.tapClear(!had); w.refreshStyles(); w.app.toast(had ? 'Left as it is.' : 'Hinge released.', 2000); }
  }, true);
}
