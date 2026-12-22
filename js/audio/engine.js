// Audio engine: one AudioContext, the mixer, the loaded sounds, and one voice per pad.
// Raw Web Audio for the lowest latency between a tap and sound. The song player schedules
// its clips into the same mixer.
import { Mixer, loadWorklets } from './mixer.js';
import { Sound, buildVoice, plan, prepareVoice, releaseVoice } from './voice.js';
import { playPart } from './song.js';
import { playHit } from './beat.js';
import { playNote } from './notes.js';
import { chainTail } from '../effects.js';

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

  /** What the scheduling functions need. */
  get rig() {
    return { project: this.project, sounds: this.sounds, mixer: this.mixer };
  }

  /** Play one drum row now. */
  hit(row, step = { v: 0.9, pitch: 0 }) {
    const ctx = this.unlock();
    return playHit(this.rig, row, step, ctx.currentTime + 0.001);
  }

  /** Play one note of the melody part now. */
  note(part, note, stepDur) {
    const ctx = this.unlock();
    this.playCount++;
    return playNote(this.rig, part, note, ctx.currentTime + 0.001, stepDur, true);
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
      // Lets an iPhone play while its silent switch is on, where the browser allows it.
      try {
        if (navigator.audioSession) navigator.audioSession.type = 'playback';
      } catch {
        // Not allowed here.
      }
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
   * Play pad `index` of the active sound. Retriggering a pad cuts its previous voice.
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
    const [main, ...layers] = playPart(this.rig, -1, { sound: this.activeId, pad: index }, when);
    const info = { ...main, index, layers };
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
    for (const x of [v, ...v.layers]) releaseVoice(this.ctx, x, fade);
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

  /** Play a clip now, the way the song would. Returns its voices. */
  playClip(clip) {
    const ctx = this.unlock();
    this.playCount++;
    return playPart(this.rig, -1, clip, ctx.currentTime + 0.001, this.project.clipOptions(clip));
  }

  /** Render one pad or whole sound offline, with its layers and effects. */
  async renderPart(clip, { tail = true } = {}) {
    const settings = this.project.clipSettings(clip);
    const chop = this.project.clipChop(clip);
    const { seconds, natural } = plan(chop, settings);
    const long = (Number.isFinite(seconds) ? seconds : natural) + (tail ? Math.min(8, chainTail(settings.fx, this.project.song.tempo)) : 0);
    const sampleRate = this.sounds.get(clip.sound).forward.sampleRate;
    const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(long * sampleRate)), sampleRate);
    const worklets = await loadWorklets(ctx);
    const mixer = new Mixer(ctx, this.project);
    if (worklets) mixer.addWorklets();
    // Straight out: no moves, mix effects or limiter in a bounced pad.
    mixer.input.disconnect();
    mixer.input.connect(ctx.destination);
    playPart({ ...this.rig, mixer }, -1, clip, 0, { seconds: Number.isFinite(seconds) ? null : natural });
    return ctx.startRendering();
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
