import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Group, Matrix4, PerspectiveCamera, Quaternion, Ray, Vector3 } from 'three';
import { Composition } from '../src/solids/composition.js';
import { Shell } from '../src/solids/shell.js';
import { SolidsTools, SolidsWorkspace } from '../src/solids/workspace.js';
import '../src/solids/modes.js';
import '../src/solids/lift.js';
import '../src/solids/tools4.js';
import '../src/solids/mirror.js';
import '../src/solids/units.js';
import '../src/solids/mirrorturn.js';
import '../src/solids/palmjoin.js';
import '../src/solids/split.js';
import '../src/solids/joystick.js';
import '../src/solids/cjlift.js';

const edge = 0.12;
const vec = (x, y, z) => new Vector3(x, y, z);
const noop = () => {};

function makeWorkspace(cells) {
  const ws = Object.assign(Object.create(SolidsWorkspace.prototype), {
    app: { toast: noop, notify: noop, layoutTable: noop },
    state: { mode: 'shape', mtool: 'cut', tool: 'scissors' },
    shell: new Shell(),
    comp: new Composition(),
    shellGroup: new Group(),
    meshes: new Map(),
    matCache: new Map(),
    history: [],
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
  ws.tools = new SolidsTools(ws);
  const ids = cells.map(([x, y, z]) => ws.addSolidPieces('cube', ws.solidFacesFor(
    'cube', edge, vec(x * edge, (y + 0.5) * edge, z * edge), new Quaternion(),
  )));
  ws.shell.build(ws.comp);
  ws.shell.defaultNet();
  return { ws, ids };
}

function origin(ws, panel) {
  return ws.comp.piece(panel.solidId).origin;
}

function exposed(ws, id, normal) {
  const panel = ws.shell.panels.find((p) => origin(ws, p) === id &&
    (!normal || ws.shell.worldNormal(p).dot(normal) > 0.99));
  assert.ok(panel, 'expected exposed cube face');
  return panel;
}

function unitById(ws, graph, id) {
  return graph.U.unitOf.get(exposed(ws, id).id);
}

function unitOrigins(ws, units) {
  return [...units].map((unit) => origin(ws, unit.panels[0])).sort((a, b) => a - b);
}

function centre(ws, id) {
  return new Box3().setFromPoints(ws.comp.pieces.filter((piece) => piece.origin === id)
    .flatMap((piece) => piece.verts)).getCenter(new Vector3());
}

test('split carries the joined stack, restores the break and preserves the remaining joins', () => {
  const { ws, ids: [base, mid, top, tip, side] } = makeWorkspace(
    [[0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 3, 0], [1, 1, 0]],
  );
  const face = exposed(ws, mid, vec(0, 0, 1));
  const comp = ws.componentOf(face);
  const graph = ws.splitGraph(comp);
  const group = ws.splitGroup(graph, unitById(ws, graph, mid), null);
  assert.deepEqual(unitOrigins(ws, group), [mid, top, tip]);
  const det = ws.splitDetach(graph, group, comp);
  assert.equal(det.splits, 2);
  assert.equal(det.hidden.length, 2);
  assert.equal(det.partners.length, 2);
  const before = ws.snapshot();
  const moving = comp.filter((p) => det.partIds.has(p.id));
  const job = ws.moveStart(moving, vec(0, 0, 0), det);
  const shift = new Matrix4().makeTranslation(0, 0, 2 * edge);
  assert.equal(ws.snapProblem(job, shift), null);
  const initial = new Map([base, mid, top, tip, side].map((id) => [id, centre(ws, id)]));
  assert.equal(ws.commitDetach(job, shift, before), true);
  assert.equal(ws.shell.pieces().length, 3);
  assert.equal(ws.shell.internal.length, 2);
  for (const id of [base, mid, top, tip, side]) {
    const expected = initial.get(id).clone();
    if ([mid, top, tip].includes(id)) expected.applyMatrix4(shift);
    assert.ok(centre(ws, id).distanceTo(expected) < 1e-8);
  }
  for (const id of [base, mid, top, tip, side]) {
    assert.ok(ws.restClosed(ws.componentOf(exposed(ws, id))));
  }
});

test('a horizontal row keeps all three existing split choices', () => {
  const { ws, ids: [a, b, c, d] } = makeWorkspace([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]);
  const graph = ws.splitGraph(ws.componentOf(exposed(ws, b)));
  const held = unitById(ws, graph, b);
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, held, unitById(ws, graph, c))), [b, c, d]);
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, held, unitById(ws, graph, a))), [a, b]);
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, held, null)), [b]);
});

