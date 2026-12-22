// The mixing desk, the same for live play and offline render:
// voices -> track -> master in -> moves (worklet, sweep filters) -> master volume -> limiter -> out.
import { MOVES } from '../config.js';

const loaded = new WeakMap(); // context -> promise of true/false

/** Load the audio-thread code into a context. Resolves false where worklets are blocked. */
export function loadWorklets(ctx) {
  if (loaded.has(ctx)) return loaded.get(ctx);
  const job = (async () => {
    if (!ctx.audioWorklet) return false;
    const url = new URL('./worklets.js', import.meta.url);
    try {
      await ctx.audioWorklet.addModule(url);
      return true;
    } catch {
      // Some viewers only take worklets from a blob.
    }
    let blobUrl = null;
    try {
      const code = await (await fetch(url)).text();
      blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(blobUrl);
      return true;
    } catch {
      return false;
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  })();
  loaded.set(ctx, job);
  return job;
}

const OPEN = 20000;
const CLOSED = 10;

export class Mixer {
  /** @param {BaseAudioContext} ctx @param {import('../state.js').Project} project */
  constructor(ctx, project, destination = ctx.destination) {
    this.ctx = ctx;
    this.project = project;
    this.input = ctx.createGain();
    this.sweepLow = ctx.createBiquadFilter();
    this.sweepLow.type = 'lowpass';
    this.sweepLow.Q.value = 2;
    this.sweepLow.frequency.value = OPEN;
    this.sweepHigh = ctx.createBiquadFilter();
    this.sweepHigh.type = 'highpass';
    this.sweepHigh.frequency.value = CLOSED;
    this.moves = null;
    this.level = ctx.createGain();
    this.level.gain.value = 0.9;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.08;
    this.input.connect(this.sweepLow);
    this.sweepLow.connect(this.sweepHigh).connect(this.level).connect(limiter).connect(destination);
    this.tracks = [];
    this.update();
  }

  /** Put the moves processor in line, once its code is loaded. */
  addWorklets() {
    if (this.moves) return;
    this.moves = new AudioWorkletNode(this.ctx, 'fliplab-moves', { outputChannelCount: [2] });
    this.input.disconnect();
    this.input.connect(this.moves).connect(this.sweepLow);
  }

  /** Follow the project: one bus per track, with its volume and mute. */
  update() {
    const { ctx } = this;
    const tracks = this.project.song.tracks;
    while (this.tracks.length < tracks.length) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.input);
      this.tracks.push({ gain: g, fresh: true });
    }
    tracks.forEach((t, i) => this.setGain(this.tracks[i], t.mute ? 0 : t.volume));
  }

  setGain(bus, target) {
    if (bus.target === target) return;
    if (bus.fresh) {
      bus.gain.gain.value = target;
      bus.fresh = false;
    } else bus.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.008);
    bus.target = target;
  }

  track(i) {
    return this.tracks[i].gain;
  }

  /** Time a move from `when`, lasting `seconds`. `stepDur` sets the length of repeats. */
  playMove(type, when, seconds, stepDur) {
    const m = MOVES[type];
    if (!m) return;
    const end = when + seconds;
    if (m.sweep) {
      const p = (m.sweep.filter === 'low' ? this.sweepLow : this.sweepHigh).frequency;
      p.setValueAtTime(m.sweep.from, when);
      p.exponentialRampToValueAtTime(m.sweep.to, end - Math.min(0.01, seconds / 4));
      p.setValueAtTime(m.sweep.filter === 'low' ? OPEN : CLOSED, end);
      return;
    }
    if (!this.moves) return;
    const mode = this.moves.parameters.get('mode');
    const len = this.moves.parameters.get('len');
    len.setValueAtTime(m.window ? m.window * stepDur : seconds, when);
    mode.setValueAtTime(m.mode, when);
    mode.setValueAtTime(0, end - 0.004);
  }

  /** Turn a move on by hand until releaseMoves(). */
  holdMove(type, stepDur) {
    this.releaseMoves();
    const m = MOVES[type];
    const t = this.ctx.currentTime;
    if (m.sweep) {
      const p = (m.sweep.filter === 'low' ? this.sweepLow : this.sweepHigh).frequency;
      p.setValueAtTime(m.sweep.from, t);
      p.exponentialRampToValueAtTime(m.sweep.to, t + stepDur * 16);
    } else if (this.moves) {
      this.moves.parameters.get('len').setValueAtTime((m.window || 8) * stepDur, t);
      this.moves.parameters.get('mode').setValueAtTime(m.mode, t);
    }
  }

  /** Drop every move, now and scheduled. */
  releaseMoves() {
    const t = this.ctx.currentTime;
    for (const [p, v] of [[this.sweepLow.frequency, OPEN], [this.sweepHigh.frequency, CLOSED]]) {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(v, t, 0.01);
    }
    if (this.moves) {
      const mode = this.moves.parameters.get('mode');
      mode.cancelScheduledValues(t);
      mode.setValueAtTime(0, t);
      this.moves.parameters.get('len').cancelScheduledValues(t);
    }
  }
}
