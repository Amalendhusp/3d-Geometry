// Linked highlights between the model and its preview: a face, an edge or a
// hinge selected on the model lights up on the preview too.
//  - Face and hinge: with no tool chosen, a tap on a face selects it with
//    the hinge nearest the touch; a tap near another edge of that face
//    chooses that hinge, or (a seam, a cut or a free edge) selects that
//    edge. With Select (after a tool is put away), a tap right on an edge
//    selects that edge, elsewhere the face. With Fold, the hinge being
//    worked (the one its bar names) is lit.
//    Edit's corner and edge selection works the same way (preview.js).
//  - One edge of the 3D form can be two edges of a flat net (a seam cut
//    open): every copy lights up, on the model and on the preview. Copies
//    are found by shared corners and by where the edges meet in the folded
//    form (the net's 3D form while it lies flat, the model itself while it
//    is folded), afresh whenever anything changes, so the mapping holds
//    through Fold, Unfold and Alternate (faces keep their ids and corners).

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const ORANGE = '#f28c28';
const HINGE = '#f0b44c';

// ------------------------------------------------------- the folded form

// Each face of the object, where it is in the folded form: id -> corners.
W.linkFolded = function (comp) {
  if (!comp || !comp.length) return null;
  const sh = this.shell;
  const st = this.state.mode === 'shape' && this.previewStateOf ? this.previewStateOf(comp) : 'open';
  if (st !== 'flat') return new Map(comp.map((p) => [p.id, sh.worldPoly(p)]));
  let f = null;
  try {
    const key = this.previewKey ? this.previewKey(comp, '3d') : null;
    f = key && this.previewCache ? this.previewCache.get(key) : null;
    if (!f) { f = this.previewFolded(comp); if (key && this.previewCache) this.previewCache.set(key, f); }
  } catch (e) { f = null; }
  if (!f || !f.ok || !f.groups) return null;
  const m = new Map();
  for (const g of f.groups) for (const q of g) if (q && q.id !== undefined && q.verts) m.set(q.id, q.verts);
  return m.size ? m : null;
};

const objectOf = (sh, P) => sh.pieces().find((c) => c.includes(P)) || [P];

// Every edge (`${faceId}#${i}`) that is the same edge of the form as edge i of face pid.
W.linkTwins = function (pid, i) {
  const sh = this.shell;
  const P = sh.panelById.get(pid);
  const out = new Set();
  if (!P) return out;
  const n = P.verts.length;
  out.add(`${P.id}#${i}`);
  if (P.vid) {
    const a = P.vid[i], b = P.vid[(i + 1) % n];
    for (const Q of sh.panels) {
      const m = Q.vid ? Q.vid.length : 0;
      for (let j = 0; j < m; j++) { const x = Q.vid[j], y = Q.vid[(j + 1) % m]; if ((x === a && y === b) || (x === b && y === a)) out.add(`${Q.id}#${j}`); }
    }
  }
  const comp = objectOf(sh, P);
  const G = this.linkFolded(comp);
  const wP = G && G.get(P.id);
  if (wP && wP.length === n) {
    const A = wP[i], B = wP[(i + 1) % n];
    const tol = Math.max(1e-6, (this.edgeLen || 0.12) * 2e-3);
    for (const Q of comp) {
      const wQ = G.get(Q.id);
      if (!wQ) continue;
      for (let j = 0; j < wQ.length; j++) {
        const C = wQ[j], D = wQ[(j + 1) % wQ.length];
        if ((A.distanceTo(C) < tol && B.distanceTo(D) < tol) || (A.distanceTo(D) < tol && B.distanceTo(C) < tol)) out.add(`${Q.id}#${j}`);
      }
    }
  }
  return out;
};

