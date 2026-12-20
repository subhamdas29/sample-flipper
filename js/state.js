// Project state: several sounds, each with its own chop points and 16 pads, plus a song
// made of tracks holding clips. Views listen for 'change' events with a `what` detail
// ('sample', 'points', 'drag', 'pad', 'select', 'sounds', 'song', 'brush') and redraw what they need.
//
// The sampler always edits the active sound. `project.points`, `project.pads` and friends
// read from the active sound, so sampler code does not need to know there are several.
import {
  PAD_COUNT, PAD_DEFAULTS, LIMITS, DEFAULT_SLICES, CHOP_MODES,
  STEPS_PER_BAR, MAX_TRACKS, DEFAULT_TRACKS, BAR_CHOICES, SONG_DEFAULTS, TEMPO_RANGE, MAX_SOUNDS,
} from './config.js';
import { toChops, sanitizePoints, equalSlices } from './audio/chop.js';

const num = (v, [lo, hi], fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function freshPad() {
  return { ...PAD_DEFAULTS };
}

export function sanitizePad(p) {
  const d = PAD_DEFAULTS;
  return {
    reverse: p?.reverse === true,
    pitch: Math.round(num(p?.pitch, LIMITS.pitch, d.pitch)),
    volume: num(p?.volume, LIMITS.volume, d.volume),
    pan: num(p?.pan, LIMITS.pan, d.pan),
  };
}

const cleanName = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : fallback);

export const trackName = (i) => `Track ${i + 1}`;

export function freshTrack(i) {
  return { id: newId('t'), name: trackName(i), mute: false, clips: [] };
}

export function freshSong() {
  return {
    tempo: SONG_DEFAULTS.tempo,
    bars: SONG_DEFAULTS.bars,
    tracks: Array.from({ length: DEFAULT_TRACKS }, (_, i) => freshTrack(i)),
  };
}

const MAX_STEP = BAR_CHOICES[BAR_CHOICES.length - 1] * STEPS_PER_BAR - 1;

export class Project extends EventTarget {
  constructor() {
    super();
    /** @type {{id:string,name:string,source:'demo'|'upload',demo?:string,duration:number,points:number[],slices:any,pads:object[],selected:number}[]} */
    this.sounds = [];
    this.activeId = null;
    this.song = freshSong();
    this.brush = { sound: null, pad: 0 }; // what a tap on the song grid places; pad -1 is the whole sound
    this.selectedClip = null;
  }

  emit(what) {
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

  get full() {
    return this.sounds.length >= MAX_SOUNDS;
  }

  /** Add a sound and make it active. `points` are its first chops. */
  addSound({ id = newId('s'), name, source, demo }, duration, points, slices) {
    const s = {
      id,
      name: cleanName(name, 'Sound'),
      source: source === 'demo' ? 'demo' : 'upload',
      ...(demo ? { demo } : {}),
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

  addClip(track, step, sound = this.brush.sound, pad = this.brush.pad) {
    const t = this.song.tracks[track];
    if (!t || !this.sound(sound)) return null;
    const clip = { id: newId('c'), sound, pad, step: Math.max(0, Math.min(MAX_STEP, Math.round(step))) };
    t.clips.push(clip);
    this.selectedClip = clip.id;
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

  removeClip(id) {
    const found = this.findClip(id);
    if (!found) return;
    const t = this.song.tracks[found.track];
    t.clips = t.clips.filter((c) => c.id !== id);
    if (this.selectedClip === id) this.selectedClip = null;
    this.emit('song');
  }

  selectClip(id) {
    if (this.selectedClip === id) return;
    this.selectedClip = id && this.findClip(id) ? id : null;
    this.emit('song');
  }

  setTrack(index, patch) {
    const t = this.song.tracks[index];
    if (!t) return;
    if ('mute' in patch) t.mute = patch.mute === true;
    this.emit('song');
  }

  addTrack() {
    if (this.song.tracks.length >= MAX_TRACKS) return false;
    this.song.tracks.push(freshTrack(this.song.tracks.length));
    this.emit('song');
    return true;
  }

  setTempo(tempo) {
    const t = Math.round(num(tempo, TEMPO_RANGE, this.song.tempo));
    if (t === this.song.tempo) return;
    this.song.tempo = t;
    this.emit('song');
  }

  setBars(bars) {
    if (!BAR_CHOICES.includes(bars) || bars === this.song.bars) return;
    this.song.bars = bars;
    this.emit('song');
  }

  // ---------- Saving ----------

  toJSON() {
    return {
      v: 2,
      sounds: this.sounds.map(({ id, name, source, demo, points, slices, pads, selected }) => (
        { id, name, source, ...(demo ? { demo } : {}), points, slices, pads, selected })),
      active: this.activeId,
      song: this.song,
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
      if (!duration || sounds.some((s) => s.id === raw.id)) continue;
      const points = sanitizePoints(raw.points, duration) || equalSlices(duration, DEFAULT_SLICES);
      sounds.push({
        id: String(raw.id),
        name: cleanName(raw.name, 'Sound'),
        source: raw.source === 'demo' ? 'demo' : 'upload',
        ...(typeof raw.demo === 'string' ? { demo: raw.demo } : {}),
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
    const b = saved.brush;
    this.brush = b && this.sound(b.sound) && Number.isInteger(b.pad) && b.pad >= -1 && b.pad < PAD_COUNT
      ? { sound: b.sound, pad: b.pad }
      : { sound: this.activeId, pad: this.selected };
    this.selectedClip = null;
    this.emit('sounds');
    this.emit('sample');
    this.emit('song');
    return true;
  }
}

export function sanitizeSong(raw, soundIds) {
  const song = freshSong();
  if (!raw || typeof raw !== 'object') return song;
  song.tempo = Math.round(num(raw.tempo, TEMPO_RANGE, song.tempo));
  if (BAR_CHOICES.includes(raw.bars)) song.bars = raw.bars;
  if (Array.isArray(raw.tracks) && raw.tracks.length) {
    song.tracks = raw.tracks.slice(0, MAX_TRACKS).map((t, i) => ({
      id: typeof t?.id === 'string' ? t.id : newId('t'),
      name: cleanName(t?.name, trackName(i)).slice(0, 24),
      mute: t?.mute === true,
      clips: (Array.isArray(t?.clips) ? t.clips : [])
        .filter((c) => soundIds.has(c?.sound) && Number.isInteger(c.pad) && c.pad >= -1 && c.pad < PAD_COUNT
          && Number.isInteger(c.step) && c.step >= 0 && c.step <= MAX_STEP)
        .slice(0, 512)
        .map((c) => ({ id: typeof c.id === 'string' ? c.id : newId('c'), sound: c.sound, pad: c.pad, step: c.step })),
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
