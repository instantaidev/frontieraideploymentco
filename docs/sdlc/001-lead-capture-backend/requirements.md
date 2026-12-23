# 001 — Lead-capture backend for the contact form

- Track: **Full** (new behaviour, user input, personal data, new infra)
- Phase: Requirements. Gate 1 was approved on 2026-12-19 (all OQ defaults plus Supabase).
  **Revision 2026-12-19** brings in the UX design (`design.md`), the SecOps design review
  (`security.md`, verdict PASS WITH FINDINGS) and the user decisions listed in the
  Decision log. AC IDs are stable: existing ACs are reworded in place, and new ACs get new IDs.
- Source request: "start building everything as per the plans, the backend".
- Plan status: `plans.md` covers only the static-site deploy to Cloud Run with the
  ALB and GoDaddy DNS. **There is no plan for a backend yet.** This file is the first spec.
- Evidence date: gap analysis run 2026-12-14, files read 2026-12-18 and 2026-12-19.
- **User decision (2026-12-18, hard requirement):** the enquiry backend is a **separate
  backend service** with its own codebase (`backend/`), its own Dockerfile, its own
  Cloud Run service and its own CI build and deploy. It is deployed and rolled back
  independently of the frontend, and the frontend calls it over HTTP. It must **not**
  be served from the frontend nginx container. Third-party form services are therefore
  excluded.
- **User decision (2026-12-18):** **Supabase (Postgres)** is the database for enquiries,
  replacing Firestore. The browser never talks to Supabase. Only the Cloud Run backend
  writes to it, using a server-side credential held in Secret Manager. The schema is
  managed as versioned migrations under the existing `supabase/` folder.

---

## Decision log

| Date | Decision | Source | Affects |
|---|---|---|---|
| 2026-12-18 | Separate backend service (own dir, image, Cloud Run service, CI, rollback) | User | AC-S1–S9, AC-25 |
| 2026-12-18 | Supabase Postgres is the lead store, written only by the backend | User | AC-16, AC-29–32 |
| 2026-12-19 | Gate 1 approved with all OQ defaults | User | All |
| 2026-12-19 | Backend runtime is **Node.js 24 LTS** (not 22, which reaches EOL on 2027-04-30) | User (SecOps D-2 / U-1) | OQ-14, NFR, AC-S1 |
| 2026-12-19 | Cloud Run service name is **`frontier-ai-deployment-backend`**, and the AR image has the same name. This matches `frontier-ai-deployment-frontend` and avoids the collision with the existing LB backend service `frontier-ai-backend` | User (SecOps D-9 / U-3, resolved) | OQ-15, AC-S3, AC-25 |
| 2026-12-19 | **Global daily cap: decision deferred.** The cap is a required config value (`GLOBAL_DAILY_CAP`), with no number fixed in the ACs. Choosing its value is a go-live blocker: ≤ 90 on the Resend free tier (100/day), or a paid Resend plan | User skipped (SecOps D-3 / U-2) | AC-15, OQ-20, go-live blockers |
| 2026-12-19 | AC-30 reworded per SecOps D-1: column-level `SELECT (id)` only, scoped by RLS to recent rows; `SELECT *` and PII columns are denied | User accepted (U-6) | AC-30 |
| 2026-12-19 | AC-18 read per SecOps D-4: at most 2 send attempts inside a 12 s request deadline, then mark `failed` and alert; no background retry after the response is sent | User accepted (U-6) | AC-18, AC-24 |
| 2026-12-19 | SecOps D-5: AC-22 governs **application** logs only. Platform request logs (LB/Cloud Run) contain IP and UA and must be disclosed | Incorporated | AC-22, NFR Privacy |
| 2026-12-19 | SecOps D-6: retention and deletion cover the team inbox and Resend, not only Postgres | Incorporated | NFR Privacy, AC-35 |
| 2026-12-19 | SecOps D-7: an attempt limit counts every request, not only accepted ones | Incorporated | AC-15 |
| 2026-12-19 | SecOps D-8: the IP hash is HMAC-SHA-256 with a key held in Secret Manager | Incorporated | AC-16, AC-21 |
| 2026-12-19 | SecOps D-10/D-11: a missing Origin is a 403; Turnstile verification checks hostname, action and age, with a timeout | Incorporated | AC-11, AC-14 |
| 2026-12-19 | Supabase network restrictions and static egress IP (U-4 / R-5): **not in v1**, recorded as an accepted risk | User | Accepted risks |
| 2026-12-19 | Whether Turnstile requires a cookie banner (U-5): **open item for legal counsel before go-live** | User | OQ-21, go-live blockers |
| 2026-12-19 | API contract settled from `design.md` §2.1/§4.2 and `security.md` SR-5/SR-8: field names `website` (honeypot) and `turnstileToken`, plus the canonical error strings | Requirements (this revision) | API contract, AC-1, AC-4, AC-9 |
| 2026-12-19 | AC-2 uses `aria-disabled` plus a single in-flight request guard, not the `disabled` attribute (focus is not lost) | Design §3.1 | AC-2 |
| 2026-12-19 | `/privacy` is a second static Vite entry (the site has no router), with a `draft`/`approved` flag. `approved` is a go-live blocker | Design §1.1, §4.4 | AC-8, AC-34 |
| 2026-12-19 | The `{email}` fallback in error messages depends on mail working (AC-26), so that is a go-live blocker | Design §4.3 | AC-5, go-live blockers |
| 2026-12-19 | B-5: workflow control characters → field error with canonical message (orchestrator, fix round 1). Message: `Remove unsupported invisible characters from the description.` It does not suppress other field errors | Orchestrator (QA B-5, review note) | API contract, AC-9, AC-33 |
| 2026-12-19 | The four analyst-provisional † canonical messages (name and company control/bidi, captcha, body) are accepted as shipped, unless the UX designer objects | Orchestrator | API contract, AC-33 |
| 2026-12-19 | Enquiry tables live in the `public` schema (not `private`) | User | AC-16, AC-29–32 |
| 2026-12-20 | Cloudflare Turnstile removed entirely (user: over-engineering); remaining spam protection = honeypot + per-IP limits + DB daily cap; request body is name, email, company, workflow, website | User | API contract, AC-S7, AC-S9, AC-1, AC-8, AC-9, AC-14, AC-15, AC-21, AC-22, AC-24, NFRs, go-live blockers 4/6/9, prerequisites 5/11, OQ-4, OQ-21 |
| 2026-12-20 | Backend connects via `SUPABASE_URL` + service-role key (no `enquiry_writer` role) | User | AC-21, AC-30, OQ-17 |
| 2026-12-23 | Contact address is `agent@frontierdeploy.co` | User | AC-5, AC-17, AC-26, OQ-1, OQ-2 |

---

## Problem

The site asks visitors to "Tell us the workflow", but the enquiry form sends nothing
anywhere. `frontend/src/components/Contact.jsx:7-10` `onSubmit` only calls
`event.preventDefault()` and `setSent(true)`. It makes no network request, the fields
stay filled, the button stays enabled, and the page still says "Thanks — we will reply
within two working days." (`Contact.jsx:65`). The other contact path is a `mailto:` to
`hello@frontierdeploy.co` (`site.js:6`, `Contact.jsx:27`, `CtaBand.jsx:12`). That mailbox
cannot receive mail because `frontierdeploy.co` has no MX record. Both "Book a deployment
call" CTAs (`Hero.jsx:18`, `CtaBand.jsx:15`) scroll to this same form. The result is that
every inbound lead is lost without anyone knowing, and the site makes a promise the
company cannot keep. **Desired:** a submitted enquiry is validated, protected against
spam, stored durably, and delivered to a company inbox the team actually reads. The
visitor sees an honest success or failure state, and the advertised email address
receives mail.

## Users & outcome

| User | Need |
|---|---|
| **Prospective client** (site visitor, typically a senior operator/engineer at a BFSI/manufacturing/etc. firm) | Send one paragraph about a workflow and trust that a human will receive it. |
| **Company team** (founders/engineers who answer enquiries) | Get every genuine enquiry promptly, in one inbox, with a Reply-To that goes to the prospect, and no spam flood. |
| **Company (as data fiduciary/controller)** | Collect the minimum personal data, disclose what it does with it, and be able to find and delete it. |

**Business outcome:** no inbound lead is lost. Each genuine enquiry reaches the team
within minutes, so the "reply within two working days" promise can be met.

## User stories

