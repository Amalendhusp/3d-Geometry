// Background sound: Silent, Nature or Light dance.
//
// Every visit starts Silent, and no audio is set up until a sound is chosen
// (the choice is not kept). The two sounds are original, made in code (see
// soundsynth.js; no recordings, nothing fetched): each is made once, in a
// background worker where the browser allows one (else on the page), and
// played at a low level. Light dance is a seamless loop. Nature is put
// together as it plays, so it never comes round the same way: two stream
// beds of different lengths, started at random points, drift slowly in
// balance and fullness, with a soft lull now and then; bird calls are drawn
// at random from a bank, never the same call twice running, each from its
// own side and distance at a slightly different pitch, with gaps of a few
// seconds, sometimes a quick answer from the other side and sometimes a
// long quiet. One sound plays at a time; Silent stops it at once (a 30 ms
// fade, so it ends without a click) and lets the audio device sleep. Sound
// is separate from the theme.

import { makeSound, RATE } from './soundsynth.js';

export const SOUND_KEYS = ['silent', 'nature', 'dance'];
export const SOUND_LABELS = { silent: 'Silent', nature: 'Nature', dance: 'Light dance' };
// Each loop is made at the same loudness; this is how loud it plays (low).
const LEVEL = { nature: 0.2, dance: 0.24 };

export class Sound {
  constructor() {
    this.mode = 'silent';
    this.ctx = null;
    this.out = null;
    this.analyser = null;
    this.voice = null;   // (what is playing: { mode, gain, sources, timer })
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
    const v = this.voice;
    return { mode: this.mode, playing: !!v, playingMode: v ? v.mode : null, context: this.ctx ? this.ctx.state : 'none', engine: this.engine, calls: v && v.calls ? v.calls.slice() : null };
  }

