// Cut & Join: the Lift joystick, and joins found where it holds a group.
//
// With Cut & Join, the round control on the left (below Brush and Fill) is
// the same Lift joystick as with Move: up and down raise or lower the
// selected solid or group relative to the work surface (its up direction,
// whatever the camera angle), sideways slides it. It moves the assembly of
// the face chosen with a tap (outlined in saffron), else the group last
// dragged or joined, else the only form there. Releasing the joystick stops
// it and holds it where it is (one Undo step); the group stays selected, so
// it can be placed in stages with one finger. It stops at the table and at
// other forms, and joins inside the moving group stay as they are.
//
// While it moves, matching faces are looked for where the group actually
// is (at its height): the place where one of its faces would lie flush on a
// matching face of another closed solid shows as a translucent copy, green
// where it fits and red where something is in the way (that face is named).
// A green copy shown when the joystick is let go stays: a tap on it joins
// the group there (one more Undo step); a tap anywhere else, or anything
// else that changes the model, drops it.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const shift = (v) => new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);

// The joystick shows with Cut & Join too.
const applies0 = W.joyApplies;
W.joyApplies = function () {
  return applies0.call(this) || !!this.palmApplies?.();
};

// What it moves in Cut & Join: the assembly of the chosen face, else the
// group selected (last dragged, split or joined), else the only form there.
const target0 = W.joyTarget;
W.joyTarget = function () {
  if (!this.palmApplies?.()) return target0.call(this);
  const sh = this.shell;
  const A = this.cjAimId != null ? sh.panelById.get(this.cjAimId) : null;
  if (A) return this.componentOf(A);
  return target0.call(this);
};

// A face chosen again (its assembly pale, the face outlined), without a
// message: after the joystick lets go.
W.cjChooseFace = function (aId, name) {
  const sh = this.shell;
  const A = aId != null ? sh.panelById.get(aId) : null;
  if (!A || !this.palmLive?.()) return false;
  const comp = this.componentOf(A);
  this.palmClearView();
  this.palm = { stage: 'B', aId, ids: new Set(comp.map((p) => p.id)), name: name || 'solid' };
  this.palm.bandA = this.palmBand(sh.worldPoly(A), sh.worldNormal(A).normalize(), '#f0b44c');
  this.selComp = null;
  this.refreshStyles();
  return true;
};

// --------------------------------------------------------- the gesture

const start0 = W.joyStart;
W.joyStart = function () {
  if (this.joy || !this.palmApplies?.()) return start0.call(this);
  if (this.anim) return null;
  this.cjDropPending();
  const sh = this.shell;
  const pv = this.palm;
  const aId = pv && (pv.stage === 'B' || pv.stage === 'show') ? pv.aId : null;
  const name = pv && pv.name;
  // A two-face preview gives way: the model is drawn as it is.
  if (pv && pv.stage !== 'A') { this.palmClearView(); this.palm = { stage: 'A' }; }
  // Every 3D form at rest where it stands (as for a tap or a drag), so the
  // joins it can make are found.
  const ident = (m) => { const e = m.elements; return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1].every((v, i) => Math.abs(e[i] - v) < 1e-9); };
  const selIds = this.selComp ? [...this.selComp].map((p) => p.id) : null;
  const todo = sh.pieces().filter((c) => !c.every((p) => ident(p.M)) && this.solidLevel(c[0])).map((c) => c[0].id);
  for (const pid of todo) { const q = sh.panelById.get(pid); if (q) this.settleForm(this.componentOf(q)); }
  if (todo.length && selIds) this.selComp = new Set(selIds.map((id) => sh.panelById.get(id)).filter(Boolean));
  this.cjAimId = aId;
  let j = null;
  try { j = start0.call(this); } finally { this.cjAimId = null; }
  if (!j) { if (aId != null) this.cjChooseFace(aId, name); this.app.notify?.(); return null; }
  j.cj = { aId, name, snap: null, key: '', looked: false };
  this.app.notify?.();
  return j;
};

