// Song view: tracks stacked top to bottom, time running left to right on a grid of steps.
// Clips are buttons placed by step; their width is how long they sound.
// Tap an empty spot to place the chosen sound there. Drag a clip to move it, onto another
// track too. With a clip focused, arrow keys move it and Delete removes it.
import { STEPS_PER_BAR } from '../config.js';
import { clipSteps } from '../audio/song.js';
import { drawMini } from './waveform.js';

const DRAG_START_PX = 6;
const ZOOMS = [10, 14, 18, 24, 32, 44, 60];

export class Timeline {
  /**
   * @param {HTMLElement} scroller
   * @param {{onPlace:(track:number,step:number)=>void, onPress:(id:string)=>void,
   *   onMove:(id:string,track:number,step:number)=>void, onRemove:(id:string)=>void,
   *   onMute:(track:number,mute:boolean)=>void, onZoom?:()=>void}} handlers
   */
  constructor(scroller, handlers) {
    this.scroller = scroller;
    this.h = handlers;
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

    this.ro = new ResizeObserver(() => this.last && this.request(this.last));
    this.ro.observe(scroller);
  }

  get stepW() {
    return ZOOMS[Math.max(0, this.zoomIndex)];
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
    const floor = ZOOMS.indexOf(touch ? 18 : 10);
    this.zoomIndex = Math.max(i, floor);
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
    if (this.zoomIndex < 0) {
      // Rows must exist to measure the header column.
      this.rows.innerHTML = '<div class="track"><div class="track-head"></div></div>';
      this.fitZoom(steps);
    }
    const w = this.stepW;
    this.grid.style.setProperty('--step-w', `${w}px`);
    this.grid.style.setProperty('--steps', String(steps));
    this.grid.style.setProperty('--bar-w', `${w * STEPS_PER_BAR}px`);
    this.grid.style.setProperty('--beat-w', `${w * 4}px`);

    const bars = Array.from({ length: project.song.bars }, (_, b) =>
      `<span class="bar-num" style="left:${b * STEPS_PER_BAR * w}px">${b + 1}</span>`).join('');
    const ruler = `<div class="track ruler-row"><div class="track-head ruler-head">Bar</div><div class="ruler">${bars}</div></div>`;

    const tracks = project.song.tracks.map((t, ti) => {
      const clips = t.clips.map((c) => {
        const sound = project.sound(c.sound);
        const len = clipSteps(project, c);
        const missing = !len;
        const width = Math.max(w, (missing ? 1 : len) * w);
        const selected = project.selectedClip === c.id;
        const label = c.pad === -1 ? sound?.name || 'Sound' : `${sound?.name || 'Sound'} ${c.pad + 1}`;
        const where = `bar ${Math.floor(c.step / STEPS_PER_BAR) + 1}, step ${(c.step % STEPS_PER_BAR) + 1}`;
        const out = c.step >= steps;
        return `<button type="button" class="clip" data-id="${c.id}" data-track="${ti}" data-step="${c.step}"
          ${selected ? 'data-selected aria-pressed="true"' : 'aria-pressed="false"'} ${missing ? 'data-missing' : ''} ${out ? 'hidden' : ''}
          style="left:${c.step * w}px;width:${width}px"
          aria-label="${escape(label)}${c.pad === -1 ? ', whole sound' : ''}, ${escape(t.name)}, ${where}${missing ? ', empty pad' : ''}">
          <canvas aria-hidden="true"></canvas><span class="clip-label">${escape(label)}</span></button>`;
      }).join('');
      return `<div class="track" data-track="${ti}" ${t.mute ? 'data-muted' : ''}>
        <div class="track-head"><span class="track-name" title="${escape(t.name)}">${ti + 1}</span>
          <button type="button" class="btn mute" data-mute="${ti}" aria-pressed="${t.mute}" aria-label="Mute ${escape(t.name)}">Mute</button></div>
        <div class="lane" data-track="${ti}" aria-label="${escape(t.name)} lane">${clips}</div></div>`;
    }).join('');

    this.rows.innerHTML = ruler + tracks;

    for (const el of this.rows.querySelectorAll('.clip')) {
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
    for (const lane of this.rows.querySelectorAll('.lane')) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return Number(lane.dataset.track);
    }
    return null;
  }

  onClick(e) {
    const mute = e.target.closest('[data-mute]');
    if (mute) {
      this.h.onMute(Number(mute.dataset.mute), mute.getAttribute('aria-pressed') !== 'true');
      return;
    }
    const clip = e.target.closest('.clip');
    if (clip) {
      // Pointer presses are handled on pointerdown; this is Enter or Space on a focused clip.
      if (e.detail === 0) this.h.onPress(clip.dataset.id);
      return;
    }
    const lane = e.target.closest('.lane');
    if (!lane) return;
    const r = lane.getBoundingClientRect();
    const step = Math.floor((e.clientX - r.left) / this.stepW);
    if (step < 0 || step >= this.last.project.totalSteps) return;
    this.h.onPlace(Number(lane.dataset.track), step);
  }

  onDown(e) {
    const clip = e.target.closest('.clip');
    if (!clip || e.button > 0) return;
    this.h.onPress(clip.dataset.id);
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
    const steps = this.last.project.totalSteps;
    d.step = Math.max(0, Math.min(steps - 1, d.step0 + Math.round(dx / this.stepW)));
    const lane = this.laneAt(e.clientY);
    if (lane !== null) d.track = lane;
    const rowH = d.el.parentElement.getBoundingClientRect().height;
    d.el.style.transform = `translate(${(d.step - d.step0) * this.stepW}px, ${(d.track - d.track0) * rowH}px)`;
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
      this.h.onMove(d.id, d.track, d.step);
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

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
