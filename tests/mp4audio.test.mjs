// Making Replay's sound track: the AAC config the MP4 holds, whatever form
// the browser's encoder gives it in (Safari gives Core Audio's magic cookie,
// an ES_Descriptor, where WebCodecs asks for the AudioSpecificConfig), ADTS
// frames, and the audio-only M4A that the sound check decodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aacASC, encodeAudio, muxMP4, muxM4A } from '../src/solids/mp4mux.js';

const ASC = [0x11, 0x90];   // AAC-LC, 48 kHz, stereo
const L4 = (n) => [0x80, 0x80, 0x80, n];
// Core Audio's magic cookie for that config, as Safari 26 gives it
function cookie(asc = ASC) {
  const dsi = [0x05, ...L4(asc.length), ...asc];
  const dcd = [0x04, ...L4(13 + dsi.length), 0x40, 0x15, 0x00, 0x18, 0x00, 0x00, 0x02, 0x71, 0x00, 0x00, 0x02, 0x71, 0x00, ...dsi];
  const body = [0x00, 0x00, 0x00, ...dcd, 0x06, ...L4(1), 0x02];
  return Uint8Array.from([0x03, ...L4(body.length), ...body]);
}
const short = (asc = ASC) => {
  const dsi = [0x05, asc.length, ...asc];
  const dcd = [0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...dsi];
  const body = [0, 1, 0, ...dcd, 0x06, 1, 2];
  return Uint8Array.from([0x03, body.length, ...body]);
};

test('the AAC config from each form an encoder gives', () => {
  const want = Uint8Array.from(ASC);
  assert.deepEqual(aacASC(Uint8Array.from(ASC), 48000, 2), want, 'the config itself (WebCodecs)');
  assert.deepEqual(aacASC(cookie(), 48000, 2), want, 'an ES_Descriptor with 4-byte lengths (Safari)');
  assert.deepEqual(aacASC(short(), 48000, 2), want, 'an ES_Descriptor with 1-byte lengths');
  assert.deepEqual(aacASC(Uint8Array.from([0, 0, 0, 0, ...cookie()]), 48000, 2), want, "an esds box's body");
  const c = cookie(), esds = Uint8Array.from([0, 0, 0, c.length + 12, 0x65, 0x73, 0x64, 0x73, 0, 0, 0, 0, ...c]);
  assert.deepEqual(aacASC(esds, 48000, 2), want, 'a whole esds box');
  assert.deepEqual(aacASC(cookie().buffer, 48000, 2), want, 'as an ArrayBuffer');
  // what does not fit the sound
  assert.equal(aacASC(Uint8Array.from([0x03, 0x80]), 48000, 2), null, 'object type 0 (the cookie read as a config)');
  assert.equal(aacASC(Uint8Array.from([0x12, 0x10]), 48000, 2), null, '44.1 kHz for a 48 kHz sound');
  assert.equal(aacASC(Uint8Array.from([0x11, 0x88]), 48000, 2), null, 'mono for a stereo sound');
  assert.equal(aacASC(null, 48000, 2), null);
  assert.equal(aacASC(Uint8Array.from([0x05, 0x01, 0x11]), 48000, 2), null, 'a cut-off descriptor');
});

// A stand-in for the browser's AudioEncoder: `form` is how it gives its frames.
function fakeEncoder(form) {
  const frames = [Uint8Array.from([0x21, 0x10, 0x05]), Uint8Array.from([0x21, 0x10, 0x07, 0x08])];
  const adts = (f) => { const n = f.length + 7; return Uint8Array.from([0xff, 0xf1, (1 << 6) | (3 << 2) | 0, (2 << 6) | ((n >> 11) & 3), (n >> 3) & 255, ((n & 7) << 5) | 0x1f, 0xfc, ...f]); };
  globalThis.AudioData = class { constructor(o) { Object.assign(this, o); } close() {} };
  globalThis.AudioEncoder = class {
    constructor({ output }) { this.output = output; this.encodeQueueSize = 0; this.sent = false; }
    configure() {}
    encode() {
      if (this.sent) return;
      this.sent = true;
      frames.forEach((f, i) => {
        const data = form === 'adts' ? adts(f) : f;
        const chunk = { byteLength: data.length, timestamp: i * 21333, duration: 21333, copyTo: (dst) => dst.set(data) };
        const meta = i ? undefined : { decoderConfig: form === 'cookie' ? { description: cookie() } : form === 'asc' ? { description: Uint8Array.from(ASC) } : {} };
        this.output(chunk, meta);
      });
    }
    async flush() {}
    close() {}
  };
  return frames;
}
const buf = { sampleRate: 48000, numberOfChannels: 2, length: 4800, duration: 0.1, getChannelData: () => new Float32Array(4800) };
const found = { kind: 'aac', config: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 } };

