// Recess geometry: face drag, cuts and the pocket floor, on solids built
// from their coordinates (as an imported file brings them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { meshFrom, meshPolys, planFace, faceEvent, faceDrag, planCut, cutDrag, validate, volumeOf, closedProblem, MIN_EDGE } from '../src/solids/recesscore.js';
import { truncatedCube, bevelledCube, pocketBox } from '../src/solids/recessdemo.js';
import { Solid } from '../src/solids/composition.js';

const E = 0.12;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) < tol;
const mesh = (polys) => meshFrom(polys.map((verts, i) => ({ key: i, verts })));
const cube = () => new Solid(-1, 'cube', E, new THREE.Vector3(0, E / 2, 0), new THREE.Quaternion()).worldFaces().map((f) => f.verts);
const normal = (m, f) => { const P = f.loop.map((k) => m.pts[k]); const n = new THREE.Vector3(); for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); } return n.normalize(); };
const area = (m, f) => { const P = f.loop.map((k) => m.pts[k]); const s = new THREE.Vector3(); for (let i = 1; i + 1 < P.length; i++) s.add(new THREE.Vector3().subVectors(P[i], P[0]).cross(new THREE.Vector3().subVectors(P[i + 1], P[0]))); return s.length() / 2; };
const faceWith = (m, pred) => m.faces.findIndex((f) => pred(normal(m, f), f));
const used = (m) => new Set(m.faces.flatMap((f) => f.loop));
// The corners of a mesh, rounded to 0.01 mm, as a sorted list (for comparing solids).
const cornerSet = (m) => [...used(m)].map((k) => m.pts[k].toArray().map((x) => (Math.round(x * 1e5) / 1e5).toFixed(5)).join(',')).sort();

test('truncated cube: its triangle pulled out becomes the cube corner (one vertex)', () => {
  const m = mesh(truncatedCube(E, 0.03));
  assert.equal(closedProblem(m), null);
  const fi = faceWith(m, (n, f) => f.loop.length === 3 && n.x > 0.5 && n.y > 0.5 && n.z > 0.5);
  const plan = planFace(m, fi);
  assert.ok(!plan.error, JSON.stringify(plan.error));
  const ev = faceEvent(plan, 1);
  assert.equal(ev.kind, 'vertex');
  assert.ok(near(ev.t, 0.03 / Math.sqrt(3)), `collapse at ${ev.t}`);
  // guides converge: half way the triangle is half the size
  const half = faceDrag(m, plan, ev.t / 2);
  assert.equal(half.res.kind, 'move');
  assert.ok(near(area(half.res.mesh, half.res.mesh.faces[fi]), area(m, m.faces[fi]) / 4, 1e-9));
  const r = faceDrag(m, plan, 0.2);
  assert.equal(r.reason, null);
  assert.equal(r.res.kind, 'vertex');
  const out = r.res.mesh;
  assert.equal(out.faces.length, 13);
  assert.equal(validate(out), null);
  const corner = [...used(out)].map((k) => out.pts[k]).find((p) => near(p.x, E / 2) && near(p.y, E / 2) && near(p.z, E / 2));
  assert.ok(corner, 'the cube corner is a vertex');
  assert.equal(out.faces.filter((f) => f.loop.length === 7).length, 3, 'three octagons become heptagons');
  assert.ok(near(volumeOf(out) - volumeOf(m), 0.03 ** 3 / 6, 1e-10));
});

test('bevelled cube: the bevel pulled out becomes the cube edge', () => {
  const m = mesh(bevelledCube(E, 0.03));
  const fi = faceWith(m, (n) => n.y > 0.5 && n.z > 0.5);
  const plan = planFace(m, fi);
  assert.ok(!plan.error);
  const ev = faceEvent(plan, 1);
  assert.equal(ev.kind, 'edge');
  const r = faceDrag(m, plan, 0.1);
  assert.equal(r.reason, null);
  assert.equal(r.res.kind, 'edge');
  const out = r.res.mesh;
  assert.equal(out.faces.length, 6);
  assert.equal(used(out).size, 8);
  assert.ok(out.faces.every((f) => f.loop.length === 4));
  assert.ok(near(volumeOf(out), E ** 3, 1e-10));
  assert.equal(validate(out), null);
});

