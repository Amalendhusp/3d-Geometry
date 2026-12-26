import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { polyNormal } from './composition.js';
import { texImage, texState, texOnChange } from './texstore.js';

// Draw: Brush, Pen and Fill artwork on faces.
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
// A face's artwork, from the bottom up:
//   f, fo   the face's background colour and its opacity (Fill on the
//           background: "the face beneath the artwork");
//   t       a painting brought back from a painting app (Apply Artwork):
//           { id, T, b, d }, the image kept by id (texstore.js), T the map
//           from the image (0..1 across, 0..1 down) to the face's frame, b
//           the part of the image the face covers, d its pixels per metre.
//           A background Fill takes its place;
//   g       enclosed regions filled by Fill, each a mask in the face's own
//           frame with its colour and opacity (drawn under every stroke, so
//           the outline that closes a region stays visible). A region takes
//           the place of what is under it (the background, an earlier fill);
//   s       strokes, in the order drawn: Brush (k: 'brush', smooth and
//           tapered at both ends, its width the widest point) or Pen (no k,
//           an even width: drawings made before Brush look as they did).
// Each stroke and fill keeps the opacity it was made with (o; 1 if absent).
// A fill's opacity is how solid the paper is there: below 100% the paper is
// cut away under it (artPaperMask) and the fill's colour is all there is, so
// you see through the face (into a closed form, at its far wall) as through
// tinted glass; at 100% it is opaque. A stroke's opacity is its ink's alone.
//
// Strokes and regions are stored un-turned, at the face's size when they
// were made; a turn (r) and the face's later size changes (Edit) are applied
// on drawing.

const W = SolidsWorkspace.prototype;
export const ART_COLORS = ['#202026', '#8a8f99', '#ffffff', '#8a5a36', '#e03a3a', '#f08a24', '#f2d024', '#3aa655', '#2f78d6', '#8a4fd0'];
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

W.artEmpty = function (a) { return !a || (!a.f && !a.t && !a.s.length && !(a.g && a.g.length)); };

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

// ------------------------------------------------------------ the marks

// 2D affine maps as canvas matrices [a, b, c, d, e, f]: (x, y) -> (a x + c y + e, b x + d y + f).
const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
// stored -> view (the face's turn and size now), as a matrix
const viewMat = (a, fr) => { const p = toView(a, fr, 1, 0), q = toView(a, fr, 0, 1); return [p[0], p[1], q[0], q[1], 0, 0]; };

// A Brush stroke: smooth (corner-cutting) and tapered at both ends. Points
// and width in one unit (texture pixels, or metres); returns the circles
// along it ([x, y, r]) whose union, with the quads between neighbours, is
// the mark. `fat` keeps the full width all along (where Fill looks for
// outlines, so strokes that meet at their thin ends still close).
const FMIN = 0.12;   // the width at the very tips (× the widest)
// `open`: ends that run on onto the next face of one stroke drawn across
// faces (1: the start, 2: the end, 3: both) keep their full width there, so
// the stroke does not pinch at the seam.
export function brushSamples(pts, w, fat = false, open = 0) {
  if (!pts.length) return [];
  let a = pts;
  for (let it = 0; it < 2 && a.length > 2; it++) {
    const b = [a[0]];
    for (let i = 0; i < a.length - 1; i++) {
      const p = a[i], q = a[i + 1];
      b.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    b.push(a[a.length - 1]);
    a = b;
  }
  let L = 0;
  for (let i = 1; i < a.length; i++) L += Math.hypot(a[i][0] - a[i - 1][0], a[i][1] - a[i - 1][1]);
  // a dot (a tap, or a mark shorter than a third of the width): a round mark
  if (a.length === 1 || (L < w * 0.3 && !open)) {
    const c = a.reduce((m, p) => [m[0] + p[0] / a.length, m[1] + p[1] / a.length], [0, 0]);
    return [[c[0], c[1], fat ? w / 2 : w * 0.4]];
  }
  const step = Math.max(w * 0.1, 1e-9);
  const t0 = !(open & 1), t1 = !(open & 2);
  const Lt = Math.min(2.5 * w, t0 && t1 ? L / 2 : L);   // the length over which each end tapers
  const fromEnd = (s) => Math.min(t0 ? s : Infinity, t1 ? L - s : Infinity);
  const rad = (s) => (fat ? w / 2 : (w / 2) * Math.max(FMIN, Math.sin((Math.PI / 2) * Math.min(1, fromEnd(s) / Lt))));
  const out = [[a[0][0], a[0][1], rad(0)]];
  let s = 0;
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1], q = a[i];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, rad(s + d * t)]);
    }
    s += d;
  }
  return out;
}

