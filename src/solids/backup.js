// Project backup: one .json file holding every project in this browser's
// gallery (projects.js) with its geometry, artwork, layout and thumbnail,
// and the timelapse record kept with it (timelapse.js, IndexedDB).
//
//   { app: 'paper-fold-studio', kind: 'backup', v: 1, made, build,
//     projects: [{ id, name, savedAt, summary, thumb, thumbV, data,
//                  timelapse }],
//     paintings: { id: { type, w, h, name, b64 } } }
//
// A painting (Import painting) is kept in IndexedDB by id (texstore.js),
// not in the project: each one a project's faces use is written once.
//
// A timelapse record holds typed arrays and shares objects between samples;
// it is written as a small graph (pack/unpack) so both survive JSON.
//
// Restore puts the projects back in the gallery. A project that is already
// there, unchanged, is skipped; any other clash keeps both copies (the
// restored one gets a new id, and "(restored)" after a name in use).
// Older single-project .json files (Export → Project in earlier versions)
// are accepted too.

import { projects, describe } from './projects.js';
import { tlRecordGet, tlRecordPut } from './timelapse.js';
import { texGet, texRestore, texIdOk } from './texstore.js';

const TYPED = { Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array };

function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b) {
  const s = atob(b);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

// A value with typed arrays and shared objects → plain JSON data.
export function pack(root) {
  const seen = new Map();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return;
    const n = seen.get(v) || 0;
    seen.set(v, n + 1);
    if (n || ArrayBuffer.isView(v)) return;
    if (v instanceof Map) { for (const [k, x] of v) { walk(k); walk(x); } return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    for (const k of Object.keys(v)) walk(v[k]);
  };
  walk(root);
  const refs = [], at = new Map();
  const enc = (v) => {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'number' && !Number.isFinite(v)) return { $n: String(v) };
      return v === undefined ? null : v;
    }
    const shared = seen.get(v) > 1;
    if (shared && at.has(v)) return { $r: at.get(v) };
    let i = -1;
    if (shared) { i = refs.length; at.set(v, i); refs.push(null); }
    let out;
    if (ArrayBuffer.isView(v)) out = { $t: TYPED[v.constructor.name] ? v.constructor.name : 'Uint8Array', b: toB64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    else if (v instanceof Map) out = { $m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
    else if (Array.isArray(v)) out = v.map(enc);
    else { out = {}; for (const k of Object.keys(v)) if (v[k] !== undefined && typeof v[k] !== 'function') out[k] = enc(v[k]); }
    if (shared) { refs[i] = out; return { $r: i }; }
    return out;
  };
  const r = enc(root);
  return { $g: 1, refs, root: r };
}

export function unpack(g) {
  if (!g || g.$g !== 1) return g;
  const memo = new Array(g.refs.length);
  const special = (v) => v && typeof v === 'object' && !Array.isArray(v) && ('$t' in v || '$n' in v || '$m' in v || '$r' in v);
  const dec = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    if ('$r' in v) return ref(v.$r);
    if ('$n' in v) return Number(v.$n);
    if ('$t' in v) { const C = TYPED[v.$t] || Uint8Array; const u8 = fromB64(v.b); return new C(u8.buffer, 0, u8.byteLength / C.BYTES_PER_ELEMENT); }
    if ('$m' in v) return new Map(v.$m.map(([k, x]) => [dec(k), dec(x)]));
    const o = {};
    for (const k of Object.keys(v)) o[k] = dec(v[k]);
    return o;
  };
  const ref = (i) => {
    if (memo[i] !== undefined) return memo[i];
    const raw = g.refs[i];
    if (Array.isArray(raw)) { const a = []; memo[i] = a; for (const x of raw) a.push(dec(x)); return a; }
    if (raw && typeof raw === 'object' && !special(raw)) { const o = {}; memo[i] = o; for (const k of Object.keys(raw)) o[k] = dec(raw[k]); return o; }
    memo[i] = dec(raw);
    return memo[i];
  };
  return dec(g.root);
}

// The painting ids a project's faces use.
export function paintingIds(data) {
  const ids = new Set();
  const art = data && data.comp && data.comp.art;
  if (Array.isArray(art)) for (const x of art) { const t = Array.isArray(x) && x[1] && x[1].t; if (t && texIdOk(t.id)) ids.add(t.id); }
  return ids;
}

