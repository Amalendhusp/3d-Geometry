// A small MP4 writer for the Making Replay video: one H.264 video track and,
// when a sound is chosen, one audio track (AAC, or Opus where the browser
// has no AAC encoder), with the WebCodecs encoders that feed it.
//
// The file is "fast start": the index (moov) comes before the media data, so
// a phone can start playing it at once. One chunk per track, constant frame
// rate; composition offsets (ctts) are written only if the encoder reorders
// frames.

const enc = new TextEncoder();

class Bytes {
  constructor() { this.parts = []; this.size = 0; }
  u8(n) { this.push([n & 255]); }
  u16(n) { this.push([(n >>> 8) & 255, n & 255]); }
  u32(n) { this.push([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
  i32(n) { this.u32(n >>> 0); }
  str(s) { this.push(enc.encode(s)); }
  zeros(n) { this.push(new Uint8Array(n)); }
  push(a) { const u = a instanceof Uint8Array ? a : Uint8Array.from(a); this.parts.push(u); this.size += u.length; }
  bytes() { const out = new Uint8Array(this.size); let o = 0; for (const p of this.parts) { out.set(p, o); o += p.length; } return out; }
}

// A box: 4-byte size, 4-character type, then the body written by `fill`.
function box(type, fill) {
  const b = new Bytes();
  fill(b);
  const body = b.bytes();
  const out = new Bytes();
  out.u32(body.length + 8);
  out.str(type);
  out.push(body);
  return out.bytes();
}
const full = (type, version, flags, fill) => box(type, (b) => { b.u8(version); b.u8(flags >>> 16); b.u16(flags & 0xffff); fill(b); });
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

// samples: [{ data: Uint8Array, key: boolean, pts: microseconds }] in decode
// order. audio (optional): { kind: 'aac' | 'opus', rate, channels, desc,
// samples: [{ data, dur (in 1/rate) }], preskip }. Returns a Blob (video/mp4).
export function muxMP4({ width, height, fps, avcC, samples, audio = null }) {
  const TS = 90000;
  const dur = Math.round(TS / fps);
  const n = samples.length;
  const mediaDur = n * dur;
  const aud = audio && audio.samples && audio.samples.length ? audio : null;
  const audDur = aud ? aud.samples.reduce((s, x) => s + x.dur, 0) : 0;
  // (the sound as long as it was made: the encoder's last frame is padded)
  const audMovie = aud ? Math.round(Math.min((audDur - (aud.preskip || 0)) / aud.rate, aud.seconds || Infinity) * 1000) : 0;
  const movieDur = Math.max(Math.round((mediaDur / TS) * 1000), audMovie);
  // Presentation order differs from decode order only with B-frames.
  const offsets = samples.map((s, i) => Math.round((s.pts * TS) / 1e6) - i * dur);
  const minOff = Math.min(0, ...offsets);
  const reorder = offsets.some((o) => o !== offsets[0]);
  const ftyp = box('ftyp', (b) => { b.str('isom'); b.u32(512); for (const t of ['isom', 'iso2', 'avc1', 'mp41']) b.str(t); });

  const moovWith = (dataOffset) => box('moov', (m) => {
    m.push(full('mvhd', 0, 0, (b) => {
      b.u32(0); b.u32(0); b.u32(1000); b.u32(movieDur);
      b.u32(0x00010000); b.u16(0x0100); b.u16(0); b.zeros(8);
      for (const v of MATRIX) b.u32(v);
      b.zeros(24); b.u32(aud ? 3 : 2);
    }));
    m.push(box('trak', (t) => {
      t.push(full('tkhd', 0, 3, (b) => {
        b.u32(0); b.u32(0); b.u32(1); b.u32(0); b.u32(movieDur);
        b.zeros(8); b.u16(0); b.u16(0); b.u16(0); b.u16(0);
        for (const v of MATRIX) b.u32(v);
        b.u32(width << 16); b.u32(height << 16);
      }));
      t.push(box('mdia', (md) => {
        md.push(full('mdhd', 0, 0, (b) => { b.u32(0); b.u32(0); b.u32(TS); b.u32(mediaDur); b.u16(0x55c4); b.u16(0); }));
        md.push(full('hdlr', 0, 0, (b) => { b.u32(0); b.str('vide'); b.zeros(12); b.str('VideoHandler'); b.u8(0); }));
        md.push(box('minf', (mi) => {
          mi.push(full('vmhd', 0, 1, (b) => { b.u16(0); b.zeros(6); }));
          mi.push(box('dinf', (di) => di.push(full('dref', 0, 0, (b) => { b.u32(1); b.push(full('url ', 0, 1, () => {})); }))));
          mi.push(box('stbl', (st) => {
            st.push(full('stsd', 0, 0, (b) => {
              b.u32(1);
              b.push(box('avc1', (a) => {
                a.zeros(6); a.u16(1);
                a.u16(0); a.u16(0); a.zeros(12);
                a.u16(width); a.u16(height);
                a.u32(0x00480000); a.u32(0x00480000); a.u32(0); a.u16(1);
                const name = enc.encode('Paper Fold Studio').slice(0, 31);
                a.u8(name.length); a.push(name); a.zeros(31 - name.length);
                a.u16(0x0018); a.u16(0xffff);
                a.push(box('avcC', (c) => c.push(avcC)));
                a.push(box('pasp', (p) => { p.u32(1); p.u32(1); }));
              }));
            }));
            st.push(full('stts', 0, 0, (b) => { b.u32(1); b.u32(n); b.u32(dur); }));
            if (reorder) {
              // (runs of equal offsets; version 1 allows the negative ones)
              const runs = [];
              for (const o of offsets) { const v = o - minOff; const last = runs[runs.length - 1]; if (last && last[1] === v) last[0]++; else runs.push([1, v]); }
              st.push(full('ctts', 0, 0, (b) => { b.u32(runs.length); for (const [c, v] of runs) { b.u32(c); b.u32(v); } }));
            }
            const keys = [];
            samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
            if (keys.length < n) st.push(full('stss', 0, 0, (b) => { b.u32(keys.length); for (const k of keys) b.u32(k); }));
            st.push(full('stsc', 0, 0, (b) => { b.u32(1); b.u32(1); b.u32(n); b.u32(1); }));
            st.push(full('stsz', 0, 0, (b) => { b.u32(0); b.u32(n); for (const s of samples) b.u32(s.data.length); }));
            st.push(full('stco', 0, 0, (b) => { b.u32(1); b.u32(dataOffset); }));
          }));
        }));
      }));
      // With reordered frames, an edit list starts the presentation at the
      // first frame shown.
      if (reorder && minOff !== 0) {
        t.push(box('edts', (e) => e.push(full('elst', 0, 0, (b) => { b.u32(1); b.u32(movieDur); b.u32(-minOff >>> 0); b.u16(1); b.u16(0); }))));
      }
    }));
    if (aud) m.push(audioTrak(aud, audDur, audMovie, dataOffset + videoBytes));
  });

  const videoBytes = samples.reduce((s, x) => s + x.data.length, 0);
  const audioBytes = aud ? aud.samples.reduce((s, x) => s + x.data.length, 0) : 0;
  const probe = moovWith(0);
  const moov = moovWith(ftyp.length + probe.length + 8);
  const mdatHead = new Bytes();
  mdatHead.u32(videoBytes + audioBytes + 8);
  mdatHead.str('mdat');
  return new Blob([ftyp, moov, mdatHead.bytes(), ...samples.map((s) => s.data), ...(aud ? aud.samples.map((s) => s.data) : [])], { type: 'video/mp4' });
}

// The audio track: one chunk at `offset`, in units of 1/rate.
function audioTrak(a, mediaDur, movieDur, offset) {
  const n = a.samples.length;
  return box('trak', (t) => {
    t.push(full('tkhd', 0, 3, (b) => {
      b.u32(0); b.u32(0); b.u32(2); b.u32(0); b.u32(movieDur);
      b.zeros(8); b.u16(0); b.u16(1); b.u16(0x0100); b.u16(0);
      for (const v of MATRIX) b.u32(v);
      b.u32(0); b.u32(0);
    }));
    // (Opus: the edit list skips the encoder's pre-roll, as the format asks)
    if (a.preskip) t.push(box('edts', (e) => e.push(full('elst', 0, 0, (b) => { b.u32(1); b.u32(movieDur); b.u32(a.preskip); b.u16(1); b.u16(0); }))));
    t.push(box('mdia', (md) => {
      md.push(full('mdhd', 0, 0, (b) => { b.u32(0); b.u32(0); b.u32(a.rate); b.u32(mediaDur); b.u16(0x55c4); b.u16(0); }));
      md.push(full('hdlr', 0, 0, (b) => { b.u32(0); b.str('soun'); b.zeros(12); b.str('SoundHandler'); b.u8(0); }));
      md.push(box('minf', (mi) => {
        mi.push(full('smhd', 0, 0, (b) => { b.u16(0); b.u16(0); }));
        mi.push(box('dinf', (di) => di.push(full('dref', 0, 0, (b) => { b.u32(1); b.push(full('url ', 0, 1, () => {})); }))));
        mi.push(box('stbl', (st) => {
          st.push(full('stsd', 0, 0, (b) => {
            b.u32(1);
            b.push(box(a.kind === 'opus' ? 'Opus' : 'mp4a', (s) => {
              s.zeros(6); s.u16(1);
              s.zeros(8);
              s.u16(a.channels); s.u16(16); s.u16(0); s.u16(0);
              s.u32((a.rate & 0xffff) * 65536);
              if (a.kind === 'opus') s.push(box('dOps', (d) => { d.u8(0); d.u8(a.channels); d.u16(a.preskip || 0); d.u32(a.inputRate || a.rate); d.u16(0); d.u8(0); }));
              else s.push(esds(a.desc, a.bitrate || 128000));
            }));
          }));
          // (frames of equal length in runs)
          const runs = [];
          for (const s of a.samples) { const last = runs[runs.length - 1]; if (last && last[1] === s.dur) last[0]++; else runs.push([1, s.dur]); }
          st.push(full('stts', 0, 0, (b) => { b.u32(runs.length); for (const [c, d] of runs) { b.u32(c); b.u32(d); } }));
          st.push(full('stsc', 0, 0, (b) => { b.u32(1); b.u32(1); b.u32(n); b.u32(1); }));
          st.push(full('stsz', 0, 0, (b) => { b.u32(0); b.u32(n); for (const s of a.samples) b.u32(s.data.length); }));
          st.push(full('stco', 0, 0, (b) => { b.u32(1); b.u32(offset); }));
        }));
      }));
    }));
  });
}

// AAC's elementary stream descriptor, holding its AudioSpecificConfig.
function esds(asc, bitrate) {
  const desc = (tag, body) => [tag, body.length, ...body];
  const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const dsi = desc(0x05, [...asc]);
  const dcd = desc(0x04, [0x40, 0x15, 0, 0, 0, ...u32(bitrate), ...u32(bitrate), ...dsi]);
  const es = desc(0x03, [0, 0, 0, ...dcd, ...desc(0x06, [0x02])]);
  return full('esds', 0, 0, (b) => b.push(es));
}

// AAC-LC's AudioSpecificConfig, for an encoder that gives none.
function ascFor(rate, channels) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const fi = Math.max(0, rates.indexOf(rate));
  return Uint8Array.from([(2 << 3) | (fi >> 1), ((fi & 1) << 7) | (channels << 3)]);
}

const u8of = (d) => new Uint8Array(d instanceof ArrayBuffer ? d.slice(0) : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));

// The first audio encoding this browser can make: AAC (plays everywhere),
// else Opus. null without WebCodecs audio.
export async function findAudio(rate = 48000, channels = 2) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const tries = [
    { kind: 'aac', config: { codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: channels, bitrate: 160000, aac: { format: 'aac' } } },
    { kind: 'aac', config: { codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: channels, bitrate: 160000 } },
    { kind: 'opus', config: { codec: 'opus', sampleRate: rate, numberOfChannels: channels, bitrate: 128000 } },
  ];
  for (const t of tries) {
    try {
      const s = await AudioEncoder.isConfigSupported(t.config);
      if (s && s.supported) return { kind: t.kind, config: s.config || t.config };
    } catch { /* try the next */ }
  }
  return null;
}

