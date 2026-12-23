# frontier-ai-deployment-backend

Lead-capture API for frontierdeploy.co (task 001). A **separate service**: its own code,
lockfile, Dockerfile and Cloud Run service (`frontier-ai-deployment-backend`). It shares no
code with `frontend/`. The load balancer routes `/api/*` here; the browser never talks to
Supabase. The backend talks to Supabase over HTTPS with `@supabase/supabase-js`, using only
the project URL and the service_role key: no Postgres connection string, no DB password.

Spec: `docs/sdlc/001-lead-capture-backend/requirements.md` (API contract, ACs) and
`security.md` (SR-1 to SR-75).

## Endpoints

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/enquiries` | JSON `{name, email, company, workflow, website}` (`website` is the honeypot; unknown keys → 400) → `201 {"id": "<uuid>"}`. Errors per the contract table |
| `GET`/`HEAD` | `/api/healthz` | `200 {"status":"ok"[, "version"]}`. Touches neither the DB nor any provider |

Everything else: JSON `404`/`405`. Every response carries the SR-47 header set
(`Cache-Control: no-store`, `nosniff`, `default-src 'none'` CSP, HSTS, `X-Robots-Tag: noindex`,
no CORS).

Request pipeline (SR-9): content type (415) → declared size (413) → exact Origin (403) →
attempt limit 30/10 min/IP (429) → 16 KB body limit → strict schema (no coercion, no
stripping) → field rules (400, canonical messages) → honeypot (fake 201) →
accepted limit 5/10 min/IP (429) → insert via the Supabase Data API
(DB global cap → 429) → notify by SMTP via Gmail (≤ 2 attempts) → mark `sent`/`failed` → 201. A 12 s
deadline bounds the whole chain; nothing runs after the response.

## Run locally

Two ways, both from the repo root:

- **Docker Compose:** `docker compose up -d --build`. The site and the contact form are at
  http://localhost:8080 (a local gateway serves the frontend and routes `/api` to the
  backend). The backend itself is at http://localhost:8081.
- **Dev mode:** backend `cd backend && npm run dev` (http://localhost:8081), and in a second
  terminal frontend `cd frontend && npm run dev` (http://localhost:5173, proxies `/api`).

Backend setup for dev mode:

Node.js 24 LTS (`engines: >=24 <25`).

```sh
cd backend
npm ci --ignore-scripts
cp .env.example .env          # then edit; .env is git-ignored
npm run dev                   # node --watch, loads .env, listens on $PORT (8081 in .env.example)
```

Against the local Supabase stack, from the repo root run `supabase start && supabase db reset`,
then `supabase status -o json`, and put just two values in `backend/.env`:

```sh
SUPABASE_URL=http://127.0.0.1:54321              # API_URL from `supabase status`
SUPABASE_SERVICE_ROLE_KEY=<SECRET_KEY or SERVICE_ROLE_KEY from `supabase status`>
```

From a container, use `http://host.docker.internal:54321`. Plain `http` is accepted only for
`127.0.0.1`, `localhost`, `[::1]` and `host.docker.internal`, and only outside production.

### Email locally: Supabase Mailpit

Locally the notification goes to the Mailpit inbox of the Supabase stack instead of Gmail:
plain SMTP, no password, nothing leaves the machine. Mailpit's SMTP port must be published:
in `supabase/config.toml` under `[local_smtp]` set `smtp_port = 54325` (then
`supabase stop && supabase start`). In `backend/.env`:

```sh
SMTP_HOST=127.0.0.1           # host.docker.internal from a container (Docker Compose)
SMTP_PORT=54325               # Mailpit SMTP
SMTP_USER=agent@frontierdeploy.co
# no SMTP_PASSWORD: Mailpit needs no auth
```

Read the messages at http://127.0.0.1:54324 or `curl http://127.0.0.1:54324/api/v1/messages`.
Plain SMTP (any port other than 465/587) is accepted only for `127.0.0.1`, `localhost` and
`host.docker.internal`, and only outside production. If Mailpit is not reachable the enquiry
is still stored and the API still answers 201 (`notification_status = 'failed'`,
`notify_failed` in the log).

The frontend reaches the backend in dev through the Vite `/api` proxy (AC-S8). Allowed
non-production Origins: `http://localhost:5173` (`npm run dev`), `http://localhost:4173`
(`npm run preview`) and `http://localhost:8080` (the Compose gateway). Production allows only
`https://frontierdeploy.co` and `https://www.frontierdeploy.co`.

