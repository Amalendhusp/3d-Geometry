// USDZ · Paint in Procreate: the root layer (mesh, UV map, material), the
// package (root first, stored, 64-byte aligned) and the opaque RGB texture,
// on nets unfolded here from solids (as uvmap.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import * as THREE from 'three';
import { Solid } from '../src/solids/composition.js';
import { uvLayout, paintableOBJ } from '../src/solids/uvmap.js';
import { usdzLayer, usdzPackage, pngWhite, pngFromRGBA } from '../src/solids/usdz.js';
import { crc32, unzipFiles } from '../src/zip.js';

const E = 0.12;
const MM = 1000;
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

// The arrays of the root layer, read back.
function parse(usda) {
  const arr = (name) => {
    const m = new RegExp(`${name.replace(/[[\]]/g, '\\$&')} = \\[([^\\]]*)\\]`).exec(usda);
    return m ? m[1] : null;
  };
  const tuples = (s) => [...s.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].split(',').map(Number));
  const ints = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  return {
    counts: ints(arr('int[] faceVertexCounts')),
    idx: ints(arr('int[] faceVertexIndices')),
    points: tuples(arr('point3f[] points')),
    normals: tuples(arr('normal3f[] normals')),
    st: tuples(arr('texCoord2f[] primvars:st')),
    sti: ints(arr('int[] primvars:st:indices')),
    ids: [...arr('string[] panelIds').matchAll(/"([^"]*)"/g)].map((m) => m[1]),
    first: ints(arr('int[] panelFirstFace')),
    count: ints(arr('int[] panelFaceCount')),
  };
}

test('cube: one mesh of outward triangles, faceVarying st from the net, true size in millimetres', () => {
  const panels = panelsOf('cube');
  const L = uvLayout(planOf(unfold(panels)));
  const r = usdzLayer(panels, L, { name: 'cube', tex: 'textures/cube_basecolor.png', mapId: 'abc123', title: 'Cube' });
  const u = r.usda;
  assert.match(u, /^#usda 1\.0\n/);
  for (const s of ['defaultPrim = "Model"', 'metersPerUnit = 0.001', 'upAxis = "Y"', 'def Xform "Model"', 'def Mesh "Surface"', 'uniform token subdivisionScheme = "none"',
    'uniform token orientation = "rightHanded"', 'uniform bool doubleSided = 0', 'prepend apiSchemas = ["MaterialBindingAPI"]', 'rel material:binding = </Model/Paper>',
    'uniform token info:id = "UsdPreviewSurface"', 'uniform token info:id = "UsdPrimvarReader_float2"', 'string inputs:varname = "st"', 'uniform token info:id = "UsdUVTexture"',
    'asset inputs:file = @textures/cube_basecolor.png@', 'token inputs:sourceColorSpace = "sRGB"', 'color3f inputs:diffuseColor.connect = </Model/Paper/BaseColor.outputs:rgb>',
    'float2 inputs:st.connect = </Model/Paper/STReader.outputs:result>', 'token outputs:surface.connect = </Model/Paper/PreviewSurface.outputs:surface>', '# pfs-uvmap abc123']) assert.ok(u.includes(s), s);
  assert.equal((u.match(/interpolation = "faceVarying"/g) || []).length, 2);
  const P = parse(u);
  assert.equal(r.triangles, 12);
  assert.deepEqual(P.counts, Array(12).fill(3));
  assert.equal(P.points.length, 8);
  assert.equal(P.idx.length, 36);
  assert.equal(P.normals.length, 36);
  assert.equal(P.sti.length, 36);
  // the same texture corners as the OBJ: shared along folds, apart at cuts
  const obj = paintableOBJ(panels, L, { name: 'cube' });
  assert.equal(P.st.length, obj.texcoords);
  // millimetres, the cube's true size
  const xs = P.points.map((p) => p[0]), ys = P.points.map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - E * MM) < 1e-6);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - E * MM) < 1e-6);
  // every triangle wound anticlockwise seen from outside: its right-hand normal is the face's
  const V = (a) => new THREE.Vector3(...a);
  for (let t = 0; t < 12; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => V(P.points[P.idx[3 * t + k]]));
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (let k = 0; k < 3; k++) assert.ok(n.dot(V(P.normals[3 * t + k])) > 0.999, `triangle ${t}`);
    const cen = a.clone().add(b).add(c).divideScalar(3);
    assert.ok(n.dot(cen.sub(new THREE.Vector3(0, E / 2 * MM, 0))) > 0, `triangle ${t} faces out`);
  }
  // each corner's st is its panel corner's place on the map; the panels kept with their triangles
  assert.deepEqual(P.ids, panels.map((p) => p.id));
  panels.forEach((p, k) => {
    const q = L.uv.get(p);
    for (let t = P.first[k]; t < P.first[k] + P.count[k]; t++) {
      for (let c = 0; c < 3; c++) {
        const pt = P.points[P.idx[3 * t + c]];
        const i = p.verts.findIndex((v) => Math.hypot(v.x * MM - pt[0], v.y * MM - pt[1], v.z * MM - pt[2]) < 1e-3);
        assert.ok(i >= 0);
        const st = P.st[P.sti[3 * t + c]];
        assert.ok(Math.abs(st[0] - q[i][0]) < 2e-6 && Math.abs(st[1] - q[i][1]) < 2e-6, `P${p.no} corner ${i}`);
      }
    }
  });
});

