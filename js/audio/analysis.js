// Sample analysis: hit detection (spectral flux), tempo (autocorrelation of the onset curve)
// and a beat grid. Pure functions on Float32Arrays, so they run in a worker or on the main thread.

const FRAME = 1024;
const HOP = 256;
const ENV_BLOCK = 32; // samples per envelope block for refining hit times

/** Mix channels to one Float32Array. */
export function mixDown(channels) {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  return out;
}

// In-place radix-2 FFT on re/im arrays of length n (power of two), with cached tables.
const tables = new Map();
function fftTables(n) {
  let t = tables.get(n);
  if (t) return t;
  const rev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    rev[i] = j;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((-2 * Math.PI * k) / n);
    sin[k] = Math.sin((-2 * Math.PI * k) / n);
  }
  t = { rev, cos, sin };
  tables.set(n, t);
  return t;
}

export function fft(re, im) {
  const n = re.length;
  const { rev, cos, sin } = fftTables(n);
  for (let i = 1; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = (n / len) | 0;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride];
        const wi = sin[k * stride];
        const a = i + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Spectral flux onset curve: one value per HOP samples, rectified log-magnitude increase.
 * Runs at half the sample rate with a 512-point FFT (the same 23 ms window and 5.8 ms hop),
 * and transforms two frames per FFT by packing them as the real and imaginary parts.
 */
export function onsetCurve(mono) {
  const half = new Float32Array(mono.length >> 1);
  for (let i = 0; i < half.length; i++) half[i] = (mono[2 * i] + mono[2 * i + 1]) * 0.5;
  const N = FRAME >> 1;
  const H = HOP >> 1;
  const frames = Math.max(0, Math.floor((half.length - N) / H) + 1);
  const win = new Float32Array(N);
  // Blackman-Harris: sidelobes near -92 dB, so steady tones leak less into nearby bins.
  for (let i = 0; i < N; i++) {
    const t = (2 * Math.PI * i) / (N - 1);
    win[i] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
  }
  const bins = N / 2;
  const mags = [new Float32Array(bins), new Float32Array(bins)];
  let prev = new Float32Array(bins);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const flux = new Float32Array(frames);

  for (let f = 0; f < frames; f += 2) {
    const offA = f * H;
    const offB = (f + 1) * H;
    const hasB = f + 1 < frames;
    for (let i = 0; i < N; i++) {
      re[i] = half[offA + i] * win[i];
      im[i] = hasB ? half[offB + i] * win[i] : 0;
    }
    fft(re, im);
    // Split the packed spectrum: A = (Z[k] + conj Z[N-k]) / 2, B = (Z[k] - conj Z[N-k]) / 2i.
    for (let k = 1; k < bins; k++) {
      const zr = re[k];
      const zi = im[k];
      const rr = re[N - k];
      const ri = im[N - k];
      const ar = zr + rr;
      const ai = zi - ri;
      const br = zi + ri;
      const bi = rr - zr;
      mags[0][k] = Math.log1p(100 * Math.sqrt(ar * ar + ai * ai));
      mags[1][k] = Math.log1p(100 * Math.sqrt(br * br + bi * bi));
    }
    for (let m = 0; m < (hasB ? 2 : 1); m++) {
      const cur = mags[m];
      const idx = f + m;
      let sum = 0;
      for (let k = 1; k < bins; k++) {
        const d = cur[k] - prev[k];
        if (d > 0) sum += d;
      }
      flux[idx] = idx === 0 ? 0 : sum;
      prev.set(cur);
    }
  }
  // Normalise to 0..1 so thresholds do not depend on loudness, but keep the raw scale:
  // a steady sound has a tiny raw curve, and normalising alone would blow its wobble up.
  let max = 0;
  for (const v of flux) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < flux.length; i++) flux[i] /= max;
  flux.scale = max;
  return flux;
}

/**
 * Transient envelope: peak of the first difference per ENV_BLOCK samples. The difference
 * favours the bright start of a hit over the low tail of the hit before it.
 */
function envelope(mono) {
  const n = Math.ceil(mono.length / ENV_BLOCK);
  const env = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    let m = 0;
    const end = Math.min(mono.length, (b + 1) * ENV_BLOCK);
    for (let i = Math.max(1, b * ENV_BLOCK); i < end; i++) {
      const v = Math.abs(mono[i] - mono[i - 1]);
      if (v > m) m = v;
    }
    env[b] = m;
  }
  return env;
}

/**
 * Find hits. Returns [{time, strength}] sorted by time.
 * sensitivity 0..1: higher finds quieter hits.
 */