// Every corner (`${faceId}:${i}`) that is the same corner of the form.
W.linkCornerTwins = function (pid, i) {
  const sh = this.shell;
  const P = sh.panelById.get(pid);
  const out = new Set();
  if (!P) return out;
  out.add(`${P.id}:${i}`);
  if (P.vid) for (const Q of sh.panels) (Q.vid || []).forEach((x, j) => { if (x === P.vid[i]) out.add(`${Q.id}:${j}`); });
  const comp = objectOf(sh, P);
  const G = this.linkFolded(comp);
  const wP = G && G.get(P.id);
  if (wP && wP[i]) {
    const tol = Math.max(1e-6, (this.edgeLen || 0.12) * 2e-3);
    for (const Q of comp) { const wQ = G.get(Q.id); if (wQ) wQ.forEach((v, j) => { if (v.distanceTo(wP[i]) < tol) out.add(`${Q.id}:${j}`); }); }
  }
  return out;
};

// Edit's corner / edge selection: every copy, by corners and by the folded form.
const compute0 = W.linkCompute;
W.linkCompute = function () {
  compute0.call(this);
  const sel = this.linkSel;
  if (!sel) return;
  if (sel.kind === 'corner') {
    const c = this.linkCornerTwins(sel.pid, sel.k);
    const before = this.linkCorners ? this.linkCorners.size : 0;
    this.linkCorners = new Set([...(this.linkCorners || []), ...c]);
    if (this.linkCorners.size !== before) {
      const sh = this.shell, pts = [];
      for (const key of this.linkCorners) { const k = key.lastIndexOf(':'); const Q = sh.panelById.get(key.slice(0, k)); if (Q) pts.push(Q.verts[+key.slice(k + 1)].clone().applyMatrix4(Q.M)); }
      this.linkShowDots(pts);
    }
  } else this.linkEdges = new Set([...(this.linkEdges || []), ...this.linkTwins(sel.pid, sel.k)]);
};

// ------------------------------------------------- what is selected now

// The hinge Fold is working (the one its bar names), or the hinge chosen
// for a drag.
W.linkHingeNow = function () {
  if (this.clean) return null;
  if (this.state.mtool === 'fold' && this.tapActive && !this.tapPending && this.hingeByKey) return this.hingeByKey(this.tapActive.key) || null;
  if (this.state.tool === 'open' && this.sel.panel && this.sel.hinge && this.sel.hinge.uses.length === 2) return this.sel.hinge;
  return null;
};

// { key -> colour } of the model's edges lit as counterparts.
W.linkEdgeMarks = function () {
  const out = new Map();
  if (this.clean) return out;
  const es = this.linkEdgeSel;
  if (es && this.shell.panelById.get(es.pid)) for (const k of this.linkTwins(es.pid, es.i)) out.set(k, ORANGE);
  const h = this.linkHingeNow();
  if (h) for (const u of h.uses) for (const k of this.linkTwins(u.panel.id, u.i)) if (!out.has(k)) out.set(k, HINGE);
  return out;
};

// ----------------------------------------------------------- the model

// Lit edges on the model: every copy of the selected edge (a seam cut open
// in a flat net lights on both sides).
const style0 = W.edgeStyle;
W.edgeStyle = function (p, e, okEdges) {
  const marks = this.linkModelMarks;
  if (marks && marks.size && !this.clean) {
    const u = e.uses.find((x) => x.panel === p);
    const c = u && marks.get(`${p.id}#${u.i}`);
    // (Fold's own hinge keeps its look on the model)
    if (c && c === ORANGE) return { color: ORANGE, w: this.edgeLen * 0.022 * 2.8 };
  }
  return style0.call(this, p, e, okEdges);
};

const refresh0 = W.refreshStyles;
W.refreshStyles = function () {
  this.linkModelMarks = this.linkEdgeMarks();
  const r = refresh0.call(this);
  const sig = [...this.linkModelMarks].map(([k, c]) => `${k}${c}`).sort().join(',');
  if (sig !== this.linkMarkSig) { this.linkMarkSig = sig; this.linkDrawGhost?.(); }
  return r;
};

// ---------------------------------------------------------- the preview

