# 001: Test report (QA)

- Track: **Full**. Phase: Testing. Branch `feature/lead-capture-backend`; everything is uncommitted working-tree output from frontend-engineer, backend-engineer and devops-engineer.
- Date: 2026-12-19. Machine: macOS, Node v25.2.0 locally (backend `engines` is `>=24 <25`, so CI must use Node 24 for the backend; see CI wiring). Local Supabase stack (CLI v3.0.0) was already running and was left running.
- Reads: `requirements.md` (ACs and API contract), `design.md`, `security.md`, `release.md` (read-only).
- **Overall verdict: FAIL.** AC-8 fails on one sub-criterion: footer and header links on `/privacy` do not land on the homepage sections (B-1). AC-7 fails a minor character-rule parity check (B-3). B-2 does not break an AC, but local dev using the documented Turnstile test keys can never submit successfully. All other locally testable ACs pass. Cloud, DNS, mail and post-release ACs are NOT TESTED, with reasons below.

---

## 1. Test tooling added (needs approval)

This is the first task in the repo that needs frontend tests. I added the minimum set:

| Item | Value |
|---|---|
| `frontend/package.json` devDependencies (exact pins) | `vitest 3.2.7` (supports vite ^5; dedupes to the existing vite 5.4.21), `jsdom 26.1.0` (jsdom 27+ drops Node 25 in `engines`), `@testing-library/react 16.3.3`, `@testing-library/dom 10.4.2`, `@testing-library/user-event 14.6.15`, `@testing-library/jest-dom 6.10.0`, `@playwright/test 1.66.1`, `@axe-core/playwright 4.14.1` |
| Scripts | `test` = `vitest run`, `test:watch` = `vitest`, `test:e2e` = `playwright test` |
| `frontend/vitest.config.js` | jsdom; include `src/**/*.test.{js,jsx}`; setup `src/test/setup.js` (jest-dom + cleanup); `server.fs.allow: ['..']` so the AC-33 test can read the backend messages module; test-only env `VITE_TURNSTILE_SITE_KEY` = Cloudflare's public test site key |
| `frontend/playwright.config.js` | Chromium only, 1 worker; output dir is `node_modules/.playwright/test-results` (git-ignored, no new ignore rules needed); three `webServer`s (see §3) |
| Unit/component tests | `frontend/src/lib/enquiry.test.js`, `frontend/src/lib/contract.test.js`, `frontend/src/lib/turnstile.test.js`, `frontend/src/components/Contact.test.jsx`, `frontend/src/components/PrivacyPolicy.test.jsx` |
| E2E | `frontend/e2e/contact.spec.js`, `frontend/e2e/site.spec.js`, `frontend/e2e/support/fixtures.js`, `frontend/e2e/support/backend-server.mjs` |
| `npm audit --omit=dev` | 0 vulnerabilities (shipped deps unchanged) |
| `npm audit` (all) | Dev-only advisories are reported: esbuild/vite dev server (existing), plus `@vitest/mocker`, `tinypool`, `source-map-js`, `semver`, which come in through vitest 3. The fix is vitest 4+, which needs vite ≥ 6, so it belongs with a later vite upgrade. Not a gate, matching the current CI policy. |

No product code, existing backend test, `.github/**`, `backend/certs/**` or `release.md` was modified. No backend test files were added: the existing suite already covers the backend ACs, and the gaps I found are listed as bugs.

---

## 2. Commands run and results

```text
$ cd backend && npm test                                   (run twice: before and after e2e)
 Test Files  9 passed (9)
      Tests  331 passed (331)          # 0 skipped -> DB integration tests ran against local Supabase

$ cd frontend && npm ci && npm run build
dist/index.html                    0.85 kB
dist/privacy/index.html            0.86 kB
dist/assets/privacy-Dt-cL7de.js    4.31 kB │ gzip:  1.95 kB
dist/assets/main-BHE6FkNO.js      17.20 kB │ gzip:  5.87 kB
dist/assets/index-QHwfNqjI.js    150.31 kB │ gzip: 49.11 kB
✓ built in 384ms                                            -> PASS (two entries)

$ cd frontend && npm test
 Test Files  1 failed | 4 passed (5)
      Tests  3 failed | 128 passed (131)
 × AC-7 character-rule parity ... name containing U+200E LRM -> invalidChars   (B-3)
 × ... U+200F RLM   × ... U+061C ALM

$ cd frontend && npx playwright test
  33 passed, 2 failed, 1 skipped (1.3m)
  ✘ site.spec.js › AC-8 /privacy › footer links on /privacy return to the homepage sections   (B-1)
  ✘ site.spec.js › AC-8 /privacy › privacy header links go home and to the contact form        (B-1)
  - site.spec.js › real Cloudflare siteverify with the test secret (opt-in, QA_REAL_TURNSTILE=1) (B-2)

$ QA_REAL_TURNSTILE=1 npx playwright test e2e/site.spec.js
  ✘ README local-dev setup accepts a submission  -> Expected: 201  Received: 400                (B-2)

$ supabase db lint --level error      -> "No schema errors found", results: []
$ supabase migration list             -> 4 migrations, local == applied
$ git check-ignore supabase/.temp supabase/.branches   -> both ignored
$ grep -rniE "password" supabase/migrations             -> comments only ("NO PASSWORD here")
$ grep -nE "proxy_pass|fastcgi_pass|upstream|uwsgi_pass|grpc_pass" frontend/nginx.conf frontend/security-headers.conf  -> none
$ grep -rEl "supabase\.co|eyJ…|sb_publishable_|sb_secret_|postgres(ql)?://|VITE_SUPABASE" frontend/dist  -> none
$ grep -rl "1x00000000000000000000AA" frontend/dist     -> none (the normal build has no test key)
$ grep -rn "backend/" frontend --exclude-dir=node_modules --exclude-dir=dist  -> none
```

