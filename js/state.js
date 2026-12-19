// Project state: the loaded sample, its chop points and the 16 pads' settings.
// Views listen for 'change' events with a `what` detail and redraw what they need.
import { PAD_COUNT, PAD_DEFAULTS, LIMITS, DEFAULT_SLICES, CHOP_MODES } from './config.js';
import { toChops, sanitizePoints } from './audio/chop.js';

const num = (v, [lo, hi], fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function freshPad() {
  return { ...PAD_DEFAULTS };
}

export function sanitizePad(p) {
  const d = PAD_DEFAULTS;
  return {
    reverse: p?.reverse === true,
    pitch: Math.round(num(p?.pitch, LIMITS.pitch, d.pitch)),
    volume: num(p?.volume, LIMITS.volume, d.volume),
    pan: num(p?.pan, LIMITS.pan, d.pan),
  };
}

export class Project extends EventTarget {
  constructor() {
    super();
    this.sample = null; // { name, source: 'demo' | 'upload', duration }
    this.points = [];
    this.pads = Array.from({ length: PAD_COUNT }, freshPad);
    this.selected = 0;
    this.slices = DEFAULT_SLICES; // chop mode: 'hits', 'beats' or a slice count
  }

  emit(what) {
    this.dispatchEvent(new CustomEvent('change', { detail: { what } }));
  }

  get chops() {
    return toChops(this.points);
  }

  chop(index) {
    if (index < 0 || index >= this.points.length - 1) return null;
    return { start: this.points[index], end: this.points[index + 1] };
  }

  setSample(sample, points, slices) {
    this.sample = sample;
    this.points = points;
    if (slices) this.slices = slices;
    if (this.selected >= this.points.length - 1) this.selected = 0;
    this.emit('sample');
  }

  setPoints(points, slices, what = 'points') {
    this.points = points;
    if (slices) this.slices = slices;
    if (this.selected >= this.points.length - 1) this.selected = 0;
    this.emit(what);
  }

  setPad(index, patch) {
    this.pads[index] = sanitizePad({ ...this.pads[index], ...patch });
    this.emit('pad');
  }

  resetPad(index) {
    this.pads[index] = freshPad();
    this.emit('pad');
  }

  select(index) {
    if (index === this.selected) return;
    this.selected = index;
    this.emit('select');
  }

  toJSON() {
    return {
      v: 1,
      sample: this.sample,
      points: this.points,
      slices: this.slices,
      pads: this.pads,
      selected: this.selected,
    };
  }

  /** Apply saved JSON on top of a loaded sample. Ignores anything invalid. */
  restore(saved, duration) {
    if (!saved || saved.v !== 1) return false;
    const points = sanitizePoints(saved.points, duration);
    if (points) this.points = points;
    if (Array.isArray(saved.pads)) {
      this.pads = Array.from({ length: PAD_COUNT }, (_, i) => sanitizePad(saved.pads[i]));
    }
    if (CHOP_MODES.includes(saved.slices)) this.slices = saved.slices;
    if (Number.isInteger(saved.selected) && saved.selected >= 0 && saved.selected < this.points.length - 1) {
      this.selected = saved.selected;
    }
    this.emit('sample');
    return true;
  }
}
