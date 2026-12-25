// One workspace (no Shape / Solid modes). Flat nets, folded forms and
// polyhedra share one table and one set of tools: Fold, Cut & Join, Edit,
// Remove, Move and Rotate work on whatever you press, flat or folded.
// Nothing folds or unfolds by itself; Unfold, Refold, Arrange and
// Alternate at the top are the only global actions.
//
// Adding a panel is predictable:
//  - Shapes and 3D Objects each have a picker in the left toolbar. Placement
//    stays on until Done (in the bar at the bottom), the picker again, Esc,
//    or another tool. A miss never ends it.
//  - Press near an edge: the edge (orange) and the new panel (green) show
//    before anything changes. Slide to another edge to change it; release to
//    attach. With a mouse the same preview follows the pointer.
//  - A free edge, or an edge of a flat net that closes when folded (its
//    partner lies elsewhere in the net), takes the panel at once.
//  - An edge that is joined now (a seam of a folded form) has to open for
//    the panel: the preview turns amber, the face that comes free is shown,
//    and one confirmation (the bar's button, or a second press on the same
//    edge) does it, as one Undo step.
//  - Red: the panel would overlap or pass through a face (outlined); nothing
//    is added.
//  - Released away from every edge: nothing is added, placement stays on and
//    the last proposal stays shown; tap it to add it there, or press nearer
//    an edge.
//  - A shape on its own (not attached) only with Loose switched on in the
//    bar, or on an empty table.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { MODE_TOOLS, POLYHEDRA, UNIT } from './modes.js';
import { SHAPES, shapeByKey, regularPolygon, attachedPolygon } from './pieces.js';
import { TEMPLATES } from './polyhedra.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const segDist = (p, a, b) => {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(p);
};
const centroid = (w) => w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
// Free edges carry no number (only edges between two faces are numbered).
const edgeLabel = (P, i, kind) => { const e = P.edges[i]; return e && e.no ? `edge ${e.no} of P${P.no}` : `${kind === 'glued' ? 'the joined' : 'a free'} edge of P${P.no}`; };

// ------------------------------------------------------------ one mode

// The workspace stays in the panel mode for good: no switch, and no fold or
// unfold of everything on a switch. (Older calls land here harmlessly.)
W.setMode = function () {
  this.state.mode = 'shape';
  this.app.notify?.();
};
MODE_TOOLS.solid = MODE_TOOLS.shape;
for (const t of MODE_TOOLS.shape) {
  if (t.key === 'move') t.tip = 'Drag a shape, a net or a folded object to move it whole; near a matching free edge of another piece it snaps on and joins with a hinge';
  if (t.key === 'rotate') t.tip = 'Drag a net or a folded object to turn it as a whole; its connections and folds stay';
  if (t.key === 'preview') t.tip = 'Show or hide a translucent preview of each flat net’s folded form beside it (read-only; it follows your edits)';
}

// Arrange never unfolds what you folded: with every object lying flat it
// lays the nets out side by side (as before); with a folded object on the
// table, each object is set down as it is and moved aside only to clear
// another.
const arrange0 = W.arrangeAll;
W.arrangeAll = function () {
  const folded = this.shell.pieces().some((c) => c.some((p) => !this.lyingFlat(p)));
  if (!folded || this.comp.isEmpty()) return arrange0.call(this);
  this.tools.finishAll(); this.placing = null; this.hidePlacePreview(); this.clearDetach();
  this.setDownAll();
};

// ----------------------------------------------------------- placement

const kindName = (ws, kind) => (kind === 'solid' ? TEMPLATES[ws.state.solidType].name : shapeByKey(ws.state.shapeType).name);

