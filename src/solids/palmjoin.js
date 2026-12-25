// Cut & Join: join by tapping two faces, turned and confirmed on the model.
//
// With Cut & Join, face selection is always on; there is no button for it.
// Tap a face of the solid or assembly to move: the face is outlined in
// saffron and the rest of its assembly turns pale. Then tap a matching face
// on a separate solid or assembly: the whole first assembly (its own joins
// kept) is shown there in green, the two faces flush and their edges
// matched, with the face it joins outlined through everything. Drag the
// preview itself to turn it about the axis through the centre of the joining
// face, square to it, green or red alike; on release it settles where the
// faces match (quarter turns for a square, thirds for an equilateral
// triangle, a half turn for a rectangle), red where it would pass through
// something (the face in the way is named in Info). A tap on the green
// preview joins them (one Undo step; the two faces that meet go inside the
// object, so its net leaves both out); a tap on empty space cancels and
// leaves everything where it was; a drag on empty space turns the view.
// Nothing in the model changes until the join: the piece is only drawn where
// it would go. A tap and a drag are told apart by the app's usual drag
// threshold. With the preview shown, [ and ] step to the previous or next
// matching position.
//
// A drag that starts on a solid before a preview is shown still moves or
// splits as before (see split.js); the round control is the Lift joystick
// (see cjlift.js).

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { rigidFrom } from './pieces.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const angDist = (a, b) => { const d = Math.abs(norm(a) - norm(b)); return Math.min(d, TAU - d); };
const deg = (a) => { let d = Math.round(norm(a) * 180 / Math.PI); if (d > 180) d -= 360; return d; };
const SNAP = 12 * Math.PI / 180;   // a drag settles into a matching orientation within this
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };
const centroid = (w) => w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
const dropObj = (ws, o) => { ws.shellGroup.remove(o); o.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); }); };
const COLOR = { snap: '#3fcf6a', overlap: '#ff5a4a', moving: '#b9ecc6' };
const turnAbout = (c, n, a) => new THREE.Matrix4().makeTranslation(c.x, c.y, c.z)
  .multiply(new THREE.Matrix4().makeRotationAxis(n, a))
  .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));

// "a square with sides of 60 mm", "a rectangle, 60 × 30 mm", ...
function faceText(w) {
  const n = w.length;
  const lens = w.map((v, i) => v.distanceTo(w[(i + 1) % n]) * 1000);
  const r = (x) => (Math.abs(x - Math.round(x)) < 0.05 ? String(Math.round(x)) : x.toFixed(1));
  const eq = lens.every((x) => Math.abs(x - lens[0]) < 0.05);
  const right = n === 4 && w.every((v, i) => {
    const a = w[(i + 1) % n].clone().sub(v).normalize(), b = w[(i + n - 1) % n].clone().sub(v).normalize();
    return Math.abs(a.dot(b)) < 1e-3;
  });
  const name = n === 3 ? (eq ? 'an equilateral triangle' : 'a triangle')
    : n === 4 ? (eq && right ? 'a square' : right ? 'a rectangle' : eq ? 'a rhombus' : 'a four-sided face')
      : n === 5 ? 'a pentagon' : n === 6 ? 'a hexagon' : n === 8 ? 'an octagon' : `a ${n}-sided face`;
  if (n === 4 && right && !eq) return `${name}, ${r(lens[0])} × ${r(lens[1])} mm`;
  return eq ? `${name} with sides of ${r(lens[0])} mm` : `${name} with sides ${lens.map(r).join(', ')} mm`;
}

// Cut & Join in the one workspace.
W.palmApplies = function () {
  return this.state.mode === 'shape' && this.state.mtool === 'cut';
};

// Face selection is on whenever Cut & Join is the tool: there is nothing
// to switch on.
W.palmLive = function () {
  return this.palmApplies() && this.state.tool === 'scissors' && !this.placing;
};

// The preview drawn away, the model as it is.
W.palmClearView = function () {
  const pv = this.palm;
  if (!pv) return;
  for (const k of ['band', 'bandA', 'ghost']) if (pv[k]) { dropObj(this, pv[k]); pv[k] = null; }
  if (pv.view && this.meshes) for (const [p, m] of this.meshes) if (pv.view.ids.has(p.id)) m.group.visible = true;
  pv.view = null;
  this.showSnap(null);
  this.updateMatrices();
};

