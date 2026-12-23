// Allow-listed structured logging (AC-22, SR-41 to SR-44).
//
// Fastify's own logger is disabled (logger:false, so no request/response logging). Every
// application log line goes through this module, which keeps only known keys and checks
// each value against a strict pattern, so PII cannot reach stdout even by mistake: a field
// that is not on the list, or a value that does not match its pattern, is dropped.
// Output is one JSON object per line, using Cloud Logging's `severity` key.

const SEVERITIES = new Set(['DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL']);

export const OUTCOMES = new Set([
  'accepted', 'spam_honeypot', 'rate_limited', 'rate_limited_global',
  'invalid', 'forbidden_origin', 'unsupported_media_type', 'too_large', 'notify_failed',
  'error', 'not_found', 'method_not_allowed',
]);

const EVENTS = new Set([
  'startup', 'listening', 'shutdown', 'config_invalid', 'startup_failed', 'crash',
  'notify_status_update_failed',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const SQLSTATE_RE = /^[0-9A-Z]{5}$/;
const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ROUTES = new Set(['/api/enquiries', '/api/healthz', 'unmatched']);
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'OTHER']);

const isInt = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;

// key -> validator returning true if the value may be logged.
const FIELDS = {
  severity: (v) => SEVERITIES.has(v),
  event: (v) => EVENTS.has(v),
  outcome: (v) => OUTCOMES.has(v),
  enquiryId: (v) => typeof v === 'string' && UUID_RE.test(v),
  latencyMs: isInt(0, 3_600_000),
  status: isInt(100, 599),
  xffCount: isInt(0, 1000),
  method: (v) => METHODS.has(v),
  route: (v) => ROUTES.has(v),
  dbCode: (v) => typeof v === 'string' && (SQLSTATE_RE.test(v) || CODE_RE.test(v)),
  providerStatus: isInt(0, 599),
  providerError: (v) => typeof v === 'string' && CODE_RE.test(v),
  notifyAttempts: isInt(0, 10),
  errorClass: (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(v),
  // Stack frames only ("    at fn (file:line:col)"); the message line is stripped first.
  stack: (v) => Array.isArray(v) && v.length <= 20 && v.every((l) => typeof l === 'string' && /^at [\x20-\x7E]{1,300}$/.test(l)),
  configErrors: (v) => Array.isArray(v) && v.length <= 30 && v.every((c) => typeof c === 'string' && ENV_NAME_RE.test(c)),
  port: isInt(1, 65535),
  nodeEnv: (v) => v === 'production' || v === 'development' || v === 'test',
  globalDailyCap: isInt(1, 1_000_000),
};

/** Keep only allow-listed keys whose values pass validation. */
export function sanitise(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    const ok = Object.hasOwn(FIELDS, k) && FIELDS[k](v);
    if (ok) out[k] = v;
  }
  if (!out.severity) out.severity = 'INFO';
  return out;
}

/** Stack frames without the error message (which may contain data). */
export function stackFrames(err) {
  if (!err || typeof err.stack !== 'string') return [];
  return err.stack
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, 20);
}

export function errorClass(err) {
  const n = err && (err.constructor?.name || err.name);
  return typeof n === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(n) ? n : 'Error';
}

/**
 * @param {(line: string) => void} [write] sink for one serialised line (default stdout)
 */
export function createLogger(write = (line) => process.stdout.write(line)) {
  const emit = (fields) => {
    const entry = sanitise(fields);
    write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  };
  return {
    log: emit,
    info: (fields) => emit({ ...fields, severity: 'INFO' }),
    warn: (fields) => emit({ ...fields, severity: 'WARNING' }),
    error: (fields) => emit({ ...fields, severity: 'ERROR' }),
  };
}
