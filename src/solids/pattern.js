// The flat pattern of several faces: each face's own frame (as art.js keeps
// it) placed in one shared 2D frame, the way the faces lie when they are
// unfolded along the edges between them. Merge uses it to see whether a
// pattern piece would overlap itself when flat; Texture uses it to lay one
// picture across several faces, so the print runs on across their folds.
//
// Maps are 2×3 affine matrices [a, b, c, d, e, f]: (x, y) → (a x + c y + e,
// b x + d y + f), the same form art.js stores a painting's placement in.

import * as THREE from 'three';

export const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
export const inv = (M) => {
  const det = M[0] * M[3] - M[1] * M[2];
  if (Math.abs(det) < 1e-30) return null;
  const a = M[3] / det, b = -M[1] / det, c = -M[2] / det, d = M[0] / det;
  return [a, b, c, d, -(a * M[4] + c * M[5]), -(b * M[4] + d * M[5])];
};
export const apply = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
export const ID = [1, 0, 0, 1, 0, 0];

// A face's flat frame as art.js keeps it (origin at the middle of its
// corners, u along its first edge, v across).
export function frameOf(verts, normal) {
  const n = verts.length;
  const O = verts.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(n);
  const ux = verts[1].clone().sub(verts[0]).normalize();
  const nn = normal.clone().normalize();
  const vy = new THREE.Vector3().crossVectors(nn, ux).normalize();
  const uv = verts.map((v) => { const d = v.clone().sub(O); return [d.dot(ux), d.dot(vy)]; });
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [u, v] of uv) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  return { O, ux, vy, nn, uv, u0, u1, v0, v1, w: u1 - u0, h: v1 - v0 };
}

// The turn and shift that take a to A and b to B (|ab| = |AB|).
function rigid(a, b, A, B) {
  const t = Math.atan2(B[1] - A[1], B[0] - A[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  const c = Math.cos(t), s = Math.sin(t);
  return [c, s, -s, c, A[0] - (c * a[0] - s * a[1]), A[1] - (s * a[0] + c * a[1])];
}
// The mirror across the line through a and b.
function mirror(a, b) {
  const t = 2 * Math.atan2(b[1] - a[1], b[0] - a[0]);
  const c = Math.cos(t), s = Math.sin(t);
  return [c, s, s, -c, a[0] - (c * a[0] + s * a[1]), a[1] - (s * a[0] - c * a[1])];
}
const centre = (P) => P.reduce((s, q) => [s[0] + q[0] / P.length, s[1] + q[1] / P.length], [0, 0]);
const crossAt = (A, B, p) => (B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]);

// Lay the faces of `scope` (a Set of panels) flat around `anchor`, which keeps
// its own frame. `levelOf(e)` says which edges may be unfolded across and in
// what order (0 first, then 1, …; below 0: never): the faces reached across
// the lowest levels are placed first, so a merged piece is laid out whole
// before anything else is hung on it. Returns a Map panel → { G (its frame →
// the pattern), fr, poly (its corners in the pattern), via (the edge it was
// reached across), parent }.
export function patternLayout(sh, anchor, scope, levelOf) {
  const out = new Map();
  const fr0 = frameOf(anchor.verts, anchor.normal);
  out.set(anchor, { G: ID.slice(), fr: fr0, poly: fr0.uv.map((q) => q.slice()), via: null, parent: null });
  for (let guard = 0; guard < 5000; guard++) {
    let best = null;
    for (const [P] of out) {
      for (let i = 0; i < P.edges.length; i++) {
        const e = P.edges[i];
        if (!e || !e.shared || e.uses.length !== 2) continue;
        const lv = levelOf(e);
        if (!(lv >= 0)) continue;
        const Q = sh.other(e, P);
        if (!Q || out.has(Q) || !scope.has(Q)) continue;
        if (!best || lv < best.lv) best = { lv, P, i, e, Q };
      }
      if (best && best.lv === 0) break;
    }
    if (!best) break;
    const { P, i, e, Q } = best;
    const o = out.get(P);
    const n = P.verts.length;
    const u = e.uses.find((x) => x.panel === Q);
    const j = u.i, m = Q.verts.length;
    const frQ = frameOf(Q.verts, Q.normal);
    const A = apply(o.G, ...o.fr.uv[i]), B = apply(o.G, ...o.fr.uv[(i + 1) % n]);
    // (the corner of Q at P's corner i: by the corner ids the edge shares)
    const flip = P.vid && Q.vid ? P.vid[i] === Q.vid[(j + 1) % m] : true;
    const a2 = flip ? frQ.uv[(j + 1) % m] : frQ.uv[j], b2 = flip ? frQ.uv[j] : frQ.uv[(j + 1) % m];
    let G = rigid(a2, b2, A, B);
    // Q lies across the edge from P (a face turned the other way is mirrored)
    const sP = crossAt(A, B, centre(o.poly)), sQ = crossAt(A, B, apply(G, ...centre(frQ.uv)));
    if (sP * sQ > 0) G = mul(G, mirror(a2, b2));
    out.set(Q, { G, fr: frQ, poly: frQ.uv.map((q) => apply(G, q[0], q[1])), via: e, parent: P });
  }
  return out;
}

// ------------------------------------------------------------ overlaps

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let k = p.length - 1; k >= 0; k--) { const q = p[k]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// Two convex polygons overlap by more than `tol` (touching is not overlapping).
function convexOverlap(A, B, tol) {
  for (const S of [A, B]) {
    for (let i = 0; i < S.length; i++) {
      const a = S[i], b = S[(i + 1) % S.length];
      let x = -(b[1] - a[1]), y = b[0] - a[0];
      const len = Math.hypot(x, y);
      if (len < 1e-12) continue;
      x /= len; y /= len;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of A) { const d = p[0] * x + p[1] * y; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const p of B) { const d = p[0] * x + p[1] * y; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= tol) return false;
    }
  }
  return true;
}

// Pairs of faces of a pattern that overlap (by their convex outlines).
export function patternOverlaps(lay, tol) {
  const list = [...lay].map(([p, o]) => ({ p, h: hull(o.poly) }));
  const pairs = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (convexOverlap(list[i].h, list[j].h, tol)) pairs.push([list[i].p, list[j].p]);
  return pairs;
}

// The edges a layout was unfolded across between faces a and b.
export function patternPath(lay, a, b) {
  const up = (x) => { const l = []; for (let p = x; p; p = lay.get(p).parent) l.push(p); return l; };
  const A = up(a), B = up(b);
  const inB = new Set(B);
  const lca = A.find((p) => inB.has(p));
  const edges = [];
  for (const p of A) { if (p === lca) break; edges.push(lay.get(p).via); }
  for (const p of B) { if (p === lca) break; edges.push(lay.get(p).via); }
  return edges;
}
