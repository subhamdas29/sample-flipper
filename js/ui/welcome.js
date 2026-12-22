// The first visit: three taps from nothing to a beat. Each tap does the real thing.
import { $ } from './dom.js';

export class Welcome {
  /** @param {{onStep:(name:string)=>void, onDone:()=>void}} handlers */
  constructor(handlers) {
    this.h = handlers;
    this.el = $('welcome');
    this.left = new Set(['sound', 'flip', 'drums']);
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-welcome]');
      if (b) handlers.onStep(b.dataset.welcome);
    });
    $('welcome-close').addEventListener('click', () => this.close());
  }

  show() {
    this.el.hidden = false;
  }

  /** Mark a step as done, however it was done. */
  did(name) {
    if (this.el.hidden || !this.left.delete(name)) return;
    const b = this.el.querySelector(`[data-welcome="${name}"]`);
    b.dataset.done = '';
    b.setAttribute('aria-label', `${b.textContent.trim()}, done`);
    if (!this.left.size) this.close();
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.h.onDone();
  }
}
