// Edges stay readable over paint. A face filled or drawn on with Draw used
// to cover its own edges, so two neighbouring faces painted the same colour
// showed no line between them. Now, on a painted face:
//  - its edges (hinges, cuts, the selected hinge or edge, issues) are drawn
//    over the paint, a little wider, on a halo that contrasts with the paint
//    (dark on light colours, light on dark ones);
//  - a highlight of the face itself (selected, lit from the preview, an
//    overlap or an issue) shows as a frame inside its edges, over the paint
//    (the paint keeps its colour);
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
  // (a background with less than full opacity: its colour over the paper)
  const c = a.f ? new THREE.Color(PAPER).lerp(new THREE.Color(a.f), a.fo ?? 1) : new THREE.Color(PAPER);   // (linear values)
  const L = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return L > 0.18 ? 'light' : 'dark';
};

// The size of one screen pixel (CSS px) at a point, in `obj`'s local units:
// lines over paint are kept a few pixels wide however far the view is.
W.paintPx = function (obj, local) {
  const cam = this.app && this.app.camera;
  if (!cam || !obj) return 0;
  obj.updateWorldMatrix(true, false);
  const wp = obj.localToWorld(local.clone());
  const s = obj.getWorldScale(new THREE.Vector3()).x || 1;
  const h = Math.max(1, innerHeight);
  const px = cam.isPerspectiveCamera
    ? 2 * cam.getWorldPosition(new THREE.Vector3()).distanceTo(wp) * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / (cam.zoom || 1) / h
    : (cam.top - cam.bottom) / (cam.zoom || 1) / h;
  return px / s;
};

// After the view zooms in or out a good deal, the lines over paint are
// rebuilt for the new size (once it has settled for a moment).
W.paintResizeSoon = function () {
  if (this.paintResizeT) return;
  this.paintResizeT = setTimeout(() => {
    this.paintResizeT = null;
    if (this.meshes && this.meshes.size) {
      const okEdges = this.paintOkEdges();
      for (const [p, m] of this.meshes) if (m.paintRib) this.buildRibbon(p, m, okEdges);
      this.paintTintSync();
    }
    if (this.pvGroup && this.pvItems && this.pvItems.length) this.pvPaintStrips(this.pvItems);
  }, 150);
};
// (watches the scale a mesh was built for; `want(px)` is the width it needs)
const watchSize = (ws, o, obj, at, built, want) => {
  o.onBeforeRender = () => {
    const now = want(ws.paintPx(obj, at));
    if (Math.abs(now - built) > 0.2 * built) ws.paintResizeSoon();
  };
};

W.paintOkEdges = function () {
  const options = this.sel && this.sel.panel && this.state.tool === 'open' && !this.clean && this.hingeOptions ? this.hingeOptions() : [];
  return new Set(options.filter((o) => o.ok).map((o) => o.e));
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
const haloMat = (color, side) => basic(`halo${color}${side}`, () => new THREE.MeshBasicMaterial({ color, side, transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }));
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
  // the line over the paint at least ~1.3 px wide, its halo at least ~1.6 px
  const px = this.paintPx(m.group, p.centroid);
  const base = this.edgeLen * 0.022;
  this.paintW = Math.max(1.35, (1.3 * px) / base);
  let widths;
  try {
    ribbon0.call(this, p, m, okEdges);
    widths = p.edges.map((e) => { const st = this.edgeStyle(p, e, okEdges); return st ? st.w : 0; });
  } finally { this.paintW = null; }
  // the edges over the paint
  if (m.ribbon) { m.ribbon.material = overMat(THREE.FrontSide); m.ribbon.renderOrder = 5; }
  if (m.ribbonBack) { m.ribbonBack.material = overMat(THREE.BackSide); m.ribbonBack.renderOrder = 5; }
  // and a halo under them that stands out from the paint
  // (wide enough to show as a line of its own at phone zoom)
  const wantExtra = (q) => Math.max(this.edgeLen * 0.01, 1.6 * q);
  const extra = wantExtra(px);
  const g = strips(p, (i) => widths[i] + extra);
  const halo = tone === 'light' ? DARK : LIGHT;
  const off = this.edgeLen * 0.003;
  const front = new THREE.Mesh(g, haloMat(halo, THREE.FrontSide));
  front.position.copy(p.normal).multiplyScalar(off);
  const back = new THREE.Mesh(g, haloMat(halo, THREE.BackSide));
  back.position.copy(p.normal).multiplyScalar(-off);
  back.userData.sharedGeo = true;
  for (const o of [front, back]) { o.renderOrder = 4; o.raycast = () => {}; o.userData.ui = true; m.group.add(o); }
  watchSize(this, front, m.group, p.centroid, extra, wantExtra);
  m.paintRib = [front, back];
  return undefined;
};

