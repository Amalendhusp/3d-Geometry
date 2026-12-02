import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { polyNormal } from './composition.js';

// Draw: Pen and Fill artwork on faces.
//
// A face carries its own artwork (comp.art, keyed by face id), in the face's
// flat frame: origin at the middle of its corners, u along its first edge,
// v across it. Because it belongs to the face, Fold, Unfold, Move, Rotate,
// Alternate and the linked previews need nothing extra: the art is drawn as
// an overlay on the face's own mesh (so it moves with every pose) and on the
// face's copy in the preview ghost.
//
// The art shows on both sides of the paper: as drawn on the side you see,
// and mirrored on the other (as through the sheet). A drawing made while
// looking at the inside of a net therefore shows mirrored on the outside,
// as it would on real paper.
//
// Strokes are stored un-turned, at the face's size when they were drawn; a
// turn (r) and the face's later size changes (Edit) are applied on drawing.

const W = SolidsWorkspace.prototype;
export const ART_COLORS = ['#202026', '#e03a3a', '#f08a24', '#f2d024', '#3aa655', '#2f78d6', '#8a4fd0', '#ffffff'];
export const ART_WIDTHS = [0.012, 0.024, 0.045];   // × edge length

// ------------------------------------------------------------- face frames

const frameOf = (verts, normal) => {
  const n = verts.length;
  const O = verts.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(n);
  const ux = verts[1].clone().sub(verts[0]).normalize();
  const nn = normal.clone().normalize();
  const vy = new THREE.Vector3().crossVectors(nn, ux).normalize();
  const uv = verts.map((v) => { const d = v.clone().sub(O); return [d.dot(ux), d.dot(vy)]; });
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [u, v] of uv) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  return { O, ux, vy, nn, uv, u0, u1, v0, v1, w: u1 - u0, h: v1 - v0 };
};

// The face with this id: a panel in the shell, or a face hidden inside a
// joined solid (its piece), in the rest frame of the object.
W.artFace = function (id) {
  const P = this.shell.panelById.get(id);
  if (P) return { id, panel: P, verts: P.verts, frame: frameOf(P.verts, P.normal) };
  const pc = this.comp.pieces.find((x) => `${x.id}:0` === id);
  if (!pc) return null;
  return { id, panel: null, verts: pc.verts, frame: frameOf(pc.verts, polyNormal(pc.verts)) };
};

W.artFaceIds = function () {
  const ids = this.shell.panels.map((p) => p.id);
  for (const pc of this.comp.pieces) { const k = `${pc.id}:0`; if (!this.shell.panelById.has(k)) ids.push(k); }
  return ids;
};

// Faces of the same shape and size as `id` (any starting corner), each with
// the turn that carries its frame onto the other's: where the same drawing goes.
W.artSiblings = function (id) {
  const a = this.artFace(id);
  if (!a) return [];
  const A = a.frame.uv, n = A.length;
  const tol = this.edgeLen * 0.004;
  const out = [];
  for (const k of this.artFaceIds()) {
    if (k === id) continue;
    const b = this.artFace(k);
    if (!b || b.frame.uv.length !== n) continue;
    const B = b.frame.uv;
    for (let s = 0; s < n; s++) {
      const th = Math.atan2(B[s][1], B[s][0]) - Math.atan2(A[0][1], A[0][0]);
      const c = Math.cos(th), sn = Math.sin(th);
      let ok = true;
      for (let i = 0; i < n && ok; i++) {
        const x = A[i][0] * c - A[i][1] * sn, y = A[i][0] * sn + A[i][1] * c;
        const t = B[(i + s) % n];
        if (Math.hypot(x - t[0], y - t[1]) > tol) ok = false;
      }
      if (ok) { out.push({ id: k, theta: th }); break; }
    }
    if (out.length && out[out.length - 1].id === k) continue;
    // A mirror image (the same shape and size, seen from outside the other
    // way round, as the two sides of a symmetric form): reflected, then turned.
    for (let s = 0; s < n; s++) {
      const th = Math.atan2(B[s][1], B[s][0]) - Math.atan2(-A[0][1], A[0][0]);
      const c = Math.cos(th), sn = Math.sin(th);
      let ok = true;
      for (let i = 0; i < n && ok; i++) {
        const x = A[i][0] * c + A[i][1] * sn, y = A[i][0] * sn - A[i][1] * c;
        const t = B[((s - i) % n + n) % n];
        if (Math.hypot(x - t[0], y - t[1]) > tol) ok = false;
      }
      if (ok) { out.push({ id: k, theta: th, flip: true }); break; }
    }
  }
  return out;
};

