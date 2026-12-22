// Putting sounds into the song: where a new sound goes, how long the song gets, filling with a loop.
import { BAR_CHOICES, MAX_TRACKS, STEPS_PER_BAR, TEMPO_RANGE } from './config.js';
import { clipSteps } from './audio/song.js';
import { hasDrums } from './drums.js';
import { hasNotes } from './tune.js';

/** The song a first visit opens with: [track, step, sound, pad]. */
export const STARTER = Object.freeze([
  [0, 0, 'demo-loop', -1], [0, 32, 'demo-loop', -1], [1, 32, 'demo-bass', -1],
  ...[56, 58, 60, 61, 62, 63].map((step) => [2, step, 'demo-loop', 2]),
]);
const LOOP_BARS = 8; // longer sounds are played once, not repeated

const clipsOf = (project) => project.song.tracks.flatMap((t, i) => t.clips.map((c) => [i, c.step, c.sound, c.pad]));
const flat = (list) => list.map((c) => c.join('|')).sort().join();

/** True while nobody has made the song their own: it is empty, or still the starter song. */
export function isUntouched(project) {
  if (hasDrums(project.drums) || hasNotes(project.tune) || project.song.moves.length) return false;
  const clips = clipsOf(project);
  return !clips.length || flat(clips) === flat(STARTER);
}

/** The same speed counted so that it lies within what the song can do. */
export function songTempo(tempo) {
  let t = tempo;
  while (t > TEMPO_RANGE[1]) t /= 2;
  while (t < TEMPO_RANGE[0]) t *= 2;
  return Math.round(t * 100) / 100;
}

/** Make the song long enough for everything heard in it. Never shorter than `least` bars. */
export function fitSong(project, least = project.song.bars) {
  let end = 0;
  for (const t of project.song.tracks) {
    if (!t.mute) for (const c of t.clips) end = Math.max(end, c.step + clipSteps(project, c));
  }
  // A hair over a bar line is rounding, not another bar.
  const need = Math.max(least, Math.ceil(end / STEPS_PER_BAR - 0.05));
  project.setBars(BAR_CHOICES.find((b) => b >= need) || BAR_CHOICES[BAR_CHOICES.length - 1]);
}

/**
 * Put a whole sound at the start of a free track. A song nobody has touched makes way for it, unless
 * `keep` is set. Returns {clip, track, fresh}, or null with no track free.
 */
export function placeSound(project, id, { keep = false } = {}) {
  const { song } = project;
  let placed = null;
  project.batch(() => {
    const fresh = !keep && isUntouched(project);
    if (fresh) for (const t of song.tracks) t.clips = [];
    let track = song.tracks.findIndex((t) => !t.clips.length);
    if (track < 0 && song.tracks.length < MAX_TRACKS) {
      project.addTrack();
      track = song.tracks.length - 1;
    }
    if (track < 0) return;
    song.tracks[track].mute = false;
    const clip = project.addClip(track, 0, id, -1);
    if (!clip) return;
    fitSong(project, fresh ? 4 : song.bars);
    placed = { clip, track, fresh };
  });
  return placed;
}

/** Repeat a clip until the end of the song. Returns how many were added. */
export function fillWith(project, clipId) {
  const found = project.findClip(clipId);
  const len = found ? Math.round(clipSteps(project, found.clip)) : 0;
  if (len < 1) return 0;
  const { clip, track } = found;
  const taken = new Set(project.song.tracks[track].clips.map((c) => c.step));
  let added = 0;
  project.batch(() => {
    for (let step = clip.step + len; step < project.totalSteps; step += len) {
      if (!taken.has(step) && project.addClip(track, step, clip.sound, clip.pad, { len: clip.len, nudge: clip.nudge })) added++;
    }
    project.selectClip(clipId);
  });
  return added;
}

/** Whether a clip is a loop: a few bars long and ending on a bar line. */
export function isLoop(project, clip) {
  const bars = clipSteps(project, clip) / STEPS_PER_BAR;
  return bars > 0.9 && bars <= LOOP_BARS + 0.1 && Math.abs(bars - Math.round(bars)) < 0.04;
}
