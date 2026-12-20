// Client for the analysis worker, with a main-thread fallback when workers are unavailable.
import { analyse } from './analysis.js';

let worker = null;
let workerFailed = false;
let nextId = 1;
let lastRanIn = 'none'; // 'worker' or 'main', for tests and debugging

export const analysisRanIn = () => lastRanIn;
const pending = new Map();

function getWorker() {
  if (worker || workerFailed) return worker;
  try {
    worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      lastRanIn = 'worker';
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result);
    };
    worker.onerror = () => {
      // The worker could not start (blocked or unsupported): finish everything on the main thread.
      workerFailed = true;
      worker = null;
      for (const [id, p] of pending) {
        pending.delete(id);
        p.fallback();
      }
    };
  } catch {
    workerFailed = true;
    worker = null;
  }
  return worker;
}

/**
 * Analyse an AudioBuffer: hits, tempo, beat grid.
 * @returns {Promise<{hits:{time:number,strength:number}[], tempo:number, period:number, phase:number, confidence:number, duration:number, leadLevel:number}>}
 */
export function analyseBuffer(buffer, options = {}) {
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
  const runHere = () => {
    lastRanIn = 'main';
    return analyse(channels, buffer.sampleRate, options);
  };
  const w = getWorker();
  if (!w) return Promise.resolve().then(runHere);
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, {
      resolve,
      reject,
      fallback: () => {
        try {
          resolve(runHere());
        } catch (err) {
          reject(err);
        }
      },
    });
    w.postMessage({ id, channels, sampleRate: buffer.sampleRate, options });
  });
}
