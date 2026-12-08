// See-through fills. A fill's opacity is how solid the paper is under it:
// a face's background filled at 50% shows the inside of a closed form (and
// its far wall) through the face, tinted by the fill; a region filled at
// 50% is a window of that shape; at 100% a fill is opaque. A stroke's
// opacity stays its ink's alone.
//
//  - The paper of the face (its outside and inside meshes) is cut away
//    where a fill under 100% is uppermost: an alpha map (artPaperMask in
//    art.js) with a sharp cut-off, so the rest of the paper stays solid
//    (it is drawn and hides what is behind it as before).
//  - The fill's colour, at its opacity, is in the face's artwork overlay as
//    before (a region takes the place of what is under it), with the strokes
//    on top.
//  - Edges, hinges, highlight frames and the artwork of a see-through face
//    are drawn after the other faces' (which are behind it or hidden by
//    paper), see-through faces from the back to the front, so lines seen
//    through one keep their places (a far edge never crosses a near stroke)
//    and its own edges stay on top. Tool highlights, previews and labels
//    (drawing order 6 and up) still come after all of it, as before.
//  - Taps are unchanged: a ray stops at the first face it meets, see-through
//    or not, so the front face is the one tapped, painted or selected.
//  - One shader for paper, see-through or not: every paper material carries
//    a mask (plain white unless a fill cuts the paper), so a fill that makes
//    a face see-through, or solid again, changes a texture and never the
//    shader. (A new shader takes long to build on some phones: the picture
//    would stop until it was ready.)

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

// Every paper material: a white mask to begin with (the paper whole).
const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE.needsUpdate = true;
const material0 = W.material;
W.material = function (...args) {
  const m = material0.apply(this, args);
  if (!m.userData.paperMasked) { m.alphaMap = WHITE; m.alphaTest = 0.5; m.userData.paperMasked = true; m.needsUpdate = true; }
  return m;
};

// The paper's material with the face's mask (one per paper material and mask).
const masked = new Map();
const withMask = (mat, tex) => {
  const base = mat.userData.seeBase || mat;
  if (!tex) return base;
  const k = `${base.uuid}|${tex.uuid}`;
  let m = masked.get(k);
  if (!m) {
    m = base.clone();
    m.alphaMap = tex;
    m.alphaTest = 0.5;
    m.userData = { seeBase: base, seeTex: tex, paperMasked: true };
    masked.set(k, m);
  }
  return m;
};
W.paperMaskGone = function (tex) {
  for (const [k, m] of masked) if (m.userData.seeTex === tex) { m.dispose(); masked.delete(k); }
};

// The face's corners in its texture (the same as its artwork's): the mask needs them.
const ensureUV = (geo, fr) => {
  const want = [];
  for (const [u, v] of fr.uv) want.push((u - fr.u0) / fr.w, (v - fr.v0) / fr.h);
  const cur = geo.getAttribute('uv');
  if (cur && cur.array.length === want.length && want.every((x, i) => Math.abs(cur.array[i] - x) < 1e-7)) return;
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(want, 2));
};

// Put each face's mask on its paper (after its materials change).
W.paperApply = function () {
  if (!this.meshes) return;
  for (const [, m] of this.meshes) {
    const tex = m.paperMask || null;
    m.out.material = withMask(m.out.material, tex);
    m.inn.material = withMask(m.inn.material, tex);
  }
};

// Work out each face's mask when its artwork changes.
const sync0 = W.artSync;
W.artSync = function (ids = null, opts = {}) {
  const r = sync0.call(this, ids, opts);
  if (opts.live) return r;   // (a stroke being drawn changes no fill)
  const want = ids ? new Set(ids) : null;
  for (const [p, m] of this.meshes) {
    if (want && !want.has(p.id)) continue;
    const tex = this.artPaperMask ? this.artPaperMask(p.id, this.comp.art.get(p.id)) : null;
    m.paperMask = tex;
    const f = this.artFace(p.id);
    if (f) ensureUV(m.geometry, f.frame);   // (every face: its mask, white or not)
  }
  this.paperApply();
  this.seeOrder();
  return r;
};
const styles0 = W.refreshStyles;
W.refreshStyles = function () { const r = styles0.call(this); this.paperApply(); this.seeOrder(); return r; };
const mats0 = W.refreshMaterials;
W.refreshMaterials = function () { const r = mats0.call(this); this.paperApply(); return r; };

// The parts of a face drawn over its paper, each with its usual drawing order.
const layers = (m) => [
  ...(m.art || []).map((o) => [o, 0]),
  ...(m.paintTint ? [[m.paintTint, 1]] : []),
  ...(m.paintRib || []).map((o) => [o, 2]),
  ...[m.ribbon, m.ribbonBack].filter(Boolean).map((o) => [o, 3]),
];

// See-through faces, from the farthest to the nearest, are drawn after the
// other faces' parts (orders 3 to 5) and before tool highlights, previews
// and labels (6 and up): orders 5.05 to 5.95, each face's parts in their
// usual order.
W.seeOrder = function () {
  if (!this.meshes) return;
  const list = [];
  for (const [p, m] of this.meshes) {
    if (m.paperMask) list.push([p, m]);
    else if (m.seeOrdered) {
      for (const [o] of layers(m)) if (o.userData.ro0 !== undefined) { o.renderOrder = o.userData.ro0; delete o.userData.ro0; }
      m.seeOrdered = false;
    }
  }
  if (!list.length) return;
  const eye = this.app.viewerPosition ? this.app.viewerPosition() : this.app.camera.getWorldPosition(new THREE.Vector3());
  const d = new Map();
  for (const [p, m] of list) { m.group.updateWorldMatrix(true, false); d.set(m, m.group.localToWorld(p.centroid.clone()).distanceToSquared(eye)); }
  list.sort((a, b) => d.get(b[1]) - d.get(a[1]));
  const step = 0.9 / list.length;
  list.forEach(([, m], i) => {
    for (const [o, k] of layers(m)) {
      if (o.userData.ro0 === undefined) o.userData.ro0 = o.renderOrder;
      o.renderOrder = 5.05 + i * step + k * step / 4;
    }
    m.seeOrdered = true;
  });
};

// (every frame: the view or the pose may have changed which face is nearer)
const update0 = W.update;
W.update = function (dt) {
  const r = update0.call(this, dt);
  this.seeOrder();
  return r;
};
