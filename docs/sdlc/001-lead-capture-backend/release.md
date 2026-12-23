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

Rewritten by devops-engineer on 2026-12-23 to match the **current** code on `feature/lead-capture-backend`
(PR #14). Superseded design, now removed: Cloudflare Turnstile, Resend, the `enquiry_writer` Postgres role,
the pooler connection string, the bundled CA file and the `api-db-url`/`api-turnstile-secret`/`api-resend-key`
secrets. **Note for the orchestrator:** the "Frontend infra" section above still describes Turnstile (CSP,
`TURNSTILE_SITE_KEY`, build-arg). That is stale: `security-headers.conf`, `ci.yml` and `build-and-push.yml` have no
Turnstile any more, and no `TURNSTILE_SITE_KEY` variable is needed. The frontend owner should rewrite that section.

**Nothing in this section has been executed against GCP, GitHub settings, Supabase or DNS.** Every command marked
`# MUTATING` is a proposal for Gate 2, approved **per batch** (A–F). Approval of one batch does not carry to the next.

### B.0 Discovery (read-only)

**2026-12-23: GCP discovery could not run.** `gcloud projects describe` failed with *"Reauthentication failed. cannot
prompt during non-interactive execution"*. The user must run `gcloud auth login` first; step 1 then repeats the discovery.
The GCP column below therefore holds the **last verified state (2026-12-19)**, not today's.

| Item | State | Source / date |
|---|---|---|
| gcloud auth on this machine | **Expired** | 2026-12-23 |
| APIs `run`, `artifactregistry`, `secretmanager`, `iamcredentials` (+ `compute`, `iam`, `sts`) | Enabled | 2026-12-19, re-check in step 1 |
| Secrets `api-supabase-key`, `api-smtp-password`, `api-iphash-key` | Did not exist (only `academy-dev-*`) | 2026-12-19, re-check |
| Runtime SA `frontier-ai-api-run@`, deployer SA `gh-api-deployer@` | Did not exist | 2026-12-19, re-check |
| AR repo `frontier-ai-deployment-backend-repo` | Did not exist (only `frontier-ai-deployment-frontend-repo`, `academy`) | 2026-12-19, re-check |
| Cloud Run `frontier-ai-deployment-backend` | Did not exist | 2026-12-19, re-check |
| NEG `frontier-ai-api-neg`, backend service `frontier-ai-api-bes` | Did not exist | 2026-12-19, re-check |
| WIF provider `github-backend-provider` | Did not exist; pool `github-pool` has only `github-provider` (locked to `build-and-push.yml@main` push) | 2026-12-19, re-check |
| URL map `frontierdeployco-lb` path rules | One host rule `*` → `path-matcher-1` → `frontierdeployco-frontend`; **no `/api` rule** | 2026-12-19, re-check |
| GitHub repo variables | Only the 6 frontend vars: `AR_REPOSITORY`, `CLOUD_RUN_SERVICE`, `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_SERVICE_ACCOUNT`, `GCP_WORKLOAD_IDENTITY_PROVIDER`. **None of the 7 backend vars exist** | `gh variable list`, 2026-12-23 |
| PR #14 | OPEN, `MERGEABLE`; `Frontend unit tests` passed; `Build and audit`, `Frontend e2e`, `Backend / Test, audit and container smoke` in progress | `gh pr view 14`, 2026-12-23 |
| Supabase prod `xmbfrqfzgezrwpbladok` | `public.settings` = 1 row, `global_daily_cap = 90` (matches the planned `GLOBAL_DAILY_CAP=90`) | `supabase db query --remote=… --read-only`, 2026-12-23 |
| Supabase API keys (structure only, no values shown) | Legacy `anon` + `service_role` (JWT), new `default` publishable + `default` **secret** (`sb_secret_…`, masked unless `--reveal`) | `supabase projects api-keys -o json` piped to a field-name-only filter, 2026-12-23 |
| Mail DNS for frontierdeploy.co | **MX `1 smtp.google.com`**, SPF → `include:_spf.google.com ~all`, DKIM `google._domainkey` published, DMARC `p=quarantine` | `dig`, 2026-12-23. The CLAUDE.md fact "no MX record" is **stale** |
| `actionlint` (docker `rhysd/actionlint:latest`) on all workflows | 0 findings | 2026-12-23 |
| gcloud 584.0.0: `run deploy --no-default-url`, `--no-invoker-iam-check` | GA flags (in `gcloud run deploy --help`) | 2026-12-23 |

### B.1 What the repo deploys (current code)

| File | Infra-relevant behaviour |
|---|---|
| `backend/Dockerfile` | `node:24-trixie-slim` deps stage → `distroless/nodejs24-debian13:nonroot`, both pinned by digest. UID 65532, `PORT=8080`. No cert file; TLS to Supabase and Gmail uses Node's CA store |
| `backend/src/config.js` + `server.js` | Production refuses to start (exit 1, logs only variable **names**) unless `SUPABASE_URL` is https with no path, the key is `sb_secret_…` or a `service_role` JWT, `IP_HASH_KEY` is ≥ 32 chars, SMTP is TLS (465/587) to a public host with a `@frontierdeploy.co` user and a ≥ 16-char non-placeholder password, `NOTIFY_FROM` is on frontierdeploy.co, and `GLOBAL_DAILY_CAP` is a positive integer. It then calls `.rpc('global_daily_cap')` and **exits if the DB value differs** (`startup_failed`). A failed startup never takes traffic, so the previous revision keeps serving |
| `.github/workflows/backend-build-deploy.yml` | Push to `main` on `backend/**` or the two backend workflows. `test` (reusable, no id-token) → `deploy` (only job with `id-token: write`). Checks config before minting credentials → WIF (`GCP_BACKEND_WIF_PROVIDER`/`GCP_BACKEND_DEPLOYER_SA`) → builds and pushes `frontier-ai-deployment-backend:<full sha>` (skipped if it exists, because tags are immutable) → deploys **by digest** with `--service-account $GCP_BACKEND_RUNTIME_SA --ingress internal-and-cloud-load-balancing --no-default-url`, 1 CPU/512Mi, concurrency 40, timeout 30 s, max 3. Secrets: `SUPABASE_SERVICE_ROLE_KEY=api-supabase-key:1`, `SMTP_PASSWORD=api-smtp-password:1`, `IP_HASH_KEY=api-iphash-key:1` (pinned in the file). Env: `NODE_ENV=production`, `GLOBAL_DAILY_CAP`, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER`, `NOTIFY_FROM=$SMTP_USER`, `SUPABASE_URL`, `APP_VERSION`. Then a drift check and an LB smoke test (`/api/healthz` on both hosts = this sha, `no-store` + `noindex`; `POST /api/enquiries` without Origin = JSON 403; `/` = 200; no `run.app` URL answers). On failure it prints the rollback command |
| `.github/workflows/backend-test.yml` | `workflow_call` only, `contents: read`, no credentials. Tests, local Supabase stack, audit, container smoke |
| `.github/workflows/ci.yml` | PR checks `Build and audit`, `Frontend unit tests`, `Frontend e2e`, `Backend / Test, audit and container smoke` |
| `.github/workflows/build-and-push.yml` | Frontend only (`frontend/**`). Adds a bundle scan before deploy. Uses `github-provider` / `github-actions-ci@`, which are unchanged |
| `frontend/security-headers.conf`, `nginx.conf` | CSP `connect-src 'self'` (the form posts to same-origin `/api`). New `/privacy`, `/terms`, `/cookies` locations. No `proxy_pass`: in prod the LB routes `/api` |
| `docker-compose.yml` + `docker/local-gateway/nginx.conf` | Local parity: the gateway on :8080 routes `/api` → backend and everything else → frontend, like the prod URL map. Backend also on :8081, `NODE_ENV=development`, `XFF_CLIENT_HOP_FROM_RIGHT=1` (one local hop instead of the LB's 2) |

### B.2 Decisions (kept from 2026-12-19, still valid)

- **D-B1** Own AR repo `frontier-ai-deployment-backend-repo` with **immutable tags**, with writer access per repo so the frontend and backend CI cannot push each other's images.
- **D-B2** Own WIF provider `github-backend-provider`, condition locked to `backend-build-deploy.yml@refs/heads/main` on `push`.
  - It **must not map `attribute.repository`**. `github-actions-ci@` is bound pool-wide on `attribute.repository/instantaidev/frontieraideploymentco`, so such a mapping would let backend tokens impersonate the frontend SA.
  - The deployer is bound on `attribute.job_workflow_ref` only.
- **D-B4** Reuse Cloud Armor `default-security-policy-for-frontierdeployco-frontend` (500 req/60 s/IP) on the API backend service.
- **D-B5** Public through the LB only: `--ingress internal-and-cloud-load-balancing --no-default-url --no-invoker-iam-check`, set once at bootstrap by an admin (the deployer lacks `setIamPolicy`).
- **D-B6** Deploy by digest with the full config on every deploy. The drift check catches console edits.
- **D-B7** An admin bootstraps the service with Google's `hello` image, so `run.developer` can be bound on an existing service before CI's first deploy.
- **D-B10 (new)** Use the Supabase **secret key** (`sb_secret_…`), not the legacy `service_role` JWT.
  - It can be revoked and rotated on its own without rotating the JWT secret.
  - `config.js` accepts both.
  - Preferably create a dedicated secret key for this API (Dashboard → Project Settings → API Keys → "New secret key", name e.g. `frontier-api`) and set `SUPABASE_KEY_NAME` to that name in step 4. Otherwise the `default` key is used.

### B.3 Variables used below

```bash
export PROJECT_ID=frontier-ai-deployment-company PROJECT_NUMBER=184651431607 REGION=asia-south1
export SERVICE=frontier-ai-deployment-backend AR_REPO=frontier-ai-deployment-backend-repo
export RUNTIME_SA=frontier-ai-api-run@${PROJECT_ID}.iam.gserviceaccount.com
export DEPLOYER_SA=gh-api-deployer@${PROJECT_ID}.iam.gserviceaccount.com
export GH_REPO=instantaidev/frontieraideploymentco GH_REPO_ID=1367322447 GH_OWNER_ID=295110290
export WIF_POOL=github-pool WIF_PROVIDER=github-backend-provider
export SUPABASE_REF=xmbfrqfzgezrwpbladok
export SECRETS="api-supabase-key api-smtp-password api-iphash-key"
```
Do not touch any `academy-*` resource in this project. Every command below names its resource explicitly.

### B.4 Runbook: ordered steps in approval batches

Each step lists: **Purpose**, a **Pre-check** (read-only), **Do** (`# MUTATING` = needs the batch's approval), a
**Verify** check, and a **Rollback**. If a pre-check shows the resource already exists, skip "Do" and run "Verify".
Stop the batch on any unexpected pre-check result. [USER] marks steps the **user must do personally**.

| Batch | Steps | What | Count |
|---|---|---|---|
| A | 1–10 | Re-auth + discovery, APIs, 3 secrets + versions, runtime SA, AR repo, deployer SA, (optional) audit logs | 10 |
| B | 11–12 | WIF provider + binding, 7 GitHub repo variables | 2 |
| C | 13–14 | Bootstrap Cloud Run service (hello, LB-only, no default URL) + deployer binding | 2 |
| D | 15–18 | Serverless NEG, backend service, URL-map `/api` route, route check | 4 |
| E | 19–21 | Pre-merge checks, merge PR #14, watch both deploys | 3 |
| F | 22–25 | Prod checks, end-to-end enquiry, inbox/DB check, test-row cleanup | 4 |

---

#### Batch A: secrets, IAM, AR repo, service accounts

**Step 1 [USER]: Re-authenticate and repeat the discovery** (read-only after the login)
- Purpose: the token on this machine expires. Confirm that the 2026-12-19 state still holds before anything is created.
```bash
gcloud auth login                                        # [USER] interactive, in the user's own terminal
gcloud projects describe $PROJECT_ID --format='value(projectNumber)'          # expect 184651431607
gcloud services list --enabled --project $PROJECT_ID --format='value(config.name)' \
  | grep -E '^(run|artifactregistry|secretmanager|iamcredentials|iam|sts|compute)\.googleapis\.com$'   # expect 7 lines
gcloud secrets list --project $PROJECT_ID --format='value(name)' --filter='name~/secrets/api-'        # expect empty
gcloud iam service-accounts list --project $PROJECT_ID --format='value(email)' | grep -E 'frontier-ai-api-run|gh-api-deployer'   # expect empty
gcloud artifacts repositories list --location $REGION --project $PROJECT_ID --format='value(name)'   # expect no *backend-repo
gcloud run services list --region $REGION --project $PROJECT_ID --format='value(metadata.name)'      # expect no $SERVICE
gcloud compute network-endpoint-groups list --project $PROJECT_ID --format='value(name)'             # expect no frontier-ai-api-neg
gcloud compute backend-services list --project $PROJECT_ID --format='value(name,loadBalancingScheme)'   # note the frontend's scheme
gcloud iam workload-identity-pools providers list --workload-identity-pool $WIF_POOL --location global --project $PROJECT_ID --format='value(name,disabled)'
gcloud compute url-maps describe frontierdeployco-lb --global --project $PROJECT_ID --format='yaml(hostRules,pathMatchers)'
gh variable list --repo $GH_REPO
```
- Rollback: n/a (read-only).

**Step 2: APIs**
- Purpose: Secret Manager, Cloud Run, AR and IAM Credentials (WIF token exchange) must be enabled.
- Pre-check: the `services list` line in step 1 (7 APIs).
- Do (**only for an API missing from the list**): `gcloud services enable <api>.googleapis.com --project $PROJECT_ID   # MUTATING`
- Verify: rerun the step-1 `services list` line.
- Rollback: none needed. Do not disable APIs; the frontend and the academy app use them.

**Step 3: Create the three secret containers** (no values yet)
- Purpose: the workflow mounts `api-supabase-key:1`, `api-smtp-password:1` and `api-iphash-key:1`.
- Pre-check: `for s in $SECRETS; do gcloud secrets describe $s --project $PROJECT_ID --format='value(name)' 2>&1 | tail -1; done`. Expect NOT_FOUND ×3.
- Do:
```bash
for s in $SECRETS; do
  gcloud secrets create "$s" --project $PROJECT_ID \
    --replication-policy=user-managed --locations=$REGION \
    --labels=app=frontier-ai,component=backend                                   # MUTATING
done
```
- Verify: `gcloud secrets list --project $PROJECT_ID --filter='labels.component=backend' --format='value(name,replication.userManaged.replicas[0].location)'` → 3 rows, `asia-south1`.
- Rollback: `gcloud secrets delete <name> --project $PROJECT_ID --quiet` (only before any deploy references it).

**Step 4: `api-supabase-key` version 1**, piped straight from the Supabase CLI and never displayed
- Purpose: the `SUPABASE_SERVICE_ROLE_KEY` value (D-B10). The key goes Supabase CLI → stdin of `gcloud`, never to the screen, argv, a file or shell history.
- Pre-check:
```bash
supabase projects list -o json 2>/dev/null | python3 -I -c 'import json,sys; print([p["name"] for p in json.load(sys.stdin) if p.get("id")=="xmbfrqfzgezrwpbladok"])'   # expect ['Frontier_AI_Deployment_Company']
gcloud secrets versions list api-supabase-key --project $PROJECT_ID --format='value(name)'   # expect empty, so the new version is 1
```
- Do (`SUPABASE_KEY_NAME` = the secret key's name in the dashboard, default `default`):
```bash
supabase projects api-keys --remote=$SUPABASE_REF --reveal -o json 2>/dev/null \
  | python3 -I -c '
import json, re, subprocess, sys
name, project = sys.argv[1], sys.argv[2]
keys = [k.get("api_key", "") for k in json.load(sys.stdin) if k.get("type") == "secret" and k.get("name") == name]
if len(keys) != 1 or not re.fullmatch(r"sb_secret_[A-Za-z0-9_-]{16,}", keys[0]):
    sys.exit(f"expected exactly one unmasked sb_secret_ key named {name!r}; nothing stored")
subprocess.run(["gcloud", "secrets", "versions", "add", "api-supabase-key", "--project", project, "--data-file=-"],
               input=keys[0].encode(), check=True)
' "${SUPABASE_KEY_NAME:-default}" "$PROJECT_ID"                                  # MUTATING
```
  The filter calls `gcloud` itself, so a failed lookup stores nothing: there is no empty-stdin version. It writes the key with no trailing newline.
  This was tested on 2026-12-23 against fake JSON and a stub `gcloud`. A valid key passed as exactly 35 bytes with no newline, and a masked key exited 1 with nothing stored.
  Fallback, legacy JWT, if D-B10 is rejected: same command, with the selector changed to `k.get("type") == "legacy" and k.get("name") == "service_role"` and the regex to `eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`.
- Verify: `gcloud secrets versions list api-supabase-key --project $PROJECT_ID --format='value(name,state)'` → `1 ENABLED`. Do **not** `access` the value.
- Rollback: `gcloud secrets versions disable 1 --secret api-supabase-key --project $PROJECT_ID`. If the key leaked, revoke it in the Supabase dashboard (API Keys) and create a new one, then add version 2 and bump `SECRET_VERSION_SUPABASE_KEY`.

**Step 5: `api-iphash-key` version 1**, generated and piped, never displayed
- Purpose: the HMAC key for IP hashes (`IP_HASH_KEY`, ≥ 32 chars). `openssl rand -base64 48` yields 64 chars.
- Pre-check: `gcloud secrets versions list api-iphash-key --project $PROJECT_ID --format='value(name)'` → empty.
- Do: `openssl rand -base64 48 | tr -d '\n' | gcloud secrets versions add api-iphash-key --project $PROJECT_ID --data-file=-   # MUTATING`
- Verify: `versions list` → `1 ENABLED`.
- Rollback: disable version 1 and add a new one. Rotating this key breaks rate-limit continuity for at most the 10-minute window and changes the hashes of new rows. Old rows stay hashed with the old key.

**Step 6 [USER]: `api-smtp-password` version 1** (Gmail app password, entered by the user at a silent prompt)
- Purpose: `SMTP_PASSWORD` for `agent@frontierdeploy.co` on `smtp.gmail.com:465`.
- Prerequisites ([USER], Google side):
  1. Workspace admin allows 2-Step Verification.
  2. Signed in as `agent@frontierdeploy.co`, turn 2SV on, then Google Account → Security → App passwords → create "frontierdeploy-api".
  3. Copy the 16 letters. Do not save them anywhere else.
- Pre-check: `gcloud secrets versions list api-smtp-password --project $PROJECT_ID --format='value(name)'` → empty.
- Do ([USER] in the user's own zsh/bash terminal; the value never echoes and never enters history or argv):
```bash
printf 'Gmail app password for agent@frontierdeploy.co (hidden): '; read -rs V; echo
V=${V// /}                                   # Google shows it as 4 groups of 4; spaces are not part of it
if [[ "$V" =~ ^[a-z]{16}$ ]]; then
  printf '%s' "$V" | gcloud secrets versions add api-smtp-password --project $PROJECT_ID --data-file=-   # MUTATING
else
  echo "Not 16 lowercase letters; nothing stored."
fi
unset V
```
- Verify: `versions list` → `1 ENABLED`.
- Rollback / rotation: revoke the app password in the Google Account. Create a new one, add version 2, bump `SECRET_VERSION_SMTP_PASSWORD` in the workflow and merge.

**Step 7: Runtime SA `frontier-ai-api-run`** (no project roles, accessor on the 3 secrets only)
- Purpose: the identity of the backend service. It must never be the default compute SA, which has project `storage.objectViewer`.
- Pre-check: `gcloud iam service-accounts describe $RUNTIME_SA --project $PROJECT_ID --format='value(email)' 2>&1 | tail -1` → NOT_FOUND.
- Do:
```bash
gcloud iam service-accounts create frontier-ai-api-run --project $PROJECT_ID \
  --display-name="frontier-ai-deployment-backend runtime (no project roles)"         # MUTATING
for s in $SECRETS; do
  gcloud secrets add-iam-policy-binding "$s" --project $PROJECT_ID \
    --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor --condition=None   # MUTATING
done
```
- Verify:
```bash
gcloud projects get-iam-policy $PROJECT_ID --flatten='bindings[].members' \
  --filter="bindings.members=serviceAccount:$RUNTIME_SA" --format='value(bindings.role)'    # expect empty
for s in $SECRETS; do gcloud secrets get-iam-policy $s --project $PROJECT_ID --format='value(bindings.role,bindings.members)'; done   # accessor + runtime SA on each
```
- Rollback: `gcloud secrets remove-iam-policy-binding <s> --member=serviceAccount:$RUNTIME_SA --role=roles/secretmanager.secretAccessor --project $PROJECT_ID`. Then `gcloud iam service-accounts disable $RUNTIME_SA --project $PROJECT_ID` (reversible), or `delete` (undeletable for 30 days).

**Step 8: AR repo `frontier-ai-deployment-backend-repo`, immutable tags** (D-B1)
- Purpose: target of `BACKEND_AR_REPOSITORY`. The workflow pushes `frontier-ai-deployment-backend:<full sha>`.
- Pre-check: `gcloud artifacts repositories describe $AR_REPO --location $REGION --project $PROJECT_ID 2>&1 | tail -1` → NOT_FOUND.
- Do:
```bash
gcloud artifacts repositories create $AR_REPO --project $PROJECT_ID --location $REGION \
  --repository-format=docker --immutable-tags \
  --labels=app=frontier-ai,component=backend \
  --description="frontier-ai-deployment-backend images (immutable full-SHA tags)"   # MUTATING
```
- Verify: `gcloud artifacts repositories describe $AR_REPO --location $REGION --project $PROJECT_ID --format='value(format,dockerConfig.immutableTags)'` → `DOCKER True`.
- Rollback: `gcloud artifacts repositories delete $AR_REPO --location $REGION --project $PROJECT_ID`. Only do this **before** any deploy: deleting it later breaks rollback to old revisions.

**Step 9: Deployer SA `gh-api-deployer`** (AR writer on the backend repo, actAs on the runtime SA only)
- Purpose: the identity CI impersonates through WIF. `run.developer` on the service comes in step 14, once the service exists.
- Pre-check: `gcloud iam service-accounts describe $DEPLOYER_SA --project $PROJECT_ID 2>&1 | tail -1` → NOT_FOUND.
- Do:
```bash
gcloud iam service-accounts create gh-api-deployer --project $PROJECT_ID \
  --display-name="GitHub backend deployer (backend-build-deploy.yml on main only)"    # MUTATING
gcloud artifacts repositories add-iam-policy-binding $AR_REPO --location $REGION --project $PROJECT_ID \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/artifactregistry.writer         # MUTATING
gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --project $PROJECT_ID \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/iam.serviceAccountUser          # MUTATING
```
- Verify:
```bash
gcloud projects get-iam-policy $PROJECT_ID --flatten='bindings[].members' \
  --filter="bindings.members=serviceAccount:$DEPLOYER_SA" --format='value(bindings.role)'   # expect empty (no project roles)
gcloud artifacts repositories get-iam-policy $AR_REPO --location $REGION --project $PROJECT_ID --format=json | grep -c gh-api-deployer   # 1
gcloud artifacts repositories get-iam-policy frontier-ai-deployment-frontend-repo --location $REGION --project $PROJECT_ID --format=json | grep -c gh-api-deployer   # 0
gcloud iam service-accounts get-iam-policy $RUNTIME_SA --project $PROJECT_ID --format='value(bindings.role,bindings.members)'
```
  The deployer needs **no** Secret Manager role: Cloud Run checks the secret access of the runtime SA.
  Org policy `iam.disableServiceAccountKeyCreation` is enforced, so no keys can be created.
- Rollback: remove the two bindings (`remove-iam-policy-binding`, same args), then `gcloud iam service-accounts disable $DEPLOYER_SA --project $PROJECT_ID`.

**Step 10 (optional, recommended): Data Access audit logs for Secret Manager** (SR-51)
- Purpose: record who reads the 3 secrets. The project policy is replaced as a whole, so edit a fresh export and diff it.
- Pre-check: `gcloud projects get-iam-policy $PROJECT_ID --format=yaml > policy-before.yaml && grep -c auditConfigs policy-before.yaml` → 0.
- Do:
```bash
cp policy-before.yaml policy-after.yaml
printf 'auditConfigs:\n- service: secretmanager.googleapis.com\n  auditLogConfigs:\n  - logType: DATA_READ\n' >> policy-after.yaml
diff -u policy-before.yaml policy-after.yaml          # must show ONLY the 4 added lines; keep the etag
gcloud projects set-iam-policy $PROJECT_ID policy-after.yaml                       # MUTATING
```
- Verify: `gcloud projects get-iam-policy $PROJECT_ID --format='yaml(auditConfigs)'`.
- Rollback: take a fresh export, delete the `auditConfigs` block, then `set-iam-policy`. If the etag is stale (someone changed IAM in between), the command fails; re-export and redo.

#### Batch B: WIF provider and GitHub repo variables

**Step 11: WIF provider `github-backend-provider` + deployer binding** (D-B2)
- Purpose: lets only `backend-build-deploy.yml` on a push to `main` impersonate `gh-api-deployer@`.
- Pre-check:
```bash
gcloud iam workload-identity-pools providers describe $WIF_PROVIDER --workload-identity-pool $WIF_POOL \
  --location global --project $PROJECT_ID 2>&1 | tail -1                                       # NOT_FOUND
gcloud iam workload-identity-pools providers describe github-provider --workload-identity-pool $WIF_POOL \
  --location global --project $PROJECT_ID --format='yaml(attributeMapping,attributeCondition)'  # reference only; not changed
gcloud iam service-accounts get-iam-policy github-actions-ci@${PROJECT_ID}.iam.gserviceaccount.com --project $PROJECT_ID --format='value(bindings.members)'   # note the attribute.repository principalSet
```
- Do:
```bash
gcloud iam workload-identity-pools providers create-oidc $WIF_PROVIDER \
  --project $PROJECT_ID --location global --workload-identity-pool $WIF_POOL \
  --display-name="GitHub backend deploy" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.job_workflow_ref=assertion.job_workflow_ref,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_id=='${GH_REPO_ID}' && assertion.repository_owner_id=='${GH_OWNER_ID}' && assertion.ref=='refs/heads/main' && assertion.event_name=='push' && assertion.job_workflow_ref=='${GH_REPO}/.github/workflows/backend-build-deploy.yml@refs/heads/main'"   # MUTATING
# Deliberately NO attribute.repository mapping (D-B2).
gcloud iam service-accounts add-iam-policy-binding $DEPLOYER_SA --project $PROJECT_ID \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/attribute.job_workflow_ref/${GH_REPO}/.github/workflows/backend-build-deploy.yml@refs/heads/main"   # MUTATING
```
- Verify: `providers describe $WIF_PROVIDER … --format='yaml(state,attributeMapping,attributeCondition)'` → ACTIVE, 3 mappings, no `attribute.repository`. `gcloud iam service-accounts get-iam-policy $DEPLOYER_SA --project $PROJECT_ID --format=json` → exactly one `workloadIdentityUser` binding, `job_workflow_ref` principalSet. The real proof is the first CI run (step 21).
- Rollback: `gcloud iam workload-identity-pools providers update-oidc $WIF_PROVIDER --workload-identity-pool $WIF_POOL --location global --project $PROJECT_ID --disabled` (reversible with `--no-disabled`). Then remove the binding with `remove-iam-policy-binding` and the same member/role. `github-provider` and the frontend are unaffected.

**Step 12: GitHub repo variables** (variables, not secrets: none of these values is sensitive)
- Purpose: the 9 values the "Check configuration" step requires. `GCP_PROJECT_ID`/`GCP_REGION` already exist and are reused.
- Pre-check: `gh variable list --repo $GH_REPO`. As of 2026-12-23, none of the 7 below exist.
- Do:
```bash
gh variable set GCP_BACKEND_WIF_PROVIDER --repo $GH_REPO --body "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL}/providers/${WIF_PROVIDER}"   # MUTATING
gh variable set GCP_BACKEND_DEPLOYER_SA  --repo $GH_REPO --body "$DEPLOYER_SA"                                   # MUTATING
gh variable set GCP_BACKEND_RUNTIME_SA   --repo $GH_REPO --body "$RUNTIME_SA"                                    # MUTATING
gh variable set BACKEND_AR_REPOSITORY    --repo $GH_REPO --body "$AR_REPO"                                       # MUTATING
gh variable set BACKEND_SMTP_USER        --repo $GH_REPO --body "agent@frontierdeploy.co"                        # MUTATING
gh variable set BACKEND_SUPABASE_URL     --repo $GH_REPO --body "https://${SUPABASE_REF}.supabase.co"            # MUTATING
gh variable set GLOBAL_DAILY_CAP         --repo $GH_REPO --body "90"                                             # MUTATING
```
- Verify: `gh variable list --repo $GH_REPO`. Expect 13 variables. Each must pass the workflow's regexes:
  - `BACKEND_SUPABASE_URL` = `https://` + 20 lowercase alphanumerics + `.supabase.co`, with no trailing slash.
  - `BACKEND_SMTP_USER` = a bare `@frontierdeploy.co` address.
  - `GLOBAL_DAILY_CAP` = `90`, equal to prod `public.settings` (verified 2026-12-23).
- Rollback: `gh variable delete <NAME> --repo $GH_REPO`. The next backend deploy then fails at "Check configuration", before any credential is minted.

#### Batch C: bootstrap the Cloud Run service

**Step 13: Create `frontier-ai-deployment-backend` with the hello image** (D-B7), LB-only from the first revision
- Purpose: the service must exist before `run.developer` can be bound to it. The first CI deploy then replaces the image.
- Pre-check: `gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID 2>&1 | tail -1` → not found. `gcloud run services list --region $REGION --project $PROJECT_ID` (note the frontend and academy services; do not touch them).
- Do (as an admin; `--no-invoker-iam-check` needs `run.services.setIamPolicy`):
```bash
gcloud run deploy $SERVICE --project $PROJECT_ID --region $REGION \
  --image us-docker.pkg.dev/cloudrun/container/hello \
  --service-account $RUNTIME_SA \
  --ingress internal-and-cloud-load-balancing --no-default-url --no-invoker-iam-check \
  --port 8080 --min-instances 0 --max-instances 1 \
  --labels app=frontier-ai,component=backend --quiet                                 # MUTATING
```
- Verify:
```bash
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format=json \
  | jq '{ingress: .metadata.annotations["run.googleapis.com/ingress"], defaultUrlDisabled: .metadata.annotations["run.googleapis.com/default-url-disabled"], invokerIamDisabled: .metadata.annotations["run.googleapis.com/invoker-iam-disabled"], sa: .spec.template.spec.serviceAccountName, url: .status.url}'
# expect internal-and-cloud-load-balancing, "true", "true", frontier-ai-api-run@…, url null
```
- Rollback: `gcloud run services delete $SERVICE --region $REGION --project $PROJECT_ID`. Delete only when no NEG points at it; otherwise first do the batch D rollback.

**Step 14: `run.developer` on this service only, for the deployer**
- Purpose: lets CI deploy revisions to this service, and nothing else.
- Pre-check: `gcloud run services get-iam-policy $SERVICE --region $REGION --project $PROJECT_ID --format=json` → no bindings.
- Do: `gcloud run services add-iam-policy-binding $SERVICE --region $REGION --project $PROJECT_ID --member="serviceAccount:$DEPLOYER_SA" --role=roles/run.developer   # MUTATING`
- Verify: the `get-iam-policy` above → 1 binding. `gcloud run services get-iam-policy frontier-ai-deployment-frontend --region $REGION --project $PROJECT_ID --format=json | grep -c gh-api-deployer` → 0.
- Rollback: `remove-iam-policy-binding` with the same args.

#### Batch D: load balancer route `/api` → backend

**Step 15: Serverless NEG `frontier-ai-api-neg`**
- Purpose: points the LB at the Cloud Run service.
- Pre-check: `gcloud compute network-endpoint-groups list --project $PROJECT_ID --filter='name=frontier-ai-api-neg' --format='value(name)'` → empty.
- Do: `gcloud compute network-endpoint-groups create frontier-ai-api-neg --project $PROJECT_ID --region $REGION --network-endpoint-type=serverless --cloud-run-service=$SERVICE   # MUTATING`
- Verify: `gcloud compute network-endpoint-groups describe frontier-ai-api-neg --region $REGION --project $PROJECT_ID --format='value(networkEndpointType,cloudRun.service)'` → `SERVERLESS frontier-ai-deployment-backend`.
- Rollback: `gcloud compute network-endpoint-groups delete frontier-ai-api-neg --region $REGION --project $PROJECT_ID` (after step 16's rollback).

**Step 16: Backend service `frontier-ai-api-bes`** (CDN off, logging off, existing Armor policy, D-B4)
- Purpose: the URL-map target for `/api`. It must use the **same load-balancing scheme** as `frontierdeployco-frontend`.
- Pre-check:
```bash
gcloud compute backend-services list --project $PROJECT_ID --filter='name=frontier-ai-api-bes' --format='value(name)'   # empty
export LB_SCHEME=$(gcloud compute backend-services describe frontierdeployco-frontend --global --project $PROJECT_ID --format='value(loadBalancingScheme)')
echo "$LB_SCHEME"    # EXTERNAL_MANAGED expected; if EXTERNAL (classic ALB), the commands below still work with it
gcloud compute security-policies describe default-security-policy-for-frontierdeployco-frontend --project $PROJECT_ID --format='value(name)'
```
- Do:
```bash
gcloud compute backend-services create frontier-ai-api-bes --project $PROJECT_ID --global \
  --load-balancing-scheme="$LB_SCHEME" --protocol=HTTPS --no-enable-cdn --no-enable-logging \
  --security-policy=default-security-policy-for-frontierdeployco-frontend          # MUTATING
gcloud compute backend-services add-backend frontier-ai-api-bes --project $PROJECT_ID --global \
  --network-endpoint-group=frontier-ai-api-neg --network-endpoint-group-region=$REGION   # MUTATING
```
- Verify: `gcloud compute backend-services describe frontier-ai-api-bes --global --project $PROJECT_ID --format='value(loadBalancingScheme,enableCDN,securityPolicy.basename(),backends[0].group.basename())'` → `$LB_SCHEME False default-security-policy-… frontier-ai-api-neg`.
- Rollback: `gcloud compute backend-services delete frontier-ai-api-bes --global --project $PROJECT_ID` (only after the URL-map rollback in step 17).

**Step 17: URL map `frontierdeployco-lb`: add `/api` and `/api/*` → `frontier-ai-api-bes`** for the two site hostnames
- Purpose: same-origin `/api` (CSP `connect-src 'self'`). Everything else is unchanged, including any other Host header.
- Pre-check / export (read-only):
```bash
gcloud compute url-maps export frontierdeployco-lb --global --project $PROJECT_ID --destination urlmap-before.yaml
grep -c '/api' urlmap-before.yaml     # expect 0
cp urlmap-before.yaml urlmap-after.yaml   # edit to the diff below; keep the fingerprint line
```
  The diff (based on the 2026-12-19 export; re-check it against today's export first):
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
```
- Do:
```bash
diff -u urlmap-before.yaml urlmap-after.yaml
gcloud compute url-maps validate --global --project $PROJECT_ID --source urlmap-after.yaml \
  --load-balancing-scheme "$LB_SCHEME"            # read-only; expect loadSucceeded: true, testPassed: true
gcloud compute url-maps import frontierdeployco-lb --global --project $PROJECT_ID --source urlmap-after.yaml --quiet   # MUTATING
gcloud compute url-maps export frontierdeployco-lb --global --project $PROJECT_ID --destination urlmap-applied.yaml
```
- Verify: `diff <(grep -v fingerprint urlmap-after.yaml) <(grep -v fingerprint urlmap-applied.yaml)` → no difference.
- Rollback (removes only the route; the frontend is untouched): `grep -v '^fingerprint:' urlmap-before.yaml > urlmap-rollback.yaml && gcloud compute url-maps import frontierdeployco-lb --global --project $PROJECT_ID --source urlmap-rollback.yaml --quiet`. Propagation takes a few minutes.

**Step 18: Check the route through the LB** (read-only)
- Purpose: prove that `/api/*` reaches the placeholder service and `/` still reaches the frontend before merging.
```bash
for h in frontierdeploy.co www.frontierdeploy.co; do
  curl -s "https://$h/api/healthz?v=$RANDOM" | grep -o -m1 -i 'congratulations[^<]*' || echo "$h: not the hello page yet (propagation, retry in 1-2 min)"
done
curl -s "https://frontierdeploy.co/version.txt?v=$RANDOM"; echo   # unchanged frontend sha
```
- The hello page is served on `/api/*` only until step 20. The live frontend on `main` still has the stub form, which posts nothing, so users are not affected. Keep this window short.

#### Batch E: merge PR #14 (deploys frontend and backend)

**Step 19: Pre-merge checks** (read-only)
```bash
gh pr checks 14 --repo $GH_REPO                       # all 4 checks pass: Build and audit, Frontend unit tests, Frontend e2e, Backend / Test, audit and container smoke
gh variable list --repo $GH_REPO | grep -cE '^(GCP_BACKEND_WIF_PROVIDER|GCP_BACKEND_DEPLOYER_SA|GCP_BACKEND_RUNTIME_SA|BACKEND_AR_REPOSITORY|BACKEND_SMTP_USER|BACKEND_SUPABASE_URL|GLOBAL_DAILY_CAP)\b'   # 7
for s in $SECRETS; do gcloud secrets versions list $s --project $PROJECT_ID --format='value(name,state)'; done   # each "1 ENABLED"
gcloud run services describe frontier-ai-deployment-frontend --region $REGION --project $PROJECT_ID --format='value(status.traffic[0].revisionName)'   # FRONTEND rollback target, write it down
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format='value(status.traffic[0].revisionName)'                       # BACKEND rollback target (hello revision)
```

**Step 20 [USER]: Merge** (Gate 2; the user or orchestrator merges after explicit approval)
- Purpose: one merge runs **both** `build-and-push.yml` (frontend: new form, `/privacy`, `/terms`, `/cookies`) and `backend-build-deploy.yml`.
- Do: `gh pr merge 14 --repo $GH_REPO --merge   # MUTATING (same merge-commit style as PR #7)`

**Step 21: Watch both deploys**
```bash
gh run list --repo $GH_REPO --branch main --limit 4
gh run watch <backend-run-id> --repo $GH_REPO --exit-status     # "Backend build and deploy": config check, WIF, push, deploy, drift check, LB smoke
gh run watch <frontend-run-id> --repo $GH_REPO --exit-status    # "Build, Push and Deploy": bundle scan, deploy, smoke
```
- If the backend run fails **before** "Deploy to Cloud Run", nothing changed. Fix and push.
- If the new revision fails startup (`config_invalid` / `startup_failed`, e.g. a cap mismatch or a bad secret), it gets no traffic. Read the names of the bad variables with:
  `gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-backend" AND jsonPayload.event=("config_invalid" OR "startup_failed")' --project $PROJECT_ID --limit 5 --freshness 1h --format='value(jsonPayload)'`
- Rollback: see B.5.

#### Batch F: post-deploy end-to-end check

**Step 22: Prod checks** (read-only)
```bash
SHA=$(git rev-parse origin/main)
for h in frontierdeploy.co www.frontierdeploy.co; do curl -s "https://$h/api/healthz?v=$RANDOM"; echo "  (expect version $SHA)"; done
curl -sI https://frontierdeploy.co/api/healthz | grep -iE '^(HTTP|cache-control|x-robots-tag|content-security-policy|strict-transport|age)'   # 200, no-store, noindex, no Age
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' --data '{}' https://frontierdeploy.co/api/enquiries  # 403
for p in / /privacy /terms /cookies; do curl -s -o /dev/null -w "$p %{http_code}\n" "https://frontierdeploy.co$p"; done              # all 200
curl -s "https://frontierdeploy.co/version.txt?v=$RANDOM"; echo "  (expect $SHA)"
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format=json \
  | jq '{ingress: .metadata.annotations["run.googleapis.com/ingress"], url: .status.url, sa: .spec.template.spec.serviceAccountName, secrets: [.spec.template.spec.containers[0].env[] | select(.valueFrom) | "\(.name)=\(.valueFrom.secretKeyRef.name):\(.valueFrom.secretKeyRef.key)"]}'
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-backend" AND jsonPayload.event="listening"' --project $PROJECT_ID --limit 3 --freshness 1h --format='value(jsonPayload.globalDailyCap,jsonPayload.nodeEnv)'   # 90 production
```

**Step 23 [USER]: One real enquiry** (the user, in a normal browser)
- Submit the form at `https://frontierdeploy.co/#contact` with a recognisable test name (e.g. `Release test 001`). Expect the success message.
- In `agent@frontierdeploy.co`, "New enquiry: …" arrives within 2 minutes. Its headers show `spf=pass dkim=pass dmarc=pass`, and Reply-To is the submitted address.

**Step 24: DB and log check** (read-only, no PII columns)
```bash
supabase db query --remote=$SUPABASE_REF --read-only \
  "select id, received_at, notification_status, notification_attempts from public.enquiries order by received_at desc limit 1"   # status 'sent'
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-backend" AND jsonPayload.outcome:*' --project $PROJECT_ID --limit 5 --freshness 1h --format='value(jsonPayload.outcome,jsonPayload.status)'   # 'accepted' 201; no notify_failed
```

**Step 25: Remove the test enquiry** (AC-35)
- Do: `supabase db query --remote=$SUPABASE_REF "delete from public.enquiries where id = '<id from step 24>'"   # MUTATING (prod data; approve explicitly)`. Then delete the notification mail from the inbox.
- Verify: rerun the step-24 select. The test id is gone.

### B.5 Rollback (each piece on its own)

| Piece | Rollback | Frontend impact |
|---|---|---|
| Backend revision | `gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID --to-revisions=<prev>=100`. `<prev>` = the step-19 target (hello revision) or the one the workflow printed. After the fix: `--to-latest`. Then `git revert` on `main` | None |
| Backend startup failure | Nothing to do: the failed revision gets no traffic | None |
| Stop the API fast | URL-map rollback (step 17), or `update-traffic` to the hello revision | Form shows the error state; pages load |
| Frontend revision | `gcloud run services update-traffic frontier-ai-deployment-frontend --region $REGION --project $PROJECT_ID --to-revisions=<step-19 frontend target>=100`, later `--to-latest` | Back to the stub form |
| NEG / backend service | After the URL-map rollback: delete `frontier-ai-api-bes`, then `frontier-ai-api-neg` | None |
| WIF provider | `providers update-oidc … --disabled` (reversible) | None |
| SAs / bindings | `remove-iam-policy-binding` …, `service-accounts disable` (reversible) | None |
| Secret rotation gone wrong | Revert the `SECRET_VERSION_*` bump and push, or `update-traffic` to the previous revision, which still pins the old version. Do not destroy old versions until the new one is verified | None |
| GitHub variables | `gh variable delete <NAME> --repo $GH_REPO` | None |
| AR repo | Keep it (deleting it breaks rollback) | None |
| Supabase | Forward-fix only (no down migrations). The cap changes only through a migration plus the same `GLOBAL_DAILY_CAP` | None |

### B.6 Workflow vs GCP reality: findings

1. **Not a blocker, all names consistent:** the workflow's fixed names (`frontier-ai-deployment-backend`, secrets `api-supabase-key` / `api-smtp-password` / `api-iphash-key`, ingress `internal-and-cloud-load-balancing`) match this runbook. Its 7 required repo variables are created in step 12. **None exist today**, so a merge before batch B fails at "Check configuration", before any credential is minted (safe, but the deploy fails).
2. **WIF:** `github-provider` admits only `build-and-push.yml@refs/heads/main`. The backend deploy **cannot** authenticate until step 11 exists. The deploy job runs directly in `backend-build-deploy.yml` (not as a reusable workflow), so its `job_workflow_ref` is exactly `instantaidev/frontieraideploymentco/.github/workflows/backend-build-deploy.yml@refs/heads/main`, as step 11 expects. `workflow_dispatch`/re-runs from a branch are rejected by design. A re-run of a failed `main` push run is still a `push` event and is admitted.
3. **Doc naming mismatch (backend-engineer):** `backend/README.md` and `backend/.env.example` call the Supabase secret `api-supabase-service-key`. The workflow and this runbook use **`api-supabase-key`**. Align the docs to the workflow.
4. **Stale comment:** `supabase/migrations/20261219100200_global_daily_cap.sql` justifies 90 with the "Resend free tier". The value is still right (Gmail allows about 2,000/day). Comment only; do not edit an applied migration.
5. **Unverified until the first deploy:** whether resource-level `run.developer` (step 14) is enough for `gcloud run deploy` to poll the rollout. If the run fails with `PERMISSION_DENIED` on `run.operations.get`/`run.revisions.get`, add project-level **`roles/run.viewer`** (read-only) to the deployer. Do not add `run.admin`.
6. **Unverified, org policy:** if the org restricts container image sources, the hello image from `us-docker.pkg.dev/cloudrun` in step 13 could be refused. The fallback is to push any trivial image to the new AR repo first.
7. **The frontend run.app URL is still publicly reachable** (known fact). This change does not alter it. The backend has no default URL.
8. **CLAUDE.md "Known facts" is stale on mail:** MX (Google), SPF, DKIM and DMARC now exist for frontierdeploy.co (verified 2026-12-23), so `agent@` can receive mail.
9. **"Frontend infra" section above is stale** (Turnstile). Owner: frontend/devops rewrite.

### B.7 Open items

- [USER] **User:** `gcloud auth login` (step 1); the Gmail app password (step 6); optionally a dedicated Supabase secret key (D-B10); approval per batch A–F.
- **Orchestrator:** make the 4 PR checks required on `main` (it is unprotected). Rewrite the frontend section. Update the CLAUDE.md mail fact.
- **backend-engineer:** secret-name mismatch (B.6 #3).
- **sre-engineer:** log-based alerts on `outcome` and `notify_failed` (the `EAUTH`/535 pattern = app password revoked), an ingress drift alert, and the backend-down and rollback drills.
- **Follow-up Ops change:** move `github-actions-ci@`'s WIF binding from `attribute.repository` to `attribute.job_workflow_ref/…/build-and-push.yml@refs/heads/main` (D-B2).
