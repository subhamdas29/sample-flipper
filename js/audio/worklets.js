// Audio-thread processors. Loaded by mixer.js into live and offline contexts alike.

const RING_SECONDS = 9;

/**
 * Moves on the whole mix: stutter, half time, double time, tape stop.
 * Keeps the last few seconds in a ring and, while a move is on, reads from there instead of
 * passing the sound through. `mode` and `len` are parameters so they can be timed exactly.
 */
class MovesProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'mode', defaultValue: 0, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'len', defaultValue: 0.25, minValue: 0.005, maxValue: 8, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.size = Math.ceil(RING_SECONDS * sampleRate);
    this.ring = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0; // absolute write position
    this.mode = 0;
    this.k = 0; // samples since the move began
    this.at = 0; // absolute position where it began
    this.tape = 0;
    this.wet = 0; // smoothed 0..1, so switching never clicks
    this.L = 1;
  }

  read(c, pos) {
    if (pos < 0) return 0;
    const i = Math.floor(pos);
    const f = pos - i;
    const r = this.ring[c];
    return r[i % this.size] * (1 - f) + r[(i + 1) % this.size] * f;
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const out = outputs[0];
    const n = out[0].length;
    const mode = Math.round(params.mode[0]);
    if (mode !== this.mode) {
      if (mode) {
        this.at = this.w;
        this.k = 0;
        this.tape = this.w;
        this.L = Math.max(64, Math.round(params.len[0] * sampleRate));
        this.active = mode;
      }
      this.mode = mode;
    }
    const L = this.L;
    const edge = Math.min(96, L >> 2);
    for (let i = 0; i < n; i++) {
      const l = input[0] ? input[0][i] : 0;
      const r = input[1] ? input[1][i] : l;
      const w = this.w % this.size;
      this.ring[0][w] = l;
      this.ring[1][w] = r;
      let wl = l;
      let wr = r;
      if (this.wet > 0 || this.mode) {
        const k = this.k;
        const phase = k % L;
        const turn = Math.floor(k / L);
        let pos = this.w;
        let g = 1;
        if (this.active === 1) {
          if (turn > 0) pos = this.at + phase;
        } else if (this.active === 2) {
          pos = this.at + turn * L + phase / 2;
        } else if (this.active === 3) {
          pos = this.at + (turn - 1) * L + ((phase * 2) % L);
        } else if (this.active === 4) {
          const rate = Math.max(0, 1 - k / L);
          this.tape += rate;
          pos = this.tape;
          g = Math.min(1, rate * 5);
        }
        if (this.active !== 4 && (k >= L || this.active === 3)) {
          const p = this.active === 3 ? (phase * 2) % L : phase;
          g = Math.min(1, p / edge, (L - p) / edge);
        }
        pos = Math.min(pos, this.w);
        wl = this.read(0, pos) * g;
        wr = this.read(1, pos) * g;
        this.k++;
      }
      const target = this.mode ? 1 : 0;
      this.wet += Math.max(-1 / 128, Math.min(1 / 128, target - this.wet));
      out[0][i] = l + (wl - l) * this.wet;
      if (out[1]) out[1][i] = r + (wr - r) * this.wet;
      this.w++;
    }
    return true;
  }
}
registerProcessor('fliplab-moves', MovesProcessor);

/** Fewer bits and a lower sample rate, for the sound of old digital gear. */
class CrushProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: 8, minValue: 1, maxValue: 16, automationRate: 'k-rate' },
      { name: 'hold', defaultValue: 1, minValue: 1, maxValue: 64, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.count = 0;
    this.held = [0, 0];
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const out = outputs[0];
    const levels = 2 ** (params.bits[0] - 1);
    const hold = params.hold[0];
    for (let i = 0; i < out[0].length; i++) {
      this.count++;
      if (this.count >= hold) {
        this.count -= hold;
        for (let c = 0; c < 2; c++) {
          const x = input[c] || input[0];
          this.held[c] = x ? Math.round(x[i] * levels) / levels : 0;
        }
      }
      for (let c = 0; c < out.length; c++) out[c][i] = this.held[c];
    }
    return true;
  }
}
registerProcessor('fliplab-crush', CrushProcessor);

/** Turns the start of each hit, and what follows it, up or down. */
class PunchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ['attack', 'body'].map((name) => ({ name, defaultValue: 0, minValue: -1, maxValue: 1, automationRate: 'k-rate' }));
  }

  constructor() {
    super();
    this.fast = 0;
    this.slow = 0;
    this.tail = 0;
    this.gain = 1;
    this.k = [0.0008, 0.02, 0.015, 0.25, 0.001].map((s) => 1 - Math.exp(-1 / (s * sampleRate)));
  }

  process(inputs, outputs, params) {
    const input = inputs[0];
    const out = outputs[0];
    const attack = params.attack[0];
    const body = params.body[0];
    const [up, slowUp, down, tailDown, ease] = this.k;
    for (let i = 0; i < out[0].length; i++) {
      const l = input[0] ? input[0][i] : 0;
      const r = input[1] ? input[1][i] : l;
      const x = Math.max(Math.abs(l), Math.abs(r));
      this.fast += (x - this.fast) * (x > this.fast ? up : down);
      this.slow += (x - this.slow) * (x > this.slow ? slowUp : down);
      this.tail += (x - this.tail) * (x > this.tail ? up : tailDown);
      const floor = 0.0005;
      const rise = Math.min(1, Math.max(0, Math.log2((this.fast + floor) / (this.slow + floor)) / 3));
      const fall = Math.min(1, Math.max(0, Math.log2((this.tail + floor) / (this.fast + floor)) / 3));
      const target = 2 ** (attack * 2 * rise + body * 2.5 * fall);
      this.gain += (target - this.gain) * ease;
      out[0][i] = l * this.gain;
      if (out[1]) out[1][i] = r * this.gain;
    }
    return true;
  }
}
registerProcessor('fliplab-punch', PunchProcessor);