// A band just inside the outline of a face, seen through everything.
W.palmBand = function (w, n, col, off = new THREE.Vector3()) {
  const o = n.clone().multiplyScalar(this.edgeLen * 0.004).add(off);
  const c = centroid(w).add(o);
  const sp = [], si = [];
  w.forEach((a0, i) => {
    const a = a0.clone().add(o), b = w[(i + 1) % w.length].clone().add(o);
    const inward = new THREE.Vector3().crossVectors(n, b.clone().sub(a)).normalize();
    if (inward.dot(c.clone().sub(a)) < 0) inward.negate();
    const k = sp.length / 3;
    const wv = inward.multiplyScalar(this.edgeLen * 0.06);
    for (const q of [a, b, b.clone().add(wv), a.clone().add(wv)]) sp.push(q.x, q.y, q.z);
    si.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  g.setIndex(si);
  const band = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }));
  band.renderOrder = 9; band.raycast = () => {}; band.userData.ui = true;
  this.shellGroup.add(band);
  return band;
};

W.palmEnd = function () {
  if (!this.palm) return;
  this.palmClearView();
  this.palm = null;
  this.detach = null;
  this.selComp = null;
  this.refreshStyles();
};

// Cancel: nothing joined, the selection cleared.
W.palmCancel = function () {
  const pv = this.palm;
  const had = pv && pv.stage !== 'A';
  this.palmEnd();
  this.palm = { stage: 'A' };
  if (had) this.app.toast(`Cancelled: nothing joined; the ${pv.name} is back where it was. Tap a face of the piece to move to start again.`, 4500);
  this.app.notify?.();
};

// Back to the first tap, without a message (a drag takes over).
W.palmReset = function () {
  if (!this.palm || this.palm.stage === 'A') return;
  this.palmClearView();
  this.palm = { stage: 'A' };
  this.refreshStyles();
  this.app.notify?.();
};

// Back from a shown preview to the first face chosen (its assembly still
// selected), without a message: the joystick takes over.
W.palmBackToFirst = function () {
  const pv = this.palm;
  if (!pv || pv.stage !== 'show') return;
  this.palmClearView();
  const A = this.shell.panelById.get(pv.aId);
  if (!A) { this.palm = { stage: 'A' }; this.refreshStyles(); return; }
  const comp = this.componentOf(A);
  this.palm = { stage: 'B', aId: A.id, ids: new Set(comp.map((p) => p.id)), name: pv.name };
  this.palm.bandA = this.palmBand(this.shell.worldPoly(A), this.shell.worldNormal(A).normalize(), '#f0b44c');
  this.refreshStyles();
};

// The selected face locates the join on its whole assembly.
W.palmJob = function (aId) {
  const sh = this.shell;
  const A = sh.panelById.get(aId);
  if (!A) return null;
  const comp = this.componentOf(A);
  const job = this.moveStart(comp, centroid(sh.worldPoly(A)));
  return { A, comp, job };
};

// First tap: the face of the solid that moves.
W.palmPickA = function (P) {
  const sh = this.shell;
  if (!this.solidLevel(P)) {
    const flat = this.componentOf(P).every((p) => this.lyingFlat(p));
    this.app.toast(flat
      ? `Face P${P.no} is part of a flat net: tapping faces joins 3D solids face to face. Refold the net first, or drag a piece of the net to a matching free edge to join it edge to edge.`
      : `Face P${P.no} is part of an open form: tapping faces joins closed solids. Close it first, or drag it to cut and join.`, 7000);
    this.flashPanel?.(P);
    return;
  }
  // Every 3D form at rest where it stands (as for a Cut & Join drag).
  const id = P.id;
  const todo = sh.pieces().filter((c) => !c.every((p) => isIdentity(p.M)) && this.solidLevel(c[0])).map((c) => c[0].id);
  for (const pid of todo) { const q = sh.panelById.get(pid); if (q) this.settleForm(this.componentOf(q)); }
  const r = this.palmJob(id);
  if (!r) return;
  let name = 'solid';
  const units = this.solidUnits(r.comp).units;
  if (units.length > 1) name = 'assembly';
  else if (units[0]?.closed) name = units[0].name;
  this.palmClearView();
  this.palm = { stage: 'B', aId: id, ids: new Set(r.comp.map((p) => p.id)), name };
  this.palm.bandA = this.palmBand(sh.worldPoly(r.A), sh.worldNormal(r.A).normalize(), '#f0b44c');
  this.detach = null;
  this.selComp = null;
  this.refreshStyles();
  this.app.toast(`Face P${r.A.no} of the ${name} will join (saffron). Now tap a matching face on a separate solid or assembly, or tap empty space to cancel.`, 7000);
  this.app.notify?.();
};

