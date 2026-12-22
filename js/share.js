// "Copy project": the whole project as one line of text, without its audio.
const TAG = 'FLIPLAB1:';
const MAX_JSON = 2_000_000;

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const fromBase64 = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** Run bytes through a (de)compression stream, giving up past `limit` bytes. */
async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('too big');
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

export async function encodeProject(json) {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  if (typeof CompressionStream === 'undefined') return `${TAG}p${toBase64(bytes)}`;
  return `${TAG}z${toBase64(await pipe(bytes, new CompressionStream('deflate')))}`;
}

/** Read a code back. Resolves null when the text is not one. The result still needs sanitising. */
export async function decodeProject(text) {
  const clean = String(text).replace(/\s+/g, '');
  if (!clean.startsWith(TAG)) return null;
  try {
    const kind = clean[TAG.length];
    let bytes = fromBase64(clean.slice(TAG.length + 1));
    if (kind === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate'), MAX_JSON);
    else if (kind !== 'p') return null;
    const json = JSON.parse(new TextDecoder().decode(bytes));
    return json && json.v === 2 && Array.isArray(json.sounds) && json.sounds.length ? json : null;
  } catch {
    return null;
  }
}
