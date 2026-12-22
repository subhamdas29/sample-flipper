// Stage 1: pad shaping, moves, clip editing, Flip it, undo, export and Copy project.
import { test, expect } from '@playwright/test';
import { open, reopen, fakeViewer, fixture } from './helpers.js';

const PLAN = {
  name: 'Night drive', tempo: 84, swing: 0.4,
  pads: [{ chop: 4, reverse: true, pitch: -5, speed: 1, keep: true, filter: -0.4, fadeOut: 0.1, volume: 0.8 }, { chop: 9, pitch: 999, filter: 'x' }],
  pattern: [[0, 4, 0], [6, 9, 0], [10, 4, 1], [16, 4, 0], [22, 9, 0], [28, 1, 1], [31, 77, 0]],
  moves: [{ type: 'tape', step: 28 }, { type: 'explode', step: 2 }],
};
const flipState = (page) => page.evaluate(() => {
  const { project } = window.__app;
  return {
    tempo: project.song.tempo,
    swing: project.song.swing,
    pads: project.pads,
    clips: project.song.tracks.flatMap((t, track) => t.clips.map((c) => ({ track, sound: c.sound, pad: c.pad, step: c.step }))),
    moves: project.song.moves.map(({ type, step }) => ({ type, step })),
  };
});

test('every pad control changes the sound, with no clicks at the edges', async ({ page }) => {
  const errors = await open(page);
  const r = await page.evaluate(async () => {
    const { engine, project } = window.__app;
    const base = project.pads[8];
    const chop = project.chop(8);
    const len = chop.end - chop.start;
    const out = {};
    const measure = async (name, patch, options) => {
      const b = await engine.renderChop(chop, { ...base, ...patch }, undefined, options);
      const d = b.getChannelData(0);
      let sum = 0;
      let slope = 0;
      for (let i = 1; i < d.length; i++) { sum += d[i] ** 2; slope += (d[i] - d[i - 1]) ** 2; }
      out[name] = { times: b.duration / len, rms: Math.sqrt(sum / d.length), bright: Math.sqrt(slope / sum), edge: Math.max(Math.abs(d[0]), Math.abs(d[d.length - 1])) };
    };
    await measure('plain', {});
    await measure('tapeSlow', { speed: 0.5 });
    await measure('keepSlow', { speed: 0.5, keep: true });
    await measure('keepHigh', { pitch: 12, keep: true });
    await measure('muffled', { filter: -0.8 });
    await measure('thin', { filter: 0.8 });
    await measure('trimmed', { trimStart: 0.25, trimEnd: 0.25 });
    await measure('faded', { fadeIn: 0.2 });
    await measure('looped', { loop: true }, { seconds: len * 3 });
    return out;
  });
  for (const [name, m] of Object.entries(r)) {
    expect(m.edge, name).toBeLessThan(0.02);
    expect(m.rms, name).toBeGreaterThan(0.001);
  }
  expect(r.tapeSlow.times).toBeCloseTo(2, 1);
  expect(r.keepSlow.times).toBeCloseTo(2, 1);
  expect(r.keepHigh.times).toBeCloseTo(1, 1);
  expect(r.trimmed.times).toBeCloseTo(0.5, 1);
  expect(r.looped.times).toBeCloseTo(3, 1);
  expect(r.looped.rms).toBeGreaterThan(r.plain.rms * 0.7);
  expect(r.tapeSlow.bright).toBeLessThan(r.keepSlow.bright * 0.8);
  expect(r.keepHigh.bright).toBeGreaterThan(r.plain.bright * 1.3);
  expect(r.muffled.bright).toBeLessThan(r.plain.bright);
  expect(r.thin.bright).toBeGreaterThan(r.plain.bright);
  expect(errors).toEqual([]);
});

test('a looping pad keeps going until it is tapped again', async ({ page }) => {
  await open(page);
  await page.keyboard.press('1');
  await page.locator('#insp-loop').click();
  await page.keyboard.press('1');
  await page.waitForTimeout(900); // the chop alone is 0.33 s
  await expect(page.locator('.pad').nth(0)).toHaveAttribute('data-playing', '');
  await page.keyboard.press('1');
  await expect(page.locator('.pad').nth(0)).not.toHaveAttribute('data-playing', '');
});

