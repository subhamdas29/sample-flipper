// The drum machine: eight rows of steps, a page per bar. Tap a step to switch it on or off. With
// Edit steps on, a tap picks a step instead, and its loudness, roll, pitch and timing show below.
import { STEPS_PER_BAR } from '../config.js';
import { VOICES } from '../audio/drums.js';
import { KITS, BEATS, HITS } from '../drumkit.js';
import { DRUM_BARS, ROLLS, hitOf } from '../drums.js';
import { $, esc, sliders, twoTap } from './dom.js';
import { panText, pitchText } from './inspector.js';

const percent = (v) => `${Math.round(v * 100)}%`;
const hundred = { toUi: (v) => Math.round(v * 100), fromUi: (v) => v / 100 };
const FIELDS = [
  { key: 'pitch', label: 'Pitch', min: -24, max: 24, step: 1, text: pitchText, ends: ['Lower', 'Higher'], reset: 0 },
  { key: 'length', label: 'Length', min: 0, max: 100, step: 1, text: percent, ends: ['Short', 'Long'], ...hundred, reset: 0.5 },
  { key: 'tone', label: 'Tone', min: 0, max: 100, step: 1, text: percent, ends: ['Dark', 'Bright'], ...hundred, reset: 0.5 },
  { key: 'punch', label: 'Punch', min: 0, max: 100, step: 1, text: percent, ends: ['Soft', 'Hard'], ...hundred, reset: 0.5 },
  { key: 'volume', label: 'Volume', min: 0, max: 150, step: 1, text: percent, ...hundred, reset: 0.8 },
  { key: 'pan', label: 'Pan', min: -100, max: 100, step: 1, text: panText, ends: ['Left', 'Right'], ...hundred, reset: 0 },
];
const STEP_FIELDS = [
  { key: 'v', label: 'Loudness', min: 5, max: 100, step: 1, text: percent, ...hundred, reset: 0.8 },
  { key: 'pitch', label: 'Pitch', min: -24, max: 24, step: 1, text: pitchText, ends: ['Lower', 'Higher'], reset: 0 },
  { key: 'nudge', label: 'Timing', min: -50, max: 50, step: 1, text: (v) => (v ? `${Math.abs(Math.round(v * 100))}% ${v < 0 ? 'early' : 'late'}` : 'On the grid'), ends: ['Early', 'Late'], ...hundred, reset: 0 },
];
const options = (list) => list.map((n) => `<option>${esc(n)}</option>`).join('');

