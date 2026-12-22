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
    await page.evaluate(() => window.__app.showView('effects'));
    await page.locator('#rack-chain').selectOption('cLate night');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: `docs/screenshots/${info.project.name}-effects.png`, fullPage: true });
  });
}
