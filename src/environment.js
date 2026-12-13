import * as THREE from 'three';
import { THEMES, DEFAULT_THEME, grader, gradeRGB } from './themes.js';

// Surroundings, kept separate from the work surface: changing one never
// moves the other.
//
//  terrace - a quiet wooden terrace with a glass railing all round, looking
//            over layered mountain ridges in soft haze, and behind, open
//            onto a forested valley with a small waterfall far off (default)
//  studio  - the plain studio floor
//
// Themes (themes.js) recolour all of it: every colour below passes through
// the theme's grade (G) when the scenery is built, and the sky, haze, fog
// and lights are the theme's own. A new theme builds the scenery again.
//
// Everything here is generated in code (a few tens of thousands of
// triangles in a handful of draw calls, a few small textures) so it stays
// light on a standalone headset. Local frame: you
// stand at the origin looking toward -z, with the view ahead.

export const ENV_LABELS = { terrace: 'Mountain terrace', studio: 'Studio' };

// The theme being built (set by Environments.setTheme before each build).
let G = (hex) => hex;
let SKY = THEMES[DEFAULT_THEME].sky;
let HAZE = new THREE.Color(THEMES[DEFAULT_THEME].haze);
let BULBS = false;
const useTheme = (t) => {
  G = grader(t.grade);
  SKY = t.sky;
  HAZE = new THREE.Color(t.haze);
  BULBS = !!t.bulbs;
};

// Free what a built scenery holds (geometry, materials, their textures).
function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) { if (m.map) m.map.dispose(); m.dispose(); }
  });
}

export class Environments {
  constructor(app, hemi, themeKey = DEFAULT_THEME) {
    this.app = app;
    this.hemi = hemi;
    this.labels = ENV_LABELS;
    this.themeKey = THEMES[themeKey] ? themeKey : DEFAULT_THEME;
    this.theme = THEMES[this.themeKey];
    useTheme(this.theme);
    this.root = new THREE.Group();
    this.root.name = 'environment';
    this.studio = buildStudio();
    this.terrace = null;
    this.root.add(this.studio);
    this.envSun = new THREE.DirectionalLight('#fff1dc', 0.0);
    this.envSun.position.set(-40, 60, -80);
    this.root.add(this.envSun, this.envSun.target);
    this.current = null;
  }

  set(name) {
    if (!ENV_LABELS[name]) return;
    this.current = name;
    if (name === 'terrace' && !this.terrace) {
      this.terrace = buildTerrace();
      this.root.add(this.terrace);
    }
    this.studio.visible = name === 'studio';
    if (this.terrace) this.terrace.visible = name === 'terrace';
    const app = this.app, T = this.theme;
    if (name === 'terrace') {
      const L = T.terrace;
      this.hemi.color.set(L.hemi[0]);
      this.hemi.groundColor.set(L.hemi[1]);
      this.hemi.intensity = L.hemi[2];
      this.envSun.color.set(L.envSun[0]);
      this.envSun.intensity = L.envSun[1];
      app.scene.fog = new THREE.Fog(L.fog[0], L.fog[1], L.fog[2]);
    } else {
      const L = T.studio;
      this.hemi.color.set(L.hemi[0]);
      this.hemi.groundColor.set(L.hemi[1]);
      this.hemi.intensity = L.hemi[2];
      this.envSun.intensity = 0;
      app.scene.fog = null;
    }
    this.applyBackground();
  }

  // A new theme: the scenery is built again in its colours (the terrace only
  // if it has been built before), and the lights follow.
  setTheme(key) {
    if (!THEMES[key]) return;
    this.themeKey = key;
    this.theme = THEMES[key];
    useTheme(this.theme);
    this.root.remove(this.studio);
    disposeTree(this.studio);
    this.studio = buildStudio();
    this.root.add(this.studio);
    if (this.terrace) {
      this.root.remove(this.terrace);
      disposeTree(this.terrace);
      this.terrace = null;
    }
    if (this.current) this.set(this.current);
  }

  applyBackground() {
    const app = this.app;
    if (app.state.xr === 'immersive-ar') { app.scene.background = null; return; }
    app.scene.background = new THREE.Color(this.current === 'terrace' ? this.theme.terrace.bg : this.theme.studio.bg);
  }

  // Stand the viewer on the terrace at a world point, facing a direction.
  align(position, yaw) {
    this.root.position.set(position.x, 0, position.z);
    this.root.rotation.set(0, yaw, 0);
  }
}

// ----------------------------------------------------------------- studio

