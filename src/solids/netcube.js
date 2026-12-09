// Make another net for this cube: an optional activity, started from Info.
//
// It starts with a cube net of six squares, a row of four with one square
// above and one below the second, whose top face (the last of the row) is
// yellow. The learner moves only the yellow face to a different edge with
// the usual tools (Cut & Join, or Move), points to its new hinge, predicts
// where one free edge of the yellow face will meet another face (one hint
// on request), then folds the net or opens Preview.
//
// The check is the app's own: it folds the net as it lies, face by face
// about its hinges with the bottom face held still, each face a quarter
// turn up. If every face lands in a place of its own, with yellow on top,
// the edges that meet are shown in matching colours and numbered (1 is the
// edge the learner chose); if two faces land in one place, both are
// outlined in red and named, so the learner can revise. Then Alternate
// lays out a net the program found (Undo and Redo switch between the two),
// and one question ends it.
//
// A bar at the bottom carries each step (compact on a phone); Info shows
// the activity, where it is, and how it went.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { regularPolygon } from './pieces.js';

const W = SolidsWorkspace.prototype;

const YELLOW = '#ffd23f';
const PAIR_COLS = ['#2f6fff', '#d038d0', '#0f9d63'];
const HINGE_COL = '#ff7a00';
const PICK_COL = '#ffffff';
const BAD_COL = '#e5322d';
const QUESTION = 'What changed in your net, and why does it still fold into the same cube?';
const HINT = 'Picture the middle face on the table and the four faces around it standing up as walls. The yellow face is the lid: each of its free edges lands on the top edge of a wall. Start with the edge opposite its hinge.';

// The steps as Info lists them (the bar shows one at a time).
const STEPS = [
  ['move', 'Move the yellow face to a different edge'],
  ['hinge', 'Point to the new hinge'],
  ['predict', 'Predict where a yellow edge will meet'],
  ['check', 'Fold it or open Preview to check'],
  ['compare', 'Compare with Alternate'],
  ['reflect', 'One question'],
];
const STEP_OF = { move: 0, hinge: 1, edgeA: 2, edgeB: 2, check: 3, good: 4, bad: 3, compare: 4, reflect: 5, done: 6 };

const centroid = (w) => w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
const rotAbout = (p, axis, ang) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
  .multiply(new THREE.Matrix4().makeRotationAxis(axis, ang))
  .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
const segDist = (p, a, b) => {
  const ab = b.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / Math.max(1e-12, ab.lengthSq()), 0, 1);
  return p.distanceTo(a.clone().addScaledVector(ab, t));
};
const sameEdge = (x, y) => !!x && !!y && x.pid === y.pid && x.i === y.i;

// ------------------------------------------------------------------ start

W.netActIsOn = function () { return !!(this.netAct && this.netAct.on); };

// Lay out the cube net (one Undo step brings back what was on the table).
W.netActStart = function () {
  this.tools.finishAll();
  this.stopAnim?.();
  this.drawPutAway?.();
  this.placing = null;
  this.hidePlacePreview?.();
  this.showPlaceZone?.(false);
  this.clearDetach?.(false);
  this.previewOff?.('activity');
  if (this.state.mtool) this.quietly(() => this.setModeTool(this.state.mtool));
  this.state.mode = 'shape';
  const before = this.snapshot();
  const L = this.edgeLen;
  // (column, row) of each square: a row of four (L C R X) with T above C
  // and D below it. C is the bottom; X folds over R to become the top. On a
  // tall screen the row of four runs down the screen, so it fits.
  const tall = typeof innerWidth !== 'undefined' && innerHeight > innerWidth * 1.1;
  const cells = tall
    ? { L: [0, -1], C: [0, 0], R: [0, 1], X: [0, 2], T: [1, 0], D: [-1, 0] }
    : { L: [-1, 0], C: [0, 0], R: [1, 0], X: [2, 0], T: [0, -1], D: [0, 1] };
  const pid = {};
  const c = this.comp;
  this.rebuildKeep(() => {
    c.solids = []; c.pieces = []; c.seams = []; c.partners = []; c.snaps = [];
    c.edits = new Map(); c.tri = new Map(); c.merge = []; c.shape.set(1, 1, 1);
    c.art = new Map(); c.artRev = (c.artRev || 0) + 1;
    for (const [k, [i, j]] of Object.entries(cells)) {
      const pc = c.addPiece(4, regularPolygon(4, L, new THREE.Vector3((tall ? i : i - 0.5) * L, 0, (tall ? j - 0.5 : j) * L), 0));
      pid[k] = `${pc.id}:0`;
    }
  }, {
    after: () => {
      const sh = this.shell;
      for (const e of sh.edges) if (e.uses.length === 2) e.type = 'hinge';
      sh.bases = new Set([pid.C]);
    },
  });
  this.knownFold = null; this.lastRefold = null; this.selComp = null; this.detach = null;
  this.artSetBackground(pid.X, YELLOW, 1);
  this.artSync?.();
  this.pushHistory(before);
  const sh = this.shell;
  const R = sh.panelById.get(pid.R), X = sh.panelById.get(pid.X);
  const e0 = X.edges.find((e) => e.uses.length === 2);
  const j0 = e0.uses.find((u) => u.panel === R).i;
  this.netAct = {
    on: true, step: 'move', ids: pid, start: `${R.id}#${j0}`, startOthers: null,
    hintUsed: false, pick: { hinge: null, a: null, b: null }, result: null, sig: '', flat: null,
    tries: 0, checks: 0, answer: '', marks: [], marksRev: 0, altHist: null, foldHist: null, note: '', firstOk: null, predOk: null,
  };
  const net = this.netActNet();
  this.netAct.startOthers = net.others;
  this.netAct.sig = net.sig;
  this.netActFlat(net);
  this.netActListen(true);
  this.netActRender();
  // framed once the bar shows (and Info has closed, on a phone)
  setTimeout(() => { this.app.layoutChanged?.(); this.fitScene?.(); }, 80);
  this.app.toast('Activity: Make another net for this cube. Move only the yellow face to a different edge so the net still folds into the cube with yellow on top. Undo brings back what was on the table before.', 6000);
  this.netActRender();
  this.app.notify?.();
  return true;
};

