# CLAUDE.md

Working notes for Claude (and anyone else) building this project. Keep this file current: update the structure, commands and decisions log whenever they change.

## What this is

A music app that runs as a Claude artifact (a sandboxed web page on claude.ai), for people who love making music but don't know music theory. Upload any sound, chop it, flip it (reverse, pitch, speed, filters, stutter) and rebuild it into a new loop. Later stages add drums, effects and a melody.

- Name: Fliplab (chosen by Subham on 2026-12-20). The display name lives in `js/config.js` (`APP_NAME`) plus the `<title>`, the `claude:search` meta and the `#app-name` text in `index.html`. Change all four to rename.
- The code slug stays `sample-flipper` (repo, folder, `APP_SLUG`). `APP_SLUG` names the IndexedDB database, so changing it would lose saved projects.
- Owner: Subham. Full plan: Notion page "Sample flipper music app - full plan" (https://app.notion.com/p/43bf3de6ad0c81a88d3acbb417332521).

## Stages

0. Test build of risky platform parts (`lab/`) - passing locally and as owner in the Claude Android app; second-account and signed-out runs pending, see `docs/stage-0-results.md`.
1. Sample flipper - done: sounds, 16 pads with per-pad controls, auto-chop, song view, moves, Flip it, undo, export, Copy project.
2. Drums and effects - done: drum machine, drum synths, kits and beats, starter sounds, effect chains on any part, Describe it, layered pads, pads and songs turned into new sounds.
3. Piano roll without theory - done: three lines of notes, moods, fitting notes only, stacks, Match my sample, tunes written by Claude or by chance.
4. Polish - done: first-visit steps, app sounds, MP3 export, keyboard guide, silent-mode tip. Launch (sharing the link) is up to Subham.
5. Sound lab - done: cloud, tiny loop, wave sweep, talking synth, scratch, take away, found sound. Results are kept as new sounds.
6. One workspace - done: the song is the main surface and everything else opens under it, added sounds play in the song in full, 28 drum loops, new look.

Each stage has its own branch and pull request. Real-device checks (iPhone, a second account, signed out) are still to do by hand.

## Hard platform rules

- Plain HTML, CSS and JavaScript ES modules. No bundler, no build step, no framework. Shipped files: `index.html`, `css/`, `js/`, `sounds/`.
- External scripts only from `cdnjs.cloudflare.com`, `cdn.jsdelivr.net/npm` or `unpkg.com`, pinned to an exact version at least two weeks old. Never esm.sh. No fetch to other hosts.
- Audio starts only after a user tap or key press. No microphone, no camera, no `window.open`, no `a[download]`, no `alert/confirm/prompt`.
- Export goes through `await claude.use("downloads")`, then `downloads.save({filename, data})`. It resolves `null` for outsiders: hide the button and show a "make your own copy to export" line. `.wav` is NOT on the downloads allowlist (`rejected_extension`); ship a `.zip` holding the WAV, and `.mp3` later. Handle `declined` and `rate_limited` without retrying.
- Claude calls go through `await claude.use("sample")` and `sample.json(...)`. Handle `null` (hide Claude features), rejection codes `not_granted` (hide) and `rate_limited` (back off, never loop). Ask for strict JSON, then validate and clamp every field before applying. Always have a random-flip fallback.
- Capabilities are declared on the artifact after publishing: `downloads`, `sample`, `ui: {claims: "all"}`.
- IndexedDB and localStorage always inside try/catch. The app must work with storage blocked.
- Under 16 MB total. Sounds as WAV or MP3 only, CC0 or made in code, each listed in `sounds/CREDITS.md`.
- Sample length capped at 90 seconds (longer files are cut, with a message).

## Design rules

- Looks like a serious audio tool: restrained, flat, precise. One accent colour (signal orange `--accent`), neutral greys, black ink. Light and dark themes from `prefers-color-scheme` and the viewer's `data-theme`.
- No emojis anywhere: UI, copy, code comments, commits, docs. `npm run check` enforces this.
- No AI-template looks: no purple gradients, glassmorphism, glows, hero sections, cards with accent bars, monospace eyebrows.
- No music theory words in the UI (no key names, chord symbols, "BPM" as a main label, "semitone", "scale", "octave"). Use plain words: "higher/lower", "faster/slower", "steps". `npm run check` scans `index.html` and `js/ui/` for a banned list.
- 44px minimum touch targets. Works at 360px wide and on desktop. Two exceptions: song clips are as wide as they sound (they are 45px tall, and zoom makes them wider), and rows of the melody grid are 30px tall so two full runs of notes fit on a phone. Visible focus. Respects `prefers-reduced-motion`.
- The song is the workspace. Do not add tabs or pages: a new tool opens in the editor under the song, and finer controls go behind More.
- Screens (`.screen`: song, waveforms, position) are dark in both themes; the body around them is flat grey. On phones the transport is fixed at the bottom.
- Pads must feel instant: trigger on `pointerdown`, not `click`; visual feedback in the same frame.

## Structure

```
index.html              App shell (Stage 1)
css/app.css             All app styles, tokens at the top
js/config.js            APP_NAME, limits, key map, defaults
js/main.js              Boots the app, wires UI to the engine and state
js/state.js             Project state: sounds (each with chops and 16 pads), song (tracks of clips), brush; change events
js/store.js             IndexedDB auto-save, all calls guarded
js/history.js           Undo and redo as project snapshots
js/arrange.js           Putting sounds in the song: free track, song length, filling with a loop, the starter song
js/flip.js              Flip it: prompt, cleaning Claude's answer, random plan, applying a plan
js/claude.js            Guarded access to the viewer's sample and downloads capabilities
js/drums.js             The beat: rows, steps, kits, ready-made beats, cleaning
js/drumkit.js           55 starter hits, 7 kits, 28 beats as data (also the drum loops in the library)
js/tune.js              The melody part: moods, stacks, fitting notes, random tunes, prompt, cleaning
js/effects.js           The 14 effects as data: knobs, presets, ready-made chains, cleaning
js/plugin.js            Describe it: prompt, cleaning Claude's answer, word-matched fallback
js/share.js             Copy project: project to text (FLIPLAB1:) and back, validated
js/audio/engine.js      AudioContext and live pad voices
js/audio/voice.js       One chop with its pad settings, ready to play; shared by live and offline
js/audio/mixer.js       Track buses, moves, master level and limiter; shared by live and offline
js/audio/stretch.js     Time-stretch without pitch change (WSOLA) and seamless loop seams
js/audio/worklets.js    Audio worklets: moves (stutter, half and double time, tape stop), crush, punch
js/audio/drums.js       13 drum synths. Pure, runs in Node
js/audio/synths.js      7 pitched instruments. Pure, runs in Node
js/audio/pack.js        Starter sounds: beats, tunes and hits, rendered on demand
js/audio/beat.js        Plays drum rows: rolls, hat choke, sliding 808
js/audio/notes.js       Plays melody notes from instruments or your own chop
js/audio/key.js         Best guess at the notes a sound is built from. Pure, runs in Node
js/lab.js               The 7 sound lab tools as data: controls, ready-made scratches, cleaning
js/audio/lab.js         The sound lab tools as pure functions. Runs in a worker or Node
js/audio/lab.worker.js  Worker wrapper for lab.js
js/audio/labrun.js      Worker client with main-thread fallback
js/audio/scratch.js     Needle on a record; shared by the live worklet and the offline render
js/audio/scratch.worklet.js  Live scratching on the audio thread
js/audio/turntable.js   Loads the scratch worklet and drives it from a drag
js/audio/fx.js          Builds a chain of effects from its settings; shared by live and offline
js/audio/swell.js       "Swell into it": backwards echo that rises into the sound
js/audio/features.js    Plain description of each chop (length, loudness, brightness) for Flip it
js/audio/mp3.js         MP3 export with lamejs, loaded on demand, pinned and fingerprint-checked
js/audio/ticks.js       The app's own small sounds, never part of the song
js/audio/zip.js         Minimal ZIP writer for export
js/audio/decode.js      File to AudioBuffer, 90 s cap, mono/stereo handling
js/audio/demo.js        Code-made demo loop and demo bass (CC0, no files)
js/audio/song.js        Song player (look-ahead scheduler, per-track buses) and offline song render
js/audio/chop.js        Chop points: equal slices, from hits, from a beat grid
js/audio/analysis.js    Hit detection (spectral flux), tempo, beat grid. Pure, runs in worker or Node
js/audio/analysis.worker.js  Worker wrapper for analysis.js
js/audio/analyser.js    Worker client with main-thread fallback
js/audio/wav.js         WAV encoder (16-bit PCM)
js/ui/dom.js            Small helpers: lookup, escaping, two-tap buttons, slider fields
js/ui/strip.js          Settings of the selected clip, track or move under the song
js/ui/moves.js          Row of moves: hold to try, tap to choose for placing
js/ui/flipbox.js        Flip it form
js/ui/project.js        Project dialog: export, song to sound, copy, paste, new
js/ui/beatbox.js        Drum machine view: step grid, step editor, row settings
js/ui/roll.js           Melody view: note grid, stacks, moods, writing
js/ui/rack.js           Effects view: what they are on, the chain, Describe it, saved chains
js/ui/welcome.js        First visit: Pick a sound, Flip it, Add drums
js/ui/labbox.js         Sound lab view: tools, sliders, scratching, keeping results
js/ui/packbox.js        Loops and sounds dialog (the library)
js/ui/waveform.js       Canvas waveform: zoom, scroll, draggable chop markers
js/ui/pads.js           16-pad grid, keyboard map, per-pad mini waveforms
js/ui/inspector.js      Selected pad controls (reverse, loop, pitch, speed, trim, fades, filter, volume, pan)
js/ui/sounds.js         Row of the project's sounds, pick and remove (two taps)
js/ui/timeline.js       Song view: tracks, clips, place by tap, drag to move, keyboard, playhead
lab/                    Stage 0 platform test page (throwaway, publishable on its own)
sounds/CREDITS.md       Licence and source of every shipped sound
scripts/serve.mjs       Zero-dependency static server
scripts/check.mjs       Repo checks: no emojis, allowed CDNs only, no theory words
scripts/shot.mjs        Quick phone and desktop screenshots while building
tests/font.js           Saves the app's font and the MP3 encoder once so tests do not need the network each time
scripts/make-fixtures.mjs  Writes test WAV files into tests/fixtures
tests/                  Playwright specs
tests/unit/             Node unit tests (node --test): analysis accuracy, stretch, zip, share codes, flip plans
docs/                   Stage results, screenshots
```

## Commands

```
npm install                  # dev tooling only (Playwright)
npx playwright install chromium
npm run serve                # http://127.0.0.1:5173/  (lab at /lab/)
npm run check                # repo rules
npm run test:unit            # analysis accuracy, Node only, no browser
npm test                     # check + unit + all Playwright tests
npm run screenshots          # refresh docs/screenshots at 390x844 and 1440x900
```

In a Claude Code cloud container the preinstalled Chromium does not match the pinned Playwright. Run with a git-ignored local config that sets `launchOptions.executablePath: '/opt/pw-browsers/chromium'` (for example `pw.local.config.mjs`, excluded in `.git/info/exclude`). The lab test needs cdnjs, which those containers block.

## Git workflow

- `main` is protected by habit: work on a branch, open a PR, Subham merges.
- Small commits with plain imperative messages, no emojis, no attribution lines.
- Repo: private GitHub repo `subhamdas29/sample-flipper`. Nothing is published publicly. Artifacts are published private to the owner only.
- Stage PRs all target `main`. A stage branch starts from the previous stage's branch, so its PR also shows the earlier stage's commits until that one is merged. Merge them in order.

## Artifacts (private to Subham)

- App: "Fliplab", slug `1c3e0ce6-8541-4633-acd6-268972ef85ab`, https://claude.ai/artifact/4VGv9tksJW9LrbBqAg3dra . Republish the shipped files (index.html, css/, js/, sounds/) to this same slug after each stage, with `publish_files` and the live version as base_version. Keep paths identical to the repo.
- Stage 0 test bench: slug `b8b0e673-50f3-4f35-ae63-9079dde052c1`, https://claude.ai/artifact/Pomqy6K5BJ3iKXFE7aYxme

## Decisions log

Newest last. Add a line whenever a technical or design choice is made.

- 2026-12-20: Pads use raw Web Audio (`AudioBufferSourceNode`), not Tone.js players. Lowest latency, no library load before the first sound. Tone.js is loaded lazily later for GrainPlayer time-stretch and effects.
- 2026-12-20: Tone.js pinned to 15.5.73 from cdnjs (released 2026-11-20, a month old at pin time).
- 2026-12-20: Pitch in the foundation is tape-style (playbackRate), labelled "Pitch" in steps. Pitch without speed change comes with GrainPlayer.
- 2026-12-20: Reverse uses a precomputed reversed copy of the whole sample, so any chop reverses with no per-hit work.
- 2026-12-20: Every voice gets 3 ms fades at both edges to avoid clicks at chop boundaries.
- 2026-12-20: Decoding uses an OfflineAudioContext at 44.1 kHz so files decode before the first tap. Demo loop is rendered the same way, so the app opens already chopped with no tap needed to see it.
- 2026-12-20: Demo sample is a 2-bar loop made in code (no file, CC0 by construction), chopped into 16 slices.
- 2026-12-20: Pad keys use the MPC layout: 1234 / QWER / ASDF / ZXCV, top row is pads 1 to 4.
- 2026-12-20: Sliders (native range inputs, styled) instead of rotary knobs for per-pad controls: better on touch, keyboard accessible for free. Revisit knobs in Stage 2 for effects.
- 2026-12-20: Type is Inter (Google Fonts) with tabular numbers for readouts; system-ui fallback. Accent is signal orange on neutral grey, in the spirit of hardware samplers.
- 2026-12-20: Dev server is a 60-line Node script, not a package, to keep devDependencies to Playwright only.
- 2026-12-20: Export format changes from WAV to a .zip holding the WAV, because the downloads capability refuses .wav (allowlist in contract 0.2.111). MP3 via lamejs later. Confirmed in the viewer: .wav fails with rejected_extension, .zip saves.
- 2026-12-20: The Stage 0 lab is self-contained (own tiny WAV and ZIP writers) so it can be created as its own artifact without the app's files.
- 2026-12-20: Test fixtures are generated by `scripts/make-fixtures.mjs` in Playwright's global setup rather than committed (the 95 s fixture is 4 MB).
- 2026-12-20: App named Fliplab. Display name changed; code slug and IndexedDB name kept as `sample-flipper` so saved projects still load.
- 2026-12-20: Stage 0 owner run on Android (Claude app) passed everything except the expected .wav refusal: AudioWorklet and WebAssembly work, so SoundTouch in a worklet is an option for cleaner time-stretch later.
- 2026-12-20: Hit detection is spectral flux on a half-rate, Blackman-Harris, 512-point FFT (23 ms window, 5.8 ms hop), two frames per complex FFT. Hit times are refined on a full-rate first-difference envelope (sharpest rise, then walk back). 90 s of audio analyses in about 1.7 s in Node.
- 2026-12-20: The onset curve keeps its raw scale; peaks need an absolute floor (12 raw units at default sensitivity). Normalising alone turned steady tones into dozens of hits. Measured: steady tones peak near 2, the weakest real hits in the test loops near 450.
- 2026-12-20: Tempo: autocorrelation of the onset curve with beat, two-beat and bar lags, a prior around 115, then a grid-fit check of related tempos (2/3, 3/4, 4/3, 3/2, half, double). Fixes the 4/3 and 2/3 mix-ups a syncopated kick causes. 30 of 30 synthetic loops within 2 percent, hits 30 of 30 within 20 ms.
- 2026-12-20: A fresh upload is chopped by hits automatically. The demo stays on 16 equal slices. Hits or beats that find nothing fall back to 8 equal parts with a message.
- 2026-12-20: Tempo is shown as "Tempo 92" with a tooltip, not "BPM", following the no-theory-words rule.
- 2026-12-19: Several sounds per project and a song timeline come before the pattern lane, from Subham's feedback (one sample only, chops could not be played together as a song). The planned 1 to 4 bar pattern lane grows into this arrangement view rather than being built separately.
- 2026-12-19: Each sound keeps its own chop points, chop mode, 16 pads and selected pad. The waveform, pads and inspector edit the active sound; `project.points`, `pads` and friends read from it, so sampler code did not change.
- 2026-12-19: A clip is a reference, not a copy: {sound, pad, step}, pad -1 meaning the whole sound between its outer markers. Clips follow their pad's live settings and chops, like FL Studio pattern clips. A clip whose pad no longer exists after a re-chop stays, drawn dashed and silent.
- 2026-12-19: Song grid is 16 steps to a bar; length 1, 2, 4, 8 or 16 bars; tempo 60 to 180, default 92 (the demo's). Clips sound for their full length and overlap freely, on one track or across tracks. Up to 8 tracks, 4 to start.
- 2026-12-19: Song playback uses a look-ahead scheduler (25 ms timer, 120 ms horizon) on the audio clock, with one gain bus per track so mute also silences clips already sounding. Tempo changes mid-play keep the playhead in place. The same clips render offline in `renderSong`, which export will use.
- 2026-12-19: Song view is DOM, not canvas: clips are real buttons (focus, keyboard, screen readers) with a mini waveform each. Tap an empty spot to place the brush, drag to move (pointer capture on the rows), arrows and Delete on a focused clip, Space plays the song. Lanes pan on touch; clips set `touch-action: none` so dragging them does not scroll.
- 2026-12-19: What a tap places (the brush) is the last played pad, or any pad or whole sound picked in the Place menu (a native select, grouped by sound).
- 2026-12-19: Limits: 8 sounds and 300 s of sound per project, to keep decoded audio near 100 MB on phones. Reversed copies are made on first use instead of at load.
- 2026-12-19: A first visit opens with two code-made sounds (Demo loop, Demo bass) and a 4-bar starter song that stacks them, so the timeline makes sense before anything is uploaded. Save format is v2 (sounds, song, brush; audio under `audio:<id>`); v1 saves are upgraded on load.
- 2026-12-19: Removing a sound asks for a second tap (no confirm dialogs in artifacts) and removes its clips. The last sound cannot be removed.
- 2026-12-19: On phones the song panel sits between the pads and the pad controls, since it is used more than the controls.
- 2026-12-22: Time-stretch is our own WSOLA in plain JS, cached per pad, instead of Tone.js GrainPlayer. No library, the same result live and in export, and tests can measure it. Tone.js is no longer planned.
- 2026-12-22: Pitch and speed move together like tape unless "Separately from pitch" is on. A sound set to follow the song tempo is stretched for clips only; pads keep their own speed.
- 2026-12-22: One Mixer builds the audio graph for both live playback and offline render, so an export sounds like what was heard.
- 2026-12-22: Whole-mix tools are "moves", placed on their own row of the song like clips and also playable by holding a button. Stutter, half time, double time and tape stop share one worklet; the filter moves use native filters. If worklets fail to load, the rest of the app still works.
- 2026-12-22: Flip it asks Claude for strict JSON, and every field is clamped before use. Any failure (missing, refused, busy, bad JSON) gives a random flip and says so. Undo brings the old loop back.
- 2026-12-22: Undo keeps project snapshots without audio. A run of changes to one control is one step.
- 2026-12-22: Copy project holds settings and names, not audio. A missing sound opens as a silent stand-in and fills in when a file of the same name is added.
- 2026-12-22: Save format stays v2; new fields are optional and checked on load.
- 2026-12-22: `ui: {claims: "all"}` hides the viewer's own share row, so the header carries the viewer's people, comment and share elements.
- 2026-12-22: The app has views (Sample, Drums, Effects) in a bar that stays at the top with one Play button. The song is always below the view.
- 2026-12-22: Drums are one looping beat of 1, 2 or 4 bars under the song, switched on or off per song bar, rather than drum clips. Step loudness, roll, pitch, timing and slide are edited in "Edit steps" mode, so a plain tap always switches a step.
- 2026-12-22: Drums, instruments and starter sounds are synthesised in code when needed. Nothing to download or license. Starter sounds save only their name and are made again on load.
- 2026-12-22: Effects are plain data (type, on, whole-number knobs) and one `Chain` builds them for live and offline. They sit on the mix, all drums, a drum row, a track or a pad, up to 8 each.
- 2026-12-22: A ready-made beat sets the song tempo only when the song has no clips; otherwise it says its usual tempo.
- 2026-12-22: Sounds made in the app (a pad, a swell, the whole song) are stored as WAV bytes like uploads.
- 2026-12-22: The font loads after the app has started, so a slow connection cannot hold the app up. Tests serve a saved copy of it.
- 2026-12-22: Messages that arrive within 1.5 s of each other are shown together, so one no longer hides another.
- 2026-12-22: Changes save 0.4 s after an edit, or at once when the page goes out of sight, since phones may close it then.
- 2026-12-22: Notes are stored as steps above a home note (0 to 24), not as pitches. Changing the mood keeps each note's place among the seven that fit; moving the tune changes only the home note.
- 2026-12-22: What musicians call chords are "Stacks" in the UI, named by number and feel ("1 Bright", "6 Sad", "7 Tense"). Every mood has exactly seven notes so the mapping between moods never loses anything.
- 2026-12-22: Match my sample folds strong frequencies onto twelve notes and compares them with listening profiles. Tunes score above 0.8 and beats alone below 0.7, so under 0.74 it says it found nothing. 24 of 24 made-up tunes matched, half of them under drums.
- 2026-12-22: Human feel is worked out from each note's place, not from chance, so an export matches playback.
- 2026-12-22: Claude writes tunes as counts from the home note, so its answer always fits the mood after clamping. A failed answer gives a random tune and says so.
- 2026-12-22: MP3 export uses lamejs 1.2.1 (LGPL-3.0, unmodified) from jsdelivr, loaded only on the first MP3 export, with an integrity hash. 192 kbps, encoded in slices so the page stays responsive. If the viewer refuses .mp3, the MP3 goes out in a zip.
- 2026-12-22: The first visit shows three buttons that do the real thing (Pick a sound, Flip it, Add drums). They go away when all three are done or on Skip, and never return on that device.
- 2026-12-22: App sounds are one soft tick on switches and a sweep on a flip. They stay silent while the song plays, go straight to the speakers and can be turned off in Project.
- 2026-12-22: iPhones get `audioSession.type = 'playback'` where supported, plus one tip about silent mode.
- 2026-12-22: Sound lab tools are pure functions from audio to audio, run in a worker. The result is an ordinary new sound (stored as WAV), so nothing downstream had to change. Chance is seeded: the same settings always give the same sound.
- 2026-12-22: Plain names in the lab: Cloud (granular), Tiny loop (micro-sampling), Wave sweep (wavetable), Talking synth (vocoder), Take away (phase inversion), Found sound (foley).
- 2026-12-22: Take away lines the two sounds up by itself (up to half a second apart, either polarity) and matches their level. With no second sound it removes what both ears share.
- 2026-12-22: Scratching shows at most 2.5 s of sound under the finger, or a phone-wide swipe would be too fast to hear. Ready-made scratches cover people who cannot drag.
- 2026-12-22: Tests that render whole songs are split into parts, since tests run side by side but one test does not.
- 2026-12-22: From Subham's feedback that the setup was complicated: the five view tabs are gone. The song is always on top, and one editor (`showView(name)`, or `none`) opens under it from the thing itself: a sound, a clip's Edit sound, the Drums and Melody rows, Effects buttons, Sound lab inside a sound.
- 2026-12-22: Swing, moves, extra tracks and whole-mix effects are behind More; pad sliders behind their own button. Both remember how they were left.
- 2026-12-22: An added sound goes into the song by itself, whole, on a free track. If the song is untouched (empty or still the starter song) it takes the sound's own tempo, so the recording plays unstretched. Otherwise the sound follows the song, except recordings over 30 s, which keep their own speed. Loops of up to 8 bars repeat to the end.
- 2026-12-22: Songs go up to 96 bars, enough for 90 s at tempo 180. The length grows to fit an added sound, and never shrinks by itself except when a flip cuts a song over 16 bars back to 8.
- 2026-12-22: A flip mutes a track that plays the sound whole instead of deleting it, so the original is one tap away. Unmuting makes the song long enough again.
- 2026-12-22: Song tempo is stored to two decimals (shown to one), so a recording and the song can agree exactly.
- 2026-12-22: Drum loops in the library and beats in the drum machine are the same data (`BEATS`), so every new one shows up in both.
- 2026-12-22: Look: a flat grey faceplate with dark screens set into it, edge to edge, no cards. `.screen` only switches the colour scheme, so tokens stay in one place.
