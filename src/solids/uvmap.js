import * as THREE from 'three';
import { convexTriangles } from './export3d.js';

// OBJ – Paintable / UV Mapped: the 3D model with texture coordinates taken
// from its own unfolded net, for painting on in a 3D painting app (Procreate
// and others), and the same map kept to bring the painting back.
//
// The UV map:
//  - Every island is a piece of the app's net (W.netPlan): faces that stay
//    joined along fold lines lie together, exactly as the net unfolds, so
//    their proportions, angles, orientation (seen from outside, never
//    mirrored) and adjacency are those of the paper. Faces are never
//    stretched, squeezed or split.
//  - One scale for every island (the same detail everywhere), as large as
//    fits the 0-1 square with a gap of 32 texels at 2048 (64 at 4096)
//    between islands and half that at the border. Each island may be turned
//    as a whole (square to the page, face edges along its sides, unless
//    another turn fits it much larger); nothing else moves.
//  - Cut edges get their own texture corners on each side, even where the 3D
//    corner is shared: the 3D surface stays joined, the texture is cut.
//  - A net that would overlap itself is not cut to fit without asking: the
//    overlapping faces are named, and the cut that parts them (one fold for
//    each overlap, the same one the printable net uses) is offered.
//  - The map is checked before anything is saved: every corner inside 0-1,
//    every face the shape of its panel at the one scale and seen from
//    outside, no two faces overlapping, the gap between islands kept.
//    A face that fails is named and can be shown on the model.
//
// The model: the assembled form, the same vertices, faces, size (millimetres)
// and orientation as the standard OBJ, every face a triangle (painting apps
// read triangles best), one object, one material, one texture: the whole
// exterior is one paintable surface, a form made of joined solids included
// (their hidden joining faces are not part of the shell).

export const UV_RES = [2048, 4096];
export const UV_GAP_PX = 32;                 // between islands, at 2048
const GAP = UV_GAP_PX / 2048;                // in UV units (64 px at 4096)
const MARGIN = GAP / 2;                      // at the border of the square
const MM = 1000;
export const UV_MIN_PX = 6;                  // a face narrower than this (at 2048) is hard to paint

// ------------------------------------------------------------------ 2D

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - a[1] * b[0]; } return s / 2; };
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross2(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross2(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

const turn = (p, c, s) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
const boxOf = (P) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of P) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); } return b; };

// The turn of an island on the texture. Square to the page: one of its face
// edges along the sides of the square (so a net of squares lies as it does on
// paper), the one with the smallest box (`single`: the island alone fills the
// square, so its longer side counts; else its area). A turn along its outline
// instead only when that gains more than 15%. Ties: the smallest turn.
const ANGLE = (a, b) => { let t = -Math.atan2(b[1] - a[1], b[0] - a[0]); while (t > Math.PI / 4 + 1e-9) t -= Math.PI / 2; while (t <= -Math.PI / 4 + 1e-9) t += Math.PI / 2; return t; };
function bestTurn(faces, single) {
  const pts = faces.flat();
  const H = hull(pts);
  const size = (t) => { const c = Math.cos(t), s = Math.sin(t); const b = boxOf(H.map((p) => turn(p, c, s))); const w = b[2] - b[0], h = b[3] - b[1]; return single ? Math.max(w, h) : w * h; };
  const pick = (ts) => {
    const all = [...new Set(ts.map((t) => Math.round(t * 1e9) / 1e9))].map((t) => ({ t, m: size(t) }));
    const least = Math.min(...all.map((x) => x.m));
    return all.filter((x) => x.m <= least * (1 + 5e-3)).sort((a, b) => Math.abs(a.t) - Math.abs(b.t))[0];
  };
  const edgeT = [0];
  for (const P of faces) for (let i = 0; i < P.length; i++) if (d2(P[i], P[(i + 1) % P.length]) > 1e-9) edgeT.push(ANGLE(P[i], P[(i + 1) % P.length]));
  const hullT = [];
  for (let i = 0; i < H.length; i++) hullT.push(ANGLE(H[i], H[(i + 1) % H.length]));
  const square = pick(edgeT), any = pick([...edgeT, ...hullT]);
  return any.m < square.m * 0.85 ? any.t : square.t;
}

