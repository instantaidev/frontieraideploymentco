# 001 — Lead-capture backend — Security design review

- Phase: SecOps **design review** (before build). Diff review is appended later.
- Reviewer: secops-engineer. Date: 2026-12-19.
- Inputs read: `requirements.md` (Gate 1 approved 2026-12-19: all OQ defaults + Supabase),
  `CLAUDE.md`, `.github/workflows/build-and-push.yml` (main), `frontend/nginx.conf` (main),
  PR #7 branch `ops/production-hardening` (`frontend/security-headers.conf`, `ci.yml`,
  hardened `build-and-push.yml`, `docs/sdlc/002-production-hardening/security.md`),
  `plans.md` (LB build), `supabase/config.toml`, `supabase/.gitignore`, `Contact.jsx`.
- `design.md` did **not** exist when this was written. Requirements below that touch UI
  (Turnstile placement, honeypot markup, error copy) are written so they hold for any layout;
  re-check on diff review.
- **Verdict (design): PASS WITH FINDINGS.** The architecture is sound: same-origin, separate
  service, least-privilege DB role, non-exposed schema, secrets in Secret Manager, LB-only
  ingress. Section 6 lists eight places where `requirements.md` is wrong or incomplete. Two of them
  (D-1 the AC-30 grants, D-2 the Node 22 EOL) must be settled before the backend engineer
  starts. The others can be folded into the build.

---

## 1. Assets

| # | Asset | Where it lives | Why it matters |
|---|---|---|---|
| A1 | Lead PII: name, work email, company, free-text workflow (may contain confidential business detail) | `private.enquiries` (Supabase ap-south-1), notification email (Resend → team inbox), backups (~7 d) | DPDP/GDPR personal data; commercial confidentiality of prospects |
| A2 | Client IP (transient), IP HMAC (stored) | Backend memory (rate limiter), DB column, platform request logs | Personal data; abuse attribution |
| A3 | `enquiry_writer` connection string (includes password) | Secret Manager | Write access to the lead table |
| A4 | Resend API key | Secret Manager | Sends mail as the company domain. Abuse means phishing from a trusted domain and damage to domain reputation and DMARC standing |
| A5 | Turnstile secret | Secret Manager | Lets someone forge a "human" verdict (only together with A4/A3 abuse) |
| A6 | IP-hash key (salt) | Secret Manager | Without it, the stored IP hashes cannot be brute-forced (IPv4 is only 2^32) |
| A7 | Supabase org/project control: owner accounts, `postgres` password, service-role key, CLI access tokens | Supabase dashboard, password manager | Full read/delete of every lead |
| A8 | GCP deploy identity (WIF → deployer SA) and runtime SA | GCP IAM, GitHub Actions | Code execution in prod, secret access |
| A9 | Domain mail reputation (SPF/DKIM/DMARC for frontierdeploy.co) | DNS, Resend | Deliverability of all company mail |
| A10 | Availability and cost: Cloud Run, Supabase, Resend quota | GCP / vendors | Lost leads, bill shock |

## 2. Entry points

| # | Entry point | Exposure |
|---|---|---|
| E1 | `POST /api/enquiries` through the Global External ALB (`frontierdeploy.co`, `www.`) | Public, unauthenticated, bot-facing |
| E2 | `GET /api/healthz` through the ALB | Public, no data |
| E3 | Any other `/api/*` path or method | Public. Must 404/405 cleanly |
| E4 | Backend `*.run.app` URL | Must be **unreachable** (AC-20) |
| E5 | Supabase Data API `https://<ref>.supabase.co/rest/v1`, `/graphql/v1` with the public anon key | Public by Supabase design |
| E6 | Supavisor pooler `aws-*-ap-south-1.pooler.supabase.com:6543` and direct DB host | Public internet, password-authenticated |
| E7 | Supabase dashboard / SQL editor / Management API / CLI | Org members |
| E8 | GitHub Actions workflows (WIF token minting), PRs, Dependabot | Repo writers, supply chain |
| E9 | Turnstile `api.js` executing in the page origin | Cloudflare (third-party script) |
| E10 | Inbound notification email in the team inbox (attacker-authored content) | Team members reading/clicking |

## 3. Trust boundaries and data flow

```
Browser (untrusted) ──TLS──► Google Front End / Global ALB ──► Cloud Run frontier-ai-backend (trusted code, untrusted input)
   │  ▲                       (appends client IP + LB IP to XFF;     │
   │  │                        URL map: /api/* → API NEG)            ├──TLS──► challenges.cloudflare.com/turnstile/v0/siteverify
   │  └── api.js + iframe ◄── challenges.cloudflare.com (TB-2)       ├──TLS (verify-full)──► Supavisor pooler ──► Postgres private.enquiries
   │                                                                 └──TLS──► api.resend.com ──► team inbox (TB-5)
   └── static site ◄── frontend Cloud Run (nginx) [separate service]
Supabase dashboard / SQL editor (org members, MFA) ──► Postgres (TB-4)
GitHub Actions ──OIDC/WIF──► deployer SA ──► Artifact Registry / Cloud Run (TB-6)
```

- **TB-1 Browser → ALB → backend.** Everything in the request is attacker-controlled
  (body, `Origin`, `Content-Type`, `User-Agent`, and the left-hand `X-Forwarded-For` entries). Only
  the right-hand XFF entries that the LB appends can be trusted, and only while ingress is LB-only.
- **TB-2 Page origin ↔ Cloudflare.** `api.js` runs with full page privileges. A compromised
  Cloudflare script could read the form. This is an accepted risk (section 5, R-3).
- **TB-3 Backend → third parties.** Fixed hosts only. Responses are untrusted (size, shape,
  error text).
- **TB-4 Backend → Supabase.** Public internet with TLS, password auth, least-privilege role. The
  network is not private (see R-5).
- **TB-5 Backend → Resend → inbox.** Attacker-authored text crosses into a human's inbox.
- **TB-6 CI → GCP.** OIDC federation. Workflow file and ref are the identity.

## 4. Abuse cases (STRIDE)

| ID | STRIDE | Abuse case | Primary controls (SR) |
|---|---|---|---|
| T-1 | DoS / Spoofing | **Spam bots** post junk leads, burying real ones | Turnstile server verify (SR-10–13), honeypot (SR-14), per-IP + global limits (SR-15–19) |
| T-2 | DoS | **Flooding / cost exhaustion**: request floods scale Cloud Run, burn Resend quota (free tier 100/day), fill DB | max-instances 3, body cap, attempt limit before Turnstile, DB-enforced global cap below Resend quota (SR-17, SR-18, SR-52), budget alert |
| T-3 | Spoofing | **Rate-limit evasion via forged `X-Forwarded-For`** (attacker prepends random IPs) | Use the LB-appended hop, never the left-most, and never set `trustProxy: true` (SR-15) |
| T-4 | Spoofing | **IPv6 rotation**: one host cycles through its /64 | Key IPv6 by /64 (SR-16) |
| T-5 | Tampering | **SQL injection** through any field | Parameterised queries only, DB CHECK constraints, role cannot DDL/DELETE (SR-6, SR-24–30) |
| T-6 | Tampering | **Email header injection**: CR/LF in name/company/email to add Bcc/To or forge headers; comma-lists in Reply-To | Reject control characters at validation, strip again in the mailer, single validated Reply-To address, JSON API (no raw SMTP) (SR-5, SR-37–39) |
| T-7 | Tampering | **HTML/script injection into the notification** (`<script>`, tracking pixels, phishing markup) | Plain-text email only, bidi/control-char stripping (SR-38) |
| T-8 | Spoofing | **Phishing the team through the inbox**: attacker submits a convincing "client" message with links | Plain text, "untrusted submitter content" banner, team awareness (SR-38, R-4) |
| T-9 | Elevation | **Email bombing / backscatter**: use the form to send mail to third parties | No auto-ack. The recipient is a server constant and is never taken from the request (SR-37). Re-review if AC-19 is ever enabled |
| T-10 | Info disclosure | **PII in logs / errors**: pg errors with `detail: Failing row contains (...)`, Resend errors echoing addresses, Fastify request logs, stack traces in responses | Redaction allow-list, log only SQLSTATE / HTTP status, generic error bodies (SR-41–45) |
| T-11 | Info disclosure | **PII to analytics / third-party scripts / URLs** | No analytics; PII only in the POST body; Turnstile is the only third-party script (SR-46, SR-57) |
| T-12 | Info disclosure | **Supabase misconfiguration exposes leads via the Data API/GraphQL** (table in `public`, default grants to `anon`, RLS off) | `private` schema not exposed, revokes from anon/authenticated/service_role/PUBLIC, RLS forced, Data API disabled, Security Advisor clean (SR-24–33) |
| T-13 | Elevation | **Leaked `enquiry_writer` credential** used to read or delete leads | Role has no SELECT on PII columns and no DELETE/DDL; a leak gives insert/spam only (SR-24–27) |
| T-14 | Elevation | **Leaked Resend key** used to send phishing as the company domain | Sending-only key restricted to the notify subdomain, Secret Manager only, rotation (SR-48, SR-50) |
| T-15 | Spoofing | **LB bypass via the `run.app` URL**: skips nothing at the app layer today, but defeats any future LB control (Cloud Armor) and makes the XFF trust model wrong | Ingress `internal-and-cloud-load-balancing`, default URL disabled where supported, CI asserts it (SR-58–60) |
| T-16 | Spoofing | **CSRF / cross-origin posting** from a hostile page, or a `text/plain` "simple request" that skips preflight | Exact `Origin` allow-list (missing Origin is rejected), strict `application/json`, no CORS headers (SR-2–4) |
| T-17 | Spoofing | **Turnstile token replay / farming**: token solved on another site, reused, or issued for another action | Siteverify per request, `hostname` + `action` + age check, idempotency key, single use (SR-10–13) |
| T-18 | DoS | **Turnstile outage or slowness** used to hang requests | 3 s timeout, fail closed with 503 (SR-11) |
| T-19 | Tampering | **Mass assignment / prototype pollution** through JSON (`__proto__`, unknown fields silently stripped by Fastify defaults) | `additionalProperties:false` with `removeAdditional:false`, proto-poisoning `error` (SR-5, SR-7) |
| T-20 | Tampering | **Retention evasion**: client-supplied `received_at` in the future keeps a row past 12 months | No INSERT grant on `received_at`; DB default `now()` (SR-26) |
| T-21 | Elevation | **SSRF**: backend made to fetch attacker URLs (e.g. MX lookups of submitted domains, redirects) | Fixed outbound hosts, `redirect: 'error'`, no DNS/MX lookups on input (SR-40) |
| T-22 | Elevation | **CI identity abuse**: another workflow/branch mints the deployer token, or the backend deployer is reused to change the frontend or ingress | Dedicated backend deployer SA, WIF bound to the workflow file on `main` + `push`, resource-scoped roles (SR-61–66) |
| T-23 | Tampering | **Dependency / supply-chain compromise** (npm package, base image, GitHub Action) | Minimal deps, lockfile + `npm ci --ignore-scripts`, digest-pinned base, SHA-pinned actions, audit gate, Dependabot (SR-67–72) |
| T-24 | Repudiation | Cannot tell what happened to a lead (stored? mailed?) | `notification_status` column, structured outcome logs with enquiry id, alerts (SR-41, SR-52) |
| T-25 | Info disclosure | **Supabase org takeover** (personal account, no MFA) or DB password in SQL-editor history | Company org, MFA enforced, ≥2 owners, password set via `\password`, never in SQL editor (SR-34–36) |
| T-26 | Info disclosure | **PII persists past retention outside Postgres**: inbox, Resend logs, backups, platform logs | Documented retention per store, deletion procedure covers all stores (SR-73–75) |

