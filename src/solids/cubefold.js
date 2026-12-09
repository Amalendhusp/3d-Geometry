// Refold for nets of equal squares (nets of polycubes: a cube, two cubes,
// an L, a T or a tripod of cubes, ...).
//
// Refold's general search joins edges one pair at a time and keeps the
// first fold that works for that pair, so on a larger net of squares it can
// fold a square into the wrong opening early and then find nothing that
// closes (it partly folds, or, on a net that remembers an earlier form,
// reports two faces that collide in the poses it tried). In a closed form
// made of cubes every hinge is either flat or turned a quarter either way,
// so for such a net every combination is searched (faces may not land on
// one another, an edge joins at most two faces), and a fold where every
// edge meets another edge, the right way out, with no faces passing through
// each other is the fold. Edges glued as seams stay joined; edges
// remembered as partners decide between two folds. When no such fold
// exists, Refold's own search runs as before.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

const isSquare = (p, side) => {
  if (p.verts.length !== 4) return false;
  for (let k = 0; k < 4; k++) {
    const a = p.verts[k], b = p.verts[(k + 1) % 4], c = p.verts[(k + 2) % 4];
    if (Math.abs(a.distanceTo(b) - side) > side * 1e-4) return false;
    if (Math.abs(b.clone().sub(a).normalize().dot(c.clone().sub(b).normalize())) > 1e-4) return false;
  }
  return true;
};