test('cube top face moves in and out at a constant size; it stops 5 mm above the bottom', () => {
  const m = mesh(cube());
  const fi = faceWith(m, (n) => n.y > 0.99);
  const plan = planFace(m, fi);
  assert.ok(!plan.error);
  assert.equal(faceEvent(plan, 1), null, 'parallel guides: nothing happens outward');
  const a0 = area(m, m.faces[fi]);
  for (const t of [0.04, 0.01, -0.03, -0.09]) {
    const r = faceDrag(m, plan, t);
    assert.equal(r.reason, null, `t=${t}`);
    assert.equal(r.res.kind, 'move');
    assert.ok(near(area(r.res.mesh, r.res.mesh.faces[fi]), a0, 1e-12), `size at t=${t}`);
    assert.ok(near(volumeOf(r.res.mesh), E * E * (E + t), 1e-10));
  }
  const r = faceDrag(m, plan, -0.2);
  assert.ok(r.reason, 'stops before the bottom');
  assert.ok(near(r.res.t, -(E - MIN_EDGE), 1e-5), `stopped at ${r.res.t}`);
  assert.ok(near(area(r.res.mesh, r.res.mesh.faces[fi]), a0, 1e-12));
});

test('an edge pushed in cuts an equal bevel; pulling the bevel out restores the cube', () => {
  const m = mesh(cube());
  const top = faceWith(m, (n) => n.y > 0.99), front = faceWith(m, (n) => n.z > 0.99);
  const [a, b] = m.faces[top].loop.filter((k) => m.faces[front].loop.includes(k));
  const plan = planCut(m, { kind: 'edge', a, b });
  assert.ok(!plan.error);
  const depth = 0.03 / Math.SQRT2; // a 30 mm setback on each face
  const r = cutDrag(m, plan, depth, 'cap');
  assert.equal(r.reason, null);
  const out = r.res.mesh;
  assert.equal(out.faces.length, 7);
  const cap = out.faces.find((f) => f.key === 'cap');
  assert.equal(cap.loop.length, 4);
  // equal setbacks: the cap's corners are 30 mm back from the edge along each face
  const P = cap.loop.map((k) => out.pts[k]);
  assert.ok(P.every((p) => (near(p.y, E) && near(p.z, E / 2 - 0.03)) || (near(p.z, E / 2) && near(p.y, E - 0.03))));
  assert.equal(validate(out), null);
  // reverse it with a face drag on the bevel, from the current geometry
  const ci = out.faces.indexOf(cap);
  const back = faceDrag(out, planFace(out, ci), 0.2);
  assert.equal(back.res.kind, 'edge');
  assert.deepEqual(cornerSet(back.res.mesh), cornerSet(m));
  assert.equal(back.res.mesh.faces.length, 6);
  assert.ok(back.res.mesh.faces.every((f) => f.loop.length === 4), 'no leftover corner on any face');
});

test('a corner pushed in slices it off with equal setbacks; pulling the slice out restores the cube', () => {
  const m = mesh(cube());
  const v = [...used(m)].find((k) => { const p = m.pts[k]; return p.x > 0 && p.y > E / 2 && p.z > 0; });
  const plan = planCut(m, { kind: 'vertex', v });
  assert.ok(!plan.error);
  const s = 0.04;
  const r = cutDrag(m, plan, s / Math.sqrt(3), 'cap');
  assert.equal(r.reason, null);
  const out = r.res.mesh;
  const cap = out.faces.find((f) => f.key === 'cap');
  assert.equal(cap.loop.length, 3);
  for (const k of cap.loop) assert.ok(near(out.pts[k].distanceTo(m.pts[v]), s), 'equal setback');
  const back = faceDrag(out, planFace(out, out.faces.indexOf(cap)), 0.2);
  assert.equal(back.res.kind, 'vertex');
  assert.deepEqual(cornerSet(back.res.mesh), cornerSet(m));
  assert.ok(back.res.mesh.faces.every((f) => f.loop.length === 4));
});

