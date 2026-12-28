// Texture: Place Image grown into a material tool.
//
// The image button (above Brush) opens a small panel beside it: three scope
// choices, Face, Piece (the panels merged into one pattern piece in Cut &
// Join) and Object (the solid or joined assembly), the swatches (cotton,
// leather, handmade paper, faux fur, elephant skin, a large flower print and
// stripes) and Your photo. Choose a material, then tap the face, piece or
// object it goes on (a face selected before is used at once). The material
// shows live on the model: drag to move it, pinch to scale it, twist to turn
// it (a mouse: drag, the wheel, Shift and the wheel). Repeating materials
// have a Repeat size in the panel. A tap on empty space places it, one Undo
// step; Undo before then leaves the model as it was.
//
// Across several faces the picture is laid on the faces' shared flat
// pattern (pattern.js): the faces unfolded around the one tapped, across
// merged edges first, so one print keeps one scale and direction across the
// folds between them. Each face then keeps its part as its own painting
// (art.js, a.t, in the face's own frame), so it stays aligned through Fold,
// Unfold, other layouts, Save, Open, Undo and Redo, and goes into the 2D
// pattern, the PDF and SVG patterns and the textured 3D exports as any
// artwork does. A repeating material is baked into one image of whole tiles
// large enough to cover the faces at any turn.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { texPut, TEX_SIDE } from './texstore.js';
import { prepare } from './placeimg.js';
import { SWATCHES, swatchCanvas, swatchThumb, tiled } from './swatches.js';
import { patternLayout, mul, inv, apply, frameOf } from './pattern.js';

const W = SolidsWorkspace.prototype;

const viewMat = (a, fr) => {
  const sx = a.ref[0] > 1e-9 ? fr.w / a.ref[0] : 1, sy = a.ref[1] > 1e-9 ? fr.h / a.ref[1] : 1;
  const c = Math.cos(a.r || 0), s = Math.sin(a.r || 0);
  return [sx * c, sx * s, -sy * s, sy * c, 0, 0];
};
const toBlob = (cv, type, q) => new Promise((res) => cv.toBlob(res, type, q));
const SCOPES = { face: 'Face', piece: 'Piece', object: 'Object' };
const swatch = (key) => SWATCHES.find((s) => s.key === key);

// A swatch's print, kept once (by its checksum) in the texture store.
const printTex = new Map();
function swatchPrint(key) {
  if (!printTex.has(key)) printTex.set(key, (async () => {
    const cv = swatchCanvas(key);
    const blob = await toBlob(cv, 'image/jpeg', 0.92);
    const r = await texPut(new Uint8Array(await blob.arrayBuffer()), 'image/jpeg', swatch(key).name);
    return { id: r.id, w: cv.width, h: cv.height, stored: r.stored, name: swatch(key).name };
  })().catch((e) => { printTex.delete(key); throw e; }));
  return printTex.get(key);
}

// ------------------------------------------------------------ the panel

W.texUI = function () {
  if (!this._texUI) this._texUI = { scope: null, sel: null, mm: {}, open: true };
  return this._texUI;
};

// The faces a scope takes from the face tapped, and how they unfold.
W.texScope = function (P, scope) {
  const sh = this.shell;
  if (scope === 'piece') return { faces: this.mergePieceOf ? this.mergePieceOf(P) : new Set([P]), levelOf: (e) => (e.pm ? 0 : -1) };
  if (scope === 'object') {
    return {
      faces: new Set(this.componentOf(P)),
      levelOf: (e) => (e.pm ? 0 : sh.isCoplanar && sh.isCoplanar(e) && sh.intact(e) ? 0.5 : e.type === 'hinge' ? 1 : 2),
    };
  }
  return { faces: new Set([P]), levelOf: () => -1 };
};

// The image button: the tool and its panel (a face selected is the target).
W.imgButton = function () {
  if (this.imgPlace) { this.imgOff(); return; }
  const live = (P) => (P && this.shell.panelById.get(P.id) === P ? P : null);
  const tapped = this.imgFaceHint ? this.shell.panelById.get(this.imgFaceHint) : null;
  const sel = live(this.sel && this.sel.panel) || (tapped && this.selComp && this.selComp.has(tapped) ? tapped : null);
  this.drawPutAway?.();
  if (this.placing) this.cancelPlacing?.();
  if (this.state.mtool) this.setModeTool?.(this.state.mtool);
  this.tools.finishAll();
  this.imgBindInput();
  const ui = this.texUI();
  if (!ui.scope) ui.scope = this.mergePieces && this.mergePieces().length ? 'piece' : 'face';
  this.imgPlace = { stage: 'face', target: sel && this.meshes.get(sel) ? sel.id : null };
  this.imgClearMarks();
  ui.open = true;
  this.app.toast(ui.sel ? `Texture: tap the ${ui.scope === 'face' ? 'face' : ui.scope} for ${this.texName(ui.sel)}.` : 'Texture: choose a material or your photo, then tap a face, piece or object.', 4000);
  if (ui.sel && this.imgPlace.target) this.texBegin(this.shell.panelById.get(this.imgPlace.target), ui.sel);
  this.app.notify?.();
};

