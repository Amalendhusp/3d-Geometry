// Makes a background sound off the page's thread (see sound.js), so the
// app never pauses while a loop is being made.
import { makeLoop } from './soundsynth.js';

self.onmessage = (e) => {
  const { id, mode } = e.data || {};
  try {
    const { L, R } = makeLoop(mode);
    self.postMessage({ id, mode, L, R }, [L.buffer, R.buffer]);
  } catch (err) {
    self.postMessage({ id, mode, error: String((err && err.message) || err) });
  }
};

self.postMessage({ ready: true });
