import * as THREE from 'three';
import { SolidsWorkspace, SolidsTools } from './workspace.js';
import { ART_WIDTHS } from './art.js';

// One Brush stroke across faces: without lifting the finger it runs on from
// face to face, over the seams of one object and onto another object it
// touches. Each face keeps its own part of the stroke (on its surface,
// clipped at its edges), and the parts meet at the seam at full width (no
// taper there). Where the finger crosses empty space nothing is drawn; the
// stroke picks up again on the next face it reaches. The whole gesture is one
// Undo step.

const W = SolidsWorkspace.prototype;
const T = SolidsTools.prototype;

// The ray between two rays (same origin for a screen pointer), at t.
const rayAt = (a, b, t) => new THREE.Ray(a.origin.clone().lerp(b.origin, t), a.direction.clone().lerp(b.direction, t).normalize());

const beginDraw0 = T.beginDraw;
T.beginDraw = function (ptr) {
  const ws = this.ws;
  const d = ws.state.draw;
  if (!d || !d.on || d.turn || d.tool !== 'brush' || !ptr.ray) return beginDraw0.call(this, ptr);
  const hit = ptr.pick();
  const P0 = hit && hit.panel;
  if (!P0 || !ws.meshes.get(P0)) return null;
  if (!ws.artPoint(ptr, P0)) return null;
  const before = ws.snapshot();
  const ink = d.brush;
  const kind = ink.style === 'pen' ? null : 'brush';
  const w = (ink.wf || ART_WIDTHS[ink.width]) * ws.edgeLen;
  const app = ws.app;
  const panelAt = (ray) => { const h = app.pickActive(ray); const P = h && h.panel; return P && ws.meshes.get(P) ? P : null; };
  const segs = [];   // { P, pts: [[u, v]], open }
  let cur = null;
  let lastRay = ptr.ray.clone();
  const addTo = (seg, ray, force = false) => {
    const p = ws.artPoint({ ray }, seg.P);
    if (!p) return;
    const last = seg.pts[seg.pts.length - 1];
    if (!force && last && Math.hypot(last[0] - p.u, last[1] - p.v) < ws.edgeLen * 0.004) return;
    seg.pts.push([p.u, p.v]);
  };
  const start = (P, ray, from = null) => {
    cur = { P, pts: [], open: 0 };
    segs.push(cur);
    // (just before the seam, on this face's plane: clipped at the seam, so
    // the two parts meet there)
    if (from) { addTo(cur, from, true); cur.open |= 1; }
    addTo(cur, ray);
  };
  start(P0, ptr.ray);
  // The ray where the finger crossed from face A (at ray a) to what is at b.
  const crossing = (A, a, b) => {
    let lo = a, hi = b;
    for (let k = 0; k < 10; k++) { const m = rayAt(lo, hi, 0.5); if (panelAt(m) === A) lo = m; else hi = m; }
    return { inside: lo, outside: hi };
  };
  let moved = false;
  // live: the stroke shows as it is drawn (kept off the history until the finger lifts)
  const strokeOf = (seg, a) => {
    const fr = ws.artFace(seg.P.id).frame;
    const st = { c: ink.c, w, p: seg.pts.map(([x, y]) => ws.artFromView(a, fr, x, y)).flat() };
    if (kind) st.k = kind;
    if (seg.open) st.e = seg.open;
    if (ink.o < 1) st.o = ink.o;
    return st;
  };
  const live = () => {
    const pushed = [];
    for (const seg of segs) {
      if (!seg.pts.length) continue;
      const a = ws.artEnsure(seg.P.id);
      a.s.push(strokeOf(seg, a));
      pushed.push(a);
    }
    ws.artSync([...new Set(segs.map((s) => s.P.id))], { live: true });
    for (const a of pushed) a.s.pop();
  };
  live();
  const drop = () => {
    const ids = [...new Set(segs.map((s) => s.P.id))];
    for (const id of ids) { const a = ws.comp.art.get(id); if (a && ws.artEmpty(a)) ws.comp.art.delete(id); }
    ws.artSync(ids);
  };
  return {
    move: (p) => {
      if (!p.ray) return;
      moved = true;
      const Q = panelAt(p.ray);
      if (cur && Q === cur.P) addTo(cur, p.ray);
      else if (cur) {
        // left this face: its part runs on just past the seam (clipped there)
        const c = crossing(cur.P, lastRay, p.ray);
        addTo(cur, c.outside, true);
        cur.open |= Q ? 2 : 0;
        const A = cur;
        cur = null;
        // onto another face (of this object or one it touches): a new part,
        // from just before the seam
        if (Q) start(Q, p.ray, c.inside);
        void A;
      } else if (Q) {
        // back from empty space: a new part, from where the finger came onto it
        let lo = lastRay, hi = p.ray;
        for (let k = 0; k < 10; k++) { const m = rayAt(lo, hi, 0.5); if (panelAt(m) === Q) hi = m; else lo = m; }
        cur = { P: Q, pts: [], open: 0 };
        segs.push(cur);
        addTo(cur, hi, true);
        addTo(cur, p.ray);
      }
      lastRay = p.ray.clone();
      live();
    },
    end: () => {
      const used = segs.filter((s) => s.pts.length);
      if (!used.length) { drop(); return; }
      const faces = [];
      for (const seg of used) {
        ws.artAddStroke(seg.P.id, seg.pts, ink.c, w, false, { k: kind, o: ink.o, e: seg.open });
        if (!faces.includes(seg.P)) faces.push(seg.P);
      }
      ws.pushHistory(before);
      ws.drawLast = used[used.length - 1].P.id;
      const objs = new Set(faces.map((P) => ws.shell.pieces().findIndex((c) => c.includes(P))));
      const names = faces.map((P) => `P${P.no}`);
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
      app.toast(`${moved && used.some((s) => s.pts.length > 1) ? 'Stroke' : 'Dot'} drawn on ${list}${objs.size > 1 ? ` (across ${objs.size} objects)` : ''}. Undo takes it back in one step.`, 2500);
      app.notify?.();
    },
    cancel: () => drop(),
  };
};
