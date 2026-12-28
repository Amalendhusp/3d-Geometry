import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PaintSurface } from './paint.js';
import { Paper } from './paper.js';
import { Tools } from './tools.js';
import { VRPanel } from './vrpanel.js';
import { XRInput } from './xr.js';
import { UI } from './ui.js';
import { SolidsWorkspace } from './solids/workspace.js';
import './solids/modes.js';
import './solids/preview.js';
import './solids/perf.js';
import './solids/art.js';
import './solids/draw.js';
import './solids/arrange.js';
import './solids/fitview.js';
import './solids/lift.js';
import './solids/pvlink.js';
import './solids/tools4.js';
import './solids/mirror.js';
import './solids/gallery.js';
import './solids/import3d.js';
import './solids/extend.js';
import './solids/altcustom.js';
import './solids/foldclose.js';
import './solids/workspace1.js';
import './solids/tapfold.js';
import './solids/tapopen.js';
import './solids/turnlift.js';
import './solids/snapopen.js';
import './solids/delete.js';
import './solids/units.js';
import './solids/cubefold.js';
import './solids/linkhl.js';
import './solids/paintedges.js';
import './solids/pvsteady.js';
import './solids/pvrules.js';
import './solids/seethrough.js';
import './solids/themepaper.js'; // the paper of unpainted panels follows the theme
import './solids/netcube.js';
import './solids/pvplace.js';
import './solids/infogeo.js';
import './solids/pvblue.js';
import './solids/quiet.js';
import './solids/topbar.js';
import './solids/tapmark.js';
import './solids/joystick.js';
import './solids/netprint.js';
import './solids/timelapse.js';
import './solids/tlvideo.js';
import './solids/mirrorturn.js';
import './solids/palmjoin.js';
import './solids/split.js';
import './solids/cjlift.js';
import './solids/recess.js';
import './solids/reshape.js'; // Edit with folds: reshape a solid directly
import './solids/assembly.js'; // Edit with folds and Recess on joined assemblies
import './solids/recessrun.js'; // Recess: a straight ridge across a join, chamfered in one cut
import './solids/recesssurf.js'; // Recess: several flat faces selected and dragged together
import './solids/recessguide.js'; // Recess: guides (midpoint marks) in the round control
import './solids/dragnote.js'; // Edit and Recess: a blocked drag shows its blocker in red and one short Info line
import './solids/toolset.js'; // the simplified toolbar and its round control
import './solids/restframe.js'; // a closed solid turned as a whole after Earlier Edit stays usable by Recess
import './solids/inspect.js'; // with Preview open, a tap on a face, edge or corner lights it on both views
import './solids/paintseam.js'; // one Brush stroke runs on across seams and onto touching objects
import './solids/presets.js'; // test scenes (?preset=joined, or ?presets lists them under ☰)
import './solids/uvpaint.js'; // OBJ – Paintable / UV Mapped: the checked UV map, its files, the maps kept with a project
import './solids/uvtex.js'; // Apply Artwork: a texture painted on that export, put back on the faces by the kept map
import './solids/pvhold.js'; // Preview holds steady: its kind, your camera; no-tool taps inspect in both views
import './solids/foldtaps.js'; // a tap is a tap on screen: a finger's wobble no longer swings the panel
import './solids/placeimg.js'; // Place Image: a photo on one face, moved, scaled and turned, one Undo step
import './solids/merge.js'; // Merge (Cut & Join): adjoining panels as one pattern piece, kept whole by every net search
import './solids/texture.js'; // Texture: Place Image with swatches and a photo on a face, a merged piece or an object
import './solids/keepview.js'; // the camera eases out after 2D, another layout or 3D when the form would be partly off screen
import './notips.js'; // no hover tooltips: controls keep their names; ? shows the short labels
import { SolidsUI } from './solids/ui.js';
import { WorkspaceUI, needsAttention } from './ui2.js';
import { Placement, SURFACES, SURFACE_LABELS } from './placement.js';
import { HandTools } from './handtools.js';
import { Environments, ENV_LABELS } from './environment.js';
import { THEMES, DEFAULT_THEME, loadTheme, saveTheme } from './themes.js';
import { Sound, SOUND_LABELS } from './sound.js';
import { BUILD } from './version.js';

const PALETTE = ['#1d1f2b', '#d8452f', '#f0a325', '#f2d64b', '#3f9b5a', '#2f74c0', '#7a4bb3', '#ffffff'];
const BRUSH_SIZES = [1, 2, 3, 5, 8, 12, 18, 25, 35];
const TABLE_TOP = 0.74;

