// Edges stay readable over paint. A face filled or drawn on with Draw used
// to cover its own edges, so two neighbouring faces painted the same colour
// showed no line between them. Now, on a painted face:
//  - its edges (hinges, cuts, the selected hinge or edge, issues) are drawn
//    over the paint, a little wider, on a halo that contrasts with the paint
//    (dark on light colours, light on dark ones);
//  - a highlight of the face itself (selected, lit from the preview, an
//    overlap or an issue) shows as a tint over the paint;
//  - on the preview, its edges are drawn over its copy of the paint in a
//    colour that contrasts with it.
// Faces without paint look as before.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { polyNormal } from './composition.js';

const W = SolidsWorkspace.prototype;
const PAPER = '#f6ecd6';
const DARK = '#17181e';
const LIGHT = '#fbfbf7';

// 'light' or 'dark' paint on a face, or null when it has none.
W.paintTone = function (id) {
  const a = this.comp && this.comp.art && this.comp.art.get(id);
  if (!a || (this.artEmpty && this.artEmpty(a))) return null;
  const c = new THREE.Color(a.f || PAPER);   // (linear values)
  const L = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return L > 0.18 ? 'light' : 'dark';
};

// ----------------------------------------------------------- main view

// Wider edges on painted faces (while their ribbon is built).
const style0 = W.edgeStyle;
W.edgeStyle = function (p, e, okEdges) {
  const st = style0.call(this, p, e, okEdges);
  return this.paintW && st ? { ...st, w: st.w * this.paintW } : st;
};

const matCache = new Map();
const basic = (key, make) => { if (!matCache.has(key)) matCache.set(key, make()); return matCache.get(key); };
const overMat = (side) => basic(`core${side}`, () => new THREE.MeshBasicMaterial({ vertexColors: true, side, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }));
const haloMat = (color, side) => basic(`halo${color}${side}`, () => new THREE.MeshBasicMaterial({ color, side, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }));
const tintMat = (color, opacity) => basic(`tint${color}${opacity}`, () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 }));

