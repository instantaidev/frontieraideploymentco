// Shared test helpers. No real network: every provider call goes through fakeFetch().

import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { RESEND_EMAILS_URL } from '../src/mailer.js';
import { DbError } from '../src/db.js';

export const ORIGIN = 'https://frontierdeploy.co';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Test-only values; obviously fake, never used outside tests.
export const TEST_ENV = Object.freeze({
  NODE_ENV: 'test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_only_not_a_real_key_0000',
  RESEND_API_KEY: 're_test_only_not_real_key',
  IP_HASH_KEY: 'test-ip-hash-key-0123456789abcdef0123456789',
  NOTIFY_FROM: 'notifications@notify.frontierdeploy.co',
  NOTIFY_TO: 'agent@frontierdeploy.co',
  GLOBAL_DAILY_CAP: '90',
});

export function testConfig(overrides = {}) {
  return loadConfig({ ...TEST_ENV, ...overrides });
}

export function validBody(overrides = {}) {
  return {
    name: 'Asha Rao',
    email: 'asha@example.com',
    company: 'Example Bank',
    workflow: 'Reconciling statements by hand every Friday.',
    website: '',
    ...overrides,
  };
}

export function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * Fake fetch routing by URL. `resend` is an array of handlers consumed in
 * order (the last one repeats); a handler is a Response, a function(init) returning a
 * Response/Promise, or an Error to throw.
 */
export function fakeFetch({ resend = [() => jsonResponse(200, { id: 'resend-id' })] } = {}) {
  const calls = [];
  const queues = { [RESEND_EMAILS_URL]: [...resend] };
  const fn = async (url, init) => {
    calls.push({ url, init });
    const q = queues[url];
    if (!q) throw new Error(`unexpected outbound URL in test: ${url}`);
    const h = q.length > 1 ? q.shift() : q[0];
    if (h instanceof Error) throw h;
    const r = typeof h === 'function' ? await h(init) : h;
    return r instanceof Response ? r : jsonResponse(200, r);
  };
  fn.calls = calls;
  fn.callsTo = (url) => calls.filter((c) => c.url === url);
  return fn;
}

/** A fetch handler that never resolves until its AbortSignal fires. */
export const hang = () => (init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new DOMException('aborted', 'AbortError')));
  });

export function fakeDb({ insertError, updateError, cap = 90 } = {}) {
  const db = {
    inserts: [],
    updates: [],
    async insertEnquiry(row, opts) {
      if (insertError) throw insertError;
      db.inserts.push({ row, opts });
    },
    async markNotification(id, status, attempts, opts) {
      if (updateError) throw updateError;
      db.updates.push({ id, status, attempts, opts });
    },
    async getGlobalCap() {
      return cap;
    },
    async close() {},
  };
  return db;
}

export const dbError = (kind, code) => new DbError(kind, code);

export function captureLogger() {
  const lines = [];
  const logger = createLogger((line) => lines.push(line));
  logger.lines = lines;
  logger.entries = () => lines.map((l) => JSON.parse(l));
  logger.text = () => lines.join('');
  return logger;
}

export function makeApp(opts = {}) {
  const logger = opts.logger ?? captureLogger();
  const db = opts.db ?? fakeDb();
  const fetchImpl = opts.fetchImpl ?? fakeFetch();
  const config = opts.config ?? testConfig();
  const app = buildApp({
    config,
    db,
    fetchImpl,
    logger,
    sleep: async () => {},
    honeypotDelayMs: () => 0,
    ...opts.appOptions,
  });
  return { app, db, fetchImpl, logger, config };
}

export function post(app, body, headers = {}) {
  const merged = {
    'content-type': 'application/json',
    origin: ORIGIN,
    'x-forwarded-for': '203.0.113.9, 34.120.0.1',
    ...headers,
  };
  // A header given as undefined is removed (e.g. "no Origin").
  for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
  return app.inject({
    method: 'POST',
    url: '/api/enquiries',
    headers: merged,
    payload: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
