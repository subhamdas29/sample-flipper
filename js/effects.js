// What each effect is: its name, its knobs (all whole numbers, 0 to 100, or a choice from a
// list) and its presets. No audio here; js/audio/fx.js builds the sound. An effect in a chain is
// {id, type, on, p:{knob: value}}.
const amount = (key, label, def, ends) => ({ key, label, def, ...(ends ? { ends } : {}) });
const centre = (key, label, ends) => ({ key, label, def: 50, centre: true, ends });
const choice = (key, label, choices, def = 0) => ({ key, label, choices, def });

export const DELAY_STEPS = [1, 2, 3, 4, 6, 8];
export const WOBBLE_BEATS = [4, 2, 1, 0.5, 0.25];
export const PUMP_BEATS = [2, 1, 0.5];
const WOBBLES = ['One a bar', 'Two a bar', 'Every beat', 'Two a beat', 'Four a beat'];
// Trance gate patterns, one bar of 16 steps each.
export const GATES = ['x.x.x.x.x.x.x.x.', 'xx.xx.xx.xx.xx.x', 'x..x..x.x..x..x.', 'xxx.xx.x.xx.xxx.', 'x...x...x...x.x.'];

export const EFFECTS = Object.freeze({
  eq: {
    name: 'Low, mid, high', hint: 'Turn the low, middle and high parts up or down',
    params: [centre('low', 'Low', ['Less', 'More']), centre('mid', 'Middle', ['Less', 'More']), centre('high', 'High', ['Less', 'More'])],
    presets: { 'More bass': { low: 72, high: 46 }, 'Bright': { low: 45, high: 72 }, 'Phone': { low: 5, mid: 75, high: 12 }, 'Smile': { low: 68, mid: 38, high: 68 } },
  },
  filter: {
    name: 'Filter', hint: 'Muffles or thins the sound, and can move with the beat',
    params: [centre('tone', 'Tone', ['Muffled', 'Thin']), amount('bite', 'Bite', 15), amount('wobble', 'Wobble', 0), choice('rate', 'Wobble speed', WOBBLES, 2)],
    presets: { 'Next door': { tone: 14, bite: 5 }, 'Thin radio': { tone: 78, bite: 20 }, 'Wobble': { tone: 24, bite: 45, wobble: 60, rate: 3 }, 'Slow sweep': { tone: 26, bite: 35, wobble: 55, rate: 0 } },
  },
  reverb: {
    name: 'Reverb', hint: 'Puts the sound in a room',
    params: [choice('room', 'Room', ['Room', 'Hall', 'Plate']), amount('size', 'Size', 45, ['Small', 'Huge']), amount('tone', 'Brightness', 55, ['Dark', 'Bright']), amount('mix', 'Amount', 30)],
    presets: { 'Small room': { room: 0, size: 15, mix: 25 }, 'Big hall': { room: 1, size: 75, tone: 45, mix: 40 }, 'Shiny plate': { room: 2, size: 45, tone: 85, mix: 30 }, 'Far away': { room: 1, size: 95, tone: 30, mix: 75 } },
  },
  delay: {
    name: 'Echo', hint: 'Repeats the sound in time with the song',
    params: [choice('time', 'Gap', DELAY_STEPS.map((s) => `${s} ${s === 1 ? 'step' : 'steps'}`), 2), amount('repeats', 'Repeats', 40), amount('tone', 'Brightness', 50, ['Dark', 'Bright']), choice('style', 'Style', ['Straight', 'Side to side']), amount('mix', 'Amount', 30)],
    presets: { 'Slapback': { time: 0, repeats: 5, mix: 35 }, 'Side to side': { time: 2, repeats: 50, style: 1, mix: 35 }, 'Long trail': { time: 4, repeats: 75, tone: 30, mix: 40 } },
  },
  dirt: {
    name: 'Distortion', hint: 'Warm, crunchy or broken',
    params: [choice('kind', 'Kind', ['Warm', 'Crunchy', 'Broken']), amount('drive', 'Drive', 35), amount('tone', 'Brightness', 65, ['Dark', 'Bright']), amount('mix', 'Amount', 100)],
    presets: { 'Warm tape': { kind: 0, drive: 25, tone: 55 }, 'Crunch': { kind: 1, drive: 45, tone: 60 }, 'Blown speaker': { kind: 2, drive: 70, tone: 40, mix: 80 } },
  },
  crush: {
    name: 'Old computer', hint: 'Low quality, like an old game or sampler', worklet: true,
    params: [amount('grit', 'Grit', 45), amount('rate', 'Low quality', 40), amount('mix', 'Amount', 100)],
    presets: { 'Old sampler': { grit: 25, rate: 28 }, 'Old game': { grit: 60, rate: 55 }, 'Broken': { grit: 85, rate: 80, mix: 80 } },
  },
  comp: {
    name: 'Compressor', hint: 'Evens out loud and quiet, for a tighter sound',
    params: [amount('squash', 'Squash', 45), amount('speed', 'Speed', 60, ['Slow', 'Fast'])],
    presets: { 'Gentle glue': { squash: 25, speed: 35 }, 'Tight': { squash: 50, speed: 70 }, 'Flattened': { squash: 95, speed: 90 } },
  },
  punch: {
    name: 'Punch', hint: 'Makes the start of each hit stand out, or softens it', worklet: true,
    params: [centre('attack', 'Hit', ['Softer', 'Harder']), centre('body', 'Tail', ['Shorter', 'Longer'])],
    presets: { 'Snap': { attack: 85, body: 45 }, 'Tight and dry': { attack: 65, body: 15 }, 'Soft': { attack: 15, body: 60 } },
  },
  chorus: {
    name: 'Chorus', hint: 'Doubles the sound with a slow shimmer',
    params: [amount('rate', 'Speed', 25), amount('depth', 'Depth', 45), amount('mix', 'Amount', 45)],
    presets: { 'Shimmer': { rate: 20, depth: 40, mix: 45 }, 'Under water': { rate: 45, depth: 90, mix: 80 }, 'Fast vibrato': { rate: 80, depth: 35, mix: 100 } },
  },
  wide: {
    name: 'Width', hint: 'Narrower or wider between the speakers',
    params: [centre('width', 'Width', ['Middle', 'Wide']), amount('spread', 'Spread', 25)],
    presets: { 'Wide': { width: 75, spread: 40 }, 'Very wide': { width: 100, spread: 80 }, 'Middle only': { width: 0, spread: 0 } },
  },
  pump: {
    name: 'Pump', hint: 'Ducks the sound on the beat, like dance music',
    params: [choice('every', 'Every', ['2 beats', 'Beat', 'Half beat'], 1), amount('depth', 'Depth', 65), amount('length', 'Length', 55, ['Short', 'Long'])],
    presets: { 'Dance floor': { every: 1, depth: 80, length: 60 }, 'Light breathing': { every: 1, depth: 35, length: 70 }, 'Double': { every: 2, depth: 65, length: 60 } },
  },
  gate: {
    name: 'Chopper gate', hint: 'Cuts the sound into a rhythm',
    params: [choice('pattern', 'Rhythm', ['Even', 'Triplet feel', 'Rolling', 'Busy', 'Sparse']), amount('depth', 'Depth', 100), amount('smooth', 'Softness', 15)],
    presets: { 'Even chop': { pattern: 0, depth: 100 }, 'Rolling': { pattern: 2, depth: 90, smooth: 30 } },
  },
  lofi: {
    name: 'Old record', hint: 'Dust, wobble and worn-out highs',
    params: [amount('wobble', 'Wobble', 35), amount('dust', 'Dust', 30), amount('worn', 'Worn', 45)],
    presets: { 'Dusty vinyl': { wobble: 30, dust: 45, worn: 45 }, 'Warped tape': { wobble: 80, dust: 10, worn: 55 }, 'Attic find': { wobble: 50, dust: 80, worn: 85 } },
  },
  ring: {
    name: 'Robot', hint: 'Metallic, robotic tones',
    params: [amount('tone', 'Pitch', 40, ['Low', 'High']), amount('mix', 'Amount', 55)],
    presets: { 'Robot': { tone: 30, mix: 70 }, 'Bell': { tone: 75, mix: 50 }, 'Tremble': { tone: 0, mix: 80 } },
  },
});

