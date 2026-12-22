// A short description of each chop in numbers, for Claude (which cannot hear) and for the
// random flip. Pure functions.
import { mixDown } from './analysis.js';

/** Rough pitch in Hz by autocorrelation, or 0 when there is none. */
export function roughPitch(x, sr) {
  const step = Math.max(1, Math.round(sr / 11025));
  const n = Math.min(2048, Math.floor(x.length / step));
  if (n < 400) return 0;
  // Look a little after the start, past the attack.
  const from = Math.min(x.length - n * step, Math.floor(x.length * 0.15));
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 0; k < step; k++) v += x[from + i * step + k];
    y[i] = v / step;
  }
  const rate = sr / step;
  const lo = Math.floor(rate / 1000);
  const hi = Math.min(n >> 1, Math.floor(rate / 45));
  const m = n - hi;
  let e0 = 1e-9;
  for (let i = 0; i < m; i++) e0 += y[i] * y[i];
  const score = new Float32Array(hi + 1);
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let dot = 0;
    let e1 = 1e-9;
    for (let i = 0; i < m; i++) {
      dot += y[i] * y[i + lag];
      e1 += y[i + lag] * y[i + lag];
    }
    score[lag] = dot / Math.sqrt(e0 * e1);
    if (score[lag] > best) best = score[lag];
  }
  if (best < 0.6) return 0;
  // The first strong peak is the pitch; later ones are multiples of its period.
  for (let lag = lo + 1; lag < hi; lag++) {
    if (score[lag] > best * 0.92 && score[lag] >= score[lag - 1] && score[lag] >= score[lag + 1]) {
      const a = score[lag - 1];
      const b = score[lag];
      const c = score[lag + 1];
      const bend = a - 2 * b + c;
      return rate / (lag + (bend ? (0.5 * (a - c)) / bend : 0));
    }
  }
  return 0;
}

/**
 * @param {AudioBuffer} buffer
 * @param {{start:number,end:number}[]} chops
 * @returns {{ms:number, loud:number, bright:number, kind:'hit'|'held', pitch:number}[]}
 *   loud and bright are 0..9 within this sound
 */
export function describeChops(buffer, chops) {
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const mono = mixDown(chans);
  const sr = buffer.sampleRate;
  const raw = chops.map(({ start, end }) => {
    const x = mono.subarray(Math.floor(start * sr), Math.max(Math.floor(start * sr) + 1, Math.floor(end * sr)));
    let energy = 0;
    let change = 0;
    let early = 0;
    const third = Math.floor(x.length / 3);
    for (let i = 1; i < x.length; i++) {
      const p = x[i] * x[i];
      energy += p;
      if (i < third) early += p;
      change += (x[i] - x[i - 1]) ** 2;
    }
    return {
      ms: Math.round((end - start) * 1000),
      rms: Math.sqrt(energy / x.length),
      // Energy of the slope against energy of the sound: high for hiss, low for bass.
      slope: Math.sqrt(change / (energy + 1e-9)),
      kind: early / (energy + 1e-9) > 0.6 ? 'hit' : 'held',
      pitch: Math.round(roughPitch(x, sr)),
    };
  });
  const top = Math.max(1e-6, ...raw.map((r) => r.rms));
  return raw.map((r) => ({
    ms: r.ms,
    loud: Math.round((r.rms / top) * 9),
    bright: Math.max(0, Math.min(9, Math.round(Math.log2(r.slope / 0.02 + 1) * 1.8))),
    kind: r.kind,
    pitch: r.pitch,
  }));
}
