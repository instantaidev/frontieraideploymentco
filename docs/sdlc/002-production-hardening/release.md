# 002 — Production hardening: release notes (DevOps)

Track: Ops. Branch: `ops/production-hardening` (from `main` @ 549c015). Nothing
committed, pushed, deployed, or changed in GCP/GitHub/DNS. Author: devops-engineer,
2026-12-18. Revised 2026-12-19 in fix round 1 for `security.md` (SecOps) and the SRE
pre-release review below; see §0. SRE's section at the end is unchanged.

## 0. Fix round 1: changes by finding

| Finding | Change |
|---|---|
| **S-1** SHAs unverified | All 5 verified upstream via the GitHub REST API. The table is in §1; method and output are in §2 |
| **S-2** shared cache scope, `mode=max` in deploy | `ci.yml`: `type=gha,scope=ci` (mode=max). `build-and-push.yml`: `type=gha,scope=deploy`, `mode=min`. The deploy job never restores CI-built layers and no longer exports the build stage (full source context) to the cache |
| **S-4** CI smoke test too narrow | `ci.yml` smoke test now checks all 7 security headers (COOP included) on `/`, the hashed asset, the `/assets/` 404 and `/version.txt`. It asserts the **exact** CSP (`EXPECTED_CSP` env, a pinned copy of the policy), no nginx version, `no-cache` on HTML and `/version.txt`, exactly one immutable `Cache-Control` on the asset, gzip, the relative `/assets` redirect, `version.txt == GITHUB_SHA`, and that it isn't running as root |
| **S-5** no docker cooldown | `cooldown: default-days: 5` added to the docker ecosystem in `.github/dependabot.yml` |
| **P-3** thin `.dockerignore` | `frontend/.dockerignore` now excludes `.env*` (except `.env.example`), `.npmrc`, `.yarnrc*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.crt`, `*credentials*.json`, `*service-account*.json`, `.gcloud`, `.git`, `coverage`, `.vite`, `.vscode`, `.idea`, `node_modules`, `dist`, logs |
| **P-1** personal email in `plans.md` | Replaced with `` `<your-gcloud-account>` `` in the working tree. **The address is still in git history** (since 83c1a68). Scrubbing it (`git filter-repo` + force-push of `main`) is the **user's decision** and is not proposed here as part of this release. Either way, enable MFA on that account |
| SRE: smoke test robustness | The CSP check and the asset fetch are now inside the retry loop, together with the new version check. Curl failure codes no longer log as `000000` |
| SRE: exact rollback command | New step **Record serving revision** runs *before* `gcloud run deploy`. On failure the log prints `update-traffic … --to-revisions=<that revision>=100` filled in, then the `--to-latest` restore command |
| SRE: build-SHA marker | `Dockerfile` takes `ARG GIT_SHA` (default `dev`) after the build and writes `dist/version.txt`. `nginx.conf` has `location = /version.txt` with security headers, `Cache-Control: no-cache`, `text/plain`. Both workflows pass `build-args: GIT_SHA=${{ github.sha }}`. The deploy smoke test requires `/version.txt` (cache-busted with `?smoke=`) to equal the full commit SHA. That proves the revision even when bundle hashes don't change, as in this release |
| SRE: §5 runbook | Rewritten: record the target first, the `--to-latest` step after a pinned rollback, and corrected CDN expectations |
| SRE: §6 | Reordered to SRE's sequence. Added the uptime check + alerts (g), the CDN invalidation (h), the dedicated runtime SA (i), and a pre-merge port-80 forwarding-rule check (P0) |
| SecOps §6 review | (a) 0 required reviews, **no bypass actors**, `mktemp`. (d) Strong WIF condition is now the default (repository_id + repository + ref + `event_name=='push'` + exact `job_workflow_ref`), plus a runtime-SA privilege-escalation check. (e) `mktemp`, plus a dry-run check that child/attestation manifests are spared |
| HSTS | Kept at `max-age=31536000; includeSubDomains`. SRE confirmed only apex + www exist. The ramp option is documented in §4 |

Not changed in this round: P-4 (`githubactions.md` still shows `:latest`; not in the round-1 list), P-2 (frontend owner), S-3/S-6 (accepted or info; HSTS is covered in §4).

## 1. What changes

| Gap (2026-12-14 analysis) | Fix | File |
|---|---|---|
| No security headers | HSTS (`max-age=31536000; includeSubDomains`, no preload), CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP `same-origin`. All `always`, so 3xx/4xx get them too | `frontend/security-headers.conf` (new) included from `nginx.conf` |
| `add_header` inheritance trap | The snippet is included at server level **and** in each location that sets its own `add_header` (`= /index.html`, `= /version.txt`, `/assets/`). CI now asserts the headers on each of those paths plus the 404 | `frontend/nginx.conf`, `ci.yml` |
| nginx version exposed | `server_tokens off` → `Server: nginx` | `nginx.conf` |
| `/assets` redirect leaked `http://frontierdeploy.co:8080/assets/` | `absolute_redirect off` (+ `port_in_redirect off`) → `Location: /assets/` | `nginx.conf` |
| No compression | Build stage precompresses `*.js/*.css/*.svg/*.json` with `gzip -9`. nginx `gzip_static on` plus on-the-fly gzip for text types. **`gzip_proxied any`** is needed because Google's front end adds `Via`. JS goes from 157,039 B to 50,324 B at the origin | `Dockerfile`, `nginx.conf` |
| index.html had no Cache-Control; assets sent two | `index.html` (including SPA fallback) and `/version.txt` get `Cache-Control: no-cache`. `/assets/` gets exactly one `public, max-age=31536000, immutable` | `nginx.conf` |
| Floating, EOL base images; root | `node:26.15.1-alpine@sha256:5f34ae84…` (Node 26 Active LTS) and `nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4…` (nginx 1.30.6 stable). Runs as uid 101, port 8080 | `frontend/Dockerfile` |
| Can't prove which build is serving | `ARG GIT_SHA` → `/version.txt` (round 1) | `Dockerfile`, `nginx.conf`, both workflows |
| No PR check | `ci.yml` on `pull_request` to main and `workflow_dispatch`: `npm ci`, build, `npm audit --omit=dev --audit-level=high`, docker build (no push, `scope=ci` cache), then the container smoke test (see §0 S-4). `permissions: contents: read`, `timeout-minutes: 15`. No `paths:` filter, deliberately | `.github/workflows/ci.yml` (new) |
| Actions on major tags / Node 20 | Every action pinned to a verified full commit SHA (table below) | both workflows |
| No timeout / cache / smoke test | `timeout-minutes: 20`. Buildx `type=gha,scope=deploy,mode=min`. Repo vars passed via `env:`. `persist-credentials: false`. OCI labels. New **Record serving revision** and **Smoke test** steps (below) | `build-and-push.yml` |
| `:latest` pushed | **Dropped.** Nothing consumes it, and a mutable tag invites untraceable manual deploys. The stale AR `:latest` is removed in §6(e) | `build-and-push.yml` |
| Dependabot off | `.github/dependabot.yml`: npm (`/frontend`), github-actions (`/`), docker (`/frontend`). Weekly, grouped, 5-day cooldown on all three, Node majors ignored. Alerts and security updates still need §6(b) | `.github/dependabot.yml` (new) |
| Secret files could enter the build context | Hardened `.dockerignore` (round 1, P-3) | `frontend/.dockerignore` |
| README stale | Ports (8080), stack, nginx behaviour, CI/CD, rollback | `README.md` |
| PII in docs | Placeholder in `plans.md` (round 1, P-1) | `plans.md` |

