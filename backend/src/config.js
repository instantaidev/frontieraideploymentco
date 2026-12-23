// Configuration from environment variables only (SR-49). Secrets come from Secret Manager
// mounted as env vars (AC-21). loadConfig() throws ConfigError listing the *names* of the
// offending variables (never their values); server.js logs the names and exits non-zero.

import { parseEmail } from './validation.js';

export const PROD_ORIGINS = Object.freeze(['https://frontierdeploy.co', 'https://www.frontierdeploy.co']);
// Non-production only: Vite dev server (5173), `vite preview` (4173), see QA B-4, and the
// local Docker Compose gateway (8080) that serves the site and routes /api to the backend.
export const DEV_ORIGINS = Object.freeze(['http://localhost:5173', 'http://localhost:4173', 'http://localhost:8080']);

// Any secret containing one of these markers is a placeholder (e.g. copied from
// .env.example) and is refused in production.
export const DUMMY_MARKERS = Object.freeze(['dummy', 'changeme', 'example', 'placeholder']);

export class ConfigError extends Error {
  constructor(names) {
    super(`Invalid configuration: ${names.join(', ')}`);
    this.name = 'ConfigError';
    this.names = names;
  }
}

const isDummy = (v) => DUMMY_MARKERS.some((m) => v.toLowerCase().includes(m));

function parsePositiveInt(raw, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (typeof raw !== 'string' || !/^[0-9]{1,9}$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

// Hosts that may use plain http, outside production only: the local Supabase stack
// (`supabase start`) seen from the host or from a container.
export const DEV_HTTP_HOSTS = Object.freeze(['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal']);
// The Supabase CLI's local stack signs its well-known demo JWTs with this issuer.
const LOCAL_DEMO_JWT_ISSUER = 'supabase-demo';

/**
 * SUPABASE_URL: the project's API base URL (https://<ref>.supabase.co). Returns the
 * normalised origin or null. No credentials, path, query or fragment are allowed, so the
 * value cannot smuggle anything into the requests supabase-js builds.
 */
export function parseSupabaseUrl(raw, { production }) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'https:') {
    if (production && DEV_HTTP_HOSTS.includes(host)) return null;
    return u.origin;
  }
  if (u.protocol === 'http:' && !production && DEV_HTTP_HOSTS.includes(host)) return u.origin;
  return null;
}

