// Sound lab: pick a tool and a sound, shape it, hear it, keep it as a new sound.
import { LAB_TOOLS, SCRATCHES, cleanLab } from '../lab.js';
import { $, esc, sliders } from './dom.js';
import { cssColor } from './waveform.js';

const SCRATCH_SPAN = 2.5; // seconds of sound under the finger

export class LabBox {
  /**
   * @param {import('../state.js').Project} project
   * @param {{source:(ref:{sound:string,pad:number})=>Promise<AudioBuffer|null>,
   *   run:(key:string, job:object)=>Promise<{channels:Float32Array[], note:string}>,
   *   onHear:(channels:Float32Array[], sr:number, onEnd:()=>void)=>void, onHush:()=>void,
   *   onKeep:(name:string, channels:Float32Array[], sr:number)=>Promise<string|null>,
   *   onWarm:()=>void, onNeedle:(channels:Float32Array[], start:number)=>({move:Function, lift:Function}|null)}} handlers
   */
  constructor(project, handlers) {
    this.project = project;
    this.h = handlers;
    this.tool = 'cloud';
    this.settings = Object.fromEntries(Object.keys(LAB_TOOLS).map((k) => [k, cleanLab(k)]));
    this.path = null; // the last scratch
    this.result = null;
    this.playing = false;
    this.turn = 0; // goes up whenever a result in the making is out of date

    $('lab-tools').innerHTML = Object.entries(LAB_TOOLS).map(([k, t]) =>
      `<button type="button" class="chip" data-lab="${k}" aria-pressed="false">${esc(t.name)}</button>`).join('');
    $('lab-tools').addEventListener('click', (e) => {
      const b = e.target.closest('[data-lab]');
      if (b) this.choose(b.dataset.lab);
    });
    $('lab-presets').innerHTML = Object.keys(SCRATCHES).map((n) => `<button type="button" class="chip" data-scratch="${n}">${n}</button>`).join('');
    $('lab-presets').addEventListener('click', (e) => {
      const b = e.target.closest('[data-scratch]');
      if (b) this.playPreset(b.dataset.scratch);
    });
    $('lab-source').addEventListener('change', () => {
      this.path = null;
      this.changed();
      this.loadSource();
    });
    $('lab-second').addEventListener('change', () => this.changed());
    $('lab-pick').addEventListener('change', (e) => {
      this.settings[this.tool][LAB_TOOLS[this.tool].pick.key] = e.target.value;
      this.changed();
    });
    $('lab-hear').addEventListener('click', () => (this.playing ? this.hush() : this.hear()));
    $('lab-keep').addEventListener('click', () => this.keep());
    this.listenToFinger($('lab-in'));
    new ResizeObserver(() => this.draw()).observe($('lab-in'));
    this.choose('cloud');
  }

  say(text) {
    $('lab-status').textContent = text;
  }

  choose(key) {
    this.hush();
    this.tool = key;
    const tool = LAB_TOOLS[key];
    for (const b of $('lab-tools').children) b.setAttribute('aria-pressed', String(b.dataset.lab === key));
    this.sliders = sliders($('lab-fields'), 'lab', tool.knobs, (k, v) => {
      this.settings[key][k] = v;
      this.sliders.set(this.settings[key]);
      if (key === 'scratch') this.draw();
      this.changed();
    });
    this.sliders.set(this.settings[key]);
    $('lab-pick-field').hidden = !tool.pick;
    if (tool.pick) {
      $('lab-pick-label').textContent = tool.pick.label;
      $('lab-pick').innerHTML = tool.pick.options.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('');
      $('lab-pick').value = this.settings[key][tool.pick.key];
    }
    $('lab-second-field').hidden = !tool.second;
    if (tool.second) $('lab-second-label').textContent = tool.second.label;
    const scratch = key === 'scratch';
    $('lab-presets').hidden = !scratch;
    $('lab-in').toggleAttribute('data-touch', scratch);
    if (scratch) this.h.onWarm();
    this.secondHtml = null;
    this.result = null;
    this.turn++;
    this.update();
    this.say(tool.about);
  }

