// Turn and Lift in the one workspace (brought over from the old Solid mode).
//
// Rotate (right toolbar): a drag on a form turns the whole connected form.
//  - A form that is folded (any face out of the plane of the others) turns
//    freely in any direction, like turning it in your hand: the drag turns
//    it about the axis at right angles to the drag, as seen from where you
//    are. Its lowest point keeps its height (a raised form stays raised),
//    and on release a face that is within 10° of face down settles flat.
//  - A flat net turns in its own plane, about the vertical through its
//    middle, as before.
// Lift (the round ↕ under the left toolbar, with Move or Rotate): a drag on
// a form raises or lowers it without turning it, never below the table and
// never through another form. Tap ↕ again to go back to turning (Rotate) or
// sliding at that height (Move).
//
// Only the form pressed moves; the camera holds still during the drag.
// Hinges, seams and fold
// angles are kept: the whole form moves rigidly. Each drag is one Undo step.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { MODE_TOOLS } from './modes.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

for (const t of MODE_TOOLS.shape) {
  if (t.key === 'rotate') t.tip = 'Drag a folded form to turn it in any direction (a flat net turns on the table); ↕ under the left toolbar lifts it instead. Its hinges, seams and folds stay';
  if (t.key === 'move') t.tip = 'Drag a shape, a net or a folded object to move it whole; near a matching free edge of another piece it snaps on and joins with a hinge. ↕ under the left toolbar lifts it instead';
}

// A form whose faces all lie in one level plane (a net on the table, or
// raised): it turns in that plane.
W.levelForm = function (comp) {
  const sh = this.shell;
  const y0 = sh.worldPoly(comp[0])[0].y;
  const tol = this.edgeLen * 1e-4;
  return comp.every((p) => Math.abs(sh.worldNormal(p).normalize().y) > 1 - 1e-6 && sh.worldPoly(p).every((v) => Math.abs(v.y - y0) < tol));
};

// Lift goes with Move and Rotate.
W.liftApplies = function () {
  return this.state.mtool === 'move' || this.state.mtool === 'rotate';
};

W.liftBack = function () {
  return this.state.mtool === 'rotate' ? 'tap ↕ again to turn it' : 'tap ↕ again to slide it at that height';
};

W.setLift = function (on) {
  this.liftOn = !!on;
  const back = this.liftBack();
  if (this.liftOn) this.app.toast(`Lift on: drag a form up or down; it keeps its place and its turn, and stops at the table. Then ${back}.`, 5000);
  else this.app.toast(this.state.mtool === 'rotate' ? 'Lift off: drag a form to turn it.' : 'Lift off: drag to slide it at its height.', 2500);
  this.app.notify?.();
};

// Rotate: lift with ↕ on; otherwise a free turn for a folded form and a
// turn in its plane for a flat one (a lone panel keeps its own handling:
// near an edge it swings about that edge).
const turn0 = T.beginObjectTurn;
T.beginObjectTurn = function (ptr, hit) {
  const ws = this.ws;
  if (ws.liftOn && ws.liftApplies()) return this.beginLift(ptr, hit, false);
  const comp = ws.componentOf(hit.panel);
  if (comp.length > 1 && !ws.levelForm(comp)) return this.beginFreeTurn(ptr, hit);
  return turn0.call(this, ptr, hit);
};

const deg = (r) => r * 180 / Math.PI;
const mm = (x) => Math.round(x * 1000);

