// Which solid a face belongs to now: the constituent solids of a 3D form,
// found from where its faces are, not from how they were added.
//
// A form joined from several solids has, where two of them meet, two faces
// pressed together (hidden inside). Around every edge, the faces that meet
// there are taken in turn; the space between one face and the next is
// either inside one solid or outside them all, and the two faces that
// bound a space inside a solid belong to that solid. Following that from
// edge to edge splits the form into its solids: each one closed (or open,
// where a face is missing), whatever made its faces - a 3D object, shapes
// folded with Refold or by hand, or a square added later to close it.
// A face that bounds nothing on its own (a flap standing off a solid) goes
// with the solid it hangs from. A form without faces pressed together
// inside is one solid.
//
// Delete (delete.js) and Cut & Join (below) both use this, so a tap on a
// replacement face and a tap on an original face of the same cube take the
// same cube.
//
// Cut & Join in 3D works on these solids: dragging a face of one joined to
// others detaches that whole solid (its faces stay as they are, the faces
// where it met the others show on both sides), and dropping it on a
// matching face joins it there face to face. On a flat net it still works
// edge by edge (modes.js). Each cut or join is one Undo step.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { TEMPLATES } from './polyhedra.js';
import { polyNormal } from './composition.js';
import { MODE_TOOLS } from './modes.js';
import { rigidFrom } from './pieces.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

{
  const t = MODE_TOOLS.shape && MODE_TOOLS.shape.find((x) => x.key === 'cut');
  if (t) t.tip = 'In 3D, drag a joined solid to split it and carry the solids joined above it; release on a green preview to join at a matching face. To join whole assemblies, tap one face on each, drag the green preview to turn it, and tap it to confirm. The round joystick on the left lifts, lowers or slides the selected solid or group; let go on a green preview, then tap it to join. On a flat net, drag a panel away from a hinge to cut it, or drag a loose piece to a matching free edge to join it with a hinge. A tap on a hinge cuts it';
}
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };
const sameM = (a, b, tol) => a.elements.every((x, k) => Math.abs(x - b.elements[k]) < tol);
const pairKey = (e) => e.uses.map((u) => `${u.panel.id}#${u.i}`).sort().join('|');
const pieceOfKey = (k) => Number(String(k).split(':')[0]);

// The hidden faces (pressed together inside) of a form, where they are now:
// [{ pc, partner, w (corners), n (normal), M }]. Each is placed with the
// faces it meets at rest (its own solid's first).
W.hiddenFaces = function (comp) {
  const sh = this.shell;
  const tol = this.edgeLen * 1e-4;
  const rest = comp.map((p) => ({ p, pc: this.comp.piece(p.solidId), v: p.verts }));
  const out = [];
  for (const it of sh.internal) {
    for (const [k, o] of [[it.a, it.b], [it.b, it.a]]) {
      const pc = this.comp.piece(pieceOfKey(k));
      const partner = this.comp.piece(pieceOfKey(o));
      if (!pc) continue;
      // faces of the form that share an edge with it at rest
      const near = rest.filter((r) => pc.verts.filter((v) => r.v.some((q) => q.distanceTo(v) < tol)).length >= 2);
      if (!near.length) continue;
      const own = near.filter((r) => r.pc && pc.origin != null && r.pc.origin === pc.origin);
      const pool = own.length ? own : near;
      const groups = [];
      for (const r of pool) { const g = groups.find((x) => sameM(x.M, r.p.M, 1e-7)); if (g) g.n++; else groups.push({ M: r.p.M, n: 1 }); }
      groups.sort((a, b) => b.n - a.n);
      const M = groups[0].M.clone();
      const w = pc.verts.map((v) => v.clone().applyMatrix4(M));
      const n = polyNormal(pc.verts).transformDirection(M).normalize();
      out.push({ pc, partner, w, n, M });
    }
  }
  return out;
};

