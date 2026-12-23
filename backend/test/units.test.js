// Unit tests: client IP (SR-15, SR-16), limiter (SR-16, SR-17), mailer (AC-17, SR-37, SR-38).

import { describe, it, expect } from 'vitest';
import { resolveClient, normaliseIp, xffEntries, hashIp, UNKNOWN } from '../src/clientIp.js';
import { SlidingWindowLimiter } from '../src/rateLimit.js';
import { buildNotification, buildSubject, sendNotification, singleLine } from '../src/mailer.js';
import { fakeFetch, jsonResponse, testConfig } from './helpers.js';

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
  const addresses = { from: 'notifications@notify.frontierdeploy.co', to: 'agent@frontierdeploy.co' };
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
    expect(p.to).toEqual(['agent@frontierdeploy.co']);
    expect(p.from).toBe(addresses.from);
    // The injected address is not a valid single addr-spec -> no reply_to at all.
    expect(p).not.toHaveProperty('reply_to');
    expect(p.text).not.toContain('\u0007');
    expect(p.text).not.toContain('\r');
    expect(p.text.split('\n')[0]).toMatch(/^Unverified website submission/);
  });

  it('a comma list in email never becomes multiple reply-to addresses', () => {
    const p = buildNotification({ id: 'i', name: 'n', email: 'a@b.co, c@d.co', company: null, workflow: 'w' }, addresses);
    expect(p).not.toHaveProperty('reply_to');
  });

  it('valid email -> single reply_to string', () => {
    const p = buildNotification({ id: 'i', name: 'n', email: 'a@b.co', company: null, workflow: 'w' }, addresses);
    expect(p.reply_to).toBe('a@b.co');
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

  it('sendNotification: retries a network error once with the same key', async () => {
    const fetchImpl = fakeFetch({ resend: [new TypeError('fetch failed'), jsonResponse(200, { id: 'x' })] });
    const r = await sendNotification({
      enquiry: { id: 'id-9', name: 'n', email: 'a@b.co', company: null, workflow: 'w' },
      config: testConfig(),
      fetchImpl,
      budget: () => 10_000,
    });
    expect(r).toMatchObject({ ok: true, attempts: 2, providerStatus: 200 });
    expect(fetchImpl.calls.map((c) => c.init.headers['Idempotency-Key'])).toEqual(['id-9', 'id-9']);
  });

  it('sendNotification: 429 from the provider is retried', async () => {
    const fetchImpl = fakeFetch({ resend: [() => jsonResponse(429, { name: 'rate_limit_exceeded' })] });
    const r = await sendNotification({
      enquiry: { id: 'id-9', name: 'n', email: 'a@b.co', company: null, workflow: 'w' },
      config: testConfig(),
      fetchImpl,
      budget: () => 10_000,
    });
    expect(r).toMatchObject({ ok: false, attempts: 2, providerStatus: 429, providerError: 'rate_limit_exceeded' });
  });
});
