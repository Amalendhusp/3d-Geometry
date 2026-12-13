// Cut & Join: split in the direction of the drag.
//
// In a 3D form joined from several solids (A–B–C–D, each face to face with
// the next), a drag on one of them (B) takes along what the first part of
// the drag points at:
//   - toward a solid it is joined to (C): B and everything joined on C's
//     side (B–C–D) move together, and B's other joins (to A) split;
//   - toward A: A and B move together, and B–C splits;
//   - sideways, into open space: B is the starting piece.
// The direction is read on the screen, from where the press started, once
// the finger or pointer has moved a little, and it holds for the whole drag.
// The drag slides the solid across the work surface, so only a solid joined
// beside it (its join less than 45° from upright) can be pointed at: one it
// sits on, or one sitting on it, never can, however the camera shows them.
// A stacked solid dragged any way comes away alone (the one below stays;
// what is above it comes along), even on a phone, whose camera looks down so
// a drag toward the viewer runs down the screen, toward the solid beneath.
// Before outlining the group, also carry every solid it supports through
// an upward-facing join, using the work surface's up axis. From then on
// the moving group is outlined (orange)
// with the joins that will split, and the faces where it meets the rest
// show on both sides, before release. Joins inside the group stay joined;
// release on a matching face of another solid joins the whole group there
// (green). A group that would take every solid of the form moves the form
// as it is. A hand, controller or Lift drag starts with the held solid
// and also carries the solids it supports.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { TEMPLATES } from './polyhedra.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

const pairKey = (e) => e.uses.map((u) => `${u.panel.id}#${u.i}`).sort().join('|');
const centroid = (w) => w.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(w.length);
const CONE = Math.cos(45 * Math.PI / 180);   // within 45° of a joined solid: toward it
// A join whose face turns more than 45° up or down (|n.y| > this) is above or
// below: a drag across the surface never runs toward it.
const LEVEL = Math.sin(45 * Math.PI / 180);
const DECIDE_PX = 10;                          // the drag reads its direction after this many pixels

// The solids of a form and how they are joined (face to face).
W.splitGraph = function (comp) {
  const U = this.solidUnits(comp);
  const unitOfPiece = new Map();
  for (const u of U.units) for (const pc of u.pieces) unitOfPiece.set(pc, u);
  const links = new Map(U.units.map((u) => [u, []]));
  const sh = this.shell;
  for (const u of U.units) {
    for (const h of u.hidden) {
      const v = h.partner ? unitOfPiece.get(h.partner) : null;
      if (!v || v === u) continue;
      links.get(u).push({ to: v, h, at: centroid(h.w), upward: h.n.y > 1e-6 });
    }
    u.centre = centroid(u.panels.flatMap((p) => sh.worldPoly(p)));
  }
  return { U, links };
};

// Select the drag side, then carry the stack above every moving solid.
W.splitGroup = function (G, u, v) {
  const group = new Set([u]);
  if (v) {
    const side = new Set([v]);
    for (const x of side) {
      for (const link of G.links.get(x)) if (link.to !== u) side.add(link.to);
    }
    for (const x of side) group.add(x);
  }
  for (const x of group) {
    for (const link of G.links.get(x)) if (link.upward) group.add(link.to);
  }
  return group;
};

// A detach for a group of solids: as detachFor gives for one, with the
// joins inside the group kept.
W.splitDetach = function (G, group, comp) {
  const units = [...group];
  const partIds = new Set(units.flatMap((u) => u.panels.map((p) => p.id)));
  const pcs = [...new Set(units.flatMap((u) => u.pieces))];
  const own = new Set(pcs);
  const ringKeys = new Set();
  for (const u of units) for (const p of u.panels) for (const e of p.edges) if (e.uses.length === 2 && e.uses.some((x) => !partIds.has(x.panel.id))) ringKeys.add(pairKey(e));
  const hidden = [], partners = [];
  for (const u of units) for (const h of u.hidden) if (h.partner && !own.has(h.partner)) { hidden.push(h.pc); partners.push(h.partner); }
  let name;
  if (units.length === 1) name = units[0].name;
  else {
    const count = new Map();
    for (const u of units) count.set(u.name, (count.get(u.name) || 0) + 1);
    const plural = (nm) => { const t = Object.values(TEMPLATES).find((x) => x.name && x.name.toLowerCase() === nm); return t && t.plural ? t.plural.toLowerCase() : `${nm}s`; };
    name = `group of ${[...count].map(([nm, n]) => `${n} ${n === 1 ? nm : plural(nm)}`).join(' and ')}`;
  }
  const splits = G.U.units.filter((u) => group.has(u)).reduce((n, u) => n + G.links.get(u).filter((l) => !group.has(l.to)).length, 0);
  return { kind: 'solid', partIds, pcs, ringKeys, hidden, partners, name, wholeIds: new Set(comp.map((p) => p.id)), faces: partIds.size, group: units, splits };
};

