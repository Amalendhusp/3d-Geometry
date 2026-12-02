// Alternate for custom forms. A net built by hand (or extended) remembers
// only its flat shape, so Alternate could only recognise the six standard
// solids. When the net folds into a verified closed form (every seam meets,
// no faces pass through each other, it closes outside out: the same check
// as the 3D preview), that folded form becomes what the net remembers (its
// faces, their identities and connections unchanged; nothing moves on
// screen), and Alternate searches other nets of it. All of it is one Undo
// step. Info then tells apart "no verified folded form" from "no other net
// found within the search limit".

import * as THREE from 'three';
import { SolidsWorkspace } from './workspace.js';
import { rigidFrom } from './pieces.js';

const W = SolidsWorkspace.prototype;

// Make the verified folded form the remembered one. Returns null when done, else the reason.
W.adoptFoldedRest = function (comp) {
  if (!this.restFlat(comp)) return null;
  const f = this.previewFolded(comp);
  if (!f.ok || f.open || !f.groups || f.groups.length !== 1) return f.reason || 'it does not close into one form';
  const folded = new Map(f.groups[0].map((q) => [q.id, q.verts]));
  if (!comp.every((p) => folded.has(p.id))) return 'some faces have no folded place';
  const Ms = new Map();
  for (const p of comp) {
    const fv = folded.get(p.id);
    Ms.set(p.id, p.M.clone().multiply(rigidFrom(fv.slice(0, 3), p.verts.slice(0, 3))));
  }
  this.rebuildKeep((st) => {
    for (const p of comp) {
      const pc = this.comp.piece(p.solidId);
      if (pc) pc.verts = folded.get(p.id).map((v) => v.clone());
      st.M.set(p.id, Ms.get(p.id));
    }
  });
  return null;
};

const alt0 = W.alternateNet;
W.alternateNet = function (opts = {}) {
  const S0 = this.snapshot();
  const hist = this.history.length;
  const why = new Map();
  let adopted = 0;
  for (const comp of this.shell.pieces()) {
    if (comp.length < 3 || !this.restFlat(comp)) continue;
    const ids = comp.map((p) => p.id);
    const r = this.adoptFoldedRest(comp);
    if (r) why.set(ids.join(','), r); else adopted++;
  }
  this.altNoForm = why;
  const out = alt0.call(this, opts);
  if (this.history.length > hist) this.history[this.history.length - 1] = S0;   // one Undo step back to before
  else if (adopted) { this.restoreSnapshot(S0); }
  this.altNoForm = null;
  return out;
};

// Clearer reasons in the rows (and so in Info → Last Alternate).
const find0 = W.findAlternate;
W.findAlternate = function (comp, opts = {}) {
  const r = find0.call(this, comp, opts);
  if (!r.error) return r;
  const key = comp.map((p) => p.id).join(',');
  const noForm = this.altNoForm && this.altNoForm.get(key);
  if (noForm || /does not fold into a known solid/.test(r.error)) {
    const why = noForm || 'its net does not fold into a closed form';
    return { error: `No verified folded form: ${why}. Alternate needs the form the net closes into; fold it closed (Refold) and check Info → Last Refold. Your layout stays as it is.`, short: `no verified folded form (${why})` };
  }
  if (/No other overlap-free layout/.test(r.error)) return { error: r.error.replace('No other overlap-free layout', 'No other overlap-free net found within the search limit'), short: 'no other net found within the search limit' };
  return r;
};
