// Runs the Stage 0 test bench locally. Claude and downloads need the claude.ai viewer,
// so here they must fail with a clear reason rather than hang or crash.
import { test, expect } from '@playwright/test';

const status = (page, id) => page.locator(`tr[data-id="${id}"] .status`);
const detail = (page, id) => page.locator(`tr[data-id="${id}"] .detail`);

test.describe('stage 0 lab', () => {
  test.skip(({ isMobile }) => isMobile, 'Runs once, on desktop');

  test('quick checks pass locally', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/lab/');
    await page.locator('#run-all').click();
    for (const id of ['tone', 'worker', 'worklet', 'wasm']) {
      await expect(status(page, id), `${id}: ${await detail(page, id).textContent()}`).toHaveText('Pass', { timeout: 15000 });
    }
    await expect(detail(page, 'wasm')).toContainText('instantiateStreaming from blob URL works');
    expect(errors).toEqual([]);
  });

  test('Claude and downloads report a missing runtime, and the offline render still works', async ({ page }) => {
    await page.goto('/lab/');
    await page.locator('[data-btn="claude:0"]').click();
    await expect(status(page, 'claude')).toHaveText('Fail');
    await expect(detail(page, 'claude')).toContainText('No Claude runtime');
    await page.locator('[data-btn="export-zip:0"]').click();
    await expect(status(page, 'export-zip')).toHaveText('Fail');
    await expect(detail(page, 'export-zip')).toContainText('Offline render works: rendered 5.00 s');
  });

  test('uploaded WAV decodes and plays', async ({ page }) => {
    await page.goto('/lab/');
    await page.locator('input[data-file="decode"]').setInputFiles(new URL('./fixtures/tone.wav', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
    await expect(status(page, 'decode')).toHaveText('Pass');
    await page.locator('[data-btn="play:0"]').click();
    await expect(status(page, 'play')).toHaveText('Pass');
  });

  test('IndexedDB keeps 2 MB across a reload', async ({ page }) => {
    await page.goto('/lab/');
    await page.locator('[data-btn="idb:0"]').click();
    await expect(status(page, 'idb')).toHaveText('Pass');
    await page.reload();
    await expect(detail(page, 'idb')).toContainText('Read back 2 MB intact');
  });

  test('copy results produces a plain text report', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/lab/');
    await page.locator('#copy').click();
    await expect(page.locator('#out')).toHaveValue(/Stage 0 results/);
  });
});
