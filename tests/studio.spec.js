// Stage 2: drum machine, effects, describe it, layers, bounced and starter sounds.
import { test, expect } from '@playwright/test';
import { open, reopen, fakeViewer, openView } from './helpers.js';

const view = (page, name) => openView(page, name);
const drums = (page) => page.evaluate(() => window.__app.project.drums);

/** Render the song and measure it: rms per bar, peak, and whether every sample is a number. */
const measure = (page) => page.evaluate(async () => {
  const mix = await window.__app.renderSong({ tail: true });
  const d = mix.getChannelData(0);
  const bar = (16 * 60 / window.__app.project.song.tempo / 4) * mix.sampleRate;
  const rms = (a, b) => Math.sqrt(d.subarray(a, b).reduce((s, v) => s + v * v, 0) / Math.max(1, b - a));
  return {
    seconds: mix.duration,
    finite: d.every(Number.isFinite),
    peak: d.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
    bars: Array.from({ length: window.__app.project.song.bars }, (_, i) => rms(Math.round(i * bar), Math.round((i + 1) * bar))),
  };
});
const emptySong = (page) => page.evaluate(() => window.__app.project.song.tracks.forEach((t) => (t.clips = [])));

test('steps switch on and off, can be edited, and are remembered', async ({ page }) => {
  const errors = await open(page);
  await view(page, 'drums');
  await expect(page.locator('#wave-panel')).toBeHidden();
  const step = page.locator('.drum-row[data-row="1"] .step').nth(2);
  await step.click();
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#drum-edit').click();
  await step.click();
  await page.locator('[data-roll="3"]').click();
  await page.locator('#step-v').fill('40');
  await page.locator('#step-nudge').fill('-20');
  expect((await drums(page)).rows[1].steps).toEqual({ 2: { v: 0.4, roll: 3, pitch: 0, nudge: -0.2, slide: false } });
  await page.locator('#drum-edit').click();
  await reopen(page);
  expect((await drums(page)).rows[1].steps[2].roll).toBe(3);
  await view(page, 'drums');
  await step.click();
  expect((await drums(page)).rows[1].steps).toEqual({});
  expect(errors).toEqual([]);
});

test('a ready-made beat plays by itself, then under the song except in skipped bars', async ({ page }) => {
  await open(page);
  await emptySong(page);
  await view(page, 'drums');
  await page.locator('#beat-pick').selectOption('Four on the floor');
  await expect(page.locator('#drum-play')).toHaveText('Stop drums');
  await expect(page.locator('#song-tempo')).toHaveValue('124');
  await expect(page.locator('.step[data-now]').first()).toBeAttached();
  await page.locator('#drum-play').click();
  await expect(page.locator('.step[data-now]')).toHaveCount(0);
  await page.locator('[data-loop="drums"][data-at="1"]').dispatchEvent('click');
  await expect(page.locator('[data-loop="drums"][data-at="1"]')).toHaveAttribute('aria-pressed', 'false');
  const m = await measure(page);
  expect(m.finite).toBe(true);
  expect(m.bars[0]).toBeGreaterThan(0.05);
  expect(m.bars[1]).toBeLessThan(m.bars[0] / 4);
  expect(m.bars[2]).toBeGreaterThan(0.05);
  await page.locator('[data-mute="drums"]').dispatchEvent('click');
  expect((await measure(page)).peak).toBe(0);
});

test('hats cut open hats, the 808 slides, and rolls repeat', async ({ page }) => {
  await open(page);
  await emptySong(page);
  const r = await page.evaluate(async () => {
    const { project, renderSong } = window.__app;
    const S = (o = {}) => ({ v: 1, roll: 1, pitch: 0, nudge: 0, slide: false, ...o });
    project.setTempo(60); // a step is a quarter of a second
    const render = async (rows) => {
      project.editDrums((d) => d.rows.forEach((row, i) => (row.steps = rows[i] || {})));
      return (await renderSong({ tail: false })).getChannelData(0);
    };
    const rms = (d, a, b) => Math.sqrt(d.subarray(a * 44100, b * 44100).reduce((s, v) => s + v * v, 0) / ((b - a) * 44100));
    project.editDrums((d) => { d.rows[4].length = 1; d.rows[7].length = 1; d.rows[7].tone = 0; });
    const open = await render({ 4: { 0: S() } });
    const cut = await render({ 4: { 0: S() }, 3: { 1: S() } });
    const roll = await render({ 5: { 0: S({ roll: 4 }) } });
    const crossings = (d, a, b) => {
      let n = 0;
      for (let i = Math.round(a * 44100); i < b * 44100; i++) if (d[i - 1] < 0 && d[i] >= 0) n++;
      return n / (b - a);
    };
    const slid = await render({ 7: { 0: S(), 2: S({ pitch: 12, slide: true }) } });
    const starts = [0, 1, 2, 3].map((k) => rms(roll, k * 0.0625 + 0.001, k * 0.0625 + 0.01));
    return { open: rms(open, 0.45, 0.6), cut: rms(cut, 0.45, 0.6), starts, before: crossings(slid, 0.2, 0.48), after: crossings(slid, 0.62, 0.95) };
  });
  expect(r.cut).toBeLessThan(r.open / 5);
  for (const s of r.starts) expect(s).toBeGreaterThan(0.02);
  expect(r.after / r.before).toBeGreaterThan(1.8);
  expect(r.after / r.before).toBeLessThan(2.2);
});

