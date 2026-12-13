import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { meshFrom, meshPolys, cutAt, cutMinDepth, validate, planCut } from './recesscore.js';

// Recess on a joined assembly: a straight ridge that runs on across a join.
//
// Two cubes joined end to end make a long box. Its long top edge is two
// edges of the outside shell, one per cube, in one straight line; where they
// meet is a corner of the join. A press on either edge grabs the whole
// straight run (outlined end to end), and pushing it in chamfers it in one
// drag: one plane, with equal setbacks on the two long faces.
//
// The plane cuts each solid on its own, its joining face included, so:
//  - each solid stays closed, with a chamfer face of its own (they meet flush
//    at the join and read as one face);
//  - the two joining faces are cut by the same plane, so they stay exactly on
//    one another: the solids stay joined, and Cut & Join splits them with
//    matching faces;
//  - every solid is checked on its own (no face through another, none
//    shorter than 5 mm), as is the outside shell; the drag stops at the last
//    valid depth and Info says why.
// Release is one Undo step; the net is made again from the outside faces.
//
// A run reaches across a join only where the edge carries straight on with
// the same two faces (coplanar) on the other side; a run that ends on a join
// stays as before: a feature on a join does not move (assembly.js). On one
// solid built from shapes, a straight edge across seams is one run too.
//
// A corner is cut along the exterior edges that meet there (the edges where
// the surface bends, each followed on straight across seams and joins to
// its far end, dashed): on a joined form the cut goes on across a join,
// cutting each solid it reaches with the same plane, joining faces alike.
// A press on a point where a straight edge just runs on grabs that edge.

const W = SolidsWorkspace.prototype;
const mm = (x) => Math.round(Math.abs(x) * 1000);
const listText = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// ------------------------------------------------------------ the run

// The straight run through edge a-b of `mesh` (the outside shell): corner
// numbers in order, or null when it does not reach across a join.
// onRim(k): whether corner k lies on a join.
export function straightRun(mesh, a, b, onRim = () => true) {
  const { pts } = mesh;
  const dir = new Map();
  mesh.faces.forEach((f, fi) => { const L = f.loop; for (let j = 0; j < L.length; j++) dir.set(`${L[j]}>${L[(j + 1) % L.length]}`, fi); });
  const nrm = mesh.faces.map((f) => {
    const P = f.loop.map((k) => pts[k]);
    const n = new THREE.Vector3();
    for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; n.x += (p.y - q.y) * (p.z + q.z); n.y += (p.z - q.z) * (p.x + q.x); n.z += (p.x - q.x) * (p.y + q.y); }
    return n.normalize();
  });
  const A = dir.get(`${a}>${b}`), B = dir.get(`${b}>${a}`);
  if (A == null || B == null) return null;
  const u = pts[b].clone().sub(pts[a]).normalize();
  const same = (F, G) => nrm[F].dot(nrm[G]) > 1 - 1e-9 && Math.abs(nrm[F].dot(pts[mesh.faces[G].loop[0]].clone().sub(pts[mesh.faces[F].loop[0]]))) < 1e-7;
  const nbrs = (k) => { const out = []; for (const key of dir.keys()) { const [x, y] = key.split('>').map(Number); if (x === k) out.push(y); } return out; };
  // walk on from `cur` in direction s (+1: a->b; -1: b->a) while it is on a join
  const walk = (cur, s) => {
    const list = [];
    const seen = new Set([a, b]);
    while (onRim(cur)) {
      let next = null;
      for (const w of nbrs(cur)) {
        if (seen.has(w)) continue;
        const d = pts[w].clone().sub(pts[cur]);
        if (d.length() < 1e-9 || d.normalize().dot(u) * s < 1 - 1e-9) continue;
        // the same two faces carry on: the face that has the edge in a->b
        // order lies in A's plane, the other in B's
        const fwd = s > 0 ? dir.get(`${cur}>${w}`) : dir.get(`${w}>${cur}`);
        const back = s > 0 ? dir.get(`${w}>${cur}`) : dir.get(`${cur}>${w}`);
        if (fwd == null || back == null || !same(A, fwd) || !same(B, back)) continue;
        next = w; break;
      }
      if (next == null) return { list, blocked: cur };
      list.push(next); seen.add(next); cur = next;
    }
    return { list, blocked: null };
  };
  const fw = walk(b, 1), bw = walk(a, -1);
  const ids = [...bw.list.reverse(), a, b, ...fw.list];
  if (ids.length < 3) return null;
  return { ids, A, B, mA: nrm[A], mB: nrm[B] };
}

