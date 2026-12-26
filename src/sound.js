// Background sound: Silent, Nature or Light dance.
//
// Every visit starts Silent, and no audio is set up until a sound is chosen
// (the choice is not kept). The two sounds are original, made in code (see
// soundsynth.js; no recordings, nothing fetched): each is made once, in a
// background worker where the browser allows one (else on the page), and
// played at a low level. Light dance is a seamless loop. Nature is put
// together as it plays, so it never comes round the same way: the stream
// plays all the time (two beds of different lengths, started at random
// points, drifting slowly and only a little in balance and fullness), and
// now and then, at no fixed pace, a bird: a single call, a single distant
// one (quieter and duller), or a brief pair, one answering from the other
// side; between them anything from several seconds to most of a minute of
// water alone. Calls come from a bank, never one of the last four, each at
// its own side, distance and slightly different pitch. One sound plays at
// a time; Silent stops it at once (a 30 ms
// fade, so it ends without a click) and lets the audio device sleep. Sound
// is separate from the theme.
//
// track(mode, seconds) renders a sound off line for a Making Replay video
// (the same calls and stream, scheduled ahead with a seeded random choice,
// so the preview heard in Export and the MP4 are the same sound). Making
// Replay can also take a sound file chosen on the device (mode 'file',
// loadFile()): it is decoded here, on the device, and never sent anywhere;
// a file shorter than the replay plays once or repeats (fileRepeat), and
// every track fades out at the replay's end.

import { makeSound, RATE } from './soundsynth.js';

export const SOUND_KEYS = ['silent', 'nature', 'dance'];

