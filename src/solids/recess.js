import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { meshFrom, meshPolys, planFace, faceEvent, faceDrag, planCut, cutDrag, closedProblem, volumeOf, MIN_EDGE } from './recesscore.js';
import { truncatedCube, bevelledCube, pocketBox, objText } from './recessdemo.js';
import { objPolys } from './import3d.js';

// Recess (right toolbar, between Edit and Fold): push and pull the features
// of a closed solid by dragging them on the model.
//
// A face moves in or out along its own normal; its corners run along their
// guides (the edges leaving them) and the faces beside it extend or trim in
// their own planes, so it keeps its size, grows, or shrinks, and a face that
// shrinks to a corner or an edge snaps there and goes. A pocket floor
// pulled up to the rim lies flush and becomes one face with the rim; pulled
// on, it rises with the outline it had when the drag began. An edge or a
// corner pushed in is bevelled or sliced off, with equal setbacks.
//
// While dragging, the feature is outlined in orange, its guides are dashed
// and the model shows the result. It stops at the last valid position; the
// reason, and what changed, go to Info. Release is one Undo step, and the
// solid gets a fresh net from its new faces.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const ORANGE = '#f28c28';
const GUIDE = '#1f5fd6';   // dashed guides: blue reads on paper and on the mat
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };
const mm = (x) => Math.round(Math.abs(x) * 1000);

// ------------------------------------------------------------ eligibility

// What Recess can work on: the closed solid the panel belongs to, at rest
// (not held folded from a net), with no faces hidden inside it (joined
// solids).
W.recessTarget = function (P) {
  if (!P || !this.isPiecePanel(P)) return { error: 'Recess works on the faces of a solid placed or built here.' };
  const comp = this.componentOf(P);
  if (!comp.every((p) => this.isPiecePanel(p))) return { error: 'Recess works on the faces of a solid placed or built here.' };
  if (!this.restClosed(comp)) return { error: 'Recess works on a closed solid; this object is open (a net or a form with a gap). Fold it closed first.' };
  if (!comp.every((p) => isIdentity(p.M))) return { error: 'Recess works on a solid at rest; this one is held folded from its net.' };
  const pcs = this.objectPieces(comp);
  if (pcs.length !== comp.length) return { error: 'Recess works on one solid at a time; these solids are joined (faces inside them are hidden). Cut & Join takes them apart.' };
  return { comp, pcs };
};

W.recessEligible = function () {
  const sh = this.shell;
  if (!sh || !sh.panels.length) return false;
  const inner = new Set();
  for (const it of sh.internal || []) for (const k of [it.a, it.b]) inner.add(Number(String(k).split(':')[0]));
  return sh.pieces().some((c) => c.every((p) => this.isPiecePanel(p) && isIdentity(p.M)) && this.restClosed(c) && !c.some((p) => inner.has(p.solidId)));
};

// ------------------------------------------------------------ picking

// What a press on face P grabs: a corner or an edge of it when the press is
// near one on the screen, otherwise the face.
W.recessPick = function (ptr, hit) {
  const P = hit.panel;
  const cam = this.app.camera, el = this.app.renderer.domElement;
  const rect = el.getBoundingClientRect();
  const px = (w) => { const v = w.clone().project(cam); return { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height }; };
  const m = px(ptr.ray.origin.clone().addScaledVector(ptr.ray.direction, 1));
  const W3 = this.shell.worldPoly(P).map((v) => this.shellGroup.localToWorld(v.clone()));
  const S = W3.map(px);
  const n = S.length;
  let Lpx = Infinity;
  for (let i = 0; i < n; i++) Lpx = Math.min(Lpx, Math.hypot(S[i].x - S[(i + 1) % n].x, S[i].y - S[(i + 1) % n].y));
  // (a fingertip reaches further: up to 24 px to a corner, 18 px to an edge)
  const touch = !!this.pressIsTouch?.();
  const rv = THREE.MathUtils.clamp(0.22 * Lpx, 7, touch ? 24 : 16), re = THREE.MathUtils.clamp(0.14 * Lpx, 5, touch ? 18 : 11);
  // the middle of the face always grabs the face, however small it is on screen
  const C = S.reduce((a, p) => ({ x: a.x + p.x / n, y: a.y + p.y / n }), { x: 0, y: 0 });
  const segDist = (p, a, b) => {
    const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
    const t = l2 < 1e-9 ? 0 : THREE.MathUtils.clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1);
    return Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y);
  };
  let inr = Infinity;
  for (let i = 0; i < n; i++) inr = Math.min(inr, segDist(C, S[i], S[(i + 1) % n]));
  if (Math.hypot(m.x - C.x, m.y - C.y) <= 0.5 * inr) return { kind: 'face' };
  let best = null;
  for (let k = 0; k < n; k++) {
    const d = Math.hypot(S[k].x - m.x, S[k].y - m.y);
    if (d <= rv && (!best || d / rv < best.s)) best = { kind: 'vertex', i: k, s: d / rv };
  }
  if (best) return best;
  for (let i = 0; i < n; i++) {
    const a = S[i], b = S[(i + 1) % n];
    const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
    if (l2 < 1e-9) continue;
    const t = THREE.MathUtils.clamp(((m.x - a.x) * abx + (m.y - a.y) * aby) / l2, 0, 1);
    const d = Math.hypot(a.x + abx * t - m.x, a.y + aby * t - m.y);
    if (d <= re && (!best || d / re < best.s)) best = { kind: 'edge', i, s: d / re };
  }
  return best || { kind: 'face' };
};

