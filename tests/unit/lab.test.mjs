// The sound lab tools, measured on made-up sounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runLab, lineUp } from '../../js/audio/lab.js';
import { LAB_TOOLS, SCRATCHES, cleanLab } from '../../js/lab.js';

const SR = 44100;
const make = (seconds, fn) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => fn(i / SR, i));
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const saw = (hz) => (t) => ((t * hz) % 1) * 1.2 - 0.6;
const run = (key, channels, params = {}, more = {}) => runLab(key, { channels, sampleRate: SR, params: cleanLab(key, params), ...more });
const rms = (x, a = 0, b = x.length) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const jump = (x) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : 0), 0);
/** Strength of one pitch. */
const at = (x, hz) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
    re += x[i] * w * Math.cos((2 * Math.PI * hz * i) / SR);
    im += x[i] * w * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return Math.hypot(re, im) / x.length;
};

test('every tool gives finite sound at a sensible level, even from awkward input', () => {
  const inputs = { saw: make(1, saw(220)), noise: make(0.6, noise), tiny: make(0.01, saw(500)), silence: new Float32Array(20000) };
  for (const key of Object.keys(LAB_TOOLS)) {
    for (const [name, x] of Object.entries(inputs)) {
      const kinds = LAB_TOOLS[key].pick ? LAB_TOOLS[key].pick.options.map(([k]) => ({ kind: k })) : [{}];
      for (const p of kinds) {
        const { channels } = run(key, [x], p, { path: [[0, 0], [0.5, 0.3], [1, 0]] });
        assert.equal(channels.length, 2);
        for (const c of channels) {
          assert.ok(c.length > 0 && c.every(Number.isFinite), `${key} ${name} ${p.kind || ''}`);
          assert.ok(peak(c) <= 1, `${key} ${name} peak ${peak(c)}`);
        }
        if (name === 'saw' && key !== 'takeaway') assert.ok(peak(channels[0]) > 0.4, `${key} ${p.kind || ''} is audible`);
      }
    }
  }
});

test('the same settings give the same sound, and lengths are as asked', () => {
  const x = make(1, saw(200));
  for (const key of ['cloud', 'tone', 'sweep']) {
    const a = run(key, [x], { seconds: 3 }).channels[0];
    assert.equal(a.length, 3 * SR);
    assert.deepEqual(a, run(key, [x], { seconds: 3 }).channels[0]);
  }
});

test('a cloud keeps the pitch, or moves it by the steps asked', () => {
  const x = make(2, (t) => Math.sin(2 * Math.PI * 300 * t) * 0.5);
  const same = run('cloud', [x], { scatter: 0 }).channels[0];
  assert.ok(at(same, 300) > at(same, 600) * 10);
  const up = run('cloud', [x], { scatter: 0, pitch: 12 }).channels[0];
  assert.ok(at(up, 600) > at(up, 300) * 10);
});

test('a tiny loop becomes a tone set by its size, without clicks', () => {
  const x = make(1, noise);
  const y = run('tone', [x], { size: 10, move: 0 }).channels[0];
  // 10 ms loops: energy only at multiples of 100.
  const on = [100, 200, 300, 400, 500].reduce((s, f) => s + at(y, f), 0);
  const off = [150, 250, 350, 450, 550].reduce((s, f) => s + at(y, f), 0);
  assert.ok(on > off * 10, `${on} ${off}`);
  const smooth = run('tone', [make(1, (t) => Math.sin(2 * Math.PI * 83 * t) * 0.5)], { size: 40, move: 0 }).channels[0];
  assert.ok(jump(smooth) < 0.06, String(jump(smooth)));
});

test('a wave sweep is in tune whatever it is made from', () => {
  for (const hz of [97, 220, 415]) {
    for (const pitch of [0, 7]) {
      const y = run('sweep', [make(1, saw(hz))], { pitch }).channels[0];
      const want = 130.8128 * 2 ** (pitch / 12);
      assert.ok(at(y, want) > at(y, want * 2 ** (1 / 12)) * 8, `${hz} ${pitch}`);
    }
  }
});

test('the talking synth follows the shape of the first sound', () => {
  const x = make(1.2, (t) => (t % 0.4 < 0.2 ? noise() * 0.5 : 0));
  for (const second of [null, [make(0.5, saw(150))]]) {
    const y = run('robot', [x], {}, { second }).channels[0];
    assert.ok(rms(y, 0.45 * SR, 0.58 * SR) > rms(y, 0.72 * SR, 0.79 * SR) * 10);
  }
});

