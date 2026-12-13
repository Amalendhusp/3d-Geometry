// Background sound: Silent, Nature or Light dance.
//
// Every visit starts Silent, and no audio is set up until a sound is chosen
// (the choice is not kept). The two sounds are original, made in code (see
// soundsynth.js; no recordings, nothing fetched): each is made once, in a
// background worker where the browser allows one (else on the page), and
// then played as a seamless loop, at a low level. One loop plays at a time;
// Silent stops it at once (a 30 ms fade, so it ends without a click) and
// lets the audio device sleep. Sound is separate from the theme.

import { makeLoop, RATE } from './soundsynth.js';

export const SOUND_KEYS = ['silent', 'nature', 'dance'];
export const SOUND_LABELS = { silent: 'Silent', nature: 'Nature', dance: 'Light dance' };
// Each loop is made at the same loudness; this is how loud it plays (low).
const LEVEL = { nature: 0.26, dance: 0.24 };

export class Sound {
  constructor() {
    this.mode = 'silent';
    this.ctx = null;
    this.out = null;
    this.analyser = null;
    this.src = null;
    this.srcGain = null;
    this.buffers = new Map();
    this.rendering = new Map();
    this.token = 0;
    this.jobs = new Map();
    this.jobN = 0;
    this.engine = null;   // (where the last loop was made: 'worker' or 'page')
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => this.onVisibility());
  }

  // (for checks: what is playing, and the audio device's state)
  status() {
    return { mode: this.mode, playing: !!this.src, playingMode: this.src ? this.srcMode : null, context: this.ctx ? this.ctx.state : 'none', engine: this.engine };
  }

  // Choose a sound. Called from the tap itself: the audio device is made (or
  // woken) inside it, as browsers require.
  set(mode) {
    if (!SOUND_LABELS[mode]) return Promise.resolve();
    if (mode === this.mode && (mode === 'silent' || this.src || this.rendering.has(mode))) return Promise.resolve();
    const token = ++this.token;
    this.mode = mode;
    clearTimeout(this.sleepT);
    this.stopNow();
    if (mode === 'silent') { this.sleepSoon(); return Promise.resolve(); }
    const ctx = this.context();
    if (!ctx) return Promise.resolve();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return this.buffer(mode).then((buf) => {
      if (token !== this.token || this.mode !== mode) return;   // (another choice came first)
      this.play(buf, mode);
    }).catch((err) => console.warn('Sound:', err));
  }

  context() {
    if (this.ctx) return this.ctx;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try { this.ctx = new AC({ latencyHint: 'playback' }); } catch { this.ctx = new AC(); }
    this.out = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.out.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    return this.ctx;
  }

  play(buf, mode) {
    // (the loop before it has faded out first: never two at once)
    const ctx = this.ctx, t = Math.max(ctx.currentTime, this.freeAt || 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(LEVEL[mode], t + 1.2);
    src.connect(g);
    g.connect(this.out);
    src.start(t);
    this.src = src;
    this.srcGain = g;
    this.srcMode = mode;
  }

  stopNow() {
    const src = this.src, g = this.srcGain;
    this.src = this.srcGain = this.srcMode = null;
    if (!src) return;
    const t = this.ctx.currentTime;
    this.freeAt = t + 0.04;
    src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* ignore */ } };
    try {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + 0.03);
      src.stop(t + 0.035);
    } catch {
      try { src.stop(); } catch { /* ignore */ }
    }
  }

  // After Silent the audio device sleeps (no work, no battery).
  sleepSoon() {
    this.sleepT = setTimeout(() => {
      if (this.mode === 'silent' && this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    }, 250);
  }

  onVisibility() {
    if (!this.ctx) return;
    if (document.hidden) this.ctx.suspend().catch(() => {});
    else if (this.mode !== 'silent') this.ctx.resume().catch(() => {});
  }

  buffer(mode) {
    if (this.buffers.has(mode)) return Promise.resolve(this.buffers.get(mode));
    if (!this.rendering.has(mode)) {
      const p = this.make(mode).then(({ L, R }) => {
        const buf = this.ctx.createBuffer(2, L.length, RATE);
        buf.getChannelData(0).set(L);
        buf.getChannelData(1).set(R);
        this.buffers.set(mode, buf);
        this.rendering.delete(mode);
        return buf;
      }, (err) => { this.rendering.delete(mode); throw err; });
      this.rendering.set(mode, p);
    }
    return this.rendering.get(mode);
  }

  // Make a loop's samples: in the worker if it starts, otherwise here (after
  // the tap has been handled, so the button shows at once).
  async make(mode) {
    const w = await this.worker();
    if (w) {
      try {
        const d = await this.ask(w, mode);
        this.engine = 'worker';
        return d;
      } catch { /* made here instead */ }
    }
    await new Promise((res) => setTimeout(res, 0));
    const d = makeLoop(mode);
    this.engine = 'page';
    return d;
  }

  // The worker, once it has said it is ready; null where it cannot start
  // (an older browser, or a page that does not allow workers).
  worker() {
    if (this.workerP) return this.workerP;
    this.workerP = new Promise((resolve) => {
      let w;
      try { w = new Worker(new URL('./soundworker.js', import.meta.url), { type: 'module' }); }
      catch { resolve(null); return; }
      const give = (v) => { clearTimeout(wait); resolve(v); };
      const wait = setTimeout(() => { this.dropWorker(w); give(null); }, 4000);
      w.onmessage = (e) => {
        const d = e.data || {};
        if (d.ready) { give(w); return; }
        const job = this.jobs.get(d.id);
        if (!job) return;
        this.jobs.delete(d.id);
        if (d.error) job.fail(new Error(d.error)); else job.done({ L: d.L, R: d.R });
      };
      w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); this.dropWorker(w); give(null); };
    });
    return this.workerP;
  }

  ask(w, mode) {
    return new Promise((done, fail) => {
      const id = ++this.jobN;
      const t = setTimeout(() => { this.jobs.delete(id); fail(new Error('slow')); }, 20000);
      this.jobs.set(id, { done: (d) => { clearTimeout(t); done(d); }, fail: (err) => { clearTimeout(t); fail(err); } });
      w.postMessage({ id, mode });
    });
  }

  // A worker that failed is not used again: what it was making is made here.
  dropWorker(w) {
    try { w.terminate(); } catch { /* ignore */ }
    this.workerP = Promise.resolve(null);
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    for (const job of jobs) job.fail(new Error('worker'));
  }
}
