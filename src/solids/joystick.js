// The Lift joystick (with Move or Rotate): the round control on the left,
// directly below Brush and Fill, shows a small dark thumb cap.
//
//  - Drag the cap up to lift the selected object, down to lower it, and
//    sideways to slide it across the work surface (left and right as you see
//    it). The push sets a speed, not a distance: a small push is a fine
//    adjustment, and the speed is capped at full deflection. A push that is
//    mostly up or down only lifts or lowers; mostly sideways only slides.
//  - On release the cap springs back to the centre and the object stops at
//    once, where it is. Each completed gesture is one Undo step.
//  - It never goes below the work surface or through another form: it stops
//    where it meets one (touching face to face is fine).
//  - The selected object is the one last tapped or dragged with Move or
//    Rotate (a tap with either selects it); with a single object on the
//    table, that one.
//  - Dragging the model itself still moves (Move) or turns (Rotate) it.
//  - Keyboard: with the joystick focused, hold an arrow key for a slow lift,
//    lower or slide (one Undo step per hold).

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

// Speed at full deflection, in edge lengths a second (a cube's edge is 120 mm:
// about 48 mm/s), the dead zone at the centre, and the curve (a push of a
// quarter is under 2 mm/s).
const MAX = 0.4;
const DEAD = 0.1;
const rate = (d) => {
  const a = Math.abs(d);
  if (a <= DEAD) return 0;
  const t = Math.min(1, (a - DEAD) / (1 - DEAD));
  return Math.sign(d) * t * t;
};
const shift = (v) => new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);
const mm = (x) => Math.round(Math.abs(x) * 1000);

// The joystick goes with Move and Rotate.
W.joyApplies = function () {
  return this.state.mtool === 'move' || this.state.mtool === 'rotate';
};

// The object the joystick moves: the selected one, else the only one there.
W.joyTarget = function () {
  const sh = this.shell;
  const sel = this.selComp && this.selComp.size ? [...this.selComp].filter((p) => sh.panelById.get(p.id) === p) : [];
  if (sel.length) return this.componentOf(sel[0]);
  const all = sh.pieces();
  return all.length === 1 ? all[0] : null;
};

// A gesture starts: the object and where it is now. Null if there is
// nothing to move (with the reason in Info).
W.joyStart = function () {
  if (this.joy) return this.joy;
  if (this.anim || !this.joyApplies()) return null;
  if (this.comp.isEdited() || this.comp.isShaped()) { this.app.toast('Reset edits before moving objects.'); return null; }
  const comp = this.joyTarget();
  if (!comp || !comp.length) { this.app.toast('Tap the object you want to lift or slide first, then use the joystick.', 4000); return null; }
  const job = this.moveStart(comp, this.objectCentre(comp));
  // Sideways is the screen's left and right, laid on the table (fixed for the gesture).
  const cam = this.app.camera;
  cam.updateMatrixWorld();
  const rightW = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  const c = this.objectCentre(comp);
  this.shellGroup.updateWorldMatrix(true, false);
  const cw = this.shellGroup.localToWorld(c.clone());
  const right = this.toLocal(cw.clone().add(rightW)).sub(c);
  right.y = 0;
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  this.joy = {
    comp, job, right,
    before: this.snapshot(),
    low0: this.lowestY(comp),
    off: new THREE.Vector3(),
    // (an object that already overlaps something where it starts is not held back by it)
    free0: !this.snapProblem(job, new THREE.Matrix4(), { below: false }),
    blocker: null, floor: false, x: 0, y: 0,
  };
  this.joyIn = { x: 0, y: 0 };
  this.selComp = new Set(comp);
  this.refreshStyles();
  return this.joy;
};

// The cap's deflection: x to the right, y up, each -1..1.
W.joySet = function (x, y) {
  if (!this.joy) return;
  this.joyIn = { x: +x || 0, y: +y || 0 };
};

// Each frame: move by the speed the push sets, stopping at the table and at
// other forms.
W.joyTick = function (dt) {
  const j = this.joy;
  if (!j || !this.joyIn) return;
  if (this.anim || !this.joyApplies()) { this.joyCancel(); return; }
  let { x, y } = this.joyIn;
  // mostly up or down: only that; mostly sideways: only that
  if (Math.abs(x) < 0.5 * Math.abs(y)) x = 0;
  else if (Math.abs(y) < 0.5 * Math.abs(x)) y = 0;
  const step = MAX * this.edgeLen * Math.min(0.05, Math.max(0, dt));
  const vy = rate(y) * step, vx = rate(x) * step;
  if (!vx && !vy) return;
  const next = j.off.clone().addScaledVector(j.right, vx);
  next.y += vy;
  j.floor = false;
  if (j.low0 + next.y < 0) { next.y = -j.low0; j.floor = true; }
  next.y = Math.min(next.y, this.edgeLen * 12);
  if (next.distanceToSquared(j.off) < 1e-14) return;
  // stop where it meets another form
  if (j.free0 && this.snapProblem(j.job, shift(next), { below: false })) {
    const blocker = j.job.blocker;
    let a = 0, b = 1;
    for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (this.snapProblem(j.job, shift(j.off.clone().lerp(next, m)), { below: false })) b = m; else a = m; }
    next.copy(j.off.clone().lerp(next, a));
    j.blocker = blocker;
  } else j.blocker = null;
  j.off.copy(next);
  this.joyPose(shift(j.off));
};