function buildStudio() {
  const g = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const line = gradeRGB(G, '80, 70, 55');
  x.fillStyle = G('#d6d0c3');
  x.fillRect(0, 0, 256, 256);
  x.strokeStyle = `rgba(${line}, 0.18)`;
  x.lineWidth = 3;
  x.strokeRect(0, 0, 256, 256);
  x.strokeStyle = `rgba(${line}, 0.07)`;
  x.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64, 256); x.stroke();
    x.beginPath(); x.moveTo(0, i * 64); x.lineTo(256, i * 64); x.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 12);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  return g;
}

// ---------------------------------------------------------------- terrace

function buildTerrace() {
  const g = new THREE.Group();
  g.name = 'terrace';
  g.add(buildSky(), buildMountains(), buildValley(), buildForestValley());

  // Deck: you stand near the back; the railing is about three metres ahead.
  const deckTex = makePlankTexture();
  deckTex.wrapS = deckTex.wrapT = THREE.RepeatWrapping;
  deckTex.repeat.set(3.5, 2.6);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(7, 5.4), new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.92 }));
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(0, 0, -0.6);
  deck.receiveShadow = true;
  g.add(deck);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(7.1, 0.3, 0.12), new THREE.MeshStandardMaterial({ color: G('#7d6a55'), roughness: 0.9 }));
  fascia.position.set(0, -0.15, -3.3);
  g.add(fascia);

  // Railing: dark posts, a wooden handrail and faint glass.
  const metal = new THREE.MeshStandardMaterial({ color: G('#3b404c'), roughness: 0.5, metalness: 0.4 });
  const rail = new THREE.MeshStandardMaterial({ color: G('#9a7652'), roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: G('#d6e6ee'), transparent: true, opacity: 0.14, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
  const railLine = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 1.1));
    const ang = Math.atan2(x1 - x0, z1 - z0);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.02, 0.05), metal);
      post.position.set(x0 + (x1 - x0) * t, 0.51, z0 + (z1 - z0) * t);
      g.add(post);
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.05, len + 0.05), rail);
    top.position.set((x0 + x1) / 2, 1.04, (z0 + z1) / 2);
    top.rotation.y = ang;
    g.add(top);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.86), glass);
    pane.position.set((x0 + x1) / 2, 0.52, (z0 + z1) / 2);
    pane.rotation.y = ang + Math.PI / 2;
    pane.renderOrder = 1;
    g.add(pane);
  };
  // The railing runs all round: the back is open too (no wall), onto the
  // forested valley behind, so nothing opaque stands between you and the
  // table from any side.
  railLine(-3.45, -3.2, 3.45, -3.2);
  railLine(-3.45, -3.2, -3.45, 2.05);
  railLine(3.45, -3.2, 3.45, 2.05);
  railLine(-3.45, 2.05, 3.45, 2.05);
  const fasciaBack = fascia.clone();
  fasciaBack.position.set(0, -0.15, 2.1);
  g.add(fasciaBack);

  // Planters at the front corners.
  const concrete = new THREE.MeshStandardMaterial({ color: G('#8d8f93'), roughness: 0.95 });
  const leaf = new THREE.MeshStandardMaterial({ color: G('#6c8a57'), roughness: 0.9, flatShading: true });
  for (const x of [-2.9, 2.9]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.55), concrete);
    box.position.set(x, 0.225, -2.7);
    g.add(box);
    for (const [dx, dy, dz, r] of [[0, 0.62, 0, 0.26], [0.12, 0.78, 0.05, 0.18], [-0.1, 0.72, -0.08, 0.2]]) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leaf);
      b.position.set(x + dx, dy, -2.7 + dz);
      g.add(b);
    }
  }
  // Dusk: a string of small warm lights along the handrails (one draw call).
  if (BULBS) g.add(buildBulbs([[-3.45, -3.2, 3.45, -3.2], [-3.45, -3.2, -3.45, 2.05], [3.45, -3.2, 3.45, 2.05], [-3.45, 2.05, 3.45, 2.05]]));
  return g;
}

function buildBulbs(lines) {
  const at = [];
  for (const [x0, z0, x1, z1] of lines) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 0.32);
    for (let i = 0; i <= n; i++) {
      const t = i / n, sag = 0.05 * Math.sin(((i % 3) / 3) * Math.PI);
      at.push([x0 + (x1 - x0) * t, 0.985 - sag, z0 + (z1 - z0) * t]);
    }
  }
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.014, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd796', fog: false }), at.length);
  bulbs.name = 'terrace-bulbs';
  const m = new THREE.Matrix4();
  at.forEach((p, i) => { m.makeTranslation(p[0], p[1], p[2]); bulbs.setMatrixAt(i, m); });
  bulbs.instanceMatrix.needsUpdate = true;
  bulbs.raycast = () => {};   // (scenery: never picked)
  return bulbs;
}

