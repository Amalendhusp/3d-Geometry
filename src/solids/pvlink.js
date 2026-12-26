// Linked previews, part two.
//  - Each object's preview can be dragged to another place on the table (one
//    finger on it): only that object's preview moves, all its pieces
//    together, at the same scale and turned the same way; the other previews
//    and the models stay where they are. Its flat net and its folded form
//    each keep their own place. Previews may overlap.
//  - No labels float over the previews: a face tapped on either side lights
//    on both (below), which shows which preview belongs to which object.
//  - A face tapped on the model lights up on its preview, and a face tapped
//    on a preview lights up on the model (both stay lit until another tap).
//  - Solid Modify shows the net by itself and keeps it up to date while you
//    drag.
//  - Modify / Edit draws the edges that can move now in green; the others
//    can still be picked, and a tap on one says what holds it.
//  - An Alternate bar beside the preview pages through other nets of an
//    object in the preview only; Use puts the one shown in place (one Undo
//    step). The model is not touched while browsing.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { solvePlanar, checkForm } from './vertexedit.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const rnd = (x) => Math.round(x * 1e6);
const push0 = W.pushHistory;
const $ = (s) => document.querySelector(s);

// ------------------------------------------------------------ placement

// Which previews are up: '2d' (flat nets), '3d' (folded forms; a form that
// is moving counts as one) or both ('2d+3d'). When this changes, the
// previews that were not moved by hand are laid out afresh.
W.pvKindKey = function (items) {
  const ks = new Set();
  for (const it of items || []) ks.add(it.kind === '2d' ? '2d' : '3d');
  return ks.size ? [...ks].sort().join('+') : this.previewKindNow();
};

// Each object's preview has its own place: an offset per object and per
// kind of preview ('2d' net or '3d' form). An object is named by its oldest
// face, so its preview keeps its place while faces are added to it. A zero
// offset: where the layout puts it.
const age = (id) => { const [a, b] = String(id).split(':').map(Number); return (a || 0) * 1000 + (b || 0); };
W.pvObjKey = function (ids) {
  let best = null;
  for (const id of ids || []) if (best === null || age(id) < age(best) || (age(id) === age(best) && String(id) < String(best))) best = id;
  return String(best);
};
const kindClass = (kind) => (kind === '2d' ? '2d' : '3d');
W.pvGroupKey = function (it) { return `${it.obj}|${it.kc || kindClass(it.kind)}`; };
W.pvOffsetFor = function (key) {
  if (!this.pvOffsets) this.pvOffsets = new Map();
  let v = this.pvOffsets.get(key);
  if (!v) { v = new THREE.Vector3(); this.pvOffsets.set(key, v); }
  return v;
};

// While Alternate is browsing an object, its preview is that net.
const key0 = W.previewKey;
W.previewKey = function (comp, kind) {
  const k = key0.call(this, comp, kind);
  const a = this.pvAlt;
  if (a && !a.inModel && a.index >= 0 && a.objKey === comp.map((p) => p.id).sort().join(',')) return `${k}|alt${a.index}`;
  return k;
};
const net0 = W.previewNet;
W.previewNet = function (comp) {
  const a = this.pvAlt;
  if (a && !a.inModel && a.index >= 0 && a.r && a.objKey === comp.map((p) => p.id).sort().join(',')) {
    const g = this.pvAltPolys(a.r, a.index);
    if (g) return { ok: true, groups: [g], badIds: new Set(), pairs: 0, reason: null, alt: true };
  }
  return net0.call(this, comp);
};
const folded0 = W.previewFolded;
W.previewFolded = function (comp) {
  const a = this.pvAlt;
  if (a && !a.inModel && a.index >= 0 && a.objKey === comp.map((p) => p.id).sort().join(',')) return this.previewNet(comp);
  return folded0.call(this, comp);
};

// The faces of option `i` of an Alternate search, flat, face down.
W.pvAltPolys = function (r, i) {
  const o = r.options[i];
  if (!o) return null;
  const sub = r.sub;
  if (o.Ms) { for (const p of sub.panels) { const m = o.Ms.get(p.id); if (m) p.M.copy(m); } } else {
    sub.setLayout(o.hinges);
    for (const p of sub.panels) p.M.identity();
    const F = sub.forest();
    sub.applyForest(F, sub.flatAngles(F));
  }
  const P0 = sub.panels[0];
  const n = sub.worldNormal(P0).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, -1, 0));
  return sub.panels.map((p) => ({ id: p.id, verts: sub.worldPoly(p).map((v) => v.applyQuaternion(q)) }));
};

