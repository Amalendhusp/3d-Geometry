// Preview: one translucent blue, whatever is on the original.
//
//  - The flat net and the folded form in Preview are drawn in the same
//    translucent blue with light edges. Paint, fills and drawings on the
//    original stay on the original: the preview shows the shape, not the
//    artwork (so it never hides behind an opaque fill either).
//  - What the preview does show stays readable on that blue: its edges, the
//    highlights linked with the model (linkhl.js), the faces just added
//    (pvsteady.js), faces in red where they collide, and the optional face
//    tags (infogeo.js).
//  - Scale (1:1) and dragging are unchanged (preview.js, pvplace.js).

import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

// No artwork on the preview.
W.artDrawGhost = function () {};

// No paint-coloured edge strips on the preview either (there is no paint
// under them); any left from before are removed.
W.pvPaintStrips = function () {
  const g = this.pvGroup;
  if (!g) return;
  for (const o of g.children.filter((c) => c.userData && c.userData.paintEdges)) { g.remove(o); o.geometry.dispose(); o.material.dispose(); }
};
