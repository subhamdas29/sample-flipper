// The project's sounds as a row of buttons. The active one is what the waveform and pads show.
// Removing asks for a second tap, since there are no confirm dialogs in an artifact.
const CONFIRM_MS = 3000;

export class SoundList {
  /** @param {HTMLElement} root @param {{onPick:(id:string)=>void, onRemove:(id:string)=>void}} handlers */
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.armed = null;
    this.armTimer = null;
    root.addEventListener('click', (e) => {
      const pick = e.target.closest('[data-sound]');
      if (pick) {
        this.disarm();
        handlers.onPick(pick.dataset.sound);
        return;
      }
      const remove = e.target.closest('[data-remove]');
      if (!remove) return;
      const id = remove.dataset.remove;
      if (this.armed === id) {
        this.disarm();
        handlers.onRemove(id);
        return;
      }
      this.armed = id;
      remove.textContent = 'Tap again to remove';
      remove.setAttribute('data-armed', '');
      clearTimeout(this.armTimer);
      this.armTimer = setTimeout(() => this.disarm(true), CONFIRM_MS);
    });
  }

  disarm(redraw = false) {
    clearTimeout(this.armTimer);
    this.armed = null;
    if (redraw && this.last) this.update(this.last);
  }

  /** Show whether the picked sound is the one open in the editor. */
  mark(open) {
    this.root.toggleAttribute('data-editing', open);
  }

  /** @param {import('../state.js').Project} project */
  update(project) {
    this.last = project;
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const items = project.sounds.map((s) => `<button type="button" class="sound" data-sound="${s.id}"
      aria-pressed="${s.id === project.activeId}" ${s.missing ? 'data-missing' : ''}
      title="${esc(s.name)}${s.missing ? '. Its file is not on this device, add it again.' : ''}">${esc(s.name)}</button>`).join('');
    const canRemove = project.sounds.length > 1;
    this.root.innerHTML = `<div class="sound-row" role="group" aria-label="Sounds in this project">${items}</div>
      <button type="button" class="btn quiet sound-remove" data-remove="${project.activeId}" ${canRemove ? '' : 'disabled'}
        aria-label="Remove ${esc(project.active?.name || 'sound')} from the project">Remove</button>`;
  }
}