// ------------------------------------------------------------ the job

// Everything a drag needs, taken when it starts: the solid as a mesh, what
// is grabbed and its guides, the axis the drag runs along.
W.recessStart = function (P, pick, tgt, ptr, hit) {
  const pcs = tgt.pcs;
  const mesh = meshFrom(pcs.map((pc) => ({ key: pc.id, verts: pc.verts })));
  const job = { pid: P.id, kind: pick.kind, pcs, ids: new Set(pcs.map((pc) => pc.id)), mesh, cache: {}, spare: new Map(), st: this.stateById(), order: this.comp.pieces.slice() };
  job.origin = pcs[0].origin ?? null;
  job.noOf = new Map(tgt.comp.map((p) => [p.solidId, p.no]));
  job.low0 = this.lowestY(tgt.comp);
  const cp = closedProblem(mesh);
  if (cp) { job.error = 'its faces do not meet exactly edge to edge all round (a gap, or a corner in the middle of an edge)'; return job; }
  if (!(volumeOf(mesh) > 0)) { job.error = 'its faces face inward'; return job; }
  const fi = mesh.faces.findIndex((f) => f.key === P.solidId);
  const F = mesh.faces[fi];
  job.fi = fi;
  job.faceName = `P${P.no}`;
  const idxAt = (i) => {
    const v = P.verts[i];
    let best = F.loop[0], bd = Infinity;
    for (const k of F.loop) { const d = mesh.pts[k].distanceTo(v); if (d < bd) { bd = d; best = k; } }
    return best;
  };
  const size = new THREE.Box3().setFromPoints(F.loop.map((k) => mesh.pts[k])).getSize(new THREE.Vector3()).length();
  job.ext = Math.max(this.edgeLen * 0.5, size * 0.6);
  if (pick.kind === 'face') {
    const plan = planFace(mesh, fi);
    if (plan.error) { job.error = this.recessWhy(job, plan.error); return job; }
    job.plan = plan;
    job.dir = plan.n.clone();
    job.o = hit ? this.toLocal(hit.point) : F.loop.map((k) => mesh.pts[k]).reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(F.loop.length);
    job.guides = plan.corners.map((c) => [mesh.pts[c.w].clone(), c.p0.clone(), c.d.clone().normalize()]);
    job.evOut = faceEvent(plan, 1);
    job.evIn = faceEvent(plan, -1);
  } else {
    const feat = pick.kind === 'edge' ? { kind: 'edge', a: idxAt(pick.i), b: idxAt((pick.i + 1) % P.verts.length) } : { kind: 'vertex', v: idxAt(pick.i) };
    job.feat = feat;
    const plan = planCut(mesh, feat);
    if (plan.error) { job.error = this.recessWhy(job, plan.error); return job; }
    job.plan = plan;
    job.dir = plan.m.clone().negate();
    job.o = plan.f.clone();
    if (feat.kind === 'edge') {
      const pa = mesh.pts[feat.a], pb = mesh.pts[feat.b];
      job.o = pa.clone().lerp(pb, 0.5);
      job.edgeName = this.recessEdgeName(job, plan.keys);
    }
    // the corners of the cut run along the edges leaving the feature
    const ends = [...plan.removed];
    const nb = new Set();
    for (const f of mesh.faces) {
      const L = f.loop;
      L.forEach((k, j) => {
        if (!plan.removed.has(k)) return;
        for (const w of [L[(j + 1) % L.length], L[(j + L.length - 1) % L.length]]) if (!plan.removed.has(w)) nb.add(`${k}>${w}`);
      });
    }
    job.guides = [...nb].map((s) => { const [k, w] = s.split('>').map(Number); return [mesh.pts[w].clone(), mesh.pts[k].clone(), null]; });
    job.ends = ends.map((k) => mesh.pts[k].clone());
  }
  // The drag runs along the axis through the grab point (closest point to
  // the pointer's ray); seen end-on, moving up the screen is outward.
  const ray = ptr ? this.localRay(ptr) : null;
  if (ray) {
    const b = job.dir.dot(ray.direction);
    job.axis = Math.abs(b) < 0.94;
    if (!job.axis) {
      const cam = this.app.camera;
      const inv = new THREE.Matrix4().copy(this.shellGroup.matrixWorld).invert();
      const up = cam.up.clone().applyQuaternion(cam.quaternion).transformDirection(inv);
      const vn = ray.direction.clone().negate();
      job.up = up.sub(vn.clone().multiplyScalar(up.dot(vn))).normalize();
      job.view = new THREE.Plane().setFromNormalAndCoplanarPoint(vn, job.o);
    }
    job.s0 = this.recessRaw(job, ray);
  }
  return job;
};