function buildSky() {
  const geo = new THREE.SphereGeometry(3200, 32, 16);
  const col = [];
  const [top, mid, hor, low] = SKY.map((c) => new THREE.Color(c));
  const p = geo.attributes.position;
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 3200;
    if (y > 0.35) c.copy(mid).lerp(top, Math.min(1, (y - 0.35) / 0.65));
    else if (y > 0) c.copy(hor).lerp(mid, y / 0.35);
    else c.copy(hor).lerp(low, Math.min(1, -y / 0.2));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10;
  return sky;
}

// Ridges as strips on arcs ahead of you; farther ones are paler and taller.
function buildMountains() {
  const g = new THREE.Group();
  const layers = [
    { r: 280, base: -20, amp: 70, color: '#5c6f80', seed: 1.3, freq: 5.0 },
    { r: 560, base: 0, amp: 150, color: '#7a8da2', seed: 4.1, freq: 4.0 },
    { r: 950, base: 40, amp: 280, color: '#9aaabc', seed: 7.7, freq: 3.2 },
    { r: 1600, base: 120, amp: 470, color: '#bccad6', seed: 2.9, freq: 2.6, snow: 0.72 },
  ];
  for (const L of layers) {
    const seg = 180;
    const a0 = -2.2, a1 = 2.2;
    const pos = [], col = [], idx = [];
    const base = new THREE.Color(G(L.color)), snow = new THREE.Color(G('#f1f4f6'));
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * i / seg;
      const h = L.base + L.amp * ridge(a * L.freq + L.seed);
      const x = L.r * Math.sin(a), z = -L.r * Math.cos(a);
      pos.push(x, -90, z, x, h, z);
      const top = L.snow && (h - L.base) / L.amp > L.snow ? snow : base;
      col.push(base.r, base.g, base.b, top.r, top.g, top.b);
      if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  }
  return g;
}

function buildValley() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000), new THREE.MeshBasicMaterial({ color: G('#8d9b80') }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = -90;
  return m;
}

// ------------------------------------------------- the valley behind
//
// Behind the terrace (+z) the view opens onto a valley: forested slopes on
// both sides, a pale river on its floor and, at its head about 800 m away,
// a small waterfall. Colours are soft and hazy (light sage, blue-grey) so
// panels, edges and fold lines in front of it stay easy to read.

const FLOOR = -85;
const HEAD = 790;   // the cliff at the valley's head (a ramp from HEAD - 10 to HEAD + 10)
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const valleyAxis = (z) => 70 * Math.sin(z / 230) * smooth(0, 220, z);
const lumpy = (x, z) => 0.5 * Math.sin(x * 0.011 + Math.sin(z * 0.007) * 2.1) + 0.3 * Math.sin(z * 0.017 + x * 0.006 + 1.3) + 0.2 * Math.sin((x + z) * 0.031 + 0.7);
function valleyHeight(x, z) {
  const u = Math.abs(x - valleyAxis(z));
  const wall = 215 * Math.pow(smooth(28, 430, u), 1.25);
  const lumps = 26 * lumpy(x, z) * smooth(40, 120, u);
  // a cliff across the valley floor only (where the waterfall drops); up the sides it eases into slopes
  const w = 10 + Math.max(0, u - 40) * 1.8;
  const head = 100 * smooth(HEAD - w, HEAD + w, z) + 150 * smooth(HEAD + 40, 1350, z) * (0.6 + 0.4 * lumpy(x * 0.7, z * 0.7));
  const h = Math.max(wall + lumps, head + lumps * 0.5);
  // near the terrace everything falls away to the valley floor below it
  return FLOOR + h * smooth(60, 240, Math.hypot(x, z));
}
// A small seeded random generator, so the forest is the same every time.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hazed = (c, d, max = 0.8, min = 0.18) => c.clone().lerp(HAZE, min + (max - min) * smooth(120, 1700, d));

