// Edit experiment: reshape a closed solid by its corners, edges and faces,
// with the folds a twisted face needs, and a fresh net on release.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, PerspectiveCamera, Quaternion, Ray, Vector3 } from 'three';
import { Composition } from '../src/solids/composition.js';
import { Shell } from '../src/solids/shell.js';
import { SolidsTools, SolidsWorkspace } from '../src/solids/workspace.js';
import { meshFrom } from '../src/solids/recesscore.js';
import { planMove, evalAt, dragTo, splitLoop, contactOf } from '../src/solids/reshapecore.js';
import '../src/solids/modes.js';
import '../src/solids/recess.js';
import '../src/solids/reshape.js';

const noop = () => {};
const E = 0.12, h = E / 2;
const V = (x, y, z) => new Vector3(x * h, h + y * h, z * h);

function cubeMesh() {
  const F = [
    [V(-1, -1, 1), V(1, -1, 1), V(1, 1, 1), V(-1, 1, 1)],
    [V(1, -1, -1), V(-1, -1, -1), V(-1, 1, -1), V(1, 1, -1)],
    [V(1, -1, 1), V(1, -1, -1), V(1, 1, -1), V(1, 1, 1)],
    [V(-1, -1, -1), V(-1, -1, 1), V(-1, 1, 1), V(-1, 1, -1)],
    [V(-1, 1, 1), V(1, 1, 1), V(1, 1, -1), V(-1, 1, -1)],
    [V(-1, -1, -1), V(1, -1, -1), V(1, -1, 1), V(-1, -1, 1)],
  ];
  return meshFrom(F.map((verts, i) => ({ key: i + 1, verts })));
}
const at = (mesh, q) => mesh.pts.findIndex((p) => p.distanceTo(q) < 1e-9);

test('a corner pulled out folds the three faces round it along outward diagonals', () => {
  const base = cubeMesh();
  const plan = planMove(base, [at(base, V(1, 1, 1))]);
  const r = evalAt(plan, new Vector3(0.03, 0.03, 0.03));
  assert.equal(r.problem, null);
  assert.equal(r.mesh.faces.length, 9);
  assert.equal(r.folds.length, 3);
  assert.ok(r.folds.every((f) => f.mountain));
  // dragged back, the folds go
  assert.equal(evalAt(plan, new Vector3()).folds.length, 0);
});

test('an edge dragged along itself twists the faces at its ends; a face drag on a cube keeps them flat', () => {
  const base = cubeMesh();
  const pe = planMove(base, [at(base, V(-1, 1, 1)), at(base, V(1, 1, 1))]);
  const r = evalAt(pe, new Vector3(0.03, 0, 0));
  assert.equal(r.problem, null);
  assert.equal(r.folds.length, 2);
  const pf = planMove(base, base.faces[4].loop);
  const out = evalAt(pf, new Vector3(0, 0.04, 0));
  assert.equal(out.problem, null);
  assert.equal(out.folds.length, 0);
});

test('with new folds not allowed, a corner pull stops before any face twists; a face drag still goes', () => {
  const base = cubeMesh();
  const plan = planMove(base, [at(base, V(1, 1, 1))], { folds: false });
  const g = dragTo(plan, new Vector3(), new Vector3(0.03, 0.03, 0.03));
  assert.equal(g.problem.code, 'twist');
  assert.deepEqual([...g.problem.keys].sort(), [1, 3, 5]);
  assert.ok(g.res.d.length() < 1e-6, `moved ${g.res.d.length()}`);
  assert.equal(g.res.folds.length, 0);
  const pf = planMove(base, base.faces[4].loop, { folds: false });
  const out = dragTo(pf, new Vector3(), new Vector3(0, 0.04, 0));
  assert.equal(out.problem, null);
  assert.ok(Math.abs(out.res.d.y - 0.04) < 1e-9);
});

test('a five-cornered face that bends at one corner splits off just that corner', () => {
  const pts = [new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(3, 1.5, 0), new Vector3(1, 3, 0.4), new Vector3(-1, 1.5, 0)];
  const r = splitLoop(pts, [0, 1, 2, 3, 4]);
  assert.equal(r.pieces.length, 2);
  assert.deepEqual(r.folds.map((f) => [f.a, f.b].sort()), [[2, 4]]);
});

