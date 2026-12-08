// Fold: tap to fold and unfold, one hinge at a time.
//
// With Fold on, a tap on a panel works its hinge, from the form as it is now:
//  - The hinge: only hinges the tapped panel itself swings about are
//    offered. A tap near one of them takes it; a panel with one uses it;
//    with several, they are outlined in colour and the bar asks which (tap
//    one there, or tap the panel near it).
//  - Flat (0° between the two panels): it folds to the angle it had before
//    it was laid flat (the same angle and direction), else to the angle the
//    form is made for: its own 3D form (a 3D object, or a form closed with
//    Refold or by hand), the fold that closes an opening of a 3D form (a
//    face added where one is missing: its free edges land on the opening's
//    edges), the solid its net closes into, or 90° in a net of
//    squares (a cube net), folding up: a panel lying flat on the table lifts
//    upward (Reverse folds it down). Otherwise the angle is not known
//    (triangles alone can make several solids): drag the panel to set it.
//  - Folded: it goes back to flat, and its angle is remembered for the next
//    tap. On a closed form (a cube), a face swings 90° out about its hinge;
//    the next tap brings it back to the exact closed pose and snaps it shut.
// Whatever swings is the side away from the panel that stays put; a tapped
// face resting on the table lifts with its side when the face across the
// hinge lies on the table too (a flat net), and otherwise the table is in
// its way: nothing moves and the table is shown red there.
// Joins that only hold the form closed (snaps, the seams Refold glued, a 3D
// object's cut edges) are released as the panel swings, without asking;
// hinges (including those made with Cut & Join or in Edit) stay. Edges that
// come together where it lands are joined as snaps, and a form that closes
// becomes a solid. A motion that would pass a panel through another is
// refused, with the panel named.
// Each tap (with the joins it releases or makes) is one Undo step. The bar
// shows the active hinge and its direction; Reverse folds it the other way.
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

// The plan that swings P itself about hinge e (P's side of the hinge moves),
// or { error }. The panel a form rests on (its base) swings too when the
// other side can stay where it is: it then becomes the base (`rebase`). A
// base lying on the table whose other side has nothing on the table cannot
// swing: the table is in its way ({ error, table: true }).
W.tapPlanFor = function (e, P) {
  const sh = this.shell;
  const plan = sh.plan(P, e, 'group');
  if (!plan.error || plan.loop) return plan;
  if (e.type !== 'hinge' || !e.shared || e.uses.length !== 2 || !sh.intact(e)) return plan;
  const Q = sh.other(e, P);
  const side = sh.hingeComponent(P, e);
  if (side.has(Q)) return plan;
  const root = sh.rootOf(sh.hingeComponent(P));
  if (!side.has(root) || root !== P) return plan;
  const rest = [...sh.hingeComponent(Q, e)];
  const anchor = rest.find((p) => this.lyingFlat(p)) || (this.lyingFlat(P) ? null : Q);
  if (!anchor) return { error: `P${P.no} rests on the table, so it cannot swing out: the table is in its way.`, table: true };
  return { P, Q, e, mode: 'group', moving: [...side], rebase: anchor };
};

// The hinges a tap on P can swing P about: { opts: [{ e, plan }], why,
// table } (table: P rests on the table and nothing else can hold the form).
W.tapHinges = function (P) {
  const opts = [];
  let why = '', table = false;
  for (const e of P.edges) {
    if (!e.shared || e.type !== 'hinge' || e.uses.length !== 2) continue;
    const plan = this.tapPlanFor(e, P);
    if (plan.error) {
      if (plan.table) table = true;
      else if (plan.loop) why = why || plan.error;
      continue;
    }
    opts.push({ e, plan });
  }
  return { opts, why, table: table && !opts.length };
};

