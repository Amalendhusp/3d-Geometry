import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { matchClosure } from './pieces.js';

// Linked previews: a translucent counterpart of each object beside it, built
// from the geometry being worked on and rebuilt when it changes. In the
// workspace each object's counterpart follows the state it is in now:
//   a net lying flat        the 3D form it folds into
//   a closed form           its 2D net (laid flat along its hinges)
//   part way, or moving     a 3D copy of it as it is now, following the
//                           panels while they fold or unfold
// Once a form settles (no panel moved for a moment) its counterpart is
// worked out afresh from its new state. (In Solid the 2D toggle shows the
// solid's net.) Previews are read-only: nothing is added to the picking
// list, the model's pose and history are never touched.

const W = SolidsWorkspace.prototype;
const CLOSE_TYPES = ['cube', 'tetra', 'octa', 'cubocta', 'icosa', 'dodeca'];
const rnd = (x) => Math.round(x * 1e6);

W.previewKindNow = function () { return this.state.mode === 'shape' ? '3d' : '2d'; };

// How long an object counts as moving after its panels last moved (ms).
const SETTLE_MS = 400;

// An object as it is now: 'flat' (every face in one plane, facing the same
// way), 'closed' (every edge meets the face on its other side), or 'open'.
W.previewStateOf = function (comp) {
  const sh = this.shell;
  const n0 = sh.worldNormal(comp[0]).normalize(), o = sh.worldPoly(comp[0])[0];
  const tol = this.edgeLen * 1e-5;
  if (comp.every((p) => sh.worldNormal(p).normalize().dot(n0) > 1 - 1e-7 && sh.worldPoly(p).every((v) => Math.abs(v.clone().sub(o).dot(n0)) < tol))) return 'flat';
  return this.mirrorClassify && this.mirrorClassify(comp).kind === 'closed' ? 'closed' : 'open';
};

// The object's shape, independent of where it is and how it is turned (a
// move, Turn or Lift does not change it; a fold does).
W.previewShapeSig = function (comp) {
  const sh = this.shell;
  const ps = comp.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const w0 = sh.worldPoly(ps[0]);
  const o = w0[0], x = w0[1].clone().sub(o).normalize(), n = sh.worldNormal(ps[0]).normalize(), y = n.clone().cross(x);
  const r = (t) => Math.round(t * 1e6);
  return ps.map((p) => sh.worldPoly(p).map((v) => { const d = v.clone().sub(o); return `${r(d.dot(x))},${r(d.dot(y))},${r(d.dot(n))}`; }).join(';')).join('|');
};

// Is the object being folded or unfolded just now (its shape changed within
// the last moment)? Seen afresh on every layout.
W.previewMoving = function (comp, now) {
  if (!this.pvMotion) this.pvMotion = new Map();
  const key = comp.map((p) => p.id).sort().join(',');
  const sig = this.previewShapeSig(comp);
  const m = this.pvMotion.get(key);
  if (!m) { this.pvMotion.set(key, { sig, t: -Infinity, seen: now }); return false; }
  m.seen = now;
  if (m.sig !== sig) { m.sig = sig; m.t = now; }
  return now - m.t < SETTLE_MS;
};

// Which counterpart an object gets: '3d' (folded form), '2d' (net) or
// 'live' (a 3D copy as it is now).
W.previewKindFor = function (comp, moving = false) {
  if (this.state.mode !== 'shape') return this.previewKindNow();
  // Alternate folds a net up and opens it into another net of the same
  // form: the preview holds that folded form all the way through.
  const a = this.anim;
  if (a && /^alt-(fold|open)$/.test(a.label || '') && a.final && comp.some((p) => a.final.has(p))) return '3d';
  if (moving) return 'live';
  const st = this.previewStateOf(comp);
  return st === 'flat' ? '3d' : st === 'closed' ? '2d' : 'live';
};

// The object as it is now (its faces where they are).
W.previewLive = function (comp) {
  const sh = this.shell;
  return { ok: true, groups: [comp.map((p) => ({ id: p.id, verts: sh.worldPoly(p) }))], live: true };
};
W.previewIsOn = function () { return !!(this.previewOn && this.previewOn[this.state.mode]); };

