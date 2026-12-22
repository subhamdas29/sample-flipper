// Starter sounds: tap one to hear it, then add it to the project.
import { PACK } from '../audio/pack.js';
import { $, esc } from './dom.js';

export class PackBox {
  /** @param {{onHear:(key:string)=>void, onStop:()=>void, onAdd:(item:object)=>Promise<string>}} handlers onAdd resolves what to say about it */
  constructor(handlers) {
    this.el = $('pack-dialog');
    this.chosen = null;
    const groups = [...new Set(PACK.map((p) => p.group))];
    $('pack-list').innerHTML = groups.map((g) => `<section class="dialog-part"><h3 class="h">${esc(g)}</h3><div class="chips">${
      PACK.filter((p) => p.group === g).map((p) => `<button type="button" class="chip" data-pack="${p.key}" aria-pressed="false">${esc(p.name)}${p.tempo ? ` <span class="chip-side" title="Tempo">${p.tempo}</span>` : ''}</button>`).join('')}</div></section>`).join('');
    const add = $('pack-add');
    const say = (t) => ($('pack-status').textContent = t);
    this.open = () => {
      say('Tap a sound to hear it.');
      this.el.showModal();
    };
    $('pack-open').addEventListener('click', this.open);
    $('pack-close').addEventListener('click', () => this.el.close());
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.el.close();
    });
    this.el.addEventListener('close', () => handlers.onStop());
    $('pack-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pack]');
      if (!b) return;
      this.chosen = PACK.find((p) => p.key === b.dataset.pack);
      for (const x of this.el.querySelectorAll('[data-pack]')) x.setAttribute('aria-pressed', String(x === b));
      add.disabled = false;
      say(this.chosen.name);
      handlers.onHear(this.chosen.key);
    });
    add.addEventListener('click', async () => {
      add.disabled = true;
      const said = await handlers.onAdd(this.chosen);
      add.disabled = false;
      say(said);
    });
  }
}
