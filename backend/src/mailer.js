// Team notification by SMTP through Google Workspace (Gmail) with nodemailer
// (AC-17, AC-18, SR-37 to SR-39).
// Plain text only, fixed To/From, single validated Reply-To, Message-ID derived from the
// enquiry id (so a retry after a lost acknowledgement is collapsed by Gmail, not duplicated).
//
// One short-lived, non-pooled connection per attempt. Each attempt is bounded by its own
// timeouts (connection, greeting, socket, DNS) AND by an AbortSignal plus a hard timer, so a
// stalled server can never hold the request past the 12 s deadline.

import { createTransport } from 'nodemailer';
import { parseEmail } from './validation.js';

export const MAIL_ATTEMPT_TIMEOUT_MS = 4500;
export const MAX_MAIL_ATTEMPTS = 2;
export const SUBJECT_MAX = 150;
// EHLO name and Message-ID domain; fixed so the container hostname is never announced.
export const MAIL_DOMAIN = 'frontierdeploy.co';

/** Default transport factory: nodemailer's SMTP transport. Tests inject a fake one. */
export const defaultTransportFactory = (options) => createTransport(options);

// Second, independent pass (SR-38): every C0/C1 control, line/paragraph separator,
// bidi control and zero-width mark becomes a space.
const SINGLE_LINE_STRIP_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/gu;
const MULTI_LINE_STRIP_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/gu;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEADER_UNSAFE_RE = /[\u0000-\u001F\u007F\u2028\u2029]/u;
export const HEADER_FIELDS = Object.freeze(['from', 'to', 'replyTo', 'subject', 'messageId']);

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
 * Build the nodemailer message. Never takes To/From from the enquiry. Only string fields,
 * so nodemailer never resolves file paths or URLs (also disabled on the transport).
 * @param {{id: string, name: string, email: string, company: string|null, workflow: string}} enquiry
 * @param {{from: string, to: string}} addresses
 */
export function buildNotification(enquiry, { from, to }) {
  const replyTo = parseEmail(singleLine(enquiry.email));
  const id = singleLine(enquiry.id);
  const text = [
    'Unverified website submission: this text was typed into the frontierdeploy.co contact form',
    'and has not been checked. Do not follow links or open attachments you did not expect.',
    '',
    `Enquiry ID: ${id}`,
    `Name: ${singleLine(enquiry.name)}`,
    `Email: ${singleLine(enquiry.email)}`,
    `Company: ${singleLine(enquiry.company) || '(not given)'}`,
    '',
    'Workflow:',
    multiLine(enquiry.workflow),
    '',
  ].join('\n');
  const message = {
    from,
    to,
    subject: buildSubject(enquiry.name, enquiry.company),
    text,
  };
  if (replyTo) message.replyTo = replyTo;
  if (UUID_RE.test(id)) message.messageId = `<${id}@${MAIL_DOMAIN}>`;
  return message;
}

/**
 * Our own header-injection check, independent of nodemailer's: every header value must be a
 * single line without control characters, and only the expected keys may be present.
 */
export function headersSafe(message) {
  for (const k of Object.keys(message)) {
    if (!HEADER_FIELDS.includes(k) && k !== 'text') return false;
  }
  return HEADER_FIELDS.every((k) => message[k] === undefined || (typeof message[k] === 'string' && !HEADER_UNSAFE_RE.test(message[k])));
}

/**
 * nodemailer SMTP transport options for one attempt. TLS certificates are always verified;
 * plain SMTP only in the non-production `plain` mode (local Mailpit), which config.js only
 * allows for local hosts.
 * @param {{host: string, port: number, mode: 'implicit'|'starttls'|'plain', user?: string, password?: string}} smtp
 */
export function transportOptions(smtp, timeoutMs) {
  const ms = Math.max(1, Math.floor(timeoutMs));
  const opts = {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.mode === 'implicit',
    requireTLS: smtp.mode === 'starttls',
    ignoreTLS: smtp.mode === 'plain',
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: smtp.host },
    name: MAIL_DOMAIN,
    connectionTimeout: ms,
    greetingTimeout: ms,
    socketTimeout: ms,
    dnsTimeout: ms,
    socketCloseTimeout: 0,
    pool: false,
    logger: false,
    debug: false,
    transactionLog: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (smtp.user && smtp.password) opts.auth = { user: smtp.user, pass: smtp.password };
  return opts;
}