function decodeJwtPayload(token) {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/**
 * SUPABASE_SERVICE_ROLE_KEY: either the new secret key format (`sb_secret_...`) or the legacy
 * JWT whose `role` claim is `service_role`. Publishable/anon keys are refused (they could
 * not write anyway, and would hide a misconfiguration). In production the Supabase CLI's
 * local demo JWT is refused too. The signature is not checked here; Supabase checks it.
 */
export function isValidServiceKey(key, { production }) {
  if (key.startsWith('sb_secret_')) return /^sb_secret_[A-Za-z0-9_-]{16,}$/.test(key);
  const payload = decodeJwtPayload(key);
  if (!payload || payload.role !== 'service_role') return false;
  if (production && payload.iss === LOCAL_DEMO_JWT_ISSUER) return false;
  return true;
}

export const SMTP_DEFAULT_HOST = 'smtp.gmail.com';
export const SMTP_DEFAULT_PORT = 465;
// 465 = implicit TLS (default), 587 = STARTTLS (TLS required). Anything else is plain SMTP,
// which only a local host outside production may use (Supabase Mailpit on 54325).
const SMTP_TLS_PORTS = Object.freeze({ 465: 'implicit', 587: 'starttls' });
const HOSTNAME_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
// Google shows app passwords as four groups of four letters; the spaces are not part of it.
const GROUPED_APP_PASSWORD_RE = /^[a-z]{4}( [a-z]{4}){3}$/;
const LOCAL_SMTP_HOSTS = Object.freeze(['127.0.0.1', 'localhost', 'host.docker.internal']);

/**
 * SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD. Returns
 * { host, port, mode, user, password } and pushes offending names onto `bad`.
 * Production: TLS only (465 or 587), a public hostname, SMTP_USER on frontierdeploy.co and a
 * real (non-placeholder) SMTP_PASSWORD. Development: plain SMTP without auth is allowed to a
 * local host only (Mailpit).
 */
export function parseSmtp(env, { production, bad, isDummy: dummy }) {
  const str = (k) => (typeof env[k] === 'string' ? env[k].trim() : '');
  const host = (str('SMTP_HOST') || SMTP_DEFAULT_HOST).toLowerCase();
  const local = LOCAL_SMTP_HOSTS.includes(host) || host.endsWith('.localhost');
  if (!HOSTNAME_RE.test(host) || (production && (local || IPV4_RE.test(host))) || (!production && IPV4_RE.test(host) && !local)) {
    bad.push('SMTP_HOST');
  }

  let port = SMTP_DEFAULT_PORT;
  if (str('SMTP_PORT')) {
    port = parsePositiveInt(str('SMTP_PORT'), { max: 65535 });
    if (port === null) bad.push('SMTP_PORT');
  }
  let mode = SMTP_TLS_PORTS[port];
  if (!mode) {
    if (port !== null && (production || !local)) bad.push('SMTP_PORT');
    mode = 'plain';
  }

  const userRaw = str('SMTP_USER');
  const user = userRaw ? parseEmail(userRaw) : null;
  if (userRaw && !user) bad.push('SMTP_USER');
  if (production && (!user || !/@frontierdeploy\.co$/.test(user))) bad.push('SMTP_USER');

  // The raw value is never echoed: only the variable name ends up in ConfigError.
  let password = typeof env.SMTP_PASSWORD === 'string' ? env.SMTP_PASSWORD.trim() : '';
  if (GROUPED_APP_PASSWORD_RE.test(password)) password = password.replace(/ /g, '');
  if (production) {
    if (!password || dummy(password) || password.length < 16) bad.push('SMTP_PASSWORD');
  } else if (mode !== 'plain' && (!user || !password)) {
    // A TLS relay (Gmail) always needs credentials; only local Mailpit works without.
    if (!user) bad.push('SMTP_USER');
    if (!password) bad.push('SMTP_PASSWORD');
  } else if (password && !user) {
    bad.push('SMTP_USER');
  }

  return Object.freeze({ host, port, mode, user: user ?? undefined, password: password || undefined });
}

/**
 * @param {Record<string, string|undefined>} env
 */
export function loadConfig(env = process.env) {
  const bad = [];
  const production = env.NODE_ENV === 'production';
  const str = (k) => (typeof env[k] === 'string' ? env[k].trim() : '');

  const secret = (k) => {
    const v = str(k);
    if (!v) bad.push(k);
    else if (production && isDummy(v)) bad.push(k);
    return v;
  };

  // --- HTTP
  let port = 8080;
  if (str('PORT')) {
    port = parsePositiveInt(str('PORT'), { max: 65535 });
    if (port === null) bad.push('PORT');
  }

  // --- Secrets (AC-21)
  // Supabase (D-1 revised): HTTPS Data API with the service_role key, never a DB password.
  const supabaseUrlRaw = str('SUPABASE_URL');
  const supabaseUrl = supabaseUrlRaw ? parseSupabaseUrl(supabaseUrlRaw, { production }) : null;
  if (!supabaseUrl || (production && isDummy(supabaseUrlRaw))) bad.push('SUPABASE_URL');

  const supabaseKey = secret('SUPABASE_SERVICE_ROLE_KEY');
  if (supabaseKey && !isValidServiceKey(supabaseKey, { production }) && !bad.includes('SUPABASE_SERVICE_ROLE_KEY')) {
    bad.push('SUPABASE_SERVICE_ROLE_KEY');
  }

  const ipHashKey = secret('IP_HASH_KEY');
  if (ipHashKey && ipHashKey.length < 32 && !bad.includes('IP_HASH_KEY')) bad.push('IP_HASH_KEY');

  // --- Notification by SMTP (AC-17, SR-37): Google Workspace / Gmail with an app password.
  const smtp = parseSmtp(env, { production, bad, isDummy });
  const notifyTo = parseEmail(str('NOTIFY_TO') || 'agent@frontierdeploy.co');
  if (!notifyTo) bad.push('NOTIFY_TO');
  // Gmail only sends as the authenticated account or one of its verified aliases.
  const notifyFrom = parseEmail(str('NOTIFY_FROM') || smtp.user || '');
  if (!notifyFrom) bad.push('NOTIFY_FROM');
  else if (production && !/@([a-z0-9-]+\.)*frontierdeploy\.co$/.test(notifyFrom)) bad.push('NOTIFY_FROM');

  // --- Global daily cap (AC-15c): required everywhere, verified against the DB in production.
  const globalDailyCap = parsePositiveInt(str('GLOBAL_DAILY_CAP'), { max: 1_000_000 });
  if (globalDailyCap === null) bad.push('GLOBAL_DAILY_CAP');

  // --- Client IP (SR-15)
  let xffHopFromRight = 2;
  if (str('XFF_CLIENT_HOP_FROM_RIGHT')) {
    xffHopFromRight = parsePositiveInt(str('XFF_CLIENT_HOP_FROM_RIGHT'), { max: 10 });
    if (xffHopFromRight === null) bad.push('XFF_CLIENT_HOP_FROM_RIGHT');
  }

  // --- Origins are fixed in production (SR-2).
  const allowedOrigins = production ? [...PROD_ORIGINS] : [...PROD_ORIGINS, ...DEV_ORIGINS];
  for (const o of allowedOrigins) {
    if (production && (!o.startsWith('https://') || o.includes('localhost'))) bad.push('ALLOWED_ORIGINS');
  }

  const appVersion = /^[0-9a-f]{7,40}$/.test(str('APP_VERSION')) ? str('APP_VERSION') : undefined;

  if (bad.length > 0) throw new ConfigError([...new Set(bad)]);

  return Object.freeze({
    production,
    nodeEnv: production ? 'production' : (env.NODE_ENV === 'test' ? 'test' : 'development'),
    port,
    supabase: Object.freeze({ url: supabaseUrl, serviceRoleKey: supabaseKey }),
    smtp,
    ipHashKey,
    notifyTo,
    notifyFrom,
    globalDailyCap,
    xffHopFromRight,
    allowedOrigins: Object.freeze(allowedOrigins),
    appVersion,
  });
}
