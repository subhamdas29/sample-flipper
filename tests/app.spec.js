import { test, expect } from '@playwright/test';
import { open, fixture } from './helpers.js';

const padCounts = (page) =>
  page.evaluate(() => {
    const pads = [...document.querySelectorAll('.pad')];
    return { total: pads.length, filled: pads.filter((p) => !p.hasAttribute('data-empty')).length };
  });

test('opens with the demo loop already chopped onto 16 pads', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('#sample-name')).toHaveText('Demo loop');
  expect(await padCounts(page)).toEqual({ total: 16, filled: 16 });
  // The waveform canvas has drawn something other than its background.
  const inked = await page.evaluate(() => {
    const c = document.getElementById('wave');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const bg = [d[0], d[1], d[2]];
    let different = 0;
    for (let i = 0; i < d.length; i += 4 * 7) if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) > 60) different++;
    return different;
  });
  expect(inked).toBeGreaterThan(200);
  expect(errors).toEqual([]);
});

test('tapping a pad plays it and selects it', async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => window.__app.engine.playCount);
  await page.locator('.pad').nth(2).dispatchEvent('pointerdown', { button: 0, pointerType: 'mouse' });
  expect(await page.evaluate(() => window.__app.engine.playCount)).toBe(before + 1);
  await expect(page.locator('.pad').nth(2)).toHaveAttribute('data-selected', '');
  await expect(page.locator('#insp-title')).toHaveText('Pad 3');
  expect(await page.evaluate(() => window.__app.engine.ctx.state)).toBe('running');
});

test('keyboard keys play pads in the MPC layout', async ({ page }) => {
  await open(page);
  await page.keyboard.press('q');
  await expect(page.locator('#insp-title')).toHaveText('Pad 5');
  await page.keyboard.press('v');
  await expect(page.locator('#insp-title')).toHaveText('Pad 16');
  expect(await page.evaluate(() => window.__app.engine.playCount)).toBe(2);
});

test('chop into 4 fills four pads and empties the rest', async ({ page }) => {
  await open(page);
  await page.locator('[data-chop="4"]').click();
  expect(await padCounts(page)).toEqual({ total: 16, filled: 4 });
  await expect(page.locator('[data-chop="4"]')).toHaveAttribute('aria-pressed', 'true');
  // Empty pads do nothing.
  const before = await page.evaluate(() => window.__app.engine.playCount);
  await page.keyboard.press('v');
  expect(await page.evaluate(() => window.__app.engine.playCount)).toBe(before);
});

test('dragging a marker moves the chop point and keeps it between its neighbours', async ({ page }) => {
  await open(page);
  await page.locator('[data-chop="4"]').click();
  const { points, duration } = await page.evaluate(() => ({
    points: window.__app.project.points,
    duration: window.__app.buffer.duration,
  }));
  await page.locator('#wave').scrollIntoViewIfNeeded();
  const box = await page.locator('#wave').boundingBox();
  const xOf = (t) => box.x + (t / duration) * box.width;
  const y = box.y + box.height / 2;

  await page.mouse.move(xOf(points[1]), y);
  await page.mouse.down();
  await page.mouse.move(xOf(points[1]) + 30, y, { steps: 5 });
  await page.mouse.up();
  const moved = await page.evaluate(() => window.__app.project.points[1]);
  expect(moved).toBeGreaterThan(points[1] + 0.05);

  // Drag far past the next marker: it stops just short of it.
  await page.mouse.move(xOf(moved), y);
  await page.mouse.down();
  await page.mouse.move(xOf(points[3]) + 40, y, { steps: 8 });
  await page.mouse.up();
  const clamped = await page.evaluate(() => window.__app.project.points);
  expect(clamped[1]).toBeLessThan(clamped[2]);
});

test('uploading a WAV adds it as a new sound and chops it', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('tone.wav'));
  await expect(page.locator('#sample-name')).toHaveText('tone.wav');
  await expect(page.locator('.sound')).toHaveText(['Demo bass', 'Demo loop', 'tone.wav']);
  await expect(page.locator('.sound[aria-pressed=true]')).toHaveText('tone.wav');
  const info = await page.evaluate(() => ({
    duration: window.__app.buffer.duration,
    channels: window.__app.buffer.numberOfChannels,
  }));
  expect(info.duration).toBeCloseTo(2, 2);
  expect(info.channels).toBe(2);
  // A steady tone has no hits, so it settles on 8 equal chops.
  await expect.poll(() => page.evaluate(() => window.__app.project.chops.length)).toBe(8);
});

test('a sound longer than 90 seconds is cut to 90 with a message', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('long.wav'));
  await expect(page.locator('#sample-name')).toHaveText('long.wav');
  await expect(page.locator('#toast')).toContainText('first 90 seconds');
  expect(await page.evaluate(() => window.__app.buffer.duration)).toBeCloseTo(90, 1);
});

test('a file that is not audio shows a message and keeps the current sound', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('#toast')).toContainText('not a sound');
  await expect(page.locator('#sample-name')).toHaveText('Demo loop');
});

