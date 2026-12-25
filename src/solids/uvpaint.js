// OBJ – Paintable / UV Mapped, in the workspace: the checked UV map, the
// files (OBJ, MTL, a white texture, a picture of the map), and the map kept
// with the project so a painted texture can be brought back (uvtex.js).
//
// The kept maps live beside the composition, like the view turn: they are
// saved with the project (gallery, backup, project file) but are not part of
// Undo, so undoing a change never forgets the map a painting was made on.
// The last few exports are kept (a texture names its map; otherwise the
// latest is used).

import { SolidsWorkspace } from './workspace.js';
import { uvLayout, uvCheck, facingPairs, paintableOBJ, solidPNG, uvLayoutSVG, UV_RES, UV_GAP_PX } from './uvmap.js';
import { zipFiles, crc32 } from '../zip.js';
import { fileBase } from './netprint.js';
import { projects } from './projects.js';
import { texGet, decodeImage } from './texstore.js';
import { usdzLayer, usdzPackage, pngFromRGBA, pngWhite } from './usdz.js';

const W = SolidsWorkspace.prototype;
const KEEP = 8;
const MM = 1000;

// A file name that every painting app reads (no spaces or odd characters).
export function safeName(name) {
  const b = fileBase(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_').replace(/[^A-Za-z0-9_.-]+/g, '').replace(/^[._-]+/, '').replace(/[._-]+$/, '');
  return (b || 'model').slice(0, 60);
}

const newMapId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (x) => x.toString(16).padStart(2, '0')).join('');

// ------------------------------------------------- the maps kept with a project

const full0 = W.fullSnapshot;
W.fullSnapshot = function () {
  const s = full0.call(this);
  if (this.uvMaps && this.uvMaps.length) s.uvmaps = this.uvMaps.map((m) => ({ ...m }));
  return s;
};

const okMap = (m) => m && typeof m.id === 'string' && Array.isArray(m.panels) && m.panels.every((x) => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[2]) && x[2].every(Number.isFinite));
const loadData0 = W.loadData;
W.loadData = function (data, verb) {
  const ok = loadData0.call(this, data, verb);
  if (ok) this.uvMaps = Array.isArray(data.uvmaps) ? data.uvmaps.filter(okMap).slice(0, KEEP) : [];
  return ok;
};

const newProject0 = W.newProject;
W.newProject = function (...a) {
  this.uvMaps = [];
  return newProject0.apply(this, a);
};

// The map a texture was painted on: by its id, else the latest.
W.uvMapFor = function (id = null) {
  const list = this.uvMaps || [];
  return (id && list.find((m) => m.id === id)) || (id ? null : list[0] || null);
};

// A map's record: per panel (by its persistent id) its number, its corners
// on the texture (in the panel's own corner order) and its edge lengths (mm),
// to see later whether the face has changed since.
W.uvRecord = function (layout) {
  const panels = [];
  for (const p of this.shell.panels) {
    const q = layout.uv.get(p);
    if (!q) continue;
    const r = (x) => Math.round(x * 1e7) / 1e7;
    const len = p.verts.map((v, i) => Math.round(v.distanceTo(p.verts[(i + 1) % p.verts.length]) * MM * 1e4) / 1e4);
    panels.push([p.id, p.no, q.flatMap(([u, v]) => [r(u), r(v)]), len]);
  }
  return panels;
};

// A kept map with the same faces in the same places (an export of the same
// model again): its painting fits this export too, so it keeps its id.
const sameMap = (m, panels) => m.panels.length === panels.length && m.panels.every((x, i) => {
  const y = panels[i];
  return x[0] === y[0] && x[2].length === y[2].length && x[2].every((v, k) => Math.abs(v - y[2][k]) < 2e-6)
    && Array.isArray(x[3]) && x[3].length === y[3].length && x[3].every((v, k) => Math.abs(v - y[3][k]) < 1e-3);
});
W.uvSameMap = function (panels) { return (this.uvMaps || []).find((m) => sameMap(m, panels)) || null; };

