// Fastify application factory. buildApp() never listens, so tests use app.inject().
//
// Processing order for POST /api/enquiries (SR-9):
//   onRequest: count attempt -> content type (415) -> declared size (413) -> Origin (403)
//              -> attempt limit (429)
//   parser:    16 KB body limit (413), JSON with proto/constructor poisoning = error (400 body)
//   schema:    Ajv, no coercion, no stripping, no unknown keys (400 body)
//   handler:   normalise + field rules (400) -> honeypot (201 dummy)
//              -> per-IP accepted limit (429) -> DB insert (global cap 429 / 500 / 503)
//              -> notify by SMTP (<= 2 attempts) -> mark sent/failed -> 201
// A 12 s deadline bounds the chain; nothing runs after the response is sent (D-4).

import Fastify from 'fastify';
import { randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { BODY_ERROR, ERROR_BODIES } from './messages.js';
import { enquiryBodySchema, validateEnquiry } from './validation.js';
import { resolveClient, hashIp } from './clientIp.js';
import { SlidingWindowLimiter } from './rateLimit.js';
import { sendNotification, defaultTransportFactory } from './mailer.js';
import { DB_QUERY_TIMEOUT_MS } from './db.js';
import { createLogger, errorClass } from './logger.js';

export const BODY_LIMIT = 16 * 1024;
export const REQUEST_DEADLINE_MS = 12_000;
export const GLOBAL_CAP_RETRY_AFTER_S = 3600;
const DOWNSTREAM_RESERVE_MS = 1000; // SR-9: each call gets min(own, remaining - 1 s)
const STATUS_UPDATE_TIMEOUT_MS = 2000;

export const DEFAULT_LIMITS = Object.freeze({
  attempts: { limit: 30, windowMs: 10 * 60_000 }, // AC-15(a), SR-17
  accepted: { limit: 5, windowMs: 10 * 60_000 }, // AC-15(b), SR-16
  maxKeys: 10_000,
});

// SR-47: on every response, including errors, 404/405/413/415 and the health endpoint.
export const SECURITY_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'x-robots-tag': 'noindex',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
});

const ENQUIRIES = '/api/enquiries';
const HEALTHZ = '/api/healthz';
const LOG_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** application/json with at most a charset=utf-8 parameter (SR-3). */
export function isJsonContentType(header) {
  if (typeof header !== 'string') return false;
  const [type, ...params] = header.split(';');
  if (type.trim().toLowerCase() !== 'application/json') return false;
  for (const p of params) {
    const t = p.trim();
    if (t === '') continue;
    if (!/^charset\s*=\s*"?utf-8"?$/i.test(t)) return false;
  }
  return true;
}

/** Exact Origin allow-list; missing/"null" Origin is rejected; Sec-Fetch-Site must be same-origin if sent (SR-2). */
export function originAllowed(headers, allowedOrigins) {
  const origin = headers.origin;
  if (typeof origin !== 'string' || !allowedOrigins.includes(origin)) return false;
  const sfs = headers['sec-fetch-site'];
  if (sfs !== undefined && sfs !== 'same-origin') return false;
  return true;
}

function rawErrorResponse(status, reason, body) {
  const json = JSON.stringify(body);
  const lines = [`HTTP/1.1 ${status} ${reason}`];
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) lines.push(`${k}: ${v}`);
  lines.push(`content-length: ${Buffer.byteLength(json)}`, 'connection: close');
  return `${lines.join('\r\n')}\r\n\r\n${json}`;
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./config.js').loadConfig>} deps.config
 * @param {{ insertEnquiry: Function, markNotification: Function }} deps.db
 * @param {(options: object) => {sendMail: Function, close?: Function}} [deps.transportFactory]  SMTP transport factory (nodemailer)
 * @param {ReturnType<typeof createLogger>} [deps.logger]
 * @param {() => number} [deps.now]                wall clock (limiter windows)
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {() => number} [deps.honeypotDelayMs]   delay so honeypot hits look like real responses
 * @param {typeof DEFAULT_LIMITS} [deps.limits]
 * @param {number} [deps.deadlineMs]
 */
