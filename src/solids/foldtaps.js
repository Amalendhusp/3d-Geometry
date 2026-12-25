// Fold taps that land.
//  - A tap is a tap on screen. A press counts as a drag only once it has
//    moved a few pixels on screen (more under a finger), as well as the
//    distance on the model it needed before. Before, with the camera pulled
//    back, a finger's usual wobble (a few pixels) was millimetres on the
//    model, so a tap became a small drag: the panel swung a few degrees the
//    wrong way, or stayed put, in place of folding or unfolding.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
W.tapSlopPx = function () { return coarse() ? 12 : 6; };

// Where a screen pointer is, in CSS pixels of the canvas.
W.pointerPx = function (ptr) {
  if (!ptr || !ptr.ray || !this.app.camera) return null;
  const s = ptr.ray.origin.clone().addScaledVector(ptr.ray.direction, 1).project(this.app.camera);
  const r = this.app.renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2((s.x + 1) / 2 * r.width, (1 - s.y) / 2 * r.height);
};

const detector0 = T.dragDetector;
T.dragDetector = function (ptr, hit) {
  const fn = detector0.call(this, ptr, hit);
  if (!ptr || ptr.kind !== 'screen') return fn;
  const ws = this.ws;
  let at = ws.pointerPx(ptr);
  const slop = ws.tapSlopPx();
  let past = false;
  const out = (p) => {
    if (!past && at) {
      const now = ws.pointerPx(p);
      past = !now || now.distanceTo(at) > slop;
    }
    return (past || !at) && fn(p);
  };
  out.rebase = (p) => { if (fn.rebase) fn.rebase(p); at = ws.pointerPx(p) || at; past = false; };
  return out;
};
