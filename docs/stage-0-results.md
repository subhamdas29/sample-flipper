# Stage 0 results

The test bench lives in `lab/` (open it locally at http://127.0.0.1:5173/lab/). A private copy, visible only to the owner, is on claude.ai as the artifact "Platform test bench" with the `downloads` and `sample` capabilities declared:
https://claude.ai/artifact/Pomqy6K5BJ3iKXFE7aYxme

## Found before testing: WAV is not on the downloads list

The `downloads` capability only saves files whose extension is on its allowlist: `gif png jpg jpeg webp mp4 webm mov txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig ics mp3 m4a tif tiff otf woff2 psd ai sketch step stp stl 3mf`. A `.wav` save is refused with `rejected_extension` (from the runtime type definitions, contract 0.2.111, checked 2026-12-20).

Plan change, confirmed in the viewer on 2026-12-20 (`.wav` refused, `.zip` saved):

- Export a `.zip` holding the `.wav` (lossless, what producers want; a store-only zip is about 60 lines of our own code, no library).
- Add `.mp3` later for quick listening (lamejs from jsdelivr, LGPL, loaded unmodified).

## Local results (Chromium 1440x900, Playwright, 2026-12-20)

| Check | Result | Notes |
| --- | --- | --- |
| Tone.js 15.5.73 from cdnjs plays after a tap | Pass | Context running |
| MP3 and WAV decode | Pass (WAV) | WAV fixture tested. MP3 to be tried with a real file in the viewer |
| Uploaded file plays | Pass | |
| Web Worker from a blob URL | Pass | |
| AudioWorklet from a blob URL | Pass | |
| WebAssembly | Pass | Also `instantiateStreaming` from a blob URL |
| Claude JSON | Not testable locally | No Claude runtime outside claude.ai, the page reports this cleanly |
| 5 s offline render | Pass | 5.00 s, not silent |
| Save .wav / .zip | Not testable locally | Needs the viewer |
| IndexedDB 2 MB after reload | Pass | |

## Summary

As owner on Android, every platform part the app depends on works. The only failure is the expected `.wav` refusal, and the `.zip` fallback saves. AudioWorklet and WebAssembly both work, so SoundTouch in a worklet stays an option for cleaner time-stretch later. Still open: the second-account and signed-out runs, the IndexedDB reload check, the declined-consent path, and an MP3 decode confirmed separately from WAV.

## Owner, Claude Android app (2026-12-20, 3:46 AM IST)

POCO M2 Pro, Claude viewer. Reported by Subham.

| Check | Result | Detail |
| --- | --- | --- |
| Tone.js 15.5.73 from cdnjs plays after a tap | Pass | Context running at 48000 Hz |
| Uploaded MP3 and WAV decode | Pass | One result reported: 20.52 s, 2 channels. Which formats were picked was not recorded |
| Uploaded file plays | Pass | Output latency 24 ms |
| Web Worker from a blob URL | Pass | |
| AudioWorklet from a blob URL | Pass | Ran 10 blocks |
| WebAssembly | Pass | `instantiateStreaming` from a blob URL works |
| Claude returns valid JSON (allowed) | Pass | 781 ms |
| Claude declined shows `not_granted` | Not run | |
| Save a 5 second `.wav` | Fail (expected) | `rejected_extension`: `.wav` is not allowed, `zip` and `mp3` are |
| Save the `.wav` inside a `.zip` | Pass | 5.00 s, peak 0.40, 861 KB |
| IndexedDB keeps 2 MB after reload | Saved, reload not checked | The 2 MB save passed; the result after a reload was not reported |

## Still to run

Open the artifact link, run every check, and paste the "Copy results" text here. For the IndexedDB row, press "Save 2 MB", reload, and note the row's text after the reload. For the declined path, open a fresh view, press "Ask Claude" and decline.

| Check | Owner, desktop | Second signed-in account | Signed out, phone |
| --- | --- | --- | --- |
| Tone.js plays | | | |
| MP3 decodes | | | |
| WAV decodes | | | |
| Uploaded file plays (iPhone silent switch off) | | | |
| Web Worker | | | |
| AudioWorklet | | | |
| WebAssembly | | | |
| Claude JSON (allowed) | | | |
| Claude JSON (declined shows not_granted) | | | |
| Save .wav (expected: rejected_extension) | | | |
| Save .zip | | | |
| IndexedDB 2 MB after reload | | | |

Sharing for the second account and the signed-out view is done by the owner from the artifact's share menu on claude.ai.
