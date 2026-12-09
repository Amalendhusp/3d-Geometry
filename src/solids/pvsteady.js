// The preview while you add to (or take from) the model.
//
//  - A net that does not close into a whole solid still has a 3D preview:
//    its faces fold as they would on the solid they belong to (an open box
//    for five squares of a cube), and a panel that has no place on that solid
//    shows as an open flap, attached at its edge and lying in the plane of
//    the face it hangs from.
//  - An addition leaves what was already in the preview where it was: the
//    same scale, and the faces that were there in the same place (the largest
//    set of them that still fit together). Only when that would put it over
//    the model does the preview lay itself out afresh.
//  - The faces an addition brought show in a subtle green tint with clear
//    edges, until the next change to the model.
//  - While you add, the view never glides to show the preview.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { template } from './polyhedra.js';
import { rigidFrom } from './pieces.js';

const W = SolidsWorkspace.prototype;
const TYPES = ['cube', 'tetra', 'octa', 'cubocta', 'icosa', 'dodeca'];
const age = (p) => { const [a, b] = String(p.id).split(':').map(Number); return (a || 0) * 1000 + (b || 0); };

// ------------------------------------------------ open forms and flaps

// Fold a flat net onto the known solid that takes most of its faces. Older
// faces claim their places first; a face whose place is taken (or that the
// solid has no place for) is a flap, and so is everything hinged beyond it.
W.foldWithFlaps = function (comp) {
  const sh = this.shell;
  if (comp.length < 3) return null;
  const set = new Set(comp);
  const links = new Map(comp.map((p) => [p, []]));
  let hinges = 0;
  for (const p of comp) p.edges.forEach((e, i) => {
    if (e.type !== 'hinge' || !e.shared) return;
    const u = e.uses.find((x) => x.panel !== p);
    if (!u || !set.has(u.panel)) return;
    links.get(p).push({ i, Q: u.panel, j: u.i });
    hinges++;
  });
  if (hinges / 2 !== comp.length - 1) return null;   // not one tree of hinges
  const len = (p, k) => p.verts[k].distanceTo(p.verts[(k + 1) % p.verts.length]);
  const L = len(comp[0], 0);
  if (!comp.every((p) => p.verts.every((_, k) => Math.abs(len(p, k) - L) < L * 1e-6))) return null;
  const R0 = comp.slice().sort((a, b) => age(a) - age(b))[0];
  let best = null;
  for (const type of TYPES) {
    const T = template(type);
    const dir = new Map();
    T.faces.forEach((f, fi) => f.idx.forEach((v, k) => dir.set(`${v}>${f.idx[(k + 1) % f.idx.length]}`, { fi, k })));
    for (let fi0 = 0; fi0 < T.faces.length; fi0++) {
      if (T.faces[fi0].sides !== R0.verts.length) continue;
      for (let r0 = 0; r0 < R0.verts.length; r0++) {
        const map = new Map([[R0, { fi: fi0, r: r0 }]]);
        const used = new Set([fi0]);
        const flaps = new Map();   // flap -> the mapped face it hangs from
        const open = [];           // [panel, from]: reached, not placed yet
        for (const l of links.get(R0)) open.push({ ...l, P: R0 });
        while (open.length) {
          open.sort((a, b) => age(a.Q) - age(b.Q));
          const { P, i, Q, j } = open.shift();
          if (map.has(Q) || flaps.has(Q)) continue;
          let ok = false;
          if (map.has(P)) {
            const { fi, r } = map.get(P);
            const f = T.faces[fi], n = f.sides;
            const g = dir.get(`${f.idx[(r + i + 1) % n]}>${f.idx[(r + i) % n]}`);
            if (g && T.faces[g.fi].sides === Q.verts.length && !used.has(g.fi)) {
              const m = Q.verts.length;
              map.set(Q, { fi: g.fi, r: ((g.k - j) % m + m) % m });
              used.add(g.fi);
              ok = true;
            }
          }
          if (!ok) flaps.set(Q, map.has(P) ? P : flaps.get(P));
          for (const l of links.get(Q)) if (l.Q !== P) open.push({ ...l, P: Q });
        }
        if (map.size < 3) continue;
        const score = map.size * 100 - flaps.size;
        if (!best || score > best.score) best = { score, type, T, map, flaps };
      }
    }
  }
  if (!best || best.map.size === comp.length && best.map.size === best.T.faces.length) return null;   // (a whole solid: matchClosure's)
  const { T, map, flaps } = best;
  const closed = new Map();
  for (const [p, { fi, r }] of map) {
    const face = T.faces[fi], n = face.sides;
    closed.set(p, p.verts.map((_, k) => T.verts[face.idx[(r + k) % n]].clone().multiplyScalar(L)));
  }
  const G = rigidFrom(closed.get(R0), sh.worldPoly(R0));
  for (const pts of closed.values()) for (const v of pts) v.applyMatrix4(G);
  // a flap: rigid with the face it hangs from, as in the flat net
  const toClosed = new Map();
  const polys = [];
  for (const p of comp) {
    if (closed.has(p)) { polys.push({ id: p.id, verts: closed.get(p) }); continue; }
    const P = flaps.get(p);
    if (!toClosed.has(P)) toClosed.set(P, rigidFrom(sh.worldPoly(P), closed.get(P)));
    polys.push({ id: p.id, verts: sh.worldPoly(p).map((v) => v.applyMatrix4(toClosed.get(P))) });
  }
  const missing = T.faces.length - map.size;
  return { ok: true, groups: [polys], open: true, flapIds: new Set([...flaps.keys()].map((p) => p.id)), partial: { type: best.type, missing, flaps: flaps.size } };
};