**Pinned actions: S-1 verification** (2026-12-19, GitHub REST API, unauthenticated, via `docker run curlimages/curl`):

| Action | Tag | Pinned SHA | `git/ref/tags/<tag>` | `commits/<sha>` on upstream | Runtime | Result |
|---|---|---|---|---|---|---|
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` | type `commit`, same SHA | found, same SHA | node24 | **VERIFIED** |
| actions/setup-node | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` | type `commit`, same SHA | found, same SHA | node24 | **VERIFIED** |
| google-github-actions/auth | v3.0.0 | `7c6bc770dae815cd3e89ee6cdf493a5fab2cc093` | type `commit`, same SHA | found, same SHA | node24 | **VERIFIED** |
| docker/setup-buildx-action | v4.4.1 | `f87e5991a6d7451dcb8d9637bfbc97413f497069` | type `commit`, same SHA | found, same SHA | node24 | **VERIFIED** |
| docker/build-push-action | v7.4.0 | `c3c9e263c25d99ce0380d002d59b67737d91b0dc` | type `commit`, same SHA | found, same SHA | node24 | **VERIFIED** |

All tags are lightweight (type `commit`), so no dereference was needed. These results match the 2026-12-18 `info/refs` lookup.

### Smoke test (build-and-push.yml)
1. **Before deploy**, it records the revision with the most traffic (`steps.prev.outputs.revision`).
2. After deploy, it pulls the pushed image and reads the hashed `/assets/index-*.js` name and `<title>` from its `index.html`.
3. For https://frontierdeploy.co, and for the run.app URL while ingress is `all`, it retries up to 12 × 10 s. All of these must pass in the **same** attempt:
   - `/version.txt?smoke=<sha7>` returns 200 and the body equals `GITHUB_SHA`.
   - `/?smoke=<sha7>` returns 200, contains the asset and the title, and has a `Content-Security-Policy` header.
   - The asset returns 200.
4. On failure it prints `update-traffic --to-revisions=<recorded revision>=100`, then the `--to-latest` command for after the fix, and exits 1. Traffic has already moved at that point; automatic rollback is deferred (§7).

### CSP chosen
```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none';
base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```
Basis: the built `dist/` has no inline `<script>`/`<style>`, no `eval`, no `style={}` props and no third-party origins. A copy of this policy is pinned in `ci.yml` (`EXPECTED_CSP`); **change both together**. Task 001 (Turnstile) will need `script-src`/`frame-src https://challenges.cloudflare.com`. See `security.md`.

### Not changed (owned elsewhere)
- `package.json` / Vite. There are 4 dev-only advisories, including one critical in vite ≤6.4.5 (P-2). `--omit=dev` is clean. Owner: frontend-engineer.
- The SPA fallback still returns **200** for unknown paths (a frontend 404-page task). Note that `/version.txt` on the *old* image returns `index.html` (200) via this fallback. The smoke test compares the body to the SHA, so that case correctly fails.

## 2. Verification evidence (local)

Environment: Docker 28.5.1 (arm64 Mac). From the host, `api.github.com`, the npm registry and frontierdeploy.co are unreachable or flaky; containers can reach them intermittently.

**Fix round 1 (2026-12-19)**

| Check | Result |
|---|---|
| S-1 | `GET /repos/<r>/git/ref/tags/<tag>` and `GET /repos/<r>/commits/<sha>` for all 5 actions. Three consecutive rounds, all **VERIFIED** (table in §1). The first attempt left 3 unverified because of timeouts; the retries succeeded |
| actionlint 1.7.12 (with shellcheck) | `docker run --rm -v "$PWD:/repo" --workdir /repo rhysd/actionlint:latest`: **exit 0, no findings** |
| Build with SHA | `docker build --build-arg GIT_SHA=0123456789abcdef0123456789abcdef01234567 -t frontier-ai-frontend:hardening frontend`: OK. `nginx -t` OK. Without the build-arg, `version.txt` = `dev` |
| Non-root | `id` → `uid=101(nginx) gid=101(nginx)`. Web root files `root:root 0644` |
| `/version.txt` | 200 `text/plain`, body = the test SHA, `Cache-Control: no-cache`, all 7 security headers |
| `/`, asset, `/assets`, `/assets/` | Same as round 0: all security headers. `/` `no-cache`. Asset gzip + single immutable `Cache-Control`. `/assets` → `301 Location: /assets/`. `/assets/` → 404 with headers |
| CI smoke script (run verbatim) | matching SHA → `Container OK: uid=101; headers + exact CSP on /, /assets/index-C1BaiKg1.js, /assets/ 404, /version.txt; version=0123…4567`. **Negatives:** wrong SHA → `::error::/version.txt is '0123…', want ffff…`; changed `EXPECTED_CSP` → `::error::/: CSP differs from EXPECTED_CSP` |
| Deploy `check()` (extracted, run against localhost) | matching SHA → `OK http://localhost:8080: version 0123456, /assets/index-C1BaiKg1.js, CSP present`. **Negatives:** different SHA (simulates the old revision still serving) → retried, then `::error::… /version.txt is '0123…'`. Pre-hardening prod image (local copy) → retried, then `::error::… /version.txt is '<!doctypehtml>…'` (the SPA fallback is caught) |
| `docker compose config` | valid |

**Round 0 (2026-12-18), still valid:** headless Chrome (Playwright) on `/` and a deep route, including a contact-form submit: **0 CSP violations, 0 console messages, 0 failed requests**. gzip still applies with `Via: 1.1 google`. Compose up worked on 8080 as uid 101. `npm audit --omit=dev`: 0. The CI smoke test against the pre-hardening prod image fails with `container runs as root`.

All test containers were stopped and removed.

## 3. How to deploy

1. Pre-merge checks (§6, P0): fresh `gcloud auth login` in the terminal that will watch the run; record the serving revision; confirm the port-80 forwarding rule.
2. Approval gate: the user approves commit + PR. If an HTTPS push of `.github/workflows/*` is rejected, run `gh auth refresh -h github.com -s workflow`.
3. The PR runs `ci.yml` (its first real run). It must be green.
4. Merge. `build-and-push.yml` records the serving revision, builds `:<sha7>` with `GIT_SHA`, deploys, and smoke-tests. Watch with `gh run watch`.
5. Run SRE's checklist (S6 below), using the corrected expectations in §5.