// Where the pointer is along the drag (local units), before the start offset.
W.recessRaw = function (job, ray) {
  if (job.axis) {
    const w0 = job.o.clone().sub(ray.origin);
    const b = job.dir.dot(ray.direction), d = job.dir.dot(w0), e = ray.direction.dot(w0);
    return (b * e - d) / (1 - b * b);
  }
  const q = ray.intersectPlane(job.view, new THREE.Vector3());
  if (!q) return null;
  // screen up is outward: for a face that is +t, for a cut (inward) -t
  const u = q.sub(job.o).dot(job.up);
  return job.kind === 'face' ? u : -u;
};

W.recessParam = function (job, ptr) {
  const ray = this.localRay(ptr);
  if (!ray || job.s0 == null) return null;
  const s = this.recessRaw(job, ray);
  return s == null ? null : s - job.s0;
};

// -------------------------------------------------------- names, reasons

W.recessFace = function (job, key) {
  if (key == null) return 'a face';
  if (typeof key === 'string') return 'the new face';
  const no = job.noOf.get(key);
  return no ? `P${no}` : 'a face';
};

W.recessEdgeName = function (job, keys) {
  return `the edge between ${keys.map((k) => this.recessFace(job, k)).join(' and ')}`;
};

W.recessWhy = function (job, e) {
  if (!e) return '';
  const F = this.recessFace(job, e.key), O = this.recessFace(job, e.other);
  const what = job.kind === 'vertex' ? 'corner' : 'edge';
  switch (e.code) {
    case 'open': return 'its faces do not close up around it';
    case 'straight': return `one corner of ${F} is straight (two of its edges run on in one line), so it has no edge of its own to slide along`;
    case 'flatsides': return `the two faces beside one of its corners lie flat together, so that corner has no edge to slide along`;
    case 'flatneighbour': return `${F} lies flat with ${O}: they are one flat surface, with no edge between them to slide along (choosing a whole rim comes later)`;
    case 'ambiguous': return job.kind === 'face' ? `one of its corners has ${e.count} edges leaving it, so which way that corner should slide is ambiguous` : `this corner has ${e.count} edges and they do not lie at equal setbacks in one plane, so the cut is ambiguous`;
    case 'parallel': return 'the line one of its corners would slide along runs in its own plane, so it cannot move off it';
    case 'bent': return `${F} is not quite flat`;
    case 'partial': return `only some of its edges would shrink to nothing (it would lose corners but stay), which would need the faces beside it to change`;
    case 'pastguide': return 'its corners would run past the ends of the edges they slide along';
    case 'collapse': return 'it would shrink to nothing';
    case 'walls': return 'past there the faces around it would have to change shape (they are not plain four-sided walls up to a rim)';
    case 'flattens': return `${F} would flatten to a line`;
    case 'degenerate': return `${F} would shrink to nothing`;
    case 'pinched': case 'nonmanifold': return 'the surface would pinch together at a corner';
    case 'concave': return `${F} would no longer be convex`;
    case 'short': return `an edge of ${F} would be shorter than ${mm(MIN_EDGE)} mm`;
    case 'flip': return `${F} would turn inside out`;
    case 'volume': return 'the solid would flatten (the face would meet the face opposite)';
    case 'cross': return `${F} would pass through ${O}`;
    case 'thin': return `${F} would come closer than ${mm(MIN_EDGE)} mm to ${O}`;
    case 'reach': return `the cut would reach another corner of the solid`;
    case 'shallow': return `a cut needs edges of at least ${mm(MIN_EDGE)} mm: drag further in`;
    case 'whole': return 'the cut would take off a whole face';
    case 'valley': return `this ${what} points inward (a valley): only ${what}s that point outward can be cut`;
    case 'flatedge': return 'the faces either side of this edge lie flat together';
    case 'flatcorner': return 'the edges at this corner lie in one plane';
    default: return 'the result would not be a valid solid';
  }
};

// ------------------------------------------------------------ preview

