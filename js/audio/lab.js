// Sound lab tools. Pure functions on Float32Arrays, so they run in a worker, on the page and in
// Node. Each takes stereo (or mono) channels and gives stereo back.
import { renderScratch } from './scratch.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Repeatable chance, so the same settings always give the same sound. */
function dice(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pair = (ch) => [ch[0], ch[1] || ch[0]];
const blank = (n) => [new Float32Array(n), new Float32Array(n)];

function mono(ch) {
  const [l, r] = pair(ch);
  const out = new Float32Array(l.length);
  for (let i = 0; i < out.length; i++) out[i] = (l[i] + r[i]) / 2;
  return out;
}

const read = (x, p) => {
  const i = Math.floor(p);
  if (i < 0 || i + 1 >= x.length) return 0;
  const f = p - i;
  return x[i] * (1 - f) + x[i + 1] * f;
};

const peakOf = (ch) => ch.reduce((m, x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);

function level(ch, to = 0.89) {
  const peak = peakOf(ch);
  if (peak > 1e-5) for (const x of ch) for (let i = 0; i < x.length; i++) x[i] *= to / peak;
  return ch;
}

function ease(ch, sr, into = 0.005, out = 0.05) {
  const n = ch[0].length;
  const a = Math.min(n >> 1, Math.round(into * sr));
  const b = Math.min(n >> 1, Math.round(out * sr));
  for (const x of ch) {
    for (let i = 0; i < a; i++) x[i] *= i / a;
    for (let i = 0; i < b; i++) x[n - 1 - i] *= i / b;
  }
  return ch;
}

/** Second-order filter over a whole array. */
function filter(x, sr, type, hz, q = 0.707) {
  const w = (TAU * Math.min(hz, sr * 0.45)) / sr;
  const cos = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const [b0, b1, b2] = type === 'low' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
    : type === 'high' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [al, 0, -al];
  const out = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 + 2 * cos * y1 - (1 - al) * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = Math.abs(y) < 1e-20 ? 0 : y;
    out[i] = y;
  }
  return out;
}

function cloud(ch, sr, p) {
  const src = pair(ch);
  const len = src[0].length;
  const n = Math.round(p.seconds * sr);
  const out = blank(n);
  const rnd = dice();
  const size = Math.max(64, Math.round((p.size / 1000) * sr));
  const rate = 2 ** (p.pitch / 12);
  const loose = p.scatter / 100;
  const from = (p.at / 100) * len;
  const travel = (p.move / 100) * (len - from);
  // Four grains sound at any time.
  for (let o = -size; o < n; o += size / 4) {
    const start = Math.round(o + (rnd() - 0.5) * loose * size * 0.5);
    const wide = size * rate;
    const at = clamp(from + (travel * Math.max(0, o)) / n + (rnd() - 0.5) * loose * sr * 0.6, 0, Math.max(0, len - wide - 2));
    const pan = 0.5 + (rnd() - 0.5) * loose;
    const gl = Math.cos((pan * Math.PI) / 2) * Math.SQRT2;
    const gr = Math.sin((pan * Math.PI) / 2) * Math.SQRT2;
    for (let i = Math.max(0, -start); i < size && start + i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((TAU * i) / size);
      out[0][start + i] += read(src[0], at + i * rate) * w * gl;
      out[1][start + i] += read(src[1], at + i * rate) * w * gr;
    }
  }
  return level(ease(out, sr, 0.03, 0.2));
}

function tone(ch, sr, p) {
  const src = pair(ch);
  const len = src[0].length;
  const loop = clamp(Math.round((p.size / 1000) * sr), 16, Math.max(16, len >> 1));
  const n = Math.round(p.seconds * sr);
  const out = blank(n);
  const from = (p.at / 100) * Math.max(0, len - loop * 2 - 2);
  const travel = (p.move / 100) * Math.max(0, len - loop * 2 - 2 - from);
  // Windows two loops long, one loop apart: the repeats join without a click.
  for (let o = -loop; o < n; o += loop) {
    const at = Math.round(from + (travel * Math.max(0, o)) / n);
    for (let i = Math.max(0, -o); i < loop * 2 && o + i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((TAU * i) / (loop * 2));
      for (let c = 0; c < 2; c++) out[c][o + i] += (src[c][at + i] || 0) * w;
    }
  }
  for (let c = 0; c < 2; c++) out[c] = filter(out[c], sr, 'high', 25);
  return level(ease(out, sr, 0.01, 0.12));
}

/** Length in samples of one cycle around `at`, or 0 when nothing repeats. */
function cycleAt(x, sr, at) {
  const n = 2048;
  const start = clamp(at, 0, Math.max(0, x.length - n * 2));
  const lo = Math.round(sr / 900);
  const hi = Math.min(n, Math.round(sr / 60));
  const score = new Float32Array(hi + 1);
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let dot = 0;
    let a = 1e-9;
    let b = 1e-9;
    for (let i = 0; i < n; i += 2) {
      const u = x[start + i] || 0;
      const v = x[start + i + lag] || 0;
      dot += u * v;
      a += u * u;
      b += v * v;
    }
    score[lag] = dot / Math.sqrt(a * b);
    best = Math.max(best, score[lag]);
  }
  if (best < 0.6) return 0;
  // The first clear peak, so a double cycle is not mistaken for one.
  for (let lag = lo + 1; lag < hi; lag++) if (score[lag] > best * 0.93 && score[lag] >= score[lag - 1] && score[lag] >= score[lag + 1]) return lag;
  return 0;
}