**nginx frontend image.** Command: `docker build --build-arg VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA --build-arg GIT_SHA=qa001test frontend/`, then `docker run -p 18088:8080`. Container and image were removed afterwards.

```text
GET /privacy   -> HTTP/1.1 200, Cache-Control: no-cache, <title>Privacy policy — Frontier AI Deployment Company</title>
GET /privacy/  -> 200 ;  GET / -> 200 (homepage title)
Content-Security-Policy (both): default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self';
  img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self';
  form-action 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'
POST /api/enquiries on the frontend container -> 405 text/html (no proxy in nginx; AC-S2)
Files in /usr/share/nginx/html: 50x.html, assets/{index-*.css,index-*.js,main-*.js,privacy-*.js}(+.gz), favicon.svg(+.gz),
  index.html, privacy/index.html, version.txt   -> static assets only (AC-S1)
Processes: nginx master + workers only
Headless Chromium on the container (/ at 1280 and 375, /privacy): securitypolicyviolation events = [] on all three;
  horizontal overflow 0; submitting with no backend -> "Something went wrong on our side… hello@frontierdeploy.co"
```

**Bundle-size NFR.** I exported `main` with `git archive` into the scratchpad and built it there: main's JS was 50.52 kB gzip. This branch's homepage JS is 5.87 + 49.11 = 54.98 kB gzip, so the change adds **+4.5 kB**, well under the 50 kB budget. The policy text is only in `privacy-*.js`.

---

## 3. E2E harness (how the real stack was run)

```
Chromium ──> vite preview :4173 (production build, test site key, /api proxy from vite.config.js)
                 └─/api──> harness front door :18080 ──> real backend app (backend/src via buildApp, NODE_ENV=development)
                                                            ├─ pg as enquiry_writer ──> local Supabase :54322 (private.enquiries)
                                                            ├─ Turnstile siteverify ──> local mock HTTP server
                                                            └─ Resend /emails       ──> local mock HTTP server (records payloads)
vite preview :4174 (same build, /api proxied to closed port 9)  -> "backend process down" scenario (AC-S6)
```

- **Backend:** the backend code is unmodified, and `buildApp`, `loadConfig` and `createDb` are imported from `backend/src`. Config: `NODE_ENV=development`, `DB_SSL=disable`, `TURNSTILE_SECRET=1x0000000000000000000000000000000AA`, `TURNSTILE_EXTRA_HOSTNAMES=localhost,example.com`, `GLOBAL_DAILY_CAP=90`, a random `IP_HASH_KEY`, and a dummy `re_…` key.
- **enquiry_writer password:** set the same way the backend DB tests set it. A random per-run password is stored as a client-computed SCRAM verifier (`alter role … password '<SCRAM>'`). On shutdown the harness runs `alter role enquiry_writer password null` and deletes the run's rows (`email like '%@qa-e2e.example'`). Verified after the final run: 0 test rows left, `rolpassword is null` = true.
- **Resend / Turnstile:** the backend has **no setting to override either URL**; both are constants (SR-11/SR-39). The harness therefore uses the same seam as the backend's own tests, `buildApp({ fetchImpl })`. Its fetch rewrites only those two constant URLs to real local mock HTTP servers, so the backend's own `fetch`, `readCapped`, timeout and status handling still run. The mock email server records every payload and `Idempotency-Key`. Modes switched per test: siteverify `ok`/`fail`/`down`/`real` and Resend `ok`/`fail`.
- **Origin:** ports 5173 and 5174 on this machine are taken by other projects' dev servers, which I left running. `vite preview` therefore runs on 4173. The backend's only non-production origin is `http://localhost:5173` (AC-11), and `changeOrigin:false` forwards `Origin: http://localhost:4173`, which gets a 403. The harness front door maps exactly `http://localhost:4173` to `http://localhost:5173`. Every other Origin is passed through, so 403 paths stay real. Chromium ignores an Origin override from `route.continue`. See B-4.
- **Per-test client IP:** a Playwright route on own-origin `/api/*` only (third-party requests are not touched) adds a unique `X-Forwarded-For: <test ip>, 34.120.0.1`, which is how the ALB shape looks. Each test therefore gets its own rate-limit bucket.
- **Browser Turnstile:** the real Cloudflare script with the always-pass test site key. The happy path receives `XXXX.DUMMY.TOKEN.XXXX` from the live widget.

