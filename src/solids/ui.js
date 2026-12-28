import { PRESETS } from './workspace.js';
import { zipFiles } from '../zip.js';
import { netSVGDoc, netSVGSheet, netLayoutA4, netPDF, sheetSVG, fitBudget, maxScale, fileBase, DEFAULT_SHORTEST, PAGE_BUDGET, MAX_BUDGET } from './netprint.js';
import { refusalText } from './validate.js';
import { exportGLB, exportOBJ } from './export3d.js';
import { makeBackup, readBackup, restoreBackup } from './backup.js';
import { studioThumb, studioThumbOf, studioView, STUDIO_AZ, STUDIO_EL, THUMB_V } from './thumbs.js';
import { projects } from './projects.js';
import { BUILD } from '../version.js';
import { TL_FPS } from './tlvideo.js';
import { SOUND_LABELS as SOUND_NAMES } from '../sound.js';

// Where the app runs as an ordinary web page (it saves every file type).
export const WEB_APP = 'https://amalendhusp.github.io/3d-Geometry/';

// Screen controls for the Solid → Unfold workspace.

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// Export: the one line under the chosen format.
const EX_DESC = {
  'model:usdz': 'Paint in Procreate',
  'model:uv': 'Paint-ready OBJ with its UV map: paint in 3D apps',
  'model:obj': 'Geometry only',
  'model:glb': 'View in 3D/VR',
  'net:pdf': 'Print, cut and fold',
  'net:svg': 'Swipe the layouts; tap to choose one or more',
  video: 'Replay your process',
  'video:1': 'Replay your process at its own pace',
  'video:0.5': 'Every step, twice as fast',
  'video:0.25': 'Every step, four times as fast',
};
// A length as the player shows it: 0:42, 1:05.
const clockText = (sec) => { const t = Math.max(1, Math.round(sec || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const PACE_WORDS = { 1: 'Full length', 0.5: 'Half length', 0.25: 'Quarter length' };
// The 3D Model picture saved by the camera button (the preview's 4:3 shape).
const SNAP_W = 1600, SNAP_H = 1200;
const canvasBlob = (c) => new Promise((res) => c.toBlob((b) => res(b), 'image/png'));

// A length in words: "37 seconds", "1 minute 5 seconds".
const lengthText = (sec) => {
  const t = Math.max(1, Math.round(sec || 0));
  const m = Math.floor(t / 60), s = t % 60;
  const part = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return m ? `${part(m, 'minute')}${s ? ` ${part(s, 'second')}` : ''}` : part(s, 'second');
};

// When a project was saved, briefly: today at a time, else the date.
function savedWhen(t) {
  const d = new Date(t);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  const same = d.toDateString() === now.toDateString();
  try {
    return same ? `Today, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  } catch { return d.toLocaleDateString(); }
}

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
    on('#exportClose', () => { if (this.tlBusy) this.tlBusy.abort(); this.rpPause(); this.app.sound?.duck?.('replay', false); $('#exportDialog').hidden = true; });
    // Export: three cards, one chosen at a time, and its formats below. A tap
    // on a card, a format or a size only chooses; the one action at the
    // bottom right (Download …, Preview PDF, Create Replay) makes the file.
    // The choices stay for this visit (3D Model, paint-ready OBJ and A4 PDF
    // to begin with).
    this.exKind = 'model';
    this.exFmt = { model: 'usdz', net: 'pdf', video: 'mp4' };
    // Making Replay's length: Full, ½ or ¼; and its sound (Silent to begin
    // with, whatever the workspace's sound is)
    this.tlPace = 1;
    this.rpSound = 'silent';
    this.rpRepeat = false;
    this.exUV = { res: 4096, mtl: true };
    this.exUSDZ = { res: 4096 };
    this.pp = { open: false, edge: DEFAULT_SHORTEST, budget: PAGE_BUDGET, page: 0, key: null, keep: null };
    $$('#exportDialog [data-ex]').forEach((b) => b.addEventListener('click', () => this.exSelect(b.dataset.ex)));
    $$('#exportDialog [data-fmt]').forEach((b) => b.addEventListener('click', () => {
      const [k, f] = b.dataset.fmt.split(':');
      if (this.tlBusy || this.exBusy || k === 'video') return;
      if (this.exFmt[k] === f) return;
      this.exFmt[k] = f;
      this.clearExportMsg();
      $('#exWeb').hidden = true;
      this.netOffer = null;
      this.uvOffer = null;
      if (k === 'net' && f !== 'pdf') this.pp.open = false;
      this.renderExport();
    }));
    // (one texture size for USDZ and the paint-ready OBJ)
    $$('#texRes [data-res]').forEach((b) => b.addEventListener('click', () => {
      if (this.tlBusy || this.exBusy) return;
      this.exUSDZ.res = this.exUV.res = +b.dataset.res;
      this.renderExport();
    }));
    $$('#rpPace [data-pace]').forEach((b) => b.addEventListener('click', () => {
      if (this.tlBusy || this.exBusy) return;
      const f = +b.dataset.pace;
      if (this.tlPace === f) return;
      this.tlPace = f;
      this.rpPause();
      this.clearExportMsg();
      this.renderExport();
    }));
    // Making Replay's sound: one dropdown. Choose audio file… is a label of
    // the file input, so the device's own picker opens straight from the tap
    // (also on an iPhone); the file is read here and never sent anywhere.
    const sndList = $('#rpSndList'), sndBtn = $('#rpSndBtn');
    const sndItems = () => [...sndList.children].filter((x) => !x.hidden);
    const sndOpen = (open, focus = true) => {
      sndList.hidden = !open;
      sndBtn.setAttribute('aria-expanded', String(open));
      if (open && focus) (sndItems().find((x) => x.getAttribute('aria-selected') === 'true') || sndItems()[0])?.focus({ preventScroll: true });
    };
    this.rpSndOpen = sndOpen;
    sndBtn.addEventListener('click', () => { if (this.tlBusy) return; sndOpen(sndList.hidden); });
    $$('#rpSndList [data-snd]').forEach((b) => b.addEventListener('click', () => {
      sndOpen(false);
      sndBtn.focus({ preventScroll: true });
      this.rpChooseSound(b.dataset.snd);
    }));
    $('#rpSndPick').addEventListener('click', (e) => {
      if (this.tlBusy) { e.preventDefault(); return; }
      // (the audio device wakes inside the tap, as phones require)
      this.app.sound?.wake?.();
      setTimeout(() => sndOpen(false, false), 0);
    });
    $('#rpSndPick').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#rpSndPick').click(); } });
    $('#rpSndPick').tabIndex = 0;
    $('#rpAudioFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) this.rpLoadFile(f);
      e.target.value = '';
    });
    sndList.addEventListener('keydown', (e) => {
      const items = sndItems(), i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); sndOpen(false); sndBtn.focus({ preventScroll: true }); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus({ preventScroll: true }); }
    });
    document.addEventListener('pointerdown', (e) => { if (!sndList.hidden && !e.target.closest?.('#rpSound')) sndOpen(false, false); }, true);
    $('#rpRepeat').addEventListener('click', () => {
      if (this.tlBusy) return;
      const k0 = this.rpSoundKey();
      this.rpRepeat = !this.rpRepeat;
      if (this.app.sound) this.app.sound.fileRepeat = this.rpRepeat;
      this.app.sound?.wake?.();
      if (this.rpSoundKey() !== k0) { this.rpPause(); this.clearExportMsg(); this.renderExport(); this.rpResound(); }
      this.rpHear();
    });
    on('#exGo', () => this.exAction());
    on('#uvShowBtn', () => this.showUVIssue());
    on('#uvSplitBtn', async () => {
      if (this.exBusy || this.tlBusy) return;
      this.clearExportMsg();
      this.exBusy = 'model';
      this.renderExport();
      try { await this.exportPaintable({ split: true, fmt: this.exFmt.model === 'usdz' ? 'usdz' : 'uv' }); } finally { this.exBusy = null; this.renderExport(); }
    });
    // the arrow keys move the choice in each group (tabs, formats, sizes)
    $('#exportDialog').addEventListener('keydown', (e) => {
      const r = e.target.closest('[role="radiogroup"], [role="tablist"]');
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (!r || !(e.key in keys)) return;
      e.preventDefault();
      const opts = [...r.querySelectorAll('[role="radio"], [role="tab"]')];
      const i = opts.indexOf(document.activeElement);
      const nx = opts[(i + keys[e.key] + opts.length) % opts.length];
      nx.click(); nx.focus();
    });
    // Making Replay: Stop while it is being made.
    on('#tlStop', () => { if (this.tlBusy) this.tlBusy.abort(); });
    // a replay that would be saved without the sound chosen
    on('#rpRetry', () => this.rpRetry());
    on('#rpSilent', () => this.rpDownloadSilent());
    on('#netShowBtn', () => this.showNetIssue());
    this.buildPlanner();
    this.buildSvgGallery();
    this.buildReplay();
    this.buildShots();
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
    on('#renameCancel', () => { $('#renameDialog').hidden = true; });
    on('#renameConfirm', () => this.confirmRename());
    $('#renameName').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.confirmRename(); if (e.key === 'Escape') $('#renameDialog').hidden = true; });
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
    this.saveDialogMode(false);
    const inp = $('#saveName');
    inp.value = ws.projectInfo().name === 'Untitled' ? ws.autoName() : ws.projectInfo().name;
    $('#saveDialog').hidden = false;
    inp.focus(); inp.select();
  }

  // Save As: a separate, editable copy under a new name. The copy becomes
  // the open project; the one you had stays in the Studio as last saved.
  saveProjectAs() {
    const ws = this.ws;
    if (this.app.space !== 'solids') return;
    this.afterSave = null;
    this.saveDialogMode(true);
    const inp = $('#saveName'), info = ws.projectInfo();
    const base = info.name === 'Untitled' ? ws.autoName() : info.name;
    const names = new Set(ws.projectList().map((e) => e.name));
    let name = info.id ? `${base} copy` : base;
    for (let k = 2; info.id && names.has(name); k++) name = `${base} copy ${k}`;
    inp.value = name.slice(0, 60);
    $('#saveDialog').hidden = false;
    inp.focus(); inp.select();
  }

  saveDialogMode(asCopy) {
    this.saveAsCopy = asCopy;
    $('#saveTitle').textContent = asCopy ? 'Save As' : 'Save (Studio)';
    $('#saveNote').textContent = asCopy
      ? 'A separate copy in this browser\'s Studio, which you go on editing. The project you had stays as it was last saved.'
      : 'Projects are kept in this browser\'s Studio. Export saves a file you can keep elsewhere.';
    $('#saveConfirm').textContent = asCopy ? 'Save copy' : 'Save';
  }

  // Rename: the project's name (beside the menu, or at the top of it on a phone).
  openRename() {
    const inp = $('#renameName');
    inp.value = this.ws.projectInfo().name;
    $('#renameDialog').hidden = false;
    inp.focus(); inp.select();
  }

  confirmRename() {
    const name = $('#renameName').value.trim();
    if (!name) { $('#renameName').focus(); return; }
    if (this.ws.renameProject(name)) $('#renameDialog').hidden = true;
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
    this.app.toast(`Backup saved: ${name}, ${b.count} project${b.count === 1 ? '' : 's'}${b.timelapses ? `, ${b.timelapses} with ${b.timelapses === 1 ? 'its' : 'their'} timelapse` : ''}${b.paintingCount ? `, ${b.paintingCount} imported painting${b.paintingCount === 1 ? '' : 's'}` : ''}${b.paintingsMissing ? ` (${b.paintingsMissing} painting${b.paintingsMissing === 1 ? ' is' : 's are'} no longer in this browser and could not be included)` : ''}. Project menu → Restore puts them back in the Studio.${unsaved}`, 8000);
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
    // (no explanation under the cards: only a note after Restore, or in Add)
    const note = document.querySelector('#galleryDialog .gnote');
    if (note) {
      note.textContent = opts.note || (adding ? 'Tap a model: a copy is added beside yours (one Undo step); your project stays open.' : '');
      note.hidden = !note.textContent;
    }
    $('#galleryImport').hidden = adding;
    const cards = $('#galleryCards');
    cards.replaceChildren();
    cards.scrollLeft = 0;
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
    // Pages of six (two columns of three on a portrait phone, three of two
    // wider), side by side: a swipe, the wheel or the arrows turn a page.
    let page = null;
    list.forEach((e, i) => {
      if (i % 6 === 0) {
        page = document.createElement('div');
        page.className = 'gpage';
        page.setAttribute('role', 'group');
        page.setAttribute('aria-label', `Projects ${i + 1} to ${Math.min(list.length, i + 6)} of ${list.length}`);
        cards.appendChild(page);
      }
      const card = document.createElement('div');
      card.className = 'card';
      card.setAttribute('role', 'listitem');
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
      const w = document.createElement('span'); w.className = 'gwhen';
      w.textContent = savedWhen(e.savedAt);
      go.append(th, b, w);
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
        del.addEventListener('click', () => {
          if (!window.confirm(`Delete “${e.name}” from this browser? This cannot be undone.`)) return;
          const keep = cards.scrollLeft;
          ws.deleteProject(e.id);
          this.openGallery(mode);
          $('#galleryCards').scrollLeft = keep;
          this.galleryNav();
        });
        card.appendChild(del);
      }
      page.appendChild(card);
    });
    $('#galleryDialog').hidden = false;
    const dots = $('#galleryDots');
    dots.replaceChildren(...Array.from({ length: list.length > 6 ? Math.ceil(list.length / 6) : 0 }, () => document.createElement('span')));
    // (the page with the open project in view)
    const curCard = cards.querySelector('.card.current');
    if (curCard) cards.scrollLeft = Math.max(0, curCard.closest('.gpage').offsetLeft - cards.offsetLeft);
    this.galleryNav();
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

  // The Studio row: the arrows show where there is more to see (computer);
  // a mouse wheel turns into a sideways scroll; Left and Right move between
  // cards.
  galleryNav() {
    const row = $('#galleryCards');
    const wrap = $('#galleryRow');
    if (!row || !wrap) return;
    if (!this.galleryWired) {
      this.galleryWired = true;
      const step = (dir) => row.scrollBy({ left: dir * row.clientWidth, behavior: 'smooth' });
      $('#galleryPrev').addEventListener('click', () => step(-1));
      $('#galleryNext').addEventListener('click', () => step(1));
      row.addEventListener('scroll', () => this.galleryNav(), { passive: true });
      // (a turn of the wheel turns one page; a burst of wheel events, one)
      let wheelAt = 0;
      row.addEventListener('wheel', (ev) => {
        if (row.scrollWidth <= row.clientWidth + 1 || ev.ctrlKey) return;
        if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
        ev.preventDefault();
        const now = performance.now();
        if (Math.abs(ev.deltaY) < 4 || now - wheelAt < 380) { if (Math.abs(ev.deltaY) >= 4) wheelAt = now; return; }
        wheelAt = now;
        step(ev.deltaY > 0 ? 1 : -1);
      }, { passive: false });
      row.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'Home' && ev.key !== 'End') return;
        const opens = [...row.querySelectorAll('.gopen')];
        if (!opens.length) return;
        const at = opens.indexOf(document.activeElement.closest('.card')?.querySelector('.gopen'));
        let i = ev.key === 'Home' ? 0 : ev.key === 'End' ? opens.length - 1 : (at < 0 ? 0 : at + (ev.key === 'ArrowRight' ? 1 : -1));
        i = Math.max(0, Math.min(opens.length - 1, i));
        ev.preventDefault();
        opens[i].focus({ preventScroll: true });
        opens[i].closest('.card').scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      });
      window.addEventListener('resize', () => { if (!$('#galleryDialog').hidden) this.galleryNav(); });
    }
    const more = row.scrollWidth > row.clientWidth + 2;
    wrap.classList.toggle('more', more);
    $('#galleryPrev').disabled = !more || row.scrollLeft <= 2;
    $('#galleryNext').disabled = !more || row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
    const at = Math.round(row.scrollLeft / Math.max(1, row.clientWidth));
    [...$('#galleryDots').children].forEach((d, i) => d.classList.toggle('on', i === at));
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
    this.pp.open = false;
    this.rpOpen = false;
    $('#exWeb').hidden = true;
    this.renderExport();
    $('#exportDialog').hidden = false;
    // (the dialog itself takes the focus: Tab reaches the chosen card)
    $('#exportDialog .sheet').focus({ preventScroll: true });
  }

  // A tap on a card: that card is chosen and its formats show; nothing is made.
  exSelect(k) {
    if (this.tlBusy || this.exBusy || !['model', 'net', 'video'].includes(k)) return;
    if (this.exKind === k) return;
    this.exKind = k;
    this.rpPause();
    if (k !== 'video') this.freeStill();
    this.clearExportMsg();
    $('#exWeb').hidden = true;
    this.renderExport();
    $('#exBody').scrollTop = 0;
  }

  // (kept for scripts that chose and made a file in one step)
  async exportKind(k) {
    if (this.tlBusy || this.exBusy) return;
    if (this.exKind !== k) { this.exKind = k; this.renderExport(); }
    return this.exAction();
  }

  // The action at the bottom right: make the chosen file and save it (or say
  // why not). Paper Pattern's PDF shows its A4 preview first, and Making
  // Replay is created first, then plays here before it is downloaded.
  async exAction() {
    if (this.tlBusy || this.exBusy) return;
    const k = this.exKind;
    this.clearExportMsg();
    $('#exWeb').hidden = true;
    if (k !== 'net') this.netOffer = null;
    if (k !== 'model') this.uvOffer = null;
    const why = this.exBlocked && this.exBlocked[k];
    if (why) { this.renderExport(); this.note(why, true); return; }
    if (k === 'video') { this.renderExport(); return this.replayTap(); }
    this.exBusy = k;
    this.renderExport();
    try {
      if (k === 'net') await (this.exFmt.net === 'svg' ? this.exportSVG() : this.exportNet(this.pp.edge));
      else if (k === 'model') await this.exportModel(this.exFmt.model);
    } finally {
      this.exBusy = null;
      this.renderExport();
    }
  }

  exTexRes() { return this.exUSDZ.res === 2048 ? 2048 : 4096; }

  // The dialog as chosen: the card, its formats and the one line under them,
  // the texture size, what blocks a file, the A4 preview and the replay, and
  // the footer.
  renderExport() {
    const ws = this.ws;
    const empty = !ws.shell.panels.length;
    const busy = !!this.tlBusy || !!this.exBusy;
    const k = this.exKind;
    const blocked = {};
    const nothing = 'There is nothing on the table to export yet.';
    if (empty) blocked.net = blocked.model = nothing;
    const v = this.renderVideo();
    if (v.blocked) blocked.video = v.why;
    this.exBlocked = blocked;
    this.exVideo = v;
    for (const b of $$('#exportDialog [data-ex]')) {
      const on = b.dataset.ex === k;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy && !on));
    }
    $('#exBody').setAttribute('aria-labelledby', `exTab-${k}`);
    for (const sec of $$('#exportDialog [data-opts]')) sec.hidden = sec.dataset.opts !== k;
    for (const b of $$('#exportDialog [data-fmt]')) {
      const [g, f] = b.dataset.fmt.split(':');
      const on = this.exFmt[g] === f;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy));
    }
    $('#exDesc-model').textContent = EX_DESC[`model:${this.exFmt.model}`];
    $('#exDesc-net').textContent = EX_DESC[`net:${this.exFmt.net}`];
    $('#exDesc-video').textContent = EX_DESC[`video:${this.tlPace}`] || EX_DESC.video;
    // each length, as it will be, before the replay is made
    const lens = v.lens || null;
    for (const b of $$('#rpPace [data-pace]')) {
      const f = +b.dataset.pace;
      const on = f === this.tlPace;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy));
      const L = lens && lens.find((x) => x.f === f);
      const t = b.querySelector('.pace-t');
      t.textContent = L ? clockText(L.sec) : '';
      t.hidden = !L;
      b.setAttribute('aria-label', L ? `${PACE_WORDS[f]}, ${lengthText(L.sec)}` : PACE_WORDS[f]);
    }
    this.renderSound(busy);
    const tex = this.exFmt.model === 'usdz' || this.exFmt.model === 'uv' || this.exFmt.model === 'glb';
    $('#texRes').hidden = !tex;
    for (const b of $$('#texRes [data-res]')) {
      const on = +b.dataset.res === this.exTexRes();
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute('aria-disabled', String(busy));
    }
    this.renderNetOffer();
    this.renderUVOffer();
    this.renderPlanner();
    this.renderReplay();
    this.renderRpIssue();
    this.renderView();
    this.renderFoot();
  }

  // The previews' pictures: the 3D Model turned by a drag (or the arrow
  // keys), the Making Replay frame picked on its bar before the video is
  // made, and the camera button that saves either as a PNG.
  buildShots() {
    this.mv = { view: null, key: null, az: STUDIO_AZ, el: STUDIO_EL, turned: false, drawn: null };
    this.still = null; this.stillKey = null; this.stillU = 0; this.stillDrawn = null;
    const cv = $('#exShotCv');
    let drag = null, queued = false;
    const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; this.drawModel(); }); } };
    const turned = () => { if (!this.mv.turned) { this.mv.turned = true; $('#exShotCap').hidden = true; } };
    // (the preview takes the dialog's room: drawn again at its new size)
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (this.exKind === 'model' && this.mv.view && !$('#exportDialog').hidden) redraw(); }).observe($('#exShot'));
    cv.addEventListener('pointerdown', (e) => {
      if (this.exKind !== 'model' || !this.mv.view || e.button > 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, az: this.mv.az, el: this.mv.el };
      try { cv.setPointerCapture(e.pointerId); } catch { /* gone */ }
      e.preventDefault();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      // (a drag across the preview turns the model about once round; up and
      // down tilts it, from just above the floor to straight down)
      const k = (2 * Math.PI) / Math.max(240, cv.clientWidth * 1.6);
      this.mv.az = drag.az - (e.clientX - drag.x) * k;
      this.mv.el = Math.max(0.05, Math.min(1.45, drag.el + (e.clientY - drag.y) * k));
      turned();
      redraw();
    });
    const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('keydown', (e) => {
      if (this.exKind !== 'model' || !this.mv.view) return;
      const step = Math.PI / 12;
      const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (!d) return;
      e.preventDefault();
      this.mv.az += d[0];
      this.mv.el = Math.max(0.05, Math.min(1.45, this.mv.el + d[1]));
      turned();
      redraw();
    });
    $('#exSnap').addEventListener('click', () => this.snap());
    $('#rpSnap').addEventListener('click', () => this.snap());
    const pick = $('#rpPick');
    let pq = false;
    pick.addEventListener('input', () => {
      if (!this.still) return;
      this.stillU = (Number(pick.value) / 1000) * this.still.total;
      this.pickTime();
      if (!pq) { pq = true; requestAnimationFrame(() => { pq = false; this.drawStill(); }); }
    });
    pick.addEventListener('change', () => this.drawStill());
    // (closing Export, by any way, lets go of what the pictures hold)
    new MutationObserver(() => { if ($('#exportDialog').hidden) this.freeShots(); }).observe($('#exportDialog'), { attributes: true, attributeFilter: ['hidden'] });
  }

  // The model in the Studio set, ready to turn (made again when it changes).
  modelView() {
    const ws = this.ws;
    if (!ws.shell.panels.length) return false;
    const key = `${this.netKey()}|${ws.comp.artRev || 0}`;
    if (this.mv.key !== key) {
      if (this.mv.view) this.mv.view.dispose();
      let v = null;
      try { v = studioView(ws, ws.comp, ws.shell); } catch { v = null; }
      this.mv.view = v; this.mv.key = key; this.mv.drawn = null;
    }
    return !!this.mv.view;
  }

  drawModel() {
    const v = this.mv.view;
    if (!v) return;
    let src = null;
    // (drawn at the preview's own size, which now takes the dialog's room)
    const box = $('#exShot');
    const bw = Math.min(1100, Math.round(box?.clientWidth || 0)), bh = Math.min(900, Math.round(box?.clientHeight || 0));
    const size = bw > 40 && bh > 40 ? { width: bw, height: bh } : {};
    const pr = Math.min(2, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));
    try { src = v.render(this.mv.az, this.mv.el, { pixelRatio: size.width ? pr : 2, ...size }); } catch { src = null; }
    if (!src) return;
    const cv = $('#exShotCv');
    if (cv.width !== src.width || cv.height !== src.height) { cv.width = src.width; cv.height = src.height; }
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    this.mv.drawn = `${this.mv.key}|${this.mv.az}|${this.mv.el}|${bw}x${bh}`;
  }

  // Making Replay before it is made: the frame at the playhead, drawn from
  // the record (made again when the record or the length changes).
  stillNow() {
    const ws = this.ws;
    if (!ws.tlStill || this.tlBusy) return false;
    const key = this.tlKeyNow();
    if (this.stillKey !== key) {
      this.freeStill();
      let s = null;
      try { s = ws.tlStill({ pace: this.tlPace }); } catch (e) { console.warn('replay frame', e); s = null; }
      this.still = s;
      this.stillKey = this.tlKeyNow();
      // (it opens on the finished model, where the making ends)
      this.stillU = s ? s.making : 0;
      this.stillDrawn = null;
    }
    return !!this.still;
  }

  drawStill() {
    const s = this.still;
    if (!s) return;
    let r = null;
    try { r = s.at(this.stillU); } catch (e) { console.warn('replay frame', e); r = null; }
    if (!r) return;
    const cv = $('#exShotCv');
    if (cv.width !== r.canvas.width || cv.height !== r.canvas.height) { cv.width = r.canvas.width; cv.height = r.canvas.height; }
    cv.getContext('2d').drawImage(r.canvas, 0, 0);
    this.stillDrawn = `${this.stillKey}|${Math.round(r.t * 30)}`;
  }

  pickTime() {
    const s = this.still;
    if (!s) return;
    const f = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
    $('#rpPickTime').textContent = `${f(this.stillU)} / ${clockText(s.total)}`;
    $('#rpPick').value = String(Math.round((this.stillU / Math.max(1e-6, s.total)) * 1000));
  }

  freeStill() {
    if (this.still) this.still.dispose();
    this.still = null; this.stillKey = null; this.stillDrawn = null;
  }

  freeShots() {
    this.freeStill();
    if (this.mv.view) { this.mv.view.settle(); this.mv.view.dispose(); }
    this.mv.view = null; this.mv.key = null; this.mv.drawn = null;
    const cv = $('#exShotCv');
    cv.width = 0; cv.height = 0;
  }

  // The camera button: the 3D Model as turned, at 1600 × 1200, or the
  // replay's frame at the playhead (before or after the video is made), at
  // the video's size, drawn directly: the scene and its artwork only.
  async snap() {
    if (this.tlBusy || this.exBusy) return;
    const base = this.fileBase();
    let blob = null, name = '', what = '';
    try {
      if (this.exKind === 'model') {
        if (!this.modelView()) return;
        const src = this.mv.view.render(this.mv.az, this.mv.el, { width: SNAP_W, height: SNAP_H });
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height;
        c.getContext('2d').drawImage(src, 0, 0);
        this.mv.view.settle();
        blob = await canvasBlob(c);
        c.width = 0; c.height = 0;
        name = `${base}_view.png`;
        what = `the model as you turned it, ${SNAP_W} × ${SNAP_H}`;
      } else if (this.exKind === 'video') {
        const t = this.tlLast;
        const made = !!t && t.key === this.tlKeyNow();
        let u = this.stillU;
        if (made) {
          // (the playhead in the replay's own time: a recorder that fell
          // behind real time can stretch the file's clock)
          const v = $('#rpVideo');
          this.rpPause();
          u = v.currentTime || 0;
          if (Number.isFinite(v.duration) && v.duration > 0 && Math.abs(v.duration - t.seconds) > 0.05 * t.seconds) u *= t.seconds / v.duration;
        }
        if (!this.stillNow()) { this.note('There is no frame to save yet.', true); return; }
        const r = this.still.at(u);
        blob = await canvasBlob(r.canvas);
        const sec = Math.round(r.t);
        name = `${base}_frame-${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, '0')}s.png`;
        what = `the replay at ${Math.floor(r.t / 60)}:${String(Math.floor(r.t % 60)).padStart(2, '0')}, ${r.canvas.width} × ${r.canvas.height}`;
        if (!made) this.drawStill();
      } else return;
    } catch (e) {
      this.note(`The picture could not be made (${e && e.message ? e.message : e}).`, true);
      return;
    }
    if (!blob) { this.note('The picture could not be made.', true); return; }
    if (await this.download(blob, name)) this.note(`Saved ${name}.`, false, `Picture saved: ${name}, ${what}.`);
  }

  // The chosen output's preview, right under the tabs: the model with its
  // artwork (3D Model), the A4 sheet or the flat pattern (Paper Pattern), a
  // poster frame and then the replay itself (Making Replay).
  exShotUrl() {
    const ws = this.ws;
    if (!ws.shell.panels.length) return null;
    const key = `${this.netKey()}|${ws.comp.artRev || 0}`;
    if (!this.exShotC || this.exShotC.key !== key) {
      let url = null;
      try { url = studioThumb(ws, ws.comp, ws.shell, { pixelRatio: 2 }); } catch { url = null; }
      this.exShotC = { key, url };
    }
    return this.exShotC.url;
  }

  renderView() {
    const k = this.exKind;
    const made = k === 'video' && !!this.tlLast && this.tlLast.key === this.tlKeyNow() && !this.tlBusy;
    // 3D Model: the model, turned by a drag; Making Replay before it is
    // made: the frame at the playhead (else the poster picture)
    const model = k === 'model' && this.modelView();
    if (k !== 'video' || made || this.tlBusy) this.freeStill();
    const still = k === 'video' && !this.tlBusy && !made && this.stillNow();
    const want = (k === 'model' && !model) || (k === 'video' && !this.tlBusy && !made && !still);
    const url = want ? this.exShotUrl() : null;
    $('#exShot').hidden = !(model || still || url);
    $('#exShot').classList.toggle('turn', !!model);
    $('#exShot').classList.toggle('frame', !!still);
    const cv = $('#exShotCv');
    cv.hidden = !(model || still);
    cv.tabIndex = model ? 0 : -1;
    cv.setAttribute('aria-label', model ? 'The model with its artwork: drag, or use the arrow keys, to turn it' : 'The replay at the playhead');
    $('#exShotImg').hidden = !url;
    if (url) {
      const img = $('#exShotImg');
      if (img.getAttribute('src') !== url) img.src = url;
      img.alt = k === 'model' ? 'The model with its artwork' : 'Poster frame: the model as the replay ends';
    }
    if (model) {
      const box = $('#exShot');
      const bw = Math.min(1100, Math.round(box?.clientWidth || 0)), bh = Math.min(900, Math.round(box?.clientHeight || 0));
      if (this.mv.drawn !== `${this.mv.key}|${this.mv.az}|${this.mv.el}|${bw}x${bh}`) this.drawModel();
    }
    if (still) {
      this.pickTime();
      if (!this.stillDrawn || !this.stillDrawn.startsWith(`${this.stillKey}|`)) this.drawStill();
    }
    $('#rpPickBar').hidden = !still;
    const snap = $('#exSnap');
    snap.hidden = !(model || still);
    snap.setAttribute('aria-label', model ? 'Save this view as a PNG' : 'Save this frame as a PNG');
    const cap = $('#exShotCap');
    cap.hidden = !((model && !this.mv.turned) || (!model && !still && url && k === 'video'));
    cap.textContent = model ? 'Drag to turn' : 'Poster frame';
    // Paper Pattern → SVG: the layouts, one a page (the pattern as it is
    // first, then the other nets found for the model); tap one to choose it
    const svg = k === 'net' && this.exFmt.net === 'svg' && this.ws.shell.panels.length > 0;
    $('#exSvgView').hidden = !svg;
    if (svg) this.renderSvgGallery(); else $('#sgOutRow').hidden = true;
  }

  // The SVG gallery's layouts: the same list as the round control's layout
  // count in the workspace (ws.netLayouts), in its order and numbering,
  // found once just after the first page is drawn. Pages are drawn as they
  // come into view; tap pages to choose several.
  svgLayouts() {
    const n = this.netCache();
    const key = `${n.key}|${this.ws.comp.artRev || 0}`;
    if (!this.sg || this.sg.key !== key) {
      if (this.sg && this.sg.io) this.sg.io.disconnect();
      this.sg = { key, L: null, pages: [{ k: -1 }], plans: new Map(), info: new Map(), sel: new Set([-1]), more: !n.plan.error, error: n.plan.error || null, out: this.sg ? this.sg.out : 'one' };
    }
    return this.sg;
  }

  // Layout k's plan (k = -1, or the layout the model has: its own).
  svgPlanAt(g, k) {
    const own = this.netCache().plan;
    if (k < 0 || !g.L || k === g.L.cur) return own;
    if (!g.plans.has(k)) {
      let p = null;
      try { p = g.L.at(k); } catch (e) { console.warn('pattern layout', e); }
      g.plans.set(k, p || own);
    }
    return g.plans.get(k);
  }

  // The layouts chosen, in their order: [{ k, no, plan }].
  svgChosen() {
    const g = this.svgLayouts();
    return g.pages.filter((p) => g.sel.has(p.k)).map((p) => ({ k: p.k, no: this.svgNo(g, p.k), plan: this.svgPlanAt(g, p.k) }));
  }

  // A page's number, as the round control counts (null: the layout as it
  // is, when it is not one of the list's).
  svgNo(g, k) { return k >= 0 ? k + 1 : g.L && g.L.cur >= 0 ? g.L.cur + 1 : g.L ? null : 1; }

  renderSvgGallery() {
    const g = this.svgLayouts();
    const row = $('#sgRow');
    if (row.dataset.key !== g.key || row.dataset.n !== String(g.pages.length)) {
      row.dataset.key = g.key;
      row.dataset.n = String(g.pages.length);
      if (g.io) g.io.disconnect();
      row.replaceChildren();
      if (g.error) { const q = document.createElement('p'); q.textContent = g.error; row.appendChild(q); }
      else {
        g.io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) this.svgFill(g, e.target); }, { root: row, rootMargin: '0px 100% 0px 100%' }) : null;
        g.pages.forEach((p, i) => { const b = this.svgPage(g, p.k, i); row.appendChild(b); if (g.io) g.io.observe(b); else this.svgFill(g, b); });
        // (the layout the model has, in view)
        const at = g.pages.findIndex((p) => g.sel.has(p.k));
        requestAnimationFrame(() => { row.scrollLeft = Math.max(0, at) * (row.clientWidth + 10); this.svgDots(); });
      }
    }
    // the list, looked for after this frame, once for each model state
    if (g.more && !g.finding) {
      g.finding = true;
      setTimeout(() => {
        if (this.sg !== g) return;
        let L = null;
        try { L = this.ws.netLayouts(); } catch (e) { console.warn('pattern layouts', e); }
        g.L = L;
        if (L) {
          g.pages = Array.from({ length: L.n }, (_, k) => ({ k }));
          if (L.cur < 0) g.pages.unshift({ k: -1 });
          // (what was chosen stays chosen: the layout as it is is its number)
          if (g.sel.has(-1) && L.cur >= 0) { g.sel.delete(-1); g.sel.add(L.cur); }
        }
        g.more = false;
        g.finding = false;
        if (this.sg === g && !$('#exSvgView').hidden) { this.renderSvgGallery(); this.renderFoot(); this.renderSvgOut(); }
      }, 80);
    }
    for (const b of row.querySelectorAll('.sg-page')) {
      const on = g.sel.has(+b.dataset.k);
      b.setAttribute('aria-checked', String(on));
    }
    this.svgDots();
    this.renderSvgOut();
  }

  // One page: a placeholder with its number until it comes into view.
  svgPage(g, k, i) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sg-page';
    b.dataset.k = String(k);
    b.setAttribute('role', 'checkbox');
    b.tabIndex = i === 0 ? 0 : -1;
    const no = this.svgNo(g, k);
    const asIs = k < 0 || (g.L && k === g.L.cur);
    const n = document.createElement('span');
    n.className = 'sg-n';
    n.textContent = no ? `${no}${g.L ? ` / ${g.L.n}` : ''}${asIs ? ' · as it is' : ''}` : 'As it is';
    const t = document.createElement('span');
    t.className = 'sg-tick';
    t.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-tick"/></svg>';
    const w = document.createElement('span');
    w.className = 'sg-wait';
    w.textContent = 'Drawing…';
    b.append(w, n, t);
    b.setAttribute('aria-label', no ? `Layout ${no}${g.L ? ` of ${g.L.n}` : ''}${asIs ? ', as it is' : ''}` : 'The layout as it is');
    b.addEventListener('click', () => {
      if (this.sg !== g || this.exBusy) return;
      if (g.sel.has(k)) g.sel.delete(k); else g.sel.add(k);
      this.clearExportMsg();
      this.renderSvgGallery();
      this.renderFoot();
    });
    return b;
  }

  // Draw a page's layout, fitted to it, its lines thick enough to see.
  svgFill(g, b) {
    if (b.dataset.drawn || this.sg !== g) return;
    b.dataset.drawn = '1';
    const k = +b.dataset.k;
    let r = null;
    try { r = netSVGDoc(this.svgPlanAt(g, k), { numbers: true, ids: false, tabs: false, legend: false, margin: 2, title: '', art: this.ppArt(), prefix: `sg${k + 1}-` }); } catch (e) { console.warn('pattern layout', e); }
    b.querySelector('.sg-wait')?.remove();
    if (r) {
      // (the page's own styles leave out: they would reach the whole app)
      const holder = document.createElement('span');
      holder.className = 'sg-art';
      holder.innerHTML = r.svg.replace(/<\?xml[^>]*>/, '').replace(/<style>[\s\S]*?<\/style>/, '');
      const el = holder.querySelector('svg');
      if (el) { el.removeAttribute('width'); el.removeAttribute('height'); el.setAttribute('preserveAspectRatio', 'xMidYMid meet'); el.setAttribute('aria-hidden', 'true'); el.setAttribute('focusable', 'false'); }
      b.prepend(holder);
      g.info.set(k, { w: r.patternW, h: r.patternH, pieces: r.pieces });
      const inf = g.info.get(k);
      b.setAttribute('aria-label', `${b.getAttribute('aria-label').split(':')[0]}: ${Math.round(inf.w)} × ${Math.round(inf.h)} mm, ${inf.pieces} piece${inf.pieces === 1 ? '' : 's'}`);
      if (g.sel.has(k)) this.renderFoot();
    } else { const q = document.createElement('span'); q.className = 'sg-wait'; q.textContent = 'This layout could not be drawn.'; b.prepend(q); }
  }

  // The line under the gallery: the page in view, of how many, and how
  // many are chosen; dots for a short list.
  svgDots() {
    const g = this.sg;
    const row = $('#sgRow');
    const n = row.querySelectorAll('.sg-page').length;
    const at = row.clientWidth ? Math.max(0, Math.min(n - 1, Math.round(row.scrollLeft / (row.clientWidth + 10)))) : 0;
    const dots = $('#sgDots');
    dots.hidden = n < 2 || n > 12;
    if (!dots.hidden && dots.childElementCount !== n) dots.replaceChildren(...Array.from({ length: n }, () => document.createElement('span')));
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === at));
    $('#sgPrev').disabled = at <= 0;
    $('#sgNext').disabled = at >= n - 1;
    if (!g) return;
    const page = g.pages[at];
    const sel = g.sel.size;
    const chosen = sel === 0 ? 'none chosen' : `${sel} chosen`;
    let text = '';
    if (g.error) text = '';
    else if (g.more) text = 'Finding the layouts…';
    else if (g.pages.length === 1 && page && page.k <= 0) text = `The only layout found · ${chosen}`;
    else if (page) { const no = this.svgNo(g, page.k); text = `${no ? `Layout ${no} of ${g.L ? g.L.n : 1}` : 'As it is'} · ${chosen}`; }
    $('#sgNo').textContent = text;
    // (the page in view takes the keyboard's focus stop)
    row.querySelectorAll('.sg-page').forEach((b, i) => { b.tabIndex = i === at ? 0 : -1; });
  }

  // Several layouts chosen: one SVG (each a group, in numbered boxes) or a
  // ZIP of one SVG each.
  renderSvgOut() {
    const g = this.sg;
    const show = !!g && this.exKind === 'net' && this.exFmt.net === 'svg' && g.sel.size > 1;
    $('#sgOutRow').hidden = !show;
    if (!show) return;
    for (const b of $$('#sgOut [data-out]')) b.setAttribute('aria-checked', String(b.dataset.out === g.out));
    $('#sgOutDesc').textContent = g.out === 'zip' ? `${g.sel.size} SVG files in a ZIP` : `${g.sel.size} layouts, numbered, in one file`;
  }

  buildSvgGallery() {
    const row = $('#sgRow');
    const go = (d) => { const w = row.clientWidth + 10; row.scrollTo({ left: Math.round(row.scrollLeft / w + d) * w, behavior: 'smooth' }); };
    $('#sgPrev').addEventListener('click', () => go(-1));
    $('#sgNext').addEventListener('click', () => go(1));
    row.addEventListener('scroll', () => this.svgDots(), { passive: true });
    for (const b of $$('#sgOut [data-out]')) b.addEventListener('click', () => {
      if (!this.sg || this.exBusy) return;
      this.sg.out = b.dataset.out;
      this.clearExportMsg();
      this.renderSvgOut();
      this.renderFoot();
    });
    // (a mouse wheel turns one page a turn)
    let last = 0;
    row.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || Math.abs(e.deltaY) < 4) return;
      e.preventDefault();
      const now = performance.now();
      if (now - last < 380) return;
      last = now;
      go(Math.sign(e.deltaY));
    }, { passive: false });
  }

  // The footer: the file it will save, a live detail beside the action, and
  // the action itself (only it is saffron).
  renderFoot() {
    const ws = this.ws;
    const k = this.exKind;
    const base = this.fileBase();
    const n = ws.shell.panels.length;
    const faces = `${n} face${n === 1 ? '' : 's'}`;
    const blocked = this.exBlocked || {};
    let file = '', label = '', detail = '', off = !!blocked[k];
    if (k === 'model') {
      const f = this.exFmt.model;
      file = { usdz: `${base}.usdz`, uv: `${base}_paint-ready.zip`, obj: `${base}.obj`, glb: `${base}.glb` }[f];
      label = { usdz: 'Download USDZ', uv: 'Download OBJ ZIP', obj: 'Download OBJ', glb: 'Download GLB' }[f];
      detail = !n ? 'Nothing on the table yet' : faces;
    } else if (k === 'net') {
      const f = this.exFmt.net;
      file = `${base}.${f}`;
      const g = f === 'svg' ? this.sg : null;
      const many = g ? g.sel.size : 0;
      if (g && many === 1) { const [k] = g.sel; const no = this.svgNo(g, k); if (g.L && no && g.L.n > 1) file = `${base} layout ${no}.svg`; }
      if (g && many > 1) file = g.out === 'zip' ? `${base} ${many} layouts.zip` : `${base} ${many} layouts.svg`;
      if (!n) detail = 'Nothing on the table yet';
      else if (f === 'svg' && g && !many && !g.more) { label = 'Download SVG'; detail = 'Choose a layout: tap it'; off = true; }
      else if (f === 'svg' && many > 1) { label = g.out === 'zip' ? 'Download ZIP' : 'Download SVG'; detail = `${many} layouts · 1:1`; }
      else if (f === 'svg') { label = 'Download SVG'; detail = this.svgSizeText(); }
      else {
        label = 'Download PDF';
        const s = this.pdfSheets();
        detail = s.detail;
        if (s.tooBig || s.error) off = true;
      }
      if (!label) label = f === 'svg' ? 'Download SVG' : 'Download PDF';
    } else {
      const ext = this.tlExt() || 'mp4';
      file = `${base}.${ext}`;
      const made = this.tlMade();
      // (progress shows once, on the bar under the frame being made; the
      // replay's length once, beside its scrubber)
      if (this.tlBusy) { label = 'Creating…'; detail = ''; }
      else if (made && this.rpMixing) { label = `Download ${made.ext.toUpperCase()}`; detail = 'Adding the sound…'; off = true; }
      else if (made) { label = `Download ${made.ext.toUpperCase()}`; detail = this.rpSoundProblem(made) ? 'No sound' : made.sound !== 'silent' ? `With ${this.rpSoundName(made.sound)}` : ''; }
      else { label = 'Create Replay'; detail = this.exVideo && this.exVideo.sec ? `About ${lengthText(this.exVideo.sec)}` : (this.exVideo && this.exVideo.short) || ''; }
    }
    const working = this.exBusy === k || (k === 'video' && !!this.tlBusy);
    $('#exFile').textContent = file;
    $('#exDetail').textContent = detail;
    const go = $('#exGo');
    go.textContent = label;
    go.setAttribute('aria-busy', String(working));
    go.setAttribute('aria-disabled', String(off || working || (!!this.exBusy && !working)));
  }

  // The PDF's sheets at the size chosen, for the footer.
  // (the sheet count shows once, under the sheet: here, the scale)
  pdfSheets() {
    const n = this.netCache();
    if (n.plan.error) return { text: 'Not ready yet', detail: 'Not ready yet', error: true };
    const L = this.netA4(this.pp.edge);
    if (L.tooBig) return { text: `Too large for A4 at ${this.pp.edge} mm`, detail: 'Too large for A4', tooBig: true };
    const k = L.pages.length;
    const sp = L.splits ? ` · ${L.splits} split${L.splits === 1 ? '' : 's'} (S)` : '';
    return { text: `${k} A4 sheet${k === 1 ? '' : 's'}`, detail: `${Math.round(L.scale * 1000) / 10}% of the model${sp}`, pages: k };
  }

  // The SVG's size (the model's own), worked out once for each model state.
  svgSizeText() {
    const n = this.netCache();
    if (n.plan.error) return 'Not ready yet';
    const g = this.svgLayouts();
    const inf = g.sel.size === 1 ? g.info.get([...g.sel][0]) : null;
    if (inf) return `1:1 · ${Math.round(inf.w)} × ${Math.round(inf.h)} mm`;
    if (!this.svgSz || this.svgSz.key !== n.key) {
      let text = 'At true size';
      try {
        const r = netSVGDoc(n.plan, { numbers: true, ids: false, tabs: false, title: '' });
        const mm = (v) => Math.round(v);
        text = `1:1 · ${mm(r.patternW)} × ${mm(r.patternH)} mm`;
      } catch { /* (the size is only a detail) */ }
      this.svgSz = { key: n.key, text };
    }
    return this.svgSz.text;
  }

  // ------------------------------------------------------- paintable OBJ

  // What the UV check found (after a tap on 3D Model with UV chosen), while
  // the model stays the same: what is wrong or worth knowing, Show the faces,
  // and, for an overlapping net only, the cut that parts it.
  renderUVOffer() {
    let o = this.uvOffer;
    if (o && (o.key !== this.netKey() || this.exFmt.model !== (o.fmt || 'uv'))) o = this.uvOffer = null;
    $('#uvIssue').hidden = !o || this.exKind !== 'model';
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

  // 3D Model → paint-ready OBJ: the UV map from the net, checked first; then
  // a .zip folder (OBJ, MTL, the colour texture, white or with the artwork
  // now on the model, a picture of the map and a short how-to).
  async exportPaintable({ split = false, fmt = 'uv' } = {}) {
    if (fmt === 'usdz') return this.exportUSDZ({ split });
    const ws = this.ws;
    const n = this.netCache();
    const { res, mtl } = this.exUV;
    const header = [`Paper Fold Studio ${BUILD.version} (${BUILD.commit})`, ws.solidsText()];
    this.uvOffer = null;
    let r;
    try {
      r = await ws.uvExport({ res, mtl, split, title: ws.projectInfo().name || 'Untitled', header, plan: n.plan });
    } catch (e) {
      this.note(`Not saved: the paint-ready model could not be made (${e && e.message ? e.message : e}).`, true);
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
      this.note('', true, ov ? 'Not saved: the net overlaps itself. Show the faces, or export with the cut.' : 'Not saved: the UV map has a problem.');
      return;
    }
    const st = r.stats;
    const size = st.sizeMM.toArray().map((x) => x.toFixed(1)).join(' × ');
    const isl = L.islands.length;
    const tr = r.texRes || res;
    const tex = r.painted ? `the ${tr} × ${tr} colour texture with the artwork on ${r.painted.faces} face${r.painted.faces === 1 ? '' : 's'}` : `a white ${tr} × ${tr} texture`;
    const files = r.kind === 'zip'
      ? `a .zip folder with ${r.fileName.replace(/_paint-ready\.zip$/, '')}.obj, its .mtl, ${tex} and a picture of the map. Unzip it in Files, then drag the folder into Procreate's Gallery`
      : 'the OBJ alone (no material or texture)';
    const info = ws.projectInfo();
    const keep = r.map.saved ? ` Its UV map is kept with the saved project “${info.name}”, for Apply Artwork.`
      : ` Save the project (Project menu → Save) to keep its UV map for Apply Artwork.`;
    const lost = r.painted && r.painted.missing.length ? ` ${r.painted.missing.length === 1 ? 'One painting' : `${r.painted.missing.length} paintings`} brought back earlier ${r.painted.missing.length === 1 ? 'is' : 'are'} not in this browser any more and could not be included.` : '';
    const notes = L.problems.filter((x) => !x.block);
    this.lastModel = {
      kind: 'uv', ok: true, name: r.fileName, res, texRes: tr, mtl, split, islands: isl, scale: L.scale, triangles: st.triangles, faces: st.faces,
      vertices: st.vertices, texcoords: st.texcoords, sizeMM: st.sizeMM.toArray(), bytes: r.blob.size, map: r.map.id, mapSaved: r.map.saved, reused: r.reused, painted: r.painted, obj: r.obj, mtlText: r.mtl,
      notes: notes.map((x) => ({ kind: x.kind, panels: (x.panels || []).map((p) => p.no) })),
    };
    const short = `Saved ${r.fileName}. Unzip it, then drag the folder into Procreate.`;
    const done = `Paint-ready model saved: ${r.fileName}, ${files}. ${st.faces} faces as ${st.triangles} triangles, ${size} mm; UV map from the net: ${isl} island${isl === 1 ? '' : 's'} at one scale, ${(L.scale * tr).toFixed(2)} texels per mm${L.cuts ? `, ${L.cuts} cut${L.cuts === 1 ? '' : 's'} added` : ''}.${keep}${lost}`;
    if (notes.length) this.uvOffer = { key: n.key, saved: true, text: `Saved, with a note: ${lines(notes)}`, panels: ids(notes), cuts: 0 };
    const ext = r.kind;
    if (await this.download(r.blob, r.fileName, { quiet: ['rejected_extension', 'extension_not_enabled'] })) { this.note(short, false, done); this.renderUVOffer(); return; }
    this.uvOffer = null;
    const err = this.lastDownload && this.lastDownload.error;
    if (err === 'rejected_extension' || err === 'extension_not_enabled') {
      this.note(`Not saved: this view cannot save .${ext} files.`, true);
      $('#exWebExt').textContent = `.${ext}`;
      $('#exWeb').hidden = false;
    }
  }

  // ------------------------------------------------------- flat net

  // ------------------------------------------------------- paper pattern

  // The net worked out from the model as it is now (on a copy: the model
  // is never changed), kept while the model stays the same.
  netKey() {
    const ws = this.ws, sh = ws.shell;
    const r = (x) => Math.round(x * 1e5);
    return `${ws.anim ? 'a' : ''}${(ws.comp && ws.comp.seams ? [...ws.comp.seams] : []).map((x) => x.join('=')).join(',')}|${sh.panels.map((p) => `${p.id}:${p.M.elements.map(r).join(',')}:${p.verts.map((v) => `${r(v.x)},${r(v.y)},${r(v.z)}`).join(';')}:${p.edges.map((e) => `${e.type === 'hinge' ? 'h' : 'c'}${e.locked ? 'l' : ''}${e.shared ? e.uses.length : 0}`).join('')}`).join('|')}`;
  }

  netCache() {
    const key = this.netKey();
    const panels = this.ws.shell.panels;
    // (the same model opened again has new panels with the same ids: the plan
    // is made again for them, though the size chosen stays)
    const same = this.net && this.net.key === key;
    if (!same || this.net.panels.length !== panels.length || this.net.panels.some((p, i) => p !== panels[i])) {
      let plan;
      try { plan = this.ws.netPlan(); } catch (e) { plan = { error: `The net could not be worked out (${e && e.message ? e.message : e}).` }; }
      this.net = { key, panels: panels.slice(), plan, a4: new Map(), maxEdge: null, fits: new Map() };
      if (!same) {
        // (another model: the pattern starts again at 30 mm; the page budget stays)
        this.pp.edge = DEFAULT_SHORTEST;
        this.pp.page = 0;
        this.pp.keep = null;
      }
    }
    return this.net;
  }

  netA4(shortest) {
    const n = this.netCache();
    if (!n.a4.has(shortest)) {
      n.a4.set(shortest, netLayoutA4(n.plan, shortest));
      if (n.a4.size > 80) n.a4.delete(n.a4.keys().next().value);
    }
    return n.a4.get(shortest);
  }

  // The largest shortest edge (mm) at which every face fits an A4 sheet.
  netMaxEdge() {
    const n = this.netCache();
    // (every face fits a sheet up to maxScale; with its glue tabs and
    // neighbours it may need a little less: the largest whole mm that lays out)
    if (n.maxEdge == null) n.maxEdge = n.plan.error ? 0 : (fitBudget((s) => this.netA4(s), Infinity, Math.floor(maxScale(n.plan) * n.plan.shortest), 5) || 0);
    return n.maxEdge;
  }

  // The largest whole millimetre, at most `from`, that fits `budget` sheets.
  netFit(budget, from) {
    const n = this.netCache();
    const k = `${budget}|${from}`;
    if (!n.fits.has(k)) n.fits.set(k, fitBudget((s) => this.netA4(s), budget, Math.min(from, Math.floor(this.netMaxEdge())), 5));
    return n.fits.get(k);
  }

  // The Paper Pattern card's line (PDF): pages at the size chosen.
  renderNet() {
    const n = this.netCache();
    if (n.plan.error) return 'Not ready: tap to see why';
    const e = this.pp.edge;
    const L = this.netA4(e);
    if (L.tooBig) return `Too large for A4 at ${e} mm: tap to choose a size`;
    const pages = L.pages.length;
    const pg = `${pages} page${pages === 1 ? '' : 's'}`;
    return this.pp.open ? `Tap to save: A4, ${pg}, ${e} mm` : `A4 PDF, ${pg} at ${e} mm: tap to preview`;
  }

  // The SVG line: the net at the model's own size.
  renderSVGLine() {
    const plan = this.netCache().plan;
    if (plan.error) return 'Not ready: tap to see why';
    return "SVG to edit, at the model's own size";
  }

  // What blocks the SVG (after a tap on Paper Pattern, while the model stays
  // the same), with Show the face.
  renderNetOffer() {
    let o = this.netOffer;
    if (o && o.key !== this.netKey()) o = this.netOffer = null;
    $('#netIssue').hidden = !o || this.exKind !== 'net';
    this.netIssue = o && o.panels && o.panels.length ? o.panels : null;
    if (!o) return;
    $('#netCheck').textContent = o.text;
    $('#netShowRow').hidden = !this.netIssue;
  }

  // Close Export and show the face that blocks the net.
  showNetIssue(panels = this.netIssue) {
    $('#exportDialog').hidden = true;
    this.rpPause();
    if (panels && panels.length) this.ws.focusIds(panels.map((p) => p.id));
  }

  // ------------------------------------------------- the A4 preview

  buildPlanner() {
    const sc = $('#ppScale');
    sc.addEventListener('input', () => { this.pp.edge = Number(sc.value); this.pp.keep = null; this.ppSoon(); });
    sc.addEventListener('change', () => { this.pp.edge = Number(sc.value); clearTimeout(this.ppIdle); this.renderExport(); });
    $('#ppPrev').addEventListener('click', () => this.ppGo(this.pp.page - 1));
    $('#ppNext').addEventListener('click', () => this.ppGo(this.pp.page + 1));
    $('#ppThumbs').addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) this.ppGo(Number(b.dataset.page)); });
    $('#ppPanel').addEventListener('keydown', (e) => {
      if (e.target.closest('input, select')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); this.ppGo(this.pp.page - 1); }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); this.ppGo(this.pp.page + 1); }
    });
    $('#ppUseFit').addEventListener('click', () => {
      const v = Number($('#ppUseFit').dataset.edge);
      if (!v) return;
      this.pp.edge = v; this.pp.page = 0; this.pp.keep = null;
      this.clearExportMsg();
      this.renderExport();
    });
    $('#ppShowFace').addEventListener('click', () => this.showNetIssue(this.ppFace));
  }

  openPlanner() {
    this.pp.open = true;
    this.renderExport();
    requestAnimationFrame(() => {
      $('#ppPanel').scrollIntoView?.({ block: 'nearest' });
      $('#exGo').focus({ preventScroll: true });
    });
  }

  // While the slider moves: the page and its numbers at once, the rest once it rests.
  ppSoon() {
    if (!this.ppRaf) this.ppRaf = requestAnimationFrame(() => { this.ppRaf = 0; this.renderPlanner(false); });
    clearTimeout(this.ppIdle);
    this.ppIdle = setTimeout(() => this.renderExport(), 260);
  }

  ppGo(k) {
    const L = this.netA4(this.pp.edge);
    if (!L || L.tooBig || !L.pages.length) return;
    this.pp.page = Math.max(0, Math.min(L.pages.length - 1, k));
    this.renderPlanner(false);
    $(`#ppThumbs button[data-page="${this.pp.page}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  // Each face's artwork for the preview and the PDF (the same, made once).
  ppArt() {
    const ws = this.ws;
    if (!ws.artForExport) return null;
    const k = `${this.netKey()}|${ws.comp.artRev || 0}`;
    if (!this.ppArtC || this.ppArtC.k !== k) this.ppArtC = { k, m: new Map() };
    const m = this.ppArtC.m;
    return (p) => { if (!m.has(p)) m.set(p, ws.artForExport(p)); return m.get(p); };
  }

  ppFills() {
    const art = this.ppArt();
    return art ? (p) => { const a = art(p); return a && a.fill ? { fill: a.fill, fillO: a.fillO } : null; } : null;
  }

  // The A4 preview: the page, its thumbnails, the page and the size, the
  // slider and the page budget, and the choice when the two cannot both be
  // met. `full` false: only what changes while the slider moves.
  renderPlanner(full = true) {
    const ws = this.ws;
    const show = this.exKind === 'net' && this.exFmt.net === 'pdf' && ws.shell.panels.length > 0;
    $('#ppPanel').hidden = !show;
    // (the size slider and the A4 choices are the PDF's: the SVG is 1:1)
    $('#ppCtl').hidden = !show;
    if (!show) { $('#ppChoice').hidden = true; return; }
    const n = this.netCache();
    const pp = this.pp;
    const busy = !!this.exBusy || !!this.tlBusy;
    const choice = $('#ppChoice'), bFit = $('#ppUseFit'), bFace = $('#ppShowFace');
    const pl = (k) => `${k} page${k === 1 ? '' : 's'}`;
    const mm = (v) => (Math.round(v * 10) / 10).toString();
    if (n.plan.error) {
      const box = $('#ppPage');
      box.replaceChildren();
      const p = document.createElement('p'); p.textContent = 'No pattern yet.'; box.appendChild(p);
      this.ppSig = null; this.ppTSig = null;
      $('#ppThumbs').replaceChildren();
      $('#ppPageNo').textContent = 'No pages';
      choice.hidden = false;
      $('#ppChoiceText').textContent = n.plan.error;
      bFit.hidden = true;
      this.ppFace = n.plan.panels || null;
      bFace.hidden = !(this.ppFace && this.ppFace.length);
      return;
    }
    const maxE = this.netMaxEdge();
    const sc = $('#ppScale');
    const hi = Math.max(6, Math.min(120, Math.floor(maxE)));
    sc.max = String(hi);
    // (a size larger than the largest that fits A4 comes down to it)
    if (pp.edge > hi) pp.edge = hi;
    if (document.activeElement !== sc || full) sc.value = String(Math.min(pp.edge, hi));
    $('#ppScaleOut').textContent = `${pp.edge} mm`;
    const L = this.netA4(pp.edge);
    const pages = L.tooBig ? 0 : L.pages.length;
    if (pp.page >= pages) pp.page = Math.max(0, pages - 1);
    const name = ws.projectInfo().name;
    const rev = ws.comp.artRev || 0;
    const sig = `${n.key}|${pp.edge}|${pp.page}|${rev}|${name}`;
    if (this.ppSig !== sig) {
      this.ppSig = sig;
      const box = $('#ppPage');
      if (L.tooBig) {
        box.classList.remove('land');
        box.replaceChildren();
        const p = document.createElement('p');
        p.textContent = `No pages at ${pp.edge} mm: ${L.tooBig.panel ? `face P${L.tooBig.panel.no}` : L.tooBig.merged ? `the merged piece (${L.tooBig.merged.map((n) => `P${n}`).join(', ')}), which is never split,` : 'a piece'} does not fit an A4 page.`;
        box.appendChild(p);
        box.setAttribute('aria-label', p.textContent);
      } else {
        const land = L.orient[pp.page] === 'l';
        box.classList.toggle('land', land);
        box.innerHTML = sheetSVG(L, pp.page, { name, art: this.ppArt(), idp: 'ppv' });
        box.setAttribute('aria-label', `A4 page ${pp.page + 1} of ${pages}${land ? ', landscape' : ''}, shortest edge ${pp.edge} mm`);
      }
    }
    const tsig = `${n.key}|${pp.edge}|${rev}|${name}`;
    if (this.ppTSig !== tsig) {
      this.ppTSig = tsig;
      const t = $('#ppThumbs');
      t.replaceChildren();
      if (!L.tooBig && L.pages.length > 1) L.pages.forEach((_, k) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.page = String(k);
        if (L.orient[k] === 'l') b.className = 'land';
        b.setAttribute('aria-label', `Page ${k + 1}${L.orient[k] === 'l' ? ', landscape' : ''}`);
        b.innerHTML = `${sheetSVG(L, k, { name, art: this.ppFills(), idp: `ppt${k}_` })}<i aria-hidden="true">${k + 1}</i>`;
        t.appendChild(b);
      });
    }
    for (const b of $$('#ppThumbs button')) b.setAttribute('aria-current', String(Number(b.dataset.page) === pp.page));
    const land = L.tooBig ? 0 : L.orient.filter((o) => o === 'l').length;
    $('#ppPageNo').textContent = L.tooBig ? 'No pages' : `Page ${pp.page + 1} of ${pages}${land ? ` (${land === pages ? 'landscape' : `${land} landscape`})` : ''}`;
    $('#ppPrev').disabled = !!L.tooBig || pp.page <= 0;
    $('#ppNext').disabled = !!L.tooBig || pp.page >= pages - 1;
    // (the footer's sheets follow the slider)
    if (!full) { this.renderFoot(); return; }
    // A face too large for A4 at the size chosen: the largest that fits
    let text = '', fit = null, face = null;
    if (L.tooBig) {
      const t = L.tooBig;
      const what = t.panel ? `face P${t.panel.no}` : 'one piece with its glue tabs';
      text = `At ${pp.edge} mm ${what} is ${mm(t.w)} × ${mm(t.h)} mm, too large for an A4 page, and faces are never cut.`;
      const top = Math.floor(maxE);
      if (top >= 5 && top < pp.edge && !this.netA4(top).tooBig) { fit = { edge: top, pages: this.netA4(top).pages.length }; text += ` It fits at ${top} mm and smaller.`; }
      face = t.panel ? [t.panel] : null;
    }
    choice.hidden = !text;
    $('#ppChoiceText').textContent = text;
    bFit.hidden = !fit;
    if (fit) { bFit.dataset.edge = String(fit.edge); bFit.textContent = `Use ${fit.edge} mm · ${pl(fit.pages)}`; }
    this.ppFace = face;
    bFace.hidden = !(face && face.length);
    this.ppChoice = text ? { text, fit } : null;
  }

  // ------------------------------------------------------- making replay

  // What has been recorded so far (a video made from it stays valid for
  // a second tap on its row until something more is recorded).
  tlKeyNow() {
    const tl = this.ws.tl;
    return tl ? `${tl.started}|${tl.samples.length}|${tl.events.length}|${this.tlPace}` : '';
  }

  // The file the browser can make: MP4, else WebM.
  tlExt() {
    if (typeof VideoEncoder !== 'undefined') return 'mp4';
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) return MediaRecorder.isTypeSupported('video/mp4') ? 'mp4' : MediaRecorder.isTypeSupported('video/webm') ? 'webm' : '';
    return '';
  }

  // Making Replay: how long the replay will run, or why there is none.
  // Returns { blocked, why, short, sec }.
  renderVideo() {
    const ws = this.ws;
    const busy = !!this.tlBusy;
    $('#tlProgress').hidden = !busy || this.exKind !== 'video';
    if (busy) return { blocked: false, short: 'Creating…' };
    const ext = this.tlExt();
    if (!ws.tlExport || !ext) {
      const why = 'This browser cannot make videos. Try Chrome, Edge, Safari 16.4 or later, or Firefox 130 or later.';
      return { blocked: true, why, short: 'This browser cannot make videos' };
    }
    const name = ws.projectInfo().name;
    const lens = ws.tlLengths();
    if (!lens) return { blocked: true, short: 'Nothing to replay yet', why: `Nothing to replay yet: add, move or fold something first. Making Replay shows how you make “${name}” from the moment the project was started or opened.` };
    const L = lens.find((x) => x.f === this.tlPace) || lens[0];
    return { blocked: false, sec: Math.max(1, Math.round(L.sec)), lens };
  }

  // The replay's action: Create Replay, or Download once it is made (it
  // plays here first, to watch before it is saved).
  async replayTap() {
    const t = this.tlMade();
    if (t && this.rpMixing) return;
    if (t) {
      const why = this.rpSoundProblem(t);
      if (why) {
        this.renderRpIssue();
        // (the reason is in the card above: the line only says what to do)
        this.note('Choose Retry or Download Silent.', true, `Not saved: no sound in this replay (${why}).`);
        $('#rpRetry').focus({ preventScroll: true });
        return;
      }
      if (await this.download(t.blob, t.name)) this.note(`Saved ${t.name}.`, false, `Video saved: ${t.name}, ${t.width} × ${t.height}, ${lengthText(t.seconds)}${t.sound !== 'silent' ? `, with ${this.rpSoundName(t.sound)}` : ''}.`);
      return;
    }
    return this.exportVideo();
  }

  // Why the replay made would be saved without the sound chosen (a short
  // reason), or null: the sound could not be encoded or added, or the file's
  // sound track does not play where it was checked.
  rpSoundProblem(t = this.tlMade()) {
    if (!t || this.rpSound === 'silent' || this.rpMixing) return null;
    const key = this.rpSoundKey();
    if ((t.want || t.sound) !== key) return t.mixFail && t.mixFail.key === key ? t.mixFail.why : null;
    return t.soundFail || (t.sound === 'silent' ? 'the sound could not be added' : null);
  }

  // The reason, with Retry and Download Silent, under the choices.
  renderRpIssue() {
    const why = this.exKind === 'video' && !this.tlBusy ? this.rpSoundProblem() : null;
    $('#rpIssue').hidden = !why;
    if (!why) return;
    $('#rpCheck').textContent = `No sound in this replay: ${why}.`;
    for (const b of [$('#rpRetry'), $('#rpSilent')]) b.setAttribute('aria-disabled', String(!!this.rpMixing));
  }

  // Retry: the sound is made again (a replay recorded live is made again).
  async rpRetry() {
    if (this.tlBusy || this.rpMixing) return;
    const t = this.tlMade();
    if (!t) return;
    this.clearExportMsg();
    if (this.rpSound !== 'silent') this.app.sound?.wake?.();
    if (t.video && this.ws.tlRemux) { await this.rpResound(true); if (!this.rpSoundProblem()) this.note(`Sound added: ${this.rpSoundName()}.`); return; }
    return this.exportVideo();
  }

  // Download Silent: the same replay, with no sound track.
  async rpDownloadSilent() {
    const t = this.tlMade();
    if (!t || this.tlBusy || this.rpMixing) return;
    let blob = t.blob;
    if (t.video && this.ws.tlRemux) { try { blob = (await this.ws.tlRemux(t.video, 'silent')).blob; } catch (e) { console.warn('replay sound', e); } }
    if (await this.download(blob, t.name)) this.note(`Saved ${t.name}, without sound.`, false, `Video saved without sound: ${t.name}, ${t.width} × ${t.height}, ${lengthText(t.seconds)}.`);
  }

  buildReplay() {
    const v = $('#rpVideo');
    $('#rpPlay').addEventListener('click', () => {
      if (!v.currentSrc && !v.src) return;
      if (v.paused || v.ended) { if (v.ended) v.currentTime = 0; const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
    });
    const sc = $('#rpScrub');
    sc.addEventListener('input', () => {
      const d = this.rpDur();
      if (!d) return;
      this.rpScrubbing = true;
      v.currentTime = (Number(sc.value) / 1000) * d;
      this.rpTime();
    });
    sc.addEventListener('change', () => { this.rpScrubbing = false; this.rpTime(); });
    for (const ev of ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'seeked']) v.addEventListener(ev, () => this.rpTime());
    // (the replay's own sound plays alone: the workspace's is held down meanwhile)
    v.addEventListener('play', () => { this.app.sound?.stopAudition?.(); if (!v.muted) this.app.sound?.duck?.('replay', true); });
    for (const ev of ['pause', 'ended', 'emptied']) v.addEventListener(ev, () => this.app.sound?.duck?.('replay', false));
  }

  rpDur() {
    const v = $('#rpVideo');
    return Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (this.tlLast ? this.tlLast.seconds : 0);
  }

  rpTime() {
    const v = $('#rpVideo');
    const d = this.rpDur();
    const t = Math.min(d, v.currentTime || 0);
    const f = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
    $('#rpTime').textContent = `${f(t)} / ${clockText(d)}`;
    if (!this.rpScrubbing && d) $('#rpScrub').value = String(Math.round((t / d) * 1000));
    const playing = !v.paused && !v.ended;
    $('#rpPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('#rpPlay use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  }

  rpPause() { const v = $('#rpVideo'); if (v && !v.paused) v.pause(); this.app.sound?.stopAudition?.(); }

  // The sound as the replay takes it: the mode, and for a file which file
  // and whether it repeats (a replay made with one is kept for that one).
  rpSoundKey() {
    const f = this.app.sound && this.app.sound.file;
    return this.rpSound === 'file' ? `file:${f ? f.id : 0}:${this.rpRepeat ? 1 : 0}` : this.rpSound;
  }

  rpSoundName(k = this.rpSound) {
    if (k === 'file' || String(k).startsWith('file')) return (this.app.sound && this.app.sound.file && this.app.sound.file.name) || 'your sound file';
    return SOUND_NAMES[k] || 'sound';
  }

  rpChooseSound(m) {
    if (this.tlBusy) return;
    if (m === 'file' && !(this.app.sound && this.app.sound.file)) return;
    // (the audio device wakes inside the tap, as phones require)
    if (m !== 'silent') this.app.sound?.wake?.();
    const k0 = this.rpSoundKey();
    this.rpSound = m;
    if (this.rpSoundKey() !== k0) {
      this.rpPause();
      this.clearExportMsg();
      this.renderExport();
      this.rpResound();
    } else this.renderSound();
    this.rpHear();
  }

  // A sound file chosen on the device: read here, then it is the sound.
  async rpLoadFile(f) {
    const snd = this.app.sound;
    if (!snd || !snd.loadFile) return;
    const n = (this.rpFileN = (this.rpFileN || 0) + 1);
    this.rpReading = true;
    this.renderSound();
    let r = null, err = null;
    try { r = await snd.loadFile(f); } catch (e) { err = e; }
    if (n !== this.rpFileN) return;
    this.rpReading = false;
    if (!r) { this.renderSound(); this.note(`That file could not be used: ${(err && err.message) || 'it could not be read'}. Choose another (MP3, M4A, WAV or AAC), or one of the sounds.`, true); return; }
    snd.fileRepeat = !!this.rpRepeat;
    // (a new file is a new sound, even with the file already chosen)
    this.rpSound = 'file';
    this.rpPause();
    this.clearExportMsg();
    this.renderExport();
    this.rpResound();
    this.rpHear();
    const sec = this.tlMade()?.seconds || this.rpSecondsFor(this.tlPace);
    const short = sec && r.seconds < sec - 0.05;
    this.note(`Sound: ${r.name} (${clockText(r.seconds)}).${short ? ` It is shorter than the replay (${clockText(sec)}): Repeat plays it again to the end.` : ''} It fades out as the replay ends.`);
  }

  // The dropdown as the sound is: its name and icon, the list's choices,
  // and Repeat for a file shorter than the replay.
  renderSound(busy = !!this.tlBusy) {
    const snd = this.app.sound, f = snd && snd.file;
    if (this.rpSound === 'file' && !f) this.rpSound = 'silent';
    const name = this.rpReading ? 'Reading the file…' : this.rpSound === 'file' ? f.name : SOUND_NAMES[this.rpSound];
    const icon = { silent: '#i-mute', nature: '#i-leaf2', dance: '#i-note', file: '#i-note' }[this.rpSound] || '#i-note';
    $('#rpSndName').textContent = name;
    $('#rpSndIcon').setAttribute('href', icon);
    const btn = $('#rpSndBtn');
    btn.setAttribute('aria-label', `Replay sound: ${name}`);
    btn.setAttribute('aria-disabled', String(busy));
    if (busy && this.rpSndOpen && !$('#rpSndList').hidden) this.rpSndOpen(false, false);
    $('#rpSndFileOpt').hidden = !f;
    if (f) $('#rpSndFileName').textContent = f.name;
    for (const b of $$('#rpSndList [data-snd]')) b.setAttribute('aria-selected', String(b.dataset.snd === this.rpSound));
    const sec = this.tlMade()?.seconds || this.rpSecondsFor(this.tlPace);
    const rep = $('#rpRepeat');
    const offer = this.rpSound === 'file' && !!f && !!sec && f.seconds < sec - 0.05;
    rep.hidden = !offer;
    rep.setAttribute('aria-pressed', String(!!this.rpRepeat));
    rep.setAttribute('aria-label', offer ? `Repeat ${f.name} (${clockText(f.seconds)}) to the end of the replay (${clockText(sec)})` : 'Repeat');
    rep.setAttribute('aria-disabled', String(busy));
  }

  // The replay made for the record as it is now, with the sound chosen (or
  // one that can take it without being made again), or null.
  tlMade() {
    const t = this.tlLast;
    if (!t || this.tlBusy || t.key !== this.tlKeyNow()) return null;
    return (t.want || t.sound) === this.rpSoundKey() || t.video ? t : null;
  }

  // The replay's length at a pace, to the frame, as Create Replay makes it.
  rpSecondsFor(f) {
    const lens = this.ws.tlLengths ? this.ws.tlLengths() : null;
    const L = lens && lens.find((x) => x.f === f);
    return L ? Math.max(1, Math.round(L.sec * TL_FPS)) / TL_FPS : 0;
  }

  // The sound chosen, heard for a few seconds from the playhead (the frame
  // picked, or the video's own time once it is made): the same sound, from
  // the same point, as the video will have.
  async rpHear() {
    const snd = this.app.sound;
    if (!snd || !snd.track) return;
    snd.stopAudition();
    if (this.rpSound === 'silent') return;
    const t = this.tlMade();
    const sec = t ? t.seconds : this.rpSecondsFor(this.tlPace);
    if (!sec) return;
    let from = t ? ($('#rpVideo').currentTime || 0) : (this.stillU || 0);
    // (from the start where little is left to hear: near the end, or past
    // the end of a sound file that does not repeat)
    const f = snd.file;
    if (from > sec - 4 || (this.rpSound === 'file' && f && !(this.rpRepeat && f.seconds < sec) && from > f.seconds - 2)) from = 0;
    const n = (this.rpHearN = (this.rpHearN || 0) + 1);
    const want = this.rpSound, wantKey = this.rpSoundKey();
    const buf = await snd.track(want, sec).catch((e) => { console.warn('replay sound', e); return null; });
    if (n !== this.rpHearN || wantKey !== this.rpSoundKey() || !buf || $('#exportDialog').hidden || this.exKind !== 'video' || this.tlBusy) return;
    if (t && !$('#rpVideo').paused) return;
    snd.audition(buf, from, 6);
  }

  // A replay already made takes the new sound: the video is kept and only
  // its sound is made again (where the browser's recorder made it, Create
  // Replay makes it again).
  async rpResound(force = false) {
    const t = this.tlLast;
    if (!t || t.key !== this.tlKeyNow() || (!force && (t.want || t.sound) === this.rpSoundKey()) || !t.video || !this.ws.tlRemux) return;
    const want = this.rpSound, wantKey = this.rpSoundKey();
    const n = (this.rpMixN = (this.rpMixN || 0) + 1);
    this.rpMixing = true;
    this.renderExport();
    let r = null, err = null;
    try { r = await this.ws.tlRemux(t.video, want); } catch (e) { err = e; console.warn('replay sound', e); }
    if (n !== this.rpMixN) return;
    this.rpMixing = false;
    // (the file Download saves is always the one made for the sound chosen;
    // where that failed, Download says why instead of saving the earlier one)
    if (r && this.tlLast === t) Object.assign(t, { blob: r.blob, bytes: r.blob.size, sound: r.sound, want: wantKey, soundNote: r.soundNote, soundFail: r.soundFail || '', check: r.check || null, audio: r.audio, mixFail: null });
    else if (this.tlLast === t) t.mixFail = { key: wantKey, why: `the sound could not be added (${(err && err.message) || 'no reason given'})` };
    this.renderExport();
    const why = this.rpSoundProblem();
    if (why) this.note('', true, `No sound in this replay: ${why}.`);
    else if (r && r.soundNote) this.note(r.soundNote, true);
  }

  rpReveal() {
    requestAnimationFrame(() => { $('#rpPanel').scrollIntoView?.({ block: 'nearest' }); $('#rpPlay').focus({ preventScroll: true }); });
  }

  // The replay player: the video made, to play, pause and scrub, then save.
  renderReplay() {
    const t = this.tlMade();
    // (a replay made before the latest changes is made again with Create Replay)
    const show = this.exKind === 'video' && !!t;
    $('#rpPanel').hidden = !show;
    if (!show) { this.rpPause(); return; }
    const v = $('#rpVideo');
    if (this.rpBlob !== t.blob) {
      // (the same replay with another sound keeps its playhead)
      const at = this.rpBlob && this.rpKey === t.key ? v.currentTime || 0 : 0;
      if (this.rpUrl) URL.revokeObjectURL(this.rpUrl);
      this.rpBlob = t.blob;
      this.rpKey = t.key;
      this.rpUrl = URL.createObjectURL(t.blob);
      v.muted = !t.audio;
      v.poster = this.exShotUrl() || '';
      v.src = this.rpUrl;
      v.load();
      if (at > 0) v.addEventListener('loadedmetadata', () => { try { v.currentTime = Math.min(at, v.duration || at); } catch { /* not yet */ } }, { once: true });
    }
    this.rpTime();
  }

  // Make the replay video (the model is replayed off screen, frame by
  // frame); it then plays here, to watch, pause and scrub, before Save video.
  async exportVideo() {
    const ws = this.ws;
    if (this.tlBusy || !ws.tlExport) return;
    this.rpPause();
    this.rpOpen = false;
    this.freeStill();
    // (from the tap: the audio device wakes for a recorder that takes the sound live)
    if (this.rpSound !== 'silent') this.app.sound?.wake?.();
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
    this.tlPct = 0;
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
        pace: this.tlPace,
        sound: this.rpSound,
        signal: ac.signal,
        profile: {},
        onProgress: (f, n, cv) => {
          const pct = Math.min(100, Math.round((f / n) * 100));
          $('#tlBar').style.width = `${pct}%`;
          $('#tlPct').textContent = `${pct}%`;
          if (pct !== this.tlPct) this.tlPct = pct;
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
      if (e && e.code === 'aborted') { if (!$('#exportDialog').hidden) this.note('Stopped: no replay was made. The model is as it was.'); return; }
      this.note(e && e.message ? e.message : `The video could not be made (${e}).`, true);
      return;
    } finally {
      if (this.tlBusy === ac) { this.tlBusy = null; c3.style.visibility = vis0; }
    }
    const name = `${base}.${r.ext}`;
    this.tlLast = { sound: r.sound || 'silent', want: this.rpSoundKey(), soundNote: r.soundNote || '', soundFail: r.soundFail || '', check: r.check || null, audio: r.audio || null, video: r.video || null, blob: r.blob, name, key: this.tlKeyNow(), seconds: r.seconds, frames: r.frames, width: r.width, height: r.height, codec: r.codec, bytes: r.blob.size, ext: r.ext, bitrate: r.bitrate, profile: r.profile, ms: Math.round(performance.now() - t0), pace: r.pace, taps: r.plan.taps.map((t) => ({ v: t.v, key: t.key, label: t.label })), caps: r.plan.caps.map((c) => ({ v: c.v, v1: c.v1, text: c.text, attention: !!c.attention })), duration: r.plan.duration };
    this.rpOpen = true;
    this.renderExport();
    this.rpReveal();
    const withSnd = r.sound && r.sound !== 'silent' ? `, with ${this.rpSoundName(r.sound)}` : '';
    const why = this.rpSoundProblem();
    if (why) { this.note('', true, `Replay made: ${r.width} × ${r.height}, ${lengthText(r.seconds)}, without its sound: ${why}.`); return; }
    this.note(r.soundNote || '', !!r.soundNote, `Replay made: ${r.width} × ${r.height}, ${lengthText(r.seconds)}${withSnd}${r.ext === 'webm' ? ' (WebM: this browser cannot write MP4)' : ''}. Play, pause or scrub it in Export, then Download ${r.ext.toUpperCase()}.`);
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

  // A line under the choices; Info keeps the whole account (`detail`).
  note(msg, bad = false, detail = null) {
    const m = $('#exportMsg');
    m.textContent = msg;
    m.classList.toggle('bad', !!bad);
    this.app.toast(detail || msg, 5000);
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

  // Paper Pattern → A4 PDF, as the preview shows it: the shortest face edge
  // at the size chosen (30 mm unless changed), one scale on every page.
  async exportNet(shortest = this.pp.edge) {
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
      if (!this.pp.open) this.openPlanner();
      this.note(`Not saved: at ${shortest} mm ${L.tooBig.panel ? `face P${L.tooBig.panel.no}` : 'a piece'} is too large for an A4 page. Choose a size in the preview.`, true);
      return;
    }
    const art = this.ppArt();
    const name0 = ws.projectInfo().name;
    const base = this.fileBase();
    const folded = plan.sources.includes('folded') ? ' It was opened out on a copy: the model stays as it is on the table.' : '';
    const bytes = netPDF(L, { numbers: true, ids: false, name: name0, art, producer: `Paper Fold Studio ${BUILD.version}` });
    const name = `${base}.pdf`;
    const land = L.orient.filter((o) => o === 'l').length;
    this.lastNet = { fmt: 'pdf', name, pages: L.pages.length, orient: L.orient.slice(), shortest: L.shortest, scale: L.scale, budget: this.pp.budget, pieces: L.plan.pieces.length, splits: L.splits || 0, joins: L.plan.joins.length, tabs: L.tabs.size - L.clashes, clashes: L.clashes, bytes: bytes.length, sources: plan.sources };
    if (!(await this.download(new Blob([bytes], { type: 'application/pdf' }), name))) return;
    const pl = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
    const splits = L.splits ? ` ${pl(L.splits, 'split')} to fit the pages, marked S1${L.splits > 1 ? `–S${L.splits}` : ''} on both sides with the page of the other side.` : '';
    const tape = L.clashes ? ` ${pl(L.clashes, 'join has', 'joins have')} no room for a glue tab: tape ${L.clashes === 1 ? 'it' : 'them'}.` : '';
    this.note(`Saved ${name}: ${pl(L.pages.length, 'A4 sheet')}. Print at 100% and check the 50 mm line.`, false, `Pattern saved: ${name}, ${pl(L.pages.length, 'A4 page')}${land ? ` (${land === L.pages.length ? 'landscape' : `${land} landscape`})` : ''}, shortest edge ${Math.round(L.shortest * 10) / 10} mm on every page.${splits}${tape} Print at Actual size / 100% and check that the line on each page measures 50 mm.${folded}`);
  }

  // Paper Pattern → one SVG at the model's own size (1 unit = 1 mm, the size
  // Preview shows the net at), for editing: each panel, fold and cut its own
  // path, in layers; a folded object is opened out on a copy.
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
    const g = this.svgLayouts();
    const list = g.more ? [{ k: -1, no: 1, plan }] : this.svgChosen();
    if (!list.length) { this.note('Choose a layout first: tap it.', true); return; }
    const total = g.L ? g.L.n : 1;
    const base = this.fileBase();
    const title = ws.projectInfo().name;
    const art = this.ppArt();
    const mm = (v) => (Math.round(v * 10) / 10).toString();
    const folded = plan.sources.includes('folded') ? ' It was opened out on a copy: the model stays as it is on the table.' : '';
    const one = (it) => netSVGDoc(it.plan, { numbers: true, ids: false, tabs: false, legend: false, credit: true, title, art });
    const nameOf = (it) => (it.no && total > 1 ? `${base} layout ${it.no}.svg` : `${base}.svg`);
    if (list.length === 1) {
      const it = list[0];
      const r = one(it);
      const name = nameOf(it);
      this.lastNet = { fmt: 'svg', layout: it.no, layouts: total, name, width: r.width, height: r.height, patternW: r.patternW, patternH: r.patternH, pieces: r.pieces, panels: r.panels, cutRuns: r.cutRuns, splits: r.splits, joins: r.joins, tabs: r.tabs, clashes: r.clashes, counts: r.counts, sources: plan.sources, bytes: r.svg.length, svg: r.svg };
      if (!(await this.download(new Blob([r.svg], { type: 'image/svg+xml' }), name))) return;
      this.note(`Saved ${name}.`, false, `Pattern saved: ${name}${it.no && total > 1 ? ` (layout ${it.no} of ${total})` : ''}, the pattern ${mm(r.patternW)} × ${mm(r.patternH)} mm, 1:1 in millimetres (the model's own size), to edit: ${r.panels} panel paths, ${r.counts.mountain + r.counts.valley + r.counts.fold + r.counts.flat} fold paths and the cut outline, in layers, with the Paper Fold Studio credit below it.${folded}`);
      return;
    }
    const nos = list.map((it) => it.no || 'as it is').join(', ');
    if (g.out === 'zip') {
      const files = list.map((it) => ({ it, r: one(it) }));
      const blob = zipFiles(files.map(({ it, r }) => ({ name: nameOf(it), data: r.svg })));
      const name = `${base} ${list.length} layouts.zip`;
      this.lastNet = { fmt: 'svg-zip', name, layouts: total, chosen: list.map((it) => it.no), files: files.map(({ it, r }) => ({ name: nameOf(it), bytes: r.svg.length, patternW: r.patternW, patternH: r.patternH, svg: r.svg })), bytes: blob.size };
      if (!(await this.download(blob, name))) return;
      this.note(`Saved ${name}.`, false, `Patterns saved: ${name}, ${list.length} SVG files (layouts ${nos} of ${total}), each 1:1 in millimetres with its own panels, folds, cut outline and credit, in layers.${folded}`);
      return;
    }
    const r = netSVGSheet(list.map((it) => ({ plan: it.plan, no: it.no || 0, of: total, label: it.k < 0 || (g.L && it.k === g.L.cur) ? 'as it is' : '' })), { title, art });
    const name = `${base} ${list.length} layouts.svg`;
    this.lastNet = { fmt: 'svg-sheet', name, layouts: total, chosen: list.map((it) => it.no), width: r.width, height: r.height, boxes: r.layouts, bytes: r.svg.length, svg: r.svg };
    if (!(await this.download(new Blob([r.svg], { type: 'image/svg+xml' }), name))) return;
    this.note(`Saved ${name}.`, false, `Patterns saved: ${name}, layouts ${nos} of ${total} in one SVG ${mm(r.width)} × ${mm(r.height)} mm, 1:1 in millimetres. Each layout is its own group (Layout ${list[0].no || ''}…) with its panels, artwork, folds, cut outline and join numbers, in a numbered box. The boxes and numbers (Frames) and the credit are layers of their own, apart from the patterns: hide or delete them before cutting.${folded}`);
  }

  // 3D Model → USDZ · Paint in Procreate: the same checked UV map (faces
  // that stop it shown on the model first), then one .usdz with the model
  // and its colour texture (white, or with the artwork now on the model).
  async exportUSDZ({ split = false } = {}) {
    const ws = this.ws;
    const n = this.netCache();
    const { res } = this.exUSDZ;
    const header = [`Paper Fold Studio ${BUILD.version} (${BUILD.commit})`, ws.solidsText()];
    this.uvOffer = null;
    let r;
    try {
      r = await ws.usdzExport({ res, split, title: ws.projectInfo().name || 'Untitled', header, plan: n.plan });
    } catch (e) {
      this.note(`Not saved: the USDZ could not be made (${e && e.message ? e.message : e}).`, true);
      return;
    }
    const L = r.layout;
    const lines = (list) => list.map((x) => x.text).join(' ');
    const ids = (list) => [...new Set(list.flatMap((x) => x.panels || []))];
    if (!r.ok) {
      const block = L.problems.filter((x) => x.block);
      const ov = block.length === 1 && block[0].kind === 'overlap' ? block[0].cuts : 0;
      this.uvOffer = { fmt: 'usdz', key: n.key, text: `The USDZ was not saved: its UV map has a problem. ${lines(block)}`, panels: ids(block), cuts: ov };
      this.lastModel = { kind: 'usdz', ok: false, problems: block.map((x) => ({ kind: x.kind, panels: (x.panels || []).map((p) => p.no) })) };
      this.renderUVOffer();
      // the faces at fault, red and numbered on the model at once
      if (this.uvOffer.panels.length) ws.focusIds(this.uvOffer.panels.map((p) => p.id));
      this.note('', true, ov ? 'Not saved: the net overlaps itself. Show the faces, or export with the cut.' : 'Not saved: the UV map has a problem.');
      return;
    }
    const st = r.stats;
    const size = st.sizeMM.toArray().map((x) => x.toFixed(1)).join(' × ');
    const isl = L.islands.length;
    const tr = r.texRes;
    const tex = r.painted ? `a ${tr} × ${tr} colour texture with the artwork on ${r.painted.faces} face${r.painted.faces === 1 ? '' : 's'}` : `a white ${tr} × ${tr} texture`;
    const info = ws.projectInfo();
    const keep = r.map.saved ? ` Its UV map is kept with the saved project “${info.name}”, for Apply Artwork.`
      : ` Save the project (Project menu → Save) to keep its UV map for Apply Artwork.`;
    const lost = r.painted && r.painted.missing.length ? ` ${r.painted.missing.length === 1 ? 'One painting' : `${r.painted.missing.length} paintings`} brought back earlier ${r.painted.missing.length === 1 ? 'is' : 'are'} not in this browser any more and could not be included.` : '';
    const smaller = tr < res ? ` (this browser could not make ${res} × ${res}, so the texture is ${tr} × ${tr})` : '';
    const notes = L.problems.filter((x) => !x.block);
    this.lastModel = {
      kind: 'usdz', ok: true, name: r.fileName, res, texRes: tr, split, islands: isl, scale: L.scale, triangles: st.triangles, faces: st.faces,
      points: st.points, st: st.st, sizeMM: st.sizeMM.toArray(), bytes: r.blob.size, map: r.map.id, mapSaved: r.map.saved, reused: r.reused, painted: r.painted,
      usda: r.usda, entries: r.entries, pngBytes: st.pngBytes,
      notes: notes.map((x) => ({ kind: x.kind, panels: (x.panels || []).map((p) => p.no) })),
    };
    const short = `Saved ${r.fileName}. Open it in Procreate to paint.`;
    const done = `USDZ saved: ${r.fileName}, one file with the model and ${tex}${smaller}. Open it in Procreate to paint. ${st.faces} faces as ${st.triangles} triangles, ${size} mm; UV map from the net: ${isl} island${isl === 1 ? '' : 's'} at one scale, ${(L.scale * tr).toFixed(2)} texels per mm${L.cuts ? `, ${L.cuts} cut${L.cuts === 1 ? '' : 's'} added` : ''}.${keep}${lost}`;
    if (notes.length) this.uvOffer = { fmt: 'usdz', key: n.key, saved: true, text: `Saved, with a note: ${lines(notes)}`, panels: ids(notes), cuts: 0 };
    if (await this.download(r.blob, r.fileName, { quiet: ['rejected_extension', 'extension_not_enabled'] })) { this.note(short, false, done); this.renderUVOffer(); return; }
    this.uvOffer = null;
    const err = this.lastDownload && this.lastDownload.error;
    if (err === 'rejected_extension' || err === 'extension_not_enabled') {
      this.note('Not saved: this view cannot save .usdz files.', true);
      $('#exWebExt').textContent = '.usdz';
      $('#exWeb').hidden = false;
    }
  }

  // 3D model → one .obj (millimetres) or .glb file, from the panels
  // themselves (never the scene) in the assembled form. The Claude viewer
  // does not save these types: there, the web app's address is offered.
  async exportModel(fmt = 'obj') {
    const ws = this.ws;
    if (!ws.shell.panels.length) { this.note('There is nothing on the table to export yet.', true); return; }
    if (fmt === 'uv') return this.exportPaintable();
    if (fmt === 'usdz') return this.exportUSDZ();
    const pose = 'assembled';
    const base = this.fileBase();
    const header = [`Paper Fold Studio ${BUILD.version} (${BUILD.commit})`, ws.solidsText(), `${ws.shell.panels.length} panels`];
    const size = (v) => v.toArray().map((x) => x.toFixed(1)).join(' × ');
    let blob, name, done;
    if (fmt === 'glb') {
      // the colours and artwork as one texture (the size chosen: 2K or 4K)
      let tex = null, texNote = '';
      try { tex = await ws.glbTexture({ res: this.exTexRes(), plan: this.netCache().plan }); } catch (e) { tex = null; texNote = ` The artwork could not be drawn (${e && e.message ? e.message : e}), so the file has white paper only.`; }
      if (tex && tex.blocked) { texNote = ' The artwork is not included: the net could not be laid out as a texture map without overlaps.'; tex = null; }
      const r = exportGLB(ws.shell, ws.comp, { pose, tex, generator: `Paper Fold Studio ${BUILD.version}`, meta: { solids: ws.solidsText(), build: BUILD.commit } });
      name = `${base}.glb`;
      blob = new Blob([r.bytes], { type: 'model/gltf-binary' });
      this.lastModel = { kind: 'glb', pose, parts: r.parts, panels: r.panels, triangles: r.triangles, sizeMM: r.sizeMM.toArray(), name, bytes: r.bytes.length, texRes: tex ? tex.res : 0, painted: tex ? tex.faces : 0, split: tex ? tex.split : false };
      done = `3D model saved: ${name}, the assembled form, ${r.parts} part${r.parts === 1 ? '' : 's'}, ${r.triangles} triangles, ${size(r.sizeMM)} mm. One file to view in 3D or VR${tex ? `, with the colours and artwork as a ${tex.res} × ${tex.res} texture (${tex.faces} painted face${tex.faces === 1 ? '' : 's'})` : ', in white paper (nothing is painted)'}.${texNote}`;
    } else {
      const r = exportOBJ(ws.shell, ws.comp, { pose, name: base, header });
      name = `${base}.obj`;
      blob = new Blob([r.obj], { type: 'model/obj' });
      this.lastModel = { kind: 'obj', pose, faces: r.faces, vertices: r.vertices, sizeMM: r.sizeMM.toArray(), name, obj: r.obj };
      done = `3D model saved: ${name}, the assembled form, ${r.parts} part${r.parts === 1 ? '' : 's'}, ${r.faces} faces, ${size(r.sizeMM)} mm. OBJ units are millimetres; one file, no .mtl.`;
    }
    if (await this.download(blob, name, { quiet: ['rejected_extension', 'extension_not_enabled'] })) { this.note(`Saved ${name}.`, false, done); return; }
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
