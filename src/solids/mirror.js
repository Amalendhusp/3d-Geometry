// Mirror. Choose Mirror, then tap where to reflect. What decides how it
// mirrors is the form as it is now (where its faces are), not how it was made
// (3D Objects, Refold, folded by hand, unfolded):
//  - a net lying flat on the table: tap a free edge. Its mirror image across
//    that edge (an upright plane through it) is previewed, joined to it by a
//    hinge along that edge. An outline edge paired with another for closing
//    (a closing seam) is not a mirror line: the message says to refold.
//  - a fully closed 3D form (every edge meets the face on its other side):
//    tap a face. Its mirror image across that face's plane is previewed,
//    attached face to face. A form held closed by its pose (folded by hand,
//    glued seams) is first fixed where it is, in the same Undo step.
//  - a form that is still open (folded part way, opened, with an opening),
//    or closed but not a solid (inside out, faces through each other), is
//    left as it is, and the message says why.
// The preview is green when it fits, red (with the face in the way named)
// when it does not. A tap on the green preview itself adds it (one Undo
// step); a tap on empty space drops it; a red preview cannot be added (a tap
// on it says why); a tap on another edge or face previews that instead.
// Not yet: mirroring directly across a paired (closing) seam of a flat net.

import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { MODE_TOOLS } from './modes.js';

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

// Mirror acts on taps: on a screen recognised on release (drags still turn
// the view); a hand or controller taps on release of its trigger or pinch.
const down5 = T.down;
T.down = function (ptr, override) {
  const ws = this.ws;
  if (ws.state.tool !== 'mirror' || ws.placing) return down5.call(this, ptr, override);
  if (this.active.has(ptr.id) || ptr.kind === 'screen') return false;
  this.active.set(ptr.id, { move: () => {}, end: () => ws.tap(ptr), cancel: () => {} });
  return true;
};
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };
const sameM = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-6);
const faceList = (ps) => { const n = ps.map((p) => `P${p.no}`); return n.length > 3 ? `${n.slice(0, 3).join(', ')} and ${n.length - 3} more` : n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]; };
const SEAM_MSG = 'This edge is a closing seam. To mirror the 3D form, refold it and tap a face.';

for (const mode of ['shape', 'solid']) {
  const t = MODE_TOOLS[mode].find((x) => x.key === 'mirror');
  if (t) {
    delete t.later;
    t.tip = 'Tap a free edge of a flat net, or a face of a closed 3D form: its mirror image across that edge or face is shown first (green if it fits). On a 3D form, drag the image to turn it about that face. Tap the green image to add it; tap empty space to cancel';
  }
}

const reflect = (n, c) => (v) => v.clone().sub(n.clone().multiplyScalar(2 * v.clone().sub(c).dot(n)));

const setTool5 = W.setModeTool;
W.setModeTool = function (key) {
  this.mirrorClear();
  if (key !== 'mirror') return setTool5.call(this, key);
  if (this.state.mtool === 'mirror') { this.state.mtool = null; this.state.tool = 'select'; this.app.toast('Mirror off.'); this.refreshStyles(); this.app.notify?.(); return; }
  setTool5.call(this, 'move');
  this.state.mtool = 'mirror';
  this.state.tool = 'mirror';
  const t = MODE_TOOLS[this.state.mode].find((x) => x.key === 'mirror');
  this.app.toast(`Mirror: ${t.tip}.`, 5000);
  this.refreshStyles();
  this.app.notify?.();
};

