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
  try {
    return await run('readonly', (s) => s.get(key));
  } catch {
    available = false;
    return undefined;
  }
}

export async function set(key, value) {
  try {
    await run('readwrite', (s) => s.put(value, key));
    return true;
  } catch {
    available = false;
    return false;
  }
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
    timer = setTimeout(() => set(key, getValue()), wait);
  };
  save.flush = () => {
    clearTimeout(timer);
    return set(key, getValue());
  };
  return save;
}
