// Info: the basic geometry of what you are looking at.
//
//  - Objects, faces, edges and vertices, for the selected object or (with
//    nothing selected) the whole workspace. The geometry is counted once:
//    corners that meet are one vertex (a closed cube has 8, its flat cross
//    net 14), an edge two faces share is one edge, and an edge that runs
//    past another face's corner counts as its two parts. Previews are not
//    counted (they show the same faces).
//  - Symmetry of the form: every isometry that maps its corners and faces
//    onto themselves, named by its point group (a flat form by its symmetry
//    in its own plane).
//  - Face tags: P1, P2, … on the faces of the model and on the same faces in
//    the preview (off until you turn them on in Info).

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;

// ------------------------------------------------------------ welding

// Points closer than `tol` are one point.
function welder(tol) {
  const cell = tol * 4, grid = new Map(), pts = [];
  const k = (x, y, z) => `${x},${y},${z}`;
  const find = (v) => {
    const cx = Math.floor(v.x / cell), cy = Math.floor(v.y / cell), cz = Math.floor(v.z / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const l = grid.get(k(cx + dx, cy + dy, cz + dz));
      if (l) for (const i of l) if (pts[i].distanceTo(v) < tol) return i;
    }
    return -1;
  };
  const id = (v) => {
    let i = find(v);
    if (i >= 0) return i;
    i = pts.length;
    pts.push(v.clone());
    const key = k(Math.floor(v.x / cell), Math.floor(v.y / cell), Math.floor(v.z / cell));
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
    return i;
  };
  return { pts, id, find };
}

// One object's geometry: welded corners, faces as corner indices, edges.
W.geoOf = function (comp) {
  const sh = this.shell;
  const tol = this.edgeLen * 1e-3;
  const w = welder(tol);
  const faces = [];
  for (const p of comp) {
    const f = [];
    for (const v of sh.worldPoly(p)) { const i = w.id(v); if (f[f.length - 1] !== i) f.push(i); }
    if (f.length > 1 && f[0] === f[f.length - 1]) f.pop();
    faces.push(f);
  }
  const pts = w.pts;
  // Edges: each face side, split where another corner lies on it.
  const edges = new Set();
  for (const f of faces) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length];
    if (a === b) continue;
    const A = pts[a], AB = pts[b].clone().sub(A), L2 = AB.lengthSq();
    const on = [];
    if (pts.length < 2000) pts.forEach((P, j) => {
      if (j === a || j === b) return;
      const t = P.clone().sub(A).dot(AB) / L2;
      if (t <= 1e-6 || t >= 1 - 1e-6) return;
      if (A.clone().addScaledVector(AB, t).distanceTo(P) < tol) on.push([t, j]);
    });
    on.sort((x, y) => x[0] - y[0]);
    const chain = [a, ...on.map((x) => x[1]), b];
    for (let k = 0; k + 1 < chain.length; k++) { const u = chain[k], v = chain[k + 1]; edges.add(u < v ? `${u},${v}` : `${v},${u}`); }
  }
  return { V: pts.length, E: edges.size, F: faces.length, pts, faces };
};

// ------------------------------------------------------------ symmetry

const det3 = (m) => m.determinant();

