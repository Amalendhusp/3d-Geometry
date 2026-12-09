// More editing tools.
//  - Several corners and edges at once (Modify in Solid, Edit in Shape): the
//    round ⊕ toggle on the left, below Brush and Fill. With it on, a tap adds a corner
//    or an edge to the selection (or takes it out); dragging any selected one
//    moves them all by the same amount, with the usual checks (faces stay
//    flat, it stops at the last valid position). A tap on empty space clears
//    the selection.
//  - Turning a loose panel about one of its edges (Rotate): press near an
//    edge of a single loose panel and drag; it swings about that edge, like a
//    hinge (snapping at 90° and 180°), never below the table or through
//    anything.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { makeFrame, angleFromRay } from './hinge.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;

// -------------------------------------------------------- multi-selection

W.multiApplies = function () { return this.state.tool === 'modify2d'; };
W.setMulti = function (on) {
  this.multiOn = !!on;
  if (!this.multiOn) this.multiClear();
  this.app.toast(this.multiOn ? 'Select several: tap corners and edges to add them (tap again to take one out); drag any of them to move them all together.' : 'One at a time again.', 4500);
  this.app.notify?.();
};
W.multiClear = function () { this.multiSel = []; this.multiDraw(); };
W.multiKey = (s) => `${s.pid}|${s.kind}|${s.k}`;

W.multiToggle = function (ent) {
  this.multiSel = this.multiSel || [];
  const key = this.multiKey(ent);
  const i = this.multiSel.findIndex((s) => this.multiKey(s) === key);
  // Only one object at a time: a pick on another object starts afresh.
  const P = this.shell.panelById.get(ent.pid);
  const comp = P ? new Set(this.componentOf(P).map((p) => p.id)) : null;
  if (comp && this.multiSel.some((s) => !comp.has(s.pid))) this.multiSel = [];
  if (i >= 0) this.multiSel.splice(i, 1); else this.multiSel.push(ent);
  this.multiDraw();
  const c = this.multiSel.filter((s) => s.kind === 'corner').length, e = this.multiSel.length - c;
  this.app.toast(this.multiSel.length ? `Selected ${c ? `${c} corner${c === 1 ? '' : 's'}` : ''}${c && e ? ' and ' : ''}${e ? `${e} edge${e === 1 ? '' : 's'}` : ''}: drag any of them to move them together.` : 'Selection cleared.', 3000);
};

W.multiDraw = function () {
  if (this.multiGroup) { this.shellGroup.remove(this.multiGroup); this.multiGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); this.multiGroup = null; }
  const sel = this.multiSel || [];
  if (!sel.length) return;
  const g = new THREE.Group();
  g.userData.ui = true;
  const mat = new THREE.MeshBasicMaterial({ color: '#e0457b', depthTest: false, transparent: true, opacity: 0.95 });
  for (const s of sel) {
    const P = this.shell.panelById.get(s.pid);
    if (!P) continue;
    const n = P.verts.length;
    if (s.kind === 'corner') {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat);
      m.position.copy(P.verts[s.k].clone().applyMatrix4(P.M)); m.scale.setScalar(this.edgeLen * 0.07); m.renderOrder = 14; m.raycast = () => {}; g.add(m);
    } else {
      const a = P.verts[s.k].clone().applyMatrix4(P.M), b = P.verts[(s.k + 1) % n].clone().applyMatrix4(P.M);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10), mat);
      bar.scale.set(this.edgeLen * 0.025, a.distanceTo(b), this.edgeLen * 0.025);
      bar.position.copy(a).add(b).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      bar.renderOrder = 14; bar.raycast = () => {}; g.add(bar);
    }
  }
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.multiGroup = g;
};

