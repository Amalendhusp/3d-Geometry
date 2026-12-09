// Lift (Solid, Move and Cut & Join): the round ↕ toggle below the left
// toolbar. With Lift on, a one-finger drag on a part raises or lowers it
// relative to the table: it keeps its sideways position and its turn, never
// goes below the table, and on its way it can meet a matching face that
// faces it (the underside of a raised group, the top of a lower one), which
// is shown before release (both faces green, the slot outlined through
// everything in front of it, and a label). Tap ↕ again to slide it at that
// height. Camera gestures stay as they are: one finger on empty space turns
// the view, two fingers turn and pinch zooms.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const back = (ws) => (ws.liftBack ? ws.liftBack() : 'tap ↕ again to slide it at that height');
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };

// Lift applies in Solid with Move or Cut & Join.
W.liftApplies = function () {
  return this.state.mode === 'solid' && (this.state.mtool === 'move' || this.state.mtool === 'cut');
};

W.setLift = function (on) {
  this.liftOn = !!on;
  if (this.liftOn) this.app.toast('Lift on: drag a part up or down; it keeps its place and turn. Tap ↕ again to slide it at that height.', 5000);
  else this.app.toast('Lift off: drag to slide it at its height.', 2500);
  this.app.notify?.();
};

// The slot a lift would put the part into, outlined through everything in
// front of it (an underside cannot otherwise be seen from above the table).
W.showSlot = function (snap) {
  const key = snap && snap.T ? `${snap.B.id}|${!!snap.bad}` : '';
  if (key === (this.slotKey || '')) return;
  this.slotKey = key;
  if (this.slotLine) { this.shellGroup.remove(this.slotLine); this.slotLine.geometry.dispose(); this.slotLine.material.dispose(); this.slotLine = null; }
  if (!key) return;
  const w = this.shell.worldPoly(snap.B);
  const n = this.shell.worldNormal(snap.B).normalize().multiplyScalar(this.edgeLen * 0.004);
  const pts = w.map((v) => v.clone().add(n));
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const m = new THREE.LineBasicMaterial({ color: snap.bad ? 0xd8452f : 0x2fbf5a, depthTest: false, transparent: true, opacity: 0.95 });
  const line = new THREE.LineLoop(g, m);
  line.renderOrder = 999;
  line.name = 'liftSlot';
  this.shellGroup.add(line);
  this.slotLine = line;
};