1. As a prospective client, I want to submit the contact form and see a confirmation only when my message has actually been received, so that I know I will hear back.
2. As a prospective client, I want a clear message and an alternative way to reach the company if sending fails, so that I am not left guessing.
3. As a prospective client, I want to be told how my details will be used, so that I can decide whether to send them.
4. As a team member, I want each enquiry emailed to the company inbox with the prospect's address as Reply-To, so that I can reply in one click.
5. As a team member, I want enquiries stored durably even if the notification email fails, so that a provider outage does not lose leads.
6. As a team member, I want bots and floods filtered out before they reach the inbox, so that real leads are not buried.
7. As a team member, I want mail to `hello@frontierdeploy.co` delivered, so that the address on the site works.
8. As the company, I want the API reachable only through the official domain and protected from abuse, so that it cannot be used to spam third parties or run up costs.

## API contract (frontend ↔ backend) — normative

The frontend and backend engineers both build against this section, and QA tests it.
Sources: `design.md` §2.1, §3.1, §4.2; `security.md` SR-5, SR-8, SR-10, SR-14.

**Request:** `POST /api/enquiries`, `Content-Type: application/json`, same origin.

| JSON key | Type | Rules |
|---|---|---|
| `name` | string | Required. 1–100 code points after NFC + trim. No control or bidi characters |
| `email` | string | Required. ≤ 254. Bare addr-spec per SR-6 |
| `company` | string | Optional. May be absent or `""`. ≤ 200. No control or bidi characters |
| `workflow` | string | Required (OQ-10). 1–5,000. Only `\n`, `\r` and `\t` are allowed as control characters |
| `website` | string | Honeypot. Always sent; empty for humans |
| ~~`turnstileToken`~~ | — | **Removed 2026-12-20 (Turnstile dropped).** Not sent; now an unknown key → 400 |

Any other key → 400. Every key must be a string (no type coercion).

**Responses** (the JSON shapes are exact):

| Status | Body | When |
|---|---|---|
| `201` | `{"id":"<uuid>"}` | Accepted and stored. Also returned for honeypot hits, with a fresh dummy UUID |
| `400` | `{"errors":{"<key>":"<canonical message>", …}}` | Validation failure. The keys are a subset of `name`, `email`, `company`, `workflow`, `body` (the `captcha` key was **Removed 2026-12-20 (Turnstile dropped)**) |
| `403` | `{"error":"forbidden"}` | Origin check failed |
| `404` | `{"error":"not_found"}` | Unknown `/api/*` path |
| `405` | `{"error":"method_not_allowed"}` + `Allow: POST` | Wrong method |
| `413` | `{"error":"too_large"}` | Body > 16 KB |
| `415` | `{"error":"unsupported_media_type"}` | Not `application/json` |
| `429` | `{"error":"rate_limited"}` + `Retry-After` | Attempt, per-IP or global limit |
| `500` | `{"error":"internal"}` | Unexpected error, including a DB write failure |
| `503` | `{"error":"unavailable"}` | DB unreachable or paused (the Turnstile siteverify case was **Removed 2026-12-20 (Turnstile dropped)**) |

**Canonical 400 messages.** The backend returns these strings **verbatim**. They are fixed
server strings that never echo the input (SR-8). They come from `design.md` §4.2, plus four
strings added in this revision (marked †) for cases that §4.2 does not cover. UX may reword
the † strings before build, but both sides must use the same string.

| Key | Condition | Message |
|---|---|---|
| name | Missing, empty or blank | `Enter your name.` |
| name | Over 100 | `Shorten your name to 100 characters or fewer.` |
| name | Control/bidi character † | `Remove line breaks and special characters from your name.` |
| email | Missing or empty | `Enter your work email.` |
| email | Invalid syntax, including control characters | `Enter an email address in the form name@company.com.` |
| email | Over 254 | `Shorten the email address to 254 characters or fewer.` |
| company | Over 200 | `Shorten the company name to 200 characters or fewer.` |
| company | Control/bidi character † | `Remove line breaks and special characters from the company name.` |
| workflow | Missing, empty or blank | `Describe the workflow — a sentence or two is enough.` |
| workflow | Over 5,000 | `Shorten this to 5,000 characters or fewer — one paragraph is enough.` |
| workflow | Disallowed control/invisible character; only `\n`, `\r` and `\t` are allowed (B-5) | `Remove unsupported invisible characters from the description.` |
| body | Not JSON, a non-object, an unknown key, a non-string value, or prototype poisoning † | `The request could not be read.` |

**Frontend rendering rule.** This reconciles design §4.2 with SR-55. For a field key, the
frontend shows the server message **only if it exactly matches** one of the canonical strings
for that key. Otherwise it falls back to its own copy for that field. (The `captcha` row and
its *captcha-expired* alert were **Removed 2026-12-20 (Turnstile dropped)**.) For `body`, it
shows the *generic* alert. Server text that is not in the table is never rendered.

---

## Acceptance criteria

Where an AC depends on an open question, the dependency is noted. The criteria assume
the approved defaults and the decisions in the Decision log:
- same-origin `/api/*` routing (OQ-3)
- Node.js 24 LTS backend (OQ-14)
- storage on, in Supabase Postgres, Mumbai region (OQ-5)
- database access through a dedicated restricted Postgres role (OQ-17)
- Supabase Pro plan from go-live (OQ-16)
- auto-acknowledgement off

### Separate backend service (hard requirement)
- **AC-S1** The backend source lives in its own top-level directory `backend/`, with its own `package.json`, lockfile and `Dockerfile`. The Dockerfile targets Node.js 24 LTS (`engines.node` `>=24 <25`, and the runtime base image is a Node 24 image pinned by digest). `frontend/` does not import, bundle or copy anything from `backend/`, and the reverse is also true. QA checks: `grep -r "backend/" frontend/` finds no source imports, and the frontend image (`docker run … ls /usr/share/nginx/html`) contains only static assets.
- **AC-S2** `frontend/nginx.conf` has no `proxy_pass`, `fastcgi_pass` or other upstream directives, and the frontend container runs no backend process. Routing of `/api/*` is done by the load balancer, not by nginx.
- **AC-S3** The backend runs as its own Cloud Run service, **`frontier-ai-deployment-backend`**, separate from `frontier-ai-deployment-frontend`. It has its own runtime service account and its own revision history. `gcloud run services list --region asia-south1` shows both services. The LB resources for the API have names that cannot be confused with the existing LB backend service `frontier-ai-backend` (e.g. `frontier-ai-api-neg`, `frontier-ai-api-bes`).
- **AC-S4** **Independent deploy:** a commit that changes only `backend/**` triggers the backend workflow and creates a new backend revision. It does **not** build or push a frontend image and does not create a new frontend revision. The reverse also holds: a commit that changes only `frontend/**` creates no new backend revision. QA verifies this from the workflow run list and the revision lists before and after.
- **AC-S5** **Independent rollback:** the backend can be rolled back to its previous revision (`gcloud run services update-traffic frontier-ai-deployment-backend --to-revisions=<prev>=100`) without touching the frontend service. After the rollback, `/` still returns 200 with the same frontend revision serving. The release runbook documents the reverse case (frontend rollback leaves the backend unchanged).
- **AC-S6** **Frontend survives backend outage:** with the backend scaled to zero traffic, stopped, or returning 5xx, all of the following hold:
  - `https://frontierdeploy.co/` loads fully, and every section other than the form submission works.
  - Submitting the form shows the AC-5 error state within the 15 s client timeout.
  - No "Thanks" message appears.
  - No unhandled exception shows in the browser console.

  QA tests this in Playwright with the API route aborted or returning 503, and SRE tests it once in production during release verification.
- **AC-S7** The frontend talks to the backend only over HTTP(S) through the documented endpoint (AC-1). The only backend-related values baked into the frontend build are the relative API path. (The public Turnstile site key `VITE_TURNSTILE_SITE_KEY` was **Removed 2026-12-20 (Turnstile dropped)**.) No secrets are included.
- **AC-S8** The backend can be built and run locally on its own (`docker build backend/` and `docker run`, or `npm run dev` in `backend/`). In local dev the frontend reaches it through a Vite dev-server proxy (`/api` to `localhost:<port>`), so the frontend code uses the same relative path in dev and prod.
- **AC-S9** **The browser never talks to Supabase.** All of the following hold:
  - `frontend/package.json` has no `@supabase/*` dependency.
  - The built `frontend/dist/` contains no `supabase.co` hostname, no Supabase project ref, no `anon`/`service_role` JWT (`eyJ…`), no `sb_publishable_`/`sb_secret_` key, and no Postgres connection string. CI enforces this with a grep (SR-54).
  - On the live site, a browser network trace of a full page load plus a form submission shows requests only to `frontierdeploy.co` (the Turnstile Cloudflare origins exception was **Removed 2026-12-20 (Turnstile dropped)**). No requests go to `*.supabase.co`.
  - The frontend has no `VITE_SUPABASE_*` env vars.

