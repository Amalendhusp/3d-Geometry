// Printable nets: Export → Flat net as an SVG at the model's own size, or a
// PDF of A4 pages laid out for cutting and folding.
//
// The net comes straight from the model as it is, and the model is never
// changed:
//  - An object lying flat is used as it lies (its pieces keep their places in
//    the SVG; the PDF packs them onto pages).
//  - An object that is folded, or partly folded, is laid flat on a copy of its
//    poses (its hinges opened out to their flat angles), then the poses are
//    put back.
//  - Faces stay whole. A piece of net that would overlap itself, or (in the
//    PDF) would not fit on a page, is split along one of its fold lines; the
//    two sides of the new join get the same number, like every other join.
//  - Joins: edges that are glued together in the finished form (the two sides
//    of an edge the model cuts, seams glued while folding, and edges that
//    meet in the form it folds back into). Equal numbers join, and one side
//    of each join gets a glue tab.
//  - Fold lines: mountain or valley as seen on the printed side (the outside
//    of the form), from the form the net folds back into; coplanar panel
//    divisions are drawn as "no fold".
//  - Something that cannot be cut from flat paper (a warped or collapsed face,
//    a face larger than a page) is named, so it can be found and fixed.
//
// Coordinates here are millimetres in a 2D frame seen from the printed side,
// x to the right and y up.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const MM = 1000;

// A4 portrait, millimetres: the printable area for pieces (inside the margins,
// under the header and above the footer).
export const A4 = { w: 210, h: 297, margin: 10, header: 20, footer: 24 };
A4.cw = A4.w - 2 * A4.margin;
A4.ch = A4.h - 2 * A4.margin - A4.header - A4.footer;
// An A4 sheet, portrait or landscape (landscape where that saves a split or
// a sheet): the printable area lies inside the margins, below the header and
// above the footer (a landscape sheet's footer is one row).
export function pageBox(o = 'p') {
  const land = o === 'l';
  const w = land ? 297 : 210, h = land ? 210 : 297;
  const footer = land ? 14 : A4.footer;
  return { o: land ? 'l' : 'p', w, h, footer, cw: w - 2 * A4.margin, ch: h - 2 * A4.margin - A4.header - footer };
}
const BOXES = [pageBox('p'), pageBox('l')];
export const PAGE_BUDGET = 4;          // sheets, unless changed
export const MAX_BUDGET = 10;
const GAP = 3;          // between pieces on a page, mm
const TAB = 7;          // glue tab depth, mm on paper (at most)
export const DEFAULT_SHORTEST = 30;   // mm: the shortest panel edge in the PDF
export const PAGE_TARGET = 4;

// ------------------------------------------------------------------ 2D

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const centroid = (P) => P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
const signedArea = (P) => { let s = 0; for (let i = 0; i < P.length; i++) s += cross(P[i], P[(i + 1) % P.length]); return s / 2; };
const rot = (p, c, s) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];

function isConvex(P) {
  let sign = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length];
    const z = cross(sub(b, a), sub(c, b));
    if (Math.abs(z) < 1e-9) continue;
    if (!sign) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

function inTri(p, a, b, c) {
  const d1 = cross(sub(b, a), sub(p, a)), d2 = cross(sub(c, b), sub(p, b)), d3 = cross(sub(a, c), sub(p, c));
  return (d1 > 1e-12 && d2 > 1e-12 && d3 > 1e-12) || (d1 < -1e-12 && d2 < -1e-12 && d3 < -1e-12);
}

// Convex parts of a simple polygon (itself, or the triangles of an ear cut).
function convexParts(P) {
  if (P.length <= 3 || isConvex(P)) return [P];
  const ccw = signedArea(P) > 0;
  const idx = P.map((_, i) => i);
  const out = [];
  for (let guard = 0; idx.length > 3 && guard < 500; guard++) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = P[i0], b = P[i1], c = P[i2];
      const z = cross(sub(b, a), sub(c, b));
      if (ccw ? z <= 1e-12 : z >= -1e-12) continue;
      if (idx.some((j) => j !== i0 && j !== i1 && j !== i2 && inTri(P[j], a, b, c))) continue;
      out.push([a, b, c]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length >= 3) out.push(idx.map((i) => P[i]));
  return out;
}

// Two convex polygons overlap by more than `tol` (touching is not overlapping).
function convexOverlap(A, B, tol) {
  for (const S of [A, B]) {
    for (let i = 0; i < S.length; i++) {
      const a = S[i], b = S[(i + 1) % S.length];
      let x = -(b[1] - a[1]), y = b[0] - a[0];
      const len = Math.hypot(x, y);
      if (len < 1e-12) continue;
      x /= len; y /= len;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of A) { const d = p[0] * x + p[1] * y; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const p of B) { const d = p[0] * x + p[1] * y; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= tol) return false;
    }
  }
  return true;
}

const boxOf = (pts) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of pts) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; } return b; };
const boxesMeet = (a, b, tol) => a[0] < b[2] - tol && b[0] < a[2] - tol && a[1] < b[3] - tol && b[1] < a[3] - tol;

// Shapes made of convex parts, with a box each, for overlap tests.
const shapeOf = (P) => ({ P, box: boxOf(P), parts: convexParts(P) });
function shapesOverlap(A, B, tol) {
  if (!boxesMeet(A.box, B.box, tol)) return false;
  for (const a of A.parts) for (const b of B.parts) if (convexOverlap(a, b, tol)) return true;
  return false;
}

// Convex hull (monotone chain).
function hull(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const lower = [], upper = [];
  for (const p of P) { while (lower.length >= 2 && cross(sub(lower[lower.length - 1], lower[lower.length - 2]), sub(p, lower[lower.length - 1])) <= 0) lower.pop(); lower.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (upper.length >= 2 && cross(sub(upper[upper.length - 1], upper[upper.length - 2]), sub(p, upper[upper.length - 1])) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

// The turns worth trying for packing: each hull edge laid along x (the
// smallest box is always among them), smallest box first.
function orientations(pts) {
  const H = hull(pts);
  const angs = new Set([0]);
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length];
    if (dist(a, b) < 1e-6) continue;
    let t = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    t = ((t % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
    angs.add(Math.round(t * 1e6) / 1e6);
  }
  const out = [];
  for (const t of angs) {
    const c = Math.cos(t), s = Math.sin(t);
    const b = boxOf(H.map((p) => rot(p, c, s)));
    out.push({ t, w: b[2] - b[0], h: b[3] - b[1] });
  }
  out.sort((a, b) => a.w * a.h - b.w * b.h);
  return out;
}

// Does something of these points fit a w × h area (turned as needed)? The
// best turn that fits, or null.
function fitTurn(pts, w, h) {
  let best = null;
  for (const o of orientations(pts)) {
    for (const r of [0, 1]) {
      const ow = r ? o.h : o.w, oh = r ? o.w : o.h;
      if (ow <= w + 1e-6 && oh <= h + 1e-6 && (!best || ow * oh < best.w * best.h - 1e-9)) best = { t: o.t + (r ? Math.PI / 2 : 0), w: ow, h: oh };
    }
  }
  return best;
}

const newell = (pts) => {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n;
};
const centroid3 = (pts) => pts.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(pts.length);

// A 2D frame in a plane, seen from the side its normal points to (the
// printed side): u to the right, v up, n toward you.
function frameFor(n, o) {
  let u = new THREE.Vector3(-1, 0, 0);
  u.addScaledVector(n, -u.dot(n));
  if (u.lengthSq() < 0.01) { u = new THREE.Vector3(0, 0, 1); u.addScaledVector(n, -u.dot(n)); }
  u.normalize();
  const v = n.clone().cross(u).normalize();
  return { n: n.clone(), o: o.clone(), to2: (p) => { const d = p.clone().sub(o); return [d.dot(u) * MM, d.dot(v) * MM]; }, dev: (p) => Math.abs(p.clone().sub(o).dot(n)) };
}

const ukey = (p, i) => `${p.id}#${i}`;

// ------------------------------------------------------------ the net plan

// The model's net, worked out on a copy of its poses. Returns
//   { ok, pieces, folds, joins, free, shortest, objects, sources, notes }
// or { error, panels } naming what blocks it.
// opts.alt (the SVG gallery's other layouts): Map from an object's index to
// { pts: Map(face -> its flat corners, in mm, seen from the printed side),
// keys: the hinges of that layout }: the object is laid out so, as one
// piece, instead of as it is on the table.
W.netPlan = function (opts = {}) {
  const alt = opts.alt || null;
  const sh = this.shell;
  if (!sh || !sh.panels.length) return { error: 'There is nothing on the table to export yet.' };
  if (this.anim) return { error: 'Something is still moving. Export again when it has settled.' };
  const L = this.edgeLen;
  // Faces that cannot be cut from flat paper.
  for (const p of sh.panels) {
    let dev = 0;
    for (const v of p.verts) dev = Math.max(dev, Math.abs(v.clone().sub(p.verts[0]).dot(p.normal)));
    if (dev > Math.max(1e-5, L * 1e-4)) return { error: `Face P${p.no} is warped (a corner is ${(dev * MM).toFixed(2)} mm out of its plane), so it cannot be cut from flat paper. Fix it with Edit, then export again.`, panels: [p] };
    const a = newell(p.verts).length() / 2;
    if (a < L * L * 1e-6) return { error: `Face P${p.no} has collapsed (it has almost no area), so it cannot be cut out. Fix or delete it, then export again.`, panels: [p] };
  }
  const objs = sh.pieces();
  const F = sh.forest();
  const rootOf = sh.pieceRoots(F);
  const tolFlat = L * 1e-5;
  const isFlat = (comp) => {
    const n0 = sh.worldNormal(comp[0]).normalize(), o = sh.worldPoly(comp[0])[0];
    return comp.every((p) => sh.worldNormal(p).normalize().dot(n0) > 1 - 1e-7 && sh.worldPoly(p).every((v) => Math.abs(v.clone().sub(o).dot(n0)) < tolFlat));
  };
  const flatObj = objs.map(isFlat);
  // The form each object folds back into: its closed rest form (a 3D object,
  // opened or not), else the form as it is now (folded or part folded), else
  // (a flat net) the form it folds into, when that is known.
  const ref = new Map();
  const sources = objs.map((comp, k) => {
    if (this.restClosed(comp)) { for (const p of comp) ref.set(p, { poly: p.verts.map((v) => v.clone()), n: p.normal.clone().normalize() }); return flatObj[k] ? 'flat' : 'folded'; }
    if (!flatObj[k]) { for (const p of comp) ref.set(p, { poly: sh.worldPoly(p), n: sh.worldNormal(p).normalize() }); return 'folded'; }
    let f = null;
    try { f = comp.length >= 3 && this.previewFolded ? this.previewFolded(comp) : null; } catch { f = null; }
    if (f && f.ok && f.groups && f.groups.length === 1) {
      const byId = new Map(f.groups[0].map((q) => [q.id, q.verts]));
      if (comp.every((p) => byId.has(p.id))) {
        for (const p of comp) {
          const poly = byId.get(p.id).map((v) => v.clone());
          const s = Math.sign(newell(p.verts).dot(p.normal)) || 1;
          ref.set(p, { poly, n: newell(poly).multiplyScalar(s).normalize() });
        }
      }
    }
    return 'flat';
  });
  // Lay the folded objects flat on a copy of their poses (put back below).
  const flatW = new Map();
  const saved = sh.panels.map((p) => p.M.clone());
  try {
    const fold = new Set();
    objs.forEach((c, k) => { if (!flatObj[k] && !(alt && alt.has(k))) for (const p of c) fold.add(p); });
    if (fold.size) {
      const flatA = sh.flatAngles(F), cur = sh.forestAngles(F);
      const ang = new Map();
      for (const [c] of F.parent) ang.set(c, fold.has(c) ? flatA.get(c) : cur.get(c));
      sh.applyForest(F, ang, null);
      for (const p of fold) flatW.set(p, { poly: sh.worldPoly(p), n: sh.worldNormal(p).normalize() });
    }
  } finally {
    sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  }
  // Pieces (a hinge-connected part of an object each), in 2D seen from the
  // printed side. Flat objects lying in the same plane share one frame, so
  // the pieces keep their arrangement.
  const pieces = [];
  const frames = [];
  for (let k = 0; k < objs.length; k++) {
    const comp = objs[k];
    if (alt && alt.has(k)) { pieces.push({ obj: k, faces: comp.slice(), pts: alt.get(k).pts, arranged: false }); continue; }
    const groups = new Map();
    for (const p of comp) { const r = rootOf.get(p) || p; if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); }
    let common = null;
    if (flatObj[k]) {
      const n = sh.worldNormal(comp[0]).normalize(), o = sh.worldPoly(comp[0])[0];
      common = frames.find((f) => f.n.dot(n) > 1 - 1e-7 && f.dev(o) < tolFlat) || null;
      if (!common) { common = frameFor(n, o); frames.push(common); }
    }
    for (const [r, faces] of groups) {
      const w = (p) => (flatObj[k] ? sh.worldPoly(p) : flatW.get(p).poly);
      const fr = common || frameFor(flatW.get(r).n, flatW.get(r).poly[0]);
      for (const p of faces) {
        const n = flatObj[k] ? sh.worldNormal(p).normalize() : flatW.get(p).n;
        if (n.dot(fr.n) < 1 - 1e-5 || w(p).some((v) => fr.dev(v) > Math.max(tolFlat, L * 1e-4))) return { error: `Face P${p.no} cannot be laid flat with the faces it is hinged to (its hinges do not open out into one plane). Cut the hinge it hangs from with Cut & Join, then export again.`, panels: [p] };
      }
      const pts = new Map(faces.map((p) => [p, w(p).map((v) => fr.to2(v))]));
      pieces.push({ obj: k, faces, pts, arranged: flatObj[k] });
    }
  }
  const pieceOf = new Map();
  for (const pc of pieces) for (const p of pc.faces) pieceOf.set(p, pc);
  const seg = (p, i) => { const q = pieceOf.get(p).pts.get(p); return [q[i], q[(i + 1) % q.length]]; };
  const tol2 = Math.max(0.01, L * MM * 1e-4);
  // Fold lines: hinges whose two sides lie together in the same piece.
  const folds = [];
  const isFold = new Set();
  const kindOf = (P, iP, Q, e) => {
    const R = ref.get(P), S = ref.get(Q);
    if (R && S) {
      if (R.n.dot(S.n) > 1 - 1e-7) return 'flat';
      const s = centroid3(S.poly).sub(R.poly[iP]).dot(R.n);
      return s < 0 ? 'mountain' : 'valley';
    }
    if (!e || !e.shared || !e.uses.some((u) => u.panel === Q)) return 'fold';
    const phi = sh.interior(e, P, Q);
    if (Math.abs(phi - Math.PI) < 1e-6) return 'fold';
    return phi < Math.PI ? 'mountain' : 'valley';
  };
  // (a hinge of the layout: the model's own, or the other layout's)
  const ekey = (e) => e.uses.map((u) => ukey(u.panel, u.i)).sort().join('|');
  const hingeIn = (pc, e) => (alt && alt.has(pc.obj) ? alt.get(pc.obj).keys.has(ekey(e)) : !e.locked && e.type === 'hinge');
  for (const pc of pieces) for (const p of pc.faces) p.edges.forEach((e, i) => {
    if (!e.shared || !hingeIn(pc, e) || isFold.has(ukey(p, i))) return;
    const u = e.uses.find((x) => x.panel !== p);
    if (!u || pieceOf.get(u.panel) !== pc) return;
    const [a, b] = seg(p, i), [c, d] = seg(u.panel, u.i);
    if (!((dist(a, d) < tol2 && dist(b, c) < tol2) || (dist(a, c) < tol2 && dist(b, d) < tol2))) return;
    isFold.add(ukey(p, i)); isFold.add(ukey(u.panel, u.i));
    folds.push({ a: { p, i }, b: { p: u.panel, i: u.i }, kind: kindOf(p, i, u.panel, e), ...(e.pm ? { pm: true } : {}) });
  });
  // Every other side of a face is cut. Those glued to another make a join.
  const cuts = [];
  for (const pc of pieces) for (const p of pc.faces) for (let i = 0; i < p.verts.length; i++) if (!isFold.has(ukey(p, i))) cuts.push({ p, i, obj: pc.obj });
  const at = new Map(cuts.map((c, n) => [ukey(c.p, c.i), n]));
  const up = cuts.map((_, n) => n);
  const find = (n) => { while (up[n] !== n) { up[n] = up[up[n]]; n = up[n]; } return n; };
  const join = (a, b) => { if (a === undefined || b === undefined || cuts[a].obj !== cuts[b].obj) return; const ra = find(a), rb = find(b); if (ra !== rb) up[Math.max(ra, rb)] = Math.min(ra, rb); };
  // (the two sides of an edge the model cuts)
  for (const c of cuts) { const e = c.p.edges[c.i]; if (e.shared) for (const x of e.uses) if (x.panel !== c.p) join(at.get(ukey(c.p, c.i)), at.get(ukey(x.panel, x.i))); }
  // (seams glued while folding)
  for (const [ka, kb] of (this.comp && this.comp.seams) || []) join(at.get(ka), at.get(kb));
  // (edges that meet in the form it folds back into)
  const tolR = L * 2e-4;
  const byObj = new Map();
  cuts.forEach((c, n) => { const R = ref.get(c.p); if (!R) return; const A = R.poly[c.i], B = R.poly[(c.i + 1) % R.poly.length]; if (!byObj.has(c.obj)) byObj.set(c.obj, []); byObj.get(c.obj).push({ n, A, B, m: A.clone().add(B).multiplyScalar(0.5) }); });
  for (const list of byObj.values()) {
    const cell = L * 0.05;
    const grid = new Map();
    const kOf = (v) => `${Math.round(v.x / cell)},${Math.round(v.y / cell)},${Math.round(v.z / cell)}`;
    for (const s of list) { const k = kOf(s.m); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }
    for (const s of list) {
      const [gx, gy, gz] = kOf(s.m).split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const t of grid.get(`${gx + dx},${gy + dy},${gz + dz}`) || []) {
          if (t.n <= s.n) continue;
          if ((s.A.distanceTo(t.B) < tolR && s.B.distanceTo(t.A) < tolR) || (s.A.distanceTo(t.A) < tolR && s.B.distanceTo(t.B) < tolR)) join(s.n, t.n);
        }
      }
    }
  }
  const groups = new Map();
  cuts.forEach((c, n) => { const r = find(n); if (!groups.has(r)) groups.set(r, []); groups.get(r).push({ p: c.p, i: c.i }); });
  const joins = [], free = [];
  const together = (s, t) => {
    if (pieceOf.get(s.p) !== pieceOf.get(t.p)) return false;
    const [a, b] = seg(s.p, s.i), [c, d] = seg(t.p, t.i);
    return dist(a, d) < tol2 && dist(b, c) < tol2;
  };
  for (const g of groups.values()) {
    // (two sides that lie together in the same piece: the paper is whole
    // there, so it is a fold, not a cut to glue back)
    if (g.length === 2 && together(g[0], g[1])) { folds.push({ a: g[0], b: g[1], kind: kindOf(g[0].p, g[0].i, g[1].p, g[0].p.edges[g[0].i]), mended: true, ...(g[0].p.edges[g[0].i].pm ? { pm: true } : {}) }); continue; }
    if (g.length >= 2) joins.push({ no: joins.length + 1, sides: g });
    else free.push(g[0]);
  }
  let shortest = Infinity, longest = 0;
  for (const p of sh.panels) for (let i = 0; i < p.verts.length; i++) { const d = p.verts[i].distanceTo(p.verts[(i + 1) % p.verts.length]) * MM; shortest = Math.min(shortest, d); longest = Math.max(longest, d); }
  const plan = { ok: true, pieces, folds, joins, free, shortest, longest, objects: objs.length, sources, panels: sh.panels.length, splits: 0, alt: !!alt };
  splitOverlaps(plan);
  return plan;
};