// Keep a map with the project. A project saved in the Studio with nothing
// else unsaved keeps it in its saved copy straight away (so the map is there
// when it is opened again to apply the painted texture); otherwise it is
// saved with the project's next Save. Returns the record, with .saved.
W.uvKeep = function (layout, id, res, name, panels = null) {
  const list = panels || this.uvRecord(layout);
  const rec = { id, at: Date.now(), res, name, islands: layout.islands.length, scale: Math.round(layout.scale * 1e9) / 1e9, panels: list };
  const clean = !this.isDirty();
  this.uvMaps = [rec, ...(this.uvMaps || []).filter((m) => m.id !== id)].slice(0, KEEP);
  this.changes = (this.changes || 0) + 1;
  const pr = this.project;
  let saved = false;
  if (clean && pr && pr.id) {
    saved = projects.setMaps(pr.id, this.uvMaps.map((m) => ({ ...m })));
    if (saved) pr.savedChanges = this.changes;
  }
  // (the same map exported again: its saved copy may hold it already)
  if (!saved && pr && pr.id) {
    const e = projects.get(pr.id);
    saved = !!(e && e.data && Array.isArray(e.data.uvmaps) && e.data.uvmaps.some((m) => m.id === id));
  }
  return { ...rec, saved, project: pr && pr.id ? pr.name : null };
};

// Show faces the UV check named: lit red with their numbers (focusIds), the
// view turned to look at their outer side (the camera moves, the model does
// not), so a face on the far side or inside a corner can be seen.
W.showFaces = function (ids) {
  this.focusIds(ids);
  const app = this.app, a = app && app.camAnim;
  if (!a) return;
  const set = new Set(ids);
  const g = this.shellGroup;
  g.updateMatrixWorld(true);
  const ns = this.shell.panels.filter((p) => set.has(p.id)).map((p) => this.shell.worldNormal(p).transformDirection(g.matrixWorld).normalize());
  if (!ns.length) return;
  const cur = a.toPos.clone().sub(a.toTarget);
  const d = cur.length();
  cur.normalize();
  const up = cur.clone().set(0, 1, 0);
  // (the direction that shows most of them, lifted a little, else as it is)
  const cands = [cur, ...ns.map((n) => n.clone().addScaledVector(up, 0.45).normalize()), ns.reduce((s, n) => s.add(n), cur.clone().set(0, 0, 0)).addScaledVector(up, 0.45).normalize()];
  const score = (c) => ns.reduce((s, n) => s + Math.max(0, n.dot(c)), 0) + (c === cur ? 0.15 : 0);
  let best = cur;
  for (const c of cands) if (Number.isFinite(c.x) && score(c) > score(best) + 1e-6) best = c;
  if (best !== cur) a.toPos = a.toTarget.clone().addScaledVector(best, d);
};

// ------------------------------------------------------------ the map

// The UV map for the model as it is now, checked. opts: { res, split, plan }.
// Returns the layout with .problems (block: true stops the export) and .blocked.
W.uvPlan = function ({ res = 2048, split = false, plan = null } = {}) {
  const sh = this.shell;
  if (!sh.panels.length) return { ok: false, blocked: true, problems: [{ kind: 'empty', block: true, panels: [], text: 'There is nothing on the table to export yet.' }] };
  let pl = plan;
  if (!pl) { try { pl = this.netPlan(); } catch (e) { pl = { error: `The net could not be worked out (${e && e.message ? e.message : e}).` }; } }
  const layout = uvLayout(pl, { split });
  if (layout.ok) {
    uvCheck(layout, sh.panels, res);
    const objOf = new Map();
    sh.pieces().forEach((c, k) => { for (const p of c) objOf.set(p, k); });
    const pairs = facingPairs(sh.panels, (p) => objOf.get(p), this.edgeLen * 1e-4);
    if (pairs.length) {
      layout.problems.push({
        kind: 'facing', block: false, panels: [...new Set(pairs.flat())],
        text: `${pairs.map(([a, b]) => `P${a.no} and P${b.no}`).join(', ')} lie face to face: separate objects that touch but are not joined. Both faces are in the file, one hidden behind the other. Join them with Cut & Join for one paintable surface.`,
      });
    }
  }
  layout.blocked = !layout.ok || layout.problems.some((x) => x.block);
  return layout;
};

// ------------------------------------------------------------ the texture

const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];

