// A record under a needle: follows a target place in the sound and reads the audio as it moves.
// Used by the live worklet and by the offline render, so both sound the same.
export class Needle {
  /** @param {Float32Array[]} channels @param {number} sr @param {number} start place in samples */
  constructor(channels, sr, start = 0) {
    this.ch = channels;
    this.n = channels[0].length;
    this.k = 1 - Math.exp(-1 / (0.012 * sr));
    this.mid = this.pos = start;
    this.gain = 0;
  }

  /** Move one sample towards `target` and write the sound there into `out` at `i`. */
  step(target, out, i) {
    const before = this.pos;
    this.mid += (target - this.mid) * this.k;
    this.pos += (this.mid - this.pos) * this.k;
    // A still record is silent.
    const speed = Math.abs(this.pos - before);
    this.gain += (Math.min(1, speed * 5) - this.gain) * 0.01;
    const a = Math.floor(this.pos);
    const f = this.pos - a;
    for (let c = 0; c < out.length; c++) {
      const x = this.ch[Math.min(c, this.ch.length - 1)];
      const v = a >= 0 && a + 1 < this.n ? x[a] * (1 - f) + x[a + 1] * f : 0;
      out[c][i] = v * this.gain;
    }
  }
}

/**
 * Render a gesture.
 * @param {Float32Array[]} channels
 * @param {[number, number][]} path [seconds, place in seconds], in order
 */
export function renderScratch(channels, sr, path) {
  if (path.length < 2) return [new Float32Array(1), new Float32Array(1)];
  const t0 = path[0][0];
  const end = path[path.length - 1][0] - t0;
  const n = Math.max(1, Math.ceil((end + 0.08) * sr));
  const out = [new Float32Array(n), new Float32Array(n)];
  const needle = new Needle(channels, sr, path[0][1] * sr);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / sr;
    while (k < path.length - 2 && path[k + 1][0] <= t) k++;
    const [ta, pa] = path[k];
    const [tb, pb] = path[k + 1];
    const f = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 1;
    needle.step((pa + (pb - pa) * f) * sr, out, i);
  }
  return out;
}
