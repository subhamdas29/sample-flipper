// Plays single drum hits into the mixer, live or offline. Open hats are cut by the next hat,
// and the 808 plays one note at a time and can slide.
import { renderDrum } from './drums.js';
import { buildVoice } from './voice.js';

const SR = 44100;
const made = new Map();

/** The samples of a drum row, made on first use. */
export function drumBuffer(row) {
  const key = [row.voice, row.pitch, row.length, row.tone, row.punch].join();
  let buffer = made.get(key);
  if (!buffer) {
    const x = renderDrum(row.voice, row, SR);
    buffer = new AudioBuffer({ numberOfChannels: 1, length: x.length, sampleRate: SR });
    buffer.copyToChannel(x, 0);
    if (made.size > 160) made.delete(made.keys().next().value);
  } else made.delete(key);
  made.set(key, buffer);
  return buffer;
}

function cut(v, when) {
  if (!v || when >= v.endsAt || when < v.when) return;
  v.gain.gain.cancelScheduledValues(when);
  v.gain.gain.setTargetAtTime(0, when, 0.004);
  try {
    v.src.stop(when + 0.05);
  } catch {
    // Already over.
  }
}

/**
 * @param {{project:object, sounds:Map, mixer:import('./mixer.js').Mixer}} rig
 * @param {number} i row
 * @param {{v:number,pitch:number,slide?:boolean}} step
 * @returns {object|null} a voice, or null when there was nothing to start
 */
export function playHit({ project, sounds, mixer }, i, step, when) {
  const row = project.drums.rows[i];
  const { ctx } = mixer;
  const dest = mixer.rows[i].input;
  if (row.chop) {
    const s = project.sound(row.chop.sound);
    const chop = s && project.chop(row.chop.pad, s);
    const sound = sounds.get(row.chop.sound);
    if (!chop || !sound) return null;
    const pad = s.pads[row.chop.pad];
    return buildVoice(ctx, dest, sound, chop, { ...pad, loop: false, pitch: pad.pitch + step.pitch, volume: pad.volume * step.v }, when);
  }
  const rate = 2 ** (step.pitch / 12);
  const last = mixer.last;
  if (row.voice === 'sub' && step.slide && last.sub && when < last.sub.endsAt - 0.03 && when > last.sub.when) {
    const p = last.sub.src.playbackRate;
    p.setValueAtTime(last.sub.rate, when);
    p.exponentialRampToValueAtTime(rate, when + 0.07);
    last.sub.rate = rate;
    return null;
  }
  const buffer = drumBuffer(row);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(step.v ** 1.5, when);
  src.connect(gain).connect(dest);
  src.start(when);
  const v = { src, gain, when, endsAt: when + buffer.duration / rate, rate };
  if (row.voice === 'hat' || row.voice === 'open') {
    cut(last.open, when);
    last.open = row.voice === 'open' ? v : null;
  }
  if (row.voice === 'sub') {
    cut(last.sub, when);
    last.sub = v;
  }
  return v;
}
