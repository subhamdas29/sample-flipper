// Boots the app: loads the saved project or the demo, then wires the views to the engine.
import { APP_NAME, PAD_KEYS, SLICE_CHOICES, MAX_SOUNDS, MAX_TOTAL_SECONDS, MAX_TRACKS, BAR_CHOICES } from './config.js';
import { analyseBuffer, analysisRanIn } from './audio/analyser.js';
import { Engine } from './audio/engine.js';
import { decodeBytes, looksLikeAudio, DecodeError } from './audio/decode.js';
import { DEMO_SOUNDS } from './audio/demo.js';
import { equalSlices, moveBoundary, pointsFromHits, pointsFromBeats } from './audio/chop.js';
import { SongPlayer, renderSong } from './audio/song.js';
import { Project, migrateV1, newId } from './state.js';
import * as store from './store.js';
import { Waveform, cssColor } from './ui/waveform.js';
import { Pads } from './ui/pads.js';
import { Inspector } from './ui/inspector.js';
import { Timeline } from './ui/timeline.js';
import { SoundList } from './ui/sounds.js';

const $ = (id) => document.getElementById(id);

const engine = new Engine();
const project = new Project();
const player = new SongPlayer(engine, project);
// Decoded audio and its analysis (a promise), per sound id.
const buffers = new Map();
const analyses = new Map();
let buffer = null; // the active sound's audio
let saveEnabled = false;
const audioKey = (id) => `audio:${id}`;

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
  onChange(patch) {
    // Make the reversed copy now, so the next tap plays without a pause.
    if (patch.reverse) void engine.sounds.get(project.activeId)?.reversed;
    project.setPad(project.selected, patch);
  },
  onPlay: () => press(project.selected),
  onReset: () => project.resetPad(project.selected),
  onFocus: () => wave.focusChop(project.selected),
});

// ---------- Sounds and song ----------
const soundList = new SoundList($('sounds'), {
  onPick: (id) => project.setActive(id),
  onRemove(id) {
    const name = project.sound(id)?.name || 'Sound';
    const clips = project.removeSound(id);
    if (clips < 0) return;
    engine.removeSound(id);
    buffers.delete(id);
    analyses.delete(id);
    store.remove(audioKey(id));
    toast(clips ? `Removed ${name} and its ${clips} ${clips === 1 ? 'clip' : 'clips'} in the song.` : `Removed ${name}.`);
  },
});

const songState = () => ({ project, buffers, color: cssColor('--clip-wave', $('song-scroll')) });

const timeline = new Timeline($('song-scroll'), {
  onPlace(track, step) {
    const clip = project.addClip(track, step);
    if (clip) audition(clip);
  },
  onPress(id) {
    project.selectClip(id);
    const found = project.findClip(id);
    if (found) audition(found.clip);
  },
  onMove: (id, track, step) => project.moveClip(id, track, step),
  onRemove: (id) => project.removeClip(id),
  onMute: (track, mute) => project.setTrack(track, { mute }),
  onZoom: renderSongBar,
});

/** Play a clip right now, the way the song would. One at a time, so taps do not pile up. */
let auditionVoice = null;
function audition(clip) {
  if (player.playing) return;
  const ctx = engine.unlock();
  if (auditionVoice) {
    try {
      auditionVoice.src.stop();
    } catch {
      // Already ended.
    }
  }
  auditionVoice = engine.playAt(clip.sound, project.clipChop(clip), project.clipSettings(clip), ctx.currentTime + 0.001);
}

function toggleSong() {
  if (auditionVoice) {
    try {
      auditionVoice.src.stop();
    } catch {
      // Already ended.
    }
  }
  player.toggle();
}

