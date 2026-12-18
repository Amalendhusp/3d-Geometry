import { PRESETS } from './workspace.js';
import { netSVGDoc, netLayoutA4, netPDF, smallerSizes, fileBase, A4, DEFAULT_SHORTEST } from './netprint.js';
import { refusalText } from './validate.js';
import { exportGLB, exportOBJ } from './export3d.js';
import { makeBackup, readBackup, restoreBackup } from './backup.js';
import { studioThumbOf, THUMB_V } from './thumbs.js';
import { projects } from './projects.js';
import { BUILD } from '../version.js';

// Where the app runs as an ordinary web page (it saves every file type).
export const WEB_APP = 'https://amalendhusp.github.io/3d-Geometry/';

// Screen controls for the Solid → Unfold workspace.

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

export class SolidsUI {
  constructor(app) {
    this.app = app;
    this.ws = app.solids;
    this.build();
    app.listeners.add(() => this.render());
    this.render();
  }

  build() {
    const ws = this.ws;
    const app = this.app;
    app.solidsPresets = PRESETS;
    $$('[data-space]').forEach((b) => b.addEventListener('click', () => app.setSpace(b.dataset.space)));
    $$('[data-stool]').forEach((b) => b.addEventListener('click', () => { ws.setTool(b.dataset.stool); this.sheetFor(b); }));
    $$('[data-omode]').forEach((b) => b.addEventListener('click', () => ws.setOpenMode(b.dataset.omode)));
    $$('[data-addtype]').forEach((b) => b.addEventListener('click', () => ws.setAddType(b.dataset.addtype)));
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('#unfoldAllBtn', () => ws.unfoldAll());
    on('#refoldAllBtn', () => ws.refoldAll());
    on('#resetShellBtn', () => ws.resetLayout());
    on('#addCubeBtn', () => ws.addSolid(ws.addType));
    $('#addTypeSel').addEventListener('change', (e) => ws.setAddType(e.target.value));
    // (closing Export while a video is being made stops it)
    on('#exportClose', () => { if (this.tlBusy) this.tlBusy.abort(); $('#exportDialog').hidden = true; });
    // Export: three tiles; a tap on a tile saves its file in the format
    // chosen under it (OBJ and A4 PDF unless changed, for this visit).
    this.exFmt = { model: 'obj', net: 'pdf' };
    this.exUV = { res: 2048, mtl: true };
    $$('#exportDialog [data-ex]').forEach((b) => b.addEventListener('click', () => this.exportKind(b.dataset.ex)));
    $$('#exportDialog [data-fmt]').forEach((b) => b.addEventListener('click', () => {
      const [k, f] = b.dataset.fmt.split(':');
      if (this.tlBusy || this.exBusy) return;
      this.exFmt[k] = f;
      this.clearExportMsg();
      $('#exWeb').hidden = true;
      this.netOffer = null;
      this.uvOffer = null;
      this.renderExport();
    }));
    // OBJ – Paintable / UV Mapped: texture size and the MTL + texture files.
    $$('#uvOpts [data-uvres]').forEach((b) => b.addEventListener('click', () => {
      if (this.tlBusy || this.exBusy) return;
      this.exUV.res = Number(b.dataset.uvres);
      this.clearExportMsg();
      this.uvOffer = null;
      this.renderExport();
    }));
    $('#uvOpts').addEventListener('keydown', (e) => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      const r = e.target.closest('[role="radiogroup"]');
      if (!r || !(e.key in keys)) return;
      e.preventDefault();
      const opts = [...r.querySelectorAll('[role="radio"]')];
      const nx = opts[(opts.indexOf(document.activeElement) + keys[e.key] + opts.length) % opts.length];
      nx.click(); nx.focus();
    });
    $('#uvMtl').addEventListener('change', (e) => { this.exUV.mtl = e.target.checked; this.clearExportMsg(); this.renderExport(); });
    on('#uvShowBtn', () => this.showUVIssue());
    on('#uvSplitBtn', async () => {
      if (this.exBusy || this.tlBusy) return;
      this.clearExportMsg();
      this.exBusy = 'model';
      this.renderExport();
      try { await this.exportPaintable({ split: true }); } finally { this.exBusy = null; this.renderExport(); }
    });
    $('#exportDialog .ex-grid').addEventListener('keydown', (e) => {
      const r = e.target.closest('[role="radiogroup"]');
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (r && e.key in keys) {
        e.preventDefault();
        const opts = [...r.querySelectorAll('[role="radio"]')];
        const i = opts.indexOf(document.activeElement);
        const nx = opts[(i + keys[e.key] + opts.length) % opts.length];
        nx.click(); nx.focus();
        return;
      }
      if (!e.target.classList.contains('ex-go') || !(e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return;
      e.preventDefault();
      const tiles = $$('#exportDialog .ex-go');
      const i = tiles.indexOf(e.target);
      tiles[(i + keys[e.key] + tiles.length) % tiles.length].focus();
    });
    // Timelapse: Stop while it is being made.
    on('#tlStop', () => { if (this.tlBusy) this.tlBusy.abort(); });
    on('#netShowBtn', () => this.showNetIssue());
    // Saving: inside the Claude viewer, through its downloads capability
    // (asked for at load so a Save press can use it at once); elsewhere,
    // an ordinary browser download.
    this.dl = null;
    this.dlSettled = !(window.claude && typeof window.claude.use === 'function');
    this.dlReady = this.dlSettled ? Promise.resolve(null)
      : Promise.resolve().then(() => window.claude.use('downloads')).then((d) => { this.dl = d || null; return this.dl; }).catch(() => null)
        .finally(() => { this.dlSettled = true; if (!$('#exportDialog').hidden) this.renderExport(); });
    // View toolbar (every workspace and tab).
    on('#navFit', () => app.nav.fitAll());
    on('#navFocus', () => app.nav.focusSelected());
    on('#navReset', () => app.nav.resetView());
    on('#navTurn', () => ws.setNavTurn());
    on('#navTurn90', () => ws.stepView('up', 90));
    on('#navTip90', () => ws.stepView('tip', 90));
    on('#navMore', () => { const p = $('#navMorePanel'); p.hidden = !p.hidden; $('#navMore').setAttribute('aria-expanded', String(!p.hidden)); app.layoutChanged?.(); });
    on('#navLabels', () => { const nb = $('#navBar'); nb.classList.toggle('labelled'); this.store('navLabels', nb.classList.contains('labelled') ? '1' : ''); this.render(); app.layoutChanged?.(); });
    if (this.load('navLabels') === '1') $('#navBar').classList.add('labelled');
    on('#layFlatBtn', () => ws.layFlat());
    on('#arrangeBtn', () => ws.arrangePieces());
    on('#otherNetsBtn', () => ws.otherNets());
    on('#rotLeftBtn', () => ws.rotatePiece(15));
    on('#rotRightBtn', () => ws.rotatePiece(-15));
    on('#labelsBtn', () => ws.toggleLabels());
    on('#clearSelBtn', () => ws.shapeEdit.clearSelection());
    on('#triBtn', () => ws.shapeEdit.triangulateAt());
    on('#triPrevBtn', () => ws.triStep(-1));
    on('#triNextBtn', () => ws.triStep(1));
    on('#triApplyBtn', () => ws.triApply());
    on('#triCancelBtn', () => ws.triCancel());
    $$('[data-jmode]').forEach((b) => b.addEventListener('click', () => ws.setJoinMode(b.dataset.jmode)));
    on('#resetEditsBtn', () => ws.resetToRegular());
    // Solid Modeling sub-tools: Add / Remove, Symmetry, Scale.
    $$('[data-ssub]').forEach((b) => b.addEventListener('click', () => { ws.setSolidSub(b.dataset.ssub); this.sheetFor(b); }));
    $$('[data-mpick]').forEach((b) => b.addEventListener('click', () => ws.setMirrorPick(b.dataset.mpick)));
    on('#mirrorBtn', () => ws.reflectSelected());
    $$('.allModsBtn').forEach((b) => b.addEventListener('click', () => ws.selectAllModules()));
    $$('.clearModsBtn').forEach((b) => b.addEventListener('click', () => ws.clearModules()));
    on('#scaleDownBtn', () => ws.scaleSelected(0.8));
    on('#scaleUpBtn', () => ws.scaleSelected(1.25));
    on('#scaleHalfBtn', () => ws.scaleSelected(0.5));
    on('#scaleDoubleBtn', () => ws.scaleSelected(2));
    on('#idsBtn', () => ws.toggleIds());
    on('#suggestBtn', () => ws.resolveOverlaps());
    on('#altApplyBtn', () => ws.applyAlternative());
    on('#altMineBtn', () => { ws.endAlternatives(); app.toast('Kept my layout.'); });
    $$('[data-etap]').forEach((b) => b.addEventListener('click', () => ws.setEdgeTap(b.dataset.etap)));
    on('#focusIssueBtn', () => ws.focusIssue());
    on('#nextIssueBtn', () => ws.nextIssue(1));
    on('#clearIssueBtn', () => ws.clearIssueFocus());
    on('#dupCubeBtn', () => ws.duplicate());
    on('#rotCubeBtn', () => ws.rotateSolid());
    on('#delCubeBtn', () => ws.removeSolid());
    on('#tipBtn', () => ws.turnAll('x'));
    on('#openFlatBtn', () => ws.openFlat());
    on('#closePanelBtn', () => ws.close());
    on('#setBaseBtn', () => ws.setBase());
    on('#defaultNetBtn', () => ws.defaultNet());
    on('#checkNetBtn', () => ws.checkNet());
    const ang = $('#hingeAngle');
    ang.addEventListener('input', () => { ws.setAngle(Number(ang.value), false); this.label(Number(ang.value)); });
    ang.addEventListener('change', () => ws.setAngle(Number(ang.value), true));

    // Undo / Redo (both workspaces).
    // (Undo is bound by the Paper UI through the shared action.)
    on('#redoBtn', () => app.actions.redo());

    // Project menu.
    const menu = $('#projectMenu');
    const closeMenu = () => { menu.hidden = true; $('#menuBtn').setAttribute('aria-expanded', 'false'); };
    on('#menuBtn', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; $('#menuBtn').setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) menu.querySelector('button')?.focus(); });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== $('#menuBtn') && !$('#menuBtn').contains(e.target)) closeMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); this.closeDrops(); } });
    const item = (id, fn) => on(id, () => { closeMenu(); fn(); });
    menu.addEventListener('click', (e) => { if (e.target.closest('button')) closeMenu(); });
    item('#newBtn', () => this.newProject());
    item('#loadShellBtn', () => this.openGallery());
    item('#saveShellBtn', () => this.saveProject());
    item('#importShellBtn', () => this.importFile());
    item('#backupShellBtn', () => this.backupProjects());
    item('#exportShellBtn', () => this.openExport());
    $('#importShellFile').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) await this.restoreFile(f);
    });
    on('#galleryClose', () => { $('#galleryDialog').hidden = true; });
    on('#galleryImport', () => this.importFile());
    on('#newCancel', () => { $('#newDialog').hidden = true; });
    on('#saveCancel', () => { $('#saveDialog').hidden = true; this.afterSave = null; });
    on('#saveConfirm', () => this.confirmSave());
    $('#saveName').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.confirmSave(); });
    on('#confirmCancel', () => this.answerConfirm('cancel'));
    on('#confirmDiscard', () => this.answerConfirm('discard'));
    on('#confirmSave', () => this.answerConfirm('save'));
    const grid = $('#presetGrid');
    for (const [k, p] of Object.entries(PRESETS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = p.label;
      b.dataset.preset = k;
      b.addEventListener('click', () => { $('#newDialog').hidden = true; this.protect(() => { if (app.space !== 'solids') app.setSpace('solids'); ws.newProject(k); app.toast(`New project: ${p.label}.`); }); });
      grid.appendChild(b);
    }
    window.addEventListener('beforeunload', (e) => { if (ws.isDirty() && ws.changes > 0) { e.preventDefault(); e.returnValue = ''; } });

    // Diagnostics chips: collapsed by default.
    on('#infoChip', () => this.toggleDrop('info'));
    on('#errChip', () => this.toggleDrop('errors'));

    // Phone: tools in an expandable sheet.
    on('#sheetToggle', () => { this.sheetOpen = !this.sheetOpen; this.render(); app.layoutChanged?.(); });
    // Crossing the phone width (rotating a tablet, resizing a window):
    // the sheet starts collapsed on a phone and is always open on desktop.
    let wasPhone = window.innerWidth <= 640;
    window.addEventListener('resize', () => {
      const phone = window.innerWidth <= 640;
      if (phone !== wasPhone) { wasPhone = phone; this.sheetOpen = false; this.renderSheet(); app.layoutChanged?.(); }
    });
  }

  store(k, v) { try { localStorage.setItem(`pfs.ui.${k}`, v); } catch { /* ignore */ } }
  load(k) { try { return localStorage.getItem(`pfs.ui.${k}`); } catch { return null; } }

  // On phones, choosing a tab or a Net sub-tool opens its tools.
  sheetFor(b) {
    if (window.innerWidth > 640) return;
    if (b.closest('#solidTabs') || b.closest('.subtools')) { this.sheetOpen = true; this.render(); this.app.layoutChanged?.(); }
  }

  toggleDrop(which) { this.drop = this.drop === which ? null : which; this.render(); this.app.layoutChanged?.(); }
  openDrop(which) { this.drop = which; this.render(); this.app.layoutChanged?.(); }
  closeDrops() { if (this.drop) { this.drop = null; this.render(); this.app.layoutChanged?.(); } }

  // ------------------------------------------------------------- projects

  // Run `fn` once unsaved changes are dealt with (Save / Don't save / Cancel).
  protect(fn) {
    const ws = this.ws;
    if (this.app.space !== 'solids' || !ws.isDirty() || !ws.changes) { fn(); return; }
    const info = ws.projectInfo();
    $('#confirmText').textContent = `“${info.name}” has changes that are not saved. Save them before replacing it?`;
    $('#confirmDialog').hidden = false;
    this.pendingConfirm = fn;
    $('#confirmSave').focus();
  }

  answerConfirm(choice) {
    const fn = this.pendingConfirm;
    this.pendingConfirm = null;
    $('#confirmDialog').hidden = true;
    if (!fn || choice === 'cancel') return;
    if (choice === 'discard') { fn(); return; }
    this.saveProject(fn);
  }

  saveProject(after = null) {
    const ws = this.ws;
    if (this.app.space !== 'solids') { this.app.toast('Projects are saved from Solids. Paper sheets are kept while this page is open.'); return; }
    if (ws.projectInfo().id) { if (ws.saveProject() && after) after(); return; }
    this.afterSave = after;
    const inp = $('#saveName');
    inp.value = ws.projectInfo().name === 'Untitled' ? ws.autoName() : ws.projectInfo().name;
    $('#saveDialog').hidden = false;
    inp.focus(); inp.select();
  }

  confirmSave() {
    const name = $('#saveName').value.trim() || this.ws.autoName();
    $('#saveDialog').hidden = true;
    const ok = this.ws.saveProject(name);
    const after = this.afterSave;
    this.afterSave = null;
    if (ok && after) after();
  }

  newProject() {
    if (this.app.space !== 'solids') { this.app.ui?.openSheet?.(); $('#paperBtn')?.click(); return; }
    $('#newDialog').hidden = false;
  }

  // Restore backup…: choose a backup (or an older project .json).
  importFile() { $('#importShellFile').click(); }

  // Project backup…: one .json file with every project in the gallery, its
  // artwork, layout and saved timelapse.
  async backupProjects() {
    const n = this.ws.projectList().length;
    if (!n) { this.app.toast('Nothing to back up yet: Save (Studio) puts the current project in the Studio first.', 6000); return null; }
    let b;
    try { b = await makeBackup(BUILD.version); } catch (err) { this.app.toast(`The backup could not be made (${err && err.message ? err.message : err}).`, 8000); return null; }
    const text = JSON.stringify(b);
    const name = `Paper Fold Studio backup ${this.stamp()}.json`;
    this.lastBackup = { name, projects: b.count, timelapses: b.timelapses, paintings: b.paintingCount || 0, bytes: text.length };
    if (!(await this.download(new Blob([text], { type: 'application/json' }), name, { toast: true }))) return null;
    const info = this.ws.projectInfo();
    const unsaved = this.ws.isDirty() && this.ws.changes ? ` “${info.name}” has changes that are not saved: Save (Studio), then back up again to include them.` : '';
    this.app.toast(`Backup saved: ${name}, ${b.count} project${b.count === 1 ? '' : 's'}${b.timelapses ? `, ${b.timelapses} with ${b.timelapses === 1 ? 'its' : 'their'} timelapse` : ''}${b.paintingCount ? `, ${b.paintingCount} imported painting${b.paintingCount === 1 ? '' : 's'}` : ''}${b.paintingsMissing ? ` (${b.paintingsMissing} painting${b.paintingsMissing === 1 ? ' is' : 's are'} no longer in this browser and could not be included)` : ''}. ☰ → Restore puts them back in the Studio.${unsaved}`, 8000);
    return this.lastBackup;
  }

  // Restore backup…: the projects go into the gallery (the open project is
  // not touched), which then opens with them marked.
  async restoreFile(f) {
    const app = this.app;
    let obj = null;
    try { obj = JSON.parse(await f.text()); } catch { obj = null; }
    const r = obj && readBackup(obj, f.name);
    if (!r || !r.items.length) { app.toast(`Not restored: ${f.name} is not a Paper Fold Studio backup or project file.`, 7000); return null; }
    const res = await restoreBackup(r.items, r.paintings);
    if (!res) { app.toast('Not restored: the browser storage is full or blocked. Delete a project you no longer need, then try again.', 9000); return null; }
    this.lastRestore = { file: f.name, kind: r.kind, added: res.added.map((e) => e.name), same: res.same.length, renamed: res.renamed, timelapses: res.timelapses, paintings: res.paintings, skipped: r.skipped };
    const k = res.added.length;
    const parts = [k ? `Restored ${k} project${k === 1 ? '' : 's'} from “${f.name}”` : `Nothing new in “${f.name}”`];
    if (res.timelapses) parts.push(`${res.timelapses} with ${res.timelapses === 1 ? 'its' : 'their'} timelapse`);
    if (res.paintings) parts.push(`${res.paintings} imported painting${res.paintings === 1 ? '' : 's'}`);
    if (res.same.length) parts.push(`${res.same.length} already here`);
    if (res.renamed) parts.push(`${res.renamed} kept beside a save of the same name, marked “(restored)”`);
    if (r.skipped) parts.push(`${r.skipped} could not be read`);
    const text = `${parts.join(', ')}.`;
    app.toast(text, 7000);
    if (app.space !== 'solids') app.setSpace('solids');
    this.openGallery('open', { mark: new Set([...res.added, ...res.same].map((e) => e.id)), note: `${text} Tap a card to open it.` });
    return this.lastRestore;
  }

  // Open: a compact gallery. Each card shows the model whole, in the same
  // three-quarter Studio view (thumbs.js), with its name underneath; a tap
  // opens it (or, from Add, adds a copy). Thumbnails made before this view
  // are drawn again, one at a time, while the gallery is open.
  openGallery(mode = 'open', opts = {}) {
    const ws = this.ws;
    const adding = mode === 'add';
    $('#galleryTitle').textContent = adding ? 'Add a copy of a saved model' : 'Open (Studio)';
    const note = document.querySelector('#galleryDialog .gnote');
    if (note) note.textContent = opts.note || (adding ? 'Tap a model: a copy is added beside yours (one Undo step); your project stays open.' : 'Tap a project to open it. If the open one has unsaved changes you are asked first.');
    $('#galleryImport').hidden = adding;
    const cards = $('#galleryCards');
    cards.replaceChildren();
    const list = ws.projectList();
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'No saved projects yet. Save (Studio) puts the current project here; Restore brings back saved ones.';
      cards.appendChild(p);
    }
    const redo = [];
    const mark = opts.mark || null;
    const cur = ws.projectInfo().id;
    for (const e of list) {
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.id = e.id;
      if (mark && mark.has(e.id)) card.classList.add('marked');
      if (e.id === cur) card.classList.add('current');
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'gopen';
      const when = new Date(e.savedAt).toLocaleString();
      go.title = `${e.name} · saved ${when}${e.summary ? ` · ${e.summary}` : ''}`;
      go.setAttribute('aria-label', `${adding ? 'Add a copy of' : 'Open'} ${e.name}, saved ${when}`);
      const th = document.createElement('span');
      th.className = 'thumb';
      if (e.thumb) th.style.backgroundImage = `url(${e.thumb})`;
      if (!e.thumb || e.thumbV !== THUMB_V) { th.classList.add('pending'); redo.push({ e, th }); }
      const b = document.createElement('b'); b.textContent = e.name;
      go.append(th, b);
      if (adding) go.addEventListener('click', () => { $('#galleryDialog').hidden = true; ws.addFromSaved && ws.addFromSaved(e.data, e.name); });
      else go.addEventListener('click', () => { $('#galleryDialog').hidden = true; this.protect(() => { if (this.app.space !== 'solids') this.app.setSpace('solids'); ws.openProject(e.id); }); });
      card.appendChild(go);
      if (!adding) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'gdel';
        del.title = `Delete “${e.name}” from this browser`;
        del.setAttribute('aria-label', `Delete ${e.name}`);
        del.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-trash"/></svg>';
        del.addEventListener('click', () => { if (window.confirm(`Delete “${e.name}” from this browser? This cannot be undone.`)) { ws.deleteProject(e.id); this.openGallery(mode); } });
        card.appendChild(del);
      }
      cards.appendChild(card);
    }
    $('#galleryDialog').hidden = false;
    // Thumbnails from before the Studio view: drawn again from the saved
    // model, one per frame, and kept with the project.
    const run = this.thumbRun = {};
    const next = () => {
      if (this.thumbRun !== run || $('#galleryDialog').hidden) return;
      const it = redo.shift();
      if (!it) return;
      const url = studioThumbOf(ws, it.e.data);
      if (url) {
        it.th.style.backgroundImage = `url(${url})`;
        projects.setThumb(it.e.id, url, THUMB_V);
      }
      it.th.classList.remove('pending');
      requestAnimationFrame(next);
    };
    if (redo.length) requestAnimationFrame(next);
  }

  clearExportMsg() {
    const m = $('#exportMsg');
    m.textContent = '';
    m.classList.remove('bad');
  }

  openExport() {
    this.clearExportMsg();
    this.netOffer = null;
    this.uvOffer = null;
    $('#exWeb').hidden = true;
    this.renderExport();
    $('#exportDialog').hidden = false;
    $('#exportDialog .ex-go')?.focus({ preventScroll: true });
  }

  // A tap on a tile: make that file in the chosen format and save it (or
  // say why not).
  async exportKind(k) {
    if (this.tlBusy || this.exBusy) return;
    this.clearExportMsg();
    $('#exWeb').hidden = true;
    if (k !== 'net') this.netOffer = null;
    if (k !== 'model') this.uvOffer = null;
    const why = this.exBlocked && this.exBlocked[k];
    if (why) { this.renderExport(); this.note(why, true); return; }
    if (k === 'video') { this.renderExport(); return this.exportVideo(); }
    this.exBusy = k;
    this.renderExport();
    try {
      if (k === 'net') await (this.exFmt.net === 'svg' ? this.exportSVG() : this.exportNet());
      else if (k === 'model') await this.exportModel(this.exFmt.model);
    } finally {
      this.exBusy = null;
      this.renderExport();
    }
  }

  // Each tile's line: what it will save, or why it cannot.
  renderExport() {
    const ws = this.ws;
    const empty = !ws.shell.panels.length;
    const busy = !!this.tlBusy;
    const sub = {}, blocked = {};
    const nothing = 'There is nothing on the table to export yet.';
    if (empty) { sub.net = sub.model = 'Nothing on the table yet'; blocked.net = blocked.model = nothing; }
    else {
      sub.net = this.exFmt.net === 'svg' ? this.renderSVGLine() : this.renderNet();
      sub.model = { glb: 'Assembled, with face colours', uv: 'OBJ – Paintable / UV Mapped' }[this.exFmt.model] || 'Assembled form, in millimetres';
    }
    const v = this.renderVideo();
    sub.video = v.sub;
    if (v.blocked) blocked.video = v.why;
    this.exBlocked = blocked;
    for (const b of $$('#exportDialog [data-ex]')) {
      const k = b.dataset.ex;
      const working = this.exBusy === k || (busy && k === 'video');
      b.setAttribute('aria-disabled', String(!!blocked[k] || (busy && !working)));
      b.setAttribute('aria-busy', String(working));
      b.closest('.ex-tile').dataset.busy = String(working);
      $(`#exSub-${k}`).textContent = sub[k];
    }
    for (const b of $$('#exportDialog [data-fmt]')) {
      const [k, f] = b.dataset.fmt.split(':');
      b.setAttribute('aria-checked', String(this.exFmt[k] === f));
      b.tabIndex = this.exFmt[k] === f ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy || !!this.exBusy));
    }
    $('#exFmt-video').textContent = (this.tlExt() || 'mp4').toUpperCase();
    const uvOn = this.exFmt.model === 'uv';
    $('#uvOpts').hidden = !uvOn;
    for (const b of $$('#uvOpts [data-uvres]')) {
      const on = Number(b.dataset.uvres) === this.exUV.res;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy || !!this.exBusy));
    }
    $('#uvMtl').checked = this.exUV.mtl;
    $('#uvMtl').disabled = busy || !!this.exBusy;
    this.renderNetOffer();
    this.renderUVOffer();
  }

  // ------------------------------------------------------- paintable OBJ

  // What the UV check found (after a tap on 3D Model with UV chosen), while
  // the model stays the same: what is wrong or worth knowing, Show the faces,
  // and, for an overlapping net only, the cut that parts it.
  renderUVOffer() {
    let o = this.uvOffer;
    if (o && (o.key !== this.netKey() || this.exFmt.model !== 'uv')) o = this.uvOffer = null;
    $('#uvIssue').hidden = !o;
    if (!o) return;
    $('#uvIssue').classList.toggle('note-only', !!o.saved);
    $('#uvCheck').textContent = o.text;
    $('#uvShowBtn').hidden = !(o.panels && o.panels.length);
    $('#uvShowBtn').textContent = o.panels && o.panels.length === 1 ? 'Show the face' : 'Show the faces';
    const b = $('#uvSplitBtn');
    b.hidden = !o.cuts;
    if (o.cuts) b.textContent = `Export with ${o.cuts} cut${o.cuts === 1 ? '' : 's'}`;
    b.disabled = !!this.exBusy || !!this.tlBusy;
  }

  // Close Export and show the faces the UV check named, on the model.
  showUVIssue() {
    const o = this.uvOffer;
    $('#exportDialog').hidden = true;
    if (o && o.panels && o.panels.length) this.ws.showFaces(o.panels.map((p) => p.id));
  }

  // 3D model → OBJ – Paintable / UV Mapped: the UV map from the net, checked
  // first; then a .zip folder (OBJ, MTL, white texture, a picture of the map
  // and a short how-to) or the OBJ alone.
  async exportPaintable({ split = false } = {}) {
    const ws = this.ws;
    const n = this.netCache();
    const { res, mtl } = this.exUV;
    const header = [`Paper Fold Studio ${BUILD.version} (${BUILD.commit})`, ws.solidsText()];
    this.uvOffer = null;
    let r;
    try {
      r = await ws.uvExport({ res, mtl, split, title: ws.projectInfo().name || 'Untitled', header, plan: n.plan });
    } catch (e) {
      this.note(`Not saved: the paintable model could not be made (${e && e.message ? e.message : e}).`, true);
      return;
    }
    const L = r.layout;
    const lines = (list) => list.map((x) => x.text).join(' ');
    const ids = (list) => [...new Set(list.flatMap((x) => x.panels || []))];
    if (!r.ok) {
      const block = L.problems.filter((x) => x.block);
      const ov = block.length === 1 && block[0].kind === 'overlap' ? block[0].cuts : 0;
      this.uvOffer = { key: n.key, text: `The UV map was not saved. ${lines(block)}`, panels: ids(block), cuts: ov };
      this.lastModel = { kind: 'uv', ok: false, problems: block.map((x) => ({ kind: x.kind, panels: (x.panels || []).map((p) => p.no) })) };
      this.renderUVOffer();
      this.note(ov ? 'Not saved: the net overlaps itself. See above: show the faces, or export with the cut.' : 'Not saved: the UV map has a problem. See above.', true);
      return;
    }
    const st = r.stats;
    const size = st.sizeMM.toArray().map((x) => x.toFixed(1)).join(' × ');
    const isl = L.islands.length;
    const files = r.kind === 'zip'
      ? `a .zip folder with ${r.fileName.replace(/_paintable\.zip$/, '')}.obj, its .mtl, a white ${res} × ${res} texture and a picture of the map. Unzip it in Files, then drag the folder into Procreate's Gallery`
      : 'the OBJ alone (no material or texture)';
    const notes = L.problems.filter((x) => !x.block);
    this.lastModel = {
      kind: 'uv', ok: true, name: r.fileName, res, mtl, split, islands: isl, scale: L.scale, triangles: st.triangles, faces: st.faces,
      vertices: st.vertices, texcoords: st.texcoords, sizeMM: st.sizeMM.toArray(), bytes: r.blob.size, map: r.map.id, obj: r.obj, mtlText: r.mtl,
      notes: notes.map((x) => ({ kind: x.kind, panels: (x.panels || []).map((p) => p.no) })),
    };
    const done = `Paintable model saved: ${r.fileName}, ${files}. ${st.faces} faces as ${st.triangles} triangles, ${size} mm; UV map from the net: ${isl} island${isl === 1 ? '' : 's'} at one scale, ${(L.scale * res).toFixed(2)} texels per mm${L.cuts ? `, ${L.cuts} cut${L.cuts === 1 ? '' : 's'} added` : ''}.`;
    if (notes.length) this.uvOffer = { key: n.key, saved: true, text: `Saved, with a note: ${lines(notes)}`, panels: ids(notes), cuts: 0 };
    const ext = r.kind;
    if (await this.download(r.blob, r.fileName, { quiet: ['rejected_extension', 'extension_not_enabled'] })) { this.note(done); this.renderUVOffer(); return; }
    this.uvOffer = null;
    const err = this.lastDownload && this.lastDownload.error;
    if (err === 'rejected_extension' || err === 'extension_not_enabled') {
      this.note(`Not saved: this view cannot save .${ext} files.`, true);
      $('#exWebExt').textContent = `.${ext}`;
      $('#exWeb').hidden = false;
    }
  }

  // ------------------------------------------------------- flat net

  // The net worked out from the model as it is now (on a copy: the model
  // is never changed), kept while the model stays the same.
  netKey() {
    const ws = this.ws, sh = ws.shell;
    const r = (x) => Math.round(x * 1e5);
    return `${ws.anim ? 'a' : ''}${(ws.comp && ws.comp.seams ? [...ws.comp.seams] : []).map((x) => x.join('=')).join(',')}|${sh.panels.map((p) => `${p.id}:${p.M.elements.map(r).join(',')}:${p.verts.map((v) => `${r(v.x)},${r(v.y)},${r(v.z)}`).join(';')}:${p.edges.map((e) => `${e.type === 'hinge' ? 'h' : 'c'}${e.locked ? 'l' : ''}${e.shared ? e.uses.length : 0}`).join('')}`).join('|')}`;
  }

  netCache() {
    const key = this.netKey();
    if (!this.net || this.net.key !== key) {
      let plan;
      try { plan = this.ws.netPlan(); } catch (e) { plan = { error: `The net could not be worked out (${e && e.message ? e.message : e}).` }; }
      this.net = { key, plan, a4: new Map(), sizes: null };
    }
    return this.net;
  }

  netA4(shortest) {
    const n = this.netCache();
    if (!n.a4.has(shortest)) n.a4.set(shortest, netLayoutA4(n.plan, shortest));
    return n.a4.get(shortest);
  }

  netSizes() {
    const n = this.netCache();
    if (!n.sizes) n.sizes = smallerSizes(n.plan, DEFAULT_SHORTEST);
    return n.sizes;
  }

  // The Flat net row's line: pages at 30 mm, or what is in the way.
  renderNet() {
    const n = this.netCache();
    const plan = n.plan;
    if (plan.error) return 'Not ready: tap to see why';
    const L = this.netA4(DEFAULT_SHORTEST);
    if (L.tooBig) return `${L.tooBig.panel ? `Face P${L.tooBig.panel.no}` : 'A piece'} too large at ${DEFAULT_SHORTEST} mm: tap for sizes`;
    const pages = L.pages.length;
    return `A4, ${pages} page${pages === 1 ? '' : 's'}, shortest edge ${DEFAULT_SHORTEST} mm`;
  }

  // The SVG line: the net at the model's own size.
  renderSVGLine() {
    const plan = this.netCache().plan;
    if (plan.error) return 'Not ready: tap to see why';
    return 'One sheet at the true size';
  }

  // What blocks the PDF, and the smaller sizes that fit when a face is too
  // large (shown after a tap on Flat net, while the model stays the same).
  renderNetOffer() {
    let o = this.netOffer;
    if (o && o.key !== this.netKey()) o = this.netOffer = null;
    $('#netIssue').hidden = !o;
    this.netIssue = o && o.panels && o.panels.length ? o.panels : null;
    if (!o) return;
    $('#netCheck').textContent = o.text;
    $('#netShowRow').hidden = !this.netIssue;
    const box = $('#pdfSizes');
    const sizes = o.sizes || [];
    box.hidden = !sizes.length;
    const sig = `${o.key}|${sizes.map((x) => x.shortest).join(',')}`;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren();
    for (const it of sizes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.size = String(it.shortest);
      b.textContent = `Save at ${it.shortest} mm · ${it.pages} page${it.pages === 1 ? '' : 's'}`;
      b.addEventListener('click', async () => {
        if (this.exBusy || this.tlBusy) return;
        this.clearExportMsg();
        this.exBusy = 'net';
        this.renderExport();
        try { await this.exportNet(it.shortest); } finally { this.exBusy = null; this.renderExport(); }
      });
      box.appendChild(b);
    }
  }

  // Close Export and show the face that blocks the net.
  showNetIssue() {
    const panels = this.netIssue;
    $('#exportDialog').hidden = true;
    if (panels && panels.length) this.ws.focusIds(panels.map((p) => p.id));
  }

  // ------------------------------------------------------- timelapse

  // What has been recorded so far (a video made from it stays valid for
  // a second tap on its row until something more is recorded).
  tlKeyNow() {
    const tl = this.ws.tl;
    return tl ? `${tl.started}|${tl.samples.length}|${tl.events.length}` : '';
  }

  // The file the browser can make: MP4, else WebM.
  tlExt() {
    if (typeof VideoEncoder !== 'undefined') return 'mp4';
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) return MediaRecorder.isTypeSupported('video/mp4') ? 'mp4' : MediaRecorder.isTypeSupported('video/webm') ? 'webm' : '';
    return '';
  }

  // The Timelapse row's line: how long the video will run, or why there is
  // none. Returns { sub, blocked, why }.
  renderVideo() {
    const ws = this.ws;
    const busy = !!this.tlBusy;
    $('#tlProgress').hidden = !busy;
    if (busy) return { sub: 'Making the video… Stop cancels it', blocked: false };
    const ext = this.tlExt();
    if (!ws.tlExport || !ext) {
      const why = 'This browser cannot make videos. Try Chrome, Edge, Safari 16.4 or later, or Firefox 130 or later.';
      return { sub: 'This browser cannot make videos', blocked: true, why };
    }
    const name = ws.projectInfo().name;
    const plan = ws.tlPlanNow();
    if (!plan) return { sub: 'Nothing to replay yet', blocked: true, why: `Nothing to replay yet: add, move or fold something first. The timelapse records how you build “${name}” from the moment the project was started or opened.` };
    const sec = Math.max(1, Math.round(plan.duration));
    const len = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    const made = this.tlLast && this.tlLast.key === this.tlKeyNow();
    return { sub: made ? `Made, ${len} long: tap to save it again` : `How you built it, about ${len} long`, blocked: false };
  }

  // Make the video (the model is replayed off screen, frame by frame), then
  // save it under the project's name.
  async exportVideo() {
    const ws = this.ws;
    if (this.tlBusy || !ws.tlExport) return;
    const t = this.tlLast;
    if (t && t.key === this.tlKeyNow()) {
      if (await this.download(t.blob, t.name)) this.note(`Video saved: ${t.name}.`);
      return;
    }
    const ac = new AbortController();
    this.tlBusy = ac;
    this.clearExportMsg();
    // (the 3D view is drawn at the video's size meanwhile: keep it out of sight)
    const c3 = this.app.renderer.domElement;
    const vis0 = c3.style.visibility;
    c3.style.visibility = 'hidden';
    const pv = $('#tlPreview');
    $('#tlBar').style.width = '0%';
    $('#tlPct').textContent = '0%';
    pv.getContext('2d').clearRect(0, 0, pv.width, pv.height);
    this.renderExport();
    $('#tlStop').focus({ preventScroll: true });
    $('#tlProgress').scrollIntoView?.({ block: 'nearest' });
    const name0 = ws.projectInfo().name;
    const base = this.fileBase();
    const t0 = performance.now();
    let r;
    try {
      r = await ws.tlExport({
        name: name0,
        signal: ac.signal,
        profile: {},
        onProgress: (f, n, cv) => {
          const pct = Math.min(100, Math.round((f / n) * 100));
          $('#tlBar').style.width = `${pct}%`;
          $('#tlPct').textContent = `${pct}%`;
          const k = Math.min(360 / cv.width, 240 / cv.height);
          const pw = Math.round(cv.width * k), ph = Math.round(cv.height * k);
          if (pv.width !== pw || pv.height !== ph) { pv.width = pw; pv.height = ph; }
          pv.getContext('2d').drawImage(cv, 0, 0, pw, ph);
        },
      });
    } catch (e) {
      this.tlBusy = null;
      c3.style.visibility = vis0;
      this.renderExport();
      if (e && e.code === 'aborted') { if (!$('#exportDialog').hidden) this.note('Stopped: no video was saved. The model is as it was.'); return; }
      this.note(e && e.message ? e.message : `The video could not be made (${e}).`, true);
      return;
    } finally {
      if (this.tlBusy === ac) { this.tlBusy = null; c3.style.visibility = vis0; }
    }
    const name = `${base}.${r.ext}`;
    const sec = Math.max(1, Math.round(r.seconds));
    this.tlLast = { blob: r.blob, name, key: this.tlKeyNow(), seconds: r.seconds, frames: r.frames, width: r.width, height: r.height, codec: r.codec, bytes: r.blob.size, ext: r.ext, bitrate: r.bitrate, profile: r.profile, ms: Math.round(performance.now() - t0), taps: r.plan.taps.map((t) => ({ v: t.v, key: t.key, label: t.label })), caps: r.plan.caps.map((c) => ({ v: c.v, v1: c.v1, text: c.text, attention: !!c.attention })), duration: r.plan.duration };
    this.renderExport();
    if (await this.download(r.blob, name)) this.note(`Video saved: ${name}, ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} long, ${r.width} × ${r.height}${r.ext === 'webm' ? ' (WebM: this browser cannot write MP4)' : ''}.`);
  }

  // The persistent issue list (Layout and Shape tools).
  renderIssues() {
    const ws = this.ws;
    const card = $('#issueCard');
    const show = this.app.space === 'solids' && this.drop === 'errors';
    card.hidden = !show;
    if (!show) return;
    if (ws.shell.isClosed() || ws.anim) {
      $('#issueSummary').textContent = ws.anim ? 'checking…' : `${ws.overlapPairs || 0} intersecting pair${ws.overlapPairs === 1 ? '' : 's'}`;
      $('#issueText').textContent = ws.anim ? 'Waiting for the movement to finish.' : `The form is closed. ${ws.overlapPairs ? 'Panels that pass through each other are red. ' : 'No panels pass through each other. '}The layout check (folds, overlaps, flatness) applies once the net is unfolded.`;
      $('#issueCard .iacts').hidden = true;
      $('#issueList').hidden = true;
      this.issueSig = null;
      return;
    }
    const check = ws.layoutCheck();
    this.listOpen = true;
    $('#issueSummary').textContent = ws.issueSummary(check);
    card.classList.toggle('ok', !check.errors && !check.warnings);
    const cur = ws.focusedIssue();
    const has = check.issues.length > 0;
    const sevName = { error: 'Error', warning: 'Warning', info: 'Note' };
    $('#issueText').textContent = cur
      ? `${sevName[cur.severity]} ${ws.issueIdx + 1} of ${check.issues.length}: ${cur.text}`
      : has ? `${check.issues.length} item${check.issues.length > 1 ? 's' : ''} to look at. Focus issue highlights the first one.` : 'Nothing to fix: every piece is flat, valid and clear of the others.';
    $('#issueCard .iacts').hidden = !has;
    $('#focusIssueBtn').disabled = !has;
    $('#focusIssueBtn').textContent = cur ? 'Focus' : 'Highlight first';
    $('#nextIssueBtn').disabled = !has || (check.issues.length < 2 && !!cur);
    $('#clearIssueBtn').hidden = !cur;
    const btn = $('#issueListBtn');
    btn.hidden = !has;
    btn.setAttribute('aria-expanded', String(!!this.listOpen));
    btn.textContent = this.listOpen ? 'Hide list' : `List (${check.issues.length})`;
    const ol = $('#issueList');
    ol.hidden = !has || !this.listOpen;
    const sig = check.issues.map((i) => i.key).join('|') + `#${cur ? ws.issueIdx : -1}`;
    if (sig === this.issueSig) return;
    this.issueSig = sig;
    ol.replaceChildren();
    check.issues.forEach((is, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      const sev = document.createElement('span');
      sev.className = `sev sev-${is.severity}`;
      sev.textContent = sevName[is.severity];
      b.append(sev, document.createTextNode(is.text));
      b.setAttribute('aria-current', String(!!cur && i === ws.issueIdx));
      // Highlight its panels, edges or corners; Focus brings it into view.
      b.addEventListener('click', () => ws.focusIssue(i, { camera: false }));
      li.appendChild(b);
      ol.appendChild(li);
    });
  }

  note(msg, bad = false) {
    const m = $('#exportMsg');
    m.textContent = msg;
    m.classList.toggle('bad', !!bad);
    this.app.toast(msg, 5000);
  }

  // Save a file. Inside the Claude viewer this goes through its downloads
  // capability (the viewer may confirm the name and size first); on an
  // ordinary web page it is a browser download. Resolves true once handed
  // over; on a refusal it says why and resolves false.
  async download(blob, name, { quiet = [], toast = false } = {}) {
    const say = (t) => (toast ? this.app.toast(t, 7000) : this.note(t, true));
    if (!this.dlSettled) await Promise.race([this.dlReady, new Promise((r) => setTimeout(r, 2500))]);
    const dl = this.dl;
    if (dl) {
      try {
        const r = await dl.save({ filename: name, data: blob });
        this.lastDownload = { name, size: blob.size, type: blob.type, via: 'viewer', status: r && r.status };
        return true;
      } catch (e) {
        const code = (e && e.code) || 'unavailable';
        const ext = name.split('.').pop();
        const why = {
          declined: 'Not saved: the save was cancelled.',
          rate_limited: 'A save is already waiting for an answer. Try again in a moment.',
          too_large: 'Not saved: the file is too large to save here.',
          host_unavailable: 'This app cannot save files. Open the project in a browser or on a computer to save it.',
          rejected_extension: `This view does not save .${ext} files.`,
          extension_not_enabled: `This view does not save .${ext} files.`,
        }[code] || 'Saving files is not available in this view.';
        this.lastDownload = { name, size: blob.size, type: blob.type, via: 'viewer', error: code };
        if (!quiet.includes(code)) say(why);
        return false;
      }
    }
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      this.lastDownload = { name, size: blob.size, type: blob.type, via: 'browser' };
      return true;
    } catch {
      say('This browser view blocks downloads.');
      return false;
    }
  }

  stamp() { return new Date().toISOString().slice(0, 10); }

  // The file name for every format: the project's name.
  fileBase() { return fileBase(this.ws.projectInfo().name); }

  // Flat net → A4 PDF, in one tap: the shortest face edge 30 mm, one scale
  // on every page (a folded object is opened out on a copy). A face too
  // large for a page at that size is named first, with smaller sizes that
  // fit; each of those saves at once.
  async exportNet(shortest = DEFAULT_SHORTEST) {
    const ws = this.ws;
    const n = this.netCache();
    const plan = n.plan;
    this.netOffer = null;
    if (plan.error) {
      this.netOffer = { key: n.key, text: plan.error, panels: plan.panels || null };
      this.renderNetOffer();
      return;
    }
    const L = this.netA4(shortest);
    if (L.tooBig) {
      const t = L.tooBig;
      const mm = (v) => (Math.round(v * 10) / 10).toString();
      const what = t.panel ? `Face P${t.panel.no}` : 'One piece with its glue tabs';
      const sizes = this.netSizes().filter((x) => x.pages != null && x.shortest < shortest).slice(0, 4);
      this.netOffer = {
        key: n.key,
        text: `Not saved: ${what} is ${mm(t.w)} × ${mm(t.h)} mm when the shortest edge is ${shortest} mm, larger than the printable area of an A4 page (${A4.cw} × ${A4.ch} mm), and faces are never cut. ${sizes.length ? 'Choose a smaller size to save the whole net at one scale:' : 'No smaller size fits it either.'}`,
        panels: t.panel ? [t.panel] : null,
        sizes,
      };
      this.renderNetOffer();
      return;
    }
    const art = ws.artForExport ? (p) => ws.artForExport(p) : null;
    const name0 = ws.projectInfo().name;
    const base = this.fileBase();
    const folded = plan.sources.includes('folded') ? ' It was opened out on a copy: the model stays as it is on the table.' : '';
    const bytes = netPDF(L, { numbers: true, ids: false, name: name0, art, producer: `Paper Fold Studio ${BUILD.version}` });
    const name = `${base}.pdf`;
    this.lastNet = { fmt: 'pdf', name, pages: L.pages.length, shortest: L.shortest, scale: L.scale, pieces: L.plan.pieces.length, splits: L.plan.splits || 0, joins: L.plan.joins.length, tabs: L.tabs.size - L.clashes, clashes: L.clashes, bytes: bytes.length, sources: plan.sources };
    if (!(await this.download(new Blob([bytes], { type: 'application/pdf' }), name))) return;
    const pl = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
    const splits = L.plan.splits ? ` ${pl(L.plan.splits, 'piece was', 'pieces were')} split along a fold to fit a page, both sides numbered alike.` : '';
    const tape = L.clashes ? ` ${pl(L.clashes, 'join has', 'joins have')} no room for a glue tab: tape ${L.clashes === 1 ? 'it' : 'them'}.` : '';
    this.note(`Net saved: ${name}, ${pl(L.pages.length, 'A4 page')}, shortest edge ${Math.round(L.shortest * 10) / 10} mm on every page.${splits}${tape} Print at Actual size / 100% and check that the line on each page measures 50 mm.${folded}`);
  }

  // Flat net → one SVG at the model's own dimensions (1 unit = 1 mm), with
  // join numbers and glue tabs; a folded object is opened out on a copy.
  async exportSVG() {
    const ws = this.ws;
    const n = this.netCache();
    const plan = n.plan;
    this.netOffer = null;
    if (plan.error) {
      this.netOffer = { key: n.key, text: plan.error, panels: plan.panels || null };
      this.renderNetOffer();
      return;
    }
    const art = ws.artForExport ? (p) => ws.artForExport(p) : null;
    const r = netSVGDoc(plan, { numbers: true, ids: false, tabs: true, title: ws.projectInfo().name, art });
    const name = `${this.fileBase()}.svg`;
    this.lastNet = { fmt: 'svg', name, width: r.width, height: r.height, pieces: r.pieces, splits: r.splits, joins: r.joins, tabs: r.tabs, clashes: r.clashes, counts: r.counts, sources: plan.sources, bytes: r.svg.length };
    if (!(await this.download(new Blob([r.svg], { type: 'image/svg+xml' }), name))) return;
    const mm = (v) => (Math.round(v * 10) / 10).toString();
    const folded = plan.sources.includes('folded') ? ' It was opened out on a copy: the model stays as it is on the table.' : '';
    const tape = r.clashes ? ` ${r.clashes} join${r.clashes === 1 ? ' has' : 's have'} no room for a glue tab.` : '';
    this.note(`Net saved: ${name}, ${mm(r.width)} × ${mm(r.height)} mm at the model's own size, ${r.counts.cut} cut, ${r.counts.mountain} mountain and ${r.counts.valley} valley lines.${tape}${folded}`);
  }

  // 3D model → one .obj (millimetres) or .glb file, from the panels
  // themselves (never the scene) in the assembled form. The Claude viewer
  // does not save these types: there, the web app's address is offered.
  async exportModel(fmt = 'obj') {
    const ws = this.ws;
    if (!ws.shell.panels.length) { this.note('There is nothing on the table to export yet.', true); return; }
    if (fmt === 'uv') return this.exportPaintable();
    const pose = 'assembled';
    const base = this.fileBase();
    const header = [`Paper Fold Studio ${BUILD.version} (${BUILD.commit})`, ws.solidsText(), `${ws.shell.panels.length} panels`];
    const size = (v) => v.toArray().map((x) => x.toFixed(1)).join(' × ');
    let blob, name, done;
    if (fmt === 'glb') {
      const r = exportGLB(ws.shell, ws.comp, { pose, generator: `Paper Fold Studio ${BUILD.version}`, meta: { solids: ws.solidsText(), build: BUILD.commit } });
      name = `${base}.glb`;
      blob = new Blob([r.bytes], { type: 'model/gltf-binary' });
      this.lastModel = { kind: 'glb', pose, parts: r.parts, panels: r.panels, triangles: r.triangles, sizeMM: r.sizeMM.toArray(), name, bytes: r.bytes.length };
      done = `3D model saved: ${name}, the assembled form, ${r.parts} part${r.parts === 1 ? '' : 's'}, ${r.triangles} triangles, ${size(r.sizeMM)} mm. One file, with the face colours (artwork is not included in GLB).`;
    } else {
      const r = exportOBJ(ws.shell, ws.comp, { pose, name: base, header });
      name = `${base}.obj`;
      blob = new Blob([r.obj], { type: 'model/obj' });
      this.lastModel = { kind: 'obj', pose, faces: r.faces, vertices: r.vertices, sizeMM: r.sizeMM.toArray(), name, obj: r.obj };
      done = `3D model saved: ${name}, the assembled form, ${r.parts} part${r.parts === 1 ? '' : 's'}, ${r.faces} faces, ${size(r.sizeMM)} mm. OBJ units are millimetres; one file, no .mtl.`;
    }
    if (await this.download(blob, name, { quiet: ['rejected_extension', 'extension_not_enabled'] })) { this.note(done); return; }
    const err = this.lastDownload && this.lastDownload.error;
    if (err === 'rejected_extension' || err === 'extension_not_enabled') {
      this.note(`Not saved: this view cannot save .${fmt} files.`, true);
      $('#exWebExt').textContent = `.${fmt}`;
      $('#exWeb').hidden = false;
    }
  }

  // Compare "My layout" with the suggestions.
  renderAlternatives() {
    const ws = this.ws;
    const a = ws.alt;
    const card = $('#altCard');
    card.hidden = !a || this.app.space !== 'solids';
    if (!a) { this.altSig = null; return; }
    if (this.drop) { this.drop = null; }
    const res = a.result;
    $('#altSummary').textContent = a.searching ? `trying ${a.level} cut${a.level === 1 ? '' : 's'}… ${a.nodes} checked` : res ? `${res.pairs.length} overlapping pair${res.pairs.length === 1 ? '' : 's'} · ${a.list.length} option${a.list.length === 1 ? '' : 's'} · ${(res.ms / 1000).toFixed(1)} s` : '';
    $('#altNote').textContent = a.searching ? 'Keeping your hinges and cuts: one additional cut is tried first, then two, and so on.' : res ? res.note : '';
    const cur = a.idx >= 0 ? a.list[a.idx] : null;
    $('#altApplyBtn').disabled = a.searching || !cur || !cur.valid;
    $('#altApplyBtn').textContent = cur && !cur.valid ? 'Not valid' : 'Accept';
    const sig = `${a.searching}|${a.idx}|${a.list.length}`;
    if (sig === this.altSig) return;
    this.altSig = sig;
    const ol = $('#altList');
    ol.replaceChildren();
    if (a.searching) return;
    const best = a.result && a.result.proven.count ? 'fewest cuts, proven' : 'best found';
    const rows = [{ name: 'My layout', s: a.mine.stats, i: -1, mine: true }, ...a.list.map((s, i) => ({ name: `Option ${i + 1}${i === 0 ? ` (${best})` : ''}`, s, i }))];
    for (const r of rows) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'alt';
      const k = document.createElement('span'); k.className = 'k'; k.textContent = r.name;
      const st = document.createElement('span'); st.className = 's'; st.textContent = r.s ? ws.altStatsText(r.s, !!r.mine) : '';
      b.append(k, st);
      b.setAttribute('aria-current', String(r.i === a.idx));
      b.addEventListener('click', () => ws.previewAlternative(r.i));
      li.appendChild(b);
      ol.appendChild(li);
    }
    if (cur) {
      // Why each additional cut was chosen.
      for (const t of ws.altWhy(cur)) {
        const li = document.createElement('li');
        li.className = 'legend-alt';
        li.textContent = t;
        ol.appendChild(li);
      }
      const lg = document.createElement('li');
      lg.className = 'legend-alt';
      lg.innerHTML = 'On the net: <i style="background:#ff3df0"></i>additional cut. Everything else keeps its hinges, cuts and place; only the freed part moves.';
      ol.appendChild(lg);
    }
  }

  label(v) { $('#hingeAngleLabel').textContent = v === null ? '—' : `${Math.round(v)}°`; }

  syncSolidAngle() {
    const a = this.ws.selectedAngle();
    const el = $('#hingeAngle');
    el.disabled = a === null;
    if (a !== null && document.activeElement !== el) el.value = String(Math.round(a));
    this.label(a);
  }

  render() {
    const app = this.app;
    const ws = this.ws;
    const solids = app.space === 'solids';
    $('#paperDock').hidden = solids;
    $('#solidsDock').hidden = !solids;
    $('#paperBtn').hidden = solids;
    $$('[data-space]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.space === app.space)));
    $$('[data-nav-solids]').forEach((b) => { b.hidden = !solids; });
    $('#navFocus').hidden = !solids;
    const labelled = $('#navBar').classList.contains('labelled');
    $('#navLabels').setAttribute('aria-pressed', String(labelled));
    $('#navLabels .nl').textContent = labelled ? 'Hide labels' : 'Show labels';
    // Undo / Redo for the active workspace.
    $('#undoBtn').disabled = solids ? ws.history.length === 0 : !app.history.canUndo;
    $('#redoBtn').disabled = solids ? !ws.canRedo() : !app.history.canRedo;
    // Project title.
    const info = ws.projectInfo();
    $('#projectName').textContent = solids ? info.name : 'Paper sheet';
    const st = $('#projectState');
    const dirty = solids && info.dirty && !!ws.changes;
    st.textContent = !solids ? `${(app.paper.W * 100).toFixed(0)} × ${(app.paper.H * 100).toFixed(0)} cm` : dirty ? 'Unsaved changes' : info.savedAt ? `Saved ${new Date(info.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not saved yet';
    st.classList.toggle('dirty', dirty);
    $('#menuTitle').textContent = `${$('#projectName').textContent} · ${st.textContent}`;
    $('#saveShellBtn').disabled = !solids;
    $('#diagChips').hidden = !solids;
    if (!solids) { $('#issueCard').hidden = true; $('#infoPanel').hidden = true; $('#altCard').hidden = true; this.renderSheet(); return; }
    const tool = ws.state.tool;
    const netTools = ['open', 'edges', 'join', 'tri', 'layout'];
    const tab = tool === 'build' || tool === 'inspect' ? 'solid' : tool === 'shape' ? 'surface' : netTools.includes(tool) ? 'net' : 'solid';
    const sub = tab === 'net' ? (tool === 'layout' && ws.state.netSub === 'alts' ? 'alts' : tool) : null;
    $$('#solidTabs [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    $$('.subtools [data-stool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stool === sub)));
    $$('[data-tabfor]').forEach((g) => { g.hidden = g.dataset.tabfor !== tab; });
    const ssub = ws.solidSub;
    $$('[data-ssub]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ssub === ssub)));
    $$('[data-mpick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mpick === (ws.state.mirrorPick || 'modules'))));
    $$('[data-jmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.jmode === ws.joinMode)));
    const tsel = ws.triSel;
    ['#triPrevBtn', '#triNextBtn', '#triApplyBtn', '#triCancelBtn'].forEach((id) => { $(id).disabled = !tsel; });
    $('#triHint').textContent = tsel ? ws.triText() : 'Tap a face in the net or on the floating form. A four-sided face shows its two diagonals (◀ ▶ to switch); a face with more corners shows a full split into triangles from one corner (◀ ▶ to move that corner). Apply adds the fold lines; nothing changes before that.';
    const ctx = tab === 'net' ? sub : tab === 'solid' ? (ssub === 'add' ? 'build' : ssub) : tool === 'inspect' ? 'build' : tool;
    $$('[data-sfor]').forEach((c) => { c.hidden = c.dataset.sfor !== ctx; });
    const subName = { open: 'Open', edges: 'Edit edge', join: 'Join edge', tri: 'Triangulate', layout: 'Arrange', alts: 'Alternate nets' };
    $('#sheetTitle').textContent = tab === 'solid' ? `Solid Modeling · ${{ add: 'Add / Remove', mirror: 'Symmetry', scale: 'Scale' }[ssub]}` : tab === 'surface' ? 'Surface Modeling · Modify' : `Net · ${subName[sub] || ''}`;
    $('#navTurn').setAttribute('aria-pressed', String(!!ws.navTurn));
    $$('[data-omode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.omode === ws.state.openMode)));
    $$('[data-addtype]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.addtype === ws.addType)));
    if ($('#addTypeSel').value !== ws.addType) $('#addTypeSel').value = ws.addType;
    $('#labelsBtn').setAttribute('aria-pressed', String(!!ws.state.showLabels));
    $('#idsBtn').setAttribute('aria-pressed', String(!!ws.state.showIds));
    $$('[data-etap]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.etap === (ws.state.edgeTap || 'switch'))));
    this.syncSolidAngle();
    // Diagnostics: Info and Errors chips, collapsed by default.
    const closed = ws.shell.isClosed();
    const check = !closed && !ws.anim ? ws.layoutCheck() : null;
    const nErr = check ? check.errors : (ws.overlapPairs || 0);
    const nWarn = check ? check.warnings : 0;
    const badge = $('#errCount');
    badge.textContent = String(nErr + nWarn);
    badge.className = `n${nErr ? ' bad' : nWarn ? ' warn' : ''}`;
    $('#errChip .cl').textContent = nErr || nWarn ? (nErr ? 'Errors' : 'Warnings') : 'No errors';
    $('#infoChip').setAttribute('aria-expanded', String(this.drop === 'info'));
    $('#errChip').setAttribute('aria-expanded', String(this.drop === 'errors'));
    const ip = $('#infoPanel');
    ip.hidden = this.drop !== 'info';
    if (!ip.hidden) {
      $('#infoText').textContent = ws.infoText();
      $('#infoNet').textContent = [ws.netSentence ? ws.netSentence() : '', ws.viewText ? ws.viewText() : ''].filter(Boolean).join(' ');
    }
    this.renderAlternatives();
    this.renderIssues();
    if (ws.alt) { $('#issueCard').hidden = true; $('#infoPanel').hidden = true; }
    if (!$('#exportDialog').hidden) this.renderExport();
    this.renderSheet();
  }

  // Phone: the tools sheet opens and closes; desktop: always open.
  renderSheet() {
    const phone = window.innerWidth <= 640;
    $('#toolSheet').classList.toggle('open', !phone || !!this.sheetOpen);
    document.body.classList.toggle('sheet-open', phone && !!this.sheetOpen);
    $('#sheetToggle').setAttribute('aria-expanded', String(!!this.sheetOpen));
    $('#sheetToggleLabel').textContent = this.sheetOpen ? 'Hide tools' : 'Show tools';
  }
}
