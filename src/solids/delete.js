// Delete (right toolbar) takes away what you mean to delete, in two taps:
// the first tap shows the exact target in green, a second tap on the green
// target deletes it, and a tap anywhere else keeps it (nothing changes).
//
//  - A net lying flat (loose shapes, a net on the table or raised level):
//    the target is the panel tapped. A tap right on the edge between two
//    flat faces targets that edge instead: both faces turn green and the
//    second tap merges them into one face.
//  - A 3D form made of several constituent solids (3D Objects joined face
//    to face, or a form of shapes joined to them): the target is the one
//    solid under the tap. Deleting it removes it as a unit; the others stay
//    where they are, and a face that was hidden where it met them (a mating
//    face) shows again, so they stay closed. Which solid a face belongs to
//    comes from where the faces are now (units.js), so a face added later to
//    repair a solid takes the same solid as its original faces.
//  - A 3D form with no separate solids (one 3D object, or a form folded from
//    shapes by hand or with Refold): the target is the whole form. To take
//    one face off a folded form, Unfold it and tap that face.
// Each deletion is one Undo step. The Preview, if on, stays on while a
// target is shown or dropped, and follows the deletion.

import { SolidsWorkspace } from './workspace.js';
import { MODE_TOOLS } from './modes.js';
import { TEMPLATES } from './polyhedra.js';

const W = SolidsWorkspace.prototype;

{
  const t = MODE_TOOLS.shape && MODE_TOOLS.shape.find((x) => x.key === 'remove');
  if (t) t.tip = 'Tap what to delete: it turns green (a panel of a flat net, or the solid under your finger on a 3D form). Tap the green target again to delete it; tap anywhere else to keep it. On a flat net, a tap right on the edge between two faces targets that edge, and the second tap merges the two faces';
}

const shapeName = (n) => (n === 3 ? 'Triangle' : n === 4 ? 'Square' : n === 5 ? 'Pentagon' : n === 6 ? 'Hexagon' : `${n}-sided face`);

// What a tap on P in a 3D form deletes: { pieces, panels, kind, name }.
// The solid P belongs to now (units.js), whatever made its faces: a
// replacement face takes the same cube as the cube's original faces.
W.deleteScope = function (P) {
  const comp = this.componentOf(P);
  const all = this.objectPieces(comp);
  const pc = this.comp.piece(P.solidId);
  const U = this.solidUnits(comp);
  const u = U.unitOf.get(P.id);
  if (U.units.length > 1 && u) return { pieces: u.pieces, panels: u.panels, kind: 'solid', name: u.name, others: U.units.length - 1 };
  const one = U.units.length === 1 ? U.units[0] : null;
  const fromObject = pc && pc.origin != null && all.every((x) => x.origin === pc.origin);
  const name = one && one.name !== 'solid' && one.name !== 'part' ? one.name : fromObject ? (TEMPLATES[pc.kind]?.name || 'solid').toLowerCase() : 'form';
  return { pieces: all, panels: comp, kind: 'form', name, own: !fromObject };
};

W.delClear = function (refresh = true) {
  if (!this.delPending) return;
  this.delPending = null;
  if (refresh) this.refreshStyles();
};