// Strips along each edge of a face, inward, `width(i)` wide (face frame).
function strips(p, width) {
  const pos = [], idx = [];
  const n = p.verts.length;
  for (let i = 0; i < n; i++) {
    const w = width(i);
    if (!w) continue;
    const a = p.verts[i], b = p.verts[(i + 1) % n];
    const dir = b.clone().sub(a);
    const inward = new THREE.Vector3().crossVectors(p.normal, dir).normalize();
    if (inward.dot(p.centroid.clone().sub(a)) < 0) inward.negate();
    const A2 = a.clone().addScaledVector(inward, w), B2 = b.clone().addScaledVector(inward, w);
    const base = pos.length / 3;
    for (const v of [a, b, B2, A2]) pos.push(v.x, v.y, v.z);
    const cross = new THREE.Vector3().crossVectors(dir, inward).dot(p.normal);
    if (cross > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const dropPaint = (m) => {
  if (!m.paintRib) return;
  for (const o of m.paintRib) { m.group.remove(o); if (!o.userData.sharedGeo) o.geometry.dispose(); }
  m.paintRib = null;
};

const ribbon0 = W.buildRibbon;
W.buildRibbon = function (p, m, okEdges) {
  dropPaint(m);
  const tone = this.paintTone(p.id);
  if (!tone) return ribbon0.call(this, p, m, okEdges);
  this.paintW = 1.35;
  let widths;
  try {
    ribbon0.call(this, p, m, okEdges);
    widths = p.edges.map((e) => { const st = this.edgeStyle(p, e, okEdges); return st ? st.w : 0; });
  } finally { this.paintW = null; }
  // the edges over the paint
  if (m.ribbon) { m.ribbon.material = overMat(THREE.FrontSide); m.ribbon.renderOrder = 5; }
  if (m.ribbonBack) { m.ribbonBack.material = overMat(THREE.BackSide); m.ribbonBack.renderOrder = 5; }
  // and a halo under them that stands out from the paint
  const extra = this.edgeLen * 0.008;
  const g = strips(p, (i) => widths[i] + extra);
  const halo = tone === 'light' ? DARK : LIGHT;
  const off = this.edgeLen * 0.003;
  const front = new THREE.Mesh(g, haloMat(halo, THREE.FrontSide));
  front.position.copy(p.normal).multiplyScalar(off);
  const back = new THREE.Mesh(g, haloMat(halo, THREE.BackSide));
  back.position.copy(p.normal).multiplyScalar(-off);
  back.userData.sharedGeo = true;
  for (const o of [front, back]) { o.renderOrder = 4; o.raycast = () => {}; o.userData.ui = true; m.group.add(o); }
  m.paintRib = [front, back];
  return undefined;
};

// A highlighted face that is painted: its highlight as a tint over the paint.
const TINT = { selected: ['#f0b44c', 0.42], face: ['#f0b44c', 0.5], overlap: ['#ff2a12', 0.5], issue: ['#ff3df0', 0.5], issueInfo: ['#3fa9ff', 0.42], detach: ['#ff9b3d', 0.42], snap: ['#2fd07a', 0.45], solid: ['#4a8cff', 0.3], moving: ['#ffd27a', 0.22], hover: ['#5aa0ff', 0.25] };
W.paintTintSync = function () {
  if (!this.meshes) return;
  for (const [p, m] of this.meshes) {
    const tone = this.paintTone(p.id);
    const t = tone && !this.clean ? TINT[this.panelState(p)] : null;
    if (!t) { if (m.paintTint) m.paintTint.visible = false; continue; }
    if (!m.paintTint || m.paintTint.userData.nv !== p.verts.length || m.paintTint.userData.v !== p.verts) {
      if (m.paintTint) { m.group.remove(m.paintTint); m.paintTint.geometry.dispose(); }
      const pos = [], idx = [];
      const lift = this.edgeLen * 0.0024;
      for (const v of p.verts) pos.push(v.x + p.normal.x * lift, v.y + p.normal.y * lift, v.z + p.normal.z * lift);
      for (let i = 1; i < p.verts.length - 1; i++) idx.push(0, i, i + 1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const o = new THREE.Mesh(g, tintMat(t[0], t[1]));
      o.renderOrder = 3.5; o.raycast = () => {}; o.userData.ui = true; o.userData.nv = p.verts.length; o.userData.v = p.verts;
      m.group.add(o);
      m.paintTint = o;
    }
    m.paintTint.material = tintMat(t[0], t[1]);
    m.paintTint.visible = true;
  }
};

const refresh0 = W.refreshStyles;
W.refreshStyles = function () { const r = refresh0.call(this); this.paintTintSync(); return r; };
const mats0 = W.refreshMaterials;
W.refreshMaterials = function () { const r = mats0.call(this); this.paintTintSync(); return r; };

// Painting a face changes its look: rebuild its edges and tint.
const sync0 = W.artSync;
W.artSync = function (ids = null) {
  const r = sync0.call(this, ids);
  if (this.meshes && this.meshes.size) {
    const want = ids ? new Set(ids) : null;
    const options = this.sel && this.sel.panel && this.state.tool === 'open' && !this.clean && this.hingeOptions ? this.hingeOptions() : [];
    const okEdges = new Set(options.filter((o) => o.ok).map((o) => o.e));
    for (const [p, m] of this.meshes) if (!want || want.has(p.id)) this.buildRibbon(p, m, okEdges);
    this.paintTintSync();
  }
  return r;
};

// ------------------------------------------------------------- preview

// On the preview, a painted face's edges are drawn over its paint in a
// colour that contrasts with it (and its paint hides what is behind it).
const build0 = W.previewBuild;
W.previewBuild = function (items) {
  const r = build0.call(this, items);
  const g = this.pvGroup;
  if (!g || !items || !items.length || !this.comp.art || !this.comp.art.size) return r;
  g.traverse((o) => { if (o.userData && o.userData.art && o.material) o.material.depthWrite = true; });
  const byTone = { light: { pos: [], idx: [] }, dark: { pos: [], idx: [] } };
  for (const it of items) {
    const sc = it.scale || 1;
    it.polys.forEach((w, j) => {
      const id = it.ids && it.ids[j];
      const tone = id !== undefined ? this.paintTone(id) : null;
      if (!tone || w.length < 3) return;
      const nrm = polyNormal(w);
      const c = w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
      const width = this.edgeLen * 0.02 * sc;
      const lift = this.edgeLen * 0.0045 * sc;
      const B = byTone[tone];
      for (const sgn of [1, -1]) {
        for (let i = 0; i < w.length; i++) {
          const a = w[i], b = w[(i + 1) % w.length];
          const dir = b.clone().sub(a);
          const inward = new THREE.Vector3().crossVectors(nrm, dir).normalize();
          if (inward.dot(c.clone().sub(a)) < 0) inward.negate();
          const up = nrm.clone().multiplyScalar(lift * sgn);
          const A1 = a.clone().add(up), B1 = b.clone().add(up), B2 = B1.clone().addScaledVector(inward, width), A2 = A1.clone().addScaledVector(inward, width);
          const base = B.pos.length / 3;
          for (const v of [A1, B1, B2, A2]) B.pos.push(v.x, v.y, v.z);
          B.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    });
  }
  for (const [tone, B] of Object.entries(byTone)) {
    if (!B.idx.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
    geo.setIndex(B.idx);
    // (pulled toward the eye more than the paint is, so no view angle hides them)
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: tone === 'light' ? DARK : LIGHT, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -8 }));
    mesh.renderOrder = 7; mesh.raycast = () => {}; mesh.userData.ui = true; mesh.userData.paintEdges = true;
    g.add(mesh);
  }
  return r;
};