W.texName = function (sel) { return !sel ? '' : sel.kind === 'photo' ? 'your photo' : swatch(sel.key).name.toLowerCase(); };

// A material chosen in the panel: on the target (or the piece being
// adjusted, keeping where it is), or waiting for a tap.
W.texChoose = function (sel) {
  const ui = this.texUI();
  ui.sel = sel;
  const st = this.imgPlace;
  if (!st) return;
  if (st.stage === 'adjust') { this.texSwap(sel); return; }
  const P = st.target ? this.shell.panelById.get(st.target) : null;
  if (P && this.meshes.get(P)) { this.texBegin(P, sel); return; }
  this.app.toast(`${sel.kind === 'photo' ? 'Your photo' : swatch(sel.key).name}: tap the ${ui.scope === 'face' ? 'face' : ui.scope} for it.`, 3500);
  this.app.notify?.();
};

// Your photo: the picker opens from the button's own tap.
W.texPhoto = function () {
  const st = this.imgPlace;
  if (!st) return;
  st.photoOnly = true;
  if (st.stage !== 'adjust') st.stage = 'pick';
  this.imgOpenPicker();
};

const file0 = W.imgFile;
W.imgFile = async function (file) {
  const st = this.imgPlace;
  if (!st || !file) return;
  if (!st.photoOnly) return file0.call(this, file);
  st.photoOnly = false;
  const adjusting = st.stage === 'adjust';
  if (!adjusting) st.stage = 'loading';
  this.app.notify?.();
  let tex;
  try {
    const im = await prepare(file);
    const r = await texPut(im.u8, im.type, (file.name || 'image').replace(/\.[^.]+$/, '').slice(0, 60));
    tex = { id: r.id, w: im.w, h: im.h, stored: r.stored, name: file.name || 'image' };
  } catch (e) {
    if (this.imgPlace === st && !adjusting) st.stage = 'face';
    this.app.toast(`That file could not be used as an image (${e && e.message ? e.message : e}). Choose a photo or picture (JPEG, PNG, HEIC from Photos).`, 6000);
    this.app.notify?.();
    return;
  }
  if (this.imgPlace !== st) return;
  if (!adjusting) st.stage = 'face';
  this.texChoose({ kind: 'photo', tex });
};
const pickCancelled0 = W.imgPickCancelled;
W.imgPickCancelled = function () {
  const st = this.imgPlace;
  if (st && st.photoOnly) { st.photoOnly = false; if (st.stage === 'pick') st.stage = 'face'; this.app.notify?.(); return; }
  return pickCancelled0.call(this);
};

// A photo chosen the old way (a tap on a face with no material chosen).
W.imgBegin = function (P, tex) {
  const sel = { kind: 'photo', tex };
  this.texUI().sel = sel;
  return this.texBegin(P, sel);
};

W.texSetScope = function (scope) {
  const ui = this.texUI();
  if (!SCOPES[scope]) return;
  ui.scope = scope;
  const st = this.imgPlace;
  if (st && st.stage === 'adjust') this.texRescope(scope);
  else this.app.notify?.();
};

// The repeat size of a repeating material (mm on the model).
W.texRepeat = function (mm) {
  const ui = this.texUI();
  const st = this.imgPlace;
  const key = st && st.stage === 'adjust' && st.mat.kind === 'swatch' ? st.mat.key : ui.sel && ui.sel.kind === 'swatch' ? ui.sel.key : null;
  if (!key || !swatch(key).repeat) return;
  ui.mm[key] = mm;
  if (st && st.rep && (st.stage === 'loading' || st.mat.key === key)) st.rep.tile = mm / 1000;   // (read again when a bake ends)
  if (st && st.stage === 'adjust' && st.rep && st.rep.px) {
    st.s = st.rep.tile / st.rep.px;
    this.imgApply();
    this.texBakeSoon();   // (more, or fewer, whole tiles to cover the pattern)
  }
  this.app.notify?.();
};

// ------------------------------------------------------------ placing

