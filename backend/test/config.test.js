// AC-15c (GLOBAL_DAILY_CAP), AC-21 / SR-49 (startup checks),
// SR-2 (production origins), SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, SMTP_*, server startup.

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, ConfigError, parseSupabaseUrl, isValidServiceKey } from '../src/config.js';
import { verifyGlobalCap, main } from '../src/server.js';
import { TEST_ENV, fakeDb, captureLogger } from './helpers.js';

// Unsigned JWT-shaped strings with a chosen payload (header.payload.signature). Test-only.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (payload) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.FAKESIGNATURENOTREAL`;
const LEGACY_SERVICE_JWT = fakeJwt({ iss: 'supabase', ref: 'fakeprojectref', role: 'service_role', iat: 1, exp: 2 });
const LEGACY_ANON_JWT = fakeJwt({ iss: 'supabase', ref: 'fakeprojectref', role: 'anon', iat: 1, exp: 2 });
const LOCAL_DEMO_SERVICE_JWT = fakeJwt({ iss: 'supabase-demo', role: 'service_role', exp: 2 });

// Obviously fake production-shaped values (never real secrets).
const PROD_ENV = Object.freeze({
  NODE_ENV: 'production',
  SUPABASE_URL: 'https://fakeprojectref.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_FAKE_TEST_KEY_NOT_REAL_0000',
  SMTP_USER: 'agent@frontierdeploy.co',
  SMTP_PASSWORD: 'fakeappnotrealpw',
  IP_HASH_KEY: 'FAKE_TEST_IP_HASH_KEY_NOT_REAL_0123456789',
  GLOBAL_DAILY_CAP: '90',
});

const names = (env) => {
  try {
    loadConfig(env);
    return [];
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    expect(e.message).not.toMatch(/FAKE|fakeapp|sb_secret|eyJ|supabase\.co|@/); // names only, never values
    return e.names;
  }
};

describe('production startup checks', () => {
  it('a complete production config loads', () => {
    const c = loadConfig(PROD_ENV);
    expect(c.production).toBe(true);
    expect(c.allowedOrigins).toEqual(['https://frontierdeploy.co', 'https://www.frontierdeploy.co']);
    expect(c.supabase).toEqual({ url: 'https://fakeprojectref.supabase.co', serviceRoleKey: PROD_ENV.SUPABASE_SERVICE_ROLE_KEY });
    expect(c.notifyTo).toBe('agent@frontierdeploy.co');
    expect(c.notifyFrom).toBe('agent@frontierdeploy.co'); // defaults to SMTP_USER
    expect(c.smtp).toEqual({ host: 'smtp.gmail.com', port: 465, mode: 'implicit', user: 'agent@frontierdeploy.co', password: 'fakeappnotrealpw' });
    expect(c).not.toHaveProperty('resendApiKey');
    expect(c.port).toBe(8080);
  });

  it.each(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SMTP_USER', 'SMTP_PASSWORD', 'IP_HASH_KEY', 'GLOBAL_DAILY_CAP'])(
    'missing %s -> refuses to start', (k) => {
      expect(names({ ...PROD_ENV, [k]: undefined })).toContain(k);
      expect(names({ ...PROD_ENV, [k]: '   ' })).toContain(k);
    },
  );

  it.each(['0', '-1', '1.5', 'ninety', '', '90abc'])('GLOBAL_DAILY_CAP=%j -> refuses (AC-15c)', (v) => {
    expect(names({ ...PROD_ENV, GLOBAL_DAILY_CAP: v })).toContain('GLOBAL_DAILY_CAP');
    expect(names({ ...TEST_ENV, GLOBAL_DAILY_CAP: v })).toContain('GLOBAL_DAILY_CAP');
  });

  it('every value in .env.example is refused in production (dummy markers)', () => {
    const file = readFileSync(fileURLToPath(new URL('../.env.example', import.meta.url)), 'utf8');
    const env = { NODE_ENV: 'production' };
    for (const line of file.split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) env[m[1]] = m[2];
    }
    env.NODE_ENV = 'production';
    const bad = names(env);
    for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SMTP_PASSWORD', 'IP_HASH_KEY']) expect(bad).toContain(k);
  });

  it('NOTIFY_FROM must be on the frontierdeploy.co domain in production', () => {
    expect(names({ ...PROD_ENV, NOTIFY_FROM: 'x@gmail.com' })).toEqual(['NOTIFY_FROM']);
    expect(names({ ...PROD_ENV, NOTIFY_FROM: 'Name <x@frontierdeploy.co>' })).toEqual(['NOTIFY_FROM']);
  });

  it('IP_HASH_KEY shorter than 32 chars is refused', () => {
    expect(names({ ...PROD_ENV, IP_HASH_KEY: 'short' })).toEqual(['IP_HASH_KEY']);
  });

  it('RESEND_API_KEY is no longer read', () => {
    expect(loadConfig({ ...PROD_ENV, RESEND_API_KEY: 'whatever' })).not.toHaveProperty('resendApiKey');
  });

  it('non-production allows http://localhost:5173 (SR-2)', () => {
    expect(loadConfig(TEST_ENV).allowedOrigins).toContain('http://localhost:5173');
  });

  it('non-production allows the local Compose gateway http://localhost:8080; production does not', () => {
    expect(loadConfig({ ...TEST_ENV, NODE_ENV: 'development' }).allowedOrigins).toContain('http://localhost:8080');
    expect(loadConfig(PROD_ENV).allowedOrigins).toEqual(['https://frontierdeploy.co', 'https://www.frontierdeploy.co']);
  });

  it('PORT, XFF hop and pool size are validated', () => {
    expect(loadConfig({ ...TEST_ENV, PORT: '9090' }).port).toBe(9090);
    expect(names({ ...TEST_ENV, PORT: '99999' })).toEqual(['PORT']);
    expect(names({ ...TEST_ENV, XFF_CLIENT_HOP_FROM_RIGHT: '0' })).toEqual(['XFF_CLIENT_HOP_FROM_RIGHT']);
  });
});

