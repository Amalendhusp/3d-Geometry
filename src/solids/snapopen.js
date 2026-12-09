// Fold: snaps that close a form, and reopening them.
//
// Edges that Fold joins on its own are snaps: a drag released on a closing
// (the edges are put on each other exactly, no gap), or a tap whose panel
// lands with edges meeting. A snap holds after you let go, like any join, and
// a form it closes becomes a solid as before. With Fold on, the panel a snap
// holds shut can be opened again about its own hinge:
//  - Drag it: it stays shut until the drag has pulled it PULL away; then the
//    snaps that hold it let go and it swings freely. They do not catch again
//    while the pull goes on away from them; bring the panel back toward them
//    (within the usual closing reach, and BACK nearer than the furthest you
//    pulled) and they snap shut again, exactly as before.
//  - Tap it (when the tap names one hinge): the snaps are released and it
//    lies flat, without a question (see tapfold.js).
// A snap on a closed form's own edge (a cut edge whose two sides Fold put
// together) stays a snap when it opens, so those two sides snap together
// again the next time they meet; a released glued seam is forgotten.
// Only snaps between the swinging side and the rest are released. Hinges are
// never touched, the panel's own and any made with Cut & Join: a hinge that
// holds the panel shut keeps it shut (the panel cannot swing). Joins Fold did
// not make (Refold's, a 3D object's own seams) behave as before. Collision
// checks are as before. Opening is one Undo step; a drag that never let go
// changes nothing and leaves no Undo step.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { FOLD_CLOSE } from './foldclose.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const SNAP_OPEN = {
  pull: rad(15), // a snapped panel lets go once the drag is this far from shut
  back: rad(8), // released snaps catch again only this much nearer than the furthest pull
};

const pk = (a, b) => [a, b].sort().join('~');
const side = (k) => k.slice(0, k.lastIndexOf('#'));
const uk = (p, i) => `${p.id}#${i}`;
const MEET = '#36d98a';

// ------------------------------------------------------------ records

W.snapSet = function () { return new Set((this.comp.snaps || []).map(([a, b]) => pk(a, b))); };

W.addSnaps = function (pairs) {
  const have = this.snapSet();
  for (const [a, b] of pairs) { const k = pk(a, b); if (!have.has(k)) { this.comp.snaps.push([a, b].sort()); have.add(k); } }
};

W.dropSnaps = function (keys) {
  const gone = new Set(keys);
  if (gone.size) this.comp.snaps = this.comp.snaps.filter(([a, b]) => !gone.has(pk(a, b)));
};

// Of these snap keys, those that are glued seams (not a cut edge's two sides).
W.seamSnapKeys = function (keys) {
  const sh = this.shell;
  return keys.filter((k) => {
    const [a, b] = k.split('~');
    const P = sh.panelById.get(side(a));
    const e = P && P.edges[+a.slice(a.lastIndexOf('#') + 1)];
    return !(e && e.uses.length === 2 && e.uses.some((u) => uk(u.panel, u.i) === b));
  });
};

// Is the join with this key holding now? A glued seam, or a cut edge whose
// two sides are together.
W.snapJoined = function (k) {
  const [a, b] = k.split('~');
  if (this.comp.seams.some(([x, y]) => pk(x, y) === k)) return true;
  const sh = this.shell;
  const P = sh.panelById.get(side(a));
  if (!P) return false;
  const e = P.edges[+a.slice(a.lastIndexOf('#') + 1)];
  return !!(e && e.uses.length === 2 && e.type !== 'hinge' && e.uses.some((u) => uk(u.panel, u.i) === b) && sh.intact(e));
};

// Edges Fold joins while folding (a drag released on a closing, or a tap
// that lands): remembered as snaps. Two sides of one cut edge meeting again
// need no seam: the edge itself is the join.
const recordSeams0 = W.recordSeams;
W.recordSeams = function (pairs) {
  if (!this.snapCtx) return recordSeams0.call(this, pairs);
  const glue = [];
  const keys = [];
  for (const [m, f] of pairs) {
    keys.push([uk(m.p, m.i), uk(f.p, f.i)]);
    const em = m.p.edges && m.p.edges[m.i];
    if (!(em && f.p.edges && em === f.p.edges[f.i])) glue.push([m, f]);
  }
  this.addSnaps(keys);
  return recordSeams0.call(this, glue);
};

