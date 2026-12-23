# 001: Code review

- Track: **Full**. Phase: Code review. Branch `feature/lead-capture-backend`; all changes are uncommitted on top of `main` @ bc577f2.
- Reviewer: code-reviewer, 2026-12-19. Method: read the full source rather than the reports. Scope: `backend/src/**`, `backend/Dockerfile`, `supabase/migrations/**`, `frontend/src/**` (Contact, lib, privacy entry, site.js, index.css), `vite.config.js`, nginx/headers/Dockerfile, all four workflows, dependabot, plus test code in `backend/test/**`, `frontend/src/**/*.test.*`, `frontend/e2e/**`. Read-only; nothing was executed except greps.
- Inputs read: `CLAUDE.md`, `requirements.md`, `design.md` (targeted), `security.md` (SR-9, SR-16–18), `test-report.md`, `release.md` (B.7, B.8).

## Verdict: **CHANGES REQUESTED**

The backend is solid. It has a strict pipeline, fixed error bodies, an allow-listed logger, bounded limiter memory, a correct advisory-lock cap trigger and parameterised SQL. The frontend form logic is also sound: the in-flight guard, abort-on-unmount and the Turnstile waiter lifecycle are all correct. Two things block merge:

1. QA's B-1 is wider than reported. It is a regression on the homepage itself, not only on `/privacy` (see R-1).
2. None of the frontend tests run in CI, so the AC-33 drift guard and the AC-7 parity tests gate nothing (R-2).

The other findings are minor.

---

## QA bugs B-1 to B-5: agreement

| Bug | Position |
|---|---|
| B-1 | **Agree, and I raise it to Major.** See R-1: `site.js` turned the footer links into `/#…`, which breaks them on the homepage whenever the URL has a query string. |
| B-2 | Agree. A fix that skips the action check only when `!config.production && data.metadata?.result_with_testing_key === true` is safe, because production already refuses test secrets (`config.js:95`). |
| B-3 | Agree. `enquiry.js:34-37` is missing `‎‏؜`, which are in `validation.js:37`. The check order also differs (client: length then chars; server: chars then length). Align both in the same fix. |
| B-4 | Agree. The smallest fix is to add `http://localhost:4173` to `DEV_ORIGINS` (`config.js:9`). It is non-production only. |
| B-5 | Agree that this is a contract gap. Note also that `validation.js:132-143` lets the workflow `bodyError` **override all other field errors**, so one stray VT hides a real "Enter your work email." error. |

---

## Findings

### R-1 (Major): root-relative footer links break in-page navigation on the homepage (widens B-1)
- **File:** `frontend/src/data/site.js:166-173` (`footerLinks` changed from `#services` to `/#services`). Related: `PrivacyHeader.jsx:15`.
- **What is wrong:** On `main`, the footer links were fragment-only, so a click was always a same-document scroll. Now `/#about` differs from the current URL whenever the homepage has a query string. The browser then does a full cross-document load and, per B-1, never scrolls to the section.
- **Failure scenario:** A prospect lands from a LinkedIn or ad link `https://frontierdeploy.co/?utm_source=linkedin`, scrolls to the footer and clicks "Contact". The page reloads at the top, and the contact form (the conversion path) is not shown. Shared deep links such as `https://frontierdeploy.co/#contact` (pasted in an email) also open at the top, both on main and here.
- **Fix:** Fix the B-1 root cause once. In `App.jsx`, add a `useEffect(() => { … }, [])` that runs after the first commit: if `location.hash` names an element, `document.getElementById(id)?.scrollIntoView()` (instant; `scroll-margin-top` already handles the nav). Add an e2e case for `/?utm_source=x`, then click footer "Contact".
- **Owner:** frontend-engineer.

### R-2 (Major): frontend unit, component and e2e tests are not run by any workflow
- **File:** `.github/workflows/ci.yml:48-58` (the `build` job runs `npm ci`, `npm run build` and the audit, but not `npm test`). No workflow runs `test:e2e`.
- **What is wrong:** AC-33 requires that "a test fails when the two lists differ". That guard (`frontend/src/lib/contract.test.js`) and the AC-1 to AC-7 component tests only run on a developer's machine. QA's §7 CI wiring was not applied.
- **Failure scenario:**
  - A backend PR rewords a † message in `backend/src/messages.js`. Backend CI passes, the frontend contract test is never run, and the frontend silently falls back to its own copy for that field.
  - B-3 (3 failing unit tests today) would merge green.
- **Fix:**
  - Add `npm test` to the `build` job after "Install dependencies".
  - Add the e2e job from test-report §7 as a separate job (it needs the Supabase stack, Chromium and Cloudflare network access).
  - Both should be required checks.
- **Owner:** devops-engineer.

