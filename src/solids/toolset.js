// The simplified toolset. The right toolbar is Edit · Recess · Fold · Delete,
// then Move · Cut & Join · Mirror. The round control at the left (under
// Brush and Fill) is each tool's one switch:
//
//  - Edit: a pentagon leaf. Off (each time Edit is chosen) is Earlier Edit;
//    on is Edit with folds.
//  - Fold: two hinged panels and a curved arrow (the folded cube is Fold's
//    toolbar button). On, Fold (each time Fold is chosen; the arrow lifts
//    the panel) a tap folds the panel toward 3D; off, Unfold (the arrow
//    brings it down) a tap unfolds it toward flat. Where a panel has several
//    hinges to turn about, they light up on the model and a tap near one
//    turns it. A drag still swings the panel to any angle either way.
//  - Delete: a pentagon. Off (each time Delete is chosen) deletes as before;
//    on, a tap on a face of a 3D model selects that face (green), and a tap
//    on it again takes that face and its net panel away, leaving an opening
//    in the same model. One Undo brings it back.
//  - Move: a swirl. On (each time Move is chosen) a drag turns the object,
//    and a drag up or down on the swirl raises or lowers it; off, a drag
//    slides it along the table.
//  - With no tool, after 2D: the round control steps through the valid
//    layouts of the selected net and shows which one, such as 2/10.
//
// 2D also spaces pieces apart when they lie too close (no separate Arrange).
// Brush's circle sets the brush size by a drag (ui2.js); its diameter shows.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { MODE_TOOLS } from './modes.js';

const W = SolidsWorkspace.prototype;
const FLAT = (0.5 * Math.PI) / 180;
const CHOICE = ['#4f8fff', '#c46bff', '#21c7b4', '#ff6fa8', '#9ccc3c', '#ffb020'];
const keyOf = (e) => e.uses.map((u) => u.panel.id).sort().join('|');
const pairKey = (e) => e.uses.map((u) => `${u.panel.id}#${u.i}`).sort().join('|');
const useKey = (p, i) => `${p.id}#${i}`;

// ------------------------------------------------------------ the toolbar

{
  const tools = MODE_TOOLS.shape;
  const by = (k) => tools.find((t) => t.key === k);
  const order = ['modify', 'recess', 'fold', 'remove', 'move', 'cut', 'mirror', 'rotate', 'preview'];
  tools.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const rot = by('rotate');
  // Move's swirl, not a button of its own: choosing Move starts here, so its
  // notes speak as Move
  if (rot) { rot.group = 0; rot.hidden = true; rot.name = 'Move'; }
  const set = (k, tip) => { const t = by(k); if (t) t.tip = tip; };
  set('modify', 'Drag a corner or an edge. The leaf at the left switches the style: off is Earlier Edit (corners and edges of flat panels; a tap on an edge switches hinge and cut), on is Edit with folds (grab a corner, an edge or a face of a closed solid; a face bent out of plane shows its diagonal fold and the net is worked out again)');
  set('fold', 'Tap a folded panel to open it toward flat (the round control at the left starts on Unfold); tap the round control for Fold, and a tap folds a panel toward 3D. Where it can turn about several hinges they light up: tap near the one you want. A drag swings it to any angle');
  set('remove', 'Tap what to delete: it turns green; tap it again to delete it. With the pentagon at the left on, a tap selects one face of a 3D model and the second tap takes it away, leaving an opening');
  set('rotate', 'the round control at the left is on (a turning arrow): drag an object to turn it in any direction, and drag the round control up or down to raise or lower it. Tap it to slide the object along the table instead');
  set('move', 'the round control at the left is off (four arrows): drag an object to slide it along the table; near a matching free edge of another piece it snaps on and joins. Tap it to turn and lift it again');
}

// Which round control shows at the left now: 'edit', 'fold', 'delete',
// 'move', 'recess' (its guides), 'layouts', or null.
W.roundKind = function () {
  if (this.placing || this.drawIsOn?.()) return null;
  const t = this.state.mtool;
  if (t === 'modify') return 'edit';
  if (t === 'fold') return 'fold';
  if (t === 'remove') return 'delete';
  if (t === 'move' || t === 'rotate') return 'move';
  if (t === 'recess') return 'recess';
  if (!t && this.layoutCycle && this.layoutTarget()) return 'layouts';
  return null;
};