W.netActStop = function (finished = false) {
  const a = this.netAct;
  if (!a) return;
  a.on = false;
  if (!finished) a.step = a.step === 'done' ? 'done' : 'stopped';
  this.netActListen(false);
  this.netActSetMarks([]);
  this.netActRender();
  this.app.notify?.();
};

W.netActListen = function (on) {
  const app = this.app;
  if (on && !this.netActFn) {
    this.netActFn = () => { if (!this.netActBusy) this.netActSync(); };
    app.listeners?.add(this.netActFn);
  } else if (!on && this.netActFn) {
    app.listeners?.delete(this.netActFn);
    this.netActFn = null;
  }
};

// ------------------------------------------------------- reading the net

// The six faces, their hinges, and where the yellow face is joined now.
W.netActNet = function () {
  const a = this.netAct, sh = this.shell;
  const F = {};
  for (const [k, id] of Object.entries(a.ids)) {
    const P = sh.panelById.get(id);
    if (!P) return { kind: 'missing', name: k, sig: `missing:${k}` };
    F[k] = P;
  }
  const six = new Set(Object.values(F));
  const hinges = [];
  for (const e of sh.edges) {
    if (e.uses.length !== 2 || e.type !== 'hinge') continue;
    const [u, w] = e.uses;
    if (!six.has(u.panel) || !six.has(w.panel)) continue;
    hinges.push({ e, A: u.panel, i: u.i, B: w.panel, j: w.i, key: [`${u.panel.id}#${u.i}`, `${w.panel.id}#${w.i}`].sort().join('|') });
  }
  const X = F.X;
  const xh = hinges.filter((h) => h.A === X || h.B === X);
  const others = hinges.filter((h) => h.A !== X && h.B !== X).map((h) => h.key).sort().join(',');
  const sig = hinges.map((h) => h.key).sort().join(',');
  // every face hinged on (from the bottom face)
  const seen = new Set([F.C]);
  for (let grew = true; grew;) {
    grew = false;
    for (const h of hinges) {
      if (seen.has(h.A) !== seen.has(h.B)) { seen.add(h.A); seen.add(h.B); grew = true; }
    }
  }
  const extra = this.componentOf(F.C).filter((p) => !six.has(p));
  const base = { F, hinges, xh, others, sig: `${sig};${extra.length}`, extra };
  if (!xh.length) return { ...base, kind: 'loose' };
  if (xh.length > 1) return { ...base, kind: 'many' };
  if (seen.size < 6) return { ...base, kind: 'apart' };
  const h = xh[0];
  const [Q, j] = h.A === X ? [h.B, h.j] : [h.A, h.i];
  const [xi] = h.A === X ? [h.i] : [h.j];
  const where = { Q, j, xi, e: h.e };
  if (`${Q.id}#${j}` === a.start) return { ...base, kind: 'same', where };
  return { ...base, kind: 'moved', where };
};

// The net as it lies flat (kept, so a check after folding uses it).
W.netActFlat = function (net) {
  const a = this.netAct;
  if (!net.F) return;
  const six = Object.values(net.F);
  const y0 = this.shell.worldPoly(six[0])[0].y;
  const tol = this.edgeLen * 1e-3;
  if (!six.every((P) => this.lyingFlat(P) && this.shell.worldPoly(P).every((v) => Math.abs(v.y - y0) < tol))) return;
  a.flat = new Map(six.map((P) => [P.id, this.shell.worldPoly(P).map((v) => v.clone())]));
  a.flatSig = net.sig;
};

