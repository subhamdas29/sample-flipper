// One workspace: the song holds everything, and what is being edited opens under it.
import { test, expect } from '@playwright/test';
import { open, settled, openView, fixture } from './helpers.js';
import { serveFont } from './font.js';

const song = (page) => page.evaluate(() => {
  const { project } = window.__app;
  return {
    tempo: project.song.tempo,
    bars: project.song.bars,
    tracks: project.song.tracks.map((t) => ({ mute: t.mute, clips: t.clips.map((c) => ({ sound: project.sound(c.sound).name, pad: c.pad, step: c.step, mul: project.tempoMul(c) })) })),
  };
});

test('an added sound plays in the song in full, just as it was recorded', async ({ page }) => {
  const errors = await open(page);
  await page.locator('#file').setInputFiles(fixture('long.wav'));
  await expect(page.locator('#sample-name')).toHaveText('long.wav');
  await expect.poll(async () => (await song(page)).tracks[0].clips).toEqual([{ sound: 'long.wav', pad: -1, step: 0, mul: 1 }]);
  // The song grew to hold all 90 seconds, and nothing of the starter song is in the way.
  await expect.poll(async () => {
    const s = await song(page);
    return (s.bars * 4 * 60) / s.tempo;
  }).toBeGreaterThanOrEqual(89.9);
  expect((await song(page)).tracks.flatMap((t) => t.clips)).toHaveLength(1);
  // What comes out near the end is the recording, not silence.
  await page.locator('#bar-play').click();
  await expect.poll(() => page.evaluate(() => window.__app.engine.level())).toBeGreaterThan(0.02);
  await page.locator('#bar-play').click();
  await page.locator('#undo').click();
  await expect(page.locator('.sound')).toHaveText(['Demo bass', 'Demo loop']);
  expect((await song(page)).bars).toBe(4);
  expect(errors).toEqual([]);
});

test('the song matches the recording from start to end', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  const near = await page.evaluate(async () => {
    const { project, buffer } = window.__app;
    for (const t of project.song.tracks) t.clips = t.clips.filter((c) => c.step === 0);
    const out = (await window.__app.renderSong({ tail: false })).getChannelData(0);
    const src = buffer.getChannelData(0);
    // The first tenth of a second is left out: every sound fades in over 3 ms so it cannot click.
    // The limiter on the mix delays everything by a few milliseconds, so try each small shift.
    const match = (from, lag) => {
      let ab = 0; let aa = 0; let bb = 0;
      for (let i = from; i < Math.min(from + 44100, src.length, out.length - lag); i++) {
        ab += src[i] * out[i + lag];
        aa += src[i] ** 2;
        bb += out[i + lag] ** 2;
      }
      return ab / Math.sqrt(aa * bb);
    };
    let best = 0;
    for (let lag = 0; lag < 600; lag++) if (match(4410, lag) > match(4410, best)) best = lag;
    // The same shift must hold at the end: no drift, no stretching.
    return Math.min(match(4410, best), match(src.length - 44100, best));
  });
  expect(near).toBeGreaterThan(0.95);
});

test('a flip keeps the original on a muted track, ready to bring back', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('long.wav'));
  await expect.poll(async () => (await song(page)).bars).toBeGreaterThan(16);
  const long = (await song(page)).bars;
  await page.locator('#flip-random').click();
  await expect(page.locator('#toast')).toContainText('track 1, muted');
  const s = await song(page);
  expect(s.tracks[0]).toMatchObject({ mute: true, clips: [{ pad: -1, step: 0 }] });
  expect(s.tracks.slice(1).flatMap((t) => t.clips).length).toBeGreaterThan(3);
  expect(s.bars).toBeLessThanOrEqual(16);
  await page.locator('#stop').click();
  await page.locator('[data-mute="0"]').click();
  expect((await song(page)).tracks[0].mute).toBe(false);
  const seconds = await song(page).then((x) => (x.bars * 240) / x.tempo);
  expect(seconds).toBeGreaterThanOrEqual(89.9);
  expect(long).toBeGreaterThan(16);
});

