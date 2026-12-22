// The Project dialog: save the song as a file, copy the project as text, open a copied one,
// start over.
import { $, twoTap } from './dom.js';
import { downloadsAvailable } from '../claude.js';

export class ProjectDialog {
  /**
   * @param {{onExport:(o:{tail:boolean, kind:'wav'|'mp3', say:(text:string)=>void})=>Promise<string>, onCopy:()=>Promise<string>,
   *   onBounce:()=>Promise<string>, onPaste:(text:string)=>Promise<string|null>, onNew:()=>Promise<void>}} handlers
   */
  constructor(handlers) {
    this.el = $('project-dialog');
    this.status = $('project-status');
    const code = $('project-code');
    $('project-open').addEventListener('click', () => {
      this.say('');
      this.el.showModal();
    });
    $('project-close').addEventListener('click', () => this.el.close());
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.el.close(); // the backdrop
    });

    downloadsAvailable().then((ok) => {
      $('export-row').hidden = !ok;
      $('export-note').textContent = ok
        ? 'The whole song as it plays. Muted tracks are left out. A WAV comes in a zip file.'
        : 'Saving files does not work in this view. Make your own copy of this page to export.';
    });
    for (const kind of ['wav', 'mp3']) {
      const b = $(`export-${kind}`);
      b.addEventListener('click', () => this.busy(b, 'Mixing the song', () => handlers.onExport({ tail: $('export-tail').checked, kind, say: (t) => this.say(t) })));
    }

    const bounce = $('song-bounce');
    bounce.addEventListener('click', () => this.busy(bounce, 'Mixing the song', () => handlers.onBounce()));

    $('project-copy').addEventListener('click', async () => {
      const text = await handlers.onCopy();
      try {
        await navigator.clipboard.writeText(text);
        this.say('Copied. Paste it into Fliplab on another device.');
      } catch {
        // No clipboard here: show the text, selected, to copy by hand.
        code.value = text;
        code.focus();
        code.select();
        this.say('Copy the selected text.');
        paste.disabled = false;
      }
    });
    const paste = $('project-paste');
    code.addEventListener('input', () => (paste.disabled = !code.value.trim()));
    paste.addEventListener('click', () => this.busy(paste, 'Opening', async () => {
      const problem = await handlers.onPaste(code.value);
      if (problem) return problem;
      code.value = '';
      this.el.close();
      return '';
    }));
    twoTap($('project-new'), 'Tap again to start over', async () => {
      await handlers.onNew();
      this.el.close();
    });
  }

  say(text) {
    this.status.textContent = text;
  }

  async busy(button, text, work) {
    button.disabled = true;
    this.say(text);
    try {
      this.say(await work());
    } catch (err) {
      console.error(err);
      this.say('That did not work. Try again.');
    } finally {
      button.disabled = false;
    }
  }
}
