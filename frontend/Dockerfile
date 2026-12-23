# Base images are pinned by digest (multi-arch index) so builds are
# reproducible; the tag is kept alongside for readability and so Dependabot
# can propose updates. Refresh both together.

# --- Build stage: compile the React app with Vite ---
# node 26 = current Active LTS (same major as CI's setup-node)
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build

WORKDIR /app

# Install dependencies first so this layer is cached until package files change
COPY package*.json ./
RUN npm ci

# Build the static assets into /app/dist, then precompress text assets so
# nginx can serve them with gzip_static instead of compressing per request.
COPY . .

RUN npm run build \
 && find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' \) \
      -exec gzip -9 -k {} +

# Build marker: CI passes the commit SHA so the post-deploy smoke test can prove
# which build is serving even when the bundle hashes don't change. Declared
# after the build so a new SHA doesn't invalidate the npm/vite layers.
ARG GIT_SHA=dev
RUN printf '%s\n' "$GIT_SHA" > dist/version.txt


# --- Serve stage: nginx running as an unprivileged user ---
# nginxinc/nginx-unprivileged runs as uid 101 (nginx), keeps pid/temp files in
# /tmp and listens on 8080 -- the port Cloud Run expects.
# nginx 1.30 = current stable branch
FROM nginxinc/nginx-unprivileged:1.31-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e AS serve

# SPA fallback, compression, cache and security headers
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf

COPY --from=build /app/dist /usr/share/nginx/html

# Already the image default; stated explicitly so it can't silently regress.
USER 101

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
