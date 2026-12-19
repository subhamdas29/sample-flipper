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