const tap5 = W.tap;
W.tap = function (ptr) {
  if (this.state.tool !== 'mirror') return tap5.call(this, ptr);
  const hit = ptr.pick ? ptr.pick() : null;
  // A tap on the preview itself (nearer than any face of the model there):
  // green adds it; red cannot be added, and says why.
  const g = this.mirrorPlan ? this.mirrorGhostHit(ptr) : null;
  if (g != null && (!hit || !hit.panel || g <= hit.distance + this.edgeLen * 1e-4)) {
    const plan = this.mirrorPlan;
    if (plan.bad) { this.app.toast(`This mirror image cannot be added: ${plan.bad}. Tap another ${plan.kind === 'shape' ? 'edge' : 'face'}, or tap empty space to cancel.`, 5000); return; }
    this.mirrorCommit();
    return;
  }
  if (!hit || !hit.panel) { if (this.mirrorPlan) { this.mirrorClear(); this.app.toast('Mirror cancelled: nothing was added.', 2000); } return; }
  const plan = this.mirrorPlanFor(hit);
  if (plan.error) {
    this.mirrorClear();
    // (what stands in the way, in red until the next tap)
    if (plan.blockers && plan.blockers.length) { this.blockPanels = new Set(plan.blockers); this.mirrorBlock = true; this.refreshStyles(); }
    this.app.toast(plan.error, 7000);
    return;
  }
  this.mirrorShow(plan);
};

// ------------------------------------------------------------ planning

// What was tapped, as it is now, decides how it mirrors: a net lying flat
// across a free edge, a fully closed form across the tapped face.
W.mirrorPlanFor = function (hit) {
  const comp = this.componentOf(hit.panel);
  const cls = this.mirrorClassify(comp);
  if (cls.kind === 'flat') return this.mirrorPlanShape(hit);
  if (cls.kind === 'open') return { error: this.mirrorOpenWhy(comp, cls), blockers: cls.faces };
  return this.mirrorPlanSolid(hit, cls);
};

// The form as it is now, from where its faces are:
//   flat   every face lies flat on the table
//   closed every edge meets the face on its other side where they are now
//          (a fold line, a cut whose two sides are together, a glued seam)
//   open   some edges meet nothing: how many, and on which faces
W.mirrorClassify = function (comp) {
  if (comp.every((p) => this.lyingFlat(p))) return { kind: 'flat' };
  const sh = this.shell;
  const seen = new Set(), faces = new Set();
  let open = 0;
  for (const p of comp) {
    p.edges.forEach((e, i) => {
      if (e.uses.length >= 2) {
        if (seen.has(e)) return;
        seen.add(e);
        if (sh.intact(e) || e.uses.some((u) => this.isSeamed(u.panel, u.i))) return;
        for (const u of e.uses) faces.add(u.panel);
      } else {
        if (this.isSeamed(p, i)) return;
        faces.add(p);
      }
      open++;
    });
  }
  return open ? { kind: 'open', open, faces: comp.filter((p) => faces.has(p)) } : { kind: 'closed' };
};

// Why a form that is still open is left as it is. Across a face the mirror
// image is joined to the form face to face, as one closed form.
W.mirrorOpenWhy = function (comp, cls) {
  const where = `open edges on ${faceList(cls.faces)}, in red`;
  const need = 'Mirror needs a net lying flat (tap a free edge) or a closed form (tap a face).';
  const raised = comp.filter((p) => !this.lyingFlat(p));
  if (comp.length === raised.length && comp.length <= 2) return `Not mirrored: ${faceList(comp)} ${comp.length === 1 ? 'stands' : 'stand'} up off the table (${where}). ${need} Lay it flat with Fold, or join it to a form first.`;
  if (this.restClosed(comp)) return `Not mirrored: this form is opened part way (${where}). ${need} Refold closes it.`;
  if (this.restFlat(comp)) return `Not mirrored: this net is folded part way (${where}). ${need} Unfold lays it flat.`;
  return `Not mirrored: this form has an opening (${where}). ${need}`;
};

