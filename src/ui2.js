import { SHAPES, shapeByKey } from './solids/pieces.js';
import { MODE_TOOLS, POLYHEDRA } from './solids/modes.js';
import { TEMPLATES } from './solids/polyhedra.js';
import { checkImport } from './solids/importcheck.js';
import { ART_COLORS } from './solids/art.js';

// The workspace interface: menu (top left), net tools (top), Web / AR / VR
// (top right), the Shapes and 3D Objects pickers with From Gallery and
// Undo / Redo (left), the tools with Info and Error (right), and, while
// adding, the bar at the bottom. One workspace: no Shape / Solid modes.

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const TOOL_ICON = { modify: 't-modify', remove: 't-remove', move: 't-move', rotate: 't-rotate', fold: 't-fold', cut: 't-join', mirror: 't-mirror' };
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
    const setMenu = (open) => { menu.hidden = !open; $('#wsMenuBtn').setAttribute('aria-expanded', String(open)); };
    on('#wsMenuBtn', (e) => { e.stopPropagation(); setMenu(menu.hidden); this.render(); });
    document.addEventListener('pointerdown', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !$('#wsMenuBtn').contains(e.target)) setMenu(false);
      const pk = $('#wsPickerPanel');
      if (!pk.hidden && !pk.contains(e.target) && !['#wsPicker', '#wsPickerMore', '#wsPicker3d', '#wsPicker3dMore'].some((q) => $(q).contains(e.target))) this.closePicker();
    }, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setMenu(false); this.closePicker(); } });
    const item = (sel, fn) => on(sel, () => { setMenu(false); fn(); });
    const sui = app.solidsUI;
    item('#wsNew', () => sui.protect(() => { ws.newEmpty(); app.toast('New: an empty workspace. Tap Shapes (or 3D Objects) on the left, then the table, to place the first piece.', 5000); }));
    item('#wsOpen', () => sui.openGallery());
    item('#wsSave', () => sui.saveProject());
    item('#wsSaveAs', () => {
      const inp = $('#saveName');
      const cur = ws.projectInfo().name;
      sui.afterSave = null;
      inp.value = cur === 'Untitled' ? ws.autoName() : `${cur} copy`;
      $('#saveDialog').hidden = false;
      inp.focus(); inp.select();
    });
    item('#wsExport', () => $('#exportShellBtn').click());
    item('#wsImport', () => sui.protect(() => $('#wsImportFile').click()));
    item('#wsHelp', () => { $('#helpDialog').hidden = false; });
    $('#wsImportFile').addEventListener('change', (e) => this.importFile(e));
    $$('[data-surface]').forEach((b) => b.addEventListener('click', () => { app.setSurface(b.dataset.surface); this.render(); }));
    $$('[data-env]').forEach((b) => b.addEventListener('click', () => { app.setEnvironment?.(b.dataset.env); this.render(); }));
    // Net tools (top)
    // Pressed while the model is still moving: the motion hurries to its end
    // and the new action starts from there (no jump to the end pose).
    // Unfold is one tap: each assembly keeps a layout that already works, else gets a single net, else a split with the fewest extra cuts (details in Info → Last Unfold).
    // (each turns the Preview off at once, before the action starts)
    for (const id of ['#wsUnfold', '#wsRefold', '#wsArrange', '#wsAlternate']) on(id, () => ws.previewOff?.(id.slice(3).toLowerCase()));
    on('#wsUnfold', () => { app.toast('Unfolding: looking for a net that does not overlap…', 9000); setTimeout(() => ws.later(() => ws.unfoldNets('auto')), 60); });
    on('#wsRefold', () => ws.later(() => ws.topRefold()));
    on('#wsArrange', () => ws.later(() => ws.arrangeAll()));
    on('#wsAlternate', () => ws.later(() => ws.alternateNet()));
    // Web / AR / VR
    $$('[data-session]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.session;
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
    // The bar while adding
    $$('[data-place-mode]').forEach((b) => b.addEventListener('click', () => ws.setPlaceLoose(b.dataset.placeMode === 'loose')));
    on('#wsPlaceDone', () => ws.cancelPlacing());
    on('#wsPlaceOk', () => ws.confirmPlace());
    on('#wsPlaceNo', () => ws.cancelConfirm());
    on('#wsGallery', () => (ws.addFromSaved ? sui.openGallery('add') : app.toast('From Gallery is not available in this build.', 4000)));
    // Brush and Fill (left), and the round colour control while drawing
    on('#wsBrush', () => ws.drawButton('brush'));
    on('#wsFill', () => ws.drawButton('fill'));
    on('#wsLift', () => ws.setLift(!ws.liftOn));
    on('#wsMulti', () => ws.setMulti?.(!ws.multiOn));
    this.initInk();
    on('#wsUndo', () => app.actions.undo());
    on('#wsRedo', () => app.actions.redo());
    // Right: Info and Error
    on('#wsPreview', () => ws.setModeTool('preview'));
    on('#wsInfoBtn', () => { this.drop = this.drop === 'info' ? null : 'info'; this.render(); app.layoutChanged?.(); });
    on('#wsErrBtn', () => { this.drop = this.drop === 'errors' ? null : 'errors'; this.render(); app.layoutChanged?.(); });
  }

  // ---------------------------------------------------------------- drawing

  // The round control while drawing: a tap opens the palette, a drag up or
  // down sets the opacity of the next stroke or fill. A tap outside the open
  // palette only closes it (on the canvas it paints nothing and does not stop
  // drawing).
  initInk() {
    const ws = this.app.solids;
    const btn = $('#wsInk'), pal = $('#wsInkPal'), tag = $('#wsInkTag');
    const sw = $('#wsInkSw');
    const NAMES = { '#202026': 'Black', '#8a8f99': 'Grey', '#ffffff': 'White', '#8a5a36': 'Brown', '#e03a3a': 'Red', '#f08a24': 'Orange', '#f2d024': 'Yellow', '#3aa655': 'Green', '#2f78d6': 'Blue', '#8a4fd0': 'Purple' };
    const light = (c) => { const n = parseInt(c.slice(1), 16); return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150; };
    ART_COLORS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.inkColour = c; b.style.background = c; b.setAttribute('aria-label', NAMES[c] || `Colour ${c}`); b.title = NAMES[c] || c; b.setAttribute('aria-pressed', 'false');
      b.style.setProperty('--mark', light(c) ? '#202026' : '#ffffff');
      b.addEventListener('click', () => { ws.setInk('c', c); this.inkClose(); });
      sw.appendChild(b);
    });
    // ⋯: the rest (Brush or Pen, width, All matching, Turn art, Clear), in the same box
    const more = document.createElement('button');
    more.type = 'button'; more.id = 'wsInkMoreBtn'; more.className = 'ink-morebtn';
    more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', 'wsInkMore');
    more.title = 'More: Brush or Pen, width, All matching, Turn art, Clear';
    more.innerHTML = '<span aria-hidden="true">⋯</span><span class="sr">More options</span>';
    more.addEventListener('click', () => {
      const box = $('#wsInkMore');
      box.hidden = !box.hidden;
      more.setAttribute('aria-expanded', String(!box.hidden));
      this.inkPlace();
    });
    sw.appendChild(more);
    $$('[data-ink-style]').forEach((b) => b.addEventListener('click', () => ws.setInk('style', b.dataset.inkStyle, 'brush')));
    $$('[data-ink-width]').forEach((b) => b.addEventListener('click', () => ws.setInk('width', Number(b.dataset.inkWidth), 'brush')));
    $('#wsInkScope').addEventListener('click', () => ws.setDrawOption('scope', ws.state.draw.scope === 'all' ? 'one' : 'all'));
    $('#wsInkTurn').addEventListener('click', () => { ws.setDrawOption('turn', !ws.state.draw.turn); this.inkClose(); });
    $('#wsInkClear').addEventListener('click', () => { this.inkClose(); ws.drawClear(); });
    let drag = null, tagT = 0;
    const showTag = () => {
      const d = ws.state.draw, ink = ws.drawInk();
      tag.textContent = `${d.tool === 'brush' ? 'Brush' : 'Fill'} opacity ${Math.round(ink.o * 100)}%`;
      tag.hidden = false;
      const r = btn.getBoundingClientRect();
      tag.style.left = `${Math.round(r.right + 10)}px`;
      tag.style.top = `${Math.round(r.top + r.height / 2 - tag.offsetHeight / 2)}px`;
      clearTimeout(tagT);
    };
    const hideTag = (ms = 900) => { clearTimeout(tagT); tagT = setTimeout(() => { tag.hidden = true; }, ms); };
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      drag = { id: e.pointerId, y0: e.clientY, o0: ws.drawInk().o, moved: false };
    });
    btn.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y0;
      if (!drag.moved && Math.abs(dy) < 7) return;
      if (!drag.moved) { drag.moved = true; this.inkClose(); }
      ws.setInk('o', drag.o0 - dy / 160);   // up: more opaque
      showTag();
    });
    const up = (e, cancel) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (d.moved) { hideTag(); ws.app.toast(`${ws.state.draw.tool === 'brush' ? 'Brush' : 'Fill'} opacity ${Math.round(ws.drawInk().o * 100)}% for the next ${ws.state.draw.tool === 'brush' ? 'strokes' : 'fills'} (earlier ones keep theirs).`, 2500); }
      else if (!cancel) this.inkToggle();
    };
    btn.addEventListener('pointerup', (e) => up(e, false));
    btn.addEventListener('pointercancel', (e) => up(e, true));
    // keyboard: Enter / Space open the palette, the arrow keys step the opacity
    btn.addEventListener('click', (e) => { if (e.detail === 0) this.inkToggle(); });
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      ws.setInk('o', ws.drawInk().o + (e.key === 'ArrowUp' ? 0.05 : -0.05));
      showTag(); hideTag(1200);
    });
    const swallow = new Set();
    addEventListener('pointerdown', (e) => {
      if (pal.hidden || pal.contains(e.target) || btn.contains(e.target)) return;
      this.inkClose();
      if (e.target === this.app.renderer.domElement) { swallow.add(e.pointerId); e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);
    for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
      addEventListener(type, (e) => {
        if (!swallow.has(e.pointerId)) return;
        if (type !== 'pointermove') swallow.delete(e.pointerId);
        e.stopImmediatePropagation();
      }, true);
    }
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pal.hidden) { this.inkClose(); btn.focus(); } });
    addEventListener('resize', () => { if (!pal.hidden) this.inkPlace(); });
  }

  inkToggle() { if ($('#wsInkPal').hidden) this.inkOpen(); else this.inkClose(); }
  inkOpen() {
    const ws = this.app.solids;
    if (!ws.drawIsOn?.()) return;
    $('#wsInkPal').hidden = false;
    $('#wsInkMore').hidden = true;   // opens as the colour grid alone
    $('#wsInkMoreBtn')?.setAttribute('aria-expanded', 'false');
    $('#wsInk').setAttribute('aria-expanded', 'true');
    this.renderInk();
    this.inkPlace();
  }
  inkClose() {
    const pal = $('#wsInkPal');
    if (pal.hidden) return;
    pal.hidden = true;
    $('#wsInk').setAttribute('aria-expanded', 'false');
  }
  // beside the round control, inside the window
  inkPlace() {
    const pal = $('#wsInkPal'), r = $('#wsInk').getBoundingClientRect();
    const w = pal.offsetWidth, h = pal.offsetHeight;
    let left = r.right + 10;
    if (left + w > innerWidth - 8) left = Math.max(8, innerWidth - w - 8);
    const top = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), Math.max(8, innerHeight - h - 8));
    pal.style.left = `${Math.round(left)}px`;
    pal.style.top = `${Math.round(top)}px`;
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
      b.title = `${t === 'brush' ? `Brush (${d.brush.style === 'pen' ? 'Pen' : 'tapered'})` : 'Fill'}: ${d[t].c}, ${pct(d[t].o)}${on ? ' (tap again to finish)' : ''}`;
    }
    const btn = $('#wsInk');
    btn.hidden = !d.on;
    if (!d.on) { this.inkClose(); $('#wsInkTag').hidden = true; return; }
    const ink = d[d.tool];
    btn.style.setProperty('--ink-col', rgba(ink.c, ink.o));
    btn.querySelector('.ink-pct').textContent = ink.o < 1 ? pct(ink.o) : '';
    $('#wsInkSr').textContent = `${d.tool === 'brush' ? 'Brush' : 'Fill'} colour ${ink.c}, opacity ${pct(ink.o)}`;
    $('#wsInkName').textContent = d.tool === 'brush' ? 'Brush colour' : 'Fill colour';
    $('#wsInkPal').setAttribute('aria-label', d.tool === 'brush' ? 'Brush colour' : 'Fill colour');
    $('#wsInkOp').textContent = `Opacity ${pct(ink.o)}`;
    $$('[data-ink-colour]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.inkColour === ink.c)));
    $('#wsInkBrushRow').hidden = d.tool !== 'brush';
    $$('[data-ink-style]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.inkStyle === d.brush.style)));
    $$('[data-ink-width]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.inkWidth) === d.brush.width)));
    $('#wsInkScope').setAttribute('aria-pressed', String(d.scope === 'all'));
    $('#wsInkTurn').setAttribute('aria-pressed', String(!!d.turn));
    if (!$('#wsInkPal').hidden) this.inkPlace();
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
      for (const el of document.querySelectorAll('#wsPlaceBar, .mirror-bar, #pvAltBar')) this.cornerObs.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'], childList: true, subtree: true, characterData: true });
      addEventListener('resize', again);
    }
    const H = innerHeight, cw = corner.getBoundingClientRect();
    const x0 = innerWidth - Math.max(cw.width, 50) - 14;
    let lift = 10;
    for (const el of document.querySelectorAll('#wsPlaceBar, .mirror-bar, #pvAltBar')) {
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
    if (/\.json$/i.test(f.name)) {
      let data = null;
      try { data = JSON.parse(await f.text()); } catch { app.toast('That file could not be read as a saved model.'); return; }
      ws.importProject(data, f.name);
      return;
    }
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

  render() {
    const app = this.app, ws = this.ws;
    if (!ws || app.space !== 'solids') return;
    // Name and unsaved state
    const info = ws.projectInfo();
    const dirty = info.dirty && !!ws.changes;
    $('#wsName').innerHTML = '';
    $('#wsName').append(document.createTextNode(info.name));
    if (dirty) { const s = document.createElement('span'); s.className = 'dirty'; s.textContent = 'unsaved'; $('#wsName').append(s); }
    $$('[data-surface]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.surface === app.state.surface)));
    $$('[data-env]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.env === (app.environments ? app.environments.current : 'studio'))));
    // Session
    const pres = app.renderer.xr.isPresenting;
    $$('[data-session]').forEach((b) => {
      const k = b.dataset.session;
      b.setAttribute('aria-pressed', String(k === 'web' ? !pres : false));
      b.classList.toggle('unavailable', (k === 'vr' && !app.xrSupport?.vr) || (k === 'ar' && !app.xrSupport?.ar));
    });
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
    // The bar while adding
    {
      const bar = $('#wsPlaceBar');
      document.body.classList.toggle('placing', !!placingKind);
      bar.hidden = !placingKind;
      if (placingKind) {
        const solid = placingKind === 'solid';
        const name = solid ? TEMPLATES[ws.state.solidType].name : shapeByKey(ws.state.shapeType).name;
        $('#wsPlaceIcon').setAttribute('href', `#${solid ? SOLID_ICON[ws.state.solidType] : `s-${ws.state.shapeType}`}`);
        $('#wsPlaceName').textContent = name;
        const ask = !!ws.placeConfirm;
        $('#wsPlaceMode').hidden = solid || ask;
        $$('[data-place-mode]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.placeMode === 'loose') === !!ws.placeLoose)));
        $('#wsPlaceOk').hidden = !ask;
        $('#wsPlaceNo').hidden = !ask;
        $('#wsPlaceDone').hidden = ask;
        const m = ws.placeMsg || { text: '', tone: 'info' };
        const msg = $('#wsPlaceMsg');
        if (msg.textContent !== m.text) msg.textContent = m.text;
        msg.dataset.tone = m.tone;
      }
    }
    this.renderInk();
    { const mb = $('#wsMulti'); const ok = !!ws.multiApplies?.(); mb.hidden = !ok; mb.setAttribute('aria-pressed', String(!!ws.multiOn)); }
    { const lb = $('#wsLift'); const ok = !!ws.liftApplies?.(); if (!ok && ws.liftOn) ws.liftOn = false; lb.hidden = !ok; lb.setAttribute('aria-pressed', String(!!ws.liftOn)); }
    $('#wsUndo').disabled = !ws.history.length;
    $('#wsRedo').disabled = !ws.canRedo();
    // Tools: Edit · Fold · Delete, then Move · Rotate · Cut & Join · Mirror.
    // (Preview is one toggle under the left toolbar, for the 2D and 3D views.)
    { const pb = $('#wsPreview'); if (pb) pb.setAttribute('aria-pressed', String(!!ws.previewIsOn?.())); }
    const sig = `one|${ws.state.mtool}`;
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
          b.setAttribute('aria-pressed', String(ws.state.mtool === t.key));
          if (t.later) b.classList.add('later');
          b.innerHTML = `<svg class="i"><use href="#${TOOL_ICON[t.key]}"/></svg><span class="sr">${t.name}</span>`;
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
    $('#wsInfoBtn').setAttribute('aria-expanded', String(this.drop === 'info'));
    $('#wsErrBtn').setAttribute('aria-expanded', String(this.drop === 'errors'));
    // (Info and Error open beside their corner, upwards)
    this.placeCorner();
    const r = $('#wsCorner').getBoundingClientRect();
    for (const id of ['wsInfo', 'wsErrors']) { const el = $(`#${id}`); el.style.top = 'auto'; el.style.bottom = `${Math.round(Math.max(10, innerHeight - r.bottom))}px`; el.style.maxHeight = `${Math.round(Math.max(160, Math.min(innerHeight * 0.6, r.bottom - 70)))}px`; }
    const ip = $('#wsInfo');
    ip.hidden = this.drop !== 'info';
    if (!ip.hidden) {
      const c = ws.infoCounts();
      const objs = ws.infoObjects();
      ip.innerHTML = `<h3>Info</h3><div>${ws.infoText()}</div>${objs.length ? `<ul style="margin-top:6px">${objs.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}<div style="opacity:.75;margin-top:4px">${c.objects} object${c.objects === 1 ? '' : 's'} on the table</div>`;
      this.unread = false;
      $('#wsInfoBtn').classList.remove('unread');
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
        ip.appendChild(mb);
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
        ip.appendChild(lb);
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
        ip.appendChild(ub);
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
        ip.appendChild(ab);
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
        ip.appendChild(pb);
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
        ip.appendChild(pb);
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
        ip.appendChild(box);
      }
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
