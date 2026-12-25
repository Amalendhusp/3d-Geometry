import * as THREE from 'three';
import { polyNormal, isConvexLoop } from './composition.js';
import { polysIntersect } from './shell.js';

// Recess: the geometry behind pushing and pulling the features of a closed
// solid. Everything here works on a plain mesh (corner positions shared by
// the faces that meet there, and each face a loop of corner numbers in
// outward order), so it does not care whether the solid was placed from 3D
// Objects, built from shapes or imported: the guides come from the faces as
// they are now, every time.
//
// A face moves along its own normal, keeping its orientation. Each of its
// corners runs along its guide: the line where the two faces beside that
// corner meet, which is the edge leaving the corner. The new corners are
// where the guides cross the moved plane; the faces beside it extend or trim
// in their own planes. Parallel guides keep the face's size, diverging ones
// grow it, guides meeting at one point shrink it to a vertex and guides
// meeting at two points shrink it to an edge. A face whose guides all reach
// the far ends of their edges together (a pocket floor reaching the rim)
// lies flush with the faces there and becomes one face with them; pulled on,
// it rises as a raised face with the outline it had when the drag began.
//
// An edge or a corner pushed in is cut off by a plane with equal setbacks on
// the faces (edge) or edges (corner) that meet there: a bevel, or a corner
// sliced off.

export const MIN_EDGE = 0.005; // no edge shorter than 5 mm (as for Edit)
export const SNAP = 0.01; // a collapse, or the rim, within 10 mm snaps to it
const EPS_T = 2e-5; // events this close together (m) happen at once
const MERGE = 4e-5; // corners this close together (m) are one corner
const ON = 1e-9; // a corner this close to a cut's plane (m) lies on it

const sub = (a, b) => new THREE.Vector3().subVectors(a, b);

// ------------------------------------------------------------------ mesh