Client IP locally: the Compose gateway adds one X-Forwarded-For hop and Compose sets
`XFF_CLIENT_HOP_FROM_RIGHT=1`. Requests sent straight to :8081 carry no X-Forwarded-For and
are accepted; they share the rate-limit bucket `unknown` (5 per window).

## Test

```sh
npm ci --ignore-scripts
npm test                      # all tests (unit + DB integration)
npm run test:unit             # without the DB integration tests
npm run coverage
```

- Unit tests use `app.inject()` (no listening socket) and a fake SMTP transport injected
  through `buildApp({ transportFactory })`: there is **no real network** to Gmail.
- `test/db/database.test.js` runs against the **local Supabase stack** (`supabase start`,
  `supabase db reset`) through the real Data API with `@supabase/supabase-js`, using the local
  keys read at run time from `supabase status -o json` (legacy service_role JWT **and**
  `sb_secret_` key, plus the anon/publishable keys for the denial probes). Back-dated fixture
  rows, cap changes and catalog checks use an admin connection to the CLI's `DB_URL`, also
  read from `supabase status` (`pg` is a devDependency for this only; it is not in the image).
  If the stack is not reachable or migrations are not applied, those tests **skip** with a
  message. `DB_TESTS=0` skips them explicitly. Overrides: `SUPABASE_DB_ADMIN_URL`,
  `SUPABASE_TEST_API_URL`, `SUPABASE_TEST_SERVICE_ROLE_KEY`, `SUPABASE_TEST_SECRET_KEY`,
  `SUPABASE_TEST_ANON_KEY`.

## Container

```sh
docker build -t frontier-ai-deployment-backend backend/
docker run --rm -p 8081:8080 -e PORT=8080 --env-file backend/.env frontier-ai-deployment-backend
```

Multi-stage: `npm ci --omit=dev --ignore-scripts` on `node:24-trixie-slim`, runtime on
`gcr.io/distroless/nodejs24-debian13:nonroot` (both pinned by digest), UID 65532, no shell,
listens on `$PORT` (default 8080). Only `package.json`, `node_modules` (prod) and `src/` are in
the image. TLS to Supabase and to smtp.gmail.com uses Node's built-in CA store; no certificate
file is shipped.

## Configuration

All configuration is environment variables; see `.env.example` (dummy values only).

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | | `production` turns on every startup check below |
| `PORT` | | default 8080 |
| `SUPABASE_URL` | yes | project API URL `https://<ref>.supabase.co`. Production: https only, no path/query/credentials, not localhost. Dev: also `http://127.0.0.1:54321` / `http://host.docker.internal:54321` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | secret (proposed name `api-supabase-service-key`). `sb_secret_…` or legacy service_role JWT. Anon/publishable keys are refused; in production so is the local CLI demo JWT and anything with a placeholder marker. Never logged |
| `SMTP_HOST` | | default `smtp.gmail.com`. Production: a public hostname (no localhost, no IP literal). Dev: also `127.0.0.1` / `localhost` / `host.docker.internal` (Mailpit) |
| `SMTP_PORT` | | default `465` (implicit TLS); `587` = STARTTLS, TLS required. Any other port only for a local host outside production (plain SMTP, Mailpit `54325`) |
| `SMTP_USER` | prod | the Workspace mailbox that sends, e.g. `agent@frontierdeploy.co`. Production: must be `@frontierdeploy.co`. Optional for local Mailpit |
| `SMTP_PASSWORD` | prod | secret (proposed name `api-smtp-password`): a Google **app password** for `SMTP_USER` (16 letters; spaces as Google displays them are removed). Placeholders and anything under 16 chars are refused in production. Never logged |
| `IP_HASH_KEY` | yes | secret `api-iphash-key`, ≥ 32 chars (32 random bytes, base64url) |
| `NOTIFY_FROM` | | default = `SMTP_USER`. Bare address; production: on `frontierdeploy.co`. Gmail sends only as the signed-in account or one of its verified "Send mail as" aliases (otherwise it rewrites the From) |
| `NOTIFY_TO` | | default `agent@frontierdeploy.co` |
| `GLOBAL_DAILY_CAP` | yes | positive integer; in production must equal `public.global_daily_cap()` or the process exits (AC-15c). Value is go-live blocker OQ-20 |
| `XFF_CLIENT_HOP_FROM_RIGHT` | | default 2 (Google ALB appends `<client>, <lb>`) |
| `APP_VERSION` | | git SHA shown by `/api/healthz` |

In production the process exits non-zero, logging only the **names** of bad variables, if a
secret is missing/empty/a placeholder, `SUPABASE_URL` is not https, the SMTP settings are not
TLS to a public host with a `@frontierdeploy.co` user and a real app password, or
the global cap does not match the database (read with `.rpc('global_daily_cap')`).

