// AC-12, AC-13, AC-15 to AC-18; SR-9, SR-14 to SR-18, SR-37 to SR-39.

import { describe, it, expect } from 'vitest';
import {
  makeApp, post, validBody, fakeTransport, fakeDb, okInfo, smtpError, hang, dbError, UUID_RE, testConfig,
} from './helpers.js';
import { hashIp } from '../src/clientIp.js';
import { classifyDbError } from '../src/db.js';

const lastLog = (logger) => logger.entries().filter((e) => e.outcome).at(-1);

describe('AC-12 / AC-16 accepted path', () => {
  it('201 {id}, stores before responding, sends one email, marks sent', async () => {
    const { app, db, transport, logger, config } = makeApp();
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body)).toEqual(['id']);
    expect(body.id).toMatch(UUID_RE);

    expect(db.inserts).toHaveLength(1);
    const row = db.inserts[0].row;
    expect(row).toEqual({
      id: body.id,
      name: 'Asha Rao',
      email: 'asha@example.com',
      company: 'Example Bank',
      workflow: 'Reconciling statements by hand every Friday.',
      ipHash: hashIp('203.0.113.9', config.ipHashKey),
    });
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain('203.0.113.9');

    expect(transport.calls).toHaveLength(1);
    expect(db.updates).toEqual([expect.objectContaining({ id: body.id, status: 'sent', attempts: 1 })]);
    expect(lastLog(logger)).toMatchObject({ outcome: 'accepted', status: 201, enquiryId: body.id, notifyAttempts: 1, xffCount: 2 });
  });

  it('ip_hash is HMAC-SHA-256 keyed by IP_HASH_KEY (different key -> different hash)', () => {
    const a = hashIp('203.0.113.9', 'k'.repeat(32));
    const b = hashIp('203.0.113.9', 'j'.repeat(32));
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('AC-13 / SR-14 honeypot', () => {
  it('returns 201 with a fresh UUID; stores and sends nothing; logs spam_honeypot', async () => {
    let delayed = 0;
    const { app, db, transport, logger } = makeApp({
      appOptions: { sleep: async (ms) => { delayed = ms; }, honeypotDelayMs: () => 400 },
    });
    const r1 = await post(app, validBody({ website: 'http://spam.example' }));
    const r2 = await post(app, validBody({ website: 'x' }));
    expect(r1.statusCode).toBe(201);
    expect(r1.json().id).toMatch(UUID_RE);
    expect(r1.json().id).not.toBe(r2.json().id);
    expect(delayed).toBe(400);
    expect(db.inserts).toHaveLength(0);
    expect(transport.calls).toHaveLength(0);
    expect(lastLog(logger)).toMatchObject({ outcome: 'spam_honeypot', status: 201 });
    expect(lastLog(logger).enquiryId).toBeUndefined();
  });

  it('honeypot hits count toward the attempt limit', async () => {
    const limits = { attempts: { limit: 2, windowMs: 60_000 }, accepted: { limit: 5, windowMs: 60_000 }, maxKeys: 100 };
    const { app } = makeApp({ appOptions: { limits } });
    await post(app, validBody({ website: 'x' }));
    await post(app, validBody({ website: 'x' }));
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(429);
  });
});

describe('AC-15 rate limits', () => {
  it('(a) attempt limit: the 31st request in 10 min -> 429 before the DB or mail', async () => {
    const transport = fakeTransport();
    const { app, db, logger } = makeApp({ transport });
    for (let i = 0; i < 30; i += 1) {
      // invalid requests count too
      const r = await post(app, i % 2 ? '{' : validBody({ name: '' }));
      expect(r.statusCode).toBe(400);
    }
    const calledBefore = transport.calls.length;
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ error: 'rate_limited' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(600);
    expect(transport.calls.length).toBe(calledBefore);
    expect(db.inserts).toHaveLength(0);
    expect(lastLog(logger).outcome).toBe('rate_limited');
  });

  it('(a) forbidden-origin and wrong-type requests also count', async () => {
    const limits = { attempts: { limit: 3, windowMs: 60_000 }, accepted: { limit: 5, windowMs: 60_000 }, maxKeys: 100 };
    const { app } = makeApp({ appOptions: { limits } });
    await post(app, validBody(), { origin: 'https://evil.com' });
    await post(app, 'x', { 'content-type': 'text/plain' });
    await post(app, validBody());
    expect((await post(app, validBody())).statusCode).toBe(429);
  });

  it('(a) window slides: allowed again after 10 minutes', async () => {
    let t = 1_000_000;
    const now = () => t;
    const { app } = makeApp({ appOptions: { now } });
    for (let i = 0; i < 30; i += 1) await post(app, '{');
    expect((await post(app, validBody())).statusCode).toBe(429);
    t += 10 * 60_000 + 1;
    expect((await post(app, validBody())).statusCode).toBe(201);
  });

  it('(b) per-IP accepted limit: the 6th accepted in 10 min -> 429; nothing stored', async () => {
    const { app, db, logger } = makeApp();
    for (let i = 0; i < 5; i += 1) expect((await post(app, validBody())).statusCode).toBe(201);
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ error: 'rate_limited' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(db.inserts).toHaveLength(5);
    expect(lastLog(logger).outcome).toBe('rate_limited');
  });

  it('(b) R-3: a parallel burst from one IP gets at most 5 accepted (slot reserved before the insert)', async () => {
    const db = fakeDb();
    const insert = db.insertEnquiry;
    // Every insert is slow, so all 12 requests are in flight before the first insert ends.
    db.insertEnquiry = async (...args) => {
      await new Promise((r) => setTimeout(r, 50));
      return insert(...args);
    };
    const { app } = makeApp({ db });
    const results = await Promise.all(Array.from({ length: 12 }, () => post(app, validBody())));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(7);
    expect(db.inserts).toHaveLength(5);
  });

  it('(b) R-3: a failed insert releases the slot (not accepted); a stored row with failed mail keeps it', async () => {
    let fail = true;
    const db = fakeDb();
    const insert = db.insertEnquiry;
    db.insertEnquiry = async (...args) => {
      if (fail) throw dbError('unavailable', 'ECONNREFUSED');
      return insert(...args);
    };
    const { app } = makeApp({ db, transport: fakeTransport({ results: [smtpError('ECONNECTION')] }) });
    for (let i = 0; i < 6; i += 1) expect((await post(app, validBody())).statusCode).toBe(503);
    const cap = dbError('global_cap', 'P0429');
    db.insertEnquiry = async () => { throw cap; };
    expect((await post(app, validBody())).statusCode).toBe(429); // global cap, slot released
    db.insertEnquiry = async (...args) => insert(...args);
    fail = false;
    // Five accepted (stored, though notify fails) are still allowed; the sixth is refused.
    for (let i = 0; i < 5; i += 1) expect((await post(app, validBody())).statusCode).toBe(201);
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ error: 'rate_limited' });
    expect(db.inserts).toHaveLength(5);
  });

  it('(b) forged left-hand XFF entries do not create new buckets (SR-15)', async () => {
    const { app } = makeApp();
    for (let i = 0; i < 5; i += 1) {
      const r = await post(app, validBody(), { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.9, 34.1.2.3` });
      expect(r.statusCode).toBe(201);
    }
    const r = await post(app, validBody(), { 'x-forwarded-for': '198.51.100.77, 203.0.113.9, 34.1.2.3' });
    expect(r.statusCode).toBe(429);
  });

  it('(b) IPv6 addresses in the same /64 share a bucket; other /64 does not', async () => {
    const { app } = makeApp();
    for (let i = 1; i <= 5; i += 1) {
      const r = await post(app, validBody(), { 'x-forwarded-for': `2001:db8:1:2::${i}, 34.1.2.3` });
      expect(r.statusCode).toBe(201);
    }
    expect((await post(app, validBody(), { 'x-forwarded-for': '2001:db8:1:2:ffff::9, 34.1.2.3' })).statusCode).toBe(429);
    expect((await post(app, validBody(), { 'x-forwarded-for': '2001:db8:1:3::1, 34.1.2.3' })).statusCode).toBe(201);
  });

  it('(b) different client IPs have separate buckets', async () => {
    const { app } = makeApp();
    for (let i = 0; i < 5; i += 1) await post(app, validBody());
    const r = await post(app, validBody(), { 'x-forwarded-for': '198.51.100.1, 34.1.2.3' });
    expect(r.statusCode).toBe(201);
  });

  it('(b) missing XFF -> shared "unknown" bucket that is still limited', async () => {
    const { app, db } = makeApp();
    for (let i = 0; i < 5; i += 1) expect((await post(app, validBody(), { 'x-forwarded-for': undefined })).statusCode).toBe(201);
    expect((await post(app, validBody(), { 'x-forwarded-for': 'garbage' })).statusCode).toBe(429);
    expect(db.inserts[0].row.ipHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('(b) XFF hop offset is configurable', async () => {
    const config = testConfig({ XFF_CLIENT_HOP_FROM_RIGHT: '1' });
    const { app, db } = makeApp({ config });
    await post(app, validBody(), { 'x-forwarded-for': '203.0.113.9, 34.1.2.3' });
    expect(db.inserts[0].row.ipHash).toBe(hashIp('34.1.2.3', config.ipHashKey));
  });

  it('(b) local dev: one gateway hop (XFF_CLIENT_HOP_FROM_RIGHT=1) -> 201, client is the gateway-seen IP', async () => {
    const config = testConfig({ NODE_ENV: 'development', XFF_CLIENT_HOP_FROM_RIGHT: '1' });
    const { app, db } = makeApp({ config });
    const r = await post(app, validBody(), { origin: 'http://localhost:8080', 'x-forwarded-for': '172.18.0.1' });
    expect(r.statusCode).toBe(201);
    expect(db.inserts[0].row.ipHash).toBe(hashIp('172.18.0.1', config.ipHashKey));
  });

  it('(b) local dev: direct request without XFF (port 8081) -> 201 in the "unknown" bucket', async () => {
    for (const hop of ['1', '2']) {
      const config = testConfig({ NODE_ENV: 'development', XFF_CLIENT_HOP_FROM_RIGHT: hop });
      const { app, db } = makeApp({ config });
      const r = await post(app, validBody(), { origin: 'http://localhost:8080', 'x-forwarded-for': undefined });
      expect(r.statusCode).toBe(201);
      expect(db.inserts[0].row.ipHash).toBe(hashIp(null, config.ipHashKey));
    }
  });

  it('(c) DB global cap (P0429) -> 429 + Retry-After, outcome rate_limited_global, no email', async () => {
    const transport = fakeTransport();
    const { app, logger } = makeApp({ transport, db: fakeDb({ insertError: dbError('global_cap', 'P0429') }) });
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ error: 'rate_limited' });
    expect(r.headers['retry-after']).toBe('3600');
    expect(transport.calls).toHaveLength(0);
    expect(lastLog(logger)).toMatchObject({ outcome: 'rate_limited_global', dbCode: 'P0429', severity: 'WARNING' });
  });
});

describe('AC-16 storage failures', () => {
  it('DB unreachable -> 503, no email, no success', async () => {
    const transport = fakeTransport();
    const { app, logger } = makeApp({ transport, db: fakeDb({ insertError: dbError('unavailable', 'ECONNREFUSED') }) });
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: 'unavailable' });
    expect(transport.calls).toHaveLength(0);
    expect(lastLog(logger)).toMatchObject({ outcome: 'error', status: 503, dbCode: 'ECONNREFUSED' });
  });

  it.each([
    ['55P03 lock timeout on the cap lock', '55P03', 500],
    ['PGRST001 PostgREST cannot reach the database', 'PGRST001', 503],
    ['PGRST003 PostgREST pool acquisition timeout', 'PGRST003', 504],
    ['08006 connection failure', '08006', 503],
    ['57014 statement timeout', '57014', 500],
  ])('R-5: %s -> 503 unavailable', async (_d, code, status) => {
    const raw = { code, message: 'canceling statement due to lock timeout', details: null, hint: null };
    const { app, logger } = makeApp({ db: fakeDb({ insertError: classifyDbError(raw, status) }) });
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: 'unavailable' });
    expect(lastLog(logger)).toMatchObject({ outcome: 'error', status: 503, dbCode: code });
    expect(lastLog(logger).errorClass).toBeUndefined();
  });

  it('DB write failure -> 500 internal', async () => {
    const { app } = makeApp({ db: fakeDb({ insertError: dbError('failed', '23514') }) });
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: 'internal' });
  });

  it('unexpected exception -> 500 internal', async () => {
    const { app } = makeApp({ db: fakeDb({ insertError: new RangeError('weird') }) });
    const r = await post(app, validBody());
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: 'internal' });
  });
});

describe('AC-17 / AC-18 notification', () => {
  it('message: fixed To/From, single Reply-To, text only, Message-ID from the id, over verified TLS', async () => {
    const transport = fakeTransport();
    const { app, config } = makeApp({ transport });
    const res = await post(app, validBody());
    const id = res.json().id;
    expect(transport.calls).toHaveLength(1);
    const [{ message, options }] = transport.calls;
    const { signal, ...fields } = message;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(fields).sort()).toEqual(['from', 'messageId', 'replyTo', 'subject', 'text', 'to']);
    expect(fields.to).toBe('agent@frontierdeploy.co');
    expect(fields.from).toBe('agent@frontierdeploy.co');
    expect(fields.replyTo).toBe('asha@example.com');
    expect(fields.subject).toBe('New enquiry: Asha Rao (Example Bank)');
    expect(fields.messageId).toBe(`<${id}@frontierdeploy.co>`);
    expect(fields.text).toContain(id);
    expect(fields.text).not.toContain('203.0.113.9');
    expect(options).toMatchObject({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: config.smtp.user, pass: config.smtp.password } });
    expect(options.tls.rejectUnauthorized).toBe(true);
    expect(options.connectionTimeout).toBeLessThanOrEqual(4500);
  });

  it('first attempt fails (connection dropped), second succeeds with the same Message-ID -> sent, 2 attempts', async () => {
    const transport = fakeTransport({ results: [smtpError('ECONNECTION'), okInfo] });
    const { app, db, logger } = makeApp({ transport });
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    expect(transport.calls).toHaveLength(2);
    expect(transport.calls[0].message.messageId).toBe(transport.calls[1].message.messageId);
    expect(db.updates[0]).toMatchObject({ status: 'sent', attempts: 2 });
    expect(lastLog(logger).outcome).toBe('accepted');
  });

  it('both attempts fail -> still 201, status failed, notify_failed with SMTP code only', async () => {
    const transport = fakeTransport({ results: [() => { throw smtpError('EMESSAGE', 451, '451 4.3.0 asha@example.com temporarily deferred'); }] });
    const { app, db, logger } = makeApp({ transport });
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    expect(transport.calls).toHaveLength(2);
    expect(db.updates[0]).toMatchObject({ status: 'failed', attempts: 2 });
    const log = lastLog(logger);
    expect(log).toMatchObject({ outcome: 'notify_failed', providerStatus: 451, providerError: 'EMESSAGE', severity: 'ERROR', notifyAttempts: 2 });
    expect(logger.text()).not.toContain('deferred');
    expect(logger.text()).not.toContain('asha@example.com');
  });

  it('Gmail rejects the app password (535 EAUTH) -> one attempt only, no credentials logged', async () => {
    const transport = fakeTransport({ results: [smtpError('EAUTH', 535, '535-5.7.8 Username and Password not accepted')] });
    const { app, db, logger, config } = makeApp({ transport });
    await post(app, validBody());
    expect(transport.calls).toHaveLength(1);
    expect(db.updates[0]).toMatchObject({ status: 'failed', attempts: 1 });
    expect(lastLog(logger)).toMatchObject({ outcome: 'notify_failed', providerStatus: 535, providerError: 'EAUTH' });
    expect(logger.text()).not.toContain(config.smtp.password);
    expect(logger.text()).not.toContain('Username and Password');
  });

  it('each attempt times out at 4.5 s; two attempts fit inside the 12 s deadline', async () => {
    const transport = fakeTransport({ results: [hang()] });
    const { app, db, logger } = makeApp({ transport });
    const t0 = performance.now();
    const res = await post(app, validBody());
    const elapsed = performance.now() - t0;
    expect(res.statusCode).toBe(201);
    expect(transport.calls).toHaveLength(2);
    expect(elapsed).toBeGreaterThanOrEqual(8800);
    expect(elapsed).toBeLessThan(12_000);
    for (const c of transport.calls) {
      expect(c.options.connectionTimeout).toBeLessThanOrEqual(4500);
      expect(c.options.greetingTimeout).toBeLessThanOrEqual(4500);
      expect(c.options.socketTimeout).toBeLessThanOrEqual(4500);
    }
    expect(db.updates[0]).toMatchObject({ status: 'failed', attempts: 2 });
    expect(lastLog(logger)).toMatchObject({ outcome: 'notify_failed', providerError: 'timeout' });
  }, 20_000);

  it('deadline is honoured with a short configured deadline (no mail attempt if no time left)', async () => {
    const transport = fakeTransport();
    const db = fakeDb();
    const insert = db.insertEnquiry.bind(db);
    db.insertEnquiry = async (...a) => { await new Promise((r) => setTimeout(r, 400)); return insert(...a); };
    const { app, logger } = makeApp({ transport, db, appOptions: { deadlineMs: 2400 } });
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    expect(transport.calls).toHaveLength(0);
    expect(db.updates[0]).toMatchObject({ status: 'failed', attempts: 0 });
    expect(lastLog(logger).outcome).toBe('notify_failed');
  });

  it('a short deadline shrinks the per-attempt SMTP timeouts to the remaining budget', async () => {
    const transport = fakeTransport({ results: [hang()] });
    const { app, db } = makeApp({ transport, appOptions: { deadlineMs: 5000 } });
    const t0 = performance.now();
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(transport.calls[0].options.socketTimeout).toBeLessThan(3100);
    expect(db.updates[0]).toMatchObject({ status: 'failed' });
  }, 10_000);

  it('status update failure after sending still returns 201 and logs without PII', async () => {
    const { app, logger } = makeApp({ db: fakeDb({ updateError: dbError('unavailable', '57014') }) });
    const res = await post(app, validBody());
    expect(res.statusCode).toBe(201);
    expect(logger.entries().some((e) => e.event === 'notify_status_update_failed' && e.dbCode === '57014')).toBe(true);
  });

  it('no work runs after the response is sent (D-4)', async () => {
    const transport = fakeTransport({ results: [smtpError('ECONNECTION')] });
    const { app } = makeApp({ transport });
    await post(app, validBody());
    const n = transport.calls.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(transport.calls.length).toBe(n);
  });
});

describe('SR-9 processing order', () => {
  it('insert -> mail -> status update, in that order', async () => {
    const order = [];
    const transport = fakeTransport({
      results: [(message) => { order.push('mail'); return okInfo(message); }],
    });
    const db = fakeDb();
    const insert = db.insertEnquiry.bind(db);
    db.insertEnquiry = async (...a) => { order.push('insert'); return insert(...a); };
    const update = db.markNotification.bind(db);
    db.markNotification = async (...a) => { order.push('update'); return update(...a); };
    const { app } = makeApp({ transport, db });
    await post(app, validBody());
    expect(order).toEqual(['insert', 'mail', 'update']);
  });
});