## 5. Accepted / residual risks (state these to the user)

- **R-1 In-memory per-IP limits are per instance.** With max-instances 3, the effective
  per-IP limit is up to 15 per 10 min and it resets when an instance scales to zero.
  This is acceptable for v1 because Turnstile is the primary bot control. The **global** cap
  is enforced in the database (SR-18), so it holds across instances.
- **R-2 No Cloud Armor (OQ-11).** A volumetric flood on `/api/*` will saturate 3 instances
  and legitimate submitters will get 429/503 (the AC-5 fallback). Spend is capped by
  max-instances. Upgrade path: a Cloud Armor rate-based rule on the API backend service.
- **R-3 Turnstile `api.js` is a third-party script in the page origin.** SRI is not possible
  because Cloudflare changes the file. CSP limits it to one origin. Load it lazily (NFR) and
  only on the page with the form.
- **R-4 The team inbox receives attacker-authored text.** Plain text reduces but does not remove
  phishing risk. Note it in the SRE runbook.
- **R-5 DB traffic crosses the public internet** (TLS verify-full, password auth). Supabase
  Network Restrictions limited to a static Cloud Run egress IP (Cloud NAT + static IP,
  small monthly cost) would close this. It is optional (user decision U-4).
- **R-6 Platform logs (ALB / Cloud Run request logs) contain the raw client IP and
  user-agent** for the log retention period (default 30 days). This is outside the app's
  control. Disclose it in the privacy policy (see D-5).
- **R-7 Backups keep deleted rows for about 7 days** (Pro). This is already disclosed per the NFR.

---

## 6. Findings on `requirements.md` (wrong or missing)

| ID | Sev | Where | Problem | Fix (owner) |
|---|---|---|---|---|
| **D-1** | **High (correctness of a security AC)** | AC-30 | "No SELECT beyond `RETURNING id`" cannot be implemented as written. `UPDATE … SET notification_status … WHERE id = $1` needs `SELECT` privilege on `id` **and** an RLS SELECT policy, because Postgres applies SELECT policies when an UPDATE reads columns in WHERE/RETURNING. QA's "SELECT * fails" test still holds, but `SELECT id` will succeed. | Amend AC-30 to: "column-level `SELECT (id)` only, with a SELECT policy limited to rows received in the last hour. `SELECT *` and SELECT of any PII column fail." The exact statements are in SR-24 to SR-27. (orchestrator/user to accept; backend-engineer implements) |
| **D-2** | **Medium** | OQ-14 / AC-S1 | **Node 22 reaches end-of-life on 2027-04-30**, about 4 months after go-live, and then gets no security patches. PR #7 already moves the frontend build to Node 26 (Active LTS). | Use **Node 24 LTS** (maintenance until 2028-04) or **Node 26 LTS** for the backend. Fastify 5 supports both. (**user decision U-1**; backend-engineer) |
| **D-3** | Medium | AC-15, OQ-12 | The global cap is 200 per 24 h, but the **Resend free tier is 100 emails/day**. Accepted leads 101–200 would all hit AC-18 "failed", which is exactly when a spam wave is under way. | Set the global cap to **≤ 90 per 24 h** while on the Resend free tier (raise it only with a paid plan). The cap is config, enforced in the DB (SR-18). (**user decision U-2**; backend-engineer) |
| **D-4** | Medium | AC-18 | "Retried at least 3 times with backoff" after responding does not work reliably on Cloud Run with request-based billing. CPU is throttled after the response is sent and the instance can be reclaimed, so retries silently do not happen. Synchronous retries of 3 × 5 s would break the 15 s client timeout. | Take AC-18's "**or flagged for the alert**" branch: at most 2 send attempts **inside** a 12 s request deadline, then `notification_status='failed'` + log `notify_failed` → alert AC-24(a). No work after the response is sent. Rows stuck at `pending` (instance died between insert and update) are caught by an SRE runbook query. (backend-engineer, sre-engineer) |
| **D-5** | Medium | AC-22, NFR Privacy | AC-22 can only govern **application** logs. ALB and Cloud Run **request logs** record the raw client IP, user-agent and referer automatically. The privacy policy and retention statement do not mention them. | Scope AC-22 to app logs. Add "platform request logs (IP, UA) retained 30 days by Google Cloud" to the privacy policy. Do not raise the `_Default` bucket retention. (user/counsel, devops-engineer) |
| **D-6** | Medium | NFR Privacy "Deletion on request", AC-32 | Retention and deletion cover only Postgres. Lead PII also sits in **the team inbox** (every notification), **Resend's email logs** (body retained per plan), and backups. The 12-month promise is false for the inbox. | Deletion runbook covers DB + inbox + Resend (delete or rely on documented Resend retention). Set an inbox retention rule (e.g. a Google Workspace retention rule on the notification label, 12 months). Disclose Resend's retention. (sre-engineer, user) |
| **D-7** | Low | AC-15 | Only **accepted** submissions are counted. Failed-captcha, invalid and honeypot requests are free, so a bot can hammer siteverify and the DB pool without limit. | Add an **attempt** limit counted on every request to `/api/enquiries`: 30 per 10 min per IP → 429 (SR-17). (backend-engineer) |
| **D-8** | Low | AC-16 | "Salted SHA-256" of an IPv4 address with a static salt is fine only if the salt is secret. The correct construction is a keyed MAC. | HMAC-SHA-256(key = IP-hash secret, msg = normalised IP), hex. (backend-engineer) |
| **D-9** | Low | OQ-15 vs `plans.md:168` | **Name collision:** the existing ALB backend service that fronts the **frontend** is already called `frontier-ai-backend`. If the new Cloud Run service has the same name, an operator editing the URL map can easily point `/api/*` at the frontend, or modify/delete the frontend's LB backend. | Name the API's LB resources distinctly (`frontier-ai-api-neg`, `frontier-ai-api-bes`), or rename the Cloud Run service to `frontier-ai-api`. DevOps must `gcloud compute backend-services list` before editing. (**user decision U-3**; devops-engineer) |
| D-10 | Info | AC-11 | Does not say what happens when `Origin` is **absent**. | Absent Origin → 403 in production (SR-2). |
| D-11 | Info | AC-14 | Does not require checking Turnstile `hostname`/`action`, or a timeout. | SR-10–12. |

---

## 7. SECURITY REQUIREMENTS

Owners: **BE** backend-engineer, **FE** frontend-engineer, **DO** devops-engineer,
**SRE** sre-engineer, **QA** verifies all of them. Every SR is testable. "Test:" says how.

### 7.1 Request handling and validation (BE)

- **SR-1 Route and method.** Only `POST /api/enquiries` and `GET /api/healthz` exist. Other
  methods on `/api/enquiries` return `405` with `Allow: POST`. Unknown `/api/*` paths return a JSON `404`.
  `OPTIONS` returns `405` (or `204`) **with no `Access-Control-*` headers**. *AC-10, AC-11.*
  Test: inject PUT/GET/OPTIONS/DELETE and assert status and the absence of ACAO.
- **SR-2 Origin check (CSRF).** In production, reject with `403` unless the `Origin` header is
  **exactly** `https://frontierdeploy.co` or `https://www.frontierdeploy.co`. Use string
  equality, not prefix or regex. A **missing** Origin, or `null`, is also `403`. If
  `Sec-Fetch-Site` is present, it must be `same-origin`, otherwise `403`. `http://localhost:5173`
  is allowed only when `NODE_ENV !== 'production'`. The process **refuses to start** if
  production config contains a non-https or localhost origin. *AC-11.* Test: the cases
  `https://frontierdeploy.co.evil.com`, `https://evil.com`, `null`, absent, `http://frontierdeploy.co`,
  and Sec-Fetch-Site `cross-site` all return 403.
- **SR-3 Content-Type.** Parse the media type and require type `application/json`
  (case-insensitive, optional `charset=utf-8`, any other charset → 415). `text/plain`,
  `application/x-www-form-urlencoded`, `multipart/form-data`, `application/jsonx`,
  `application/json-patch+json` and missing all return `415`. Use a Fastify version that has the
  content-type parsing fix (≥ 5.3.2, CVE-2025-32442). Remove the default `text/plain`
  parser. *AC-10.*
- **SR-4 No CORS.** Do not register `@fastify/cors`. No `Access-Control-Allow-*` header on any
  response in any environment except non-prod localhost. *AC-11.*
- **SR-5 Schema validation.** A JSON Schema on the route with `type: object`,
  `additionalProperties: false`, and all fields `type: string`. Fields are exactly `name`, `email`, `company`,
  `workflow`, the honeypot field, and `turnstileToken` (`maxLength` 2048). **Configure Ajv with
  `removeAdditional: false`, `coerceTypes: false`, `useDefaults: false`, `allErrors: true`.**
  Fastify's defaults strip unknown fields silently and coerce types, which would violate AC-9.
  After schema validation, NFC-normalise and trim, then apply the AC-9 limits in code points.
  **Reject** (400) any C0/C1 control character (U+0000–U+001F, U+007F–U+009F) in `name`,
  `company`, `email`. In `workflow`, allow only `\n`, `\r`, `\t`. Reject U+2028/U+2029 and
  bidi overrides (U+202A–U+202E, U+2066–U+2069) in single-line fields. *AC-9, AC-17.* Test:
  unknown field → 400 (not 201), number for name → 400, `"a\r\nBcc: x@example.com"` as name → 400.