// Encode an AudioBuffer for muxMP4's audio track.
export async function encodeAudio(buf, found) {
  const { kind, config } = found;
  const rate = buf.sampleRate, ch = buf.numberOfChannels;
  const out = [];
  let desc = null, failed = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !desc) desc = u8of(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      out.push({ data, pts: chunk.timestamp, dur: chunk.duration });
    },
    error: (e) => { failed = e; },
  });
  enc.configure(config);
  const step = 4800;
  for (let o = 0; o < buf.length; o += step) {
    if (failed) break;
    const m = Math.min(step, buf.length - o);
    const data = new Float32Array(m * ch);
    for (let c = 0; c < ch; c++) data.set(buf.getChannelData(c).subarray(o, o + m), c * m);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: m, numberOfChannels: ch, timestamp: Math.round((o / rate) * 1e6), data });
    try { enc.encode(ad); } finally { ad.close(); }
    while (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
  }
  await enc.flush();
  enc.close();
  if (failed) throw failed;
  if (!out.length) throw new Error('The audio encoder gave no output.');
  // Durations in 1/rate: AAC frames are 1024 samples; Opus frames as given
  // (20 ms), with the pre-roll from its header (OpusHead), 312 if none.
  let preskip = 0, inputRate = rate;
  if (kind === 'opus') {
    preskip = desc && desc.length >= 12 ? desc[10] | (desc[11] << 8) : 312;
    if (desc && desc.length >= 16) inputRate = (desc[12] | (desc[13] << 8) | (desc[14] << 16) | (desc[15] << 24)) >>> 0;
  }
  const samples = out.map((s) => ({ data: s.data, dur: kind === 'aac' ? 1024 : Math.max(1, Math.round(((s.dur || 20000) * 48000) / 1e6)) }));
  return {
    kind, channels: ch, samples, preskip, inputRate, seconds: buf.duration,
    rate: kind === 'opus' ? 48000 : rate,
    desc: kind === 'aac' ? (desc && desc.length >= 2 ? desc : ascFor(rate, ch)) : desc,
    bitrate: config.bitrate || 128000,
    codec: kind === 'aac' ? 'mp4a.40.2' : 'opus',
  };
}

