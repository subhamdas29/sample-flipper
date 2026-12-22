// Project state: several sounds, each with its own chop points and 16 pads, plus a song
// made of tracks holding clips. Views listen for 'change' events with a `what` detail
// ('sample', 'points', 'drag', 'pad', 'select', 'sounds', 'song', 'brush', 'drums', 'tune', 'fx') and redraw what they need.
//
// The sampler always edits the active sound. `project.points`, `project.pads` and friends
// read from the active sound, so sampler code does not need to know there are several.
import {
  PAD_COUNT, PAD_DEFAULTS, LIMITS, DEFAULT_SLICES, CHOP_MODES,
  STEPS_PER_BAR, MAX_TRACKS, DEFAULT_TRACKS, BAR_CHOICES, SONG_DEFAULTS, TEMPO_RANGE, MAX_SOUNDS,
  MAX_CLIPS_PER_TRACK, MOVES,
} from './config.js';
import { toChops, sanitizePoints, equalSlices } from './audio/chop.js';
import { plan } from './audio/voice.js';
import { cleanChain } from './effects.js';
import { freshDrums, cleanDrums } from './drums.js';
import { freshTune, cleanTune } from './tune.js';

const num = (v, [lo, hi], fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function freshPad() {
  return { ...PAD_DEFAULTS, layers: [], fx: [] };
}

// Ids end up in markup, and projects can be pasted in, so only plain ones are kept.
const plainId = /^[A-Za-z0-9_-]{1,64}$/;
const cleanId = (v, prefix) => (typeof v === 'string' && plainId.test(v) ? v : newId(prefix));

export const MAX_LAYERS = 3;

export function sanitizePad(p) {
  const d = PAD_DEFAULTS;
  const out = {
    reverse: p?.reverse === true,
    loop: p?.loop === true,
    keep: p?.keep === true,
    pitch: Math.round(num(p?.pitch, LIMITS.pitch, d.pitch)),
  };
  for (const k of ['speed', 'trimStart', 'trimEnd', 'fadeIn', 'fadeOut', 'filter', 'volume', 'pan']) {
    out[k] = Math.round(num(p?.[k], LIMITS[k], d[k]) * 1000) / 1000;
  }
  out.layers = (Array.isArray(p?.layers) ? p.layers : [])
    .filter((l) => typeof l?.sound === 'string' && plainId.test(l.sound) && Number.isInteger(l.pad) && l.pad >= 0 && l.pad < PAD_COUNT)
    .slice(0, MAX_LAYERS).map((l) => ({ sound: l.sound, pad: l.pad, volume: num(l.volume, [0, 1], 0.8) }));
  out.fx = cleanChain(p?.fx);
  // Always leave some of the chop to play.
  if (out.trimStart + out.trimEnd > 0.95) out.trimEnd = Math.max(0, Math.round((0.95 - out.trimStart) * 1000) / 1000);
  return out;
}

const cleanName = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : fallback);

export const trackName = (i) => `Track ${i + 1}`;

export function freshTrack(i) {
  return { id: newId('t'), name: trackName(i), mute: false, volume: 1, fx: [], clips: [] };
}

export function freshSong() {
  return {
    tempo: SONG_DEFAULTS.tempo,
    bars: SONG_DEFAULTS.bars,
    swing: 0, // 0..1, how late every second step plays
    loop: null, // [first bar, last bar] to play over and over, or null for the whole song
    moves: [], // {id, type, step, len}
    fx: [], // effects on the whole mix
    tracks: Array.from({ length: DEFAULT_TRACKS }, (_, i) => freshTrack(i)),
  };
}

const SOURCES = ['demo', 'upload', 'made'];
const MAX_STEP = BAR_CHOICES[BAR_CHOICES.length - 1] * STEPS_PER_BAR - 1;

export class Project extends EventTarget {
  constructor() {
    super();
    /** @type {{id:string,name:string,source:'demo'|'upload',demo?:string,duration:number,points:number[],slices:any,pads:object[],selected:number}[]} */
    this.sounds = [];
    this.activeId = null;
    this.song = freshSong();
    this.drums = freshDrums();
    this.tune = freshTune();
    this.brush = { sound: null, pad: 0 }; // what a tap on the song grid places; pad -1 is the whole sound
    this.selectedClip = null;
    this.selectedTrack = null;
    this.selectedMove = null;
    this.held = null; // changes waiting for the end of a batch
  }

