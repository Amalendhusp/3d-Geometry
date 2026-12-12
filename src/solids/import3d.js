// Editable imports: an OBJ or GLB file becomes a form of panels you can
// work on like any other. Each polygon face becomes a panel (triangles that
// lie in one plane next to each other are merged back into one face, as our
// own GLB export splits faces into triangles). Faces that share a whole edge
// are joined there; Solid keeps the form as it is, Shape unfolds it along a
// default set of hinges. Sizes: OBJ files that say "millimetres" in a
// comment are read in mm, others in metres, like GLB. The form is set down
// beside what is already in the workspace, one Undo step.
// (SVG nets are checked but not turned into panels yet.)

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

export function objPolys(text) {
  const v = [], polys = [];
  const unit = /^#.*\bmillimet/im.test(text) ? 0.001 : 1;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('v ')) { const [x, y, z] = t.slice(2).trim().split(/\s+/).map(Number); v.push(new THREE.Vector3(x, y, z).multiplyScalar(unit)); }
    else if (t.startsWith('f ')) {
      const ix = t.slice(2).trim().split(/\s+/).map((s) => parseInt(s.split('/')[0], 10)).map((i) => (i < 0 ? v.length + i : i - 1));
      if (ix.length >= 3 && ix.every((i) => i >= 0 && i < v.length)) polys.push(ix.map((i) => v[i].clone()));
    }
  }
  return polys;
}

function glbTris(bytes) {
  return new Promise((res, rej) => {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    new GLTFLoader().parse(buf, '', (g) => {
      const tris = [];
      g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry, pos = geo.attributes.position, idx = geo.index;
        const n = idx ? idx.count : pos.count;
        const at = (k) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(o.matrixWorld);
        for (let k = 0; k + 2 < n; k += 3) tris.push([at(k), at(k + 1), at(k + 2)]);
      });
      res(tris);
    }, rej);
  });
}

// Triangles in one plane that share edges, merged into polygons (by their
// outline). A region whose outline is not one simple loop stays as triangles.
function mergeCoplanar(tris, tol) {
  const key = (v) => `${Math.round(v.x / tol)},${Math.round(v.y / tol)},${Math.round(v.z / tol)}`;
  const normal = (t) => new THREE.Vector3().subVectors(t[1], t[0]).cross(new THREE.Vector3().subVectors(t[2], t[0])).normalize();
  const list = tris.filter((t) => new THREE.Vector3().subVectors(t[1], t[0]).cross(new THREE.Vector3().subVectors(t[2], t[0])).length() > tol * tol).map((t) => ({ t, n: normal(t), k: t.map(key) }));
  const byEdge = new Map();
  list.forEach((x, i) => x.k.forEach((a, j) => { const b = x.k[(j + 1) % 3]; const e = a < b ? `${a}|${b}` : `${b}|${a}`; if (!byEdge.has(e)) byEdge.set(e, []); byEdge.get(e).push(i); }));
  const group = list.map((_, i) => i);
  const find = (i) => (group[i] === i ? i : (group[i] = find(group[i])));
  for (const ids of byEdge.values()) if (ids.length === 2) {
    const [a, b] = ids;
    if (list[a].n.dot(list[b].n) > 1 - 1e-6 && Math.abs(list[a].n.dot(list[b].t[0].clone().sub(list[a].t[0]))) < tol) group[find(a)] = find(b);
  }
  const regions = new Map();
  list.forEach((_, i) => { const r = find(i); if (!regions.has(r)) regions.set(r, []); regions.get(r).push(i); });
  const out = [];
  for (const ids of regions.values()) {
    if (ids.length === 1) { out.push(list[ids[0]].t.map((v) => v.clone())); continue; }
    // outline: directed edges used once
    const cnt = new Map(), pt = new Map();
    for (const i of ids) list[i].k.forEach((a, j) => { const b = list[i].k[(j + 1) % 3]; pt.set(a, list[i].t[j]); const e = a < b ? `${a}|${b}` : `${b}|${a}`; cnt.set(e, (cnt.get(e) || 0) + 1); });
    const next = new Map();
    let ok = true;
    for (const i of ids) list[i].k.forEach((a, j) => { const b = list[i].k[(j + 1) % 3]; const e = a < b ? `${a}|${b}` : `${b}|${a}`; if (cnt.get(e) === 1) { if (next.has(a)) ok = false; next.set(a, b); } });
    if (!ok || !next.size) { for (const i of ids) out.push(list[i].t.map((v) => v.clone())); continue; }
    const start = next.keys().next().value;
    const loop = [start];
    for (let c = next.get(start), g = 0; c !== start && g < next.size; c = next.get(c), g++) loop.push(c);
    if (loop.length !== next.size) { for (const i of ids) out.push(list[i].t.map((v) => v.clone())); continue; }
    // drop corners that lie straight between their neighbours
    const pts = loop.map((k) => pt.get(k).clone());
    const keep = pts.filter((p, i) => { const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]; return new THREE.Vector3().subVectors(p, a).cross(new THREE.Vector3().subVectors(b, p)).length() > tol * tol; });
    out.push(keep);
  }
  return out;
}