// Each preview item knows its object (obj) and kind (kc). A preview moved by
// hand sits at the same place relative to the model (not to the table, whose
// size itself follows the previews): its corner at the model's right-hand
// far corner, plus the offset its drag gave it. Only its own items move (an
// object's net may be several pieces: they move together).
const layout0 = W.previewLayout;
W.previewLayout = function () {
  const L = layout0.call(this);
  this.pvKindCur = this.pvKindKey(L.items);
  const groups = new Map();
  for (const it of L.items) {
    const row = L.report && L.report[it.k];
    it.obj = this.pvObjKey(row && row.ids ? row.ids : it.ids);
    it.kc = kindClass(it.kind);
    const key = this.pvGroupKey(it);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  // (offsets of objects that are gone are forgotten)
  if (this.pvOffsets) {
    const objs = new Set((L.report || []).map((r) => this.pvObjKey(r.ids)));
    for (const key of [...this.pvOffsets.keys()]) if (!objs.has(key.slice(0, key.lastIndexOf('|')))) this.pvOffsets.delete(key);
  }
  let anchor = null;
  for (const [key, its] of groups) {
    const off = this.pvOffsets && this.pvOffsets.get(key);
    if (!off || off.lengthSq() === 0) continue;
    if (!anchor) {
      const mb = new THREE.Box3();
      for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
      anchor = mb.isEmpty() ? new THREE.Vector3() : new THREE.Vector3(mb.max.x + this.edgeLen * 0.5, 0, mb.min.z);
    }
    const ib = new THREE.Box3();
    for (const it of its) for (const w of it.polys) for (const v of w) ib.expandByPoint(v);
    const d = anchor.clone().add(off).sub(new THREE.Vector3(ib.min.x, 0, ib.min.z));
    for (const it of its) { it.placed = true; for (const w of it.polys) for (const v of w) { v.x += d.x; v.z += d.z; } }
  }
  return L;
};

const build0 = W.previewBuild;
W.previewBuild = function (items) {
  build0.call(this, items);
  if (this.pvGroup) this.pvDrawFaceLink();
};

// ---------------------------------------------------------------- picking

// The preview face under a screen ray: { item, j, id, k, point (shell frame), dist (world) }.
W.pvPick = function (ray) {
  if (!this.pvItems || !this.pvGroup || !ray) return null;
  const o = this.toLocal(ray.origin);
  const d = this.toLocal(ray.origin.clone().add(ray.direction)).sub(o).normalize();
  const R = new THREE.Ray(o, d);
  let best = null;
  const hit = new THREE.Vector3();
  // (where two previews lie together, the one moved last is on top)
  const eps = this.edgeLen * 1e-4;
  const top = (it) => (this.pvLastDragged && it.obj !== undefined && this.pvGroupKey(it) === this.pvLastDragged ? 1 : 0);
  for (const it of this.pvItems) {
    it.polys.forEach((w, j) => {
      for (let i = 1; i < w.length - 1; i++) {
        if (!R.intersectTriangle(w[0], w[i], w[i + 1], false, hit)) continue;
        const t = hit.distanceTo(o);
        if (!best || t < best.t - eps || (t <= best.t + eps && top(it) > top(best.item))) best = { item: it, j, id: it.ids && it.ids[j], k: it.k, point: hit.clone(), t };
      }
    });
  }
  if (!best) return null;
  this.shellGroup.updateWorldMatrix(true, false);
  best.dist = this.shellGroup.localToWorld(best.point.clone()).distanceTo(ray.origin);
  return best;
};

// --------------------------------------------------------- face link

W.linkFace = function (id, from) {
  this.linkFaceId = id || null;
  this.linkFaceFrom = from || null;
  this.pvDrawFaceLink();
  this.refreshStyles();
  if (id) {
    const P = this.shell.panelById.get(id);
    if (P) {
      const onPv = this.pvItems && this.pvItems.find((it) => it.ids && it.ids.includes(id));
      this.app.toast(from === 'preview' ? `Face P${P.no}: lit on the model too.` : onPv ? `Face P${P.no}: lit on the ${(onPv.kind || this.previewKindNow()) === '2d' ? 'net' : 'form'} preview too.` : `Face P${P.no}.`, 2500);
    }
  }
};

const state0 = W.panelState;
W.panelState = function (p) {
  if (this.linkFaceId && p.id === this.linkFaceId && !this.clean) return 'face';
  return state0.call(this, p);
};

W.pvDrawFaceLink = function () {
  if (this.pvFaceMesh) {
    if (this.pvFaceMesh.parent) this.pvFaceMesh.parent.remove(this.pvFaceMesh);
    this.pvFaceMesh.geometry.dispose();
    this.pvFaceMesh = null;
  }
  const id = this.linkFaceId;
  if (!id || !this.pvGroup || !this.pvItems) return;
  const pos = [], idx = [];
  let n = 0;
  for (const it of this.pvItems) it.polys.forEach((w, j) => {
    if (!it.ids || it.ids[j] !== id) return;
    for (const v of w) pos.push(v.x, v.y + this.edgeLen * 0.004, v.z);
    for (let i = 1; i < w.length - 1; i++) idx.push(n, n + i, n + i + 1);
    n += w.length;
  });
  if (!n) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#f28c28', transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthTest: false }));
  m.renderOrder = 11; m.raycast = () => {}; m.userData.ui = true;
  this.pvGroup.add(m);
  this.pvFaceMesh = m;
};

// A tap on a face of the model, with a preview showing: light it on both.
const tap0 = W.tap;
W.tap = function (ptr) {
  const pvOn = this.previewIsOn() && this.pvItems && this.pvItems.length;
  if (pvOn && ptr && ptr.ray) {
    const pv = this.pvPick(ptr.ray);
    const hit = ptr.pick ? ptr.pick() : null;
    if (pv && (!hit || !hit.panel || (hit.distance > pv.dist && !(this.modelFirst && this.modelFirst(hit))))) { this.pvTapped(pv); return; }
  }
  // A tap that places, removes or changes something is not a face link.
  const placing = !!this.placing, hist = this.history ? this.history.length : 0;
  const r = tap0.call(this, ptr);
  if (pvOn && ptr && ptr.pick && !placing && !this.placing && (this.history ? this.history.length : 0) === hist) {
    const hit = ptr.pick();
    if (hit && hit.panel) this.linkFace(hit.panel.id, 'model');
    else if (this.linkFaceId) this.linkFace(null);
  }
  return r;
};

W.pvTapped = function (pv) {
  if (pv.id) this.linkFace(pv.id, 'preview');
  this.pvAltFocus(pv.k);
};

// ----------------------------------------------------- dragging a preview

const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (!this.active.has(ptr.id) && ptr.kind === 'screen' && ptr.ray && ws.previewIsOn() && ws.pvItems && ws.pvItems.length && !ws.placing && !(ws.drawIsOn && ws.drawIsOn())) {
    // A corner or edge within reach in Modify / Edit comes first.
    const pv = ws.state.tool === 'modify2d' && ws.modifyPickAt(ptr) ? null : ws.pvPick(ptr.ray);
    if (pv) {
      const hit = ptr.pick();
      if (!hit || !hit.panel || (hit.distance > pv.dist + 1e-6 && !(ws.modelFirst && ws.modelFirst(hit)))) {
        const g = this.beginPreviewDrag(ptr, pv);
        if (g) { this.active.set(ptr.id, g); return true; }
      }
    }
  }
  return down0.call(this, ptr, override);
};