// The layouts of the model's net for Export → Paper Pattern → SVG: the same
// list the round control steps through for each object (layoutList: the
// layout counted first, then every other overlap-free net found, each once),
// in the same order, numbered alike. With several objects, layout k takes
// each object's k-th (or, where it has fewer, its last). Returns
// { n, cur, at(k) } where at(k) makes layout k's plan when it is wanted
// (null for the layout the model has now: its own plan), or null.
W.netLayouts = function () {
  const sh = this.shell;
  if (!sh || !sh.panels.length || this.anim) return null;
  const objs = sh.pieces();
  const per = objs.map((comp) => { try { return { comp, L: this.layoutList(comp) }; } catch { return { comp, L: null }; } });
  const lens = per.map(({ L }) => (L && L.list ? L.list.length : 1));
  const n = Math.max(1, ...lens);
  const pick = (oi, k) => Math.min(k, lens[oi] - 1);
  // (the layout the model has: each object's own index, when they agree)
  const idx = per.map(({ L }) => (L ? L.index || 0 : 0));
  const cur = idx.every((i, oi) => i === pick(oi, idx[0])) ? idx[0] : -1;
  const at = (k) => {
    const alt = new Map();
    per.forEach(({ comp, L }, oi) => {
      if (!L || !L.sub || !L.flatPose) return;
      const j = pick(oi, k);
      if (j === (L.index || 0)) return;   // (as it is)
      const e = L.list[j];
      if (!e || !e.hinges) return;
      const { sub } = L;
      const F = L.flatPose(e.hinges);
      const root = F.roots[0] || sub.panels[0];
      const fr = frameFor(sub.worldNormal(root).normalize(), sub.worldPoly(root)[0]);
      const pts = new Map();
      for (const sp of sub.panels) { const p = sh.panelById.get(sp.id); if (p) pts.set(p, sub.worldPoly(sp).map((v) => fr.to2(v))); }
      if (pts.size !== comp.length) return;
      const keys = new Set([...e.hinges].map((h) => h.uses.map((u) => ukey(u.panel, u.i)).sort().join('|')));
      alt.set(oi, { pts, keys });
    });
    if (!alt.size) return null;
    const plan = this.netPlan({ alt });
    return plan && plan.ok ? plan : null;
  };
  return { n, cur, at, objects: objs.length };
};

// Other layouts of the model's net, for the SVG gallery: the overlap-free
// single nets found for each object (the same search as the layout control's,
// each layout once, not the same turned or mirrored, and not the one the
// model has). With several objects, the n-th layout takes each object's n-th
// (or, where it has fewer, the one it has). Returns up to `max` plans.
W.netAlternatives = function ({ max = 11, budgetMs = 700 } = {}) {
  const sh = this.shell;
  if (!sh || !sh.panels.length || this.anim) return [];
  const objs = sh.pieces();
  const per = objs.map((comp) => {
    let f;
    try { f = this.unfoldSub(comp); } catch { return []; }
    if (!f || f.error) return [];
    const { sub, flatPose, curSet } = f;
    const sigOf = (h) => { flatPose(h); return this.layoutSig(sub.panels.map((p) => sub.worldPoly(p))); };
    const seen = new Set();
    try { seen.add(sigOf(curSet)); } catch { /* (its own layout may not lie flat) */ }
    let found;
    try { found = sub.findNets(Math.max(40, max * 6), budgetMs, 11); } catch { return []; }
    const list = [];
    for (const h of found.nets) {
      const sig = sigOf(h);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const F = flatPose(h);
      const root = F.roots[0] || sub.panels[0];
      const fr = frameFor(sub.worldNormal(root).normalize(), sub.worldPoly(root)[0]);
      const pts = new Map();
      for (const sp of sub.panels) { const p = sh.panelById.get(sp.id); if (p) pts.set(p, sub.worldPoly(sp).map((v) => fr.to2(v))); }
      if (pts.size !== comp.length) continue;
      const keys = new Set([...h].map((e) => e.uses.map((u) => ukey(u.panel, u.i)).sort().join('|')));
      list.push({ pts, keys });
      if (list.length >= max) break;
    }
    return list;
  });
  const n = Math.min(max, Math.max(0, ...per.map((l) => l.length)));
  const out = [];
  for (let k = 0; k < n; k++) {
    const alt = new Map();
    per.forEach((l, oi) => { if (l.length) alt.set(oi, l[Math.min(k, l.length - 1)]); });
    let plan;
    try { plan = this.netPlan({ alt }); } catch { plan = null; }
    if (plan && plan.ok) out.push(plan);
  }
  return out;
};

// ------------------------------------------------------ splitting pieces

// Fold lines inside a piece, as a graph: face -> [{ q, fold }].
function foldGraph(plan, pc) {
  const mine = new Set(pc.faces);
  const g = new Map(pc.faces.map((p) => [p, []]));
  for (const f of plan.folds) {
    if (!mine.has(f.a.p) || !mine.has(f.b.p)) continue;
    g.get(f.a.p).push({ q: f.b.p, fold: f });
    g.get(f.b.p).push({ q: f.a.p, fold: f });
  }
  return g;
}

// Turn fold `f` into a join (both sides numbered alike) and split its piece
// where it falls apart.
function cutFold(plan, f, pc, pieces) {
  plan.folds.splice(plan.folds.indexOf(f), 1);
  const no = plan.joins.reduce((m, j) => Math.max(m, j.no), 0) + 1;
  plan.joins.push({ no, sides: [f.a, f.b], split: true });
  plan.splits = (plan.splits || 0) + 1;
  const g = foldGraph(plan, pc);
  const seen = new Set();
  const parts = [];
  for (const p0 of pc.faces) {
    if (seen.has(p0)) continue;
    const part = [p0];
    seen.add(p0);
    for (let i = 0; i < part.length; i++) for (const { q } of g.get(part[i])) if (!seen.has(q)) { seen.add(q); part.push(q); }
    parts.push(part);
  }
  if (parts.length < 2) return;
  const k = pieces.indexOf(pc);
  pieces.splice(k, 1, ...parts.map((faces) => ({ obj: pc.obj, faces, pts: pc.pts, arranged: false })));
}