test('support follows the work surface even when the view is flipped', () => {
  const { ws, ids: [base, top] } = makeWorkspace([[0, 0, 0], [0, 1, 0]]);
  ws.shellGroup.rotation.z = Math.PI;
  ws.shellGroup.updateMatrixWorld();
  const graph = ws.splitGraph(ws.componentOf(exposed(ws, base)));
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, unitById(ws, graph, base), null)), [base, top]);
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, unitById(ws, graph, top), null)), [top]);
});

test('a screen drag highlights the supported stack and keeps it selected through release', () => {
  const { ws, ids: [base, mid, top, side] } = makeWorkspace([[0, 0, 0], [0, 1, 0], [0, 2, 0], [1, 1, 0]]);
  const camera = new PerspectiveCamera(45, 1, 0.01, 20);
  camera.position.set(0, 0.6, 1.2);
  camera.lookAt(0, 0.2, 0);
  camera.updateMatrixWorld();
  ws.app.camera = camera;
  ws.app.renderer = { domElement: { clientWidth: 500, clientHeight: 500 } };
  const panel = exposed(ws, mid, vec(0, 0, 1));
  const point = vec(0, edge * 1.5, edge * 0.5);
  const hit = { panel, point, normal: vec(0, 0, 1), distance: point.distanceTo(camera.position) };
  ws.app.pickActive = () => hit;
  const ptr = {
    id: 1, kind: 'screen',
    ray: new Ray(camera.position, point.clone().sub(camera.position).normalize()),
    pick: () => hit,
    onPlane: (plane) => ptr.ray.intersectPlane(plane, new Vector3()),
  };
  assert.equal(ws.tools.down(ptr), true);
  assert.equal(ws.splitLast, undefined);
  ptr.ray.direction.copy(vec(-0.35, point.y, point.z).sub(camera.position).normalize());
  ws.tools.move(ptr);
  assert.equal(ws.splitLast.size, 2);
  assert.equal(ws.splitLast.splits, 2);
  assert.deepEqual(unitOrigins(ws, ws.detach.group), [mid, top]);
  ws.tools.up(ptr);
  assert.equal(ws.history.length, 1);
  assert.equal(ws.shell.pieces().length, 3);
  assert.ok(centre(ws, mid).x < -edge && centre(ws, top).x < -edge);
  assert.ok(Math.abs(centre(ws, base).x) < 1e-8 && Math.abs(centre(ws, side).x - edge) < 1e-8);
});

function chooseJoin(ws, a, c) {
  ws.palmPickA(exposed(ws, a, vec(1, 0, 0)));
  ws.palmPickB(exposed(ws, c, vec(-1, 0, 0)));
  assert.equal(ws.palm.stage, 'show');
  assert.equal(ws.palm.cur.bad, null);
}

test('face taps preview two whole assemblies, rotate and join in one undo step', () => {
  const { ws, ids: [a, b, c, d] } = makeWorkspace([[-1, 0, 0], [-2, 0, 0], [2, 0, 0], [3, 0, 0]]);
  const target = [centre(ws, c), centre(ws, d)];
  const before = ws.snapshot();
  chooseJoin(ws, a, c);
  assert.equal(ws.palm.view.ids.size, 10);
  assert.equal(ws.palm.targetIds.size, 10);
  assert.deepEqual(ws.snapshot(), before);
  assert.equal(ws.palmStep(1), true);
  assert.equal(ws.palm.cur.bad, null);
  assert.equal(ws.palmCommit(), true);
  assert.equal(ws.history.length, 1);
  assert.equal(ws.shell.pieces().length, 1);
  assert.equal(ws.shell.internal.length, 3);
  assert.equal(ws.shell.panels.length, 18);
  assert.ok(Math.abs(centre(ws, a).distanceTo(centre(ws, b)) - edge) < 1e-8);
  assert.ok(centre(ws, c).distanceTo(target[0]) < 1e-8);
  assert.ok(centre(ws, d).distanceTo(target[1]) < 1e-8);
  assert.equal(ws.restClosed(ws.shell.panels), true);
  ws.undo();
  assert.deepEqual(ws.snapshot(), before);
});

