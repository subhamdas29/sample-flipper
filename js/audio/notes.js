// Plays the notes of the melody part into the mixer, live or offline.
import { INSTRUMENTS, renderNote } from './synths.js';
import { buildVoice } from './voice.js';
import { homeOf, feelOf } from '../tune.js';

const SR = 44100;
const MAX_FRAMES = SR * 120;
const made = new Map();
let frames = 0;

/** One note's audio, made on first use. */
export function noteBuffer(instrument, midi, seconds, tone) {
  const key = `${instrument}|${midi}|${seconds.toFixed(3)}|${tone}`;
  let buffer = made.get(key);
  if (buffer) made.delete(key);
  else {
    const x = renderNote(instrument, midi, seconds, { tone, sr: SR });
    buffer = new AudioBuffer({ numberOfChannels: 1, length: x.length, sampleRate: SR });
    buffer.copyToChannel(x, 0);
    frames += x.length;
    while (frames > MAX_FRAMES && made.size) {
      const [old, b] = made.entries().next().value;
      made.delete(old);
      frames -= b.length;
    }
  }
  made.set(key, buffer);
  return buffer;
}

/** Make a note's audio ahead of time. */
export function prepareNote(tune, i, note, stepDur) {
  const part = tune.parts[i];
  if (!part.chop) noteBuffer(part.instrument, homeOf(tune, i) + note.n, note.len * stepDur, part.tone);
}

/**
 * @param {{project:object, sounds:Map, mixer:import('./mixer.js').Mixer}} rig
 * @param {number} i which line
 * @param {number} when audio time of the note's step
 * @returns {object|null} a voice
 */
export function playNote({ project, sounds, mixer }, i, note, when, stepDur, exact = false) {
  const { tune } = project;
  const part = tune.parts[i];
  const { ctx } = mixer;
  const dest = mixer.parts[i].input;
  const { late, loud } = exact ? { late: 0, loud: 1 } : feelOf(tune, i, note);
  const at = Math.max(ctx.currentTime, when + late * stepDur);
  const v = Math.min(1, note.v * loud);
  const seconds = note.len * stepDur;
  if (part.chop) {
    // Your own chop as the instrument: it plays as it is in the middle of the grid.
    const s = project.sound(part.chop.sound);
    const chop = s && project.chop(part.chop.pad, s);
    const sound = sounds.get(part.chop.sound);
    if (!chop || !sound) return null;
    const pad = s.pads[part.chop.pad];
    return buildVoice(ctx, dest, sound, chop, { ...pad, pitch: note.n - 12, volume: pad.volume * v }, at, { seconds });
  }
  const buffer = noteBuffer(part.instrument, homeOf(tune, i) + note.n, seconds, part.tone);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(v ** 1.4, at);
  src.connect(gain).connect(dest);
  src.start(at);
  return { src, gain, when: at, endsAt: at + buffer.duration };
}

export const instrumentName = (id) => INSTRUMENTS[id].name;