function buildForestValley() {
  const g = new THREE.Group();
  g.name = 'forest-valley';
  // Ground: a height field from just behind the terrace to the far ridges
  // (rows every 20 m, so the cliff at the head is one steep row).
  const x0 = -1000, x1 = 1000, z0 = 20, z1 = 1520, nx = 70, nz = 75;
  const pos = [], col = [], idx = [];
  const floorC = new THREE.Color(G('#b0bd9f')), forestC = new THREE.Color(G('#8fa585')), highC = new THREE.Color(G('#a9b3a2')), rockC = new THREE.Color(G('#a3a69c'));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, z = z0 + (z1 - z0) * j / nz;
    const h = valleyHeight(x, z);
    pos.push(x, h, z);
    const t = (h - FLOOR) / 230;
    const steep = Math.abs(valleyHeight(x, z + 10) - valleyHeight(x, z - 10)) / 20;
    const c = (t < 0.04 ? floorC.clone().lerp(forestC, t / 0.04) : forestC.clone().lerp(highC, smooth(0.35, 0.8, t))).lerp(rockC, smooth(1.2, 3, steep));
    const k = hazed(c, Math.hypot(x, z));
    col.push(k.r, k.g, k.b);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  ground.name = 'valley-ground';
  g.add(ground);

  // Forest: simple cones on the slopes, one draw call.
  const rnd = seeded(20261208);
  const tones = ['#7f987b', '#89a184', '#93aa8c', '#829c7f'].map((c) => new THREE.Color(G(c)));
  const trees = [];
  for (let n = 0; n < 9000 && trees.length < 1500; n++) {
    const z = 120 + rnd() * 1000, x = (rnd() * 2 - 1) * 720;
    const d = Math.hypot(x, z), u = Math.abs(x - valleyAxis(z)), h = valleyHeight(x, z);
    if (d < 240 || u < 26 || h > FLOOR + 175) continue;
    if (Math.abs(z - HEAD) < 30 && u < 60) continue;   // (the cliff stays bare)
    const steep = Math.abs(valleyHeight(x, z + 8) - valleyHeight(x, z - 8)) / 16 + Math.abs(valleyHeight(x + 8, z) - valleyHeight(x - 8, z)) / 16;
    if (steep > 1.6) continue;
    trees.push({ x, z, h, d, s: 9 + rnd() * 9, w: 0.28 + rnd() * 0.1, c: tones[Math.floor(rnd() * tones.length)] });
  }
  const cone = new THREE.ConeGeometry(1, 1, 7, 1).translate(0, 0.5, 0);
  const forest = new THREE.InstancedMesh(cone, new THREE.MeshLambertMaterial({ flatShading: true }), trees.length);
  forest.name = 'valley-forest';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  trees.forEach((t, i) => {
    q.setFromAxisAngle(up, rnd() * Math.PI * 2);
    m.compose(new THREE.Vector3(t.x, t.h - 1, t.z), q, new THREE.Vector3(t.s * t.w, t.s, t.s * t.w));
    forest.setMatrixAt(i, m);
    forest.setColorAt(i, hazed(t.c, t.d, 0.75, 0.28));
  });
  forest.instanceMatrix.needsUpdate = true;
  if (forest.instanceColor) forest.instanceColor.needsUpdate = true;
  g.add(forest);

  // The river on the valley floor, up to a pool under the waterfall.
  const rp = [], ri = [];
  const zs = []; for (let z = 200; z <= HEAD - 12; z += 12) zs.push(z);
  zs.forEach((z, k) => {
    const x = valleyAxis(z), w = 3.5 + 2 * smooth(200, HEAD, z);
    const dx = valleyAxis(z + 1) - valleyAxis(z - 1), L = Math.hypot(dx, 2);
    const nxr = 2 / L, nzr = -dx / L;   // across the river
    rp.push(x - nxr * w, FLOOR + 0.6, z - nzr * w, x + nxr * w, FLOOR + 0.6, z + nzr * w);
    if (k < zs.length - 1) { const a = k * 2; ri.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  });
  const rgeo = new THREE.BufferGeometry();
  rgeo.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
  rgeo.setIndex(ri);
  const water = new THREE.MeshBasicMaterial({ color: G('#c6d5d8') });
  const river = new THREE.Mesh(rgeo, water);
  river.name = 'valley-river';
  g.add(river);

  // The waterfall: a narrow veil of falling water down the cliff at the
  // head of the valley, with a little mist and a pool at its foot.
  const wx = valleyAxis(HEAD - 11), top = valleyHeight(wx, HEAD + 12), fall = top - FLOOR;
  const veilTex = makeWaterTexture();
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(8, fall), new THREE.MeshBasicMaterial({ map: veilTex, color: G('#f3f6f6'), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  veil.name = 'waterfall';
  veil.position.set(wx, FLOOR + fall / 2, HEAD - 11.5);
  veil.rotation.y = Math.PI;
  veil.renderOrder = 2;
  // (the water runs down: a slow scroll of the texture, nothing else per frame)
  veil.onBeforeRender = () => { veilTex.offset.y = ((typeof performance !== 'undefined' ? performance.now() : 0) / 1000 * 0.32) % 1; };
  g.add(veil);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(13, 24), water);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(wx, FLOOR + 0.7, HEAD - 20);
  g.add(pool);
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMistTexture(), color: G('#ffffff'), transparent: true, opacity: 0.7, depthWrite: false }));
  mist.position.set(wx, FLOOR + 7, HEAD - 16);
  mist.scale.set(34, 18, 1);
  mist.renderOrder = 3;
  mist.raycast = () => {};   // (scenery: never picked)
  g.add(mist);

  // Far ridges closing the valley, pale in the haze.
  g.add(ridgeArc([
    { r: 1650, base: 60, amp: 260, color: '#afbcc4', seed: 5.2, freq: 3.4 },
    { r: 2300, base: 150, amp: 420, color: '#c4ced4', seed: 8.6, freq: 2.8, snow: 0.75 },
  ], 1.7, Math.PI * 2 - 1.7));
  return g;
}