// Why a closed form is not a solid its mirror image can be joined to (null
// when it is): faces passing through each other, or closed inside out.
W.mirrorSolidWhyNot = function (comp) {
  const sh = this.shell;
  const group = new Set(comp);
  const inside = sh.overlaps().pairs.find(([a, b]) => group.has(a) && group.has(b));
  if (inside) return `Not mirrored: this form closes, but faces P${inside[0].no} and P${inside[1].no} pass through each other, so it is not a solid the mirror image can be joined to. It is left as it is: unfold it and fold it again, or mirror the flat net across a free edge.`;
  let vol = 0;
  for (const p of comp) {
    const w = sh.worldPoly(p);
    for (let i = 1; i < w.length - 1; i++) vol += w[0].dot(w[i].clone().cross(w[i + 1])) / 6;
  }
  if (vol <= 0) return 'Not mirrored: this form closes inside out (folded the other way, so the backs of its faces are outside), so it is not a solid the mirror image can be joined to. It is left as it is: Refold folds it the right way, then tap a face.';
  return null;
};

W.mirrorPlanShape = function (hit) {
  const sh = this.shell;
  const P = hit.panel;
  const comp = this.componentOf(P);
  if (!comp.every((p) => this.lyingFlat(p))) return { error: 'Mirror across an edge works on a net lying flat on the table; Unfold lays a folded net flat.' };
  const local = hit.local ? hit.local.clone() : this.toLocal(hit.point).applyMatrix4(P.M.clone().invert());
  const i = this.edgeNearLocal ? this.edgeNearLocal(P, local, 0.3) : -1;
  if (i < 0) {
    // (a net with no free edge at all: every outline edge closes the form)
    const free = comp.some((p) => p.edges.some((e) => e.uses.length === 1));
    return { error: free ? 'Tap close to a free edge of the net: the mirror line runs along it.' : 'This net has no free edge: every outline edge is a closing seam. To mirror the 3D form, refold it and tap a face.' };
  }
  const e = P.edges[i];
  if (e.uses.length !== 1) {
    // An outline edge paired with another one for closing: its two sides are
    // apart in the flat net (one of them is this face's neighbour when closed).
    if (!sh.intact(e)) return { error: SEAM_MSG };
    return { error: `Edge ${e.no} is a fold line between two faces: tap a free edge (on the outline of the net) to mirror across it.` };
  }
  const w = sh.worldPoly(P);
  const a = w[i], b = w[(i + 1) % w.length];
  const n = new THREE.Vector3().crossVectors(b.clone().sub(a), new THREE.Vector3(0, 1, 0)).normalize();
  const R = reflect(n, a);
  const inv = P.M.clone().invert();
  // Each copy, in the frame of the tapped face (so it shares that edge).
  const copies = comp.map((q) => ({ src: q, world: sh.worldPoly(q).map(R).reverse() }));
  const faces = copies.map((c) => ({ verts: c.world, normal: new THREE.Vector3(0, -1, 0) }));
  const hitBad = sh.meets(faces, () => false);
  const bad = hitBad ? `it would overlap face P${hitBad.no}` : null;
  return { kind: 'shape', P, i, comp, copies, inv, M: P.M.clone(), bad, blocker: hitBad, faces, line: [a, b] };
};