test('a drag stops at the last valid position and names the faces that would meet', () => {
  const base = cubeMesh();
  const pf = planMove(base, base.faces[4].loop);
  const g = dragTo(pf, new Vector3(), new Vector3(0, -0.2, 0));
  assert.ok(g.problem);
  assert.ok(g.res.d.y < -0.1 && g.res.d.y > -0.12);
  assert.equal(g.res.problem, null);
  // a corner pushed across the cube passes through the face opposite
  const pv = planMove(base, [at(base, V(1, 1, 1))]);
  const g2 = dragTo(pv, new Vector3(), new Vector3(-0.1, -0.2, 0.0));
  assert.ok(g2.problem, 'it stops');
  assert.equal(g2.res.problem, null, 'where it stops is valid');
  if (g2.problem.code === 'cross') assert.ok(contactOf(g2.bad.mesh, g2.problem.key, g2.problem.other).length >= 1);
});

// ------------------------------------------------------------ workspace

function makeWorkspace() {
  const ws = Object.assign(Object.create(SolidsWorkspace.prototype), {
    app: { toast: (m) => { ws.lastToast = m; }, notify: noop, layoutTable: noop, camera: new PerspectiveCamera(50, 1, 0.01, 50), renderer: { domElement: { clientHeight: 800, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 800 }) } } },
    state: { mode: 'shape', mtool: 'modify', tool: 'modify2d' },
    shell: new Shell(),
    comp: new Composition(),
    shellGroup: new Group(),
    meshes: new Map(),
    matCache: new Map(),
    history: [],
    future: [],
    loopEdges: new Set(),
    moving: new Set(),
    modSel: new Set(),
    buildMeshes: noop,
    updatePivot: noop,
    updateMatrices: noop,
    applyView: noop,
    refreshStyles: noop,
    showSnap: noop,
    syncShapeEdit: noop,
    levelForm: () => false,
    palm: { stage: 'A' },
  });
  ws.app.camera.position.set(0.25, 0.35, 0.45);
  ws.app.camera.lookAt(0, 0.06, 0);
  ws.app.camera.updateMatrixWorld(true);
  ws.tools = new SolidsTools(ws);
  ws.addSolidPieces('cube', ws.solidFacesFor('cube', E, new Vector3(0, h, 0), new Quaternion()));
  ws.shell.build(ws.comp);
  ws.shell.defaultNet();
  ws.shell.classify();
  return ws;
}

const ptrAt = (ws, p) => ({ kind: 'screen', ray: new Ray(ws.app.camera.position.clone(), p.clone().sub(ws.app.camera.position).normalize()) });
const panelWith = (ws, test) => ws.shell.panels.find((p) => test(ws.shell.worldNormal(p)));
const layout = (ws) => ws.shell.edges.filter((e) => e.shared).map((e) => `${e.uses.map((u) => u.panel.id).sort().join('|')}:${e.type}`).sort().join(',');
const corners = (ws) => ws.comp.pieces.map((pc) => pc.verts.map((v) => v.toArray().map((x) => x.toFixed(5)).join(' ')).join(';')).sort().join('/');

function grab(ws, P, pick, target) {
  const tgt = ws.recessTarget(P);
  assert.ok(!tgt.error, tgt.error);
  const before = ws.snapshot();
  const c = ws.shell.worldPoly(P).reduce((a, v) => a.add(v), new Vector3()).divideScalar(P.verts.length);
  const job = ws.reshapeStart(P, pick, tgt, ptrAt(ws, c));
  ws.reshapeTo(job, target);
  return { job, before };
}

test('a corner pulled out: folds while dragging, one Undo step, a fresh net, and Undo puts both back', () => {
  const ws = makeWorkspace();
  const net0 = layout(ws), c0 = corners(ws);
  const top = panelWith(ws, (n) => n.y > 0.99);
  const w = ws.shell.worldPoly(top);
  const i = w.findIndex((v) => v.x > 0 && v.z > 0);
  const { job, before } = grab(ws, top, { kind: 'vertex', i }, new Vector3(0.025, 0.02, 0.025));
  assert.equal(job.res.folds.length, 3, 'three folds while dragging');
  assert.equal(ws.shell.panels.length, 9, 'the twisted faces show as flat panels while dragging');
  const net = ws.reshapeCommit(job, before);
  assert.equal(ws.history.length, 1, 'one Undo step');
  assert.equal(ws.shell.panels.length, 9);
  assert.ok(ws.restClosed(ws.shell.panels));
  assert.ok(['kept', 'other', 'seams'].includes(net.how));
  assert.ok(['verified', 'split'].includes(ws.shell.net.status), ws.shell.net.status);
  assert.notEqual(layout(ws), net0);
  ws.undo();
  assert.equal(ws.shell.panels.length, 6);
  assert.equal(corners(ws), c0, 'the original corners');
  assert.equal(layout(ws), net0, 'the original net');
});