### Email in production: Google Workspace (Gmail SMTP)

Notifications are sent through `smtp.gmail.com:465` as `agent@frontierdeploy.co`, a real
Workspace mailbox, using an app password:

1. Workspace admin: allow 2-Step Verification for the user (Admin console → Security →
   Authentication → 2-Step Verification).
2. Signed in as `agent@frontierdeploy.co`: turn on **2-Step Verification**, then create an
   **app password** (Google Account → Security → App passwords). App passwords exist only
   while 2-Step Verification is on; turning it off revokes them.
3. Store the 16-letter value in Secret Manager (proposed `api-smtp-password`) and map it to
   `SMTP_PASSWORD`; set `SMTP_USER=agent@frontierdeploy.co` (plain env var).
4. Rotation: create a new app password, add a new secret version, redeploy, then revoke the
   old app password in the Google Account.

Gmail limits a Workspace user to about 2,000 messages/day, well above `GLOBAL_DAILY_CAP`.
A `notify_failed` log with `providerError: "EAUTH"` and `providerStatus: 535` means the app
password was revoked or 2-Step Verification was turned off.

## Database

Migrations live in `../supabase/migrations/`: tables `public.enquiries` and `public.settings`
(RLS enabled and forced, no policies, everything revoked from anon/authenticated/PUBLIC), the
backend's grants, the global-cap trigger and 12-month pg_cron retention. They contain no
password or key.

What the backend's key can do (`service_role`, column-level grants only):

| Object | Allowed |
|---|---|
| `public.enquiries` | INSERT `id, name, email, company, workflow, ip_hash`; UPDATE `notification_status, notification_attempts, notified_at`; SELECT `id` (Postgres needs it for `PATCH ...?id=eq.<uuid>`) |
| `public.global_daily_cap()` | EXECUTE |
| everything else of ours | nothing: no SELECT of PII, no DELETE, no settings access, no purge |

`service_role` has the `BYPASSRLS` attribute, so RLS does **not** limit it; the grants above and
a BEFORE UPDATE guard trigger (status only to `sent`/`failed`, rows < 1 h old) do. The key
itself is still a project-wide admin key (Auth admin API, Storage, any other table that grants
it access), so it lives only in Secret Manager and the backend's environment.

To change the global cap, add a migration `update public.settings set global_daily_cap = <n>;`
and deploy the same `GLOBAL_DAILY_CAP`.

## Security notes

- Strict input: Ajv with `removeAdditional:false`, `coerceTypes:false`; unknown keys,
  non-strings, prototype poisoning → 400. NFC + trim, limits in code points, control/bidi
  characters rejected. Error messages are fixed strings that never echo input.
- Client IP = second-from-right `X-Forwarded-For` entry (never `request.ip`/`trustProxy`);
  IPv6 keyed by /64; stored only as HMAC-SHA-256 with `IP_HASH_KEY`. This is trustworthy only
  while Cloud Run ingress is `internal-and-cloud-load-balancing`.
- Outbound connections only to `SMTP_HOST` (nodemailer, one non-pooled connection per attempt,
  TLS ≥ 1.2 with certificate verification always on, connection/greeting/socket/DNS timeouts
  of at most 4.5 s plus an abort signal and a hard timer, file/URL content access disabled,
  nodemailer logging off) and `SUPABASE_URL` (supabase-js with a wrapped fetch: 5 s timeout,
  `redirect: 'error'`, no retries, no session persistence or token refresh).
- Email is plain text, fixed To/From, one validated Reply-To, `Message-ID: <id@frontierdeploy.co>`
  (so a retry after a lost acknowledgement is collapsed by Gmail). Header values are checked
  for CR/LF/control characters by our own code before nodemailer sees them. At most 2 attempts
  inside the 12 s deadline; auth failures, envelope errors and SMTP 5xx are not retried. On
  failure only the nodemailer error code and the numeric SMTP reply code are logged
  (`providerError`, `providerStatus`), never the server's reply text.
- Logs: one allow-listed JSON line per request (outcome, id, latency, status, XFF entry count,
  codes). Never name/email/company/workflow, IPs, XFF values, tokens, the Supabase key, or
  Supabase error message/details/hint (they can contain row data), or SMTP server replies.
  Fastify's logger is off.
- Runtime dependencies: `fastify`, `@supabase/supabase-js`, `nodemailer` only (all pinned
  exactly). `nodemailer` is the standard, maintained SMTP client for Node and has no
  dependencies of its own.