// Every project in the gallery, with its timelapse record and its paintings.
export async function makeBackup(build = '') {
  const list = projects.list();
  const out = [];
  const want = new Set();
  for (const e of list) {
    let rec = null;
    try { rec = await tlRecordGet(e.id); } catch { rec = null; }
    out.push({ id: e.id, name: e.name, savedAt: e.savedAt, summary: e.summary || '', thumb: e.thumb || null, thumbV: e.thumbV || 0, data: e.data, timelapse: rec ? pack(rec) : null });
    for (const id of paintingIds(e.data)) want.add(id);
  }
  const paintings = {};
  let missing = 0;
  for (const id of want) {
    const r = await texGet(id);
    if (!r || !r.blob) { missing++; continue; }
    paintings[id] = { type: r.type || r.blob.type || 'image/png', w: r.w || 0, h: r.h || 0, name: r.name || '', b64: toB64(new Uint8Array(await r.blob.arrayBuffer())) };
  }
  return {
    app: 'paper-fold-studio', kind: 'backup', v: 1, made: new Date().toISOString(), build,
    count: out.length, timelapses: out.filter((p) => p.timelapse).length,
    paintingCount: Object.keys(paintings).length, ...(missing ? { paintingsMissing: missing } : {}),
    projects: out,
    paintings,
  };
}

const isProjectData = (d) => !!(d && d.comp && Array.isArray(d.comp.solids));

// What a chosen file holds: a backup, one older project, or neither.
export function readBackup(obj, fileName = 'Restored') {
  if (obj && obj.kind === 'backup' && Array.isArray(obj.projects)) {
    const items = obj.projects.filter((p) => p && isProjectData(p.data));
    const paintings = obj.paintings && typeof obj.paintings === 'object' ? obj.paintings : null;
    return { kind: 'backup', items, skipped: obj.projects.length - items.length, paintings };
  }
  if (isProjectData(obj)) {
    const name = String(fileName).replace(/\.json$/i, '') || 'Restored';
    return { kind: 'project', items: [{ id: null, name, savedAt: Date.now(), summary: describe(obj), thumb: null, data: obj, timelapse: null }], skipped: 0 };
  }
  return null;
}

const sameData = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };

// Put the paintings of a backup back in this browser (every one, so a
// project already here gets back a painting the browser has since lost).
export async function restorePaintings(paintings) {
  let n = 0;
  if (!paintings) return n;
  for (const [id, p] of Object.entries(paintings)) {
    if (!texIdOk(id) || !p || typeof p.b64 !== 'string') continue;
    try {
      const u8 = fromB64(p.b64);
      const type = /^image\/(png|jpeg)$/.test(p.type) ? p.type : 'image/png';
      if (await texRestore(id, { blob: new Blob([u8], { type }), type, w: p.w || 0, h: p.h || 0, name: String(p.name || '').slice(0, 120), at: Date.now() })) n++;
    } catch { /* that painting is left out */ }
  }
  return n;
}

// Put the projects back in the gallery. Returns { added, same, renamed,
// timelapses, failed } or null when the browser storage refused them.
export async function restoreBackup(items, paintings = null) {
  const have = projects.list();
  const byId = new Map(have.map((p) => [p.id, p]));
  const names = new Set(have.map((p) => p.name));
  const todo = [], same = [];
  let renamed = 0;
  for (const it of items) {
    const old = it.id && byId.get(it.id);
    if (old && old.savedAt === it.savedAt && sameData(old.data, it.data)) { same.push(old); continue; }
    let name = it.name || 'Untitled';
    if (names.has(name)) {
      const base = `${name} (restored)`;
      name = base;
      for (let k = 2; names.has(name); k++) name = `${base.slice(0, -1)} ${k})`;
      renamed++;
    }
    names.add(name);
    todo.push({ ...it, name });
  }
  const stored = todo.length ? projects.addAll(todo) : [];
  if (!stored) return null;
  let timelapses = 0;
  for (let i = 0; i < stored.length; i++) {
    const t = todo[i].timelapse;
    if (!t) continue;
    try {
      const rec = unpack(t);
      if (rec && Array.isArray(rec.samples) && (await tlRecordPut(stored[i].id, rec))) timelapses++;
    } catch { /* the project is restored without its timelapse */ }
  }
  const restoredPaintings = await restorePaintings(paintings);
  return { added: stored, same, renamed, timelapses, paintings: restoredPaintings };
}