const removeAt0 = W.removeAt;
W.removeAt = function (hit) {
  if (this.state.mode !== 'shape') return removeAt0.call(this, hit);
  const P = hit.panel;
  if (!P) return;
  // The second tap: on the green target, delete it; anywhere else, keep it.
  const d = this.delPending;
  if (d) {
    if (d.panelIds.has(P.id)) { this.deleteConfirm(); return; }
    this.delClear();
    this.app.toast('Nothing deleted.', 1500);
    return;
  }
  const comp = this.componentOf(P);
  const level = comp.every((p) => this.lyingFlat(p)) || (this.levelForm ? this.levelForm(comp) : false);
  if (level) {
    // right on an edge between two faces: that edge (the two faces merge)
    const e = hit.local ? this.edgeNear(P, hit.local, 0.1) : null;
    if (e && e.shared && e.uses.length === 2) {
      const [a, b] = e.uses.map((u) => u.panel);
      this.delPending = { kind: 'merge', panelIds: new Set([a.id, b.id]), hitId: P.id, local: hit.local.clone(), name: 'edge', faces: 2, nos: [a.no, b.no] };
      this.refreshStyles();
      this.app.toast(`Merge P${a.no} and P${b.no}: tap the green faces again to merge them into one; tap elsewhere to keep them.`, 6000);
      return;
    }
    if (!this.isPiecePanel(P)) return removeAt0.call(this, hit);
    const n = P.verts.length;
    this.delPending = { kind: 'panel', panelIds: new Set([P.id]), pieceIds: [P.solidId], name: shapeName(n).toLowerCase(), faces: 1, no: P.no, n };
    this.refreshStyles();
    this.app.toast(`${shapeName(n)} P${P.no}: tap it again to delete it; tap elsewhere to keep it.`, 6000);
    return;
  }
  // 3D: the solid under the tap, or the whole form
  const s = this.deleteScope(P);
  this.delPending = { kind: s.kind, panelIds: new Set(s.panels.map((p) => p.id)), pieceIds: s.pieces.map((x) => x.id), name: s.name, faces: s.panels.length };
  this.refreshStyles();
  const what = s.kind === 'solid'
    ? `It goes as a unit; ${s.others === 1 ? 'the solid joined to it stays where it is' : 'the solids joined to it stay where they are'}, and the faces where they met show again.`
    : `${s.own ? 'It is one form, not separate solids. To take off one face only, Unfold it and tap that face.' : 'The whole object goes.'}`;
  this.app.toast(`${s.kind === 'solid' ? 'This' : 'This whole'} ${s.name} (${s.panels.length} face${s.panels.length === 1 ? '' : 's'}): tap the green ${s.kind === 'solid' ? 'solid' : 'form'} again to delete it; tap elsewhere to keep it. ${what}`, 7000);
};

W.deleteConfirm = function () {
  const d = this.delPending;
  if (!d) return;
  this.delPending = null;
  const sh = this.shell;
  if (d.kind === 'merge') {
    // (as a tap right on the edge always did)
    const P = sh.panelById.get(d.hitId);
    if (P) removeAt0.call(this, { panel: P, local: d.local });
    this.refreshStyles();
    return;
  }
  if (d.kind === 'panel') {
    const P = sh.panelById.get([...d.panelIds][0]);
    if (!P) { this.refreshStyles(); return; }
    const before = this.snapshot();
    this.rebuildKeep(() => { this.comp.removePiece(P.solidId); });
    this.pushHistory(before);
    this.app.toast(`${shapeName(d.n)} P${d.no} deleted. Undo brings it back.`, 4000);
    return;
  }
  const before = this.snapshot();
  const oldIds = new Set(sh.panels.map((p) => p.id));
  const gone = new Set(d.pieceIds);
  // The faces that will show again (pressed against the deleted solid): where
  // they are now, and the solid they stay with.
  const shows = new Map();
  const any = sh.panels.find((p) => d.panelIds.has(p.id));
  if (any) {
    const comp = this.componentOf(any);
    const U = this.solidUnits(comp);
    for (const u of U.units) for (const h of u.hidden) if (!gone.has(h.pc.id) && h.partner && gone.has(h.partner.id)) shows.set(h.pc.id, { M: h.M, mates: new Set(u.panels.map((p) => p.id)) });
  }
  this.rebuildKeep(() => { for (const id of gone) this.comp.removePiece(id); }, {
    after: () => this.dressNewFaces(oldIds, shows),
  });
  this.pushHistory(before);
  const shown = sh.panels.filter((p) => !oldIds.has(p.id)).length;
  const nm = d.name.charAt(0).toUpperCase() + d.name.slice(1);
  this.app.toast(`${nm} deleted (${d.faces} face${d.faces === 1 ? '' : 's'})${shown ? `; ${shown} face${shown === 1 ? '' : 's'} where it was joined show${shown === 1 ? 's' : ''} again` : ''}. Undo brings it back.`, 5000);
};

