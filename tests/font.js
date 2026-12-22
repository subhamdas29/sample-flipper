// The app's typeface, fetched once per run and served to every test from disk, so tests measure
// real layouts without depending on the network each time.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('./fixtures/font/', import.meta.url));
const CSS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/** Save the font next to the other fixtures. Offline, tests use the fallback font. */
export async function fetchFont() {
  await mkdir(dir, { recursive: true });
  try {
    await readFile(`${dir}inter.css`);
    return;
  } catch {
    // Not fetched yet.
  }
  try {
    const get = async (url) => {
      const r = await fetch(url, { headers: { 'user-agent': agent }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`${r.status}`);
      return r;
    };
    const css = await (await get(CSS)).text();
    const latin = css.slice(css.lastIndexOf('/* latin */'));
    const url = latin.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/)[1];
    await writeFile(`${dir}inter.woff2`, new Uint8Array(await (await get(url)).arrayBuffer()));
    // One variable font file covers every weight.
    await writeFile(`${dir}inter.css`, `@font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;src:url(${url}) format('woff2')}`);
  } catch (err) {
    console.log(`Inter could not be fetched (${err.message}); tests use the fallback font.`);
  }
}

export async function serveFont(page) {
  await page.route(/fonts\.googleapis\.com/, async (route) => {
    const body = await readFile(`${dir}inter.css`).catch(() => '');
    await route.fulfill({ contentType: 'text/css', body });
  });
  await page.route(/fonts\.gstatic\.com/, async (route) => {
    const body = await readFile(`${dir}inter.woff2`).catch(() => null);
    if (body) await route.fulfill({ contentType: 'font/woff2', body, headers: { 'access-control-allow-origin': '*' } });
    else await route.abort();
  });
}
