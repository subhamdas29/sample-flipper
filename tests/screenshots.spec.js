// Writes reference screenshots to docs/screenshots for review in pull requests.
// Phone is 390x844, desktop is 1440x900 (set per project in playwright.config.js).
import { test, expect } from '@playwright/test';

for (const scheme of ['light', 'dark']) {
  test(`screenshot ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    await page.evaluate(() => document.fonts.ready);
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
  });
}
