// AC-16 / AC-30 / SR-43: the supabase-js data layer without a network. A fake fetch records
// the HTTP requests supabase-js builds and replays PostgREST-shaped responses.

import { describe, it, expect } from 'vitest';
import { classifyDbError, createDb, timeoutFetch, DbError, DB_QUERY_TIMEOUT_MS } from '../src/db.js';

const URL_BASE = 'http://127.0.0.1:54321';
const KEY = 'sb_secret_unit_test_only_not_real_0000';
const SECRET_ROW = 'Failing row contains (Asha, asha@example.com, secret workflow)';

const pgrst = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
  });

function recordingFetch(handler = () => pgrst(201)) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init, headers: new Headers(init.headers), body: init.body });
    return handler(String(url), init);
  };
  fn.calls = calls;
  return fn;
}

const ROW = { id: '6f1c2b1e-1d1a-4c1e-9b1a-1f1e1d1c1b1a', name: 'Asha', email: 'asha@example.com', company: null, workflow: 'w', ipHash: 'a'.repeat(64) };

describe('classifyDbError', () => {
  it.each([
    ['P0429', 400, 'global_cap'],
    ['P0429', 500, 'global_cap'],
    ['08006', 503, 'unavailable'],
    ['53300', 503, 'unavailable'],
    ['57P01', 503, 'unavailable'],
    ['57014', 500, 'unavailable'],
    ['55P03', 500, 'unavailable'], // lock_timeout on the cap advisory lock
    ['PGRST000', 503, 'unavailable'],
    ['PGRST001', 503, 'unavailable'],
    ['PGRST002', 503, 'unavailable'],
    ['PGRST003', 504, 'unavailable'],
    ['42501', 403, 'failed'],
    ['42501', 401, 'failed'],
    ['23514', 400, 'failed'],
    ['23505', 409, 'failed'],
    ['PGRST204', 400, 'failed'],
    ['PGRST301', 401, 'failed'],
    ['XX000', 500, 'failed'],
  ])('%s (HTTP %i) -> %s', (code, status, kind) => {
    const e = classifyDbError({ code, message: SECRET_ROW, details: SECRET_ROW, hint: SECRET_ROW }, status);
    expect(e).toBeInstanceOf(DbError);
    expect(e.kind).toBe(kind);
    expect(e.code).toBe(code);
    expect(e.message).not.toContain('Asha');
    expect(e).not.toHaveProperty('details');
    expect(e).not.toHaveProperty('hint');
  });

  it('no HTTP response (status 0) -> unavailable; timeouts are labelled', () => {
    expect(classifyDbError({ code: '', message: 'TypeError: fetch failed', details: 'stack' }, 0)).toMatchObject({ kind: 'unavailable', code: 'network' });
    expect(classifyDbError({ code: '', message: 'AbortError: This operation was aborted' }, 0)).toMatchObject({ kind: 'unavailable', code: 'timeout' });
    expect(classifyDbError({ code: '', message: 'TimeoutError: The operation was aborted due to timeout' }, 0)).toMatchObject({ kind: 'unavailable', code: 'timeout' });
    expect(classifyDbError(new DOMException('x', 'TimeoutError'), undefined)).toMatchObject({ kind: 'unavailable', code: 'timeout' });
  });

  it('gateway 5xx without a SQLSTATE -> unavailable; 4xx without a code -> failed', () => {
    expect(classifyDbError({ message: 'upstream' }, 502)).toMatchObject({ kind: 'unavailable', code: 'http_502' });
    expect(classifyDbError({ message: 'paused' }, 503)).toMatchObject({ kind: 'unavailable', code: 'http_503' });
    expect(classifyDbError({ message: 'Invalid API key' }, 401)).toMatchObject({ kind: 'failed', code: 'http_401' });
  });

  it('an unsafe code value is never kept', () => {
    const e = classifyDbError({ code: 'asha@example.com is bad' }, 400);
    expect(e.code).toBe('http_400');
  });
});

