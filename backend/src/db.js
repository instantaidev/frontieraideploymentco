// Supabase access over the Data API (PostgREST) with @supabase/supabase-js (AC-16, AC-30).
//
// The backend authenticates with the project's service_role key. In the database that role
// may only INSERT six columns of public.enquiries, UPDATE its three notification columns,
// SELECT its `id` (needed by the update-by-id filter) and EXECUTE public.global_daily_cap()
// (migration 20261219100100). No PII is ever read back: the insert has no .select().
//
// Raw Supabase errors are never logged or returned: callers get { kind, code } only (SR-43).
// error.message / error.details / error.hint can contain row values or stack traces.

import { createClient } from '@supabase/supabase-js';

export const GLOBAL_CAP_SQLSTATE = 'P0429';
export const DB_QUERY_TIMEOUT_MS = 5000;

// SQLSTATEs that mean "the database is not reachable or not serving" (503):
//   08xxx connection exceptions, 53xxx insufficient resources, 57P01-57P05 shutdown /
//   cannot connect now, 57014 statement timeout, 55P03 lock_timeout on the cap advisory lock.
const UNAVAILABLE_SQLSTATE = /^(08|53|57P0[1-5]|57014$|55P03$)/;
// PostgREST's own codes for "cannot reach / use the database": PGRST000-003 (connection,
// pool, schema cache, pool acquisition timeout).
const UNAVAILABLE_PGRST = /^PGRST00[0-3]$/;
const SQLSTATE_RE = /^[0-9A-Z]{5}$/;
const SAFE_CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export class DbError extends Error {
  /** @param {'global_cap'|'unavailable'|'failed'} kind */
  constructor(kind, code) {
    super(`database ${kind}`);
    this.name = 'DbError';
    this.kind = kind;
    this.code = code;
  }
}

/**
 * Map a supabase-js `{ error, status }` result (or a thrown error) to a DbError. Only the
 * code and the HTTP status are looked at; message, details and hint are dropped.
 * @param {{ code?: unknown } | null | undefined} error
 * @param {number} [status] HTTP status; 0 / undefined when the request never got a response
 */
export function classifyDbError(error, status) {
  const raw = typeof error?.code === 'string' ? error.code : '';
  const code = SAFE_CODE_RE.test(raw) ? raw : '';
  if (code === GLOBAL_CAP_SQLSTATE) return new DbError('global_cap', code);
  if (UNAVAILABLE_SQLSTATE.test(code) || UNAVAILABLE_PGRST.test(code)) return new DbError('unavailable', code);
  // No HTTP response at all: network failure, DNS, TLS, or our timeout aborted the request.
  if (!status) {
    const timeout = error?.name === 'AbortError' || error?.name === 'TimeoutError' || /^(AbortError|TimeoutError)\b/.test(String(error?.message ?? ''));
    return new DbError('unavailable', timeout ? 'timeout' : (code || 'network'));
  }
  // A gateway/proxy 5xx without a Postgres SQLSTATE (Supabase API gateway, paused project).
  if (status >= 500 && !SQLSTATE_RE.test(code)) return new DbError('unavailable', code || `http_${status}`);
  // Everything else (42501 permission denied, 23514 check violation, 401 bad key, ...) is a
  // server-side fault from the client's point of view: 500, code logged only.
  return new DbError('failed', code || `http_${status}`);
}

/**
 * fetch for supabase-js: a hard timeout on every request (combined with any per-call
 * signal) and no redirects followed.
 * @param {typeof fetch} baseFetch
 * @param {number} timeoutMs
 */
export function timeoutFetch(baseFetch, timeoutMs = DB_QUERY_TIMEOUT_MS) {
  return (input, init = {}) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return baseFetch(input, { ...init, signal, redirect: 'error' });
  };
}

/**
 * @param {{ url: string, serviceRoleKey: string }} supabaseConfig loadConfig().supabase
 * @param {{ fetchImpl?: typeof fetch, createClientImpl?: typeof createClient }} [opts]
 */
export function createDb(supabaseConfig, opts = {}) {
  const make = opts.createClientImpl ?? createClient;
  const client = make(supabaseConfig.url, supabaseConfig.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { schema: 'public', retry: false },
    global: {
      fetch: timeoutFetch(opts.fetchImpl ?? globalThis.fetch),
      headers: { 'X-Client-Info': 'frontier-ai-deployment-backend' },
    },
  });

  const callSignal = (timeoutMs) =>
    AbortSignal.timeout(Math.max(250, Math.min(DB_QUERY_TIMEOUT_MS, timeoutMs ?? DB_QUERY_TIMEOUT_MS)));

  const check = (res) => {
    if (res.error) throw classifyDbError(res.error, res.status);
    return res;
  };

  const run = async (query) => {
    let res;
    try {
      res = await query;
    } catch (err) {
      // supabase-js normally resolves with { error }; anything thrown is a transport fault.
      throw classifyDbError(err, 0);
    }
    return check(res);
  };

  return {
    async insertEnquiry({ id, name, email, company, workflow, ipHash }, { timeoutMs } = {}) {
      await run(
        client
          .from('enquiries')
          .insert({ id, name, email, company, workflow, ip_hash: ipHash })
          .abortSignal(callSignal(timeoutMs)),
      );
    },
    async markNotification(id, status, attempts, { timeoutMs } = {}) {
      await run(
        client
          .from('enquiries')
          .update({
            notification_status: status,
            notification_attempts: attempts,
            notified_at: status === 'sent' ? new Date().toISOString() : null,
          })
          .eq('id', id)
          .abortSignal(callSignal(timeoutMs)),
      );
    },
    async getGlobalCap() {
      const res = await run(client.rpc('global_daily_cap').abortSignal(callSignal(DB_QUERY_TIMEOUT_MS)));
      return Number(res.data);
    },
    async close() {
      // HTTP only: no pool or socket to close. Realtime is never used; drop channels anyway.
      if (typeof client.removeAllChannels === 'function') await client.removeAllChannels().catch(() => {});
    },
  };
}
