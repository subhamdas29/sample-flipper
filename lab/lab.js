// Stage 0 platform test bench. Self-contained on purpose: it is published as its own
// artifact, so it carries its own tiny WAV and ZIP writers instead of importing the app's.
const TONE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/tone/15.5.73/Tone.js';
const $ = (id) => document.getElementById(id);

// ---------- Result rows ----------
const CHECKS = [
  { id: 'tone', name: 'Tone.js from cdnjs plays a note', hint: 'Needs a tap. Listen for a short tone.', buttons: [['Run', () => checkTone()]] },
  { id: 'decode', name: 'Uploaded MP3 and WAV decode', hint: 'Pick one or more audio files.', file: true },
  { id: 'play', name: 'Uploaded file plays', hint: 'Plays 2 seconds of the first decoded file.', buttons: [['Play', () => checkPlay()]] },
  { id: 'worker', name: 'Web Worker from a blob URL', buttons: [['Run', () => checkWorker()]] },
  { id: 'worklet', name: 'AudioWorklet from a blob URL', buttons: [['Run', () => checkWorklet()]] },
  { id: 'wasm', name: 'WebAssembly module runs', buttons: [['Run', () => checkWasm()]] },
  { id: 'claude', name: 'Claude returns valid JSON', hint: 'First call asks for consent. Declining should show not_granted.', buttons: [['Ask Claude', () => checkClaude()]] },
  { id: 'export-wav', name: 'Save a 5 second .wav', hint: 'Expected to be refused: wav is not on the downloads list.', buttons: [['Save .wav', () => checkExport('wav')]] },
  { id: 'export-zip', name: 'Save the .wav inside a .zip', buttons: [['Save .zip', () => checkExport('zip')]] },
  { id: 'idb', name: 'IndexedDB keeps 2 MB after reload', hint: 'Save, then reload the page. The result shows on load.', buttons: [['Save 2 MB', () => checkIdbSave()]] },
];

const results = {};

function renderRows() {
  $('rows').innerHTML = CHECKS.map((c) => `
    <tr data-id="${c.id}">
      <td class="name">${c.name}${c.hint ? `<small>${c.hint}</small>` : ''}
        <div class="run">
          ${c.file ? `<label class="file">Choose files<input type="file" accept="audio/*,.mp3,.wav,.ogg" multiple data-file="${c.id}"></label>` : ''}
          ${(c.buttons || []).map(([label], i) => `<button type="button" data-btn="${c.id}:${i}">${label}</button>`).join('')}
        </div>
      </td>
      <td class="status" data-s="info">Not run</td>
      <td class="detail"></td>
    </tr>`).join('');
}

function set(id, status, detail) {
  results[id] = { status, detail: String(detail ?? '') };
  const row = document.querySelector(`tr[data-id="${id}"]`);
  if (!row) return;
  const s = row.querySelector('.status');
  s.dataset.s = status;
  s.textContent = { pass: 'Pass', fail: 'Fail', running: 'Running', info: 'Note' }[status] || status;
  row.querySelector('.detail').textContent = String(detail ?? '');
}

async function guard(id, fn) {
  set(id, 'running', '');
  try {
    const detail = await fn();
    set(id, 'pass', detail);
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? `${err.code}: ` : '';
    set(id, 'fail', `${code}${err?.message || err}`);
  }
}

// ---------- Shared audio context ----------
let ctx = null;
function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

// ---------- 1. Tone.js ----------
let tonePromise = null;
function loadTone() {
  tonePromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TONE_URL;
    s.onload = () => (window.Tone ? resolve(window.Tone) : reject(new Error('Script loaded but Tone is missing')));
    s.onerror = () => reject(new Error('Script was blocked or failed to load'));
    document.head.append(s);
  });
  return tonePromise;
}
loadTone().catch(() => {});

function checkTone() {
  return guard('tone', async () => {
    const Tone = await loadTone();
    await Tone.start();
    const synth = new Tone.Synth().toDestination();
    synth.triggerAttackRelease(261.63, 0.3);
    setTimeout(() => synth.dispose(), 1000);
    const state = Tone.getContext().state;
    if (state !== 'running') throw new Error(`Tone ${Tone.version} loaded but the context is ${state}`);
    return `Tone ${Tone.version}, context running at ${Tone.getContext().sampleRate} Hz`;
  });
}

// ---------- 2 and 3. Decode and play uploads ----------
let decoded = [];
async function checkDecode(files) {
  return guard('decode', async () => {
    decoded = [];
    const notes = [];
    let failed = 0;
    for (const f of files) {
      try {
        const off = new OfflineAudioContext(2, 1, 44100);
        const buf = await off.decodeAudioData(await f.arrayBuffer());
        decoded.push(buf);
        notes.push(`${f.name}: ${buf.duration.toFixed(2)} s, ${buf.numberOfChannels} ch`);
      } catch (e) {
        failed++;
        notes.push(`${f.name}: could not decode (${e?.message || e})`);
      }
    }
    if (failed) throw new Error(notes.join('; '));
    return notes.join('; ');
  });
}

