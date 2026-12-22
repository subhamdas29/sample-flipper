// 16-pad grid. Pads fire on pointerdown so they feel instant; keyboard keys are wired in main.js.
import { PAD_COUNT, PAD_KEYS } from '../config.js';
import { drawMini } from './waveform.js';

const MIN_FLASH_MS = 90;

export class Pads {
  /** @param {HTMLElement} root @param {{onPress:(i:number)=>void}} handlers */
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.buttons = [];
    this.flashTimers = new Map();
    this.flashStart = new Map();

    root.innerHTML = Array.from({ length: PAD_COUNT }, (_, i) => {
      const key = PAD_KEYS[i].toUpperCase();
      return `<button class="pad" type="button" data-index="${i}" aria-label="Pad ${i + 1}, key ${key}">
        <canvas class="pad-wave" aria-hidden="true"></canvas>
        <span class="pad-num">${i + 1}</span>
        <span class="pad-key" aria-hidden="true">${key}</span>
        <span class="pad-flag" aria-hidden="true"></span>
      </button>`;
    }).join('');
    this.buttons = [...root.querySelectorAll('.pad')];

    root.addEventListener('pointerdown', (e) => {
      const pad = e.target.closest('.pad');
      if (!pad || e.button > 0) return;
      this.h.onPress(Number(pad.dataset.index), 'pointer');
    });
    // Enter and Space on a focused pad. Pointer presses already fired on pointerdown.
    root.addEventListener('keydown', (e) => {
      const pad = e.target.closest('.pad');
      if (!pad || (e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
      e.preventDefault();
      this.h.onPress(Number(pad.dataset.index), 'key');
    });
    root.addEventListener('click', (e) => e.preventDefault());

    this.ro = new ResizeObserver(() => this.redrawMinis());
    this.ro.observe(root);
  }

  /** Refresh empty state, selection, flags and mini waveforms. */
  update(project, buffer, color) {
    this.last = { project, buffer, color };
    const count = project.points.length - 1;
    this.buttons.forEach((b, i) => {
      const empty = i >= count;
      b.toggleAttribute('data-empty', empty);
      b.setAttribute('aria-disabled', String(empty));
      b.toggleAttribute('data-selected', i === project.selected);
      b.setAttribute('aria-pressed', String(i === project.selected));
      const s = project.pads[i];
      const flags = [];
      if (s.reverse) flags.push('Rev');
      if (s.loop) flags.push('Loop');
      if (s.speed !== 1) flags.push(`${s.speed}x`);
      if (s.pitch) flags.push(`${s.pitch > 0 ? '+' : '\u2212'}${Math.abs(s.pitch)}`);
      if (s.layers.length) flags.push(`+${s.layers.length} more`);
      if (s.fx.length) flags.push('FX');
      b.querySelector('.pad-flag').textContent = flags.join(' ');
    });
    this.redrawMinis();
  }

  redrawMinis() {
    if (!this.last) return;
    const { project, buffer, color } = this.last;
    this.buttons.forEach((b, i) => {
      drawMini(b.querySelector('canvas'), buffer, project.chop(i), color, project.pads[i].reverse);
    });
  }

  flash(i, on) {
    const b = this.buttons[i];
    if (!b) return;
    clearTimeout(this.flashTimers.get(i));
    if (on) {
      this.flashStart.set(i, performance.now());
      b.setAttribute('data-playing', '');
      return;
    }
    const left = MIN_FLASH_MS - (performance.now() - (this.flashStart.get(i) || 0));
    if (left <= 0) b.removeAttribute('data-playing');
    else this.flashTimers.set(i, setTimeout(() => b.removeAttribute('data-playing'), left));
  }
}
