import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { meshFrom, MIN_EDGE } from './recesscore.js';
import { SEP, planMove, dragTo, contactOf, faceNormal } from './reshapecore.js';

// Edit (experiment): reshape a closed solid directly, then let the app work
// out the net.
//
// In Edit, on a closed solid at rest, a press grabs what is under it: a
// corner, an edge or (in the middle of a face) the face. What a press would
// grab is outlined in orange as the pointer moves over it, and again as soon
// as a finger lands. A corner and an edge move with the pointer in the plane
// facing you (an edge's two ends together); a face moves along its own
// normal. A face that twists out of flat is divided into flat panels along
// the diagonal fold it would need (dashed blue, while dragging). Faces that
// would pass through each other stop it at the last valid position, with
// the contact in red.
//
// Release is one Undo step. The net is worked out again: the old layout if
// it still unfolds without overlaps (the new panels hinged along their
// folds), otherwise another unfolding, and if none is found in time, extra
// seams so the net comes in pieces that do not overlap.
//
// To take the experiment out, remove its import from src/main.js: Edit then
// works as before.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const ORANGE = '#f28c28';
const GUIDE = '#1f5fd6';
const RED = '#e0302b';
const mm = (x) => Math.round(Math.abs(x) * 1000);
const listText = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// the kind of pointer that pressed last (a finger gets a larger reach)
let lastType = 'mouse';
if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => { lastType = e.pointerType || 'mouse'; }, true);

// A press counts as a drag only once the pointer has moved this far on the
// screen: about 10 px for a finger (a fingertip wobbles as it lands and
// lifts), 4 px for a mouse. The tools' own test (a few mm on the model)
// comes on top of it: on a small model on a phone a few mm are only a few
// pixels, and a tap meant to switch an edge became a tiny move.
W.pressSlop = function (ptr) {
  const lim = lastType === 'touch' || lastType === 'pen' ? 10 : 4;
  const el = this.app.renderer && this.app.renderer.domElement;
  const at = (p) => {
    if (!p || !p.ray || !el) return null;
    const v = p.ray.origin.clone().addScaledVector(p.ray.direction, 1).project(this.app.camera);
    const r = el.getBoundingClientRect();
    return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height };
  };
  const a = ptr && ptr.kind === 'screen' ? at(ptr) : null;
  if (!a) return () => true;
  return (p) => { const b = at(p); return !b || Math.hypot(b.x - a.x, b.y - a.y) > lim; };
};

// Whether the last press was a finger (or a pen).
W.pressIsTouch = function () { return lastType === 'touch' || lastType === 'pen'; };

// Edit style (this experiment), chosen with the switch at the bottom while
// Edit is on: 'folds' (Edit with folds, the default) grabs corners, edges and
// faces of a closed solid here; 'earlier' (Earlier Edit) leaves every press,
// hover, Undo and edge mark to the original Edit tool, untouched.
W.editStyle = 'folds';
W.reshapeOn = function () { return this.state.tool === 'modify2d' && !this.placing && this.editStyle !== 'earlier'; };

// ------------------------------------------------------------ picking

// What a press on face P grabs: its corner or edge when the press is near
// one on the screen (a fingertip's reach on a touch screen), otherwise the
// face; the middle of a face always grabs the face.
W.reshapePick = function (ptr, P) {
  const cam = this.app.camera, el = this.app.renderer.domElement;
  const rect = el.getBoundingClientRect();
  const px = (w) => { const v = w.clone().project(cam); return { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height }; };
  const m = px(ptr.ray.origin.clone().addScaledVector(ptr.ray.direction, 1));
  const S = this.shell.worldPoly(P).map((v) => px(this.shellGroup.localToWorld(v.clone())));
  const n = S.length;
  let Lpx = Infinity;
  for (let i = 0; i < n; i++) Lpx = Math.min(Lpx, Math.hypot(S[i].x - S[(i + 1) % n].x, S[i].y - S[(i + 1) % n].y));
  const touch = lastType === 'touch' || lastType === 'pen';
  // (a fingertip reaches as far as in Earlier Edit: up to 28 px to a corner,
  // 20 px to an edge; a mouse, 16 and 12 px)
  const rv = THREE.MathUtils.clamp(0.26 * Lpx, 8, touch ? 28 : 16), re = THREE.MathUtils.clamp(0.17 * Lpx, 6, touch ? 20 : 12);
  const segDist = (p, a, b) => {
    const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
    const t = l2 < 1e-9 ? 0 : THREE.MathUtils.clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1);
    return Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y);
  };
  const C = S.reduce((a, p) => ({ x: a.x + p.x / n, y: a.y + p.y / n }), { x: 0, y: 0 });
  let inr = Infinity;
  for (let i = 0; i < n; i++) inr = Math.min(inr, segDist(C, S[i], S[(i + 1) % n]));
  if (Math.hypot(m.x - C.x, m.y - C.y) <= 0.45 * inr) return { kind: 'face' };
  let best = null;
  for (let k = 0; k < n; k++) {
    const d = Math.hypot(S[k].x - m.x, S[k].y - m.y);
    if (d <= rv && (!best || d / rv < best.s)) best = { kind: 'vertex', i: k, s: d / rv };
  }
  if (best) return best;
  for (let i = 0; i < n; i++) {
    const d = segDist(m, S[i], S[(i + 1) % n]);
    if (d <= re && (!best || d / re < best.s)) best = { kind: 'edge', i, s: d / re };
  }
  return best || { kind: 'face' };
};

// The press: the face under it, or (just off the model) the nearest visible
// corner or edge of a solid that Edit can reshape.
W.reshapeHit = function (ptr) {
  const hit = ptr.pick ? ptr.pick() : null;
  if (hit && hit.panel) {
    const tgt = this.recessTarget(hit.panel);
    if (tgt.error) return { hit, tgt };
    return { hit, tgt, pick: this.reshapePick(ptr, hit.panel) };
  }
  if (ptr.kind !== 'screen' || !this.modifyPickAt) return null;
  const h = this.modifyPickAt(ptr);
  if (!h) return null;
  const tgt = this.recessTarget(h.panel);
  if (tgt.error) return null;
  const pick = h.grab.kind === 'corner' ? { kind: 'vertex', i: h.grab.verts[0] } : { kind: 'edge', i: h.grab.verts[0] };
  return { hit: { panel: h.panel, point: h.point, distance: h.distance, normal: h.normal }, tgt, pick };
};