// The isometries (about the centre of the corners) that map the corners and
// the faces onto themselves. Returns { flat, ops: [Matrix3|{2×2}], n } or null.
function symmetryOps(pts, faces, tol) {
  const n = pts.length;
  if (n < 2) return null;
  const c = pts.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(n);
  const P = pts.map((v) => v.clone().sub(c));
  const R = P.map((v) => v.length());
  const faceKeys = new Set(faces.map((f) => [...f].sort((a, b) => a - b).join(',')));
  // a lookup of points (within tol)
  const w = welder(tol);
  P.forEach((v) => w.id(v));
  const mapsAll = (apply) => {
    const img = new Array(n);
    for (let i = 0; i < n; i++) { const j = w.find(apply(P[i])); if (j < 0) return null; img[i] = j; }
    for (const f of faces) if (!faceKeys.has(f.map((i) => img[i]).sort((a, b) => a - b).join(','))) return null;
    return img;
  };
  const near = (a, b) => Math.abs(a - b) < tol * 2;
  // order the points by how rare their distance from the centre is
  const classSize = R.map((r) => R.filter((s) => near(r, s)).length);
  const order = P.map((_, i) => i).filter((i) => R[i] > tol).sort((i, j) => classSize[i] - classSize[j] || R[j] - R[i]);
  if (!order.length) return null;
  const a = order[0];
  const b = order.find((i) => P[i].clone().cross(P[a]).length() > tol * Math.max(R[a], R[i]));
  // flat: every point in one plane through the centre
  let nrm = null;
  if (b !== undefined) nrm = P[a].clone().cross(P[b]).normalize();
  const flat = !nrm || P.every((v) => Math.abs(v.dot(nrm)) < tol);
  const ops = [];
  if (flat) {
    if (!nrm) return { flat: true, ops: [{ det: 1, k: 1 }], n: 1, line: true };
    const u = P[a].clone().normalize(), v = nrm.clone().cross(u).normalize();
    const to2 = (p) => [p.dot(u), p.dot(v)];
    const Q = P.map(to2);
    const [ax, ay] = Q[a], [bx, by] = Q[b];
    const D = ax * by - ay * bx;
    for (let i = 0; i < n; i++) {
      if (!near(R[i], R[a])) continue;
      for (let j = 0; j < n; j++) {
        if (j === i || !near(R[j], R[b]) || !near(P[i].distanceTo(P[j]), P[a].distanceTo(P[b]))) continue;
        const [cx, cy] = Q[i], [dx, dy] = Q[j];
        // M [a b] = [c d]  →  M = [c d] [a b]^-1
        const m00 = (cx * by - dx * ay) / D, m01 = (dx * ax - cx * bx) / D;
        const m10 = (cy * by - dy * ay) / D, m11 = (dy * ax - cy * bx) / D;
        if (Math.abs(m00 * m00 + m10 * m10 - 1) > 1e-3 || Math.abs(m01 * m01 + m11 * m11 - 1) > 1e-3 || Math.abs(m00 * m01 + m10 * m11) > 1e-3) continue;
        const apply = (p) => { const [x, y] = to2(p); const X = m00 * x + m01 * y, Y = m10 * x + m11 * y; return u.clone().multiplyScalar(X).addScaledVector(v, Y); };
        if (!mapsAll(apply)) continue;
        ops.push({ det: Math.sign(m00 * m11 - m01 * m10), m: [m00, m01, m10, m11] });
      }
    }
    return { flat: true, ops, n: ops.length };
  }
  const cI = order.find((i) => Math.abs(P[i].dot(nrm)) > tol * 4) ?? P.findIndex((p) => Math.abs(p.dot(nrm)) > tol);
  const A = new THREE.Matrix3().set(P[a].x, P[b].x, P[cI].x, P[a].y, P[b].y, P[cI].y, P[a].z, P[b].z, P[cI].z);
  const Ai = A.clone().invert();
  const dab = P[a].distanceTo(P[b]), dac = P[a].distanceTo(P[cI]), dbc = P[b].distanceTo(P[cI]);
  for (let i = 0; i < n; i++) {
    if (!near(R[i], R[a])) continue;
    for (let j = 0; j < n; j++) {
      if (j === i || !near(R[j], R[b]) || !near(P[i].distanceTo(P[j]), dab)) continue;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j || !near(R[k], R[cI]) || !near(P[i].distanceTo(P[k]), dac) || !near(P[j].distanceTo(P[k]), dbc)) continue;
        const B = new THREE.Matrix3().set(P[i].x, P[j].x, P[k].x, P[i].y, P[j].y, P[k].y, P[i].z, P[j].z, P[k].z);
        const M = B.multiply(Ai);
        const MtM = M.clone().transpose().multiply(M).elements;
        if ([0, 4, 8].some((q) => Math.abs(MtM[q] - 1) > 1e-3) || [1, 2, 3, 5, 6, 7].some((q) => Math.abs(MtM[q]) > 1e-3)) continue;
        if (!mapsAll((p) => p.clone().applyMatrix3(M))) continue;
        ops.push(M);
      }
    }
  }
  return { flat: false, ops, n: ops.length };
}

// Rotation axis (unit) and angle of a proper rotation matrix.
function axisAngle(M) {
  const e = M.elements;   // column-major
  const m = (r, c) => e[c * 3 + r];
  const t = m(0, 0) + m(1, 1) + m(2, 2);
  const ang = Math.acos(THREE.MathUtils.clamp((t - 1) / 2, -1, 1));
  let ax = new THREE.Vector3(m(2, 1) - m(1, 2), m(0, 2) - m(2, 0), m(1, 0) - m(0, 1));
  if (ax.length() < 1e-6) {
    // a half turn: a column of (M + I)
    const cols = [0, 1, 2].map((c) => new THREE.Vector3(m(0, c) + (c === 0), m(1, c) + (c === 1), m(2, c) + (c === 2)));
    ax = cols.sort((p, q) => q.length() - p.length())[0];
  }
  ax.normalize();
  // one sign per line
  if (ax.x < -1e-6 || (Math.abs(ax.x) <= 1e-6 && (ax.y < -1e-6 || (Math.abs(ax.y) <= 1e-6 && ax.z < 0)))) ax.negate();
  return { ax, ang };
}

