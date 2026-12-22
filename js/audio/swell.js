// "Swell into it": the sound played backwards through a big room, then turned round again, so
// the room's echo rises up and lands on the sound itself.
import { reverseBuffer } from './decode.js';
import { Chain } from './fx.js';
import { freshFx, reverbSeconds } from '../effects.js';

export async function swellInto(buffer) {
  const fx = freshFx('reverb', { room: 1, size: 60, tone: 55, mix: 62 });
  const back = reverseBuffer(buffer);
  const ctx = new OfflineAudioContext(2, Math.ceil((buffer.duration + reverbSeconds(fx.p)) * buffer.sampleRate), buffer.sampleRate);
  const chain = new Chain(ctx, { worklets: false, clock: { anchor: 0, tempo: 120 } });
  chain.update([fx]);
  const src = ctx.createBufferSource();
  src.buffer = back;
  src.connect(chain.input);
  chain.output.connect(ctx.destination);
  src.start();
  const out = reverseBuffer(await ctx.startRendering());
  let peak = 0;
  for (let c = 0; c < 2; c++) for (const v of out.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  // The far end is nearly silent: ease in, and leave headroom.
  const fade = Math.round(0.05 * out.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= (peak ? 0.9 / peak : 1) * Math.min(1, i / fade);
  }
  return out;
}