export const MAX_FX = 8;

/** Ready-made chains: name -> [[type, knobs], ...]. */
export const CHAINS = Object.freeze({
  'Late night': [['filter', { tone: 34 }], ['lofi', { wobble: 30, dust: 25, worn: 35 }], ['reverb', { room: 1, size: 55, tone: 40, mix: 30 }]],
  'Radio': [['eq', { low: 5, mid: 72, high: 25 }], ['dirt', { kind: 1, drive: 30, tone: 60 }], ['comp', { squash: 60 }]],
  'Under water': [['filter', { tone: 14, bite: 30, wobble: 25, rate: 0 }], ['chorus', { rate: 35, depth: 85, mix: 70 }], ['reverb', { room: 1, size: 60, tone: 25, mix: 35 }]],
  'Dance floor': [['pump', { every: 1, depth: 75 }], ['wide', { width: 70 }], ['comp', { squash: 45 }]],
  'Old game': [['crush', { grit: 55, rate: 50 }], ['delay', { time: 1, repeats: 30, mix: 20 }]],
  'Hard drums': [['punch', { attack: 80, body: 40 }], ['dirt', { kind: 1, drive: 40, mix: 60 }], ['comp', { squash: 65, speed: 75 }]],
  'Space': [['delay', { time: 4, repeats: 65, style: 1, mix: 35 }], ['reverb', { room: 1, size: 95, tone: 60, mix: 55 }]],
  'Finished mix': [['eq', { low: 55, mid: 48, high: 56 }], ['comp', { squash: 28, speed: 35 }], ['wide', { width: 58, spread: 10 }]],
});

