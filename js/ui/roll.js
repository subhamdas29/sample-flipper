// The melody screen: a grid of notes, higher notes higher up. Tap an empty spot to add a note, drag
// a note to move it, drag its right end to stretch it. In the Stacks line a tap can place a whole
// stack of notes at once.
import { STEPS_PER_BAR } from '../config.js';
import { INSTRUMENTS } from '../audio/synths.js';
import {
  LINES, MOODS, MAX_NOTES, STACKS, TOP, TUNE_BARS, fits, hasNotes, makeNote, repeatFirstBar, setLock, setMood, setTuneBars,
  stackHeights, stacksOf, tuneLength,
} from '../tune.js';
import { $, esc, sliders, twoTap } from './dom.js';
import { panText } from './inspector.js';

const ROW_H = 30;
const MIN_STEP_W = 28;
const EDGE = 12; // px at a note's right end that stretch it
const percent = (v) => `${Math.round(v * 100)}%`;
const hundred = { toUi: (v) => Math.round(v * 100), fromUi: (v) => v / 100 };
const FIELDS = [
  { key: 'tone', label: 'Tone', min: 0, max: 100, step: 1, text: percent, ends: ['Dark', 'Bright'], ...hundred, reset: 0.4 },
  { key: 'volume', label: 'Volume', min: 0, max: 150, step: 1, text: percent, ...hundred, reset: 0.8 },
  { key: 'pan', label: 'Pan', min: -100, max: 100, step: 1, text: panText, ends: ['Left', 'Right'], ...hundred, reset: 0 },
];
const ALL_FIELDS = [
  { key: 'volume', label: 'Volume of all lines', min: 0, max: 150, step: 1, text: percent, ...hundred, reset: 0.8 },
  { key: 'feel', label: 'Human feel', min: 0, max: 100, step: 1, text: percent, ends: ['Exact', 'Loose'], ...hundred, reset: 0.2 },
];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class Roll {
  /**
   * @param {import('../state.js').Project} project
   * @param {{onPlay:()=>void, onHear:(line:number, notes:object[])=>void, onMatch:()=>void, onEffects:(target:string)=>void,
   *   onWrite:(words:string, only:number|null, signal:AbortSignal)=>Promise<string>, onRandom:(only:number|null)=>void}} handlers
   */
  constructor(project, handlers) {
    this.project = project;
    this.h = handlers;
    this.line = 0;
    this.picked = null; // id of the selected note
    this.erasing = false;
    this.stack = 0; // the stack a tap places; -1 for single notes
    this.lastLen = 2;
    this.drag = null;
    this.ctl = null;
    this.area = $('roll-area');
    this.keys = $('roll-keys');

    $('tune-play').addEventListener('click', handlers.onPlay);
    $('tune-lines').innerHTML = LINES.map((l, i) => `<button type="button" class="seg-btn" data-line="${i}">${l.name}</button>`).join('');
    $('tune-lines').addEventListener('click', (e) => {
      const b = e.target.closest('[data-line]');
      if (!b) return;
      this.line = Number(b.dataset.line);
      this.picked = null;
      this.update();
    });
    $('tune-bars').innerHTML = TUNE_BARS.map((b) => `<option value="${b}">${b} ${b === 1 ? 'bar' : 'bars'}</option>`).join('');
    $('tune-bars').addEventListener('change', (e) => project.editTune((t) => setTuneBars(t, Number(e.target.value))));
    $('tune-mood').innerHTML = Object.entries(MOODS).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join('');
    $('tune-mood').addEventListener('change', (e) => project.editTune((t) => setMood(t, e.target.value)));
    $('tune-lock').addEventListener('change', (e) => project.editTune((t) => setLock(t, e.target.checked)));
    $('tune-match').addEventListener('click', handlers.onMatch);
    for (const [id, by] of [['tune-lower', 11], ['tune-higher', 1]]) {
      $(id).addEventListener('click', () => {
        project.editTune((t) => (t.root = (t.root + by) % 12));
        this.hearHome();
      });
    }
    $('tune-erase').addEventListener('click', () => {
      this.erasing = !this.erasing;
      this.picked = null;
      this.update();
    });
    $('tune-repeat').addEventListener('click', () => project.editTune((t) => repeatFirstBar(t, this.line)));
    twoTap($('tune-clear'), 'Tap again to clear', () => project.editTune((t) => (t.parts[this.line].notes = [])));

    $('tune-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.write();
    });
    $('tune-random').addEventListener('click', () => handlers.onRandom(this.scope));

    $('stack-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-stack]');
      if (!b) return;
      this.stack = Number(b.dataset.stack);
      this.update();
      if (this.stack >= 0) this.h.onHear(STACKS, this.stackNotes(0, 6));
    });
    $('stack-rich').addEventListener('change', () => this.stack >= 0 && this.h.onHear(STACKS, this.stackNotes(0, 6)));

    this.keys.addEventListener('click', (e) => {
      const b = e.target.closest('[data-n]');
      if (b) this.h.onHear(this.line, [makeNote(Number(b.dataset.n), 0, 3)]);
    });
    this.area.addEventListener('click', (e) => this.onTap(e));
    this.area.addEventListener('pointerdown', (e) => this.onDown(e));
    this.area.addEventListener('pointermove', (e) => this.onMove(e));
    this.area.addEventListener('pointerup', () => this.onUp());
    this.area.addEventListener('pointercancel', () => this.onUp());
    this.area.addEventListener('keydown', (e) => this.onKey(e));

    this.noteSliders = sliders($('note-fields'), 'note', [
      { key: 'v', label: 'Loudness', min: 5, max: 100, step: 1, text: percent, ...hundred, reset: 0.8 },
      { key: 'len', label: 'Length', min: 1, max: 64, step: 1, text: (v) => `${v} ${v === 1 ? 'step' : 'steps'}` },
    ], (key, value) => this.setNote({ [key]: value }));
    $('note-fields').addEventListener('change', () => this.hearPicked());
    $('note-remove').addEventListener('click', () => this.remove(this.picked));
    $('note-add').addEventListener('click', () => this.addNext());

    $('tune-sound').addEventListener('change', (e) => {
      const [a, pad] = e.target.value.split('|');
      project.editTune((t) => {
        const p = t.parts[this.line];
        if (pad !== undefined) p.chop = { sound: a, pad: Number(pad) };
        else Object.assign(p, { instrument: a, chop: null, tone: INSTRUMENTS[a].tone });
      });
      this.hearHome();
    });
    $('tune-mute').addEventListener('click', () => project.editTune((t) => (t.parts[this.line].mute = !t.parts[this.line].mute)));
    $('tune-fx').addEventListener('click', () => handlers.onEffects(`part:${this.line}`));
    $('tune-all-fx').addEventListener('click', () => handlers.onEffects('tune'));
    this.sliders = sliders($('tune-fields'), 'tune', FIELDS, (key, value) => project.editTune((t) => (t.parts[this.line][key] = value)));
    $('tune-fields').addEventListener('change', () => this.hearHome());
    this.allSliders = sliders($('tune-all-fields'), 'tunes', ALL_FIELDS, (key, value) => project.editTune((t) => (t[key] = value)));
    new ResizeObserver(() => $('tune').hidden || this.draw()).observe($('roll-scroll'));
  }

  get part() {
    return this.project.tune.parts[this.line];
  }

  /** Which line to write: this one, or null for all three. */
  get scope() {
    return $('tune-scope').value === 'line' ? this.line : null;
  }

  get heights() {
    const { mood, lock } = this.project.tune;
    return Array.from({ length: TOP + 1 }, (_, i) => TOP - i).filter((n) => !lock || fits(mood, n));
  }

  hearHome() {
    this.h.onHear(this.line, [makeNote(12, 0, 4)]);
  }

  hearPicked() {
    const x = this.part.notes.find((n) => n.id === this.picked);
    if (x) this.h.onHear(this.line, [x]);
  }

  stackNotes(s, len) {
    return stackHeights(this.project.tune.mood, this.stack, $('stack-rich').checked).map((n) => makeNote(n, s, len, 0.7));
  }

  // ---------- Changing notes ----------

  add(notes) {
    const { part } = this;
    const fresh = notes.filter((x) => !part.notes.some((y) => y.n === x.n && y.s === x.s)).slice(0, Math.max(0, MAX_NOTES - part.notes.length));
    if (!fresh.length) return;
    this.picked = fresh.length === 1 ? fresh[0].id : null;
    this.project.editTune(() => part.notes.push(...fresh));
    this.h.onHear(this.line, fresh);
  }

  setNote(patch) {
    const x = this.part.notes.find((n) => n.id === this.picked);
    if (!x) return;
    const end = tuneLength(this.project.tune);
    const next = { ...x, ...patch };
    next.s = clamp(next.s, 0, end - 1);
    next.len = clamp(next.len, 1, end - next.s);
    if (['n', 's', 'len', 'v'].every((k) => next[k] === x[k])) return;
    if (this.part.notes.some((y) => y !== x && y.n === next.n && y.s === next.s)) return; // that spot is taken
    if (next.len !== x.len) this.lastLen = next.len;
    this.project.editTune(() => Object.assign(x, next));
  }

  remove(id) {
    if (this.picked === id) this.picked = null;
    this.project.editTune((t) => {
      const p = t.parts[this.line];
      p.notes = p.notes.filter((x) => x.id !== id);
    });
  }

  /** A note right after the picked one, or at the start: the way to add notes from a keyboard. */
  addNext() {
    const x = this.part.notes.find((n) => n.id === this.picked);
    const end = tuneLength(this.project.tune);
    const s = x ? x.s + x.len : 0;
    if (s >= end) return;
    this.add([makeNote(x ? x.n : 12, s, Math.min(this.lastLen, end - s))]);
    this.area.querySelector(`[data-id="${this.picked}"]`)?.focus({ preventScroll: true });
  }

  spot(e) {
    const r = this.area.getBoundingClientRect();
    return { s: Math.floor((e.clientX - r.left) / this.stepW), row: Math.floor((e.clientY - r.top) / ROW_H) };
  }

  onTap(e) {
    const el = e.target.closest('[data-id]');
    if (el) {
      if (this.erasing) this.remove(el.dataset.id);
      else if (e.detail === 0) this.pick(el.dataset.id); // from the keyboard; presses are handled in onDown
      return;
    }
    if (this.erasing) return;
    const { s, row } = this.spot(e);
    const end = tuneLength(this.project.tune);
    const n = this.heights[row];
    if (s < 0 || s >= end || n === undefined) return;
    if (this.line === STACKS && this.stack >= 0) this.add(this.stackNotes(s, Math.min(8, end - s)));
    else this.add([makeNote(n, s, Math.min(this.lastLen, end - s))]);
  }

  pick(id) {
    this.picked = id;
    this.update();
    this.hearPicked();
  }

  onDown(e) {
    const el = e.target.closest('[data-id]');
    if (!el || this.erasing || e.button) return;
    const x = this.part.notes.find((n) => n.id === el.dataset.id);
    if (!x) return;
    const r = el.getBoundingClientRect();
    this.area.setPointerCapture(e.pointerId);
    this.pick(x.id);
    this.drag = { from: { ...x }, at: this.spot(e), x: e.clientX, y: e.clientY, stretch: r.right - e.clientX < Math.min(EDGE, r.width / 3), n: x.n, moved: false };
  }

  onMove(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    const steps = Math.round((e.clientX - d.x) / this.stepW);
    if (d.stretch) {
      this.setNote({ len: Math.max(1, d.from.len + steps) });
      return;
    }
    const { heights } = this;
    const row = clamp(heights.indexOf(d.from.n) + Math.round((e.clientY - d.y) / ROW_H), 0, heights.length - 1);
    this.setNote({ s: clamp(d.from.s + steps, 0, tuneLength(this.project.tune) - d.from.len), n: heights[row] });
    if (heights[row] !== d.n) {
      d.n = heights[row];
      this.hearPicked();
    }
  }

  onUp() {
    this.drag = null;
  }

  onKey(e) {
    const el = e.target.closest('[data-id]');
    if (!el) return;
    const { heights } = this;
    this.picked = el.dataset.id;
    const x = this.part.notes.find((n) => n.id === this.picked);
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const up = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (side && e.shiftKey) this.setNote({ len: x.len + side });
    else if (side) this.setNote({ s: clamp(x.s + side, 0, tuneLength(this.project.tune) - x.len) });
    else if (up) this.setNote({ n: heights[clamp(heights.indexOf(x.n) + up, 0, heights.length - 1)] });
    else if (e.key === 'Delete' || e.key === 'Backspace') this.remove(this.picked);
    else return;
    e.preventDefault();
    if (up) this.hearPicked();
    this.area.querySelector(`[data-id="${this.picked}"]`)?.focus({ preventScroll: true });
  }

  async write() {
    if (this.ctl) {
      this.ctl.abort();
      return;
    }
    const go = $('tune-go');
    this.ctl = new AbortController();
    go.textContent = 'Stop';
    $('tune-status').textContent = 'Claude is writing.';
    try {
      $('tune-status').textContent = await this.h.onWrite($('tune-words').value.trim(), this.scope, this.ctl.signal);
    } finally {
      this.ctl = null;
      go.textContent = 'Write it';
    }
  }

  // ---------- Drawing ----------

  update(playing = this.playing) {
    this.playing = playing;
    const { tune, sounds } = this.project;
    const { part } = this;
    $('tune-play').textContent = playing ? 'Stop melody' : 'Play melody';
    $('tune-play').setAttribute('aria-pressed', String(!!playing));
    for (const b of $('tune-lines').children) b.setAttribute('aria-pressed', String(Number(b.dataset.line) === this.line));
    $('tune-bars').value = String(tune.bars);
    $('tune-mood').value = tune.mood;
    $('tune-lock').checked = tune.lock;
    $('tune-shift').textContent = tune.root ? `+${tune.root}` : '0';
    $('tune-erase').setAttribute('aria-pressed', String(this.erasing));
    $('tune-repeat').hidden = tune.bars < 2;

    $('stack-box').hidden = this.line !== STACKS;
    if (this.line === STACKS) {
      $('stack-list').innerHTML = [...stacksOf(tune.mood), { d: -1, name: 'One note' }].map(({ d, name }) =>
        `<button type="button" class="btn" data-stack="${d}" aria-pressed="${d === this.stack}">${name}</button>`).join('');
    }

    const chops = sounds.map((s) => `<optgroup label="${esc(s.name)}">${Array.from({ length: s.points.length - 1 }, (_, i) =>
      `<option value="${s.id}|${i}">${esc(s.name)}, pad ${i + 1}</option>`).join('')}</optgroup>`).join('');
    const html = `<option value="" hidden>Missing</option><optgroup label="Instruments">${Object.entries(INSTRUMENTS).map(([k, i]) =>
      `<option value="${k}">${esc(i.name)}</option>`).join('')}</optgroup>${chops}`;
    if (html !== this.soundHtml) $('tune-sound').innerHTML = this.soundHtml = html;
    $('tune-sound').value = part.chop ? `${part.chop.sound}|${part.chop.pad}` : part.instrument;
    if ($('tune-sound').selectedIndex < 0) $('tune-sound').value = '';
    $('tune-title').textContent = LINES[this.line].name;
    $('tune-mute').setAttribute('aria-pressed', String(part.mute));
    this.sliders.set(part);
    this.sliders.els.get('tone').input.closest('.field').hidden = !!part.chop;
    this.allSliders.set(tune);
    $('roll-hint').hidden = hasNotes(tune);
    this.draw();

    const x = part.notes.find((n) => n.id === this.picked);
    if (!x) this.picked = null;
    $('note-fields').hidden = !x;
    $('note-remove').disabled = !x;
    if (x) this.noteSliders.set(x);
  }

  draw() {
    const { tune } = this.project;
    const steps = tuneLength(tune);
    const { heights, area } = this;
    const room = $('roll-scroll').clientWidth - this.keys.offsetWidth;
    this.stepW = Math.max(MIN_STEP_W, Math.floor(room / steps));
    area.style.width = `${steps * this.stepW}px`;
    area.style.height = `${heights.length * ROW_H}px`;
    area.style.setProperty('--step', `${this.stepW}px`);
    area.toggleAttribute('data-erasing', this.erasing);
    const shape = `${tune.mood}${tune.lock}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.keys.innerHTML = heights.map((n) => `<button type="button" data-n="${n}" ${n % 12 ? '' : 'data-home'} aria-label="Hear ${this.place(n)}">${n % 12 ? '' : 'Home'}</button>`).join('');
      $('roll-rows').innerHTML = heights.map((n) => `<div ${n % 12 ? '' : 'data-home'} ${fits(tune.mood, n) ? '' : 'data-off'}></div>`).join('');
    }
    // Other lines show faintly behind this one.
    const ghosts = tune.parts.flatMap((p, i) => (i === this.line ? [] : p.notes.map((x) => this.box(x, heights, 'ghost'))));
    const focused = document.activeElement?.closest?.('#roll-notes [data-id]')?.dataset.id;
    $('roll-notes').innerHTML = ghosts.join('') + this.part.notes.map((x) => this.box(x, heights)).join('');
    if (focused) $('roll-notes').querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
  }

  place(n) {
    return n % 12 ? `note ${this.heights.length - this.heights.indexOf(n)} from the bottom` : 'the home note';
  }

  box(x, heights, kind) {
    const row = heights.indexOf(x.n);
    if (row < 0) return '';
    const at = `left:${x.s * this.stepW}px;top:${row * ROW_H}px;width:${x.len * this.stepW - 1}px`;
    if (kind) return `<span class="ghost" style="${at}"></span>`;
    const bar = Math.floor(x.s / STEPS_PER_BAR) + 1;
    return `<button type="button" class="note-box" data-id="${x.id}" aria-pressed="${x.id === this.picked}" style="${at};--v:${0.35 + x.v * 0.65}"
      aria-label="${this.place(x.n)}, bar ${bar} step ${(x.s % STEPS_PER_BAR) + 1}, ${x.len} long"></button>`;
  }

  /** Where the tune is playing, in steps; null for nowhere. */
  setNow(step) {
    const el = $('roll-now');
    el.hidden = step === null;
    if (step !== null) el.style.transform = `translateX(${step * this.stepW}px)`;
  }
}