describe('createDb request shape', () => {
  it('insert: POST /rest/v1/enquiries, return=minimal, no select/read-back, key only in headers', async () => {
    const f = recordingFetch(() => pgrst(201));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    await db.insertEnquiry(ROW);
    expect(f.calls).toHaveLength(1);
    const [c] = f.calls;
    const u = new URL(c.url);
    expect(c.init.method).toBe('POST');
    expect(u.origin + u.pathname).toBe(`${URL_BASE}/rest/v1/enquiries`);
    expect(u.searchParams.has('select')).toBe(false);
    expect(c.headers.get('prefer') ?? '').not.toMatch(/return=representation/);
    expect(c.headers.get('apikey')).toBe(KEY);
    expect(c.url).not.toContain(KEY);
    expect(JSON.parse(c.body)).toEqual({ id: ROW.id, name: 'Asha', email: 'asha@example.com', company: null, workflow: 'w', ip_hash: ROW.ipHash });
    expect(c.init.redirect).toBe('error');
    expect(c.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('markNotification: PATCH filtered by id, only the three status columns', async () => {
    const f = recordingFetch(() => pgrst(204));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    await db.markNotification(ROW.id, 'sent', 1);
    await db.markNotification(ROW.id, 'failed', 2);
    const [sent, failed] = f.calls;
    expect(sent.init.method).toBe('PATCH');
    const u = new URL(sent.url);
    expect(u.pathname).toBe('/rest/v1/enquiries');
    expect(u.searchParams.get('id')).toBe(`eq.${ROW.id}`);
    expect(u.searchParams.has('select')).toBe(false);
    const b1 = JSON.parse(sent.body);
    expect(Object.keys(b1).sort()).toEqual(['notification_attempts', 'notification_status', 'notified_at']);
    expect(b1).toMatchObject({ notification_status: 'sent', notification_attempts: 1 });
    expect(Number.isNaN(Date.parse(b1.notified_at))).toBe(false);
    expect(JSON.parse(failed.body)).toEqual({ notification_status: 'failed', notification_attempts: 2, notified_at: null });
  });

  it('getGlobalCap: POST /rest/v1/rpc/global_daily_cap', async () => {
    const f = recordingFetch(() => pgrst(200, 90));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    expect(await db.getGlobalCap()).toBe(90);
    expect(new URL(f.calls[0].url).pathname).toBe('/rest/v1/rpc/global_daily_cap');
    expect(f.calls[0].init.method).toBe('POST');
  });

  it('P0429 from the trigger -> DbError global_cap; row data in the body is dropped', async () => {
    const f = recordingFetch(() => pgrst(400, { code: 'P0429', message: 'global daily cap reached', details: SECRET_ROW, hint: null }));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    const err = await db.insertEnquiry(ROW).catch((e) => e);
    expect(err).toBeInstanceOf(DbError);
    expect(err).toMatchObject({ kind: 'global_cap', code: 'P0429' });
    expect(JSON.stringify(err)).not.toContain('Asha');
  });

  it('42501 permission denied -> failed (500), code only', async () => {
    const f = recordingFetch(() => pgrst(403, { code: '42501', message: 'permission denied for table enquiries', details: null, hint: 'GRANT ...' }));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    expect(await db.insertEnquiry(ROW).catch((e) => e)).toMatchObject({ kind: 'failed', code: '42501' });
  });

  it('network failure -> unavailable, and the key/row never appear in the error', async () => {
    const f = recordingFetch(() => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error(`connect ECONNREFUSED ${KEY}`), { code: 'ECONNREFUSED' }) });
    });
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    const err = await db.insertEnquiry(ROW).catch((e) => e);
    expect(err).toMatchObject({ kind: 'unavailable' });
    expect(`${err.message} ${err.code} ${err.stack}`).not.toContain(KEY);
    expect(`${err.message} ${err.code}`).not.toContain('Asha');
  });

  it('a hanging request is aborted by the per-call timeout -> unavailable/timeout', async () => {
    const f = recordingFetch((_u, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    const t0 = Date.now();
    const err = await db.insertEnquiry(ROW, { timeoutMs: 300 }).catch((e) => e);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(err).toMatchObject({ kind: 'unavailable', code: 'timeout' });
  });

  it('per-call timeouts are clamped to [250 ms, 5 s]', async () => {
    expect(DB_QUERY_TIMEOUT_MS).toBe(5000);
    const f = recordingFetch((_u, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }));
    const db = createDb({ url: URL_BASE, serviceRoleKey: KEY }, { fetchImpl: f });
    const t0 = Date.now();
    await db.markNotification(ROW.id, 'sent', 1, { timeoutMs: 1 }).catch(() => {});
    const took = Date.now() - t0;
    expect(took).toBeGreaterThanOrEqual(200);
    expect(took).toBeLessThan(2000);
  });

  it('client options: no session persistence, no token refresh, no retries', () => {
    let seen;
    createDb({ url: URL_BASE, serviceRoleKey: KEY }, {
      createClientImpl: (url, key, opts) => { seen = { url, key, opts }; return {}; },
    });
    expect(seen.url).toBe(URL_BASE);
    expect(seen.opts.auth).toMatchObject({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
    expect(seen.opts.db).toMatchObject({ schema: 'public', retry: false });
    expect(typeof seen.opts.global.fetch).toBe('function');
  });
});

describe('timeoutFetch', () => {
  it('always aborts after the global timeout even without a caller signal', async () => {
    const f = timeoutFetch((_u, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }), 100);
    const err = await f('http://127.0.0.1:1/x', {}).catch((e) => e);
    expect(err.name).toBe('TimeoutError');
  });

  it('keeps a caller signal and forbids redirects', async () => {
    let seen;
    const f = timeoutFetch(async (_u, init) => { seen = init; return new Response(null, { status: 204 }); });
    const ac = new AbortController();
    await f('http://127.0.0.1:1/x', { method: 'PATCH', signal: ac.signal });
    expect(seen.redirect).toBe('error');
    expect(seen.method).toBe('PATCH');
    ac.abort();
    expect(seen.signal.aborted).toBe(true);
  });
});