// Put the proposed faces into the composition: existing pieces keep their
// ids (and places in the list); new faces get pieces of their own (one per
// new face for the whole drag).
W.recessApply = function (job, polys) {
  const byKey = new Map(polys.map((p) => [p.key, p]));
  const out = [];
  // from the pieces as they were when the drag began, so a face that one
  // step merged away (flush with the rim) comes back when the next needs it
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

W.recessShowMesh = function (job, mesh) {
  this.recessApply(job, meshPolys(mesh));
  this.shell.build(this.comp);
  this.restoreById(job.st);
  this.refreshAll();
};

// Work out the result for drag offset t (outward for a face, inward depth
// for a cut), show it, and keep it as the job's current result.
W.recessTo = function (job, t) {
  let out;
  if (job.kind === 'face') {
    const r = faceDrag(job.mesh, job.plan, t, job.cache);
    out = { mesh: r.res.mesh, kind: r.res.kind, t: r.res.t, reason: r.reason, merged: r.res.merged, mergedKeys: r.res.mergedKeys };
  } else {
    const r = cutDrag(job.mesh, job.plan, t, 'cap', job.cache);
    out = r.res ? { mesh: r.res.mesh, kind: 'cut', t: r.res.depth, reason: r.reason, meet: !!r.res.meet } : { mesh: job.mesh, kind: 'none', t: 0, reason: t > 0 ? r.reason : null, wantIn: !(t > 0) };
  }
  out.asked = t;
  job.res = out;
  this.recessShowMesh(job, out.mesh);
  this.recessOverlay(job);
  this.setTag(this.recessText(job), null);
  return out;
};

// One line on what the drag is doing (for a headset tag, and the end).
W.recessText = function (job) {
  const r = job.res;
  if (!r) return '';
  if (job.kind === 'face') {
    const dir = r.t >= 0 ? 'out' : 'in';
    const ev = r.t >= 0 ? job.evOut : job.evIn;
    switch (r.kind) {
      case 'vertex': return `${job.faceName} shrinks to a corner`;
      case 'edge': return `${job.faceName} shrinks to an edge`;
      case 'flush': return r.merged ? `${job.faceName} flush with the rim: one flat face` : `${job.faceName} at the ends of its guide edges`;
      case 'raised': return `${job.faceName} raised ${mm(r.t - (ev ? ev.t : 0))} mm past the rim`;
      default: {
        const grow = job.plan.edges.reduce((a, e) => a + e.c * e.L0, 0) * (r.t || 0);
        const size = Math.abs(grow) < 1e-9 ? 'same size' : grow > 0 ? 'larger' : 'smaller';
        return `${job.faceName} ${dir} ${mm(r.t)} mm · ${size}`;
      }
    }
  }
  if (r.kind === 'none') return r.wantIn ? `Push the ${job.kind === 'edge' ? 'edge' : 'corner'} in to cut it` : 'Drag further in';
  return `${job.kind === 'edge' ? 'Bevel' : 'Corner cut'} ${mm(r.t)} mm deep${r.meet ? ' · meets the next corner exactly' : ''}`;
};

// ------------------------------------------------------------ overlay

const UP = new THREE.Vector3(0, 1, 0);
function rodMatrix(a, b, r) {
  const d = b.clone().sub(a);
  const len = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, len > 1e-12 ? d.clone().divideScalar(len) : UP);
  return new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, new THREE.Vector3(r, Math.max(len, 1e-9), r));
}

W.recessClearOverlay = function () {
  const g = this.recessGroup;
  if (!g) return;
  for (const c of g.children.slice()) { g.remove(c); c.geometry?.dispose(); if (c.material && !c.material.userData.keep) c.material.dispose(); }
  g.visible = false;
};

W.recessMaterials = function () {
  if (this.recessMat) return this.recessMat;
  const keep = (m) => { m.userData.keep = true; return m; };
  this.recessMat = {
    line: keep(new THREE.MeshBasicMaterial({ color: ORANGE, depthTest: false, transparent: true, opacity: 0.95 })),
    fill: keep(new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })),
    guide: keep(new THREE.MeshBasicMaterial({ color: GUIDE, depthTest: false, transparent: true, opacity: 0.9 })),
    dot: keep(new THREE.MeshBasicMaterial({ color: GUIDE, depthTest: false, transparent: true, opacity: 0.95 })),
    meet: keep(new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.98 })),
    met: keep(new THREE.MeshBasicMaterial({ color: 0x2fbf71, depthTest: false, transparent: true, opacity: 0.98 })),
    rim: keep(new THREE.MeshBasicMaterial({ color: 0x1d1f2b, depthTest: false, transparent: true, opacity: 0.85 })),
  };
  return this.recessMat;
};