function checkPlay() {
  return guard('play', async () => {
    if (!decoded.length) throw new Error('Decode a file first');
    const c = audio();
    const src = c.createBufferSource();
    src.buffer = decoded[0];
    src.connect(c.destination);
    src.start(0, 0, Math.min(2, decoded[0].duration));
    await new Promise((r) => setTimeout(r, 150));
    if (c.state !== 'running') throw new Error(`Context is ${c.state}`);
    return `Playing, output latency ${Math.round((c.outputLatency || c.baseLatency || 0) * 1000)} ms`;
  });
}

// ---------- 4. Worker ----------
function checkWorker() {
  return guard('worker', () => new Promise((resolve, reject) => {
    const code = 'onmessage = (e) => postMessage(e.data.map((x) => x * 2));';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    let w;
    try {
      w = new Worker(url);
    } catch (e) {
      reject(e);
      return;
    }
    const t = setTimeout(() => reject(new Error('No answer from the worker in 3 s')), 3000);
    w.onmessage = (e) => {
      clearTimeout(t);
      w.terminate();
      URL.revokeObjectURL(url);
      e.data.join() === '2,4,6' ? resolve('Worker answered 2,4,6') : reject(new Error(`Wrong answer ${e.data}`));
    };
    w.onerror = (e) => {
      clearTimeout(t);
      reject(new Error(e.message || 'Worker error'));
    };
    w.postMessage([1, 2, 3]);
  }));
}

// ---------- 5. AudioWorklet ----------
function checkWorklet() {
  return guard('worklet', async () => {
    const c = audio();
    if (!c.audioWorklet) throw new Error('audioWorklet is not available in this browser');
    const code = `class Probe extends AudioWorkletProcessor {
      constructor() { super(); this.n = 0; }
      process() { if (++this.n === 10) this.port.postMessage('ran ' + this.n + ' blocks'); return this.n < 20; }
    }
    registerProcessor('probe', Probe);`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    await c.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(c, 'probe');
    const gain = c.createGain();
    gain.gain.value = 0;
    node.connect(gain).connect(c.destination);
    const msg = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Worklet loaded but did not run within 2 s')), 2000);
      node.port.onmessage = (e) => {
        clearTimeout(t);
        resolve(e.data);
      };
    });
    node.disconnect();
    return `Worklet ${msg}`;
  });
}

// ---------- 6. WebAssembly ----------
// (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
const WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00,
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b,
]);
function checkWasm() {
  return guard('wasm', async () => {
    if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly is not available');
    const { instance } = await WebAssembly.instantiate(WASM);
    const sum = instance.exports.add(2, 3);
    if (sum !== 5) throw new Error(`add(2, 3) returned ${sum}`);
    // Also check a module compiled from a blob URL fetch, the way a real library loads.
    const url = URL.createObjectURL(new Blob([WASM], { type: 'application/wasm' }));
    let streaming = 'not tried';
    try {
      const r = await WebAssembly.instantiateStreaming(fetch(url));
      streaming = r.instance.exports.add(20, 22) === 42 ? 'works' : 'wrong answer';
    } catch (e) {
      streaming = `fails (${e?.message || e})`;
    }
    URL.revokeObjectURL(url);
    return `add(2, 3) = 5; instantiateStreaming from blob URL ${streaming}`;
  });
}

// ---------- 7. Claude ----------
async function claudeUse(name) {
  if (!window.claude?.use) return { ns: null, why: 'No Claude runtime on this page (opened outside claude.ai)' };
  const ns = await window.claude.use(name);
  return { ns, why: ns ? '' : `claude.use("${name}") resolved null in this view` };
}

function checkClaude() {
  return guard('claude', async () => {
    set('claude', 'running', 'Waiting for the runtime and your consent');
    const { ns: sample, why } = await claudeUse('sample');
    if (!sample) throw new Error(why);
    const t0 = performance.now();
    const value = await sample.json(
      'Reply with only this JSON object and nothing else: {"ok": true, "mood": "<one word describing a calm sound>", "steps": [<three integers between -12 and 12>]}',
      { modelTier: 'quick', cache: false },
    );
    const ms = Math.round(performance.now() - t0);
    const valid = value && value.ok === true && typeof value.mood === 'string' &&
      Array.isArray(value.steps) && value.steps.length === 3 && value.steps.every((n) => Number.isInteger(n) && n >= -12 && n <= 12);
    if (!valid) throw new Error(`Answer did not match the shape: ${JSON.stringify(value).slice(0, 200)}`);
    return `Valid JSON in ${ms} ms: ${JSON.stringify(value)}`;
  });
}

// ---------- 8. Offline render and export ----------
async function renderFive() {
  const rate = 44100;
  const off = new OfflineAudioContext(2, rate * 5, rate);
  for (let i = 0; i < 10; i++) {
    const o = off.createOscillator();
    const g = off.createGain();
    o.frequency.value = [220, 277.18, 329.63, 440][i % 4];
    g.gain.setValueAtTime(0.0001, i * 0.5);
    g.gain.exponentialRampToValueAtTime(0.4, i * 0.5 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, i * 0.5 + 0.45);
    o.connect(g).connect(off.destination);
    o.start(i * 0.5);
    o.stop(i * 0.5 + 0.5);
  }
  return off.startRendering();
}

