import * as THREE from 'three';

// Themes: one look for the whole scene. Each sets
//  - a colour grade for the surroundings (every colour the terrace and the
//    studio are built from passes through it), with its own sky, haze, fog
//    and lights;
//  - the table, its legs and the cutting mat;
//  - a subtle tinge of the theme on the paper of unpainted panels (in the
//    view only: the paper itself is neutral white, PAPER_WHITE, which is
//    what saved files, exports and thumbnails use; two tones of it, so
//    neighbouring objects stay apart).
// Painted artwork, highlights, guides and net lines are not themed: they
// keep their colours (and the artwork and lines are unlit) in every theme.
// Green is the terrace as it has always been (its green cutting mat);
// Indigo is cooler, Lavender a royal violet with gold. The choice is kept in
// this browser (localStorage).

export const THEME_KEYS = ['green', 'indigo', 'lavender', 'bold', 'dark', 'light'];
export const DEFAULT_THEME = 'green';
const STORE = 'pfs.theme';
// (names used by 0.25.0-preview.1: Warm was this Green; Soft and Earth are gone)
const RENAMED = { warm: 'green', soft: 'green', earth: 'green' };

export const THEMES = {
  green: {
    label: 'Green', note: 'default', tip: 'Green: the terrace and its green cutting mat (the default)',
    grade: null, paper: null,
    sky: ['#7fa4cc', '#b8cde0', '#ece6da', '#c8d0d3'], haze: '#dfe1d8',
    terrace: { hemi: ['#e8eef5', '#8a7c68', 1.25], envSun: ['#fff1dc', 0.7], fog: ['#e4e3dc', 120, 2600], bg: '#e4e3dc' },
    studio: { hemi: ['#fffaf0', '#8c8476', 1.5], bg: '#e4e0d6' },
    sun: ['#ffffff', 1.9], lamp: 0,
    table: { wood: '#a77b52', plain: '#d8c6a6', legs: '#2b2f45' },
    mat: { base: '#2f5a4f', line: '214, 236, 222', diag: '240, 180, 76', major: 0.55, minor: 0.2 },
  },
  indigo: {
    label: 'Indigo', note: 'cool', tip: 'Indigo: cool blue light and an indigo cutting mat',
    grade: { hue: 8, sat: 0.82, light: 0.0, tint: '#b4c0e4', tintAmt: 0.13 },
    paper: { sat: 0.8, tint: '#eef1fa', tintAmt: 0.14 },
    sky: ['#5d86c4', '#a9c0e2', '#e6e9f1', '#bcc6d6'], haze: '#d7dceb',
    terrace: { hemi: ['#e4ecfa', '#6f7488', 1.3], envSun: ['#f2f5ff', 0.65], fog: ['#dde2ee', 120, 2600], bg: '#dde2ee' },
    studio: { hemi: ['#f4f7ff', '#7a7f92', 1.5], bg: '#dde1ea' },
    sun: ['#f3f6ff', 1.9], lamp: 0,
    table: { wood: '#7b6a62', plain: '#c9cbd6', legs: '#1e2442' },
    mat: { base: '#2d3a74', line: '214, 224, 250', diag: '126, 214, 240', major: 0.55, minor: 0.2 },
  },
  bold: {
    label: 'Bold', tip: 'Bold: deeper colours and stronger contrast',
    grade: { sat: 1.45, contrast: 1.22, light: -0.05 },
    paper: { sat: 1.45, light: -0.1, contrast: 1.12 },
    sky: ['#2c5fa6', '#7aa4d9', '#ede3cc', '#a8b7be'], haze: '#dcdccc',
    terrace: { hemi: ['#dde8f8', '#584431', 1.0], envSun: ['#ffe8c4', 1.0], fog: ['#e3dcc9', 220, 3000], bg: '#e3dcc9' },
    studio: { hemi: ['#fff5e4', '#66584a', 1.2], bg: '#d7cfbf' },
    sun: ['#fff2dc', 2.55], lamp: 0,
    table: { wood: '#87552d', plain: '#c9a476', legs: '#181b2d' },
    mat: { base: '#1c463b', line: '204, 240, 218', diag: '255, 172, 56', major: 0.62, minor: 0.22 },
  },
  lavender: {
    label: 'Lavender', note: 'royal', tip: 'Lavender: royal violet light, a violet cutting mat with gold lines',
    grade: { hue: 14, sat: 0.86, light: 0.005, tint: '#c6b3df', tintAmt: 0.15 },
    paper: { sat: 0.84, tint: '#f5eff9', tintAmt: 0.14 },
    sky: ['#7d7fc0', '#c3bfe3', '#efe6ef', '#d3cbdc'], haze: '#e0d8e6',
    terrace: { hemi: ['#f0eafa', '#7e6c86', 1.3], envSun: ['#fff0f4', 0.65], fog: ['#e4dde9', 120, 2600], bg: '#e4dde9' },
    studio: { hemi: ['#faf6ff', '#857590', 1.5], bg: '#e3dde8' },
    sun: ['#fff6f4', 1.85], lamp: 0,
    table: { wood: '#83574f', plain: '#d6c7d3', legs: '#2c2244' },
    mat: { base: '#4d3a78', line: '236, 226, 250', diag: '236, 190, 92', major: 0.56, minor: 0.2 },
  },
  dark: {
    label: 'Dark', tip: 'Dark: a dusk terrace with a lit work table',
    grade: { sat: 0.72, mul: 0.42, light: 0.01, tint: '#2c3354', tintAmt: 0.24 },
    paper: { sat: 0.92 },
    sky: ['#121835', '#2c3260', '#a6706a', '#2a2a3b'], haze: '#5a4c5e',
    terrace: { hemi: ['#7a84b6', '#9a7c5c', 1.3], envSun: ['#ff9a6c', 0.3], fog: ['#5c4d5e', 140, 2400], bg: '#2a2a3b' },
    studio: { hemi: ['#878daf', '#94785a', 1.35], bg: '#24252f' },
    sun: ['#ffd7a4', 0.42], lamp: 6.2, bulbs: true,
    table: { wood: '#9c7049', plain: '#d2bd98', legs: '#20232d' },
    mat: { base: '#2d554a', line: '214, 236, 222', diag: '240, 180, 76', major: 0.55, minor: 0.2 },
  },
  light: {
    label: 'Light', tip: 'Light: bright daylight and pale, neutral materials',
    grade: { sat: 0.5, contrast: 0.85, light: 0.1, tint: '#f3f1ec', tintAmt: 0.2 },
    paper: { sat: 0.32, light: 0.035, tint: '#fbfaf7', tintAmt: 0.22 },
    sky: ['#8dbbe7', '#cfe2f2', '#f8f6f1', '#e9ebeb'], haze: '#eeefe9',
    terrace: { hemi: ['#ffffff', '#c8c1b5', 1.55], envSun: ['#ffffff', 0.9], fog: ['#f3f2ed', 150, 2800], bg: '#f3f2ed' },
    studio: { hemi: ['#ffffff', '#c3bbaf', 1.7], bg: '#f1efe9' },
    sun: ['#ffffff', 2.1], lamp: 0,
    table: { wood: '#d6c1a0', plain: '#ebe2d2', legs: '#9aa0a9' },
    mat: { base: '#cbd5cf', line: '44, 70, 60', diag: '214, 140, 40', major: 0.42, minor: 0.15 },
  },
};