// What the counterpart of an object depends on (not on where it lies).
W.previewKey = function (comp, kind) {
  const sh = this.shell;
  const ids = new Set(comp.map((p) => p.id));
  const geo = comp.map((p) => `${p.id}:${p.verts.map((v) => `${rnd(v.x)},${rnd(v.y)},${rnd(v.z)}`).join(';')}`).join('|');
  const hs = sh.edges.filter((e) => e.shared && e.uses.every((u) => ids.has(u.panel.id))).map((e) => `${e.key}${e.type[0]}`).sort().join(',');
  const sm = this.comp.seams.filter(([a, b]) => ids.has(a.slice(0, a.lastIndexOf('#'))) || ids.has(b.slice(0, b.lastIndexOf('#')))).map((x) => x.join('~')).sort().join(',');
  return `${kind}|${geo}|${hs}|${sm}`;
};

const signedVolume = (polys) => {
  let vol = 0;
  for (const w of polys) for (let i = 1; i < w.length - 1; i++) vol += w[0].dot(w[i].clone().cross(w[i + 1])) / 6;
  return vol;
};

// The folded form of an object: where its faces are when it is closed.
W.previewFolded = function (comp) {
  const sh = this.shell;
  if (comp.length < 3) return { ok: false, reason: `${comp.length === 1 ? 'a single shape does' : 'two shapes do'} not fold into a solid` };
  if (this.restClosed(comp) || !this.restFlat(comp)) {
    const polys = comp.map((p) => ({ id: p.id, verts: p.verts.map((v) => v.clone()) }));
    return { ok: true, groups: [polys], open: !this.restClosed(comp) };
  }
  if (sh.hingeComponent(comp[0]).size !== comp.length) return { ok: false, reason: 'some pieces are joined to the rest only by cut edges, not hinges' };
  const m = matchClosure(comp, CLOSE_TYPES, (p) => sh.worldPoly(p));
  if (!m.reason) return { ok: true, groups: [comp.map((p) => ({ id: p.id, verts: m.closed.get(p).map((v) => v.clone()) }))] };
  // Not a known solid: fold it, joining the edges that meet.
  const F = sh.forest();
  const z = this.zipFold(comp, F, { rest: false });
  if (z.reason) return { ok: false, reason: z.reason };
  if (!z.pairs.length) return { ok: false, reason: 'no edges can be brought together to close it' };
  if (z.open.length) return { ok: false, reason: `it only partly folds (${z.open.length} edge${z.open.length === 1 ? '' : 's'} stay open; see Info → Last Refold after Refold)` };
  const saved = sh.panels.map((p) => p.M.clone());
  const ang = sh.forestAngles(F);
  for (const [p, v] of z.x) ang.set(p, v);
  const root = comp.find((p) => !F.parent.has(p));
  sh.applyForest(F, ang, z.rootTo instanceof Map ? z.rootTo : new Map([[root, z.rootTo || root.M.clone()]]));
  const polys = comp.map((p) => ({ id: p.id, verts: sh.worldPoly(p) }));
  const inside = sh.overlaps((a, b) => comp.includes(a) && comp.includes(b)).pairs[0];
  sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  if (inside) return { ok: false, reason: `faces P${inside[0].no} and P${inside[1].no} would pass through each other` };
  if (signedVolume(polys.map((q) => q.verts)) <= 0) return { ok: false, reason: 'it would close inside out' };
  return { ok: true, groups: [polys] };
};

// The net of an object: its faces laid flat along its current hinges, one
// group per hinge-connected piece.
W.previewNet = function (comp) {
  const sh = this.shell;
  const F = sh.forest();
  const mine = new Set(comp);
  const loop = F.loops.find((e) => mine.has(e.uses[0].panel));
  if (loop) return { ok: false, reason: `hinges form a closed loop (edge ${loop.no}), so it cannot lie flat` };
  const saved = sh.panels.map((p) => p.M.clone());
  const flat = sh.flatAngles(F);
  const rootOf = sh.pieceRoots(F);
  const roots = [...new Set(comp.map((p) => rootOf.get(p)))];
  const down = new THREE.Vector3(0, -1, 0);
  const rootMs = new Map();
  for (const r of roots) rootMs.set(r, new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(r.normal.clone().normalize(), down)));
  const ang = new Map();
  for (const p of comp) if (F.parent.has(p)) ang.set(p, flat.get(p));
  for (const [p, v] of sh.forestAngles(F)) if (!ang.has(p)) ang.set(p, v);
  sh.applyForest(F, ang, rootMs);
  const groups = [];
  const badIds = new Set();
  let pairs = 0;
  for (const r of roots) {
    const piece = comp.filter((p) => rootOf.get(p) === r);
    const set = new Set(piece);
    const ov = sh.overlaps((a, b) => set.has(a) && set.has(b)).pairs;
    pairs += ov.length;
    for (const [a, b] of ov) { badIds.add(a.id); badIds.add(b.id); }
    groups.push(piece.map((p) => ({ id: p.id, verts: sh.worldPoly(p) })));
  }
  sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  // A net that overlaps itself is still shown (the overlapping faces in red):
  // it is the net this layout of hinges gives, and not a valid one.
  return { ok: true, groups, badIds, pairs, reason: pairs ? `its net overlaps itself in ${pairs} place${pairs === 1 ? '' : 's'} (red): not a valid net, Alternate or Edit the hinges` : null };
};

