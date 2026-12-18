// Import painting: reading what a painting app shares, finding the UV map a
// painting belongs to, and placing it on each face (uvtex.js), the ZIP reader
// (zip.js) and the painting layer kept with a project (composition.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { readOBJ, readMTL, pickFiles, mapMatch, chooseMap, fitAffine, imageSize } from '../src/solids/uvtex.js';
import { zipFiles, unzipFiles, crc32 } from '../src/zip.js';
import { Composition } from '../src/solids/composition.js';

const enc = (s) => new TextEncoder().encode(s);
const PNG = (w, h) => { const u = new Uint8Array(33); u.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); const dv = new DataView(u.buffer); dv.setUint32(16, w); dv.setUint32(20, h); return u; };
const JPG = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0]);

// a ZIP with deflated entries, as most apps write them
function zipDeflated(files) {
  const parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc(f.name), data = f.data, comp = deflateRawSync(data);
    const lh = new Uint8Array(30 + name.length); const l = new DataView(lh.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(8, 8, true);
    l.setUint32(14, crc32(data), true); l.setUint32(18, comp.length, true); l.setUint32(22, data.length, true); l.setUint16(26, name.length, true); lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length); const c = new DataView(ch.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(10, 8, true);
    c.setUint32(16, crc32(data), true); c.setUint32(20, comp.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true); ch.set(name, 46);
    parts.push(lh, comp); central.push(ch); off += lh.length + comp.length;
  }
  const cd = central.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22); const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cd, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let p = 0; for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

test('zip: reads back stored entries and deflated ones', async () => {
  const stored = new Uint8Array(await zipFiles([{ name: 'a/m.obj', data: 'v 0 0 0\n' }, { name: 'a/t.png', data: PNG(4, 4) }]).arrayBuffer());
  const r1 = await unzipFiles(stored);
  assert.deepEqual(r1.map((f) => f.name), ['a/m.obj', 'a/t.png']);
  assert.equal(new TextDecoder().decode(r1[0].data), 'v 0 0 0\n');
  const text = 'vt 0.5 0.25\n'.repeat(200);
  const r2 = await unzipFiles(zipDeflated([{ name: 'p/m.obj', data: enc(text) }, { name: 'p/c.png', data: PNG(2048, 2048) }]));
  assert.equal(new TextDecoder().decode(r2[0].data), text);
  assert.deepEqual(imageSize(r2[1].data), { w: 2048, h: 2048 });
  await assert.rejects(unzipFiles(enc('not a zip at all, nothing here')));
});

test('OBJ and MTL: texture coordinates, the map id, the colour texture', () => {
  const o = readOBJ('# pfs-uvmap abc123\nmtllib m.mtl\nv 0 0 0\nvt 0.25 0.5\nvt 1 0\nf 1/1/1 1/2/1 1/1/1\n');
  assert.equal(o.mapId, 'abc123');
  assert.equal(o.mtllib, 'm.mtl');
  assert.deepEqual(o.vt, [[0.25, 0.5], [1, 0]]);
  assert.deepEqual(readMTL('newmtl a\nmap_Kd -s 1 1 1 -clamp on tex/Base Color.png\nmap_Ka other.png\n'), ['tex/Base Color.png']);
  assert.deepEqual(readMTL('map_Kd -o 0.5 base.png\n'), ['base.png']);
  assert.deepEqual(readMTL('newmtl a\nmap_Kd model_basecolor.png\r\n'), ['model_basecolor.png']);
});

test('the colour image: the one the material names, else by name, else the largest', () => {
  const big = new Uint8Array(400); big.set(PNG(64, 64));
  const files = [
    { name: 'm/m.obj', data: enc('vt 0 0\n') },
    { name: 'm/m.mtl', data: enc('newmtl x\nmap_Kd m_Color.png\n') },
    { name: 'm/m_Roughness.png', data: big },
    { name: 'm/m_Color.png', data: PNG(32, 32) },
    { name: '__MACOSX/m/._m_Color.png', data: PNG(1, 1) },
  ];
  assert.equal(pickFiles(files).image.name, 'm/m_Color.png');
  assert.equal(pickFiles(files.filter((f) => !f.name.endsWith('.mtl'))).image.name, 'm/m_Color.png');
  assert.equal(pickFiles([{ name: 'a.png', data: PNG(8, 8) }, { name: 'b.jpg', data: (() => { const u = new Uint8Array(99); u.set(JPG(9, 9)); return u; })() }]).image.name, 'b.jpg');
  assert.match(pickFiles([{ name: 'x.obj', data: enc('') }]).why, /no PNG or JPEG/);
  assert.deepEqual(imageSize(JPG(300, 200)), { w: 300, h: 200 });
});

