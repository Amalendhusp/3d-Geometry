// Export → Timelapse: the record kept by timelapse.js, replayed as a video.
//
// The model is replayed on the table (the same scenery, light and colours),
// face by face as it was, with the toolbars drawn over it the way they sit on
// this screen: a tool lights up when it was tapped, and what Info said shows
// as a glass caption below the model. The controls look as they did at each
// moment (greyed-out buttons, the project's name, the round control), and
// the scenery changes when it did: the Scenery panel opens, its choices
// light up as they were tapped, the theme, work surface and scene view
// change, and the panel closes again. Idle time is skipped, long movements
// are sped up (a ×N chip says so), and taps, captions and blocked attempts
// are held long enough to read. Out comes an H.264 MP4 (WebCodecs), or, where
// a browser cannot encode, what its recorder makes (MP4 or WebM).
//
// Its sound (opts.sound: Silent, Nature or Light dance, chosen in Export, not
// the workspace's) is rendered for the video's length and put in the file as
// AAC, or Opus where the browser has no AAC encoder. A browser that encodes
// video but not audio records with its recorder instead, to keep the sound.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { findH264, h264Writer, findAudio, encodeAudio, muxMP4, checkAudio } from './mp4mux.js';
import { tlKey } from './timelapse.js';
import { brushSampleShape } from '../ui2.js';
import { THEMES } from '../themes.js';

const W = SolidsWorkspace.prototype;

export const TL_FPS = 30;
const INTRO = 1.7, OUTRO = 2.8;            // seconds: the title, the finished model
const IDLE = 0.14;                         // what is left of a pause
const TAP_GAP = 0.95;                      // between two tool highlights
const TAP_LEAD = 0.6;                      // a highlight before the change it makes
const TAP_SHOW = 1.6;                      // how long a highlight stays (at most)
const JUMP = 0.45;                         // an instant change, eased over this
const SPAN = 100;                          // ms: a change after a pause takes this long
const RUN_GAP = 700;                       // ms: changes closer than this are one movement
const LIVE = 0.8;                          // a movement up to this long plays at its own pace
const RUN_MAX = 3;                         // and none takes longer than this
const LOOK = 1.5;                          // the camera frames what the next seconds show
const WASHI = '#f6f3ea', INK = '#181c38', SAFFRON = '#f0b44c', ALERT = '#ff6b5e';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (s) => s * s * (3 - 2 * s);

// ------------------------------------------------------------------ plan
// The video's clock (V, seconds) against the record's (R, ms): knots of a
// piecewise-linear map; where R stays put the model holds still.

export function tlPlan(tl) {
  const S = tl.samples;
  const E = tl.events.slice().sort((a, b) => a.t - b.t);
  // Movements: changes of the model close enough together to be one gesture
  // (a drag, a fold swinging over). `link` marks a sample that continues
  // the one before it, so the replay glides between them.
  const runs = [];
  const jumps = new Set(), link = new Set();
  let cur = null;
  for (let i = 1; i < S.length; i++) {
    if (!S[i].geo && !S[i].og) continue;
    const t = S[i].t;
    if (cur && t - S[cur.i1].t <= RUN_GAP) {
      if (cur.i1 === i - 1 || S.slice(cur.i1 + 1, i).every((x) => !x.geo && !x.og)) link.add(i);
      cur.i1 = i; cur.b = t; continue;
    }
    cur = { i0: i, i1: i, a: t - Math.min(t - S[i - 1].t, SPAN), b: t };
    runs.push(cur);
  }
  // (a change starts after the tap that made it, never before)
  let q = 0;
  const acts = E.filter((e) => e.k === 'tap' || e.k === 'undo' || e.k === 'redo');
  for (const r of runs) {
    const t0 = S[r.i0].t;
    while (q < acts.length && acts[q].t < r.a) q++;
    for (let k = q; k < acts.length && acts[k].t < t0; k++) r.a = Math.max(r.a, Math.min(acts[k].t + 0.5, t0));
  }
  for (const r of runs) {
    const d = (r.b - r.a) / 1000;
    const vd = d <= LIVE ? Math.max(d, JUMP) : Math.min(LIVE + (d - LIVE) * 0.35, RUN_MAX);
    r.k = d / vd;
    if (r.i0 === r.i1) jumps.add(r.i0);
  }
  const R0 = S.length ? S[0].t : 0;
  let V = 0, R = R0;
  const knots = [[0, R0]];
  const taps = [], caps = [], fast = [];
  let lastTapV = -9;
  const hold = (x) => { if (x > 1e-4) { V += x; knots.push([V, R]); } };
  const advance = (t, run) => {
    if (t <= R) return;
    V += run ? (t - R) / 1000 / run.k : Math.min((t - R) / 1000, IDLE);
    R = t;
    knots.push([V, R]);
  };
  hold(INTRO);
  const tap = (e) => {
    // (a caption is read before the next tool lights up: a refusal's reason
    // in full, other news for at least 1.5 s)
    const c = caps[caps.length - 1];
    if (c) { const need = c.attention ? c.min : Math.min(c.min, 1.5); if (V - c.v < need) hold(need - (V - c.v)); }
    if (V - lastTapV < TAP_GAP) hold(TAP_GAP - (V - lastTapV));
    taps.push({ v: V, key: e.key, label: e.label, icon: e.icon });
    lastTapV = V;
    hold(0.3);
  };
  const caption = (e, run) => {
    const text = e.brief || e.text;
    if (READOUT.test(text)) return;
    const refused = REFUSED.test(text);
    const prev = caps[caps.length - 1];
    const norm = normText(text);
    // (several messages at once: a refusal, else the last)
    if (prev && Math.abs(e.t - prev.t) < 80) {
      prev.norms.add(norm);
      if (refused || !prev.attention) { prev.text = text; prev.attention = refused; prev.min = minDwell(text, refused); }
      return;
    }
    // the same news again (the next square attached): it stays, with the new words
    if (prev && !refused && !prev.attention && prev.norms.has(norm)) { prev.text = text; prev.t = e.t; prev.again = V; return; }
    if (prev && V - prev.v < prev.min) hold(prev.min - (V - prev.v));
    caps.push({ v: V, t: e.t, text, norms: new Set([norm]), attention: refused, min: minDwell(text, refused) });
    // a refusal: hold on the attempt while the reason shows
    if (refused) hold(run ? 1.0 : 0.6);
  };
  const event = (e, run) => {
    if (e.k === 'tap') tap(e);
    else if (e.k === 'undo' || e.k === 'redo') {
      // (Ctrl+Z has no tap: light the button all the same)
      const key = e.k === 'undo' ? 'wsUndo' : 'wsRedo';
      const prev = taps[taps.length - 1];
      if (!(prev && prev.key === key && V - prev.v < 1.2)) tap({ key, label: e.k === 'undo' ? 'Undo' : 'Redo', icon: e.k === 'undo' ? 'i-undo' : 'i-redo' });
    } else if (e.k === 'msg' && !e.minor) caption(e, run);
  };
  let ei = 0;
  for (const run of runs) {
    while (ei < E.length && E[ei].t < run.a) { advance(E[ei].t, null); event(E[ei], null); ei++; }
    advance(run.a, null);
    if (V - lastTapV < TAP_LEAD) hold(TAP_LEAD - (V - lastTapV));
    const v0 = V;
    while (ei < E.length && E[ei].t <= run.b) { advance(E[ei].t, run); event(E[ei], run); ei++; }
    advance(run.b, run);
    if (run.k >= 1.8) fast.push({ v0, v1: V, k: run.k });
  }
  while (ei < E.length) { advance(E[ei].t, null); event(E[ei], null); ei++; }
  if (S.length) advance(S[S.length - 1].t, null);
  // (the last caption and highlight get their time before the end)
  if (caps.length) { const c = caps[caps.length - 1]; const at = c.again ?? c.v; if (V - at < c.min) hold(c.min - (V - at)); }
  hold(OUTRO);
  const duration = V;
  caps.forEach((c, i) => {
    const nx = caps[i + 1];
    let end = Math.max(c.v + c.min, (c.again ?? c.v) + Math.min(c.min, 1.6), c.v + maxDwell(c.text, c.attention));
    // (news gives way when the next tool lights up, so the two are not read
    // together; a refusal's reason stays while the answer to it is tapped)
    const nt = c.attention ? null : taps.find((t) => t.v > c.v + 1e-6);
    if (nt) end = Math.min(end, Math.max(c.v + Math.min(c.min, 1.5), (c.again ?? c.v) + Math.min(c.min, 1.5), nt.v + 0.1));
    c.v1 = Math.min(end, nx ? nx.v : duration - OUTRO + 0.6);
    delete c.norms; delete c.again;
  });
  taps.forEach((t, i) => { const nx = taps[i + 1]; t.v1 = Math.min(t.v + TAP_SHOW, nx ? nx.v - 0.05 : t.v + TAP_SHOW); });
  return { knots, duration, taps, caps, fast, jumps, link, runs };
}
const words = (t) => String(t).split(/\s+/).length;
function minDwell(text, refused) { return refused ? clamp(1.2 + words(text) * 0.12, 2.4, 3.4) : clamp(0.9 + words(text) * 0.09, 1.5, 2.4); }
function maxDwell(text, refused) { return refused ? clamp(1.6 + words(text) * 0.16, 3.0, 4.4) : clamp(1.2 + words(text) * 0.14, 1.9, 3.4); }
// A caption that only reads out a value while you drag, or what a release
// would do: left out.
const READOUT = /^(Hinge at -?\d|Turn -?\d|Tilt -?\d|Lift -?\d|Height -?\d|Angle -?\d)|· release to /;
// What was refused, not done (a red mark on the caption).
const REFUSED = /^(Not |Nothing |No |Can't|Cannot|Can not|Couldn't|Could not|Blocked|Refused|Too (many|few|small|large|big|close|far))|would (pass through|overlap|collide|cross|intersect|hit|go (below|under|through|down|into))|\b(cannot|can't|could not|couldn't|is not valid|isn't valid|not applied|not allowed|is blocked|blocked by|in the way|not possible|refused|failed)\b/i;
const normText = (t) => String(t).replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ pace
// Full, ½ or ¼: the making, from the end of the title to the start of the
// finish, plays evenly faster: every action stays, in its order, with the
// same pauses between, at 2× or 4×. The title and the closing card keep
// their full length, to be read.
export const TL_PACES = [1, 0.5, 0.25];
export function tlPace(plan, f = 1) {
  f = TL_PACES.includes(+f) ? +f : 1;
  const D = plan.duration, mid = Math.max(0, D - INTRO - OUTRO), m = mid * f;
  const total = INTRO + m + OUTRO;
  // the plan's own clock at the video's time u
  const at = (u) => (u <= INTRO ? u : u >= INTRO + m ? D - OUTRO + (u - INTRO - m) : INTRO + (u - INTRO) / f);
  return { f, total, at };
}

// Record time at video time v.
function realAt(plan, v) {
  const K = plan.knots;
  let lo = 0, hi = K.length - 1;
  if (v <= K[0][0]) return K[0][1];
  if (v >= K[hi][0]) return K[hi][1];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (K[m][0] <= v) lo = m; else hi = m; }
  const [v0, r0] = K[lo], [v1, r1] = K[hi];
  return v1 - v0 < 1e-9 ? r1 : r0 + ((v - v0) / (v1 - v0)) * (r1 - r0);
}

