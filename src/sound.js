// Background sound: Silent, Nature or Light dance.
//
// Every visit starts Silent, and no audio is set up until a sound is chosen
// (the choice is not kept). The two sounds are original, made here in code
// (no recordings, nothing fetched): each is rendered once into a buffer
// (OfflineAudioContext) and then played as a seamless loop, at a low level.
// One loop plays at a time; Silent stops it at once (a 30 ms fade, so it
// ends without a click) and lets the audio device sleep. Sound is separate
// from the theme.
//
//  nature - a shallow stream (a bed of filtered noise and many tiny
//           bubbles), a soft wind that rises and falls, and a few small
//           birds now and then. 30 s, the end cross-faded into the start.
//  dance  - a gentle instrumental beat at 100 BPM: soft kick, off-beat hats,
//           a light clap, a pulsing bass, a warm pad (Am7, Fmaj7, Cmaj7, G6)
//           and a mallet melody. 8 bars (19.2 s); the ringing at the end of
//           the loop is folded back into its start.

export const SOUND_KEYS = ['silent', 'nature', 'dance'];
export const SOUND_LABELS = { silent: 'Silent', nature: 'Nature', dance: 'Light dance' };
const LEVEL = { nature: 0.3, dance: 0.2 };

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
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => this.onVisibility());
  }

  // (for checks: what is playing, and the audio device's state)
  status() {
    return { mode: this.mode, playing: !!this.src, playingMode: this.src ? this.srcMode : null, context: this.ctx ? this.ctx.state : 'none' };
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
    return this.buffer(mode, ctx.sampleRate).then((buf) => {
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

  buffer(mode, rate) {
    if (this.buffers.has(mode)) return Promise.resolve(this.buffers.get(mode));
    if (!this.rendering.has(mode)) {
      const p = renderLoop(mode, rate, this.ctx).then((buf) => { this.buffers.set(mode, buf); this.rendering.delete(mode); return buf; },
        (err) => { this.rendering.delete(mode); throw err; });
      this.rendering.set(mode, p);
    }
    return this.rendering.get(mode);
  }
}

// ------------------------------------------------------------ rendering

const LOOPS = {
  nature: { length: 30, extra: 4, join: 'fade', build: buildNature },
  dance: { length: 19.2, extra: 2.6, join: 'wrap', build: buildDance },
};

async function renderLoop(mode, rate, ctx) {
  const spec = LOOPS[mode];
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const total = Math.ceil((spec.length + spec.extra) * rate);
  const oc = new OAC(2, total, rate);
  spec.build(oc, spec.length, spec.length + spec.extra);
  const done = new Promise((res) => { oc.oncomplete = (e) => res(e.renderedBuffer); });
  const r = oc.startRendering();
  const raw = r && r.then ? await r : await done;
  return loopify(raw, Math.round(spec.length * rate), Math.round(spec.extra * rate), spec.join, ctx);
}

// Make the rendered piece loop without a seam: 'fade' cross-fades the part
// after the end into the start (equal power, for sounds that never repeat);
// 'wrap' adds the ringing after the end onto the start (for music, which
// repeats exactly). Then the level is set to a fixed peak.
function loopify(raw, L, X, join, ctx) {
  const ch = raw.numberOfChannels;
  const out = ctx.createBuffer(ch, L, raw.sampleRate);
  let peak = 1e-6;
  for (let c = 0; c < ch; c++) {
    const a = raw.getChannelData(c), o = out.getChannelData(c);
    for (let i = 0; i < L; i++) {
      let v = a[i];
      if (i < X) {
        if (join === 'fade') { const k = (i / X) * Math.PI / 2; v = a[i] * Math.sin(k) + a[L + i] * Math.cos(k); }
        else v = a[i] + a[L + i];
      }
      o[i] = v;
      const m = Math.abs(v);
      if (m > peak) peak = m;
    }
  }
  const gain = 0.85 / peak;
  for (let c = 0; c < ch; c++) { const o = out.getChannelData(c); for (let i = 0; i < L; i++) o[i] *= gain; }
  return out;
}

// A small seeded random generator: the same sound every time.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function noiseBuffer(oc, seconds, seed) {
  const n = Math.round(seconds * oc.sampleRate);
  const b = oc.createBuffer(2, n, oc.sampleRate);
  const rnd = seeded(seed);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let p = 0;
    for (let i = 0; i < n; i++) { const w = rnd() * 2 - 1; p = 0.97 * p + 0.03 * w; d[i] = w * 0.6 + p * 4; }   // (white with a little low end)
  }
  return b;
}

