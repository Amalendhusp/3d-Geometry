// From Gallery: add a copy of a saved model to the workspace (the left
// toolbar's gallery button). The saved model is read the same way Open reads
// it, then its pieces, hinges and cuts, poses, glued seams and artwork are
// added beside what is already here, with new ids, as one Undo step. The
// current model and its history are untouched otherwise.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };

W.addFromSaved = function (data, name = 'saved model') {
  if (!data || !data.comp) { this.app.toast('That saved model could not be read.'); return false; }
  this.tools.finishAll(); this.stopAnim();
  const before = this.snapshot();
  const hist = this.history.slice(), fut = (this.future || []).slice();
  // Read it (as Open does), take what is needed, then put the current model back.
  let cap = null;
  try {
    this.restoreSnapshot(data);
    if (this.comp.solids.length) this.adoptSolids();
    const sh = this.shell;
    const box = new THREE.Box3();
    for (const p of sh.panels) for (const v of sh.worldPoly(p)) box.expandByPoint(v);
    cap = {
      pieces: this.comp.pieces.map((pc) => ({ id: pc.id, n: pc.n, kind: pc.kind, origin: pc.origin, verts: pc.verts.map((v) => v.clone()) })),
      seams: this.comp.seams.map((x) => x.slice()),
      art: [...this.comp.art].map(([k, a]) => [k, JSON.parse(JSON.stringify(a))]),
      st: this.stateById(), box,
    };
  } finally {
    this.restoreSnapshot(before);
    this.history = hist; this.future = fut;
  }
  if (!cap || !cap.pieces.length) { this.app.toast(`The ${name} has no pieces to add.`); this.refreshAll(); return false; }
  // Beside what is here (to the right), level with its middle.
  const here = new THREE.Box3();
  for (const p of this.shell.panels) for (const v of this.shell.worldPoly(p)) here.expandByPoint(v);
  const off = new THREE.Vector3();
  if (!here.isEmpty()) off.set(here.max.x + this.edgeLen * 0.6 - cap.box.min.x, 0, (here.min.z + here.max.z) / 2 - (cap.box.min.z + cap.box.max.z) / 2);
  else off.set(-(cap.box.min.x + cap.box.max.x) / 2, 0, -(cap.box.min.z + cap.box.max.z) / 2);
  const Tm = new THREE.Matrix4().makeTranslation(off.x, off.y, off.z), Ti = new THREE.Matrix4().makeTranslation(-off.x, -off.y, -off.z);
  const idMap = new Map(), originMap = new Map();
  const pid = (old) => { const c = old.lastIndexOf(':'); const n = idMap.get(Number(old.slice(0, c))); return n == null ? null : `${n}${old.slice(c)}`; };
  const side = (u) => { const h = u.lastIndexOf('#'); const p = pid(u.slice(0, h)); return p ? `${p}#${u.slice(h + 1)}` : null; };
  let added = [];
  this.rebuildKeep((st) => {
    for (const pc of cap.pieces) {
      const npc = this.comp.addPiece(pc.n, pc.verts.map((v) => v.clone().add(off)));
      if (pc.kind) npc.kind = pc.kind;
      if (pc.origin != null) { if (!originMap.has(pc.origin)) originMap.set(pc.origin, this.comp.nextId++); npc.origin = originMap.get(pc.origin); }
      idMap.set(pc.id, npc.id);
      added.push(`${npc.id}:0`);
    }
    for (const [k, v] of cap.st.edges) { const parts = k.split('|').map(side); if (parts.every(Boolean)) st.edges.set(parts.sort().join('|'), v); }
    for (const [id, m] of cap.st.M) { const n = pid(id); if (n) st.M.set(n, isIdentity(m) ? new THREE.Matrix4() : Tm.clone().multiply(m).multiply(Ti)); }
    for (const id of cap.st.bases) { const n = pid(id); if (n) st.bases.push(n); }
    for (const [a, b] of cap.seams) { const x = side(a), y = side(b); if (x && y) this.comp.seams.push([x, y]); }
    for (const [k, a] of cap.art) { const n = pid(k); if (n) this.comp.art.set(n, a); }
  });
  const mine = new Set(this.shell.panels.filter((p) => added.includes(p.id)));
  const bad = this.overlapsWith(mine);
  if (!mine.size || bad) {
    this.restoreSnapshot(before);
    this.app.toast(`The ${name} could not be added: ${bad ? `it would overlap face P${bad.no}` : 'its faces did not come through'}.`, 5000);
    return false;
  }
  this.comp.artRev = (this.comp.artRev || 0) + 1;
  this.artSync && this.artSync();
  this.pushHistory(before);
  this.fitScene && this.fitScene();
  this.app.toast(`Added a copy of “${name}” (${mine.size} face${mine.size === 1 ? '' : 's'}) beside your model. Undo takes it away.`, 4500);
  this.app.notify?.();
  return true;
};