// Second tap: the face it joins. Every orientation in which the two faces
// match edge for edge is a place it can settle; the least turning that is
// free is shown first.
W.palmPickB = function (B) {
  const pv = this.palm, sh = this.shell;
  const r = this.palmJob(pv.aId);
  if (!r) { this.palmEnd(); this.palm = { stage: 'A' }; this.refreshStyles(); this.app.notify?.(); return; }
  const { A, job } = r;
  const fail = (why) => {
    this.palmClearView();
    pv.stage = 'B';
    pv.bandA = this.palmBand(sh.worldPoly(A), sh.worldNormal(A).normalize(), '#f0b44c');
    this.refreshStyles();
    this.flashPanel?.(B);
    this.app.toast(`Not joined: ${why} Tap another face, or tap empty space to cancel.`, 8000);
    this.app.notify?.();
  };
  const target = this.componentOf(B);
  if (target.some((p) => job.moving.has(p))) {
    fail('choose a face on a separate solid or assembly.');
    return;
  }
  if (target.every((p) => this.lyingFlat(p)) || !target.every((p) => isIdentity(p.M)) || !this.restClosed(target)) {
    fail(`face P${B.no} is not on a closed 3D solid; a solid joins face to face only with another closed solid.`);
    return;
  }
  const wA = job.start.get(A), wB = sh.worldPoly(B), n = wB.length;
  const tol = this.edgeLen * 1e-4;
  const cands = [];
  if (wA.length === n) {
    for (let j = 0; j < n; j++) {
      // A's corners onto B's the other way round: the faces meet front to front.
      const to = (k) => wB[((j - k) % n + n) % n];
      const Tj = rigidFrom([wA[0], wA[1], wA[2]], [to(0), to(1), to(2)]);
      if (!wA.every((v, k) => v.clone().applyMatrix4(Tj).distanceTo(to(k)) < tol)) continue;
      const q = new THREE.Quaternion().setFromRotationMatrix(Tj);
      cands.push({ T: Tj, ang: 2 * Math.acos(Math.min(1, Math.abs(q.w))) });
    }
  }
  if (!cands.length) {
    const ta = faceText(wA), tb = faceText(wB);
    fail(`the faces do not match: face P${A.no} is ${ta} and face P${B.no} is ${tb}${ta === tb ? ', with different corners' : ''}. Both faces must have the same shape and size.`);
    return;
  }
  const lowRest = this.lowestY(target);
  for (const c of cands) {
    c.bad = this.snapProblem(job, c.T, { below: false });
    c.blocker = c.bad ? job.blocker : null;
    let low = lowRest;
    for (const w of job.start.values()) for (const v of w) low = Math.min(low, v.clone().applyMatrix4(c.T).y);
    c.lift = low < -this.edgeLen * 1e-6 ? -low : 0;
  }
  job.blocker = null;
  cands.sort((a, b) => a.ang - b.ang);
  // The turn about B's axis that takes the least-turning pose to each other one.
  const cB = centroid(wB), nB = sh.worldNormal(B).normalize();
  const u = wB[0].clone().sub(cB);
  u.addScaledVector(nB, -u.dot(nB)).normalize();
  const v = new THREE.Vector3().crossVectors(nB, u);
  const T0 = cands[0].T, inv = T0.clone().invert();
  for (const c of cands) {
    const p = cB.clone().add(u).applyMatrix4(c.T.clone().multiply(inv)).sub(cB);
    c.theta = norm(Math.atan2(p.dot(v), p.dot(u)));
  }
  const start = cands.find((c) => !c.bad) || cands[0];
  this.palmClearView();
  Object.assign(pv, {
    stage: 'show', bId: B.id, A, B, job, cands, cur: start, theta: start.theta, seated: true,
    targetIds: new Set(target.map((p) => p.id)),
    axis: { c: cB, n: nB, u, v, T0, rad: Math.max(...wB.map((p) => p.distanceTo(cB))) },
  });
  this.palmRender();
  const free = cands.filter((c) => !c.bad).length;
  if (start.bad) {
    this.app.toast(`Not joined yet: in every position where face P${A.no} matches face P${B.no}, ${start.bad}; the ${pv.name} is shown in red. Drag it to look at the other positions, tap another face, or tap empty space to cancel.`, 8000);
  } else {
    const more = cands.length > 1 ? ` Drag it to turn it about face P${B.no}: it settles in ${cands.length} positions${free < cands.length ? `, ${free} of them free` : ''}.` : '';
    this.app.toast(`Join face P${A.no} to face P${B.no}: the ${pv.name} is shown in green, flush, with its edges on P${B.no}'s edges${start.lift ? `; both rise ${Math.round(start.lift * 1000)} mm to clear the table` : ''}.${more} Tap the green ${pv.name} to join; tap empty space to cancel.`, 8000);
  }
  this.app.notify?.();
};

