// Make the code-generated WAV fixtures before any test runs.
import { execFileSync } from 'node:child_process';
import { fetchFont, fetchLame } from './font.js';

export default async function globalSetup() {
  execFileSync(process.execPath, ['scripts/make-fixtures.mjs'], { stdio: 'inherit' });
  await Promise.all([fetchFont(), fetchLame()]);
}