test('Claude\'s flip is checked, lands on the pads and the song, and plays', async ({ page }) => {
  await fakeViewer(page, { answer: PLAN });
  const errors = await open(page);
  await page.locator('#flip-mood').fill('dreamy late night');
  await page.locator('#flip-go').click();
  await expect(page.locator('#flip-status')).toContainText('Night drive');
  const s = await flipState(page);
  expect(s.tempo).toBe(84);
  expect(s.swing).toBe(0.4);
  expect(s.pads[3]).toMatchObject({ reverse: true, pitch: -5, keep: true, filter: -0.4 });
  expect(s.pads[8]).toMatchObject({ pitch: 12, filter: 0 });
  // Six usable hits, twice over in a 4-bar song. The other sound's clip stays.
  expect(s.clips.filter((c) => c.sound === 'demo-loop' && c.pad >= 0)).toHaveLength(12);
  expect(s.clips.filter((c) => c.sound === 'demo-bass')).toHaveLength(1);
  expect(s.moves).toEqual([{ type: 'tape', step: 28 }, { type: 'tape', step: 60 }]);
  expect(await page.evaluate(() => window.__app.player.playing)).toBe(true);
  const prompt = await page.evaluate(() => window.__prompts[0]);
  expect(prompt).toContain('dreamy late night');
  await expect(page.locator('#flip-go')).toHaveText('Flip again');

  await page.locator('#flip-go').click();
  await expect.poll(() => page.evaluate(() => window.__prompts.length)).toBe(2);
  expect(await page.evaluate(() => window.__prompts[1])).toContain('clearly different');
  await page.locator('#undo').click();
  expect(errors).toEqual([]);
});

for (const [name, answer, words] of [
  ['a broken answer', { pattern: 'boom' }, 'did not fit'],
  ['a refusal', { reject: 'not_granted' }, 'not allowed'],
  ['a rate limit', { reject: 'rate_limited' }, 'busy'],
  ['no Claude at all', null, 'not available'],
]) {
  test(`with ${name}, Flip it still gives a playable flip`, async ({ page }) => {
    await fakeViewer(page, { answer });
    await open(page);
    await page.locator('[data-mood="angry drill"]').click();
    await expect(page.locator('#flip-status')).toContainText(words);
    const s = await flipState(page);
    expect(s.clips.filter((c) => c.sound === 'demo-loop').length).toBeGreaterThan(7);
    expect(s.tempo).toBeGreaterThanOrEqual(130);
    expect(await page.evaluate(() => window.__app.player.playing)).toBe(true);
  });
}

test('Random flip skips a slow answer, which is then ignored', async ({ page }) => {
  await fakeViewer(page, { answer: PLAN, delay: 700 });
  await open(page);
  await page.locator('#flip-go').click();
  await expect(page.locator('#flip-go')).toHaveText('Thinking');
  await page.locator('#flip-random').click();
  await expect(page.locator('#flip-status')).toContainText('by chance');
  const before = await flipState(page);
  await page.waitForTimeout(900);
  expect(await flipState(page)).toEqual(before);
});

test('undo and redo step through changes, and a removed sound comes back', async ({ page }) => {
  await open(page);
  const start = await page.evaluate(() => JSON.stringify(window.__app.project.song));
  await page.locator('#flip-random').click();
  const flipped = await page.evaluate(() => JSON.stringify(window.__app.project.song));
  await page.keyboard.press('Escape');
  await page.locator('#undo').click();
  expect(await page.evaluate(() => JSON.stringify(window.__app.project.song))).toBe(start);
  await expect(page.locator('#undo')).toBeDisabled();
  await page.locator('#redo').click();
  expect(await page.evaluate(() => JSON.stringify(window.__app.project.song))).toBe(flipped);

  await page.locator('.sound-remove').click();
  await page.locator('.sound-remove').click();
  await expect(page.locator('.sound')).toHaveText(['Demo bass']);
  await page.locator('#undo').click();
  await expect(page.locator('.sound')).toHaveText(['Demo bass', 'Demo loop']);
  await page.locator('.sound', { hasText: 'Demo loop' }).click();
  const before = await page.evaluate(() => window.__app.engine.playCount);
  await page.keyboard.press('1');
  expect(await page.evaluate(() => window.__app.engine.playCount)).toBe(before + 1);
});