// Convex polygons overlap (more than touching): separating axes, with the
// overlap along every axis larger than `tol`.
function convexOverlap(A, B, tol) {
  for (const P of [A, B]) {
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const nx = -(b[1] - a[1]), ny = b[0] - a[0];
      const l = Math.hypot(nx, ny);
      if (l < 1e-15) continue;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const q of A) { const d = (q[0] * nx + q[1] * ny) / l; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const q of B) { const d = (q[0] * nx + q[1] * ny) / l; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= tol) return false;
    }
  }
  return true;
}

// The narrowest width of a convex polygon (its smallest height over an edge).
function minWidth(P) {
  let w = Infinity;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], l = d2(a, b);
    if (l < 1e-15) continue;
    let h = 0;
    for (const q of P) h = Math.max(h, Math.abs(cross2(a, b, q)) / l);
    w = Math.min(w, h);
  }
  return w;
}

// Shelf packing of boxes (w, h, in mm) at `s` UV units per mm, rows from the
// top; null if they do not fit.
function shelf(items, s) {
  let x = MARGIN, y = MARGIN, row = 0;
  const at = [];
  for (const it of items) {
    const w = it.w * s, h = it.h * s;
    if (x > MARGIN && x + w > 1 - MARGIN + 1e-12) { x = MARGIN; y += row + GAP; row = 0; }
    if (x + w > 1 - MARGIN + 1e-12 || y + h > 1 - MARGIN + 1e-12) return null;
    at.push({ x, y });
    x += w + GAP;
    row = Math.max(row, h);
  }
  return at;
}

// The largest scale at which every island fits, and where each goes.
function pack(items) {
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => b.h - a.h || b.w - a.w);
  const big = Math.max(...items.map((it) => Math.max(it.w, it.h)));
  let lo = 0, hi = (1 - 2 * MARGIN) / big, at = null;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    const r = shelf(order, mid);
    if (r) { lo = mid; at = r; } else hi = mid;
  }
  if (!at) at = shelf(order, lo);
  const out = new Array(items.length);
  order.forEach((it, k) => { out[it.i] = at[k]; });
  // (centred in the square: the same gap all round where there is room)
  let x1 = 0, y1 = 0;
  out.forEach((p, i) => { x1 = Math.max(x1, p.x + items[i].w * lo); y1 = Math.max(y1, p.y + items[i].h * lo); });
  const dx = (1 - MARGIN - x1) / 2, dy = (1 - MARGIN - y1) / 2;
  for (const p of out) { p.x += dx; p.y += dy; }
  return { s: lo, at: out };
}

// ------------------------------------------------------------ the layout

// The UV map from a net plan (W.netPlan()). `split`: the cuts that part an
// overlapping net are accepted. Returns
//   { ok, islands, uv: Map(panel -> [[u, v], ...] in the panel's corner order),
//     scale (UV units per mm), problems: [{ kind, text, panels, block }], cuts }
export function uvLayout(plan, { split = false } = {}) {
  if (!plan || plan.error) return { ok: false, problems: [{ kind: 'net', block: true, text: (plan && plan.error) || 'The net could not be worked out.', panels: (plan && plan.panels) || [] }] };
  const problems = [];
  const overlaps = plan.overlaps || [];
  if (overlaps.length && !split) {
    const faces = [...new Set(overlaps.flatMap((o) => [o.a, o.b]))];
    const cuts = overlaps.map((o) => `P${o.cut.a.p.no}|P${o.cut.b.p.no}`);
    problems.push({
      kind: 'overlap', block: true, panels: faces, cuts: overlaps.length,
      text: `The net overlaps itself: ${overlaps.map((o) => `P${o.a.no} lies over P${o.b.no}`).join(', ')}, so its UV islands would overlap. ${overlaps.length === 1 ? 'One cut parts them' : `${overlaps.length} cuts part them`}, along the fold${overlaps.length === 1 ? '' : 's'} ${cuts.join(', ')} (a separate island each side); nothing else is cut and no face is changed. Or change the net first (Cut & Join, or Alternate).`,
    });
    return { ok: false, problems, overlaps };
  }
  const islands = plan.pieces.map((pc, k) => {
    const t = bestTurn(pc.faces.map((p) => pc.pts.get(p)), plan.pieces.length === 1);
    const c = Math.cos(t), s = Math.sin(t);
    const pts = new Map(pc.faces.map((p) => [p, pc.pts.get(p).map((q) => turn(q, c, s))]));
    const b = boxOf([...pts.values()].flat());
    return { k, obj: pc.obj, faces: pc.faces, pts, t, box: b, w: b[2] - b[0], h: b[3] - b[1] };
  });
  // (islands may also lie a quarter turn round, still square to the page,
  // where that lets them all be larger: every choice for up to 8 islands,
  // else all as they are, all wide or all tall)
  if (islands.length > 1) {
    const n = islands.length;
    const combos = n <= 8 ? Array.from({ length: 1 << n }, (_, m) => islands.map((_, i) => !!(m >> i & 1)))
      : [islands.map(() => false), islands.map((x) => x.h > x.w), islands.map((x) => x.w > x.h)];
    let best = null;
    for (const q of combos) {
      const r = pack(islands.map((x, i) => (q[i] ? { w: x.h, h: x.w } : { w: x.w, h: x.h })));
      if (!best || r.s > best.s * (1 + 1e-6)) best = { s: r.s, q };
    }
    best.q.forEach((on, i) => {
      if (!on) return;
      const isl = islands[i];
      for (const p of isl.faces) isl.pts.set(p, isl.pts.get(p).map(([x, y]) => [-y, x]));
      isl.t += Math.PI / 2;
      isl.box = boxOf([...isl.pts.values()].flat());
      isl.w = isl.box[2] - isl.box[0]; isl.h = isl.box[3] - isl.box[1];
    });
  }
  const { s, at } = pack(islands);
  const uv = new Map();
  islands.forEach((isl, k) => {
    const o = at[k];
    isl.place = o;
    for (const p of isl.faces) uv.set(p, isl.pts.get(p).map((q) => [o.x + (q[0] - isl.box[0]) * s, 1 - (o.y + (isl.box[3] - q[1]) * s)]));
    isl.uvBox = [o.x, 1 - o.y - isl.h * s, o.x + isl.w * s, 1 - o.y];
  });
  return { ok: true, islands, uv, scale: s, problems, cuts: split ? overlaps.length : 0, overlaps };
}