// The solids of a joined assembly, each a closed mesh: its outside faces and
// its joining faces. pcs: the outside pieces; hidden: the joining pieces.
export function solidsOf(pcs, hidden) {
  const all = meshFrom([...pcs, ...hidden].map((pc) => ({ key: pc.id, verts: pc.verts })));
  const hid = new Set(hidden.map((pc) => pc.id));
  const dir = new Map();
  const uses = new Map();
  all.faces.forEach((f, fi) => {
    const L = f.loop;
    for (let j = 0; j < L.length; j++) {
      const x = L[j], y = L[(j + 1) % L.length];
      dir.set(`${x}>${y}`, [...(dir.get(`${x}>${y}`) || []), fi]);
      const k = x < y ? `${x}|${y}` : `${y}|${x}`;
      uses.set(k, [...(uses.get(k) || []), fi]);
    }
  });
  // outside faces joined across edges no join runs along (two faces there)
  const par = all.faces.map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const list of uses.values()) if (list.length === 2 && list.every((fi) => !hid.has(all.faces[fi].key))) { const x = find(list[0]), y = find(list[1]); if (x !== y) par[x] = y; }
  // a joining face belongs to the solid whose outside face runs the other way
  // along its edges. Where three solids meet along an edge (an L of cubes),
  // the outside face running back along that one edge can be another
  // solid's, lying flat with the joining face: so its edges vote, and a
  // face that bends away from it (a true neighbour) counts double.
  const nrmOf = (fi) => {
    const P = all.faces[fi].loop.map((k) => all.pts[k]);
    const n = new THREE.Vector3();
    for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; n.x += (p.y - q.y) * (p.z + q.z); n.y += (p.z - q.z) * (p.x + q.x); n.z += (p.x - q.x) * (p.y + q.y); }
    return n.normalize();
  };
  const joining = [];
  all.faces.forEach((f, fi) => {
    if (!hid.has(f.key)) return;
    const L = f.loop, n = nrmOf(fi);
    const votes = new Map();
    for (let j = 0; j < L.length; j++) {
      const back = (dir.get(`${L[(j + 1) % L.length]}>${L[j]}`) || []).filter((g) => !hid.has(all.faces[g].key));
      if (back.length !== 1) continue;
      const w = Math.abs(nrmOf(back[0]).dot(n)) > 1 - 1e-9 ? 1 : 2;
      votes.set(back[0], (votes.get(back[0]) || 0) + w);
    }
    let best = null, bw = 0;
    for (const [g, w] of votes) { const r = find(g); const tot = [...votes].filter(([h]) => find(h) === r).reduce((a, [, x]) => a + x, 0); if (tot > bw) { bw = tot; best = g; } }
    if (best != null) joining.push([fi, best]);
  });
  for (const [fi, g] of joining) par[find(fi)] = find(g);
  const groups = new Map();
  all.faces.forEach((f, fi) => { const r = find(fi); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(fi); });
  return [...groups.values()].map((list) => {
    const polys = list.map((fi) => ({ key: all.faces[fi].key, verts: all.faces[fi].loop.map((k) => all.pts[k]) }));
    return { mesh: meshFrom(polys), hidden: new Set(polys.filter((p) => hid.has(p.key)).map((p) => p.key)), keys: new Set(polys.map((p) => p.key)) };
  });
}

