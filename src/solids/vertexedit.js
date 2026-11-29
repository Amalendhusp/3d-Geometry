import * as THREE from 'three';
import { Shell } from './shell.js';
import { polyNormal } from './composition.js';

// Free-form editing of the assembled form: move vertices and edges.
//
// The form is its closed shell: vertices (named by their unedited
// positions, so shared vertices move as one), and faces as loops of
// vertices. Pinned vertices never move. Moving vertices go where you drag
// them. By default every face with four or more corners stays planar: the
// other free vertices of those faces move as little as possible to keep
// them flat (they are the "neighbours that must move"). Triangles are
// always flat, so a tetrahedron edits freely. Every result is checked:
// no edge under 5 mm, no collapsed or folded face, no turning inside out,
// no faces passing through each other. When the full move is not
// possible, the move stops at the furthest valid point and says why.

export const MIN_EDGE = 0.005;
export const MIN_ANGLE = 3; // degrees
const PLANAR_TOL = 1e-6;

// Vertices, faces and edges of a closed shell (panel rest positions).
export function editModel(shell) {
  const pos = new Map(), base = new Map();
  for (const p of shell.panels) {
    p.vid.forEach((id, i) => {
      const k = shell.vkeys[id];
      if (!pos.has(k)) { pos.set(k, p.verts[i].clone()); base.set(k, shell.vbase[id].clone()); }
    });
  }
  const faces = shell.panels.map((p) => ({ id: p.id, keys: p.vid.map((id) => shell.vkeys[id]), planar: p.vid.length > 3, normal: p.normal.clone() }));
  const nbr = new Map([...pos.keys()].map((k) => [k, new Set()]));
  const edges = new Map();
  for (const f of faces) {
    for (let i = 0; i < f.keys.length; i++) {
      const a = f.keys[i], b = f.keys[(i + 1) % f.keys.length];
      nbr.get(a).add(b); nbr.get(b).add(a);
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!edges.has(k)) edges.set(k, [a, b]);
    }
  }
  return { pos, base, faces, nbr, edges: [...edges.values()] };
}

// Smallest-eigenvalue eigenvector of a symmetric 3x3 matrix (Jacobi).
function smallestEigen(m) {
  const a = [[m[0], m[1], m[2]], [m[1], m[3], m[4]], [m[2], m[4], m[5]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    let off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-18) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-20) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  let j = 0;
  for (let k = 1; k < 3; k++) if (a[k][k] < a[j][j]) j = k;
  return new THREE.Vector3(v[0][j], v[1][j], v[2][j]).normalize();
}

// Weighted best-fit plane through points.
function fitPlane(pts, w) {
  let W = 0;
  const c = new THREE.Vector3();
  pts.forEach((p, i) => { c.addScaledVector(p, w[i]); W += w[i]; });
  c.divideScalar(W);
  const m = [0, 0, 0, 0, 0, 0];
  pts.forEach((p, i) => {
    const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z, k = w[i];
    m[0] += k * x * x; m[1] += k * x * y; m[2] += k * x * z; m[3] += k * y * y; m[4] += k * y * z; m[5] += k * z * z;
  });
  return { c, n: smallestEigen(m) };
}

function planarDev(pts) {
  const { c, n } = fitPlane(pts, pts.map(() => 1));
  let d = 0;
  for (const p of pts) d = Math.max(d, Math.abs(p.clone().sub(c).dot(n)));
  return d;
}