// The joins that hold the swinging side of a plan to the rest: { snaps,
// other }, each { k, seam } (a glued seam) or { k, cut } (a cut edge whose
// two sides are together).
W.snapHold = function (plan) {
  const sh = this.shell;
  const mov = new Set(plan.moving.map((p) => p.id));
  const mine = this.snapSet();
  const all = [];
  for (const [a, b] of this.comp.seams) if (mov.has(side(a)) !== mov.has(side(b))) all.push({ k: pk(a, b), seam: [a, b] });
  for (const e of sh.edges) {
    if (!e.shared || e.uses.length !== 2 || e.type === 'hinge' || !sh.intact(e)) continue;
    const [u, v] = e.uses;
    if (mov.has(u.panel.id) !== mov.has(v.panel.id)) all.push({ k: pk(uk(u.panel, u.i), uk(v.panel, v.i)), cut: e });
  }
  return { snaps: all.filter((j) => mine.has(j.k)), other: all.filter((j) => !mine.has(j.k)) };
};

// ------------------------------------------------------------- drag

// A Fold drag on a panel that snaps hold shut: the snaps' seams are lifted
// for the drag (so the closing search sees those edges again), and the Undo
// step is the form as it was, snaps and all.
const beginTurn0 = W.beginTurn;
W.beginTurn = function () {
  const ask = this.reopenAsk;
  this.reopenAsk = false;
  this.reopenNext = null;
  if (!ask || this.state.mtool !== 'fold' || this.state.mode !== 'shape') return beginTurn0.call(this);
  const plan = this.plan();
  if (plan.error) return beginTurn0.call(this);
  const h = this.snapHold(plan);
  if (!h.snaps.length) return beginTurn0.call(this);
  const before = this.snapshot();
  const seams0 = this.comp.seams;
  const lift = new Set(h.snaps.filter((j) => j.seam).map((j) => j.k));
  this.comp.seams = seams0.filter(([a, b]) => !lift.has(pk(a, b)));
  const r = beginTurn0.call(this);
  if (!r) { this.comp.seams = seams0; this.refreshStyles(); return r; }
  if (this.history.length) this.history[this.history.length - 1] = before;
  this.reopenNext = {
    plan: r,
    before,
    keys: new Set(h.snaps.map((j) => j.k)),
    seams: h.snaps.filter((j) => j.seam).map((j) => j.seam),
    state: 'held',
    max: 0,
  };
  return r;
};

const startSwing0 = T.startSwing;
T.startSwing = function (ptr, hit) {
  const ws = this.ws;
  ws.reopenAsk = ws.state.mtool === 'fold' && ws.state.mode === 'shape';
  let s;
  try { s = startSwing0.call(this, ptr, hit); } finally { ws.reopenAsk = false; }
  const R = ws.reopenNext;
  ws.reopenNext = null;
  if (s && R && R.plan === s.plan) {
    s.reopen = R;
  } else if (R && !s) {
    // the swing did not start after all: as it was
    const snap = ws.history.pop();
    if (snap) ws.restoreSnapshot(snap);
  }
  return s;
};

const sameSet = (pairs, keys) => {
  if (!pairs || pairs.length !== keys.size) return false;
  return pairs.every(([x, y]) => keys.has(pk(uk(x.p, x.i), uk(y.p, y.i))));
};

T.swingTo = (function (swingTo0) {
  return function (s, p) {
    const ws = this.ws, R = s.reopen;
    if (!R) return swingTo0.call(this, s, p);
    // its own snaps stay out of the closing search until it is brought back
    ws.snapSuppress = R.state === 'free' ? null : R.keys;
    try { swingTo0.call(this, s, p); } finally { ws.snapSuppress = null; }
    const d = Math.abs(wrap(s.delta));
    const plan = s.plan;
    if (R.state === 'held' && d >= SNAP_OPEN.pull) { R.state = 'away'; R.max = d; }
    if (R.state === 'away') {
      R.max = Math.max(R.max, d);
      if (d <= FOLD_CLOSE.engage && d <= R.max - SNAP_OPEN.back) {
        // brought back: its snaps may close again (the usual closing)
        R.state = 'free';
        ws.clearClosePreview(s);
        ws.shell.setAngle(plan, s.theta0 + s.delta);
        ws.foldCloseStep(s);
      }
    }
    const at = () => ws.shellGroup.localToWorld(plan.P.centroid.clone().applyMatrix4(plan.P.M));
    if (R.state === 'held') {
      // still shut: the pull has not gone far enough
      ws.clearClosePreview(s);
      s.commit = null;
      s.engaged = null;
      ws.shell.setAngle(plan, s.theta0);
      const marks = new Map();
      for (const k of R.keys) for (const h of k.split('~')) marks.set(h, MEET);
      ws.foldMarks = marks;
      ws.updateMatrices();
      ws.checkOverlaps();
      ws.refreshStyles();
      ws.setTag(`Snapped shut · pull P${plan.P.no} further to open it · let go to keep it shut`, at());
      return;
    }
    if (R.state === 'away' && (!ws.tagText || /^Fold · /.test(ws.tagText))) {
      const f = Math.round(Math.abs(deg(ws.foldOf ? ws.foldOf(plan.e) : ws.shell.angle(plan.e, plan.P, plan.Q))));
      ws.setTag(`Snap released · P${plan.P.no} swings on hinge ${plan.e.no} (${f}°) · bring it back to snap it shut`, at());
    }
  };
})(T.swingTo);

