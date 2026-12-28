// Texture swatches, drawn in the app (no files to fetch): cotton, leather,
// handmade paper, faux fur and elephant skin as seamless repeating tiles,
// and two test prints: a large asymmetrical flower (one picture, a leaf on
// its right) and stripes of different widths and colours (repeating).
//
// Each is a canvas; the same swatch always draws the same pixels, so it is
// kept once by the texture store (its id is a checksum of the file).

const TAU = Math.PI * 2;

// A small seeded random source.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Value noise that repeats every `p` cells (so a tile repeats seamlessly).
function periodicNoise(p, seed) {
  const r = rng(seed);
  const g = Array.from({ length: p * p }, () => r());
  const at = (i, j) => g[((j % p) + p) % p * p + (((i % p) + p) % p)];
  const sm = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = sm(x - i), fy = sm(y - j);
    const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}
// Several octaves of it, still periodic over the tile (0..1).
function fbm(seed, base = 4, oct = 4) {
  const ns = Array.from({ length: oct }, (_, k) => periodicNoise(base << k, seed + k * 101));
  return (u, v) => { let s = 0, a = 0.5, n = 0; for (let k = 0; k < oct; k++) { s += a * ns[k](u * (base << k), v * (base << k)); n += a; a *= 0.5; } return s / n; };
}

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const mix = (a, b, t) => a + (b - a) * t;

// Fill a tile pixel by pixel from f(u, v) -> [r, g, b].
function pixels(size, f) {
  const c = canvas(size, size);
  const cx = c.getContext('2d');
  const im = cx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b] = f(x / size, y / size);
    const k = (y * size + x) * 4;
    im.data[k] = r; im.data[k + 1] = g; im.data[k + 2] = b; im.data[k + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return c;
}

function cotton(size = 256) {
  const n = fbm(11, 8, 3);
  const threads = 48;
  return pixels(size, (u, v) => {
    const wu = 0.5 + 0.5 * Math.cos(u * threads * TAU), wv = 0.5 + 0.5 * Math.cos(v * threads * TAU);
    // (over-under: warp and weft take turns on top)
    const top = ((Math.floor(u * threads) + Math.floor(v * threads)) & 1) ? wu : wv;
    const k = 0.84 + 0.1 * top + 0.08 * (n(u, v) - 0.5);
    return [238 * k, 232 * k, 220 * k];
  });
}

function leather(size = 256) {
  const n = fbm(23, 6, 4), m = fbm(29, 24, 2);
  // pebbled grain: distance to periodic cell points
  const r = rng(5), pts = Array.from({ length: 90 }, () => [r(), r()]);
  return pixels(size, (u, v) => {
    let d1 = 9, d2 = 9;
    for (const [px, py] of pts) {
      let dx = Math.abs(u - px), dy = Math.abs(v - py);
      dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
      const d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const crease = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) * 26);
    const k = 0.62 + 0.28 * crease + 0.18 * (n(u, v) - 0.5) + 0.06 * (m(u, v) - 0.5);
    return [146 * k, 88 * k, 52 * k];
  });
}

function handmadePaper(size = 256) {
  const n = fbm(37, 5, 4), s = fbm(41, 64, 1);
  const c = pixels(size, (u, v) => {
    const k = 0.93 + 0.07 * (n(u, v) - 0.5) - (s(u, v) > 0.82 ? 0.08 : 0);
    return [240 * k, 231 * k, 210 * k];
  });
  // fibres: short curved strands, drawn wrapped round the tile's edges
  const cx = c.getContext('2d');
  const r = rng(43);
  for (let i = 0; i < 120; i++) {
    const x = r() * size, y = r() * size, a = r() * TAU, l = size * (0.04 + r() * 0.1), bend = (r() - 0.5) * 0.9;
    cx.strokeStyle = r() < 0.7 ? `rgba(170, 150, 118, ${0.25 + r() * 0.3})` : `rgba(120, 140, 110, ${0.2 + r() * 0.25})`;
    cx.lineWidth = 0.6 + r() * 0.9;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      cx.beginPath();
      cx.moveTo(x + ox, y + oy);
      cx.quadraticCurveTo(x + ox + Math.cos(a + bend) * l * 0.6, y + oy + Math.sin(a + bend) * l * 0.6, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      cx.stroke();
    }
  }
  return c;
}

function fauxFur(size = 256) {
  const n = fbm(53, 4, 3);
  const c = pixels(size, (u, v) => { const k = 0.55 + 0.3 * n(u, v); return [196 * k, 160 * k, 118 * k]; });
  const cx = c.getContext('2d');
  const r = rng(59);
  cx.lineCap = 'round';
  for (let i = 0; i < 2600; i++) {
    const x = r() * size, y = r() * size;
    const a = Math.PI * 0.5 + (n(x / size, y / size) - 0.5) * 1.6 + (r() - 0.5) * 0.5;
    const l = size * (0.035 + r() * 0.05);
    const t = 0.55 + r() * 0.6;
    cx.strokeStyle = `rgba(${Math.round(mix(110, 250, t * 0.8))}, ${Math.round(mix(80, 222, t * 0.8))}, ${Math.round(mix(52, 180, t * 0.8))}, ${0.35 + r() * 0.4})`;
    cx.lineWidth = 0.7 + r() * 1.1;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      cx.beginPath();
      cx.moveTo(x + ox, y + oy);
      cx.quadraticCurveTo(x + ox + Math.cos(a - 0.3) * l * 0.5, y + oy + Math.sin(a - 0.3) * l * 0.5, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      cx.stroke();
    }
  }
  return c;
}

