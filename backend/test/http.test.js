// AC-10, AC-11, AC-12, AC-23; SR-1 to SR-4, SR-7, SR-47.

import { describe, it, expect } from 'vitest';
import { makeApp, post, validBody, testConfig, fakeDb, fakeFetch, dbError, ORIGIN } from './helpers.js';
import { SECURITY_HEADERS, isJsonContentType, originAllowed } from '../src/app.js';

function expectSecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(res.headers[k], k).toBe(v);
  for (const h of Object.keys(res.headers)) {
    expect(h.startsWith('access-control-'), h).toBe(false);
  }
  expect(res.headers.server).toBeUndefined();
  expect(res.headers['x-powered-by']).toBeUndefined();
}

describe('SR-47 headers on every status class', () => {
  const cases = [
    ['200 health', (app) => app.inject({ method: 'GET', url: '/api/healthz' }), 200],
    ['201 accepted', (app) => post(app, validBody()), 201],
    ['400 invalid', (app) => post(app, '{'), 400],
    ['403 origin', (app) => post(app, validBody(), { origin: 'https://evil.com' }), 403],
    ['404 unknown', (app) => app.inject({ method: 'GET', url: '/api/nope' }), 404],
    ['404 non-api', (app) => app.inject({ method: 'GET', url: '/' }), 404],
    ['405 method', (app) => app.inject({ method: 'PUT', url: '/api/enquiries' }), 405],
    ['413 too large', (app) => post(app, JSON.stringify({ name: 'x'.repeat(17_000) })), 413],
    ['415 media type', (app) => post(app, 'a=b', { 'content-type': 'application/x-www-form-urlencoded' }), 415],
  ];
  it.each(cases)('%s', async (_d, run, status) => {
    const { app } = makeApp();
    const res = await run(app);
    expect(res.statusCode).toBe(status);
    expectSecurityHeaders(res);
  });

  it('429, 500 and 503 also carry the header set', async () => {
    const { app } = makeApp({ appOptions: { limits: { attempts: { limit: 1, windowMs: 60_000 }, accepted: { limit: 5, windowMs: 60_000 }, maxKeys: 100 } } });
    await post(app, validBody());
    const r429 = await post(app, validBody());
    expect(r429.statusCode).toBe(429);
    expectSecurityHeaders(r429);
    expect(Number(r429.headers['retry-after'])).toBeGreaterThan(0);

    const db500 = fakeDb({ insertError: Object.assign(new Error('boom'), { kind: 'failed', code: '23514' }) });
    const { app: a2 } = makeApp({ db: db500 });
    const r500 = await post(a2, validBody());
    expect(r500.statusCode).toBe(500);
    expect(r500.json()).toEqual({ error: 'internal' });
    expectSecurityHeaders(r500);

    const { app: a3 } = makeApp({ db: fakeDb({ insertError: dbError('unavailable', 'ECONNREFUSED') }) });
    const r503 = await post(a3, validBody());
    expect(r503.statusCode).toBe(503);
    expect(r503.json()).toEqual({ error: 'unavailable' });
    expectSecurityHeaders(r503);
  });
});

describe('AC-23 health', () => {
  it('returns 200 without touching the DB or any provider', async () => {
    const db = new Proxy({}, { get: () => { throw new Error('DB must not be touched'); } });
    const fetchImpl = () => { throw new Error('network must not be touched'); };
    const { app, logger } = makeApp({ db, fetchImpl });
    const res = await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    const head = await app.inject({ method: 'HEAD', url: '/api/healthz' });
    expect(head.statusCode).toBe(200);
    expect(logger.lines).toHaveLength(0); // successful health checks are not logged
  });

  it('includes APP_VERSION when it is a git SHA', async () => {
    const { app } = makeApp({ config: testConfig({ APP_VERSION: 'abc1234' }) });
    const res = await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.json()).toEqual({ status: 'ok', version: 'abc1234' });
  });

  it('POST /api/healthz -> 405', async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/healthz' });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('GET, HEAD');
  });
});

describe('AC-10 / SR-1 methods and routes', () => {
  it.each(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s /api/enquiries -> 405 Allow: POST, no CORS', async (method) => {
    const { app } = makeApp();
    const res = await app.inject({
      method,
      url: '/api/enquiries',
      headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('POST');
    if (method !== 'HEAD') expect(res.json()).toEqual({ error: 'method_not_allowed' });
    expectSecurityHeaders(res);
  });

  it('unknown /api path -> JSON 404', async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/enquiries/extra', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it('trailing slash is not the endpoint', async () => {
    const { app } = makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/healthz/' });
    expect(res.statusCode).toBe(404);
  });
});

