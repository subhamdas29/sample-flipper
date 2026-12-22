// Drum data: the starter pack of hits, kits, and beats to start from. Nothing here is a file:
// each hit is a drum synth with settings (js/audio/drums.js).
import { DRUM_DEFAULTS } from './audio/drums.js';

// name: [pitch, length, tone, punch]
const TABLE = {
  kick: { Round: [0, 0.5, 0.3, 0.5], Deep: [-4, 0.85, 0.2, 0.4], Tight: [2, 0.12, 0.45, 0.7], Dusty: [1, 0.3, 0.8, 0.35], Club: [0, 0.45, 0.6, 0.95], Soft: [-2, 0.4, 0.05, 0.1], Knock: [5, 0.25, 0.9, 0.8] },
  sub: { Smooth: [0, 0.6, 0.05, 0.3], Long: [0, 1, 0.25, 0.4], Short: [0, 0.15, 0.3, 0.6], Dirty: [0, 0.65, 0.9, 0.6], Sliding: [0, 0.9, 0.5, 0.35] },
  snare: { Classic: [0, 0.5, 0.5, 0.5], Crisp: [2, 0.3, 0.9, 0.6], Fat: [-5, 0.7, 0.25, 0.7], Tight: [3, 0.1, 0.6, 0.8], Lazy: [-3, 0.6, 0.15, 0.2], Bright: [6, 0.45, 1, 0.5], Long: [-1, 1, 0.5, 0.4] },
  clap: { Hand: [0, 0.4, 0.5, 0.6], Big: [-3, 0.95, 0.4, 0.8], Dry: [2, 0.05, 0.6, 0.9], Dark: [-6, 0.5, 0.1, 0.5], Bright: [5, 0.5, 0.9, 0.6] },
  snap: { Finger: [0, 0.4, 0.5, 0.4], Sharp: [4, 0.15, 0.8, 0.2], Low: [-5, 0.6, 0.2, 0.6] },
  hat: { Clean: [0, 0.35, 0.6, 0.4], Tick: [4, 0.02, 0.9, 0.3], Loose: [-1, 0.85, 0.5, 0.3], Dusty: [-5, 0.4, 0.1, 0.5], Sizzle: [2, 0.6, 1, 0.1] },
  open: { Splash: [0, 0.5, 0.6, 0.3], Short: [2, 0.1, 0.7, 0.4], Long: [-1, 1, 0.6, 0.2], Dark: [-5, 0.5, 0.1, 0.3] },
  rim: { Stick: [0, 0.4, 0.5, 0.4], Wood: [-7, 0.6, 0.15, 0.2], Click: [5, 0.05, 0.9, 0.7], Ring: [2, 1, 0.8, 0.3] },
  shaker: { Egg: [0, 0.4, 0.5, 0.3], Sand: [-3, 0.9, 0.3, 0], Tight: [3, 0.1, 0.8, 0.7] },
  tom: { Mid: [0, 0.5, 0.4, 0.5], Floor: [-7, 0.8, 0.3, 0.5], High: [7, 0.35, 0.5, 0.6] },
  conga: { Open: [0, 0.6, 0.4, 0.4], Low: [-6, 0.8, 0.3, 0.4], Slap: [4, 0.1, 0.9, 0.9] },
  bell: { Cow: [0, 0.5, 0.5, 0.5], Small: [7, 0.2, 0.8, 0.6], Dull: [-5, 0.4, 0.1, 0.4] },
  crash: { Bright: [0, 0.6, 0.6, 0.4], Long: [-2, 1, 0.4, 0.3], Choked: [3, 0, 0.8, 0.8] },
};

const settings = ([pitch, length, tone, punch]) => ({ pitch, length, tone, punch });

/** The starter pack: [{id, name, voice, settings}]. */
export const HITS = Object.freeze(Object.entries(TABLE).flatMap(([voice, list]) =>
  Object.entries(list).map(([name, v]) => ({ id: `${voice}-${name.toLowerCase()}`, name, voice, settings: settings(v) }))));

export const hit = (id) => HITS.find((h) => h.id === id);