W.previewCache = new Map();

// The table top, as a box in the shell's frame (x and z).
W.previewTableRect = function () {
  const surf = this.app.surface;
  if (!surf || !this.app.tableSize) return null;
  // The table the model alone needs (the real table also grows to hold the
  // previews; using that here would move the previews every time it grows).
  const mb = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
  const sz = mb.isEmpty() ? new THREE.Vector3() : mb.getSize(new THREE.Vector3());
  // The table as it was for the model before the previews grew it, kept
  // while the model stays the same (so the previews never chase the table).
  const key = mb.isEmpty() ? '' : [mb.min.x, mb.min.z, mb.max.x, mb.max.z, mb.max.y].map((x) => x.toFixed(4)).join(',');
  if (this.pvTableKey !== key || !this.pvTableSize) {
    const Wm = Math.max(sz.x, sz.z, sz.y) + 2 * this.edgeLen;
    const cur = this.pvItems && this.pvItems.length ? null : this.app.tableSize;
    this.pvTableSize = cur ? { tw: cur.tw, td: cur.td } : { tw: Math.max(1.0, Wm + 0.45), td: Math.max(0.7, Wm + 0.35) };
    this.pvTableKey = key;
  }
  const t = this.pvTableSize;
  this.shellGroup.updateWorldMatrix(true, false);
  surf.updateWorldMatrix(true, false);
  const m = 0.02;
  const r = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const w = surf.localToWorld(new THREE.Vector3(x * (t.tw / 2 - m), 0, z * (t.td / 2 - m)));
    const l = this.shellGroup.worldToLocal(w);
    r.minX = Math.min(r.minX, l.x); r.maxX = Math.max(r.maxX, l.x); r.minZ = Math.min(r.minZ, l.z); r.maxZ = Math.max(r.maxZ, l.z);
  }
  return r;
};