// ------------------------------------------------------------- the artwork

W.artOf = function (id) { return this.comp.art.get(id) || null; };

W.artEnsure = function (id) {
  let a = this.comp.art.get(id);
  if (!a) {
    const f = this.artFace(id);
    a = { f: null, r: 0, ref: [f.frame.w, f.frame.h], s: [] };
    this.comp.art.set(id, a);
  }
  return a;
};

W.artEmpty = function (a) { return !a || (!a.f && !a.s.length); };

W.artTouch = function (ids) {
  this.comp.artRev++;
  this.artSync(ids);
  this.previewRefresh && this.previewIsOn && this.previewIsOn() && this.previewRefresh();
};

// Scale (the face was edited since) then turn, about the frame's origin.
const toView = (a, fr, u, v) => {
  const sx = a.ref[0] > 1e-9 ? fr.w / a.ref[0] : 1, sy = a.ref[1] > 1e-9 ? fr.h / a.ref[1] : 1;
  const c = Math.cos(a.r || 0), s = Math.sin(a.r || 0);
  const x = u * sx, y = v * sy;
  return [x * c - y * s, x * s + y * c];
};
const fromView = (a, fr, x, y) => {
  const sx = a.ref[0] > 1e-9 ? fr.w / a.ref[0] : 1, sy = a.ref[1] > 1e-9 ? fr.h / a.ref[1] : 1;
  const c = Math.cos(-(a.r || 0)), s = Math.sin(-(a.r || 0));
  return [(x * c - y * s) / sx, (x * s + y * c) / sy];
};
W.artToView = (a, fr, u, v) => toView(a, fr, u, v);
W.artFromView = (a, fr, x, y) => fromView(a, fr, x, y);

// ---------------------------------------------------------------- textures