### Form behaviour (frontend)
- **AC-1** Submitting a valid form sends exactly one `POST` request to the same-origin path `/api/enquiries` (no other host). The JSON body contains exactly the keys `name`, `email`, `company`, `workflow` and `website`, as defined in the API contract. (`turnstileToken` was **Removed 2026-12-20 (Turnstile dropped)**.)
- **AC-2** While the request is in flight:
  - The submit button has `aria-disabled="true"`, **not** the `disabled` attribute, so focus stays on it.
  - The button label reads "Sending…".
  - The fields are `readOnly`.
  - A synchronous in-flight guard ensures that further clicks, Enter presses or a double-click send **no** additional request. QA verifies: a double-click and a repeated Enter each produce exactly one network request, and `document.activeElement` is still the button during the request.
- **AC-3** The success message appears **only** after a 2xx response. It is the OQ-9 copy `Thanks — your message has reached our engineers. We reply within two working days.` After success all fields are cleared.
- **AC-4** On a 400 with field keys, each invalid field shows an inline error next to it, linked with `aria-describedby`, and the field gets `aria-invalid="true"`. Focus moves to the first invalid field. The values the user typed are kept. The text shown follows the API contract's frontend rendering rule: the server message is shown only if it exactly matches the canonical string, otherwise the frontend's own copy is used.
- **AC-5** On a network error, a timeout (client timeout 15 s), a 429, a 5xx, or a non-JSON response, the form shows the matching non-success message from `design.md` §4.3. Each message tells the user to try again or email `company.email` as a `mailto:` link. The typed values are kept. No "Thanks" message is shown. *Dependency:* the email fallback is only truthful once AC-26 passes, which is a go-live blocker.
- **AC-6** Success and error messages are announced to screen readers through a live region (`role="status"` for success, `role="alert"` for error). Both live regions are in the DOM, empty, from mount. Two identical errors in a row are announced twice.
- **AC-7** Client-side validation runs before the request, using the same limits as AC-9. The HTML `required`/`type="email"`/`maxlength` attributes match the server rules. The form uses `novalidate`, so errors use the designed pattern.
- **AC-8** A privacy notice sits directly below the submit button. It states in one sentence what the data is used for (`design.md` §4.3) and links to `/privacy`, which opens in a new tab and announces that it does. The site has **no client-side router**, so `/privacy` is a **second static HTML entry** (`frontend/privacy/index.html` → `dist/privacy/index.html`) served by the existing nginx `try_files`, and AC-S2 is unchanged. QA verifies all of the following:
  - `curl -sI https://frontierdeploy.co/privacy` returns `200` with the privacy `<title>`. A `301` to `/privacy/` followed by a `200` is acceptable; returning the homepage is not.
  - Opening the link from the form and from the footer's "Privacy" link renders the policy.
  - The page has its own `<title>`, meta description and canonical `https://frontierdeploy.co/privacy`.
  - ~~The page does not load Turnstile.~~ **Removed 2026-12-20 (Turnstile dropped)**; no page loads it.
  - The footer links on `/privacy` (`/#services` …) return to the homepage sections.

### API behaviour (backend)
- **AC-9** `POST /api/enquiries` validates the request against the API contract. It returns `400` with `{ "errors": { "<key>": "<canonical message>" } }`, using the canonical strings **verbatim**, when:
  - `name` is missing, blank after trim, longer than 100 code points, or contains a control or bidi character
  - `email` is missing, not a syntactically valid bare address (SR-6), or longer than 254 characters
  - `company` is longer than 200 code points or contains a control or bidi character (it is optional)
  - `workflow` is missing, blank, longer than 5,000 code points (required per OQ-10), or contains a disallowed control/invisible character (anything other than `\n`, `\r`, `\t`). That last case is a **`workflow` field error**, not a `body` error, and is reported alongside any other field errors in the same response (B-5)
  - ~~`turnstileToken` is missing or invalid (key `captcha`, see AC-14)~~ **Removed 2026-12-20 (Turnstile dropped).**
  - any unknown key is present, a value is not a string, the body is not a JSON object, or it attempts prototype poisoning (key `body`)

  QA verifies: an unknown key → 400 (not 201); a number for `name` → 400; `"a\r\nBcc: x@example.com"` as `name` → 400 with the canonical name message; a `workflow` containing `\u0000` together with an empty `name` → 400 with **both** the `workflow` message `Remove unsupported invisible characters from the description.` and the `name` message, and no `body` key; no response body ever contains the submitted value.
- **AC-10** Request bodies over 16 KB are rejected with `413` and are not parsed. A `Content-Type` other than `application/json` (optionally with `charset=utf-8`) gets `415`, including `text/plain`, form-encoded and multipart. Any method other than `POST` on `/api/enquiries` gets `405` with `Allow: POST`. `OPTIONS` gets 405 or 204, with no `Access-Control-*` headers either way.
- **AC-11** Requests whose `Origin` header is not **exactly** `https://frontierdeploy.co` or `https://www.frontierdeploy.co` get `403`. This includes a **missing** Origin, `null`, `http://` variants and suffix tricks (`https://frontierdeploy.co.evil.com`). `http://localhost:5173` is allowed only outside production. If `Sec-Fetch-Site` is present, it must be `same-origin`. No response carries `Access-Control-Allow-*` headers.
- **AC-12** A valid request returns `201` with `{ "id": "<uuid>" }` in under 2 s at p95 from a warm instance (see NFR latency). All status codes and bodies follow the API contract. No stack trace, SQLSTATE, Ajv message or provider error text appears in any response body. Every backend response carries the SR-47 header set.
- **AC-13** **Honeypot:** the field is `website`, rendered off-screen with `tabindex="-1"` and `autocomplete="off"`, and its wrapper has `aria-hidden="true"`. If it is non-empty, the API returns `201` with a **freshly generated** UUID, in the same shape and with similar timing as a real response. It stores nothing and sends nothing. The request still counts toward the attempt limit in AC-15. A log line with outcome `spam_honeypot` is written.
- **AC-14** **Removed 2026-12-20 (Turnstile dropped).** Not tested. Spam protection is now the honeypot (AC-13) and the AC-15 limits. Original text, kept for history: **Bot challenge** (Cloudflare Turnstile, OQ-4): the token is read from `turnstileToken` and verified server-side against the constant siteverify URL with the secret from Secret Manager. The request is accepted only if all of these hold:
  - `success === true`
  - `hostname` ∈ {`frontierdeploy.co`, `www.frontierdeploy.co`}
  - `action === 'enquiry'`
  - `challenge_ts` is within 300 s

  Otherwise the API returns `400 {"errors":{"captcha":"The automatic spam check expired or failed."}}`, and nothing is stored or sent. Siteverify gets a 3 s timeout. If it fails, times out, or returns something that cannot be parsed, the API returns `503 {"error":"unavailable"}` (fail closed), and the user sees the AC-5 message. In production the backend refuses to start with a Cloudflare test secret.
- **AC-15** **Rate limits.** The client key is the LB-appended client IP: the second-from-right `X-Forwarded-For` entry, with the offset configurable. `trustProxy` is never used. IPv6 is keyed by its /64. There are three limits:
  - **(a) Attempt limit (D-7):** every `POST /api/enquiries`, whatever its outcome, counts. More than 30 per 10 min per key → `429` with `Retry-After`, returned before the DB is called (the "before Turnstile" ordering was **Removed 2026-12-20 (Turnstile dropped)**).
  - **(b) Per-IP accepted limit:** more than 5 accepted submissions per 10 min per key → `429` with `Retry-After`.
  - **(c) Global daily cap:** enforced **in the database** (a `BEFORE INSERT` trigger that raises a custom SQLSTATE), so it holds across instances. When the rows received in the last 24 h reach the cap, the backend returns `429` with `Retry-After`, logs `rate_limited_global`, and raises the AC-24(c) alert. The cap value is a **required configuration value** (`GLOBAL_DAILY_CAP`, passed to the DB through a migration-managed config row or function). **No number is fixed in this AC.** The backend refuses to start in production if the value is unset, not a positive integer, or not equal to the value the DB enforces. Choosing the value is a go-live blocker (OQ-20).

  QA verifies (a) and (b) with unit tests. For (c), with the cap set to N on the local stack, the (N+1)-th insert as `enquiry_writer` fails with the custom SQLSTATE and the API returns 429. SRE verifies in production that 6 submissions with forged `X-Forwarded-For` values from one machine are still limited.
