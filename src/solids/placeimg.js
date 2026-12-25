import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { texPut, TEX_SIDE } from './texstore.js';

// Place Image: a photo or picture on one face.
//
// The image button sits on the left, just above Brush. Select a face and tap
// it, or tap it first and then a face: the device's picker opens (Photo
// Library, Take Photo or Files where the device offers them). The image then
// shows on that face only, cut to its outline, covering it and upright as
// you look at it. Drag on the face to move it, pinch to scale it, twist two
// fingers to turn it (with a mouse: drag, the wheel to scale, Shift and the
// wheel to turn). Tap the image again (or Place) to put it there: the whole
// placement is one Undo step. Cancel, Escape or Undo leaves the face as it
// was. A gesture that starts off the face still moves the view.
//
// The image is the face's painting (art.js, a.t), as an image brought back
// from a painting app is: kept in this browser by id (texstore.js), mapped to
// the face's own frame. So it stays with the face through Fold, Unfold,
// Rotate, Save and Open, and goes into the flat net, the paper pattern and
// the textured 3D exports with the rest of the face's artwork. Like any
// artwork it reads as placed from the side you look at; from the other side
// of the paper it is seen through the sheet.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
const inv = (M) => {
  const det = M[0] * M[3] - M[1] * M[2];
  if (Math.abs(det) < 1e-30) return null;
  const a = M[3] / det, b = -M[1] / det, c = -M[2] / det, d = M[0] / det;
  return [a, b, c, d, -(a * M[4] + c * M[5]), -(b * M[4] + d * M[5])];
};
const apply = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];

// The face's flat frame as art.js keeps it (origin at the middle of its
// corners, u along its first edge, v across).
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

// stored -> view for a face's artwork (its turn and later size changes)
const viewMat = (a, fr) => {
  const sx = a.ref[0] > 1e-9 ? fr.w / a.ref[0] : 1, sy = a.ref[1] > 1e-9 ? fr.h / a.ref[1] : 1;
  const c = Math.cos(a.r || 0), s = Math.sin(a.r || 0);
  return [sx * c, sx * s, -sy * s, sy * c, 0, 0];
};

// ------------------------------------------------------------ the image

// The chosen file, upright (as the camera took it) and at most TEX_SIDE
// pixels along its longer side, as the bytes kept for it.
async function prepare(file) {
  let src = null, w = 0, h = 0;
  if (typeof createImageBitmap === 'function') {
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { try { src = await createImageBitmap(file); } catch { src = null; } }
    if (src) { w = src.width; h = src.height; }
  }
  if (!src) {
    const url = URL.createObjectURL(file);
    try {
      src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('not an image this browser can read')); im.src = url; });
      w = src.naturalWidth; h = src.naturalHeight;
    } finally { URL.revokeObjectURL(url); }
  }
  if (!w || !h) throw new Error('an empty image');
  const k = Math.min(1, TEX_SIDE / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const cx = cv.getContext('2d');
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, 0, 0, cw, ch);
  if (src.close) src.close();
  // (a PNG, GIF or WebP may be see-through in places: kept as a PNG; a photo as a JPEG)
  const alpha = /png|gif|webp/i.test(file.type || '');
  const type = alpha ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((res) => cv.toBlob(res, type, 0.9));
  if (!blob) throw new Error('the image could not be prepared');
  cv.width = 0; cv.height = 0;
  return { u8: new Uint8Array(await blob.arrayBuffer()), type, w: cw, h: ch };
}

// ------------------------------------------------------------ the tool

W.imgIsOn = function () { return !!this.imgPlace; };
W.imgAdjusting = function () { return !!(this.imgPlace && this.imgPlace.stage === 'adjust'); };

