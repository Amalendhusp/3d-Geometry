// Mirror: turn the green copy before placing it.
//
// Choosing Mirror switches face selection on: the round control at the
// bottom of the left toolbar shows a palm. A tap on a face of a closed 3D
// form shows its mirror image against that face, in green where it fits,
// and the palm becomes a swirl (Rotate preview), as in Cut & Join. A tap on
// the swirl switches rotation on: a drag on the copy then turns it about the
// axis through the centre of that face, square to it. The copy stays flush
// with the face all the while, and it settles in the orientations where its
// face matches the face it joins (the face's own symmetries: quarter turns
// for a square, thirds for an equilateral triangle, a half turn for a
// rectangle). Where the copy would pass through the model it turns red,
// with the face in the way; turning it back to a free orientation makes it
// green again. A tap on the green copy adds it as it is turned, with
// rotation on or off (one Undo step); a tap on empty space cancels.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const angDist = (a, b) => { const d = Math.abs(norm(a) - norm(b)); return Math.min(d, TAU - d); };
const deg = (a) => { let d = Math.round(norm(a) * 180 / Math.PI); if (d > 180) d -= 360; return d; };
const SNAP = 12 * Math.PI / 180;   // a drag settles into a matching orientation within this

// The turns about axis n through c that map polygon w onto itself.
function symAngles(w, c, n, tol) {
  const u = w[0].clone().sub(c);
  const r0 = u.length();
  u.normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const out = [];
  for (const q of w) {
    const d = q.clone().sub(c);
    if (Math.abs(d.length() - r0) > tol) continue;
    const a = Math.atan2(d.dot(v), d.dot(u));
    const ok = w.every((p) => { const r = p.clone().sub(c).applyAxisAngle(n, a).add(c); return w.some((z) => z.distanceTo(r) < tol); });
    if (ok && !out.some((b) => angDist(a, b) < 1e-4)) out.push(norm(a));
  }
  if (!out.some((b) => angDist(b, 0) < 1e-4)) out.push(0);
  return out.sort((a, b) => a - b);
}

// The plan for a face of a closed form carries what it needs to turn.
const planSolid0 = W.mirrorPlanSolid;
W.mirrorPlanSolid = function (hit, cls) {
  const plan = planSolid0.call(this, hit, cls);
  if (!plan || plan.error || plan.kind !== 'solid') return plan;
  const w = this.shell.worldPoly(plan.P);
  const c = w.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(w.length);
  const n = plan.plane.n.clone().normalize();
  const tol = this.edgeLen * 1e-5;
  const contact = new Set();
  plan.copies.forEach((cp, i) => {
    const v = cp.verts;
    if (v.length === w.length && v.every((x) => w.some((u) => u.distanceTo(x) < tol))) contact.add(i);
  });
  const rad = Math.max(...w.map((p) => p.distanceTo(c)));
  plan.turn = { c, n, rad, base: plan.copies.map((cp) => cp.verts.map((p) => p.clone())), contact, syms: symAngles(w, c, n, this.edgeLen * 1e-3), angle: 0 };
  return plan;
};

// Put the copy at `angle` (from where it reflects), and check it again.
W.mirrorTurnTo = function (plan, angle) {
  const t = plan.turn;
  if (!t) return;
  const M = new THREE.Matrix4().makeTranslation(t.c.x, t.c.y, t.c.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(t.n, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-t.c.x, -t.c.y, -t.c.z));
  plan.copies.forEach((cp, i) => { cp.verts = t.base[i].map((p) => p.clone().applyMatrix4(M)); });
  const faces = plan.copies.map((cp) => { const v = cp.verts; return { verts: v, normal: new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0])).normalize() }; });
  let low = Infinity;
  for (const f of faces) for (const p of f.verts) low = Math.min(low, p.y);
  const lift = low < -this.edgeLen * 1e-4 ? -low : 0;
  const blocker = this.shell.meets(faces.filter((f, i) => !t.contact.has(i)), () => false);
  const seated = t.syms.some((a) => angDist(a, angle) < 1e-6);
  t.angle = norm(angle);
  plan.blocker = blocker;
  plan.unseated = !seated;
  plan.bad = blocker ? `the mirror image would pass through face P${blocker.no} (red)` : !seated ? 'it is not turned to a position where its face matches the face it joins' : null;
  plan.lift = lift;
  plan.faces = lift ? faces.map((f) => ({ verts: f.verts.map((p) => p.clone().setY(p.y + lift)), normal: f.normal })) : faces;
};

// The angle the copy turns to for a pointer, from the angle at the start.
W.mirrorTurnFrame = function (ptr, plan) {
  const t = plan.turn;
  const r = this.localRay(ptr);
  if (!r) return null;
  const u = t.base[0][0].clone().sub(t.c);
  u.sub(t.n.clone().multiplyScalar(u.dot(t.n)));
  if (u.lengthSq() < 1e-12) u.set(1, 0, 0).sub(t.n.clone().multiplyScalar(t.n.x));
  u.normalize();
  const v = new THREE.Vector3().crossVectors(t.n, u);
  // Seen face-on enough: the angle round the axis where the pointer meets
  // the face's plane. Seen edge-on: a sideways drag turns it.
  if (Math.abs(r.direction.dot(t.n)) > 0.2) return { kind: 'plane', u, v, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(t.n, t.c) };
  const s = new THREE.Vector3().crossVectors(t.n, r.direction).normalize();
  return { kind: 'edge', s, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(r.direction.clone().negate(), t.c) };
};