// The solids of a form: { units: [{ panels, pieces, hidden, closed, name }],
// unitOf: Map(panel id -> unit), cells }.
W.solidUnits = function (comp) {
  const sh = this.shell;
  const L = this.edgeLen;
  const tol = L * 1e-3;
  const faces = comp.map((p) => ({ p, pc: this.comp.piece(p.solidId), w: sh.worldPoly(p), n: sh.worldNormal(p).normalize() }));
  for (const h of this.hiddenFaces(comp)) faces.push({ p: null, pc: h.pc, w: h.w, n: h.n, hidden: h });
  // corners merged by position
  const pts = [];
  const vid = (v) => { for (let i = 0; i < pts.length; i++) if (pts[i].distanceTo(v) < tol) return i; pts.push(v.clone()); return pts.length - 1; };
  for (const f of faces) { f.vid = f.w.map(vid); f.c = f.w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(f.w.length); f.paired = f.w.map(() => false); }
  // the faces at each edge
  const edges = new Map();
  faces.forEach((f, fi) => f.vid.forEach((a, i) => {
    const b = f.vid[(i + 1) % f.vid.length];
    if (a === b) return;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!edges.has(k)) edges.set(k, { lo: Math.min(a, b), hi: Math.max(a, b), at: [] });
    edges.get(k).at.push({ fi, i });
  }));
  const parent = faces.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (const E of edges.values()) {
    if (E.at.length < 2) continue;
    const o = pts[E.lo];
    const d = pts[E.hi].clone().sub(o).normalize();
    let u = null;
    const list = E.at.map(({ fi, i }) => {
      const f = faces[fi];
      const t = f.c.clone().sub(o);
      t.addScaledVector(d, -t.dot(d)).normalize();
      if (!u) u = t.clone();
      const v = d.clone().cross(u);
      let a = Math.atan2(t.dot(v), t.dot(u));
      if (a < -1e-9) a += Math.PI * 2;
      if (a < 0) a = 0;
      // +1: the space inside this face's solid lies on the side of growing angle
      const s = d.clone().cross(t).dot(f.n) < 0 ? 1 : -1;
      return { fi, i, a, s };
    });
    list.sort((x, y) => (Math.abs(x.a - y.a) > 1e-6 ? x.a - y.a : x.s - y.s));
    for (let k = 0; k < list.length; k++) {
      const x = list[k], y = list[(k + 1) % list.length];
      if (x.s !== 1 || y.s !== -1 || x.fi === y.fi) continue;
      union(x.fi, y.fi);
      faces[x.fi].paired[x.i] = true;
      faces[y.fi].paired[y.i] = true;
    }
  }
  // cells
  const cellMap = new Map();
  faces.forEach((f, fi) => { const r = find(fi); if (!cellMap.has(r)) cellMap.set(r, []); cellMap.get(r).push(f); });
  const cells = [...cellMap.values()].map((fs) => ({ faces: fs, closed: fs.every((f) => f.paired.every(Boolean)), hidden: fs.some((f) => f.hidden) }));
  // A solid: a closed cell, or one with a face pressed against another solid.
  // Other cells (flaps) go with the solid they hang from (nearest by shared
  // edges); flaps that hang from no solid stay together.
  const cellOf = new Map();
  cells.forEach((c) => c.faces.forEach((f) => cellOf.set(f, c)));
  const nbrs = new Map(cells.map((c) => [c, new Set()]));
  for (const E of edges.values()) {
    const cs = [...new Set(E.at.map(({ fi }) => cellOf.get(faces[fi])))];
    for (const a of cs) for (const b of cs) if (a !== b) nbrs.get(a).add(b);
  }
  const owner = new Map();
  const queue = [];
  for (const c of cells) if (c.closed || c.hidden) { owner.set(c, c); queue.push(c); }
  while (queue.length) {
    const c = queue.shift();
    for (const b of nbrs.get(c)) if (!owner.has(b)) { owner.set(b, owner.get(c)); queue.push(b); }
  }
  for (const c of cells) {
    if (owner.has(c)) continue;
    owner.set(c, c);
    const q = [c];
    while (q.length) { const x = q.shift(); for (const b of nbrs.get(x)) if (!owner.has(b)) { owner.set(b, c); q.push(b); } }
  }
  const byOwner = new Map();
  for (const c of cells) { const o = owner.get(c); if (!byOwner.has(o)) byOwner.set(o, []); byOwner.get(o).push(c); }
  const units = [...byOwner.entries()].map(([o, cs]) => {
    const fs = cs.flatMap((c) => c.faces);
    const panels = fs.filter((f) => f.p).map((f) => f.p);
    const pieces = [...new Set(fs.map((f) => f.pc).filter(Boolean))];
    const hidden = fs.filter((f) => f.hidden).map((f) => f.hidden);
    return { panels, pieces, hidden, closed: o.closed, solid: o.closed || o.hidden, faces: fs, name: '' };
  }).filter((u) => u.panels.length);
  for (const u of units) u.name = this.unitName(u);
  const unitOf = new Map();
  for (const u of units) for (const p of u.panels) unitOf.set(p.id, u);
  return { units, unitOf, cells };
};