// A small seeded random source (mulberry32): the same seed, the same draws.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const SOUND_LABELS = { silent: 'Silent', nature: 'Nature', dance: 'Light dance' };
// Each loop is made at the same loudness; this is how loud it plays (low).
const LEVEL = { nature: 0.2, dance: 0.24 };
// (the birds against the stream: a little above it, as heard outdoors)
const BIRD = 2;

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
    this.seeds = {};      // (Making Replay: one seed per sound for this visit)
    this.tracks = new Map();
    this.file = null;     // (Making Replay: a sound file chosen on the device)
    this.fileRepeat = false;
    this.fileN = 0;
    this.aud = null;      // (Making Replay's preview playing: { src, g })
    this.duckers = new Set();
    this.keepers = new Set();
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
    if (ctx.state !== 'running' || this.asleep) { this.asleep = false; ctx.resume().catch(() => {}); }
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

  // Nature, put together as it plays (see the top of this file). Off line
  // (a Making Replay track) everything up to `until` is scheduled at once,
  // with seeded random choices: one stream each for the stream's drift and
  // the birds, so a longer track begins the same way as a shorter one.
  playNature(v, set, t, ctx = this.ctx, until = null, rand = null) {
    const rndS = rand ? rand.s : Math.random, rndW = rand ? rand.w : Math.random, rnd = rand ? rand.b : Math.random;
    // the stream: both beds loop from a random point, each through its own level
    const beds = set.beds.map((buf) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bg = ctx.createGain();
      src.connect(bg);
      bg.connect(v.gain);
      src.start(t, rndS() * buf.duration);
      v.sources.add(src);
      bg.src = src;
      return bg;
    });
    // Balance (an angle: both beds at equal power at 45°) and fullness wander
    // to a new point every 5 to 13 s, by a little: the stream is heard all
    // the time, its flow only changing (no lulls).
    let ang = 0.5 + rndW() * 0.6, full = 0.95;
    const level = (a, f) => [f * Math.cos(a), f * Math.sin(a)];
    level(ang, full).forEach((x, i) => { beds[i].gain.setValueAtTime(x, t); beds[i].src.playbackRate.setValueAtTime(1, t); });
    const wander = (at) => {
      const dur = 5 + rndW() * 8;
      full = 0.88 + rndW() * 0.16;
      ang = Math.min(1.25, Math.max(0.32, ang + (rndW() - 0.5) * 0.7));
      level(ang, full).forEach((x, i) => beds[i].gain.linearRampToValueAtTime(x, at + dur));
      // (each bed's speed drifts a few per cent too, too little to hear, so
      // its water never lines up with itself again)
      for (const b of beds) b.src.playbackRate.linearRampToValueAtTime(0.97 + rndW() * 0.06, at + dur);
      return at + dur;
    };
    // The birds, now and then and at no fixed pace. Each time one of:
    //  - a single call, near or middling (about half the time);
    //  - a single distant call: quieter, duller, well to one side (a quarter);
    //  - a brief pair: a call, and 0.5 to 2 s after it an answer from the
    //    other side, often the same kind of call (a fifth or so).
    // Then water alone: mostly 6 to 20 s (a long-tailed draw, so no two
    // gaps alike), and about one time in six a long stretch of 25 to 45 s.
    // A call is never one of the last four; its pitch varies a little.
    v.calls = [];
    const recent = [];
    const n = set.calls.length;
    const pick = (like = -1) => {
      let i = -1;
      if (like >= 0 && rnd() < 0.6) {
        const same = set.kinds.map((k, j) => j).filter((j) => set.kinds[j] === set.kinds[like] && j !== like);
        if (same.length) i = same[Math.floor(rnd() * same.length)];
      }
      if (i < 0) do i = Math.floor(rnd() * n); while (recent.includes(i) && n > 4);
      recent.unshift(i); recent.length = Math.min(recent.length, 4);
      return i;
    };
    const call = (at, i, pan, near, far, what) => {
      const rate = 0.93 + rnd() * 0.14;
      const buf = set.calls[i];
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const cg = ctx.createGain();
      cg.gain.value = near * BIRD;
      let head = src;
      // (a distant bird: its brightness lost on the way)
      if (far && ctx.createBiquadFilter) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000 + rnd() * 900; lp.Q.value = 0.5; src.connect(lp); head = lp; }
      head.connect(cg);
      let tail = cg;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; cg.connect(p); tail = p; }
      tail.connect(v.gain);
      const nodes = [src, head, cg, tail];
      src.onended = () => { v.sources.delete(src); for (const x of nodes) { try { x.disconnect(); } catch { /* gone */ } } };
      src.start(at);
      v.sources.add(src);
      v.calls.push({ at: +at.toFixed(2), call: set.kinds[i] + ':' + i, what, pan: +pan.toFixed(2), near: +near.toFixed(2), rate: +rate.toFixed(3) });
      if (v.calls.length > 60) v.calls.shift();
      return buf.duration / rate - 1;   // (the call itself, not its echo)
    };
    const side = () => (rnd() < 0.5 ? -1 : 1);
    const bird = (at) => {
      const u = rnd();
      let end;
      if (u < 0.27) {
        // one distant call
        end = at + call(at, pick(), side() * (0.5 + rnd() * 0.4), 0.24 + rnd() * 0.14, true, 'distant');
      } else if (u < 0.47) {
        // a brief pair: a call and an answer from the other side
        const s = side(), i = pick();
        const a = at + call(at, i, s * (0.25 + rnd() * 0.5), 0.5 + rnd() * 0.35, false, 'pair');
        const b = a + 0.5 + rnd() * 1.5;
        end = b + call(b, pick(i), -s * (0.3 + rnd() * 0.5), 0.35 + rnd() * 0.4, rnd() < 0.3, 'answer');
      } else {
        end = at + call(at, pick(), (rnd() * 2 - 1) * 0.8, 0.5 + rnd() * 0.45, false, 'single');
      }
      // then water alone, for a while
      const gap = rnd() < 0.16 ? 25 + rnd() * 20 : 6 + Math.min(14, -Math.log(1 - rnd() * 0.999) * 5.5);
      return end + gap;
    };
    let nextW = wander(t), nextB = t + 3 + rnd() * 6;
    // (planned a few seconds ahead on the audio clock; nothing moves while
    // the page is hidden, as the audio device is asleep then)
    const tick = () => {
      if (until === null && this.voice !== v) return;
      const ahead = until === null ? ctx.currentTime + 3 : until;
      while (nextW < ahead) nextW = wander(Math.max(nextW, ctx.currentTime));
      while (nextB < ahead) nextB = bird(Math.max(nextB, ctx.currentTime + 0.05));
    };
    tick();
    if (until === null) v.timer = setInterval(tick, 500);
  }

  // Wake the audio device (from a tap, as browsers require); null where
  // there is none.
  // (a sleep asked for and not yet done still reads 'running': it is
  // called off, and the device asked to run after it)
  wake() {
    clearTimeout(this.sleepT);
    const ctx = this.context();
    if (ctx && (ctx.state !== 'running' || this.asleep)) { this.asleep = false; ctx.resume().catch(() => {}); }
    return ctx;
  }

  // Making Replay's preview: a few seconds of a rendered track from `from`,
  // at its own level (not the workspace sound's), with the workspace sound
  // held down meanwhile.
  audition(buf, from = 0, len = 6) {
    this.stopAudition();
    const ctx = this.wake();
    if (!ctx || !buf) return false;
    const dur = Math.min(len, buf.duration - from);
    if (dur <= 0.1) return false;
    const t = ctx.currentTime + 0.03;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.12);
    g.gain.setValueAtTime(1, t + Math.max(0.12, dur - 0.7));
    g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(ctx.destination);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(g);
    src.start(t, from, dur);
    const a = { src, g, mode: null };
    src.onended = () => { try { g.disconnect(); } catch { /* gone */ } if (this.aud === a) { this.aud = null; this.duck('audition', false); } };
    this.aud = a;
    this.duck('audition', true);
    return true;
  }

  stopAudition() {
    const a = this.aud;
    if (!a) return;
    this.aud = null;
    try { a.g.gain.cancelScheduledValues(0); a.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02); a.src.stop(this.ctx.currentTime + 0.08); } catch { /* stopped */ }
    this.duck('audition', false);
  }

  // Hold the workspace sound down while Making Replay plays its own (a
  // preview, or the video made), and bring it back after. The setting
  // itself is not changed.
  duck(why, on) {
    if (on) this.duckers.add(why); else this.duckers.delete(why);
    if (!this.out || !this.ctx) return;
    const t = this.ctx.currentTime, down = this.duckers.size > 0;
    try {
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setValueAtTime(this.out.gain.value, t);
      this.out.gain.linearRampToValueAtTime(down ? 0 : 1, t + 0.25);
    } catch { /* ignore */ }
    if (!down && this.mode === 'silent' && !this.aud) this.sleepSoon();
  }

  // A Making Replay track: `mode` for `seconds`, rendered off line at 48 kHz
  // stereo, fading in at the start and out at the end, and brought up to a
  // clear level for a video (the workspace plays it low, in the background).
  // The same mode and length give the same track for this visit. Resolves
  // to an AudioBuffer, or null for Silent or where audio cannot be rendered.
  // A sound file from the device, for Making Replay: decoded once (any
  // format the browser can play: MP3, M4A/AAC, WAV, ...). Resolves to
  // { name, seconds } or rejects with a short reason.
  async loadFile(file) {
    if (!file) throw new Error('no file');
    const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!OAC) throw new Error('this browser cannot play sound files here');
    const data = await file.arrayBuffer();
    const ctx = new OAC(2, 1, 48000);
    const buf = await new Promise((res, rej) => {
      try {
        const p = ctx.decodeAudioData(data, res, rej);
        if (p && typeof p.then === 'function') p.then(res, rej);
      } catch (e) { rej(e); }
    }).catch(() => { throw new Error('the file could not be read as sound'); });
    if (!buf || !(buf.duration > 0.05)) throw new Error('the file holds no sound');
    const name = String(file.name || 'Sound file').replace(/\.[a-z0-9]{1,5}$/i, '');
    this.file = { name, buf, seconds: buf.duration, id: ++this.fileN };
    for (const k of [...this.tracks.keys()]) if (k.startsWith('file|')) this.tracks.delete(k);
    return { name, seconds: buf.duration };
  }

  // The file as a replay track: from its start, once or repeated, fading
  // out over the last seconds of the replay (and in over a moment, so it
  // starts without a click). Its own loudness is kept (only brought down
  // where it would clip).
  fileTrack(seconds) {
    const f = this.file;
    const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!f || !OAC || !(seconds > 0)) return Promise.resolve(null);
    const rate = 48000;
    const n = Math.max(1, Math.round(seconds * rate));
    const loop = !!this.fileRepeat && f.seconds < seconds;
    const key = `file|${f.id}|${loop ? 1 : 0}|${n}`;
    if (this.tracks.has(key)) return this.tracks.get(key);
    const p = (async () => {
      const ctx = new OAC(2, n, rate);
      const g = ctx.createGain();
      const end = n / rate, fade = Math.min(3, Math.max(0.6, end * 0.12));
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(1, Math.min(0.08, end / 4));
      g.gain.setValueAtTime(1, Math.max(0.08, end - fade));
      g.gain.linearRampToValueAtTime(0, end);
      g.connect(ctx.destination);
      const src = ctx.createBufferSource();
      src.buffer = f.buf;
      src.loop = loop;
      src.connect(g);
      src.start(0);
      const buf = await ctx.startRendering();
      let peak = 0;
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; } }
      if (peak > 0.97) { const k = 0.97 / peak; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; } }
      return buf;
    })();
    p.catch(() => this.tracks.delete(key));
    this.tracks.set(key, p);
    while (this.tracks.size > 4) this.tracks.delete(this.tracks.keys().next().value);
    return p;
  }

  track(mode, seconds) {
    if (mode === 'file') return this.fileTrack(seconds);
    if (!SOUND_LABELS[mode] || mode === 'silent' || !(seconds > 0)) return Promise.resolve(null);
    const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!OAC) return Promise.resolve(null);
    const rate = 48000;
    const n = Math.max(1, Math.round(seconds * rate));
    const key = `${mode}|${n}`;
    if (this.tracks.has(key)) return this.tracks.get(key);
    if (!this.seeds[mode]) this.seeds[mode] = (Math.random() * 2 ** 32) >>> 0;
    const seed = this.seeds[mode];
    const p = this.buffer(mode).then(async (set) => {
      const ctx = new OAC(2, n, rate);
      const g = ctx.createGain();
      const end = n / rate, fade = Math.min(1.5, end * 0.12), rise = Math.min(1.2, end * 0.1);
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(LEVEL[mode], rise);
      g.gain.setValueAtTime(LEVEL[mode], Math.max(rise, end - fade));
      g.gain.linearRampToValueAtTime(0, end);
      g.connect(ctx.destination);
      const v = { mode, gain: g, sources: new Set(), timer: 0 };
      if (set.loop) {
        const src = ctx.createBufferSource();
        src.buffer = set.loop;
        src.loop = true;
        src.connect(g);
        src.start(0);
      } else {
        const rand = { s: seeded(seed), w: seeded(seed ^ 0x9e3779b9), b: seeded(seed ^ 0x85ebca6b) };
        this.playNature(v, set, 0, ctx, end, rand);
      }
      const buf = await ctx.startRendering();
      // (a clear level: the loudest moment at about -3 dB, leaving the encoder
      // room, and never more than 4× up)
      let peak = 0;
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; } }
      const k = peak > 0 ? Math.min(4, 0.7 / peak) : 1;
      if (k !== 1) for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
      return buf;
    });
    p.catch(() => this.tracks.delete(key));
    // (only the latest few kept)
    this.tracks.set(key, p);
    while (this.tracks.size > 4) this.tracks.delete(this.tracks.keys().next().value);
    return p;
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

  // Keep the audio device awake while `why` needs it (Making Replay records
  // its sound live where the browser cannot encode it), whatever the
  // workspace sound is.
  keep(why, on) {
    if (on) { this.keepers.add(why); this.wake(); } else { this.keepers.delete(why); if (this.mode === 'silent' && !this.aud && !this.duckers.size) this.sleepSoon(); }
  }

  // After Silent the audio device sleeps (no work, no battery).
  sleepSoon() {
    clearTimeout(this.sleepT);
    this.sleepT = setTimeout(() => {
      if (this.mode === 'silent' && !this.aud && !this.duckers.size && !this.keepers.size && this.ctx && this.ctx.state === 'running') { this.asleep = true; this.ctx.suspend().catch(() => {}); }
    }, 250);
  }

  onVisibility() {
    if (!this.ctx) return;
    if (document.hidden) { this.asleep = true; this.ctx.suspend().catch(() => {}); }
    else if (this.mode !== 'silent' || this.aud || this.keepers.size) { this.asleep = false; this.ctx.resume().catch(() => {}); }
  }

  buffer(mode) {
    if (this.buffers.has(mode)) return Promise.resolve(this.buffers.get(mode));
    if (!this.rendering.has(mode)) {
      const ab = ({ L, R }) => {
        // (a buffer belongs to no context: a replay track can be made
        // before any sound has been played)
        let buf;
        try { buf = new AudioBuffer({ numberOfChannels: 2, length: L.length, sampleRate: RATE }); } catch { buf = this.context().createBuffer(2, L.length, RATE); }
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