// Length (shell units) of one CSS pixel at the grabbed feature.
W.recessPixel = function (job) {
  const cam = this.app.camera;
  const el = this.app.renderer.domElement;
  const h = el.clientHeight || el.height || 800;
  const at = (job && (job.ends?.[0] || job.plan?.corners?.[0]?.p0)) || new THREE.Vector3();
  this.shellGroup.updateMatrixWorld(true);
  const w = this.shellGroup.localToWorld(at.clone());
  const d = cam.isPerspectiveCamera ? cam.position.distanceTo(w) : 1;
  const span = cam.isPerspectiveCamera ? 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / (cam.zoom || 1) : (cam.top - cam.bottom) / (cam.zoom || 1);
  return span / h;
};

// The grabbed feature in orange (as it is now); its guides dashed only with
// Guides on (the round control): without them the feature and the solid
// changing under it are all that show.
W.recessOverlay = function (job, opts = {}) {
  const guides = opts.guides ?? !!this.recessGuides;
  if (!this.recessGroup) {
    this.recessGroup = new THREE.Group();
    this.recessGroup.userData.ui = true;
    this.shellGroup.add(this.recessGroup);
  }
  this.recessClearOverlay();
  if (!job) return;
  const g = this.recessGroup;
  const M = this.recessMaterials();
  const L = this.edgeLen;
  // a size in pixels at the feature, so the marks stay readable at any zoom
  const px = this.recessPixel(job);
  const rod = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  const ball = new THREE.SphereGeometry(1, 12, 8);
  const lines = [], dots = [];
  let fill = null;
  // the feature as it is now
  const r = job.res;
  const mesh = r ? r.mesh : job.mesh;
  if (job.kind === 'face') {
    const f = mesh.faces.find((x) => x.key === job.plan.key);
    if (f) {
      const P = f.loop.map((k) => mesh.pts[k]);
      for (let i = 0; i < P.length; i++) lines.push([P[i], P[(i + 1) % P.length]]);
      fill = P;
    } else if (r && (r.kind === 'vertex' || r.kind === 'edge')) {
      const ev = r.t >= 0 ? job.evOut : job.evIn;
      const pts = ev.groups.map((gr) => gr.reduce((a, i) => a.add(ev.P[i]), new THREE.Vector3()).divideScalar(gr.length));
      if (pts.length === 2) lines.push(pts);
      for (const p of pts) dots.push([p, Math.max(L * 0.05, px * 5), M.line]);
    }
  } else {
    const cap = r && r.kind === 'cut' ? mesh.faces.find((x) => x.key === 'cap') : null;
    if (cap) {
      const P = cap.loop.map((k) => mesh.pts[k]);
      for (let i = 0; i < P.length; i++) lines.push([P[i], P[(i + 1) % P.length]]);
      fill = P;
    } else if (job.kind === 'edge') lines.push(job.ends);
    else dots.push([job.ends[0], Math.max(L * 0.05, px * 5), M.line]);
  }
  // guides: dashes from the far end of each guide edge out past the corner
  const dashes = [];
  if (guides && job.guides) {
    const dl = Math.max(L * 0.045, px * 7), gap = Math.max(L * 0.035, px * 5);
    for (const [w, p, d] of job.guides) {
      const a = w.clone();
      const b = d ? p.clone().addScaledVector(d, job.ext * 0.5) : p.clone();
      const len = a.distanceTo(b);
      const u = b.clone().sub(a).normalize();
      for (let s = 0; s < len; s += dl + gap) dashes.push([a.clone().addScaledVector(u, s), a.clone().addScaledVector(u, Math.min(len, s + dl))]);
    }
    // where converging guides meet (the face snaps there)
    const ev = job.kind === 'face' ? (r && r.t < 0 ? job.evIn : job.evOut) : null;
    if (ev && (ev.kind === 'vertex' || ev.kind === 'edge') && !(r && (r.kind === 'vertex' || r.kind === 'edge'))) {
      for (const gr of ev.groups) dots.push([gr.reduce((a, i) => a.add(ev.P[i]), new THREE.Vector3()).divideScalar(gr.length), Math.max(L * 0.03, px * 3.5), M.dot]);
    }
  }
  // where a cut meets the next corner (the tip of the cut beside it, or a
  // corner): shown while dragging, green once the cut snaps there
  const meet = job.kind !== 'face' && r && job.cache && job.cache.meet;
  if (meet) {
    const hit = r.kind === 'cut' && r.meet;
    for (const e of meet.ends) {
      const rad = hit ? Math.max(L * 0.03, px * 6) : Math.max(L * 0.022, px * 4.5);
      dots.push([e.p, rad * 1.3, M.rim, 'meet-rim']);
      dots.push([e.p, rad, hit ? M.met : M.meet, hit ? 'meet-reached' : 'meet-point']);
    }
  }
  const inst = (list, radius, mat) => {
    if (!list.length) return;
    const m = new THREE.InstancedMesh(rod, mat, list.length);
    list.forEach(([a, b], i) => m.setMatrixAt(i, rodMatrix(a, b, radius)));
    m.renderOrder = 13;
    m.frustumCulled = false;
    m.userData.ui = true;
    g.add(m);
  };
  inst(dashes, Math.max(L * 0.007, px * 1.3), M.guide);
  inst(lines, Math.max(L * 0.014, px * 1.8), M.line);
  for (const [p, rad, mat, name] of dots) {
    const s = new THREE.Mesh(ball, mat);
    s.scale.setScalar(rad);
    s.position.copy(p);
    s.renderOrder = name === 'meet-rim' ? 15 : name ? 16 : 14;
    s.userData.ui = true;
    if (name) s.name = name;
    g.add(s);
  }
  if (fill && fill.length >= 3) {
    const geo = new THREE.BufferGeometry().setFromPoints(fill);
    const idx = [];
    for (let i = 1; i + 1 < fill.length; i++) idx.push(0, i, i + 1);
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, M.fill);
    m.renderOrder = 12;
    m.userData.ui = true;
    g.add(m);
  }
  g.visible = true;
};