// What to call a solid: its kind when its faces make that solid (a cube
// whatever made its faces), else "solid" or "part".
W.unitName = function (u) {
  const L = this.edgeLen;
  const sq = (w) => w.length === 4 && w.every((v, k) => Math.abs(v.distanceTo(w[(k + 1) % 4]) - w[0].distanceTo(w[1])) < L * 1e-4) && Math.abs(w[0].distanceTo(w[2]) - Math.SQRT2 * w[0].distanceTo(w[1])) < L * 1e-4;
  const kinds = new Map();
  for (const pc of u.pieces) if (pc.origin != null && pc.kind) kinds.set(pc.kind, (kinds.get(pc.kind) || 0) + 1);
  let kind = null;
  if (u.faces.length === 6 && u.faces.every((f) => sq(f.w))) kind = 'cube';
  else if (kinds.size === 1) { const [k] = [...kinds.keys()]; if (TEMPLATES[k] && TEMPLATES[k].faces && TEMPLATES[k].faces.length === u.faces.length) kind = k; }
  if (kind) { const nm = (TEMPLATES[kind]?.name || kind).toLowerCase(); return u.closed ? nm : `open ${nm}`; }
  return u.closed ? 'solid' : 'part';
};

// "2 cubes": a 3D form whose solids are all closed and of a known kind is
// named by its solids as they are now (a repaired cube is a cube, not "1
// cube and 1 shape"); anything else as before.
const objectText0 = W.objectText;
W.objectText = function (comp) {
  if (this.state.mode === 'shape' && comp.length && !comp.every((p) => this.lyingFlat(p))) {
    let U = null;
    try { U = this.solidUnits(comp); } catch (err) { U = null; }
    if (U && U.units.length && U.units.every((u) => u.closed && u.name !== 'solid' && u.name !== 'part')) {
      const count = new Map();
      for (const u of U.units) count.set(u.name, (count.get(u.name) || 0) + 1);
      const plural = (nm) => { const t = Object.values(TEMPLATES).find((x) => x.name && x.name.toLowerCase() === nm); return t && t.plural ? t.plural.toLowerCase() : `${nm}s`; };
      return [...count].map(([nm, n]) => `${n} ${n === 1 ? nm : plural(nm)}`).join(' and ');
    }
  }
  return objectText0.call(this, comp);
};

// A form whose faces close all round, as it is now.
W.worldClosed = function (comp) {
  const U = this.solidUnits(comp);
  return U.cells.every((c) => c.closed);
};

// Cut & Join and Delete work on whole solids in a 3D form that is closed
// or joined from several solids (a net lying flat works panel by panel).
W.solidLevel = function (P) {
  if (this.state.mode !== 'shape' || !P) return false;
  const comp = this.componentOf(P);
  if (comp.every((p) => this.lyingFlat(p)) || (this.levelForm ? this.levelForm(comp) : false)) return false;
  const U = this.solidUnits(comp);
  return U.units.length > 1 || U.cells.every((c) => c.closed);
};

// A 3D form at rest where it stands: its faces' rest corners become where
// they are now (nothing on screen changes). Joins that only held it closed
// become the cut edges they meet at.
W.settleForm = function (comp) {
  if (comp.every((p) => isIdentity(p.M))) return false;
  const sh = this.shell;
  const ids = new Set(comp.map((p) => p.id));
  const hidden = this.hiddenFaces(comp);
  const now = new Map();
  for (const p of comp) { const pc = this.comp.piece(p.solidId); if (pc) now.set(pc, sh.worldPoly(p)); }
  for (const h of hidden) if (!now.has(h.pc)) now.set(h.pc, h.w);
  const side = (k) => k.slice(0, k.lastIndexOf('#'));
  this.rebuildKeep((st) => {
    for (const [pc, w] of now) pc.verts = w.map((v) => v.clone());
    for (const id of ids) st.M.set(id, new THREE.Matrix4());
    for (const key of ['seams', 'partners', 'snaps']) this.comp[key] = (this.comp[key] || []).filter(([a, b]) => !ids.has(side(a)) && !ids.has(side(b)));
  });
  return true;
};