// Positions with the moving vertices at their targets, pinned ones fixed,
// and the others moved as little as possible so that every face with four
// or more corners is planar. Returns the positions and the worst face.
export function solvePlanar(model, start, pins, targets, iters = 400) {
  const P = new Map([...start].map(([k, v]) => [k, v.clone()]));
  for (const [k, v] of targets) P.set(k, v.clone());
  const locked = (k) => pins.has(k) || targets.has(k);
  // Only faces that the move can reach matter: those holding a moved corner,
  // and, through free corners, the faces they touch. Every other face keeps
  // the flatness it had (this keeps big forms fast).
  if (!model.byVert) {
    model.byVert = new Map();
    for (const f of model.faces) for (const k of f.keys) { if (!model.byVert.has(k)) model.byVert.set(k, []); model.byVert.get(k).push(f); }
  }
  const reach = new Set();
  const queue = [];
  for (const k of targets.keys()) for (const f of model.byVert.get(k) || []) if (!reach.has(f)) { reach.add(f); queue.push(f); }
  while (queue.length) {
    const f = queue.pop();
    for (const k of f.keys) {
      if (locked(k)) continue;
      for (const g of model.byVert.get(k) || []) if (!reach.has(g)) { reach.add(g); queue.push(g); }
    }
  }
  const quads = model.faces.filter((f) => f.planar && reach.has(f));
  let worst = { dev: 0, face: null };
  for (let it = 0; it < iters && quads.length; it++) {
    const acc = new Map();
    let dev = 0;
    for (const f of quads) {
      const pts = f.keys.map((k) => P.get(k));
      const w = f.keys.map((k) => (locked(k) ? 1e4 : 1));
      const { c, n } = fitPlane(pts, w);
      f.keys.forEach((k, i) => {
        const d = pts[i].clone().sub(c).dot(n);
        if (Math.abs(d) > dev) dev = Math.abs(d);
        if (locked(k)) return;
        if (!acc.has(k)) acc.set(k, { v: new THREE.Vector3(), n: 0 });
        const a = acc.get(k);
        a.v.addScaledVector(n, -d); a.n++;
      });
    }
    if (dev < 1e-10) break;
    // Nothing free to move: no iteration can help.
    if (!acc.size) break;
    for (const [k, a] of acc) P.get(k).addScaledVector(a.v, 1 / a.n);
  }
  // Alternating projections slow down (or stall) near degenerate shapes, such
  // as a form that was already reshaped once. If a face is still off, finish
  // with Newton steps on the flatness conditions themselves: a refusal then
  // means that no flat arrangement exists, not that the search gave up.
  if (quads.length && quads.some((f) => planarDev(f.keys.map((k) => P.get(k))) > 1e-9)) newtonPlanar(P, locked, quads);
  const bad = [];
  for (const f of quads) {
    const d = planarDev(f.keys.map((k) => P.get(k)));
    if (d > worst.dev) worst = { dev: d, face: f.id };
    if (d > 1e-6) bad.push(f.id);
  }
  return { P, dev: worst.dev, face: worst.face, bad };
}

// Flatness of a face with n corners is n-3 conditions: each corner after the
// third lies in the plane of the first three (a signed volume is zero).
// Gauss-Newton with the smallest correction that satisfies them; the free
// corners are the unknowns. Solves (J Jt + eps) y = -g by elimination.
function newtonPlanar(P, locked, quads, maxIt = 40) {
  const idx = new Map();
  const free = [];
  for (const f of quads) for (const k of f.keys) if (!locked(k) && !idx.has(k)) { idx.set(k, free.length); free.push(k); }
  if (!free.length) return;
  const cons = [];
  for (const f of quads) for (let j = 3; j < f.keys.length; j++) cons.push([f.keys[0], f.keys[1], f.keys[2], f.keys[j]]);
  if (!cons.length) return;
  const m = cons.length, nv = free.length * 3;
  const vol = (c) => { const [a, b, cc, d] = c.map((k) => P.get(k)); const u = b.clone().sub(a), v = cc.clone().sub(a), w = d.clone().sub(a); return u.dot(v.clone().cross(w)); };
  const resid = () => { let r = 0; for (const c of cons) r = Math.max(r, Math.abs(vol(c))); return r; };
  let r0 = resid();
  const scale = r0 > 0 ? 1 : 1;
  for (let it = 0; it < maxIt && r0 > 1e-13 * scale; it++) {
    const J = Array.from({ length: m }, () => new Float64Array(nv));
    const g = new Float64Array(m);
    cons.forEach((c, row) => {
      const [a, b, cc, d] = c.map((k) => P.get(k));
      const u = b.clone().sub(a), v = cc.clone().sub(a), w = d.clone().sub(a);
      g[row] = u.dot(v.clone().cross(w));
      const gd = u.clone().cross(v), gc = w.clone().cross(u), gb = v.clone().cross(w);
      const ga = gb.clone().add(gc).add(gd).negate();
      [[c[0], ga], [c[1], gb], [c[2], gc], [c[3], gd]].forEach(([k, gr]) => { if (!idx.has(k)) return; const o = idx.get(k) * 3; J[row][o] += gr.x; J[row][o + 1] += gr.y; J[row][o + 2] += gr.z; });
    });
    // A = J Jt + eps I
    const A = Array.from({ length: m }, () => new Float64Array(m + 1));
    let tr = 0;
    for (let i = 0; i < m; i++) for (let j = i; j < m; j++) { let sum = 0; for (let k = 0; k < nv; k++) sum += J[i][k] * J[j][k]; A[i][j] = A[j][i] = sum; if (i === j) tr += sum; }
    const eps = Math.max(1e-18, 1e-10 * tr / m);
    for (let i = 0; i < m; i++) { A[i][i] += eps; A[i][m] = -g[i]; }
    // elimination with partial pivoting
    for (let c0 = 0; c0 < m; c0++) {
      let piv = c0;
      for (let r = c0 + 1; r < m; r++) if (Math.abs(A[r][c0]) > Math.abs(A[piv][c0])) piv = r;
      if (Math.abs(A[piv][c0]) < 1e-300) continue;
      if (piv !== c0) { const t = A[piv]; A[piv] = A[c0]; A[c0] = t; }
      for (let r = c0 + 1; r < m; r++) { const f = A[r][c0] / A[c0][c0]; if (f === 0) continue; for (let k = c0; k <= m; k++) A[r][k] -= f * A[c0][k]; }
    }
    const y = new Float64Array(m);
    for (let i = m - 1; i >= 0; i--) { let sum = A[i][m]; for (let k = i + 1; k < m; k++) sum -= A[i][k] * y[k]; y[i] = Math.abs(A[i][i]) < 1e-300 ? 0 : sum / A[i][i]; }
    const dx = new Float64Array(nv);
    for (let i = 0; i < m; i++) for (let k = 0; k < nv; k++) dx[k] += J[i][k] * y[i];
    // backtracking: only accept a step that lowers the residual
    const saved = free.map((k) => P.get(k).clone());
    let step = 1, ok = false;
    for (let b = 0; b < 8; b++) {
      free.forEach((k, i) => { P.get(k).set(saved[i].x + step * dx[i * 3], saved[i].y + step * dx[i * 3 + 1], saved[i].z + step * dx[i * 3 + 2]); });
      const r1 = resid();
      if (r1 < r0) { r0 = r1; ok = true; break; }
      step /= 2;
    }
    if (!ok) { free.forEach((k, i) => P.get(k).copy(saved[i])); break; }
  }
}