// ------------------------------------------------------------ commit

W.recessCommit = function (job, before) {
  const r = job.res;
  const moved = r && r.kind !== 'none' && !(r.kind === 'move' && Math.abs(r.t) < 1e-6);
  if (!moved) {
    this.restoreSnapshot(before);
    const why = r && r.reason ? this.recessWhy(job, r.reason) : '';
    if (job.kind === 'face') this.app.toast(`${job.faceName} did not move${why ? `: ${why}` : ''}.`, 5000);
    else this.app.toast(r && r.wantIn ? `Push the ${job.kind === 'edge' ? 'edge' : 'corner'} in (into the solid) to ${job.kind === 'edge' ? 'bevel it' : 'slice it off'}; pulling it out adds nothing.` : `Nothing cut${why ? `: ${why}` : ''}.`, 5000);
    return;
  }
  let polys = meshPolys(r.mesh);
  // A solid that rested on the table rests there again.
  if (job.low0 < this.edgeLen * 1e-3) {
    let low = Infinity;
    for (const p of polys) for (const v of p.verts) low = Math.min(low, v.y);
    const dy = job.low0 - low;
    if (Math.abs(dy) > 1e-9) polys = polys.map((p) => ({ key: p.key, verts: p.verts.map((v) => v.clone().add(new THREE.Vector3(0, dy, 0))) }));
  }
  const keys = new Set(polys.map((p) => p.key));
  const gone = [...job.ids].filter((id) => !keys.has(id));
  const all = new Set([...job.ids, ...[...job.spare.values()].map((pc) => pc.id)]);
  this.rebuildKeep(() => {
    this.recessApply(job, polys);
    for (const id of gone) this.comp.removePiece(id);
    // a placed solid that has been reshaped is no longer that template
    if (job.origin != null) for (const pc of this.comp.pieces) if (pc.origin === job.origin) pc.kind = 'form';
  }, { defaultNet: true, skip: (e) => e.uses.some((u) => all.has(u.panel.solidId)) });
  this.pushHistory(before);
  const capPc = job.spare.get('cap');
  const capNo = capPc ? this.shell.panelById.get(`${capPc.id}:0`)?.no : null;
  const face = this.shell.panelById.get(job.pid);
  const nFaces = this.shell.panels.filter((p) => all.has(p.solidId)).length;
  const stop = r.reason ? ` Stopped at the last valid position: ${this.recessWhy(job, r.reason)}.` : '';
  let msg;
  if (job.kind === 'face') {
    const ev = r.t >= 0 ? job.evOut : job.evIn;
    switch (r.kind) {
      case 'vertex': msg = `${job.faceName} pulled ${r.t > 0 ? 'out' : 'in'} until its guides met at one point: it is gone and its corners are now one vertex.`; break;
      case 'edge': msg = `${job.faceName} pulled ${r.t > 0 ? 'out' : 'in'} until its guides met along a line: it is gone and its corners are now one edge.`; break;
      case 'flush': msg = r.merged ? `${job.faceName} reached the rim: it and the ${r.merged} face${r.merged === 1 ? '' : 's'} round it are now one flat face${face ? `, P${face.no}` : ''}.` : `${job.faceName} moved to the ends of its guide edges; the faces between are gone.${r.why === 'concave' ? ' The flat faces there stay separate (together they would not be convex).' : ''}`; break;
      case 'raised': msg = `${job.faceName} raised ${mm(r.t - (ev ? ev.t : 0))} mm above the rim, with the outline it had when the drag began.`; break;
      default: {
        const grow = job.plan.edges.reduce((a, e) => a + e.c * e.L0, 0) * r.t;
        const size = Math.abs(grow) < 1e-9 ? 'its guides are parallel, so it kept its size' : grow > 0 ? 'its guides spread, so it grew' : 'its guides converge, so it shrank';
        msg = `${job.faceName} moved ${mm(r.t)} mm ${r.t > 0 ? 'out' : 'in'}; ${size}.`;
      }
    }
  } else if (job.kind === 'edge') {
    msg = `Bevelled ${job.edgeName}: a new face${capNo ? ` P${capNo}` : ''}, ${mm(r.t)} mm in from the edge, with equal setbacks on both faces.`;
  } else {
    msg = `Corner sliced off: a new face${capNo ? ` P${capNo}` : ''}, with equal setbacks along its edges.`;
  }
  if (job.kind !== 'face' && r.meet) msg += ' It meets the next corner exactly: one shared corner, no short edge left between.';
  this.app.toast(`${msg}${stop} The net is made again from its ${nFaces} faces. Undo puts it back.`, 6000);
};