// The affine map taking the first three points of A onto those of B (canvas
// matrix), least squares over all of them.
function affine(A, B) {
  const n = A.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const [x, y] of A) { sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det3(M);
  if (Math.abs(D) < 1e-30) return null;
  const solve = (r) => [0, 1, 2].map((k) => det3(M.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)))) / D);
  const rx = [0, 0, 0], ry = [0, 0, 0];
  A.forEach(([x, y], i) => { rx[0] += x * B[i][0]; rx[1] += y * B[i][0]; rx[2] += B[i][0]; ry[0] += x * B[i][1]; ry[1] += y * B[i][1]; ry[2] += B[i][1]; });
  const X = solve(rx), Y = solve(ry);
  return [X[0], Y[0], X[1], Y[1], X[2], Y[2]];
}

// A polygon grown by d (pixels) on every side (mitred, the mitre limited).
function grow(P, d) {
  const n = P.length;
  let a2 = 0;
  for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const sg = a2 > 0 ? -1 : 1;   // (outward normal side for this winding, y down)
  const nrm = (p, q) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [sg * (q[1] - p[1]) / L, -sg * (q[0] - p[0]) / L]; };
  return P.map((p, i) => {
    const a = nrm(P[(i - 1 + n) % n], p), b = nrm(p, P[(i + 1) % n]);
    const m = [a[0] + b[0], a[1] + b[1]];
    const c = 1 + a[0] * b[0] + a[1] * b[1];
    const k = c > 0.25 ? 2 / c : 8;
    return [p[0] + (m[0] * d * k) / 2, p[1] + (m[1] * d * k) / 2];
  });
}

// The colour texture with the artwork now on the model: each face's artwork
// drawn into the face's place on the map (the reverse of Apply Artwork, so a
// painting brought back from Procreate goes out again as it came in), on
// white paper. Resolves { png, w, faces, missing } or null when nothing on
// the model is painted; with pixels, { rgba, w, faces, missing } (the
// canvas's own pixels, for a PNG made without its alpha).
W.uvBakeTexture = async function (layout, res, { pixels = false } = {}) {
  const art = this.comp.art;
  const items = [];
  for (const p of this.shell.panels) {
    const q = layout.uv.get(p);
    if (!q) continue;
    const f = this.artFace(p.id);
    if (!f) continue;
    const a = art.get(p.id);
    items.push({ p, a: this.artEmpty(a) ? null : a, fr: f.frame, im: q.map(([u, v]) => [u * res, (1 - v) * res]) });
  }
  if (!items.some((it) => it.a)) return null;
  // the paintings brought back, decoded at the texture's own size
  const paintings = new Map(), missing = [];
  for (const it of items) {
    const t = it.a && it.a.t;
    if (!t || paintings.has(t.id)) continue;
    let d = null;
    try { const r = await texGet(t.id); if (r && r.blob) d = await decodeImage(r.blob, res); } catch { d = null; }
    paintings.set(t.id, d);
    if (!d) missing.push(t.id);
  }
  for (const [k, v] of [...paintings]) if (!v) paintings.delete(k);
  const cv = document.createElement('canvas');
  cv.width = res; cv.height = res;
  const cx = cv.getContext('2d');
  if (!cx) throw new Error(`this browser could not make a ${res} × ${res} picture`);
  cx.fillStyle = '#ffffff';
  cx.fillRect(0, 0, res, res);
  const k = layout.scale * res * MM;          // texels per metre of the model
  const bleed = Math.max(2, Math.round(res / 1024));
  const path = (P) => { cx.beginPath(); P.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y))); cx.closePath(); };
  const draw = (it, clip, white) => {
    cx.save();
    path(clip);
    cx.clip();
    if (white) { cx.fillStyle = '#ffffff'; cx.fill(); }
    if (it.a) {
      const fr = it.fr;
      const m = (bleed + 3) / k;
      const kk = Math.min(k, 8192 / Math.max(fr.w + 2 * m, fr.h + 2 * m));
      const w = Math.max(1, Math.ceil((fr.w + 2 * m) * kk)), h = Math.max(1, Math.ceil((fr.h + 2 * m) * kk));
      const ic = document.createElement('canvas');
      ic.width = w; ic.height = h;
      const VP = [kk, 0, 0, -kk, -(fr.u0 - m) * kk, (fr.v1 + m) * kk];
      this.artPaint(ic.getContext('2d'), it.a, fr, VP, { paintings });
      const G = affine(fr.uv, it.im);
      if (G) {
        cx.setTransform(...mul(G, [1 / kk, 0, 0, -1 / kk, fr.u0 - m, fr.v1 + m]));
        cx.imageSmoothingEnabled = true;
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(ic, 0, 0);
      }
      ic.width = 0; ic.height = 0;
    }
    cx.restore();
  };
  // first a little past each painted face's outline (so the colour runs on
  // under the edge where a painting app samples between pixels), then every
  // face within its own outline: white where it is not painted
  for (const it of items) if (it.a) draw(it, grow(it.im, bleed), false);
  for (const it of items) draw(it, it.im, true);
  if (pixels) {
    const d = cx.getImageData(0, 0, res, res).data;
    cv.width = 0; cv.height = 0;
    return { rgba: d, w: res, faces: items.filter((it) => it.a).length, missing };
  }
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  cv.width = 0; cv.height = 0;
  if (!blob) throw new Error(`this browser could not save a ${res} × ${res} picture`);
  return { png: new Uint8Array(await blob.arrayBuffer()), w: res, faces: items.filter((it) => it.a).length, missing };
};