  /** Refresh the lists of sounds. */
  update() {
    const { project } = this;
    const list = project.sounds.map((s) => `<optgroup label="${esc(s.name)}"><option value="${s.id}|-1">${esc(s.name)}, all of it</option>${
      Array.from({ length: s.points.length - 1 }, (_, i) => `<option value="${s.id}|${i}">${esc(s.name)}, pad ${i + 1}</option>`).join('')}</optgroup>`).join('');
    const from = $('lab-source');
    if (list !== this.listHtml) {
      const was = from.value;
      from.innerHTML = this.listHtml = list;
      from.value = was;
      if (from.selectedIndex < 0) from.value = `${project.activeId}|-1`;
      this.secondHtml = null;
    }
    const { second } = LAB_TOOLS[this.tool];
    if (second && !this.secondHtml) {
      const pick = $('lab-second');
      const was = pick.value;
      pick.innerHTML = this.secondHtml = `<option value="">${esc(second.none)}</option>${list}`;
      pick.value = was;
      if (pick.selectedIndex < 0) pick.value = '';
    }
    this.loadSource();
    this.buttons();
  }

  buttons() {
    $('lab-hear').textContent = this.playing ? 'Stop' : 'Hear it';
    $('lab-hear').setAttribute('aria-pressed', String(this.playing));
    const idle = this.tool === 'scratch' && !this.path;
    $('lab-hear').disabled = idle;
    $('lab-keep').disabled = idle || !!this.keeping;
  }

  ref(id) {
    const [sound, pad] = $(id).value.split('|');
    return sound ? { sound, pad: Number(pad) } : null;
  }

  async loadSource() {
    const ref = this.ref('lab-source');
    const buf = ref && await this.h.source(ref);
    const now = this.ref('lab-source');
    if (!ref || now?.sound !== ref.sound || now.pad !== ref.pad) return;
    this.source = buf;
    this.draw();
  }

  /** The stretch of sound under the finger: [from, seconds]. */
  span() {
    const all = this.source?.duration || 0;
    const seconds = Math.min(all, SCRATCH_SPAN);
    return [(this.settings.scratch.at / 100) * (all - seconds), seconds];
  }

  slice() {
    const [from, seconds] = this.span();
    const { sampleRate: sr, numberOfChannels } = this.source;
    return Array.from({ length: numberOfChannels }, (_, c) => this.source.getChannelData(c).slice(Math.floor(from * sr), Math.floor((from + seconds) * sr)));
  }

  /** Something was changed: what was made before no longer counts. */
  changed() {
    this.result = null;
    this.turn++;
    this.draw();
    this.buttons();
    clearTimeout(this.timer);
    if (this.playing) this.timer = setTimeout(() => this.playing && this.hear(), 250);
  }

