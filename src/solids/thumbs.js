import * as THREE from 'three';
import { Composition } from './composition.js';
import { Shell } from './shell.js';
import { modelParts } from './export3d.js';
import { PAPER_WHITE } from '../themes.js';

// Gallery thumbnails: every project drawn the same way, in a small Studio
// set of its own (the plain studio floor and its light), whatever the
// scenery in the workspace. The model is shown whole in its assembled
// (folded) form, from a three-quarter view above the front right, with its
// artwork. A project saved flat is shown folded when its net can fold.
//
// The set has its own small renderer (made once, kept for the visit), so
// the workspace's view, camera and scenery are never touched.

export const THUMB_V = 2;           // thumbnails made this way
const TW = 320, TH = 240;           // pixels (the card is 4:3)
const AZ = 35 * Math.PI / 180;      // to the right of the front
const EL = 26 * Math.PI / 180;      // above the floor
const FOV = 30;

let rig = null;

function makeRig() {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(TW, TH, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e4e0d6');
  scene.add(new THREE.HemisphereLight('#fffaf0', '#8c8476', 1.5));
  const key = new THREE.DirectionalLight('#ffffff', 1.9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.01;
  scene.add(key, key.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: '#d6d0c3', roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(FOV, TW / TH, 0.001, 100);
  const r = { canvas, renderer, scene, key, floor, camera, lost: false };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); r.lost = true; });
  return r;
}

function getRig() {
  if (rig && (rig.lost || rig.renderer.getContext().isContextLost())) { try { rig.renderer.dispose(); } catch { /* gone */ } rig = null; }
  if (!rig) rig = makeRig();
  return rig;
}

// The composition and shell of saved project data, built apart from the
// workspace.
export function modelFromData(data) {
  const comp = new Composition();
  comp.restore(data.comp);
  const shell = new Shell();
  shell.build(comp);
  shell.restore(data.shell);
  return { comp, shell };
}