// ------------------------------------------------------------ the files

const readme = (title, base, res, mapId, layout, painted) => [
  `Paper Fold Studio: ${title}, ready to paint`,
  '',
  `${base}/${base}.obj             the model (millimetres), with its UV map`,
  `${base}/${base}.mtl             its material: white paper, one colour texture`,
  `${base}/${base}_basecolor.png   the texture to paint on, ${res} x ${res}: ${painted ? 'with the artwork already on the model' : 'white'}`,
  `${base}_UV_layout.svg   where each face (P1, P2, ...) lies on the texture`,
  '',
  'To paint it in Procreate on iPad:',
  '1. In Files, tap this .zip to unzip it.',
  `2. Drag the folder "${base}" from Files into Procreate's Gallery. Procreate`,
  '   reads the model, its material and the white texture together.',
  '3. Paint. Each face has its own place on the texture, laid out like the',
  '   paper net: faces joined by a fold stay together, so a stroke across a',
  '   fold runs on unbroken; across a cut edge it continues on another island.',
  '',
  'To bring the painting back to Paper Fold Studio:',
  '1. In Procreate, share the painted model as OBJ (or save its colour',
  '   texture as an image).',
  '2. In Paper Fold Studio, open this project (menu, the three lines: Open),',
  '   choose Apply Artwork from the menu and pick the painted PNG (or the .zip).',
  `The UV map (map ${mapId}, ${layout.islands.length} island${layout.islands.length === 1 ? '' : 's'}) is kept with the project. If the project was`,
  'not saved in the Studio when you exported, save it before you close the app.',
  '',
].join('\r\n');

// Make the files for the paint-ready OBJ. opts: { res, mtl, split, title, header, plan }.
// Resolves { ok, layout, blob, fileName, kind: 'zip'|'obj', stats, map, painted } or
// { ok: false, layout } when the map has a problem that stops it.
W.uvExport = async function ({ res = 4096, mtl = true, split = false, title = 'Untitled', header = [], plan = null } = {}) {
  if (!UV_RES.includes(res)) res = 4096;
  const layout = this.uvPlan({ res, split, plan });
  if (layout.blocked) return { ok: false, layout };
  const base = safeName(title);
  // (the same model exported again keeps its map's id: a painting made on
  // either export applies to it)
  const panels = this.uvRecord(layout);
  const same = this.uvSameMap(panels);
  const mapId = same ? same.id : newMapId();
  const files = mtl ? { obj: `${base}.obj`, mtl: `${base}.mtl`, tex: `${base}_basecolor.png` } : null;
  const r = paintableOBJ(this.shell.panels, layout, { name: base, files, mapId, header: [...header, `${this.shell.panels.length} panels, texture ${res} x ${res}`] });
  let blob, fileName, kind, painted = null, texRes = res;
  if (mtl) {
    let png = null;
    try { painted = await this.uvBakeTexture(layout, res); } catch (e) {
      // (a phone may not make a picture this large: the same texture at 2048)
      if (res > 2048) { texRes = 2048; painted = await this.uvBakeTexture(layout, 2048); } else throw e;
    }
    png = painted ? painted.png : await solidPNG(texRes, texRes, [255, 255, 255], crc32);
    const svg = uvLayoutSVG(layout, { px: 1024, title: `${title}: UV map ${mapId}` });
    blob = zipFiles([
      { name: `${base}/${files.obj}`, data: r.obj },
      { name: `${base}/${files.mtl}`, data: r.mtl },
      { name: `${base}/${files.tex}`, data: png },
      { name: `${base}_UV_layout.svg`, data: svg },
      { name: 'README.txt', data: readme(title, base, texRes, mapId, layout, !!painted) },
    ]);
    fileName = `${base}_paint-ready.zip`;
    kind = 'zip';
    r.pngBytes = png.length;
    r.png = png;
  } else {
    blob = new Blob([r.obj], { type: 'model/obj' });
    fileName = `${base}_paint-ready.obj`;
    kind = 'obj';
  }
  const map = this.uvKeep(layout, mapId, res, base, panels);
  this.app.notify?.();
  return { ok: true, layout, blob, fileName, kind, stats: r, map, obj: r.obj, mtl: r.mtl, gapPx: UV_GAP_PX * res / 2048, painted: painted ? { faces: painted.faces, missing: painted.missing } : null, texRes, reused: !!same };
};

