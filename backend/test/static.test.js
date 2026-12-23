// Static checks on the source tree: SR-30 (no hand-built SQL), SR-40 (outbound allow-list),
// SR-4 / SR-69 (dependencies), SR-67 / SR-68 (Dockerfile), SR-49 (ignore files), AC-S1.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const srcFiles = readdirSync(join(ROOT, 'src')).filter((f) => f.endsWith('.js'));
const src = Object.fromEntries(srcFiles.map((f) => [f, read(`src/${f}`)]));

describe('SR-30 data access', () => {
  it('no SQL is built in the app: only the supabase-js query builder in db.js', () => {
    for (const [f, text] of Object.entries(src)) {
      expect(text, f).not.toMatch(/query\(\s*`/);
      expect(text, f).not.toMatch(/(insert|update|select|delete)\s[^'\n]*\$\{/i);
      expect(text, f).not.toMatch(/from ['"]pg['"]/);
      if (f !== 'db.js') expect(text, f).not.toMatch(/@supabase\/supabase-js/);
    }
    // Free-form PostgREST filters (which take raw filter strings) are not used.
    expect(src['db.js']).not.toMatch(/\.or\(|\.filter\(|\.textSearch\(/);
  });
  it('db.js never reads rows back: no .select(), only the three allowed operations', () => {
    const code = src['db.js'].replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\.select\(/);
    expect(code).not.toMatch(/\.delete\(|\.upsert\(/);
    expect([...code.matchAll(/\.from\('([a-z_]+)'\)/g)].map((m) => m[1])).toEqual(['enquiries', 'enquiries']);
    expect([...code.matchAll(/\.rpc\('([a-z_]+)'/g)].map((m) => m[1])).toEqual(['global_daily_cap']);
    expect(code).toMatch(/persistSession: false/);
    expect(code).toMatch(/autoRefreshToken: false/);
  });
});

describe('SR-40 outbound allow-list', () => {
  // Every outbound host the service can reach: SUPABASE_URL (via supabase-js) and SMTP_HOST
  // (via nodemailer). Hard-coded host names in src/ must be on this list.
  const ALLOWED_HOSTS = [
    'smtp.gmail.com', // SMTP_HOST default (Google Workspace)
    'frontierdeploy.co', 'www.frontierdeploy.co', // origins, EHLO name, Message-ID domain (not contacted)
    'localhost', '127.0.0.1', 'host.docker.internal', '[::1]', // non-production local stack only
  ];

  it('no hard-coded outbound host outside the allow-list; no direct fetch/DNS/sockets', () => {
    for (const [f, t] of Object.entries(src)) {
      const code = t.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '');
      for (const [, url] of code.matchAll(/['"`](?:https?|smtps?|postgres(?:ql)?):\/\/([^/'"`:]+)/g)) {
        expect(ALLOWED_HOSTS, `${f}: ${url}`).toContain(url);
      }
      for (const [, lit] of code.matchAll(/'([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|co|io|net|org|dev|app|internal))'/g)) {
        expect(ALLOWED_HOSTS, `${f}: ${lit}`).toContain(lit);
      }
      expect(t, f).not.toMatch(/\bfetch\(/);
      expect(t, f).not.toMatch(/node:dns|resolveMx|dns\.lookup|node:tls|node:http\b|node:https/);
      expect(t, f).not.toMatch(/api\.resend\.com|RESEND|Idempotency-Key/i);
    }
    expect(src['config.js']).toContain("SMTP_DEFAULT_HOST = 'smtp.gmail.com'");
    // supabase-js gets a wrapped fetch that never follows redirects and always times out.
    expect(src['db.js']).toMatch(/redirect: 'error'/);
    expect(src['db.js']).toMatch(/AbortSignal\.timeout/);
  });

  it('nodemailer is used only in mailer.js, with TLS verification never disabled', () => {
    for (const [f, t] of Object.entries(src)) {
      if (f !== 'mailer.js') expect(t, f).not.toMatch(/from ['"]nodemailer['"]/);
      expect(t, f).not.toMatch(/rejectUnauthorized:\s*false/);
      expect(t, f).not.toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
      expect(t, f).not.toMatch(/createTestAccount|getTestMessageUrl|ethereal/i);
    }
    expect(src['mailer.js'].match(/createTransport\(/g)).toHaveLength(1);
    expect(src['mailer.js']).toMatch(/rejectUnauthorized: true/);
    expect(src['mailer.js']).toMatch(/disableFileAccess: true/);
    expect(src['mailer.js']).toMatch(/disableUrlAccess: true/);
    expect(src['mailer.js']).toMatch(/logger: false/);
  });
});

describe('SR-4 / SR-69 dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  it('runtime deps are exactly @supabase/supabase-js, fastify and nodemailer, pinned exactly', () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['@supabase/supabase-js', 'fastify', 'nodemailer']);
    for (const v of Object.values(pkg.dependencies)) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
    // pg is a devDependency only (DB test fixtures); it must not ship in the image.
    expect(pkg.dependencies).not.toHaveProperty('pg');
  });
  it('fastify >= 5.3.2 (CVE-2025-32442)', () => {
    const [maj, min, pat] = pkg.dependencies.fastify.replace(/^[^\d]*/, '').split('.').map(Number);
    expect(maj > 5 || (maj === 5 && (min > 3 || (min === 3 && pat >= 2)))).toBe(true);
  });
  it('no forbidden packages anywhere in the lockfile', () => {
    const lock = JSON.parse(read('package-lock.json'));
    const names = Object.keys(lock.packages);
    for (const bad of ['node_modules/resend', 'node_modules/axios', '@fastify/cors', 'node_modules/dotenv', 'pg-native']) {
      expect(names.some((n) => n.includes(bad)), bad).toBe(false);
    }
    expect(lock.lockfileVersion).toBe(3);
  });
  it('engines pins Node 24', () => {
    expect(pkg.engines.node).toBe('>=24 <25');
  });
  it('no CORS or trustProxy in the app', () => {
    expect(src['app.js']).toContain('trustProxy: false');
    const code = src['app.js'].replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/request\.ip\b|@fastify\/cors/);
  });
});

describe('SR-67 / SR-68 Dockerfile', () => {
  const df = read('Dockerfile');
  it('every FROM is pinned by digest; runtime is distroless nodejs24 nonroot', () => {
    const froms = df.split('\n').filter((l) => l.startsWith('FROM '));
    expect(froms.length).toBeGreaterThanOrEqual(2);
    for (const f of froms) expect(f).toMatch(/@sha256:[0-9a-f]{64}/);
    expect(froms.at(-1)).toMatch(/gcr\.io\/distroless\/nodejs24-debian\d+:nonroot@sha256/);
  });
  it('installs with npm ci --ignore-scripts and runs as a non-root UID', () => {
    expect(df).toMatch(/npm ci --omit=dev --ignore-scripts/);
    expect(df).toMatch(/^USER 65532:65532$/m);
    expect(df).toMatch(/NODE_ENV=production/);
    expect(df).not.toMatch(/COPY \. /);
    expect(df).not.toMatch(/COPY .*test/);
    // HTTPS to Supabase uses Node's default trust store; no CA bundle is shipped any more.
    expect(df).not.toMatch(/certs/);
  });
});

describe('SR-49 ignore files', () => {
  it('.gitignore and .dockerignore exclude env files, keys and .npmrc', () => {
    const gi = read('.gitignore');
    const di = read('.dockerignore');
    for (const p of ['.env', '.env.*', '*.pem', '*.key', '.npmrc']) {
      expect(gi.split('\n'), `.gitignore ${p}`).toContain(p);
      expect(di.split('\n'), `.dockerignore ${p}`).toContain(p);
    }
    expect(gi.split('\n')).toContain('!.env.example');
  });
});

describe('AC-S1 independence', () => {
  it('backend source imports nothing from frontend/', () => {
    for (const t of Object.values(src)) expect(t).not.toMatch(/from ['"][^'"]*frontend\//);
  });
});