// Dragging moves the preview pressed, and only it: the object's whole
// preview (all the pieces of its net), held under the finger for the whole
// drag, even where it passes over another preview.
// opts.tap(q): what a press that never moved does (by default, light the face).
T.beginPreviewDrag = function (ptr, pv, opts = {}) {
  const ws = this.ws;
  const it0 = pv.item;
  if (!it0 || it0.obj === undefined) return null;
  const key = ws.pvGroupKey(it0);
  const mine = ws.pvItems.filter((it) => ws.pvGroupKey(it) === key);
  const off = ws.pvOffsetFor(key);
  const word = it0.kind === '2d' ? 'Net' : 'Form';
  const box = new THREE.Box3();
  for (const it of mine) for (const w of it.polys) for (const v of w) box.expandByPoint(v);
  const size0 = box.getSize(new THREE.Vector3());
  const mb = new THREE.Box3();
  for (const p of ws.shell.panels) for (const v of ws.shell.worldPoly(p)) mb.expandByPoint(v);
  // In the model-relative terms used above: where this preview is now.
  if (off.lengthSq() === 0) {
    if (!mb.isEmpty() && !box.isEmpty()) off.set(box.min.x - (mb.max.x + ws.edgeLen * 0.5), 0, box.min.z - mb.min.z);
    if (off.lengthSq() === 0) off.set(1e-6, 0, 0);
    // (the preview as drawn is at this offset: a drag moves it from there)
    if (!ws.pvPrevOffs) ws.pvPrevOffs = new Map();
    ws.pvPrevOffs.set(key, off.clone());
  }
  const off0 = off.clone();
  // (the point you hold stays under your finger: it slides on a level plane at its height)
  const ref = { dist: 0, stick: true, y: pv.point ? Math.max(0, pv.point.y) : 0 };
  const p0 = this.surfacePoint(ptr, ref);
  if (!p0) return null;
  let moved = false;
  const limit = Math.max(0.004, ws.edgeLen * 0.06);
  // The preview may go anywhere near the model: the table and the mat grow
  // to hold it (it is kept within reach, so it never wanders off).
  const c0 = box.getCenter(new THREE.Vector3()).sub(off0);   // the centre is (model anchor + offset + half size)
  const reach = Math.max(0.6, ws.edgeLen * 4);
  const T0 = mb.isEmpty() ? null : { minX: mb.min.x - reach - size0.x / 2, maxX: mb.max.x + reach + size0.x / 2, minZ: mb.min.z - reach - size0.z / 2, maxZ: mb.max.z + reach + size0.z / 2 };
  const apply = () => { ws.pvSig = ''; ws.previewRefresh(); };
  return {
    move: (p) => {
      const q = this.surfacePoint(p, ref);
      if (!q) return;
      const d = q.clone().sub(p0); d.y = 0;
      if (!moved && d.length() < limit) return;
      moved = true;
      const next = off0.clone().add(d);
      if (T0) { const c = c0.clone().add(next); next.x += THREE.MathUtils.clamp(c.x, T0.minX, T0.maxX) - c.x; next.z += THREE.MathUtils.clamp(c.z, T0.minZ, T0.maxZ) - c.z; }
      off.copy(next);
      ws.pvLastDragged = key;
      apply();
    },
    end: (q) => {
      if (!moved) { if (opts.tap) opts.tap(q); else ws.pvTapped(pv); return; }
      ws.app.toast(`${word} preview moved (only this object's; the others stay where they are). It stays there while you work.`, 2500);
      ws.app.notify?.();
    },
    cancel: () => { off.copy(off0); apply(); },
    // (an offset set at the start but never moved stays: it reproduces the same place)
  };
};