// The image button: start (with the selected face, the picker at once), or
// put the tool away when it is already on.
W.imgButton = function () {
  if (this.imgPlace) { this.imgOff(); return; }
  // the face selected: the one tapped to select its object (or a panel selected on its own)
  const live = (P) => (P && this.shell.panelById.get(P.id) === P ? P : null);
  const tapped = this.imgFaceHint ? this.shell.panelById.get(this.imgFaceHint) : null;
  const sel = live(this.sel && this.sel.panel) || (tapped && this.selComp && this.selComp.has(tapped) ? tapped : null);
  this.drawPutAway?.();
  if (this.placing) this.cancelPlacing?.();
  if (this.state.mtool) this.setModeTool?.(this.state.mtool);
  this.tools.finishAll();
  this.imgBindInput();
  this.imgPlace = { stage: 'face' };
  if (sel && this.meshes.get(sel)) this.imgChoose(sel);
  else this.app.toast('Place Image: tap the face for the image. Tap the image button again to stop.', 4000);
  this.app.notify?.();
};

// A face for the image: the picker opens (this runs from the tap itself, so
// the browser lets it open).
W.imgChoose = function (P) {
  const st = this.imgPlace;
  if (!st) return;
  st.stage = 'pick';
  st.pid = P.id;
  // (the face lit as selected, without Select's own messages)
  if (this.sel) { this.sel.panel = P; this.sel.hinge = null; this.refreshStyles?.(); }
  const input = document.getElementById('wsImageFile');
  if (!input) { this.app.toast('Images cannot be chosen here.', 3000); st.stage = 'face'; return; }
  input.value = '';
  try { input.click(); } catch { /* (the button in the bar opens it too) */ }
  this.app.notify?.();
};

// Back from the picker with nothing chosen: ready for another face.
W.imgPickCancelled = function () {
  const st = this.imgPlace;
  if (!st || st.stage !== 'pick') return;
  st.stage = 'face';
  this.imgUnselect(st.pid);
  this.app.toast('No image chosen. Tap a face to choose one, or the image button to stop.', 3500);
  this.app.notify?.();
};

// The file chosen: kept, then shown on the face to place.
W.imgFile = async function (file) {
  const st = this.imgPlace;
  if (!st || !file) return;
  const P = this.shell.panelById.get(st.pid);
  if (!P) { st.stage = 'face'; this.app.toast('That face is no longer there. Tap a face for the image.', 3000); this.app.notify?.(); return; }
  st.stage = 'loading';
  this.app.notify?.();
  let tex;
  try {
    const im = await prepare(file);
    const r = await texPut(im.u8, im.type, (file.name || 'image').replace(/\.[^.]+$/, '').slice(0, 60));
    tex = { id: r.id, w: im.w, h: im.h, stored: r.stored, name: file.name || 'image' };
  } catch (e) {
    if (this.imgPlace === st) st.stage = 'face';
    this.app.toast(`That file could not be used as an image (${e && e.message ? e.message : e}). Choose a photo or picture (JPEG, PNG, HEIC from Photos).`, 6000);
    this.app.notify?.();
    return;
  }
  if (this.imgPlace !== st) return;
  const Q = this.shell.panelById.get(st.pid);
  if (!Q || !this.meshes.get(Q)) { st.stage = 'face'; this.app.notify?.(); return; }
  this.imgBegin(Q, tex);
};