W.startPlacing = function (kind) {
  kind = kind || this.lastPlaceKind || 'shape';
  // Adding takes the model: Brush or Fill is put away first (tap it to paint again).
  this.drawPutAway?.();
  this.tools.finishAll();
  if (this.placing && this.placing.kind === kind) { this.cancelPlacing(); return; }
  if (this.state.mtool) {
    this.state.mtool = null;
    this.state.tool = 'select';
    this.modHover = null; this.modHoverKey = ''; this.showModDot?.(null);
    this.clearDetach(false);
    this.holdKeys = null;
    this.refreshStyles();
  }
  this.hidePlacePreview();
  this.lastPlaceKind = kind;
  this.placing = { kind };
  this.placeLoose = false;          // Loose is chosen each time, on purpose
  this.placeConfirm = null;
  this.placeLast = null;
  this.clearAim();
  this.showPlaceZone(true);
  const name = kindName(this, kind).toLowerCase();
  const empty = !this.shell.panels.length;
  let msg;
  if (kind === 'solid') msg = `Adding ${TEMPLATES[this.state.solidType].plural}: tap the table, or a face of a closed form that matches.`;
  else if (empty) msg = `Adding ${name}s: tap the table to place the first one.`;
  else msg = `Adding ${name}s: press near an edge (it lights up with the new ${name}) and release to attach it, or tap empty table to place one on its own.`;
  this.setPlaceMsg(msg, 'info');
  this.app.toast(`${msg} Tap the picker again to finish.`, 5000);
  this.app.notify?.();
};

const cancel0 = W.cancelPlacing;
W.cancelPlacing = function (why = '') {
  this.placeConfirm = null;
  this.placeLast = null;
  this.clearAim();
  return cancel0.call(this, why);
};

// Choosing a tool ends placement (and its preview).
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (key !== 'preview') { this.placeConfirm = null; this.placeLast = null; this.clearAim(); }
  return setModeTool0.call(this, key);
};

W.setPickerType = function (key, kind) {
  kind = kind || (POLYHEDRA.includes(key) ? 'solid' : 'shape');
  if (kind === 'solid') this.state.solidType = key; else this.state.shapeType = key;
  this.placing = null;
  this.startPlacing(kind);
};

W.setPlaceLoose = function (on) {
  this.placeLoose = !!on;
  this.placeConfirm = null;
  this.clearAim();
  this.setPlaceMsg(on ? `Loose: tap the table to place a ${shapeByKey(this.state.shapeType).name.toLowerCase()} on its own (an edge still takes it when you press near one).` : 'Attach: press near an edge and release to attach.', 'info');
  this.app.notify?.();
};

W.setPlaceMsg = function (text, tone = 'info') {
  this.placeMsg = { text, tone };
  this.app.notify?.();
};

// How an edge of P can take a new panel: 'free' (nothing on it), 'outline'
// (an edge of a net that meets its partner only when folded: the partner
// lies elsewhere now), 'seam' (joined in a folded form whose rest is
// closed), 'glued' (a seam joined by hand with Fold). Null: occupied (a
// hinge, or two faces side by side in one plane).
W.edgeKindFor = function (P, i) {
  const sh = this.shell, e = P.edges[i];
  if (!e) return null;
  if (e.uses.length === 1) {
    if (!this.isSeamed(P, i)) return { edge: 'free' };
    const k = `${P.id}#${i}`;
    const pair = this.comp.seams.find(([a, b]) => a === k || b === k);
    const o = pair[0] === k ? pair[1] : pair[0], h = o.lastIndexOf('#');
    const Q = sh.panelById.get(o.slice(0, h));
    return Q ? { edge: 'glued', Q, j: +o.slice(h + 1), pair } : null;
  }
  if (e.uses.length !== 2 || e.type === 'hinge') return null;
  const Q = sh.other(e, P), j = e.uses.find((u) => u.panel === Q).i;
  const wp = sh.worldPoly(P), wq = sh.worldPoly(Q), tol = this.edgeLen * 1e-4;
  // Both ends must meet: in a flat net two faces can share just a corner
  // where their edges leave a notch (both edges are free there).
  const meets = wp[i].distanceTo(wq[(j + 1) % wq.length]) < tol && wp[(i + 1) % wp.length].distanceTo(wq[j]) < tol;
  // Apart now: an outline edge of a net that closes (its rest is the closed form).
  if (!meets) return this.restClosed(this.componentOf(P)) ? { edge: 'outline', Q, j } : null;
  if (sh.worldNormal(P).dot(sh.worldNormal(Q)) > 0.999) return null;
  if (!this.restClosed(this.componentOf(P))) return null;
  return { edge: 'seam', Q, j };
};

