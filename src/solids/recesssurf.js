import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { meshFrom, planSurface, surfaceDrag, validate, faceEvent } from './recesscore.js';
import { solidsOf } from './recessrun.js';

// Recess: a surface of several flat faces, chosen from the outside and
// dragged together.
//
// A tap on a face selects it (outlined). A tap on a face that lies flat with
// the selection and next to it adds it; a tap on a selected face takes it
// out. A drag on any selected face moves them all together, as one face:
// its rim corners slide along the edges leaving them (dashed); where the rim
// runs straight on across a seam, along the edge there. On a joined form the
// selection may reach across a join (the long top of two joined cubes): the
// faces where the solids are joined move with it, alike on both sides, and
// each solid is checked on its own. A face on its own that lies flat with
// another is refused as before, and Info says to add the other.
// Choosing a patch inside one face comes later.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const mm = (x) => Math.round(Math.abs(x) * 1000);
const listText = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// ------------------------------------------------------------ selection

W.recessSig = function () { return `${this.history.length}|${(this.future || []).length}|${this.shell.panels.length}`; };
W.recessSelNow = function () {
  const s = this.recessSel;
  if (!s || s.sig !== this.recessSig()) return null;
  return s.ids.every((id) => this.shell.panelById.get(id)) ? s : null;
};
W.recessSelSet = function (ids) { this.recessSel = ids && ids.length ? { ids: ids.slice(), sig: this.recessSig() } : null; };

// Does Q lie flat with the faces `ids` (one plane, facing the same way), in
// the same form, sharing an edge with one of them?
W.recessFlatNext = function (ids, Q) {
  const sh = this.shell;
  const P0 = sh.panelById.get(ids[0]);
  if (!P0 || !Q || ids.includes(Q.id)) return false;
  if (!this.componentOf(P0).includes(Q)) return false;
  const tol = this.edgeLen * 1e-6;
  const n = sh.worldNormal(P0).normalize(), o = sh.worldPoly(P0)[0];
  const wq = sh.worldPoly(Q);
  if (sh.worldNormal(Q).normalize().dot(n) < 1 - 1e-9 || wq.some((v) => Math.abs(v.clone().sub(o).dot(n)) > tol)) return false;
  return ids.some((id) => {
    const w = sh.worldPoly(sh.panelById.get(id));
    for (let i = 0; i < wq.length; i++) {
      const a = wq[i], b = wq[(i + 1) % wq.length];
      for (let j = 0; j < w.length; j++) if (w[j].distanceTo(b) < tol && w[(j + 1) % w.length].distanceTo(a) < tol) return true;
    }
    return false;
  });
};

// The faces flat with P and next to it (for the hint).
W.recessFlatNbrs = function (P) {
  return this.componentOf(P).filter((Q) => Q !== P && this.recessFlatNext([P.id], Q));
};

// Keep the faces of `ids` that hang together with the first one.
W.recessSelKeep = function (ids) {
  if (!ids.length) return [];
  const keep = [ids[0]];
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of ids) {
      if (keep.includes(id)) continue;
      if (this.recessFlatNext(keep, this.shell.panelById.get(id))) { keep.push(id); grew = true; }
    }
  }
  return keep;
};

// ------------------------------------------------------------ the job

