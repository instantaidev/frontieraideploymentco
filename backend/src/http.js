// Small helpers for outbound fetch calls (SR-11, SR-39, SR-40).

export const MAX_PROVIDER_BODY = 16 * 1024;

/** Read at most `max` bytes of a response body as text; throws if it is larger. */
export async function readCapped(res, max = MAX_PROVIDER_BODY) {
  const len = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > max) throw new Error('provider body too large');
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new Error('provider body too large');
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new Error('provider body too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/** Combine a timeout with nothing else; returns an AbortSignal. */
export function timeoutSignal(ms) {
  return AbortSignal.timeout(Math.max(1, Math.floor(ms)));
}