// The edge of P nearest a point on it (P's own frame), within reach.
W.edgeTargetOn = function (P, local, frac = 0.45) {
  const n = P.verts.length;
  let best = null, bd = this.edgeLen * frac;
  for (let i = 0; i < n; i++) {
    const d = segDist(local, P.verts[i], P.verts[(i + 1) % n]);
    if (d >= bd) continue;
    const k = this.edgeKindFor(P, i);
    if (!k) continue;
    bd = d; best = { P, i, ...k };
  }
  return best;
};

// On the table just outside a face lying flat: its edge on that side (free
// or an outline edge), within half the edge's length.
W.edgeTargetOutside = function (pt) {
  const sh = this.shell;
  let best = null;
  for (const P of sh.panels) {
    if (!this.lyingFlat(P)) continue;
    const w = sh.worldPoly(P), n = w.length, c = centroid(w);
    for (let i = 0; i < n; i++) {
      const a = w[i], b = w[(i + 1) % n];
      const ab = new THREE.Vector3(b.x - a.x, 0, b.z - a.z), L = ab.length();
      if (L < 1e-9) continue;
      const side = (v) => ab.x * (v.z - a.z) - ab.z * (v.x - a.x);
      if (side(pt) * side(c) >= 0) continue;
      const t = THREE.MathUtils.clamp(((pt.x - a.x) * ab.x + (pt.z - a.z) * ab.z) / (L * L), 0, 1);
      const d = Math.hypot(pt.x - (a.x + ab.x * t), pt.z - (a.z + ab.z * t));
      if (d > L * 0.5 || (best && d >= best.d)) continue;
      const k = this.edgeKindFor(P, i);
      if (!k || (k.edge !== 'free' && k.edge !== 'outline')) continue;
      best = { P, i, d, ...k };
    }
  }
  return best;
};

// The proposal for one edge: where the new shape goes and what is in its way.
W.attachPlan = function (shp, tgt) {
  const sh = this.shell, P = tgt.P, n = P.verts.length, i = tgt.i;
  const verts = attachedPolygon(shp.n, P.verts[i], P.verts[(i + 1) % n], P.normal);
  const plan = { kind: 'shape', shp, verts, M: P.M.clone(), target: { P, i }, edge: tgt.edge, Q: tgt.Q || null, j: tgt.j, pair: tgt.pair || null };
  plan.world = verts.map((v) => v.clone().applyMatrix4(plan.M));
  plan.normal = sh.worldNormal(P).normalize();
  plan.blocker = sh.meets([{ verts: plan.world, normal: plan.normal }], (p) => p === P);
  plan.key = `${P.id}#${i}`;
  plan.hist = this.history.length;
  return plan;
};

// What a press, release or hover at this pointer means while adding shapes.
W.shapePlanAt = function (ptr, hit) {
  const shp = shapeByKey(this.state.shapeType);
  const onPanel = hit && hit.panel ? hit.panel : null;
  let tgt = onPanel ? this.edgeTargetOn(onPanel, hit.local) : null;
  const pt = onPanel ? null : this.surfaceAt(ptr);
  if (!tgt && pt) tgt = this.edgeTargetOutside(pt);
  if (tgt) return this.attachPlan(shp, tgt);
  if (onPanel) return { kind: 'shape', shp, miss: true, on: onPanel, why: `Not near an edge of P${onPanel.no}: press within a fingertip of the edge you want` };
  if (!pt) return { kind: 'shape', shp, miss: true, why: 'Point at the table' };
  // (empty table away from every edge: the shape goes there on its own)
  if (!this.inPlaceZone(pt)) return { kind: 'shape', shp, miss: true, pt, why: 'Outside the placement area (the outlined part of the table)' };
  const verts = regularPolygon(shp.n, UNIT, pt, 0);
  const plan = { kind: 'shape', shp, verts, M: new THREE.Matrix4(), target: null, loose: true, world: verts.map((v) => v.clone()), normal: new THREE.Vector3(0, 1, 0), hist: this.history.length, key: 'loose' };
  plan.blocker = this.shell.meets([{ verts: plan.world, normal: new THREE.Vector3(0, -1, 0) }]);
  return plan;
};