// Every object's counterpart, laid out in rows on the free part of the table
// (the strip to the right of the model, or the one behind it, whichever is
// larger). A form rests on the surface, a net lies on it. Previews that would
// not fit are shown smaller (uniformly, labelled with the percentage), so
// they are always on the table and in view; the model itself is never scaled.
W.previewLayout = function () {
  const sh = this.shell;
  const comps = sh.pieces();
  const now = performance.now();
  let live = false;
  const box = new THREE.Box3();
  for (const p of sh.panels) for (const v of sh.worldPoly(p)) box.expandByPoint(v);
  const gap = this.edgeLen * 0.5;
  const items = [], notes = [], report = [];
  const seen = new Set();
  const parts = [];
  comps.forEach((comp, k) => {
    const moving = this.state.mode === 'shape' && this.previewMoving(comp, now);
    if (moving) live = true;
    const kind = this.previewKindFor(comp, moving);
    let f;
    if (kind === 'live') f = this.previewLive(comp);
    else {
      const key = this.previewKey(comp, kind);
      seen.add(key);
      f = this.previewCache.get(key);
      if (!f) { f = kind === '3d' ? this.previewFolded(comp) : this.previewNet(comp); this.previewCache.set(key, f); }
    }
    const row = { k, kind, name: this.objectText(comp), faces: comp.length, ids: comp.map((p) => p.id), state: 'none', reason: f.reason || '' };
    report.push(row);
    if (!f.ok) { notes.push({ k, reason: f.reason }); return; }
    row.state = f.pairs ? 'overlap' : 'shown';
    if (f.pairs) notes.push({ k, reason: f.reason, soft: true });
    for (const g of f.groups) {
      const gb = new THREE.Box3();
      for (const q of g) for (const v of q.verts) gb.expandByPoint(v);
      parts.push({ k, g, gb, open: !!f.open, bad: f.badIds, kind });
    }
  });
  // The free region.
  const T = this.previewTableRect();
  let reg;
  if (T) {
    const right = { x0: box.max.x + gap, x1: T.maxX, z1: T.maxZ, z0: T.minZ };
    const back = { x0: T.minX, x1: T.maxX, z1: box.min.z - gap, z0: T.minZ };
    const area = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.z1 - r.z0);
    // (while a form is moving the side stays put, so its copy does not jump)
    const side = live && this.pvSide ? this.pvSide : area(right) >= area(back) ? 'right' : 'back';
    this.pvSide = side;
    reg = side === 'right' ? right : back;
    if (area(reg) < 0.01) reg = { x0: box.max.x + gap, x1: box.max.x + gap + 1, z1: box.max.z, z0: box.max.z - 1 };
  } else reg = { x0: box.max.x + gap, x1: box.max.x + gap + 1, z1: box.max.z, z0: box.max.z - 1 };
  const W0 = reg.x1 - reg.x0, D0 = reg.z1 - reg.z0;
  // Rows at scale s; the largest s (down to 15%) that fits the region.
  const rows = (s) => {
    let x = 0, z = 0, rd = 0, wmax = 0;
    const at = [];
    for (const p of parts) {
      const w = (p.gb.max.x - p.gb.min.x) * s, d = (p.gb.max.z - p.gb.min.z) * s;
      if (x > 0 && x + w > W0) { x = 0; z += rd + gap; rd = 0; }
      at.push({ x, z });
      x += w + gap; rd = Math.max(rd, d); wmax = Math.max(wmax, x - gap);
    }
    return { at, depth: z + rd, width: wmax };
  };
  let s = 1, lay = rows(1);
  for (let i = 0; i < 16 && (lay.depth > D0 || lay.width > W0) && s > 0.15; i++) { s *= 0.88; lay = rows(s); }
  parts.forEach((p, i) => {
    const o = lay.at[i];
    const base = new THREE.Vector3(reg.x0 + o.x, 0, reg.z1 - o.z);
    const sc = (v) => new THREE.Vector3(base.x + (v.x - p.gb.min.x) * s, (v.y - p.gb.min.y) * s, base.z - (p.gb.max.z - v.z) * s);
    items.push({ k: p.k, kind: p.kind, open: p.open, scale: s, polys: p.g.map((q) => q.verts.map(sc)), ids: p.g.map((q) => q.id), red: p.g.map((q) => !!(p.bad && p.bad.has(q.id))) });
  });
  for (const key of [...this.previewCache.keys()]) if (!seen.has(key) && this.previewCache.size > 24) this.previewCache.delete(key);
  if (this.pvMotion) for (const [key, m] of this.pvMotion) if (m.seen !== now) this.pvMotion.delete(key);
  if (live) this.pvLiveAt = now;
  return { items, notes, objects: comps.length, report, scale: s, live };
};

W.previewClear = function () {
  if (this.pvGroup) {
    this.shellGroup.remove(this.pvGroup);
    this.pvGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.pvGroup = null;
  }
  this.pvItems = null;
  this.pvSig = '';
};

