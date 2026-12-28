// Presets: test scenes, each in a new workspace (☰ → Presets, or the
// address: ?preset=joined). Each sets the tool it is for and says in Info
// what to try. Nothing here changes how the tools work.

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';

const W = SolidsWorkspace.prototype;
const E = 0.12;

const square = (x, z) => [new THREE.Vector3(x, 0, z), new THREE.Vector3(x + E, 0, z), new THREE.Vector3(x + E, 0, z + E), new THREE.Vector3(x, 0, z + E)];
const cubeAt = (ws, x, z = 0) => ws.addSolidPieces('cube', ws.solidFacesFor('cube', E, new THREE.Vector3(x, E / 2, z), new THREE.Quaternion()));

export const PRESETS = [
  {
    key: 'joined', name: 'Two joined cubes',
    tip: 'Edit and Recess on a joined assembly',
    build(ws) { cubeAt(ws, -E / 2); cubeAt(ws, E / 2); },
    tool: 'modify',
    say: 'Two joined cubes: turn the leaf on, then pull an outer corner. Edit is on; the leaf at the left switches it to Edit with folds. Then choose Recess and push or pull the end face. The cubes stay joined and the net follows; Undo restores each step. Cut & Join splits them, with both mating faces whole.',
  },
  {
    key: 'face', name: 'Face deletion (one cube)',
    tip: 'Delete one face, leaving an opening',
    build(ws) { cubeAt(ws, 0); },
    tool: 'remove',
    say: 'One cube: turn the pentagon on, tap a face, then tap it again to leave an opening. Delete is on; with the pentagon at the left on, the face you tap turns green and the second tap takes it and its net panel away. The other faces stay in place. Undo brings it back.',
  },
  {
    key: 'merge', name: 'Merge and Texture (one cube)',
    tip: 'Merge side faces into one piece, then lay a print across them',
    build(ws) { cubeAt(ws, 0); },
    tool: 'cut',
    dir: [0.62, 0.5, 0.95],
    say: 'One cube for Merge and Texture. Cut & Join is on: tap the round Merge switch at the left, then tap the edge between two side faces, and the next edge along, to make one piece. Then choose Texture (above Brush), Piece and the flower, tap the piece, drag, pinch or twist it, and tap empty space to place it. 2D lays the piece out flat; the round control then tries other layouts; 3D folds it back.',
  },
  {
    key: 'hinge', name: 'Hinge choice (cube net)',
    tip: 'Tap near the lit hinge you want',
    build(ws) {
      for (const [x, z] of [[0, -E], [0, 0], [0, E], [0, 2 * E], [-E, 0], [E, 0]]) ws.comp.addPiece(4, square(x - E / 2, z - E));
    },
    tool: 'fold',
    say: 'A cube net: tap an arm to fold it; tap the middle square, then near the lit hinge you want. The round control at the left is set to Fold (toward 3D). Tap it for Unfold and tap a folded panel to lay it flat. A drag still swings a panel to any angle.',
  },
  {
    key: 'move', name: 'Slide, turn and lift (one object)',
    tip: 'Move with the swirl on, then off',
    build(ws) { ws.addSolidPieces('cube', ws.solidFacesFor('cube', E, new THREE.Vector3(0, E / 2, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4))); },
    tool: 'move',
    say: 'One cube: Move is on with the swirl on: drag the cube to turn it, and drag the swirl up to lift it. Turn the swirl off to slide the cube along the table. Each drag is one Undo step.',
  },
  {
    key: 'recess', name: 'Recess samples',
    tip: 'A truncated cube, a bevelled cube, a pocket box and a cube',
    run(ws, startup) { ws.recessSamples({ startup }); },
  },
];

W.loadPreset = function (key, { startup = false } = {}) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) { this.app.toast(`No preset named ${key}.`); return; }
  if (p.run) { p.run(this, startup); return; }
  const before = this.snapshot();
  this.rebuildKeep(() => p.build(this), { defaultNet: true });
  if (startup) { this.history = []; this.future = []; } else this.pushHistory(before);
  const frame = (dur) => {
    const box = this.sceneWorldBox?.();
    if (box && this.app.fitBox && !this.app.renderer?.xr?.isPresenting) this.app.fitBox(box, { dur, rails: true });
    else this.fitScene?.({ dur });
  };
  // (a preset may look from its own side: the camera turned there first)
  if (p.dir && this.app.camera && this.app.controls) {
    const t = this.app.controls.target, cam = this.app.camera;
    cam.position.copy(t).add(new THREE.Vector3(...p.dir).normalize().multiplyScalar(Math.max(0.2, cam.position.distanceTo(t))));
    cam.lookAt(t);
  }
  frame(startup ? 0 : 0.45);
  if (startup && typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(() => requestAnimationFrame(() => { this.app.layoutTable?.(); frame(0); }));
  if (p.tool && this.state.mtool !== p.tool) this.setModeTool(p.tool);
  this.note ? this.note(p.say) : this.app.toast(p.say, 9000);
  this.app.notify?.();
};