W.mirrorPlanSolid = function (hit, cls) {
  const sh = this.shell;
  const P = hit.panel;
  const comp = this.componentOf(P);
  cls = cls || this.mirrorClassify(comp);
  if (cls.kind === 'open') return { error: this.mirrorOpenWhy(comp, cls), blockers: cls.faces };
  if (cls.kind === 'flat') return { error: 'Mirror across a face works on a closed 3D form; on a net lying flat, tap a free edge.' };
  const w = sh.worldPoly(P);
  const n = sh.worldNormal(P).normalize();
  const R = reflect(n, w[0]);
  // Where the form's pieces are now. A solid at rest (3D Objects, Refold, a
  // closure the app took as a solid) is its pieces; one that is closed by its
  // pose (moved as a whole, or a net held closed by folds and glued seams) is
  // first fixed where it is when the mirror image is added (same Undo step).
  const pcs = this.objectPieces(comp);
  const G = comp[0].M.clone();
  const rigid = this.restClosed(comp) && comp.every((p) => sameM(p.M, G));
  const atRest = rigid && comp.every((p) => isIdentity(p.M));
  if (!rigid) {
    const why = this.mirrorSolidWhyNot(comp);
    if (why) return { error: why };
  }
  let bake = null;
  if (!atRest) {
    const own = new Map(comp.map((p) => [p.solidId, p]));
    if (!comp.every((p) => this.isPiecePanel(p)) || (!rigid && pcs.some((pc) => !own.has(pc.id)))) return { error: 'Not mirrored: this form is closed, but not in the shape it was made in, and it cannot be fixed where it is. It is left as it is: Refold folds it again, then tap a face.' };
    bake = rigid ? { G, pieces: pcs } : { world: new Map(comp.map((p) => [p.id, sh.worldPoly(p)])) };
  }
  const now = (pc) => (bake && !rigid ? bake.world.get(comp.find((p) => p.solidId === pc.id).id) : pc.verts.map((v) => v.clone().applyMatrix4(G)));
  const copies = pcs.map((pc) => ({ pc, verts: now(pc).map(R).reverse() }));
  // Faces of the copy as they would be (the mirror face itself is shared).
  const faces = copies.map((c) => { const v = c.verts; return { verts: v, normal: new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0])).normalize() }; });
  let low = Infinity;
  for (const f of faces) for (const v of f.verts) low = Math.min(low, v.y);
  // Reaching below the table is not a reason to refuse: the whole group (the
  // solid and its mirror image) is lifted just enough to clear it, as it is.
  const lift = low < -this.edgeLen * 1e-4 ? -low : 0;
  const blocker = sh.meets(faces.filter((f) => !(f.verts.length === w.length && f.verts.every((v) => w.some((u) => u.distanceTo(v) < this.edgeLen * 1e-5)))), () => false);
  const bad = blocker ? `the mirror image would pass through face P${blocker.no} (red)` : null;
  // (the preview shows it lifted; the copy itself is built where it reflects, then the whole group rises)
  const shown = lift ? faces.map((f) => ({ verts: f.verts.map((v) => v.clone().setY(v.y + lift)), normal: f.normal })) : faces;
  return { kind: 'solid', P, comp, copies, faces: shown, bad, blocker, lift, plane: { n, c: w[0] }, bake };
};

// ------------------------------------------------------------- preview

W.mirrorClear = function () {
  if (this.mirrorGhost) { this.shellGroup.remove(this.mirrorGhost); this.mirrorGhost.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); this.mirrorGhost = null; }
  this.mirrorPlan = null;
  this.mirrorMsg = '';
  if (this.blockPanels && this.mirrorBlock) { this.blockPanels = null; this.mirrorBlock = false; this.refreshStyles?.(); }
};