function brushOptions() {
  return project.sounds.map((s) => {
    const pads = Array.from({ length: s.points.length - 1 }, (_, i) =>
      `<option value="${s.id}|${i}">${escapeHtml(s.name)}, pad ${i + 1}</option>`).join('');
    return `<optgroup label="${escapeHtml(s.name)}"><option value="${s.id}|-1">${escapeHtml(s.name)}, whole sound</option>${pads}</optgroup>`;
  }).join('');
}

let brushKey = '';
function renderSongBar() {
  const song = project.song;
  const playBtn = $('song-play');
  playBtn.textContent = player.playing ? 'Stop song' : 'Play song';
  playBtn.setAttribute('aria-pressed', String(player.playing));
  const tempo = $('song-tempo');
  if (document.activeElement !== tempo) tempo.value = String(song.tempo);
  $('song-bars').value = String(song.bars);
  $('song-add-track').disabled = song.tracks.length >= MAX_TRACKS;
  $('song-delete').disabled = !project.selectedClip;
  $('song-zoom-in').disabled = !timeline.canZoomIn;
  $('song-zoom-out').disabled = !timeline.canZoomOut;
  // Rebuild the brush list only when the sounds or their chops change.
  const key = project.sounds.map((s) => `${s.id}:${s.name}:${s.points.length}`).join(',');
  const select = $('brush');
  if (key !== brushKey) {
    brushKey = key;
    select.innerHTML = brushOptions();
  }
  select.value = `${project.brush.sound}|${project.brush.pad}`;
}

