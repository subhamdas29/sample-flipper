// Drum synths, starter pack, beats, effect chains and described effects. Node only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDrum, VOICES } from '../../js/audio/drums.js';
import { HITS, KITS, BEATS } from '../../js/drumkit.js';
import { freshDrums, cleanDrums, useBeat, useHit, hitOf, drumStep, hasDrums } from '../../js/drums.js';
import { PACK, renderPack } from '../../js/audio/pack.js';
import { INSTRUMENTS, renderNote, midiHz } from '../../js/audio/synths.js';
import { EFFECTS, CHAINS, MAX_FX, cleanChain, chainFrom, chainTail } from '../../js/effects.js';
import { cleanPlugin, pluginFromWords, pluginPrompt } from '../../js/plugin.js';
import { migrateV1, Project, sanitizePad } from '../../js/state.js';

const SR = 44100;
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** Strength of one frequency in a sound. */
const strength = (x, hz) => {
  let re = 0;
  let im = 0;
  x.forEach((v, i) => {
    re += v * Math.cos((2 * Math.PI * hz * i) / SR);
    im += v * Math.sin((2 * Math.PI * hz * i) / SR);
  });
  return Math.hypot(re, im) / x.length;
};

test('every drum is loud, finite and silent at both edges, whatever its knobs', () => {
  for (const voice of Object.keys(VOICES)) {
    for (const s of [{}, { pitch: -24, length: 1, tone: 1, punch: 1 }, { pitch: 24, length: 0, tone: 0, punch: 0 }]) {
      const x = renderDrum(voice, s, SR);
      assert.ok(x.every(Number.isFinite), voice);
      assert.ok(peak(x) > 0.85 && peak(x) <= 0.93, `${voice} ${peak(x)}`);
      assert.ok(Math.abs(x[x.length - 1]) < 0.001, `${voice} end`);
      assert.ok(x.length < SR * 6, `${voice} ${x.length}`);
    }
  }
});

test('the starter pack is complete, named once each, and every sound plays', () => {
  assert.ok(PACK.length >= 60);
  assert.equal(new Set(PACK.map((p) => p.key)).size, PACK.length);
  assert.equal(new Set(PACK.map((p) => p.name)).size, PACK.length);
  for (const p of PACK) {
    const x = renderPack(p.key);
    assert.ok(peak(x) > 0.2 && peak(x) <= 0.951, p.key);
    if (p.tempo) assert.equal(x.length, Math.round((60 / p.tempo / 4) * SR * 32), p.key);
  }
  assert.equal(renderPack('hit-nothing'), null);
  assert.equal(renderPack('__proto__'), null);
});

test('instruments play the note they are asked for', () => {
  for (const name of Object.keys(INSTRUMENTS)) {
    for (const midi of [45, 60]) {
      const x = renderNote(name, midi, 0.5);
      const hz = midiHz(midi);
      // Stronger at the note than a step to either side.
      const at = strength(x, hz);
      assert.ok(at > 2 * strength(x, hz * 2 ** (1 / 12)) && at > 2 * strength(x, hz / 2 ** (1 / 12)), `${name} ${midi}`);
      assert.ok(Math.abs(x[x.length - 1]) < 1e-6);
    }
  }
});

test('beats fit their kits, and a row knows which starter hit it is', () => {
  for (const [name, b] of Object.entries(BEATS)) {
    assert.equal(b.rows.length, 8, name);
    assert.ok(b.rows.every((r) => r === '' || r.length === 32), name);
    const d = freshDrums();
    assert.equal(hasDrums(d), false);
    useBeat(d, name);
    assert.ok(hasDrums(d));
    d.rows.forEach((r, i) => assert.equal(hitOf(r).id, KITS[b.kit][i]));
    assert.deepEqual(cleanDrums(JSON.parse(JSON.stringify(d))), d);
  }
  const d = freshDrums();
  useHit(d.rows[0], HITS[3].id);
  d.rows[0].tone = 0.99;
  assert.equal(hitOf(d.rows[0]), null);
});