- **SR-6 Email syntax.** Accept only a bare addr-spec, at most 254 chars, local part at most 64,
  matching a conservative dot-atom pattern: no quotes, spaces, `<>`, `,`, `;`, `:`, `(`,
  `)`, `\`. Domain is LDH labels with a TLD (IDN only as punycode). Lowercase the domain. No DNS/MX lookups
  (SR-40). *AC-9, AC-17.* Test: `a@b.co, c@d.co`, `"x"@y.co`, `x@y.co\nBcc:z@w.co`, `Name <a@b.co>`
  all → 400.
- **SR-7 JSON parser.** Fastify `bodyLimit: 16384`, so a 413 is returned before parsing. Keep
  `onProtoPoisoning: 'error'` and `onConstructorPoisoning: 'error'` (set them explicitly). Malformed JSON → 400
  `{"errors":{"body":"…"}}`. *AC-9, AC-10.* Test: 16 385-byte body → 413; `{"__proto__":{}}` → 400.
- **SR-8 Error bodies.** Field error messages are **fixed server strings** that never echo
  the submitted value, never include Ajv's raw message, and never include a stack trace,
  SQLSTATE or provider text. 5xx body is `{"error":"internal"}` or `{"error":"unavailable"}`. A
  custom `setErrorHandler` and `setNotFoundHandler` produce the same JSON shape and headers. *AC-12.*
- **SR-9 Processing order** (cheap work first, nothing stored before every check passes): method/size/type → Origin
  → attempt limit (SR-17) → schema/normalise → honeypot (SR-14) → Turnstile (SR-10) →
  per-IP accepted limit (SR-16) → DB insert (global cap in DB, SR-18) → notify (SR-37) → 201.
  A **12 s per-request deadline** bounds the whole chain. Each downstream call gets
  `min(own timeout, remaining − 1 s)`. **No work runs after the response is sent** (D-4).

### 7.2 Bot challenge — Turnstile (BE, FE)

- **SR-10 Server-side verification.** POST `application/x-www-form-urlencoded` to the
  **constant** `https://challenges.cloudflare.com/turnstile/v0/siteverify` with `secret`,
  `response`, and `idempotency_key` = a fresh UUID. `remoteip` is optional (Cloudflare is a
  disclosed processor). Accept only if **all** of these hold: `success === true`,
  `hostname ∈ {frontierdeploy.co, www.frontierdeploy.co}`, `action === 'enquiry'` (the widget is
  rendered with `action: 'enquiry'`), and `challenge_ts` within 300 s of now. Anything else → 400
  `{"errors":{"captcha":"…"}}`, outcome `captcha_failed`. Log the Cloudflare `error-codes` (they
  contain no PII), never the token. *AC-14.* Test: mocked siteverify returning wrong
  hostname / wrong action / stale ts / `timeout-or-duplicate` → 400.
- **SR-11 Fail closed with a timeout.** 3 s `AbortController` timeout, `redirect: 'error'`, response
  body capped at 16 KB. Network error, timeout, non-200, or unparsable JSON → **503**
  `{"error":"unavailable"}`, nothing stored or sent. *AC-14.*
- **SR-12 Production keys only.** At startup in production, refuse to start if the Turnstile
  secret is one of Cloudflare's published **test** secrets (`1x0000000000000000000000000000000AA`,
  `2x…`, `3x…`). The frontend build in CI fails if `VITE_TURNSTILE_SITE_KEY` is a test site key
  (`1x00000000000000000000AA`, `2x…`, `3x…`) on `main`. *AC-14, AC-S7.*
- **SR-13 Token hygiene (FE).** The token goes only in the JSON body, never in a URL. Call `turnstile.reset()`
  after **every** response (tokens are single-use, so a retry after 4xx/5xx needs a fresh
  token). Do not log the token to the console. Load `api.js` with `?render=explicit` from
  `https://challenges.cloudflare.com/turnstile/v0/api.js`, lazily (NFR). Use no inline bootstrap
  script. *AC-14, NFR.*

### 7.3 Honeypot and rate limiting (BE, DO)

- **SR-14 Honeypot.** A field with a plausible name (e.g. `website`). If it is non-empty, return `201` with a
  **freshly generated UUIDv4**, the same shape and similar timing as a real response (do not skip
  straight to an instant reply; still run the attempt-limit accounting). Store and send nothing. Outcome
  `spam_honeypot`. FE markup: off-screen (not `display:none` alone), `tabindex="-1"`,
  `autocomplete="off"`, `aria-hidden="true"` on its wrapper, and the label says to leave it empty. *AC-13.*
- **SR-15 Client IP behind the Google ALB.** Do **not** set Fastify `trustProxy: true`, and do
  not use `request.ip`. That gives the **left-most** XFF entry, which the attacker controls. The
  Global External ALB **appends** `<client-ip>, <lb-ip>` to whatever the client sent, so the
  backend sees `X-Forwarded-For: [attacker-supplied…,] <client-ip>, <lb-ip>`. The client
  IP is the entry **second from the right** (`parts[parts.length - 2]`). Make the offset
  configurable (`XFF_CLIENT_HOP_FROM_RIGHT=2`) so it can be adjusted without a code change. Validate
  it with `net.isIP`. If it is missing or invalid, use the single shared bucket `"unknown"` (which gets
  the same limits, so the check fails safe and cannot be bypassed). This is trustworthy **only** because ingress is LB-only (SR-58).
  Log the XFF **entry count** (a number, not the values) on each request, so the hop
  structure can be confirmed in production. *AC-15.* Test (unit): headers
  `"1.1.1.1, 203.0.113.9, 34.1.2.3"` and `"203.0.113.9, 34.1.2.3"` both key on `203.0.113.9`.
  Test (SRE, production): 6 submissions from one machine, each with a different forged
  `X-Forwarded-For: <random>`, and the 6th returns 429.
- **SR-16 Per-IP accepted limit.** More than 5 accepted per 10 min per key → 429 + `Retry-After`
  (seconds). Key IPv4 by full address and **IPv6 by /64 prefix**. Keep it in memory with a bounded size
  (an LRU of at most 10 000 keys, so memory cannot be exhausted). Hold raw IPs in memory only. *AC-15.*
- **SR-17 Attempt limit (D-7).** Every POST to `/api/enquiries` counts, whatever the outcome:
  more than 30 per 10 min per key → 429 before Turnstile/DB. *New.*
- **SR-18 Global cap enforced in the database.** A `BEFORE INSERT` trigger on
  `private.enquiries` (a `SECURITY DEFINER` function owned by the migration owner, `SET search_path = ''`,
  EXECUTE revoked from PUBLIC) raises a custom SQLSTATE (e.g. `P0429`) when the number of rows
  with `received_at > now() - interval '24 hours'` is at or above the cap. The cap defaults to **90** (D-3, U-2) and is stored in a
  one-row config table or as a function constant set by migration. The backend maps that SQLSTATE to `429` + `Retry-After`
  and logs outcome `rate_limited_global` → alert AC-24(c). The cap then holds across instances and restarts. *AC-15,
  AC-24.* Test: local stack, insert 90 rows, the 91st insert as `enquiry_writer` fails with `P0429`.
- **SR-19 Cloud Run limits (DO).** `--max-instances 3`, `--min-instances 0`, `--concurrency 40`,
  `--timeout 30`, `--cpu 1 --memory 512Mi`, request-based billing. *NFR cost.*

### 7.4 Database — Supabase (BE writes migrations; DO applies; user owns org)

- **SR-20 Table shape.** `private.enquiries(id uuid primary key, name text, email text, company text,
  workflow text, ip_hash text, received_at timestamptz not null default now(),
  notification_status text not null default 'pending', notification_attempts smallint not null default 0,
  notified_at timestamptz)`. Add CHECK constraints that mirror AC-9: `char_length(name) between 1 and 100`, `char_length(email) <= 254`,
  `char_length(company) <= 200`, `char_length(workflow) between 1 and 5000`,
  `ip_hash ~ '^[0-9a-f]{64}$'`, `notification_status in ('pending','sent','failed')`. The `id` is
  **generated in the app** (`crypto.randomUUID()`), so no sequences exist and no `RETURNING` is needed.
  Index `(lower(email))` for deletion lookups and `(received_at)` for retention and the cap.
- **SR-21 Schema creation.** `create schema if not exists private;` Then
  `revoke all on schema private from public, anon, authenticated, service_role;`.
- **SR-22 RLS.** `alter table private.enquiries enable row level security;`
  `alter table private.enquiries force row level security;` Add **no** policies for `anon`,
  `authenticated`, `public` or `service_role`. *AC-29.*
- **SR-23 Revoke table and function privileges.**
  ```sql
  revoke all on all tables    in schema private from public, anon, authenticated, service_role;
  revoke all on all functions in schema private from public, anon, authenticated, service_role;
  alter default privileges in schema private revoke all on tables    from public, anon, authenticated, service_role;
  alter default privileges in schema private revoke execute on functions from public, anon, authenticated, service_role;
  ```
  *AC-29.*
- **SR-24 The role.** No password in the migration:
  ```sql
  create role enquiry_writer with login noinherit nosuperuser nocreatedb nocreaterole
    noreplication nobypassrls connection limit 10;
  alter role enquiry_writer set statement_timeout = '5s';
  alter role enquiry_writer set idle_in_transaction_session_timeout = '10s';
  alter role enquiry_writer set lock_timeout = '2s';
  ```
  Do not grant it membership of any role. *AC-30.*
- **SR-25 Exact grants** (column-level; the amended AC-30 per D-1):
  ```sql
  grant usage on schema private to enquiry_writer;
  grant insert (id, name, email, company, workflow, ip_hash) on private.enquiries to enquiry_writer;
  grant select (id) on private.enquiries to enquiry_writer;      -- required by UPDATE ... WHERE id = $1
  grant update (notification_status, notification_attempts, notified_at) on private.enquiries to enquiry_writer;
  ```
  Grant nothing on `received_at` (T-20). No DELETE, TRUNCATE, REFERENCES, TRIGGER, or
  privileges in any other schema. *AC-30.*
- **SR-26 Policies scoped to the role.**
  ```sql
  create policy enquiry_writer_insert on private.enquiries for insert to enquiry_writer
    with check (notification_status = 'pending' and notification_attempts = 0 and notified_at is null);
  create policy enquiry_writer_select_recent on private.enquiries for select to enquiry_writer
    using (received_at > now() - interval '1 hour');
  create policy enquiry_writer_update_status on private.enquiries for update to enquiry_writer
    using (received_at > now() - interval '1 hour')
    with check (notification_status in ('sent','failed'));
  ```
  *AC-30.*
- **SR-27 Permission tests** (QA, local stack, in CI if feasible). As `enquiry_writer`:
  `select * from private.enquiries`, `select email …`, `delete …`, `truncate …`, `drop table …`,
  `insert … (received_at) …`, `update … set name = …`, `create table private.x …`, and
  `select * from auth.users` → **all fail**. `insert` and `update … set notification_status='sent' where id=$1` succeed.
  `select id` succeeds only for rows from the last hour. As `anon` and `authenticated`: every DML fails.
  `has_schema_privilege('anon','private','USAGE')` is false. Also run
  `select has_function_privilege('anon', p.oid, 'EXECUTE') from pg_proc p join pg_namespace n
  on n.oid = p.pronamespace where n.nspname = 'private'` and expect every row false.
  *AC-29, AC-30.*