// A fold of the net into a closed form of cubes, in the shape zipFold
// returns ({ pairs, x, rootTo, roots, rest, open: [], tried }), or null.
W.squareFold = function (comp, F, { rest = false, budget = 1500 } = {}) {
  if (rest || comp.length < 6) return null;
  const sh = this.shell;
  const side = comp[0].verts[0].distanceTo(comp[0].verts[1]);
  if (!comp.every((p) => isSquare(p, side))) return null;
  if (sh.hingeComponent(comp[0]).size !== comp.length) return null;
  const inComp = new Set(comp);
  if (F.loops.some((e) => e.uses.some((u) => inComp.has(u.panel)))) return null;
  const roots = comp.filter((p) => !F.parent.has(p));
  if (roots.length !== 1) return null;
  const root = roots[0];
  const order = F.order.filter((p) => inComp.has(p) && F.parent.has(p));
  // every hinge flat in the rest form (a net laid out flat)
  if (order.some((p) => { const l = F.parent.get(p); return Math.abs(sh.interior(l.e, p, l.parent) - Math.PI) > 1e-6; })) return null;
  // lattice frame on the root square (rest frame; the root's pose is left out)
  const o = root.verts[0];
  const u = root.verts[1].clone().sub(o).normalize();
  const w = root.verts[3].clone().sub(o).normalize();
  const n = u.clone().cross(w);
  const h = side / 2;
  // glued seams must stay joined
  const byId = new Map(comp.map((p) => [p.id, p]));
  const seams = [];
  for (const [a, b] of this.comp.seams) {
    const [pa, ia] = [a.slice(0, a.lastIndexOf('#')), +a.slice(a.lastIndexOf('#') + 1)];
    const [pb, ib] = [b.slice(0, b.lastIndexOf('#')), +b.slice(b.lastIndexOf('#') + 1)];
    if (byId.has(pa) && byId.has(pb)) seams.push([byId.get(pa), ia, byId.get(pb), ib]);
  }
  const partners = (this.comp.partners || []).map(([a, b]) => [a, b]).filter(([a, b]) => byId.has(a.slice(0, a.lastIndexOf('#'))) && byId.has(b.slice(0, b.lastIndexOf('#'))));
  const Ms = new Map([[root, new THREE.Matrix4()]]);
  // lattice coordinates in half-squares; a face is kept as its corners, its
  // directed edges (each may appear once: two faces on an edge run it
  // opposite ways) and the cubes behind it (inside) and in front (outside)
  const lat = (v) => { const d = v.clone().sub(o); return [Math.round(d.dot(u) / h), Math.round(d.dot(w) / h), Math.round(d.dot(n) / h)]; };
  const pk = (x) => `${x[0]},${x[1]},${x[2]}`;
  const faces = new Set();
  const dir = new Set();
  const cube = new Map();          // cube centre -> [inside count, outside count]
  const placedOf = new Map();
  // a closed form of F squares encloses at most (F/6)^1.5 cubes
  const vmax = Math.floor(Math.pow(comp.length / 6, 1.5) + 1e-9);
  let insideN = 0;
  const turnsOf = new Map();       // panel -> the three rest turns about its hinge
  const Q = Math.PI / 2;
  const turns = [Q, 0, -Q];
  for (const p of order) { const l = F.parent.get(p); turnsOf.set(p, turns.map((t) => sh.restRotation(l.e, p, t))); }
  const tmp = new THREE.Vector3();
  const place = (p, M) => {
    const c = p.verts.map((v) => lat(tmp.copy(v).applyMatrix4(M)));
    const mid = [0, 1, 2].map((k) => (c[0][k] + c[2][k]) / 2);
    const fk = pk(mid);
    if (faces.has(fk)) return false;
    const ds = c.map((x, k) => `${pk(x)}>${pk(c[(k + 1) % 4])}`);
    if (ds.some((d) => dir.has(d))) return false;
    // outward: the face's own normal (a net lies face down: outward is down)
    const nn = lat(tmp.copy(p.normal).transformDirection(M).multiplyScalar(h).add(o));
    const inC = pk([mid[0] - nn[0], mid[1] - nn[1], mid[2] - nn[2]]), outC = pk([mid[0] + nn[0], mid[1] + nn[1], mid[2] + nn[2]]);
    const ci = cube.get(inC), co = cube.get(outC);
    if ((ci && ci[1]) || (co && co[0])) return false;
    // no more cubes inside than the faces can enclose
    if (!ci && insideN + 1 > vmax) return false;
    faces.add(fk);
    for (const d of ds) dir.add(d);
    if (!ci) { cube.set(inC, [1, 0]); insideN++; } else ci[0]++;
    if (!co) cube.set(outC, [0, 1]); else co[1]++;
    placedOf.set(p, { fk, ds, inC, outC, c });
    Ms.set(p, M);
    return true;
  };
  const unplace = (p) => {
    const r = placedOf.get(p);
    faces.delete(r.fk);
    for (const d of r.ds) dir.delete(d);
    const ci = cube.get(r.inC); ci[0]--; if (!ci[0] && !ci[1]) { cube.delete(r.inC); insideN--; }
    const co = cube.get(r.outC); co[1]--; if (!co[0] && !co[1]) cube.delete(r.outC);
    placedOf.delete(p);
    Ms.delete(p);
  };
  place(root, new THREE.Matrix4());
  const t0 = performance.now();
  let nodes = 0, out = false;
  const sols = [];
  const key = (v) => pk(lat(v));
  // every edge meets one other edge the reverse way, every cube inside is
  // closed on all six sides, and the glued seams meet
  const closes = () => {
    for (const d of dir) { const [a, b] = d.split('>'); if (!dir.has(`${b}>${a}`)) return false; }
    // the right way out (not inside out)
    let vol = 0;
    for (const p of comp) { const c = placedOf.get(p).c; for (let i = 1; i < 3; i++) vol += c[0][0] * (c[i][1] * c[i + 1][2] - c[i][2] * c[i + 1][1]) - c[0][1] * (c[i][0] * c[i + 1][2] - c[i][2] * c[i + 1][0]) + c[0][2] * (c[i][0] * c[i + 1][1] - c[i][1] * c[i + 1][0]); }
    if (vol <= 0) return false;
    for (const [A, ia, B, ib] of seams) {
      const a = placedOf.get(A).c, b = placedOf.get(B).c;
      if (pk(a[ia]) !== pk(b[(ib + 1) % 4]) || pk(a[(ia + 1) % 4]) !== pk(b[ib])) return false;
    }
    return true;
  };
  const dfs = (idx) => {
    if (out) return;
    if (++nodes % 1024 === 0 && performance.now() - t0 > budget) { out = true; return; }
    if (idx === order.length) {
      if (closes()) { sols.push(new Map([...Ms].map(([p, M]) => [p, M.clone()]))); }
      if (sols.length >= 4) out = true;
      return;
    }
    const p = order[idx], l = F.parent.get(p);
    const base = Ms.get(l.parent), R = turnsOf.get(p);
    for (let k = 0; k < 3; k++) {
      const M = base.clone().multiply(R[k]);
      if (!place(p, M)) continue;
      dfs(idx + 1);
      unplace(p);
      if (out) return;
    }
  };
  dfs(0);
  this.squareDebug = { nodes, ms: Math.round(performance.now() - t0), found: sols.length, timedOut: out && sols.length < 4 };
  if (!sols.length) return null;
  // the panels' angles for a solution (from their own rest)
  const anglesOf = (S) => {
    const x = new Map();
    for (const p of order) {
      const l = F.parent.get(p);
      const rel = S.get(l.parent).clone().invert().multiply(S.get(p));
      let best = 0, bd = Infinity;
      for (const t of turns) { const d = rel.elements.reduce((s, v, k) => s + Math.abs(v - sh.restRotation(l.e, p, t).elements[k]), 0); if (d < bd) { bd = d; best = t; } }
      x.set(p, best);
    }
    return x;
  };
  // several folds: the one that joins the most remembered partners
  const score = (S) => {
    let s = 0;
    for (const [a, b] of partners) {
      const A = byId.get(a.slice(0, a.lastIndexOf('#'))), B = byId.get(b.slice(0, b.lastIndexOf('#')));
      const ia = +a.slice(a.lastIndexOf('#') + 1), ib = +b.slice(b.lastIndexOf('#') + 1);
      const wa = A.verts.map((v) => v.clone().applyMatrix4(S.get(A))), wb = B.verts.map((v) => v.clone().applyMatrix4(S.get(B)));
      if (key(wa[ia]) === key(wb[(ib + 1) % 4]) && key(wa[(ia + 1) % 4]) === key(wb[ib])) s++;
    }
    return s;
  };
  const S = sols.map((s) => ({ s, sc: score(s) })).sort((a, b) => b.sc - a.sc)[0].s;
  // the pose, checked for faces passing through each other
  const x = anglesOf(S);
  const saved = comp.map((p) => p.M.clone());
  const R0 = root.M.clone();
  for (const p of comp) p.M.copy(R0.clone().multiply(S.get(p)));
  const bad = sh.overlaps((a, b) => inComp.has(a) && inComp.has(b)).pairs.length;
  // edges that meet: pairs, as zipFold gives them
  const half = [];
  for (const p of comp) p.edges.forEach((e, i) => {
    if (this.isSeamed(p, i)) return;
    if (e.uses.length === 1 || (e.uses.length === 2 && e.type !== 'hinge')) half.push({ p, i, len: side, cut: e.uses.length === 2 ? e : null, done: true, a: key(p.verts[i].clone().applyMatrix4(S.get(p))), b: key(p.verts[(i + 1) % 4].clone().applyMatrix4(S.get(p))) });
  });
  comp.forEach((p, i) => p.M.copy(saved[i]));
  if (bad) return null;
  const pairs = [];
  const used = new Set();
  for (const m of half) {
    if (used.has(m)) continue;
    const f = half.find((y) => y !== m && !used.has(y) && y.a === m.b && y.b === m.a);
    if (!f) return null;
    used.add(m); used.add(f);
    pairs.push([m, f]);
  }
  return { pairs, x, rootTo: new Map([[root, root.M.clone()]]), roots: [root], rest: false, open: [], tried: new Map(), square: true, folds: sols.length };
};

// Refold's search: a net of squares that closes into cubes folds that way.
const zip0 = W.zipFold;
W.zipFold = function (comp, F, opts = {}) {
  const s = this.squareFold(comp, F, opts);
  if (s) return s;
  return zip0.call(this, comp, F, opts);
};