### R-3 (Minor): per-IP accepted limit is check-then-act across an `await`, so concurrent requests overshoot it
- **File:** `backend/src/app.js:286-310` (`acceptedLimiter.check()` before `await db.insertEnquiry`, `record()` after).
- **What is wrong:** Requests from one key that arrive together all pass `check()` before any of them reaches `record()`. With concurrency 40, the only bound on a burst is the 30-attempt limit.
- **Failure scenario:** A script with farmed Turnstile tokens fires 30 parallel POSTs from one IP. About 30 rows are stored and 30 emails sent in one go, instead of 5. That uses a third of a 90/day global cap, and of the Resend free quota, from one client.
- **Fix:** Reserve the slot before the insert (`const acc = acceptedLimiter.hit(key)`, i.e. record-and-check atomically). Release it on insert failure, or accept that a failed insert spends a slot. Add a unit test that sends N parallel `inject`s and expects exactly 5 × 201.
- **Owner:** backend-engineer.

### R-4 (Minor): during shutdown, Fastify answers 503 with a non-contract body and without the SR-47 headers
- **File:** `backend/src/app.js:117` (`return503OnClosing: true`).
- **What is wrong:** Fastify 5's closing fast path (`node_modules/fastify/lib/route.js:509-515`) writes `{"error":"Service Unavailable","message":"Service Unavailable","statusCode":503}` with `writeHead` directly. That bypasses `onSend`, so there is no `Cache-Control: no-store`, nosniff, CSP or `X-Robots-Tag`. This breaks the API contract (`{"error":"unavailable"}`) and AC-12/SR-47 ("every backend response").
- **Failure scenario:** Cloud Run sends SIGTERM on scale-in or a deploy while a keep-alive connection from the LB still carries a request. The client gets the off-contract 503. The frontend still shows *server-error*, so the user impact is small, but the response is uncacheable-unmarked and fails the "exact JSON shapes" contract.
- **Fix:** Set `return503OnClosing: false`. Cloud Run stops routing new requests on SIGTERM, and `app.close()` still drains the requests in flight. Alternatively, handle closing in `onRequest` with `respond(…503…)`. Add a test: `app.close()` while a request is pending, then a second inject gets the contract body and headers.
- **Owner:** backend-engineer.

### R-5 (Minor): lock and pooler errors are mapped to 500 "internal" instead of 503 "unavailable"
- **File:** `backend/src/db.js:19-23` (`UNAVAILABLE_SQLSTATE` / `UNAVAILABLE_CODES`).
- **What is wrong:** `enquiry_writer` has `lock_timeout = '2s'` (migration `…100100:26`), and every insert takes the cap advisory lock (`…100200:49`). A lock wait over 2 s raises `55P03`, which is classified `failed`, so the request gets 500 `internal` and the log shows `errorClass` instead of `unavailable`. Supavisor's own errors (paused project, "Max client connections reached") arrive as `XX000` and get the same mapping.
- **Failure scenario:**
  - During a spam burst near the cap, inserts queue on the advisory lock. Some hit 2 s and return 500. The AC-24(b) 5xx alert fires as "internal error" when the real cause is contention.
  - A paused Supabase project (NFR) returns 500 where AC-16 says 503.
- **Fix:** Add `55P03` (and `XX000`, if it is confirmed to come only from the pooler) to the unavailable set. Add a unit test in `db.unit.test.js`.
- **Owner:** backend-engineer.

### R-6 (Minor): the global-cap tests do not test what they claim
- **File:** `backend/test/db/database.test.js:436-440`. Related: `:399-433`.
- **What is wrong:**
  - "rows older than 24 h do not count" inserts a 25 h-old row as admin and then checks `recentCount()`. That is the admin's own `received_at > now() - 24h` query, so the test is tautological and never exercises the trigger.
  - Nothing explicitly asserts that the SECURITY DEFINER trigger counts rows aged 1–24 h, which RLS hides from `enquiry_writer`. That property is the whole reason the function is SECURITY DEFINER, and it relies on the function owner bypassing FORCE RLS. Today it is covered only by accident: rows inserted 2 h and 3 h ago by earlier tests (`:220`, `:233`) are still present when the cap test runs.
- **Failure scenario:** Someone changes the function to SECURITY INVOKER, or hosted Supabase's owner loses BYPASSRLS. The count drops to rows under 1 h old, so the cap is effectively about 24× higher. The suite stays green if the test order changes.
- **Fix:** In the cap test:
  1. Insert K rows as admin at `now() - interval '5 hours'`.
  2. Set the cap to `recentCount()`.
  3. Assert that the next `insertAsWriter()` fails with `P0429`.
  4. Separately, insert at −25 h and assert that a writer insert at cap = `recentCount() + 1` succeeds.
- **Owner:** backend-engineer (qa-engineer to confirm).