  /** Make several changes at once; views hear about them together at the end. */
  batch(fn) {
    if (this.held) return fn();
    this.held = new Set();
    try {
      return fn();
    } finally {
      const all = [...this.held];
      this.held = null;
      all.forEach((what) => this.emit(what));
    }
  }

  emit(what) {
    if (this.held) {
      this.held.add(what);
      return;
    }
    this.dispatchEvent(new CustomEvent('change', { detail: { what } }));
  }

  // ---------- Sounds ----------

  get active() {
    return this.sounds.find((s) => s.id === this.activeId) || null;
  }

  sound(id) {
    return this.sounds.find((s) => s.id === id) || null;
  }

  /** Meta of the active sound, for display. */
  get sample() {
    const a = this.active;
    return a ? { name: a.name, source: a.source, duration: a.duration } : null;
  }

  get points() {
    return this.active?.points || [];
  }

  get pads() {
    return this.active?.pads || Array.from({ length: PAD_COUNT }, freshPad);
  }

  get slices() {
    return this.active?.slices ?? DEFAULT_SLICES;
  }

  get selected() {
    return this.active?.selected ?? 0;
  }

  get chops() {
    return toChops(this.points);
  }

  chop(index, sound = this.active) {
    const p = sound?.points;
    if (!p || index < 0 || index >= p.length - 1) return null;
    return { start: p[index], end: p[index + 1] };
  }

  /** The part of a sound a clip plays: one chop, or the whole sound between the outer markers. */
  clipChop(clip) {
    const s = this.sound(clip.sound);
    if (!s) return null;
    if (clip.pad === -1) return { start: s.points[0], end: s.points[s.points.length - 1] };
    return this.chop(clip.pad, s);
  }

  /** Settings a clip plays with: its pad's settings, or plain settings for a whole-sound clip. */
  clipSettings(clip) {
    const s = this.sound(clip.sound);
    if (!s || clip.pad === -1) return freshPad();
    return s.pads[clip.pad] || freshPad();
  }

  /** How much faster a whole-sound clip plays so it fits the song's tempo. 1 leaves it alone. */
  tempoMul(clip) {
    const s = this.sound(clip.sound);
    if (!s || clip.pad !== -1 || !s.match || !s.tempo) return 1;
    return Math.min(2.5, Math.max(0.4, this.song.tempo / s.tempo));
  }

  /** Voice options for a clip: tempo match, and how long it plays. */
  clipOptions(clip) {
    const tempoMul = this.tempoMul(clip);
    if (clip.len) return { tempoMul, seconds: (clip.len * 60) / this.song.tempo / 4 };
    const settings = this.clipSettings(clip);
    const chop = this.clipChop(clip);
    // A looping pad plays one pass unless the clip is stretched longer.
    return { tempoMul, seconds: settings.loop && chop ? plan(chop, settings, { tempoMul }).natural : null };
  }

  get full() {
    return this.sounds.length >= MAX_SOUNDS;
  }

  /** Add a sound and make it active. `points` are its first chops. */
  addSound({ id = newId('s'), name, source, demo, tempo = 0, match = false }, duration, points, slices) {
    const s = {
      id,
      name: cleanName(name, 'Sound'),
      source: SOURCES.includes(source) ? source : 'upload',
      ...(demo ? { demo } : {}),
      tempo, // its own tempo, 0 when unknown
      match, // whole-sound clips follow the song's tempo
      duration,
      points: points || equalSlices(duration, DEFAULT_SLICES),
      slices: slices || DEFAULT_SLICES,
      pads: Array.from({ length: PAD_COUNT }, freshPad),
      selected: 0,
    };
    this.sounds.push(s);
    this.activeId = s.id;
    this.brush = { sound: s.id, pad: 0 };
    this.emit('sounds');
    this.emit('sample');
    return s;
  }

  /** Give a stand-in sound its real audio. Chops keep their places when the length fits. */
  fillSound(id, duration) {
    const s = this.sound(id);
    if (!s) return;
    delete s.missing;
    if (Math.abs(duration - s.duration) > 0.05) {
      s.points = sanitizePoints(s.points.map((p) => (p / s.duration) * duration), duration) || equalSlices(duration, DEFAULT_SLICES);
    } else s.points[s.points.length - 1] = Math.min(duration, s.points[s.points.length - 1]);
    s.duration = duration;
    this.emit('sounds');
    this.emit('sample');
    this.emit('song');
  }