// --------------------------------------------------------------- Cut & Join

// What comes away when you pull at P in a 3D form: the solid P belongs to,
// at every face where it meets the others.
const detachFor0 = W.detachFor;
W.detachFor = function (P) {
  if (!this.solidLevel(P)) return detachFor0.call(this, P);
  const comp = this.componentOf(P);
  const U = this.solidUnits(comp);
  if (U.units.length < 2) return null;
  const u = U.unitOf.get(P.id);
  if (!u) return null;
  const partIds = new Set(u.panels.map((p) => p.id));
  const ringKeys = new Set();
  for (const p of u.panels) for (const e of p.edges) if (e.uses.length === 2 && e.uses.some((x) => !partIds.has(x.panel.id))) ringKeys.add(pairKey(e));
  const mine = new Set(u.pieces);
  const hidden = [], partners = [];
  for (const h of u.hidden) if (h.partner && !mine.has(h.partner)) { hidden.push(h.pc); partners.push(h.partner); }
  return { kind: 'solid', partIds, pcs: u.pieces, ringKeys, hidden, partners, name: u.name, wholeIds: new Set(comp.map((p) => p.id)), faces: u.panels.length };
};

// Which face a solid joins when it is dragged (Cut & Join, 3D): the place
// nearest to where it is held, where one of its faces would lie flush on a
// matching face of another closed solid. Held within about half an edge of
// that place it snaps; held touching or pressed into a solid, any matching
// face of that solid up to an edge away (the finger overshoots on a phone).
// The face under the finger counts a little nearer than it is (so a solid
// held over the top face of another goes on top). Each target face remembers
// its first valid alignment for this drag, including when the pointer
// returns to it. A blocked pose is never remembered: the search first tries
// every other pose on that same face (under the pointer or, with no pointer
// as with the joystick, the nearest one), then a nearly as near face; it
// stays red only while none of them fits. The mating faces can touch; other
// collisions are checked by snapProblem.
const faceSnapAt0 = W.faceSnapAt;
W.faceSnapAt = function (ray, job, prev, D = null) {
  if (this.state.mode !== 'shape' || !D || !job.canFace) return faceSnapAt0.call(this, ray, job, prev, D);
  return this.joinSnapAt(ray, job, prev, D);
};

