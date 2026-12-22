// Controls for the selected pad.
import { PAD_DEFAULTS } from '../config.js';
import { MAX_LAYERS } from '../state.js';
import { $, esc, sliders } from './dom.js';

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
  /** @param {{onChange:(patch:object)=>void, onPlay:()=>void, onReset:()=>void, onFocus:()=>void,
   *   onEffects:()=>void, onBounce:()=>void, onSwell:()=>void}} handlers */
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
    for (const [id, fn] of [['fx', handlers.onEffects], ['bounce', handlers.onBounce], ['swell', handlers.onSwell]]) {
      this.buttons[id] = $(`insp-${id}`);
      this.buttons[id].addEventListener('click', fn);
    }
    const layer = $('layer-add');
    layer.addEventListener('change', () => {
      const [sound, n] = layer.value.split('|');
      layer.value = '';
      if (sound) handlers.onChange({ layers: [...this.layers, { sound, pad: Number(n), volume: 0.8 }] });
    });
    const list = $('layer-list');
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-drop]');
      if (b) handlers.onChange({ layers: this.layers.filter((_, i) => i !== Number(b.dataset.drop)) });
    });
    list.addEventListener('input', (e) => {
      const at = Number(e.target.dataset.level);
      handlers.onChange({ layers: this.layers.map((l, i) => (i === at ? { ...l, volume: Number(e.target.value) / 100 } : l)) });
    });
  }

  /** Chops that play along with this pad. */
  showLayers(index, pad, project) {
    this.layers = pad.layers;
    const others = project.sounds.map((s) => `<optgroup label="${esc(s.name)}">${Array.from({ length: s.points.length - 1 }, (_, i) =>
      (s.id === project.activeId && i === index ? '' : `<option value="${s.id}|${i}">${esc(s.name)}, pad ${i + 1}</option>`)).join('')}</optgroup>`).join('');
    const add = $('layer-add');
    const html = `<option value="">Add a chop</option>${others}`;
    if (html !== this.layerHtml) add.innerHTML = this.layerHtml = html;
    add.disabled = pad.layers.length >= MAX_LAYERS;
    const list = $('layer-list');
    const shape = JSON.stringify([project.activeId, index, pad.layers.map((l) => [l.sound, l.pad, project.sound(l.sound)?.name])]);
    if (shape !== this.layerShape) {
      list.innerHTML = pad.layers.map((l, i) => {
        const name = `${esc(project.sound(l.sound)?.name || 'Missing sound')}, pad ${l.pad + 1}`;
        return `<div class="layer"><span>${name}</span><input type="range" min="0" max="100" data-level="${i}" aria-label="Volume of ${name}">
          <button type="button" class="btn quiet" data-drop="${i}" aria-label="Remove ${name}">Remove</button></div>`;
      }).join('');
    }
    this.layerShape = shape;
    list.querySelectorAll('[data-level]').forEach((el, i) => (el.value = String(Math.round(pad.layers[i].volume * 100))));
  }

  update(index, pad, chop, project) {
    this.showLayers(index, pad, project);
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