export function detectHits(mono, sampleRate, { sensitivity = 0.5, minGap = 0.07 } = {}, flux = onsetCurve(mono)) {
  const env = envelope(mono);
  const k = 1.6 - sensitivity * 1.2; // threshold multiplier
  const delta = 0.12 - sensitivity * 0.1;
  const w = 8;
  // Absolute floor on the raw curve. Measured: steady tones peak near 2, the weakest
  // real drum hits in the test loops near 450. 12 sits far from both.
  const absFloor = (20 - sensitivity * 16) / (flux.scale || 1);
  const peaks = [];
  for (let i = 1; i < flux.length - 1; i++) {
    if (flux[i] < flux[i - 1] || flux[i] < flux[i + 1]) continue;
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(flux.length - 1, i + w); j++) {
      sum += flux[j];
      count++;
    }
    const threshold = (sum / count) * k + delta;
    if (flux[i] >= threshold && flux[i] >= absFloor) peaks.push({ frame: i, strength: flux[i] });
  }

  // Refine each peak in the time domain: find the envelope maximum near the frame,
  // then walk back to where the attack starts.
  const hits = [];
  for (const p of peaks) {
    const centre = p.frame * HOP + FRAME / 2;
    const lo = Math.max(0, Math.floor((centre - FRAME) / ENV_BLOCK));
    const hi = Math.min(env.length - 1, Math.ceil((centre + FRAME / 2) / ENV_BLOCK));
    // The sharpest rise against the recent past marks the attack.
    let top = lo;
    let bestRise = -Infinity;
    for (let b = lo; b <= hi; b++) {
      let past = 0;
      for (let j = Math.max(0, b - 16); j < b - 1; j++) past = Math.max(past, env[j]);
      const rise = env[b] / (past + 1e-4);
      if (rise > bestRise) {
        bestRise = rise;
        top = b;
      }
    }
    const floor = env[top] * 0.25;
    let start = top;
    while (start > lo && env[start - 1] > floor) start--;
    // Leave a hair of space before the attack so the transient is kept whole.
    const time = Math.max(0, (start * ENV_BLOCK - 0.002 * sampleRate) / sampleRate);
    const last = hits[hits.length - 1];
    if (last && time - last.time < minGap) {
      if (p.strength > last.strength) hits[hits.length - 1] = { time: last.time, strength: p.strength };
      continue;
    }
    hits.push({ time, strength: p.strength });
  }
  // A hit right at the start has no rise before it for the curve to see. Count the opening
  // as a hit when it is about as loud as the attacks of the hits that were found.
  if (hits.length && hits[0].time > minGap) {
    const win = Math.round(0.02 * sampleRate);
    const peakAt = (start) => {
      let m = 0;
      for (let i = start; i < Math.min(mono.length, start + win); i++) m = Math.max(m, Math.abs(mono[i]));
      return m;
    };
    const levels = hits.map((h) => peakAt(Math.round(h.time * sampleRate))).sort((x, y) => x - y);
    const strengths = hits.map((h) => h.strength).sort((x, y) => x - y);
    if (peakAt(0) >= levels[levels.length >> 1] * 0.5) {
      hits.unshift({ time: 0, strength: strengths[strengths.length >> 1] });
    }
  }
  return hits;
}

/**
 * Tempo from autocorrelation of the onset curve, searched between 70 and 180 per minute.
 * Returns {tempo, confidence, period (s), phase (s)}.
 */
