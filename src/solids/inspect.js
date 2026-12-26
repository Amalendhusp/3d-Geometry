import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';

// Inspect: with Preview open, a tap on a face, an edge or a corner lights it
// on the model and its counterpart on the Preview (both ways), and Info's
// latest line says what it is.
//
//  - On the Preview a tap always inspects (it never folds, edits or cuts):
//    the corner, edge or face under the finger.
//  - On the model the tools keep their gestures. With no tool, a tap
//    inspects. With Fold, the tap folds as before and the face it folded
//    (and the hinge) light on the Preview. With Edit (either style), a
//    press on a corner or an edge lights it on both; a tap on a face (or a
//    face grabbed with Edit with folds) lights that face.
//  - One edge of the form can be two edges of a net (a seam cut open), and
//    one corner several: every copy lights, on both.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const mm = (v) => Math.round(v * 1000);
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

// Screen position (CSS px within the canvas) of a point in the shell frame.
W.inspectScreen = function () {
  const cam = this.app.camera;
  cam.updateMatrixWorld();
  this.shellGroup.updateWorldMatrix(true, false);
  const r = this.app.renderer.domElement.getBoundingClientRect();
  return (v) => { const s = this.shellGroup.localToWorld(v.clone()).project(cam); return new THREE.Vector2((s.x + 1) / 2 * r.width, (1 - s.y) / 2 * r.height); };
};

// The corner, edge or face of polygon w (shell frame) nearest the screen
// point t, within reach of a finger: { kind, i } or { kind: 'face' }.
W.inspectNearest = function (w, t) {
  const to = this.inspectScreen();
  const s = w.map(to);
  const cen = s.reduce((a, v) => a.add(v), new THREE.Vector2()).divideScalar(s.length);
  let inr = Infinity;
  for (let i = 0; i < s.length; i++) {
    const a = s[i], b = s[(i + 1) % s.length], ab = b.clone().sub(a), L = ab.length();
    if (L > 1e-6) inr = Math.min(inr, Math.abs(ab.x * (cen.y - a.y) - ab.y * (cen.x - a.x)) / L);
  }
  // (a face that is small on screen keeps most of itself for the face)
  // (a face seen at a slant is thin on screen: its corners and edges keep a
  // few pixels of reach all the same)
  const cReach = Math.min(coarse() ? 18 : 11, Math.max(0.45 * inr, 6));
  const eReach = Math.min(coarse() ? 14 : 9, Math.max(0.4 * inr, 5));
  let bc = null;
  s.forEach((v, i) => { const d = v.distanceTo(t); if (d <= cReach && (!bc || d < bc.d)) bc = { i, d }; });
  if (bc) return { kind: 'corner', i: bc.i };
  let be = null;
  for (let i = 0; i < s.length; i++) {
    const a = s[i], b = s[(i + 1) % s.length], ab = b.clone().sub(a), L2 = ab.lengthSq();
    if (L2 < 1) continue;
    const u = THREE.MathUtils.clamp(t.clone().sub(a).dot(ab) / L2, 0, 1);
    const d = a.clone().addScaledVector(ab, u).distanceTo(t);
    if (d <= eReach && (!be || d < be.d)) be = { i, d };
  }
  return be ? { kind: 'edge', i: be.i } : { kind: 'face' };
};

// A pointer's position within the canvas, from its ray.
W.inspectPointer = function (ptr) {
  if (!ptr || !ptr.ray) return null;
  const at = ptr.ray.origin.clone().addScaledVector(ptr.ray.direction, 1);
  const s = at.project(this.app.camera);
  const r = this.app.renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2((s.x + 1) / 2 * r.width, (1 - s.y) / 2 * r.height);
};

// The feature of the model under a tap: { kind, pid, i }.
W.inspectModelAt = function (ptr, hit) {
  if (!hit || !hit.panel) return null;
  const t = this.inspectPointer(ptr);
  const P = hit.panel;
  if (!t) return { kind: 'face', pid: P.id };
  const f = this.inspectNearest(this.shell.worldPoly(P), t);
  return { ...f, pid: P.id };
};

// The feature of the Preview under a tap (pv: pvPick's result).
W.inspectPreviewAt = function (ptr, pv) {
  if (!pv || pv.id === undefined || pv.id === null) return null;
  const w = pv.item && pv.item.polys[pv.j];
  const t = this.inspectPointer(ptr);
  if (!w || !t) return { kind: 'face', pid: pv.id };
  return { ...this.inspectNearest(w, t), pid: pv.id };
};