// The selection's corners join the grabbed corner or edge when a drag starts.
const start0 = W.modifyStart;
W.modifyStart = function (P, grab) {
  const job = start0.call(this, P, grab);
  const sel = this.multiMoving;
  if (!sel || sel.length < 2) return job;
  const moving = new Set(job.moving);
  for (const s of sel) {
    const Q = this.shell.panelById.get(s.pid);
    if (!Q) continue;
    const pc = this.comp.piece(Q.solidId);
    const n = Q.verts.length;
    const idx = s.kind === 'corner' ? [s.k] : [s.k, (s.k + 1) % n];
    for (const i of idx) { const r = job.refs.find((x) => x.pc === pc && x.i === i); if (r) moving.add(r.key); }
  }
  job.moving = [...moving];
  job.pins = new Set([...job.pins].filter((k) => !moving.has(k)));
  job.pinsAll = new Set([...job.start.keys()].filter((k) => !moving.has(k)));
  job.multi = sel.length;
  return job;
};

const modify1 = T.beginModify;
T.beginModify = function (ptr, hit, picked = null) {
  const ws = this.ws;
  if (!ws.multiOn) return modify1.call(this, ptr, hit, picked);
  const P = hit.panel;
  const grab = picked || ws.modifyGrab(P, hit.local);
  if (!grab) return modify1.call(this, ptr, hit, picked);
  const ent = { pid: P.id, kind: grab.kind, k: grab.kind === 'corner' ? grab.verts[0] : grab.edges[0] };
  const sel = ws.multiSel || [];
  const inSel = sel.some((s) => ws.multiKey(s) === ws.multiKey(ent));
  ws.multiMoving = inSel && sel.length > 1 ? sel.slice() : null;
  const g = modify1.call(this, ptr, hit, picked);
  if (!g) { ws.multiMoving = null; return g; }
  let movedAny = false;
  const start = ptr.ray ? ptr.ray.direction.clone() : null;
  const move1 = g.move, end1 = g.end, cancel1 = g.cancel;
  return {
    move: (p) => {
      if (!movedAny && start && p.ray && p.ray.direction.angleTo(start) < 0.004) return;
      movedAny = true;
      move1(p);
    },
    end: () => {
      if (!movedAny) { cancel1(); ws.multiMoving = null; ws.multiToggle(ent); return; }
      end1();
      ws.multiMoving = null;
      ws.multiDraw();
    },
    cancel: () => { cancel1(); ws.multiMoving = null; ws.multiDraw(); },
  };
};

// A tap on empty space (no corner or edge) clears the selection.
const down1 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  const r = down1.call(this, ptr, override);
  if (!r && ws.multiOn && ws.state.tool === 'modify2d' && ws.multiSel && ws.multiSel.length && ptr.kind === 'screen') ws.multiPendingClear = true;
  return r;
};
const tap1 = W.tap;
W.tap = function (ptr) {
  if (this.multiPendingClear) { this.multiPendingClear = false; if (this.multiOn && this.multiSel && this.multiSel.length) { this.multiClear(); this.app.toast('Selection cleared.', 2000); return; } }
  return tap1.call(this, ptr);
};
const setTool1 = W.setModeTool;
W.setModeTool = function (key) { const r = setTool1.call(this, key); if (!this.multiApplies()) { this.multiOn = false; this.multiClear(); } return r; };
const rebuild1 = W.refreshStyles;
W.refreshStyles = function () { const r = rebuild1.call(this); if (this.multiSel && this.multiSel.length) { this.multiSel = this.multiSel.filter((s) => this.shell.panelById.get(s.pid)); this.multiDraw(); } return r; };

// ---------------------------------------- a loose panel about one of its edges