W.previewBuild = function (items) {
  this.previewClear();
  if (!items.length) return;
  const g = new THREE.Group();
  g.name = 'preview';
  g.userData.ui = true;
  const pos = [], idx = [], line = [], rpos = [], ridx = [];
  let n = 0, rn = 0;
  for (const it of items) {
    it.polys.forEach((w, j) => {
      const red = it.red && it.red[j];
      const P = red ? rpos : pos, I = red ? ridx : idx;
      const base = red ? rn : n;
      for (const v of w) P.push(v.x, v.y, v.z);
      for (let i = 1; i < w.length - 1; i++) I.push(base, base + i, base + i + 1);
      for (let i = 0; i < w.length; i++) { const a = w[i], b = w[(i + 1) % w.length]; line.push(a.x, a.y, a.z, b.x, b.y, b.z); }
      if (red) rn += w.length; else n += w.length;
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const fill = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#8fc7ff', transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, roughness: 0.7 }));
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  const edges = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#e6f3ff', transparent: true, opacity: 0.9 }));
  for (const o of [fill, edges]) { o.raycast = () => {}; o.renderOrder = 4; o.userData.ui = true; g.add(o); }
  if (rpos.length) {
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
    rg.setIndex(ridx);
    rg.computeVertexNormals();
    const red = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: '#ff5a4a', transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, roughness: 0.7 }));
    red.raycast = () => {}; red.renderOrder = 5; red.userData.ui = true; g.add(red);
  }
  // Which object each preview is: its number (as in Info), above it.
  const seenK = new Set();
  for (const it of items) {
    if (seenK.has(it.k)) continue;
    seenK.add(it.k);
    const mine = items.filter((x) => x.k === it.k);
    const bb = new THREE.Box3();
    for (const m of mine) for (const w of m.polys) for (const v of w) bb.expandByPoint(v);
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const cx = c.getContext('2d');
    cx.fillStyle = 'rgba(30,60,110,0.85)';
    cx.beginPath(); cx.roundRect(4, 4, 248, 56, 26); cx.fill();
    cx.fillStyle = '#fff'; cx.font = '700 34px system-ui, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    cx.fillText(it.scale < 0.995 ? `Object ${it.k + 1} · ${Math.round(it.scale * 100)}%` : `Object ${it.k + 1}`, 128, 34);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
    spr.position.set((bb.min.x + bb.max.x) / 2, bb.max.y + this.edgeLen * 0.35, (bb.min.z + bb.max.z) / 2);
    spr.scale.set(this.edgeLen * 1.6, this.edgeLen * 0.4, 1);
    spr.renderOrder = 8; spr.raycast = () => {}; spr.userData.ui = true;
    g.add(spr);
  }
  if (this.artDrawGhost) this.artDrawGhost(g, items);
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.pvGroup = g;
  this.pvItems = items;
  this.linkDrawGhost();
};

// Rebuild the preview when what it shows changed. Returns the notes (objects
// that have no counterpart, and why).
W.previewRefresh = function () {
  if (!this.previewIsOn()) { this.previewHide(); return null; }
  const L = this.previewLayout();
  const sig = `${this.previewKindNow()}|${this.comp.artRev}|${L.items.map((it) => `${it.k}${it.kind}${(it.red || []).map((x) => (x ? 1 : 0)).join('')}:${it.polys.map((w) => w.map((v) => `${rnd(v.x)},${rnd(v.y)},${rnd(v.z)}`).join(';')).join('|')}`).join('#')}`;
  this.pvReport = L.report;
  if (sig !== this.pvSig) {
    const had = !!(this.pvItems && this.pvItems.length);
    this.previewBuild(L.items);
    this.pvSig = sig;
    // The table and the camera frame follow what is shown (while a form is
    // moving, a few times a second).
    if (had || L.items.length) this.pvTableDue = true;
  }
  const t = performance.now();
  if (this.pvTableDue && (!L.live || t - (this.pvTableAt || 0) > 250)) { this.pvTableDue = false; this.pvTableAt = t; this.app.layoutTable?.(); }
  // A form that settled into another state (a net closed, a form opened
  // flat) has a new counterpart: if it is out of sight, the view glides to
  // show it with the model (keeping the direction you look from).
  const kinds = L.items.map((it) => `${it.k}${it.kind}`).join(',');
  // (not while a finger is still down, an animation runs or the view glides:
  // then once that is over)
  if (!L.live && this.state.mode === 'shape' && !this.anim && !(this.tools && this.tools.active && this.tools.active.size) && !this.app.camAnim) {
    if (((this.pvKinds && kinds !== this.pvKinds) || this.pvGlideCheck) && L.items.length && (this.pvGlideCheck === 'fit' || !this.previewInView())) this.previewGlide(L.items);
    this.pvKinds = kinds;
    this.pvGlideCheck = false;
  }
  const nk = L.notes.map((x) => `${x.k}:${x.reason}`).join('|');
  const changed = nk !== (this.pvNotes ?? '');
  this.pvNotes = nk;
  return { ...L, changed };
};