  /** Make the sound, or take the one already made. Null when overtaken by a newer change. */
  async make() {
    if (this.result) return this.result;
    const turn = ++this.turn;
    const { tool } = this;
    const buf = await this.h.source(this.ref('lab-source'));
    if (!buf) throw new Error('no sound');
    this.source = buf;
    const all = (b) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice());
    const job = { channels: all(buf), sampleRate: buf.sampleRate, params: { ...this.settings[tool] } };
    if (tool === 'scratch') {
      job.channels = this.slice();
      job.path = this.path;
    }
    const other = LAB_TOOLS[tool].second && this.ref('lab-second');
    if (other) {
      const b = await this.h.source(other);
      if (b) job.second = all(b);
    }
    this.say('Working on it.');
    const { channels, note } = await this.h.run(tool, job);
    if (turn !== this.turn) return null;
    this.result = { channels, note, sampleRate: buf.sampleRate };
    this.say(note || LAB_TOOLS[tool].about);
    this.draw();
    return this.result;
  }

  async hear() {
    this.playing = true;
    this.buttons();
    try {
      const r = await this.make();
      if (!r || !this.playing) return;
      const mine = (this.voice = {});
      this.h.onHear(r.channels, r.sampleRate, () => {
        if (this.voice !== mine) return;
        this.playing = false;
        this.buttons();
      });
    } catch (err) {
      console.error(err);
      this.hush();
      this.say('That did not work. Try another sound.');
    }
  }

  hush() {
    clearTimeout(this.timer);
    this.voice = null;
    this.playing = false;
    this.h.onHush();
    this.buttons();
  }

  async keep() {
    this.keeping = true;
    this.buttons();
    try {
      const r = await this.make();
      if (!r) return;
      const name = `${this.project.sound(this.ref('lab-source').sound).name.replace(/\.[a-z0-9]{2,4}$/i, '')} ${LAB_TOOLS[this.tool].name.toLowerCase()}`;
      this.say((await this.h.onKeep(name, r.channels, r.sampleRate)) || `Added ${name} to your sounds.`);
    } catch (err) {
      console.error(err);
      this.say('That did not work. Try another sound.');
    } finally {
      this.keeping = false;
      this.buttons();
    }
  }

  playPreset(name) {
    if (!this.source) return;
    const { seconds, path } = SCRATCHES[name];
    const [, span] = this.span();
    this.path = path.map(([t, x]) => [t * seconds, x * span]);
    this.changed();
    this.hear();
  }

  listenToFinger(canvas) {
    let needle = null;
    let path = null;
    let t0 = 0;
    const place = (e) => {
      const b = canvas.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * this.span()[1];
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (this.tool !== 'scratch' || !this.source || path) return;
      canvas.setPointerCapture(e.pointerId);
      this.hush();
      t0 = e.timeStamp;
      const x = place(e);
      path = [[0, x]];
      needle = this.h.onNeedle(this.slice(), x * this.source.sampleRate);
      this.finger = x;
      this.draw();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!path) return;
      const t = (e.timeStamp - t0) / 1000;
      if (t > 20) return; // long enough for one sound
      const x = place(e);
      if (t > path[path.length - 1][0]) path.push([t, x]);
      needle?.move(x * this.source.sampleRate);
      this.finger = x;
      this.draw();
    });
    const lift = () => {
      if (!path) return;
      needle?.lift();
      const done = path;
      const live = !!needle;
      path = null;
      needle = null;
      this.finger = undefined;
      if (done.length > 2) this.path = done;
      this.changed();
      if (done.length <= 2) return;
      this.say('Recorded. Keep it, or drag again.');
      if (!live) this.hear();
    };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
  }

  draw() {
    const scratch = this.tool === 'scratch';
    const from = $('lab-in');
    if (this.source) paint(from, scratch ? this.slice() : [this.source.getChannelData(0)], cssColor('--ink', from));
    $('lab-out').hidden = !this.result;
    if (this.result) paint($('lab-out'), this.result.channels, cssColor('--accent', $('lab-out')));
    if (scratch && this.finger !== undefined) {
      const g = from.getContext('2d');
      g.fillStyle = cssColor('--accent', from);
      g.fillRect((this.finger / this.span()[1]) * from.width - 1, 0, 3, from.height);
    }
  }
}

/** Draw a waveform across the whole canvas. */
function paint(canvas, [x], color) {
  const w = Math.round(canvas.clientWidth * devicePixelRatio);
  const h = Math.round(canvas.clientHeight * devicePixelRatio);
  if (!w || !h) return;
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = color;
  const per = x.length / w;
  const skip = Math.max(1, Math.floor(per / 60));
  for (let i = 0; i < w; i++) {
    let top = 0;
    for (let j = Math.floor(i * per); j < (i + 1) * per; j += skip) top = Math.max(top, Math.abs(x[j] || 0));
    const y = Math.max(1, top * h * 0.94);
    g.fillRect(i, (h - y) / 2, 1, y);
  }
}
