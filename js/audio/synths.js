// Pitched instruments made in code: one note in, mono samples out. Pure maths, so it runs in
// Node too. `seconds` is how long the note is held; each instrument adds its own release.
const TAU = Math.PI * 2;

/** A saw wave without the harsh digital edge (polyBLEP). */
function saw(phase, dt) {
  let v = 2 * phase - 1;
  if (phase < dt) {
    const t = phase / dt;
    v -= t + t - t * t - 1;
  } else if (phase > 1 - dt) {
    const t = (phase - 1) / dt;
    v -= t * t + t + t + 1;
  }
  return v;
}

const alloc = (sr, seconds) => new Float32Array(Math.max(8, Math.ceil(sr * seconds)));
/** Held level with a release after `seconds`. */
const hold = (t, seconds, release) => (t < seconds ? 1 : Math.exp((-(t - seconds) / release) * 5));

function keys(sr, hz, seconds, tone) {
  const release = 0.18;
  const x = alloc(sr, seconds + release);
  const decay = Math.min(3, 1.1 * (330 / hz) ** 0.4);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    const w = TAU * hz * t;
    const bell = Math.sin(w * 7) * Math.exp(-t / 0.05) * 0.12 * tone;
    x[i] = (Math.sin(w + (0.5 + tone * 1.8) * Math.exp(-t / (decay * 0.35)) * Math.sin(w)) + bell)
      * Math.min(1, t / 0.003) * Math.exp(-t / decay) * hold(t, seconds, release);
  }
  return x;
}

function pluck(sr, hz, seconds, tone) {
  const release = 0.12;
  const x = alloc(sr, seconds + release);
  const period = sr / hz;
  const n = Math.max(2, Math.floor(period - 0.5));
  const frac = period - 0.5 - n; // the averaging below adds half a sample
  const line = new Float32Array(n + 2);
  let s = 77777;
  let low = 0;
  for (let i = 0; i < line.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    low += (0.25 + tone * 0.7) * (s / 2147483648 - low);
    line[i] = low;
  }
  // Ring buffer read `n + frac` samples back, averaged with its neighbour: a plucked string.
  const size = line.length;
  const loss = 0.5 ** (1 / (hz * (0.5 + 180 / hz)));
  let prev = 0;
  for (let i = 0; i < x.length; i++) {
    const a = line[(i + size - n) % size];
    const b = line[(i + size - n - 1) % size];
    const v = a * (1 - frac) + b * frac;
    const y = (v + prev) * 0.5 * loss;
    prev = v;
    line[i % size] = y;
    const t = i / sr;
    x[i] = y * hold(t, seconds, release);
  }
  return x;
}

function pad(sr, hz, seconds, tone) {
  const release = 0.6;
  const x = alloc(sr, seconds + release);
  const f = [hz * 0.994, hz, hz * 1.0065];
  const p = [0.1, 0.45, 0.8];
  let a = 0;
  let b = 0;
  const k = 1 - Math.exp((-TAU * Math.min(sr * 0.4, 500 + tone * 3200 + hz)) / sr);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    let v = 0;
    for (let j = 0; j < 3; j++) {
      v += saw(p[j], f[j] / sr);
      p[j] = (p[j] + f[j] / sr) % 1;
    }
    a += k * (v - a);
    b += k * (a - b);
    x[i] = b * Math.min(1, t / Math.min(0.25, seconds * 0.5)) * hold(t, seconds, release);
  }
  return x;
}

function bass(sr, hz, seconds, tone) {
  const release = 0.06;
  const x = alloc(sr, seconds + release);
  let p = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    const cut = hz * 2 + (300 + tone * 2600) * Math.exp(-t / 0.14);
    const k = 1 - Math.exp((-TAU * cut) / sr);
    a += k * (saw(p, hz / sr) - a);
    b += k * (a - b);
    p = (p + hz / sr) % 1;
    x[i] = (b + Math.sin(TAU * hz * t) * 0.8) * Math.min(1, t / 0.004) * Math.exp(-t / 2.5) * hold(t, seconds, release);
  }
  return x;
}

function sub(sr, hz, seconds, tone) {
  const release = 0.12;
  const x = alloc(sr, seconds + release);
  let phase = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    phase += (TAU * hz * (1 + 1.6 * Math.exp(-t / 0.025))) / sr;
    x[i] = Math.tanh(Math.sin(phase) * (1 + tone * 4)) * Math.min(1, t / 0.002) * Math.exp(-t / 1.4) * hold(t, seconds, release);
  }
  return x;
}

function bell(sr, hz, seconds, tone) {
  const release = 0.5;
  const x = alloc(sr, seconds + release);
  const parts = [[1, 1, 1], [2, 0.35, 0.6], [2.76, 0.45 * (0.4 + tone), 0.4], [5.4, 0.25 * tone, 0.2]];
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    let v = 0;
    for (const [m, level, len] of parts) if (hz * m < sr * 0.45) v += Math.sin(TAU * hz * m * t) * level * Math.exp(-t / (1.3 * len));
    x[i] = v * Math.min(1, t / 0.0015) * hold(t, seconds, release);
  }
  return x;
}

function organ(sr, hz, seconds, tone) {
  const release = 0.05;
  const x = alloc(sr, seconds + release);
  const bars = [[0.5, 0.5], [1, 1], [1.5, 0.35], [2, 0.6], [3, 0.4 * tone], [4, 0.4 * tone], [6, 0.25 * tone]];
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    let v = 0;
    for (const [m, level] of bars) if (hz * m < sr * 0.45) v += Math.sin(TAU * hz * m * t + 0.15 * Math.sin(TAU * 6 * t)) * level;
    x[i] = v * Math.min(1, t / 0.006) * hold(t, seconds, release);
  }
  return x;
}

// level: evens the instruments out against each other. tone: where its brightness knob starts.
export const INSTRUMENTS = Object.freeze({
  keys: { name: 'Soft keys', make: keys, level: 0.42, tone: 0.4 },
  pluck: { name: 'Plucked string', make: pluck, level: 0.6, tone: 0.6 },
  pad: { name: 'Warm strings', make: pad, level: 0.34, tone: 0.3 },
  bell: { name: 'Music box', make: bell, level: 0.38, tone: 0.5 },
  organ: { name: 'Organ', make: organ, level: 0.3, tone: 0.4 },
  bass: { name: 'Round bass', make: bass, level: 0.6, tone: 0.4 },
  sub: { name: '808 bass', make: sub, level: 0.75, tone: 0.3 },
});

export const midiHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** One note, peak level set by the instrument, silent at the very end. */
export function renderNote(instrument, midi, seconds, { tone, sr = 44100 } = {}) {
  const ins = INSTRUMENTS[instrument];
  const x = ins.make(sr, midiHz(midi), Math.max(0.03, seconds), tone ?? ins.tone);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const k = peak ? ins.level / peak : 0;
  const fade = Math.min(x.length >> 2, Math.round(sr * 0.005));
  for (let i = 0; i < x.length; i++) x[i] *= k * Math.min(1, (x.length - 1 - i) / fade);
  return x;
}
