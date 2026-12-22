# Fliplab

Upload any sound, chop it onto 16 pads, flip it (reverse, pitch, speed, filters, stutter) and rebuild it into a new loop. Built for people who love making music but don't know music theory. It runs as a Claude artifact: a sandboxed web page hosted on claude.ai.

## Status

- Stage 0, platform test page: built in `lab/`. Results in `docs/stage-0-results.md`.
- Stage 1, sample flipper: done. Several sounds per project, auto-chop, 16 pads with their own pitch, speed, trim, fades, loop and filter, a multi-track song with moves (sweeps, stutter, half time, tape stop), Flip it with Claude or by chance, undo, WAV export in a zip, and Copy project.
- Stage 2, drums and effects: done. A step drum machine with kits and ready-made beats, 89 starter sounds, 14 effects that chain on any part, effects made from a description, layered pads, and pads or whole songs turned into new sounds.
- Stage 3, melodies: done. A note grid where every note fits, six moods, stacks of notes under one tap, matching the notes to your sample, and tunes written by Claude or by chance.
- Stage 4, polish: done. Three first steps, small app sounds, MP3 export, keyboard guide.
- One workspace: the song is always on screen and holds everything. Add a sound and it plays there in full; tap anything to edit it underneath. The library has 28 drum loops.
- Stage 5, sound lab: done. Seven tools that turn any sound into a new one: clouds, tiny loops, wave sweeps, a talking synth, scratching, taking one sound away from another, and drums from found sounds.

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