// ------------------------------------------------------------ the job

W.reshapeStart = function (P, pick, tgt, ptr) {
  const pcs = tgt.pcs;
  const base = meshFrom(pcs.map((pc) => ({ key: pc.id, verts: pc.verts })));
  const F = base.faces.find((f) => f.key === P.solidId);
  const idxAt = (i) => {
    const v = P.verts[i];
    let best = F.loop[0], bd = Infinity;
    for (const k of F.loop) { const d = base.pts[k].distanceTo(v); if (d < bd) { bd = d; best = k; } }
    return best;
  };
  const job = { pid: P.id, faceKey: P.solidId, kind: pick.kind, pcs, ids: new Set(pcs.map((pc) => pc.id)), base, spare: new Map(), st: this.stateById(), order: this.comp.pieces.slice() };
  job.origin = pcs[0].origin ?? null;
  job.noOf = new Map(tgt.comp.map((p) => [p.solidId, p.no]));
  job.low0 = this.lowestY(tgt.comp);
  job.faceName = `P${P.no}`;
  // the layout of the net now: hinge or cut, by the pair of faces an edge joins
  job.oldType = new Map();
  for (const e of this.shell.edges) {
    if (!e.shared || e.uses.length !== 2 || !e.uses.every((u) => job.ids.has(u.panel.solidId))) continue;
    job.oldType.set(e.uses.map((u) => u.panel.solidId).sort((a, b) => a - b).join('|'), e.type);
  }
  let ids;
  if (pick.kind === 'vertex') ids = [idxAt(pick.i)];
  else if (pick.kind === 'edge') ids = [idxAt(pick.i), idxAt((pick.i + 1) % P.verts.length)];
  else ids = F.loop.slice();
  job.plan = planMove(base, ids);
  job.d = new THREE.Vector3();
  job.res = null;
  // the faces round what is grabbed (for names)
  job.around = base.faces.filter((f) => f.loop.some((k) => ids.includes(k))).map((f) => f.key);
  const ray = this.localRay(ptr);
  if (pick.kind === 'face') {
    job.n = faceNormal(base, F.key);
    job.o = F.loop.map((k) => base.pts[k]).reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(F.loop.length);
    const b = job.n.dot(ray.direction);
    job.axis = Math.abs(b) < 0.94;
    if (!job.axis) {
      const cam = this.app.camera;
      const inv = new THREE.Matrix4().copy(this.shellGroup.matrixWorld).invert();
      const up = cam.up.clone().applyQuaternion(cam.quaternion).transformDirection(inv);
      const vn = ray.direction.clone().negate();
      job.up = up.sub(vn.clone().multiplyScalar(up.dot(vn))).normalize();
      job.view = new THREE.Plane().setFromNormalAndCoplanarPoint(vn, job.o);
    }
  } else {
    job.o = ids.map((k) => base.pts[k]).reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(ids.length);
    job.view = new THREE.Plane().setFromNormalAndCoplanarPoint(ray.direction.clone().negate(), job.o);
  }
  job.s0 = this.reshapeRaw(job, ray);
  return job;
};

// Where the pointer is: along the face's normal (a number), or on the plane
// facing the viewer through the corner or edge (a point).
W.reshapeRaw = function (job, ray) {
  if (job.kind === 'face') {
    if (job.axis) {
      const w0 = job.o.clone().sub(ray.origin);
      const b = job.n.dot(ray.direction), d = job.n.dot(w0), e = ray.direction.dot(w0);
      return (b * e - d) / (1 - b * b);
    }
    const q = ray.intersectPlane(job.view, new THREE.Vector3());
    return q ? q.sub(job.o).dot(job.up) : null;   // seen end-on: up the screen is out
  }
  return ray.intersectPlane(job.view, new THREE.Vector3());
};

W.reshapeTarget = function (job, ptr) {
  const ray = this.localRay(ptr);
  if (!ray || job.s0 == null) return null;
  const s = this.reshapeRaw(job, ray);
  if (s == null) return null;
  return job.kind === 'face' ? job.n.clone().multiplyScalar(s - job.s0) : s.clone().sub(job.s0);
};

// ------------------------------------------------------------ names

W.reshapeName = function (job, key) {
  if (key == null) return 'a face';
  const base = typeof key === 'string' ? Number(key.split(SEP)[0]) : key;
  const no = job.noOf.get(base);
  return no ? `P${no}` : 'a face';
};

W.reshapeWhy = function (job, e) {
  if (!e) return '';
  const F = this.reshapeName(job, e.key), O = this.reshapeName(job, e.other);
  switch (e.code) {
    case 'cross': return F === O ? `${F} would fold through itself` : `${F} would pass through ${O}`;
    case 'thin': return `${F} would come closer than ${mm(MIN_EDGE)} mm to ${O}`;
    case 'short': return `an edge of ${F} would be shorter than ${mm(MIN_EDGE)} mm`;
    case 'flip': return `${F} would turn inside out`;
    case 'volume': return 'the solid would flatten';
    case 'degenerate': return `${F} would shrink to nothing`;
    case 'bent': return `${F} could not be divided into flat panels`;
    case 'concave': return `${F} could not be divided into convex panels`;
    default: return 'the result would not be a closed solid';
  }
};

W.reshapeFeature = function (job) {
  const names = job.around.map((k) => this.reshapeName(job, k));
  if (job.kind === 'vertex') return `the corner of ${listText(names)}`;
  if (job.kind === 'edge') return `the edge between ${listText(names.filter((n) => n !== 'a face').slice(0, 2))}`;
  return job.faceName;
};

// ------------------------------------------------------------ preview

// The solid's pieces as `polys` ({ key, verts }): its faces keep their
// pieces; panels split off a face get pieces of their own for the drag.
W.reshapeApply = function (job, polys) {
  const byKey = new Map(polys.map((p) => [p.key, p]));
  const out = [];
  for (const pc of job.order) {
    if (!job.ids.has(pc.id)) { out.push(pc); continue; }
    const p = byKey.get(pc.id);
    if (!p) continue;
    pc.verts = p.verts.map((v) => v.clone());
    pc.n = pc.verts.length;
    out.push(pc);
  }
  for (const p of polys) {
    if (job.ids.has(p.key)) continue;
    let pc = job.spare.get(p.key);
    if (!pc) {
      pc = { id: this.comp.nextId++, n: 0, verts: [] };
      if (job.origin != null) { pc.origin = job.origin; pc.kind = 'form'; }
      job.spare.set(p.key, pc);
    }
    pc.verts = p.verts.map((v) => v.clone());
    pc.n = pc.verts.length;
    out.push(pc);
  }
  this.comp.pieces = out;
};