// ------------------------------------------------- Solid Modify: live net

const setTool0 = W.setModeTool;
W.setModeTool = function (key) {
  const was = this.state.mtool;
  const r = setTool0.call(this, key);
  const now = this.state.mtool;
  if (this.state.mode === 'solid' && now === 'modify' && was !== 'modify' && !this.previewIsOn()) {
    this.previewOn = this.previewOn || { shape: false, solid: false };
    this.previewOn.solid = true; this.pvAuto = true; this.pvSig = '';
    this.previewRefresh();
    this.app.notify?.();
  } else if (was === 'modify' && now !== 'modify' && this.pvAuto) {
    this.pvAuto = false;
    if (this.previewOn) this.previewOn.solid = false;
    this.previewHide();
    this.app.notify?.();
  }
  this.edgeMobility = null;
  this.edgeMobilityKey = '';
  return r;
};
const toggle0 = W.togglePreview;
W.togglePreview = function () { this.pvAuto = false; return toggle0.call(this); };

const update0 = W.update;
W.update = function (dt) {
  update0.call(this, dt);
  // While a corner or edge is being dragged, the preview follows every other frame.
  if (this.previewIsOn() && !this.anim && this.tools && this.tools.active && this.tools.active.size && this.state.tool === 'modify2d') {
    this.pvLive = (this.pvLive || 0) + 1;
    if (this.pvLive % 2 === 0) this.previewRefresh();
  }
  this.pvAltPlace();
  this.edgeMobilityTick();
};

// ----------------------------------------------- edges that can move now

// For each edge of an object: can it move at all just now (within its face
// plane, either way), with every face staying flat and the form valid?
// Worked out from the corner model the reshape uses; cached until the
// geometry changes. Objects with many faces are skipped (the check would
// cost too much to redo after every edit).
W.edgeMobilityFor = function (comp) {
  const sh = this.shell;
  const pcs = this.objectPieces(comp);
  if (pcs.length > 40) return null;
  const tol = this.edgeLen * 1e-5;
  const pts = [];
  const keyOf = (v) => { for (let k = 0; k < pts.length; k++) if (pts[k].distanceTo(v) < tol) return k; pts.push(v.clone()); return pts.length - 1; };
  const faces = [], edges = new Map(), byPc = new Map();
  for (const pc of pcs) {
    const ks = pc.verts.map(keyOf);
    byPc.set(pc.id, ks);
    const panel = sh.panelById.get(`${pc.id}:0`);
    faces.push({ id: panel ? `P${panel.no}` : 'inside', keys: ks, planar: ks.length > 3, hidden: !panel });
    if (panel) ks.forEach((a, i) => { const b = ks[(i + 1) % ks.length]; const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (!edges.has(k)) edges.set(k, [a, b]); });
  }
  const start = new Map(pts.map((v, k) => [k, v]));
  const model = { pos: start, faces, edges: [...edges.values()], open: !this.restClosed(comp) };
  const step = this.edgeLen * 0.04;
  const out = new Map();
  for (const pc of pcs) {
    const ks = byPc.get(pc.id);
    const panel = sh.panelById.get(`${pc.id}:0`);
    if (!panel) continue;
    const n = ks.length;
    const c = pc.verts.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(n);
    const nrm = new THREE.Vector3().subVectors(pc.verts[1], pc.verts[0]).cross(new THREE.Vector3().subVectors(pc.verts[2], pc.verts[0])).normalize();
    for (let i = 0; i < n; i++) {
      const a = ks[i], b = ks[(i + 1) % n];
      const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (out.get(ek) && out.get(ek).ok) continue;
      const pins = new Set(ks.filter((k) => k !== a && k !== b));
      const va = pc.verts[i], vb = pc.verts[(i + 1) % n];
      const across = new THREE.Vector3().crossVectors(nrm, vb.clone().sub(va)).normalize();
      if (across.dot(va.clone().add(vb).multiplyScalar(0.5).sub(c)) < 0) across.negate();
      let ok = false, why = null;
      for (const s of [1, -1]) {
        const targets = new Map([[a, start.get(a).clone().addScaledVector(across, s * step)], [b, start.get(b).clone().addScaledVector(across, s * step)]]);
        const r = solvePlanar(model, start, pins, targets);
        if (r.dev > 1e-6) { why = why || `face ${r.face || 'next to it'} would bend out of plane`; continue; }
        const f = checkForm(model, r.P);
        if (f) { why = why || f; continue; }
        ok = true; break;
      }
      const prev = out.get(ek);
      out.set(ek, { ok, why: ok ? null : (prev && prev.why) || why, faces: [...(prev ? prev.faces : []), { pid: panel.id, i }] });
    }
  }
  // Per panel edge: { ok, why }.
  const res = new Map();
  for (const v of out.values()) for (const f of v.faces) res.set(`${f.pid}#${f.i}`, { ok: v.ok, why: v.why });
  return res;
};