// A colour grade: hex in, hex out (in sRGB, as the colours are written).
//  hue: degrees; sat: times; mul, contrast (about mid grey), light: on the
//  lightness; then a mix toward tint.
const HSL = {};
export function grader(g) {
  if (!g) return (hex) => hex;
  const tint = g.tint ? new THREE.Color(g.tint) : null;
  const c = new THREE.Color();
  return (hex) => {
    c.set(hex);
    c.getHSL(HSL, THREE.SRGBColorSpace);
    const h = (HSL.h + (g.hue || 0) / 360 + 1) % 1;
    const s = Math.min(1, Math.max(0, HSL.s * (g.sat ?? 1)));
    let l = HSL.l * (g.mul ?? 1);
    l = 0.5 + (l - 0.5) * (g.contrast ?? 1) + (g.light || 0);
    c.setHSL(h, s, Math.min(1, Math.max(0, l)), THREE.SRGBColorSpace);
    if (tint && g.tintAmt) c.lerp(tint, g.tintAmt);
    return `#${c.getHexString()}`;
  };
}

// "r, g, b" (as the canvas textures use them) through a grade.
export function gradeRGB(grade, rgb) {
  const [r, g, b] = rgb.split(',').map((v) => Math.round(Number(v)));
  const hex = grade(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  const c = parseInt(hex.slice(1), 16);
  return `${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255}`;
}

// The paper: neutral white, in two tones (alternate objects), and how much
// of the theme's colour (its cutting mat) tinges it on screen.
export const PAPER_WHITE = ['#f5f4f1', '#e9e8e4'];
// (the tinge: the hue of the theme's cutting mat, light and soft, mixed in a
// little; Light is the faintest)
const TINGE = { green: 0.12, indigo: 0.15, lavender: 0.15, bold: 0.14, dark: 0.12, light: 0.07 };
const tingeCache = new Map();
export function paperTinge(key, parity = 0) {
  const t = THEMES[key] || THEMES[DEFAULT_THEME];
  const k = `${key}|${parity ? 1 : 0}`;
  if (!tingeCache.has(k)) {
    const hue = new THREE.Color(t.mat.base).getHSL({}, THREE.SRGBColorSpace).h;
    const tint = new THREE.Color().setHSL(hue, 0.42, 0.64, THREE.SRGBColorSpace);
    const c = new THREE.Color(PAPER_WHITE[parity ? 1 : 0]);
    // (mixed as written, in sRGB)
    const a = c.getRGB({}, THREE.SRGBColorSpace), b = tint.getRGB({}, THREE.SRGBColorSpace), m = TINGE[key] ?? 0.15;
    c.setRGB(a.r + (b.r - a.r) * m, a.g + (b.g - a.g) * m, a.b + (b.b - a.b) * m, THREE.SRGBColorSpace);
    tingeCache.set(k, `#${c.getHexString()}`);
  }
  return tingeCache.get(k);
}

const paperGraders = new Map();
export function paperColor(key, hex) {
  const t = THEMES[key] || THEMES[DEFAULT_THEME];
  if (!t.paper) return hex;
  if (!paperGraders.has(key)) paperGraders.set(key, grader(t.paper));
  return paperGraders.get(key)(hex);
}

export function loadTheme() {
  try {
    let k = localStorage.getItem(STORE);
    if (RENAMED[k]) { k = RENAMED[k]; localStorage.setItem(STORE, k); }
    return THEMES[k] ? k : DEFAULT_THEME;
  } catch { return DEFAULT_THEME; }
}
export function saveTheme(key) {
  try { localStorage.setItem(STORE, key); } catch { /* (private window: the choice lasts this visit) */ }
}

// Three colours for the theme's swatch: its sky, its cutting mat and its table.
export function themeSwatch(key) {
  const t = THEMES[key];
  return [t.sky[1], t.mat.base, t.table.wood];
}
