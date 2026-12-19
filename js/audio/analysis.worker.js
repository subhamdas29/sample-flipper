// Runs sample analysis off the main thread. Receives {id, channels, sampleRate, options}.
import { analyse } from './analysis.js';

self.onmessage = (e) => {
  const { id, channels, sampleRate, options } = e.data;
  try {
    self.postMessage({ id, result: analyse(channels, sampleRate, options) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