---

## 4. Acceptance criteria

Legend: **PASS** = exercised and passed. **FAIL** = exercised and failed. **NOT TESTED** = not exercised (reason given). FE-unit = `frontend/src/**` Vitest; E2E = Playwright; BE = backend Vitest suite (run by me, 331/331).

### Separate backend service

| AC | Result | Test(s) / evidence |
|---|---|---|
| AC-S1 | **PASS** (local) | `grep -rn "backend/" frontend` (excluding node_modules/dist) → none. The nginx image contains only static assets (file list in §2). BE `static.test.js` › "backend source imports nothing from frontend/". `backend/` has its own package.json, lockfile and Dockerfile. BE `static.test.js` checks Node 24 `engines` and FROM pinned by digest. Note: two test-only files load backend modules at test time and are never bundled: `frontend/src/lib/contract.test.js` (AC-33 requires it) and `frontend/e2e/support/backend-server.mjs`. |
| AC-S2 | **PASS** | No `proxy_pass`/`fastcgi_pass`/upstream in `frontend/nginx.conf`. POST `/api/enquiries` on the container → nginx 405 HTML. Only nginx processes run in the container. |
| AC-S3 | NOT TESTED | Needs GCP (`gcloud run services list`), not available to QA. SRE/devops at release. |
| AC-S4 | NOT TESTED | Needs workflow runs on `main` and revision lists. Devops is changing `.github/**` in parallel. |
| AC-S5 | NOT TESTED | Cloud rollback drill. SRE. |
| AC-S6 | **PASS** (local) | E2E `contact.spec.js` › "AC-S6 frontend survives backend outage" (5 tests): route aborted → *unreachable* copy in < 15 s; 503 JSON → *server-error*; LB-style 502 HTML → *server-error*, and the `<b>` is not rendered; **backend process down** (separate preview proxied to a closed port) → page 200, all sections attached, *"Your message was not sent."*, no Thanks; no response → *timeout* copy at 15 s (measured 13–17 s window). Every test asserts no `pageerror`. FE-unit covers 12 status/body variants plus offline/unreachable/timeout. Production drill: SRE. |
| AC-S7 | **PASS** (bundle) | E2E `site.spec.js` › "AC-S9 / AC-S7 built bundle": the bundle contains `/api/enquiries` only as a relative path, with no absolute API URL and no secrets. The normal `dist/` has no test key. "Not a test key on `main`" is enforced by devops' deploy-workflow check, which QA did not run. |
| AC-S8 | **PASS** (partial) | The `/api` proxy is configured for `server` and `preview`, and the e2e suite exercises it end to end via `vite preview`. `npm run dev` itself was **not run**: port 5173 is taken by an unrelated project here. Backend `docker build backend/` was not run by QA; CI `backend-test.yml` does it. See B-2 and B-4 for local-dev defects. |
| AC-S9 | **PASS** (local) | `package.json` has no `@supabase/*`. `dist/` grep (§2) is clean, and the E2E bundle test is clean. No `VITE_SUPABASE_*` exists anywhere in `frontend/`. E2E happy path records every request host: the only non-localhost host is `challenges.cloudflare.com` and there is zero `*.supabase.co`. The live-site network trace is SRE's. |

### Form behaviour