test('a face pushed in and pulled out moves along its normal; a cube face stays flat', () => {
  const ws = makeWorkspace();
  const top = panelWith(ws, (n) => n.y > 0.99);
  let { job, before } = grab(ws, top, { kind: 'face' }, new Vector3(0, -0.03, 0));
  assert.equal(job.res.folds.length, 0);
  ws.reshapeCommit(job, before);
  const ys = () => ws.shell.panels.flatMap((p) => ws.shell.worldPoly(p).map((v) => v.y));
  assert.ok(Math.abs(Math.max(...ys()) - 0.09) < 1e-6, 'pushed in 30 mm');
  const top2 = panelWith(ws, (n) => n.y > 0.99);
  ({ job, before } = grab(ws, top2, { kind: 'face' }, new Vector3(0, 0.05, 0)));
  ws.reshapeCommit(job, before);
  assert.ok(Math.abs(Math.max(...ys()) - 0.14) < 1e-6, 'pulled out 50 mm');
  assert.equal(ws.history.length, 2);
  assert.equal(ws.shell.net.status, 'verified');
});

test('an edge dragged moves both its ends together and folds the faces it twists', () => {
  const ws = makeWorkspace();
  const top = panelWith(ws, (n) => n.y > 0.99);
  const w = ws.shell.worldPoly(top);
  const i = w.findIndex((v, k) => v.z > 0 && w[(k + 1) % w.length].z > 0);
  const { job, before } = grab(ws, top, { kind: 'edge', i }, new Vector3(0.02, 0.0, 0.0));
  assert.equal(job.plan.ids.size, 2);
  const moved = [...job.plan.ids].map((k) => job.res.mesh.pts[k].clone().sub(job.base.pts[k]));
  assert.ok(moved[0].distanceTo(moved[1]) < 1e-12, 'both ends by the same offset');
  assert.equal(job.res.folds.length, 2);
  ws.reshapeCommit(job, before);
  assert.equal(ws.shell.panels.length, 8);
  assert.ok(['verified', 'split'].includes(ws.shell.net.status));
});

test('a net that would overlap is replaced by another unfolding, and with none, extra seams open', () => {
  const ws = makeWorkspace();
  const top = panelWith(ws, (n) => n.y > 0.99);
  const w = ws.shell.worldPoly(top);
  const i = w.findIndex((v) => v.x > 0 && v.z > 0);
  const { job, before } = grab(ws, top, { kind: 'vertex', i }, new Vector3(0.05, 0.05, 0.05));
  // the old layout is made to overlap: another unfolding is found
  const real = ws.reshapeOverlaps;
  let oldKey = null;
  const keyOf = () => ws.shell.edges.filter((e) => e.shared && e.type === 'hinge').map((e) => e.id ?? ws.shell.edges.indexOf(e)).sort().join(',');
  const old0 = ws.reshapeOldLayout;
  ws.reshapeOldLayout = function (j, edges) { const H = old0.call(this, j, edges); for (const e of edges) e.type = H.has(e) ? 'hinge' : 'cut'; oldKey = keyOf(); return H; };
  ws.reshapeOverlaps = function (set) { return keyOf() === oldKey ? 1 : real.call(this, set); };
  const net = ws.reshapeCommit(job, before);
  assert.equal(net.how, 'other');
  assert.equal(ws.shell.net.status, 'verified');
  assert.match(ws.lastToast, /another unfolding/);
  // no one-piece net at all: seams open until nothing overlaps
  const all = ws.reshapeAll(job);
  const n = ws.shell.panels.filter((p) => all.has(p.solidId)).length;
  ws.reshapeOverlaps = function (set) {
    const hinges = ws.shell.edges.filter((e) => e.shared && e.type === 'hinge' && e.uses.every((u) => set.has(u.panel))).length;
    return hinges >= n - 1 ? 1 : real.call(this, set);
  };
  const r = ws.reshapeNet(job, { quick: 30, more: 30 });
  assert.equal(r.how, 'seams');
  assert.equal(r.pieces, 2, 'one extra seam');
  ws.reshapeOverlaps = real;
  ws.refreshAll();
  assert.equal(ws.shell.net.status, 'split', 'a net in pieces, none overlapping');
});