W.edgeMobilityTick = function () {
  const want = this.state.tool === 'modify2d' && !this.anim && !(this.tools && this.tools.active && this.tools.active.size);
  if (!want) { if (this.mobLines) this.showMobility(null); return; }
  // Recomputed after any edit, undo or redo (and on a change of mode).
  const key = `${this.shell.panels.length}|${this.history ? this.history.length : 0}|${this.future ? this.future.length : (this.redoStack ? this.redoStack.length : 0)}|${this.state.mode}|${this.shell.panels.length ? this.shell.panels[0].verts.map((v) => rnd(v.x) + rnd(v.y)).join(',') : ''}`;
  if (key === this.edgeMobilityKey && this.edgeMobility) return;
  this.edgeMobilityKey = key;
  const all = new Map();
  for (const comp of this.shell.pieces()) {
    const m = this.edgeMobilityFor(comp);
    if (m) for (const [k, v] of m) all.set(k, v);
  }
  this.edgeMobility = all;
  this.showMobility(all);
};

W.showMobility = function (mob) {
  if (this.mobLines) { this.shellGroup.remove(this.mobLines); this.mobLines.geometry.dispose(); this.mobLines.material.dispose(); this.mobLines = null; }
  if (!mob || !mob.size) return;
  const sh = this.shell;
  const pos = [];
  const seen = new Set();
  for (const [k, v] of mob) {
    if (!v.ok) continue;
    const c = k.lastIndexOf('#');
    const P = sh.panelById.get(k.slice(0, c));
    if (!P) continue;
    const i = +k.slice(c + 1);
    const e = P.edges[i];
    if (e && seen.has(e)) continue;
    if (e) seen.add(e);
    const w = sh.worldPoly(P);
    const n = sh.worldNormal(P).normalize().multiplyScalar(this.edgeLen * 0.006);
    const a = w[i].clone().add(n), b = w[(i + 1) % w.length].clone().add(n);
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  if (!pos.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#2fbf5a', transparent: true, opacity: 0.95 }));
  l.renderOrder = 6; l.raycast = () => {}; l.userData.ui = true; l.name = 'mobility';
  this.shellGroup.add(l);
  this.mobLines = l;
  this.mobCount = pos.length / 6;
};

// A tap on an edge that cannot move says what holds it.
const modify0 = T.beginModify;
T.beginModify = function (ptr, hit, picked = null) {
  const g = modify0.call(this, ptr, hit, picked);
  if (!g) return g;
  const ws = this.ws;
  const P = hit.panel;
  const grab = picked || (ws.modifyGrab && ws.modifyGrab(P, hit.local));
  let dragged = false;
  const move1 = g.move, end1 = g.end;
  g.move = (p) => { move1(p); if (ws.tagText && /^(Stopped|.*\+|.*mm)/.test(ws.tagText)) dragged = true; };
  g.end = () => {
    const hist = ws.history ? ws.history.length : 0;
    end1();
    const changed = ws.history && ws.history.length !== hist;
    if (changed || dragged || !grab || grab.kind !== 'edge') return;
    const m = ws.edgeMobility && ws.edgeMobility.get(`${P.id}#${grab.edges[0]}`);
    if (m && !m.ok) ws.app.toast(`This edge cannot move just now: ${m.why || 'the faces around it hold it'}. Edges that can move are drawn green.`, 5000);
  };
  return g;
};

// --------------------------------------------------- Alternate, browsing

W.pvAltFocus = function (k) {
  this.pvAltK = k;
  this.pvAltPlace(true);
};

// Stop browsing. A layout tried out in the workspace goes back to yours
// (keep = true keeps it instead, as one Undo step).
W.pvAltStop = function (keep = false) {
  const a = this.pvAlt;
  if (!a) return;
  this.pvAlt = null;
  if (a.inModel && a.index >= 0) {
    if (keep) push0.call(this, a.S0);
    else { this.restoreSnapshot(a.S0); this.pvSettleShape(); }
  }
  this.pvSig = '';
  if (this.previewIsOn()) this.previewRefresh();
  this.app.notify?.();
};

// A layout swapped in at once is not a form in motion: the preview keeps its
// kind (no "live" copy for a moment).
W.pvSettleShape = function () {
  if (!this.pvMotion) return;
  for (const comp of this.shell.pieces()) {
    const key = comp.map((p) => p.id).sort().join(',');
    const m = this.pvMotion.get(key);
    if (m) { m.sig = this.previewShapeSig(comp); m.t = -Infinity; }
  }
};

// Lay option i of the search out in the workspace in place of the object's
// own layout (which a.S0 holds). Returns null, or why it cannot be shown.
W.pvAltShowInModel = function (a, i) {
  this.restoreSnapshot(a.S0);
  const o = a.r.options[i];
  if (!o) return 'no such net';
  if (!o.Ms) {
    const sub = a.r.sub;
    sub.setLayout(o.hinges);
    for (const p of sub.panels) p.M.identity();
    const F = sub.forest();
    sub.applyForest(F, sub.flatAngles(F));
    o.Ms = new Map(sub.panels.map((p) => [p.id, p.M.clone()]));
  }
  const ids = new Set(a.objKey.split(','));
  const comp = this.shell.panels.filter((p) => ids.has(p.id));
  const r = { ...a.r, choice: o };
  const ok = this.applyAlternate(comp, r);
  if (!ok.ok) { this.restoreSnapshot(a.S0); return ok.why; }
  this.updateMatrices?.();
  this.checkOverlaps?.();
  this.refreshStyles();
  this.pvSettleShape();
  return null;
};

// Browse: d = +1 / -1 (the next / previous other net), shown in the preview only.
W.pvAltStep = function (d) {
  const sh = this.shell;
  const objs = sh.pieces();
  const keyOf = (c) => c.map((p) => p.id).sort().join(',');
  // (the object being browsed, even if the layout shown changed the order)
  let k = Math.min(this.pvAltK || 0, objs.length - 1);
  if (this.pvAlt) { const j = objs.findIndex((c) => keyOf(c) === this.pvAlt.objKey); if (j >= 0) k = j; }
  const comp = objs[k];
  if (!comp) return;
  const objKey = keyOf(comp);
  let a = this.pvAlt;
  if (!a || a.objKey !== objKey) {
    const saved = this.altState;
    this.altState = null;
    let r;
    try { r = this.findAlternate(comp, { budgetMs: 900 }); } finally { this.altState = saved; }
    if (r.error) { this.app.toast(`Object ${k + 1}: ${r.short || r.error}.`, 4000); return; }
    // A flat (or part-folded) net: each other net is laid out here in the
    // workspace, and the preview keeps showing the form it folds into. A
    // closed form stays as it is and the preview shows the other nets.
    const inModel = this.state.mode === 'shape' && this.previewStateOf(comp) !== 'closed';
    a = this.pvAlt = { objKey, k, r, index: -1, inModel, S0: inModel ? this.snapshot() : null };
  }
  const n = a.r.options.length;
  let i = a.index < 0 ? (d > 0 ? 0 : n - 1) : (a.index + d + n) % n;
  if (a.inModel) {
    this.tools.finishAll?.();
    let why = this.pvAltShowInModel(a, i);
    // (an option with no room beside the other objects is passed over)
    for (let tries = 1; why && tries < n; tries++) { i = (i + (d < 0 ? -1 : 1) + n) % n; why = this.pvAltShowInModel(a, i); }
    if (why) { a.index = -1; this.app.toast(`Object ${k + 1}: no other net can be laid out here (${why}).`, 4500); this.pvAltPlace(true); return; }
    // (the first one frames the model and its preview together)
    this.pvGlideCheck = a.index < 0 ? 'fit' : true;
  }
  a.index = i;
  this.pvSig = '';
  this.previewRefresh();
  this.app.notify?.();
};

// Use the net being shown: Alternate on that one object, choosing it.
W.pvAltUse = function () {
  const a = this.pvAlt;
  if (!a || a.index < 0) return;
  const want = a.r.options[a.index];
  const tail = `${want && want.cuts ? ` (${want.cuts} extra cut${want.cuts === 1 ? '' : 's'})` : ''}. Undo brings back the one before.`;
  if (a.inModel) {
    // Already laid out: keep it (one Undo step), with its folded form still beside it.
    this.pvAltStop(true);
    const objKey = a.objKey;
    this.altState = { objKey, shown: a.r.options.slice(0, a.index + 1).map((o) => o.sig) };
    this.netCycle = null;
    const x = { k: a.k, label: `Object ${a.k + 1}`, changed: true, name: a.r.name, index: a.index, count: a.r.options.length, exhaustive: a.r.exhaustive, cuts: want.cuts, pieces: want.pieces, ids: objKey.split(',') };
    this.setAlternateReport({ summary: `Alternate net ${a.index + 1} of ${a.r.options.length}${a.r.exhaustive ? '' : '+'} · ${a.r.name}`, rows: [x] });
    this.app.toast(`Using net ${a.index + 1} of ${a.r.options.length}${a.r.exhaustive ? '' : '+'} for Object ${a.k + 1}${tail}`, 4500);
    return;
  }
  const comp = this.shell.pieces()[a.k];
  if (!comp) { this.pvAltStop(); return; }
  // findAlternate shows the first option not yet shown: mark the ones before it.
  const objKey = comp.map((p) => p.id).sort().join(',');
  this.altState = { objKey, shown: a.r.options.slice(0, a.index).map((o) => o.sig) };
  this.pvAlt = null;
  this.selComp = new Set(comp);
  this.selTap = this.selComp;
  this.alternateNet();
  this.pvSig = '';
  this.app.toast(`Using net ${a.index + 1} of ${a.r.options.length}${a.r.exhaustive ? '' : '+'} for Object ${a.k + 1}${tail}`, 4500);
};

// The bar sits just under the preview on screen (inside the free area).
W.pvAltPlace = function (force = false) {
  // A small Alternate button beside the preview; the browsing bar only once it is tapped.
  const full = $('#pvAltBar'), btn = $('#pvAltBtn');
  if (!full || !btn) return;
  const open = !!this.pvAltOpen;
  const bar = open ? full : btn;
  const spare = open ? btn : full;
  if (!spare.hidden) spare.hidden = true;
  // Not while reshaping (the preview is there to follow the edit), never in VR.
  const show = this.previewIsOn() && this.pvItems && this.pvItems.length && !this.app.renderer?.xr?.isPresenting && this.app.space === 'solids' && this.state.tool !== 'modify2d' && !this.placing;
  if (!show) { if (!bar.hidden) bar.hidden = true; if (this.pvAlt) this.pvAltStop(true); this.pvAltOpen = false; return; }
  const objs = this.shell.pieces();
  const k = Math.min(this.pvAltK || 0, Math.max(0, objs.length - 1));
  const a = this.pvAlt;
  const txt = a && a.index >= 0 ? `Obj ${k + 1} · net ${a.index + 1}/${a.r.options.length}${a.r.exhaustive ? '' : '+'}${a.r.options[a.index].cuts ? ` · ${a.r.options[a.index].cuts} cut${a.r.options[a.index].cuts === 1 ? '' : 's'}` : ''}` : `Obj ${k + 1} · Alternate`;
  const lab = $('#pvAltLabel');
  if (lab.textContent !== txt) lab.textContent = txt;
  $('#pvAltUse').disabled = !(a && a.index >= 0);
  // While browsing, the bar sits in the strip kept free at the bottom of
  // the screen, so it never covers the model or its preview.
  bar.classList.toggle('docked', open);
  if (open) { if (bar.hidden) bar.hidden = false; if (bar.style.top) { bar.style.left = ''; bar.style.top = ''; bar.style.maxWidth = ''; } return; }
  // (the small button: not while drawing)
  if (this.drawIsOn && this.drawIsOn()) { if (!bar.hidden) bar.hidden = true; return; }
  // place under the preview of that object
  this.pvAltTick = (this.pvAltTick || 0) + 1;
  if (!force && this.pvAltTick % 3 && !bar.hidden) return;
  const box = new THREE.Box3();
  for (const it of this.pvItems) if (it.k === k) for (const w of it.polys) for (const v of w) box.expandByPoint(v);
  if (box.isEmpty()) for (const it of this.pvItems) for (const w of it.polys) for (const v of w) box.expandByPoint(v);
  const cam = this.app.camera;
  cam.updateMatrixWorld();
  const rectOf = (b) => {
    const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
      const s = this.shellGroup.localToWorld(v).project(cam);
      const x = (s.x + 1) / 2 * innerWidth, y = (1 - s.y) / 2 * innerHeight;
      r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y);
    }
    return r;
  };
  const pr = rectOf(box);
  const x0 = pr.x0, x1 = pr.x1;
  // The model on screen: the bar must not cover it (nor the preview).
  const mb = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
  const mr = mb.isEmpty() ? null : rectOf(mb);
  const f = this.app.freeRect ? this.app.freeRect() : { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
  // Never over a toolbar: between the left and right toolbars (on a phone
  // the free area runs behind them).
  const rr = (id) => { const el = document.getElementById(id); return el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null; };
  const L = rr('wsLeft'), R = rr('wsRight');
  const lo = Math.max(f.left, L ? L.right : 0) + 4, hi = Math.min(f.right, R ? R.left : innerWidth) - 4;
  // (and only while the preview is on screen: it belongs beside it)
  const pcx = (x0 + x1) / 2, pcy = (pr.y0 + pr.y1) / 2;
  if (!(pcx > lo - 20 && pcx < hi + 20 && pcy > f.top && pcy < f.bottom)) { if (!bar.hidden) bar.hidden = true; return; }
  if (bar.hidden) bar.hidden = false;
  bar.style.maxWidth = `${Math.max(160, Math.round(hi - lo))}px`;
  const w = bar.offsetWidth || 260, h = bar.offsetHeight || 44;
  const left = THREE.MathUtils.clamp((x0 + x1) / 2 - w / 2, lo, Math.max(lo, hi - w));
  const clampY = (y) => THREE.MathUtils.clamp(y, f.top + 4, Math.max(f.top + 4, f.bottom - h - 4));
  const hits = (y, r) => r && left < r.x1 && left + w > r.x0 && y < r.y1 && y + h > r.y0;
  // under the preview, else above it, else at the bottom of the free area, else the top
  const cands = [clampY(pr.y1 + 8), clampY(pr.y0 - h - 8), clampY(f.bottom - h - 4), clampY(f.top + 4)];
  const area = (y, r) => (r ? Math.max(0, Math.min(left + w, r.x1) - Math.max(left, r.x0)) * Math.max(0, Math.min(y + h, r.y1) - Math.max(y, r.y0)) : 0);
  const top = cands.find((y) => !hits(y, mr) && !hits(y, pr)) ?? cands.find((y) => !hits(y, mr)) ?? cands.slice().sort((a, b) => area(a, mr) - area(b, mr))[0];
  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
};

// Draw brings the face being painted into focus; when Draw is put away,
// the view glides back to show the model with its preview (if the preview
// is out of sight by then).
const setDraw0 = W.setDraw;
W.setDraw = function (on, tool = null) {
  const was = this.drawIsOn();
  const r = setDraw0.call(this, on, tool);
  if (was && !on && this.previewIsOn() && this.pvItems && this.pvItems.length && this.state.mode === 'shape' && !this.previewInView()) {
    this.app.camAnim = null;
    this.previewGlide();
  }
  return r;
};

// Leaving the preview ends browsing (a layout tried out in the workspace
// goes back to yours); so does Undo. Any edit made on a layout tried out in
// the workspace keeps that layout first, as its own Undo step.
const hide0 = W.previewHide;
W.previewHide = function () { if (this.pvAlt) this.pvAltStop(false); this.linkFaceId = null; return hide0.call(this); };
W.pushHistory = function (before) {
  const a = this.pvAlt;
  if (a) { this.pvAlt = null; if (a.inModel && a.index >= 0) push0.call(this, a.S0); }
  return push0.call(this, before);
};
const undo0 = W.undo;
W.undo = function () {
  const a = this.pvAlt;
  if (a && a.inModel && a.index >= 0) { this.tools.finishAll?.(); this.pvAltStop(false); this.app.toast('Back to your layout.', 2500); return; }
  if (a) this.pvAlt = null;
  return undo0.call(this);
};

// The bar's buttons (the page is already parsed when this module runs).
{
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', (e) => { e.stopPropagation(); const ws = window.app && window.app.solids; if (ws) fn(ws); }); };
  on('pvAltPrev', (ws) => ws.pvAltStep(-1));
  on('pvAltNext', (ws) => ws.pvAltStep(1));
  on('pvAltUse', (ws) => ws.pvAltUse());
  on('pvAltClose', (ws) => { const tried = ws.pvAlt && ws.pvAlt.inModel && ws.pvAlt.index >= 0; ws.pvAltStop(false); ws.pvAltOpen = false; ws.pvAltPlace(true); ws.app.toast(tried ? 'Back to your layout.' : 'Back to the current net.', 2000); });
  on('pvAltBtn', (ws) => {
    ws.pvAltOpen = true; ws.pvAltPlace(true);
    const comp = ws.shell.pieces()[Math.min(ws.pvAltK || 0, ws.shell.pieces().length - 1)];
    const closed = comp && ws.previewStateOf(comp) === 'closed';
    ws.app.toast(closed
      ? 'Alternate: ‹ › show other nets of this form in the preview (the form stays closed); Use puts the one shown in place; ✕ closes.'
      : 'Alternate: ‹ › lay other nets out here; the preview keeps the form they fold into. Use keeps one; ✕ puts yours back.', 4500);
  });
}