// ------------------------------------------------------------ the checks

const newell = (pts) => {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n;
};

// A panel's corners in the order that runs anticlockwise seen from outside
// (its normal toward you): indices into p.verts.
export function outsideOrder(p) {
  const idx = p.verts.map((_, i) => i);
  return newell(p.verts).dot(p.normal) < 0 ? idx.reverse() : idx;
}

// Check a layout against the panels it maps. Adds to layout.problems (block:
// the map is wrong; otherwise a note) and returns them. `panels`: the shell's.
export function uvCheck(layout, panels, res = 2048) {
  const P = layout.problems;
  if (!layout.ok) return P;
  const s = layout.scale, uv = layout.uv;
  const bad = (kind, list, text, block = true) => { if (list.length) P.push({ kind, panels: list, text, block }); };
  // every panel mapped
  bad('missing', panels.filter((p) => !uv.has(p)), 'These faces have no place on the map.');
  // inside 0-1
  bad('range', panels.filter((p) => uv.has(p) && uv.get(p).some(([u, v]) => !(u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9))), 'These faces reach outside the 0-1 square.');
  // the panel's own shape, at the one scale (every edge and every corner-to-corner distance)
  const warped = [], mirrored = [];
  for (const p of panels) {
    const q = uv.get(p);
    if (!q) continue;
    const n = p.verts.length;
    let worst = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const L3 = p.verts[i].distanceTo(p.verts[j]) * MM, L2 = d2(q[i], q[j]) / s;
      worst = Math.max(worst, Math.abs(L2 - L3) / Math.max(L3, 1e-9));
    }
    if (worst > 1e-4) warped.push(p);
    const ord = outsideOrder(p);
    if (area2(ord.map((i) => q[i])) <= 0) mirrored.push(p);
  }
  bad('distorted', warped, 'These faces would be stretched or squeezed on the map.');
  bad('mirrored', mirrored, 'These faces would be mirrored on the map (seen from inside).');
  // no two faces overlapping; islands apart by the gap
  const tol = 1e-7;
  const over = new Set();
  const all = panels.filter((p) => uv.has(p)).map((p) => ({ p, q: uv.get(p), b: boxOf(uv.get(p)) }));
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const A = all[i], B = all[j];
    if (A.b[0] >= B.b[2] - tol || B.b[0] >= A.b[2] - tol || A.b[1] >= B.b[3] - tol || B.b[1] >= A.b[3] - tol) continue;
    if (convexOverlap(A.q, B.q, 1e-6)) { over.add(A.p); over.add(B.p); }
  }
  bad('overlap', [...over], 'These faces overlap on the map.');
  const close = new Set();
  const isl = layout.islands;
  for (let i = 0; i < isl.length; i++) for (let j = i + 1; j < isl.length; j++) {
    const a = isl[i].uvBox, b = isl[j].uvBox;
    const gx = Math.max(a[0] - b[2], b[0] - a[2]), gy = Math.max(a[1] - b[3], b[1] - a[3]);
    if (Math.max(gx, gy) < GAP * 0.999) { for (const p of isl[i].faces) close.add(p); for (const p of isl[j].faces) close.add(p); }
  }
  bad('gap', [...close], 'These islands are closer than the gap between islands.');
  // (a note, not an error: faces so small on the map they are hard to paint)
  const tiny = all.filter((x) => minWidth(x.q) * res < UV_MIN_PX).map((x) => x.p);
  bad('small', tiny, `These faces are narrower than ${UV_MIN_PX} texels at ${res} × ${res}: hard to paint. 4096 × 4096 gives them twice the detail.`, false);
  return P;
}