// The fold on the path between faces a and b (a tree path through the fold
// graph) whose cut leaves the two sides closest in size.
function foldBetween(plan, pc, a, b) {
  const g = foldGraph(plan, pc);
  const prev = new Map([[a, null]]);
  const queue = [a];
  while (queue.length) { const p = queue.shift(); if (p === b) break; for (const { q, fold } of g.get(p)) if (!prev.has(q)) { prev.set(q, { p, fold }); queue.push(q); } }
  if (!prev.has(b)) return null;
  const path = [];
  for (let x = b; prev.get(x); x = prev.get(x).p) path.push(prev.get(x).fold);
  // (the side sizes, as if each fold on the path were cut alone)
  let best = null;
  for (const f of path) {
    if (f.pm && path.some((x) => !x.pm)) continue;   // (a merged piece stays whole)
    const side = new Set([f.a.p]);
    const st = [f.a.p];
    while (st.length) { const p = st.pop(); for (const { q, fold } of g.get(p)) if (fold !== f && !side.has(q)) { side.add(q); st.push(q); } }
    if (side.has(f.b.p)) continue;   // (a loop: this cut alone does not split)
    const bal = Math.abs(pc.faces.length - 2 * side.size);
    if (!best || bal < best.bal) best = { f, bal };
  }
  return best ? best.f : (path.find((x) => !x.pm) || path[0]);
}

// No piece may overlap itself: split along fold lines until none does.
function splitOverlaps(plan) {
  const tol = 0.02;
  for (let guard = 0; guard < 400; guard++) {
    let hit = null;
    for (const pc of plan.pieces) {
      if (pc.faces.length < 2) continue;
      const S = pc.faces.map((p) => ({ p, s: shapeOf(pc.pts.get(p)) }));
      for (let i = 0; i < S.length && !hit; i++) for (let j = i + 1; j < S.length && !hit; j++) if (shapesOverlap(S[i].s, S[j].s, tol)) hit = { pc, a: S[i].p, b: S[j].p };
      if (hit) break;
    }
    if (!hit) return;
    const f = foldBetween(plan, hit.pc, hit.a, hit.b);
    if (!f) return;
    plan.overlapSplits = (plan.overlapSplits || 0) + 1;
    // (which faces overlapped, and the fold cut to part them: the paintable
    // OBJ names them rather than cutting without asking)
    (plan.overlaps || (plan.overlaps = [])).push({ a: hit.a, b: hit.b, cut: f });
    cutFold(plan, f, hit.pc, plan.pieces);
  }
}

// ------------------------------------------------------------- glue tabs

// A tab on side s (face p, edge i) of a piece, at `scale` (paper mm per
// model mm): a trapezoid outward from the edge.
function tabPoly(pc, s, scale, depth, taper = 1) {
  const poly = pc.pts.get(s.p);
  const a0 = poly[s.i], b0 = poly[(s.i + 1) % poly.length];
  const a = [a0[0] * scale, a0[1] * scale], b = [b0[0] * scale, b0[1] * scale];
  const len = dist(a, b);
  const c = centroid(poly.map((q) => [q[0] * scale, q[1] * scale]));
  let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  if ((c[0] - mx) * nx + (c[1] - my) * ny > 0) { nx = -nx; ny = -ny; }
  const d = Math.min(depth, len * 0.3);
  const t = Math.min(d * taper, len * 0.42);
  const tx = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
  return [a, [a[0] + nx * d + tx * t, a[1] + ny * d + ty * t], [b[0] + nx * d - tx * t, b[1] + ny * d - ty * t], b];
}

// One tab per join of two sides, on the side where it overlaps nothing of
// its own piece (with steeper ends, or shallower, where room is tight; none
// at all rather than one over a face). Pieces in `avoid` (single faces that
// fit a page only without tabs) get a tab only when both sides of the join
// are theirs.
function makeTabs(plan, pieces, scale, avoid = null) {
  const pieceOf = new Map();
  for (const pc of pieces) for (const p of pc.faces) pieceOf.set(p, pc);
  const faceShapes = new Map();
  const shapes = (pc) => { if (!faceShapes.has(pc)) faceShapes.set(pc, pc.faces.map((p) => shapeOf(pc.pts.get(p).map((q) => [q[0] * scale, q[1] * scale])))); return faceShapes.get(pc); };
  const placed = new Map();   // piece -> [shape]
  const tabs = new Map();     // join -> { side, poly, pc, clash }
  let clashes = 0;
  for (const j of plan.joins) {
    if (j.sides.length !== 2) continue;
    let pick = null;
    const away = (s) => !!avoid && avoid.has(pieceOf.get(s.p));
    const sides = j.sides.filter((s) => !away(s));
    const order = sides.length ? [sides, j.sides.filter(away)] : [j.sides];
    const tries = [[TAB, 1], [TAB, 2], [TAB, 3.5], [TAB / 2, 1], [TAB / 2, 2], [TAB / 2, 3.5]];
    for (const group of order) {
      for (const [depth, taper] of tries) {
        for (const s of group) {
          const pc = pieceOf.get(s.p);
          const poly = tabPoly(pc, s, scale, depth, taper);
          const sh = shapeOf(poly);
          const clash = shapes(pc).some((f) => shapesOverlap(sh, f, 0.05)) || (placed.get(pc) || []).some((t) => shapesOverlap(sh, t, 0.05));
          if (!clash) { pick = { side: s, poly, pc, sh }; break; }
        }
        if (pick) break;
      }
      if (pick) break;
    }
    if (!pick) { clashes++; continue; }   // (no room: this join is taped, not tabbed)
    if (!placed.has(pick.pc)) placed.set(pick.pc, []);
    placed.get(pick.pc).push(pick.sh);
    tabs.set(j, pick);
  }
  return { tabs, clashes };
}

// Everything printed for a piece, at `scale`: its faces and its tabs.
function outlinePts(pc, scale, tabsOf) {
  const pts = [];
  for (const p of pc.faces) for (const q of pc.pts.get(p)) pts.push([q[0] * scale, q[1] * scale]);
  for (const t of tabsOf.get(pc) || []) for (const q of t.poly) pts.push(q);
  return pts;
}

const tabsByPiece = (tabs) => {
  const m = new Map();
  for (const t of tabs.values()) { if (!m.has(t.pc)) m.set(t.pc, []); m.get(t.pc).push(t); }
  return m;
};

// A copy of the plan whose pieces and joins can be split for one layout.
function workCopy(plan) {
  return { ...plan, pieces: plan.pieces.slice(), folds: plan.folds.slice(), joins: plan.joins.map((j) => ({ ...j })) };
}

// ------------------------------------------------------------- the SVG

