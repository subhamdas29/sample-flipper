# sample-flipper

Working name. Upload any sound, chop it onto 16 pads, flip it (reverse, pitch, speed, filters, stutter) and rebuild it into a new loop. Built for people who love making music but don't know music theory. It runs as a Claude artifact: a sandboxed web page hosted on claude.ai.

## Status

- Stage 0, platform test page: built in `lab/`, passing locally. The in-viewer run on claude.ai is still to do. Results in `docs/stage-0-results.md`.
- Stage 1, sample flipper: foundation built (audio engine, upload and drag-in, waveform with zoom and draggable chop markers, 16 pads with keyboard keys, per-pad reverse, pitch, volume and pan, auto-save). Next: auto-chop by hits and beats, pattern lane, whole-flip tools, "Flip it" with Claude, export.

## Run it locally

Requires Node 20 or newer. The app itself has no dependencies; Node is only for the dev server and tests.

```
npm install
npx playwright install chromium
npm run serve
```

Open http://127.0.0.1:5173/ for the app and http://127.0.0.1:5173/lab/ for the Stage 0 test page.

## Test

```
npm test               # repo checks, then Playwright
npm run screenshots    # phone (390x844) and desktop (1440x900) screenshots into docs/screenshots
```

## How it is built

Plain HTML, CSS and JavaScript modules with no build step, so the folder can be published as an artifact as it is. Audio runs on the Web Audio API. See `CLAUDE.md` for the platform rules, project structure and decisions log.

## Sounds and licences

The demo loop is generated in code. Any shipped sound must be CC0 or made in code and listed in `sounds/CREDITS.md`. Use sounds you made or have the rights to.
