// Timelapse: a quiet record of how the model was built, for Export →
// Timelapse (tlvideo.js turns it into a video).
//
// While you work it keeps:
// - the model as it changes (each face's shape, place, colour and artwork),
//   about 15 times a second while something moves and nothing while it is
//   still, so a fold, a drag or a blocked attempt replays as it happened;
// - the tools you tap (their toolbar button) and the toolbar's state;
// - the round control at the left as it shows at each moment: the tool's
//   switch (icon, on or off, the layout fraction), Brush's size and colour,
//   and the drags on it (the size circle, a lift) as they happen;
// - the controls as they look at each moment: buttons greyed out (Undo with
//   nothing to undo), the project's name and whether it is unsaved;
// - Scenery: the panel opening and closing, each choice tapped in it, and
//   the scene as it was (theme, work surface, scene view, sound), so the
//   video changes its scenery when you did;
// - Undo and Redo;
// - the messages that reach Info (the captions);
// - where the camera looks;
// - the copies drawn over the model while you decide: the green (or red)
//   Mirror copy, the blue preview of the other form, the green copy of a
//   solid being joined. Each is kept as plain triangles and lines when it
//   appears, moves or turns, and an empty entry when it goes (hidden,
//   cancelled or placed).
// Faces that did not change share their entry with the sample before, so a
// long session stays small. New, Open and Import start a new record (from
// the model they bring).

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import './art.js';
import { WorkspaceUI, briefOf } from '../ui2.js';

const W = SolidsWorkspace.prototype;
// (panel colours that only follow the pointer, or say nothing)
const QUIET_STATES = new Set(['none', 'hover', 'moving']);
const SAMPLE_MS = 66;
const MAX_SAMPLES = 30000;
const MAX_EVENTS = 6000;

const m4 = new THREE.Matrix4(), m4b = new THREE.Matrix4(), m4c = new THREE.Matrix4();
const v3 = new THREE.Vector3(), v3b = new THREE.Vector3();

// The copies drawn over the model (each is rebuilt when it moves or turns).
const GHOSTS = [
  ['mirror', (ws) => ws.mirrorGhost],
  ['preview', (ws) => ws.pvGroup],
  ['join', (ws) => ws.joinGhostObj],
  ['join', (ws) => ws.cjGhostObj],
  ['join', (ws) => ws.palm && ws.palm.ghost],
  ['join', (ws) => ws.palm && ws.palm.band],
  ['join', (ws) => ws.palm && ws.palm.bandA],
];
const shown = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };

// Which copies show now, by identity (cheap: no geometry read).
function ghostSig(ws) {
  let sig = '';
  for (const [kind, get] of GHOSTS) {
    const g = get(ws);
    if (!g || !g.parent || !shown(g)) continue;
    let n = 0;
    g.traverseVisible(() => { n++; });
    sig += `${kind}:${g.uuid}:${n};`;
  }
  return sig;
}

const sameArr = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
const sameItem = (a, b) => a.t === b.t && a.c === b.c && a.o === b.o && a.dt === b.dt && a.ro === b.ro && a.lit === b.lit && sameArr(a.pos, b.pos) && sameArr(a.idx, b.idx);
const sameEntry = (a, b) => a.k === b.k && a.items.length === b.items.length && a.items.every((x, i) => sameItem(x, b.items[i]));

