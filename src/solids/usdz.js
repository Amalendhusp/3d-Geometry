import * as THREE from 'three';
import { convexTriangles } from './export3d.js';
import { outsideOrder, UV_GAP_PX } from './uvmap.js';

// USDZ · Paint in Procreate: the paint-ready model as one .usdz file, the
// same model and UV map as the paint-ready OBJ (uvmap.js), for a 3D painting
// app that opens USDZ (Procreate on iPad, Quick Look and others).
//
// The package (a ZIP with nothing compressed, as USDZ requires):
//   <name>.usda                   the root layer, first in the package
//   textures/<name>_basecolor.png the colour texture, opaque sRGB RGB PNG
// Every file's data starts on a 64-byte boundary (padded in each entry's
// extra field), so the package can be read in place.
//
// The root layer (plain text USD):
//   - metersPerUnit 0.001: points are in millimetres, the form's true size,
//     Y up, as the OBJ. One Xform "Model" (the default prim) holds one Mesh
//     "Surface": the assembled form's exterior shell (the faces where joined
//     solids meet are not part of it), every face as triangles wound
//     anticlockwise seen from outside (orientation rightHanded), normals
//     pointing out (faceVarying), subdivisionScheme "none" (flat faces, kept
//     as they are), single-sided.
//   - primvars:st, faceVarying with indices: the UV map from the net, one
//     texture corner per island and place, so corners are shared along folds
//     and split at cut edges (as the OBJ's vt). st (0,0) is the bottom left
//     of the image, as in the OBJ.
//   - One material (/Model/Paper) bound to the whole surface: UsdPreviewSurface, its
//     diffuseColor from a UsdUVTexture (sRGB) reading the PNG at the st a
//     UsdPrimvarReader_float2 gives (varname "st"). Matte paper: roughness
//     0.9, no metal, opaque.
//   - Each panel's id and number, and the triangles that make it, are kept
//     in the mesh's customData (pfs:panels), and the UV map's id in a
//     comment line "# pfs-uvmap <id>" (as in the OBJ), for Apply Artwork;
//     the build, the solids and the size in the layer's customLayerData.
//   - Every array on one line and no free comments, so that the simplest
//     line-by-line readers (three.js's USDZLoader among them) read it too.

const MM = 1000;
const f4 = (v) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? '0' : String(r);
};
const f6 = (v) => (Math.round(v * 1e6) / 1e6).toFixed(6);
// (a USD string; "=" becomes ":", as the simplest readers split lines at "=")
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/=/g, ':')}"`;
// (each array on one line: valid for every USD reader, the simplest too)
const list = (items) => `[${items.join(', ')}]`;

