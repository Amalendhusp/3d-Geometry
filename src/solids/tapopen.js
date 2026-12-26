// Fold: open a 3D form one tap at a time, toward its net.
//
// With Fold on, a tap on a face that is up off the table opens it outward
// along the form's own hinges (its net layout), toward the faces that lie on
// the table (or, with nothing on the table, toward the face the form rests
// on):
//  - A face whose hinge toward the table is folded swings out about that
//    hinge until it is in line with the face across it (0°, as in the net),
//    taking the faces hinged beyond it along. A square face of a cube opens
//    90°; a side face comes down onto the table.
//  - A face already in line with the face it hangs from (part of a sheet
//    that has opened flat but still stands up) brings the whole sheet down:
//    the section swings about its nearest folded hinge toward the table,
//    and lands in the plane of the face across that hinge (on the table,
//    when that face lies on it). On a form made as 3D (a 3D object, or a net
//    that has closed) this is what a tap on such a face does, unless folding
//    the face back would close the form (two or more of its edges meet):
//    then it folds shut, as before. A net built flat keeps folding up.
//    With the round control set to Unfold, every tap opens toward flat: a
//    face in line with the face it hangs from always brings its section
//    down (a raised strip of faces opens from the tapped face, wherever on
//    it the tap lands); it never folds shut or up.
// The swing is checked first: if it would pass a face through another, or
// go down through the table, nothing moves; the face in the way is shown red
// with the hinge that was to open, and a face that can open now (one that
// clears the way) is named, its hinge in green.
// A face lying on the table folds up (tapfold.js), about a hinge that is
// still flat: tap-to-close and the snaps where edges meet are unchanged, a
// flat net's first tap raises the face upward, and the angle a hinge was
// opened from is the angle a tap folds it back to.
// Each tap that moves something is one Undo step.