W.reshapeAll = function (job) { return new Set([...job.ids, ...[...job.spare.values()].map((pc) => pc.id)]); };

// The face a piece came from (its own id for a face of the solid).
W.reshapeOrigin = function (job) {
  const m = new Map([...job.ids].map((id) => [id, id]));
  for (const [k, pc] of job.spare) m.set(pc.id, Number(String(k).split(SEP)[0]));
  return m;
};

// The old net on the new panels: edges between faces keep their hinge or
// cut; the folds inside a divided face are hinges (its panels stay joined).
W.reshapeOldLayout = function (job, edges) {
  const org = this.reshapeOrigin(job);
  const H = new Set();
  for (const e of edges) {
    const [a, b] = e.uses.map((u) => org.get(u.panel.solidId));
    if (a === b) { H.add(e); continue; }
    const t = job.oldType.get([a, b].sort((x, y) => x - y).join('|'));
    if (t !== 'cut') H.add(e);
  }
  return H;
};

W.reshapeEdges = function (all) {
  return this.shell.edges.filter((e) => e.shared && !e.locked && e.uses.length === 2 && e.uses.every((u) => all.has(u.panel.solidId)));
};

W.reshapeShow = function (job, res) {
  const polys = res.mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => res.mesh.pts[k].clone()) }));
  this.reshapeApply(job, polys);
  this.shell.build(this.comp);
  this.restoreById(job.st);
  const all = this.reshapeAll(job);
  const edges = this.reshapeEdges(all);
  const H = this.reshapeOldLayout(job, edges);
  for (const e of edges) e.type = H.has(e) ? 'hinge' : 'cut';
  this.refreshAll();
};

// Move toward the pointer's offset; stop at the last valid position.
W.reshapeTo = function (job, target) {
  const g = dragTo(job.plan, job.d, target, job.res);
  job.d = g.res.d.clone();
  job.res = g.res;
  job.problem = g.problem;
  job.bad = g.bad;
  job.contact = null;
  job.blockKeys = null;
  if (g.problem) {
    const keys = [g.problem.key, g.problem.other].filter((k) => k != null);
    job.blockKeys = keys;
    if ((g.problem.code === 'cross' || g.problem.code === 'thin') && g.bad) job.contact = contactOf(g.bad.mesh, g.problem.key, g.problem.other);
  }
  this.reshapeShow(job, g.res);
  // faces that would meet: red
  const all = this.reshapeAll(job);
  if (job.blockKeys) {
    const byKey = new Map([...job.ids].map((id) => [id, id]));
    for (const [k, pc] of job.spare) byKey.set(k, pc.id);
    const sids = new Set(job.blockKeys.map((k) => byKey.get(k) ?? byKey.get(Number(String(k).split(SEP)[0]))));
    this.blockPanels = new Set(this.shell.panels.filter((p) => all.has(p.solidId) && sids.has(p.solidId)));
  } else this.blockPanels = null;
  this.refreshStyles();
  this.reshapeOverlay(job);
  this.setTag(this.reshapeText(job), null);
  return g;
};

W.reshapeFoldText = function (job) {
  const folds = job.res ? job.res.folds : [];
  if (!folds.length) return 'no folds';
  const faces = [...new Set(folds.map((f) => this.reshapeName(job, f.key)))];
  const v = folds.filter((f) => !f.mountain).length;
  return `${folds.length} fold${folds.length === 1 ? '' : 's'} (${listText(faces)}${v ? `; ${v} inward` : ''})`;
};

W.reshapeText = function (job) {
  if (job.problem) return `Stopped: ${this.reshapeWhy(job, job.problem)}`;
  const d = job.d;
  const what = job.kind === 'face' ? `${job.faceName} ${d.dot(job.n) >= 0 ? 'out' : 'in'} ${mm(d.length())} mm` : `${job.kind === 'vertex' ? 'Corner' : 'Edge'} moved ${mm(d.length())} mm`;
  return `${what} · ${this.reshapeFoldText(job)}`;
};

// ------------------------------------------------------------ overlay

const UP = new THREE.Vector3(0, 1, 0);
function rodMatrix(a, b, r) {
  const d = b.clone().sub(a);
  const len = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, len > 1e-12 ? d.clone().divideScalar(len) : UP);
  return new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, new THREE.Vector3(r, Math.max(len, 1e-9), r));
}

W.reshapeMaterials = function () {
  if (this.reshapeMat) return this.reshapeMat;
  const keep = (m) => { m.userData.keep = true; return m; };
  this.reshapeMat = {
    line: keep(new THREE.MeshBasicMaterial({ color: ORANGE, depthTest: false, transparent: true, opacity: 0.95 })),
    fill: keep(new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })),
    fold: keep(new THREE.MeshBasicMaterial({ color: GUIDE, transparent: true, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })),
    foldBack: keep(new THREE.MeshBasicMaterial({ color: GUIDE, depthTest: false, transparent: true, opacity: 0.3 })),
    red: keep(new THREE.MeshBasicMaterial({ color: RED, depthTest: false, transparent: true, opacity: 0.95 })),
  };
  return this.reshapeMat;
};

W.reshapeClear = function () {
  const g = this.reshapeGroup;
  if (!g) return;
  for (const c of g.children.slice()) { g.remove(c); c.geometry?.dispose(); if (c.material && !c.material.userData.keep) c.material.dispose(); }
  g.visible = false;
};

// Length (shell units) of one CSS pixel at a point.
W.reshapePixel = function (at) {
  const cam = this.app.camera;
  const el = this.app.renderer.domElement;
  const h = el.clientHeight || el.height || 800;
  this.shellGroup.updateMatrixWorld(true);
  const w = this.shellGroup.localToWorld((at || new THREE.Vector3()).clone());
  const d = cam.isPerspectiveCamera ? cam.position.distanceTo(w) : 1;
  const span = cam.isPerspectiveCamera ? 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / (cam.zoom || 1) : (cam.top - cam.bottom) / (cam.zoom || 1);
  return span / h;
};