// The mark as one path (filled once, so a stroke with less than full
// opacity has no darker overlaps): circles, and the quads between them, all
// turning the same way.
const brushPath = (cx, smp) => {
  cx.beginPath();
  for (const [x, y, r] of smp) { cx.moveTo(x + r, y); cx.arc(x, y, r, 0, Math.PI * 2); }
  for (let i = 1; i < smp.length; i++) {
    const [x1, y1, r1] = smp[i - 1], [x2, y2, r2] = smp[i];
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
    if (L < 1e-12) continue;
    const nx = -dy / L, ny = dx / L;
    cx.moveTo(x1 - nx * r1, y1 - ny * r1);
    cx.lineTo(x2 - nx * r2, y2 - ny * r2);
    cx.lineTo(x2 + nx * r2, y2 + ny * r2);
    cx.lineTo(x1 + nx * r1, y1 + ny * r1);
    cx.closePath();
  }
};

// A region's mask (run lengths, alternating, starting with "out") as a
// canvas in its colour, or in white (the paper's mask). The canvases are
// kept in one cache by content, within a fixed budget, the least recently
// used freed first. (They were kept per record: Undo, Redo and Open bring
// records back as new objects while the replay recorder holds the old
// ones, so every Undo after a fill kept another canvas for the rest of the
// visit, and a phone limits the memory all canvases may hold together.)
const MASK_BUDGET = 32 * 1048576;
const maskCache = new Map();
const maskIds = new WeakMap();
let maskBytes = 0;
const maskId = (g) => {
  let k = maskIds.get(g);
  if (k) return k;
  const d = g.m.d;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619); }
  k = `${g.m.w}x${g.m.h}:${d.length}:${(h >>> 0).toString(36)}`;
  maskIds.set(g, k);
  return k;
};
export const maskCacheBytes = () => maskBytes;
const maskCanvas = (g, white = false) => {
  const key = `${white ? 'white' : g.c}|${maskId(g)}`;
  let cv = maskCache.get(key);
  if (cv) { maskCache.delete(key); maskCache.set(key, cv); return cv; }
  const { w, h, d } = g.m;
  cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d');
  const img = cx.createImageData(w, h);
  const hex = white ? 'ffffff' : new THREE.Color(g.c).getHexString();   // (sRGB, as written)
  const css = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  let at = 0, on = false;
  for (const run of d) {
    if (on) for (let k = at; k < at + run; k++) { const o = k * 4; img.data[o] = css[0]; img.data[o + 1] = css[1]; img.data[o + 2] = css[2]; img.data[o + 3] = 255; }
    at += run; on = !on;
  }
  cx.putImageData(img, 0, 0);
  maskCache.set(key, cv);
  maskBytes += w * h * 4;
  // (each use draws the canvas at once, so one let go is no longer needed)
  for (const [k, c] of maskCache) {
    if (maskBytes <= MASK_BUDGET) break;
    if (c === cv) continue;
    maskCache.delete(k);
    maskBytes -= c.width * c.height * 4;
    c.width = 0; c.height = 0;
  }
  return cv;
};

// Paint a face's artwork with the view -> canvas map VP (a matrix, no
// shear). `walls`: only the strokes, opaque (Fill's search for outlines);
// `fat`: strokes at full width all along.
W.artPaint = function (cx, a, fr, VP, opts = {}) {
  const { walls = false, fat = false } = opts;
  const k = Math.abs(VP[0]);
  const X = (u) => VP[0] * u + VP[4], Y = (v) => VP[3] * v + VP[5];
  if (!walls) {
    if (a.f) { cx.save(); cx.globalAlpha = a.fo ?? 1; cx.fillStyle = a.f; cx.fillRect(0, 0, cx.canvas.width, cx.canvas.height); cx.restore(); }
    if (a.t) paintPainting(cx, a, fr, VP, opts.paintings);
    if (a.g && a.g.length) {
      const VL = mul(VP, viewMat(a, fr));
      for (const g of a.g) {
        cx.save();
        cx.imageSmoothingEnabled = true;
        cx.setTransform(...mul(VL, g.T));
        // the region takes the place of what is under it: its opacity is how
        // much of the face shows through it, not a mix with the colour beneath
        cx.globalCompositeOperation = 'destination-out';
        cx.drawImage(maskCanvas(g), 0, 0);
        cx.globalCompositeOperation = 'source-over';
        cx.globalAlpha = g.o ?? 1;
        cx.drawImage(maskCanvas(g), 0, 0);
        cx.restore();
      }
    }
  }
  cx.lineCap = 'round'; cx.lineJoin = 'round';
  for (const st of a.s) {
    cx.save();
    const col = walls ? '#000' : st.c;
    cx.strokeStyle = col; cx.fillStyle = col;
    cx.globalAlpha = walls ? 1 : (st.o ?? 1);
    const pts = [];
    for (let i = 0; i < st.p.length; i += 2) { const q = toView(a, fr, st.p[i], st.p[i + 1]); pts.push([X(q[0]), Y(q[1])]); }
    if (st.k === 'brush') {
      brushPath(cx, brushSamples(pts, Math.max(1, st.w * k), fat, st.e || 0));
      cx.fill();
    } else {
      cx.lineWidth = Math.max(1, st.w * k);
      if (pts.length === 1) { cx.beginPath(); cx.arc(pts[0][0], pts[0][1], cx.lineWidth / 2, 0, Math.PI * 2); cx.fill(); }
      else { cx.beginPath(); pts.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y))); cx.stroke(); }
    }
    cx.restore();
  }
};