import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const FLAT = (0.5 * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const angleText = (f) => `${Math.round(Math.abs(deg(f)) * 10) / 10}°`;
const keyOf = (e) => e.uses.map((u) => u.panel.id).sort().join('|');
const useKey = (p, i) => `${p.id}#${i}`;
const isHinge = (e) => e.type === 'hinge' && e.shared && e.uses.length === 2;
const COL = { bad: '#e0452b', go: '#2fbf71' };
const mem = (ws) => ws.foldMemory || (ws.foldMemory = new Map());

// The part of a form that is settled on the table: faces lying on it that
// are joined to one another by flat hinges (in their net layout), the group
// with the face the form rests on (else the largest). A face that landed on
// the table still folded against its neighbour is not part of it: it is
// lifted again as the faces it hangs from open. null when nothing lies on
// the table.
W.settledOnTable = function (comp) {
  const sh = this.shell;
  const on = [...comp].filter((p) => this.lyingFlat(p));
  if (!on.length) return null;
  const seen = new Set();
  const groups = [];
  for (const s of on) {
    if (seen.has(s)) continue;
    const g = new Set([s]);
    const stack = [s];
    seen.add(s);
    while (stack.length) {
      const q = stack.pop();
      for (const e of q.edges) {
        if (!isHinge(e) || Math.abs(this.foldOf(e)) >= FLAT) continue;
        const r = sh.other(e, q);
        if (!seen.has(r) && this.lyingFlat(r)) { seen.add(r); g.add(r); stack.push(r); }
      }
    }
    groups.push(g);
  }
  const root = sh.rootOf(comp);
  return groups.find((g) => g.has(root)) || groups.sort((a, b) => b.size - a.size)[0];
};

// The hinge path from P to the part of its form that holds it: the faces
// settled on the table (the nearest of them), or the face the form rests on.
// { path: [{ X, Y, e }] from P outward (X on P's side of hinge e, Y across
// it), anchor, anchors } or null.
W.hingePathFrom = function (P) {
  const sh = this.shell;
  const comp = sh.hingeComponent(P);
  const anchors = this.settledOnTable(comp) || new Set([sh.rootOf(comp)]);
  if (anchors.has(P)) return { path: [], anchor: P, anchors };
  const prev = new Map([...anchors].map((a) => [a, null]));
  const queue = [...anchors];
  while (queue.length && !prev.has(P)) {
    const p = queue.shift();
    for (const e of p.edges) {
      if (!isHinge(e)) continue;
      const r = sh.other(e, p);
      if (!prev.has(r)) { prev.set(r, { p, e }); queue.push(r); }
    }
  }
  if (!prev.has(P)) return null;
  const path = [];
  let cur = P;
  while (prev.get(cur)) { const { p, e } = prev.get(cur); path.push({ X: cur, Y: p, e }); cur = p; }
  return { path, anchor: cur, anchors };
};

// What swings when hinge e opens from the side of X: X and everything hinged
// beyond it, away from the anchors. { P, Q, e, mode, moving, rebase } or { error }.
W.openPlan = function (e, X, anchor, anchors = new Set([anchor])) {
  const sh = this.shell;
  const Y = sh.other(e, X);
  if (!sh.intact(e)) return { error: `its hinge with P${Y.no} is apart` };
  const side = sh.hingeComponent(X, e);
  if (side.has(Y)) return { error: 'its hinges form a closed loop, so it cannot swing; cut one edge of the loop first', loop: sh.loopEdges(X, Y, e) };
  const lift = [...side].find((p) => anchors.has(p));
  if (lift) return { error: this.lyingFlat(lift) ? `it would lift P${lift.no} off the table` : 'that side holds the form', lifts: this.lyingFlat(lift) ? lift : null };
  const root = sh.rootOf(sh.hingeComponent(X));
  return { P: X, Q: Y, e, mode: 'group', moving: [...side], rebase: side.has(root) ? anchor : null };
};

// How many edges of the swinging side meet edges of the rest at a fold: cut
// edges whose two sides come together, and free edges landing on free edges.
W.edgesMetAt = function (plan, fold) {
  const sh = this.shell;
  const mov = new Set(plan.moving);
  const tol = this.edgeLen * 1e-3;
  const free = (p) => p.edges.map((e, i) => (e.uses.length === 1 && !this.isSeamed(p, i) ? i : -1)).filter((i) => i >= 0);
  return this.withFold(plan, fold, () => {
    let n = 0;
    for (const e of sh.edges) if (e.shared && e.uses.length === 2 && e.type !== 'hinge' && mov.has(e.uses[0].panel) !== mov.has(e.uses[1].panel) && sh.intact(e)) n++;
    const still = [];
    for (const p of sh.panels) if (!mov.has(p)) { const w = sh.worldPoly(p); for (const i of free(p)) still.push([w[i], w[(i + 1) % w.length]]); }
    if (still.length) for (const p of plan.moving) {
      const w = sh.worldPoly(p);
      for (const i of free(p)) { const a = w[i], b = w[(i + 1) % w.length]; if (still.some(([c, d]) => a.distanceTo(d) < tol && b.distanceTo(c) < tol)) n++; }
    }
    return n;
  });
};

// Would a tap that folds P about the (flat) hinge to the face it hangs from
// close the form there? (Then the tap folds it shut: tap-to-close.)
W.tapWouldClose = function (P, step) {
  const plan = this.tapPlanFor(step.e, P);
  if (plan.error) return false;
  const m = mem(this).get(keyOf(step.e));
  const fold = m != null ? m : this.intendedFold(plan).fold;
  if (fold == null || Math.abs(fold) < FLAT) return false;
  return this.edgesMetAt(plan, fold) >= 2;
};

// What a tap on P does now: { kind: 'open', step, plan, f0, section, anchor }
// when it opens the form, else null (it folds: tapfold.js).
W.tapDecide = function (P) {
  if (!P || this.lyingFlat(P)) return null;
  const hp = this.hingePathFrom(P);
  if (!hp || !hp.path.length) return null;
  const folded = (s) => Math.abs(this.foldOf(s.e)) >= FLAT;
  const first = hp.path[0];
  let step = null, section = false;
  if (folded(first)) step = first;
  else {
    // (the round control set to Unfold: the tap opens toward flat, always)
    const toFlat = this.foldOn === false;
    if (!toFlat && this.restFlat(this.componentOf(P))) return null;   // a net being folded up: P folds on
    if (!toFlat && this.tapWouldClose(P, first)) return null;           // folding P back closes the form
    step = hp.path.find(folded);
    if (!step) return null;
    section = true;
  }
  return { kind: 'open', step, plan: this.openPlan(step.e, step.X, hp.anchor, hp.anchors), f0: this.foldOf(step.e), section, anchor: hp.anchor };
};

// The same, worked out once per change of the model (for the Fold bar).
W.tapDecideCached = function (P) {
  if (!P) return null;
  if (this.anim) return this.tapDecide(P);
  const sig = `${P.id}|${this.changes || 0}|${this.history.length}|${(this.future || []).length}|${this.shell.panels.length}`;
  const c = this.tapDecideMemo;
  if (c && c.sig === sig) return c.d;
  const d = this.tapDecide(P);
  this.tapDecideMemo = { sig, d };
  return d;
};

// A face that can open now, starting from those given (a face in the way,
// then what is in its way, ...): { panel, e, n } or null.
W.tapOpenSuggest = function (start, seen = new Set()) {
  const queue = [...start];
  let tries = 0;
  while (queue.length && tries < 8) {
    const C = queue.shift();
    if (!C || seen.has(C.id)) continue;
    seen.add(C.id);
    tries++;
    const d = this.tapDecide(C);
    if (!d || d.plan.error) continue;
    const h = this.tapSweep(d.plan, 0, true);
    if (!h) return { panel: C, e: d.step.e, n: d.plan.moving.length };
    if (h.blocker) queue.push(h.blocker);
  }
  return null;
};

const sectionText = (plan) => {
  const nos = plan.moving.map((p) => p.no).sort((a, b) => a - b);
  return nos.length > 4 ? `P${nos.slice(0, 4).join(', P')} …` : `P${nos.join(', P')}`;
};

// Open: check the swing, then make it (one Undo step), or say what to try.
W.tapOpen = function (P, d) {
  const { plan, step } = d;
  const n = plan.error ? 1 : plan.moving.length;
  const what = d.section && !plan.error ? `the section ${sectionText(plan)}` : n > 1 ? `P${P.no} with the ${n - 1} face${n === 2 ? '' : 's'} hinged beyond it` : `P${P.no}`;
  if (plan.error) {
    if (plan.lifts) { this.blockPanels = new Set([plan.lifts]); this.tapBlock = true; }
    if (plan.loop) this.tapMarks = new Map(plan.loop.flatMap((e) => e.uses.map((u) => [useKey(u.panel, u.i), COL.bad])));
    this.app.toast(`P${P.no} stays: opening ${what} about hinge ${step.e.no} is not possible here (${plan.error}).`, 6000);
    this.refreshStyles();
    return false;
  }
  const hit = this.tapSweep(plan, 0, true);
  if (hit) { this.tapOpenBlocked(P, d, hit, what); return false; }
  this.setTapActive(step.e, plan, P);
  return this.tapMove(plan, 0, { remember: d.f0, verb: 'open', tapped: P.id, swept: true });
};

// Everything a swing would pass through on its whole way (not only the
// first), so a refusal can name every face in the way at once.
W.tapSweepAll = function (plan, fold, table = false) {
  const sh = this.shell;
  const mov = new Set(plan.moving);
  const filter = (a, b) => mov.has(a) !== mov.has(b);
  const before = new Set(sh.overlaps(filter).pairs.map(([a, b]) => `${a.id}|${b.id}`));
  const tol = this.edgeLen * 0.02;
  const low = () => {
    let best = null;
    for (const p of plan.moving) for (const v of sh.worldPoly(p)) if (!best || v.y < best.y) best = v;
    return best;
  };
  const floor = Math.min(-tol, low().y - tol);
  const f0 = this.foldOf(plan.e);
  const n = Math.max(2, Math.ceil(Math.abs(fold - f0) / (4 * Math.PI / 180)));
  const blockers = [];
  let tableHit = null;
  for (let k = 1; k <= n; k++) {
    const f = f0 + (fold - f0) * (k / n);
    this.withFold(plan, f, () => {
      for (const [a, b] of sh.overlaps(filter).pairs) {
        if (before.has(`${a.id}|${b.id}`)) continue;
        const B = mov.has(a) ? b : a;
        if (!blockers.includes(B)) blockers.push(B);
      }
      if (table && !tableHit) { const v = low(); if (v.y < floor) tableHit = { at: f, point: v.clone().setY(0) }; }
    });
  }
  return { blockers, table: tableHit };
};

const listNames = (ps) => { const t = ps.map((p) => `P${p.no}`); return t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}` : t[0]; };

W.tapOpenBlocked = function (P, d, hit, what) {
  const marks = new Map();
  for (const u of d.step.e.uses) marks.set(useKey(u.panel, u.i), COL.bad);
  const seen = new Set([P.id, ...d.plan.moving.map((p) => p.id)]);
  const all = this.tapSweepAll(d.plan, 0, true);
  const blockers = all.blockers.length ? all.blockers : hit.blocker ? [hit.blocker] : [];
  // first a face in the way that can open now; failing that, a face hinged
  // beyond the tapped one that can (it leaves less to swing)
  let sug = blockers.length ? this.tapOpenSuggest(blockers, seen) : null, lighter = false;
  if (!sug && d.plan.moving.length > 1) {
    const beyond = d.plan.moving.filter((p) => p !== P && p !== d.plan.P);
    sug = this.tapOpenSuggest(beyond, new Set([P.id, ...blockers.map((b) => b.id)]));
    lighter = !!sug;
  }
  if (sug) for (const u of sug.e.uses) marks.set(useKey(u.panel, u.i), COL.go);
  this.tapMarks = marks;
  const at = `at ${angleText(hit.at)} of the ${angleText(d.f0)} it opens`;
  // the first sentence (all a phone shows at once) says what to try first
  const inWay = blockers.length ? `${listNames(blockers)} ${blockers.length > 1 ? 'are' : 'is'} in the way (red)` : 'the table is in the way (red)';
  const head = sug ? `P${P.no} stays: tap P${sug.panel.no} first (its hinge in green).` : `P${P.no} stays: ${inWay}.`;
  const why = sug ? ` P${sug.panel.no} can open now${lighter ? ', which leaves less to swing' : ''}.` : '';
  if (!blockers.length) {
    this.showTableMark({ point: hit.point });
    this.app.toast(`${head} Opening ${what} about hinge ${d.step.e.no} (red) would go down through the table (red) ${at}.${why || ' Turn the form with Rotate to give it room, or open the faces around it first.'}`, 7000);
  } else {
    if (all.table) this.showTableMark({ point: all.table.point });
    this.blockPanels = new Set(blockers);
    this.tapBlock = true;
    const through = `${listNames(blockers)} (red)${all.table ? ' and the table' : ''}`;
    this.app.toast(`${head} Opening ${what} about hinge ${d.step.e.no} (red) would pass through ${through}, the first ${at}.${why || ' Open the faces around it first, or drag it for finer control.'}`, 7000);
  }
  this.refreshStyles();
};

// The report once an opening tap has landed (tapfold.js endTurn).
W.tapOpenText = function (plan, tap, no, opened, joined = '') {
  const sh = this.shell;
  const X = sh.panelById.get(plan.P.id), Q = sh.panelById.get(plan.Q.id);
  const T = (tap.tapped && sh.panelById.get(tap.tapped)) || X;
  if (!X || !Q || !T) return `Opened ${angleText(tap.from)} about hinge ${no}.${opened}`;
  const n = tap.n || plan.moving.length;
  const down = this.lyingFlat(T);
  const where = down ? (n > 1 ? 'they lie on the table' : 'it lies on the table') : `${n > 1 ? 'they are' : 'it is'} in line with P${Q.no}`;
  let s;
  if (T === X) s = n > 1 ? `P${X.no} opened ${angleText(tap.from)} out about hinge ${no}, with the ${n - 1} face${n === 2 ? '' : 's'} hinged beyond it; ${where}.` : `P${X.no} opened ${angleText(tap.from)} out about hinge ${no}; ${where}.`;
  else s = `P${T.no} came down with P${X.no} as one section (${n} faces), ${angleText(tap.from)} about hinge ${no}; ${where}.`;
  // what the next tap on it does
  let next;
  if (this.foldOn === false && this.state.mtool === 'fold') next = this.tapDecide(T) ? 'Tap it again to keep opening.' : 'To fold it back, set the round control to Fold and tap it.';
  else if (down) next = 'Tap it again to fold it back up.';
  else if (this.tapDecide(T)) next = 'Tap it again to keep opening.';
  else {
    const hp = this.hingePathFrom(T);
    next = hp && hp.path.length && this.tapWouldClose(T, hp.path[0]) ? 'Tap it again to fold it back shut.' : 'Tap it again to fold it back.';
  }
  return `${s}${opened}${joined} ${next}`;
};

// A face on the table folds up about a hinge that is still flat (not about
// the hinge of a face standing on it).
const tapHinges0 = W.tapHinges;
W.tapHinges = function (P) {
  const r = tapHinges0.call(this, P);
  if (r.opts.length > 1 && this.lyingFlat(P)) {
    const flat = r.opts.filter((o) => Math.abs(this.foldOf(o.e)) < FLAT);
    if (flat.length) r.opts = flat;
  }
  return r;
};

const foldTap0 = W.foldTap;
W.foldTap = function (hit) {
  const P = hit && hit.panel;
  if (!P) return foldTap0.call(this, hit);
  if (this.anim) this.stopAnim();
  const d = this.tapDecide(P);
  if (d) { this.tapClear(); this.tapOpen(P, d); return; }
  if (this.lyingFlat(P)) {
    const r = this.tapHinges(P);
    if (!r.opts.length && r.table) {
      // the face the form stands on: say which face can open first
      this.tapClear();
      this.tapActive = null;
      const comp = [...this.shell.hingeComponent(P)].filter((p) => p !== P && !this.lyingFlat(p));
      const cy = (p) => this.shell.worldPoly(p).reduce((a, v) => a + v.y, 0) / p.verts.length;
      comp.sort((a, b) => cy(b) - cy(a));
      const sug = this.tapOpenSuggest(comp.slice(0, 6), new Set([P.id]));
      this.showTableMark({ panel: P });
      if (sug) this.tapMarks = new Map(sug.e.uses.map((u) => [useKey(u.panel, u.i), COL.go]));
      this.app.toast(sug ? `P${P.no} stays: tap P${sug.panel.no} first (its hinge in green). P${P.no} rests on the table and holds the form (red); P${sug.panel.no} can open now.` : `P${P.no} stays: it rests on the table and holds the form (red). Turn the form with Rotate to bring P${P.no} up first.`, 6000);
      this.refreshStyles();
      return;
    }
  }
  return foldTap0.call(this, hit);
};

// The bar: for a face standing in line with the face it hangs from, say that
// the next tap on it opens the section (not that it folds it).
const foldBarSync0 = W.foldBarSync;
W.foldBarSync = function () {
  foldBarSync0.call(this);
  if (this.state.mtool !== 'fold' || this.placing || this.tapPending || !this.tapActive) return;
  const e = this.hingeByKey(this.tapActive.key);
  if (!e || Math.abs(this.foldOf(e)) >= FLAT) return;
  const X = this.shell.panelById.get(this.tapActive.x);
  if (!X || this.lyingFlat(X)) return;
  const d = this.tapDecideCached(X);
  if (!d || keyOf(d.step.e) === this.tapActive.key) return;
  const text = document.querySelector('#foldText');
  if (text) text.textContent = `Hinge ${e.no} · P${X.no} in line with P${this.shell.other(e, X)?.no ?? '?'}, standing · a tap on it opens hinge ${d.step.e.no} (P${d.step.X.no} on P${d.step.Y.no})`;
};