// The view glides to show the model and its preview together, clear of the
// side toolbars (on a phone too, where the preview would hide behind one).
W.previewGlide = function (items = this.pvItems) {
  if (!items || !items.length) return;
  const box = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) box.expandByPoint(v);
  for (const it of items) for (const w of it.polys) for (const v of w) box.expandByPoint(v);
  this.app.fitBox?.(this.worldBox(box), { rails: true });
};

// Is most of the preview on screen, clear of the toolbars?
W.previewInView = function () {
  const app = this.app;
  if (!this.pvItems || !this.pvItems.length || !app.camera) return true;
  const pb = new THREE.Box3();
  for (const it of this.pvItems) for (const w of it.polys) for (const v of w) pb.expandByPoint(v);
  if (pb.isEmpty()) return true;
  app.camera.updateMatrixWorld(true);
  this.shellGroup.updateWorldMatrix(true, false);
  const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let i = 0; i < 8; i++) {
    const s = this.shellGroup.localToWorld(new THREE.Vector3(i & 1 ? pb.max.x : pb.min.x, i & 2 ? pb.max.y : pb.min.y, i & 4 ? pb.max.z : pb.min.z)).project(app.camera);
    if (s.z > 1) return false;
    const x = (s.x + 1) / 2 * innerWidth, y = (1 - s.y) / 2 * innerHeight;
    r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y);
  }
  const f = app.freeRect ? app.freeRect() : { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
  const bar = (id) => { const el = document.getElementById(id); return el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null; };
  const Lb = bar('wsLeft'), Rb = bar('wsRight');
  // (the picker arrows stick out to the right of the left toolbar)
  const Lr = Lb ? Math.max(Lb.right, ...[...document.querySelectorAll('#wsLeft .ws-more')].filter((m) => m.getClientRects().length).map((m) => m.getBoundingClientRect().right)) : 0;
  const lo = Math.max(f.left, Lr), hi = Math.min(f.right, Rb ? Rb.left : innerWidth);
  const ix = Math.max(0, Math.min(r.x1, hi) - Math.max(r.x0, lo)), iy = Math.max(0, Math.min(r.y1, f.bottom) - Math.max(r.y0, f.top));
  const area = Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  return ix * iy >= 0.7 * area;
};

W.previewHide = function () {
  if (this.pvItems || this.pvGroup) { this.previewClear(); this.app.layoutTable?.(); }
  this.pvNotes = '';
  this.pvReport = null;
  this.pvKinds = '';
};

W.previewSay = function (L, announce) {
  const kind = this.previewKindNow();
  const uw = this.state.mode === 'shape';
  const what = uw ? 'preview' : kind === '3d' ? 'folded form' : 'net';
  const name = uw ? 'Preview' : kind === '3d' ? '3D preview' : '2D preview';
  if (!L.objects) { this.app.toast('Nothing to preview yet.', 3000); return; }
  if (uw && !L.notes.length) {
    if (!announce) return;
    const kinds = new Set((L.report || []).filter((r) => r.state !== 'none').map((r) => r.kind));
    const say = { '3d': 'a net lying flat shows the 3D form it folds into', '2d': 'a closed form shows its 2D net', live: 'a form folded part way shows as it is now, in 3D' };
    const one = L.objects === 1 && kinds.size === 1 ? { '3d': 'the 3D form this net folds into shows beside it', '2d': 'the 2D net of this closed form shows beside it', live: 'this form, folded part way, shows beside it in 3D as it is now' }[[...kinds][0]] : null;
    this.app.toast(`Preview: ${one || `beside your model, ${[...kinds].map((k) => say[k]).join('; ')}`} (translucent, read-only${L.scale < 0.995 ? `, shown at ${Math.round(L.scale * 100)}% to fit the table` : ''}). It follows the form: while you fold or unfold, it follows the panels; once the form settles, it shows the net of a closed form and the 3D form of a flat net.`, 6500);
    return;
  }
  const none = L.notes.filter((x) => !x.soft), soft = L.notes.filter((x) => x.soft);
  if (!L.notes.length) {
    if (announce) this.app.toast(`${name}: the ${what}${L.objects > 1 ? 's show' : ' shows'} beside your model (translucent, read-only${L.scale < 0.995 ? `, shown at ${Math.round(L.scale * 100)}% to fit the table` : ''}). It follows your edits.`, 4500);
    return;
  }
  const shown = L.objects - none.length;
  const parts = [];
  if (none.length) parts.push(shown ? `${none.length} of ${L.objects} objects have no ${what}` : `no ${what} to show`);
  if (soft.length) parts.push(`${soft.length} net${soft.length === 1 ? '' : 's'} overlap${soft.length === 1 ? 's' : ''} itself (red)`);
  const one = L.notes.length === 1 ? ` (object ${L.notes[0].k + 1}: ${L.notes[0].reason})` : '';
  this.app.toast(`${name}: ${parts.join('; ')}${one}${L.notes.length > 1 ? ' · details in Info' : ''}.`, 6000);
};