// The exterior edges at corner v of `mesh`: each edge where the surface
// bends, followed on straight (across seams and joins) to its far end.
// -> [[far end, corner]]
export function exteriorEdges(mesh, v) {
  const { pts } = mesh;
  const dir = new Map();
  mesh.faces.forEach((f, fi) => { const L = f.loop; for (let j = 0; j < L.length; j++) dir.set(`${L[j]}>${L[(j + 1) % L.length]}`, fi); });
  const nrm = mesh.faces.map((f) => {
    const P = f.loop.map((k) => pts[k]);
    const n = new THREE.Vector3();
    for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; n.x += (p.y - q.y) * (p.z + q.z); n.y += (p.z - q.z) * (p.x + q.x); n.z += (p.x - q.x) * (p.y + q.y); }
    return n.normalize();
  });
  const nbrs = (k) => { const out = []; for (const key of dir.keys()) { const [x, y] = key.split('>').map(Number); if (x === k) out.push(y); } return out; };
  const crease = (x, y) => { const A = dir.get(`${x}>${y}`), B = dir.get(`${y}>${x}`); return A == null || B == null || nrm[A].dot(nrm[B]) < 1 - 1e-9; };
  const out = [];
  for (const w0 of nbrs(v)) {
    if (!crease(v, w0)) continue;
    const u = pts[w0].clone().sub(pts[v]).normalize();
    let prev = v, cur = w0;
    for (let guard = 0; guard < 64; guard++) {
      const next = nbrs(cur).find((w) => w !== prev && crease(cur, w) && pts[w].clone().sub(pts[cur]).normalize().dot(u) > 1 - 1e-9);
      if (next == null) break;
      // (only on across a straight point: no other bending edge leaves it)
      if (nbrs(cur).filter((w) => crease(cur, w)).length !== 2) break;
      prev = cur; cur = next;
    }
    out.push([pts[cur].clone(), pts[v].clone()]);
  }
  return out;
}

// ------------------------------------------------------------ the job

const start0 = W.recessStart;
W.recessStart = function (P, pick, tgt, ptr, hit) {
  // a press on a point where a straight edge just runs on: that edge
  if (pick.kind === 'vertex' && tgt && !tgt.error) {
    try { pick = this.recessOnEdge(P, pick, tgt) || pick; } catch (err) { console.error(err); }
  }
  const job = start0.call(this, P, pick, tgt, ptr, hit);
  if (!tgt || tgt.error || job.error || !job.feat || !job.plan) return job;
  try {
    if (pick.kind === 'edge') this.recessRunSetup(job, tgt);
    else if (pick.kind === 'vertex') this.recessCornerSetup(job, tgt);
  } catch (err) { console.error(err); }
  return job;
};

// The edge to grab instead of corner pick.i of P, when that corner is only a
// point where a straight edge runs on (two bending edges in one line).
W.recessOnEdge = function (P, pick, tgt) {
  const mesh = meshFrom(tgt.pcs.map((pc) => ({ key: pc.id, verts: pc.verts })));
  const w = this.shell.worldPoly(P);
  const at = (p) => mesh.pts.findIndex((q) => q.distanceTo(p) < 1e-6);
  const v = at(w[pick.i]);
  if (v < 0) return null;
  const r = planCut(mesh, { kind: 'vertex', v });
  if (!r.error || r.error.code !== 'onedge') return null;
  const n = w.length;
  const ends = new Set([r.error.a, r.error.b]);
  if (ends.has(at(w[(pick.i + 1) % n]))) return { kind: 'edge', i: pick.i, on: true };
  if (ends.has(at(w[(pick.i + n - 1) % n]))) return { kind: 'edge', i: (pick.i + n - 1) % n, on: true };
  return null;
};