test('cancelling the whole-group preview preserves both assemblies', () => {
  const { ws, ids: [a, , c] } = makeWorkspace([[-1, 0, 0], [-2, 0, 0], [2, 0, 0], [3, 0, 0]]);
  const before = ws.snapshot();
  chooseJoin(ws, a, c);
  ws.palmCancel();
  assert.equal(ws.palm.stage, 'A');
  assert.equal(ws.history.length, 0);
  assert.deepEqual(ws.snapshot(), before);
});

test('a collision with a trailing member blocks the whole join', () => {
  const { ws, ids: [a, , c] } = makeWorkspace([[-3, 0, 0], [-4, 0, 0], [2, 0, 0], [3, 0, 0], [-0.25, 0, 0.25]]);
  const before = ws.snapshot();
  ws.palmPickA(exposed(ws, a, vec(1, 0, 0)));
  ws.palmPickB(exposed(ws, c, vec(-1, 0, 0)));
  assert.equal(ws.palm.stage, 'show');
  assert.equal(ws.palm.view.state, 'overlap');
  assert.ok(ws.palm.cands.every((candidate) => candidate.bad));
  assert.equal(ws.palmCommit(), false);
  assert.deepEqual(ws.snapshot(), before);
});

function startMirror(ws, id) {
  ws.state.tool = ws.state.mtool = 'mirror';
  const face = exposed(ws, id, vec(0, 0, 1));
  ws.tap({ pick: () => ({ panel: face }) });
  assert.equal(ws.mirrorPlan.kind, 'solid');
  assert.equal(ws.mirrorTurnApplies(), true);
}

// The turn between two angles (0..π).
const turned = (a, b) => { const d = Math.abs(((a - b) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)); return Math.min(d, 2 * Math.PI - d); };

// A screen pointer from eye toward a point; aim() points it elsewhere.
function pointer(id, eye, at, pick = () => null) {
  const ray = new Ray(eye.clone(), at.clone().sub(eye).normalize());
  return {
    kind: 'screen', id, ray, pick,
    onPlane: (plane) => ray.intersectPlane(plane, new Vector3()),
    aim(p) { ray.direction.copy(p.clone().sub(eye).normalize()); return this; },
  };
}

test('Mirror: a face tap shows the preview and the first drag on it rotates it', () => {
  const { ws, ids: [cube] } = makeWorkspace([[0, 0, 0]]);
  const before = ws.snapshot();
  startMirror(ws, cube);
  assert.equal(ws.mirrorPlan.bad, null);
  const ptr = pointer(11, vec(0, edge / 2, 1), vec(0.04, edge / 2, 0.18));
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.move(ptr.aim(vec(0, edge / 2 + 0.04, 0.18)));
  ws.tools.up(ptr);
  assert.ok(Math.abs(ws.mirrorPlan.turn.angle - Math.PI / 2) < 1e-8);
  assert.equal(ws.mirrorPlan.bad, null);
  assert.deepEqual(ws.snapshot(), before);
  // a tap on the green copy adds it
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.up(ptr);
  assert.equal(ws.mirrorPlan, null);
  assert.equal(ws.history.length, 1);
  assert.equal(ws.shell.panels.length, 10);
});

test('Mirror: a preview that starts red turns on the very first drag', () => {
  // two joined cubes, with a loose cube in the way of the reflected second cube
  const { ws, ids: [cube] } = makeWorkspace([[0, 0, 0], [1, 0, 0], [1.1, 0, 1.15]]);
  const before = ws.snapshot();
  startMirror(ws, cube);
  assert.ok(ws.mirrorPlan.bad, 'the first position is blocked');
  const ptr = pointer(12, vec(0, edge / 2, 1), vec(0.04, edge / 2, 0.18));
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.move(ptr.aim(vec(-0.04, edge / 2, 0.18)));
  ws.tools.up(ptr);
  assert.ok(Math.abs(ws.mirrorPlan.turn.angle - Math.PI) < 1e-8);
  assert.equal(ws.mirrorPlan.bad, null);
  assert.deepEqual(ws.snapshot(), before);
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.up(ptr);
  assert.equal(ws.history.length, 1);
});

test('Mirror: a drag on empty space is not taken; the [ ] steps follow the face', () => {
  const { ws, ids: [cube] } = makeWorkspace([[0, 0, 0]]);
  startMirror(ws, cube);
  // a press beside the copy is left to the view
  const off = pointer(13, vec(0, edge / 2, 1), vec(0.5, edge / 2, 0.18));
  assert.equal(ws.tools.down(off), false);
  assert.equal(ws.mirrorStep(1), true);
  assert.ok(Math.abs(ws.mirrorPlan.turn.angle - Math.PI / 2) < 1e-8);
  assert.equal(ws.mirrorStep(-1), true);
  assert.ok(Math.abs(ws.mirrorPlan.turn.angle) < 1e-8);
  // a tap on empty space cancels: nothing added
  ws.tap({ pick: () => null });
  assert.equal(ws.mirrorPlan, null);
  assert.equal(ws.history.length, 0);
});

