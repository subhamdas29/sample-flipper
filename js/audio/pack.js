// The starter pack as sounds for the sampler: single hits, beats and short melodies, all made in
// code the moment they are picked. A made sound is saved by its key, not by its audio.
import { HITS, BEATS, KITS, hit, readSteps } from '../drumkit.js';
import { renderDrum } from './drums.js';
import { renderNote } from './synths.js';

const SR = 44100;

// Notes are [step, length in steps, pitches]. Two bars of 16 steps.
const TUNES = {
  'Dusty keys': { tempo: 84, inst: 'keys', notes: [[0, 7, [57, 60, 64, 67]], [8, 3, [57, 60, 64]], [11, 5, [55, 59, 62]], [16, 7, [53, 57, 60, 64]], [24, 4, [52, 55, 59]], [28, 4, [55, 59, 62, 65]]] },
  'Night strings': { tempo: 74, inst: 'pad', notes: [[0, 16, [50, 57, 60, 65]], [16, 8, [46, 53, 58, 62]], [24, 8, [48, 55, 60, 64]]] },
  'Music box': { tempo: 96, inst: 'bell', notes: [[0, 2, [76]], [2, 2, [79]], [4, 4, [83]], [8, 2, [81]], [10, 2, [79]], [12, 4, [74]], [16, 2, [76]], [18, 2, [79]], [20, 4, [86]], [24, 2, [83]], [26, 6, [79]], [0, 16, [52]], [16, 16, [48]]] },
  'Porch strings': { tempo: 100, inst: 'pluck', notes: [[0, 6, [45]], [2, 4, [57]], [4, 4, [60]], [6, 4, [64]], [8, 4, [60]], [10, 4, [57]], [12, 4, [64]], [14, 2, [67]], [16, 6, [41]], [18, 4, [53]], [20, 4, [57]], [22, 4, [60]], [24, 4, [43]], [26, 4, [55]], [28, 4, [59]], [30, 2, [62]]] },
  'Round bass': { tempo: 92, inst: 'bass', notes: [[0, 3, [33]], [3, 2, [33]], [6, 3, [36]], [10, 2, [38]], [12, 3, [40]], [16, 3, [29]], [19, 2, [29]], [22, 3, [33]], [26, 2, [31]], [28, 4, [31]]] },
  'Chapel organ': { tempo: 80, inst: 'organ', notes: [[0, 8, [48, 60, 64, 67]], [8, 8, [47, 59, 62, 67]], [16, 8, [45, 57, 60, 64]], [24, 8, [41, 57, 60, 65]]] },
};

export const PACK = Object.freeze([
  ...Object.keys(BEATS).map((name) => ({ key: `beat-${slug(name)}`, name: `${name} beat`, group: 'Drum loops', tempo: BEATS[name].tempo }))
    .sort((a, b) => a.tempo - b.tempo),
  ...Object.keys(TUNES).map((name) => ({ key: `tune-${slug(name)}`, name, group: 'Melodies and basslines', tempo: TUNES[name].tempo })),
  ...HITS.map((h) => ({ key: `hit-${h.id}`, name: `${h.name} ${VOICE_WORD(h.voice)}`, group: 'Single hits', tempo: 0 })),
]);

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function VOICE_WORD(voice) {
  return { sub: '808', hat: 'hat', open: 'open hat', bell: 'cowbell' }[voice] || voice;
}

/** Add `x` into `out` from `at`, wrapping its tail to the start so the loop has no gap. */
function lay(out, x, at, level) {
  for (let i = 0; i < x.length; i++) out[(at + i) % out.length] += x[i] * level;
}

function beatLoop(beat) {
  const step = (60 / beat.tempo / 4) * SR;
  const out = new Float32Array(Math.round(step * 32));
  KITS[beat.kit].forEach((id, row) => {
    const h = hit(id);
    const x = renderDrum(h.voice, h.settings, SR);
    for (const [s, o] of Object.entries(readSteps(beat.rows[row], row === 7 ? beat.sub : {}))) {
      const late = s % 2 ? beat.swing * 0.5 : 0;
      const y = o.pitch ? renderDrum(h.voice, { ...h.settings, pitch: h.settings.pitch + o.pitch }, SR) : x;
      for (let k = 0; k < o.roll; k++) lay(out, y, Math.round((Number(s) + late + k / o.roll) * step), o.v ** 1.5 * 0.6);
    }
  });
  return out;
}

function tuneLoop(tune) {
  const step = (60 / tune.tempo / 4) * SR;
  const out = new Float32Array(Math.round(step * 32));
  for (const [s, len, midis] of tune.notes) {
    for (const m of midis) lay(out, renderNote(tune.inst, m, (len * step) / SR), Math.round(s * step), midis.length > 1 ? 0.7 : 1);
  }
  return out;
}

/** Samples for a pack key, or null when there is no such sound. */
export function renderPack(key) {
  const [kind, ...rest] = String(key).split('-');
  const name = rest.join('-');
  const find = (table) => Object.entries(table).find(([n]) => slug(n) === name)?.[1];
  let x = null;
  if (kind === 'beat' && find(BEATS)) x = beatLoop(find(BEATS));
  else if (kind === 'tune' && find(TUNES)) x = tuneLoop(find(TUNES));
  else if (kind === 'hit' && hit(name)) x = renderDrum(hit(name).voice, hit(name).settings, SR);
  if (!x) return null;
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.95) for (let i = 0; i < x.length; i++) x[i] *= 0.95 / peak;
  return x;
}

export function packBuffer(key) {
  const x = renderPack(key);
  if (!x) return null;
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: x.length, sampleRate: SR });
  buffer.copyToChannel(x, 0);
  return buffer;
}