test('a drum row can play your own chop', async ({ page }) => {
  await open(page);
  await emptySong(page);
  await view(page, 'drums');
  await page.locator('#drum-sound').selectOption('demo-loop|3');
  await page.locator('.drum-row[data-row="0"] .step').first().click();
  await expect(page.locator('.drum-row[data-row="0"] .drum-name')).toHaveText('Demo loop 4');
  expect((await measure(page)).bars[0]).toBeGreaterThan(0.01);
});

// Four parts that run side by side; together they cover every effect.
const PARTS = 4;
for (let part = 0; part < PARTS; part++) test(`every effect changes the sound and stays under control (${part + 1} of ${PARTS})`, async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await open(page);
  const results = await page.evaluate(async ([part, parts]) => {
    const { EFFECTS, freshFx } = await import('/js/effects.js');
    const { project, renderSong } = window.__app;
    project.song.tracks.forEach((t) => (t.clips = []));
    project.addClip(0, 0, 'demo-loop', -1);
    project.setBars(2);
    const track = `track:${project.song.tracks[0].id}`;
    const render = async (fx) => {
      project.setFx(track, fx);
      const m = await renderSong({ tail: false });
      return [m.getChannelData(0), m.getChannelData(1)];
    };
    const plain = await render([]);
    const again = await render([]);
    const diff = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
    const all = Object.entries(EFFECTS).filter((_, i) => i % parts === part).flatMap(([type, e]) => [
      ...Object.entries(e.presets).slice(0, 2).map(([n, p]) => [`${type} ${n}`, freshFx(type, p)]),
      [`${type} full`, freshFx(type, Object.fromEntries(e.params.map((d) => [d.key, d.choices ? d.choices.length - 1 : 100])))]]);
    const out = [];
    for (let i = 0; i < all.length; i += 1) {
      const [name, fx] = all[i];
      const [l, r] = await render([fx]);
      out.push({ name, change: diff(l, plain[0]) + diff(r, plain[1]), peak: l.reduce((m, v) => Math.max(m, Math.abs(v)), 0), rms: Math.sqrt(l.reduce((s, v) => s + v * v, 0) / l.length), finite: l.every(Number.isFinite) });
    }
    return { same: diff(plain[0], again[0]), out };
  }, [part, PARTS]);
  expect(results.same).toBeLessThan(1e-6);
  expect(results.out.length).toBeGreaterThan(5);
  for (const r of results.out) {
    expect(r.finite, r.name).toBe(true);
    expect(r.change, r.name).toBeGreaterThan(0.002);
    expect(r.rms, r.name).toBeGreaterThan(0.002);
    expect(r.peak, r.name).toBeLessThan(1.3);
  }
  expect(errors).toEqual([]);
});

test('the rack adds, orders, switches off and removes effects, and saves a chain', async ({ page }) => {
  await open(page);
  await page.locator('#insp-fx').click();
  await expect(page.locator('#rack-target')).toHaveValue('pad:demo-loop:0');
  await page.locator('#rack-add').selectOption('reverb');
  await page.locator('#rack-add').selectOption('delay');
  const types = () => page.evaluate(() => window.__app.project.pads[0].fx.map((f) => `${f.type}${f.on ? '' : ' off'}`));
  expect(await types()).toEqual(['reverb', 'delay']);
  await page.locator('.fx').nth(1).locator('[data-do=earlier]').click();
  expect(await types()).toEqual(['delay', 'reverb']);
  await page.locator('.fx').first().locator('[data-do=on]').click();
  expect(await types()).toEqual(['delay off', 'reverb']);
  await page.locator('.fx').first().locator('[data-do=remove]').click();
  await page.locator('.fx [data-knob=room]').selectOption('2');
  await page.locator('#rack-name').fill('My room');
  await page.locator('#rack-save').click();
  await expect(page.locator('#rack-status')).toContainText('Saved My room');
  await reopen(page);
  await view(page, 'effects');
  await page.locator('#rack-chain').selectOption('sMy room');
  expect(await page.evaluate(() => window.__app.project.song.fx.map((f) => [f.type, f.p.room]))).toEqual([['reverb', 2]]);
});