| AC | Result | Test(s) / evidence |
|---|---|---|
| AC-1 | **PASS** | FE-unit `Contact.test.jsx` › "AC-1 request": one POST to `/api/enquiries`, `credentials: same-origin`, exactly the six keys, `company:""` when empty, honeypot sent verbatim. E2E happy path: exactly one POST, same origin as the page, the six keys, `turnstileToken` = real widget token. |
| AC-2 | **PASS** | FE-unit: `aria-disabled="true"` with no `disabled` attribute, "Sending…", all four fields `readonly`, `activeElement` = button during the request; double-click, triple Enter, two `submit` events in one tick → 1 fetch and 1 `getToken`. E2E (real browser, response held): dblclick + 2× Enter → **1** POST and **1** DB row; focus stays on the button ("Sending…" then "Send it over"). |
| AC-3 | **PASS** | FE-unit: the success copy appears only after the 2xx resolves; a 2xx with a non-JSON body counts as success; fields are cleared; Turnstile reset; success clears on the next keystroke. E2E happy path, keyboard and mobile: exact OQ-9 copy in `role=status`, all fields empty. |
| AC-4 | **PASS** | FE-unit "AC-4 / AC-33 server field errors": two-field 400 → both fields get `aria-invalid` plus an accessible description equal to the canonical text, and focus goes to the first invalid field **in DOM order** (email before workflow, even though JSON order was reversed); values are kept. E2E server-400 path: the real backend rejects a workflow control char, values are kept, nothing is stored and no Thanks is shown. |
| AC-5 | **PASS** | FE-unit, 12 cases: 429→rate-limited; 500, 503, 502-HTML, 404-non-JSON, 400-non-JSON and malformed JSON → server-error; 403, 413, 415, 400 `body` → generic; 400 captcha → captcha-expired; network online → unreachable; offline → offline; no token → captcha-failed; 15 s → timeout. Each case asserts the lead copy, a `mailto:hello@frontierdeploy.co` link where the copy has `{email}`, values kept, no Thanks, focus on the button. E2E: real 429 (§AC-15), real 503 (siteverify down), blocked Turnstile, outage cases. *Dependency AC-26 (mail) remains a go-live blocker.* |
| AC-6 | **PASS** | FE-unit: both live regions exist and are empty on mount; two identical 500s → the alert's inner node is a **new** element (old one detached); the alert is cleared at the start of the next attempt. E2E: MutationObserver on `role=alert` records a childList mutation on the repeated identical error. (Not checked with a real screen reader.) |
| AC-7 | **FAIL** (minor) | FE-unit: `novalidate`, `required` on name/email/workflow only, `type=email`, `maxlength` 100/254/200/5000, `autocomplete`; 14 canonical-message cases and 7 boundary cases pass; empty submit sends no request (unit and E2E). **Fails:** `enquiry.test.js` › "character-rule parity": the client accepts U+200E LRM, U+200F RLM and U+061C ALM in name/company, but the server rejects them (B-3). |
| AC-8 | **FAIL** | PASS parts: `curl /privacy` on the nginx image → 200 with the privacy `<title>` and no 301; the E2E request test checks title, meta description, canonical and `lang="en"`; the form link has accessible name "privacy policy (opens in a new tab)", `target=_blank`, `rel=noopener`, and opens a popup that renders the policy; the notice is the next sibling after `.contact-submit`; the footer "Privacy" link (same tab) renders the policy; `/privacy` loads no Turnstile (no Cloudflare request, no script tag). **FAIL:** footer links on `/privacy` (`/#services`, `/#products`, `/#os`, `/#about`, `/#contact`) and the header CTA `/#contact` land on the homepage URL but **do not scroll to the section** (0/20 measured). See B-1. |

### Backend

For these I ran the backend suite (331/331) and spot-checked the tests named below. The E2E suite adds checks through the real HTTP stack.

