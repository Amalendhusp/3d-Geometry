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
    m.push(mvhd(movieDur, aud ? 3 : 2));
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

const mvhd = (movieDur, next) => full('mvhd', 0, 0, (b) => {
  b.u32(0); b.u32(0); b.u32(1000); b.u32(movieDur);
  b.u32(0x00010000); b.u16(0x0100); b.u16(0); b.zeros(8);
  for (const v of MATRIX) b.u32(v);
  b.zeros(24); b.u32(next);
});

// The audio track alone, as muxMP4 writes it (the same sample entry, frames
// and timing) in an M4A: to hear the replay's sound as a player reads it.
export function muxM4A(audio) {
  const audDur = audio.samples.reduce((s, x) => s + x.dur, 0);
  const audMovie = Math.round(Math.min((audDur - (audio.preskip || 0)) / audio.rate, audio.seconds || Infinity) * 1000);
  const ftyp = box('ftyp', (b) => { b.str('M4A '); b.u32(512); for (const t of ['isom', 'iso2', 'M4A ', 'mp41']) b.str(t); });
  const moovWith = (off) => box('moov', (m) => { m.push(mvhd(audMovie, 3)); m.push(audioTrak(audio, audDur, audMovie, off)); });
  const bytes = audio.samples.reduce((s, x) => s + x.data.length, 0);
  const moov = moovWith(ftyp.length + moovWith(0).length + 8);
  const head = new Bytes();
  head.u32(bytes + 8);
  head.str('mdat');
  return new Blob([ftyp, moov, head.bytes(), ...audio.samples.map((s) => s.data)], { type: 'audio/mp4' });
}

// Whether the replay's sound track plays: the track as the MP4 holds it,
// decoded by this browser (as a player would), heard against the sound it
// was made from, a quarter second at a time. Resolves { ok: true }, { ok:
// false, why } or, where this browser cannot decode it here, { ok: null }.
export async function checkAudio(audio, src) {
  const RATE = 48000;
  let got = null, how = '';
  const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  if (OAC) {
    try {
      const data = await muxM4A(audio).arrayBuffer();
      const ctx = new OAC(1, 1, RATE);
      got = await new Promise((res, rej) => {
        const p = ctx.decodeAudioData(data, res, rej);
        if (p && typeof p.then === 'function') p.then(res, rej);
      });
      how = 'file';
    } catch { got = null; }
  }
  // (where the file did not decode, its frames through WebCodecs: a decoder
  // that takes this codec and still cannot read them means a broken track)
  if (!got && typeof AudioDecoder !== 'undefined') {
    const cfg = decoderConfig(audio);
    const can = await AudioDecoder.isConfigSupported(cfg).then((r) => !!(r && r.supported), () => false);
    if (can) {
      try { got = await decodeTrack(audio, cfg); how = 'decoder'; } catch { got = null; }
      // (Safari's AAC decoder may take only its own form of the config, the
      // ES_Descriptor its encoder gives: the frames are what is checked here,
      // and the file keeps the standard config players read)
      if (!got && audio.kind === 'aac') {
        try { got = await decodeTrack(audio, { ...cfg, description: esDescriptor(audio.desc) }); how = 'decoder'; } catch { got = null; }
      }
      if (!got) return { ok: false, how: 'decoder', why: 'the sound track in the file cannot be decoded' };
    }
  }
  if (!got) return { ok: null, why: 'This browser cannot check the sound here.' };
  const env = (b) => {
    const n = b.length, ch = b.numberOfChannels, k = Math.round(b.sampleRate / 4), e = [];
    const data = [];
    for (let c = 0; c < ch; c++) data.push(b.getChannelData(c));
    for (let o = 0; o + k <= n; o += k) {
      let s = 0;
      for (let i = o; i < o + k; i += 4) { let v = 0; for (let c = 0; c < ch; c++) v += data[c][i]; v /= ch; s += v * v; }
      e.push(Math.sqrt(s / Math.ceil(k / 4)));
    }
    return e;
  };
  const a = env(src), b = env(got);
  if (got.duration < src.duration - 0.6) return { ok: false, how, why: `the sound in the file stops after ${Math.floor(got.duration)} of ${Math.round(src.duration)} seconds` };
  let heard = 0, loud = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 0.01) continue;
    loud++;
    if ((b[i] || 0) > a[i] * 0.25) heard++;
  }
  if (loud && heard < loud * 0.85) return { ok: false, how, why: heard ? 'parts of the sound track in the file are silent' : 'the sound track in the file is silent' };
  return { ok: true, how };
}