// Show the image on the face, covering it and upright as seen now.
W.imgBegin = function (P, tex) {
  const st = this.imgPlace;
  const before = this.snapshot();
  const had = this.comp.art.get(P.id);
  const prev = had && had.t ? JSON.parse(JSON.stringify(had.t)) : null;
  const fr = frameOf(P.verts, P.normal);
  // the side seen, and the screen's up on the face
  const m = this.meshes.get(P);
  m.group.updateWorldMatrix(true, false);
  const Mw = m.group.matrixWorld;
  const cam = this.app.camera;
  const nW = P.normal.clone().transformDirection(Mw).normalize();
  const pW = fr.O.clone().applyMatrix4(Mw);
  const front = cam.position.clone().sub(pW).dot(nW) >= 0;
  // up: the room's up on a standing face, the screen's up on one lying
  // down; then square with the nearest edge of the face when close to it
  const level = Math.abs(nW.y) > 0.9;
  const upW = level ? new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion) : new THREE.Vector3(0, 1, 0);
  const toLocal = new THREE.Matrix4().copy(Mw).invert();
  const upL = upW.clone().transformDirection(toLocal);
  const du = upL.dot(fr.ux), dv = upL.dot(fr.vy);
  const phi = Math.hypot(du, dv) > 1e-3 ? Math.atan2(dv, du) : Math.PI / 2;
  let th = phi - Math.PI / 2;
  {
    let best = null;
    const n = fr.uv.length;
    for (let i = 0; i < n; i++) {
      const p = fr.uv[i], q = fr.uv[(i + 1) % n];
      const ea = Math.atan2(q[1] - p[1], q[0] - p[0]);
      // (an edge or its square, nearest to th)
      let d = (((th - ea) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      if (d > Math.PI / 4) d -= Math.PI / 2;
      if (!best || Math.abs(d) < Math.abs(best)) best = d;
    }
    if (best !== null && Math.abs(best) < (16 * Math.PI) / 180) th -= best;
  }
  const c = [(fr.u0 + fr.u1) / 2, (fr.v0 + fr.v1) / 2];
  // cover the face
  let ex = 0, ey = 0;
  const co = Math.cos(th), si = Math.sin(th);
  for (const [u, v] of fr.uv) { const x = u - c[0], y = v - c[1]; ex = Math.max(ex, Math.abs(x * co + y * si)); ey = Math.max(ey, Math.abs(-x * si + y * co)); }
  const s = Math.max((2 * ex) / tex.w, (2 * ey) / tex.h) * 1.001;
  Object.assign(st, { stage: 'adjust', pid: P.id, tex, c, s, th, mir: front ? 1 : -1, front, before, prev, hadArt: !!had, s0: s });
  this.imgApply(true);
  this.imgOutline();
  this.app.toast(this.imgHint(), 5000);
  this.app.notify?.();
};

W.imgHint = function () {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return touch ? 'Drag to move · pinch to scale · twist to turn · tap the image to place it' : 'Drag to move · wheel to scale · Shift+wheel to turn · click the image to place it';
};

// The image's map: its pixels (0..1 across, 0..1 down) to the face's frame
// as it is now (view), then to the stored frame of the face's artwork.
W.imgMats = function (a, fr) {
  const st = this.imgPlace;
  const Wd = st.s * st.tex.w, Hd = st.s * st.tex.h;
  const c = Math.cos(st.th), s = Math.sin(st.th), m = st.mir;
  const Tv = [m * Wd * c, m * Wd * s, Hd * s, -Hd * c, st.c[0] - 0.5 * m * Wd * c - 0.5 * Hd * s, st.c[1] - 0.5 * m * Wd * s + 0.5 * Hd * c];
  const Vi = inv(viewMat(a, fr)) || [1, 0, 0, 1, 0, 0];
  return { Tv, Ts: mul(Vi, Tv) };
};

// Put the image on the face as it is placed now (`live`: drawn into the one
// texture reused while placing).
W.imgApply = function (first = false) {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust') return;
  const P = this.shell.panelById.get(st.pid);
  if (!P) return;
  const fr = frameOf(P.verts, P.normal);
  const a = this.artEnsure(P.id);
  const { Tv, Ts } = this.imgMats(a, fr);
  // the part of the image the face covers
  const Ti = inv(Tv);
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  if (Ti) for (const [u, v] of fr.uv) { const [x, y] = apply(Ti, u, v); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const cl = (x) => Math.min(1, Math.max(0, x));
  const b = [cl(x0), cl(y0), cl(x1), cl(y1)];
  a.t = { id: st.tex.id, T: Ts, b, d: 1 / st.s };
  this.comp.artRev++;
  this.artSync([P.id], { live: !first });
  this.imgOutline();
};

// A thin outline of the whole image (where it runs past the face), on the
// face's plane, so it can be lined up.
W.imgOutline = function (clear = false) {
  if (this.imgLine) { this.imgLine.parent?.remove(this.imgLine); this.imgLine.geometry.dispose(); this.imgLine.material.dispose(); this.imgLine = null; }
  const st = this.imgPlace;
  if (clear || !st || st.stage !== 'adjust') return;
  const P = this.shell.panelById.get(st.pid);
  const m = P && this.meshes.get(P);
  if (!m) return;
  const fr = frameOf(P.verts, P.normal);
  const a = this.comp.art.get(P.id);
  if (!a) return;
  const { Tv } = this.imgMats(a, fr);
  const eps = this.edgeLen * 0.004 * (st.front ? 1 : -1);
  const pts = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => { const [u, v] = apply(Tv, x, y); return fr.O.clone().addScaledVector(fr.ux, u).addScaledVector(fr.vy, v).addScaledVector(fr.nn, eps); });
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0xf0b44c, transparent: true, opacity: 0.95, depthTest: false }));
  line.renderOrder = 9;
  line.raycast = () => {};
  line.userData.ui = true;
  m.group.add(line);
  this.imgLine = line;
};

