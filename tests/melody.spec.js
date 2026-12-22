// Stage 3: the melody grid, moods, stacks, matching a sample, and written tunes.
import { test, expect } from '@playwright/test';
import { open, reopen, fakeViewer } from './helpers.js';

const melody = (page) => page.locator('.view-tab[data-view="melody"]').click();
const tune = (page) => page.evaluate(() => window.__app.project.tune);
const notes = async (page, line = 0) => (await tune(page)).parts[line].notes.map((x) => [x.n, x.s, x.len]);

/** The middle of a spot on the grid. Row 0 is the top. */
async function spot(page, row, step) {
  await page.locator('#roll-scroll').scrollIntoViewIfNeeded();
  return page.evaluate(([r, s]) => {
    const { stepW } = window.__app.roll;
    const area = document.getElementById('roll-area');
    document.getElementById('roll-scroll').scrollLeft = Math.max(0, (s - 4) * stepW);
    const box = area.getBoundingClientRect();
    if (box.top + r * 30 < 60 || box.top + r * 30 + 30 > innerHeight) window.scrollBy(0, box.top + r * 30 - innerHeight / 2);
    const b = area.getBoundingClientRect();
    return { x: b.left + (s + 0.5) * stepW, y: b.top + r * 30 + 15, w: stepW };
  }, [row, step]);
}
const tap = async (page, row, step) => {
  const p = await spot(page, row, step);
  await page.mouse.click(p.x, p.y);
};

test('notes are added, moved, stretched, erased and remembered', async ({ page }) => {
  const errors = await open(page);
  await melody(page);
  await tap(page, 7, 2); // the middle home row
  expect(await notes(page)).toEqual([[12, 2, 2]]);
  await tap(page, 7, 3); // on the note: picks it, adds nothing
  expect(await notes(page)).toHaveLength(1);

  let p = await spot(page, 7, 2);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + p.w * 2, p.y - 60, { steps: 6 });
  await page.mouse.up();
  expect(await notes(page)).toEqual([[16, 4, 2]]); // two rows up is the fifth fitting note

  p = await spot(page, 5, 5);
  await page.mouse.move(p.x + p.w / 2 - 5, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + p.w / 2 - 5 + p.w * 3, p.y, { steps: 6 });
  await page.mouse.up();
  expect(await notes(page)).toEqual([[16, 4, 5]]);

  await page.locator('.note-box').press('ArrowLeft');
  await page.locator('.note-box').press('Shift+ArrowLeft');
  await page.locator('.note-box').press('ArrowDown');
  expect(await notes(page)).toEqual([[14, 3, 4]]);
  await page.locator('#note-add').click();
  expect(await notes(page)).toEqual([[14, 3, 4], [14, 7, 4]]);
  await page.locator('#note-v').fill('30');
  await reopen(page);
  expect((await tune(page)).parts[0].notes[1].v).toBe(0.3);

  await melody(page);
  await page.locator('#tune-erase').click();
  await tap(page, 6, 4);
  expect(await notes(page)).toEqual([[14, 7, 4]]);
  await page.locator('#undo').click();
  expect(await notes(page)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('the mood moves notes, and other notes appear when the lock is off', async ({ page }) => {
  await open(page);
  await melody(page);
  await tap(page, 5, 0);
  await page.locator('#tune-mood').selectOption('sad');
  expect(await notes(page)).toEqual([[15, 0, 2]]);
  await expect(page.locator('#roll-keys button')).toHaveCount(15);
  await page.locator('#tune-lock').uncheck();
  await expect(page.locator('#roll-keys button')).toHaveCount(25);
  await tap(page, 8, 6);
  expect((await notes(page))[1][0]).toBe(16);
  await page.locator('#tune-lock').check();
  expect((await notes(page)).map((x) => x[0])).toEqual([15, 15]);
  await page.locator('#tune-higher').click();
  await page.locator('#tune-higher').click();
  await page.locator('#tune-lower').click();
  await expect(page.locator('#tune-shift')).toHaveText('+1');
});

test('a tap in the Stacks line places a whole stack', async ({ page }) => {
  await open(page);
  await melody(page);
  await page.locator('[data-line="1"]').click();
  await page.locator('[data-stack="5"]').click();
  await expect(page.locator('[data-stack="5"]')).toHaveText('6 Sad');
  await tap(page, 3, 4);
  expect(await notes(page, 1)).toEqual([[9, 4, 8], [12, 4, 8], [16, 4, 8]]);
  await page.locator('[data-stack="-1"]').click();
  await tap(page, 0, 0);
  expect(await notes(page, 1)).toHaveLength(4);
  await page.locator('#tune-repeat').click();
  expect(await notes(page, 1)).toHaveLength(8);
});

test('the melody plays by itself and under the song, at the right pitch, live and in exports', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const { project, renderSong } = window.__app;
    project.song.tracks.forEach((t) => (t.clips = []));
    project.setTempo(60);
    const note = (n, s, len) => ({ id: `t${n}-${s}`, n, s, len, v: 1 });
    project.editTune((t) => {
      t.feel = 0;
      t.bars = 1;
      t.parts[0].instrument = 'pluck';
      t.parts[0].notes = [note(12, 0, 4), note(24, 8, 4)];
    });
    const mix = await renderSong({ tail: false });
    const d = mix.getChannelData(0);
    const strength = (hz, from) => {
      let re = 0;
      let im = 0;
      for (let i = 0; i < 22050; i++) {
        const v = d[Math.round(from * 44100) + i];
        re += v * Math.cos((2 * Math.PI * hz * i) / 44100);
        im += v * Math.sin((2 * Math.PI * hz * i) / 44100);
      }
      return Math.hypot(re, im);
    };
    const home = 440 * 2 ** ((60 + 12 - 69) / 12);
    const rms = (a, b) => Math.sqrt(d.subarray(a * 44100, b * 44100).reduce((s, v) => s + v * v, 0) / ((b - a) * 44100));
    project.editTune((t) => (t.skip = [1]));
    const skipped = (await renderSong({ tail: false })).getChannelData(0).subarray(4.4 * 44100, 7.9 * 44100).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    return {
      first: strength(home, 0.1) / strength(home * 2 ** (1 / 12), 0.1), second: strength(home * 2, 2.1) / strength(home * 2 ** (13 / 12), 2.1),
      gap: rms(1.5, 1.9), on: rms(0.1, 0.5), skipped,
    };
  });
  expect(r.first).toBeGreaterThan(3);
  expect(r.second).toBeGreaterThan(3);
  expect(r.on).toBeGreaterThan(0.01);
  expect(r.gap).toBeLessThan(r.on / 20);
  expect(r.skipped).toBeLessThan(0.001);

  await melody(page);
  await page.locator('#tune-play').click();
  await expect(page.locator('#tune-play')).toHaveText('Stop melody');
  await expect(page.locator('#roll-now')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__app.player.scheduled)).toBeGreaterThan(0);
  await page.locator('#tune-play').click();
  await expect(page.locator('#roll-now')).toBeHidden();
});

