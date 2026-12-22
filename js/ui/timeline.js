// Song view: tracks stacked top to bottom, time running left to right on a grid of steps.
// Clips are buttons placed by step; their width is how long they sound.
// Tap an empty spot to place the chosen sound there. Drag a clip to move it, onto another
// track too; drag its right edge to change its length. The Moves row on top holds moves on the
// whole mix and works the same way. With a clip focused, arrow keys move it and Delete removes it.
import { STEPS_PER_BAR, MOVES } from '../config.js';
import { clipSteps } from '../audio/song.js';
import { drawMini } from './waveform.js';
import { esc } from './dom.js';
import { hasDrums } from '../drums.js';
import { TOP, hasNotes } from '../tune.js';

const DRAG_START_PX = 6;
const ZOOMS = [2, 4, 6, 10, 14, 18, 24, 32, 44, 60];

/** One bar of the beat as small marks, a line per drum. */
function drumMarks(drums, bar) {
  const from = (bar % drums.bars) * STEPS_PER_BAR;
  const marks = drums.rows.flatMap((r, y) => Array.from({ length: STEPS_PER_BAR }, (_, s) =>
    (r.steps[from + s] && !r.mute ? `<rect x="${s * 4 + 0.5}" y="${y * 4 + 0.5}" width="3" height="3"/>` : '')));
  return `<svg viewBox="0 0 64 32" preserveAspectRatio="none" aria-hidden="true">${marks.join('')}</svg>`;
}

/** One bar of the melody part as small lines. */
function tuneMarks(tune, bar) {
  const from = (bar % tune.bars) * STEPS_PER_BAR;
  const marks = tune.parts.flatMap((p, i) => (p.mute ? [] : p.notes.filter((x) => x.s >= from && x.s < from + STEPS_PER_BAR).map((x) =>
    `<rect x="${(x.s - from) * 4}" y="${(i * 10 + (1 - x.n / TOP) * 9).toFixed(1)}" width="${Math.min(64 - (x.s - from) * 4, x.len * 4 - 0.6)}" height="2"/>`)));
  return `<svg viewBox="0 0 64 32" preserveAspectRatio="none" aria-hidden="true">${marks.join('')}</svg>`;
}

export class Timeline {
  /**
   * @param {HTMLElement} scroller
   * @param {{onPlace:(track:number,step:number)=>void, onPress:(id:string)=>void,
   *   onMove:(id:string,track:number,step:number)=>void, onRemove:(id:string)=>void,
   *   onLength:(id:string,steps:number)=>void, onMute:(track:number,mute:boolean)=>void,
   *   onTrack:(track:number)=>void, onBar:(bar:number)=>void, onPlaceMove:(step:number)=>void,
   *   onPressMove:(id:string)=>void, onMoveMove:(id:string,step:number)=>void,
   *   onMoveLength:(id:string,steps:number)=>void, onRemoveMove:(id:string)=>void, onZoom?:()=>void}} handlers
   */
  constructor(scroller, handlers) {
    this.scroller = scroller;
    this.h = handlers;
    this.fitW = 0; // step width that fills the window exactly, until someone zooms
    this.zoomIndex = -1; // -1 until the first render picks a zoom that fits the screen
    this.drag = null;
    this.focusId = null;
    this.last = null;
    this.frame = 0;

    scroller.innerHTML = '<div class="song-grid"><div class="song-rows"></div><div class="playhead" hidden></div></div>';
    this.grid = scroller.querySelector('.song-grid');
    this.rows = scroller.querySelector('.song-rows');
    this.head = scroller.querySelector('.playhead');

    this.rows.addEventListener('click', (e) => this.onClick(e));
    this.rows.addEventListener('pointerdown', (e) => this.onDown(e));
    this.rows.addEventListener('pointermove', (e) => this.onMove(e));
    this.rows.addEventListener('pointerup', (e) => this.onUp(e));
    this.rows.addEventListener('pointercancel', () => this.cancelDrag());
    this.rows.addEventListener('keydown', (e) => this.onKey(e));
    this.rows.addEventListener('focusin', (e) => {
      const clip = e.target.closest?.('.clip');
      this.focusId = clip ? clip.dataset.id : null;
    });

    this.ro = new ResizeObserver(() => {
      if (this.fitW) this.zoomIndex = -1;
      if (this.last) this.request(this.last);
    });
    this.ro.observe(scroller);
  }

  get stepW() {
    return this.fitW || ZOOMS[Math.max(0, this.zoomIndex)];
  }

  get canZoomIn() {
    return this.zoomIndex < ZOOMS.length - 1;
  }

  get canZoomOut() {
    return this.zoomIndex > 0;
  }

