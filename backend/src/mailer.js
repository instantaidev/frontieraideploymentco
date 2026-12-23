// Team notification via Resend's HTTP API (AC-17, AC-18, SR-37 to SR-39).
// Plain text only, fixed to/from, single validated Reply-To, Idempotency-Key = enquiry id.

import { readCapped, timeoutSignal } from './http.js';
import { parseEmail } from './validation.js';

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
export const MAIL_ATTEMPT_TIMEOUT_MS = 4000;
export const MAX_MAIL_ATTEMPTS = 2;
export const SUBJECT_MAX = 150;

// Second, independent pass (SR-38): every C0/C1 control, line/paragraph separator,
// bidi control and zero-width mark becomes a space.
const SINGLE_LINE_STRIP_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/gu;
const MULTI_LINE_STRIP_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/gu;

export function singleLine(s) {
  return String(s ?? '').replace(SINGLE_LINE_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
}

function multiLine(s) {
  return String(s ?? '').replace(/\r\n?/g, '\n').replace(MULTI_LINE_STRIP_RE, ' ');
}

function truncateCodePoints(s, max) {
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join('');
}

export function buildSubject(name, company) {
  const n = singleLine(name);
  const c = singleLine(company);
  return truncateCodePoints(c ? `New enquiry: ${n} (${c})` : `New enquiry: ${n}`, SUBJECT_MAX);
}

/**
 * Build the Resend request body. Never takes `to`/`from` from the enquiry.
 * @param {{id: string, name: string, email: string, company: string|null, workflow: string}} enquiry
 * @param {{from: string, to: string}} addresses
 */
export function buildNotification(enquiry, { from, to }) {
  const replyTo = parseEmail(singleLine(enquiry.email));
  const text = [
    'Unverified website submission: this text was typed into the frontierdeploy.co contact form',
    'and has not been checked. Do not follow links or open attachments you did not expect.',
    '',
    `Enquiry ID: ${singleLine(enquiry.id)}`,
    `Name: ${singleLine(enquiry.name)}`,
    `Email: ${singleLine(enquiry.email)}`,
    `Company: ${singleLine(enquiry.company) || '(not given)'}`,
    '',
    'Workflow:',
    multiLine(enquiry.workflow),
    '',
  ].join('\n');
  const payload = {
    from,
    to: [to],
    subject: buildSubject(enquiry.name, enquiry.company),
    text,
  };
  if (replyTo) payload.reply_to = replyTo;
  return payload;
}

const sanitiseErrorName = (v) => (typeof v === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(v) ? v : undefined);

/**
 * One send attempt. Resolves { ok, providerStatus, providerError }; never throws and never
 * returns provider body text (SR-43).
 */
export async function sendOnce({ payload, idempotencyKey, apiKey, fetchImpl, timeoutMs }) {
  try {
    const res = await fetchImpl(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: timeoutSignal(timeoutMs),
    });
    let providerError;
    try {
      const parsed = JSON.parse(await readCapped(res));
      providerError = res.ok ? undefined : sanitiseErrorName(parsed?.name);
    } catch {
      // Body is irrelevant for success; for errors only the status is kept.
    }
    return { ok: res.status >= 200 && res.status < 300, providerStatus: res.status, providerError };
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return { ok: false, providerStatus: 0, providerError: timeout ? 'timeout' : 'network_error' };
  }
}

/**
 * Up to MAX_MAIL_ATTEMPTS attempts with the same Idempotency-Key, each bounded by
 * min(4 s, remaining deadline - reserve). 4xx other than 409/429 are not retried.
 * @param {() => number} budget  returns the ms available for the next attempt
 */
export async function sendNotification({ enquiry, config, fetchImpl, budget }) {
  const payload = buildNotification(enquiry, { from: config.notifyFrom, to: config.notifyTo });
  let attempts = 0;
  let last = { ok: false, providerStatus: 0, providerError: 'deadline' };
  while (attempts < MAX_MAIL_ATTEMPTS) {
    const ms = Math.min(MAIL_ATTEMPT_TIMEOUT_MS, budget());
    if (ms < 250) break;
    attempts += 1;
    last = await sendOnce({ payload, idempotencyKey: enquiry.id, apiKey: config.resendApiKey, fetchImpl, timeoutMs: ms });
    if (last.ok) break;
    const s = last.providerStatus;
    if (s >= 400 && s < 500 && s !== 409 && s !== 429) break;
  }
  return { ...last, attempts };
}