// The material on the faces of the scope round P, covering them and
// upright as seen now (as Place Image put a photo on one face).
W.texBegin = async function (P, sel) {
  const st = this.imgPlace;
  if (!st || !P) return;
  const ui = this.texUI();
  const before = this.snapshot();
  st.stage = 'loading';
  this.app.notify?.();
  let mat;
  try {
    mat = sel.kind === 'photo' ? { kind: 'photo', tex: sel.tex } : { kind: 'swatch', key: sel.key, tex: swatch(sel.key).repeat ? null : await swatchPrint(sel.key) };
  } catch (e) {
    st.stage = 'face';
    this.app.toast(`That material could not be prepared here (${e && e.message ? e.message : e}).`, 4000);
    this.app.notify?.();
    return;
  }
  if (this.imgPlace !== st || !this.shell.panelById.get(P.id)) return;
  const fr = frameOf(P.verts, P.normal);
  const m = this.meshes.get(P);
  m.group.updateWorldMatrix(true, false);
  const Mw = m.group.matrixWorld;
  const cam = this.app.camera;
  const nW = P.normal.clone().transformDirection(Mw).normalize();
  const pW = fr.O.clone().applyMatrix4(Mw);
  const front = cam.position.clone().sub(pW).dot(nW) >= 0;
  const level = Math.abs(nW.y) > 0.9;
  const upW = level ? new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion) : new THREE.Vector3(0, 1, 0);
  const upL = upW.clone().transformDirection(new THREE.Matrix4().copy(Mw).invert());
  const du = upL.dot(fr.ux), dv = upL.dot(fr.vy);
  const phi = Math.hypot(du, dv) > 1e-3 ? Math.atan2(dv, du) : Math.PI / 2;
  let th = phi - Math.PI / 2;
  {
    let best = null;
    const n = fr.uv.length;
    for (let i = 0; i < n; i++) {
      const p = fr.uv[i], q = fr.uv[(i + 1) % n];
      const ea = Math.atan2(q[1] - p[1], q[0] - p[0]);
      let d = (((th - ea) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      if (d > Math.PI / 4) d -= Math.PI / 2;
      if (!best || Math.abs(d) < Math.abs(best)) best = d;
    }
    if (best !== null && Math.abs(best) < (16 * Math.PI) / 180) th -= best;
  }
  const dist = Math.max(1e-3, cam.position.distanceTo(pW));
  const el = this.app.renderer.domElement;
  const perPx = (2 * dist * Math.tan(((cam.fov || 50) * Math.PI) / 360)) / Math.max(1, el.clientHeight || 600);
  const dw = Math.min(0.06 * Math.min(fr.w, fr.h), Math.max(0.012 * Math.min(fr.w, fr.h), 3 * perPx));
  if (innerWidth < 700 || innerHeight < 560) ui.open = false;   // (a small screen: the swatches fold away while adjusting)
  Object.assign(st, { stage: 'loading', pid: P.id, before, prev: new Map(), hadArt: new Map(), th, mir: front ? 1 : -1, front, dw, scope: ui.scope, mat, target: null });
  st.c = [0, 0]; st.s = 1; st.s0 = 1;
  this.texLives = new Map();
  this.texLayout();
  await this.texFit(true);
  if (this.imgPlace !== st) return;
  st.stage = 'adjust';   // (only now: a repeat's tiles are baked)
  this.imgApply(true);
  this.imgOutline();
  const n = st.faces.length;
  const note = st.scope === 'piece' && n === 1 ? ` P${P.no} is not merged with another panel, so Piece is this face alone (merge panels in Cut & Join first).` : '';
  this.app.toast(`${this.imgHint()}${note}`, note ? 7000 : 5000);
  this.app.notify?.();
};

// The scope's faces and their shared flat pattern, round the anchor face;
// faces newly in it remember their artwork (for Undo before placing).
W.texLayout = function () {
  const st = this.imgPlace;
  const P = this.shell.panelById.get(st.pid);
  const { faces, levelOf } = this.texScope(P, st.scope);
  st.lay = patternLayout(this.shell, P, faces, levelOf);
  st.faces = [...st.lay.keys()].map((p) => p.id);
  for (const id of st.faces) {
    if (st.prev.has(id)) continue;
    const had = this.comp.art.get(id);
    st.prev.set(id, had && had.t ? JSON.parse(JSON.stringify(had.t)) : null);
    st.hadArt.set(id, !!had);
  }
  // (the pattern's middle and reach, for covering and for repeats)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of st.lay.values()) for (const [x, y] of o.poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  st.pc = [(x0 + x1) / 2, (y0 + y1) / 2];
  let R = 0;
  for (const o of st.lay.values()) for (const [x, y] of o.poly) R = Math.max(R, Math.hypot(x - st.pc[0], y - st.pc[1]));
  st.R = R;
};

// Size and place the material: a print covers the pattern; a repeat starts
// at its repeat size, baked to cover the pattern at any turn.
W.texFit = async function (first = false) {
  const st = this.imgPlace;
  const pts = [];
  for (const o of st.lay.values()) pts.push(...o.poly);
  const co = Math.cos(st.th), si = Math.sin(st.th);
  if (st.mat.kind === 'swatch' && swatch(st.mat.key).repeat) {
    const ui = this.texUI();
    const mm = ui.mm[st.mat.key] || swatch(st.mat.key).mm;
    ui.mm[st.mat.key] = mm;
    st.rep = { tile: mm / 1000, n: 0, px: 0 };
    if (first) st.c = st.pc.slice();
    await this.texBake();
    return;
  }
  st.rep = null;
  st.tex = st.mat.tex;
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const [x, y] of pts) { const a = x * co + y * si, b = -x * si + y * co; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
  const am = (a0 + a1) / 2, bm = (b0 + b1) / 2;
  st.c = [am * co - bm * si, am * si + bm * co];
  st.s = Math.max((a1 - a0) / st.tex.w, (b1 - b0) / st.tex.h) * 1.001;
  st.s0 = st.s;
};

// A repeating material as one image of whole tiles, wide enough to cover the
// pattern round its middle at any turn.
W.texBake = function () {
  const st = this.imgPlace;
  if (!st || !st.rep) return Promise.resolve();
  if (st.baking) { st.bakeAgain = true; return st.baking; }
  const tiles = (tile) => Math.max(3, Math.min(63, 2 * Math.ceil((st.R + 1.5 * tile) / tile) + 1));
  // the repeat size wanted now: from the scale while adjusting (a pinch or
  // the slider may change it during a bake), else as chosen
  const want = () => Math.max(1e-4, st.rep.px ? st.s * st.rep.px : st.rep.tile);
  const run = async () => {
    do {
      st.bakeAgain = false;
      const rep = st.rep, key = st.mat.key;
      const n = tiles(want());
      const px = Math.max(16, Math.min(256, Math.floor(TEX_SIDE / n)));
      const cv = tiled(key, n, n, px);
      const blob = await toBlob(cv, 'image/jpeg', 0.9);
      cv.width = 0; cv.height = 0;
      const r = await texPut(new Uint8Array(await blob.arrayBuffer()), 'image/jpeg', `${swatch(key).name} ×${n}`);
      if (this.imgPlace !== st || !st.rep) return;
      if (st.rep !== rep || st.mat.key !== key) { st.bakeAgain = true; continue; }   // (another material meanwhile)
      const tile = want();
      st.tex = { id: r.id, w: n * px, h: n * px, stored: r.stored, name: swatch(st.mat.key).name };
      Object.assign(st.rep, { tile, n, px });
      st.s = tile / px;
      st.s0 = st.s;
      if (st.stage === 'adjust') this.imgApply();
      const need = tiles(tile);
      if (need > n || need < n - 8) st.bakeAgain = true;   // (the size changed while baking)
    } while (st.bakeAgain && this.imgPlace === st);
  };
  st.baking = run().finally(() => { st.baking = null; });
  return st.baking;
};

// Rebake soon when the tiles no longer cover the pattern (after a pinch or a
// smaller repeat), or are many more than needed.
W.texBakeSoon = function () {
  const st = this.imgPlace;
  if (!st || !st.rep || !st.rep.n) return;
  const tile = st.s * st.rep.px;
  const need = 2 * Math.ceil((st.R + 1.5 * tile) / tile) + 1;
  if (need <= st.rep.n && need >= st.rep.n - 8) return;
  clearTimeout(st.bakeT);
  st.bakeT = setTimeout(() => {
    if (this.imgPlace !== st || st.stage !== 'adjust') return;
    this.texBake();
  }, 220);
};

// The material moved to its next whole tile nearest the pattern's middle
// (a repeat looks the same; the baked image then always covers).
W.texWrap = function () {
  const st = this.imgPlace;
  if (!st.rep || !st.rep.px) return;
  const tile = st.s * st.rep.px;
  const co = Math.cos(st.th), si = Math.sin(st.th);
  const dx = st.c[0] - st.pc[0], dy = st.c[1] - st.pc[1];
  let a = dx * co + dy * si, b = -dx * si + dy * co;
  a -= tile * Math.round(a / tile);
  b -= tile * Math.round(b / tile);
  st.c = [st.pc[0] + a * co - b * si, st.pc[1] + a * si + b * co];
};

// Another material while adjusting: same place and turn.
W.texSwap = async function (sel) {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust') return;
  const keep = { c: st.c.slice(), th: st.th };
  let tex = null;
  try { tex = sel.kind === 'photo' ? sel.tex : swatch(sel.key).repeat ? null : await swatchPrint(sel.key); } catch { return; }
  if (this.imgPlace !== st) return;
  st.mat = sel.kind === 'photo' ? { kind: 'photo', tex } : { kind: 'swatch', key: sel.key, tex };
  await this.texFit(false);
  if (this.imgPlace !== st) return;
  if (!st.rep) { st.th = keep.th; }
  this.imgApply();
  this.app.notify?.();
};

// Another scope while adjusting: faces leaving it are as they were.
W.texRescope = async function (scope) {
  const st = this.imgPlace;
  st.scope = scope;
  const old = new Set(st.faces);
  this.texLayout();
  const now = new Set(st.faces);
  const back = [...old].filter((id) => !now.has(id));
  for (const id of back) this.texRestoreFace(id);
  if (back.length) { this.comp.artRev++; this.artSync(back); }
  if (st.rep) { await this.texBake(); if (this.imgPlace !== st) return; }
  this.imgApply(true);
  this.imgOutline();
  const P = this.shell.panelById.get(st.pid);
  if (scope === 'piece' && st.faces.length === 1) this.app.toast(`P${P.no} is not merged with another panel, so Piece is this face alone (merge panels in Cut & Join first).`, 5000);
  this.app.notify?.();
};

W.texRestoreFace = function (id) {
  const st = this.imgPlace;
  const a = this.comp.art.get(id);
  if (!a) return;
  const prev = st.prev.get(id);
  if (prev) a.t = prev; else delete a.t;
  if (!st.hadArt.get(id) && this.artEmpty(a)) this.comp.art.delete(id);
};

// The material's map: image pixels (0..1) to the pattern.
W.texPatternMat = function () {
  const st = this.imgPlace;
  const Wd = st.s * st.tex.w, Hd = st.s * st.tex.h;
  const c = Math.cos(st.th), s = Math.sin(st.th), m = st.mir;
  return [m * Wd * c, m * Wd * s, Hd * s, -Hd * c, st.c[0] - 0.5 * m * Wd * c - 0.5 * Hd * s, st.c[1] - 0.5 * m * Wd * s + 0.5 * Hd * c];
};

// Each face of the scope gets its part of the material.
const apply0 = W.imgApply;
W.imgApply = function (first = false) {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust') return;
  if (!st.lay) return apply0.call(this, first);
  if (!st.tex) return;
  if (st.rep) { this.texWrap(); this.texBakeSoon(); }
  const Tp = this.texPatternMat();
  const ids = [];
  const cl = (x) => Math.min(1, Math.max(0, x));
  for (const [P, o] of st.lay) {
    if (this.shell.panelById.get(P.id) !== P) continue;
    const Gi = inv(o.G);
    if (!Gi) continue;
    const Tv = mul(Gi, Tp);
    const fr = frameOf(P.verts, P.normal);
    const a = this.artEnsure(P.id);
    const Ts = mul(inv(viewMat(a, fr)) || [1, 0, 0, 1, 0, 0], Tv);
    const Ti = inv(Tv);
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    if (Ti) for (const [u, v] of fr.uv) { const [x, y] = apply(Ti, u, v); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    a.t = { id: st.tex.id, T: Ts, b: [cl(x0), cl(y0), cl(x1), cl(y1)], d: 1 / st.s };
    ids.push(P.id);
  }
  this.comp.artRev++;
  this.artSync(ids, { live: !first });
};

// Live drawing of several faces at once: each its own reused canvas.
const sync0 = W.artSync;
W.artSync = function (ids = null, opts = {}) {
  if (!opts.live || !this.texLives || !ids || ids.length < 2) return sync0.call(this, ids, opts);
  const keep = this.artLive;
  try {
    for (const id of ids) {
      this.artLive = this.texLives.get(id) || null;
      sync0.call(this, [id], opts);
      if (this.artLive && this.artLive.id === id) this.texLives.set(id, this.artLive);
    }
  } finally { this.artLive = keep; }
};
W.texLivesEnd = function () {
  if (!this.texLives) return;
  for (const l of this.texLives.values()) if (l.tex !== this.artLive?.tex) l.tex.dispose();
  this.texLives = null;
};

// Where a screen point lies on the pattern: the face under it (of the
// scope), or the plane of the face last under a finger.
const uv0 = W.imgUV;
W.imgUV = function (x, y) {
  const st = this.imgPlace;
  if (!st || !st.lay) return uv0.call(this, x, y);
  const el = this.app.renderer.domElement, r = el.getBoundingClientRect();
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.app.camera);
  const ray = rc.ray;
  const hit = this.pick ? this.pick(ray) : null;
  let P = hit && hit.panel && st.lay.has(hit.panel) ? hit.panel : null;
  const on = !!P;
  if (P) st.uvFace = P.id;
  else P = this.shell.panelById.get(st.uvFace) || this.shell.panelById.get(st.pid);
  const m = P && this.meshes.get(P);
  const o = P && st.lay.get(P);
  if (!m || !o) return null;
  m.group.updateWorldMatrix(true, false);
  const iv = m.group.matrixWorld.clone().invert();
  const org = ray.origin.clone().applyMatrix4(iv);
  const d = ray.origin.clone().add(ray.direction).applyMatrix4(iv).sub(org).normalize();
  const den = d.dot(P.normal);
  if (Math.abs(den) < 1e-6) return null;
  const t = P.verts[0].clone().sub(org).dot(P.normal) / den;
  const q = org.addScaledVector(d, t);
  const fr = frameOf(P.verts, P.normal);
  const w = q.sub(fr.O);
  const [u, v] = apply(o.G, w.dot(fr.ux), w.dot(fr.vy));
  return { u, v, on };
};

// The dashed outline round the scope's outer boundary (a closed object has
// none: the material itself shows what is being placed).
const outline0 = W.imgOutline;
W.imgOutline = function (clear = false) {
  if (this.texLines) { for (const g of this.texLines) { g.parent?.remove(g); g.traverse((o) => o.geometry && o.geometry.dispose()); } this.texLines = null; }
  const st = this.imgPlace;
  if (!st || !st.lay) return outline0.call(this, clear);
  outline0.call(this, true);
  if (clear || st.stage !== 'adjust') return;
  const sh = this.shell;
  const set = new Set(st.lay.keys());
  const dw = st.dw || this.edgeLen * 0.02;
  const dl = Math.max(dw * 2.6, this.edgeLen * 0.05);
  const mats = W.texDashMats || (W.texDashMats = ['#f0b44c', '#15151c'].map((color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -12, toneMapped: false })));
  this.texLines = [];
  for (const P of set) {
    const m = this.meshes.get(P);
    if (!m) continue;
    const w = P.verts, n = w.length, nn = P.normal.clone().normalize();
    const cen = w.reduce((acc, v) => acc.add(v), new THREE.Vector3()).divideScalar(n);
    const pos = [[], []];
    for (let i = 0; i < n; i++) {
      const e = P.edges[i];
      const Q = e && e.shared ? sh.other(e, P) : null;
      if (Q && set.has(Q) && (st.scope === 'piece' ? e.pm : sh.intact(e))) continue;
      const a0 = w[i], b0 = w[(i + 1) % n];
      const ed = b0.clone().sub(a0), L = ed.length();
      if (L < 1e-9) continue;
      const k = new THREE.Vector3().crossVectors(nn, ed).normalize();
      if (k.dot(cen.clone().sub(a0)) < 0) k.negate();
      const cnt = Math.max(2, Math.round(L / dl));
      for (let j = 0; j < cnt; j++) {
        const p0 = a0.clone().addScaledVector(ed, j / cnt), p1 = a0.clone().addScaledVector(ed, (j + 1) / cnt);
        const q0 = p0.clone().addScaledVector(k, dw), q1 = p1.clone().addScaledVector(k, dw);
        pos[j % 2].push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, q1.x, q1.y, q1.z, p0.x, p0.y, p0.z, q1.x, q1.y, q1.z, q0.x, q0.y, q0.z);
      }
    }
    if (!pos[0].length) continue;
    const grp = new THREE.Group();
    pos.forEach((arr, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const mesh = new THREE.Mesh(g, mats[i]);
      mesh.renderOrder = 9; mesh.raycast = () => {};
      grp.add(mesh);
    });
    grp.userData.ui = true;
    m.group.add(grp);
    this.texLines.push(grp);
  }
};

