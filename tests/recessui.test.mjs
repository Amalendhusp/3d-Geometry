// Recess on the workspace: the live preview and the commit, without a screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { Composition } from '../src/solids/composition.js';
import { Shell } from '../src/solids/shell.js';
import { SolidsTools, SolidsWorkspace } from '../src/solids/workspace.js';
import '../src/solids/modes.js';
import '../src/solids/recess.js';
import { pocketBox } from '../src/solids/recessdemo.js';

const noop = () => {};

function makeWorkspace(polys) {
  const ws = Object.assign(Object.create(SolidsWorkspace.prototype), {
    app: { toast: noop, notify: noop, layoutTable: noop, camera: new PerspectiveCamera(50, 1, 0.01, 50), renderer: { domElement: { clientHeight: 800 } } },
    state: { mode: 'shape', mtool: 'recess', tool: 'recess' },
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
  ws.app.camera.position.set(0, 0.5, 0.6);
  ws.app.camera.lookAt(0, 0, 0);
  ws.tools = new SolidsTools(ws);
  const lift = -Math.min(...polys.flatMap((p) => p.map((v) => v.y)));
  for (const p of polys) ws.comp.addPiece(p.length, p.map((v) => v.clone().add(new Vector3(0, lift, 0))));
  ws.shell.build(ws.comp);
  ws.shell.defaultNet();
  return ws;
}

const floorOf = (ws) => ws.shell.panels.find((p) => {
  const n = ws.shell.worldNormal(p);
  const c = ws.shell.worldPoly(p).reduce((a, v) => a.add(v), new Vector3()).divideScalar(p.verts.length);
  return n.y > 0.99 && c.y < 0.07;
});

function startFloor(ws) {
  const P = floorOf(ws);
  const tgt = ws.recessTarget(P);
  assert.ok(!tgt.error, tgt.error);
  const job = ws.recessStart(P, { kind: 'face' }, tgt, null, null);
  assert.ok(!job.error, job.error);
  return job;
}

test('a floor drag through the flush rim and on to a raised face keeps the rim faces', () => {
  const ws = makeWorkspace(pocketBox());
  assert.equal(ws.comp.pieces.length, 14);
  const before = ws.snapshot();
  const job = startFloor(ws);
  ws.recessTo(job, 0.015);
  assert.equal(ws.comp.pieces.length, 14);
  const flush = ws.recessTo(job, 0.03);
  assert.equal(flush.kind, 'flush');
  assert.equal(ws.comp.pieces.length, 6, 'the rim merges into the top while flush');
  const raised = ws.recessTo(job, 0.05);
  assert.equal(raised.kind, 'raised');
  assert.equal(ws.comp.pieces.length, 14, 'the rim faces come back when the floor rises past it');
  ws.recessCommit(job, before);
  assert.equal(ws.comp.pieces.length, 14);
  assert.equal(ws.history.length, 1, 'one Undo step');
  assert.equal(ws.shell.panels.length, 14);
  assert.ok(ws.restClosed(ws.shell.panels));
  assert.equal(ws.shell.net.status, 'verified');
});

test('a floor released flush merges the rim into one top, with a net of six faces', () => {
  const ws = makeWorkspace(pocketBox());
  const before = ws.snapshot();
  const job = startFloor(ws);
  ws.recessTo(job, 0.05);
  ws.recessTo(job, 0.029);
  assert.equal(job.res.kind, 'flush');
  ws.recessCommit(job, before);
  assert.equal(ws.comp.pieces.length, 6);
  assert.equal(ws.shell.panels.length, 6);
  const hinges = ws.shell.edges.filter((e) => e.shared && e.type === 'hinge').length;
  assert.equal(hinges, 5, 'the net is made again from the six faces');
  assert.ok(ws.restClosed(ws.shell.panels));
});
