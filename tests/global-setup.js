// Make the code-generated WAV fixtures before any test runs.
import { execFileSync } from 'node:child_process';

export default function globalSetup() {
  execFileSync(process.execPath, ['scripts/make-fixtures.mjs'], { stdio: 'inherit' });
}