- **AC-16** **Storage:** each accepted enquiry is inserted into `private.enquiries` in the Supabase project (ap-south-1 Mumbai, OQ-5) before the response is sent. The `id` is generated by the app (UUIDv4). The record holds:
  - the id
  - the four fields as NFC-normalised, trimmed text
  - `received_at`, a DB default of `now()` that the client cannot set
  - `notification_status` (`pending` / `sent` / `failed`), `notification_attempts` and `notified_at`
  - `ip_hash` = **HMAC-SHA-256 keyed with the IP-hash secret from Secret Manager, over the normalised client IP, in hex** (D-8). The raw IP is never stored.

  No user-agent is stored. If the write fails, the API returns 500 (or 503 if the DB is unreachable) and does not report success. DB CHECK constraints mirror the AC-9 limits.
- **AC-17** **Notification:** for each stored enquiry, one email goes to the team recipient (`NOTIFY_TO`, OQ-2, default `hello@frontierdeploy.co`). It meets all of the following:
  - From: `NOTIFY_FROM`, an address on the verified sending subdomain
  - Reply-To: the single validated submitter address
  - No cc, bcc or custom headers. The `to` and `from` addresses are never taken from the request.
  - Subject: `New enquiry: <name> (<company>)`, after an independent strip of CR/LF/control/bidi characters, truncated to 150 characters
  - A **plain-text-only** body (no `html` field) that starts with an "unverified website submission" line and contains the enquiry id and the four fields, with no IP or hash
  - `Idempotency-Key` set to the enquiry id

  QA verifies at the mailer unit level, bypassing validation: raw input containing `\r\nBcc: x@example.com` and `<script>` produces a single-line subject, no `html`, and exactly one recipient.
- **AC-18** **Notification failure** (SecOps D-4): the whole request runs under a 12 s deadline. The backend makes **at most 2** send attempts (4 s timeout each, the same `Idempotency-Key`) **inside** that deadline. If both fail, it sets `notification_status='failed'`, logs outcome `notify_failed` (no PII, provider HTTP status and error code only), and still returns `201`, because the lead is stored. **No work runs after the response is sent**, so there is no background retry. The AC-24(a) alert, together with the SRE runbook query for rows stuck at `pending` or `failed`, makes sure a human follows up.
- **AC-19** **Auto-acknowledgement to the submitter:** off (OQ-6). Turning it on requires a new SecOps review. If it is ever enabled, the submitter gets exactly one fixed-text email per accepted enquiry. That email quotes no user-supplied text except their name, and the AC-15 limits apply to it.
- **AC-20** **Ingress:** the backend Cloud Run service has ingress `internal-and-cloud-load-balancing` from its first deploy. Its `*.run.app` URL returns 403/404 (and the default URL is disabled where supported). The URL map sends `/api/*` on `frontierdeploy.co` and `www.frontierdeploy.co` to the new API backend service, and everything else still goes to the existing frontend backend. `/` still returns 200. After each deploy, the backend CI workflow fails if the ingress annotation is anything else.
- **AC-21** **Secrets:** four Secret Manager secrets (replicated in asia-south1) are mounted as **pinned versions** (not `latest`):
  - `api-db-url`: the `enquiry_writer` pooler URI
  - `api-resend-key`: a sending-only key restricted to the notify domain
  - ~~`api-turnstile-secret`~~ **Removed 2026-12-20 (Turnstile dropped).**
  - `api-iphash-key`: at least 32 random bytes; the HMAC key for AC-16

  None of them appear in the repo, the image, the frontend bundle, GitHub secrets or variables, `supabase/`, or logs. The backend runs as a dedicated runtime SA that has no project-level roles and only `secretmanager.secretAccessor` on those four secrets. The Supabase service-role key is not stored in GCP. In production the backend exits non-zero on startup if any secret is missing or empty, or if any is a known test value.
- **AC-22** **Application logging** (D-5 scope). The **application's** structured logs record, for each request: outcome, enquiry id (when there is one), latency, status and XFF entry count. The outcomes are `accepted`, `spam_honeypot`, `rate_limited`, `rate_limited_global`, `invalid`, `forbidden_origin`, `unsupported_media_type`, `too_large`, `notify_failed` and `error`. Application logs do **not** include name, email, company, workflow text, the raw IP, `X-Forwarded-For` values, a raw `pg` error or a provider response body. QA verifies with a canary-PII test (SR-45) across the success, 400, 429, DB-fail and notify-fail paths. (The `captcha_failed` outcome, the Turnstile-token log rule and the captcha-fail path were **Removed 2026-12-20 (Turnstile dropped)**.) *Platform* request logs (ALB, Cloud Run) are outside the app's control. They contain the raw IP and user-agent, and they are covered by the privacy disclosure in the NFRs, not by this AC.
- **AC-23** **Health:** `GET /api/healthz` returns `200` without touching Supabase or the email provider. It is used for deploy verification.
- **AC-24** **Alerting:** a Cloud Monitoring alert notifies the team (channel per OQ-2) on any of:
  - (a) an enquiry ends `failed` after its AC-18 send attempts (`outcome="notify_failed"`)
  - (b) the API's 5xx rate goes above 5% over 15 min with at least 5 requests
  - (c) the global cap in AC-15(c) is hit (`rate_limited_global`)
  - (d) `spam_honeypot` exceeds 50 per hour (`captcha_failed` **Removed 2026-12-20 (Turnstile dropped)**)
- **AC-25** **CI/CD:** a separate workflow, `.github/workflows/backend-build-deploy.yml`, has `paths: ["backend/**", ".github/workflows/backend-build-deploy.yml"]`.
  - On push to `main`, it runs the backend tests and `npm audit --omit=dev --audit-level=high`.
  - It then builds and pushes the image **`frontier-ai-deployment-backend`** to Artifact Registry, with tag immutability on.
  - It deploys `frontier-ai-deployment-backend` with the immutable SHA tag, using a **dedicated** backend deployer SA through Workload Identity Federation, scoped to this workflow file on `main` (SR-62–SR-66).
  - A failing test or audit blocks the deploy. Actions are pinned to SHAs, and `id-token: write` is set only on the deploy job.
  - The existing frontend workflow's `paths` filter still excludes `backend/**`.

  The independence ACs are AC-S4 and AC-S5.
- **AC-29** **Database access control (Supabase):**
  - **RLS:** the enquiries table has Row Level Security **enabled and forced**. It has **no** policies for `anon`, `authenticated`, `public` or `service_role`.
  - **Grants:** `ALL` is revoked on the schema `private`, its tables and its functions from `anon`, `authenticated`, `service_role` and `public`, and default privileges are revoked too.
  - **Not exposed over HTTP:** `private` is not an exposed Data API schema, and the Data API is disabled where possible (SR-31).
  - QA verifies:
    - A request to `https://<project-ref>.supabase.co/rest/v1/enquiries`, to `/rest/v1/` with `Accept-Profile: private`, or a `/graphql/v1` introspection, using the anon/publishable key, returns an error and no rows.
    - A Postgres session as `anon` or `authenticated` cannot `SELECT`, `INSERT`, `UPDATE` or `DELETE` the table.
    - The Security Advisor (`supabase db lint`) reports no ERROR-level findings.
- **AC-30** **Least-privilege backend role** (OQ-17, reworded per SecOps D-1): the backend connects as the dedicated login role `enquiry_writer`. It goes through the Supabase pooler (transaction mode) with TLS **certificate verification on** (`verify-full` or a bundled CA with `rejectUnauthorized: true`). The role:
  - has `USAGE` on `private`
  - has column-level `INSERT (id, name, email, company, workflow, ip_hash)`
  - has column-level **`SELECT (id)` only**, which `UPDATE … WHERE id = $1` requires
  - has column-level `UPDATE (notification_status, notification_attempts, notified_at)`
  - has RLS policies `TO enquiry_writer`: INSERT only with status `pending`; SELECT and UPDATE only on rows received **within the last hour**; UPDATE may only set `sent` or `failed`
  - has **no** SELECT on any PII column, no `DELETE`/`TRUNCATE`/DDL, no `BYPASSRLS`, no role membership, and no access to other schemas
  - has `statement_timeout` 5 s and a connection limit of 10

  QA verifies, as `enquiry_writer`:
  - `SELECT * FROM private.enquiries`, `SELECT email …`, `DELETE`, `TRUNCATE`, `DROP`, an `INSERT` that sets `received_at`, `UPDATE … SET name`, and `SELECT * FROM auth.users` all fail.
  - `SELECT id` returns only rows from the last hour.
  - Connecting with a wrong CA fails.
