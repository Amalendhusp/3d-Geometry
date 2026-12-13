import * as THREE from 'three';
import { polyNormal, isConvexLoop } from './composition.js';
import { validate, MIN_EDGE } from './recesscore.js';

// Edit (experiment): reshape a closed solid directly by moving its corners.
//
// A drag moves a set of corners by one offset: one corner (a vertex drag),
// the two ends of an edge (an edge drag) or every corner of a face (a face
// drag, the offset along the face's normal). The faces keep their corners
// and their order; a face that is no longer flat and convex is divided into
// flat convex panels along diagonals between its corners: the folds. A
// four-cornered face that twists takes the diagonal that folds outward (a
// mountain fold, as a box corner would), so the solid stays as full as it
// can; a larger face is split where it bends, so the flat part stays whole.
//
// Everything here works on a plain mesh ({ pts, faces: [{ key, loop }] },
// loops in outward order, as recesscore makes them), recomputed from the
// solid as it was when the drag began, so dragging back undoes the folds.

export const SEP = '~';          // a panel split off face 12 is keyed '12~1', '12~2', ...
export const STEP = 0.002;       // a drag is checked every 2 mm along the way
const MIN_AREA = 1e-6;           // a panel smaller than 1 mm² is no panel (m²)

const sub = (a, b) => new THREE.Vector3().subVectors(a, b);
const centroid = (P) => P.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(P.length);

function areaOf(P) {
  const s = new THREE.Vector3();
  for (let i = 0; i < P.length; i++) s.add(new THREE.Vector3().crossVectors(P[i], P[(i + 1) % P.length]));
  return s.length() / 2;
}

// Flat (to the same tolerance the validity check uses, with room to spare),
// convex and not degenerate.
export function flatConvex(P) {
  if (P.length < 3) return false;
  const n = polyNormal(P);
  if (!Number.isFinite(n.x) || n.lengthSq() < 0.5) return false;
  const c = centroid(P);
  const size = P.reduce((m, v) => Math.max(m, v.distanceTo(c)), 0);
  if (!(size > 1e-9)) return false;
  const lim = 0.5 * (1e-7 + size * 1e-6);
  for (const v of P) if (Math.abs(sub(v, c).dot(n)) > lim) return false;
  return isConvexLoop(P, n, 1e-7);
}

// Height of the corners of B (off the diagonal a-b) over the plane of A:
// negative when B folds down away from A's outside (a mountain fold).
function foldSide(pts, A, B, a, b) {
  const nA = polyNormal(A.map((k) => pts[k]));
  const o = pts[a];
  let s = 0;
  for (const k of B) if (k !== a && k !== b) s += sub(pts[k], o).dot(nA);
  return s;
}

// Divide a face (a loop of corner numbers) into flat convex panels.
// Returns { pieces: [loop], folds: [{ a, b, mountain }] }.
export function splitLoop(pts, L) {
  const P = L.map((k) => pts[k]);
  if (L.length <= 3 || flatConvex(P)) return { pieces: [L.slice()], folds: [] };
  const n = L.length;
  let best = null;
  let per = 0;
  for (let i = 0; i < n; i++) per += P[i].distanceTo(P[(i + 1) % n]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const A = L.slice(i, j + 1);
      const B = [...L.slice(j), ...L.slice(0, i + 1)];
      const okA = flatConvex(A.map((k) => pts[k])), okB = flatConvex(B.map((k) => pts[k]));
      const bad = (okA ? 0 : 1) + (okB ? 0 : 1);
      const a = L[i], b = L[j];
      const side = foldSide(pts, A, B, a, b) + foldSide(pts, B, A, a, b);
      const mountain = side < 0;
      const score = bad * 100 + (mountain ? 0 : 10) + pts[a].distanceTo(pts[b]) / per;
      if (!best || score < best.score) best = { score, A, B, a, b, mountain };
    }
  }
  const ra = splitLoop(pts, best.A), rb = splitLoop(pts, best.B);
  return { pieces: [...ra.pieces, ...rb.pieces], folds: [{ a: best.a, b: best.b, mountain: best.mountain }, ...ra.folds, ...rb.folds] };
}

// The solid with its corners at pts: each face of `base` as one or more
// flat panels. Panels keep the face's key (the first) or get key~j.
export function reshapeMesh(base, pts) {
  const faces = [], folds = [];
  for (const f of base.faces) {
    const r = splitLoop(pts, f.loop);
    r.pieces.forEach((loop, j) => faces.push({ key: j ? `${f.key}${SEP}${j}` : f.key, loop, of: f.key }));
    for (const fd of r.folds) folds.push({ ...fd, key: f.key });
  }
  return { mesh: { pts, faces, tol: base.tol }, folds };
}

// ------------------------------------------------------------ the drag

// A drag: which corners move, and the solid as it was. With folds false
// (Edit's "Allow new folds" off) every panel must stay flat as it is: a
// move that would twist one is a problem, so the drag stops before it.
export function planMove(base, ids, { folds = true } = {}) {
  const n0 = new Map(base.faces.map((f) => [f.key, polyNormal(f.loop.map((k) => base.pts[k]))]));
  return { base, ids: new Set(ids), n0, folds };
}