// Fold the flat net: the bottom face stays, every face turns a quarter
// turn up about its hinge. Where each face lands, which free edges meet,
// and which faces land in one place.
W.netActFold = function (net) {
  const a = this.netAct, L = this.edgeLen;
  const poly = (P) => a.flat.get(P.id);
  const C = net.F.C;
  const T = new Map([[C, new THREE.Matrix4()]]);
  const queue = [C];
  while (queue.length) {
    const A = queue.shift();
    for (const h of net.hinges) {
      const side = h.A === A ? [h.i, h.B] : h.B === A ? [h.j, h.A] : null;
      if (!side) continue;
      const [i, Q] = side;
      if (T.has(Q)) continue;
      const w = poly(A), a0 = w[i], b0 = w[(i + 1) % w.length];
      const axis = b0.clone().sub(a0).normalize();
      const cq = centroid(poly(Q));
      let R = rotAbout(a0, axis, Math.PI / 2);
      if (cq.clone().applyMatrix4(R).y < a0.y) R = rotAbout(a0, axis, -Math.PI / 2);
      T.set(Q, T.get(A).clone().multiply(R));
      queue.push(Q);
    }
  }
  const six = Object.values(net.F);
  const folded = new Map(six.map((P) => [P, poly(P).map((v) => v.clone().applyMatrix4(T.get(P)))]));
  // places: faces whose folded middles coincide share a place
  const cen = new Map(six.map((P) => [P, centroid(folded.get(P))]));
  const conflicts = [];
  for (let m = 0; m < six.length; m++) for (let n = m + 1; n < six.length; n++) {
    if (cen.get(six[m]).distanceTo(cen.get(six[n])) < L * 0.2) conflicts.push([six[m], six[n]]);
  }
  const top = centroid(poly(C)).add(new THREE.Vector3(0, L, 0));
  const xTop = cen.get(net.F.X).distanceTo(top) < L * 0.2;
  // free edges that meet once folded
  const free = [];
  for (const P of six) {
    const w = folded.get(P);
    P.edges.forEach((e, i) => {
      if (net.hinges.some((h) => h.e === e)) return;
      free.push({ P, i, a: w[i], b: w[(i + 1) % w.length] });
    });
  }
  const pairs = [];
  const used = new Set();
  const tol = L * 0.02;
  for (let m = 0; m < free.length; m++) {
    if (used.has(m)) continue;
    for (let n = m + 1; n < free.length; n++) {
      if (used.has(n) || free[n].P === free[m].P) continue;
      const p = free[m], q = free[n];
      if ((p.a.distanceTo(q.a) < tol && p.b.distanceTo(q.b) < tol) || (p.a.distanceTo(q.b) < tol && p.b.distanceTo(q.a) < tol)) {
        used.add(m); used.add(n);
        pairs.push([{ pid: p.P.id, i: p.i }, { pid: q.P.id, i: q.i }]);
        break;
      }
    }
  }
  return { ok: !conflicts.length && xTop, conflicts, xTop, pairs, cen, top };
};

// ------------------------------------------------------------- the steps

// After every change: where the activity is now.
W.netActSync = function () {
  const a = this.netAct;
  if (!a || !a.on) return;
  this.netActBusy = true;
  try {
    const net = this.netActNet();
    this.netActFlat(net);
    const changed = net.sig !== a.sig;
    a.sig = net.sig;
    a.net = net;
    if (['compare', 'reflect', 'done', 'stopped'].includes(a.step)) { this.netActRender(); return; }
    if (changed) {
      // The net changed: predictions and the last check no longer apply.
      a.pick = { hinge: null, a: null, b: null };
      a.result = null;
      a.foldHist = null;
      this.netActSetMarks([]);
      a.step = net.kind === 'moved' && net.sig !== a.reviseSig ? 'hinge' : 'move';
      if (a.step === 'hinge') {
        a.tries++;
        a.note = '';
        setTimeout(() => this.netActToolOff(), 0);
      }
    } else if (a.step === 'move' && net.kind === 'moved' && net.sig !== a.reviseSig) {
      a.step = 'hinge';
      setTimeout(() => this.netActToolOff(), 0);
    }
    // Folded with Refold or seen in Preview: that is the check.
    if (a.step === 'check' && net.kind === 'moved' && (this.previewIsOn?.() || Object.values(net.F).some((P) => !this.lyingFlat(P)))) this.netActCheck();
    this.netActRender();
  } finally {
    this.netActBusy = false;
  }
};

// The model is for pointing now: the tool in hand goes back, and the whole
// net comes into view (it may have grown past the edge of the screen).
W.netActToolOff = function () {
  if (!this.netActIsOn()) return;
  this.drawPutAway?.();
  if (this.state.mtool && this.state.mtool !== 'preview') this.quietly(() => this.setModeTool(this.state.mtool));
  this.netActMarksForStep();
  this.netActRender();
  if (!this.anim) this.fitScene?.();
};

