// Fold (Shape): closing seams by hand.
//
// While a panel swings, the free edges of the swinging side are matched with
// free edges of the rest of the object. For each pair that could meet, the
// closing pose is worked out: the turn of the dragged hinge that brings the
// two edges together, with the neighbour that owns the other edge turning
// too when it stands a little off (and further neighbours turning to meet
// the edges of that pose). A closing pose counts only when it is valid: the
// panels keep their size and hinges, no faces pass through each other, and
// no edge would end up with three faces on it.
//
//  - Approaching: the nearest valid closing has both its edges outlined in
//    amber, and the hint says which panels are about to meet.
//  - Within ENGAGE of the dragged angle: the form takes the closing pose
//    (the preview), the meeting edges turn green, and releasing joins them.
//    The preview holds until the drag is RELEASE away from it (a deliberate
//    pull away lets it go; small wobbles do not).
//  - Two different closings about as near as each other: neither is taken;
//    both stay outlined and the hint names them, so the drag decides.
//  - A pair that would meet only in an invalid pose is outlined red, with
//    the reason, and never joins.
//
// Edges count as free when nothing joins them: an edge of one panel, or one
// side of a cut edge whose two panels have come apart (two squares that lay
// side by side in the flat net and fold away from each other). Refold
// treats them the same way.
//
// The fold, any neighbour's turn and the seams are one Undo step (the step
// is recorded when the drag starts).

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { solveAngles } from './modes.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;
const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ukey = (h) => `${h.p.id}#${h.i}`;
const pairId = (a, b) => [ukey(a), ukey(b)].sort().join('~');

export const FOLD_CLOSE = {
  engage: rad(20), // a closing pose this near the dragged angle is previewed (and joins on release)
  release: rad(30), // a previewed pose lets go only when the drag is this far from it
  reach: 0.75, // edge pairs whose ends are this close (in edge lengths) are looked at
  partner: rad(60), // the neighbour owning the other edge may turn this far to meet it
  also: rad(30), // further neighbours may turn this far to meet edges of the closing pose
  tie: rad(5), // two different closings this near each other in drag angle are ambiguous
  near: rad(40), // a valid closing this near is outlined amber (approaching)
};

const COLOR = { meet: '#36d98a', near: '#f0b44c', bad: '#e0452b' };

// Two sides of one cut edge pair up only when Fold snapped them together
// before (a closed form's own edge, see snapopen.js): they can snap shut
// again. (Otherwise two squares that lay side by side in the flat net would
// rejoin as they unfold.)
W.sameEdgeOk = function (x, y) { return !!(this.snapSet && this.snapSet().has(pairId(x, y))); };

// Free edges of an object: open to a seam.
W.openUses = function (comp) {
  const sh = this.shell, out = [];
  for (const p of comp) {
    p.edges.forEach((e, i) => {
      if (this.isSeamed(p, i)) return;
      if (e.uses.length === 1 || (e.uses.length === 2 && e.type !== 'hinge' && !sh.intact(e))) out.push({ p, i, e });
    });
  }
  return out;
};

const endsOf = (sh, h) => { const w = sh.worldPoly(h.p); return [w[h.i], w[(h.i + 1) % w.length]]; };

// Two free edges lying on each other, ends matched head to tail.
W.usesMeet = function (x, y, tol = this.edgeLen * 1e-5) {
  const [x0, x1] = endsOf(this.shell, x), [y0, y1] = endsOf(this.shell, y);
  return x0.distanceTo(y1) < tol && x1.distanceTo(y0) < tol;
};

