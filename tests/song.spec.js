// Several sounds per project, and the song (multi-track timeline).
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

async function open(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  return errors;
}

const clipsByTrack = (page) =>
  page.evaluate(() => window.__app.project.song.tracks.map((t) =>
    t.clips.map(({ sound, pad, step }) => ({ sound, pad, step })).sort((a, b) => a.step - b.step)));

/** Point in the page over `step` of track `track`'s lane, after scrolling it into view. */
async function spot(page, track, step) {
  const lane = page.locator(`.lane[data-track="${track}"]`);
  const stepW = await page.evaluate(() => window.__app.timeline.stepW);
  await page.evaluate(({ track, x }) => {
    const scroller = document.getElementById('song-scroll');
    scroller.scrollLeft = Math.max(0, x - 40);
    document.querySelector(`.lane[data-track="${track}"]`).scrollIntoView({ block: 'center' });
  }, { track, x: step * stepW });
  // Let any pending redraw land before measuring.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const box = await lane.boundingBox();
  return { x: box.x + (step + 0.5) * stepW, y: box.y + box.height / 2 };
}

test('opens with two demo sounds and a starter song that stacks them', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.sound')).toHaveText(['Demo bass', 'Demo loop']);
  await expect(page.locator('.sound[aria-pressed=true]')).toHaveText('Demo loop');
  const tracks = await clipsByTrack(page);
  expect(tracks.map((t) => t.length)).toEqual([2, 1, 6, 0]);
  expect(tracks[1][0]).toEqual({ sound: 'demo-bass', pad: -1, step: 32 });
  await expect(page.locator('.clip')).toHaveCount(9);
  await expect(page.locator('#song-tempo')).toHaveValue('92');
  expect(errors).toEqual([]);
});

test('switching sounds swaps the waveform and the pads', async ({ page }) => {
  await open(page);
  await page.locator('.sound', { hasText: 'Demo bass' }).click();
  await expect(page.locator('#sample-name')).toHaveText('Demo bass');
  await expect(page.locator('.pad:not([data-empty])')).toHaveCount(8);
  const info = await page.evaluate(() => ({ active: window.__app.engine.activeId, dur: window.__app.buffer.duration }));
  expect(info.active).toBe('demo-bass');
  expect(info.dur).toBeCloseTo(2 * 4 * (60 / 92), 2);
  const before = await page.evaluate(() => window.__app.engine.playCount);
  await page.keyboard.press('2');
  expect(await page.evaluate(() => window.__app.engine.playCount)).toBe(before + 1);
  // Playing a pad makes it what the song grid places next.
  await expect(page.locator('#brush')).toHaveValue('demo-bass|1');
});

test('tapping an empty spot places the chosen clip there, and Delete clip removes it', async ({ page }) => {
  await open(page);
  await page.locator('#brush').selectOption('demo-bass|2');
  const p = await spot(page, 3, 5);
  await page.mouse.click(p.x, p.y);
  expect((await clipsByTrack(page))[3]).toEqual([{ sound: 'demo-bass', pad: 2, step: 5 }]);
  await expect(page.locator('.lane[data-track="3"] .clip')).toHaveAttribute('data-selected', '');
  await page.locator('#song-delete').click();
  expect((await clipsByTrack(page))[3]).toEqual([]);
  await expect(page.locator('#song-delete')).toBeDisabled();
});

test('dragging a clip moves it to another track and step', async ({ page }) => {
  await open(page);
  // The bass clip on track 2 starts at step 32.
  const from = await spot(page, 1, 33);
  const stepW = await page.evaluate(() => window.__app.timeline.stepW);
  const laneH = (await page.locator('.lane[data-track="1"]').boundingBox()).height;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + stepW * 2, from.y + laneH, { steps: 4 });
  await page.mouse.move(from.x + stepW * 4, from.y + laneH * 2, { steps: 4 });
  await page.mouse.up();
  const tracks = await clipsByTrack(page);
  expect(tracks[1]).toEqual([]);
  expect(tracks[3]).toEqual([{ sound: 'demo-bass', pad: -1, step: 36 }]);
});

test('a focused clip moves with the arrow keys and goes with Delete', async ({ page }) => {
  await open(page);
  const clip = page.locator('.lane[data-track="1"] .clip');
  await clip.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowDown');
  expect((await clipsByTrack(page))[2][0]).toEqual({ sound: 'demo-bass', pad: -1, step: 37 });
  await expect(page.locator('.clip[data-step="37"]')).toBeFocused();
  await page.keyboard.press('Delete');
  expect((await clipsByTrack(page))[2].some((c) => c.sound === 'demo-bass')).toBe(false);
});

test('the song plays its tracks together, shows a playhead and stops', async ({ page }) => {
  await open(page);
  await page.locator('#song-play').click();
  await expect(page.locator('#song-play')).toHaveText('Stop song');
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => ({ playing: window.__app.player.playing, scheduled: window.__app.player.scheduled, pos: window.__app.player.position() }));
  expect(state.playing).toBe(true);
  expect(state.scheduled).toBeGreaterThan(0);
  expect(state.pos).toBeGreaterThan(0);
  await expect(page.locator('.playhead')).toBeVisible();
  // Space stops it when no control has focus.
  await page.locator('#song-title').click();
  await page.keyboard.press(' ');
  await expect(page.locator('#song-play')).toHaveText('Play song');
  await expect(page.locator('.playhead')).toBeHidden();
});