- **AC-31** **Versioned migrations:**
  - Every schema object (schema, table, constraints, indexes, RLS, policies, grants, role privileges, the global-cap trigger and config, the retention job) is defined in timestamped SQL files under `supabase/migrations/`. They are committed and code-reviewed.
  - `supabase db reset` against a local stack applies them cleanly from empty and yields exactly the AC-29/AC-30 state.
  - Production schema changes are made **only** by applying these migrations, never by dashboard edits. `supabase migration list` against production shows no drift.
  - `git check-ignore supabase/.temp supabase/.branches` confirms both stay ignored, and `git ls-files supabase/` shows no file under `.temp/` or `.branches/`.
  - No password or secret is in any migration, `config.toml` or `seed.sql`. The role's password is set out-of-band with `psql \password` (never in the SQL editor) and stored in Secret Manager.
- **AC-32** **Retention in the database:** a `pg_cron` job, created by migration, runs daily. It deletes `private.enquiries` rows whose `received_at` is older than 12 months (OQ-5). QA verifies this locally: insert a row dated 13 months ago and one dated 11 months ago, run the job's function, and only the older row is removed. The job's last run is visible in `cron.job_run_details`.
- **AC-33** **Contract conformance (new):**
  - A backend test table covers every row of the API contract's canonical-message table and asserts the exact response string.
  - A frontend test asserts that each canonical string is rendered as-is.
  - A non-canonical server string (e.g. `"<b>x</b>"`) falls back to the frontend's own copy and is never rendered.
  - Both test suites import or duplicate the same string list. If they duplicate it, a test fails when the two lists differ.
- **AC-34** **Privacy page status flag (new):** `site.js` exports `privacyPolicy.status` set to `'draft'` or `'approved'`. When it is `'draft'`, `/privacy` shows the draft banner `Draft for legal review — not yet in effect.` Release prep (devops) fails the go-live checklist unless the value on the release commit is `'approved'`, and the bracketed placeholders (entity, address, retention, contact) are filled.
- **AC-35** **Retention and deletion beyond Postgres (new, D-6):**
  - The SRE runbook's deletion procedure covers the DB row (by `lower(email)`), the matching notification emails in the team inbox, and the Resend log entries (deleted, or with their documented retention).
  - Deletion requests are recorded without PII.
  - A team-inbox retention rule of at most 12 months is set on notification mail.
  - The procedure is reviewed in `release.md`.

### Mail prerequisites (verifiable, outside code)
- **AC-26** `dig MX frontierdeploy.co` returns the chosen mail host. An email sent from an external account to `hello@frontierdeploy.co` arrives in the team inbox within 5 minutes.
- **AC-27** The domain's SPF record includes the mail host and the sending provider, and there is exactly one SPF TXT record. The provider's DKIM records are published and verified in the provider dashboard. A notification email received in Gmail shows `spf=pass`, `dkim=pass` and `dmarc=pass` in the original headers. The existing DMARC `p=quarantine` policy is kept.

### End-to-end
- **AC-28** On production, a real submission through `https://frontierdeploy.co/#contact` causes all of the following: (a) the success message shows, (b) a row exists in `private.enquiries` in the production Supabase project (checked by an operator in the SQL editor), (c) the team inbox receives the notification within 2 minutes, (d) clicking Reply in that email addresses the submitter.

## Go-live blockers

Production traffic must not be pointed at the form until **all** of these are true. Devops
checks them in release prep, and the orchestrator presents them at Gate 2.

1. **Global daily cap value decided** (OQ-20). Either ≤ 90 on the Resend free tier (100/day), or a paid Resend plan with a cap below that plan's daily quota. It is set in `GLOBAL_DAILY_CAP` and the DB config, and they match (AC-15c).
2. **Mail works for `hello@frontierdeploy.co`** (AC-26), because every error message's email fallback depends on it (AC-5). SPF, DKIM and DMARC pass (AC-27).
3. **Privacy policy approved** (AC-34): `privacyPolicy.status === 'approved'`, the entity, address, contact and inbox retention are filled in, and counsel has reviewed it if EU/UK prospects are targeted (OQ-7, OQ-8).
4. ~~**Legal counsel's answer on a cookie/consent banner for Turnstile** (OQ-21) is recorded, and implemented if required.~~ **Removed 2026-12-20 (Turnstile dropped).**
5. **Supabase org on Pro** (OQ-16), the DPA accepted, MFA enforced, at least 2 owners (OQ-18).
6. ~~**Production Turnstile keys** in place: no test site key in the bundle and no test secret in Secret Manager (AC-14, AC-S7).~~ **Removed 2026-12-20 (Turnstile dropped).**
7. **Backend ingress is LB-only** and the `run.app` URL is unreachable (AC-20).
8. **Platform-log and Resend disclosures** are in the privacy policy (D-5, D-6), and the inbox retention rule is set (AC-35).
9. **PR #7 (production hardening) is merged or rebased onto.** (The Turnstile CSP change (SR-53) it carried was **Removed 2026-12-20 (Turnstile dropped)**.)

## Accepted risks (v1)

These risks are accepted by the user or stand as the default, and are recorded from
`security.md` §5:
- R-1: in-memory per-IP limits are per instance; the global cap is in the DB.
- R-2: no Cloud Armor (OQ-11).
- ~~R-3: Turnstile is a third-party script in the page origin.~~ **Removed 2026-12-20 (Turnstile dropped).**
- R-4: the inbox receives attacker-authored text.
- **R-5: DB traffic crosses the public internet** (TLS verify-full, password auth). Supabase network restrictions and a static egress IP are **not in v1** (user, 2026-12-19).
- R-6: platform logs keep the raw IP and UA for 30 days (disclosed).
- R-7: backups keep deleted rows for about 7 days (disclosed).

## Non-functional

- **Performance/latency:** API p95 under 2 s for warm requests, measured at the LB. A cold start (min instances 0) may add up to about 3 s. The server request deadline is 12 s and the client timeout is 15 s. (The 8 s Turnstile token wait and the lazy-loading rule for Turnstile were **Removed 2026-12-20 (Turnstile dropped)**.) Adding the form must not add more than 50 KB gzipped to the initial JS bundle, and the policy text is not in the homepage bundle. No change to LCP on the hero.
- **Availability:** best effort on a single region (asia-south1), with no SLA. Lead durability matters more than uptime: an enquiry is never reported as sent unless it was stored. When the API is down, the visitor gets the AC-5 fallback. The backend and frontend fail independently: a backend outage must not affect page delivery (AC-S6). If Supabase is unreachable or paused, the backend returns 5xx (AC-16) and the visitor sees the AC-5 fallback. A paused project is unacceptable in production (OQ-16). The backend's DB connect and statement timeout is 5 s, so the 12 s deadline holds on a DB stall.
- **Runtime:** Node.js **24 LTS** (maintenance until about 2028-04) on a digest-pinned, non-root base (distroless `nodejs24` preferred). Minimal runtime deps: `fastify` ≥ 5.3.2 and `pg`, plus at most one small utility. No `@supabase/*`, `resend` SDK, `axios` or `@fastify/cors` (SR-67–SR-69). Install with `npm ci --ignore-scripts`. Cloud Run: max-instances 3, min-instances 0, concurrency 40, timeout 30 s, 1 CPU / 512 Mi.
- **Accessibility (WCAG 2.2 AA):**
  - Labels are kept.
  - Errors are identified in text and not by colour alone (1.4.1, 3.3.1).
  - Each error suggests a fix (3.3.3).
  - Status messages work (4.1.3).
  - Focus is managed on error and stays visible (2.4.7, 2.4.11). The busy button uses `aria-disabled`, so focus is never lost.
  - Target size is at least 24×24 (2.5.8).
  - ~~The bot challenge is not a cognitive test (3.3.8 Accessible Authentication). Turnstile's managed/interaction-only mode is acceptable, and an image puzzle is not.~~ **Removed 2026-12-20 (Turnstile dropped)**; there is no bot challenge, so 3.3.8 is met trivially.
  - The honeypot is hidden from assistive tech.
  - Contrast tokens are as in `design.md` §2.2 and §6.