test('a cut too deep stops before it reaches another corner', () => {
  const m = mesh(cube());
  const top = faceWith(m, (n) => n.y > 0.99), front = faceWith(m, (n) => n.z > 0.99);
  const [a, b] = m.faces[top].loop.filter((k) => m.faces[front].loop.includes(k));
  const r = cutDrag(m, planCut(m, { kind: 'edge', a, b }), 0.2, 'cap');
  assert.ok(r.reason);
  assert.ok(r.res && r.res.depth < E / Math.SQRT2 && r.res.depth > E / Math.SQRT2 - 0.01, `depth ${r.res && r.res.depth}`);
});

test('a valley edge (inside a pocket) is not cut', () => {
  const m = mesh(pocketBox());
  const floor = faceWith(m, (n, f) => n.y > 0.99 && f.loop.every((k) => m.pts[k].y < 0.039));
  const L = m.faces[floor].loop;
  const plan = planCut(m, { kind: 'edge', a: L[0], b: L[1] });
  assert.equal(plan.error.code, 'valley');
});

test('pocket floor: up to the rim it merges into one flat top; pulled on it rises with its outline', () => {
  const m = mesh(pocketBox(0.12, 0.08, 0.06, 0.03));
  const fi = faceWith(m, (n, f) => n.y > 0.99 && f.loop.every((k) => m.pts[k].y < 0.039));
  const plan = planFace(m, fi);
  assert.ok(!plan.error);
  const ev = faceEvent(plan, 1);
  assert.equal(ev.kind, 'rim');
  assert.ok(near(ev.t, 0.03));
  for (const t of [0.03, 0.026, 0.035]) {
    const r = faceDrag(m, plan, t);
    assert.equal(r.res.kind, 'flush', `t=${t}`);
    const out = r.res.mesh;
    assert.equal(out.faces.length, 6, 'a plain box');
    assert.equal(used(out).size, 8);
    assert.ok(near(volumeOf(out), 0.12 * 0.12 * 0.08, 1e-10));
  }
  const r = faceDrag(m, plan, 0.05);
  assert.equal(r.reason, null);
  assert.equal(r.res.kind, 'raised');
  const out = r.res.mesh;
  assert.equal(validate(out), null);
  const top = out.faces[fi].loop.map((k) => out.pts[k]);
  assert.ok(top.every((p) => near(p.y, 0.06)), 'raised 20 mm above the rim');
  assert.ok(near(area(out, out.faces[fi]), 0.06 * 0.06, 1e-12), 'with its outline from the start');
  assert.ok(near(volumeOf(out), 0.12 * 0.12 * 0.08 + 0.06 * 0.06 * 0.02, 1e-10));
  // halfway up it is still a pocket, at constant size
  const h = faceDrag(m, plan, 0.015);
  assert.equal(h.res.kind, 'move');
  assert.ok(near(area(h.res.mesh, h.res.mesh.faces[fi]), 0.06 * 0.06, 1e-12));
});

test('a raised face pushed back down merges flush again', () => {
  const m = mesh(pocketBox(0.12, 0.08, 0.06, 0.03));
  const fi = faceWith(m, (n, f) => n.y > 0.99 && f.loop.every((k) => m.pts[k].y < 0.039));
  const up = faceDrag(m, planFace(m, fi), 0.05).res.mesh;
  const down = faceDrag(up, planFace(up, fi), -0.02);
  assert.equal(down.res.kind, 'flush');
  assert.equal(down.res.mesh.faces.length, 6);
});

test('meshPolys returns the faces with their keys', () => {
  const m = mesh(truncatedCube());
  const polys = meshPolys(m);
  assert.equal(polys.length, 14);
  assert.deepEqual(polys.map((p) => p.key), [...Array(14).keys()]);
});