// Two faces of different objects lying face to face (objects side by side
// that are not joined): both are in the file, one hidden behind the other.
export function facingPairs(panels, objectOf, tolM) {
  const out = [];
  const info = panels.map((p) => {
    const n = p.normal.clone().normalize();
    const c = p.verts.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(p.verts.length);
    return { p, n, c, o: objectOf(p) };
  });
  for (let i = 0; i < info.length; i++) for (let j = i + 1; j < info.length; j++) {
    const A = info[i], B = info[j];
    if (A.o === B.o || A.n.dot(B.n) > -1 + 1e-6) continue;
    if (Math.abs(B.c.clone().sub(A.c).dot(A.n)) > tolM) continue;
    // in A's plane
    let u = new THREE.Vector3(1, 0, 0); if (Math.abs(A.n.x) > 0.9) u.set(0, 1, 0);
    u.addScaledVector(A.n, -u.dot(A.n)).normalize();
    const v = A.n.clone().cross(u);
    const to2 = (w) => [w.dot(u), w.dot(v)];
    if (convexOverlap(A.p.verts.map(to2), B.p.verts.map(to2), tolM)) out.push([A.p, B.p]);
  }
  return out;
}

// ------------------------------------------------------------ the files

const f4 = (v) => (Math.round(v * 1e4) / 1e4).toString();
const f6 = (v) => (Math.round(v * 1e6) / 1e6).toFixed(6);

// The paintable OBJ (and its MTL). `files`: { obj, mtl, tex } file names
// (mtl null: no material). Returns { obj, mtl, faces, triangles, vertices,
// texcoords, sizeMM }.
export function paintableOBJ(panels, layout, { name = 'model', files, header = [], mapId = '' } = {}) {
  const uv = layout.uv;
  const box = new THREE.Box3();
  for (const p of panels) for (const v of p.verts) box.expandByPoint(v);
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(MM);
  const vIndex = new Map(), tIndex = new Map();
  const vL = [], tL = [], nL = [], fL = [];
  const vkey = (v) => `${Math.round(v.x * 1e7)},${Math.round(v.y * 1e7)},${Math.round(v.z * 1e7)}`;
  const vid = (v) => { const k = vkey(v); if (!vIndex.has(k)) { vIndex.set(k, vIndex.size + 1); vL.push(`v ${f4(v.x * MM)} ${f4(v.y * MM)} ${f4(v.z * MM)}`); } return vIndex.get(k); };
  // (a texture corner per island and place: shared along folds, apart at cuts)
  const islandOf = new Map();
  layout.islands.forEach((isl, k) => { for (const p of isl.faces) islandOf.set(p, k); });
  const tid = (p, q) => { const k = `${islandOf.get(p)}|${Math.round(q[0] * 1e7)},${Math.round(q[1] * 1e7)}`; if (!tIndex.has(k)) { tIndex.set(k, tIndex.size + 1); tL.push(`vt ${f6(q[0])} ${f6(q[1])}`); } return tIndex.get(k); };
  let tris = 0;
  for (const p of panels) {
    const q = uv.get(p);
    const n = p.normal.clone().normalize();
    nL.push(`vn ${f4(n.x)} ${f4(n.y)} ${f4(n.z)}`);
    const ni = nL.length;
    const ord = outsideOrder(p);
    const pts = ord.map((i) => p.verts[i]);
    const corner = ord.map((i) => `${vid(p.verts[i])}/${tid(p, q[i])}/${ni}`);
    fL.push(`# face P${p.no} (${p.id})`);
    for (const [a, b, c] of convexTriangles(pts, n)) { fL.push(`f ${corner[a]} ${corner[b]} ${corner[c]}`); tris++; }
  }
  const lines = [
    '# Paper Fold Studio: 3D model for painting (OBJ – Paintable / UV Mapped)',
    ...header.map((h) => `# ${h}`),
    '# Units: millimetres (1 unit = 1 mm). Y is up. The assembled form.',
    '# Exterior shell only, as one surface: internal and joining faces removed.',
    `# Size: ${size.toArray().map((v) => v.toFixed(2)).join(' x ')} mm (x, y, z)`,
    `# UV map: the unfolded net, one scale, ${layout.islands.length} island${layout.islands.length === 1 ? '' : 's'}, ${UV_GAP_PX} texels apart at 2048.`,
    ...(mapId ? [`# pfs-uvmap ${mapId}`] : []),
    ...(files && files.mtl ? [`mtllib ${files.mtl}`] : []),
    `o ${name}`,
  ];
  const obj = [...lines, ...vL, ...tL, ...nL, 'g surface', ...(files && files.mtl ? ['usemtl paper'] : []), 's off', ...fL, ''].join('\n');
  const mtl = files && files.mtl ? [
    '# Paper Fold Studio: plain white paper, with one colour texture to paint on',
    'newmtl paper',
    'Ka 0 0 0',
    'Kd 1 1 1',
    'Ks 0 0 0',
    'Ns 10',
    'd 1',
    'illum 1',
    `map_Kd ${files.tex}`,
    '',
  ].join('\n') : null;
  return { obj, mtl, faces: panels.length, triangles: tris, vertices: vIndex.size, texcoords: tIndex.size, normals: nL.length, sizeMM: size };
}

