// OBJ – Paintable / UV Mapped: the UV map from a net, its checks and the
// files, on nets unfolded here from solids (independently of netprint.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import * as THREE from 'three';
import { Solid } from '../src/solids/composition.js';
import { uvLayout, uvCheck, facingPairs, paintableOBJ, solidPNG, uvLayoutSVG, outsideOrder, UV_GAP_PX } from '../src/solids/uvmap.js';
import { crc32 } from '../src/zip.js';

const E = 0.12;
const MM = 1000;
const GAP = UV_GAP_PX / 2048;

// The faces of a solid as panels (rest pose, outward normal).
function panelsOf(type, at = new THREE.Vector3(0, E / 2, 0), first = 1, tag = 'a') {
  return new Solid(-1, type, E, at, new THREE.Quaternion()).worldFaces().map((f, i) => ({ id: `${tag}${i}`, no: first + i, verts: f.verts.map((v) => v.clone()), normal: f.normal.clone().normalize() }));
}

// Faces sharing an edge: [{ p, i, q, j }] (edge i of p is edge j of q).
function adjacency(panels) {
  const key = (v) => v.toArray().map((x) => Math.round(x * 1e7)).join(',');
  const map = new Map(), out = [];
  for (const p of panels) p.verts.forEach((v, i) => {
    const a = key(v), b = key(p.verts[(i + 1) % p.verts.length]);
    const k = [a, b].sort().join('|');
    if (map.has(k)) { const o = map.get(k); out.push({ p: o.p, i: o.i, q: p, j: i }); } else map.set(k, { p, i });
  });
  return out;
}

// Unfold faces along a spanning tree (breadth first from the first), seen
// from outside: { faces, pts: Map(panel -> [[x, y] mm]) }.
function unfold(panels, cut = () => false) {
  const adj = adjacency(panels).filter((e) => !cut(e));
  const pts = new Map();
  const root = panels[0];
  const n = root.normal, o = root.verts[0];
  const u = root.verts[1].clone().sub(o).normalize(), v = n.clone().cross(u);
  pts.set(root, root.verts.map((w) => { const d = w.clone().sub(o); return [d.dot(u) * MM, d.dot(v) * MM]; }));
  const queue = [root];
  while (queue.length) {
    const p = queue.shift();
    for (const e of adj) {
      const [a, ia, b, ib] = e.p === p ? [e.p, e.i, e.q, e.j] : e.q === p ? [e.q, e.j, e.p, e.i] : [];
      if (!a || pts.has(b)) continue;
      const P = pts.get(a);
      const A2 = P[ia], B2 = P[(ia + 1) % P.length];
      const A3 = a.verts[ia], B3 = a.verts[(ia + 1) % a.verts.length];
      const ex = B3.clone().sub(A3), L = ex.length(); ex.normalize();
      const e2 = [(B2[0] - A2[0]) / (L * MM), (B2[1] - A2[1]) / (L * MM)];
      // (the side away from the parent face)
      const cP = P.reduce((s, q) => [s[0] + q[0] / P.length, s[1] + q[1] / P.length], [0, 0]);
      let n2 = [-e2[1], e2[0]];
      if ((cP[0] - A2[0]) * n2[0] + (cP[1] - A2[1]) * n2[1] > 0) n2 = [-n2[0], -n2[1]];
      const away = b.normal.clone().cross(ex).normalize();
      const sign = b.verts.some((w) => w.clone().sub(A3).dot(away) < -1e-9) ? -1 : 1;
      pts.set(b, b.verts.map((w) => { const d = w.clone().sub(A3); const s = d.dot(ex) * MM, h = sign * d.dot(away) * MM; return [A2[0] + e2[0] * s + n2[0] * Math.abs(h), A2[1] + e2[1] * s + n2[1] * Math.abs(h)]; }));
      queue.push(b);
    }
  }
  return { faces: panels.filter((p) => pts.has(p)), pts };
}

const planOf = (...pieces) => ({ ok: true, pieces: pieces.map((pc, k) => ({ obj: k, ...pc })) });
const objCounts = (obj) => ({ v: obj.match(/^v /gm).length, vt: obj.match(/^vt /gm).length, vn: obj.match(/^vn /gm).length, f: obj.match(/^f /gm).length });

