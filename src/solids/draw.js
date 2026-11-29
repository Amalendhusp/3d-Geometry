import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { ART_COLORS, ART_WIDTHS } from './art.js';

// The Draw tool. One button on the left, in Shape and Solid, with Pen, Fill
// and (Turn) for turning the artwork on a face. Tapping a face selects it and
// brings it into focus in the view as it is now (the tab and the model's pose
// do not change); once a face is selected, Pen draws on it, Fill colours it,
// and Turn turns its artwork by a drag around it. "Only this" (default) acts
// on the selected face; "All instances" acts on every face of the same shape
// and size too (also faces placed on their own). Turning always concerns the
// selected face only.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

W.initDraw = function () {
  this.state.draw = { on: false, kind: 'pen', colour: ART_COLORS[1], width: 1, scope: 'one' };
  this.drawSel = null;
};

W.drawIsOn = function () { return !!(this.state.draw && this.state.draw.on); };

// Turn Draw on or off. On: any right-toolbar tool is put away.
W.setDraw = function (on) {
  if (!this.state.draw) this.initDraw();
  const d = this.state.draw;
  if (!!on === d.on) return;
  this.tools.finishAll();
  this.placing = null; this.hidePlacePreview?.(); this.showPlaceZone?.(false);
  this.clearDetach?.(false);
  this.linkClear?.();
  d.on = !!on;
  if (on) {
    this.state.mtool = null;
    this.state.tool = 'draw';
    this.app.toast('Draw: tap a face to select it and bring it into focus. Then draw with Pen, colour it with Fill, or turn its artwork.', 5500);
  } else {
    this.state.tool = 'select';
    this.drawSel = null;
  }
  this.refreshStyles();
  this.app.notify?.();
};

W.setDrawOption = function (key, value) {
  const d = this.state.draw;
  d[key] = value;
  if (key === 'kind' && this.drawSel) this.drawSay();
  this.app.notify?.();
};

W.drawSay = function () {
  const d = this.state.draw;
  const id = this.drawSel;
  const P = id && this.shell.panelById.get(id);
  const face = P ? `P${P.no}` : 'the face';
  const scope = d.scope === 'all' ? ' It is repeated on every face of the same shape and size.' : '';
  this.app.toast(d.kind === 'pen' ? `${face}: drag on it to draw.${scope}` : d.kind === 'fill' ? `${face}: tap it to colour it (tap again with the same colour to clear).${scope}` : `${face}: drag around it to turn its artwork (only this face turns).`, 4500);
};

// Select a face and bring it into focus (the camera glides toward it, keeping
// its direction; nothing else moves).
W.drawSelect = function (P, say = true) {
  this.drawSel = P.id;
  this.refreshStyles();
  const box = new THREE.Box3();
  for (const v of this.shell.worldPoly(P)) box.expandByPoint(v);
  if (!box.isEmpty()) this.app.focusBox?.(this.worldBox(box), { margin: 1.55 });
  if (say) this.drawSay();
  this.app.notify?.();
};

W.drawDeselect = function () {
  if (!this.drawSel) return;
  this.drawSel = null;
  this.refreshStyles();
  this.app.notify?.();
};

// A tap with Draw on: select the face; on the selected face, Fill colours it.
W.drawTap = function (ptr) {
  const hit = ptr.pick();
  if (!hit || !hit.panel) { this.drawDeselect(); return; }
  const P = hit.panel;
  const d = this.state.draw;
  if (this.drawSel !== P.id) { this.drawSelect(P); return; }
  if (d.kind === 'fill') this.drawFill(P);
  else if (d.kind === 'pen') this.app.toast('Drag on the face to draw.', 2500);
  else this.app.toast('Drag around the face to turn its artwork.', 2500);
};

W.drawClear = function () {
  const P = this.drawSel && this.shell.panelById.get(this.drawSel);
  if (!P) { this.app.toast('Select a face first.', 2500); return; }
  const before = this.snapshot();
  const n = this.artClearFace(P.id, this.state.draw.scope === 'all');
  if (!n) { this.app.toast('That face has no artwork.', 2500); return; }
  this.pushHistory(before);
  this.app.toast(`Artwork cleared on ${n} face${n === 1 ? '' : 's'}. Undo brings it back.`, 3000);
  this.app.notify?.();
};

W.drawFill = function (P) {
  const d = this.state.draw;
  const before = this.snapshot();
  const r = this.artSetFill(P.id, d.colour, d.scope === 'all');
  this.pushHistory(before);
  this.app.toast(`${r.cleared ? 'Fill cleared' : 'Filled'} on ${r.n} face${r.n === 1 ? '' : 's'}${r.n > 1 ? ' of the same shape and size' : ''}. Undo takes it back.`, 3500);
  this.app.notify?.();
};

// ----------------------------------------------------------------- gestures