// Each frame: after it moves, the join where it is now.
const tick0 = W.joyTick;
W.joyTick = function (dt) {
  const j0 = this.joy;
  const was = j0 ? j0.off.clone() : null;
  tick0.call(this, dt);
  const j = this.joy;
  if (!j || j !== j0 || !j.cj || !j.job.canFace) return;
  if (j.cj.looked && j.off.distanceToSquared(was) < 1e-14) return;
  j.cj.looked = true;
  const s = this.joinSnapAt(null, j.job, j.cj.snap, j.off);
  const on = s && s.T ? s : null;
  j.cj.snap = on;
  this.joinGhost(on ? j.job : null, on);
  this.showSnap(on);
  const key = on ? `${on.A.id}>${on.B.id}|${on.bad ? 'bad' : 'ok'}` : '';
  if (key === j.cj.key) return;
  j.cj.key = key;
  if (!on) return;
  this.app.toast(on.bad
    ? `Face P${on.A.no} matches face P${on.B.no} here, but ${on.bad}: the copy is red. Keep moving to find a place that fits.`
    : `Face P${on.A.no} can join face P${on.B.no} here (green copy). Let go of the joystick, then tap the green copy to join.`, 4000);
};

// Release: it stays where it is (one Undo step); a green join shown then
// stays, to be tapped.
const end0 = W.joyEnd;
W.joyEnd = function () {
  const j = this.joy;
  if (!j || !j.cj) return end0.call(this);
  const { aId, name } = j.cj;
  const snap = j.cj.snap && !j.cj.snap.bad ? j.cj.snap : null;
  const off = j.off.clone();
  this.joinGhost(null);
  this.showSnap(null);
  // (one message for the move and the join it can make)
  let said = null;
  const app = this.app;
  const own = Object.getOwnPropertyDescriptor(app, 'toast');
  app.toast = (m, ms) => { said = { m, ms }; };
  let moved = false;
  try { moved = end0.call(this); } finally { if (own) Object.defineProperty(app, 'toast', own); else delete app.toast; }
  const sh = this.shell;
  if (aId != null) this.cjChooseFace(aId, name);
  let pd = null;
  if (snap) {
    const A = sh.panelById.get(snap.A.id), B = sh.panelById.get(snap.B.id);
    if (A && B) {
      const comp = this.componentOf(A);
      const job = this.moveStart(comp, this.objectCentre(comp));
      const Tn = moved ? snap.T.clone().multiply(shift(off.clone().negate())) : snap.T.clone();
      const target = this.componentOf(B);
      if (job.canFace && !target.some((p) => job.moving.has(p)) && !this.snapProblem(job, Tn, { below: false })) {
        let low = this.lowestY(target);
        for (const w of job.start.values()) for (const v of w) low = Math.min(low, v.clone().applyMatrix4(Tn).y);
        const lift = low < -this.edgeLen * 1e-6 ? -low : 0;
        pd = { job, name: this.objectText(comp), hist: this.history.length, snap: { A, B, T: Tn, lift, targetIds: new Set(target.map((p) => p.id)), bad: null, blocker: null } };
      }
      job.blocker = null;
    }
  }
  this.cjSetPending(pd);
  if (pd) {
    const head = said && moved ? `${said.m} ` : '';
    app.toast(`${head}The green copy shows where face P${pd.snap.A.no} joins face P${pd.snap.B.no}: tap it to join them (one Undo step), or tap empty space to leave the ${pd.name} where it is.`, 8000);
  } else if (said) app.toast(said.m, said.ms);
  this.refreshStyles();
  app.notify?.();
  return moved;
};

// Dropped (the tool put down): back where it was, nothing recorded.
const cancel0 = W.joyCancel;
W.joyCancel = function () {
  const j = this.joy;
  if (j && j.cj) { this.joinGhost(null); this.showSnap(null); }
  return cancel0.call(this);
};

// --------------------------------------------------- the join it shows

W.cjSetPending = function (pd) {
  if (this.cjGhostObj) {
    const g = this.cjGhostObj;
    this.shellGroup.remove(g);
    g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.cjGhostObj = null;
  }
  const had = !!this.cjPending;
  this.cjPending = pd || null;
  if (!pd) { if (had) this.showSnap(null); return; }
  // The copy is drawn as a drag draws it, but kept apart from the drag's own
  // (a press that becomes a tap clears that one).
  const keep = this.joinGhostObj;
  this.joinGhostObj = null;
  this.joinGhost(pd.job, pd.snap);
  this.cjGhostObj = this.joinGhostObj;
  this.joinGhostObj = keep;
  if (this.cjGhostObj) this.cjGhostObj.name = 'cjJoinGhost';
  this.showSnap(pd.snap);
};