- **Security:** `security.md` §7 (SR-1 to SR-75) is the normative security spec. The AC ↔ SR map is in §8 of that file. Headlines:
  - Input is untrusted end to end, and the validation rules are strict (Ajv with no coercion and no stripping).
  - Queries are parameterised only.
  - Every response gets the SR-47 headers: `Cache-Control: no-store`, `nosniff`, a restrictive CSP, `X-Robots-Tag: noindex`, HSTS, and no CORS.
  - Outbound connections go only to a fixed host allow-list, with `redirect: 'error'` (no SSRF).
  - Secrets are only in Secret Manager, with pinned versions and Data Access audit logs.
  - The runtime SA and the backend deployer SA are separate and least-privilege.
  - WIF is scoped to the backend workflow on `main`.
  - ~~The frontend CSP changes only `script-src` and `frame-src` to add `https://challenges.cloudflare.com`.~~ **Removed 2026-12-20 (Turnstile dropped)**; the frontend CSP gets no Cloudflare additions.
- **Privacy (DPDP Act 2023 India; GDPR/UK GDPR for EU/UK prospects, per OQ-8):**
  - Data minimisation: collect only the four fields. The IP is used only for rate limiting and stored only as a keyed HMAC (AC-16). No user-agent is stored.
  - Notice at the point of collection (AC-8).
  - Purpose limitation: data is used to respond to the enquiry. No marketing use without separate opt-in, and there is none in v1.
  - **Data residency:** the Supabase project is created in **ap-south-1 (Mumbai)**, next to Cloud Run asia-south1, so lead data at rest and in backups stays in India. The region cannot be changed after creation, so verify it at project creation.
  - **Retention, per store (D-6):**
    - Postgres: 12 months from `received_at`, enforced by `pg_cron` (AC-32).
    - Backups (Pro): about 7 days more.
    - Team inbox: a retention rule of at most 12 months on notification mail (AC-35).
    - Resend email logs: per the provider's documented retention, which is disclosed.
    - **Platform request logs** (ALB/Cloud Run, containing the raw IP, user-agent and referer): 30 days by Google Cloud by default. Disclose this, and do not raise the `_Default` bucket retention (D-5).
  - **Deletion on request:** AC-35 procedure across DB, inbox and Resend. It is run by an org owner. The `enquiry_writer` role cannot delete (AC-30). Respond within the statutory period (about one month).
  - **Processors** named in the policy: Google Cloud, **Supabase**, Resend (US), and the mail host. (Cloudflare Turnstile **Removed 2026-12-20 (Turnstile dropped)**.)
  - **Supabase DPA:** accept or sign it before go-live, and record its sub-processors. Supabase is a US company with hosting on AWS, so support or sub-processor access may involve transfer outside India. Disclose this under DPDP, and rely on the DPA/SCCs for GDPR.
  - **Cross-border transfer:** Resend processes in the US, and this is disclosed.
  - **Dashboard access:** Supabase dashboard access is personal-data access. Limit org members to named people with MFA enforced (OQ-18).
  - **Cookie/consent for Turnstile — Removed 2026-12-20 (Turnstile dropped).** Original text: whether a banner is required is an open item for legal counsel before go-live (OQ-21). Turnstile is generally treated as strictly necessary security processing and sets no marketing cookies, but counsel decides.
- **Spam/abuse:** honeypot (AC-13), the attempt, per-IP and DB-enforced global limits (AC-15), body size cap (AC-10), exact Origin check (AC-11), max-instances 3. The per-IP limits are in memory and per instance (R-1), which is acceptable because the global cap holds across instances. Cloud Armor is an optional upgrade (OQ-11). (Turnstile (AC-14) **Removed 2026-12-20 (Turnstile dropped)**.)
- **Cost:** incremental GCP run-rate target under US$5/month for the API at expected volume (fewer than 500 enquiries/month). The **database** is Supabase:
  - **Pro:** about US$25/month per org. That includes compute credits that cover one Micro project, daily backups, no auto-pause, and 8 GB of DB, far more than needed. Pro is required from go-live (OQ-16).
  - **Free:** US$0, but the project pauses after about 1 week of inactivity, has no daily backups, and is limited to 2 projects.

  Email hosting (OQ-1) and any paid Resend plan (OQ-20) are excluded. The existing ALB (about $18–25/mo per `plans.md:20-25`) is reused: a new backend service and serverless NEG go on the same URL map, with no new forwarding rule. Supabase network restrictions with Cloud NAT and a static IP are not in v1, so they cost nothing.
- **SEO:** no change to indexable content. `/privacy` is indexable, has its own title, description and canonical, and is linked from the footer. `/api/*` returns JSON with `X-Robots-Tag: noindex` and is not linked anywhere.
- **Maintainability:**
  - The backend is a separate codebase in `backend/`, plain JavaScript (ESM) on Node.js 24 LTS with Fastify, with its own Dockerfile, dependencies, CI and Dependabot entries.
  - Tests use Vitest: validation, sanitisation, honeypot, rate limits, mailer, the canary-PII test and contract conformance.
  - DB tests run against the local Supabase stack.
  - Playwright covers the form states (with the API mocked), plus axe.

## Solution options

The user's hard requirement (a separate backend service in `backend/`, on its own Cloud
Run service, with its own CI) sets the architecture. The remaining choice is **how the
browser reaches it** (OQ-3, approved: Option A). The database is fixed by the user's
decision: Supabase Postgres, written to only by the backend. Costs are indicative at low
volume. Verify them at signup.

### Option A — Separate backend on Cloud Run, same-origin `/api/*` via the existing LB URL map (approved)

The service in `backend/` (Node.js 24 LTS, Fastify) is deployed as the Cloud Run service
`frontier-ai-deployment-backend` in asia-south1. A new serverless NEG and LB backend
service are added, with names distinct from the existing `frontier-ai-backend`, and the
existing URL map routes `/api/*` to them, so the API is same-origin with no CORS. It handles
validation, honeypot, Turnstile verify and rate limiting. It then inserts the enquiry into
Supabase Postgres (Mumbai) as the restricted `enquiry_writer` role through the pooler, and
sends notifications through Resend. The DB credential, provider key, Turnstile secret and
IP-hash key are held in Secret Manager.

- **Pros:**
  - Fits the existing GCP, ALB and WIF CI setup.
  - Same-origin, so there is no CORS and the CSP stays simple.
  - Lead data stays in India (Cloud Run asia-south1, Supabase ap-south-1) except for the email itself.
  - Supabase gives the team a SQL editor and table view for leads with no admin UI to build.
  - Full control of validation, logging and retention.
  - Scales to zero.
  - Leaves room for a calendar or CRM integration later.
- **Cons:**
  - Most engineering effort.
  - A new service to operate (alerts, deps, patching).
  - Needs URL-map changes on the live LB (Ops gate).
  - CLAUDE.md has no backend-engineer role (see Suggested track).
  - Supabase adds a second vendor, with its own org access, DPA and billing.
  - The network path to the DB runs Cloud Run → Supabase pooler over the public internet with TLS, not a private network (R-5, accepted).
  - The free tier auto-pauses (OQ-16).
- **Rough monthly cost:**
  - Cloud Run: about $0, within the free tier.
  - Secret Manager: about $0.25.
  - Cloud Logging and Monitoring: about $0, within the free allotment.
  - **Supabase Pro: about $25.**
  - Resend: the free tier (about 3,000 emails/mo, 100/day) is $0. The paid tier starts at about $20/mo, depending on OQ-20.
  - Turnstile: free.
  - **Total about $25–26/mo**, or about $45 with paid Resend. Email hosting is extra.
- **Effort:** about 3–5 engineer-days across backend + frontend + devops + qa, plus DNS/mail setup time (propagation, DKIM verification).

### Option B — Separate backend on Cloud Run at its own subdomain `api.frontierdeploy.co` (not chosen)

The backend service is the same as in A. The difference is that it gets its own hostname:
either a host rule on the same LB plus a cert SAN, or a second LB. The frontend calls it
cross-origin.

- **Pros:**
  - The cleanest conceptual separation, with its own hostname.
  - The API could later be moved off this LB without changing paths.
- **Cons:**
  - CORS becomes necessary, with an exact-origin allowlist and preflight on every submit, which adds a round-trip.
  - A CSP `connect-src` exception is needed.
  - A new GoDaddy `A` record is needed.
  - The managed cert must be reissued with the extra SAN, so there is a risk of a provisioning window on the live cert unless a separate cert is attached.
  - A second LB would add about $18–25/mo.
  - More moving parts for no functional gain at this scale.
- **Rough monthly cost:** same as A if it uses the same LB with a host rule. About +$18–25/mo with a second LB.
- **Effort:** A plus about 0.5–1 day (CORS, DNS, cert).

