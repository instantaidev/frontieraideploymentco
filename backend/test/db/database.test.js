// DB integration tests against the local Supabase stack (AC-15c, AC-16, AC-29 to AC-32;
// SR-18, SR-20 to SR-28). Requires `supabase start` + `supabase db reset` (repo root).
//
// The backend's path is exercised exactly as in production: @supabase/supabase-js over the
// Data API with the local service_role key (both the legacy JWT and the sb_secret_ key).
// Keys and the admin DB URL are read at run time from `supabase status -o json`; nothing is
// written down here. The admin connection (pg, a devDependency) is only for fixtures the
// API cannot create (back-dated rows, cap changes) and for catalog checks.
//
// Skips cleanly when the stack is not reachable or the migrations are not applied.
// DB_TESTS=0 skips explicitly. Overrides: SUPABASE_DB_ADMIN_URL, SUPABASE_TEST_API_URL,
// SUPABASE_TEST_SERVICE_ROLE_KEY, SUPABASE_TEST_SECRET_KEY, SUPABASE_TEST_ANON_KEY.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createDb } from '../../src/db.js';
import { buildApp } from '../../src/app.js';
import { verifyGlobalCap } from '../../src/server.js';
import { loadConfig } from '../../src/config.js';
import { testConfig, fakeFetch, captureLogger, validBody, post, TEST_ENV } from '../helpers.js';

const TEST_DOMAIN = 'dbtest.example';
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

