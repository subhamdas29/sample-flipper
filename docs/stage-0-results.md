# Stage 0 results

The test bench lives in `lab/` (open it locally at http://127.0.0.1:5173/lab/). A private copy, visible only to the owner, is on claude.ai as the artifact "Platform test bench" with the `downloads` and `sample` capabilities declared:
https://claude.ai/artifact/Pomqy6K5BJ3iKXFE7aYxme

## Found before testing: WAV is not on the downloads list

The `downloads` capability only saves files whose extension is on its allowlist: `gif png jpg jpeg webp mp4 webm mov txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig ics mp3 m4a tif tiff otf woff2 psd ai sketch step stp stl 3mf`. A `.wav` save is refused with `rejected_extension` (from the runtime type definitions, contract 0.2.111, checked 2026-12-20).

Plan change, pending the in-viewer check below:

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

## In the viewer: to fill in

Open the artifact link, press "Run all quick checks", pick an MP3 and a WAV, press "Ask Claude" (once allowing, once declining in a fresh view), "Save .wav", "Save .zip" and "Save 2 MB" then reload. Press "Copy results" and paste the text below each heading, or fill the table.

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