// The painting (a.t) on the face: only the part of the image the face covers
// is drawn, through the map image -> face frame -> canvas. Nothing while the
// image is still loading (the face is drawn again once it is ready).
const paintMat = (a, fr, im) => mul(viewMat(a, fr), mul(a.t.T, [1 / im.w, 0, 0, 1 / im.h, 0, 0]));
const paintCrop = (a, im) => {
  const b = a.t.b || [0, 0, 1, 1];
  const x0 = Math.max(0, Math.floor(b[0] * im.w) - 2), y0 = Math.max(0, Math.floor(b[1] * im.h) - 2);
  const x1 = Math.min(im.w, Math.ceil(b[2] * im.w) + 2), y1 = Math.min(im.h, Math.ceil(b[3] * im.h) + 2);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
};
function paintPainting(cx, a, fr, VP, given = null) {
  // (`given`: id -> { img, w, h }, paintings decoded finer for an export)
  const im = (given && given.get(a.t.id)) || texImage(a.t.id);
  if (!im) return;
  const c = paintCrop(a, im);
  if (!c) return;
  cx.save();
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.setTransform(...mul(VP, paintMat(a, fr, im)));
  cx.drawImage(im.img, c[0], c[1], c[2], c[3], c[0], c[1], c[2], c[3]);
  cx.restore();
}
const paintKey = (a) => (a.t ? `${a.t.id}${texState(a.t.id)}:${a.t.T.join(',')}` : '');