test('Mirror: a flat net keeps its free-edge preview, which does not turn', () => {
  const { ws: flat } = makeWorkspace([]);
  flat.comp.addPiece(4, [vec(0, 0, 0), vec(edge, 0, 0), vec(edge, 0, edge), vec(0, 0, edge)]);
  flat.shell.build(flat.comp);
  flat.shell.defaultNet();
  flat.state.tool = flat.state.mtool = 'mirror';
  flat.tap({ pick: () => ({ panel: flat.shell.panels[0], local: vec(edge / 2, 0, 0) }) });
  assert.equal(flat.mirrorPlan.kind, 'shape');
  assert.equal(flat.mirrorTurnApplies(), false);
  assert.equal(flat.mirrorStep(1), false);
  assert.equal(typeof flat.faceCtl, 'undefined');
});

test('Cut & Join: a drag on the preview turns it, a tap on green joins', () => {
  const { ws, ids: [a, , c] } = makeWorkspace([[-1, 0, 0], [-2, 0, 0], [2, 0, 0], [3, 0, 0]]);
  chooseJoin(ws, a, c);
  const pv = ws.palm;
  const moving = ws.shell.panels.find((p) => pv.ids.has(p.id));
  // seen along the joining axis, from the side the preview is on
  const eye = vec(-1, edge / 2, 0);
  const at = (y, z) => vec(edge * 1.2, y, z);
  const hitAt = (p) => ({ panel: moving, point: p.clone(), normal: vec(-1, 0, 0), distance: p.distanceTo(eye) });
  const ptr = pointer(21, eye, at(edge / 2 + 0.03, 0), () => hitAt(ptr.ray.at(1, new Vector3())));
  const theta0 = pv.theta;
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.move(ptr.aim(at(edge / 2, 0.03)));
  ws.tools.up(ptr);
  assert.equal(ws.palm.stage, 'show');
  assert.ok(Math.abs(turned(ws.palm.theta, theta0) - Math.PI / 2) < 1e-6);
  assert.equal(ws.palm.seated, true);
  assert.equal(ws.history.length, 0);
  assert.equal(ws.palmStep(1), true);
  if (ws.palm.cur.bad) ws.palmStep(1);
  assert.equal(ws.palm.cur.bad, null);
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.up(ptr);
  assert.equal(ws.history.length, 1);
  assert.equal(ws.shell.pieces().length, 1);
});

test('Cut & Join: a red first preview still turns on the first drag', () => {
  const { ws, ids: [a, , c] } = makeWorkspace([[-3, 0, 0], [-4, 0, 0], [2, 0, 0], [3, 0, 0], [-0.25, 0, 0.25]]);
  ws.palmPickA(exposed(ws, a, vec(1, 0, 0)));
  ws.palmPickB(exposed(ws, c, vec(-1, 0, 0)));
  const pv = ws.palm;
  assert.equal(pv.view.state, 'overlap');
  const moving = ws.shell.panels.find((p) => pv.ids.has(p.id));
  const eye = vec(-1, edge / 2, 0);
  const at = (y, z) => vec(edge * 1.2, y, z);
  const ptr = pointer(22, eye, at(edge / 2 + 0.03, 0), () => ({ panel: moving, point: ptr.ray.at(1, new Vector3()), normal: vec(-1, 0, 0), distance: 1 }));
  const theta0 = pv.theta;
  assert.equal(ws.tools.down(ptr), true);
  ws.tools.move(ptr.aim(at(edge / 2, 0.03)));
  ws.tools.up(ptr);
  assert.ok(Math.abs(turned(ws.palm.theta, theta0) - Math.PI / 2) < 1e-6);
  assert.equal(ws.history.length, 0);
});