| AC | Result | Test(s) / evidence |
|---|---|---|
| AC-9 | **PASS** | BE `contract.test.js` › every contract row with exact `{errors:…}` equality; unknown key, number `name`, CRLF `Bcc:` name, prototype poisoning → `body`; "never echoes input". E2E server-400: the response body does not contain the submitted text. |
| AC-10 | **PASS** | BE `http.test.js` › AC-10 methods (405 + `Allow: POST`), content types (415 for text/plain, form, multipart), 16 385 B → 413 not parsed, declared Content-Length refused. E2E: GET via proxy → 405 `Allow: POST`. |
| AC-11 | **PASS** | BE `http.test.js` › AC-11 (missing, `null`, http, suffix trick, Sec-Fetch-Site) and localhost:5173 allowed only outside production. E2E via proxy: `https://frontierdeploy.co.evil.com` → 403 `{"error":"forbidden"}`; no Origin → 403; no `access-control-*` headers. |
| AC-12 | **PASS** (local latency) | BE SR-47 headers on 200/201/400/403/404/405/413/415/429/500/503 (spot-checked: `expectSecurityHeaders` asserts every header value and the absence of `access-control-*`, `server`, `x-powered-by`); "no internals in any response body". E2E: the accepted request took 46 ms in the app log. The p95 < 2 s at the LB is SRE's. |
| AC-13 | **PASS** | BE `pipeline.test.js` › honeypot (fresh UUID, nothing stored or sent, `spam_honeypot`, counts toward the attempt limit). FE-unit: wrapper `aria-hidden="true"`, input `tabindex=-1`, `autocomplete=off`, not in the a11y tree, skipped by Tab. E2E: honeypot filled → 201 and success UI, **0 DB rows, 0 emails**. |
| AC-14 | **PASS** | BE `pipeline.test.js` › Turnstile (success false, hostname, action, age, 3 s timeout → 503, unparseable → 503, request shape); BE `config.test.js` › test secrets refused in production. E2E: siteverify `fail` → 400 → captcha-expired alert, nothing stored; siteverify `down` → **503 `{"error":"unavailable"}`** → server-error alert; script blocked in the browser → captcha-failed alert and **no** API request. See B-2: the README's local test-key setup is always rejected. |
| AC-15 | **PASS** (local) | BE (a) 31st attempt → 429 before Turnstile/DB, forbidden-origin/415 also count, sliding window; (b) 6th accepted → 429, forged left XFF entries share a bucket, IPv6 /64; (c) DB test: cap N → (N+1)-th insert as `enquiry_writer` = **P0429** and the app returns 429 `rate_limited_global`; production startup refuses a cap mismatch. **E2E real 429:** 30 requests from one client key, then a UI submit → 429, `Retry-After` > 0, `{"error":"rate_limited"}`, rate-limited alert, values kept, nothing stored. The forged-XFF production check is SRE's. |
| AC-16 | **PASS** (local) | E2E happy path: row in `private.enquiries` with id = UUIDv4 matching the email's Idempotency-Key; name trimmed and NFC (input had padding); `ip_hash` 64 hex, not containing the raw IP; `received_at` from the DB; `sent`/1/`notified_at` set. BE: DB unreachable → 503, write failure → 500, DB test "AC-16 end to end through the API with the real database". Mumbai region: NOT TESTED (cloud). |
| AC-17 | **PASS** | E2E (mock Resend over real HTTP): exactly one email; `to:["hello@frontierdeploy.co"]`, `from` notify address, `reply_to` = submitter, `subject` = `New enquiry: Asha Rao (Example Bank)`, no `html`/`cc`/`bcc`, text starts with "Unverified website submission", contains the id and not the hash; `Idempotency-Key` = id. BE `units.test.js` › raw `\r\nBcc:` + `<script>` at mailer level → single-line subject, no html, one recipient. |
| AC-18 | **PASS** | E2E Resend `fail`: UI shows success (201); row `notification_status='failed'`, `notification_attempts=2`; the mock received 2 calls with the same Idempotency-Key; log `notify_failed`. BE: 4 s per attempt, 12 s deadline, no work after the response. |
| AC-19 | **PASS** | E2E happy path: exactly one email, and it goes to the team address. The submitter gets nothing. |
| AC-20 | NOT TESTED | Cloud Run ingress / URL map. Devops/SRE. |
| AC-21 | **PASS** (code) / NOT TESTED (GCP) | BE `config.test.js` › production refuses missing, empty, placeholder and test secrets, `DB_SSL=disable`, short IP key, bad Resend key; `main()` logs names only and exits 1. Secret Manager, pinned versions and the SA are NOT TESTED (cloud). |
| AC-22 | **PASS** | BE `logging.test.js` (spot-checked): canary values for name, email, company, workflow, token, 3 XFF IPs, a pg "Failing row" detail and the secrets are searched in **logger output and raw stdout/stderr/console** across success, 400 ×3, captcha-fail, Turnstile-down, DB-fail, global cap, notify-fail, honeypot, forbidden origin, 415, 429 and crash; each log line's exact key set is checked. E2E: the app log contains the enquiry id and none of email, name, company, workflow or client IP. |
| AC-23 | **PASS** | BE `http.test.js` › AC-23 (no DB/provider touched). E2E via proxy: `GET /api/healthz` → 200 with the SR-47 headers. |
| AC-24 | NOT TESTED | Cloud Monitoring alerts. Devops/SRE. |
| AC-25 | NOT TESTED | Workflow file is owned by devops and was being edited in parallel. QA did not run Actions. |
| AC-26, AC-27 | NOT TESTED | DNS/MX/SPF/DKIM, outside code. Go-live blocker 2. |
| AC-28 | NOT TESTED | Production end-to-end, after release. |
| AC-29 | **PASS** (local) | BE DB tests (spot-checked): RLS enabled **and forced**; exactly 3 policies, all `TO enquiry_writer`; anon, authenticated, service_role and PUBLIC have no schema, table or function privilege (catalog checks); `set local role anon/authenticated` → select/insert/update/delete each fail with **42501**; local REST `/rest/v1/enquiries`, `Accept-Profile: private` and GraphQL introspection → error, no rows, no `enquir` type. `supabase db lint --level error` → no findings. Production probes: SRE/devops. |
| AC-30 | **PASS** (local) | BE DB tests (spot-checked): `expectDenied` asserts SQLSTATE **42501** specifically (not just "any error") for `select *`/email/name/workflow/ip_hash/received_at, delete, truncate, drop, alter, create, insert setting `received_at`/status, update name/email/`received_at`, `returning email`, `auth.users`, settings, cap change, purge, trigger fn, storage, cron; RLS hides 2-hour-old rows and blocks their update; `select id` returns only the last hour. Role attributes: no superuser/bypassrls, conn limit 10, `statement_timeout` 5 s, no membership. BE `db.unit.test.js`: a TLS handshake against a server with a **wrong CA fails** (openssl-generated certs). |
| AC-31 | **PASS** (partial) | 4 timestamped migrations applied locally (`supabase migration list`); `git check-ignore` confirms `.temp` and `.branches` are ignored; no password in migrations (BE test checks `schema_migrations` statements too). I did **not** run `supabase db reset` myself (it would wipe the shared local stack mid-task). CI `backend-test.yml` runs `db reset` + lint. Production drift check is devops'. |
| AC-32 | **PASS** (local) | BE DB tests: purge removes the 13-month row and keeps the 11-month row; a daily pg_cron job exists; a run is recorded in `cron.job_run_details`. |
| AC-33 | **PASS** | BE `contract.test.js` covers every contract row verbatim. FE `contract.test.js` (new, cross-suite): frontend `CANONICAL_FIELD_ERRORS` **equals** backend `MESSAGES` per field key, and both equal the canonical table parsed from `requirements.md` (including `captcha`/`body` on the backend). FE `Contact.test.jsx`: each of the 10 canonical field strings is rendered as-is from a 400; `"<b>x</b>"` and `Your input "Acme" is bad` are **never** rendered (not in text, not as HTML, no `<b>` element), and the field's own copy is shown instead. |
| AC-34 | **PASS** (UI) / NOT TESTED (release gate) | FE `PrivacyPolicy.test.jsx`: `status` is `'draft'` or `'approved'`; `'draft'` → exact banner `Draft for legal review — not yet in effect.` as `role=note`; `'approved'` → no banner; a typo value still shows it (fail-safe). E2E: banner on `/privacy`. **Current value is `'draft'`**, so go-live blocker 3 is open. Devops' checklist enforcement was not run. |
| AC-35 | NOT TESTED | Runbook/release procedure (SRE/devops); not code. |