  /** Empty the project, ready for new sounds. */
  clear() {
    this.sounds = [];
    this.activeId = null;
    this.song = freshSong();
    this.drums = freshDrums();
    this.tune = freshTune();
    this.brush = { sound: null, pad: 0 };
    this.selectedClip = null;
    this.selectedTrack = null;
    this.selectedMove = null;
  }

  /** Remove a sound and every clip that uses it. Returns how many clips went with it. */
  removeSound(id) {
    const i = this.sounds.findIndex((s) => s.id === id);
    if (i < 0 || this.sounds.length < 2) return -1;
    this.sounds.splice(i, 1);
    let removed = 0;
    for (const t of this.song.tracks) {
      const before = t.clips.length;
      t.clips = t.clips.filter((c) => c.sound !== id);
      removed += before - t.clips.length;
    }
    if (this.selectedClip && !this.findClip(this.selectedClip)) this.selectedClip = null;
    if (this.activeId === id) this.activeId = this.sounds[Math.min(i, this.sounds.length - 1)].id;
    if (this.brush.sound === id) this.brush = { sound: this.activeId, pad: this.selected };
    this.emit('sounds');
    this.emit('sample');
    this.emit('song');
    return removed;
  }

  /** Change a sound's name, tempo or tempo matching. */
  setSound(id, patch) {
    const s = this.sound(id);
    if (!s) return;
    if ('name' in patch) s.name = cleanName(patch.name, s.name);
    if ('tempo' in patch) s.tempo = patch.tempo ? Math.round(num(patch.tempo, [30, 300], s.tempo) * 100) / 100 : 0;
    if ('match' in patch) s.match = patch.match === true;
    this.emit('sounds');
  }

  setActive(id) {
    if (id === this.activeId || !this.sound(id)) return;
    this.activeId = id;
    this.emit('sounds');
    this.emit('sample');
  }

  setPoints(points, slices, what = 'points') {
    const a = this.active;
    if (!a) return;
    a.points = points;
    if (slices) a.slices = slices;
    if (a.selected >= a.points.length - 1) a.selected = 0;
    this.emit(what);
  }

  setPad(index, patch) {
    const a = this.active;
    if (!a) return;
    a.pads[index] = sanitizePad({ ...a.pads[index], ...patch });
    this.emit('pad');
  }

  resetPad(index) {
    const a = this.active;
    if (!a) return;
    a.pads[index] = freshPad();
    this.emit('pad');
  }

  select(index) {
    const a = this.active;
    if (!a) return;
    if (index !== a.selected) {
      a.selected = index;
      this.emit('select');
    }
    this.setBrush(a.id, index);
  }

  setBrush(sound, pad) {
    if (!this.sound(sound) || !Number.isInteger(pad) || pad < -1 || pad >= PAD_COUNT) return;
    if (this.brush.sound === sound && this.brush.pad === pad) return;
    this.brush = { sound, pad };
    this.emit('brush');
  }

  // ---------- Song ----------

  get totalSteps() {
    return this.song.bars * STEPS_PER_BAR;
  }

  findClip(id) {
    for (let t = 0; t < this.song.tracks.length; t++) {
      const clip = this.song.tracks[t].clips.find((c) => c.id === id);
      if (clip) return { clip, track: t };
    }
    return null;
  }

  addClip(track, step, sound = this.brush.sound, pad = this.brush.pad, { len = null, nudge = 0 } = {}) {
    const t = this.song.tracks[track];
    if (!t || !this.sound(sound) || t.clips.length >= MAX_CLIPS_PER_TRACK) return null;
    const clip = { id: newId('c'), sound, pad, step: Math.max(0, Math.min(MAX_STEP, Math.round(step))), len, nudge };
    t.clips.push(clip);
    this.selectedClip = clip.id;
    this.selectedTrack = null;
    this.selectedMove = null;
    this.emit('song');
    return clip;
  }