// Place it: one Undo step.
W.imgConfirm = function () {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust') return;
  const P = this.shell.panelById.get(st.pid);
  this.imgApply(true);
  this.pushHistory(st.before);
  this.imgOutline(true);
  this.imgPlace = { stage: 'face' };
  this.imgUnselect(st.pid);
  this.artTouch([st.pid]);
  const kept = st.tex.stored ? '' : ' (this browser would not keep the image: it shows until the page is closed)';
  this.app.toast(`Image placed on ${P ? `P${P.no}` : 'the face'}. Undo takes it back.${kept}`, 3500);
  this.app.ui2?.logDetail?.(`Place Image on ${P ? `P${P.no}` : 'a face'}: ${st.tex.name}, ${st.tex.w} × ${st.tex.h} px, ${Math.round(st.s * st.tex.w * 1000)} × ${Math.round(st.s * st.tex.h * 1000)} mm, turned ${Math.round((((st.th * 180) / Math.PI) % 360 + 360) % 360)}°${st.mir < 0 ? ', placed from the back of the paper' : ''}. Undo takes it back.`);
  this.app.notify?.();
};

// The face lit while placing goes back to plain, so the result shows to its edges.
W.imgUnselect = function (pid) {
  if (this.sel && this.sel.panel && this.sel.panel.id === pid) {
    this.sel.panel = null;
    this.sel.hinge = null;
    this.refreshStyles?.();
  }
};

// Leave the face as it was.
W.imgCancel = function (quiet = false) {
  const st = this.imgPlace;
  if (!st) return false;
  if (st.stage === 'adjust') {
    const a = this.comp.art.get(st.pid);
    if (a) {
      if (st.prev) a.t = st.prev; else delete a.t;
      if (!st.hadArt && this.artEmpty(a)) this.comp.art.delete(st.pid);
    }
    this.comp.artRev++;
    this.imgOutline(true);
    this.artSync([st.pid]);
    this.imgPlace = { stage: 'face' };
    this.imgUnselect(st.pid);
    if (!quiet) this.app.toast('Image not placed: the face is as it was.', 2500);
    this.app.notify?.();
    return true;
  }
  return false;
};

// Choose another image for the same face (the one being placed is let go).
W.imgChange = function () {
  const st = this.imgPlace;
  if (!st || !st.pid) return;
  const P = this.shell.panelById.get(st.pid);
  if (st.stage === 'adjust') this.imgCancel(true);
  if (P) this.imgChoose(P);
};

// Put the tool away (cancelling a placement in progress).
W.imgOff = function (quiet = false) {
  if (!this.imgPlace) return false;
  const pid = this.imgPlace.pid;
  this.imgCancel(true);
  if (pid) this.imgUnselect(pid);
  this.imgPlace = null;
  if (!quiet) this.app.toast('Place Image put away.', 1800);
  this.app.notify?.();
  return true;
};

// The face's frame point under a screen point, and whether the face itself
// (nothing in front of it) is there.
W.imgUV = function (x, y) {
  const st = this.imgPlace;
  const P = st && this.shell.panelById.get(st.pid);
  const m = P && this.meshes.get(P);
  if (!m) return null;
  const el = this.app.renderer.domElement, r = el.getBoundingClientRect();
  const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, this.app.camera);
  const ray = rc.ray;
  m.group.updateWorldMatrix(true, false);
  const iv = m.group.matrixWorld.clone().invert();
  const o = ray.origin.clone().applyMatrix4(iv);
  const d = ray.origin.clone().add(ray.direction).applyMatrix4(iv).sub(o).normalize();
  const den = d.dot(P.normal);
  if (Math.abs(den) < 1e-6) return null;
  const t = P.verts[0].clone().sub(o).dot(P.normal) / den;
  const q = o.addScaledVector(d, t);
  const fr = frameOf(P.verts, P.normal);
  const w = q.sub(fr.O);
  const hit = this.pick ? this.pick(ray) : null;
  return { u: w.dot(fr.ux), v: w.dot(fr.vy), on: !!(hit && hit.panel === P) };
};