// ------------------------------------------------------------ GLB

// GLB · View in 3D/VR: the colours and artwork as one texture on the net's
// UV map (cut where the net would overlap itself). Resolves { png, uv, res,
// faces, missing, split } or null when nothing is painted; { blocked } when
// no map can be made.
W.glbTexture = async function ({ res = 4096, plan = null } = {}) {
  if (!UV_RES.includes(res)) res = 4096;
  let layout = this.uvPlan({ res, split: false, plan });
  let split = false;
  if (layout.blocked) { layout = this.uvPlan({ res, split: true, plan }); split = true; }
  if (layout.blocked) return { blocked: true, problems: layout.problems || [] };
  let painted = null, texRes = res;
  try { painted = await this.uvBakeTexture(layout, res); } catch (e) {
    if (res > 2048) { texRes = 2048; painted = await this.uvBakeTexture(layout, 2048); } else throw e;
  }
  if (!painted) return null;
  return { png: painted.png, uv: layout.uv, res: texRes, faces: painted.faces, missing: painted.missing, split, islands: layout.islands.length };
};

// ------------------------------------------------------------ USDZ

// USDZ · Paint in Procreate: the same checked map, model and texture as the
// paint-ready OBJ, as one .usdz (usdz.js). opts: { res, split, title, header,
// plan }. Resolves { ok, layout, blob, fileName, kind: 'usdz', stats, map,
// painted, texRes, usda, png, entries } or { ok: false, layout }.
W.usdzExport = async function ({ res = 4096, split = false, title = 'Untitled', header = [], plan = null } = {}) {
  if (!UV_RES.includes(res)) res = 4096;
  const layout = this.uvPlan({ res, split, plan });
  if (layout.blocked) return { ok: false, layout };
  const base = safeName(title);
  const panels = this.uvRecord(layout);
  const same = this.uvSameMap(panels);
  const mapId = same ? same.id : newMapId();
  const tex = `textures/${base}_basecolor.png`;
  let painted = null, texRes = res;
  try { painted = await this.uvBakeTexture(layout, res, { pixels: true }); } catch (e) {
    // (a phone may not make a picture this large: the same texture at 2048)
    if (res > 2048) { texRes = 2048; painted = await this.uvBakeTexture(layout, 2048, { pixels: true }); } else throw e;
  }
  const png = painted ? await pngFromRGBA(painted.rgba, texRes, texRes, crc32) : await pngWhite(texRes, texRes, crc32);
  if (painted) painted.rgba = null;
  const r = usdzLayer(this.shell.panels, layout, { name: base, tex, mapId, title, header: [...header, `${this.shell.panels.length} panels, texture ${texRes} x ${texRes}`] });
  const entries = [{ name: `${base}.usda`, data: r.usda }, { name: tex, data: png }];
  const bytes = usdzPackage(entries, crc32);
  const blob = new Blob([bytes], { type: 'model/vnd.usdz+zip' });
  const map = this.uvKeep(layout, mapId, texRes, base, panels);
  this.app.notify?.();
  r.pngBytes = png.length;
  return { ok: true, layout, blob, fileName: `${base}.usdz`, kind: 'usdz', stats: r, map, usda: r.usda, png, entries: entries.map((e) => e.name), painted: painted ? { faces: painted.faces, missing: painted.missing } : null, texRes, reused: !!same, gapPx: UV_GAP_PX * texRes / 2048 };
};
