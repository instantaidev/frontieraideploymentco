# Frontier AI Deployment Company

Landing page for **frontierdeploy.co**.

A static React site — company name, a "Coming soon" badge and a "Launching soon."
tagline. There is no backend: no API, no database, nothing to configure.

## Stack

| | |
|---|---|
| Framework | React 18 |
| Build tool | Vite 5 (built on Node 26 LTS) |
| Production server | nginx 1.30 stable, `nginxinc/nginx-unprivileged` (alpine), non-root |
| Container | multi-stage Docker build, base images pinned by digest |
| Hosting | Google Cloud Run (asia-south1) behind a global HTTPS load balancer |

## Layout

```
frontend/
  index.html             page shell, title and meta description
  vite.config.js         React plugin; dev server pinned to port 5173
  src/main.jsx           mounts App into #root
  src/App.jsx            the page
  src/index.css          all styling
  public/favicon.svg
  Dockerfile             node build stage -> unprivileged nginx serve stage
  nginx.conf             SPA fallback, caching, gzip, relative redirects
  security-headers.conf  CSP/HSTS/etc., included by nginx.conf
docker-compose.yml       builds and runs the frontend container on 8080
.github/workflows/
  ci.yml                 PR check: build, npm audit, docker build + header smoke test
  build-and-push.yml     on push to main: build, push, deploy to Cloud Run, smoke test
.github/dependabot.yml   weekly grouped updates: npm, GitHub Actions, Docker
```

## Local development

```bash
cd frontend
npm install
npm run dev
```

Opens on http://localhost:5173 with hot reload. Note: the dev server does not
send the production security headers; check those against the container.

To check the production build:

```bash
npm run build     # writes frontend/dist/
npm run preview   # serves that build locally
```

## Running the container

From the repo root:

```bash
docker compose up --build
```

Then open **http://localhost:8080**. nginx listens on 8080 inside the container
(the port Cloud Run expects) and compose maps it to 8080 on the host.
To stop it: `docker compose down`.

Equivalent without compose:

```bash
cd frontend
docker build -t frontier-ai-frontend .
docker run --rm -p 8080:8080 frontier-ai-frontend
```

Quick header check: `curl -sI -H 'Accept-Encoding: gzip' http://localhost:8080/`.

## How the build works

`frontend/Dockerfile` has two stages. The first uses `node:26-alpine` to run
`npm ci` and `npm run build`, producing static assets in `/app/dist`, and
precompresses the JS/CSS/SVG with gzip. The second copies only those assets into
`nginxinc/nginx-unprivileged:1.30-alpine`, which runs as uid 101 — the final
image contains no Node runtime, no `node_modules`, and nothing running as root.
Both base images are pinned by digest; Dependabot proposes updates weekly.

`nginx.conf` does the following:

- **SPA fallback** — unknown paths serve `index.html` (HTTP 200) rather than
  404, so client-side routes will work if any are added later. A proper 404
  page is planned.
- **Caching** — `/assets/` (fingerprinted by Vite) is served with
  `Cache-Control: public, max-age=31536000, immutable`; `index.html` with
  `Cache-Control: no-cache` so a deploy is picked up on the next load.
- **Compression** — precompressed `.gz` files via `gzip_static`, on-the-fly
  gzip for other text types (`gzip_proxied any`, since requests arrive via
  Google's front end).
- **Security headers** — `security-headers.conf` (HSTS, CSP, X-Frame-Options,
  nosniff, Referrer-Policy, Permissions-Policy, COOP) is included at server level
  and again in every `location` that sets its own `add_header`, because nginx
  does not inherit `add_header` into such blocks. Keep that rule when adding
  locations. If the site starts calling an API, extend `connect-src` in the CSP.
- **No version / port leaks** — `server_tokens off`, `absolute_redirect off`.
- **Build marker** — `/version.txt` holds the commit SHA passed as the
  `GIT_SHA` build-arg (`dev` for local builds), served `no-cache`. The deploy
  smoke test uses it to prove which build is live.

## Deployment

Every push to `main` that touches `frontend/` runs
`.github/workflows/build-and-push.yml`: it authenticates to GCP with Workload
Identity Federation (no stored keys), builds and pushes
`<region>-docker.pkg.dev/<project>/<repo>/frontier-ai-frontend:<short-sha>`,
deploys that tag to Cloud Run, then smoke-tests https://frontierdeploy.co (and the
`run.app` URL while it is publicly reachable), failing the job if the new build
is not being served. Pull requests run `.github/workflows/ci.yml` first.

To roll back, shift traffic to the previous revision:

```bash
gcloud run revisions list --service <service> --region asia-south1
gcloud run services update-traffic <service> --region asia-south1 --to-revisions=<previous-revision>=100
```

See `plans.md` (Cloud Run + load balancer + GoDaddy DNS) and `githubactions.md`
(Workload Identity Federation) for how the infrastructure was set up.
