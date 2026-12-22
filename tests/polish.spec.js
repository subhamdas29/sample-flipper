// Stage 4: first visit, app sounds, MP3 export, keyboard use and names for screen readers.
import { test, expect } from '@playwright/test';
import { open, reopen, settled, fakeViewer } from './helpers.js';
import { serveFont, serveLame } from './font.js';

test('a first visit goes from nothing to a beat in three steps, once', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('#welcome')).toBeVisible();
  await page.locator('[data-welcome="sound"]').click();
  await page.locator('[data-pack="tune-porch-strings"]').click();
  await page.locator('#pack-add').click();
  await expect(page.locator('#pack-status')).toContainText('Added');
  await page.locator('#pack-close').click();
  await expect(page.locator('[data-welcome="sound"]')).toHaveAttribute('data-done', '');
  await page.locator('[data-welcome="flip"]').click();
  await expect(page.locator('[data-welcome="flip"]')).toHaveAttribute('data-done', '');
  await expect(page.locator('#flip-status')).toContainText('by chance');
  await page.locator('[data-welcome="drums"]').click();
  await expect(page.locator('#welcome')).toBeHidden();
  const r = await page.evaluate(() => ({
    playing: window.__app.player.playing,
    hits: JSON.stringify(window.__app.project.drums).length,
    clips: window.__app.project.song.tracks.flatMap((t) => t.clips).length,
  }));
  expect(r.playing).toBe(true);
  expect(r.clips).toBeGreaterThan(0);
  await reopen(page);
  await expect(page.locator('#welcome')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the first steps can be skipped and stay away', async ({ page }) => {
  await open(page);
  await page.locator('#welcome-close').click();
  await expect(page.locator('#welcome')).toBeHidden();
  await reopen(page);
  await expect(page.locator('#welcome')).toBeHidden();
});

test('app sounds can be turned off, and the choice is kept', async ({ page }) => {
  await page.addInitScript(() => {
    window.__sources = 0;
    const make = BaseAudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function () {
      window.__sources++;
      return make.call(this);
    };
  });
  await open(page);
  await page.locator('.view-tab[data-view="drums"]').click(); // no sound yet: audio has not started
  await page.evaluate(() => window.__app.engine.unlock().resume());
  await expect.poll(() => page.evaluate(() => window.__app.engine.running)).toBe(true);
  const taps = async () => {
    const before = await page.evaluate(() => window.__sources);
    await page.locator('.view-tab[data-view="melody"]').click();
    await page.locator('.view-tab[data-view="drums"]').click();
    return (await page.evaluate(() => window.__sources)) - before;
  };
  expect(await taps()).toBe(2);
  await page.locator('#project-open').click();
  await page.locator('#app-sounds').uncheck();
  await page.locator('#project-close').click();
  expect(await taps()).toBe(0);
  await reopen(page);
  await expect(page.locator('#app-sounds')).not.toBeChecked();
});

test('the song exports as an MP3 that plays back at the right length', async ({ page }) => {
  await fakeViewer(page);
  await serveLame(page);
  await open(page);
  await page.evaluate(() => window.__app.project.setBars(1));
  await page.locator('#project-open').click();
  await page.locator('#export-tail').uncheck();
  await page.locator('#export-mp3').click();
  await expect(page.locator('#project-status')).toHaveText('Saved.', { timeout: 20_000 });
  const file = await page.evaluate(async () => {
    const s = window.__saved[0];
    const audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await s.blob.arrayBuffer());
    return { name: s.filename, bytes: s.bytes, seconds: audio.duration, peak: audio.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
  });
  expect(file.name).toMatch(/^fliplab-[\d-]+\.mp3$/);
  expect(Math.abs(file.seconds - (4 * 60) / 92)).toBeLessThan(0.12); // MP3 pads its ends a little
  expect(file.peak).toBeGreaterThan(0.2);
  expect(file.bytes).toBeLessThan(120_000);
});

test('when the MP3 maker cannot load, it says so and WAV still works', async ({ page }) => {
  await fakeViewer(page);
  await page.route(/cdn\.jsdelivr\.net/, (r) => r.abort());
  await open(page);
  await page.locator('#project-open').click();
  await page.locator('#export-mp3').click();
  await expect(page.locator('#project-status')).toContainText('could not be loaded');
  await page.locator('#export-wav').click();
  await expect(page.locator('#project-status')).toHaveText('Saved.');
});

test('every control has a name, and tabbing shows where you are', async ({ page }) => {
  await open(page);
  for (const view of ['sample', 'drums', 'melody', 'effects', 'lab']) {
    await page.locator(`.view-tab[data-view="${view}"]`).click();
    const nameless = await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, a[href]')]
      .filter((el) => el.checkVisibility())
      .filter((el) => !(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent.trim() || el.labels?.length || el.getAttribute('aria-labelledby')))
      .map((el) => el.outerHTML.slice(0, 120)));
    expect(nameless, view).toEqual([]);
  }
  await page.locator('.view-tab[data-view="sample"]').focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), shadow: s.boxShadow };
    });
    expect((ring.style !== 'none' && ring.width >= 2) || ring.shadow !== 'none').toBe(true);
  }
});

test('an iPhone gets one tip about silent mode', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await context.newPage();
  await serveFont(page);
  await page.goto('/');
  await settled(page);
  await page.evaluate(() => window.__app.engine.unlock());
  await page.locator('#bar-play').click();
  await expect(page.locator('#toast')).toContainText('silent mode');
  await reopen(page);
  await page.locator('#bar-play').click();
  await expect.poll(() => page.evaluate(() => window.__app.engine.running)).toBe(true);
  await expect(page.locator('#toast')).toBeHidden();
  await context.close();
});