test('a line can play your own chop, higher and lower', async ({ page }) => {
  await open(page);
  await melody(page);
  await page.locator('#tune-sound').selectOption('demo-bass|0');
  const r = await page.evaluate(async () => {
    const { project, renderSong } = window.__app;
    project.song.tracks.forEach((t) => (t.clips = []));
    project.setBars(1);
    const loud = async (n) => {
      project.editTune((t) => (t.parts[0].notes = [{ id: 'a', n, s: 0, len: 8, v: 1 }]));
      const d = (await renderSong({ tail: false })).getChannelData(0);
      let crossings = 0;
      for (let i = 1; i < 11025; i++) if (d[i - 1] < 0 && d[i] >= 0) crossings++;
      return { peak: d.reduce((m, v) => Math.max(m, Math.abs(v)), 0), crossings };
    };
    return { home: await loud(12), up: await loud(24) };
  });
  expect(r.home.peak).toBeGreaterThan(0.01);
  expect(r.up.crossings).toBeGreaterThan(r.home.crossings * 1.5);
});

test('matching a sample sets the notes, and a beat alone changes nothing', async ({ page }) => {
  await open(page);
  await page.locator('#pack-open').click();
  await page.locator('[data-pack="tune-porch-strings"]').click();
  await page.locator('#pack-add').click();
  await expect(page.locator('#pack-status')).toContainText('Added');
  await page.locator('#pack-close').click();
  await melody(page);
  await page.locator('#tune-match').click();
  await expect(page.locator('#toast')).toContainText('Best guess: Porch strings sounds sad');
  expect([(await tune(page)).root, (await tune(page)).mood]).toEqual([9, 'sad']);
  await page.evaluate(async () => {
    const { packBuffer } = await import('/js/audio/pack.js');
    window.__app.buffer.copyToChannel(packBuffer('beat-lo-fi-chill').getChannelData(0).slice(0, window.__app.buffer.length), 0);
  });
  await page.locator('#tune-match').click();
  await expect(page.locator('#toast')).toContainText('No clear notes');
  expect((await tune(page)).root).toBe(9);
});

test('Claude writes a tune, a failed answer still gives one, and undo brings the old one back', async ({ page }) => {
  await fakeViewer(page, { answer: [
    { melody: [[0, 4, 7, 0.9], [8, 4, 9]], stacks: [[0, 16, 0]], bass: [[0, 8, 0]] },
    { reject: 'rate_limited' },
    { bass: [[0, 2, 0], [4, 2, 4]] },
  ] });
  await open(page);
  await melody(page);
  await page.locator('#tune-words').fill('calm');
  await page.locator('#tune-go').click();
  await expect(page.locator('#tune-status')).toContainText('Claude wrote this one');
  expect(await notes(page)).toEqual([[12, 0, 4], [16, 8, 4]]);
  await expect(page.locator('#tune-play')).toHaveText('Stop melody');

  await page.locator('#tune-go').click();
  await expect(page.locator('#tune-status')).toContainText('Claude is busy right now, so this tune was made by chance');
  expect((await notes(page)).length).toBeGreaterThan(2);
  await page.locator('#undo').click();
  expect(await notes(page)).toEqual([[12, 0, 4], [16, 8, 4]]);

  await page.locator('[data-line="2"]').click();
  await page.locator('#tune-scope').selectOption('line');
  await page.locator('#tune-go').click();
  await expect(page.locator('#tune-status')).toContainText('Claude wrote this one');
  expect(await notes(page, 2)).toEqual([[0, 0, 2], [7, 4, 2]]);
  expect(await notes(page)).toHaveLength(2);
  const prompts = await page.evaluate(() => window.__prompts);
  expect(prompts[2]).toContain('melody: [[0,4,7],[8,4,9]]');
});
