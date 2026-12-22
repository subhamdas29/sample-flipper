// The mixing desk, the same for live play and offline render:
// voices -> pad effects -> track effects and level -> mix -> moves -> mix effects -> limiter -> out.
// Drums have a strip per row, then one for all of them.
import { MOVES } from '../config.js';
import { Chain } from './fx.js';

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

/** Effects, then level and pan, then on to `dest`. */
class Channel {
  constructor(mixer, dest) {
    const { ctx } = mixer;
    this.ctx = ctx;
    this.chain = new Chain(ctx, mixer.env);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.chain.output.connect(this.gain).connect(this.pan).connect(dest);
    this.target = null;
  }

  get input() {
    return this.chain.input;
  }

  update({ volume = 1, pan = 0, mute = false, fx }) {
    this.chain.update(fx);
    const target = mute ? 0 : volume;
    if (this.target === null) {
      this.gain.gain.value = target;
      this.pan.pan.value = pan;
    } else {
      if (this.target !== target) this.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.008);
      if (this.at !== pan) this.pan.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.008);
    }
    this.target = target;
    this.at = pan;
  }

  dispose() {
    this.chain.dispose();
    this.pan.disconnect();
  }
}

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
    // Shared by every chain: whether worklets work here, and where the beat is.
    this.env = { worklets: false, clock: { anchor: ctx.currentTime, tempo: project.song.tempo } };
    this.master = new Chain(ctx, this.env);
    this.input.connect(this.sweepLow);
    this.sweepLow.connect(this.sweepHigh).connect(this.master.input);
    this.master.output.connect(this.level).connect(limiter).connect(destination);
    this.tracks = [];
    this.drums = new Channel(this, this.input);
    this.rows = [];
    this.tune = new Channel(this, this.input);
    this.parts = []; // lines of the melody part
    this.pads = new Map(); // `${dest}|${sound}|${pad}` -> {chain, sound, pad}
    this.last = {}; // drum voices that cut each other off, by kind
    this.update();
  }

  /** Put the moves processor in line, once its code is loaded. */
  addWorklets() {
    if (this.moves) return;
    this.moves = new AudioWorkletNode(this.ctx, 'fliplab-moves', { outputChannelCount: [2] });
    this.input.disconnect();
    this.input.connect(this.moves).connect(this.sweepLow);
    this.env.worklets = true;
    this.update();
  }

  /** Follow the project's levels, mutes and effects. */
  update() {
    const { song, drums, tune } = this.project;
    if (this.env.clock.tempo !== song.tempo) this.env.clock = { ...this.env.clock, tempo: song.tempo };
    this.follow(this.tracks, song.tracks, this.input);
    this.follow(this.rows, drums.rows, this.drums.input);
    this.drums.update(drums);
    this.follow(this.parts, tune.parts, this.tune.input);
    this.tune.update(tune);
    this.master.update(song.fx);
    for (const [key, p] of this.pads) {
      const fx = this.project.sound(p.sound)?.pads[p.pad]?.fx;
      if (fx) p.chain.update(fx);
      else {
        p.chain.dispose();
        this.pads.delete(key);
      }
    }
  }

  follow(channels, list, dest) {
    while (channels.length < list.length) channels.push(new Channel(this, dest));
    while (channels.length > list.length) channels.pop().dispose();
    list.forEach((x, i) => channels[i].update(x));
  }

  /** Where a track's voices go; -1 is straight into the mix. */
  track(i) {
    return i < 0 ? this.input : this.tracks[i].input;
  }

  /** Where a pad's voices go on track `i`: through the pad's own effects if it has any. */
  pad(i, sound, pad) {
    const dest = this.track(i);
    const fx = this.project.sound(sound)?.pads[pad]?.fx;
    const key = `${i}|${sound}|${pad}`;
    let p = this.pads.get(key);
    if (p && p.dest !== dest) {
      p.chain.dispose();
      this.pads.delete(key);
      p = null;
    }
    if (!p && !fx?.length) return dest;
    if (!p) {
      p = { chain: new Chain(this.ctx, this.env), sound, pad, dest };
      p.chain.update(fx);
      p.chain.output.connect(dest);
      this.pads.set(key, p);
    }
    return p.chain.input;
  }

  /** Line beat-driven effects up with a bar starting at `anchor` on the audio clock. */
  sync(anchor, tempo) {
    this.env.clock = { anchor, tempo };
    for (const c of [this.master, this.drums.chain, ...this.tracks.map((t) => t.chain), ...this.rows.map((r) => r.chain),
      this.tune.chain, ...this.parts.map((p) => p.chain),
      ...[...this.pads.values()].map((p) => p.chain)]) c.sync();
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