W.mirrorShow = function (plan, { quiet = false } = {}) {
  this.mirrorClear();
  this.mirrorPlan = plan;
  const g = new THREE.Group();
  g.userData.ui = true;
  // (red where it is blocked; pale while it is turned between matching positions)
  const col = plan.blocker || (plan.bad && !plan.unseated) ? '#ff5a4a' : plan.unseated ? '#b9ecc6' : '#3fcf6a';
  const pos = [], idx = [], line = [];
  let n = 0;
  for (const f of plan.faces) {
    for (const v of f.verts) pos.push(v.x, v.y, v.z);
    for (let i = 1; i < f.verts.length - 1; i++) idx.push(n, n + i, n + i + 1);
    f.verts.forEach((a, i) => { const b = f.verts[(i + 1) % f.verts.length]; line.push(a.x, a.y, a.z, b.x, b.y, b.z); });
    n += f.verts.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
  fill.userData.fill = true;
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  const edges = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.95 }));
  for (const o of [fill, edges]) { o.renderOrder = 7; o.raycast = () => {}; o.userData.ui = true; g.add(o); }
  // The mirror edge, or the outline of the mirror face, as orange strips
  // wide enough to see (lines are one pixel wide in WebGL).
  const strips = [];
  const strip = (a, b, n, toward, w, centred) => {
    const side = new THREE.Vector3().crossVectors(n, b.clone().sub(a)).normalize();
    if (toward && side.dot(toward.clone().sub(a)) < 0) side.negate();
    const s0 = centred ? side.clone().multiplyScalar(-w / 2) : new THREE.Vector3(), s1 = centred ? side.clone().multiplyScalar(w / 2) : side.clone().multiplyScalar(w);
    strips.push([a.clone().add(s0), b.clone().add(s0), b.clone().add(s1), a.clone().add(s1)]);
  };
  const up = new THREE.Vector3(0, 1, 0);
  if (plan.line) strip(plan.line[0].clone().addScaledVector(up, this.edgeLen * 0.004), plan.line[1].clone().addScaledVector(up, this.edgeLen * 0.004), up, null, this.edgeLen * 0.07, true);
  if (plan.kind === 'solid') {
    // (shown where it will be, if the pair rises)
    const off = plan.plane.n.clone().multiplyScalar(this.edgeLen * 0.004).add(new THREE.Vector3(0, plan.lift || 0, 0));
    const pts = this.shell.worldPoly(plan.P).map((v) => v.clone().add(off));
    const c = pts.reduce((acc, v) => acc.add(v), new THREE.Vector3()).divideScalar(pts.length);
    pts.forEach((v, i) => strip(v, pts[(i + 1) % pts.length], plan.plane.n, c, this.edgeLen * 0.05, false));
  }
  if (strips.length) {
    const sp = [], si = [];
    strips.forEach((q, k) => { for (const v of q) sp.push(v.x, v.y, v.z); si.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k, 4 * k + 2, 4 * k + 3); });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    sg.setIndex(si);
    const sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: '#f28c28', side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }));
    sm.renderOrder = 9; sm.raycast = () => {}; sm.userData.ui = true; g.add(sm);
  }
  g.raycast = () => {};
  this.shellGroup.add(g);
  this.mirrorGhost = g;
  if (plan.blocker) { this.blockPanels = new Set([plan.blocker]); this.mirrorBlock = true; this.refreshStyles(); }
  const what = plan.kind === 'shape' ? `Mirror ${plan.comp.length} face${plan.comp.length === 1 ? '' : 's'} across the orange edge of P${plan.P.no}` : `Mirror across face P${plan.P.no}`;
  this.mirrorMsg = plan.bad ? `Does not fit: ${plan.bad}.` : `${what}?`;
  if (quiet) return;
  this.app.toast(plan.bad
    ? `Does not fit: ${plan.bad}.${plan.turn ? ' Drag the preview to try another orientation.' : ''} Tap another ${plan.kind === 'shape' ? 'edge' : 'face'}, or tap empty space to cancel.`
    : `${what} (green preview${plan.lift ? `, shown where it will be: the form and its mirror image rise ${Math.round(plan.lift * 1000)} mm together to clear the table` : ''}).${plan.turn ? ' Drag the preview to turn it.' : ''} Tap the green image to add it; tap empty space to cancel.`, 8000);
};

// Where a tap's ray meets the preview (world distance), or null.
W.mirrorGhostHit = function (ptr) {
  const g = this.mirrorGhost;
  if (!g || !ptr || !ptr.ray) return null;
  const rc = new THREE.Raycaster(ptr.ray.origin, ptr.ray.direction);
  g.updateMatrixWorld(true);
  const out = [];
  for (const o of g.children) if (o.isMesh && o.userData.fill) THREE.Mesh.prototype.raycast.call(o, rc, out);
  if (!out.length) return null;
  return Math.min(...out.map((x) => x.distance));
};

// ---------------------------------------------------------------- commit