class App {
  constructor() {
    this.palette = PALETTE;
    this.state = {
      tool: 'paint',
      color: PALETTE[1],
      eraser: false,
      brushMM: 5,
      snap: true,
      layerMode: 'all',
      widthCm: 30,
      heightCm: 30,
      draftW: 30,
      draftH: 30,
      frontColor: '#fbfaf6',
      backColor: '#bcd3ee',
      detail: 2048,
      onTable: true,
      surface: 'mat', // 'mat' | 'plain' | 'hidden'
      xr: null, // 'immersive-vr' | 'immersive-ar' | null
    };
    this.panelPage = 'work'; // VR panel page: 'work' | 'place'
    this.statusText = 'Pick a tool. Paint, draw a crease, then fold along it.';
    this.tableTop = TABLE_TOP;
    this.history = this.makeHistory();
    this.listeners = new Set();
    // Theme: kept in this browser. Sound: always Silent at the start of a
    // visit; audio starts only when a sound is chosen (sound.js).
    this.themeKey = loadTheme();
    document.body.dataset.wsTheme = this.themeKey;
    this.sound = new Sound();

    this.initRenderer();
    this.initScene();
    this.paint = new PaintSurface(this.renderer);
    // (the older paper sheet opens only with ?paper: until then its two
    // painting canvases stay tiny, instead of about 37 MB of canvas memory)
    this.paperLean = !/[?&]paper\b/.test(location.search);
    this.paint.create(0.3, 0.3, this.state.frontColor, this.state.backColor, this.paperLean ? 16 : this.state.detail);
    this.paper = new Paper(this.paint);
    this.surface.add(this.paper.root);
    this.paper.reset(0.3, 0.3);
    this.tools = new Tools(this);
    this.panel = new VRPanel(this);
    this.panel.mesh.visible = false;
    this.surface.add(this.panel.mesh);
    this.initPreviews();
    // One workspace: flat nets, folded forms and 3D objects together. The older paper
    // sheet is no longer offered (it opens only with #paper).
    // (An older tab or bookmark may still end in #paper: it opens the
    // workspace too. The sheet opens only with ?paper in the address.)
    this.space = /[?&]paper\b/.test(location.search) ? 'paper' : 'solids';
    if (this.space === 'solids' && location.hash === '#paper') { try { history.replaceState(null, '', '#solids'); } catch { /* ignore */ } }
    this.solids = new SolidsWorkspace(this);
    this.surface.add(this.solids.root);
    this.placement = new Placement(this);
    this.handTools = new HandTools(this);
    this.actions = this.makeActions();
    this.xrInput = new XRInput(this);
    this.haptic = () => this.xrInput.hapticAll();
    this.initScreenInput();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    // The view can go below an object resting on the table (the tabletop
    // fades while you look from underneath, see underView), but not below
    // the floor.
    this.controls.maxPolarAngle = Math.PI * 0.94;
    this.controls.minDistance = 0.05;
    this.controls.maxDistance = 6;
    // The wheel (and pinch) zooms toward the point under the pointer.
    this.controls.zoomToCursor = true;
    // Touch: one finger on empty space orbits; two fingers pan as they move
    // together and zoom (toward the point between them) as they pinch, both
    // in the same gesture. A second finger that lands while the first is
    // moving something cancels that (no edit) and the view takes over.
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    this.guardControls();
    // A drag or wheel takes over from a Focus / Fit glide.
    this.controls.addEventListener('start', () => { this.camAnim = null; });
    this.ui = new UI(this);
    this.solidsUI = new SolidsUI(this);
    this.ui2 = new WorkspaceUI(this);
    // Re-frame when floating panels open, close or change size.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.layoutChanged());
      for (const id of ['solidsDock', 'paperDock', 'issueCard', 'infoPanel', 'altCard', 'navBar', 'undoBar', 'diagChips', 'projectBar', 'wsLeft', 'wsRight', 'wsCorner', 'wsTop', 'actBar', 'wsMenuBar', 'wsTopRight', 'wsInfo', 'wsErrors']) { const el = document.getElementById(id); if (el) ro.observe(el); }
    }
    this.applySpace();
    this.environments.set('terrace');
    this.environments.align(new THREE.Vector3(0, 0, 0.5), 0);
    if (this.space === 'solids') this.statusText = 'Tap Shapes on the left, then the table, to place a square; press near its edges to attach more.';
    this.layoutTable();
    this.resetPosition();
    this.fitCamera();
    this.initXR();
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop((t, frame) => this.tick(t, frame));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.panel.invalidate());
    window.addEventListener('resize', () => this.onResize());
    this.notify();
  }

  // ------------------------------------------------------------- scene

  initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.setSize(window.innerWidth, window.innerHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.xr.enabled = true;
    r.xr.setReferenceSpaceType('local-floor');
    r.xr.setFoveation(0.4);
    document.getElementById('stage').appendChild(r.domElement);
    r.domElement.id = 'scene';
    this.renderer = r;
    // The graphics context can be lost (a phone short of graphics memory):
    // the 3D view stops while the buttons still answer. Say so, free what
    // can be made again, and when it comes back draw everything afresh.
    this.glLost = 0;
    r.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.glLost++;
      this.glDown = true;
      this.toast('The 3D view has stopped: the browser took back its graphics, as it does when the device runs short of memory or the page was in the background. Your model and paint are kept. It should come back by itself; if it does not, save (Project menu) and reload the page.', 12000, { urgent: true });
      this.notify?.();
    });
    r.domElement.addEventListener('webglcontextrestored', () => {
      this.glDown = false;
      try { this.solids?.artGpuReset?.(); } catch (err) { console.warn(err); }
      this.toast('The 3D view is back.', 2500);
      this.notify?.();
    });
  }

  initScene() {
    const scene = new THREE.Scene();
    this.bg = new THREE.Color('#e4e0d6');
    scene.background = this.bg;
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.03, 4000);
    this.camera.position.set(0, 1.25, 0.55);

    // workspace: the table's footprint on the floor (position + yaw).
    // surface: the table top, at table height; everything on it rides along.
    this.workspace = new THREE.Group();
    this.workspace.name = 'workspace';
    scene.add(this.workspace);
    this.surface = new THREE.Group();
    this.surface.name = 'surface';
    this.workspace.add(this.surface);

    const hemi = new THREE.HemisphereLight('#fffaf0', '#8c8476', 1.5);
    scene.add(hemi);
    this.hemi = hemi;
    const sun = new THREE.DirectionalLight('#ffffff', 1.9);
    sun.position.set(0.5, 1.6, 0.7);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 0.2;
    sun.shadow.camera.far = 4;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.01;
    this.sun = sun;
    this.surface.add(sun, sun.target);
    // The work lamp: a spot over the table, lit only in the Dark theme (always
    // there, at zero otherwise, so a theme change never rebuilds the shaders).
    const lamp = new THREE.SpotLight('#fff0d8', 0, 0, 0.62, 0.55, 2);
    lamp.position.set(0.05, 1.3, 0.25);
    lamp.target.position.set(0, 0, 0);
    this.lamp = lamp;
    this.surface.add(lamp, lamp.target);

    // Surroundings are separate from the work surface (environment.js).
    this.environments = new Environments(this, hemi, this.themeKey);
    this.env = this.environments.root;
    scene.add(this.env);

    this.table = new THREE.Group(); // legs (floor based)
    this.workspace.add(this.table);
    this.wood = new THREE.MeshStandardMaterial({ color: '#a77b52', roughness: 0.75 });
    this.tableTopMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.04, 1), this.wood);
    this.tableTopMesh.receiveShadow = true;
    this.tableTopMesh.castShadow = true;
    this.surface.add(this.tableTopMesh);
    this.legs = [];
    const legMat = this.legMat = new THREE.MeshStandardMaterial({ color: '#2b2f45', roughness: 0.6, metalness: 0.2 });
    for (let k = 0; k < 4; k++) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1, 0.04), legMat);
      leg.castShadow = true;
      this.legs.push(leg);
      this.table.add(leg);
    }
    this.mat = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    this.mat.rotation.x = -Math.PI / 2;
    this.mat.receiveShadow = true;
    this.surface.add(this.mat);
    this.applyThemeLights();
  }

  get theme() { return THEMES[this.themeKey] || THEMES[DEFAULT_THEME]; }

  // The table's key light, the work lamp and the legs follow the theme.
  applyThemeLights() {
    const T = this.theme;
    this.sun.color.set(T.sun[0]);
    this.sun.intensity = T.sun[1];
    this.lamp.intensity = T.lamp || 0;
    this.legMat.color.set(T.table.legs);
  }

  // Theme: the scenery, the lights, the table and mat and the paper of
  // unpainted panels change at once; the form, its paint and the tool in
  // use stay as they are. The choice is kept for the next visit.
  // (keep: false, as the timelapse replays an earlier theme, leaves the
  // kept choice alone)
  setTheme(key, { quiet = false, keep = true } = {}) {
    if (!THEMES[key]) return;
    this.themeKey = key;
    document.body.dataset.wsTheme = key;
    if (keep) saveTheme(key);
    this.environments.setTheme(key);
    this.applyThemeLights();
    this.matKey = null;
    this.layoutMat();
    this.applySurfaceStyle();
    this.solids?.applyPaperTheme?.();
    if (!quiet) this.toast(`Theme: ${THEMES[key].label}.`);
    this.notify();
  }

  // Sound: Silent, Nature or Light dance (one at a time).
  setSound(mode) {
    this.sound.set(mode);
    this.toast(`Sound: ${SOUND_LABELS[mode]}.`);
    this.notify();
  }

  // Depth of the work area (for placing the table at arm's length).
  workDepth() {
    return this.space === 'solids' ? Math.min(0.6, this.solids.extent()) : this.paper.H;
  }

  // Size the table and cutting mat to the work; surface coordinates.
  layoutTable() {
    const ext = this.space === 'solids' && this.solids ? this.solids.extent() : null;
    const W = ext ?? this.paper.W, H = ext ?? this.paper.H;
    let tw = Math.max(1.0, W + 0.45), td = Math.max(0.7, H + 0.35);
    let mw = Math.min(tw - 0.06, Math.max(W, H) + 0.16), md = Math.min(td - 0.06, Math.max(W, H) + 0.12), mcx = 0, mcz = 0;
    // Solids: the mat covers the model and everything shown beside it (a
    // preview is always at actual size, so it may need more room): the mat's
    // usual square for the model, grown to take in the rest. Its edges sit on
    // whole 5 cm, so the 1 cm grid stays exact and lines up with the table;
    // the table grows to hold the mat.
    const R = this.space === 'solids' && this.solids?.workRect ? this.solids.workRect() : null;
    if (R && !R.all.isEmpty()) {
      const ms = (R.model.isEmpty() ? R.all : R.model).getSize(new THREE.Vector3());
      const S = Math.max(ms.x, ms.y, ms.z) + 0.24;
      let x0 = -(S + 0.16) / 2, x1 = (S + 0.16) / 2, z0 = -(S + 0.12) / 2, z1 = (S + 0.12) / 2;
      const b = R.all;
      x0 = Math.min(x0, b.min.x - 0.1); x1 = Math.max(x1, b.max.x + 0.1);
      z0 = Math.min(z0, b.min.z - 0.08); z1 = Math.max(z1, b.max.z + 0.08);
      const X0 = Math.floor(x0 * 20 + 1e-9), X1 = Math.ceil(x1 * 20 - 1e-9), Z0 = Math.floor(z0 * 20 + 1e-9), Z1 = Math.ceil(z1 * 20 - 1e-9);
      mw = (X1 - X0) / 20; md = (Z1 - Z0) / 20; mcx = (X0 + X1) / 40; mcz = (Z0 + Z1) / 40;
      tw = Math.max(tw, 2 * Math.max(-X0, X1) / 20 + 0.12);
      td = Math.max(td, 2 * Math.max(-Z0, Z1) / 20 + 0.12);
    }
    this.tableSize = { tw, td };
    this.tableTopMesh.scale.set(tw, 1, td);
    this.tableTopMesh.position.set(0, -0.02, 0);
    this.legPos = [[-(tw / 2 - 0.06), -(td / 2 - 0.06)], [tw / 2 - 0.06, -(td / 2 - 0.06)], [-(tw / 2 - 0.06), td / 2 - 0.06], [tw / 2 - 0.06, td / 2 - 0.06]];
    this.matBase = { mw, md, cx: mcx, cz: mcz };
    this.layoutMat();

    const sc = this.sun.shadow.camera;
    const shadowExt = Math.max(tw, td) * 0.75 + 0.2;
    sc.left = -shadowExt; sc.right = shadowExt; sc.top = shadowExt; sc.bottom = -shadowExt;
    sc.updateProjectionMatrix();

    if (this.solids && !this.solids.carried) this.solids.root.position.set(0, 0.002, 0);
    if (!this.placement?.panelCustom) this.resetPanelPose();
    this.placement?.layout(tw, td);
    this.handTools?.layout(tw, td);
    this.applySurfaceStyle();
    this.applyHeight();
  }

  // Table height changes only move the surface and stretch the legs.
  applyHeight() {
    const top = this.tableTop;
    this.surface.position.y = top;
    this.legPos.forEach(([x, z], k) => {
      const leg = this.legs[k];
      leg.scale.y = Math.max(0.05, top - 0.04);
      leg.position.set(x, (top - 0.04) / 2, z);
    });
  }

  // Default spot for the VR panel: left of the work, angled toward you.
  resetPanelPose() {
    const W = this.space === 'solids' ? this.solids.extent() : this.paper.W;
    const H = this.space === 'solids' ? this.solids.extent() : this.paper.H;
    const seated = this.placement?.used === 'seated';
    const px = -Math.max(seated ? 0.32 : 0.36, W / 2 + 0.16);
    this.panel.mesh.position.set(px, seated ? 0.22 : 0.29, Math.min(0.2, H / 2 + 0.05));
    this.panel.mesh.rotation.set(0, 0, 0);
    this.panel.mesh.rotateY(0.62);
    this.panel.mesh.rotateX(seated ? -0.55 : -0.42);
  }

  envLabel() { return ENV_LABELS[this.environments.current]; }

  setEnvironment(name) {
    this.environments.set(name);
    this.toast(`View: ${ENV_LABELS[name]}.`);
    this.notify();
  }

  cycleEnvironment() {
    const keys = Object.keys(ENV_LABELS);
    this.setEnvironment(keys[(keys.indexOf(this.environments.current) + 1) % keys.length]);
  }

  // Stand the viewer on the terrace facing the view (does not move the table).
  faceTheView() {
    const head = this.viewerPosition();
    const cam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    this.environments.align(head, Math.atan2(-fwd.x, -fwd.z));
  }

  setSurface(style) {
    this.state.surface = style;
    this.applySurfaceStyle();
    this.toast(`Surface: ${SURFACE_LABELS[style]}.`);
    this.notify();
  }

  // The cutting mat: its usual size, or (while placing, on the mat) exactly
  // the placement area, so the mat's own edges are the boundary. The grid
  // stays 1 cm; only the part shown changes.
  layoutMat() {
    const o = this.matOverride, b = this.matBase;
    if (!b) return;
    const mw = o ? o.w : b.mw, md = o ? o.d : b.md;
    const key = `${mw.toFixed(3)}x${md.toFixed(3)}|${this.themeKey}`;
    if (this.matKey !== key) {
      this.matKey = key;
      if (this.mat.material.map) this.mat.material.map.dispose();
      this.mat.material.map = makeMatTexture(mw, md, this.theme.mat);
      this.mat.material.needsUpdate = true;
    }
    this.mat.scale.set(mw, md, 1);
    this.mat.position.set(o ? o.cx : b.cx || 0, 0.0005, o ? o.cz : b.cz || 0);
  }

  setMatArea(rect) {
    this.matOverride = rect || null;
    this.layoutMat();
  }

  cycleSurface() {
    this.setSurface(SURFACES[(SURFACES.indexOf(this.state.surface) + 1) % SURFACES.length]);
  }

  applySurfaceStyle() {
    const style = this.state.surface;
    const hidden = style === 'hidden' || this.state.xr === 'immersive-ar';
    this.tableTopMesh.visible = !hidden;
    this.table.visible = !hidden;
    this.mat.visible = !hidden && style === 'mat';
    this.wood.color.set(style === 'plain' ? this.theme.table.plain : this.theme.table.wood);
    // Placement shows its boundary differently on the mat and elsewhere.
    this.solids?.refreshPlaceZone?.();
  }

  initPreviews() {
    const accent = new THREE.MeshBasicMaterial({ color: '#f0b44c', transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.creasePreview = new THREE.Group();
    this.creasePreview.renderOrder = 15;
    this.paper.root.add(this.creasePreview);
    this.previewMat = accent;
    this.cutMat = new THREE.MeshBasicMaterial({ color: '#c43d1a', transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.cutHoverMat = new THREE.MeshBasicMaterial({ color: '#ff8a5c', transparent: true, opacity: 0.8, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.tickMat = new THREE.MeshBasicMaterial({ color: '#1d1f2b', transparent: true, opacity: 0.7, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.axisMat = new THREE.MeshBasicMaterial({ color: '#e0661d', transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
    this.axis = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), this.axisMat);
    this.axis.renderOrder = 16;
    this.axis.visible = false;
    this.paper.root.add(this.axis);
    this.hoverCursor = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 40),
      new THREE.MeshBasicMaterial({ color: '#1d1f2b', transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide }),
    );
    this.hoverCursor.renderOrder = 20;
    this.hoverCursor.visible = false;
    this.scene.add(this.hoverCursor);
  }

  showCreasePreview(face, a, b) {
    const segs = this.paper.creaseSegments(face, a, b);
    const n = new THREE.Vector3().setFromMatrixColumn(face.M, 2).normalize();
    const dots = [a, b].map((p) => this.paper.toLocal(face, p[0], p[1]));
    this.drawPreview(segs, n, this.previewMat, dots);
  }

  // Cut preview: the span [a, b] along the crease line, plus the crossings
  // it can snap to.
  showCutPreview(line, a, b, hover = false) {
    const lift = this.paper.maxStackHeight() + 0.0004;
    const at = (t) => line.P.clone().addScaledVector(line.u, t).addScaledVector(line.n, lift);
    const stops = line.stops.filter((t, i) => i === 0 || t - line.stops[i - 1] > 1e-4).map(at);
    this.drawPreview([[at(a), at(b)]], line.n, hover ? this.cutHoverMat : this.cutMat, [at(a), at(b)], stops);
  }

  // Where a crease would start: a ring, filled when it snaps to a point.
  showSnapPreview(face, p, snapped) {
    const n = new THREE.Vector3().setFromMatrixColumn(face.M, 2).normalize();
    const P = this.paper.toLocal(face, p[0], p[1]).addScaledVector(n, face.off);
    this.drawPreview([], n, this.previewMat, snapped ? [P] : [], snapped ? [] : [P]);
  }

  drawPreview(segs, n, mat, dots, ticks = []) {
    const g = this.creasePreview;
    for (const c of g.children) c.geometry.dispose();
    g.clear();
    const w = Math.max(0.0008, this.paper.size * 0.003);
    const pos = [];
    for (const [A, B] of segs) {
      if (A.distanceTo(B) < 1e-6) continue;
      const d = B.clone().sub(A).normalize();
      const side = new THREE.Vector3().crossVectors(n, d).multiplyScalar(w);
      const p = [A.clone().add(side), B.clone().add(side), B.clone().sub(side), A.clone().sub(side)];
      pos.push(...p[0].toArray(), ...p[1].toArray(), ...p[2].toArray(), ...p[0].toArray(), ...p[2].toArray(), ...p[3].toArray());
    }
    if (pos.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 15;
      g.add(m);
    }
    const r = Math.max(0.0025, this.paper.size * 0.008);
    const disc = (P, radius, material) => {
      const dot = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), material);
      dot.position.copy(P);
      dot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      dot.renderOrder = 15;
      g.add(dot);
    };
    for (const P of ticks) disc(P, r * 0.55, this.tickMat);
    for (const P of dots) disc(P, r, mat);
  }

  hideCreasePreview() {
    for (const c of this.creasePreview.children) c.geometry.dispose();
    this.creasePreview.clear();
  }

  showAxis(s, mode) {
    this.axisMat.color.set(mode === 'hover' ? '#4f8fff' : '#e0661d');
    const A = s.axisA, B = s.axisB;
    const len = A.distanceTo(B);
    if (!(len > 1e-5)) { this.axis.visible = false; return; }
    const r = Math.max(0.0007, this.paper.size * 0.0025);
    this.axis.position.copy(A).add(B).multiplyScalar(0.5);
    this.axis.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    this.axis.scale.set(r, len, r);
    this.axis.visible = true;
  }

  hideAxis() { this.axis.visible = false; }

  // ------------------------------------------------------------ helpers

  makeHistory() {
    const app = this;
    return {
      stack: [],
      redoStack: [],
      push(e) {
        this.stack.push(e);
        if (this.stack.length > 60) this.stack.shift();
        this.redoStack = [];
        app.notify();
      },
      clear() { this.stack = []; this.redoStack = []; app.notify(); },
      get canUndo() { return this.stack.length > 0; },
      get canRedo() { return this.redoStack.length > 0; },
      // The record that puts back what applying `rec` is about to replace.
      inverse(rec) {
        if (rec.type === 'paint') {
          const side = app.paint[rec.side];
          return { type: 'paint', side: rec.side, x: rec.x, y: rec.y, data: side.ctx.getImageData(rec.x, rec.y, rec.data.width, rec.data.height) };
        }
        if (rec.type === 'geom') return { type: 'geom', state: app.paper.serialize() };
        if (rec.type === 'group') return { type: 'group', items: rec.items.slice().reverse().map((r) => this.inverse(r)).reverse() };
        return rec;
      },
    };
  }

  // Put back a recorded paper state (undo and redo both use this).
  applyRecord(rec) {
    if (rec.type === 'paint') this.paint.undo(rec);
    else if (rec.type === 'geom') this.paper.restore(rec.state);
    else if (rec.type === 'group') rec.items.slice().reverse().forEach((r) => this.applyRecord(r));
  }

  // The part of the window not covered by floating panels: where the
  // geometry is framed. The camera's principal point is moved to its
  // centre (a view offset), so the view also orbits about that point.
  freeRect() {
    const W = window.innerWidth, H = window.innerHeight;
    let top = 0, bottom = H, left = 0, right = W;
    // (offsetParent is always null for fixed elements, so use client rects.)
    const vis = (el) => el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const r = (sel) => { const el = document.querySelector(sel); return vis(el) ? el.getBoundingClientRect() : null; };
    for (const sel of ['#projectBar', '#sessionBar', '#diagChips', '#wsMenuBar', '#wsTopRight', '#wsTop']) { const b = r(sel); if (b) top = Math.max(top, b.bottom + 8); }
    // The bar at the bottom while adding (kept free all the time, so the view does not jump when it shows).
    if (document.body.classList.contains('ws')) bottom = Math.min(bottom, H - 76);
    // The activity bar (Info → an activity) while it shows.
    { const b = r('#actBar'); if (b) bottom = Math.min(bottom, b.top - 8); }
    // The side toolbars are narrow; on a phone the geometry may pass
    // behind them rather than shrink to the strip between them (not during
    // an activity, where every edge has to be there to tap).
    if (W > 640 || document.body.classList.contains('act-on')) {
      // (the picker arrows stick out to the right of the left toolbar)
      { const b = r('#wsLeft'); if (b) left = Math.max(left, b.right + 8, ...[...document.querySelectorAll('#wsLeft .ws-more')].map((m) => m.getBoundingClientRect().right + 8)); }
      { const b = r('#wsRight'); if (b) right = Math.min(right, b.left - 8); }
    }
    for (const sel of this.space === 'solids' ? ['#solidsDock'] : ['#paperDock']) { const b = r(sel); if (b) bottom = Math.min(bottom, b.top - 8); }
    const ur = r('#undoBar'); if (ur) bottom = Math.min(bottom, ur.top - 4);
    // The View toolbar is a column at the right, or (phone, tool sheet open)
    // a row just above the sheet.
    const nb = r('#navBar');
    if (nb) { if (nb.width > nb.height) bottom = Math.min(bottom, nb.top - 4); else right = Math.min(right, nb.left - 8); }
    // An open drop panel on the left keeps geometry out from under it.
    for (const sel of ['#issueCard', '#infoPanel', '#altCard']) { const b = r(sel); if (b) left = Math.max(left, Math.min(b.right + 8, W * 0.45)); }
    if (bottom - top < H * 0.15) { top = 0; bottom = H; }
    if (right - left < W * 0.35) { left = 0; right = W; }
    return { left, top, right, bottom, width: right - left, height: bottom - top, cx: (left + right) / 2, cy: (top + bottom) / 2, W, H };
  }

  // Called when panels open, close or resize.
  layoutChanged() {
    // (Help opens the toolbars for a moment: the view keeps still meanwhile)
    if (document.body.classList.contains('help-on')) return;
    const dock = document.querySelector(this.space === 'solids' ? '#solidsDock' : '#paperDock');
    if (dock && !dock.hidden) document.documentElement.style.setProperty('--dock-h', `${Math.round(dock.getBoundingClientRect().height)}px`);
    this.updateViewOffset();
  }

  // On-screen size (pixels) of what is on the table, for the current camera.
  contentExtent() {
    if (this.space !== 'solids' || !this.solids) return null;
    const ws = this.solids;
    ws.root.updateMatrixWorld(true);
    const b = ws.bounds();
    if (b.isEmpty()) return null;
    this.camera.updateMatrixWorld();
    const W = window.innerWidth, H = window.innerHeight, v = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
      ws.root.localToWorld(v).project(this.camera);
      if (v.z > 1) return null;
      const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return x1 > x0 && y1 > y0 ? { x: x1 - x0, y: y1 - y0 } : null;
  }

  updateViewOffset() {
    if (!this.camera || this.renderer?.xr?.isPresenting) return;
    const f = this.freeRect();
    // Keep what was framed framed: when panels open or close (the phone
    // tool sheet above all), dolly so the geometry keeps the same share of
    // the free canvas. Zoom and turn chosen by the user are otherwise kept.
    const prev = this.viewRect;
    if (prev && this.controls && !this.camAnim) {
      // Pixel sizes scale with the window height and inversely with the
      // camera distance; the content's on-screen shape decides which side
      // of the free area limits it.
      const ext = this.contentExtent() || { x: 1, y: 1 };
      const need = (r, s) => Math.max((ext.y * s) / r.height, (ext.x * s) / r.width);
      const k = need(f, f.H / prev.H) / need(prev, 1);
      if (Number.isFinite(k) && k > 0 && Math.abs(k - 1) > 0.01) {
        const t = this.controls.target, off = this.camera.position.clone().sub(t);
        const d = THREE.MathUtils.clamp(off.length() * k, this.controls.minDistance, this.controls.maxDistance);
        this.camera.position.copy(t).addScaledVector(off.normalize(), d);
      }
    }
    const dx = f.cx - f.W / 2, dy = f.cy - f.H / 2;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) this.camera.clearViewOffset();
    else this.camera.setViewOffset(f.W, f.H, -dx, -dy, f.W, f.H);
    this.camera.updateProjectionMatrix();
    this.viewRect = f;
  }

  notify() {
    for (const fn of this.listeners) fn();
    this.panel.invalidate();
  }

  clearToast() { this.ui?.clearToast?.(); }

  toast(msg, ms = 2600, { urgent = false } = {}) {
    this.statusText = msg;
    // In the workspace no message floats over the canvas: every one is
    // Info's latest line (the full text under Details). One that needs you
    // (something refused, a question, a step to take next) also marks the
    // Info button; the geometry shows the rest (the hinge in use, the green
    // Delete target, Mirror's image).
    if (this.ui2 && document.body.classList.contains('ws') && !this.renderer?.xr?.isPresenting) {
      this.ui2.noteAction(msg, { attention: needsAttention(msg) });
      // (only a problem with the page itself, such as the 3D view stopping, still shows over it)
      if (urgent) this.ui?.toast(msg, ms);
      this.panel?.invalidate();
      return;
    }
    this.ui?.toast(msg, ms);
    this.panel?.invalidate();
  }

  viewerPosition() {
    const cam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    return cam.getWorldPosition(new THREE.Vector3());
  }

  // ---------------------------------------------------- workspace routing

  get activeTools() { return this.space === 'solids' ? this.solids.tools : this.tools; }

  pickActive(ray) { return this.space === 'solids' ? this.solids.pick(ray) : this.pickPaper(ray); }

  nearestActive(point, maxDist) {
    return this.space === 'solids' ? this.solids.nearest(point, maxDist) : this.paper.nearestFace(point, maxDist);
  }

  // Tools that fingertips can use by touching the surface.
  touchAllowed() {
    return this.space === 'solids' || ['paint', 'crease', 'cut'].includes(this.state.tool);
  }

  cursorRadius() {
    if (this.space === 'solids') return this.solids.edgeLen * 0.035;
    return this.state.tool === 'paint' ? Math.max(0.0015, this.state.brushMM / 2000) : 0.004;
  }

  applySpace() {
    const solids = this.space === 'solids';
    this.paper.root.visible = !solids;
    this.solids.root.visible = solids;
    this.hideCreasePreview();
    this.hideAxis();
    this.hoverCursor.visible = false;
    document.body.dataset.space = this.space;
  }

  setSpace(space) {
    if (space === this.space) return;
    this.tools.finishAll();
    this.solids.tools.finishAll();
    this.tools.clearSelection();
    if (space === 'paper' && this.paperLean) {
      this.paperLean = false;
      const st = this.state;
      this.paint.create(this.paint.W, this.paint.H, st.frontColor, st.backColor, st.detail);
      this.paper.refreshTextures();
      this.paper.reset(this.paint.W, this.paint.H);
    }
    this.space = space;
    this.applySpace();
    this.handTools.updateVisibility();
    try { history.replaceState(null, '', space === 'solids' ? '#solids' : '#paper'); } catch { /* ignore */ }
    this.layoutTable();
    this.toast(space === 'solids'
      ? 'Solids: Solid Modeling adds and joins modules, Surface Modeling pushes and pulls corners and edges, Net unfolds and arranges.'
      : 'Paper folding: paint, crease, cut and fold a sheet.');
    // Render the space's own panels first, so the camera is fitted to the
    // canvas they leave free.
    this.notify();
    if (!this.renderer.xr.isPresenting) { this.layoutChanged(); this.viewRect = null; this.fitCamera(); }
  }

  pickPaper(ray) {
    this.paper.root.updateMatrixWorld(true);
    this.raycaster = this.raycaster || new THREE.Raycaster();
    this.raycaster.set(ray.origin, ray.direction);
    this.raycaster.near = 0;
    this.raycaster.far = 20;
    const hits = this.raycaster.intersectObjects(this.paper.pickables, false);
    return hits.length ? this.paper.hitInfo(hits[0]) : null;
  }

  geometryChanged() {
    this.restOnTable();
    this.notify();
  }

  foldChanged(s, final = false) {
    if (final) {
      this.paper.setHighlight(s, true);
      this.restOnTable();
    }
    this.ui.syncAngle(s.theta);
  }

  restOnTable() {
    if (!this.state.onTable) return;
    const box = this.paper.worldBounds();
    if (box.isEmpty()) return;
    const want = this.surface.getWorldPosition(new THREE.Vector3()).y + 0.0015;
    this.paper.root.position.y += want - box.min.y;
    this.paper.root.updateMatrixWorld(true);
  }

  resetPosition() {
    const root = this.paper.root;
    root.position.set(0, 0.0015, 0);
    root.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    this.state.onTable = true;
    this.restOnTable();
  }

  fitCamera() {
    const s = this.space === 'solids' ? Math.max(0.3, this.solids.extent() * 0.75) : this.paper.size;
    this.updateViewOffset();
    const f = this.viewRect || this.freeRect();
    // Fit into the part of the canvas no panel covers.
    const aspect = f.width / f.height;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const visible = 2 * Math.tan(vfov / 2) * (f.height / f.H);
    const d = s / (0.62 * visible * Math.min(1, aspect)) + 0.05;
    const el = THREE.MathUtils.degToRad(60);
    const target = new THREE.Vector3(0, this.tableTop + (this.space === 'solids' ? 0.04 : 0), 0.04 * s);
    if (this.space === 'solids') {
      // Aim at the middle of what is on the table (a tall stack, or a net
      // spread off to one side).
      const box = this.solids.bounds();
      if (!box.isEmpty()) {
        this.solids.root.updateMatrixWorld(true);
        const c = this.solids.root.localToWorld(box.getCenter(new THREE.Vector3()));
        target.set(c.x, Math.max(this.tableTop + 0.04, c.y), c.z);
      }
    }
    this.camera.position.set(0, target.y + Math.sin(el) * d, target.z + Math.cos(el) * d);
    this.controls.target.copy(target);
    this.controls.update();
  }

  // View navigation shared by the screen bar and the keyboard. In Solids
  // the workspace decides what "selected" means; Paper fits the sheet.
  get nav() {
    const app = this;
    return {
      fitAll() { if (app.space === 'solids') app.solids.fitAll(); else { app.camAnim = null; if (app.renderer.xr.isPresenting) app.actions.recenter(); else app.fitCamera(); app.toast('Fit all: the whole sheet in view.'); } },
      focusSelected() { if (app.space === 'solids') app.solids.focusSelected(); else this.fitAll(); },
      resetView() { if (app.space === 'solids') app.solids.resetView(); else { app.camAnim = null; app.fitCamera(); app.toast('View reset.'); } },
    };
  }

  // Glide the screen camera so `box` (world) fills the middle of the view,
  // keeping the current viewing direction. Only the camera moves.
  focusBox(box, { margin = 2, minRadius = 0.04 } = {}) {
    if (this.renderer.xr.isPresenting || box.isEmpty()) return false;
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(minRadius, box.getSize(new THREE.Vector3()).length() / 2);
    this.updateViewOffset();
    const f = this.viewRect || this.freeRect();
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = f.width / f.height;
    const halfV = Math.atan(Math.tan(vfov / 2) * f.height / f.H);
    const half = Math.min(halfV, Math.atan(Math.tan(halfV) * aspect));
    const d = THREE.MathUtils.clamp((r * margin) / Math.sin(half), this.controls.minDistance, this.controls.maxDistance);
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0, 1, 1);
    dir.normalize();
    // The view offset already centres the free area on the target.
    const aim = c.clone();
    this.camAnim = {
      fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(),
      toPos: aim.clone().addScaledVector(dir, d), toTarget: aim, t: 0, dur: 0.45,
    };
    return true;
  }

  // Glide the screen camera so the whole of `box` (world) fits inside the
  // part of the screen no panel covers, centred there. The viewing
  // direction is kept (only lifted when it looks from almost flat or from
  // straight above), whatever the zoom and position were before.
  // rails: keep clear of the side toolbars even on a narrow phone (for a
  // small thing at the side, such as the preview, that would hide behind one)
  fitBox(box, { fill = 0.88, dur = 0.45, rails = false } = {}) {
    if (this.renderer.xr.isPresenting || box.isEmpty()) return false;
    this.updateViewOffset();
    let f = this.viewRect || this.freeRect();
    let shiftPx = 0;
    // Keep what is fitted clear of the side toolbars too when there is room
    // (on a phone the free area otherwise runs behind them).
    {
      const vis = (id) => { const el = document.getElementById(id); return el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null; };
      const L = vis('wsLeft'), R = vis('wsRight');
      const Lr = L ? Math.max(L.right, ...[...document.querySelectorAll('#wsLeft .ws-more')].map((m) => m.getBoundingClientRect().right)) : 0;
      const left = Math.max(f.left, L ? Lr + 6 : 0), right = Math.min(f.right, R ? R.left - 6 : f.W);
      if (rails && right - left >= f.W * 0.35 && (left > f.left || right < f.right)) {
        // all of the strip between them, its middle off the view's centre
        shiftPx = (left + right) / 2 - f.cx;
        f = { ...f, left, right, width: right - left };
      } else if (right - left >= f.W * 0.5 && (left > f.left || right < f.right)) {
        // the same centre as the view offset uses, so the box is narrowed symmetrically about it
        const half = Math.min(f.cx - left, right - f.cx);
        if (half > f.W * 0.25) f = { ...f, left: f.cx - half, right: f.cx + half, width: 2 * half };
      }
    }
    const c = box.getCenter(new THREE.Vector3());
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0, 1, 1);
    dir.normalize();
    const el = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const lo = THREE.MathUtils.degToRad(18), hi = THREE.MathUtils.degToRad(84);
    if (el < lo || el > hi) {
      const h = Math.hypot(dir.x, dir.z) > 1e-6 ? new THREE.Vector2(dir.x, dir.z).normalize() : new THREE.Vector2(0, 1);
      const e = THREE.MathUtils.clamp(el, lo, hi);
      dir.set(h.x * Math.cos(e), Math.sin(e), h.y * Math.cos(e));
    }
    // Camera axes for that direction.
    const back = dir.clone(), right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), back);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(back, right).normalize();
    const tv = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * (f.height / f.H) * fill;
    const th = tv * (f.width / f.height);
    // Each corner must project inside the free area: |x| / (d - z) <= tan.
    let d = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      const x = v.dot(right), y = v.dot(up), z = v.dot(back);
      d = Math.max(d, z + Math.abs(x) / th, z + Math.abs(y) / tv);
    }
    // A large workspace may need more room than the usual zoom-out limit.
    if (d > this.controls.maxDistance) this.controls.maxDistance = Math.min(60, d * 1.5);
    d = THREE.MathUtils.clamp(d, Math.max(this.controls.minDistance, this.camera.near * 4), this.controls.maxDistance);
    // (aimed beside the box, so the box sits in the middle of that strip)
    if (shiftPx) c.addScaledVector(right, -shiftPx * 2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) / f.H);
    this.camAnim = {
      fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(),
      toPos: c.clone().addScaledVector(dir, d), toTarget: c, t: 0, dur,
    };
    if (dur <= 0) { this.stepCamera(1); }
    return true;
  }

  stepCamera(dt) {
    const a = this.camAnim;
    if (!a) return;
    a.t = Math.min(1, a.t + dt / a.dur);
    const k = a.t * a.t * (3 - 2 * a.t);
    this.controls.target.lerpVectors(a.fromTarget, a.toTarget, k);
    this.camera.position.lerpVectors(a.fromPos, a.toPos, k);
    if (a.t >= 1) this.camAnim = null;
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.layoutChanged();
  }

  // ------------------------------------------------------------ actions

  makeActions() {
    const app = this;
    const st = this.state;
    return {
      setTool(t) {
        if (st.tool === t) return;
        st.tool = t;
        if (t !== 'fold') app.tools.clearSelection();
        const hints = {
          paint: 'Paint on either side of the sheet.',
          crease: 'Drag across the paper to draw a crease. Ends snap to corners, midpoints and crossings.',
          cut: 'Tap a crease segment to cut it, or drag along a crease to cut part of it. Cuts go through every layer.',
          fold: 'Grab the paper next to a crease and swing it over. Or tap a flap, then Valley / Mountain.',
          move: app.paper.pieceCount > 1
            ? 'Grab a cut-out piece to move it on its own.'
            : app.renderer.xr.isPresenting ? 'Grab the paper and move it.' : 'Drag to orbit, pinch or scroll to zoom, two fingers to pan.',
        };
        app.toast(hints[t]);
        app.notify();
      },
      setColor(c) {
        st.color = c;
        st.eraser = false;
        if (st.tool !== 'paint') this.setTool('paint');
        app.notify();
      },
      toggleEraser() { st.eraser = !st.eraser; app.notify(); },
      setBrush(mm) { st.brushMM = mm; app.notify(); },
      brush(dir) {
        let i = BRUSH_SIZES.findIndex((v) => v >= st.brushMM);
        if (i < 0) i = BRUSH_SIZES.length - 1;
        i = Math.max(0, Math.min(BRUSH_SIZES.length - 1, i + dir));
        st.brushMM = BRUSH_SIZES[i];
        app.notify();
      },
      toggleSnap() { st.snap = !st.snap; app.toast(st.snap ? 'Snapping on.' : 'Snapping off.'); app.notify(); },
      setLayerMode(m) {
        st.layerMode = m;
        app.tools.clearSelection();
        app.toast(m === 'all' ? 'Folds move every layer on that side.' : 'Folds move only the flap you grab.');
        app.notify();
      },
      valley() { app.tools.animateTo(Math.PI); },
      mountain() { app.tools.animateTo(-Math.PI); },
      flatten() { app.tools.animateTo(0); },
      // Live angle from the slider (degrees). commit=true finalizes it.
      setAngle(deg, commit) {
        const s = app.tools.session;
        if (!s) { if (commit) app.toast('In Fold mode, tap a flap next to a crease first.'); return; }
        app.tools.stopAnimation();
        app.tools.touchSession();
        app.paper.setFoldAngle(s, THREE.MathUtils.degToRad(deg));
        if (commit) {
          app.paper.finalizeFold(s, false);
          app.foldChanged(s, true);
        }
      },
      setSpace(space) { app.setSpace(space); },
      undo() {
        if (app.space === 'solids') { app.solids.undo(); return; }
        app.tools.finishAll();
        const e = app.history.stack.pop();
        if (!e) { app.toast('Nothing to undo.'); return; }
        app.tools.clearSelection();
        app.history.redoStack.push(app.history.inverse(e));
        app.applyRecord(e);
        app.toast('Undone.');
        app.geometryChanged();
      },
      redo() {
        if (app.space === 'solids') { app.solids.redo(); return; }
        app.tools.finishAll();
        const e = app.history.redoStack.pop();
        if (!e) { app.toast('Nothing to redo.'); return; }
        app.tools.clearSelection();
        app.history.stack.push(app.history.inverse(e));
        app.applyRecord(e);
        app.toast('Redone.');
        app.geometryChanged();
      },
      unfoldAll() {
        app.tools.finishAll();
        if (app.paper.isFlat()) { app.toast('The sheet is already flat.'); return; }
        app.tools.clearSelection();
        app.history.push({ type: 'geom', state: app.paper.serialize() });
        app.paper.unfoldAll();
        app.toast('Unfolded. Your creases are still there.');
        app.geometryChanged();
      },
      removeCreases() {
        app.tools.finishAll();
        if (app.paper.faces.length === 1) { app.toast('There are no creases yet.'); return; }
        app.tools.clearSelection();
        app.history.push({ type: 'geom', state: app.paper.serialize() });
        app.paper.reset(app.paper.W, app.paper.H);
        app.toast('Creases removed. Paint kept.');
        app.geometryChanged();
      },
      clearPaint() {
        const items = [];
        for (const side of ['front', 'back']) {
          app.paint.beginStroke(side);
          const sd = app.paint[side];
          app.paint.fill(side, sd.base);
          app.paint.stroke.rect = [0, 0, sd.canvas.width, sd.canvas.height];
          const rec = app.paint.endStroke();
          if (rec) items.push(rec);
        }
        app.history.push({ type: 'group', items });
        app.toast('Paint cleared on both sides.');
      },
      flip() {
        app.tools.finishAll();
        app.tools.clearSelection();
        app.paper.root.rotateY(Math.PI);
        if (app.state.onTable) app.restOnTable();
        app.toast('Flipped over.');
        app.notify();
      },
      resetPosition() { app.resetPosition(); app.toast('Back on the table.'); },
      recenter() {
        app.solids.carried = false;
        if (app.renderer.xr.isPresenting) app.recenterXR();
        else app.fitCamera();
      },
      resetView() { app.solids.carried = false; app.layoutTable(); app.fitCamera(); },
      draftSize(dw, dh) {
        st.draftW = THREE.MathUtils.clamp(st.draftW + dw, 5, 150);
        st.draftH = THREE.MathUtils.clamp(st.draftH + dh, 5, 150);
        app.notify();
      },
      newPaper(opts = {}) {
        app.tools.finishAll();
        const w = opts.widthCm ?? st.draftW;
        const h = opts.heightCm ?? st.draftH;
        if (opts.frontColor) st.frontColor = opts.frontColor;
        if (opts.backColor) st.backColor = opts.backColor;
        if (opts.detail) st.detail = opts.detail;
        st.widthCm = st.draftW = w;
        st.heightCm = st.draftH = h;
        app.tools.clearSelection();
        app.paint.create(w / 100, h / 100, st.frontColor, st.backColor, st.detail);
        app.paper.refreshTextures();
        app.paper.reset(w / 100, h / 100);
        app.history.clear();
        app.layoutTable();
        app.resetPosition();
        if (!app.renderer.xr.isPresenting) app.fitCamera();
        app.toast(`New ${w} × ${h} cm sheet.`);
        app.notify();
      },
      async enterXR(mode) { return app.enterXR(mode); },
      exitXR() { const s = app.renderer.xr.getSession(); if (s) s.end(); },
    };
  }

  // ------------------------------------------------------- screen input

  // Keep the view gestures from sticking. A touch whose end never arrives
  // (an interrupted gesture: a system swipe, a call, switching apps) would
  // otherwise stay counted as a finger on the screen, so the next pinch
  // counts three fingers and does nothing, and a single finger pinches
  // against a ghost. Any finger that starts a new gesture (the browser's
  // primary pointer) clears fingers that are no longer down.
  guardControls() {
    const c = this.controls, el = this.renderer.domElement;
    this.purgeControlPointers = (keep = null) => {
      const stale = c._pointers.filter((id) => id !== keep);
      if (!stale.length) return 0;
      for (const id of stale) { c._pointers.splice(c._pointers.indexOf(id), 1); delete c._pointerPositions[id]; }
      if (!c._pointers.length) {
        el.removeEventListener('pointermove', c._onPointerMove);
        el.removeEventListener('pointerup', c._onPointerUp);
        c.state = -1;
        c.dispatchEvent({ type: 'end' });
      }
      this.gestureRepairs = (this.gestureRepairs || 0) + stale.length;
      return stale.length;
    };
    // Three fingers down and one lifted: carry on with the two left.
    const resume = () => setTimeout(() => {
      if (c._pointers.length !== 2 || c.state !== -1) return;
      const id = c._pointers[0], p = c._pointerPositions[id];
      if (p) c._onTouchStart({ pointerId: id, pageX: p.x, pageY: p.y });
    }, 0);
    el.addEventListener('pointerup', resume);
    el.addEventListener('pointercancel', resume);
  }

  initScreenInput() {
    const el = this.renderer.domElement;
    // A long-press or a drag by touch must not open the system menu or start
    // a text selection over the canvas, the toolbars, labels or hints. Text
    // fields (and the Help text) keep both; a mouse right-click off the
    // canvas keeps the browser menu.
    const editable = (t) => {
      const e = t && (t.nodeType === 1 ? t : t.parentElement);
      return !!(e && e.closest('input, textarea, select, [contenteditable="true"], .sheet.help'));
    };
    let lastPointer = 'mouse';
    document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; }, true);
    document.addEventListener('contextmenu', (e) => {
      if ((lastPointer !== 'mouse' || e.target === el) && !editable(e.target)) e.preventDefault();
    }, true);
    document.addEventListener('selectstart', (e) => { if (!editable(e.target)) e.preventDefault(); }, true);
    const ndc = new THREE.Vector2();
    const rc = new THREE.Raycaster();
    const ptr = {
      id: 'screen', kind: 'screen', ray: new THREE.Ray(),
      pick: () => this.pickActive(ptr.ray),
      onPlane: (plane) => ptr.ray.intersectPlane(plane, new THREE.Vector3()),
    };
    this.screenPtr = ptr;
    let active = null, activeAt = 0;
    // Every finger or button down on the canvas, a tap candidate, and
    // whether a pinch (two fingers) or a wheel zoom is going on.
    const downs = new Map();
    let multi = false, tapCand = null;
    this.lastWheel = 0;
    el.addEventListener('wheel', () => { this.lastWheel = performance.now(); tapCand = null; }, { passive: true, capture: true });
    const setRay = (e) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      rc.setFromCamera(ndc, this.camera);
      ptr.ray.copy(rc.ray);
      ptr.shift = !!e.shiftKey;
      ptr.alt = !!e.altKey;
    };
    // Forget every finger and any action they started (used when a gesture
    // may have been interrupted, and by Arrange as a way out).
    this.resetGestures = () => {
      if (active !== null) { try { this.activeTools.cancel(ptr); } catch { /* ignore */ } try { el.releasePointerCapture(active); } catch { /* ignore */ } }
      active = null; downs.clear(); multi = false; tapCand = null;
      this.purgeControlPointers?.();
    };
    const onHide = () => { if (document.hidden) this.resetGestures(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', () => this.resetGestures());
    el.addEventListener('pointerdown', (e) => {
      if (this.renderer.xr.isPresenting || this.forwarding) return;
      // A new gesture (the first finger, as the browser counts them): any
      // finger still on record lost its lift event.
      if (e.isPrimary) {
        for (const id of [...downs.keys()]) if (id !== e.pointerId) { downs.delete(id); this.gestureRepairs = (this.gestureRepairs || 0) + 1; }
        if (active !== null && active !== e.pointerId) { try { this.activeTools.cancel(ptr); } catch { /* ignore */ } active = null; }
        this.purgeControlPointers?.(null);
      }
      downs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      if (downs.size >= 2) {
        // Two fingers: zoom (or pan). Modeling and selection pause until
        // every finger is lifted, and lifting them never places or selects.
        multi = true;
        tapCand = null;
        if (active !== null) {
          const id = active, first = downs.get(id);
          this.activeTools.cancel(ptr);
          active = null;
          try { el.releasePointerCapture(id); } catch { /* ignore */ }
          // Hand the first finger to the view controls so the pinch zooms.
          if (first && this.space === 'solids') {
            this.forwarding = true;
            try { el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: id, pointerType: first.type, clientX: first.x, clientY: first.y, isPrimary: true, bubbles: true, button: 0, buttons: 1 })); } finally { this.forwarding = false; }
          }
        }
        return;
      }
      multi = false;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      tapCand = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), free: true };
      setRay(e);
      if (this.activeTools.down(ptr)) {
        tapCand.free = false;
        active = e.pointerId;
        activeAt = performance.now();
        try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.stopImmediatePropagation();
        this.hoverCursor.visible = false;
      }
    });
    el.addEventListener('pointermove', (e) => {
      const d = downs.get(e.pointerId);
      if (d) { d.x = e.clientX; d.y = e.clientY; }
      if (e.pointerId === active) {
        setRay(e);
        this.activeTools.move(ptr);
        e.stopImmediatePropagation();
        return;
      }
      if (e.pointerType === 'mouse' && active === null) {
        setRay(e);
        this.updateHoverCursor(ptr);
      }
    });
    const end = (e) => {
      if (e.pointerId !== active) return;
      setRay(e);
      this.activeTools.up(ptr);
      active = null;
      e.stopImmediatePropagation();
    };
    // A tap: one finger or button, down and up in place, no zoom around it.
    el.addEventListener('pointerup', (e) => {
      if (this.forwarding) return;
      const c = tapCand;
      downs.delete(e.pointerId);
      if (!downs.size) multi = false;
      if (!c || c.id !== e.pointerId) return;
      tapCand = null;
      if (!c.free || multi || this.space !== 'solids' || this.renderer.xr.isPresenting) return;
      if (Math.hypot(e.clientX - c.x, e.clientY - c.y) > 8 || performance.now() - c.t > 700) return;
      if (performance.now() - this.lastWheel < 300) return;
      setRay(e);
      this.solids.tap(ptr);
    }, true);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', (e) => {
      downs.delete(e.pointerId);
      if (!downs.size) multi = false;
      if (tapCand && tapCand.id === e.pointerId) tapCand = null;
      if (e.pointerId !== active) return;
      this.activeTools.cancel(ptr);
      active = null;
    });
    el.addEventListener('pointerleave', () => { this.hoverCursor.visible = false; this.activeTools.hover?.(null, null); });
    // A second finger that lands off the canvas (on a toolbar at the edge of a
    // phone screen) while one finger is moving something: that gesture is
    // dropped as well (nothing is edited) and the view has the first finger.
    document.addEventListener('pointerdown', (e) => {
      if (e.target === el || e.pointerType !== 'touch' || active === null || this.forwarding) return;
      const id = active, first = downs.get(id);
      if (!first || first.type !== 'touch') return;
      try { this.activeTools.cancel(ptr); } catch { /* ignore */ }
      active = null;
      multi = true;
      tapCand = null;
      try { el.releasePointerCapture(id); } catch { /* ignore */ }
      if (this.space === 'solids') {
        this.forwarding = true;
        try { el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: id, pointerType: first.type, clientX: first.x, clientY: first.y, isPrimary: true, bubbles: true, button: 0, buttons: 1 })); } finally { this.forwarding = false; }
      }
    }, true);

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && ((k === 'z' && e.shiftKey) || k === 'y')) { e.preventDefault(); this.actions.redo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); this.actions.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); this.solidsUI?.saveProject(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); this.solidsUI?.openGallery(); return; }
      if ((e.ctrlKey || e.metaKey) && e.altKey && k === 'n') { e.preventDefault(); this.solidsUI?.newProject(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.space === 'solids') {
        if (k === 'escape') { if (!this.solids.cancelPlacing() && this.solids.state.mtool) this.solids.setModeTool(this.solids.state.mtool); return; }
        if (k === '1') { this.solids.startPlacing('shape'); return; }
        if (k === '2') { this.solids.startPlacing('solid'); return; }
        if (k === 'f') this.solids.fitAll();
        else if (k === '.') this.solids.focusSelected();
        else if (k === '0' || k === 'home') this.solids.resetView();
        else if (k === 'u') this.solids.topUnfold();
        else if (k === 'r') this.solids.topRefold();
        else if ((k === '[' || k === ']') && !this.solids.tools.isBusy()) {
          // [ and ] step a Mirror or Cut & Join preview to the previous or
          // next matching position about its face.
          const d = k === ']' ? 1 : -1;
          if (this.solids.mirrorStep?.(d) || this.solids.palmStep?.(d)) e.preventDefault();
        }
        else if (k.startsWith('arrow') && !this.solids.tools.isBusy()) {
          // Arrow keys turn the view in every tool.
          e.preventDefault();
          if (k === 'arrowleft' || k === 'arrowright') this.solids.stepView('up', k === 'arrowleft' ? -15 : 15);
          else this.solids.stepView('tip', k === 'arrowup' ? -15 : 15);
        }
        return;
      }
      if (k === '0' || k === 'home') { this.nav.resetView(); return; }
      const map = { 1: 'paint', 2: 'crease', 3: 'cut', 4: 'fold', 5: 'move', p: 'paint', c: 'crease', x: 'cut', f: 'fold', m: 'move' };
      if (map[k]) this.actions.setTool(map[k]);
      else if (k === 'e') this.actions.toggleEraser();
      else if (k === '[') this.actions.brush(-1);
      else if (k === ']') this.actions.brush(1);
    });
  }

  updateHoverCursor(ptr) {
    const c = this.hoverCursor;
    const hit = this.space === 'paper' && this.state.tool === 'move' ? null : ptr.pick();
    this.activeTools.hover?.(ptr, hit);
    c.visible = !!hit;
    if (!hit) return;
    let n;
    if (hit.normal) n = hit.normal.clone();
    else {
      n = new THREE.Vector3().setFromMatrixColumn(hit.face.group.matrixWorld, 2).normalize();
      if (hit.side === 'back') n.negate();
    }
    c.position.copy(hit.point).addScaledVector(n, 0.0006);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    const r = this.space === 'solids' ? this.cursorRadius()
      : this.state.tool === 'paint' ? Math.max(0.001, this.state.brushMM / 2000) : Math.max(0.002, this.paper.size * 0.008);
    c.scale.setScalar(r);
    c.material.color.set(this.space === 'paper' && this.state.tool === 'paint' && !this.state.eraser ? this.state.color : '#1d1f2b');
  }

  // ----------------------------------------------------------------- XR

  initXR() {
    this.xrSupport = { vr: false, ar: false };
    const r = this.renderer;
    r.xr.addEventListener('sessionstart', () => {
      this.needRecenter = true;
      this.placement.updateVisibility();
      this.handTools.updateVisibility();
      this.panel.mesh.visible = true;
      this.hoverCursor.visible = false;
      this.savedView = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
      const ar = this.state.xr === 'immersive-ar';
      this.env.visible = !ar;
      this.applySurfaceStyle();
      this.environments.applyBackground();
      this.panel.invalidate();
      this.notify();
    });
    r.xr.addEventListener('sessionend', () => {
      this.state.xr = null;
      this.panel.mesh.visible = false;
      this.env.visible = true;
      this.environments.applyBackground();
      this.environments.align(new THREE.Vector3(0, 0, 0.5), 0);
      this.workspace.position.set(0, 0, 0);
      this.workspace.rotation.set(0, 0, 0);
      this.tableTop = TABLE_TOP;
      this.placement.panelCustom = false;
      this.placement.used = 'standing';
      this.placement.updateVisibility();
      this.handTools.updateVisibility();
      this.layoutTable();
      if (this.state.onTable) this.resetPosition();
      this.onResize();
      if (this.savedView) {
        this.camera.position.copy(this.savedView.pos);
        this.controls.target.copy(this.savedView.target);
        this.controls.update();
      }
      this.notify();
    });
    if (navigator.xr && navigator.xr.isSessionSupported) {
      navigator.xr.isSessionSupported('immersive-vr').then((ok) => { this.xrSupport.vr = ok; this.notify(); }).catch(() => {});
      navigator.xr.isSessionSupported('immersive-ar').then((ok) => { this.xrSupport.ar = ok; this.notify(); }).catch(() => {});
    }
  }

  async enterXR(mode) {
    if (!navigator.xr) {
      this.toast('WebXR is not available in this browser. Open the link in the Meta Quest Browser (or another WebXR browser).', 5000);
      return;
    }
    if (this.renderer.xr.isPresenting) return;
    try {
      const session = await navigator.xr.requestSession(mode, {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
      });
      this.state.xr = mode;
      await this.renderer.xr.setSession(session);
    } catch (err) {
      console.error(err);
      this.state.xr = null;
      const blocked = err && (err.name === 'SecurityError' || err.name === 'NotAllowedError');
      this.toast(blocked
        ? 'This page is embedded where VR is blocked. Open the app link directly in the Meta Quest Browser.'
        : `Could not start ${mode === 'immersive-ar' ? 'AR' : 'VR'}: ${err.message || err}`, 6000);
    }
  }

  recenterXR() { this.placement.placeInFront(); }

  // ----------------------------------------------------------- frame

  // Frame-rate watch. When frames stay slow (a large model on a phone) the
  // picture is made cheaper in two steps: no shadows, then a lower pixel
  // ratio; both come back when the frames are quick again. Info shows it.
  watchFrames(raw) {
    const p = this.perf || (this.perf = { ema: 0.016, slow: 0, fast: 0, level: 0, frames: 0, t0: performance.now(), fps: 0 });
    if (raw <= 0 || raw > 1) return;
    // (a single long frame among quick ones, such as a shader being built or a
    // texture sent, is a pause, not slowness: it changes nothing here)
    if (raw > 0.2 && p.ema < 0.03) { p.pauses = (p.pauses || 0) + 1; return; }
    p.ema = p.ema * 0.9 + raw * 0.1;
    p.frames++;
    const now = performance.now();
    if (now - p.t0 > 1000) { p.fps = Math.round(p.frames * 1000 / (now - p.t0)); p.frames = 0; p.t0 = now; }
    if (p.ema > 0.04) { p.fast = 0; if (++p.slow >= 15 && p.level < 2) { p.slow = 0; this.setQuality(p.level + 1); } }
    else if (p.ema < 0.022) { p.slow = 0; if (++p.fast >= 240 && p.level > 0) { p.fast = 0; this.setQuality(p.level - 1); } }
    else { p.slow = 0; p.fast = 0; }
  }

  setQuality(level) {
    const p = this.perf;
    p.level = level;
    p.ema = 0.03; // judge the new setting afresh
    this.renderer.shadowMap.enabled = level === 0;
    this.sun.castShadow = level === 0;
    this.scene.traverse((o) => { if (o.material) { for (const m of [].concat(o.material)) m.needsUpdate = true; } });
    this.renderer.setPixelRatio(level >= 2 ? Math.min(window.devicePixelRatio, 1.25) : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.notify?.();
  }

  // Orbiting below the table: the camera may go under an object on the
  // table (no need to lift it) but stays above the floor: the lowest it can
  // swing to depends on how far it is from the point it turns about.
  floorLimit() {
    const c = this.controls, t = c.target;
    const d = this.camera.position.distanceTo(t);
    if (!(d > 1e-6)) return;
    const floor = (this.env?.position?.y || 0) + 0.06;
    const cosMax = THREE.MathUtils.clamp((floor - t.y) / d, -1, 1);
    // (on the paper sheet the view stays above the table)
    c.maxPolarAngle = this.space === 'solids' ? Math.min(Math.PI * 0.94, Math.acos(cosMax)) : Math.PI * 0.49;
  }

  // Looking from below the tabletop: the tabletop, the cutting mat and the
  // legs fade so the underside of what rests on them shows. Above it again,
  // they come back. (Nothing moves: the object stays where it is.)
  underView(dt) {
    if (!this.surface || !this.tableTopMesh) return;
    this.surface.updateWorldMatrix(true, false);
    const top = new THREE.Vector3(0, 0, 0).applyMatrix4(this.surface.matrixWorld).y;
    const below = this.camera.position.y < top - 0.002 && this.space === 'solids';
    const want = below ? 0.16 : 1;
    const cur = this.underFade ?? 1;
    const next = Math.abs(want - cur) < 0.01 ? want : cur + (want - cur) * Math.min(1, dt * 10);
    if (next === cur && (this.underFadeSet ?? 1) === next) return;
    this.underFade = next;
    this.underFadeSet = next;
    this.underneath = below;
    const mats = [this.wood, this.mat?.material, this.legMat].filter(Boolean);
    for (const m of mats) {
      const see = next < 0.999;
      if (m.transparent !== see) { m.transparent = see; m.needsUpdate = true; }
      m.opacity = next;
      m.depthWrite = !see;
    }
    if (this.tableTopMesh) this.tableTopMesh.castShadow = next >= 0.999;
  }

  tick() {
    const raw = this.clock.getDelta();
    const dt = Math.min(0.05, raw);
    // Animations follow the clock, not the frame count: on a slow frame rate
    // they take a few big steps rather than many small ones.
    this.animDt = Math.min(0.25, raw);
    const xr = this.renderer.xr.isPresenting;
    if (!xr) this.watchFrames(raw);
    if (xr && this.needRecenter) {
      const p = this.viewerPosition();
      if (p.lengthSq() > 0) {
        this.needRecenter = false;
        this.recenterXR();
        this.faceTheView();
      }
    }
    if (xr) this.xrInput.update();
    else { this.stepCamera(dt); this.floorLimit(); this.controls.update(); this.underView(raw); }
    this.activeTools.update(dt);
    this.panel.update();
    this.paint.flush();
    this.renderer.render(this.scene, this.camera);
  }
}