const folded1 = W.previewFolded;
W.previewFolded = function (comp) {
  const f = folded1.call(this, comp);
  if (f.ok || comp.length < 3 || this.restClosed(comp) || !this.restFlat(comp)) return f;
  return this.foldWithFlaps(comp) || f;
};

// ------------------------------------------------ a steady layout

// Each face's place in the last preview drawn: id -> { kind, scale, verts }.
const remember = (ws, items) => {
  const m = new Map();
  for (const it of items) it.polys.forEach((w, j) => { if (it.ids && it.ids[j] !== undefined) m.set(it.ids[j], { kind: it.kind, scale: it.scale, verts: w.map((v) => v.clone()) }); });
  ws.pvPrev = m;
  // each preview's offset as drawn (see pvOffsetFor in pvlink.js)
  ws.pvPrevOffs = new Map();
  if (ws.pvOffsets) for (const [key, v] of ws.pvOffsets) ws.pvPrevOffs.set(key, v.clone());
  ws.pvPrevKey = ws.pvKindCur || '';
};

// The turn about the vertical and the shift that take `a` (verts) onto `b`, if any.
const yawFit = (a, b, tol) => {
  if (a.length !== b.length || a.length < 2) return null;
  const da = a[1].clone().sub(a[0]), db = b[1].clone().sub(b[0]);
  const th = Math.atan2(db.x, db.z) - Math.atan2(da.x, da.z);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), th);
  const t = b[0].clone().sub(a[0].clone().applyQuaternion(q));
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(t);
  return a.every((v, k) => v.clone().applyMatrix4(m).distanceTo(b[k]) < tol) ? m : null;
};

W.pvAnchor = function (L) {
  const prev = this.pvPrev;
  if (!prev || !prev.size || L.live) return;
  // (other previews than last time: they are laid out afresh)
  if ((this.pvKindCur || '') !== (this.pvPrevKey || '')) return;
  // While a preview is dragged, its faces keep their places relative to
  // one another (the same turn and scale), moved by the drag; the others
  // stay where they were.
  const shiftOf = (it) => {
    const key = this.pvGroupKey ? this.pvGroupKey(it) : '';
    const off = this.pvOffsets && this.pvOffsets.get(key), prev = this.pvPrevOffs && this.pvPrevOffs.get(key);
    const d = off && prev ? off.clone().sub(prev) : new THREE.Vector3();
    d.y = 0;
    return { d, mine: !!(off && off.lengthSq() > 0) };
  };
  const mb = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) mb.expandByPoint(v);
  const gap = this.edgeLen * 0.25;
  const foot = mb.isEmpty() ? null : { x0: mb.min.x - gap, x1: mb.max.x + gap, z0: mb.min.z - gap, z1: mb.max.z + gap };
  const fresh = new Set();
  for (const it of L.items) {
    const common = it.ids.map((id, j) => [id, j]).filter(([id]) => prev.has(id) && prev.get(id).kind === it.kind);
    if (!common.length) continue;
    const { d: shift, mine } = shiftOf(it);
    const dragged = shift.lengthSq() > 0;
    for (const id of it.ids) if (!prev.has(id)) fresh.add(id);
    // the scale it had
    const s0 = prev.get(common[0][0]).scale;
    let polys = it.polys.map((w) => w.map((v) => v.clone()));
    if (Math.abs(s0 - it.scale) > 1e-6) {
      const c = new THREE.Box3().setFromPoints(polys.flat()).getCenter(new THREE.Vector3());
      const k = s0 / it.scale;
      for (const w of polys) for (const v of w) v.sub(c).multiplyScalar(k).add(c);
      // (resting on the table again)
      const y0 = Math.min(...polys.flat().map((v) => v.y));
      for (const w of polys) for (const v of w) v.y -= y0;
    }
    const tol = this.edgeLen * 2e-3 * s0;
    // the move that keeps the most faces where they were
    let best = null;
    const target = (id) => { const b = prev.get(id).verts; return dragged ? b.map((v) => v.clone().add(shift)) : b; };
    for (const [id, j] of common) {
      const m = yawFit(polys[j], target(id), tol);
      if (!m) continue;
      const n = common.filter(([id2, j2]) => { const b = target(id2), a = polys[j2]; return a.length === b.length && a.every((v, k) => v.clone().applyMatrix4(m).distanceTo(b[k]) < tol); }).length;
      if (!best || n > best.n) best = { m, n };
      if (best.n === common.length) break;
    }
    if (!best) continue;
    for (const w of polys) for (const v of w) v.applyMatrix4(best.m);
    // never over the model: if it would be, it moves out to the side it is on, as a whole
    // (a preview you moved goes where you take it, and stays there)
    if (foot && !dragged && !mine) {
      const bb = new THREE.Box3().setFromPoints(polys.flat());
      if (bb.max.x > foot.x0 && bb.min.x < foot.x1 && bb.max.z > foot.z0 && bb.min.z < foot.z1) {
        const d = this.pvSide === 'back' ? new THREE.Vector3(0, 0, foot.z0 - bb.max.z) : new THREE.Vector3(foot.x1 - bb.min.x, 0, 0);
        for (const w of polys) for (const v of w) v.add(d);
        it.shifted = true;
      }
    }
    it.polys = polys;
    it.scale = s0;
    it.kept = best.n;
  }
  // The new faces stay marked until the model changes again.
  const h = this.history ? this.history.length : 0;
  if (fresh.size) this.pvFresh = { ids: fresh, hist: h };
  else if (this.pvFresh && this.pvFresh.hist !== h) { this.pvFresh = null; this.pvSig = ''; }
};