describe('AC-10 / SR-3 content type', () => {
  it.each([
    ['text/plain', 'text/plain'],
    ['form', 'application/x-www-form-urlencoded'],
    ['multipart', 'multipart/form-data; boundary=x'],
    ['jsonx', 'application/jsonx'],
    ['json-patch', 'application/json-patch+json'],
    ['latin1 charset', 'application/json; charset=latin1'],
    ['extra parameter', 'application/json; foo=bar'],
    ['missing', undefined],
  ])('%s -> 415', async (_d, ct) => {
    const { app, db, fetchImpl } = makeApp();
    const headers = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.9, 34.1.2.3' };
    if (ct) headers['content-type'] = ct;
    const res = await app.inject({ method: 'POST', url: '/api/enquiries', headers, payload: JSON.stringify(validBody()) });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toEqual({ error: 'unsupported_media_type' });
    expect(db.inserts).toHaveLength(0);
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it.each(['application/json', 'application/json; charset=utf-8', 'Application/JSON; Charset="UTF-8"'])('%s accepted', async (ct) => {
    const { app } = makeApp();
    const res = await post(app, validBody(), { 'content-type': ct });
    expect(res.statusCode).toBe(201);
  });

  it('isJsonContentType unit', () => {
    expect(isJsonContentType('application/json;')).toBe(true);
    expect(isJsonContentType(['application/json'])).toBe(false);
  });
});

describe('AC-10 / SR-7 body size', () => {
  it('16 385-byte body -> 413 and not parsed or stored', async () => {
    const { app, db, fetchImpl } = makeApp();
    const base = JSON.stringify({ ...validBody(), workflow: '' });
    const filler = 16_385 - base.length;
    const payload = JSON.stringify({ ...validBody(), workflow: 'w'.repeat(filler) });
    expect(Buffer.byteLength(payload)).toBe(16_385);
    const res = await post(app, payload);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: 'too_large' });
    expect(db.inserts).toHaveLength(0);
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it('a 16 384-byte body is parsed (400 for the oversize workflow, not 413)', async () => {
    const { app } = makeApp();
    const base = JSON.stringify({ ...validBody(), workflow: '' });
    const payload = JSON.stringify({ ...validBody(), workflow: 'w'.repeat(16_384 - base.length) });
    expect(Buffer.byteLength(payload)).toBe(16_384);
    const res = await post(app, payload);
    expect(res.statusCode).toBe(400);
  });

  it('declared Content-Length over the limit is refused before reading', async () => {
    const { app } = makeApp();
    const res = await post(app, '{}', { 'content-length': '999999' });
    expect(res.statusCode).toBe(413);
  });
});

describe('AC-11 / SR-2 Origin', () => {
  it.each([
    ['absent', undefined],
    ['null', 'null'],
    ['http scheme', 'http://frontierdeploy.co'],
    ['suffix trick', 'https://frontierdeploy.co.evil.com'],
    ['prefix trick', 'https://evilfrontierdeploy.co'],
    ['other site', 'https://evil.com'],
    ['trailing slash', 'https://frontierdeploy.co/'],
    ['port', 'https://frontierdeploy.co:443'],
    ['upper case', 'https://FrontierDeploy.co'],
    ['two origins', 'https://frontierdeploy.co, https://evil.com'],
  ])('%s -> 403', async (_d, origin) => {
    const { app, db, fetchImpl } = makeApp();
    const headers = { origin };
    const res = await post(app, validBody(), headers);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(db.inserts).toHaveLength(0);
    expect(fetchImpl.calls).toHaveLength(0);
    expectSecurityHeaders(res);
  });

  it.each(['cross-site', 'same-site', 'none'])('Sec-Fetch-Site %s -> 403', async (sfs) => {
    const { app } = makeApp();
    const res = await post(app, validBody(), { 'sec-fetch-site': sfs });
    expect(res.statusCode).toBe(403);
  });

  it.each(['https://frontierdeploy.co', 'https://www.frontierdeploy.co'])('%s with Sec-Fetch-Site same-origin -> 201', async (origin) => {
    const { app } = makeApp();
    const res = await post(app, validBody(), { origin, 'sec-fetch-site': 'same-origin' });
    expect(res.statusCode).toBe(201);
  });

  it('localhost:5173 allowed outside production only', () => {
    const dev = testConfig();
    expect(originAllowed({ origin: 'http://localhost:5173' }, dev.allowedOrigins)).toBe(true);
    const prodOrigins = ['https://frontierdeploy.co', 'https://www.frontierdeploy.co'];
    expect(originAllowed({ origin: 'http://localhost:5173' }, prodOrigins)).toBe(false);
  });
});

describe('AC-12 no internals in any response body', () => {
  it('errors never contain stack, SQLSTATE, Ajv or provider text', async () => {
    const insertError = Object.assign(new Error('new row violates check constraint "enquiries_name_len" Failing row contains (secret)'), { kind: 'failed', code: '23514' });
    const { app } = makeApp({ db: fakeDb({ insertError }) });
    const bodies = [
      (await post(app, validBody())).body,
      (await post(app, { ...validBody(), name: 5 })).body,
      (await post(app, '{"a":')).body,
    ];
    for (const b of bodies) {
      expect(b).not.toMatch(/23514|constraint|Failing row|stack|at \w+ \(|must be|should|FST_|SyntaxError|Unexpected/i);
    }
  });
});

describe('R-4 shutdown: requests during app.close() keep the contract and SR-47 headers', () => {
  // Real listening socket: app.inject() refuses to run once close() has started.
  // Request A is held in the DB insert; close() starts; request B is pipelined on the same
  // kept-alive connection (the server accepts no new connections any more), then A is released.
  const rawPost = (body) => {
    const json = JSON.stringify(body);
    return [
      'POST /api/enquiries HTTP/1.1',
      'Host: 127.0.0.1',
      'Content-Type: application/json',
      `Origin: ${ORIGIN}`,
      'X-Forwarded-For: 203.0.113.9, 34.120.0.1',
      `Content-Length: ${Buffer.byteLength(json)}`,
      '',
      json,
    ].join('\r\n');
  };

  function parseResponses(raw) {
    const out = [];
    let rest = raw;
    while (rest.length > 0) {
      const headEnd = rest.indexOf('\r\n\r\n');
      if (headEnd === -1) break;
      const [statusLine, ...lines] = rest.slice(0, headEnd).split('\r\n');
      const headers = {};
      for (const l of lines) {
        const i = l.indexOf(':');
        headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
      }
      const len = Number(headers['content-length'] ?? 0);
      const body = rest.slice(headEnd + 4, headEnd + 4 + len);
      out.push({ statusCode: Number(statusLine.split(' ')[1]), headers, body });
      rest = rest.slice(headEnd + 4 + len);
    }
    return out;
  }

  it('an in-flight request completes (201); a request arriving while closing gets 503 {"error":"unavailable"}', async () => {
    const net = await import('node:net');
    let release;
    let started;
    const insertStarted = new Promise((r) => { started = r; });
    const gate = new Promise((r) => { release = r; });
    const db = fakeDb();
    const insert = db.insertEnquiry;
    db.insertEnquiry = async (...args) => {
      started();
      await gate;
      return insert(...args);
    };
    const { app, logger } = makeApp({ db });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address();

    const socket = net.connect(port, '127.0.0.1');
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('data', (d) => { raw += d; });
    const ended = new Promise((r) => socket.on('close', r));
    await new Promise((r) => socket.once('connect', r));

    socket.write(rawPost(validBody()));
    await insertStarted;
    const closed = app.close();
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); // let preClose run
    socket.write(rawPost(validBody({ email: 'second@example.com' })));
    await new Promise((r) => setTimeout(r, 50));
    release();
    await closed;
    socket.end();
    await ended;

    const [a, b] = parseResponses(raw);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(503);
    expect(JSON.parse(b.body)).toEqual({ error: 'unavailable' });
    expect(b.body).not.toMatch(/Service Unavailable|statusCode/);
    for (const r of [a, b]) {
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(r.headers[k], `${r.statusCode} ${k}`).toBe(v);
    }
    expect(b.headers.connection).toBe('close');
    expect(db.inserts).toHaveLength(1); // the shed request ran nothing
    const outcomes = logger.entries().filter((e) => e.outcome).map((e) => [e.status, e.outcome]);
    expect(outcomes).toContainEqual([503, 'error']);
  });
});