// Is the green copy seated where it can join? (The Cut & Join button then
// shows a solid seam.)
W.joinReady = function () {
  const pv = this.palm;
  return !!(pv && pv.stage === 'show' && pv.seated && pv.cur && !pv.cur.bad);
};

// Draw the moving solid where it would go (the model itself stays put).
W.palmRender = function () {
  const pv = this.palm;
  if (!pv || pv.stage !== 'show') return;
  const ax = pv.axis;
  const c = pv.seated ? pv.cur : null;
  const M = c ? c.T.clone() : turnAbout(ax.c, ax.n, pv.theta).multiply(ax.T0);
  const lift = c && !c.bad ? c.lift : 0;
  const L = lift ? new THREE.Matrix4().makeTranslation(0, lift, 0) : null;
  const show = L ? L.clone().multiply(M) : M;
  const state = c ? (c.bad ? 'overlap' : 'snap') : 'moving';
  pv.view = { ids: pv.ids, M: show, liftIds: L ? pv.targetIds : null, L, state };
  if (pv.readyShown !== (state === 'snap')) { pv.readyShown = state === 'snap'; this.app.notify?.(); }
  for (const k of ['band', 'bandA', 'ghost']) if (pv[k]) { dropObj(this, pv[k]); pv[k] = null; }
  // The solid itself goes there unseen (a tap or a drag there finds it);
  // what shows is a copy in green (red where something is in the way, pale
  // between matching positions).
  const col = COLOR[state];
  const pos = [], idx = [], line = [];
  let nv = 0;
  for (const w0 of pv.job.start.values()) {
    const w = w0.map((v) => v.clone().applyMatrix4(show));
    for (const v of w) pos.push(v.x, v.y, v.z);
    for (let i = 1; i < w.length - 1; i++) idx.push(nv, nv + i, nv + i + 1);
    w.forEach((a, i) => { const b = w[(i + 1) % w.length]; line.push(a.x, a.y, a.z, b.x, b.y, b.z); });
    nv += w.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }));
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  const edges = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.95 }));
  const ghost = new THREE.Group();
  for (const o of [fill, edges]) { o.renderOrder = 7; o.raycast = () => {}; o.userData.ui = true; ghost.add(o); }
  ghost.userData.ui = true; ghost.name = 'palmGhost'; ghost.raycast = () => {};
  this.shellGroup.add(ghost);
  pv.ghost = ghost;
  // The face it joins, outlined through everything.
  pv.band = this.palmBand(this.shell.worldPoly(pv.B), ax.n, col === COLOR.moving ? '#e9c46a' : col, new THREE.Vector3(0, lift, 0));
  // The face in the way, in red with its number.
  this.showSnap(c ? { A: pv.A, B: pv.B, T: c.T, bad: c.bad, blocker: c.blocker } : null);
  this.updateMatrices();
  this.refreshStyles();
};