// The end of a Fold drag or tap: edges that met become snaps; a drag that
// reopened snaps reports it (or, never let go, changes nothing).
const endTurn0 = W.endTurn;
W.endTurn = function (plan, snap = true) {
  const s = this.foldSwing && this.foldSwing.plan === plan ? this.foldSwing : null;
  const R = s && s.reopen;
  const commit = s && s.commit;
  const ctx = this.state.mtool === 'fold' && this.state.mode === 'shape' && !!(s || (plan && plan.tap));
  const unchanged = R && (R.state === 'held' || (commit && !commit.turns.length && sameSet(commit.pairs, R.keys)));
  this.snapCtx = ctx && !unchanged;
  try { endTurn0.call(this, plan, snap); } finally { this.snapCtx = false; this.snapSuppress = null; }
  if (!R) return;
  if (unchanged) {
    // still (or again) shut where it started: no change, no Undo step
    const top = this.history[this.history.length - 1];
    if (top === R.before) this.history.pop();
    this.restoreSnapshot(R.before);
    this.app.toast(R.state === 'held'
      ? `Still snapped shut. Pull P${plan.P.no} further to open it about its hinge, or tap it to lay it flat.`
      : `Snapped shut again, as it was.`, 4000);
    this.app.notify?.();
    return;
  }
  // which of its snaps let go (some may have closed again as part of another closing)
  const loose = [...R.keys].filter((k) => !this.snapJoined(k));
  this.dropSnaps(this.seamSnapKeys(loose));
  const seamsGone = R.seams.filter(([a, b]) => loose.includes(pk(a, b)));
  if (seamsGone.length) this.rememberPartners?.(seamsGone);
  if (!loose.length || commit) { this.app.notify?.(); return; }
  const P = this.shell.panelById.get(plan.P.id);
  const e = this.hingeByKey ? this.hingeByKey([plan.P.id, plan.Q.id].sort().join('|')) : null;
  const f = e && this.foldOf ? Math.round(Math.abs(deg(this.foldOf(e))) * 10) / 10 : null;
  this.app.toast(`Released ${loose.length === 1 ? 'the snap' : `${loose.length} snaps`} that held P${P ? P.no : '?'} shut; it swings on hinge ${e ? e.no : '?'}${f != null ? `, now at ${f}°` : ''}, and its hinge${this.shell.edges.some((x) => x.type === 'hinge' && x !== e && x.uses.some((u) => u.panel === P)) ? 's stay' : ' stays'}. Bring it back to snap it shut; Undo closes it.`, 6000);
  this.app.notify?.();
};

// Tracking lost or Undo mid-drag: nothing stays lifted.
const restoreSnapshot0 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  this.snapSuppress = null;
  this.reopenNext = null;
  return restoreSnapshot0.call(this, snap);
};

// Unfold and Refold act on whole forms: the joins they open or make are
// theirs, not Fold's snaps.
for (const k of ['unfoldNets', 'topRefold']) {
  const f = W[k];
  if (!f) continue;
  W[k] = function (...a) {
    const c0 = this.changes || 0;
    const r = f.apply(this, a);
    const done = () => { if ((this.changes || 0) !== c0 && this.comp.snaps.length) this.comp.snaps = []; };
    if (r && typeof r.then === 'function') return r.then((v) => { done(); return v; });
    done();
    return r;
  };
}