// The net at the model's own size: pieces of a flat layout where they lie
// (unless they or their tabs would overlap), otherwise packed in rows.
// The turn for a pattern to edit: its faces' edges square to the page where
// that takes little more room than the smallest box (else the smallest).
function squareTurn(pcs, P) {
  const cand = orientations(P);
  const best = cand[0].w * cand[0].h;
  const segs = [];
  for (const pc of pcs) for (const p of pc.faces) { const q = pc.pts.get(p); if (q) for (let i = 0; i < q.length; i++) segs.push([q[i], q[(i + 1) % q.length]]); }
  const angs = new Set(cand.map((c) => c.t));
  for (const [a, b] of segs) { let t = -Math.atan2(b[1] - a[1], b[0] - a[0]); t = ((t % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2); angs.add(Math.round(t * 1e6) / 1e6); }
  let pick = null;
  for (const t of angs) {
    const c = Math.cos(t), s = Math.sin(t);
    let al = 0, tot = 0;
    for (const [a, b] of segs) {
      const len = dist(a, b); tot += len;
      const ra = rot(a, c, s), rb = rot(b, c, s);
      if (Math.min(Math.abs(rb[0] - ra[0]), Math.abs(rb[1] - ra[1])) < len * 0.01) al += len;
    }
    const bx = boxOf(P.map((p) => rot(p, c, s)));
    const area = (bx[2] - bx[0]) * (bx[3] - bx[1]);
    if (area > best * 1.5) continue;
    const score = al / (tot || 1);
    if (!pick || score > pick.score + 1e-6 || (Math.abs(score - pick.score) <= 1e-6 && area < pick.area)) pick = { t, score, area };
  }
  return pick ? pick.t : cand[0].t;
}

export function netLayoutSVG(plan0, { tabs: withTabs = true } = {}) {
  const plan = workCopy(plan0);
  const T = withTabs ? makeTabs(plan, plan.pieces, 1) : { tabs: new Map(), clashes: 0 };
  const byPc = tabsByPiece(T.tabs);
  const pts = (pc) => outlinePts(pc, 1, byPc);
  // Keep the flat arrangement when nothing overlaps.
  let keep = plan.pieces.every((pc) => pc.arranged);
  if (keep) {
    const S = plan.pieces.map((pc) => ({ pc, all: [...pc.faces.map((p) => shapeOf(pc.pts.get(p))), ...(byPc.get(pc) || []).map((t) => t.sh)] }));
    for (let a = 0; a < S.length && keep; a++) for (let b = a + 1; b < S.length && keep; b++) for (const x of S[a].all) { if (S[b].all.some((y) => shapesOverlap(x, y, 0.05))) { keep = false; break; } }
  }
  const place = new Map();   // piece -> { t, dx, dy }
  if (keep) {
    // (turned as a whole to its smallest box, so the pattern sits square)
    const all = plan.pieces.flatMap((pc) => pts(pc));
    const t = all.length >= 3 ? squareTurn(plan.pieces, all) : 0;
    for (const pc of plan.pieces) place.set(pc, { t, dx: 0, dy: 0 });
  } else {
    const items = plan.pieces.map((pc) => { const P = pts(pc); const t = squareTurn([pc], P); const c = Math.cos(t), s = Math.sin(t); const b = boxOf(P.map((p) => rot(p, c, s))); return { pc, t, b, w: b[2] - b[0], h: b[3] - b[1] }; });
    const area = items.reduce((s, it) => s + (it.w + 10) * (it.h + 10), 0);
    const width = Math.max(...items.map((it) => it.w), Math.sqrt(area) * 1.3);
    items.sort((a, b) => b.h - a.h);
    let x = 0, y = 0, rowH = 0;
    for (const it of items) {
      if (x > 0 && x + it.w > width) { x = 0; y += rowH + 10; rowH = 0; }
      // (rows run downwards: y is measured down from the top)
      place.set(it.pc, { t: it.t, dx: x - it.b[0], dy: -y - it.b[3] });
      x += it.w + 10;
      rowH = Math.max(rowH, it.h);
    }
  }
  return { plan, tabs: T.tabs, clashes: T.clashes, place, scale: 1, kept: keep };
}

// ------------------------------------------------------------ A4 pages

// Does this outline fit some sheet (portrait or landscape, turned as needed)?
const fitsSheet = (P, inset = 0) => BOXES.some((B) => fitTurn(P, B.cw - inset, B.ch - inset));

// The largest scale (paper mm per model mm) at which every face fits a
// sheet on its own: beyond it a face would have to be cut.
export function maxScale(plan) {
  let k = Infinity;
  for (const pc of plan.pieces) for (const p of pc.faces) {
    let best = 0;
    for (const o of orientations(pc.pts.get(p))) for (const B of BOXES) best = Math.max(best, Math.min(B.cw / o.w, B.ch / o.h), Math.min(B.cw / o.h, B.ch / o.w));
    k = Math.min(k, best);
  }
  return k;
}

// Pack pieces (largest first, or in another order) onto sheets: each goes
// on the sheet and into the free rectangle that fit it most snugly, turned
// where that helps; a new sheet is portrait or landscape as `prefer` says
// (the other when the piece only fits that way). Returns the sheets.
function packSheets(items, order, prefer) {
  const list = items.slice().sort(order);
  const pages = [];
  for (const it of list) {
    let best = null;
    const tryPage = (pg, pi) => {
      for (const fr of pg.free) for (const o of it.os) for (const r of [0, 1]) {
        const w = (r ? o.h : o.w) + GAP, h = (r ? o.w : o.h) + GAP;
        if (w > fr.w + 1e-6 || h > fr.h + 1e-6) continue;
        const score = Math.min(fr.w - w, fr.h - h) + pi * 1e4;
        if (!best || score < best.score) best = { pg, fr, t: o.t + (r ? Math.PI / 2 : 0), w, h, score };
      }
    };
    pages.forEach(tryPage);
    if (!best) {
      for (const o of prefer === 'l' ? ['l', 'p'] : ['p', 'l']) {
        const B = pageBox(o);
        const pg = { B, free: [{ x: 0, y: 0, w: B.cw + GAP, h: B.ch + GAP }], items: [] };
        pages.push(pg);
        tryPage(pg, pages.length - 1);
        if (best) break;
        pages.pop();
      }
    }
    if (!best) return null;
    const { pg, fr } = best;
    const R = { x: fr.x, y: fr.y, w: best.w, h: best.h };
    const c = Math.cos(best.t), s = Math.sin(best.t);
    const b = boxOf(it.P.map((p) => rot(p, c, s)));
    // (y runs down from the top of the printable area)
    pg.items.push({ pc: it.pc, t: best.t, dx: A4.margin + R.x - b[0], dy: pg.B.h - A4.margin - A4.header - R.y - b[3] });
    // split the free rectangles around the one used, and drop those inside others
    const next = [];
    for (const F of pg.free) {
      if (R.x >= F.x + F.w || R.x + R.w <= F.x || R.y >= F.y + F.h || R.y + R.h <= F.y) { next.push(F); continue; }
      if (R.x > F.x) next.push({ x: F.x, y: F.y, w: R.x - F.x, h: F.h });
      if (R.x + R.w < F.x + F.w) next.push({ x: R.x + R.w, y: F.y, w: F.x + F.w - R.x - R.w, h: F.h });
      if (R.y > F.y) next.push({ x: F.x, y: F.y, w: F.w, h: R.y - F.y });
      if (R.y + R.h < F.y + F.h) next.push({ x: F.x, y: R.y + R.h, w: F.w, h: F.y + F.h - R.y - R.h });
    }
    pg.free = next.filter((A, i) => A.w > 1e-6 && A.h > 1e-6 && !next.some((B, j) => j !== i && B.x <= A.x + 1e-9 && B.y <= A.y + 1e-9 && B.x + B.w >= A.x + A.w - 1e-9 && B.y + B.h >= A.y + A.h - 1e-9 && (j < i || !(A.x === B.x && A.y === B.y && A.w === B.w && A.h === B.h))));
  }
  return pages;
}

const ORDERS = [
  (a, b) => b.area - a.area,
  (a, b) => Math.max(b.os[0].w, b.os[0].h) - Math.max(a.os[0].w, a.os[0].h),
  (a, b) => Math.min(b.os[0].w, b.os[0].h) - Math.min(a.os[0].w, a.os[0].h),
  (a, b) => (b.os[0].w + b.os[0].h) - (a.os[0].w + a.os[0].h),
];

// Lay the net out on A4 sheets with its shortest edge `shortest` mm long,
// at one scale on every sheet, on as few sheets as it can: pieces are turned
// and packed first (portrait or landscape sheets), and a piece is split along
// a fold only when it fits no sheet whole; both sides of such a split carry
// the same S number, with the sheet the other side is on.
// Returns { pages, orient, scale, shortest, plan, tabs, clashes, splits, tooBig }
// (tooBig: a face larger than a sheet's printable area, with its size).
export function netLayoutA4(plan0, shortest = DEFAULT_SHORTEST) {
  const scale = shortest / plan0.shortest;
  // A face that does not fit on its own.
  let tooBig = null;
  for (const pc of plan0.pieces) for (const p of pc.faces) {
    const P = pc.pts.get(p).map((q) => [q[0] * scale, q[1] * scale]);
    if (!fitsSheet(P)) {
      const o = orientations(P)[0];
      const size = [Math.min(o.w, o.h), Math.max(o.w, o.h)];
      if (!tooBig || size[0] * size[1] > tooBig.w * tooBig.h) tooBig = { panel: p, w: size[0], h: size[1] };
    }
  }
  if (tooBig) return { scale, shortest, tooBig, pages: [], orient: [] };
  const plan = workCopy(plan0);
  plan.splits = 0;
  // Split any piece (with its tabs) that fits no sheet, along its folds: the
  // largest part that fits is cut off first.
  let T;
  const avoid = new Set();
  for (let guard = 0; guard < 600; guard++) {
    T = makeTabs(plan, plan.pieces, scale, avoid);
    const byPc = tabsByPiece(T.tabs);
    const big = plan.pieces.find((pc) => !fitsSheet(outlinePts(pc, scale, byPc)));
    if (!big) break;
    // A single face that fits without its tabs: its joins take their tabs
    // on the other side (those pieces are split instead if they then do not
    // fit). Larger pieces are split along their folds.
    if (big.faces.length < 2) { if (avoid.has(big)) break; avoid.add(big); continue; }
    const g = foldGraph(plan, big);
    const sz = (faces) => faces.reduce((s, p) => s + Math.abs(signedArea(big.pts.get(p))), 0);
    // (faces joined in a loop, as flat faces side by side on one side of a
    // joined form are, part only when every fold of the loop across the cut
    // is cut too: a spanning tree gives the ways it can part, and the folds
    // across each)
    const tree = new Map(big.faces.map((p) => [p, []]));
    {
      const seen = new Set([big.faces[0]]), q = [big.faces[0]];
      while (q.length) { const p = q.shift(); for (const { q: x, fold } of g.get(p)) if (!seen.has(x)) { seen.add(x); q.push(x); tree.get(p).push({ q: x, fold }); tree.get(x).push({ q: p, fold }); } }
    }
    const mine = plan.folds.filter((f) => g.has(f.a.p) && g.has(f.b.p));
    let best = null;
    for (const [p0, list] of tree) for (const { fold: f } of list) {
      if (p0 !== f.a.p) continue;   // (each tree fold once)
      const side = new Set([f.a.p]);
      const st = [f.a.p];
      while (st.length) { const p = st.pop(); for (const { q, fold } of tree.get(p)) if (fold !== f && !side.has(q)) { side.add(q); st.push(q); } }
      if (side.has(f.b.p)) continue;
      const cuts = mine.filter((h) => side.has(h.a.p) !== side.has(h.b.p));
      if (cuts.some((h) => h.pm)) continue;   // (merged panels stay one piece: never split to fit a page)
      const A = [...side], B = big.faces.filter((p) => !side.has(p));
      for (const part of [A, B]) {
        const P = [];
        for (const p of part) for (const q of big.pts.get(p)) P.push([q[0] * scale, q[1] * scale]);
        const fits = fitsSheet(P, 2 * TAB);
        const area = sz(part);
        const bal = Math.abs(sz(A) - sz(B));
        // (a part that fits, the largest, with the fewest extra cuts; else the most even halves)
        const score = fits ? 1e12 + area * (1 - 0.2 * (cuts.length - 1)) : -bal * (1 + 0.2 * (cuts.length - 1));
        if (!best || score > best.score) best = { cuts, score };
      }
    }
    if (!best) break;
    for (const f of best.cuts) {
      cutFold(plan, f, big, plan.pieces);
      plan.joins[plan.joins.length - 1].page = true;
    }
  }
  T = makeTabs(plan, plan.pieces, scale, avoid);
  const byPc = tabsByPiece(T.tabs);
  // Pack several ways and keep the fewest sheets (portrait first on a tie).
  const items = plan.pieces.map((pc) => {
    const P = outlinePts(pc, scale, byPc);
    const os = orientations(P).slice(0, 6);
    return { pc, P, os, area: os[0].w * os[0].h };
  });
  const sheetArea = Math.max(...BOXES.map((B) => B.cw * B.ch));
  const least = Math.max(1, Math.ceil(items.reduce((s, it) => s + it.area, 0) / sheetArea - 1e-9));
  let pages = null;
  for (const prefer of ['p', 'l']) {
    for (const order of ORDERS) {
      const r = packSheets(items, order, prefer);
      if (!r) continue;
      const land = r.filter((pg) => pg.B.o === 'l').length;
      if (!pages || r.length < pages.length || (r.length === pages.length && land < pages.land)) { pages = r; pages.land = land; }
      if (pages.length <= least && !pages.land) break;
    }
    if (pages && pages.length <= least) break;
  }
  if (!pages) {
    const it = items.find((x) => !fitsSheet(x.P)) || items[0];
    const pm = plan.folds.some((f) => f.pm && it.pc.faces.includes(f.a.p));
    return { scale, shortest, tooBig: { piece: it.pc, w: it.os[0].w, h: it.os[0].h, ...(pm ? { merged: it.pc.faces.map((p) => p.no) } : {}) }, pages: [], orient: [] };
  }
  // Which sheet each face is on, and the split joins numbered S1, S2, …
  const pageOf = new Map();
  pages.forEach((pg, k) => { for (const it of pg.items) for (const p of it.pc.faces) pageOf.set(p, k); });
  let sn = 0;
  for (const j of plan.joins) if (j.page) j.sno = ++sn;
  return { scale, shortest, plan, tabs: T.tabs, clashes: T.clashes, pages: pages.map((pg) => pg.items), orient: pages.map((pg) => pg.B.o), pageOf, splits: sn, tooBig: null };
}

// The sheets at a size, without the drawing: { shortest, pages, tooBig }.
export function pagesAt(plan, shortest) {
  const L = netLayoutA4(plan, shortest);
  return { shortest, pages: L.tooBig ? null : L.pages.length, L };
}

// The largest whole millimetre, at most `from`, whose layout takes at most
// `budget` sheets (or null when even `min` mm takes more). `at(s)` gives the
// layout at s (cached by the caller).
export function fitBudget(at, budget, from, min = 5) {
  const ok = (s) => { const L = at(s); return !L.tooBig && L.pages.length <= budget; };
  let hi = Math.floor(from);
  if (hi < min) return null;
  if (ok(hi)) return hi;
  if (!ok(min)) return null;
  let lo = min;
  while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (ok(m)) lo = m; else hi = m; }
  return lo;
}

// Page counts for smaller sizes (when a face is too large): the shortest
// edge in mm and the sheets.
export function smallerSizes(plan, from = DEFAULT_SHORTEST) {
  const out = [];
  for (let s = Math.floor(from / 5) * 5 - (from % 5 === 0 ? 5 : 0); s >= 10; s -= 5) {
    const r = netLayoutA4(plan, s);
    out.push({ shortest: s, pages: r.tooBig ? null : r.pages.length });
    if (r.pages.length && r.pages.length <= 1) break;
  }
  return out;
}

// ------------------------------------------------- drawing (shared parts)

// What to draw for a layout: per piece, its faces, lines and labels in
// output coordinates (mm, x right, y up), via place(pc) = { t, dx, dy }.
function drawList(L, place, { ids = false, numbers = true, fs = 3.2, page = null } = {}) {
  const { plan, tabs, scale } = L;
  const out = { faces: [], cut: [], mountain: [], valley: [], fold: [], flat: [], tab: [], tabFold: [], texts: [], folds: [], tabsOf: [], splitKeys: 0 };
  const X = new Map();   // piece -> point transform
  const tf = (pc) => {
    if (!X.has(pc)) { const pl = place(pc); const c = Math.cos(pl.t), s = Math.sin(pl.t); X.set(pc, (q) => { const r = rot([q[0] * scale, q[1] * scale], c, s); return [r[0] + pl.dx, r[1] + pl.dy]; }); }
    return X.get(pc);
  };
  const pieceOf = new Map();
  const shown = new Set();
  for (const pc of plan.pieces) if (place(pc)) { shown.add(pc); for (const p of pc.faces) pieceOf.set(p, pc); }
  const poly = (p) => { const pc = pieceOf.get(p); return pc.pts.get(p).map(tf(pc)); };
  const side = (s) => { const P = poly(s.p); return [P[s.i], P[(s.i + 1) % P.length]]; };
  for (const pc of shown) for (const p of pc.faces) out.faces.push({ p, P: poly(p) });
  for (const f of plan.folds) if (pieceOf.has(f.a.p)) {
    const sg = side(f.a);
    if (f.pm) {
      const [a, b] = sg, len = dist(a, b), t = Math.min(3, len * 0.12) / (len || 1);
      const d = [(b[0] - a[0]) * t, (b[1] - a[1]) * t];
      out[f.kind].push([a, [a[0] + d[0], a[1] + d[1]]], [[b[0] - d[0], b[1] - d[1]], b]);
    } else out[f.kind].push(sg);
    out.folds.push({ kind: f.kind, seg: sg, a: f.a.p.no, b: f.b.p.no, ...(f.pm ? { pm: true } : {}) });
  }
  for (const s of plan.free) if (pieceOf.has(s.p)) out.cut.push(side(s));
  // the numbers sit inside the face, along the edge, upright as far as possible
  const label = (s, text, kind = 'join') => {
    const [a, b] = side(s);
    const P = poly(s.p);
    const c = centroid(P);
    const len = dist(a, b);
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let ux = c[0] - m[0], uy = c[1] - m[1];
    const ul = Math.hypot(ux, uy) || 1;
    ux /= ul; uy /= ul;
    const off = Math.min(fs * 0.95, ul * 0.45, len * 0.25);
    let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (ang > Math.PI / 2) ang -= Math.PI;
    if (ang <= -Math.PI / 2) ang += Math.PI;
    out.texts.push({ x: m[0] + ux * off, y: m[1] + uy * off, ang, text, kind, size: Math.min(fs, len * (kind === 'split' ? 0.3 : 0.45)) });
  };
  for (const j of plan.joins) {
    const t = tabs.get(j);
    for (const s of j.sides) {
      if (!pieceOf.has(s.p)) continue;
      if (t && t.side === s) {
        const pc = pieceOf.get(s.p);
        const T = t.poly.map((q) => { const pl = place(pc); const c = Math.cos(pl.t), sn = Math.sin(pl.t); const r = rot(q, c, sn); return [r[0] + pl.dx, r[1] + pl.dy]; });
        out.tab.push(T);
        out.tabsOf.push({ no: j.no, poly: T });
        out.tabFold.push([T[0], T[3]]);
        for (let i = 0; i < 3; i++) out.cut.push([T[i], T[i + 1]]);
      } else out.cut.push(side(s));
      if (!numbers) continue;
      if (j.page && j.sno) {
        // (a split to fit the sheets: S and its number, and the sheet of the other side)
        const o = j.sides.find((x) => x !== s);
        const op = o && L.pageOf ? L.pageOf.get(o.p) : null;
        label(s, op != null && op !== page ? `S${j.sno} \u00b7 p${op + 1}` : `S${j.sno}`, 'split');
        if (!out.splitKeys) out.splitFirst = { sno: j.sno, op: op != null && op !== page ? op : null };
        out.splitKeys++;
      } else label(s, String(j.no));
    }
  }
  if (ids) for (const { p, P } of out.faces) { const c = centroid(P); out.texts.push({ x: c[0], y: c[1], ang: 0, text: `P${p.no}`, kind: 'id', size: fs * 0.85 }); }
  return out;
}