// The turn of `plan` (its moving side) that puts edge m (moving) on edge f,
// or null when no turn of that hinge alone does.
W.turnToMeet = function (plan, m, f) {
  const sh = this.shell, tol = this.edgeLen * 1e-5;
  const { a, u } = sh.axis(plan.e, plan.P);
  const A = a.clone().applyMatrix4(plan.Q.M), U = u.clone().transformDirection(plan.Q.M).normalize();
  const [m0, m1] = endsOf(sh, m), [f0, f1] = endsOf(sh, f);
  if (Math.abs(m0.distanceTo(m1) - f0.distanceTo(f1)) > tol) return null;
  const turn = (X, Y) => {
    const rx = X.clone().sub(A), ry = Y.clone().sub(A);
    const hx = rx.dot(U), hy = ry.dot(U);
    if (Math.abs(hx - hy) > tol) return null;
    rx.addScaledVector(U, -hx); ry.addScaledVector(U, -hy);
    const lx = rx.length(), ly = ry.length();
    if (Math.abs(lx - ly) > tol) return null;
    if (lx < tol) return 'any';
    return Math.atan2(new THREE.Vector3().crossVectors(rx, ry).dot(U), rx.dot(ry));
  };
  const d1 = turn(m0, f1), d2 = turn(m1, f0);
  if (d1 === null || d2 === null || (d1 === 'any' && d2 === 'any')) return null;
  if (d1 !== 'any' && d2 !== 'any' && Math.abs(wrap(d1 - d2)) > 1e-5) return null;
  return d1 === 'any' ? d2 : d1;
};

// The neighbouring panel's own hinge, if turning it moves only that panel's
// side: not the panels already turning, not what the folded panel hangs
// from, nothing glued across.
W.partnerPlan = function (B, plan, busy = new Set(plan.moving)) {
  const sh = this.shell;
  let best = null;
  for (const e of B.edges) {
    if (e.type !== 'hinge' || !e.shared) continue;
    const pl = sh.plan(B, e, 'group');
    if (pl.error || pl.moving.some((p) => busy.has(p) || p === plan.Q)) continue;
    const ids = new Set(pl.moving.map((p) => p.id));
    if (this.comp.seams.some(([a, b]) => ids.has(a.split('#')[0]) !== ids.has(b.split('#')[0]))) continue;
    if (!best || pl.moving.length < best.moving.length) best = pl;
  }
  return best;
};

