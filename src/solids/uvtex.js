// Apply Artwork: the colour texture painted in a painting app (Procreate or
// any other) on the model exported as a paint-ready OBJ, put back on the
// model's faces.
//
// The texture is placed by the UV map kept with the project when it was
// exported (uvpaint.js): each face, by its persistent id, gets the part of
// the image its corners had on the map, as a painting layer of its artwork
// (art.js: a.t). Because the painting belongs to the face, it stays with it
// through Fold, Unfold, Move and Rotate, and shows on the 2D net.
//
// Accepted: a PNG or JPEG image, or a .zip (as a painting app shares a
// painted OBJ: the model, its .mtl and its textures), or several files at
// once. Which kept map the painting belongs to: the map id written in the
// exported OBJ, else the map whose UV corners the OBJ's texture coordinates
// match, else (an image alone) the map that fits the model as it is now:
// the most faces still there with the same shape and size, then the latest.
//
// A face is left as it is, and named, when it is no longer on the model, has
// changed shape or size since the export (its painting would come out
// stretched), or was added after it (it has no place on the map).

import { SolidsWorkspace } from './workspace.js';
import { unzipFiles } from '../zip.js';
import { texPut } from './texstore.js';

const W = SolidsWorkspace.prototype;

const IMG = /\.(png|jpe?g)$/i;
const typeOf = (name) => (/\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png');
const sniff = (u8) => (u8[0] === 0x89 && u8[1] === 0x50 ? 'image/png' : u8[0] === 0xff && u8[1] === 0xd8 ? 'image/jpeg' : null);
const base = (n) => n.split('/').pop();

// ------------------------------------------------------- reading the files

// The OBJ's texture coordinates and the map id it names (if any).
export function readOBJ(text) {
  const vt = [];
  let mapId = null, mtllib = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('vt ')) {
      const p = line.trim().split(/\s+/);
      const u = +p[1], v = +p[2];
      if (Number.isFinite(u) && Number.isFinite(v)) vt.push([u, v]);
    } else if (line.startsWith('# pfs-uvmap ')) mapId = line.slice(12).trim().split(/\s+/)[0] || null;
    else if (line.startsWith('mtllib ')) mtllib = line.slice(7).trim();
  }
  return { vt, mapId, mtllib };
}

// The colour texture an .mtl names (map_Kd: its options first, then the
// file name, which may hold spaces).
const MTL_OPTS = { '-o': 3, '-s': 3, '-t': 3, '-mm': 2, '-bm': 1, '-boost': 1, '-texres': 1, '-imfchan': 1, '-blendu': 1, '-blendv': 1, '-clamp': 1, '-cc': 1, '-type': 1 };
export function readMTL(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*map_Kd\s+(.+)$/i.exec(line);
    if (!m) continue;
    const w = m[1].trim().split(/\s+/);
    let i = 0;
    while (i < w.length - 1 && MTL_OPTS[w[i].toLowerCase()] != null) {
      const n = MTL_OPTS[w[i].toLowerCase()];
      i++;
      if (n === 1) { if (i < w.length - 1) i++; continue; }
      // (-o, -s, -t and -mm: up to that many numbers)
      for (let k = 0; k < n && i < w.length - 1 && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(w[i]); k++) i++;
    }
    out.push(w.slice(i).join(' ').replace(/\\/g, '/'));
  }
  return out;
}