// A highlighted face that is painted: its highlight as a frame just inside
// its edges, over the paint, so the paint keeps its own colour (a red face
// does not turn orange while it is selected).
const TINT = { selected: ['#f0b44c', 0.95], face: ['#f0b44c', 0.95], overlap: ['#ff2a12', 0.95], issue: ['#ff3df0', 0.95], issueInfo: ['#3fa9ff', 0.9], detach: ['#ff9b3d', 0.9], snap: ['#2fd07a', 0.9], solid: ['#4a8cff', 0.8], moving: ['#ffd27a', 0.7], hover: ['#5aa0ff', 0.75] };
// (the frame reaches past the edge lines and their halo, and stays a few
// pixels wide when the face is small on screen, but never covers the middle)
const frameWidth = (ws, p, px) => {
  let inr = Infinity;
  const n = p.verts.length;
  for (let i = 0; i < n; i++) {
    const a = p.verts[i], b = p.verts[(i + 1) % n];
    const ab = b.clone().sub(a), L = ab.length();
    if (L > 1e-9) inr = Math.min(inr, new THREE.Vector3().crossVectors(ab, p.centroid.clone().sub(a)).length() / L);
  }
  return Math.min(Math.max(ws.edgeLen * 0.09, 7 * px), 0.32 * inr);
};
W.paintTintSync = function () {
  if (!this.meshes) return;
  for (const [p, m] of this.meshes) {
    const tone = this.paintTone(p.id);
    // (the face tapped with Preview on is marked by its own band instead: tapmark.js)
    const t = tone && !this.clean && this.linkFaceId !== p.id ? TINT[this.panelState(p)] : null;
    if (!t) { if (m.paintTint) m.paintTint.visible = false; continue; }
    const want = (q) => frameWidth(this, p, q);
    const w = want(this.paintPx(m.group, p.centroid));
    const o0 = m.paintTint;
    if (!o0 || o0.userData.nv !== p.verts.length || o0.userData.v !== p.verts || Math.abs(w - o0.userData.w) > 0.2 * o0.userData.w) {
      if (o0) { m.group.remove(o0); o0.geometry.dispose(); }
      const o = new THREE.Mesh(strips(p, () => w), tintMat(t[0], t[1]));
      o.position.copy(p.normal).multiplyScalar(this.edgeLen * 0.0024);
      o.renderOrder = 3.5; o.raycast = () => {}; o.userData.ui = true; o.userData.nv = p.verts.length; o.userData.v = p.verts; o.userData.w = w;
      watchSize(this, o, m.group, p.centroid, w, want);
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
W.artSync = function (ids = null, opts = {}) {
  const r = sync0.call(this, ids, opts);
  if (this.meshes && this.meshes.size) {
    const want = ids ? new Set(ids) : null;
    const okEdges = this.paintOkEdges();
    // (while a stroke is drawn, a face whose edges are already drawn over paint keeps them)
    for (const [p, m] of this.meshes) if ((!want || want.has(p.id)) && !(opts.live && m.paintRib)) this.buildRibbon(p, m, okEdges);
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
  this.pvPaintStrips(items);
  return r;
};

W.pvPaintStrips = function (items) {
  const g = this.pvGroup;
  if (!g) return;
  for (const o of g.children.filter((c) => c.userData && c.userData.paintEdges)) { g.remove(o); o.geometry.dispose(); o.material.dispose(); }
  const byTone = { light: { pos: [], idx: [] }, dark: { pos: [], idx: [] } };
  let watch = null;
  for (const it of items) {
    const sc = it.scale || 1;
    // (one screen pixel at this item: the lines stay ~2 px wide on a small preview)
    const all = it.polys.flat();
    if (!all.length) continue;
    const mid = all.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(all.length);
    const want = (q) => Math.max(this.edgeLen * 0.02 * sc, 2 * q);
    const width = want(this.paintPx(g, mid));
    if (!watch) watch = { mid, width, want };
    it.polys.forEach((w, j) => {
      const id = it.ids && it.ids[j];
      const tone = id !== undefined ? this.paintTone(id) : null;
      if (!tone || w.length < 3) return;
      const nrm = polyNormal(w);
      const c = w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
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
    if (watch) watchSize(this, mesh, g, watch.mid, watch.width, watch.want);
    g.add(mesh);
  }
};