export class BeatBox {
  /**
   * @param {import('../state.js').Project} project
   * @param {{onPlay:()=>void, onHear:(row:number, step?:object)=>void, onBeat:(name:string)=>void, onKit:(name:string)=>void,
   *   onHit:(row:number, id:string)=>void, onEffects:(target:string)=>void}} handlers
   */
  constructor(project, handlers) {
    this.project = project;
    this.h = handlers;
    this.row = 0;
    this.page = 0;
    this.editing = false;
    this.step = null; // the picked step, counted over the whole beat
    this.now = -1;
    $('beat-pick').insertAdjacentHTML('beforeend', options(Object.keys(BEATS)));
    $('kit-pick').insertAdjacentHTML('beforeend', options(Object.keys(KITS)));
    $('drum-bars').innerHTML = DRUM_BARS.map((b) => `<option value="${b}">${b} ${b === 1 ? 'bar' : 'bars'}</option>`).join('');
    this.grid = $('drum-grid');
    this.grid.innerHTML = project.drums.rows.map((_, r) => `<div class="drum-row" data-row="${r}">
      <div class="drum-head"><button type="button" class="drum-name" data-pick="${r}"></button>
        <button type="button" class="btn mute" data-row-mute="${r}">Mute</button></div>
      ${Array.from({ length: STEPS_PER_BAR }, (__, s) => `<button type="button" class="step" data-step="${s}"><span class="step-roll"></span></button>`).join('')}</div>`).join('');
    this.rows = [...this.grid.querySelectorAll('.drum-row')].map((el) => ({
      el, name: el.querySelector('.drum-name'), mute: el.querySelector('.mute'), steps: [...el.querySelectorAll('.step')],
    }));

    this.grid.addEventListener('click', (e) => {
      const r = Number(e.target.closest('.drum-row')?.dataset.row);
      if (e.target.closest('[data-row-mute]')) project.editDrums((d) => (d.rows[r].mute = !d.rows[r].mute));
      else if (e.target.closest('[data-pick]')) {
        this.pick(r);
        handlers.onHear(r);
      } else if (e.target.closest('.step')) this.tap(r, this.page * STEPS_PER_BAR + Number(e.target.closest('.step').dataset.step));
    });
    this.grid.addEventListener('keydown', (e) => this.onKey(e));

    $('drum-play').addEventListener('click', handlers.onPlay);
    const once = (id, fn) => $(id).addEventListener('change', (e) => {
      const v = e.target.value;
      e.target.value = '';
      if (v) fn(v);
    });
    once('beat-pick', handlers.onBeat);
    once('kit-pick', handlers.onKit);
    $('drum-bars').addEventListener('change', (e) => project.editDrums((d) => (d.bars = Number(e.target.value))));
    $('drum-pages').addEventListener('click', (e) => {
      const b = e.target.closest('[data-page]');
      if (!b) return;
      this.page = Number(b.dataset.page);
      this.step = null;
      this.update();
    });
    $('drum-edit').addEventListener('click', () => {
      this.editing = !this.editing;
      if (!this.editing) this.step = null;
      this.update();
    });
    $('drum-copy').addEventListener('click', () => project.editDrums((d) => {
      // Copy this bar over the others.
      for (const row of d.rows) {
        for (let s = 0; s < d.bars * STEPS_PER_BAR; s++) {
          const from = row.steps[this.page * STEPS_PER_BAR + (s % STEPS_PER_BAR)];
          if (from) row.steps[s] = { ...from };
          else delete row.steps[s];
        }
      }
    }));
    twoTap($('drum-clear'), 'Tap again to clear', () => project.editDrums((d) => d.rows.forEach((r) => (r.steps = {}))));

    this.sliders = sliders($('drum-fields'), 'drum', FIELDS, (key, value) => project.editDrums((d) => (d.rows[this.row][key] = value)));
    $('drum-fields').addEventListener('change', () => handlers.onHear(this.row));
    this.stepSliders = sliders($('step-fields'), 'step', STEP_FIELDS, (key, value) => this.setStep({ [key]: value }));
    $('step-fields').addEventListener('change', () => this.hearStep());
    $('step-rolls').innerHTML = `<span class="seg-label">Roll</span>${ROLLS.map((n) => `<button type="button" class="seg-btn" data-roll="${n}">${n}</button>`).join('')}`;
    $('step-rolls').addEventListener('click', (e) => {
      const b = e.target.closest('[data-roll]');
      if (b) this.setStep({ roll: Number(b.dataset.roll) });
    });
    $('step-slide').addEventListener('change', (e) => this.setStep({ slide: e.target.checked }));
    $('drum-sound').addEventListener('change', (e) => {
      handlers.onHit(this.row, e.target.value);
      handlers.onHear(this.row);
    });
    $('drum-fx').addEventListener('click', () => handlers.onEffects(`row:${this.row}`));
    $('drums-fx').addEventListener('click', () => handlers.onEffects('drums'));
    $('drums-volume').addEventListener('input', (e) => project.editDrums((d) => (d.volume = Number(e.target.value) / 100)));
  }

  pick(r) {
    this.row = r;
    this.step = null;
    this.update();
  }

  tap(r, s) {
    const { project } = this;
    const { steps } = project.drums.rows[r];
    this.row = r;
    if (this.editing) {
      this.step = s;
      if (!steps[s]) project.editDrums(() => (steps[s] = fresh()));
      else this.update();
      this.hearStep();
      return;
    }
    this.step = null;
    if (steps[s]) project.editDrums(() => delete steps[s]);
    else {
      project.editDrums(() => (steps[s] = fresh()));
      this.h.onHear(r, steps[s]);
    }
  }

  hearStep() {
    const s = this.project.drums.rows[this.row].steps[this.step];
    if (s) this.h.onHear(this.row, s);
  }

  setStep(patch) {
    const { steps } = this.project.drums.rows[this.row];
    if (steps[this.step]) this.project.editDrums(() => Object.assign(steps[this.step], patch));
  }

  onKey(e) {
    const el = e.target.closest('.step');
    const d = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if (!el || !d) return;
    e.preventDefault();
    const r = Number(el.closest('.drum-row').dataset.row) + d[0];
    this.rows[r]?.steps[Number(el.dataset.step) + d[1]]?.focus();
  }