// The model at record time R: the samples either side and how far between.
function sampleAt(tl, plan, R) {
  const S = tl.samples;
  let lo = 0, hi = S.length - 1;
  if (R >= S[hi].t) return { A: S[hi], B: null, s: 0, i: hi };
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m].t <= R) lo = m; else hi = m; }
  if (S[hi].t <= R) lo = hi;
  const A = S[lo], B = S[lo + 1];
  if (!B) return { A, B: null, s: 0, i: lo };
  const span = plan.link.has(lo + 1) ? B.t - A.t : Math.min(B.t - A.t, SPAN);
  const st = B.t - span;
  if (R <= st) return { A, B: null, s: 0, i: lo };
  let s = clamp((R - st) / Math.max(1e-6, span), 0, 1);
  if (plan.jumps.has(lo + 1)) s = smooth(s);
  return { A, B, s, i: lo };
}

// Video time at record time t (the first moment the video reaches it).
function videoAt(plan, t) {
  const K = plan.knots;
  if (t <= K[0][1]) return K[0][0];
  let lo = 0, hi = K.length - 1;
  if (t > K[hi][1]) return K[hi][0];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (K[m][1] < t) lo = m; else hi = m; }
  const [v0, r0] = K[lo], [v1, r1] = K[hi];
  return r1 - r0 < 1e-9 ? v0 : v0 + ((t - r0) / (r1 - r0)) * (v1 - v0);
}

// ----------------------------------------------------------------- replay

const mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), mG = new THREE.Matrix4();
const pA = new THREE.Vector3(), pB = new THREE.Vector3(), sA = new THREE.Vector3(), sB = new THREE.Vector3();
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
const worldOf = (out, G, M) => out.multiplyMatrices(mG.fromArray(G), mA.fromArray(M));
function blend(out, G1, M1, G2, M2, s) {
  worldOf(mB, G1, M1).decompose(pA, qA, sA);
  worldOf(mB, G2, M2).decompose(pB, qB, sB);
  pA.lerp(pB, s); qA.slerp(qB, s); sA.lerp(sB, s);
  return out.compose(pA, qA, sA);
}

// Each sample's extent on the table (shared between samples that share
// their panels), for the camera to frame what is coming.
function sampleBoxes(tl) {
  const cache = new Map(), out = [];
  const m = new THREE.Matrix4(), g = new THREE.Matrix4(), v = new THREE.Vector3();
  for (const s of tl.samples) {
    const key = s.P;
    let b = cache.get(key);
    if (b === undefined || (b && b.G !== s.G)) {
      b = null;
      if (s.P.length) {
        const box = new THREE.Box3();
        g.fromArray(s.G);
        for (const r of s.P) {
          m.multiplyMatrices(g, mA.fromArray(r.M));
          const e = tl.vlist[r.vi];
          for (let i = 0; i < e.v.length; i += 3) box.expandByPoint(v.set(e.v[i], e.v[i + 1], e.v[i + 2]).applyMatrix4(m));
        }
        b = { box, G: s.G };
      }
      cache.set(key, b);
    }
    out.push(b ? b.box : null);
  }
  return out;
}

class Replay {
  constructor(ws, tl) {
    this.ws = ws; this.tl = tl;
    this.root = new THREE.Group();
    this.root.name = 'timelapse-replay';
    this.nodes = new Map();
    this.geos = new Map();
    this.tex = new Map();
    this.lineMat = new THREE.LineBasicMaterial({ color: '#23263a', transparent: true, opacity: 0.42, depthWrite: false });
    this.ghostNodes = new Map();
  }

  // A copy drawn over the model then (the green Mirror copy, the blue
  // preview, a solid's copy where it would join), as recorded.
  ghostNode(e) {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const parts = [];
    const box = new THREE.Box3();
    for (const it of e.items) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(it.pos, 3));
      if (it.idx) g.setIndex(new THREE.BufferAttribute(it.idx, 1));
      if (it.lit) g.computeVertexNormals();
      g.computeBoundingBox();
      box.union(g.boundingBox);
      const opt = { color: it.c, transparent: true, opacity: it.o, depthTest: it.dt, depthWrite: false };
      const m = it.t === 'line' ? new THREE.LineBasicMaterial(opt)
        : it.lit ? new THREE.MeshStandardMaterial({ ...opt, side: THREE.DoubleSide, roughness: 0.7 })
          : new THREE.MeshBasicMaterial({ ...opt, side: THREE.DoubleSide });
      const o = it.t === 'line' ? new THREE.LineSegments(g, m) : new THREE.Mesh(g, m);
      o.renderOrder = it.ro;
      group.add(o);
      parts.push({ o, m, op: it.o });
    }
    this.root.add(group);
    const gh = { group, parts, box, kind: e.k };
    this.ghostNodes.set(e, gh);
    return gh;
  }

  dropGhost(gh) {
    this.root.remove(gh.group);
    for (const p of gh.parts) { p.o.geometry.dispose(); p.m.dispose(); }
  }

  // The copies at {A, B, s}: those that came or went fade across the change,
  // one that turned moves on from where it was.
  ghosts(st, box) {
    const { A, B, s } = st;
    const want = new Map();
    const add = (smp, w) => {
      if (!smp || !smp.ov || w <= 0) return;
      for (const e of smp.ov) { const x = want.get(e); if (x) x.w += w; else want.set(e, { w, G: smp.G }); }
    };
    if (B && B.ov !== A.ov) { add(A, 1 - s); add(B, s); if (s > 0.5) for (const e of B.ov || []) want.get(e).G = B.G; } else add(A, 1);
    for (const [e, gh] of this.ghostNodes) if (!want.has(e)) { this.dropGhost(gh); this.ghostNodes.delete(e); }
    const bx = new THREE.Box3();
    for (const [e, x] of want) {
      const gh = this.ghostNodes.get(e) || this.ghostNode(e);
      gh.group.matrix.fromArray(x.G);
      gh.group.matrixWorldNeedsUpdate = true;
      const w = clamp(x.w, 0, 1);
      for (const p of gh.parts) p.m.opacity = p.op * w;
      gh.group.visible = w > 0.01;
      if (w > 0.3 && !gh.box.isEmpty()) box.union(bx.copy(gh.box).applyMatrix4(gh.group.matrix));
    }
  }

  geo(vi) {
    let g = this.geos.get(vi);
    if (g) return g;
    const e = this.tl.vlist[vi];
    const n = e.v.length / 3;
    const pos = [], nrm = [], idx = [];
    for (let i = 0; i < n; i++) { pos.push(e.v[3 * i], e.v[3 * i + 1], e.v[3 * i + 2]); nrm.push(...e.n); }
    for (let i = 1; i < n - 1; i++) idx.push(0, i, i + 1);
    const mesh = new THREE.BufferGeometry();
    mesh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    mesh.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    mesh.setIndex(idx);
    mesh.computeBoundingSphere();
    const line = new THREE.BufferGeometry();
    line.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const verts = [];
    for (let i = 0; i < n; i++) verts.push(new THREE.Vector3(e.v[3 * i], e.v[3 * i + 1], e.v[3 * i + 2]));
    g = { mesh, line, verts, normal: new THREE.Vector3(...e.n), n };
    this.geos.set(vi, g);
    return g;
  }

  texture(entry) {
    let t = this.tex.get(entry);
    if (t) { this.tex.delete(entry); this.tex.set(entry, t); return t; }
    const cv = this.ws.artCanvasOf(entry.a, entry.fr);
    t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.tex.set(entry, t);
    if (this.tex.size > 80) {
      for (const [k, x] of this.tex) {
        if (this.tex.size <= 64) break;
        if ([...this.nodes.values()].some((nd) => nd.artEntry === k)) continue;
        freeTex(x); this.tex.delete(k);
      }
    }
    return t;
  }

  node(key, r) {
    let nd = this.nodes.get(key);
    if (nd) return nd;
    const ws = this.ws, g = this.geo(r.vi);
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const outM = ws.material('out', r.par, 'none', r.type), inM = ws.material('in', r.par, 'none', r.type);
    const out = new THREE.Mesh(g.mesh, outM), inn = new THREE.Mesh(g.mesh, inM);
    for (const m of [out, inn]) { m.castShadow = true; m.receiveShadow = false; group.add(m); }
    const line = new THREE.LineLoop(g.line, this.lineMat);
    line.renderOrder = 2;
    group.add(line);
    this.root.add(group);
    nd = { group, out, inn, line, base: [outM, inM], state: 'none', fade: null, art: null, artEntry: null, r, g };
    this.nodes.set(key, nd);
    return nd;
  }

  setArt(nd, entry, op) {
    if (nd.artEntry !== entry) {
      if (nd.art) for (const o of nd.art) { nd.group.remove(o); o.geometry.dispose(); o.material.dispose(); }
      nd.art = null; nd.artEntry = entry;
      if (entry && entry.fr.uv.length === nd.g.n) {
        const tex = this.texture(entry);
        nd.art = this.ws.artOverlay(entry.fr, nd.g.verts, nd.g.normal, tex, this.ws.edgeLen * 0.0016, 1);
        for (const o of nd.art) nd.group.add(o);
      }
    }
    if (nd.art) for (const o of nd.art) o.material.opacity = op;
  }

  // The panel's colour as it was then (red in the way, the green target, selected).
  setState(nd, state) {
    if (nd.state === state) return;
    nd.state = state;
    const ws = this.ws, r = nd.r;
    nd.base = [ws.material('out', r.par, state, r.type), ws.material('in', r.par, state, r.type)];
    if (nd.fade) { for (const m of nd.fade) m.dispose(); nd.fade = null; }
    nd.out.material = nd.base[0]; nd.inn.material = nd.base[1];
  }

  marks(str) {
    if (str === this.mkStr) return this.mkMap;
    this.mkStr = str;
    this.mkMap = new Map();
    for (const x of (str || '').split(',')) { const i = x.lastIndexOf(':'); if (i > 0) this.mkMap.set(x.slice(0, i), x.slice(i + 1)); }
    return this.mkMap;
  }

  setOpacity(nd, op) {
    if (op >= 0.999) {
      if (nd.fade) { nd.out.material = nd.base[0]; nd.inn.material = nd.base[1]; nd.fade[0].dispose(); nd.fade[1].dispose(); nd.fade = null; }
      nd.out.castShadow = nd.inn.castShadow = true;
    } else {
      if (!nd.fade) { nd.fade = nd.base.map((m) => { const c = m.clone(); c.transparent = true; c.depthWrite = false; return c; }); nd.out.material = nd.fade[0]; nd.inn.material = nd.fade[1]; }
      nd.fade[0].opacity = nd.fade[1].opacity = op;
      nd.out.castShadow = nd.inn.castShadow = op > 0.6;
    }
    nd.line.visible = op > 0.05;
  }

  // Show the model at {A, B, s}; returns the box it fills (table coordinates).
  show(st, box) {
    const { A, B, s } = st;
    const want = new Map();
    const put = (r, G, M, op, M2, G2, s2) => {
      const key = `${r.id}|${r.vi}|${r.par}|${r.type}`;
      want.set(key, { r, G, M, op, M2, G2, s2 });
    };
    if (!B || B.P === A.P) for (const r of A.P) put(r, A.G, r.M, 1);
    else {
      const prev = new Map(A.P.map((r) => [r.id, r]));
      const done = new Set();
      for (const r of B.P) {
        const a = prev.get(r.id);
        if (a && a.vi === r.vi && a.par === r.par && a.type === r.type) { put(r, A.G, a.M, 1, r.M, B.G, s); want.get(`${r.id}|${r.vi}|${r.par}|${r.type}`).artA = a.art; done.add(r.id); }
        else {
          put(r, B.G, r.M, s);
          if (a) { put(a, A.G, a.M, 1 - s); done.add(r.id); }
        }
      }
      for (const a of A.P) if (!done.has(a.id)) put(a, A.G, a.M, 1 - s);
    }
    for (const [key, nd] of this.nodes) {
      if (want.has(key)) continue;
      this.drop(nd);
      this.nodes.delete(key);
    }
    box.makeEmpty();
    const wm = new THREE.Matrix4();
    const mk = this.marks((B && s > 0.5 ? B.mk : A.mk) || '');
    for (const [key, w] of want) {
      const nd = this.node(key, w.r);
      if (w.M2) blend(wm, w.G, w.M, w.G2, w.M2, w.s2); else worldOf(wm, w.G, w.M);
      nd.group.matrix.copy(wm);
      nd.group.matrixWorldNeedsUpdate = true;
      this.setState(nd, mk.get(w.r.id) || 'none');
      this.setOpacity(nd, clamp(w.op, 0, 1));
      // artwork: the newer once it is more than half way
      const entry = w.M2 && w.artA !== w.r.art && w.s2 < 0.5 ? w.artA : w.r.art;
      this.setArt(nd, entry, clamp(w.op, 0, 1));
      if (w.op > 0.3) for (const v of nd.g.verts) box.expandByPoint(pA.copy(v).applyMatrix4(wm));
    }
    this.ghosts(st, box);
    return box;
  }

  drop(nd) {
    this.root.remove(nd.group);
    if (nd.fade) for (const m of nd.fade) m.dispose();
    if (nd.art) for (const o of nd.art) { o.geometry.dispose(); o.material.dispose(); }
  }

  dispose() {
    for (const nd of this.nodes.values()) this.drop(nd);
    this.nodes.clear();
    for (const gh of this.ghostNodes.values()) this.dropGhost(gh);
    this.ghostNodes.clear();
    for (const g of this.geos.values()) { g.mesh.dispose(); g.line.dispose(); }
    for (const t of this.tex.values()) freeTex(t);
    this.tex.clear();
    this.lineMat.dispose();
    this.root.parent && this.root.parent.remove(this.root);
  }
}

