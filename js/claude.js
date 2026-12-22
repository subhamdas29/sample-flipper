// The two things the artifact viewer provides: asking Claude, and saving a file.
// Both may be missing (another site, signed out, permission refused); callers get a plain answer.

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const use = (name) => {
  try {
    return Promise.resolve(window.claude?.use ? window.claude.use(name) : null).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
};

const samplePromise = use('sample');
const downloadsPromise = use('downloads');

let refused = false;
let answered = false; // the first call also asks for permission, so it gets longer

/** Resolves true or false once it is known whether Claude can be asked here. */
export const claudeAvailable = async () => !!(await samplePromise) && !refused;
export const downloadsAvailable = async () => !!(await downloadsPromise);

export class ClaudeError extends Error {
  /** @param {'missing'|'refused'|'busy'|'slow'|'cancelled'|'broken'} why */
  constructor(why) {
    super(why);
    this.why = why;
  }
}

/**
 * Ask Claude for JSON. Call it from a press only.
 * @param {string} prompt
 * @param {{signal?: AbortSignal, seconds?: number}} [o]
 */
export async function askJson(prompt, { signal, seconds = 30 } = {}) {
  const sample = await Promise.race([samplePromise, wait(4000).then(() => null)]);
  if (!sample || refused) throw new ClaudeError(refused ? 'refused' : 'missing');
  const ctl = new AbortController();
  let why = null;
  const timer = setTimeout(() => {
    why = 'slow';
    ctl.abort();
  }, (answered ? seconds : seconds + 60) * 1000);
  const cancel = () => {
    why = 'cancelled';
    ctl.abort();
  };
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel);
  const aborted = new Promise((_, reject) => {
    const fail = () => reject(new ClaudeError(why));
    if (ctl.signal.aborted) fail();
    else ctl.signal.addEventListener('abort', fail);
  });
  try {
    const value = await Promise.race([sample.json(prompt, { signal: ctl.signal, cache: false }), aborted]);
    answered = true;
    if (!value || typeof value !== 'object') throw new ClaudeError('broken');
    return value;
  } catch (err) {
    if (err instanceof ClaudeError) throw err;
    if (why) throw new ClaudeError(why);
    if (err?.code === 'not_granted') {
      refused = true;
      throw new ClaudeError('refused');
    }
    throw new ClaudeError(err?.code === 'rate_limited' ? 'busy' : 'broken');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** Why Claude did not answer, in words for the person. */
export const claudeTrouble = (err) => ({
  missing: 'Claude is not available here',
  refused: 'Claude was not allowed',
  busy: 'Claude is busy right now',
  slow: 'Claude took too long',
}[err?.why] || 'Claude gave an answer that did not fit');

/**
 * Offer a file to the person.
 * @returns {Promise<'saved'|'missing'|'declined'|'busy'|'unavailable'|'too_large'|'wrong_kind'>}
 */
export async function saveFile(filename, data) {
  const downloads = await downloadsPromise;
  if (!downloads) return 'missing';
  try {
    await downloads.save({ filename, data });
    return 'saved';
  } catch (err) {
    if (err?.code === 'declined') return 'declined';
    if (err?.code === 'rate_limited') return 'busy';
    if (err?.code === 'too_large') return 'too_large';
    if (err?.code === 'rejected_extension') return 'wrong_kind';
    return 'unavailable';
  }
}
