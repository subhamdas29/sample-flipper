// The "Flip it" box: mood words in, a new version of the active sound out.
import { $ } from './dom.js';

export class FlipBox {
  /** @param {{onFlip:(mood:string, signal:AbortSignal)=>Promise<string>, onRandom:(mood:string)=>string}} handlers */
  constructor(handlers) {
    this.h = handlers;
    this.input = $('flip-mood');
    this.go = $('flip-go');
    this.random = $('flip-random');
    this.status = $('flip-status');
    this.ctl = null;
    this.flipped = false;
    $('flip-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.flip();
    });
    this.random.addEventListener('click', () => {
      this.ctl?.abort();
      this.done(handlers.onRandom(this.input.value));
    });
    document.querySelectorAll('[data-mood]').forEach((b) => b.addEventListener('click', () => {
      this.input.value = b.dataset.mood;
      this.flip();
    }));
  }

  async flip() {
    if (this.ctl) return;
    const ctl = new AbortController();
    this.ctl = ctl;
    this.go.textContent = 'Thinking';
    this.go.setAttribute('aria-busy', 'true');
    this.status.textContent = 'Claude is working out a new version. Random flip skips the wait.';
    try {
      const text = await this.h.onFlip(this.input.value, ctl.signal);
      if (!ctl.signal.aborted) this.done(text);
    } finally {
      if (this.ctl === ctl) this.ctl = null;
      this.go.removeAttribute('aria-busy');
      this.go.textContent = this.flipped ? 'Flip again' : 'Flip it';
    }
  }

  done(text) {
    this.flipped = true;
    this.go.textContent = 'Flip again';
    this.status.textContent = text;
  }
}
