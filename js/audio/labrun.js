// Client for the sound lab worker, with a main-thread fallback when workers are unavailable.
import { runLab } from './lab.js';

let worker = null;
let failed = false;
let nextId = 1;
const pending = new Map();

function getWorker() {
  if (worker || failed) return worker;
  try {
    worker = new Worker(new URL('./lab.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) p?.reject(new Error(data.error));
      else p?.resolve(data.result);
    };
    worker.onerror = () => {
      failed = true;
      worker = null;
      for (const p of pending.values()) p.here();
      pending.clear();
    };
  } catch {
    failed = true;
    worker = null;
  }
  return worker;
}

/** Run a lab tool off the main thread. Same arguments and answer as runLab. */
export function runLabJob(key, job) {
  const w = getWorker();
  if (!w) return Promise.resolve().then(() => runLab(key, job));
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const here = () => {
      try {
        resolve(runLab(key, job));
      } catch (err) {
        reject(err);
      }
    };
    pending.set(id, { resolve, reject, here });
    w.postMessage({ id, key, job });
  });
}