W.recessSurfStart = function (P, ids, ptr, hit) {
  const tgt = this.recessTarget(P);
  const panels = ids.map((id) => this.shell.panelById.get(id));
  const job = { pid: P.id, kind: 'face', surfIds: ids.slice(), faceName: listText(panels.map((Q) => `P${Q.no}`)) };
  if (tgt.error) { job.error = tgt.error; job.plain = true; return job; }
  const pcs = tgt.pcs;
  const full = meshFrom(pcs.map((pc) => ({ key: pc.id, verts: pc.verts })));
  Object.assign(job, { pcs, ids: new Set(pcs.map((pc) => pc.id)), full, mesh: full, cache: {}, spare: new Map(), st: this.stateById(), order: this.comp.pieces.slice() });
  job.origin = pcs[0].origin ?? null;
  job.noOf = new Map(tgt.comp.map((p) => [p.solidId, p.no]));
  job.low0 = this.lowestY(tgt.comp);
  const fis = panels.map((Q) => full.faces.findIndex((f) => f.key === Q.solidId));
  if (fis.some((i) => i < 0)) { job.error = 'one of them is not part of this solid'; return job; }
  const sp = planSurface(full, fis);
  if (sp.error) { job.error = this.recessWhy(job, sp.error); return job; }
  job.surf = sp;
  job.plan = sp;
  job.mesh = sp.merged;   // (the overlay outlines the surface as one face)
  job.dir = sp.n.clone();
  const F = sp.merged.faces[sp.fi];
  const ring = F.loop.map((k) => sp.merged.pts[k]);
  job.o = hit ? this.toLocal(hit.point) : ring.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(ring.length);
  job.guides = sp.corners.map((c) => [full.pts[c.w].clone(), c.p0.clone(), c.d.clone().normalize()]);
  job.evOut = faceEvent(sp, 1);
  job.evIn = faceEvent(sp, -1);
  const size = new THREE.Box3().setFromPoints(ring).getSize(new THREE.Vector3()).length();
  job.ext = Math.max(this.edgeLen * 0.5, size * 0.3);
  if (tgt.joined) {
    // each solid: which of its corners follow which corners of the outside
    const moved = [...sp.corners.map((c) => c.v), ...sp.inner];
    job.solids = solidsOf(tgt.pcs, tgt.hidden).map((s) => {
      const map = [];
      for (const k of moved) { const j = s.mesh.pts.findIndex((q) => q.distanceTo(full.pts[k]) < 1e-6); if (j >= 0) map.push([k, j]); }
      const js = new Set(map.map(([, j]) => j));
      return { ...s, map, changed: new Set(s.mesh.faces.filter((f) => f.loop.some((j) => js.has(j))).map((f) => f.key)) };
    }).filter((s) => s.map.length);
    job.joinPieces = tgt.hidden;
    job.joined = job.solids.some((s) => s.hidden.size && [...s.changed].some((k) => s.hidden.has(k)));
  }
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

// Each solid of a joined form, with its corners where the surface put them.
const solidAt = (s, r) => {
  const pts = s.mesh.pts.slice();
  for (const [k, j] of s.map) pts[j] = r.mesh.pts[k];
  return { pts, faces: s.mesh.faces, tol: s.mesh.tol };
};

const to0 = W.recessTo;
W.recessTo = function (job, t) {
  if (!job || !job.surf) return to0.call(this, job, t);
  const check = job.solids ? (r) => {
    for (const s of job.solids) { const why = validate(solidAt(s, r), { changed: s.changed, start: s.mesh }); if (why) return why; }
    return null;
  } : null;
  const d = surfaceDrag(job.full, job.surf, t, check, job.cache);
  const r = d.res;
  const polys = r.mesh.faces.map((f) => ({ key: f.key, verts: f.loop.map((k) => r.mesh.pts[k].clone()) }));
  let hidden = null;
  if (job.solids) {
    hidden = new Map();
    for (const s of job.solids) { const m = solidAt(s, r); for (const f of m.faces) if (s.hidden.has(f.key)) hidden.set(f.key, f.loop.map((j) => m.pts[j].clone())); }
  }
  const out = { mesh: r.merged, kind: 'move', t: r.t, reason: Math.abs(r.t - t) > 1e-6 ? d.reason : null, polys, hidden, asked: t };
  job.res = out;
  job.hiddenNow = hidden;
  this.recessApply(job, polys);
  this.shell.build(this.comp);
  this.restoreById(job.st);
  this.refreshAll();
  this.recessOverlay(job);
  this.setTag(this.recessText(job), null);
  return out;
};

const text0 = W.recessText;
W.recessText = function (job) {
  if (!job || !job.surf || !job.res) return text0.call(this, job);
  const r = job.res;
  const grow = job.surf.edges.reduce((a, e) => a + e.c * e.L0, 0) * (r.t || 0);
  return `${job.faceName} ${r.t >= 0 ? 'out' : 'in'} ${mm(r.t)} mm together · ${Math.abs(grow) < 1e-9 ? 'same size' : grow > 0 ? 'larger' : 'smaller'}`;
};

const commit0 = W.recessCommit;
W.recessCommit = function (job, before) {
  if (!job || !job.surf) return commit0.call(this, job, before);
  const r = job.res;
  if (!r || Math.abs(r.t) < 1e-6) {
    this.restoreSnapshot(before);
    this.app.toast(`${job.faceName} did not move${r && r.reason ? `: ${this.recessWhy(job, r.reason)}` : ''}.`, 5000);
    return;
  }
  r.mesh = meshFrom(r.polys);
  if (job.solids) for (const s of job.solids) for (const pc of job.order) if (s.keys.has(pc.id) && pc.origin != null && [...s.changed].length) pc.kind = 'form';
  const toast = this.app.toast;
  this.app.toast = () => {};
  try { commit0.call(this, job, before); } finally { this.app.toast = toast; }
  const grow = job.surf.edges.reduce((a, e) => a + e.c * e.L0, 0) * r.t;
  const size = Math.abs(grow) < 1e-9 ? 'its guides are parallel, so it kept its size' : grow > 0 ? 'its guides spread, so it grew' : 'its guides converge, so it shrank';
  const stop = r.reason ? ` Stopped at the last valid position: ${this.recessWhy(job, r.reason)}.` : '';
  const all = new Set([...job.ids, ...[...job.spare.values()].map((pc) => pc.id)]);
  const nFaces = this.shell.panels.filter((p) => all.has(p.solidId)).length;
  this.app.toast(`${job.faceName} moved ${mm(r.t)} mm ${r.t > 0 ? 'out' : 'in'} together, as one flat surface; ${size}.${job.joined ? ' The faces where the solids are joined moved with it, alike on both sides, so they still match: the solids stay joined.' : ''}${stop} The net is made again from its ${nFaces} faces. Undo puts it back.`, 7000);
  this.recessSelSet(job.surfIds);
  this.recessLast = { surf: true, t: r.t, faces: nFaces };
};

// ------------------------------------------------------------ showing it

W.recessSurfShow = function (P, ids, { hint = true } = {}) {
  const job = this.recessSurfStart(P, ids, null, null);
  if (job.error) {
    this.recessOverlay(null);
    this.recessSelOutline(ids);
    if (hint) this.app.toast(`${job.faceName} selected, but they cannot move together: ${job.error}.`, 6000);
    return job;
  }
  this.recessJob = job;
  this.recessOverlay(job);
  if (hint) {
    const par = job.surf.edges.every((e) => Math.abs(e.c) < 1e-9);
    this.app.toast(`${job.faceName} selected: one flat surface. Drag any of them out or in to move them together; the corners slide along the dashed edges${par ? ', which are parallel, so it keeps its size' : ''}${job.joined ? ', and the faces where the solids are joined follow, alike on both sides' : ''}. Tap a flat face next to them to add it, or a selected one to take it out.`, 7000);
  }
  return job;
};

// (a selection that cannot move: each face outlined on its own)
W.recessSelOutline = function (ids) {
  const sh = this.shell;
  const polys = ids.map((id) => sh.panelById.get(id)).filter(Boolean).map((Q) => ({ key: Q.solidId, verts: sh.worldPoly(Q) }));
  if (!polys.length) return;
  const m = meshFrom(polys);
  for (const f of m.faces) this.recessOverlay({ kind: 'face', plan: { key: f.key }, mesh: m, res: null }, { guides: false, keep: true });
};

// The overlay keeps what is shown when asked (several outlines).
const overlay0 = W.recessOverlay;
W.recessOverlay = function (job, opts = {}) {
  if (opts.keep && this.recessGroup && this.recessGroup.visible) {
    const kids = this.recessGroup.children.slice();
    for (const c of kids) this.recessGroup.remove(c);
    const r = overlay0.call(this, job, opts);
    for (const c of kids) this.recessGroup.add(c);
    return r;
  }
  const r = overlay0.call(this, job, opts);
  // a surface that is not convex: its fill follows its outline
  if (job && job.surf && this.recessGroup) {
    const fill = this.recessGroup.children.find((c) => c.isMesh && !c.isInstancedMesh && c.geometry && c.geometry.index && c.material && c.material.side === THREE.DoubleSide);
    const mesh = job.res ? job.res.mesh : job.mesh;
    const f = mesh.faces.find((x) => x.key === job.plan.key);
    if (fill && f) {
      const P = f.loop.map((k) => mesh.pts[k]);
      const n = job.surf.n, u = new THREE.Vector3().subVectors(P[1], P[0]).normalize(), v = new THREE.Vector3().crossVectors(n, u);
      const tri = THREE.ShapeUtils.triangulateShape(P.map((p) => new THREE.Vector2(p.dot(u), p.dot(v))), []);
      fill.geometry.setIndex(tri.flat());
    }
  }
  return r;
};

// ------------------------------------------------------------ pointer

const begin0 = T.beginRecess;
T.beginRecess = function (ptr, hit) {
  const ws = this.ws;
  const P = hit.panel;
  const pick = ws.recessPick(ptr, hit);
  if (pick.kind !== 'face') { ws.recessSelSet(null); return begin0.call(this, ptr, hit); }
  const sel = ws.recessSelNow();
  if (sel && sel.ids.length > 1 && sel.ids.includes(P.id)) return this.beginRecessSurface(ptr, hit, sel.ids);
  const add = !!(sel && ws.recessFlatNext(sel.ids, P));
  const g = begin0.call(this, ptr, hit);
  return {
    move: (p) => g.move(p),
    end: () => {
      // a tap on a flat face next to the selection adds it
      let tapped = false;
      const own = Object.prototype.hasOwnProperty.call(ws, 'recessHint');
      const h = ws.recessHint;
      ws.recessHint = function (job) {
        tapped = true;
        if (add) return;
        h.call(this, job);
      };
      try { g.end(); } finally { if (own) ws.recessHint = h; else delete ws.recessHint; }
      if (tapped && add) {
        const ids = [...sel.ids, P.id];
        ws.recessSelSet(ids);
        ws.recessSurfShow(P, ids);
      } else ws.recessSelSet([P.id]);
    },
    cancel: () => g.cancel(),
  };
};

// A press on a face of a selection of several: a drag moves them together,
// a tap takes this one out.
T.beginRecessSurface = function (ptr, hit, ids) {
  const ws = this.ws;
  const P = hit.panel;
  ws.recessOverlay(null);
  const job = ws.recessSurfStart(P, ids, ptr, hit);
  ws.recessJob = job;
  if (!job.error) ws.recessOverlay(job);
  else ws.recessSelOutline(ids);
  const before = ws.snapshot();
  const moved = this.dragDetector(ptr, hit);
  const slop = ws.pressSlop ? ws.pressSlop(ptr) : null;
  let started = false;
  return {
    move: (p) => {
      if (!started && !((slop ? slop(p) : true) && moved(p))) return;
      if (!started) { started = true; ws.stopAnim?.(); ws.app.clearToast?.(); }
      if (job.error) return;
      const t = ws.recessParam(job, p);
      if (t == null) return;
      ws.recessTo(job, t);
    },
    end: () => {
      ws.hideTag();
      if (!started) {
        const rest = ws.recessSelKeep(ids.filter((id) => id !== P.id));
        ws.recessSelSet(rest);
        ws.recessJob = null;
        if (rest.length > 1) { ws.recessSurfShow(ws.shell.panelById.get(rest[0]), rest, { hint: false }); ws.app.toast(`P${P.no} taken out: ${listText(rest.map((id) => `P${ws.shell.panelById.get(id).no}`))} selected. Drag any of them to move them together.`, 5000); }
        else if (rest.length === 1) { const Q = ws.shell.panelById.get(rest[0]); ws.recessOverlay({ kind: 'face', plan: { key: Q.solidId }, mesh: meshFrom([{ key: Q.solidId, verts: ws.shell.worldPoly(Q) }]), res: null }, { guides: false }); ws.app.toast(`P${P.no} taken out: P${Q.no} selected.`, 4000); }
        else ws.recessOverlay(null);
        return;
      }
      if (job.error) { ws.recessOverlay(null); ws.flashPanel(P); ws.app.toast(`${job.faceName} cannot move together: ${job.error}.`, 6000); return; }
      ws.recessOverlay(null);
      ws.recessCommit(job, before);
      ws.recessJob = null;
      ws.app.notify?.();
    },
    cancel: () => { ws.hideTag(); ws.recessOverlay(null); ws.recessJob = null; if (started) ws.restoreSnapshot(before); else ws.refreshStyles(); },
  };
};

// Hover (mouse) on a face of a selection of several: the whole surface.
const hover0 = W.setHover;
W.setHover = function (hit, ptr) {
  const r = hover0.call(this, hit, ptr);
  if (this.state.tool !== 'recess' || this.placing || (this.recessJob && this.recessJob.res)) return r;
  const sel = this.recessSelNow();
  const P = hit && hit.panel;
  if (!sel || sel.ids.length < 2 || !P || !sel.ids.includes(P.id) || !/\/face\//.test(this.recessHoverKey || '')) return r;
  if (this.recessGroup && this.recessGroup.userData.surf === sel.sig + sel.ids.join()) return r;
  try {
    const job = this.recessSurfStart(P, sel.ids, null, null);
    if (!job.error) { this.recessOverlay(job, { guides: false }); this.recessGroup.userData.surf = sel.sig + sel.ids.join(); }
  } catch (err) { console.error(err); }
  return r;
};
const ov1 = W.recessOverlay;
W.recessOverlay = function (job, opts) {
  const r = ov1.call(this, job, opts);
  if (this.recessGroup && !(opts && opts.keep)) this.recessGroup.userData.surf = null;
  return r;
};

// Choosing a tool (Recess again included) starts with nothing selected.
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  this.recessSel = null;
  return setModeTool0.call(this, key);
};

// ------------------------------------------------------------ reasons

const why0 = W.recessWhy;
W.recessWhy = function (job, e) {
  if (!e) return '';
  const F = this.recessFace(job, e.key), O = this.recessFace(job, e.other);
  switch (e.code) {
    case 'flatneighbour': return `${F} lies flat with ${O}, next to it: together they are one flat surface. Tap ${O} to add it, then drag them together`;
    case 'notflat': return `${O} does not lie flat with the others`;
    case 'ring': return 'together they do not make one surface with one outline (a ring, or separate parts)';
    case 'inner': return 'a corner inside the surface would have to follow, but the edges round the surface do not all run the same way';
    case 'surfrim': return 'the surface would reach the far ends of its guide edges (merging or raising a group of faces comes later)';
    case 'onedge': return 'this point lies on a straight edge (the edges either side run on in one line): press the edge itself to bevel it';
    default: return why0.call(this, job, e);
  }
};
