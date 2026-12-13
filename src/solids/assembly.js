// Edit with folds and Recess on a joined assembly: solids joined face to
// face (the faces where they meet are hidden inside). Both tools work on the
// outside shell, on features away from the joins:
//
//  - The faces where the solids meet stay exactly where they are: every
//    corner of a join stays put, and its edges stay edges of the shell.
//  - Each solid on either side of a join must stay a valid solid of its own
//    (closed by its joining face: not flattened, no face through another,
//    none closer than 5 mm to another). That keeps the join intact.
//  - A drag that would break either stops at the last valid position, and
//    Info says why. Each drag is one Undo step.
//  - The net is worked out again from the outside shell; the hidden joining
//    faces are kept, so Cut & Join still splits the solids with both
//    joining faces whole.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { hooks, validate, MIN_EDGE } from './recesscore.js';

const W = SolidsWorkspace.prototype;
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };
const ekey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// ------------------------------------------------------------ the target

const target0 = W.recessTarget;
W.recessTarget = function (P) {
  const r = target0.call(this, P);
  if (!r.error || !/joined/.test(r.error)) return r;
  const comp = this.componentOf(P);
  const vis = new Set(comp.map((p) => p.solidId));
  const pcs = this.comp.pieces.filter((pc) => vis.has(pc.id));
  if (pcs.length !== comp.length) return r;
  const hidden = this.objectPieces(comp).filter((pc) => !vis.has(pc.id));
  const joins = this.joinRims(hidden);
  if (!joins.length) return r;
  return { comp, pcs, hidden, joins, joined: true };
};

// The outlines where the solids meet: each pair of hidden faces that lie on
// one another gives one.
W.joinRims = function (hidden) {
  const out = [];
  const used = new Set();
  const same = (a, b) => a.verts.length === b.verts.length && a.verts.every((v) => b.verts.some((w) => w.distanceTo(v) < 1e-6));
  for (const a of hidden) {
    if (used.has(a.id)) continue;
    const b = hidden.find((x) => x !== a && !used.has(x.id) && same(a, x));
    used.add(a.id);
    if (b) used.add(b.id);
    out.push({ pts: a.verts.map((v) => v.clone()), ids: b ? [a.id, b.id] : [a.id] });
  }
  return out;
};

const elig0 = W.recessEligible;
W.recessEligible = function () {
  if (elig0.call(this)) return true;
  const sh = this.shell;
  if (!sh || !sh.panels.length || !(sh.internal || []).length) return false;
  return sh.pieces().some((c) => c.every((p) => this.isPiecePanel(p) && isIdentity(p.M)) && this.restClosed(c));
};

// ------------------------------------------------------------ the check

// A check for the meshes of a drag on a joined assembly: null while every
// join is intact and each solid around it valid, else { code: 'join', ... }.
export function joinCheck(joins, minEdge = MIN_EDGE, { units = true } = {}) {
  return (mesh) => {
    const used = new Set();
    for (const f of mesh.faces) for (const k of f.loop) used.add(k);
    const tol2 = 1e-10;
    const at = (v) => { for (const k of used) if (mesh.pts[k].distanceToSquared(v) < tol2) return k; return -1; };
    // directed edges: which face uses a→b
    const dir = new Map();
    mesh.faces.forEach((f, fi) => { const L = f.loop; for (let i = 0; i < L.length; i++) dir.set(`${L[i]}>${L[(i + 1) % L.length]}`, fi); });
    const rims = [];
    const rimEdges = new Set();
    for (const [rim, j] of joins.entries()) {
      const idx = j.pts.map(at);
      if (idx.some((k) => k < 0)) return { code: 'join', kind: 'moved', key: null, rim };
      for (let i = 0; i < idx.length; i++) {
        const a = idx[i], b = idx[(i + 1) % idx.length];
        if (!dir.has(`${a}>${b}`) || !dir.has(`${b}>${a}`)) return { code: 'join', kind: 'moved', key: null, rim };
        rimEdges.add(ekey(a, b));
      }
      rims.push(idx);
    }
    if (!units) return null;
    // the solids: faces joined across any edge but a join's
    const par = mesh.faces.map((_, i) => i);
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    for (const [k, fi] of dir) {
      const [a, b] = k.split('>').map(Number);
      if (rimEdges.has(ekey(a, b))) continue;
      const fj = dir.get(`${b}>${a}`);
      if (fj == null) continue;
      const x = find(fi), y = find(fj);
      if (x !== y) par[x] = y;
    }
    const groups = new Map();
    mesh.faces.forEach((f, fi) => { const r = find(fi); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(fi); });
    for (const list of groups.values()) {
      const mine = new Set(list);
      const caps = [];
      rims.forEach((idx, ri) => {
        // the solid uses the join's edges one way; its joining face, the
        // other. (Where three solids meet, an edge of one join can belong to
        // a third solid, so the side that holds most of the edges decides.)
        let fwd = 0, back = 0;
        for (let i = 0; i < idx.length; i++) {
          const a = idx[i], b = idx[(i + 1) % idx.length];
          if (mine.has(dir.get(`${a}>${b}`))) fwd++;
          if (mine.has(dir.get(`${b}>${a}`))) back++;
        }
        if (fwd * 2 > idx.length && fwd >= back) caps.push({ key: `join:${ri}`, loop: idx.slice().reverse() });
        else if (back * 2 > idx.length) caps.push({ key: `join:${ri}`, loop: idx.slice() });
      });
      const unit = { pts: mesh.pts, faces: [...list.map((fi) => mesh.faces[fi]), ...caps], tol: mesh.tol };
      const p = validate(unit, { minEdge });
      if (p) return { code: 'join', kind: 'unit', key: p.key != null && !String(p.key).startsWith('join:') ? p.key : null, other: p.other != null && !String(p.other).startsWith('join:') ? p.other : null, inner: p };
    }
    return null;
  };
}