W.mirrorCommit = function () {
  const plan = this.mirrorPlan;
  if (!plan || plan.bad) return false;
  const before = this.snapshot();
  const sh = this.shell;
  let ok = false, newIds = [];
  if (plan.kind === 'shape') {
    const map = [];
    this.rebuildKeep(() => {
      for (const c of plan.copies) {
        const rest = c.world.map((v) => v.clone().applyMatrix4(plan.inv));
        const pc = this.comp.addPiece(rest.length, rest);
        map.push({ id: `${pc.id}:0`, src: c.src });
      }
    }, {
      after: () => {
        for (const m of map) { const Q = sh.panelById.get(m.id); if (Q) Q.M.copy(plan.M); }
        // Copies of hinges are hinges; the mirror edge joins the copy by a hinge.
        for (const m of map) {
          const Q = sh.panelById.get(m.id);
          if (!Q) continue;
          const k = Q.verts.length;
          Q.edges.forEach((e, j) => {
            if (e.uses.length !== 2) return;
            const other = e.uses.find((u) => u.panel !== Q).panel;
            const toSource = other.id === plan.P.id;
            if (toSource || map.some((x) => x.id === other.id)) {
              const srcEdge = m.src.edges[((k - 2 - j) % k + k) % k];
              e.type = toSource ? 'hinge' : (srcEdge && srcEdge.uses.length === 2 ? srcEdge.type : 'cut');
            }
          });
        }
      },
    });
    newIds = map.map((m) => m.id);
  } else {
    // A form closed by its pose is fixed where it is first: its rest form
    // becomes the closed form it makes now (as a closure by hand does).
    if (plan.bake) this.mirrorBake(plan);
    let origin = null;
    const origins = new Map();
    this.rebuildKeep(() => {
      for (const c of plan.copies) {
        if (!origins.has(c.pc.origin)) origins.set(c.pc.origin, this.comp.nextId++);
        const pc = this.comp.addPiece(c.verts.length, c.verts);
        pc.kind = c.pc.kind; pc.origin = origins.get(c.pc.origin);
        newIds.push(`${pc.id}:0`);
      }
      origin = [...origins.values()][0];
    }, { defaultNet: true });
  }
  let mine = new Set(sh.panels.filter((p) => newIds.includes(p.id)));
  if (plan.lift && mine.size) {
    // lift the whole group (the solid and its mirror image) together
    this.transformComponent(this.componentOf([...mine][0]), new THREE.Matrix4().makeTranslation(0, plan.lift, 0));
    mine = new Set(sh.panels.filter((p) => newIds.includes(p.id)));
  }
  const bad = mine.size ? this.overlapsWith(mine) : null;
  if (!mine.size || bad) {
    this.restoreSnapshot(before);
    this.app.toast(`Not added: ${bad ? `it would overlap face P${bad.no}` : 'the faces did not match up'}.`, 5000);
    this.mirrorClear();
    return false;
  }
  this.pushHistory(before);
  ok = true;
  this.mirrorClear();
  this.app.toast(plan.kind === 'shape'
    ? `Mirrored: ${mine.size} face${mine.size === 1 ? '' : 's'} added, joined to P${plan.P.no} by a hinge along that edge. Undo takes it away.`
    : `Mirrored across face P${plan.P.no}: the mirror image is joined to it face to face${plan.lift ? `, and the two were lifted ${Math.round(plan.lift * 1000)} mm together to clear the table` : ''}. Undo takes it away.`, 5000);
  this.app.notify?.();
  return ok;
};

W.mirrorBake = function (plan) {
  const sh = this.shell;
  const b = plan.bake;
  const ids = new Set(plan.comp.map((p) => p.id));
  const mine = ([a, c]) => ids.has(a.slice(0, a.lastIndexOf('#'))) || ids.has(c.slice(0, c.lastIndexOf('#')));
  this.rebuildKeep(() => {
    if (b.G) { for (const pc of b.pieces) pc.verts = pc.verts.map((v) => v.clone().applyMatrix4(b.G)); return; }
    for (const p of plan.comp) this.comp.piece(p.solidId).verts = b.world.get(p.id).map((v) => v.clone());
    this.comp.seams = this.comp.seams.filter((x) => !mine(x));
    this.comp.partners = this.comp.partners.filter((x) => !mine(x));
  }, { after: () => { for (const p of sh.panels) if (ids.has(p.id)) p.M.identity(); } });
};