// Gestures while placing: they start on the face (one finger moves, two
// scale and turn; a mouse drags, the wheel scales, Shift+wheel turns). They
// are taken before the view or the tools see them; any other gesture still
// moves the view.
W.imgBindInput = function () {
  if (this.imgBound) return;
  this.imgBound = true;
  const ws = this;
  const el = this.app.renderer.domElement;
  const root = el.parentElement || document;
  const input = document.getElementById('wsImageFile');
  if (input) {
    input.addEventListener('change', () => { const f = input.files && input.files[0]; input.value = ''; if (f) ws.imgFile(f); else ws.imgPickCancelled(); });
    input.addEventListener('cancel', () => ws.imgPickCancelled());
  }
  // (Enter places it, with a keyboard)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !ws.imgAdjusting() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return;
    e.preventDefault();
    ws.imgConfirm();
  });
  const pts = new Map();
  let g = null;
  const base = () => {
    const st = ws.imgPlace;
    const list = [...pts.values()].slice(0, 2).map((p) => ({ ...p, q: ws.imgUV(p.x, p.y) }));
    if (list.some((p) => !p.q)) { g = null; return; }
    g = { list, c: st.c.slice(), s: st.s, th: st.th, t: performance.now(), moved: g ? true : false, x: list[0].x, y: list[0].y, n: list.length, start: g ? g.start : performance.now() };
  };
  const update = () => {
    const st = ws.imgPlace;
    if (!g || !st || st.stage !== 'adjust') return;
    const now = [...pts.values()].slice(0, 2).map((p) => ws.imgUV(p.x, p.y));
    if (now.some((q) => !q) || now.length !== g.list.length) return;
    if (g.list.length === 1) {
      const q0 = g.list[0].q, q = now[0];
      st.c = [g.c[0] + q.u - q0.u, g.c[1] + q.v - q0.v];
    } else {
      const a0 = [g.list[1].q.u - g.list[0].q.u, g.list[1].q.v - g.list[0].q.v];
      const a1 = [now[1].u - now[0].u, now[1].v - now[0].v];
      const l0 = Math.hypot(a0[0], a0[1]), l1 = Math.hypot(a1[0], a1[1]);
      if (l0 < 1e-9 || l1 < 1e-9) return;
      const k = Math.min(40 / (g.s / st.s0), Math.max(0.05 / (g.s / st.s0), l1 / l0));
      const dt = Math.atan2(a1[1], a1[0]) - Math.atan2(a0[1], a0[0]);
      const m0 = [(g.list[0].q.u + g.list[1].q.u) / 2, (g.list[0].q.v + g.list[1].q.v) / 2];
      const m1 = [(now[0].u + now[1].u) / 2, (now[0].v + now[1].v) / 2];
      const cs = Math.cos(dt), sn = Math.sin(dt);
      const dx = g.c[0] - m0[0], dy = g.c[1] - m0[1];
      st.c = [m1[0] + k * (dx * cs - dy * sn), m1[1] + k * (dx * sn + dy * cs)];
      st.s = g.s * k;
      st.th = g.th + dt;
    }
    ws.imgApply();
  };
  const mine = (e) => e.target === el && ws.imgAdjusting();
  root.addEventListener('pointerdown', (e) => {
    if (!mine(e) || ws.app.renderer.xr.isPresenting) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!pts.size) {
      const q = ws.imgUV(e.clientX, e.clientY);
      if (!q || !q.on) return;   // (off the face: the view)
    } else if (!g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    e.stopPropagation();
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const first = !g;
    base();
    if (g && first) g.tap = true;
    if (g && pts.size > 1) g.tap = false;
  }, true);
  root.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    e.stopPropagation();
    p.x = e.clientX; p.y = e.clientY;
    if (g && Math.hypot(p.x - p.x0, p.y - p.y0) > 8) g.tap = false;
    update();
  }, true);
  const up = (e, cancel = false) => {
    if (!pts.has(e.pointerId)) return;
    e.stopPropagation();
    const wasTap = g && g.tap && pts.size === 1 && performance.now() - g.start < 600 && !cancel;
    pts.delete(e.pointerId);
    try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (wasTap) { g = null; ws.imgConfirm(); return; }
    if (pts.size) { const keep = g; base(); if (g && keep) g.tap = false; } else g = null;
  };
  root.addEventListener('pointerup', (e) => up(e), true);
  root.addEventListener('pointercancel', (e) => up(e, true), true);
  root.addEventListener('wheel', (e) => {
    if (!mine(e)) return;
    const st = ws.imgPlace;
    const q = ws.imgUV(e.clientX, e.clientY);
    if (!q || !q.on) return;
    e.preventDefault();
    e.stopPropagation();
    const d = e.deltaY || e.deltaX;
    if (e.shiftKey || e.altKey) {
      const dt = (st.front ? -1 : 1) * d * 0.004;
      const cs = Math.cos(dt), sn = Math.sin(dt);
      const dx = st.c[0] - q.u, dy = st.c[1] - q.v;
      st.c = [q.u + dx * cs - dy * sn, q.v + dx * sn + dy * cs];
      st.th += dt;
    } else {
      let k = Math.exp(-d * 0.0015);
      k = Math.min(40 / (st.s / st.s0), Math.max(0.05 / (st.s / st.s0), k));
      st.c = [q.u + (st.c[0] - q.u) * k, q.v + (st.c[1] - q.v) * k];
      st.s *= k;
    }
    ws.imgApply();
  }, { capture: true, passive: false });
};

