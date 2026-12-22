// Buttons for moves on the whole mix. Hold one to hear it now; the last one pressed is what a
// tap on the Moves row of the song places.
import { MOVES } from '../config.js';
import { esc } from './dom.js';

export class Moves {
  /** @param {HTMLElement} root @param {{onHold:(type:string)=>void, onRelease:()=>void}} handlers */
  constructor(root, handlers) {
    this.root = root;
    this.chosen = 'stutter8';
    this.holding = false;
    root.innerHTML = `<span class="seg-label">Moves</span>${Object.entries(MOVES).map(([type, m]) =>
      `<button type="button" class="chip" data-move="${type}" title="${esc(m.hint)}. Hold to hear it.">${esc(m.name)}</button>`).join('')}`;
    const press = (type) => {
      this.chosen = type;
      this.holding = true;
      this.show(type);
      handlers.onHold(type);
    };
    const release = () => {
      if (!this.holding) return;
      this.holding = false;
      this.show(null);
      handlers.onRelease();
    };
    root.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-move]');
      if (b && e.button <= 0) press(b.dataset.move);
    });
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('keydown', (e) => {
      const b = e.target.closest('[data-move]');
      if (!b || e.repeat || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault();
      press(b.dataset.move);
    });
    root.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') release();
    });
    this.show(null);
  }

  show(held) {
    for (const b of this.root.querySelectorAll('[data-move]')) {
      b.setAttribute('aria-pressed', String(b.dataset.move === this.chosen));
      b.toggleAttribute('data-held', b.dataset.move === held);
    }
  }
}
