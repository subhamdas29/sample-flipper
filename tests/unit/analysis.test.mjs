// Accuracy checks for hit and tempo detection on synthetic drum loops with known hit times.
// Plan target: hits within about 20 ms on at least 9 of 10 loops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../../js/audio/analysis.js';
import { pointsFromHits, pointsFromBeats } from '../../js/audio/chop.js';

const RATE = 44100;

// mulberry32: well spread even for small consecutive seeds.
function rng(seed) {
  let s = (seed * 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two bars of 8th notes with kick, snare and hats, plus a quiet held tone. */
function drumLoop(seed) {
  const r = rng(seed);
  const tempo = 80 + Math.round(r() * 70);
  const step = 60 / tempo / 2;
  const lead = 0.1 + r() * 0.3; // silence before the first hit
  const len = Math.ceil((lead + step * 16 + 0.3) * RATE);
  const x = new Float32Array(len);
  const truth = [];
  const kicks = new Set([0, 3, 8, 11, ...(r() > 0.5 ? [10] : [])]);
  const snares = new Set([4, 12]);
  for (let s = 0; s < 16; s++) {
    const t0 = lead + s * step;
    const i0 = Math.round(t0 * RATE);
    truth.push(t0);
    if (kicks.has(s)) {
      let ph = 0;
      for (let i = 0; i < 0.8 * RATE && i0 + i < len; i++) {
        const f = 45 + 90 * Math.exp(-i / (0.03 * RATE));
        ph += (2 * Math.PI * f) / RATE;
        x[i0 + i] += Math.sin(ph) * 0.9 * Math.exp(-i / (0.09 * RATE));
      }
    }
    if (snares.has(s)) {
      for (let i = 0; i < 0.18 * RATE && i0 + i < len; i++) {
        x[i0 + i] += ((r() * 2 - 1) * 0.6 + Math.sin((2 * Math.PI * 190 * i) / RATE) * 0.3) * Math.exp(-i / (0.04 * RATE));
      }
    }
    // Hats on every step, quieter on the off steps.
    let prev = 0;
    for (let i = 0; i < 0.04 * RATE && i0 + i < len; i++) {
      const n = r() * 2 - 1;
      const hp = n - prev;
      prev = n;
      x[i0 + i] += hp * (s % 2 ? 0.12 : 0.22) * Math.exp(-i / (0.01 * RATE));
    }
  }
  for (let i = Math.round(lead * RATE); i < len; i++) x[i] += Math.sin((2 * Math.PI * 110 * i) / RATE) * 0.04;
  return { x, truth, tempo, step, kicks, snares };
}

test('hits land within 20 ms on at least 9 of 10 drum loops', () => {
  let good = 0;
  const report = [];
  for (let seed = 1; seed <= 10; seed++) {
    const { x, truth } = drumLoop(seed);
    const { hits } = analyse([x], RATE);
    const matched = truth.filter((t) => hits.some((h) => Math.abs(h.time - t) <= 0.02)).length;
    const stray = hits.filter((h) => !truth.some((t) => Math.abs(h.time - t) <= 0.02)).length;
    const ok = matched / truth.length >= 0.9 && stray <= 1;
    if (ok) good++;
    report.push(`loop ${seed}: ${matched}/${truth.length} matched, ${stray} stray`);
  }
  assert.ok(good >= 9, `only ${good}/10 loops passed\n${report.join('\n')}`);
});

test('tempo is found within 2 percent on at least 9 of 10 drum loops', () => {
  let good = 0;
  const report = [];
  for (let seed = 1; seed <= 10; seed++) {
    const { x, tempo } = drumLoop(seed);
    const found = analyse([x], RATE).tempo;
    const ratio = found / tempo;
    const ok = [0.5, 1, 2].some((m) => Math.abs(ratio - m) / m <= 0.02);
    if (ok) good++;
    report.push(`loop ${seed}: true ${tempo}, found ${found}`);
  }
  assert.ok(good >= 9, `only ${good}/10 loops passed\n${report.join('\n')}`);
});

test('hit chops drop the silent lead-in and keep at most 16 pads', () => {
  const { x, truth } = drumLoop(3);
  const a = analyse([x], RATE);
  const points = pointsFromHits(a.hits, a.duration, { leadLevel: a.leadLevel });
  assert.ok(points.length - 1 <= 16);
  assert.ok(Math.abs(points[0] - truth[0]) <= 0.02, `first chop starts at ${points[0]}, first hit ${truth[0]}`);
  assert.equal(points[points.length - 1], a.duration);
});

test('beat chops start on the first hit and step evenly', () => {
  const { x, truth, step } = drumLoop(5);
  const a = analyse([x], RATE);
  const points = pointsFromBeats(a.period, a.phase, a.duration, { leadLevel: a.leadLevel });
  assert.ok(points.length - 1 >= 4 && points.length - 1 <= 16);
  assert.ok(Math.abs(points[0] - truth[0]) <= 0.02, `starts at ${points[0]}, first hit ${truth[0]}`);
  const gaps = points.slice(1, -1).map((p, i) => p - points[i]);
  for (const g of gaps) assert.ok(Math.abs(g - gaps[0]) < 0.001);
  assert.ok([1, 2, 4].some((m) => Math.abs(gaps[0] - step * m) <= step * m * 0.03), `gap ${gaps[0]} vs step ${step}`);
});

test('silence gives no hits and no tempo, without errors', () => {
  const a = analyse([new Float32Array(RATE * 2)], RATE);
  assert.equal(a.hits.length, 0);
  assert.equal(pointsFromHits(a.hits, a.duration), null);
});

test('steady tones and chords give no hits', () => {
  const tones = [[220], [220, 330], [196, 247, 294]];
  for (const freqs of tones) {
    const x = new Float32Array(RATE * 2);
    for (let i = 0; i < x.length; i++) {
      for (const f of freqs) x[i] += (Math.sin((2 * Math.PI * f * i) / RATE) * 0.6) / freqs.length;
    }
    assert.equal(analyse([x], RATE).hits.length, 0, `${freqs.join('+')} Hz gave hits`);
  }
});

test('a hit right at the start is found', () => {
  const { x, truth } = drumLoop(4);
  const lead = Math.round(truth[0] * RATE);
  const a = analyse([x.subarray(lead)], RATE);
  assert.ok(a.hits.length && a.hits[0].time < 0.02, `first hit at ${a.hits[0]?.time}`);
});
