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

export const PAD_DEFAULTS = Object.freeze({
  reverse: false,
  pitch: 0, // steps, -12..12, tape-style for now
  volume: 0.8, // 0..1
  pan: 0, // -1..1
});

export const LIMITS = Object.freeze({
  pitch: [-12, 12],
  volume: [0, 1],
  pan: [-1, 1],
});