W.mirrorTurnRead = function (ptr, plan, fr) {
  const t = plan.turn;
  const r = this.localRay(ptr);
  if (!r || !fr) return null;
  const q = r.intersectPlane(fr.plane, new THREE.Vector3());
  if (!q) return null;
  const d = q.sub(t.c);
  if (fr.kind === 'plane') return Math.atan2(d.dot(fr.v), d.dot(fr.u));
  return d.dot(fr.s) / Math.max(t.rad, 1e-6);
};

// The orientation a drag shows: a matching one when it is near.
W.mirrorTurnSnap = function (plan, a, always = false) {
  const t = plan.turn;
  let best = t.syms[0], bd = Infinity;
  for (const s of t.syms) { const d = angDist(s, a); if (d < bd) { bd = d; best = s; } }
  return always || bd < SNAP ? best : a;
};

W.mirrorSpinApplies = function () {
  return this.state.tool === 'mirror' && !!this.mirrorPlan && this.mirrorPlan.kind === 'solid' && !!this.mirrorPlan.turn;
};

W.setMirrorSpin = function (on) {
  const can = this.mirrorSpinApplies();
  this.mirrorSpin = !!on && can;
  if (!can) return;
  const plan = this.mirrorPlan;
  const steps = plan.turn.syms.length;
  this.app.toast(this.mirrorSpin
    ? `Rotate preview: drag the green copy around face P${plan.P.no}. It stays flush and settles where the faces match (${steps > 1 ? `${steps} positions, every ${Math.round(360 / steps)}°` : 'only one position for this face'}). Tap the green copy to add it; tap empty space to cancel.`
    : 'Rotate preview off: a drag turns the view again. Tap the green copy to add it; tap empty space to cancel.', 6000);
  this.app.notify?.();
};

W.mirrorTurnSay = function (plan) {
  const turned = deg(plan.turn.angle);
  this.app.toast(plan.blocker
    ? `Turned ${turned}°: red, the copy would pass through face P${plan.blocker.no}. Turn it back to a green position, or tap empty space to cancel.`
    : `Turned ${turned}°: green, it fits flush against face P${plan.P.no}. Tap the green copy to add it.`, 6000);
};

// One step to the next matching position (the arrow keys on the swirl).
W.mirrorStep = function (dir) {
  if (!this.mirrorSpinApplies()) return false;
  const plan = this.mirrorPlan, t = plan.turn;
  const list = t.syms;
  let i = 0, bd = Infinity;
  list.forEach((a, k) => { const d = angDist(a, t.angle); if (d < bd) { bd = d; i = k; } });
  const a = list[((i + dir) % list.length + list.length) % list.length];
  this.mirrorTurnTo(plan, a);
  this.mirrorRedraw(plan);
  this.mirrorTurnSay(plan);
  this.app.notify?.();
  return true;
};

// Redraw the copy where it is now (no message).
W.mirrorRedraw = function (plan) {
  this.mirrorShow(plan, { quiet: true });
};

// Whatever ends the preview ends turning too.
const setTool6 = W.setModeTool;
W.setModeTool = function (key) { this.mirrorSpin = false; return setTool6.call(this, key); };
const off6 = W.toolsOff;
W.toolsOff = function () { this.mirrorSpin = false; return off6.call(this); };
const commit6 = W.mirrorCommit;
W.mirrorCommit = function () { const r = commit6.call(this); if (r) { this.mirrorSpin = false; this.app.notify?.(); } return r; };
const tap6 = W.tap;
W.tap = function (ptr) {
  const was = this.state.tool === 'mirror' ? this.mirrorPlan : null;
  const had = !!was;
  const r = tap6.call(this, ptr);
  // (a new preview starts with Rotate preview off)
  if (this.mirrorPlan !== was) this.mirrorSpin = false;
  if (had || this.mirrorPlan) this.app.notify?.();
  return r;
};

// While Rotate preview is on, a drag that starts on the copy turns it; a
// short press is still a tap (green adds it).
const down6 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  const plan = ws.mirrorPlan;
  if (ws.state.tool !== 'mirror' || ws.placing || !ws.mirrorSpin || ptr.kind !== 'screen' || this.active.has(ptr.id) || !plan || !plan.turn) return down6.call(this, ptr, override);
  const g = ws.mirrorGhostHit(ptr);
  if (g == null) return down6.call(this, ptr, override);
  const hit = ptr.pick ? ptr.pick() : null;
  if (hit && hit.panel && hit.distance < g - ws.edgeLen * 1e-4) return down6.call(this, ptr, override);
  const point = ptr.ray.at(g, new THREE.Vector3());
  const moved = this.dragDetector(ptr, { normal: ptr.ray.direction.clone().negate(), point, distance: g });
  const fr = ws.mirrorTurnFrame(ptr, plan);
  const a0 = plan.turn.angle;
  const r0 = ws.mirrorTurnRead(ptr, plan, fr);
  let dragging = false, shown = a0;
  this.active.set(ptr.id, {
    move: (p) => {
      if (!dragging && !moved(p)) return;
      dragging = true;
      const r = ws.mirrorTurnRead(p, plan, fr);
      if (r == null || r0 == null) return;
      const a = ws.mirrorTurnSnap(plan, a0 + (r - r0));
      if (angDist(a, shown) < 1e-4) return;
      shown = a;
      ws.mirrorTurnTo(plan, a);
      ws.mirrorRedraw(plan);
    },
    end: (p) => {
      if (!dragging) { ws.tap(p); return; }
      const a = ws.mirrorTurnSnap(plan, shown, true);
      ws.mirrorTurnTo(plan, a);
      ws.mirrorRedraw(plan);
      ws.mirrorTurnSay(plan);
      ws.app.notify?.();
    },
    cancel: () => {
      if (!dragging) return;
      ws.mirrorTurnTo(plan, a0);
      ws.mirrorRedraw(plan);
      ws.app.notify?.();
    },
  });
  return true;
};
