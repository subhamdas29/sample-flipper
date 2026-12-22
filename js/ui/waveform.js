// Canvas waveform with zoom, scroll, draggable chop markers and live playheads.
const BIN = 128; // frames per cached peak bin
const RULER = 20; // px strip at the bottom for time labels
const HEAD = 18; // px strip at the top for chop numbers and marker grips
const MAX_ZOOM = 64;
const TICKS = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30];

let probe = null;
/**
 * Resolve a CSS colour variable to an rgb() string a canvas understands.
 * Custom properties holding light-dark() come back unresolved from getPropertyValue.
 */
export function cssColor(name, scope = document.body) {
  if (!probe) {
    probe = document.createElement('span');
    probe.style.display = 'none';
  }
  scope.appendChild(probe);
  probe.style.color = `var(${name})`;
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

function computePeaks(buffer) {
  const bins = Math.ceil(buffer.length / BIN);
  const min = new Float32Array(bins);
  const max = new Float32Array(bins);
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  for (let b = 0; b < bins; b++) {
    let lo = 1;
    let hi = -1;
    const end = Math.min(buffer.length, (b + 1) * BIN);
    for (const d of chans) {
      for (let i = b * BIN; i < end; i++) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { min, max, chans };
}

export class Waveform {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onMove:(index:number,time:number)=>void, onCommit:()=>void, onTap:(time:number)=>void, onView?:()=>void}} handlers
   */
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.h = handlers;
    this.buffer = null;
    this.peaks = null;
    this.points = [];
    this.selected = 0;
    this.playheads = [];
    this.viewStart = 0;
    this.viewSpan = 1;
    this.drag = null;
    this.colors = {};
    this.width = 0;
    this.height = 0;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.readColors();
    const themeWatch = new MutationObserver(() => this.readColors(true));
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.readColors(true));

    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onUp(e));
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
  }

  readColors(redraw) {
    const v = (n) => cssColor(n, this.canvas.parentElement);
    this.colors = {
      bg: v('--wave-bg'),
      wave: v('--wave'),
      waveSel: v('--accent'),
      region: v('--wave-region'),
      regionSel: v('--wave-region-sel'),
      line: v('--line'),
      marker: v('--ink'),
      muted: v('--muted'),
      accent: v('--accent'),
    };
    if (redraw) this.draw();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  get duration() {
    return this.buffer ? this.buffer.duration : 1;
  }

  get zoom() {
    return this.duration / this.viewSpan;
  }

  setBuffer(buffer) {
    this.buffer = buffer;
    this.peaks = computePeaks(buffer);
    this.viewStart = 0;
    this.viewSpan = buffer.duration;
    this.h.onView?.();
    this.draw();
  }

  setPoints(points) {
    this.points = points;
    this.draw();
  }

  setSelected(i) {
    this.selected = i;
    this.draw();
  }

  /** The part of the selected chop that is trimmed away, as shares of its length. */
  setTrim(start, end) {
    this.trim = [start, end];
  }

  setPlayheads(list) {
    const changed = list.length !== this.playheads.length || list.some((p, i) => p.time !== this.playheads[i]?.time);
    this.playheads = list;
    if (changed) this.draw();
  }

  /** Zoom by `factor` (>1 zooms in) keeping `anchor` seconds at the same spot. */
  zoomBy(factor, anchor = this.viewStart + this.viewSpan / 2) {
    const d = this.duration;
    const span = Math.min(d, Math.max(d / MAX_ZOOM, this.viewSpan / factor));
    const ratio = (anchor - this.viewStart) / this.viewSpan;
    this.viewSpan = span;
    this.scrollTo(anchor - ratio * span);
  }

  /** Zoom so the chop between points i and i+1 fills most of the view. */
  focusChop(i) {
    if (i < 0 || i >= this.points.length - 1) return;
    const a = this.points[i];
    const b = this.points[i + 1];
    const d = this.duration;
    const span = Math.min(d, Math.max(d / MAX_ZOOM, (b - a) * 1.6));
    this.viewSpan = span;
    this.scrollTo((a + b) / 2 - span / 2);
  }

  resetZoom() {
    this.viewStart = 0;
    this.viewSpan = this.duration;
    this.h.onView?.();
    this.draw();
  }

  scrollTo(start) {
    this.viewStart = Math.min(this.duration - this.viewSpan, Math.max(0, start));
    this.h.onView?.();
    this.draw();
  }

  xOf(t) {
    return ((t - this.viewStart) / this.viewSpan) * this.width;
  }

  timeAt(x) {
    return this.viewStart + (x / this.width) * this.viewSpan;
  }

  localX(e) {
    return e.clientX - this.canvas.getBoundingClientRect().left;
  }

  nearestMarker(x, tolerance) {
    let best = -1;
    let bestDist = tolerance;
    this.points.forEach((p, i) => {
      const d = Math.abs(this.xOf(p) - x);
      if (d <= bestDist) {
        best = i;
        bestDist = d;
      }
    });
    return best;
  }

  onDown(e) {
    if (!this.buffer || e.button > 0) return;
    const x = this.localX(e);
    const tol = e.pointerType === 'touch' ? 22 : 9;
    const marker = this.nearestMarker(x, tol);
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { id: e.pointerId, marker, x0: x, moved: false };
    if (marker >= 0) this.canvas.dataset.dragging = 'true';
  }

  onPointerMove(e) {
    const x = this.localX(e);
    if (!this.drag) {
      if (this.buffer && e.pointerType === 'mouse') {
        this.canvas.style.cursor = this.nearestMarker(x, 9) >= 0 ? 'ew-resize' : 'pointer';
      }
      return;
    }
    if (e.pointerId !== this.drag.id) return;
    if (Math.abs(x - this.drag.x0) > 3) this.drag.moved = true;
    if (this.drag.marker >= 0 && this.drag.moved) {
      this.h.onMove(this.drag.marker, this.timeAt(Math.min(this.width, Math.max(0, x))));
    }
  }

  onUp(e) {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const { marker, moved } = this.drag;
    this.drag = null;
    delete this.canvas.dataset.dragging;
    if (marker >= 0 && moved) this.h.onCommit();
    else if (!moved && e.type === 'pointerup') this.h.onTap(this.timeAt(this.localX(e)));
  }

  onWheel(e) {
    if (!this.buffer) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * 0.01), this.timeAt(this.localX(e)));
    } else if (this.zoom > 1 && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
      e.preventDefault();
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      this.scrollTo(this.viewStart + (dx / this.width) * this.viewSpan);
    }
  }

  draw() {
    const { ctx, width: w, height: h, colors: c } = this;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, w, h);
    if (!this.buffer) return;

    const top = HEAD;
    const waveH = h - HEAD - RULER;
    const mid = top + waveH / 2;
    const amp = waveH / 2 - 2;

    // Chop regions, alternating shade, selected one tinted.
    for (let i = 0; i < this.points.length - 1; i++) {
      const x0 = this.xOf(this.points[i]);
      const x1 = this.xOf(this.points[i + 1]);
      if (x1 < 0 || x0 > w) continue;
      if (i === this.selected) ctx.fillStyle = c.regionSel;
      else if (i % 2) ctx.fillStyle = c.region;
      else continue;
      ctx.fillRect(x0, top, x1 - x0, waveH);
    }

    // Centre line.
    ctx.fillStyle = c.line;
    ctx.fillRect(0, Math.round(mid), w, 1);

    // Waveform: one min/max column per CSS pixel.
    const sr = this.buffer.sampleRate;
    const framesPerPx = (this.viewSpan * sr) / w;
    const selA = this.points[this.selected];
    const selB = this.points[this.selected + 1];
    const { min, max, chans } = this.peaks;
    for (let x = 0; x < w; x++) {
      const f0 = Math.floor((this.viewStart * sr) + x * framesPerPx);
      const f1 = Math.max(f0 + 1, Math.floor((this.viewStart * sr) + (x + 1) * framesPerPx));
      let lo = 1;
      let hi = -1;
      if (framesPerPx >= BIN) {
        for (let b = Math.floor(f0 / BIN); b < Math.min(min.length, Math.ceil(f1 / BIN)); b++) {
          if (min[b] < lo) lo = min[b];
          if (max[b] > hi) hi = max[b];
        }
      } else {
        for (const d of chans) {
          for (let i = f0; i < Math.min(d.length, f1); i++) {
            if (d[i] < lo) lo = d[i];
            if (d[i] > hi) hi = d[i];
          }
        }
      }
      if (hi < lo) continue;
      const t = this.viewStart + (x / w) * this.viewSpan;
      ctx.fillStyle = t >= selA && t < selB ? c.waveSel : c.wave;
      const y0 = mid - hi * amp;
      const y1 = mid - lo * amp;
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }

    // Trimmed ends of the selected chop are covered over.
    if (this.trim && selB > selA) {
      const len = selB - selA;
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = c.bg;
      for (const [a, b] of [[selA, selA + len * this.trim[0]], [selB - len * this.trim[1], selB]]) {
        if (b > a) ctx.fillRect(this.xOf(a), top, this.xOf(b) - this.xOf(a), waveH);
      }
      ctx.globalAlpha = 1;
    }

    // Markers with a grip at the top, and chop numbers.
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    this.points.forEach((p, i) => {
      const x = Math.round(this.xOf(p));
      if (x < -1 || x > w + 1) return;
      ctx.fillStyle = c.marker;
      ctx.fillRect(x, top, 1, waveH);
      ctx.fillRect(x - 3, top - 8, 7, 8);
      if (i < this.points.length - 1) {
        const x1 = this.xOf(this.points[i + 1]);
        if (x1 - x > 22) {
          ctx.fillStyle = i === this.selected ? c.accent : c.muted;
          ctx.fillText(String(i + 1), Math.max(x, 0) + 7, top - 8);
        }
      }
    });

    // Playheads.
    ctx.fillStyle = c.accent;
    for (const p of this.playheads) {
      const x = Math.round(this.xOf(p.time));
      if (x >= 0 && x <= w) ctx.fillRect(x - 1, top, 2, waveH);
    }

    // Ruler.
    const ry = h - RULER;
    ctx.fillStyle = c.line;
    ctx.fillRect(0, ry, w, 1);
    const step = TICKS.find((s) => (s / this.viewSpan) * w >= 64) || 60;
    const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    ctx.fillStyle = c.muted;
    ctx.font = '500 11px Inter, system-ui, sans-serif';
    for (let t = Math.ceil(this.viewStart / step) * step; t <= this.viewStart + this.viewSpan; t += step) {
      const x = Math.round(this.xOf(t));
      ctx.fillRect(x, ry, 1, 5);
      ctx.fillText(`${t.toFixed(decimals)} s`, x + 4, ry + RULER / 2 + 1);
    }
  }
}

/** Draw a tiny static waveform of one chop into a pad's canvas. */
export function drawMini(canvas, buffer, chop, color, reverse) {
  const w = canvas.clientWidth;
  // Phones refuse very wide canvases, so a long clip is drawn coarser.
  const dpr = Math.min(window.devicePixelRatio || 1, 8000 / Math.max(1, w));
  const h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!buffer || !chop) return;
  const sr = buffer.sampleRate;
  const f0 = Math.floor(chop.start * sr);
  const f1 = Math.floor(chop.end * sr);
  const per = Math.max(1, (f1 - f0) / w);
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  ctx.fillStyle = color;
  const mid = h / 2;
  const stride = Math.max(1, Math.floor(per / 64));
  for (let x = 0; x < w; x++) {
    const a = f0 + Math.floor(x * per);
    const b = Math.min(f1, f0 + Math.floor((x + 1) * per));
    let peak = 0;
    for (const d of chans) for (let i = a; i < b; i += stride) peak = Math.max(peak, Math.abs(d[i]));
    const bh = Math.max(1, peak * (h - 2));
    const px = reverse ? w - 1 - x : x;
    ctx.fillRect(px, mid - bh / 2, 1, bh);
  }
}