/** The eight rows, top to bottom. */
export const ROW_VOICES = ['kick', 'snare', 'clap', 'hat', 'open', 'rim', 'shaker', 'sub'];

export const KITS = Object.freeze({
  'Boom bap': ['kick-dusty', 'snare-fat', 'clap-hand', 'hat-dusty', 'open-dark', 'rim-stick', 'shaker-egg', 'sub-short'],
  Trap: ['kick-tight', 'snare-crisp', 'clap-big', 'hat-tick', 'open-short', 'snap-finger', 'crash-bright', 'sub-dirty'],
  'Lo-fi': ['kick-soft', 'snare-lazy', 'snap-low', 'hat-loose', 'open-dark', 'rim-wood', 'shaker-sand', 'sub-smooth'],
  House: ['kick-club', 'snare-tight', 'clap-bright', 'hat-clean', 'open-splash', 'conga-open', 'shaker-tight', 'sub-short'],
  Drill: ['kick-knock', 'snare-bright', 'clap-dry', 'hat-sizzle', 'open-short', 'rim-click', 'bell-dull', 'sub-sliding'],
});

// Rows in ROW_VOICES order, two bars of 16. X loud, x normal, o soft; 2, 3 and 4 are rolls.
export const BEATS = Object.freeze({
  'Boom bap': { kit: 'Boom bap', tempo: 90, swing: 0.35, rows: ['X.....x...x.....X.....x.x.......', '....X.......X..o....X..o....X...', '', 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.o.', '..............................x.', '', '', ''] },
  'Trap bounce': {
    kit: 'Trap', tempo: 142, swing: 0,
    rows: ['X......x..x.....X......x..x...x.', '', '........X...............X.......', 'x.x.x.x.x.x.3.x.x.x.x.x.x.4.x.2.', '..............x.................', '............o...............o.o.', 'x...............................', 'X......x..x.....X.........x...x.'],
    sub: { 7: 0, 10: 3, 16: -2, 26: -2, 30: 5 },
  },
  'Lo-fi chill': { kit: 'Lo-fi', tempo: 78, swing: 0.5, rows: ['X.....x.o.......X.....x..x......', '....x.......x.......x.......x..o', '', 'x.o.x.o.x.o.x.o.x.o.x.o.x.o.x.o.', '', '..........o.............o.....o.', 'o.o.o.o.o.o.o.o.o.o.o.o.o.o.o.o.', ''] },
  'Four on the floor': { kit: 'House', tempo: 124, swing: 0.1, rows: ['X...X...X...X...X...X...X...X...', '', '....X.......X.......X.......X...', 'o.o.o.o.o.o.o.o.o.o.o.o.o.o.o.o.', '..x...x...x...x...x...x...x...x.', '...o..o....o.......o..o....o.o..', 'oooooooooooooooooooooooooooooooo', ''] },
  'Drill slide': {
    kit: 'Drill', tempo: 142, swing: 0,
    rows: ['X.....x...x.....X..x......x.....', '......X.......X.......X.......X.', '', 'x..x..x.x..x..x.x..x..x.x.3.x.2.', '', '..............o...............o.', '', 'X.....x...x.....X..x......x...x.'],
    sub: { 6: 0, 10: 5, 16: -4, 19: -4, 26: 3, 30: 7 }, slides: [10, 30],
  },
});

const LEVEL = { X: 1, x: 0.8, o: 0.45 };

/** Read a row of a beat into steps. */
export function readSteps(row, pitches = {}, slides = []) {
  const steps = {};
  [...row].forEach((c, i) => {
    if (c === '.') return;
    const roll = Number(c) || 1;
    steps[i] = { v: LEVEL[c] ?? 0.7, roll, pitch: pitches[i] || 0, nudge: 0, slide: slides.includes(i) };
  });
  return steps;
}

export function freshRow(id) {
  const h = hit(id);
  return { voice: h.voice, name: `${h.name}`, ...DRUM_DEFAULTS, ...h.settings, volume: 0.8, pan: 0, mute: false, chop: null, fx: [], steps: {} };
}
