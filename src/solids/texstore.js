// Painted textures: an image brought back from a painting app (Import
// painting), kept in this browser's IndexedDB rather than in the project.
// A project names its painting by id (a checksum of the file and its size),
// so it stays small enough for the Studio's storage, and two faces, two
// projects or an Undo step that use the same painting share one copy.
//
// In memory each painting is decoded once, at most TEX_SIDE pixels along its
// longer side, and drawn from there into the faces' own textures (art.js).

import { crc32 } from '../zip.js';

const DB = 'paper-fold-studio.textures', STORE = 'images';
export const TEX_SIDE = 2048;

let dbp = null;
const openDB = () => dbp || (dbp = new Promise((res, rej) => {
  if (typeof indexedDB === 'undefined') { rej(new Error('no IndexedDB')); return; }
  const rq = indexedDB.open(DB, 1);
  rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE); };
  rq.onsuccess = () => res(rq.result);
  rq.onerror = () => { dbp = null; rej(rq.error); };
}));
const idb = (mode, fn) => openDB().then((db) => new Promise((res, rej) => {
  const tx = db.transaction(STORE, mode);
  const rq = fn(tx.objectStore(STORE));
  tx.oncomplete = () => res(rq ? rq.result : undefined);
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error);
}));

export const texIdOf = (u8) => `t${crc32(u8).toString(16).padStart(8, '0')}${u8.length.toString(16)}`;
export const texIdOk = (id) => typeof id === 'string' && /^t[0-9a-f]{8}[0-9a-f]{1,10}$/.test(id);

// id -> { state: 'loading' | 'ready' | 'missing' | 'error', img, w, h }
const mem = new Map();
const listeners = new Set();
export const texOnChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = (id) => { for (const fn of listeners) { try { fn(id); } catch { /* a listener's fault is its own */ } } };

// Decode an image file, at most `side` pixels along its longer side.
// Resolves { img (drawable), w, h, fullW, fullH } or throws.
export async function decodeImage(blob, side = TEX_SIDE) {
  let src = null, fw = 0, fh = 0;
  if (typeof createImageBitmap === 'function') {
    try { src = await createImageBitmap(blob); fw = src.width; fh = src.height; } catch { src = null; }
  }
  if (!src) {
    const url = URL.createObjectURL(blob);
    try {
      src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('not an image this browser can read')); im.src = url; });
      fw = src.naturalWidth; fh = src.naturalHeight;
    } finally { URL.revokeObjectURL(url); }
  }
  if (!fw || !fh) throw new Error('an empty image');
  const k = Math.min(1, side / Math.max(fw, fh));
  if (k >= 1) return { img: src, w: fw, h: fh, fullW: fw, fullH: fh };
  const w = Math.max(1, Math.round(fw * k)), h = Math.max(1, Math.round(fh * k));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d');
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, 0, 0, w, h);
  if (src.close) src.close();
  return { img: cv, w, h, fullW: fw, fullH: fh };
}

// Keep a painting (bytes of a PNG or JPEG file). Resolves { id, w, h, stored }
// (stored false: this browser would not keep it, so it lasts this visit only).
export async function texPut(u8, type, name = '') {
  const id = texIdOf(u8);
  const blob = new Blob([u8], { type: type || 'image/png' });
  const d = await decodeImage(blob);
  mem.set(id, { state: 'ready', img: d.img, w: d.w, h: d.h });
  let stored = true;
  try { await idb('readwrite', (st) => st.put({ blob, type: blob.type, w: d.fullW, h: d.fullH, name, at: Date.now() }, id)); } catch { stored = false; }
  tell(id);
  return { id, w: d.fullW, h: d.fullH, stored };
}

// The stored file of a painting ({ blob, type, w, h, name, at }), or null.
export async function texGet(id) {
  try { return (await idb('readonly', (st) => st.get(id))) || null; } catch { return null; }
}

// Put a painting back from a backup (its record as texGet gave it).
export async function texRestore(id, rec) {
  if (!texIdOk(id) || !rec || !rec.blob) return false;
  try { await idb('readwrite', (st) => st.put(rec, id)); } catch { return false; }
  if (mem.get(id)?.state !== 'ready') { mem.delete(id); texImage(id); }
  return true;
}

export const texState = (id) => mem.get(id)?.state || 'none';

// The painting, ready to draw ({ img, w, h }), or null while it loads (or if
// it is not in this browser): the first call starts the load, and listeners
// hear the id once it is ready.
export function texImage(id) {
  const m = mem.get(id);
  if (m) return m.state === 'ready' ? m : null;
  const rec = { state: 'loading', img: null, w: 0, h: 0 };
  mem.set(id, rec);
  (async () => {
    const r = await texGet(id);
    if (!r || !r.blob) { rec.state = 'missing'; tell(id); return; }
    try { const d = await decodeImage(r.blob); Object.assign(rec, { state: 'ready', img: d.img, w: d.w, h: d.h }); } catch { rec.state = 'error'; }
    tell(id);
  })();
  return null;
}

// Every painting id this browser keeps.
export async function texIds() {
  try { return (await idb('readonly', (st) => st.getAllKeys())) || []; } catch { return []; }
}