// Words for a proposal (the bar under the model shows them).
W.planText = function (plan) {
  if (!plan) return '';
  if (plan.miss) return plan.why;
  const name = plan.shp.name.toLowerCase();
  if (plan.loose) return plan.blocker ? `Not here: a ${name} here would overlap P${plan.blocker.no} (red)` : `A ${name} on its own here · release to place`;
  const P = plan.target.P;
  const where = edgeLabel(P, plan.target.i, plan.edge);
  const folded = !this.lyingFlat(P);
  if (plan.blocker) return `Not here: a ${name} on ${where} would ${folded ? 'pass through' : 'overlap'} P${plan.blocker.no} (red)`;
  if (plan.edge === 'seam' || plan.edge === 'glued') return `${where} is joined to P${plan.Q.no}: adding here opens that seam (P${plan.Q.no}’s edge comes free) · release, then confirm`;
  if (plan.edge === 'outline') return `${plan.shp.name} on ${where} · release to attach (Refold folds the net back as it was)`;
  return `${plan.shp.name} on ${where} · release to attach`;
};

// --------------------------------------------------------- the preview

W.clearAim = function () {
  if (this.aimMesh) {
    this.shellGroup.remove(this.aimMesh);
    this.aimMesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.aimMesh = null;
  }
  if (this.aimBlock) { this.aimBlock = null; this.blockPanels = null; this.refreshStyles?.(); }
};

// A flat strip along an edge (lines draw one pixel wide on most devices).
const ribbon = (a, b, n, w, lift, color, opacity = 1) => {
  const s = b.clone().sub(a).cross(n).normalize().multiplyScalar(w / 2);
  const up = n.clone().multiplyScalar(lift);
  const q = [a.clone().sub(s), b.clone().sub(s), b.clone().add(s), a.clone().add(s)].map((v) => v.add(up));
  const pos = [];
  for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) pos.push(v.x, v.y, v.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
  m.renderOrder = 13; m.raycast = () => {};
  return m;
};

// Draw a proposal: the new face (green; amber when it opens a seam; red when
// blocked; faint when it is only kept for a retry), its edge (orange) and,
// for a seam, the partner's edge that comes free.
W.showAim = function (plan, { faint = false } = {}) {
  this.clearAim();
  this.hidePlacePreviewOnly?.();
  if (!plan || plan.miss || plan.kind !== 'shape') return;
  const L = this.edgeLen, n = plan.normal || new THREE.Vector3(0, 1, 0);
  const g = new THREE.Group(); g.userData.ui = true; g.raycast = () => {};
  const color = plan.blocker ? '#ff5a4a' : (plan.edge === 'seam' || plan.edge === 'glued') ? '#ffb020' : '#36d98a';
  const lift = n.clone().multiplyScalar(L * 0.006);
  const w = plan.world.map((v) => v.clone().add(lift));
  const pos = [];
  for (let i = 1; i < w.length - 1; i++) for (const v of [w[0], w[i], w[i + 1]]) pos.push(v.x, v.y, v.z);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const face = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: faint ? 0.22 : 0.5, side: THREE.DoubleSide, depthWrite: false }));
  face.renderOrder = 11; face.raycast = () => {};
  g.add(face);
  // its outline, so the proposed shape reads clearly
  for (let i = 0; i < w.length; i++) g.add(ribbon(w[i], w[(i + 1) % w.length], n, L * 0.014, 0, color, faint ? 0.45 : 0.9));
  if (plan.target) {
    const sh = this.shell, P = plan.target.P, wp = sh.worldPoly(P), i = plan.target.i;
    g.add(ribbon(wp[i], wp[(i + 1) % wp.length], n, L * 0.085, L * 0.008, '#f28c28', faint ? 0.5 : 1));
    if (plan.Q && (plan.edge === 'seam' || plan.edge === 'glued') && !faint) {
      const wq = sh.worldPoly(plan.Q), j = plan.j, nq = sh.worldNormal(plan.Q).normalize();
      // the partner's edge, a dashed strip just off the shared line
      const a = wq[j], b = wq[(j + 1) % wq.length], d = b.clone().sub(a), len = d.length();
      for (let t = 0; t < len; t += L * 0.16) g.add(ribbon(a.clone().addScaledVector(d, t / len), a.clone().addScaledVector(d, Math.min(len, t + L * 0.09) / len), nq, L * 0.035, L * 0.012, '#ffb020'));
    }
  }
  this.shellGroup.add(g);
  this.aimMesh = g;
  if (plan.blocker && !faint) { this.aimBlock = plan.blocker; this.blockPanels = new Set([plan.blocker]); this.refreshStyles?.(); }
};