const TABLE = 1024;
/** One cycle of the sound, joined end to end and turned so every cycle starts at the same phase. */
function wavetable(x, sr, at) {
  const size = cycleAt(x, sr, at) || 512;
  const start = clamp(at, 0, Math.max(0, x.length - size * 2 - 2));
  const raw = new Float32Array(TABLE);
  let mean = 0;
  for (let i = 0; i < TABLE; i++) {
    const f = i / TABLE;
    raw[i] = read(x, start + f * size) * f + read(x, start + size + f * size) * (1 - f);
    mean += raw[i] / TABLE;
  }
  let re = 0;
  let im = 0;
  for (let i = 0; i < TABLE; i++) {
    raw[i] -= mean;
    re += raw[i] * Math.cos((TAU * i) / TABLE);
    im += raw[i] * Math.sin((TAU * i) / TABLE);
  }
  const turn = Math.round((Math.atan2(re, im) / TAU) * TABLE);
  const out = new Float32Array(TABLE);
  let power = 0;
  for (let i = 0; i < TABLE; i++) {
    out[i] = raw[(((i - turn) % TABLE) + TABLE) % TABLE];
    power += (out[i] * out[i]) / TABLE;
  }
  const g = power > 1e-8 ? 0.25 / Math.sqrt(power) : 0;
  for (let i = 0; i < TABLE; i++) out[i] *= g;
  return out;
}

function sweep(ch, sr, p) {
  const x = mono(ch);
  const COUNT = 24;
  const span = Math.max(0, x.length - 4096);
  const tables = Array.from({ length: COUNT }, (_, i) => wavetable(x, sr, Math.round(((p.from + ((p.to - p.from) * i) / (COUNT - 1)) / 100) * span)));
  const n = Math.round(p.seconds * sr);
  const hz = 130.8128 * 2 ** (p.pitch / 12);
  const out = blank(n);
  for (const [c, off] of [[0, 0.9985], [1, 1.0015]]) {
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const trip = ((i / n) * p.trips) % 2;
      const place = (trip < 1 ? trip : 2 - trip) * (COUNT - 1);
      const t = Math.min(COUNT - 2, Math.floor(place));
      const f = place - t;
      const a = Math.floor(ph);
      const g = ph - a;
      const b = (a + 1) % TABLE;
      const A = tables[t];
      const B = tables[t + 1];
      out[c][i] = (A[a] * (1 - g) + A[b] * g) * (1 - f) + (B[a] * (1 - g) + B[b] * g) * f;
      ph += (hz * off * TABLE) / sr;
      if (ph >= TABLE) ph -= TABLE;
    }
    out[c] = filter(out[c], sr, 'low', 9000);
  }
  return level(ease(out, sr, 0.01, 0.15));
}