// Their triangles and lines in the shell's frame, colours as drawn (a copy
// redrawn just as it was keeps its entry: prev).
function ghostCapture(ws, prev) {
  const out = [];
  ws.shellGroup.updateWorldMatrix(true, false);
  m4b.copy(ws.shellGroup.matrixWorld).invert();
  for (const [kind, get] of GHOSTS) {
    const g = get(ws);
    if (!g || !g.parent || !shown(g)) continue;
    g.updateWorldMatrix(true, true);
    const items = [];
    g.traverseVisible((o) => {
      if (!(o.isMesh || o.isLineSegments) || !o.geometry) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      // (artwork on the preview is left out: its pictures are the model's)
      if (!mat || mat.map || !mat.color) return;
      const pa = o.geometry.getAttribute('position');
      if (!pa || !pa.count) return;
      m4c.multiplyMatrices(m4b, o.matrixWorld);
      const pos = new Float32Array(pa.count * 3);
      for (let i = 0; i < pa.count; i++) {
        v3.fromBufferAttribute(pa, i).applyMatrix4(m4c);
        pos[3 * i] = v3.x; pos[3 * i + 1] = v3.y; pos[3 * i + 2] = v3.z;
      }
      const ix = o.geometry.index;
      items.push({
        t: o.isMesh ? 'mesh' : 'line', c: `#${mat.color.getHexString()}`, o: mat.transparent ? mat.opacity : 1,
        dt: mat.depthTest !== false, ro: o.renderOrder || 0, lit: !!(o.isMesh && !mat.isMeshBasicMaterial),
        pos, idx: ix ? Uint32Array.from(ix.array) : null,
      });
    });
    if (!items.length) continue;
    const e = { k: kind, items };
    const was = prev && prev[out.length];
    out.push(was && sameEntry(was, e) ? was : e);
  }
  if (!out.length) return null;
  return prev && prev.length === out.length && out.every((e, i) => e === prev[i]) ? prev : out;
}

const differs = (a, b, eps = 1e-6) => {
  for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > eps) return true;
  return false;
};
// a cheap fingerprint of a face's rest corners (the full key only when it changes)
const vhash = (verts) => {
  let h = verts.length * 1000.5;
  verts.forEach((v, i) => { h += v.x * (1.31 + i * 0.71) + v.y * (2.17 + i * 0.53) + v.z * (3.07 + i * 0.37); });
  return h;
};
const vkey = (p) => p.verts.map((v) => `${Math.round(v.x * 1e6)},${Math.round(v.y * 1e6)},${Math.round(v.z * 1e6)}`).join(';');

// The toolbars the video shows, and the bars whose buttons count as tools.
export const TL_BARS = ['wsLeft', 'wsRight', 'wsTop', 'wsTopRight'];
const TAP_AREAS = '#wsLeft, #wsRight, #wsTop, #wsGhostBar, #wsSceneBar, #wsSceneryPanel, #wsPickerPanel, #wsInkPop, #wsUndoRow, #wsPlaceOpts, #pvAltBar, #pvAltBtn, #actBar';
// (the groups of the Scenery panel, and how a choice in each is named)
const SC_KINDS = [['theme', 'Theme'], ['surface', 'Surface'], ['env', 'Scene view'], ['sound', 'Sound']];
const MINOR = /^(Placement off|Tool put down|.{1,30} put away|(Edit|Fold|Delete|Move|Rotate|Cut & Join|Mirror|Brush|Fill|Lift) off)\b/;

