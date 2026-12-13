// Recess, expanded: a surface of several flat faces moved as one, cuts that
// snap to the midpoints of their guide edges (eight corners of a cube cut at
// the midpoints make a cuboctahedron), and corner cuts guided by the edges
// where the surface bends (not by seams).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { meshFrom, planFace, planSurface, surfaceDrag, planCut, cutAt, cutMarks, validate, closedProblem } from '../src/solids/recesscore.js';
import { Solid } from '../src/solids/composition.js';

const E = 0.12;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b, tol = 1e-6) => Math.abs(a - b) < tol;
const mesh = (polys) => meshFrom(polys.map((verts, i) => ({ key: i, verts })));
const cube = () => new Solid(-1, 'cube', E, V(0, E / 2, 0), new THREE.Quaternion()).worldFaces().map((f) => f.verts);
const normal = (P) => { const n = V(0, 0, 0); for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); } return n.normalize(); };
const used = (m) => new Set(m.faces.flatMap((f) => f.loop));

// A box made of squares (as built from shapes): nx by nz cells of size E, one high.
function squareBox(nx, nz) {
  const out = [];
  const c = V(nx * E / 2, E / 2, nz * E / 2);
  const quad = (P) => { const cen = P.reduce((a, v) => a.add(v), V(0, 0, 0)).divideScalar(4); if (normal(P).dot(cen.clone().sub(c)) < 0) P.reverse(); out.push(P); };
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const x0 = i * E, x1 = x0 + E, z0 = k * E, z1 = z0 + E;
    quad([V(x0, E, z0), V(x1, E, z0), V(x1, E, z1), V(x0, E, z1)]);
    quad([V(x0, 0, z0), V(x1, 0, z0), V(x1, 0, z1), V(x0, 0, z1)]);
    if (k === 0) quad([V(x0, 0, 0), V(x1, 0, 0), V(x1, E, 0), V(x0, E, 0)]);
    if (k === nz - 1) quad([V(x0, 0, z1), V(x1, 0, z1), V(x1, E, z1), V(x0, E, z1)]);
    if (i === 0) quad([V(0, 0, z0), V(0, 0, z1), V(0, E, z1), V(0, E, z0)]);
    if (i === nx - 1) quad([V(x1, 0, z0), V(x1, 0, z1), V(x1, E, z1), V(x1, E, z0)]);
  }
  return mesh(out);
}
const tops = (m) => m.faces.map((f, i) => i).filter((i) => normal(m.faces[i].loop.map((k) => m.pts[k])).y > 0.99);

test('one square of a flat top cannot move on its own; the whole top moves as one surface', () => {
  const m = squareBox(2, 1);
  const T = tops(m);
  assert.equal(T.length, 2);
  assert.equal(planFace(m, T[0]).error.code, 'flatneighbour');
  const sp = planSurface(m, T);
  assert.ok(!sp.error, JSON.stringify(sp.error));
  assert.equal(sp.corners.length, 6, 'the two seam corners on the rim slide too');
  const r = surfaceDrag(m, sp, 0.03);
  assert.equal(r.reason, null);
  assert.ok(near(r.res.t, 0.03));
  for (const fi of T) for (const k of m.faces[fi].loop) assert.ok(near(r.res.mesh.pts[k].y, E + 0.03));
  assert.equal(validate(r.res.mesh, { start: m }), null);
  // pushed in it stops 5 mm above the bottom
  const d = surfaceDrag(m, sp, -0.2);
  assert.ok(d.reason);
  assert.ok(d.res.t < -0.11 && d.res.t > -0.116, `t ${d.res.t}`);
});

test('a 2 x 2 top (a corner inside it) moves as one; part of a flat top is refused', () => {
  const m = squareBox(2, 2);
  const T = tops(m);
  assert.equal(T.length, 4);
  const sp = planSurface(m, T);
  assert.ok(!sp.error, JSON.stringify(sp.error));
  assert.equal(sp.inner.length, 1);
  const r = surfaceDrag(m, sp, 0.02);
  assert.equal(r.reason, null);
  assert.ok(near(r.res.mesh.pts[sp.inner[0]].y, E + 0.02));
  const half = planSurface(m, T.slice(0, 2));
  assert.equal(half.error && half.error.code, 'flatneighbour');
});

test('a corner where flat faces meet along a seam is cut along the bending edges only', () => {
  const m = squareBox(2, 1);
  // the corner at x = 0 on the top front rim: two creases (one straight line) and two seams
  const k = [...used(m)].find((i) => near(m.pts[i].x, E) && near(m.pts[i].y, E) && near(m.pts[i].z, E));
  assert.equal(planCut(m, { kind: 'vertex', v: k }).error.code, 'onedge');
  // an end corner: three creases (the long ridge runs on across the seam)
  const c = [...used(m)].find((i) => near(m.pts[i].x, 0) && near(m.pts[i].y, E) && near(m.pts[i].z, 0));
  const plan = planCut(m, { kind: 'vertex', v: c });
  assert.ok(!plan.error, JSON.stringify(plan.error));
  const r = cutAt(m, plan, 0.03);
  assert.ok(!r.error);
  assert.equal(validate(r.mesh, { changed: r.changed, start: m }), null);
});

test('eight corners of a cube cut at the midpoints of their edges make a cuboctahedron', () => {
  let m = mesh(cube());
  const corners = [...used(m)].map((k) => m.pts[k].clone());
  for (const p of corners) {
    const v = [...used(m)].find((k) => m.pts[k].distanceTo(p) < 1e-9);
    const plan = planCut(m, { kind: 'vertex', v });
    assert.ok(!plan.error, JSON.stringify(plan.error));
    const marks = cutMarks(m, plan);
    assert.equal(marks.length, 3);
    // the depth where every guide has a mark: its midpoint, or (where a cut
    // before shortened it) its far end, which is the old edge's midpoint
    const ds = marks.flatMap((mk) => [mk.dMid, mk.dEnd]);
    const all = ds.filter((x) => marks.every((mk) => near(mk.dMid, x, 1e-9) || near(mk.dEnd, x, 1e-9)));
    const d = all.find((x) => near(x, E / 2 / Math.sqrt(3), 1e-9));
    assert.ok(d != null, `a mark on every guide at the old midpoints (depths ${ds.map((x) => x.toFixed(4))})`);
    const r = cutAt(m, plan, d, `cap${m.faces.length}`);
    assert.ok(!r.error, JSON.stringify(r.error));
    assert.equal(validate(r.mesh, { changed: r.changed, start: m }), null);
    m = meshFrom(r.mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => r.mesh.pts[k]) })));
  }
  assert.equal(closedProblem(m), null);
  assert.equal(m.faces.length, 14);
  assert.equal(m.faces.filter((f) => f.loop.length === 4).length, 6);
  assert.equal(m.faces.filter((f) => f.loop.length === 3).length, 8);
  assert.equal(used(m).size, 12);
  const edges = new Set();
  for (const f of m.faces) f.loop.forEach((k, i) => { const j = f.loop[(i + 1) % f.loop.length]; edges.add(k < j ? `${k}|${j}` : `${j}|${k}`); });
  assert.equal(edges.size, 24);
  for (const e of edges) { const [a, b] = e.split('|').map(Number); assert.ok(near(m.pts[a].distanceTo(m.pts[b]), E / Math.SQRT2), 'every edge the same length'); }
});