describe('SMTP_* (Gmail / Google Workspace)', () => {
  it('defaults: smtp.gmail.com:465 implicit TLS, NOTIFY_FROM = SMTP_USER, NOTIFY_TO = agent@', () => {
    const c = loadConfig(PROD_ENV);
    expect(c.smtp.host).toBe('smtp.gmail.com');
    expect(c.smtp.port).toBe(465);
    expect(c.smtp.mode).toBe('implicit');
    expect(c.notifyFrom).toBe('agent@frontierdeploy.co');
    expect(c.notifyTo).toBe('agent@frontierdeploy.co');
  });

  it('587 selects STARTTLS (TLS required); a verified alias may be NOTIFY_FROM', () => {
    const c = loadConfig({ ...PROD_ENV, SMTP_PORT: '587', NOTIFY_FROM: 'hello@frontierdeploy.co' });
    expect(c.smtp.mode).toBe('starttls');
    expect(c.notifyFrom).toBe('hello@frontierdeploy.co');
  });

  it('a Google app password shown in four groups is accepted without the spaces', () => {
    expect(loadConfig({ ...PROD_ENV, SMTP_PASSWORD: 'abcd efgh ijkl mnop' }).smtp.password).toBe('abcdefghijklmnop');
  });

  it.each([
    ['SMTP_HOST', 'localhost'], ['SMTP_HOST', '127.0.0.1'], ['SMTP_HOST', 'host.docker.internal'],
    ['SMTP_HOST', '10.0.0.5'], ['SMTP_HOST', 'smtp.gmail.com:465'], ['SMTP_HOST', 'smtp gmail com'],
    ['SMTP_HOST', 'smtp.gmail.com\r\nX: y'], ['SMTP_HOST', 'mail.localhost'],
    ['SMTP_PORT', '25'], ['SMTP_PORT', '54325'], ['SMTP_PORT', '2525'], ['SMTP_PORT', 'abc'], ['SMTP_PORT', '0'],
    ['SMTP_USER', 'agent@gmail.com'], ['SMTP_USER', 'agent@notify.frontierdeploy.co'], ['SMTP_USER', 'agent@frontierdeploy.co.evil.test'],
    ['SMTP_USER', 'not-an-email'], ['SMTP_USER', ''],
    ['SMTP_PASSWORD', ''], ['SMTP_PASSWORD', 'short'], ['SMTP_PASSWORD', 'dummy-gmail-app-password'],
    ['SMTP_PASSWORD', 'changemechangeme'], ['SMTP_PASSWORD', 'placeholder-app-password'], ['SMTP_PASSWORD', 'example example example'],
  ])('production refuses %s=%j', (k, v) => {
    expect(names({ ...PROD_ENV, [k]: v })).toContain(k);
    expect(names({ ...PROD_ENV, [k]: v }).every((n) => n.startsWith('SMTP_') || n === 'NOTIFY_FROM')).toBe(true);
  });

  it.each(['127.0.0.1', 'localhost', 'host.docker.internal'])('development allows plain SMTP without auth to %s (Mailpit)', (host) => {
    const c = loadConfig({ ...TEST_ENV, NODE_ENV: 'development', SMTP_HOST: host, SMTP_PORT: '54325', SMTP_PASSWORD: '' });
    expect(c.smtp).toMatchObject({ host, port: 54325, mode: 'plain', user: 'agent@frontierdeploy.co' });
    expect(c.smtp.password).toBeUndefined();
    expect(c.notifyFrom).toBe('agent@frontierdeploy.co');
  });

  it('development refuses plain SMTP to a remote host and TLS relays without credentials', () => {
    expect(names({ ...TEST_ENV, SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '25' })).toEqual(['SMTP_PORT']);
    expect(names({ ...TEST_ENV, SMTP_HOST: '192.0.2.10', SMTP_PORT: '465' })).toEqual(['SMTP_HOST']);
    expect(names({ ...TEST_ENV, SMTP_PASSWORD: '' })).toEqual(['SMTP_PASSWORD']);
    expect(names({ ...TEST_ENV, SMTP_USER: '', NOTIFY_FROM: 'agent@frontierdeploy.co' })).toEqual(['SMTP_USER']);
  });

  it('NOTIFY_FROM has no default without SMTP_USER', () => {
    expect(names({ ...TEST_ENV, NODE_ENV: 'development', SMTP_HOST: '127.0.0.1', SMTP_PORT: '54325', SMTP_USER: '', SMTP_PASSWORD: '', NOTIFY_FROM: '' }))
      .toEqual(['NOTIFY_FROM']);
  });

  it('config errors never contain the SMTP password or user', () => {
    try {
      loadConfig({ ...PROD_ENV, SMTP_USER: 'x@gmail.com', SMTP_PASSWORD: 'dummyverysecretvalue' });
      throw new Error('should not load');
    } catch (e) {
      expect(e.names.sort()).toEqual(['NOTIFY_FROM', 'SMTP_PASSWORD', 'SMTP_USER']); // NOTIFY_FROM defaults to SMTP_USER
      expect(e.message).not.toMatch(/verysecret|gmail/);
    }
  });
});