// --------------------------------------------------------------- SVG out

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const f2 = (v) => (Math.round(v * 100) / 100).toString();

// Segments that meet end to end, joined into runs (one path each).
function chains(segs, tol = 1e-4) {
  const key = (p) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
  const at = new Map();
  segs.forEach((sg, i) => { for (const e of [0, 1]) { const k = key(sg[e]); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
  const used = new Set();
  const out = [];
  const step = (end, run) => {
    for (;;) {
      const k = key(end);
      const i = (at.get(k) || []).find((x) => !used.has(x));
      if (i == null) return;
      used.add(i);
      const sg = segs[i];
      const nx = key(sg[0]) === k ? sg[1] : sg[0];
      run.push(nx);
      end = nx;
    }
  };
  segs.forEach((sg, i) => {
    if (used.has(i)) return;
    used.add(i);
    const run = [sg[0], sg[1]];
    step(sg[1], run);
    const back = [sg[0]];
    step(sg[0], back);
    out.push([...back.slice(1).reverse(), ...run]);
  });
  return out;
}

// The SVG at the model's size (1 unit = 1 mm: the size Preview shows the net
// at), for editing: one layer each for the panels (a closed path per panel,
// named P1, P2, …), the artwork, the glue tabs, the fold lines (a path per
// fold, by kind), the cut outline (a path per run) and the labels.
// opts: { numbers, ids, tabs, title, art(p) }.
// The flat pattern as an SVG to edit: 1:1 in millimetres (one unit is one
// millimetre of the model as it stands), each panel a closed path, each fold
// a path, the cut outline, the artwork and the join numbers, in layers. No
// glue tabs unless opts.tabs. The legend and instructions are a group of
// their own, clear of the pattern below it.
// opts: legend (the key, notes and check line below the pattern; on unless
// false), credit (the app's logo and name below the pattern instead), margin
// (mm around it), title, art, numbers, ids, tabs.
// The app's mark and name, h mm tall at (x, y): for the SVG canvas (once).
export const CREDIT_TEXT = 'Made with Paper Fold Studio';
function creditMark(x, y, h, id = 'credit') {
  const s = h / 24;
  return `<g id="${id}" inkscape:groupmode="layer" inkscape:label="Credit (not for cutting)"><g transform="translate(${f2(x)} ${f2(y)}) scale(${f2(s)})"><path d="M2.6 17.8 12 3v14.8Z" fill="#fbf6ea" stroke="#23253a" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 3 21.4 14.9 12 21Z" fill="#e8c88a" stroke="#23253a" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 4.6v15" fill="none" stroke="#d8452f" stroke-width="1.7" stroke-dasharray="2.6 1.9"/></g><text class="key-text" x="${f2(x + h + 2.5)}" y="${f2(y + h / 2)}" font-size="3.6" style="dominant-baseline:central">Made with <tspan class="key-title">Paper Fold Studio</tspan></text></g>`;
}
const SVG_STYLE = '.panel{fill:#fff;stroke:none}.cut{stroke:#000;stroke-width:0.3;fill:none}.mountain{stroke:#d4462a;stroke-width:0.3;stroke-dasharray:4 1.2 0.8 1.2}.valley{stroke:#1e6ad4;stroke-width:0.3;stroke-dasharray:2.4 1.6}.fold{stroke:#555;stroke-width:0.3;stroke-dasharray:2.4 1.6}.flat{stroke:#9a9a9a;stroke-width:0.2;stroke-dasharray:0.6 1.2}.tabfold{stroke:#d4462a;stroke-width:0.25;stroke-dasharray:4 1.2 0.8 1.2}.tab{fill:#e4e4e4;stroke:none}path{fill:none;stroke-linecap:round;stroke-linejoin:round}path.panel,path.tab{stroke:none}path.panel{fill:#fff}path.tab{fill:#e4e4e4}text{font-family:Helvetica,Arial,sans-serif;text-anchor:middle;dominant-baseline:central}.join{fill:#b3261e;font-weight:700}.split{fill:#1e6ad4;font-weight:700}.id{fill:#555}.key-text{fill:#333;text-anchor:start}.key-title{fill:#181c38;font-weight:700;text-anchor:start}.check-line{stroke:#000;stroke-width:0.3;fill:none}';

// Several layouts in one SVG, 1:1 in millimetres: each layout its own named
// group (Layout 5, ...), in a numbered box, the boxes spaced apart in rows.
// The boxes and their numbers, and the credit, are groups of their own,
// apart from every cut and fold path: hide or delete them before cutting.
// items: [{ plan, no, of, label? }] (no: the layout's number).
export function netSVGSheet(items, opts = {}) {
  const pad = 6, band = 9, gap = 14, margin = 10, creditH = 9;
  const docs = items.map((it) => {
    const r = netSVGDoc(it.plan, { numbers: true, ids: false, tabs: false, legend: false, credit: false, margin: 0, title: '', art: opts.art, prefix: `L${it.no}-` });
    const head = `Layout ${it.no}${it.of ? ` of ${it.of}` : ''}`;
    const mm = (v) => String(Math.round(v * 10) / 10);
    const info = `${mm(r.patternW)} × ${mm(r.patternH)} mm · ${r.pieces} piece${r.pieces === 1 ? '' : 's'}${it.label ? ` · ${it.label}` : ''}`;
    // (the box is at least as wide as its line of text)
    const headW = head.length * 4 * 0.6, infoW = info.length * 3 * 0.55;
    return { it, r, head, info, headW, w: Math.max(r.width + 2 * pad, 3 + headW + 3 + infoW + 3), h: r.height + 2 * pad + band };
  });
  // rows about as wide as the whole is tall, never narrower than the widest box
  const area = docs.reduce((a, d) => a + (d.w + gap) * (d.h + gap), 0);
  const rowMax = Math.max(...docs.map((d) => d.w), Math.sqrt(area) * 1.3);
  let x = 0, y = 0, rowH = 0, wide = 0;
  for (const d of docs) {
    if (x > 0 && x + d.w > rowMax) { x = 0; y += rowH + gap; rowH = 0; }
    d.x = margin + x; d.y = margin + y;
    x += d.w + gap; rowH = Math.max(rowH, d.h); wide = Math.max(wide, x - gap);
  }
  const Wd = Math.max(wide, 70) + 2 * margin;
  const top = margin + y + rowH;
  const Ht = top + gap + creditH + margin;
  const n = docs.length;
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${f2(Wd)}mm" height="${f2(Ht)}mm" viewBox="0 0 ${f2(Wd)} ${f2(Ht)}">`);
  out.push(`<title>${esc(opts.title || 'Net')}: ${n} layout${n === 1 ? '' : 's'}</title>`);
  out.push(`<desc>1:1 in millimetres: one unit is one millimetre of the model. ${n} layouts of the same net, each its own group (${docs.map((d) => `Layout ${d.it.no}`).join(', ')}), seen from the printed side (the outside of the form), with its own Panels, Artwork, Folds, Cut and Labels layers. The numbered boxes (Frames) and the Credit are layers of their own, apart from the patterns: hide or delete them before cutting.</desc>`);
  out.push(`<style>${SVG_STYLE}.frame{fill:none;stroke:#8a90a8;stroke-width:0.35}.frame-no{fill:#181c38;font-weight:700;text-anchor:start}.frame-info{fill:#555;text-anchor:start}</style>`);
  out.push(`<g id="layouts" inkscape:groupmode="layer" inkscape:label="Layouts">`);
  for (const d of docs) out.push(`<g id="layout-${d.it.no}" inkscape:groupmode="layer" inkscape:label="Layout ${d.it.no}" transform="translate(${f2(d.x + (d.w - d.r.width) / 2)} ${f2(d.y + band + pad)})">\n${d.r.body}\n</g>`);
  out.push('</g>');
  const fr = docs.map((d) => `<g id="frame-${d.it.no}"><rect class="frame" x="${f2(d.x)}" y="${f2(d.y)}" width="${f2(d.w)}" height="${f2(d.h)}" rx="2"/><text class="frame-no" x="${f2(d.x + 3)}" y="${f2(d.y + band / 2 + 0.5)}" font-size="4">${esc(d.head)}</text><text class="frame-info" x="${f2(d.x + 3 + d.headW + 3)}" y="${f2(d.y + band / 2 + 0.5)}" font-size="3">${esc(d.info)}</text></g>`);
  out.push(`<g id="frames" inkscape:groupmode="layer" inkscape:label="Frames and numbers (not for cutting)">${fr.join('')}</g>`);
  out.push(creditMark(margin, top + gap, creditH));
  out.push('</svg>');
  return { svg: out.join('\n'), width: Wd, height: Ht, layouts: docs.map((d) => ({ no: d.it.no, x: d.x, y: d.y, w: d.w, h: d.h, patternW: d.r.patternW, patternH: d.r.patternH, pieces: d.r.pieces, panels: d.r.panels, cutRuns: d.r.cutRuns, counts: d.r.counts })) };
}

// opts.prefix starts every id (for several layouts in one file); the result's
// body is the pattern's layers alone, at (0, 0) to (width, height).
export function netSVGDoc(plan, opts = {}) {
  const pre = opts.prefix || '';
  const L = netLayoutSVG(plan, { tabs: opts.tabs === true });
  const withLegend = opts.legend !== false;
  const withCredit = !withLegend && !!opts.credit;
  const fs = Math.max(2.5, Math.min(6, plan.shortest * 0.09));
  const D = drawList(L, (pc) => L.place.get(pc), { ids: !!opts.ids, numbers: opts.numbers !== false, fs });
  // bounds
  const all = [];
  for (const f of D.faces) all.push(...f.P);
  for (const t of D.tab) all.push(...t);
  const b = boxOf(all);
  const pw = b[2] - b[0], ph = b[3] - b[1];
  // The legend: its lines laid out first, to know its size.
  const margin = opts.margin !== undefined ? opts.margin : 10, gap = withLegend ? 16 : 8;
  const lgW = withLegend ? Math.max(pw, 150) : withCredit ? Math.max(pw, 62) : pw;
  const lfs = 3.2, cw = lfs * 0.53;               // (Helvetica, about half an em a letter)
  const wrap = (text, width, fs) => {
    const n = Math.max(12, Math.floor(width / (fs * 0.53)));
    const lines = [];
    let line = '';
    for (const w of String(text).split(/\s+/)) {
      if (line && (line + ' ' + w).length > n) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
    }
    if (line) lines.push(line);
    return lines;
  };
  const kinds = [['cut', 'cut'], ['mountain', 'mountain fold'], ['valley', 'valley fold']];
  if (D.fold.length) kinds.push(['fold', 'fold']);
  if (D.flat.length) kinds.push(['flat', 'flat join']);
  if (D.tab.length) kinds.push(['tab', 'glue tab']);
  const notes = wrap(`Cut on the solid line and fold on the dashed lines, seen from this side: it is the outside of the form. Equal numbers join. No glue flaps: tape the joins, or add flaps here.`, lgW, lfs);
  const sizeLine = `Pattern ${f2(pw)} × ${f2(ph)} mm, 1:1 in millimetres: the model's own size. Shortest edge ${f2(plan.shortest)} mm.`;
  const sizeLines = wrap(sizeLine, lgW, lfs);
  const titleFs = 4.2;
  const lh = lfs * 1.55;
  const creditH = 9;
  const legendH = withLegend ? titleFs * 1.6 + lh /* key */ + lh * 0.5 + notes.length * lh + sizeLines.length * lh + lh * 0.6 + 6 /* check line */ : withCredit ? creditH : 0;
  const Wd = Math.max(pw, lgW) + 2 * margin, Ht = ph + 2 * margin + (legendH ? gap + legendH : 0);
  const ox = margin + (Math.max(pw, lgW) - pw) / 2;
  const X = (p) => f2(p[0] - b[0] + ox), Y = (p) => f2(b[3] - p[1] + margin);
  const out = [];
  const layer = (id, label, body) => out.push(`<g id="${pre}${id}" inkscape:groupmode="layer" inkscape:label="${label}">${body}</g>`);
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${f2(Wd)}mm" height="${f2(Ht)}mm" viewBox="0 0 ${f2(Wd)} ${f2(Ht)}">`);
  out.push(`<title>${esc(opts.title || 'Net')}</title>`);
  out.push(`<desc>1:1 in millimetres: one unit is one millimetre of the model (the pattern is ${f2(pw)} × ${f2(ph)} mm). Seen from the printed side (the outside of the form). Shortest edge ${f2(plan.shortest)} mm. ${plan.panels} faces in ${L.plan.pieces.length} piece${L.plan.pieces.length === 1 ? '' : 's'}; ${L.plan.joins.length} joins (equal numbers join). Layers: Panels (one closed path per panel, P1, P2, ...), Artwork,${D.tab.length ? ' Glue tabs,' : ''} Folds (one path per fold${D.folds.some((f) => f.pm) ? '; inside a merged piece only its ends' : ''}),${D.folds.some((f) => f.pm) ? ' Merged folds (hidden: the whole folds inside merged pieces),' : ''} Cut (the outline), Labels (join numbers)${withLegend ? ", and Legend (below the pattern, apart from it)" : withCredit ? ", and Credit (below the pattern)" : ""}.</desc>`);
  out.push(`<style>${SVG_STYLE}</style>`);
  const bodyAt = out.length;
  const poly = (P) => `M${P.map((q) => `${X(q)} ${Y(q)}`).join('L')}Z`;
  layer('panels', 'Panels', D.faces.map(({ p, P }) => `<path id="${pre}P${p.no}" class="panel" d="${poly(P)}"/>`).join(''));
  if (opts.art) {
    const artOut = [];
    let n = 0;
    for (const { p, P } of D.faces) {
      const a = opts.art(p);
      if (!a || (!a.fill && !(a.tex && a.tex.src) && !(a.strokes && a.strokes.length) && !(a.regions && a.regions.length))) continue;
      const q = P.map((v) => [+X(v), +Y(v)]);
      artOut.push(artSVG(p, a, q, `${opts.idPrefix || pre}art${n++}`));
    }
    if (artOut.length) layer('artwork', 'Artwork', artOut.join(''));
  }
  if (D.tab.length) layer('tabs', 'Glue tabs', D.tabsOf.map((t, i) => `<path id="${pre}tab-${t.no}${D.tabsOf.findIndex((u) => u.no === t.no) === i ? '' : `-${i}`}" class="tab" d="${poly(t.poly)}"/>`).join(''));
  const seg = ([a, c]) => `M${X(a)} ${Y(a)}L${X(c)} ${Y(c)}`;
  const folds = [], merged = [];
  const ord = { flat: 0, fold: 1, valley: 2, mountain: 3 };
  D.folds.slice().sort((x, y) => ord[x.kind] - ord[y.kind]).forEach((f) => {
    if (!f.pm) { folds.push(`<path id="${pre}fold-P${f.a}-P${f.b}" class="${f.kind}" d="${seg(f.seg)}"/>`); return; }
    // a fold inside a merged piece: short marks at its ends over the artwork,
    // the whole line in a hidden layer (show it to score the fold)
    const [a, b] = f.seg, len = dist(a, b), t = Math.min(3, len * 0.12) / (len || 1);
    const d = [(b[0] - a[0]) * t, (b[1] - a[1]) * t];
    folds.push(`<path id="${pre}fold-P${f.a}-P${f.b}-ends" class="${f.kind}" d="${seg([a, [a[0] + d[0], a[1] + d[1]]])}${seg([[b[0] - d[0], b[1] - d[1]], b])}"/>`);
    merged.push(`<path id="${pre}merged-P${f.a}-P${f.b}" class="${f.kind}" d="${seg(f.seg)}"/>`);
  });
  D.tabFold.forEach((sg, i) => folds.push(`<path id="${pre}tabfold-${i + 1}" class="tabfold" d="${seg(sg)}"/>`));
  if (folds.length) layer('folds', 'Folds', folds.join(''));
  if (merged.length) out.push(`<g id="${pre}merged-folds" inkscape:groupmode="layer" inkscape:label="Merged folds (hidden)" style="display:none">${merged.join('')}</g>`);
  const runs = chains(D.cut);
  if (runs.length) layer('cut', 'Cut', runs.map((r, i) => {
    const closed = r.length > 3 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 1e-3;
    const pts = closed ? r.slice(0, -1) : r;
    return `<path id="${pre}cut-${i + 1}" class="cut" d="M${pts.map((q) => `${X(q)} ${Y(q)}`).join('L')}${closed ? 'Z' : ''}"/>`;
  }).join(''));
  if (D.texts.length) {
    const tx = [];
    for (const t of D.texts) {
      const x = X([t.x, t.y]), y = Y([t.x, t.y]);
      tx.push(`<text class="${t.kind}" x="${x}" y="${y}" font-size="${f2(t.size)}" transform="rotate(${f2(-t.ang * 180 / Math.PI)} ${x} ${y})">${esc(t.text)}</text>`);
    }
    layer('labels', 'Labels', tx.join(''));
  }
  const body = out.slice(bodyAt).join('\n');
  // The credit: the app's logo and name below the pattern (its own layer).
  if (withCredit) out.push(creditMark(margin + (Math.max(pw, lgW) - lgW) / 2, margin + ph + gap, creditH, `${pre}credit`));
  if (!withLegend) {
    out.push('</svg>');
    const count = (k) => D[k].length;
    return { svg: out.join('\n'), body, width: Wd, height: Ht, patternW: pw, patternH: ph, pieces: L.plan.pieces.length, joins: L.plan.joins.length, splits: L.plan.splits || 0, tabs: D.tab.length, clashes: L.clashes, kept: L.kept, panels: D.faces.length, cutRuns: runs.length, counts: { cut: count('cut'), mountain: count('mountain'), valley: count('valley'), fold: count('fold'), flat: count('flat') } };
  }
  // The legend, below the pattern and apart from it (its own layer: hide or
  // delete it without touching the pattern).
  const m = margin + (Math.max(pw, lgW) - lgW) / 2;
  let y = margin + ph + gap;
  const lg = [];
  const base = (yy, fs) => f2(yy + fs * 0.8);     // (a line's baseline, from its top)
  lg.push(`<text class="key-title" x="${f2(m)}" y="${base(y, titleFs)}" font-size="${titleFs}">${esc(opts.title || 'Paper pattern')}: paper pattern</text>`);
  y += titleFs * 1.6;
  let x = m;
  const my = y + lh / 2;
  for (const [k, label] of kinds) {
    if (k === 'tab') lg.push(`<rect class="tab" x="${f2(x)}" y="${f2(my - 2)}" width="8" height="4"/>`);
    else lg.push(`<path class="${k}" d="M${f2(x)} ${f2(my)}h10"/>`);
    lg.push(`<text class="key-text" x="${f2(x + 12)}" y="${base(y + (lh - lfs) / 2, lfs)}" font-size="${lfs}">${esc(label)}</text>`);
    x += 12 + label.length * cw + 7;
  }
  y += lh * 1.5;
  for (const t of notes) { lg.push(`<text class="key-text" x="${f2(m)}" y="${base(y, lfs)}" font-size="${lfs}">${esc(t)}</text>`); y += lh; }
  for (const t of sizeLines) { lg.push(`<text class="key-text" x="${f2(m)}" y="${base(y, lfs)}" font-size="${lfs}">${esc(t)}</text>`); y += lh; }
  // a 50 mm line with 10 mm ticks: measure it after printing at 100%
  y += lh * 0.6;
  const cl = Math.min(50, Math.max(10, Math.floor(lgW * 0.4 / 10) * 10));
  const ticks = [];
  for (let i = 0; i <= cl; i += 10) ticks.push(`M${f2(m + i)} ${f2(y)}v${i % 50 === 0 || i === cl ? 3 : 2}`);
  lg.push(`<path class="check-line" d="M${f2(m)} ${f2(y)}h${cl}${ticks.join('')}"/>`);
  lg.push(`<text class="key-text" x="${f2(m + cl + 4)}" y="${base(y - lfs * 0.4, lfs)}" font-size="${lfs}">${cl} mm check: measure after printing at 100%</text>`);
  out.push(`<g id="legend" inkscape:groupmode="layer" inkscape:label="Legend">${lg.join('')}</g>`);
  out.push('</svg>');
  const count = (k) => D[k].length;
  return { svg: out.join('\n'), width: Wd, height: Ht, patternW: pw, patternH: ph, pieces: L.plan.pieces.length, joins: L.plan.joins.length, splits: L.plan.splits || 0, tabs: D.tab.length, clashes: L.clashes, kept: L.kept, panels: D.faces.length, cutRuns: runs.length, counts: { cut: count('cut'), mountain: count('mountain'), valley: count('valley'), fold: count('fold'), flat: count('flat') } };
}

// A face's artwork, clipped to the face, from its rest coordinates to the
// drawn polygon q (SVG coordinates).
function artSVG(p, a, q, id) {
  const r0 = p.verts[0], e1 = p.verts[1].clone().sub(r0), e2 = p.verts[2].clone().sub(r0);
  const g11 = e1.dot(e1), g12 = e1.dot(e2), g22 = e2.dot(e2), det = g11 * g22 - g12 * g12;
  const s0 = q[0], s1 = q[1], s2 = q[2];
  const map = (v) => { const d = v.clone().sub(r0); const b1 = d.dot(e1), b2 = d.dot(e2); const x = (g22 * b1 - g12 * b2) / det, y = (g11 * b2 - g12 * b1) / det; return [s0[0] + x * (s1[0] - s0[0]) + y * (s2[0] - s0[0]), s0[1] + x * (s1[1] - s0[1]) + y * (s2[1] - s0[1])]; };
  const out = [];
  const pts = q.map((v) => `${f2(v[0])},${f2(v[1])}`).join(' ');
  out.push(`<clipPath id="${id}"><polygon points="${pts}"/></clipPath><g clip-path="url(#${id})">`);
  const op = (o) => (o != null && o < 1 ? ` opacity="${f2(o)}"` : '');
  if (a.fill) out.push(`<polygon points="${pts}" fill="${a.fill}" stroke="none"${op(a.fillO)}/>`);
  if (a.tex && a.tex.src) {
    const p0 = map(a.tex.p0), pi = map(a.tex.pi), pj = map(a.tex.pj);
    out.push(`<image width="${a.tex.w}" height="${a.tex.h}" preserveAspectRatio="none" transform="matrix(${f2(pi[0] - p0[0])} ${f2(pi[1] - p0[1])} ${f2(pj[0] - p0[0])} ${f2(pj[1] - p0[1])} ${f2(p0[0])} ${f2(p0[1])})" xlink:href="${a.tex.src}"/>`);
  }
  for (const g of a.regions || []) {
    const p0 = map(g.p0), pi = map(g.pi), pj = map(g.pj);
    out.push(`<image width="${g.w}" height="${g.h}" preserveAspectRatio="none" transform="matrix(${f2(pi[0] - p0[0])} ${f2(pi[1] - p0[1])} ${f2(pj[0] - p0[0])} ${f2(pj[1] - p0[1])} ${f2(p0[0])} ${f2(p0[1])})" xlink:href="${g.src}"${op(g.o)}/>`);
  }
  // (artwork is drawn at the face's own scale: q is already in output units)
  const k = dist(q[0], q[1]) / (p.verts[0].distanceTo(p.verts[1]) || 1);
  for (const st of a.strokes || []) {
    const P = st.pts.map(map);
    if (st.brush && st.shapes && st.shapes.length) {
      const c = st.shapes.map((s) => ({ p: map(s.c), r: s.r * k }));
      const d = [];
      for (const { p: cp, r } of c) d.push(`M${f2(cp[0] + r)} ${f2(cp[1])}a${f2(r)} ${f2(r)} 0 1 1 ${f2(-2 * r)} 0a${f2(r)} ${f2(r)} 0 1 1 ${f2(2 * r)} 0z`);
      for (let i = 1; i < c.length; i++) {
        const [x1, y1] = c[i - 1].p, [x2, y2] = c[i].p, Ln = Math.hypot(x2 - x1, y2 - y1);
        if (Ln < 1e-9) continue;
        const nx = -(y2 - y1) / Ln, ny = (x2 - x1) / Ln, r1 = c[i - 1].r, r2 = c[i].r;
        d.push(`M${f2(x1 - nx * r1)} ${f2(y1 - ny * r1)}L${f2(x2 - nx * r2)} ${f2(y2 - ny * r2)}L${f2(x2 + nx * r2)} ${f2(y2 + ny * r2)}L${f2(x1 + nx * r1)} ${f2(y1 + ny * r1)}z`);
      }
      out.push(`<path d="${d.join('')}" style="fill:${st.c};stroke:none;fill-rule:nonzero"${op(st.o)}/>`);
    } else if (P.length === 1) out.push(`<circle cx="${f2(P[0][0])}" cy="${f2(P[0][1])}" r="${f2(Math.max(0.05, st.w * k / 2))}" fill="${st.c}"${op(st.o)}/>`);
    else out.push(`<polyline points="${P.map((x) => `${f2(x[0])},${f2(x[1])}`).join(' ')}" fill="none" stroke="${st.c}" stroke-width="${f2(Math.max(0.1, st.w * k))}" stroke-linecap="round" stroke-linejoin="round"${op(st.o)}/>`);
  }
  out.push('</g>');
  return out.join('');
}

// --------------------------------------------------------------- PDF out

// Text for the PDF's standard fonts (WinAnsi): common punctuation mapped,
// anything else outside Latin-1 replaced.
const winAnsi = (s) => String(s)
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
  .replace(/[^\x20-\x7e\xa0-\xff]/g, '?')
  .replace(/[\\()]/g, (c) => `\\${c}`);
const n3 = (v) => (Math.round(v * 1000) / 1000).toString();

// Helvetica widths (per 1000) for the characters the labels use; others count as average.
const HW = { '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, P: 667, ' ': 278 };
const textW = (t, size) => [...t].reduce((s, c) => s + (HW[c] || 560), 0) / 1000 * size;

// A CSS colour (#rgb, #rrggbb, rgb()) as PDF "r g b".
const rgbOf = (css) => {
  const s = String(css || '#000').trim();
  let r = 0, g = 0, b = 0;
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) [r, g, b] = [...m[1]].map((h) => parseInt(h + h, 16));
  else if ((m = /^#([0-9a-f]{6})/i.exec(s))) [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  else if ((m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i.exec(s))) [r, g, b] = [m[1], m[2], m[3]].map(Number);
  return [r, g, b].map((v) => n3(Math.max(0, Math.min(255, v)) / 255)).join(' ');
};

// A face's artwork as PDF drawing operators, clipped to the face drawn at P
// (output mm). Regions become stencil images (added to `images`).
function artPDF(p, a, P, gs, images) {
  const out = [];
  const r0 = p.verts[0], e1 = p.verts[1].clone().sub(r0), e2 = p.verts[2].clone().sub(r0);
  const g11 = e1.dot(e1), g12 = e1.dot(e2), g22 = e2.dot(e2), det = g11 * g22 - g12 * g12;
  const s0 = P[0], s1 = P[1], s2 = P[2];
  const map = (v) => { const d = v.clone().sub(r0); const b1 = d.dot(e1), b2 = d.dot(e2); const x = (g22 * b1 - g12 * b2) / det, y = (g11 * b2 - g12 * b1) / det; return [s0[0] + x * (s1[0] - s0[0]) + y * (s2[0] - s0[0]), s0[1] + x * (s1[1] - s0[1]) + y * (s2[1] - s0[1])]; };
  const k = dist(P[0], P[1]) / (p.verts[0].distanceTo(p.verts[1]) || 1);
  const poly = (Q) => `${n3(Q[0][0])} ${n3(Q[0][1])} m ${Q.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(' ')} h`;
  const op = (o) => (o != null && o < 1 ? `/${gs(o)} gs` : `/${gs(1)} gs`);
  out.push('q', `${poly(P)} W n`);
  if (a.fill) out.push(`${op(a.fillO)} ${rgbOf(a.fill)} rg ${poly(P)} f`);
  if (a.tex && a.tex.canvas && typeof atob === 'function') {
    const name = `Im${images.length + 1}`;
    images.push({ name, jpeg: atob(a.tex.canvas.toDataURL('image/jpeg', 0.92).split(',')[1]), w: a.tex.w, h: a.tex.h });
    const p0 = map(a.tex.p0), pi = map(a.tex.pi), pj = map(a.tex.pj);
    const A = [pi[0] - p0[0], pi[1] - p0[1]], B = [pj[0] - p0[0], pj[1] - p0[1]];
    const { w, h } = a.tex;
    out.push(`q /${gs(1)} gs ${n3(w * A[0])} ${n3(w * A[1])} ${n3(-h * B[0])} ${n3(-h * B[1])} ${n3(p0[0] + h * B[0])} ${n3(p0[1] + h * B[1])} cm /${name} Do Q`);
  }
  for (const g of a.regions || []) {
    if (!g.m || !g.m.w || !g.m.h) continue;
    const name = `Im${images.length + 1}`;
    images.push({ name, m: g.m });
    const p0 = map(g.p0), pi = map(g.pi), pj = map(g.pj);
    const A = [pi[0] - p0[0], pi[1] - p0[1]], B = [pj[0] - p0[0], pj[1] - p0[1]];
    const { w, h } = g.m;
    out.push(`q ${op(g.o)} ${rgbOf(g.c)} rg ${n3(w * A[0])} ${n3(w * A[1])} ${n3(-h * B[0])} ${n3(-h * B[1])} ${n3(p0[0] + h * B[0])} ${n3(p0[1] + h * B[1])} cm /${name} Do Q`);
  }
  const KB = 0.5523;
  for (const st of a.strokes || []) {
    if (st.brush && st.shapes && st.shapes.length) {
      const c = st.shapes.map((s) => ({ p: map(s.c), r: s.r * k }));
      const d = [];
      for (const { p: [x, y], r } of c) {
        const q = r * KB;
        d.push(`${n3(x + r)} ${n3(y)} m ${n3(x + r)} ${n3(y + q)} ${n3(x + q)} ${n3(y + r)} ${n3(x)} ${n3(y + r)} c ${n3(x - q)} ${n3(y + r)} ${n3(x - r)} ${n3(y + q)} ${n3(x - r)} ${n3(y)} c ${n3(x - r)} ${n3(y - q)} ${n3(x - q)} ${n3(y - r)} ${n3(x)} ${n3(y - r)} c ${n3(x + q)} ${n3(y - r)} ${n3(x + r)} ${n3(y - q)} ${n3(x + r)} ${n3(y)} c h`);
      }
      for (let i = 1; i < c.length; i++) {
        const [x1, y1] = c[i - 1].p, [x2, y2] = c[i].p, Ln = Math.hypot(x2 - x1, y2 - y1);
        if (Ln < 1e-9) continue;
        const nx = -(y2 - y1) / Ln, ny = (x2 - x1) / Ln, ra = c[i - 1].r, rb = c[i].r;
        d.push(poly([[x1 - nx * ra, y1 - ny * ra], [x2 - nx * rb, y2 - ny * rb], [x2 + nx * rb, y2 + ny * rb], [x1 + nx * ra, y1 + ny * ra]]));
      }
      // (a nonzero fill: overlapping circles and quads make one mark)
      out.push(`${op(st.o)} ${rgbOf(st.c)} rg ${d.join(' ')} f`);
    } else {
      const Q = st.pts.map(map);
      if (!Q.length) continue;
      if (Q.length === 1) Q.push([Q[0][0] + 1e-3, Q[0][1]]);
      out.push(`${op(st.o)} ${rgbOf(st.c)} RG ${n3(Math.max(0.1, st.w * k))} w 1 J 1 j [] 0 d ${n3(Q[0][0])} ${n3(Q[0][1])} m ${Q.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(' ')} S`);
    }
  }
  out.push('Q');
  return out.join('\n');
}

// A region's mask (run lengths, alternating, starting with "out") as a
// 1-bit stencil image (1 = paint, rows padded to whole bytes).
function stencil(m) {
  const { w, h, d } = m;
  const row = Math.ceil(w / 8);
  const bytes = new Uint8Array(row * h);
  let at = 0, on = false;
  for (const run of d) {
    if (on) for (let k = at; k < at + run; k++) { const x = k % w, y = (k - x) / w; bytes[y * row + (x >> 3)] |= 0x80 >> (x & 7); }
    at += run; on = !on;
  }
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return s;
}

// ------------------------------------------------- a sheet, PDF and preview

const INK = [0, 0, 0], RED = [0.70, 0.15, 0.12], BLUE = [0.118, 0.416, 0.831], GREY = [0.25, 0.25, 0.25], DARK = [0.2, 0.2, 0.2];
const LINES = {
  cut: { rgb: [0, 0, 0], w: 0.3, dash: [] },
  mountain: { rgb: [0.831, 0.275, 0.165], w: 0.25, dash: [4, 1.2, 0.8, 1.2] },
  valley: { rgb: [0.118, 0.416, 0.831], w: 0.25, dash: [2.4, 1.6] },
  fold: { rgb: [0.33, 0.33, 0.33], w: 0.25, dash: [2.4, 1.6] },
  flat: { rgb: [0.6, 0.6, 0.6], w: 0.18, dash: [0.6, 1.2] },
  tabFold: { rgb: [0.831, 0.275, 0.165], w: 0.2, dash: [4, 1.2, 0.8, 1.2] },
};
const TAB_RGB = [0.89, 0.89, 0.89];

// Everything printed on sheet `pi` (mm, y up), the same for the PDF and the
// preview: the drawing, the header (name, sheet, how to print, the scale)
// and the footer (the 50 mm check line and the key).
export function sheetOf(L, pi, meta = {}) {
  const B = pageBox(L.orient ? L.orient[pi] : 'p');
  const place = new Map(L.pages[pi].map((it) => [it.pc, it]));
  const D = drawList(L, (pc) => place.get(pc) || null, { ids: !!meta.ids, numbers: meta.numbers !== false, fs: 3.2, page: pi });
  const N = L.pages.length;
  const m = A4.margin, top = B.h - m;
  const texts = [], lines = [], rects = [];
  const T = (t, x, y, size, o = {}) => texts.push({ t, x, y, size, bold: !!o.bold, rgb: o.rgb || INK, anchor: o.anchor || 'start' });
  T(meta.name || 'Net', m, top - 5, 4.2, { bold: true });
  T(`Page ${pi + 1} of ${N}${B.o === 'l' ? ' (landscape)' : ''}`, B.w - m, top - 5, 3.4, { anchor: 'end' });
  T('Print at Actual size / 100% (turn off "Fit to page").', m, top - 10.5, 3.2, { bold: true, rgb: RED });
  if (D.splitKeys) {
    // (the key names this page's first split: its S, and the page of its other side)
    const { sno, op } = D.splitFirst;
    T(op != null ? `S${sno} \u00b7 p${op + 1}: split to fit; glue to S${sno} on page ${op + 1}` : `S${sno}: split to fit; glue to the other S${sno}`, B.w - m, top - 10.5, 2.6, { rgb: BLUE, anchor: 'end' });
  }
  T(`Shortest edge ${n3(L.shortest)} mm (the model's ${n3(Math.round(L.plan.shortest * 10) / 10)} mm, at ${Math.round(L.scale * 1000) / 10}%). Printed side = outside of the form. Cut the solid lines, fold the dashed ones, glue equal numbers.`, m, top - 15.5, 2.5, { rgb: GREY });
  // footer: the 50 mm check line (square ends: exactly 50 mm), then the key
  // (a landscape sheet's footer in two rows too, in its 14 mm)
  const land = B.o === 'l';
  const fy = land ? m + 10 : m + 15, ly = land ? m + 3.5 : m + 5;
  const h = 0.175;
  lines.push({ a: [m, fy], b: [m + 50, fy], rgb: INK, w: 0.35, dash: [], cap: 0 });
  lines.push({ a: [m + h, fy - 2], b: [m + h, fy + 2], rgb: INK, w: 0.35, dash: [], cap: 0 });
  lines.push({ a: [m + 50 - h, fy - 2], b: [m + 50 - h, fy + 2], rgb: INK, w: 0.35, dash: [], cap: 0 });
  T(land ? '50 mm check line' : '50 mm check line: it must measure exactly 50 mm.', m + 54, fy - 1, 3, { bold: true });
  const x0 = m;
  const key = (x, k, label) => { const st = LINES[k]; lines.push({ a: [x, ly], b: [x + 9, ly], rgb: st.rgb, w: k === 'cut' ? 0.3 : 0.25, dash: st.dash }); T(label, x + 11, ly - 1, 2.6, { rgb: DARK }); };
  key(x0, 'cut', 'cut');
  key(x0 + 22, 'mountain', 'mountain fold');
  key(x0 + 58, 'valley', 'valley fold');
  rects.push({ x: x0 + 90, y: ly - 1.8, w: 9, h: 3.6, rgb: TAB_RGB });
  T('glue tab', x0 + 101, ly - 1, 2.6, { rgb: DARK });
  T('12', x0 + 125, ly - 1, 2.8, { bold: true, rgb: RED });
  T('equal numbers join', x0 + 130, ly - 1, 2.6, { rgb: DARK });
  if (D.flat.length) key(x0 + 158, 'flat', 'flat, no fold');
  // the credit: the app's logo and "Made with Paper Fold Studio", at the
  // right of the check line's row, in the footer (clear of the pattern)
  const polys = [];
  {
    const bold = 'Paper Fold Studio', lead = 'Made with ', fs = 2.8, lh = 6;
    const wb = textW(bold, fs) * 1.06, wl = textW(lead, fs);
    const xr = B.w - m;
    T(bold, xr, fy - 1, fs, { bold: true, rgb: [0.094, 0.11, 0.22], anchor: 'end' });
    T(lead.trim(), xr - wb - 0.9, fy - 1, fs, { rgb: DARK, anchor: 'end' });
    const lx = xr - wb - wl - 1.2 - lh, ly0 = fy - lh / 2, s = lh / 24;
    const P = (pts) => pts.map(([x, y]) => [lx + x * s, ly0 + (24 - y) * s]);
    const edge = [0.137, 0.145, 0.227];
    polys.push({ P: P([[2.6, 17.8], [12, 3], [12, 17.8]]), fill: [0.984, 0.965, 0.918], stroke: edge, w: 1.3 * s });
    polys.push({ P: P([[12, 3], [21.4, 14.9], [12, 21]]), fill: [0.91, 0.784, 0.541], stroke: edge, w: 1.3 * s });
    const [a, b] = P([[12, 4.6], [12, 19.6]]);
    lines.push({ a, b, rgb: [0.847, 0.271, 0.184], w: 1.7 * s, dash: [2.6 * s, 1.9 * s], cap: 0 });
  }
  return { B, D, texts, lines, rects, polys };
}

// A sheet as SVG for the preview (the viewBox in mm; y down). meta.art(p)
// adds each face's artwork (left out for thumbnails).
export function sheetSVG(L, pi, meta = {}) {
  const { B, D, texts, lines, rects, polys } = sheetOf(L, pi, meta);
  const X = (p) => f2(p[0]), Y = (p) => f2(B.h - p[1]);
  const rgb = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${B.w} ${B.h}" preserveAspectRatio="xMidYMid meet" font-family="Helvetica,Arial,sans-serif">`);
  o.push(`<rect width="${B.w}" height="${B.h}" fill="#fff"/>`);
  const fillP = (P, c) => `<path d="M${P.map((q) => `${X(q)} ${Y(q)}`).join('L')}Z" fill="${c}"/>`;
  for (const T of D.tab) o.push(fillP(T, rgb(TAB_RGB)));
  if (meta.art) {
    let n = 0;
    for (const { p, P } of D.faces) {
      const a = meta.art(p);
      if (!a || (!a.fill && !(a.tex && a.tex.src) && !(a.strokes && a.strokes.length) && !(a.regions && a.regions.length))) continue;
      o.push(artSVG(p, a, P.map((v) => [+X(v), +Y(v)]), `${meta.idp || 'pp'}${pi}a${n++}`));
    }
  }
  const segs = (list, st) => list.length ? `<path d="${list.map(([a, b]) => `M${X(a)} ${Y(a)}L${X(b)} ${Y(b)}`).join('')}" fill="none" stroke="${rgb(st.rgb)}" stroke-width="${st.w}" stroke-linecap="round"${st.dash.length ? ` stroke-dasharray="${st.dash.join(' ')}"` : ''}/>` : '';
  for (const k of ['flat', 'fold', 'valley', 'mountain', 'tabFold', 'cut']) o.push(segs(D[k], LINES[k]));
  for (const t of D.texts) {
    const x = X([t.x, t.y]), y = Y([t.x, t.y]);
    const c = t.kind === 'join' ? RED : t.kind === 'split' ? BLUE : [0.35, 0.35, 0.35];
    o.push(`<text x="${x}" y="${y}" font-size="${f2(t.size)}" fill="${rgb(c)}"${t.kind !== 'id' ? ' font-weight="700"' : ''} text-anchor="middle" dominant-baseline="central" transform="rotate(${f2(-t.ang * 180 / Math.PI)} ${x} ${y})">${esc(t.text)}</text>`);
  }
  for (const r of rects) o.push(`<rect x="${f2(r.x)}" y="${f2(B.h - r.y - r.h)}" width="${f2(r.w)}" height="${f2(r.h)}" fill="${rgb(r.rgb)}"/>`);
  for (const q of polys) o.push(`<path d="M${q.P.map((p) => `${X(p)} ${Y(p)}`).join('L')}Z" fill="${rgb(q.fill)}" stroke="${rgb(q.stroke)}" stroke-width="${f2(q.w)}" stroke-linejoin="round"/>`);
  for (const l of lines) o.push(`<path d="M${X(l.a)} ${Y(l.a)}L${X(l.b)} ${Y(l.b)}" stroke="${rgb(l.rgb)}" stroke-width="${l.w}" stroke-linecap="${l.cap === 0 ? 'butt' : 'round'}"${l.dash.length ? ` stroke-dasharray="${l.dash.join(' ')}"` : ''}/>`);
  for (const t of texts) o.push(`<text x="${f2(t.x)}" y="${f2(B.h - t.y)}" font-size="${f2(t.size)}" fill="${rgb(t.rgb)}"${t.bold ? ' font-weight="700"' : ''}${t.anchor === 'end' ? ' text-anchor="end"' : ''}>${esc(t.t)}</text>`);
  o.push('</svg>');
  return o.join('');
}

// A PDF of the A4 layout, sheet for sheet as sheetSVG draws it. meta: { name,
// ids, numbers, art(p), producer }. Returns bytes.
export function netPDF(L, meta = {}) {
  const pages = L.pages;
  const N = pages.length;
  const objects = [];   // [number, body]
  const font = 3, fontB = 4;
  let next = 5;
  const pageNums = [];
  const contents = [];
  pages.forEach((items, pi) => {
    const { B, D, texts, lines, rects, polys } = sheetOf(L, pi, meta);
    const c = [];
    const gsUsed = new Map();
    const gs = (o) => { const k = n3(o); if (!gsUsed.has(k)) gsUsed.set(k, `GS${gsUsed.size + 1}`); return gsUsed.get(k); };
    const images = [];
    c.push('2.834646 0 0 2.834646 0 0 cm');   // millimetres from here on
    c.push('1 J 1 j');
    const col = (v) => v.map(n3).join(' ');
    const line = (segs) => { for (const [a, b] of segs) c.push(`${n3(a[0])} ${n3(a[1])} m ${n3(b[0])} ${n3(b[1])} l S`); };
    const fillPoly = (P) => { c.push(`${n3(P[0][0])} ${n3(P[0][1])} m ${P.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(' ')} h f`); };
    // glue tabs (light grey)
    if (D.tab.length) { c.push(`${col(TAB_RGB)} rg`); D.tab.forEach(fillPoly); }
    // artwork, each face's clipped to the face
    if (meta.art) {
      for (const { p, P } of D.faces) {
        const a = meta.art(p);
        if (!a || (!a.fill && !(a.tex && a.tex.src) && !(a.strokes && a.strokes.length) && !(a.regions && a.regions.length))) continue;
        c.push(artPDF(p, a, P, gs, images));
      }
      if (gsUsed.size) c.push(`/${gs(1)} gs`);
    }
    // lines: no fold, fold, valley, mountain, tab folds, then cuts on top
    const style = (st) => c.push(`${col(st.rgb)} RG ${st.w} w [${st.dash.join(' ')}] 0 d`);
    for (const k of ['flat', 'fold', 'valley', 'mountain', 'tabFold', 'cut']) if (D[k].length) { style(LINES[k]); line(D[k]); }
    // labels
    const text = (t, x, y, size, ang = 0, bold = false, center = true, anchor = 'start') => {
      const w = center ? textW(t, size) : 0;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const ox = x - ca * w / 2 + sa * size * 0.35, oy = y - sa * w / 2 - ca * size * 0.35;
      const sx = anchor === 'end' ? x - textW(t, size) * (bold ? 1.06 : 1) : x;
      c.push(`BT /F${bold ? 2 : 1} ${n3(size)} Tf ${n3(ca)} ${n3(sa)} ${n3(-sa)} ${n3(ca)} ${n3(center ? ox : sx)} ${n3(center ? oy : y)} Tm (${winAnsi(t)}) Tj ET`);
    };
    for (const t of D.texts) {
      c.push(`${col(t.kind === 'join' ? RED : t.kind === 'split' ? BLUE : [0.35, 0.35, 0.35])} rg`);
      text(t.text, t.x, t.y, t.size, t.ang, t.kind !== 'id');
    }
    // header and footer
    for (const r of rects) c.push(`${col(r.rgb)} rg ${n3(r.x)} ${n3(r.y)} ${n3(r.w)} ${n3(r.h)} re f`);
    for (const q of polys) c.push(`${col(q.fill)} rg ${col(q.stroke)} RG ${n3(q.w)} w [] 0 d 1 j ${n3(q.P[0][0])} ${n3(q.P[0][1])} m ${q.P.slice(1).map((p) => `${n3(p[0])} ${n3(p[1])} l`).join(' ')} h B`);
    for (const l of lines) c.push(`${col(l.rgb)} RG ${l.w} w [${l.dash.join(' ')}] 0 d ${l.cap === 0 ? 0 : 1} J ${n3(l.a[0])} ${n3(l.a[1])} m ${n3(l.b[0])} ${n3(l.b[1])} l S`);
    for (const t of texts) { c.push(`${col(t.rgb)} rg`); text(t.t, t.x, t.y, t.size, 0, t.bold, false, t.anchor); }
    const body = c.join('\n');
    const cn = next++, pn = next++;
    contents.push([cn, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`]);
    pageNums.push(pn);
    const xo = images.map((im) => {
      const n = next++;
      if (im.jpeg) {
        contents.push([n, `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Interpolate true /Length ${im.jpeg.length} >>\nstream\n${im.jpeg}\nendstream`]);
        return `/${im.name} ${n} 0 R`;
      }
      const data = stencil(im.m);
      contents.push([n, `<< /Type /XObject /Subtype /Image /Width ${im.m.w} /Height ${im.m.h} /ImageMask true /BitsPerComponent 1 /Decode [1 0] /Interpolate true /Length ${data.length} >>\nstream\n${data}\nendstream`]);
      return `/${im.name} ${n} 0 R`;
    });
    const ext = gsUsed.size ? ` /ExtGState << ${[...gsUsed].map(([o, k]) => `/${k} << /ca ${o} /CA ${o} >>`).join(' ')} >>` : '';
    const mb = B.o === 'l' ? '[0 0 841.8898 595.2756]' : '[0 0 595.2756 841.8898]';
    objects.push([pn, `<< /Type /Page /Parent 2 0 R /MediaBox ${mb} /Contents ${cn} 0 R /Resources << /Font << /F1 ${font} 0 R /F2 ${fontB} 0 R >>${ext}${xo.length ? ` /XObject << ${xo.join(' ')} >>` : ''} >> >>`]);
  });
  const info = next++;
  objects.push([1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>']);
  objects.push([2, `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${N} >>`]);
  objects.push([font, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
  objects.push([fontB, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
  objects.push([info, `<< /Title (${winAnsi(meta.name || 'Net')}) /Producer (${winAnsi(meta.producer || 'Paper Fold Studio')}) >>`]);
  objects.push(...contents);
  objects.sort((a, b) => a[0] - b[0]);
  let s = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  for (const [n, body] of objects) { offs[n] = s.length; s += `${n} 0 obj\n${body}\nendobj\n`; }
  const xref = s.length;
  const count = objects.length + 1;
  s += `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) s += `${String(offs[n]).padStart(10, '0')} 00000 n \n`;
  s += `trailer\n<< /Size ${count} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
  return bytes;
}

// ---------------------------------------------------- for the Export sheet

// A file name from the project's name (characters files may not hold left out).
export function fileBase(name) {
  const b = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return (b || 'Untitled').slice(0, 120);
}