const artKey = (fr, a) => `${fr.uv.map((p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`).join(';')}|${a.f || ''}${a.fo ?? ''}|${a.r || 0}|${a.ref.join(',')}|${a.s.map((st) => `${st.k || ''}${st.e || ''}${st.o ?? ''}${st.c}${st.w}${st.p.length}:${st.p[st.p.length - 2]},${st.p[st.p.length - 1]}`).join('/')}|${(a.g || []).map((g) => `${g.c}${g.o ?? ''}${g.m.d.length}:${g.T.join(',')}`).join('/')}|${paintKey(a)}`;

// A face's texture size (pixels) and the view -> canvas map, the same for its
// artwork and for its paper's mask (so the two line up).
const texSize = (fr, a = null) => {
  // pixels per metre (a painted face: as fine as its painting, within reason)
  const px = a && a.t && Number.isFinite(a.t.d) ? Math.max(2600, Math.min(8000, a.t.d)) : 2600;
  const wpx = Math.min(1024, Math.max(48, Math.ceil(fr.w * px - 1e-6) + 2)), hpx = Math.min(1024, Math.max(48, Math.ceil(fr.h * px - 1e-6) + 2));
  const sc = wpx / fr.w, sy = hpx / fr.h;
  return { wpx, hpx, VP: [sc, 0, 0, -sy, -fr.u0 * sc, fr.v1 * sy] };
};

// Whether any fill on the face lets you see through it (less than 100%).
W.artSeeThrough = function (a) {
  return !!a && ((!!a.f && (a.fo ?? 1) < 1) || (a.g || []).some((g) => (g.o ?? 1) < 1));
};

// The face's paper as a mask (an alpha map, read in its green): white where
// the paper is, black where it is cut away because the fill on top there is
// less than 100% (the background's, or a region's, whichever is uppermost).
// null when the whole face is paper.
const maskKey = (fr, a) => `${fr.uv.map((p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`).join(';')}|${a.f && (a.fo ?? 1) < 1 ? 'cut' : ''}|${a.r || 0}|${a.ref.join(',')}|${(a.g || []).map((g) => `${(g.o ?? 1) < 1 ? 0 : 1}${g.m.d.length}:${g.m.d.slice(0, 6).join(',')}:${g.T.join(',')}`).join('/')}`;
W.artPaperMask = function (id, a) {
  if (!this.artSeeThrough(a)) return null;
  const f = this.artFace(id);
  if (!f) return null;
  const fr = f.frame;
  if (!this.artMasks) this.artMasks = new Map();
  const key = maskKey(fr, a);
  let t = this.artMasks.get(key);
  if (t) { this.artMasks.delete(key); this.artMasks.set(key, t); return t; }
  const { wpx, hpx, VP } = texSize(fr);
  const cv = document.createElement('canvas');
  cv.width = wpx; cv.height = hpx;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff';
  cx.fillRect(0, 0, wpx, hpx);
  if (a.f && (a.fo ?? 1) < 1) cx.clearRect(0, 0, wpx, hpx);
  if (a.g && a.g.length) {
    const VL = mul(VP, viewMat(a, fr));
    for (const g of a.g) {
      cx.save();
      cx.imageSmoothingEnabled = true;
      cx.setTransform(...mul(VL, g.T));
      cx.globalCompositeOperation = (g.o ?? 1) < 1 ? 'destination-out' : 'source-over';
      cx.drawImage(maskCanvas(g, true), 0, 0);
      cx.restore();
    }
  }
  // (cut away = black, not merely empty)
  cx.globalCompositeOperation = 'destination-over';
  cx.fillStyle = '#000';
  cx.fillRect(0, 0, wpx, hpx);
  t = new THREE.CanvasTexture(cv);
  this.artMasks.set(key, t);
  this.artTrim(this.artMasks, MASK_MAX, (t0) => this.paperMaskGone?.(t0));
  return t;
};

// Texture caches: at most `max` kept, the least recently used going first, but
// never one that is on screen (a face's artwork or paper mask, here or on the
// preview). A texture that goes takes its canvas's memory with it at once
// (phones limit the memory all canvases may hold together).
const freeTex = (t) => { t.dispose(); const c = t.image; if (c && c.getContext) { c.width = 0; c.height = 0; } };
W.artTexInUse = function () {
  const used = new Set();
  for (const m of this.meshes.values()) {
    if (m.art) for (const o of m.art) if (o.material.map) used.add(o.material.map);
    if (m.paperMask) used.add(m.paperMask);
  }
  if (this.pvGroup) this.pvGroup.traverse((o) => { if (o.userData.art && o.material && o.material.map) used.add(o.material.map); });
  if (this.artLive) used.add(this.artLive.tex);
  return used;
};
W.artTrim = function (cache, max, gone = null) {
  if (cache.size <= max) return;
  const used = this.artTexInUse();
  for (const [k, t] of cache) {
    if (cache.size <= max) break;
    if (used.has(t)) continue;
    cache.delete(k);
    if (gone) gone(t);
    freeTex(t);
  }
};
const TEX_MAX = 48, MASK_MAX = 24;

// After the graphics context was lost and is back: every texture is made
// again from the drawings (none is kept from before).
W.artGpuReset = function () {
  for (const t of (this.artTex || new Map()).values()) t.dispose();
  for (const t of (this.artMasks || new Map()).values()) { this.paperMaskGone?.(t); t.dispose(); }
  this.artTex = new Map();
  this.artMasks = new Map();
  if (this.artLive) { this.artLive.tex.dispose(); this.artLive = null; }
  for (const m of this.meshes.values()) m.paperMask = null;
  this.artSync();
  this.refreshStyles?.();
  if (this.previewIsOn?.() && this.previewRefresh) { this.pvSig = ''; this.previewRefresh(); }
};

// The face's artwork as a texture. `live` (a stroke being drawn): one canvas
// and texture are reused for every step of the stroke, instead of a new one
// each time.
W.artTextureFor = function (id, a, opts = {}) {
  const f = this.artFace(id);
  if (!f) return null;
  const fr = f.frame;
  if (!this.artTex) this.artTex = new Map();
  const key = opts.live ? null : artKey(fr, a);
  let t = key && this.artTex.get(key);
  if (t) { this.artTex.delete(key); this.artTex.set(key, t); return t; }
  const { wpx, hpx, VP } = texSize(fr, a);
  if (a.t && !this.artTexHook) this.artTexHook = texOnChange((tid) => this.artPaintingReady(tid));
  let cv, live = null;
  if (opts.live) {
    live = this.artLive && this.artLive.id === id && this.artLive.cv.width === wpx && this.artLive.cv.height === hpx ? this.artLive : null;
    if (!live) {
      if (this.artLive) this.artLive.tex.dispose();
      const c = document.createElement('canvas'); c.width = wpx; c.height = hpx;
      const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4;
      live = this.artLive = { id, cv: c, tex: tx };
    }
    cv = live.cv;
  } else {
    cv = document.createElement('canvas');
    cv.width = wpx; cv.height = hpx;
  }
  const cx = cv.getContext('2d');
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.clearRect(0, 0, wpx, hpx);
  const sc = VP[0], sy = -VP[3];
  cx.save();
  cx.beginPath();
  fr.uv.forEach(([u, v], i) => (i ? cx.lineTo((u - fr.u0) * sc, (fr.v1 - v) * sy) : cx.moveTo((u - fr.u0) * sc, (fr.v1 - v) * sy)));
  cx.closePath();
  cx.clip();
  this.artPaint(cx, a, fr, VP);
  cx.restore();
  if (live) { live.tex.needsUpdate = true; return live.tex; }
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  this.artTex.set(key, t);
  this.artTrim(this.artTex, TEX_MAX);
  return t;
};

// A face's artwork painted onto a canvas of its own, for a frame recorded
// earlier (the timelapse replays faces that may no longer exist).
W.artCanvasOf = function (a, fr) {
  const { wpx, hpx, VP } = texSize(fr, a);
  const cv = document.createElement('canvas');
  cv.width = wpx; cv.height = hpx;
  const cx = cv.getContext('2d');
  const sc = VP[0], sy = -VP[3];
  cx.save();
  cx.beginPath();
  fr.uv.forEach(([u, v], i) => (i ? cx.lineTo((u - fr.u0) * sc, (fr.v1 - v) * sy) : cx.moveTo((u - fr.u0) * sc, (fr.v1 - v) * sy)));
  cx.closePath();
  cx.clip();
  this.artPaint(cx, a, fr, VP);
  cx.restore();
  return cv;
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
// `ids`, or all faces). `live`: a stroke being drawn (its texture is
// redrawn in place; the overlay stays).
W.artSync = function (ids = null, opts = {}) {
  const want = ids ? new Set(ids) : null;
  for (const [P, m] of this.meshes) {
    if (want && !want.has(P.id)) continue;
    const a = this.comp.art.get(P.id);
    if (opts.live && m.art && !this.artEmpty(a) && this.artLive && this.artLive.id === P.id && m.art[0].material.map === this.artLive.tex) {
      const tex = this.artTextureFor(P.id, a, { live: true });
      if (tex === this.artLive.tex) continue;
    }
    if (m.art) { for (const o of m.art) { m.group.remove(o); o.geometry.dispose(); o.material.dispose(); } m.art = null; }
    if (this.artEmpty(a)) continue;
    const f = this.artFace(P.id);
    const tex = f && this.artTextureFor(P.id, a, { live: !!opts.live });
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
// `all`, to every face of the same shape and size. `extra`: the kind of mark
// (k: 'brush') and its opacity (o), kept with it.
W.artAddStroke = function (id, viewPts, colour, width, all, extra = {}) {
  const more = {};
  if (extra.k) more.k = extra.k;
  if (extra.o != null && extra.o < 1) more.o = extra.o;
  if (extra.e) more.e = extra.e;
  const apply = (fid, theta, flip = false) => {
    const f = this.artFace(fid);
    if (!f) return;
    const a = this.artEnsure(fid);
    const c = Math.cos(theta), s = Math.sin(theta);
    // stored coordinates of the selected face (un-turned, at its size), carried onto this face
    const p = [];
    for (const [x, y0] of src) { const y = flip ? -y0 : y0; const q = [x * c - y * s, x * s + y * c]; p.push(q[0], q[1]); }
    a.s.push({ c: colour, w: width, p, ...more });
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

// Fill on the face's background: the face beneath its artwork takes this
// colour and opacity (what was there before is replaced; strokes and filled
// regions stay on top).
W.artSetBackground = function (id, colour, o = 1, all = false) {
  const touched = [];
  const doit = (fid) => { const a = this.artEnsure(fid); a.f = colour; if (o < 1) a.fo = o; else delete a.fo; delete a.t; touched.push(fid); };
  doit(id);
  if (all) for (const sb of this.artSiblings(id)) doit(sb.id);
  this.artTouch(touched);
  return touched.length;
};

// (kept for older callers: a background fill, or clearing it with the same colour)
W.artSetFill = function (id, colour, all) {
  const cur = this.artOf(id);
  const clear = cur && cur.f === colour;
  const touched = [];
  const doit = (fid) => { const a = this.artEnsure(fid); a.f = clear ? null : colour; delete a.fo; if (!clear) delete a.t; if (this.artEmpty(a)) this.comp.art.delete(fid); touched.push(fid); };
  doit(id);
  if (all) for (const sb of this.artSiblings(id)) doit(sb.id);
  this.artTouch(touched);
  return { cleared: clear, n: touched.length };
};

// ------------------------------------------------------------------ Fill

const FILL_RES = 360;   // mask pixels along the face's longer side

// What Fill reaches from a point of a face (its view frame): an area closed
// off by strokes ({ kind: 'region', m, T, px }), or the face's background
// ({ kind: 'background' }: no stroke closes the point in, so it is joined to
// the face's edge, as inside an outline left open).
//
// The strokes are laid down at full width all along (so two strokes that
// meet at their thin, tapered ends still close an outline, as does a gap of
// about a pixel), the area is flooded from the point, and an area that
// reaches the face's edge is the background. A closed area then takes back
// the margin that full width took from it, up to the strokes as drawn (and
// a pixel under them), so it fills right up to the outline.
W.artRegionAt = function (id, u, v) {
  const f = this.artFace(id);
  if (!f) return { kind: 'none' };
  const fr = f.frame;
  const a = this.comp.art.get(id);
  if (!a || !a.s.length) return { kind: 'background' };
  const sc = FILL_RES / Math.max(fr.w, fr.h);
  const Wd = Math.ceil(fr.w * sc) + 3, Ht = Math.ceil(fr.h * sc) + 3;
  const VP = [sc, 0, 0, -sc, -fr.u0 * sc + 1, fr.v1 * sc + 1];
  if (!this.artScratch) { const c = document.createElement('canvas'); this.artScratch = { cv: c, cx: c.getContext('2d', { willReadFrequently: true }) }; }
  const { cv, cx } = this.artScratch;
  if (cv.width !== Wd || cv.height !== Ht) { cv.width = Wd; cv.height = Ht; } else { cx.setTransform(1, 0, 0, 1, 0, 0); cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = 1; cx.clearRect(0, 0, Wd, Ht); }
  const grab = (thr) => { const d = cx.getImageData(0, 0, Wd, Ht).data; const m = new Uint8Array(Wd * Ht); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > thr ? 1 : 0; cx.clearRect(0, 0, Wd, Ht); return m; };
  // the face
  cx.fillStyle = '#fff'; cx.beginPath();
  fr.uv.forEach(([x, y], i) => (i ? cx.lineTo(VP[0] * x + VP[4], VP[3] * y + VP[5]) : cx.moveTo(VP[0] * x + VP[4], VP[3] * y + VP[5])));
  cx.closePath(); cx.fill();
  const inside = grab(127);
  // the strokes as drawn, and at full width
  this.artPaint(cx, a, fr, VP, { walls: true });
  const real = grab(90);
  this.artPaint(cx, a, fr, VP, { walls: true, fat: true });
  const fat0 = grab(30);
  const N = Wd * Ht;
  const fat = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!fat0[i]) continue;
    fat[i] = 1;
    const x = i % Wd;
    if (x > 0) fat[i - 1] = 1;
    if (x < Wd - 1) fat[i + 1] = 1;
    if (i >= Wd) fat[i - Wd] = 1;
    if (i < N - Wd) fat[i + Wd] = 1;
  }
  const wmax = Math.max(...a.s.map((st) => st.w)) * sc;
  const blocked = (i) => fat[i] || !inside[i];
  let sx = Math.floor(VP[0] * u + VP[4]), sy = Math.floor(VP[3] * v + VP[5]);
  if (sx < 0 || sy < 0 || sx >= Wd || sy >= Ht || !inside[sy * Wd + sx]) return { kind: 'none' };
  // a tap right on a line: the nearest open point
  if (blocked(sy * Wd + sx)) {
    const R = Math.ceil(wmax * 1.5) + 3;
    let best = null;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = sx + dx, y = sy + dy, d2 = dx * dx + dy * dy;
      if (x < 0 || y < 0 || x >= Wd || y >= Ht || d2 > R * R || (best && d2 >= best.d2)) continue;
      if (!blocked(y * Wd + x)) best = { x, y, d2 };
    }
    if (!best) return { kind: 'none', onLine: true };
    sx = best.x; sy = best.y;
  }
  // flood
  const reg = new Uint8Array(N);
  const stack = [sy * Wd + sx];
  reg[stack[0]] = 1;
  let edge = false, count = 0;
  while (stack.length) {
    const i = stack.pop();
    count++;
    const x = i % Wd, y = (i - x) / Wd;
    if (x === 0 || y === 0 || x === Wd - 1 || y === Ht - 1) { edge = true; continue; }
    for (const j of [i - 1, i + 1, i - Wd, i + Wd]) {
      if (!inside[j]) { edge = true; continue; }
      if (reg[j] || fat[j]) continue;
      reg[j] = 1; stack.push(j);
    }
  }
  if (edge) return { kind: 'background' };
  // take back the margin, up to the strokes as drawn, then a pixel under them
  const D = Math.ceil(wmax / 2) + 2;
  let front = [];
  for (let i = 0; i < N; i++) if (reg[i]) front.push(i);
  for (let step = 0; step < D && front.length; step++) {
    const next = [];
    for (const i of front) {
      const x = i % Wd;
      for (const j of [x > 0 ? i - 1 : -1, x < Wd - 1 ? i + 1 : -1, i - Wd, i + Wd]) {
        if (j < 0 || j >= N || reg[j] || !inside[j] || !fat[j] || real[j]) continue;
        reg[j] = 1; next.push(j);
      }
    }
    front = next;
  }
  const out = reg.slice();
  for (let i = 0; i < N; i++) {
    if (!reg[i]) continue;
    const x = i % Wd;
    for (const j of [x > 0 ? i - 1 : -1, x < Wd - 1 ? i + 1 : -1, i - Wd, i + Wd]) if (j >= 0 && j < N && inside[j]) out[j] = 1;
  }
  // and two pixels on under the strokes as drawn (they are painted over it),
  // so no paper shows between a fill and its outline at any scale, as in an
  // SVG net printed full size
  front = [];
  for (let i = 0; i < N; i++) if (out[i]) front.push(i);
  for (let step = 0, K = 2; step < K && front.length; step++) {
    const next = [];
    for (const i of front) {
      const x = i % Wd;
      for (const j of [x > 0 ? i - 1 : -1, x < Wd - 1 ? i + 1 : -1, i - Wd, i + Wd]) {
        if (j < 0 || j >= N || out[j] || !inside[j] || !real[j]) continue;
        out[j] = 1; next.push(j);
      }
    }
    front = next;
  }
  // run lengths, alternating "out" and "in", starting with "out"
  const d = [];
  let cur = 0, run = 0;
  for (let i = 0; i < N; i++) { if (out[i] === cur) run++; else { d.push(run); cur = out[i]; run = 1; } }
  d.push(run);
  // mask pixel (i, j) -> the face's stored frame (un-turned, at its size when filled)
  const u0 = fr.u0 - 1 / sc, v0 = fr.v1 + 1 / sc;
  const e1 = fromView(a, fr, 1 / sc, 0), e2 = fromView(a, fr, 0, -1 / sc), o = fromView(a, fr, u0, v0);
  return { kind: 'region', m: { w: Wd, h: Ht, d }, T: [e1[0], e1[1], e2[0], e2[1], o[0], o[1]], px: count };
};

// Fill an area closed off by strokes (from artRegionAt) on `id`, and, when
// `all`, the same area on every face of the same shape and size. A region
// filled again (the same area) takes the new colour and opacity in place of
// the old.
W.artAddRegion = function (id, reg, colour, o = 1, all = false) {
  const touched = [];
  const same = (g, m) => g.m.w === m.w && g.m.h === m.h && g.m.d.length === m.d.length && g.m.d.every((x, i) => x === m.d[i]);
  const apply = (fid, theta, flip = false) => {
    const a = this.artEnsure(fid);
    if (!a.g) a.g = [];
    const c = Math.cos(theta), sn = Math.sin(theta);
    const Rf = [c, sn, flip ? sn : -sn, flip ? -c : c, 0, 0];   // turn, after a mirror (y -> -y) for a mirror image
    const T = mul(Rf, reg.T);
    const rec = { c: colour, m: reg.m, T };
    if (o < 1) rec.o = o;
    a.g = a.g.filter((g) => !(same(g, reg.m) && g.T.every((x, i) => Math.abs(x - T[i]) < 1e-9)));
    a.g.push(rec);
    touched.push(fid);
  };
  apply(id, 0);
  if (all) for (const sb of this.artSiblings(id)) apply(sb.id, sb.theta, sb.flip);
  this.artTouch(touched);
  return touched.length;
};

// A brief outline of the area a fill changed, so you can see what it was: the
// face's background (the face less its filled regions, which stay on top of
// it) or the enclosed region. Drawn just inside the area, clear of its edges
// and hinges, in a colour that stands out against the fill; it fades within
// about a second.
W.artFlash = function (id, kind, g = null, colour = 'auto') {
  const f = this.artFace(id);
  const P = f && f.panel;
  const m = P && this.meshes.get(P);
  if (!m) return;
  const a = this.comp.art.get(id);
  const fr = f.frame;
  const { wpx, hpx, VP } = texSize(fr);
  const mk = () => { const c = document.createElement('canvas'); c.width = wpx; c.height = hpx; return c; };
  const A = mk(), cx = A.getContext('2d');
  cx.beginPath();
  fr.uv.forEach(([u, v], i) => { const x = VP[0] * u + VP[4], y = VP[3] * v + VP[5]; if (i) cx.lineTo(x, y); else cx.moveTo(x, y); });
  cx.closePath();
  const VL = a ? mul(VP, viewMat(a, fr)) : VP;
  if (kind === 'region' && g) {
    cx.save(); cx.clip(); cx.imageSmoothingEnabled = true;
    cx.setTransform(...mul(VL, g.T)); cx.drawImage(maskCanvas(g, true), 0, 0);
    cx.restore();
  } else {
    cx.fillStyle = '#fff'; cx.fill();
    for (const r of (a && a.g) || []) { cx.save(); cx.globalCompositeOperation = 'destination-out'; cx.imageSmoothingEnabled = true; cx.setTransform(...mul(VL, r.T)); cx.drawImage(maskCanvas(r, true), 0, 0); cx.restore(); }
  }
  // the band, just inside the area (clear of its edges): a dark stripe then a
  // light one, so it shows on any fill and beside the dark edge lines
  const k = Math.max(4, Math.round(Math.max(wpx, hpx) * 0.032)), gap = Math.max(2, Math.round(k * 0.45)), kh = Math.max(2, Math.round(k / 2));
  const ping = [mk(), mk()];
  const erode = (src, r) => {   // the area taken in by r pixels, into a canvas of its own
    let cur = src;
    for (let i = 0; i < r; i++) {
      const n = ping[i % 2], c = n.getContext('2d');
      c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, wpx, hpx); c.drawImage(cur, 0, 0);
      c.globalCompositeOperation = 'destination-in';
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c.drawImage(cur, dx, dy);
      cur = n;
    }
    const out = mk(); out.getContext('2d').drawImage(cur, 0, 0);
    return out;
  };
  const E0 = erode(A, gap), E1 = erode(E0, kh), E2 = erode(E1, k - kh);
  const stripe = (outer, inner, col) => { const c = outer.getContext('2d'); c.globalCompositeOperation = 'destination-out'; c.drawImage(inner, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = col; c.fillRect(0, 0, wpx, hpx); return outer; };
  const R = mk(), rc = R.getContext('2d');
  const lightC = colour === 'auto' ? '#fff6cf' : colour;
  rc.drawImage(stripe(E1, E2, lightC), 0, 0);
  rc.drawImage(stripe(E0, erode(A, gap + kh), '#16203a'), 0, 0);
  for (const c of [A, E0, E2, ...ping]) { c.width = 0; c.height = 0; }
  const tex = new THREE.CanvasTexture(R);
  tex.colorSpace = THREE.SRGBColorSpace;
  const ov = this.artOverlay(fr, P.verts, P.normal, tex, this.edgeLen * 0.0026);
  for (const o of ov) { o.renderOrder = 6.4; o.userData.art = false; o.userData.flash = true; m.group.add(o); }
  (this.artFlashes || (this.artFlashes = [])).push({ ov, m, tex, t0: performance.now() });
};
const FLASH_HOLD = 380, FLASH_FADE = 700;
const updateArt0 = W.update;
W.update = function (dt) {
  const r = updateArt0.call(this, dt);
  if (this.artFlashes && this.artFlashes.length) {
    const now = performance.now();
    this.artFlashes = this.artFlashes.filter((fl) => {
      const t = now - fl.t0;
      const gone = t > FLASH_HOLD + FLASH_FADE || !fl.ov[0].parent || !fl.m.group.parent;
      if (gone) { for (const o of fl.ov) { o.parent?.remove(o); o.geometry.dispose(); o.material.dispose(); } freeTex(fl.tex); return false; }
      const op = t < FLASH_HOLD ? 1 : 1 - (t - FLASH_HOLD) / FLASH_FADE;
      for (const o of fl.ov) o.material.opacity = op;
      return true;
    });
  }
  return r;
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

// A face's artwork for an export, in the face's own (rest) coordinates: its
// background (colour, opacity), its filled regions (an image of each, with
// the rest points of its corner pixel and the pixel steps along i and j), and
// its strokes (Pen: points along the line; Brush: the outline of the mark).
// A region also carries its mask (m: run lengths) for a PDF stencil.
W.artForExport = function (P) {
  const a = this.comp.art.get(P.id);
  if (this.artEmpty(a)) return null;
  const f = this.artFace(P.id);
  if (!f) return null;
  const fr = f.frame;
  const at = (x, y) => fr.O.clone().addScaledVector(fr.ux, x).addScaledVector(fr.vy, y);
  const strokes = a.s.map((st) => {
    const view = [];
    for (let i = 0; i < st.p.length; i += 2) view.push(toView(a, fr, st.p[i], st.p[i + 1]));
    const out = { c: st.c, w: st.w, o: st.o ?? 1, pts: view.map(([x, y]) => at(x, y)) };
    if (st.k === 'brush') {
      out.brush = true;
      out.shapes = brushSamples(view, st.w, false, st.e || 0).map(([x, y, r]) => ({ c: at(x, y), r }));
    }
    return out;
  });
  const VL = viewMat(a, fr);
  const regions = (a.g || []).map((g) => {
    const M = mul(VL, g.T);
    const img = maskCanvas(g);
    return { c: g.c, o: g.o ?? 1, w: g.m.w, h: g.m.h, m: g.m, src: img.toDataURL('image/png'), p0: at(M[4], M[5]), pi: at(M[0] + M[4], M[1] + M[5]), pj: at(M[2] + M[4], M[3] + M[5]) };
  });
  // the painting: the part of the image the face covers, placed like a region
  let tex = null;
  if (a.t) {
    const im = texImage(a.t.id);
    const c = im && paintCrop(a, im);
    if (c) {
      const cv = document.createElement('canvas');
      cv.width = c[2]; cv.height = c[3];
      cv.getContext('2d').drawImage(im.img, c[0], c[1], c[2], c[3], 0, 0, c[2], c[3]);
      const M = mul(paintMat(a, fr, im), [1, 0, 0, 1, c[0], c[1]]);
      tex = { w: c[2], h: c[3], canvas: cv, src: cv.toDataURL('image/png'), p0: at(M[4], M[5]), pi: at(M[0] + M[4], M[1] + M[5]), pj: at(M[2] + M[4], M[3] + M[5]) };
    } else tex = { missing: true };
  }
  return { fill: a.f || null, fillO: a.fo ?? 1, tex, regions, strokes };
};

// A painting finished loading: draw again every face that shows it.
W.artPaintingReady = function (tid) {
  const ids = [];
  for (const [id, a] of this.comp.art) if (a.t && a.t.id === tid) ids.push(id);
  if (!ids.length) return;
  this.artSync(ids);
  this.previewRefresh && this.previewIsOn && this.previewIsOn() && this.previewRefresh();
};