// The old preview (one green face) is not used for shapes any more.
W.hidePlacePreviewOnly = function () {
  if (this.placePreview) { this.shellGroup.remove(this.placePreview); this.placePreview.geometry.dispose(); this.placePreview = null; }
};

const hide0 = W.hidePlacePreview;
W.hidePlacePreview = function () {
  if (!this.placing) { this.placeConfirm = null; this.placeLast = null; this.clearAim(); }
  return hide0.call(this);
};

// Hover (mouse) while adding: the same preview a press shows. (A solid is
// not shown off the mat: a click there ends adding.)
const preview0 = W.previewPlacement;
W.previewPlacement = function (ptr, hit) {
  if (this.placing && this.placing.kind === 'solid' && ptr && !(hit && hit.panel) && !this.onMatAt(ptr)) { this.hidePlacePreview(); return; }
  if (!this.placing || this.placing.kind !== 'shape') return preview0.call(this, ptr, hit);
  if (this.placeConfirm) return;            // keep the seam that waits for a yes
  // (a finger lifting leaves no hover: the red refusal stays for its moment)
  if (!ptr && this.aimHold && performance.now() < this.aimHold) return;
  const plan = ptr ? this.shapePlanAt(ptr, hit) : null;
  if (plan && !plan.miss) { this.showAim(plan); this.placeMsg = { text: this.planText(plan), tone: plan.blocker ? 'bad' : 'aim' }; } else if (this.placeLast) this.showAim(this.placeLast, { faint: true }); else this.clearAim();
  this.app.notify?.();
};

// ------------------------------------------------------------- doing it

// Add a shape as planned. Edges that have to open first (an outline edge of
// a net that closes, a seam) are opened in the same Undo step.
W.commitShapePlan = function (plan) {
  if (!plan || plan.miss || plan.blocker) return false;
  if (!plan.target) {
    const ok = this.quietly(() => this.placePlan(plan));
    if (ok) this.afterPlace();
    return ok;
  }
  const P = plan.target.P, pid = P.id, i = plan.target.i;
  if (this.shell.panelById.get(pid) !== P) return false;   // stale: the model changed since
  const before = this.snapshot();
  const kf0 = this.knownFold;
  const hist = this.history.length;
  let opened = false;
  if (plan.edge === 'outline' || plan.edge === 'seam') {
    this.extendAt = { pid, i, folded: plan.edge === 'seam', partner: plan.Q ? plan.Q.no : null };
    this.openForExtend(P);
    this.extendAt = null;
    opened = true;
  } else if (plan.edge === 'glued') {
    this.openGluedSeam(P, i, plan.pair);
    opened = true;
  } else if (!this.restFlat(this.componentOf(P)) && this.restEdgeClash(plan)) {
    // On a form that remembers its folded shape a new panel lies in that
    // shape too; one of its edges would land on an edge already there
    // (three faces on one edge). The net takes its flat shape first, as it
    // does for a seam (it stays folded on screen).
    this.extendAt = { pid, i: -1, folded: true, partner: null };
    this.openForExtend(P);
    this.extendAt = null;
    this.knownFold = null;
    opened = true;
  }
  let p2 = plan;
  if (opened) {
    const P2 = this.shell.panelById.get(pid);
    p2 = P2 ? this.attachPlan(plan.shp, { P: P2, i, edge: 'free' }) : null;
  }
  const ok = p2 ? this.quietly(() => this.placePlan(p2)) : false;
  if (!ok) {
    if (opened) { this.restoreSnapshot(before); this.knownFold = kf0; }
    return false;
  }
  // One Undo step, back to before (the opening included). placePlan pushed
  // exactly one entry; earlier entries stay as they were.
  if (this.history.length === hist + 1) this.history[this.history.length - 1] = before;
  this.afterPlace();
  return true;
};