// The decoder config the file's sample entry gives.
function decoderConfig(audio) {
  const cfg = { codec: audio.codec, sampleRate: audio.kind === 'opus' ? 48000 : audio.rate, numberOfChannels: audio.channels };
  if (audio.desc) cfg.description = audio.kind === 'opus' ? opusHead(audio) : audio.desc;
  return cfg;
}

// The track's frames through WebCodecs, with the config the file holds.
async function decodeTrack(audio, cfg = decoderConfig(audio)) {
  const parts = [];
  let failed = null;
  const dec = new AudioDecoder({
    output: (d) => {
      const n = d.numberOfFrames, x = new Float32Array(n), t = new Float32Array(n);
      for (let c = 0; c < d.numberOfChannels; c++) { d.copyTo(t, { planeIndex: c, format: 'f32-planar' }); for (let i = 0; i < n; i++) x[i] += t[i] / d.numberOfChannels; }
      parts.push(x);
      d.close();
    },
    error: (e) => { failed = e; },
  });
  dec.configure(cfg);
  let t = 0;
  for (const s of audio.samples) {
    if (failed) break;
    dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((t / audio.rate) * 1e6), data: s.data }));
    t += s.dur;
  }
  await dec.flush();
  dec.close();
  if (failed) throw failed;
  const n = parts.reduce((s, p) => s + p.length, 0);
  const all = new Float32Array(n);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const sr = cfg.sampleRate;
  return { length: n, duration: n / sr, sampleRate: sr, numberOfChannels: 1, getChannelData: () => all };
}

// Opus's identification header, from the track's dOps.
function opusHead(a) {
  const h = new Uint8Array(19);
  h.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, a.channels]);
  h[10] = a.preskip & 255; h[11] = a.preskip >> 8;
  const r = a.inputRate || 48000;
  h[12] = r & 255; h[13] = (r >> 8) & 255; h[14] = (r >> 16) & 255; h[15] = r >>> 24;
  return h;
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

// AAC's AudioSpecificConfig from an encoder's description, as the WebCodecs
// AAC registration asks (the config itself), or as Safari gives it: Core
// Audio's magic cookie, an ES_Descriptor holding the config (03 80 80 80 …),
// or a whole esds box. null where none fits the sound: an esds holding the
// wrong bytes leaves the sound track silent in every player.
export function aacASC(d, rate, channels) {
  if (!d || d.length < 2) return null;
  let u = d instanceof Uint8Array ? d : new Uint8Array(d);
  if (u.length > 12 && u[4] === 0x65 && u[5] === 0x73 && u[6] === 0x64 && u[7] === 0x73) u = u.subarray(12);
  else if (u.length > 5 && !u[0] && !u[1] && !u[2] && !u[3] && u[4] === 0x03) u = u.subarray(4);
  // (a config's first byte holds the object type, 1 or more, above 7)
  if (u[0] < 8) u = dsiOf(u);
  return u && ascFits(u, rate, channels) ? Uint8Array.from(u) : null;
}

// A descriptor (ISO 14496-1): tag, length in 1 to 4 bytes of 7 bits, body.
function descAt(u, p) {
  if (p + 2 > u.length) return null;
  const tag = u[p++];
  let len = 0, b = 0, k = 0;
  do { b = u[p++]; len = (len << 7) | (b & 0x7f); } while ((b & 0x80) && ++k < 4 && p < u.length);
  return { tag, start: p, end: Math.min(u.length, p + len) };
}

