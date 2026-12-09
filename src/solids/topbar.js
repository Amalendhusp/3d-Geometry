// The top bar puts the active tool down.
//
//  - Any action in the top bar (☰ and its menu, Unfold, Refold, Arrange,
//    Alternate, the view-mode button and its Web / AR / VR menu) first turns
//    off whichever left or right tool is on: adding 2D Shapes or 3D Objects
//    (and its catalogue), Brush or Fill, the joystick, Select several, and
//    Edit, Fold, Delete, Move, Rotate, Cut & Join or Mirror. Its button is no
//    longer highlighted, and the tool stays off until it is chosen again.
//  - Anything not yet done is dropped, not completed: a drag in progress, a
//    piece waiting to be placed, the green Delete target, Mirror's image, a
//    hinge being chosen in Fold.
//  - Preview is a view, not a tool: it stays as it is (Unfold, Refold,
//    Arrange and Alternate turn it off themselves, see pvrules.js). Its ghost
//    button, at the top right, is not one of these actions: a tap shows or
//    hides the Preview and leaves Edit, Fold or Delete on.

import { SolidsWorkspace, SolidsTools } from './workspace.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

// Every gesture in progress ends without an edit.
T.cancelAll = function () {
  for (const [id, g] of [...this.active]) {
    this.active.delete(id);
    try { (g.cancel || g.end)({ id }); } catch { /* ignore */ }
  }
};

W.toolOn = function () {
  return !!(this.state.mtool || this.placing || this.drawIsOn?.() || this.liftOn || this.multiOn);
};

W.toolsOff = function () {
  this.tools.cancelAll?.();
  this.app.ui2?.closePicker?.();
  if (this.placing) this.cancelPlacing();
  if (this.drawIsOn?.()) this.setDraw(false);
  if (this.state.mtool && this.state.mtool !== 'preview') this.setModeTool(this.state.mtool);   // (a second choice of the same tool turns it off)
  if (this.multiOn) { this.multiOn = false; this.multiClear?.(); }
  this.liftOn = false;
  // (nothing left waiting: Fold's question, the Delete target, Mirror's image)
  this.tapClear?.(true);
  this.delClear?.(false);
  this.mirrorClear?.();
  this.linkClear?.();
  this.state.mtool = null;
  if (this.state.tool !== 'select' && !this.drawIsOn?.()) this.state.tool = 'select';
  this.refreshStyles();
  this.app.notify?.();
};

if (typeof document !== 'undefined') {
  // (before the button's own action, so that action starts with no tool on)
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('#wsMenuBar button, #wsMenu button, #wsTop button, #wsSession button, #wsSessionMenu button');
    if (!b || b.disabled) return;
    const ws = window.app && window.app.solids;
    if (!ws || window.app.space !== 'solids' || !document.body.classList.contains('ws')) return;
    if (ws.toolOn() || ws.tools.active.size) ws.toolsOff();
  }, true);
  // (U and R are the keys for the top bar's Unfold and Refold)
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = (e.key || '').toLowerCase();
    if (k !== 'u' && k !== 'r') return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName || ''))) return;
    const ws = window.app && window.app.solids;
    if (!ws || window.app.space !== 'solids' || !document.body.classList.contains('ws')) return;
    if (ws.toolOn() || ws.tools.active.size) ws.toolsOff();
  }, true);
}
