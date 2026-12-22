// Drum synths: every drum is made in code as one mono hit. Pure maths, so it runs in Node too.
// Settings: pitch in steps, and length, tone, punch from 0 to 1.
const TAU = Math.PI * 2;
export const DRUM_DEFAULTS = Object.freeze({ pitch: 0, length: 0.5, tone: 0.5, punch: 0.5 });

function noise(seed) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s / 2147483648;
  };
}

/** Two-pole filter over a whole array, in place. */
function filter(x, sr, type, hz, q = 0.707) {
  const w = (TAU * Math.min(hz, sr * 0.45)) / sr;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  let b0;
  let b1;
  let b2;
  if (type === 'low') [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
  else if (type === 'high') [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  else [b0, b1, b2] = [alpha, 0, -alpha];
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

const make = (sr, seconds, fn) => {
  const x = new Float32Array(Math.max(1, Math.ceil(sr * seconds)));
  for (let i = 0; i < x.length; i++) x[i] = fn(i / sr, i);
  return x;
};
const mix = (a, b, level = 1) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) a[i] += b[i] * level;
  return a;
};
const env = (t, attack, decay) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

/** A sine that drops from `from` to `to` Hz. */
function drop(sr, seconds, from, to, fall, decay, attack = 0.0008) {
  let phase = 0;
  return make(sr, seconds, (t) => {
    phase += (TAU * (to + (from - to) * Math.exp(-t / fall))) / sr;
    return Math.sin(phase) * env(t, attack, decay);
  });
}
const drive = (x, amount) => {
  const k = 1 + amount * 5;
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) / Math.tanh(k);
  return x;
};
/** Six clashing square waves, the usual start of a metal sound. */
function metal(sr, seconds, f) {
  const hz = [205.3, 304.4, 369.6, 522.7, 540, 800].map((h) => h * 1.6 * f);
  return make(sr, seconds, (t) => hz.reduce((s, h) => s + ((t * h) % 1 < 0.5 ? 1 : -1), 0) / 6);
}
const shape = (x, sr, fn) => {
  for (let i = 0; i < x.length; i++) x[i] *= fn(i / sr);
  return x;
};
const hiss = (sr, seconds, seed) => {
  const r = noise(seed);
  return make(sr, seconds, () => r());
};

function hat(sr, f, tone, decay, punch, seed) {
  const seconds = decay * 6;
  const x = mix(metal(sr, seconds, f), hiss(sr, seconds, seed), 0.35 + tone * 0.5);
  filter(x, sr, 'high', 5200 + tone * 3800);
  return shape(x, sr, (t) => env(t, 0.0006, decay) * (1 + punch * 2 * Math.exp(-t / 0.004)));
}