function dragSnapFixture() {
  const { ws } = makeWorkspace([]);
  const source = vec(-0.5, edge / 2, edge * 0.2);
  const heading = new Quaternion().setFromAxisAngle(vec(0, 1, 0), Math.PI / 5);
  const add = (pos, turn = new Quaternion()) => ws.addSolidPieces(
    'cube', ws.solidFacesFor('cube', edge, pos, turn),
  );
  const first = add(source, heading);
  add(source.clone().add(vec(-edge, 0, 0).applyQuaternion(heading)), heading);
  add(vec(0, edge / 2, 0));
  ws.shell.build(ws.comp);
  ws.shell.defaultNet();
  const moving = ws.componentOf(exposed(ws, first));
  const newDrag = () => ws.moveStart(moving, source);
  const eye = vec(-0.3, 0.65, 0.65);
  const snapAt = (job, previous, step) => {
    const t = Math.PI - Math.PI * step / 160;
    const point = vec(edge * Math.cos(t), edge * 0.6, edge * Math.sin(t));
    const ray = new Ray(eye, point.clone().sub(eye).normalize());
    return ws.joinSnapAt(ray, job, previous, point.clone().sub(source));
  };
  return { ws, newDrag, snapAt };
}

test('a drag keeps its first moving face and pose until the target face changes', () => {
  const { newDrag, snapAt } = dragSnapFixture();
  const job = newDrag();
  const first = snapAt(job, null, 0);
  assert.ok(first.T);
  assert.equal(first.bad, null);
  const later = snapAt(job, first, 16);
  assert.equal(later.B.id, first.B.id);
  assert.equal(later.A.id, first.A.id);
  assert.ok(later.T.equals(first.T));
  let throughCorner = later;
  for (let step = 17; step <= 80; step++) {
    const next = snapAt(job, throughCorner, step);
    if (next?.T && throughCorner?.T && next.B === throughCorner.B) {
      assert.equal(next.A.id, throughCorner.A.id);
      assert.ok(next.T.equals(throughCorner.T));
    }
    throughCorner = next;
  }
  assert.ok(throughCorner.T);
  assert.notEqual(throughCorner.B.id, first.B.id);
  assert.ok(!throughCorner.T.equals(first.T));
  assert.equal(throughCorner.bad, null);
});

test('leaving snap range keeps the alignment for the same drag only', () => {
  const { ws, newDrag, snapAt } = dragSnapFixture();
  const job = newDrag();
  const first = snapAt(job, null, 0);
  const outside = ws.joinSnapAt(null, job, first, vec(1, 0, 1));
  assert.equal(outside, null);
  const returned = snapAt(job, outside, 16);
  assert.equal(returned.B.id, first.B.id);
  assert.equal(returned.A.id, first.A.id);
  assert.ok(returned.T.equals(first.T));
  const fresh = snapAt(newDrag(), null, 16);
  assert.equal(fresh.B.id, first.B.id);
  assert.notEqual(fresh.A.id, first.A.id);
  assert.ok(!fresh.T.equals(first.T));
});

test('returning after one move event on a neighbouring face restores the earlier angle', () => {
  const { newDrag, snapAt } = dragSnapFixture();
  const job = newDrag();
  const first = snapAt(job, null, 0);
  const neighbour = snapAt(job, first, 80);
  assert.ok(neighbour.T);
  assert.notEqual(neighbour.B.id, first.B.id);
  const returned = snapAt(job, neighbour, 16);
  assert.equal(returned.B.id, first.B.id);
  assert.equal(returned.A.id, first.A.id);
  assert.ok(returned.T.equals(first.T));
});

function obstructedSnapFixture() {
  const cells = [[-4, 0, -3], [-5, 0, -3], [0, 0, 0], [1.1, 1, 0], [-1.1, 1, 0], [0, 1, 1.1]];
  const { ws, ids: [source, , target] } = makeWorkspace(cells);
  const job = ws.moveStart(ws.componentOf(exposed(ws, source)), centre(ws, source));
  const B = exposed(ws, target, vec(0, 1, 0));
  const ray = new Ray(vec(0, 0.6, 0), vec(0, -1, 0));
  return { ws, job, B, ray };
}

test('a blocked face under the pointer can find another matching orientation', () => {
  const { ws, job, B, ray } = obstructedSnapFixture();
  const raw = ws.faceSnapRay(ray, job, null);
  assert.equal(raw.B.id, B.id);
  assert.ok(raw.bad);
  let snap = null;
  for (let step = 0; step <= 16; step++) {
    const d = vec(4.5 * edge, edge, (4.5 - step * 0.08) * edge);
    snap = ws.joinSnapAt(ray, job, snap, d);
  }
  assert.equal(snap.B.id, B.id);
  assert.equal(snap.bad, null);
  assert.ok(!snap.T.equals(raw.T));
  assert.equal(ws.snapProblem(job, snap.T, { below: false }), null);
});

