// Effect chains in Web Audio, built the same way for live play and offline render.
// Definitions (names, knobs, presets) live in js/effects.js.
import { EFFECTS, DELAY_STEPS, WOBBLE_BEATS, PUMP_BEATS, GATES, reverbSeconds } from '../effects.js';

const TAU = Math.PI * 2;
const CYCLE = 4096; // samples in one turn of a control loop
const lerp = (a, b, k) => a + (b - a) * k;
const curve = (a, b, k) => a * (b / a) ** k;

/** Glide a parameter to a value; at time zero (a fresh chain) set it straight away. */
function put(ctx, param, v, first) {
  if (first) param.value = v;
  else param.setTargetAtTime(v, ctx.currentTime, 0.015);
}

function gainNode(ctx, v = 1) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

function biquad(ctx, type, hz, q) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz;
  if (q !== undefined) f.Q.value = q;
  return f;
}

/** Dry and wet paths side by side. Connect the effect between `input` and `wet`. */
function split(ctx) {
  const input = gainNode(ctx);
  const output = gainNode(ctx);
  const dry = gainNode(ctx);
  const wet = gainNode(ctx, 0);
  input.connect(dry).connect(output);
  wet.connect(output);
  return {
    input, output, wet,
    mix(m, first) {
      put(ctx, dry.gain, Math.min(1, 2 - 2 * m), first);
      put(ctx, wet.gain, Math.min(1, 2 * m), first);
    },
  };
}

/** A control signal that loops in time with the song. `shape(k)` gives its value over one turn. */
class Cycle {
  constructor(ctx, target) {
    this.ctx = ctx;
    this.out = gainNode(ctx, 0);
    this.out.connect(target);
    this.src = null;
  }

  shape(fn, beats) {
    this.beats = beats;
    this.buffer = new AudioBuffer({ numberOfChannels: 1, length: CYCLE, sampleRate: this.ctx.sampleRate });
    const d = this.buffer.getChannelData(0);
    for (let i = 0; i < CYCLE; i++) d[i] = fn(i / CYCLE);
  }

  /** (Re)start so that a turn begins at `anchor` on the audio clock. */
  sync({ anchor, tempo }) {
    const { ctx } = this;
    const seconds = (this.beats * 60) / tempo;
    const now = ctx.currentTime;
    const at = Math.max(now, anchor);
    try {
      this.src?.stop(at);
    } catch {
      // Never started.
    }
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = true;
    src.playbackRate.value = CYCLE / (seconds * ctx.sampleRate);
    src.connect(this.out);
    const turns = (at - anchor) / seconds;
    src.start(at, ((turns - Math.floor(turns)) * CYCLE) / ctx.sampleRate);
    this.src = src;
  }

  stop() {
    try {
      this.src?.stop();
    } catch {
      // Already stopped.
    }
  }
}

const impulses = new Map();

/** A made-up room: noise dying away, darker as it goes. */
function impulse(ctx, p) {
  const key = `${p.room}:${p.size}:${p.tone}:${ctx.sampleRate}`;
  if (impulses.has(key)) return impulses.get(key);
  const sr = ctx.sampleRate;
  const seconds = reverbSeconds(p) * [0.7, 1, 0.8][p.room];
  const pre = Math.round([0.002, 0.018, 0][p.room] * sr);
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil(seconds * sr) + pre, sampleRate: sr });
  const bright = curve(900, 14000, p.tone / 100);
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let s = 1234567 + c * 7919;
    const rnd = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return s / 2147483648;
    };
    let low = 0;
    const build = [0.001, 0.03, 0.002][p.room] * sr;
    for (let i = pre; i < d.length; i++) {
      const k = (i - pre) / (d.length - pre);
      const cut = bright * (1 - 0.75 * k);
      const a = 1 - Math.exp((-TAU * cut) / sr);
      low += a * (rnd() - low);
      d[i] = low * Math.min(1, (i - pre) / build) * 10 ** (-3 * k) * (1 - k);
    }
    // A room has a few clear bounces before the wash.
    if (p.room === 0) for (let n = 0; n < 7; n++) d[Math.round((0.004 + n * 0.006 + Math.abs(rnd()) * 0.004) * sr)] += (0.7 - n * 0.08) * (n % 2 ? -1 : 1);
  }
  impulses.set(key, buffer);
  if (impulses.size > 16) impulses.delete(impulses.keys().next().value);
  return buffer;
}

