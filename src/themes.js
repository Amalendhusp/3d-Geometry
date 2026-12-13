import * as THREE from 'three';

// Themes: one look for the whole scene. Each sets
//  - a colour grade for the surroundings (every colour the terrace and the
//    studio are built from passes through it), with its own sky, haze, fog
//    and lights;
//  - the table, its legs and the cutting mat;
//  - the paper of unpainted panels (a grade of their usual colours, so
//    neighbouring panels keep their two tones).
// Painted artwork, highlights, guides and net lines are not themed: they
// keep their colours (and the artwork and lines are unlit) in every theme.
// Warm is the terrace as it has always been; the choice is kept in this
// browser (localStorage).

export const THEME_KEYS = ['warm', 'soft', 'bold', 'earth', 'dark', 'light'];
export const DEFAULT_THEME = 'warm';
const STORE = 'pfs.theme';

export const THEMES = {
  warm: {
    label: 'Warm', tip: 'Warm terrace: the default',
    grade: null, paper: null,
    sky: ['#7fa4cc', '#b8cde0', '#ece6da', '#c8d0d3'], haze: '#dfe1d8',
    terrace: { hemi: ['#e8eef5', '#8a7c68', 1.25], envSun: ['#fff1dc', 0.7], fog: ['#e4e3dc', 120, 2600], bg: '#e4e3dc' },
    studio: { hemi: ['#fffaf0', '#8c8476', 1.5], bg: '#e4e0d6' },
    sun: ['#ffffff', 1.9], lamp: 0,
    table: { wood: '#a77b52', plain: '#d8c6a6', legs: '#2b2f45' },
    mat: { base: '#2f5a4f', line: '214, 236, 222', diag: '240, 180, 76', major: 0.55, minor: 0.2 },
  },
  soft: {
    label: 'Soft', tip: 'Soft: muted colours and gentle light',
    grade: { sat: 0.6, contrast: 0.8, light: 0.035, tint: '#ece6de', tintAmt: 0.14 },
    paper: { sat: 0.62, light: 0.012 },
    sky: ['#a2b4c5', '#cbd6df', '#efebe3', '#d6dada'], haze: '#e7e6e0',
    terrace: { hemi: ['#eff0ef', '#9e968a', 1.5], envSun: ['#fff6ea', 0.4], fog: ['#ebe8e1', 100, 2300], bg: '#ebe8e1' },
    studio: { hemi: ['#fbf8f2', '#9c9488', 1.65], bg: '#ebe7df' },
    sun: ['#fff8ee', 1.4], lamp: 0,
    table: { wood: '#b8977a', plain: '#ddd1be', legs: '#61646f' },
    mat: { base: '#506c64', line: '228, 238, 232', diag: '236, 198, 140', major: 0.5, minor: 0.18 },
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
  earth: {
    label: 'Earth', tip: 'Earth: clay, stone, wood and muted greens',
    grade: { hue: -4, sat: 0.78, light: -0.02, tint: '#a8825f', tintAmt: 0.2 },
    paper: { sat: 0.7, tint: '#c49f7c', tintAmt: 0.3, light: -0.025 },
    sky: ['#8fa0a7', '#bdc3ba', '#e7dac3', '#c9bca6'], haze: '#ddd2bf',
    terrace: { hemi: ['#efe3cd', '#765b40', 1.25], envSun: ['#ffe0b8', 0.75], fog: ['#e2d6c1', 120, 2500], bg: '#e2d6c1' },
    studio: { hemi: ['#fbeedb', '#7e6850', 1.45], bg: '#dcd0bc' },
    sun: ['#ffecd2', 1.85], lamp: 0,
    table: { wood: '#7a5233', plain: '#c6a983', legs: '#3b3128' },
    mat: { base: '#3b4836', line: '226, 220, 196', diag: '214, 126, 72', major: 0.52, minor: 0.19 },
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

const paperGraders = new Map();
export function paperColor(key, hex) {
  const t = THEMES[key] || THEMES[DEFAULT_THEME];
  if (!t.paper) return hex;
  if (!paperGraders.has(key)) paperGraders.set(key, grader(t.paper));
  return paperGraders.get(key)(hex);
}

export function loadTheme() {
  try { const k = localStorage.getItem(STORE); return THEMES[k] ? k : DEFAULT_THEME; } catch { return DEFAULT_THEME; }
}
export function saveTheme(key) {
  try { localStorage.setItem(STORE, key); } catch { /* (private window: the choice lasts this visit) */ }
}

// Three colours for the theme's button: its sky, its table and its paper.
export function themeSwatch(key) {
  const t = THEMES[key];
  return [t.sky[1], t.table.wood, paperColor(key, '#f1e6cf')];
}