W.netActMarksForStep = function () {
  const a = this.netAct;
  const net = a.net || this.netActNet();
  const marks = [];
  if (net.where && ['hinge', 'edgeA', 'edgeB', 'check'].includes(a.step) && a.pick.hinge) {
    marks.push(...this.netActHingeMarks(net));
  }
  if (a.pick.a) marks.push({ pid: a.pick.a.pid, i: a.pick.a.i, col: PICK_COL, label: '?' });
  if (a.pick.b) marks.push({ pid: a.pick.b.pid, i: a.pick.b.i, col: PICK_COL, label: '?' });
  this.netActSetMarks(marks);
};

W.netActHingeMarks = function (net) {
  const w = net.where;
  return [{ pid: net.F.X.id, i: w.xi, col: HINGE_COL }, { pid: w.Q.id, i: w.j, col: HINGE_COL }];
};

// A tap while pointing: the edge nearest the tap, on the face tapped.
W.netActPick = function (hit) {
  const a = this.netAct, net = a.net || this.netActNet();
  const P = hit.panel, L = this.edgeLen;
  const n = P.verts.length;
  let best = -1, bd = Infinity;
  for (let i = 0; i < n; i++) { const d = segDist(hit.local, P.verts[i], P.verts[(i + 1) % n]); if (d < bd) { bd = d; best = i; } }
  if (best < 0 || bd > L * 0.36) { a.note = 'Tap closer to an edge (near the line itself).'; a.tone = 'miss'; this.netActRender(); return; }
  const e = P.edges[best];
  const X = net.F && net.F.X;
  const six = net.F ? new Set(Object.values(net.F)) : new Set();
  if (!six.has(P)) { a.note = 'Tap an edge of the cube net.'; a.tone = 'miss'; this.netActRender(); return; }
  if (a.step === 'hinge') {
    if (net.where && e === net.where.e) {
      a.pick.hinge = { pid: X.id, i: net.where.xi };
      a.step = 'edgeA';
      a.note = `Yes: that is the new hinge, between the yellow face and P${net.where.Q.no} (orange).`;
      a.tone = 'ok';
    } else if (e.uses.length === 2) {
      const o = e.uses.find((u) => u.panel !== P).panel;
      a.note = e.type === 'hinge'
        ? `That edge joins P${P.no} and P${o.no}. The new hinge is where the yellow face is joined now: try again.`
        : `P${P.no} and P${o.no} only touch along that edge (it is cut, not hinged). The new hinge is where the yellow face is joined now: try again.`;
      a.tone = 'miss';
    } else {
      a.note = 'That is a free edge (nothing is joined there). The new hinge is where the yellow face is joined now: try again.';
      a.tone = 'miss';
    }
  } else if (a.step === 'edgeA') {
    if (P !== X && !(e.uses.length === 2 && e.uses.some((u) => u.panel === X))) { a.note = 'Start with an edge of the yellow face.'; a.tone = 'miss'; }
    else if (e.uses.length === 2 && e.type === 'hinge') { a.note = 'That is the hinge. Choose one of the yellow face’s free edges.'; a.tone = 'miss'; }
    else {
      // (on the yellow face's side of an edge where it only touches another face)
      const u = e.uses.find((x) => x.panel === X);
      a.pick.a = { pid: X.id, i: u ? u.i : best };
      a.step = 'edgeB';
      a.note = '';
      a.tone = 'info';
    }
  } else if (a.step === 'edgeB') {
    if (P === X) { a.note = 'That is an edge of the yellow face. Now tap the edge of another face where it will meet.'; a.tone = 'miss'; }
    else if (e.uses.length === 2 && e.type === 'hinge') { a.note = 'That edge is already a hinge. The yellow edge will meet a free edge (an outer edge of the net).'; a.tone = 'miss'; }
    else {
      a.pick.b = { pid: P.id, i: best };
      a.step = 'check';
      a.note = `Your prediction: the yellow edge (?) meets that edge of P${P.no} (?).`;
      a.tone = 'info';
    }
  }
  this.netActMarksForStep();
  this.netActRender();
  this.app.notify?.();
};

W.netActHint = function () {
  const a = this.netAct;
  if (!a || a.hintUsed) return;
  a.hintUsed = true;
  this.netActRender();
  this.app.notify?.();
};

