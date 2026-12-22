// Song playback: a look-ahead scheduler that plays every track together, in a loop, plus an
// offline render of the whole song. Both go through scheduleStep() and the same Mixer, so an
// export sounds like playback.
// Timing follows the usual Web Audio pattern: a timer wakes every 25 ms and schedules
// anything due in the next 120 ms on the audio clock, so playback stays tight even when
// the page is busy.
import { buildVoice, plan, releaseVoice, voiceSeconds } from './voice.js';
import { Mixer, loadWorklets } from './mixer.js';
import { playHit } from './beat.js';
import { hasDrums, drumStep } from '../drums.js';
import { playNote } from './notes.js';
import { hasNotes, tuneStep, tuneLength } from '../tune.js';
import { chainTail } from '../effects.js';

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
 * Play a pad (or, with pad -1, a whole sound) with its effects and the chops layered on it.
 * @param {number} track where it goes; -1 is straight into the mix
 * @returns {object[]} voices, the pad's own first
 */
export function playPart({ project, sounds, mixer }, track, clip, when, options = {}) {
  const chop = project.clipChop(clip);
  const sound = sounds.get(clip.sound);
  if (!chop || !sound || chop.end <= chop.start) return [];
  const settings = project.clipSettings(clip);
  const dest = clip.pad < 0 ? mixer.track(track) : mixer.pad(track, clip.sound, clip.pad);
  const main = buildVoice(mixer.ctx, dest, sound, chop, settings, when, options);
  const voices = [main];
  for (const l of settings.layers) {
    const s = project.sound(l.sound);
    const part = s && project.chop(l.pad, s);
    if (!part || !sounds.has(l.sound)) continue;
    const own = s.pads[l.pad];
    voices.push(buildVoice(mixer.ctx, dest, sounds.get(l.sound), part, { ...own, volume: own.volume * l.volume }, when,
      { seconds: options.seconds ?? (own.loop ? main.plan.seconds : null) }));
  }
  return voices;
}

/**
 * Schedule everything that starts on one step of the song.
 * @param {{project: import('../state.js').Project, sounds: Map<string, import('./voice.js').Sound>, mixer: Mixer, only?: string|null}} rig
 *   only: 'drums' or 'tune' plays that part by itself
 * @param {number} step position in the song
 * @param {number} when audio time of that step on the straight grid
 * @param {(v:object)=>void} onVoice
 */
