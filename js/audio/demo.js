// A 2-bar demo loop made entirely in code, so it ships with no file and no licence question.
// Rendered offline at load, before any tap, so the app opens with a sample already chopped.
import { SAMPLE_RATE } from '../config.js';

export const DEMO = Object.freeze({ name: 'Demo loop', tempo: 92, bars: 2 });
export const DEMO_BASS = Object.freeze({ name: 'Demo bass', tempo: 92, bars: 2 });

// Small seeded random, so the demo (and the tests that use it) are identical on every load.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noiseBuffer(ctx, seconds, seed) {
  const len = Math.ceil(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const r = rng(seed);
  for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
  return buf;
}

function kick(ctx, out, t) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(130, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.95, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.45);
}

function snare(ctx, out, t, noise) {
  const n = ctx.createBufferSource();
  n.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2200;
  bp.Q.value = 0.7;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  n.connect(bp).connect(g).connect(out);
  n.start(t, 0.1);
  n.stop(t + 0.22);

  const o = ctx.createOscillator();
  const og = ctx.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(210, t);
  o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.35, t + 0.003);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.14);
}

function hat(ctx, out, t, noise, level, pan) {
  const n = ctx.createBufferSource();
  n.buffer = noise;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7500;
  const g = ctx.createGain();
  const p = ctx.createStereoPanner();
  p.pan.value = pan;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  n.connect(hp).connect(g).connect(p).connect(out);
  n.start(t, 0.5);
  n.stop(t + 0.06);
}

function pluck(ctx, out, t, freq, length, pan) {
  const o1 = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  o1.type = 'sawtooth';
  o2.type = 'square';
  o1.frequency.value = freq;
  o2.frequency.value = freq * 1.004;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 4;
  lp.frequency.setValueAtTime(3200, t);
  lp.frequency.exponentialRampToValueAtTime(380, t + length * 0.8);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.16, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  const p = ctx.createStereoPanner();
  p.pan.value = pan;
  o1.connect(lp);
  o2.connect(lp);
  lp.connect(g).connect(p).connect(out);
  o1.start(t);
  o2.start(t);
  o1.stop(t + length + 0.02);
  o2.stop(t + length + 0.02);
}

function pad(ctx, out, t, freqs, length) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.05, t + 0.4);
  g.gain.setValueAtTime(0.05, t + length - 0.3);
  g.gain.linearRampToValueAtTime(0.0001, t + length);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  lp.connect(g).connect(out);
  freqs.forEach((f, i) => {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.detune.value = (i - 1) * 6;
    o.connect(lp);
    o.start(t);
    o.stop(t + length);
  });
}

/** Render the demo loop. Resolves to a stereo AudioBuffer of exactly `bars` bars. */
export async function renderDemo() {
  const beat = 60 / DEMO.tempo;
  const step = beat / 2; // 8th notes, 16 per 2 bars
  const seconds = DEMO.bars * 4 * beat;
  const ctx = new OfflineAudioContext(2, Math.round(seconds * SAMPLE_RATE), SAMPLE_RATE);

  const bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -14;
  bus.ratio.value = 3;
  bus.attack.value = 0.004;
  bus.release.value = 0.12;
  bus.connect(ctx.destination);

  const noise = noiseBuffer(ctx, 1, 7);

  const kicks = [0, 3, 8, 10, 11];
  const snares = [2, 6, 10, 14];
  // A short riff in a fixed set of friendly frequencies.
  const riff = [
    [0, 220.0, 0.5], [3, 261.63, 0.35], [5, 293.66, 0.3], [6, 329.63, 0.4],
    [8, 392.0, 0.5], [11, 329.63, 0.35], [13, 293.66, 0.3], [14, 261.63, 0.5],
  ];

  for (let i = 0; i < 16; i++) {
    const t = i * step;
    if (kicks.includes(i)) kick(ctx, bus, t);
    if (snares.includes(i)) snare(ctx, bus, t, noise);
    hat(ctx, bus, t, noise, i % 2 ? 0.08 : 0.16, i % 2 ? 0.3 : -0.2);
  }
  riff.forEach(([s, f, len], i) => pluck(ctx, bus, s * step, f, len, i % 2 ? 0.25 : -0.25));
  pad(ctx, bus, 0, [110, 164.81, 220], seconds / 2);
  pad(ctx, bus, seconds / 2, [98, 146.83, 196], seconds / 2);

  return ctx.startRendering();
}

function bassNote(ctx, out, t, freq, length) {
  const saw = ctx.createOscillator();
  const sub = ctx.createOscillator();
  saw.type = 'sawtooth';
  sub.type = 'sine';
  saw.frequency.value = freq;
  sub.frequency.value = freq / 2;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 6;
  lp.frequency.setValueAtTime(1600, t);
  lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(0.25, length));
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.32, t + 0.006);
  g.gain.setValueAtTime(0.32, t + length * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  const sg = ctx.createGain();
  sg.gain.value = 0.9;
  saw.connect(lp).connect(g);
  sub.connect(sg).connect(g);
  g.connect(out);
  saw.start(t);
  sub.start(t);
  saw.stop(t + length + 0.02);
  sub.stop(t + length + 0.02);
}

/** A 2-bar bass line at the demo loop's speed, so the two line up in the song from the start. */
export async function renderDemoBass() {
  const beat = 60 / DEMO_BASS.tempo;
  const step = beat / 2;
  const seconds = DEMO_BASS.bars * 4 * beat;
  const ctx = new OfflineAudioContext(2, Math.round(seconds * SAMPLE_RATE), SAMPLE_RATE);
  const bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -12;
  bus.ratio.value = 4;
  bus.connect(ctx.destination);
  // [eighth, frequency, length in eighths]: follows the demo loop's two halves.
  const line = [
    [0, 110, 1.5], [3, 110, 0.8], [4, 130.81, 1], [6, 146.83, 1.5],
    [8, 98, 1.5], [10, 98, 0.8], [11, 116.54, 1], [13, 130.81, 0.8], [14, 146.83, 1.5],
  ];
  for (const [s, f, len] of line) bassNote(ctx, bus, s * step, f, len * step);
  return ctx.startRendering();
}

/** Code-made sounds, by the `demo` key saved with each one. */
export const DEMO_SOUNDS = Object.freeze({
  loop: { id: 'demo-loop', name: DEMO.name, render: renderDemo, slices: 16 },
  bass: { id: 'demo-bass', name: DEMO_BASS.name, render: renderDemoBass, slices: 8 },
});