const SHAPES = [
  (x, d) => Math.tanh(x * (1 + d * 6)) / Math.tanh(1 + d * 6),
  (x, d) => Math.max(-1, Math.min(1, x * (1 + d * d * 30))) * (1 - d * 0.35),
  (x, d) => Math.sin(x * (1 + d * 9) * Math.PI * 0.5) * (1 - d * 0.3),
];

function lfo(ctx, hz, target, phase = 0) {
  const o = ctx.createOscillator();
  if (phase) o.setPeriodicWave(ctx.createPeriodicWave([0, Math.sin(phase)], [0, Math.cos(phase)], { disableNormalization: true }));
  o.frequency.value = hz;
  const depth = gainNode(ctx, 0);
  o.connect(depth).connect(target);
  o.start();
  return { o, depth: depth.gain };
}

// Each builder returns {input, output, set(knobs, tempo, first), cycles?, stop?}.
const BUILD = {
  eq(ctx) {
    const low = biquad(ctx, 'lowshelf', 160);
    const mid = biquad(ctx, 'peaking', 1000, 0.7);
    const high = biquad(ctx, 'highshelf', 4500);
    low.connect(mid).connect(high);
    return {
      input: low, output: high,
      set(p, _, first) {
        for (const [f, v] of [[low, p.low], [mid, p.mid], [high, p.high]]) put(ctx, f.gain, ((v - 50) / 50) * 18, first);
      },
    };
  },

  filter(ctx) {
    const f = biquad(ctx, 'lowpass', 20000);
    const cycle = new Cycle(ctx, f.detune);
    cycle.shape((k) => Math.sin(k * TAU), 1);
    return {
      input: f, output: f, cycles: [cycle],
      set(p, _, first) {
        const thin = p.tone > 50;
        f.type = thin ? 'highpass' : 'lowpass';
        put(ctx, f.frequency, thin ? curve(30, 6000, (p.tone - 50) / 50) : curve(18000, 140, (50 - p.tone) / 50), first);
        put(ctx, f.Q, (p.bite / 100) * 18, first);
        put(ctx, cycle.out.gain, (p.wobble / 100) * 2600, first);
        cycle.beats = WOBBLE_BEATS[p.rate];
      },
    };
  },

  reverb(ctx) {
    const s = split(ctx);
    const room = ctx.createConvolver();
    s.input.connect(room).connect(s.wet);
    let key = '';
    return {
      ...s,
      set(p, _, first) {
        const next = `${p.room}:${p.size}:${p.tone}`;
        if (next !== key) room.buffer = impulse(ctx, p);
        key = next;
        s.mix(p.mix / 100, first);
      },
    };
  },

  delay(ctx) {
    const s = split(ctx);
    const left = ctx.createDelay(4);
    const right = ctx.createDelay(4);
    const rightIn = gainNode(ctx, 0);
    const own = [gainNode(ctx, 0), gainNode(ctx, 0)];
    const cross = [gainNode(ctx, 0), gainNode(ctx, 0)];
    const tones = [biquad(ctx, 'lowpass', 4000), biquad(ctx, 'lowpass', 4000)];
    const merge = ctx.createChannelMerger(2);
    s.input.connect(left);
    s.input.connect(rightIn).connect(right);
    left.connect(tones[0]);
    right.connect(tones[1]);
    tones[0].connect(own[0]).connect(left);
    tones[1].connect(own[1]).connect(right);
    tones[0].connect(cross[0]).connect(right);
    tones[1].connect(cross[1]).connect(left);
    // Mono into the merger, so each side is one speaker.
    for (const n of [left, right, ...tones]) {
      n.channelCount = 1;
      n.channelCountMode = 'explicit';
    }
    tones[0].connect(merge, 0, 0);
    tones[1].connect(merge, 0, 1);
    merge.connect(s.wet);
    return {
      ...s,
      set(p, tempo, first) {
        const gap = Math.min(3.9, (DELAY_STEPS[p.time] * 60) / tempo / 4);
        const again = p.repeats * 0.009;
        put(ctx, left.delayTime, gap, first);
        put(ctx, right.delayTime, gap, first);
        put(ctx, rightIn.gain, p.style ? 0 : 1, first);
        for (const g of own) put(ctx, g.gain, p.style ? 0 : again, first);
        put(ctx, cross[0].gain, p.style ? Math.max(0.5, again) : 0, first);
        put(ctx, cross[1].gain, p.style ? again : 0, first);
        for (const t of tones) put(ctx, t.frequency, curve(500, 14000, p.tone / 100), first);
        s.mix(p.mix / 100, first);
      },
    };
  },

  dirt(ctx) {
    const s = split(ctx);
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    const tone = biquad(ctx, 'lowpass', 8000, 0.5);
    // Uneven shapes can leave a constant offset; take it out.
    const clean = biquad(ctx, 'highpass', 15, 0.5);
    s.input.connect(shaper).connect(tone).connect(clean).connect(s.wet);
    let key = '';
    return {
      ...s,
      set(p, _, first) {
        const next = `${p.kind}:${p.drive}`;
        if (next !== key) shaper.curve = Float32Array.from({ length: 2049 }, (__, i) => SHAPES[p.kind](i / 1024 - 1, p.drive / 100));
        key = next;
        put(ctx, tone.frequency, curve(700, 18000, p.tone / 100), first);
        s.mix(p.mix / 100, first);
      },
    };
  },

  crush(ctx) {
    const s = split(ctx);
    const node = new AudioWorkletNode(ctx, 'fliplab-crush', { outputChannelCount: [2] });
    s.input.connect(node).connect(s.wet);
    return {
      ...s,
      set(p, _, first) {
        node.parameters.get('bits').value = lerp(12, 2, p.grit / 100);
        node.parameters.get('hold').value = curve(1, 40, p.rate / 100);
        s.mix(p.mix / 100, first);
      },
    };
  },

  comp(ctx) {
    const c = ctx.createDynamicsCompressor();
    c.knee.value = 8;
    return {
      input: c, output: c,
      set(p, _, first) {
        const k = p.squash / 100;
        put(ctx, c.threshold, lerp(-4, -42, k), first);
        put(ctx, c.ratio, lerp(1.5, 12, k), first);
        put(ctx, c.attack, curve(0.06, 0.001, p.speed / 100), first);
        put(ctx, c.release, curve(0.5, 0.05, p.speed / 100), first);
      },
    };
  },

  punch(ctx) {
    const node = new AudioWorkletNode(ctx, 'fliplab-punch', { outputChannelCount: [2] });
    return {
      input: node, output: node,
      set(p) {
        node.parameters.get('attack').value = (p.attack - 50) / 50;
        node.parameters.get('body').value = (p.body - 50) / 50;
      },
    };
  },

  chorus(ctx) {
    const s = split(ctx);
    const parts = [0, 1].map((i) => {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = 0.014 + i * 0.004;
      const pan = ctx.createStereoPanner();
      pan.pan.value = i ? 0.7 : -0.7;
      s.input.connect(d).connect(pan).connect(s.wet);
      return lfo(ctx, 0.5, d.delayTime, i * (Math.PI / 2));
    });
    return {
      ...s,
      set(p, _, first) {
        for (const { o, depth } of parts) {
          const hz = curve(0.1, 7, p.rate / 100);
          put(ctx, o.frequency, hz, first);
          // Fast and deep together would sound seasick, so depth eases off with speed.
          put(ctx, depth, (0.009 * (p.depth / 100)) / Math.max(1, hz), first);
        }
        s.mix(p.mix / 100, first);
      },
      stop: () => parts.forEach(({ o }) => o.stop()),
    };
  },

  wide(ctx) {
    const input = gainNode(ctx);
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    const ch = ctx.createChannelSplitter(2);
    const mid = gainNode(ctx, 0.5);
    const side = gainNode(ctx, 0.5);
    const flip = gainNode(ctx, -1);
    const sideOut = gainNode(ctx);
    const sideNeg = gainNode(ctx, -1);
    const merge = ctx.createChannelMerger(2);
    input.connect(ch);
    ch.connect(mid, 0);
    ch.connect(mid, 1);
    ch.connect(side, 0);
    ch.connect(flip, 1);
    flip.connect(side);
    // Spread: a short late copy of the middle, opposite in each speaker, so mono stays clean.
    const late = ctx.createDelay(0.1);
    late.delayTime.value = 0.013;
    const lateHigh = biquad(ctx, 'highpass', 250, 0.5);
    const spread = gainNode(ctx, 0);
    mid.connect(late).connect(lateHigh).connect(spread).connect(sideOut);
    side.connect(sideOut);
    mid.connect(merge, 0, 0);
    mid.connect(merge, 0, 1);
    sideOut.connect(merge, 0, 0);
    sideOut.connect(sideNeg).connect(merge, 0, 1);
    const output = gainNode(ctx);
    merge.connect(output);
    return {
      input, output,
      set(p, _, first) {
        put(ctx, sideOut.gain, p.width / 50, first);
        put(ctx, spread.gain, (p.spread / 100) * 0.8, first);
      },
    };
  },

  pump(ctx) {
    const g = gainNode(ctx, 1);
    const cycle = new Cycle(ctx, g.gain);
    let key = '';
    return {
      input: g, output: g, cycles: [cycle],
      set(p, _, first) {
        const next = `${p.every}:${p.length}`;
        if (next !== key) {
          const len = lerp(0.2, 0.95, p.length / 100);
          // Zero while ducked, back to one along a smooth curve; a tiny ramp at the start stops clicks.
          cycle.shape((k) => (k < 0.008 ? 1 - k / 0.008 : k < len ? ((1 - Math.cos((Math.PI * k) / len)) / 2) ** 1.4 : 1), PUMP_BEATS[p.every]);
        }
        const changed = next !== key;
        key = next;
        put(ctx, g.gain, 1 - p.depth / 100, first);
        put(ctx, cycle.out.gain, p.depth / 100, first);
        return changed;
      },
    };
  },

  gate(ctx) {
    const g = gainNode(ctx, 1);
    const cycle = new Cycle(ctx, g.gain);
    let key = '';
    return {
      input: g, output: g, cycles: [cycle],
      set(p, _, first) {
        const next = `${p.pattern}:${p.smooth}`;
        const changed = next !== key;
        if (changed) {
          const steps = GATES[p.pattern];
          const edge = lerp(0.04, 0.5, p.smooth / 100);
          const on = (s) => steps[((s % 16) + 16) % 16] === 'x';
          cycle.shape((k) => {
            const s = Math.floor(k * 16);
            const f = k * 16 - s;
            if (!on(s)) return 0;
            const up = on(s - 1) ? 1 : Math.min(1, f / edge);
            const down = on(s + 1) ? 1 : Math.min(1, (1 - f) / edge);
            return Math.min(up, down);
          }, 4);
        }
        key = next;
        put(ctx, g.gain, 1 - p.depth / 100, first);
        put(ctx, cycle.out.gain, p.depth / 100, first);
        return changed;
      },
    };
  },

  lofi(ctx) {
    const input = gainNode(ctx);
    const output = gainNode(ctx);
    const tape = ctx.createDelay(0.1);
    tape.delayTime.value = 0.012;
    const slow = lfo(ctx, 0.55, tape.delayTime);
    const fast = lfo(ctx, 5.3, tape.delayTime);
    const low = biquad(ctx, 'lowpass', 16000, 0.6);
    const high = biquad(ctx, 'highpass', 20, 0.6);
    input.connect(tape).connect(low).connect(high).connect(output);
    // Dust follows the sound: loud enough to notice under music, silent when nothing plays.
    const follow = ctx.createWaveShaper();
    follow.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.min(1, Math.abs(i / 512 - 1) * 12));
    const ease = biquad(ctx, 'lowpass', 2, 0.5);
    const open = gainNode(ctx, 0);
    const dust = gainNode(ctx, 0);
    input.connect(follow).connect(ease).connect(open.gain);
    for (const n of [follow, ease]) {
      n.channelCount = 1;
      n.channelCountMode = 'explicit';
    }
    const src = ctx.createBufferSource();
    src.buffer = dustBuffer(ctx.sampleRate);
    src.loop = true;
    src.connect(open).connect(dust).connect(output);
    src.start();
    return {
      input, output,
      set(p, _, first) {
        const w = p.wobble / 100;
        put(ctx, slow.depth, 0.0035 * w * w, first);
        put(ctx, fast.depth, 0.00022 * w, first);
        put(ctx, dust.gain, (p.dust / 100) ** 1.5 * 0.5, first);
        put(ctx, low.frequency, curve(17000, 1800, p.worn / 100), first);
        put(ctx, high.frequency, curve(20, 260, p.worn / 100), first);
      },
      stop() {
        slow.o.stop();
        fast.o.stop();
        src.stop();
      },
    };
  },

  ring(ctx) {
    const s = split(ctx);
    const g = gainNode(ctx, 0);
    const o = ctx.createOscillator();
    o.connect(g.gain);
    o.start();
    s.input.connect(g).connect(s.wet);
    return {
      ...s,
      set(p, _, first) {
        put(ctx, o.frequency, curve(5, 1800, p.tone / 100), first);
        s.mix(p.mix / 100, first);
      },
      stop: () => o.stop(),
    };
  },
};