W.artTextureFor = function (id, a) {
  const f = this.artFace(id);
  if (!f) return null;
  const fr = f.frame;
  if (!this.artTex) this.artTex = new Map();
  const key = `${fr.uv.map((p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`).join(';')}|${a.f || ''}|${a.r || 0}|${a.ref.join(',')}|${a.s.map((st) => `${st.c}${st.w}${st.p.length}${st.p[st.p.length - 1]}`).join('/')}`;
  let t = this.artTex.get(key);
  if (t) { this.artTex.delete(key); this.artTex.set(key, t); return t; }
  const px = 2600;                                   // pixels per metre
  const wpx = Math.min(1024, Math.max(48, Math.ceil(fr.w * px) + 2)), hpx = Math.min(1024, Math.max(48, Math.ceil(fr.h * px) + 2));
  const cv = document.createElement('canvas');
  cv.width = wpx; cv.height = hpx;
  const cx = cv.getContext('2d');
  const sc = wpx / fr.w, sy = hpx / fr.h;
  const X = (u) => (u - fr.u0) * sc, Y = (v) => (fr.v1 - v) * sy;
  cx.save();
  cx.beginPath();
  fr.uv.forEach(([u, v], i) => (i ? cx.lineTo(X(u), Y(v)) : cx.moveTo(X(u), Y(v))));
  cx.closePath();
  cx.clip();
  if (a.f) { cx.fillStyle = a.f; cx.fillRect(0, 0, wpx, hpx); }
  cx.lineCap = 'round'; cx.lineJoin = 'round';
  for (const st of a.s) {
    cx.strokeStyle = st.c; cx.fillStyle = st.c;
    cx.lineWidth = Math.max(1, st.w * sc);
    const pts = [];
    for (let i = 0; i < st.p.length; i += 2) pts.push(toView(a, fr, st.p[i], st.p[i + 1]));
    if (pts.length === 1) { cx.beginPath(); cx.arc(X(pts[0][0]), Y(pts[0][1]), cx.lineWidth / 2, 0, Math.PI * 2); cx.fill(); continue; }
    cx.beginPath();
    pts.forEach(([u, v], i) => (i ? cx.lineTo(X(u), Y(v)) : cx.moveTo(X(u), Y(v))));
    cx.stroke();
  }
  cx.restore();
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  this.artTex.set(key, t);
  if (this.artTex.size > 160) { const k0 = this.artTex.keys().next().value; this.artTex.get(k0).dispose(); this.artTex.delete(k0); }
  return t;
};

// Overlay meshes for a face polygon (given in the coordinates of `pos`),
// textured by the face's own frame: one for each side.
W.artOverlay = function (fr, pos, normal, tex, eps, opacity = 1) {
  const n = pos.length;
  const mk = (sign, side) => {
    const p = [], uv = [], idx = [];
    pos.forEach((v, i) => { p.push(v.x + normal.x * eps * sign, v.y + normal.y * eps * sign, v.z + normal.z * eps * sign); uv.push((fr.uv[i][0] - fr.u0) / fr.w, (fr.uv[i][1] - fr.v0) / fr.h); });
    for (let i = 1; i < n - 1; i++) idx.push(0, i, i + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, side, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.raycast = () => {};
    m.renderOrder = 3;
    m.userData.ui = true;
    m.userData.art = true;   // artwork: part of the model in a PNG export
    return m;
  };
  return [mk(1, THREE.FrontSide), mk(-1, THREE.BackSide)];
};

// Keep the overlay meshes of the shell's faces in step with comp.art (for
// `ids`, or all faces).
W.artSync = function (ids = null) {
  const want = ids ? new Set(ids) : null;
  for (const [P, m] of this.meshes) {
    if (want && !want.has(P.id)) continue;
    if (m.art) { for (const o of m.art) { m.group.remove(o); o.geometry.dispose(); o.material.dispose(); } m.art = null; }
    const a = this.comp.art.get(P.id);
    if (this.artEmpty(a)) continue;
    const f = this.artFace(P.id);
    const tex = f && this.artTextureFor(P.id, a);
    if (!tex) continue;
    const ov = this.artOverlay(f.frame, P.verts, P.normal, tex, this.edgeLen * 0.0016);
    for (const o of ov) m.group.add(o);
    m.art = ov;
  }
};

W.artDisposeMesh = function (m) {
  if (!m.art) return;
  for (const o of m.art) { o.geometry.dispose(); o.material.dispose(); }
  m.art = null;
};

// The ghost's copy of each face with art (the preview's polygons are in the
// same corner order as the face).
W.artDrawGhost = function (group, items) {
  if (!this.comp.art.size) return;
  for (const it of items) {
    it.polys.forEach((w, j) => {
      const id = it.ids && it.ids[j];
      const a = id !== undefined ? this.comp.art.get(id) : null;
      if (this.artEmpty(a)) return;
      const f = this.artFace(id);
      if (!f || f.frame.uv.length !== w.length) return;
      const tex = this.artTextureFor(id, a);
      if (!tex) return;
      const nrm = polyNormal(w);
      for (const o of this.artOverlay(f.frame, w, nrm, tex, this.edgeLen * 0.0016 * (it.scale || 1), 1)) { o.renderOrder = 6; group.add(o); }
    });
  }
};

// ------------------------------------------------------------ the drawing

// Where a pointer's ray meets a face's plane: the point in the face's flat frame.
W.artPoint = function (ptr, P) {
  const m = this.meshes.get(P);
  if (!m || !ptr || !ptr.ray) return null;
  m.group.updateWorldMatrix(true, false);
  const inv = m.group.matrixWorld.clone().invert();
  const o = ptr.ray.origin.clone().applyMatrix4(inv);
  const d = ptr.ray.origin.clone().add(ptr.ray.direction).applyMatrix4(inv).sub(o).normalize();
  const den = d.dot(P.normal);
  if (Math.abs(den) < 1e-6) return null;
  const t = P.verts[0].clone().sub(o).dot(P.normal) / den;
  const q = o.addScaledVector(d, t);
  const fr = frameOf(P.verts, P.normal);
  const r = q.sub(fr.O);
  return { u: r.dot(fr.ux), v: r.dot(fr.vy), frame: fr };
};

// Does the face's polygon contain the point (in its flat frame)?
W.artInside = function (fr, u, v) {
  let c = false;
  const p = fr.uv;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > v) !== (p[j][1] > v) && u < ((p[j][0] - p[i][0]) * (v - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
};

// Add a stroke (points in the face's view frame, as drawn) to `id`, and, when
// `all`, to every face of the same shape and size.
W.artAddStroke = function (id, viewPts, colour, width, all) {
  const apply = (fid, theta, flip = false) => {
    const f = this.artFace(fid);
    if (!f) return;
    const a = this.artEnsure(fid);
    const c = Math.cos(theta), s = Math.sin(theta);
    // stored coordinates of the selected face (un-turned, at its size), carried onto this face
    const p = [];
    for (const [x, y0] of src) { const y = flip ? -y0 : y0; const q = [x * c - y * s, x * s + y * c]; p.push(q[0], q[1]); }
    a.s.push({ c: colour, w: width, p });
  };
  const fr0 = this.artFace(id).frame;
  const a0 = this.artEnsure(id);
  const src = viewPts.map(([x, y]) => fromView(a0, fr0, x, y));
  const touched = [id];
  apply(id, 0);
  if (all) for (const sb of this.artSiblings(id)) { apply(sb.id, sb.theta, sb.flip); touched.push(sb.id); }
  this.artTouch(touched);
  return touched.length;
};

W.artSetFill = function (id, colour, all) {
  const cur = this.artOf(id);
  const clear = cur && cur.f === colour;
  const touched = [];
  const doit = (fid) => { const a = this.artEnsure(fid); a.f = clear ? null : colour; if (this.artEmpty(a)) this.comp.art.delete(fid); touched.push(fid); };
  doit(id);
  if (all) for (const sb of this.artSiblings(id)) doit(sb.id);
  this.artTouch(touched);
  return { cleared: clear, n: touched.length };
};

W.artClearFace = function (id, all) {
  const touched = [];
  const doit = (fid) => { if (this.comp.art.delete(fid)) touched.push(fid); };
  doit(id);
  if (all) for (const sb of this.artSiblings(id)) doit(sb.id);
  if (touched.length) this.artTouch(touched);
  return touched.length;
};

W.artCount = function () { let n = 0; for (const a of this.comp.art.values()) if (!this.artEmpty(a)) n++; return n; };

// A face's artwork for an export: its fill and its pen strokes, as points in
// the face's own (rest) coordinates.
W.artForExport = function (P) {
  const a = this.comp.art.get(P.id);
  if (this.artEmpty(a)) return null;
  const f = this.artFace(P.id);
  if (!f) return null;
  const fr = f.frame;
  const strokes = a.s.map((st) => {
    const pts = [];
    for (let i = 0; i < st.p.length; i += 2) { const [x, y] = toView(a, fr, st.p[i], st.p[i + 1]); pts.push(fr.O.clone().addScaledVector(fr.ux, x).addScaledVector(fr.vy, y)); }
    return { c: st.c, w: st.w, pts };
  });
  return { fill: a.f || null, strokes };
};