// Placed: one Undo step; the material stays chosen for the next tap.
const confirm0 = W.imgConfirm;
W.imgConfirm = function () {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust' || !st.lay) return confirm0.call(this);
  clearTimeout(st.bakeT);
  this.imgApply(true);
  this.texLivesEnd();
  this.pushHistory(st.before);
  this.imgOutline(true);
  this.imgPlace = { stage: 'face' };
  this.artTouch(st.faces);
  const P = this.shell.panelById.get(st.pid);
  const names = st.faces.map((id) => this.shell.panelById.get(id)).filter(Boolean).map((p) => `P${p.no}`);
  const what = st.mat.kind === 'photo' ? 'Your photo' : swatch(st.mat.key).name;
  const kept = st.tex.stored ? '' : ' (this browser would not keep the image: it shows until the page is closed)';
  const where = st.faces.length > 1 ? `across ${names.join(', ')} (${SCOPES[st.scope]})` : `on ${P ? `P${P.no}` : 'the face'}`;
  this.app.toast(`${what} placed ${where}. Undo takes it back.${kept}`, 3500);
  const size = st.rep ? `repeat ${Math.round(st.s * st.rep.px * 1000)} mm` : `${Math.round(st.s * st.tex.w * 1000)} × ${Math.round(st.s * st.tex.h * 1000)} mm`;
  this.app.ui2?.logDetail?.(`Texture ${where}: ${what}, ${size}, turned ${Math.round((((st.th * 180) / Math.PI) % 360 + 360) % 360)}°${st.mir < 0 ? ', placed from the back of the paper' : ''}. Undo takes it back.`);
  this.app.notify?.();
};