async function localStack() {
  if (process.env.DB_TESTS === '0') return { skip: 'DB_TESTS=0' };
  let status = {};
  try {
    const { stdout } = await promisify(execFile)('supabase', ['status', '-o', 'json'], { cwd: REPO_ROOT, timeout: 30_000 });
    status = JSON.parse(stdout.slice(stdout.indexOf('{')));
  } catch {
    // fall back to explicit env overrides below
  }
  const s = {
    adminUrl: process.env.SUPABASE_DB_ADMIN_URL ?? status.DB_URL,
    api: process.env.SUPABASE_TEST_API_URL ?? status.API_URL,
    serviceJwt: process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? status.SERVICE_ROLE_KEY,
    secretKey: process.env.SUPABASE_TEST_SECRET_KEY ?? status.SECRET_KEY,
    anon: process.env.SUPABASE_TEST_ANON_KEY ?? status.ANON_KEY ?? status.PUBLISHABLE_KEY,
    publishable: status.PUBLISHABLE_KEY,
  };
  if (!s.adminUrl || !s.api || !s.serviceJwt || !s.anon) {
    return { skip: 'local Supabase stack not running or `supabase` CLI unavailable (run `supabase start`)' };
  }
  const c = new pg.Client({ connectionString: s.adminUrl, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    const r = await c.query("select to_regclass('public.enquiries') is not null as ok");
    if (!r.rows[0].ok) return { skip: 'migrations not applied (run `supabase db reset`)' };
  } catch {
    return { skip: 'local Supabase Postgres not reachable (run `supabase start`)' };
  } finally {
    await c.end().catch(() => {});
  }
  return { stack: s };
}

const { skip: skipReason, stack: S } = await localStack();
if (skipReason) {
  // eslint-disable-next-line no-console
  console.warn(`[db tests] SKIPPED: ${skipReason}`);
}

const ipHash = () => randomBytes(32).toString('hex');
const testEmail = () => `t-${randomUUID().slice(0, 8)}@${TEST_DOMAIN}`;

/** Raw Data API call with a given key (JWT keys also go in Authorization, like supabase-js). */
const rest = (key, path, { method = 'GET', body, headers = {} } = {}) =>
  fetch(`${S.api}${path}`, {
    method,
    headers: {
      apikey: key,
      ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** The request must fail with Postgres permission denied and leak no test data. */
async function expectDenied(resPromise, label, codes = ['42501']) {
  const res = await resPromise;
  const text = await res.text();
  expect(res.status, label).toBeGreaterThanOrEqual(400);
  expect(text, label).not.toContain(TEST_DOMAIN);
  expect(codes, `${label}: ${text}`).toContain(JSON.parse(text).code);
}

describe.skipIf(Boolean(skipReason))('local Supabase: public.enquiries via the Data API', () => {
  let admin;
  let originalCap;

  const insertAsAdmin = (receivedAtSql, email = testEmail()) =>
    admin.query(
      `insert into public.enquiries (id, name, email, workflow, ip_hash, received_at) values ($1, 'Old Row', $2, 'w', $3, ${receivedAtSql}) returning id`,
      [randomUUID(), email, ipHash()],
    );
  const rowById = async (id) => (await admin.query('select * from public.enquiries where id = $1', [id])).rows[0];
  const recentCount = async () =>
    Number((await admin.query("select count(*) from public.enquiries where received_at > now() - interval '24 hours'")).rows[0].count);
  const setCap = (n) => admin.query('update public.settings set global_daily_cap = $1', [n]);
  const newRow = (overrides = {}) => ({ id: randomUUID(), name: 'DB Test', email: testEmail(), company: null, workflow: 'db test workflow', ipHash: ipHash(), ...overrides });
  const serviceDb = (key = S.serviceJwt) => createDb({ url: S.api, serviceRoleKey: key });

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: S.adminUrl });
    await admin.connect();
    originalCap = Number((await admin.query('select global_daily_cap from public.settings')).rows[0].global_daily_cap);
  });

  afterAll(async () => {
    if (admin) {
      await setCap(originalCap ?? 90).catch(() => {});
      await admin.query('delete from public.enquiries where email like $1', [`%@${TEST_DOMAIN}`]).catch(() => {});
      await admin.end().catch(() => {});
    }
  });

  describe('config: the local keys are accepted by the backend config outside production', () => {
    it.each([['legacy service_role JWT', 'serviceJwt'], ['sb_secret_ key', 'secretKey']])('%s', (_d, k) => {
      if (!S[k]) return;
      const c = loadConfig({ ...TEST_ENV, NODE_ENV: 'development', SUPABASE_URL: S.api, SUPABASE_SERVICE_ROLE_KEY: S[k] });
      expect(c.supabase.url).toBe(new URL(S.api).origin);
      // ...and refused in production (local http URL; the demo JWT issuer).
      expect(() => loadConfig({ ...TEST_ENV, NODE_ENV: 'production', SUPABASE_URL: S.api, SUPABASE_SERVICE_ROLE_KEY: S[k] })).toThrow();
    });
  });

  describe('AC-29 / AC-30 catalog: exact privileges', () => {
    const OUR_TABLES = ['public.enquiries', 'public.settings'];
    const OUR_FUNCTIONS = ['global_daily_cap', 'enforce_global_daily_cap', 'purge_expired_enquiries', 'guard_enquiry_status_update'];

    const columnPrivs = async (role, priv) => (await admin.query(
      `select c.relname || '.' || a.attname as col from pg_attribute a join pg_class c on c.oid = a.attrelid
        where c.oid = any($2::regclass[]) and a.attnum > 0 and not a.attisdropped
          and has_column_privilege($1, c.oid, a.attnum, $3) order by 1`,
      [role, OUR_TABLES, priv],
    )).rows.map((r) => r.col);

    const execPrivs = async (role) => (await admin.query(
      "select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($2::text[]) and has_function_privilege($1, p.oid, 'EXECUTE') order by 1",
      [role, OUR_FUNCTIONS],
    )).rows.map((r) => r.proname);

    it('the old enquiry_writer role is gone', async () => {
      const { rows } = await admin.query("select count(*)::int as n from pg_roles where rolname = 'enquiry_writer'");
      expect(rows[0].n).toBe(0);
    });

    it('RLS enabled and forced on both tables, with no policies at all', async () => {
      const { rows: t } = await admin.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where oid = any($1::regclass[]) order by 1", [OUR_TABLES]);
      for (const r of t) expect(r, r.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
      const { rows } = await admin.query("select count(*)::int as n from pg_policies where schemaname = 'public' and tablename in ('enquiries', 'settings')");
      expect(rows[0].n).toBe(0);
    });

    it('service_role bypasses RLS by attribute: its column grants are the real boundary', async () => {
      const { rows: [r] } = await admin.query("select rolbypassrls from pg_roles where rolname = 'service_role'");
      expect(r.rolbypassrls).toBe(true);
    });

    it('service_role: INSERT 6 columns, UPDATE 3 columns, SELECT id only, EXECUTE global_daily_cap only', async () => {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        for (const tbl of OUR_TABLES) {
          const { rows } = await admin.query('select has_table_privilege($1, $2, $3) as p', ['service_role', tbl, priv]);
          expect(rows[0].p, `table-level ${priv} ${tbl}`).toBe(false);
        }
      }
      expect(await columnPrivs('service_role', 'INSERT')).toEqual(
        ['company', 'email', 'id', 'ip_hash', 'name', 'workflow'].map((c) => `enquiries.${c}`),
      );
      expect(await columnPrivs('service_role', 'UPDATE')).toEqual(
        ['notification_attempts', 'notification_status', 'notified_at'].map((c) => `enquiries.${c}`),
      );
      expect(await columnPrivs('service_role', 'SELECT')).toEqual(['enquiries.id']);
      expect(await columnPrivs('service_role', 'REFERENCES')).toEqual([]);
      expect(await execPrivs('service_role')).toEqual(['global_daily_cap']);
    });

    it.each(['anon', 'authenticated'])('%s has no privilege on our tables, columns or functions', async (role) => {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        for (const tbl of OUR_TABLES) {
          const { rows } = await admin.query('select has_table_privilege($1, $2, $3) as p', [role, tbl, priv]);
          expect(rows[0].p, `${role} ${priv} ${tbl}`).toBe(false);
        }
      }
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) expect(await columnPrivs(role, priv), `${role} column ${priv}`).toEqual([]);
      expect(await execPrivs(role)).toEqual([]);
    });

    it('PUBLIC has no ACL entry on our tables, columns or functions', async () => {
      const { rows } = await admin.query(
        `select count(*)::int as n from (
           select (aclexplode(coalesce(relacl, acldefault('r', relowner)))).grantee from pg_class where oid = any($1::regclass[])
           union all
           select (aclexplode(attacl)).grantee from pg_attribute where attrelid = any($1::regclass[]) and attacl is not null
           union all
           select (aclexplode(coalesce(proacl, acldefault('f', proowner)))).grantee from pg_proc
             where pronamespace = 'public'::regnamespace and proname = any($2::text[])
         ) a where grantee = 0`,
        [OUR_TABLES, OUR_FUNCTIONS],
      );
      expect(rows[0].n).toBe(0);
    });

    it('the cap trigger bounds its advisory-lock wait (lock_timeout 2s)', async () => {
      const { rows: [r] } = await admin.query("select proconfig from pg_proc where oid = 'public.enforce_global_daily_cap'::regproc");
      expect(r.proconfig).toEqual(expect.arrayContaining(['lock_timeout=2s', 'search_path=""']));
    });

    it('no migration contains a password or an API key', async () => {
      const { rows } = await admin.query(
        "select count(*)::int as n from supabase_migrations.schema_migrations where array_to_string(statements, ' ') ~* 'password\\s+''|encrypted\\s+password|eyJhbGci|sb_secret_'",
      );
      expect(rows[0].n).toBe(0);
    });
  });

  describe('AC-16 / AC-30 what the backend (service_role) CAN do via supabase-js', () => {
    it.each([['legacy service_role JWT', 'serviceJwt'], ['sb_secret_ key', 'secretKey']])(
      '%s: insert, mark sent/failed by id, read the cap', async (_d, k) => {
        if (!S[k]) return;
        const db = serviceDb(S[k]);
        const a = newRow({ company: 'Co' });
        await db.insertEnquiry(a);
        await db.markNotification(a.id, 'failed', 2);
        expect(await rowById(a.id)).toMatchObject({ name: 'DB Test', company: 'Co', notification_status: 'failed', notification_attempts: 2, notified_at: null });
        const b = newRow();
        await db.insertEnquiry(b);
        await db.markNotification(b.id, 'sent', 1);
        const rb = await rowById(b.id);
        expect(rb).toMatchObject({ notification_status: 'sent', notification_attempts: 1 });
        expect(rb.notified_at).toBeInstanceOf(Date);
        expect(Math.abs(Date.now() - rb.received_at.getTime())).toBeLessThan(60_000);
        expect(await db.getGlobalCap()).toBe(originalCap);
        await db.close();
      },
    );
  });

  describe('AC-30 / SR-27 what service_role CANNOT do via the Data API', () => {
    const key = () => S.serviceJwt;
    let id;
    beforeAll(async () => {
      const r = newRow();
      id = r.id;
      await serviceDb().insertEnquiry(r);
    });

    it.each(['*', 'name', 'email', 'company', 'workflow', 'ip_hash', 'received_at', 'id,email'])(
      'GET enquiries?select=%s -> 42501', async (cols) => {
        await expectDenied(rest(key(), `/rest/v1/enquiries?select=${cols}&id=eq.${id}`), `select ${cols}`);
      },
    );

    it('select=id works (needed by update-by-id) and returns only ids', async () => {
      const res = await rest(key(), `/rest/v1/enquiries?select=id&id=eq.${id}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([{ id }]);
    });

    it('insert with return=representation (read-back of PII) -> 42501, nothing stored', async () => {
      const r = newRow();
      await expectDenied(rest(key(), '/rest/v1/enquiries', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: { id: r.id, name: r.name, email: r.email, workflow: r.workflow, ip_hash: r.ipHash },
      }), 'insert returning');
      expect(await rowById(r.id)).toBeUndefined();
    });

    it.each([
      ['received_at', { received_at: '2036-01-01T00:00:00Z' }],
      ['notification_status', { notification_status: 'sent' }],
      ['notification_attempts', { notification_attempts: 1 }],
      ['notified_at', { notified_at: '2026-01-01T00:00:00Z' }],
    ])('insert setting %s -> 42501', async (_d, extra) => {
      const r = newRow();
      await expectDenied(rest(key(), '/rest/v1/enquiries', {
        method: 'POST',
        body: { id: r.id, name: r.name, email: r.email, workflow: r.workflow, ip_hash: r.ipHash, ...extra },
      }), `insert ${_d}`);
      expect(await rowById(r.id)).toBeUndefined();
    });

    it.each([
      ['name', { name: 'x' }],
      ['email', { email: `x@${TEST_DOMAIN}` }],
      ['workflow', { workflow: 'x' }],
      ['received_at', { received_at: '2036-01-01T00:00:00Z' }],
    ])('update %s -> 42501', async (_d, patch) => {
      await expectDenied(rest(key(), `/rest/v1/enquiries?id=eq.${id}`, { method: 'PATCH', body: patch }), `update ${_d}`);
      expect((await rowById(id)).name).toBe('DB Test');
    });

    it('update returning email (Prefer: return=representation) -> 42501', async () => {
      await expectDenied(rest(key(), `/rest/v1/enquiries?id=eq.${id}&select=email`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { notification_status: 'sent' },
      }), 'update returning');
    });

    it('filtering an update on a PII column (to probe values) -> 42501', async () => {
      await expectDenied(rest(key(), `/rest/v1/enquiries?email=like.*${TEST_DOMAIN}`, {
        method: 'PATCH', body: { notification_status: 'failed' },
      }), 'update where email');
    });

    it('delete -> 42501 and the row stays', async () => {
      await expectDenied(rest(key(), `/rest/v1/enquiries?id=eq.${id}`, { method: 'DELETE' }), 'delete by id');
      await expectDenied(rest(key(), '/rest/v1/enquiries?id=not.is.null', { method: 'DELETE' }), 'delete all');
      expect(await rowById(id)).toBeDefined();
    });

    it('guard trigger: status may only become sent/failed', async () => {
      await expectDenied(rest(key(), `/rest/v1/enquiries?id=eq.${id}`, { method: 'PATCH', body: { notification_status: 'pending' } }), 'set pending');
    });

    it('guard trigger: rows older than one hour cannot be updated', async () => {
      const { rows: [old] } = await insertAsAdmin("now() - interval '2 hours'");
      await expectDenied(rest(key(), `/rest/v1/enquiries?id=eq.${old.id}`, { method: 'PATCH', body: { notification_status: 'failed' } }), 'old row');
      expect((await rowById(old.id)).notification_status).toBe('pending');
    });

    it('settings: no read, no write', async () => {
      await expectDenied(rest(key(), '/rest/v1/settings?select=*'), 'read settings');
      await expectDenied(rest(key(), '/rest/v1/settings?id=eq.true', { method: 'PATCH', body: { global_daily_cap: 100000 } }), 'patch settings');
      const { rows: [s] } = await admin.query('select global_daily_cap from public.settings');
      expect(Number(s.global_daily_cap)).toBe(originalCap);
    });

    it('cannot run the purge or call the trigger functions over RPC', async () => {
      await expectDenied(rest(key(), '/rest/v1/rpc/purge_expired_enquiries', { method: 'POST', body: {} }), 'purge');
      for (const fn of ['enforce_global_daily_cap', 'guard_enquiry_status_update']) {
        // Trigger functions are not exposed by PostgREST (PGRST202); EXECUTE is revoked anyway.
        await expectDenied(rest(key(), `/rest/v1/rpc/${fn}`, { method: 'POST', body: {} }), fn, ['PGRST202', '42501']);
      }
    });
  });

  describe('AC-29 anon / publishable key: no access at all', () => {
    const keys = () => [['anon', S.anon], ['publishable', S.publishable]].filter(([, k]) => k);

    it.for(['enquiries', 'settings'])('GET /rest/v1/%s -> 42501', async (tbl) => {
      for (const [name, k] of keys()) await expectDenied(rest(k, `/rest/v1/${tbl}?select=*`), `${name} ${tbl}`);
    });

    it.for(['global_daily_cap', 'purge_expired_enquiries'])('POST /rest/v1/rpc/%s -> 42501', async (fn) => {
      for (const [name, k] of keys()) await expectDenied(rest(k, `/rest/v1/rpc/${fn}`, { method: 'POST', body: {} }), `${name} ${fn}`);
    });

    it('insert / update / delete -> 42501 and nothing changes', async () => {
      const r = newRow();
      for (const [name, k] of keys()) {
        await expectDenied(rest(k, '/rest/v1/enquiries', {
          method: 'POST', body: { id: r.id, name: 'n', email: r.email, workflow: 'w', ip_hash: r.ipHash },
        }), `${name} insert`);
        await expectDenied(rest(k, '/rest/v1/enquiries?id=not.is.null', { method: 'PATCH', body: { notification_status: 'sent' } }), `${name} update`);
        await expectDenied(rest(k, '/rest/v1/enquiries?id=not.is.null', { method: 'DELETE' }), `${name} delete`);
        await expectDenied(rest(k, '/rest/v1/settings?global_daily_cap=gt.0', { method: 'PATCH', body: { global_daily_cap: 100000 } }), `${name} settings`);
      }
      expect(await rowById(r.id)).toBeUndefined();
      const { rows: [cap] } = await admin.query('select global_daily_cap from public.settings');
      expect(Number(cap.global_daily_cap)).not.toBe(100000);
    });

    it('GraphQL introspection exposes no enquiries type', async () => {
      const res = await rest(S.anon, '/graphql/v1', { method: 'POST', body: { query: '{ __schema { types { name } } }' } });
      const text = await res.text();
      expect(text.toLowerCase()).not.toContain('enquir');
      const parsed = JSON.parse(text);
      if (parsed.data) expect(parsed.data.__schema.types.length).toBeGreaterThan(0);
      else expect(parsed.errors?.length).toBeGreaterThan(0);
    });
  });

  describe('AC-16 / SR-20 CHECK constraints (as postgres, bypassing grants)', () => {
    it.each([
      ['name too long', { name: 'n'.repeat(101) }],
      ['empty name', { name: '' }],
      ['name with newline', { name: 'a\nb' }],
      ['name with bidi', { name: `a${String.fromCodePoint(0x202e)}b` }],
      ['bad email', { email: 'Name <a@b.co>' }],
      ['email list', { email: 'a@b.co,c@d.co' }],
      ['company too long', { company: 'c'.repeat(201) }],
      ['empty company', { company: '' }],
      ['workflow too long', { workflow: 'w'.repeat(5001) }],
      ['workflow control char', { workflow: 'a\u0007b' }],
      ['bad ip_hash', { ip_hash: '203.0.113.9' }],
      ['bad status', { notification_status: 'queued' }],
    ])('%s -> 23514', async (_d, o) => {
      const v = { name: 'n', email: `ok@${TEST_DOMAIN}`, company: null, workflow: 'w', ip_hash: ipHash(), notification_status: 'pending', ...o };
      const err = await admin.query(
        'insert into public.enquiries (id, name, email, company, workflow, ip_hash, notification_status) values ($1,$2,$3,$4,$5,$6,$7)',
        [randomUUID(), v.name, v.email, v.company, v.workflow, v.ip_hash, v.notification_status],
      ).catch((e) => e);
      expect(err?.code).toBe('23514');
    });

    it('a CHECK violation via the Data API maps to a generic failure (500), not 503', async () => {
      const err = await serviceDb().insertEnquiry(newRow({ ipHash: 'not-hex' })).catch((e) => e);
      expect(err).toMatchObject({ kind: 'failed', code: '23514' });
      expect(JSON.stringify(err)).not.toContain(TEST_DOMAIN);
    });

    it('a valid row with tabs/newlines in workflow is accepted', async () => {
      await serviceDb().insertEnquiry(newRow({ name: 'José', email: `o'brien+x@${TEST_DOMAIN}`, workflow: 'line1\r\n\tline2' }));
    });
  });

  describe('AC-15(c) / SR-18 global daily cap trigger via the Data API', () => {
    it('with cap N, the (N+1)-th insert in 24 h fails with P0429; the app returns 429 rate_limited_global', async () => {
      // A 2-hour-old row (outside the old 1-hour RLS window) must count towards the cap too.
      await insertAsAdmin("now() - interval '2 hours'");
      const n = await recentCount();
      await setCap(n + 1);
      try {
        const db = serviceDb();
        await db.insertEnquiry(newRow()); // row n+1: accepted
        const err = await db.insertEnquiry(newRow()).catch((e) => e);
        expect(err).toMatchObject({ kind: 'global_cap', code: 'P0429' });

        const config = testConfig({ GLOBAL_DAILY_CAP: String(n + 1) });
        const logger = captureLogger();
        const fetchImpl = fakeFetch();
        const app = buildApp({ config, db, fetchImpl, logger, sleep: async () => {}, honeypotDelayMs: () => 0 });
        try {
          const res = await post(app, validBody({ email: testEmail() }));
          expect(res.statusCode).toBe(429);
          expect(res.json()).toEqual({ error: 'rate_limited' });
          expect(res.headers['retry-after']).toBe('3600');
          expect(logger.entries().at(-1)).toMatchObject({ outcome: 'rate_limited_global', dbCode: 'P0429' });
          expect(fetchImpl.calls.filter((c) => c.url.includes('resend'))).toHaveLength(0);
          await expect(verifyGlobalCap(config, db)).resolves.toBe(n + 1);
          await expect(verifyGlobalCap(testConfig({ GLOBAL_DAILY_CAP: String(n + 50) }), db)).rejects.toThrow();
        } finally {
          await app.close();
        }
        expect(await recentCount()).toBe(n + 1);
      } finally {
        await setCap(originalCap);
      }
    });

    it('rows older than 24 h do not count', async () => {
      const n = await recentCount();
      await insertAsAdmin("now() - interval '25 hours'");
      expect(await recentCount()).toBe(n);
    });
  });

  describe('AC-16 end to end through the API with the real database', () => {
    it('201, row stored as pending->sent, received_at from the DB, ip_hash only', async () => {
      const db = serviceDb(S.secretKey ?? S.serviceJwt);
      const app = buildApp({ config: testConfig(), db, fetchImpl: fakeFetch(), logger: captureLogger(), sleep: async () => {}, honeypotDelayMs: () => 0 });
      const email = testEmail();
      try {
        const res = await post(app, validBody({ email, company: '' }));
        expect(res.statusCode).toBe(201);
        const { id } = res.json();
        const r = await rowById(id);
        expect(r).toMatchObject({ name: 'Asha Rao', email, company: null, notification_status: 'sent', notification_attempts: 1 });
        expect(r.ip_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(JSON.stringify(r)).not.toContain('203.0.113.9');
        expect(r.notified_at).toBeInstanceOf(Date);
        expect(Object.keys(r).sort()).toEqual(['company', 'email', 'id', 'ip_hash', 'name', 'notification_attempts', 'notification_status', 'notified_at', 'received_at', 'workflow']);
      } finally {
        await app.close();
      }
    });

    it('Supabase unreachable -> 503 unavailable, nothing sent', async () => {
      const db = createDb({ url: 'http://127.0.0.1:1', serviceRoleKey: S.serviceJwt });
      const fetchImpl = fakeFetch();
      const logger = captureLogger();
      const app = buildApp({ config: testConfig(), db, fetchImpl, logger, sleep: async () => {}, honeypotDelayMs: () => 0 });
      try {
        const res = await post(app, validBody({ email: testEmail() }));
        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({ error: 'unavailable' });
        expect(fetchImpl.calls.filter((c) => c.url.includes('resend'))).toHaveLength(0);
        expect(logger.text()).not.toContain(S.serviceJwt);
      } finally {
        await app.close();
      }
    });
  });

  describe('AC-32 / SR-28 retention', () => {
    it('purge deletes a 13-month-old row and keeps an 11-month-old row', async () => {
      const { rows: [old] } = await insertAsAdmin("now() - interval '13 months'");
      const { rows: [kept] } = await insertAsAdmin("now() - interval '11 months'");
      const { rows: [r] } = await admin.query('select public.purge_expired_enquiries() as n');
      expect(r.n).toBeGreaterThanOrEqual(1);
      const left = await admin.query('select id from public.enquiries where id = any($1::uuid[])', [[old.id, kept.id]]);
      expect(left.rows.map((x) => x.id)).toEqual([kept.id]);
    });

    it('a daily pg_cron job runs the purge', async () => {
      const { rows } = await admin.query("select jobid, schedule, command, active, username from cron.job where jobname = 'enquiries-retention'");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ schedule: '17 3 * * *', command: 'select public.purge_expired_enquiries()', active: true, username: 'postgres' });
    });

    it('the job actually runs under pg_cron and is recorded in cron.job_run_details', async () => {
      const { rows: [job] } = await admin.query("select jobid from cron.job where jobname = 'enquiries-retention'");
      const { rows: [old] } = await insertAsAdmin("now() - interval '13 months'");
      const started = new Date();
      await admin.query("select cron.alter_job($1, schedule := '1 seconds')", [job.jobid]);
      try {
        let run;
        for (let i = 0; i < 40 && !run; i += 1) {
          await new Promise((r) => setTimeout(r, 500));
          const { rows } = await admin.query(
            "select status from cron.job_run_details where jobid = $1 and start_time >= $2 and status in ('succeeded','failed') order by start_time desc limit 1",
            [job.jobid, started],
          );
          run = rows[0];
        }
        expect(run?.status).toBe('succeeded');
        expect(await rowById(old.id)).toBeUndefined();
      } finally {
        await admin.query("select cron.alter_job($1, schedule := '17 3 * * *')", [job.jobid]);
      }
    }, 30_000);
  });
});