### NFR and regression checks

| Check | Result | Evidence |
|---|---|---|
| axe (wcag2a/aa, 21a/aa, 22aa) | **PASS** | E2E: `/` (0), `/` with client errors shown (0), `/` with server-error alert (0), `/privacy` (0) |
| Keyboard only | **PASS** | E2E: from page top, Tab reaches `#c-name`; type → Tab through email, company, workflow → button (the honeypot and the invisible Turnstile are skipped); focus ring outline ≥ 2 px, not `none`; Enter → success, 1 POST, 1 row; next Tab → privacy link |
| Mobile 375 px | **PASS** | E2E: no horizontal overflow on `/` and `/privacy`; submit button is full form width and ≥ 24 px tall; tap-submit → success and DB row; screenshot saved in Playwright output. Container check at 375 px also showed 0 overflow and 0 CSP violations |
| Desktop 1280 px | **PASS** | All E2E tests not marked mobile run at 1280×900 |
| CSP / headers (nginx) | **PASS** | §2: exact CSP on `/` and `/privacy`, 0 `securitypolicyviolation` events with the live Turnstile test widget |
| Nav dropdowns | **PASS** | E2E: Services, Industries and DeploymentOS each open (`aria-expanded=true`, ≥ 3 links) and close on Escape; outside click closes |
| In-page anchors | **PASS** | E2E: a dropdown item scrolls its section into view; every `href="#…"` on `/` has a target id |
| Contact/CTA | **PASS** | E2E: both "Book a deployment call" CTAs are `#contact` and scroll there; `mailto:hello@frontierdeploy.co` and the web link are visible |
| Console | **PASS** | E2E: no console errors or page errors on load with Turnstile running (3 s soak) |
| Bundle-size budget | **PASS** | +4.5 kB gzip vs `main` (§2) |

---

## 5. Security spot checks (backend tests actually assert what they claim)

| Claim | Verdict | What I looked at |
|---|---|---|
| RLS/grant denials | Sound | `expectDenied` wraps each statement in `begin`/`rollback` and asserts `err.code === '42501'`, so a different failure (syntax, missing table) would **fail** the test. anon/authenticated sessions use `set local role` inside a transaction. PUBLIC is checked through `aclexplode` on schema, tables and functions. |
| SR-47 header set | Sound | `expectSecurityHeaders` iterates the exported `SECURITY_HEADERS` and compares every value exactly on 9 status classes plus 429/500/503, and asserts no `access-control-*`, `server` or `x-powered-by`. Weak spot: the test compares against the app's own constant. A wrong value in `SECURITY_HEADERS` would pass, but the values match SR-47 by my reading, and the CI container smoke test asserts them independently. |
| Log canary (SR-45) | Sound | Spies on `process.stdout.write`, `process.stderr.write` and `console.*` **as well as** the logger. 12 paths + 429 + crash. Needles include the XFF IPs, a pg `Failing row` detail and the secrets. Response bodies are also checked. |
| Wrong CA (SR-34) | Sound | A real TLS server is set up with an openssl cert; the client uses a different self-signed CA → handshake rejected; the positive control with the right CA succeeds. It skips only if openssl is missing, and openssl was present here. |
| Turnstile action check | **Gap** | All BE Turnstile tests use a fake siteverify that returns `action:'enquiry'`. Cloudflare's real test-secret response has **no `action` field**, which leads to B-2. The production path is unaffected, because real keys return the action. |

