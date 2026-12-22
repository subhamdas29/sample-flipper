// The effects rack: the chain on one thing at a time (the whole mix, a track, a drum, a pad),
// with ready-made chains, chains the person saved, and "describe it".
import { EFFECTS, CHAINS, MAX_FX, chainFrom, cleanChain, freshFx, knobText } from '../effects.js';
import { VOICES } from '../audio/drums.js';
import { LINES } from '../tune.js';
import { $, esc, sliders } from './dom.js';

export class Rack {
  /**
   * @param {import('../state.js').Project} project
   * @param {{onHear:(target:string)=>void, onDescribe:(words:string, name:string, signal:AbortSignal)=>Promise<{name:string,chain:object[],text:string}>,
   *   load:()=>Promise<object>, save:(saved:object)=>Promise<boolean>}} handlers
   */
  constructor(project, handlers) {
    this.project = project;
    this.h = handlers;
    this.target = 'mix';
    this.shape = '';
    this.saved = {};
    this.ctl = null;
    this.list = $('rack-list');
    $('rack-target').addEventListener('change', (e) => this.show(e.target.value));
    $('rack-hear').addEventListener('click', () => handlers.onHear(this.target));
    $('rack-add').innerHTML = `<option value="">Add an effect</option>${Object.entries(EFFECTS).map(([type, e]) => `<option value="${type}">${esc(e.name)}</option>`).join('')}`;
    $('rack-add').addEventListener('change', (e) => {
      const type = e.target.value;
      e.target.value = '';
      if (type) this.set([...this.fx, freshFx(type, Object.values(EFFECTS[type].presets)[0])]);
    });
    $('rack-chain').addEventListener('change', (e) => {
      const [kind, name] = [e.target.value.slice(0, 1), e.target.value.slice(1)];
      e.target.value = '';
      if (kind === 'c') this.set(chainFrom(CHAINS[name]));
      else if (kind === 's' && this.saved[name]) this.set(cleanChain(this.saved[name]).map((f) => freshFx(f.type, f.p)));
      else if (kind === 'x') this.set([]);
    });
    $('rack-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.describe();
    });
    $('rack-save').addEventListener('click', () => this.keep());
    this.list.addEventListener('click', (e) => this.onClick(e));
    this.list.addEventListener('change', (e) => this.onChange(e));
    handlers.load().then((saved) => {
      for (const [name, chain] of Object.entries(saved || {}).slice(0, 40)) this.saved[String(name).slice(0, 32)] = cleanChain(chain);
      this.renderChains();
    });
    this.renderChains();
  }

  get fx() {
    return this.project.fxHolder(this.target)?.fx || [];
  }

  set(list) {
    this.project.setFx(this.target, list);
  }

  show(target) {
    this.target = target;
    this.update();
  }

  renderChains() {
    const names = Object.keys(this.saved);
    $('rack-chain').innerHTML = `<option value="">Ready-made chains</option>
      <optgroup label="Ready-made">${Object.keys(CHAINS).map((n) => `<option value="c${esc(n)}">${esc(n)}</option>`).join('')}</optgroup>
      ${names.length ? `<optgroup label="Yours">${names.map((n) => `<option value="s${esc(n)}">${esc(n)}</option>`).join('')}</optgroup>` : ''}
      <option value="x">No effects</option>`;
  }

  targets() {
    const p = this.project;
    const mark = (fx) => (fx.length ? ` (${fx.length})` : '');
    const opt = (v, text, fx) => `<option value="${v}">${esc(text)}${mark(fx)}</option>`;
    return `${opt('mix', 'Whole mix', p.song.fx)}
      <optgroup label="Melody">${opt('tune', 'All lines', p.tune.fx)}${p.tune.parts.map((t, i) => opt(`part:${i}`, LINES[i].name, t.fx)).join('')}</optgroup>
      <optgroup label="Tracks">${p.song.tracks.map((t) => opt(`track:${t.id}`, t.name, t.fx)).join('')}</optgroup>
      <optgroup label="Drums">${opt('drums', 'All drums', p.drums.fx)}${p.drums.rows.map((r, i) =>
        opt(`row:${i}`, `${r.chop ? 'Your chop' : VOICES[r.voice].name}, row ${i + 1}`, r.fx)).join('')}</optgroup>
      ${p.sounds.map((s) => `<optgroup label="${esc(s.name)}">${s.pads.slice(0, s.points.length - 1).map((pad, i) =>
        opt(`pad:${s.id}:${i}`, `${s.name}, pad ${i + 1}`, pad.fx)).join('')}</optgroup>`).join('')}`;
  }

  update() {
    if (!this.project.fxHolder(this.target)) this.target = 'mix';
    const html = this.targets();
    const select = $('rack-target');
    if (html !== this.targetHtml) select.innerHTML = this.targetHtml = html;
    select.value = this.target;
    const { fx } = this;
    $('rack-add').disabled = fx.length >= MAX_FX;
    $('rack-save').disabled = !fx.length;
    const shape = `${this.target}|${fx.map((f) => f.id + f.type).join()}`;
    if (shape !== this.shape) this.build(fx);
    this.shape = shape;
    for (const f of fx) this.refresh(f);
  }

  build(fx) {
    if (!fx.length) {
      this.list.innerHTML = '<p class="note">No effects here yet. Add one, pick a ready-made chain, or describe the sound you want.</p>';
      return;
    }
    this.list.innerHTML = fx.map((f, i) => {
      const e = EFFECTS[f.type];
      return `<section class="fx" data-fx="${f.id}" aria-label="${esc(e.name)}">
        <div class="fx-head"><strong title="${esc(e.hint)}">${esc(e.name)}</strong>
          <div class="fx-tools">
            <button type="button" class="btn toggle" data-do="on">On</button>
            <button type="button" class="btn icon" data-do="earlier" aria-label="Move ${esc(e.name)} earlier" ${i ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg></button>
            <button type="button" class="btn icon" data-do="later" aria-label="Move ${esc(e.name)} later" ${i < fx.length - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button>
            <button type="button" class="btn icon" data-do="remove" aria-label="Remove ${esc(e.name)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
          </div></div>
        <div class="fx-picks">
          <label class="field-inline">Preset <select data-preset><option value="">Choose</option>${Object.keys(e.presets).map((n) => `<option>${esc(n)}</option>`).join('')}</select></label>
          ${e.params.filter((d) => d.choices).map((d) => `<label class="field-inline">${esc(d.label)} <select data-knob="${d.key}">${d.choices.map((c, v) => `<option value="${v}">${esc(c)}</option>`).join('')}</select></label>`).join('')}
        </div><div class="fields"></div></section>`;
    }).join('');
    this.knobs = new Map(fx.map((f) => {
      const root = this.list.querySelector(`[data-fx="${f.id}"] .fields`);
      return [f.id, sliders(root, `k-${f.id}`, EFFECTS[f.type].params.filter((d) => !d.choices).map((d) => ({
        key: d.key, label: d.label, min: 0, max: 100, step: 1, ends: d.ends, reset: d.def, text: (v) => knobText(d, v),
      })), (key, value) => this.patch(f.id, (x) => ({ ...x, p: { ...x.p, [key]: value } })))];
    }));
  }

  refresh(f) {
    const el = this.list.querySelector(`[data-fx="${f.id}"]`);
    el.toggleAttribute('data-off', !f.on);
    const on = el.querySelector('[data-do=on]');
    on.setAttribute('aria-pressed', String(f.on));
    on.textContent = f.on ? 'On' : 'Off';
    for (const s of el.querySelectorAll('[data-knob]')) s.value = String(f.p[s.dataset.knob]);
    this.knobs.get(f.id).set(f.p);
  }

  patch(id, fn) {
    this.set(this.fx.map((f) => (f.id === id ? fn(f) : f)));
  }

  onClick(e) {
    const act = e.target.closest('[data-do]')?.dataset.do;
    const id = e.target.closest('[data-fx]')?.dataset.fx;
    if (!act || !id) return;
    const list = [...this.fx];
    const i = list.findIndex((f) => f.id === id);
    if (act === 'on') return this.patch(id, (f) => ({ ...f, on: !f.on }));
    const [f] = list.splice(i, 1);
    if (act !== 'remove') list.splice(act === 'earlier' ? i - 1 : i + 1, 0, f);
    this.set(list);
    // The rack was rebuilt: keep keyboard focus nearby.
    (this.list.querySelector(`[data-fx="${id}"] [data-do="${act}"]:not(:disabled)`) || $('rack-add')).focus();
  }

  onChange(e) {
    const id = e.target.closest('[data-fx]')?.dataset.fx;
    if (!id) return;
    if (e.target.dataset.knob) this.patch(id, (f) => ({ ...f, p: { ...f.p, [e.target.dataset.knob]: Number(e.target.value) } }));
    else if ('preset' in e.target.dataset && e.target.value) {
      const name = e.target.value;
      e.target.value = '';
      this.patch(id, (f) => ({ ...f, p: { ...freshFx(f.type, EFFECTS[f.type].presets[name]).p } }));
    }
  }

  async describe() {
    const words = $('rack-words').value.trim();
    if (!words || this.ctl) return;
    const ctl = new AbortController();
    this.ctl = ctl;
    const go = $('rack-go');
    const { target } = this;
    go.setAttribute('aria-busy', 'true');
    this.say('Claude is choosing effects.');
    try {
      const made = await this.h.onDescribe(words, $('rack-target').selectedOptions[0].textContent, ctl.signal);
      this.project.setFx(target, made.chain);
      $('rack-name').value = made.name;
      this.say(made.text);
      this.h.onHear(target);
    } finally {
      this.ctl = null;
      go.removeAttribute('aria-busy');
    }
  }

  async keep() {
    const name = $('rack-name').value.trim().slice(0, 32);
    if (!name) {
      this.say('Type a name for this chain first.');
      $('rack-name').focus();
      return;
    }
    this.saved[name] = structuredClone(this.fx);
    this.renderChains();
    this.say((await this.h.save(this.saved)) ? `Saved ${name}. It is in the list of chains.` : `${name} is kept until you close the page, because storage is blocked here.`);
  }

  say(text) {
    $('rack-status').textContent = text;
  }
}