// ------------------------------------------------------------ what it is

const SHAPE = { 3: 'triangle', 4: 'quadrilateral', 5: 'pentagon', 6: 'hexagon', 8: 'octagon' };
W.inspectText = function (f) {
  const sh = this.shell;
  const P = sh.panelById.get(f.pid);
  if (!P) return '';
  const pv = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const where = pv ? (this.previewKindNow?.() === '2d' || this.pvItems.some((it) => it.kind === '2d') ? 'net' : 'form') : null;
  const n = P.verts.length;
  if (f.kind === 'face') {
    const L = P.verts.map((v, i) => mm(v.distanceTo(P.verts[(i + 1) % n])));
    const same = L.every((x) => Math.abs(x - L[0]) <= 1);
    let shape = SHAPE[n] || `${n}-sided face`;
    if (n === 4) {
      const d1 = P.verts[0].distanceTo(P.verts[2]), d2 = P.verts[1].distanceTo(P.verts[3]);
      const right = Math.abs(d1 - d2) < 1e-6;
      shape = same ? (right ? 'square' : 'rhombus') : right && L[0] === L[2] && L[1] === L[3] ? 'rectangle' : 'quadrilateral';
    }
    const sides = same ? `sides ${L[0]} mm` : n === 4 && L[0] === L[2] && L[1] === L[3] ? `${L[0]} × ${L[1]} mm` : `sides ${L.join(', ')} mm`;
    return `Face P${P.no}: ${shape}, ${sides}${pv ? `; lit on the ${where} too` : ''}.`;
  }
  if (f.kind === 'edge') {
    const e = P.edges[f.i];
    const a = P.verts[f.i], b = P.verts[(f.i + 1) % n];
    const twins = this.linkTwins ? this.linkTwins(P.id, f.i) : new Set([`${P.id}#${f.i}`]);
    const faces = new Set([...twins].map((k) => sh.panelById.get(k.slice(0, k.lastIndexOf('#')))).filter(Boolean).map((Q) => Q.no));
    const nos = [...faces].sort((x, y) => x - y);
    const two = e && e.uses.length === 2;
    const kind = two ? (e.type === 'hinge' ? 'hinge' : 'cut') : twins.size > 1 ? 'seam (cut open)' : 'free edge';
    const name = nos.length >= 2 ? `P${nos[0]}–P${nos[1]}` : `of P${P.no}`;
    const copies = twins.size > 1 && !two ? `; both copies lit${pv ? ' on each view' : ''}` : '';
    return `Edge ${name}: ${kind}, ${mm(a.distanceTo(b))} mm${copies}${pv && !copies ? `; lit on the ${where} too` : ''}.`;
  }
  const c = this.linkCornerTwins ? this.linkCornerTwins(P.id, f.i) : new Set([`${P.id}:${f.i}`]);
  const nos = [...new Set([...c].map((k) => sh.panelById.get(k.slice(0, k.lastIndexOf(':')))).filter(Boolean).map((Q) => Q.no))].sort((x, y) => x - y);
  const list = nos.length > 1 ? `${nos.slice(0, -1).map((x) => `P${x}`).join(', ')} and P${nos[nos.length - 1]}` : `P${P.no}`;
  const copies = c.size > 1 && sh.panels.some((Q) => !Q.M.equals(P.M)) ? `; ${c.size} copies lit` : '';
  return `Corner of ${list}${nos.length > 1 ? ` (${nos.length} faces meet)` : ''}${copies}${pv && !copies ? `; lit on the ${where} too` : ''}.`;
};

// ------------------------------------------------------------ lighting it