// A toolbar button's key: the same at record time and when the video draws
// the toolbar.
export function tlKey(b) {
  if (!b) return null;
  if (b.dataset && b.dataset.mtool) return `mt:${b.dataset.mtool}`;
  return b.id || null;
}
const labelOf = (b) => {
  const sr = b.querySelector && b.querySelector('.sr');
  const t = b.getAttribute('aria-label') || (sr && sr.textContent) || (b.title || '').split(':')[0] || b.textContent || '';
  return t.replace(/\s+/g, ' ').trim().slice(0, 40);
};
// (the icon shown: a button can hold more than one)
const iconOf = (b) => {
  if (!b.querySelectorAll) return null;
  const svgs = [...b.querySelectorAll('svg')];
  const svg = svgs.find((s) => getComputedStyle(s).display !== 'none') || svgs[0];
  const u = svg && svg.querySelector('use');
  return u ? (u.getAttribute('href') || '').replace(/^#/, '') : null;
};

W.tlReset = function () {
  const keep = this.tl && this.tl.off;
  this.tl = {
    t0: performance.now(), started: Date.now(), samples: [], events: [],
    last: new Map(), vdict: new Map(), vlist: [], art: new Map(), G: null, cam: null, bar: null, barKey: '', lastAt: -1e9, off: !!keep,
  };
  this.tlArtAll();
  this.tlSample(true);
};

// The artwork of every face, as it is now.
W.tlArtAll = function () {
  if (!this.tl) return;
  this.tl.art.clear();
  for (const [id] of this.comp.art) this.tlArtNote(id);
};

// One face's artwork now (shared with the entry before when nothing changed).
W.tlArtNote = function (id) {
  const tl = this.tl;
  const a = this.comp.art.get(id);
  if (!a || this.artEmpty(a)) { tl.art.delete(id); return; }
  const f = this.artFace(id);
  if (!f) { tl.art.delete(id); return; }
  const fr = f.frame;
  const prev = tl.art.get(id);
  const uvSame = prev && prev.fr.uv.length === fr.uv.length && prev.fr.uv.every((q, i) => Math.abs(q[0] - fr.uv[i][0]) < 1e-7 && Math.abs(q[1] - fr.uv[i][1]) < 1e-7);
  const g = a.g || [];
  if (prev && uvSame && prev.a.f === a.f && prev.a.fo === a.fo && prev.a.t === a.t && prev.a.r === a.r && prev.a.ref[0] === a.ref[0] && prev.a.ref[1] === a.ref[1]
    && prev.a.s.length === a.s.length && prev.a.s.every((s, i) => s === a.s[i]) && prev.a.g.length === g.length && prev.a.g.every((x, i) => x === g[i])) return;
  // (strokes and regions are never changed once made: a shallow copy keeps them)
  tl.art.set(id, {
    a: { f: a.f, fo: a.fo, ...(a.t ? { t: a.t } : {}), r: a.r || 0, ref: a.ref.slice(), s: a.s.slice(), g: g.slice() },
    fr: { uv: fr.uv.map((q) => [q[0], q[1]]), u0: fr.u0, u1: fr.u1, v0: fr.v0, v1: fr.v1, w: fr.w, h: fr.h },
  });
};

// The toolbar's state: which buttons are on, the pickers' icons, which are
// greyed out, and the project's name (and whether it is unsaved).
W.tlBarState = function () {
  if (typeof document === 'undefined') return '';
  const on = [], dis = [];
  for (const b of document.querySelectorAll('#wsLeft [aria-pressed="true"], #wsRight [aria-pressed="true"], #wsTop [aria-pressed="true"], #wsTopRight [aria-pressed="true"]')) { const k = tlKey(b); if (k) on.push(k); }
  for (const b of document.querySelectorAll('#wsLeft button:disabled, #wsRight button:disabled, #wsTop button:disabled, #wsTopRight button:disabled, #wsUndoRow button:disabled, #wsMenuBar button:disabled')) { const k = tlKey(b); if (k) dis.push(k); }
  const ic = ['wsPicker', 'wsPicker3d'].map((id) => { const b = document.getElementById(id); return b ? iconOf(b) : ''; });
  const nm = document.getElementById('wsName');
  const name = nm ? [...nm.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : '';
  const dirty = nm && nm.querySelector('.dirty') ? 1 : 0;
  return `${on.join(',')}|${ic.join(',')}|${dis.join(',')}|${encodeURIComponent(name)}|${dirty}`;
};

// The scene as it is: theme, work surface, scene view, sound, and whether
// the Scenery panel is open.
W.tlSceneState = function () {
  const app = this.app;
  if (!app) return '';
  const pnl = typeof document !== 'undefined' && document.getElementById('wsSceneryPanel');
  return `${app.themeKey || ''}|${(app.state && app.state.surface) || ''}|${(app.environments && app.environments.current) || ''}|${(app.sound && app.sound.mode) || 'silent'}|${pnl && !pnl.hidden ? 1 : 0}`;
};

// The round control at the left as it shows now: the tool's switch (its
// icon, on or off, the layout fraction, a lift being dragged), Brush's or
// Fill's colour circle (colour, opacity, brush size, the size circle while it
// is dragged) or the joystick (where its cap is). '' when none shows.
W.tlRoundState = function () {
  if (typeof document === 'undefined') return '';
  const vis = (el) => !!el && !el.hidden;
  const ink = document.getElementById('wsInk'), joy = document.getElementById('wsJoy'), mode = document.getElementById('wsMode');
  const d = this.state.draw;
  if (vis(ink) && d && d.on) {
    const c = d[d.tool] || {};
    const brush = d.tool === 'brush';
    return `ink|${brush ? 'b' : 'f'}|${c.c || ''}|${(+c.o || 0).toFixed(2)}|${brush && this.brushMM ? this.brushMM().toFixed(1) : ''}|${ink.classList.contains('sizing') ? 1 : 0}`;
  }
  if (vis(joy)) { const j = this.joyIn; return `joy|${j ? `${j.x.toFixed(2)},${j.y.toFixed(2)}` : '0.00,0.00'}`; }
  if (vis(mode)) {
    const u = mode.querySelector('use');
    const n = mode.querySelector('.ws-mode-n');
    const lift = mode.classList.contains('lifting') && this.joyIn ? this.joyIn.y.toFixed(2) : '';
    return `mode|${u ? (u.getAttribute('href') || '').replace(/^#/, '') : ''}|${mode.getAttribute('aria-pressed') === 'true' ? 1 : 0}|${(n && n.dataset.n) || ''}|${lift}`;
  }
  return '';
};
// (a round control being dragged: the brush size circle, a lift, the joystick)
const rdLive = (rd) => !!rd && ((rd.startsWith('ink|') && rd.endsWith('|1')) || (rd.startsWith('mode|') && !rd.endsWith('|')) || (rd.startsWith('joy|') && rd !== 'joy|0.00,0.00'));

// A sample of the model, the camera and the toolbar, if any of them changed.
// force: sample now, even within SAMPLE_MS of the last; and keep the sample
// even if nothing changed, unless onlyChanged.
W.tlSample = function (force = false, onlyChanged = false) {
  const tl = this.tl;
  if (!tl || tl.off || !this.app || !this.app.surface) return;
  const now = performance.now() - tl.t0;
  if (!force && now - tl.lastAt < SAMPLE_MS) return;
  const app = this.app;
  // The shell's place on the table (the view turn, a lift).
  this.shellGroup.updateWorldMatrix(true, false);
  app.surface.updateWorldMatrix(true, false);
  m4.copy(app.surface.matrixWorld).invert().multiply(this.shellGroup.matrixWorld);
  let geo = false;
  let G = tl.G;
  if (!G || differs(G, m4.elements)) { G = Float32Array.from(m4.elements); geo = true; }
  const P = [];
  const next = new Map();
  for (const p of this.shell.panels) {
    const prev = tl.last.get(p.id);
    const h = vhash(p.verts);
    let vk = prev && prev.h === h ? prev.vk : null, vi = vk ? prev.vi : -1;
    if (!vk) {
      vk = vkey(p);
      let e = tl.vdict.get(vk);
      if (!e) { e = { v: Float32Array.from(p.verts.flatMap((v) => [v.x, v.y, v.z])), n: [p.normal.x, p.normal.y, p.normal.z], i: tl.vlist.length }; tl.vdict.set(vk, e); tl.vlist.push(e); }
      vi = e.i;
    }
    const mi = this.meshes.get(p);
    const par = mi ? mi.parity : 0;
    const art = tl.art.get(p.id) || null;
    const same = prev && prev.vk === vk && prev.par === par && prev.type === p.type && prev.art === art && !differs(prev.M, p.M.elements);
    const ref = same ? prev : { id: p.id, vk, vi, h, par, type: p.type, M: Float32Array.from(p.M.elements), art };
    if (!same) geo = true;
    P.push(ref);
    next.set(p.id, ref);
  }
  if (next.size !== tl.last.size) geo = true;
  // The camera, on the table.
  v3.copy(app.camera.position); app.surface.worldToLocal(v3);
  v3b.copy(app.controls ? app.controls.target : new THREE.Vector3()); app.surface.worldToLocal(v3b);
  let cam = tl.cam;
  const c = [v3.x, v3.y, v3.z, v3b.x, v3b.y, v3b.z];
  const camMoved = !cam || c.some((x, i) => Math.abs(x - cam[i]) > 1e-4);
  if (camMoved) cam = Float32Array.from(c);
  const barKey = this.tlBarState();
  const barMoved = barKey !== tl.barKey;
  const rd = this.tlRoundState();
  const rdMoved = rd !== (tl.rd || '');
  const sc = this.tlSceneState();
  const scMoved = sc !== (tl.sc || '');
  // The panels shown in a colour that says something: red (in the way, an
  // issue), the green target, the selected one, a linked face.
  let mk = '';
  if (this.panelState) {
    const out = [];
    for (const p of this.shell.panels) { const st = this.panelState(p); if (st && !QUIET_STATES.has(st)) out.push(`${p.id}:${st}`); }
    mk = out.join(',');
  }
  const mkMoved = mk !== (tl.mk || '');
  // The copies over the model: read again only when one came, went or was redrawn.
  const sig = ghostSig(this);
  let ov = tl.ov || null, ovMoved = false;
  if (sig !== (tl.ovSig || '')) {
    const now2 = sig ? ghostCapture(this, ov) : null;
    if (now2 !== ov) { ov = now2; ovMoved = true; }
  }
  if ((!force || onlyChanged) && !geo && !camMoved && !barMoved && !mkMoved && !ovMoved && !rdMoved && !scMoved) { tl.lastAt = now; return; }
  const s = { t: now, P: geo || !tl.samples.length ? P : tl.samples[tl.samples.length - 1].P, G, cam, bar: barKey, mk, geo: geo && tl.samples.length > 0, ov, rd, sc };
  // (a copy that came, went, moved or turned plays like a change of the
  // model; so does a round control being dragged: the brush size, a lift)
  if (ovMoved && tl.samples.length) s.og = true;
  if (rdMoved && tl.samples.length && (rdLive(rd) || rdLive(tl.rd))) s.og = true;
  // (and so does a change of scenery, or the Scenery panel opening or closing)
  if (scMoved && tl.samples.length) s.og = true;
  tl.samples.push(s);
  tl.G = G; tl.cam = cam; tl.barKey = barKey; tl.mk = mk; tl.lastAt = now; tl.ovSig = sig; tl.ov = ov; tl.rd = rd; tl.sc = sc;
  if (geo) tl.last = next;
  if (tl.samples.length > MAX_SAMPLES) this.tlThin();
};

// A long session: drop every other sample in the middle of a movement of the
// model or of the view (the oldest half), keeping where each one starts and
// ends and every change of the toolbar.
W.tlThin = function () {
  const ss = this.tl.samples;
  const half = ss.length >> 1;
  const out = [];
  for (let i = 0; i < ss.length; i++) {
    const s = ss[i], a = ss[i - 1], b = ss[i + 1];
    const mid = i > 0 && i < half && i % 2 === 1 && b && b.t - a.t < 340 && s.bar === a.bar && s.mk === a.mk && s.sc === a.sc && (s.rd === a.rd || (rdLive(s.rd) && rdLive(a.rd) && rdLive(b.rd)))
      && (s.geo ? a.geo && b.geo : !b.geo)
      // (a copy that turns keeps every other position; one that comes or goes is kept)
      && (s.ov === a.ov || (a.ov && s.ov && b.ov && b.ov !== s.ov));
    if (!mid) out.push(s);
  }
  this.tl.samples = out;
};

W.tlEvent = function (e) {
  const tl = this.tl;
  if (!tl || tl.off) return;
  // (the model as it was when it happened)
  this.tlSample(true);
  e.t = performance.now() - tl.t0;
  tl.events.push(e);
  if (tl.events.length > MAX_EVENTS) tl.events.splice(0, tl.events.length - MAX_EVENTS);
};

// A tap on a toolbar button (or a pick from Shapes, 3D Objects, Colour).
W.tlTap = function (b) {
  if (!this.tl || this.tl.off || !b) return;
  let key = tlKey(b), label = labelOf(b), icon = iconOf(b);
  const pick = b.closest('#wsPickerPanel');
  const scn = b.closest('#wsSceneryPanel');
  if (scn) {
    // (a choice in the Scenery panel: lit where it sits in the panel)
    const kind = SC_KINDS.find(([k]) => b.dataset && b.dataset[k]);
    if (!kind) return;
    key = `sc:${kind[0]}:${b.dataset[kind[0]]}`;
    label = `${kind[1]}: ${((b.querySelector('.sc-t') || b).textContent || '').trim()}`;
    icon = null;
  } else if (b.id === 'wsScenery') {
    label = 'Scenery';
  } else if (pick) {
    key = this.app.ui2 && this.app.ui2.pickerKind === 'solid' ? 'wsPicker3d' : 'wsPicker';
    label = (b.textContent || '').trim() || label;
  } else if (b.closest('#wsInkPop')) {
    key = 'wsInk'; label = 'Colour'; icon = null;
  } else if (b.id === 'wsMode') {
    // (the switch as it will be: the tap is seen before it acts)
    if (performance.now() - ((this.app.ui2 && this.app.ui2.liftEnd) || -1e9) < 400) return;
    const k = this.roundKind?.(), next = !this.roundOn?.();
    const NAMES = {
      edit: next ? 'Edit with folds' : 'Earlier Edit',
      fold: next ? 'Fold: toward 3D' : 'Unfold: toward flat',
      delete: next ? 'Delete one face' : 'Normal deletion',
      move: next ? 'Turn and lift' : 'Slide',
      recess: next ? 'Guides on: midpoints' : 'Guides off',
      layouts: 'Next layout',
    };
    if (k && NAMES[k]) label = NAMES[k];
    if (k === 'fold') icon = next ? 't-foldup' : 't-unfold';
    if (k === 'move') icon = next ? 't-rotlift' : 't-slidemode';
  } else if (b.id === 'wsInk') {
    // (a drag on it sets the size or opacity: no tap)
    if (performance.now() - ((this.app.ui2 && this.app.ui2.inkDragEnd) || -1e9) < 450) return;
    label = 'Colour';
  }
  if (!key && !label) return;
  this.tlEvent({ k: 'tap', key, label, icon });
};

// ------------------------------------------------------------------ hooks

const update0 = W.update;
W.update = function (dt) {
  const r = update0.call(this, dt);
  if (!this.tl) this.tlReset();
  else this.tlSample(false);
  return r;
};

const artSync0 = W.artSync;
W.artSync = function (ids = null, opts = {}) {
  const r = artSync0.call(this, ids, opts);
  if (this.tl && !this.tl.off) {
    if (ids) for (const id of ids) this.tlArtNote(id);
    else this.tlArtAll();
  }
  return r;
};

for (const k of ['undo', 'redo']) {
  const f0 = W[k];
  W[k] = function (...args) {
    const could = k === 'undo' ? !!(this.history && this.history.length) : this.canRedo();
    if (could) this.tlEvent({ k });
    return f0.apply(this, args);
  };
}

// A new start: New, Open and Import record from the model they bring (Open
// puts the project's earlier record, if this browser kept one, before it).
for (const k of ['newProject', 'openProject', 'importProject']) {
  const f0 = W[k];
  W[k] = function (...args) {
    const r = f0.apply(this, args);
    if (r !== false) {
      this.tlReset();
      if (k === 'openProject' && this.project && this.project.id) {
        const tl = this.tl, id = this.project.id;
        recordFor(id).then((old) => { if (old && this.tl === tl) this.tlMerge(old); });
      }
    }
    return r;
  };
}

// ------------------------------------------------------ kept with a save
// Save keeps the record with the project in this browser (IndexedDB, beside
// the gallery), so a timelapse can cover every sitting: Open puts the earlier
// record before the new one. Delete removes it.

const DB = 'paper-fold-studio.timelapse', STORE = 'records';
let dbP = null;
function db() {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      const rq = indexedDB.open(DB, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
      rq.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
async function idb(mode, fn) {
  const d = await db();
  if (!d) return null;
  return new Promise((res) => {
    try {
      const tx = d.transaction(STORE, mode);
      const rq = fn(tx.objectStore(STORE));
      tx.oncomplete = () => res(rq && 'result' in rq ? rq.result : true);
      tx.onerror = () => res(null);
      tx.onabort = () => res(null);
    } catch { res(null); }
  });
}
const recordFor = (id) => (typeof indexedDB === 'undefined' ? Promise.resolve(null) : idb('readonly', (st) => st.get(id)));
// For backups (backup.js): read and write a project's record by id.
export const tlRecordGet = recordFor;
export const tlRecordPut = (id, rec) => (typeof indexedDB === 'undefined' ? Promise.resolve(null) : idb('readwrite', (st) => st.put(rec, id)));

W.tlKeep = function (id) {
  const tl = this.tl;
  if (!tl || !id || typeof indexedDB === 'undefined') return Promise.resolve(null);
  const vkeys = new Array(tl.vlist.length);
  for (const [vk, e] of tl.vdict) vkeys[e.i] = vk;
  const rec = { v: 1, started: tl.started, sittings: tl.sittings || 1, samples: tl.samples.slice(), events: tl.events.slice(), vlist: tl.vlist.map((e) => ({ v: e.v, n: e.n })), vkeys };
  return idb('readwrite', (st) => st.put(rec, id));
};

// An earlier record, before this one (it ends a moment before this began).
W.tlMerge = function (old) {
  const tl = this.tl;
  if (!tl || !old || !Array.isArray(old.samples) || !old.samples.length || !Array.isArray(old.vlist)) return;
  const shift = old.samples[old.samples.length - 1].t + 1500;
  const remap = old.vlist.map((e, i) => {
    const vk = (old.vkeys && old.vkeys[i]) || `old${i}:${Math.random()}`;
    let cur = tl.vdict.get(vk);
    if (!cur) { cur = { v: e.v, n: e.n, i: tl.vlist.length }; tl.vdict.set(vk, cur); tl.vlist.push(cur); }
    return cur.i;
  });
  const seen = new Set();
  for (const s of old.samples) {
    s.t -= shift;
    for (const r of s.P) if (!seen.has(r)) { seen.add(r); r.vi = remap[r.vi]; }
  }
  for (const e of old.events || []) e.t -= shift;
  tl.samples = old.samples.concat(tl.samples);
  tl.events = (old.events || []).concat(tl.events);
  tl.started = old.started || tl.started;
  tl.sittings = (old.sittings || 1) + 1;
};

const save0 = W.saveProject;
W.saveProject = function (...args) {
  const entry = save0.apply(this, args);
  if (entry && entry.id) this.tlKeep(entry.id);
  return entry;
};
const del0 = W.deleteProject;
W.deleteProject = function (id) {
  const r = del0.call(this, id);
  if (id && typeof indexedDB !== 'undefined') idb('readwrite', (st) => st.delete(id));
  return r;
};

// Every message in the workspace reaches Info here: the captions.
const note0 = WorkspaceUI.prototype.noteAction;
WorkspaceUI.prototype.noteAction = function (text, opts = {}) {
  const r = note0.call(this, text, opts);
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const ws = this.ws;
  const exporting = typeof document !== 'undefined' && document.getElementById('exportDialog') && !document.getElementById('exportDialog').hidden;
  if (t && ws && ws.tl && !ws.tl.off && !exporting) ws.tlEvent({ k: 'msg', text: t, brief: briefOf(t), attention: !!opts.attention, minor: MINOR.test(t) });
  return r;
};

// Taps on the toolbars (in the capture phase: before the tool acts, so the
// highlight comes first in the video).
if (typeof document !== 'undefined') {
  const onTap = (e) => {
    const ws = window.app && window.app.solids;
    if (!ws || !ws.tl || ws.tl.off || !document.body.classList.contains('ws')) return;
    const b = e.target && e.target.closest && e.target.closest('button, [role="button"], [role="application"]');
    if (!b || !b.closest(TAP_AREAS) || b.disabled) return;
    ws.tlTap(b);
  };
  document.addEventListener('click', onTap, true);
  // (the Lift joystick is dragged, not clicked)
  document.addEventListener('pointerdown', (e) => {
    if (e.target && e.target.closest && e.target.closest('#wsJoy')) onTap({ target: document.getElementById('wsJoy') });
  }, true);
}

// How much there is to replay (for the Export dialog).
W.tlSummary = function () {
  const tl = this.tl;
  if (!tl) return { changes: 0, taps: 0, seconds: 0 };
  let changes = 0;
  for (const s of tl.samples) if (s.geo || s.og) changes++;
  const taps = tl.events.filter((e) => e.k === 'tap').length;
  const last = tl.samples.length ? tl.samples[tl.samples.length - 1].t : 0;
  return { changes, taps, undo: tl.events.filter((e) => e.k === 'undo' || e.k === 'redo').length, msgs: tl.events.filter((e) => e.k === 'msg' && !e.minor).length, seconds: last / 1000, started: tl.started, sittings: tl.sittings || 1 };
};
