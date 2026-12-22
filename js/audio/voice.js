// One voice: a chop of a sound with its pad settings, wired into any BaseAudioContext.
// Live play and offline render both come through here, so an export sounds like playback.
import { EDGE_FADE, LIMITS, LOOP_FADE, MIN_CHOP } from '../config.js';
import { reverseBuffer } from './decode.js';
import { stretch, loopable } from './stretch.js';

const clamp = (v, [lo, hi], d = 0) => Math.min(hi, Math.max(lo, Number.isFinite(+v) ? +v : d));

/** Playback rate for a pitch in steps. */
export const rateForPitch = (steps) => 2 ** (clamp(steps, LIMITS.pitch) / 12);

const MAX_COOKED_FRAMES = 44100 * 120;

/** A loaded sound, its reversed copy (made on first use) and stretched or looped parts of it. */
export class Sound {
  constructor(buffer) {
    this.forward = buffer;
    this._reversed = null;
    this.cooked = new Map();
    this.cookedFrames = 0;
  }

  get reversed() {
    if (!this._reversed) this._reversed = reverseBuffer(this.forward);
    return this._reversed;
  }

  /** A stretched and/or loopable copy of one part, cached. */
  cook(p) {
    const key = `${p.reverse ? 'r' : 'f'}${Math.round(p.offset * 1e4)}:${Math.round(p.length * 1e4)}:${p.factor.toFixed(4)}:${p.loop ? 1 : 0}`;
    const hit = this.cooked.get(key);
    if (hit) {
      this.cooked.delete(key);
      this.cooked.set(key, hit);
      return hit;
    }
    const src = p.reverse ? this.reversed : this.forward;
    const sr = src.sampleRate;
    const a = Math.max(0, Math.min(src.length - 1, Math.round(p.offset * sr)));
    const b = Math.max(a + 1, Math.min(src.length, Math.round((p.offset + p.length) * sr)));
    let channels = [];
    for (let c = 0; c < src.numberOfChannels; c++) channels.push(src.getChannelData(c).subarray(a, b));
    if (p.factor !== 1) channels = stretch(channels, p.factor);
    let from = 0;
    if (p.loop) ({ channels, from } = loopable(channels, LOOP_FADE * sr));
    const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: sr });
    channels.forEach((ch, c) => buffer.copyToChannel(ch, c));
    const made = { buffer, loopFrom: from / sr };
    this.cooked.set(key, made);
    this.cookedFrames += buffer.length;
    while (this.cookedFrames > MAX_COOKED_FRAMES && this.cooked.size > 1) {
      const [oldKey, old] = this.cooked.entries().next().value;
      this.cooked.delete(oldKey);
      this.cookedFrames -= old.buffer.length;
    }
    return made;
  }
}

/**
 * Work out what a voice plays, without touching audio.
 * @param {{start:number,end:number}} chop
 * @param {object} s pad settings
 * @param {{tempoMul?:number, seconds?:number|null}} [o] tempoMul speeds the part up at the same pitch;
 *   seconds cuts it (or, for a loop, says how long it keeps going)
 */
export function plan(chop, s, { tempoMul = 1, seconds = null } = {}) {
  const len = Math.max(0, chop.end - chop.start);
  let start = chop.start + len * clamp(s.trimStart, LIMITS.trimStart);
  let end = chop.end - len * clamp(s.trimEnd, LIMITS.trimEnd);
  if (end - start < Math.min(len, MIN_CHOP / 2)) end = Math.min(chop.end, start + Math.min(len, MIN_CHOP / 2));
  const pitchRate = rateForPitch(s.pitch);
  const speed = clamp(s.speed ?? 1, LIMITS.speed, 1);
  const rate = s.keep ? pitchRate : pitchRate * speed;
  let factor = (s.keep ? pitchRate / speed : 1) / tempoMul;
  if (Math.abs(factor - 1) < 0.003) factor = 1;
  factor = Math.min(8, Math.max(0.125, factor));
  const natural = ((end - start) * factor) / rate;
  const loop = !!s.loop;
  return {
    start, end, rate, factor, natural, loop,
    reverse: !!s.reverse,
    length: end - start,
    seconds: loop ? seconds ?? Infinity : Math.min(seconds ?? natural, natural),
  };
}