test('describing a sound uses Claude\'s chain, and a ready-made one when Claude fails', async ({ page }) => {
  await fakeViewer(page, { answer: [{ name: 'Cave radio', chain: [{ type: 'dirt', p: { drive: 999 } }, { type: 'nope' }] }, { reject: 'rate_limited' }] });
  await open(page);
  await view(page, 'effects');
  await page.locator('#rack-words').fill('a radio in a cave');
  await page.locator('#rack-go').click();
  await expect(page.locator('#rack-status')).toContainText('Claude made "Cave radio"');
  expect(await page.evaluate(() => window.__app.project.song.fx.map((f) => [f.type, f.p.drive]))).toEqual([['dirt', 100]]);
  await page.locator('#rack-words').fill('under the sea');
  await page.locator('#rack-go').click();
  await expect(page.locator('#rack-status')).toContainText('Claude is busy right now');
  expect(await page.evaluate(() => window.__app.project.song.fx.map((f) => f.type))).toEqual(['filter', 'chorus', 'reverb']);
});

test('layers play with a pad, and pads and songs become new sounds', async ({ page }) => {
  await open(page);
  await page.locator('#layer-add').selectOption('demo-bass|0');
  await expect(page.locator('.layer')).toHaveCount(1);
  const level = await page.evaluate(async () => {
    const { engine, project } = window.__app;
    const rms = async () => {
      const d = (await engine.renderPart({ sound: 'demo-loop', pad: 0 })).getChannelData(0);
      return d.reduce((s, v) => s + v * v, 0);
    };
    const both = await rms();
    project.setPad(0, { layers: [] });
    return both / (await rms());
  });
  expect(level).toBeGreaterThan(1.1);
  await page.locator('#insp-bounce').click();
  await expect(page.locator('.sound[aria-pressed=true]')).toHaveText('Demo loop 1 made');
  await page.locator('#insp-swell').click();
  await expect(page.locator('.sound[aria-pressed=true]')).toContainText('swell');
  const rising = await page.evaluate(() => {
    const d = window.__app.buffer.getChannelData(0);
    const part = (a, b) => d.subarray(d.length * a, d.length * b).reduce((s, v) => s + v * v, 0);
    return part(0, 0.3) < part(0.5, 0.8);
  });
  expect(rising).toBe(true);
  await page.locator('#project-open').click();
  await page.locator('#song-bounce').click();
  await expect(page.locator('#project-status')).toContainText('to your sounds');
  await page.locator('#project-close').click();
  await reopen(page);
  await expect(page.locator('.sound')).toHaveCount(5);
  await expect(page.locator('.sound[data-missing]')).toHaveCount(0);
});

test('starter sounds can be heard and added, and come back after a reload', async ({ page }) => {
  await open(page);
  await page.locator('#pack-open').click();
  await page.locator('[data-pack="tune-dusty-keys"]').click();
  await page.locator('#pack-add').click();
  await expect(page.locator('#pack-status')).toHaveText('Added Dusty keys on track 1.');
  await page.locator('#pack-close').click();
  await expect(page.locator('.sound[aria-pressed=true]')).toHaveText('Dusty keys');
  await reopen(page);
  const back = await page.evaluate(() => ({ name: window.__app.project.active.name, seconds: window.__app.buffer.duration }));
  expect(back.name).toBe('Dusty keys');
  expect(back.seconds).toBeCloseTo((8 * 60) / 84, 2);
});

test('reverb rings out past the end of an export, and only as long as it needs', async ({ page }) => {
  await open(page);
  const dry = await measure(page);
  await page.evaluate(async () => {
    const { freshFx } = await import('/js/effects.js');
    window.__app.project.setFx('mix', [freshFx('reverb', { room: 1, size: 60, mix: 50 })]);
  });
  const wet = await measure(page);
  expect(wet.seconds).toBeGreaterThan(dry.seconds + 0.5);
  expect(wet.seconds).toBeLessThan((16 * 60) / 92 + 8.1);
});

test('every view fits the screen with 44px targets', async ({ page }) => {
  await open(page);
  for (const name of ['drums', 'melody', 'effects', 'lab']) {
    await view(page, name);
    if (name === 'drums') await page.locator('#drum-edit').click();
    else if (name === 'melody') await page.locator('[data-line="1"]').click();
    else if (name === 'lab') await page.locator('[data-lab="scratch"]').click();
    else for (const t of ['filter', 'delay']) await page.locator('#rack-add').selectOption(t);
    const r = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('main button, main select, nav button, main input:not([type=checkbox])')].filter((b) => {
        const s = b.getBoundingClientRect();
        return s.width && !b.matches('.visually-hidden') && !b.closest('.clip, .roll-scroll') && (s.height < 43.5 || s.width < 43.5);
      }).map((b) => b.id || b.className),
    }));
    expect(r.over, name).toBeLessThanOrEqual(0);
    expect(r.small, name).toEqual([]);
  }
});
