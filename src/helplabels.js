// Help (?): the round glass button under the view mode (Web App) at the top
// right. A tap turns it saffron and opens the frosted-glass toolbars, so each
// control shows its label inside it, beside its icon: the left column grows
// to the right, the right column and Info to the left, Undo and Redo upward,
// the top-right group toward the centre, and the round control at the left
// becomes a pill saying what its next tap does. The icons stay where they are
// (the top-right group, on a wide screen, opens toward the centre). Where the
// screen is narrow the labels wrap onto two lines, then shorten; the top bar's
// labels go under the icons, or (top right) small inside the button.
//
// The labels go after 5 s, on a second tap of ?, or on any other tap or click,
// and that tap still does what it does: a tap on a label is a tap on its
// control, and the toolbars close once the tap is over (a drag closes them at
// once). ? leaves the tool or picker in use on.

const $ = (s) => document.querySelector(s);
const SHOW_MS = 5000;

// [control, label, short label]
const FIXED = [
  ['#wsMenuBtn', 'Project menu', 'Project menu'],
  ['#wsPreview', 'Preview (2D/3D)', 'Preview'],
  ['#wsScenery', 'Scene and sound', 'Scenery'],
  ['#wsSessionBtn', 'Switch view mode', 'View'],
  ['#wsHelpTips', 'Help', 'Help'],
  ['#wsPicker', 'Add 2D shape', 'Add 2D'],
  ['#wsPickerMore', 'More 2D shapes', 'More'],
  ['#wsPicker3d', 'Add 3D solid', 'Add 3D'],
  ['#wsPicker3dMore', 'More 3D solids', 'More'],
  ['#wsImage', 'Texture: material or photo', 'Texture'],
  ['#wsBrush', 'Draw on surface', 'Draw'],
  ['#wsFill', 'Fill with colour', 'Fill'],
  ['#wsUndo', 'Undo', 'Undo'],
  ['#wsRedo', 'Redo', 'Redo'],
  ['#wsInfoBtn', 'Workspace info', 'Info'],
  ['#wsErrBtn', 'Show errors', 'Errors'],
];
const TOOLS = {
  modify: ['Edit edges and vertices', 'Edit'],
  recess: ['Recess / Chamfer', 'Recess'],
  fold: ['Fold or unfold', 'Fold'],
  remove: ['Delete shape/object', 'Delete'],
  move: ['Move or rotate', 'Move'],
  rotate: ['Move or rotate', 'Move'],
  cut: ['Split or join', 'Split / join'],
  mirror: ['Mirror shape/form', 'Mirror'],
};
// How far the side labels give way on a narrow screen: one line; two lines
// within a width; the pickers' short words (their two labels share one
// row); then short words everywhere.
const LEVELS = [
  { short: false, max: 0 },
  { short: false, max: 120 },
  { short: false, max: 86 },
  { short: 'pick', max: 86 },
  { short: 'pick', max: 72 },
  { short: true, max: 72 },
  { short: true, max: 60 },
];

const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
const shown = (el) => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none';
const meet = (a, b, pad = 0) => a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad;