function dedupe(loop) {
  const out = [];
  for (const k of loop) if (out[out.length - 1] !== k) out.push(k);
  while (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
  return out;
}

// polys: [{ key, verts: Vector3[] }] -> { pts, faces: [{ key, loop }], tol }
export function meshFrom(polys, tol = 2e-6) {
  const pts = [];
  const cells = new Map();
  const h = tol * 4;
  const id = (v) => {
    const cx = Math.floor(v.x / h), cy = Math.floor(v.y / h), cz = Math.floor(v.z / h);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (list) for (const k of list) if (pts[k].distanceTo(v) < tol) return k;
    }
    pts.push(v.clone());
    const key = `${cx},${cy},${cz}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(pts.length - 1);
    return pts.length - 1;
  };
  const faces = polys.map((p) => ({ key: p.key, loop: dedupe(p.verts.map(id)) }));
  return { pts, faces, tol };
}

export function meshPolys(mesh) {
  return mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => mesh.pts[k].clone()) }));
}

const facePts = (mesh, f) => f.loop.map((k) => mesh.pts[k]);
const normalOf = (mesh, f) => polyNormal(facePts(mesh, f));

function edgeMap(mesh) {
  const m = new Map();
  mesh.faces.forEach((f, fi) => {
    const L = f.loop, n = L.length;
    for (let i = 0; i < n; i++) {
      const k = `${L[i]},${L[(i + 1) % n]}`;
      m.set(k, m.has(k) ? -1 : fi);
    }
  });
  return m;
}

const succ = (loop, v) => loop[(loop.indexOf(v) + 1) % loop.length];
const pred = (loop, v) => loop[(loop.indexOf(v) + loop.length - 1) % loop.length];

// Is the mesh a closed surface (every edge between exactly two faces, in
// opposite directions, and the faces round every corner one fan)?
export function closedProblem(mesh) {
  const de = new Map();
  const at = new Map();
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    if (f.loop.length < 3) return { code: 'degenerate', key: f.key };
    if (new Set(f.loop).size !== f.loop.length) return { code: 'pinched', key: f.key };
    const L = f.loop, n = L.length;
    for (let i = 0; i < n; i++) {
      const k = `${L[i]},${L[(i + 1) % n]}`;
      if (de.has(k)) return { code: 'nonmanifold', key: f.key };
      de.set(k, fi);
      if (!at.has(L[i])) at.set(L[i], []);
      at.get(L[i]).push(fi);
    }
  }
  for (const [k, fi] of de) {
    const [a, b] = k.split(',');
    if (!de.has(`${b},${a}`)) return { code: 'open', key: mesh.faces[fi].key };
  }
  for (const [v, list] of at) {
    let cur = list[0], seen = 0;
    do {
      const y = succ(mesh.faces[cur].loop, v);
      cur = de.get(`${y},${v}`);
      seen++;
    } while (cur !== list[0] && seen <= list.length);
    if (seen !== list.length) return { code: 'pinched', key: mesh.faces[list[0]].key };
  }
  return null;
}

export function volumeOf(mesh) {
  let v = 0;
  for (const f of mesh.faces) {
    const P = facePts(mesh, f);
    for (let i = 1; i + 1 < P.length; i++) v += P[0].dot(new THREE.Vector3().crossVectors(P[i], P[i + 1]));
  }
  return v / 6;
}

// Corners that are straight in every face that uses them go.
function tidy(mesh) {
  const uses = new Map();
  for (const f of mesh.faces) for (const k of f.loop) uses.set(k, (uses.get(k) || 0) + 1);
  const straightIn = (f, k) => {
    const a = mesh.pts[pred(f.loop, k)], b = mesh.pts[k], c = mesh.pts[succ(f.loop, k)];
    const u = sub(b, a), w = sub(c, b);
    const lu = u.length(), lw = w.length();
    return lu > 1e-12 && lw > 1e-12 && u.dot(w) / (lu * lw) > 1 - 1e-9;
  };
  const drop = new Set();
  for (const k of uses.keys()) {
    const fs = mesh.faces.filter((f) => f.loop.includes(k));
    if (fs.length <= 2 && fs.every((f) => f.loop.length > 3 && straightIn(f, k))) drop.add(k);
  }
  if (!drop.size) return mesh;
  return { ...mesh, faces: mesh.faces.map((f) => (f.loop.some((k) => drop.has(k)) ? { key: f.key, loop: f.loop.filter((k) => !drop.has(k)) } : f)) };
}

// ------------------------------------------------------------- validity

// Why a proposed mesh is not a valid solid, or null. `changed`: keys of the
// faces that changed (only they are checked for short edges and crossings);
// `start`: the mesh before, for faces that must not turn over; `flipOk`:
// keys of faces that may (walls passing through the rim).
// An extra check a tool may set for the length of a drag (a joined
// assembly's joins: assembly.js). It sees each mesh that passed the checks
// below and returns a problem or null.
export const hooks = { extra: null };

export function validate(mesh, opts = {}) {
  const r = validate0(mesh, opts);
  if (r || !hooks.extra) return r;
  const f = hooks.extra;
  hooks.extra = null;   // (its own checks run without it)
  try { return f(mesh) || null; } finally { hooks.extra = f; }
}

function validate0(mesh, { changed = null, start = null, flipOk = null, minEdge = MIN_EDGE } = {}) {
  const pr = closedProblem(mesh);
  if (pr) return pr;
  const ch = (f) => !changed || changed.has(f.key);
  const info = mesh.faces.map((f) => {
    const poly = facePts(mesh, f);
    const n = polyNormal(poly);
    const c = poly.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(poly.length);
    return { f, poly, n, c };
  });
  for (const it of info) {
    const size = it.poly.reduce((m, v) => Math.max(m, v.distanceTo(it.c)), 0);
    if (!(size > 1e-9) || !Number.isFinite(it.n.x)) return { code: 'degenerate', key: it.f.key };
    for (const v of it.poly) if (Math.abs(sub(v, it.c).dot(it.n)) > 1e-7 + size * 1e-6) return { code: 'bent', key: it.f.key };
    if (!isConvexLoop(it.poly, it.n, 1e-7)) return { code: 'concave', key: it.f.key };
    if (ch(it.f)) {
      for (let i = 0; i < it.poly.length; i++) {
        const len = it.poly[i].distanceTo(it.poly[(i + 1) % it.poly.length]);
        if (len < minEdge - 1e-9) return { code: 'short', key: it.f.key, len };
      }
    }
  }
  if (start) {
    const n0 = new Map(start.faces.map((f) => [f.key, normalOf(start, f)]));
    for (const it of info) {
      if (flipOk && flipOk.has(it.f.key)) continue;
      const m = n0.get(it.f.key);
      if (m && it.n.dot(m) < 0.5) return { code: 'flip', key: it.f.key };
    }
  }
  if (!(volumeOf(mesh) > 1e-9)) return { code: 'volume', key: null };
  // Faces passing through each other: each face drawn in a little from its
  // edges (so faces that only share an edge or a corner do not count).
  const inset = MIN_EDGE * 0.1, tol = 2e-4;
  const sh = info.map((it) => {
    const poly = it.poly.map((v) => { const d = sub(v, it.c); const len = d.length(); return it.c.clone().addScaledVector(d, Math.max(0, len - inset) / len); });
    const box = new THREE.Box3().setFromPoints(poly).expandByScalar(tol);
    return { n: it.n, c: it.c, poly, box, ch: ch(it.f), key: it.f.key };
  });
  for (let i = 0; i < sh.length; i++) {
    for (let j = i + 1; j < sh.length; j++) {
      if (!sh[i].ch && !sh[j].ch) continue;
      if (!sh[i].box.intersectsBox(sh[j].box)) continue;
      if (polysIntersect(sh[i], sh[j], tol)) return { code: 'cross', key: sh[i].ch ? sh[i].key : sh[j].key, other: sh[i].ch ? sh[j].key : sh[i].key };
    }
  }
  // Faces lying parallel and over one another closer than the shortest
  // edge (a floor down on the bottom, a face up against another): too thin.
  for (let i = 0; i < sh.length; i++) {
    for (let j = 0; j < sh.length; j++) {
      if (i === j || !sh[i].ch || (sh[j].ch && j < i)) continue;
      if (sh[i].n.dot(sh[j].n) > -0.9995) continue;
      const gap = Math.abs(sub(sh[j].c, sh[i].c).dot(sh[i].n));
      if (gap >= minEdge - 1e-9 || gap < tol) continue;
      const shift = sh[i].n.clone().multiplyScalar(sub(sh[i].c, sh[j].c).dot(sh[i].n));
      const B = { n: sh[j].n, c: sh[j].c.clone().add(shift), poly: sh[j].poly.map((v) => v.clone().add(shift)) };
      if (polysIntersect(sh[i], B, tol)) return { code: 'thin', key: sh[i].key, other: sh[j].key, gap };
    }
  }
  return null;
}

// ------------------------------------------------------------- face drag

// The guides of face fi: for each corner, the edge leaving it (the line
// where the faces either side of the corner meet) and how fast the corner
// runs along it as the face's plane moves (one unit along the face's normal
// per unit of t). Also when each edge of the face shrinks to nothing and when
// each corner reaches the far end of its guide edge.
export function planFace(mesh, fi, opts = {}) {
  const { pts } = mesh;
  const F = mesh.faces[fi];
  const L = F.loop, m = L.length;
  const n = normalOf(mesh, F);
  const de = edgeMap(mesh);
  const nrm = mesh.faces.map((f) => normalOf(mesh, f));
  const err = (code, extra = {}) => ({ error: { code, key: F.key, ...extra } });
  // A face lying flat with the one beside it is part of a larger flat
  // surface: on its own it has no edge to slide along there.
  const p0 = pts[L[0]];
  for (let i = 0; i < m; i++) {
    const g = de.get(`${L[(i + 1) % m]},${L[i]}`);
    if (g == null || g < 0) return err('open');
    if (nrm[g].dot(n) > 1 - 1e-9 && mesh.faces[g].loop.every((k) => Math.abs(sub(pts[k], p0).dot(n)) < 1e-7)) return err('flatneighbour', { other: mesh.faces[g].key });
  }
  const corners = [];
  for (let i = 0; i < m; i++) {
    const v = L[i], prev = L[(i + m - 1) % m], next = L[(i + 1) % m];
    const A = de.get(`${v},${prev}`), B = de.get(`${next},${v}`);
    if (A == null || B == null || A < 0 || B < 0) return err('open');
    if (A === B) return err('straight', { corner: i });
    // The faces round the corner, from B round to A (F is between A and B).
    const fan = [B];
    for (let cur = B, guard = 0; cur !== A;) {
      const y = succ(mesh.faces[cur].loop, v);
      const nx = de.get(`${y},${v}`);
      if (nx == null || nx < 0 || nx === fi || ++guard > 64) return err('open');
      fan.push(nx);
      cur = nx;
    }
    const same = (f, g) => nrm[f].dot(nrm[g]) > 1 - 1e-9;
    if (same(A, B)) {
      // A straight stretch of the rim (a surface of several flat faces that
      // runs on across a seam, opts.straight): the one edge leaving it,
      // between the two flat faces beside it, is its guide.
      if (!opts.straight || fan.length !== 2) return err('flatsides', { corner: i });
      const w = succ(mesh.faces[fan[0]].loop, v);
      const g = sub(pts[v], pts[w]);
      if (g.length() < 1e-12) return err('flatsides', { corner: i });
      g.normalize();
      const gn = g.dot(n);
      if (Math.abs(gn) < 1e-6) return err('parallel', { corner: i });
      corners.push({ i, v, w, p0: pts[v].clone(), d: g.clone().divideScalar(gn), tw: sub(pts[w], pts[v]).dot(n), A, B });
      continue;
    }
    // A run of faces flat with B, then a run flat with A: one guide edge
    // between them. Anything else has more than one edge leaving the corner.
    let j = 0;
    while (j < fan.length && same(fan[j], B)) j++;
    let k = j;
    while (k < fan.length && same(fan[k], A)) k++;
    if (k !== fan.length) return err('ambiguous', { corner: i, count: fan.length - 1 });
    const w = succ(mesh.faces[fan[j - 1]].loop, v);
    const g = new THREE.Vector3().crossVectors(nrm[A], nrm[B]).normalize();
    const gn = g.dot(n);
    if (Math.abs(gn) < 1e-6) return err('parallel', { corner: i });
    const e = sub(pts[v], pts[w]);
    if (e.length() < 1e-12 || Math.abs(e.normalize().dot(g)) < 1 - 1e-6) return err('bent', { corner: i });
    corners.push({ i, v, w, p0: pts[v].clone(), d: g.clone().divideScalar(gn), tw: sub(pts[w], pts[v]).dot(n), A, B });
  }
  const edges = [];
  for (let i = 0; i < m; i++) {
    const a = corners[i], b = corners[(i + 1) % m];
    const E = sub(b.p0, a.p0);
    const L0 = E.length();
    const c = sub(b.d, a.d).dot(E) / (L0 * L0);
    edges.push({ i, L0, c, t: Math.abs(c) > 1e-9 ? -1 / c : null, side: de.get(`${L[(i + 1) % m]},${L[i]}`) });
  }
  return { fi, key: F.key, n, corners, edges };
}

// A surface of several flat faces next to one another (fis: their numbers),
// moved as one face: its rim corners run along their guides (where the rim
// runs straight on across a seam, along the edge leaving it there). Corners
// inside the surface move with it while all the guides are parallel.
// -> plan (as planFace, on `merged`: the mesh with the surface as one face)
// with { merged, keys, inner, fis }, or { error }
export function planSurface(mesh, fis) {
  const { pts } = mesh;
  const sel = new Set(fis);
  const F0 = mesh.faces[fis[0]];
  const n = normalOf(mesh, F0), p0 = pts[F0.loop[0]];
  const err = (code, extra = {}) => ({ error: { code, key: F0.key, ...extra } });
  for (const fi of fis) {
    const f = mesh.faces[fi];
    if (normalOf(mesh, f).dot(n) < 1 - 1e-9 || f.loop.some((k) => Math.abs(sub(pts[k], p0).dot(n)) > 1e-7)) return err('notflat', { other: f.key });
  }
  const inR = new Set();
  for (const fi of fis) { const L = mesh.faces[fi].loop; for (let i = 0; i < L.length; i++) inR.add(`${L[i]},${L[(i + 1) % L.length]}`); }
  const next = new Map();
  for (const k of inR) {
    const [a, b] = k.split(',').map(Number);
    if (inR.has(`${b},${a}`)) continue;
    if (next.has(a)) return err('ring');
    next.set(a, b);
  }
  if (!next.size) return err('ring');
  const s0 = next.keys().next().value;
  const loop = [];
  let cur = s0;
  do { loop.push(cur); cur = next.get(cur); } while (cur !== undefined && cur !== s0 && loop.length <= next.size);
  if (cur !== s0 || loop.length !== next.size) return err('ring');
  const faces = [];
  mesh.faces.forEach((f, fi) => { if (fi === fis[0]) faces.push({ key: F0.key, loop }); else if (!sel.has(fi)) faces.push(f); });
  const merged = { pts, faces, tol: mesh.tol };
  const plan = planFace(merged, faces.findIndex((f) => f.key === F0.key), { straight: true });
  if (plan.error) return plan;
  const rim = new Set(loop);
  const inner = [...new Set(fis.flatMap((fi) => mesh.faces[fi].loop))].filter((k) => !rim.has(k));
  if (inner.length) {
    const d0 = plan.corners[0].d;
    if (!plan.corners.every((c) => c.d.distanceTo(d0) < 1e-9)) return err('inner');
  }
  return { ...plan, merged, keys: fis.map((fi) => mesh.faces[fi].key), inner, fis };
}

// The surface moved to t: the corner positions (numbered as in `mesh`), as
// the mesh with its faces as they were and as the merged surface.
export function surfaceAt(mesh, sp, t) {
  const pts = mesh.pts.slice();
  for (const c of sp.corners) pts[c.v] = c.p0.clone().addScaledVector(c.d, t);
  if (sp.inner.length) { const d = sp.corners[0].d; for (const k of sp.inner) pts[k] = mesh.pts[k].clone().addScaledVector(d, t); }
  return { mesh: { pts, faces: mesh.faces, tol: mesh.tol }, merged: { pts, faces: sp.merged.faces, tol: mesh.tol } };
}

// Move the surface as far toward t as stays valid (and before its first
// event: merging, raising or collapsing a surface comes later). check(r, t):
// a further check (each solid of a joined form), null when it passes.
export function surfaceDrag(mesh, sp, target, check = null, cache = {}) {
  const s = target < 0 ? -1 : 1;
  const evKey = s > 0 ? 'evOut' : 'evIn';
  if (!(evKey in cache)) cache[evKey] = faceEvent(sp, s);
  const ev = cache[evKey];
  if (!cache.changed) {
    const moved = new Set([...sp.corners.map((c) => c.v), ...sp.inner]);
    cache.changed = new Set(mesh.faces.filter((f) => f.loop.some((k) => moved.has(k))).map((f) => f.key));
  }
  const attempt = (t) => {
    const r = surfaceAt(mesh, sp, t);
    const why = validate(r.mesh, { changed: cache.changed, start: mesh }) || (check ? check(r, t) : null);
    return why ? { ok: false, why } : { ok: true, res: { ...r, t } };
  };
  let goal = target, past = null;
  if (ev && (target - ev.t) * s >= 0) {
    goal = ev.t;
    past = { code: ev.kind === 'rim' ? 'surfrim' : ev.kind === 'guide' ? 'pastguide' : ev.kind === 'partial' ? 'partial' : 'collapse', key: sp.key };
  }
  if (!past) { const full = attempt(goal); if (full.ok) return { res: full.res, reason: null, ev }; }
  let lo = 0, hi = 1, best = null, why = past;
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2;
    const a = attempt(goal * mid);
    if (a.ok) { lo = mid; best = a.res; } else { hi = mid; if (!past) why = a.why; }
  }
  return { res: best || { ...surfaceAt(mesh, sp, 0), t: 0 }, reason: why, ev };
}

function clusters(P, tol) {
  const rep = P.map((_, i) => i);
  const find = (i) => (rep[i] === i ? i : (rep[i] = find(rep[i])));
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) if (P[i].distanceTo(P[j]) < tol) rep[find(j)] = find(i);
  const groups = new Map();
  P.forEach((_, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  return [...groups.values()];
}

// The first thing that happens moving the face in direction s (+1 out, -1
// in): its edges meet (a vertex, an edge, or only some of them), or its
// corners reach the far ends of their guide edges (all together: the rim).
export function faceEvent(plan, s) {
  let best = Infinity;
  for (const e of plan.edges) if (e.t != null && e.t * s > EPS_T) best = Math.min(best, Math.abs(e.t));
  for (const c of plan.corners) if (c.tw * s > EPS_T) best = Math.min(best, Math.abs(c.tw));
  if (!Number.isFinite(best)) return null;
  const t = best * s;
  const E = plan.edges.filter((e) => e.t != null && Math.abs(e.t - t) < EPS_T);
  const G = plan.corners.filter((c) => Math.abs(c.tw - t) < EPS_T);
  if (!G.length) {
    const P = plan.corners.map((c) => c.p0.clone().addScaledVector(c.d, t));
    const groups = clusters(P, MERGE);
    const kind = groups.length === 1 ? 'vertex' : groups.length === 2 ? 'edge' : 'partial';
    const rate = Math.min(...E.map((e) => Math.abs(e.c) * e.L0));
    return { kind, t, edges: E, P, groups, zone: SNAP / rate };
  }
  if (G.length === plan.corners.length && !E.length) {
    const rate = Math.min(...plan.corners.map((c) => c.d.length()));
    return { kind: 'rim', t, zone: SNAP / rate };
  }
  return { kind: 'guide', t, corners: G, edges: E };
}

// The face moved to t along its guides (no event passed).
function movedMesh(mesh, plan, t) {
  const pts = mesh.pts.slice();
  for (const c of plan.corners) pts[c.v] = c.p0.clone().addScaledVector(c.d, t);
  return { pts, faces: mesh.faces, tol: mesh.tol };
}

// The face shrunk to a vertex or an edge: its corners merge, it goes.
function collapsedMesh(mesh, plan, ev) {
  const pts = mesh.pts.slice();
  const map = new Map();
  for (const g of ev.groups) {
    const r = plan.corners[g[0]].v;
    pts[r] = g.reduce((a, i) => a.add(ev.P[i]), new THREE.Vector3()).divideScalar(g.length);
    for (const i of g) map.set(plan.corners[i].v, r);
  }
  const faces = [];
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    if (fi === plan.fi) continue;
    const f = mesh.faces[fi];
    const loop = dedupe(f.loop.map((k) => map.get(k) ?? k));
    if (loop.length < 3) return { error: { code: 'flattens', key: f.key } };
    faces.push(loop.length === f.loop.length && loop.every((k, i) => k === f.loop[i]) ? f : { key: f.key, loop });
  }
  return { mesh: tidy({ pts, faces, tol: mesh.tol }) };
}

// The faces flat with face fi (and facing the same way) joined to it become
// one face, if together they are convex.
function mergeFlat(mesh, fi) {
  const de = edgeMap(mesh);
  const f0 = mesh.faces[fi];
  const n0 = normalOf(mesh, f0), p0 = mesh.pts[f0.loop[0]];
  const flat = (f) => normalOf(mesh, f).dot(n0) > 1 - 1e-9 && f.loop.every((k) => Math.abs(sub(mesh.pts[k], p0).dot(n0)) < 1e-7);
  const region = new Set([fi]);
  const queue = [fi];
  while (queue.length) {
    const f = mesh.faces[queue.pop()];
    const L = f.loop;
    for (let i = 0; i < L.length; i++) {
      const g = de.get(`${L[(i + 1) % L.length]},${L[i]}`);
      if (g != null && g >= 0 && !region.has(g) && flat(mesh.faces[g])) { region.add(g); queue.push(g); }
    }
  }
  if (region.size === 1) return { mesh, merged: 0 };
  const inR = new Set();
  for (const g of region) { const L = mesh.faces[g].loop; for (let i = 0; i < L.length; i++) inR.add(`${L[i]},${L[(i + 1) % L.length]}`); }
  const next = new Map();
  for (const k of inR) {
    const [a, b] = k.split(',').map(Number);
    if (inR.has(`${b},${a}`)) continue;
    if (next.has(a)) return { mesh, merged: 0, why: 'ring' };
    next.set(a, b);
  }
  const s0 = next.keys().next().value;
  const loop = [];
  let cur = s0;
  do { loop.push(cur); cur = next.get(cur); } while (cur !== undefined && cur !== s0 && loop.length <= next.size);
  if (cur !== s0 || loop.length !== next.size) return { mesh, merged: 0, why: 'ring' };
  if (!isConvexLoop(loop.map((k) => mesh.pts[k]), n0, 1e-7)) return { mesh, merged: 0, why: 'concave', count: region.size };
  const faces = [];
  mesh.faces.forEach((f, g) => { if (g === fi) faces.push({ key: f0.key, loop }); else if (!region.has(g)) faces.push(f); });
  return { mesh: tidy({ ...mesh, faces }), merged: region.size - 1, gone: [...region].filter((g) => g !== fi).map((g) => mesh.faces[g].key) };
}

// The face reaches the rim: its corners land on the far ends of their guide
// edges, the walls between vanish and the face lies flush with what is there.
function flushMesh(mesh, plan) {
  const map = new Map(plan.corners.map((c) => [c.v, c.w]));
  const faces = [];
  let at = -1;
  const gone = [];
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const loop = dedupe(f.loop.map((k) => map.get(k) ?? k));
    if (fi === plan.fi) { if (loop.length < 3) return { error: { code: 'flattens', key: f.key } }; at = faces.length; faces.push({ key: f.key, loop }); continue; }
    if (loop.length < 3) { gone.push(f.key); continue; }
    faces.push(loop.length === f.loop.length && loop.every((k, i) => k === f.loop[i]) ? f : { key: f.key, loop });
  }
  const m = { pts: mesh.pts, faces, tol: mesh.tol };
  const r = mergeFlat(m, at);
  return { mesh: r.mesh, merged: r.merged, mergedKeys: r.gone || [], why: r.why, walls: gone };
}

// Past the rim: the face rises (or sinks) with the outline it had when the
// drag began, on walls from its edges to the rim. Each wall must be a plain
// four-sided wall between an edge of the face and the rim.
function raisedMesh(mesh, plan, t) {
  const m = plan.corners.length;
  const pts = mesh.pts.slice();
  const r = plan.corners.map((c) => { pts.push(c.p0.clone().addScaledVector(plan.n, t)); return pts.length - 1; });
  const faces = mesh.faces.slice();
  faces[plan.fi] = { key: plan.key, loop: r.slice() };
  for (let i = 0; i < m; i++) {
    const a = plan.corners[i], b = plan.corners[(i + 1) % m];
    const s = plan.edges[i].side;
    const L = mesh.faces[s].loop;
    if (L.length !== 4) return { error: { code: 'walls', key: mesh.faces[s].key } };
    const want = [b.v, a.v, a.w, b.w];
    const j = L.indexOf(b.v);
    if (!want.every((k, q) => L[(j + q) % 4] === k)) return { error: { code: 'walls', key: mesh.faces[s].key } };
    faces[s] = { key: mesh.faces[s].key, loop: [r[(i + 1) % m], r[i], a.w, b.w] };
  }
  return { mesh: { pts, faces, tol: mesh.tol } };
}

// Geometry for the face moved to t, with the snaps: what the person sees.
// -> { mesh, kind: 'move' | 'vertex' | 'edge' | 'flush' | 'raised', t, changed, flipOk } or { error }
export function faceAt(mesh, plan, t, ev, opts = {}) {
  const sideKeys = plan.edges.map((e) => mesh.faces[e.side].key);
  const changedMove = new Set([plan.key, ...sideKeys]);
  if (ev && (ev.kind === 'vertex' || ev.kind === 'edge') && !opts.noSnap) {
    if ((t - ev.t) * Math.sign(ev.t) > -ev.zone) {
      const r = collapsedMesh(mesh, plan, ev);
      if (r.error) return r;
      return { mesh: r.mesh, kind: ev.kind, t: ev.t, changed: new Set(sideKeys), flipOk: null };
    }
  }
  if (ev && ev.kind === 'rim') {
    const s = Math.sign(ev.t);
    const past = (t - ev.t) * s;
    if (past > -(opts.noSnap ? 0 : ev.zone) && past < SNAP) {
      if (opts.noSnap && past < 0) return { mesh: movedMesh(mesh, plan, t), kind: 'move', t, changed: changedMove, flipOk: null };
      const r = flushMesh(mesh, plan);
      if (r.error) return r;
      return { mesh: r.mesh, kind: 'flush', t: ev.t, changed: new Set([plan.key, ...sideKeys.filter((k) => !r.walls.includes(k)), ...r.mergedKeys]), flipOk: null, merged: r.merged, why: r.why, mergedKeys: r.mergedKeys };
    }
    if (past >= SNAP) {
      const r = raisedMesh(mesh, plan, t);
      if (r.error) return r;
      return { mesh: r.mesh, kind: 'raised', t, changed: changedMove, flipOk: new Set(sideKeys) };
    }
  }
  if (ev && (ev.kind === 'partial' || ev.kind === 'guide' || ((ev.kind === 'vertex' || ev.kind === 'edge') && opts.noSnap)) && (t - ev.t) * Math.sign(ev.t) >= 0) {
    return { error: { code: ev.kind === 'guide' ? 'pastguide' : ev.kind === 'partial' ? 'partial' : 'collapse', key: plan.key } };
  }
  return { mesh: movedMesh(mesh, plan, t), kind: 'move', t, changed: changedMove, flipOk: null };
}

// Move the face as far toward t as stays valid. -> { res (as faceAt), reason }
export function faceDrag(mesh, plan, target, cache = {}) {
  const s = target < 0 ? -1 : 1;
  const evKey = s > 0 ? 'evOut' : 'evIn';
  if (!(evKey in cache)) cache[evKey] = faceEvent(plan, s);
  const ev = cache[evKey];
  // An event whose own geometry is invalid does not snap: the face goes as
  // near to it as stays valid, and that reason is the one given.
  const snapKey = `${evKey}Bad`;
  if (!(snapKey in cache)) {
    let bad = null;
    if (ev && (ev.kind === 'vertex' || ev.kind === 'edge' || ev.kind === 'rim')) {
      const r = faceAt(mesh, plan, ev.t, ev);
      bad = r.error || validate(r.mesh, { changed: r.changed, start: mesh, flipOk: r.flipOk });
    }
    cache[snapKey] = bad;
  }
  const evBad = cache[snapKey];
  const opts = { noSnap: !!evBad };
  const attempt = (t) => {
    const r = faceAt(mesh, plan, t, ev, opts);
    if (r.error) return { ok: false, why: r.error };
    const why = validate(r.mesh, { changed: r.changed, start: mesh, flipOk: r.flipOk });
    return why ? { ok: false, why } : { ok: true, res: r };
  };
  const full = attempt(target);
  if (full.ok) return { res: full.res, reason: null, ev };
  let lo = 0, hi = 1, best = null, why = full.why;
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2;
    const a = attempt(target * mid);
    if (a.ok) { lo = mid; best = a.res; } else { hi = mid; why = a.why; }
  }
  // The reason given is the one met just past where it stopped.
  const near = ev && evBad && Math.abs(target) >= Math.abs(ev.t) - (ev.zone || 0);
  // Asked past where only some of its edges meet, or past the ends of its
  // guides: that is the reason, not the short edge just before it.
  const past = ev && (ev.kind === 'partial' || ev.kind === 'guide') && Math.abs(target) >= Math.abs(ev.t) && why && why.code === 'short';
  return { res: best || { mesh, kind: 'move', t: 0, changed: new Set(), flipOk: null }, reason: near ? evBad : past ? { code: ev.kind === 'partial' ? 'partial' : 'pastguide', key: plan.key } : why, ev };
}

// ------------------------------------------------------------------ cuts

// A cut of an edge (feat { kind: 'edge', a, b }, two corner numbers) or a
// corner (feat { kind: 'vertex', v }): the plane's outward normal m and the
// corners it takes off. -> plan or { error }
export function planCut(mesh, feat) {
  const { pts } = mesh;
  const de = edgeMap(mesh);
  const nrm = mesh.faces.map((f) => normalOf(mesh, f));
  if (feat.kind === 'edge') {
    const { a, b } = feat;
    const A = de.get(`${a},${b}`), B = de.get(`${b},${a}`);
    if (A == null || B == null || A < 0 || B < 0) return { error: { code: 'open' } };
    const L = pts[a].distanceTo(pts[b]);
    let out = 0, flat = true;
    for (const x of mesh.faces[B].loop) {
      if (x === a || x === b) continue;
      const h = nrm[A].dot(sub(pts[x], pts[a]));
      if (h > 1e-7 * L) out++;
      if (Math.abs(h) > 1e-7 * L) flat = false;
    }
    if (flat) return { error: { code: 'flatedge' } };
    if (out) return { error: { code: 'valley' } };
    const m = nrm[A].clone().add(nrm[B]).normalize();
    return { kind: 'edge', m, f: pts[a].clone(), removed: new Set([a, b]), a, b, keys: [mesh.faces[A].key, mesh.faces[B].key] };
  }
  const v = feat.v;
  const around = mesh.faces.map((f, i) => i).filter((i) => mesh.faces[i].loop.includes(v));
  const nb = new Set();
  for (const i of around) { const L = mesh.faces[i].loop; nb.add(succ(L, v)); nb.add(pred(L, v)); }
  // only the edges where the surface bends guide it (an edge between two
  // faces lying flat together is a seam: a join, or where shapes meet)
  const crease = (w) => { const A = de.get(`${v},${w}`), B = de.get(`${w},${v}`); return !(A != null && B != null && A >= 0 && B >= 0 && nrm[A].dot(nrm[B]) > 1 - 1e-9); };
  const all = [...nb];
  const ws = all.filter(crease);
  if (all.length < 3) return { error: { code: 'open' } };
  if (ws.length === 2 && sub(pts[ws[0]], pts[v]).normalize().dot(sub(pts[ws[1]], pts[v]).normalize()) < -1 + 1e-9) return { error: { code: 'onedge', a: ws[0], b: ws[1] } };
  if (ws.length < 3) return { error: { code: 'flatcorner' } };
  const u = ws.map((w) => sub(pts[w], pts[v]).normalize());
  for (const i of around) for (const w of ws) if (nrm[i].dot(sub(pts[w], pts[v])) > 1e-7 * pts[w].distanceTo(pts[v])) return { error: { code: 'valley' } };
  const T = u.map((x) => pts[v].clone().add(x));
  let m = null;
  for (let i = 1; i < T.length && !m; i++) for (let j = i + 1; j < T.length && !m; j++) {
    const c = new THREE.Vector3().crossVectors(sub(T[i], T[0]), sub(T[j], T[0]));
    if (c.length() > 1e-6) m = c.normalize();
  }
  if (!m) return { error: { code: 'flatcorner' } };
  if (m.dot(u[0]) > 0) m.negate();
  for (const t of T) if (Math.abs(m.dot(sub(t, T[0]))) > 1e-6) return { error: { code: 'ambiguous', count: ws.length } };
  return { kind: 'vertex', m, f: pts[v].clone(), removed: new Set([v]), v };
}

// The solid with the cut `depth` in from the feature (measured along m).
export function cutAt(mesh, plan, depth, capKey = 'cap') {
  const { pts } = mesh;
  const c0 = plan.m.dot(plan.f) - depth;
  const dist = pts.map((p) => plan.m.dot(p) - c0);
  const used = new Set(mesh.faces.flatMap((f) => f.loop));
  // a corner exactly on the plane (a cut snapped to it) stays: it becomes a
  // corner of the new face
  const on = (k) => Math.abs(dist[k]) <= ON;
  const cut = (k) => plan.removed.has(k);
  for (const k of used) if (dist[k] > -1e-7 && !cut(k) && !on(k)) return { error: { code: 'reach', point: k } };
  for (const k of plan.removed) if (!(dist[k] > 1e-7)) return { error: { code: 'shallow' } };
  const P = pts.slice();
  const cross = new Map();
  const X = (a, b) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!cross.has(key)) { P.push(pts[a].clone().lerp(pts[b], dist[a] / (dist[a] - dist[b]))); cross.set(key, P.length - 1); }
    return cross.get(key);
  };
  const faces = [];
  const next = new Map();
  const changed = new Set([capKey]);
  for (const f of mesh.faces) {
    if (!f.loop.some(cut)) { faces.push(f); continue; }
    const L = f.loop, n = L.length, out = [];
    let x1 = -1, x2 = -1;
    for (let j = 0; j < n; j++) {
      const a = L[j], b = L[(j + 1) % n];
      if (!cut(a)) out.push(a);
      if (!cut(a) && cut(b)) { x1 = on(a) ? a : X(a, b); if (!on(a)) out.push(x1); }
      else if (cut(a) && !cut(b)) { x2 = on(b) ? b : X(a, b); if (!on(b)) out.push(x2); }
    }
    if (out.length < 3 || x1 < 0 || x2 < 0 || next.has(x2)) return { error: { code: 'whole', key: f.key } };
    faces.push({ key: f.key, loop: out });
    next.set(x2, x1);
    changed.add(f.key);
  }
  const cap = [];
  const s0 = next.keys().next().value;
  let cur = s0;
  do { cap.push(cur); cur = next.get(cur); } while (cur !== undefined && cur !== s0 && cap.length <= next.size);
  if (cur !== s0 || cap.length !== next.size) return { error: { code: 'whole' } };
  faces.push({ key: capKey, loop: cap });
  return { mesh: { pts: P, faces, tol: mesh.tol }, changed };
}

// The shallowest cut whose new edges are all at least 5 mm long (they grow
// in proportion to the depth).
export function cutMinDepth(mesh, plan) {
  const d0 = 1e-4;
  const r = cutAt(mesh, plan, d0);
  if (r.error) return Infinity;
  const cap = r.mesh.faces[r.mesh.faces.length - 1].loop.map((k) => r.mesh.pts[k]);
  let k = Infinity;
  for (let i = 0; i < cap.length; i++) {
    const len = cap[i].distanceTo(cap[(i + 1) % cap.length]);
    // edges along the feature (a bevel's long sides) do not grow with depth
    if (len > d0 * 50) continue;
    k = Math.min(k, len / d0);
  }
  return Number.isFinite(k) ? MIN_EDGE / k * (1 + 1e-6) : d0;
}

// The marks along the guide edges of a cut (the edges leaving what it cuts
// off): each edge's midpoint and far end, with the depth at which the cut
// reaches them.
export function cutMarks(mesh, plan) {
  const { pts } = mesh;
  const out = [];
  const seen = new Set();
  const at = (p) => plan.m.dot(plan.f) - plan.m.dot(p);
  for (const f of mesh.faces) {
    const L = f.loop;
    L.forEach((k, j) => {
      if (!plan.removed.has(k)) return;
      for (const w of [L[(j + 1) % L.length], L[(j + L.length - 1) % L.length]]) {
        if (plan.removed.has(w) || seen.has(`${k}>${w}`)) continue;
        seen.add(`${k}>${w}`);
        const mid = pts[k].clone().lerp(pts[w], 0.5);
        out.push({ v: k, w, mid, end: pts[w].clone(), dMid: at(mid), dEnd: at(pts[w]) });
      }
    });
  }
  return out;
}

// Where the cut first reaches the far end of an edge it runs along: the tip
// of a cut beside it (two corner cuts on a shared edge), or a corner. There
// the two meet at one shared corner, with no edge left between them. Just
// short of it the edge left would be shorter than 5 mm, and past it the cut
// would take that corner too, so a drag would stop 5 mm short; within
// `gap` of it (the length of edge still left between the tips) the drag
// snaps there instead, if the solid is valid there.
// -> { d, ends: [{ v, w, p, len }], zone, res } or null
export function cutMeet(mesh, plan, capKey = 'cap', gap = SNAP) {
  const marks = cutMarks(mesh, plan);
  if (!marks.length) return null;
  const d = Math.min(...marks.map((mk) => mk.dEnd));
  if (!(d > 1e-6) || !Number.isFinite(d)) return null;
  const r = cutAt(mesh, plan, d, capKey);
  if (r.error || validate(r.mesh, { changed: r.changed, start: mesh })) return null;
  const ends = marks.filter((mk) => mk.dEnd - d <= 1e-9).map((mk) => ({ v: mk.v, w: mk.w, p: mk.end.clone(), len: mesh.pts[mk.v].distanceTo(mk.end) }));
  // the gap between the tips shrinks in proportion to the depth (len at 0,
  // none at d); snap once it is within `gap`, and always within 5 mm (a
  // third of the edge at most, so the midpoint mark stays reachable)
  const len = Math.min(...ends.map((e) => e.len));
  const g = Math.max(MIN_EDGE * 1.05, Math.min(gap, len / 3));
  return { d, ends, zone: d * Math.min(1, g / len), res: { mesh: r.mesh, depth: d, changed: r.changed, meet: true } };
}

// Cut as deep toward `depth` as stays valid; near where it meets the end of
// an edge it runs along, there exactly (cutMeet).
export function cutDrag(mesh, plan, depth, capKey = 'cap', cache = {}) {
  if (!('dmin' in cache)) cache.dmin = cutMinDepth(mesh, plan);
  if (!('meet' in cache)) cache.meet = cutMeet(mesh, plan, capKey);
  const dmin = cache.dmin, meet = cache.meet;
  if (!(depth >= dmin * 0.5)) return { res: null, reason: { code: 'shallow' }, dmin, meet };
  if (meet && depth > meet.d - meet.zone) return { res: { ...meet.res }, reason: null, dmin, meet };
  const d = Math.max(depth, dmin);
  const attempt = (x) => {
    const r = cutAt(mesh, plan, x, capKey);
    if (r.error) return { ok: false, why: r.error };
    const why = validate(r.mesh, { changed: r.changed, start: mesh });
    return why ? { ok: false, why } : { ok: true, res: { mesh: r.mesh, depth: x, changed: r.changed } };
  };
  const full = attempt(d);
  if (full.ok) return { res: full.res, reason: null, dmin, meet };
  const first = attempt(dmin);
  if (!first.ok) return { res: null, reason: first.why, dmin, meet };
  let lo = dmin, hi = d, best = first.res, why = full.why;
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2;
    const a = attempt(mid);
    if (a.ok) { lo = mid; best = a.res; } else { hi = mid; why = a.why; }
  }
  return { res: best, reason: why, dmin, meet };
}