test('Hear original plays the sound untouched and stops again', async ({ page }) => {
  await open(page);
  const hear = page.locator('#sound-hear');
  await hear.click();
  await expect(hear).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => window.__app.engine.level())).toBeGreaterThan(0.02);
  await page.locator('#stop').click();
  await expect(hear).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => page.evaluate(() => window.__app.engine.level())).toBeLessThan(0.005);
  // And it can be put on a track of its own.
  await page.locator('#sound-place').click();
  await expect(page.locator('#toast')).toContainText('on track 4');
});

test('drum loops come in at the speed of the song and fill it', async ({ page }) => {
  await open(page);
  await page.locator('#pack-open').click();
  await expect(page.locator('#pack-list section').first().locator('h3')).toHaveText('Drum loops');
  expect(await page.locator('#pack-list section').first().locator('.chip').count()).toBeGreaterThanOrEqual(25);
  await page.locator('[data-pack="beat-disco"]').click();
  await page.locator('#pack-add').click();
  await expect(page.locator('#pack-status')).toHaveText('Added Disco beat on track 1.');
  // The first one sets the speed, the next one follows it.
  await page.locator('[data-pack="beat-head-nod"]').click();
  await page.locator('#pack-add').click();
  await expect(page.locator('#pack-status')).toHaveText('Added Head nod beat on track 2.');
  const s = await song(page);
  expect(s.tempo).toBe(116);
  expect(s.tracks[0].clips.map((c) => c.step)).toEqual([0, 32]);
  expect(s.tracks[1].clips.map((c) => c.step)).toEqual([0, 32]);
  expect(s.tracks[1].clips[0].mul).toBeCloseTo(116 / 86, 3);
});

test('a sound joins a song that is already under way without changing it', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.__app.project.setTempo(100);
    window.__app.project.addClip(3, 4, 'demo-loop', 1);
  });
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  const s = await song(page);
  expect(s.tempo).toBe(100);
  expect(s.tracks).toHaveLength(5);
  expect(s.tracks[4].clips[0]).toMatchObject({ sound: 'clicks.wav', pad: -1, step: 0 });
  expect(s.tracks[0].clips).toHaveLength(2);
});

test('a clip opens its own sound, and can fill the song', async ({ page }) => {
  await open(page);
  await page.locator('#edit-close').click();
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'none');
  await expect(page.locator('#wave-panel')).toBeHidden();
  await page.evaluate(() => {
    const { project } = window.__app;
    project.addClip(3, 0, 'demo-bass', 1);
  });
  await page.locator('#strip [data-el="fill"]').click();
  expect((await song(page)).tracks[3].clips.map((c) => c.step)).toEqual(Array.from({ length: 16 }, (_, i) => i * 4));
  await page.locator('#strip [data-el="edit"]').click();
  await expect(page.locator('#sample-name')).toHaveText('Demo bass');
  await expect(page.locator('#insp-title')).toHaveText('Pad 2');
  await expect(page.locator('#edit-title')).toBeInViewport();
});

test('it starts simple: finer controls are folded away, and stay how they were left', async ({ page }) => {
  await serveFont(page);
  await page.goto('/');
  await settled(page);
  for (const id of ['#song-swing', '#moves', '#insp-fields']) await expect(page.locator(id)).toBeHidden();
  await page.locator('#song-more').click();
  await page.locator('#insp-more').click();
  for (const id of ['#song-swing', '#moves', '#insp-fields']) await expect(page.locator(id)).toBeVisible();
  await page.evaluate(() => window.__app.saved());
  await page.reload();
  await settled(page);
  await expect(page.locator('#moves')).toBeVisible();
  await expect(page.locator('#insp-fields')).toBeVisible();
});

test('the song stays put while one editor after another opens under it', async ({ page }) => {
  await open(page);
  for (const name of ['drums', 'melody', 'effects', 'sample', 'lab']) {
    await openView(page, name);
    await expect(page.locator('#song-scroll')).toHaveCount(1);
    const r = await page.evaluate(() => ({ open: document.querySelectorAll('[data-in]:not([hidden])').length, below: document.getElementById('song').getBoundingClientRect().bottom <= document.getElementById('edit-bar').getBoundingClientRect().top }));
    expect(r.open).toBeGreaterThan(0);
    expect(r.below).toBe(true);
  }
  await page.locator('#edit-close').click();
  await page.locator('.lane-add', { hasText: 'Add drums' }).click();
  await expect(page.locator('#drums')).toBeVisible();
});