// Whole-song renders are slow, so the moves are shared out over tests that run side by side.
for (const types of [['muffle', 'open', 'thin'], ['stutter8', 'stutter16', 'stutter32'], ['half', 'double', 'tape']]) {
  test(`moves change the mix where they are placed and nowhere else (${types.join(', ')})`, async ({ page }) => {
    await open(page);
    const r = await page.evaluate(async (list) => {
      const { project, renderSong } = window.__app;
      const step = 60 / project.song.tempo / 4;
      const render = async () => (await renderSong({ tail: false })).getChannelData(0);
      const diff = (a, b, from, to) => {
        let d = 0;
        let e = 1e-9;
        for (let i = Math.floor(from * step * 44100); i < Math.floor(to * step * 44100); i++) { d += (a[i] - b[i]) ** 2; e += a[i] ** 2; }
        return Math.sqrt(d / e);
      };
      const dry = await render();
      const out = {};
      for (const type of list) {
        project.song.moves = [];
        project.addMove(type, 16);
        const { len } = project.song.moves[0];
        const wet = await render();
        let peak = 0;
        for (const v of wet) peak = Math.max(peak, Math.abs(v));
        out[type] = { before: diff(dry, wet, 0, 15.9), during: diff(dry, wet, 17, 16 + len), after: diff(dry, wet, 16 + len + 2, 60), peak };
      }
      return out;
    }, types);
    expect(Object.keys(r)).toEqual(types);
    for (const [type, m] of Object.entries(r)) {
      expect(m.before, `${type} before`).toBeLessThan(0.01);
      expect(m.during, `${type} during`).toBeGreaterThan(0.15);
      expect(m.after, `${type} after`).toBeLessThan(0.05);
      expect(m.peak, `${type} peak`).toBeLessThan(1.3);
    }
  });
}

test('moves are placed on their own row, resized, and held live', async ({ page }) => {
  const errors = await open(page);
  await page.locator('[data-move="half"]').dispatchEvent('pointerdown', { button: 0 });
  await expect(page.locator('[data-move="half"]')).toHaveAttribute('data-held', '');
  await page.locator('body').dispatchEvent('pointerup');
  await expect(page.locator('[data-move="half"]')).not.toHaveAttribute('data-held', '');
  await page.locator('.lane[data-lane="moves"]').click({ position: { x: 30, y: 20 } });
  await expect(page.locator('.clip.move')).toHaveCount(1);
  await expect(page.locator('#strip')).toContainText('Half time');
  await page.locator('#strip [data-el="shorter"]').click();
  await expect(page.locator('#strip-len')).toHaveText('15 steps');
  await page.locator('#song-delete').click();
  await expect(page.locator('.clip.move')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a clip can be shortened, duplicated and nudged; a track renamed and turned down', async ({ page }) => {
  await open(page);
  await page.locator('.lane[data-track="1"] .clip').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#strip-len')).toHaveText('32 steps');
  await page.evaluate(() => { const p = window.__app.project; p.setClip(p.selectedClip, { len: 8 }); });
  await page.locator('#song-duplicate').click();
  const clips = await page.evaluate(() => window.__app.project.song.tracks[1].clips.map(({ step, len }) => ({ step, len })));
  expect(clips).toEqual([{ step: 32, len: 8 }, { step: 40, len: 8 }]);
  await page.locator('#strip-nudge').fill('25');
  await expect(page.locator('#strip [data-el="nudge-out"]')).toHaveText('25% late');

  await page.locator('[data-head="1"]').click();
  await page.locator('#strip-name').fill('Low end');
  await page.locator('#strip-name').press('Enter');
  await page.locator('#strip-volume').fill('50');
  await reopen(page);
  const t = await page.evaluate(() => window.__app.project.song.tracks[1]);
  expect(t).toMatchObject({ name: 'Low end', volume: 0.5 });
  expect(t.clips[1]).toMatchObject({ step: 40, len: 8, nudge: 0.25 });
});

test('whole sounds follow the song tempo, and swing holds back every second step', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const { project, renderSong } = window.__app;
    const onsets = async () => {
      const d = (await renderSong({ tail: false })).getChannelData(0);
      return d.findIndex((v) => Math.abs(v) > 0.02) / 44100;
    };
    project.setTempo(120);
    const width = document.querySelector('.lane[data-track="0"] .clip') && project.clipOptions(project.song.tracks[0].clips[0]).tempoMul;
    for (const t of project.song.tracks) t.clips = [];
    project.addClip(0, 1, 'demo-loop', 0);
    const straight = await onsets();
    project.setSwing(1);
    const swung = await onsets();
    return { width, straight, swung };
  });
  expect(r.width).toBeCloseTo(120 / 92, 3);
  expect(r.swung - r.straight).toBeCloseTo(0.0625, 2);
});

test('a looped bar plays over and over', async ({ page }) => {
  await open(page);
  await page.locator('[data-bar="2"]').dispatchEvent('click');
  await expect(page.locator('[data-bar="2"]')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__app.project.setTempo(180));
  await page.locator('#bar-play').click();
  const seen = [];
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(220);
    seen.push(await page.evaluate(() => window.__app.player.position()));
  }
  for (const s of seen) {
    expect(s).toBeGreaterThanOrEqual(32);
    expect(s).toBeLessThan(48);
  }
});