export function buildApp({
  config,
  db,
  transportFactory = defaultTransportFactory,
  logger = createLogger(),
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  honeypotDelayMs = () => randomInt(250, 750),
  limits = DEFAULT_LIMITS,
  deadlineMs = REQUEST_DEADLINE_MS,
}) {
  const attemptLimiter = new SlidingWindowLimiter({ ...limits.attempts, maxKeys: limits.maxKeys, now });
  const acceptedLimiter = new SlidingWindowLimiter({ ...limits.accepted, maxKeys: limits.maxKeys, now });

  const app = Fastify({
    logger: false, // SR-42: no framework logger at all, so no request/response logging; see logger.js
    bodyLimit: BODY_LIMIT, // SR-7
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    trustProxy: false, // SR-15: never use request.ip
    // R-4: Fastify's own closing fast path writes an off-contract 503 body with writeHead,
    // bypassing onSend (no SR-47 headers). It is disabled; the onRequest hook below sheds
    // requests during shutdown with the contract body and the full header set instead.
    return503OnClosing: false,
    requestTimeout: 15_000,
    ajv: {
      customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false, allErrors: true },
    },
    clientErrorHandler(err, socket) {
      if (err.code === 'ECONNRESET' || !socket.writable) return;
      socket.end(rawErrorResponse(400, 'Bad Request', BODY_ERROR));
    },
  });

  // SR-3: only application/json is parsed; the default text/plain parser is removed.
  app.removeContentTypeParser('text/plain');

  app.decorateRequest('ctx', null);

  const respond = (request, reply, status, body, outcome, extraHeaders = {}) => {
    request.ctx.outcome = outcome;
    for (const [k, v] of Object.entries(extraHeaders)) reply.header(k, v);
    reply.code(status);
    return reply.send(body);
  };

  // Set when app.close() starts (SIGTERM). In-flight requests finish normally; requests that
  // still arrive on a kept-alive connection get 503 {"error":"unavailable"} (R-4).
  let closing = false;
  app.addHook('preClose', async () => {
    closing = true;
  });

  app.addHook('onRequest', async (request, reply) => {
    request.ctx = { startMono: performance.now(), xffCount: 0 };
    if (closing) {
      return respond(request, reply, 503, ERROR_BODIES[503], 'error', { connection: 'close' });
    }
    if (request.method !== 'POST' || request.routeOptions.url !== ENQUIRIES) return undefined;

    const client = resolveClient(request.headers['x-forwarded-for'], config.xffHopFromRight);
    request.ctx.client = client;
    request.ctx.xffCount = client.xffCount;

    // AC-15(a)/SR-17: every POST counts, whatever its outcome.
    const attempt = attemptLimiter.hit(client.key);

    if (!isJsonContentType(request.headers['content-type'])) {
      return respond(request, reply, 415, ERROR_BODIES[415], 'unsupported_media_type');
    }
    const declared = request.headers['content-length'];
    if (declared !== undefined && Number(declared) > BODY_LIMIT) {
      return respond(request, reply, 413, ERROR_BODIES[413], 'too_large', { connection: 'close' });
    }
    if (!originAllowed(request.headers, config.allowedOrigins)) {
      return respond(request, reply, 403, ERROR_BODIES[403], 'forbidden_origin');
    }
    if (attempt.limited) {
      return respond(request, reply, 429, ERROR_BODIES[429], 'rate_limited', { 'retry-after': String(attempt.retryAfter) });
    }
    return undefined;
  });

  // SR-47 on every response, plus removal of anything CORS-like or identifying.
  app.addHook('onSend', async (request, reply, payload) => {
    for (const name of Object.keys(reply.getHeaders())) {
      if (name.startsWith('access-control-') || name === 'server' || name === 'x-powered-by') {
        reply.removeHeader(name);
      }
    }
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    return payload;
  });

  // One allow-listed log line per request (AC-22, SR-41). Health checks are not logged.
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url;
    if (route === HEALTHZ && reply.statusCode === 200) return;
    const ctx = request.ctx ?? { startMono: performance.now(), xffCount: 0 };
    const status = reply.statusCode;
    const outcome = ctx.outcome ?? (status >= 500 ? 'error' : 'invalid');
    let severity = 'INFO';
    if (status >= 500 || outcome === 'notify_failed' || outcome === 'error') severity = 'ERROR';
    else if (outcome === 'rate_limited_global' || outcome === 'rate_limited') severity = 'WARNING';
    logger.log({
      severity,
      outcome,
      status,
      latencyMs: Math.max(0, Math.round(performance.now() - ctx.startMono)),
      xffCount: ctx.xffCount,
      method: LOG_METHODS.has(request.method) ? request.method : 'OTHER',
      route: route === ENQUIRIES || route === HEALTHZ ? route : 'unmatched',
      enquiryId: ctx.enquiryId,
      dbCode: ctx.dbCode,
      providerStatus: ctx.providerStatus,
      providerError: ctx.providerError,
      notifyAttempts: ctx.notifyAttempts,
      errorClass: ctx.errorClass,
    });
  });

  app.setNotFoundHandler((request, reply) => {
    request.ctx ??= { startMono: performance.now(), xffCount: 0 };
    return respond(request, reply, 404, ERROR_BODIES[404], 'not_found');
  });

  // SR-8: fixed bodies only; no Ajv message, stack, SQLSTATE or provider text.
  app.setErrorHandler((err, request, reply) => {
    request.ctx ??= { startMono: performance.now(), xffCount: 0 };
    const code = typeof err.code === 'string' ? err.code : '';
    const sc = err.statusCode;
    if (err.validation) return respond(request, reply, 400, BODY_ERROR, 'invalid');
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE' || sc === 413) {
      return respond(request, reply, 413, ERROR_BODIES[413], 'too_large', { connection: 'close' });
    }
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || sc === 415) {
      return respond(request, reply, 415, ERROR_BODIES[415], 'unsupported_media_type');
    }
    if (typeof sc === 'number' && sc >= 400 && sc < 500) {
      // Malformed JSON, empty body, prototype poisoning, bad Content-Length ...
      return respond(request, reply, 400, BODY_ERROR, 'invalid');
    }
    request.ctx.errorClass = errorClass(err);
    return respond(request, reply, 500, ERROR_BODIES[500], 'error');
  });

  // ---- Health (AC-23): touches neither the DB nor any provider.
  app.get(HEALTHZ, async () => (config.appVersion ? { status: 'ok', version: config.appVersion } : { status: 'ok' }));
  app.route({
    method: ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: HEALTHZ,
    handler: (request, reply) => respond(request, reply, 405, ERROR_BODIES[405], 'method_not_allowed', { allow: 'GET, HEAD' }),
  });

  // ---- Wrong methods on the enquiry endpoint (AC-10, SR-1): 405 + Allow: POST, no CORS.
  app.route({
    method: ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: ENQUIRIES,
    exposeHeadRoute: false,
    handler: (request, reply) => respond(request, reply, 405, ERROR_BODIES[405], 'method_not_allowed', { allow: 'POST' }),
  });

  // ---- POST /api/enquiries
  app.post(ENQUIRIES, { schema: { body: enquiryBodySchema } }, async (request, reply) => {
    const ctx = request.ctx;
    const deadline = ctx.startMono + deadlineMs;
    const remaining = () => deadline - performance.now();
    const budget = (own) => Math.min(own, remaining() - DOWNSTREAM_RESERVE_MS);

    const v = validateEnquiry(request.body);
    if (v.bodyError) return respond(request, reply, 400, BODY_ERROR, 'invalid');
    if (v.errors) return respond(request, reply, 400, { errors: v.errors }, 'invalid');

    // AC-13 / SR-14: honeypot -> fresh dummy UUID, nothing stored or sent, similar timing.
    if (v.honeypot) {
      await sleep(honeypotDelayMs());
      return respond(request, reply, 201, { id: randomUUID() }, 'spam_honeypot');
    }

    // AC-15(b) / SR-16: per-IP accepted limit. The slot is reserved atomically (check and
    // record in one synchronous step) before the insert, so parallel requests from one key
    // cannot overshoot the limit (R-3). "Accepted" means stored (AC-16): if the insert fails
    // (global cap, DB unavailable or error, no time left) the slot is released again. Once
    // the row is stored the slot stays spent, even if the notification later fails.
    const client = ctx.client;
    const acc = acceptedLimiter.reserve(client.key);
    if (acc.limited) {
      return respond(request, reply, 429, ERROR_BODIES[429], 'rate_limited', { 'retry-after': String(acc.retryAfter) });
    }

    // AC-16: store before responding. The global cap is enforced by a DB trigger (AC-15c).
    const id = randomUUID();
    const enquiry = { id, ...v.value };
    const insertBudget = budget(DB_QUERY_TIMEOUT_MS);
    if (insertBudget < 250) {
      acc.release();
      return respond(request, reply, 503, ERROR_BODIES[503], 'error');
    }
    try {
      await db.insertEnquiry(
        { id, name: enquiry.name, email: enquiry.email, company: enquiry.company, workflow: enquiry.workflow, ipHash: hashIp(client.ip, config.ipHashKey) },
        { timeoutMs: insertBudget },
      );
    } catch (err) {
      acc.release();
      ctx.dbCode = err?.code;
      if (err?.kind === 'global_cap') {
        return respond(request, reply, 429, ERROR_BODIES[429], 'rate_limited_global', { 'retry-after': String(GLOBAL_CAP_RETRY_AFTER_S) });
      }
      if (err?.kind === 'unavailable') return respond(request, reply, 503, ERROR_BODIES[503], 'error');
      ctx.errorClass = errorClass(err);
      return respond(request, reply, 500, ERROR_BODIES[500], 'error');
    }
    ctx.enquiryId = id;

    // AC-17 / AC-18: at most 2 attempts inside the deadline; keep time for the status update.
    const mail = await sendNotification({
      enquiry,
      config,
      transportFactory,
      budget: () => remaining() - DOWNSTREAM_RESERVE_MS - STATUS_UPDATE_TIMEOUT_MS / 2,
    });
    ctx.notifyAttempts = mail.attempts;
    const status = mail.ok ? 'sent' : 'failed';
    try {
      await db.markNotification(id, status, mail.attempts, {
        timeoutMs: Math.min(STATUS_UPDATE_TIMEOUT_MS, Math.max(remaining() - 200, 500)),
      });
    } catch (err) {
      // The lead is stored; a row left at 'pending' is caught by the SRE runbook query.
      logger.error({ event: 'notify_status_update_failed', enquiryId: id, dbCode: err?.code });
    }
    if (!mail.ok) {
      ctx.providerStatus = mail.providerStatus;
      ctx.providerError = mail.providerError;
      return respond(request, reply, 201, { id }, 'notify_failed');
    }
    return respond(request, reply, 201, { id }, 'accepted');
  });

  return app;
}