### R-7 (Minor): e2e suite depends on the live Cloudflare network and on wall-clock timing
- **Files:**
  - `frontend/e2e/contact.spec.js:59` (expects the real widget's `XXXX.DUMMY.TOKEN.XXXX`) and the happy paths that rely on it
  - `contact.spec.js:381-392` (asserts a 13–17 s window)
  - `site.spec.js:67` and `:194` (`waitForTimeout(2_000)` / `(3_000)`)
  - `playwright.config.js:23` (`retries: 0`)
- **What is wrong:** Every success-path test needs `challenges.cloudflare.com` to load and issue a token within 8 s. A Cloudflare hiccup or a slow CI runner fails unrelated tests. The fixed sleeps are either too short to prove absence or wasted time.
- **Failure scenario:** Once R-2 makes these required checks, a transient Cloudflare or CI network slowdown blocks merges with "captcha-failed" alerts in the happy-path tests.
- **Fix:**
  - Stub `window.turnstile` through `page.addInitScript` (or route the script to a local fake that calls `callback('XXXX.DUMMY.TOKEN.XXXX')`) for all tests except one opt-in "real widget" smoke test.
  - Use `page.clock` for the 15 s timeout test.
  - Replace the sleeps with `expect.poll` or event waits.
- **Owner:** qa-engineer.

### R-8 (Minor): the planned production rate-limit check cannot detect a wrong XFF hop offset
- **Files:** `backend/src/clientIp.js:83-91` (hop from the right, default 2) and the SRE verification step for AC-15 / SR-9 ("6 forged submissions … are still limited").
- **What is wrong:** Suppose the real header that reaches Cloud Run has a different shape than assumed (for example, an extra Google hop). Then entry −2 is a Google or LB address that is the same for every visitor. The forged-XFF test still **passes**, because all requests share one bucket.
- **Failure scenario:** Production uses one shared key for everyone. Thirty form attempts per 10 min across the whole site trigger a site-wide 429 for every visitor, and five accepted enquiries per 10 min site-wide cap real leads.
- **Fix (verification, no code):**
  - At release, also check that app logs show `xffCount: 2` on real requests.
  - Check that two different client networks get independent buckets (one gets a 429, the other still gets a 201).
  - Add this to release.md B.7.
- **Owner:** sre-engineer (devops-engineer for release.md).

---

## Nits (keep few)

- **N-1** `backend/src/app.js:120`: `allErrors: true` has no use, because any schema error maps to the one `body` message. Ajv also recommends against `allErrors` on untrusted input. Drop it. *(backend-engineer)*
- **N-2** `backend/src/turnstile.js:29`: a fresh random `idempotency_key` on every siteverify call does nothing, because the call is never retried with the same key. Remove it. *(backend-engineer)*
- **N-3** `frontend/src/lib/contract.test.js:12-40`: parsing the markdown table in `requirements.md` ties a unit test to doc formatting. A table reflow or reword in a later requirements revision fails the frontend suite. Comparing the frontend list with backend `messages.js` already meets AC-33. *(qa-engineer)*
- **N-4** `frontend/.dockerignore`: add `e2e`, `src/**/*.test.*`, `src/test`, `playwright.config.js` and `vitest.config.js`, as QA observed. *(devops-engineer)*

---

## Checked and found correct (no action)

- **In-flight guard** (`Contact.jsx` `onSubmit`): `inFlightRef` is set synchronously before the first `await`. Double click and repeated Enter are no-ops. Unmount aborts the fetch, `send` returns `null` and no state is set after unmount. The timer is cleared in `finally`. `key={alert.attempt}` re-announces identical alerts.
- **Turnstile controller**: single-use token handout, waiter timeout cleanup, `reset()` after every response (including success), `destroy()` settles the waiters, and a load failure allows a retry. StrictMode double-mount is safe.
- **Rate-limit memory**: at most 10,000 keys × (limit+1) timestamps per limiter, with no timers. `Retry-After` arithmetic verified for both `hit` and `check`.
- **Startup**: production refuses missing, placeholder or test secrets, `DB_SSL≠verify`, a cap mismatch or an unreachable DB, and exits with a non-zero code. Only variable names are logged.
- **SQL**: the advisory xact lock plus a per-statement snapshot under READ COMMITTED makes the cap race-free across instances. Column grants and RLS policies match AC-30. The `pg_cron` schedule is idempotent by name. There are no secrets in the migrations.
- **Deadline**: Turnstile ≤ 3 s, insert ≤ 5 s, and mail `min(4 s, remaining − 2 s)` × 2 fit within 12 s. The status update can go at most about 0.5 s past the deadline, which is acceptable.
- **nginx**: `= /privacy` serves with 200 and the headers re-included. `/privacy/` reaches the exact-match block through an internal redirect. No proxy directives (AC-S2).
- **Workflows**: id-token is granted only on the backend deploy job. The deploy pins by digest, pins secret versions and runs a drift check. The frontend `paths` filter excludes `backend/**` (AC-25). The test-key guard and bundle scan run before deploy.
- **Conventions**: new copy is in `site.js` (the policy text is in `data/privacyPolicy.js` so that it stays out of the homepage bundle, per the NFR). The new CSS tokens `--color-focus`/`--color-error` are justified, and existing tokens are reused elsewhere. No new runtime dependencies.