  moveClip(id, track, step) {
    const found = this.findClip(id);
    const target = this.song.tracks[track];
    if (!found || !target) return;
    const s = Math.max(0, Math.min(this.totalSteps - 1, Math.round(step)));
    if (found.track === track && found.clip.step === s) return;
    found.clip.step = s;
    if (found.track !== track) {
      const from = this.song.tracks[found.track];
      from.clips = from.clips.filter((c) => c !== found.clip);
      target.clips.push(found.clip);
    }
    this.emit('song');
  }

  /** Set a clip's length in steps (null: as long as it sounds) or its nudge (-0.5..0.5 steps). */
  setClip(id, patch) {
    const found = this.findClip(id);
    if (!found) return;
    const { clip } = found;
    if ('len' in patch) clip.len = patch.len === null ? null : num(Math.round(patch.len * 4) / 4, [0.25, MAX_STEP + 1], clip.len);
    if ('nudge' in patch) clip.nudge = Math.round(num(patch.nudge, [-0.5, 0.5], 0) * 100) / 100;
    this.emit('song');
  }

  /** Put a copy of a clip right after it, on the grid. Returns the copy. */
  duplicateClip(id, steps) {
    const found = this.findClip(id);
    if (!found) return null;
    const { clip, track } = found;
    const next = clip.step + Math.max(1, Math.round(steps));
    if (next >= this.totalSteps) return null;
    return this.addClip(track, next, clip.sound, clip.pad, { len: clip.len, nudge: clip.nudge });
  }

  removeClip(id) {
    const found = this.findClip(id);
    if (!found) return;
    const t = this.song.tracks[found.track];
    t.clips = t.clips.filter((c) => c.id !== id);
    if (this.selectedClip === id) this.selectedClip = null;
    this.emit('song');
  }

  /** Select one thing in the song: a clip, a track or a move. */
  selectClip(id) {
    if (this.selectedClip === id && !this.selectedTrack && !this.selectedMove) return;
    this.selectedClip = id && this.findClip(id) ? id : null;
    this.selectedTrack = null;
    this.selectedMove = null;
    this.emit('song');
  }

  selectTrack(id) {
    this.selectedClip = null;
    this.selectedMove = null;
    this.selectedTrack = this.song.tracks.some((t) => t.id === id) ? id : null;
    this.emit('song');
  }

  selectMove(id) {
    this.selectedClip = null;
    this.selectedTrack = null;
    this.selectedMove = this.song.moves.some((m) => m.id === id) ? id : null;
    this.emit('song');
  }

  setTrack(index, patch) {
    const t = this.song.tracks[index];
    if (!t) return;
    if ('mute' in patch) t.mute = patch.mute === true;
    if ('volume' in patch) t.volume = num(patch.volume, [0, 1.5], t.volume);
    if ('name' in patch) t.name = cleanName(patch.name, trackName(index)).slice(0, 24);
    this.emit('song');
  }

  removeTrack(index) {
    if (this.song.tracks.length < 2 || !this.song.tracks[index]) return;
    this.song.tracks.splice(index, 1);
    if (this.selectedClip && !this.findClip(this.selectedClip)) this.selectedClip = null;
    this.selectedTrack = null;
    this.emit('song');
  }

  // ---------- Moves ----------

  /** Place a move. Moves share one row, so it replaces what it overlaps. */
  addMove(type, step, len = MOVES[type]?.len) {
    if (!MOVES[type]) return null;
    const move = { id: newId('m'), type, step: Math.max(0, Math.min(MAX_STEP, Math.round(step))), len };
    this.song.moves = this.song.moves.filter((m) => m.step + m.len <= move.step || m.step >= move.step + move.len);
    this.song.moves.push(move);
    this.selectedMove = move.id;
    this.selectedClip = null;
    this.selectedTrack = null;
    this.emit('song');
    return move;
  }

  setMove(id, patch) {
    const m = this.song.moves.find((x) => x.id === id);
    if (!m) return;
    if ('step' in patch) m.step = Math.round(num(patch.step, [0, this.totalSteps - 1], m.step));
    if ('len' in patch) m.len = Math.round(num(patch.len, [1, 64], m.len));
    this.song.moves = this.song.moves.filter((x) => x === m || x.step + x.len <= m.step || x.step >= m.step + m.len);
    this.emit('song');
  }

  removeMove(id) {
    this.song.moves = this.song.moves.filter((m) => m.id !== id);
    if (this.selectedMove === id) this.selectedMove = null;
    this.emit('song');
  }