export function scheduleStep(rig, step, when, onVoice) {
  const { project, mixer, only } = rig;
  const { ctx } = mixer;
  const offline = ctx instanceof OfflineAudioContext;
  const dur = stepSeconds(project.song.tempo);
  const late = swingDelay(project, step);
  const at = (nudge = 0) => Math.max(ctx.currentTime, when + (late + nudge) * dur);

  const beat = only ? (only === 'drums' ? step : -1) : drumStep(project.drums, step);
  if (beat >= 0 && !(offline && project.drums.mute)) {
    project.drums.rows.forEach((row, i) => {
      const s = row.steps[beat];
      if (!s || (row.mute && offline)) return;
      for (let k = 0; k < s.roll; k++) {
        const v = playHit(rig, i, s, at(s.nudge) + (k * dur) / s.roll);
        if (v) onVoice(v);
      }
    });
  }
  const { tune } = project;
  const spot = only ? (only === 'tune' ? step : -1) : tuneStep(tune, step);
  if (spot >= 0 && !(offline && tune.mute)) {
    tune.parts.forEach((part, i) => {
      if (part.mute && offline) return;
      for (const note of part.notes) {
        const v = note.s === spot && playNote(rig, i, note, when + late * dur, dur);
        if (v) onVoice(v);
      }
    });
  }
  if (only) return;

  for (const move of project.song.moves) {
    if (move.step === step) mixer.playMove(move.type, Math.max(ctx.currentTime, when), move.len * dur, dur);
  }
  project.song.tracks.forEach((t, i) => {
    if (t.mute && offline) return;
    for (const clip of t.clips) {
      if (clip.step !== step) continue;
      playPart(rig, i, clip, at(clip.nudge), project.clipOptions(clip)).forEach(onVoice);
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
    this.only = null; // 'drums' or 'tune' while that part plays by itself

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

  get range() {
    if (this.only === 'drums') return { from: 0, to: this.project.drums.bars * 16 };
    if (this.only === 'tune') return { from: 0, to: tuneLength(this.project.tune) };
    return this.project.loopRange;
  }

  /** Absolute step count to a position in the song, inside the looped bars if some are chosen. */
  wrap(abs) {
    const { from, to } = this.range;
    return from + (((abs - from) % (to - from)) + (to - from)) % (to - from);
  }

  absNow() {
    const now = this.engine.ctx.currentTime;
    return now < this.anchorTime ? this.anchorStep : this.anchorStep + (now - this.anchorTime) / this.stepDur();
  }

  /** Current position in steps within the song (or the beat), or null when stopped. */
  position() {
    if (!this.playing || !this.engine.ctx) return null;
    return this.wrap(this.absNow());
  }

  /** @param {string|null} [only] play one part by itself */
  play(only = null) {
    if (this.playing) return;
    this.only = only;
    const fromStep = this.range.from;
    const ctx = this.engine.unlock();
    this.tempo = this.project.song.tempo;
    this.anchorStep = fromStep;
    this.nextStep = fromStep;
    this.anchorTime = ctx.currentTime + START_DELAY;
    this.engine.mixer.sync(this.timeOf(0), this.tempo);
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

  toggle(only = null) {
    const same = this.playing && this.only === only;
    this.stop();
    if (!same) this.play(only);
  }

  /** Keep the playhead where it is when the tempo changes mid-play. */
  retime() {
    const abs = this.absNow();
    this.anchorStep = abs;
    this.anchorTime = Math.max(this.engine.ctx.currentTime, this.anchorTime);
    this.tempo = this.project.song.tempo;
    // Steps already scheduled keep their times; scheduling carries on from the next one.
    this.nextStep = Math.max(this.nextStep, Math.ceil(abs));
    this.engine.mixer.sync(this.timeOf(0), this.tempo);
  }

  tick() {
    const { ctx, mixer, sounds } = this.engine;
    if (!ctx) return;
    // A page that was asleep (screen off, tab hidden) skips what it missed instead of
    // playing it all at once.
    const now = Math.floor(this.absNow());
    if (now - this.nextStep > 2) this.nextStep = now;
    const rig = { project: this.project, sounds, mixer, only: this.only };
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
    // Effects and drums ring on; what turns out silent is cut off again below.
    const { song, drums, tune } = project;
    const longest = (lists) => Math.max(0, ...lists.map((fx) => chainTail(fx, song.tempo)));
    if (hasDrums(drums) && !drums.mute) end = Math.max(end, length + 2.5);
    if (hasNotes(tune) && !tune.mute) end = Math.max(end, length + 1);
    end += longest(project.sounds.flatMap((s) => s.pads.map((p) => p.fx)))
      + longest([...song.tracks.map((t) => t.fx), ...drums.rows.map((r) => [...r.fx, ...drums.fx]), ...tune.parts.map((p) => [...p.fx, ...tune.fx])]) + chainTail(song.fx, song.tempo);
    end = Math.min(end, length + MAX_TAIL);
  }
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(end * sampleRate)), sampleRate);
  const worklets = await loadWorklets(ctx);
  const mixer = new Mixer(ctx, project);
  if (worklets) mixer.addWorklets();
  for (let step = 0; step < total; step++) scheduleStep({ project, sounds, mixer }, step, step * dur, () => {});
  return trimEnd(await ctx.startRendering(), Math.ceil(length * sampleRate));
}

/** Cut silence off the end, keeping at least `least` samples. */
function trimEnd(buffer, least) {
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  let end = buffer.length;
  while (end > least && chans.every((d) => Math.abs(d[end - 1]) < 0.0003)) end--;
  if (end === buffer.length) return buffer;
  const out = new AudioBuffer({ numberOfChannels: chans.length, length: end, sampleRate: buffer.sampleRate });
  chans.forEach((d, c) => out.copyToChannel(d.subarray(0, end), c));
  return out;
}
