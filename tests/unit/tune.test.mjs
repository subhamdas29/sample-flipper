// The melody part: moods, stacks, matching a sample, writing tunes. Node only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOODS, LINES, TOP, freshTune, cleanTune, setMood, setLock, setTuneBars, repeatFirstBar, heightOf, placeOf, fits, makeNote,
  stacksOf, stackHeights, randomLines, cleanLines, tunePrompt, tuneStep, homeOf, feelOf, tuneLength,
} from '../../js/tune.js';
import { guessNotes } from '../../js/audio/key.js';
import { renderNote } from '../../js/audio/synths.js';
import { renderDrum } from '../../js/audio/drums.js';

const seeded = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

test('changing the mood and back leaves a tune as it was', () => {
  for (const from of Object.keys(MOODS)) {
    for (const to of Object.keys(MOODS)) {
      const t = freshTune();
      setMood(t, from);
      t.parts[0].notes = Array.from({ length: 15 }, (_, d) => makeNote(heightOf(from, d), d, 1));
      const before = t.parts[0].notes.map((x) => x.n);
      setMood(t, to);
      assert.ok(t.parts[0].notes.every((x) => fits(to, x.n)), `${from} ${to}`);
      setMood(t, from);
      assert.deepEqual(t.parts[0].notes.map((x) => x.n), before, `${from} ${to}`);
    }
  }
});

test('only fitting notes are kept when the lock goes on', () => {
  const t = freshTune();
  setLock(t, false);
  t.parts[0].notes = [makeNote(1, 0, 2), makeNote(0, 0, 2), makeNote(6, 4, 2), makeNote(24, 5, 1)];
  setLock(t, true);
  assert.ok(t.parts[0].notes.every((x) => fits('happy', x.n) && x.n <= TOP));
  assert.equal(t.parts[0].notes.length, 3); // two landed on one spot
});

test('stacks have seven plain names and fit their mood', () => {
  assert.deepEqual(stacksOf('happy').map((s) => s.name), ['1 Bright', '2 Sad', '3 Sad', '4 Bright', '5 Bright', '6 Sad', '7 Tense']);
  for (const mood of Object.keys(MOODS)) {
    for (const { d } of stacksOf(mood)) for (const n of stackHeights(mood, d, true)) assert.ok(fits(mood, n) && n <= TOP);
  }
});

test('home notes stay within a playable range', () => {
  for (let root = 0; root < 12; root++) {
    LINES.forEach((l, i) => {
      const home = homeOf({ root }, i);
      assert.equal(home % 12, root);
      assert.ok(home >= l.base && home < l.base + 12);
    });
  }
});

test('odd tunes are made safe, and good ones pass unchanged', () => {
  const t = freshTune();
  randomLines(t, seeded(3)).forEach((notes, i) => (t.parts[i].notes = notes));
  assert.deepEqual(cleanTune(JSON.parse(JSON.stringify(t))), t);
  const odd = cleanTune({ bars: 7, root: -1, mood: 'constructor', feel: 'x', parts: [{ instrument: 'toString', chop: { sound: '"<', pad: 0 }, notes: [{ id: '<img>', n: 99, s: 0 }, { id: '"', n: 4, s: 31, len: 50, v: 9 }, null] }] });
  assert.equal(odd.bars, 2);
  assert.equal(odd.root, 11);
  assert.equal(odd.mood, 'happy');
  assert.equal(odd.parts[0].instrument, 'bell');
  assert.equal(odd.parts[0].chop, null);
  assert.equal(odd.parts[0].notes.length, 1);
  assert.match(odd.parts[0].notes[0].id, /^n/);
  assert.deepEqual([odd.parts[0].notes[0].len, odd.parts[0].notes[0].v], [1, 1]);
});

