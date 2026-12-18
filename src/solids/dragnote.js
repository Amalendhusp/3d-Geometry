import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

// When a drag in Edit (either style) or Recess is blocked:
//
//  - the shape stays at the last valid position (each tool already stops
//    there),
//  - the specific blocker is shown in red while the finger is down: the face
//    or faces that would meet, bend or turn over, or the one join that would
//    have to move,
//  - one short Info line says what blocked it and what to do instead. It is
//    written once when a block first happens (not on every move), and is the
//    latest line after release if the drag ended blocked; the full reason
//    stays under Details.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const RED = 0xe0302b;

// One line of at most about 100 characters (Info's latest line shows that
// much): the reason, then what to do when it fits.
export function blockLine(why, todo, lead = 'Blocked') {
  const w = String(why || 'the shape would not stay valid').replace(/\s+/g, ' ').trim().replace(/[.;:]+$/, '');
  const full = `${lead}: ${w}; ${todo}.`;
  if (full.length <= 100) return full;
  const short = `${lead}: ${w}.`;
  return short.length <= 100 ? short : `${lead}: ${w.slice(0, 96 - lead.length).replace(/\s+\S*$/, '')}…`;
}

// What to do instead, by kind of block.
const AGAIN = 'ease back or drag another way';
const ELSEWHERE = 'try another face, edge or corner';
const todoFor = (code) => {
  if (['open', 'straight', 'flatsides', 'flatneighbour', 'ambiguous', 'parallel', 'valley', 'flatedge', 'flatcorner', 'walls', 'partial', 'bent', 'concave'].includes(code)) return ELSEWHERE;
  return AGAIN;
};
const JOIN_LINE = (lead) => `${lead} by the join (red), which stays put: drag away from it, or split with Cut & Join.`;

const sigOf = (e) => (e ? `${e.code}|${e.kind ?? ''}|${e.key ?? ''}|${e.other ?? ''}|${e.rim ?? ''}` : '');

// ------------------------------------------------------------ Edit with folds

W.reshapeBlockLine = function (job, e, lead = 'Blocked') {
  if (!e) return '';
  if (e.code === 'join' && e.kind === 'moved') return JOIN_LINE(lead);
  if (e.code === 'join') return blockLine(`a solid beside the join would break (${this.reshapeWhy(job, e.inner || {}) || 'red'})`, AGAIN, lead);
  return blockLine(`${this.reshapeWhy(job, e)}${job.blockKeys && job.blockKeys.length ? ' (red)' : ''}`, todoFor(e.code), lead);
};

const reshapeTo0 = W.reshapeTo;
W.reshapeTo = function (job, target) {
  const g = reshapeTo0.call(this, job, target);
  const s = sigOf(job.problem);
  if (s && s !== job.noteSig) { job.noteSig = s; job.noted = this.reshapeBlockLine(job, job.problem); this.reshapeNote(job.noted); }
  return g;
};

const reshapeCommit0 = W.reshapeCommit;
W.reshapeCommit = function (job, before) {
  const r = reshapeCommit0.call(this, job, before);
  // ended blocked: the short line is the latest (the full text is in Details)
  if (job.problem) this.reshapeNote(this.reshapeBlockLine(job, job.problem, 'Stopped'));
  return r;
};

// ------------------------------------------------------------ Recess

W.recessBlockLine = function (job, e, lead = 'Blocked') {
  if (!e) return '';
  if (e.code === 'join' && e.kind === 'moved') return JOIN_LINE(lead);
  if (e.code === 'join') return blockLine(`a solid beside the join would break (${this.recessWhy(job, e.inner || {})})`, AGAIN, lead);
  return blockLine(this.recessWhy(job, e), todoFor(e.code), lead);
};

// A reason that is a block (not "keep going": a cut is too shallow yet, or
// it is being pulled out instead of pushed in).
const recessBlocked = (r) => !!(r && r.reason && r.reason.code !== 'shallow' && !(r.kind === 'none' && r.wantIn));

// The panels of the faces a reason names, in the drag's current shape.
W.recessBlockPanels = function (job, e) {
  if (!e) return null;
  const inner = e.code === 'join' && e.inner ? e.inner : e;
  const ids = new Set();
  for (const k of [inner.key, inner.other, e.key, e.other]) {
    if (k == null) continue;
    if (job.ids.has(k)) ids.add(k);
    else if (job.spare.has(k)) ids.add(job.spare.get(k).id);
  }
  if (!ids.size) return null;
  const set = new Set(this.shell.panels.filter((p) => ids.has(p.solidId)));
  return set.size ? set : null;
};

const recessTo0 = W.recessTo;
W.recessTo = function (job, t) {
  const out = recessTo0.call(this, job, t);
  const r = job.res;
  const blocked = recessBlocked(r);
  const bp = blocked ? this.recessBlockPanels(job, r.reason) : null;
  const had = !!this.blockPanels;
  this.blockPanels = bp;
  if (bp || had) this.refreshStyles();
  if (blocked && r.reason.code === 'join') this.recessOverlay(job);
  const s = blocked ? sigOf(r.reason) : '';
  if (s && s !== job.noteSig) { job.noteSig = s; this.note(this.recessBlockLine(job, r.reason), true); }
  return out;
};