// look: { kind, pts (the grabbed corners now), face (outline loops), folds:
// [[a, b, mountain]], contact: [p, q] }
W.reshapeDraw = function (look) {
  if (!this.reshapeGroup) {
    this.reshapeGroup = new THREE.Group();
    this.reshapeGroup.userData.ui = true;
    this.shellGroup.add(this.reshapeGroup);
  }
  this.reshapeClear();
  if (!look) return;
  const g = this.reshapeGroup;
  const M = this.reshapeMaterials();
  const L = this.edgeLen;
  const px = this.reshapePixel(look.pts[0]);
  const rod = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  const ball = new THREE.SphereGeometry(1, 12, 8);
  const inst = (list, radius, mat, order = 13) => {
    if (!list.length) return;
    const m = new THREE.InstancedMesh(rod, mat, list.length);
    list.forEach(([a, b], i) => m.setMatrixAt(i, rodMatrix(a, b, radius)));
    m.renderOrder = order;
    m.frustumCulled = false;
    m.userData.ui = true;
    m.name = mat === M.fold ? 'reshape-folds' : mat === M.foldBack ? 'reshape-folds-behind' : mat === M.red ? 'reshape-contact' : 'reshape-feature';
    g.add(m);
  };
  const dot = (p, rad, mat, name) => {
    const s = new THREE.Mesh(ball, mat);
    s.scale.setScalar(rad);
    s.position.copy(p);
    s.renderOrder = 14;
    s.userData.ui = true;
    s.name = name;
    g.add(s);
  };
  const lines = [];
  if (look.kind === 'vertex') dot(look.pts[0], Math.max(L * 0.05, px * 6), M.line, 'reshape-feature');
  else if (look.kind === 'edge') lines.push([look.pts[0], look.pts[1]]);
  for (const P of look.face || []) {
    for (let i = 0; i < P.length; i++) lines.push([P[i], P[(i + 1) % P.length]]);
    const geo = new THREE.BufferGeometry().setFromPoints(P);
    const idx = [];
    for (let i = 1; i + 1 < P.length; i++) idx.push(0, i, i + 1);
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, M.fill);
    m.renderOrder = 12;
    m.userData.ui = true;
    m.name = 'reshape-fill';
    g.add(m);
  }
  inst(lines, Math.max(L * 0.014, px * 2), M.line);
  // the folds: dashed (mountain folds long dashes, inward folds short)
  const dashes = [];
  for (const [a, b, mountain] of look.folds || []) {
    const len = a.distanceTo(b);
    const dl = mountain ? Math.max(L * 0.05, px * 9) : Math.max(L * 0.02, px * 3.5);
    const gap = Math.max(L * 0.03, px * 5);
    const u = b.clone().sub(a).divideScalar(len || 1);
    for (let s = gap * 0.5; s < len; s += dl + gap) dashes.push([a.clone().addScaledVector(u, s), a.clone().addScaledVector(u, Math.min(len, s + dl))]);
  }
  // (only where they can be seen: no faint copy through the solid)
  inst(dashes, Math.max(L * 0.009, px * 1.7), M.fold, 13);
  if (look.rims && look.rims.length) {
    const rim = [];
    for (const R of look.rims) for (let i = 0; i < R.length; i++) rim.push([R[i], R[(i + 1) % R.length]]);
    inst(rim, Math.max(L * 0.012, px * 2.2), M.red, 15);
  }
  if (look.contact && look.contact.length) {
    if (look.contact.length >= 2) inst([look.contact], Math.max(L * 0.016, px * 2.6), M.red, 15);
    for (const p of look.contact) dot(p, Math.max(L * 0.03, px * 4.5), M.red, 'reshape-contact');
  }
  g.visible = true;
};

W.reshapeOverlay = function (job) {
  if (!job) { this.reshapeDraw(null); return; }
  const mesh = job.res ? job.res.mesh : job.base;
  const look = { kind: job.kind, pts: [...job.plan.ids].map((k) => mesh.pts[k]) };
  if (job.kind === 'face') look.face = mesh.faces.filter((f) => f.key === job.faceKey || String(f.key).startsWith(`${job.faceKey}${SEP}`)).map((f) => f.loop.map((k) => mesh.pts[k]));
  look.folds = job.res ? job.res.folds.map((f) => [mesh.pts[f.a], mesh.pts[f.b], f.mountain]) : [];
  look.contact = job.contact;
  // on a joined form, only when the join stops the drag: the outline of that
  // join in red (the one under the grabbed feature, if it lies on one)
  if (job.joinRims && job.problem && job.problem.code === 'join') {
    look.rims = job.onJoinRims && job.onJoinRims.length ? job.onJoinRims
      : job.problem.rim != null && job.joinRims[job.problem.rim] ? [job.joinRims[job.problem.rim]] : [];
  }
  if (job.showRims) look.rims = job.showRims;
  this.reshapeDraw(look);
};

// ------------------------------------------------------------ the net

// Panel pairs of the solid that overlap when its layout is unfolded flat
// (and a large count for hinges that form a loop).
W.reshapeOverlaps = function (set) {
  const sh = this.shell;
  const saved = sh.panels.map((p) => p.M.clone());
  for (const p of sh.panels) p.M.identity();
  const F = sh.forest();
  sh.applyForest(F, sh.flatAngles(F));
  const rootOf = new Map();
  for (const p of F.order) { const l = F.parent.get(p); rootOf.set(p, l ? rootOf.get(l.parent) : p); }
  const res = sh.overlaps((a, b) => set.has(a) && set.has(b) && rootOf.get(a) === rootOf.get(b));
  sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  const loops = F.loops.filter((e) => e.uses.some((u) => set.has(u.panel))).length;
  return res.pairs.length + loops * 1000;
};

