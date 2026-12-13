// The two background sounds, made in code: no recordings, nothing fetched.
// makeLoop(mode) returns one seamless stereo loop ({ L, R } Float32Arrays at
// RATE) at a fixed loudness. It runs in a background worker (soundworker.js)
// where the browser allows one, otherwise on the page (see sound.js).
//
//  nature - a quiet stream (a low murmur and small bubbles, no hiss and no
//           wind) that softens twice into a brief lull, and six short bird
//           calls with pauses between them. 30 s, the end cross-faded into
//           the start.
//  dance  - a gentle instrumental beat at 100 BPM: soft kick, off-beat hats,
//           a light clap, a pulsing bass, a warm pad (Am7, Fmaj7, Cmaj7, G6)
//           and a mallet melody. 8 bars (19.2 s); the ringing at the end of
//           the loop is folded back into its start.

export const RATE = 32000;   // (plenty for these sounds; the browser converts it)

const LOOPS = {
  nature: { length: 30, extra: 4, join: 'fade', build: buildNature },
  dance: { length: 19.2, extra: 2.6, join: 'wrap', build: buildDance },
};

// Make a loop: the piece with a little extra after its end, then the extra
// folded into its start (see loopify), at a fixed loudness.
export function makeLoop(mode, rate = RATE) {
  const spec = LOOPS[mode];
  if (!spec) throw new Error(`No sound "${mode}"`);
  const n = Math.ceil((spec.length + spec.extra) * rate);
  const mix = { L: new Float32Array(n), R: new Float32Array(n), rate };
  spec.build(mix, spec.length);
  return loopify(mix, Math.round(spec.length * rate), Math.round(spec.extra * rate), spec.join);
}

// Make the piece loop without a seam: 'fade' cross-fades the part after the
// end into the start (equal power, for sounds that never repeat); 'wrap'
// adds the ringing after the end onto the start (for music, which repeats
// exactly). Then every loop is set to the same loudness (RMS), its peaks
// kept below full scale.
function loopify(mix, L, X, join) {
  const out = { L: new Float32Array(L), R: new Float32Array(L) };
  let peak = 1e-6, sum = 0;
  for (const c of ['L', 'R']) {
    const a = mix[c], o = out[c];
    for (let i = 0; i < L; i++) {
      let v = a[i];
      if (i < X) {
        if (join === 'fade') { const k = (i / X) * Math.PI / 2; v = a[i] * Math.sin(k) + a[L + i] * Math.cos(k); }
        else v = a[i] + a[L + i];
      }
      o[i] = v;
      sum += v * v;
      const m = v < 0 ? -v : v;
      if (m > peak) peak = m;
    }
  }
  const rms = Math.sqrt(sum / (2 * L)) || 1e-6;
  const gain = Math.min(0.15 / rms, 0.95 / peak);
  for (const c of ['L', 'R']) { const o = out[c]; for (let i = 0; i < L; i++) o[i] *= gain; }
  return out;
}

// ------------------------------------------------------ small building blocks

