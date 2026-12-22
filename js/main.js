// Boots the app: loads the saved project or the demo, then wires the views to the engine.
import { APP_NAME, PAD_KEYS, SAMPLE_RATE, SLICE_CHOICES, MAX_SOUNDS, MAX_TOTAL_SECONDS, MAX_TRACKS, BAR_CHOICES } from './config.js';
import { analyseBuffer, analysisRanIn } from './audio/analyser.js';
import { describeChops } from './audio/features.js';
import { Engine } from './audio/engine.js';
import { decodeBytes, looksLikeAudio, DecodeError } from './audio/decode.js';
import { DEMO, DEMO_BASS, DEMO_SOUNDS } from './audio/demo.js';
import { equalSlices, moveBoundary, pointsFromHits, pointsFromBeats } from './audio/chop.js';
import { SongPlayer, renderSong, clipSteps, stepSeconds } from './audio/song.js';
import { releaseVoice } from './audio/voice.js';
import { encodeWav } from './audio/wav.js';
import { encodeMp3 } from './audio/mp3.js';
import { tick, sweep } from './audio/ticks.js';
import { makeZip } from './audio/zip.js';
import { Project, migrateV1, newId } from './state.js';
import * as store from './store.js';
import { History } from './history.js';
import { encodeProject, decodeProject } from './share.js';
import { askJson, claudeTrouble, saveFile } from './claude.js';
import { flipPrompt, cleanPlan, randomPlan, applyPlan } from './flip.js';
import { Waveform, cssColor } from './ui/waveform.js';
import { Pads } from './ui/pads.js';
import { Inspector } from './ui/inspector.js';
import { Timeline } from './ui/timeline.js';
import { SoundList } from './ui/sounds.js';
import { Strip } from './ui/strip.js';
import { Moves } from './ui/moves.js';
import { FlipBox } from './ui/flipbox.js';
import { ProjectDialog } from './ui/project.js';
import { Welcome } from './ui/welcome.js';
import { STARTER, placeSound, fitSong, fillWith, isLoop, songTempo } from './arrange.js';
import { BeatBox } from './ui/beatbox.js';
import { Rack } from './ui/rack.js';
import { Roll } from './ui/roll.js';
import { LabBox } from './ui/labbox.js';
import { PackBox } from './ui/packbox.js';
import { packBuffer } from './audio/pack.js';
import { useBeat, useKit, useHit, hasDrums } from './drums.js';
import { cleanLines, hasNotes, randomLines, setMood, tunePrompt, MOODS } from './tune.js';
import { prepareNote } from './audio/notes.js';
import { guessNotes } from './audio/key.js';
import { loopTempo, mixDown } from './audio/analysis.js';
import { pluginPrompt, cleanPlugin, pluginFromWords } from './plugin.js';
import { runLabJob } from './audio/labrun.js';
import { warmTurntable, putNeedle } from './audio/turntable.js';
import { swellInto } from './audio/swell.js';
import { $, esc } from './ui/dom.js';

const project = new Project();
const engine = new Engine(project);
const player = new SongPlayer(engine, project);
// Decoded audio and its analysis (a promise), per sound id.
const buffers = new Map();
const analyses = new Map();
let buffer = null; // the active sound's audio
let saveEnabled = false;
const audioKey = (id) => `audio:${id}`;

document.getElementById('app-name').textContent = APP_NAME;

// ---------- Toast ----------
// Messages that arrive together are shown together, so none is lost.
let toastTimer = null;
let toasts = [];
function toast(message, ms = 4000) {
  const el = $('toast');
  const now = performance.now();
  toasts = toasts.filter((t) => now - t.at < 1500 && t.message !== message).slice(-1);
  toasts.push({ message, at: now });
  el.textContent = toasts.map((t) => t.message).join(' ');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms * toasts.length);
}

// ---------- Saving ----------
const saveProject = store.debounced('project', () => project.toJSON());
// Phones may close a page as soon as it is out of sight, so do not wait to save then.
document.addEventListener('visibilitychange', () => document.hidden && store.flushAll());
window.addEventListener('pagehide', () => store.flushAll());
project.addEventListener('change', (e) => {
  if (!saveEnabled || e.detail.what === 'drag') return;
  saveProject();
  history.touch();
  prepareSoon();
});

// ---------- Undo ----------
const history = new History(project, (json) => {
  const { playing, only } = player;
  const durations = new Map([...buffers].map(([id, b]) => [id, b.duration]));
  project.restore(json, durations);
  saveProject();
  if (playing && !player.playing) player.play(only);
});
history.addEventListener('change', () => {
  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;
});
$('undo').addEventListener('click', () => history.undo());
$('redo').addEventListener('click', () => history.redo());