W.edgeNearLocal = function (P, local, frac = 0.22) {
  const n = P.verts.length;
  let best = -1, bd = this.edgeLen * frac;
  for (let i = 0; i < n; i++) {
    const a = P.verts[i], b = P.verts[(i + 1) % n];
    const ab = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(local.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
    const d = a.clone().addScaledVector(ab, t).distanceTo(local);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
};

T.beginPanelHinge = function (ptr, hit, i) {
  const ws = this.ws;
  const P = hit.panel;
  const comp = [P];
  const n = P.verts.length;
  const a = P.verts[i].clone().applyMatrix4(P.M), b = P.verts[(i + 1) % n].clone().applyMatrix4(P.M);
  const axis = b.clone().sub(a).normalize();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const job = ws.moveStart(comp, ws.toLocal(hit.point));
  // The far side of the panel follows the finger round the edge (the way a
  // flap is folded), measured from where the press started: no jump.
  const c = P.centroid.clone().applyMatrix4(P.M);
  const frame = makeFrame(mid, axis, c);
  if (!frame) return null;
  const rayAngle = (p, prev) => { const r = ws.localRay(p); return r ? angleFromRay(frame, r.origin, r.direction, prev) : prev; };
  let raw = rayAngle(ptr, 0);
  const raw0 = raw;
  const M0 = P.M.clone();
  const moved = this.dragDetector(ptr, hit);
  const before = ws.snapshot();
  let ang = 0, started = false, bad = null;
  const R = (t) => new THREE.Matrix4().makeTranslation(mid.x, mid.y, mid.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, t)).multiply(new THREE.Matrix4().makeTranslation(-mid.x, -mid.y, -mid.z));
  ws.selComp = new Set(comp); ws.refreshStyles();
  ws.showEdgeAxis?.(null);
  return {
    move: (p) => {
      if (!started && !moved(p)) return;
      started = true;
      raw = rayAngle(p, raw);
      let t = raw - raw0;
      for (const s of [90, -90, 180, -180]) if (Math.abs(deg(t) - s) < 4) t = rad(s);
      ang = t;
      bad = ws.snapProblem(job, R(ang));
      P.M.copy(R(ang).multiply(M0));
      ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials();
      ws.setTag(bad ? `Not here: ${bad}` : `Swing ${Math.round(deg(ang))}° about edge ${P.edges[i].no}`, ws.shellGroup.localToWorld(mid.clone().add(new THREE.Vector3(0, ws.edgeLen * 0.4, 0))));
    },
    end: () => {
      ws.hideTag();
      P.M.copy(M0); ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials();
      if (!started) { ws.app.toast(`Drag to swing this loose ${n === 4 ? 'square' : 'panel'} about edge ${P.edges[i].no}; press nearer its middle to turn it flat on the table instead.`, 4500); return; }
      if (Math.abs(ang) < 1e-4) return;
      if (bad) { ws.app.toast(`Not turned: ${bad}. It stays where it was.`, 5000); return; }
      ws.transformComponent(comp, R(ang));
      ws.pushHistory(before);
      ws.refreshStyles();
      ws.app.toast(`Swung ${Math.round(Math.abs(deg(ang)))}° about edge ${P.edges[i].no}. Undo puts it back.`, 3500);
      ws.app.notify?.();
    },
    cancel: () => { ws.hideTag(); P.M.copy(M0); ws.updateMatrices(); ws.checkOverlaps(); ws.refreshMaterials(); },
  };
};

const pickPanelEdge = (ws, hit) => {
  const P = hit.panel;
  if (!P || ws.componentOf(P).length !== 1) return -1;
  const local = hit.local ? hit.local.clone() : ws.toLocal(hit.point).applyMatrix4(P.M.clone().invert());
  return ws.edgeNearLocal(P, local);
};
const turn0 = T.beginObjectTurn;
T.beginObjectTurn = function (ptr, hit) {
  const i = pickPanelEdge(this.ws, hit);
  if (i >= 0) return this.beginPanelHinge(ptr, hit, i);
  return turn0.call(this, ptr, hit);
};
const turnS = T.beginSolidTurn;
T.beginSolidTurn = function (ptr, hit) {
  const i = pickPanelEdge(this.ws, hit);
  if (i >= 0) return this.beginPanelHinge(ptr, hit, i);
  return turnS.call(this, ptr, hit);
};

// ------------------------------------------------- openings (Solid)
// An opening is a closed loop of free edges (edges with a face on one side
// only) in a folded object. When its corners lie in one plane and it turns
// one way all round (convex), the exact panel that would close it is shown:
// translucent green, edges outlined, with its shape and size. Adding it
// waits on the rule for which of its edges become hinges and which stay cut
// seams, so for now it is shown and described, not added.

W.findOpenings = function () {
  const sh = this.shell;
  const tol = this.edgeLen * 1e-4;
  const out = [];
  for (const comp of sh.pieces()) {
    if (comp.length < 2) continue;
    // folded: every face in its rest pose (or the whole object moved rigidly)
    const free = [];
    for (const p of comp) p.edges.forEach((e, i) => { if (e.uses.length === 1 && !(this.isSeamed && this.isSeamed(p, i))) { const w = sh.worldPoly(p); free.push({ p, i, a: w[i], b: w[(i + 1) % w.length] }); } });
    if (free.length < 3) continue;
    const used = new Set();
    for (let s = 0; s < free.length; s++) {
      if (used.has(s)) continue;
      const loop = [s];
      used.add(s);
      let cur = free[s].b, ok = false;
      for (let guard = 0; guard < free.length; guard++) {
        if (cur.distanceTo(free[s].a) < tol) { ok = true; break; }
        const nx = free.findIndex((f, j) => !used.has(j) && (f.a.distanceTo(cur) < tol || f.b.distanceTo(cur) < tol));
        if (nx < 0) break;
        used.add(nx); loop.push(nx);
        cur = free[nx].a.distanceTo(cur) < tol ? free[nx].b : free[nx].a;
      }
      if (!ok || loop.length < 3) continue;
      // corners in order
      const pts = [];
      let at = free[loop[0]].a;
      for (const j of loop) { const f = free[j]; pts.push(at.clone()); at = f.a.distanceTo(at) < tol ? f.b : f.a; }
      const c = pts.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(pts.length);
      const n = new THREE.Vector3();
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
      if (n.lengthSq() < 1e-16) continue;
      n.normalize();
      // A rim, not the outline of a net lying flat: the faces along it stand
      // out of its plane.
      if (loop.every((j) => Math.abs(sh.worldNormal(free[j].p).normalize().dot(n)) > 0.999)) continue;
      const dev = Math.max(...pts.map((v) => Math.abs(v.clone().sub(c).dot(n))));
      const planar = dev < this.edgeLen * 1e-4;
      let convex = planar;
      if (planar) {
        let sign = 0;
        for (let i = 0; i < pts.length && convex; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length], d = pts[(i + 2) % pts.length];
          const t = b.clone().sub(a).cross(d.clone().sub(b)).dot(n);
          if (Math.abs(t) < 1e-12) continue;
          if (!sign) sign = Math.sign(t); else if (Math.sign(t) !== sign) convex = false;
        }
      }
      const lens = pts.map((v, i) => v.distanceTo(pts[(i + 1) % pts.length]));
      out.push({ comp, pts, centre: c, normal: n, planar, convex, dev, sides: pts.length, lens, edges: loop.map((j) => ({ pid: free[j].p.id, i: free[j].i })) });
    }
  }
  return out;
};

