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
  Live: ['kick-round', 'snare-classic', 'clap-hand', 'hat-clean', 'open-splash', 'rim-stick', 'shaker-egg', 'sub-short'],
  Percussion: ['kick-deep', 'conga-slap', 'clap-hand', 'hat-tick', 'conga-open', 'rim-wood', 'shaker-egg', 'sub-smooth'],
  Drill: ['kick-knock', 'snare-bright', 'clap-dry', 'hat-sizzle', 'open-short', 'rim-click', 'bell-dull', 'sub-sliding'],
});

/** A beat from its rows by letter. Spaces are only for reading; a row of one bar is played twice. */
function loop(kit, tempo, swing, parts, sub = {}, slides = []) {
  const letters = ['k', 's', 'c', 'h', 'o', 'r', 'x', 'b'];
  const rows = letters.map((l) => (parts[l] || '').replaceAll(' ', '')).map((r) => (r.length === 16 ? r + r : r));
  return { kit, tempo, swing, rows, sub, slides };
}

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
  'Slow jam': loop('Lo-fi', 68, 0.3, { k: 'X... ...x ..X. ....', s: '.... X... .... X..o', h: 'x.o. x.o. x.oo x.o.', x: '..o. ..o. ..o. ..o.', b: 'X... .... ..x. ....' }),
  'Slow and heavy': loop('Boom bap', 74, 0.15, { k: 'X... ..x. .... .x.. X... ..x. x... ....', s: '.... .... X... .... .... .... X... ..o.', h: 'x.x. x.x. x.x. x.x.', o: '.... .... .... .... .... .... .... ..x.' }),
  'Rainy day': loop('Lo-fi', 82, 0.55, { k: 'X..x .... ..X. .... X... ..x. ..X. ....', s: '.... x... .... x..o', h: 'x.o. x.o. x.o. x.oo', r: '.... ...o .... .... ..o. .... .... .o..' }),
  'Head nod': loop('Boom bap', 86, 0.45, { k: 'X..x .... ..X. .... X..x ..x. ..X. ...x', s: '.... X... .... X..o', h: 'x.o. x.o. x.o. x.o.', o: '.... .... .... .... .... .... .... ..x.' }),
  'Island bounce': loop('House', 94, 0, { k: 'X... X... X... X...', s: '...x ..x. ...x ..x.', h: 'o.o. o.o. o.o. o.o.', x: 'x.oo x.oo x.oo x.oo', b: 'X... ..x. X... ..x.' }),
  Shuffle: loop('Live', 96, 0.66, { k: 'X... ..x. X... ...x', s: '.... X... .... X...', h: 'x.xx x.xx x.xx x.xx' }),
  'Old school': loop('Boom bap', 98, 0.2, { k: 'X... ..x. X... .... X..x ..x. X... ..x.', s: '.... X... .... X...', c: '.... .... .... .... .... .... .... X...', h: 'x.x. x.x. x.x. x.x.' }),
  Dancehall: loop('Percussion', 100, 0, { k: 'X..x ..X. X..x ..X.', s: '.... ..x. .... ..x. .... ..x. ...x ..xx', c: '...X .... ...X ....', h: 'x.x. x.x. x.x. x.x.', x: 'o.oo o.oo o.oo o.oo' }),
  'Funk pocket': loop('Live', 102, 0.15, { k: 'X.x. .... ..X. .x.. X.x. ...x ..X. ....', s: '.... X..o .o.. X..o', h: 'x.x. x.x. x.x. x.x.', o: '.... .... .... .... .... .... .... ..x.' }),
  'Afro groove': loop('Percussion', 108, 0.1, { k: 'X... ..x. ..X. ....', s: '..x. .x.. x..x ..x.', o: '.... x..x .... x.x.', r: 'x..x ..x. ..x. x...', x: 'x.ox x.ox x.ox x.ox' }),
  'Classic break': loop('Live', 110, 0.12, { k: 'X.X. .... ..XX .... X.X. .... ..X. ....', s: '.... X..o .o.. X..o .... X..o .o.. ..X.', h: 'x.x. x.x. x.x. x.x.', o: '.... .... .... .... .... .... .... x...' }),
  Disco: loop('Live', 116, 0, { k: 'X... X... X... X...', s: '.... X... .... X...', h: 'x.o. x.o. x.o. x.o.', o: '..x. ..x. ..x. ..x.', x: 'xoxo xoxo xoxo xoxo' }),
  'Straight rock': loop('Live', 120, 0, { k: 'X... ..x. X... .... X... ..x. X.x. ....', s: '.... X... .... X... .... X... .... X.xX', h: 'X.x. X.x. X.x. X.x.' }),
  'Deep house': loop('House', 121, 0.15, { k: 'X... X... X... X...', c: '.... X... .... X...', h: '.... ..x. .... ..x.', o: '..x. ..x. ..x. ..x.', r: '...x .... .x.. ..x.', x: 'oxoo oxoo oxoo oxoo' }),
  'Beach percussion': loop('Percussion', 124, 0, { k: 'X..x X..x X..x X..x', r: 'x..x ..x. ..x. .x..', x: 'xoxo xoxo xoxo xoxo', o: '.... .... .... ..xx' }),
  'Dark phonk': loop('Trap', 128, 0, { k: 'X..x ..x. X..x ....', s: '.... X... .... X...', c: '.... X... .... X...', h: 'x.x. x.x. x.x. x.3.', b: 'X..x ..x. X..x ....' }, { 3: 3, 6: 5, 19: 3, 22: -2 }),
  'Techno drive': loop('House', 130, 0, { k: 'X... X... X... X...', c: '.... x... .... x...', h: 'oooo oooo oooo oooo', o: '..X. ..X. ..X. ..X.', r: '..x. .x.. ..x. .x..', b: '..x. ..x. ..x. ..x.' }),
  'Two step': loop('House', 132, 0.35, { k: 'X... .... ..X. .... X... .... ..X. .x..', s: '.... X... .... X...', h: 'x.xo ..x. x.xo ..xx', r: '...o ..o. .o.. ...o', b: 'X... .... ..x. ....' }),
  'Slow trap': loop('Trap', 136, 0, { k: 'X... .... ..x. .... X... ...x .... ....', c: '.... .... X... ....', h: 'x.x. x.x. x.x. 3.x. x.x. x.2. x.x. x.4.', b: 'X... .... ..x. .... X... ...x .... ....' }, { 10: 3, 16: -4, 23: -2 }),
  'Dark drill': loop('Drill', 140, 0, { k: 'X..x .... ..x. .... X... ..x. ...x ....', s: '.... ..X. .... ..X. .... ..X. .... .X..', h: 'x..x ..x. x..x ..3.', x: '.... .... .... .... x... .... .... ....', b: 'X..x .... ..x. .... X... ..x. ...x ....' }, { 3: 0, 10: 7, 16: -5, 22: -2, 27: 3 }, [10, 27]),
  'Rolling trap': loop('Trap', 150, 0, { k: 'X... ..x. ..x. .... X..x .... ..x. ....', c: '.... .... X... ....', h: 'x.x. 2.x. x.3. x.x. x.x. 2.x. x.4. 3.2.', o: '.... .... .... ..x. .... .... .... ....', b: 'X... ..x. ..x. .... X..x .... ..x. ....' }, { 10: 5, 16: -2, 26: 3 }),
  'Fast break': loop('Live', 165, 0.08, { k: 'X.X. .... ..X. .... X.X. .... ..X. ....', s: '.... X..o .o.. X..o .... X..o .oX. ..X.', h: 'x.x. x.x. x.x. x.x.' }),
  'Night runner': loop('Live', 174, 0, { k: 'X... .... ..X. .... X... .... ..X. ..x.', s: '.... X... .... X... .... X..o .... X...', h: 'x.x. x.x. x.x. x.x.', x: 'oooo oooo oooo oooo', b: 'X... .... ..x. ....' }),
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