// The closing pose that brings m (moving side) onto f, from the current
// pose: { theta, turns, pairs, bad }. The current pose is left as it was.
W.closingFor = function (plan, m, f, open) {
  const sh = this.shell, L = this.edgeLen;
  const theta0 = sh.angle(plan.e, plan.P, plan.Q);
  const C = FOLD_CLOSE;
  let theta = null, turns = [];
  const d = this.turnToMeet(plan, m, f);
  if (d !== null) theta = theta0 + d;
  else {
    const pB = this.partnerPlan(f.p, plan);
    if (pB) {
      const b0 = sh.angle(pB.e, pB.P, pB.Q);
      const pose = (x) => { sh.setAngle(plan, x[0]); sh.setAngle(pB, x[1]); };
      const resid = () => {
        const [m0, m1] = endsOf(sh, m), [f0, f1] = endsOf(sh, f);
        const d0 = m0.sub(f1).divideScalar(L), d1 = m1.sub(f0).divideScalar(L);
        return [d0.x, d0.y, d0.z, d1.x, d1.y, d1.z];
      };
      const jac = () => {
        const x = [sh.angle(plan.e, plan.P, plan.Q), sh.angle(pB.e, pB.P, pB.Q)], r0 = resid(), J = [];
        for (let k = 0; k < 2; k++) { const xk = x.slice(); xk[k] += 1e-7; pose(xk); J.push(resid().map((v, i) => (v - r0[i]) / 1e-7)); pose(x); }
        return J;
      };
      const r = solveAngles([theta0, b0], pose, resid, jac, { iters: 40, tol: 1e-11, maxStep: 0.35 });
      if (r.err < 1e-8 && Math.abs(wrap(r.x[1] - b0)) <= C.partner) { theta = r.x[0]; turns = [{ plan: pB, from: b0, to: r.x[1] }]; }
      pose([theta0, b0]);
    }
  }
  if (theta === null) return null;
  // Pose it, let further neighbours turn to meet edges of this pose, and see
  // what meets.
  sh.setAngle(plan, theta);
  for (const t of turns) sh.setAngle(t.plan, t.to);
  const busy = new Set([...plan.moving, ...turns.flatMap((t) => t.plan.moving)]);
  const movingSet = new Set(plan.moving);
  const turnedBy = (p) => (movingSet.has(p) ? 'drag' : turns.findIndex((t) => t.plan.moving.includes(p)));
  for (let k = 0; k < 4; k++) {
    let added = false;
    for (const x of open) {
      if (!busy.has(x.p)) continue;
      for (const y of open) {
        if (busy.has(y.p) || y.e === x.e || this.usesMeet(x, y)) continue;
        const [x0, x1] = endsOf(sh, x), [y0, y1] = endsOf(sh, y);
        if (Math.max(x0.distanceTo(y1), x1.distanceTo(y0)) > L * 0.35) continue;
        const pY = this.partnerPlan(y.p, plan, busy);
        if (!pY) continue;
        const dy = this.turnToMeet(pY, y, x);
        if (dy === null || Math.abs(dy) > C.also) continue;
        const y0a = sh.angle(pY.e, pY.P, pY.Q);
        sh.setAngle(pY, y0a + dy);
        turns.push({ plan: pY, from: y0a, to: y0a + dy });
        for (const p of pY.moving) busy.add(p);
        added = true;
        break;
      }
      if (added) break;
    }
    if (!added) break;
  }
  // Every pair of free edges that now lie on each other, between panels
  // that moved apart from each other.
  const pairs = [];
  for (let a = 0; a < open.length; a++) {
    for (let b = a + 1; b < open.length; b++) {
      const x = open[a], y = open[b];
      if (x.e === y.e && !this.sameEdgeOk(x, y)) continue;
      const tx = busy.has(x.p) ? turnedBy(x.p) : null, ty = busy.has(y.p) ? turnedBy(y.p) : null;
      if (tx === ty) continue;
      if (this.usesMeet(x, y)) pairs.push(movingSet.has(y.p) ? [y, x] : [x, y]);
    }
  }
  let bad = null;
  // An edge meeting two edges at once would put three faces on one edge.
  const count = new Map();
  for (const [x, y] of pairs) for (const h of [x, y]) count.set(ukey(h), (count.get(ukey(h)) || 0) + 1);
  const three = pairs.filter(([x, y]) => count.get(ukey(x)) > 1 || count.get(ukey(y)) > 1);
  if (three.length) bad = { why: 'three', pairs: three, text: `three faces on one edge (${[...new Set(three.flat().map((h) => `P${h.p.no}`))].join(', ')})` };
  if (!bad) {
    const comp = new Set(this.componentOf(plan.P));
    const o = sh.overlaps((x, y) => comp.has(x) && comp.has(y) && (busy.has(x) || busy.has(y))).pairs[0];
    if (o) bad = { why: 'overlap', panels: o, text: `P${o[0].no} and P${o[1].no} would pass through each other` };
  }
  // Back to the pose it was in.
  for (let k = turns.length - 1; k >= 0; k--) sh.setAngle(turns[k].plan, turns[k].from);
  sh.setAngle(plan, theta0);
  // The pair it was worked out for has to be among them.
  if (!pairs.some(([x, y]) => (x === m && y === f) || (x === f && y === m))) return null;
  const key = pairs.map(([x, y]) => pairId(x, y)).sort().join('|');
  return { theta, turns, pairs, bad, key, m, f };
};