// ------------------------------------------------- with the other tools

// A tap that selects an object remembers the face tapped (the face the image
// button then uses).
const selectObject0 = W.selectObject;
W.selectObject = function (P) {
  this.imgFaceHint = P ? P.id : null;
  return selectObject0.call(this, P);
};

// Choosing a face (the tool on, no image yet): a tap on a face; a tap on
// empty space puts the tool away. While placing, a tap off the face says how.
const tap0 = W.tap;
W.tap = function (ptr) {
  const st = this.imgPlace;
  if (!st) return tap0.call(this, ptr);
  const hit = ptr && ptr.pick ? ptr.pick() : null;
  if (st.stage === 'face' || st.stage === 'pick') {
    if (hit && hit.panel && this.meshes.get(hit.panel)) this.imgChoose(hit.panel);
    else this.imgOff();
    return;
  }
  if (st.stage === 'adjust') this.app.toast(`${this.imgHint()}; Cancel leaves the face as it was.`, 3500);
};

// No other tool works on the model meanwhile: a drag moves the view.
const down0 = T.down;
T.down = function (ptr, override) {
  if (this.ws.imgPlace && !override) return false;
  return down0.call(this, ptr, override);
};

// Another tool, adding, drawing, Undo or a new project: the placement is
// cancelled (the face as it was) and the tool put away.
const finish0 = T.finishAll;
T.finishAll = function () {
  if (this.ws.imgPlace && !this.ws.imgKeep) this.ws.imgOff(true);
  return finish0.call(this);
};
const undo0 = W.undo;
W.undo = function () {
  if (this.imgAdjusting()) { this.imgCancel(); return; }
  // (choosing a face: the tool stays on through Undo and Redo)
  this.imgKeep = true;
  try { return undo0.call(this); } finally { this.imgKeep = false; }
};
const redo0 = W.redo;
W.redo = function () {
  if (this.imgAdjusting()) { this.imgCancel(); return; }
  this.imgKeep = true;
  try { return redo0.call(this); } finally { this.imgKeep = false; }
};
const cancelPlacing0 = W.cancelPlacing;
W.cancelPlacing = function (why = '') {
  if (this.imgPlace) { if (!this.imgCancel()) this.imgOff(); return true; }
  return cancelPlacing0.call(this, why);
};
