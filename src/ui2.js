import { SHAPES, shapeByKey } from './solids/pieces.js';
import { MODE_TOOLS, POLYHEDRA } from './solids/modes.js';
import { TEMPLATES } from './solids/polyhedra.js';
import { checkImport } from './solids/importcheck.js';
import { PRESETS } from './solids/presets.js';
import { themeSwatch } from './themes.js';
import { HelpLabels } from './helplabels.js';

// The workspace interface: menu (top left), net tools (top), Web / AR / VR
// (top right), the Shapes and 3D Objects pickers with From Gallery and
// Undo / Redo (left), the tools with Info and Error (right), and, while
// adding, the bar at the bottom. One workspace: no Shape / Solid modes.

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const TOOL_ICON = { modify: 't-net', recess: 't-recess', remove: 't-remove', move: 't-move', rotate: 't-rotate', fold: 't-foldcube', cut: 't-join', mirror: 't-mirror' };
const SOLID_ICON = { cube: 'p-cube', tetra: 'p-tetra', octa: 'p-octa', cubocta: 'p-cubocta', icosa: 'p-icosa', dodeca: 'p-dodeca' };

// The brief form of a message for the canvas: its first sentence, or the
// first clause of a long one. The full text goes to Info (Latest messages).
export function briefOf(msg) {
  const s = String(msg ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= 100) return s;
  const m = /[.!?](?=\s+[A-Z0-9(“"‘'↕⊕✓✕‹›]|\s*$)/.exec(s);
  const first = m ? s.slice(0, m.index + 1) : s;
  if (first.length <= 110) return first;
  // the last clause break within 100 characters (a stronger break first)
  let cut = -1;
  for (const sep of ['; ', ' — ', ' (', ': ', ', ']) {
    const i = first.lastIndexOf(sep, 100);
    if (i >= 30) { cut = i; break; }
  }
  if (cut < 0) { cut = first.lastIndexOf(' ', 96); if (cut < 30) cut = 96; }
  return `${first.slice(0, cut).replace(/[,;:—\s]+$/, '')}…`;
}

// Brush's sample on its round control, on a 42-unit disc where 1 unit is
// 1 px: the brush's width (0.5 mm draws 2 px, 20 mm 40 px) and a tapered
// stroke (a gentle S) at that width. (Timelapse draws the same.)
export function brushSampleShape(mm) {
  const px = 2 + (Math.min(20, Math.max(0.5, mm)) - 0.5) / 19.5 * 38;
  const w = Math.min(20, Math.max(1.6, px));
  const P = [[6, 28], [15, 8], [26, 36], [36, 14]];
  const at = (t) => { const u = 1 - t; const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [0, 1].map((j) => k.reduce((s, c, i) => s + c * P[i][j], 0)); };
  const L = [], R = [], N = 28;
  for (let i = 0; i <= N; i++) {
    const t = i / N, p = at(t), q = at(Math.min(1, t + 0.01)), o = at(Math.max(0, t - 0.01));
    let dx = q[0] - o[0], dy = q[1] - o[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const h = (w / 2) * (0.22 + 0.78 * Math.sin(Math.PI * t) ** 0.7);   // tapered at both ends
    L.push(`${(p[0] - dy * h).toFixed(2)} ${(p[1] + dx * h).toFixed(2)}`);
    R.push(`${(p[0] + dy * h).toFixed(2)} ${(p[1] - dx * h).toFixed(2)}`);
  }
  return { px, d: `M${L.join('L')}L${R.reverse().join('L')}Z` };
}

// Whether a message needs the person's attention now (it shows over the
// canvas as well as in Info): something refused or not possible, a question,
// or the step to take next. Routine news ("Cube added.", "Undone.") does not.
const ATTN_START = /^(Not |Nothing |No |None |Can't|Cannot|Can not|Couldn't|Could not|Only |Keep at least|Wait |Select |Tap |Touch |Choose |Lay the net|Refold all|Reset edits|More than two|Sizes must|Saving is blocked|AR needs|VR needs|WebXR is not|That |Unlock |Alternate needs|There is no|There are no|Too (many|few|small|large|big|close|far)|Blocked|Refused)/;
const ATTN_ANY = /(would (pass through|overlap|collide|cross|intersect|hit|go (below|under|through|down|into))|cannot|can't|could not|couldn't|is not valid|isn't valid|not applied|not allowed|is blocked|blocked by|in the way|again to |tap it again|tap again|tap the green|needs (a|an|at least) |must |\bfirst[.!;,]|is locked|inside out|would close|free-form edits|: no |nothing (was|is) (added|changed|deleted|moved|turned)|\bis already\b|not possible|refused|failed|\berror\b)/i;
export function needsAttention(msg) {
  const s = String(msg ?? '').replace(/\s+/g, ' ').trim();
  return ATTN_START.test(s) || ATTN_ANY.test(s);
}

// A colour from hue (degrees), saturation and lightness (percent), as #rrggbb.
function hslHex(h, sPct, lPct) {
  const s = sPct / 100, l = lPct / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}

export class WorkspaceUI {
  constructor(app) {
    this.app = app;
    this.ws = app.solids;
    if (app.space !== 'solids') return;
    document.body.classList.add('ws');
    this.build();
    app.listeners.add(() => this.render());
    this.render();
  }

  build() {
    const app = this.app, ws = this.ws;
    const on = (sel, fn) => $(sel).addEventListener('click', fn);
    // Menu
    const menu = $('#wsMenu');
    const setMenu = (open) => { menu.hidden = !open; $('#wsMenuBtn').setAttribute('aria-expanded', String(open)); if (open) this.setScenery?.(false); };
    on('#wsMenuBtn', (e) => { e.stopPropagation(); setMenu(menu.hidden); this.render(); });
    document.addEventListener('pointerdown', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !$('#wsMenuBtn').contains(e.target)) setMenu(false);
      const pk = $('#wsPickerPanel');
      if (!pk.hidden && !pk.contains(e.target) && !['#wsPicker', '#wsPickerMore', '#wsPicker3d', '#wsPicker3dMore'].some((q) => $(q).contains(e.target))) this.closePicker();
    }, true);
    // View mode (top right): one small button, the current mode's icon and an
    // arrow; a tap opens Web, AR and VR, the current one ticked. A choice, a
    // tap outside (which does nothing else on the model) or Esc closes it.
    const smenu = $('#wsSessionMenu'), sbtn = $('#wsSessionBtn');
    const setSess = (open) => { smenu.hidden = !open; sbtn.setAttribute('aria-expanded', String(open)); if (open) this.setScenery?.(false); };
    sbtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSess(smenu.hidden);
      // (from the keyboard, the current mode takes the focus)
      if (!smenu.hidden && e.detail === 0) (smenu.querySelector('[aria-checked="true"]') || smenu.querySelector('button'))?.focus();
      this.render();
    });
    document.addEventListener('pointerdown', (e) => {
      if (smenu.hidden || smenu.contains(e.target) || sbtn.contains(e.target)) return;
      setSess(false);
      if (e.target === app.renderer?.domElement) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    smenu.addEventListener('keydown', (e) => {
      const items = [...smenu.querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
      else if (e.key === 'Tab') setSess(false);
    });
    // Scenery (top right, between the ghost and the view mode): a round
    // button and a small panel under it with the work surface, the scene
    // view, the theme and the sound. Like the ghost it is a view, not a tool:
    // the tool in use stays on, and the model and camera stay where they are.
    // A choice keeps the panel open (to try one after another); the button,
    // a tap outside (which does nothing else on the model) or Esc closes it.
    const spanel = $('#wsSceneryPanel'), scbtn = $('#wsScenery');
    this.setScenery = (open) => {
      if (open === !spanel.hidden) return;
      spanel.hidden = !open;
      scbtn.setAttribute('aria-expanded', String(open));
      if (open) { setMenu(false); setSess(false); this.placeScenery(); }
    };
    this.placeScenery = () => {
      if (spanel.hidden) return;
      const r = scbtn.getBoundingClientRect(), w = spanel.offsetWidth, vw = document.documentElement.clientWidth;
      const pad = vw < 360 ? 8 : 12;
      const left = Math.max(pad, Math.min(vw - pad - w, r.right + 8 - w));
      spanel.style.left = `${Math.round(left)}px`;
      spanel.style.right = 'auto';
      spanel.style.top = `${Math.round(r.bottom + 10)}px`;
      spanel.style.setProperty('--caret-x', `${Math.round(r.left + r.width / 2 - left - 6)}px`);
    };
    scbtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setScenery(spanel.hidden);
      if (!spanel.hidden && e.detail === 0) (spanel.querySelector('[aria-pressed="true"]') || spanel.querySelector('button'))?.focus();
      this.render();
    });
    document.addEventListener('pointerdown', (e) => {
      if (spanel.hidden || spanel.contains(e.target) || scbtn.contains(e.target)) return;
      this.setScenery(false);
      if (e.target === app.renderer?.domElement) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    window.addEventListener('resize', () => this.placeScenery());
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      setMenu(false); this.closePicker();
      if (!smenu.hidden) { setSess(false); sbtn.focus(); }
      if (!spanel.hidden) { this.setScenery(false); scbtn.focus(); }
    });
    const item = (sel, fn) => on(sel, () => { setMenu(false); fn(); });
    const sui = app.solidsUI;
    // The project's name, beside the menu: a tap renames it (Rename in the
    // menu too, where the name is hidden on a phone).
    on('#wsName', () => { setMenu(false); sui.openRename(); });
    on('#wsMenuName', () => { setMenu(false); sui.openRename(); });
    item('#wsNew', () => sui.protect(() => { ws.newEmpty(); app.toast('New: an empty workspace. Tap Shapes (or 3D Objects) on the left, then the table, to place the first piece.', 5000); }));
    item('#wsOpen', () => sui.openGallery());
    // (test scenes, each in a new workspace: kept out of the menu; the test
    // harness opens one with ?preset=joined, or lists them all with ?presets)
    {
      const box = $('#wsPresets');
      for (const pr of PRESETS) {
        const b = document.createElement('button');
        b.setAttribute('role', 'menuitem');
        b.dataset.preset = pr.key;
        b.title = pr.tip;
        b.textContent = pr.name;
        b.addEventListener('click', () => { setMenu(false); sui.protect(() => { ws.newEmpty(); ws.loadPreset(pr.key); }); });
        box.appendChild(b);
      }
      box.hidden = !new URLSearchParams(location.search).has('presets');
    }
    // Open (Studio) and Save (Studio): the projects kept in this browser.
    item('#wsSave', () => sui.saveProject());
    item('#wsSaveAs', () => sui.saveProjectAs());
    item('#wsExport', () => $('#exportShellBtn').click());
    item('#wsBackup', () => sui.backupProjects());
    item('#wsRestore', () => $('#wsImportFile').click());
    item('#wsHelp', () => { $('#helpDialog').hidden = false; });
    $('#wsImportFile').addEventListener('change', (e) => this.importFile(e));
    item('#wsTexImport', () => $('#wsTexFile').click());
    $('#wsTexFile').addEventListener('change', (e) => this.importPainting(e));
    // (the work surface and the scene view: each leaves the model and the camera where they are)
    $$('#wsSceneryPanel [data-surface]').forEach((b) => b.addEventListener('click', () => { if (app.state.surface !== b.dataset.surface) app.setSurface(b.dataset.surface); this.render(); }));
    $$('#wsSceneryPanel [data-env]').forEach((b) => b.addEventListener('click', () => { if (app.environments?.current !== b.dataset.env) app.setEnvironment?.(b.dataset.env); this.render(); }));
    // Theme and Sound
    $$('#wsSceneryPanel [data-theme]').forEach((b) => {
      const [sa, sb, sc] = themeSwatch(b.dataset.theme);
      const sw = b.querySelector('.ws-sw');
      sw.style.setProperty('--sw-a', sa); sw.style.setProperty('--sw-b', sb); sw.style.setProperty('--sw-c', sc);
      b.addEventListener('click', () => { if (app.themeKey !== b.dataset.theme) app.setTheme?.(b.dataset.theme); this.render(); });
    });
    $$('#wsSceneryPanel [data-sound]').forEach((b) => b.addEventListener('click', () => { app.setSound?.(b.dataset.sound); this.render(); }));
    // Net tools (top)
    // Pressed while the model is still moving: the motion hurries to its end
    // and the new action starts from there (no jump to the end pose).
    // Unfold is one tap: each assembly keeps a layout that already works, else gets a single net, else a split with the fewest extra cuts (details in Info → Last Unfold).
    // (each turns the Preview off at once, before the action starts)
    // 2D also spaces loose pieces apart; after it, the round control at the
    // left steps through the layouts of the selected net (toolset.js).
    for (const id of ['#wsUnfold', '#wsRefold']) on(id, () => ws.previewOff?.(id.slice(3).toLowerCase()));
    on('#wsUnfold', () => { app.toast('Unfolding: looking for a net that does not overlap…', 9000); setTimeout(() => ws.later(() => ws.unfoldNets('auto')), 60); });
    on('#wsRefold', () => ws.later(() => ws.topRefold()));
    // Web / AR / VR (the choices in the view-mode menu; each closes it)
    $$('[data-session]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.session;
      setSess(false);
      if (k === 'web') { const s = app.renderer.xr.getSession?.(); if (s) s.end(); return; }
      const sup = app.xrSupport || {};
      if (k === 'ar' && !sup.ar) { app.toast('AR needs a browser and device with WebXR augmented reality (for example Chrome on an ARCore Android phone).', 5000); return; }
      if (k === 'vr' && !sup.vr) { app.toast('VR needs a WebXR browser on a connected headset, such as the Meta Quest Browser.', 5000); return; }
      app.actions.enterXR(k === 'ar' ? 'immersive-ar' : 'immersive-vr');
    }));
    // Left: the Shapes and 3D Objects pickers. A tap starts adding that kind
    // (again: stops); the small arrow beside each, or a long press, opens its
    // catalogue. Then gallery, undo / redo.
    for (const [sel, more, kind] of [['#wsPicker', '#wsPickerMore', 'shape'], ['#wsPicker3d', '#wsPicker3dMore', 'solid']]) {
      const pick = $(sel);
      let timer = null, long = false;
      pick.addEventListener('pointerdown', () => {
        long = false;
        clearTimeout(timer);
        timer = setTimeout(() => { long = true; this.openPicker(kind); }, 450);
      });
      const stop = () => clearTimeout(timer);
      pick.addEventListener('pointerup', stop);
      pick.addEventListener('pointerleave', stop);
      pick.addEventListener('pointercancel', stop);
      pick.addEventListener('contextmenu', (e) => e.preventDefault());
      pick.addEventListener('click', () => { if (long) { long = false; return; } this.closePicker(); ws.startPlacing(kind); });
      on(more, () => { if ($('#wsPickerPanel').hidden || this.pickerKind !== kind) this.openPicker(kind); else this.closePicker(); });
    }
    // The choices with the picker while adding
    on('#wsPlaceOk2', () => ws.confirmPlace());
    on('#wsPlaceNo2', () => ws.cancelConfirm());
    // Brush and Fill (left), and the round colour control while drawing
    on('#wsImage', () => ws.imgButton());
    on('#imgChange', () => ws.imgChange());
    on('#imgCancel', () => { if (!ws.imgCancel()) ws.imgOff(); });
    on('#imgOk', () => ws.imgConfirm());
    on('#wsBrush', () => ws.drawButton('brush'));
    on('#wsFill', () => ws.drawButton('fill'));
    this.initInk();
    this.initJoy();
    this.initMode();
    // Help (?): each control's name inside it (helplabels.js)
    this.help = new HelpLabels(this);
    on('#wsUndo', () => app.actions.undo());
    on('#wsRedo', () => app.actions.redo());
    // Preview: the ghost at the top right. A view toggle only: Edit, Fold or
    // Delete (and what each is in the middle of) stay as they are.
    on('#wsPreview', () => ws.togglePreview());
    // Right: Info and Error
    on('#wsInfoBtn', () => { this.drop = this.drop === 'info' ? null : 'info'; this.render(); app.layoutChanged?.(); });
    // A tap anywhere outside Info (or Errors) closes it. A tap on the model
    // only closes it (it does not also select or change anything there); a
    // tap on another button closes it and does what that button does.
    document.addEventListener('pointerdown', (e) => {
      if (!this.drop || app.renderer?.xr?.isPresenting) return;
      const pop = $(this.drop === 'info' ? '#wsInfo' : '#wsErrors');
      if (!pop || pop.hidden || pop.contains(e.target) || ['#wsInfoBtn', '#wsErrBtn'].some((q) => $(q)?.contains(e.target))) return;
      this.drop = null;
      this.render();
      app.layoutChanged?.();
      if (e.target === app.renderer?.domElement) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    on('#wsErrBtn', () => { this.drop = this.drop === 'errors' ? null : 'errors'; this.render(); app.layoutChanged?.(); });
  }

  // ---------------------------------------------------------------- drawing

  // The round control while drawing: its disc is the active tool's colour
  // (over a check, so a lower opacity shows). A tap opens a small colour
  // picker of the app's own beside it (the same on every phone and computer);
  // a drag up or down sets the opacity of the next stroke or fill, and the
  // disc follows it. The colour chosen is the active tool's (Brush and Fill
  // each keep their own).
  //
  // The picker: a grid of colours (a tap takes one and closes it); Hue and
  // Shade make a colour of your own, shown in the last swatch, which a tap
  // takes; Opacity is the same as the drag. A tap anywhere outside closes it
  // and changes nothing: not the colour, and nothing is painted where that
  // tap lands. Esc closes it too.
  initInk() {
    const ws = this.app.solids, app = this.app;
    const box = $('#wsInk'), pick = $('#wsInkPick'), pop = $('#wsInkPop');
    const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);
    let drag = null, dragEnd = -1e9;
    const dragged = () => performance.now() - dragEnd < 450;
    // (a colour set on the hidden input, as other code may do, is the active tool's)
    const take = () => { const c = hex(pick.value); if (c && ws.state.draw) ws.setInk('c', c, ws.state.draw.tool); };
    pick.addEventListener('input', take);
    pick.addEventListener('change', take);
    this.buildInkPop();
    box.addEventListener('click', () => {
      if (drag?.moved || dragged() || !ws.drawIsOn?.()) return;
      if (pop.hidden) this.openInkPop(); else this.closeInkPop();
    });
    // a drag up or down: Brush's size (its diameter shows beside the
    // circle), Fill's opacity
    box.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!ws.drawIsOn?.()) return;
      const brush = ws.state.draw.tool === 'brush';
      drag = { id: e.pointerId, y0: e.clientY, o0: ws.drawInk().o, w0: brush ? ws.brushWidth() : 0, brush, moved: false };
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y0;
      if (!drag.moved && Math.abs(dy) < 7) return;
      if (!drag.moved) { drag.moved = true; try { box.setPointerCapture(e.pointerId); } catch { /* ignore */ } if (drag.brush) box.classList.add('sizing'); }
      e.preventDefault();
      if (drag.brush) { ws.setBrushWidth(drag.w0 * 2 ** (-dy / 60)); this.showInkSize(); }   // up: wider
      else ws.setInk('o', drag.o0 - dy / 160);   // up: more opaque
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved) dragEnd = this.inkDragEnd = performance.now();
      if (drag.brush && drag.moved) { this.note?.(`Brush size: ${ws.brushMM().toFixed(1)} mm across.`); setTimeout(() => this.showInkSize(false), 900); }
      box.classList.remove('sizing');
      drag = null;
      this.renderInk();
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
    // keyboard: Enter or Space opens the picker, the arrow keys step the opacity
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (pop.hidden) this.openInkPop(); else this.closeInkPop(); return; }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      if (ws.state.draw.tool === 'brush') { ws.setBrushWidth(ws.brushWidth() * (e.key === 'ArrowUp' ? 1.15 : 1 / 1.15)); this.showInkSize(); clearTimeout(this.inkSizeT); this.inkSizeT = setTimeout(() => this.showInkSize(false), 1200); return; }
      ws.setInk('o', ws.drawInk().o + (e.key === 'ArrowUp' ? 0.05 : -0.05));
    });
    // A tap outside closes it, and does nothing else on the model.
    document.addEventListener('pointerdown', (e) => {
      if (pop.hidden || pop.contains(e.target) || box.contains(e.target)) return;
      this.closeInkPop();
      if (e.target === app.renderer?.domElement) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { this.closeInkPop(); box.focus?.(); } });
  }

  // The joystick (with Move or Rotate): a small dark thumb cap in the middle
  // of the round control under Brush and Fill. Drag it up to lift the
  // selected object, down to lower it, sideways to slide it across the table.
  // The push sets the speed (a small push is a fine step; full deflection,
  // 34 px of travel, is the top speed). On release the cap springs back and
  // the object stops where it is: one Undo step per drag. Keyboard: with it
  // focused, an arrow key held pushes it halfway that way.
  initJoy() {
    const ws = this.ws;
    const box = $('#wsJoy'), cap = box.querySelector('.joy-cap');
    const FULL = 34, SHOW = 13;
    let held = null;
    const keys = new Set();
    const show = (x, y) => { cap.style.transform = x || y ? `translate(${(x * SHOW).toFixed(1)}px, ${(-y * SHOW).toFixed(1)}px)` : ''; };
    const reset = () => { held = null; keys.clear(); box.classList.remove('held'); show(0, 0); };
    const release = () => { if (!held) return; reset(); ws.joyEnd?.(); };
    // (the gesture was dropped elsewhere: the tool put down, Esc, the top bar)
    this.joyRelease = reset;
    const begin = (h) => {
      if (held || !ws.joyStart?.()) return false;
      held = h;
      box.classList.add('held');
      return true;
    };
    box.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (!begin({ id: e.pointerId, x0: e.clientX, y0: e.clientY })) return;
      try { box.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    box.addEventListener('pointermove', (e) => {
      if (!held || e.pointerId !== held.id) return;
      e.preventDefault();
      let x = (e.clientX - held.x0) / FULL, y = -(e.clientY - held.y0) / FULL;
      const r = Math.hypot(x, y);
      if (r > 1) { x /= r; y /= r; }
      show(x, y);
      ws.joySet(x, y);
    });
    const up = (e) => { if (held && e.pointerId === held.id) release(); };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('lostpointercapture', up);
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    const DIR = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const keyPush = () => {
      let x = 0, y = 0;
      for (const k of keys) { x += DIR[k][0] * 0.5; y += DIR[k][1] * 0.5; }
      show(x, y);
      ws.joySet(x, y);
    };
    box.addEventListener('keydown', (e) => {
      if (!DIR[e.key]) return;
      e.preventDefault();
      if (!held && !begin({ id: 'keys' })) return;
      if (held.id !== 'keys' || keys.has(e.key)) return;
      keys.add(e.key);
      keyPush();
    });
    box.addEventListener('keyup', (e) => {
      if (!DIR[e.key] || held?.id !== 'keys') return;
      keys.delete(e.key);
      if (keys.size) keyPush(); else release();
    });
    box.addEventListener('blur', () => { if (held?.id === 'keys') release(); });
  }

  // An Info line.
  note(text, attention = false) { this.app.statusText = text; this.noteAction(text, { attention }); }

  // Brush's size beside the round control, while it changes.
  showInkSize(show = true) {
    const el = $('#wsInkSize'), box = $('#wsInk');
    if (!show || box.hidden) { el.hidden = true; return; }
    const ws = this.ws;
    const mm = ws.brushMM();
    const r = box.getBoundingClientRect();
    el.hidden = false;
    el.style.left = `${Math.round(r.right + 10)}px`;
    el.style.top = `${Math.round(r.top + r.height / 2 - el.offsetHeight / 2)}px`;
    const dot = el.querySelector('.ink-dot');
    const px = Math.max(3, Math.min(30, mm * 2.4));
    dot.style.width = dot.style.height = `${px.toFixed(1)}px`;
    const ink = ws.state.draw.brush;
    dot.style.setProperty('--ink-col', ink.c);
    el.querySelector('.ink-mm').textContent = `Ø ${mm.toFixed(1)} mm`;
  }

  // The round control: each tool's one switch (toolset.js). A tap turns it
  // on or off. With Move's swirl on, a drag up or down on it raises or
  // lowers the object (one Undo step per drag). After 2D, with no tool, a
  // tap shows the next layout of the selected net.
  initMode() {
    const ws = this.ws;
    const box = $('#wsMode');
    let held = null;
    const FULL = 40;
    box.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      held = { id: e.pointerId, y0: e.clientY, lift: false };
    });
    box.addEventListener('pointermove', (e) => {
      if (!held || e.pointerId !== held.id) return;
      const dy = e.clientY - held.y0;
      if (!held.lift) {
        if (Math.abs(dy) < 8) return;
        if (ws.roundKind?.() !== 'move') { held.moved = true; return; }
        if (!ws.roundOn?.()) { held.moved = true; if (!held.said) { held.said = true; this.note('Tap the round control (it shows a turning arrow) to raise or lower the object by dragging it.', true); } return; }
        if (!ws.joyStart?.()) { held.moved = true; return; }
        held.lift = true;
        box.classList.add('lifting');
        try { box.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
      e.preventDefault();
      ws.joySet(0, Math.max(-1, Math.min(1, -dy / FULL)));
    });
    const up = (e) => {
      if (!held || e.pointerId !== held.id) return;
      const h = held;
      held = null;
      box.classList.remove('lifting');
      if (h.lift) { ws.joyEnd?.(); h.done = true; this.liftEnd = performance.now(); }
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    // (a child losing the press to the circle is not the end of it)
    box.addEventListener('lostpointercapture', (e) => { if (e.target === box) up(e); });
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    box.addEventListener('click', () => {
      if (performance.now() - (this.liftEnd || -1e9) < 400) return;
      ws.roundTap?.();
    });
    box.addEventListener('keydown', (e) => {
      if (ws.roundKind?.() !== 'move' || !ws.roundOn?.() || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      if (!ws.joy && !ws.joyStart?.()) return;
      ws.joySet(0, e.key === 'ArrowUp' ? 0.5 : -0.5);
    });
    box.addEventListener('keyup', (e) => { if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && ws.joy) ws.joyEnd?.(); });
  }

  renderMode() {
    const ws = this.ws;
    const box = $('#wsMode');
    const k = ws.roundKind?.() || null;
    box.hidden = !k;
    if (!k) { if (box.classList.contains('lifting') && ws.joy) ws.joyCancel?.(); return; }
    const on = !!ws.roundOn?.();
    // (Move: a turning arrow with ↕ while a drag on it lifts; four arrows to slide)
    const ICON = { edit: 't-leaf', fold: on ? 't-foldup' : 't-unfold', delete: 't-delface', move: on ? 't-rotlift' : 't-slidemode', recess: 't-guides', layouts: 'a-alt' };
    const NAME = {
      edit: on ? 'Edit with folds (on). Tap for Earlier Edit' : 'Earlier Edit (off). Tap for Edit with folds',
      fold: on ? 'Fold: a tap folds a panel up toward 3D. Tap for Unfold' : 'Unfold: a tap opens a panel toward flat. Tap for Fold',
      delete: on ? 'Delete a face, leaving an opening (on). Tap for normal deletion' : 'Normal deletion (off). Tap to delete one face of a 3D model, leaving an opening',
      move: on ? 'Turn and lift (on, as Move starts): drag the object to turn it; drag this up or down to raise or lower it. Tap to slide it along the table instead' : 'Slide (off): drag the object to slide it along the table. Tap to turn and lift it again',
      recess: on ? 'Guides on: dashed lines show the edges a drag slides along; a cut snaps to marks at their midpoints and ends. Tap to turn the guides off' : 'Guides off. Tap to show the edges a drag slides along (dashed), with marks a cut snaps to',
      layouts: 'Next layout of the selected net',
    };
    const use = box.querySelector('use');
    if (use.getAttribute('href') !== `#${ICON[k]}`) use.setAttribute('href', `#${ICON[k]}`);
    // (Fold's two panels are wide and low: drawn larger)
    box.classList.toggle('k-fold', k === 'fold');
    const n = k === 'layouts' ? ws.layoutLabel() : '';
    const nEl = box.querySelector('.ws-mode-n');
    if (nEl.dataset.n !== n) {
      nEl.dataset.n = n;
      nEl.replaceChildren();
      if (n) {
        const [a, b] = n.split('/');
        const span = (cls, t) => { const e = document.createElement('span'); e.className = cls; e.textContent = t; return e; };
        nEl.append(span('fr-n', a), span('fr-bar', ''), span('fr-d', b));
      }
    }
    box.classList.toggle('counts', !!n);
    box.classList.toggle('swirl', k === 'move');
    if (box.getAttribute('aria-pressed') !== String(on)) box.setAttribute('aria-pressed', String(on));
    const label = k === 'layouts' ? `${n ? `Layout ${n.replace('/', ' of ')}` : 'Layouts'}: tap for the next valid layout of the selected net` : NAME[k];
    if ($('#wsModeName').textContent !== label) $('#wsModeName').textContent = label;
  }

  // The choices while adding, beside the picker that is on.
  renderPlaceOpts() {
    const ws = this.ws;
    const el = $('#wsPlaceOpts');
    const kind = ws.placing ? ws.placing.kind : null;
    // (only a seam that adding would open asks: ✓ opens it, ✕ keeps it)
    const ask = !!ws.placeConfirm;
    const show = !!kind && ask;
    el.hidden = !show;
    if (!show) return;
    $('#wsPlaceOk2').hidden = !ask;
    $('#wsPlaceNo2').hidden = !ask;
    const pick = $(kind === 'solid' ? '#wsPicker3d' : '#wsPicker');
    // Directly above the picker, in the toolbar's own strip, so the table
    // stays free to tap; where there is no room above, past its arrow.
    const r = (pick.closest('.ws-col') || pick).getBoundingClientRect();
    const h = el.offsetHeight;
    const topBar = $('#wsTop')?.getBoundingClientRect();
    const floor = Math.max(8, topBar && topBar.height ? topBar.bottom + 8 : 8);
    if (r.top - h - 6 >= floor) {
      el.style.left = `${Math.round(r.left + (r.width - el.offsetWidth) / 2)}px`;
      el.style.top = `${Math.round(r.top - h - 6)}px`;
    } else {
      const more = pick.parentElement && pick.parentElement.querySelector('.ws-more');
      const right = more && !more.hidden ? Math.max(r.right, more.getBoundingClientRect().right) : r.right;
      el.style.left = `${Math.round(right + 6)}px`;
      el.style.top = `${Math.round(r.top)}px`;
    }
  }

  // What the ghost shows now: 3D beside a flat net, 2D beside a folded form
  // (2D·3D when there are both, or nothing on the table yet).
  ghostTag() {
    const ws = this.ws;
    const key = `${ws.state.mode}|${ws.meshVersion || 0}|${ws.changes || 0}|${ws.history.length}|${ws.anim ? ws.anim.label || 'a' : ''}`;
    if (this.ghostKey === key) return this.ghostText;
    let kinds = new Set();
    try {
      for (const comp of ws.shell.pieces()) {
        const k = ws.previewKindFor(comp, false);
        kinds.add(k === '2d' ? '2D' : '3D');
      }
    } catch { kinds = new Set(); }
    this.ghostKey = key;
    this.ghostText = kinds.size === 1 ? [...kinds][0] : '2D·3D';
    return this.ghostText;
  }

  buildInkPop() {
    const ws = this.app.solids, pop = $('#wsInkPop');
    const COLOURS = [
      '#202026', '#5b5f6e', '#9aa0ad', '#d4d7de', '#ffffff', '#8a5a3c',
      '#d8452f', '#f0743e', '#f4a340', '#ffd23f', '#9cc63b', '#2f9e55',
      '#1f9e89', '#2fa8d8', '#2f6fff', '#5a4fcf', '#9b4fd0', '#d038a0',
      '#f6b3a8', '#ffd3a8', '#fff0a8', '#cfeec0', '#b8e6f2', '#d9c8f5',
      '#7a1f17', '#8a4b12', '#6b5a10', '#1f5b2c', '#173f73', '#4a1f6b',
    ];
    const grid = document.createElement('div');
    grid.className = 'ink-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Colours');
    for (const c of COLOURS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ink-sw';
      b.dataset.inkColour = c;
      b.style.setProperty('--sw', c);
      b.setAttribute('aria-label', c);
      b.title = c;
      b.addEventListener('click', () => this.chooseInk(c));
      grid.appendChild(b);
    }
    // a colour of your own
    const mix = document.createElement('div');
    mix.className = 'ink-mix';
    const slider = (id, label, min, max, step) => {
      const l = document.createElement('label');
      l.className = 'ink-sl';
      const t = document.createElement('span'); t.textContent = label;
      const r = document.createElement('input');
      r.type = 'range'; r.id = id; r.min = String(min); r.max = String(max); r.step = String(step);
      l.append(t, r);
      return { l, r };
    };
    const hue = slider('wsInkHue', 'Hue', 0, 359, 1), shade = slider('wsInkShade', 'Shade', 8, 92, 1), op = slider('wsInkOp', 'Opacity', 10, 100, 5);
    const own = document.createElement('button');
    own.type = 'button';
    own.id = 'wsInkOwn';
    own.className = 'ink-sw ink-own';
    own.title = 'Use this colour';
    const ownCol = () => hslHex(+hue.r.value, 78, +shade.r.value);
    const sync = () => { const c = ownCol(); own.style.setProperty('--sw', c); own.setAttribute('aria-label', `Use ${c}`); hue.l.style.setProperty('--hue', hue.r.value); };
    hue.r.addEventListener('input', sync);
    shade.r.addEventListener('input', sync);
    own.addEventListener('click', () => this.chooseInk(ownCol()));
    op.r.addEventListener('input', () => ws.setInk('o', +op.r.value / 100));
    hue.l.classList.add('hue');
    const row = document.createElement('div');
    row.className = 'ink-row';
    const sls = document.createElement('div');
    sls.className = 'ink-sls';
    sls.append(hue.l, shade.l);
    row.append(sls, own);
    mix.append(row, op.l);
    pop.replaceChildren(grid, mix);
    this.inkSync = () => {
      const d = ws.state.draw;
      if (!d) return;
      const ink = d[d.tool];
      for (const b of grid.children) b.setAttribute('aria-pressed', String(b.dataset.inkColour === ink.c));
      op.r.value = String(Math.round(ink.o * 100));
      pop.setAttribute('aria-label', `${d.tool === 'brush' ? 'Brush' : 'Fill'} colour`);
    };
    hue.r.value = '210'; shade.r.value = '50';
    sync();
  }

  openInkPop() {
    const pop = $('#wsInkPop'), box = $('#wsInk');
    this.inkSync?.();
    pop.hidden = false;
    box.setAttribute('aria-expanded', 'true');
    // beside the disc, on the screen
    const r = box.getBoundingClientRect(), p = pop.getBoundingClientRect();
    const left = Math.min(r.right + 8, innerWidth - p.width - 8);
    const top = Math.max(8, Math.min(r.top + r.height / 2 - p.height / 2, innerHeight - p.height - 8));
    pop.style.left = `${Math.round(Math.max(8, left))}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  closeInkPop() {
    const pop = $('#wsInkPop');
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    $('#wsInk')?.setAttribute('aria-expanded', 'false');
  }

  chooseInk(c) {
    const ws = this.app.solids;
    if (ws.state.draw) ws.setInk('c', c, ws.state.draw.tool);
    this.closeInkPop();
  }

  // Brush's round control: a tapered stroke at the brush's width (at rest)
  // and a circle as wide as the brush (while its size is dragged), on a
  // 42-unit paper disc where 1 unit is 1 px: 0.5 mm draws 2 px, 20 mm 40 px.
  renderBrushSample(box, mm) {
    const { px, d } = brushSampleShape(mm);
    const key = px.toFixed(2);
    if (box.dataset.sample === key) return;
    box.dataset.sample = key;
    box.querySelector('.ink-size').setAttribute('r', (px / 2).toFixed(2));
    box.querySelector('.ink-stroke').setAttribute('d', d);
  }

  // Place Image: its button lit while on, and the bar under the model.
  renderImg() {
    const ws = this.app.solids;
    const st = ws.imgPlace;
    const b = $('#wsImage');
    if (!b) return;
    if (b.getAttribute('aria-pressed') !== String(!!st)) b.setAttribute('aria-pressed', String(!!st));
    const bar = $('#imgBar');
    bar.hidden = !st;
    if (!st) return;
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const msg = {
      face: 'Tap the face for the image.',
      pick: 'Choose a photo or picture for the face.',
      loading: 'Preparing the image…',
      adjust: touch ? 'Drag to move · pinch to scale · twist to turn · tap the image to place it' : 'Drag to move · wheel to scale · Shift+wheel to turn · click the image to place it',
    }[st.stage] || '';
    if ($('#imgMsg').textContent !== msg) $('#imgMsg').textContent = msg;
    $('#imgChange').hidden = !(st.stage === 'pick' || st.stage === 'adjust');
    $('#imgChange').querySelector('span').textContent = st.stage === 'adjust' ? 'Another image' : 'Choose image';
    $('#imgOk').hidden = st.stage !== 'adjust';
    $('#imgCancel').textContent = st.stage === 'adjust' ? 'Cancel' : 'Stop';
  }

  renderInk() {
    const ws = this.app.solids;
    const d = ws.state.draw;
    if (!d) return;
    const rgba = (c, o) => { const n = parseInt(c.slice(1), 16); return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${o})`; };
    const pct = (o) => `${Math.round(o * 100)}%`;
    for (const t of ['brush', 'fill']) {
      const b = $(t === 'brush' ? '#wsBrush' : '#wsFill');
      const on = d.on && d.tool === t;
      if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
      b.style.setProperty('--ink-col', rgba(d[t].c, d[t].o));
      b.title = `${t === 'brush' ? 'Brush: drag on a face to draw' : 'Fill: tap inside a closed outline, or a face\'s background'}${on ? ' (tap again to finish)' : ''}`;
    }
    const box = $('#wsInk');
    box.hidden = !d.on;
    if (!d.on) { this.closeInkPop(); return; }
    const ink = d[d.tool];
    box.style.setProperty('--ink-col', rgba(ink.c, ink.o));
    box.style.setProperty('--ink-hex', ink.c);
    box.style.setProperty('--ink-o', String(ink.o));
    const brush = d.tool === 'brush';
    box.classList.toggle('brush', brush);
    if (brush) this.renderBrushSample(box, ws.brushMM());
    const pick = $('#wsInkPick');
    if (pick.value !== ink.c) pick.value = ink.c;
    box.setAttribute('aria-label', `${d.tool === 'brush' ? 'Brush' : 'Fill'} colour ${ink.c}, opacity ${pct(ink.o)}${d.tool === 'brush' ? `, ${ws.brushMM().toFixed(1)} mm across (tap to choose; drag up or down to change the size)` : ' (tap to choose; drag up or down to change the opacity)'}`);
    if (!$('#wsInkPop').hidden) this.inkSync?.();
  }

  // The Info corner (bottom right) rises above a bar docked at the bottom
  // that would cover it (the adding bar, Fold, Mirror, Draw), and goes back
  // down when the bar closes.
  placeCorner() {
    const corner = $('#wsCorner');
    if (!corner) return;
    if (!this.cornerObs) {
      const again = () => { if (!this.cornerDue) { this.cornerDue = true; requestAnimationFrame(() => { this.cornerDue = false; this.placeCorner(); }); } };
      this.cornerObs = new MutationObserver(again);
      for (const el of document.querySelectorAll('.mirror-bar, #pvAltBar, #actBar, #imgBar')) this.cornerObs.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'], childList: true, subtree: true, characterData: true });
      addEventListener('resize', again);
    }
    const H = innerHeight, cw = corner.getBoundingClientRect();
    const x0 = innerWidth - Math.max(cw.width, 50) - 14;
    let lift = 10;
    for (const el of document.querySelectorAll('.mirror-bar, #pvAltBar, #actBar, #imgBar')) {
      if (el.hidden || !el.getClientRects().length) continue;
      const b = el.getBoundingClientRect();
      if (b.right > x0 && b.top > H * 0.45) lift = Math.max(lift, H - b.top + 8);
    }
    const safe = parseFloat(getComputedStyle(corner).bottom) - (parseFloat(corner.style.getPropertyValue('--corner-lift')) || 10);
    const v = `${Math.round(lift - (lift > 10 && safe > 0 ? safe : 0))}px`;
    if (corner.style.getPropertyValue('--corner-lift') !== v) corner.style.setProperty('--corner-lift', v);
    // (on a short screen the tool groups move up to stay clear of it)
    const right = $('#wsRight');
    const cb = corner.getBoundingClientRect(), hgt = right.offsetHeight;
    const natTop = (H - hgt) / 2, natBottom = (H + hgt) / 2;
    const shift = Math.max(0, Math.min(natBottom - cb.top + 8, natTop - 64));
    const sv = `${Math.round(shift)}px`;
    if ((right.style.getPropertyValue('--right-shift') || '0px') !== sv) right.style.setProperty('--right-shift', sv);
  }

  // A long message in full, for Info (newest first). The Info button shows a
  // dot until Info is opened.
  // The latest action, for the line at the bottom of Info (its brief form;
  // the full text is under Details, Latest messages).
  // Every message in the workspace lands here: the latest one is the line at
  // the bottom of Info, the full text goes under Details. One that needs you
  // (`attention`: refused, a question, a step to take) also marks the Info
  // button until Info is opened; nothing floats over the canvas.
  noteAction(text, { attention = false } = {}) {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    // (a tool or mode merely put away right after an action does not hide
    // that action: "Cube added." stays the latest line when Done ends adding)
    const minor = /^(Placement off|Tool put down|.{1,30} put away|(Edit|Fold|Delete|Move|Rotate|Cut & Join|Mirror|Brush|Fill|Lift) off)\b/.test(t);
    if (!(minor && this.latest && !this.latest.minor && Date.now() - this.latest.at < 15000)) this.latest = { text: briefOf(t), at: Date.now(), minor, attention };
    if (attention && this.drop !== 'info') { this.attention = true; $('#wsInfoBtn')?.classList.add('attn'); }
    this.logDetail(t);
  }

  logDetail(text) {
    const t = String(text ?? '').trim();
    if (!t) return;
    this.details = this.details || [];
    if (this.details[0] && this.details[0].text === t) { this.details[0].at = Date.now(); }
    else this.details.unshift({ text: t, at: Date.now() });
    if (this.details.length > 12) this.details.length = 12;
    if (this.drop === 'info') this.render();
    else { this.unread = true; $('#wsInfoBtn')?.classList.add('unread'); }
  }

  closePicker() {
    $('#wsPickerPanel').hidden = true;
    $('#wsPickerMore').setAttribute('aria-expanded', 'false');
    $('#wsPicker3dMore').setAttribute('aria-expanded', 'false');
  }

  openPicker(kind = 'shape') {
    const ws = this.ws;
    // Choosing a shape or object takes the model: Brush or Fill goes off now
    // and stays off when the picker closes (tap it to paint again).
    ws.drawPutAway?.();
    const pk = $('#wsPickerPanel');
    pk.replaceChildren();
    this.closePicker();
    this.pickerKind = kind;
    const solid = kind === 'solid';
    const items = solid ? POLYHEDRA.map((k) => ({ key: k, name: TEMPLATES[k].name, icon: SOLID_ICON[k] })) : SHAPES.map((s) => ({ key: s.key, name: s.name, icon: `s-${s.key}` }));
    const cur = solid ? ws.state.solidType : ws.state.shapeType;
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.pick = it.key;
      b.setAttribute('aria-pressed', String(it.key === cur));
      b.innerHTML = `<svg class="i"><use href="#${it.icon}"/></svg>${it.name}`;
      b.addEventListener('click', () => { this.closePicker(); ws.setPickerType(it.key, kind); });
      pk.appendChild(b);
    }
    const more = solid ? $('#wsPicker3dMore') : $('#wsPickerMore');
    const r = more.getBoundingClientRect();
    pk.style.left = `${Math.round(r.right + 6)}px`;
    pk.style.top = `${Math.round(Math.max(60, Math.min(r.top, innerHeight - 260)))}px`;
    pk.setAttribute('aria-label', solid ? '3D Objects' : 'Shapes');
    pk.hidden = false;
    more.setAttribute('aria-expanded', 'true');
  }

  async importFile(e) {
    const app = this.app, ws = this.ws;
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (/\.json$/i.test(f.name) || f.type === 'application/json') {
      await app.solidsUI.restoreFile(f);
      return;
    }
    // (an .obj or .glb model still comes in as editable faces, added to the open project)
    const bytes = new Uint8Array(await f.arrayBuffer());
    const r = checkImport(f.name, bytes);
    this.lastImport = { name: f.name, ...r };
    if (!r.ok) {
      app.toast(`Not imported: ${f.name} is not valid. ${r.errors.join(' ')}`, 9000);
    } else if (ws.importEditable && /\.(obj|glb)$/i.test(f.name)) {
      const res = await ws.importEditable(f.name, bytes);
      this.lastImport.result = res;
      if (res.ok) app.toast(`Imported ${f.name}: ${res.faces} editable face${res.faces === 1 ? '' : 's'}, ${res.joined} joined edge${res.joined === 1 ? '' : 's'}${res.closed ? ', a closed form' : ''}${res.skipped ? `; ${res.skipped} face${res.skipped === 1 ? ' was' : 's were'} not flat and left out` : ''}. Undo takes it away.`, 7000);
      else app.toast(`Not imported: ${f.name} is a valid ${r.kind}, but ${res.why}.`, 8000);
      this.importIssue = res.ok ? null : { text: `${f.name}: ${res.why}`, ids: [] };
      this.render();
      return;
    } else {
      app.toast(`Not imported yet: ${f.name} is a valid ${r.kind} (${r.summary}), but it does not say ${r.missing.join('; nor ')}. How such files become a foldable model is still to be decided.`, 11000);
    }
    this.importIssue = { text: `${f.name}: ${r.ok ? `valid ${r.kind}, not imported yet (missing: ${r.missing.join('; ')})` : `rejected: ${r.errors.join(' ')}`}`, ids: [] };
    this.render();
  }

  // ☰ → Apply Artwork: a texture painted on this project's paint-ready OBJ
  // export, put back on the faces (uvtex.js). The outcome is Info's latest
  // line; faces left as they were are lit and named.
  async importPainting(e) {
    const app = this.app, ws = this.ws;
    const files = [...((e.target && e.target.files) || [])];
    e.target.value = '';
    if (!files.length || !ws.uvImportFiles) return;
    let r;
    try { r = await ws.uvImportFiles(files); } catch (err) { r = { ok: false, why: `it could not be read (${err && err.message ? err.message : err})` }; }
    this.lastPainting = r;
    const nm = (list) => list.map((P) => `P${P.no}`).join(', ');
    const changed = (r.changed || []).map((c) => c.panel), unmapped = r.unmapped || [];
    const flagged = [...changed, ...unmapped];
    if (!r.ok) {
      app.toast(`Artwork not applied: ${r.why}.`, 12000);
      this.importIssue = { text: `Apply Artwork: ${r.why}.${changed.length ? ` Changed since the export: ${(r.changed || []).map((c) => `P${c.panel.no} (${c.why})`).join('; ')}.` : ''}`, ids: changed.map((P) => P.id) };
      if (changed.length) ws.showFaces(changed.map((P) => P.id));
      this.render();
      return;
    }
    const n = r.faces.length;
    const parts = [`Artwork applied to ${n} face${n === 1 ? '' : 's'}`];
    if (changed.length) parts.push(`${nm(changed)} left as ${changed.length === 1 ? 'it was' : 'they were'}: changed since the export`);
    if (unmapped.length) parts.push(`${nm(unmapped)} not on the map (added after the export)`);
    if (r.missing.length) parts.push(`${r.missing.length} face${r.missing.length === 1 ? '' : 's'} on the map ${r.missing.length === 1 ? 'is' : 'are'} no longer on the model`);
    app.toast(`${parts.join('. ')}. Undo takes it away.`, flagged.length ? 9000 : 5000);
    this.logDetail(`Apply Artwork: ${r.texture.name} (${r.texture.w} × ${r.texture.h}), placed by ${r.how}, on ${nm(r.faces)}.${r.notes.length ? ` Used ${r.notes.join('; ')}.` : ''}${(r.changed || []).length ? ` Left as they were (their painting would come out stretched): ${r.changed.map((c) => `P${c.panel.no}, ${c.why}`).join('; ')}.` : ''}`);
    this.importIssue = flagged.length ? { text: `Apply Artwork: ${parts.slice(1).join('; ')}.`, ids: flagged.map((P) => P.id) } : null;
    if (flagged.length) ws.showFaces(flagged.map((P) => P.id));
    this.render();
  }

  // Info → an optional activity: Make another net for this cube.
  activityCard() {
    const ws = this.ws, app = this.app;
    const box = document.createElement('div');
    box.className = 'ws-act';
    box.id = 'wsAct';
    const h = document.createElement('h3');
    h.textContent = 'Try: Make another net for this cube';
    box.appendChild(h);
    const s = ws.netActSummary ? ws.netActSummary() : { state: 'off' };
    const btns = document.createElement('div');
    btns.className = 'act-btns';
    const button = (label, fn, main = false, act = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (main) b.className = 'pb-ok';
      if (act) b.dataset.actInfo = act;
      b.addEventListener('click', fn);
      btns.appendChild(b);
    };
    const start = () => {
      this.actConfirm = false;
      ws.netActStart();
      // on a phone the model needs the room: the activity bar takes over
      if (innerWidth < 700) this.drop = null;
      this.render();
      app.layoutChanged?.();
    };
    const p = document.createElement('p');
    if (s.state === 'on') {
      p.textContent = 'Follow the bar at the bottom of the screen. Steps:';
      box.appendChild(p);
      const ol = document.createElement('ol');
      for (const st of s.steps) {
        const li = document.createElement('li');
        li.textContent = `${st.label}${st.done ? ' ✓' : ''}`;
        if (st.done) li.className = 'done';
        if (st.now) li.className = 'now';
        ol.appendChild(li);
      }
      box.appendChild(ol);
      if (innerWidth < 700) button('Back to the model', () => { this.drop = null; this.render(); app.layoutChanged?.(); }, true, 'back');
      button('Stop', () => { ws.netActStop(false); this.render(); }, false, 'stop');
    } else if (this.actConfirm) {
      p.textContent = 'Starting lays out a new cube net and takes what is on the table away. Undo brings it back.';
      box.appendChild(p);
      button('Start', start, true, 'start');
      button('Cancel', () => { this.actConfirm = false; this.render(); }, false, 'cancel');
    } else {
      if (s.state === 'done') {
        const bits = [`Done in ${s.tries} tr${s.tries === 1 ? 'y' : 'ies'}.`];
        if (s.predOk !== null && s.predOk !== undefined) bits.push(s.predOk ? 'Your prediction was right.' : 'Your prediction was not quite right.');
        if (s.hint) bits.push('You used the hint.');
        p.textContent = bits.join(' ');
        box.appendChild(p);
        const q = document.createElement('p');
        q.textContent = `${s.question} ${s.answer ? `Your answer: “${s.answer}”` : '(no answer written)'}`;
        box.appendChild(q);
      } else {
        p.textContent = 'An optional activity: start with a cube net whose top face is yellow, move only the yellow face to a different edge, predict where its edges will meet, then fold to check.';
        box.appendChild(p);
      }
      button(s.state === 'done' ? 'Start again' : 'Start', () => {
        if (!ws.comp.isEmpty()) { this.actConfirm = true; this.render(); return; }
        start();
      }, true, 'start');
    }
    box.appendChild(btns);
    return box;
  }

  render() {
    const app = this.app, ws = this.ws;
    if (!ws || app.space !== 'solids') return;
    // Name and unsaved state
    const info = ws.projectInfo();
    const dirty = info.dirty && !!ws.changes;
    {
      const nm = $('#wsName'), key = `${info.name}|${dirty}`;
      if (nm.dataset.k !== key) {
        nm.dataset.k = key;
        nm.replaceChildren(document.createTextNode(info.name));
        if (dirty) { const s = document.createElement('span'); s.className = 'dirty'; s.textContent = 'unsaved'; nm.append(s); }
        nm.setAttribute('aria-label', `Rename project: ${info.name}${dirty ? ' (unsaved)' : ''}`);
        // (and the same title at the top of the menu, where a phone hides it)
        const mt = $('#wsMenuNameT');
        mt.replaceChildren(document.createTextNode(info.name));
        if (dirty) { const s = document.createElement('span'); s.className = 'dirty'; s.textContent = 'unsaved'; mt.append(s); }
        $('#wsMenuName').setAttribute('aria-label', `Rename project: ${info.name}${dirty ? ' (unsaved)' : ''}`);
      }
    }
    $$('#wsSceneryPanel [data-surface]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.surface === app.state.surface)));
    $$('#wsSceneryPanel [data-env]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.env === (app.environments ? app.environments.current : 'studio'))));
    $$('#wsSceneryPanel [data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === app.themeKey)));
    $$('#wsSceneryPanel [data-sound]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sound === (app.sound ? app.sound.mode : 'silent'))));
    // (the surface icons show this theme's mat and table)
    if (this.scTheme !== app.themeKey && app.theme) {
      this.scTheme = app.themeKey;
      const pnl = $('#wsSceneryPanel');
      pnl.style.setProperty('--sc-mat', app.theme.mat.base);
      pnl.style.setProperty('--sc-wood', app.theme.table.plain);
      $('#scThemeCur').textContent = app.theme.label || '';
    }
    // View mode: the button shows the current one; the menu ticks it
    const pres = app.renderer.xr.isPresenting;
    {
      const cur = !pres ? 'web' : app.state.xr === 'immersive-ar' ? 'ar' : 'vr';
      const MODES = { web: ['#w-web', 'Web', 'this screen'], ar: ['#w-ar', 'AR', 'augmented reality'], vr: ['#i-vr', 'VR', 'VR headset'] };
      const [icon, name, note] = MODES[cur];
      $('#wsSessionIcon use').setAttribute('href', icon);
      $('#wsSessionName').textContent = `View mode: ${name}`;
      $('#wsSessionBtn').title = `View mode: ${name} (${note}). Tap to choose Web, AR or VR`;
      $$('[data-session]').forEach((b) => {
        const k = b.dataset.session;
        b.setAttribute('aria-checked', String(k === cur));
        b.classList.toggle('unavailable', (k === 'vr' && !app.xrSupport?.vr) || (k === 'ar' && !app.xrSupport?.ar));
      });
    }
    // Pickers
    const placingKind = ws.placing ? ws.placing.kind : null;
    {
      const sName = shapeByKey(ws.state.shapeType).name, pName = TEMPLATES[ws.state.solidType].name;
      const p2 = $('#wsPicker'), p3 = $('#wsPicker3d');
      p2.querySelector('use').setAttribute('href', `#s-${ws.state.shapeType}`);
      p3.querySelector('use').setAttribute('href', `#${SOLID_ICON[ws.state.solidType]}`);
      $('#wsPickerName').textContent = `Shapes: ${sName}`;
      $('#wsPicker3dName').textContent = `3D Objects: ${pName}`;
      p2.title = `Shapes (2D): add a ${sName.toLowerCase()} · press near an edge to attach it; the arrow or a long press chooses another shape`;
      p3.title = `3D Objects: add a ${pName.toLowerCase()} · tap the table or a matching face; the arrow or a long press chooses another`;
      p2.setAttribute('aria-pressed', String(placingKind === 'shape'));
      p3.setAttribute('aria-pressed', String(placingKind === 'solid'));
    }
    // While adding: the picker stays lit, its choices sit with it (see
    // renderPlaceOpts), and what placing says goes to Info's latest line.
    {
      document.body.classList.toggle('placing', !!placingKind);
      if (placingKind) {
        const m = ws.placeMsg || { text: '', tone: 'info' };
        if (m.text && this.placeNoted !== m.text) { this.placeNoted = m.text; const at = m.tone === 'bad' || m.tone === 'ask'; queueMicrotask(() => this.noteAction(m.text, { attention: at })); }
      }
    }
    this.renderInk();
    this.renderImg();
    this.renderMode();
    this.renderPlaceOpts();
    // (the joystick is Cut & Join's; Move lifts with its swirl)
    { const jb = $('#wsJoy'); const ok = !!ws.joyApplies?.(); jb.hidden = !(ok && ws.palmApplies?.()); if (!ok && ws.joy) ws.joyCancel?.(); }
    $('#wsUndo').disabled = !ws.history.length;
    $('#wsRedo').disabled = !ws.canRedo();
    // Tools: Edit · Recess · Fold · Delete, then Move · Cut & Join · Mirror
    // (Move's swirl turns; Rotate has no button of its own).
    // (Preview is the ghost at the top right; its tag says what it shows.)
    {
      const pb = $('#wsPreview'), on = !!ws.previewIsOn?.(), tag = this.ghostTag();
      pb.setAttribute('aria-pressed', String(on));
      const tg = $('#wsPreviewTag');
      if (tg.textContent !== tag) tg.textContent = tag;
      pb.setAttribute('aria-label', `Preview (${tag === '2D·3D' ? '2D and 3D' : tag})${on ? ', on' : ''}`);
    }
    const recessOk = !!ws.recessEligible?.();
    // (Cut & Join: a solid seam once the green copy is ready to join)
    const joinReady = ws.state.mtool === 'cut' && !!ws.joinReady?.();
    const sig = `one|${ws.state.mtool}|${recessOk}|${joinReady}`;
    const boxes = [$('#wsTools'), $('#wsTools2')];
    if (boxes[0].dataset.sig !== sig) {
      boxes[0].dataset.sig = sig;
      boxes.forEach((box, gi) => {
        box.replaceChildren();
        for (const t of MODE_TOOLS.shape.filter((x) => x.group === gi + 1)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.mtool = t.key;
          b.title = `${t.name}: ${t.tip}`;
          b.setAttribute('aria-label', t.name);
          b.setAttribute('aria-pressed', String(ws.state.mtool === t.key || (t.key === 'move' && ws.state.mtool === 'rotate')));
          if (t.later) b.classList.add('later');
          // Recess needs a closed solid; without one it says so in Info.
          if (t.key === 'recess' && !recessOk) b.setAttribute('aria-disabled', 'true');
          b.innerHTML = `<svg class="i"><use href="#${t.key === 'cut' && joinReady ? 't-join-ready' : TOOL_ICON[t.key]}"/></svg><span class="sr">${t.name}</span>`;
          b.addEventListener('click', () => ws.setModeTool(t.key));
          box.appendChild(b);
        }
      });
    }
    // Info and Error
    const errs = ws.errorList();
    if (this.importIssue) errs.unshift(this.importIssue);
    const badge = $('#wsErrCount');
    badge.textContent = String(errs.length);
    badge.classList.toggle('bad', errs.length > 0);
    // (nothing wrong: the warning goes, Info keeps its place)
    { const eb = $('#wsErrBtn'), none = errs.length === 0 && this.drop !== 'errors'; if (eb.hidden !== none) eb.hidden = none; }
    $('#wsInfoBtn').setAttribute('aria-expanded', String(this.drop === 'info'));
    $('#wsErrBtn').setAttribute('aria-expanded', String(this.drop === 'errors'));
    // (Info and Error open beside their corner, upwards)
    this.placeCorner();
    const r = $('#wsCorner').getBoundingClientRect();
    for (const id of ['wsInfo', 'wsErrors']) { const el = $(`#${id}`); el.style.top = 'auto'; el.style.bottom = `${Math.round(Math.max(10, innerHeight - r.bottom))}px`; el.style.maxHeight = `${Math.round(Math.max(160, Math.min(innerHeight * 0.6, r.bottom - 70)))}px`; }
    const ip = $('#wsInfo');
    // (Info always opens at the top, on the geometry summary)
    const opening = ip.hidden && this.drop === 'info';
    ip.hidden = this.drop !== 'info';
    if (!ip.hidden) {
      const c = ws.infoCounts();
      const objs = ws.infoObjects();
      // The basic geometry first: of the selected object, or of everything.
      const g = ws.geoInfo ? ws.geoInfo() : { scope: 'workspace', objects: c.objects, faces: c.faces, edges: c.edges, vertices: c.vertices, symmetry: null };
      const esc = (t) => String(t).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
      const scope = g.scope === 'selected'
        ? `${g.objects === 1 ? 'Selected object' : `Selected objects (${g.objects})`} · tap empty space on the table for the whole workspace`
        : g.objects > 1 ? `Whole workspace: all ${g.objects} objects together · tap one to see it alone` : g.objects ? 'Whole workspace (one object)' : 'Whole workspace: empty';
      const sy = g.symmetry;
      const sym = !g.objects ? '—' : sy ? (sy.head ? `<b>${sy.head}</b>${sy.detail ? `<br><span style="opacity:.8">${sy.detail}</span>` : ''}` : sy.text) : 'tap one object to see its symmetry';
      ip.innerHTML = `<h3>Info</h3><div class="ws-scope" id="wsInfoScope">${scope}</div>`
        + `<dl class="ws-geo" id="wsInfoGeo"><dt>Objects</dt><dd data-k="objects">${g.objects}</dd><dt>Faces</dt><dd data-k="faces">${g.faces}</dd><dt>Edges</dt><dd data-k="edges">${g.edges}</dd><dt>Vertices</dt><dd data-k="vertices">${g.vertices}</dd><dt>Symmetry</dt><dd class="sym" data-k="symmetry">${sym}</dd></dl>`
        + `<label class="ws-switch"><input type="checkbox" id="wsFaceTags"${ws.faceTags ? ' checked' : ''}> Show face tags <span class="hint">(P1, P2, …)</span></label>`;
      $('#wsFaceTags').addEventListener('change', (e) => ws.setFaceTags?.(e.target.checked));
      this.unread = false;
      this.attention = false;
      $('#wsInfoBtn').classList.remove('unread', 'attn');
      // The technical reports under Details (no optional activities here).
      const det = document.createElement('details');
      det.className = 'ws-details';
      det.id = 'wsInfoDetails';
      det.open = !!this.infoDetailsOpen;
      const ds = document.createElement('summary');
      ds.textContent = 'Details';
      det.appendChild(ds);
      det.addEventListener('toggle', () => { this.infoDetailsOpen = det.open; });
      // Each object: what it is, its connections and the form it is in now.
      {
        const ob = document.createElement('div');
        ob.id = 'wsInfoObjects';
        ob.innerHTML = `<h3 style="margin-top:6px">Objects</h3><div style="font-size:12px;line-height:1.5">${esc(ws.infoText())} · ${c.objects} object${c.objects === 1 ? '' : 's'} on the table</div>${objs.length ? `<ul style="margin-top:4px;font-size:12px;line-height:1.45">${objs.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`;
        det.appendChild(ob);
      }
      // Latest messages: the full text of what the canvas showed briefly.
      if (this.details && this.details.length) {
        const mb = document.createElement('div');
        mb.id = 'wsInfoMsgs';
        const mh = document.createElement('h3');
        mh.textContent = 'Latest messages';
        mh.style.marginTop = '10px';
        mb.appendChild(mh);
        this.details.slice(0, 8).forEach((d, i) => {
          const row = document.createElement('div');
          row.className = 'ws-msg';
          row.style.cssText = `font-size:12px;line-height:1.45;margin-top:4px;${i ? 'opacity:.72' : ''}`;
          row.textContent = d.text;
          mb.appendChild(row);
        });
        det.appendChild(mb);
      }
      // Last layout check (after Arrange, Unfold and the like): the details.
      const ll = ws.lastLayout;
      if (ll) {
        const lb = document.createElement('div');
        const lh = document.createElement('h3');
        lh.textContent = 'Last layout check';
        lh.style.marginTop = '10px';
        const lt = document.createElement('div');
        lt.style.cssText = 'font-size:12px;line-height:1.5';
        lt.innerHTML = ll.rows.map((t) => `<div style="margin-top:3px">${t}</div>`).join('');
        lb.append(lh, lt);
        det.appendChild(lb);
      }
      // Last Unfold: one row per assembly (tap a row to look at it).
      const lu = ws.lastUnfold;
      if (lu && lu.objects && lu.objects.length) {
        const ub = document.createElement('div');
        const uh = document.createElement('h3');
        uh.textContent = 'Last Unfold';
        uh.style.marginTop = '10px';
        ub.appendChild(uh);
        const us = document.createElement('div');
        us.style.cssText = 'font-size:12px;line-height:1.5;opacity:.85;margin-bottom:2px';
        us.textContent = lu.summary;
        ub.appendChild(us);
        lu.objects.forEach((x, i) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.textContent = lu.rows[i];
          row.style.cssText = 'display:block;width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;font-size:12px;line-height:1.5;padding:3px 0;cursor:pointer';
          row.addEventListener('click', () => ws.focusObject && ws.focusObject(x.ids));
          ub.appendChild(row);
        });
        det.appendChild(ub);
      }
      // Last Alternate: one row per object, whether its net changed (tap a row to look at it).
      const la = ws.lastAlternate;
      if (la && la.objects && la.objects.length) {
        const ab = document.createElement('div');
        const ah = document.createElement('h3');
        ah.textContent = 'Last Alternate';
        ah.style.marginTop = '10px';
        ab.appendChild(ah);
        la.objects.forEach((x, i) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.textContent = la.rows[i];
          row.style.cssText = 'display:block;width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;font-size:12px;line-height:1.5;padding:3px 0;cursor:pointer';
          row.addEventListener('click', () => ws.focusObject && ws.focusObject(x.ids));
          ab.appendChild(row);
        });
        det.appendChild(ab);
      }
      // Previews: which object each is, and why one is missing.
      const rep = ws.pvReport;
      if (rep && ws.previewIsOn && ws.previewIsOn()) {
        const pb = document.createElement('div');
        const ph = document.createElement('h3');
        ph.textContent = 'Preview';
        ph.style.marginTop = '10px';
        const ul = document.createElement('ul');
        ul.style.marginTop = '4px';
        for (const r of rep) {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button';
          const as = r.kind === '2d' ? 'its net' : r.kind === 'live' ? 'as it is now (3D)' : r.kind === '3d' ? 'its folded form (3D)' : '';
          b.textContent = `Object ${r.k + 1} (${r.name}, ${r.faces} faces): ${r.state === 'shown' ? `shown${as ? `: ${as}` : ''}` : r.state === 'overlap' ? `shown, ${r.reason}` : `not shown: ${r.reason}`}`;
          b.addEventListener('click', () => { ws.focusObject(r.ids); if (innerWidth < 700) { this.drop = null; this.render(); } });
          li.appendChild(b);
          ul.appendChild(li);
        }
        pb.append(ph, ul);
        det.appendChild(pb);
      }
      // Speed on this device (what the last few actions took).
      const pt = ws.perfText ? ws.perfText() : [];
      if (pt.length) {
        const pb = document.createElement('div');
        const ph = document.createElement('h3');
        ph.textContent = 'Speed on this device';
        ph.style.marginTop = '10px';
        const pl = document.createElement('div');
        pl.style.cssText = 'opacity:.85;font-size:12px;line-height:1.5';
        pl.innerHTML = pt.map((t) => `<div>${t}</div>`).join('');
        pb.append(ph, pl);
        det.appendChild(pb);
      }
      // Last Refold: the full report. Tapping a row shows its edges (orange)
      // and the faces in the way (red, numbered) on the model.
      const lr = ws.lastRefold;
      if (lr) {
        const box = document.createElement('div');
        box.className = 'ws-refold';
        const h = document.createElement('h3');
        h.textContent = 'Last Refold';
        h.style.marginTop = '10px';
        const sum = document.createElement('div');
        sum.textContent = lr.summary;
        box.append(h, sum);
        for (const sec of lr.sections) {
          const t = document.createElement('div');
          t.textContent = sec.title;
          t.style.cssText = 'margin-top:6px;opacity:.8';
          const ul = document.createElement('ul');
          ul.style.marginTop = '4px';
          for (const row of sec.rows) {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.refoldRow = '';
            b.textContent = row.text;
            b.addEventListener('click', () => {
              ws.focusRefold(row);
              // On a narrow screen the list would hide the model: close it.
              if (innerWidth < 700) { this.drop = null; this.render(); }
            });
            li.appendChild(b);
            ul.appendChild(li);
          }
          box.append(t, ul);
        }
        det.appendChild(box);
      }
      if (det.children.length > 1) ip.appendChild(det);
      // The latest action, in one short line at the bottom.
      const lt = document.createElement('div');
      lt.className = 'ws-latest';
      lt.id = 'wsInfoLatest';
      lt.innerHTML = `<b>Latest action:</b> ${this.latest ? esc(this.latest.text) : 'nothing yet'}`;
      if (this.latest && this.latest.attention) lt.classList.add('attn');
      ip.appendChild(lt);
      if (opening) ip.scrollTop = 0;
    }
    const ep = $('#wsErrors');
    ep.hidden = this.drop !== 'errors';
    if (!ep.hidden) {
      ep.replaceChildren();
      const h = document.createElement('h3');
      h.textContent = errs.length ? `${errs.length} issue${errs.length === 1 ? '' : 's'}` : 'No issues';
      ep.appendChild(h);
      const ul = document.createElement('ul');
      for (const it of errs) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = it.text;
        b.addEventListener('click', () => { if (it.ids && it.ids.length) ws.focusIds(it.ids); });
        li.appendChild(b);
        ul.appendChild(li);
      }
      ep.appendChild(ul);
    }
  }
}
