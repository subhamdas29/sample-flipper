import { expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { serveFont } from './font.js';

export const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Wait until the app has started and its font is in, since a late swap moves things under a test. */
export async function settled(page) {
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-font', /ready|none/);
  await page.evaluate(() => document.fonts.ready);
}

/** Open the app and collect any page errors. */
export async function open(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await serveFont(page);
  await page.goto('/');
  await settled(page);
  // Most tests use the finer controls, which start folded away.
  await page.evaluate(() => ['song', 'insp'].forEach((w) => window.__app.showMore(w, true)));
  return errors;
}

export async function reopen(page) {
  await page.evaluate(() => window.__app.saved());
  await page.reload();
  await settled(page);
}

/**
 * Stand in for the artifact viewer. `answer` is what Claude returns, or {reject: code}.
 * Prompts end up in window.__prompts and saved files in window.__saved.
 */
export function fakeViewer(page, { answer = null, delay = 0, downloads = true } = {}) {
  return page.addInitScript(({ answer, delay, downloads }) => {
    window.__prompts = [];
    window.__saved = [];
    const sample = async () => ({ text: '', truncated: false });
    sample.json = async (prompt, { signal } = {}) => {
      window.__prompts.push(prompt);
      await new Promise((r) => setTimeout(r, delay));
      if (signal?.aborted) throw { code: 'aborted' };
      const a = Array.isArray(answer) ? answer[Math.min(window.__prompts.length, answer.length) - 1] : answer;
      if (a?.reject) throw { code: a.reject, message: a.reject };
      return a;
    };
    window.claude = {
      use: async (name) => {
        if (name === 'sample') return answer === null ? null : sample;
        if (name === 'downloads' && downloads) {
          return { save: async ({ filename, data }) => {
            window.__saved.push({ filename, bytes: [...new Uint8Array(await new Blob([data]).arrayBuffer())].length, blob: new Blob([data]) });
            return { status: 'saved' };
          } };
        }
        return null;
      },
    };
  }, { answer, delay, downloads });
}

const OPENERS = {
  sample: '.sound[aria-pressed=true]', drums: '.track-name[data-open=drums]', melody: '.track-name[data-open=tune]', effects: '#song-fx', lab: '#open-lab',
};
/** Open one part of the app in the editor, the way a person would. */
export async function openView(page, name) {
  if (name === 'lab' && !(await page.locator('#open-lab').isVisible())) await page.locator(OPENERS.sample).click();
  if (name === 'effects' && !(await page.locator('#song-fx').isVisible())) await page.locator('#song-more').click();
  await page.locator(OPENERS[name]).click();
  await expect(page.locator('#app')).toHaveAttribute('data-view', name);
  // The page glides to the editor. Wait until it rests, or positions measured now would be wrong.
  await page.evaluate(async () => {
    let last = -1;
    for (let still = 0; still < 6; still = scrollY === last ? still + 1 : 0) {
      last = scrollY;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
}