test('with no pointer (the joystick), a blocked nearest face finds another matching orientation', () => {
  const { ws, job, B } = obstructedSnapFixture();
  const d = vec(4.5 * edge, edge, 3.3 * edge);
  const snap = ws.joinSnapAt(null, job, null, d);
  assert.equal(snap.B.id, B.id);
  assert.equal(snap.bad, null);
  assert.equal(ws.snapProblem(job, snap.T, { below: false }), null);
  assert.ok(job.joinAlignments.has(B), 'the green pose is remembered for that face');
});

test('a red preview is never remembered and an obstructed saved pose is replaced', () => {
  const { ws, job, B, ray } = obstructedSnapFixture();
  const checkPose = ws.snapProblem.bind(ws);
  let forceBlocked = true;
  let obstructed = null;
  ws.snapProblem = (move, T, opts) => forceBlocked || obstructed?.equals(T)
    ? 'blocked in the test scene'
    : checkPose(move, T, opts);
  const d = vec(4.5 * edge, edge, 3.3 * edge);
  const red = ws.joinSnapAt(ray, job, null, d);
  assert.equal(red.B.id, B.id);
  assert.ok(red.bad);
  assert.equal(job.joinAlignments.has(B), false);
  forceBlocked = false;
  const green = ws.joinSnapAt(ray, job, red, d);
  assert.equal(green.B.id, B.id);
  assert.equal(green.bad, null);
  obstructed = green.T;
  const replacement = ws.joinSnapAt(ray, job, green, d);
  assert.equal(replacement.B.id, B.id);
  assert.equal(replacement.bad, null);
  assert.ok(!replacement.T.equals(obstructed));
});

// ------------------------------------------- Cut & Join: drag and joystick

function cameraAt(ws, pos, look) {
  const camera = new PerspectiveCamera(45, 1, 0.01, 20);
  camera.position.copy(pos);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  ws.app.camera = camera;
  ws.app.renderer = { domElement: { clientWidth: 500, clientHeight: 500 } };
  return camera;
}

// Run the joystick until `done` (or a limit), then let go.
function joystick(ws, x, y, done) {
  assert.ok(ws.joyStart(), 'the joystick has something to move');
  ws.joySet(x, y);
  for (let i = 0; i < 400 && !done(ws.joy); i++) ws.joyTick(0.05);
  ws.joySet(0, 0);
  return ws.joyEnd();
}

test('a sideways drag on the bottom cube carries the cube on it; the side cube stays; the group stays selected', () => {
  const { ws, ids: [base, top, side] } = makeWorkspace([[0, 0, 0], [0, 1, 0], [1, 0, 0]]);
  const camera = cameraAt(ws, vec(0, 0.6, 1.2), vec(0, 0.2, 0));
  const panel = exposed(ws, base, vec(0, 0, 1));
  const point = vec(0, edge * 0.5, edge * 0.5);
  const hit = { panel, point, normal: vec(0, 0, 1), distance: point.distanceTo(camera.position) };
  ws.app.pickActive = () => hit;
  const ptr = {
    id: 31, kind: 'screen',
    ray: new Ray(camera.position, point.clone().sub(camera.position).normalize()),
    pick: () => hit,
    onPlane: (plane) => ptr.ray.intersectPlane(plane, new Vector3()),
  };
  const at = [base, top, side].map((id) => centre(ws, id));
  assert.equal(ws.tools.down(ptr), true);
  ptr.ray.direction.copy(vec(-0.35, point.y, point.z).sub(camera.position).normalize());
  ws.tools.move(ptr);
  assert.deepEqual(unitOrigins(ws, ws.detach.group), [base, top]);
  ws.tools.up(ptr);
  assert.equal(ws.history.length, 1);
  const dx = centre(ws, base).x - at[0].x;
  assert.ok(dx < -edge);
  assert.ok(centre(ws, top).distanceTo(at[1].clone().add(vec(dx, 0, 0))) < 1e-8, 'the cube on top moved with it, at the same height');
  assert.ok(centre(ws, side).distanceTo(at[2]) < 1e-8, 'the side cube stayed');
  // the moved group is selected, for the joystick
  const sel = [...ws.selComp].map((p) => origin(ws, p));
  assert.deepEqual([...new Set(sel)].sort((a, b) => a - b), [base, top]);
  assert.deepEqual(ws.joyTarget().map((p) => p.id).sort(), ws.componentOf(exposed(ws, base)).map((p) => p.id).sort());
});