function rng32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// The net of the reshaped solid: its old layout if that still unfolds
// cleanly; else other unfoldings (trees, random trees, then swaps), with a
// longer search before giving up; else as few extra seams as it takes for
// pieces that do not overlap.
W.reshapeNet = function (job, { quick = 700, more = 2300 } = {}) {
  const sh = this.shell;
  const all = this.reshapeAll(job);
  const comp = sh.panels.filter((p) => all.has(p.solidId));
  const set = new Set(comp);
  const edges = this.reshapeEdges(all);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const t0 = now();
  let tries = 0;
  const apply = (H) => { for (const e of edges) e.type = H.has(e) ? 'hinge' : 'cut'; };
  const score = (H) => { apply(H); tries++; return this.reshapeOverlaps(set); };
  const parts = (H) => {
    const uf = new Map(comp.map((p) => [p, p]));
    const find = (p) => { while (uf.get(p) !== p) { uf.set(p, uf.get(uf.get(p))); p = uf.get(p); } return p; };
    let n = comp.length;
    for (const e of H) { const a = find(e.uses[0].panel), b = find(e.uses[1].panel); if (a !== b) { uf.set(a, b); n--; } }
    return n;
  };
  const isTree = (H) => H.size === comp.length - 1 && parts(H) === 1;
  const old = this.reshapeOldLayout(job, edges);
  let best = null;
  const consider = (H) => {
    if (!isTree(H)) return false;
    const sc = score(H);
    if (!best || sc < best.score) best = { score: sc, hinges: new Set(H) };
    return sc === 0;
  };
  const done = (how, extra = {}) => ({ how, tries, ms: Math.round(now() - t0), pieces: 1, ...extra });
  if (consider(old)) { apply(old); return done('kept'); }
  const oldFirst = (a, b) => (old.has(b) ? 1 : 0) - (old.has(a) ? 1 : 0);
  const coplanarFirst = (a, b) => (sh.isCoplanar(b) ? 1 : 0) - (sh.isCoplanar(a) ? 1 : 0);
  for (const [pref, dfs] of [[oldFirst, false], [coplanarFirst, false], [() => 0, false], [oldFirst, true], [coplanarFirst, true]]) {
    if (consider(sh.treeFrom(pref, dfs, [comp]))) { apply(best.hinges); return done('other'); }
  }
  const rng = rng32(11);
  while (now() - t0 < quick * 0.5) if (consider(sh.randomTree(edges, rng))) { apply(best.hinges); return done('other'); }
  if (best && sh.repairNet(best, edges, score, rng, t0 + quick, now)) { apply(best.hinges); return done('other'); }
  // more time: more random trees and swaps
  while (now() - t0 < quick + more * 0.4) if (consider(sh.randomTree(edges, rng))) { apply(best.hinges); return done('other', { longer: true }); }
  if (best && sh.repairNet(best, edges, score, rng, t0 + quick + more, now)) { apply(best.hinges); return done('other', { longer: true }); }
  // extra seams: hinges taken one at a time (the best layout's first), each
  // kept only if nothing overlaps
  const order = [...(best ? best.hinges : old), ...edges.filter((e) => !(best ? best.hinges : old).has(e))];
  const H = new Set();
  const uf = new Map(comp.map((p) => [p, p]));
  const find = (p) => { while (uf.get(p) !== p) { uf.set(p, uf.get(uf.get(p))); p = uf.get(p); } return p; };
  for (const e of order) {
    const a = find(e.uses[0].panel), b = find(e.uses[1].panel);
    if (a === b) continue;
    H.add(e);
    if (score(H) > 0) { H.delete(e); continue; }
    uf.set(a, b);
  }
  apply(H);
  const pieces = parts(H);
  return done('seams', { pieces, seams: pieces - 1 });
};

// ------------------------------------------------------------ commit

W.reshapeCommit = function (job, before) {
  const r = job.res;
  this.blockPanels = null;
  if (!r || job.d.length() < 1e-6) {
    this.restoreSnapshot(before);
    const why = job.problem ? `: ${this.reshapeWhy(job, job.problem)}` : '';
    this.app.toast(`${this.reshapeFeature(job)[0].toUpperCase()}${this.reshapeFeature(job).slice(1)} did not move${why}.`, 5000);
    return null;
  }
  let polys = r.mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => r.mesh.pts[k].clone()) }));
  // a solid that rested on the table rests there again
  if (job.low0 < this.edgeLen * 1e-3) {
    let low = Infinity;
    for (const p of polys) for (const v of p.verts) low = Math.min(low, v.y);
    const dy = job.low0 - low;
    if (Math.abs(dy) > 1e-9) for (const p of polys) for (const v of p.verts) v.y += dy;
  }
  const keys = new Set(polys.map((p) => p.key));
  const gone = [...job.ids].filter((id) => !keys.has(id));
  let net = null;
  const all0 = () => this.reshapeAll(job);
  this.rebuildKeep(() => {
    this.reshapeApply(job, polys);
    for (const id of gone) this.comp.removePiece(id);
    for (const [k, pc] of [...job.spare]) if (!keys.has(k)) { this.comp.removePiece(pc.id); job.spare.delete(k); }
    if (job.origin != null) for (const pc of this.comp.pieces) if (pc.origin === job.origin) pc.kind = 'form';
  }, { skip: (e) => e.uses.some((u) => all0().has(u.panel.solidId)), after: () => { net = this.reshapeNet(job); } });
  this.pushHistory(before);
  const all = this.reshapeAll(job);
  const nPanels = this.shell.panels.filter((p) => all.has(p.solidId)).length;
  const folds = r.folds;
  const feat = this.reshapeFeature(job);
  const moved = job.kind === 'face' ? `${job.faceName} ${job.d.dot(job.n) >= 0 ? 'pulled out' : 'pushed in'} ${mm(job.d.length())} mm along its normal` : `${feat[0].toUpperCase()}${feat.slice(1)} moved ${mm(job.d.length())} mm`;
  let foldMsg;
  if (!folds.length) foldMsg = 'every face stayed flat, so there are no new folds';
  else {
    const byFace = new Map();
    for (const f of folds) byFace.set(f.key, (byFace.get(f.key) || 0) + 1);
    const names = [...byFace.keys()].map((k) => this.reshapeName(job, k));
    const inward = folds.filter((f) => !f.mountain).length;
    foldMsg = `${listText(names)} ${names.length === 1 ? 'was' : 'were'} twisted out of flat, so ${names.length === 1 ? 'it folds' : 'each folds'} along a diagonal into flat panels (${folds.length} new fold${folds.length === 1 ? '' : 's'}${inward ? `, ${inward} folding inward` : ', all folding outward'})`;
  }
  const stop = job.problem ? ` It stopped at the last valid position: ${this.reshapeWhy(job, job.problem)}.` : '';
  let netMsg;
  switch (net && net.how) {
    case 'kept': netMsg = `The net keeps its layout${folds.length ? ', with the new panels joined along their folds' : ''}; it unfolds without overlaps.`; break;
    case 'other': netMsg = `In the old layout panels would overlap once unfolded, so another unfolding was found${net.longer ? ' (after a longer search)' : ''}: ${net.tries} tr${net.tries === 1 ? 'y' : 'ies'}, ${net.ms} ms.`; break;
    case 'seams': netMsg = `No one-piece net was found without overlaps (${net.tries} tries, ${net.ms} ms), so ${net.seams} extra seam${net.seams === 1 ? ' was' : 's were'} opened: the net comes in ${net.pieces} pieces, none overlapping.`; break;
    default: netMsg = 'The net was worked out again.';
  }
  this.app.toast(`${moved}: ${foldMsg}.${stop} ${netMsg} ${nPanels} panels. Undo puts the solid and its net back.`, 8000);
  this.reshapeLast = { kind: job.kind, d: job.d.clone(), folds: folds.length, net, problem: job.problem || null, panels: nPanels };
  return net;
};

