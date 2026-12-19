# 002 — Production hardening: SecOps diff review

Track: Ops. Reviewer: secops-engineer, 2026-12-18. Scope: `git diff main` on branch
`ops/production-hardening` (uncommitted), plus the untracked `.github/dependabot.yml`,
`.github/workflows/ci.yml`, `frontend/security-headers.conf` and `docs/`. Also reviewed:
the proposed GCP/GitHub actions in `release.md` §6. Only read-only commands were run,
plus one throwaway local container (`frontier-ai-frontend:hardening`, since removed)
used to probe header coverage.

**Verdict: PASS WITH FINDINGS.** Nothing introduced by this change is critical or high.
One condition must be met before merge: confirm the action SHAs (S-1) from a machine
with network access. All the other findings can be handled as follow-ups.

## What was verified

| Check | Result |
|---|---|
| Security headers on every response path | Probed `/`, `/index.html`, the SPA fallback `/nope/x`, `/assets` (301), `/assets/` (404), an asset, `/favicon.svg`, `/50x.html`, `POST /` (405), a malformed request (400, duplicate Host), and a 20 KB URI (414). HSTS, CSP, X-Frame-Options, COOP and Permissions-Policy were present on all of them, nosniff and Referrer-Policy on the ones checked. Each location that calls `add_header` re-includes the snippet (`nginx.conf:39,45`). `location /` has no `add_header`, so it inherits from the server level |
| HSTS | `max-age=31536000; includeSubDomains`, no `preload` (`security-headers.conf:13`) |
| COOP / Permissions-Policy | `same-origin`, and a deny-list of powerful features (`security-headers.conf:18-19`) |
| CSP | `script-src 'self'`, no `unsafe-inline` or `unsafe-eval`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`. Same-origin `connect-src 'self'` already covers a future `/api/enquiries` call routed by the LB |
| Version leak | `Server: nginx` with no version, including on the 400 error path |
| Non-root | Image `Config.User` = `101`. Web root files are `root:root 0644`, so the nginx user cannot modify them |
| Base image digests | The pinned digests match the local `node:26.15.1-alpine` (= `lts-alpine`) and `nginxinc/nginx-unprivileged:1.30-alpine` (= `stable-alpine`) tags. Index digests are used, so the images are multi-arch |
| Image contents | `/usr/share/nginx/html` holds only `index.html`, `favicon.svg(.gz)`, `50x.html` and the hashed assets with their `.gz` files. No `.env*`, `.npmrc` or `.map` files anywhere in the image |
| gzip_static | Correct. The `.gz` files are made with `gzip -k`, so the originals stay and identity clients still work. `gzip_vary on` is set |
| Untrusted input in `run:` | No `${{ github.event.* }}` (or any `${{ }}`) appears in any `run:` block in either workflow. Repo vars go through `env:`. The only event field used is `github.event.pull_request.number`, and only in the `concurrency.group` key (`ci.yml:15`), which is not a script context |
| ci.yml trigger / permissions | `pull_request` (not `_target`), and the workflow-level `permissions: contents: read`. No `id-token`, no secrets. Fork PRs get a read-only token |
| build-and-push permissions | `contents: read` + `id-token: write` for the single deploy job (WIF needs it) |
| persist-credentials | `false` on both checkouts (`ci.yml:30`, `build-and-push.yml:38`) |
| WIF credentials file | The `auth` action writes its credentials file outside `./frontend`, so it cannot get into the Docker build context |
| Smoke tests | They only print repo vars (service, region and project id, which are not secrets) and the run.app URL. The old "Report deployed revision" step already printed that URL publicly. Nothing secret is echoed. `docker logs web` in ci.yml only prints nginx access/error logs from a local container |
| `:latest` removal | No pipeline consumer. Cloud Run deploys the SHA tag and pins digests. `docker-compose.yml:6` `frontier-ai-frontend:latest` is a **local** build tag, not the AR image, so it is unaffected. The only references are in docs (P-4) |
| npm audit | `npm audit --omit=dev`: **0**. Full `npm audit`: 4 advisories (see P-2) |
| Secrets scan | Grepped the worktree (excluding node_modules/.git) for cloud/API key, token and private-key patterns: no matches |
| Personal gcloud email | **Absent** from the diff, the untracked files and README. It is **present** (pre-existing) in the tracked `plans.md:29`. See P-1 |
| Action SHAs | **Could not be verified independently.** `api.github.com` and `github.com` timed out both from the host and from containers (`curlimages/curl`, `alpine/git`). See S-1 |

## Findings introduced by this change

### S-1 — Medium — Action SHAs not independently verified (pre-merge condition)
- **Where:** `.github/workflows/build-and-push.yml:36,42,56,64`, `.github/workflows/ci.yml:28,33,51,54`
- **Impact:** SHA pinning is only as good as the SHA. A commit that exists only in a fork
  is still reachable through the parent repo's SHA (the "imposter commit" problem). A typo
  or a wrong lookup would run code nobody reviewed, in a job that holds a WIF token able to
  deploy to production. devops says it took the SHAs from each repo's `info/refs` (lightweight
  tags), and that method is sound. This review could not reproduce it.
- **Fix:** before merging, run this on a networked machine for each of the five actions:
  `gh api repos/<owner>/<action>/git/ref/tags/<tag> --jq '.object.sha,.object.type'`. Expect
  the pinned SHA with `type: commit`. If the type is `tag`, dereference it with
  `gh api repos/<owner>/<action>/git/tags/<sha> --jq .object.sha`. Also confirm the commit is
  on the upstream repo: `gh api repos/<owner>/<action>/commits/<sha> --jq .sha` should succeed.
- **Owner:** devops-engineer (or SRE pre-merge check).

### S-2 — Low — GHA build cache: shared scope, and `mode=max` exports build-stage layers
- **Where:** `build-and-push.yml:73-74`, `ci.yml:61-62`
- **Impact:** both workflows use the default buildx gha scope (`buildkit`). GitHub isolates
  caches by ref, so PR runs (scope `refs/pull/N/merge`) cannot poison the cache that `main`
  reads, and a fork cannot reach the deploy job's cache. That holds today. Two weaker points
  remain. (1) `ci.yml` `workflow_dispatch` on `main` writes to the same scope the deploy
  job restores from, so the deploy-of-record image is built from layers made by another
  workflow. (2) `mode=max` exports every build-stage layer, including the `COPY . .` layer
  of the full build context, into the Actions cache. Combined with P-3, a stray secret file
  in `frontend/` would persist there.
- **Fix:** give each workflow its own scope (`type=gha,scope=deploy` / `scope=ci`). In the
  deploy job, use `mode=min`, or drop `cache-to` there entirely and keep the cache only in CI.
  Fix P-3 at the same time.
- **Owner:** devops-engineer.

### S-3 — Low — HSTS `includeSubDomains` is irreversible for a year; subdomains not inventoried
- **Where:** `frontend/security-headers.conf:13`
- **Impact:** once a browser has seen the header, any HTTP-only subdomain (GoDaddy
  forwarding, `mail.`/`email.` web pages, a future staging host) stops working in that browser
  for up to a year. A rollback does not undo it. This is an availability risk, not a
  confidentiality one. `release.md` §4 already says so.
- **Fix:** before merge, list the DNS records at GoDaddy and confirm every web-facing
  subdomain is HTTPS (or not web-facing). Option: ship `max-age=86400` first, then raise it
  to a year after a week without problems.
- **Owner:** sre-engineer (pre-merge check), devops-engineer (if the value changes).

### S-4 — Low — CI smoke test only checks headers on `/` and omits COOP / X-Content-Type
- **Where:** `ci.yml:74-78`
- **Impact:** the add_header inheritance trap is the classic way these headers get lost, and
  it would show up on `/assets/*` or a new location, not on `/`. The test would not catch a
  future location that sets `add_header` without the include. `cross-origin-opener-policy`
  is not in the list either.
- **Fix:** run the same header loop against `${asset}` and `/assets/` (the 404), and add
  `cross-origin-opener-policy` to the list. Optionally assert the exact CSP string so a
  weakening (e.g. `unsafe-inline`) fails CI.
- **Owner:** devops-engineer.

### S-5 — Low — Dependabot: no cooldown on the docker ecosystem
- **Where:** `.github/dependabot.yml:43-59`
- **Impact:** npm and actions updates wait 5 days. Base-image bumps are proposed as soon as
  they are published. The risk is small (official images, and a human reviews each PR), but
  the policy is inconsistent.
- **Fix:** add `cooldown: { default-days: 5 }` to the docker block. When reviewing nginx
  bumps, prefer even (stable) minor versions, as `release.md` notes.
- **Owner:** devops-engineer.

### S-6 — Info
- `/assets/*.js.gz` and `/favicon.svg.gz` can be fetched directly and are served as
  `application/octet-stream` with nosniff. This is harmless, and the same bytes are public
  anyway. `/50x.html` (the stock nginx page) is also reachable. No action needed.
- No `Cross-Origin-Resource-Policy`. Optional: `same-origin` would work for the current
  build, because all subresources are same-origin and crawlers are unaffected.
- The deploy job does not run `npm audit` or the CI smoke test itself. It relies on the
  §6(a) ruleset making `Build and audit` required. Until (a) is applied, a direct push to
  `main` deploys without any check.

## Proposed actions (release.md §6): review

**(a) Ruleset — Medium (design).** The JSON is valid. `actor_id 5` / `RepositoryRole` is the
Admin role, `15368` is GitHub Actions, and `~DEFAULT_BRANCH` is correct. However, with a single
maintainer, an admin bypass with `bypass_mode: pull_request` gets used on **every** merge.
That bypass skips the required review **and the required status check**, so a PR with a red
`Build and audit` can still be merged and auto-deployed with production credentials. The
review requirement adds nothing, and it weakens the CI gate.
*Fix:* set `required_approving_review_count: 0` and remove `bypass_actors`. PRs and the
green `Build and audit` check then apply to everyone, including the admin, and no bypass
is needed. Reintroduce the review count once there is a second reviewer. Also write the
JSON with `mktemp` instead of a fixed `/tmp/main-ruleset.json` path (minor, but it avoids
a predictable path in a shared temp directory). Owner: devops-engineer.

**(b) Dependabot alerts / security updates / secret scanning + push protection — OK.**
The endpoints and payloads are correct. Strongly recommended, especially push protection.

**(c) Ingress `internal-and-cloud-load-balancing` — OK, recommended.** Correct for a
global external ALB with a serverless NEG. `--allow-unauthenticated` must stay. The undo
path is correct, and `gcloud run deploy` keeps the ingress setting. For task 001, apply the
**same ingress setting to the new backend service** behind `/api/*`, so that the bot
protection and rate limiting at the LB cannot be bypassed through its run.app URL.

**(d) WIF condition — Medium (pre-existing exposure). The proposal is correct but should
go further.** Today, any branch's workflow that has `id-token: write` can mint the deploy SA
token. That requires write access, so the exposure is limited to the single maintainer and
any future collaborators or compromised tokens. The minimum (`repository` + `ref == main`)
still lets **any** workflow file on `main` mint the token. That includes `ci.yml` (via
`workflow_dispatch`) if someone ever adds `id-token: write` to it, and any future workflow.
*Fix:* make the "stronger" condition the default rather than optional, and add the event:
`assertion.repository_id=='<ID>' && assertion.ref=='refs/heads/main' && assertion.event_name=='push' && assertion.job_workflow_ref.startsWith('instantaidev/frontieraideploymentco/.github/workflows/build-and-push.yml@refs/heads/main')`.
Test it with a re-run of the latest main run, as described. The IAM audit commands are all
read-only and correct. Pay particular attention to this case: if the Cloud Run runtime SA is
the default compute SA (which usually has project Editor) and the CI SA has `actAs` on it,
the CI SA can effectively run code as Editor. That is a privilege-escalation path. The
proposed dedicated runtime SA with no roles is the right fix. Owner: devops-engineer
(execute), secops (re-review the audit output).
*[Update 2026-12-19, pre-merge P0, see release.md §0b; added by devops.]* In this project
the default compute SA does **not** have Editor. It has project-level `roles/logging.logWriter`
and `roles/storage.objectViewer`, and the CI SA has `iam.serviceAccountUser` on it. The
escalation path is still real: code deployed from any branch can read every object in the
project, including the `frontier-ai-deployment-company-tfstate` Terraform state bucket.
DevOps rates it HIGH. release.md §6 now runs (i) and (d) immediately after the first green deploy.

**(e) AR cleanup — Low.** Keep rules take precedence over delete rules, keep-20 protects
the serving and rollback images, and the dry run comes first. All correct. One thing to
check: `build-push-action` pushes an image **index** with a provenance attestation
manifest. The child manifests are untagged versions. In the dry-run audit logs, confirm
that `delete-untagged-after-7d` does not select children of tagged indexes. If it does, the
serving image could be left with missing platform manifests. Deleting the `:latest` tag
only removes the tag, not the image, so it is safe. Use `mktemp` for the policy file.
Owner: devops-engineer.

**(f) Budget — OK.** It only alerts and does not cap spend, as stated. Make sure
`--budget-amount` uses the billing account's currency, as the step itself already says.

No proposed command is dangerous as written. None of them grants roles, widens ingress or
deletes serving images. Each still needs its own approval at gate 2.

## CSP changes Turnstile will need (task 001)

When Cloudflare Turnstile is added to the contact form:
- `script-src 'self' https://challenges.cloudflare.com`. Load `api.js` explicitly. Do not
  add `'unsafe-inline'`. If an inline bootstrap is ever needed, use a nonce or hash (nginx
  cannot add nonces to static HTML, so keep all script external).
- `frame-src https://challenges.cloudflare.com` (the widget runs in an iframe. Today
  `default-src 'self'` covers frames, so without this the widget is blocked).
- `connect-src 'self'` stays as it is for the same-origin `/api/enquiries` POST. The widget's
  own traffic runs inside its iframe, under Cloudflare's CSP. After integration, verify in a
  browser (`securitypolicyviolation` listener, as devops did) and add
  `https://challenges.cloudflare.com` to `connect-src` only if the browser reports a violation.
- `form-action 'self'` is fine if the form posts same-origin.
- COOP `same-origin` is compatible (Turnstile uses no popups). Permissions-Policy does not
  list any feature Turnstile needs. Still check the console for Permissions-Policy warnings
  from the iframe.
- The backend's JSON responses come from a different Cloud Run service, so they do **not**
  get these nginx headers. The backend must set at least `X-Content-Type-Options: nosniff`,
  `Cache-Control: no-store` and a restrictive CSP of its own (`default-src 'none'; frame-ancestors 'none'`).
- Update the CI smoke test (S-4) to assert the new CSP string.

## Pre-existing findings (not introduced by this change)

### P-1 — Medium — Personal email address in a tracked file in a public repo
- **Where:** `plans.md:29` (tracked since commit 83c1a68). The address is not reproduced here.
- **Impact:** it exposes PII and the GCP admin identity to anyone, which helps targeted
  phishing and credential stuffing against the account that owns the project. This diff
  does **not** copy the address anywhere. It does add a pointer to `plans.md` in
  `README.md` (the "See `plans.md`" line), which makes the file easier to find.
- **Fix:** replace it with a placeholder (e.g. `<your-gcloud-account>`) in a normal commit.
  Removing it from history (filter-repo plus a force-push) is the user's decision. It is
  probably not worth it if the address is already public elsewhere, but enable MFA on that
  account either way.
- **Owner:** orchestrator/user (doc owner). Requires gate-2 approval to commit.

### P-2 — Medium (dev-only) — vite 5 / esbuild advisories, one critical
- **Where:** `frontend/package.json` devDependencies (`vite ^5.4.11`). Full `npm audit`
  reports 4 advisories. **critical**: vite ≤6.4.5 (path traversal, `server.fs.deny`
  bypasses, cross-origin script execution, network-exposed dev server RCE, launch-editor).
  **high**: source-map-js. **moderate**: esbuild, semver. `--omit=dev` is clean. None of
  them ships in the image.
- **Impact:** applies to developers running `npm run dev`. `vite.config.js` does not set
  `server.host`, so the dev server binds to localhost only, which limits remote
  exploitation. A malicious website open in the developer's browser can still attack
  the dev server (the esbuild/vite cross-origin advisories).
- **Fix:** `npm audit fix` for semver/source-map-js now. Upgrade to vite 8 and
  `@vitejs/plugin-react` (a breaking change) as a separate task. Until then, never run
  the dev server with `--host`.
- **Owner:** frontend-engineer.

### P-3 — Low — `.dockerignore` misses common secret files
- **Where:** `frontend/.dockerignore` (lists only `.env` and `.env.local`)
- **Impact:** `.env.production`, `.env.*.local`, `.npmrc` (registry tokens), `*.pem` and
  similar files would be copied into the build stage. Vite inlines `VITE_*` variables from
  `.env.production` into the public bundle. S-2's `mode=max` cache would also persist the
  files themselves.
- **Fix:** add `.env*`, `!.env.example`, `.npmrc`, `*.pem`, `*.key`, `coverage`, `.vscode`.
- **Owner:** devops-engineer.

### P-4 — Low — Stale docs still describe `:latest`
- **Where:** `githubactions.md:178,204` (which also uses an old image name, `frontend`), and
  `.claude/agents/devops-engineer.md:13`.
- **Impact:** after this change, someone following the docs could run `docker pull …:latest`,
  or a manual deploy, and get a stale image. That is the drift the change is meant to prevent.
- **Fix:** update `githubactions.md` to use SHA tags. The agent file is owned by the user
  (agents don't edit their own config).
- **Owner:** devops-engineer (githubactions.md), user (agent file).

### P-5 — Info — Public run logs show infra identifiers
The project id, service name, region and run.app URL appear in public Actions logs. They are
not secrets. After §6(c) the run.app URL is no longer reachable. No action needed.

## Summary for the orchestrator

- Introduced: S-1 (medium, pre-merge: verify SHAs), S-2 to S-5 (low), S-6 (info).
- Proposed actions: tighten (a) to "PR + required check, no bypass, 0 reviews". Make the
  strong WIF condition plus `event_name=='push'` the default in (d). Check child manifests
  in the (e) dry run. (b), (c) and (f) are fine as written.
- Pre-existing: P-1 (personal email in `plans.md`, medium), P-2 (dev-only vite critical,
  medium), P-3 to P-5 (low/info).
