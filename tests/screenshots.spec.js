// Writes reference screenshots to docs/screenshots for review in pull requests.
// Phone is 390x844, desktop is 1440x900 (set per project in playwright.config.js).
import { test } from '@playwright/test';
import { open } from './helpers.js';

for (const scheme of ['light', 'dark']) {
  test(`screenshot ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await open(page);
    // Show a working state: pad 6 selected, reversed and pitched.
    await page.keyboard.press('w');
    await page.locator('#insp-reverse').click();
    await page.locator('#insp-pitch').fill('-3');
    await page.evaluate(() => window.__app.engine.stopAll());
    await page.waitForTimeout(150);
    await page.screenshot({
      path: `docs/screenshots/${info.project.name}-${scheme}.png`,
      fullPage: true,
    });
    if (scheme === 'light') return;
    // The other views, once each: a beat, and a chain of effects.
    await page.evaluate(() => {
      const { project, showView, beatbox } = window.__app;
      showView('drums');
      beatbox.h.onBeat('Trap bounce');
      window.__app.player.stop();
      project.setTempo(142);
      document.getElementById('toast').hidden = true;
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `docs/screenshots/${info.project.name}-drums.png`, fullPage: true });
    await page.evaluate(() => {
      const { project, showView, player } = window.__app;
      showView('melody');
      document.getElementById('tune-random').click();
      player.stop();
      // The same tune every time, so the picture only changes when the app does.
      project.editTune((t) => {
        const line = (list) => list.map(([n, s, len, v], i) => ({ id: `shot${n}-${s}-${i}`, n, s, len, v }));
        t.parts[0].notes = line([[12, 0, 3, 0.9], [14, 3, 3, 0.7], [16, 6, 4, 0.8], [19, 12, 4, 0.8], [16, 16, 3, 0.9], [14, 19, 3, 0.7], [12, 22, 6, 0.8]]);
        t.parts[1].notes = line([0, 8, 16, 24].flatMap((s, i) => [0, 4, 7].map((n) => [n + [0, 5, 7, 0][i], s, 8, 0.6])));
        t.parts[2].notes = line([[0, 0, 6, 0.9], [5, 8, 6, 0.9], [7, 16, 6, 0.9], [0, 24, 6, 0.9]]);
      });
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `docs/screenshots/${info.project.name}-melody.png`, fullPage: true });
    await page.evaluate(() => window.__app.showView('lab'));
    await page.locator('#lab-hear').click();
    await page.locator('#lab-out').waitFor();
    await page.locator('#stop').click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: `docs/screenshots/${info.project.name}-lab.png`, fullPage: true });
    await page.evaluate(() => window.__app.showView('effects'));
    await page.locator('#rack-chain').selectOption('cLate night');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: `docs/screenshots/${info.project.name}-effects.png`, fullPage: true });
  });
}