W.togglePreview = function () {
  this.previewOn = this.previewOn || { shape: false, solid: false };
  const m = this.state.mode;
  this.previewOn[m] = !this.previewOn[m];
  if (!this.previewOn[m]) {
    this.previewHide();
    this.app.toast(`${m === 'shape' ? 'Preview' : '2D preview'} off.`, 2500);
  } else {
    this.pvSig = '';
    const L = this.previewRefresh();
    // Showing a preview leaves the camera where it is (Arrange frames everything).
    if (L) {
      this.previewSay(L, true);
      // the view is framed once to show it with the model (one glide; it does not move again while idle)
      if (L.items.length) {
        this.frameView?.(false);
        // (and if the preview is then behind a toolbar, as on a phone, the view glides to show it)
        if (!this.previewInView()) this.previewGlide(L.items);
      }
    }
  }
  this.app.notify?.();
};

const bounds0 = W.bounds;
W.bounds = function () {
  const box = bounds0.call(this);
  if (this.pvItems && this.previewIsOn()) {
    this.inspect.updateMatrix();
    this.shellGroup.updateMatrix();
    const V = this.inspect.matrix.clone().multiply(this.shellGroup.matrix);
    for (const it of this.pvItems) for (const w of it.polys) for (const v of w) box.expandByPoint(v.clone().applyMatrix4(V));
  }
  return box;
};

const update0 = W.update;
W.update = function (dt) {
  update0.call(this, dt);
  if (!this.previewIsOn()) { if (this.pvGroup) this.previewHide(); return; }
  // While a form folds or unfolds (animated, or by hand) the preview follows
  // it every other frame; otherwise a few times a second.
  const follow = this.state.mode === 'shape' && (this.anim || performance.now() - (this.pvLiveAt || -1e9) < SETTLE_MS + 200);
  if (this.anim && !follow) return;
  this.pvTick = (this.pvTick || 0) + 1;
  if (this.pvTick % (follow ? 2 : 6)) return;
  const L = this.previewRefresh();
  // A change of reason (an edit made it invalid, or valid again) is said once.
  if (L && L.changed && L.notes.length && !L.live) this.previewSay(L, false);
};

// Tapping an object's row in Info: its faces flash for a moment and the view
// frames them (no numbers on every face: an object can have hundreds).
W.focusObject = function (ids) {
  const set = new Set(ids);
  const panels = this.shell.panels.filter((p) => set.has(p.id));
  this.flashPanels = new Set(panels);
  this.refreshStyles();
  clearTimeout(this.flashPanelsTimer);
  this.flashPanelsTimer = setTimeout(() => { this.flashPanels = null; this.refreshStyles(); }, 3000);
  const box = new THREE.Box3();
  for (const p of panels) for (const v of this.shell.worldPoly(p)) box.expandByPoint(v);
  if (!box.isEmpty()) this.app.focusBox?.(this.worldBox(box));
};

// ---------------------------------------------------- linked highlight
// Tap a corner or an edge in Modify (Solid) or Edit (Shape): it lights up on
// the model and its counterpart(s) on the ghost. A corner or an edge that
// appears in more than one place in an unfolded net (a corner shared by
// several faces, a seam cut open) lights up in every place. The ghost stays
// read-only. It stays lit through the drag and goes when the selection does.
// An entity is named by the face and corner/edge you grabbed; the faces that
// share its corners (vid) are found afresh whenever the model is rebuilt.

W.linkSet = function (pid, kind, k) {
  this.linkSel = { pid, kind, k };
  this.linkCompute();
  this.linkDrawGhost();
};

W.linkClear = function () {
  if (!this.linkSel && !this.linkEdges && !this.linkGhost) return;
  this.linkSel = null;
  this.linkEdges = null;
  this.linkCorners = null;
  this.linkShowDots(null);
  this.linkDrawGhost();
  this.refreshStyles?.();
};