function robot(ch, sr, p, second) {
  const voice = mono(ch);
  const n = voice.length;
  const carrier = new Float32Array(n);
  const rate = 2 ** (p.pitch / 12);
  const rnd = dice();
  if (second) {
    const s = mono(second);
    for (let i = 0; i < n; i++) carrier[i] = read(s, (i * rate) % Math.max(1, s.length - 1));
  } else {
    // A buzzy stack, rich in every band.
    for (const hz of [65.41, 130.81, 196, 261.63]) {
      const d = (hz * rate) / sr;
      let ph = rnd();
      for (let i = 0; i < n; i++) {
        carrier[i] += ph * 2 - 1;
        ph += d;
        if (ph >= 1) ph -= 1;
      }
    }
  }
  const air = (p.air / 100) * 0.6;
  if (air) for (let i = 0; i < n; i++) carrier[i] += (rnd() * 2 - 1) * air;
  const bands = Math.round(8 + (p.clear / 100) * 16);
  const q = bands / 5;
  const rise = 1 - Math.exp(-1 / (0.002 * sr));
  const fall = 1 - Math.exp(-1 / ((0.05 - 0.035 * (p.clear / 100)) * sr));
  const wet = new Float32Array(n);
  for (let b = 0; b < bands; b++) {
    const hz = 90 * (9500 / 90) ** (b / (bands - 1));
    const v = filter(filter(voice, sr, 'band', hz, q), sr, 'band', hz, q);
    const s = filter(filter(carrier, sr, 'band', hz, q), sr, 'band', hz, q);
    let power = 1e-9;
    for (let i = 0; i < n; i++) power += (s[i] * s[i]) / n;
    const g = 1 / Math.sqrt(power); // every band of the synth equally strong
    let e = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(v[i]);
      e += (a - e) * (a > e ? rise : fall);
      wet[i] += s[i] * g * e;
    }
  }
  level([wet]);
  const m = p.mix / 100;
  const dry = 0.89 / (peakOf([voice]) || 1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = wet[i] * m + voice[i] * dry * (1 - m);
  return level(ease([out, out.slice()], sr));
}

/** How far `b` starts after `a` in samples, how alike they are (-1..1), up to half a second apart. */
export function lineUp(a, b, sr) {
  const D = 16;
  const small = (x) => {
    const out = new Float32Array(Math.min(Math.floor(x.length / D), Math.round((12 * sr) / D)));
    for (let i = 0; i < out.length; i++) for (let j = 0; j < D; j++) out[i] += x[i * D + j];
    return out;
  };
  const best = (x, y, lags, stride) => {
    let win = { lag: 0, score: 0 };
    for (const lag of lags) {
      let dot = 0;
      let ex = 1e-9;
      let ey = 1e-9;
      for (let i = Math.max(0, -lag); i < x.length && i + lag < y.length; i += stride) {
        const u = x[i];
        const v = y[i + lag];
        dot += u * v;
        ex += u * u;
        ey += v * v;
      }
      const score = dot / Math.sqrt(ex * ey);
      if (Math.abs(score) > Math.abs(win.score)) win = { lag, score };
    }
    return win;
  };
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const far = Math.round((0.5 * sr) / D);
  const rough = best(small(a), small(b), range(-far, far), 1).lag * D;
  const cut = 6 * sr;
  return best(a.subarray(0, cut), b.subarray(0, cut), range(rough - D * 2, rough + D * 2), 1);
}

function takeaway(ch, sr, p, second) {
  const src = pair(ch);
  const n = src[0].length;
  const amount = p.amount / 100;
  const before = peakOf(src);
  const out = blank(n);
  let note = '';
  if (!second) {
    for (let i = 0; i < n; i++) {
      const mid = ((src[0][i] + src[1][i]) / 2) * amount;
      out[0][i] = src[0][i] - mid;
      out[1][i] = src[1][i] - mid;
    }
    if (peakOf(out) < before * 0.02 && amount === 1) note = 'This sound is the same in both ears, so nothing is left. Try one recorded in stereo.';
  } else {
    const other = pair(second);
    const { lag, score } = lineUp(mono(ch), mono(second), sr);
    for (let c = 0; c < 2; c++) {
      let dot = 0;
      let power = 1e-9;
      for (let i = Math.max(0, -lag); i < n && i + lag < other[c].length; i++) {
        dot += src[c][i] * other[c][i + lag];
        power += other[c][i + lag] ** 2;
      }
      const g = (dot / power) * amount;
      for (let i = 0; i < n; i++) out[c][i] = src[c][i] - g * (other[c][i + lag] || 0);
    }
    if (Math.abs(score) < 0.3) note = 'These two have little in common, so not much was taken away.';
    else if (peakOf(out) < before * 0.02) note = 'These two are the same, so nothing is left.';
  }
  // Leave near silence alone instead of blowing up what is left of it.
  return { channels: peakOf(out) < before * 0.02 ? out : level(ease(out, sr, 0.002, 0.01)), note };
}