// What a press without a drag says: what is grabbed and which way it goes.
W.recessHint = function (job) {
  if (job.error) { this.app.toast(`${job.kind === 'face' ? job.faceName : job.kind === 'edge' ? 'This edge' : 'This corner'} cannot be recessed: ${job.error}.`, 6000); return; }
  if (job.kind === 'face') {
    const say = (ev, dir) => {
      if (!ev) return `${dir} it keeps going`;
      if (ev.kind === 'vertex') return `${dir} it shrinks to a corner`;
      if (ev.kind === 'edge') return `${dir} it shrinks to an edge`;
      if (ev.kind === 'rim') return `${dir} it reaches the rim (${mm(ev.t)} mm)`;
      return `${dir} it can go ${mm(ev.t)} mm`;
    };
    const par = job.plan.edges.every((e) => Math.abs(e.c) < 1e-9);
    this.app.toast(`${job.faceName}: drag it out or in. Its corners slide along the edges beside it${par ? ', which are parallel, so it keeps its size' : ''}${this.recessGuides ? ' (dashed)' : ''}. ${say(job.evOut, 'Out,')}; ${say(job.evIn, 'in,')}.`, 6000);
  } else {
    this.app.toast(`${job.kind === 'edge' ? `${job.edgeName[0].toUpperCase()}${job.edgeName.slice(1)}` : 'This corner'}: push it in to ${job.kind === 'edge' ? 'bevel it' : 'slice it off'}, with equal setbacks along the edges leaving it${this.recessGuides ? ' (dashed)' : ''}. Pull the new face out again to undo the cut.`, 6000);
  }
};

// ------------------------------------------------------------ pointer

T.beginRecess = function (ptr, hit) {
  const ws = this.ws;
  const P = hit.panel;
  ws.recessOverlay(null);
  const tgt = ws.recessTarget(P);
  if (tgt.error) return { move: () => {}, end: () => { ws.flashPanel(P); ws.app.toast(tgt.error, 6000); }, cancel: () => {} };
  const pick = ws.recessPick(ptr, hit);
  const job = ws.recessStart(P, pick, tgt, ptr, hit);
  ws.recessJob = job;
  if (job.error) return { move: () => {}, end: () => { ws.recessOverlay(null); ws.flashPanel(P); ws.recessHint(job); }, cancel: () => ws.recessOverlay(null) };
  ws.recessOverlay(job);
  const before = ws.snapshot();
  const moved = this.dragDetector(ptr, hit);
  const slop = ws.pressSlop ? ws.pressSlop(ptr) : null;   // (reshape.js: a finger's wobble is not a drag)
  let started = false;
  return {
    move: (p) => {
      if (!started && !((slop ? slop(p) : true) && moved(p))) return;
      if (!started) { started = true; ws.stopAnim?.(); ws.app.clearToast?.(); }
      const t = ws.recessParam(job, p);
      if (t == null) return;
      ws.recessTo(job, t);
    },
    end: () => {
      ws.hideTag();
      if (!started) { ws.recessHint(job); return; }   // the guides stay shown until the next press
      ws.recessOverlay(null);
      ws.recessCommit(job, before);
      ws.recessJob = null;
      ws.app.notify?.();
    },
    cancel: () => { ws.hideTag(); ws.recessOverlay(null); ws.recessJob = null; if (started) ws.restoreSnapshot(before); else ws.refreshStyles(); },
  };
};

const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (ws.state.tool !== 'recess' || ws.placing || this.active.has(ptr.id) || !ptr.ray) return down0.call(this, ptr, override);
  if (ws.anim) ws.stopAnim();
  const hit = ptr.pick();
  if (!hit || !hit.panel) { ws.recessOverlay(null); return false; }
  const g = this.beginRecess(ptr, hit);
  if (!g) return false;
  this.active.set(ptr.id, g);
  return true;
};