$('brush').addEventListener('change', (e) => {
  const [sound, pad] = e.target.value.split('|');
  project.setBrush(sound, Number(pad));
});
$('song-play').addEventListener('click', toggleSong);
$('song-tempo').addEventListener('change', (e) => {
  project.setTempo(e.target.value);
  e.target.value = String(project.song.tempo);
});
$('song-bars').innerHTML = BAR_CHOICES.map((b) => `<option value="${b}">${b} ${b === 1 ? 'bar' : 'bars'}</option>`).join('');
$('song-bars').addEventListener('change', (e) => project.setBars(Number(e.target.value)));
$('song-add-track').addEventListener('click', () => project.addTrack());
$('song-delete').addEventListener('click', () => project.selectedClip && project.removeClip(project.selectedClip));
$('song-zoom-in').addEventListener('click', () => timeline.zoomBy(1));
$('song-zoom-out').addEventListener('click', () => timeline.zoomBy(-1));
player.addEventListener('state', () => {
  renderSongBar();
  if (!player.playing) timeline.setPlayhead(null);
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function press(index) {
  const chop = project.chop(index);
  if (!chop) return;
  project.select(index);
  engine.play(index, chop, project.pads[index]);
}

function render(what) {
  if (what === 'song' || what === 'brush' || what === 'sounds') {
    if (what !== 'brush') timeline.request(songState());
    renderSongBar();
    if (what !== 'sounds') return;
  }
  if (what === 'sounds') {
    soundList.update(project);
    $('file-label').classList.toggle('is-full', project.full);
    return;
  }
  if (what === 'sample') {
    const next = buffers.get(project.activeId) || null;
    if (next !== buffer) {
      buffer = next;
      engine.setActive(project.activeId);
      wave.setBuffer(buffer);
      showTempo(null);
      analyses.get(project.activeId)?.then((r) => buffer === next && showTempo(r), () => {});
    }
    $('sample-name').textContent = project.sample?.name || 'No sound';
    $('sample-len').textContent = buffer ? `${buffer.duration.toFixed(2)} s` : '';
  }
  if (what !== 'drag' && what !== 'select') {
    timeline.request(songState());
    renderSongBar();
  }
  if (what !== 'pad') wave.setPoints(project.points);
  wave.setSelected(project.selected);
  pads.update(project, buffer, cssColor('--pad-wave', $('pads')));
  inspector.update(project.selected, project.pads[project.selected], project.chop(project.selected));
  document.querySelectorAll('[data-chop]').forEach((b) => {
    b.setAttribute('aria-pressed', String(chopMode(b) === project.slices));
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

$('stop').addEventListener('click', () => player.stop());

const chopMode = (b) => (/^\d+$/.test(b.dataset.chop) ? Number(b.dataset.chop) : b.dataset.chop);

/** Chop the current sample by hits, beats or into equal parts. */
async function chop(mode) {
  if (!buffer) return;
  const analysis = analyses.get(project.activeId) || Promise.resolve(null);
  if (SLICE_CHOICES.includes(mode)) {
    // Slice between the current outer markers, so a trimmed sample stays trimmed.
    const a = project.points[0] ?? 0;
    const z = project.points[project.points.length - 1] ?? buffer.duration;
    project.setPoints(equalSlices(z - a, mode).map((p) => p + a), mode);
    return;
  }
  const btn = document.querySelector(`[data-chop="${mode}"]`);
  btn?.setAttribute('aria-busy', 'true');
  const forBuffer = buffer;
  let result = null;
  try {
    result = await analysis;
  } catch {
    result = null;
  }
  btn?.removeAttribute('aria-busy');
  if (forBuffer !== buffer) return; // the sample changed while waiting
  const opts = { leadLevel: result?.leadLevel ?? 0 };
  const points = !result ? null : mode === 'hits'
    ? pointsFromHits(result.hits, buffer.duration, opts)
    : pointsFromBeats(result.period, result.phase, buffer.duration, opts);
  if (!points || points.length < 3) {
    toast(mode === 'hits'
      ? 'No clear hits found in this sound, so it is chopped into 8 equal parts.'
      : 'No steady beat found in this sound, so it is chopped into 8 equal parts.');
    project.setPoints(equalSlices(buffer.duration, 8), 8);
    return;
  }
  project.setPoints(points, mode);
}

document.querySelectorAll('[data-chop]').forEach((b) => b.addEventListener('click', () => chop(chopMode(b))));

function showTempo(result) {
  const el = $('sample-tempo');
  el.textContent = result?.tempo && result.confidence > 0.05 ? `Tempo ${Math.round(result.tempo)}` : '';
  el.title = result?.tempo ? 'Beats per minute, a rough guess' : '';
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  const typing = t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) ||
    (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(t.type)));
  if (typing) return;
  if (e.key === 'Escape') {
    engine.stopAll();
    player.stop();
    return;
  }
  const onControl = t instanceof HTMLElement && t.closest('button, select, input, label, a');
  if (e.key === ' ' && !onControl) {
    e.preventDefault();
    if (!e.repeat) toggleSong();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && !onControl && project.selectedClip) {
    e.preventDefault();
    project.removeClip(project.selectedClip);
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
    timeline.setPlayhead(player.position());
    const level = Math.min(1, engine.level() * 1.2);
    const shown = Math.max(level, lastLevel * 0.85);
    if (Math.abs(shown - lastLevel) > 0.002) meterFill.style.transform = `scaleX(${shown.toFixed(3)})`;
    lastLevel = shown;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- Loading ----------
/** Register decoded audio under `meta.id` and add it to the project as the active sound. */
function useSound(meta, buf) {
  const id = meta.id || newId('s');
  buffers.set(id, buf);
  engine.addSound(id, buf);
  analyses.set(id, analyseBuffer(buf));
  const mode = SLICE_CHOICES.includes(meta.slices) ? meta.slices : 16;
  return project.addSound({ ...meta, id }, buf.duration, equalSlices(buf.duration, mode), mode);
}

const totalSeconds = () => project.sounds.reduce((sum, s) => sum + s.duration, 0);

async function loadFile(file) {
  if (!file) return;
  if (!looksLikeAudio(file)) {
    toast('That file is not a sound. Try a WAV, MP3 or OGG file.');
    return;
  }
  if (project.full) {
    toast(`A project holds up to ${MAX_SOUNDS} sounds. Remove one to add another.`);
    return;
  }
  $('sample-name').textContent = 'Loading';
  try {
    const bytes = await file.arrayBuffer();
    const { buffer: buf, trimmed, originalSeconds } = await decodeBytes(bytes);
    if (totalSeconds() + buf.duration > MAX_TOTAL_SECONDS) {
      toast(`Sounds in one project can add up to ${MAX_TOTAL_SECONDS / 60} minutes. Remove a sound to make room.`);
      render('sample');
      return;
    }
    const s = useSound({ name: file.name, source: 'upload', slices: 16 }, buf);
    // A fresh sound is chopped by its hits, which is what most people want first.
    chop('hits');
    if (trimmed) {
      toast(`That sound is ${Math.round(originalSeconds)} seconds long. The first ${Math.round(buf.duration)} seconds are loaded.`);
    }
    const saved = await store.set(audioKey(s.id), { name: file.name, type: file.type, bytes });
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
async function decodeSaved(raw) {
  if (raw?.source === 'demo') {
    const demo = DEMO_SOUNDS[raw.demo] || DEMO_SOUNDS.loop;
    return demo.render();
  }
  const audio = await store.get(audioKey(raw?.id));
  if (!audio?.bytes) return null;
  try {
    return (await decodeBytes(audio.bytes)).buffer;
  } catch {
    return null;
  }
}

/** Turn a save from before several sounds were allowed into the current shape. */
async function upgrade(saved) {
  if (saved?.v !== 1) return saved;
  if (saved.sample?.source === 'upload') {
    const audio = await store.get('audio');
    if (!audio?.bytes) return null;
    const id = 's1';
    if (await store.set(audioKey(id), audio)) await store.remove('audio');
    return migrateV1(saved, id, audio.name || 'Your sound');
  }
  return migrateV1(saved, DEMO_SOUNDS.loop.id, DEMO_SOUNDS.loop.name);
}

/** First visit: both demo sounds, and a short song that stacks them. */
async function startFresh() {
  const [loop, bass] = await Promise.all([DEMO_SOUNDS.loop.render(), DEMO_SOUNDS.bass.render()]);
  useSound({ id: DEMO_SOUNDS.bass.id, name: DEMO_SOUNDS.bass.name, source: 'demo', demo: 'bass', slices: 8 }, bass);
  useSound({ id: DEMO_SOUNDS.loop.id, name: DEMO_SOUNDS.loop.name, source: 'demo', demo: 'loop', slices: 16 }, loop);
  const L = DEMO_SOUNDS.loop.id;
  const B = DEMO_SOUNDS.bass.id;
  // Loop all four bars, bass in on bar 3, and a stutter of chop 3 to lead back to the top.
  project.addClip(0, 0, L, -1);
  project.addClip(0, 32, L, -1);
  project.addClip(1, 32, B, -1);
  for (const step of [56, 58, 60, 61, 62, 63]) project.addClip(2, step, L, 2);
  project.selectClip(null);
  project.setBrush(L, 0);
}

async function boot() {
  const saved = await upgrade(await store.get('project'));
  let restored = false;
  if (saved?.v === 2 && Array.isArray(saved.sounds)) {
    const durations = new Map();
    const loaded = await Promise.all(saved.sounds.map((raw) => decodeSaved(raw)));
    saved.sounds.forEach((raw, i) => {
      const buf = loaded[i];
      if (!buf) return;
      buffers.set(raw.id, buf);
      engine.addSound(raw.id, buf);
      analyses.set(raw.id, analyseBuffer(buf));
      durations.set(raw.id, buf.duration);
    });
    restored = project.restore(saved, durations);
  }
  if (!restored) {
    buffers.clear();
    analyses.clear();
    await startFresh();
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
window.__app = {
  engine, project, player, wave, timeline, ready, chop, analysisRanIn,
  get buffer() { return buffer; },
  get analysis() { return analyses.get(project.activeId); },
  renderSong: () => renderSong(project, engine.sounds),
};