  addTrack() {
    if (this.song.tracks.length >= MAX_TRACKS) return false;
    this.song.tracks.push(freshTrack(this.song.tracks.length));
    this.emit('song');
    return true;
  }

  setTempo(tempo) {
    const t = Math.round(num(tempo, TEMPO_RANGE, this.song.tempo) * 100) / 100;
    if (t === this.song.tempo) return;
    this.song.tempo = t;
    this.emit('song');
  }

  setSwing(swing) {
    this.song.swing = Math.round(num(swing, [0, 1], 0) * 100) / 100;
    this.emit('song');
  }

  /** The steps being played: the looped bars, or the whole song. */
  get loopRange() {
    const l = this.song.loop;
    if (!l || l[0] >= this.song.bars) return { from: 0, to: this.totalSteps };
    return { from: l[0] * STEPS_PER_BAR, to: Math.min(this.song.bars, l[1] + 1) * STEPS_PER_BAR };
  }

  /** Tap a bar to loop it, tap another to reach that far, tap inside to stop looping. */
  toggleLoopBar(bar) {
    const l = this.song.loop;
    if (!l) this.song.loop = [bar, bar];
    else if (bar >= l[0] && bar <= l[1]) this.song.loop = null;
    else this.song.loop = [Math.min(l[0], bar), Math.max(l[1], bar)];
    this.emit('song');
  }

  setBars(bars) {
    if (!BAR_CHOICES.includes(bars) || bars === this.song.bars) return;
    this.song.bars = bars;
    if (this.song.loop && this.song.loop[1] >= bars) this.song.loop = null;
    this.emit('song');
  }

  // ---------- Drums ----------

  /** Change the drums in place; `fn` gets them. */
  editDrums(fn) {
    fn(this.drums);
    this.emit('drums');
  }

  /** Change the melody part in place; `fn` gets it. */
  editTune(fn) {
    fn(this.tune);
    this.emit('tune');
  }

  // ---------- Effects ----------

  /**
   * What a chain sits on: 'mix', 'drums', 'tune', 'track:<id>', 'row:<index>', 'part:<index>' or 'pad:<sound>:<index>'.
   * Returns the object holding `fx`, or null.
   */
  fxHolder(target) {
    const [kind, id, index] = String(target).split(':');
    if (kind === 'mix') return this.song;
    if (kind === 'drums') return this.drums;
    if (kind === 'tune') return this.tune;
    if (kind === 'part') return this.tune.parts[Number(id)] || null;
    if (kind === 'row') return this.drums.rows[Number(id)] || null;
    if (kind === 'track') return this.song.tracks.find((t) => t.id === id) || null;
    if (kind === 'pad') return this.sound(id)?.pads[Number(index)] || null;
    return null;
  }

  setFx(target, list) {
    const holder = this.fxHolder(target);
    if (!holder) return;
    holder.fx = cleanChain(list);
    this.emit('fx');
  }

  // ---------- Saving ----------

  toJSON() {
    return {
      v: 2,
      sounds: this.sounds.map(({ id, name, source, demo, tempo, match, missing, duration, points, slices, pads, selected }) => (
        { id, name, source, ...(demo ? { demo } : {}), tempo, match, ...(missing ? { missing } : {}), duration, points, slices, pads, selected })),
      active: this.activeId,
      song: this.song,
      drums: this.drums,
      tune: this.tune,
      brush: this.brush,
    };
  }