W.joinSnapAt = function (ray, job, prev, D) {
  if (this.liftSaved) this.liftPreview(null);
  const L = this.edgeLen, sh = this.shell;
  if (!job.c0) {
    const c0 = new THREE.Vector3();
    let cnt = 0, rad = 0;
    for (const w of job.start.values()) for (const v of w) { c0.add(v); cnt++; }
    c0.divideScalar(Math.max(1, cnt));
    for (const w of job.start.values()) for (const v of w) rad = Math.max(rad, v.distanceTo(c0));
    job.c0 = c0; job.rad = rad;
  }
  const c0 = job.c0;
  const held = c0.clone().add(D);
  // what it touches or presses into where it is held
  const Th = new THREE.Matrix4().makeTranslation(D.x, D.y, D.z);
  const pressed = this.snapProblem(job, Th, { below: false }) && job.blocker ? new Set(this.componentOf(job.blocker)) : null;
  job.blocker = null;
  const tol = L * 1e-4;
  const cache = new Map();
  const infoOf = (B) => {
    const whole = this.componentOf(B);
    if (!cache.has(whole)) {
      const comp = whole.filter((p) => !job.moving.has(p));
      const same = comp.length !== whole.length;
      cache.set(whole, { comp, ok: comp.every((p) => isIdentity(p.M)) && (same || this.restClosed(comp)) });
    }
    return cache.get(whole);
  };
  const alignments = job.joinAlignments ??= new Map();
  const validAlignment = (B) => {
    const alignment = alignments.get(B);
    if (!alignment || !this.snapProblem(job, alignment.T, { below: false })) return alignment;
    alignments.delete(B);
    return null;
  };
  const eachMatchingPose = (wB, visit) => {
    const n = wB.length;
    for (const [A, wA] of job.start) {
      if (wA.length !== n) continue;
      for (let j = 0; j < n; j++) {
        const to = (k) => wB[((j - k) % n + n) % n];
        const T = rigidFrom([wA[0], wA[1], wA[2]], [to(0), to(1), to(2)]);
        if (wA.every((v, k) => v.clone().applyMatrix4(T).distanceTo(to(k)) < tol)) visit(A, T);
      }
    }
  };
  const cands = [];
  const isPrev = (c) => prev?.T === c.T && prev.B === c.B && prev.A === c.A;
  const addCandidate = (list, B, A, T, info, reach, pointer = false) => {
    const disp = c0.clone().applyMatrix4(T).distanceTo(held);
    const c = { B, A, T, disp, info, pointer, ang: 0 };
    if (disp > reach && (pointer || !isPrev(c) || disp > reach + L * 0.25)) return null;
    if (!pointer) {
      const q = new THREE.Quaternion().setFromRotationMatrix(T);
      c.ang = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    }
    list.push(c);
    return c;
  };
  const r = ray ? this.faceSnapRay(ray, job, null) : null;
  const pointed = r?.T ? r.B : null;
  const pointedAlignment = pointed && validAlignment(pointed);
  for (const B of sh.panels) {
    if (job.moving.has(B)) continue;
    const wB = sh.worldPoly(B), n = wB.length;
    const cB = wB.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(n);
    if (cB.distanceTo(held) > job.rad + L * 1.2) continue;
    const nB = sh.worldNormal(B).normalize();
    // a face lying on the surface has nothing under it
    if (nB.y < -0.999 && Math.abs(wB[0].y) < L * 1e-4) continue;
    const info = infoOf(B);
    if (!info.ok) continue;
    const reach = pressed && pressed.has(B) ? L * 1.05 : L * 0.6;
    const alignment = B === pointed ? pointedAlignment : validAlignment(B);
    if (alignment) {
      addCandidate(cands, B, alignment.A, alignment.T, info, reach);
      continue;
    }
    eachMatchingPose(wB, (A, T) => addCandidate(cands, B, A, T, info, reach));
  }
  const pointerReach = L * 1.6;
  const score = (c) => c.disp + c.ang * L * 0.05 - (c.pointer ? L * 0.3 : 0) - (isPrev(c) ? L * 0.15 : 0);
  // The pose nearest to where it is held that fits face B (none blocked),
  // other than T, within reach.
  const fitOn = (B, T0, info, reach) => {
    const alternatives = [];
    eachMatchingPose(sh.worldPoly(B), (A, T) => {
      if (!T.equals(T0)) addCandidate(alternatives, B, A, T, info, reach, true);
    });
    alternatives.sort((a, b) => score(a) - score(b));
    return alternatives.find((c) => !this.snapProblem(job, c.T, { below: false })) || null;
  };
  let pointedCandidate = null;
  if (pointed) {
    let { A, T } = pointedAlignment || r;
    // The face under the pointer is the one aimed at: when its first pose
    // is blocked, another pose that fits it stands in for that one before
    // any other face is considered.
    if (!pointedAlignment && r.bad) {
      const fit = fitOn(pointed, r.T, infoOf(pointed), pointerReach);
      if (fit) ({ A, T } = fit);
    }
    pointedCandidate = addCandidate(cands, pointed, A, T, infoOf(pointed), pointerReach, true);
  }
  if (!cands.length) {
    job.blocker = null;
    return r && !r.T ? r : null;
  }
  cands.sort((a, b) => score(a) - score(b));
  // Keep the alignment under the pointer. When picking a new snap, prefer
  // the nearest available place.
  let best = (pointedAlignment && pointedCandidate) || cands[0];
  let bad = this.snapProblem(job, best.T, { below: false });
  let blocker = bad ? job.blocker : null;
  if (bad) {
    // Before switching faces, look for another pose that fits the same
    // target face: the face under the pointer within the pointer's full
    // reach; the nearest face (no pointer on it, as with the joystick)
    // within its own reach and the margin a kept snap has, so the pose
    // found is still in reach at the next move and does not flicker.
    const B = best.B, onPointer = B === pointed;
    const altReach = onPointer ? pointerReach : (pressed && pressed.has(B) ? L * 1.05 : L * 0.6) + L * 0.25;
    const available = fitOn(B, best.T, best.info, altReach);
    if (available) { best = available; best.pointer = onPointer; bad = null; blocker = null; }
  }
  if (bad) {
    for (const c of cands.slice(0, 8)) {
      if (c === best) continue;
      if (score(c) > score(best) + L * 0.3) break;
      if (!this.snapProblem(job, c.T, { below: false })) { best = c; bad = null; blocker = null; break; }
    }
  }
  job.blocker = null;
  let low = this.lowestY(best.info.comp);
  for (const w of job.start.values()) for (const v of w) low = Math.min(low, v.clone().applyMatrix4(best.T).y);
  const lift = low < -L * 1e-6 ? -low : 0;
  if (!bad) alignments.set(best.B, { A: best.A, T: best.T });
  return { B: best.B, A: best.A, T: best.T, lift, targetIds: new Set(best.info.comp.map((p) => p.id)), bad, blocker, near: !best.pointer, dist: best.disp };
};