// The thumbnail (a JPEG data URL) of a model: `ws` lends its artwork
// painters; comp and shell are the workspace's own or built from data.
export function studioThumb(ws, comp, shell, opts = {}) {
  if (typeof document === 'undefined' || !shell || !shell.panels.length) return null;
  const R = getRig();
  const W = Object.getPrototypeOf(ws);
  const group = new THREE.Group();
  const trash = [];
  try {
    // Each panel's colour, as in the 3D model export.
    const colour = new Map();
    for (const part of modelParts(shell, comp, { pose: 'assembled' })) for (const pn of part.panels) colour.set(pn.no, part.color);
    const edgeMat = new THREE.LineBasicMaterial({ color: '#3a3328', transparent: true, opacity: 0.45 });
    trash.push(edgeMat);
    const mats = new Map();
    const lit = { comp, shell };
    const box = new THREE.Box3();
    for (const P of shell.panels) {
      const verts = P.verts;
      for (const v of verts) box.expandByPoint(v);
      // the face: triangulated in its own plane (faces can be concave)
      const n = P.normal.clone().normalize();
      const ux = verts[1].clone().sub(verts[0]).normalize();
      const vy = new THREE.Vector3().crossVectors(n, ux).normalize();
      const flat = verts.map((v) => new THREE.Vector2(v.clone().sub(verts[0]).dot(ux), v.clone().sub(verts[0]).dot(vy)));
      const tris = THREE.ShapeUtils.triangulateShape(flat, []);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts.flatMap((v) => [v.x, v.y, v.z]), 3));
      g.setIndex(tris.flat());
      g.computeVertexNormals();
      const c = colour.get(P.no) || PAPER_WHITE[0];
      if (!mats.has(c)) { const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }); mats.set(c, m); trash.push(m); }
      const mesh = new THREE.Mesh(g, mats.get(c));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      trash.push(g);
      const eg = new THREE.BufferGeometry();
      const ep = [];
      verts.forEach((v, i) => { const w = verts[(i + 1) % verts.length]; ep.push(v.x, v.y, v.z, w.x, w.y, w.z); });
      eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3));
      group.add(new THREE.LineSegments(eg, edgeMat));
      trash.push(eg);
      // its artwork
      const a = comp.art && comp.art.get(P.id);
      if (a && W.artEmpty && !W.artEmpty(a) && W.artFace && W.artCanvasOf && W.artOverlay) {
        try {
          const f = W.artFace.call(lit, P.id);
          if (f) {
            const tex = new THREE.CanvasTexture(W.artCanvasOf.call(ws, a, f.frame));
            tex.colorSpace = THREE.SRGBColorSpace;
            trash.push(tex);
            // the outer side only: the inner one would show through at the
            // edges of faces turned away
            for (const o of W.artOverlay.call(ws, f.frame, verts, P.normal, tex, (shell.edgeLen || 0.12) * 0.0016)) {
              trash.push(o.geometry, o.material);
              if (o.material.side === THREE.BackSide) continue;
              o.material.polygonOffsetFactor = -1; o.material.polygonOffsetUnits = -1;
              group.add(o);
            }
          }
        } catch { /* the face is drawn without its artwork */ }
      }
    }
    if (box.isEmpty()) return null;
    // Stand it on the floor, centred.
    const c = box.getCenter(new THREE.Vector3());
    group.position.set(-c.x, -box.min.y, -c.z);
    const size = box.getSize(new THREE.Vector3());
    const rad = Math.max(1e-3, size.length() / 2);
    const mid = new THREE.Vector3(0, size.y / 2, 0);
    R.scene.add(group);
    // Light and floor to the model's size.
    const k = R.key;
    k.position.set(rad * 1.6, rad * 4.2, rad * 2.2);
    k.target.position.set(0, 0, 0);
    const sc = k.shadow.camera;
    sc.left = sc.bottom = -rad * 2.2; sc.right = sc.top = rad * 2.2;
    sc.near = rad * 0.5; sc.far = rad * 10;
    sc.updateProjectionMatrix();
    R.floor.scale.set(rad * 60, rad * 60, 1);
    // Frame it: three-quarter view, the whole model with a small margin.
    const dir = new THREE.Vector3(Math.sin(AZ) * Math.cos(EL), Math.sin(EL), Math.cos(AZ) * Math.cos(EL));
    const cam = R.camera;
    let dist = rad / Math.sin((FOV / 2) * Math.PI / 180);
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x - c.x, y - box.min.y, z - c.z));
    const aim = mid.clone();
    for (let it = 0; it < 4; it++) {
      cam.near = dist / 50; cam.far = dist * 20;
      cam.position.copy(aim).addScaledVector(dir, dist);
      cam.lookAt(aim);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of corners) { const q = p.clone().project(cam); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
      // centre what is seen, then fit it to 84% of the frame
      const sx = (x0 + x1) / 2, sy = (y0 + y1) / 2;
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      const halfH = Math.tan((FOV / 2) * Math.PI / 180) * dist, halfW = halfH * cam.aspect;
      aim.addScaledVector(right, sx * halfW).addScaledVector(up, sy * halfH);
      const fill = Math.max((x1 - x0) / 2, (y1 - y0) / 2);
      dist *= fill / 0.84;
    }
    cam.near = dist / 50; cam.far = dist * 20;
    cam.position.copy(aim).addScaledVector(dir, dist);
    cam.lookAt(aim);
    cam.updateProjectionMatrix();
    // (pixelRatio 2: a sharper picture, for Export's preview)
    if (opts.pixelRatio && opts.pixelRatio !== 1) R.renderer.setPixelRatio(opts.pixelRatio);
    R.renderer.render(R.scene, cam);
    return R.canvas.toDataURL('image/jpeg', opts.pixelRatio && opts.pixelRatio !== 1 ? 0.88 : 0.82);
  } catch (err) {
    console.warn('thumbnail', err);
    return null;
  } finally {
    if (opts.pixelRatio && opts.pixelRatio !== 1) R.renderer.setPixelRatio(1);
    R.scene.remove(group);
    for (const t of trash) {
      t.dispose && t.dispose();
      if (t.isTexture && t.image && t.image.getContext) { t.image.width = 0; t.image.height = 0; }
    }
  }
}

// The thumbnail of saved project data (null if it cannot be built).
export function studioThumbOf(ws, data) {
  try {
    const { comp, shell } = modelFromData(data);
    return studioThumb(ws, comp, shell);
  } catch (err) {
    console.warn('thumbnail', err);
    return null;
  }
}