// Not placed: every face as it was.
const cancel0 = W.imgCancel;
W.imgCancel = function (quiet = false) {
  const st = this.imgPlace;
  if (!st || st.stage !== 'adjust' || !st.lay) {
    if (st && st.stage === 'loading') { this.imgPlace = { stage: 'face' }; this.app.notify?.(); return true; }
    return cancel0.call(this, quiet);
  }
  clearTimeout(st.bakeT);
  st.bakeJob = null;
  for (const id of st.faces) this.texRestoreFace(id);
  this.comp.artRev++;
  this.texLivesEnd();
  this.imgOutline(true);
  this.artSync(st.faces);
  this.imgPlace = { stage: 'face' };
  if (!quiet) this.app.toast('Texture not placed: everything is as it was.', 2500);
  this.app.notify?.();
  return true;
};

W.imgHint = function () {
  const st = this.imgPlace;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const on = st && st.faces && st.faces.length > 1 ? (st.scope === 'piece' ? 'the piece' : 'the object') : 'the face';
  return touch ? `Drag on ${on} to move · pinch to scale · twist to turn · tap empty space to place` : `Drag on ${on} to move · wheel to scale · Shift+wheel to turn · click empty space to place`;
};

// ------------------------------------------------------------ taps

// Choosing a target: with a material chosen, a tap on a face places it on
// the face, its piece or its object; without one, a face opens the photo
// picker as before.
const tap0 = W.tap;
W.tap = function (ptr) {
  const st = this.imgPlace;
  if (st && (st.stage === 'face' || st.stage === 'pick')) {
    const sel = this.texUI().sel;
    const hit = ptr && ptr.pick ? ptr.pick() : null;
    if (sel && hit && hit.panel && this.meshes.get(hit.panel)) { this.texBegin(hit.panel, sel); return; }
  }
  if (st && st.stage === 'loading') return;
  return tap0.call(this, ptr);
};