// Join as shown. The tap is checked with the same test that coloured the
// preview (snapProblem, on the model as it is now) and joins the solid in
// exactly the pose drawn: no second, different test after the move. If the
// join cannot be made, nothing changes and the preview stays where it was,
// red, with the face in the way outlined and a short reason in Info, so it
// can be turned to another position (or another face tapped).
W.palmCommit = function (again = false) {
  const pv = this.palm;
  const c = pv && pv.stage === 'show' && pv.seated ? pv.cur : null;
  if (!c || c.bad) {
    this.palmLast = { ok: false, why: c ? c.bad : 'not seated', stage: 'preview' };
    if (c) this.palmSayBlocked(c);
    else this.app.toast('Not joined: turn it until it settles where the faces match.', 7000);
    return false;
  }
  // The model was rebuilt since the preview was drawn (the same faces, as new
  // objects): draw the preview again for them, in the same position, and go on.
  const stale = pv.job.comp.some((p) => this.shell.panelById.get(p.id) !== p) || this.shell.panelById.get(pv.B.id) !== pv.B;
  if (stale) {
    if (again || !this.palmReshow(pv.aId, pv.bId, pv.theta)) { this.palmLast = { ok: false, why: 'the faces are gone', stage: 'stale' }; this.palmCancel(); return false; }
    return this.palmCommit(true);
  }
  const { job } = pv;
  // The preview's own test, again, on the model as it is now.
  const bad = this.snapProblem(job, c.T, { below: false });
  if (bad) {
    c.bad = bad;
    c.blocker = job.blocker;
    job.blocker = null;
    this.palmRender();
    this.palmLast = { ok: false, why: bad, stage: 'check', blocker: c.blocker ? c.blocker.no : null };
    this.palmSayBlocked(c);
    return false;
  }
  const keep = { aId: pv.aId, bId: pv.bId, theta: pv.theta };
  const snap = { A: pv.A, B: pv.B, T: c.T, lift: c.lift, targetIds: pv.targetIds, bad: null, blocker: null };
  this.palmClearView();
  this.palm = { stage: 'A' };
  const before = this.snapshot();
  this.snapFail = null;
  const ok = this.commitSnap(job, snap, before, '', { checked: true, quiet: true });
  this.detach = null;
  if (ok) {
    this.palmLast = { ok: true };
    this.selComp = null;
    this.refreshStyles();
    this.app.notify?.();
    return true;
  }
  // Not joined (the model is back as it was): the preview again, red, with
  // what stopped it.
  const fail = this.snapFail || { why: 'the faces did not join' };
  this.snapFail = null;
  this.selComp = null;
  this.palmLast = { ok: false, why: fail.why, stage: 'join', blocker: null };
  if (this.palmReshow(keep.aId, keep.bId, keep.theta)) {
    const p2 = this.palm, c2 = p2.cur;
    c2.bad = fail.why;
    c2.blocker = (fail.blockerId && this.shell.panelById.get(fail.blockerId)) || p2.B;
    this.palmRender();
    this.palmLast.blocker = c2.blocker ? c2.blocker.no : null;
    this.palmSayBlocked(c2);
  } else {
    this.refreshStyles();
    this.app.toast(`Not joined: ${fail.why}. Nothing was changed.`, 7000);
  }
  this.app.notify?.();
  return false;
};

// Info, when a tap on the preview does not join.
W.palmSayBlocked = function (c) {
  const pv = this.palm;
  const free = pv.cands.some((x) => !x.bad);
  this.app.toast(`Not joined: ${c.bad}. Nothing was changed: the preview stays; ${free ? `turn the ${pv.name} to a green position and tap it` : 'no position is free on this face, so tap another face'}, or tap empty space to cancel.`, 8000);
  this.app.notify?.();
};

// The preview of the same two faces drawn again (after the model was
// rebuilt, or a join that did not go through), in the matching position
// nearest to theta. Quiet: what it says on the way is not repeated.
W.palmReshow = function (aId, bId, theta) {
  const sh = this.shell, A = sh.panelById.get(aId), B = sh.panelById.get(bId);
  if (!A || !B) return false;
  const say = this.app.toast;
  this.app.toast = () => {};
  try {
    this.palmClearView();
    this.palm = { stage: 'A' };
    this.palmPickA(A);
    if (!this.palm || this.palm.stage !== 'B') return false;
    this.palmPickB(sh.panelById.get(bId));
  } finally { this.app.toast = say; }
  const pv = this.palm;
  if (!pv || pv.stage !== 'show') return false;
  const { c } = nearestCand(pv, theta);
  pv.cur = c; pv.theta = c.theta; pv.seated = true;
  this.palmRender();
  return true;
};