// What a press without a drag says.
W.reshapeHint = function (job) {
  const feat = this.reshapeFeature(job);
  const cap = `${feat[0].toUpperCase()}${feat.slice(1)}`;
  if (job.onJoin) {
    // the join it lies on, in red, until the next press
    job.showRims = job.onJoinRims;
    this.reshapeOverlay(job);
    this.reshapeNote(`${cap} is on the join (red), which stays put: drag something away from it, or split with Cut & Join.`);
    return;
  }
  if (job.kind === 'face') this.app.toast(`${cap}: drag it to push it in or pull it out along its normal. Faces round it that twist out of flat fold along a diagonal (dashed blue while you drag).`, 6000);
  else this.app.toast(`${cap}: drag ${job.kind === 'vertex' ? 'it' : 'it (both ends move together)'} in the plane facing you. Faces that twist out of flat fold along a diagonal (dashed blue); it stops where faces would meet.`, 6000);
};

// ------------------------------------------------------------ the net preview

// While a drag is on, the net preview stays as it was (the folds show on the
// solid); on release it is worked out again, in the same place.
const refresh0 = W.previewRefresh;
W.previewRefresh = function (...args) {
  if (this.reshapeJob && this.reshapeJob.res && this.tools && this.tools.active && this.tools.active.size) return { items: this.pvItems || [], notes: [], report: this.pvReport || [], changed: false, live: true };
  return refresh0.apply(this, args);
};

// The solid's net in the preview: its key and box (shell frame).
W.reshapeNetBox = function () {
  if (!this.pvItems || !this.pvItems.length || !this.pvGroupKey) return null;
  const it = this.pvItems.find((x) => x.kind === '2d');
  if (!it) return null;
  const key = this.pvGroupKey(it);
  const box = new THREE.Box3();
  for (const x of this.pvItems) if (this.pvGroupKey(x) === key) for (const poly of x.polys) for (const v of poly) box.expandByPoint(v);
  return box.isEmpty() ? null : { key, box };
};

// Move the net so its middle is at c (as a drag of the preview does).
W.reshapeNetTo = function (c) {
  const nb = this.reshapeNetBox();
  if (!nb || !c) return false;
  const m = nb.box.getCenter(new THREE.Vector3());
  const dx = c.x - m.x, dz = c.z - m.z;
  if (Math.hypot(dx, dz) < 1e-5) return false;
  const mb = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
  const ax = mb.max.x + this.edgeLen * 0.5, az = mb.min.z;
  const now = new THREE.Vector3(nb.box.min.x - ax, 0, nb.box.min.z - az);
  if (!this.pvPrevOffs) this.pvPrevOffs = new Map();
  this.pvPrevOffs.set(nb.key, now.clone());
  this.pvOffsetFor(nb.key).set(now.x + dx, 0, now.z + dz);
  this.pvSig = '';
  this.previewRefresh();
  return true;
};

W.reshapeNetCentre = function () {
  const nb = this.reshapeNetBox();
  return nb ? nb.box.getCenter(new THREE.Vector3()) : null;
};

// ------------------------------------------------------------ pointer

T.beginReshape = function (ptr, h) {
  const ws = this.ws;
  const { hit, tgt, pick } = h;
  const P = hit.panel;
  const job = ws.reshapeStart(P, pick, tgt, ptr);
  job.netC0 = ws.previewIsOn && ws.previewIsOn() ? ws.reshapeNetCentre() : null;
  ws.reshapeJob = job;
  ws.reshapeHoverKey = '';
  ws.reshapeOverlay(job);
  ws.setTag(`${ws.reshapeFeature(job)[0].toUpperCase()}${ws.reshapeFeature(job).slice(1)} · drag to move it`, null);
  const before = ws.snapshot();
  const vn = ptr.ray.direction.clone().negate();
  const moved = this.dragDetector(ptr, { normal: vn, point: ptr.ray.origin.clone().addScaledVector(ptr.ray.direction, hit.distance), distance: hit.distance });
  const slop = ws.pressSlop(ptr);
  let started = false;
  const finish = () => { ws.hideTag(); ws.reshapeOverlay(null); ws.reshapeJob = null; ws.blockPanels = null; };
  return {
    move: (p) => {
      if (!started && !(slop(p) && moved(p))) return;
      if (!started) { started = true; ws.stopAnim?.(); ws.app.clearToast?.(); }
      const d = ws.reshapeTarget(job, p);
      if (!d) return;
      ws.reshapeTo(job, d);
    },
    end: () => {
      if (!started) {
        ws.hideTag();
        // a tap on an edge between two faces still switches it between hinge and cut
        if (job.kind === 'edge') {
          const e = P.edges[pick.i];
          if (e && e.uses.length === 2) { ws.reshapeOverlay(null); ws.reshapeJob = null; ws.toggleEdge(e); return; }
        }
        ws.reshapeHint(job);   // the highlight stays until the next press
        ws.reshapeJob = null;
        return;
      }
      finish();
      ws.reshapeCommit(job, before);
      if (ws.previewIsOn && ws.previewIsOn()) { ws.pvSig = ''; ws.previewRefresh(); ws.reshapeNetTo(job.netC0); }
      ws.refreshStyles();
      ws.app.notify?.();
    },
    cancel: () => { const s = started; finish(); if (s) ws.restoreSnapshot(before); else ws.refreshStyles(); },
  };
};