test('the song exports as a zip holding a WAV of the right length', async ({ page }) => {
  await fakeViewer(page);
  await open(page);
  await page.locator('#project-open').click();
  await page.locator('#export-tail').uncheck();
  await page.locator('#export-wav').click();
  await expect(page.locator('#project-status')).toHaveText('Saved.');
  const file = await page.evaluate(async () => {
    const s = window.__saved[0];
    const buf = await s.blob.arrayBuffer();
    const v = new DataView(buf);
    const nameLen = v.getUint16(26, true);
    const wav = buf.slice(30 + nameLen, 30 + nameLen + v.getUint32(18, true));
    const audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(wav);
    let peak = 0;
    for (const x of audio.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
    return { name: s.filename, seconds: audio.duration, peak };
  });
  expect(file.name).toMatch(/^fliplab-[\d-]+\.zip$/);
  expect(file.seconds).toBeCloseTo((4 * 4 * 60) / 92, 2);
  expect(file.peak).toBeGreaterThan(0.2);
});

test('without the downloads capability the export button is replaced by a plain line', async ({ page }) => {
  await fakeViewer(page, { downloads: false });
  await open(page);
  await page.locator('#project-open').click();
  await expect(page.locator('#export-note')).toContainText('Make your own copy');
  await expect(page.locator('#export-row')).toBeHidden();
});

test('a copied project opens elsewhere, and its missing sound is filled in by name', async ({ page, browser }) => {
  await open(page);
  await page.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(page.locator('[data-chop="hits"]')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { window.__app.project.addClip(3, 4); window.__app.project.setTempo(101); });
  const code = await page.evaluate(async () => {
    const { encodeProject } = await import('/js/share.js');
    return encodeProject(window.__app.project.toJSON());
  });
  const other = await (await browser.newContext()).newPage();
  await open(other);
  await other.locator('#project-open').click();
  await other.locator('#project-code').fill('not a project');
  await other.locator('#project-paste').click();
  await expect(other.locator('#project-status')).toContainText('not a Fliplab project');
  await other.locator('#project-code').fill(code);
  await other.locator('#project-paste').click();
  await expect(other.locator('#project-dialog')).toBeHidden();
  await expect(other.locator('.sound[data-missing]')).toHaveText('clicks.wav');
  await expect(other.locator('#song-tempo')).toHaveValue('101');
  await other.locator('#file').setInputFiles(fixture('clicks.wav'));
  await expect(other.locator('.sound[data-missing]')).toHaveCount(0);
  const s = await other.evaluate(() => {
    const p = window.__app.project;
    return { sounds: p.sounds.length, chops: p.chops.length, clips: p.song.tracks[3].clips.length, loud: window.__app.buffer.getChannelData(0).reduce((a, b) => Math.max(a, b), 0) };
  });
  expect(s).toMatchObject({ sounds: 3, chops: 8, clips: 1 });
  expect(s.loud).toBeGreaterThan(0.5);
  await other.context().close();
});

test('a project code cannot carry markup or odd ids into the page', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { encodeProject } = await import('/js/share.js');
    const json = structuredClone(window.__app.project.toJSON());
    const bad = '"><img src=x onerror="window.__hacked=1">';
    json.sounds[0].name = bad;
    json.sounds.push({ ...json.sounds[0], id: bad });
    json.song.tracks[0].name = bad;
    json.song.tracks[0].id = bad;
    json.song.tracks[0].clips[0].id = bad;
    json.song.moves = [{ id: bad, type: 'tape', step: 2, len: 4 }, { id: 'a', type: bad, step: 2, len: 4 }];
    document.getElementById('project-code').value = await encodeProject(json);
  });
  await page.locator('#project-open').click();
  await page.locator('#project-code').press('End');
  await page.locator('#project-code').type(' ');
  await page.locator('#project-paste').click();
  await expect(page.locator('#project-dialog')).toBeHidden();
  await page.locator('[data-head="0"]').click();
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__hacked)).toBeUndefined();
  expect(await page.locator('main img').count()).toBe(0);
  expect(await page.evaluate(() => window.__app.project.sounds.length)).toBe(2);
});

test('New project starts over and can be undone', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__app.project.setTempo(133));
  await page.locator('#project-open').click();
  await page.locator('#project-new').click();
  await page.locator('#project-new').click();
  await expect(page.locator('#project-dialog')).toBeHidden();
  await expect(page.locator('#song-tempo')).toHaveValue('92');
  await page.locator('#undo').click();
  await expect(page.locator('#song-tempo')).toHaveValue('133');
});
