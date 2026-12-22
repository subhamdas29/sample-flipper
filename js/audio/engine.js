// Audio engine: one AudioContext, the mixer, the loaded sounds, and one voice per pad.
// Raw Web Audio for the lowest latency between a tap and sound. The song player schedules
// its clips into the same mixer.
import { Mixer, loadWorklets } from './mixer.js';
import { Sound, buildVoice, plan, prepareVoice, releaseVoice, voiceSeconds } from './voice.js';

export { Sound, voiceSeconds } from './voice.js';

export class Engine extends EventTarget {
  /** @param {import('../state.js').Project} project */
  constructor(project) {
    super();
    this.project = project;
    this.ctx = null;
    this.mixer = null;
    this.analyser = null;
    this.sounds = new Map(); // id -> Sound
    this.activeId = null;
    this.voices = new Map();
    this.playCount = 0; // read by tests
    project.addEventListener('change', () => this.mixer?.update());
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  get master() {
    return this.mixer?.input;
  }

  /** Create or resume the context. Must be called from a tap or key handler. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.ctx.destination);
      this.mixer = new Mixer(this.ctx, this.project, this.analyser);
      this.worklets = loadWorklets(this.ctx).then((ok) => {
        if (ok) this.mixer.addWorklets();
        return ok;
      });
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

  /** Do slow work for a pad before it is tapped. */
  prepare(soundId, chop, settings, options) {
    const sound = this.sounds.get(soundId);
    if (sound && chop) prepareVoice(sound, chop, settings, options);
  }

  /**
   * Play a chop of the active sound on pad `index`. Retriggering a pad cuts its previous voice.
   * A looping pad that is already sounding stops instead.
   */
  play(index, chop, settings) {
    const sound = this.sounds.get(this.activeId);
    if (!sound || !chop || chop.end - chop.start <= 0) return null;
    const ctx = this.unlock();
    const wasLooping = this.voices.get(index)?.plan.loop;
    this.stop(index, 0.004);
    if (wasLooping && settings.loop) return null;
    const when = ctx.currentTime + 0.001;
    const info = { ...buildVoice(ctx, this.master, sound, chop, settings, when), index };
    this.voices.set(index, info);
    this.playCount++;
    info.src.onended = () => {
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
    releaseVoice(this.ctx, v, fade);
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
      if (now < v.when || now > v.endsAt) continue;
      const part = (((now - v.when) / v.plan.natural) % 1) * v.plan.length;
      out.push({ index: v.index, time: v.plan.reverse ? v.plan.end - part : v.plan.start + part });
    }
    return out;
  }

  /** Output level 0..1 for the meter. */
  level() {
    if (!this.analyser) return 0;
    this.levelData ||= new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(this.levelData);
    let peak = 0;
    for (const v of this.levelData) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  /** Schedule a chop of any sound at `when` into `dest` (default: the mix). */
  playAt(soundId, chop, settings, when, dest = this.master, options) {
    const sound = this.sounds.get(soundId);
    if (!sound || !chop || chop.end - chop.start <= 0 || !this.ctx) return null;
    this.playCount++;
    return buildVoice(this.ctx, dest, sound, chop, settings, when, options);
  }

  /** Render one chop with its settings offline. */
  async renderChop(chop, settings, soundId = this.activeId, options = {}) {
    const sound = this.sounds.get(soundId);
    if (!sound) throw new Error('No sample loaded');
    const sampleRate = sound.forward.sampleRate;
    const p = plan(chop, settings, options);
    const seconds = Number.isFinite(p.seconds) ? p.seconds : p.natural;
    const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * sampleRate)), sampleRate);
    buildVoice(ctx, ctx.destination, sound, chop, settings, 0, { ...options, seconds });
    return ctx.startRendering();
  }
}
