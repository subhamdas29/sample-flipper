// Stage 5: the sound lab. The sound of each tool is measured in tests/unit/lab.test.mjs.
import { test, expect } from '@playwright/test';
import { open, reopen, openView } from './helpers.js';

const lab = (page) => openView(page, 'lab');
const tool = (page, name) => page.locator(`[data-lab="${name}"]`).click();
const names = (page) => page.evaluate(() => window.__app.project.sounds.map((s) => s.name));

test('a lab sound is heard, changes with its sliders, and is kept as a new sound', async ({ page }) => {
  const errors = await open(page);
  await lab(page);
  await expect(page.locator('#lab-presets')).toBeHidden();
  await page.locator('#lab-hear').click();
  await expect(page.locator('#lab-out')).toBeVisible();
  await expect(page.locator('#lab-hear')).toHaveText('Stop');
  await page.locator('#lab-seconds').fill('2');
  await expect.poll(() => page.evaluate(() => window.__app.labBox.result?.channels[0].length)).toBe(2 * 44100);
  await page.locator('#stop').click();
  await expect(page.locator('#lab-hear')).toHaveText('Hear it');
  await page.locator('#lab-keep').click();
  await expect(page.locator('#lab-status')).toHaveText('Added Demo loop cloud to your sounds.');
  await reopen(page);
  expect(await names(page)).toContain('Demo loop cloud');
  const s = await page.evaluate(() => ({ seconds: window.__app.buffer.duration, peak: window.__app.buffer.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0) }));
  expect(s.seconds).toBeCloseTo(2, 2);
  expect(s.peak).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});

test('every tool works on a pad as well as a whole sound', async ({ page }) => {
  const errors = await open(page);
  await lab(page);
  for (const name of ['tone', 'sweep', 'robot', 'takeaway', 'found']) {
    await tool(page, name);
    await page.locator('#lab-source').selectOption('demo-loop|3');
    if (name === 'robot' || name === 'takeaway') await page.locator('#lab-second').selectOption('demo-bass|-1');
    if (name === 'found') await page.locator('#lab-pick').selectOption('snare');
    await page.locator('#lab-hear').click();
    await expect(page.locator('#lab-out'), name).toBeVisible();
    const peak = await page.evaluate(() => window.__app.labBox.result.channels[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    expect(peak, name).toBeGreaterThan(0.1);
  }
  await tool(page, 'takeaway');
  await page.locator('#lab-second').selectOption('');
  await page.locator('#lab-source').selectOption('demo-bass|-1');
  await page.locator('#lab-hear').click();
  await expect(page.locator('#lab-status')).toContainText('same in both ears');
  await openView(page, 'sample');
  await expect(page.locator('#lab')).toBeHidden();
  expect(errors).toEqual([]);
});

for (const blobOnly of [false, true]) test(`dragging scratches live, and the scratch can be kept${blobOnly ? ' (worklets from blobs only)' : ''}`, async ({ page }) => {
  if (blobOnly) {
    await page.addInitScript(() => {
      const add = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function (url) {
        return String(url).startsWith('blob:') ? add.call(this, url) : Promise.reject(new Error('blocked'));
      };
    });
  }
  const errors = await open(page);
  await lab(page);
  await tool(page, 'scratch');
  await expect(page.locator('#lab-keep')).toBeDisabled();
  const warm = await page.evaluate(async () => {
    const { engine, labBox } = window.__app;
    await engine.unlock().resume();
    const live = await (await import('/js/audio/turntable.js')).warmTurntable(engine.ctx);
    // Listen to what reaches the speakers. (A meter of our own, leading nowhere, is not always run
    // by the browser and then hears nothing.)
    window.__loud = 0;
    window.__ear = setInterval(() => (window.__loud = Math.max(window.__loud, engine.level())), 20);
    labBox.source || (await labBox.loadSource());
    return live;
  });
  expect(warm).toBe(true);
  await page.locator('#lab-in').scrollIntoViewIfNeeded();
  const b = await page.locator('#lab-in').boundingBox();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + 10, y);
  await page.mouse.down();
  // Keep scratching until it is heard, as a person would: only a moving needle makes sound, and a
  // flick can be over before a busy computer has started the audio thread.
  await expect(async () => {
    for (const x of [b.x + b.width * 0.5, b.x + 10]) {
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(b.x + 10 + ((x === b.x + 10 ? 8 - i : i) / 8) * (b.width * 0.5 - 10), y);
        await page.waitForTimeout(12);
      }
    }
    expect(await page.evaluate(() => window.__loud)).toBeGreaterThan(0.01);
  }).toPass({ timeout: 8000 });
  await page.mouse.up();
  await expect(page.locator('#lab-status')).toContainText('Recorded');
  await page.locator('#lab-keep').click();
  await expect(page.locator('#lab-status')).toContainText('Added Demo loop scratch');
  expect(errors).toEqual([]);
});

test('ready-made scratches need no dragging', async ({ page }) => {
  await open(page);
  await lab(page);
  await tool(page, 'scratch');
  await page.locator('[data-scratch="Back and forth"]').click();
  await expect(page.locator('#lab-out')).toBeVisible();
  await expect(page.locator('#lab-keep')).toBeEnabled();
  expect(await page.evaluate(() => window.__app.labBox.result.channels[0].length / 44100)).toBeCloseTo(2.08, 1);
});

test('the lab still works when workers are blocked', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() { throw new Error('blocked'); }
    };
  });
  await open(page);
  await lab(page);
  await tool(page, 'tone');
  await page.locator('#lab-hear').click();
  await expect(page.locator('#lab-out')).toBeVisible();
});
