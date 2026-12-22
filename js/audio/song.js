// Song playback: a look-ahead scheduler that plays every track together, in a loop, plus an
// offline render of the whole song. Both go through scheduleStep() and the same Mixer, so an
// export sounds like playback.
// Timing follows the usual Web Audio pattern: a timer wakes every 25 ms and schedules
// anything due in the next 120 ms on the audio clock, so playback stays tight even when
// the page is busy.
import { buildVoice, plan, releaseVoice, voiceSeconds } from './voice.js';
import { Mixer, loadWorklets } from './mixer.js';

const LOOKAHEAD = 0.12;
const TICK_MS = 25;
const START_DELAY = 0.05;
const EARLY = 0.5; // steps a note may be nudged ahead of the grid

/** Seconds per step (16 steps to a bar, 4 to a beat). */
export const stepSeconds = (tempo) => 60 / tempo / 4;

/** How late a step plays because of swing, in steps. Every second step is held back. */
export const swingDelay = (project, step) => (step % 2 === 1 ? project.song.swing * 0.5 : 0);

/** How many steps a clip lasts at the song's tempo. Zero when its chop is missing. */
export function clipSteps(project, clip) {
  const chop = project.clipChop(clip);
  if (!chop) return 0;
  return voiceSeconds(chop, project.clipSettings(clip), project.clipOptions(clip)) / stepSeconds(project.song.tempo);
}

/**
 * Schedule everything that starts on one step of the song.
 * @param {{project: import('../state.js').Project, sounds: Map<string, import('./voice.js').Sound>, mixer: Mixer}} rig
 * @param {number} step position in the song
 * @param {number} when audio time of that step on the straight grid
 * @param {(v:object)=>void} onVoice
 */
export function scheduleStep({ project, sounds, mixer }, step, when, onVoice) {
  const { ctx } = mixer;
  const dur = stepSeconds(project.song.tempo);
  const late = swingDelay(project, step);
  const at = (nudge = 0) => Math.max(ctx.currentTime, when + (late + nudge) * dur);

  for (const move of project.song.moves) {
    if (move.step === step) mixer.playMove(move.type, Math.max(ctx.currentTime, when), move.len * dur, dur);
  }
  project.song.tracks.forEach((t, i) => {
    if (t.mute && ctx instanceof OfflineAudioContext) return;
    for (const clip of t.clips) {
      if (clip.step !== step) continue;
      const chop = project.clipChop(clip);
      const sound = sounds.get(clip.sound);
      if (!chop || !sound) continue;
      onVoice(buildVoice(ctx, mixer.track(i), sound, chop, project.clipSettings(clip), at(clip.nudge), project.clipOptions(clip)));
    }
  });
}

export class SongPlayer extends EventTarget {
  /** @param {import('./engine.js').Engine} engine @param {import('../state.js').Project} project */
  constructor(engine, project) {
    super();
    this.engine = engine;
    this.project = project;
    this.timer = null;
    this.live = new Set();
    this.anchorTime = 0; // audio time of anchorStep
    this.anchorStep = 0;
    this.nextStep = 0; // absolute step count, keeps rising across loops
    this.tempo = project.song.tempo;
    this.scheduled = 0; // read by tests

    project.addEventListener('change', () => {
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

  /** Absolute step count to a position in the song, inside the looped bars if some are chosen. */
  wrap(abs) {
    const { from, to } = this.project.loopRange;
    return from + (((abs - from) % (to - from)) + (to - from)) % (to - from);
  }

  absNow() {
    const now = this.engine.ctx.currentTime;
    return now < this.anchorTime ? this.anchorStep : this.anchorStep + (now - this.anchorTime) / this.stepDur();
  }

  /** Current position in steps within the song, or null when stopped. */
  position() {
    if (!this.playing || !this.engine.ctx) return null;
    return this.wrap(this.absNow());
  }

  play(fromStep = this.project.loopRange.from) {
    if (this.playing) return;
    const ctx = this.engine.unlock();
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
    const { ctx, mixer } = this.engine;
    for (const v of this.live) releaseVoice(ctx, v);
    this.live.clear();
    mixer.releaseMoves();
    this.dispatchEvent(new Event('state'));
  }

  toggle() {
    if (this.playing) this.stop();
    else this.play();
  }

  /** Keep the playhead where it is when the tempo changes mid-play. */
  retime() {
    const abs = this.absNow();
    this.anchorStep = abs;
    this.anchorTime = Math.max(this.engine.ctx.currentTime, this.anchorTime);
    this.tempo = this.project.song.tempo;
    // Steps already scheduled keep their times; scheduling carries on from the next one.
    this.nextStep = Math.max(this.nextStep, Math.ceil(abs));
  }

  tick() {
    const { ctx, mixer, sounds } = this.engine;
    if (!ctx) return;
    // A page that was asleep (screen off, tab hidden) skips what it missed instead of
    // playing it all at once.
    const now = Math.floor(this.absNow());
    if (now - this.nextStep > 2) this.nextStep = now;
    const rig = { project: this.project, sounds, mixer };
    while (this.timeOf(this.nextStep - EARLY) < ctx.currentTime + LOOKAHEAD) {
      scheduleStep(rig, this.wrap(this.nextStep), this.timeOf(this.nextStep), (v) => {
        this.scheduled++;
        this.live.add(v);
        v.src.onended = () => this.live.delete(v);
      });
      this.nextStep++;
    }
  }
}

/** Longest a render keeps going after the last bar, for sounds that ring out. */
const MAX_TAIL = 8;

/**
 * Render the whole song once, offline, with muted tracks left out.
 * @param {import('../state.js').Project} project
 * @param {Map<string, import('./voice.js').Sound>} sounds
 * @param {{sampleRate?:number, tail?:boolean}} [o] tail: let sounds that run past the end ring out
 */
export async function renderSong(project, sounds, { sampleRate = 44100, tail = true } = {}) {
  const dur = stepSeconds(project.song.tempo);
  const total = project.totalSteps;
  const length = total * dur;
  let end = length;
  if (tail) {
    for (const t of project.song.tracks) {
      if (t.mute) continue;
      for (const clip of t.clips) {
        const chop = clip.step < total && project.clipChop(clip);
        if (!chop) continue;
        const p = plan(chop, project.clipSettings(clip), project.clipOptions(clip));
        const seconds = Number.isFinite(p.seconds) ? p.seconds : p.natural;
        end = Math.max(end, (clip.step + swingDelay(project, clip.step) + (clip.nudge || 0)) * dur + seconds);
      }
    }
    end = Math.min(end, length + MAX_TAIL);
  }
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(end * sampleRate)), sampleRate);
  const worklets = await loadWorklets(ctx);
  const mixer = new Mixer(ctx, project);
  if (worklets) mixer.addWorklets();
  for (let step = 0; step < total; step++) scheduleStep({ project, sounds, mixer }, step, step * dur, () => {});
  return ctx.startRendering();
}
