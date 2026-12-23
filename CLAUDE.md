# Frontier AI Deployment Company — working agreement

Marketing site for frontierdeploy.co. React 18 + Vite 5 single page in `frontend/`,
all copy in `frontend/src/data/site.js`, styling in `frontend/src/index.css`.
Served by nginx on port 8080 (`frontend/Dockerfile`, `frontend/nginx.conf`).
`.github/workflows/build-and-push.yml` builds, pushes to Artifact Registry
(asia-south1) and deploys to Cloud Run on every push to `main` that touches `frontend/`.
A separate backend service (`backend/`, Node 24 + Fastify, own Cloud Run service
`frontier-ai-deployment-backend`, Supabase Postgres via migrations in `supabase/`)
is being built in task 001.

## Agentic SDLC — mandatory for every task

The main session is the **orchestrator**. It does not write product code, configs
or tests itself. It triages the task, routes each phase to the matching agent in
`.claude/agents/`, passes artifacts between them, enforces gates and reports to
the user. Read-only lookups to brief an agent (git status, reading a file) are fine.

### Roles

| Phase | Agent | Owns |
|---|---|---|
| Requirements | `requirements-analyst` | Problem statement, user stories, acceptance criteria, open questions |
| UI/UX | `ux-designer` | Layout, interaction, copy placement, responsive + accessibility spec |
| Coding (frontend) | `frontend-engineer` | React/JS/CSS changes in `frontend/src`, `index.html`, Vite config |
| Coding (backend) | `backend-engineer` | Separate API service in `backend/`, Supabase migrations in `supabase/` |
| DevOps | `devops-engineer` | Dockerfile, nginx, compose, GitHub Actions, GCP/Cloud Run, DNS |
| SecOps | `secops-engineer` | Threat model, dependency/secret scanning, headers, IAM, CI permissions |
| Testing | `qa-engineer` | Test strategy, automated tests, verifying acceptance criteria |
| Review | `code-reviewer` | Independent correctness/maintainability review of the diff |
| SRE | `sre-engineer` | Deploy verification, monitoring/alerting, rollback, runbooks, incidents |

### Tracks — the orchestrator picks one at intake and tells the user which

- **Full** (new feature, behaviour change, anything with user input or data):
  requirements → *GATE* → ux (if UI) → secops design review (if input/data/infra) →
  engineer → qa → code-reviewer ∥ secops → fix loop → devops release prep → *GATE* → sre
- **Light** (copy edit, style tweak, doc fix, no behaviour change):
  engineer → qa (build + visual check) → code-reviewer
- **Ops** (infra, CI, deploy, DNS, cost):
  devops → secops → sre; *GATE* before anything touches GCP, DNS or GitHub settings
- **Incident** (site down/broken in prod): sre leads triage and rollback →
  engineer/devops fix → qa → sre verifies → sre writes postmortem
- **Question/analysis**: route to the most relevant agent read-only; no artifacts required

If unsure between tracks, take the heavier one.

### Gates (orchestrator must stop and get explicit user approval)

1. After requirements: user approves acceptance criteria before design/build starts.
2. Before any commit, push, PR, merge, deploy, or change to GCP/GitHub/DNS.
3. When a fix loop hits 3 rounds without passing — escalate, don't keep looping.

Approval at one gate does not carry to the next.

### Artifacts

Each Full/Ops/Incident task gets `docs/sdlc/<NNN>-<slug>/` (NNN = next number):
`requirements.md`, `design.md` (UX), `security.md`, `test-report.md`,
`review.md`, `release.md` (devops + sre). Agents write their own file and read the
earlier ones — the files, not the orchestrator's summary, are the handoff.

### Orchestration rules

- Brief every agent with: the task, the track, the artifact folder, and which prior
  artifacts to read. Agents start with no context.
- Run independent phases in parallel (e.g. code-reviewer and secops review).
- Review findings go back to the engineer that owns the file; reviewers do not fix.
- Engineers work on a feature branch (`feature/<slug>` or `fix/<slug>`), never on `main`.
  When tasks run in parallel, give each building agent its own git worktree.
- The orchestrator verifies claims before reporting them: rerun the build or check
  the diff rather than relaying an agent's "done".
- Final report to the user: track used, what each phase produced, gate status,
  anything skipped and why.

## Known facts (keep current)

- Contact form (`Contact.jsx`) is a stub — it shows "sent" but transmits nothing
  (task 001 replaces it). frontierdeploy.co has no MX record: the site's contact address
  `agent@frontierdeploy.co` (changed from `hello@` on 2026-12-23) can't receive mail yet.
- Task 002 (PR #7, merged 2026-12-19 as bc577f2) added security headers, gzip,
  non-root nginx, `/version.txt`, the `Build and audit` PR check, SHA-pinned actions
  and a post-deploy smoke test. Frontend runs as SA `frontier-ai-frontend-runtime`
  (no roles); WIF provider `github-provider` only admits push to `main` via
  `build-and-push.yml`. The default compute SA still has project `storage.objectViewer`.
- `main` has no branch protection; every merge that touches `frontend/` deploys.
- The frontend Cloud Run `run.app` URL is publicly reachable (load balancer bypass).
- A personal gcloud account email is in git history (commit 83c1a68); scrubbing
  it needs a history rewrite and the user's approval.
- gcloud auth on this machine expires; cloud checks need `gcloud auth login` first.
- Fonts (Cambria/Calibri) are not web-loaded; non-Windows users get fallbacks.
