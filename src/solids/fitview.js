// Arrange also frames the result: once the objects (Solid) or net pieces
// (Shape) have been arranged and their motion is over, the camera glides so
// everything is centred and fits inside the part of the screen that no
// toolbar or panel covers, from wherever the view was (a close-up, or off to
// one side). Arrange is also the way out of a stuck view gesture: it forgets
// every finger the screen still has on record.

import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

// Motions can carry `onDone`, run once they have finished.
const finishAnim0 = W.finishAnim;
W.finishAnim = function (a) {
  finishAnim0.call(this, a);
  if (a && typeof a.onDone === 'function') { const f = a.onDone; a.onDone = null; f(); }
};

// The whole workspace, in world coordinates (null when empty).
W.sceneWorldBox = function () {
  const b = this.bounds();
  if (b.isEmpty()) return null;
  this.root.updateMatrixWorld(true);
  return this.worldBox(b);
};

// Centre and fit everything on screen (no-op in VR).
W.fitScene = function ({ dur = 0.45 } = {}) {
  const app = this.app;
  if (!app.fitBox || app.renderer?.xr?.isPresenting) return false;
  const box = this.sceneWorldBox();
  if (!box) return false;
  const ok = app.fitBox(box, { dur });
  this.lastFit = { at: performance.now(), ok };
  return ok;
};

const arrange0 = W.arrangeAll;
W.arrangeAll = function () {
  this.app.resetGestures?.();
  this.app.camAnim = null;
  const r = arrange0.apply(this, arguments);
  if (this.comp.isEmpty()) return r;
  const fit = () => this.fitScene();
  if (this.anim) {
    const prev = this.anim.onDone;
    this.anim.onDone = () => { if (typeof prev === 'function') prev(); fit(); };
  } else fit();
  return r;
};