// The drag. `cut`: Cut & Join (a part attached to others comes away).
T.beginLift = function (ptr, hit, cut) {
  const ws = this.ws, app = ws.app;
  if (!cut && (ws.comp.isEdited() || ws.comp.isShaped())) { app.toast('Reset edits before moving objects.'); return null; }
  let det = null;
  if (cut) {
    det = ws.detachFor(hit.panel);
    if (det) {
      const whole = ws.componentOf(hit.panel);
      if (!whole.every((p) => isIdentity(p.M))) { ws.foldForCut(whole, det); return null; }
    }
  }
  if (!cut) ws.clearDetach(false);
  const comp = det ? ws.shell.panels.filter((p) => det.partIds.has(p.id)) : ws.componentOf(hit.panel);
  if (!comp.length) return null;
  if (det) { ws.detach = det; ws.refreshStyles(); }
  const job = ws.moveStart(comp, ws.toLocal(hit.point), det);
  const before = ws.snapshot();
  const low0 = ws.lowestY(comp);
  const name = det ? det.name : ws.objectText(comp);
  // Screen: the finger's movement up and down the screen, on a plane through
  // the grab point facing the camera, read along the screen's up direction
  // and turned into a rise along the table's up (so the part stays under the
  // finger whatever the view, within reason when looking straight down).
  const cam = app.camera;
  cam.updateMatrixWorld();
  const viewW = cam.getWorldDirection(new THREE.Vector3());
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewW.clone().negate(), hit.point);
  const upW = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  const upL = ws.toLocal(hit.point.clone().add(upW)).sub(ws.toLocal(hit.point)).normalize();
  const k = upL.y;
  const at = (p) => {
    if (p.ray) return p.ray.intersectPlane(plane, new THREE.Vector3());
    if (p.grabPoint) return p.grabPoint(null, hit.distance, false).point.clone();
    return null;
  };
  const q0 = at(ptr);
  if (!q0) return null;
  let q0L = ws.toLocal(q0);
  const moved = this.dragDetector(ptr, hit);
  const maxUp = ws.edgeLen * 12;
  let temp = null, dy = 0, started = false, snap = null, good = null, floor = false, stopBy = null;
  const up = (y) => new THREE.Matrix4().makeTranslation(0, y, 0);
  // It stops where it meets something (touching face to face is fine), the
  // way a real part would; never through. (Not when it already overlaps
  // something where it starts.)
  const free0 = !ws.snapProblem(job, up(0), { below: false });
  const reach = (from, to) => {
    if (!free0) return { y: to, by: null };
    const step = ws.edgeLen * 0.2;
    let cur = from;
    while (Math.abs(to - cur) > 1e-9) {
      const nxt = Math.abs(to - cur) > step ? cur + Math.sign(to - cur) * step : to;
      if (ws.snapProblem(job, up(nxt), { below: false })) {
        let a = cur, b = nxt;
        for (let i = 0; i < 22; i++) { const m = (a + b) / 2; if (ws.snapProblem(job, up(m), { below: false })) b = m; else a = m; }
        ws.snapProblem(job, up(b), { below: false });
        return { y: a, by: job.blocker };
      }
      cur = nxt;
    }
    return { y: to, by: null };
  };
  ws.selComp = new Set(comp);
  ws.refreshStyles();
  const pose = (Tm) => {
    for (const [pp, m0] of job.M0) pp.M.copy(Tm.clone().multiply(m0));
    if (temp) temp.moving.matrix.copy(Tm);
    ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials();
  };
  const reset = () => {
    ws.hideTag(); ws.showSnap(null); ws.liftPreview(null); ws.showSlot(null);
    if (temp) { ws.dropTempFaces(temp.moving); ws.dropTempFaces(temp.still); temp = null; }
    for (const [pp, m0] of job.M0) pp.M.copy(m0);
    ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials();
  };
  const mm = (x) => `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 1000)} mm`;
  return {
    move: (p) => {
      if (!started && !moved(p)) return;
      if (!started && det && det.hidden.length) temp = { moving: ws.tempFaces(det.hidden, 'detach'), still: ws.tempFaces(det.partners, 'none') };
      const q = at(p);
      if (!q) return;
      // Counted from where the drag was recognised: no jump at the start.
      if (!started) q0L = ws.toLocal(q);
      started = true;
      const s = ws.toLocal(q).sub(q0L).dot(upL);
      let y = Math.abs(k) < 0.3 ? s / (k < 0 ? -0.3 : 0.3) : s / k;
      floor = false;
      if (y < -low0) { y = -low0; floor = true; }
      if (y > maxUp) y = maxUp;
      const r = reach(dy, y);
      stopBy = r.by;
      dy = r.y;
      if (stopBy) floor = false;
      const D = new THREE.Vector3(0, dy, 0);
      // (Face to face joins only in the old Solid mode: in the one workspace
      // Lift only raises and lowers.)
      snap = job.canFace && ws.state.mode === 'solid' ? ws.nearSnap(job, D, snap) : null;
      const on = snap && snap.T ? snap : null;
      if (on && !on.bad) good = { snap: on, t: performance.now() };
      ws.showSnap(on);
      ws.showSlot(on);
      ws.liftPreview(on);
      pose(on ? (on.lift && !on.bad ? new THREE.Matrix4().makeTranslation(0, on.lift, 0).multiply(on.T) : on.T) : new THREE.Matrix4().makeTranslation(0, dy, 0));
      const top = ws.shellGroup.localToWorld(ws.objectCentre(comp).clone().add(new THREE.Vector3(0, ws.edgeLen * 0.9 + (on ? 0 : dy), 0)));
      if (on) ws.setTag(on.bad ? `Not here: ${on.bad}` : `${det ? 'Cut off and attach' : 'Attach'} to ${on.away ? 'the underside ' : ''}face P${on.B.no} · release`, top);
      else ws.setTag(`Lift ${mm(dy)}${floor ? ' · on the table' : ''}${stopBy ? ` · stopped by face P${stopBy.no}` : ''} · release`, top);
    },
    end: () => {
      let on = snap && snap.T ? snap : null;
      if (!on && good && performance.now() - good.t < 400 && ws.snapProblem(job, new THREE.Matrix4().makeTranslation(0, dy, 0))) on = good.snap;
      reset();
      if (!started) {
        app.toast(`Lift: drag the ${name} up or down; or ${back(ws)}.`, 4000);
        if (det) ws.clearDetach();
        return;
      }
      if (on) {
        if (on.bad) { if (det) ws.clearDetach(); app.toast(`Not joined: ${on.bad}. It stays where it was.`, 5000); ws.refreshStyles(); return; }
        ws.commitSnap(job, on, before);
        app.notify?.();
        return;
      }
      if (Math.abs(dy) < 1e-5) { if (det) ws.clearDetach(); ws.refreshStyles(); return; }
      const Tm = new THREE.Matrix4().makeTranslation(0, dy, 0);
      const bad = ws.snapProblem(job, Tm);
      if (bad) { if (det) ws.clearDetach(); app.toast(`Not ${dy > 0 ? 'raised' : 'lowered'}: ${bad}. It stays where it was.`, 5000); ws.refreshStyles(); return; }
      if (det) { ws.commitDetach(job, Tm, before); app.notify?.(); return; }
      ws.transformComponent(comp, Tm);
      ws.pushHistory(before);
      ws.selComp = new Set(ws.componentOf(ws.shell.panelById.get(comp[0].id)) || []);
      ws.refreshStyles();
      const h = ws.lowestY(ws.componentOf(ws.shell.panelById.get(comp[0].id)));
      app.toast(`${dy > 0 ? 'Raised' : 'Lowered'} the ${name} ${Math.round(Math.abs(dy) * 1000)} mm${h < ws.edgeLen * 1e-4 ? '; it rests on the table' : `; it is ${Math.round(h * 1000)} mm above the table`}. Undo puts it back; ${back(ws)}.`, 4500);
      app.notify?.();
    },
    cancel: () => { reset(); if (det) ws.clearDetach(); },
  };
};

const move0 = T.beginObjectMove;
T.beginObjectMove = function (ptr, hit) {
  if (this.ws.liftOn && this.ws.state.mode === 'solid') return this.beginLift(ptr, hit, false);
  return move0.call(this, ptr, hit);
};
const cj0 = T.beginCutJoinSolid;
T.beginCutJoinSolid = function (ptr, hit) {
  if (this.ws.liftOn) return this.beginLift(ptr, hit, true);
  return cj0.call(this, ptr, hit);
};
