// Time-stretch, seamless loops, chop descriptions and flip plans. Node only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stretch, loopable } from '../../js/audio/stretch.js';
import { roughPitch, describeChops } from '../../js/audio/features.js';
import { cleanPlan, randomPlan, FLIP_STEPS } from '../../js/flip.js';
import { encodeProject, decodeProject } from '../../js/share.js';
import { makeZip } from '../../js/audio/zip.js';

const SR = 44100;
const sine = (hz, seconds, level = 0.5) => Float32Array.from({ length: Math.round(SR * seconds) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SR) * level);
const rms = (x, a = 0, b = x.length) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));

test('stretching changes length, not pitch or level', () => {
  for (const factor of [0.5, 0.75, 1.3, 2]) {
    const [y] = stretch([sine(220, 1)], factor);
    assert.equal(y.length, Math.round(SR * factor));
    assert.ok(Math.abs(roughPitch(y, SR) - 220) < 3, `pitch at x${factor}: ${roughPitch(y, SR)}`);
    assert.ok(Math.abs(rms(y, 4000, y.length - 4000) / rms(sine(220, 1)) - 1) < 0.08, `level at x${factor}`);
  }
});

test('stretching keeps the first hit sharp and copes with tiny chops', () => {
  const x = new Float32Array(SR / 2);
  for (let i = 0; i < 2000; i++) x[i] = Math.sin(i * 0.2) * Math.exp(-i / 400);
  const [y] = stretch([x], 1.5);
  assert.ok(rms(y, 0, 300) > rms(x, 0, 300) * 0.9);
  for (const n of [1, 10, 300, 900]) {
    const [z] = stretch([sine(300, n / SR)], 1.7);
    assert.ok(z.every(Number.isFinite));
  }
});

test('a loop has no jump at its seam', () => {
  const x = sine(217, 0.4);
  const { channels: [y], from } = loopable([x], 1300);
  const seam = Math.abs(y[from] - y[y.length - 1]);
  assert.ok(seam < 0.05, `jump ${seam}`);
  assert.deepEqual([...y.subarray(0, 100)], [...x.subarray(0, 100)]);
});

const fakeBuffer = (x) => ({ numberOfChannels: 1, sampleRate: SR, length: x.length, getChannelData: () => x });

test('chops are described by loudness, brightness and kind', () => {
  const x = new Float32Array(SR);
  x.set(sine(110, 0.5, 0.8), 0);
  for (let i = 0; i < SR / 2; i++) x[SR / 2 + i] = (Math.random() - 0.5) * Math.exp(-i / 1500);
  const [low, hiss] = describeChops(fakeBuffer(x), [{ start: 0, end: 0.5 }, { start: 0.5, end: 1 }]);
  assert.equal(low.kind, 'held');
  assert.equal(hiss.kind, 'hit');
  assert.ok(hiss.bright > low.bright + 3);
  assert.ok(low.loud > hiss.loud);
  assert.ok(Math.abs(low.pitch - 110) < 3);
});

test('a broken plan is refused and a wild one is clamped', () => {
  for (const bad of [null, 'x', {}, { pattern: 'no' }, { pattern: [[0, 99, 0], [1, 1, 0]] }]) assert.equal(cleanPlan(bad, 8, 92), null);
  const p = cleanPlan({
    name: '<b>Night</b> drive', tempo: 9000, swing: -4,
    pads: [{ chop: 1, pitch: 99, speed: 'fast', filter: -9, volume: 0 }, { chop: 70 }],
    pattern: [[0, 1, 0], [4, 2, 0], [8, 3, 7], [12, 1, 1], [12, 2, 1], [999, 1, 0], ['0', 1, 0]],
    moves: [{ type: 'constructor', step: 0 }, { type: 'tape', step: 30 }],
  }, 4, 92);
  assert.equal(p.tempo, 180);
  assert.equal(p.swing, 0);
  assert.equal(p.pattern.length, 4);
  assert.equal(p.pads.size, 1);
  assert.equal(p.pads.get(0).pitch, 12);
  assert.equal(p.pads.get(0).speed, 1);
  assert.equal(p.name, 'bNightb drive');
  assert.deepEqual(p.moves, [{ type: 'tape', step: 30, len: 2 }]);
});

test('random flips are always playable and differ', () => {
  const chops = Array.from({ length: 16 }, (_, i) => ({ ms: 300, loud: i % 10, bright: 3, kind: 'hit', pitch: 0 }));
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const n = 1 + (i % 16);
    const p = randomPlan({ mood: ['', 'dreamy late night', 'angry drill', 'happy summer'][i % 4], chops: chops.slice(0, n), songTempo: 92 });
    assert.ok(p, 'has a plan');
    assert.ok(p.pattern.some((x) => x.step === 0));
    assert.ok(p.pattern.every((x) => x.pad < n && x.step < FLIP_STEPS));
    seen.add(JSON.stringify(p.pattern));
  }
  assert.ok(seen.size > 200);
});

test('a project code survives the round trip and rubbish does not', async () => {
  const project = { v: 2, sounds: [{ id: 'a', name: 'Caf\u00e9 loop' }], song: { tempo: 100 } };
  const code = await encodeProject(project);
  assert.match(code, /^FLIPLAB1:[pz][\w-]+$/);
  assert.deepEqual(await decodeProject(` ${code.slice(0, 40)}\n${code.slice(40)} `), project);
  for (const bad of ['', 'hello', 'FLIPLAB1:', 'FLIPLAB1:zAAAA', 'FLIPLAB1:p!!!', code.slice(0, -12)]) assert.equal(await decodeProject(bad), null);
});

test('the zip has valid headers and the data inside', async () => {
  const data = new TextEncoder().encode('hello wav');
  const bytes = new Uint8Array(await makeZip([{ name: 'a.wav', data }]).arrayBuffer());
  const v = new DataView(bytes.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50);
  assert.equal(v.getUint32(14, true), (await import('node:zlib')).crc32(data));
  const end = bytes.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  assert.equal(v.getUint32(v.getUint32(end + 16, true), true), 0x02014b50);
  assert.equal(new TextDecoder().decode(bytes.subarray(35, 44)), 'hello wav');
});