describe('SUPABASE_URL', () => {
  it.each([
    ['https://fakeprojectref.supabase.co', 'https://fakeprojectref.supabase.co'],
    ['https://fakeprojectref.supabase.co/', 'https://fakeprojectref.supabase.co'],
    ['https://api.custom-domain.test', 'https://api.custom-domain.test'],
  ])('production accepts %s', (raw, origin) => {
    expect(parseSupabaseUrl(raw, { production: true })).toBe(origin);
    expect(loadConfig({ ...PROD_ENV, SUPABASE_URL: raw }).supabase.url).toBe(origin);
  });

  it.each([
    'http://fakeprojectref.supabase.co',
    'http://127.0.0.1:54321',
    'http://host.docker.internal:54321',
    'https://127.0.0.1:54321',
    'https://localhost:54321',
    'https://user:pw@fakeprojectref.supabase.co',
    'https://fakeprojectref.supabase.co/rest/v1',
    'https://fakeprojectref.supabase.co/?x=1',
    'https://dummy.supabase.co',
    'https://example.supabase.co',
    'postgresql://postgres:pw@db.fakeprojectref.supabase.co:5432/postgres',
    'not a url',
  ])('production refuses %s', (raw) => {
    expect(names({ ...PROD_ENV, SUPABASE_URL: raw })).toEqual(['SUPABASE_URL']);
  });

  it.each(['http://127.0.0.1:54321', 'http://localhost:54321', 'http://host.docker.internal:54321', 'http://[::1]:54321'])(
    'development allows the local stack at %s', (raw) => {
      expect(loadConfig({ ...TEST_ENV, NODE_ENV: 'development', SUPABASE_URL: raw }).supabase.url).toBe(raw);
    },
  );

  it('development still refuses plain http to a remote host', () => {
    expect(names({ ...TEST_ENV, SUPABASE_URL: 'http://fakeprojectref.supabase.co' })).toEqual(['SUPABASE_URL']);
  });
});

