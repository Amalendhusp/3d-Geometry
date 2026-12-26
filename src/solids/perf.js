import { SolidsWorkspace } from './workspace.js';
import { maskCacheBytes } from './art.js';

// How long things take on this device, for Info: the last few actions
// (time to the first change you can see, time to completion) and Edit moves.
// Nothing here changes behaviour.

const W = SolidsWorkspace.prototype;

function log(ws, e) {
  (ws.perfLog || (ws.perfLog = [])).push(e);
  if (ws.perfLog.length > 8) ws.perfLog.shift();
}

function timed(name, label) {
  const f = W[name];
  W[name] = function (...a) {
    const t0 = performance.now();
    const r = f.apply(this, a);
    const sync = performance.now() - t0;
    if (this.anim) this.perfPending = { label, t0, sync, first: null };
    else { this.perfPending = null; log(this, { label, sync, total: sync }); }
    return r;
  };
}
timed('topUnfold', 'Unfold');
timed('topRefold', 'Refold');
timed('arrangeAll', 'Arrange');
timed('alternateNet', 'Alternate');
timed('setMode', 'Switch tab');

const update0 = W.update;
W.update = function (dt) {
  update0.call(this, dt);
  const p = this.perfPending;
  if (!p) return;
  const now = performance.now();
  if (p.first === null && this.anim) p.first = now - p.t0;
  if (!this.anim) { this.perfPending = null; log(this, { label: p.label, sync: p.sync, first: p.first, total: now - p.t0 }); }
};

// Edit moves: how long each took to work out.
const modifyTo0 = W.modifyTo;
W.modifyTo = function (job, d) {
  const t = performance.now();
  const r = modifyTo0.call(this, job, d);
  const ms = performance.now() - t;
  const s = job.perf || (job.perf = { n: 0, sum: 0, max: 0, first: ms });
  s.n++; s.sum += ms; s.max = Math.max(s.max, ms);
  this.perfEdit = { n: s.n, avg: s.sum / s.n, max: s.max, first: s.first, panels: this.shell.panels.length };
  return r;
};

// What the app itself holds for graphics, in MB (an estimate: browsers
// report neither graphics memory nor canvas memory), and what the browser
// does report about the device.
W.gfxMemory = function () {
  const r = this.app.renderer, gl = r.getContext();
  const MB = (b) => Math.round(b / 1048576);
  const cv = r.domElement;
  let gpu = 0, canvas = maskCacheBytes();
  // the 3D view's drawing buffer (colour, depth, and the smoothing samples)
  const at = gl.getContextAttributes ? gl.getContextAttributes() : null;
  const samples = at && at.antialias ? Math.max(1, gl.getParameter(gl.SAMPLES) || 4) : 0;
  gpu += cv.width * cv.height * (8 + samples * 8);
  const seen = new Set();
  const add = (t) => {
    if (!t || seen.has(t) || !t.isTexture) return;
    seen.add(t);
    const im = t.image;
    const w = (im && (im.width || im.videoWidth)) || 0, h = (im && (im.height || im.videoHeight)) || 0;
    const n = t.isCubeTexture ? 6 : 1;
    gpu += w * h * 4 * n * (t.generateMipmaps === false ? 1 : 1.33);
    if (im && im.getContext) canvas += w * h * 4;
  };
  this.app.scene.traverse((o) => {
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const mt of ms) for (const k of ['map', 'alphaMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'envMap']) add(mt[k]);
    if (o.isLight && o.shadow && o.shadow.map) gpu += o.shadow.map.width * o.shadow.map.height * 8;
  });
  add(this.app.scene.background); add(this.app.scene.environment);
  for (const c of [this.artTex, this.artMasks]) if (c) for (const t of c.values()) add(t);
  if (this.artLive) add(this.artLive.tex);
  const pt = this.app.paint;
  if (pt) for (const c of [pt.front && pt.front.canvas, pt.back && pt.back.canvas, pt.scratch]) if (c) canvas += c.width * c.height * 4;
  let dev = '';
  if (!gl.isContextLost()) try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
    dev = `drawing at ${Math.round(r.getPixelRatio() * 100) / 100}× (${cv.width} × ${cv.height} px), largest texture ${gl.getParameter(gl.MAX_TEXTURE_SIZE)} px${name ? `, graphics “${String(name).slice(0, 40)}”` : ''}${navigator.deviceMemory ? `, about ${navigator.deviceMemory} GB of memory` : ''}`;
  } catch { /* not reported */ }
  return { gpu: MB(gpu), canvas: MB(canvas), dev };
};

W.perfText = function () {
  const out = [];
  const p = this.app.perf;
  if (p) out.push(`Display ${p.fps || '…'} frames/s${p.level ? ` · reduced quality (${p.level === 1 ? 'no shadows' : 'no shadows, lower resolution'}) because frames were slow` : ''}`);
  const r = this.app.renderer;
  if (r) {
    const m = this.gfxMemory();
    out.push(`Graphics: ${r.info.programs ? r.info.programs.length : '?'} shaders, ${r.info.memory.textures} textures${p && p.pauses ? ` · ${p.pauses} pause${p.pauses > 1 ? 's' : ''} (a single long frame)` : ''}${this.app.glLost ? ` · the 3D view stopped ${this.app.glLost}× (the browser gave no reason)${this.app.glDown ? ', not back yet' : ', back again'}` : ''}`);
    out.push(`Memory in use, as this app counts it (browsers do not report it): about ${m.gpu} MB of graphics memory, ${m.canvas} MB of canvases`);
    if (m.dev) out.push(`This device: ${m.dev}`);
  }
  for (const e of (this.perfLog || []).slice(-4).reverse()) {
    out.push(`${e.label}: ${Math.round(e.sync)} ms to start${e.first != null ? `, first change after ${Math.round(e.first)} ms` : ''}${e.total - e.sync > 5 ? `, done in ${(e.total / 1000).toFixed(1)} s` : ''}`);
  }
  const ed = this.perfEdit;
  if (ed) out.push(`Last Edit drag (${ed.panels} panels): ${ed.n} moves, first ${Math.round(ed.first)} ms, average ${Math.round(ed.avg)} ms, slowest ${Math.round(ed.max)} ms`);
  return out;
};
