// The strip under the song: settings for whatever is selected there (a clip, a track or a move).
import { MOVES } from '../config.js';
import { clipSteps } from '../audio/song.js';
import { esc, twoTap } from './dom.js';

const nudgeText = (v) => (!v ? 'On the grid' : `${Math.abs(Math.round(v * 100))}% ${v < 0 ? 'early' : 'late'}`);
const stepsText = (n) => (n >= 64 ? `${Math.round((n / 16) * 10) / 10} bars` : `${Math.round(n * 100) / 100} ${n === 1 ? 'step' : 'steps'}`);

export class Strip {
  /** @param {HTMLElement} root @param {import('../state.js').Project} project */
  constructor(root, project, { onEffects, onEdit, onFill } = {}) {
    this.root = root;
    this.onEffects = onEffects;
    this.onEdit = onEdit;
    this.onFill = onFill;
    this.project = project;
    this.shape = '';
  }

  q(name) {
    return this.root.querySelector(`[data-el="${name}"]`);
  }

  /** Rebuild when something else is selected; otherwise only refresh the values. */
  update() {
    const p = this.project;
    const found = p.selectedClip && p.findClip(p.selectedClip);
    const trackIndex = p.song.tracks.findIndex((t) => t.id === p.selectedTrack);
    const move = p.song.moves.find((m) => m.id === p.selectedMove);
    const shape = found ? `clip:${found.clip.id}:${found.clip.pad === -1}` : trackIndex >= 0 ? `track:${p.selectedTrack}` : move ? `move:${move.id}` : 'none';
    const fresh = shape !== this.shape;
    this.shape = shape;
    if (found) this.clip(found.clip, fresh);
    else if (trackIndex >= 0) this.track(p.song.tracks[trackIndex], trackIndex, fresh);
    else if (move) this.move(move, fresh);
    else if (fresh) {
      this.root.innerHTML = '<p class="note">Tap a clip to change it, or an empty spot to add one. Drag to move, drag the right edge to shorten. Tap a bar number to loop that bar.</p>';
    }
  }

  lengthButtons(id) {
    return `<div class="seg" role="group" aria-label="Length"><span class="seg-label">Length</span>
      <button type="button" class="seg-btn" data-el="shorter" aria-label="Shorter">\u2212</button>
      <output class="seg-out wide" data-el="len" id="${id}"></output>
      <button type="button" class="seg-btn" data-el="longer" aria-label="Longer">+</button></div>`;
  }

  clip(clip, fresh) {
    const p = this.project;
    const sound = p.sound(clip.sound);
    const whole = clip.pad === -1;
    if (fresh) {
      this.root.innerHTML = `<strong class="strip-title">${esc(sound.name)}${whole ? '' : `, pad ${clip.pad + 1}`}</strong>
        <button type="button" class="btn" data-el="edit" title="Chop it, flip it, change its pads">Edit sound</button>
        <button type="button" class="btn" data-el="fill" title="Repeats it until the end of the song">Fill the song</button>
        ${this.lengthButtons('strip-len')}
        <button type="button" class="btn" data-el="full">Full length</button>
        <label class="field-inline" for="strip-nudge" data-more>Nudge <input type="range" id="strip-nudge" data-el="nudge" min="-50" max="50" step="1"><output data-el="nudge-out"></output></label>
        ${whole ? `<label class="check" data-more><input type="checkbox" id="strip-match" data-el="match"> Follow the song's tempo</label>
        <label class="field-inline" for="strip-tempo" data-more>Its own tempo <input type="number" id="strip-tempo" data-el="tempo" min="30" max="300" step="0.1" inputmode="decimal"></label>` : ''}`;
      const step = (dir) => {
        const now = clip.len ?? clipSteps(p, clip);
        const next = dir > 0 ? Math.floor(now + 1.001) : Math.ceil(now - 1.001);
        p.setClip(clip.id, { len: Math.max(1, next) });
      };
      this.q('shorter').addEventListener('click', () => step(-1));
      this.q('longer').addEventListener('click', () => step(1));
      this.q('edit').addEventListener('click', () => this.onEdit(clip.id));
      this.q('fill').addEventListener('click', () => this.onFill(clip.id));
      this.q('full').addEventListener('click', () => p.setClip(clip.id, { len: null }));
      this.q('nudge').addEventListener('input', (e) => p.setClip(clip.id, { nudge: Number(e.target.value) / 100 }));
      this.q('nudge').addEventListener('dblclick', () => p.setClip(clip.id, { nudge: 0 }));
      if (whole) {
        this.q('match').addEventListener('change', (e) => p.setSound(clip.sound, { match: e.target.checked }));
        this.q('tempo').addEventListener('change', (e) => p.setSound(clip.sound, { tempo: Number(e.target.value) || 0 }));
      }
    }
    this.q('len').textContent = stepsText(clipSteps(p, clip));
    this.q('full').disabled = !clip.len;
    this.q('nudge').value = String(Math.round(clip.nudge * 100));
    this.q('nudge-out').textContent = nudgeText(clip.nudge);
    if (whole) {
      this.q('match').checked = sound.match;
      if (document.activeElement !== this.q('tempo')) this.q('tempo').value = sound.tempo ? String(Math.round(sound.tempo * 10) / 10) : '';
    }
  }

  track(track, index, fresh) {
    const p = this.project;
    const at = () => p.song.tracks.findIndex((t) => t.id === track.id);
    if (fresh) {
      this.root.innerHTML = `<label class="field-inline" for="strip-name">Name <input type="text" id="strip-name" data-el="name" maxlength="24"></label>
        <label class="field-inline" for="strip-volume">Volume <input type="range" id="strip-volume" data-el="volume" min="0" max="150" step="1"><output data-el="volume-out"></output></label>
        <button type="button" class="btn" data-el="fx">Effects</button>
        <button type="button" class="btn quiet" data-el="remove">Remove track</button>`;
      this.q('fx').addEventListener('click', () => this.onEffects(`track:${track.id}`));
      this.q('name').addEventListener('change', (e) => p.setTrack(at(), { name: e.target.value }));
      this.q('volume').addEventListener('input', (e) => p.setTrack(at(), { volume: Number(e.target.value) / 100 }));
      this.q('volume').addEventListener('dblclick', () => p.setTrack(at(), { volume: 1 }));
      twoTap(this.q('remove'), 'Tap again to remove', () => p.removeTrack(at()));
    }
    if (document.activeElement !== this.q('name')) this.q('name').value = track.name;
    this.q('volume').value = String(Math.round(track.volume * 100));
    this.q('volume-out').textContent = `${Math.round(track.volume * 100)}%`;
    this.q('remove').disabled = p.song.tracks.length < 2;
  }

  move(move, fresh) {
    const p = this.project;
    if (fresh) {
      this.root.innerHTML = `<strong class="strip-title">${esc(MOVES[move.type].name)}</strong>${this.lengthButtons('strip-len')}
        <span class="muted">${esc(MOVES[move.type].hint)}</span>`;
      const now = () => p.song.moves.find((m) => m.id === move.id)?.len || 1;
      this.q('shorter').addEventListener('click', () => p.setMove(move.id, { len: now() - 1 }));
      this.q('longer').addEventListener('click', () => p.setMove(move.id, { len: now() + 1 }));
    }
    this.q('len').textContent = stepsText(move.len);
  }
}
