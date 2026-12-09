// When the Preview is on and when it goes off.
//
// Preview is one toggle (the ghost at the top right) for the 2D and 3D companion
// views. It stays as you set it while you Edit, Fold or Delete, and while you
// add shapes or 3D objects (it follows each addition once it is made). It goes
// off, and stays off until you turn it on again, when you:
//   - choose Move, Rotate, Cut & Join or Mirror;
//   - tap an action in the top toolbar (Unfold, Refold, Arrange, Alternate),
//     at once, before the action starts;
//   - Undo or Redo (turned on again, it shows the model as it is then).
// Alternate pauses the preview's work: nothing is worked out or drawn for it
// while Alternate searches and animates; once the new layout has settled,
// Preview shows the folded form it closes into. (The in-preview Alternate
// browser of preview.10 is retired: Alternate runs from the top toolbar.)

import { SolidsWorkspace } from './workspace.js';
import { MODE_TOOLS } from './modes.js';

const W = SolidsWorkspace.prototype;

const OFF_TOOLS = new Set(['move', 'rotate', 'cut', 'mirror']);

// Turn the preview off (a rule did it, not you). Returns true if it was on.
W.previewOff = function (why = '') {
  if (!this.previewIsOn()) return false;
  this.previewOn[this.state.mode] = false;
  this.pvAuto = false;
  this.previewHide();
  this.pvOffBy = why;
  this.app.notify?.();
  return true;
};

// Alternate is at work (searching, or folding and opening the nets).
W.previewPaused = function () {
  const a = this.anim;
  return !!this.altBusy || !!(a && /^alt-/.test(a.label || ''));
};

// Tools: Move, Rotate, Cut & Join and Mirror turn it off when chosen.
const setTool0 = W.setModeTool;
W.setModeTool = function (key) {
  const was = this.state.mtool;
  const r = setTool0.call(this, key);
  if (OFF_TOOLS.has(key) && this.state.mtool === key && was !== key && this.previewOff(key)) {
    const t = MODE_TOOLS.shape.find((x) => x.key === key);
    this.app.toast(`${t.name}: Preview off. ${t.tip}.`, 4000);
  }
  return r;
};

// Turning it on: the model as it is now (no "just moved" state carried over
// from while it was off, so it settles at once).
const toggle0 = W.togglePreview;
W.togglePreview = function () {
  if (!this.previewIsOn()) { this.pvMotion = null; this.pvOffBy = ''; }
  if (!this.previewIsOn() && this.previewPaused()) {
    this.previewOn = this.previewOn || { shape: false, solid: false };
    this.previewOn[this.state.mode] = true;
    this.pvAfterPause = true;
    this.app.toast('Preview: it shows once Alternate has settled.', 2500);
    this.app.notify?.();
    return;
  }
  return toggle0.call(this);
};

// Top toolbar: off at once, before the action runs (keyboard and VR too).
for (const name of ['topUnfold', 'unfoldNets', 'topRefold', 'arrangeAll', 'alternateNet']) {
  const f0 = W[name];
  if (!f0) continue;
  W[name] = function (...args) {
    this.previewOff(name);
    if (this.delPending) this.delClear();   // a tap outside the green target: nothing deleted

    if (name !== 'alternateNet') return f0.apply(this, args);
    this.altBusy = true;
    try { return f0.apply(this, args); } finally { this.altBusy = false; }
  };
}

// Undo and Redo.
const undo0 = W.undo;
W.undo = function () {
  const off = this.history.length ? this.previewOff('undo') : false;
  const r = undo0.call(this);
  if (off) this.app.toast('Undone · Preview off.', 2500);
  return r;
};
const redo0 = W.redo;
W.redo = function () {
  const off = this.canRedo() ? this.previewOff('redo') : false;
  const r = redo0.call(this);
  if (off) this.app.toast('Redone · Preview off.', 2500);
  return r;
};

// While Alternate works the preview neither works anything out nor draws.
const update0 = W.update;
W.update = function (dt) {
  if (this.previewIsOn() && this.previewPaused()) {
    if (this.pvGroup) this.previewHide();
    this.pvAfterPause = true;
    // (the rest of the frame without the preview)
    const on = this.previewOn[this.state.mode];
    this.previewOn[this.state.mode] = false;
    try { return update0.call(this, dt); } finally { this.previewOn[this.state.mode] = on; }
  }
  if (this.pvAfterPause && this.previewIsOn()) {
    // settled: the new layout's folded form, as it is now
    this.pvAfterPause = false;
    this.pvMotion = null;
    this.pvSig = '';
  }
  return update0.call(this, dt);
};

// The Alternate button beside the preview is retired.
W.pvAltPlace = function () {
  for (const id of ['pvAltBtn', 'pvAltBar']) { const el = document.getElementById(id); if (el && !el.hidden) el.hidden = true; }
  this.pvAltOpen = false;
};

// Delete's second tap comes first: on the green target it deletes; anywhere
// else (empty space, another face, the preview in front) nothing is deleted.
// Delete's taps light no face on the preview (the target is shown in green).
const tapD = W.tap;
W.tap = function (ptr) {
  const d = this.delPending;
  if (d && this.state.tool === 'remove' && !this.anim && !this.placing && ptr && ptr.pick) {
    const hit = ptr.pick();
    const pv = this.previewIsOn() && this.pvItems && this.pvItems.length && ptr.ray && this.pvPick ? this.pvPick(ptr.ray) : null;
    const onTarget = !!(hit && hit.panel && d.panelIds.has(hit.panel.id) && !(pv && hit.distance > pv.dist));
    if (onTarget) this.deleteConfirm();
    else { this.delClear(); this.app.toast('Nothing deleted.', 1500); }
    this.app.notify?.();
    return;
  }
  return tapD.call(this, ptr);
};
const linkFace0 = W.linkFace;
W.linkFace = function (id, from) {
  if (id && this.state.tool === 'remove') return;
  return linkFace0.call(this, id, from);
};
// (a tap on the preview itself reaches here, not W.tap: it is outside the target too)
const pvTapped0 = W.pvTapped;
W.pvTapped = function (pv) {
  if (this.state.tool === 'remove') {
    if (this.delPending) { this.delClear(); this.app.toast('Nothing deleted.', 1500); this.app.notify?.(); }
    return;
  }
  return pvTapped0.call(this, pv);
};
