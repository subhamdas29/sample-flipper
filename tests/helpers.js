import { expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** Open the app and collect any page errors. */
export async function open(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  // A late font swap moves things while a test is aiming at them.
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

export async function reopen(page) {
  await page.waitForTimeout(600); // saving waits 400 ms
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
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