// Light feature f on the model and the Preview; Info says what it is.
// quiet: light it without the Info line (a tool's own line comes first).
W.inspectFeature = function (f, from = 'model', { quiet = false } = {}) {
  const toast = this.app.toast;
  // (the face and edge links say their own short lines; this one replaces them)
  this.app.toast = () => {};
  try {
    if (!f) {
      if (this.linkEdgeSel) this.linkEdgeSel = null;
      if (this.inspectSel) { this.inspectSel = null; this.linkClear?.(); }
      if (this.linkFaceId) this.linkFace(null);
      this.refreshStyles();
      return;
    }
    this.inspectSel = f;
    if (f.kind === 'face') {
      this.linkEdgeSel = null;
      if (this.linkSel) this.linkClear?.();
      this.linkFace(f.pid, from);
    } else if (f.kind === 'edge') {
      if (this.linkFaceId) { this.linkFaceId = null; this.pvDrawFaceLink?.(); }
      if (this.linkSel) this.linkClear?.();
      this.linkEdge({ pid: f.pid, i: f.i });
    } else {
      if (this.linkFaceId) { this.linkFaceId = null; this.pvDrawFaceLink?.(); }
      this.linkEdgeSel = null;
      this.linkSet(f.pid, 'corner', f.i);
      this.refreshStyles();
    }
  } finally { this.app.toast = toast; }
  this.inspectAt = Date.now();
  if (!quiet) this.note(this.inspectText(f));
};

// ------------------------------------------------------------ the Preview

// A press on the Preview keeps the pointer, so a tap there knows where.
const beginPv0 = T.beginPreviewDrag;
T.beginPreviewDrag = function (ptr, pv, opts = {}) {
  if (pv) pv.ptr = ptr;
  return beginPv0.call(this, ptr, pv, opts);
};

const pvTapped0 = W.pvTapped;
W.pvTapped = function (pv) {
  const ptr = (pv && pv.ptr) || this.inspectPtr;
  const f = pv && ptr ? this.inspectPreviewAt(ptr, pv) : null;
  if (!f || f.kind === 'face') {
    // (the face, as before, with what it is)
    const r = pvTapped0.call(this, pv);
    if (f) { this.inspectSel = f; this.linkEdgeSel = null; if (this.linkSel) this.linkClear?.(); this.refreshStyles(); this.note(this.inspectText(f)); }
    return r;
  }
  this.inspectFeature(f, 'preview');
  this.pvAltFocus?.(pv.k);
  return undefined;
};

// A press on the Preview, in any tool: the Preview takes it (a drag moves
// it, a tap inspects), never the tool. (Earlier Edit: a corner or an edge of
// the model within reach comes first, as before.) In Fold, Cut & Join and
// Mirror the model comes first wherever it shows through the see-through
// Preview: a tap on a panel seen through the ghost folds, cuts or mirrors
// that panel (the ghost is still dragged where no model is behind it).
W.modelFirst = function (hit) {
  return !!(hit && hit.panel) && ['fold', 'cut', 'mirror'].includes(this.state.mtool);
};
const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  const earlier = ws.state.tool === 'modify2d' && !(ws.reshapeOn && ws.reshapeOn());
  ws.inspectPtr = ptr;
  if (!this.active.has(ptr.id) && ptr.kind === 'screen' && ptr.ray && ws.previewIsOn() && ws.pvItems && ws.pvItems.length && !ws.placing && !(ws.drawIsOn && ws.drawIsOn())
    && !(earlier && ws.modifyPickAt && ws.modifyPickAt(ptr))) {
    const pv = ws.pvPick(ptr.ray);
    if (pv) {
      const hit = ptr.pick();
      if (!hit || !hit.panel || (hit.distance > pv.dist + 1e-6 && !ws.modelFirst(hit))) {
        const g = this.beginPreviewDrag(ptr, pv);
        if (g) { this.active.set(ptr.id, g); return true; }
      }
    }
  }
  return down0.call(this, ptr, override);
};

// ------------------------------------------------------------ the model

// No tool: a tap inspects the corner, edge or face under it. Fold: a tap
// that folds lights the face it folded; one that changes nothing inspects.
const tap0 = W.tap;
W.tap = function (ptr) {
  this.inspectPtr = ptr;
  const pvOn = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const plain = this.state.tool === 'select' && !this.state.mtool && !this.placing && !(this.drawIsOn && this.drawIsOn());
  const fold = this.state.mtool === 'fold' || this.state.tool === 'open' || this.state.tool === 'modify2d';
  const hist = this.history ? this.history.length : 0;
  const placing = !!this.placing;
  // (a tap on the Preview: pvlink.js inspects it)
  const onPv = pvOn && ptr && ptr.ray && (() => { const pv = this.pvPick(ptr.ray); const h = ptr.pick ? ptr.pick() : null; return pv && (!h || !h.panel || (h.distance > pv.dist && !this.modelFirst(h))); })();
  const r = tap0.call(this, ptr);
  if (!pvOn || onPv || placing || !ptr || !ptr.pick) return r;
  const hit = ptr.pick();
  if (!hit || !hit.panel) { if (this.inspectSel) this.inspectFeature(null); return r; }
  const changed = (this.history ? this.history.length : 0) !== hist;
  if ((plain || fold) && !changed) { this.inspectFeature(this.inspectModelAt(ptr, hit), 'model', { quiet: this.state.tool === 'open' }); return r; }
  // Fold: the face it folded lights on the Preview too (Fold's own line stays)
  if (fold && changed) this.inspectFeature({ kind: 'face', pid: hit.panel.id }, 'model', { quiet: true });
  return r;
};