// What a pointer reads as a turn about the joining axis.
function turnFrame(ws, ptr, ax) {
  const r = ws.localRay(ptr);
  if (!r) return null;
  // Seen face-on enough: the angle round the axis where the pointer meets
  // the face's plane. Seen edge-on: a sideways drag turns it.
  if (Math.abs(r.direction.dot(ax.n)) > 0.2) return { kind: 'plane', plane: new THREE.Plane().setFromNormalAndCoplanarPoint(ax.n, ax.c) };
  const s = new THREE.Vector3().crossVectors(ax.n, r.direction).normalize();
  return { kind: 'edge', s, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(r.direction.clone().negate(), ax.c) };
}
function turnRead(ws, ptr, ax, fr) {
  const r = ws.localRay(ptr);
  if (!r || !fr) return null;
  const q = r.intersectPlane(fr.plane, new THREE.Vector3());
  if (!q) return null;
  const d = q.sub(ax.c);
  if (fr.kind === 'plane') return Math.atan2(d.dot(ax.v), d.dot(ax.u));
  return d.dot(fr.s) / Math.max(ax.rad, 1e-6);
}
const nearestCand = (pv, a) => {
  let best = pv.cands[0], bd = Infinity;
  for (const c of pv.cands) { const d = angDist(c.theta, a); if (d < bd) { bd = d; best = c; } }
  return { c: best, d: bd };
};

// ---------------------------------------------------------- the gestures

// While Cut & Join is the tool: a press that does not move is a tap (it
// chooses faces); a drag on a piece cuts or joins as before (and drops a
// half-made choice); a drag on empty space turns the view. While a preview
// is shown the model holds still: a drag on the preview (green or red)
// turns it, and any other drag turns the view.
const down7 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (!ws.palmLive() || this.active.has(ptr.id)) return down7.call(this, ptr, override);
  // (a hand or controller has no view drag here: its press is a tap)
  const tapOnly = () => {
    if (ptr.kind === 'screen') return false;
    this.active.set(ptr.id, { move: () => {}, end: (p) => ws.tap(p || ptr), cancel: () => {} });
    return true;
  };
  if (ws.anim) ws.stopAnim?.();
  const pv = ws.palm;
  const hit = ptr.pick ? ptr.pick() : null;
  if (pv && pv.stage === 'show') {
    if (!hit || !hit.panel || !pv.ids.has(hit.panel.id)) return tapOnly();
    return this.palmTurn(ptr, hit);
  }
  if (!hit || !hit.panel) return tapOnly();
  // A flat net keeps its own taps (a tap on a hinge cuts it) until a face
  // has been chosen.
  if ((!pv || pv.stage === 'A') && !ws.solidLevel(hit.panel)) return down7.call(this, ptr, override);
  if (!down7.call(this, ptr, override)) return tapOnly();
  const g = this.active.get(ptr.id);
  if (!g) return true;
  const moved = this.dragDetector(ptr, hit);
  let went = false;
  this.active.set(ptr.id, {
    move: (p) => {
      if (!went && !moved(p)) return;
      if (!went) { went = true; ws.palmReset(); }
      g.move(p);
    },
    end: (p) => {
      if (!went) { g.cancel?.(p); ws.tap(p || ptr); return; }
      g.end(p);
    },
    cancel: (p) => g.cancel?.(p),
  });
  return true;
};

// Turn the preview about the joining face. A press that does not move is a
// tap: on green it joins.
T.palmTurn = function (ptr, hit) {
  const ws = this.ws, pv = ws.palm;
  const ax = pv.axis;
  const moved = this.dragDetector(ptr, hit);
  const fr = turnFrame(ws, ptr, ax);
  const r0 = turnRead(ws, ptr, ax, fr);
  const th0 = pv.theta, seat0 = pv.cur, seated0 = pv.seated;
  let dragging = false;
  this.active.set(ptr.id, {
    move: (p) => {
      if (!dragging && !moved(p)) return;
      dragging = true;
      const r = turnRead(ws, p, ax, fr);
      if (r == null || r0 == null) return;
      const a = norm(th0 + (r - r0));
      const { c, d } = nearestCand(pv, a);
      if (d < SNAP) {
        if (pv.seated && pv.cur === c) return;
        pv.cur = c; pv.theta = c.theta; pv.seated = true;
      } else {
        if (!pv.seated && angDist(pv.theta, a) < 1e-3) return;
        pv.theta = a; pv.seated = false;
      }
      ws.palmRender();
    },
    end: (p) => {
      if (!dragging) { ws.tap(p || ptr); return; }
      const { c } = nearestCand(pv, pv.theta);
      pv.cur = c; pv.theta = c.theta; pv.seated = true;
      ws.palmRender();
      ws.palmTurnSay(c);
      ws.app.notify?.();
    },
    cancel: () => {
      if (!dragging) return;
      pv.cur = seat0; pv.theta = seat0.theta; pv.seated = seated0;
      ws.palmRender();
      ws.app.notify?.();
    },
  });
  return true;
};