  zoomBy(dir) {
    const next = Math.max(0, Math.min(ZOOMS.length - 1, this.zoomIndex + dir));
    if (next === this.zoomIndex) return;
    // Keep the left edge of the view on the same step.
    const step = this.scroller.scrollLeft / this.stepW;
    this.zoomIndex = next;
    this.fitW = 0;
    this.render(this.last);
    this.scroller.scrollLeft = step * this.stepW;
    this.h.onZoom?.();
  }

  headWidth() {
    const head = this.rows.querySelector('.track-head');
    return head ? head.getBoundingClientRect().width : 96;
  }

  /** Pick the largest zoom that fits the whole song on screen, but never below 18 px a step on touch. */
  fitZoom(steps) {
    const room = this.scroller.clientWidth - this.headWidth() - 2;
    let i = 0;
    for (let z = 0; z < ZOOMS.length; z++) if (ZOOMS[z] * steps <= room) i = z;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    // A long song starts zoomed out, so its shape can be seen.
    const long = steps > 16 * STEPS_PER_BAR;
    const floor = ZOOMS.indexOf(long ? (touch ? 4 : 2) : (touch ? 18 : 10));
    this.zoomIndex = Math.max(i, floor);
    this.fitW = i >= floor ? Math.floor((room / steps) * 100) / 100 : 0;
  }

