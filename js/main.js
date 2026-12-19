// Boots the app: loads the saved project or the demo, then wires the views to the engine.
import { APP_NAME, PAD_KEYS, SLICE_CHOICES } from './config.js';
import { Engine } from './audio/engine.js';
import { decodeBytes, looksLikeAudio, DecodeError } from './audio/decode.js';
import { renderDemo, DEMO } from './audio/demo.js';
import { equalSlices, moveBoundary } from './audio/chop.js';
import { Project } from './state.js';
import * as store from './store.js';
import { Waveform, cssColor } from './ui/waveform.js';
import { Pads } from './ui/pads.js';
import { Inspector } from './ui/inspector.js';

const $ = (id) => document.getElementById(id);

const engine = new Engine();
const project = new Project();
let buffer = null;
let saveEnabled = false;

document.getElementById('app-name').textContent = APP_NAME;

// ---------- Toast ----------
let toastTimer = null;
function toast(message, ms = 4000) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

// ---------- Saving ----------
const saveProject = store.debounced('project', () => project.toJSON());
project.addEventListener('change', (e) => {
  if (saveEnabled && e.detail.what !== 'drag') saveProject();
});

// ---------- Views ----------
const wave = new Waveform($('wave'), {
  onMove(index, time) {
    project.setPoints(moveBoundary(project.points, index, time, buffer.duration), null, 'drag');
  },
  onCommit() {
    project.emit('points');
  },
  onTap(time) {
    const i = project.chops.findIndex((c) => time >= c.start && time < c.end);
    if (i >= 0) press(i);
  },
  onView: updateZoomUi,
});

const pads = new Pads($('pads'), { onPress: (i) => press(i) });

const inspector = new Inspector({
  onChange: (patch) => project.setPad(project.selected, patch),
  onPlay: () => press(project.selected),
  onReset: () => project.resetPad(project.selected),
  onFocus: () => wave.focusChop(project.selected),
});

function press(index) {
  const chop = project.chop(index);
  if (!chop) return;
  project.select(index);
  engine.play(index, chop, project.pads[index]);
}

function render(what) {
  if (what === 'sample') {
    $('sample-name').textContent = project.sample?.name || 'No sound';
    $('sample-len').textContent = buffer ? `${buffer.duration.toFixed(2)} s` : '';
  }
  if (what !== 'pad') wave.setPoints(project.points);
  wave.setSelected(project.selected);
  pads.update(project, buffer, cssColor('--pad-wave', $('pads')));
  inspector.update(project.selected, project.pads[project.selected], project.chop(project.selected));
  document.querySelectorAll('[data-slices]').forEach((b) => {
    b.setAttribute('aria-pressed', String(Number(b.dataset.slices) === project.slices));
  });
}
project.addEventListener('change', (e) => render(e.detail.what));

function updateZoomUi() {
  const z = wave.zoom;
  $('zoom-level').textContent = `${z < 10 ? z.toFixed(1).replace(/\.0$/, '') : Math.round(z)}x`;
  $('zoom-out').disabled = z <= 1.001;
  const scroll = $('wave-scroll');
  scroll.hidden = z <= 1.001;
  const room = wave.duration - wave.viewSpan;
  scroll.value = room > 0 ? String(Math.round((wave.viewStart / room) * 1000)) : '0';
}

// ---------- Controls ----------
$('zoom-in').addEventListener('click', () => wave.zoomBy(2));
$('zoom-out').addEventListener('click', () => wave.zoomBy(0.5));
$('wave-scroll').addEventListener('input', (e) => {
  wave.scrollTo((Number(e.target.value) / 1000) * (wave.duration - wave.viewSpan));
});
$('stop').addEventListener('click', () => engine.stopAll());