  // Choose a sound. Called from the tap itself: the audio device is made (or
  // woken) inside it, as browsers require.
  set(mode) {
    if (!SOUND_LABELS[mode]) return Promise.resolve();
    if (mode === this.mode && (mode === 'silent' || this.voice || this.rendering.has(mode))) return Promise.resolve();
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
    // (the sound before it has faded out first: never two at once)
    const ctx = this.ctx, t = Math.max(ctx.currentTime, this.freeAt || 0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(LEVEL[mode], t + 1.2);
    g.connect(this.out);
    const v = { mode, gain: g, sources: new Set(), timer: 0 };
    this.voice = v;
    if (buf.loop) {
      const src = ctx.createBufferSource();
      src.buffer = buf.loop;
      src.loop = true;
      src.connect(g);
      src.start(t);
      v.sources.add(src);
    } else this.playNature(v, buf, t);
  }

  // Nature, put together as it plays (see the top of this file).
  playNature(v, set, t) {
    const ctx = this.ctx, rnd = Math.random;
    // the stream: both beds loop from a random point, each through its own level
    const beds = set.beds.map((buf) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bg = ctx.createGain();
      src.connect(bg);
      bg.connect(v.gain);
      src.start(t, rnd() * buf.duration);
      v.sources.add(src);
      bg.src = src;
      return bg;
    });
    // Balance (an angle: both beds at equal power at 45°) and fullness wander
    // to a new point every 4 to 10 s; now and then the stream softens into a
    // lull of a few seconds and comes back.
    let ang = 0.5 + rnd() * 0.6, full = 0.92;
    const level = (a, f) => [f * Math.cos(a), f * Math.sin(a)];
    level(ang, full).forEach((x, i) => { beds[i].gain.setValueAtTime(x, t); beds[i].src.playbackRate.setValueAtTime(1, t); });
    let lull = false;
    const wander = (at) => {
      let dur;
      if (!lull && rnd() < 0.16) { lull = true; full = 0.48 + rnd() * 0.14; dur = 2.5 + rnd() * 1.5; }
      else { lull = false; full = 0.82 + rnd() * 0.23; dur = 4 + rnd() * 6; }
      ang = Math.min(1.35, Math.max(0.22, ang + (rnd() - 0.5) * 0.9));
      level(ang, full).forEach((x, i) => beds[i].gain.linearRampToValueAtTime(x, at + dur));
      // (each bed's speed drifts a few per cent too, too little to hear, so
      // its water never lines up with itself again)
      for (const b of beds) b.src.playbackRate.linearRampToValueAtTime(0.97 + rnd() * 0.06, at + dur);
      return at + dur;
    };
    // The birds: one call at a time from the bank, never one of the last
    // three; a gap of 2.5 to 7.5 s after it, or (about one call in five) a
    // quick answer from the other side, or (about one gap in seven) a long
    // quiet of 9 to 18 s. About five calls in half a minute, as before.
    v.calls = [];
    const recent = [];
    let answer = null;
    const n = set.calls.length;
    const bird = (at) => {
      let i;
      if (answer && answer.same && rnd() < 0.6) {
        const same = set.kinds.map((k, j) => j).filter((j) => set.kinds[j] === set.kinds[answer.i] && !recent.includes(j));
        i = same.length ? same[Math.floor(rnd() * same.length)] : -1;
      } else i = -1;
      if (i < 0) do i = Math.floor(rnd() * n); while (recent.includes(i) && n > 3);
      recent.unshift(i); recent.length = Math.min(recent.length, 3);
      const pan = answer ? -Math.sign(answer.pan || 1) * (0.35 + rnd() * 0.45) : (rnd() * 2 - 1) * 0.8;
      const near = 0.55 + rnd() * 0.45, rate = 0.95 + rnd() * 0.11;
      const buf = set.calls[i];
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const cg = ctx.createGain();
      cg.gain.value = near;
      src.connect(cg);
      let tail = cg;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; cg.connect(p); tail = p; }
      tail.connect(v.gain);
      src.onended = () => { v.sources.delete(src); try { src.disconnect(); cg.disconnect(); tail.disconnect(); } catch { /* gone */ } };
      src.start(at);
      v.sources.add(src);
      v.calls.push({ at: +at.toFixed(2), call: set.kinds[i] + ':' + i, pan: +pan.toFixed(2), near: +near.toFixed(2), rate: +rate.toFixed(3) });
      if (v.calls.length > 60) v.calls.shift();
      const len = buf.duration / rate - 1;   // (the call itself, not its echo)
      let gap;
      if (!answer && rnd() < 0.22) { gap = 1.2 + rnd() * 2; answer = { i, pan, same: rnd() < 0.5 }; }
      else { answer = null; gap = rnd() < 0.14 ? 9 + rnd() * 9 : 2.5 + rnd() * 5; }
      return at + len + gap;
    };
    let nextW = wander(t), nextB = t + 1.5 + rnd() * 2.5;
    // (planned a few seconds ahead on the audio clock; nothing moves while
    // the page is hidden, as the audio device is asleep then)
    const tick = () => {
      if (this.voice !== v) return;
      const ahead = ctx.currentTime + 3;
      while (nextW < ahead) nextW = wander(Math.max(nextW, ctx.currentTime));
      while (nextB < ahead) nextB = bird(Math.max(nextB, ctx.currentTime + 0.05));
    };
    tick();
    v.timer = setInterval(tick, 500);
  }

  stopNow() {
    const v = this.voice;
    this.voice = null;
    if (!v) return;
    clearInterval(v.timer);
    const t = this.ctx.currentTime, g = v.gain;
    this.freeAt = t + 0.04;
    try {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + 0.03);
    } catch { /* ignore */ }
    for (const src of v.sources) {
      try { src.stop(t + 0.035); } catch { try { src.stop(); } catch { /* ignore */ } }
    }
    setTimeout(() => { try { g.disconnect(); } catch { /* ignore */ } }, 120);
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
      const ab = ({ L, R }) => {
        const buf = this.ctx.createBuffer(2, L.length, RATE);
        buf.getChannelData(0).set(L);
        buf.getChannelData(1).set(R);
        return buf;
      };
      const p = this.make(mode).then((d) => {
        const set = d.loop ? { loop: ab(d.loop) } : { beds: d.beds.map(ab), calls: d.calls.map(ab), kinds: d.kinds };
        this.buffers.set(mode, set);
        this.rendering.delete(mode);
        return set;
      }, (err) => { this.rendering.delete(mode); throw err; });
      this.rendering.set(mode, p);
    }
    return this.rendering.get(mode);
  }

  // Make a sound's samples: in the worker if it starts, otherwise here
  // (after the tap has been handled, so the button shows at once).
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
    const d = makeSound(mode);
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
        if (d.error) job.fail(new Error(d.error)); else job.done(d.sound);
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