// Fold it or open Preview: the app folds the net to check it first.
W.netActCheck = function () {
  const a = this.netAct, net = a.net || this.netActNet();
  if (!a.flat || a.flatSig !== net.sig) { a.note = 'Lay the net flat first (Unfold), then check it.'; a.tone = 'miss'; this.netActRender(); return null; }
  const r = this.netActFold(net);
  a.result = r;
  a.checks++;
  if (a.firstOk === null) a.firstOk = r.ok;
  const X = net.F.X;
  if (r.ok) {
    // pairs at the yellow face: the one with the learner's yellow edge is 1
    const atX = r.pairs.filter(([p, q]) => p.pid === X.id || q.pid === X.id).map(([p, q]) => (p.pid === X.id ? [p, q] : [q, p]));
    atX.sort((m, n) => (sameEdge(m[0], a.pick.a) ? -1 : sameEdge(n[0], a.pick.a) ? 1 : m[0].i - n[0].i));
    const marks = this.netActHingeMarks(net);
    atX.forEach(([p, q], k) => {
      marks.push({ pid: p.pid, i: p.i, col: PAIR_COLS[k % 3], label: String(k + 1) });
      marks.push({ pid: q.pid, i: q.i, col: PAIR_COLS[k % 3], label: String(k + 1) });
    });
    this.netActSetMarks(marks);
    const mine = atX.find(([p]) => sameEdge(p, a.pick.a));
    const right = !!mine && sameEdge(mine[1], a.pick.b);
    if (a.predOk === null) a.predOk = right;
    const Pm = mine && this.shell.panelById.get(mine[1].pid);
    a.verdict = right
      ? `Your prediction was right: the yellow edge 1 meets the edge 1 of P${Pm.no}.`
      : `Not quite: the yellow edge you chose (1) meets the edge 1 of P${Pm ? Pm.no : '?'}, not the edge you tapped.`;
    a.step = 'good';
    a.note = '';
  } else {
    const marks = this.netActHingeMarks(net);
    const bad = new Set();
    for (const [p, q] of r.conflicts) { bad.add(p); bad.add(q); }
    for (const P of bad) for (let i = 0; i < P.verts.length; i++) marks.push({ pid: P.id, i, col: BAD_COL, face: i === 0 ? `P${P.no}` : null });
    this.netActSetMarks(marks);
    const withX = r.conflicts.find(([p, q]) => p === X || q === X);
    if (withX) {
      const other = withX[0] === X ? withX[1] : withX[0];
      a.verdict = `It does not close: folded up, the yellow face lands where P${other.no} already is (both outlined in red), so two faces overlap there and the top stays open. Revise: move the yellow face to another edge.`;
    } else if (r.conflicts.length) {
      const [p, q] = r.conflicts[0];
      a.verdict = `It does not close: P${p.no} and P${q.no} land in the same place when folded (outlined in red), so one side stays open. Only the yellow face should move: Undo the other changes.`;
    } else {
      a.verdict = 'It folds into a cube, but the yellow face ends up on a side, not on top. Move it to an edge that takes it to the top.';
    }
    a.step = 'bad';
    a.note = '';
  }
  this.app.ui2?.logDetail?.(`Activity check (try ${a.tries}): ${r.ok ? 'every face has its own place, yellow on top' : a.verdict}${a.step === 'good' ? ` ${a.verdict}` : ''}`);
  this.netActRender();
  return r;
};

// Frame the model once it has stopped moving.
W.netActFitLater = function () {
  const fit = () => { if (this.netActIsOn()) this.fitScene?.(); };
  if (this.anim) { const prev = this.anim.onDone; this.anim.onDone = () => { if (typeof prev === 'function') prev(); fit(); }; } else setTimeout(fit, 60);
};

W.netActFoldIt = function () {
  const a = this.netAct;
  const r = this.netActCheck();
  if (!r) return;
  this.previewOff?.('refold');
  const h = this.history.length;
  this.later(() => {
    this.netActBusy = true;
    try { this.topRefold(); } finally { this.netActBusy = false; }
    a.foldHist = this.history.length > h ? this.history.length : null;
    a.sig = this.netActNet().sig;
    this.netActRender();
    this.netActFitLater();
  });
};

W.netActPreview = function () {
  const r = this.netActCheck();
  if (!r) return;
  if (!this.previewIsOn?.()) this.setModeTool('preview');
};

// Back to moving the yellow face (the fold, if the activity made it, is undone).
W.netActRevise = function () {
  const a = this.netAct;
  if (a.foldHist && a.foldHist === this.history.length) { this.netActBusy = true; try { this.undo(); } finally { this.netActBusy = false; } }
  a.foldHist = null;
  a.step = 'move';
  a.net = this.netActNet();
  a.reviseSig = a.net.sig;
  a.sig = a.reviseSig;
  a.pick = { hinge: null, a: null, b: null };
  a.note = 'Move the yellow face to another edge. The red outlines stay until you do.';
  a.tone = 'info';
  if (this.state.mtool !== 'cut') this.setModeTool('cut');
  this.previewOff?.('activity');
  this.netActRender();
  this.app.notify?.();
  // the net alone in view again (Preview or the fold had widened it)
  setTimeout(() => { if (!this.anim) this.fitScene?.(); }, 60);
};