W.openingText = function (o) {
  const mm = (x) => Math.round(x * 1000);
  const same = o.lens.every((l) => Math.abs(l - o.lens[0]) < this.edgeLen * 1e-4);
  const shape = { 3: 'triangle', 4: 'four-sided', 5: 'five-sided', 6: 'six-sided' }[o.sides] || `${o.sides}-sided`;
  if (!o.planar) return `an opening of ${o.sides} edges that is not flat (its corners are up to ${mm(o.dev)} mm out of one plane), so no single flat panel closes it`;
  if (!o.convex) return `a flat ${shape} opening that turns inward somewhere, so no single convex panel closes it`;
  return `a flat ${shape} opening: the panel that closes it has ${same ? `${o.sides} edges of ${mm(o.lens[0])} mm` : `edges of ${o.lens.map(mm).join(', ')} mm`}`;
};

W.showOpenings = function (list) {
  if (this.openGroup) { this.shellGroup.remove(this.openGroup); this.openGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); this.openGroup = null; }
  this.openings = list && list.length ? list : null;
  if (!this.openings) return;
  const g = new THREE.Group();
  g.userData.ui = true; g.name = 'openings';
  for (const o of list) {
    const good = o.planar && o.convex;
    const lift = o.normal.clone().multiplyScalar(-this.edgeLen * 0.002);
    const pts = o.pts.map((v) => v.clone().add(lift));
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: good ? '#2fbf5a' : '#d8452f', dashSize: this.edgeLen * 0.08, gapSize: this.edgeLen * 0.05, depthTest: false, transparent: true }));
    line.computeLineDistances(); line.renderOrder = 9; line.raycast = () => {};
    g.add(line);
    if (good) {
      const pos = [], idx = [];
      for (const v of pts) pos.push(v.x, v.y, v.z);
      for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#2fbf5a', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
      fill.renderOrder = 8; fill.raycast = () => {}; fill.userData.opening = o;
      g.add(fill);
    }
  }
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.openGroup = g;
};

