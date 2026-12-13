// Edit and Recess on joined assemblies: the join check keeps the faces where
// two solids meet in place and each solid around them valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { meshFrom, planFace, faceDrag, hooks, MIN_EDGE } from '../src/solids/recesscore.js';
import { Solid } from '../src/solids/composition.js';
import { joinCheck } from '../src/solids/assembly.js';

const E = 0.12;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) < tol;
const faces = (x) => new Solid(-1, 'cube', E, new THREE.Vector3(x, E / 2, 0), new THREE.Quaternion()).worldFaces().map((f) => f.verts);
const at0 = (vs) => vs.every((v) => near(v.x, 0));
// Two cubes side by side, joined at x = 0: the outer shell has ten faces.
const pair = () => {
  const L = faces(-E / 2), R = faces(E / 2);
  const rim = L.find(at0);
  const polys = [...L.filter((vs) => !at0(vs)), ...R.filter((vs) => !at0(vs))];
  return { mesh: meshFrom(polys.map((verts, i) => ({ key: i, verts }))), joins: [{ pts: rim.map((v) => v.clone()) }] };
};
const nrm = (m, f) => { const P = f.loop.map((k) => m.pts[k]); const n = new THREE.Vector3(); for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); } return n.normalize(); };
const withCheck = (check, fn) => { hooks.extra = check; try { return fn(); } finally { hooks.extra = null; } };

test('the joined pair passes the check at rest', () => {
  const { mesh, joins } = pair();
  assert.equal(mesh.faces.length, 10);
  assert.equal(joinCheck(joins)(mesh), null);
});

test('the far end face pulls out freely and pushes in only until its solid would flatten', () => {
  const { mesh, joins } = pair();
  const check = joinCheck(joins);
  const fi = mesh.faces.findIndex((f) => nrm(mesh, f).x > 0.99);
  const plan = planFace(mesh, fi);
  assert.ok(!plan.error);
  const out = withCheck(check, () => faceDrag(mesh, plan, 0.05));
  assert.equal(out.reason, null);
  assert.equal(check(out.res.mesh), null, 'still joined');
  const inn = withCheck(check, () => faceDrag(mesh, plan, -0.2));
  assert.ok(inn.reason, 'stops before the join');
  assert.ok(near(inn.res.t, -(E - MIN_EDGE), 1e-5), `stopped at ${inn.res.t}`);
  assert.equal(check(inn.res.mesh), null, 'the last valid position keeps the join');
});

test('a face that holds the join\'s corners cannot move', () => {
  const { mesh, joins } = pair();
  const check = joinCheck(joins);
  // the right cube's top: two of its corners are corners of the join
  const fi = mesh.faces.findIndex((f) => nrm(mesh, f).y > 0.99 && f.loop.every((k) => mesh.pts[k].x > -1e-9));
  const moved = { pts: mesh.pts.map((p) => p.clone()), faces: mesh.faces, tol: mesh.tol };
  for (const k of mesh.faces[fi].loop) moved.pts[k].y += 0.01;
  const p = check(moved);
  assert.equal(p && p.code, 'join');
  assert.equal(p.kind, 'moved');
});

// Three cubes in an L: where the three meet, an edge of one join is an edge of
// the third cube, so each solid's joining face is found by most of its edges.
test('an L of three cubes passes the check at rest, and its join corners stay', () => {
  const cubes = [[0, 0], [E, 0], [E, E]].map(([x, z]) => new Solid(-1, 'cube', E, new THREE.Vector3(x, E / 2, z), new THREE.Quaternion()).worldFaces().map((f) => f.verts));
  const key = (vs) => vs.map((v) => `${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}`).sort().join(';');
  const count = new Map();
  for (const c of cubes) for (const vs of c) count.set(key(vs), (count.get(key(vs)) || 0) + 1);
  const outer = cubes.flatMap((c) => c.filter((vs) => count.get(key(vs)) === 1));
  const joins = [];
  for (const vs of cubes.flat()) if (count.get(key(vs)) === 2 && !joins.some((j) => key(j.pts) === key(vs))) joins.push({ pts: vs.map((v) => v.clone()) });
  assert.equal(outer.length, 14);
  assert.equal(joins.length, 2);
  const mesh = meshFrom(outer.map((verts, i) => ({ key: i, verts })));
  assert.equal(joinCheck(joins)(mesh), null, 'each cube checks out with its joining faces');
  // whichever corner each join's outline starts at
  for (let r = 1; r < 4; r++) {
    const turned = joins.map((j) => ({ pts: j.pts.map((_, i) => j.pts[(i + r) % j.pts.length]) }));
    assert.equal(joinCheck(turned)(mesh), null, `outline starting at corner ${r}`);
  }
  // the corner where the top faces of the first two cubes meet the join
  const moved = { pts: mesh.pts.map((p) => p.clone()), faces: mesh.faces, tol: mesh.tol };
  const k = moved.pts.findIndex((p) => near(p.x, E / 2) && near(p.y, E) && near(p.z, -E / 2));
  assert.ok(k >= 0);
  moved.pts[k].y += 0.02;
  const p = joinCheck(joins)(moved);
  assert.equal(p && p.code, 'join');
});