let count = 0;
export const fxId = () => `f${Date.now().toString(36)}${(count++).toString(36)}`;

/** Knob values for a type, filled in and clamped. Anything odd becomes the default. */
export function cleanKnobs(type, raw) {
  const out = {};
  for (const d of EFFECTS[type].params) {
    const v = raw?.[d.key];
    const top = d.choices ? d.choices.length - 1 : 100;
    out[d.key] = typeof v === 'number' && Number.isFinite(v) ? Math.min(top, Math.max(0, Math.round(v))) : d.def;
  }
  return out;
}

export const freshFx = (type, p) => ({ id: fxId(), type, on: true, p: cleanKnobs(type, p) });

const plain = /^[A-Za-z0-9_-]{1,64}$/;

/** A chain from anywhere (a save, pasted text, Claude), made safe. */
export function cleanChain(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.filter((f) => typeof f?.type === 'string' && Object.hasOwn(EFFECTS, f.type)).slice(0, MAX_FX).map((f) => {
    const id = typeof f.id === 'string' && plain.test(f.id) && !seen.has(f.id) ? f.id : fxId();
    seen.add(id);
    return { id, type: f.type, on: f.on !== false, p: cleanKnobs(f.type, f.p) };
  });
}

export const chainFrom = (list) => list.map(([type, p]) => freshFx(type, p));

export function knobText(d, v) {
  if (d.choices) return d.choices[v];
  if (!d.centre) return `${v}%`;
  return v === 50 ? 'Off' : `${v > 50 ? '+' : '\u2212'}${Math.abs(v - 50) * 2}%`;
}

/** Seconds a chain keeps sounding after its input stops. */
export function chainTail(list, tempo) {
  let tail = 0;
  for (const { type, on, p } of list || []) {
    if (!on) continue;
    if (type === 'reverb') tail += reverbSeconds(p);
    else if (type === 'delay') {
      const gap = (DELAY_STEPS[p.time] * 60) / tempo / 4;
      tail += gap * Math.min(24, 1 + Math.log(0.01) / Math.log(Math.max(0.02, p.repeats * 0.009)));
    } else tail += 0.05;
  }
  return tail;
}

export const reverbSeconds = (p) => 0.25 + (p.size / 100) ** 2 * 5.5;