// The join that stops a cut, outlined in red over the overlay.
const recessOverlay0 = W.recessOverlay;
W.recessOverlay = function (job, opts) {
  const res = recessOverlay0.call(this, job, opts);
  const e = job && job.res && job.res.reason;
  if (!e || e.code !== 'join' || e.kind !== 'moved' || !job.joinRims || !this.recessGroup) return res;
  const R = e.rim != null && job.joinRims[e.rim] ? [job.joinRims[e.rim]] : job.joinRims;
  if (!this.recessRedMat) { this.recessRedMat = new THREE.MeshBasicMaterial({ color: RED, depthTest: false, transparent: true, opacity: 0.95 }); this.recessRedMat.userData.keep = true; }
  const L = this.edgeLen, px = this.recessPixel(job);
  const rod = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  const segs = [];
  for (const P of R) for (let i = 0; i < P.length; i++) segs.push([P[i], P[(i + 1) % P.length]]);
  const m = new THREE.InstancedMesh(rod, this.recessRedMat, segs.length);
  const up = new THREE.Vector3(0, 1, 0);
  segs.forEach(([a, b], i) => {
    const d = b.clone().sub(a), len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(up, len > 1e-12 ? d.clone().divideScalar(len) : up);
    const r = Math.max(L * 0.012, px * 2.2);
    m.setMatrixAt(i, new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, new THREE.Vector3(r, Math.max(len, 1e-9), r)));
  });
  m.renderOrder = 15;
  m.frustumCulled = false;
  m.userData.ui = true;
  m.name = 'recess-join';
  this.recessGroup.add(m);
  this.recessGroup.visible = true;
  return res;
};

const recessCommit0 = W.recessCommit;
W.recessCommit = function (job, before) {
  const bp = this.blockPanels;
  this.blockPanels = null;
  const out = recessCommit0.call(this, job, before);
  const r = job.res;
  if (recessBlocked(r)) {
    this.note(this.recessBlockLine(job, r.reason, r.kind === 'none' ? 'Nothing cut' : 'Stopped'), true);
    // the blocker stays outlined a moment after release
    const P = bp && [...bp][0];
    if (P) this.flashPanel(P);
  }
  return out;
};

// (a cancelled drag leaves no red behind)
const beginRecess0 = T.beginRecess;
T.beginRecess = function (ptr, hit) {
  const g = beginRecess0.call(this, ptr, hit);
  if (!g) return g;
  const ws = this.ws;
  const cancel0 = g.cancel;
  g.cancel = () => { if (ws.blockPanels) { ws.blockPanels = null; ws.refreshStyles(); } return cancel0(); };
  return g;
};

// ------------------------------------------------------------ Earlier Edit

const modifyTo0 = W.modifyTo;
W.modifyTo = function (job, d) {
  const r = modifyTo0.call(this, job, d);
  this.modLast = { job, res: r };
  return r;
};

// "face P12 would bend …": the panel it names.
W.modBlocker = function (reason) {
  const m = /\bP(\d+)\b/.exec(String(reason || ''));
  return m ? this.shell.panels.find((q) => q.no === Number(m[1])) || null : null;
};

W.modBlockLine = function (reason, lead = 'Blocked') {
  const why = String(reason || '');
  const B = this.modBlocker(why);
  if (/unless neighbouring corners followed/.test(why)) return `${lead}: ${B ? `P${B.no} (red)` : 'a face'} would bend; turn on Edit with folds (the leaf) so faces can fold.`;
  return blockLine(`${why}${B ? ' (red)' : ''}`, AGAIN, lead);
};

const beginModify0 = T.beginModify;
T.beginModify = function (ptr, hit, picked = null) {
  const g = beginModify0.call(this, ptr, hit, picked);
  if (!g || typeof g.move !== 'function') return g;
  const ws = this.ws;
  let sig = '', last = null;
  ws.modLast = null;
  const clearRed = () => { if (ws.blockPanels && ws.modBlock) { ws.blockPanels = null; ws.modBlock = false; ws.refreshStyles(); } };
  const move0 = g.move, end0 = g.end, cancel0 = g.cancel;
  g.move = (p) => {
    const out = move0(p);
    const res = ws.modLast && ws.modLast.res;
    if (!res) return out;
    last = res;
    // blocked only where the move came up short (a corner stopped short
    // but still moving is not yet a block)
    const reason = res.reason && !(res.t > 0.999) ? res.reason : null;
    const B = reason ? ws.modBlocker(reason) : null;
    if (B) { ws.blockPanels = new Set([B]); ws.modBlock = true; ws.refreshStyles(); } else clearRed();
    if (reason && reason !== sig) { sig = reason; ws.note(ws.modBlockLine(reason), true); }
    return out;
  };
  g.end = (...a) => {
    clearRed();
    const out = end0(...a);
    if (last && last.reason && !(last.t > 0.999)) ws.note(ws.modBlockLine(last.reason, last.t > 1e-6 ? 'Stopped' : 'Blocked'), true);
    ws.modLast = null;
    return out;
  };
  g.cancel = (...a) => { clearRed(); ws.modLast = null; return cancel0(...a); };
  return g;
};
