import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { ART_WIDTHS } from './art.js';

// Drawing: Brush and Fill, two buttons on the left (in every view of the
// workspace). Each keeps its own colour and opacity: Brush starts black,
// Fill white, both at 100%. The round control below Brush and Fill shows
// the active tool's colour: tap it to choose a colour in the system's colour
// picker, or drag it up or down to set the opacity of the next stroke or fill.
//
//  - Brush: drag on a face to draw on it. The stroke stays on the face where
//    it started (it is clipped at that face's edges). Brush strokes are
//    smooth and taper at both ends, at the default width (a tap leaves a
//    dot). Pen strokes from earlier versions keep their even line.
//  - Fill: tap inside an outline closed by strokes (one stroke, or several
//    that meet) to fill it; the outline stays on top. Tap the face's
//    background (anywhere not closed in, which includes the inside of an
//    outline left open) to colour the face beneath the artwork.
//
// Each stroke or fill is one Undo step and keeps the opacity it was made
// with. Tap the active tool again, or tap empty space, to stop drawing; a
// drag on empty space still turns the view.
//
// Brush and Fill share the model with the other tools, one at a time:
// choosing Shapes or 3D Objects (or opening their picker), or a tool on the
// right, puts drawing away at once (closing the picker leaves it off); a tap
// on Brush or Fill ends any adding of shapes or objects. Brush and Fill keep
// their colours and opacities meanwhile. Marks go on the face touched
// only. (The options "All matching faces", "Turn art" and "Clear" are no
// longer offered on screen; their code stays for drawings and tests.)

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

export const INK_START = { brush: { c: '#202026', o: 1 }, fill: { c: '#ffffff', o: 1 } };

W.initDraw = function () {
  this.state.draw = {
    on: false, tool: 'brush',
    brush: { c: INK_START.brush.c, o: INK_START.brush.o, style: 'brush', width: 1 },
    fill: { c: INK_START.fill.c, o: INK_START.fill.o },
    scope: 'one', turn: false,
  };
  this.drawSel = null;
  this.drawLast = null;
};

W.drawIsOn = function () { return !!(this.state.draw && this.state.draw.on); };
W.drawInk = function () { const d = this.state.draw; return d ? d[d.tool] : null; };

const NAME = { brush: 'Brush', fill: 'Fill' };

// Turn drawing on (with Brush or Fill) or off. On: any right-toolbar tool is
// put away and any adding of shapes or objects ends (with its pending
// confirm and its outline). Off: quietly when another tool takes over.
W.setDraw = function (on, tool = null) {
  if (!this.state.draw) this.initDraw();
  const d = this.state.draw;
  if (on && tool && d.on && d.tool !== tool) { this.drawUse(tool); return; }
  if (!!on === d.on) return;
  this.tools.finishAll();
  if (on && this.placing) this.cancelPlacing?.();
  this.placing = null; this.placeConfirm = null; this.hidePlacePreview?.(); this.showPlaceZone?.(false);
  this.clearDetach?.(false);
  this.linkClear?.();
  d.on = !!on;
  d.turn = false;
  if (on) {
    if (tool) d.tool = tool;
    this.state.mtool = null;
    this.state.tool = 'draw';
    this.drawSay();
  } else {
    this.state.tool = 'select';
    this.drawSel = null;
    if (!this.drawQuiet) this.app.toast(`${NAME[d.tool]} put away.`, 1800);
  }
  this.refreshStyles();
  this.app.notify?.();
};

// Another tool takes the model (adding shapes or objects, or their picker
// opening): drawing is put away without a message of its own, so the
// button's highlight and the round control go at once.
W.drawPutAway = function () {
  if (!this.drawIsOn()) return false;
  this.drawQuiet = true;
  try { this.setDraw(false); } finally { this.drawQuiet = false; }
  // (a Brush or Fill instruction still showing would now be wrong: it goes too)
  if (/^(Brush|Fill|Turn art):/.test(String(this.app.statusText || ''))) { this.app.statusText = ''; this.app.clearToast?.(); }
  return true;
};

// The Brush or Fill button: start that tool, switch to it, or (the active
// tool tapped again) stop drawing.
W.drawButton = function (tool) {
  const d = this.state.draw || (this.initDraw(), this.state.draw);
  if (d.on && d.tool === tool) this.setDraw(false);
  else if (d.on) this.drawUse(tool);
  else this.setDraw(true, tool);
};

W.drawUse = function (tool) {
  const d = this.state.draw;
  if (d.tool === tool && !d.turn) return;
  this.tools.finishAll();
  d.tool = tool;
  d.turn = false;
  this.drawSay();
  this.app.notify?.();
};