test('cube: one island from its net, every face true to size at one scale, inside 0-1', () => {
  const panels = panelsOf('cube');
  const L = uvLayout(planOf(unfold(panels)));
  assert.ok(L.ok);
  assert.equal(L.islands.length, 1);
  assert.deepEqual(uvCheck(L, panels, 2048), []);
  for (const p of panels) {
    const q = L.uv.get(p);
    for (const [u, v] of q) assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1);
    for (let i = 0; i < 4; i++) {
      const L3 = p.verts[i].distanceTo(p.verts[(i + 1) % 4]) * MM;
      const L2 = Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]) / L.scale;
      assert.ok(Math.abs(L2 - L3) < 1e-6 * L3);
    }
  }
  // (a cross of squares lies square to the page)
  const t = ((L.islands[0].t % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
  assert.ok(t < 1e-9 || Math.PI / 2 - t < 1e-9, `turned ${t}`);
});

test('the OBJ: shared 3D corners, separate texture corners at cuts, triangles v/vt/vn wound outward', () => {
  const panels = panelsOf('cube');
  const L = uvLayout(planOf(unfold(panels)));
  const r = paintableOBJ(panels, L, { name: 'cube', files: { obj: 'cube.obj', mtl: 'cube.mtl', tex: 'cube_basecolor.png' }, mapId: 'abc123' });
  const c = objCounts(r.obj);
  assert.deepEqual(c, { v: 8, vt: 14, vn: 6, f: 12 });
  assert.match(r.obj, /^mtllib cube\.mtl$/m);
  assert.match(r.obj, /^usemtl paper$/m);
  assert.match(r.obj, /^# pfs-uvmap abc123$/m);
  assert.match(r.mtl, /^map_Kd cube_basecolor\.png$/m);
  const V = r.obj.match(/^v .+$/gm).map((l) => l.split(' ').slice(1).map(Number));
  const VN = r.obj.match(/^vn .+$/gm).map((l) => l.split(' ').slice(1).map(Number));
  const VT = r.obj.match(/^vt .+$/gm).map((l) => l.split(' ').slice(1).map(Number));
  for (const l of r.obj.match(/^f .+$/gm)) {
    const c3 = l.split(' ').slice(1).map((x) => x.split('/').map(Number));
    assert.equal(c3.length, 3);
    const [a, b, d] = c3.map(([vi]) => new THREE.Vector3(...V[vi - 1]));
    const n = new THREE.Vector3(...VN[c3[0][2] - 1]);
    assert.ok(b.clone().sub(a).cross(d.clone().sub(a)).dot(n) > 0, 'wound outward');
    const [ta, tb, td] = c3.map(([, ti]) => VT[ti - 1]);
    assert.ok((tb[0] - ta[0]) * (td[1] - ta[1]) - (tb[1] - ta[1]) * (td[0] - ta[0]) > 0, 'not mirrored on the map');
  }
  // without MTL: no mtllib or usemtl
  const bare = paintableOBJ(panels, L, { name: 'cube', files: null });
  assert.doesNotMatch(bare.obj, /mtllib|usemtl/);
  assert.equal(bare.mtl, null);
});

test('tetrahedron and an outward order that runs anticlockwise seen from outside', () => {
  const panels = panelsOf('tetra');
  const L = uvLayout(planOf(unfold(panels)));
  assert.ok(L.ok);
  assert.deepEqual(uvCheck(L, panels), []);
  for (const p of panels) {
    const ord = outsideOrder(p);
    const a = p.verts[ord[0]], b = p.verts[ord[1]], c = p.verts[ord[2]];
    assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).dot(p.normal) > 0);
  }
});

test('two islands keep the gap between them and the same scale', () => {
  const panels = panelsOf('cube');
  // (cut the net into a strip of three faces and the other three)
  const top = new Set(panels.slice(0, 3));
  const A = unfold(panels.filter((p) => top.has(p)));
  const B = unfold(panels.filter((p) => !top.has(p)));
  const L = uvLayout(planOf(A, B));
  assert.ok(L.ok);
  assert.equal(L.islands.length, 2);
  assert.deepEqual(uvCheck(L, panels), []);
  const [a, b] = L.islands.map((x) => x.uvBox);
  assert.ok(Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]) >= GAP * 0.999);
});