  update(playing = this.playing) {
    this.playing = playing;
    const { drums, sounds } = this.project;
    if (this.page >= drums.bars) this.page = 0;
    const play = $('drum-play');
    play.textContent = playing ? 'Stop drums' : 'Play drums';
    play.setAttribute('aria-pressed', String(!!playing));
    $('drum-bars').value = String(drums.bars);
    $('drum-pages').hidden = drums.bars < 2;
    $('drum-copy').hidden = drums.bars < 2;
    $('drum-pages').innerHTML = `<span class="seg-label">Bar</span>${Array.from({ length: drums.bars }, (_, b) =>
      `<button type="button" class="seg-btn" data-page="${b}" aria-pressed="${b === this.page}">${b + 1}</button>`).join('')}`;
    $('drum-edit').setAttribute('aria-pressed', String(this.editing));
    $('drums-volume').value = String(Math.round(drums.volume * 100));
    $('drums-volume-out').textContent = percent(drums.volume);

    drums.rows.forEach((row, r) => {
      const ui = this.rows[r];
      const label = this.label(row);
      ui.name.textContent = label;
      ui.name.title = `${label}${row.chop ? '' : `, ${row.name}`}`;
      ui.name.setAttribute('aria-pressed', String(r === this.row));
      ui.mute.setAttribute('aria-pressed', String(row.mute));
      ui.mute.setAttribute('aria-label', `Mute ${label}`);
      ui.el.toggleAttribute('data-muted', row.mute);
      ui.steps.forEach((el, i) => {
        const at = this.page * STEPS_PER_BAR + i;
        const s = row.steps[at];
        el.setAttribute('aria-pressed', String(!!s));
        el.setAttribute('aria-label', `${label}, step ${i + 1}`);
        el.style.setProperty('--v', s ? String(0.25 + s.v * 0.75) : '0');
        el.toggleAttribute('data-picked', this.step === at && r === this.row);
        el.firstElementChild.textContent = s?.roll > 1 ? s.roll : '';
      });
    });

    const row = drums.rows[this.row];
    $('drum-title').textContent = this.label(row);
    const select = $('drum-sound');
    const chops = sounds.map((s) => `<optgroup label="${esc(s.name)}">${Array.from({ length: s.points.length - 1 }, (_, i) =>
      `<option value="${s.id}|${i}">${esc(s.name)}, pad ${i + 1}</option>`).join('')}</optgroup>`).join('');
    const html = `<option value="" hidden>Your own</option>${Object.entries(VOICES).map(([v, { name }]) =>
      `<optgroup label="${esc(name)}">${HITS.filter((h) => h.voice === v).map((h) => `<option value="${h.id}">${esc(name)}, ${esc(h.name.toLowerCase())}</option>`).join('')}</optgroup>`).join('')}${chops}`;
    if (html !== this.soundHtml) select.innerHTML = this.soundHtml = html;
    select.value = row.chop ? `${row.chop.sound}|${row.chop.pad}` : hitOf(row)?.id || '';
    this.sliders.set(row);
    for (const k of ['pitch', 'length', 'tone', 'punch']) this.sliders.els.get(k).input.closest('.field').hidden = !!row.chop;

    const step = row.steps[this.step];
    $('step-box').hidden = !this.editing;
    $('step-note').hidden = !!step;
    $('step-body').hidden = !step;
    if (step) {
      $('step-title').textContent = `Step ${(this.step % STEPS_PER_BAR) + 1}`;
      this.stepSliders.set(step);
      for (const b of $('step-rolls').querySelectorAll('[data-roll]')) b.setAttribute('aria-pressed', String(Number(b.dataset.roll) === step.roll));
      $('step-slide').checked = step.slide;
      $('step-slide').closest('label').hidden = row.voice !== 'sub' || !!row.chop;
    }
  }

  label(row) {
    if (!row.chop) return VOICES[row.voice].name;
    const s = this.project.sound(row.chop.sound);
    return s ? `${s.name} ${row.chop.pad + 1}` : 'Missing';
  }

  /** Light the column being played; -1 for none. */
  setNow(step) {
    const inPage = step >= 0 && Math.floor(step / STEPS_PER_BAR) === this.page ? step % STEPS_PER_BAR : -1;
    if (inPage === this.now) return;
    for (const { steps } of this.rows) {
      steps[this.now]?.removeAttribute('data-now');
      steps[inPage]?.setAttribute('data-now', '');
    }
    this.now = inPage;
  }
}

const fresh = () => ({ v: 0.8, roll: 1, pitch: 0, nudge: 0, slide: false });
