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

// Keep a map: per panel (by its persistent id) its number, its corners on
// the texture (in the panel's own corner order) and its edge lengths (mm),
// to see later whether the face has changed since.
W.uvKeep = function (layout, id, res, name) {
  const panels = [];
  for (const p of this.shell.panels) {
    const q = layout.uv.get(p);
    if (!q) continue;
    const r = (x) => Math.round(x * 1e7) / 1e7;
    const len = p.verts.map((v, i) => Math.round(v.distanceTo(p.verts[(i + 1) % p.verts.length]) * MM * 1e4) / 1e4);
    panels.push([p.id, p.no, q.flatMap(([u, v]) => [r(u), r(v)]), len]);
  }
  const rec = { id, at: Date.now(), res, name, islands: layout.islands.length, scale: Math.round(layout.scale * 1e9) / 1e9, panels };
  this.uvMaps = [rec, ...(this.uvMaps || []).filter((m) => m.id !== id)].slice(0, KEEP);
  this.changes = (this.changes || 0) + 1;   // (the map is saved with the project: unsaved until then)
  return rec;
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

// ------------------------------------------------------------ the files

const readme = (title, base, res, mapId, layout) => [
  `Paper Fold Studio: ${title}, ready to paint`,
  '',
  `${base}/${base}.obj             the model (millimetres), with its UV map`,
  `${base}/${base}.mtl             its material: white paper, one colour texture`,
  `${base}/${base}_basecolor.png   the texture to paint on: white, ${res} x ${res}`,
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
  '2. In Paper Fold Studio, open this project and choose Import painting from',
  '   the menu (the three lines), then pick that .zip or the painted image.',
  `The UV map (map ${mapId}, ${layout.islands.length} island${layout.islands.length === 1 ? '' : 's'}) is kept with the project: save the project`,
  'before you close the app.',
  '',
].join('\r\n');

// Make the files for the paintable OBJ. opts: { res, mtl, split, title, header, plan }.
// Resolves { ok, layout, blob, fileName, kind: 'zip'|'obj', stats, map } or
// { ok: false, layout } when the map has a problem that stops it.
W.uvExport = async function ({ res = 2048, mtl = true, split = false, title = 'Untitled', header = [], plan = null } = {}) {
  if (!UV_RES.includes(res)) res = 2048;
  const layout = this.uvPlan({ res, split, plan });
  if (layout.blocked) return { ok: false, layout };
  const base = safeName(title);
  const mapId = newMapId();
  const files = mtl ? { obj: `${base}.obj`, mtl: `${base}.mtl`, tex: `${base}_basecolor.png` } : null;
  const r = paintableOBJ(this.shell.panels, layout, { name: base, files, mapId, header: [...header, `${this.shell.panels.length} panels, texture ${res} x ${res}`] });
  let blob, fileName, kind;
  if (mtl) {
    const png = await solidPNG(res, res, [255, 255, 255], crc32);
    const svg = uvLayoutSVG(layout, { px: 1024, title: `${title}: UV map ${mapId}` });
    blob = zipFiles([
      { name: `${base}/${files.obj}`, data: r.obj },
      { name: `${base}/${files.mtl}`, data: r.mtl },
      { name: `${base}/${files.tex}`, data: png },
      { name: `${base}_UV_layout.svg`, data: svg },
      { name: 'README.txt', data: readme(title, base, res, mapId, layout) },
    ]);
    fileName = `${base}_paintable.zip`;
    kind = 'zip';
    r.pngBytes = png.length;
  } else {
    blob = new Blob([r.obj], { type: 'model/obj' });
    fileName = `${base}_paintable.obj`;
    kind = 'obj';
  }
  const map = this.uvKeep(layout, mapId, res, base);
  this.app.notify?.();
  return { ok: true, layout, blob, fileName, kind, stats: r, map, obj: r.obj, mtl: r.mtl, gapPx: UV_GAP_PX * res / 2048 };
};