W.importEditable = async function (name, bytes) {
  const lower = name.toLowerCase();
  let polys;
  try {
    if (lower.endsWith('.obj')) polys = objPolys(new TextDecoder().decode(bytes));
    else if (lower.endsWith('.glb')) polys = mergeCoplanar(await glbTris(bytes), 1e-6);
    else return { ok: false, why: 'only OBJ and GLB files become editable panels so far (an SVG net is checked but not turned into panels yet)' };
  } catch (err) { return { ok: false, why: `the file could not be read (${String(err && err.message || err).slice(0, 80)})` }; }
  if (lower.endsWith('.obj')) { const tol = 1e-7; polys = polys.length && polys.every((p) => p.length === 3) ? mergeCoplanar(polys, tol) : polys; }
  if (!polys || !polys.length) return { ok: false, why: 'it has no faces' };
  if (polys.length > 400) return { ok: false, why: `it has ${polys.length} faces; up to 400 can be worked on here` };
  // set it down beside what is here
  const box = new THREE.Box3();
  for (const p of polys) for (const v of p) box.expandByPoint(v);
  const size = box.getSize(new THREE.Vector3());
  if (Math.max(size.x, size.y, size.z) > 3 || Math.max(size.x, size.y, size.z) < 0.005) return { ok: false, why: `its size (${Math.round(size.x * 1000)} × ${Math.round(size.y * 1000)} × ${Math.round(size.z * 1000)} mm) is outside what fits on the table (5 mm to 3 m)` };
  const here = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) here.expandByPoint(v);
  const off = here.isEmpty() ? new THREE.Vector3(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2)
    : new THREE.Vector3(here.max.x + this.edgeLen * 0.6 - box.min.x, -box.min.y, (here.min.z + here.max.z) / 2 - (box.min.z + box.max.z) / 2);
  const before = this.snapshot();
  const added = [];
  let flatBad = 0;
  this.rebuildKeep(() => {
    for (const p of polys) {
      const verts = p.map((v) => v.clone().add(off));
      const n = new THREE.Vector3();
      for (let i = 0; i < verts.length; i++) { const a = verts[i], b = verts[(i + 1) % verts.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
      n.normalize();
      if (verts.some((v) => Math.abs(v.clone().sub(verts[0]).dot(n)) > 1e-6)) { flatBad++; continue; }
      const pc = this.comp.addPiece(verts.length, verts);
      added.push(`${pc.id}:0`);
    }
  }, { defaultNet: true });
  const mine = new Set(this.shell.panels.filter((q) => added.includes(q.id)));
  if (!mine.size) { this.restoreSnapshot(before); return { ok: false, why: 'none of its faces is flat' }; }
  const bad = this.overlapsWith(mine);
  if (bad) { this.restoreSnapshot(before); return { ok: false, why: `it would overlap face P${bad.no}` }; }
  this.pushHistory(before);
  this.fitScene && this.fitScene();
  const joined = this.shell.edges.filter((e) => e.uses.length === 2 && e.uses.every((u) => mine.has(u.panel))).length;
  return { ok: true, faces: mine.size, joined, skipped: flatBad, closed: this.restClosed([...mine]) };
};
