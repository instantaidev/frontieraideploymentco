// Shared test helpers. No real network: every SMTP send goes through fakeTransport().

import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { DbError } from '../src/db.js';

export const ORIGIN = 'https://frontierdeploy.co';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Test-only values; obviously fake, never used outside tests.
export const TEST_ENV = Object.freeze({
  NODE_ENV: 'test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_only_not_a_real_key_0000',
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '465',
  SMTP_USER: 'agent@frontierdeploy.co',
  SMTP_PASSWORD: 'testonlynotrealpw',
  IP_HASH_KEY: 'test-ip-hash-key-0123456789abcdef0123456789',
  NOTIFY_FROM: 'agent@frontierdeploy.co',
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

/** What nodemailer resolves with when the server accepts the message. */
export const okInfo = (message) => ({
  accepted: [message.to],
  rejected: [],
  response: '250 2.0.0 OK test',
  messageId: message.messageId,
});

/** A nodemailer-shaped SMTP error. `response` is server text and must never be logged. */
export function smtpError(code, responseCode, response = '') {
  const e = new Error(`SMTP failure ${response}`);
  e.code = code;
  if (responseCode !== undefined) e.responseCode = responseCode;
  e.response = response;
  e.command = 'DATA';
  return e;
}

/**
 * Fake nodemailer transport factory. `results` is an array of handlers consumed per
 * sendMail call in order (the last one repeats); a handler is an info object, a
 * function(message, options) returning info/Promise, or an Error to reject with.
 * `.calls` records { options, message } per attempt; `.closed` counts close() calls.
 */
export function fakeTransport({ results = [okInfo] } = {}) {
  const queue = [...results];
  const factory = (options) => ({
    async sendMail(message) {
      factory.calls.push({ options, message });
      const h = queue.length > 1 ? queue.shift() : queue[0];
      if (h instanceof Error) throw h;
      return typeof h === 'function' ? h(message, options) : h;
    },
    close() {
      factory.closed += 1;
    },
  });
  factory.calls = [];
  factory.closed = 0;
  return factory;
}

/** A sendMail handler that never settles until its AbortSignal fires. */
export const hang = () => (message) =>
  new Promise((_, reject) => {
    message.signal.addEventListener('abort', () => {
      const e = new Error('Message sending aborted');
      e.name = 'AbortError';
      e.code = 'EABORT';
      reject(e);
    });
  });

/** A sendMail handler that ignores the AbortSignal and never settles at all. */
export const blackHole = () => () => new Promise(() => {});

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
  const transport = opts.transport ?? fakeTransport();
  const config = opts.config ?? testConfig();
  const app = buildApp({
    config,
    db,
    transportFactory: transport,
    logger,
    sleep: async () => {},
    honeypotDelayMs: () => 0,
    ...opts.appOptions,
  });
  return { app, db, transport, logger, config };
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