export class HelpLabels {
  constructor(ui) {
    this.ui = ui;
    this.app = ui.app;
    this.ws = ui.ws;
    this.on = false;
    this.showMs = SHOW_MS;
    this.bar = $('#wsHelpBar');
    this.btn = $('#wsHelpTips');
    if (!this.bar || !this.btn) return;
    this.btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle(!this.on);
    });
    // Any other tap or click closes them. On a control it waits until the tap
    // is over, so the tap lands on the control it began on.
    window.addEventListener('pointerdown', (e) => {
      if (!this.on || this.bar.contains(e.target)) return;
      if (this.labelled(e.target)) {
        clearTimeout(this.timer);
        this.pending = { id: e.pointerId, x: e.clientX, y: e.clientY };
        // (should the tap never end here, they still close)
        this.timer = setTimeout(() => this.toggle(false), 1500);
        return;
      }
      this.toggle(false);
    }, true);
    window.addEventListener('pointermove', (e) => {
      const p = this.pending;
      if (p && e.pointerId === p.id && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) this.toggle(false);
    }, true);
    const up = (e) => {
      const p = this.pending;
      if (!p || e.pointerId !== p.id) return;
      p.up = true;
      // (no click follows a long press or a cancelled touch)
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.toggle(false), 450);
    };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('click', (e) => {
      if (!this.on || this.bar.contains(e.target)) return;
      setTimeout(() => this.toggle(false), 0);
    }, true);
    window.addEventListener('keydown', (e) => { if (this.on && e.key === 'Escape') this.toggle(false); });
    window.addEventListener('resize', () => { if (this.on) this.toggle(false); this.place(); });
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.place());
      for (const id of ['wsTopRight', 'wsSession']) { const el = document.getElementById(id); if (el) ro.observe(el); }
    }
    // (a tool chosen while they show rebuilds its buttons: label them again)
    this.app.listeners?.add(() => { if (this.on && !this.busy) this.refresh(); });
    this.place();
  }

  // A control that shows a label now.
  labelled(t) {
    const c = t?.closest?.('button, [role="button"], [role="application"]');
    return !!c && !c.disabled && !!c.querySelector(':scope > .hl');
  }

  // ? sits under the view-mode button, centred on it; it opens to the left.
  place() {
    const s = $('#wsSession');
    if (!s || !this.bar || this.on) return;
    const r = rectOf(s);
    if (r.width < 2) return;
    const w = this.bar.offsetWidth || 48, vw = document.documentElement.clientWidth;
    const right = Math.max(4, Math.min(vw - 4 - w, vw - (r.left + r.width / 2) - w / 2));
    this.bar.style.left = 'auto';
    this.bar.style.right = `${Math.round(right)}px`;
    this.bar.style.top = `${Math.round(r.bottom + 6)}px`;
  }

  toggle(on) {
    clearTimeout(this.timer);
    this.pending = null;
    on = !!on && document.body.classList.contains('ws') && !this.app.renderer?.xr?.isPresenting;
    if (on === this.on) { this.btn.setAttribute('aria-pressed', String(on)); return; }
    if (on) this.open();
    else this.close();
    this.btn.setAttribute('aria-pressed', String(this.on));
  }

  open() {
    const body = document.body;
    // where things are before they open, so they stay there
    const left = $('#wsLeft');
    left.style.setProperty('--hl-left-w', `${left.offsetWidth}px`);
    for (const el of left.querySelectorAll(':scope > .ws-lift')) el.style.setProperty('--lx', `${el.offsetLeft}px`);
    for (const m of left.querySelectorAll('.ws-more')) m.style.setProperty('--more-x', `${m.offsetLeft}px`);
    this.on = true;
    this.busy = true;
    body.classList.add('help-on');
    this.level = 0;
    this.top = 'wide';
    this.refresh();
    this.busy = false;
    this.timer = setTimeout(() => this.toggle(false), this.showMs);
  }

  close() {
    this.on = false;
    document.body.classList.remove('help-on', 'help-wide', 'help-narrow', 'help-wrap');
    document.body.style.removeProperty('--hl-max');
    for (const el of document.querySelectorAll('.hl-pinned')) { el.style.removeProperty('margin-left'); el.style.removeProperty('min-width'); el.classList.remove('hl-pinned'); }
    // the view is framed again (it kept still while the toolbars were open)
    this.app.layoutChanged?.();
  }

  // Label every control in view, then find the widest form that fits.
  refresh() {
    const body = document.body;
    this.busy = true;
    // the top bar: beside the icons where the row has room, else under them
    body.classList.remove('help-narrow');
    body.classList.add('help-wide');
    this.top = 'wide';
    this.fill(LEVELS[0]);
    if (this.topClash()) { body.classList.remove('help-wide'); body.classList.add('help-narrow'); this.top = 'narrow'; this.fill(LEVELS[0]); }
    // the sides: wrap, then shorten, until nothing meets
    let lv = 0;
    for (; lv < LEVELS.length; lv++) {
      this.fill(LEVELS[lv]);
      if (!this.sideClash()) break;
    }
    this.level = Math.min(lv, LEVELS.length - 1);
    if (lv >= LEVELS.length) this.fill(LEVELS[this.level]);
    this.busy = false;
  }

  label(el, full, short, lv, cls = '') {
    if (!el) return null;
    let s = el.querySelector(':scope > .hl');
    if (!s) {
      s = document.createElement('span');
      s.setAttribute('aria-hidden', 'true');
      el.appendChild(s);
    }
    s.className = `hl${cls ? ` ${cls}` : ''}`;
    const narrowTop = this.top === 'narrow' && /^(wsPreview|wsScenery|wsSessionBtn)$/.test(el.id);
    const text = lv.short === true || (lv.short === 'pick' && /^wsPicker/.test(el.id)) || narrowTop ? short : full;
    if (s.textContent !== text || s.childElementCount) s.textContent = text;
    return s;
  }

  fill(lv) {
    const body = document.body;
    if (lv.max) { body.classList.add('help-wrap'); body.style.setProperty('--hl-max', `${lv.max}px`); }
    else { body.classList.remove('help-wrap'); body.style.removeProperty('--hl-max'); }
    for (const [sel, full, short] of FIXED) this.label($(sel), full, short, lv);
    for (const b of document.querySelectorAll('#wsTools button, #wsTools2 button')) {
      const t = TOOLS[b.dataset.mtool] || [b.getAttribute('aria-label') || '', b.getAttribute('aria-label') || ''];
      this.label(b, t[0], t[1], lv);
    }
    this.roundLabels();
    this.pinPickers();
  }

  // The round control's pill: what its next tap does.
  roundLabels() {
    const ws = this.ws;
    const lines = (el, ls, tick) => {
      if (!el) return;
      let s = el.querySelector(':scope > .hl');
      if (!s) { s = document.createElement('span'); s.setAttribute('aria-hidden', 'true'); el.appendChild(s); }
      s.className = 'hl hl-pill';
      s.replaceChildren(...ls.map((t, i) => {
        const l = document.createElement('span');
        l.className = 'hl-line';
        l.textContent = t;
        if (tick && i === ls.length - 1) { const k = document.createElement('b'); k.className = 'hl-tick'; k.textContent = '✓'; l.appendChild(k); }
        return l;
      }));
    };
    const k = ws.roundKind?.(), on = !!ws.roundOn?.();
    const R = {
      edit: [['Allow new folds'], on],
      recess: [[on ? 'Hide guides' : 'Show guides']],
      fold: [[on ? 'Fold' : 'Unfold']],
      delete: [[on ? 'Delete whole object' : 'Delete a face']],
      move: [on ? ['Tap to slide', '↕ Drag to lift'] : ['Tap to rotate']],
      layouts: [['Try another net']],
      merge: [[on ? 'Merge off' : 'Merge panels']],
    }[k];
    if (R) lines($('#wsMode'), R[0], R[1]);
    const brush = ws.state?.draw?.tool !== 'fill';
    lines($('#wsInk'), ['Tap for colour', brush ? '↕ Brush size' : '↕ Opacity']);
    lines($('#wsJoy'), ['Lift and slide']);
  }

  // A picker's label sits right of its arrow (which stays put), the arrow's
  // own label under it.
  pinPickers() {
    for (const [p, m] of [['#wsPicker', '#wsPickerMore'], ['#wsPicker3d', '#wsPicker3dMore']]) {
      const pick = $(p), more = $(m);
      const pl = pick?.querySelector(':scope > .hl'), ml = more?.querySelector(':scope > .hl');
      if (!pl || !ml || !shown(pick)) continue;
      pl.classList.add('hl-pinned');
      pl.style.marginLeft = '0px';
      pl.style.minWidth = '0px';
      const x = rectOf(more).right + 8 - rectOf(pl).left;
      pl.style.marginLeft = `${Math.max(0, Math.round(x))}px`;
      pl.style.minWidth = `${Math.ceil(ml.scrollWidth)}px`;
    }
  }

  // Does the top row run into itself?
  topClash() {
    const tr = $('#wsTopRight'), top = $('#wsTop'), menu = $('#wsMenuBar');
    const a = rectOf(tr), b = shown(top) ? rectOf(top) : null, c = shown(menu) ? rectOf(menu) : null;
    const vw = document.documentElement.clientWidth;
    if (a.left < 4 || a.right > vw) return true;
    if (b && a.left < b.right + 8) return true;
    if (c && a.left < c.right + 8) return true;
    // (the menu and the net tools sit close on a narrow phone: they only must not meet)
    if (b && c && b.left < c.right - 0.5) return true;
    return this.clipped(['#wsTop', '#wsTopRight', '#wsMenuBar', '#wsHelpBar']);
  }

  // Does an opened group meet another, run off the screen, or cut a label?
  sideClash() {
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const leftR = [...document.querySelectorAll('#wsLeft > .glass, #wsUndoRow')].filter(shown).map((el) => {
      let r = rectOf(el);
      const pill = el.matches('.ws-lift') ? el.querySelector(':scope > .hl') : null;
      if (pill && shown(pill)) { const p = rectOf(pill); r = { left: r.left, top: Math.min(r.top, p.top), right: Math.max(r.right, p.right), bottom: Math.max(r.bottom, p.bottom) }; }
      for (const m of el.querySelectorAll('.ws-more')) { const q = rectOf(m), ql = m.querySelector(':scope > .hl'); r = { ...r, right: Math.max(r.right, q.right, ql ? rectOf(ql).right : 0) }; }
      return r;
    });
    const rightR = [...document.querySelectorAll('#wsTools, #wsTools2, #wsCorner > .glass')].filter(shown).map(rectOf);
    const topR = [...document.querySelectorAll('#wsMenuBar, #wsTop, #wsTopRight, #wsHelpBar')].filter(shown).map(rectOf);
    for (const r of [...leftR, ...rightR]) if (r.left < 2 || r.right > vw - 2 || r.top < 2 || r.bottom > vh - 2) return true;
    for (const a of leftR) for (const b of [...rightR, ...topR]) if (meet(a, b, 8)) return true;
    for (const a of rightR) for (const b of topR) if (meet(a, b, 6)) return true;
    return this.clipped(['#wsLeft', '#wsRight', '#wsCorner', '#wsUndoRow']);
  }

  // A label cut off: wider or taller than it can show.
  clipped(sels) {
    for (const sel of sels) {
      for (const s of document.querySelectorAll(`${sel} .hl, ${sel} .lbl`)) {
        if (!shown(s)) continue;
        if (s.scrollWidth > s.clientWidth + 1) return true;
        const host = s.closest('button, [role="button"], [role="application"]');
        if (host && !s.classList.contains('hl-pill') && !host.classList.contains('ws-more')) {
          const h = rectOf(host), r = rectOf(s);
          if (r.top < h.top - 1 || r.bottom > h.bottom + 1 || r.left < h.left - 1 || r.right > h.right + 1) return true;
        }
      }
    }
    return false;
  }

  // For checks: the opened groups and any clash.
  report() {
    const f = (r) => `${Math.round(r.left)}-${Math.round(r.right)} x ${Math.round(r.top)}-${Math.round(r.bottom)}`;
    const groups = [...document.querySelectorAll('#wsMenuBar, #wsTop, #wsTopRight > .glass, #wsHelpBar, #wsLeft > .glass, #wsUndoRow, #wsTools, #wsTools2, #wsCorner > .glass')]
      .filter(shown).map((el) => `${el.id || el.className.replace(/glass |ws-col /g, '')} ${f(rectOf(el))}`);
    const pills = [...document.querySelectorAll('.ws-lift > .hl')].filter(shown).map((s) => `pill ${s.textContent} ${f(rectOf(s))}`);
    const labels = [...document.querySelectorAll('.hl')].filter(shown).map((s) => s.textContent);
    return { on: this.on, top: this.top, level: this.level, topClash: this.on ? this.topClash() : null, sideClash: this.on ? this.sideClash() : null, groups, pills, labels };
  }
}
