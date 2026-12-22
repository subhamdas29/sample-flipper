// Runs sound lab jobs off the main thread. Receives {id, key, job}.
import { runLab } from './lab.js';

self.onmessage = (e) => {
  const { id, key, job } = e.data;
  try {
    const result = runLab(key, job);
    self.postMessage({ id, result }, [...new Set(result.channels.map((c) => c.buffer))]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