// The DecoderSpecificInfo inside the file's esds (the writer's layout: one-
// byte lengths, ES_Descriptor > DecoderConfigDescriptor > the config).
function dsiInFile(bytes) {
  const i = bytes.findIndex((b, k) => b === 0x65 && bytes[k + 1] === 0x73 && bytes[k + 2] === 0x64 && bytes[k + 3] === 0x73);
  assert.ok(i > 0, 'an esds box');
  let p = i + 8;
  assert.equal(bytes[p], 0x03); p += 2 + 3;
  assert.equal(bytes[p], 0x04); p += 2 + 13;
  assert.equal(bytes[p], 0x05);
  return [...bytes.subarray(p + 2, p + 2 + bytes[p + 1])];
}

for (const form of ['asc', 'cookie', 'adts', 'none']) {
  test(`encodeAudio: the file's config and frames, with the encoder giving ${form}`, async () => {
    const frames = fakeEncoder(form);
    const a = await encodeAudio(buf, found);
    assert.deepEqual([...a.desc], ASC);
    assert.equal(a.descFrom, { asc: 'encoder', cookie: 'unwrapped', adts: 'adts', none: 'made' }[form]);
    assert.deepEqual(a.samples.map((s) => [...s.data]), frames.map((f) => [...f]), 'raw AAC frames, no ADTS headers');
    const video = { width: 32, height: 32, fps: 30, avcC: Uint8Array.from([1, 66, 0, 30, 255, 225, 0, 0, 1, 0, 0]), samples: [{ data: Uint8Array.from([0, 0, 0, 1, 0x65]), key: true, pts: 0 }] };
    const mp4 = new Uint8Array(await muxMP4({ ...video, audio: a }).arrayBuffer());
    assert.deepEqual(dsiInFile(mp4), ASC, "the MP4's esds holds the AudioSpecificConfig");
    const m4a = new Uint8Array(await muxM4A(a).arrayBuffer());
    assert.equal(String.fromCharCode(...m4a.subarray(8, 12)), 'M4A ');
    assert.deepEqual(dsiInFile(m4a), ASC, 'the M4A holds the same config');
    const soun = m4a.findIndex((b, k) => b === 0x73 && m4a[k + 1] === 0x6f && m4a[k + 2] === 0x75 && m4a[k + 3] === 0x6e);
    assert.ok(soun > 0, 'one sound track');
    assert.equal(m4a.findIndex((b, k) => b === 0x76 && m4a[k + 1] === 0x69 && m4a[k + 2] === 0x64 && m4a[k + 3] === 0x65), -1, 'and no video');
    delete globalThis.AudioEncoder; delete globalThis.AudioData;
  });
}

// The sound check where only WebCodecs decodes (no Web Audio here): a stand-in
// AudioDecoder that hears `mode` ('ok', 'silent', 'broken', or 'safari': it
// takes only Core Audio's ES_Descriptor as the config).
function fakeDecoder(mode) {
  globalThis.EncodedAudioChunk = class { constructor(o) { Object.assign(this, o); } };
  globalThis.AudioDecoder = class {
    static async isConfigSupported() { return { supported: true }; }
    constructor({ output, error }) { this.output = output; this.error = error; }
    configure(c) { this.c = c; }
    decode() {
      const d = this.c.description;
      if (mode === 'broken' || (mode === 'safari' && d[0] !== 0x03)) { this.bad = true; return; }
      const n = 1024;
      this.output({ numberOfFrames: n, numberOfChannels: 1, copyTo: (t) => { for (let i = 0; i < n; i++) t[i] = mode === 'silent' ? 0 : 0.3 * Math.sin(i / 5); }, close() {} });
    }
    async flush() { if (this.bad) throw new Error('cannot decode'); }
    close() {}
  };
}
const { checkAudio } = await import('../src/solids/mp4mux.js');
const tone = (sec) => { const n = Math.round(sec * 48000), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin(i / 5); return { length: n, duration: sec, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => x }; };
const track = (sec) => ({ kind: 'aac', codec: 'mp4a.40.2', rate: 48000, channels: 2, desc: Uint8Array.from(ASC), samples: Array.from({ length: Math.ceil((sec * 48000) / 1024) }, () => ({ data: Uint8Array.from([1, 2, 3]), dur: 1024 })) });

for (const [mode, ok] of [['ok', true], ['safari', true], ['silent', false], ['broken', false]]) {
  test(`the sound check: a decoder that ${{ ok: 'hears the track', safari: 'takes only Safari\'s config form', silent: 'hears silence', broken: 'cannot read the frames' }[mode]}`, async () => {
    fakeDecoder(mode);
    const r = await checkAudio(track(2), tone(2));
    assert.equal(r.ok, ok, JSON.stringify(r));
    if (!ok) assert.match(r.why, mode === 'silent' ? /silent/ : /cannot be decoded/);
    delete globalThis.AudioDecoder; delete globalThis.EncodedAudioChunk;
  });
}

test('the sound check: no decoder here means not checked (no warning)', async () => {
  const r = await checkAudio(track(1), tone(1));
  assert.equal(r.ok, null);
});