document.querySelectorAll('[data-slices]').forEach((b) => {
  b.addEventListener('click', () => {
    const count = Number(b.dataset.slices);
    if (!buffer || !SLICE_CHOICES.includes(count)) return;
    // Slice between the current outer markers, so a trimmed sample stays trimmed.
    const a = project.points[0] ?? 0;
    const z = project.points[project.points.length - 1] ?? buffer.duration;
    project.setPoints(equalSlices(z - a, count).map((p) => p + a), count);
  });
});

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  const typing = t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) ||
    (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(t.type)));
  if (typing) return;
  if (e.key === 'Escape') {
    engine.stopAll();
    return;
  }
  const i = PAD_KEYS.indexOf(e.key.toLowerCase());
  if (i < 0) return;
  e.preventDefault();
  if (!e.repeat) press(i);
});

engine.addEventListener('voice', (e) => {
  pads.flash(e.detail.index, true);
  $('pads-hint').hidden = true;
});
engine.addEventListener('voiceend', (e) => pads.flash(e.detail.index, false));

// Playheads and meter, only while something is sounding.
const meterFill = $('meter-fill');
let lastLevel = 0;
function frame() {
  if (engine.ctx) {
    wave.setPlayheads(engine.playheads());
    const level = Math.min(1, engine.level() * 1.2);
    const shown = Math.max(level, lastLevel * 0.85);
    if (Math.abs(shown - lastLevel) > 0.002) meterFill.style.transform = `scaleX(${shown.toFixed(3)})`;
    lastLevel = shown;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- Loading ----------
async function useSample(sampleMeta, buf, points) {
  buffer = buf;
  engine.setSample(buf);
  wave.setBuffer(buf);
  project.setSample(sampleMeta, points || equalSlices(buf.duration, project.slices));
}

async function loadFile(file) {
  if (!file) return;
  if (!looksLikeAudio(file)) {
    toast('That file is not a sound. Try a WAV, MP3 or OGG file.');
    return;
  }
  $('sample-name').textContent = 'Loading';
  try {
    const bytes = await file.arrayBuffer();
    const { buffer: buf, trimmed, originalSeconds } = await decodeBytes(bytes);
    await useSample({ name: file.name, source: 'upload' }, buf);
    if (trimmed) {
      toast(`That sound is ${Math.round(originalSeconds)} seconds long. The first ${Math.round(buf.duration)} seconds are loaded.`);
    }
    const saved = await store.set('audio', { name: file.name, type: file.type, bytes });
    if (!saved) toast('This sound will not be remembered after you close the page, because storage is blocked here.');
  } catch (err) {
    toast(err instanceof DecodeError ? err.message : 'Something went wrong loading that sound.');
    render('sample');
  }
}

$('file').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = '';
});

// Drag and drop anywhere on the page.
let dragDepth = 0;
const dropEl = $('drop');
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  dropEl.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropEl.hidden = true;
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  dropEl.hidden = true;
  loadFile(e.dataTransfer.files[0]);
});

// ---------- Boot ----------
async function boot() {
  const saved = await store.get('project');
  let restored = false;
  if (saved?.sample?.source === 'upload') {
    const audio = await store.get('audio');
    if (audio?.bytes) {
      try {
        const { buffer: buf } = await decodeBytes(audio.bytes);
        await useSample({ name: audio.name || 'Your sound', source: 'upload' }, buf);
        restored = project.restore(saved, buf.duration);
      } catch {
        restored = false;
      }
    }
  }
  if (!buffer) {
    const buf = await renderDemo();
    await useSample({ name: DEMO.name, source: 'demo' }, buf);
    if (saved?.sample?.source === 'demo') restored = project.restore(saved, buf.duration);
  }
  saveEnabled = true;
  if (!restored) saveProject();
  document.documentElement.dataset.ready = 'true';
}

const ready = boot().catch((err) => {
  console.error(err);
  toast('The app could not start. Try reloading the page.', 10000);
});

// Handle for tests and debugging in the console.
window.__app = { engine, project, wave, ready, get buffer() { return buffer; } };