// Bars along the preview's copies of the lit edges (beside Edit's corners
// and edges, which preview.js draws).
const ghost0 = W.linkDrawGhost;
W.linkDrawGhost = function () {
  ghost0.call(this);
  if (this.linkGhost2) {
    if (this.linkGhost2.parent) this.linkGhost2.parent.remove(this.linkGhost2);
    this.linkGhost2.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); });
    this.linkGhost2 = null;
  }
  if (!this.pvGroup || !this.pvItems || !this.previewIsOn()) return;
  const marks = this.linkModelMarks || this.linkEdgeMarks();
  if (!marks.size) return;
  const g = new THREE.Group();
  g.userData.ui = true;
  g.raycast = () => {};
  const mats = new Map();
  const matOf = (c) => { if (!mats.has(c)) mats.set(c, new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.95 })); return mats.get(c); };
  const halo = new THREE.MeshBasicMaterial({ color: '#1b1b22', depthTest: false, transparent: true, opacity: 0.55 });
  let count = 0;
  for (const it of this.pvItems) {
    const sc = it.scale || 1;
    it.polys.forEach((w, j) => {
      const id = it.ids && it.ids[j];
      if (id === undefined) return;
      w.forEach((a, i) => {
        const c = marks.get(`${id}#${i}`);
        if (!c) return;
        const b = w[(i + 1) % w.length];
        const len = a.distanceTo(b);
        if (len < 1e-9) return;
        // (at least a few screen pixels wide, like the bar on the original: tapmark.js)
        const px = this.paintPx ? this.paintPx(this.pvGroup, a.clone().add(b).multiplyScalar(0.5)) : 0;
        const r = Math.max(this.edgeLen * 0.024 * sc + 0.0006, 2.4 * px);
        for (const [mat, rr, ro] of [[halo, r * 1.75, 12], [matOf(c), r, 13]]) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10), mat);
          bar.scale.set(rr, len, rr);
          bar.position.copy(a).add(b).multiplyScalar(0.5);
          bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
          bar.renderOrder = ro; bar.raycast = () => {}; g.add(bar);
        }
        count++;
      });
    });
  }
  g.userData.count = count;
  this.pvGroup.add(g);
  this.linkGhost2 = g;
};

// ------------------------------------------------- selecting on the model

// A tap on a face (no tool chosen) selects it with the hinge nearest the
// touch: both light up on the preview.
const select0 = W.select;
W.select = function (P) {
  const r = select0.call(this, P);
  if (this.linkEdgeSel) this.linkEdgeSel = null;
  if (this.previewIsOn() && this.pvItems && this.pvItems.length) {
    this.linkFaceId = P ? P.id : null;
    this.linkFaceFrom = P ? 'model' : null;
    this.pvDrawFaceLink?.();
    this.refreshStyles();
  }
  return r;
};

// A tap on an edge of the selected face that cannot be its hinge (a seam, a
// cut, a free edge) selects that edge instead: every copy of it lights up.
const choose0 = W.chooseHinge;
W.chooseHinge = function (e) {
  const P = this.sel.panel;
  const pvOn = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const r = choose0.call(this, e);
  if (!P || !e) return r;
  if (this.sel.hinge === e) { if (this.linkEdgeSel) { this.linkEdgeSel = null; this.refreshStyles(); } return r; }
  const i = P.edges.indexOf(e);
  if (pvOn && i >= 0) this.linkEdge({ pid: P.id, i });
  return r;
};

W.linkEdge = function (sel) {
  this.linkEdgeSel = sel || null;
  this.refreshStyles();
  if (!sel) return;
  const P = this.shell.panelById.get(sel.pid);
  const e = P && P.edges[sel.i];
  if (!e) return;
  const twins = this.linkTwins(sel.pid, sel.i);
  const two = e.shared && e.uses.length === 2;
  const other = two ? this.shell.other(e, P) : null;
  const what = two ? (e.type === 'hinge' ? 'Hinge' : 'Cut edge') : twins.size > 1 ? 'Seam edge' : 'Free edge';
  const name = other ? `P${Math.min(P.no, other.no)}–P${Math.max(P.no, other.no)}` : `of P${P.no}`;
  const shown = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const copies = !two && twins.size > 1 ? ` It is ${twins.size} edges of this net (both lit).` : '';
  this.app.toast(`${what} ${name} selected${shown ? ', lit on the preview too' : ''}.${copies}`, 3500);
};

