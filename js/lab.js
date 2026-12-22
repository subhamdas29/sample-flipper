// The sound lab as data: each tool, its controls, and what else it needs. The sound work is in
// js/audio/lab.js.
const pct = (v) => `${v}%`;
const secs = (v) => `${v} s`;
const steps = (v) => (v === 0 ? 'Original' : `${v > 0 ? '+' : ''}${v}`);
const knob = (key, label, min, max, value, text = pct, ends) => ({ key, label, min, max, step: 1, value, text, ends });

export const LAB_TOOLS = Object.freeze({
  cloud: {
    name: 'Cloud',
    about: 'Breaks the sound into tiny grains and scatters them. Good for soft beds of sound.',
    knobs: [
      knob('at', 'Where in the sound', 0, 100, 20),
      knob('move', 'Move through it', 0, 100, 40, pct, ['Frozen', 'To the end']),
      knob('size', 'Grain size', 10, 400, 140, (v) => `${v} ms`),
      knob('scatter', 'Scatter', 0, 100, 35),
      knob('pitch', 'Higher or lower', -24, 24, 0, steps),
      knob('seconds', 'Length', 1, 12, 5, secs),
    ],
  },
  tone: {
    name: 'Tiny loop',
    about: 'Loops a sliver of the sound so fast that it turns into a tone.',
    knobs: [
      knob('at', 'Where in the sound', 0, 100, 10),
      knob('size', 'Loop size', 2, 150, 10, (v) => `${v} ms`, ['Higher tone', 'Lower, then a buzz']),
      knob('move', 'Move through it', 0, 100, 10, pct, ['Frozen', 'To the end']),
      knob('seconds', 'Length', 1, 8, 2, secs),
    ],
  },
  sweep: {
    name: 'Wave sweep',
    about: 'Plays the sound as a synth, sweeping through its colours. Every note lands in tune.',
    knobs: [
      knob('from', 'Start at', 0, 100, 0),
      knob('to', 'End at', 0, 100, 80),
      knob('pitch', 'Higher or lower', -24, 24, 0, steps),
      knob('trips', 'Sweeps', 1, 16, 2, (v) => `${v}`),
      knob('seconds', 'Length', 1, 8, 3, secs),
    ],
  },
  robot: {
    name: 'Talking synth',
    about: 'Gives one sound the shape of another. Try a voice or a beat on the synth.',
    second: { label: 'Sing it with', none: 'Built-in synth' },
    knobs: [
      knob('pitch', 'Higher or lower', -24, 24, 0, steps),
      knob('clear', 'Clearness', 0, 100, 70),
      knob('air', 'Breath', 0, 100, 30),
      knob('mix', 'How much', 0, 100, 100),
    ],
  },
  scratch: {
    name: 'Scratch',
    about: 'Drag across the sound like a record. Lift to stop, then keep what you played.',
    knobs: [knob('at', 'Where in the sound', 0, 100, 0)],
  },
  takeaway: {
    name: 'Take away',
    about: 'Removes what two sounds share. With a song and its instrumental, the voice is left.',
    second: { label: 'Take away', none: 'The middle of this sound' },
    knobs: [knob('amount', 'How much', 0, 100, 100)],
  },
  found: {
    name: 'Found sound',
    about: 'Turns a tap on a table, keys or a door into a drum.',
    pick: { key: 'kind', label: 'Make a', options: [['kick', 'Kick'], ['snare', 'Snare'], ['hat', 'Hat'], ['shaker', 'Shaker'], ['clean', 'Clean copy']] },
    knobs: [
      knob('punch', 'Punch', 0, 100, 60),
      knob('length', 'Length', 0, 100, 40, pct, ['Short', 'Long']),
      knob('keep', 'Keep the original', 0, 100, 60),
    ],
  },
});

/** Ready-made scratches: where the record is, as [time 0..1, place 0..1]. */
export const SCRATCHES = Object.freeze({
  'Back and forth': { seconds: 2, path: [[0, 0], [0.125, 0.12], [0.25, 0], [0.375, 0.12], [0.5, 0], [0.625, 0.12], [0.75, 0], [0.875, 0.12], [1, 0]] },
  'Quick cuts': { seconds: 2, path: [[0, 0], [0.06, 0.08], [0.12, 0], [0.18, 0.08], [0.25, 0], [0.5, 0.25], [0.56, 0.17], [0.62, 0.25], [0.68, 0.17], [0.75, 0.25], [1, 0]] },
  'Slow drag': { seconds: 3, path: [[0, 0], [0.7, 0.2], [1, 0.02]] },
  'Spin back': { seconds: 2, path: [[0, 0], [0.45, 0.45], [0.55, 0.4], [1, 0]] },
});

/** Settings for a tool: known keys only, inside their range. */
export function cleanLab(key, raw = {}) {
  const tool = LAB_TOOLS[key];
  if (!tool) return null;
  const p = {};
  for (const k of tool.knobs) {
    const v = Number(raw[k.key]);
    p[k.key] = raw[k.key] !== undefined && Number.isFinite(v) ? Math.min(k.max, Math.max(k.min, Math.round(v))) : k.value;
  }
  if (tool.pick) p[tool.pick.key] = tool.pick.options.some(([o]) => o === raw[tool.pick.key]) ? raw[tool.pick.key] : tool.pick.options[0][0];
  return p;
}