function loopNoise(oc, buf, offset = 0) {
  const s = oc.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.start(0, offset);
  return s;
}

// A slow, smooth wander between lo and hi (a sum of slow waves).
function wander(seconds, rate, lo, hi, seed, speed = 1) {
  const rnd = seeded(seed);
  const parts = [0.05, 0.11, 0.23, 0.41].map((f) => ({ f: f * speed * (0.8 + rnd() * 0.4), p: rnd() * Math.PI * 2, a: 0.5 + rnd() }));
  const sum = parts.reduce((s, q) => s + q.a, 0);
  const n = Math.max(2, Math.round(seconds * rate));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i / rate);
    let v = 0;
    for (const q of parts) v += q.a * Math.sin(2 * Math.PI * q.f * t + q.p);
    out[i] = lo + (hi - lo) * (0.5 + 0.5 * v / sum);
  }
  return out;
}

function panner(oc, dest, pan) {
  if (!oc.createStereoPanner) return dest;
  const p = oc.createStereoPanner();
  p.pan.value = pan;
  p.connect(dest);
  return p;
}

// A soft room: decaying stereo noise, darkened.
function reverb(oc, seconds, decay, seed) {
  const n = Math.round(seconds * oc.sampleRate);
  const b = oc.createBuffer(2, n, oc.sampleRate);
  const rnd = seeded(seed);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const t = i / oc.sampleRate;
      p = 0.6 * p + 0.4 * (rnd() * 2 - 1);
      d[i] = p * Math.exp(-t / decay) * (i < 0.004 * oc.sampleRate ? i / (0.004 * oc.sampleRate) : 1);
    }
  }
  const cv = oc.createConvolver();
  cv.buffer = b;
  return cv;
}

