// Controls for the selected pad. Elements live in index.html; this file only binds them.
const $ = (id) => document.getElementById(id);

export function pitchText(steps) {
  if (!steps) return 'Original';
  return `${steps > 0 ? '+' : '\u2212'}${Math.abs(steps)} ${Math.abs(steps) === 1 ? 'step' : 'steps'}`;
}

export function panText(pan) {
  const p = Math.round(pan * 100);
  if (p === 0) return 'Center';
  return `${Math.abs(p)} ${p < 0 ? 'left' : 'right'}`;
}

export class Inspector {
  /** @param {{onChange:(patch:object)=>void, onPlay:()=>void, onReset:()=>void, onFocus:()=>void}} handlers */
  constructor(handlers) {
    this.el = {
      root: $('inspector'),
      title: $('insp-title'),
      range: $('insp-range'),
      reverse: $('insp-reverse'),
      pitch: $('insp-pitch'),
      pitchOut: $('insp-pitch-out'),
      volume: $('insp-volume'),
      volumeOut: $('insp-volume-out'),
      pan: $('insp-pan'),
      panOut: $('insp-pan-out'),
      play: $('insp-play'),
      reset: $('insp-reset'),
      focus: $('insp-focus'),
    };
    const e = this.el;
    e.reverse.addEventListener('click', () => {
      handlers.onChange({ reverse: e.reverse.getAttribute('aria-pressed') !== 'true' });
    });
    e.pitch.addEventListener('input', () => handlers.onChange({ pitch: Number(e.pitch.value) }));
    e.volume.addEventListener('input', () => handlers.onChange({ volume: Number(e.volume.value) / 100 }));
    e.pan.addEventListener('input', () => handlers.onChange({ pan: Number(e.pan.value) / 100 }));
    // Double-click a slider to put it back to its default.
    e.pitch.addEventListener('dblclick', () => handlers.onChange({ pitch: 0 }));
    e.pan.addEventListener('dblclick', () => handlers.onChange({ pan: 0 }));
    e.play.addEventListener('pointerdown', (ev) => {
      if (ev.button === 0) handlers.onPlay();
    });
    e.play.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Enter' || ev.key === ' ') && !ev.repeat) {
        ev.preventDefault();
        handlers.onPlay();
      }
    });
    e.reset.addEventListener('click', handlers.onReset);
    e.focus.addEventListener('click', handlers.onFocus);
  }

  update(index, pad, chop) {
    const e = this.el;
    e.title.textContent = `Pad ${index + 1}`;
    e.range.textContent = chop
      ? `${chop.start.toFixed(2)} to ${chop.end.toFixed(2)} s, ${Math.round((chop.end - chop.start) * 1000)} ms`
      : 'Empty';
    e.root.toggleAttribute('data-empty', !chop);
    e.reverse.setAttribute('aria-pressed', String(pad.reverse));
    e.pitch.value = String(pad.pitch);
    e.pitchOut.textContent = pitchText(pad.pitch);
    e.volume.value = String(Math.round(pad.volume * 100));
    e.volumeOut.textContent = `${Math.round(pad.volume * 100)}%`;
    e.pan.value = String(Math.round(pad.pan * 100));
    e.panOut.textContent = panText(pad.pan);
    for (const k of ['reverse', 'pitch', 'volume', 'pan', 'play', 'reset', 'focus']) e[k].disabled = !chop;
  }
}