// The root layer for the panels and their UV map (uvLayout). opts: { name
// (the file base), tex (the texture's path inside the package), header
// (lines for the layer's notes), mapId, title }. Returns { usda, faces, triangles,
// points, st, sizeMM, panels: [{ id, no, first, count }] }.
export function usdzLayer(panels, layout, { name = 'model', tex = 'textures/model_basecolor.png', header = [], mapId = '', title = '' } = {}) {
  const uv = layout.uv;
  const box = new THREE.Box3();
  for (const p of panels) for (const v of p.verts) box.expandByPoint(v);
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(MM);
  const pIndex = new Map(), stIndex = new Map();
  const pts = [], sts = [];
  const pkey = (v) => `${Math.round(v.x * 1e7)},${Math.round(v.y * 1e7)},${Math.round(v.z * 1e7)}`;
  const pid = (v) => {
    const k = pkey(v);
    if (!pIndex.has(k)) { pIndex.set(k, pts.length); pts.push(`(${f4(v.x * MM)}, ${f4(v.y * MM)}, ${f4(v.z * MM)})`); }
    return pIndex.get(k);
  };
  const islandOf = new Map();
  layout.islands.forEach((isl, k) => { for (const p of isl.faces) islandOf.set(p, k); });
  const sid = (p, c) => {
    const k = `${islandOf.get(p)}|${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`;
    if (!stIndex.has(k)) { stIndex.set(k, sts.length); sts.push(`(${f6(c[0])}, ${f6(c[1])})`); }
    return stIndex.get(k);
  };
  const counts = [], fvi = [], nrm = [], sti = [], rec = [];
  for (const p of panels) {
    const c = uv.get(p);
    if (!c) continue;
    const n = p.normal.clone().normalize();
    const ns = `(${f4(n.x)}, ${f4(n.y)}, ${f4(n.z)})`;
    const ord = outsideOrder(p);
    const P = ord.map((i) => p.verts[i]);
    const first = counts.length;
    for (const tri of convexTriangles(P, n)) {
      counts.push(3);
      for (const t of tri) {
        const i = ord[t];
        fvi.push(pid(p.verts[i]));
        sti.push(sid(p, c[i]));
        nrm.push(ns);
      }
    }
    rec.push({ id: p.id, no: p.no, first, count: counts.length - first });
  }
  const lo = box.min.clone().multiplyScalar(MM), hi = box.max.clone().multiplyScalar(MM);
  const ext = `[(${f4(lo.x)}, ${f4(lo.y)}, ${f4(lo.z)}), (${f4(hi.x)}, ${f4(hi.y)}, ${f4(hi.z)})]`;
  // (the material directly under the model: some readers take a binding's
  // second path element as the material's name)
  const M = '/Model/Paper';
  const usda = [
    '#usda 1.0',
    '(',
    `    customLayerData = {`,
    `        string creator = "Paper Fold Studio"`,
    `        string[] notes = [${[...header, `Size ${size.toArray().map((v) => v.toFixed(2)).join(' x ')} mm (x, y, z)`, `UV map from the unfolded net at one scale, ${layout.islands.length} island${layout.islands.length === 1 ? '' : 's'}, ${UV_GAP_PX} texels apart at 2048`].map(q).join(', ')}]`,
    ...(mapId ? [`        string pfsUvMap = ${q(mapId)}`] : []),
    `    }`,
    '    defaultPrim = "Model"',
    `    doc = ${q(`Paper Fold Studio: ${title || name}, ready to paint. Millimetres, Y up. Exterior shell, one surface, UV map from the net.`)}`,
    '    metersPerUnit = 0.001',
    '    upAxis = "Y"',
    ')',
    '',
    // (no other comments: the simplest USD readers take a line ending in a
    // bracket as structure)
    ...(mapId ? [`# pfs-uvmap ${mapId}`] : []),
    '',
    'def Xform "Model" (',
    '    kind = "component"',
    ')',
    '{',
    '    def Mesh "Surface" (',
    '        prepend apiSchemas = ["MaterialBindingAPI"]',
    '        customData = {',
    '            dictionary pfs = {',
    `                string[] panelIds = [${rec.map((r) => q(r.id)).join(', ')}]`,
    `                int[] panelNumbers = [${rec.map((r) => r.no).join(', ')}]`,
    `                int[] panelFirstFace = [${rec.map((r) => r.first).join(', ')}]`,
    `                int[] panelFaceCount = [${rec.map((r) => r.count).join(', ')}]`,
    ...(mapId ? [`                string uvMap = ${q(mapId)}`] : []),
    '            }',
    '        }',
    '    )',
    '    {',
    '        uniform bool doubleSided = 0',
    `        float3[] extent = ${ext}`,
    `        int[] faceVertexCounts = [${counts.join(', ')}]`,
    `        int[] faceVertexIndices = ${list(fvi)}`,
    `        rel material:binding = <${M}>`,
    `        normal3f[] normals = ${list(nrm)} (`,
    '            interpolation = "faceVarying"',
    '        )',
    '        uniform token orientation = "rightHanded"',
    `        point3f[] points = ${list(pts)}`,
    `        texCoord2f[] primvars:st = ${list(sts)} (`,
    '            interpolation = "faceVarying"',
    '        )',
    `        int[] primvars:st:indices = ${list(sti)}`,
    '        uniform token subdivisionScheme = "none"',
    '    }',
    '',
    '    def Material "Paper"',
    '    {',
    `        token outputs:surface.connect = <${M}/PreviewSurface.outputs:surface>`,
    '',
    '        def Shader "PreviewSurface"',
    '        {',
    '            uniform token info:id = "UsdPreviewSurface"',
    `            color3f inputs:diffuseColor.connect = <${M}/BaseColor.outputs:rgb>`,
    '            float inputs:metallic = 0',
    '            float inputs:opacity = 1',
    '            float inputs:roughness = 0.9',
    '            token outputs:surface',
    '        }',
    '',
    '        def Shader "STReader"',
    '        {',
    '            uniform token info:id = "UsdPrimvarReader_float2"',
    '            float2 inputs:fallback = (0, 0)',
    '            string inputs:varname = "st"',
    '            float2 outputs:result',
    '        }',
    '',
    '        def Shader "BaseColor"',
    '        {',
    '            uniform token info:id = "UsdUVTexture"',
    '            float4 inputs:fallback = (1, 1, 1, 1)',
    `            asset inputs:file = @${tex}@`,
    `            float2 inputs:st.connect = <${M}/STReader.outputs:result>`,
    '            token inputs:sourceColorSpace = "sRGB"',
    '            token inputs:wrapS = "clamp"',
    '            token inputs:wrapT = "clamp"',
    '            float3 outputs:rgb',
    '        }',
    '    }',
    '}',
    '',
  ].join('\n');
  return { usda, faces: rec.length, triangles: counts.length, points: pts.length, st: sts.length, sizeMM: size, panels: rec };
}