// The free turn (as Solid → Rotate was): dragging across the form turns it
// about the axis at right angles to the drag as seen from the eye. Its
// lowest point keeps its height; on release a face within 10° of face down
// settles flat. A turn that would take it through another form is refused
// (the face in the way is outlined red while dragging).
T.beginFreeTurn = function (ptr, hit) {
  const ws = this.ws;
  if (ws.comp.isEdited() || ws.comp.isShaped()) { ws.app.toast('Reset edits before turning objects.'); return null; }
  const comp = ws.componentOf(hit.panel);
  const c = ws.objectCentre(comp);
  let r = 0;
  for (const p of comp) for (const v of ws.shell.worldPoly(p)) r = Math.max(r, v.distanceTo(c));
  if (r < 1e-6) return null;
  const job = ws.moveStart(comp, c.clone());
  const M0 = job.M0;
  const low0 = ws.lowestY(comp);
  const eyeW = ptr.kind === 'screen' || !ws.app.viewerPosition ? ws.app.camera.getWorldPosition(new THREE.Vector3()) : ws.app.viewerPosition();
  const b = ws.toLocal(eyeW).sub(c).normalize();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(b, c);
  const stick = ptr.kind !== 'screen' && ptr.grabPoint ? ptr.grabPoint(hit).stick : false;
  const at = (p) => {
    if (p.kind === 'screen' || (stick && p.ray)) {
      const o = ws.toLocal(p.ray.origin);
      const d = ws.toLocal(p.ray.origin.clone().add(p.ray.direction)).sub(o).normalize();
      return new THREE.Ray(o, d).intersectPlane(plane, new THREE.Vector3());
    }
    return plane.projectPoint(ws.toLocal(p.grabPoint(null, hit.distance, stick).point), new THREE.Vector3());
  };
  let prev = at(ptr), started = false, bad = null;
  const Q = new THREE.Quaternion();
  const moved = this.dragDetector(ptr, hit);
  const turnOf = () => deg(2 * Math.acos(Math.min(1, Math.abs(Q.w))));
  // The whole move: turn about the middle, then up or down so the lowest
  // point is where it was.
  const pose = () => {
    const m = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(Q)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    let low = Infinity;
    const v = new THREE.Vector3();
    for (const [pp, m0] of M0) for (const x of pp.verts) low = Math.min(low, v.copy(x).applyMatrix4(m0).applyMatrix4(m).y);
    return new THREE.Matrix4().makeTranslation(0, low0 - low, 0).multiply(m);
  };
  const show = (R) => {
    for (const [pp, m0] of M0) pp.M.copy(R.clone().multiply(m0));
    ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials();
  };
  const reset = () => { ws.hideTag(); for (const [pp, m0] of M0) pp.M.copy(m0); ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials(); };
  ws.selComp = new Set(comp);
  ws.refreshStyles();
  return {
    move: (p) => {
      if (!started && !moved(p)) return;
      started = true;
      const q = at(p);
      if (!q) return;
      if (!prev) { prev = q; return; }
      const d = q.clone().sub(prev);
      const len = d.length();
      if (len < 1e-7) return;
      const axis = new THREE.Vector3().crossVectors(b, d).normalize();
      Q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, (len / r) * 1.25)).normalize();
      prev = q;
      const R = pose();
      show(R);
      bad = ws.snapProblem(job, R);
      ws.setTag(bad ? `Turn ${Math.round(turnOf())}° · would pass through P${job.blocker ? job.blocker.no : '?'}` : `Turn ${Math.round(turnOf())}°`, ws.shellGroup.localToWorld(c.clone()));
    },
    end: () => {
      reset();
      if (!started || turnOf() < 0.05) {
        if (!started) ws.app.toast(`Drag across the ${ws.objectText(comp)} to turn it in any direction. ↕ under the left toolbar lifts it instead.`, 4500);
        ws.refreshStyles();
        return;
      }
      // Nearly face down: settle flat on that face.
      const down = new THREE.Vector3(0, -1, 0);
      let best = null, bd = -2;
      for (const p of comp) { const n = ws.shell.worldNormal(p).normalize().applyQuaternion(Q); if (-n.y > bd) { bd = -n.y; best = n; } }
      if (best && best.angleTo(down) < 10 * Math.PI / 180) Q.premultiply(new THREE.Quaternion().setFromUnitVectors(best, down)).normalize();
      const R = pose();
      bad = ws.snapProblem(job, R);
      if (bad) { ws.app.toast(`Not turned: ${bad}. It stays as it was.`, 5000); ws.refreshStyles(); return; }
      const before = ws.snapshot();
      ws.transformComponent(comp, R, job.pieces);
      ws.pushHistory(before);
      const now = ws.componentOf(ws.shell.panelById.get(comp[0].id)) || [];
      ws.selComp = new Set(now);
      ws.refreshStyles();
      const h = now.length ? ws.lowestY(now) : 0;
      ws.app.toast(`Turned ${Math.round(turnOf())}°; its hinges, seams and fold angles are unchanged${h > ws.edgeLen * 1e-3 ? `, and it is still ${mm(h)} mm above the table` : ''}. Faces that were hidden can be used now. Undo turns it back.`, 5000);
      ws.app.notify?.();
    },
    cancel: () => { reset(); },
  };
};

// Move: lift with ↕ on.
const move0 = T.beginObjectMove;
T.beginObjectMove = function (ptr, hit) {
  const ws = this.ws;
  if (ws.liftOn && ws.liftApplies()) return this.beginLift(ptr, hit, false);
  return move0.call(this, ptr, hit);
};

// (The camera holds still on its own: a press the tool takes never reaches
// the view controls; see the pointer handling in main.js.)