// A self-healing cutting mat with a 1 cm grid and 5 cm major lines.
function makeMatTexture(wM, hM, S = THEMES[DEFAULT_THEME].mat) {
  const pxPerCm = 16;
  const wc = Math.round(wM * 100), hc = Math.round(hM * 100);
  const c = document.createElement('canvas');
  c.width = Math.min(2048, wc * pxPerCm);
  c.height = Math.min(2048, hc * pxPerCm);
  const sx = c.width / wc, sy = c.height / hc;
  const g = c.getContext('2d');
  g.fillStyle = S.base;
  g.fillRect(0, 0, c.width, c.height);
  const major = `rgba(${S.line}, ${S.major})`, minor = `rgba(${S.line}, ${S.minor})`;
  for (let i = 0; i <= wc; i++) {
    g.strokeStyle = i % 5 === 0 ? major : minor;
    g.lineWidth = i % 5 === 0 ? 2 : 1;
    g.beginPath(); g.moveTo(i * sx, 0); g.lineTo(i * sx, c.height); g.stroke();
  }
  for (let j = 0; j <= hc; j++) {
    g.strokeStyle = j % 5 === 0 ? major : minor;
    g.lineWidth = j % 5 === 0 ? 2 : 1;
    g.beginPath(); g.moveTo(0, j * sy); g.lineTo(c.width, j * sy); g.stroke();
  }
  g.fillStyle = `rgba(${S.line}, ${Math.min(1, S.major + 0.05)})`;
  g.font = `${Math.round(sx * 0.7)}px sans-serif`;
  for (let i = 5; i < wc; i += 5) g.fillText(String(i), i * sx + 3, sy * 0.9);
  g.strokeStyle = `rgba(${S.diag}, 0.5)`;
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, c.height); g.lineTo(c.width, 0); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------- start-up
// The page shows its loading screen (index.html) until the scene is ready.
// A page from another version than these scripts (a tab reopened from the
// browser's cache) is brought up to date first, once per visit.
window.__pfsJS = BUILD.version;