// A plain image of one colour as a PNG (RGB, 8 bit), made without a canvas
// (so 4096 × 4096 works on every phone): rows of one colour compress to
// almost nothing. Resolves a Uint8Array.
export async function solidPNG(w, h, rgb = [255, 255, 255], crc32) {
  const row = new Uint8Array(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const cs = new CompressionStream('deflate');
  const wr = cs.writable.getWriter();
  const chunks = [];
  const read = (async () => { const r = cs.readable.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; chunks.push(value); } })();
  for (let y = 0; y < h; y++) await wr.write(row);
  await wr.close();
  await read;
  let n = 0; for (const c of chunks) n += c.length;
  const z = new Uint8Array(n); let o = 0; for (const c of chunks) { z.set(c, o); o += c.length; }
  const be = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const chunk = (type, data) => {
    const t = new TextEncoder().encode(type);
    const body = new Uint8Array(4 + data.length); body.set(t, 0); body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    out.set(be(data.length), 0); out.set(body, 4); out.set(be(crc32(body)), 8 + data.length);
    return out;
  };
  const ihdr = new Uint8Array([...be(w), ...be(h), 8, 2, 0, 0, 0]);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  let m = 0; for (const p of parts) m += p.length;
  const png = new Uint8Array(m); let k = 0; for (const p of parts) { png.set(p, k); k += p.length; }
  return png;
}

// The map as a picture (SVG, the square at `px` pixels): each island's faces
// outlined and numbered. A guide to the texture, not part of the model.
export function uvLayoutSVG(layout, { px = 1024, title = '' } = {}) {
  const X = (u) => (u * px).toFixed(2), Y = (v) => ((1 - v) * px).toFixed(2);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}">`, `<title>${esc(title || 'UV map')}</title>`, `<rect width="${px}" height="${px}" fill="#ffffff" stroke="#c8c8c8"/>`];
  for (const isl of layout.islands) {
    for (const p of isl.faces) {
      const q = layout.uv.get(p);
      out.push(`<polygon points="${q.map(([u, v]) => `${X(u)},${Y(v)}`).join(' ')}" fill="#f3f3f3" stroke="#30343c" stroke-width="1.2" stroke-linejoin="round"/>`);
      const c = q.reduce((a, b) => [a[0] + b[0] / q.length, a[1] + b[1] / q.length], [0, 0]);
      const fs = Math.max(8, Math.min(28, minWidth(q) * px * 0.28));
      out.push(`<text x="${X(c[0])}" y="${Y(c[1])}" font-family="system-ui, sans-serif" font-size="${fs.toFixed(1)}" fill="#6a6f7a" text-anchor="middle" dominant-baseline="central">P${p.no}</text>`);
    }
  }
  out.push('</svg>', '');
  return out.join('\n');
}
