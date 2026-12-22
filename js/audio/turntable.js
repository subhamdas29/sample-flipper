// Live scratching: a needle in an audio worklet that follows the finger.
const ready = new WeakMap();

/** Load the worklet ahead of the first drag. Resolves false where worklets do not run. */
export function warmTurntable(ctx) {
  if (!ready.has(ctx)) {
    const state = { ok: false };
    state.done = (async () => {
      const url = (name) => new URL(name, import.meta.url);
      try {
        await ctx.audioWorklet.addModule(url('./scratch.worklet.js'));
        state.ok = true;
        return true;
      } catch {
        // Some viewers only take worklets from a blob, which cannot import: join the two files.
      }
      let blobUrl = null;
      try {
        const [needle, processor] = await Promise.all(['./scratch.js', './scratch.worklet.js'].map(async (n) => (await fetch(url(n))).text()));
        const code = needle.replace(/^export /gm, '') + processor.replace(/^import .*$/gm, '');
        blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        await ctx.audioWorklet.addModule(blobUrl);
        state.ok = true;
      } catch {
        // The gesture is still recorded, and heard once the finger lifts.
      } finally {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      }
      return state.ok;
    })();
    ready.set(ctx, state);
  }
  return ready.get(ctx).done;
}

/**
 * Put the needle down.
 * @returns {{move:(sample:number)=>void, lift:()=>void}|null} null when it cannot play live
 */
export function putNeedle(ctx, out, channels, start) {
  if (!ready.get(ctx)?.ok) return null;
  const node = new AudioWorkletNode(ctx, 'scratch', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { channels, start } });
  const gain = ctx.createGain();
  node.connect(gain).connect(out);
  return {
    move: (sample) => node.port.postMessage(sample),
    lift() {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      setTimeout(() => {
        node.port.postMessage(null);
        node.disconnect();
        gain.disconnect();
      }, 120);
    },
  };
}
