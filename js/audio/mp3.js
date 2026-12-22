// MP3 encoding with lamejs, loaded only when someone asks for an MP3. The script is pinned to an
// exact version and checked against its fingerprint, so a changed file will not run.
export const LAME = Object.freeze({
  url: 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js',
  integrity: 'sha384-xuasJXVcyv3hZq0eYpelEkBC8l4yufatZXDsKuyCU2rqfhDCb+ftuE/mSfZAteiK',
});
const KBPS = 192;
const BLOCK = 1152 * 16;

let loading = null;
function load() {
  loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = LAME.url;
    s.integrity = LAME.integrity;
    s.crossOrigin = 'anonymous';
    s.onload = () => (window.lamejs?.Mp3Encoder ? resolve(window.lamejs) : reject(new Error('no encoder')));
    s.onerror = () => reject(new Error('encoder did not load'));
    document.head.append(s);
  }).catch((err) => {
    loading = null; // the next try may be online again
    throw err;
  });
  return loading;
}

const toInt16 = (from, a, b) => {
  const out = new Int16Array(b - a);
  for (let i = a; i < b; i++) {
    const v = Math.max(-1, Math.min(1, from[i]));
    out[i - a] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
};

/**
 * @param {AudioBuffer} buffer
 * @param {(part:number)=>void} [onProgress] 0..1
 * @returns {Promise<Uint8Array>}
 */
export async function encodeMp3(buffer, onProgress = () => {}) {
  const { Mp3Encoder } = await load();
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const enc = new Mp3Encoder(2, buffer.sampleRate, KBPS);
  const parts = [];
  let rest = performance.now();
  for (let i = 0; i < buffer.length; i += BLOCK) {
    const end = Math.min(buffer.length, i + BLOCK);
    parts.push(enc.encodeBuffer(toInt16(left, i, end), toInt16(right, i, end)));
    if (performance.now() - rest > 40) {
      onProgress(end / buffer.length);
      await new Promise((r) => setTimeout(r)); // let the page breathe
      rest = performance.now();
    }
  }
  parts.push(enc.flush());
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