// Faces that show again after a delete (where the deleted solid met the
// others): placed with the solid they belong to, and hinged to one of its
// faces they meet (their other edges cut), so the form stays one piece
// with no loop of hinges.
W.dressNewFaces = function (oldIds, shows = new Map()) {
  const sh = this.shell;
  const fresh = sh.panels.filter((p) => !oldIds.has(p.id));
  if (!fresh.length) return;
  const same = (a, b) => a.elements.every((x, k) => Math.abs(x - b.elements[k]) < 1e-9);
  // known from the solids found before the delete (units.js)
  const known = fresh.filter((N) => shows.has(N.solidId));
  for (const N of known) {
    const s = shows.get(N.solidId);
    N.M.copy(s.M);
    let hinged = false;
    for (const e of N.edges) {
      if (!e.shared || e.uses.length !== 2 || e.locked) continue;
      const Q = sh.other(e, N);
      if (!hinged && s.mates.has(Q.id) && sh.intact(e)) { e.type = 'hinge'; hinged = true; } else e.type = 'cut';
    }
  }
  for (const N of fresh) {
    if (shows.has(N.solidId)) continue;
    const pc = this.comp.piece(N.solidId);
    // the pose of its own solid's faces (they move together in a closed form)
    const mates = sh.panels.filter((p) => oldIds.has(p.id) && (() => { const q = this.comp.piece(p.solidId); return q && pc && q.origin != null && q.origin === pc.origin; })());
    let M = null;
    if (mates.length) {
      const groups = [];
      for (const p of mates) { const g = groups.find((x) => same(x.M, p.M)); if (g) g.n++; else groups.push({ M: p.M, n: 1 }); }
      groups.sort((a, b) => b.n - a.n);
      M = groups[0].M;
    } else {
      const nb = N.edges.map((e) => sh.other(e, N)).find((q) => q && oldIds.has(q.id));
      if (nb) M = nb.M;
    }
    if (M) N.M.copy(M);
  }
  for (const N of fresh) {
    if (shows.has(N.solidId)) continue;
    let hinged = false;
    for (const e of N.edges) {
      if (!e.shared || e.uses.length !== 2 || e.locked) continue;
      const Q = sh.other(e, N);
      const pq = this.comp.piece(Q.solidId), pn = this.comp.piece(N.solidId);
      const mine = pq && pn && pq.origin != null && pq.origin === pn.origin;
      if (!hinged && mine && oldIds.has(Q.id) && sh.intact(e)) { e.type = 'hinge'; hinged = true; } else e.type = 'cut';
    }
  }
};

// The target in green while it waits.
const panelState1 = W.panelState;
W.panelState = function (p) {
  if (this.delPending && this.delPending.panelIds.has(p.id) && this.state.tool === 'remove') return 'snap';
  return panelState1.call(this, p);
};

// (a target left from another tool is dropped)
const refreshStyles2 = W.refreshStyles;
W.refreshStyles = function () {
  if (this.delPending && this.state.tool !== 'remove') this.delPending = null;
  return refreshStyles2.call(this);
};

// A tap on nothing, another tool, Undo: the highlight goes.
const tap2 = W.tap;
W.tap = function (ptr) {
  if (this.delPending && !this.anim && !this.placing) {
    const hit = ptr.pick();
    if (!hit || !hit.panel) { this.delClear(); this.app.toast('Nothing deleted.', 1500); return; }
  }
  return tap2.call(this, ptr);
};
const setModeTool2 = W.setModeTool;
W.setModeTool = function (key) {
  this.delClear(false);
  return setModeTool2.call(this, key);
};
const restoreSnapshot2 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  this.delPending = null;
  return restoreSnapshot2.call(this, snap);
};