- **SR-28 Retention job.** `pg_cron` job created by migration, daily:
  `delete from private.enquiries where received_at < now() - interval '12 months'`. The job command
  contains no secrets. *AC-32.*
- **SR-29 Migrations only.** Every object above lives in `supabase/migrations/*.sql`. Do not edit the
  dashboard schema. `supabase migration list` shows no drift (AC-31). `supabase/config.toml` keeps
  `[api] schemas` **without** `private`, and the committed `config.toml` contains only
  `env(...)` references, no literal secrets (verified clean today). `seed.sql`, if any, contains only
  obviously fake data (`@example.com`).
- **SR-30 Queries.** Use parameterised queries only (`$1…$n`), with schema-qualified names. No
  string concatenation or template literals inside SQL and no dynamic identifiers. Test: a grep in CI or review finds no
  `` query(` `` with `${`. Use a single library (`pg` is preferred: it has no native deps; do not use `pg-native`).
  In Supavisor transaction mode, use unnamed statements only.

### 7.5 Supabase project and organisation (user / DO under Ops gate)

- **SR-31 Data API.** Disable the Data API for the project (Settings → API), since nothing uses it.
  If that toggle is unavailable, the exposed schemas stay exactly `public, graphql_public`, and
  `private` is never added. QA's AC-29 probe (`/rest/v1/enquiries`, `Accept-Profile: private`,
  `/graphql/v1` introspection) returns an error and no rows. *AC-29.*
- **SR-32 Auth off.** Supabase Auth is unused, so disable new-user sign-ups and all providers.
  The anon key then cannot mint `authenticated` sessions (defence in depth).
- **SR-33 Security Advisor.** The dashboard Security Advisor / `supabase db lint` shows no ERROR-level
  findings after migration. Record the result in `test-report.md`.
- **SR-34 TLS.** Enable **"Enforce SSL on incoming connections"**. The backend connects to the
  **pooler** (transaction mode, port 6543) with certificate verification on:
  `ssl: { rejectUnauthorized: true, ca: <Supabase root CA bundled in the image> }` (the CA
  cert is public, from the dashboard) or `sslmode=verify-full`. **`rejectUnauthorized: false` is
  forbidden.** Do not rely on `sslmode=require`: node-postgres is moving to libpq semantics, where
  `require` does not verify the certificate. Test: the backend fails to connect when given a wrong CA.
  Connect timeout 5 s (NFR). *AC-30.*
- **SR-35 Org security.** The org is company-owned (OQ-18) with **MFA enforced** for all members, at
  least 2 Owners, and everyone else at the lowest role that works. The `postgres` password is stored only in a
  password manager. The **service-role / secret API key is never copied anywhere** (not to GCP, GitHub, or `.env`).
  The Supabase CLI access token is personal and is revoked when someone leaves.
  Sign the DPA. Record all of this in `release.md`.
- **SR-36 Setting the `enquiry_writer` password.** Generate at least 32 random bytes (base64url). Set it with `psql`
  `\password enquiry_writer`, which sends a SCRAM verifier, so the plaintext never reaches the server or logs. **Do not**
  run `ALTER ROLE … PASSWORD '…'` in the dashboard SQL editor, because the editor keeps query history
  and snippets. Write the full pooler URI (`postgresql://enquiry_writer.<ref>:<pw>@…:6543/postgres`)
  directly into Secret Manager from stdin (`gcloud secrets versions add … --data-file=-`), so it
  stays out of shell history and chat.

### 7.6 Notification email — Resend (BE, DO)

- **SR-37 Fixed recipients.** `to` and `from` come from deploy-time config (`NOTIFY_TO`,
  `NOTIFY_FROM` on the verified subdomain, e.g. `notifications@notify.frontierdeploy.co`). They are
  **never** derived from the request. `reply_to` is the single SR-6-validated address, passed as one string
  and never split. Send no `cc`/`bcc` and no custom `headers`. Auto-ack (AC-19) stays off. Enabling it
  requires a new SecOps review. *AC-17, AC-19.*
- **SR-38 Content.** Send a `text` body only. Do **not** set Resend's `html` field. Build the subject as
  `New enquiry: <name> (<company>)` after a **second, independent** pass that strips every
  `\r`, `\n` and control/bidi character, then truncate to 150 chars. The body starts with a line such as
  "Submitted via the website form — content is unverified" and includes the enquiry id and the four
  fields, plus no IP or hash. Test: mailer unit tests receive raw `\r\nBcc:` and `<script>` directly,
  bypassing validation, and the generated payload has a single-line subject, no `html`, and only one
  recipient. *AC-17.*
- **SR-39 API call.** POST `https://api.resend.com/emails` (constant), `Authorization: Bearer`
  from Secret Manager, `Idempotency-Key: <enquiry id>`, so a retry can never send twice. Each attempt
  has a 4 s timeout, at most 2 attempts within the SR-9 deadline, and `redirect: 'error'`.
  Do not add the `resend` SDK; `fetch` is enough (fewer deps). *AC-17, AC-18.*
- **SR-40 Outbound allow-list (SSRF).** The backend makes outbound connections only to the three constant
  hosts (siteverify, Resend, the pooler host from the secret). No URL, host or DNS name is
  derived from request data. No MX/DNS lookup on the submitter's domain. Every fetch uses `redirect: 'error'`.
  Test: grep shows `fetch(` only with the two constants.

### 7.7 Logging, errors and PII (BE)

- **SR-41 One structured line per request.** JSON to stdout with
  `{severity, outcome, enquiryId?, latencyMs, status, xffCount, captchaErrorCodes?, dbCode?, providerStatus?}`.
  Outcomes: the AC-22 set plus `rate_limited_global`, `notify_failed`, `forbidden_origin`,
  `unsupported_media_type`, `too_large`. *AC-22.*
- **SR-42 Redaction by allow-list.** Turn off Fastify's default request/response logging
  (`disableRequestLogging: true`), or configure pino serializers so that only `method` and `routerPath`
  are logged. Never log the body, headers, query string, `request.ip`, XFF values, the token, the
  connection string or env/config objects. Set pino `redact` as a second layer for `req.headers`, `body`,
  `*.email`, `*.name`, `*.workflow`, `*.company`, `*.token`, `*.turnstileToken`,
  `*.connectionString`, `*.password`. *AC-22.*
- **SR-43 Third-party error objects.** Never log a raw `pg` error. Its `detail` contains
  `Failing row contains (…)`, which includes PII, and `where`/`query` may include values. Log only
  `err.code` (SQLSTATE) and a fixed classification. Never log a Resend/Cloudflare **response
  body**, which can echo addresses. Log only the HTTP status and the provider error *code/name*. Unit test: force
  a CHECK violation and assert the captured log output contains no field value.
- **SR-44 Crash handling.** `uncaughtException`/`unhandledRejection` handlers log the error class and
  the stack **without** request data, then exit (Cloud Run restarts the instance).
- **SR-45 Test for PII leakage.** A Vitest test submits a canary (`name: "CANARY_NAME_8f3e"`,
  email `canary-8f3e@example.com`, a workflow canary) through success, 400, 429, Turnstile-fail,
  DB-fail and notify-fail paths. The captured stdout/stderr contains **none** of the canaries and no
  `X-Forwarded-For` value. *AC-22.*
- **SR-46 No PII to third parties beyond the disclosed processors.** The backend has no analytics, APM or
  error-tracking SDK (Sentry etc.) without a SecOps review. The frontend sends PII only in the POST
  body to `/api/enquiries` and never in a URL, `localStorage` or console. *NFR Privacy.*

### 7.8 API response headers (BE)

- **SR-47 Headers on every backend response**, including 4xx/5xx/404/405/413/415 and `/api/healthz`, set in
  an `onSend` hook so error paths are covered:
  ```
  Content-Type: application/json; charset=utf-8
  Cache-Control: no-store
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Cross-Origin-Resource-Policy: same-origin
  X-Robots-Tag: noindex
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  ```
  Send no `Server` version, no `X-Powered-By` and no `Access-Control-*`. 429 also carries `Retry-After`. *NFR Security, SEO.*
  Test: inject one request per status class and assert the full header set.

### 7.9 Secrets (DO, BE)

- **SR-48 Secret inventory.** Four Secret Manager secrets, with user-managed replication in
  `asia-south1`: `api-db-url` (the enquiry_writer pooler URI), `api-resend-key`, `api-turnstile-secret`,
  `api-iphash-key` (at least 32 random bytes). The Resend key is **sending access only, restricted to the
  notify domain**. Mount them in Cloud Run with `--set-secrets ENV=secret:<version>`, using a **pinned version number**
  rather than `latest`, so revisions are reproducible and a rotation is an explicit deploy. *AC-21.*
- **SR-49 Config hygiene (BE).** Secrets are read from env only. `backend/.env.example` holds dummy values.
  `.dockerignore` and `.gitignore` in `backend/` exclude `.env*` (except `.env.example`), `*.pem`,
  `*.key` and `.npmrc`. On startup in production, exit non-zero if any secret is missing or empty, or
  if a test value is present (SR-12). No secret ever goes in GitHub (secrets or variables), the image, `supabase/`,
  or the frontend. *AC-21, AC-S7, AC-S9.*
- **SR-50 Rotation procedure** (written by SRE in `release.md`/the runbook). Rotate yearly and immediately on suspected leak:
  Resend: create a new key, add a secret version, deploy the pinned version, verify, revoke the old key, disable the old version.
  Turnstile: Cloudflare "rotate secret" with the grace window, then the same flow. DB: `\password` (SR-36),
  new version, deploy; the old password is invalid at once, so do it in a quiet window. IP-hash
  key: rotate yearly; this breaks correlation of old hashes, which is acceptable.
- **SR-51 Audit.** Enable Cloud Audit **Data Access** logs (`DATA_READ`) for Secret Manager, so that every
  secret read is attributable. (DO)

### 7.10 Alerting (DO, SRE)

- **SR-52 Alerts.** Log-based metrics and alert policies to the OQ-2 channel for
  `outcome="notify_failed"` (AC-24a), the 5xx rate (AC-24b), `outcome="rate_limited_global"` (AC-24c), and **a
  spike of `captcha_failed` or `spam_honeypot`** (above 50 per hour), so that attacks are visible.
  SRE runbook: a weekly query for `notification_status <> 'sent' and received_at < now() - interval '15 minutes'`,
  run by an org owner, to catch rows stranded at `pending` (D-4).

### 7.11 Frontend (FE, DO for nginx/CI)

- **SR-53 CSP change** in `frontend/security-headers.conf` (PR #7) and the identical `EXPECTED_CSP` in
  `.github/workflows/ci.yml`. Change exactly two directives:
  ```
  script-src 'self' https://challenges.cloudflare.com;
  frame-src https://challenges.cloudflare.com;
  ```
  All other directives stay as they are (`connect-src 'self'`, `style-src 'self'`, `form-action 'self'`,
  `frame-ancestors 'none'` …). **No `'unsafe-inline'` or `'unsafe-eval'` anywhere.** Add
  `https://challenges.cloudflare.com` to `connect-src` (or a style source) **only** if a browser
  `securitypolicyviolation` listener shows a real violation during QA, and record the evidence. Any
  `style-src` relaxation needs SecOps sign-off. If PR #7 is not merged when this ships, task 001
  must not introduce a CSP of its own; it must rebase on #7. Owners: DO for the files, FE to verify in the browser.
- **SR-54 No secrets or Supabase in the bundle.** The only `VITE_*` variable is `VITE_TURNSTILE_SITE_KEY`.
  CI greps `frontend/dist` for `supabase.co`, `eyJ`, `sb_secret_`, `sb_publishable_`, `postgres://`,
  `postgresql://`, `re_` + 20 alphanumerics and the test site keys, and fails on any hit. *AC-S7, AC-S9.*
- **SR-55 Rendering.** Server error text is not rendered. The FE maps field keys to its own copy, and React text
  nodes only. No `dangerouslySetInnerHTML` (also for `/privacy`). External links use
  `rel="noopener noreferrer"`. The form uses `fetch` with `credentials: 'same-origin'`,
  `Content-Type: application/json`, `redirect: 'error'` and a 15 s `AbortController` timeout. *AC-1, AC-5.*
- **SR-56 Dev proxy only in dev.** The Vite `server.proxy` for `/api` targets `http://localhost:<port>`.
  Do not set `server.host` (P-2 in 002: the dev server must stay on localhost).
- **SR-57 Third-party scripts.** Turnstile is the only third-party origin. Load it only when the contact
  section nears the viewport or the form gets focus, not on `/privacy`. No analytics or tag managers.

### 7.12 Cloud Run, LB and IAM (DO)

- **SR-58 Ingress.** `--ingress internal-and-cloud-load-balancing` on the backend service from
  its **first** deploy. `--allow-unauthenticated` (allUsers → `roles/run.invoker`) is
  **required** for a public serverless NEG without IAP and is safe **only** together with this ingress setting.
  Disable the default `run.app` URL (`--no-default-url`) where the gcloud/Cloud Run version supports it. *AC-20.*
  Test: `curl https://<backend>.run.app/api/healthz` → 403/404. Via the LB → 200.
- **SR-59 CI guard.** After each deploy, the backend workflow reads
  `metadata.annotations["run.googleapis.com/ingress"]` and **fails** unless it is
  `internal-and-cloud-load-balancing`. It also checks that `GET https://frontierdeploy.co/api/healthz` returns 200 and reports
  the deployed SHA. If the project sits in a GCP Organization, consider the org-policy constraint
  `constraints/run.allowedIngress` once the frontend service is also LB-only (user decision, after task 002 §6(c)).
- **SR-60 URL map.** Add a path matcher for hosts `frontierdeploy.co` and `www.frontierdeploy.co` with a path rule
  `/api/*` → the **new** API backend service (distinct name, D-9). The default service stays the
  frontend. Export the URL map (`gcloud compute url-maps export`) before and after and attach the diff to
  `release.md`. Do not enable LB request logging sampling above the default without updating the
  privacy disclosure (R-6).
- **SR-61 Runtime SA.** A new `frontier-ai-api-run@<project>.iam.gserviceaccount.com` with **no
  project-level roles**, only `roles/secretmanager.secretAccessor` on the four secrets
  (resource-level bindings). It is **not** the default compute SA. Stdout logging needs no role.
  Test: `gcloud projects get-iam-policy` shows no binding for it, and
  `gcloud secrets get-iam-policy <each>` shows it.
- **SR-62 Backend deployer SA (CI).** A **dedicated** `gh-api-deployer@` (do not reuse the
  frontend deployer) with:
  - `roles/run.developer` **on the backend Cloud Run service only** (resource-level). DevOps creates the
    service once by hand under the Ops gate with ingress, SA, secrets and limits. CI only runs
    `gcloud run deploy --image`, which keeps those settings.
  - `roles/iam.serviceAccountUser` **on the runtime SA only** (resource-level, never project-level).
  - `roles/artifactregistry.writer` on the AR repository.
  - **Not** `run.admin`, not `secretmanager.*`, not `iam.*Admin`, not Editor/Owner.
  Turn on **tag immutability** on the AR repo so a pushed SHA tag cannot be overwritten. The frontend's
  existing deployer must **not** gain rights on the backend service, and the reverse also holds (supports AC-S4 independence).
- **SR-63 WIF scoping.** Bind `roles/iam.workloadIdentityUser` on `gh-api-deployer@` only to a principalSet for
  the backend workflow: add the attribute mapping `attribute.workflow_ref=assertion.job_workflow_ref` and bind
  `principalSet://iam.googleapis.com/projects/<num>/locations/global/workloadIdentityPools/<pool>/attribute.workflow_ref/<owner>/<repo>/.github/workflows/backend-build-deploy.yml@refs/heads/main`.
  The provider-level condition (002 finding (d)) must include
  `assertion.repository_id=='<ID>' && assertion.ref=='refs/heads/main' && assertion.event_name=='push'`.
  If (d) already pins `job_workflow_ref` to `build-and-push.yml`, **extend** it to allow exactly the two
  workflow files, not a wildcard. Test: a `workflow_dispatch` or a branch run of the workflow cannot
  obtain a token.
- **SR-64 Workflow permissions.** Top level: `permissions: contents: read`. `id-token: write` goes **only** on
  the deploy job. The test/build job has none. Triggers are `push` to `main` with
  `paths: ["backend/**", ".github/workflows/backend-build-deploy.yml"]`, plus a PR check job
  (no id-token, no secrets). Never use `pull_request_target`. `concurrency` group per workflow. *AC-25.*
- **SR-65 Action pinning.** Every `uses:` is pinned to a full commit SHA with the tag in a comment (as in PR #7).
  Checkout uses `persist-credentials: false`. Repo variables go through `env:`, not inline `${{ }}` in
  `run:` scripts. Nothing echoes env or `gcloud auth print-access-token`.
- **SR-66 Deploy uses the immutable SHA tag**, and the pre-deploy serving revision is recorded for
  rollback (mirror PR #7's `build-and-push.yml`). *AC-25, AC-S5.*

### 7.13 Container and dependencies (BE Dockerfile, DO CI)

- **SR-67 Image.** Multi-stage. The runtime base is pinned **by digest** (tag in a comment):
  `gcr.io/distroless/nodejs<NN>-debian12:nonroot` (preferred: no shell or npm) or
  `node:<NN>-alpine` with `USER node`. `<NN>` is per D-2/U-1. Set `NODE_ENV=production`. Copy only `package*.json`,
  `src/` and the CA cert. No tests, `.env*`, `.git` or `node_modules` from the host. Listen on `$PORT`. Runs as a
  non-root UID. Test: the CI container smoke test asserts `id -u != 0` (or the distroless nonroot UID 65532) and the SR-47 headers.
- **SR-68 Install.** `npm ci --omit=dev --ignore-scripts` in the image and `npm ci --ignore-scripts` in CI.
  A dependency that needs an install script needs SecOps approval. Commit the lockfile (v3 with `integrity`).
- **SR-69 Minimal runtime deps.** Expected: `fastify`, `pg`, and optionally one small LRU/IP utility.
  Use built-in `fetch`, `crypto` and `net` for the rest. **No** `@supabase/*`, `resend` SDK, `axios`,
  `dotenv` in production, or `@fastify/cors`. Every additional runtime dep is justified in the PR (purpose, weekly
  downloads, maintenance, last release) and gets SecOps review.
- **SR-70 Audit gate.** The PR and deploy jobs run `npm audit --omit=dev --audit-level=high` in `backend/`
  and fail on high/critical. A full `npm audit` is reported (it is not a gate for dev deps, matching 002).
- **SR-71 Dependabot.** Add `backend/` npm, the backend Docker base, and the new workflow to
  `.github/dependabot.yml` (from PR #7).
- **SR-72 Secret scanning.** GitHub secret scanning **and push protection** are enabled before the first
  backend PR (002 recommendation (b)). (user / DO under gate)

### 7.14 Privacy and data-subject rights (SRE runbook, user)

- **SR-73 Deletion procedure** (runbook, run by an org owner):
  `delete from private.enquiries where lower(email) = lower($1) returning id, received_at;`, run through
  `psql` or the SQL editor with the address typed once (it is not secret, but do not save the snippet).
  Then: delete the matching notification emails from the team inbox, delete or confirm the retention of the Resend
  log entries, and record the request date and ids (no PII) in a deletion log. State that backups
  expire within about 7 days. Response deadline: per DPDP/GDPR (one month). *NFR Privacy, D-6.*
- **SR-74 Retention outside the DB.** Set an inbox retention rule of at most 12 months for notification mail.
  Document Resend's log retention. Disclose 30-day platform request logs (D-5, D-6).
- **SR-75 Privacy notice and policy** list Google Cloud, Supabase (DPA, possible support access from
  outside India), Resend (US), Cloudflare Turnstile (IP/browser signals), and the mail host. They list the IP hash
  and platform-log IP retention. Whether a cookie banner is needed for Turnstile is a counsel/user call (U-5).
  Turnstile is generally treated as strictly necessary security processing and sets no marketing cookies.

---

## 8. AC ↔ SR map

| AC | SRs |
|---|---|
| AC-S7, AC-S9 | SR-12, SR-49, SR-54 |
| AC-1, AC-5 | SR-55 |
| AC-9 | SR-5, SR-6, SR-7, SR-8 |
| AC-10 | SR-1, SR-3, SR-7 |
| AC-11 | SR-2, SR-4 |
| AC-12 | SR-8, SR-14 |
| AC-13 | SR-14 |
| AC-14 | SR-10, SR-11, SR-12, SR-13 |
| AC-15 | SR-15, SR-16, SR-17, SR-18 |
| AC-16 | SR-20, SR-30, D-8 |
| AC-17 | SR-5, SR-6, SR-37, SR-38, SR-39 |
| AC-18 | SR-9, SR-39, SR-52, D-4 |
| AC-19 | SR-37 |
| AC-20 | SR-58, SR-59, SR-60 |
| AC-21 | SR-48, SR-49, SR-50, SR-51, SR-61 |
| AC-22 | SR-41–SR-45 |
| AC-24 | SR-18, SR-52 |
| AC-25, AC-S4, AC-S5 | SR-62–SR-66 |
| AC-29 | SR-21, SR-22, SR-23, SR-27, SR-31, SR-33 |
| AC-30 | SR-24, SR-25, SR-26, SR-27, SR-34 (with the D-1 amendment) |
| AC-31 | SR-29, SR-36 |
| AC-32 | SR-28 |
| NFR Security/Privacy | SR-19, SR-35, SR-46, SR-47, SR-53, SR-57, SR-67–SR-75 |

## 9. Decisions for the user

- **U-1 (before build)** Backend Node major: **24 LTS** (recommended for stability, EOL 2028-04) or
  26 LTS (matches the frontend build stage). Node 22 goes EOL on 2027-04-30 (D-2).
- **U-2 (before build)** Global cap of **90 per day** while on the Resend free tier, or move to a paid Resend plan and
  keep 200 (D-3).
- **U-3** Rename the Cloud Run service to `frontier-ai-api`, or keep `frontier-ai-backend` and give the
  LB resources distinct names (D-9).
- **U-4** Optional: Supabase Network Restrictions plus a static Cloud Run egress IP (Cloud NAT), at a small
  monthly cost, for v1 or later (R-5).
- **U-5** Cookie banner for Turnstile: counsel's call. Also accept the residual risks R-1 to R-7.
- **U-6** Accept the D-1 wording change to AC-30 and the D-4 interpretation of AC-18.

## 10. Pre-existing items relevant to this task (not introduced by it)

- Frontend `run.app` bypass is still open (CLAUDE.md). It is out of scope, but it blocks SR-59's org policy.
- PR #7 (headers, SHA-pinned actions, WIF hardening recommendations) is unmerged. SR-53, SR-63 and SR-65
  assume it. Merge #7 before task 001's frontend and CI changes, or rebase onto it.
- 002 finding (d), WIF provider condition breadth, is still open. SR-63 depends on it.
- 002 P-1: a personal email in git history (commit 83c1a68).
- The local `supabase/.temp/` contains `start-secrets/` and is correctly git-ignored
  (`git check-ignore` verified). Keep it that way when `supabase/` is first committed.
- Secrets sweep of the working tree (excluding `node_modules`, `dist`, `.git`): no keys, JWTs,
  connection strings or Turnstile keys found. `supabase/config.toml` uses only `env(...)` references.

---

## Diff review (2026-12-19)

- Phase: SecOps **diff review**. Reviewer: secops-engineer. Scope: the uncommitted working tree on
  `feature/lead-capture-backend` vs `main` @ `bc577f2` (tracked diff plus untracked `backend/`, `supabase/`,
  the two new workflows, frontend tests/e2e/privacy). `node_modules`/`dist` were excluded.
- Inputs: this file §1–§10, `requirements.md`, `test-report.md` (B-1…B-5), `release.md` (frontend + backend
  infra runbook), and the current GCP facts supplied by the orchestrator (frontend runtime SA, CI SA without
  actAs on the default compute SA, tightened `github-provider` condition, pool-wide `attribute.repository`
  binding for `github-actions-ci@`, default compute SA still holding project `storage.objectViewer`).
- Commands run (read-only): `git diff`, greps (secrets, sinks, pins, `${{ }}` in `run:`), lockfile
  install-script scan, `npm audit --omit=dev` + `npm audit` in `backend/` and `frontend/`, `openssl x509` on the
  vendored CA, `docker build backend/` + `docker export` file listing (image removed afterwards).
- **Verdict: PASS WITH FINDINGS.** The backend code meets all of its SRs. The DB migrations meet theirs. The
  workflows and runbook implement the IAM/WIF model correctly, and the D-B2 reasoning about not mapping
  `attribute.repository` is correct. No finding is critical. No finding introduced by this change is high.
  One **pre-existing** condition is now high impact because of this change: `main` is unprotected, so any repo
  writer can mint the backend deployer token (P-1). It needs a user decision before Gate 2 executes the backend
  infra. It does not block merging the code.

### D.1 SR verification (BE / FE / DO-owned)

MET = implemented and evidenced in code/config. N/A-cloud = only verifiable in GCP/Supabase/GitHub after Gate 2;
the runbook step is cited and was reviewed in D.3.

| SR | Status | Evidence |
|---|---|---|
| SR-1 | MET | `backend/src/app.js:233-245` (405 + `Allow`, `exposeHeadRoute:false`), `:206-209` JSON 404; no CORS anywhere. CI `backend-test.yml:196-203` |
| SR-2 | MET | `app.js:69-75` exact `includes`, absent/`null` rejected, `Sec-Fetch-Site` must be `same-origin`; `config.js:148,154-156` (localhost only when not production) |
| SR-3 | MET | `app.js:56-66,151-153` (only `application/json` ± `charset=utf-8`), `:129` text/plain parser removed; fastify `5.12.10` (≥ 5.3.2) |
| SR-4 | MET | no `@fastify/cors`; `app.js:168-176` strips `access-control-*` on every response |
| SR-5 | MET | `validation.js:21-32` (`additionalProperties:false`), `app.js:119-121` Ajv `removeAdditional:false, coerceTypes:false, useDefaults:false, allErrors:true`; `validation.js:35-39,92-141` NFC/trim, code points, C0/C1/bidi/LS/PS rejection; token ≤ 2048 at `:139` |
| SR-6 | MET | `validation.js:63-80` ASCII dot-atom, ≤ 254/64, LDH labels, punycode TLD, domain lower-cased; no DNS |
| SR-7 | MET | `app.js:113-115` bodyLimit 16384, proto/constructor poisoning `error`; declared-length 413 before parse `:154-157` |
| SR-8 | MET | `app.js:212-229` fixed bodies; `messages.js` canonical strings; never echoes (CI `backend-test.yml:181,188`) |
| SR-9 | MET | Order in `app.js:140-165,248-336`; 12 s deadline + `budget()` reserve; no work after `reply.send` |
| SR-10 | MET | `turnstile.js:25-67`: constant URL, `idempotency_key`, `success`/`hostname`/`action`/`challenge_ts` (300 s, 60 s future skew); codes sanitised, token never logged |
| SR-11 | MET | `turnstile.js:33-47` 3 s, `redirect:'error'`, `readCapped` 16 KB (`http.js:6-28`), non-200/parse error → 503 |
| SR-12 | MET | Backend: `config.js:94-97` refuses test secrets in production (CI `backend-test.yml:242-245`). Frontend: `build-and-push.yml:42-54` refuses empty/`[123]x0000*` before auth; `:108-124` scans the pushed image for test keys |
| SR-13 | MET | `frontend/src/lib/turnstile.js:6` explicit render, created via `createElement` (no inline script); token only in the JSON body; `Contact.jsx:197` `reset()` after every response; lazy start `Contact.jsx:96-116,270` |
| SR-14 | MET | `app.js:262-265` fresh UUID + 250–750 ms delay, counted by the attempt limiter; FE `Contact.jsx:329-337` (`aria-hidden` wrapper, `tabIndex=-1`, `autoComplete=off`), `index.css:221-228` off-screen |
| SR-15 | MET | `app.js:116` `trustProxy:false`; `clientIp.js:83-91` hop from right (configurable, `net.isIP`, `unknown` bucket); `xffCount` logged |
| SR-16 | MET | `rateLimit.js` bounded LRU (10 000 keys, ≤ limit+1 timestamps/key); IPv6 /64 `clientIp.js:73-74`; `app.js:285-289,310`. See N-6 (check/record race) |
| SR-17 | MET | `app.js:149,161-163` counted before 415/403 and before Turnstile/DB |
| SR-18 | MET | `20261219100200_global_daily_cap.sql:39-73` SECURITY DEFINER, `search_path=''`, advisory xact lock, `P0429`, EXECUTE revoked; cap row = 90; `db.js:38`, `app.js:303-305`; startup equality check `server.js:13-21,54-63` |
| SR-19 | MET (config) | `backend-build-deploy.yml:182-184`; drift check `:201`. N/A-cloud until deployed |
| SR-20 | MET | `20261219100000_private_enquiries.sql:8-41` (stricter than spec: char CHECKs, email shape, notified consistency) |
| SR-21 – SR-23 | MET | same file `:5-6,44-53` (also sequences) |
| SR-24 | MET | `20261219100100_enquiry_writer_role.sql:9-27` (`noinherit`, conn limit 10, timeouts, `search_path=''`; nosuperuser/noreplication/nobypassrls are defaults and asserted by DB tests) |
| SR-25 / SR-26 | MET | same file `:30-47`, verbatim |
| SR-27 | MET | QA ran the DB suite: 42501 asserted per statement (test-report §5) |
| SR-28 | MET | `20261219100300_retention_job.sql:5-30`; no secrets; EXECUTE revoked. Verify the first prod run (N-9) |
| SR-29 | MET | 4 timestamped migrations; `config.toml:13` schemas `public, graphql_public`; only `env(...)` refs; `.temp`/`.branches` ignored (`git check-ignore` verified) |
| SR-30 | MET | `db.js:11-16` parameterised, schema-qualified, unnamed; `pg` only |
| SR-31 – SR-33 | N/A-cloud | runbook Step 1.2–1.3; local `supabase db lint` clean (QA). Local `config.toml` has `enable_signup = true`, which is irrelevant to prod (the dashboard setting governs; do not `supabase config push`) |
| SR-34 | MET | `config.js:107-122,168` + `db.js:56-60` `rejectUnauthorized:true`, `servername`, URL `sslmode` ignored, `disable` refused in prod; CA bundled `backend/certs/supabase-ca.crt`; wrong-CA test (QA). Provenance check in D.4 |
| SR-35 / SR-36 | N/A-cloud | runbook Step 1.1, 1.4 (`\password`, session pooler `verify-full`), Step 2 (stdin, `read -rs`, builtin `printf`): correct |
| SR-37 | MET | `config.js:130-134` fixed to/from (from must be `@*.frontierdeploy.co` in prod); `mailer.js:41-64` single `reply_to`, no cc/bcc/headers |
| SR-38 | MET | `mailer.js:14-34,41-55` text only, independent strip pass, 150-cp subject, "Unverified website submission" banner, no IP/hash |
| SR-39 | MET | `mailer.js:72-117` constant URL, `Idempotency-Key` = id, 4 s, ≤ 2 attempts, `redirect:'error'`; no SDK |
| SR-40 | MET | only two `fetchImpl(` calls, both constants (`turnstile.js:33`, `mailer.js:74`); DB host from the secret |
| SR-41 – SR-44 | MET | `logger.js:32-65` allow-list of keys **and** value patterns (stronger than pino redact); Fastify `logger:false`; `db.js:36-53` code-only; `server.js:24-32` stack frames without message |
| SR-45 | MET | `backend/test/logging.test.js` (QA confirmed stdout/stderr/console canaries); CI container log canary `backend-test.yml:205-209` |
| SR-46 | MET | runtime deps = `fastify`, `pg`; FE PII only in POST body (`Contact.jsx:37-45`), no storage/console |
| SR-47 | MET | `app.js:39-49,168-176` onSend on every path, raw 400 via `clientErrorHandler` `:77-83,122-125`; exact set checked in CI `backend-test.yml:136-155` |
| SR-48 | MET (config) / N/A-cloud | pinned versions `backend-build-deploy.yml:60-63,185`, drift check refuses `latest` `:203-204`; Resend key scoping is a user step |
| SR-49 | MET | `backend/.gitignore`, `backend/.dockerignore` exclude `.env*`, `*.pem`, `*.key`, `.npmrc`; image file list verified (only `package.json`, `src/`, `certs/`, prod `node_modules`); missing/placeholder/test secrets → exit 1 |
| SR-50 | PARTIAL (SRE) | D-B3 + B.6 cover the mechanics; the yearly/leak rotation runbook is still SRE's. See N-8 for the rollback interaction |
| SR-51 | N/A-cloud | runbook Step 3 (correct; etag-protected whole-policy write) |
| SR-52 | NOT MET (SRE/DO) | no log-based metrics/alerts yet (release.md B.8). **Pre-go-live** requirement, because `notify_failed` without an alert means silently lost leads |
| SR-53 | MET | `frontend/security-headers.conf:33` exactly two directives changed; identical `EXPECTED_CSP` `ci.yml:30`; 0 violations in QA/DevOps browser runs |
| SR-54 | MET | `ci.yml:160-172`, `build-and-push.yml:108-124`; `.env*` excluded from the build context |
| SR-55 | MET | no `dangerouslySetInnerHTML`/`innerHTML` in `src`; `enquiry.js:110-117` canonical-only rendering; fetch `credentials:'same-origin'`, `redirect:'error'`, 15 s abort; `/privacy` link is same-origin with `rel="noopener"` (no external links added) |
| SR-56 | MET | `vite.config.js:33-49` proxy only, no `server.host`; proxy target var has no `VITE_` prefix |
| SR-57 | MET | Turnstile only from the contact form; `privacy.jsx` imports no form/Turnstile code; QA confirmed no CF request on `/privacy` |
| SR-58 | MET (config) / N/A-cloud | `backend-build-deploy.yml:179-180` every deploy; bootstrap Step 8 sets `--no-invoker-iam-check` with LB-only ingress |
| SR-59 | MET | drift check `backend-build-deploy.yml:191-211`; LB smoke + run.app refusal `:215-265` |
| SR-60 | MET (plan) | release.md Step 9: host-scoped path matcher, `/api` + `/api/*`, export/validate/import, rollback file |
| SR-61 | MET (plan) | Step 4: no project roles, accessor per secret; workflow refuses runtime SA = deployer or non-project SA `:79-83` |
| SR-62 | MET (plan) | Steps 5, 6, 8: own AR repo with immutable tags (D-B1, better than spec), AR writer on that repo, `serviceAccountUser` on the runtime SA only, `run.developer` on the service only |
| SR-63 | MET (plan, deviation accepted) | Step 7: separate provider instead of extending the frontend condition (D-B2). The condition pins repo id, owner id, ref, event and `job_workflow_ref`; the binding is by `attribute.job_workflow_ref`. See D.3 and N-3 |
| SR-64 | MET | `backend-build-deploy.yml:15-16,39-41` id-token on deploy job only; `backend-test.yml` `contents: read`; no `pull_request_target`; concurrency set |
| SR-65 | MET | every `uses:` is SHA-pinned (grep found no unpinned ref); `persist-credentials:false`; no `${{ }}` inside any `run:` script (vars go through `env:`) |
| SR-66 | MET | deploy by digest `:141-150,175`; previous revision recorded `:153-162`; rollback text `:267-281` |
| SR-67 | MET | `backend/Dockerfile:5,12` both stages digest-pinned, distroless `nodejs24-debian13:nonroot`, `USER 65532:65532` `:20`; CI asserts image user + live uid |
| SR-68 | MET (backend) | `backend/Dockerfile:8` and CI `--ignore-scripts`; lockfile v3 with integrity, all from registry.npmjs.org; backend tree has no install scripts except dev `fsevents` |
| SR-69 | MET | `backend/package.json:19-22` = `fastify`, `pg` |
| SR-70 | MET | `backend-test.yml:79-85` (gate + report); ran today: backend 0 / 0 |
| SR-71 | MET | `dependabot.yml:65-100` (npm + docker `/backend`); new workflows covered by the existing actions entry |
| SR-72 | MET | release.md B.0: secret scanning + push protection enabled |
| SR-73 – SR-75 | N/A (SRE/user) | policy text lists processors, IP-HMAC and 30-day platform logs (`privacyPolicy.js:32-70`); placeholders remain and the status is `draft` (go-live blocker) |

### D.2 B-2 (Turnstile test-key `action` mismatch): assessment and safe fix

- **Current behaviour is secure.** `turnstile.js:59-61` rejects any siteverify response without
  `action === 'enquiry'`. Cloudflare's test secrets return no `action`, so test-key runs always fail
  closed (400 `captcha_failed`). Production is unaffected: real keys echo the widget's `action`.
- **The risk is in the fix.** These variants are **not acceptable**:
  - Skip the check when `action` is absent. In production, a token minted by a widget with no action
    (another page or site using the same site key) would then pass.
  - Skip it on `metadata.result_with_testing_key` alone. That trusts a response field to downgrade a
    check, with no local guard.
  - Add an env flag (e.g. `TURNSTILE_SKIP_ACTION=1`). One mis-set variable in Cloud Run would silently
    disable the check.
- **Required shape of the fix (backend-engineer):**
  1. Decide once in `loadConfig()`:
     `turnstileTestMode = !production && TURNSTILE_TEST_SECRETS.includes(turnstileSecret)`.
     Freeze it into the config. In production it is structurally `false`; production also already refuses
     test secrets (`config.js:95`), so there are two independent locks.
  2. In `verifyTurnstile`, relax **only** this case:
     `config.turnstileTestMode && data.action === undefined && data.metadata?.result_with_testing_key === true`.
     A present but wrong `action` is still rejected in every mode.
  3. Keep the hostname, `success` and `challenge_ts` checks unchanged. `TURNSTILE_EXTRA_HOSTNAMES` stays
     refused in production.
  4. Tests:
     - production config with a test secret → `ConfigError`;
     - production-mode response without `action` → `action-mismatch`;
     - dev with a non-test secret and no `action` → rejected;
     - dev with a test secret and wrong `action` → rejected;
     - dev with a test secret, no `action` and the `metadata` flag → accepted.
- If that is more than the team wants, the documented alternative (README: "test keys cannot complete a
  submission; use the mock harness") is also acceptable. Severity of B-2 itself: Info (functional only).

### D.3 Runbook (release.md Backend infra) — least-privilege review

| Item | Assessment |
|---|---|
| **D-B2 WIF provider `github-backend-provider`, no `attribute.repository` mapping** | **Correct and necessary.** Attributes exist only if the token's provider maps them. The frontend SA's pool-wide `principalSet …/attribute.repository/instantaidev/frontieraideploymentco` therefore cannot match a backend-provider token. The reverse also holds: frontend tokens carry `job_workflow_ref = …build-and-push.yml…` (forced by `github-provider`'s condition), or no such attribute, so they cannot match the backend binding. `google.subject` is mapped (required), and nothing is bound by subject. The condition (repo id **and** owner id, `ref`, `event_name=='push'`, `job_workflow_ref`) is the right set. Residual: the safety depends on a pool-wide invariant (N-3). Approve. |
| Workflow-side invariants | `backend-build-deploy.yml` must never gain `workflow_dispatch`, `pull_request*` or `workflow_call` triggers. Today the provider condition would reject the first two; `workflow_call` keeps `job_workflow_ref` = this file, so the `event_name` pin is what still protects it. Keep the trigger set as is. |
| Deployer SA roles (Steps 6, 8) | `artifactregistry.writer` on the backend repo only, `iam.serviceAccountUser` on the runtime SA only, `run.developer` on the backend service only. **Least privilege for what the workflow does.** `run.developer` has no `setIamPolicy`, so it cannot change invokers. It can change ingress and the default URL, but only through a workflow on `main` that also runs the drift check. The deployer needs no Secret Manager role, because Cloud Run checks the runtime SA. `serviceAccountUser` does not include `getAccessToken`. Approve. |
| Runtime SA (Step 4) | No project roles; `secretAccessor` on each of the 4 secrets. Approve. It is unaffected by the default compute SA's project `storage.objectViewer` (pre-existing P-3), because the backend never runs as that SA (workflow refuses it). |
| Secret Manager (Step 2) | User-managed replication in `asia-south1`. Values from stdin via `read -rs` + builtin `printf` (not in argv/history). Pinned versions (D-B3). Approve. Note N-8. |
| Data Access audit (Step 3) | Correct. The etag in the export prevents a lost-update race. The `diff` must show only the appended block. Approve. |
| `--no-invoker-iam-check` (D-B5) | Acceptable **only** with `internal-and-cloud-load-balancing` + `--no-default-url`, which the bootstrap sets in the same command and every deploy re-asserts. With the default URL disabled, even "internal" VPC callers in this project (which also hosts `academy-*`) have no URL to forge `X-Forwarded-For` through. Approve. |
| Bootstrap with the `hello` image (D-B7) | Acceptable. Two small issues: the image reference is a mutable tag, and for the minutes between Step 9 and the first CI deploy, `/api/*` serves Google's hello page publicly (no SR-47 headers; it shows service/revision names). See N-4. |
| URL map (Step 9) | Correct: host-scoped matcher for the two site hosts with `/api` + `/api/*`. Any other `Host` (e.g. the bare LB IP) still goes to the frontend, so the API is reachable only under the hostnames that the Origin/Turnstile checks expect. CDN off and logging off on the API backend service. The export → validate → import flow has a rollback file. Approve. |
| Cloud Armor reuse (D-B4) | Approve for v1. It adds an edge cap of 500 req/min/IP at no new policy cost. Coupling: any later edit to the frontend policy also changes API protection. Record that in the runbook (N-7). |
| Own AR repo (D-B1) | Approve. Better isolation than the shared repo. Immutable tags + full-SHA tag + deploy by digest. |
| GitHub variables (Step 10) | None of them is sensitive. The workflow validates them before minting credentials (`backend-build-deploy.yml:67-87`). Approve. |

### D.4 Other checks

- **Vendored CA** `backend/certs/supabase-ca.crt`: one self-signed root, `CN=Supabase Root 2021 CA`, `CA:TRUE`,
  KU certSign/CRLSign, valid to 2031-04-26, SHA-256 `80:70:25:AD:…:CA:FA`. This matches the README, which
  records the source URL and the openssl verification against both Mumbai pooler hosts. No private key.
  Provenance is adequate. The README's go-live `cmp` against the project's own dashboard download is the
  required final check (DO, at Step 1.2).
- **`frontend/.env.development`** holds Cloudflare's public always-pass test **site** key. **Acceptable.**
  - It is not secret.
  - `frontend/.dockerignore` excludes `.env*`, so it never enters an image.
  - Vite loads it only in `development` mode, not in `vite build`.
  - The deploy workflow refuses test keys and scans the pushed image for `[123]x0000…`.
  - It is untracked and **not** git-ignored, so it will be committed. That is fine for this content. See N-5
    for `.env.production`.
- **Secrets sweep** (tree minus `node_modules`/`dist`/`.git`/`.temp`): only obvious dummies (`dummy-pw`,
  `FAKE_TEST_PASSWORD_NOT_REAL`, `Sm0keOnlyPassw0rd`) and the CLI's local `postgres:postgres@127.0.0.1:54322`
  default in tests/e2e. No real keys, JWTs, Resend keys or personal emails.
- **Dependencies:**
  - Backend `npm audit --omit=dev`: 0; full audit: 0.
  - Frontend `--omit=dev`: 0.
  - Frontend full audit: 7 findings (3 critical, 1 high, 3 moderate), all dev-only. `tinypool` and
    `@vitest/mocker` are **new**, via `vitest 3.2.7` (N-2). `esbuild`/`vite` dev-server advisories,
    `semver 6.3.1` and `source-map-js 1.2.1` are pre-existing (identical versions in `main`'s lockfile).
  - New frontend devDeps add no install scripts (only `esbuild`/`fsevents`, pre-existing).
- **Images:**
  - Backend: verified by build. Only `package.json`, `src/`, `certs/` (+README) and prod `node_modules` are in
    the image. User `65532:65532`, `NODE_ENV=production`, no shell.
  - Frontend serve stage: unchanged (`nginx-unprivileged` digest-pinned, `USER 101`, `server_tokens off`). The
    `ARG VITE_TURNSTILE_SITE_KEY` lives only in the build stage.
- **Workflow injection:**
  - No `${{ }}` expression inside any `run:` script in the 4 workflows. Values flow through `env:`.
  - `ci.yml` keeps `pull_request` (not `_target`). The reused backend job gets `contents: read` and no
    secrets, which is safe for fork PRs on this public repo.
  - GHA cache scopes are split (`backend-ci` / `backend-deploy`). PR-ref caches are not readable by `main`.
- **Log redaction:** the allow-list logger with value patterns makes PII leakage structurally hard. QA's
  canary test covers stdout/stderr/console. The container smoke test re-checks logs in CI.

### D.5 Findings introduced by this change

| ID | Sev | Where | Impact | Fix | Owner |
|---|---|---|---|---|---|
| N-1 | Info (guidance) | `backend/src/turnstile.js:59-61`, `backend/src/config.js:94-97` | B-2: dev/test keys can never pass. A naive fix could disable the production `action` binding (token farming across widgets, T-17) | D.2: compute test mode in config (`!production && test secret`), relax only when `action` is absent **and** `metadata.result_with_testing_key===true`, plus the listed tests. Or document and keep the mock | backend-engineer |
| N-2 | Low | `frontend/package.json` devDeps `vitest 3.2.7` → `tinypool ≤2.1.1` (2× critical, prototype-pollution → RCE gadget), `@vitest/mocker` (path traversal / mock-registration code injection) | Dev/CI only, never in the bundle or image. It is exploitable only with attacker-controlled test input or an exposed Vitest API/UI server. CI runs PR code anyway, so there is no new trust boundary. The audit is not a gate, by policy | Never run `vitest --ui`/`--api` bound to a non-loopback host. Plan vite ≥ 6 + vitest ≥ 4.1.12 as a tracked follow-up (with the existing esbuild/vite dev-server advisory). The backend already uses vitest 5 | frontend-engineer / qa-engineer |
| N-3 | Low | release.md Step 7 / D-B2; GCP `github-pool` | Both deployer bindings are **pool-wide** attribute principalSets. Isolation holds only while no provider in `github-pool` maps `attribute.repository` or `attribute.job_workflow_ref` under a weaker condition. A future third provider (e.g. for PR previews) could silently inherit frontend or backend deploy rights | Either (a) record the invariant in the runbook and check it in any WIF change, or (b) preferred, zero cost: create the backend provider in its **own pool** (`github-backend-pool`). Then do the planned follow-up: move `github-actions-ci@` to `attribute.job_workflow_ref/…/build-and-push.yml@refs/heads/main` and drop the `attribute.repository` binding. After Step 7, prove that a branch/`workflow_dispatch` run is denied (SR-63 test) | devops-engineer (user decision on a/b) |
| N-4 | Low | release.md Step 8 (`us-docker.pkg.dev/cloudrun/container/hello`) | Mutable tag deployed by an admin. For minutes, `/api/*` serves the hello page publicly without SR-47 headers and shows service/revision names | Pin the hello image by digest in the runbook. Run Steps 9 → 11 back to back (already advised). Optional: create the URL-map route only after the first CI deploy, accepting that the first LB smoke fails once | devops-engineer |
| N-5 | Low | root `.gitignore` | `.env.development` is now committed by design, but `frontend/.env.production` / `.env.production.local` patterns are not ignored. `vite build` **would** load a committed `.env.production`, and a `VITE_*` value there would be inlined into the public bundle | Add `.env.production*` and `.env.*.local` to `.gitignore` (the SR-54 scan remains the backstop) | devops-engineer |
| N-6 | Info | `backend/src/app.js:285-310` | The per-IP accepted limit checks before the Turnstile/DB awaits and records after. Concurrent requests from one IP can exceed 5 by roughly the concurrency, still bounded by the 30-attempt limit, a valid Turnstile token each, and the DB global cap | Accept (in line with R-1), or reserve a slot at check time and release it on failure | backend-engineer (optional) |
| N-7 | Info | release.md D-B4 | Cloud Armor policy is shared with the frontend, so frontend policy edits change API protection | Note in the SRE runbook; revisit with a dedicated API policy if OQ-11 changes | sre-engineer |
| N-8 | Info | `backend-build-deploy.yml:60-63`, SR-50 | Pinned versions: after a rotation disables the old version, rolling back to an older revision fails to start (its pinned secret is disabled) | Rotation runbook: disable old versions only after the new revision is verified, and note that rollback past a rotation needs a fresh deploy | sre-engineer |
| N-9 | Info | `20261219100300_retention_job.sql` | `private.enquiries` has FORCE RLS; the purge runs `security invoker` as `postgres` via pg_cron and relies on Supabase's `postgres` having BYPASSRLS (true locally; QA verified a run) | After the first prod run, check `cron.job_run_details` status `succeeded` (SRE runbook) | sre-engineer |
| N-10 | Low | `.github/workflows/ci.yml` | Frontend unit/e2e suites (incl. the SR-55 "never render server text" and AC-33 parity tests) are not wired into CI. The QA §7 wiring is not applied, so those security-relevant regressions are not gated | Add the `npm test` step (and the e2e job) per test-report §7 | devops-engineer |
| N-11 | Info | `frontend/Dockerfile` build stage / `frontend/.dockerignore` | The build stage now installs test devDeps (Playwright, jsdom) and copies `e2e/`, tests and configs. Nothing reaches the serve stage (verified by QA), but the attack surface of the build grows | Add `e2e`, `src/test`, `**/*.test.*`, `playwright.config.js`, `vitest.config.js` to `.dockerignore`. Optionally use `npm ci --ignore-scripts` (esbuild works via its platform optional dependency) | devops-engineer |

### D.6 Pre-existing findings (not introduced, but relevant now)

| ID | Sev | Where | Impact | Fix | Owner |
|---|---|---|---|---|---|
| P-1 | **High (amplified by this change)** | GitHub `main` unprotected (CLAUDE.md, release.md B.0) | WIF trusts "a push to `main` running this workflow file". Any account with write access (or a leaked PAT) can push a modified `backend-build-deploy.yml` straight to `main`. It mints `gh-api-deployer@`, deploys arbitrary code as `frontier-ai-api-run@` and reads all four secrets: the DB writer credentials, the Resend key (phishing as the company domain, T-14), the Turnstile secret and the IP-hash key. The same path already exists for the frontend. | Before Gate 2 executes Steps 6–11: protect `main` with a ruleset that requires a PR, ≥ 1 approving review (from someone other than the author where possible), the two required checks, no force-push/deletion, and admins included. Stronger: put the deploy job in a GitHub **Environment** `production` with required reviewers and add `assertion.environment=='production'` to the backend provider condition | user (decision) / devops-engineer |
| P-2 | Low | GCP default compute SA has project `storage.objectViewer` (+ `logging.logWriter`) | Any workload that falls back to the default SA can read every bucket in the project. The backend is guarded (explicit SA + workflow check). Other services in the project (`academy-*`) may still use it | Remove `storage.objectViewer` from the default compute SA (or disable the SA) after confirming no workload needs it. Separate Ops task | devops-engineer |
| P-3 | Low | `frontend` dev advisories (`esbuild`/`vite` dev server, `semver 6.3.1` ReDoS, `source-map-js 1.2.1`) | Dev-only | `npm audit fix` (non-breaking) for `semver`/`source-map-js`; vite major upgrade tracked with N-2 | frontend-engineer |
| P-4 | Info | Public repo: `release.md` records project number, org id, LB IP, SA emails, repo/owner ids | Recon value only; none is a credential | Accept, or move the B.0/B.3 identifiers to a private ops note | user |
| P-5 | Info | CLAUDE.md "Known facts" still says PR #7 is unmerged, and the frontend `run.app` bypass is listed | Stale context for agents | Orchestrator to update (this review does not edit CLAUDE.md) | orchestrator |

### D.7 Decisions for the user

1. **P-1:** enable a `main` ruleset (PR + review + required checks) before Gate 2 executes the backend
   infra. Optionally also require a `production` environment approval for deploys.
2. **N-3:** a dedicated WIF pool for the backend (preferred) or the shared `github-pool` with a documented invariant.
3. Approve **D-B1** (own AR repo), **D-B2** (separate provider), **D-B4** (Armor reuse) and **D-B5**
   (`--no-invoker-iam-check` with LB-only ingress). SecOps recommends all four.
4. **B-2:** implement the D.2 fix, or document that test keys cannot complete a local submission.