test('reverse and pitch render offline with sound and the expected length', async ({ page }) => {
  await open(page);
  await page.locator('.pad').nth(0).dispatchEvent('pointerdown', { button: 0 });
  await page.locator('#insp-reverse').click();
  await page.locator('#insp-pitch').fill('12');
  await expect(page.locator('#insp-pitch-out')).toHaveText('+12 steps');
  await expect(page.locator('.pad').nth(0).locator('.pad-flag')).toHaveText('Rev +12');

  const result = await page.evaluate(async () => {
    const { engine, project } = window.__app;
    const chop = project.chop(0);
    const out = await engine.renderChop(chop, project.pads[0]);
    const d = out.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    return { frames: out.length, expected: ((chop.end - chop.start) / 2) * out.sampleRate, rms: Math.sqrt(sum / d.length) };
  });
  expect(Math.abs(result.frames - result.expected)).toBeLessThanOrEqual(2);
  expect(result.rms).toBeGreaterThan(0.01);
});

test('chop edges start and end at silence (no clicks)', async ({ page }) => {
  await open(page);
  const edges = await page.evaluate(async () => {
    const { engine, project } = window.__app;
    const out = [];
    for (let i = 0; i < 16; i++) {
      const r = await engine.renderChop(project.chop(i), project.pads[i]);
      const d = r.getChannelData(0);
      out.push(Math.max(Math.abs(d[0]), Math.abs(d[d.length - 1])));
    }
    return out;
  });
  for (const e of edges) expect(e).toBeLessThan(0.02);
});

test('the project is remembered after a reload', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('#sample-name')).toHaveText('clicks.wav');
  await page.locator('[data-chop="8"]').click();
  await page.keyboard.press('2');
  await page.locator('#insp-reverse').click();
  await page.evaluate(() => window.__app.saved());
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#sample-name')).toHaveText('clicks.wav');
  expect(await padCounts(page)).toEqual({ total: 16, filled: 8 });
  expect(await page.evaluate(() => window.__app.project.pads[1].reverse)).toBe(true);
  await expect(page.locator('#insp-title')).toHaveText('Pad 2');
});

test('an edit is saved as soon as the page goes out of sight', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__app.saved());
  const reversed = await page.evaluate(async () => {
    const store = await import('/js/store.js');
    window.__app.project.setPad(1, { reverse: true });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    // A read queued behind the write, well inside the usual 400 ms wait.
    return (await store.get('project')).sounds.find((s) => s.id === window.__app.project.activeId).pads[1].reverse;
  });
  expect(reversed).toBe(true);
});

test('the app still works when storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new Error('blocked'); } });
  });
  await open(page);
  await expect(page.locator('#sample-name')).toHaveText('Demo loop');
  await page.locator('#file').setInputFiles(fixture('tone.wav'));
  await expect(page.locator('#toast')).toContainText('storage is blocked');
});

test('layout fits the screen, targets are 44px, and there are no emojis', async ({ page }) => {
  await open(page);
  const report = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    // Song clips are as wide as they sound (zoom makes them wider), so only their height is checked.
    const small = [...document.querySelectorAll('button, label.btn, input[type=range]:not(.scroll), select, input[type=number]')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ id: el.id || el.className, h: el.getBoundingClientRect().height, w: el.classList.contains('clip') ? 99 : el.getBoundingClientRect().width }))
      .filter((r) => r.h < 43.5 || r.w < 43.5);
    const emoji = /[\p{Extended_Pictographic}]/u.test(document.body.innerText);
    return { overflow, small, emoji };
  });
  expect(report.overflow).toBeLessThanOrEqual(0);
  expect(report.small).toEqual([]);
  expect(report.emoji).toBe(false);
});

test('an uploaded sound is chopped by its hits, and its tempo is shown', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sample-tempo')).toHaveText('Tempo 120');
  const points = await page.evaluate(() => window.__app.project.points);
  // clicks.wav has a click every 0.5 s from 0 to 3.5 s.
  expect(points.length - 1).toBe(8);
  points.slice(0, -1).forEach((p, i) => expect(Math.abs(p - i * 0.5)).toBeLessThan(0.02));
  expect(await padCounts(page)).toEqual({ total: 16, filled: 8 });
  expect(await page.evaluate(() => window.__app.analysisRanIn())).toBe('worker');
});

test('hits on the demo loop land on its 16 steps', async ({ page }) => {
  await open(page);
  await page.locator('[data-chop="hits"]').click();
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  const points = await page.evaluate(() => window.__app.project.points);
  const step = 60 / 92 / 2;
  expect(points.length - 1).toBe(16);
  points.slice(0, -1).forEach((p, i) => expect(Math.abs(p - i * step)).toBeLessThan(0.02));
});

test('beats chop the demo on its beat and show its tempo', async ({ page }) => {
  await open(page);
  await expect(page.locator('#sample-tempo')).toHaveText('Tempo 92');
  await page.locator('[data-chop="beats"]').click();
  await expect(page.locator('[data-chop="beats"]')).toHaveAttribute('aria-pressed', 'true');
  const points = await page.evaluate(() => window.__app.project.points);
  const gaps = points.slice(1, -1).map((p, i) => p - points[i]);
  expect(points.length - 1).toBeGreaterThanOrEqual(4);
  for (const g of gaps) expect(Math.abs(g - gaps[0])).toBeLessThan(0.002);
  expect([0.5, 1, 2].some((m) => Math.abs(gaps[0] - (60 / 92) * m) < 0.01)).toBe(true);
});

test('a sound with no hits falls back to equal parts with a message', async ({ page }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('tone.wav'));
  await expect(page.locator('#toast')).toContainText('No clear hits');
  expect(await page.evaluate(() => window.__app.project.points.length - 1)).toBe(8);
});