W.recessRunSetup = function (job, tgt) {
  const mesh = job.mesh;
  const rim = tgt.joined ? tgt.joins.flatMap((j) => j.pts) : [];
  const onRim = (k) => rim.some((r) => r.distanceTo(mesh.pts[k]) < 1e-6);
  const run = straightRun(mesh, job.feat.a, job.feat.b);
  if (!run) return;
  const { pts } = mesh;
  const first = pts[run.ids[0]], last = pts[run.ids[run.ids.length - 1]];
  if (onRim(run.ids[0]) || onRim(run.ids[run.ids.length - 1])) {
    job.runBlocked = true;   // (it ends on a join without carrying on: the join check says why)
    return;
  }
  const seams = run.ids.slice(1, -1).filter(onRim).length;
  const m = run.mA.clone().add(run.mB).normalize();
  const removed = new Set(run.ids);
  const plan = { kind: 'edge', m, f: first.clone(), removed, a: run.ids[0], b: run.ids[run.ids.length - 1], keys: [mesh.faces[run.A].key, mesh.faces[run.B].key] };
  // each solid the run touches is cut on its own, joining faces included
  const solids = solidsOf(tgt.pcs, tgt.hidden || []);
  const line = run.ids.map((k) => pts[k]);
  const touched = solids.filter((s) => s.mesh.pts.some((p) => line.some((q) => q.distanceTo(p) < 1e-6)));
  // (in order along the run)
  const along = (s) => Math.min(...s.mesh.pts.filter((p) => line.some((q) => q.distanceTo(p) < 1e-6)).map((p) => p.clone().sub(first).dot(m.clone().cross(run.mA).normalize())));
  touched.sort((x, y) => along(x) - along(y));
  touched.forEach((s, i) => {
    s.capKey = i === 0 ? 'cap' : `cap:${i}`;
    s.plan = { kind: 'edge', m, f: first.clone(), removed: new Set(s.mesh.pts.map((p, k) => (line.some((q) => q.distanceTo(p) < 1e-6) ? k : -1)).filter((k) => k >= 0)) };
  });
  job.run = { ids: run.ids, edges: run.ids.length - 1, seams, joined: seams > 0, len: first.distanceTo(last), solids: touched };
  job.plan = plan;
  job.cache = {};
  job.joinCheck = null;   // (this cut moves the joins on purpose, alike on both sides)
  job.hidden0 = new Map((tgt.hidden || []).map((pc) => [pc.id, pc.verts.map((v) => v.clone())]));
  job.hiddenIds = new Set((tgt.hidden || []).map((pc) => pc.id));
  if (tgt.joined) job.joinPieces = tgt.hidden;
  job.ends = [first.clone(), last.clone()];
  // guides: the edges leaving the run's corners (not along it)
  const nb = new Set();
  for (const f of mesh.faces) {
    const L = f.loop;
    L.forEach((k, j) => {
      if (!removed.has(k)) return;
      for (const w of [L[(j + 1) % L.length], L[(j + L.length - 1) % L.length]]) if (!removed.has(w)) nb.add(`${k}>${w}`);
    });
  }
  job.guides = [...nb].map((s) => { const [k, w] = s.split('>').map(Number); return [pts[w].clone(), pts[k].clone(), null]; });
  const names = (keys) => keys.map((k) => this.recessFace(job, k));
  const along2 = [...new Set(mesh.faces.filter((f) => f.loop.some((k, j) => removed.has(k) && removed.has(f.loop[(j + 1) % f.loop.length]))).map((f) => f.key))];
  job.edgeName = `the straight ridge along ${listText(names(along2))} (${job.run.edges} edges in one line${seams ? ` across ${seams === 1 ? 'the join' : `${seams} joins`}` : ''}, ${mm(job.run.len)} mm)`;
};

// A corner: cut along the exterior edges that meet there. On a joined form
// (or where an edge runs on straight past a seam) the cut is made on every
// solid it reaches, and goes on past seams and joins.
W.recessCornerSetup = function (job, tgt) {
  const mesh = job.mesh;
  const v = job.feat.v;
  const ext = exteriorEdges(mesh, v);
  job.guides = ext.map(([far, p]) => [far, p, null]);
  // (an exterior edge that runs on past a seam is longer than the edge at the corner)
  const nb = [];
  for (const f of mesh.faces) { const L = f.loop; const j = L.indexOf(v); if (j >= 0) nb.push(mesh.pts[L[(j + 1) % L.length]], mesh.pts[L[(j + L.length - 1) % L.length]]); }
  const longer = ext.some(([far]) => !nb.some((q) => q.distanceTo(far) < 1e-6));
  if (!tgt.joined && !longer) return;
  const solids = solidsOf(tgt.pcs, tgt.hidden || []);
  const p0 = mesh.pts[v];
  const own = solids.findIndex((s) => s.mesh.pts.some((q) => q.distanceTo(p0) < 1e-6));
  const order = [solids[own], ...solids.filter((_, i) => i !== own)];
  order.forEach((s, i) => { s.capKey = i === 0 ? 'cap' : `cap:${i}`; s.plan = { kind: 'vertex', m: job.plan.m, f: job.plan.f }; });
  job.run = { ids: [v], corner: true, sweep: true, solids: order, joined: !!tgt.joined };
  job.cache = {};
  job.joinCheck = null;
  job.hidden0 = new Map((tgt.hidden || []).map((pc) => [pc.id, pc.verts.map((x) => x.clone())]));
  job.hiddenIds = new Set((tgt.hidden || []).map((pc) => pc.id));
  if (tgt.joined) job.joinPieces = tgt.hidden;
};