function signedVolume(model, P) {
  let v = 0;
  for (const f of model.faces) {
    if (f.hidden) continue;
    const a = P.get(f.keys[0]);
    for (let i = 1; i < f.keys.length - 1; i++) {
      const b = P.get(f.keys[i]), c = P.get(f.keys[i + 1]);
      v += a.dot(new THREE.Vector3().crossVectors(b, c)) / 6;
    }
  }
  return v;
}

// Why a set of positions is not a valid form, or null.
export function checkForm(model, P) {
  for (const [a, b] of model.edges) if (P.get(a).distanceTo(P.get(b)) < MIN_EDGE) return 'an edge would get shorter than 5 mm';
  const polys = [];
  for (const f of model.faces) {
    const pts = f.keys.map((k) => P.get(k));
    // A face hidden between two solids only has to stay flat.
    if (f.hidden) { if (f.planar && planarDev(pts) > PLANAR_TOL) return `a face inside the form would bend out of plane`; continue; }
    const n = polyNormal(pts);
    let area = 0;
    const nn = pts.length;
    for (let i = 0; i < nn; i++) {
      const a = pts[(i + nn - 1) % nn], b = pts[i], c = pts[(i + 1) % nn];
      const u = a.clone().sub(b), w = c.clone().sub(b);
      const turn = new THREE.Vector3().crossVectors(w, u).dot(n);
      if (turn <= 0) return `face ${f.id} would stop being convex (a corner would fold in on itself)`;
      const ang = THREE.MathUtils.radToDeg(u.angleTo(w));
      if (ang < MIN_ANGLE) return `a corner of face ${f.id} would close to ${ang.toFixed(1)}°`;
      area += turn / 2;
    }
    if (area < 1e-6) return `face ${f.id} would collapse`;
    if (f.planar && planarDev(pts) > PLANAR_TOL) return `face ${f.id} would bend out of plane`;
    polys.push({ verts: pts.map((p) => p.clone()), normal: n, M: new THREE.Matrix4() });
  }
  // An open form (a net, a box without a lid) has no inside to turn out.
  if (!model.open && signedVolume(model, P) <= 1e-7) return 'the form would turn inside out';
  // Faces passing through each other (the shell's own test, on the closed form).
  let minEdge = Infinity;
  for (const [a, b] of model.edges) minEdge = Math.min(minEdge, P.get(a).distanceTo(P.get(b)));
  const fake = { panels: polys, edgeLen: minEdge, worldPoly: (p) => p.verts.map((v) => v.clone()), worldNormal: (p) => p.normal.clone() };
  if (Shell.prototype.overlaps.call(fake).pairs.length) return 'faces would pass through each other';
  return null;
}

