// AC-22; SR-41 to SR-45: canary-PII test across success, 400, 429, DB-fail,
// notify-fail and crash paths. Captures the app logger AND raw process stdout/stderr.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeApp, post, validBody, fakeTransport, fakeDb, smtpError, captureLogger, TEST_ENV } from './helpers.js';
import { classifyDbError } from '../src/db.js';
import { sanitise, OUTCOMES, createLogger } from '../src/logger.js';
import { installCrashHandlers } from '../src/server.js';

const CANARY = {
  name: 'CANARY_NAME_8f3e',
  email: 'canary-8f3e@example.com',
  company: 'CANARY_COMPANY_8f3e',
  workflow: 'CANARY_WORKFLOW_8f3e please call me',
};
const XFF = '198.51.100.233, 203.0.113.250, 34.120.9.9';
const NEEDLES = [
  'CANARY_NAME_8f3e', 'canary-8f3e', 'CANARY_COMPANY_8f3e', 'CANARY_WORKFLOW_8f3e',
  '198.51.100.233', '203.0.113.250', '34.120.9.9', 'Failing row', TEST_ENV.SMTP_PASSWORD, 'not accepted',
  'test-ip-hash-key',
];

let out;
let spies;
beforeEach(() => {
  out = [];
  spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation((c, ...rest) => { out.push(String(c)); return true; }),
    vi.spyOn(process.stderr, 'write').mockImplementation((c) => { out.push(String(c)); return true; }),
    vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); }),
    vi.spyOn(console, 'error').mockImplementation((...a) => { out.push(a.join(' ')); }),
    vi.spyOn(console, 'warn').mockImplementation((...a) => { out.push(a.join(' ')); }),
  ];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

// A realistic supabase-js / PostgREST error: its message/details/hint carry row values.
function pgCheckViolation() {
  return classifyDbError({
    code: '23514',
    message: `new row for relation "enquiries" violates check constraint; Failing row contains (${CANARY.name}, ${CANARY.email})`,
    details: `Failing row contains (${CANARY.name}, ${CANARY.email}, ${CANARY.workflow})`,
    hint: CANARY.email,
  }, 400);
}

const PATHS = [
  ['success', {}, (b) => b],
  ['400 validation', {}, (b) => ({ ...b, name: `${CANARY.name}\r\nBcc: x`, email: `${CANARY.email},x` })],
  ['400 unknown key', {}, (b) => ({ ...b, [CANARY.name]: CANARY.workflow })],
  ['400 malformed JSON', {}, () => `{"name":"${CANARY.name}","email":`],
  ['DB fail', { db: () => fakeDb({ insertError: pgCheckViolation() }) }, (b) => b],
  ['DB global cap', { db: () => fakeDb({ insertError: classifyDbError({ code: 'P0429', message: 'global daily cap reached', details: null, hint: null }, 400) }) }, (b) => b],
  ['notify fail', { transport: () => fakeTransport({ results: [smtpError('EENVELOPE', 553, `553 5.1.2 ${CANARY.email} not accepted`)] }) }, (b) => b],
  ['notify auth fail', { transport: () => fakeTransport({ results: [smtpError('EAUTH', 535, `535 5.7.8 ${TEST_ENV.SMTP_USER} ${TEST_ENV.SMTP_PASSWORD} not accepted`)] }) }, (b) => b],
  ['honeypot', {}, (b) => ({ ...b, website: CANARY.workflow })],
  ['forbidden origin', {}, (b) => b, { origin: 'https://evil.example' }],
  ['wrong content type', {}, (b) => b, { 'content-type': 'text/plain' }],
];