// ---------------------------------------------------------------- toolbars
// The toolbars as they sit on this screen now: each glass panel, its icons
// and words, and where each button is (by the key timelapse.js records).

const visible = (el) => { if (!el || el.hidden) return false; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05; };

function captureBars() {
  const groups = [];
  const seen = new Set();
  const sels = ['#wsMenuBar', '#wsTop', '#wsGhostBar', '#wsSceneBar', '#wsSession', '#wsHelpBar', '#wsLeft .glass', '#wsRight .glass', '#wsUndoRow', '#wsCorner .glass'];
  for (const sel of sels) {
    for (const el of document.querySelectorAll(sel)) {
      if (seen.has(el) || !visible(el)) continue;
      // (the round control is drawn as it was at each moment: drawRound)
      if (el.classList.contains('ws-lift')) continue;
      // (a glass panel inside another is drawn with it)
      if (el.parentElement && el.parentElement.closest('.glass') && seen.has(el.parentElement.closest('.glass'))) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const g = { x: r.left, y: r.top, w: r.width, h: r.height, rad: parseFloat(cs.borderTopLeftRadius) || 14, buttons: [], icons: [], texts: [] };
      for (const b of el.querySelectorAll('button, [role="button"]')) {
        if (!visible(b)) continue;
        const br = b.getBoundingClientRect();
        g.buttons.push({ key: tlKey(b), x: br.left, y: br.top, w: br.width, h: br.height, rad: parseFloat(getComputedStyle(b).borderTopLeftRadius) || 10, label: (b.getAttribute('aria-label') || b.querySelector('.sr')?.textContent || b.title.split(':')[0] || '').trim() });
      }
      for (const svg of el.querySelectorAll('svg.i')) {
        if (!visible(svg)) continue;
        const u = svg.querySelector('use');
        const ir = svg.getBoundingClientRect();
        const b = svg.closest('button, [role="button"]');
        g.icons.push({ id: (u?.getAttribute('href') || '').replace(/^#/, ''), key: b ? tlKey(b) : null, x: ir.left, y: ir.top, w: ir.width, h: ir.height });
      }
      // (the project's name and its "unsaved" mark are drawn as they were then)
      const nm = el.querySelector('#wsName');
      if (nm && visible(nm)) {
        const ns = getComputedStyle(nm);
        const tn = [...nm.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        let nr = nm.getBoundingClientRect();
        if (tn) { const rg = document.createRange(); rg.selectNodeContents(tn); nr = rg.getBoundingClientRect(); }
        g.texts.push({ role: 'name', text: tn ? tn.textContent.trim() : '', key: null, x: nr.left, y: nr.top, w: Math.max(nr.width, 160), h: nr.height, size: parseFloat(ns.fontSize) || 15, weight: ns.fontWeight || '600', color: ns.color });
        const d = nm.querySelector('.dirty');
        const dr = d && visible(d) ? d.getBoundingClientRect() : null;
        g.texts.push({ role: 'dirty', text: 'unsaved', key: null, x: dr ? dr.left : nr.right + 6, y: dr ? dr.top : nr.top + 2, w: dr ? dr.width : 52, h: dr ? dr.height : nr.height - 2, size: 12, weight: '500', color: SAFFRON, after: !dr });
      }
      for (const t of el.querySelectorAll('span, b')) {
        if (t.classList.contains('sr') || t.children.length || !visible(t)) continue;
        if (t.closest('#wsName')) continue;
        const txt = (t.textContent || '').trim();
        if (!txt) continue;
        const tr = t.getBoundingClientRect();
        const ts = getComputedStyle(t);
        const b = t.closest('button, [role="button"]');
        g.texts.push({ text: txt, key: b ? tlKey(b) : null, x: tr.left, y: tr.top, w: tr.width, h: tr.height, size: parseFloat(ts.fontSize) || 12, weight: ts.fontWeight || '600', color: ts.color });
      }
      groups.push(g);
    }
  }
  return groups;
}

// Where the round control sits (under Brush and Fill), whether or not one
// shows now: the tool's switch is shown alone for a moment to measure it.
function captureRound() {
  const mode = document.getElementById('wsMode');
  if (!mode) return null;
  const els = ['wsInk', 'wsJoy', 'wsMode'].map((id) => document.getElementById(id)).filter(Boolean);
  const was = els.map((el) => el.hidden);
  try {
    for (const el of els) el.hidden = el !== mode;
    const r = mode.getBoundingClientRect();
    if (r.width < 2) return null;
    return { x: r.left, y: r.top, w: r.width, h: r.height, rad: r.width / 2 };
  } finally { els.forEach((el, i) => { el.hidden = was[i]; }); }
}

// The Scenery panel as it sits under its button (opened for a moment to
// measure it if it is closed): its glass, the group labels and rows, and each
// choice with its icon, swatch or tile and its name.
const SC_KINDS = ['theme', 'surface', 'env', 'sound'];
function captureScenery() {
  const pnl = document.getElementById('wsSceneryPanel');
  if (!pnl) return null;
  const ui = window.app && window.app.ui2;
  const was = pnl.hidden;
  try {
    if (was) { pnl.hidden = false; ui && ui.placeScenery && ui.placeScenery(); }
    const r = pnl.getBoundingClientRect();
    if (r.width < 2) return null;
    const box = (el) => { const q = el.getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height }; };
    const out = { ...box(pnl), rad: parseFloat(getComputedStyle(pnl).borderTopLeftRadius) || 16, labels: [], rows: [], buttons: [] };
    for (const l of pnl.querySelectorAll('.sc-label')) {
      const ls = getComputedStyle(l);
      const tn = [...l.childNodes].find((n) => n.nodeType === 3);
      const rg = document.createRange(); rg.selectNodeContents(tn || l);
      const q = rg.getBoundingClientRect();
      const cur = l.querySelector('.sc-cur');
      out.labels.push({ text: (tn ? tn.textContent : l.textContent).trim().toUpperCase(), x: q.left, y: q.top, w: q.width, h: q.height, size: parseFloat(ls.fontSize) || 10.5, weight: ls.fontWeight || '600', theme: !!(cur && getComputedStyle(cur).display !== 'none') });
    }
    for (const row of pnl.querySelectorAll('.sc-row')) out.rows.push({ ...box(row), rad: parseFloat(getComputedStyle(row).borderTopLeftRadius) || 11 });
    for (const b of pnl.querySelectorAll('button')) {
      const kind = SC_KINDS.find((k) => b.dataset[k]);
      if (!kind) continue;
      const bs = getComputedStyle(b);
      const t = b.querySelector('.sc-t'), u = b.querySelector('svg.i use'), sw = b.querySelector('.ws-sw'), ic = b.querySelector('.sc-ic');
      const tb = t && t.getBoundingClientRect();
      out.buttons.push({
        key: `sc:${kind}:${b.dataset[kind]}`, kind, val: b.dataset[kind], ...box(b), rad: parseFloat(bs.borderTopLeftRadius) || 8,
        text: t && tb.width > 2 && tb.height > 2 ? { text: t.textContent.trim(), x: tb.left, y: tb.top, w: tb.width, h: tb.height, size: parseFloat(bs.fontSize) || 12.5 } : null,
        icon: u ? { id: (u.getAttribute('href') || '').replace(/^#/, ''), ...box(u.closest('svg')) } : null,
        sw: sw ? { ...box(sw), cols: ['--sw-a', '--sw-b', '--sw-c'].map((v) => sw.style.getPropertyValue(v) || '#888') } : null,
        tile: ic ? { ...box(ic), type: ic.classList.contains('sc-ic-mat') ? 'mat' : ic.classList.contains('sc-ic-wood') ? 'wood' : 'none' } : null,
      });
    }
    return out;
  } finally { if (was) pnl.hidden = true; }
}

// The Scenery panel as it was: the choice made in each group lit saffron.
function drawScenery(cx, frost, icons, sp, sc, kx, ky, k, font) {
  const [theme, surface, env, sound] = sc.split('|');
  const cur = { theme, surface, env, sound };
  const T = THEMES[theme] || THEMES.green;
  glass(cx, frost, sp.x * kx, sp.y * ky, sp.w * kx, sp.h * ky, sp.rad * k, { tint: 0.78, k });
  cx.save();
  for (const r of sp.rows) { rrect(cx, r.x * kx, r.y * ky, r.w * kx, r.h * ky, r.rad * k); cx.fillStyle = 'rgba(255, 255, 255, 0.06)'; cx.fill(); }
  cx.textBaseline = 'middle';
  for (const l of sp.labels) {
    cx.font = `${l.weight} ${Math.round(l.size * k)}px ${font}`;
    if ('letterSpacing' in cx) cx.letterSpacing = `${(0.08 * l.size * k).toFixed(2)}px`;
    cx.fillStyle = 'rgba(246, 243, 234, 0.74)';
    cx.fillText(l.text, l.x * kx, (l.y + l.h / 2) * ky);
    const lw = cx.measureText(l.text).width;
    if ('letterSpacing' in cx) cx.letterSpacing = '0px';
    if (l.theme) { cx.font = `600 ${Math.round(l.size * k)}px ${font}`; cx.fillStyle = 'rgba(246, 243, 234, 0.6)'; cx.fillText(' · ', l.x * kx + lw, (l.y + l.h / 2) * ky); cx.fillStyle = WASHI; cx.fillText(T.label || '', l.x * kx + lw + cx.measureText(' · ').width, (l.y + l.h / 2) * ky); }
  }
  for (const b of sp.buttons) {
    const on = cur[b.kind] === b.val;
    if (on) { cx.save(); cx.shadowColor = 'rgba(0,0,0,0.25)'; cx.shadowBlur = 4 * k; cx.shadowOffsetY = 1 * k; rrect(cx, b.x * kx, b.y * ky, b.w * kx, b.h * ky, b.rad * k); cx.fillStyle = SAFFRON; cx.fill(); cx.restore(); }
    const col = on ? INK : WASHI;
    if (b.icon) { const img = icons.get(`${b.icon.id}|${col}`); if (img) cx.drawImage(img, b.icon.x * kx, b.icon.y * ky, b.icon.w * kx, b.icon.h * ky); }
    if (b.sw) {
      const x = b.sw.x * kx, y = b.sw.y * ky, d = Math.min(b.sw.w * kx, b.sw.h * ky), rr = d / 2;
      cx.save(); cx.beginPath(); cx.arc(x + rr, y + rr, rr, 0, Math.PI * 2); cx.clip();
      cx.fillStyle = b.sw.cols[1]; cx.fillRect(x, y, rr, d);
      cx.fillStyle = b.sw.cols[2]; cx.fillRect(x + rr, y, rr, d);
      cx.fillStyle = b.sw.cols[0]; cx.fillRect(x, y, d, rr);
      cx.restore();
      cx.beginPath(); cx.arc(x + rr, y + rr, rr + (on ? 0.75 : 0.5) * k, 0, Math.PI * 2); cx.lineWidth = (on ? 1.5 : 1) * k; cx.strokeStyle = on ? INK : 'rgba(0, 0, 0, 0.28)'; cx.stroke();
    }
    if (b.tile) {
      const x = b.tile.x * kx, y = b.tile.y * ky, w = b.tile.w * kx, h = b.tile.h * ky;
      if (b.tile.type === 'none') { cx.save(); cx.setLineDash([3 * k, 2 * k]); cx.lineWidth = 1.5 * k; cx.strokeStyle = col; cx.globalAlpha = 0.85; rrect(cx, x, y, w, h, 3 * k); cx.stroke(); cx.restore(); }
      else {
        rrect(cx, x, y, w, h, 3 * k); cx.fillStyle = b.tile.type === 'mat' ? T.mat.base : T.table.plain; cx.fill();
        if (b.tile.type === 'mat') { cx.save(); rrect(cx, x, y, w, h, 3 * k); cx.clip(); cx.strokeStyle = 'rgba(255, 255, 255, 0.34)'; cx.lineWidth = Math.max(1, k); for (let gx = x; gx < x + w; gx += 5 * k) { cx.beginPath(); cx.moveTo(gx + 0.5, y); cx.lineTo(gx + 0.5, y + h); cx.stroke(); } for (let gy = y + h; gy > y; gy -= 5 * k) { cx.beginPath(); cx.moveTo(x, gy - 0.5); cx.lineTo(x + w, gy - 0.5); cx.stroke(); } cx.restore(); }
        rrect(cx, x, y, w, h, 3 * k); cx.lineWidth = k; cx.strokeStyle = on ? 'rgba(24, 28, 56, 0.55)' : 'rgba(255, 255, 255, 0.3)'; cx.stroke();
      }
    }
    if (b.text) {
      cx.font = `${on ? 700 : 500} ${Math.round(b.text.size * k)}px ${font}`;
      cx.fillStyle = col;
      cx.fillText(b.text.text, b.text.x * kx, (b.text.y + b.text.h / 2) * ky, (b.x + b.w - b.text.x) * kx - 4 * k);
    }
  }
  cx.restore();
}

// The scene the record was in at that moment (theme, work surface, scene
// view): set on the app for the frames that show it, without a message or
// keeping the choice. The sound is not part of the video.
function applyScene(app, sc, cur) {
  if (!sc || sc === cur.sc) return;
  const [theme, surface, env] = sc.split('|');
  if (theme && THEMES[theme] && app.themeKey !== theme) app.setTheme(theme, { quiet: true, keep: false });
  if (surface && app.state.surface !== surface) { app.state.surface = surface; app.applySurfaceStyle(); }
  if (env && app.environments && app.environments.current !== env) app.environments.set(env);
  cur.sc = sc;
}

// The round control as it was: the tool's switch (saffron when on, its icon,
// the layout fraction in its square, a lift being dragged), Brush's sample
// stroke or size circle in its colour, Fill's colour, or the joystick.
function drawRound(cx, frost, icons, rd, at, k, font) {
  if (!rd || !at) return;
  const p = rd.split('|');
  const x = at.x, y = at.y, w = at.w, h = at.h, r = Math.min(w, h) / 2, cxm = x + w / 2, cym = y + h / 2;
  const kind = p[0];
  const on = kind === 'mode' && p[2] === '1';
  glass(cx, frost, x, y, w, h, r, { k });
  if (on) { cx.save(); cx.beginPath(); cx.arc(cxm, cym, r, 0, Math.PI * 2); cx.fillStyle = SAFFRON; cx.fill(); cx.restore(); }
  if (kind === 'mode') {
    const col = on ? INK : WASHI;
    const n = p[3] || '';
    if (n) {
      // the layout fraction in its square
      const [a, b] = n.split('/');
      const s = 34 * (w / 52);
      cx.save();
      cx.strokeStyle = col; cx.fillStyle = col; cx.lineWidth = 2 * k;
      rrect(cx, cxm - s / 2, cym - s / 2, s, s, 6 * k); cx.stroke();
      cx.font = `800 ${Math.round(12.5 * k)}px ${font}`;
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(a || '', cxm, cym - 7.5 * k);
      cx.fillRect(cxm - 10 * k, cym - 1 * k, 20 * k, 2 * k);
      cx.fillText(b || '', cxm, cym + 8 * k);
      cx.restore();
    } else {
      const img = icons.get(`${p[1]}|${col}`);
      const s = w / 2;
      if (img) {
        if (!on) { cx.save(); cx.shadowColor = 'rgba(0,0,0,0.5)'; cx.shadowBlur = 1.5 * k; cx.shadowOffsetY = 1 * k; }
        cx.drawImage(img, cxm - s / 2, cym - s / 2, s, s);
        if (!on) cx.restore();
      }
    }
    // a lift being dragged: the ring, and an arrow up or down as far as the drag
    if (p[4]) {
      const ly = clamp(+p[4] || 0, -1, 1);
      cx.save();
      cx.strokeStyle = 'rgba(255, 196, 80, 0.85)'; cx.lineWidth = 3 * k;
      cx.beginPath(); cx.arc(cxm, cym, r + 3 * k, 0, Math.PI * 2); cx.stroke();
      if (Math.abs(ly) > 0.02) {
        const dir = ly > 0 ? -1 : 1, y0 = cym + dir * (r + 8 * k), len = (8 + 22 * Math.abs(ly)) * k;
        cx.strokeStyle = SAFFRON; cx.fillStyle = SAFFRON; cx.lineWidth = 3 * k; cx.lineCap = 'round';
        cx.beginPath(); cx.moveTo(cxm, y0); cx.lineTo(cxm, y0 + dir * len); cx.stroke();
        cx.beginPath(); cx.moveTo(cxm, y0 + dir * (len + 7 * k)); cx.lineTo(cxm - 6 * k, y0 + dir * (len - 1 * k)); cx.lineTo(cxm + 6 * k, y0 + dir * (len - 1 * k)); cx.closePath(); cx.fill();
      }
      cx.restore();
    }
  } else if (kind === 'ink') {
    const brush = p[1] === 'b', hex = p[2] || '#202026', o = clamp(+p[3] || 1, 0, 1), mm = +p[4] || 3, sizing = p[5] === '1';
    const dr = 21 * (w / 52);   // the 42-unit disc
    cx.save();
    cx.beginPath(); cx.arc(cxm, cym, dr, 0, Math.PI * 2); cx.clip();
    cx.fillStyle = WASHI; cx.fillRect(cxm - dr, cym - dr, 2 * dr, 2 * dr);
    cx.globalAlpha = o; cx.fillStyle = hex;
    if (!brush) cx.fillRect(cxm - dr, cym - dr, 2 * dr, 2 * dr);
    else {
      const { px, d } = brushSampleShape(mm);
      const u = dr / 21;
      cx.translate(cxm - dr, cym - dr); cx.scale(u, u);
      if (sizing) {
        cx.beginPath(); cx.arc(21, 21, px / 2, 0, Math.PI * 2); cx.fill();
        cx.globalAlpha = 1; cx.setLineDash([1.6, 1.2]); cx.lineWidth = 0.6; cx.strokeStyle = 'rgba(20, 24, 44, 0.45)'; cx.stroke();
      } else cx.fill(new Path2D(d));
    }
    cx.restore();
    if (brush && sizing) {
      // the diameter, beside the circle (as on screen while it is dragged)
      cx.save();
      cx.font = `700 ${Math.round(13 * k)}px ${font}`;
      const t = `Ø ${mm.toFixed(1)} mm`, tw = cx.measureText(t).width, ph = 24 * k, pw = tw + 18 * k;
      const tx = x + w + 10 * k, ty = cym - ph / 2;
      glass(cx, frost, tx, ty, pw, ph, ph / 2, { k, tint: 0.62, shadow: false });
      cx.fillStyle = WASHI; cx.textBaseline = 'middle'; cx.fillText(t, tx + 9 * k, cym);
      cx.restore();
    }
  } else if (kind === 'joy') {
    const [jx, jy] = (p[1] || '0,0').split(',').map(Number);
    cx.save();
    cx.strokeStyle = 'rgba(246, 243, 234, 0.5)'; cx.lineWidth = 1.5 * k;
    cx.beginPath(); cx.arc(cxm, cym, r * 0.62, 0, Math.PI * 2); cx.stroke();
    cx.beginPath(); cx.arc(cxm + clamp(jx, -1, 1) * r * 0.4, cym - clamp(jy, -1, 1) * r * 0.4, r * 0.34, 0, Math.PI * 2);
    cx.fillStyle = WASHI; cx.fill();
    cx.restore();
  }
}

// Icons as images (from the page's own symbols), in a colour.
async function iconImages(ids, colours, px) {
  const out = new Map();
  const jobs = [];
  for (const id of ids) {
    const sym = id && document.getElementById(id);
    if (!sym) continue;
    for (const col of colours) {
      const vb = sym.getAttribute('viewBox') || '0 0 24 24';
      const body = sym.innerHTML.replace(/currentColor/g, col);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${px}" height="${px}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" color="${col}">${body}</svg>`;
      const img = new Image();
      img.decoding = 'async';
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      jobs.push(new Promise((res) => {
        img.onload = () => { URL.revokeObjectURL(url); out.set(`${id}|${col}`, img); res(); };
        img.onerror = () => { URL.revokeObjectURL(url); res(); };
      }));
      img.src = url;
    }
  }
  await Promise.all(jobs);
  return out;
}

function rrect(cx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  cx.beginPath();
  cx.moveTo(x + r, y);
  cx.arcTo(x + w, y, x + w, y + h, r);
  cx.arcTo(x + w, y + h, x, y + h, r);
  cx.arcTo(x, y + h, x, y, r);
  cx.arcTo(x, y, x + w, y, r);
  cx.closePath();
}

function wrap(cx, text, maxW, maxLines = 3) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (cx.measureText(t).width <= maxW || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    let last = keep[maxLines - 1];
    while (last.length > 1 && cx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    keep[maxLines - 1] = `${last.replace(/[\s,;:]+$/, '')}…`;
    return keep;
  }
  return lines;
}

// The frosted backdrop: a blurred copy of the frame (the CSS filter where the
// canvas has one; else a much smaller copy scaled up).
// A texture made from a canvas of its own: the canvas's memory goes with it
// at once (a phone frees it only when it is collected otherwise).
const freeTex = (t) => { t.dispose(); const c = t.image; if (c && c.getContext) { c.width = 0; c.height = 0; } };

class Frost {
  // (blurred at a quarter of the size: the same soft glass for a sixteenth
  // of the work)
  constructor(Wd, Hd, k) {
    this.k = k;
    const q = 4;
    const t = document.createElement('canvas').getContext('2d');
    t.filter = 'blur(2px)';
    this.filter = t.filter === 'blur(2px)';
    this.blur = document.createElement('canvas');
    this.blur.width = Math.max(8, Math.ceil(Wd / q)); this.blur.height = Math.max(8, Math.ceil(Hd / q));
    this.sx = this.blur.width / Wd; this.sy = this.blur.height / Hd;
    this.small = document.createElement('canvas');
    this.small.width = Math.max(4, Math.round(Wd / 12)); this.small.height = Math.max(4, Math.round(Hd / 12));
  }

  from(src) {
    const b = this.blur.getContext('2d'), bw = this.blur.width, bh = this.blur.height;
    b.imageSmoothingQuality = 'high';
    // (the picture itself underneath, so the edges keep their colour)
    b.drawImage(src, 0, 0, bw, bh);
    if (this.filter) {
      b.filter = `blur(${Math.max(1, Math.round(14 * this.k / 4))}px) saturate(160%)`;
      b.drawImage(src, 0, 0, bw, bh);
      b.filter = 'none';
      return;
    }
    const s = this.small.getContext('2d');
    s.imageSmoothingQuality = 'high';
    s.drawImage(src, 0, 0, this.small.width, this.small.height);
    b.drawImage(this.small, 0, 0, bw, bh);
  }
}

// A glass panel: blurred backdrop, a dark translucent tint with a light
// sheen, a fine light border, a soft shadow (like the toolbars on screen).
function glass(cx, frost, x, y, w, h, r, { tint = 0.46, k = 1, shadow = true } = {}) {
  if (shadow) {
    cx.save();
    cx.shadowColor = 'rgba(8, 10, 26, 0.28)';
    cx.shadowBlur = 22 * k;
    cx.shadowOffsetY = 7 * k;
    rrect(cx, x, y, w, h, r);
    cx.fillStyle = 'rgba(22, 26, 52, 1)';
    cx.fill();
    cx.restore();
  }
  cx.save();
  rrect(cx, x, y, w, h, r);
  cx.clip();
  cx.drawImage(frost.blur, x * frost.sx, y * frost.sy, w * frost.sx, h * frost.sy, x, y, w, h);
  cx.fillStyle = `rgba(22, 26, 52, ${tint})`;
  cx.fillRect(x, y, w, h);
  const gr = cx.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
  gr.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  cx.fillStyle = gr;
  cx.fillRect(x, y, w, h);
  // the inner sheen along the top edge
  cx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  cx.lineWidth = Math.max(1, k);
  cx.beginPath(); cx.moveTo(x + r, y + cx.lineWidth * 1.5); cx.lineTo(x + w - r, y + cx.lineWidth * 1.5); cx.stroke();
  cx.restore();
  rrect(cx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  cx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
  cx.lineWidth = Math.max(1, k);
  cx.stroke();
}

// ------------------------------------------------------------------ export

const surfaceDir = new THREE.Vector3();

// The plan for the record as it is now (for the Export dialog: how long).
W.tlPlanNow = function () {
  const tl = this.tl;
  if (!tl || tl.samples.length < 2 || !tl.samples.some((s) => s.geo || s.og)) return null;
  return tlPlan(tl);
};
// The replay's length at each pace: [{ f, sec }], or null with nothing to replay.
W.tlLengths = function () {
  // (the record up to now, as Create Replay will take it)
  if (this.tl && !this.tl.off) this.tlSample(true, true);
  const plan = this.tlPlanNow();
  return plan ? TL_PACES.map((f) => ({ f, sec: tlPace(plan, f).total })) : null;
};

// The video's size: this screen's shape, at least 720 pixels across its short
// side and at most 1920 along its long one (sides in multiples of 8).
export function tlVideoSize(vw = window.innerWidth, vh = window.innerHeight) {
  let k = Math.max(1, 720 / Math.min(vw, vh));
  if (Math.max(vw, vh) * k > 1920) k = 1920 / Math.max(vw, vh);
  return { w: Math.round((vw * k) / 8) * 8, h: Math.round((vh * k) / 8) * 8 };
}
W.tlVideoSize = () => tlVideoSize();

// Make the video. opts: { name, pace (1, 0.5 or 0.25), onProgress(f, n, canvas), signal, onFrame(f, canvas, sample) }.
// Resolves { blob, ext, mime, seconds, frames, width, height, codec }.
W.tlExport = async function (opts = {}) {
  const ws = this, app = this.app, tl = this.tl;
  if (!tl || tl.samples.length < 2 || !tl.samples.some((s) => s.geo || s.og)) throw Object.assign(new Error('Nothing to replay yet: add, move or fold something first.'), { code: 'empty' });
  if (app.renderer.xr && app.renderer.xr.isPresenting) throw Object.assign(new Error('Leave AR or VR first, then export the timelapse.'), { code: 'xr' });
  // the model as it is now ends the record (a sample only if it changed
  // since the last, so the length shown before is the length made)
  this.tlSample(true, true);
  tl.off = true;
  const fps = TL_FPS;
  const plan = tlPlan(tl);
  const pace = tlPace(plan, opts.pace);
  const frames = Math.max(1, Math.round(pace.total * fps));
  // The video has this screen's shape: a phone's tall frame, a desktop's wide one.
  const vw = window.innerWidth, vh = window.innerHeight;
  const { w: Wd, h: Hd } = tlVideoSize(vw, vh);
  const kx = Wd / vw, ky = Hd / vh;
  // (enough for crisp captions over the mat's fine grid)
  const bitrate = Math.round(clamp(Wd * Hd * fps * 0.12, 3e6, 8e6));

  // The encoder: H.264 in MP4 here, else the browser's recorder.
  let writer = null, rec = null, mime = 'video/mp4', ext = 'mp4', codec = '';
  const sound = opts.sound && opts.sound !== 'silent' && app.sound ? opts.sound : null;
  const seconds = frames / fps;
  let cfg = await findH264(Wd, Hd, fps, bitrate);
  const aFound = sound ? await findAudio(48000, 2) : null;
  const canRecord = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  const recAudio = canRecord && ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'].find((t) => MediaRecorder.isTypeSupported(t));
  // (video but no audio encoder: the recorder keeps the sound)
  if (cfg && sound && !aFound && recAudio) cfg = null;
  const comp = document.createElement('canvas');
  comp.width = Wd; comp.height = Hd;
  const cx = comp.getContext('2d', { alpha: false });
  let soundNote = sound ? '' : null;
  if (cfg) { writer = h264Writer(cfg, fps); codec = cfg.codec; if (sound && !aFound) soundNote = 'This browser cannot encode sound: the video is silent.'; }
  else if (canRecord && comp.captureStream) {
    const types = sound && recAudio ? [recAudio] : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    if (!mime) throw Object.assign(new Error('This browser cannot make videos. Try Chrome, Edge, Safari 16.4 or later, or Firefox 130 or later.'), { code: 'unsupported' });
    ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const stream = comp.captureStream(0);
    const track = stream.getVideoTracks()[0];
    // the sound, played into the recording as it runs
    let aSrc = null;
    if (sound && recAudio) {
      const buf = await app.sound.track(sound, seconds);
      const actx = buf && app.sound.wake();
      if (actx && actx.createMediaStreamDestination) {
        const dest = actx.createMediaStreamDestination();
        stream.addTrack(dest.stream.getAudioTracks()[0]);
        aSrc = actx.createBufferSource();
        aSrc.buffer = buf;
        aSrc.connect(dest);
      } else soundNote = 'This browser cannot record sound: the video is silent.';
    } else if (sound) soundNote = 'This browser cannot record sound: the video is silent.';
    const chunks = [];
    const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate, ...(aSrc ? { audioBitsPerSecond: 128000 } : {}) });
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const done = new Promise((res) => { mr.onstop = res; });
    codec = mime;
    rec = { mr, track, chunks, done, next: 0, aSrc, actx: aSrc ? aSrc.context : null, broke: false, t0: 0 };
    // (the sound is recorded live: the audio device stays awake meanwhile,
    // and a stop of it is noticed)
    if (aSrc) {
      app.sound.keep && app.sound.keep('record', true);
      rec.onState = () => { if (rec.actx.state !== 'running') { rec.broke = true; rec.actx.resume().catch(() => {}); } };
      rec.actx.addEventListener && rec.actx.addEventListener('statechange', rec.onState);
    }
  } else {
    throw Object.assign(new Error('This browser cannot make videos. Try Chrome, Edge, Safari 16.4 or later, or Firefox 130 or later.'), { code: 'unsupported' });
  }

  // What the video draws over the model.
  const bars = captureBars();
  const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  const iconIds = new Set();
  for (const g of bars) for (const ic of g.icons) iconIds.add(ic.id);
  for (const t of plan.taps) if (t.icon) iconIds.add(t.icon);
  iconIds.add('i-app');   // (the closing card's logo)
  for (const s of tl.samples) { const ic = (s.bar || '').split('|')[1]; if (ic) for (const id of ic.split(',')) if (id) iconIds.add(id); }
  for (const s of tl.samples) if (s.rd && s.rd.startsWith('mode|')) iconIds.add(s.rd.split('|')[1]);
  const round = captureRound();
  const scenery = tl.samples.some((x) => x.sc && x.sc.endsWith('|1')) ? captureScenery() : null;
  if (scenery) for (const b of scenery.buttons) if (b.icon) iconIds.add(b.icon.id);
  const icons = await iconImages([...iconIds], [WASHI, INK], Math.round(24 * Math.max(kx, ky) * 2));
  const btnAt = new Map();
  for (const g of bars) for (const b of g.buttons) if (b.key && !btnAt.has(b.key)) btnAt.set(b.key, { ...b, g });
  // (a tap on the round control lights it where it sits)
  if (round) for (const key of ['wsMode', 'wsInk', 'wsJoy']) btnAt.set(key, { key, ...round });
  // (a choice in the Scenery panel lights where it sits in the panel)
  if (scenery) for (const b of scenery.buttons) btnAt.set(b.key, b);
  // the scene as it is now, put back at the end
  const scene0 = { theme: app.themeKey, surface: app.state.surface, env: app.environments && app.environments.current };
  const sceneNow = { sc: ws.tlSceneState() };
  // the toolbars' shadows never move: drawn once
  const shadows = document.createElement('canvas');
  shadows.width = Wd; shadows.height = Hd;
  {
    const sc = shadows.getContext('2d'), k = Math.min(kx, ky);
    for (const g of bars) {
      sc.save();
      sc.shadowColor = 'rgba(8, 10, 26, 0.28)'; sc.shadowBlur = 22 * k; sc.shadowOffsetY = 7 * k;
      rrect(sc, g.x * kx, g.y * ky, g.w * kx, g.h * ky, g.rad * k);
      sc.fillStyle = 'rgba(22, 26, 52, 1)';
      sc.fill();
      sc.restore();
    }
  }
  const prof = opts.profile || null;
  const lap = (name, t0) => { if (prof) prof[name] = (prof[name] || 0) + performance.now() - t0; return performance.now(); };
  const { capBand, stage } = stageOf(bars, Wd, Hd, kx, ky);

  // Render the replay with the app's own renderer, scene and light.
  const r = app.renderer;
  const size0 = r.getSize(new THREE.Vector2()), pr0 = r.getPixelRatio();
  const hidden = [ws.root, app.panel && app.panel.mesh, app.paper && app.paper.root, app.hoverCursor].filter(Boolean).map((o) => [o, o.visible]);
  const replay = new Replay(ws, tl);
  const cam = new THREE.PerspectiveCamera(app.camera.fov, Wd / Hd, 0.01, app.camera.far);
  const frost = new Frost(Wd, Hd, Math.min(kx, ky));
  const box = new THREE.Box3(), look = new THREE.Box3();
  const boxes = sampleBoxes(tl), sv = tl.samples.map((x) => videoAt(plan, x.t));
  const sm = camStart(boxes);
  // (at ½ and ¼ a caption stays up for the time it had at Full, until the
  // next one comes: the actions keep their compressed times)
  const shown = pace.f < 1 ? { ...plan, caps: plan.caps.map((c, i, a) => ({ ...c, v1: Math.max(c.v1, Math.min(c.v + (c.v1 - c.v) / pace.f, a[i + 1] ? a[i + 1].v : plan.duration - OUTRO + 0.6)) })) } : plan;
  let tick = performance.now(), vPrev = null;
  r.setAnimationLoop(null);
  try {
    for (const [o] of hidden) o.visible = false;
    app.surface.add(replay.root);
    r.setPixelRatio(1);
    r.setSize(Wd, Hd, false);
    // (the recording, and its sound, start with the first frame)
    if (rec) {
      rec.mr.start(1000);
      if (rec.aSrc) rec.aSrc.start();
      rec.t0 = rec.next = performance.now();
    }
    for (let f = 0; f < frames; f++) {
      if (opts.signal && opts.signal.aborted) throw Object.assign(new Error('Stopped.'), { code: 'aborted' });
      // (the plan's clock: at ½ and ¼ it runs 2× or 4× through the making)
      const v = pace.at(f / fps);
      const dv = vPrev === null ? 1 / fps : Math.max(1e-4, v - vPrev);
      vPrev = v;
      const R = realAt(plan, v);
      const st = sampleAt(tl, plan, R);
      let t0 = performance.now();
      applyScene(app, (st.B && st.s > 0.5 ? st.B.sc : st.A.sc) || '', sceneNow);
      replay.show(st, box);
      lookAhead(look, box, st.i, boxes, sv, v);
      sm.empty = box.isEmpty();
      frameCamera(app, cam, st, look, sm, stage, Wd, Hd, v, plan, dv);
      t0 = lap('scene', t0);
      r.render(app.scene, cam);
      cx.drawImage(r.domElement, 0, 0, Wd, Hd);
      t0 = lap('render', t0);
      frost.from(comp);
      t0 = lap('frost', t0);
      overlay(cx, { frost, shadows, bars, icons, btnAt, plan: shown, pace: pace.f, v, st, kx, ky, Wd, Hd, font, stage, capBand, round, scenery, name: opts.name || 'Untitled' });
      t0 = lap('overlay', t0);
      if (opts.onFrame) opts.onFrame(f, comp, st);   // (checks: each finished frame)
      if (writer) { await writer.add(comp); lap('encode', t0); }
      else {
        // (the recorder runs in real time)
        rec.track.requestFrame && rec.track.requestFrame();
        rec.next += 1000 / fps;
        const wait = rec.next - performance.now();
        if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      }
      if (performance.now() - tick > 120 || f === frames - 1) {
        tick = performance.now();
        opts.onProgress && opts.onProgress(f + 1, frames, comp);
        await new Promise((res) => setTimeout(res, 0));
      }
    }
    let blob, audio = null, check = null;
    // (why a sound chosen is not heard in the file, for Retry or Download Silent)
    let soundFail = '';
    if (writer) {
      if (sound && aFound) {
        const m = await soundTrack(app, sound, seconds, aFound);
        ({ audio, check } = m);
        soundFail = m.fail;
        if (m.fail && !audio) soundNote = `${cap(m.fail)}: the video is silent.`;
      } else if (sound) soundFail = 'this browser cannot encode sound';
      blob = await writer.finish(audio);
    } else {
      rec.mr.stop();
      if (rec.aSrc) { try { rec.aSrc.stop(); } catch { /* ended */ } }
      await rec.done;
      blob = new Blob(rec.chunks, { type: mime.split(';')[0] });
      // (recorded live, the sound runs at the clock's pace: where frames came
      // slower than that, the picture outlasts it)
      const wall = (performance.now() - rec.t0) / 1000;
      if (rec.aSrc && rec.broke) soundFail = 'the sound stopped while it was being recorded';
      else if (rec.aSrc && wall > seconds + 0.75) soundFail = `this device fell behind while recording, so the sound ends ${Math.round(wall - seconds)} s before the picture`;
      else if (sound && !rec.aSrc) soundFail = 'this browser cannot record sound';
    }
    const withSound = !!sound && (audio ? true : !!(rec && rec.aSrc));
    return { blob, ext, mime: mime.split(';')[0], seconds: frames / fps, frames, width: Wd, height: Hd, codec, plan, pace: pace.f, bitrate, profile: prof,
      sound: withSound ? sound : 'silent', soundNote: soundNote || '', soundFail, check, audio: audio ? { codec: audio.codec, frames: audio.samples.length, descFrom: audio.descFrom } : rec && rec.aSrc ? { codec: mime } : null,
      // (the encoded video, kept to take another sound without making it again)
      video: writer ? writer.parts() : null };
  } catch (e) {
    if (writer) writer.abort();
    if (rec && rec.aSrc) { try { rec.aSrc.stop(); } catch { /* ended */ } }
    if (rec && rec.mr.state !== 'inactive') { try { rec.mr.stop(); } catch { /* stopped */ } }
    throw e;
  } finally {
    if (rec && rec.aSrc) {
      if (rec.onState && rec.actx.removeEventListener) rec.actx.removeEventListener('statechange', rec.onState);
      app.sound.keep && app.sound.keep('record', false);
    }
    replay.dispose();
    for (const c of [comp, shadows, frost.blur, frost.small]) { c.width = 0; c.height = 0; }
    // (the scene as it was before the export)
    if (scene0.theme && app.themeKey !== scene0.theme) app.setTheme(scene0.theme, { quiet: true, keep: false });
    if (scene0.surface && app.state.surface !== scene0.surface) { app.state.surface = scene0.surface; app.applySurfaceStyle(); }
    if (scene0.env && app.environments && app.environments.current !== scene0.env) app.environments.set(scene0.env);
    for (const [o, vis] of hidden) o.visible = vis;
    r.setPixelRatio(pr0);
    r.setSize(size0.x, size0.y, false);
    r.setAnimationLoop((t, fr) => app.tick(t, fr));
    tl.off = false;
  }
};

// The replay made, with another sound (or none): the video is kept as it
// was encoded and only the sound is made again. Resolves to { blob, sound,
// soundNote, audio }.
W.tlRemux = async function (video, mode) {
  const sound = mode && mode !== 'silent' && this.app.sound ? mode : null;
  if (!sound) return { blob: muxMP4(video), sound: 'silent', soundNote: '', soundFail: '', audio: null };
  const found = await findAudio(48000, 2);
  if (!found) return { blob: muxMP4(video), sound: 'silent', soundNote: 'This browser cannot encode sound: the video is silent.', soundFail: 'this browser cannot encode sound', audio: null };
  const m = await soundTrack(this.app, sound, video.samples.length / video.fps, found);
  if (!m.audio) return { blob: muxMP4(video), sound: 'silent', soundNote: `${cap(m.fail)}: the video is silent.`, soundFail: m.fail, audio: null };
  return { blob: muxMP4({ ...video, audio: m.audio }), sound, soundNote: '', soundFail: m.fail, check: m.check, audio: { codec: m.audio.codec, frames: m.audio.samples.length, descFrom: m.audio.descFrom } };
};

// The replay's sound track: the sound made, encoded, then heard from the
// track as the file will hold it. Resolves { audio, check, fail }: `fail`
// says why the file would not carry the sound ('' where it does, or where
// this browser cannot check).
async function soundTrack(app, sound, seconds, found) {
  const buf = await app.sound.track(sound, seconds).catch(() => null);
  if (!buf) return { audio: null, check: null, fail: 'the sound could not be made' };
  let audio;
  try { audio = await encodeAudio(buf, found); } catch (e) { return { audio: null, check: null, fail: `the sound could not be encoded (${(e && e.message) || e})` }; }
  const check = await checkAudio(audio, buf).catch(() => ({ ok: null }));
  return { audio, check, fail: check.ok === false ? check.why : '' };
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// The stage: the part of the frame clear of the toolbars and the captions.
function stageOf(bars, Wd, Hd, kx, ky) {
  const capBand = Math.round(Hd * (Hd > Wd ? 0.13 : 0.16));
  let L = 0, Rt = Wd, T = 0;
  for (const g of bars) {
    const cxm = (g.x + g.w / 2) * kx, cym = (g.y + g.h / 2) * ky;
    if (g.h * ky > Hd * 0.18 && cxm < Wd * 0.35) L = Math.max(L, (g.x + g.w) * kx);
    else if (g.h * ky > Hd * 0.18 && cxm > Wd * 0.65) Rt = Math.min(Rt, g.x * kx);
    else if (cym < Hd * 0.2) T = Math.max(T, (g.y + g.h) * ky);
  }
  const pad = 10 * Math.min(kx, ky);
  return { capBand, stage: { x: L + pad, y: T + pad, w: Math.max(Wd * 0.3, Rt - L - 2 * pad), h: Math.max(Hd * 0.3, Hd - capBand - T - 2 * pad) } };
}
// The camera's start: never closer than about half the model's largest
// size, the whole of it while the table is still empty (the opening shows
// the table, and the first square on it, not a close-up of the mat).
function camStart(boxes) {
  const sm = { dir: null, c: null, rad: null, min: 0.04 };
  const sp = new THREE.Sphere();
  for (const b of boxes) if (b) sm.min = Math.max(sm.min, 0.5 * b.getBoundingSphere(sp).radius);
  return sm;
}
// What the camera frames: the model now and what the next moments will
// show, so it is ready for it.
function lookAhead(look, box, i, boxes, sv, v) {
  look.copy(box);
  for (let q = i; q < boxes.length && sv[q] <= v + LOOK; q++) if (boxes[q]) look.union(boxes[q]);
  if (look.isEmpty()) for (let q = i; q < boxes.length; q++) if (boxes[q]) { look.copy(boxes[q]); break; }
}

// One clean frame of the replay at a moment: the scene and the artwork as
// the video shows them then, from the same camera and at the video's size,
// with nothing drawn over them (no toolbars, captions, speed chip, title or
// credit), so what sits behind the tools in the video shows. It is drawn
// directly from the record, so it can be saved before the video is made.
// opts: { pace }. Returns { total, making, frames, at(u) → { canvas, t },
// dispose() }, or null with nothing to replay.
W.tlStill = function (opts = {}) {
  const ws = this, app = this.app, tl = this.tl;
  if (!tl || !app || !app.renderer || (app.renderer.xr && app.renderer.xr.isPresenting)) return null;
  if (!tl.off) this.tlSample(true, true);
  if (tl.samples.length < 2 || !tl.samples.some((s) => s.geo || s.og)) return null;
  const fps = TL_FPS;
  const plan = tlPlan(tl);
  const pace = tlPace(plan, opts.pace);
  const frames = Math.max(1, Math.round(pace.total * fps));
  const vw = window.innerWidth, vh = window.innerHeight;
  const { w: Wd, h: Hd } = tlVideoSize(vw, vh);
  const { stage } = stageOf(captureBars(), Wd, Hd, Wd / vw, Hd / vh);
  const boxes = sampleBoxes(tl), sv = tl.samples.map((x) => videoAt(plan, x.t));
  const cam = new THREE.PerspectiveCamera(app.camera.fov, Wd / Hd, 0.01, app.camera.far);
  const box = new THREE.Box3(), look = new THREE.Box3();
  const out = document.createElement('canvas');
  out.width = Wd; out.height = Hd;
  let replay = null, sim = null;
  // (the camera follows the model with some delay: its path is run through
  // the frames before, without drawing them, as the video runs it)
  const simTo = (F) => {
    if (!sim || sim.f > F) sim = { f: 0, sm: camStart(boxes), vPrev: null };
    for (; sim.f < F; sim.f++) {
      const v = pace.at(sim.f / fps);
      const dv = sim.vPrev === null ? 1 / fps : Math.max(1e-4, v - sim.vPrev);
      sim.vPrev = v;
      const st = sampleAt(tl, plan, realAt(plan, v));
      box.makeEmpty();
      if (boxes[st.i]) box.copy(boxes[st.i]);
      if (st.B && boxes[st.i + 1]) box.union(boxes[st.i + 1]);
      lookAhead(look, box, st.i, boxes, sv, v);
      sim.sm.empty = box.isEmpty();
      frameCamera(app, cam, st, look, sim.sm, stage, Wd, Hd, v, plan, dv);
    }
  };
  const at = (u) => {
    const F = clamp(Math.round(u * fps), 0, frames - 1);
    simTo(F);
    const s0 = sim.sm;
    const sm = { ...s0, dir: s0.dir && s0.dir.clone(), c: s0.c && s0.c.clone() };
    const v = pace.at(F / fps);
    const dv = sim.vPrev === null ? 1 / fps : Math.max(1e-4, v - sim.vPrev);
    const st = sampleAt(tl, plan, realAt(plan, v));
    const r = app.renderer;
    const size0 = r.getSize(new THREE.Vector2()), pr0 = r.getPixelRatio();
    const hidden = [ws.root, app.panel && app.panel.mesh, app.paper && app.paper.root, app.hoverCursor].filter(Boolean).map((o) => [o, o.visible]);
    const scene0 = { theme: app.themeKey, surface: app.state.surface, env: app.environments && app.environments.current };
    const sceneNow = { sc: ws.tlSceneState() };
    const off0 = tl.off;
    tl.off = true;
    if (!replay) replay = new Replay(ws, tl);
    try {
      for (const [o] of hidden) o.visible = false;
      app.surface.add(replay.root);
      applyScene(app, (st.B && st.s > 0.5 ? st.B.sc : st.A.sc) || '', sceneNow);
      replay.show(st, box);
      lookAhead(look, box, st.i, boxes, sv, v);
      sm.empty = box.isEmpty();
      frameCamera(app, cam, st, look, sm, stage, Wd, Hd, v, plan, dv);
      r.setPixelRatio(1);
      r.setSize(Wd, Hd, false);
      r.render(app.scene, cam);
      out.getContext('2d', { alpha: false }).drawImage(r.domElement, 0, 0, Wd, Hd);
    } finally {
      app.surface.remove(replay.root);
      if (scene0.theme && app.themeKey !== scene0.theme) app.setTheme(scene0.theme, { quiet: true, keep: false });
      if (scene0.surface && app.state.surface !== scene0.surface) { app.state.surface = scene0.surface; app.applySurfaceStyle(); }
      if (scene0.env && app.environments && app.environments.current !== scene0.env) app.environments.set(scene0.env);
      for (const [o, vis] of hidden) o.visible = vis;
      r.setPixelRatio(pr0);
      r.setSize(size0.x, size0.y, false);
      tl.off = off0;
    }
    return { canvas: out, t: F / fps };
  };
  return {
    total: frames / fps, frames, making: Math.max(0, pace.total - OUTRO), width: Wd, height: Hd, pace: pace.f,
    at,
    dispose() { if (replay) replay.dispose(); replay = null; sim = null; out.width = 0; out.height = 0; },
  };
};

// The camera: the way you looked at it (smoothed), framed so the whole model
// sits in the stage; at the end it turns slowly round the finished model.
function frameCamera(app, cam, st, box, sm, stage, Wd, Hd, v, plan, dt) {
  const A = st.A.cam, B = st.B ? st.B.cam : null, s = st.s;
  const c = (i) => (B ? A[i] + (B[i] - A[i]) * s : A[i]);
  surfaceDir.set(c(0) - c(3), c(1) - c(4), c(2) - c(5));
  if (surfaceDir.lengthSq() < 1e-10) surfaceDir.set(0, 0.8, 0.6);
  surfaceDir.normalize();
  if (surfaceDir.y < 0.17) { surfaceDir.y = 0.17; surfaceDir.normalize(); }
  const center = new THREE.Vector3(), sphere = new THREE.Sphere();
  if (box.isEmpty()) { center.set(c(3), c(4), c(5)); sphere.radius = 0.12; }
  else { box.getCenter(center); box.getBoundingSphere(sphere); }
  const rad = Math.max(sm.empty ? 2 * sm.min : sm.min, sphere.radius);
  const a = (tau) => 1 - Math.exp(-dt / tau);
  if (!sm.dir) { sm.dir = surfaceDir.clone(); sm.c = center.clone(); sm.rad = rad; }
  else {
    sm.dir.lerp(surfaceDir, a(0.7)).normalize();
    sm.c.lerp(center, a(0.45));
    sm.rad += (rad - sm.rad) * a(rad > sm.rad ? 0.25 : 1.1);
  }
  const dir = sm.dir.clone();
  // the finish: a slow turn
  const outro = v - (plan.duration - OUTRO);
  if (outro > 0) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.5 * smooth(clamp(outro / OUTRO, 0, 1)));
  const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const half = Math.min(Math.atan(tanV * (stage.h / Hd)), Math.atan(tanV * (Wd / Hd) * (stage.w / Wd)));
  const dist = (sm.rad * 1.06) / Math.sin(half);
  const target = sm.c.clone();
  const pos = target.clone().addScaledVector(dir, dist);
  app.surface.localToWorld(pos);
  app.surface.localToWorld(target);
  cam.position.copy(pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(target);
  cam.near = Math.max(0.005, dist * 0.02);
  // the stage's centre becomes the picture's centre
  const dx = stage.x + stage.w / 2 - Wd / 2, dy = stage.y + stage.h / 2 - Hd / 2;
  cam.setViewOffset(Wd, Hd, -dx, -dy, Wd, Hd);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

// Toolbars, the tool highlight, captions, the speed chip and the title.
function overlay(cx, o) {
  const { frost, bars, icons, btnAt, plan, v, st, kx, ky, Wd, Hd, font, stage, capBand } = o;
  const k = Math.min(kx, ky);
  const barKey = (st.B && st.s > 0.5 ? st.B.bar : st.A.bar) || '';
  const [onStr, icStr, disStr, nameStr, dirtyStr] = barKey.split('|');
  const on = new Set((onStr || '').split(',').filter(Boolean));
  const dis = new Set((disStr || '').split(',').filter(Boolean));
  const pickIcons = (icStr || '').split(',');
  // (records made before 0.25.0-preview.3 hold no name: the one captured now)
  const nameThen = nameStr === undefined ? null : decodeURIComponent(nameStr);
  const sc = (st.B && st.s > 0.5 ? st.B.sc : st.A.sc) || '';
  const scOpen = !!o.scenery && sc.endsWith('|1');
  // (the Scenery button looks pressed while its panel is open)
  if (scOpen) on.add('wsScenery');
  const icon = (id, col, x, y, w, h) => { const img = icons.get(`${id}|${col}`); if (img) cx.drawImage(img, x, y, w, h); };
  // the toolbars
  if (o.shadows) cx.drawImage(o.shadows, 0, 0);
  for (const g of bars) {
    glass(cx, frost, g.x * kx, g.y * ky, g.w * kx, g.h * ky, g.rad * k, { k, shadow: !o.shadows });
    for (const b of g.buttons) {
      if (!b.key || !on.has(b.key)) continue;
      cx.save();
      rrect(cx, b.x * kx, b.y * ky, b.w * kx, b.h * ky, b.rad * k);
      cx.fillStyle = SAFFRON;
      cx.fill();
      cx.restore();
    }
    for (const ic of g.icons) {
      let id = ic.id;
      if (ic.key === 'wsPicker' && pickIcons[0]) id = pickIcons[0];
      if (ic.key === 'wsPicker3d' && pickIcons[1]) id = pickIcons[1];
      const pressed = ic.key && on.has(ic.key);
      cx.save();
      // (a button greyed out then, Undo with nothing to undo)
      if (ic.key && dis.has(ic.key)) cx.globalAlpha = 0.36;
      if (!pressed) { cx.shadowColor = 'rgba(0,0,0,0.5)'; cx.shadowBlur = 1.5 * k; cx.shadowOffsetY = 1 * k; }
      icon(id, pressed ? INK : WASHI, ic.x * kx, ic.y * ky, ic.w * kx, ic.h * ky);
      cx.restore();
    }
    for (const t0 of g.texts) {
      let t = t0;
      if (t.role === 'name' && nameThen !== null) t = { ...t, text: nameThen };
      if (t.role === 'dirty') {
        if (dirtyStr !== undefined ? dirtyStr !== '1' : t.after) continue;
        if (nameThen !== null) {
          // (just after the name as it was then)
          const nt = g.texts.find((x) => x.role === 'name');
          if (nt) { cx.save(); cx.font = `${nt.weight} ${Math.round(nt.size * k)}px ${font}`; const nw = cx.measureText(nameThen).width / kx; cx.restore(); t = { ...t, x: nt.x + nw + 6 }; }
        }
      }
      const pressed = t.key && on.has(t.key);
      cx.save();
      if (t.key && dis.has(t.key)) cx.globalAlpha = 0.36;
      if (t.role === 'dirty') { cx.font = `${t.weight} ${Math.round(t.size * k)}px ${font}`; cx.textBaseline = 'middle'; cx.fillStyle = SAFFRON; cx.fillText(t.text, t.x * kx, (t.y + t.h / 2) * ky); cx.restore(); continue; }
      cx.font = `${t.weight} ${Math.round(t.size * k)}px ${font}`;
      cx.textBaseline = 'middle';
      cx.fillStyle = pressed ? INK : WASHI;
      if (!pressed) { cx.shadowColor = 'rgba(0,0,0,0.5)'; cx.shadowBlur = 1.5 * k; cx.shadowOffsetY = 1 * k; }
      cx.fillText(t.text, t.x * kx, (t.y + t.h / 2) * ky, t.w * kx + 2);
      cx.restore();
    }
  }
  // the Scenery panel, while it was open
  if (scOpen) drawScenery(cx, frost, icons, o.scenery, sc, kx, ky, k, font);
  // the round control, as it was then
  {
    const rd = (st.B && st.s > 0.5 ? st.B.rd : st.A.rd) || '';
    if (rd && o.round) drawRound(cx, frost, icons, rd, { x: o.round.x * kx, y: o.round.y * ky, w: o.round.w * k, h: o.round.h * k }, k, font);
  }
  // the tool just tapped: a glowing ring and its name beside it
  const tap = plan.taps.find((t) => v >= t.v && v < t.v1);
  if (tap) {
    const age = v - tap.v, left = tap.v1 - v;
    const a = clamp(Math.min(age / 0.12, left / 0.3), 0, 1);
    const pulse = 1 + 0.18 * Math.exp(-age * 5) * Math.sin(age * 14);
    const b = btnAt.get(tap.key);
    cx.save();
    cx.globalAlpha = a;
    const fs = Math.round(clamp(Math.min(Wd, Hd) * 0.026, 15, 28));
    cx.font = `700 ${fs}px ${font}`;
    const label = tap.label || '';
    const tw = cx.measureText(label).width;
    if (b) {
      const x = b.x * kx, y = b.y * ky, w = b.w * kx, h = b.h * ky;
      const grow = 4 * k * pulse;
      cx.save();
      cx.shadowColor = SAFFRON; cx.shadowBlur = 18 * k;
      cx.strokeStyle = SAFFRON; cx.lineWidth = 3.2 * k;
      rrect(cx, x - grow, y - grow, w + 2 * grow, h + 2 * grow, b.rad * k + grow);
      cx.stroke();
      cx.restore();
      cx.fillStyle = 'rgba(240, 180, 76, 0.22)';
      rrect(cx, x, y, w, h, b.rad * k); cx.fill();
      // the name, on the side with room
      const ph = fs + 14 * k, pw = tw + 26 * k;
      const midX = x + w / 2;
      let tx, ty;
      if (midX < Wd * 0.35) { tx = x + w + 12 * k; ty = y + h / 2 - ph / 2; }
      else if (midX > Wd * 0.65) { tx = x - 12 * k - pw; ty = y + h / 2 - ph / 2; }
      else { tx = midX - pw / 2; ty = y + h + 12 * k; }
      tx = clamp(tx, 6, Wd - pw - 6); ty = clamp(ty, 6, Hd - ph - 6);
      glass(cx, frost, tx, ty, pw, ph, ph / 2, { tint: 0.62, k });
      cx.fillStyle = WASHI; cx.textBaseline = 'middle';
      cx.fillText(label, tx + 13 * k, ty + ph / 2);
    } else if (label) {
      // a button that is not on the toolbars now (Reverse, Use, Done…)
      const ph = fs + 16 * k, iw = tap.icon && icons.get(`${tap.icon}|${WASHI}`) ? fs + 8 * k : 0, pw = tw + iw + 30 * k;
      const tx = stage.x + stage.w / 2 - pw / 2, ty = stage.y + 4 * k;
      glass(cx, frost, tx, ty, pw, ph, ph / 2, { tint: 0.62, k });
      cx.save();
      cx.strokeStyle = SAFFRON; cx.lineWidth = 2.4 * k; cx.shadowColor = SAFFRON; cx.shadowBlur = 12 * k;
      rrect(cx, tx, ty, pw, ph, ph / 2); cx.stroke();
      cx.restore();
      if (iw) icon(tap.icon, WASHI, tx + 14 * k, ty + (ph - fs) / 2, fs, fs);
      cx.fillStyle = WASHI; cx.textBaseline = 'middle';
      cx.fillText(label, tx + 15 * k + iw, ty + ph / 2);
    }
    cx.restore();
  }
  // faster than real time
  const fast = plan.fast.find((x) => v >= x.v0 && v < x.v1);
  if (fast) {
    const a = clamp(Math.min((v - fast.v0) / 0.2, (fast.v1 - v) / 0.2), 0, 1);
    const fs = Math.round(clamp(Math.min(Wd, Hd) * 0.022, 13, 22));
    cx.save();
    cx.globalAlpha = a;
    cx.font = `700 ${fs}px ${font}`;
    const txt = `▶▶ ${Math.round(fast.k / (o.pace || 1))}×`;
    const pw = cx.measureText(txt).width + 22 * k, ph = fs + 12 * k;
    const tx = stage.x + stage.w - pw, ty = stage.y;
    glass(cx, frost, tx, ty, pw, ph, ph / 2, { tint: 0.55, k });
    cx.fillStyle = WASHI; cx.textBaseline = 'middle';
    cx.fillText(txt, tx + 11 * k, ty + ph / 2);
    cx.restore();
  }
  // the caption: what Info said, in glass below the model
  const cap = plan.caps.find((c) => v >= c.v && v < c.v1);
  if (cap) {
    const age = v - cap.v, left = cap.v1 - v;
    const a = clamp(Math.min(age / 0.2, left / 0.25), 0, 1);
    const fs = Math.round(clamp(Math.min(Wd, Hd) * 0.033, 17, 32));
    cx.save();
    cx.globalAlpha = a;
    cx.font = `600 ${fs}px ${font}`;
    const maxW = Math.min(stage.w + 2 * pad(k), Wd - 24 * k) - 36 * k - (cap.attention ? fs * 1.1 : 0);
    const lines = wrap(cx, cap.text, maxW, 3);
    const lh = fs * 1.28;
    const tw = Math.max(...lines.map((l) => cx.measureText(l).width));
    const pw = tw + 36 * k + (cap.attention ? fs * 1.1 : 0), ph = lines.length * lh + 22 * k;
    const tx = clamp(stage.x + stage.w / 2 - pw / 2, 12 * k, Wd - pw - 12 * k);
    const ty = Math.min(Hd - ph - 14 * k, stage.y + stage.h + Math.max(8 * k, (capBand - ph) / 2)) + (1 - a) * 8 * k;
    glass(cx, frost, tx, ty, pw, ph, Math.min(18 * k, ph / 2), { tint: 0.58, k });
    let x0 = tx + 18 * k;
    if (cap.attention) {
      // a refusal: a red mark before the reason
      cx.fillStyle = ALERT;
      cx.beginPath(); cx.arc(x0 + fs * 0.35, ty + 11 * k + lh / 2, fs * 0.34, 0, Math.PI * 2); cx.fill();
      cx.fillStyle = INK; cx.font = `800 ${Math.round(fs * 0.5)}px ${font}`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText('!', x0 + fs * 0.35, ty + 11 * k + lh / 2 + fs * 0.02);
      cx.textAlign = 'left'; cx.font = `600 ${fs}px ${font}`;
      x0 += fs * 1.1;
    }
    cx.fillStyle = WASHI; cx.textBaseline = 'middle';
    lines.forEach((l, i) => cx.fillText(l, x0, ty + 11 * k + lh * i + lh / 2));
    cx.restore();
  }
  // the title (the first moments) and the finish
  const intro = clamp(Math.min(1, (INTRO - 0.25 - v) / 0.35), 0, 1);
  const outro = clamp((v - (plan.duration - OUTRO + 0.4)) / 0.5, 0, 1);
  const ta = Math.max(intro, outro);
  if (ta > 0) {
    const fs = Math.round(clamp(Math.min(Wd, Hd) * 0.05, 22, 46)), fs2 = Math.round(fs * 0.46);
    const end = outro > 0;
    cx.save();
    cx.globalAlpha = ta;
    cx.font = `700 ${fs}px ${font}`;
    const name = o.name;
    const nw = cx.measureText(name).width;
    // (the finish: "Made with", the app's logo and "Paper Fold Studio")
    const logo = end ? o.icons.get(`i-app|${WASHI}`) : null;
    const lead = end ? 'Made with' : 'Making Replay · Paper Fold Studio', brand = 'Paper Fold Studio';
    const ls = logo ? Math.round(fs2 * 1.55) : 0, gap = logo ? Math.round(fs2 * 0.42) : 0;
    cx.font = `600 ${fs2}px ${font}`;
    const wl = cx.measureText(lead).width;
    cx.font = `700 ${fs2}px ${font}`;
    const wb = logo ? cx.measureText(brand).width : 0;
    const sw = logo ? wl + gap + ls + gap + wb : wl;
    const tw = Math.min(stage.w, Math.max(nw, sw));
    const line2 = Math.max(fs2 * 1.5, ls + 4 * k);
    const pw = tw + 48 * k, ph = fs * 1.25 + line2 + 30 * k;
    const tx = Wd / 2 - pw / 2;
    const ty = end ? stage.y + stage.h + Math.max(6 * k, (capBand - ph) / 2) : stage.y + stage.h * 0.08;
    const y0 = Math.min(ty, Hd - ph - 10 * k);
    // (the closing card's glass a little darker, for the credit to stand out)
    glass(cx, frost, tx, y0, pw, ph, 20 * k, { tint: end ? 0.76 : 0.6, k });
    cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillStyle = WASHI;
    cx.font = `700 ${fs}px ${font}`;
    cx.fillText(name, Wd / 2, y0 + 15 * k + fs * 0.62, tw);
    const yl = y0 + 15 * k + fs * 1.25 + line2 / 2;
    if (logo && sw <= tw + 0.5) {
      let x = Wd / 2 - sw / 2;
      cx.textAlign = 'left';
      cx.font = `600 ${fs2}px ${font}`;
      cx.fillStyle = 'rgba(246, 243, 234, 0.8)';
      cx.fillText(lead, x, yl);
      x += wl + gap;
      cx.drawImage(logo, x, yl - ls / 2, ls, ls);
      x += ls + gap;
      cx.font = `700 ${fs2}px ${font}`;
      cx.fillStyle = WASHI;
      cx.fillText(brand, x, yl);
    } else {
      cx.font = `600 ${fs2}px ${font}`;
      cx.fillStyle = 'rgba(246, 243, 234, 0.78)';
      cx.fillText(end ? `${lead} ${brand}` : lead, Wd / 2, yl, tw);
    }
    cx.restore();
  }
}
const pad = (k) => 10 * k;