describe('SUPABASE_SERVICE_ROLE_KEY', () => {
  it('accepts the new sb_secret_ format and the legacy service_role JWT', () => {
    expect(isValidServiceKey('sb_secret_FAKE_TEST_KEY_NOT_REAL_0000', { production: true })).toBe(true);
    expect(isValidServiceKey(LEGACY_SERVICE_JWT, { production: true })).toBe(true);
    expect(loadConfig({ ...PROD_ENV, SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE_JWT }).supabase.serviceRoleKey).toBe(LEGACY_SERVICE_JWT);
  });

  it.each([
    ['publishable key', 'sb_publishable_FAKE_TEST_KEY_NOT_REAL_0'],
    ['anon JWT', LEGACY_ANON_JWT],
    ['short secret', 'sb_secret_x'],
    ['random string', 'not-a-key'],
    ['JWT with bad payload', 'aaa.bbb.ccc'],
    ['local demo service_role JWT', LOCAL_DEMO_SERVICE_JWT],
  ])('production refuses a %s', (_d, key) => {
    expect(names({ ...PROD_ENV, SUPABASE_SERVICE_ROLE_KEY: key })).toEqual(['SUPABASE_SERVICE_ROLE_KEY']);
  });

  it('the local demo service_role JWT from `supabase status` is fine outside production', () => {
    expect(loadConfig({ ...TEST_ENV, SUPABASE_SERVICE_ROLE_KEY: LOCAL_DEMO_SERVICE_JWT }).supabase.serviceRoleKey).toBe(LOCAL_DEMO_SERVICE_JWT);
    expect(names({ ...TEST_ENV, SUPABASE_SERVICE_ROLE_KEY: LEGACY_ANON_JWT })).toEqual(['SUPABASE_SERVICE_ROLE_KEY']);
  });

  it('a key containing a dummy marker is refused in production', () => {
    expect(names({ ...PROD_ENV, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_dummy_changeme_000000000' })).toEqual(['SUPABASE_SERVICE_ROLE_KEY']);
  });

  it('the old Postgres variables are not read any more', () => {
    const c = loadConfig({ ...TEST_ENV, DATABASE_URL: 'postgresql://x:y@h/db', DB_SSL: 'nonsense' });
    expect(c).not.toHaveProperty('db');
  });
});

describe('AC-15c startup cap check', () => {
  it('matching cap passes; mismatch or DB error refuses', async () => {
    const config = loadConfig(PROD_ENV);
    await expect(verifyGlobalCap(config, fakeDb({ cap: 90 }))).resolves.toBe(90);
    await expect(verifyGlobalCap(config, fakeDb({ cap: 200 }))).rejects.toThrow(/does not match/);
    const broken = { getGlobalCap: async () => { throw new Error('down'); } };
    await expect(verifyGlobalCap(config, broken)).rejects.toThrow();
  });

  it('main() exits 1 with config error names only', async () => {
    const logger = captureLogger();
    const exit = vi.fn();
    const onSpy = vi.spyOn(process, 'on').mockImplementation(() => process);
    try {
      await main({ env: { ...PROD_ENV, SMTP_PASSWORD: 'changeme-sk_live_whatever_1234567890' }, logger, exit });
    } finally {
      onSpy.mockRestore();
    }
    expect(exit).toHaveBeenCalledWith(1);
    const [entry] = logger.entries();
    expect(entry).toMatchObject({ severity: 'CRITICAL', event: 'config_invalid', configErrors: ['SMTP_PASSWORD'] });
    expect(logger.text()).not.toContain('sk_live');
  });

  it('main() in production exits 1 when the DB cap cannot be verified (unreachable DB)', async () => {
    const logger = captureLogger();
    const exit = vi.fn();
    const onSpy = vi.spyOn(process, 'on').mockImplementation(() => process);
    try {
      await main({
        env: { ...PROD_ENV, SUPABASE_URL: 'https://127.0.0.2:1' },
        logger,
        exit,
      });
    } finally {
      onSpy.mockRestore();
    }
    expect(exit).toHaveBeenCalledWith(1);
    expect(logger.entries().at(-1)).toMatchObject({ event: 'startup_failed', errorClass: 'DbError' });
    expect(logger.text()).not.toContain(PROD_ENV.SUPABASE_SERVICE_ROLE_KEY);
  }, 15_000);
});
