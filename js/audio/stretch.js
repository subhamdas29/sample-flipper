// Time-stretch without changing pitch (WSOLA: overlapping windows, each lined up with the
// one before by waveform similarity), and seamless loops by crossfade.
// Pure functions on Float32Arrays, so they run anywhere, tests included.

function mono(channels) {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i];
  return out;
}

/** How alike two stretches of audio are, looking at every `stride`th sample. */
function likeness(x, a, b, n, stride) {
  let dot = 0;
  let energy = 1e-9;
  const len = x.length;
  for (let i = 0; i < n; i += stride) {
    const q = b + i;
    if (q < 0 || q >= len || a + i >= len) continue;
    dot += x[a + i] * x[q];
    energy += x[q] * x[q];
  }
  return dot / Math.sqrt(energy);
}

/**
 * Make audio `factor` times as long at the same pitch.
 * @param {Float32Array[]} channels
 * @param {number} factor 0.25 to 4
 * @returns {Float32Array[]}
 */
export function stretch(channels, factor) {
  const n = channels[0].length;
  const outLen = Math.max(1, Math.round(n * factor));
  let frame = 2048;
  while (frame > 128 && n < frame * 3) frame >>= 1;
  const hop = frame >> 1;
  const seek = frame >> 2;
  const x = mono(channels);
  const out = channels.map(() => new Float32Array(outLen));
  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame);

  let prev = 0;
  for (let k = 0; k * hop < outLen; k++) {
    let at = 0;
    if (k > 0) {
      const ideal = Math.round((k * hop) / factor);
      const next = prev + hop; // what would follow on naturally
      let best = -Infinity;
      at = ideal;
      if (next < n) {
        for (let d = -seek; d <= seek; d += 8) {
          const s = likeness(x, next, ideal + d, hop, 4);
          if (s > best) { best = s; at = ideal + d; }
        }
        const coarse = at;
        best = -Infinity;
        for (let d = -7; d <= 7; d++) {
          const s = likeness(x, next, coarse + d, hop, 2);
          if (s > best) { best = s; at = coarse + d; }
        }
      }
    }
    const o = k * hop;
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c];
      const dst = out[c];
      for (let i = 0; i < frame && o + i < outLen; i++) {
        const j = at + i;
        if (j < 0 || j >= n) continue;
        // The first window starts at full level, so the attack is kept.
        dst[o + i] += src[j] * (k === 0 && i < hop ? 1 : win[i]);
      }
    }
    prev = at;
  }
  return out;
}

/**
 * Prepare audio to loop without a click. The start is left alone so the first hit keeps its
 * attack; the last `fade` samples blend into the first ones. Loop from `from` to the end.
 * @returns {{channels: Float32Array[], from: number}}
 */
export function loopable(channels, fade) {
  const n = channels[0].length;
  const x = Math.max(1, Math.min(Math.floor(n / 3), Math.floor(fade)));
  const out = channels.map((src) => {
    const dst = src.slice();
    for (let i = 0; i < x; i++) {
      const t = i / x;
      dst[n - x + i] = src[n - x + i] * Math.cos((t * Math.PI) / 2) + src[i] * Math.sin((t * Math.PI) / 2);
    }
    return dst;
  });
  return { channels: out, from: x };
}