// One shaped tone: frequency from f0 toward f1, a quick rise and a fall.
function tone(oc, dest, { t, dur, f0, f1 = f0, amp, type = 'sine', attack = 0.006, detune = 0 }) {
  const o = oc.createOscillator();
  o.type = type;
  o.detune.value = detune;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = oc.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// ---------------------------------------------------------------- nature

function buildNature(oc, L, total) {
  const master = oc.createGain();
  master.gain.value = 1;
  master.connect(oc.destination);
  const noise = noiseBuffer(oc, 7, 11);

  // The stream: a bed of filtered noise that swells and settles.
  {
    const src = loopNoise(oc, noise, 0.3);
    const bp = oc.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 620; bp.Q.value = 0.55;
    const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2300;
    const g = oc.createGain();
    g.gain.setValueCurveAtTime(wander(total, 50, 0.16, 0.3, 21, 1.4), 0, total);
    src.connect(bp); bp.connect(lp); lp.connect(g); g.connect(master);
    const src2 = loopNoise(oc, noise, 3.1);
    const bp2 = oc.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 1700; bp2.Q.value = 1.1;
    const g2 = oc.createGain();
    g2.gain.setValueCurveAtTime(wander(total, 50, 0.015, 0.05, 22, 3), 0, total);
    src2.connect(bp2); bp2.connect(g2); g2.connect(master);
  }
  // Bubbles: tiny rising tones, many to a second, across the stream.
  {
    const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
    lp.connect(master);
    const rnd = seeded(31);
    let t = 0.02;
    while (t < total - 0.15) {
      const f0 = 320 + rnd() * rnd() * 1200;
      const dur = 0.025 + rnd() * 0.06;
      const dest = panner(oc, lp, (rnd() * 2 - 1) * 0.7);
      tone(oc, dest, { t, dur, f0, f1: f0 * (1.5 + rnd() * 0.9), amp: 0.012 + rnd() * rnd() * 0.05, attack: 0.002 });
      t += -Math.log(1 - rnd() * 0.999) / 16;   // (about 16 a second, at random)
    }
  }
  // Wind: a wide, low rush that rises and falls in long gusts.
  {
    const src = loopNoise(oc, noise, 5.2);
    const bp = oc.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueCurveAtTime(wander(total, 30, 260, 620, 41, 0.6), 0, total);
    const g = oc.createGain();
    g.gain.setValueCurveAtTime(wander(total, 30, 0.0, 0.14, 42, 0.5), 0, total);
    src.connect(bp); bp.connect(g); g.connect(master);
  }
  // Birds: a few small calls, near and far, left and right.
  {
    const room = reverb(oc, 1.4, 0.32, 51);
    const wet = oc.createGain(); wet.gain.value = 0.35;
    room.connect(wet); wet.connect(master);
    const rnd = seeded(61);
    const calls = [
      [5.2, 'glide', -0.55], [7.9, 'trill', 0.45], [11.4, 'pair', -0.2], [14.8, 'glide', 0.6],
      [17.3, 'pair', 0.35], [20.6, 'trill', -0.45], [23.5, 'glide', 0.15], [26.2, 'pair', -0.6],
    ];
    for (const [at, kind, pan] of calls) {
      const near = 0.6 + rnd() * 0.4;
      const bus = oc.createGain(); bus.gain.value = near;
      const p = panner(oc, master, pan);
      bus.connect(p); bus.connect(room);
      const t0 = at + rnd() * 0.6;
      if (kind === 'glide') {
        // two or three rising whistles
        const n = 2 + Math.floor(rnd() * 2), f = 2600 + rnd() * 700;
        for (let k = 0; k < n; k++) {
          const t = t0 + k * (0.24 + rnd() * 0.06);
          tone(oc, bus, { t, dur: 0.17, f0: f, f1: f * 1.32, amp: 0.07, attack: 0.02 });
          tone(oc, bus, { t, dur: 0.12, f0: f * 2, f1: f * 2.64, amp: 0.008, attack: 0.02 });
        }
      } else if (kind === 'trill') {
        // a quick run of falling chirps
        const n = 8 + Math.floor(rnd() * 6), f = 3900 + rnd() * 600, step = 1 / (15 + rnd() * 4);
        for (let k = 0; k < n; k++) tone(oc, bus, { t: t0 + k * step, dur: 0.045, f0: f, f1: f * 0.74, amp: 0.05 * (1 - 0.4 * k / n), attack: 0.004 });
      } else {
        // a clear two-note call, the second lower
        const f = 3500 + rnd() * 500;
        tone(oc, bus, { t: t0, dur: 0.32, f0: f, f1: f * 0.97, amp: 0.06, attack: 0.03 });
        tone(oc, bus, { t: t0 + 0.4, dur: 0.38, f0: f * 0.84, f1: f * 0.8, amp: 0.055, attack: 0.03 });
      }
    }
  }
}

// ------------------------------------------------------------ light dance

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

function buildDance(oc, L) {
  const beat = 60 / 100, bar = beat * 4, bars = Math.round(L / bar);
  const master = oc.createGain();
  master.gain.value = 0.9;
  const comp = oc.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
  const air = oc.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 9000;
  master.connect(comp); comp.connect(air); air.connect(oc.destination);
  const room = reverb(oc, 2.0, 0.45, 71);
  const roomOut = oc.createGain(); roomOut.gain.value = 0.32;
  room.connect(roomOut); roomOut.connect(master);
  const noise = noiseBuffer(oc, 2, 81);

  // The chords, two bars each, and their roots.
  const CHORDS = [
    { notes: [57, 60, 64, 67], root: 45 },   // Am7
    { notes: [53, 57, 60, 64], root: 41 },   // Fmaj7
    { notes: [55, 59, 60, 64], root: 48 },   // Cmaj7
    { notes: [55, 59, 62, 64], root: 43 },   // G6
  ];
  const chordAt = (b) => CHORDS[Math.floor(b / 2) % CHORDS.length];

  // Pad, gently pumping with the beat.
  const padBus = oc.createGain();
  const pump = oc.createGain();
  const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 0.4;
  padBus.connect(lp); lp.connect(pump); pump.connect(master); pump.connect(room);
  pump.gain.setValueAtTime(1, 0);
  for (let k = 0; k * beat < L + 2.6; k++) {
    const t = k * beat;
    pump.gain.setValueAtTime(0.5, t);
    pump.gain.linearRampToValueAtTime(1, t + beat * 0.6);
  }
  for (let b = 0; b < bars; b += 2) {
    const t = b * bar, len = bar * 2;
    for (const n of chordAt(b).notes) {
      for (const det of [-7, 7]) {
        const o = oc.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det;
        const g = oc.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.03, t + 0.5);
        g.gain.setValueAtTime(0.03, t + len - 0.1);
        g.gain.linearRampToValueAtTime(0, t + len + 0.9);
        o.connect(g); g.connect(padBus);
        o.start(t); o.stop(t + len + 1);
      }
    }
  }

  for (let b = 0; b < bars; b++) {
    const t0 = b * bar, ch = chordAt(b);
    for (let q = 0; q < 4; q++) {
      const t = t0 + q * beat;
      // kick (every beat, soft)
      {
        const o = oc.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(132, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.13);
        const g = oc.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.55, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
        o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.36);
      }
      // open hat on the off-beat, closed ghosts on the sixteenths
      for (const [dt, amp, len] of [[beat / 2, 0.075, 0.09], [beat / 4, 0.022, 0.03], [beat * 3 / 4, 0.03, 0.03]]) {
        const s = oc.createBufferSource(); s.buffer = noise;
        const hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7200;
        const g = oc.createGain();
        const tt = t + dt;
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(amp, tt + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, tt + len);
        s.connect(hp); hp.connect(g); g.connect(master);
        s.start(tt, (q * 0.13 + dt) % 1.5); s.stop(tt + len + 0.02);
      }
      // clap on 2 and 4
      if (q % 2 === 1) {
        const s = oc.createBufferSource(); s.buffer = noise;
        const bp = oc.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 0.9;
        const g = oc.createGain();
        g.gain.setValueAtTime(0, t);
        for (const k of [0, 0.011, 0.022]) { g.gain.setValueAtTime(0.11, t + k); g.gain.linearRampToValueAtTime(0.03, t + k + 0.009); }
        g.gain.setValueAtTime(0.1, t + 0.033); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        s.connect(bp); bp.connect(g); g.connect(master); g.connect(room);
        s.start(t, 0.4 + b * 0.05); s.stop(t + 0.22);
      }
      // bass on the off-beat
      {
        const tt = t + beat / 2, f = midi(ch.root);
        const o = oc.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
        const o2 = oc.createOscillator(); o2.type = 'sine'; o2.frequency.value = f / 2;
        const lpb = oc.createBiquadFilter(); lpb.type = 'lowpass'; lpb.frequency.value = 650;
        const g = oc.createGain();
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.16, tt + 0.01);
        g.gain.setValueAtTime(0.16, tt + beat * 0.32); g.gain.linearRampToValueAtTime(0, tt + beat * 0.45);
        o.connect(lpb); o2.connect(lpb); lpb.connect(g); g.connect(master);
        o.start(tt); o2.start(tt); o.stop(tt + beat * 0.5); o2.stop(tt + beat * 0.5);
      }
    }
  }

  // Mallet melody: chord tones an octave up, eighths, the same figure each
  // pair of bars with a small change in the second half.
  {
    const rnd = seeded(91);
    const figure = [];   // (step, index into the chord's notes, octave up)
    for (let s = 0; s < 16; s++) if (s === 0 || rnd() < 0.5) figure.push([s, Math.floor(rnd() * 4), rnd() < 0.3 ? 24 : 12]);
    const mel = oc.createGain(); mel.gain.value = 1;
    const mp = panner(oc, master, 0.15);
    mel.connect(mp); mel.connect(room);
    for (let b = 0; b < bars; b += 2) {
      const ch = chordAt(b), late = b >= bars / 2;
      for (const [s, i, up] of figure) {
        const t = b * bar + s * beat / 2;
        const n = ch.notes[(i + (late && s > 8 ? 1 : 0)) % 4] + up;
        const f = midi(n);
        tone(oc, mel, { t, dur: 0.42, f0: f, amp: 0.06, attack: 0.004 });
        tone(oc, mel, { t, dur: 0.09, f0: f * 3.98, amp: 0.012, attack: 0.002 });
      }
    }
  }
}