export const VOICES = Object.freeze({
  kick: {
    name: 'Kick',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.07 + length * 0.3;
      const x = drop(sr, decay * 5, (110 + punch * 290) * f, 48 * f, 0.018 + (1 - punch) * 0.03, decay);
      const click = filter(hiss(sr, 0.02, 11), sr, 'low', 2500 + tone * 6000);
      mix(x, shape(click, sr, (t) => Math.exp(-t / 0.0025)), 0.25 + tone * 0.5);
      return drive(x, tone * 0.6);
    },
  },
  sub: {
    name: '808',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.25 + length * 0.9;
      return drive(drop(sr, decay * 4.5, (55 + punch * 130) * f, 55 * f, 0.03, decay, 0.002), tone * 0.9);
    },
  },
  snare: {
    name: 'Snare',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.05 + length * 0.18;
      const seconds = Math.max(0.3, decay * 6);
      const x = drop(sr, seconds, 330 * f, 185 * f, 0.02, 0.05 + punch * 0.06);
      mix(x, drop(sr, seconds, 480 * f, 330 * f, 0.015, 0.04), 0.5);
      const n = filter(filter(hiss(sr, seconds, 23), sr, 'high', 700 + tone * 1600), sr, 'low', 5000 + tone * 9000);
      return mix(x, shape(n, sr, (t) => env(t, 0.0008, decay) * (1 + punch * Math.exp(-t / 0.006))), 0.9);
    },
  },
  clap: {
    name: 'Clap',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.04 + length * 0.2;
      const n = filter(hiss(sr, 0.04 + decay * 6, 31), sr, 'band', (900 + tone * 900) * f, 1.1);
      return shape(n, sr, (t) => {
        let v = t >= 0.03 ? Math.exp(-(t - 0.03) / decay) : 0;
        for (const at of [0, 0.011, 0.021]) if (t >= at) v = Math.max(v, (0.5 + punch * 0.5) * Math.exp(-(t - at) / 0.0035));
        return v;
      });
    },
  },
  snap: {
    name: 'Snap',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.012 + length * 0.05;
      const x = filter(hiss(sr, 0.05 + decay * 7, 37), sr, 'band', (1700 + tone * 1400) * f, 2.2);
      return shape(x, sr, (t) => env(t, 0.0006, decay) + punch * 0.6 * (t > 0.009 ? Math.exp(-(t - 0.009) / 0.004) : 0));
    },
  },
  hat: { name: 'Hat', make: (sr, { f, length, tone, punch }) => hat(sr, f, tone, 0.012 + length * 0.06, punch, 41) },
  open: { name: 'Open hat', make: (sr, { f, length, tone, punch }) => hat(sr, f, tone, 0.09 + length * 0.35, punch, 43) },
  rim: {
    name: 'Rim',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.008 + length * 0.025;
      const x = make(sr, decay * 8, (t) => (Math.sin(TAU * 1720 * f * t) * (0.4 + tone * 0.6) + Math.sin(TAU * 480 * f * t)) * env(t, 0.0004, decay));
      return drive(x, punch * 0.8);
    },
  },
  shaker: {
    name: 'Shaker',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.02 + length * 0.07;
      const x = filter(filter(hiss(sr, decay * 7, 47), sr, 'high', (3500 + tone * 4000) * f), sr, 'low', 13000);
      return shape(x, sr, (t) => env(t, 0.022 * (1 - punch) + 0.001, decay));
    },
  },
  tom: {
    name: 'Tom',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.1 + length * 0.3;
      const x = drop(sr, decay * 5, (140 + punch * 90) * f, 105 * f, 0.05, decay);
      return mix(x, shape(filter(hiss(sr, 0.05, 53), sr, 'low', 2000), sr, (t) => Math.exp(-t / 0.008)), tone * 0.6);
    },
  },
  conga: {
    name: 'Conga',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.05 + length * 0.18;
      const x = drop(sr, decay * 6, (250 + punch * 70) * f, 240 * f, 0.012, decay);
      return mix(x, drop(sr, decay * 6, 620 * f, 600 * f, 0.01, decay * 0.3), 0.2 + tone * 0.5);
    },
  },
  bell: {
    name: 'Cowbell',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.05 + length * 0.25;
      const sq = (t, h) => ((t * h) % 1 < 0.5 ? 1 : -1);
      const x = make(sr, decay * 6, (t) => (sq(t, 540 * f) + sq(t, 800 * f)) * env(t, 0.0008, decay) * (1 + punch * 1.5 * Math.exp(-t / 0.01)));
      return filter(x, sr, 'band', (1000 + tone * 1800) * f, 1);
    },
  },
  crash: {
    name: 'Crash',
    make(sr, { f, length, tone, punch }) {
      const decay = 0.35 + length * 0.7;
      const seconds = decay * 4;
      const x = mix(metal(sr, seconds, f * 1.3), hiss(sr, seconds, 59), 0.9);
      filter(x, sr, 'high', 2500 + tone * 3500);
      return shape(x, sr, (t) => env(t, 0.001, decay) * (1 + punch * Math.exp(-t / 0.03)));
    },
  },
});

/** One hit as samples: level evened out, silent end cut, no click at either edge. */
export function renderDrum(voice, settings, sr = 44100) {
  const s = { ...DRUM_DEFAULTS, ...settings };
  const x = VOICES[voice].make(sr, { ...s, f: 2 ** (s.pitch / 12) });
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const k = peak ? 0.92 / peak : 0;
  let end = x.length;
  while (end > 64 && Math.abs(x[end - 1] * k) < 0.0008) end--;
  const y = x.slice(0, end);
  const fade = Math.min(end >> 2, Math.round(sr * 0.004));
  for (let i = 0; i < end; i++) y[i] *= k * Math.min(1, (end - 1 - i) / fade);
  return y;
}