// Shown in Solid whenever the folded objects have openings; refreshed after edits.
const update4 = W.update;
W.update = function (dt) {
  update4.call(this, dt);
  const want = this.state.mode === 'solid' && !this.anim && !this.clean;
  if (!want) { if (this.openGroup) this.showOpenings(null); this.openKey = ''; return; }
  const key = `${this.history ? this.history.length : 0}|${this.future ? this.future.length : 0}|${this.shell.panels.length}|${this.state.mode}`;
  if (key === this.openKey) return;
  this.openKey = key;
  const list = this.findOpenings();
  this.showOpenings(list);
  if (list.length && list.length !== (this.openSaid || 0)) {
    const good = list.filter((o) => o.planar && o.convex);
    this.app.toast(`${list.length === 1 ? 'An opening' : `${list.length} openings`} found (dashed): ${this.openingText(list[0])}. The panel is shown in green; adding it comes once the rule for its hinges and cut seams is settled.`, 6500);
    this.openSaid = list.length;
    this.openGood = good.length;
  } else if (!list.length) this.openSaid = 0;
};

// ------------------------------------- reshaping may open a glued seam
// Pulling apart two edges that were joined while folding opens that seam
// (the form stays open for further work) instead of refusing the move.
// Faces passing through or overlapping each other still stop it.
const posed0 = W.modifyPosedProblem;
W.modifyPosedProblem = function (job) {
  const keep = this.comp.seams;
  const side = (k) => k.slice(0, k.lastIndexOf('#'));
  const mine = keep.filter(([a, b]) => job.ids.has(side(a)) || job.ids.has(side(b)));
  if (!mine.length) return posed0.call(this, job);
  this.comp.seams = keep.filter((x) => !mine.includes(x));
  let r;
  try { r = posed0.call(this, job); } finally { this.comp.seams = keep; }
  return r;
};
// the glued seams of the job's object that its current pose pulls apart
W.seamsPulledApart = function (job) {
  const tol = this.edgeLen * 1e-5, sh = this.shell;
  const side = (k) => k.slice(0, k.lastIndexOf('#'));
  return this.comp.seams.filter(([a, b]) => {
    if (!job.ids.has(side(a)) && !job.ids.has(side(b))) return false;
    const A = sh.panelById.get(side(a)), B = sh.panelById.get(side(b));
    if (!A || !B) return false;
    const i = +a.slice(a.lastIndexOf('#') + 1), j = +b.slice(b.lastIndexOf('#') + 1);
    const wa = sh.worldPoly(A), wb = sh.worldPoly(B);
    return !(wa[i].distanceTo(wb[(j + 1) % wb.length]) < tol && wa[(i + 1) % wa.length].distanceTo(wb[j]) < tol);
  });
};
const finish0 = W.modifyFinish;
W.modifyFinish = function (job) {
  job.opens = this.seamsPulledApart(job);
  const r = finish0.call(this, job);
  if (job.opens && job.opens.length) {
    const gone = new Set(job.opens.map((x) => x.join('~')));
    this.comp.seams = this.comp.seams.filter((x) => !gone.has(x.join('~')));
    this.lastOpened = job.opens.length;
    setTimeout(() => this.app.toast(`Reshaped; ${job.opens.length} glued seam${job.opens.length === 1 ? '' : 's'} opened, so the form is open for further changes (Undo closes ${job.opens.length === 1 ? 'it' : 'them'} again).`, 5000), 0);
  }
  return r;
};