W.drawSay = function () {
  const d = this.state.draw;
  if (d.turn) { this.app.toast('Turn art: drag around a face to turn its artwork (only that face turns). Tap Turn art again to draw.', 4500); return; }
  this.app.toast(d.tool === 'brush'
    ? 'Brush: drag on a face to draw. Tap Brush again, or empty space, to finish.'
    : 'Fill: tap inside a closed outline to fill it, or on a face\'s background to colour the face beneath the artwork. Tap Fill again, or empty space, to finish.', 5000);
};

// Colour, opacity, and Brush's kind and width (for the active tool unless named).
W.setInk = function (key, value, tool = null) {
  const d = this.state.draw || (this.initDraw(), this.state.draw);
  const ink = d[tool || d.tool];
  if (key === 'o') value = Math.min(1, Math.max(0.05, Math.round(value * 20) / 20));
  if (ink[key] === value) return;
  ink[key] = value;
  this.app.notify?.();
};

// Brush's size, as a fraction of the edge length (a drag on the round
// control sets it; strokes already made keep theirs), and its diameter in mm.
W.brushWidth = function () {
  const d = this.state.draw || (this.initDraw(), this.state.draw);
  return d.brush.wf || ART_WIDTHS[d.brush.width] || ART_WIDTHS[1];
};
W.setBrushWidth = function (wf) {
  const d = this.state.draw || (this.initDraw(), this.state.draw);
  const lo = 0.0005 / this.edgeLen, hi = 0.02 / this.edgeLen;   // 0.5 mm to 20 mm across
  d.brush.wf = Math.min(hi, Math.max(lo, wf));
  this.app.notify?.();
};
W.brushMM = function () { return this.brushWidth() * this.edgeLen * 1000; };

W.setDrawOption = function (key, value) {
  const d = this.state.draw || (this.initDraw(), this.state.draw);
  if (d[key] === value) return;
  d[key] = value;
  if (key === 'turn') this.drawSay();
  if (key === 'scope') this.app.toast(value === 'all' ? 'All matching faces: each stroke or fill is repeated on every face of the same shape and size.' : 'Only the face you draw on.', 3500);
  this.app.notify?.();
};

// A tap while drawing: Fill fills; empty space stops drawing.
W.drawTap = function (ptr) {
  const hit = ptr.pick();
  const d = this.state.draw;
  if (!hit || !hit.panel) {
    // (a tap on the preview is not empty space: it follows the model, so it is left as it is)
    if (this.previewIsOn?.() && this.pvItems && this.pvItems.length && ptr.ray && this.pvPick && this.pvPick(ptr.ray)) { this.app.toast('Draw on the model; the preview follows it.', 2500); return; }
    this.setDraw(false);
    return;
  }
  const P = hit.panel;
  if (d.turn) { this.app.toast('Drag around the face to turn its artwork.', 2500); return; }
  if (d.tool === 'fill') this.drawFillAt(P, ptr);
};

// Fill at the point tapped on face P: the area closed by strokes around it,
// or (none closes it in) the face beneath the artwork.
W.drawFillAt = function (P, ptr) {
  const d = this.state.draw;
  const q = this.artPoint(ptr, P);
  if (!q) return;
  const r = this.artRegionAt(P.id, q.u, q.v);
  if (r.kind === 'none') { this.app.toast(r.onLine ? 'Tap inside the outline (not on the line itself).' : 'Tap on the face.', 2500); return; }
  const t0 = performance.now();
  const before = this.snapshot();
  const all = d.scope === 'all';
  const c = d.fill.c, o = d.fill.o;
  let n;
  if (r.kind === 'region') n = this.artAddRegion(P.id, r, c, o, all);
  else n = this.artSetBackground(P.id, c, o, all);
  this.pushHistory(before);
  this.drawLast = P.id;
  // what changed, outlined for a moment: the enclosed region, or the face (less its filled regions)
  const a = this.comp.art.get(P.id);
  const g = r.kind === 'region' && a && a.g ? a.g[a.g.length - 1] : null;
  this.artFlash?.(P.id, r.kind === 'region' ? 'region' : 'background', g);
  const what = r.kind === 'region' ? 'Enclosed region filled' : 'Face filled';
  const more = n > 1 ? ` (${n} faces)` : '';
  const see = o < 1 ? ` · ${Math.round(o * 100)}%, see-through` : '';
  this.app.toast(`${what}${more}${see}`, 2200);
  // (Info, under Details: the face, what the tap reached, and how long it took to show)
  const sync = performance.now() - t0;
  const log = (first) => this.app.ui2?.logDetail?.(`Fill on P${P.no}: ${r.kind === 'region' ? 'the enclosed region tapped' : 'the face beneath its artwork (no outline closes in the spot tapped)'}${more}, ${c} at ${Math.round(o * 100)}%${o < 1 ? ' (see-through)' : ''}. Worked out in ${Math.round(sync)} ms${first != null ? `, on screen ${Math.round(first)} ms after the tap` : ''}. Undo takes it back.`);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => log(performance.now() - t0)));
  else log(null);
  this.app.notify?.();
};

