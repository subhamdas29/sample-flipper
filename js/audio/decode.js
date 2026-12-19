// Turn a dropped or picked file into an AudioBuffer, capped at MAX_SECONDS.
// Decoding happens on an OfflineAudioContext so it works before the first tap.
import { MAX_SECONDS, SAMPLE_RATE } from '../config.js';

export class DecodeError extends Error {}

const ACCEPTED = /\.(wav|mp3|ogg|oga|flac|aac|webm)$/i;

export function looksLikeAudio(file) {
  return (file.type && file.type.startsWith('audio/')) || ACCEPTED.test(file.name || '');
}

/**
 * @param {ArrayBuffer} bytes
 * @returns {Promise<{buffer: AudioBuffer, trimmed: boolean, originalSeconds: number}>}
 */
export async function decodeBytes(bytes) {
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  let decoded;
  try {
    // Copy: decodeAudioData detaches the buffer it is given, and callers keep theirs for saving.
    decoded = await ctx.decodeAudioData(bytes.slice(0));
  } catch {
    throw new DecodeError('That file could not be read as audio. Try a WAV, MP3 or OGG file.');
  }
  if (!decoded || decoded.length === 0) throw new DecodeError('That file has no sound in it.');

  const originalSeconds = decoded.duration;
  const maxFrames = Math.floor(MAX_SECONDS * decoded.sampleRate);
  if (decoded.length <= maxFrames && decoded.numberOfChannels <= 2) {
    return { buffer: decoded, trimmed: false, originalSeconds };
  }

  const channels = Math.min(decoded.numberOfChannels, 2);
  const frames = Math.min(decoded.length, maxFrames);
  const out = new AudioBuffer({ numberOfChannels: channels, length: frames, sampleRate: decoded.sampleRate });
  for (let c = 0; c < channels; c++) {
    out.copyToChannel(decoded.getChannelData(c).subarray(0, frames), c);
  }
  return { buffer: out, trimmed: decoded.length > maxFrames, originalSeconds };
}

/** Make a reversed copy of a buffer. */
export function reverseBuffer(buffer) {
  const out = new AudioBuffer({
    numberOfChannels: buffer.numberOfChannels,
    length: buffer.length,
    sampleRate: buffer.sampleRate,
  });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = new Float32Array(src.length);
    for (let i = 0, n = src.length - 1; i <= n; i++) dst[i] = src[n - i];
    out.copyToChannel(dst, c);
  }
  return out;
}
