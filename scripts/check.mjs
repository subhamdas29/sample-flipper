// Repo rule checks. Exits non-zero on any failure.
// 1. No emojis or pictographs in any tracked text file.
// 2. Shipped files load scripts and styles only from allowed hosts, never esm.sh.
// 3. No music theory words in user-facing UI files.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const skipDirs = new Set(['node_modules', '.git', 'test-results', 'playwright-report', 'blob-report']);
const textExt = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.yml', '.yaml']);

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (textExt.has(extname(entry.name)) || entry.name.startsWith('.git')) out.push(full);
  }
  return out;
}

const files = await walk(root);
const problems = [];
const rel = (f) => relative(root, f).replaceAll('\\', '/');

// Pictographs and emoji presentation characters. Plain symbols such as arrows in code are not matched.
const emoji = /[\p{Extended_Pictographic}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/u;

const shipped = (p) => p === 'index.html' || /^(css|js|lab)\//.test(p);
const allowedHosts = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net/npm/', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

const uiFile = (p) => p === 'index.html' || /^js\/ui\//.test(p) || p === 'js/main.js';
const theory = /\b(semitones?|octaves?|major|minor|chords?|dorian|mixolydian|lydian|phrygian|tonic|key signature|time signature|bpm)\b/i;

for (const file of files) {
  const p = rel(file);
  if (p === 'package-lock.json') continue;
  const text = await readFile(file, 'utf8');
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (emoji.test(line)) problems.push(`${p}:${i + 1} contains an emoji or pictograph`);
    if (shipped(p)) {
      if (/esm\.sh/.test(line)) problems.push(`${p}:${i + 1} references esm.sh`);
      for (const m of line.matchAll(/(?:src|href|from|import\()\s*=?\s*["'](https?:\/\/[^"']+)["']/g)) {
        if (!allowedHosts.some((h) => m[1].startsWith('https://' + h))) {
          problems.push(`${p}:${i + 1} loads from a host that is not allowed: ${m[1]}`);
        }
      }
    }
    if (uiFile(p)) {
      // Ignore comments, which may explain what a control does in technical terms.
      const code = line.replace(/\/\/.*$/, '').replace(/<!--.*?-->/g, '');
      const hit = code.match(theory);
      if (hit) problems.push(`${p}:${i + 1} uses a music theory word in UI code: "${hit[0]}"`);
    }
  });
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s).`);
  process.exit(1);
}
console.log(`check: ${files.length} files clean.`);