test('drums loop under the song and skip the bars they are told to', () => {
  const d = freshDrums();
  d.bars = 2;
  d.skip = [1];
  assert.equal(drumStep(d, 5), 5);
  assert.equal(drumStep(d, 20), -1);
  assert.equal(drumStep(d, 32 + 17), 17);
});

test('odd drums and chains are made safe', () => {
  const d = cleanDrums({ bars: 3, skip: [1, 'x', 99], rows: [{ voice: 'constructor', name: '<b>', pitch: 999, steps: { 0: { v: 9, roll: 99, pitch: NaN }, 700: { v: 1 } }, chop: { sound: '"><img', pad: 1 } }] });
  assert.equal(d.bars, 1);
  assert.deepEqual(d.skip, [1]);
  assert.equal(d.rows.length, 8);
  assert.equal(d.rows[0].voice, 'kick');
  assert.equal(d.rows[0].chop, null);
  assert.deepEqual(d.rows[0].steps, { 0: { v: 1, roll: 1, pitch: 0, nudge: 0, slide: false } });
  const chain = cleanChain([{ id: '"x', type: 'reverb', p: { room: 77, size: -4, mix: 'loud' } }, { type: 'toString' }, null, ...Array(20).fill({ id: 'a', type: 'eq' })]);
  assert.equal(chain.length, MAX_FX);
  assert.equal(new Set(chain.map((f) => f.id)).size, MAX_FX);
  assert.deepEqual(chain[0].p, { room: 2, size: 0, tone: 55, mix: 30 });
  assert.deepEqual(cleanChain('no'), []);
});

test('presets and ready-made chains only use knobs that exist', () => {
  const known = (type, p) => Object.keys(p).every((k) => EFFECTS[type].params.some((d) => d.key === k));
  for (const [type, e] of Object.entries(EFFECTS)) for (const [n, p] of Object.entries(e.presets)) assert.ok(known(type, p), `${type} ${n}`);
  for (const [n, list] of Object.entries(CHAINS)) for (const [type, p] of list) assert.ok(EFFECTS[type] && known(type, p), n);
  assert.ok(chainTail(chainFrom(CHAINS.Space), 90) > 3);
  assert.equal(chainTail([], 90), 0);
});

test('described effects are checked, and words find a chain without Claude', () => {
  assert.equal(cleanPlugin({ name: 'x', chain: [{ type: 'laser' }] }), null);
  assert.equal(cleanPlugin(null), null);
  const made = cleanPlugin({ name: '<b>Wet</b> cave', chain: Array(9).fill({ type: 'delay', p: { mix: 900 } }) });
  assert.equal(made.name, 'bWetb cave');
  assert.equal(made.chain.length, 5);
  assert.equal(made.chain[0].p.mix, 100);
  assert.equal(pluginFromWords('an old radio').name, 'Radio');
  assert.equal(pluginFromWords('deep under the sea').name, 'Under water');
  for (let i = 0; i < 50; i++) {
    const { chain } = pluginFromWords('zzz');
    assert.deepEqual(cleanChain(chain), chain); // always within limits
  }
  assert.match(pluginPrompt('say "hi"', 'the mix'), /\\"hi\\"/);
});

test('saves from before drums and effects still open', () => {
  const p = new Project();
  const v1 = migrateV1({ points: [0, 1], slices: 4, pads: [{ pitch: 3 }] }, 's1', 'Old');
  assert.ok(p.restore(v1, new Map([['s1', 1]])));
  assert.equal(p.drums.rows.length, 8);
  assert.deepEqual(p.song.fx, []);
  assert.deepEqual(sanitizePad({ layers: [{ sound: 's1', pad: 2, volume: 7 }, { sound: '<', pad: 1 }] }).layers, [{ sound: 's1', pad: 2, volume: 1 }]);
});