test('tetrahedron: four outward triangles', () => {
  const panels = panelsOf('tetra');
  const L = uvLayout(planOf(unfold(panels)));
  const P = parse(usdzLayer(panels, L, { name: 't' }).usda);
  assert.equal(P.counts.length, 4);
  assert.equal(P.points.length, 4);
});

test('the package: root layer first, stored, every file\'s data 64-byte aligned, CRC right', async () => {
  const root = '#usda 1.0\n' + 'x'.repeat(1001);
  const png = new Uint8Array(777).map((_, i) => i & 255);
  for (const names of [['a.usda', 'textures/a_basecolor.png'], ['My_Cuboctahedron_long_name.usda', 'textures/My_Cuboctahedron_long_name_basecolor.png']]) {
    const z = usdzPackage([{ name: names[0], data: root }, { name: names[1], data: png }], crc32);
    const dv = new DataView(z.buffer);
    let p = 0;
    const seen = [];
    while (dv.getUint32(p, true) === 0x04034b50) {
      assert.equal(dv.getUint16(p + 8, true), 0, 'stored');
      assert.equal(dv.getUint16(p + 6, true) & 8, 0, 'no data descriptor');
      const nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true), size = dv.getUint32(p + 18, true);
      const name = new TextDecoder().decode(z.subarray(p + 30, p + 30 + nl));
      const at = p + 30 + nl + xl;
      assert.equal(at % 64, 0, `${name} aligned`);
      assert.equal(crc32(z.subarray(at, at + size)), dv.getUint32(p + 14, true));
      seen.push(name);
      p = at + size;
    }
    assert.deepEqual(seen, names);
    const back = await unzipFiles(z);
    assert.deepEqual(back.map((f) => f.name), names);
    assert.equal(new TextDecoder().decode(back[0].data), root);
    assert.deepEqual([...back[1].data], [...png]);
  }
});

test('the texture: opaque sRGB RGB PNG, white, or the pixels given without alpha', async () => {
  const be = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
  const chunks = (png) => {
    const out = [];
    for (let o = 8; o < png.length;) { const n = be(png, o); out.push({ type: String.fromCharCode(...png.subarray(o + 4, o + 8)), data: png.subarray(o + 8, o + 8 + n), crc: be(png, o + 8 + n), body: png.subarray(o + 4, o + 8 + n) }); o += 12 + n; }
    return out;
  };
  const w = await pngWhite(2048, 2048, crc32);
  let c = chunks(w);
  assert.deepEqual(c.map((x) => x.type), ['IHDR', 'sRGB', 'IDAT', 'IEND']);
  for (const x of c) assert.equal(crc32(x.body), x.crc);
  assert.equal(be(c[0].data, 0), 2048); assert.equal(c[0].data[8], 8); assert.equal(c[0].data[9], 2);
  const raw = inflateSync(c[2].data);
  assert.equal(raw.length, 2048 * (1 + 3 * 2048));
  assert.ok(raw.every((v, i) => (i % (1 + 3 * 2048) === 0 ? v === 0 : v === 255)));
  const rgba = new Uint8ClampedArray(4 * 4 * 3);
  for (let i = 0; i < 12; i++) rgba.set([i * 20, 255 - i * 20, i, i % 2 ? 0 : 255], 4 * i);
  c = chunks(await pngFromRGBA(rgba, 4, 3, crc32));
  const px = inflateSync(c[2].data);
  for (let i = 0; i < 12; i++) {
    const y = Math.floor(i / 4), x = i % 4, o = y * 13 + 1 + 3 * x;
    assert.deepEqual([px[o], px[o + 1], px[o + 2]], [i * 20, 255 - i * 20, i]);
  }
});