// Where a dragged solid will go when it is released on a join: a
// translucent copy there (green, or red when something is in the way), with
// the outline of the face it meets drawn on top so it shows through.
W.joinGhost = function (job, snap) {
  if (this.joinGhostObj) {
    this.shellGroup.remove(this.joinGhostObj);
    this.joinGhostObj.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    this.joinGhostObj = null;
  }
  if (!job || !snap || !snap.T) return;
  const T = snap.lift && !snap.bad ? new THREE.Matrix4().makeTranslation(0, snap.lift, 0).multiply(snap.T) : snap.T;
  const col = snap.bad ? '#ff5a4a' : '#3fcf6a';
  const pos = [], idx = [], line = [];
  let n = 0;
  for (const [p, w0] of job.start) {
    if (typeof p.id === 'string' && p.id.startsWith('inside:')) continue;
    const w = w0.map((v) => v.clone().applyMatrix4(T));
    for (const v of w) pos.push(v.x, v.y, v.z);
    for (let i = 1; i < w.length - 1; i++) idx.push(n, n + i, n + i + 1);
    w.forEach((a, i) => { const b = w[(i + 1) % w.length]; line.push(a.x, a.y, a.z, b.x, b.y, b.z); });
    n += w.length;
  }
  const g = new THREE.Group();
  g.userData.ui = true;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  const edges = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.9 }));
  // the face it meets: a band round its outline, seen through everything
  const wB = this.shell.worldPoly(snap.B);
  const nB = this.shell.worldNormal(snap.B).normalize();
  const cB = wB.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(wB.length);
  const off = nB.clone().multiplyScalar(this.edgeLen * 0.004).add(new THREE.Vector3(0, snap.lift && !snap.bad ? snap.lift : 0, 0));
  const sp = [], si = [];
  wB.forEach((a0, i) => {
    const a = a0.clone().add(off), b = wB[(i + 1) % wB.length].clone().add(off);
    const inward = new THREE.Vector3().crossVectors(nB, b.clone().sub(a)).normalize();
    if (inward.dot(cB.clone().add(off).sub(a)) < 0) inward.negate();
    const k = sp.length / 3;
    const wv = inward.multiplyScalar(this.edgeLen * 0.06);
    for (const v of [a, b, b.clone().add(wv), a.clone().add(wv)]) sp.push(v.x, v.y, v.z);
    si.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  sg.setIndex(si);
  const band = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }));
  fill.renderOrder = 7; edges.renderOrder = 7; band.renderOrder = 9;
  for (const o of [fill, edges, band]) { o.raycast = () => {}; o.userData.ui = true; g.add(o); }
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.joinGhostObj = g;
};

// In a 3D form, Cut & Join takes whole solids: pull one away from the
// others (it keeps its faces; the faces where they met show on both), or
// drag it onto a matching face to join them face to face. A net lying flat
// works edge by edge as before.
const scissors0 = T.beginScissors;
T.beginScissors = function (ptr, hit) {
  const ws = this.ws;
  if (!hit || !hit.panel || !ws.solidLevel(hit.panel)) return scissors0.call(this, ptr, hit);
  // The form (and any other 3D form it could join) at rest where it stands.
  const id = hit.panel.id;
  const todo = ws.shell.pieces().filter((c) => !c.every((p) => isIdentity(p.M)) && ws.solidLevel(c[0])).map((c) => c[0].id);
  for (const pid of todo) { const p = ws.shell.panelById.get(pid); if (p) ws.settleForm(ws.componentOf(p)); }
  const P = ws.shell.panelById.get(id);
  if (!P) return null;
  return this.beginCutJoinSolid(ptr, { ...hit, panel: P });
};