No GCP change is required for this release. The port is unchanged (8080), and the CI SA's permissions are unchanged: pulling the pushed image is covered by `artifactregistry.writer`, and `run services describe` by its existing Cloud Run role.

## 4. Rollout notes: what changes for users

- **HSTS** (`max-age=31536000; includeSubDomains`) is sticky for a year in every browser that receives it, for apex **and all subdomains**. A rollback does not undo it. SRE confirmed on 2026-12-18 that DNS has only apex + www (both HTTPS), with no MX, wildcard or other common names. **Rule for the future:** any new subdomain must be HTTPS from day one. That includes GoDaddy forwarding/parking or a vendor CNAME.
  - **Ramp option (not taken):** ship `max-age=300`, then `86400` after a clean day, then `31536000` after a clean week. Each step is a one-line change in `security-headers.conf`. Decision: keep 1 year, given the DNS inventory. Revisit if a subdomain is planned. `preload` is still off.
- **CSP / X-Frame-Options**: third-party scripts, fonts, embeds and framing are blocked. Verified fine for the current page. Future additions must update `security-headers.conf` **and** `EXPECTED_CSP` in `ci.yml`.
- **Caching**: `index.html` and `/version.txt` revalidate on every load. Origin assets are `immutable` for 1 year, **but Cloud CDN currently rewrites that to `max-age=3600` at the edge** (SRE S1/S3). This is not a regression.
- **Compression at the edge**: Cloud CDN holds an **uncompressed** cached copy of `index-C1BaiKg1.js` (157,039 B). The bundle hash is unchanged in this release, so the edge keeps serving that identity copy until the entry expires or is invalidated. Then it refetches the gzip variant from the new origin. The optional invalidation is §6(h).
- **Image**: nginx 1.27 → 1.30 (unprivileged), Node 22 → 26 for the build only; the bundle output is byte-identical.

## 5. Rollback

**Before merging:** in an authenticated terminal, record the rollback target. The workflow also records it (step "Record serving revision") and prints the filled-in command if the smoke test fails.

```bash
gcloud auth login
export PROJECT_ID=frontier-ai-deployment-company REGION=asia-south1 SERVICE=frontier-ai-deployment-frontend   # SRE confirmed CLOUD_RUN_SERVICE
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(status.traffic[0].revisionName,status.traffic[0].percent)'
```

**Roll back** (takes effect in about 15–30 s; no rebuild):
```bash
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID \
  --to-revisions=<recorded-revision>=100
```
Console alternative: Cloud Run → service → Revisions → Manage traffic.