test('random tunes always fit, stay inside the loop and use all three lines', () => {
  for (let i = 0; i < 300; i++) {
    const t = freshTune();
    t.mood = Object.keys(MOODS)[i % 6];
    t.bars = [1, 2, 4][i % 3];
    for (const notes of randomLines(t, seeded(i + 1))) {
      assert.ok(notes.length);
      for (const x of notes) assert.ok(fits(t.mood, x.n) && x.n >= 0 && x.n <= TOP && x.s >= 0 && x.s + x.len <= tuneLength(t), `${i} ${JSON.stringify(x)}`);
    }
  }
});

test('answers from Claude are checked line by line', () => {
  const t = freshTune();
  const good = { melody: [[0, 4, 7, 0.9], [4, 99, 99], ['x', 1, 1], [40, 2, 3]], stacks: [[0, 16, 0]], bass: [[0, 4, 0]] };
  const [melody, stacks, bass] = cleanLines(good, t);
  assert.deepEqual(melody.map((x) => [x.s, x.len, x.n]), [[0, 4, 12], [4, 28, 24]]);
  assert.deepEqual(stacks.map((x) => x.n), [0, 4, 7]);
  assert.equal(bass.length, 1);
  assert.equal(cleanLines({ melody: [] }, t), null);
  assert.equal(cleanLines(null, t), null);
  assert.deepEqual(cleanLines({ bass: [[0, 4, 0]] }, t, 2).map((l) => l?.length ?? null), [null, null, 1]);
  assert.match(tunePrompt(t, 92, 'a "sad" one'), /\\"sad\\"/);
});

test('bars can be shortened, repeated and skipped, and feel is always the same', () => {
  const t = freshTune();
  t.parts[0].notes = [makeNote(0, 0, 4), makeNote(4, 12, 10), makeNote(7, 20, 2)];
  repeatFirstBar(t, 0);
  assert.deepEqual(t.parts[0].notes.map((x) => [x.s, x.len]), [[0, 4], [12, 10], [16, 4], [28, 4]]);
  setTuneBars(t, 1);
  assert.deepEqual(t.parts[0].notes.map((x) => [x.s, x.len]), [[0, 4], [12, 4]]);
  t.skip = [2];
  assert.equal(tuneStep(t, 33), -1);
  assert.equal(tuneStep(t, 17), 1);
  assert.deepEqual(feelOf(t, 0, t.parts[0].notes[0]), feelOf(t, 0, { ...t.parts[0].notes[0] }));
  assert.equal(placeOf('happy', 12), 7);
});

test('the notes of a sample are guessed, also under drums, and drums alone give nothing', () => {
  const SR = 44100;
  let right = 0;
  let total = 0;
  const add = (out, x, at, k) => x.forEach((v, i) => at + i < out.length && (out[at + i] += v * k));
  const hits = ['kick', 'hat', 'snare', 'hat'].map((v) => renderDrum(v, {}, SR));
  for (const mood of ['happy', 'sad']) {
    for (let root = 0; root < 12; root += 1) {
      const t = freshTune();
      t.mood = mood;
      t.root = root;
      const out = new Float32Array(SR * 4);
      randomLines(t, seeded(root * 7 + 5)).forEach((notes, i) => {
        for (const x of notes) add(out, renderNote(['pluck', 'keys', 'bass'][i], homeOf(t, i) + x.n, x.len / 8), Math.round((x.s * SR) / 8), 0.5);
      });
      if (root % 2) for (let b = 0; b < 8; b++) add(out, hits[b % 4], (b * SR) / 2, 0.4);
      const g = guessNotes(out, SR);
      total++;
      // The same seven notes count as right, whichever of them is called home.
      const set = (r, m) => MOODS[m].steps.map((n) => (n + r) % 12).sort().join();
      if (g && set(g.root, g.mood) === set(root, mood)) right++;
    }
  }
  assert.ok(right / total >= 0.75, `${right} of ${total}`);
  const beat = new Float32Array(SR * 4);
  for (let b = 0; b < 16; b++) add(beat, renderDrum(['hat', 'shaker', 'snare', 'clap'][b % 4], {}, SR), (b * SR) / 4, 0.5);
  assert.equal(guessNotes(beat, SR), null);
  assert.equal(guessNotes(new Float32Array(SR), SR), null);
});
