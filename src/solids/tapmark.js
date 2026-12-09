// What you tap is marked where you tapped it, as well as on the Preview.
//
//  - A face: a band just inside that face on the original (dark, orange,
//    dark), clear of its edge lines and over its paint, opaque or
//    see-through fills and drawings; the rest of the face, its artwork and
//    its edges stay as they are. The same face on the Preview is lit (its
//    orange fill, pvlink.js) and gets the same band.
//  - An edge: a bar along it on the original, orange on a dark halo, over
//    the paint, on every copy of it (a seam split open in a flat net is two
//    edges, both marked); on the Preview, the same bars (linkhl.js).
//  - A new selection replaces the old mark; a tap on empty space, hiding
//    the Preview or anything that clears the linked selection clears it.
//  - The band and bars keep a few screen pixels of width whatever the zoom;
//    a face seen at a slant gets wider band sides across the slant.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { polyNormal } from './composition.js';

const W = SolidsWorkspace.prototype;
const ORANGE = '#f28c28';
const DARK = '#15151c';

const mats = new Map();
const mat = (key, make) => { if (!mats.has(key)) mats.set(key, make()); return mats.get(key); };
// over everything drawn on a face (art 6–6.4, paint edges 7), still hidden by what stands in front
const bandMat = (color) => mat(`band${color}`, () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -12, toneMapped: false }));
const barMat = (color) => mat(`bar${color}`, () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false, toneMapped: false }));
// (on the Preview, drawn over its translucent faces like its other marks)
const pvMat = (color) => mat(`pv${color}`, () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 1, depthTest: false, depthWrite: false, toneMapped: false }));

