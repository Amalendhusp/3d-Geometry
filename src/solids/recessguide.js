import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

// Recess guides: the switch in the round control while Recess is on.
//
// With guides on, a corner or edge cut marks the midpoint and the far end of
// each edge it runs along (its guides, dashed). The cut snaps to a mark when
// the drag comes near it, and the marks it reaches turn green (those it has
// passed turn grey). On a cube corner the three midpoints are reached
// together; cutting the eight corners there makes a cuboctahedron (on a
// corner next to one already cut, the edge it shares now ends at that old
// midpoint, so its far end is the mark to reach).

const W = SolidsWorkspace.prototype;
const GREEN = 0x2fbf71, GREY = 0x8a8f98, WHITE = 0xffffff;

W.setRecessGuides = function (on) {
  this.recessGuides = !!on;
  this.note?.(on
    ? 'Guides on: a corner or edge cut marks the midpoints and ends of the edges it runs along, snaps to them, and turns them green when it reaches them.'
    : 'Guides off: a cut goes exactly where you drag it.');
  const job = this.recessJob;
  if (job && !job.error && (job.kind === 'vertex' || job.kind === 'edge')) this.recessOverlay(job);
  this.app.notify?.();
};

// The marks of a cut: the midpoint and far end of each guide edge, with the
// depth at which the cut reaches each.
W.recessMarks = function (job) {
  if (job.marks) return job.marks;
  const out = [];
  const plan = job.plan;
  if (plan && plan.m && plan.f && job.guides) {
    const at = (p) => plan.m.dot(plan.f) - plan.m.dot(p);
    for (const [w, p] of job.guides) {
      const mid = p.clone().lerp(w, 0.5);
      out.push({ p: mid, kind: 'mid', d: at(mid) }, { p: w.clone(), kind: 'end', d: at(w) });
    }
  }
  job.marks = out.filter((mk) => mk.d > 1e-6);
  return job.marks;
};

const isCut = (job) => job && !job.error && !job.surf && (job.kind === 'vertex' || job.kind === 'edge');

// The drag snaps to the nearest mark within about 12 px (at least 3 mm).
const to0 = W.recessTo;
W.recessTo = function (job, t) {
  if (!this.recessGuides || !isCut(job) || !(t > 0)) return to0.call(this, job, t);
  const marks = this.recessMarks(job);
  const zone = Math.max(0.003, this.recessPixel(job) * 12);
  let best = null;
  for (const mk of marks) if (Math.abs(mk.d - t) < zone && (best == null || Math.abs(mk.d - t) < Math.abs(best - t))) best = mk.d;
  if (best != null) {
    const out = to0.call(this, job, best);
    if (out && out.kind === 'cut' && Math.abs(out.t - best) < 1e-7) {
      out.snap = best;
      out.asked = t;
      this.recessOverlay(job);
      this.setTag(this.recessText(job), null);
      return out;
    }
  }
  return to0.call(this, job, t);
};

// Which marks the cut is at: "the midpoints of its 3 edges", ...
W.recessAtMarks = function (job) {
  const r = job.res;
  if (!r || r.snap == null) return '';
  const at = this.recessMarks(job).filter((mk) => Math.abs(mk.d - r.t) < 1e-6);
  const mids = at.filter((mk) => mk.kind === 'mid').length, ends = at.filter((mk) => mk.kind === 'end').length;
  const parts = [];
  if (mids) parts.push(`the midpoint${mids === 1 ? '' : 's'} of ${mids === job.guides.length ? (mids === 1 ? 'its edge' : `its ${mids} edges`) : `${mids} edge${mids === 1 ? '' : 's'}`}`);
  if (ends) parts.push(`the end${ends === 1 ? '' : 's'} of ${ends} edge${ends === 1 ? '' : 's'}`);
  return parts.join(' and ');
};

const text0 = W.recessText;
W.recessText = function (job) {
  const s = text0.call(this, job);
  if (!this.recessGuides || !isCut(job)) return s;
  const at = this.recessAtMarks(job);
  return at ? `${s} · at ${at}` : s;
};

// The marks, over the overlay.
const overlay0 = W.recessOverlay;
W.recessOverlay = function (job, opts) {
  const r = overlay0.call(this, job, opts);
  if (!this.recessGuides || !isCut(job) || !this.recessGroup || (opts && opts.guides === false)) return r;
  if (!this.recessMarkMat) {
    const mat = (c) => { const m = new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.98 }); m.userData.keep = true; return m; };
    this.recessMarkMat = { green: mat(GREEN), grey: mat(GREY), white: mat(WHITE) };
  }
  const M = this.recessMarkMat;
  const L = this.edgeLen;
  const px = this.recessPixel(job);
  const ball = new THREE.SphereGeometry(1, 14, 10);
  const res = job.res && job.res.kind === 'cut' ? job.res : null;
  for (const mk of this.recessMarks(job)) {
    const reached = res && Math.abs(res.t - mk.d) < 1e-6;
    const passed = res && res.t > mk.d + 1e-6;
    const s = new THREE.Mesh(ball, reached ? M.green : passed ? M.grey : M.white);
    s.scale.setScalar(reached ? Math.max(L * 0.032, px * 6) : mk.kind === 'mid' ? Math.max(L * 0.022, px * 4) : Math.max(L * 0.016, px * 3));
    s.position.copy(mk.p);
    s.renderOrder = 16;
    s.userData.ui = true;
    s.name = reached ? 'mark-reached' : passed ? 'mark-passed' : 'mark';
    this.recessGroup.add(s);
  }
  this.recessGroup.visible = true;
  return r;
};

// The note after a cut says which marks it reached.
const commit0 = W.recessCommit;
W.recessCommit = function (job, before) {
  if (!this.recessGuides || !isCut(job) || !job.res || job.res.snap == null) return commit0.call(this, job, before);
  const at = this.recessAtMarks(job);
  const toast = this.app.toast;
  let done = false;
  this.app.toast = (t, ms) => { if (!done && at && typeof t === 'string' && !/^Nothing cut|^Push the/.test(t)) { done = true; t = `${t} The cut is exactly at ${at} (guides).`; } return toast.call(this.app, t, ms); };
  try { return commit0.call(this, job, before); } finally { this.app.toast = toast; }
};

// Choosing a tool starts with the guides off.
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (!(key === 'recess' && this.state.mtool === 'recess')) this.recessGuides = false;
  return setModeTool0.call(this, key);
};
