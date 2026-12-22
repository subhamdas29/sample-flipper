// A best guess at which notes a sound is built from, so melodies can be made to fit it.
// Pure maths: strong frequencies are folded onto the twelve notes, then compared with how often
// each note turns up in bright and in sad music (Krumhansl and Kessler's listening profiles).
import { fft } from './analysis.js';

const BRIGHT = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const SAD = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const N = 4096;
const SHRINK = 4;
const MAX_FRAMES = 300;

/** How strongly each of the twelve notes sounds, C first. */
export function noteWeights(mono, sampleRate) {
  const sr = sampleRate / SHRINK;
  const x = new Float32Array(Math.floor(mono.length / SHRINK));
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let k = 0; k < SHRINK; k++) sum += mono[i * SHRINK + k];
    x[i] = sum / SHRINK;
  }
  const out = new Float64Array(12);
  const hop = Math.max(N / 2, Math.floor((x.length - N) / MAX_FRAMES));
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const mag = new Float32Array(N / 2);
  const lo = Math.ceil((60 * N) / sr);
  const hi = Math.min(N / 2 - 2, Math.floor((1800 * N) / sr));
  for (let at = 0; at === 0 || at + N <= x.length; at += hop) {
    im.fill(0);
    for (let i = 0; i < N; i++) re[i] = (x[at + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    fft(re, im);
    let top = 0;
    for (let k = lo - 1; k <= hi + 1; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      top = Math.max(top, mag[k]);
    }
    if (top < 0.5) continue; // close to silence
    for (let k = lo; k <= hi; k++) {
      if (mag[k] < top * 0.05 || mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const [a, b, c] = [mag[k - 1], mag[k], mag[k + 1]];
      const hz = ((k + (0.5 * (a - c)) / (a - 2 * b + c)) * sr) / N;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const off = midi - Math.round(midi);
      // Low notes matter most; what falls between two notes counts less.
      out[((Math.round(midi) % 12) + 12) % 12] += Math.sqrt(b) * Math.cos(off * Math.PI) * Math.min(1, (400 / hz) ** 0.5);
    }
  }
  return out;
}

function alike(a, b, shift) {
  const ma = a.reduce((s, v) => s + v, 0) / 12;
  const mb = b.reduce((s, v) => s + v, 0) / 12;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12] - ma;
    const y = b[i] - mb;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Tunes score above 0.8 and beats without notes below 0.7.
 * @returns {{root:number, mood:'happy'|'sad', score:number}|null} null when no notes stand out */
export function guessNotes(mono, sampleRate) {
  const w = noteWeights(mono, sampleRate);
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [mood, profile] of [['happy', BRIGHT], ['sad', SAD]]) {
      const score = alike(w, profile, root);
      if (!best || score > best.score) best = { root, mood, score };
    }
  }
  return best && best.score > 0.74 ? best : null;
}