// Pen (a drag on the selected face) and Turn (a drag around it). Anything
// else returns null: on a screen a tap then selects and a drag turns the view.
T.beginDraw = function (ptr) {
  const ws = this.ws;
  const d = ws.state.draw;
  if (!d || !ws.drawSel) return null;
  const P = ws.shell.panelById.get(ws.drawSel);
  if (!P || !ws.meshes.get(P)) return null;
  const hit = ptr.pick();
  const onIt = !!(hit && hit.panel === P);
  const first = ws.artPoint(ptr, P);
  if (!first) return null;
  if (d.kind === 'fill') return null;
  const before = ws.snapshot();
  if (d.kind === 'pen') {
    if (!onIt) return null;
    const pts = [];
    const add = (p) => {
      if (!p) return;
      const last = pts[pts.length - 1];
      if (last && Math.hypot(last[0] - p.u, last[1] - p.v) < ws.edgeLen * 0.004) return;
      pts.push([p.u, p.v]);
    };
    add(first);
    let moved = false;
    // live: the stroke shows as it is drawn (kept off the history until the finger lifts)
    const live = () => {
      const a = ws.artEnsure(P.id);
      const w = ART_WIDTHS[d.width] * ws.edgeLen;
      const stored = pts.map(([x, y]) => ws.artFromView(a, ws.artFace(P.id).frame, x, y));
      a.s.push({ c: d.colour, w, p: stored.flat() });
      ws.artSync([P.id]);
      a.s.pop();
    };
    return {
      move: (p) => { moved = true; add(ws.artPoint(p, P)); live(); },
      end: () => {
        ws.artSync([P.id]);
        if (!pts.length) return;
        // a drag that never moved is a dot
        const w = ART_WIDTHS[d.width] * ws.edgeLen;
        const n = ws.artAddStroke(P.id, pts, d.colour, w, d.scope === 'all');
        ws.pushHistory(before);
        ws.app.toast(`${moved ? 'Stroke' : 'Dot'} drawn on ${n} face${n === 1 ? '' : 's'}${n > 1 ? ' of the same shape and size' : ''}. Undo takes it back.`, 3000);
        ws.app.notify?.();
      },
      cancel: () => { ws.artSync([P.id]); },
    };
  }
  // Turn: a drag that starts on the face or close around it
  const fr = ws.artFace(P.id).frame;
  const near = onIt || Math.hypot(first.u, first.v) < Math.max(fr.w, fr.h) * 0.9;
  if (!near) return null;
  const a0 = ws.comp.art.get(P.id);
  if (ws.artEmpty(a0)) { ws.app.toast('This face has no artwork yet. Draw or Fill first, then turn it.', 3500); return null; }
  let last = Math.atan2(first.v, first.u), total = 0, changed = false;
  const base = a0.r || 0;
  return {
    move: (p) => {
      const q = ws.artPoint(p, P);
      if (!q) return;
      const ang = Math.atan2(q.v, q.u);
      let dl = ang - last;
      while (dl > Math.PI) dl -= 2 * Math.PI;
      while (dl < -Math.PI) dl += 2 * Math.PI;
      last = ang; total += dl; changed = true;
      const a = ws.comp.art.get(P.id);
      if (!a) return;
      a.r = base + total;
      ws.artSync([P.id]);
      ws.setTag(`Artwork turned ${Math.round(((a.r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 180 / Math.PI)}°`);
    },
    end: () => {
      ws.hideTag();
      const a = ws.comp.art.get(P.id);
      if (!a || !changed) return;
      // quarter turns snap, so a turn can be made exactly
      const q = Math.PI / 12;
      const s = Math.round(a.r / q) * q;
      if (Math.abs(a.r - s) < 0.07) a.r = s;
      ws.artTouch([P.id]);
      ws.pushHistory(before);
      ws.app.toast(`Artwork on ${`P${P.no}`} turned to ${Math.round(((a.r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 180 / Math.PI)}°. Only this face turned. Undo takes it back.`, 3500);
      ws.app.notify?.();
    },
    cancel: () => { const a = ws.comp.art.get(P.id); if (a) a.r = base; ws.artSync([P.id]); ws.hideTag(); },
  };
};

const down0 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (ws.state.tool === 'draw' && !override && !ws.placing && !this.active.has(ptr.id)) {
    if (ws.anim) ws.stopAnim();
    const g = this.beginDraw(ptr);
    if (g) { this.active.set(ptr.id, g); return true; }
    // A finger: a tap selects or fills, a drag turns the view. A controller or hand: the press does the tap.
    if (ptr.kind === 'screen') return false;
    this.active.set(ptr.id, { move: () => {}, end: () => ws.tap(ptr) });
    return true;
  }
  return down0.call(this, ptr, override);
};

const tap0 = W.tap;
W.tap = function (ptr) {
  if (this.state.tool === 'draw' && !this.anim && !this.placing) { this.drawTap(ptr); return; }
  return tap0.call(this, ptr);
};

// Choosing a right-toolbar tool, the picker or the Edit/Modify families puts Draw away.
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (this.state.draw && this.state.draw.on && key !== 'preview') this.setDraw(false);
  return setModeTool0.call(this, key);
};
const setMode0 = W.setMode;
W.setMode = function (m) {
  // The tab changes; Draw stays on and the face stays selected (it keeps its identity).
  const keep = this.state.draw && this.state.draw.on;
  const r = setMode0.call(this, m);
  if (keep) { this.state.mtool = null; this.state.tool = 'draw'; this.refreshStyles(); }
  return r;
};