// Move `moving` vertices along a path: at(key, t) is where a vertex
// should be at fraction t of the move (pinned ones stay), keeping faces
// planar. Returns the positions reached, the fraction of the move done
// (1 = all of it) and, if less, why it stopped.
export function editPath(model, start, pins, moving, at) {
  moving = moving.filter((k) => !pins.has(k));
  const attempt = (t) => {
    const targets = new Map(moving.map((k) => [k, at(k, t)]));
    const s = solvePlanar(model, start, pins, targets);
    if (s.dev > PLANAR_TOL) return { ok: false, P: s.P, reason: `face ${s.face} would have to bend: its pinned corners hold it` };
    const why = checkForm(model, s.P);
    return { ok: !why, P: s.P, reason: why };
  };
  const full = attempt(1);
  if (full.ok) return { t: 1, P: full.P, reason: null };
  let lo = 0, hi = 1, best = null;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const r = attempt(mid);
    if (r.ok) { lo = mid; best = r; } else hi = mid;
  }
  return { t: lo, P: best ? best.P : new Map([...start].map(([k, v]) => [k, v.clone()])), reason: full.reason };
}

// Move vertices by `delta`.
export function editTo(model, start, pins, moving, delta) {
  return editPath(model, start, pins, moving, (k, t) => start.get(k).clone().addScaledVector(delta, t));
}

// Best-fit plane (centre and normal) of some vertices.
export function groupPlane(start, keys) {
  const pts = keys.map((k) => start.get(k));
  const { c, n } = fitPlane(pts, pts.map(() => 1));
  return { c, n };
}

// Scale a group of vertices about its centre within its own plane (by
// `s` at the end of the move): the in-plane offsets shrink or grow, the
// offsets out of the plane stay.
export function scalePath(start, keys, s) {
  const { c, n } = groupPlane(start, keys);
  return (k, t) => {
    const v = start.get(k).clone().sub(c);
    const vn = n.clone().multiplyScalar(v.dot(n));
    return c.clone().add(vn).addScaledVector(v.sub(vn), 1 + (s - 1) * t);
  };
}

// What shape each face is, in words: "2 squares, 4 trapezoids".
export function faceShapes(model, P) {
  const tol = 5e-4, angTol = 0.5;
  const counts = new Map();
  const add = (k) => counts.set(k, (counts.get(k) || 0) + 1);
  for (const f of model.faces) {
    const p = f.keys.map((k) => P.get(k));
    const n = p.length;
    const side = p.map((v, i) => v.distanceTo(p[(i + 1) % n]));
    if (n === 3) {
      const [a, b, c] = side;
      const eq = (x, y) => Math.abs(x - y) < tol;
      add(eq(a, b) && eq(b, c) ? 'equilateral triangle' : eq(a, b) || eq(b, c) || eq(a, c) ? 'isosceles triangle' : 'scalene triangle');
      continue;
    }
    if (n !== 4) { add(`${n}-sided face`); continue; }
    const dir = (i) => p[(i + 1) % n].clone().sub(p[i]).normalize();
    const par = (i, j) => Math.abs(Math.abs(dir(i).dot(dir(j))) - 1) < 1e-6;
    const right = [0, 1, 2, 3].every((i) => Math.abs(THREE.MathUtils.radToDeg(dir(i).angleTo(dir((i + 1) % 4))) - 90) < angTol);
    const equal = side.every((x) => Math.abs(x - side[0]) < tol);
    if (right && equal) add('square');
    else if (right) add('rectangle');
    else if (par(0, 2) && par(1, 3)) add(equal ? 'rhombus' : 'parallelogram');
    else if (par(0, 2) || par(1, 3)) add('trapezoid');
    else add('quadrilateral');
  }
  const plural = (k, c) => (c === 1 ? k : k.endsWith('s') ? k : `${k}s`);
  return [...counts].map(([k, c]) => `${c} ${plural(k, c)}`).join(', ');
}

// Vertices (other than the moving ones) that moved, and edges whose length changed.
export function changes(model, start, P, moving, tol = 5e-4) {
  const moved = [...P.keys()].filter((k) => !moving.includes(k) && P.get(k).distanceTo(start.get(k)) > tol);
  const edges = model.edges.filter(([a, b]) => Math.abs(P.get(a).distanceTo(P.get(b)) - start.get(a).distanceTo(start.get(b))) > tol);
  return { moved, edges };
}

// Turn solved positions into the composition's edit map.
export function editsFrom(model, P) {
  const out = new Map();
  for (const [k, p] of P) if (p.distanceTo(model.base.get(k)) > 1e-9) out.set(k, p.clone());
  return out;
}
