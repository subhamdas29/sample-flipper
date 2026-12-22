// The app's own small sounds: a soft tick on switches and a sweep when a sound is flipped.
// They go straight to the speakers, so they never end up in an export.
function burst(ctx, seconds, level, from, to, q) {
  const n = Math.ceil(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = q;
  const gain = ctx.createGain();
  const t = ctx.currentTime;
  band.frequency.setValueAtTime(from, t);
  band.frequency.exponentialRampToValueAtTime(to, t + seconds);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(level, t + seconds * 0.2);
  gain.gain.linearRampToValueAtTime(0, t + seconds);
  src.connect(band).connect(gain).connect(ctx.destination);
  src.start(t);
}

export const tick = (ctx) => burst(ctx, 0.014, 0.12, 2600, 1800, 2);
export const sweep = (ctx) => burst(ctx, 0.28, 0.1, 400, 5200, 3);