const SUB = (s) => `<sub>${s}</sub>`;
const plural = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const fold = (k) => ({ 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' }[k] || `${k}`) + '-fold';

// Name and describe a 3D point group from its operations.
function describe3D(ops) {
  const axes = [];   // { ax, count }
  const mirrors = [];
  let inversion = false, improperOther = 0;
  const lineOf = (v) => axes.find((x) => Math.abs(Math.abs(x.ax.dot(v)) - 1) < 1e-3);
  for (const M of ops) {
    const d = det3(M);
    const tr = M.elements[0] + M.elements[4] + M.elements[8];
    if (d > 0) {
      if (tr > 3 - 1e-6) continue;   // identity
      const { ax } = axisAngle(M);
      const x = lineOf(ax);
      if (x) x.count++; else axes.push({ ax, count: 1 });
    } else if (tr < -3 + 1e-6) inversion = true;
    else if (Math.abs(tr - 1) < 1e-4) mirrors.push(axisAngle(M.clone().multiplyScalar(-1)).ax);
    else improperOther++;
  }
  for (const x of axes) x.order = x.count + 1;
  const N = ops.length;
  const hi = axes.filter((x) => x.order >= 3);
  let name, kind;
  if (hi.length >= 2) {
    const has5 = axes.some((x) => x.order === 5), has4 = axes.some((x) => x.order === 4);
    if (has5) { name = mirrors.length ? `I${SUB('h')}` : 'I'; kind = mirrors.length ? 'icosahedral (full)' : 'icosahedral (rotations only)'; }
    else if (has4) { name = mirrors.length ? `O${SUB('h')}` : 'O'; kind = mirrors.length ? 'octahedral (full)' : 'octahedral (rotations only)'; }
    else if (inversion) { name = `T${SUB('h')}`; kind = 'pyritohedral'; }
    else if (mirrors.length) { name = `T${SUB('d')}`; kind = 'tetrahedral (full)'; }
    else { name = 'T'; kind = 'tetrahedral (rotations only)'; }
  } else {
    let main = null;
    for (const x of axes) {
      if (!main || x.order > main.order) { main = x; continue; }
      if (x.order === main.order && x.order === 2) {
        // (several half-turn axes: the one the mirrors contain most)
        const score = (y) => mirrors.filter((m) => Math.abs(m.dot(y.ax)) < 1e-3).length;
        if (score(x) > score(main)) main = x;
      }
    }
    const nn = main ? main.order : 1;
    if (nn === 1) {
      if (mirrors.length) { name = `C${SUB('s')}`; kind = 'one mirror plane'; }
      else if (inversion) { name = `C${SUB('i')}`; kind = 'centre of symmetry only'; }
      else { name = `C${SUB('1')}`; kind = 'no symmetry'; }
    } else {
      const perp2 = axes.filter((x) => x !== main && x.order === 2 && Math.abs(x.ax.dot(main.ax)) < 1e-3).length;
      const sh = mirrors.some((m) => Math.abs(Math.abs(m.dot(main.ax)) - 1) < 1e-3);
      const sv = mirrors.filter((m) => Math.abs(m.dot(main.ax)) < 1e-3).length;
      if (perp2 >= nn) {
        if (sh) { name = `D${SUB(`${nn}h`)}`; kind = 'prismatic'; }
        else if (sv >= nn) { name = `D${SUB(`${nn}d`)}`; kind = 'antiprismatic'; }
        else { name = `D${SUB(nn)}`; kind = 'dihedral (rotations only)'; }
      } else if (sh) { name = `C${SUB(`${nn}h`)}`; kind = `${fold(nn)} axis with a mirror across it`; }
      else if (sv >= nn) { name = `C${SUB(`${nn}v`)}`; kind = 'pyramidal'; }
      else if (improperOther || inversion) { name = `S${SUB(2 * nn)}`; kind = 'rotoreflection'; }
      else { name = `C${SUB(nn)}`; kind = `${fold(nn)} rotation only`; }
    }
  }
  const byOrder = new Map();
  for (const x of axes) byOrder.set(x.order, (byOrder.get(x.order) || 0) + 1);
  const axText = [...byOrder.keys()].sort((p, q) => q - p).map((k) => `${byOrder.get(k)} × ${fold(k)}`).join(', ');
  const bits = [];
  if (mirrors.length) bits.push(plural(mirrors.length, 'mirror plane'));
  if (axText) bits.push(`rotation axes: ${axText}`);
  if (inversion) bits.push('centre of symmetry');
  const head = `${name} · ${kind} · ${plural(N, 'symmetry', 'symmetries')}`;
  const detail = bits.join('; ');
  return { name, kind, order: N, head, detail, text: `${head}${detail ? ` — ${detail}` : ''}` };
}

// A flat form: its symmetry in its own plane (n mirror lines and n-fold turns).
function describe2D(ops) {
  const mirrors = ops.filter((o) => o.det < 0).length;
  const turns = ops.filter((o) => o.det > 0).length;
  const name = mirrors ? `D${SUB(turns)}` : `C${SUB(turns)}`;
  const bits = [];
  if (mirrors) bits.push(plural(mirrors, 'mirror line'));
  if (turns > 1) bits.push(`${fold(turns)} rotation`);
  const kind = !bits.length ? 'no symmetry in its plane' : bits.join(' · ');
  const head = `${name} · ${plural(ops.length, 'symmetry', 'symmetries')} in its plane`;
  const detail = `flat: ${kind}`;
  return { name, kind, order: ops.length, head, detail, text: `${head} — ${detail}` };
}

W.symmetryOf = function (comp) {
  const g = this.geoOf(comp);
  if (g.V > 400) return { text: 'not worked out for a form with so many corners', name: '' };
  const s = symmetryOps(g.pts, g.faces, this.edgeLen * 2e-3);
  if (!s) return { text: 'none', name: '' };
  if (s.line) return { text: 'a single line', name: '' };
  return s.flat ? describe2D(s.ops) : describe3D(s.ops);
};

// ------------------------------------------------------------ Info

// What Info describes: the selected object(s), or the whole workspace.
W.geoScope = function () {
  const sh = this.shell;
  let sel = this.selComp && this.selComp.size ? [...this.selComp].filter((p) => sh.panelById.get(p.id) === p) : [];
  let shown = sel.length && sel.some((p) => this.panelState(p) === 'selected');
  // (a face selected on its own: the object it belongs to)
  const P = this.sel && this.sel.panel;
  // (with Preview on, the face you tapped is lit as linked: still selected)
  if (!shown && P && sh.panelById.get(P.id) === P && ['selected', 'face'].includes(this.panelState(P))) { sel = [P]; shown = true; }
  if (shown) {
    const comps = [];
    const seen = new Set();
    for (const p of sel) {
      if (seen.has(p)) continue;
      const c = this.componentOf(p) || [p];
      c.forEach((q) => seen.add(q));
      comps.push(c);
    }
    return { scope: 'selected', comps };
  }
  return { scope: 'workspace', comps: sh.pieces() };
};

W.geoInfo = function () {
  const { scope, comps } = this.geoScope();
  // (cached while nothing changes)
  const sh = this.shell;
  const sig = `${scope}|${comps.map((c) => c.map((p) => `${p.id}:${sh.worldPoly(p).map((v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`).join(';')}`).join('/')).join('#')}`;
  if (this.geoCache && this.geoCache.sig === sig) return this.geoCache.out;
  let V = 0, E = 0, F = 0;
  for (const c of comps) { const g = this.geoOf(c); V += g.V; E += g.E; F += g.F; }
  let sym = null;
  if (comps.length === 1) sym = this.anim ? { text: 'worked out when it stops moving', name: '' } : this.symmetryOf(comps[0]);
  const out = { scope, objects: comps.length, faces: F, edges: E, vertices: V, symmetry: sym };
  if (!this.anim) this.geoCache = { sig, out };
  return out;
};

// ------------------------------------------------------------ face tags

const TAG_COLOR = '#1d1f2b';

// Which way is up for a tag on a face (shell frame): the table's up, in the
// face's plane; on a face lying level, away from you (the far side of the
// table). So tags read upright from in front of the table.
const tagUp = (n) => {
  let u = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y);
  if (u.lengthSq() < 0.06) u = new THREE.Vector3(0, 0, -1).addScaledVector(n, -n.z);
  return u.normalize();
};

W.setFaceTags = function (on) {
  this.faceTags = !!on;
  this.faceTagsRefresh();
  this.pvFaceTags();
  this.app.notify?.();
};

// Tags on the model: one per face, on both sides, moving with the face.
W.faceTagsRefresh = function () {
  if (!this.meshes || !this.labels) return;
  const on = !!this.faceTags && !this.clean;
  const sh = this.shell;
  for (const [p, m] of this.meshes) {
    const g = m.group;
    if (!g) continue;
    // (rebuilt when the face turns a fair way, so the tag stays upright)
    const n = on ? sh.worldNormal(p).normalize() : null;
    const want = on ? `P${p.no}|${[n.x, n.y, n.z].map((x) => Math.round(x * 3)).join(',')}` : '';
    if ((g.userData.faceTag || '') === want) continue;
    for (const o of g.children.filter((c) => c.userData && c.userData.faceTag)) g.remove(o);
    g.userData.faceTag = want;
    if (!want) continue;
    const inv = p.M.clone().invert();
    const up = tagUp(n).transformDirection(inv);
    up.addScaledVector(p.normal, -up.dot(p.normal)).normalize();
    const before = g.children.length;
    this.labels.place(g, `P${p.no}`, p.centroid.clone(), up, p.normal, this.faceTagSize(p.verts), TAG_COLOR);
    // (these are not the layer's own labels: it must not clear them)
    const made = g.children.slice(before);
    this.labels.items = this.labels.items.filter((x) => !made.includes(x));
    for (const o of made) { o.userData.faceTag = true; o.userData.label = false; o.renderOrder = 9; o.raycast = () => {}; }
  }
};

// A tag about a fifth of the face's size (never larger than on a full-size face).
W.faceTagSize = function (verts) {
  const c = verts.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(verts.length);
  const r = Math.min(...verts.map((v, i) => { const w = verts[(i + 1) % verts.length]; const d = w.clone().sub(v); const t = THREE.MathUtils.clamp(c.clone().sub(v).dot(d) / d.lengthSq(), 0, 1); return v.clone().addScaledVector(d, t).distanceTo(c); }));
  return Math.min(this.edgeLen * 0.26, r * 0.9);
};

const polyNormal = (w) => { const n = new THREE.Vector3(); for (let i = 0; i < w.length; i++) { const a = w[i], b = w[(i + 1) % w.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); } return n.normalize(); };

// The same tags on the preview: on its outer side (a net lying on the table:
// its top), so they read the right way round through the translucent faces.
W.pvFaceTags = function () {
  const g = this.pvGroup;
  if (!g) return;
  for (const o of g.children.filter((c) => c.userData && c.userData.faceTag)) { g.remove(o); o.geometry.dispose(); }
  if (!this.faceTags || !this.pvItems || !this.labels) return;
  for (const it of this.pvItems) {
    const all = it.polys.flat();
    const mid = all.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(Math.max(1, all.length));
    it.polys.forEach((w, j) => {
      const P = it.ids && this.shell.panelById.get(it.ids[j]);
      if (!P || w.length < 3) return;
      const c = w.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(w.length);
      const nrm = polyNormal(w);
      const flatUp = Math.abs(nrm.y) > 0.999 && it.kind === '2d';
      if (flatUp ? nrm.y < 0 : nrm.dot(c.clone().sub(mid)) < 0) nrm.negate();
      const up = tagUp(nrm);
      const mat = this.labels.material(`P${P.no}`, TAG_COLOR);
      const h = this.faceTagSize(w);
      const right = new THREE.Vector3().crossVectors(up, nrm).normalize();
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.matrixAutoUpdate = false;
      const at = c.clone().addScaledVector(nrm, this.edgeLen * 0.006);
      mesh.matrix.compose(at, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, nrm)), new THREE.Vector3(h * mat.userData.aspect, h, 1));
      mesh.renderOrder = 9; mesh.raycast = () => {};
      mesh.userData.faceTag = true; mesh.userData.ui = true;
      g.add(mesh);
    });
  }
};

const styles0 = W.refreshStyles;
W.refreshStyles = function () {
  const r = styles0.call(this);
  if (this.faceTags || this.faceTagsWere) { this.faceTagsRefresh(); this.faceTagsWere = !!this.faceTags; }
  return r;
};
const build0 = W.previewBuild;
W.previewBuild = function (items) {
  const r = build0.call(this, items);
  if (this.faceTags) this.pvFaceTags();
  return r;
};