describe('SR-45 canary PII never reaches logs', () => {
  it.each(PATHS)('%s', async (_d, deps, makeBody, headers = {}) => {
    const logger = captureLogger();
    const { app } = makeApp({
      logger,
      db: deps.db?.(),
      transport: deps.transport?.(),
    });
    const body = makeBody(validBody(CANARY));
    const res = await post(app, body, { 'x-forwarded-for': XFF, 'user-agent': `UA ${CANARY.name}`, ...headers });
    expect(res.statusCode).toBeGreaterThanOrEqual(200);
    const all = logger.text() + out.join('');
    expect(logger.lines.length).toBeGreaterThan(0);
    for (const n of NEEDLES) expect(all, n).not.toContain(n);
    // Response bodies never echo the canaries either.
    for (const n of NEEDLES) expect(res.body, n).not.toContain(n);
  });

  it('429 attempt-limit path', async () => {
    const logger = captureLogger();
    const { app } = makeApp({ logger, appOptions: { limits: { attempts: { limit: 1, windowMs: 60_000 }, accepted: { limit: 5, windowMs: 60_000 }, maxKeys: 10 } } });
    await post(app, validBody(CANARY), { 'x-forwarded-for': XFF });
    const r = await post(app, validBody(CANARY), { 'x-forwarded-for': XFF });
    expect(r.statusCode).toBe(429);
    const all = logger.text() + out.join('');
    for (const n of NEEDLES) expect(all, n).not.toContain(n);
  });

  it('each request logs exactly the allow-listed shape', async () => {
    const logger = captureLogger();
    const { app } = makeApp({ logger });
    await post(app, validBody(CANARY), { 'x-forwarded-for': XFF });
    const [entry] = logger.entries();
    expect(Object.keys(entry).sort()).toEqual(
      ['enquiryId', 'latencyMs', 'method', 'notifyAttempts', 'outcome', 'route', 'severity', 'status', 'time', 'xffCount'].sort(),
    );
    expect(entry.xffCount).toBe(3);
  });
});

describe('logger allow-list', () => {
  it('drops unknown keys and invalid values', () => {
    const s = sanitise({
      outcome: 'accepted',
      email: 'a@b.co',
      body: { name: 'x' },
      headers: { 'x-forwarded-for': '1.2.3.4' },
      dbCode: 'Failing row contains (x)',
      providerError: 'bad message with spaces',
      enquiryId: 'not-a-uuid',
      route: '/api/enquiries?email=a@b.co',
      stack: ['Error: Failing row contains (x)'],
    });
    expect(s).toEqual({ outcome: 'accepted', severity: 'INFO' });
  });

  it('every AC-22 outcome is loggable', () => {
    for (const o of ['accepted', 'spam_honeypot', 'rate_limited', 'rate_limited_global', 'invalid',
      'forbidden_origin', 'unsupported_media_type', 'too_large', 'notify_failed', 'error']) {
      expect(OUTCOMES.has(o)).toBe(true);
    }
  });

  it('default sink writes one JSON line to stdout', () => {
    createLogger().info({ event: 'startup' });
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0])).toMatchObject({ severity: 'INFO', event: 'startup' });
  });
});

describe('SR-44 crash handling', () => {
  it('logs class and stack frames only (no message), then exits 1', () => {
    const logger = captureLogger();
    const exit = vi.fn();
    const before = { u: process.listenerCount('uncaughtException'), r: process.listenerCount('unhandledRejection') };
    const onFatal = installCrashHandlers(logger, exit);
    try {
      onFatal(new TypeError(`Cannot read ${CANARY.email}`));
      expect(exit).toHaveBeenCalledWith(1);
      const [entry] = logger.entries();
      expect(entry).toMatchObject({ severity: 'CRITICAL', event: 'crash', errorClass: 'TypeError' });
      expect(Array.isArray(entry.stack)).toBe(true);
      expect(logger.text()).not.toContain('canary');
    } finally {
      process.removeListener('uncaughtException', onFatal);
      process.removeListener('unhandledRejection', onFatal);
      expect(process.listenerCount('uncaughtException')).toBe(before.u);
      expect(process.listenerCount('unhandledRejection')).toBe(before.r);
    }
  });
});
