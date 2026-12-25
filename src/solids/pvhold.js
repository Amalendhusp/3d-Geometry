// Preview holds steady while it is on.
//  - Its kind is held. The net shown beside a closed form stays a net while
//    the form opens tap by tap; the folded form shown beside a net stays 3D
//    while the net folds up. It changes only when Preview is turned off and
//    on again (no "live" 3D copy in between).
//  - The camera stays where you put it. Taps on the model or on the
//    preview, and the folds they start, never reframe the view while Preview
//    is on. With Preview off, a fold that spreads the form out of view zooms
//    out along your viewing direction (it no longer resets the orbit).
//    Turning Preview on glides once, keeping your viewing direction, and
//    only when the model or its preview is out of view.
//  - With no tool chosen, a tap on the model lights the corner, edge or face
//    under it on the model and on the preview (a tap on the preview already
//    does the same).

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

// ------------------------------------------------------------ held kinds

const kindFor0 = W.previewKindFor;
W.previewKindFor = function (comp, moving = false) {
  const k = kindFor0.call(this, comp, moving);
  if (this.state.mode !== 'shape' || !this.previewIsOn()) return k;
  // (Alternate keeps its own rule: it shows the folded form throughout)
  const a = this.anim;
  if (this.pvAlt || (a && /^alt-(fold|open)$/.test(a.label || ''))) return k;
  const hold = this.pvHold || (this.pvHold = new Map());
  const n = { '2d': 0, '3d': 0 };
  for (const p of comp) { const h = hold.get(p.id); if (h) n[h]++; }
  const held = n['2d'] || n['3d'] ? (n['2d'] >= n['3d'] ? '2d' : '3d') : null;
  const kind = held || (k === '2d' || k === '3d' ? k : null);
  if (!kind) return k;
  for (const p of comp) hold.set(p.id, kind);
  return kind;
};

const hide0 = W.previewHide;
W.previewHide = function () {
  const r = hide0.call(this);
  if (!this.previewIsOn()) this.pvHold = null;
  return r;
};

// The 3D form held beside a net is the closed form, also while the net is
// partly folded (not the net as it is at that moment).
const folded0 = W.previewFolded;
W.previewFolded = function (comp) {
  const f = folded0.call(this, comp);
  if (!this.pvHold || !f.ok || !f.open) return f;
  const c = this.pvClosedMemo && this.pvClosedMemo.get(comp.map((p) => p.id).sort().join(','));
  return c || f;
};
const layout0 = W.previewLayout;
W.previewLayout = function () {
  const L = layout0.call(this);
  // remember each held 3D form while it is closed, for the moments it is not
  if (this.pvHold) {
    const memo = this.pvClosedMemo || (this.pvClosedMemo = new Map());
    for (const comp of this.shell.pieces()) {
      if (this.pvHold.get(comp[0].id) !== '3d') continue;
      const key = this.previewKey(comp, '3d');
      const f = this.previewCache.get(key);
      if (f && f.ok && !f.open && !f.live) memo.set(comp.map((p) => p.id).sort().join(','), f);
    }
  } else this.pvClosedMemo = null;
  return L;
};

// ------------------------------------------------------------ the camera

// The model's own box (not its preview), in world space.
W.modelWorldBox = function () {
  const box = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) box.expandByPoint(v);
  return box.isEmpty() ? box : this.worldBox(box);
};

const frame0 = W.frameView;
W.frameView = function (onlyIfHidden = false) {
  if (!onlyIfHidden) return frame0.call(this, false);
  const app = this.app;
  if (!app.camera || app.renderer?.xr?.isPresenting || app.space !== 'solids') return;
  // Preview on: the view stays where you put it
  if (this.previewIsOn()) return;
  const box = this.modelWorldBox();
  if (box.isEmpty()) return;
  app.camera.updateMatrixWorld(true);
  let hidden = false;
  for (let i = 0; i < 8 && !hidden; i++) {
    const s = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(app.camera);
    hidden = Math.abs(s.x) > 1 || Math.abs(s.y) > 1 || s.z > 1;
  }
  // (keeping the direction you look from)
  if (hidden) app.fitBox?.(box, { rails: true });
};

// Turning Preview on: one glide, only when something is out of view.
const toggle0 = W.togglePreview;
W.togglePreview = function () {
  const was = this.previewIsOn();
  // (the base frames the whole table with a fixed orbit: not any more)
  const own = Object.prototype.hasOwnProperty.call(this, 'frameView'), fv = this.frameView;
  this.frameView = () => {};
  let r;
  try { r = toggle0.call(this); } finally { if (own) this.frameView = fv; else delete this.frameView; }
  if (!was && this.previewIsOn() && this.pvItems && this.pvItems.length && this.app.camera && !this.app.camAnim) {
    const box = this.modelWorldBox();
    let off = false;
    if (!box.isEmpty()) {
      this.app.camera.updateMatrixWorld(true);
      for (let i = 0; i < 8 && !off; i++) {
        const s = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.app.camera);
        off = Math.abs(s.x) > 1 || Math.abs(s.y) > 1 || s.z > 1;
      }
    }
    if (off || !this.previewInView()) this.previewGlide(this.pvItems);
  }
  return r;
};

// ------------------------------------------------ no tool: taps inspect

// With no tool chosen a tap on a face still selects it (to drag it about its
// hinge), and now also lights what is under the finger, in both views.
const beginOpen0 = T.beginOpen;
T.beginOpen = function (ptr, hit, grip = false) {
  const ws = this.ws;
  const g = beginOpen0.call(this, ptr, hit, grip);
  if (!g || grip || ws.state.mtool || ws.state.tool !== 'open') return g;
  const det = this.dragDetector(ptr, hit);
  let dragged = false;
  const move0 = g.move, end0 = g.end;
  g.move = (p) => { if (!dragged && det(p)) dragged = true; return move0(p); };
  g.end = (p) => {
    const r = end0(p);
    if (!dragged && ws.previewIsOn() && ws.pvItems && ws.pvItems.length && hit && hit.panel && ws.shell.panelById.get(hit.panel.id)) {
      ws.inspectFeature(ws.inspectModelAt(ptr, hit), 'model');
    }
    return r;
  };
  return g;
};
