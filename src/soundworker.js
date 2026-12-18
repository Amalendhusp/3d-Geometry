// Makes a background sound off the page's thread (see sound.js), so the
// app never pauses while a loop is being made.
import { makeSound } from './soundsynth.js';

self.onmessage = (e) => {
  const { id, mode } = e.data || {};
  try {
    const sound = makeSound(mode);
    const parts = sound.loop ? [sound.loop] : [...sound.beds, ...sound.calls];
    self.postMessage({ id, mode, sound }, parts.flatMap((p) => [p.L.buffer, p.R.buffer]));
  } catch (err) {
    self.postMessage({ id, mode, error: String((err && err.message) || err) });
  }
};

self.postMessage({ ready: true });