// ------------------------------------------------------------ the panel (DOM)

const PHOTO_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-5 4 4 3-3 4 4"/></svg>';
const mmOf = (v) => Math.round(5 * Math.pow(60, v / 100));
const vOf = (mm) => Math.round((100 * Math.log(Math.max(5, mm) / 5)) / Math.log(60));

W.texBuildPanel = function () {
  const pop = document.getElementById('wsTexPop');
  if (!pop || pop.dataset.built) return pop;
  pop.dataset.built = '1';
  const ws = this;
  const scope = document.createElement('div');
  scope.className = 'tx-scope';
  scope.setAttribute('role', 'radiogroup');
  scope.setAttribute('aria-label', 'Texture scope');
  for (const [k, name] of Object.entries(SCOPES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.scope = k; b.textContent = name;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => ws.texSetScope(k));
    scope.append(b);
  }
  const chip = document.createElement('button');
  chip.type = 'button'; chip.className = 'tx-chip';
  chip.addEventListener('click', () => { ws.texUI().open = !ws.texUI().open; ws.app.notify?.(); });
  const grid = document.createElement('div');
  grid.className = 'tx-grid';
  for (const s of SWATCHES) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tx-sw'; b.dataset.sw = s.key;
    b.setAttribute('aria-label', s.name);
    b.style.backgroundImage = `url(${swatchThumb(s.key, 96)})`;
    b.addEventListener('click', () => ws.texChoose({ kind: 'swatch', key: s.key }));
    grid.append(b);
  }
  const ph = document.createElement('button');
  ph.type = 'button'; ph.className = 'tx-sw tx-photo'; ph.dataset.sw = 'photo';
  ph.setAttribute('aria-label', 'Your photo');
  ph.innerHTML = PHOTO_ICON;
  ph.addEventListener('click', () => ws.texPhoto());
  grid.append(ph);
  const name = document.createElement('div');
  name.className = 'tx-name';
  const rep = document.createElement('label');
  rep.className = 'tx-rep';
  rep.innerHTML = '<span>Repeat</span><input type="range" min="0" max="100" step="1" aria-label="Repeat size"><output></output>';
  const range = rep.querySelector('input');
  range.addEventListener('input', () => ws.texRepeat(mmOf(+range.value)));
  const say = document.createElement('div');
  say.className = 'tx-say';
  pop.replaceChildren(scope, chip, grid, name, rep, say);
  // (the panel's own taps do nothing on the model)
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  return pop;
};