// While the bar shows (not in a headset), what a placement says goes to the
// bar instead of a toast over the model.
W.quietly = function (fn) {
  this.lastQuiet = '';
  if (this.app.renderer?.xr?.isPresenting) return fn();
  const app = this.app, own = Object.prototype.hasOwnProperty.call(app, 'toast'), t = app.toast;
  // (it is still Info's latest line)
  app.toast = (m) => { this.lastQuiet = m; app.ui2?.noteAction?.(m); };
  try { return fn(); } finally { if (own) app.toast = t; else delete app.toast; }
};

W.afterPlace = function () {
  this.placeConfirm = null;
  this.placeLast = null;
  this.clearAim();
  if (this.placing) this.showPlaceZone(true);
};

// A seam joined by hand (Fold): the pair comes apart; the form as it is now
// is what Refold brings back (the new panel then turns to where its edges
// meet the form, or stays an open flap).
W.openGluedSeam = function (P, i, pair) {
  const sh = this.shell;
  const comp = this.componentOf(P);
  if (pair) this.comp.seams = this.comp.seams.filter((x) => x !== pair);
  this.knownFold = { ids: new Set(comp.map((p) => p.id)), known: new Map(comp.map((p) => [p.id, sh.worldPoly(p).map((v) => v.clone())])) };
};

// A release (or tap) while adding: attach, ask, or keep going after a miss.
W.placeFromPlan = function (plan) {
  if (!this.placing || !plan) return false;
  // (a refusal while adding a 3D object carries only its reason, not its kind)
  if (plan.kind === 'solid' || (this.placing.kind === 'solid' && plan.error)) {
    if (plan.error) {
      if (plan.blockPanel) this.flashPanel(plan.blockPanel);
      this.setPlaceMsg(plan.error.replace(/\.$/, ''), 'bad');
      this.app.toast(plan.error, 4500);
      return false;
    }
    const ok = this.quietly(() => this.placePlan(plan));
    if (ok) this.setPlaceMsg(`${TEMPLATES[plan.type].name} added · tap again to add another`, 'ok');
    else this.setPlaceMsg(`Nothing added: ${(this.lastQuiet || 'it would overlap another face').replace(/\.$/, '')}`, 'bad');
    this.showPlaceZone(true);
    return ok;
  }
  // Released away from every edge: tapping the proposal still shown takes it.
  if (plan.miss && this.placeLast && plan.pt && this.placeLast.hist === this.history.length && this.placeLast.world.every((v) => Math.abs(v.y) < 1e-4) && pointInPoly(plan.pt, this.placeLast.world)) plan = this.placeLast;
  if (plan.miss) {
    this.placeConfirm = null;
    if (this.placeLast && this.placeLast.hist === this.history.length) this.showAim(this.placeLast, { faint: true }); else { this.placeLast = null; this.clearAim(); }
    const tail = this.placeLast ? ' · the last proposal stays shown: tap it to add it there' : '';
    this.setPlaceMsg(`Nothing added: ${plan.why.charAt(0).toLowerCase()}${plan.why.slice(1)}${tail}`, 'miss');
    return false;
  }
  if (plan.blocker) {
    this.showAim(plan);
    this.placeLast = null;
    this.setPlaceMsg(`${this.planText(plan)}. Nothing added; try another edge`, 'bad');
    clearTimeout(this.aimTimer);
    this.aimHold = performance.now() + 2500;
    this.aimTimer = setTimeout(() => { this.aimHold = 0; if (this.placing && !this.placeConfirm) this.clearAim(); }, 2500);
    return false;
  }
  if (plan.edge === 'seam' || plan.edge === 'glued') {
    // One confirmation: the bar's button, or the same edge pressed again.
    if (this.placeConfirm && this.placeConfirm.key === plan.key && this.placeConfirm.hist === this.history.length) return this.confirmPlace();
    this.placeConfirm = plan;
    this.showAim(plan);
    this.setPlaceMsg(`Open the seam between P${plan.target.P.no} and P${plan.Q.no}? The ${plan.shp.name.toLowerCase()} hinges on ${edgeLabel(plan.target.P, plan.target.i, plan.edge)} (orange); P${plan.Q.no}’s edge comes free (dashed)`, 'ask');
    return false;
  }
  const name = plan.shp.name;
  const where = plan.target ? edgeLabel(plan.target.P, plan.target.i, plan.edge) : '';
  const ok = this.commitShapePlan(plan);
  if (ok) this.setPlaceMsg(plan.target ? `${name} attached to ${where} · press near another edge, or tap empty table, to add more` : `${name} placed on its own · tap empty table for another, or press near an edge to attach one`, 'ok');
  else this.setPlaceMsg(`Nothing added: ${(this.lastQuiet || 'it would overlap another face').replace(/\.$/, '')}`, 'bad');
  return ok;
};