// The DecoderSpecificInfo (the config) inside an ES_Descriptor or a
// DecoderConfigDescriptor, or null.
function dsiOf(u) {
  const find = (from, to, tag) => {
    for (let p = from; p < to;) { const d = descAt(u, p); if (!d || d.end <= p) return null; if (d.tag === tag) return d; p = d.end; }
    return null;
  };
  const d = descAt(u, 0);
  if (!d) return null;
  if (d.tag === 0x05) return u.subarray(d.start, d.end);
  let dcd = d.tag === 0x04 ? d : null;
  if (d.tag === 0x03) {
    let p = d.start + 2;
    const fl = u[p++];
    if (fl & 0x80) p += 2;
    if (fl & 0x40) p += 1 + u[p];
    if (fl & 0x20) p += 2;
    dcd = find(p, d.end, 0x04);
  }
  const dsi = dcd && find(dcd.start + 13, dcd.end, 0x05);
  return dsi ? u.subarray(dsi.start, dsi.end) : null;
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

// An AAC config for this sound: an AAC object type, its sample rate (or half
// of it, for HE-AAC's core), and its channels.
function ascFits(u, rate, channels) {
  if (u.length < 2) return false;
  const aot = u[0] >> 3;
  if (![1, 2, 3, 4, 5, 29].includes(aot)) return false;
  const fi = ((u[0] & 7) << 1) | (u[1] >> 7);
  if (fi === 15) return u.length >= 5;
  if (fi > 12) return false;
  const r = AAC_RATES[fi], cc = (u[1] >> 3) & 15;
  if (rate && r !== rate && r * 2 !== rate) return false;
  return cc >= 1 && cc <= 7 && (!channels || channels > 2 || cc === channels);
}

// Frames that came with ADTS headers (an encoder that ignores `format`): the
// headers taken off, as MP4 holds raw frames, and the config they give.
function unADTS(samples) {
  const h = samples.length && samples[0].data;
  if (!h || h.length < 7 || h[0] !== 0xff || (h[1] & 0xf6) !== 0xf0) return null;
  const prof = (h[2] >> 6) + 1, fi = (h[2] >> 2) & 15, cc = ((h[2] & 1) << 2) | (h[3] >> 6);
  for (const s of samples) {
    const b = s.data;
    if (b.length < 7 || b[0] !== 0xff || (b[1] & 0xf6) !== 0xf0) continue;
    const hl = b[1] & 1 ? 7 : 9;
    s.data = b.subarray(hl);
  }
  return Uint8Array.from([(prof << 3) | (fi >> 1), ((fi & 1) << 7) | (cc << 3)]);
}

// An ES_Descriptor around an AudioSpecificConfig (Core Audio's form).
function esDescriptor(asc) {
  const dsi = [0x05, asc.length, ...asc];
  const dcd = [0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...dsi];
  const body = [0, 0, 0, ...dcd, 0x06, 1, 2];
  return Uint8Array.from([0x03, body.length, ...body]);
}

// AAC-LC's AudioSpecificConfig, for an encoder that gives none.
function ascFor(rate, channels) {
  const fi = Math.max(0, AAC_RATES.indexOf(rate));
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
  // (AAC: the config as the file must hold it, whatever form the encoder
  // gave; Safari gives an ES_Descriptor, which no player reads as one)
  let descFrom = desc ? 'encoder' : 'none';
  if (kind === 'aac') {
    const fromADTS = unADTS(samples);
    const asc = aacASC(desc, rate, ch);
    if (asc && desc && asc.length !== desc.length) descFrom = 'unwrapped';
    desc = asc || (fromADTS && aacASC(fromADTS, rate, ch)) || ascFor(rate, ch);
    if (!asc) descFrom = fromADTS ? 'adts' : 'made';
  }
  return {
    kind, channels: ch, samples, preskip, inputRate, seconds: buf.duration, descFrom,
    rate: kind === 'opus' ? 48000 : rate,
    desc,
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
