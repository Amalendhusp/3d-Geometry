// Keep the form on screen after 2D (Unfold), another layout and 3D (Refold).
//
// A net is wider than the form it folds into, so a camera framed on a cube
// can leave most of its net off screen after Unfold. When the animation ends
// and part of the form lies outside the view, the camera eases out to fit it
// (as Arrange does). A form that is already fully in view leaves the camera
// where you put it.
import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

// The part of the screen the camera frames into (as app.fitBox does): free
// of the top bar and bottom controls, and of the side toolbars when the
// strip between them is wide enough.
function frameRect(app) {
  const f = app.viewRect || app.freeRect?.();
  if (!f) return null;
  let { left, right } = f;
  const vis = (id) => { const el = document.getElementById(id); return el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null; };
  const L = vis('wsLeft'), R = vis('wsRight');
  const Lr = L ? Math.max(L.right, ...[...document.querySelectorAll('#wsLeft .ws-more')].map((m) => m.getBoundingClientRect().right)) : 0;
  const l2 = Math.max(left, L ? Lr + 6 : 0), r2 = Math.min(right, R ? R.left - 6 : f.W);
  if (r2 - l2 >= f.W * 0.5 && (l2 > left || r2 < right)) {
    // (narrowed about the same centre; on a narrow phone the form may pass behind them)
    const half = Math.min(f.cx - l2, r2 - f.cx);
    if (half > f.W * 0.25) { left = f.cx - half; right = f.cx + half; }
  }
  return { left, right, top: f.top, bottom: f.bottom };
}

// Is every corner of the form's box inside that part of the screen?
W.formInView = function (slack = 4) {
  const box = this.sceneWorldBox?.();
  const app = this.app, cam = app.camera;
  if (!box || !cam || !app.renderer) return true;
  const f = frameRect(app);
  const c = app.renderer.domElement.getBoundingClientRect();
  if (!f || !c.width) return true;
  cam.updateMatrixWorld();
  const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
    if (v.z > 1) return false;
    const x = c.left + (v.x + 1) / 2 * c.width, y = c.top + (1 - v.y) / 2 * c.height;
    if (x < f.left - slack || x > f.right + slack || y < f.top - slack || y > f.bottom + slack) return false;
  }
  return true;
};

// Once the running animation (and any that follows it, such as spacing the
// pieces apart) has ended, fit the camera if the form does not fit.
W.keepInView = function () {
  let hops = 0;
  const check = () => {
    if (this.anim && hops++ < 4) { wait(); return; }
    if (this.app.renderer?.xr?.isPresenting || this.formInView()) return;
    this.fitScene?.({ dur: 0.45 });
  };
  const wait = () => {
    const a = this.anim;
    const prev = a.onDone;
    a.onDone = () => { if (typeof prev === 'function') prev(); setTimeout(check, 0); };
  };
  check();
};

for (const name of ['unfoldNets', 'topRefold', 'cycleLayout']) {
  const f0 = W[name];
  if (typeof f0 !== 'function') continue;
  W[name] = function () {
    const r = f0.apply(this, arguments);
    this.keepInView();
    return r;
  };
}