**After a rollback, traffic is pinned.** Later `gcloud run deploy` runs create revisions that receive **0%**, and their smoke test will fail because `/version.txt` still shows the old SHA. Once the fix is merged and deployed, restore routing to the newest revision:
```bash
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID --to-latest
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(status.latestReadyRevisionName,status.traffic[0].revisionName,status.traffic[0].percent)'   # ready == traffic[0], 100
```
Also `git revert` the merge on `main` (repo hygiene, and keeps `main` matching what's serving).

**Not undone by rollback:** HSTS in browsers (§4), and edge-cached assets (harmless, the hashes are unchanged).

**Post-deploy verification (corrected expectations):**
```bash
SHA=$(git rev-parse origin/main)                       # the merge commit that was deployed
curl -s "https://frontierdeploy.co/version.txt?v=$RANDOM"; echo "  (expect $SHA)"
for h in frontierdeploy.co www.frontierdeploy.co; do
  curl -sI https://$h/ | grep -iE '^(HTTP|cache-control|strict-transport|content-security|x-frame|x-content-type|referrer-policy|permissions-policy|cross-origin-opener|age)'
done     # expect 200, cache-control: no-cache, all 7 security headers, no `age`
curl -sI https://frontierdeploy.co/assets | grep -i '^location'          # location: /assets/
curl -sI -H 'Accept-Encoding: gzip' https://frontierdeploy.co/assets/index-C1BaiKg1.js \
  | grep -iE '^(HTTP|cache-control|content-encoding|content-length|age)'
#   EXPECTED right after deploy: 200, cache-control "max-age=3600,public,immutable" (edge-rewritten),
#   NO content-encoding, content-length 157039, an `age` header: the stale edge copy. NOT a failure.
#   gzip appears only after that entry expires or §6(h) invalidation is approved and run.
curl -s -o /dev/null -w '%{http_code}\n' https://frontierdeploy.co/assets/nope.js      # 404
curl -sI http://frontierdeploy.co/ | head -3       # expect 301 -> https (see §6 P0 if it times out)
gh run list --workflow build-and-push.yml --limit 3
```
Then open a browser with the cache disabled: no `Refused to …` CSP errors, and the contact form still shows "sent".

## 6. Proposed actions requiring approval (NOT executed)

Each needs its own user approval (CLAUDE.md gate 2). They are listed **in SRE's recommended execution order**; the letters are stable IDs. Every `gcloud` item needs `gcloud auth login` first, because the token on this machine is expired. GitHub items use `gh` as the repo owner. Temp files use `mktemp`.

```bash
export PROJECT_ID=frontier-ai-deployment-company
export PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
export REGION=asia-south1
export GH_REPO=instantaidev/frontieraideploymentco
export SERVICE=frontier-ai-deployment-frontend
export AR_REPO=frontier-ai-deployment-frontend-repo
export SA_EMAIL=github-actions-ci@$PROJECT_ID.iam.gserviceaccount.com
```

| Order | ID | Action | When | gcloud login |
|---|---|---|---|---|
| 1 | (f) | Billing budget + alerts | any time, pre-merge OK | yes |
| 2 | (b) | Dependabot alerts, security updates, secret scanning | any time, pre-merge OK. Don't merge Dependabot PRs until step 5 is done | no |
| 2b | (g) | Uptime checks + alert policies | ideally pre-merge | yes |
| P0 | (P0) | Read-only pre-merge checks: port-80 forwarding rule, serving revision, CDN config | before merge | yes |
| 3 | n/a | **Merge → deploy → §5 verification** | n/a | yes (to watch and roll back) |
| 3b | (h) | CDN invalidation of `/assets/*` (optional) | after deploy is green | yes |
| 4 | (a) | Ruleset on `main` | after merge **and** after `Build and audit` has reported on a PR | no |
| 5 | (d) | WIF strong condition + CI SA / runtime SA audit | after the first green hardened deploy | yes |
| 5b | (i) | Dedicated runtime SA | after (d)'s audit, if the runtime SA is the default compute SA | yes |
| 6 | (c) | Ingress `internal-and-cloud-load-balancing` | after (d), on a quiet day | yes |
| 7 | (e) | AR cleanup policy + delete `:latest` | last, a few days after deploy | yes |
| (if P0 finds it missing) | (j) | Create the HTTP→HTTPS redirect forwarding rule | ASAP, independent of this release | yes |

### (f) Billing budget with alerts (needs Billing Account Costs Manager)
Expected cost is about $18–25/month for the LB, with Cloud Run and AR near $0. Budget: 40 in the billing account's currency. Alerts at 50/90/100% actual and 100% forecast. A budget alerts only; it does not cap spend.
```bash
gcloud services enable billingbudgets.googleapis.com --project $PROJECT_ID
BILLING_ACCOUNT=$(gcloud billing projects describe $PROJECT_ID --format='value(billingAccountName)' | sed 's#billingAccounts/##')
gcloud billing accounts describe $BILLING_ACCOUNT --format='value(currencyCode)'   # use this currency below
gcloud billing budgets create --billing-account=$BILLING_ACCOUNT \
  --display-name="frontierdeploy.co monthly" --budget-amount=40USD \
  --filter-projects=projects/$PROJECT_ID --calendar-period=month \
  --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 \
  --threshold-rule=percent=1.0 --threshold-rule=percent=1.0,basis=forecasted-spend
gcloud billing budgets list --billing-account=$BILLING_ACCOUNT
```

### (b) Dependabot alerts + security updates + secret scanning (GitHub)
```bash
gh api -X PUT repos/$GH_REPO/vulnerability-alerts
gh api -X PUT repos/$GH_REPO/automated-security-fixes
gh api repos/$GH_REPO/vulnerability-alerts -i | head -1      # 204 = enabled
gh api repos/$GH_REPO/automated-security-fixes --jq .enabled
gh api -X PATCH repos/$GH_REPO --input - <<'EOF'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
EOF
```
Every merged Dependabot PR that touches `frontend/` deploys to prod. Hold them until (a) is in place.

### (g) Uptime checks + alerting (Cloud Monitoring)
The checks are HTTPS GET `/` on apex and www, every 5 min, 10 s timeout, from 3 regions. They expect `id="root"` in the body and validate SSL. **Never point them at run.app** (that breaks after (c)). Flags are from current gcloud docs; confirm with `gcloud monitoring uptime create --help` before running.
```bash
for host in frontierdeploy.co www.frontierdeploy.co; do
  gcloud monitoring uptime create "frontierdeploy-${host%%.*}" --project $PROJECT_ID \
    --resource-type=uptime-url --resource-labels=host=$host,project_id=$PROJECT_ID \
    --protocol=https --path=/ --port=443 --period=5 --timeout=10 \
    --regions=asia-pacific,europe,usa-virginia \
    --matcher-type=contains-string --matcher-content='id="root"' \
    --validate-ssl=true
done
gcloud monitoring uptime list-configs --project $PROJECT_ID --format='table(name,displayName)'   # note the check IDs

# Email notification channel
CHANNEL=$(gcloud beta monitoring channels create --project $PROJECT_ID --type=email \
  --display-name="frontierdeploy ops" --channel-labels=email_address=<alert-email> --format='value(name)')
```
Alert policies. One file per policy, created with `gcloud monitoring policies create --policy-from-file=$f --project $PROJECT_ID`; use `gcloud alpha monitoring policies create` if your SDK lacks the GA command. Replace `<CHECK_ID>` and `$CHANNEL`:
```bash
f=$(mktemp); cat > "$f" <<EOF
{ "displayName": "frontierdeploy uptime failing (apex)", "combiner": "OR",
  "conditions": [{ "displayName": "check_passed false in >=2 regions for 5 min",
    "conditionThreshold": {
      "filter": "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.label.check_id=\"<CHECK_ID>\"",
      "aggregations": [{ "alignmentPeriod": "1200s", "perSeriesAligner": "ALIGN_NEXT_OLDER",
                         "crossSeriesReducer": "REDUCE_COUNT_FALSE", "groupByFields": ["resource.label.*"] }],
      "comparison": "COMPARISON_GT", "thresholdValue": 1, "duration": "300s" } }],
  "notificationChannels": ["$CHANNEL"] }
EOF
gcloud monitoring policies create --policy-from-file="$f" --project $PROJECT_ID; rm -f "$f"
```
The same pattern applies to the rest:
- **www uptime:** the same file with the www check id.
- **Cert expiry < 14 days:** `metric.type="monitoring.googleapis.com/uptime_check/time_until_ssl_cert_expires"`, `ALIGN_NEXT_OLDER` 1200s, `COMPARISON_LT`, `thresholdValue: 14`, `duration: "0s"`.
- **LB 5xx > 1% over 10 min:** numerator filter `metric.type="loadbalancing.googleapis.com/https/request_count" AND resource.type="https_lb_rule" AND metric.label.response_code_class=500`, and `denominatorFilter` the same without the class. Both aggregations use `ALIGN_RATE` 60s with `REDUCE_SUM`. `COMPARISON_GT 0.01`, `duration: "600s"`.
- **nginx `[emerg]`:** a `conditionMatchedLog` with filter `resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-frontend" AND textPayload:"[emerg]"`, plus `"alertStrategy": {"notificationRateLimit": {"period": "300s"}}`.

Verify with `gcloud monitoring policies list --project $PROJECT_ID --format='table(displayName,enabled)'`. Uptime checks are free at this volume.

### (P0) Pre-merge checks (read-only)
```bash
# HTTP->HTTPS redirect rule (plans.md step 5). SRE saw :80 time out on 2026-12-18 (maybe the flaky network).
gcloud compute forwarding-rules list --global --project $PROJECT_ID \
  --format='table(name,IPAddress,portRange,target.basename())'
#   expect a rule on the LB IP with portRange 80-80 -> frontier-ai-http-proxy; if absent see (j)
gcloud compute url-maps describe frontier-ai-redirect --global --project $PROJECT_ID --format='yaml(defaultUrlRedirect)'
# Rollback target (§5) and CDN config (for §4/§6(h) expectations)
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(status.traffic[0].revisionName,status.traffic[0].percent)'
gcloud compute backend-services describe frontier-ai-backend --global --project $PROJECT_ID \
  --format='yaml(enableCDN,cdnPolicy)'
```

### (h) Cloud CDN invalidation of `/assets/*` (optional, after a green deploy)
This makes the edge refetch the gzip variant now, instead of waiting for the cached identity copy to expire. It is harmless (hashed names); the only cost is a burst of origin fetches.
```bash
gcloud compute url-maps invalidate-cdn-cache frontier-ai-urlmap --path "/assets/*" --global --async --project $PROJECT_ID
gcloud compute operations list --global --project $PROJECT_ID --filter="operationType~invalidateCache" --limit 3
curl -sI -H 'Accept-Encoding: gzip' https://frontierdeploy.co/assets/index-C1BaiKg1.js | grep -iE '^(content-encoding|age)'   # gzip, no/low age
```

### (a) Ruleset on `main`: PR + green `Build and audit`, for everyone (GitHub)
`required_approving_review_count: 0` and **no `bypass_actors`**: every change, including the admin's, must go through a PR with a green `Build and audit` check. Raise the review count once there is a second maintainer. Apply it only after `Build and audit` has reported on a PR, and confirm the context name in that PR's Checks tab. `15368` is the GitHub Actions app id.
```bash
f=$(mktemp)
cat > "$f" <<'EOF'
{
  "name": "main-protection",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [ { "context": "Build and audit", "integration_id": 15368 } ] } }
  ]
}
EOF
gh api -X POST repos/$GH_REPO/rulesets --input "$f"; rm -f "$f"
gh api repos/$GH_REPO/rulesets --jq '.[] | {id,name,enforcement}'
```
Emergency escape hatch (needs its own approval): `gh api -X PUT repos/$GH_REPO/rulesets/<id> -f enforcement=disabled`.

### (d) WIF: strong provider condition (default) + IAM audit
The current condition (`assertion.repository==…`) lets **any branch, PR or workflow** in the repo mint the deploy SA token. Proposed default: only `build-and-push.yml`, on a push to `main`, in this exact repository (by immutable id).
```bash
# Read-only lookups
REPO_ID=$(gh api repos/$GH_REPO --jq .id)          # immutable numeric id; survives renames, prevents name re-use
echo "$REPO_ID"
gcloud iam workload-identity-pools providers describe github-provider \
  --location=global --workload-identity-pool=github-pool --project $PROJECT_ID \
  --format="yaml(attributeCondition, attributeMapping)"        # save the old condition for rollback

# Change
gcloud iam workload-identity-pools providers update-oidc github-provider \
  --location=global --workload-identity-pool=github-pool --project $PROJECT_ID \
  --attribute-condition="assertion.repository_id=='${REPO_ID}' && assertion.repository=='${GH_REPO}' && assertion.ref=='refs/heads/main' && assertion.event_name=='push' && assertion.job_workflow_ref=='${GH_REPO}/.github/workflows/build-and-push.yml@refs/heads/main'"
```
Effects:
- `ci.yml` never needs GCP, so it is unaffected.
- `workflow_dispatch`, PR runs, other branches and any other workflow file will be refused.
- Test: `gh run rerun <id>` of the **latest** main run only. A rerun keeps `event_name=push`; rerunning an older run would redeploy an older SHA. Confirm the auth step passes.
- Roll back by running `update-oidc` again with the saved condition.

Audit the CI SA, and the **privilege-escalation path through the runtime SA**:
```bash
gcloud projects get-iam-policy $PROJECT_ID --flatten="bindings[].members" \
  --filter="bindings.members:serviceAccount:$SA_EMAIL" --format="table(bindings.role, bindings.condition.title)"
gcloud artifacts repositories get-iam-policy $AR_REPO --location $REGION --project $PROJECT_ID
gcloud run services get-iam-policy $SERVICE --region $REGION --project $PROJECT_ID
gcloud iam service-accounts get-iam-policy $SA_EMAIL --project $PROJECT_ID     # only the WIF principalSet should be here

# Runtime SA: which identity the site runs as, what it can do, and who can actAs it
RUNTIME_SA=$(gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(spec.template.spec.serviceAccountName)')
RUNTIME_SA=${RUNTIME_SA:-$PROJECT_NUMBER-compute@developer.gserviceaccount.com}; echo "runtime SA: $RUNTIME_SA"
gcloud projects get-iam-policy $PROJECT_ID --flatten="bindings[].members" \
  --filter="bindings.members:serviceAccount:$RUNTIME_SA" --format="table(bindings.role)"
gcloud iam service-accounts get-iam-policy "$RUNTIME_SA" --project $PROJECT_ID --format=json \
  | jq '.bindings[]? | select(.role=="roles/iam.serviceAccountUser" or .role=="roles/iam.serviceAccountTokenCreator")'
gcloud projects get-iam-policy $PROJECT_ID --flatten="bindings[].members" \
  --filter="bindings.members:serviceAccount:$SA_EMAIL AND (bindings.role:roles/iam.serviceAccountUser OR bindings.role:roles/iam.serviceAccountTokenCreator)" \
  --format="table(bindings.role)"
```
**Escalation exists** if the runtime SA holds broad roles (`roles/editor`, `roles/owner`, or any admin role; the default compute SA usually has Editor) **and** the CI SA can act as it (SA-level `iam.serviceAccountUser`, or that role at project level). A deploy can then run arbitrary code as Editor. The fix is (i). Expected minimum for the CI SA:
- `roles/artifactregistry.writer` on the repo.
- `roles/run.developer` on the service.
- `roles/iam.serviceAccountUser` on the runtime SA only.

### (i) Dedicated runtime SA with no roles
The site makes no GCP API calls. Stdout logging and pulling the image (done by the Cloud Run service agent) need no roles on the runtime SA.
```bash
gcloud iam service-accounts create frontier-web-runtime --project $PROJECT_ID \
  --display-name="Cloud Run runtime: frontierdeploy.co (no roles)"
RUNTIME_SA=frontier-web-runtime@$PROJECT_ID.iam.gserviceaccount.com
gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --project $PROJECT_ID \
  --member="serviceAccount:$SA_EMAIL" --role=roles/iam.serviceAccountUser
gcloud run services update $SERVICE --region $REGION --project $PROJECT_ID --service-account $RUNTIME_SA
#   ^ creates a new revision with the same image; verify with the §5 checks. Later CI deploys keep this SA.
# Then remove CI's actAs on the default compute SA (only if granted there, per the (d) audit):
gcloud iam service-accounts remove-iam-policy-binding $PROJECT_NUMBER-compute@developer.gserviceaccount.com \
  --project $PROJECT_ID --member="serviceAccount:$SA_EMAIL" --role=roles/iam.serviceAccountUser
```
Rollback: `gcloud run services update … --service-account $PROJECT_NUMBER-compute@developer.gserviceaccount.com`, or shift traffic to the previous revision.

### (c) Ingress: only via the load balancer
This is compatible with the global external ALB and its serverless NEG. `--allow-unauthenticated` must stay. The run.app URL will return 404 publicly. The smoke test then skips run.app automatically, and uptime checks (g) must not target it. The setting persists across CI deploys. Task 001's backend should get the same setting.
```bash
gcloud compute network-endpoint-groups list --project $PROJECT_ID --format="table(name, region, cloudRun.service)"   # NEG -> $SERVICE
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format=json \
  | jq -r '.metadata.annotations["run.googleapis.com/ingress"] // "all"'
gcloud run services update $SERVICE --region $REGION --project $PROJECT_ID --ingress internal-and-cloud-load-balancing
curl -s -o /dev/null -w '%{http_code}\n' https://frontierdeploy.co/      # 200
curl -s -o /dev/null -w '%{http_code}\n' "$(gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID --format='value(status.url)')"   # 404
# Undo: --ingress all
```

### (e) Artifact Registry cleanup policy + stale `:latest`
Keep the 20 newest images, delete untagged versions after 7 days, and delete tagged versions after 90 days. Keep rules win over delete rules. **Run the dry run first.**
```bash
f=$(mktemp)
cat > "$f" <<'EOF'
[
  { "name": "keep-20-most-recent", "action": { "type": "Keep" },
    "mostRecentVersions": { "packageNamePrefixes": ["frontier-ai-frontend"], "keepCount": 20 } },
  { "name": "delete-untagged-after-7d", "action": { "type": "Delete" },
    "condition": { "tagState": "UNTAGGED", "olderThan": "7d" } },
  { "name": "delete-tagged-after-90d", "action": { "type": "Delete" },
    "condition": { "tagState": "TAGGED", "olderThan": "90d" } }
]
EOF
gcloud artifacts repositories set-cleanup-policies $AR_REPO --location $REGION --project $PROJECT_ID --policy="$f" --dry-run
gcloud artifacts repositories list-cleanup-policies $AR_REPO --location $REGION --project $PROJECT_ID
```
**Before switching off the dry run:** `build-push-action` pushes an **image index** whose children are the platform manifest and a provenance **attestation manifest**. Those children appear as **untagged** versions. Check the dry-run entries in Cloud Logging (Logs Explorer, `protoPayload.serviceName="artifactregistry.googleapis.com"`, cleanup dry-run entries). Confirm `delete-untagged-after-7d` does **not** select any digest that is a child of a tagged index, especially the serving image. Get the child digests with `gcloud artifacts docker images describe $REGION-docker.pkg.dev/$PROJECT_ID/$AR_REPO/frontier-ai-frontend:<sha7> --format=json`, or `docker buildx imagetools inspect <image>:<sha7>`. If children would be deleted, drop the untagged rule, or make it apply only to versions older than the keep window, before going live:
```bash
gcloud artifacts repositories set-cleanup-policies $AR_REPO --location $REGION --project $PROJECT_ID --policy="$f" --no-dry-run
rm -f "$f"
gcloud artifacts docker tags delete $REGION-docker.pkg.dev/$PROJECT_ID/$AR_REPO/frontier-ai-frontend:latest --project $PROJECT_ID   # removes the tag only
```

### (j) Create the HTTP→HTTPS redirect (only if P0 shows it is missing)
These are the commands from `plans.md` step 5, unchanged. They create the redirect URL map, the HTTP proxy, and a forwarding rule for port 80 on the existing IP. Run `forwarding-rules list` first; if a port-80 rule exists, do nothing.
```bash
f=$(mktemp); cat > "$f" <<'EOF'
name: frontier-ai-redirect
defaultUrlRedirect:
  httpsRedirect: true
  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT
EOF
gcloud compute url-maps import frontier-ai-redirect --global --source="$f" --project $PROJECT_ID; rm -f "$f"
gcloud compute target-http-proxies create frontier-ai-http-proxy --url-map=frontier-ai-redirect --project $PROJECT_ID
gcloud compute forwarding-rules create frontier-ai-http-fr --global --project $PROJECT_ID \
  --target-http-proxy=frontier-ai-http-proxy --address=frontier-ai-ip --ports=80
curl -sI http://frontierdeploy.co/ | head -3     # 301 -> https
```

## 7. Deferred / follow-ups

- **frontend-engineer**: the vite 8 upgrade (P-2, one critical dev-only advisory; `npm audit fix` for semver/source-map-js now). A real 404 page, then the nginx fallback change. Stale README intro copy. CSP updates for Turnstile (task 001), changed in **both** `security-headers.conf` and `ci.yml`.
- **User decision, P-1 history**: the personal address remains in git history (commit 83c1a68 onward). A scrub needs `git filter-repo` plus a force-push of `main` and re-cloning of every checkout or worktree. Recommend MFA on the account either way.
- **P-4**: `githubactions.md` still shows `:latest` pulls and the old image name. `.claude/agents/devops-engineer.md` is user-owned.
- **Automatic rollback / canary**: `--no-traffic --tag` then promote. This conflicts with (c), so a decision is needed.
- **Brotli**, a **CSP `report-to`** endpoint, **HSTS preload**, an **image vulnerability scan** in CI (secops), and an optional **CORP `same-origin`** (S-6).
- **CLAUDE.md "Known facts"** is outdated (README ports, PR check). For the user or orchestrator to update.
- **nginx Dependabot bumps**: prefer even (stable) minors.

## SRE review (pre-release)

Author: sre-engineer, 2026-12-18. Phase: pre-release review. **Nothing is deployed.**
Only read-only commands were run: `curl`, `dig`, `nc`, `gh variable list`, `gh run list`, `git diff`. No gcloud, because auth is expired. The host network to the LB IP was flaky: about half of the HTTPS attempts timed out, so I retried them and some also ran from `docker run curlimages/curl`.

### S1. Production baseline (live, 2026-12-18 ~12:10–12:25 UTC)

| Check | Command | Observed |
|---|---|---|
| Repo vars | `gh variable list` | `CLOUD_RUN_SERVICE=frontier-ai-deployment-frontend`, `AR_REPOSITORY=frontier-ai-deployment-frontend-repo`, project `frontier-ai-deployment-company`, region `asia-south1`. Matches §5/§6 |
| Last deploys | `gh run list --limit 3` | 3× `success`, durations 1m03s / 1m20s / 1m16s; last one 2026-09-18 ("Rebuild landing page…") |
| Apex `/` | `curl -sI https://frontierdeploy.co/` | `200`, `server: Google Frontend`, `via: 1.1 google`, `x-cloud-trace-context` present, **no `age`** (HTML is not edge-cached), no `cache-control`, no HSTS/CSP, `last-modified: Fri, 18 Sep 2026 13:30:35 GMT` |
| Live bundle | `curl -s https://frontierdeploy.co/ \| grep -oE '/assets/index-…'` | `/assets/index-C1BaiKg1.js`, `/assets/index-icuUWZFI.css`. **Same hashes as the hardened build in §2** |
| Live asset | `curl -sI -H 'Accept-Encoding: gzip' …/assets/index-C1BaiKg1.js` | `200`, `content-length: 157039` (identity, not gzip), **`age: 17943`**, `cache-control: max-age=3600,public,immutable`, no `vary`. This is an edge (Cloud CDN) cache hit, and the edge rewrites the origin's max-age to 3600 |
| www | `curl -sI https://www.frontierdeploy.co/` | `200`, same etag as apex (cert covers www) |
| `/assets` redirect | `curl -sI https://frontierdeploy.co/assets` | `location: http://frontierdeploy.co:8080/assets/`, which confirms the leak this change fixes |
| **HTTP :80** | `curl -sI http://frontierdeploy.co/` and `http://www…`, host and container, ~15 attempts; `nc -vz 136.69.95.22 80` | **Timed out every time**, while port 80 to example.com/google.com worked. Port 443 was intermittent (one `nc` to 443 also timed out), so this is not conclusive. The HTTP→HTTPS forwarding rule from plans.md step 5 **may not exist**. Confirm with `gcloud compute forwarding-rules list --global` |
| DNS | `dig` on apex, www, mail, email, webmail, smtp, ftp, blog, app, api, staging, dev, shop, status, docs, cpanel, autodiscover, a random name; MX, CAA | Only apex (A `136.69.95.22`) and `www` (CNAME → apex) exist. No MX, no wildcard, no CAA. NS is GoDaddy (`ns5x.domaincontrol.com`) |

### S2. Deploy smoke test (`build-and-push.yml` → "Smoke test"): will it pass on the first deploy?

**Yes, it is expected to pass. On this deploy the CSP header is the only signal that tells the new revision apart from the old one.**

- **Asset/title check does not discriminate this time.** The build reproduces the live hashes (`index-C1BaiKg1.js`) and the same `<title>`, so the old revision would pass that part too. The step that proves the new revision is serving is `grep '^content-security-policy:'`, because the old revision sends no CSP. That check is deterministic, so a false pass is not possible on this deploy. **In future**, any deploy that leaves the bundle unchanged (nginx/Dockerfile-only, like this one) would get no revision proof from the asset check. Recommended follow-up: bake the commit SHA into the image (e.g. `ARG GIT_SHA` → `/version.txt` or `<meta name="build">`) and assert it in the smoke test.
- **Edge cache vs HTML.** HTML is not cached at the edge today (no `age`, trace header present = origin hit). It stays uncached with `no-cache`, and `?smoke=<sha>` busts any cache key anyway. **No stale-HTML flake expected.**
- **Edge cache vs asset.** The smoke test only asserts `200` on the asset, never gzip, so the stale identity copy in the edge cache (S1) cannot fail it. For future deploys with a new hash: the test fetches the asset only after it sees the new HTML, so the edge misses and the request goes to the new revision.
- **Via / Google Frontend.** Handled. `gzip_proxied any` is set, and the smoke test does not depend on `Server` or `Via`. At the edge `Server` will remain `Google Frontend`, not `nginx`.
- **www as a CNAME to apex.** Same LB IP and cert. The smoke test does not cover www; the manual checklist (S6) does.
- **Ingress `all`.** The run.app check runs and the domain check runs: two checks, ~2 min retry budget each (12 × ≤15 s curl + 10 s sleep, worst case ~5 min). The job has `timeout-minutes: 20` and previous total runs were ~1m20s. Adequate.
- **False-fail risks (low, worth fixing in a later PR):**
  1. If the HTML matches but CSP is missing, `check()` returns 1 **immediately, without retrying**. One stale or old-revision response would fail the job, even though the retry loop exists for exactly that window. Fix: make CSP part of the retry condition.
  2. The asset fetch is also single-shot. Fix: retry it inside the loop as well.
  3. Cosmetic: `curl -w '%{http_code}' … || echo 000` logs `000000` on connection errors.
- **On failure, prod stays on the new revision.** Confirmed: `gcloud run deploy` has already moved 100% of traffic. The printed rollback is syntactically correct, but `<previous-revision>` is a placeholder and the printed `${revision}` is the *new* revision. That makes it easy to "roll back" to the broken revision at 3 a.m. Recommended: capture `status.traffic[0].revisionName` in a step **before** `gcloud run deploy`, then print the literal command.

### S3. User-facing behaviour risks

| Item | Assessment |
|---|---|
| HSTS `max-age=31536000; includeSubDomains` | **Safe today.** DNS has only apex + www, both served over HTTPS by the LB, with no MX, no wildcard, and no other common names (S1). Risk is in the future: any later HTTP-only subdomain (GoDaddy forwarding/parking, a vendor CNAME) would be unreachable for a year for anyone who visited the apex. **Sticky and not reversible by rollback** (see S4). Optional, conservative: ship `max-age=86400` first and raise to 1y after a week clean. Not a blocker. If port 80 really has no listener (S1), HSTS is a net improvement: returning visitors never try `http://` |
| `index.html` `no-cache` vs CDN | HTML is not edge-cached today and stays that way. Browsers: the current index has no `Cache-Control`, only `Last-Modified` from 3 months ago, so some returning visitors heuristically hold the **old** HTML (no CSP) for days. That is harmless because the asset names are unchanged. Test with the browser cache disabled |
| Asset `Cache-Control` at the edge | The edge rewrites `max-age` to **3600** (observed), consistent with Cloud CDN `CACHE_ALL_STATIC` and the default client TTL. The origin's 1-year `immutable` **will not reach clients** until the CDN policy changes. Not a regression; just don't treat it as a failed check. Confirm with `gcloud compute backend-services describe frontier-ai-backend --global --format='yaml(enableCDN,cdnPolicy)'` |
| gzip via LB | Works at the origin (§2). **At the edge, `index-C1BaiKg1.js` keeps being served from the existing identity cache entry (157,039 B, `age` up to the CDN max TTL)** until that entry expires or is invalidated. §5's "expect gzip" check will therefore show identity right after deploy. That is a false alarm, not a defect. Optional, needs approval: `gcloud compute url-maps invalidate-cdn-cache frontier-ai-urlmap --path "/assets/*" --global --async` |
| Non-root nginx on Cloud Run | Low risk. The unprivileged image keeps pid/temp files in `/tmp`, which is writable (in-memory) on Cloud Run gen1 and gen2. It listens on 8080, which matches the default port and TCP startup probe, so no service flags change. Verified locally with `nginx -t` and uid 101 (§2). If the revision fails to start, `gcloud run deploy` fails **before** traffic moves and prod stays on the old revision. That is the safe failure mode |
| nginx 1.27→1.30, node 22→26 | Node is build-only, and the output is byte-identical (same hashes). nginx: stable branch, config tested. Low risk |
| CSP / XFO | Browser-verified with 0 violations (§2). Low risk for the current page |

### S4. Rollback

**Procedure.** Corrects §5. Run it in a terminal that is already authenticated, because `gcloud` auth is expired on this machine and re-login is the slowest step.

```bash
gcloud auth login                     # do this BEFORE merging, not during the incident
export PROJECT_ID=frontier-ai-deployment-company REGION=asia-south1 SERVICE=frontier-ai-deployment-frontend
# Record the current serving revision BEFORE merge = the rollback target:
gcloud run services describe $SERVICE --region $REGION --project $PROJECT_ID \
  --format='value(status.traffic[0].revisionName,status.traffic[0].percent)'
# Rollback (~15–30 s to take effect):
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT_ID \
  --to-revisions=<recorded-revision>=100
```
Console alternative, no CLI auth: Cloud Run → service → Revisions → Manage traffic.

**Correction to §5.** After `update-traffic --to-revisions=X=100`, traffic is **pinned** to X. Subsequent `gcloud run deploy` runs create new revisions that get **0%** traffic; gcloud reports "serving 0 percent of traffic". So the next push does **not** silently re-route users to the hardened image. Instead the next deploy's smoke test will fail (CSP/asset not served) until someone runs `gcloud run services update-traffic $SERVICE … --to-latest` after the fix lands. Reverting the merge is still recommended for repo hygiene, but the runbook must include the `--to-latest` step.

**Time to restore.** Detection comes from the smoke test (~2–5 min after deploy starts). Rollback is ~30 s once authenticated. Expected TTR is **≤5 min** if someone is watching the run with a live gcloud session, and unbounded otherwise. There is no uptime alerting yet (S6).

**Not reversible by a revision switch:**
- **HSTS** stays in every browser that received it for up to 1 year, for apex + all subdomains. The only remedy is to keep serving HTTPS, or to send `max-age=0` over HTTPS, which clears it only for browsers that come back.
- Edge-cached asset objects. These are unchanged hashes, so they are harmless in both directions.
- Browser-cached `immutable` assets. The hashes are unchanged, so these are harmless too.

### S5. Ordering of the §6 actions

| Order | Action | When | Why |
|---|---|---|---|
| 1 | (f) budget | Any time, can go before merge | Zero user impact |
| 2 | (b) Dependabot alerts + secret scanning | Any time, can go before merge | Settings only. Version-update PRs start the first Monday **after** merge, and up to 3 grouped PRs may arrive. **Don't merge any of them until steps 3–4 are done**: every merged `frontend/` PR deploys to prod |
| (2b) | Uptime check + alert (S6) | Ideally **before** merge | Gives a baseline and pages on regressions the smoke test can't see |
| 3 | **Merge this branch → deploy → S6 checklist** | n/a | n/a |
| 4 | (a) ruleset | **After** merge, and after a `Build and audit` check run has completed (it runs on this PR) | Requiring a check that hasn't reported yet blocks every PR. Confirm the exact context name in the PR's checks tab first |
| 5 | (d) WIF → `refs/heads/main` | After the first hardened deploy is green | Then any auth failure is clearly attributable to the change. `build-and-push.yml` has **no `workflow_dispatch`**, so test with `gh run rerun <id>` of the **latest** main run only. Rerunning an older run redeploys an older SHA |
| 6 | (c) ingress `internal-and-cloud-load-balancing` | After (5), on a quiet day | Run the NEG pre-check first. Make sure no uptime check targets run.app. The smoke test then skips run.app automatically. Undo with `--ingress all` |
| 7 | (e) AR cleanup + delete `:latest` | Last, ≥ a few days after deploy | Dry run first. Keep-20 protects the rollback target |

### S6. Post-deploy verification checklist (run after merge)

```bash
gh run list --workflow build-and-push.yml --limit 3        # newest: completed success; record duration
gh run view <id> --log | grep -E '^.*(OK https|Expecting asset|notice)'   # "OK https://…run.app" and "OK https://frontierdeploy.co"
gcloud run services describe frontier-ai-deployment-frontend --region asia-south1 \
  --project frontier-ai-deployment-company \
  --format='value(status.latestReadyRevisionName,status.traffic[0].revisionName,status.traffic[0].percent,spec.template.spec.containers[0].image)'
#   expect: ready == traffic[0] revision, 100, image ends with :<sha7 of merge commit>
for h in frontierdeploy.co www.frontierdeploy.co; do curl -sI https://$h/ | grep -iE '^(HTTP|cache-control|strict-transport|content-security|x-frame|x-content-type|referrer-policy|permissions-policy|cross-origin-opener|age)'; done
#   expect: HTTP/2 200, cache-control: no-cache, all 7 security headers, NO age header
curl -sI https://frontierdeploy.co/assets | grep -i '^location'          # location: /assets/
curl -sI https://frontierdeploy.co/assets/index-C1BaiKg1.js | grep -iE '^(HTTP|cache-control|content-encoding|age)'
#   expect: 200, cache-control max-age=3600,public,immutable (edge-capped). content-encoding gzip only after
#   the stale edge entry expires or is invalidated (see S3); identity + age header right after deploy is EXPECTED
curl -s -o /dev/null -w '%{http_code}\n' https://frontierdeploy.co/assets/nope.js   # 404
curl -sI http://frontierdeploy.co/ | head -3                             # expect 301 -> https; if timeout, see S1 (port 80)
```
Then a browser with the cache disabled: the page renders, there are no `Refused to …` CSP console errors, and the contact form still shows "sent". Record the run duration and the time from merge to the first green smoke line.

**Missing monitoring.** There is no uptime check, no alerting, and no SLO. Minimal follow-up proposal, **not executed, needs approval**:
- **Uptime checks:** HTTPS GET `/` on `frontierdeploy.co` and `www.frontierdeploy.co`. Every 5 min, timeout 10 s, from 3 regions (asia-pacific, europe, usa). Expect 200 and the body to contain `id="root"`. Enable SSL cert-expiry validation. Don't target run.app (S5 step 6).
  `gcloud monitoring uptime create frontierdeploy-apex --resource-type=uptime-url --resource-labels=host=frontierdeploy.co,project_id=frontier-ai-deployment-company --protocol=https --path=/ --period=5 --timeout=10 --matcher-content='id="root"' --matcher-type=contains-string --validate-ssl=true` (confirm flags with `--help`; repeat for www)
- **Alert policies** to an email channel:
  - Uptime check failing from ≥2 regions for 5 min.
  - SSL cert expires in < 14 days (`uptime_check/time_until_ssl_cert_expires`).
  - LB 5xx ratio > 1% over 10 min (`loadbalancing.googleapis.com/https/request_count`, `response_code_class=500`).
  - Log-based: `resource.type="cloud_run_revision" AND resource.labels.service_name="frontier-ai-deployment-frontend" AND textPayload:"[emerg]"` (nginx failed to start or load config).
- **SLOs** for a static marketing site: availability 99.5% over 28 days (LB non-5xx / total), and `/` latency p95 < 800 ms at the LB. Lighthouse budget: LCP < 2.5 s, CLS < 0.1, total JS ≤ 60 KB gz (currently 50 KB).
- **Cost:** keep min-instances 0 and max-instances 3 (cold start for nginx is sub-second). Budget per (f).
- **Separate follow-up:** confirm and, if missing, create the port-80 redirect forwarding rule (plans.md step 5).

### S7. Verdict: **READY WITH CONDITIONS**

Conditions, all before merge:
1. Fix the rollback runbook (§5, and the smoke step's printed hint if devops agrees). Traffic pinning means the next deploy gets 0% and needs `update-traffic --to-latest`. Prefer printing the actual previous revision, captured before deploy.
2. A person with a **fresh `gcloud auth login`** watches the merge run, and records the current serving revision (S4) beforehand.
3. Adjust the expectations in §5: right after deploy, `index-C1BaiKg1.js` at the edge will be identity, not gzip, with `max-age=3600`. That is not a failure (or approve the optional CDN invalidation).

Strongly recommended but not blocking: CSP and asset checks inside the retry loop; a build-SHA marker for revision proof; uptime check + alert before or right after merge; confirm the port-80 forwarding rule; consider a short initial HSTS max-age.