/** Seconds a chop lasts when played with these settings. A loop counts as one pass. */
export function voiceSeconds(chop, settings, options) {
  const p = plan(chop, settings, options);
  return Number.isFinite(p.seconds) ? p.seconds : p.natural;
}

/** The one-knob filter: left of centre muffles, right of centre thins out. */
export function filterFor(amount) {
  const v = clamp(amount, LIMITS.filter);
  if (Math.abs(v) < 0.02) return null;
  return v < 0
    ? { type: 'lowpass', frequency: 18000 * (160 / 18000) ** -v }
    : { type: 'highpass', frequency: 30 * (5000 / 30) ** v };
}

/** Do the slow part (stretching) ahead of time, so a tap plays at once. */
export function prepareVoice(sound, chop, settings, options) {
  const p = plan(chop, settings, options);
  if (p.factor !== 1 || p.loop) sound.cook({ ...p, offset: p.reverse ? sound.forward.duration - p.end : p.start });
  else if (p.reverse) void sound.reversed;
}

/**
 * Wire one voice into `dest`.
 * @param {BaseAudioContext} ctx
 * @param {AudioNode} dest
 * @param {Sound} sound
 */
export function buildVoice(ctx, dest, sound, chop, settings, when, options) {
  const p = plan(chop, settings, options);
  const offset = p.reverse ? sound.forward.duration - p.end : p.start;
  const volume = clamp(settings.volume, LIMITS.volume);

  const src = ctx.createBufferSource();
  src.playbackRate.value = p.rate;
  if (p.factor !== 1 || p.loop) {
    const { buffer, loopFrom } = sound.cook({ ...p, offset });
    src.buffer = buffer;
    if (p.loop) {
      src.loop = true;
      src.loopStart = loopFrom;
      src.loopEnd = buffer.duration;
    }
    src.start(when);
  } else {
    src.buffer = p.reverse ? sound.reversed : sound.forward;
    src.start(when, offset, p.length);
  }

  // Fades: never shorter than the click guard, never longer than the voice.
  const total = p.seconds;
  let fadeIn = Math.max(EDGE_FADE, clamp(settings.fadeIn, LIMITS.fadeIn));
  let fadeOut = Math.max(EDGE_FADE, clamp(settings.fadeOut, LIMITS.fadeOut));
  if (fadeIn + fadeOut > total) {
    const k = total / (fadeIn + fadeOut) / 1.0001;
    fadeIn *= k;
    fadeOut *= k;
  }
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(volume, when + fadeIn);
  if (Number.isFinite(total)) {
    gain.gain.setValueAtTime(volume, when + total - fadeOut);
    gain.gain.linearRampToValueAtTime(0, when + total);
    src.stop(when + total + 0.01);
  }

  const panner = ctx.createStereoPanner();
  panner.pan.value = clamp(settings.pan, LIMITS.pan);

  let head = src;
  const f = filterFor(settings.filter);
  if (f) {
    const biquad = ctx.createBiquadFilter();
    biquad.type = f.type;
    biquad.frequency.value = f.frequency;
    head = src.connect(biquad);
  }
  head.connect(gain).connect(panner).connect(dest);
  return { src, gain, plan: p, when, endsAt: when + total };
}

/** Fade a voice out and stop it. Safe on voices that have not started or already ended. */
export function releaseVoice(ctx, v, fade = 0.01) {
  const t = ctx.currentTime;
  try {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(t < v.when ? 0 : v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + fade);
    v.src.stop(t + fade + 0.005);
  } catch {
    // Already stopped.
  }
}
