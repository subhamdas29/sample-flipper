// The drum part of a project: eight rows of steps, looping under the song.
import { ROW_VOICES, KITS, BEATS, HITS, hit, freshRow, readSteps } from './drumkit.js';
import { VOICES } from './audio/drums.js';
import { cleanChain } from './effects.js';
import { PAD_COUNT, STEPS_PER_BAR, BAR_CHOICES } from './config.js';

export const DRUM_BARS = [1, 2, 4];
export const ROLLS = [1, 2, 3, 4, 6, 8];
const MAX_SONG_BARS = BAR_CHOICES[BAR_CHOICES.length - 1];
const plainId = /^[A-Za-z0-9_-]{1,64}$/;

const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const round = (v) => Math.round(v * 100) / 100;

export function freshDrums(kit = 'Boom bap') {
  return {
    bars: 1, // length of the beat
    volume: 0.9,
    mute: false,
    skip: [], // bars of the song without drums
    fx: [],
    rows: KITS[kit].map(freshRow),
  };
}

export const hasDrums = (drums) => drums.rows.some((r) => Object.keys(r.steps).length);

export const cleanStep = (s) => ({
  v: round(num(s?.v, 0.05, 1, 0.8)),
  roll: ROLLS.includes(s?.roll) ? s.roll : 1,
  pitch: Math.round(num(s?.pitch, -24, 24, 0)),
  nudge: round(num(s?.nudge, -0.5, 0.5, 0)),
  slide: s?.slide === true,
});

export function cleanRow(raw, i) {
  const row = freshRow(KITS['Boom bap'][i]);
  if (!raw || typeof raw !== 'object') return row;
  if (typeof raw.voice === 'string' && Object.hasOwn(VOICES, raw.voice)) row.voice = raw.voice;
  row.name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 24) : row.name;
  row.pitch = Math.round(num(raw.pitch, -24, 24, 0));
  for (const k of ['length', 'tone', 'punch']) row[k] = round(num(raw[k], 0, 1, 0.5));
  row.volume = round(num(raw.volume, 0, 1.5, 0.8));
  row.pan = round(num(raw.pan, -1, 1, 0));
  row.mute = raw.mute === true;
  row.fx = cleanChain(raw.fx);
  const c = raw.chop;
  row.chop = typeof c?.sound === 'string' && plainId.test(c.sound) && Number.isInteger(c.pad) && c.pad >= 0 && c.pad < PAD_COUNT
    ? { sound: c.sound, pad: c.pad } : null;
  if (raw.steps && typeof raw.steps === 'object') {
    for (let s = 0; s < DRUM_BARS.at(-1) * STEPS_PER_BAR; s++) if (raw.steps[s]) row.steps[s] = cleanStep(raw.steps[s]);
  }
  return row;
}

export function cleanDrums(raw) {
  const d = freshDrums();
  if (!raw || typeof raw !== 'object') return d;
  if (DRUM_BARS.includes(raw.bars)) d.bars = raw.bars;
  d.volume = round(num(raw.volume, 0, 1.5, 0.9));
  d.mute = raw.mute === true;
  if (Array.isArray(raw.skip)) d.skip = [...new Set(raw.skip.filter((b) => Number.isInteger(b) && b >= 0 && b < MAX_SONG_BARS))];
  d.fx = cleanChain(raw.fx);
  if (Array.isArray(raw.rows)) d.rows = ROW_VOICES.map((_, i) => cleanRow(raw.rows[i], i));
  return d;
}

/** Give a row another sound from the starter pack, keeping its steps, level and effects. */
export function useHit(row, id) {
  const h = hit(id);
  if (!h) return;
  Object.assign(row, { voice: h.voice, name: h.name, chop: null, ...h.settings });
}

/** Which starter hit a row still matches, or null once its knobs were moved. */
export const hitOf = (row) => (row.chop ? null : HITS.find((h) => h.voice === row.voice
  && ['pitch', 'length', 'tone', 'punch'].every((k) => Math.abs(h.settings[k] - row[k]) < 0.005)) || null);

export const useKit = (drums, name) => KITS[name].forEach((id, i) => useHit(drums.rows[i], id));

export function useBeat(drums, name) {
  const beat = BEATS[name];
  useKit(drums, beat.kit);
  drums.bars = 2;
  drums.rows.forEach((r, i) => {
    const sub = i === ROW_VOICES.indexOf('sub');
    r.steps = readSteps(beat.rows[i], sub ? beat.sub : {}, sub ? beat.slides : []);
  });
  return beat;
}

/** The steps of a row that play on one step of the song, if the drums play in that bar. */
export function drumStep(drums, songStep) {
  const bar = Math.floor(songStep / STEPS_PER_BAR);
  if (drums.skip.includes(bar)) return -1;
  return songStep % (drums.bars * STEPS_PER_BAR);
}
