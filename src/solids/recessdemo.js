import * as THREE from 'three';

// Solids for trying Recess, built here from their corner coordinates alone
// (not with Recess), as a file from another program would bring them: a
// truncated cube, a cube with one bevelled edge and a box with a pocket.
// Sizes in metres; each is returned as polygons in outward order, and as the
// text of an OBJ file in millimetres.

const v = (x, y, z) => new THREE.Vector3(x, y, z);

// Turn the polygons of a closed surface so that each edge runs one way in
// one face and the other way in the next, all facing out.
export function orientClosed(polys) {
  const key = (p) => `${p.x.toFixed(7)},${p.y.toFixed(7)},${p.z.toFixed(7)}`;
  const ids = polys.map((p) => p.map(key));
  const edgeFaces = new Map();
  ids.forEach((loop, f) => loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length];
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!edgeFaces.has(k)) edgeFaces.set(k, []);
    edgeFaces.get(k).push(f);
  }));
  const dirOf = (f, a, b) => { const L = ids[f]; const i = L.indexOf(a); return L[(i + 1) % L.length] === b ? 1 : -1; };
  const flip = new Array(polys.length).fill(null);
  flip[0] = false;
  const queue = [0];
  while (queue.length) {
    const f = queue.shift();
    const L = ids[f];
    for (let i = 0; i < L.length; i++) {
      const a = L[i], b = L[(i + 1) % L.length];
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      for (const g of edgeFaces.get(k)) {
        if (g === f || flip[g] !== null) continue;
        // f runs a->b (after its own flip); g must run b->a after its flip
        const df = flip[f] ? -1 : 1, dg = dirOf(g, a, b);
        flip[g] = dg === df;
        queue.push(g);
      }
    }
  }
  const out = polys.map((p, f) => (flip[f] ? p.slice().reverse() : p.slice()));
  let vol = 0;
  for (const p of out) for (let i = 1; i + 1 < p.length; i++) vol += p[0].dot(new THREE.Vector3().crossVectors(p[i], p[i + 1]));
  return vol < 0 ? out.map((p) => p.slice().reverse()) : out;
}

// A cube of edge E with every corner cut off s along each of its edges:
// six octagons and eight triangles.
export function truncatedCube(E = 0.12, s = 0.03) {
  const a = E / 2;
  const polys = [];
  for (const ax of [0, 1, 2]) for (const sg of [-1, 1]) {
    // the octagon on the face where coordinate ax = sg*a
    const u = (ax + 1) % 3, w = (ax + 2) % 3;
    const ring = [[-a + s, -a], [a - s, -a], [a, -a + s], [a, a - s], [a - s, a], [-a + s, a], [-a, a - s], [-a, -a + s]];
    polys.push(ring.map(([p, q]) => { const c = [0, 0, 0]; c[ax] = sg * a; c[u] = p; c[w] = q; return v(...c); }));
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    polys.push([v(sx * (a - s), sy * a, sz * a), v(sx * a, sy * (a - s), sz * a), v(sx * a, sy * a, sz * (a - s))]);
  }
  return orientClosed(polys);
}

// A cube of edge E whose edge between the top and the front is bevelled,
// s back along both faces.
export function bevelledCube(E = 0.12, s = 0.03) {
  const a = E / 2;
  const polys = [
    [v(-a, -a, -a), v(a, -a, -a), v(a, -a, a), v(-a, -a, a)], // bottom
    [v(-a, -a, -a), v(a, -a, -a), v(a, a, -a), v(-a, a, -a)], // back
    [v(-a, a, -a), v(a, a, -a), v(a, a, a - s), v(-a, a, a - s)], // top
    [v(-a, -a, a), v(a, -a, a), v(a, a - s, a), v(-a, a - s, a)], // front
    [v(-a, a, a - s), v(a, a, a - s), v(a, a - s, a), v(-a, a - s, a)], // bevel
    [v(-a, -a, -a), v(-a, a, -a), v(-a, a, a - s), v(-a, a - s, a), v(-a, -a, a)], // left
    [v(a, -a, -a), v(a, a, -a), v(a, a, a - s), v(a, a - s, a), v(a, -a, a)], // right
  ];
  return orientClosed(polys);
}

// A box W wide and deep and H high with a square pocket P across and D deep
// in its top. Its top is four trapezoids round the pocket.
export function pocketBox(Wd = 0.12, H = 0.08, P = 0.06, D = 0.03) {
  const a = Wd / 2, b = H / 2, p = P / 2, f = b - D;
  const polys = [
    [v(-a, -b, -a), v(a, -b, -a), v(a, -b, a), v(-a, -b, a)],
    [v(-a, -b, -a), v(a, -b, -a), v(a, b, -a), v(-a, b, -a)],
    [v(-a, -b, a), v(a, -b, a), v(a, b, a), v(-a, b, a)],
    [v(-a, -b, -a), v(-a, -b, a), v(-a, b, a), v(-a, b, -a)],
    [v(a, -b, -a), v(a, -b, a), v(a, b, a), v(a, b, -a)],
    [v(-a, b, a), v(a, b, a), v(p, b, p), v(-p, b, p)],
    [v(a, b, a), v(a, b, -a), v(p, b, -p), v(p, b, p)],
    [v(a, b, -a), v(-a, b, -a), v(-p, b, -p), v(p, b, -p)],
    [v(-a, b, -a), v(-a, b, a), v(-p, b, p), v(-p, b, -p)],
    [v(-p, b, p), v(p, b, p), v(p, f, p), v(-p, f, p)],
    [v(p, b, p), v(p, b, -p), v(p, f, -p), v(p, f, p)],
    [v(p, b, -p), v(-p, b, -p), v(-p, f, -p), v(p, f, -p)],
    [v(-p, b, -p), v(-p, b, p), v(-p, f, p), v(-p, f, -p)],
    [v(-p, f, -p), v(p, f, -p), v(p, f, p), v(-p, f, p)], // floor
  ];
  return orientClosed(polys);
}

// OBJ text (millimetres) for polygons in metres.
export function objText(polys, name = 'solid') {
  const pts = [], idx = new Map();
  const id = (p) => {
    const k = `${(p.x * 1000).toFixed(4)} ${(p.y * 1000).toFixed(4)} ${(p.z * 1000).toFixed(4)}`;
    if (!idx.has(k)) { pts.push(k); idx.set(k, pts.length); }
    return idx.get(k);
  };
  const faces = polys.map((p) => `f ${p.map(id).join(' ')}`);
  return [`# ${name}`, '# units: millimetres', ...pts.map((k) => `v ${k}`), ...faces, ''].join('\n');
}
