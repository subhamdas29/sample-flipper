// Audio engine: one AudioContext, a master bus, the loaded sounds, and one voice per pad.
// Raw Web Audio for the lowest latency between a tap and sound. The song player schedules
// its clips through playAt() into per-track buses.
import { EDGE_FADE, LIMITS } from '../config.js';
import { reverseBuffer } from './decode.js';

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, Number.isFinite(+v) ? +v : 0));

/** Playback rate for a pitch in steps (tape-style: speed and pitch move together). */
export const rateForPitch = (steps) => 2 ** (clamp(steps, LIMITS.pitch) / 12);

/** A loaded sound. The reversed copy is made the first time something needs it. */
export class Sound {
  constructor(buffer) {
    this.forward = buffer;
    this._reversed = null;
  }

  get reversed() {
    if (!this._reversed) this._reversed = reverseBuffer(this.forward);
    return this._reversed;
  }
}

/** Seconds a chop lasts when played with these settings. */
export const voiceSeconds = (chop, settings) => Math.max(0, chop.end - chop.start) / rateForPitch(settings.pitch);

/**
 * Wire one voice into `dest` on any BaseAudioContext. Shared by live play and offline render.
 * @param {Sound} sound
 * @returns {{src: AudioBufferSourceNode, gain: GainNode, endsAt: number}}
 */
export function buildVoice(ctx, dest, sound, chop, settings, when) {
  const forward = sound.forward;
  const reverse = !!settings.reverse;
  const rate = rateForPitch(settings.pitch);
  const volume = clamp(settings.volume, LIMITS.volume);
  const pan = clamp(settings.pan, LIMITS.pan);

  const length = Math.max(0, chop.end - chop.start);
  const offset = reverse ? forward.duration - chop.end : chop.start;
  const realLength = length / rate;
  const fade = Math.min(EDGE_FADE, realLength / 4);

  const src = ctx.createBufferSource();
  src.buffer = reverse ? sound.reversed : forward;
  src.playbackRate.value = rate;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(volume, when + fade);
  gain.gain.setValueAtTime(volume, when + realLength - fade);
  gain.gain.linearRampToValueAtTime(0, when + realLength);

  const panner = ctx.createStereoPanner();
  panner.pan.value = pan;

  src.connect(gain).connect(panner).connect(dest);
  src.start(when, offset, length);
  src.stop(when + realLength + 0.01);
  return { src, gain, endsAt: when + realLength };
}

export class Engine extends EventTarget {
  constructor() {
    super();
    this.ctx = null;
    this.master = null;
    this.analyser = null;
    this.sounds = new Map(); // id -> Sound
    this.activeId = null;
    this.voices = new Map();
    this.playCount = 0; // read by tests
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Create or resume the context. Must be called from a tap or key handler. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.master.connect(limiter).connect(this.analyser).connect(this.ctx.destination);
      this.ctx.addEventListener('statechange', () => this.dispatchEvent(new Event('statechange')));
    }
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  addSound(id, buffer) {
    this.sounds.set(id, new Sound(buffer));
  }

  removeSound(id) {
    this.stopAll();
    this.sounds.delete(id);
  }

  /** The sound the pads play. */
  setActive(id) {
    if (id === this.activeId) return;
    this.stopAll();
    this.activeId = id;
  }

  get buffer() {
    return this.sounds.get(this.activeId)?.forward || null;
  }

  /** Play a chop of the active sound on pad `index`. Retriggering a pad cuts its previous voice (choke). */
  play(index, chop, settings) {
    const sound = this.sounds.get(this.activeId);
    if (!sound || !chop || chop.end - chop.start <= 0) return null;
    const ctx = this.unlock();
    this.stop(index, 0.004);
    const when = ctx.currentTime + 0.001;
    const voice = buildVoice(ctx, this.master, sound, chop, settings, when);
    const info = {
      ...voice,
      index,
      when,
      chop,
      rate: rateForPitch(settings.pitch),
      reverse: !!settings.reverse,
    };
    this.voices.set(index, info);
    this.playCount++;
    voice.src.onended = () => {
      if (this.voices.get(index) === info) {
        this.voices.delete(index);
        this.dispatchEvent(new CustomEvent('voiceend', { detail: { index } }));
      }
    };
    this.dispatchEvent(new CustomEvent('voice', { detail: { index } }));
    return info;
  }

  stop(index, fade = 0.01) {
    const v = this.voices.get(index);
    if (!v || !this.ctx) return;
    const t = this.ctx.currentTime;
    try {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(0, t + fade);
      v.src.stop(t + fade + 0.005);
    } catch {
      // Already stopped.
    }
    this.voices.delete(index);
    this.dispatchEvent(new CustomEvent('voiceend', { detail: { index } }));
  }

  stopAll() {
    for (const index of [...this.voices.keys()]) this.stop(index);
  }

  /** Where in the sample (seconds) each playing voice is now. */
  playheads() {
    if (!this.ctx) return [];
    const now = this.ctx.currentTime;
    const out = [];
    for (const v of this.voices.values()) {
      const elapsed = (now - v.when) * v.rate;
      if (elapsed < 0 || now > v.endsAt) continue;
      out.push({ index: v.index, time: v.reverse ? v.chop.end - elapsed : v.chop.start + elapsed });
    }
    return out;
  }

  /** Output level 0..1 for the meter. */
  level() {
    if (!this.analyser) return 0;
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    return peak;
  }

  /**
   * Schedule a chop of any sound at `when` into `dest` (default: master). No choke.
   * Used by the song player and to audition clips.
   */
  playAt(soundId, chop, settings, when, dest = this.master) {
    const sound = this.sounds.get(soundId);
    if (!sound || !chop || chop.end - chop.start <= 0 || !this.ctx) return null;
    this.playCount++;
    return buildVoice(this.ctx, dest, sound, chop, settings, when);
  }

  /** Render one chop with its settings offline. Used by tests now and by export later. */
  async renderChop(chop, settings, soundId = this.activeId) {
    const sound = this.sounds.get(soundId);
    if (!sound) throw new Error('No sample loaded');
    const sampleRate = sound.forward.sampleRate;
    const frames = Math.max(1, Math.ceil(voiceSeconds(chop, settings) * sampleRate));
    const ctx = new OfflineAudioContext(2, frames, sampleRate);
    buildVoice(ctx, ctx.destination, sound, chop, settings, 0);
    return ctx.startRendering();
  }
}