// A phone camera looks down from in front, so a drag toward the viewer
// runs down the screen, where the solid underneath is drawn.
function phoneCamera(ws) {
  return cameraAt(ws, vec(edge * 1.6, edge * 4.6, edge * 4.8), vec(edge, edge * 1.5, 0));
}

test('a solid underneath or on top is never the drag direction; one beside is', () => {
  const { ws, ids: [a, b, c, d, e] } = makeWorkspace([[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0], [2, 1, 0]]);
  phoneCamera(ws);
  const graph = ws.splitGraph(ws.componentOf(exposed(ws, d)));
  const held = unitById(ws, graph, d);
  const grab = vec(edge, edge * 2, 0);
  const screenDrag = (delta) => [ws.splitScreen(grab), ws.splitScreen(grab.clone().add(delta))];
  const toward = (unit, a0, a1) => { const v = ws.splitToward(graph, unit, a0, a1); return v ? origin(ws, v.panels[0]) : null; };
  // the scene shows the old trouble: toward the viewer runs at the cube below on screen
  const [s0, s1] = screenDrag(vec(0, 0, edge));
  const below = ws.splitScreen(vec(edge, edge, 0)).sub(ws.splitScreen(centre(ws, d)));
  assert.ok(s1.clone().sub(s0).normalize().dot(below.normalize()) > Math.cos(Math.PI / 4), 'on screen the drag points at the cube below');
  assert.equal(toward(held, s0, s1), null, 'toward the viewer: the cube below is not taken');
  assert.equal(toward(held, ...screenDrag(vec(0, 0, -edge))), null, 'away from the viewer: nothing');
  assert.equal(toward(held, ...screenDrag(vec(-edge, 0, 0))), null, 'to the left: open space');
  assert.equal(toward(held, ...screenDrag(vec(edge, 0, 0))), e, 'to the right: the cube beside it');
  // from the bottom row, the cube on top is not pointed at either (it comes along anyway)
  const base = unitById(ws, graph, b);
  const g2 = vec(edge, edge * 0.5, edge * 0.5);
  const up = [ws.splitScreen(g2), ws.splitScreen(g2.clone().add(vec(0, 0, -edge)))];
  assert.equal(toward(base, ...up), null);
  assert.deepEqual(unitOrigins(ws, ws.splitGroup(graph, base, null)), [b, d]);
});

test('on a phone, dragging the top cube of a stack toward the viewer takes it alone', () => {
  const { ws, ids: [a, b, c, d] } = makeWorkspace([[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0]]);
  const camera = phoneCamera(ws);
  const panel = exposed(ws, d, vec(0, 1, 0));
  const point = vec(edge, edge * 2, 0);
  const hit = { panel, point, normal: vec(0, 1, 0), distance: point.distanceTo(camera.position) };
  ws.app.pickActive = () => hit;
  const ptr = {
    id: 32, kind: 'screen',
    ray: new Ray(camera.position, point.clone().sub(camera.position).normalize()),
    pick: () => hit,
    onPlane: (plane) => ptr.ray.intersectPlane(plane, new Vector3()),
  };
  const at = [a, b, c, d].map((id) => centre(ws, id));
  assert.equal(ws.tools.down(ptr), true);
  ptr.ray.direction.copy(point.clone().add(vec(0, 0, edge * 3.5)).sub(camera.position).normalize());
  ws.tools.move(ptr);
  assert.equal(ws.splitLast.toward, null);
  assert.equal(ws.splitLast.splits, 1);
  assert.deepEqual(unitOrigins(ws, ws.detach.group), [d]);
  ws.tools.up(ptr);
  assert.equal(ws.history.length, 1);
  const moved = centre(ws, d).sub(at[3]);
  assert.ok(moved.z > 3 * edge && Math.abs(moved.y) < 1e-8, 'the top cube slid toward the viewer at its height');
  assert.equal(ws.shell.pieces().length, 2, 'two objects: the row and the cube');
  for (const [i, id] of [a, b, c].entries()) assert.ok(centre(ws, id).distanceTo(at[i]) < 1e-8, 'the row stayed');
});