export function pointsAt(plan, d) {
  return plan.base.pts.map((p, k) => (plan.ids.has(k) ? p.clone().add(d) : p.clone()));
}

// Why the reshaped solid is not valid (or null): the checks Recess uses
// (closed, flat convex panels, edges of at least 5 mm, no face through
// another, not too thin, not flat), and no panel too small.
export function problemOf(plan, r) {
  const { mesh } = r;
  const changed = new Set(mesh.faces.filter((f) => f.loop.some((k) => plan.ids.has(k))).map((f) => f.key));
  // (a panel may face any way: a corner pushed deep in makes a dent whose
  // walls face back across it; only faces meeting, or too small, stop it)
  for (const f of mesh.faces) {
    if (areaOf(f.loop.map((k) => mesh.pts[k])) < MIN_AREA) return { code: 'degenerate', key: f.key };
  }
  if (plan.folds === false && r.folds.length) {
    const keys = [...new Set(r.folds.map((f) => f.key))];
    return { code: 'twist', key: keys[0], keys };
  }
  return validate(mesh, { changed, minEdge: MIN_EDGE });
}

export function evalAt(plan, d) {
  const r = reshapeMesh(plan.base, pointsAt(plan, d));
  r.d = d.clone();
  r.problem = problemOf(plan, r);
  return r;
}

// Move from offset `from` (valid) toward `to`, checking every STEP along the
// way; at the first problem, close in on the last valid offset. Returns
// { res (valid), problem, bad (the first invalid result) }.
export function dragTo(plan, from, to, okRes = null) {
  const L = from.distanceTo(to);
  const steps = Math.min(40, Math.max(1, Math.ceil(L / STEP)));
  let okD = from.clone();
  let ok = okRes;
  for (let s = 1; s <= steps; s++) {
    const d = from.clone().lerp(to, s / steps);
    const r = evalAt(plan, d);
    if (!r.problem) { okD = d; ok = r; continue; }
    let lo = okD, hi = d, bad = r;
    for (let it = 0; it < 24 && lo.distanceTo(hi) > 2e-5; it++) {
      const mid = lo.clone().lerp(hi, 0.5);
      const rm = evalAt(plan, mid);
      if (rm.problem) { hi = mid; bad = rm; } else { lo = mid; ok = rm; }
    }
    return { res: ok && ok.d.distanceTo(lo) < 1e-12 ? ok : evalAt(plan, lo), problem: bad.problem, bad };
  }
  return { res: ok || evalAt(plan, okD), problem: null, bad: null };
}

// Where two faces of a mesh meet: the part of each face's outline that lies
// inside the other (a segment, a point, or nothing for faces that only lie
// too close).
export function contactOf(mesh, keyA, keyB) {
  const fa = mesh.faces.find((f) => f.key === keyA), fb = mesh.faces.find((f) => f.key === keyB);
  if (!fa || !fb) return [];
  const A = fa.loop.map((k) => mesh.pts[k]), B = fb.loop.map((k) => mesh.pts[k]);
  const inside = (p, Q) => {
    const n = polyNormal(Q);
    for (let i = 0; i < Q.length; i++) {
      const e = sub(Q[(i + 1) % Q.length], Q[i]);
      if (new THREE.Vector3().crossVectors(e, sub(p, Q[i])).dot(n) < -1e-7) return false;
    }
    return true;
  };
  const cut = (Pp, Q) => {
    const n = polyNormal(Q), o = Q[0];
    const out = [];
    for (let i = 0; i < Pp.length; i++) {
      const a = Pp[i], b = Pp[(i + 1) % Pp.length];
      const da = sub(a, o).dot(n), db = sub(b, o).dot(n);
      if ((da > 0) === (db > 0) || Math.abs(da - db) < 1e-15) continue;
      const p = a.clone().lerp(b, da / (da - db));
      if (inside(p, Q)) out.push(p);
    }
    return out;
  };
  const pts = [...cut(A, B), ...cut(B, A)];
  if (!pts.length) {
    // (faces lying on or against each other: the corner of one nearest the
    // other, where it lies over it)
    let best = null;
    for (const [Pp, Q] of [[A, B], [B, A]]) {
      const n = polyNormal(Q), o = Q[0];
      for (const v of Pp) {
        const d = Math.abs(sub(v, o).dot(n));
        const q = v.clone().addScaledVector(n, -sub(v, o).dot(n));
        if (inside(q, Q) && (!best || d < best.d)) best = { d, p: v.clone().lerp(q, 0.5) };
      }
    }
    return best ? [best.p] : [];
  }
  if (pts.length < 2) return pts;
  let p = pts[0], q = pts[1];
  for (const r of pts) for (const s of pts) if (r.distanceTo(s) > p.distanceTo(q)) { p = r; q = s; }
  return [p, q];
}

export function faceNormal(mesh, key) {
  const f = mesh.faces.find((x) => x.key === key);
  return f ? polyNormal(f.loop.map((k) => mesh.pts[k])) : null;
}
