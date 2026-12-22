// IndexedDB auto-save. Every call is guarded: when storage is blocked (private mode,
// sandbox rules, quota) the app keeps working and simply does not remember.
import { APP_SLUG } from './config.js';

const DB_NAME = APP_SLUG;
const STORE = 'kv';
let dbPromise = null;
let available = true;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    } catch (err) {
      reject(err);
    }
  }).catch((err) => {
    available = false;
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const storageAvailable = () => available;

export async function get(key) {
  // A second try, so one hiccup does not look like an empty store.
  for (let tries = 0; tries < 2; tries++) {
    try {
      return await run('readonly', (s) => s.get(key));
    } catch {
      // Tried again below, then given up on.
    }
  }
  available = false;
  return undefined;
}

const writing = new Set(); // writes under way
const waiting = new Set(); // debounced savers with something to write

/** Write whatever is waiting now, and resolve once everything is stored. */
export async function flushAll() {
  for (const save of waiting) save.flush();
  await Promise.all(writing);
}

export function set(key, value) {
  const job = run('readwrite', (s) => s.put(value, key)).then(() => true, () => (available = false));
  writing.add(job);
  job.then(() => writing.delete(job));
  return job;
}

export async function remove(key) {
  try {
    await run('readwrite', (s) => s.delete(key));
    return true;
  } catch {
    return false;
  }
}

export async function keys() {
  try {
    return (await run('readonly', (s) => s.getAllKeys())) || [];
  } catch {
    return [];
  }
}

/** Debounced saver: call it as often as you like, it writes at most every `wait` ms. */
export function debounced(key, getValue, wait = 400) {
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    waiting.add(save);
    timer = setTimeout(save.flush, wait);
  };
  save.flush = () => {
    clearTimeout(timer);
    waiting.delete(save);
    return set(key, getValue());
  };
  return save;
}