// From a set of files ({ name, data: Uint8Array }): the colour image, and the
// OBJ's map id and texture coordinates. Returns { image, obj, notes } or
// { why } when there is no image in them.
export function pickFiles(files) {
  const dec = new TextDecoder();
  const notes = [];
  const imgs = files.filter((f) => IMG.test(f.name) && sniff(f.data) && !/(^|\/)__MACOSX\//.test(f.name) && !/(^|\/)\._/.test(f.name));
  // (a .usdz shared back: its text root layer names the map as the OBJ does)
  const objF = files.find((f) => /\.obj$/i.test(f.name) && !/(^|\/)__MACOSX\//.test(f.name)) || files.find((f) => /\.usda$/i.test(f.name));
  const mtlF = files.filter((f) => /\.mtl$/i.test(f.name) && !/(^|\/)__MACOSX\//.test(f.name));
  const obj = objF ? readOBJ(dec.decode(objF.data)) : null;
  if (obj) obj.from = /\.usda$/i.test(objF.name) ? 'USDZ' : 'OBJ';
  let image = null;
  const named = mtlF.flatMap((f) => readMTL(dec.decode(f.data)));
  for (const n of named) {
    image = imgs.find((f) => base(f.name).toLowerCase() === base(n).toLowerCase());
    if (image) { notes.push(`the colour texture its material names (${base(image.name)})`); break; }
  }
  if (!image && imgs.length > 1) {
    // (a painting app may share several maps: the colour one by its name, else the largest)
    image = imgs.find((f) => /(base_?colou?r|albedo|diffuse|colou?r)/i.test(base(f.name)) && !/(rough|metal|normal|height|ao|occlusion|emiss)/i.test(base(f.name)));
    if (image) notes.push(`the colour texture by its name (${base(image.name)})`);
  }
  if (!image && imgs.length) {
    image = imgs.slice().sort((a, b) => b.data.length - a.data.length)[0];
    if (imgs.length > 1) notes.push(`the largest of ${imgs.length} images (${base(image.name)})`);
  }
  if (!image) return { why: files.length ? 'there is no PNG or JPEG image in it' : 'it is empty' };
  return { image, obj, notes };
}

// Size of a PNG or JPEG from its header (no decoding).
export function imageSize(u8) {
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8.length > 24) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return { w: dv.getUint32(16), h: dv.getUint32(20) };
  }
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    let i = 2;
    while (i + 9 < u8.length) {
      if (u8[i] !== 0xff) { i++; continue; }
      const m = u8[i + 1];
      const len = (u8[i + 2] << 8) | u8[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8] };
      i += 2 + len;
    }
  }
  return null;
}

// ------------------------------------------------------- the map it belongs to