let dustMade = null;
function dustBuffer(sr) {
  if (dustMade?.sampleRate === sr) return dustMade;
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: sr * 4, sampleRate: sr });
  const d = buffer.getChannelData(0);
  let s = 99991;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s / 2147483648;
  };
  let crack = 0;
  for (let i = 0; i < d.length; i++) {
    if (rnd() > 0.9994) crack = rnd() * 0.9;
    crack *= 0.86;
    d[i] = rnd() * 0.018 + crack * rnd();
  }
  dustMade = buffer;
  return buffer;
}

/** A row of effects that can be changed while sound runs through it. */
export class Chain {
  /** @param {BaseAudioContext} ctx @param {{worklets:boolean, clock:{anchor:number,tempo:number}}} env shared by all chains */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.input = gainNode(ctx);
    this.output = gainNode(ctx);
    this.input.connect(this.output);
    this.units = new Map(); // effect id -> {unit, last}
    this.key = '';
  }

  update(list = []) {
    const { ctx, env } = this;
    const on = list.filter((f) => f.on && (env.worklets || !EFFECTS[f.type].worklet));
    const key = on.map((f) => `${f.id}:${f.type}`).join(',');
    const rewire = key !== this.key;
    const keep = new Set();
    for (const f of on) {
      const id = `${f.id}:${f.type}`;
      keep.add(id);
      let u = this.units.get(id);
      const first = !u;
      if (first) this.units.set(id, (u = { unit: BUILD[f.type](ctx), last: '' }));
      const last = `${JSON.stringify(f.p)}${env.clock.tempo}`;
      if (last === u.last) continue;
      const beats = u.unit.cycles?.map((c) => c.beats).join();
      const reshaped = u.unit.set(f.p, env.clock.tempo, first);
      u.last = last;
      if (first || reshaped || u.tempo !== env.clock.tempo || beats !== u.unit.cycles?.map((c) => c.beats).join()) {
        u.unit.cycles?.forEach((c) => c.sync(env.clock));
      }
      u.tempo = env.clock.tempo;
    }
    if (!rewire) return;
    this.key = key;
    this.input.disconnect();
    for (const { unit } of this.units.values()) unit.output.disconnect();
    for (const [id, { unit }] of this.units) {
      if (keep.has(id)) continue;
      unit.cycles?.forEach((c) => c.stop());
      unit.stop?.();
      this.units.delete(id);
    }
    let head = this.input;
    for (const f of on) {
      const { unit } = this.units.get(`${f.id}:${f.type}`);
      head.connect(unit.input);
      head = unit.output;
    }
    head.connect(this.output);
  }

  /** Line the beat-driven effects up with the song. */
  sync() {
    for (const { unit } of this.units.values()) unit.cycles?.forEach((c) => c.sync(this.env.clock));
  }

  dispose() {
    this.update([]);
    this.output.disconnect();
  }
}