  /**
   * Apply saved v2 JSON. `durations` maps sound id to the length of its loaded audio;
   * sounds whose audio did not load are left out, with their clips. Ignores anything invalid.
   */
  restore(saved, durations) {
    if (!saved || saved.v !== 2 || !Array.isArray(saved.sounds)) return false;
    const sounds = [];
    for (const raw of saved.sounds.slice(0, MAX_SOUNDS)) {
      const duration = durations.get(raw?.id);
      if (!duration || !plainId.test(raw.id) || sounds.some((s) => s.id === raw.id)) continue;
      const points = sanitizePoints(raw.points, duration) || equalSlices(duration, DEFAULT_SLICES);
      sounds.push({
        id: String(raw.id),
        name: cleanName(raw.name, 'Sound'),
        source: SOURCES.includes(raw.source) ? raw.source : 'upload',
        ...(typeof raw.demo === 'string' ? { demo: raw.demo } : {}),
        tempo: raw.tempo ? num(raw.tempo, [30, 300], 0) : 0,
        match: raw.match === true,
        ...(raw.missing === true ? { missing: true } : {}),
        duration,
        points,
        slices: CHOP_MODES.includes(raw.slices) ? raw.slices : DEFAULT_SLICES,
        pads: Array.from({ length: PAD_COUNT }, (_, i) => sanitizePad(raw.pads?.[i])),
        selected: Number.isInteger(raw.selected) && raw.selected >= 0 && raw.selected < points.length - 1 ? raw.selected : 0,
      });
    }
    if (!sounds.length) return false;
    this.sounds = sounds;
    this.activeId = sounds.some((s) => s.id === saved.active) ? saved.active : sounds[0].id;
    this.song = sanitizeSong(saved.song, new Set(sounds.map((s) => s.id)));
    this.drums = cleanDrums(saved.drums);
    this.tune = cleanTune(saved.tune);
    const b = saved.brush;
    this.brush = b && this.sound(b.sound) && Number.isInteger(b.pad) && b.pad >= -1 && b.pad < PAD_COUNT
      ? { sound: b.sound, pad: b.pad }
      : { sound: this.activeId, pad: this.selected };
    this.selectedClip = null;
    this.selectedTrack = null;
    this.selectedMove = null;
    this.emit('sounds');
    this.emit('sample');
    this.emit('song');
    this.emit('drums');
    this.emit('tune');
    this.emit('fx');
    return true;
  }
}

export function sanitizeSong(raw, soundIds) {
  const song = freshSong();
  if (!raw || typeof raw !== 'object') return song;
  song.tempo = Math.round(num(raw.tempo, TEMPO_RANGE, song.tempo) * 100) / 100;
  if (BAR_CHOICES.includes(raw.bars)) song.bars = raw.bars;
  song.swing = num(raw.swing, [0, 1], 0);
  song.fx = cleanChain(raw.fx);
  const l = raw.loop;
  if (Array.isArray(l) && Number.isInteger(l[0]) && Number.isInteger(l[1]) && l[0] >= 0 && l[0] <= l[1] && l[1] < song.bars) song.loop = [l[0], l[1]];
  if (Array.isArray(raw.moves)) {
    song.moves = raw.moves
      .filter((m) => typeof m?.type === 'string' && Object.hasOwn(MOVES, m.type) && Number.isInteger(m.step) && m.step >= 0 && m.step <= MAX_STEP)
      .slice(0, 128)
      .map((m) => ({ id: cleanId(m.id, 'm'), type: m.type, step: m.step, len: Math.round(num(m.len, [1, 64], MOVES[m.type].len)) }));
  }
  if (Array.isArray(raw.tracks) && raw.tracks.length) {
    song.tracks = raw.tracks.slice(0, MAX_TRACKS).map((t, i) => ({
      id: cleanId(t?.id, 't'),
      name: cleanName(t?.name, trackName(i)).slice(0, 24),
      mute: t?.mute === true,
      volume: num(t?.volume ?? 1, [0, 1.5], 1),
      fx: cleanChain(t?.fx),
      clips: (Array.isArray(t?.clips) ? t.clips : [])
        .filter((c) => soundIds.has(c?.sound) && Number.isInteger(c.pad) && c.pad >= -1 && c.pad < PAD_COUNT
          && Number.isInteger(c.step) && c.step >= 0 && c.step <= MAX_STEP)
        .slice(0, MAX_CLIPS_PER_TRACK)
        .map((c) => ({
          id: cleanId(c.id, 'c'),
          sound: c.sound,
          pad: c.pad,
          step: c.step,
          len: c.len ? num(c.len, [0.25, MAX_STEP + 1], null) : null,
          nudge: num(c.nudge, [-0.5, 0.5], 0),
        })),
    }));
  }
  return song;
}

/** Turn a v1 save (one sample) into v2, given the id its sound now has. */
export function migrateV1(saved, id, name) {
  return {
    v: 2,
    sounds: [{
      id,
      name,
      source: saved.sample?.source === 'demo' ? 'demo' : 'upload',
      ...(saved.sample?.source === 'demo' ? { demo: 'loop' } : {}),
      points: saved.points,
      slices: saved.slices,
      pads: saved.pads,
      selected: saved.selected,
    }],
    active: id,
    song: null,
    brush: null,
  };
}