const layout1 = W.previewLayout;
W.previewLayout = function () {
  const L = layout1.call(this);
  this.pvAnchor(L);
  const fr = this.pvFresh;
  for (const it of L.items) it.fresh = fr ? it.ids.map((id) => fr.ids.has(id)) : null;
  return L;
};

// ------------------------------------------------ drawing

const freshFill = new THREE.MeshBasicMaterial({ color: '#4fdc96', transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
const freshEdge = new THREE.MeshBasicMaterial({ color: '#e9fff4', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false });
const polyNormal = (w) => { const n = new THREE.Vector3(); for (let i = 0; i < w.length; i++) { const a = w[i], b = w[(i + 1) % w.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); } return n.normalize(); };

const build1 = W.previewBuild;
W.previewBuild = function (items) {
  const r = build1.call(this, items);
  remember(this, items || []);
  this.pvDrawFresh(items || []);
  return r;
};

W.pvDrawFresh = function (items) {
  const g = this.pvGroup;
  if (!g) return;
  for (const o of g.children.filter((c) => c.userData && c.userData.fresh)) { g.remove(o); o.geometry.dispose(); }
  const fill = [], fidx = [], rib = [], ridx = [];
  let n = 0, rn = 0;
  for (const it of items) {
    if (!it.fresh) continue;
    const sc = it.scale || 1;
    it.polys.forEach((w, j) => {
      if (!it.fresh[j] || w.length < 3) return;
      const nrm = polyNormal(w);
      const lift = this.edgeLen * 0.003 * sc;
      for (const v of w) fill.push(v.x + nrm.x * lift, v.y + nrm.y * lift, v.z + nrm.z * lift);
      for (let i = 1; i < w.length - 1; i++) fidx.push(n, n + i, n + i + 1);
      n += w.length;
      // clear edges: a thin light strip inside each edge, on both sides
      const width = Math.max(this.edgeLen * 0.035 * sc, 0.0012);
      for (const sgn of [1, -1]) for (let i = 0; i < w.length; i++) {
        const a = w[i], b = w[(i + 1) % w.length];
        const inward = new THREE.Vector3().crossVectors(nrm, b.clone().sub(a)).normalize();
        const o = nrm.clone().multiplyScalar(sgn * lift * 1.5);
        const a2 = a.clone().addScaledVector(inward, width), b2 = b.clone().addScaledVector(inward, width);
        for (const v of [a, b, b2, a2]) rib.push(v.x + o.x, v.y + o.y, v.z + o.z);
        ridx.push(rn, rn + 1, rn + 2, rn, rn + 2, rn + 3);
        rn += 4;
      }
    });
  }
  const add = (pos, idx, mat, order) => {
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, mat);
    m.raycast = () => {}; m.renderOrder = order; m.userData.ui = true; m.userData.fresh = true;
    g.add(m);
  };
  add(fill, fidx, freshFill, 6);
  add(rib, ridx, freshEdge, 7);
};

// The preview starts afresh when it is turned on (nothing to keep or mark).
const hide1 = W.previewHide;
W.previewHide = function () {
  this.pvPrev = null;
  this.pvFresh = null;
  return hide1.call(this);
};

// While adding, the view stays where it is.
const refresh1 = W.previewRefresh;
W.previewRefresh = function () {
  if (this.placing) { this.pvGlideCheck = false; this.pvKinds = ''; }
  return refresh1.call(this);
};