// Closing poses near the current drag, nearest first (by the turn of the
// dragged hinge from where the drag holds it). Cached for the drag: the
// rest of the object does not move while a closing is not previewed.
W.closingsNear = function (s) {
  const sh = this.shell, L = this.edgeLen;
  const plan = s.plan;
  const comp = this.componentOf(plan.P);
  const moving = new Set(plan.moving);
  if (!s.closeCache) s.closeCache = new Map();
  // Again at every step: two squares that lay side by side come apart as they fold.
  const open = this.openUses(comp);
  // A snap's own cut edge whose sides the drag holds exactly together is
  // still the closing being previewed (it would otherwise drop out).
  if (this.snapSet) {
    const mine = this.snapSet();
    for (const e of sh.edges) {
      if (e.uses.length !== 2 || e.type === 'hinge' || !sh.intact(e)) continue;
      const [u, v] = e.uses;
      if (moving.has(u.panel) === moving.has(v.panel) || !comp.includes(u.panel)) continue;
      const x = { p: u.panel, i: u.i, e }, y = { p: v.panel, i: v.i, e };
      if (!mine.has(pairId(x, y)) || this.isSeamed(x.p, x.i) || this.isSeamed(y.p, y.i)) continue;
      open.push(x, y);
    }
  }
  const theta = sh.angle(plan.e, plan.P, plan.Q);
  const mov = open.filter((h) => moving.has(h.p)), fix = open.filter((h) => !moving.has(h.p));
  const out = [];
  const seen = new Set();
  for (const m of mov) {
    const [m0, m1] = endsOf(sh, m);
    const lm = m0.distanceTo(m1);
    for (const f of fix) {
      if (f.e === m.e && !this.sameEdgeOk(m, f)) continue;
      const id = pairId(m, f);
      let c = s.closeCache.get(id);
      if (c === undefined) {
        const [f0, f1] = endsOf(sh, f);
        if (Math.abs(lm - f0.distanceTo(f1)) > L * 1e-4) { s.closeCache.set(id, null); continue; }
        if (Math.max(m0.distanceTo(f1), m1.distanceTo(f0)) > L * FOLD_CLOSE.reach) continue;
        c = this.closingFor(plan, m, f, open);
        s.closeCache.set(id, c);
      }
      if (!c || seen.has(c.key)) continue;
      seen.add(c.key);
      out.push({ ...c, dist: Math.abs(wrap(c.theta - theta)) });
    }
  }
  // A closing whose pairs are all part of another's at the same angle is the same closing.
  const same = (a, b) => Math.abs(wrap(a.theta - b.theta)) < rad(0.5);
  let kept = out.filter((c) => !out.some((o) => o !== c && same(o, c) && o.pairs.length > c.pairs.length && c.pairs.every(([x, y]) => o.pairs.some(([u, v]) => pairId(u, v) === pairId(x, y)))));
  // Snaps just released by a pull do not close again while the pull goes on
  // away from them (see snapopen.js).
  const off = this.snapSuppress;
  if (off) kept = kept.filter((c) => !c.pairs.some(([x, y]) => off.has(pairId(x, y))));
  return kept.sort((a, b) => a.dist - b.dist);
};

// Put the previewed closing's neighbours back where they were.
W.clearClosePreview = function (s) {
  if (s && s.preview) {
    for (let k = s.preview.turns.length - 1; k >= 0; k--) this.shell.setAngle(s.preview.turns[k].plan, s.preview.turns[k].from);
    s.preview = null;
  }
};

// After each step of a fold drag (Fold tool, Shape): preview, highlight.
W.foldCloseStep = function (s) {
  if (!s || !s.plan) return;
  const sh = this.shell, C = FOLD_CLOSE;
  const plan = s.plan;
  const theta = sh.angle(plan.e, plan.P, plan.Q); // where the drag holds it
  this.clearClosePreview(s);
  const all = this.closingsNear(s);
  const valid = all.filter((c) => !c.bad);
  // Keep the one previewed until the drag pulls well away from it.
  let pick = null;
  const held = s.engaged && valid.find((c) => c.key === s.engaged);
  if (held && held.dist <= C.release) pick = held;
  const nearest = valid[0] && valid[0].dist <= C.engage ? valid[0] : null;
  if (!pick || (nearest && nearest !== pick && nearest.dist + C.tie < pick.dist)) pick = nearest;
  // Another different closing about as near: ambiguous.
  const rival = pick && valid.find((c) => c !== pick && c.dist <= C.engage && Math.abs(c.dist - pick.dist) < C.tie);
  const marks = new Map();
  const mark = (pairs, color) => { for (const [x, y] of pairs) for (const h of [x, y]) if (!marks.has(ukey(h)) || color === COLOR.meet) marks.set(ukey(h), color); };
  let tag = '';
  s.commit = null;
  const names = (c) => { const ps = c.pairs.map(([x, y]) => `P${x.p.no}–P${y.p.no}`); return ps.length > 3 ? `${ps.slice(0, 3).join(', ')} and ${ps.length - 3} more` : ps.join(', '); };
  if (pick && rival) {
    s.engaged = null;
    mark(pick.pairs, COLOR.near);
    mark(rival.pairs, COLOR.near);
    tag = `Two ways to close here · fold toward the one you want · ${names(pick)} or ${names(rival)}`;
  } else if (pick) {
    s.engaged = pick.key;
    sh.setAngle(plan, pick.theta);
    for (const t of pick.turns) sh.setAngle(t.plan, t.to);
    s.preview = pick;
    s.commit = pick;
    mark(pick.pairs, COLOR.meet);
    const turned = [...new Set(pick.turns.map((t) => `P${t.plan.P.no}`))];
    tag = `Release to join · pull away to leave open · ${names(pick)}${turned.length ? ` (${turned.join(', ')} turn${turned.length === 1 ? 's' : ''} to meet)` : ''}`;
  } else {
    s.engaged = null;
    const blocked = all.find((c) => c.bad && c.dist <= C.engage);
    if (blocked) {
      mark(blocked.bad.pairs || blocked.pairs, COLOR.bad);
      tag = `Can't join: ${blocked.bad.text} · ${names(blocked)}`;
    } else if (valid.length && valid[0].dist <= C.near) {
      mark(valid[0].pairs, COLOR.near);
      tag = `${Math.round(deg(valid[0].dist))}° to close · ${names(valid[0])}`;
    }
  }
  this.foldMarks = marks.size ? marks : null;
  this.updateMatrices();
  this.checkOverlaps();
  this.refreshStyles();
  if (tag) {
    const at = plan.P.centroid.clone().applyMatrix4(plan.P.M);
    this.setTag(tag, this.shellGroup.localToWorld(at));
  } else if (this.tagText && !/^Fold · /.test(this.tagText)) this.hideTag();
};