W.joyPose = function (T) {
  const j = this.joy;
  if (!j) return;
  for (const [p, m0] of j.job.M0) p.M.copy(T.clone().multiply(m0));
  this.updateMatrices(); this.checkOverlaps(); this.refreshMaterials();
};

// Release: it stops where it is; one Undo step.
W.joyEnd = function () {
  const j = this.joy;
  this.joy = null; this.joyIn = null;
  if (!j) return false;
  const off = j.off.clone();
  for (const [p, m0] of j.job.M0) p.M.copy(m0);
  this.updateMatrices(); this.checkOverlaps(); this.refreshMaterials();
  if (off.lengthSq() < 1e-12) { this.refreshStyles(); return false; }
  const T = shift(off);
  const bad = this.snapProblem(j.job, T);
  if (bad) { this.app.toast(`Not moved: ${bad}. It stays where it was.`, 5000); this.refreshStyles(); return false; }
  this.transformComponent(j.comp, T, j.job.pieces);
  this.pushHistory(j.before);
  const now = this.componentOf(this.shell.panelById.get(j.comp[0].id)) || [];
  this.selComp = new Set(now);
  this.refreshStyles();
  const side = off.dot(j.right);
  const parts = [];
  if (Math.abs(off.y) >= 5e-4) parts.push(`${off.y > 0 ? 'raised' : 'lowered'} ${mm(off.y)} mm`);
  if (Math.abs(side) >= 5e-4) parts.push(`slid ${mm(side)} mm to the ${side > 0 ? 'right' : 'left'}`);
  const h = now.length ? this.lowestY(now) : 0;
  const where = h < this.edgeLen * 1e-4 ? '; it rests on the table' : `; it is ${mm(h)} mm above the table`;
  const what = parts.length ? parts.join(' and ') : 'moved slightly';
  this.app.toast(`${what[0].toUpperCase()}${what.slice(1)}${where}${j.blocker ? ` (stopped by face P${j.blocker.no})` : ''}. Undo puts it back.`, 4000);
  this.app.notify?.();
  return true;
};

// Dropped (the tool was put down): back where it was, nothing recorded.
W.joyCancel = function () {
  const j = this.joy;
  this.joy = null; this.joyIn = null;
  if (!j) return;
  for (const [p, m0] of j.job.M0) p.M.copy(m0);
  this.updateMatrices(); this.checkOverlaps(); this.refreshMaterials();
  this.refreshStyles();
  this.app.ui2?.joyRelease?.();
};

const update0 = W.update;
W.update = function (dt) {
  const r = update0.call(this, dt);
  if (this.joy) this.joyTick(dt);
  return r;
};

// Putting the tool down (the top bar, Esc) drops a gesture in progress.
const off0 = W.toolsOff;
W.toolsOff = function () {
  this.joyCancel();
  return off0.call(this);
};
const setTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (key !== 'preview') this.joyCancel();
  return setTool0.call(this, key);
};

// With Move or Rotate, a tap on an object selects it (for the joystick).
const tap0 = W.tap;
W.tap = function (ptr) {
  const r = tap0.call(this, ptr);
  if (!this.joyApplies() || this.anim || this.placing || !ptr || !ptr.pick) return r;
  const hit = ptr.pick();
  if (!hit || !hit.panel) return r;
  // (a tap on the Preview in front is the Preview's)
  const pv = this.previewIsOn?.() && this.pvItems && this.pvItems.length && ptr.ray && this.pvPick ? this.pvPick(ptr.ray) : null;
  if (pv && hit.distance > pv.dist) return r;
  const comp = this.componentOf(hit.panel);
  if (this.selComp && comp.every((p) => this.selComp.has(p))) return r;
  this.selComp = new Set(comp);
  this.refreshStyles();
  this.app.toast(`Selected: ${this.objectText(comp)}. Drag it to ${this.state.mtool === 'rotate' ? 'turn' : 'move'} it, or use the joystick on the left to lift, lower or slide it.`, 3500);
  this.app.notify?.();
  return r;
};

// (while the joystick moves an object, a drag on the model waits)
for (const name of ['beginObjectMove', 'beginObjectTurn']) {
  const f0 = T[name];
  T[name] = function (ptr, hit) { return this.ws.joy ? null : f0.call(this, ptr, hit); };
}