test('an overlapping net is refused with the faces and the cut named; accepted with split', () => {
  const panels = panelsOf('cube');
  const net = unfold(panels);
  const fold = { a: { p: panels[0], i: 0 }, b: { p: panels[1], i: 2 } };
  const plan = { ...planOf(net), overlaps: [{ a: panels[2], b: panels[3], cut: fold }] };
  const L = uvLayout(plan);
  assert.equal(L.ok, false);
  assert.equal(L.problems[0].kind, 'overlap');
  assert.equal(L.problems[0].block, true);
  assert.equal(L.problems[0].cuts, 1);
  assert.deepEqual(L.problems[0].panels.map((p) => p.no), [3, 4]);
  assert.match(L.problems[0].text, /P3 lies over P4/);
  const S = uvLayout(plan, { split: true });
  assert.ok(S.ok);
  assert.equal(S.cuts, 1);
});

test('the checks catch a stretched face, a mirrored face, overlapping faces and a missing face', () => {
  const panels = panelsOf('cube');
  const fresh = () => uvLayout(planOf(unfold(panels)));
  let L = fresh();
  const q = L.uv.get(panels[1]);
  q[1] = [q[1][0] + 0.01, q[1][1]];
  assert.ok(uvCheck(L, panels).some((x) => x.kind === 'distorted' && x.block && x.panels.includes(panels[1])));
  L = fresh();
  const p0 = L.uv.get(panels[0]);
  L.uv.set(panels[0], p0.map(([u, v]) => [1 - u, v]));
  assert.ok(uvCheck(L, panels).some((x) => x.kind === 'mirrored' && x.panels.includes(panels[0])));
  L = fresh();
  L.uv.set(panels[2], L.uv.get(panels[3]).map((x) => x.slice()));
  assert.ok(uvCheck(L, panels).some((x) => x.kind === 'overlap'));
  L = fresh();
  L.uv.delete(panels[5]);
  assert.ok(uvCheck(L, panels).some((x) => x.kind === 'missing' && x.panels[0] === panels[5]));
});

test('separate objects lying face to face are named (one hidden face each)', () => {
  const A = panelsOf('cube', new THREE.Vector3(0, E / 2, 0), 1, 'a');
  const B = panelsOf('cube', new THREE.Vector3(E, E / 2, 0), 7, 'b');
  const obj = (p) => p.id[0];
  const pairs = facingPairs([...A, ...B], obj, E * 1e-4);
  assert.equal(pairs.length, 1);
  assert.ok(pairs[0][0].normal.x > 0.99 && pairs[0][1].normal.x < -0.99);
  // the same faces in one object are not a problem here (joined: removed from the shell)
  assert.equal(facingPairs([...A, ...B], () => 0, E * 1e-4).length, 0);
});

test('the white texture is a valid RGB PNG of the size asked', async () => {
  const png = await solidPNG(64, 32, [255, 255, 255], crc32);
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(png.buffer, png.byteOffset);
  assert.equal(dv.getUint32(16), 64);
  assert.equal(dv.getUint32(20), 32);
  assert.equal(png[25], 2, 'RGB');
  // IDAT data: rows of filter 0 and white
  let o = 8, idat = [];
  while (o < png.length) { const n = dv.getUint32(o); const type = String.fromCharCode(...png.slice(o + 4, o + 8)); if (type === 'IDAT') idat.push(png.slice(o + 8, o + 8 + n)); o += 12 + n; }
  const raw = inflateSync(Buffer.concat(idat));
  assert.equal(raw.length, 32 * (1 + 64 * 3));
  for (let y = 0; y < 32; y++) { assert.equal(raw[y * 193], 0); for (let x = 1; x < 193; x++) assert.equal(raw[y * 193 + x], 255); }
});

test('the picture of the map names every face', () => {
  const panels = panelsOf('cube');
  const L = uvLayout(planOf(unfold(panels)));
  const svg = uvLayoutSVG(L, { px: 512, title: 'Cube & co' });
  assert.equal(svg.match(/<polygon /g).length, 6);
  for (const p of panels) assert.match(svg, new RegExp(`>P${p.no}<`));
  assert.match(svg, /Cube &amp; co/);
});