  /** Coalesce redraws to one per frame (sliders fire many changes). */
  request(state) {
    this.last = state;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render(this.last);
    });
  }

  /**
   * @param {{project: import('../state.js').Project, buffers: Map<string, AudioBuffer>, color: string}} state
   */
  render(state) {
    if (!state) return;
    if (this.drag) return; // never rebuild under a finger; the drop re-renders
    this.last = state;
    const { project, buffers, color } = state;
    const steps = project.totalSteps;
    if (this.steps && this.steps !== steps) this.zoomIndex = -1; // another length, another fit
    this.steps = steps;
    if (this.zoomIndex < 0) {
      // Rows must exist to measure the header column.
      this.rows.innerHTML = '<div class="track"><div class="track-head"></div></div>';
      this.fitZoom(steps);
    }
    const w = this.stepW;
    this.grid.toggleAttribute('data-far', w < 10);
    this.grid.style.setProperty('--step-w', `${w}px`);
    this.grid.style.setProperty('--steps', String(steps));
    this.grid.style.setProperty('--bar-w', `${w * STEPS_PER_BAR}px`);
    this.grid.style.setProperty('--beat-w', `${w * 4}px`);

    const loop = project.song.loop;
    const bars = Array.from({ length: project.song.bars }, (_, b) => {
      const on = !!loop && b >= loop[0] && b <= loop[1];
      return `<button type="button" class="bar-num" data-bar="${b}" aria-pressed="${on}" aria-label="Loop bar ${b + 1}"
        style="left:${b * STEPS_PER_BAR * w}px;width:${STEPS_PER_BAR * w}px">${b + 1}</button>`;
    }).join('');
    const ruler = `<div class="track ruler-row"><div class="track-head ruler-head">Bar</div><div class="ruler">${bars}</div></div>`;

    const moves = project.song.moves.map((m) => `<button type="button" class="clip move" data-id="${m.id}" data-kind="move" data-step="${m.step}"
      ${project.selectedMove === m.id ? 'data-selected aria-pressed="true"' : 'aria-pressed="false"'} ${m.step >= steps ? 'hidden' : ''}
      style="left:${m.step * w}px;width:${m.len * w}px" aria-label="${esc(MOVES[m.type].name)}, ${where(m.step)}">
      <span class="clip-label">${esc(MOVES[m.type].name)}</span><span class="clip-end"></span></button>`).join('');
    const moveRow = `<div class="track move-row" ${project.song.moves.length ? 'data-used' : ''}><div class="track-head">Moves</div>
      <div class="lane" data-lane="moves" aria-label="Moves lane">${moves}</div></div>`;

    // Drums and melody loop under the whole song; each bar can be switched off.
    const loopRow = (key, name, label, part, any, marks) => `<div class="track drum-lane" ${part.mute ? 'data-muted' : ''}><div class="track-head">
      <button type="button" class="track-name" data-open="${key}">${name}</button>
      <button type="button" class="btn mute" data-mute="${key}" aria-pressed="${part.mute}" aria-label="Mute the ${label}">Mute</button></div>
      <div class="lane" data-lane="${key}">${any ? '' : `<button type="button" class="lane-add" data-open="${key}">Add ${label}</button>`}${!any ? '' : Array.from({ length: project.song.bars }, (_, b) => {
        const on = !part.skip.includes(b);
        return `<button type="button" class="drum-bar" data-loop="${key}" data-at="${b}" aria-pressed="${on}"
          aria-label="${name} in bar ${b + 1}" style="left:${b * STEPS_PER_BAR * w}px;width:${STEPS_PER_BAR * w}px">${on ? marks(part, b) : ''}</button>`;
      }).join('')}</div></div>`;
    const loops = loopRow('drums', 'Drums', 'drums', project.drums, hasDrums(project.drums), drumMarks)
      + loopRow('tune', 'Melody', 'melody', project.tune, hasNotes(project.tune), tuneMarks);
    const tracks = project.song.tracks.map((t, ti) => {
      const clips = t.clips.map((c) => {
        const sound = project.sound(c.sound);
        const len = clipSteps(project, c);
        const missing = !len;
        const width = Math.max(w, (missing ? 1 : len) * w);
        const selected = project.selectedClip === c.id;
        const label = c.pad === -1 ? sound?.name || 'Sound' : `${sound?.name || 'Sound'} ${c.pad + 1}`;
        const out = c.step >= steps;
        return `<button type="button" class="clip" data-id="${c.id}" data-track="${ti}" data-step="${c.step}"
          ${selected ? 'data-selected aria-pressed="true"' : 'aria-pressed="false"'} ${missing ? 'data-missing' : ''} ${out ? 'hidden' : ''}
          style="left:${(c.step + c.nudge) * w}px;width:${width}px"
          aria-label="${esc(label)}${c.pad === -1 ? ', whole sound' : ''}, ${esc(t.name)}, ${where(c.step)}${missing ? ', empty pad' : ''}">
          <canvas aria-hidden="true"></canvas><span class="clip-label">${esc(label)}</span>${missing ? '' : '<span class="clip-end"></span>'}</button>`;
      }).join('');
      return `<div class="track" data-track="${ti}" ${t.mute ? 'data-muted' : ''}>
        <div class="track-head"><button type="button" class="track-name" data-head="${ti}" aria-pressed="${project.selectedTrack === t.id}"
          title="${esc(t.name)}" aria-label="${esc(t.name)} settings"><span class="track-num">${ti + 1}</span><span class="track-label">${esc(t.name)}</span></button>
          <button type="button" class="btn mute" data-mute="${ti}" aria-pressed="${t.mute}" aria-label="Mute ${esc(t.name)}">Mute</button></div>
        <div class="lane" data-track="${ti}" aria-label="${esc(t.name)} lane">${clips}</div></div>`;
    }).join('');

    this.rows.innerHTML = ruler + moveRow + loops + tracks;

    for (const el of this.rows.querySelectorAll('.clip:not(.move)')) {
      const found = project.findClip(el.dataset.id);
      if (!found) continue;
      const { clip } = found;
      drawMini(el.querySelector('canvas'), buffers.get(clip.sound), project.clipChop(clip), color,
        project.clipSettings(clip).reverse);
    }
    if (this.focusId) {
      const el = this.rows.querySelector(`.clip[data-id="${this.focusId}"]`);
      if (el && document.activeElement !== el) el.focus({ preventScroll: false });
    }
  }

  /** Point out which loop row is open in the editor, or none. */
  mark(key = '') {
    this.grid.dataset.editing = key;
  }

  /** Move the playhead to `step` (a float), or hide it with null. Follows it while playing. */
  setPlayhead(step) {
    if (step === null) {
      this.head.hidden = true;
      return;
    }
    const headW = this.headWidth();
    const x = headW + step * this.stepW;
    this.head.hidden = false;
    this.head.style.transform = `translateX(${x}px)`;
    const view = this.scroller;
    if (this.drag) return;
    if (x > view.scrollLeft + view.clientWidth - 24 || x < view.scrollLeft + headW) {
      view.scrollLeft = Math.max(0, x - headW - 8);
    }
  }

  laneAt(clientY) {
    for (const lane of this.rows.querySelectorAll('.lane[data-track]')) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return Number(lane.dataset.track);
    }
    return null;
  }

  onClick(e) {
    const mute = e.target.closest('[data-mute]');
    if (mute && /^(drums|tune)$/.test(mute.dataset.mute)) {
      this.h.onMuteLoop(mute.dataset.mute, mute.getAttribute('aria-pressed') !== 'true');
      return;
    }
    const loopBar = e.target.closest('[data-loop]');
    if (loopBar) {
      this.h.onLoopBar(loopBar.dataset.loop, Number(loopBar.dataset.at));
      return;
    }
    const opener = e.target.closest('[data-open]');
    if (opener) {
      this.h.onOpenLoop(opener.dataset.open);
      return;
    }
    if (e.target.closest('[data-lane=drums], [data-lane=tune]')) return;
    if (mute) {
      this.h.onMute(Number(mute.dataset.mute), mute.getAttribute('aria-pressed') !== 'true');
      return;
    }
    const bar = e.target.closest('[data-bar]');
    if (bar) {
      this.h.onBar(Number(bar.dataset.bar));
      return;
    }
    const head = e.target.closest('[data-head]');
    if (head) {
      this.h.onTrack(Number(head.dataset.head));
      return;
    }
    const clip = e.target.closest('.clip');
    if (clip) {
      // Pointer presses are handled on pointerdown; this is Enter or Space on a focused clip.
      if (e.detail === 0) this.press(clip);
      return;
    }
    const lane = e.target.closest('.lane');
    if (!lane) return;
    const r = lane.getBoundingClientRect();
    const step = Math.floor((e.clientX - r.left) / this.stepW);
    if (step < 0 || step >= this.last.project.totalSteps) return;
    if (lane.dataset.lane === 'moves') this.h.onPlaceMove(step);
    else this.h.onPlace(Number(lane.dataset.track), step);
  }

  press(el) {
    if (el.dataset.kind === 'move') this.h.onPressMove(el.dataset.id);
    else this.h.onPress(el.dataset.id);
  }

  onDown(e) {
    const clip = e.target.closest('.clip');
    if (!clip || e.button > 0) return;
    this.press(clip);
    // Show the selection now; the full redraw waits until the finger lifts.
    for (const other of this.rows.querySelectorAll('.clip[data-selected]')) {
      other.removeAttribute('data-selected');
      other.setAttribute('aria-pressed', 'false');
    }
    const el = clip;
    el.setAttribute('data-selected', '');
    el.setAttribute('aria-pressed', 'true');
    this.drag = {
      id: el.dataset.id,
      el,
      pointerId: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      step0: Number(el.dataset.step),
      track0: Number(el.dataset.track),
      step: Number(el.dataset.step),
      track: Number(el.dataset.track),
      moved: false,
      move: el.dataset.kind === 'move',
      // Dragging the right edge changes the length instead of the place.
      resize: !!e.target.closest('.clip-end'),
      width0: el.getBoundingClientRect().width,
      len: 0,
    };
    try {
      this.rows.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events in tests have no active pointer.
    }
  }

  onMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.hypot(dx, e.clientY - d.y0) < DRAG_START_PX) return;
    d.moved = true;
    d.el.setAttribute('data-dragging', '');
    if (d.resize) {
      d.len = Math.max(1, Math.round((d.width0 + dx) / this.stepW));
      d.el.style.width = `${d.len * this.stepW}px`;
      return;
    }
    const steps = this.last.project.totalSteps;
    d.step = Math.max(0, Math.min(steps - 1, d.step0 + Math.round(dx / this.stepW)));
    const lane = d.move ? null : this.laneAt(e.clientY);
    if (lane !== null) d.track = lane;
    const rowH = d.el.parentElement.getBoundingClientRect().height;
    d.el.style.transform = `translate(${(d.step - d.step0) * this.stepW}px, ${d.move ? 0 : (d.track - d.track0) * rowH}px)`;
  }

  onUp(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.drag = null;
    try {
      this.rows.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
    if (d.moved) {
      d.el.removeAttribute('data-dragging');
      this.focusId = null;
      if (d.resize) (d.move ? this.h.onMoveLength : this.h.onLength)(d.id, d.len);
      else if (d.move) this.h.onMoveMove(d.id, d.step);
      else this.h.onMove(d.id, d.track, d.step);
    }
    this.render(this.last);
  }

  cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.render(this.last);
  }

  onKey(e) {
    const clip = e.target.closest('.clip');
    if (!clip) return;
    const id = clip.dataset.id;
    if (clip.dataset.kind === 'move') {
      const m = this.last.project.song.moves.find((x) => x.id === id);
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (m && dir) this.h.onMoveMove(id, m.step + dir * (e.shiftKey ? 4 : 1));
      else if (m && (e.key === 'Delete' || e.key === 'Backspace')) this.h.onRemoveMove(id);
      else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Read from the project, not the element: a redraw may still be pending after the last key.
    const found = this.last.project.findClip(id);
    if (!found) return;
    const { step } = found.clip;
    const { track } = found;
    const tracks = this.last.project.song.tracks.length;
    const by = e.shiftKey ? 4 : 1;
    let handled = true;
    if (e.key === 'ArrowLeft') this.h.onMove(id, track, step - by);
    else if (e.key === 'ArrowRight') this.h.onMove(id, track, step + by);
    else if (e.key === 'ArrowUp' && track > 0) this.h.onMove(id, track - 1, step);
    else if (e.key === 'ArrowDown' && track < tracks - 1) this.h.onMove(id, track + 1, step);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      this.focusId = null;
      this.h.onRemove(id);
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
}

function where(step) {
  return `bar ${Math.floor(step / STEPS_PER_BAR) + 1}, step ${(step % STEPS_PER_BAR) + 1}`;
}