// A small seeded random generator: the same sound every time.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A two-pole filter (lowpass, highpass or bandpass, as in the usual audio cookbook).
class Biquad {
  constructor(type, f, q, rate) { this.type = type; this.rate = rate; this.x1 = this.x2 = this.y1 = this.y2 = 0; this.set(f, q); }
  set(f, q) {
    const w = 2 * Math.PI * Math.min(f, this.rate * 0.45) / this.rate, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
    let b0, b1, b2;
    if (this.type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
    else if (this.type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; }
    else { b0 = al; b1 = 0; b2 = -al; }
    const a0 = 1 + al;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = -2 * cs / a0; this.a2 = (1 - al) / a0;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// A slow, smooth wander between lo and hi (a sum of slow waves), as a function of time.
function wander(lo, hi, seed, speed = 1) {
  const rnd = seeded(seed);
  const parts = [0.05, 0.11, 0.23, 0.41].map((f) => ({ w: 2 * Math.PI * f * speed * (0.8 + rnd() * 0.4), p: rnd() * Math.PI * 2, a: 0.5 + rnd() }));
  const sum = parts.reduce((s, q) => s + q.a, 0);
  return (t) => { let v = 0; for (const q of parts) v += q.a * Math.sin(q.w * t + q.p); return lo + (hi - lo) * (0.5 + 0.5 * v / sum); };
}

// Noise with a little extra low end (white, plus a softly filtered part), n samples of it.
function noise(seed, n) {
  const rnd = seeded(seed), out = new Float32Array(n);
  let p = 0;
  for (let i = 0; i < n; i++) { const w = rnd() * 2 - 1; p = 0.97 * p + 0.03 * w; out[i] = w * 0.6 + p * 4; }
  return out;
}

// Equal-power pan: [left, right] gains for pan in [-1, 1].
const panGains = (pan) => { const a = (pan + 1) * Math.PI / 4; return [Math.cos(a), Math.sin(a)]; };

// One shaped tone added to the mix: frequency from f0 toward f1 (exponential),
// a quick linear rise, then an exponential fall to silence at `dur`. (Pitch
// and fall are stepped by a constant ratio per sample: no pow or exp inside.)
function tone(mix, t, dur, f0, f1, amp, attack, pan, send = null, sendAmt = 0) {
  const r = mix.rate, L = mix.L, R = mix.R;
  const i0 = Math.round(t * r), n = Math.round(dur * r), na = Math.max(1, Math.round(attack * r));
  const end = Math.min(n, L.length - i0);
  const [gl, gr] = panGains(pan);
  let w = 2 * Math.PI * f0 / r, ph = 0, env = amp;
  const wStep = Math.pow(f1 / f0, 1 / n), fall = Math.exp(Math.log(0.0001 / amp) / Math.max(1, n - na)), rise = amp / na;
  for (let k = 0; k < end; k++) {
    ph += w; w *= wStep;
    let e;
    if (k < na) e = rise * k; else { e = env; env *= fall; }
    const v = Math.sin(ph) * e, j = i0 + k;
    L[j] += v * gl;
    R[j] += v * gr;
    if (send) send[j] += v * sendAmt;
  }
}

// A bird's whistle: a pure tone gliding from f0 to f1 with a smooth rise and
// fall (no click and no pluck), added to the mix and to a send.
function whistle(mix, t, dur, f0, f1, amp, pan, send, sendAmt) {
  const r = mix.rate, L = mix.L, R = mix.R;
  const i0 = Math.round(t * r), n = Math.round(dur * r), end = Math.min(n, L.length - i0);
  const [gl, gr] = panGains(pan);
  const na = Math.max(1, Math.round(Math.min(0.3 * n, 0.012 * r))), nr = Math.max(1, Math.round(0.45 * n)), rs = n - nr;
  let w = 2 * Math.PI * f0 / r, ph = 0;
  const wStep = Math.pow(f1 / f0, 1 / n);
  for (let k = 0; k < end; k++) {
    ph += w; w *= wStep;
    let e = amp;
    if (k < na) e *= 0.5 - 0.5 * Math.cos(Math.PI * k / na);
    else if (k > rs) e *= 0.5 + 0.5 * Math.cos(Math.PI * (k - rs) / nr);
    const v = Math.sin(ph) * e, j = i0 + k;
    L[j] += v * gl;
    R[j] += v * gr;
    send[j] += v * sendAmt;
  }
}

// A small room (a few comb and all-pass filters a side), from a mono send into the mix.
function reverb(mix, send, { size = 1, damp = 0.3, feedback = 0.78, wet = 0.3 } = {}) {
  const s = mix.rate / 44100, n = send.length, d1 = 1 - damp;
  const side = (out, combs, alls) => {
    const cb = combs.map((d) => new Float32Array(Math.max(1, Math.round(d * s * size))));
    const ab = alls.map((d) => new Float32Array(Math.max(1, Math.round(d * s))));
    const ci = new Int32Array(cb.length), cl = new Float64Array(cb.length), ai = new Int32Array(ab.length);
    for (let i = 0; i < n; i++) {
      const x = send[i] * 0.25;
      let y = 0;
      for (let c = 0; c < cb.length; c++) {
        const b = cb[c];
        let j = ci[c];
        const o = b[j];
        const lp = o * d1 + cl[c] * damp;
        cl[c] = lp;
        b[j] = x + lp * feedback;
        if (++j === b.length) j = 0;
        ci[c] = j;
        y += o;
      }
      for (let a = 0; a < ab.length; a++) {
        const b = ab[a];
        let j = ai[a];
        const o = b[j];
        b[j] = y + o * 0.5;
        if (++j === b.length) j = 0;
        ai[a] = j;
        y = o - y * 0.5;
      }
      out[i] += y * wet;
    }
  };
  side(mix.L, [1116, 1277, 1422, 1557], [556, 441]);
  side(mix.R, [1139, 1300, 1445, 1580], [579, 464]);
}

// ---------------------------------------------------------------- nature

function buildNature(mix) {
  const r = mix.rate, n = mix.L.length;
  // How full the stream runs: a slow, small swell, softening twice into a
  // brief lull (a few seconds each, a little apart from the loop's join).
  const swell = wander(0.82, 1, 21, 0.7);
  const lulls = [[8.8, 3.0, 0.6], [20.6, 3.4, 0.66]];   // centre (s), width (s), depth
  const flow = (t) => {
    let f = swell(t);
    for (const [c, w, d] of lulls) {
      const x = (t - c) / (w / 2);
      if (x > -1 && x < 1) f *= 1 - d * 0.5 * (1 + Math.cos(Math.PI * x));
    }
    return f;
  };
  // The water's murmur: low noise only (two lowpasses, no hiss above about
  // a kilohertz), each side its own, gently rippling.
  const ripple = wander(0.8, 1, 23, 2.2);
  for (let c = 0; c < 2; c++) {
    const out = c ? mix.R : mix.L;
    const bed = noise(11 + c, n);
    const lp1 = new Biquad('lowpass', 760, 0.7, r), lp2 = new Biquad('lowpass', 980, 0.6, r), hp = new Biquad('highpass', 90, 0.7, r);
    let g = 0;
    for (let i = 0; i < n; i++) {
      if ((i & 63) === 0) { const t = i / r; g = 0.075 * flow(t) * ripple(t); }
      out[i] += hp.run(lp2.run(lp1.run(bed[i]))) * g;
    }
  }
  // The flowing water itself: small low bubbles and gurgles, about twenty a
  // second when it runs full, fewer and fainter in a lull.
  {
    const rnd = seeded(31);
    let t = 0.02;
    const end = n / r - 0.15;
    while (t < end) {
      const f = flow(t);
      const hi = rnd() < 0.06;
      const f0 = hi ? 900 + rnd() * 500 : 240 + rnd() * rnd() * 720;
      const dur = 0.03 + rnd() * 0.07;
      const f1 = f0 * (1.15 + rnd() * 0.45), pan = (rnd() * 2 - 1) * 0.75;
      const amp = (hi ? 0.008 : 0.014 + rnd() * rnd() * 0.03) * f;
      tone(mix, t, dur, f0, f1, amp, 0.004, pan);
      t += -Math.log(1 - rnd() * 0.999) / (6 + 16 * f * f);
    }
  }
  // Birds: six short calls across the loop, with pauses between them (one in
  // each lull), near and far, left and right, in a soft space.
  {
    const send = new Float32Array(n);
    const rnd = seeded(61);
    const calls = [
      [4.4, 'pair', -0.5, 1], [9.0, 'chirp', 0.45, 0.8], [13.7, 'trill', -0.2, 0.7],
      [18.1, 'rise', 0.6, 0.9], [21.2, 'pair', 0.2, 0.65], [26.6, 'chirp', -0.6, 0.85],
    ];
    for (const [at, kind, pan, near] of calls) {
      const t0 = at + (rnd() - 0.5) * 0.4;
      const call = (t, dur, f0, f1, amp) => {
        whistle(mix, t, dur, f0, f1, amp, pan, send, 0.5);
        whistle(mix, t, dur * 0.8, f0 * 2, f1 * 2, amp * 0.07, pan, send, 0.5);
      };
      if (kind === 'pair') {
        // a clear two-note whistle, the second lower
        const f = 3100 + rnd() * 400;
        call(t0, 0.2, f, f * 0.96, 0.034 * near);
        call(t0 + 0.3, 0.24, f * 0.84, f * 0.8, 0.03 * near);
      } else if (kind === 'chirp') {
        // three quick rising chirps
        const f = 2900 + rnd() * 400;
        for (let j = 0; j < 3; j++) call(t0 + j * 0.13, 0.075, f * (1 + 0.04 * j), f * 1.35, 0.04 * near);
      } else if (kind === 'trill') {
        // a short run of falling chirps
        const k = 7, f = 3600 + rnd() * 400, step = 1 / 15;
        for (let j = 0; j < k; j++) call(t0 + j * step, 0.05, f, f * 0.78, 0.036 * near * (1 - 0.3 * j / k));
      } else {
        // one slurred rising whistle and a short lower note
        const f = 2500 + rnd() * 300;
        call(t0, 0.34, f, f * 1.36, 0.03 * near);
        call(t0 + 0.42, 0.12, f * 1.1, f * 1.02, 0.026 * near);
      }
    }
    reverb(mix, send, { size: 0.8, damp: 0.4, feedback: 0.7, wet: 0.3 });
  }
}

// ------------------------------------------------------------ light dance

const midi = (k) => 440 * Math.pow(2, (k - 69) / 12);

// A band-limited sawtooth step (polyBLEP), for a clean pad.
const blep = (t, dt) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};

// A hit's shape (a quick rise, then an exponential fall), made once per kind.
function shape(r, amp, len, attack) {
  const nl = Math.round(len * r), na = Math.max(1, Math.round(attack * r)), out = new Float32Array(nl);
  const fall = Math.exp(Math.log(0.0001 / amp) / Math.max(1, nl - na));
  let e = amp;
  for (let k = 0; k < nl; k++) { if (k < na) out[k] = amp * k / na; else { out[k] = e; e *= fall; } }
  return out;
}

// Add a made sound (mono) into a buffer at time t.
function place(dst, src, t, r, gain = 1) {
  const i0 = Math.round(t * r), end = Math.min(src.length, dst.length - i0);
  for (let k = 0; k < end; k++) dst[i0 + k] += src[k] * gain;
}

function buildDance(mix, L) {
  const r = mix.rate, n = mix.L.length;
  const beat = 60 / 100, bar = beat * 4, bars = Math.round(L / bar);
  const send = new Float32Array(n);
  const CHORDS = [
    { notes: [57, 60, 64, 67], root: 45 },   // Am7
    { notes: [53, 57, 60, 64], root: 41 },   // Fmaj7
    { notes: [55, 59, 60, 64], root: 48 },   // Cmaj7
    { notes: [55, 59, 62, 64], root: 43 },   // G6
  ];
  const chordAt = (b) => CHORDS[Math.floor(b / 2) % CHORDS.length];
  // (new hits only within the loop: what rings on after its end is folded
  // into its start, so a hit there would sound twice)
  const beats = Math.round(L / beat);

  // Pad: two slightly detuned saws a note, a soft filter, a slow swell, and
  // a gentle dip on every beat (the "pump").
  {
    const pad = new Float32Array(n);
    for (let b = 0; b < bars; b += 2) {
      const t = b * bar, len = bar * 2, i0 = Math.round(t * r), i1 = Math.min(n, Math.round((t + len + 0.9) * r));
      const blk = new Float32Array(i1 - i0);
      for (const k of chordAt(b).notes) {
        for (const det of [-7, 7]) {
          const dt = midi(k) * Math.pow(2, det / 1200) / r;
          let ph = (k * 0.137 + det * 0.01) % 1;
          for (let i = 0; i < blk.length; i++) {
            blk[i] += 2 * ph - 1 - blep(ph, dt);
            ph += dt; if (ph >= 1) ph -= 1;
          }
        }
      }
      for (let i = 0; i < blk.length; i++) {
        const tt = (i0 + i) / r - t;
        const env = tt < 0.5 ? tt / 0.5 : tt < len - 0.1 ? 1 : Math.max(0, 1 - (tt - (len - 0.1)) / 1.0);
        pad[i0 + i] += blk[i] * 0.03 * env;
      }
    }
    const lp = new Biquad('lowpass', 950, 0.5, r);
    for (let i = 0; i < n; i++) {
      const inBeat = ((i / r) % beat) / beat;
      const pump = inBeat < 0.6 ? 0.5 + 0.5 * inBeat / 0.6 : 1;
      const v = lp.run(pad[i]) * pump;
      mix.L[i] += v; mix.R[i] += v;
      send[i] += v * 0.5;
    }
  }

  // Drums: a soft kick on every beat; hats (open on the off-beat, light on
  // the sixteenths); a clap on two and four. Hats and clap are one noise
  // each, shaped by their hits.
  {
    // the kick, made once: a sine falling from 132 Hz to 48 Hz, and a quick fade
    const nl = Math.round(0.34 * r), nb = Math.round(0.13 * r), kick = shape(r, 0.55, 0.34, 0.004);
    {
      let ph = 0, w = 2 * Math.PI * 132 / r;
      const step = Math.pow(48 / 132, 1 / nb);
      for (let k = 0; k < nl; k++) { ph += w; if (k < nb) w *= step; kick[k] *= Math.sin(ph); }
    }
    const hatEnv = new Float32Array(n), clapEnv = new Float32Array(n);
    const open = shape(r, 0.1, 0.09, 0.002), tick = shape(r, 0.03, 0.03, 0.002), tick2 = shape(r, 0.04, 0.03, 0.002);
    const clapHit = shape(r, 0.11, 0.012, 0.001), clapTail = shape(r, 0.1, 0.17, 0.002);
    const mono = new Float32Array(n);
    for (let q = 0; q < beats; q++) {
      const t = q * beat;
      place(mono, kick, t, r);
      place(hatEnv, open, t + beat / 2, r);
      place(hatEnv, tick, t + beat / 4, r);
      place(hatEnv, tick2, t + beat * 3 / 4, r);
      if (q % 2 === 1) {
        for (const d of [0, 0.011, 0.022]) place(clapEnv, clapHit, t + d, r);
        place(clapEnv, clapTail, t + 0.033, r);
      }
    }
    const hatN = noise(81, n), hp = new Biquad('highpass', 7200, 0.7, r);
    const clapN = noise(82, n), bp = new Biquad('bandpass', 1500, 0.9, r);
    const [hl, hr] = panGains(-0.12);
    for (let i = 0; i < n; i++) {
      const h = hp.run(hatN[i]) * hatEnv[i];
      const c = bp.run(clapN[i]) * clapEnv[i];
      mix.L[i] += mono[i] + h * hl + c; mix.R[i] += mono[i] + h * hr + c;
      send[i] += c * 0.8;
    }
  }

  // Bass: the chord's root on the off-beats, a triangle with a sine an octave below.
  {
    const lp = new Biquad('lowpass', 650, 0.7, r);
    const bass = new Float32Array(n);
    for (let q = 0; q < beats; q++) {
      const t = q * beat + beat / 2, f = midi(chordAt(Math.floor(q / 4)).root);
      const i0 = Math.round(t * r), nl = Math.round(beat * 0.45 * r), nh = Math.round(beat * 0.32 * r), na = Math.round(0.01 * r);
      let p1 = 0, p2 = 0;
      for (let k = 0; k < nl && i0 + k < n; k++) {
        p1 += f / r; if (p1 >= 1) p1 -= 1;
        p2 += f / 2 / r; if (p2 >= 1) p2 -= 1;
        const tri = 1 - 4 * Math.abs(p1 - 0.5);
        const env = k < na ? k / na : k < nh ? 1 : 1 - (k - nh) / (nl - nh);
        bass[i0 + k] += (tri + Math.sin(2 * Math.PI * p2)) * 0.16 * env;
      }
    }
    for (let i = 0; i < n; i++) { const v = lp.run(bass[i]); mix.L[i] += v; mix.R[i] += v; }
  }

  // Mallet melody: chord tones an octave or two up, on eighths; the same
  // figure each pair of bars, with a small change in the second half.
  {
    const rnd = seeded(91);
    const figure = [];
    for (let s = 0; s < 16; s++) if (s === 0 || rnd() < 0.5) figure.push([s, Math.floor(rnd() * 4), rnd() < 0.3 ? 24 : 12]);
    for (let b = 0; b < bars; b += 2) {
      const ch = chordAt(b), late = b >= bars / 2;
      for (const [s, i, up] of figure) {
        const t = b * bar + s * beat / 2;
        const f = midi(ch.notes[(i + (late && s > 8 ? 1 : 0)) % 4] + up);
        tone(mix, t, 0.42, f, f, 0.06, 0.004, 0.15, send, 0.7);
        tone(mix, t, 0.09, f * 3.98, f * 3.98, 0.012, 0.002, 0.15);
      }
    }
  }

  reverb(mix, send, { size: 1, damp: 0.3, feedback: 0.8, wet: 0.32 });
}