// Fold tool: closing during the swing (Shape only).
const swingTo0 = T.swingTo;
T.swingTo = function (s, p) {
  swingTo0.call(this, s, p);
  if (this.ws.state.mode === 'shape') this.ws.foldCloseStep(s);
};

// The drag being released: join what the preview showed, else leave it as
// it lies (with the usual snap to flat or closed).
const startSwing0 = T.startSwing;
T.startSwing = function (ptr, hit) {
  const s = startSwing0.call(this, ptr, hit);
  if (s) this.ws.foldSwing = s;
  return s;
};

const endTurn0 = W.endTurn;
W.endTurn = function (plan, snap = true) {
  const s = this.foldSwing && this.foldSwing.plan === plan ? this.foldSwing : null;
  this.foldSwing = null;
  this.foldMarks = null;
  const c = s && s.commit;
  if (!c) {
    if (s) this.clearClosePreview(s);
    endTurn0.call(this, plan, snap);
    if (s) this.hideTag();
    return;
  }
  this.recordSeams(c.pairs);
  endTurn0.call(this, plan, false);
  this.hideTag();
  const P = plan.P;
  if (!this.checkClosure(P)) {
    const n = c.pairs.length;
    const left = this.openUses(this.componentOf(P)).length;
    const turned = [...new Set(c.turns.map((t) => `P${t.plan.P.no}`))];
    this.app.toast(`${n} edge${n === 1 ? '' : 's'} joined${turned.length ? ` (${turned.join(', ')} turned to meet)` : ''}. ${left ? `${left} edge${left === 1 ? '' : 's'} still open: keep folding, or leave it open.` : ''} Undo takes back the fold and the seam${n === 1 ? '' : 's'}.`.trim(), 5000);
  }
};

// Tracking lost or Undo mid-drag: nothing previewed stays marked.
const restoreSnapshot0 = W.restoreSnapshot;
W.restoreSnapshot = function (snap) {
  this.foldMarks = null;
  this.foldSwing = null;
  restoreSnapshot0.call(this, snap);
};

// Edge styles: the edges of the closing shown (both sides of each pair).
const edgeStyle0 = W.edgeStyle;
W.edgeStyle = function (p, e, okEdges) {
  if (this.foldMarks) {
    const u = e.uses.find((x) => x.panel === p);
    const col = u && this.foldMarks.get(`${p.id}#${u.i}`);
    if (col) return { color: col, w: this.edgeLen * 0.022 * (col === COLOR.meet ? 2.8 : 2.4) };
  }
  // A side of a cut edge glued to another panel's edge: drawn as a seam.
  if (e.uses.length === 2 && e.type !== 'hinge' && !this.clean && this.state.mode === 'shape') {
    const u = e.uses.find((x) => x.panel === p);
    if (u && this.isSeamed(p, u.i)) return { color: '#3a78e0', w: this.edgeLen * 0.022 * 1.4 };
  }
  return edgeStyle0.call(this, p, e, okEdges);
};
