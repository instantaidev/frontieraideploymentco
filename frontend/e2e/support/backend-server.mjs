// E2E harness: runs the REAL backend app (the backend package src, unmodified) in
// non-production mode against the local Supabase stack, through supabase-js with the
// local stack's API URL and service_role key (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
// from the environment, as CI exports them; otherwise read from `supabase status -o json`).
//
// The backend has no setting to override the Resend URL (it is a constant,
// SR-39). The harness therefore uses the same seam the backend's own tests
// use, buildApp({ fetchImpl }), and passes a fetch that rewrites ONLY that
// constant URL to a local mock HTTP server in this process; Supabase requests go to the
// real local stack untouched. Everything else (validation, Origin check, limits, DB insert
// via the Data API, mail payload building, status update) is production code.
//
// Origin: see "Front door" below.
//
// Control endpoint (test-only, 127.0.0.1): http://127.0.0.1:${QA_CONTROL_PORT}
//   GET  /emails              -> JSON list of mail payloads received by the mock
//   POST /mode {resend}
//        resend: 'ok' | 'fail'
//
// The admin DB URL (postgres superuser on the local stack) is used only to delete the
// rows this run created in public.enquiries on shutdown.

import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const backendDir = resolve(here, '..', '..', '..', 'backend')
const requireFromBackend = createRequire(resolve(backendDir, 'package.json'))
const pg = requireFromBackend('pg')

const imp = (rel) => import(pathToFileURL(resolve(backendDir, 'src', rel)).href)
const { loadConfig } = await imp('config.js')
const { createDb } = await imp('db.js')
const { buildApp } = await imp('app.js')
const { createLogger } = await imp('logger.js')
const { RESEND_EMAILS_URL } = await imp('mailer.js')

const PORT = Number(process.env.QA_BACKEND_PORT || 18080)
const CONTROL_PORT = Number(process.env.QA_CONTROL_PORT || 18099)
const ADMIN_URL =
  process.env.SUPABASE_DB_ADMIN_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
export const E2E_EMAIL_DOMAIN = 'qa-e2e.example'

// Supabase API URL + service_role key: env first (CI), else the local CLI.
function supabaseCredentials() {
  let url = (process.env.SUPABASE_URL || '').trim()
  let key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  if (!url || !key) {
    let status
    try {
      status = JSON.parse(
        execFileSync('supabase', ['status', '-o', 'json'], {
          cwd: resolve(backendDir, '..'),
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      )
    } catch (err) {
      throw new Error(
        'e2e harness: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or run `supabase start` ' +
          `so \`supabase status -o json\` works (${err.code || 'failed'})`,
      )
    }
    url ||= status.API_URL || ''
    key ||= status.SERVICE_ROLE_KEY || status.SECRET_KEY || ''
  }
  if (!url || !key) throw new Error('e2e harness: no Supabase API URL or service_role key found')
  return { url, key }
}

const state = { resend: 'ok', emails: [] }

const readBody = (req) =>
  new Promise((res, rej) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')))
    req.on('error', rej)
  })

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

// --- Mock providers (real HTTP, so the backend's fetch/readCapped path runs).
const mock = http.createServer(async (req, res) => {
  const body = await readBody(req)
  if (req.url === '/emails') {
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch {
      parsed = null
    }
    state.emails.push({
      payload: parsed,
      idempotencyKey: req.headers['idempotency-key'],
      authorization: req.headers.authorization ? 'present' : 'missing',
    })
    if (state.resend === 'fail') return sendJson(res, 500, { name: 'internal_server_error' })
    return sendJson(res, 200, { id: `mock-${state.emails.length}` })
  }
  sendJson(res, 404, {})
})
await new Promise((r) => mock.listen(0, '127.0.0.1', r))
const mockBase = `http://127.0.0.1:${mock.address().port}`

const realFetch = globalThis.fetch
const harnessFetch = (url, init) => {
  if (url === RESEND_EMAILS_URL) return realFetch(`${mockBase}/emails`, init)
  return Promise.reject(new Error(`e2e harness: unexpected outbound URL ${url}`))
}

const supabase = supabaseCredentials()
const admin = new pg.Client({ connectionString: ADMIN_URL })
await admin.connect()

const config = loadConfig({
  NODE_ENV: 'development',
  PORT: String(PORT),
  SUPABASE_URL: supabase.url,
  SUPABASE_SERVICE_ROLE_KEY: supabase.key,
  RESEND_API_KEY: 're_local_e2e_mock_only_000000',
  IP_HASH_KEY: randomBytes(32).toString('base64url'),
  NOTIFY_FROM: 'notifications@notify.frontierdeploy.co',
  NOTIFY_TO: 'agent@frontierdeploy.co',
  GLOBAL_DAILY_CAP: process.env.QA_GLOBAL_DAILY_CAP || '90',
})

const logLines = []
const logger = createLogger((line) => {
  logLines.push(line)
  process.stdout.write(line)
})
const db = createDb(config.supabase)
const app = buildApp({ config, db, logger, fetchImpl: harnessFetch })
await app.listen({ host: '127.0.0.1', port: 0 })
const appPort = app.server.address().port

// Front door on PORT. `vite preview` cannot use port 5173 on every machine
// (it is the only non-production origin the backend allows, AC-11), so the
// harness maps the preview origins listed in QA_REWRITE_ORIGINS to
// http://localhost:5173 before the request reaches the app. Every other
// Origin (or none) is passed through untouched, so 403 paths stay real.
const rewriteOrigins = new Set(
  (process.env.QA_REWRITE_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
)
const front = http.createServer((req, res) => {
  const headers = { ...req.headers }
  if (rewriteOrigins.has(headers.origin)) headers.origin = 'http://localhost:5173'
  const upstream = http.request(
    { host: '127.0.0.1', port: appPort, method: req.method, path: req.url, headers },
    (up) => {
      res.writeHead(up.statusCode, up.headers)
      up.pipe(res)
    },
  )
  upstream.on('error', () => {
    res.writeHead(502)
    res.end()
  })
  req.pipe(upstream)
})
await new Promise((r) => front.listen(PORT, '127.0.0.1', r))

const control = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/emails') return sendJson(res, 200, state.emails)
  if (req.method === 'GET' && req.url === '/logs') return sendJson(res, 200, logLines)
  if (req.method === 'GET' && req.url === '/healthz') return sendJson(res, 200, { ok: true })
  if (req.method === 'POST' && req.url === '/mode') {
    const body = JSON.parse((await readBody(req)) || '{}')
    if (body.resend) state.resend = body.resend
    return sendJson(res, 200, { resend: state.resend })
  }
  sendJson(res, 404, {})
})
await new Promise((r) => control.listen(CONTROL_PORT, '127.0.0.1', r))
process.stdout.write(`[e2e-backend] api http://127.0.0.1:${PORT} control http://127.0.0.1:${CONTROL_PORT}\n`)

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  try {
    front.close()
    await app.close()
    await db.close()
    await admin.query('delete from public.enquiries where email like $1', [`%@${E2E_EMAIL_DOMAIN}`])
    await admin.end()
  } finally {
    mock.close()
    control.close()
    process.exit(0)
  }
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
