// Extending a net that can already close (Shape), and folding it back.
//  - The outline of such a net is made of seams (edges that meet when it is
//    folded). A new panel can be attached to one: the folded form is
//    remembered, the net's own shape is taken as it lies, and the panel is
//    added there (first tap previews it, second tap places it; see below).
//  - Refold folds the remembered faces back as they were, and gives each new
//    panel the turn about its hinge at which its other edges meet edges of
//    the form (a seam). Where two different turns would both close something
//    it is ambiguous, and where none does it stays open: either way the panel
//    is turned outward (never into the form), outlined, and named.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { rigidFrom } from './pieces.js';

const W = SolidsWorkspace.prototype;
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };

// An outline seam of panel P near `local` (rest frame): cut, shared at rest,
// but its two faces lie apart now (an unfolded net).
W.outlineSeamNear = function (P, local, frac = 0.45) {
  const sh = this.shell, n = P.verts.length;
  let best = null, bd = this.edgeLen * frac;
  for (let i = 0; i < n; i++) {
    const e = P.edges[i];
    if (!e || e.uses.length !== 2 || e.type === 'hinge') continue;
    const Q = sh.other(e, P), j = e.uses.find((u) => u.panel === Q).i;
    const wp = sh.worldPoly(P), wq = sh.worldPoly(Q);
    // both ends: two faces of a flat net can share just one corner (a notch), and then the edge is free
    const meets = wp[i].distanceTo(wq[(j + 1) % wq.length]) < this.edgeLen * 1e-4 && wp[(i + 1) % n].distanceTo(wq[j]) < this.edgeLen * 1e-4;
    // two faces lying together (side by side in a flat net, or in an open net) share the edge: occupied
    if (meets && (sh.worldNormal(P).dot(sh.worldNormal(Q)) > 0.999 || !this.restClosed(this.componentOf(P)))) continue;
    const a = P.verts[i], b = P.verts[(i + 1) % n], ab = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(local.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
    const d = a.clone().addScaledVector(ab, t).distanceTo(local);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
};

const free0 = W.freeEdgeNear;
W.freeEdgeNear = function (P, local, frac = 0.45) {
  const i = free0.call(this, P, local, frac);
  if (i !== null || this.state.mode !== 'shape' || !this.placing) return i;
  const j = this.outlineSeamNear(P, local, frac);
  if (j === null) return null;
  const e = P.edges[j], Q = this.shell.other(e, P), k = e.uses.find((u) => u.panel === Q).i;
  const wp = this.shell.worldPoly(P), wq = this.shell.worldPoly(Q);
  this.extendAt = { pid: P.id, i: j, folded: wp[j].distanceTo(wq[(k + 1) % wq.length]) < this.edgeLen * 1e-4, partner: Q.no };
  return j;
};

// Take the object's net shape as it lies (rest = flat, poses = identity),
// remembering its folded form for Refold.
W.openForExtend = function (P) {
  const comp = this.componentOf(P);
  const ids = new Set(comp.map((p) => p.id));
  const known = new Map(comp.map((p) => [p.id, p.verts.map((v) => v.clone())]));
  const sh = this.shell;
  const world = new Map(comp.map((p) => [p.id, sh.worldPoly(p)]));
  let flat = world;
  if (this.extendAt && this.extendAt.folded) {
    // the net as it would lie flat (its seams apart), kept as what it remembers; the form stays folded on screen
    const saved = sh.panels.map((p) => p.M.clone());
    const F = sh.forest();
    sh.applyForest(F, sh.flatAngles(F));
    flat = new Map(comp.map((p) => [p.id, sh.worldPoly(p)]));
    sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  }
  // Edges joined in the closed form (cut edges shared at rest): once the
  // net takes its flat shape they are apart, so they are kept: glued while
  // the form stays folded, else remembered as partners for Refold.
  const opened = this.extendAt ? `${this.extendAt.pid}#${this.extendAt.i}` : null;
  const joined = [];
  for (const p of comp) p.edges.forEach((e, i) => {
    if (e.uses.length !== 2 || e.type === 'hinge' || e.uses[0].panel !== p) return;
    const u = e.uses[1], a = `${p.id}#${i}`, b = `${u.panel.id}#${u.i}`;
    if (a === opened || b === opened) return;
    joined.push([a, b]);
  });
  this.rebuildKeep((st) => {
    for (const p of comp) {
      const pc = this.comp.piece(p.solidId);
      const f = flat.get(p.id), w = world.get(p.id);
      if (pc) pc.verts = f.map((v) => v.clone());
      st.M.set(p.id, flat === world ? new THREE.Matrix4() : rigidFrom(f.slice(0, 3), w.slice(0, 3)));
    }
    // the seam that opens is no longer glued
    if (opened) this.comp.seams = this.comp.seams.filter(([a, b]) => a !== opened && b !== opened);
  });
  const free = (k) => { const h = k.lastIndexOf('#'); const P = sh.panelById.get(k.slice(0, h)); return P && P.edges[+k.slice(h + 1)] && P.edges[+k.slice(h + 1)].uses.length === 1; };
  const apart = joined.filter(([a, b]) => free(a) && free(b));
  if (this.extendAt && this.extendAt.folded) this.recordSeams(apart.map((x) => x.map((k) => { const h = k.lastIndexOf('#'); return { p: { id: k.slice(0, h) }, i: +k.slice(h + 1) }; })));
  else this.rememberPartners(apart);
  this.knownFold = { ids, known };
  return true;
};

// Placement: a tap near an edge previews the panel (green, or red with the
// face in the way outlined) and which edge it goes on; a second tap on the
// same edge places it.
const placeAt0 = W.placeAt;
W.placeAt = function (ptr) {
  if (this.state.mode !== 'shape' || !this.placing || this.placing.kind !== 'shape' || ptr.kind !== 'screen') return placeAt0.call(this, ptr);
  const hit = ptr.pick();
  this.extendAt = null;
  const plan = this.planPlacement(ptr, hit);
  if (!plan || plan.error || !plan.target) { this.placeAsk = null; this.showPlaceAsk(null); return placeAt0.call(this, ptr); }
  const key = `${plan.target.P.id}#${plan.target.i}`;
  const world = plan.verts.map((v) => v.clone().applyMatrix4(plan.M));
  const blocker = this.shell.meets([{ verts: world, normal: new THREE.Vector3(0, -1, 0) }], (p) => p === plan.target.P);
  // An ordinary free edge with room: placed at once, as before. On a form
  // that remembers its folded shape (an opened solid), a new panel lies in
  // that shape too, so one of its edges can land on an edge already there
  // (a side square along the hinge of the face beside it). That would make
  // three faces share one edge, which locks the hinge and leaves the new
  // edge out of Refold: the net takes its flat shape first (seams kept
  // glued, the form stays as it is on screen), as Open seam & add does.
  if (!this.extendAt && !blocker) {
    this.placeAsk = null; this.showPlaceAsk(null);
    const comp = this.componentOf(plan.target.P);
    if (!this.restFlat(comp) && this.restEdgeClash(plan)) {
      const before = this.snapshot();
      this.extendAt = { pid: plan.target.P.id, i: -1, folded: true, partner: null };
      this.openForExtend(plan.target.P);
      this.extendAt = null;
      this.knownFold = null;
      const ok = placeAt0.call(this, ptr);
      if (!ok) { this.restoreSnapshot(before); return false; }
      this.history.splice(this.history.length - 1, 1);
      this.history[this.history.length - 1] = before;
      return true;
    }
    return placeAt0.call(this, ptr);
  }
  if (!this.placeAsk || this.placeAsk.key !== key || blocker) {
    this.placeAsk = { key, blocker };
    this.showPlaceAsk(world, blocker, plan);
    const e = plan.target.P.edges[plan.target.i];
    const fold = this.extendAt && this.extendAt.folded;
    this.app.toast(blocker ? `Not here: in the ${fold ? 'folded form' : 'flat net'} a ${plan.shp.name.toLowerCase()} on edge ${e.no} of P${plan.target.P.no} would ${fold ? 'pass through' : 'overlap'} face P${blocker.no} (red). Try another edge.` : fold ? `Open seam & add: the seam between P${plan.target.P.no} and P${this.extendAt.partner} opens, the ${plan.shp.name.toLowerCase()} hinges on edge ${e.no} of P${plan.target.P.no} (orange) and P${this.extendAt.partner}'s edge comes free. Tap again to do it (one Undo step).` : `${plan.shp.name} on edge ${e.no} of P${plan.target.P.no} (green, the edge in orange)${this.extendAt ? ': this net closes now, so adding here takes the net as it lies; Refold folds it back' : ''}. Tap again to place it.`, 6000);
    return false;
  }
  this.placeAsk = null;
  this.showPlaceAsk(null);
  if (this.extendAt) {
    const before = this.snapshot();
    const P = this.shell.panelById.get(this.extendAt.pid);
    this.openForExtend(P);
    const ok = placeAt0.call(this, ptr);
    if (!ok) { this.restoreSnapshot(before); this.knownFold = null; return false; }
    // one Undo step for both
    this.history.splice(this.history.length - 1, 1);
    this.history[this.history.length - 1] = before;
    return true;
  }
  return placeAt0.call(this, ptr);
};

// Does a planned panel have an edge (other than the one it hinges on) that
// lies on an edge of the form's rest shape?
W.restEdgeClash = function (plan) {
  const sh = this.shell, tol = this.edgeLen * 1e-4;
  const tgt = plan.target.P.edges[plan.target.i];
  const n = plan.verts.length;
  const same = (p, q) => p.distanceTo(q) < tol;
  for (let i = 0; i < n; i++) {
    const a = plan.verts[i], b = plan.verts[(i + 1) % n];
    for (const e of sh.edges) {
      if (e === tgt) continue;
      if ((same(a, e.a) && same(b, e.b)) || (same(a, e.b) && same(b, e.a))) return e;
    }
  }
  return null;
};

W.showPlaceAsk = function (world, blocker, plan) {
  if (this.placeAskMesh) { this.shellGroup.remove(this.placeAskMesh); this.placeAskMesh.traverse((o) => o.geometry && o.geometry.dispose()); this.placeAskMesh = null; }
  this.blockPanels = blocker ? new Set([blocker]) : null;
  this.refreshStyles?.();
  if (!world) return;
  const g = new THREE.Group(); g.userData.ui = true;
  const pos = [];
  for (let i = 1; i < world.length - 1; i++) for (const v of [world[0], world[i], world[i + 1]]) pos.push(v.x, v.y + this.edgeLen * 0.004, v.z);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: blocker ? '#ff5a4a' : '#36d98a', transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
  m.renderOrder = 10; m.raycast = () => {}; g.add(m);
  const P = plan.target.P, w = this.shell.worldPoly(P), i = plan.target.i;
  const edge = new THREE.Line(new THREE.BufferGeometry().setFromPoints([w[i], w[(i + 1) % w.length]].map((v) => v.clone().add(new THREE.Vector3(0, this.edgeLen * 0.01, 0)))), new THREE.LineBasicMaterial({ color: '#f28c28', depthTest: false }));
  edge.renderOrder = 12; edge.raycast = () => {}; g.add(edge);
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.placeAskMesh = g;
};
const hide0 = W.hidePlacePreview;
W.hidePlacePreview = function () { if (!this.placing) { this.placeAsk = null; this.showPlaceAsk && this.placeAskMesh && this.showPlaceAsk(null); } return hide0.call(this); };

// ------------------------------------------------------------------ Refold

// Closed-frame corners for every panel of the object: the remembered ones as
// they were, each new one turned about its hinge to where its edges meet the form.
W.extendClosure = function (comp) {
  const kf = this.knownFold, sh = this.shell;
  const tol = this.edgeLen * 1e-4;
  const placed = new Map();        // id -> closed corners
  const F = new Map();             // id -> rigid map flat rest -> closed
  for (const p of comp) if (kf.known.has(p.id)) { const c = kf.known.get(p.id); placed.set(p.id, c); F.set(p.id, rigidFrom(p.verts.slice(0, 3), c.slice(0, 3))); }
  if (!placed.size) return null;
  const centre = new THREE.Vector3(); let cnt = 0;
  for (const c of placed.values()) for (const v of c) { centre.add(v); cnt++; }
  centre.divideScalar(cnt);
  const report = { joined: 0, ambiguous: [], open: [] };
  let progress = true;
  while (progress) {
    progress = false;
    for (const N of comp) {
      if (placed.has(N.id)) continue;
      const link = N.edges.map((e, i) => ({ e, i })).find(({ e }) => e.uses.length === 2 && e.type === 'hinge' && placed.has(sh.other(e, N).id));
      if (!link) continue;
      const Q = sh.other(link.e, N);
      const T = F.get(Q.id);
      const flat = N.verts.map((v) => v.clone().applyMatrix4(T));            // coplanar with Q in the closed frame
      const n = flat.length, a = flat[link.i], b = flat[(link.i + 1) % n];
      const axis = b.clone().sub(a).normalize();
      const rot = (t) => new THREE.Matrix4().makeTranslation(a.x, a.y, a.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, t)).multiply(new THREE.Matrix4().makeTranslation(-a.x, -a.y, -a.z));
      // candidate turns: a corner of N landing on a corner of the form
      const corners = []; for (const c of placed.values()) for (const v of c) corners.push(v);
      const cands = [];
      const radial = (v) => { const d = v.clone().sub(a); const ax = d.dot(axis); return { ax, r: d.addScaledVector(axis, -ax) }; };
      for (let k = 0; k < n; k++) {
        if (k === link.i || k === (link.i + 1) % n) continue;
        const pk = radial(flat[k]);
        if (pk.r.length() < tol) continue;
        for (const q of corners) {
          const qk = radial(q);
          if (Math.abs(pk.ax - qk.ax) > tol || Math.abs(pk.r.length() - qk.r.length()) > tol) continue;
          const t = Math.atan2(axis.dot(pk.r.clone().cross(qk.r)), pk.r.dot(qk.r));
          if (Math.abs(t) < 1e-6) continue;
          if (!cands.some((x) => Math.abs(x - t) < 1e-5)) cands.push(t);
        }
      }
      // score: edges of N (other than the hinge) lying on edges of the form
      const edgesOf = []; for (const c of placed.values()) for (let i = 0; i < c.length; i++) edgesOf.push([c[i], c[(i + 1) % c.length]]);
      const score = (t) => {
        const R = rot(t), w = flat.map((v) => v.clone().applyMatrix4(R));
        let s = 0;
        for (let k = 0; k < n; k++) {
          if (k === link.i) continue;
          const u = w[k], v = w[(k + 1) % n];
          if (edgesOf.some(([x, y]) => (x.distanceTo(u) < tol && y.distanceTo(v) < tol) || (x.distanceTo(v) < tol && y.distanceTo(u) < tol))) s++;
        }
        return s;
      };
      // never onto a face of the form or into it: the panel's middle must not
      // lie on another face, nor inside the remembered (convex) form
      const kfaces = [...kf.known.values()].map((c) => { const m = c.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(c.length); const nn = new THREE.Vector3().subVectors(c[1], c[0]).cross(new THREE.Vector3().subVectors(c[2], c[0])).normalize(); if (nn.dot(m.clone().sub(centre)) < 0) nn.negate(); return { c, m, nn }; });
      const valid = (t) => {
        const R = rot(t); const mid = flat.reduce((s2, v) => s2.add(v.clone().applyMatrix4(R)), new THREE.Vector3()).divideScalar(n);
        if (kfaces.every((f) => mid.clone().sub(f.m).dot(f.nn) < -tol)) return false;                         // inside
        for (const f of kfaces) if (Math.abs(mid.clone().sub(f.m).dot(f.nn)) < tol && mid.distanceTo(f.m) < this.edgeLen * 0.5) return false;   // lying on a face
        return true;
      };
      const scored = cands.filter(valid).map((t) => ({ t, s: score(t) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s);
      let t;
      const best = scored[0];
      const ties = best ? scored.filter((x) => x.s === best.s && Math.abs(x.t - best.t) > 1e-4) : [];
      const outward = () => {
        // never into the form: of a quarter turn either way (or flat), the one whose middle is farthest out
        let bt = 0, bd = -1;
        for (const c of [Math.PI / 2, -Math.PI / 2, 0]) { const R = rot(c); const m = flat.reduce((s, v) => s.add(v.clone().applyMatrix4(R)), new THREE.Vector3()).divideScalar(n); const d = m.distanceTo(centre); if (d > bd + 1e-9) { bd = d; bt = c; } }
        return bt;
      };
      if (best && !ties.length) { t = best.t; report.joined += best.s; } else if (best) { t = outward(); report.ambiguous.push(N); } else { t = outward(); report.open.push(N); }
      const closed = flat.map((v) => v.clone().applyMatrix4(rot(t)));
      placed.set(N.id, closed);
      F.set(N.id, rigidFrom(N.verts.slice(0, 3), closed.slice(0, 3)));
      progress = true;
    }
  }
  if (placed.size !== comp.length) return null;
  return { placed, report };
};

const refold0 = W.topRefold;
W.topRefold = function () {
  const kf = this.knownFold;
  if (kf && this.state.mode === 'shape') {
    const comp = this.shell.pieces().find((c) => c.some((p) => kf.ids.has(p.id)));
    const res = comp ? this.extendClosure(comp) : null;
    // New panels that the remembered form alone cannot place (they meet only
    // each other, or could close more than one way): when joining edges as
    // they meet closes the whole object, that is the fold (Refold as usual).
    if (res && (res.report.ambiguous.length || res.report.open.length) && this.restFlat(comp) && this.shell.hingeComponent(comp[0]).size === comp.length) {
      const z = this.zipFold(comp, this.shell.forest(), { rest: false });
      // It closes the whole object; or it joins every edge but those of the
      // new panels the remembered form cannot place either: then the net
      // keeps its flat shape (not a guess at where those panels go), so a
      // panel added later can still close it.
      const unplaced = new Set([...res.report.ambiguous, ...res.report.open].map((p) => p.id));
      if (!z.reason && z.pairs.length && z.open.every((h) => unplaced.has(h.p.id))) { this.knownFold = null; return refold0.apply(this, arguments); }
    }
    if (res && this.closedRestCrowded(res.placed)) return this.refoldPosed(comp, res);
    if (res) {
      // rest := the closed form; poses keep the net where it lies
      const Ms = new Map();
      for (const p of comp) {
        const c = res.placed.get(p.id);
        const T = rigidFrom(c.slice(0, 3), p.verts.slice(0, 3));      // closed -> flat rest
        Ms.set(p.id, p.M.clone().multiply(T));
      }
      this.rebuildKeep((st) => {
        for (const p of comp) { const pc = this.comp.piece(p.solidId); if (pc) pc.verts = res.placed.get(p.id).map((v) => v.clone()); const m = Ms.get(p.id); st.M.set(p.id, isIdentity(m) ? new THREE.Matrix4() : m); }
      });
      this.knownFold = null;
      const r = res.report;
      this.lastExtend = r;
      const out = refold0.apply(this, arguments);
      const bad = [...r.ambiguous, ...r.open].map((p) => this.shell.panelById.get(p.id)).filter(Boolean);
      const say = () => {
        this.flashPanels = new Set(bad); this.refreshStyles();
        clearTimeout(this.flashPanelsTimer); this.flashPanelsTimer = setTimeout(() => { this.flashPanels = null; this.refreshStyles(); }, 6000);
        this.app.toast(`Refolded. ${r.ambiguous.length ? `Ambiguous: ${r.ambiguous.map((p) => `P${p.no}`).join(', ')} could close more than one way` : ''}${r.ambiguous.length && r.open.length ? '; ' : ''}${r.open.length ? `open: the edges of ${r.open.map((p) => `P${p.no}`).join(', ')} meet no seam yet` : ''} (outlined; turned outward, never into the form).`, 7000);
      };
      // said once the fold has finished (its own message comes then too)
      if (bad.length) { if (this.anim) { const prev = this.anim.onDone; this.anim.onDone = () => { if (typeof prev === 'function') prev(); say(); }; } else say(); }
      return out;
    }
  }
  return refold0.apply(this, arguments);
};

// ------------------------------------- Refold with a flap on a closing seam
// A new panel hinged to an edge that closes against another face in the
// folded form puts three faces on one edge. The closed form cannot be the
// object's rest shape then (an edge joins two faces), so the net keeps its
// flat rest shape and folds by pose: the closing edges are glued as seams and
// the new panel stays hinged to its edge as an open flap. If the flap would
// collide at every turn about its hinge, nothing moves and the face in the
// way is named.
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

W.closedRestCrowded = function (placed) {
  const tol = this.edgeLen * 1e-4, pts = [], key = (v) => { let k = pts.findIndex((q) => q.distanceTo(v) < tol); if (k < 0) { pts.push(v); k = pts.length - 1; } return k; };
  const count = new Map();
  for (const c of placed.values()) for (let i = 0; i < c.length; i++) {
    const a = key(c[i]), b = key(c[(i + 1) % c.length]);
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    count.set(k, (count.get(k) || 0) + 1);
  }
  return [...count.values()].some((n) => n > 2);
};

W.refoldPosed = function (comp, res) {
  this.tools.finishAll(); this.stopAnim(); this.placing = null; this.hidePlacePreview(); this.clearDetach(false);
  const sh = this.shell, kf = this.knownFold, tol = this.edgeLen * 1e-4;
  const placed = new Map(res.placed);
  // the remembered bottom face stays where it lies now
  const known = comp.filter((p) => kf.known.has(p.id));
  const cy = (p) => placed.get(p.id).reduce((s, v) => s + v.y, 0) / placed.get(p.id).length;
  const root = known.reduce((b, p) => (cy(p) < cy(b) ? p : b), known[0]);
  const G = rigidFrom(placed.get(root.id).slice(0, 3), sh.worldPoly(root).slice(0, 3));
  const targets = () => {
    const T = new Map();
    for (const p of comp) T.set(p, G.clone().multiply(rigidFrom(p.verts.slice(0, 3), placed.get(p.id).slice(0, 3))));
    return T;
  };
  const saved = sh.panels.map((p) => p.M.clone());
  const restore = () => sh.panels.forEach((p, i) => p.M.copy(saved[i]));
  const ids = new Set(comp.map((p) => p.id));
  const lift = () => { let low = Infinity; for (const p of comp) for (const v of sh.worldPoly(p)) low = Math.min(low, v.y); return low < -tol ? -low : 0; };
  // overlaps involving this object, with the lift applied
  const tryPose = () => {
    const T = targets();
    for (const [p, m] of T) p.M.copy(m);
    const dy = lift();
    if (dy) { const L = new THREE.Matrix4().makeTranslation(0, dy, 0); for (const [p, m] of T) { m.premultiply(L); p.M.copy(m); } }
    const bad = sh.overlaps().pairs.filter(([a, b]) => ids.has(a.id) || ids.has(b.id));
    return { T, bad };
  };
  let pose = tryPose();
  // a flap that collides: other turns about its hinge (outward first)
  const loose = [...res.report.open, ...res.report.ambiguous].map((p) => comp.find((q) => q.id === p.id)).filter(Boolean);
  for (const N of loose) {
    if (!pose.bad.some(([a, b]) => a === N || b === N)) continue;
    const link = N.edges.map((e, i) => ({ e, i })).find(({ e }) => e.uses.length === 2 && e.type === 'hinge' && placed.has(sh.other(e, N).id));
    if (!link) continue;
    const c0 = placed.get(N.id), a = c0[link.i], b = c0[(link.i + 1) % c0.length], axis = b.clone().sub(a).normalize();
    const turn = (t) => { const R = new THREE.Matrix4().makeTranslation(a.x, a.y, a.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, t)).multiply(new THREE.Matrix4().makeTranslation(-a.x, -a.y, -a.z)); return c0.map((v) => v.clone().applyMatrix4(R)); };
    let ok = false;
    for (const d of [90, -90, 180, 45, -45, 135, -135, 30, -30, 60, -60]) {
      placed.set(N.id, turn(d * Math.PI / 180));
      pose = tryPose();
      if (!pose.bad.some(([x, y]) => x === N || y === N)) { ok = true; break; }
    }
    if (!ok) placed.set(N.id, c0);
  }
  if (!pose.bad.length) pose = tryPose();
  restore();
  if (pose.bad.length) {
    const [x, y] = pose.bad[0];
    this.blockPanels = new Set([x, y]); this.refreshStyles();
    setTimeout(() => { this.blockPanels = null; this.refreshStyles(); }, 6000);
    // what was found: these two overlap in the fold Refold worked out from
    // the remembered form (not on the way there), with every turn it tried
    this.app.toast(`Not refolded: in the fold worked out from the remembered form, P${x.no} and P${y.no} would overlap (red)${loose.length ? `, and no turn tried for ${loose.map((p) => `P${p.no}`).join(', ')} about ${loose.length === 1 ? 'its hinge' : 'their hinges'} clears it` : ''}. Another fold may still close it: fold it by hand or add the face elsewhere. The net stays as it is, connected.`, 8000);
    this.app.notify?.();
    return;
  }
  // edges that meet in the folded form: glued as seams once it has folded
  const tmp = pose.T;
  for (const [p, m] of tmp) p.M.copy(m);
  const free = [];
  for (const p of comp) { const w = sh.worldPoly(p); p.edges.forEach((e, i) => { if (e.uses.length === 1 || (e.uses.length === 2 && e.type === 'hinge')) free.push({ p, i, a: w[i], b: w[(i + 1) % w.length], hinged: e.uses.length === 2 }); }); }
  const pairs = [];
  for (let x = 0; x < free.length; x++) for (let y = x + 1; y < free.length; y++) {
    const m = free[x], f = free[y];
    if (m.hinged && f.hinged) continue;
    if (m.p === f.p || (m.hinged && f.hinged)) continue;
    if (m.p.edges[m.i] === f.p.edges[f.i]) continue;
    if (m.a.distanceTo(f.b) < tol && m.b.distanceTo(f.a) < tol) pairs.push([{ p: m.p, i: m.i }, { p: f.p, i: f.i }]);
  }
  restore();
  const before = this.snapshot();
  const F = sh.forest();
  const from = sh.forestAngles(F);
  for (const [p, m] of pose.T) p.M.copy(m);
  const ta = sh.forestAngles(F);
  restore();
  const to = new Map(from);
  for (const p of comp) if (F.parent.has(p)) to.set(p, from.get(p) + wrap(ta.get(p) - from.get(p)));
  const roots = new Map();
  for (const r of F.roots) if (ids.has(r.id)) roots.set(r, { from: r.M.clone(), to: pose.T.get(r).clone() });
  this.pushHistory(before);
  const r = res.report;
  this.lastExtend = r;
  const flaps = loose;
  const msg = `Refolded · ${pairs.length} seam${pairs.length === 1 ? '' : 's'} glued${flaps.length ? ` · ${flaps.map((p) => `P${p.no}`).join(', ')} stay${flaps.length === 1 ? 's' : ''} hinged as an open flap (no closing seam for ${flaps.length === 1 ? 'it' : 'them'} yet; outlined)` : ''}.`;
  this.anim = { kind: 'forest', F, from, to, roots, t: 0, dur: 1.2, label: 'extend-fold', final: pose.T, pairs, flaps, msg };
  this.app.notify?.();
};

const finishAnimX = W.finishAnim;
W.finishAnim = function (a) {
  if (!a || a.label !== 'extend-fold') return finishAnimX.call(this, a);
  for (const [p, m] of a.final) p.M.copy(m);
  this.updateMatrices();
  this.afterMotion(false);
  this.recordSeams(a.pairs);
  const bad = a.flaps.map((p) => this.shell.panelById.get(p.id)).filter(Boolean);
  this.flashPanels = bad.length ? new Set(bad) : null;
  this.refreshStyles();
  if (bad.length) { clearTimeout(this.flashPanelsTimer); this.flashPanelsTimer = setTimeout(() => { this.flashPanels = null; this.refreshStyles(); }, 6000); }
  this.app.toast(a.msg, 7000);
  this.app.notify?.();
  if (typeof a.onDone === 'function') { const f = a.onDone; a.onDone = null; f(); }
};