// ------------------------------------------------------------ the drag

// Cut every solid on the run (and the outside shell) `x` in: the result, or
// why not.
// (a sweep cuts off whatever lies past the plane)
const past = (mesh, plan, x) => {
  const c0 = plan.m.dot(plan.f) - x;
  const used = new Set(mesh.faces.flatMap((f) => f.loop));
  return new Set([...used].filter((k) => plan.m.dot(mesh.pts[k]) - c0 > 1e-7));
};
W.recessRunAt = function (job, x) {
  const sweep = job.run.sweep;
  const all = cutAt(job.mesh, sweep ? { ...job.plan, removed: past(job.mesh, job.plan, x) } : job.plan, x, 'cap');
  if (all.error) return { ok: false, why: all.error };
  const polys = [];
  const hidden = new Map();
  let cuts = 0;
  for (const s of job.run.solids) {
    const removed = sweep ? past(s.mesh, s.plan, x) : null;
    if (sweep && !removed.size) {
      for (const f of s.mesh.faces) if (s.hidden.has(f.key)) hidden.set(f.key, f.loop.map((k) => s.mesh.pts[k].clone()));
      continue;
    }
    cuts++;
    const r = cutAt(s.mesh, sweep ? { ...s.plan, removed } : s.plan, x, s.capKey);
    if (r.error) return { ok: false, why: r.error };
    const why = validate(r.mesh, { changed: r.changed, start: s.mesh });
    if (why) return { ok: false, why };
    for (const f of r.mesh.faces) {
      const verts = f.loop.map((k) => r.mesh.pts[k].clone());
      if (s.hidden.has(f.key)) hidden.set(f.key, verts);
      else if (f.key === s.capKey) polys.push({ key: f.key, verts });
    }
  }
  const why = validate(all.mesh, { changed: all.changed, start: job.mesh });
  if (why) return { ok: false, why };
  for (const f of all.mesh.faces) if (f.key !== 'cap') polys.push({ key: f.key, verts: f.loop.map((k) => all.mesh.pts[k].clone()) });
  return { ok: true, res: { mesh: all.mesh, depth: x, polys, hidden, cuts } };
};

W.recessRunDrag = function (job, depth) {
  const c = job.cache;
  if (!('dmin' in c)) c.dmin = job.run.sweep ? cutMinDepth(job.mesh, job.plan) : Math.max(cutMinDepth(job.mesh, job.plan), ...job.run.solids.map((s) => cutMinDepth(s.mesh, s.plan)));
  const dmin = c.dmin;
  if (!(depth >= dmin * 0.5)) return { res: null, reason: { code: 'shallow' } };
  const d = Math.max(depth, dmin);
  const full = this.recessRunAt(job, d);
  if (full.ok) return { res: full.res, reason: null };
  const first = this.recessRunAt(job, dmin);
  if (!first.ok) return { res: null, reason: first.why };
  let lo = dmin, hi = d, best = first.res, why = full.why;
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2;
    const a = this.recessRunAt(job, mid);
    if (a.ok) { lo = mid; best = a.res; } else { hi = mid; why = a.why; }
  }
  return { res: best, reason: why };
};