// The H.264 level for a frame size (macroblocks per frame, at up to 30 fps).
function levelFor(w, h) {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  if (mbs <= 1620) return '1E';
  if (mbs <= 3600) return '1F';
  if (mbs <= 5120) return '20';
  if (mbs <= 8192) return '28';
  return '33';
}

// The first H.264 configuration this browser can encode at (w, h), or null.
// Constrained Baseline first: it has no reordered frames and plays everywhere.
export async function findH264(w, h, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const lvl = levelFor(w, h);
  for (const codec of [`avc1.42E0${lvl}`, `avc1.4D40${lvl}`, `avc1.6400${lvl}`]) {
    for (const hw of ['no-preference', 'prefer-software']) {
      const config = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: 'avc' }, hardwareAcceleration: hw };
      try {
        const s = await VideoEncoder.isConfigSupported(config);
        if (s && s.supported) return s.config || config;
      } catch { /* try the next */ }
    }
  }
  return null;
}

// An encoder session: add(canvas) per frame, then finish() → Blob.
export function h264Writer(config, fps) {
  const samples = [];
  let avcC = null, failed = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) {
        const d = meta.decoderConfig.description;
        avcC = new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', pts: chunk.timestamp });
    },
    error: (e) => { failed = e; },
  });
  encoder.configure(config);
  let i = 0;
  const gop = Math.round(fps * 2);
  return {
    async add(canvas) {
      if (failed) throw failed;
      // (keep the encoder's queue short: memory on phones)
      while (encoder.encodeQueueSize > 3) await new Promise((r) => setTimeout(r, 4));
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      try { encoder.encode(frame, { keyFrame: i % gop === 0 }); } finally { frame.close(); }
      i++;
    },
    async finish(audio = null) {
      await encoder.flush();
      encoder.close();
      if (failed) throw failed;
      if (!avcC || !samples.length) throw new Error('The video encoder gave no output.');
      return muxMP4({ width: config.width, height: config.height, fps, avcC, samples, audio });
    },
    // (the encoded video, to put with another sound later without making it again)
    parts() { return { width: config.width, height: config.height, fps, avcC, samples }; },
    abort() { try { encoder.close(); } catch { /* closed */ } },
    get frames() { return i; },
  };
}
