// Moving a preview, whatever tool is chosen.
//
//  - One finger (or the mouse) on a preview, with nothing of the model in
//    front of it, picks that object's preview up: dragging it moves only
//    that preview (all the pieces of its net together), at the same scale
//    and turned the same way, and the same preview stays under the finger
//    even where it passes over another. The other previews and the models
//    stay where they are; previews may overlap (where they do, the one moved
//    last is on top). An object's flat net and its folded form each keep
//    their own place (see pvOffsetFor in pvlink.js).
//  - A tap on a preview (no drag) does what a tap there did before: the
//    chosen tool's tap, which lights the face on both.
//  - This runs before every tool's own press, so Mirror, Fold, Cut & Join and
//    the rest never take a press that lands on a preview.
//  - The mat (or the table, when the mat is hidden) grows to hold the model
//    and its previews at actual size (workRect, used by App.layoutTable).

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (override || this.active.has(ptr.id) || ptr.kind !== 'screen' || !ptr.ray) return down0.call(this, ptr, override);
  if (!ws.previewIsOn || !ws.previewIsOn() || !ws.pvItems || !ws.pvItems.length || ws.placing || (ws.drawIsOn && ws.drawIsOn())) return down0.call(this, ptr, override);
  // A corner or edge within reach in Modify / Edit comes first.
  if (ws.state.tool === 'modify2d' && ws.modifyPickAt && ws.modifyPickAt(ptr)) return down0.call(this, ptr, override);
  const pv = ws.pvPick(ptr.ray);
  if (!pv) return down0.call(this, ptr, override);
  const hit = ptr.pick ? ptr.pick() : null;
  if (hit && hit.panel && (hit.distance <= pv.dist + 1e-6 || (ws.modelFirst && ws.modelFirst(hit)))) return down0.call(this, ptr, override);
  // (Mirror's green image in front of the preview is Mirror's)
  const ghost = ws.mirrorGhostHit ? ws.mirrorGhostHit(ptr) : null;
  if (ghost !== null && ghost !== undefined && ghost <= pv.dist + 1e-6) return down0.call(this, ptr, override);
  // A tap (no drag) is the chosen tool's tap there, as it was before.
  const g = this.beginPreviewDrag(ptr, pv, { tap: (q) => { if (q && q.ray) ws.tap(q); else ws.pvTapped(pv); } });
  if (!g) return down0.call(this, ptr, override);
  this.active.set(ptr.id, g);
  return true;
};

// ------------------------------------------------ room on the table

// The model alone, and everything on the table (the model and its previews),
// as boxes in the table's frame (see App.layoutTable: the mat and the table
// grow to hold them all at actual size).
W.workRect = function () {
  this.inspect.updateMatrix();
  this.shellGroup.updateMatrix();
  const V = this.inspect.matrix.clone().multiply(this.shellGroup.matrix);
  const model = new THREE.Box3();
  if (this.shell && this.shell.panels.length) for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) model.expandByPoint(v.applyMatrix4(V));
  return { model, all: this.bounds() };
};