const centre = (w) => w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
// The inward direction across each edge of polygon w (normal n), in its plane.
function inwards(w, n) {
  const m = w.length, c = centre(w);
  const ins = [];
  for (let i = 0; i < m; i++) {
    const a = w[i], b = w[(i + 1) % m];
    const k = new THREE.Vector3().crossVectors(n, b.clone().sub(a)).normalize();
    if (k.dot(c.clone().sub(a)) < 0) k.negate();
    ins.push(k);
  }
  return ins;
}
// The polygon w (normal n) with edge i moved inward by d[i] (mitred corners).
function inset(w, n, d) {
  const m = w.length, ins = inwards(w, n);
  return w.map((v, i) => {
    const h = (i + m - 1) % m, k1 = ins[h], k2 = ins[i], c = k1.dot(k2), den = 1 - c * c;
    if (den < 1e-6) return v.clone().addScaledVector(k2, d[i]);
    // the point that is d[h] in from edge h and d[i] in from edge i
    return v.clone().addScaledVector(k1, (d[h] - c * d[i]) / den).addScaledVector(k2, (d[i] - c * d[h]) / den);
  });
}
// A ring between insets d0 and d1 (one distance per edge) of polygon w.
function ring(w, n, d0, d1) {
  const A = inset(w, n, d0), B = inset(w, n, d1), m = w.length;
  const pos = [], idx = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m, base = pos.length / 3;
    for (const v of [A[i], A[j], B[j], B[i]]) pos.push(v.x, v.y, v.z);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
const inradius = (w) => {
  const c = centre(w);
  let r = Infinity;
  for (let i = 0; i < w.length; i++) {
    const a = w[i], b = w[(i + 1) % w.length], ab = b.clone().sub(a), L = ab.length();
    if (L > 1e-9) r = Math.min(r, new THREE.Vector3().crossVectors(ab, c.clone().sub(a)).length() / L);
  }
  return r;
};
// Widths of the band (gap from the edge, dark, orange, dark) for a face of
// inradius r where one screen pixel is px long across that side.
const bandSizes = (ws, r, px) => {
  const L = ws.edgeLen;
  let gap = Math.max(L * 0.036, 3.2 * px), dk = Math.max(L * 0.011, 1.4 * px), core = Math.max(L * 0.036, 3.4 * px);
  const tot = gap + 2 * dk + core, cap = 0.42 * r;
  if (tot > cap) {
    // (little room, on a small or slanted face: the orange line keeps most of it)
    core = Math.min(core, cap * 0.5);
    const s = (cap - core) / (gap + 2 * dk); gap *= s; dk *= s;
  }
  return { gap, dk, core };
};
// How the face sits in view: the length of one screen pixel across each of
// its sides, inward along the face (a face seen at a slant has the sides
// across the slant foreshortened, so they are given more width to stay a few
// pixels wide), and how squarely the face is seen.
W.tapView = function (obj, w, n) {
  const px = this.paintPx(obj, centre(w));
  const cam = this.app && this.app.camera;
  if (!cam || !px) return { px: w.map(() => px), facing: 1 };
  obj.updateWorldMatrix(true, false);
  const eye = cam.getWorldPosition(new THREE.Vector3());
  const fwd = cam.getWorldDirection(new THREE.Vector3());
  const look = (at) => (cam.isPerspectiveCamera ? obj.localToWorld(at.clone()).sub(eye).normalize() : fwd);
  const ins = inwards(w, n);
  const out = w.map((a, i) => {
    const mid = a.clone().add(w[(i + 1) % w.length]).multiplyScalar(0.5);
    const d = ins[i].clone().transformDirection(obj.matrixWorld).dot(look(mid));
    return px / Math.max(Math.sqrt(Math.max(0, 1 - d * d)), 0.33);
  });
  const facing = Math.abs(n.clone().transformDirection(obj.matrixWorld).dot(look(centre(w))));
  return { px: out, facing };
};
// The band itself: a dark ring with an orange one inside it (sizes per side).
function band(w, n, s, matOf) {
  const g = new THREE.Group();
  const at = (f) => s.map(f);
  const d = new THREE.Mesh(ring(w, n, at((x) => x.gap), at((x) => x.gap + 2 * x.dk + x.core)), matOf(DARK));
  const o = new THREE.Mesh(ring(w, n, at((x) => x.gap + x.dk), at((x) => x.gap + x.dk + x.core)), matOf(ORANGE));
  d.renderOrder = 8; o.renderOrder = 8.1;
  for (const x of [d, o]) { x.raycast = () => {}; x.userData.ui = true; x.userData.tapMark = true; g.add(x); }
  g.userData.ui = true; g.userData.tapMark = true; g.raycast = () => {};
  return g;
}
const drop = (o) => {
  if (!o) return;
  if (o.parent) o.parent.remove(o);
  o.traverse((x) => { if (x.geometry) x.geometry.dispose(); });
};

// ------------------------------------------------------------- the original

// The marks on the original: the face band and the edge bars, rebuilt when
// what is marked, the meshes or the zoom (by a good deal) change.
W.tapMarkSync = function (force = false) {
  const faceId = !this.clean && this.linkFaceId && this.shell.panelById.get(this.linkFaceId) ? this.linkFaceId : null;
  const edges = [];
  if (!this.clean && this.linkModelMarks) for (const [k, c] of this.linkModelMarks) if (c === ORANGE) edges.push(k);
  edges.sort();
  const sig = `${faceId}|${edges.join(',')}|${this.meshVersion || 0}`;
  if (!force && sig === this.tapMarkSig && this.tapMarkObjs && this.tapMarkObjs.every((o) => o.parent)) return;
  this.tapMarkSig = sig;
  for (const o of this.tapMarkObjs || []) drop(o);
  this.tapMarkObjs = [];
  if (!this.meshes) return;
  // (rebuilt once the zoom changes a good deal, or the face turns to or from the view)
  const soon = () => { if (!this.tapMarkT) this.tapMarkT = setTimeout(() => { this.tapMarkT = null; this.tapMarkSync(true); this.pvTapBand?.(); }, 150); };
  const watch = (o, obj, at, built) => {
    o.onBeforeRender = () => {
      const now = this.paintPx(obj, at);
      if (built > 0 && Math.abs(now - built) > 0.25 * built) soon();
    };
  };
  if (faceId) {
    const P = this.shell.panelById.get(faceId);
    const m = this.meshes.get(P);
    if (m) {
      const w = P.verts.map((v) => v.clone());
      const r = inradius(w);
      const view = this.tapView(m.group, w, P.normal);
      const s = view.px.map((px) => bandSizes(this, r, px));
      const off = this.edgeLen * 0.0045;
      for (const sgn of [1, -1]) {
        const g = band(w, P.normal, s, bandMat);
        g.position.copy(P.normal).multiplyScalar(off * sgn);
        g.userData.panel = P.id; g.userData.front = sgn === 1;
        m.group.add(g);
        this.tapMarkObjs.push(g);
      }
      const px0 = this.paintPx(m.group, P.centroid);
      this.tapMarkObjs[0].children[0].onBeforeRender = () => {
        const px = this.paintPx(m.group, P.centroid);
        if (px0 > 0 && Math.abs(px - px0) > 0.25 * px0) return soon();
        if (Math.abs(this.tapView(m.group, w, P.normal).facing - view.facing) > 0.12) soon();
      };
    }
  }
  for (const k of edges) {
    const h = k.lastIndexOf('#');
    const Q = this.shell.panelById.get(k.slice(0, h));
    const m = Q && this.meshes.get(Q);
    if (!m) continue;
    const i = +k.slice(h + 1), n = Q.verts.length;
    const a = Q.verts[i], b = Q.verts[(i + 1) % n];
    const len = a.distanceTo(b);
    if (!(len > 1e-9)) continue;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const px = this.paintPx(m.group, mid);
    const r = Math.max(this.edgeLen * 0.02, 2.4 * px);
    const g = new THREE.Group();
    g.userData.ui = true; g.userData.tapMark = true; g.userData.edge = k; g.raycast = () => {};
    for (const [c, rr, ro] of [[DARK, r * 1.75, 8.2], [ORANGE, r, 8.3]]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), barMat(c));
      bar.scale.set(rr, len, rr);
      bar.position.copy(mid);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      bar.renderOrder = ro; bar.raycast = () => {}; bar.userData.ui = true; bar.userData.tapMark = true;
      g.add(bar);
    }
    m.group.add(g);
    this.tapMarkObjs.push(g);
    watch(g.children[0], m.group, mid, px);
  }
};