// Is the round control on?
W.roundOn = function () {
  switch (this.roundKind()) {
    case 'edit': return this.editStyle === 'folds';
    case 'fold': return this.foldOn !== false;
    case 'delete': return !!this.delFace;
    case 'move': return this.state.mtool === 'rotate';
    case 'recess': return !!this.recessGuides;
    default: return false;
  }
};

// A tap on the round control.
W.roundTap = function () {
  const k = this.roundKind();
  if (this.tools?.active?.size) return;
  if (k === 'edit') { this.setEditStyle(this.editStyle === 'folds' ? 'earlier' : 'folds'); return; }
  if (k === 'fold') { this.setFoldOn(this.foldOn === false); return; }
  if (k === 'delete') { this.setDelFace(!this.delFace); return; }
  if (k === 'move') { this.setSwirl(this.state.mtool !== 'rotate'); return; }
  if (k === 'recess') { this.setRecessGuides?.(!this.recessGuides); return; }
  if (k === 'layouts') this.cycleLayout();
};

// Choosing a tool: each switch starts in its own state.
const setModeTool0 = W.setModeTool;
W.setModeTool = function (key) {
  // Move's button is pressed while the swirl turns: a tap on it puts Move away
  if (key === 'move' && this.state.mtool === 'rotate' && !this.swirling) key = 'rotate';
  // Move starts with its swirl on (a drag turns, the swirl lifts); turning
  // the swirl off brings back sliding along the table
  else if (key === 'move' && this.state.mtool !== 'move' && !this.swirling) key = 'rotate';
  const was = this.state.mtool;
  if (key !== 'modify' || was !== 'modify') this.editStyle = 'earlier';
  // Fold starts off (Unfold) each time it is chosen: the first tap on a
  // folded panel opens it toward flat; turning the round control on folds
  // toward 3D.
  this.foldOn = false;
  this.delFace = false;
  this.delClear?.(false);
  this.layoutCycle = false;
  return setModeTool0.call(this, key);
};

// Edit's leaf: the note says which style is on.
const setEditStyle0 = W.setEditStyle;
W.setEditStyle = function (style) {
  const r = setEditStyle0.call(this, style);
  this.app.notify?.();
  return r;
};

// ------------------------------------------------------------- Move's swirl

W.setSwirl = function (on) {
  const cur = this.state.mtool;
  if (cur !== 'move' && cur !== 'rotate') return;
  if (on === (cur === 'rotate')) return;
  if (this.joy) this.joyEnd?.();
  const keep = this.selComp;
  this.swirling = true;
  try { setModeTool0.call(this, on ? 'rotate' : 'move'); } finally { this.swirling = false; }
  if (keep && keep.size) { this.selComp = keep; this.refreshStyles(); }
  this.note(on ? 'Turn and lift: drag the object to turn it; drag the round control up or down to raise or lower it.' : 'Slide: drag the object to slide it along the table.');
  this.app.notify?.();
};

// An Info line (not a floating message).
W.note = function (t, attention = false) {
  const ui = this.app.ui2;
  if (ui && typeof document !== 'undefined' && document.body.classList.contains('ws')) { this.app.statusText = t; ui.noteAction(t, { attention }); }
  else this.app.toast(t, 5000);
};

// ------------------------------------------------------------------- Fold

W.setFoldOn = function (on) {
  this.foldOn = !!on;
  this.tapClear?.(true);
  this.refreshStyles();
  this.note(on ? 'Fold toward 3D: tap a panel to fold it up.' : 'Unfold toward flat: tap a panel to lay it flat.');
  this.app.notify?.();
};

// The hinges a tap on P turns, in the direction the cube asks for.
W.foldChoices = function (P) {
  const { opts, why, table } = this.tapHinges(P);
  const up = this.foldOn !== false;
  const ok = opts.filter((o) => (Math.abs(this.foldOf(o.e)) < FLAT) === up);
  return { opts: ok, all: opts, why, table };
};