test('Cut & Join joystick: lift a joined pair, let go, slide it to a higher face, tap the green copy', () => {
  const { ws, ids: [low, high, p, q] } = makeWorkspace([[0, 0, 0], [0, 1, 0], [2, 0, 0], [3, 0, 0]]);
  cameraAt(ws, vec(0.2, 0.4, 1.5), vec(0.2, 0.1, 0));
  assert.equal(ws.joyApplies(), true);
  // the face that will join, chosen with a tap: its pair is what the joystick moves
  ws.palmPickA(exposed(ws, p, vec(-1, 0, 0)));
  const aId = ws.palm.aId;
  const pair0 = [centre(ws, p), centre(ws, q)];
  // up by about one edge: it holds that height, the face is still chosen
  assert.equal(joystick(ws, 0, 1, (j) => j.off.y >= edge * 0.99), true);
  assert.equal(ws.history.length, 1);
  assert.equal(ws.palm.stage, 'B');
  assert.equal(ws.palm.aId, aId);
  assert.equal(ws.cjPending, null);
  const up = centre(ws, p).y - pair0[0].y;
  assert.ok(up > edge * 0.98 && up < edge * 1.02);
  assert.ok(Math.abs(centre(ws, q).y - pair0[1].y - up) < 1e-9, 'the pair rose together');
  // then left, toward the upper cube, until the green copy shows
  assert.equal(joystick(ws, -1, 0, (j) => j.cj.snap && !j.cj.snap.bad), true);
  assert.equal(ws.history.length, 2);
  const pd = ws.cjPending;
  assert.ok(pd, 'a green copy stays after the joystick lets go');
  assert.equal(origin(ws, pd.snap.B), high);
  assert.ok(ws.cjGhostObj);
  assert.ok(centre(ws, p).x > edge, 'the pair itself has not jumped there');
  // a tap on the green copy joins: one Undo step, the pair intact
  const eye = vec(edge, edge * 1.5, 1);
  const ray = new Ray(eye, vec(edge, edge * 1.5, 0).sub(eye).normalize());
  ws.tap({ kind: 'screen', ray, pick: () => null });
  assert.equal(ws.history.length, 3);
  assert.equal(ws.cjPending, null);
  assert.equal(ws.shell.pieces().length, 1);
  assert.equal(ws.shell.internal.length, 3);
  assert.ok(Math.abs(centre(ws, p).distanceTo(centre(ws, q)) - edge) < 1e-8);
  assert.ok(centre(ws, p).distanceTo(centre(ws, high).add(vec(edge, 0, 0))) < 1e-8);
  assert.equal(ws.restClosed(ws.shell.panels), true);
  ws.undo();
  assert.equal(ws.shell.pieces().length, 2);
});

test('Cut & Join joystick: it stops at the table, and a tap elsewhere or Undo drops the green copy', () => {
  const { ws, ids: [low, high, p] } = makeWorkspace([[0, 0, 0], [0, 1, 0], [2, 0, 0], [3, 0, 0]]);
  cameraAt(ws, vec(0.2, 0.4, 1.5), vec(0.2, 0.1, 0));
  ws.palmPickA(exposed(ws, p, vec(-1, 0, 0)));
  // down: nothing to go below the table, so nothing moves
  assert.equal(joystick(ws, 0, -1, () => false), false);
  assert.equal(ws.history.length, 0);
  assert.equal(ws.palm.stage, 'B');
  joystick(ws, 0, 1, (j) => j.off.y >= edge * 0.99);
  joystick(ws, -1, 0, (j) => j.cj.snap && !j.cj.snap.bad);
  assert.ok(ws.cjPending);
  // a tap on empty space drops it and cancels the face
  ws.tap({ kind: 'screen', ray: new Ray(vec(5, 5, 5), vec(0, 1, 0)), pick: () => null });
  assert.equal(ws.cjPending, null);
  assert.equal(ws.cjGhostObj, null);
  assert.equal(ws.history.length, 2);
  // shown again by the joystick, then Undo drops it too
  ws.palmPickA(exposed(ws, p, vec(-1, 0, 0)));
  joystick(ws, 1, 0, (j) => j.off.x > edge * 0.2);
  joystick(ws, -1, 0, (j) => j.cj.snap && !j.cj.snap.bad);
  assert.ok(ws.cjPending);
  ws.undo();
  assert.equal(ws.cjPending, null);
});

test('Cut & Join joystick: with nothing chosen and several forms, it asks for a face first', () => {
  const { ws } = makeWorkspace([[0, 0, 0], [3, 0, 0]]);
  cameraAt(ws, vec(0.2, 0.4, 1.5), vec(0.2, 0.1, 0));
  let said = '';
  ws.app.toast = (m) => { said = m; };
  assert.equal(ws.joyStart(), null);
  assert.match(said, /Tap/);
});