---

## 6. Bugs found

### B-1 (Medium): links from `/privacy` to `/#section` do not scroll to the section (AC-8 fail)

- **Owner:** frontend-engineer. **Suspected files:** `frontend/src/main.jsx` / `frontend/src/App.jsx`. The links come from `frontend/src/data/site.js` `footerLinks` and `PrivacyHeader.jsx`.
- **Steps:** `npm run build && npm run preview`, open `/privacy`, then click footer "About" (or "Services", or the header "Book a deployment call").
- **Expected (AC-8):** the homepage opens scrolled to `#about`.
- **Actual:** URL is `/#about`, but the page stays at `scrollY = 0` and the section is about 4,500 px below. Measured **0/20** over 5 anchors × 4 tries (Chromium). A fresh load of `/#services` on **`main`** also does not scroll (0/20), so the root cause predates this task: React renders after the browser's fragment scroll. Before this task nothing linked cross-document to `/#…`. The new `/privacy` page is the first thing to do so.
- **Suggested fix:** after the first render on the homepage, if `location.hash` names an element, `scrollIntoView()` it. The existing `scroll-margin-top` handles the sticky nav.
- **Tests:** `e2e/site.spec.js` › "footer links on /privacy return to the homepage sections" and "privacy header links go home and to the contact form".

### B-2 (Medium, dev/test environments only): with the documented Cloudflare test keys, every submission is rejected as `captcha_failed`

- **Owner:** backend-engineer (secops to review the fix). **Suspected file:** `backend/src/turnstile.js` (`data.action !== TURNSTILE_ACTION`). Also `backend/README.md` "Run locally".
- **Steps:** run the backend with `NODE_ENV=development`, `TURNSTILE_SECRET=1x0000000000000000000000000000000AA` and `TURNSTILE_EXTRA_HOSTNAMES=localhost,example.com` (the README setup). Submit a valid body with token `XXXX.DUMMY.TOKEN.XXXX`, with Origin `http://localhost:5173`.
- **Real Cloudflare response:** `{"challenge_ts":"…","error-codes":[],"hostname":"example.com","metadata":{"result_with_testing_key":true},"success":true}`. It has **no `action`**.
- **Expected:** a local end-to-end submit works (AC-S8; README).
- **Actual:** `400 {"errors":{"captcha":"The automatic spam check expired or failed."}}`; the log shows `captchaErrorCodes:["action-mismatch"]`. Reproduced by curl and by the opt-in E2E test (`QA_REAL_TURNSTILE=1`, Expected 201, Received 400).
- **Impact:** production is unaffected, because real keys return `action`. Every local, CI or staging run with test keys can never reach the DB/mail path. That is why the E2E suite uses a siteverify mock.
- **Suggested fix:** outside production only, and only when `metadata.result_with_testing_key === true`, skip the action check. Alternatively, document that local dev cannot complete a submission with test keys.

### B-3 (Low): client accepts bidi marks that the server rejects (AC-7 parity)

- **Owner:** frontend-engineer. **Suspected file:** `frontend/src/lib/enquiry.js` `SINGLE_LINE_FORBIDDEN`. It lacks `‎ ‏ ؜`, which backend `validation.js` `BIDI_RE` includes.
- **Steps:** type `Asha<U+200F>Rao` as the name (common when pasting RTL names) and submit.
- **Expected:** the client shows *"Remove line breaks and special characters from your name."* before sending.
- **Actual:** the request is sent; the server returns that canonical message, and the form renders it. The user impact is small (an extra round trip and a Turnstile token used up).
- **Tests:** `src/lib/enquiry.test.js` › "AC-7 character-rule parity" (3 failing).
- Related, no action unless requirements wants it: the check order differs for a 101-character name that also has a control char (client says *too long*, server says *special characters*).

### B-4 (Low): `npm run preview` with a local backend always gets 403

- **Owner:** frontend-engineer (`vite.config.js` preview proxy) or backend-engineer (`DEV_ORIGINS` in `backend/src/config.js`).
- **Steps:** run the backend on 8080 in development, then `npm run build && npm run preview` (port 4173), then submit.
- **Expected:** the same local flow as `npm run dev`.
- **Actual:** `changeOrigin:false` forwards `Origin: http://localhost:4173`; the only dev origin allowed is `http://localhost:5173` → 403 → generic alert. The E2E harness works around this (§3).
- **Fix options:** run preview on 5173 (`preview.port`), add `http://localhost:4173` to the non-production allow-list, or document it.

### B-5 (Low, requirements/UX gap): a stray control character in the workflow gives an unhelpful message