export function detectTempo(mono, sampleRate, flux = onsetCurve(mono)) {
  const fps = sampleRate / HOP;
  const n = flux.length;
  // Remove the mean so silence does not dominate.
  let mean = 0;
  for (const v of flux) mean += v;
  mean /= n || 1;
  const x = Float32Array.from(flux, (v) => Math.max(0, v - mean));

  const lagFor = (bpm) => (60 / bpm) * fps;
  const minLag = Math.floor(lagFor(180));
  const maxLag = Math.min(n - 1, Math.ceil(lagFor(70)));
  const score = (lag) => {
    // Linear interpolation for fractional lags.
    const l0 = Math.floor(lag);
    const fr = lag - l0;
    let s = 0;
    for (let i = 0; i + l0 + 1 < n; i++) s += x[i] * (x[i + l0] * (1 - fr) + x[i + l0 + 1] * fr);
    return s / (n - lag);
  };

  let best = { lag: 0, s: -Infinity };
  let total = 0;
  let count = 0;
  // Prior: tempos near 115 are more likely than very slow or very fast ones.
  const prior = (lag) => Math.exp(-0.5 * (Math.log2((60 * fps) / lag / 115) / 0.9) ** 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    // Reward lags whose double (two beats) and quadruple (a bar) also line up,
    // which rules out the 3-step and 3/4 confusions a syncopated kick causes.
    const s = (score(lag) + 0.5 * (lag * 2 < n ? score(lag * 2) : 0) + 0.5 * (lag * 4 < n ? score(lag * 4) : 0)) * prior(lag);
    total += s;
    count++;
    if (s > best.s) best = { lag, s };
  }
  if (!best.lag) return { tempo: 0, confidence: 0, period: 0, phase: 0 };

  // Refine to a fractional lag.
  let lag = best.lag;
  let s0 = score(lag);
  for (const step of [0.5, 0.25, 0.125]) {
    for (const cand of [lag - step, lag + step]) {
      const s = score(cand);
      if (s > s0) {
        s0 = s;
        lag = cand;
      }
    }
  }
  // Check related tempos against the hits: the right one puts the onset energy on its
  // 8th-note grid. Denser grids catch more by chance, so that chance is subtracted.
  const gridFit = (bpm) => {
    const sub = (60 / bpm / 2) * fps;
    const tol = 1.5;
    let total = 0;
    let best = 0;
    for (const v of x) total += v;
    for (let ph = 0; ph < sub; ph += 0.5) {
      let on = 0;
      for (let i = 0; i < n; i++) {
        const d = (i - ph) % sub;
        if (Math.min(d, sub - d) <= tol) on += x[i];
      }
      if (on > best) best = on;
    }
    return (total ? best / total : 0) - (2 * tol + 1) / sub;
  };
  const base = (60 * fps) / lag;
  const fold = (t) => {
    while (t < 70) t *= 2;
    while (t > 180) t /= 2;
    return t;
  };
  let tempo = base;
  let bestFit = -Infinity;
  for (const ratio of [1, 2 / 3, 3 / 4, 4 / 3, 3 / 2, 1 / 2, 2]) {
    const t = fold(base * ratio);
    const fit = gridFit(t) + (ratio === 1 ? 0.02 : 0);
    if (fit > bestFit) {
      bestFit = fit;
      tempo = t;
    }
  }
  // Prefer the 80..160 range people expect.
  while (tempo < 80) tempo *= 2;
  while (tempo > 160) tempo /= 2;
  const period = 60 / tempo;

  // Phase: the grid offset that lands on the most onset energy.
  const periodFrames = period * fps;
  let bestPhase = 0;
  let bestSum = -1;
  for (let ph = 0; ph < periodFrames; ph += 0.5) {
    let sum = 0;
    for (let t = ph; t < n; t += periodFrames) sum += flux[Math.round(t)] || 0;
    if (sum > bestSum) {
      bestSum = sum;
      bestPhase = ph;
    }
  }
  const avg = total / (count || 1);
  const confidence = Math.max(0, Math.min(1, (best.s - avg) / (best.s || 1)));
  // The flux frame time is the start of its window; the attack sits near its middle.
  const phase = ((bestPhase * HOP) + FRAME / 4) / sampleRate % period;
  return { tempo: Math.round(tempo * 10) / 10, confidence, period, phase };
}

/** Full analysis used by the app. */
export function analyse(channels, sampleRate, options = {}) {
  const mono = mixDown(channels);
  const flux = onsetCurve(mono);
  const hits = detectHits(mono, sampleRate, options, flux);
  const beat = detectTempo(mono, sampleRate, flux);
  // Snap the grid phase to the nearest strong hit so beat chops start on a hit.
  if (beat.period && hits.length) {
    const near = hits
      .filter((h) => h.time < beat.period * 2)
      .sort((a, b) => b.strength - a.strength)[0];
    if (near) beat.phase = near.time % beat.period;
  }
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  // How loud the lead-in before the first hit (or first beat) is, relative to the peak.
  const leadEnd = Math.floor(Math.min(hits[0]?.time ?? 0, beat.phase || Infinity) * sampleRate);
  let lead = 0;
  for (let i = 0; i < leadEnd; i++) lead = Math.max(lead, Math.abs(mono[i]));
  return { hits, ...beat, duration: mono.length / sampleRate, peak, leadLevel: peak ? lead / peak : 0 };
}

/**
 * A loop usually lasts a whole number of bars. When a measured tempo is nearly right for that,
 * use the exact one, so loops line up instead of drifting.
 */
export function loopTempo(tempo, duration) {
  if (!tempo || !duration) return tempo || 0;
  const beats = Math.round((duration * tempo) / 60 / 4) * 4;
  const exact = beats ? (beats * 60) / duration : 0;
  return exact && Math.abs(exact / tempo - 1) < 0.03 ? exact : tempo;
}