const foldTap0 = W.foldTap;
W.foldTap = function (hit) {
  const P = hit && hit.panel;
  if (!P) return foldTap0.call(this, hit);
  if (this.anim) this.stopAnim();
  const up = this.foldOn !== false;
  // A choice asked for: a tap near one of the lit hinges (on either side) turns it.
  const pend = this.tapPending && this.tapPending.kind === 'choose' ? this.tapPending : null;
  if (pend) {
    const near = hit.local ? this.edgeNear(P, hit.local, 0.3) : null;
    const c = near && pend.choices.find((x) => x.key === keyOf(near));
    const Q = this.shell.panelById.get(pend.pid);
    if (c && Q) {
      this.tapClear();
      const plan = this.tapPlanFor(near, Q);
      this.tapAct(near, Q, plan.error ? null : plan);
      return;
    }
    if (P.id !== pend.pid) this.tapClear();
  }
  // Off: a tap opens the form toward its net where it can (tapopen.js)
  if (!up) {
    const d = this.tapDecide?.(P);
    if (d) { this.tapClear(); this.tapOpen(P, d); return; }
  }
  const { opts, all, table } = this.foldChoices(P);
  if (!opts.length) {
    this.tapClear();
    if (all.length && !up && this.lyingFlat(P)) {
      // On the table, with the round control at Unfold: name a raised face
      // that can open now (its hinge in green), or say that all lies flat.
      const comp = [...this.shell.hingeComponent(P)].filter((p) => p !== P && !this.lyingFlat(p));
      const cy = (p) => this.shell.worldPoly(p).reduce((a, v) => a + v.y, 0) / p.verts.length;
      comp.sort((a, b) => cy(b) - cy(a));
      const sug = comp.length && this.tapOpenSuggest ? this.tapOpenSuggest(comp.slice(0, 6), new Set([P.id])) : null;
      if (sug) this.tapMarks = new Map(sug.e.uses.map((u) => [`${u.panel.id}#${u.i}`, '#2fbf71']));
      this.refreshStyles();
      this.note(sug ? `P${P.no} lies flat on the table, so there is nothing to open there. Tap P${sug.panel.no} to open it (its hinge in green), or set the round control to Fold to fold P${P.no} up.`
        : comp.length ? `P${P.no} lies flat on the table, so there is nothing to open there. Tap a raised face to open it, or set the round control to Fold to fold P${P.no} up.`
          : `P${P.no} stays: the net lies flat. Set the round control to Fold to fold it up.`, true);
      return;
    }
    if (all.length) {
      this.refreshStyles();
      this.note(up ? `P${P.no} stays: it is already folded about its hinges, and the round control is set to Fold. Tap the round control for Unfold to open it, or drag it to another angle.` : `P${P.no} stays: it is already flat about its hinges, and the round control is set to Unfold. Tap the round control for Fold to fold it up, or drag it to another angle.`, true);
      return;
    }
    return foldTap0.call(this, hit);   // (its own reasons: the table holds it, no hinge)
  }
  let pick = null;
  const near = hit.local ? this.edgeNear(P, hit.local, 0.2) : null;
  if (near) pick = opts.find((o) => o.e === near) || null;
  if (!pick && opts.length === 1) pick = opts[0];
  if (!pick) { this.tapAskHinge(P, opts); return; }
  void table;
  this.tapAct(pick.e, P, pick.plan);
};

