// Mirror. Choose Mirror, then tap where to reflect; what was tapped decides
// how it mirrors:
//  - a net lying flat on the table: tap a free edge. Its mirror image across
//    that edge (an upright plane through it) is previewed, joined to it by a
//    hinge along that edge.
//  - a closed 3D form (a 3D object, or panels folded closed): tap a face. Its
//    mirror image across that face's plane is previewed, attached face to
//    face.
//  - any other form (folded part way, opened, or with an opening) is left as
//    it is, and the message says why.
// The preview is green when it fits, red (with the face in the way named)
// when it does not; ✓ adds it (one Undo step), ✕ or a tap elsewhere drops it.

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
const $ = (s) => document.querySelector(s);
const isIdentity = (m) => { const e = m.elements; const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return e.every((v, i) => Math.abs(v - I[i]) < 1e-9); };

for (const mode of ['shape', 'solid']) {
  const t = MODE_TOOLS[mode].find((x) => x.key === 'mirror');
  if (t) {
    delete t.later;
    t.tip = 'Tap a free edge of a flat net, or a face of a closed 3D form: its mirror image across that edge or face is shown first (green if it fits); ✓ adds it';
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
  if (!hit || !hit.panel) { if (this.mirrorPlan) { this.mirrorClear(); this.app.toast('Mirror preview dropped.', 2000); } return; }
  const plan = this.mirrorPlanFor(hit);
  if (plan.error) { this.mirrorClear(); this.app.toast(plan.error, 7000); return; }
  this.mirrorShow(plan);
};

// ------------------------------------------------------------ planning

// What was tapped decides how it mirrors: a net lying flat mirrors across a
// free edge, a closed 3D form across the tapped face.
W.mirrorPlanFor = function (hit) {
  const comp = this.componentOf(hit.panel);
  if (comp.every((p) => this.lyingFlat(p))) return this.mirrorPlanShape(hit);
  const why = this.mirrorFormWhyNot(comp);
  return why ? { error: why } : this.mirrorPlanSolid(hit);
};

// Why a form that is not lying flat cannot be mirrored across a face (null
// when it can). Across a face the mirror image is joined to the form face to
// face, as one closed form, so the form has to be closed and folded up.
W.mirrorFormWhyNot = function (comp) {
  let open = 0;
  for (const p of comp) p.edges.forEach((e, i) => { if (e.uses.length === 1 && !this.isSeamed(p, i)) open++; });
  const tail = 'Mirror across a face needs a closed form (the image is joined to it face to face), so it is left as it is.';
  const flat = 'unfold it to mirror the flat net across a free edge.';
  if (this.restClosed(comp)) {
    if (comp.every((p) => isIdentity(p.M))) return null;
    const out = comp.filter((p) => !isIdentity(p.M)).length;
    return `Not mirrored: this form is opened part way (${out} face${out === 1 ? '' : 's'} out of place). ${tail} Refold closes it, or ${flat}`;
  }
  const edges = `${open} edge${open === 1 ? '' : 's'} still open`;
  if (this.restFlat(comp)) return `Not mirrored: this net is folded part way (${edges}). ${tail} Close it (Refold, or Fold by hand), or ${flat}`;
  return `Not mirrored: this form has an opening (${edges}). ${tail} U${flat.slice(1)}`;
};

W.mirrorPlanShape = function (hit) {
  const sh = this.shell;
  const P = hit.panel;
  const comp = this.componentOf(P);
  if (!comp.every((p) => this.lyingFlat(p))) return { error: 'Mirror across an edge works on a net lying flat on the table; Unfold lays a folded net flat.' };
  const local = hit.local ? hit.local.clone() : this.toLocal(hit.point).applyMatrix4(P.M.clone().invert());
  const i = this.edgeNearLocal ? this.edgeNearLocal(P, local, 0.3) : -1;
  if (i < 0) return { error: 'Tap close to a free edge of the net: the mirror line runs along it.' };
  if (P.edges[i].uses.length !== 1) return { error: `Edge ${P.edges[i].no} is between two faces: tap a free edge (on the outline of the net) to mirror across it.` };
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

W.mirrorPlanSolid = function (hit) {
  const sh = this.shell;
  const P = hit.panel;
  const comp = this.componentOf(P);
  const why = this.mirrorFormWhyNot(comp);
  if (why) return { error: why };
  const w = sh.worldPoly(P);
  const n = sh.worldNormal(P).normalize();
  const R = reflect(n, w[0]);
  const pcs = this.objectPieces(comp);
  const copies = pcs.map((pc) => ({ pc, verts: pc.verts.map(R).reverse() }));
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
  return { kind: 'solid', P, comp, copies, faces: shown, bad, blocker, lift, plane: { n, c: w[0] } };
};

// ------------------------------------------------------------- preview

W.mirrorClear = function () {
  if (this.mirrorGhost) { this.shellGroup.remove(this.mirrorGhost); this.mirrorGhost.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); this.mirrorGhost = null; }
  this.mirrorPlan = null;
  const bar = $('#mirrorBar');
  if (bar) bar.hidden = true;
  document.body.classList.remove('mirroring');
  if (this.blockPanels && this.mirrorBlock) { this.blockPanels = null; this.mirrorBlock = false; this.refreshStyles?.(); }
};

W.mirrorShow = function (plan) {
  this.mirrorClear();
  this.mirrorPlan = plan;
  const g = new THREE.Group();
  g.userData.ui = true;
  const col = plan.bad ? '#ff5a4a' : '#3fcf6a';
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
  const bar = $('#mirrorBar');
  if (bar) {
    bar.hidden = false;
    document.body.classList.add('mirroring');
    $('#mirrorOk').disabled = !!plan.bad;
    $('#mirrorText').textContent = plan.bad ? `Does not fit: ${plan.bad}.` : plan.kind === 'shape' ? `Mirror ${plan.comp.length} face${plan.comp.length === 1 ? '' : 's'} across the orange edge of P${plan.P.no}?` : `Mirror across face P${plan.P.no}?${plan.lift ? ` The group rises ${Math.round(plan.lift * 1000)} mm to clear the table.` : ''}`;
  }
  this.app.toast(plan.bad ? `Nothing will be added: ${plan.bad}. Tap another ${plan.kind === 'shape' ? 'edge' : 'face'}, or ✕.` : `Mirror preview (green, across the orange ${plan.kind === 'shape' ? 'edge' : 'face'})${plan.lift ? `, shown where it will be: the form and its mirror image are lifted ${Math.round(plan.lift * 1000)} mm together so nothing goes below the table` : ''}. ✓ adds it; ✕ or a tap on empty space drops it.`, 5500);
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

{
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', (e) => { e.stopPropagation(); const ws = window.app && window.app.solids; if (ws) fn(ws); }); };
  on('mirrorOk', (ws) => ws.mirrorCommit());
  on('mirrorCancel', (ws) => { ws.mirrorClear(); ws.app.toast('Mirror preview dropped.', 2000); });
}
