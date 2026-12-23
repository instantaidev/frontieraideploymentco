// Unit tests: client IP (SR-15, SR-16), limiter (SR-16, SR-17), mailer (AC-17, SR-37, SR-38).

import { describe, it, expect } from 'vitest';
import { resolveClient, normaliseIp, xffEntries, hashIp, UNKNOWN } from '../src/clientIp.js';
import { SlidingWindowLimiter } from '../src/rateLimit.js';
import {
  buildNotification, buildSubject, sendNotification, singleLine, headersSafe, sendOnce, transportOptions, classifySmtpError,
} from '../src/mailer.js';
import { fakeTransport, smtpError, okInfo, testConfig, blackHole } from './helpers.js';

describe('SR-15 client IP from X-Forwarded-For', () => {
  it('second-from-right entry, whatever the client prepended', () => {
    expect(resolveClient('1.1.1.1, 203.0.113.9, 34.1.2.3').key).toBe('203.0.113.9');
    expect(resolveClient('203.0.113.9, 34.1.2.3').key).toBe('203.0.113.9');
    expect(resolveClient('a, b, c, 203.0.113.9,34.1.2.3').key).toBe('203.0.113.9');
    expect(resolveClient('1.1.1.1, 203.0.113.9, 34.1.2.3').xffCount).toBe(3);
  });

  it('configurable offset', () => {
    expect(resolveClient('203.0.113.9, 34.1.2.3', 1).key).toBe('34.1.2.3');
    expect(resolveClient('9.9.9.9, 203.0.113.9, 34.1.2.3, 35.0.0.1', 3).key).toBe('203.0.113.9');
  });

  it('missing / too short / invalid -> shared unknown bucket', () => {
    expect(resolveClient(undefined)).toEqual({ key: UNKNOWN, ip: null, xffCount: 0 });
    expect(resolveClient('')).toEqual({ key: UNKNOWN, ip: null, xffCount: 0 });
    expect(resolveClient('34.1.2.3').key).toBe(UNKNOWN);
    expect(resolveClient('not-an-ip, 34.1.2.3').key).toBe(UNKNOWN);
    expect(resolveClient('1.2.3.4:5678, 34.1.2.3').key).toBe(UNKNOWN);
    expect(resolveClient('999.1.1.1, 34.1.2.3').key).toBe(UNKNOWN);
  });

  it('array headers are joined', () => {
    expect(xffEntries(['1.1.1.1', '203.0.113.9, 34.1.2.3'])).toEqual(['1.1.1.1', '203.0.113.9', '34.1.2.3']);
  });

  it('IPv6 is keyed by /64 and normalised', () => {
    expect(normaliseIp('2001:DB8:1:2::5')).toEqual({ family: 6, ip: '2001:0db8:0001:0002:0000:0000:0000:0005', key: '2001:0db8:0001:0002::/64' });
    expect(normaliseIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd').key).toBe('2001:0db8:0001:0002::/64');
    expect(normaliseIp('[2001:db8::1]').key).toBe('2001:0db8:0000:0000::/64');
    expect(normaliseIp('fe80::1%eth0').key).toBe('fe80:0000:0000:0000::/64');
    expect(normaliseIp('::').ip).toBe('0000:0000:0000:0000:0000:0000:0000:0000');
    expect(normaliseIp('64:ff9b::1.2.3.4').ip).toBe('0064:ff9b:0000:0000:0000:0000:0102:0304');
  });

  it('IPv4-mapped IPv6 is treated as IPv4', () => {
    expect(normaliseIp('::ffff:203.0.113.9')).toEqual({ family: 4, ip: '203.0.113.9', key: '203.0.113.9' });
    expect(normaliseIp('::ffff:cb00:7109').key).toBe('203.0.113.9');
  });

  it('hash covers the normalised IP; unknown hashes a fixed marker', () => {
    const k = 'x'.repeat(32);
    expect(hashIp('203.0.113.9', k)).toBe(hashIp(normaliseIp(' 203.0.113.9 ').ip, k));
    expect(hashIp(null, k)).toBe(hashIp('unknown', k));
  });
});

describe('SlidingWindowLimiter', () => {
  it('hit(): limit+1-th event in the window is limited with a sane Retry-After', () => {
    let t = 0;
    const l = new SlidingWindowLimiter({ limit: 3, windowMs: 10_000, now: () => t });
    expect(l.hit('a').limited).toBe(false);
    t = 1000; expect(l.hit('a').limited).toBe(false);
    t = 2000; expect(l.hit('a').limited).toBe(false);
    t = 3000;
    const r = l.hit('a');
    expect(r.limited).toBe(true);
    // window holds events at 0,1000,2000,3000 -> must drop to 2: the event at 1000 expires at 11000
    expect(r.retryAfter).toBe(8);
    expect(l.hit('b').limited).toBe(false);
  });

  it('reserve(): atomic check-and-record; limited reservations record nothing', () => {
    let t = 0;
    const l = new SlidingWindowLimiter({ limit: 2, windowMs: 1000, now: () => t });
    expect(l.reserve('k').limited).toBe(false);
    expect(l.reserve('k').limited).toBe(false);
    const c = l.reserve('k');
    expect(c.limited).toBe(true);
    expect(c.retryAfter).toBe(1);
    expect(l.buckets.get('k')).toHaveLength(2); // the refused one took no slot
    t = 1001;
    expect(l.reserve('k').limited).toBe(false);
  });

  it('reserve(): release() gives the slot back exactly once', () => {
    const t = 0;
    const l = new SlidingWindowLimiter({ limit: 2, windowMs: 1000, now: () => t });
    const a = l.reserve('k');
    const b = l.reserve('k');
    expect(l.reserve('k').limited).toBe(true);
    b.release();
    b.release(); // idempotent: must not free a's slot too
    expect(l.buckets.get('k')).toHaveLength(1);
    expect(l.reserve('k').limited).toBe(false);
    expect(l.reserve('k').limited).toBe(true);
    a.release();
    expect(l.reserve('k').limited).toBe(false);
  });

  it('reserve(): release after the key was evicted is a no-op', () => {
    const l = new SlidingWindowLimiter({ limit: 2, windowMs: 60_000, maxKeys: 1 });
    const r = l.reserve('a');
    l.reserve('b'); // evicts a
    expect(() => r.release()).not.toThrow();
    expect(l.buckets.has('a')).toBe(false);
    expect(l.buckets.get('b')).toHaveLength(1);
  });

  it('bounded key set (LRU eviction) and bounded per-key memory', () => {
    const l = new SlidingWindowLimiter({ limit: 2, windowMs: 60_000, maxKeys: 100 });
    for (let i = 0; i < 1000; i += 1) l.hit(`k${i}`);
    expect(l.size).toBe(100);
    for (let i = 0; i < 1000; i += 1) l.hit('same');
    expect(l.buckets.get('same').length).toBeLessThanOrEqual(3);
  });
});

describe('AC-17 / SR-38 mailer, bypassing validation', () => {
  const addresses = { from: 'agent@frontierdeploy.co', to: 'agent@frontierdeploy.co' };
  const RLO = String.fromCodePoint(0x202e);
  const LS = String.fromCodePoint(0x2028);

  it('raw \\r\\nBcc: and <script> -> single-line subject, no html, exactly one recipient', () => {
    const p = buildNotification({
      id: '00000000-0000-4000-8000-000000000000',
      name: 'Eve\r\nBcc: x@example.com',
      email: 'eve@example.com\r\nBcc: x@example.com',
      company: `<script>alert(1)</script>${RLO}${LS}\n`,
      workflow: 'hello\r\n<script>alert(1)</script>\u0007',
    }, addresses);
    expect(p.subject).not.toMatch(/[\r\n]/);
    expect(p.subject).not.toContain(RLO);
    expect(p.subject).not.toContain(LS);
    expect(p.subject.startsWith('New enquiry: Eve Bcc: x@example.com (')).toBe(true);
    expect(p).not.toHaveProperty('html');
    expect(p).not.toHaveProperty('cc');
    expect(p).not.toHaveProperty('bcc');
    expect(p).not.toHaveProperty('headers');
    expect(p).not.toHaveProperty('attachments');
    expect(p.to).toBe('agent@frontierdeploy.co');
    expect(p.from).toBe(addresses.from);
    // The injected address is not a valid single addr-spec -> no Reply-To at all.
    expect(p).not.toHaveProperty('replyTo');
    expect(headersSafe(p)).toBe(true);
    expect(p.text).not.toContain('\u0007');
    expect(p.text).not.toContain('\r');
    expect(p.text.split('\n')[0]).toMatch(/^Unverified website submission/);
  });

  it('a comma list in email never becomes multiple reply-to addresses', () => {
    const p = buildNotification({ id: 'i', name: 'n', email: 'a@b.co, c@d.co', company: null, workflow: 'w' }, addresses);
    expect(p).not.toHaveProperty('replyTo');
  });

  it('valid email -> single replyTo string', () => {
    const p = buildNotification({ id: 'i', name: 'n', email: 'a@b.co', company: null, workflow: 'w' }, addresses);
    expect(p.replyTo).toBe('a@b.co');
    expect(p.subject).toBe('New enquiry: n');
    expect(p.text).toContain('Company: (not given)');
  });

  it('subject is truncated to 150 code points', () => {
    expect(Array.from(buildSubject('😀'.repeat(200), 'c')).length).toBe(150);
    expect(buildSubject('a'.repeat(100), 'b'.repeat(200)).length).toBe(150);
  });

  it('body contains id and the four fields but no IP or hash', () => {
    const p = buildNotification({ id: 'id-1', name: 'N', email: 'e@x.co', company: 'C', workflow: 'line1\nline2' }, addresses);
    expect(p.text).toContain('Enquiry ID: id-1');
    expect(p.text).toContain('Name: N');
    expect(p.text).toContain('Email: e@x.co');
    expect(p.text).toContain('Company: C');
    expect(p.text).toContain('line1\nline2');
    expect(p.text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(p.text).not.toMatch(/[0-9a-f]{64}/);
    expect(p.text).not.toMatch(/ip_hash|ipHash/);
  });

  it('singleLine strips controls and collapses whitespace', () => {
    expect(singleLine('a\r\n\tb\u0000c')).toBe('a b c');
  });

  it('Message-ID is derived from the enquiry UUID only', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(buildNotification({ id, name: 'n', email: 'a@b.co', company: null, workflow: 'w' }, addresses).messageId)
      .toBe(`<${id}@frontierdeploy.co>`);
    expect(buildNotification({ id: 'x>\r\nBcc: y', name: 'n', email: 'a@b.co', company: null, workflow: 'w' }, addresses))
      .not.toHaveProperty('messageId');
  });

  it('our own header check refuses CR/LF and unexpected keys, before any connection', async () => {
    const base = buildNotification({ id: 'i', name: 'n', email: 'a@b.co', company: null, workflow: 'w' }, addresses);
    for (const k of ['from', 'to', 'replyTo', 'subject', 'messageId']) {
      for (const bad of ['x\r\nBcc: e@x.co', 'x\nBcc: e@x.co', 'x\rBcc', 'x\u2028y', 'x\u0000y']) {
        expect(headersSafe({ ...base, [k]: bad }), `${k} ${JSON.stringify(bad)}`).toBe(false);
      }
    }
    expect(headersSafe({ ...base, to: ['a@b.co', 'c@d.co'] })).toBe(false);
    expect(headersSafe({ ...base, bcc: 'x@y.co' })).toBe(false);
    expect(headersSafe({ ...base, headers: { 'X-A': 'b' } })).toBe(false);
    const transport = fakeTransport();
    const r = await sendOnce({ message: { ...base, subject: 'a\r\nBcc: e@x.co' }, smtp: testConfig().smtp, transportFactory: transport, timeoutMs: 1000 });
    expect(r).toEqual({ ok: false, providerStatus: 0, providerError: 'header_rejected' });
    expect(transport.calls).toHaveLength(0);
  });

  it('transport options: TLS verified, per-attempt timeouts, no pooling/logging/file/URL access', () => {
    const o = transportOptions(testConfig().smtp, 4500);
    expect(o).toMatchObject({
      host: 'smtp.gmail.com', port: 465, secure: true, requireTLS: false, ignoreTLS: false,
      connectionTimeout: 4500, greetingTimeout: 4500, socketTimeout: 4500, dnsTimeout: 4500,
      pool: false, logger: false, debug: false, transactionLog: false,
      disableFileAccess: true, disableUrlAccess: true, name: 'frontierdeploy.co',
      auth: { user: 'agent@frontierdeploy.co', pass: 'testonlynotrealpw' },
    });
    expect(o.tls).toEqual({ rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: 'smtp.gmail.com' });
    const starttls = transportOptions(testConfig({ SMTP_PORT: '587' }).smtp, 1000);
    expect(starttls).toMatchObject({ port: 587, secure: false, requireTLS: true, ignoreTLS: false });
    expect(starttls.tls.rejectUnauthorized).toBe(true);
    const mailpit = transportOptions(testConfig({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '54325', SMTP_PASSWORD: '' }).smtp, 1000);
    expect(mailpit).toMatchObject({ host: '127.0.0.1', port: 54325, secure: false, requireTLS: false, ignoreTLS: true });
    expect(mailpit).not.toHaveProperty('auth');
  });

  it('classifySmtpError keeps only the code and SMTP reply code, never the text', () => {
    expect(classifySmtpError(smtpError('EAUTH', 535, '535-5.7.8 Username and Password not accepted asha@example.com')))
      .toEqual({ providerStatus: 535, providerError: 'EAUTH' });
    expect(classifySmtpError(smtpError('ETIMEDOUT'))).toEqual({ providerStatus: 0, providerError: 'timeout' });
    expect(classifySmtpError(smtpError('EWHATEVER; DROP', 999))).toEqual({ providerStatus: 0, providerError: 'smtp_error' });
    expect(classifySmtpError(new TypeError('boom'))).toEqual({ providerStatus: 0, providerError: 'smtp_error' });
  });

  const enquiry = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', name: 'n', email: 'a@b.co', company: null, workflow: 'w' };

  it('sendNotification: retries a connection error once with the same message and Message-ID', async () => {
    const transport = fakeTransport({ results: [smtpError('ECONNECTION'), okInfo] });
    const r = await sendNotification({ enquiry, config: testConfig(), transportFactory: transport, budget: () => 10_000 });
    expect(r).toMatchObject({ ok: true, attempts: 2, providerStatus: 250 });
    expect(transport.calls.map((c) => c.message.messageId)).toEqual([`<${enquiry.id}@frontierdeploy.co>`, `<${enquiry.id}@frontierdeploy.co>`]);
    expect(transport.closed).toBe(2);
  });

  it('sendNotification: SMTP 4xx (temporary) is retried', async () => {
    const transport = fakeTransport({ results: [smtpError('EMESSAGE', 421, '421 try later')] });
    const r = await sendNotification({ enquiry, config: testConfig(), transportFactory: transport, budget: () => 10_000 });
    expect(r).toMatchObject({ ok: false, attempts: 2, providerStatus: 421, providerError: 'EMESSAGE' });
  });

  it.each([
    ['auth failure 535', smtpError('EAUTH', 535)],
    ['envelope rejected 550', smtpError('EENVELOPE', 550)],
    ['auth failure without a reply code', smtpError('EAUTH')],
  ])('sendNotification: permanent failure (%s) is not retried', async (_d, err) => {
    const transport = fakeTransport({ results: [err] });
    const r = await sendNotification({ enquiry, config: testConfig(), transportFactory: transport, budget: () => 10_000 });
    expect(r).toMatchObject({ ok: false, attempts: 1 });
  });

  it('sendNotification: recipient not in accepted -> failed (rejected)', async () => {
    const transport = fakeTransport({ results: [{ accepted: [], rejected: ['agent@frontierdeploy.co'], response: '250 ok' }] });
    const r = await sendNotification({ enquiry, config: testConfig(), transportFactory: transport, budget: () => 10_000 });
    expect(r).toMatchObject({ ok: false, attempts: 1, providerError: 'rejected' });
  });

  it('sendOnce: a transport that ignores the abort signal is still cut off by the hard timer', async () => {
    const transport = fakeTransport({ results: [blackHole()] });
    const t0 = performance.now();
    const r = await sendOnce({ message: buildNotification(enquiry, addresses), smtp: testConfig().smtp, transportFactory: transport, timeoutMs: 300 });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r).toEqual({ ok: false, providerStatus: 0, providerError: 'timeout' });
    expect(transport.closed).toBe(1);
  });

  it('sendOnce: a transport factory that throws is a failed attempt, not a crash', async () => {
    const r = await sendOnce({
      message: buildNotification(enquiry, addresses),
      smtp: testConfig().smtp,
      transportFactory: () => { throw smtpError('ECONFIG'); },
      timeoutMs: 300,
    });
    expect(r).toEqual({ ok: false, providerStatus: 0, providerError: 'ECONFIG' });
  });
});