W.drawClear = function () {
  const id = this.drawLast;
  const P = id && this.shell.panelById.get(id);
  if (!P) { this.app.toast('Draw or fill on a face first; Clear removes the artwork of the face drawn on last.', 3500); return; }
  const before = this.snapshot();
  const n = this.artClearFace(P.id, this.state.draw.scope === 'all');
  if (!n) { this.app.toast(`P${P.no} has no artwork.`, 2500); return; }
  this.pushHistory(before);
  this.app.toast(`Artwork cleared on ${n === 1 ? `P${P.no}` : `${n} faces`}. Undo brings it back.`, 3000);
  this.app.notify?.();
};

// ----------------------------------------------------------------- gestures

// Brush (a drag on a face draws on it; a tap leaves a dot) and Turn art (a
// drag around a face turns its artwork). Anything else returns null: on a
// screen a tap then fills or stops drawing, and a drag turns the view.
T.beginDraw = function (ptr) {
  const ws = this.ws;
  const d = ws.state.draw;
  if (!d || !d.on) return null;
  const hit = ptr.pick();
  const P = hit && hit.panel;
  if (!P || !ws.meshes.get(P)) return null;
  const first = ws.artPoint(ptr, P);
  if (!first) return null;
  const before = ws.snapshot();
  if (d.turn) return ws.drawTurnGesture(P, first, before);
  if (d.tool !== 'brush') return null;
  const ink = d.brush;
  const kind = ink.style === 'pen' ? null : 'brush';
  const w = (ink.wf || ART_WIDTHS[ink.width]) * ws.edgeLen;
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
    const stored = pts.map(([x, y]) => ws.artFromView(a, ws.artFace(P.id).frame, x, y));
    const st = { c: ink.c, w, p: stored.flat() };
    if (kind) st.k = kind;
    if (ink.o < 1) st.o = ink.o;
    a.s.push(st);
    ws.artSync([P.id], { live: true });
    a.s.pop();
  };
  live();
  const drop = () => { const a = ws.comp.art.get(P.id); if (a && ws.artEmpty(a)) ws.comp.art.delete(P.id); ws.artSync([P.id]); };
  return {
    move: (p) => { moved = true; add(ws.artPoint(p, P)); live(); },
    end: () => {
      if (!pts.length) { drop(); return; }
      const n = ws.artAddStroke(P.id, pts, ink.c, w, d.scope === 'all', { k: kind, o: ink.o });
      ws.pushHistory(before);
      ws.drawLast = P.id;
      ws.app.toast(`${moved && pts.length > 1 ? 'Stroke' : 'Dot'} drawn on ${n === 1 ? `P${P.no}` : `${n} faces of the same shape and size`}. Undo takes it back.`, 2500);
      ws.app.notify?.();
    },
    cancel: () => drop(),
  };
};

// Turn art: a drag that starts on a face with artwork turns it about the face's middle.
W.drawTurnGesture = function (P, first, before) {
  const ws = this;
  const a0 = ws.comp.art.get(P.id);
  if (ws.artEmpty(a0)) { ws.app.toast('This face has no artwork yet. Draw or fill first, then turn it.', 3500); return null; }
  let last = Math.atan2(first.v, first.u), total = 0, changed = false;
  const base = a0.r || 0;
  const deg = (r) => Math.round(((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 180 / Math.PI);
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
      ws.setTag(`Artwork turned ${deg(a.r)}°`);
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
      ws.drawLast = P.id;
      ws.app.toast(`Artwork on P${P.no} turned to ${deg(a.r)}°. Only this face turned. Undo takes it back.`, 3500);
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
    // A finger: a tap fills or stops drawing, a drag turns the view. A controller or hand: the press does the tap.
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

// Choosing a right-toolbar tool puts drawing away (Preview, a view toggle, does not).
// (Shapes, 3D Objects and their picker put it away too: see startPlacing in
// workspace1.js and openPicker in ui2.js.)
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  if (this.state.draw && this.state.draw.on && key !== 'preview') this.setDraw(false);
  return setModeTool0.call(this, key);
};
const setMode0 = W.setMode;
W.setMode = function (m) {
  // The tab changes; drawing stays on.
  const keep = this.state.draw && this.state.draw.on;
  const r = setMode0.call(this, m);
  if (keep) { this.state.mtool = null; this.state.tool = 'draw'; this.refreshStyles(); }
  return r;
};