// ---------- Getting sounds ready ahead of a tap ----------
// Stretching and reversing take a moment, so they are done once the hands are off the controls.
let prepareTimer = null;
function prepareSoon() {
  clearTimeout(prepareTimer);
  prepareTimer = setTimeout(() => {
    const jobs = project.pads.map((pad, i) => () => engine.prepare(project.activeId, project.chop(i), pad));
    const { tune } = project;
    const dur = stepSeconds(project.song.tempo);
    tune.parts.forEach((p, i) => p.notes.forEach((x) => jobs.push(() => prepareNote(tune, i, x, dur))));
    for (const t of project.song.tracks) {
      for (const c of t.clips) jobs.push(() => engine.prepare(c.sound, project.clipChop(c), project.clipSettings(c), project.clipOptions(c)));
    }
    const work = () => {
      const until = performance.now() + 12;
      while (jobs.length && performance.now() < until) jobs.shift()();
      if (jobs.length) prepareTimer = setTimeout(work, 16);
    };
    work();
  }, 150);
}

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
    project.setPad(project.selected, patch);
  },
  onPlay: () => press(project.selected),
  onReset: () => project.resetPad(project.selected),
  onFocus: () => wave.focusChop(project.selected),
  onEffects: () => openEffects(`pad:${project.activeId}:${project.selected}`),
  onBounce: () => bouncePad((mix) => mix, 'made'),
  onSwell: () => bouncePad(swellInto, 'swell'),
});

// ---------- Views ----------
// The song is the workspace. What is being edited opens under it, one thing at a time.
const TITLES = { sample: 'Chop and flip', drums: 'Drums', melody: 'Melody', effects: 'Effects', lab: 'Sound lab' };
function showView(name, go = false) {
  $('edit-bar').hidden = name === 'none';
  $('edit-title').textContent = TITLES[name] || '';
  $('app').dataset.view = name;
  for (const el of document.querySelectorAll('[data-in]')) el.hidden = el.dataset.in !== name;
  render('drums');
  render('tune');
  render('fx');
  if (name === 'lab') labBox.update();
  else labBox.hush();
  soundList.mark(name === 'sample');
  timeline.mark({ drums: 'drums', melody: 'tune' }[name]);
  if (!go) return;
  $('edit-bar').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $('edit-title').focus({ preventScroll: true });
}
$('edit-close').addEventListener('click', () => {
  showView('none');
  window.scrollTo({ top: 0 });
});
$('open-lab').addEventListener('click', () => showView('lab', true));
$('song-fx').addEventListener('click', () => openEffects('mix'));

/** Show or hide the finer controls of the song and the pads. */
function showMore(which, on) {
  if (which === 'song') $('song').toggleAttribute('data-expanded', on);
  else $('insp-extra').hidden = !on;
  $(`${which}-more`).setAttribute('aria-expanded', String(on));
}
for (const which of ['song', 'insp']) {
  $(`${which}-more`).addEventListener('click', () => {
    const on = $(`${which}-more`).getAttribute('aria-expanded') !== 'true';
    showMore(which, on);
    keepSettings({ [`${which}More`]: on });
  });
}
function openEffects(target) {
  rack.show(target);
  showView('effects', true);
  $('rack-target').focus({ preventScroll: true });
}

const beatbox = new BeatBox(project, {
  onPlay: () => toggleSong('drums'),
  onHear: (row, step) => {
    if (!player.playing) engine.hit(row, step);
  },
  onBeat(name) {
    let beat;
    project.batch(() => {
      project.editDrums((d) => (beat = useBeat(d, name)));
      // An empty song takes the beat's own speed; otherwise the song keeps its own.
      if (!project.song.tracks.some((t) => t.clips.length)) project.setTempo(beat.tempo);
    });
    if (Math.abs(beat.tempo - project.song.tempo) > 8) toast(`${name} is usually played at tempo ${beat.tempo}. The song is at ${Math.round(project.song.tempo)}.`);
    if (!player.playing) toggleSong('drums');
  },
  onKit: (name) => project.editDrums((d) => useKit(d, name)),
  onHit(row, id) {
    const [sound, pad] = id.split('|');
    project.editDrums((d) => {
      if (pad === undefined) useHit(d.rows[row], id);
      else d.rows[row].chop = { sound, pad: Number(pad) };
    });
  },
  onEffects: openEffects,
});

/** Put new notes in, for one line or all three, and let them be heard. */
function useLines(lines) {
  history.commit();
  project.editTune((t) => lines.forEach((notes, i) => notes && (t.parts[i].notes = notes)));
  history.commit();
  if (!player.playing) toggleSong('tune');
}
const chanceLines = (only) => randomLines(project.tune).map((l, i) => (only === null || only === i ? l : null));

const roll = new Roll(project, {
  onPlay: () => toggleSong('tune'),
  onHear(line, notes) {
    if (player.playing) return;
    hush();
    auditioned = notes.map((x) => engine.note(line, x, stepSeconds(project.song.tempo))).filter(Boolean);
  },
  onMatch() {
    const guess = buffer && guessNotes(mixDown(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))), buffer.sampleRate);
    if (!guess) {
      toast('No clear notes found in this sound, so nothing was changed.');
      return;
    }
    project.editTune((t) => {
      t.root = guess.root;
      setMood(t, guess.mood);
    });
    toast(`Best guess: ${project.active.name} sounds ${MOODS[guess.mood].name.toLowerCase()}. The notes now fit it.`);
  },
  onRandom: (only) => useLines(chanceLines(only)),
  async onWrite(words, only, signal) {
    engine.unlock(); // while the press still counts
    try {
      const lines = cleanLines(await askJson(tunePrompt(project.tune, project.song.tempo, words, only), { signal, seconds: 45 }), project.tune, only);
      if (!lines) throw new Error('unusable tune');
      useLines(lines);
      return 'Claude wrote this one. Change any note, or ask again.';
    } catch (err) {
      if (err?.why === 'cancelled') return 'Stopped. Your notes are as they were.';
      useLines(chanceLines(only));
      return `${claudeTrouble(err)}, so this tune was made by chance.`;
    }
  },
  onEffects: openEffects,
});