// Earlier Edit: the same allowance before a corner or an edge moves (a
// wobbly tap on an edge switches hinge and cut instead of moving it 1 mm).
const beginModify0 = T.beginModify;
T.beginModify = function (ptr, hit, picked = null) {
  const g = beginModify0.call(this, ptr, hit, picked);
  if (!g || !ptr || ptr.kind !== 'screen' || typeof g.move !== 'function') return g;
  const slop = this.ws.pressSlop(ptr);
  let past = false;
  const move0 = g.move;
  g.move = (p) => { if (!past && !(past = slop(p))) return undefined; return move0(p); };
  return g;
};

// Which Edit took the last press, and why Edit with folds let it go:
// ws.lastPress = { style, by: 'folds' | 'earlier' | 'none', grab, why }.
// When Edit with folds is chosen and Earlier Edit takes the press (or an
// error stops it), Info says so and why.
W.reshapeWhyNot = function (msg) {
  return String(msg || '').replace(/^Recess works on/, 'Edit with folds works on').replace(/Recess/g, 'Edit with folds');
};
W.reshapeFellBack = function (why, took) {
  const t = took
    ? `Edit with folds passed this press to Earlier Edit: ${why}`
    : `Edit with folds did not take this press: ${why}`;
  this.reshapeNote(t);
};
// An Info line that also marks the Info button.
W.reshapeNote = function (t) {
  const ui = this.app.ui2;
  if (ui && typeof document !== 'undefined' && document.body.classList.contains('ws')) { this.app.statusText = t; ui.noteAction(t, { attention: true }); }
  else this.app.toast(t, 6000);
};

const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  const folds = ws.editStyleApplies?.() && ws.editStyle !== 'earlier' && ptr.kind === 'screen';
  const record = (by, why = null, grab = null) => { ws.lastPress = { style: ws.editStyle || 'folds', by, grab, why, at: Date.now() }; };
  // Earlier Edit (or another tool): the original handlers, untouched.
  if (!folds && !ws.reshapeOn()) {
    const r = down0.call(this, ptr, override);
    if (ws.editStyleApplies?.() && ptr.kind === 'screen') record(r ? 'earlier' : 'none');
    return r;
  }
  let why = null;
  if (this.active.has(ptr.id)) why = 'the last press with this finger or button had not ended';
  else if (!ptr.ray) why = 'the press has no direction into the scene';
  let h = null;
  if (!why) {
    if (ws.anim) ws.stopAnim();
    try { h = ws.reshapeHit(ptr); } catch (err) { console.error(err); why = `an error while reading the press (${err && err.message ? err.message : err})`; }
    if (!why && h && h.tgt && h.tgt.error) why = ws.reshapeWhyNot(h.tgt.error);
  }
  // Earlier Edit takes the press: say why in Info once the press ends (so
  // it is Info's latest line, after Earlier Edit's own message).
  const fallBack = (w) => {
    const r = down0.call(this, ptr, override);
    record(r ? 'earlier' : 'none', w);
    const job = r ? this.active.get(ptr.id) : null;
    if (!w) return r;
    if (!job) { ws.reshapeFellBack(w, !!r); return r; }
    for (const k of ['end', 'cancel']) {
      const f = job[k];
      if (typeof f !== 'function') continue;
      job[k] = function (...a) { try { return f.apply(this, a); } finally { ws.reshapeFellBack(w, true); } };
    }
    return r;
  };
  if (why || !h || !h.pick) {
    ws.reshapeOverlay(null);
    // (a press beside every solid just turns the view, as before: no note)
    return fallBack(why);
  }
  let g = null;
  try { g = this.beginReshape(ptr, h); } catch (err) {
    console.error(err);
    ws.reshapeOverlay(null); ws.reshapeJob = null; ws.hideTag?.();
    return fallBack(`an error while starting the drag (${err && err.message ? err.message : err})`);
  }
  if (!g) { record('none', 'the drag could not start'); ws.reshapeFellBack('the drag could not start', false); return false; }
  record('folds', null, h.pick.kind);
  // an error during the drag stops it, puts the solid back and says why
  const guard = (f, name) => (...a) => {
    try { return f(...a); } catch (err) {
      console.error(err);
      try { g.cancel(); } catch { /* ignore */ }
      this.active.delete(ptr.id);
      ws.reshapeNote(`Edit with folds stopped (${name}): ${err && err.message ? err.message : err}. The solid is back as it was.`);
      return undefined;
    }
  };
  this.active.set(ptr.id, { ...g, move: guard(g.move, 'while dragging'), end: guard(g.end, 'on release') });
  return true;
};

// Hover (mouse): the corner, edge or face a press would grab, in orange.
const setHover0 = W.setHover;
W.setHover = function (hit, ptr) {
  try { return reshapeHover.call(this, hit, ptr); } catch (err) {
    console.error(err);
    if (this.reshapeGroup) this.reshapeOverlay(null);
    return setHover0.call(this, hit, ptr);
  }
};
const reshapeHover = function (hit, ptr) {
  if (!this.reshapeOn() || (this.reshapeJob && this.reshapeJob.res)) return setHover0.call(this, hit, ptr);
  const panel = hit && hit.panel ? hit.panel : null;
  const ok = panel && ptr && ptr.ray && ptr.kind === 'screen' && !this.recessTarget(panel).error;
  if (!ok) {
    if (this.reshapeHoverKey) { this.reshapeHoverKey = ''; if (!this.reshapeJob) this.reshapeOverlay(null); }
    return setHover0.call(this, hit, ptr);
  }
  if (panel !== this.hoverPanel) { this.hoverPanel = panel; this.refreshMaterials?.(); }
  if (this.modHover || this.modHoverKey) { this.modHover = null; this.modHoverKey = ''; this.showModDot?.(null); this.refreshStyles(); }
  const pick = this.reshapePick(ptr, panel);
  const key = `${panel.id}/${pick.kind}/${pick.i ?? ''}`;
  if (key === this.reshapeHoverKey && this.reshapeGroup?.visible) return;
  this.reshapeHoverKey = key;
  this.reshapeJob = null;
  const w = this.shell.worldPoly(panel);
  const n = w.length;
  if (pick.kind === 'face') this.reshapeDraw({ kind: 'face', pts: [w[0]], face: [w] });
  else if (pick.kind === 'edge') this.reshapeDraw({ kind: 'edge', pts: [w[pick.i], w[(pick.i + 1) % n]] });
  else this.reshapeDraw({ kind: 'vertex', pts: [w[pick.i]] });
};