const refresh0 = W.refreshStyles;
W.refreshStyles = function () { const r = refresh0.call(this); this.tapMarkSync(); return r; };

// -------------------------------------------------------------- the Preview

// The lit face on the Preview gets the same band as on the original.
W.pvTapBand = function () {
  drop(this.pvTapBandObj);
  this.pvTapBandObj = null;
  const id = this.linkFaceId;
  if (!id || this.clean || !this.pvGroup || !this.pvItems || !this.pvFaceMesh) return;
  const g = new THREE.Group();
  g.userData.ui = true; g.userData.tapMark = true; g.raycast = () => {};
  for (const it of this.pvItems) it.polys.forEach((w, j) => {
    if (!it.ids || it.ids[j] !== id || w.length < 3) return;
    const n = polyNormal(w).normalize();
    const r = inradius(w), view = this.tapView(this.pvGroup, w, n);
    const b = band(w.map((v) => v.clone().addScaledVector(n, (n.y < 0 ? -1 : 1) * this.edgeLen * 0.005)), n, view.px.map((px) => bandSizes(this, r, px)), pvMat);
    // (over the lit face, under the Preview's edge bars)
    b.children[0].renderOrder = 11.5; b.children[1].renderOrder = 11.6;
    const c = centre(w), px0 = this.paintPx(this.pvGroup, c);
    b.children[0].onBeforeRender = () => {
      if (this.pvTapBandT) return;
      const px = this.paintPx(this.pvGroup, c);
      if ((px0 > 0 && Math.abs(px - px0) > 0.25 * px0) || Math.abs(this.tapView(this.pvGroup, w, n).facing - view.facing) > 0.12) this.pvTapBandT = setTimeout(() => { this.pvTapBandT = null; this.pvTapBand(); }, 150);
    };
    g.add(b);
  });
  if (!g.children.length) return;
  this.pvGroup.add(g);
  this.pvTapBandObj = g;
};
const face0 = W.pvDrawFaceLink;
W.pvDrawFaceLink = function () { const r = face0.call(this); this.pvTapBand(); return r; };
