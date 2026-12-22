// Single place for names, limits and defaults. Rename the app here
// (plus <title>, the claude:search meta and the #app-name text in index.html).
// APP_SLUG names the IndexedDB database: changing it loses saved projects.
export const APP_NAME = 'Fliplab';
export const APP_SLUG = 'sample-flipper';

export const SAMPLE_RATE = 44100;
export const MAX_SECONDS = 90;
export const PAD_COUNT = 16;
export const SLICE_CHOICES = [4, 8, 16];
export const CHOP_MODES = ['hits', 'beats', 4, 8, 16];
export const DEFAULT_SLICES = 16;

// Shortest chop allowed when dragging markers, in seconds.
export const MIN_CHOP = 0.02;

// Edge fades on every voice to avoid clicks, in seconds.
export const EDGE_FADE = 0.003;

// MPC-style layout: the top row of keys plays the top row of pads.
export const PAD_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];

// Crossfade at the seam of a looping pad, in seconds.
export const LOOP_FADE = 0.03;

export const PAD_DEFAULTS = Object.freeze({
  reverse: false,
  loop: false,
  keep: false, // true: pitch and speed change separately. false: like tape, they move together
  pitch: 0, // steps
  speed: 1, // times as fast
  trimStart: 0, // part of the chop cut from its start, 0..1
  trimEnd: 0,
  fadeIn: 0, // seconds
  fadeOut: 0,
  filter: 0, // below 0 muffles, above 0 thins out
  volume: 0.8,
  pan: 0,
});

export const LIMITS = Object.freeze({
  pitch: [-12, 12],
  speed: [0.5, 2],
  trimStart: [0, 0.95],
  trimEnd: [0, 0.95],
  fadeIn: [0, 2],
  fadeOut: [0, 2],
  filter: [-1, 1],
  volume: [0, 1],
  pan: [-1, 1],
});

// Several sounds per project. The total length cap keeps decoded audio within phone memory
// (300 s of stereo float audio is about 106 MB).
export const MAX_SOUNDS = 8;
export const MAX_TOTAL_SECONDS = 300;

// Song (arrangement): tracks of clips on a grid of steps, 16 steps to a bar.
export const STEPS_PER_BAR = 16;
export const MAX_TRACKS = 8;
export const DEFAULT_TRACKS = 4;
// Steps of four bars, so a long recording is not followed by much silence.
export const BAR_CHOICES = [1, 2, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 96];
export const SONG_DEFAULTS = Object.freeze({ tempo: 92, bars: 4 });
export const TEMPO_RANGE = [60, 180];
export const MAX_CLIPS_PER_TRACK = 512;

// Moves: things done to the whole mix for a moment. `len` is the length one is placed with, in
// steps. `mode` is the processor's mode (worklets.js), `window` its repeat length in steps.
export const MOVES = Object.freeze({
  muffle: { name: 'Muffle', hint: 'The sound closes up', len: 16, sweep: { filter: 'low', from: 16000, to: 260 } },
  open: { name: 'Open up', hint: 'The sound opens up from muffled', len: 16, sweep: { filter: 'low', from: 260, to: 16000 } },
  thin: { name: 'Thin out', hint: 'The low end drains away', len: 16, sweep: { filter: 'high', from: 40, to: 3000 } },
  stutter8: { name: 'Stutter', hint: 'Repeats a short moment', len: 8, mode: 1, window: 2 },
  stutter16: { name: 'Stutter fast', hint: 'Repeats a shorter moment', len: 4, mode: 1, window: 1 },
  stutter32: { name: 'Stutter buzz', hint: 'Repeats a tiny moment', len: 4, mode: 1, window: 0.5 },
  half: { name: 'Half time', hint: 'Everything at half speed', len: 16, mode: 2, window: 8 },
  double: { name: 'Double time', hint: 'Everything twice as fast', len: 8, mode: 3, window: 4 },
  tape: { name: 'Tape stop', hint: 'Slows down to a halt', len: 4, mode: 4 },
});
