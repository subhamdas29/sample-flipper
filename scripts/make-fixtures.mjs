// Writes small test WAV files into tests/fixtures. All made in code.
//   clicks.wav   4 s mono, 120 per minute, a short click on every beat (8 hits)
//   tone.wav     2 s stereo, steady tone, for upload and render checks
//   long.wav     95 s mono, quiet tone, to check the 90 second cap
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));
mkdirSync(dir, { recursive: true });
const RATE = 22050;

function wav(channels) {
  const frames = channels[0].length;
  const n = channels.length;
  const buf = Buffer.alloc(44 + frames * n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + frames * n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(n, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * n * 2, 28);
  buf.writeUInt16LE(n * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(frames * n * 2, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const ch of channels) {
      buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, ch[i])) * 32767), o);
      o += 2;
    }
  }
  return buf;
}

const clicks = new Float32Array(RATE * 4);
for (let b = 0; b < 8; b++) {
  const start = Math.round(b * 0.5 * RATE);
  for (let i = 0; i < RATE * 0.05; i++) clicks[start + i] = Math.sin(i * 0.3) * Math.exp(-i / (RATE * 0.008)) * 0.9;
}
writeFileSync(dir + 'clicks.wav', wav([clicks]));

const l = new Float32Array(RATE * 2);
const r = new Float32Array(RATE * 2);
for (let i = 0; i < l.length; i++) {
  l[i] = Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.5;
  r[i] = Math.sin((2 * Math.PI * 330 * i) / RATE) * 0.5;
}
writeFileSync(dir + 'tone.wav', wav([l, r]));

const long = new Float32Array(RATE * 95);
for (let i = 0; i < long.length; i++) long[i] = Math.sin((2 * Math.PI * 110 * i) / RATE) * 0.2;
writeFileSync(dir + 'long.wav', wav([long]));

console.log('fixtures written to tests/fixtures');