*Considered and rejected:*
- *Third-party form service (Formspree / Basin / Web3Forms).* Rejected because the user requires a separate backend.
- *Firestore (asia-south1) as the lead store.* Rejected because the user chose Supabase.
- *Supabase Edge Functions as the backend, or the browser writing to Supabase directly with the anon key.* Rejected because they violate the separate Cloud Run backend requirement (AC-S3, AC-S9). Supabase is used only as the database.
- *Proxying `/api` through the frontend nginx container.* It would couple the two deployables and violate AC-S2.
- *Google Apps Script → Sheet.* Not a separate deployable service in the repo, and weak abuse controls.

**Recommendation (approved): Option A.** It meets the separate-service requirement (its own
codebase, image, Cloud Run service, CI and rollback). It reuses the ALB already paid for,
keeps lead data in India (Cloud Run asia-south1 and Supabase Mumbai), avoids CORS and cert
churn, and costs about $25/mo, dominated by Supabase Pro. The LB, not nginx, does the
routing, so the frontend and backend stay independently deployable.

## Prerequisites outside the code

These must be done by the user (or by devops under an Ops-track gate). Each one blocks
the AC noted.

1. **Email hosting / MX for `frontierdeploy.co`** (blocks AC-5 fallback, AC-17, AC-26; go-live blocker 2). Choose one (OQ-1, default Google Workspace):
   - Google Workspace Business Starter: about US$6–8/user/mo, regional pricing varies. You can reply as `hello@`, and `hello@` can be a group or alias.
   - Zoho Mail: a free tier for small teams with web-only access, or paid from about US$1/user/mo.
   - Forwarding only (e.g. ImprovMX free tier) to an existing inbox: $0, but replying *as* `hello@` needs extra SMTP setup.

   Add the host's MX records at GoDaddy. Then set the inbox retention rule (12 months or less) on notification mail (AC-35).
