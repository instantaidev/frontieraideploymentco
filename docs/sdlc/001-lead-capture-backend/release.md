# 001 — Lead capture backend: release notes (DevOps)

Branch: `feature/lead-capture-backend` (from `main` @ `bc577f2`, which includes PR #7).
Nothing in this file has been executed against GCP, GitHub settings or DNS. Every
mutating command below is a **proposal** that needs the user's approval at Gate 2.

---

## Frontend infra

### 1. What changes

| File | Change | Why |
|---|---|---|
| `frontend/security-headers.conf` | CSP gains exactly two things: `script-src 'self' https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`. Everything else (`connect-src 'self'`, `style-src 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, …) is unchanged. There is no `'unsafe-inline'` or `'unsafe-eval'`. The stale "add the backend to connect-src" comment is replaced. | SR-53. Turnstile loader script + challenge iframe. `/api` is same-origin through the LB, so `connect-src` stays `'self'`. |
| `frontend/nginx.conf` | New `location = /privacy` (serves `privacy/index.html` directly, **200, no 301**) and `location = /privacy/index.html`. Both re-include the security headers and set `Cache-Control: no-cache`. `/privacy/` reaches the second block via `location /` → `index` → internal redirect. No `proxy_pass` (AC-S2 unchanged). | AC-8. `absolute_redirect off` alone would still give `301 /privacy/`. |
| `frontend/Dockerfile` | `ARG VITE_TURNSTILE_SITE_KEY=""` + `ENV` after `COPY . .`, before `npm run build`. Declared after `npm ci`, so changing the key never invalidates the dependency layer. The value is only in the build stage; the serve stage gets only `dist/`. | AC-S7. Public site key inlined by Vite. |
| `.github/workflows/ci.yml` | `EXPECTED_CSP` = the new policy (identical string). The image is built with Cloudflare's always-pass **test** site key `1x00000000000000000000AA`. The smoke test adds: `/privacy`, `/privacy/`, `/privacy/index.html` → 200, all 7 headers, exact CSP, `no-cache`, privacy `<title>`. Also an **SR-54 bundle scan** of the image's html root for `supabase\.co`, `eyJ`, `sb_secret_`, `sb_publishable_`, `postgres(ql)?://`, `re_`+20 alphanumerics. It deliberately does not scan for a bare "supabase", because the privacy policy names Supabase as a processor. Plus a check that the build-arg reached the bundle. The asset probe now takes the first `/assets/*.js` in `index.html` (the entry is `main-*.js` since the multi-page build; `index-*.js` is now a shared chunk). | SR-53, SR-54, AC-8 |
| `.github/workflows/build-and-push.yml` | New first step **"Check Turnstile site key"** (SR-12). It fails if repo variable `TURNSTILE_SITE_KEY` is empty, starts with `1x0000`/`2x0000`/`3x0000`, or contains characters outside `[A-Za-z0-9_-]`. It runs before checkout/auth, so a bad value mints no credentials and deploys nothing. The key is passed as build-arg `VITE_TURNSTILE_SITE_KEY`. New step **"Scan image bundle"** after push and **before** "Record serving revision"/deploy. It scans the exact pushed image with the SR-54 patterns **plus any test site key** (`[123]x0000000000`) and requires the production key to be present in the JS. Same name-agnostic asset regex in the smoke test. Permissions, triggers, pins and concurrency are unchanged. | SR-12, SR-54, AC-S7, go-live blocker 6 |

Not changed: `frontend/.dockerignore` (it already excludes `.env*` except `.env.example`, so
`frontend/.env.development` with the test key never enters the build context; `.env.example`
has an empty value and Vite does not load it anyway). There is no compose file in the repo, so there is nothing to keep in parity.
The port (8080), paths and the SPA fallback are unchanged. `/privacy/<anything>` still falls back to the homepage
with 200, which is existing behaviour (separate 404 task).

### 2. Prerequisites (before the merge that deploys this)

1. **Cloudflare Turnstile widget** (user, Cloudflare dashboard): hostnames `frontierdeploy.co` and
   `www.frontierdeploy.co`, used with action `enquiry`. Record the **site key** (public) and keep the **secret**
   for Secret Manager `api-turnstile-secret` (backend section). Never put the secret in GitHub.
2. **GitHub repo variable `TURNSTILE_SITE_KEY`** = the production site key (a *variable*, not a secret; it is
   public). Proposed, **not executed**:
   ```bash
   gh variable list --repo instantaidev/frontieraideploymentco          # read-only check
   gh variable set TURNSTILE_SITE_KEY --repo instantaidev/frontieraideploymentco --body '<production site key, starts 0x>'
   ```
   If this is missing, the deploy fails at the first step with
   `repo variable TURNSTILE_SITE_KEY is empty or unset`. Nothing is built or deployed, and the live site is untouched.
3. **Ordering:** the new contact form POSTs to `/api/enquiries`. Until the backend service and the LB `/api/*`
   rule (Backend infra below) are live, every submission shows the AC-5 error fallback, and that fallback's
   `hello@` mailto does not receive mail yet (go-live blocker 2). **Deploy the backend + LB route first**, or
   merge the frontend only when the go-live blockers in `requirements.md` are cleared.

### 3. How to deploy

1. Gate 2 approval: commit, PR, and the prerequisites above.
2. The PR runs `ci.yml` and must be green (it covers the CSP, `/privacy`, bundle scan and test-key plumbing).
3. Merge. `build-and-push.yml` then runs: key check → build `:<sha7>` with the prod key → push →
   bundle scan → record serving revision → deploy → smoke test. Watch with `gh run watch`.
4. Post-deploy verification (§5).

No GCP change is needed for the frontend part: same service, port and settings, and `gcloud run deploy --image` keeps them.

### 4. Rollback (frontend only; the backend is unaffected, AC-S5 reverse case)

```bash
gcloud auth login
export PROJECT_ID=frontier-ai-deployment-company REGION=asia-south1 SERVICE=frontier-ai-deployment-frontend
# Rollback target = the revision serving BEFORE the merge (the workflow also prints it on smoke failure):
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(status.traffic[0].revisionName,status.traffic[0].percent)'
# Roll back (takes effect in ~15-30 s, no rebuild):
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID --to-revisions=<prev-revision>=100
# Traffic is now PINNED. After the fix is deployed:
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID --to-latest
```
Then `git revert` the merge on `main`. A rollback brings back the pre-Turnstile CSP and the stub form. `/privacy` then
returns the homepage (old SPA fallback). HSTS is unaffected.

### 5. Verification

**Local (done 2026-12-19, Docker 28.5.1, macOS):**

| Check | Result |
|---|---|
| `docker build --build-arg VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA --build-arg GIT_SHA=localtest123 frontend` | OK |
| same with fake prod key `0x4AAAAAAAFakeProdKey00`, `GIT_SHA=localprod456` | OK; key found in `assets/main-*.js` of the right image only |
| curl `/`, `/privacy`, `/privacy/`, `/privacy/index.html`, `/version.txt` | 200, all 7 security headers, exact new CSP, `Cache-Control: no-cache`; `/privacy` and `/privacy/` return the privacy `<title>`, **no 301** |
| curl `/assets/main-*.js` (gzip) | 200, `Content-Encoding: gzip`, all headers, a single `Cache-Control: public, max-age=31536000, immutable` |
| `/assets` → 301 `Location: /assets/`; `/assets/` → 404 with all headers | unchanged |
| `/version.txt` | `localtest123` / `localprod456`; container uid 101 |
| `ci.yml` "Container smoke test" script, extracted verbatim and run against the test-key image | `Container OK: uid=101; headers + exact CSP on /, /privacy(/), /assets/main-BVHdCTn5.js, /assets/ 404, /version.txt; bundle scan clean` |
| SR-12 guard, extracted verbatim: `""`, `1x…AA`, `1x…BB`, `2x…AB`, `3x…FF`, `"0x4AAA bad"` | all exit 1 with the matching error; `0x4AAAAAAAFakeProdKey00` exits 0 |
| Deploy "Scan image bundle" logic: test-key bundle / fake-prod bundle / prod bundle with wrong expected key | fail (test key found) / pass / fail (key not found) |
| Planted `supabase.co`, `eyJ…`, `sb_secret_`, `sb_publishable_`, `postgres://`, `postgresql://`, `re_`+22 | each fails the scan; `capture_` + 20 alphanumerics does **not** (no false positive); bare "Supabase" in the privacy chunk does not trigger |
| `actionlint` 1.7.12 (`docker run --rm -v "$PWD:/repo" --workdir /repo rhysd/actionlint:latest`, includes shellcheck) | 0 errors in 2 files |

| Headless Chrome (Playwright 1.66.1, `channel: 'chrome'`) on the test-key container: `/`, contact section scrolled into view, `securitypolicyviolation` listener | **0 violations**, no console errors. Turnstile loaded from `challenges.cloudflare.com` (`api.js?render=explicit` → challenge iframe), and the always-pass test token `XXXX.DUMMY.T…` was issued. **No `connect-src`/`style-src` relaxation needed** (SR-53). |
| Same on `/privacy` | 0 violations, **no third-party requests** (Turnstile not loaded, SR-57) |

The browser check is DevOps evidence only; FE/QA still own the SR-53 browser verification, including the
production key on the real hostname. The scan regexes were run with BSD grep; CI uses GNU grep, and the
patterns are plain POSIX ERE.

**Post-deploy (prod):**
```bash
SHA=$(git rev-parse origin/main)
curl -s "https://frontierdeploy.co/version.txt?v=$RANDOM"; echo "  (expect $SHA)"
for p in / /privacy /privacy/; do
  curl -sI "https://frontierdeploy.co$p" | grep -iE '^(HTTP|cache-control|content-security|location|age)'
done   # expect 200 (no 301 on /privacy), no-cache, CSP containing challenges.cloudflare.com in script-src and frame-src
curl -s https://frontierdeploy.co/privacy | grep -o '<title>[^<]*'       # Privacy policy — …
# No test key in the live bundle (go-live blocker 6):
for a in $(curl -s https://frontierdeploy.co/ | grep -oE '/assets/[A-Za-z0-9_.-]+\.js'); do
  curl -s "https://frontierdeploy.co$a" | grep -oE '[123]x0000000000' && echo "TEST KEY in $a"
done; echo "scan done"
```
Then use a browser with the cache disabled. Scroll to the contact section: the Turnstile widget renders, and the
console shows no `Refused to …` CSP errors. On `/privacy`, no request goes to `challenges.cloudflare.com`.

---

## Backend infra

Written by devops-engineer on 2026-12-19. **Nothing in this section has been executed.** Every
`gcloud`/`gh`/`supabase`/`psql` command that changes state is a **proposal** for Gate 2. The only commands
run were read-only (`describe`, `list`, `export`, `get-iam-policy`, `url-maps validate`), and their
results are recorded in §B.0.

### B.0 Current state (read-only checks, 2026-12-19)

| Item | Finding | Consequence |
|---|---|---|
| Project | `frontier-ai-deployment-company`, number `184651431607`, **inside an organization** (`658432147568`) | Org policy `constraints/run.allowedIngress` is available later (SR-59). It is `ALLOW all` today |
| APIs | `run`, `artifactregistry`, `secretmanager`, `compute`, `iam`, `iamcredentials`, `sts`, `logging`, `monitoring` are all enabled | No `services enable` needed |
| Cloud Run (asia-south1) | `frontier-ai-deployment-frontend` (ingress `all`, invoker IAM check disabled), plus `academy-api-dev`, `academy-web-dev` | The backend service does not exist yet |
| Artifact Registry | `frontier-ai-deployment-frontend-repo` (no immutability), `academy` | See decision D-B1 |
| Secrets | Only `academy-dev-*` | The four `api-*` secrets do not exist |
| Service accounts | `github-actions-ci@`, `frontier-ai-frontend-runtime@` (new, no roles), the default compute SA (**project-level `storage.objectViewer` + `logging.logWriter`**), `academy-*` | The backend **must** run as its own SA, never the default (enforced in the workflow) |
| WIF | Pool `github-pool`, provider `github-provider`, condition now pinned to `repository_id=='1367322447' && repository==… && ref=='refs/heads/main' && event_name=='push' && job_workflow_ref==…/build-and-push.yml@refs/heads/main` (applied 2026-12-19). `github-actions-ci@` is bound to `principalSet://…/attribute.repository/instantaidev/frontieraideploymentco` | The backend **cannot** use this provider. It gets its own (D-B2) |
| GitHub | Repo id `1367322447`, owner id `295110290`, public. Secret scanning **and** push protection are enabled (SR-72 met). `main` is **unprotected**. Vars: `AR_REPOSITORY`, `CLOUD_RUN_SERVICE`, `GCP_PROJECT_ID=frontier-ai-deployment-company`, `GCP_REGION=asia-south1`, `GCP_SERVICE_ACCOUNT`, `GCP_WORKLOAD_IDENTITY_PROVIDER`. **`TURNSTILE_SITE_KEY` is not set yet** (frontend prerequisite) | |
| LB | URL map `frontierdeployco-lb`: one host rule `*` → `path-matcher-1` → `frontierdeployco-frontend` (CDN on, `CACHE_ALL_STATIC`, logging off, Cloud Armor `default-security-policy-for-frontierdeployco-frontend`). Proxy `frontierdeployco-lb-target-proxy`, cert `frontierdeployco-cert` (`frontierdeploy.co`, `www.frontierdeploy.co`, ACTIVE). IP `frontierdeploy-co-static-ip` = 136.69.95.22 | The real LB backend service is `frontierdeployco-frontend` (not `frontier-ai-backend` as `plans.md` says). The new names `frontier-ai-api-neg`/`frontier-ai-api-bes` collide with nothing |
| Cloud Armor | One policy. One rule throttles at 500 req/60 s per IP (`deny(403)`), then default allow | D-B4 |
| Audit config | `auditConfigs` is empty: no Data Access logs for Secret Manager | SR-51 step B.4 |
| Logging | `_Default` retention is 30 days | Matches the privacy disclosure (R-6). Do not raise it |
| Supabase pooler TLS | `openssl s_client -starttls postgres -verify_hostname` against `aws-0-` and `aws-1-ap-south-1.pooler.supabase.com`, ports 6543 and 5432, with `backend/certs/supabase-ca.crt`: `Verify return code: 0 (ok)`. Chain: `*.pooler.supabase.com` → Supabase Intermediate 2021 CA → Supabase Root 2021 CA | The bundled CA works for the Mumbai pooler |

### B.1 What changes (repo)

| File | Change |
|---|---|
| `.github/workflows/backend-test.yml` (**new**, `workflow_call` only) | The backend gate, shared by the PR check and the deploy. It runs on Node 24 → `npm ci --ignore-scripts`. It installs the Supabase CLI **3.7.0** (tarball pinned by SHA-256, no third-party action) and runs `supabase start` with only db/kong/rest/auth, then `supabase db reset` and `supabase db lint --fail-on error`. Next comes `npm test` (unit + DB), and the job **fails if the DB suite skipped**. Then `npm audit --omit=dev --audit-level=high` (gate) and full `npm audit` (report only). Then a `docker build backend/` (no push, cache scope `backend-ci`) and the **container smoke test**: image `USER 65532:65532` and the live process uid is 65532. Every response is checked for the exact SR-47 header set and has no `Server`/`X-Powered-By`/`Access-Control-*`. It covers `GET`/`HEAD /api/healthz` → 200 with `version` = commit, 400 `body` for a non-string, unknown key, malformed JSON and `__proto__`, 400 field errors for CRLF/invalid email/blank workflow, plus 415, 403 (no Origin, suffix Origin), 413 (17 KB), 405 + `Allow: POST`, 404, and OPTIONS 204/405. It checks that responses never echo input and that the logs contain no canary, XFF value or secret. **Production mode must exit non-zero** with `.env.example`-style dummy secrets, with a Cloudflare test secret, and (with plausible values + the bundled CA) when the DB is unreachable (`startup_failed`). `permissions: contents: read`, no id-token, timeout 15 min |
| `.github/workflows/ci.yml` | New job `backend` (`name: Backend`) → `uses: ./.github/workflows/backend-test.yml`. PR check name: **`Backend / Test, audit and container smoke`**. The frontend job and its name `Build and audit` are unchanged. No paths filter (required-check safe) |
| `.github/workflows/backend-build-deploy.yml` (**new**) | Push to `main` with paths `backend/**`, itself and `backend-test.yml`. `test` job (reusable, no id-token) → `deploy` job (**only job with `id-token: write`**), timeout 20 min, concurrency `backend-deploy-main` (queue, no cancel). Steps: **config check before any credential is minted** (vars present, cap a positive integer, `NOTIFY_FROM` on frontierdeploy.co, runtime SA a user-managed SA ≠ deployer, secret versions numeric) → checkout (`persist-credentials: false`) → WIF auth with `GCP_BACKEND_WIF_PROVIDER` + `GCP_BACKEND_DEPLOYER_SA` → if `:<full sha>` already exists (re-run, immutable tags), skip the build. Otherwise build and push `frontier-ai-deployment-backend:<full sha>` (cache scope `backend-deploy`, `mode=min`) → resolve the digest → record the serving revision → `gcloud run deploy` **by digest** with the full declared config: `--service-account $GCP_BACKEND_RUNTIME_SA`, `--ingress internal-and-cloud-load-balancing`, `--no-default-url`, port 8080, 1 CPU/512Mi, request-based CPU, concurrency 40, timeout 30 s, min 0/max 3, `--set-secrets` with **pinned versions** (`SECRET_VERSION_*` in the workflow, all `1` initially), `--set-env-vars NODE_ENV=production, GLOBAL_DAILY_CAP, NOTIFY_FROM, APP_VERSION=<sha>, DB_SSL=verify, DB_SSL_CA_FILE=/app/certs/supabase-ca.crt` → **drift check**: it fails unless ingress = `internal-and-cloud-load-balancing`, SA = runtime SA, maxScale = 3, image = the pushed digest, exactly the 4 secrets with none on `latest`, and the latest revision has 100 %. It warns if the default URL is not reported disabled → **LB smoke test**: `https://frontierdeploy.co/api/healthz` and `www` → 200, `version` = sha, `no-store` + `noindex` (retried for 2 min). `POST /api/enquiries` without Origin → JSON 403 (proves POST reaches the API; stores nothing). `/` → 200. Any listed `run.app` URL → must be 403/404/unreachable → on failure, prints the exact `update-traffic … --to-revisions=<prev>=100` command. Same action pins as `build-and-push.yml`. It never passes `--allow-unauthenticated`/`--no-invoker-iam-check`, which need `setIamPolicy` and are set once at bootstrap |
| `.github/dependabot.yml` | `npm` and `docker` for `/backend`: weekly Monday 06:00 IST, `cooldown 5 days`, grouped minor/patch, Node majors ignored (stay on 24 LTS). The new workflows are covered by the existing `github-actions` entry at `/` |
| `backend/certs/supabase-ca.crt` (**new**) + `README.md` | Supabase Root 2021 CA (public), from the dashboard's download URL. SHA-256 fingerprint `80:70:25:AD:…:CA:FA`, valid to 2031-04-26. The README has the source, fingerprints, the pooler verification and a go-live step to `cmp` it against the project's dashboard download |

`build-and-push.yml` is **unchanged**: same name, trigger and `paths` (`frontend/**` + itself), so a
backend-only commit never builds the frontend (AC-S4, AC-25 last bullet).

### B.2 Decisions

- **D-B1 Own AR repo `frontier-ai-deployment-backend-repo` with immutable tags** (deviates from OQ-15's
  "existing AR repo"; needs orchestrator/user sign-off). Reasons:
  1. Turning on immutability for the shared frontend repo changes frontend behaviour. Re-running a frontend
     deploy for the same commit would then fail to push `:<sha7>`.
  2. `artifactregistry.writer` is granted per repo. In a shared repo the backend deployer could push frontend images
     and the reverse (SR-62 independence).
  3. Cleanup and retention can differ per service.

  The backend pushes the **full** 40-char SHA, so short-SHA collisions cannot block it. Re-runs reuse the existing image.
- **D-B2 Separate WIF provider `github-backend-provider` in `github-pool`.**
  - The tightened frontend provider pins `job_workflow_ref` to `build-and-push.yml`. Extending it to two files would couple the two deploys: one edit could break or widen both. A second provider keeps them independent, and either one can be disabled alone.
  - **Important:** the frontend SA is bound to a *pool-wide* principalSet on `attribute.repository`. The backend provider therefore **must not map `attribute.repository`**. If it did, a backend-workflow token would match that binding and could impersonate `github-actions-ci@`.
  - Equally, never bind anything by `google.subject`. The `sub` (`repo:…:ref:refs/heads/main`) is identical for both workflows.
  - The backend deployer is bound only to `attribute.job_workflow_ref/…/backend-build-deploy.yml@refs/heads/main`. Frontend tokens carry `build-and-push.yml` there, so they cannot match.
  - Recommended follow-up (separate Ops change): move the frontend SA's binding to `attribute.job_workflow_ref/…/build-and-push.yml@refs/heads/main`, then remove the `attribute.repository` binding.
- **D-B3 Secret versions are pinned in the workflow file** (`SECRET_VERSION_*`), not in repo variables. A
  rotation is then a reviewed commit that also triggers the deploy. A variable change alone would not redeploy, and the WIF
  condition (push only) deliberately forbids `workflow_dispatch`.
- **D-B4 Cloud Armor: reuse `default-security-policy-for-frontierdeployco-frontend` on the API backend
  service.**
  - It adds no new policy and no new rules: on Cloud Armor Standard only per-request charges apply, which are negligible.
  - It gives an LB-edge flood cap of 500 req/min/IP before Cloud Run scales.
  - The app's own limits (30 attempts / 10 min, 5 accepted / 10 min, DB global cap) do the fine-grained work.
  - The Armor 403 is HTML; the frontend treats it as a non-JSON error (AC-5).
  - Optional upgrade, not proposed for v1 (OQ-11 = no): a dedicated `frontier-ai-api-armor` with a 60 req/min/IP throttle and `deny(429)` (about US$5–7/mo extra).
- **D-B5 Public invocation through the LB with `--no-invoker-iam-check`** (same as the frontend) rather than an `allUsers`
  invoker binding. It is safe only with LB-only ingress (SR-58). It is set once at bootstrap by an admin, because it needs
  `run.services.setIamPolicy`, which the deployer deliberately lacks.
- **D-B6 Deploy by digest and declare the full config on every deploy.** A console edit (ingress, SA, scaling, secrets) is
  reverted on the next deploy, and the drift check catches it right after each deploy.
- **D-B7 Bootstrap with Google's placeholder image.** `run.developer` can only be bound on a service that exists, and the first
  real image is pushed by CI. An admin therefore creates the service once with `us-docker.pkg.dev/cloudrun/container/hello`, already on
  LB-only ingress (AC-20 holds from the first revision). Side effect: between the LB route (B.9) and the first CI deploy,
  `/api/*` returns the hello page. That is harmless and lasts minutes. Keep it short by merging right after B.9.
- **D-B8 DB tests run in CI** against a slim local stack (about 3–5 min with image pulls). The job fails if they skip, so the skip flag
  is **not** used in CI. Local runs keep the existing auto-skip.
- **D-B9 Supabase CLI** is installed from the GitHub release tarball with a pinned SHA-256, not via `supabase/setup-cli`
  (a composite action that pulls Bun/npm at run time). Developers on 3.0.0 locally should upgrade to 3.7.0 for parity.

### B.3 Variables used below

```bash
export PROJECT_ID=frontier-ai-deployment-company PROJECT_NUMBER=184651431607 REGION=asia-south1
export SERVICE=frontier-ai-deployment-backend AR_REPO=frontier-ai-deployment-backend-repo
export RUNTIME_SA=frontier-ai-api-run@${PROJECT_ID}.iam.gserviceaccount.com
export DEPLOYER_SA=gh-api-deployer@${PROJECT_ID}.iam.gserviceaccount.com
export GH_REPO=instantaidev/frontieraideploymentco GH_REPO_ID=1367322447 GH_OWNER_ID=295110290
export WIF_POOL=github-pool WIF_PROVIDER=github-backend-provider
export SECRETS="api-db-url api-turnstile-secret api-resend-key api-iphash-key"
gcloud auth login            # interactive; the token on this machine expires
```

### B.4 Proposed commands, in order (Gate 2; none executed)

Each step lists its **read-only pre-check** first. Stop if a pre-check shows something unexpected.

**Step 1: Supabase project** (user in the dashboard, then devops CLI). Prerequisites: OQ-16/18.
1. Create a company-owned org: MFA enforced, ≥ 2 owners, Pro plan, DPA accepted (go-live blocker 5). Create project
   `frontierdeploy-prod` in **ap-south-1 (Mumbai)** (cannot be changed later) on Postgres 17. Store the `postgres`
   password **only** in the password manager.
2. Dashboard settings:
   - Database → SSL Configuration → **Enforce SSL on incoming connections: on**. Download the CA and compare it (see `backend/certs/README.md`).
   - API settings → **Data API off** (or confirm `private` is not in the exposed schemas).
   - Authentication → **sign-ups off**, and all providers off.
   - Integrations → enable **pg_cron** if the migration cannot.
3. Link and apply migrations (OQ-19; the token is personal, so revoke it when the person leaves):
   ```bash
   cd /path/to/repo
   supabase login                                   # personal access token, interactive
   supabase link --project-ref <ref>                # writes only to git-ignored supabase/.temp/
   git check-ignore supabase/.temp && echo "temp ignored"     # pre-check
   supabase migration list --linked                 # read-only: expect 4 local, 0 remote
   supabase db push --linked --dry-run              # read-only: shows the 4 files
   supabase db push --linked                        # MUTATING
   supabase migration list --linked                 # expect local == remote (AC-31, no drift)
   supabase db lint --linked --level error          # expect no errors (SR-33); also check Security Advisor in the dashboard
   ```
4. Set the `enquiry_writer` password **via `\password`** (SR-36), never in the SQL editor. Use the session pooler
   (IPv4) with full verification:
   ```bash
   # Generate >= 32 random bytes in the password manager (or: openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'),
   # then connect as postgres; psql prompts for the postgres password.
   psql "host=aws-<n>-ap-south-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.<ref> \
         sslmode=verify-full sslrootcert=backend/certs/supabase-ca.crt"
   postgres=> \password enquiry_writer          -- paste the new password twice; psql sends a SCRAM verifier
   postgres=> select private.global_daily_cap(); -- must equal the GLOBAL_DAILY_CAP you will set (90 by default)
   postgres=> \q
   ```
   Take the exact pooler host (`aws-0-…` or `aws-1-…`) from Dashboard → Connect → Transaction pooler.

**Step 2: Secret Manager** (SR-48, AC-21). Values are read from stdin, so they never reach shell history or argv.
```bash
gcloud secrets list --project $PROJECT_ID --filter='name~api-' --format='value(name)'   # pre-check: empty
for s in $SECRETS; do
  gcloud secrets create "$s" --project $PROJECT_ID \
    --replication-policy=user-managed --locations=$REGION \
    --labels=app=frontier-ai,component=backend                                           # MUTATING
done
# api-iphash-key: 32 random bytes, generated and piped, never displayed
openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' \
  | gcloud secrets versions add api-iphash-key --project $PROJECT_ID --data-file=-
# api-turnstile-secret / api-resend-key: paste at a silent prompt (production values only, not 1x0000.../test keys)
read -rs V && printf '%s' "$V" | gcloud secrets versions add api-turnstile-secret --project $PROJECT_ID --data-file=-; unset V
read -rs V && printf '%s' "$V" | gcloud secrets versions add api-resend-key       --project $PROJECT_ID --data-file=-; unset V
# api-db-url: transaction pooler (6543). The backend ignores sslmode in the URL; TLS = DB_SSL_CA_FILE (verify-full).
read -rs PW && printf 'postgresql://enquiry_writer.%s:%s@%s:6543/postgres' '<ref>' "$PW" 'aws-<n>-ap-south-1.pooler.supabase.com' \
  | gcloud secrets versions add api-db-url --project $PROJECT_ID --data-file=-; unset PW
# check: each secret has exactly version 1, ENABLED (matches SECRET_VERSION_* = "1" in the workflow)
for s in $SECRETS; do gcloud secrets versions list "$s" --project $PROJECT_ID --format='value(name,state)'; done
```
The base64url password needs no URL-encoding. If a value was added twice by mistake, disable the extra version **and**
bump the matching `SECRET_VERSION_*` in the workflow, or the deploy mounts the wrong one.

**Step 3: Data Access audit logs for Secret Manager** (SR-51). The project IAM policy is replaced as a whole, so edit a fresh export:
```bash
gcloud projects get-iam-policy $PROJECT_ID --format=yaml > policy-before.yaml                       # read-only
cp policy-before.yaml policy-after.yaml
cat >> policy-after.yaml <<'EOF'
auditConfigs:
- service: secretmanager.googleapis.com
  auditLogConfigs:
  - logType: DATA_READ
EOF
diff -u policy-before.yaml policy-after.yaml      # must show ONLY the auditConfigs block (keep the etag)
gcloud projects set-iam-policy $PROJECT_ID policy-after.yaml                                        # MUTATING
```
Rollback: `gcloud projects set-iam-policy $PROJECT_ID` with a fresh export minus the block.

**Step 4: Runtime SA** (SR-61): no project roles, accessor on the four secrets only.
```bash
gcloud iam service-accounts describe $RUNTIME_SA --project $PROJECT_ID 2>&1 | head -1          # pre-check: NOT_FOUND
gcloud iam service-accounts create frontier-ai-api-run --project $PROJECT_ID \
  --display-name="frontier-ai-deployment-backend runtime (no project roles)"                   # MUTATING
for s in $SECRETS; do
  gcloud secrets add-iam-policy-binding "$s" --project $PROJECT_ID \
    --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor            # MUTATING
done
# verify: no project-level binding; one binding per secret
gcloud projects get-iam-policy $PROJECT_ID --format=json | jq -r --arg m "serviceAccount:$RUNTIME_SA" '.bindings[] | select(.members[]==$m) | .role'   # expect nothing
for s in $SECRETS; do gcloud secrets get-iam-policy "$s" --project $PROJECT_ID --format='value(bindings.members)'; done
```

**Step 5: AR repo with immutable tags** (D-B1, SR-62):
```bash
gcloud artifacts repositories describe $AR_REPO --location $REGION --project $PROJECT_ID 2>&1 | head -1   # pre-check: NOT_FOUND
gcloud artifacts repositories create $AR_REPO --project $PROJECT_ID --location $REGION \
  --repository-format=docker --immutable-tags \
  --description="frontier-ai-deployment-backend images (immutable SHA tags)"                    # MUTATING
gcloud artifacts repositories describe $AR_REPO --location $REGION --project $PROJECT_ID --format='value(dockerConfig.immutableTags)'  # expect True
```

**Step 6: Backend deployer SA** (SR-62): AR writer on the backend repo, actAs on the runtime SA only.
```bash
gcloud iam service-accounts create gh-api-deployer --project $PROJECT_ID \
  --display-name="GitHub backend deployer (backend-build-deploy.yml on main only)"              # MUTATING
gcloud artifacts repositories add-iam-policy-binding $AR_REPO --location $REGION --project $PROJECT_ID \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/artifactregistry.writer                   # MUTATING
gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --project $PROJECT_ID \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/iam.serviceAccountUser                    # MUTATING
# run.developer comes in step 8, after the service exists. NOT run.admin, secretmanager.*, iam.*Admin, Editor/Owner.
# Independence check: neither CI SA may hold rights on the other's service, repo or runtime SA.
gcloud run services get-iam-policy frontier-ai-deployment-frontend --region $REGION --project $PROJECT_ID --format=json | grep -c gh-api-deployer   # expect 0
```
Org policy `iam.disableServiceAccountKeyCreation` is enforced, so no keys can be created (good).

**Step 7: WIF provider + binding** (D-B2, SR-63):
```bash
gcloud iam workload-identity-pools providers list --workload-identity-pool $WIF_POOL --location global --project $PROJECT_ID --format='value(name)'  # pre-check
gcloud iam workload-identity-pools providers create-oidc $WIF_PROVIDER \
  --project $PROJECT_ID --location global --workload-identity-pool $WIF_POOL \
  --display-name="GitHub backend deploy" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.job_workflow_ref=assertion.job_workflow_ref,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_id=='${GH_REPO_ID}' && assertion.repository_owner_id=='${GH_OWNER_ID}' && assertion.ref=='refs/heads/main' && assertion.event_name=='push' && assertion.job_workflow_ref=='${GH_REPO}/.github/workflows/backend-build-deploy.yml@refs/heads/main'"   # MUTATING
# Deliberately NO attribute.repository mapping (it would match github-actions-ci@'s pool-wide binding).
gcloud iam service-accounts add-iam-policy-binding $DEPLOYER_SA --project $PROJECT_ID \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/attribute.job_workflow_ref/${GH_REPO}/.github/workflows/backend-build-deploy.yml@refs/heads/main"   # MUTATING
gcloud iam service-accounts get-iam-policy $DEPLOYER_SA --project $PROJECT_ID --format=json | jq '.bindings'   # verify
```
Effect on the frontend: none. `github-provider` and `github-actions-ci@` are not touched. A branch run, a `workflow_dispatch` run,
a PR run, or any other workflow file fails the provider condition and gets no token. Rollback:
`gcloud iam workload-identity-pools providers update-oidc $WIF_PROVIDER --workload-identity-pool $WIF_POOL --location global --project $PROJECT_ID --disabled`
(re-enable with `--no-disabled`; or `delete`, reversible for 30 days with `undelete`), and `remove-iam-policy-binding` with the same member.

**Step 8: Bootstrap the Cloud Run service** (D-B7; LB-only from the first revision, AC-20/SR-58):
```bash
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID 2>&1 | head -1    # pre-check: not found
gcloud run deploy $SERVICE --project $PROJECT_ID --region $REGION \
  --image us-docker.pkg.dev/cloudrun/container/hello \
  --service-account $RUNTIME_SA \
  --ingress internal-and-cloud-load-balancing --no-default-url --no-invoker-iam-check \
  --min-instances 0 --max-instances 1 --quiet                                                   # MUTATING
gcloud run services add-iam-policy-binding $SERVICE --region $REGION --project $PROJECT_ID \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/run.developer                             # MUTATING (resource-level)
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format=json \
  | jq '{ingress: .metadata.annotations["run.googleapis.com/ingress"], defaultUrlDisabled: .metadata.annotations["run.googleapis.com/default-url-disabled"], invokerIamDisabled: .metadata.annotations["run.googleapis.com/invoker-iam-disabled"], sa: .spec.template.spec.serviceAccountName, url: .status.url}'
# expect internal-and-cloud-load-balancing, "true", "true", frontier-ai-api-run@..., url null/empty
```

**Step 9: LB: NEG, backend service, URL-map route** (SR-60, AC-20). Pre-checks:
```bash
gcloud compute network-endpoint-groups list --project $PROJECT_ID --filter='name=frontier-ai-api-neg'      # expect empty
gcloud compute backend-services list --project $PROJECT_ID --filter='name=frontier-ai-api-bes'            # expect empty
```
Create:
```bash
gcloud compute network-endpoint-groups create frontier-ai-api-neg --project $PROJECT_ID \
  --region $REGION --network-endpoint-type=serverless --cloud-run-service=$SERVICE              # MUTATING
gcloud compute backend-services create frontier-ai-api-bes --project $PROJECT_ID --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --protocol=HTTPS --no-enable-cdn --no-enable-logging \
  --security-policy=default-security-policy-for-frontierdeployco-frontend                        # MUTATING (D-B4)
gcloud compute backend-services add-backend frontier-ai-api-bes --project $PROJECT_ID --global \
  --network-endpoint-group=frontier-ai-api-neg --network-endpoint-group-region=$REGION          # MUTATING
```
CDN stays **off** on the API (no response caching of `/api`), and LB logging stays off, as on the frontend (R-6 disclosure unchanged).

URL map (export → edit → diff → validate → import):
```bash
gcloud compute url-maps export frontierdeployco-lb --global --project $PROJECT_ID --destination urlmap-before.yaml   # read-only
cp urlmap-before.yaml urlmap-after.yaml   # then edit to the diff below (keep the fingerprint line from this export)
diff -u urlmap-before.yaml urlmap-after.yaml
gcloud compute url-maps validate --global --project $PROJECT_ID --source urlmap-after.yaml \
  --load-balancing-scheme EXTERNAL_MANAGED                                                       # read-only: loadSucceeded + testPassed
gcloud compute url-maps import frontierdeployco-lb --global --project $PROJECT_ID --source urlmap-after.yaml --quiet   # MUTATING
gcloud compute url-maps export frontierdeployco-lb --global --project $PROJECT_ID --destination urlmap-applied.yaml  # attach to this file
```
Exact diff (from the export taken 2026-12-19; fingerprint omitted):
```diff
 defaultService: https://www.googleapis.com/compute/v1/projects/frontier-ai-deployment-company/global/backendServices/frontierdeployco-frontend
 hostRules:
 - hosts:
+  - frontierdeploy.co
+  - www.frontierdeploy.co
+  pathMatcher: frontierdeploy-api
+- hosts:
   - '*'
   pathMatcher: path-matcher-1
 name: frontierdeployco-lb
 pathMatchers:
+- defaultService: https://www.googleapis.com/compute/v1/projects/frontier-ai-deployment-company/global/backendServices/frontierdeployco-frontend
+  name: frontierdeploy-api
+  pathRules:
+  - paths:
+    - /api
+    - /api/*
+    service: https://www.googleapis.com/compute/v1/projects/frontier-ai-deployment-company/global/backendServices/frontier-ai-api-bes
 - defaultService: https://www.googleapis.com/compute/v1/projects/frontier-ai-deployment-company/global/backendServices/frontierdeployco-frontend
   name: path-matcher-1
   pathRules:
```
`/api/*` goes to the API only for the two site hostnames. Everything else, including any other Host, still goes to the
frontend exactly as today. On 2026-12-19, this structure with the frontend service standing in for `frontier-ai-api-bes`
returned `loadSucceeded: true, testPassed: true` from `url-maps validate`. The real file can only validate once step 9's backend
service exists.
**URL-map rollback** (removes the route; the frontend is untouched): `grep -v '^fingerprint:' urlmap-before.yaml > urlmap-rollback.yaml`,
then `gcloud compute url-maps import frontierdeployco-lb --global --project $PROJECT_ID --source urlmap-rollback.yaml --quiet`.
Propagation takes up to a few minutes.

**Step 10: GitHub repository variables** (variables, not secrets: none of these is sensitive):
```bash
gh variable list --repo $GH_REPO                                                                  # pre-check
gh variable set GCP_BACKEND_WIF_PROVIDER --repo $GH_REPO --body "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/providers/${WIF_PROVIDER}"
gh variable set GCP_BACKEND_DEPLOYER_SA  --repo $GH_REPO --body "$DEPLOYER_SA"
gh variable set GCP_BACKEND_RUNTIME_SA   --repo $GH_REPO --body "$RUNTIME_SA"
gh variable set BACKEND_AR_REPOSITORY    --repo $GH_REPO --body "$AR_REPO"
gh variable set BACKEND_NOTIFY_FROM      --repo $GH_REPO --body "notifications@notify.frontierdeploy.co"   # the Resend-verified sender
gh variable set GLOBAL_DAILY_CAP         --repo $GH_REPO --body "90"   # OQ-20 decision; MUST equal private.global_daily_cap()
gh variable set TURNSTILE_SITE_KEY       --repo $GH_REPO --body "<production site key>"           # frontend section §2
```
`GCP_PROJECT_ID`/`GCP_REGION` are reused. `NOTIFY_TO` is not set, so it defaults to `hello@frontierdeploy.co`.
If the cap differs from the DB value, the new revision exits at startup, the deploy fails, and the previous revision keeps serving.

**Step 11: Merge the backend** → `backend-build-deploy.yml` runs (§B.5).

### B.5 Release order

1. **Mail prerequisites** (MX/SPF/DKIM, Resend domain + sending-only key): they need DNS time, and AC-5/AC-17 depend on them.
2. Steps 1–2 (Supabase, secrets). The first real revision checks the DB cap at startup, so the DB must be ready.
3. Steps 3–8 (audit logs, SAs, AR, WIF, bootstrap service).
4. Step 9 (LB route). Immediately after it:
5. Steps 10–11: merge the **backend** change. Confirm the deploy run is green: drift check + LB smoke.
6. Then the **frontend** (Turnstile site key set). The frontend workflow deploys independently.
7. AC-28 end-to-end (§B.7), then the go-live blockers (requirements.md) before any announcement.

**Branch note for the orchestrator:** `feature/lead-capture-backend` holds both backend and frontend changes. A single merge
runs **both** workflows at once. That is safe only if steps 1–10 are done first. Otherwise, if the backend deploy fails,
the new form shows the AC-5 error state, and its `hello@` fallback does not receive mail until AC-26 passes. Preferred: two PRs.
First the backend PR (`backend/`, `supabase/`, the backend workflows, `ci.yml` backend job, `dependabot.yml`), then the
frontend PR. Also: `main` is unprotected. Make `Build and audit` and `Backend / Test, audit and container smoke` required checks.

### B.6 Rollback (each piece on its own)

| Piece | Rollback | Frontend impact |
|---|---|---|
| Backend revision (AC-S5) | `gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format='value(status.traffic[0].revisionName)'` to find the target (the workflow prints the exact command on failure), then `gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID --to-revisions=<prev>=100`. After the fix: `--to-latest`. Then `git revert` on `main` | None. `/` keeps the same frontend revision |
| A failed first deploy | Nothing to do: a revision that fails startup never gets traffic. The placeholder keeps serving `/api/*` until the fix | None |
| Stop the API quickly (backend-down drill, AC-S6) | URL-map rollback (above), or `update-traffic` to the placeholder revision | Form shows the AC-5 error; pages load |
| URL-map route | Import `urlmap-rollback.yaml` (step 9) | None |
| NEG / backend service | After the URL-map rollback: `gcloud compute backend-services delete frontier-ai-api-bes --global`, then `gcloud compute network-endpoint-groups delete frontier-ai-api-neg --region $REGION` | None |
| WIF provider / binding | `providers update-oidc … --disabled` (reversible), `remove-iam-policy-binding` | None (separate provider) |
| SAs / bindings | `gcloud iam service-accounts disable <sa>` (reversible), remove the resource-level bindings | None |
| Secret rotation gone wrong | Set `SECRET_VERSION_*` back in the workflow and push. Or `update-traffic` to the previous revision, which still pins the old version. Do not destroy old versions until the new one is verified | None |
| AR repo | Leave it (images are immutable and cheap). Deleting it breaks rollback to old revisions | None |
| Supabase migrations | Forward-fix only (there are no down migrations). Before go-live only, a full reset is possible: `drop schema private cascade; drop role enquiry_writer;` via psql as `postgres` | None |
| GitHub variables | `gh variable delete <name> --repo $GH_REPO`. The next backend deploy then fails at "Check configuration", before credentials | None |
| Frontend | §4 above. The backend is unaffected | n/a |

### B.7 Verification

**Local (done 2026-12-19, Docker 28.5.1, macOS, local Node 25.2.0; CI uses Node 24):**

| Check | Result |
|---|---|
| `actionlint` 1.7.12 (`docker run --rm -v "$PWD:/repo:ro" --workdir /repo rhysd/actionlint:latest`, includes shellcheck) | **0 errors in 4 files** (`build-and-push.yml`, `ci.yml`, `backend-test.yml`, `backend-build-deploy.yml`) |
| YAML parse (PyYAML) of all workflows + `dependabot.yml` | OK |
| `docker build -t frontier-ai-deployment-backend:ci backend` | OK |
| "Container smoke test" script extracted verbatim from `backend-test.yml`, run against that image | **All 17 checks OK**: uid 65532, SR-47 header set on 200/400/403/404/405/413/415 and OPTIONS (405), healthz version = HEAD, no echo, no canary/XFF/secret in logs. Production: dummy secrets → exit 1 `config_invalid`; Cloudflare test secret → exit 1 `config_invalid`; plausible values + bundled CA + unreachable DB → exit 1 `startup_failed` |
| Negative control (expected `cache-control` changed to `no-cache`) | Fails with `GET /api/healthz: cache-control is 'no-store', want 'no-cache'` |
| `npm run test:unit` (backend) | 8 files, **266 passed** |
| `npm audit --omit=dev --audit-level=high` | 0 vulnerabilities |
| `supabase db lint --level error --fail-on error` (local stack) | No schema errors |
| Supabase CLI 3.7.0 linux tarball | SHA-256 matches the pinned value; binary `supabase` at the archive root |
| URL-map structure (`url-maps validate`, stand-in service) | `loadSucceeded: true`, `testPassed: true` |
| CA vs Mumbai pooler (openssl, see B.0) | Verify OK on `aws-0`/`aws-1`, ports 6543/5432 |

**Not run locally:** the full DB integration suite and `supabase start` from scratch. qa-engineer is using the shared local
stack in parallel, and the DB tests reset the role password and the global-cap setting. The first CI run of the
`Backend` job is the proof that the CI stack starts within the 15-min timeout.

**Post-deploy (prod), after the backend deploy:**
```bash
SHA=$(git rev-parse origin/main)
for h in frontierdeploy.co www.frontierdeploy.co; do curl -s "https://$h/api/healthz?v=$RANDOM"; echo "  (expect version $SHA)"; done
curl -sI https://frontierdeploy.co/api/healthz | grep -iE '^(HTTP|cache-control|x-robots-tag|content-security-policy|strict-transport|age|via)'
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' --data '{}' https://frontierdeploy.co/api/enquiries   # 403
curl -s -o /dev/null -w '%{http_code}\n' https://frontierdeploy.co/                                                                         # 200
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format=json \
  | jq '{ingress: .metadata.annotations["run.googleapis.com/ingress"], url: .status.url, urls: .metadata.annotations["run.googleapis.com/urls"], sa: .spec.template.spec.serviceAccountName, secrets: [.spec.template.spec.containers[0].env[] | select(.valueFrom) | "\(.name)=\(.valueFrom.secretKeyRef.name):\(.valueFrom.secretKeyRef.key)"]}'
# For any run.app URL listed: curl -s -o /dev/null -w '%{http_code}\n' <url>/api/healthz   -> 404/403 (AC-20)
gcloud run services list --region $REGION --project $PROJECT_ID          # both services (AC-S3)
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-backend" AND jsonPayload.event="listening"' --project $PROJECT_ID --limit 3 --freshness 1h
```

**AC-28 end-to-end checklist (after the frontend deploy; SRE owns the sign-off):**
- [ ] Every go-live blocker in `requirements.md` is cleared: cap decided, MX/SPF/DKIM/DMARC, privacy `approved`, counsel on Turnstile, Supabase Pro/DPA/MFA, production Turnstile keys, ingress LB-only, disclosures, PR #7 (merged).
- [ ] Submit a real enquiry at `https://frontierdeploy.co/#contact` in a normal browser. The success message shows (a).
- [ ] As an org owner in the SQL editor: `select id, received_at, notification_status from private.enquiries order by received_at desc limit 1;` returns 1 new row with status `sent` (b).
- [ ] The team inbox gets "New enquiry: …" within 2 min, plain text, with the "unverified website submission" line (c). The headers show `spf=pass dkim=pass dmarc=pass` (AC-27).
- [ ] Reply addresses the submitter (d).
- [ ] App logs show one `accepted` line with no PII (AC-22). No `notify_failed`.
- [ ] Backend-down drill (AC-S6) and rollback drill (AC-S5), done by SRE in a quiet window.
- [ ] Delete the test row per the AC-35 procedure (DB, inbox, Resend).

### B.8 Open items

- **Orchestrator/user:** approve D-B1 (own AR repo, deviating from OQ-15's "existing repo") and D-B4 (reuse the frontend Armor policy).
  Decide on two PRs vs one merge (B.5). Make both checks required on `main`.
- **User:** OQ-20 cap value (`GLOBAL_DAILY_CAP` var = DB value). The sender address for `BACKEND_NOTIFY_FROM` once the Resend domain is verified.
  Every Gate-2 step above.
- **backend-engineer (minor, optional):** `backend/.env.example` still says "Download from the Supabase dashboard" for
  `DB_SSL_CA_FILE`. It could now point to the bundled `/app/certs/supabase-ca.crt`. `backend/.dockerignore` excludes only the
  root `README.md`, so `certs/README.md` (about 2 KB, no secrets) is copied into the image. That is harmless; `certs/*.md` could be added if wanted.
- **sre-engineer:** alerts AC-24 (log-based metrics on `outcome`), a config-drift alert on `run.googleapis.com/ingress`
  changes (the CI drift check only runs on deploy), and the runbook items in requirements.md §Suggested track 9.
- **Follow-up Ops change:** move `github-actions-ci@`'s WIF binding from `attribute.repository` to
  `attribute.job_workflow_ref/…/build-and-push.yml@refs/heads/main` (D-B2).
