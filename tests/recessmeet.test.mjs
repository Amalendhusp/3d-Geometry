// Recess: two corner cuts beside each other (corner A, then corner B on the
// edge they share). Dragging B's cut near A's tip snaps to the depth where
// the tips meet: one shared corner, no short edge left between them, and the
// solid stays closed. The midpoint mark of a short edge stays reachable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { meshFrom, planCut, cutAt, cutDrag, cutMarks, closedProblem, MIN_EDGE } from '../src/solids/recesscore.js';
import { Solid } from '../src/solids/composition.js';

const E = 0.12, R3 = Math.sqrt(3);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mesh = (polys) => meshFrom(polys.map((verts, i) => ({ key: i, verts })));
const cube = () => mesh(new Solid(-1, 'cube', E, V(0, E / 2, 0), new THREE.Quaternion()).worldFaces().map((f) => f.verts));
const used = (m) => new Set(m.faces.flatMap((f) => f.loop));
const find = (m, p) => [...used(m)].find((k) => m.pts[k].distanceTo(p) < 1e-9);
const rebuild = (r) => meshFrom(r.mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => r.mesh.pts[k]) })));
const A = V(-E / 2, E, -E / 2), B = V(E / 2, E, -E / 2);

function afterA(setback) {
  const m = cube();
  return rebuild(cutAt(m, planCut(m, { kind: 'vertex', v: find(m, A) }), setback / R3, 'capA'));
}
function edges(m) {
  const out = [];
  for (const f of m.faces) f.loop.forEach((k, i) => { const n = f.loop[(i + 1) % f.loop.length]; if (k < n) out.push(m.pts[k].distanceTo(m.pts[n])); });
  return out;
}

for (const setback of [E / 2, 0.3 * E, 0.7 * E]) {
  test(`B's cut meets A's tip (first cut ${Math.round(setback * 1000)} mm along the edge)`, () => {
    const m = afterA(setback);
    const X = V(-E / 2 + setback, E, -E / 2);   // A's tip on the shared edge
    const meet = (E - setback) / R3;
    const plan = planCut(m, { kind: 'vertex', v: find(m, B) });
    assert.ok(!plan.error);
    for (const want of [meet - 0.004, meet - 0.001, meet, meet + 0.002, meet + 0.03]) {
      const r = cutDrag(m, plan, want, 'capB', {});
      assert.ok(r.res, `a cut at ${want}`);
      assert.ok(Math.abs(r.res.depth - meet) < 1e-9, `snapped to the meeting from ${want}: ${r.res.depth}`);
      assert.equal(r.reason, null);
      assert.ok(r.res.meet);
      const m2 = rebuild(r.res);
      assert.equal(closedProblem(m2), null);
      assert.equal(m2.faces.length, 8);
      // one shared corner at X, in both cut faces; no edge shorter than 5 mm
      const k = [...used(m2)].filter((i) => m2.pts[i].distanceTo(X) < 1e-6);
      assert.equal(k.length, 1);
      const capA = m2.faces.find((f) => f.key === 'capA'), capB = m2.faces.find((f) => f.key === 'capB');
      assert.ok(capA.loop.includes(k[0]) && capB.loop.includes(k[0]));
      assert.ok(Math.min(...edges(m2)) >= MIN_EDGE);
      assert.equal(used(m2).size, 11);
    }
    // well short of it the drag is not pulled there
    const r = cutDrag(m, plan, meet * 0.4, 'capB', {});
    assert.ok(Math.abs(r.res.depth - meet * 0.4) < 1e-9 && !r.res.meet);
  });
}

test('the midpoint mark of a short edge left between the tips stays reachable', () => {
  const m = afterA(0.105);   // 15 mm of edge left between A's tip and B
  const plan = planCut(m, { kind: 'vertex', v: find(m, B) });
  const mk = cutMarks(m, plan).find((x) => x.end.distanceTo(V(-E / 2 + 0.105, E, -E / 2)) < 1e-9);
  assert.ok(mk);
  const r = cutDrag(m, plan, mk.dMid, 'capB', {});
  assert.ok(Math.abs(r.res.depth - mk.dMid) < 1e-9 && !r.res.meet);
  assert.ok(Math.abs(cutDrag(m, plan, mk.dEnd * 0.95, 'capB', {}).res.depth - mk.dEnd) < 1e-9);
});