function refreshAndReload() {
  const urls = [location.href.split('#')[0]];
  try { for (const e of performance.getEntriesByType('resource')) if (e.name.startsWith(location.origin) && /\.(js|json|css)(\?|$)/.test(e.name)) urls.push(e.name); } catch { /* ignore */ }
  const all = Promise.all(urls.map((u) => fetch(u, { cache: 'reload', credentials: 'same-origin' }).catch(() => null)));
  Promise.race([all, new Promise((r) => setTimeout(r, 8000))]).then(() => location.reload());
}

function onceThisVisit(key) {
  try { if (sessionStorage.getItem(key)) return false; sessionStorage.setItem(key, '1'); return true; } catch { return false; }
}

function startApp() {
  const boot = window.__pfsBoot;
  const page = document.querySelector('meta[name="pfs-build"]')?.content || '';
  if (page !== BUILD.version && onceThisVisit(`pfs.boot.skew:${page}>${BUILD.version}`)) {
    if (boot && boot.retry) boot.retry('update');
    else refreshAndReload();
    return;
  }
  try {
    window.app = new App();
  } catch (err) {
    console.error(err);
    if (boot && boot.fail) { boot.fail('start', err); return; }
    // (a page without the loading screen) say so over whatever was built
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:24px;background:#e4e0d6;color:#2a2c3c;font:15px system-ui,sans-serif;text-align:center';
    box.innerHTML = '<div><p style="margin:0 0 14px">Paper Fold Studio could not start. Tap Retry to load it again. Your saved projects are kept.</p><button type="button" style="min-height:44px;padding:0 22px;border:0;border-radius:12px;background:#181c38;color:#f6f3ea;font:inherit;font-weight:700">Retry</button></div>';
    box.querySelector('button').addEventListener('click', refreshAndReload);
    document.body.appendChild(box);
    return;
  }
  // The regular start: an empty table (or what was there). A test scene can
  // be asked for by the address: ?preset=joined (see ☰ → Presets).
  try {
    const q = new URLSearchParams(location.search);
    const ws = window.app.solids;
    // (a preview build may name its own start scene: <meta name="pfs-start">)
    const start = q.get('preset') || document.querySelector('meta[name="pfs-start"]')?.content || '';
    if (start && ws && ws.comp.isEmpty() && ws.loadPreset) ws.loadPreset(start, { startup: true });
  } catch (err) { console.error(err); }
  // Revealed once the first frames of the scene are drawn.
  let n = 0;
  const frame = () => { if (++n >= 2) { if (boot && boot.done) boot.done(); } else requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
}

startApp();