W.netActCompare = function () {
  const a = this.netAct;
  this.netActBusy = true;
  try {
    if (a.foldHist && a.foldHist === this.history.length) this.undo();
    a.foldHist = null;
    this.previewOff?.('alternate');
    if (this.state.mtool) this.quietly(() => this.setModeTool(this.state.mtool));
    a.mine = this.history.length;
    this.alternateNet();
  } finally {
    this.netActBusy = false;
  }
  const la = this.lastAlternate;
  const changed = this.history.length > a.mine;
  a.altHist = changed ? this.history.length : null;
  a.step = 'compare';
  a.showing = changed ? 'alt' : 'mine';
  a.note = changed ? '' : `Alternate found no other net this time${la && la.rows && la.rows[0] ? ` (${la.rows[0]})` : ''}.`;
  this.netActSetMarks([]);
  this.netActRender();
  this.app.notify?.();
  this.netActFitLater();
};

// Switch between your net and the one Alternate found (Undo and Redo).
W.netActShow = function (which) {
  const a = this.netAct;
  if (!a.altHist || which === a.showing) return;
  this.netActBusy = true;
  try {
    if (which === 'mine' && this.history.length === a.altHist) { this.undo(); a.showing = 'mine'; }
    else if (which === 'alt' && this.history.length === a.altHist - 1 && this.canRedo()) { this.redo(); a.showing = 'alt'; }
  } finally {
    this.netActBusy = false;
  }
  this.netActRender();
  this.app.notify?.();
  this.netActFitLater();
};

W.netActReflect = function () {
  const a = this.netAct;
  a.step = 'reflect';
  this.netActSetMarks([]);
  this.netActRender();
  this.app.notify?.();
  setTimeout(() => { const t = document.getElementById('actAnswer'); if (t && innerWidth >= 700) t.focus(); }, 50);
};

W.netActFinish = function () {
  const a = this.netAct;
  const t = document.getElementById('actAnswer');
  a.answer = t ? t.value.trim() : a.answer;
  a.step = 'done';
  this.netActStop(true);
  this.app.toast('Activity finished. Info shows how it went; Start again tries another edge.', 4000);
};

// What Info shows about the activity.
W.netActSummary = function () {
  const a = this.netAct;
  if (!a) return { state: 'off' };
  const now = STEP_OF[a.step] ?? -1;
  const steps = STEPS.map(([k, label], i) => ({ key: k, label, done: a.step === 'done' || i < now, now: a.on && i === now }));
  return { state: a.on ? 'on' : a.step === 'done' ? 'done' : 'stopped', steps, step: a.step, text: this.netActText().msg, tries: a.tries, firstOk: a.firstOk, predOk: a.predOk, answer: a.answer, hint: a.hintUsed, question: QUESTION };
};

// ------------------------------------------------------------------ bar

W.netActText = function () {
  const a = this.netAct;
  const net = a.net || {};
  const buttons = [];
  let msg = '', sub = a.note || '', tone = a.tone || 'info';
  switch (a.step) {
    case 'move': {
      msg = 'Move only the yellow face to a different edge, so the net still folds into the cube with yellow on top.';
      if (!a.note) {
        tone = 'info';
        if (net.kind === 'loose') sub = 'The yellow face is loose: drag it to a free edge of another face to join it there.';
        else if (net.kind === 'same') sub = 'Cut & Join: pull the yellow face off its hinge, then drag it to a free edge of another face.';
        else if (net.kind === 'many') sub = 'The yellow face is hinged on two edges: it needs one hinge. Undo the last join.';
        else if (net.kind === 'apart') sub = 'Part of the net is not hinged on any more: Undo, or join it back.';
        else if (net.kind === 'missing') sub = Object.values(a.ids).every((id) => !this.shell.panelById.get(id)) ? 'The cube net is gone (Undo took it away): Redo brings it back, or ✕ stops the activity.' : 'A face of the net is gone: Undo brings it back.';
      }
      if (net.F && net.others !== a.startOthers && net.kind !== 'missing') { sub = `${sub ? `${sub} ` : ''}Only the yellow face should move: Undo puts the other faces back.`; }
      buttons.push({ id: 'cut', label: 'Cut & Join', pressed: this.state.mtool === 'cut' });
      break;
    }
    case 'hinge': msg = '1 · Before folding: tap the new hinge, the edge where the yellow face is joined now.'; break;
    case 'edgeA': msg = '2 · Predict: tap one free edge of the yellow face.'; break;
    case 'edgeB': msg = '3 · Where will that edge meet? Tap the edge of another face it will touch when the net is folded.'; buttons.push({ id: 'again', label: 'Choose again' }); break;
    case 'check':
      msg = '4 · Check it: fold the net, or open Preview to see it folded.';
      buttons.push({ id: 'fold', label: 'Fold it', main: true }, { id: 'preview', label: 'Preview' }, { id: 'again', label: 'Choose again' });
      break;
    case 'good':
      msg = 'It folds into the same cube, yellow on top. Edges that meet share a colour and number; the new hinge is orange.';
      sub = a.verdict || '';
      tone = a.verdict && /^Your prediction was right/.test(a.verdict) ? 'ok' : 'miss';
      buttons.push({ id: 'compare', label: 'Compare with Alternate', main: true }, { id: 'skip', label: 'Skip' });
      break;
    case 'bad':
      msg = 'Not this time. Two faces land in one place (outlined in red).';
      sub = a.verdict || '';
      tone = 'bad';
      buttons.push({ id: 'revise', label: 'Revise', main: true }, { id: 'compare', label: 'Alternate' });
      break;
    case 'compare':
      msg = a.altHist ? 'Alternate laid out a net the program found; yellow still folds to the top. Switch to compare it with yours.' : 'Compare: no other net this time.';
      if (a.altHist) buttons.push({ id: 'mine', label: 'Yours', pressed: a.showing === 'mine' }, { id: 'alt', label: 'Program’s', pressed: a.showing === 'alt' });
      buttons.push({ id: 'next', label: 'Next', main: true });
      break;
    case 'reflect':
      msg = QUESTION;
      sub = '';
      buttons.push({ id: 'finish', label: 'Finish', main: true });
      break;
    default: break;
  }
  if (['hinge', 'edgeA', 'edgeB'].includes(a.step)) {
    if (a.hintUsed) sub = `${sub ? `${sub} ` : ''}Hint: ${HINT}`;
    else buttons.push({ id: 'hint', label: 'Hint' });
  }
  return { msg, sub, tone, buttons };
};