W.confirmPlace = function () {
  const plan = this.placeConfirm;
  this.placeConfirm = null;
  if (!plan || plan.hist !== this.history.length) { this.clearAim(); this.setPlaceMsg('The model changed; press the edge again', 'miss'); return false; }
  const label = edgeLabel(plan.target.P, plan.target.i, plan.edge), partner = plan.Q.no;
  const ok = this.commitShapePlan(plan);
  if (ok) {
    this.setPlaceMsg(`Seam opened · ${plan.shp.name} on ${label}; P${partner}’s edge is free · Refold folds it back`, 'ok');
    this.app.toast(`Opened the seam and added a ${plan.shp.name.toLowerCase()} on ${label}. Refold folds the form back with it (one Undo step undoes both).`, 5000);
  } else this.setPlaceMsg(`Nothing added: ${(this.lastQuiet || 'it would overlap another face').replace(/\.$/, '')}`, 'bad');
  return ok;
};

W.cancelConfirm = function () {
  this.placeConfirm = null;
  this.clearAim();
  this.setPlaceMsg('Seam left as it is · press near an edge to add', 'info');
};

function pointInPoly(pt, w) {
  let inside = false;
  for (let i = 0, j = w.length - 1; i < w.length; j = i++) {
    const a = w[i], b = w[j];
    if ((a.z > pt.z) !== (b.z > pt.z) && pt.x < (b.x - a.x) * (pt.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

// Is the pointer on the mat, as it is drawn now? While adding, the mat is
// exactly the placement area. Its own rectangle is tested where the
// pointer's ray meets it, so the camera's angle and zoom are taken as they
// are; previews (the translucent shape or solid) play no part. Without the
// mat (plain table, hidden table), the outlined placement area.
W.onMatAt = function (ptr) {
  if (!ptr || !ptr.ray) return false;
  const mat = this.app.mat;
  if (!mat || !mat.visible || !mat.parent || !mat.parent.visible) return this.inPlaceZone(this.surfaceAt(ptr));
  mat.updateWorldMatrix(true, false);
  const inv = mat.matrixWorld.clone().invert();
  const o = ptr.ray.origin.clone().applyMatrix4(inv);
  const d = ptr.ray.origin.clone().add(ptr.ray.direction).applyMatrix4(inv).sub(o);
  // (the mat is a unit plane in its own x, y; its scale gives its size)
  if (Math.abs(d.z) < 1e-12) return false;
  const t = -o.z / d.z;
  if (!(t > 0)) return false;
  return Math.abs(o.x + d.x * t) <= 0.5 + 1e-6 && Math.abs(o.y + d.y * t) <= 0.5 + 1e-6;
};

// A tap that no press took (the empty table, or a solid being added). Off
// the mat, and on no object, it ends adding: what was placed stays.
W.placeTap = function (ptr) {
  const hit = ptr.pick();
  const plan = this.placing.kind === 'solid' ? this.planPlacement(ptr, hit) : this.shapePlanAt(ptr, hit);
  const onObject = !!(hit && hit.panel) || !!(plan && !plan.miss && plan.target);
  if (!onObject && !this.onMatAt(ptr)) {
    this.cancelPlacing(' (tapped outside the mat)');
    return false;
  }
  return this.placeFromPlan(plan);
};

// XR controllers and hands, and anything else that calls placeAt.
W.placeAt = function (ptr) {
  if (!this.placing) return false;
  return this.placeTap(ptr);
};

// Press while adding shapes (screen): near an edge it aims (the preview
// follows the finger) and the release decides; elsewhere the press is left
// to the view (a drag turns it) and a tap comes back through placeTap.
const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (!ws.placing || ws.placing.kind !== 'shape' || ptr.kind !== 'screen' || this.active.has(ptr.id)) return down0.call(this, ptr, override);
  if (ws.anim) ws.stopAnim();
  const plan = ws.shapePlanAt(ptr, ptr.pick());
  if (!plan || (plan.miss && !plan.on)) return false;
  let last = plan;
  const aim = (p) => {
    last = p;
    if (p && !p.miss) { if (ws.placeConfirm && ws.placeConfirm.key !== p.key) ws.placeConfirm = null; ws.showAim(p); ws.placeMsg = { text: ws.planText(p), tone: p.blocker ? 'bad' : 'aim' }; if (!p.blocker && !(p.edge === 'seam' || p.edge === 'glued')) ws.placeLast = p; } else { if (!ws.placeConfirm) { if (ws.placeLast) ws.showAim(ws.placeLast, { faint: true }); else ws.clearAim(); } ws.placeMsg = { text: p ? p.why : '', tone: 'miss' }; }
    ws.app.notify?.();
  };
  aim(plan);
  this.active.set(ptr.id, {
    move: (q) => aim(ws.shapePlanAt(q, q.pick())),
    // (finishAll ends gestures without a pointer: that adds nothing)
    end: (q) => { if (!q || !q.ray) { if (!ws.placeConfirm) ws.clearAim(); return; } last = ws.shapePlanAt(q, q.pick()); ws.placeFromPlan(last); },
    cancel: () => { if (!ws.placeConfirm) { if (ws.placeLast) ws.showAim(ws.placeLast, { faint: true }); else ws.clearAim(); } },
  });
  return true;
};

// Keys: Esc ends adding (or drops a seam waiting for a yes); Enter confirms it.
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    const ws = window.app && window.app.solids;
    if (!ws || !ws.placing || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if (e.key === 'Escape') { if (ws.placeConfirm) ws.cancelConfirm(); else ws.cancelPlacing(); e.stopImmediatePropagation(); }
    else if (e.key === 'Enter' && ws.placeConfirm) { e.preventDefault(); e.stopImmediatePropagation(); ws.confirmPlace(); }
  });
}

// -------------------------------------------------------------- wording

// Messages that named the two modes.
const plan0 = W.planPlacement;
W.planPlacement = function (ptr, hit) {
  const r = plan0.call(this, ptr, hit);
  if (r && r.error) r.error = r.error.replace('Fold it closed in Shape', 'Fold it closed (Refold, or Fold by hand)');
  return r;
};

// VR panel: no mode row; the two pickers instead.
const rows0 = W.panelRows;
W.panelRows = function (row, B, M, Wd, y0) {
  const a = this, s = this.state;
  const sName = shapeByKey(s.shapeType).name.toLowerCase(), pName = TEMPLATES[s.solidType].name.toLowerCase();
  const placing = (k) => !!(a.placing && a.placing.kind === k);
  // the original layout, with its first two rows replaced
  const rowX = (y, h, items, gap) => {
    if (y === y0) {
      return row(y, h, [
        { label: placing('shape') ? `Adding ${sName}s…` : `Add ${sName}`, w: 1.4, action: () => a.startPlacing('shape'), active: placing('shape') },
        { label: 'Next shape', w: 1, action: () => { const i = SHAPES.findIndex((x) => x.key === s.shapeType); a.setPickerType(SHAPES[(i + 1) % SHAPES.length].key, 'shape'); } },
        { label: placing('solid') ? `Adding ${pName}s…` : `Add ${pName}`, w: 1.4, action: () => a.startPlacing('solid'), active: placing('solid') },
        { label: 'Next 3D object', w: 1.1, action: () => { const i = POLYHEDRA.indexOf(s.solidType); a.setPickerType(POLYHEDRA[(i + 1) % POLYHEDRA.length], 'solid'); } },
      ], gap);
    }
    if (y === y0 + 82) {
      return row(y, h, [
        { label: 'Open seam & add', w: 1.3, action: () => a.confirmPlace(), active: !!a.placeConfirm, disabled: !a.placeConfirm },
        { label: 'Done adding', w: 1.1, action: () => a.cancelPlacing(), disabled: !a.placing },
        { label: 'From Gallery', w: 1.2, action: () => a.app.toast('From Gallery comes in the next stage.'), disabled: true },
      ], gap);
    }
    return row(y, h, items, gap);
  };
  return rows0.call(this, rowX, B, M, Wd, y0);
};