const rack = new Rack(project, {
  onHear(target) {
    const [kind, id, pad] = target.split(':');
    if (kind === 'pad') hearClip({ sound: id, pad: Number(pad) });
    else if (kind === 'row') engine.hit(Number(id));
    else if (kind === 'part') roll.h.onHear(Number(id), [{ n: 12, s: 0, len: 6, v: 0.8 }]);
    else if (kind === 'tune' && !player.playing && hasNotes(project.tune)) player.play('tune');
    else if (!player.playing) player.play(kind === 'drums' && hasDrums(project.drums) ? 'drums' : null);
  },
  async onDescribe(words, name, signal) {
    engine.unlock(); // while the press still counts
    try {
      const made = cleanPlugin(await askJson(pluginPrompt(words, name.replace(/ \(\d+\)$/, '')), { signal, seconds: 30 }));
      if (!made) throw new Error('unusable chain');
      return { ...made, name: made.name || words.slice(0, 32), text: `Claude made "${made.name || words}". Change any knob, or save it.` };
    } catch (err) {
      const made = pluginFromWords(words);
      return { ...made, text: `${claudeTrouble(err)}, so this is the closest ready-made chain: ${made.name}.` };
    }
  },
  load: () => store.get('chains'),
  save: (saved) => store.set('chains', saved),
});

let packVoice = null;
const hushPack = () => {
  try {
    packVoice?.stop();
  } catch {
    // Already over.
  }
  packVoice = null;
  $('sound-hear').setAttribute('aria-pressed', 'false');
};
/** Play audio as it is: no pads, no tempo, no effects. */
function hearRaw(buf) {
  const ctx = engine.unlock();
  hushPack();
  hush();
  player.stop();
  const voice = ctx.createBufferSource();
  voice.buffer = buf;
  voice.connect(engine.master);
  voice.addEventListener('ended', () => voice === packVoice && hushPack());
  voice.start();
  packVoice = voice;
}
$('sound-hear').addEventListener('click', () => {
  const on = $('sound-hear').getAttribute('aria-pressed') === 'true';
  hushPack();
  if (on || !buffer) return;
  hearRaw(buffer);
  $('sound-hear').setAttribute('aria-pressed', 'true');
});
$('sound-place').addEventListener('click', () => {
  history.commit();
  const placed = placeSound(project, project.activeId, { keep: true });
  history.commit();
  toast(placed ? `${project.active.name} is on track ${placed.track + 1}, from the start.` : 'Every track is in use. Remove one to make room.');
});
const packBox = new PackBox({
  onHear(key) {
    const ctx = engine.unlock();
    hearRaw(packBuffer(key));
  },
  onStop: hushPack,
  async onAdd(item) {
    const buf = packBuffer(item.key);
    const problem = noRoom(buf.duration);
    if (problem) return problem;
    history.commit();
    const single = item.key.startsWith('hit-');
    welcome.did('sound');
    const { id } = addMade({ name: item.name, source: 'demo', demo: item.key, tempo: item.tempo, match: !!item.tempo }, buf, single);
    if (single) {
      history.commit();
      return `Added ${item.name}. Tap an empty spot in the song to place it.`;
    }
    const placed = placeSound(project, id);
    if (placed) {
      if (placed.fresh) project.setTempo(item.tempo);
      fillWith(project, placed.clip.id);
    }
    history.commit();
    return placed ? `Added ${item.name} on track ${placed.track + 1}.` : `Added ${item.name}. Every track is in use, so remove one to place it.`;
  },
});

// ---------- Sound lab ----------
function toBuffer(channels, sampleRate) {
  const buf = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate });
  channels.forEach((c, i) => buf.copyToChannel(c, i));
  return buf;
}
let labVoice = null;
const labBox = new LabBox(project, {
  // The whole sound untouched, or a pad as it plays.
  async source({ sound, pad }) {
    if (pad < 0) return buffers.get(sound) || null;
    return buffers.has(sound) ? engine.renderPart({ sound, pad }, { tail: false }) : null;
  },
  run: runLabJob,
  onHear(channels, sampleRate, onEnd) {
    const ctx = engine.unlock();
    labVoice?.stop();
    player.stop();
    labVoice = ctx.createBufferSource();
    labVoice.buffer = toBuffer(channels, sampleRate);
    labVoice.onended = onEnd;
    labVoice.connect(engine.master);
    labVoice.start();
  },
  onHush() {
    labVoice?.stop();
    labVoice = null;
  },
  onKeep: (name, channels, sampleRate) => addRender(name, toBuffer(channels, sampleRate), true),
  onWarm: () => warmTurntable(engine.unlock()),
  onNeedle(channels, start) {
    player.stop();
    return putNeedle(engine.unlock(), engine.master, channels, start);
  },
});