function wavBytes(buf) {
  const ch = buf.numberOfChannels;
  const n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true); out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++, o += 2) {
    const s = Math.max(-1, Math.min(1, data[c][i]));
    out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One-file ZIP, stored (no compression). */
function zipOne(name, bytes) {
  const nameBytes = new TextEncoder().encode(name);
  const crc = crc32(bytes);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
  local.setUint32(14, crc, true); local.setUint32(18, bytes.length, true); local.setUint32(22, bytes.length, true);
  local.setUint16(26, nameBytes.length, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true);
  central.setUint32(16, crc, true); central.setUint32(20, bytes.length, true); central.setUint32(24, bytes.length, true);
  central.setUint16(28, nameBytes.length, true); central.setUint32(42, 0, true);
  const centralOffset = 30 + nameBytes.length + bytes.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, 46 + nameBytes.length, true); end.setUint32(16, centralOffset, true);
  return new Blob([local, nameBytes, bytes, central, nameBytes, end], { type: 'application/zip' });
}

let rendered = null;
function checkExport(kind) {
  const id = `export-${kind}`;
  return guard(id, async () => {
    const { ns: downloads, why } = await claudeUse('downloads');
    rendered ??= await renderFive();
    const wav = wavBytes(rendered);
    let peak = 0;
    rendered.getChannelData(0).forEach((v) => (peak = Math.max(peak, Math.abs(v))));
    const info = `rendered ${rendered.duration.toFixed(2)} s, peak ${peak.toFixed(2)}, wav ${Math.round(wav.length / 1024)} KB`;
    if (!downloads) throw new Error(`${why}. Offline render works: ${info}`);
    const req = kind === 'wav'
      ? { filename: 'stage0-test.wav', data: new Blob([wav], { type: 'audio/wav' }) }
      : { filename: 'stage0-test.zip', data: zipOne('stage0-test.wav', wav) };
    const res = await downloads.save(req);
    return `${res.status}; ${info}`;
  });
}

// ---------- 9. IndexedDB ----------
const IDB_KEY = 'blob2mb';
function idb() {
  return new Promise((resolve, reject) => {
    try {
      const r = indexedDB.open('stage0-lab', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    } catch (e) {
      reject(e);
    }
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  });
}
function checkIdbSave() {
  return guard('idb', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    const blob = new Blob([bytes]);
    await idbDo('readwrite', (s) => s.put({ blob, crc: crc32(bytes), at: Date.now() }, IDB_KEY));
    return 'Saved 2 MB. Reload the page to check it survived.';
  });
}
async function checkIdbOnLoad() {
  try {
    const rec = await idbDo('readonly', (s) => s.get(IDB_KEY));
    if (!rec) return;
    const bytes = new Uint8Array(await rec.blob.arrayBuffer());
    const ok = bytes.length === 2 * 1024 * 1024 && crc32(bytes) === rec.crc;
    set('idb', ok ? 'pass' : 'fail', ok
      ? `Read back 2 MB intact after reload (saved ${new Date(rec.at).toLocaleTimeString()})`
      : 'Read back data that does not match what was saved');
  } catch (e) {
    set('idb', 'fail', `IndexedDB unavailable: ${e?.message || e}`);
  }
}

// ---------- Wiring ----------
renderRows();
$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('[data-btn]');
  if (!b) return;
  const [id, i] = b.dataset.btn.split(':');
  CHECKS.find((c) => c.id === id).buttons[Number(i)][1]();
});
$('rows').addEventListener('change', (e) => {
  if (e.target.dataset.file && e.target.files.length) checkDecode([...e.target.files]);
});
$('run-all').addEventListener('click', async () => {
  // Checks that need no file, consent or save prompt.
  await checkTone();
  await checkWorker();
  await checkWorklet();
  await checkWasm();
});

function reportText() {
  const lines = [
    `Stage 0 results, ${new Date().toLocaleString()}`,
    `Runtime: ${window.claude?.use ? 'Claude viewer' : 'no Claude runtime'}`,
    `Browser: ${navigator.userAgent}`,
    '',
    ...CHECKS.map((c) => {
      const r = results[c.id];
      return `${c.name}: ${r ? r.status.toUpperCase() : 'NOT RUN'}${r?.detail ? ` - ${r.detail}` : ''}`;
    }),
  ];
  return lines.join('\n');
}
$('copy').addEventListener('click', async () => {
  const text = reportText();
  const out = $('out');
  out.value = text;
  out.hidden = false;
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copied';
  } catch {
    out.select();
    $('copy').textContent = 'Select and copy the text below';
  }
});

$('env').innerHTML = `<span>Runtime: <b>${window.claude?.use ? 'Claude viewer' : 'No Claude runtime (local)'}</b></span>
  <span>Secure context: <b>${window.isSecureContext ? 'yes' : 'no'}</b></span>
  <span>Cross-origin isolated: <b>${window.crossOriginIsolated ? 'yes' : 'no'}</b></span>`;
checkIdbOnLoad();