2. **SPF** (blocks AC-27): one TXT record at the apex that includes the mail host and the sending provider (or the provider's return-path subdomain), ending `~all`. There is none today.
3. **DKIM** (blocks AC-27): publish the CNAME/TXT keys from the mail host and from Resend. Send from a subdomain such as `notify.frontierdeploy.co`, to isolate reputation. Keep DMARC `p=quarantine`, and add a `rua=` reporting address once the mailbox exists.
4. **Resend account** (blocks AC-17): sign up, verify the sending subdomain, and create a **sending-only** API key restricted to that domain. Store it in Secret Manager as `api-resend-key`. Do not put it in chat, the repo or GitHub. **Choose the plan together with the global cap value** (OQ-20, go-live blocker 1).
5. **Removed 2026-12-20 (Turnstile dropped); no longer required.** Original text: **Cloudflare account for Turnstile** (blocks AC-14): create a widget for `frontierdeploy.co` and `www`, used with action `enquiry`. The **production** site key is public and goes into the frontend build as `VITE_TURNSTILE_SITE_KEY`. The secret goes in Secret Manager as `api-turnstile-secret`. Cloudflare DNS is **not** required, and DNS stays at GoDaddy.
6. **gcloud auth**: the local token is expired (`plans.md:31-32`). The user must run `gcloud auth login` interactively before any devops step:
   - enable Secret Manager (with Data Access audit logs)
   - create the runtime SA and the dedicated backend deployer SA, with resource-level bindings
   - create the four secrets
   - create the Cloud Run service `frontier-ai-deployment-backend` once by hand, with LB-only ingress, the SA, the secrets and the limits
   - turn on AR tag immutability
   - add the API NEG and backend service and the `/api/*` path rule
   - scope WIF to the backend workflow
7. **GitHub:** repo variables for the backend service and image name (`frontier-ai-deployment-backend`) and the backend deployer SA. No secrets. Turn on secret scanning and push protection before the first backend PR (SR-72).
8. **Supabase organisation and project** (blocks AC-16, AC-29 to AC-32). This is done by the user. The CLI steps can be run by devops under the Ops gate.
   - Create (or choose) a **company-owned** Supabase org (OQ-18) with MFA enforced and at least two owners.
   - Start on Free for build. Move to **Pro before go-live** (OQ-16).
   - Accept the DPA.
   - Create the production project in **ap-south-1 (Mumbai)**, which cannot be changed later, on Postgres 17 to match `config.toml`. Store the `postgres` password only in a password manager.
   - Turn on "Enforce SSL".
   - Disable the Data API, or confirm `private` is not exposed.
   - Disable Auth sign-ups.
   - Enable `pg_cron`; the migration can also do this.
   - Link the repo with `supabase link --project-ref <ref>`. This writes only to the git-ignored `supabase/.temp/`.
   - Apply the migrations with `supabase db push` under the Ops gate (OQ-19).
   - Set the `enquiry_writer` password with `psql \password`.
   - Write the pooler URI (transaction mode, **certificate verification on**: `verify-full` or the bundled CA) into Secret Manager as `api-db-url`, from stdin. Do not paste it in chat, the repo or GitHub.
   - Do **not** copy the service-role key anywhere (OQ-17).
9. **`supabase/` folder hygiene:** the untracked `supabase/` folder (from `supabase init`, with a `config.toml` and a `.gitignore` that already ignores `.temp` and `.branches`) gets committed on the feature branch together with `supabase/migrations/`. Before committing, confirm `supabase/.temp/` (which contains generated `start-secrets/`) is excluded.
10. **Privacy policy text** (blocks AC-8, AC-34; go-live blocker 3). It needs:
    - the legal entity name and address
    - a privacy contact
    - the processors: Google Cloud, Supabase and its DPA, Resend (US), and the mail host (Cloudflare Turnstile **Removed 2026-12-20 (Turnstile dropped)**)
    - the data location (India, Mumbai)
    - retention per store: DB 12 months; backups about 7 days; inbox; Resend logs; **30-day platform request logs with IP and UA**
    - the HMAC'd IP
    - the rights of data principals and subjects

    Use the `design.md` §4.4 template. Counsel reviews it if EU/UK prospects are targeted. No legal entity appears anywhere on the site today.
11. ~~**Legal counsel: Turnstile cookie/consent banner** (OQ-21, go-live blocker 4).~~ **Removed 2026-12-20 (Turnstile dropped).**
12. **Node.js 24 LTS** locally for backend development, matching the image (the frontend build stage is separate).

## Out of scope

- Calendar booking for "Book a deployment call". The CTA still scrolls to the form. Calendly or Google appointment scheduling could be a separate task.
- CRM integration (HubSpot etc.), lead scoring, an admin UI for viewing leads (the Supabase table editor and SQL editor, restricted to org members, are enough for v1), Supabase Auth, Storage, Realtime and Edge Functions (only Postgres is used), staging or preview Supabase projects or branching, and marketing email or newsletter opt-in.
- **Supabase network restrictions / Cloud NAT static egress IP** (U-4): not in v1, an accepted risk (R-5).
- Fixing the run.app bypass on the **frontend** service. It is planned separately. This task only sets ingress on the new API service.
- A site-wide CSP/security-headers overhaul. (The Turnstile `script-src`/`frame-src` additions (SR-53) were **Removed 2026-12-20 (Turnstile dropped)**.)
- Terms of service and analytics. (The Turnstile cookie-banner item, OQ-21, was **Removed 2026-12-20 (Turnstile dropped)**.)
- Multi-region or HA deployment, and an SLA.
- Fixing the stale README ports, web fonts, and other items under CLAUDE.md "Known facts".

## Assumptions

1. "The backend" in the request means lead capture for the contact form only. No other backend features are implied by any existing plan, because `plans.md` contains none.
2. Expected volume is low, under 500 genuine enquiries per month.
3. GCP project `frontier-ai-deployment-company`, region asia-south1, and the existing Global External ALB and URL map are reused. The live frontend service is `frontier-ai-deployment-frontend` (`plans.md:40`'s `frontier-ai-web` is stale). The existing **LB** backend service that fronts the frontend is named `frontier-ai-backend` (`plans.md:168`). DevOps runs `gcloud compute backend-services list` before editing the URL map.
4. DNS stays at GoDaddy.
5. The four existing fields and their labels stay the same. `company` stays optional and is marked "(optional)".
6. English only.
7. The untracked `supabase/` directory (from `supabase init`: `config.toml` with Postgres `major_version = 17`, plus `supabase/.gitignore` already ignoring `.branches` and `.temp`) becomes the home of the schema migrations. `supabase/.temp/` contains generated secrets and must stay git-ignored.
8. The team will reply to leads from a human inbox. The system does not send replies.
9. One production Supabase project. Local development and QA use the Supabase CLI local stack (`supabase start`), not a shared cloud project.
10. PR #7 (`ops/production-hardening`) is merged before task 001's frontend and CI changes, or task 001 rebases onto it (`security.md` §10).

## Open questions

Gate 1 approved every default on 2026-12-19, so OQ-1 to OQ-19 are **resolved to their
defaults** unless they are marked as changed. OQ-20 is still **open** and is a go-live
blocker. (OQ-21 was **Removed 2026-12-20 (Turnstile dropped)**.)

- **OQ-1 Email hosting for `hello@frontierdeploy.co`:** Google Workspace, Zoho Mail, or forwarding only (to which existing inbox)? *Default (approved): Google Workspace Business Starter, 1 user, with `hello@` as a group or alias, so the team can reply as `hello@`.*
- **OQ-2 Who receives enquiry notifications and alerts?** *Default (approved): `hello@frontierdeploy.co` for both. Cloud Monitoring alerts also go to the same address.*
- **OQ-3 Routing to the separate backend:** same-origin `/api/*` via the existing LB URL map (Option A), or its own subdomain `api.frontierdeploy.co` (Option B)? *Default (approved): Option A, same-origin `/api/*`.*
- **OQ-4 Bot protection (changed 2026-12-20):** *Decided: the `website` honeypot plus the AC-15 limits (per-IP and DB daily cap). Turnstile **Removed 2026-12-20 (Turnstile dropped)**. Original default: Turnstile (managed, `interaction-only`) plus the `website` honeypot plus the AC-15 limits.*
- **OQ-5 Lead storage details and retention:** *Default (approved): Supabase Postgres in ap-south-1 (Mumbai), `private.enquiries`. 12-month retention enforced in the DB by a daily `pg_cron` job. No user-agent. IP stored only as an HMAC (D-8).*
- **OQ-6 Send an automatic acknowledgement email to the submitter?** *Default (approved): no. Enabling it later requires a SecOps review.*
- **OQ-7 Privacy policy:** who provides the text, and what legal entity name and address go on it? *Default (approved): the user supplies the entity details. The engineer publishes the `design.md` §4.4 template at `/privacy` with `status: 'draft'`. Go-live requires `'approved'` (AC-34).*
- **OQ-8 Target jurisdictions:** *Default (approved): India (DPDP) plus EU/UK (GDPR), designed to the stricter of the two.*
- **OQ-9 Success message copy:** *Default (approved): "Thanks — your message has reached our engineers. We reply within two working days.", shown only after a 2xx.*
- **OQ-10 Should "The workflow" field be required?** *Default (approved): required.*
- **OQ-11 Cloud Armor:** *Default (approved): no for v1.*
- **OQ-12 Transactional email provider:** *Default (approved): Resend. The plan (free vs paid) is tied to OQ-20.*
- **OQ-13 Who owns backend code in the SDLC?** *Default (approved): add a `backend-engineer` agent that owns `backend/` and `supabase/migrations/`. The CLAUDE.md change is approved by the user through the orchestrator.*
- **OQ-14 Backend language/framework (changed 2026-12-19):** *Decided: **Node.js 24 LTS**, Fastify ≥ 5.3.2, plain JavaScript (ESM), `pg` for Postgres, multi-stage Dockerfile on a digest-pinned distroless `nodejs24` non-root base, tests in Vitest. (Node 22 was rejected because it reaches EOL on 2027-04-30.)*
- **OQ-15 Service and image names (changed 2026-12-19):** *Decided: Cloud Run service **`frontier-ai-deployment-backend`**, Artifact Registry image **`frontier-ai-deployment-backend`** (in the existing AR repo, with tag immutability), workflow `.github/workflows/backend-build-deploy.yml`, directory `backend/`. The LB NEG and backend service use distinct names (e.g. `frontier-ai-api-neg`, `frontier-ai-api-bes`). The existing LB backend service `frontier-ai-backend` is not renamed or reused.*
- **OQ-16 Supabase plan, given free-tier auto-pause:** *Default (approved): free for build and test, **Pro (about $25/mo) before go-live**, and no keep-alive hack.*
- **OQ-17 How the backend authenticates to Supabase:** *Default (approved): the dedicated `enquiry_writer` role over the pooler with certificate-verified TLS. Its privileges are as reworded in AC-30 (D-1).*
- **OQ-18 Who owns the Supabase organisation?** *Default (approved): a company-owned org, at least 2 owners, MFA enforced, company billing.*
- **OQ-19 How migrations reach production:** *Default (approved): manual `supabase db push` by devops under the Ops gate.*
- **OQ-20 (OPEN — go-live blocker) Global daily cap value and Resend plan.** The cap must stay below the email provider's daily send quota. Otherwise, during a spam wave, every accepted lead past the quota ends `failed`. The user skipped this decision on 2026-12-19. Options: (a) Resend free tier (100/day) with `GLOBAL_DAILY_CAP` ≤ 90; (b) a paid Resend plan (from about US$20/mo) with a cap below that plan's daily quota (e.g. 200). *Recommended default: (a) with a cap of 90. At under 500 genuine enquiries per month (about 17/day), 90 leaves more than 5× headroom at $0. Revisit if the AC-24(c) alert ever fires on genuine traffic.* The build does not wait for this, because the value is config. Go-live does.
- **OQ-21 — Removed 2026-12-20 (Turnstile dropped); no longer open or a go-live blocker.** Original text: **Does Cloudflare Turnstile require a cookie/consent banner** under GDPR/ePrivacy and DPDP for EU/UK and Indian visitors? *Recommended default (subject to counsel): no banner. Treat Turnstile as strictly necessary security processing, disclose it in the privacy policy (processor, IP and browser signals), and load it only near the form. If counsel says a banner is required, a follow-up UX/FE task adds one before go-live.*

## Suggested track and downstream agents

**Full track.** Status as of 2026-12-19:
1. Requirements, then **GATE 1**: done (approved 2026-12-19). This revision folds in the design and security review.
2. **ux-designer** wrote `design.md`. Done. One open UX follow-up: confirm or reword the four † canonical messages in the API contract.
3. **secops-engineer** design review wrote `security.md` (PASS WITH FINDINGS). Done. D-1 to D-11 are resolved in this revision. U-1, U-3, U-4 and U-6 are decided. U-2 is deferred to OQ-20 and U-5 to OQ-21.
4. **Next: backend-engineer** (new role, OQ-13) for `backend/` and `supabase/migrations/`, and **frontend-engineer** for `Contact.jsx`, `site.js` (`contactForm`, `privacyPolicy`), `Footer.jsx`, `index.css`, the `/privacy` entry and the `vite.config.js` proxy and input. They build against the API contract and `security.md` §7.
5. **devops-engineer** (Ops sub-track with its own **gate before any GCP/DNS/GitHub/Supabase change**). It covers:
   - the backend CI workflow (AC-25)
   - the rollback procedure (AC-S5)
   - the Supabase link and migration apply (AC-31)
   - the secrets, SAs and WIF (AC-21)
   - the NEG, backend service and URL-map path rule (AC-20)
   - the MX/SPF/DKIM records (AC-26/27)
   - the alerts (AC-24)
   - the CSP change on top of PR #7
   - the go-live blocker checklist
6. **qa-engineer**:
   - set up Vitest and Playwright plus axe
   - DB tests on the local Supabase stack (AC-29 to AC-32, AC-15c)
   - the canary-PII test (AC-22)
   - contract conformance (AC-33)
   - verify every AC, with AC-28 after release
7. **code-reviewer** and **secops-engineer** (diff review) in parallel, then the fix loop.
8. **devops-engineer** release prep, including the **go-live blockers** list, then **GATE 2**.
9. **sre-engineer**:
   - deploy verification (AC-20, AC-23, AC-28)
   - a backend-down drill and a rollback drill (AC-S5, AC-S6)
   - the forged-XFF rate-limit check (AC-15)
   - an alert test (AC-24)
   - the runbook: notification failed, rows stuck at `pending`, spam surge, deletion across DB, inbox and Resend (AC-35), and secret rotation

Suggested build order, to reduce risk:
1. Mail prerequisites first (MX/SPF/DKIM). They need DNS propagation time, and the AC-5 fallback depends on them.
2. Then the migrations and the backend, with the URL map.
3. Then the frontend wiring.
4. Then `/privacy`.
5. Go-live only when every go-live blocker is cleared.

After release, update CLAUDE.md "Known facts", which says "No backend" and "Contact form is a stub".