function elephantSkin(size = 256) {
  const n = fbm(61, 6, 4), w = fbm(67, 3, 3);
  const r = rng(71), pts = Array.from({ length: 34 }, () => [r(), r()]);
  return pixels(size, (u, v) => {
    // (cells warped a little, so the cracks wander)
    const uu = u + 0.03 * (w(u, v) - 0.5), vv = v + 0.03 * (w(v, u) - 0.5);
    let d1 = 9, d2 = 9;
    for (const [px, py] of pts) {
      let dx = Math.abs(uu - px), dy = Math.abs(vv - py);
      dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const crack = Math.min(1, (d2 - d1) * 30);
    const fine = Math.min(1, Math.abs(Math.sin((u * 3 + n(u, v) * 2) * TAU * 6)) * 3);
    const k = 0.42 + 0.36 * crack * (0.75 + 0.25 * fine) + 0.16 * (n(u, v) - 0.5);
    return [150 * k + 18, 146 * k + 18, 140 * k + 20];
  });
}

function stripes(size = 256) {
  const c = canvas(size, size);
  const cx = c.getContext('2d');
  // (widths and colours differ, so the direction and any turn show at once)
  const bands = [['#1f3a8a', 0.26], ['#f6f1e4', 0.12], ['#d6452f', 0.16], ['#f6f1e4', 0.06], ['#f0b33c', 0.08], ['#f6f1e4', 0.12], ['#2f8f6b', 0.2]];
  let x = 0;
  for (const [col, wd] of bands) { cx.fillStyle = col; cx.fillRect(Math.round(x * size), 0, Math.ceil(wd * size) + 1, size); x += wd; }
  return c;
}

// A large asymmetrical flower: a coral bloom left of centre, its stem
// curving down, one large leaf to its RIGHT and a bud to its upper left, on
// a cream ground (one picture, 2:1, not repeated).
function flower(w = 2048, h = 1024) {
  const c = canvas(w, h);
  const cx = c.getContext('2d');
  const g = cx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#f8f1e2'); g.addColorStop(1, '#efe3cc');
  cx.fillStyle = g; cx.fillRect(0, 0, w, h);
  // a faint dotted ground
  const r = rng(83);
  cx.fillStyle = 'rgba(196, 164, 120, 0.18)';
  for (let i = 0; i < 900; i++) { cx.beginPath(); cx.arc(r() * w, r() * h, 2 + r() * 3, 0, TAU); cx.fill(); }
  const fx = w * 0.42, fy = h * 0.42, R = h * 0.27;
  // stem
  cx.strokeStyle = '#3f7a3a'; cx.lineWidth = h * 0.028; cx.lineCap = 'round';
  cx.beginPath(); cx.moveTo(fx, fy + R * 0.4); cx.bezierCurveTo(fx + w * 0.02, h * 0.75, fx + w * 0.08, h * 0.88, fx + w * 0.16, h * 1.02); cx.stroke();
  // the leaf, to the right of the bloom
  const leaf = (x0, y0, len, ang, wid, col, vein) => {
    cx.save(); cx.translate(x0, y0); cx.rotate(ang);
    cx.fillStyle = col;
    cx.beginPath(); cx.moveTo(0, 0); cx.bezierCurveTo(len * 0.3, -wid, len * 0.75, -wid * 0.9, len, 0); cx.bezierCurveTo(len * 0.75, wid * 0.7, len * 0.3, wid * 0.8, 0, 0); cx.fill();
    cx.strokeStyle = vein; cx.lineWidth = h * 0.008;
    cx.beginPath(); cx.moveTo(0, 0); cx.quadraticCurveTo(len * 0.5, -wid * 0.08, len * 0.97, 0); cx.stroke();
    cx.lineWidth = h * 0.004;
    for (let k = 1; k < 7; k++) { const t = k / 7; cx.beginPath(); cx.moveTo(len * t, -wid * 0.04); cx.lineTo(len * (t + 0.08), -wid * 0.55 * Math.sin(Math.PI * t)); cx.moveTo(len * t, 0); cx.lineTo(len * (t + 0.08), wid * 0.45 * Math.sin(Math.PI * t)); cx.stroke(); }
    cx.restore();
  };
  leaf(fx + w * 0.035, h * 0.72, w * 0.36, -0.42, h * 0.16, '#4f9a45', '#2e6a2c');
  // a small leaf low on the left
  leaf(fx + w * 0.012, h * 0.82, w * 0.12, Math.PI + 0.55, h * 0.06, '#5ea653', '#356f30');
  // the bud, upper left
  cx.strokeStyle = '#3f7a3a'; cx.lineWidth = h * 0.014;
  cx.beginPath(); cx.moveTo(fx - R * 0.3, fy - R * 0.2); cx.quadraticCurveTo(fx - w * 0.12, fy - h * 0.2, fx - w * 0.17, fy - h * 0.3); cx.stroke();
  cx.fillStyle = '#e0614a';
  cx.beginPath(); cx.ellipse(fx - w * 0.175, fy - h * 0.33, h * 0.04, h * 0.065, -0.5, 0, TAU); cx.fill();
  cx.fillStyle = '#4f9a45';
  cx.beginPath(); cx.ellipse(fx - w * 0.168, fy - h * 0.29, h * 0.03, h * 0.02, -0.5, 0, TAU); cx.fill();
  // the bloom: two rings of petals, larger toward the lower right
  const petals = (n, rad, len, wid, col, edge, rot) => {
    for (let k = 0; k < n; k++) {
      const a = rot + (k / n) * TAU;
      const big = 1 + 0.22 * Math.cos(a - 0.6);
      cx.save(); cx.translate(fx + Math.cos(a) * rad, fy + Math.sin(a) * rad); cx.rotate(a);
      cx.fillStyle = col; cx.strokeStyle = edge; cx.lineWidth = h * 0.005;
      cx.beginPath(); cx.moveTo(0, 0); cx.bezierCurveTo(len * big * 0.35, -wid, len * big, -wid * 0.75, len * big, 0); cx.bezierCurveTo(len * big, wid * 0.75, len * big * 0.35, wid, 0, 0); cx.fill(); cx.stroke();
      cx.restore();
    }
  };
  petals(7, R * 0.1, R * 1.05, R * 0.42, '#ee7a5f', '#b8432f', 0.2);
  petals(7, R * 0.05, R * 0.72, R * 0.3, '#f49a80', '#c4523b', 0.65);
  const cg = cx.createRadialGradient(fx, fy, 0, fx, fy, R * 0.3);
  cg.addColorStop(0, '#ffd45e'); cg.addColorStop(1, '#d98b22');
  cx.fillStyle = cg; cx.beginPath(); cx.arc(fx, fy, R * 0.28, 0, TAU); cx.fill();
  cx.fillStyle = 'rgba(120, 60, 10, 0.55)';
  for (let k = 0; k < 40; k++) { const a = k * 2.4, d = Math.sqrt(k / 40) * R * 0.24; cx.beginPath(); cx.arc(fx + Math.cos(a) * d, fy + Math.sin(a) * d, h * 0.006, 0, TAU); cx.fill(); }
  return c;
}

// The swatches: key, name, kind ('repeat' tiles with a repeat size in mm,
// or one 'print'), and how each is drawn.
export const SWATCHES = [
  { key: 'cotton', name: 'Cotton', repeat: true, mm: 30, draw: () => cotton() },
  { key: 'leather', name: 'Leather', repeat: true, mm: 40, draw: () => leather() },
  { key: 'paper', name: 'Handmade paper', repeat: true, mm: 60, draw: () => handmadePaper() },
  { key: 'fur', name: 'Faux fur', repeat: true, mm: 35, draw: () => fauxFur() },
  { key: 'elephant', name: 'Elephant skin', repeat: true, mm: 70, draw: () => elephantSkin() },
  { key: 'flower', name: 'Flower print', repeat: false, draw: () => flower() },
  { key: 'stripes', name: 'Stripes', repeat: true, mm: 45, draw: () => stripes() },
];

const cache = new Map();
// The swatch's picture (drawn once).
export function swatchCanvas(key) {
  if (cache.has(key)) return cache.get(key);
  const s = SWATCHES.find((x) => x.key === key);
  const c = s ? s.draw() : null;
  cache.set(key, c);
  return c;
}

// A small square picture of it for the choices.
export function swatchThumb(key, px = 96) {
  const src = swatchCanvas(key);
  if (!src) return '';
  const c = canvas(px, px);
  const cx = c.getContext('2d');
  const s = SWATCHES.find((x) => x.key === key);
  if (s.repeat) { const k = px / src.width * 1.6; cx.save(); cx.scale(k, k); cx.fillStyle = cx.createPattern(src, 'repeat'); cx.fillRect(0, 0, px / k, px / k); cx.restore(); }
  else { const h = src.height, sw = h; cx.drawImage(src, src.width * 0.42 - sw * 0.5, 0, sw, h, 0, 0, px, px); }
  return c.toDataURL('image/png');
}

// The tile repeated `nx` × `ny` times, each `px` pixels across.
export function tiled(key, nx, ny, px) {
  const src = swatchCanvas(key);
  const c = canvas(Math.max(1, Math.round(nx * px)), Math.max(1, Math.round(ny * px)));
  const cx = c.getContext('2d');
  cx.imageSmoothingQuality = 'high';
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) cx.drawImage(src, Math.round(i * px), Math.round(j * px), Math.round((i + 1) * px) - Math.round(i * px), Math.round((j + 1) * px) - Math.round(j * px));
  return c;
}
