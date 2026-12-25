// A closed solid stays in its own frame.
//
// Earlier Edit lets corners follow a move so faces stay flat. When those
// corners include the face the solid rests on, that face tilts, and the
// solid is turned back onto the table as a whole. That turn was kept as a
// pose: the same transform M on every face. Recess (and Edit with folds,
// which uses the same check) read a face with a pose as "held folded from
// its net", so a closed, flat-faced solid showed Recess grey after an
// ordinary Edit drag.
//
// Here a turn shared by every face of a closed solid goes into its corners
// instead (nothing moves on screen): after Earlier Edit, when a tool is
// chosen, and after Undo and Redo (a project saved in that state comes back
// usable). Until then the toolbar counts such a solid as one Recess can use.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const isIdentity = (m) => m.elements.every((v, i) => Math.abs(v - I[i]) < 1e-9);
const SAME = 1e-7;

// A turn and a shift only: no stretch, no mirror.
const rigid = (m) => {
  const e = m.elements;
  if (!e.every(Number.isFinite) || Math.abs(e[3]) + Math.abs(e[7]) + Math.abs(e[11]) > 1e-9 || Math.abs(e[15] - 1) > 1e-9) return false;
  const c = [0, 4, 8].map((k) => new THREE.Vector3(e[k], e[k + 1], e[k + 2]));
  if (c.some((v) => Math.abs(v.length() - 1) > 1e-6)) return false;
  if (Math.abs(c[0].dot(c[1])) > 1e-6 || Math.abs(c[0].dot(c[2])) > 1e-6 || Math.abs(c[1].dot(c[2])) > 1e-6) return false;
  return new THREE.Matrix3().setFromMatrix4(m).determinant() > 0;
};

// The one turn every face of this closed solid shares, or null (at rest
// already, faces posed differently, as a net folded up, or not closed).
W.sharedPose = function (comp) {
  if (!comp || !comp.length || !comp[0].M || isIdentity(comp[0].M)) return null;
  if (!comp.every((p) => this.isPiecePanel(p) && p.M)) return null;
  const e0 = comp[0].M.elements;
  if (!comp.every((p) => p.M.elements.every((v, i) => Math.abs(v - e0[i]) < SAME))) return null;
  if (!rigid(comp[0].M) || !this.restClosed(comp)) return null;
  return comp[0].M.clone();
};

// Put that turn into the corners; the faces are then at rest. The turn, if it did.
W.bakeSharedPose = function (comp) {
  const M = this.sharedPose(comp);
  if (!M) return null;
  this.reframeComponent(comp, M, new THREE.Matrix4());
  return M;
};

W.bakeSharedPoses = function () {
  const sh = this.shell;
  if (!sh || !sh.panels.length) return 0;
  let n = 0;
  for (let guard = 0; guard < 64; guard++) {
    const c = sh.pieces().find((x) => this.sharedPose(x));
    if (!c) break;
    this.bakeSharedPose(c);
    n++;
  }
  return n;
};

// Earlier Edit: once the solid rests on the table again.
const finish0 = W.modifyFinish;
W.modifyFinish = function (job) {
  const r = finish0.call(this, job);
  if (!job || !job.closed) return r;
  const P = this.shell.panelById.get(job.pid);
  if (!P) return r;
  const M = this.bakeSharedPose(this.componentOf(P));
  // (the drag's start corners into the same frame, so "moved N mm" still reads true)
  if (M) for (const v of job.start.values()) v.applyMatrix4(M);
  return r;
};

const eligible0 = W.recessEligible;
W.recessEligible = function () {
  if (eligible0.call(this)) return true;
  const sh = this.shell;
  return !!(sh && sh.panels.length && sh.pieces().some((c) => this.sharedPose(c)));
};

const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (!(this.tools && this.tools.active && this.tools.active.size)) this.bakeSharedPoses();
  return setModeTool0.call(this, key);
};

const setEditStyle0 = W.setEditStyle;
W.setEditStyle = function (style) {
  if (!(this.tools && this.tools.active && this.tools.active.size)) this.bakeSharedPoses();
  return setEditStyle0.call(this, style);
};

for (const name of ['undo', 'redo']) {
  const f0 = W[name];
  if (typeof f0 !== 'function') continue;
  W[name] = function (...args) {
    const r = f0.apply(this, args);
    if (this.bakeSharedPoses()) this.app.notify?.();
    return r;
  };
}
