import { SolidsWorkspace } from './workspace.js';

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

W.perfText = function () {
  const out = [];
  const p = this.app.perf;
  if (p) out.push(`Display ${p.fps || '…'} frames/s${p.level ? ` · reduced quality (${p.level === 1 ? 'no shadows' : 'no shadows, lower resolution'}) because frames were slow` : ''}`);
  const r = this.app.renderer;
  if (r) out.push(`Graphics: ${r.info.programs ? r.info.programs.length : '?'} shaders, ${r.info.memory.textures} textures${p && p.pauses ? ` · ${p.pauses} pause${p.pauses > 1 ? 's' : ''} (a single long frame)` : ''}${this.app.glLost ? ` · the 3D view stopped ${this.app.glLost}× (graphics memory)${this.app.glDown ? ', not back yet' : ', back again'}` : ''}`);
  for (const e of (this.perfLog || []).slice(-4).reverse()) {
    out.push(`${e.label}: ${Math.round(e.sync)} ms to start${e.first != null ? `, first change after ${Math.round(e.first)} ms` : ''}${e.total - e.sync > 5 ? `, done in ${(e.total / 1000).toFixed(1)} s` : ''}`);
  }
  const ed = this.perfEdit;
  if (ed) out.push(`Last Edit drag (${ed.panels} panels): ${ed.n} moves, first ${Math.round(ed.first)} ms, average ${Math.round(ed.avg)} ms, slowest ${Math.round(ed.max)} ms`);
  return out;
};