// nodemailer error codes we pass through as log codes; anything else is `smtp_error`.
const KNOWN_CODES = new Set([
  'ECONNECTION', 'ESOCKET', 'EDNS', 'ETLS', 'EPROTOCOL', 'EENVELOPE', 'EMESSAGE', 'EAUTH',
  'ENOAUTH', 'ESTREAM', 'ECONFIG', 'EFILEACCESS', 'EURLACCESS', 'ECONNREFUSED', 'ECONNRESET',
  'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH',
]);
// Failures a second attempt cannot fix (unless the server said 4xx = temporary).
const PERMANENT_CODES = new Set(['EAUTH', 'ENOAUTH', 'EENVELOPE', 'EMESSAGE', 'ECONFIG', 'EFILEACCESS', 'EURLACCESS', 'header_rejected', 'rejected']);

const smtpReplyCode = (v) => (Number.isInteger(v) && v >= 200 && v <= 599 ? v : 0);

/**
 * Map a nodemailer error to { providerStatus, providerError } without any message text
 * (the SMTP response can echo addresses: SR-43).
 */
export function classifySmtpError(err) {
  const code = typeof err?.code === 'string' ? err.code : '';
  const providerStatus = smtpReplyCode(err?.responseCode);
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || code === 'ETIMEDOUT' || code === 'EABORT') {
    return { providerStatus, providerError: 'timeout' };
  }
  return { providerStatus, providerError: KNOWN_CODES.has(code) ? code : 'smtp_error' };
}

function isRetryable({ providerStatus, providerError }) {
  if (providerStatus >= 500) return false;
  if (providerStatus >= 400) return true;
  return !PERMANENT_CODES.has(providerError);
}

/**
 * One send attempt. Resolves { ok, providerStatus, providerError }; never throws and never
 * returns server text (SR-43).
 */
export async function sendOnce({ message, smtp, transportFactory, timeoutMs }) {
  if (!headersSafe(message)) return { ok: false, providerStatus: 0, providerError: 'header_rejected' };
  const controller = new AbortController();
  let timer;
  let transport;
  try {
    transport = transportFactory(transportOptions(smtp, timeoutMs));
    const sending = Promise.resolve(transport.sendMail({ ...message, signal: controller.signal }));
    sending.catch(() => {}); // a late rejection after the timer won must not become unhandled
    const timedOut = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error('mail attempt timed out');
        e.name = 'TimeoutError';
        controller.abort(e);
        reject(e);
      }, Math.max(1, Math.floor(timeoutMs)));
    });
    const info = await Promise.race([sending, timedOut]);
    const accepted = (info?.accepted ?? []).map((a) => String(a).toLowerCase());
    const rejected = info?.rejected ?? [];
    const status = smtpReplyCode(Number(/^(\d{3})/.exec(String(info?.response ?? ''))?.[1])) || 250;
    if (rejected.length > 0 || !accepted.includes(String(message.to).toLowerCase())) {
      return { ok: false, providerStatus: 0, providerError: 'rejected' };
    }
    return { ok: true, providerStatus: status, providerError: undefined };
  } catch (err) {
    return { ok: false, ...classifySmtpError(err) };
  } finally {
    clearTimeout(timer);
    try {
      transport?.close?.();
    } catch {
      // closing is best effort
    }
  }
}

/**
 * Up to MAX_MAIL_ATTEMPTS attempts with the same message (same Message-ID), each bounded by
 * min(4.5 s, remaining deadline - reserve). Permanent failures (auth, envelope, SMTP 5xx)
 * are not retried.
 * @param {() => number} budget  returns the ms available for the next attempt
 */
export async function sendNotification({ enquiry, config, transportFactory = defaultTransportFactory, budget }) {
  const message = buildNotification(enquiry, { from: config.notifyFrom, to: config.notifyTo });
  let attempts = 0;
  let last = { ok: false, providerStatus: 0, providerError: 'deadline' };
  while (attempts < MAX_MAIL_ATTEMPTS) {
    const ms = Math.min(MAIL_ATTEMPT_TIMEOUT_MS, budget());
    if (ms < 250) break;
    attempts += 1;
    last = await sendOnce({ message, smtp: config.smtp, transportFactory, timeoutMs: ms });
    if (last.ok || !isRetryable(last)) break;
  }
  return { ...last, attempts };
}