function found(ch, sr, p) {
  const src = pair(ch).map((x) => filter(x, sr, 'high', p.kind === 'kick' ? 30 : 60));
  const x = mono(src);
  // The loudest hit, from just before it starts.
  const win = Math.round(0.005 * sr);
  const env = new Float32Array(Math.ceil(x.length / win));
  for (let i = 0; i < x.length; i++) env[Math.floor(i / win)] = Math.max(env[Math.floor(i / win)], Math.abs(x[i]));
  let top = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > env[top]) top = i;
  let from = top;
  while (from > 0 && env[from - 1] > env[top] * 0.15 && top - from < 12) from--;

  if (p.kind === 'clean') {
    // Whole recording: rumble gone, quiet gaps turned down, ends trimmed, level up.
    const quiet = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.2)];
    const floor = Math.min(env[top] * 0.12, Math.max(quiet * 2.5, env[top] * 0.01));
    let a = env.findIndex((v) => v > floor);
    let z = env.length - 1;
    while (z > a && env[z] <= floor) z--;
    a = Math.max(0, a * win - win);
    z = Math.min(x.length, (z + 6) * win);
    let g = 0;
    const out = src.map((s) => s.slice(a, z));
    for (let i = 0; i < z - a; i++) {
      const near = Math.max(env[Math.floor((i + a) / win)] || 0, env[Math.floor((i + a) / win) + 1] || 0);
      const want = near > floor ? 1 : 0.05;
      g += (want - g) * (want > g ? 0.02 : 0.0006);
      out[0][i] *= g;
      out[1][i] *= g;
    }
    return level(ease(out, sr, 0.002, 0.02));
  }

  const long = p.length / 100;
  const fall = { kick: 0.08 + long * 0.5, snare: 0.05 + long * 0.35, hat: 0.02 + long * 0.35, shaker: 0.04 + long * 0.2 }[p.kind];
  const n = Math.round((fall * 5 + 0.02) * sr);
  const keep = p.keep / 100;
  const punch = p.punch / 100;
  const rnd = dice();
  const hits = src.map((s) => {
    let y = new Float32Array(n);
    y.set(s.subarray(from * win, from * win + n));
    if (p.kind === 'kick') y = filter(y, sr, 'low', 1800);
    if (p.kind === 'snare') y = filter(y, sr, 'high', 140);
    if (p.kind === 'hat') y = filter(filter(y, sr, 'high', 4500), sr, 'high', 4500);
    if (p.kind === 'shaker') y = filter(y, sr, 'high', 2500);
    return level([y], 1)[0];
  });
  let made = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const noise = rnd() * 2 - 1;
    if (p.kind === 'kick') {
      ph += (TAU * (48 + (90 + 160 * punch) * Math.exp(-t / 0.03))) / sr;
      made[i] = Math.sin(ph);
    } else if (p.kind === 'snare') {
      ph += (TAU * (180 + 120 * Math.exp(-t / 0.015))) / sr;
      made[i] = Math.sin(ph) * Math.exp(-t / 0.06) * 0.7 + noise * 0.5;
    } else made[i] = noise;
  }
  if (p.kind === 'hat') made = filter(made, sr, 'high', 7000);
  if (p.kind === 'shaker') made = filter(made, sr, 'band', 6500, 1.2);
  level([made], 1);
  const drive = 1 + punch * 2.5;
  const out = hits.map((h) => {
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const swell = p.kind === 'shaker' ? Math.min(1, t / (0.03 * (1.2 - punch))) : 1;
      const e = Math.exp(-t / fall) * (1 + punch * 1.2 * Math.exp(-t / 0.008)) * swell;
      y[i] = Math.tanh((h[i] * keep + made[i] * (1 - keep * 0.75)) * e * drive);
    }
    return y;
  });
  return level(ease(out, sr, 0.001, fall));
}

const RUN = { cloud, tone, sweep, robot, takeaway, found };

/**
 * Run a tool.
 * @param {string} key a key of LAB_TOOLS
 * @param {{channels:Float32Array[], second?:Float32Array[]|null, sampleRate:number, params:object, path?:[number,number][]}} job
 * @returns {{channels:Float32Array[], note:string}}
 */
export function runLab(key, { channels, second = null, sampleRate, params, path }) {
  if (key === 'scratch') return { channels: level(ease(renderScratch(channels, sampleRate, path), sampleRate, 0.002, 0.02)), note: '' };
  const r = RUN[key](channels, sampleRate, params, second);
  return Array.isArray(r) ? { channels: r, note: '' } : r;
}