// Where a world point is on the screen (pixels).
W.splitScreen = function (v) {
  const app = this.app;
  const el = app.renderer.domElement;
  const p = v.clone().project(app.camera);
  return new THREE.Vector2((p.x + 1) / 2 * el.clientWidth, (1 - p.y) / 2 * el.clientHeight);
};

// The joined solid a drag on screen from a to b points at (null: none).
// Only solids joined beside u count: see LEVEL.
W.splitToward = function (G, u, a, b) {
  const d = b.clone().sub(a);
  if (d.length() < 1e-6) return null;
  d.normalize();
  const c = this.splitScreen(this.shellGroup.localToWorld(u.centre.clone()));
  let best = null, bc = CONE;
  for (const l of G.links.get(u)) {
    if (Math.abs(l.h.n.y) > LEVEL) continue;   // above or below: not across the surface
    const s = this.splitScreen(this.shellGroup.localToWorld(l.at.clone())).sub(c);
    if (s.length() < 4) continue;   // seen end on: it cannot be pointed at
    const cos = d.dot(s.normalize());
    if (cos >= bc) { bc = cos; best = l.to; }
  }
  return best;
};

const cj8 = T.beginCutJoinSolid;
T.beginCutJoinSolid = function (ptr, hit) {
  const ws = this.ws;
  if (ws.state.mode !== 'shape' || !hit || !hit.panel) return cj8.call(this, ptr, hit);
  const comp = ws.componentOf(hit.panel);
  if (!comp.every((p) => p.M.elements.every((x, i) => Math.abs(x - [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1][i]) < 1e-9))) return cj8.call(this, ptr, hit);
  let G = null;
  try { G = ws.splitGraph(comp); } catch (err) { G = null; }
  const u = G && G.U.unitOf.get(hit.panel.id);
  if (!u || !G.links.get(u).length) return cj8.call(this, ptr, hit);
  const start = (p, toward) => {
    const group = ws.splitGroup(G, u, toward);
    const det = group.size === G.U.units.length ? null : ws.splitDetach(G, group, comp);
    ws.splitDet = det;
    try {
      const gesture = cj8.call(this, p, hit);
      ws.splitLast = { toward: toward ? toward.name : null, size: group.size, ids: det ? [...det.partIds] : comp.map((p) => p.id), splits: det ? det.splits : 0 };
      return gesture;
    } finally {
      ws.splitDet = undefined;
    }
  };
  if (ws.liftOn || ptr.kind !== 'screen') return start(ptr, null);
  // The press as it was (the pointer object is reused for every event).
  const at = { id: ptr.id, kind: ptr.kind, ray: ptr.ray.clone() };
  at.pick = () => ws.app.pickActive(at.ray);
  at.onPlane = (plane) => at.ray.intersectPlane(plane, new THREE.Vector3());
  const s0 = ws.splitScreen(ptr.ray.at(1, new THREE.Vector3()));
  const moved = this.dragDetector(ptr, hit);
  let g = null, decided = false;
  const decide = (p) => {
    decided = true;
    const s1 = ws.splitScreen(p.ray.at(1, new THREE.Vector3()));
    g = start(at, ws.splitToward(G, u, s0, s1));
  };
  return {
    move: (p) => {
      if (!decided) {
        if (!moved(p)) return;
        if (ws.splitScreen(p.ray.at(1, new THREE.Vector3())).distanceTo(s0) < DECIDE_PX) return;
        decide(p);
      }
      if (g) g.move(p);
    },
    end: (p) => {
      if (g) { g.end(p); return; }
      if (!decided) ws.app.toast(`Drag this ${u.name} to split it. Joined solids above it come along. Drag toward a solid joined beside it to take that side too.`, 5000);
    },
    cancel: (p) => { if (g) g.cancel?.(p); },
  };
};

// (the group chosen for this drag, while it is set up)
const detachFor8 = W.detachFor;
W.detachFor = function (P) {
  if (this.splitDet !== undefined) return this.splitDet;
  return detachFor8.call(this, P);
};