// How well an OBJ's texture coordinates match a kept map: the share of the
// map's face corners found among them (as written, or upside down).
export function mapMatch(map, vt) {
  if (!vt || !vt.length) return { share: 0, flip: false };
  // (to half a texel of a 2048 texture: an app that writes fewer decimals still matches)
  const TOL = 2.5e-4, C = 1 / (2 * TOL);
  const grid = new Map();
  for (const [u, v] of vt) {
    const k = `${Math.floor(u * C)},${Math.floor(v * C)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([u, v]);
  }
  const near = (u, v) => {
    const cx = Math.floor(u * C), cy = Math.floor(v * C);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const [a, b] of grid.get(`${cx + dx},${cy + dy}`) || []) if (Math.abs(a - u) <= TOL && Math.abs(b - v) <= TOL) return true;
    }
    return false;
  };
  let n = 0, hit = 0, hitF = 0;
  for (const [, , q] of map.panels) {
    for (let i = 0; i < q.length; i += 2) {
      n++;
      if (near(q[i], q[i + 1])) hit++;
      if (near(q[i], 1 - q[i + 1])) hitF++;
    }
  }
  if (!n) return { share: 0, flip: false };
  return hitF > hit ? { share: hitF / n, flip: true } : { share: hit / n, flip: false };
}

// Why there is no map to apply a painting with, and what to do.
export const NO_MAP = 'this model has no saved UV map. Artwork is placed by the map saved with the project when it was exported as a paint-ready OBJ. Open that project (Project menu → Open) or restore its backup (Project menu → Restore), then Apply Artwork again. If the project was not saved after that export, the map is gone: export the paint-ready model again (Export → 3D Model → Paint) and paint on that';

// The kept map for a painting. fit(map) (optional) counts the faces of the
// model as it is now that a map can still place. Returns { map, how, flip }
// or { why }.
export function chooseMap(maps, obj, fit = null) {
  if (!maps || !maps.length) return { why: NO_MAP };
  if (obj && obj.mapId) {
    const m = maps.find((x) => x.id === obj.mapId);
    if (m) return { map: m, how: `the map named in the ${obj.from || 'OBJ'} (${m.id})`, flip: false };
  }
  if (obj && obj.vt.length) {
    let best = null;
    for (const m of maps) { const r = mapMatch(m, obj.vt); if (!best || r.share > best.share) best = { map: m, ...r }; }
    if (best && best.share >= 0.9) return { map: best.map, how: `the map its texture coordinates match (${best.map.id}, ${Math.round(best.share * 100)}% of corners${best.flip ? ', upside down' : ''})`, flip: best.flip };
    return { why: `its texture coordinates match none of the UV maps saved with this model (best ${Math.round((best ? best.share : 0) * 100)}% of corners): it was painted on another model, or on an export from another project. Open the project it was exported from (Project menu → Open) and apply it there` };
  }
  const when = (m) => (m.at ? `, exported ${new Date(m.at).toLocaleString()}` : '');
  if (fit && maps.length > 1) {
    // an image alone: the map that still fits the most faces, the latest of equals
    let best = null;
    maps.forEach((m, i) => { const n = fit(m); if (!best || n > best.n) best = { m, n, i }; });
    if (best && best.n > 0) return { map: best.m, how: `the saved map that fits the model as it is (${best.m.id}${when(best.m)}, ${best.n} of ${best.m.panels.length} faces${best.i ? `; ${maps.length} maps saved` : ''})`, flip: false };
  }
  return { map: maps[0], how: `the latest map (${maps[0].id}${when(maps[0])})`, flip: false };
}

// How many of a map's faces are on the model now with the same corners and
// edge lengths (to 0.5%): those it can place a painting on.
W.uvMapFit = function (map) {
  let n = 0;
  for (const [pid, , q, len] of map.panels) {
    const P = this.shell.panelById.get(pid);
    if (!P || q.length !== P.verts.length * 2) continue;
    const k = P.verts.length;
    if (Array.isArray(len) && len.length === k && P.verts.some((v, i) => Math.abs(v.distanceTo(P.verts[(i + 1) % k]) * 1000 - len[i]) > Math.max(0.05, 0.005 * len[i]))) continue;
    n++;
  }
  return n;
};

// ------------------------------------------------------- face by face

// Least-squares affine map from points A (2D) to points B: [a, b, c, d, e, f]
// as a canvas matrix (x' = a x + c y + e, y' = b x + d y + f), and the
// largest miss.
export function fitAffine(A, B) {
  const n = A.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const [x, y] of A) { sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const solve = (r) => {
    // Cramer's rule on the 3x3 normal equations
    const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det3(M);
    if (Math.abs(D) < 1e-30) return null;
    const col = (k) => M.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)));
    return [det3(col(0)) / D, det3(col(1)) / D, det3(col(2)) / D];
  };
  let rx = [0, 0, 0], ry = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [x, y] = A[i];
    rx = [rx[0] + x * B[i][0], rx[1] + y * B[i][0], rx[2] + B[i][0]];
    ry = [ry[0] + x * B[i][1], ry[1] + y * B[i][1], ry[2] + B[i][1]];
  }
  const X = solve(rx), Y = solve(ry);
  if (!X || !Y) return null;
  const T = [X[0], Y[0], X[1], Y[1], X[2], Y[2]];
  let miss = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = A[i];
    miss = Math.max(miss, Math.hypot(T[0] * x + T[2] * y + T[4] - B[i][0], T[1] * x + T[3] * y + T[5] - B[i][1]));
  }
  return { T, miss };
}

// Work out each face's painting layer from a kept map. Returns
// { layers: Map(id -> { T, b, d }), applied: [panels], missing: [{ id, no }],
//   changed: [{ panel, why }], unmapped: [panels] }.
W.uvPaintLayers = function (map, { flip = false, imgW = 2048 } = {}) {
  const MM = 1000;
  const out = { layers: new Map(), applied: [], missing: [], changed: [], unmapped: [] };
  const seen = new Set();
  for (const [pid, no, q, len] of map.panels) {
    seen.add(pid);
    const P = this.shell.panelById.get(pid);
    if (!P) { out.missing.push({ id: pid, no }); continue; }
    const n = P.verts.length;
    if (q.length !== n * 2) { out.changed.push({ panel: P, why: `it had ${q.length / 2} corners, now ${n}` }); continue; }
    // the same size? (edge by edge, to 0.5%)
    if (Array.isArray(len) && len.length === n) {
      const now = P.verts.map((v, i) => v.distanceTo(P.verts[(i + 1) % n]) * MM);
      const k = now.findIndex((L, i) => Math.abs(L - len[i]) > Math.max(0.05, 0.005 * len[i]));
      if (k >= 0) { out.changed.push({ panel: P, why: `edge ${k + 1} was ${len[k].toFixed(1)} mm, now ${now[k].toFixed(1)} mm` }); continue; }
    }
    const f = this.artFace(pid);
    if (!f) { out.missing.push({ id: pid, no }); continue; }
    const fr = f.frame;
    const a = this.comp.art.get(pid);
    // corners in the artwork's stored frame (a turned or since-resized drawing keeps its own)
    const st = a ? fr.uv.map(([x, y]) => this.artFromView(a, fr, x, y)) : fr.uv.map(([x, y]) => [x, y]);
    // corners on the image: across from the left, down from the top
    const im = [];
    for (let i = 0; i < q.length; i += 2) im.push([q[i], flip ? q[i + 1] : 1 - q[i + 1]]);
    const fit = fitAffine(im, st);
    const size = Math.max(fr.w, fr.h);
    if (!fit || fit.miss > 0.01 * size) { out.changed.push({ panel: P, why: 'its shape no longer matches its place on the map' }); continue; }
    let s0 = 1, t0 = 1, s1 = 0, t1 = 0;
    for (const [s, t] of im) { s0 = Math.min(s0, s); t0 = Math.min(t0, t); s1 = Math.max(s1, s); t1 = Math.max(t1, t); }
    const T = fit.T;
    const d = Math.min(imgW, 2048) / Math.hypot(T[0], T[1]);
    out.layers.set(pid, { T, b: [s0, t0, s1, t1], d });
    out.applied.push(P);
  }
  for (const P of this.shell.panels) if (!seen.has(P.id)) out.unmapped.push(P);
  return out;
};

// ------------------------------------------------------- the import

// files: File objects (one image, one .zip, or several). Resolves a report:
// { ok, why?, faces, missing, changed, unmapped, map, how, texture, notes }.
W.uvImportFiles = async function (fileList) {
  const raw = [];
  for (const f of fileList) {
    const data = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name) || (data[0] === 0x50 && data[1] === 0x4b)) {
      let inner;
      try { inner = await unzipFiles(data); } catch (e) { return { ok: false, why: `${f.name} could not be read as a .zip (${e && e.message ? e.message : e})` }; }
      for (const x of inner) raw.push(x);
    } else raw.push({ name: f.name, data });
  }
  const names = [...fileList].map((f) => f.name).join(', ');
  const pick = pickFiles(raw);
  if (pick.why) return { ok: false, why: `${names}: ${pick.why}` };
  const ch = chooseMap(this.uvMaps || [], pick.obj, (m) => this.uvMapFit(m));
  if (ch.why) return { ok: false, why: ch.why };
  const img = pick.image;
  const type = sniff(img.data) || typeOf(img.name);
  const dim = imageSize(img.data) || { w: 0, h: 0 };
  const notes = [...pick.notes];
  if (dim.w && dim.h && dim.w !== dim.h) notes.push(`the image is ${dim.w} × ${dim.h}, not square: it is stretched to the map's square`);
  if (dim.w && ch.map.res && dim.w !== ch.map.res) notes.push(`painted at ${dim.w} × ${dim.h} (the map was exported at ${ch.map.res})`);
  const L = this.uvPaintLayers(ch.map, { flip: ch.flip, imgW: dim.w || 2048 });
  if (!L.applied.length) {
    return { ok: false, why: `none of the faces on its UV map can take it: ${L.missing.length ? `${L.missing.length} are no longer on the model` : ''}${L.missing.length && L.changed.length ? ', ' : ''}${L.changed.length ? `${L.changed.length} changed shape or size since the export` : ''}. Open the project as it was saved after the export (Project menu → Open), or Undo back to that shape, then Apply Artwork again`, missing: L.missing, changed: L.changed, unmapped: L.unmapped, map: ch.map };
  }
  let tex;
  try { tex = await texPut(img.data, type, base(img.name)); } catch (e) { return { ok: false, why: `${base(img.name)} is not an image this browser can read (${e && e.message ? e.message : e})` }; }
  if (!tex.stored) notes.push('this browser would not keep the image: it shows until the page is closed');
  // one Undo step
  const before = this.snapshot();
  const ids = [];
  for (const P of L.applied) {
    const lay = L.layers.get(P.id);
    const a = this.artEnsure(P.id);
    a.t = { id: tex.id, T: lay.T, b: lay.b, d: lay.d, m: ch.map.id };
    ids.push(P.id);
  }
  this.pushHistory(before);
  this.artTouch(ids);
  this.app.notify?.();
  return { ok: true, faces: L.applied, missing: L.missing, changed: L.changed, unmapped: L.unmapped, map: ch.map, how: ch.how, texture: { id: tex.id, name: base(img.name), w: tex.w, h: tex.h }, notes };
};