/** Why a sound this long cannot be added, or null. */
function noRoom(seconds) {
  if (project.full) return `A project holds up to ${MAX_SOUNDS} sounds. Remove one to add another.`;
  if (totalSeconds() + seconds > MAX_TOTAL_SECONDS) return `Sounds in one project can add up to ${MAX_TOTAL_SECONDS / 60} minutes. Remove a sound to make room.`;
  return null;
}

/** Add audio made here. `single` keeps it as one chop. */
function addMade(meta, buf, single) {
  const id = newId('s');
  keepAudio(id, buf);
  const s = project.addSound({ ...meta, id }, buf.duration, single ? [0, buf.duration] : equalSlices(buf.duration, 16), single ? 'hits' : 16);
  project.setBrush(id, -1);
  return s;
}

/** Add a rendered mix as a new sound and store it like an upload. */
async function addRender(name, mix, single) {
  const problem = noRoom(mix.duration);
  if (problem) return problem;
  history.commit();
  const { id } = addMade({ name, source: 'made', tempo: single ? 0 : project.song.tempo, match: !single }, mix, single);
  history.commit();
  const saved = await store.set(audioKey(id), { name, type: 'audio/wav', bytes: encodeWav(mix) });
  return saved ? null : 'This sound will not be remembered after you close the page, because storage is blocked here.';
}

async function bouncePad(change, word) {
  const index = project.selected;
  const name = project.active.name.replace(/\.[a-z0-9]{2,4}$/i, '');
  if (!project.chop(index)) return;
  const mix = await change(await engine.renderPart({ sound: project.activeId, pad: index }));
  const title = `${name} ${index + 1} ${word}`;
  toast((await addRender(title, mix, true)) || `Added ${title} to your sounds.`);
}

// ---------- Sounds and song ----------
const soundList = new SoundList($('sounds'), {
  onPick(id) {
    project.setActive(id);
    project.setBrush(id, -1);
    showView('sample', true);
  },
  onRemove(id) {
    const name = project.sound(id)?.name || 'Sound';
    const clips = project.removeSound(id);
    if (clips < 0) return;
    engine.stopAll();
    forgetSpare();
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
    if (!found) return;
    // The editor follows the clip when it is already open on sounds.
    if ($('app').dataset.view === 'sample') showClip(found.clip);
    audition(found.clip);
  },
  onMove: (id, track, step) => project.moveClip(id, track, step),
  onLength: (id, len) => project.setClip(id, { len }),
  onRemove: (id) => project.removeClip(id),
  onMute(track, mute) {
    project.setTrack(track, { mute });
    if (!mute) fitSong(project); // an original brought back may be longer than the flip
  },
  onTrack: (track) => project.selectTrack(project.song.tracks[track].id),
  onBar: (bar) => project.toggleLoopBar(bar),
  onPlaceMove: (step) => project.addMove(moves.chosen, step),
  onPressMove: (id) => project.selectMove(id),
  onMoveMove: (id, step) => project.setMove(id, { step }),
  onMoveLength: (id, len) => project.setMove(id, { len }),
  onRemoveMove: (id) => project.removeMove(id),
  onZoom: renderSongBar,
  onMuteLoop: (key, mute) => editLoop(key, (d) => (d.mute = mute)),
  onLoopBar: (key, bar) => editLoop(key, (d) => (d.skip = d.skip.includes(bar) ? d.skip.filter((b) => b !== bar) : [...d.skip, bar])),
  onOpenLoop(key) {
    showView(key === 'tune' ? 'melody' : 'drums', true);
  },
});

const editLoop = (key, fn) => (key === 'tune' ? project.editTune(fn) : project.editDrums(fn));

const strip = new Strip($('strip'), project, {
  onEffects: openEffects,
  onEdit(id) {
    showClip(project.findClip(id).clip);
    showView('sample', true);
  },
  onFill(id) {
    if (!fillWith(project, id)) toast('It already reaches the end of the song.');
  },
});

/** Bring the sound and pad behind a clip into the editor. */
function showClip(clip) {
  project.setActive(clip.sound);
  if (clip.pad >= 0 && project.chop(clip.pad)) project.select(clip.pad);
}

const moves = new Moves($('moves'), {
  onHold(type) {
    engine.unlock();
    engine.mixer.holdMove(type, stepSeconds(project.song.tempo));
  },
  onRelease: () => engine.mixer?.releaseMoves(),
});

/** Play a clip right now, the way the song would. One at a time, so taps do not pile up. */
let auditioned = [];
function hush() {
  for (const v of auditioned) releaseVoice(engine.ctx, v);
  auditioned = [];
}
function hearClip(clip) {
  hush();
  auditioned = engine.playClip(clip);
}
function audition(clip) {
  if (!player.playing) hearClip(clip);
}

function toggleSong(only = null) {
  hush();
  player.toggle(only);
}

function brushOptions() {
  return project.sounds.map((s) => {
    const pads = Array.from({ length: s.points.length - 1 }, (_, i) =>
      `<option value="${s.id}|${i}">${esc(s.name)}, pad ${i + 1}</option>`).join('');
    return `<optgroup label="${esc(s.name)}"><option value="${s.id}|-1">${esc(s.name)}, whole sound</option>${pads}</optgroup>`;
  }).join('');
}