const to0 = W.recessTo;
W.recessTo = function (job, t) {
  if (!job || !job.run) return to0.call(this, job, t);
  const r = this.recessRunDrag(job, t);
  const out = r.res
    ? { mesh: r.res.mesh, kind: 'cut', t: r.res.depth, reason: r.reason, polys: r.res.polys, hidden: r.res.hidden, cuts: r.res.cuts }
    : { mesh: job.mesh, kind: 'none', t: 0, reason: t > 0 ? r.reason : null, wantIn: !(t > 0) };
  out.asked = t;
  job.res = out;
  job.hiddenNow = out.hidden || job.hidden0;
  this.recessApply(job, out.polys || meshPolys(job.mesh));
  this.shell.build(this.comp);
  this.restoreById(job.st);
  this.refreshAll();
  this.recessOverlay(job);
  this.setTag(this.recessText(job), null);
  return out;
};

// The joining faces follow the cut (they are not among the outside pieces).
const apply0 = W.recessApply;
W.recessApply = function (job, polys) {
  if (job && job.hiddenNow) {
    for (const pc of job.order) {
      const v = job.hiddenNow.get(pc.id);
      if (v) { pc.verts = v.map((x) => x.clone()); pc.n = pc.verts.length; }
    }
  }
  return apply0.call(this, job, polys);
};

W.recessRunText = function (job) {
  const r = job.res;
  if (!r || r.kind !== 'cut') return null;
  if (job.run.corner) return `Corner cut ${mm(r.t)} mm deep${r.cuts > 1 ? ', across the join' : ''}`;
  return `Chamfer ${mm(r.t)} mm deep along ${mm(job.run.len)} mm${job.run.joined ? ', across the join' : ''}`;
};
const text0 = W.recessText;
W.recessText = function (job) { return (job && job.run && this.recessRunText(job)) || text0.call(this, job); };

// ------------------------------------------------------------ commit

const commit0 = W.recessCommit;
W.recessCommit = function (job, before) {
  if (!job || !job.run) return commit0.call(this, job, before);
  const r = job.res;
  if (!(r && r.kind === 'cut')) return commit0.call(this, job, before);
  // the commit puts in the outside faces with a chamfer face per solid
  r.mesh = meshFrom(r.polys);
  job.hiddenNow = r.hidden;
  // each chamfer face belongs to its own solid (its object), and every solid
  // on the run is reshaped now (no longer its template)
  for (const sol of job.run.solids) {
    const own = job.order.find((pc) => sol.keys.has(pc.id) && pc.origin != null);
    const cap = job.spare.get(sol.capKey);
    if (cap && own) { cap.origin = own.origin; cap.kind = 'form'; }
    for (const pc of job.order) if (sol.keys.has(pc.id) && pc.origin != null) pc.kind = 'form';
  }
  const toast = this.app.toast;
  let said = null;
  this.app.toast = (t) => { said = t; };
  try { commit0.call(this, job, before); } finally { this.app.toast = toast; }
  const caps = job.run.solids.map((s) => job.spare.get(s.capKey)).map((pc) => (pc ? this.shell.panelById.get(`${pc.id}:0`)?.no : null)).filter(Boolean);
  const all = new Set([...job.ids, ...[...job.spare.values()].map((pc) => pc.id)]);
  const nFaces = this.shell.panels.filter((p) => all.has(p.solidId)).length;
  const stop = r.reason ? ` Stopped at the last valid depth: ${this.recessWhy(job, r.reason)}.` : '';
  const capText = listText(caps.map((n) => `P${n}`));
  const joins = ' The faces where the solids are joined were cut by the same plane, so they still match: the solids stay joined, and Cut & Join splits them with matching faces.';
  let msg;
  if (job.run.corner) {
    msg = `Corner cut ${mm(r.t)} mm in, with equal setbacks along the exterior edges that meet there. New face${caps.length === 1 ? '' : 's'} ${capText}${caps.length > 1 ? ', one on each solid the cut reached, meet flush at the join.' : '.'}${caps.length > 1 ? joins : ''}${stop} The net is made again from its ${nFaces} faces. Undo puts it back.`;
  } else if (job.run.joined) {
    msg = `Chamfered ${job.edgeName} in one cut, ${mm(r.t)} mm in, with equal setbacks on both faces. New faces ${capText}, one on each solid, meet flush at the join.${joins}${stop} The net is made again from its ${nFaces} faces. Undo puts it back.`;
  } else {
    msg = `Bevelled ${job.edgeName} in one cut, ${mm(r.t)} mm in, with equal setbacks on both faces: new face ${capText}.${stop} The net is made again from its ${nFaces} faces. Undo puts it back.`;
  }
  this.app.toast(said && /^Nothing cut|^Push the/.test(said) ? said : msg, 7000);
  this.recessLast = { run: true, depth: r.t, caps, faces: nFaces };
};

