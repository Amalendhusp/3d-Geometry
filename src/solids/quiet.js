// No tool text over the workspace.
//
// Fold, Delete, Mirror, 2D Shapes and 3D Objects work without text floating
// over the model: what a tool explains or refuses is Info's latest line (the
// full text under Details, and a mark on the Info button when it needs you;
// see App.toast and WorkspaceUI.noteAction). The cues on the geometry stay:
// the hinge in use, the green Delete target, Mirror's image, the slot an
// added piece goes into, red where something is blocked.
//
// The bars that remain hold only buttons: Fold's (a choice of hinges in
// their colours, Reverse, Open seams, ✕) and the one while adding (the
// piece's icon, Attach / Loose, Done). What their text said is still their
// accessible name.

import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

const foldBarSync0 = W.foldBarSync;
W.foldBarSync = function () {
  const r = foldBarSync0.call(this);
  if (typeof document === 'undefined') return r;
  const bar = document.getElementById('foldBar'), text = document.getElementById('foldText');
  if (bar && text && !bar.hidden) {
    const t = text.textContent || 'Fold';
    if (bar.getAttribute('aria-label') !== t) { bar.setAttribute('aria-label', t); bar.title = t; }
  }
  return r;
};