let brushKey = '';
function renderSongBar() {
  const song = project.song;
  $('bar-play').textContent = player.playing ? 'Stop' : 'Play';
  $('bar-play').setAttribute('aria-pressed', String(player.playing));
  const tempo = $('song-tempo');
  if (document.activeElement !== tempo) tempo.value = String(Math.round(song.tempo * 10) / 10);
  $('song-bars').value = String(song.bars);
  $('song-add-track').disabled = song.tracks.length >= MAX_TRACKS;
  $('song-swing').value = String(Math.round(song.swing * 100));
  $('song-swing-out').textContent = `${Math.round(song.swing * 100)}%`;
  $('song-delete').disabled = !project.selectedClip && !project.selectedMove;
  $('song-duplicate').disabled = !project.selectedClip && !project.selectedMove;
  $('strip-actions').hidden = !project.selectedClip && !project.selectedMove;
  strip.update();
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
$('bar-play').addEventListener('click', () => {
  if (player.playing) player.stop();
  else toggleSong();
});
$('song-tempo').addEventListener('change', (e) => {
  project.setTempo(e.target.value);
  e.target.value = String(Math.round(project.song.tempo * 10) / 10);
});
$('song-bars').innerHTML = BAR_CHOICES.map((b) => `<option value="${b}">${b} ${b === 1 ? 'bar' : 'bars'}</option>`).join('');
$('song-bars').addEventListener('change', (e) => project.setBars(Number(e.target.value)));
$('song-add-track').addEventListener('click', () => project.addTrack());
$('song-swing').addEventListener('input', (e) => project.setSwing(Number(e.target.value) / 100));
$('song-swing').addEventListener('dblclick', () => project.setSwing(0));
$('song-delete').addEventListener('click', deleteSelected);
$('song-duplicate').addEventListener('click', duplicateSelected);

function deleteSelected() {
  if (project.selectedClip) project.removeClip(project.selectedClip);
  else if (project.selectedMove) project.removeMove(project.selectedMove);
}

function duplicateSelected() {
  const found = project.selectedClip && project.findClip(project.selectedClip);
  if (found) {
    if (!project.duplicateClip(found.clip.id, clipSteps(project, found.clip) || 1)) toast('There is no room after this clip. Make the song longer first.');
    return;
  }
  const m = project.song.moves.find((x) => x.id === project.selectedMove);
  if (m && m.step + m.len < project.totalSteps) project.addMove(m.type, m.step + m.len, m.len);
}
$('song-zoom-in').addEventListener('click', () => timeline.zoomBy(1));
$('song-zoom-out').addEventListener('click', () => timeline.zoomBy(-1));
player.addEventListener('state', () => {
  renderSongBar();
  beatbox.update(player.playing && player.only === 'drums');
  roll.update(player.playing && player.only === 'tune');
  if (!player.playing || player.only) timeline.setPlayhead(null);
});

function press(index) {
  const chop = project.chop(index);
  if (!chop) return;
  project.select(index);
  engine.play(index, chop, project.pads[index]);
}

function render(what) {
  const { view } = $('app').dataset;
  if (view === 'drums' && ['drums', 'sounds', 'sample', 'points'].includes(what)) beatbox.update();
  if (view === 'effects' && what !== 'drag' && what !== 'select') rack.update();
  if (view === 'lab' && ['sounds', 'sample', 'points'].includes(what)) labBox.update();
  if (view === 'melody' && ['tune', 'sounds', 'sample', 'points'].includes(what)) roll.update();
  if (what === 'drums' || what === 'tune') timeline.request(songState());
  if (what === 'fx') {
    pads.update(project, buffer, cssColor('--pad-wave', $('pads')));
    return;
  }
  if (what === 'drums' || what === 'tune') return;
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
      $('sample-tempo').textContent = '';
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
  const sel = project.pads[project.selected];
  wave.setTrim(sel.trimStart, sel.trimEnd);
  wave.setSelected(project.selected);
  pads.update(project, buffer, cssColor('--pad-wave', $('pads')));
  inspector.update(project.selected, project.pads[project.selected], project.chop(project.selected), project);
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

$('stop').addEventListener('click', () => {
  player.stop();
  labBox.hush();
  hushPack();
  hush();
});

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
  if (document.querySelector('dialog[open]')) return;
  const t = e.target;
  const typing = t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) ||
    (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(t.type)));
  if (typing) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
    const key = e.key.toLowerCase();
    if (key === 'z') e.shiftKey ? history.redo() : history.undo();
    else if (key === 'y') history.redo();
    else if (key === 'd' && (project.selectedClip || project.selectedMove)) duplicateSelected();
    else return;
    e.preventDefault();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') {
    engine.stopAll();
    player.stop();
    labBox.hush();
    hushPack();
    hush();
    return;
  }
  const onControl = t instanceof HTMLElement && t.closest('button, select, input, label, a');
  if (e.key === ' ' && !onControl) {
    e.preventDefault();
    if (e.repeat) return;
    if (player.playing) player.stop();
    else toggleSong();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && !onControl && (project.selectedClip || project.selectedMove)) {
    e.preventDefault();
    deleteSelected();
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
    const at = player.position();
    timeline.setPlayhead(player.only ? null : at);
    const beat = at === null ? '1.1' : `${Math.floor(at / 16) + 1}.${Math.floor((at % 16) / 4) + 1}`;
    if ($('position').textContent !== beat) $('position').textContent = beat;
    const { drums, tune } = project;
    roll.setNow(at === null || $('tune').hidden || player.only === 'drums' || (!player.only && tune.skip.includes(Math.floor(at / 16)))
      ? null : at % (tune.bars * 16));
    beatbox.setNow(at === null || $('drums').hidden || player.only === 'tune' || (!player.only && drums.skip.includes(Math.floor(at / 16)))
      ? -1 : Math.floor(at) % (drums.bars * 16));
    const level = Math.min(1, engine.level() * 1.2);
    const shown = Math.max(level, lastLevel * 0.85);
    if (Math.abs(shown - lastLevel) > 0.002) meterFill.style.transform = `scaleX(${shown.toFixed(3)})`;
    lastLevel = shown;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- Loading ----------
/** Hold decoded audio (and measure it) under a sound id. */
function keepAudio(id, buf) {
  buffers.set(id, buf);
  engine.addSound(id, buf);
  analyses.set(id, analyseBuffer(buf));
}

/** Removed sounds stay in memory so Undo can bring them back, until that takes too much. */
function forgetSpare() {
  let total = [...buffers.values()].reduce((sum, b) => sum + b.duration, 0);
  for (const id of [...buffers.keys()]) {
    if (total <= MAX_TOTAL_SECONDS * 1.3) return;
    if (project.sound(id)) continue;
    total -= buffers.get(id).duration;
    buffers.delete(id);
    analyses.delete(id);
    engine.sounds.delete(id);
  }
}

/** Register decoded audio under `meta.id` and add it to the project as the active sound. */
function useSound(meta, buf) {
  const id = meta.id || newId('s');
  keepAudio(id, buf);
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
  // A project brought over from another device waits for its files: match by name first.
  const waiting = project.sounds.find((x) => x.missing && x.name === file.name)
    || (project.active?.missing ? project.active : null);
  if (project.full && !waiting) {
    toast(`A project holds up to ${MAX_SOUNDS} sounds. Remove one to add another.`);
    return;
  }
  $('sample-name').textContent = 'Loading';
  try {
    const bytes = await file.arrayBuffer();
    const { buffer: buf, trimmed, originalSeconds } = await decodeBytes(bytes);
    if (totalSeconds() - (waiting?.duration || 0) + buf.duration > MAX_TOTAL_SECONDS) {
      toast(`Sounds in one project can add up to ${MAX_TOTAL_SECONDS / 60} minutes. Remove a sound to make room.`);
      render('sample');
      return;
    }
    let id;
    if (waiting) {
      id = waiting.id;
      keepAudio(id, buf);
      project.fillSound(id, buf.duration);
      toast(`${file.name} is back in the project.`);
    } else {
      id = useSound({ name: file.name, source: 'upload', slices: 16 }, buf).id;
      welcome.did('sound');
      // Chopping and measuring belong to adding the sound: one step to undo.
      history.hold();
      const placed = placeSound(project, id);
      project.setBrush(id, -1);
      if (!placed) toast('Every track is in use, so this sound is not in the song yet.');
      // A fresh sound is chopped by its hits, which is what most people want first.
      Promise.allSettled([chop('hits'), measureTempo(id, placed)]).then(() => history.release());
    }
    if (trimmed) {
      toast(`That sound is ${Math.round(originalSeconds)} seconds long. The first ${Math.round(buf.duration)} seconds are loaded.`);
    }
    const saved = await store.set(audioKey(id), { name: file.name, type: file.type, bytes });
    if (!saved) toast('This sound will not be remembered after you close the page, because storage is blocked here.');
  } catch (err) {
    toast(err instanceof DecodeError ? err.message : 'Something went wrong loading that sound.');
    render('sample');
  }
}

/** Note a sound's own tempo, and let whole-sound clips follow the song when it is clear. */
/** Work out a new sound's own tempo, and fit its clip and the song to it. */
async function measureTempo(id, placed = null) {
  const result = await analyses.get(id);
  const s = project.sound(id);
  if (!s) return;
  const known = result?.tempo && result.confidence >= 0.2 && s.duration >= 1.5;
  const found = placed && project.findClip(placed.clip.id);
  project.batch(() => {
    if (known) {
      const tempo = songTempo(loopTempo(result.tempo, s.duration));
      // The first sound sets the speed of the song, so it plays exactly as it was recorded.
      // Later ones follow the song, except long recordings, which keep their own speed.
      project.setSound(id, { tempo, match: !!placed?.fresh || s.duration <= LONG_SECONDS });
      if (placed?.fresh && found) project.setTempo(tempo);
    }
    if (!found) return;
    fitSong(project, placed.fresh ? 4 : project.song.bars);
    if (known && isLoop(project, found.clip)) fillWith(project, found.clip.id);
  });
}
const LONG_SECONDS = 30;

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

// ---------- Flip it ----------
const flipFacts = () => ({
  mood: $('flip-mood').value.trim(),
  chops: buffer ? describeChops(buffer, project.chops.slice(0, 16)) : [],
  tempo: project.active?.tempo || 0,
  songTempo: project.song.tempo,
});
let lastFlip = null; // {sound, pattern}, so "Flip again" can ask for something different

function useFlip(plan, sound) {
  player.stop();
  history.commit(); // so undo comes back to exactly this
  if (project.activeId !== sound) project.setActive(sound);
  applyPlan(project, plan);
  history.commit();
  lastFlip = { sound, pattern: plan.pattern.map((p) => [p.step, p.pad + 1, p.lane]) };
  if (settings.ticks) sweep(engine.unlock());
  player.play();
  welcome.did('flip');
  const kept = project.song.tracks.findIndex((t) => t.mute && t.clips.length && t.clips.every((c) => c.sound === sound && c.pad === -1));
  if (kept >= 0) toast(`The original is still on track ${kept + 1}, muted. Tap Mute there to hear it.`);
}

function flipByChance(facts = flipFacts()) {
  const plan = randomPlan(facts);
  if (!plan) return 'There is nothing to flip yet. Add a sound first.';
  useFlip(plan, project.activeId);
  return 'Flipped by chance. Change anything on the pads or in the song, or flip again.';
}

const flipBox = new FlipBox({
  onRandom: () => flipByChance(),
  async onFlip(mood, signal) {
    engine.unlock(); // while the press still counts, so the result can play
    const facts = flipFacts();
    const sound = project.activeId;
    const points = project.points.length;
    if (!facts.chops.length) return 'There is nothing to flip yet. Add a sound first.';
    try {
      const raw = await askJson(flipPrompt({ ...facts, previous: lastFlip?.sound === sound ? lastFlip.pattern : null }), { signal, seconds: 30 });
      if (signal.aborted) return '';
      const s = project.sound(sound);
      const plan = s && s.points.length === points ? cleanPlan(raw, facts.chops.length, facts.songTempo) : null;
      if (!plan) throw new Error('unusable plan');
      useFlip(plan, sound);
      return `Claude made "${plan.name || mood || 'a new version'}". Change anything on the pads or in the song, or flip again.`;
    } catch (err) {
      if (signal.aborted) return '';
      return `${claudeTrouble(err)}, so this one is by chance. ${flipByChance()}`.replace('Flipped by chance. ', '');
    }
  },
});

// ---------- Project: export, copy, paste, new ----------
const stamp = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const SAVED = {
  saved: 'Saved.',
  declined: 'Not saved.',
  busy: 'Too many saves just now. Wait a moment, then try again.',
  too_large: 'That song is too long to save here. Make it shorter and try again.',
  missing: 'Saving files does not work in this view.',
  wrong_kind: 'This page may not save that kind of file.',
  unavailable: 'Saving files does not work here. Try opening this page in a browser.',
};

new ProjectDialog({
  async onExport({ tail, kind, say }) {
    const mix = await renderSong(project, engine.sounds, { sampleRate: SAMPLE_RATE, tail });
    const name = `fliplab-${stamp()}`;
    if (kind === 'mp3') {
      let mp3;
      try {
        say('Making the MP3');
        mp3 = await encodeMp3(mix, (part) => say(`Making the MP3, ${Math.round(part * 100)}%`));
      } catch {
        return 'The MP3 maker could not be loaded. Check your connection, or save as WAV.';
      }
      const result = await saveFile(`${name}.mp3`, new Blob([mp3], { type: 'audio/mpeg' }));
      // Some viewers only take certain file types; a zip always goes through.
      return SAVED[result === 'wrong_kind' ? await saveFile(`${name}.zip`, makeZip([{ name: `${name}.mp3`, data: mp3 }])) : result];
    }
    const result = await saveFile(`${name}.zip`, makeZip([{ name: `${name}.wav`, data: encodeWav(mix) }]));
    return SAVED[result];
  },
  async onBounce() {
    const mix = await renderSong(project, engine.sounds, { sampleRate: SAMPLE_RATE, tail: false });
    const name = `Song ${stamp()}`;
    return (await addRender(name, mix, false)) || `Added ${name} to your sounds.`;
  },
  onCopy: () => encodeProject(project.toJSON()),
  async onPaste(text) {
    const json = await decodeProject(text);
    if (!json) return 'That text is not a Fliplab project. Copy it again, all of it.';
    player.stop();
    history.commit();
    if (!(await openProject(json))) return 'That project could not be opened.';
    history.commit();
    return null;
  },
  async onNew() {
    player.stop();
    engine.stopAll();
    history.commit();
    project.clear();
    await startFresh();
    history.commit();
  },
});

// ---------- Small comforts ----------
let settings = { ticks: true, welcomed: false, silentTip: false, songMore: false, inspMore: false };
function keepSettings(patch) {
  settings = { ...settings, ...patch };
  store.set('settings', settings);
}
$('app-sounds').addEventListener('change', (e) => keepSettings({ ticks: e.target.checked }));
const canTick = () => settings.ticks && engine.running && !player.playing;
document.addEventListener('click', (e) => {
  if (canTick() && e.target.closest?.('[data-open], .toggle, .seg-btn, .mute, [data-chop]')) tick(engine.ctx);
});

const welcome = new Welcome({
  onStep(name) {
    if (name === 'sound') packBox.open();
    else if (name === 'flip') {
      showView('sample', true);
      if (!$('flip-mood').value) $('flip-mood').value = 'dreamy late night';
      flipBox.flip();
    } else {
      project.editDrums((d) => useBeat(d, 'Lo-fi chill'));
      welcome.did('drums');
      if (!player.playing) toggleSong();
    }
  },
  onDone: () => keepSettings({ welcomed: true }),
});

const isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
engine.addEventListener('statechange', () => {
  if (!isIos || settings.silentTip || !engine.running) return;
  keepSettings({ silentTip: true });
  toast('No sound? Check that silent mode is off and the volume is up.', 6000);
});

// ---------- Boot ----------
/** Find the audio for a saved sound: in memory, made in code, or stored on this device. */
async function audioFor(raw) {
  if (buffers.has(raw?.id)) return buffers.get(raw.id);
  if (raw?.source === 'demo') {
    if (Object.hasOwn(DEMO_SOUNDS, raw.demo)) return DEMO_SOUNDS[raw.demo].render();
    return packBuffer(raw.demo) || DEMO_SOUNDS.loop.render();
  }
  const audio = await store.get(audioKey(raw?.id));
  if (!audio?.bytes) return null;
  try {
    return (await decodeBytes(audio.bytes)).buffer;
  } catch {
    return null;
  }
}

/** Load a project from its JSON. Sounds without audio here become silent stand-ins. */
async function openProject(json) {
  const raws = json.sounds.filter((x) => x && typeof x === 'object').slice(0, MAX_SOUNDS);
  const found = await Promise.all(raws.map(audioFor));
  const durations = new Map();
  const lost = [];
  raws.forEach((raw, i) => {
    let buf = found[i];
    const spare = Number(raw.duration);
    delete raw.missing;
    if (!buf && spare > 0.01 && spare <= 91) {
      buf = new AudioBuffer({ numberOfChannels: 1, length: Math.round(spare * SAMPLE_RATE), sampleRate: SAMPLE_RATE });
      raw.missing = true;
      lost.push(String(raw.name || 'a sound'));
    }
    if (!buf) return;
    if (buffers.get(raw.id) !== buf) keepAudio(raw.id, buf);
    durations.set(raw.id, buf.duration);
  });
  if (!project.restore({ ...json, sounds: raws }, durations)) return false;
  if (lost.length) toast(`Add ${lost.length === 1 ? 'this file' : 'these files'} again to hear everything: ${lost.join(', ')}.`, 9000);
  return true;
}

/** Drop stored audio that no project uses any more. */
async function tidyStorage() {
  for (const key of await store.keys()) {
    if (typeof key === 'string' && key.startsWith('audio:') && !project.sound(key.slice(6))) await store.remove(key);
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
  useSound({ id: DEMO_SOUNDS.bass.id, name: DEMO_SOUNDS.bass.name, source: 'demo', demo: 'bass', tempo: DEMO_BASS.tempo, match: true, slices: 8 }, bass);
  useSound({ id: DEMO_SOUNDS.loop.id, name: DEMO_SOUNDS.loop.name, source: 'demo', demo: 'loop', tempo: DEMO.tempo, match: true, slices: 16 }, loop);
  // Loop all four bars, bass in on bar 3, and a stutter of chop 3 to lead back to the top.
  for (const [track, step, sound, pad] of STARTER) project.addClip(track, step, sound, pad);
  project.selectClip(null);
  project.setBrush(DEMO_SOUNDS.loop.id, -1);
}

/** The typeface comes last, so a slow connection never holds the app up. */
function loadFont() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
  link.addEventListener('load', () => (document.documentElement.dataset.font = 'ready'));
  link.addEventListener('error', () => (document.documentElement.dataset.font = 'none'));
  document.head.append(link);
}

async function boot() {
  const kept = await store.get('settings');
  for (const k of Object.keys(settings)) if (typeof kept?.[k] === 'boolean') settings[k] = kept[k];
  $('app-sounds').checked = settings.ticks;
  showMore('song', settings.songMore);
  showMore('insp', settings.inspMore);
  const saved = await upgrade(await store.get('project'));
  let restored = false;
  if (saved?.v === 2 && Array.isArray(saved.sounds)) restored = await openProject(saved);
  if (!restored) {
    buffers.clear();
    analyses.clear();
    await startFresh();
  }
  saveEnabled = true;
  if (!restored) saveProject();
  if (!saved && !settings.welcomed) welcome.show();
  history.reset();
  prepareSoon();
  tidyStorage();
  document.documentElement.dataset.ready = 'true';
  loadFont();
}

const ready = boot().catch((err) => {
  console.error(err);
  toast('The app could not start. Try reloading the page.', 10000);
});

// Handle for tests and debugging in the console.
window.__app = {
  engine, project, player, wave, timeline, beatbox, roll, rack, packBox, labBox, showView, showMore, saved: store.flushAll, ready, chop, analysisRanIn, history, flipBox,
  get buffer() { return buffer; },
  get analysis() { return analyses.get(project.activeId); },
  renderSong: (o) => renderSong(project, engine.sounds, o),
};