- **Owner:** requirements-analyst/ux, then backend + frontend. **Files:** `backend/src/validation.js` (workflow control char → `body`) and `frontend/src/lib/enquiry.js`.
- **Steps:** paste text containing e.g. U+000B (vertical tab) or U+0007 into "The workflow" and submit.
- **Expected:** the user is told which field is wrong and how to fix it (WCAG 3.3.1/3.3.3).
- **Actual:** server 400 `{"errors":{"body":…}}` → the *generic* alert says "reload the page and try again". Reloading does not help, and no field is marked. Verified in E2E (`AC-4/AC-9 via the real backend`).
- **Suggestion:** add a canonical workflow message (or strip these characters client-side), in both lists and the contract.

### Observations (not bugs)

- After a 2xx the form does not read the response body. Chromium then never completes the body, so `response.json()` in Playwright hangs; the tests take the id from the DB row instead. This is harmless to users.
- `frontend/Dockerfile` copies the whole context into the build stage, so `e2e/`, `*.test.*`, `src/test/` and the test configs now enter it. They are not bundled (dist verified), but `npm ci` in the image now also installs the test devDependencies. **Devops:** consider adding `e2e`, `src/**/*.test.*`, `src/test`, `playwright.config.js`, `vitest.config.js` to `frontend/.dockerignore`.

---

## 7. CI wiring for devops (do not change test files; add jobs)

**Frontend unit (fast, no services).** Add to `ci.yml` job `build` after "Install dependencies", or as its own job:

```yaml
      - name: Unit and component tests
        working-directory: frontend
        run: npm test
```

This runs on Node 26 (same as the existing job). It reads `backend/src/messages.js` and `docs/sdlc/001-lead-capture-backend/requirements.md` from the checkout, so it needs the full repo checkout (the default). There are no network calls.

**Frontend e2e (needs the backend deps + local Supabase + Chromium + internet to `challenges.cloudflare.com` for the Turnstile widget):**

```yaml
  e2e:
    name: Frontend e2e (Playwright + axe)
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      SUPABASE_CLI_VERSION: "3.7.0"           # same pin + SHA as backend-test.yml
      SUPABASE_CLI_SHA256: d2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with: { persist-credentials: false }
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: "24"                   # the harness runs backend/src in-process; backend engines = 24
          cache: npm
          cache-dependency-path: |
            frontend/package-lock.json
            backend/package-lock.json
      - run: npm ci --ignore-scripts
        working-directory: backend
      - run: npm ci
        working-directory: frontend
      - name: Install Supabase CLI
        # identical step to backend-test.yml (download, sha256sum -c, add to PATH)
      - name: Start local Supabase and apply migrations
        run: |
          set -euo pipefail
          supabase start -x realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
          supabase db reset
      - name: Install Chromium
        working-directory: frontend
        run: npx playwright install --with-deps chromium
      - name: E2E
        working-directory: frontend
        run: npm run test:e2e
      - name: Upload traces on failure
        if: failure()
        uses: actions/upload-artifact@<pinned SHA>
        with:
          name: playwright-results
          path: frontend/node_modules/.playwright/test-results
          retention-days: 7
```

Notes for that job:
- `playwright.config.js` starts everything: the backend harness (`node e2e/support/backend-server.mjs`) and two `vite build && vite preview` servers on 4173/4174. Ports can be overridden with `QA_PREVIEW_PORT`, `QA_DOWN_PORT`, `QA_BACKEND_PORT` and `QA_CONTROL_PORT`. The admin DB URL defaults to the CLI's local `postgres:postgres@127.0.0.1:54322` (override with `SUPABASE_DB_ADMIN_URL`).
- The e2e build uses Cloudflare's public test site key, written only to `frontend/node_modules/.e2e-dist*`, never `dist/`. It needs no secrets or GitHub variables.
- Run it in a **separate job** from `backend-test.yml`'s DB tests: both set and then null the `enquiry_writer` password on their own stack, so they must not share one database concurrently.
- `QA_REAL_TURNSTILE` must stay unset in CI. That test is a B-2 demonstrator and calls Cloudflare's real siteverify.
- Until B-1 and B-3 are fixed, the unit job fails 3 tests and the e2e job fails 2. That is intended; these jobs should gate the merge.

---

## 8. Cleanup

| Item | Done |
|---|---|
| Backend harness, both preview servers | Stopped by Playwright (SIGTERM); ports 4173/4174/18080/18099 free afterwards |
| Ad-hoc harness run (curl checks) | SIGTERM; cleanup ran |
| `qa001-fe` container and `qa001-frontend:test` image | Stopped and removed |
| Temporary `main` preview on 4175 and the scratch export | Stopped / deleted |
| DB | 0 rows `@qa-e2e.example`; `enquiry_writer` password null; local Supabase stack left running (it was already up) |
