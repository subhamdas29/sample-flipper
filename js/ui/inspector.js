// Controls for the selected pad.
import { PAD_DEFAULTS } from '../config.js';
import { $, sliders } from './dom.js';

export function pitchText(steps) {
  if (!steps) return 'Original';
  return `${steps > 0 ? '+' : '\u2212'}${Math.abs(steps)} ${Math.abs(steps) === 1 ? 'step' : 'steps'}`;
}

export function panText(pan) {
  const p = Math.round(pan * 100);
  if (p === 0) return 'Center';
  return `${Math.abs(p)} ${p < 0 ? 'left' : 'right'}`;
}

const percent = (v) => `${Math.round(v * 100)}%`;
const hundred = { toUi: (v) => Math.round(v * 100), fromUi: (v) => v / 100 };
const seconds = (v) => (v ? `${v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`}` : 'None');
// Fades sit on a curve, so short ones are easy to set.
const curve = { toUi: (v) => Math.round(Math.sqrt(v / 2) * 100), fromUi: (v) => Math.round((v / 100) ** 2 * 2000) / 1000 };

const MAIN = [
  { key: 'pitch', label: 'Pitch', min: -12, max: 12, step: 1, text: pitchText, ends: ['Lower', 'Higher'] },
  // Each half of the speed slider covers a doubling.
  { key: 'speed', label: 'Speed', min: -100, max: 100, step: 5, text: (v) => (v === 1 ? 'Original' : `${v.toFixed(2)}x`), ends: ['Slower', 'Faster'],
    toUi: (v) => Math.round(Math.log2(v) * 100), fromUi: (v) => Math.round(2 ** (v / 100) * 100) / 100 },
  { key: 'filter', label: 'Filter', min: -100, max: 100, step: 1, text: (v) => (Math.abs(v) < 0.02 ? 'Off' : `${Math.abs(Math.round(v * 100))}% ${v < 0 ? 'muffled' : 'thin'}`), ends: ['Muffled', 'Thin'], ...hundred },
  { key: 'volume', label: 'Volume', min: 0, max: 100, step: 1, text: percent, ...hundred },
  { key: 'pan', label: 'Pan', min: -100, max: 100, step: 1, text: panText, ends: ['Left', 'Right'], ...hundred },
  { key: 'trimStart', label: 'Trim start', min: 0, max: 95, step: 1, text: (v) => (v ? percent(v) : 'None'), ...hundred },
  { key: 'trimEnd', label: 'Trim end', min: 0, max: 95, step: 1, text: (v) => (v ? percent(v) : 'None'), ...hundred },
  { key: 'fadeIn', label: 'Fade in', min: 0, max: 100, step: 1, text: seconds, ...curve },
  { key: 'fadeOut', label: 'Fade out', min: 0, max: 100, step: 1, text: seconds, ...curve },
].map((f) => ({ ...f, reset: PAD_DEFAULTS[f.key] }));

export class Inspector {
  /** @param {{onChange:(patch:object)=>void, onPlay:()=>void, onReset:()=>void, onFocus:()=>void}} handlers */
  constructor(handlers) {
    this.root = $('inspector');
    this.title = $('insp-title');
    this.range = $('insp-range');
    this.sliders = sliders($('insp-fields'), 'insp', MAIN, (key, value) => handlers.onChange({ [key]: value }));
    this.sliders.els.get('speed').input.closest('.field').insertAdjacentHTML('beforeend',
      '<label class="check"><input type="checkbox" id="insp-keep"> Separately from pitch</label>');
    this.keep = $('insp-keep');
    this.keep.addEventListener('change', () => handlers.onChange({ keep: this.keep.checked }));
    this.toggles = { reverse: $('insp-reverse'), loop: $('insp-loop') };
    for (const [key, b] of Object.entries(this.toggles)) {
      b.addEventListener('click', () => handlers.onChange({ [key]: b.getAttribute('aria-pressed') !== 'true' }));
    }
    this.buttons = { play: $('insp-play'), reset: $('insp-reset'), focus: $('insp-focus') };
    const { play, reset, focus } = this.buttons;
    play.addEventListener('pointerdown', (ev) => {
      if (ev.button === 0) handlers.onPlay();
    });
    play.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Enter' || ev.key === ' ') && !ev.repeat) {
        ev.preventDefault();
        handlers.onPlay();
      }
    });
    reset.addEventListener('click', handlers.onReset);
    focus.addEventListener('click', handlers.onFocus);
  }

  update(index, pad, chop) {
    this.title.textContent = `Pad ${index + 1}`;
    this.range.textContent = chop
      ? `${chop.start.toFixed(2)} to ${chop.end.toFixed(2)} s, ${Math.round((chop.end - chop.start) * 1000)} ms`
      : 'Empty';
    this.root.toggleAttribute('data-empty', !chop);
    for (const [key, b] of Object.entries(this.toggles)) b.setAttribute('aria-pressed', String(pad[key]));
    this.keep.checked = pad.keep;
    this.sliders.set(pad, !chop);
    for (const el of [this.keep, ...Object.values(this.toggles), ...Object.values(this.buttons)]) el.disabled = !chop;
  }
}