// ------------------------------------------------------------ the package

const bytes = (d) => (typeof d === 'string' ? new TextEncoder().encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d));

// The .usdz: files ({ name, data }) in the order given (the root layer
// first), stored, each file's data 64-byte aligned through padding in its
// local header's extra field. Returns a Uint8Array.
export function usdzPackage(files, crc32, date = new Date()) {
  const enc = new TextEncoder();
  const time = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const day = ((Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = bytes(f.data);
    const crc = crc32(data);
    // (an extra field of at least its 4-byte header, grown to the boundary)
    const at = offset + 30 + name.length + 4;
    const pad = (64 - (at % 64)) % 64;
    const xlen = 4 + pad;
    const lh = new DataView(new ArrayBuffer(30 + name.length + xlen));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0, true);
    lh.setUint16(8, 0, true);           // stored
    lh.setUint16(10, time, true);
    lh.setUint16(12, day, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true);
    lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, xlen, true);
    new Uint8Array(lh.buffer).set(name, 30);
    lh.setUint16(30 + name.length, 0x1986, true);   // (padding, as USD's own writer)
    lh.setUint16(32 + name.length, pad, true);
    parts.push(new Uint8Array(lh.buffer), data);
    const ch = new DataView(new ArrayBuffer(46 + name.length));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true);
    ch.setUint16(14, day, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    new Uint8Array(ch.buffer).set(name, 46);
    central.push(new Uint8Array(ch.buffer));
    offset += 30 + name.length + xlen + data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let k = 0;
  for (const a of all) { out.set(a, k); k += a.length; }
  return out;
}

// ------------------------------------------------------------ the texture

// An opaque RGB PNG (8 bit, sRGB chunk) from rows: row(y) fills a
// Uint8Array of 1 + 3w bytes (its first byte the filter, 0). Deflated by
// the browser's CompressionStream a row at a time, so 4096 × 4096 needs no
// second full copy. Resolves a Uint8Array.
export async function pngRGB(w, h, row, crc32) {
  const cs = new CompressionStream('deflate');
  const wr = cs.writable.getWriter();
  const chunks = [];
  const read = (async () => { const r = cs.readable.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; chunks.push(value); } })();
  for (let y = 0; y < h; y++) {
    const b = new Uint8Array(1 + w * 3);
    row(y, b);
    b[0] = 0;
    await wr.write(b);
  }
  await wr.close();
  await read;
  let n = 0; for (const c of chunks) n += c.length;
  const z = new Uint8Array(n); let o = 0; for (const c of chunks) { z.set(c, o); o += c.length; }
  const be = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const chunk = (type, data) => {
    const body = new Uint8Array(4 + data.length);
    body.set(new TextEncoder().encode(type), 0); body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    out.set(be(data.length), 0); out.set(body, 4); out.set(be(crc32(body)), 8 + data.length);
    return out;
  };
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', new Uint8Array([...be(w), ...be(h), 8, 2, 0, 0, 0])),
    chunk('sRGB', new Uint8Array([0])),
    chunk('IDAT', z),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let k = 0; for (const p of parts) { png.set(p, k); k += p.length; }
  return png;
}

// The PNG from RGBA pixels (a canvas's): opaque, alpha dropped (every
// texel is over white paper already).
export function pngFromRGBA(rgba, w, h, crc32) {
  return pngRGB(w, h, (y, b) => {
    let s = y * w * 4, d = 1;
    for (let x = 0; x < w; x++, s += 4) { b[d++] = rgba[s]; b[d++] = rgba[s + 1]; b[d++] = rgba[s + 2]; }
  }, crc32);
}

// A plain white texture (nothing painted yet).
export function pngWhite(w, h, crc32) {
  return pngRGB(w, h, (y, b) => b.fill(255), crc32);
}