W.cjDropPending = function () {
  if (this.cjPending || this.cjGhostObj) this.cjSetPending(null);
};

// Where a tap's ray meets the green copy (world distance), or null.
W.cjGhostHit = function (ptr) {
  const g = this.cjGhostObj;
  if (!g || !ptr || !ptr.ray) return null;
  const rc = new THREE.Raycaster(ptr.ray.origin, ptr.ray.direction);
  g.updateMatrixWorld(true);
  const out = [];
  for (const o of g.children) if (o.isMesh && o.renderOrder === 7) THREE.Mesh.prototype.raycast.call(o, rc, out);
  if (!out.length) return null;
  return Math.min(...out.map((x) => x.distance));
};

W.cjCommitPending = function () {
  const pd = this.cjPending;
  this.cjDropPending();
  if (!pd) return false;
  const sh = this.shell;
  // (the model must be as it was when the copy was shown)
  if (pd.hist !== this.history.length || pd.job.comp.some((p) => sh.panelById.get(p.id) !== p) || sh.panelById.get(pd.snap.B.id) !== pd.snap.B) {
    this.app.toast('Not joined: the model has changed since the green copy was shown. Move the group again to find the join.', 5000);
    return false;
  }
  const bad = this.snapProblem(pd.job, pd.snap.T, { below: false });
  pd.job.blocker = null;
  if (bad) { this.app.toast(`Not joined: ${bad}. It stays where it is.`, 5000); return false; }
  this.palmClearView();
  this.palm = { stage: 'A' };
  const before = this.snapshot();
  const ok = this.commitSnap(pd.job, pd.snap, before);
  this.detach = null;
  this.selComp = null;
  this.refreshStyles();
  this.app.notify?.();
  return ok;
};

// A tap on the green copy joins; any other tap drops it and goes on as
// before (a face in front of the copy takes the tap).
const tap0 = W.tap;
W.tap = function (ptr) {
  const pd = this.cjPending;
  if (pd && this.palmLive?.() && !this.anim && !this.joy) {
    const g = this.cjGhostHit(ptr);
    if (g != null) {
      const hit = ptr.pick ? ptr.pick() : null;
      const front = hit && hit.panel && !pd.job.ids.has(hit.panel.id) && hit.distance < g - this.edgeLen * 1e-3;
      if (!front) { this.cjCommitPending(); return; }
    }
    this.cjDropPending();
  }
  return tap0.call(this, ptr);
};

// While the joystick moves a group, a press on the model turns the view.
const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (ws.joy && ws.palmLive?.() && !this.active.has(ptr.id)) {
    if (ptr.kind === 'screen') return false;
    this.active.set(ptr.id, { move: () => {}, end: () => {}, cancel: () => {} });
    return true;
  }
  return down0.call(this, ptr, override);
};

// A Cut & Join drag that moved or split a group leaves it selected, for the
// joystick.
const cj0 = T.beginCutJoinSolid;
T.beginCutJoinSolid = function (ptr, hit) {
  const ws = this.ws;
  const g = cj0.call(this, ptr, hit);
  if (!g || ws.state.mode !== 'shape' || !hit || !hit.panel) return g;
  const id = hit.panel.id, n0 = ws.history.length;
  return {
    ...g,
    end: (p) => {
      const r = g.end(p);
      if (ws.history.length > n0 && !(ws.selComp && ws.selComp.size)) {
        const P = ws.shell.panelById.get(id);
        if (P) { ws.selComp = new Set(ws.componentOf(P)); ws.refreshStyles(); ws.app.notify?.(); }
      }
      return r;
    },
  };
};

// Whatever else changes the model or the tool drops the green copy.
const reset0 = W.palmReset;
W.palmReset = function () { this.cjDropPending(); return reset0.call(this); };
const pend0 = W.palmEnd;
W.palmEnd = function () { this.cjDropPending(); return pend0.call(this); };
const push0 = W.pushHistory;
W.pushHistory = function (before) { this.cjDropPending(); return push0.call(this, before); };
for (const name of ['undo', 'redo', 'toolsOff', 'setModeTool', 'startPlacing']) {
  const f0 = W[name];
  W[name] = function (...args) { this.cjDropPending(); return f0.apply(this, args); };
}