W.netActRender = function () {
  if (typeof document === 'undefined') return;
  const bar = document.getElementById('actBar');
  if (!bar) return;
  const a = this.netAct;
  const otherBar = [...document.querySelectorAll('#wsPlaceBar, #foldBar, #pvAltBar')].some((el) => !el.hidden);
  const show = !!(a && a.on && a.step !== 'done') && !otherBar;
  bar.hidden = !show;
  document.body.classList.toggle('act-on', show);
  if (!show) return;
  // Brief messages (toasts) sit just above the bar, not behind it.
  if (typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(() => {
      if (bar.hidden) return;
      const lift = Math.round(innerHeight - bar.getBoundingClientRect().top + 10);
      document.body.style.setProperty('--act-lift', `${Math.max(0, lift)}px`);
    });
  }
  const t = this.netActText();
  const sig = JSON.stringify([a.step, t]);
  if (bar.dataset.sig === sig) return;
  bar.dataset.sig = sig;
  const msg = document.getElementById('actMsg'), sub = document.getElementById('actSub'), row = document.getElementById('actRow');
  msg.textContent = t.msg;
  sub.textContent = t.sub;
  sub.hidden = !t.sub;
  sub.dataset.tone = t.tone;
  const ans = document.getElementById('actAnswer');
  ans.hidden = a.step !== 'reflect';
  if (a.step !== 'reflect') ans.value = a.answer || '';
  row.replaceChildren();
  for (const b of t.buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.act = b.id;
    el.textContent = b.label;
    if (b.main) el.className = 'pb-ok';
    if (b.pressed !== undefined) el.setAttribute('aria-pressed', String(!!b.pressed));
    el.addEventListener('click', () => this.netActButton(b.id));
    row.appendChild(el);
  }
  const x = document.createElement('button');
  x.type = 'button';
  x.dataset.act = 'stop';
  x.className = 'act-x';
  x.setAttribute('aria-label', 'Stop the activity');
  x.title = 'Stop the activity (the model stays as it is)';
  x.textContent = '✕';
  x.addEventListener('click', () => this.netActButton('stop'));
  row.appendChild(x);
};

W.netActButton = function (id) {
  const a = this.netAct;
  if (!a || !a.on) return;
  switch (id) {
    case 'cut': if (this.state.mtool !== 'cut') this.setModeTool('cut'); break;
    case 'hint': this.netActHint(); return;
    case 'again': a.pick.a = null; a.pick.b = null; a.step = 'edgeA'; a.note = ''; this.netActMarksForStep(); break;
    case 'fold': this.netActFoldIt(); return;
    case 'preview': this.netActPreview(); return;
    case 'revise': this.netActRevise(); return;
    case 'compare': this.netActCompare(); return;
    case 'skip': case 'next': this.netActReflect(); return;
    case 'mine': case 'alt': this.netActShow(id); return;
    case 'finish': this.netActFinish(); return;
    case 'stop': this.netActStop(false); this.app.toast('Activity stopped. The model stays as it is; Info → Start begins again.', 3500); return;
    default: break;
  }
  this.netActRender();
  this.app.notify?.();
};

// Taps on the model go to the activity while it asks you to point.
const tap0 = W.tap;
W.tap = function (ptr) {
  const a = this.netAct;
  if (a && a.on && ['hinge', 'edgeA', 'edgeB'].includes(a.step) && !this.placing && !this.drawIsOn?.()) {
    const hit = ptr.pick();
    if (hit && hit.panel) { this.netActPick(hit); return; }
  }
  return tap0.call(this, ptr);
};