// Hover (mouse): the face, edge or corner a press would grab, in orange.
const setHover0 = W.setHover;
W.setHover = function (hit, ptr) {
  if (this.state.tool !== 'recess' || this.placing) return setHover0.call(this, hit, ptr);
  if (this.recessJob && this.recessJob.res) return;
  const panel = hit && hit.panel ? hit.panel : null;
  if (panel !== this.hoverPanel) { this.hoverPanel = panel; this.refreshMaterials?.(); }
  if (!panel || !ptr || !ptr.ray || ptr.kind !== 'screen' || !this.isPiecePanel(panel)) { if (!this.recessJob) this.recessOverlay(null); return; }
  const pick = this.recessPick(ptr, hit);
  const key = `${panel.id}/${pick.kind}/${pick.i ?? ''}`;
  if (key === this.recessHoverKey && this.recessGroup?.visible) return;
  this.recessHoverKey = key;
  this.recessJob = null;
  const w = this.shell.worldPoly(panel);
  const n = w.length;
  const look = { kind: pick.kind, res: null, mesh: null };
  if (pick.kind === 'face') { look.kind = 'face'; look.plan = { key: panel.solidId }; look.mesh = { pts: w, faces: [{ key: panel.solidId, loop: w.map((_, i) => i) }] }; }
  else if (pick.kind === 'edge') look.ends = [w[pick.i], w[(pick.i + 1) % n]];
  else look.ends = [w[pick.i]];
  this.recessOverlay(look, { guides: false });
};

// The tool: mapped to its own internal tool; it cannot be chosen with no
// closed solid on the table (Info says why).
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (this.recessGroup) this.recessOverlay(null);
  this.recessJob = null;
  this.recessHoverKey = '';
  if (key === 'recess' && this.state.mtool !== 'recess' && !this.recessEligible()) {
    this.app.toast('Recess works on closed 3D solids: place one from 3D Objects, fold a net closed, or import a closed model. Then drag its faces, edges or corners.', 6000);
    return;
  }
  return setModeTool0.call(this, key);
};

const restoreSnapshot0 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  if (this.recessGroup) this.recessOverlay(null);
  return restoreSnapshot0.call(this, snap);
};

// ------------------------------------------------------------ samples

// Solids to try Recess on: a truncated cube and a cube with a bevelled edge
// in front (built from coordinates and read through the OBJ importer, as a
// file from another program would be), a box with a pocket and a cube from
// 3D Objects behind. Recess is switched on.
W.recessSamples = function ({ startup = false } = {}) {
  const gap = 0.2;
  const items = [
    { name: 'Truncated cube', polys: truncatedCube(), x: -gap / 2, z: gap / 2 },
    { name: 'Bevelled cube', polys: bevelledCube(), x: gap / 2, z: gap / 2 },
    { name: 'Pocket box', polys: pocketBox(), x: -gap / 2, z: -gap / 2 },
  ];
  const before = this.snapshot();
  this.rebuildKeep(() => {
    for (const it of items) {
      const polys = objPolys(objText(it.polys, it.name));
      const box = new THREE.Box3();
      for (const p of polys) for (const v of p) box.expandByPoint(v);
      const off = new THREE.Vector3(it.x - (box.min.x + box.max.x) / 2, -box.min.y, it.z - (box.min.z + box.max.z) / 2);
      for (const p of polys) this.comp.addPiece(p.length, p.map((v) => v.clone().add(off)));
    }
    const E = 0.12;
    this.addSolidPieces('cube', this.solidFacesFor('cube', E, new THREE.Vector3(gap / 2, E / 2, -gap / 2), new THREE.Quaternion()));
  }, { defaultNet: true });
  if (startup) { this.history = []; this.future = []; } else this.pushHistory(before);
  // framed between the side toolbars, so on a phone none of them is behind one
  const frame = (dur) => {
    const box = this.sceneWorldBox?.();
    if (box && this.app.fitBox && !this.app.renderer?.xr?.isPresenting) this.app.fitBox(box, { dur, rails: true });
    else this.fitScene?.({ dur });
  };
  frame(startup ? 0 : 0.45);
  // (at start-up the table settles after the first frames: frame it again then)
  if (startup && typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(() => requestAnimationFrame(() => { this.app.layoutTable?.(); frame(0); }));
  if (this.state.mtool !== 'recess') this.setModeTool('recess');
  this.app.toast('Recess samples. In front: a truncated cube and a cube with a bevelled edge, built from coordinates like an imported file. Behind: a box with a pocket, and a cube. Recess is on: pull a triangle out until it becomes a corner, or the bevel out until it becomes an edge; push an edge or a corner in to cut it.', 9000);
  this.app.notify?.();
};