// The plan for the active hinge: the panel tapped last swings, as it did.
W.tapActivePlan = function (e) {
  const a = this.tapActive;
  const P = a && a.x ? this.shell.panelById.get(a.x) : null;
  if (P && e.uses.some((u) => u.panel === P)) {
    const p = this.tapPlanFor(e, P);
    if (!p.error) return p;
  }
  return this.tapPlan(e);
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

// The fold (one of the angles regular solids are folded at, either way)
// that brings two or more free edges of the swinging side onto free edges
// of the rest of the form, the most of them; null when none does.
const CLOSING = [90, 180 - 70.5288, 70.5288, 180 - 138.1897, 180 - 116.5651, 180 - 125.2644].map((d) => (d * Math.PI) / 180);
W.closingFold = function (plan, comp) {
  const sh = this.shell;
  const tol = this.edgeLen * 1e-3;
  const moving = new Set(plan.moving);
  const free = (p) => p.edges.map((e, i) => (e.uses.length === 1 && !this.isSeamed(p, i) ? i : -1)).filter((i) => i >= 0);
  const still = [];
  for (const p of comp) if (!moving.has(p)) { const w = sh.worldPoly(p); for (const i of free(p)) still.push([w[i], w[(i + 1) % w.length]]); }
  if (still.length < 2) return null;
  const count = () => {
    let n = 0;
    for (const p of plan.moving) {
      const w = sh.worldPoly(p);
      for (const i of free(p)) { const a = w[i], b = w[(i + 1) % w.length]; if (still.some(([c, d]) => a.distanceTo(d) < tol && b.distanceTo(c) < tol)) n++; }
    }
    return n;
  };
  let best = null;
  for (const mag of CLOSING) for (const f of [mag, -mag]) {
    const n = this.withFold(plan, f, count);
    if (n >= 2 && (!best || n > best.n)) best = { f, n };
  }
  return best ? best.f : null;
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
  // a face added at an opening of a 3D form: the fold that lands its free
  // edges on the opening's edges (it closes the opening)
  if (!this.restFlat(comp)) {
    const cl = this.closingFold(plan, comp);
    if (cl) return { fold: cl, why: 'it closes the opening' };
  }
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

// The table where it blocks a tap, in red: a halo around a face resting on
// it ({ panel }), or a patch where a swing would go down through it
// ({ point }). It goes with the next tap, another tool, Undo, or after a
// few seconds.
W.showTableMark = function ({ panel = null, point = null } = {}) {
  this.clearTableMark();
  const L = this.edgeLen;
  const y = L * 0.004;
  let geo;
  if (panel) {
    const w = this.shell.worldPoly(panel);
    const c = w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
    const shape = new THREE.Shape(w.map((v) => new THREE.Vector2(c.x + (v.x - c.x) * 1.22, -(c.z + (v.z - c.z) * 1.22))));
    geo = new THREE.ShapeGeometry(shape);
  } else if (point) {
    geo = new THREE.CircleGeometry(L * 0.35, 40);
    geo.translate(point.x, -point.z, 0);
  } else return;
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  const mat = new THREE.MeshBasicMaterial({ color: 0xe0452b, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'fold-table-block';
  m.renderOrder = 5;
  this.shellGroup.add(m);
  this.tableMark = m;
  clearTimeout(this.tableMarkTimer);
  this.tableMarkTimer = setTimeout(() => this.clearTableMark(), 6000);
};

W.clearTableMark = function () {
  clearTimeout(this.tableMarkTimer);
  const m = this.tableMark;
  if (!m) return;
  this.tableMark = null;
  m.parent?.remove(m);
  m.geometry.dispose();
  m.material.dispose();
};

W.tapClear = function (all = false) {
  this.tapPending = null;
  this.tapMarks = null;
  this.clearTableMark();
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
  const { opts, why, table } = this.tapHinges(P);
  if (!opts.length) {
    this.tapActive = null;
    if (table) {
      // the face it rests on: the table holds it (shown red around it)
      this.showTableMark({ panel: P });
      this.app.toast(`P${P.no} rests on the table, so it cannot swing out: the table is in its way (red). Tap another face, or turn the form with Rotate to bring P${P.no} up first.`, 6000);
    } else {
      this.app.toast(`P${P.no} has no hinge to fold about${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ' (its edges are cut or free). Join it to a neighbour with a hinge first.'}`, 5000);
    }
    this.refreshStyles();
    return;
  }
  // P itself swings: only hinges it can swing about are offered. A tap
  // close to one of them picks it; the hinge it swung about last is kept.
  let pick = null;
  const near = hit.local ? this.edgeNear(P, hit.local, 0.2) : null;
  if (near) pick = opts.find((o) => o.e === near) || null;
  const act = this.tapActive && this.hingeByKey(this.tapActive.key);
  if (!pick && act && this.tapActive.x === P.id) pick = opts.find((o) => o.e === act) || null;
  if (!pick && opts.length === 1) pick = opts[0];
  if (!pick) { this.tapAskHinge(P, opts); return; }
  this.tapAct(pick.e, P, pick.plan);
};

W.tapAskHinge = function (P, opts) {
  const marks = new Map();
  const choices = opts.map((o, k) => {
    const color = CHOICE[k % CHOICE.length];
    for (const u of o.e.uses) marks.set(useKey(u.panel, u.i), color);
    return { key: keyOf(o.e), no: o.e.no, swings: o.plan.P.no, stays: o.plan.Q.no, n: o.plan.moving.length, color };
  });
  this.tapMarks = marks;
  this.tapPending = { kind: 'choose', pid: P.id, choices };
  this.app.toast(`P${P.no} can swing about ${opts.length} hinges (outlined in colour): choose one in the bar, or tap P${P.no} close to it. The panel across the hinge stays where it is.`, 5000);
  this.refreshStyles();
};

W.tapChoose = function (key) {
  const p = this.tapPending;
  if (!p || p.kind !== 'choose') return;
  const e = this.hingeByKey(key);
  const P = this.shell.panelById.get(p.pid);
  this.tapClear();
  if (!e || !P) { this.refreshStyles(); return; }
  const plan = this.tapPlanFor(e, P);
  this.tapAct(e, P, plan.error ? null : plan);
};

// Fold or unfold hinge e (tapped on panel `via`).
W.tapAct = function (e, via, plan0 = null) {
  const plan = plan0 || (via ? this.tapPlanFor(e, via) : this.tapPlan(e));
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

// The first thing the swinging side would pass through on its way to
// `fold`: { blocker, at } (a panel) or { table, at, point } (the table, when
// `table` is set: a panel would go down through it), or null. Pairs already
// overlapping, and panels already below the table, are ignored.
W.tapSweep = function (plan, fold, table = false) {
  const sh = this.shell;
  const mov = new Set(plan.moving);
  const filter = (a, b) => mov.has(a) !== mov.has(b);
  const before = new Set(sh.overlaps(filter).pairs.map(([a, b]) => `${a.id}|${b.id}`));
  const tol = this.edgeLen * 0.02;
  const low = () => {
    let best = null;
    for (const p of plan.moving) for (const v of sh.worldPoly(p)) if (!best || v.y < best.y) best = v;
    return best;
  };
  const floor = Math.min(-tol, low().y - tol);
  const f0 = this.foldOf(plan.e);
  const n = Math.max(2, Math.ceil(Math.abs(fold - f0) / rad(4)));
  for (let k = 1; k <= n; k++) {
    const f = f0 + (fold - f0) * (k / n);
    const hit = this.withFold(plan, f, () => {
      const pair = sh.overlaps(filter).pairs.find(([a, b]) => !before.has(`${a.id}|${b.id}`));
      if (pair) return { blocker: mov.has(pair[0]) ? pair[1] : pair[0], at: f };
      if (table) { const v = low(); if (v.y < floor) return { table: true, at: f, point: v.clone().setY(0) }; }
      return null;
    });
    if (hit) return hit;
  }
  return null;
};

const angleText = (f) => `${Math.round(Math.abs(deg(f)) * 10) / 10}°`;

// The joins the swinging side of a plan is held to the rest by, other than
// its hinge: glued seams and cut edges whose two sides meet now. These close
// the form (Fold's snaps, Refold's seams, a 3D object's own closed edges);
// a tap releases those its motion pulls apart. Hinges (the panel's own, any
// made with Cut & Join or Edit) never cross between the two sides of a hinge
// plan, so they are kept.
W.tapReleases = function (plan, fold) {
  const open = this.tapSeamsOpened(plan, fold);
  const pk = (a, b) => [a, b].sort().join('~');
  const cutK = (c) => pk(useKey(c.uses[0].panel, c.uses[0].i), useKey(c.uses[1].panel, c.uses[1].i));
  const snapK = this.snapSet ? this.snapSet() : new Set();
  const keys = [...open.glued.map(([a, b]) => pk(a, b)), ...open.cuts.map(cutK)];
  const names = [...open.glued.map(([a, b]) => [a, b].map((k) => this.shell.panelById.get(k.slice(0, k.lastIndexOf('#'))))), ...open.cuts.map((c) => c.uses.map((u) => u.panel))]
    .map(([x, y]) => `P${x ? x.no : '?'}–P${y ? y.no : '?'}`);
  return { glued: open.glued, cuts: open.cuts, keys, snapKeys: keys.filter((k) => snapK.has(k)), names };
};

// Turn the plan's side to `fold` (animated, one Undo step), after checks.
W.tapMove = function (plan, fold, opts = {}) {
  const e = plan.e;
  const dir = this.foldDir(plan, Math.abs(fold) >= FLAT ? fold : (opts.remember || 0));
  // a tap's own motion (folding toward the form, laying flat) does not go
  // down through the table; Reverse and a fold back to an angle set before
  // go where they were asked to
  // (a tap that opens a form has checked its swing already: tapopen.js)
  const hit = opts.swept ? null : this.tapSweep(plan, fold, opts.verb === 'fold' || opts.verb === 'flat' || opts.verb === 'open');
  if (hit) {
    const to = Math.abs(fold) >= FLAT ? ` on its way to ${angleText(fold)} ${dir}` : ' on its way to flat';
    if (hit.table) {
      this.showTableMark({ point: hit.point });
      this.app.toast(`Not folded: P${plan.P.no} would go down through the table (red) at ${angleText(hit.at)}${to}. Turn the form with Rotate to give it room, or Reverse to fold it the other way; drag it for finer control.`, 7000);
      this.refreshStyles();
      return false;
    }
    this.blockPanels = new Set([hit.blocker]);
    this.tapBlock = true;
    this.refreshStyles();
    this.app.toast(`Not folded: P${plan.P.no} would pass through P${hit.blocker.no} (red) at ${angleText(hit.at)}${to}. Reverse folds it the other way; drag it for finer control.`, 7000);
    return false;
  }
  const rel = this.tapReleases(plan, fold);
  const before = this.snapshot();
  if (rel.glued.length) {
    const gone = new Set(rel.glued.map((x) => x.join('~')));
    this.rememberPartners?.(rel.glued);
    this.comp.seams = this.comp.seams.filter((x) => !gone.has(x.join('~')));
  }
  // a released snap that was a glued seam is forgotten; a cut edge's two
  // sides stay a snap (they snap together again when they meet)
  if (rel.snapKeys.length && this.dropSnaps) this.dropSnaps(this.seamSnapKeys(rel.snapKeys));
  // the side across the hinge stays: it holds the form from now on
  if (plan.rebase) this.shell.setBase(plan.rebase);
  this.pushHistory(before);
  if (opts.remember != null) mem(this).set(keyOf(e), opts.remember);
  plan.tap = { key: keyOf(e), fold, verb: opts.verb, why: opts.why, dir, released: rel.keys.length, names: rel.names, from: this.foldOf(e), tapped: opts.tapped || null, n: plan.moving.length };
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
  const plan = this.tapActivePlan(e);
  if (plan.error) { this.app.toast(plan.error, 5000); this.refreshStyles(); return; }
  this.tapMove(plan, p.fold, { ...p.opts, confirmed: true });
};

W.foldReverse = function () {
  if (this.anim) this.stopAnim();
  const e = this.tapActive && this.hingeByKey(this.tapActive.key);
  if (!e) { this.app.toast('Tap a panel first: Reverse turns its hinge the other way.'); return; }
  this.tapClear();
  const plan = this.tapActivePlan(e);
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
  // (a tap that opens the form joins nothing: edges it passes or lands
  // beside are left as they are)
  const opening = tap.verb === 'open';
  for (const m of opening ? [] : uses) {
    if (!moved.has(m.p.id) || taken.has(useKey(m.p, m.i))) continue;
    const f = uses.find((x) => !moved.has(x.p.id) && !taken.has(useKey(x.p, x.i)) && this.usesMeet(m, x, this.edgeLen * 1e-4));
    if (f) { pairs.push([m, f]); taken.add(useKey(m.p, m.i)); taken.add(useKey(f.p, f.i)); }
  }
  // a cut edge whose two sides are together again (a closed form's own
  // edge, a snap released before) is shut by the edge itself: it is a snap
  // now, like the edges that met above
  const shut = [];
  for (const e of opening ? [] : sh.edges) {
    if (!e.shared || e.uses.length !== 2 || e.type === 'hinge' || !sh.intact(e)) continue;
    const [u, v] = e.uses;
    if (moved.has(u.panel.id) === moved.has(v.panel.id)) continue;
    const m = moved.has(u.panel.id) ? u : v, f = m === u ? v : u;
    shut.push([{ p: m.panel, i: m.i }, { p: f.panel, i: f.i }]);
  }
  if (shut.length && this.snapCtx && this.addSnaps) this.addSnaps(shut.map(([m, f]) => [useKey(m.p, m.i), useKey(f.p, f.i)]));
  pairs.push(...shut);
  let closed = false, said = '';
  if (pairs.length) {
    if (pairs.length > shut.length) this.recordSeams(pairs.slice(0, pairs.length - shut.length));
    const t0 = this.app.toast;
    this.app.toast = (m) => { said = m; };
    try { closed = this.checkClosure(sh.panelById.get(pid)); } finally { this.app.toast = t0; }
    this.refreshStyles();
  }
  const e = this.hingeByKey(tap.key);
  const P = sh.panelById.get(pid), Q = sh.panelById.get(qid);
  const no = e ? e.no : '?';
  const joined = pairs.length ? ` ${pairs.length} edge${pairs.length === 1 ? '' : 's'} met and snapped shut (${pairs.slice(0, 4).map(([m, f]) => `P${m.p.no}–P${f.p.no}`).join(', ')}${pairs.length > 4 ? ' …' : ''})${closed ? '; the form is closed' : ''}.` : '';
  const r = tap.released || 0;
  const opened = r ? ` Released the ${r === 1 ? 'join' : `${r} joins`} that held it shut (${tap.names.slice(0, 4).join(', ')}${r > 4 ? ' …' : ''}); its hinge stays.` : '';
  let msg;
  if (tap.verb === 'open') msg = this.tapOpenText ? this.tapOpenText(plan, tap, no, opened, joined) : `P${P ? P.no : '?'} opened ${angleText(tap.from)} about hinge ${no}.${opened}`;
  else if (tap.verb === 'flat') msg = `P${P ? P.no : '?'} swung ${angleText(tap.from)} ${tap.dir === 'in' ? 'out' : tap.dir === 'out' ? 'in' : tap.dir === 'up' ? 'down' : 'up'} and lies flat on P${Q ? Q.no : '?'} (hinge ${no} at 0°).${opened} Tap it again to fold it back ${angleText(tap.from)} ${tap.dir}${r ? ' and snap it shut' : ''}.`;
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
        this.app.toast(`P${plan.P.no} is held by ${glued.length} joined seam${glued.length === 1 ? '' : 's'} (red). Tap P${plan.P.no} to swing it open (its joins are released, its hinge stays), or cut ${glued.length === 1 ? 'that edge' : 'those edges'} with Cut.`, 6000);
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
    html = p.choices.map((c) => `<button type="button" data-fold-hinge="${c.key}" style="border:2px solid ${c.color}" title="P${c.swings} swings about hinge ${c.no}, its edge with P${c.stays}${c.n > 1 ? ` (${c.n} panels swing)` : ''}; P${c.stays} stays">Hinge ${c.no} · P${c.stays}</button>`).join('');
    go.hidden = true; rev.hidden = true;
  } else if (p && p.kind === 'seams') {
    text.textContent = `Opens ${p.n} joined seam${p.n === 1 ? '' : 's'} (red): ${p.names.slice(0, 3).join(', ')}${p.n > 3 ? ' …' : ''}`;
    go.textContent = `Open seam${p.n === 1 ? '' : 's'} & ${p.opts.verb === 'flat' ? 'unfold' : 'fold'}`;
    go.hidden = false; rev.hidden = true;
  } else {
    const plan = this.tapActivePlan(e);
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