// Ridge strips on an arc (angles measured from straight ahead, -z).
function ridgeArc(layers, a0, a1) {
  const g = new THREE.Group();
  for (const L of layers) {
    const seg = 120;
    const pos = [], col = [], idx = [];
    const base = new THREE.Color(G(L.color)), snow = new THREE.Color(G('#f1f4f6'));
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * i / seg;
      const h = L.base + L.amp * ridge(a * L.freq + L.seed);
      const x = L.r * Math.sin(a), z = -L.r * Math.cos(a);
      pos.push(x, -90, z, x, h, z);
      const top = L.snow && (h - L.base) / L.amp > L.snow ? snow : base;
      col.push(base.r, base.g, base.b, top.r, top.g, top.b);
      if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  }
  return g;
}

function makeWaterTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 64, 256);
  const rnd = seeded(7);
  for (let k = 0; k < 46; k++) {
    const px = 4 + rnd() * 56, w = 1 + rnd() * 2.5;
    const edge = Math.min(px, 64 - px) / 32;   // thinner at the sides
    let y = rnd() * 256;
    for (let s = 0; s < 3; s++) {
      const len = 30 + rnd() * 90;
      x.fillStyle = `rgba(255, 255, 255, ${(0.35 + rnd() * 0.55) * (0.4 + 0.6 * edge)})`;
      x.fillRect(px, y, w, len);
      if (y + len > 256) x.fillRect(px, y - 256, w, len);
      y = (y + len + 10 + rnd() * 40) % 256;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1.6);
  return t;
}

function makeMistTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
  grd.addColorStop(0.5, 'rgba(255, 255, 255, 0.35)');
  grd.addColorStop(1, 'rgba(255, 255, 255, 0)');
  x.fillStyle = grd;
  x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Smooth ridge profile in [0, 1].
function ridge(x) {
  let v = 0, amp = 0.55, f = 1;
  for (let o = 0; o < 4; o++) {
    v += amp * (0.5 + 0.5 * Math.sin(x * f + Math.sin(x * f * 0.37 + o) * 1.7));
    f *= 2.1;
    amp *= 0.45;
  }
  return Math.min(1, Math.max(0, (v - 0.25) / 0.75));
}

function makePlankTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = G('#a58c70');
  x.fillRect(0, 0, 512, 512);
  const rows = 8;
  const grain = gradeRGB(G, '70, 50, 30'), joint = gradeRGB(G, '50, 35, 20');
  for (let r = 0; r < rows; r++) {
    const y = (r * 512) / rows;
    const shade = 0.9 + ((r * 37) % 10) / 50;
    x.fillStyle = `rgb(${gradeRGB(G, `${Math.round(165 * shade)}, ${Math.round(140 * shade)}, ${Math.round(112 * shade)}`)})`;
    x.fillRect(0, y + 2, 512, 512 / rows - 4);
    x.strokeStyle = `rgba(${grain}, 0.10)`;
    for (let k = 0; k < 6; k++) {
      x.beginPath();
      const yy = y + 8 + k * 9;
      x.moveTo(0, yy);
      x.bezierCurveTo(170, yy + 3, 340, yy - 3, 512, yy + 1);
      x.stroke();
    }
    x.fillStyle = `rgba(${joint}, 0.35)`;
    const jx = ((r * 197) % 400) + 50;
    x.fillRect(jx, y + 2, 2, 512 / rows - 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
