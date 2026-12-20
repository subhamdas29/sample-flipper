// Chop points are a sorted array of boundaries in seconds: [start0, start1, ..., end].
// Chop i spans points[i] .. points[i + 1]. Pads map 1:1 to chops in order.
import { MIN_CHOP } from '../config.js';

/** Split `duration` seconds into `count` equal chops. */
export function equalSlices(duration, count) {
  const points = [];
  for (let i = 0; i <= count; i++) points.push((duration * i) / count);
  return points;
}

/** Turn boundary points into [{start, end}] chops. */
export function toChops(points) {
  const chops = [];
  for (let i = 0; i < points.length - 1; i++) chops.push({ start: points[i], end: points[i + 1] });
  return chops;
}

/**
 * Move boundary `index` to `time`, kept between its neighbours with MIN_CHOP space.
 * The first and last boundaries can also move (trim the whole sample).
 * Returns a new array.
 */
export function moveBoundary(points, index, time, duration) {
  const next = points.slice();
  const lo = index === 0 ? 0 : next[index - 1] + MIN_CHOP;
  const hi = index === next.length - 1 ? duration : next[index + 1] - MIN_CHOP;
  next[index] = Math.min(hi, Math.max(lo, time));
  return next;
}

/** Validate points loaded from storage or pasted in. Falls back to null when broken. */
export function sanitizePoints(points, duration) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 65) return null;
  const out = [];
  for (const p of points) {
    const n = Number(p);
    if (!Number.isFinite(n)) return null;
    const v = Math.min(duration, Math.max(0, n));
    if (out.length && v - out[out.length - 1] < MIN_CHOP / 2) return null;
    out.push(v);
  }
  return out;
}

/**
 * Boundaries from detected hits. Keeps at most `max` chops: when there are more hits,
 * the strongest win. The quiet lead-in before the first hit is dropped unless it holds sound.
 * @param {{time:number,strength:number}[]} hits
 */
export function pointsFromHits(hits, duration, { max = 16, leadLevel = 0 } = {}) {
  const usable = hits.filter((h) => h.time < duration - MIN_CHOP);
  if (!usable.length) return null;
  const keepLead = usable[0].time > MIN_CHOP * 2 && leadLevel > 0.1;
  const room = keepLead ? max - 1 : max;
  const chosen = usable.length > room
    ? [...usable].sort((a, b) => b.strength - a.strength).slice(0, room).sort((a, b) => a.time - b.time)
    : usable;
  const points = chosen.map((h) => h.time);
  if (keepLead) points.unshift(0);
  else if (points[0] < MIN_CHOP * 2) points[0] = 0;
  points.push(duration);
  return points;
}

/**
 * Boundaries on a beat grid. Picks beats, half beats or two-beat steps so there are
 * between 4 and `max` chops.
 */
export function pointsFromBeats(period, phase, duration, { max = 16, leadLevel = 0 } = {}) {
  if (!(period > 0)) return null;
  let unit = period;
  const span = duration - phase;
  while (span / unit > max) unit *= 2;
  while (span / unit < 4 && unit / 2 >= 0.06) unit /= 2;
  const points = [];
  if (phase > MIN_CHOP * 2 && leadLevel > 0.1) points.push(0);
  let start = phase < MIN_CHOP * 2 ? 0 : phase;
  for (let t = start; t < duration - MIN_CHOP && points.length < max; t += unit) points.push(t);
  points.push(duration);
  return points.length >= 2 ? points : null;
}