test('take away removes a shifted, quieter, even upside-down copy and leaves the rest', () => {
  const band = make(4, (t) => noise() * 0.3 * Math.exp(-(t % 0.5) * 6));
  const voice = make(4, (t) => (t > 1 && t < 3 ? Math.sin(2 * Math.PI * 440 * t) * 0.2 : 0));
  for (const [shift, gain] of [[0, 1], [3001, 0.6], [-1234, -0.8]]) {
    const mix = band.map((v, i) => (band[i + shift] || 0) + voice[i]);
    const other = band.map((v) => v * gain);
    assert.equal(lineUp(mix, other, SR).lag, shift);
    const { channels: [y], note } = run('takeaway', [mix], {}, { second: [other] });
    assert.equal(note, '');
    const quiet = rms(y, 0.2 * SR, 0.9 * SR);
    const sung = rms(y, 1.2 * SR, 2.8 * SR);
    assert.ok(sung > quiet * 15, `${shift}: ${sung} ${quiet}`);
  }
  assert.match(run('takeaway', [band], {}, { second: [band] }).note, /nothing is left/);
  assert.match(run('takeaway', [band], {}, { second: [make(4, saw(333))] }).note, /little in common/);
  assert.match(run('takeaway', [band, band]).note, /both ears/);
  const side = make(1, saw(300));
  const mid = make(1, (t) => Math.sin(2 * Math.PI * 500 * t) * 0.3);
  const y = run('takeaway', [mid.map((v, i) => v + side[i] * 0.3), mid.map((v, i) => v - side[i] * 0.3)]).channels[0];
  assert.ok(at(y, 300) > at(y, 500) * 20);
});

test('found sounds turn into drums with the right weight', () => {
  const knock = make(1, (t) => (t > 0.3 ? noise() * 0.4 * Math.exp(-(t - 0.3) * 40) : noise() * 0.002));
  const low = (x) => at(x, 50) + at(x, 60) + at(x, 80);
  const kick = run('found', [knock], { kind: 'kick' }).channels[0];
  const hat = run('found', [knock], { kind: 'hat' }).channels[0];
  assert.ok(low(kick) > low(hat) * 50);
  assert.ok(rms(kick, 0, 2205) > 0.2, 'starts right away');
  const short = run('found', [knock], { kind: 'snare', length: 0 }).channels[0];
  const long = run('found', [knock], { kind: 'snare', length: 100 }).channels[0];
  assert.ok(long.length > short.length * 3);
  const clean = run('found', [knock], { kind: 'clean' }).channels[0];
  assert.ok(clean.length < knock.length * 0.6, 'silence trimmed');
});

test('a scratch plays forwards and backwards, and a still record is silent', () => {
  const x = make(2, (t) => Math.sin(2 * Math.PI * 200 * t) * 0.5);
  const y = runLab('scratch', { channels: [x], sampleRate: SR, params: {}, path: [[0, 0], [0.5, 1], [1, 1], [1.5, 0]] }).channels[0];
  assert.ok(at(y.subarray(0.1 * SR, 0.4 * SR), 400) > at(y.subarray(0.1 * SR, 0.4 * SR), 200) * 10, 'twice as fast is higher');
  assert.ok(rms(y, 0.75 * SR, 0.95 * SR) < 0.002);
  assert.ok(rms(y, 1.1 * SR, 1.4 * SR) > 0.2);
  for (const s of Object.values(SCRATCHES)) assert.ok(s.path[0][0] === 0 && s.path.at(-1)[0] === 1);
});

test('settings are kept inside their range', () => {
  assert.deepEqual(cleanLab('tone', { at: -5, size: 9999, move: 'x', other: 1 }), { at: 0, size: 150, move: 10, seconds: 2 });
  assert.equal(cleanLab('found', { kind: 'laser' }).kind, 'kick');
  assert.equal(cleanLab('nope'), null);
});

test('long sounds finish in reasonable time', () => {
  const x = make(20, noise);
  for (const [key, second] of [['robot', null], ['takeaway', [x.slice(500)]]]) {
    const t = performance.now();
    run(key, [x], {}, { second });
    const took = performance.now() - t;
    console.log(`${key}: 20 s of sound in ${Math.round(took)} ms`);
    assert.ok(took < 12000);
  }
});