// ---------------------------------------------------------- the markings

// Edge bands (on both sides of the paper, just inside the edge) and their
// numbers; they follow the faces as they fold.
W.netActSetMarks = function (marks) {
  const a = this.netAct;
  if (this.netActGroup) {
    this.shellGroup.remove(this.netActGroup);
    this.netActGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    this.netActGroup = null;
  }
  if (a) a.marks = marks;
  if (!marks.length) return;
  const g = new THREE.Group();
  g.userData.ui = true;
  g.raycast = () => {};
  for (const m of marks) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(24), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: m.col, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    mesh.renderOrder = 6.6;
    mesh.raycast = () => {};
    mesh.userData = { ui: true, mark: m };
    mesh.frustumCulled = false;
    g.add(mesh);
    const text = m.label || m.face;
    if (text) {
      const cv = document.createElement('canvas');
      const wide = text.length > 1;
      cv.width = wide ? 128 : 64; cv.height = 64;
      const cx = cv.getContext('2d');
      cx.fillStyle = m.col === PICK_COL ? '#1a2238' : m.col;
      cx.strokeStyle = '#ffffff';
      cx.lineWidth = 5;
      cx.beginPath(); cx.roundRect(4, 4, cv.width - 8, 56, 28); cx.fill(); cx.stroke();
      cx.fillStyle = '#ffffff';
      cx.font = '700 36px "Zen Kaku Gothic New", system-ui, sans-serif';
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(text, cv.width / 2, 34);
      const tex = new THREE.CanvasTexture(cv);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      const h = this.edgeLen * (m.face ? 0.24 : 0.2);
      spr.scale.set(h * cv.width / 64, h, 1);
      spr.renderOrder = 20;
      spr.raycast = () => {};
      spr.userData = { ui: true, label: m, text };
      g.add(spr);
    }
  }
  this.shellGroup.add(g);
  this.netActGroup = g;
  this.netActPlace();
};

W.netActPlace = function () {
  const g = this.netActGroup;
  if (!g) return;
  const sh = this.shell, L = this.edgeLen;
  const width = L * 0.075, eps = L * 0.006;
  for (const o of g.children) {
    const m = o.userData.mark || o.userData.label;
    const P = sh.panelById.get(m.pid);
    o.visible = !!P;
    if (!P) continue;
    const w = sh.worldPoly(P), n = sh.worldNormal(P).normalize();
    const c = centroid(w.map((v) => v.clone()));
    const A = w[m.i], B = w[(m.i + 1) % w.length];
    const d = B.clone().sub(A), len = d.length();
    d.normalize();
    const inw = c.clone().sub(A);
    inw.addScaledVector(d, -inw.dot(d)).normalize();
    if (o.isSprite) {
      if (m.face) o.position.copy(c).addScaledVector(n, -L * 0.02);
      else o.position.copy(A).addScaledVector(d, len / 2).addScaledVector(inw, width * 2.6);
      continue;
    }
    const inset = m.face ? 0 : 0.08;
    const a1 = A.clone().addScaledVector(d, len * inset), b1 = B.clone().addScaledVector(d, -len * inset);
    const quad = [a1, b1, b1.clone().addScaledVector(inw, width), a1.clone().addScaledVector(inw, width)];
    const pos = o.geometry.attributes.position;
    let k = 0;
    for (const s of [1, -1]) for (const p of quad) { pos.setXYZ(k++, p.x + n.x * eps * s, p.y + n.y * eps * s, p.z + n.z * eps * s); }
    pos.needsUpdate = true;
    o.geometry.computeBoundingSphere();
  }
};

const update0 = W.update;
W.update = function (dt) {
  const r = update0.call(this, dt);
  if (this.netActGroup) this.netActPlace();
  return r;
};

// Refold during the activity keeps the bottom face where it lies, so the
// cube stands on it and the yellow face comes out on top (Refold otherwise
// chooses the face that stays down for itself).
const close0 = W.closeByLibrary;
W.closeByLibrary = function (comp) {
  const r = close0.call(this, comp);
  const a = this.netAct;
  const sh = this.shell;
  const C = r && r.ok && a && a.on && sh.panelById.get(a.ids.C);
  if (!C || !comp.some((p) => p.id === C.id)) return r;
  const G = C.M.clone();
  const Gi = G.clone().invert();
  const now = this.componentOf(C);
  const Ms = new Map(now.map((p) => [p.id, p.M.clone().multiply(Gi)]));
  this.rebuildKeep((st) => {
    for (const p of now) {
      const pc = this.comp.piece(p.solidId);
      if (pc) pc.verts = pc.verts.map((v) => v.clone().applyMatrix4(G));
      st.M.set(p.id, Ms.get(p.id));
    }
  }, { after: () => { for (const p of now) sh.bases.delete(p.id); sh.bases.add(C.id); } });
  return r;
};
