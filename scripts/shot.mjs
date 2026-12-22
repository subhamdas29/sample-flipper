// Quick look while building: node scripts/shot.mjs <out-prefix> [js to run in the page]
import { chromium } from '@playwright/test';
const [, , out, code] = process.argv;
const b = await chromium.launch();
await Promise.all([['phone', 390, 844], ['desktop', 1440, 900]].map(async ([n, width, height]) => {
  const p = await b.newPage({ viewport: { width, height }, hasTouch: n === 'phone', isMobile: n === 'phone', colorScheme: n === 'phone' ? 'dark' : 'light' });
  p.on('pageerror', (e) => console.log(n, 'pageerror', e.message));
  p.on('console', (m) => m.type() === 'error' && console.log(n, m.text()));
  await p.goto('http://127.0.0.1:5179/');
  await p.waitForSelector('html[data-ready=true]', { timeout: 10000 }).catch(() => console.log(n, 'not ready'));
  if (code) await p.evaluate(code);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}-${n}.png`, fullPage: true });
}));
await b.close();