// ------------------------------------------------------------ hint, hover

const hint0 = W.recessHint;
W.recessHint = function (job) {
  if (!job || !job.run || job.error) return hint0.call(this, job);
  if (job.run.corner) {
    this.app.toast(`This corner: push it in to slice it off with equal setbacks along the exterior edges that meet here (${this.recessGuides ? 'dashed, ' : ''}each followed on to its far end${job.run.joined ? ', across the join' : ''}).${job.run.joined ? ' Past a join it cuts each solid it reaches with the same plane, so the faces where they are joined still match.' : ''}`, 6000);
    return;
  }
  if (!job.run.joined) {
    this.app.toast(`${job.edgeName[0].toUpperCase()}${job.edgeName.slice(1)}, outlined end to end: push it in to bevel the whole straight edge in one cut, with equal setbacks along the edges leaving it${this.recessGuides ? ' (dashed)' : ''}.`, 6000);
    return;
  }
  this.app.toast(`${job.edgeName[0].toUpperCase()}${job.edgeName.slice(1)}, outlined end to end: push it in to chamfer the whole run in one cut, with equal setbacks along the edges leaving it${this.recessGuides ? ' (dashed)' : ''}. The faces where the solids are joined are cut alike, so they stay joined.`, 6000);
};

// Hover (mouse) on an edge of a joined form: the whole straight run.
const overlay0 = W.recessOverlay;
W.recessOverlay = function (job, opts) {
  const r = overlay0.call(this, job, opts);
  if (this.recessGroup) this.recessGroup.userData.run = null;
  return r;
};
const hover0 = W.setHover;
W.setHover = function (hit, ptr) {
  const r = hover0.call(this, hit, ptr);
  if (this.state.tool !== 'recess' || this.placing || (this.recessJob && this.recessJob.res)) return r;
  const key = this.recessHoverKey || '';
  const m = /^(.+)\/edge\/(\d+)$/.exec(key);
  if (!m || !hit || !hit.panel || !this.recessGroup || !this.recessGroup.visible) return r;
  if (this.recessGroup.userData.run === key) return r;
  try {
    const sig = `${key}#${this.history.length}#${this.shell.panels.length}`;
    if (!this.recessRunCache || this.recessRunCache.sig !== sig) this.recessRunCache = { sig, line: this.recessRunLine(hit.panel, Number(m[2])) };
    const line = this.recessRunCache.line;
    if (line) { this.recessOverlay({ kind: 'edge', res: null, mesh: null, ends: line }, { guides: false }); this.recessGroup.userData.run = key; }
  } catch (err) { console.error(err); }
  return r;
};

// The ends of the straight run through edge i of panel P, or null.
W.recessRunLine = function (P, i) {
  const tgt = this.recessTarget(P);
  if (!tgt || tgt.error) return null;
  const mesh = meshFrom(tgt.pcs.map((pc) => ({ key: pc.id, verts: pc.verts })));
  const w = this.shell.worldPoly(P);
  const at = (v) => mesh.pts.findIndex((p) => p.distanceTo(v) < 1e-6);
  const a = at(w[i]), b = at(w[(i + 1) % w.length]);
  if (a < 0 || b < 0) return null;
  const rim = tgt.joined ? tgt.joins.flatMap((j) => j.pts) : [];
  const onRim = (k) => rim.some((r) => r.distanceTo(mesh.pts[k]) < 1e-6);
  const run = straightRun(mesh, a, b);
  if (!run || onRim(run.ids[0]) || onRim(run.ids[run.ids.length - 1])) return null;
  return [mesh.pts[run.ids[0]].clone(), mesh.pts[run.ids[run.ids.length - 1]].clone()];
};