test('the song scheduler loops and keeps time', async ({ page }) => {
  await open(page);
  // One bar at the fastest tempo is 1.33 s; after 1.6 s the song has wrapped once.
  await page.evaluate(() => {
    const { project, player } = window.__app;
    project.setTempo(180);
    project.setBars(1);
    for (const t of project.song.tracks) t.clips = [];
    project.addClip(0, 0, 'demo-loop', 0);
    project.addClip(1, 0, 'demo-bass', 0);
    player.play();
  });
  await page.waitForTimeout(1600);
  const scheduled = await page.evaluate(() => {
    window.__app.player.stop();
    return window.__app.player.scheduled;
  });
  // Two clips on step 1, played on the first pass and again after the loop.
  expect(scheduled).toBe(4);
});

test('the rendered song mixes stacked tracks and leaves muted tracks out', async ({ page }) => {
  await open(page);
  const measure = () => page.evaluate(async () => {
    const out = await window.__app.renderSong();
    const sr = out.sampleRate;
    const step = 60 / window.__app.project.song.tempo / 4;
    const d = out.getChannelData(0);
    const rms = (a, b) => {
      let s = 0;
      for (let i = Math.floor(a * sr); i < Math.floor(b * sr); i++) s += d[i] * d[i];
      return Math.sqrt(s / Math.max(1, Math.floor(b * sr) - Math.floor(a * sr)));
    };
    return { before: rms(0, 15 * step), at: rms(16 * step, 18 * step) };
  });
  await page.evaluate(() => {
    const { project } = window.__app;
    for (const t of project.song.tracks) t.clips = [];
    project.addClip(0, 16, 'demo-loop', 0);
  });
  const one = await measure();
  expect(one.before).toBeLessThan(0.001);
  expect(one.at).toBeGreaterThan(0.01);

  await page.evaluate(() => window.__app.project.addClip(1, 16, 'demo-loop', 0));
  const two = await measure();
  expect(two.at / one.at).toBeGreaterThan(1.9);
  expect(two.at / one.at).toBeLessThan(2.1);

  await page.locator('[data-mute="1"]').click();
  await expect(page.locator('[data-mute="1"]')).toHaveAttribute('aria-pressed', 'true');
  const muted = await measure();
  expect(muted.at / one.at).toBeCloseTo(1, 2);
});

test('removing a sound takes two taps and removes its clips', async ({ page }) => {
  await open(page);
  await page.locator('.sound', { hasText: 'Demo bass' }).click();
  const remove = page.locator('.sound-remove');
  await remove.click();
  await expect(remove).toHaveText('Tap again to remove');
  await remove.click();
  await expect(page.locator('.sound')).toHaveText(['Demo loop']);
  await expect(page.locator('#sample-name')).toHaveText('Demo loop');
  await expect(page.locator('#toast')).toContainText('Removed Demo bass and its 1 clip');
  expect((await clipsByTrack(page))[1]).toEqual([]);
  // The last sound cannot be removed.
  await expect(page.locator('.sound-remove')).toBeDisabled();
});

test('sounds, clips, tempo and mutes are remembered after a reload', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('#sample-name')).toHaveText('clicks.wav');
  // Wait for the automatic chop by hits, which redraws the song.
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('3');
  const p = await spot(page, 3, 8);
  await page.mouse.click(p.x, p.y);
  await page.locator('#song-tempo').fill('100');
  await page.locator('#song-tempo').press('Enter');
  await page.locator('[data-mute="0"]').click();
  await page.evaluate(() => new Promise((r) => setTimeout(r, 700)));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.sound')).toHaveText(['Demo bass', 'Demo loop', 'clicks.wav']);
  await expect(page.locator('#sample-name')).toHaveText('clicks.wav');
  await expect(page.locator('#song-tempo')).toHaveValue('100');
  await expect(page.locator('[data-mute="0"]')).toHaveAttribute('aria-pressed', 'true');
  const track = (await clipsByTrack(page))[3];
  expect(track).toHaveLength(1);
  expect(track[0]).toMatchObject({ pad: 2, step: 8 });
  const sound = await page.evaluate((id) => window.__app.project.sound(id).name, track[0].sound);
  expect(sound).toBe('clicks.wav');
});

test('a save from the one-sound version is upgraded', async ({ page }) => {
  await open(page);
  await page.waitForTimeout(600);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('sample-flipper', 1);
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      const pads = Array.from({ length: 16 }, () => ({ reverse: false, pitch: 0, volume: 0.8, pan: 0 }));
      pads[1] = { reverse: true, pitch: 3, volume: 0.5, pan: 0 };
      const d = 2 * 4 * (60 / 92);
      tx.objectStore('kv').put({
        v: 1, sample: { name: 'Demo loop', source: 'demo' },
        points: [0, d / 4, d / 2, (3 * d) / 4, d], slices: 4, pads, selected: 1,
      }, 'project');
      tx.oncomplete = resolve;
      tx.onerror = reject;
    };
    req.onerror = reject;
  }));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.sound')).toHaveText(['Demo loop']);
  await expect(page.locator('.pad:not([data-empty])')).toHaveCount(4);
  await expect(page.locator('#insp-title')).toHaveText('Pad 2');
  expect(await page.evaluate(() => window.__app.project.pads[1])).toEqual({ reverse: true, pitch: 3, volume: 0.5, pan: 0 });
  await expect(page.locator('.track')).toHaveCount(5); // ruler + 4 empty tracks
  await expect(page.locator('.clip')).toHaveCount(0);
});