// Several hinges: they light up on the model; a tap near one turns it.
W.tapAskHinge = function (P, opts) {
  const marks = new Map();
  const choices = opts.map((o, k) => {
    const color = CHOICE[k % CHOICE.length];
    for (const u of o.e.uses) marks.set(useKey(u.panel, u.i), color);
    return { key: keyOf(o.e), no: o.e.no, swings: o.plan.P.no, stays: o.plan.Q.no, n: o.plan.moving.length, color };
  });
  this.tapMarks = marks;
  this.tapPending = { kind: 'choose', pid: P.id, choices };
  const names = choices.map((c) => `P${c.stays}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
  this.note(`P${P.no} can ${this.foldOn !== false ? 'fold' : 'unfold'} about ${opts.length} hinges (lit in colour, toward ${list}): tap P${P.no} near the one you want.`, true);
  this.refreshStyles();
};

// No Fold bar: the model and Info say it all.
W.foldBarSync = function () {
  const on = this.state.mtool === 'fold' && !this.placing;
  if (!on && (this.tapActive || this.tapPending)) this.tapClear(true);
  if (typeof document === 'undefined') return;
  const bar = document.querySelector('#foldBar');
  if (bar && !bar.hidden) bar.hidden = true;
  document.body.classList.remove('folding');
};

// ---------------------------------------------------------------- Delete

W.setDelFace = function (on) {
  this.delFace = !!on;
  this.delClear?.();
  this.note(on ? 'Delete a face: tap a face of a 3D model (it turns green), then tap it again to take it away and leave an opening.' : 'Delete: tap what to delete, then tap the green target again.');
  this.app.notify?.();
};

const removeAt0 = W.removeAt;
W.removeAt = function (hit) {
  if (!this.delFace || this.state.mode !== 'shape') return removeAt0.call(this, hit);
  const P = hit.panel;
  if (!P) return;
  const d = this.delPending;
  if (d) {
    if (d.kind === 'face' && d.panelIds.has(P.id)) { this.deleteFace(); return; }
    this.delClear();
    this.note('Nothing deleted.');
    return;
  }
  const comp = this.componentOf(P);
  if (comp.every((p) => this.lyingFlat(p))) {
    this.note(`P${P.no} lies in a flat net: an opening is made in a 3D model. Turn the pentagon off to delete this panel, or fold the net first.`, true);
    return;
  }
  if (!this.isPiecePanel?.(P)) { this.note('That face cannot be taken away on its own.', true); return; }
  if (comp.length < 2) { this.note('A single face has nothing left around it: turn the pentagon off to delete it.', true); return; }
  this.delPending = { kind: 'face', panelIds: new Set([P.id]), pieceIds: [P.solidId], no: P.no, n: P.verts.length, faces: 1 };
  this.refreshStyles();
  this.note(`Face P${P.no} (green): tap it again to take it away and leave an opening; tap elsewhere to keep it.`, true);
};

// Take one face (and its net panel) out of a model: the faces around it stay
// where they are, and the faces still meeting each other stay joined (the
// hinges are worked out again where the face held them together).
W.deleteFace = function () {
  const d = this.delPending;
  if (!d || d.kind !== 'face') return;
  this.delPending = null;
  const sh = this.shell;
  const P = sh.panelById.get([...d.panelIds][0]);
  if (!P) { this.refreshStyles(); return; }
  const comp = this.componentOf(P).filter((p) => p !== P);
  const keep = new Set(comp.map((p) => p.id));
  const before = this.snapshot();
  // where the remaining faces meet now: the joins to keep (hinges first)
  const hingeKeys = [];
  const seen = new Set(), parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const p of comp) parent.set(p.id, p.id);
  const edges = [];
  for (const p of comp) {
    for (const e of p.edges) {
      if (!e.shared || e.uses.length !== 2) continue;
      const [a, b] = e.uses.map((u) => u.panel);
      if (!keep.has(a.id) || !keep.has(b.id)) continue;
      const k = keyOf(e);
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ e, hinge: e.type === 'hinge' });
    }
  }
  edges.sort((x, y) => (y.hinge ? 1 : 0) - (x.hinge ? 1 : 0));
  for (const { e } of edges) {
    const [a, b] = e.uses.map((u) => u.panel.id);
    const ra = find(a), rb = find(b);
    if (ra === rb) continue;
    parent.set(ra, rb);
    const [u, v] = e.uses;
    hingeKeys.push([useKey(u.panel, u.i), useKey(v.panel, v.i)].sort().join('|'));
  }
  const pid = P.solidId;
  this.rebuildKeep((st) => {
    this.comp.removePiece(pid);
    // an edge that now holds the rest together turns into a hinge
    const promote = new Set(hingeKeys.filter((k) => { const o = st.edges.get(k); return o && o.type !== 'hinge'; }));
    for (const k of promote) st.edges.delete(k);
    this.comp.seams = this.comp.seams.filter((x) => !promote.has([...x].sort().join('|')));
    st.bases = st.bases.filter((id) => keep.has(id));
  }, { hinges: hingeKeys, after: () => this.tidyBases?.() });
  this.pushHistory(before);
  this.note(`Face P${d.no} taken away: the model has an opening there, and its net lost that panel. Undo brings it back.`);
  this.app.notify?.();
};

// ---------------------------------------------------------- 2D and layouts

// The net the layout control works on: the one selected, else the only flat
// net of two faces or more.
W.layoutTarget = function () {
  const sh = this.shell;
  const flatNet = (c) => c.length >= 2 && c.every((p) => this.lyingFlat(p));
  const sel = this.selComp && this.selComp.size ? [...this.selComp].find((p) => sh.panelById.get(p.id) === p) : null;
  if (sel) { const c = this.componentOf(sel); return flatNet(c) ? c : null; }
  const nets = sh.pieces().filter(flatNet);
  return nets.length === 1 ? nets[0] : null;
};

// The layouts the round control steps through for a flat net: the one it
// has (1), then the other overlap-free single nets found for its form, each
// once (not the same layout turned or mirrored). The count is what was
// found; one layout (a net cut into pieces, say) shows 1/1.
// The list is kept for each object (its faces and their shapes), so the
// round control and Export → Paper Pattern → SVG show the same layouts, in
// the same order, with the same numbers.
const hingeKey = (sh, c) => { const ids = new Set(c.map((p) => p.id)); return sh.edges.filter((e) => e.uses.length === 2 && e.type === 'hinge' && e.uses.every((u) => ids.has(u.panel.id))).map(pairKey).sort().join(';'); };
const shapeKey = (c) => c.map((p) => p.verts.map((v) => `${v.x.toFixed(4)},${v.y.toFixed(4)},${(v.z || 0).toFixed(4)}`).join(' ')).join('|');
W.layoutList = function (c, { compute = true } = {}) {
  const ids = c.map((p) => p.id).sort().join(',');
  const hk = hingeKey(this.shell, c);
  const shape = shapeKey([...c].sort((a, b) => (a.id < b.id ? -1 : 1)));
  const cache = this.layoutCache || (this.layoutCache = new Map());
  if (this.layoutData === null && cache.size) cache.clear();   // (2D starts the count again)
  const L = cache.get(ids);
  if (L && L.shape === shape) {
    const i = L.list.findIndex((x) => x.key === hk);
    if (i >= 0) { L.index = i; this.layoutData = L; return L; }
  }
  if (!compute) return null;
  const keep = (d) => { d.shape = shape; cache.set(ids, d); while (cache.size > 8) cache.delete(cache.keys().next().value); return (this.layoutData = d); };
  const f = this.unfoldSub(c);
  if (f.error) return keep({ ids, list: [{ key: hk }], index: 0, why: f.error });
  const { sub, curSet, flatPose } = f;
  const sigOf = (h) => { flatPose(h); return this.layoutSig(sub.panels.map((p) => sub.worldPoly(p))); };
  const list = [{ key: hk, sig: sigOf(curSet), hinges: curSet }];
  const found = sub.findNets(30, 600, 11);
  for (const h of found.nets) {
    const sig = sigOf(h);
    if (list.some((o) => o.sig === sig)) continue;
    list.push({ key: [...h].map(pairKey).sort().join(';'), sig, hinges: h });
  }
  return keep({ ids, list, index: 0, sub, closed: f.closed, flatPose });
};

// What the round control shows: n and N of the layouts found ('' while
// they are being counted).
W.layoutLabel = function () {
  const c = this.layoutTarget();
  if (!c) return '';
  const L = this.layoutList(c, { compute: false });
  if (L) return `${L.index + 1}/${L.list.length}`;
  // (counted just after this frame, then shown)
  if (!this.layoutCounting) {
    this.layoutCounting = true;
    setTimeout(() => { this.layoutCounting = false; const t = this.layoutTarget(); if (t) this.layoutList(t); this.app.notify?.(); }, 30);
  }
  return '';
};

W.cycleLayout = function () {
  const c = this.layoutTarget();
  if (!c) { this.note('Select a flat net first: tap it.', true); return; }
  const L = this.layoutList(c);
  if (L.list.length < 2) {
    this.note(L.why ? `This net keeps its layout: ${L.why}.` : 'This is the only valid layout found for this net, so it stays as it is.', true);
    this.app.notify?.();
    return;
  }
  const next = (L.index + 1) % L.list.length;
  const opt = L.list[next];
  const F = L.flatPose(opt.hinges);
  const Ms = new Map(L.sub.panels.map((p) => [p.id, p.M.clone()]));
  const root = F.roots[0];
  const before = this.snapshot();
  const ok = this.applyAlternate(c, { sub: L.sub, choice: { hinges: opt.hinges, Ms }, closed: L.closed, root: root ? root.id : null });
  if (!ok.ok) {
    this.restoreSnapshot(before);
    this.note(`Layout ${next + 1} of ${L.list.length} cannot be laid here: ${ok.why}. The net stays as it is.`, true);
    this.app.notify?.();
    return;
  }
  this.pushHistory(before);
  L.index = next;
  const now = this.componentOf(this.shell.panelById.get(c[0].id) || c[0]);
  this.selComp = new Set(now);
  this.selTap = this.selComp;
  this.refreshStyles();
  this.note(`Layout ${next + 1} of ${L.list.length} for this net. Undo goes back to the one before.`);
  this.app.notify?.();
};

// 2D: unfold, then space pieces apart if they lie too close.
const unfold0 = W.unfoldNets;
W.unfoldNets = function (mode) {
  const h0 = this.history.length;
  const out = unfold0.call(this, mode);
  this.layoutCycle = true;
  this.layoutData = null;
  const space = () => {
    if (!this.netsCrowded()) return;
    const h1 = this.history.length;
    this.arrangeAll();
    // one Undo step for 2D: back to before the unfold
    if (this.history.length > h1 && h1 > h0) this.history.length = h1;
    // (Info keeps what 2D did, and says the pieces were spaced apart)
    const sum = this.lastUnfold && this.lastUnfold.summary;
    if (sum && this.anim && this.anim.label === 'layflat') this.anim.prefix = `${sum.replace(/\.? ?·? details in Info$/, '.')} Pieces spaced apart.`;
  };
  if (this.anim) { const prev = this.anim.onDone; this.anim.onDone = () => { if (typeof prev === 'function') prev(); space(); this.app.notify?.(); }; } else space();
  this.app.notify?.();
  return out;
};

// Do any two flat pieces on the table (separate objects, or the pieces of
// one net cut apart) lie closer than a gap, seen from above?
W.netsCrowded = function () {
  const sh = this.shell;
  const pieces = sh.hingePieces();
  if (pieces.length < 2) return false;
  const gap = this.edgeLen * 0.15;
  const polys = pieces.map((c) => c.map((p) => sh.worldPoly(p).map((v) => new THREE.Vector2(v.x, v.z))));
  const boxes = polys.map((ps) => { const b = new THREE.Box2(); for (const q of ps) for (const v of q) b.expandByPoint(v); return b; });
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (Math.max(a.min.x - b.max.x, b.min.x - a.max.x) >= gap || Math.max(a.min.y - b.max.y, b.min.y - a.max.y) >= gap) continue;
      if (piecesGap(polys[i], polys[j]) < gap) return true;
    }
  }
  return false;
};

// The least distance between two sets of flat polygons (0 where they touch
// or overlap).
const segDist = (p, q, r, s) => {
  const d = (a, b, c) => { const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, c.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-18))); return a.clone().addScaledVector(ab, t).distanceTo(c); };
  const cr = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = cr(p, q, r), d2 = cr(p, q, s), d3 = cr(r, s, p), d4 = cr(r, s, q);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(d(p, q, r), d(p, q, s), d(r, s, p), d(r, s, q));
};
const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const piecesGap = (A, B) => {
  let m = Infinity;
  for (const a of A) for (const b of B) {
    if (inside(a[0], b) || inside(b[0], a)) return 0;
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
      m = Math.min(m, segDist(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]));
      if (m === 0) return 0;
    }
  }
  return m;
};

// 3D (and adding, drawing) puts the layout control away.
for (const k of ['topRefold', 'startPlacing', 'setDraw']) {
  const f = W[k];
  if (f) W[k] = function (...a) { this.layoutCycle = false; return f.apply(this, a); };
}

// (a second tap on the green face, wherever the tap is routed from)
const deleteConfirm0 = W.deleteConfirm;
W.deleteConfirm = function () {
  if (this.delPending && this.delPending.kind === 'face') { this.deleteFace(); return; }
  return deleteConfirm0.call(this);
};