W.texRender = function () {
  const pop = document.getElementById('wsTexPop');
  if (!pop) return;
  const st = this.imgPlace;
  if (!st) { if (!pop.hidden) pop.hidden = true; return; }
  this.texBuildPanel();
  const ui = this.texUI();
  const adjusting = st.stage === 'adjust';
  const scope = adjusting ? st.scope : ui.scope;
  for (const b of pop.querySelectorAll('.tx-scope button')) {
    const on = String(b.dataset.scope === scope);
    if (b.getAttribute('aria-checked') !== on) b.setAttribute('aria-checked', on);
  }
  const sel = adjusting ? (st.mat.kind === 'photo' ? { kind: 'photo' } : { kind: 'swatch', key: st.mat.key }) : ui.sel;
  for (const b of pop.querySelectorAll('.tx-sw')) {
    const on = String(!!sel && (sel.kind === 'photo' ? b.dataset.sw === 'photo' : b.dataset.sw === sel.key));
    if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
  }
  const label = sel ? (sel.kind === 'photo' ? 'Your photo' : swatch(sel.key).name) : 'Choose a material';
  // (while adjusting on a small screen, the swatches fold into a chip)
  const small = innerWidth < 700 || innerHeight < 560;
  const fold = adjusting && small && !ui.open;
  pop.classList.toggle('folded', fold);
  const chip = pop.querySelector('.tx-chip');
  chip.hidden = !(adjusting && small);
  chip.textContent = fold ? `${label} ▸` : `${label} ▾`;
  pop.querySelector('.tx-name').textContent = label;
  const key = sel && sel.kind === 'swatch' ? sel.key : null;
  const rep = pop.querySelector('.tx-rep');
  const repeat = !!key && swatch(key).repeat;
  rep.hidden = !repeat;
  if (repeat) {
    const mm = adjusting && st.rep && st.rep.px ? Math.round(st.s * st.rep.px * 1000) : ui.mm[key] || swatch(key).mm;
    const range = rep.querySelector('input');
    if (document.activeElement !== range) range.value = String(vOf(mm));
    rep.querySelector('output').textContent = `${mm} mm`;
  }
  const say = st.stage === 'loading' ? 'Preparing…' : adjusting ? this.imgHint() : sel ? `Tap the ${scope === 'face' ? 'face' : scope} for it` : 'Then tap the model.';
  const sayEl = pop.querySelector('.tx-say');
  if (sayEl.textContent !== say) sayEl.textContent = say;
  if (pop.hidden) pop.hidden = false;
  // beside the image button; on a phone, at the bottom between Undo and
  // Info, clear of the model in the middle
  const box = document.getElementById('wsImage');
  const undo = document.getElementById('wsUndoRow'), info = document.getElementById('wsInfoBtn');
  let left, top, width = '';
  const p = pop.getBoundingClientRect();
  if (innerWidth < 700 && undo && info) {
    const u = undo.getBoundingClientRect(), i = info.getBoundingClientRect();
    left = u.right + 8;
    const room = Math.max(170, Math.min(196, i.left - 8 - left));
    width = `${Math.round(room)}px`;
    top = Math.max(8, u.bottom - p.height);
  } else if (box) {
    const r = box.getBoundingClientRect();
    left = Math.max(8, Math.min(r.right + 8, innerWidth - p.width - 8));
    top = Math.max(8, Math.min(r.top - 6, innerHeight - p.height - 8));
  }
  if (left !== undefined) {
    const L = `${Math.round(left)}px`, Tp = `${Math.round(top)}px`;
    if (pop.style.width !== width) pop.style.width = width;
    if (pop.style.left !== L) pop.style.left = L;
    if (pop.style.top !== Tp) pop.style.top = Tp;
  }
};