// The edge of a face nearest a screen point, within reach of a finger.
W.linkEdgeAt = function (ptr, hit) {
  if (!hit || !hit.panel || !hit.point || !this.app.camera) return null;
  const P = hit.panel;
  const cam = this.app.camera;
  cam.updateMatrixWorld();
  this.shellGroup.updateWorldMatrix(true, false);
  const el = this.app.renderer.domElement.getBoundingClientRect();
  const scr = (v) => { const s = v.clone().project(cam); return new THREE.Vector2((s.x + 1) / 2 * el.width, (1 - s.y) / 2 * el.height); };
  const t = scr(hit.point);
  const w = this.shell.worldPoly(P).map((v) => scr(this.shellGroup.localToWorld(v.clone())));
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  // (on a face that is small on screen, its middle stays the face)
  const cen = w.reduce((a, v) => a.add(v), new THREE.Vector2()).divideScalar(w.length);
  let inr = Infinity;
  for (let i = 0; i < w.length; i++) {
    const a = w[i], b = w[(i + 1) % w.length], ab = b.clone().sub(a), L = ab.length();
    if (L > 1e-6) inr = Math.min(inr, Math.abs(ab.x * (cen.y - a.y) - ab.y * (cen.x - a.x)) / L);
  }
  const reach = Math.min(coarse ? 14 : 9, 0.4 * inr);
  let best = null;
  for (let i = 0; i < w.length; i++) {
    const a = w[i], b = w[(i + 1) % w.length];
    const ab = b.clone().sub(a), L2 = ab.lengthSq();
    if (L2 < 1) continue;
    const s = THREE.MathUtils.clamp(t.clone().sub(a).dot(ab) / L2, 0, 1);
    if (s < 0.1 || s > 0.9) continue;   // (near a corner: the face)
    const d = a.clone().addScaledVector(ab, s).distanceTo(t);
    if (d <= reach && (!best || d < best.d)) best = { i, d };
  }
  return best ? { pid: P.id, i: best.i } : null;
};

// With Select (the state after a tool is put away) and Preview on, a tap
// right on an edge selects that edge (a hinge, a seam, a cut); elsewhere on
// a face it selects the face. A tap on empty space clears both.
const tap0 = W.tap;
W.tap = function (ptr) {
  const pvOn = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const plain = this.state.tool === 'select' && !this.state.mtool && !this.placing && !(this.drawIsOn && this.drawIsOn());
  const hist = this.history ? this.history.length : 0;
  const r = tap0.call(this, ptr);
  if (!ptr || !ptr.pick || this.placing || (this.history ? this.history.length : 0) !== hist) return r;
  const hit = ptr.pick();
  if (!hit || !hit.panel) { if (this.linkEdgeSel) { this.linkEdgeSel = null; this.refreshStyles(); } return r; }
  if (!pvOn || !plain) return r;
  const es = this.linkEdgeAt(ptr, hit);
  if (es) {
    if (this.linkFaceId) { this.linkFaceId = null; this.pvDrawFaceLink?.(); }
    this.linkEdge(es);
  } else if (this.linkEdgeSel) { this.linkEdgeSel = null; this.refreshStyles(); }
  return r;
};

// Leaving the preview clears an edge selection with the face one.
const hide0 = W.previewHide;
W.previewHide = function () {
  this.linkEdgeSel = null;
  if (this.linkGhost2) { if (this.linkGhost2.parent) this.linkGhost2.parent.remove(this.linkGhost2); this.linkGhost2 = null; }
  return hide0.call(this);
};