// Which (face, corner) and (face, edge) of the model the selection stands for.
W.linkCompute = function () {
  const sel = this.linkSel;
  if (!sel) { this.linkEdges = null; this.linkCorners = null; return; }
  const sh = this.shell;
  const P = sh.panelById.get(sel.pid);
  if (!P || !P.vid) { this.linkSel = null; this.linkEdges = null; this.linkCorners = null; this.linkShowDots(null); return; }
  const n = P.verts.length;
  const corners = new Set(), edges = new Set();
  if (sel.kind === 'corner') {
    const v = P.vid[sel.k];
    for (const Q of sh.panels) Q.vid.forEach((x, j) => { if (x === v) corners.add(`${Q.id}:${j}`); });
  } else {
    const a = P.vid[sel.k], b = P.vid[(sel.k + 1) % n];
    for (const Q of sh.panels) {
      const m = Q.vid.length;
      for (let i = 0; i < m; i++) {
        const x = Q.vid[i], y = Q.vid[(i + 1) % m];
        if ((x === a && y === b) || (x === b && y === a)) edges.add(`${Q.id}#${i}`);
      }
    }
  }
  this.linkEdges = edges.size ? edges : null;
  this.linkCorners = corners.size ? corners : null;
  // Dots on the model for the corner (every copy of it in a net).
  if (corners.size) {
    const pts = [];
    for (const key of corners) { const c = key.lastIndexOf(':'); const Q = sh.panelById.get(key.slice(0, c)); if (Q) pts.push(Q.verts[+key.slice(c + 1)].clone().applyMatrix4(Q.M)); }
    this.linkShowDots(pts);
  } else this.linkShowDots(null);
};

W.linkShowDots = function (pts) {
  if (!this.linkDots) this.linkDots = [];
  const need = pts ? pts.length : 0;
  while (this.linkDots.length < need) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#f28c28', depthTest: false, transparent: true, opacity: 0.95 }));
    m.renderOrder = 12; m.userData.ui = true; m.raycast = () => {};
    this.shellGroup.add(m);
    this.linkDots.push(m);
  }
  this.linkDots.forEach((m, i) => {
    if (i < need) { m.position.copy(pts[i]); m.scale.setScalar(this.edgeLen * 0.075); m.visible = true; } else m.visible = false;
  });
};

// The counterpart on the ghost: spheres at the corners, bars along the edges.
W.linkDrawGhost = function () {
  if (this.linkGhost) {
    if (this.linkGhost.parent) this.linkGhost.parent.remove(this.linkGhost);
    this.linkGhost.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.linkGhost = null;
  }
  const sel = this.linkSel;
  if (!sel || !this.pvGroup || !this.pvItems || !this.previewIsOn()) return;
  if (!this.linkEdges && !this.linkCorners) this.linkCompute();
  const g = new THREE.Group();
  g.userData.ui = true;
  g.raycast = () => {};
  const orange = new THREE.MeshBasicMaterial({ color: '#f28c28', depthTest: false, transparent: true, opacity: 0.95 });
  let count = 0;
  for (const it of this.pvItems) {
    const sc = it.scale || 1;
    it.polys.forEach((w, j) => {
      const id = it.ids && it.ids[j];
      if (id === undefined) return;
      if (this.linkCorners) w.forEach((v, i) => {
        if (!this.linkCorners.has(`${id}:${i}`)) return;
        const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), orange);
        m.position.copy(v); m.scale.setScalar(this.edgeLen * 0.075 * sc); m.renderOrder = 13; m.raycast = () => {}; g.add(m); count++;
      });
      if (this.linkEdges) w.forEach((a, i) => {
        if (!this.linkEdges.has(`${id}#${i}`)) return;
        const b = w[(i + 1) % w.length];
        const len = a.distanceTo(b);
        if (len < 1e-9) return;
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10), orange);
        bar.scale.set(this.edgeLen * 0.024 * sc + 0.0006, len, this.edgeLen * 0.024 * sc + 0.0006);
        bar.position.copy(a).add(b).multiplyScalar(0.5);
        bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        bar.renderOrder = 13; bar.raycast = () => {}; g.add(bar); count++;
      });
    });
  }
  g.userData.count = count;
  this.pvGroup.add(g);
  this.linkGhost = g;
};