// Fold (its taps come here, not through tap): a tap that folds lights the
// face it folded; one that changes nothing lights what is under it. Fold's
// own Info line stays.
const foldTap0 = W.foldTap;
W.foldTap = function (hit) {
  const pvOn = this.previewIsOn() && this.pvItems && this.pvItems.length;
  const hist = this.history ? this.history.length : 0;
  const anim = this.anim;
  const r = foldTap0.call(this, hit);
  if (!pvOn || !hit || !hit.panel) return r;
  const changed = (this.history ? this.history.length : 0) !== hist || (this.anim && this.anim !== anim);
  const f = changed ? { kind: 'face', pid: hit.panel.id } : this.inspectModelAt(this.inspectPtr, hit) || { kind: 'face', pid: hit.panel.id };
  this.inspectFeature(f, 'model', { quiet: true });
  return r;
};

// Edit: a tap on a face away from its corners and edges lights the face.
const modify0 = T.beginModify;
T.beginModify = function (ptr, hit, picked = null) {
  const g = modify0.call(this, ptr, hit, picked);
  const ws = this.ws;
  if (!g || !(ws.previewIsOn() && ws.pvItems && ws.pvItems.length)) return g;
  const grab = picked || (ws.modifyGrab && ws.modifyGrab(hit.panel, hit.local));
  let moved = false;
  const move0 = g.move, end0 = g.end;
  g.move = (p) => { const out = move0(p); if (ws.modLast) moved = true; return out; };
  g.end = (...a) => {
    const out = end0(...a);
    if (moved) return out;
    if (!grab) ws.inspectFeature({ kind: 'face', pid: hit.panel.id }, 'model');
    else ws.inspectFeature({ kind: grab.kind === 'corner' ? 'corner' : 'edge', pid: hit.panel.id, i: grab.kind === 'corner' ? grab.verts[0] : grab.edges[0] }, 'model');
    return out;
  };
  return g;
};

// Edit with folds: a tap (a press that does not drag) lights what it grabbed.
const hint0 = W.reshapeHint;
W.reshapeHint = function (job) {
  const r = hint0.call(this, job);
  if (!(this.previewIsOn() && this.pvItems && this.pvItems.length) || !job || !job.press) return r;
  const { pid, kind, i } = job.press;
  this.inspectFeature(kind === 'face' ? { kind: 'face', pid } : { kind: kind === 'vertex' ? 'corner' : 'edge', pid, i }, 'model', { quiet: job.onJoin });
  return r;
};
const reshapeStart0 = W.reshapeStart;
W.reshapeStart = function (P, pick, tgt, ptr) {
  const job = reshapeStart0.call(this, P, pick, tgt, ptr);
  if (job) job.press = { pid: P.id, kind: pick.kind, i: pick.i };
  return job;
};

// Edit with folds and Earlier Edit in Shape: a tap on an edge between two
// faces still switches hinge and cut; the edge lights on both views.
const toggle0 = W.toggleEdge;
W.toggleEdge = function (e) {
  const r = toggle0.call(this, e);
  const u = e && e.uses && e.uses[0];
  if (u && this.state.tool === 'modify2d' && this.previewIsOn() && this.pvItems && this.pvItems.length) this.inspectFeature({ kind: 'edge', pid: u.panel.id, i: u.i }, 'model', { quiet: true });
  return r;
};

// Leaving the Preview, or a new model, clears what is inspected.
const hide0 = W.previewHide;
W.previewHide = function () { this.inspectSel = null; return hide0.call(this); };