W.editStyleApplies = function () { return this.state.tool === 'modify2d' && !this.placing; };
W.setEditStyle = function (style) {
  const s = style === 'earlier' ? 'earlier' : 'folds';
  if (s === this.editStyle) return;
  if (this.tools && this.tools.active && this.tools.active.size) return;   // not mid-drag
  this.editStyle = s;
  // clear the marks of the style left behind
  if (this.reshapeGroup) this.reshapeOverlay(null);
  this.reshapeJob = null;
  this.reshapeHoverKey = '';
  this.blockPanels = null;
  if (this.modHover || this.modHoverKey) { this.modHover = null; this.modHoverKey = ''; this.showModDot?.(null); }
  this.hoverPanel = null;
  this.edgeMobilityKey = '';   // the original Edit's marks come back (or go)
  this.refreshMaterials?.();
  this.refreshStyles();
  this.app.toast(s === 'earlier'
    ? 'Earlier Edit: the original Edit. Tap an edge to switch hinge and cut; drag a corner to change its angle or an edge to make a face deeper or narrower.'
    : 'Edit with folds: grab a corner, an edge or a face of a closed solid; a face bent out of plane shows its diagonal fold.', 5000);
  this.app.notify?.();
};

const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (this.reshapeGroup) this.reshapeOverlay(null);
  this.reshapeJob = null;
  this.reshapeHoverKey = '';
  this.blockPanels = null;
  return setModeTool0.call(this, key);
};

// Undo and Redo in Edit keep the net preview on (elsewhere they turn it
// off), so the solid and its net can be seen coming back together.
for (const name of ['undo', 'redo']) {
  const f0 = W[name];
  W[name] = function (...args) {
    if (!this.reshapeOn() || !this.previewIsOn || !this.previewIsOn()) return f0.apply(this, args);
    const c0 = this.reshapeNetCentre();
    this.previewOff = () => false;
    try { return f0.apply(this, args); } finally {
      delete this.previewOff;
      // (laid out afresh, where the net was: a net that comes back comes back as it was)
      this.pvPrev = null;
      this.pvSig = '';
      this.previewRefresh();
      this.reshapeNetTo(c0);
    }
  };
}

const restoreSnapshot0 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  if (this.reshapeGroup) this.reshapeOverlay(null);
  return restoreSnapshot0.call(this, snap);
};

// The old Edit marks the edges it cannot move; here every corner, edge and
// face of such a solid can be grabbed, so those marks are not shown on it.
const mobility0 = W.edgeMobilityFor;
W.edgeMobilityFor = function (comp) {
  if (this.reshapeOn() && comp.length && !this.recessTarget(comp[0]).error) return null;
  return mobility0.call(this, comp);
};

// ------------------------------------------------------------ sample

// On a narrow upright screen the net goes behind the solid (above it on the
// screen), so both fit larger than side by side.
W.reshapePlaceNet = function () {
  const el = this.app.renderer.domElement;
  const w = el.clientWidth || 0, hgt = el.clientHeight || 0;
  if (!(w && w < 700 && hgt > w) || !this.pvItems || !this.pvItems.length || !this.pvGroupKey) return false;
  const it = this.pvItems.find((x) => x.kind === '2d');
  if (!it) return false;
  const key = this.pvGroupKey(it);
  const box = new THREE.Box3();
  for (const x of this.pvItems) if (this.pvGroupKey(x) === key) for (const poly of x.polys) for (const v of poly) box.expandByPoint(v);
  const mb = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
  if (box.isEmpty() || mb.isEmpty()) return false;
  const size = box.getSize(new THREE.Vector3());
  const L = this.edgeLen;
  const minX = (mb.min.x + mb.max.x) / 2 - size.x / 2, minZ = mb.min.z - L * 0.6 - size.z;
  // as a drag of the preview does: its offset as drawn now, then where it goes
  const ax = mb.max.x + L * 0.5, az = mb.min.z;
  const now = new THREE.Vector3(box.min.x - ax, 0, box.min.z - az);
  if (!this.pvPrevOffs) this.pvPrevOffs = new Map();
  this.pvPrevOffs.set(key, now.clone());
  this.pvOffsetFor(key).set(minX - ax, 0, minZ - az);
  this.pvSig = '';
  this.previewRefresh();
  return true;
};


// One closed cube, Edit on and the net beside it.
W.reshapeSample = function ({ startup = false } = {}) {
  const before = this.snapshot();
  const E = 0.12;
  this.rebuildKeep(() => {
    this.addSolidPieces('cube', this.solidFacesFor('cube', E, new THREE.Vector3(0, E / 2, 0), new THREE.Quaternion()));
  }, { defaultNet: true });
  if (startup) { this.history = []; this.future = []; } else this.pushHistory(before);
  if (this.state.mtool !== 'modify') this.setModeTool('modify');
  if (!this.previewIsOn()) this.togglePreview();
  this.reshapePlaceNet();
  const frame = (dur) => {
    const box = this.sceneWorldBox?.();
    if (box && this.app.fitBox && !this.app.renderer?.xr?.isPresenting) this.app.fitBox(box, { dur, rails: true });
    else this.fitScene?.({ dur });
  };
  frame(startup ? 0 : 0.45);
  if (startup && typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(() => requestAnimationFrame(() => { this.app.layoutTable?.(); if (this.reshapePlaceNet()) this.app.layoutTable?.(); frame(0); }));
  this.app.toast('Edit experiment: a cube, with its net beside it. Drag a corner, an edge or the middle of a face. What a press grabs is outlined in orange; faces that twist out of flat fold along dashed blue diagonals. Release to keep it and get a new net; Undo puts it back.', 9000);
  this.app.notify?.();
};