// ------------------------------------------------------------ the drags

const attach = (ws, job, tgt, mesh) => {
  if (!tgt || !tgt.joined || job.error) return;
  let check = joinCheck(tgt.joins);
  // (an assembly whose solids do not each check out at the start is still
  // held to its joins: their corners and edges stay where they are)
  if (check(mesh)) check = joinCheck(tgt.joins, MIN_EDGE, { units: false });
  if (check(mesh)) return;
  job.joinCheck = check;
  job.joinPieces = tgt.hidden;
  const P = ws.shell.panelById.get(job.pid);
  const pc = P && ws.comp.piece(P.solidId);
  if (pc && pc.origin != null) job.origin = pc.origin;
};

const reshapeStart0 = W.reshapeStart;
W.reshapeStart = function (P, pick, tgt, ptr) {
  const job = reshapeStart0.call(this, P, pick, tgt, ptr);
  attach(this, job, tgt, job.base);
  // what is grabbed lies on a join (a corner, an end of an edge, a corner of
  // a face): it cannot move. Nothing shows at the press; a drag (or a tap)
  // outlines that join in red.
  if (job.joinCheck) {
    job.joinRims = tgt.joins.map((j) => j.pts);
    const on = (pts) => [...job.plan.ids].some((k) => pts.some((r) => r.distanceTo(job.base.pts[k]) < 1e-6));
    job.onJoinRims = job.joinRims.filter(on);
    job.onJoin = job.onJoinRims.length > 0;
  }
  return job;
};
const recessStart0 = W.recessStart;
W.recessStart = function (P, pick, tgt, ptr, hit) {
  const job = recessStart0.call(this, P, pick, tgt, ptr, hit);
  attach(this, job, tgt, job.mesh);
  if (job.joinCheck) job.joinRims = tgt.joins.map((j) => j.pts);
  return job;
};

const withCheck = (f) => function (job, ...a) {
  if (!job || !job.joinCheck) return f.call(this, job, ...a);
  const prev = hooks.extra;
  hooks.extra = job.joinCheck;
  try { return f.call(this, job, ...a); } finally { hooks.extra = prev; }
};
W.reshapeTo = withCheck(W.reshapeTo);
W.recessTo = withCheck(W.recessTo);

// Commit: a solid set back on the table moves its hidden joining faces with
// it (so the solids stay joined).
const withJoins = (f) => function (job, before) {
  if (!job || !job.joinPieces || !job.res || !job.res.mesh) return f.call(this, job, before);
  const m = job.res.mesh;
  let low = Infinity;
  for (const fc of m.faces) for (const k of fc.loop) low = Math.min(low, m.pts[k].y);
  const dy = job.low0 < this.edgeLen * 1e-3 && Number.isFinite(low) ? job.low0 - low : 0;
  if (Math.abs(dy) < 1e-9) return f.call(this, job, before);
  const rk = this.rebuildKeep;
  this.rebuildKeep = (mutate, opts) => rk.call(this, (st) => {
    mutate(st);
    for (const pc of job.joinPieces) { const q = this.comp.piece(pc.id); if (q) q.verts = q.verts.map((v) => new THREE.Vector3(v.x, v.y + dy, v.z)); }
  }, opts);
  try { return f.call(this, job, before); } finally { delete this.rebuildKeep; }
};
W.reshapeCommit = withJoins(W.reshapeCommit);
W.recessCommit = withJoins(W.recessCommit);

// ------------------------------------------------------------ the reasons

const joinName = (k) => (k != null && String(k).startsWith('join:') ? 'the joining face' : null);
const rName0 = W.reshapeName;
W.reshapeName = function (job, key) { return joinName(key) || rName0.call(this, job, key); };
const rFace0 = W.recessFace;
W.recessFace = function (job, key) { return joinName(key) || rFace0.call(this, job, key); };

const joinWhy = (e, inner) => (e.kind === 'moved'
  ? 'the faces where the solids are joined would move (a corner or an edge of the join is part of what moves); edit features away from the join'
  : `the join would break: on that side of the join, ${inner}`);
const rWhy0 = W.reshapeWhy;
W.reshapeWhy = function (job, e) { return e && e.code === 'join' ? joinWhy(e, rWhy0.call(this, job, e.inner)) : rWhy0.call(this, job, e); };
const cWhy0 = W.recessWhy;
W.recessWhy = function (job, e) { return e && e.code === 'join' ? joinWhy(e, cWhy0.call(this, job, e.inner)) : cWhy0.call(this, job, e); };