W.palmTurnSay = function (c) {
  const pv = this.palm;
  this.app.toast(c.bad
    ? `Turned ${deg(c.theta)}°: red, ${c.bad}. Turn it back to a green position, or tap empty space to cancel.`
    : `Turned ${deg(c.theta)}°: green, face P${pv.A.no} lies flush on face P${pv.B.no} with their edges matched. Tap the green ${pv.name} to join.`, 7000);
};

// One step to the next matching position (the [ and ] keys).
W.palmStep = function (dir) {
  const pv = this.palm;
  if (!pv || pv.stage !== 'show' || !pv.cands.length) return false;
  const list = [...pv.cands].sort((a, b) => a.theta - b.theta);
  const i = Math.max(0, list.indexOf(pv.seated ? pv.cur : nearestCand(pv, pv.theta).c));
  const c = list[((i + dir) % list.length + list.length) % list.length];
  pv.cur = c; pv.theta = c.theta; pv.seated = true;
  this.palmRender();
  this.palmTurnSay(c);
  this.app.notify?.();
  return true;
};

const tap7 = W.tap;
W.tap = function (ptr) {
  if (!this.palmLive()) return tap7.call(this, ptr);
  if (this.anim) return;
  if (!this.palm) this.palm = { stage: 'A' };
  const pv = this.palm;
  const hit = ptr.pick ? ptr.pick() : null;
  const P = hit && hit.panel;
  if (!P) {
    if (pv.stage === 'A') return tap7.call(this, ptr);
    this.palmCancel();
    return;
  }
  if (pv.stage === 'A') { this.palmPickA(P); return; }
  if (pv.ids.has(P.id)) {
    if (pv.stage === 'show') { this.palmCommit(); return; }
    if (P.id !== pv.aId) this.palmPickA(P);
    else this.app.toast(`Face P${P.no} is chosen: now tap a matching face on a separate solid or assembly, or tap empty space to cancel.`, 5000);
    return;
  }
  this.palmPickB(P);
};

// The moving solid drawn where it would go; a join that rises takes the
// solid it joins up with it.
const matrices7 = W.updateMatrices;
W.updateMatrices = function () {
  matrices7.call(this);
  const v = this.palm && this.palm.view;
  if (!v || !this.meshes) return;
  for (const [p, m] of this.meshes) {
    if (v.ids.has(p.id)) { m.group.matrix.premultiply(v.M); m.group.visible = false; }
    else if (v.liftIds && v.liftIds.has(p.id)) m.group.matrix.premultiply(v.L);
  }
};

const state7 = W.panelState;
W.panelState = function (p) {
  const pv = this.palm;
  if (pv && pv.ids && this.palmLive()) {
    if (pv.view && pv.ids.has(p.id)) return pv.view.state;
    if (pv.stage === 'B') { if (p.id === pv.aId) return 'face'; if (pv.ids.has(p.id)) return 'moving'; }
  }
  return state7.call(this, p);
};

// Whatever else happens ends a half-made join: another tool, the top bar,
// Undo, Redo, a new shape. Choosing Cut & Join starts with face selection on.
const quietEnd = (ws) => { if (ws.palm) ws.palmEnd(); };
const setTool7 = W.setModeTool;
W.setModeTool = function (key) {
  quietEnd(this);
  const r = setTool7.call(this, key);
  if (this.palmLive()) { this.palm = { stage: 'A' }; this.app.notify?.(); }
  return r;
};
const off7 = W.toolsOff;
W.toolsOff = function () { quietEnd(this); return off7.call(this); };
const undo7 = W.undo;
W.undo = function () { const live = this.palmLive(); quietEnd(this); if (live) this.palm = { stage: 'A' }; return undo7.call(this); };
const redo7 = W.redo;
W.redo = function () { const live = this.palmLive(); quietEnd(this); if (live) this.palm = { stage: 'A' }; return redo7.call(this); };
const place7 = W.startPlacing;
W.startPlacing = function (...args) { quietEnd(this); return place7.apply(this, args); };