const MAP = { id: 'm1', res: 2048, panels: [['f1', 1, [0.1, 0.1, 0.4, 0.1, 0.4, 0.4, 0.1, 0.4], [30, 30, 30, 30]], ['f2', 2, [0.4, 0.1, 0.7, 0.1, 0.7, 0.4, 0.4, 0.4], [30, 30, 30, 30]]] };

test('which map: by id, by matching texture coordinates (to half a texel), upside down, or refused', () => {
  const vt = MAP.panels.flatMap(([, , q]) => q.reduce((a, x, i) => (i % 2 ? a : [...a, [x, q[i + 1]]]), []));
  // written with 4 decimals and nudged by a tenth of a texel: still the same map
  const rough = vt.map(([u, v]) => [Math.round(u * 1e4) / 1e4 + 4e-5, Math.round(v * 1e4) / 1e4 - 4e-5]);
  assert.equal(mapMatch(MAP, rough).share, 1);
  const flip = mapMatch(MAP, vt.map(([u, v]) => [u, 1 - v]));
  assert.equal(flip.share, 1); assert.equal(flip.flip, true);
  const other = { id: 'm2', panels: [['g', 1, [0.2, 0.2, 0.3, 0.25, 0.22, 0.31], [1, 1, 1]]] };
  assert.equal(chooseMap([other, MAP], { vt, mapId: null }).map.id, 'm1');
  assert.equal(chooseMap([other, MAP], { vt: [], mapId: 'm1' }).map.id, 'm1');
  assert.equal(chooseMap([MAP, other], null).map.id, 'm1');   // a plain image: the latest
  assert.match(chooseMap([MAP], { vt: [[0.9, 0.9], [0.95, 0.9]], mapId: null }).why, /match none/);
  assert.match(chooseMap([], null).why, /no saved UV map/);
});

test('the face map: exact for a turned, scaled square; the miss shows a changed face', () => {
  const A = [[0.1, 0.9], [0.4, 0.9], [0.4, 0.6], [0.1, 0.6]];
  const c = Math.cos(0.3), s = Math.sin(0.3), k = 0.2;
  const B = A.map(([x, y]) => [k * (c * x - s * y) + 0.01, k * (s * x + c * y) - 0.02]);
  const f = fitAffine(A, B);
  assert.ok(f.miss < 1e-12);
  assert.ok(Math.abs(f.T[0] - k * c) < 1e-12 && Math.abs(f.T[1] - k * s) < 1e-12);
  const bent = B.map((p, i) => (i === 2 ? [p[0] + 0.01, p[1]] : p));
  assert.ok(fitAffine(A, bent).miss > 1e-3);
});

test('a painting layer is kept with the project, and a bad one is dropped', () => {
  const c = new Composition();
  c.art.set('a:0', { f: null, r: 0, ref: [0.1, 0.1], s: [], t: { id: 'tdeadbeef1a2b', T: [0, -0.48, -0.48, 0, 0.18, 0.24], b: [0.37, 0.25, 0.62, 0.5], d: 4200, m: 'm1' } });
  const data = c.serialize();
  const back = new Composition();
  back.restore(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(back.art.get('a:0').t, { id: 'tdeadbeef1a2b', T: [0, -0.48, -0.48, 0, 0.18, 0.24], b: [0.37, 0.25, 0.62, 0.5], d: 4200, m: 'm1' });
  const bad = JSON.parse(JSON.stringify(data));
  bad.art[0][1].t.id = '../../etc';
  const c2 = new Composition();
  c2.restore(bad);
  assert.equal(c2.art.get('a:0').t, undefined);
});
