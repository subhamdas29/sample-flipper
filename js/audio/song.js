// Song playback: a look-ahead scheduler that plays every track's clips together, in a loop,
// plus an offline render of the whole song (used by tests now and by export later).
// Timing follows the usual Web Audio pattern: a timer wakes every 25 ms and schedules
// anything due in the next 120 ms on the audio clock, so playback stays tight even when
// the page is busy.
import { buildVoice, voiceSeconds } from './engine.js';

const LOOKAHEAD = 0.12;
const TICK_MS = 25;
const START_DELAY = 0.05;

/** Seconds per step (16 steps to a bar, 4 to a beat). */
export const stepSeconds = (tempo) => 60 / tempo / 4;

/** How many steps a clip lasts at the song's tempo. Zero when its chop is missing. */
export function clipSteps(project, clip) {
  const chop = project.clipChop(clip);
  if (!chop) return 0;
  return voiceSeconds(chop, project.clipSettings(clip)) / stepSeconds(project.song.tempo);
}

/** Clips starting on `step`, with their track index. */
function clipsAt(project, step) {
  const out = [];
  project.song.tracks.forEach((t, track) => {
    for (const clip of t.clips) if (clip.step === step) out.push({ clip, track });
  });
  return out;
}

export class SongPlayer extends EventTarget {
  /** @param {import('./engine.js').Engine} engine @param {import('../state.js').Project} project */
  constructor(engine, project) {
    super();
    this.engine = engine;
    this.project = project;
    this.timer = null;
    this.buses = [];
    this.live = new Set();
    this.anchorTime = 0; // audio time of anchorStep
    this.anchorStep = 0;
    this.nextStep = 0; // absolute step count, keeps rising across loops
    this.tempo = project.song.tempo;
    this.scheduled = 0; // read by tests

    project.addEventListener('change', (e) => {
      if (e.detail.what !== 'song') return;
      this.syncBuses();
      if (this.playing && project.song.tempo !== this.tempo) this.retime();
    });
  }

  get playing() {
    return this.timer !== null;
  }

  stepDur() {
    return stepSeconds(this.tempo);
  }

  timeOf(step) {
    return this.anchorTime + (step - this.anchorStep) * this.stepDur();
  }

  /** Current position in steps within the song, or null when stopped. */
  position() {
    if (!this.playing || !this.engine.ctx) return null;
    const now = this.engine.ctx.currentTime;
    const abs = now < this.anchorTime ? this.anchorStep : this.anchorStep + (now - this.anchorTime) / this.stepDur();
    return abs % this.project.totalSteps;
  }

  /** One gain node per track, so muting also silences clips that are already sounding. */
  syncBuses() {
    const ctx = this.engine.ctx;
    if (!ctx) return;
    const tracks = this.project.song.tracks;
    while (this.buses.length < tracks.length) {
      const g = ctx.createGain();
      g.gain.value = tracks[this.buses.length].mute ? 0 : 1;
      g.connect(this.engine.master);
      this.buses.push(g);
    }
    tracks.forEach((t, i) => {
      const target = t.mute ? 0 : 1;
      const g = this.buses[i].gain;
      if (g.value !== target) g.setTargetAtTime(target, ctx.currentTime, 0.008);
    });
  }

  play(fromStep = 0) {
    if (this.playing) return;
    const ctx = this.engine.unlock();
    this.syncBuses();
    this.tempo = this.project.song.tempo;
    this.anchorStep = fromStep;
    this.nextStep = fromStep;
    this.anchorTime = ctx.currentTime + START_DELAY;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
    this.dispatchEvent(new Event('state'));
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    this.timer = null;
    const ctx = this.engine.ctx;
    const t = ctx.currentTime;
    for (const v of this.live) {
      try {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setValueAtTime(v.gain.gain.value, t);
        v.gain.gain.linearRampToValueAtTime(0, t + 0.01);
        v.src.stop(t + 0.015);
      } catch {
        // Already stopped.
      }
    }
    this.live.clear();
    this.dispatchEvent(new Event('state'));
  }

  toggle() {
    if (this.playing) this.stop();
    else this.play();
  }

  /** Keep the playhead where it is when the tempo changes mid-play. */
  retime() {
    const now = this.engine.ctx.currentTime;
    const abs = now < this.anchorTime ? this.anchorStep : this.anchorStep + (now - this.anchorTime) / this.stepDur();
    this.anchorStep = abs;
    this.anchorTime = Math.max(now, this.anchorTime);
    this.tempo = this.project.song.tempo;
    // Steps already scheduled keep their times; scheduling carries on from the next one.
    this.nextStep = Math.max(this.nextStep, Math.ceil(abs));
  }

  tick() {
    const ctx = this.engine.ctx;
    if (!ctx) return;
    const horizon = ctx.currentTime + LOOKAHEAD;
    const total = this.project.totalSteps;
    while (this.timeOf(this.nextStep) < horizon) {
      const when = Math.max(ctx.currentTime, this.timeOf(this.nextStep));
      for (const { clip, track } of clipsAt(this.project, this.nextStep % total)) {
        const v = this.engine.playAt(clip.sound, this.project.clipChop(clip), this.project.clipSettings(clip), when, this.buses[track]);
        if (!v) continue;
        this.scheduled++;
        this.live.add(v);
        v.src.onended = () => this.live.delete(v);
      }
      this.nextStep++;
    }
  }
}

/**
 * Render the whole song once, offline, with every track mixed and muted tracks left out.
 * The tail lets clips that run past the end ring out.
 * @param {import('../state.js').Project} project
 * @param {Map<string, import('./engine.js').Sound>} sounds
 */
export async function renderSong(project, sounds, sampleRate = 44100) {
  const dur = stepSeconds(project.song.tempo);
  const total = project.totalSteps;
  let end = total * dur;
  const jobs = [];
  for (const t of project.song.tracks) {
    if (t.mute) continue;
    for (const clip of t.clips) {
      if (clip.step >= total) continue;
      const chop = project.clipChop(clip);
      const sound = sounds.get(clip.sound);
      if (!chop || !sound) continue;
      const settings = project.clipSettings(clip);
      const when = clip.step * dur;
      end = Math.max(end, when + voiceSeconds(chop, settings));
      jobs.push({ sound, chop, settings, when });
    }
  }
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(end * sampleRate)), sampleRate);
  for (const j of jobs) buildVoice(ctx, ctx.destination, j.sound, j.chop, j.settings, j.when);
  return ctx.startRendering();
}
