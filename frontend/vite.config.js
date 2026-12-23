import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const root = fileURLToPath(new URL('.', import.meta.url))

// Static pages emitted as <name>/index.html next to the homepage.
const staticPages = ['privacy', 'terms', 'cookies']

// Vite's dev/preview HTML fallback serves the homepage for /privacy, /terms
// and /cookies (no trailing slash). nginx resolves them to <page>/index.html
// in production; this makes dev and preview match, so links can use the
// slash-less paths everywhere.
function staticPagePathRewrite() {
  const rewrite = (req, _res, next) => {
    for (const page of staticPages) {
      const path = `/${page}`
      if (req.url === path || req.url.startsWith(`${path}?`)) {
        req.url = `${path}/` + req.url.slice(path.length)
        break
      }
    }
    next()
  }
  return {
    name: 'static-page-path-rewrite',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // DEV_API_PROXY_TARGET has no VITE_ prefix, so it is never exposed to the
  // client bundle. It only points the local dev server at the backend; the
  // default matches the Docker backend's published port (8081).
  const env = loadEnv(mode, root, '')
  const apiProxy = {
    '/api': {
      target: env.DEV_API_PROXY_TARGET || 'http://localhost:8081',
      // Keep the browser's Origin/Host so the backend's non-production
      // localhost origin allow-list applies (AC-11, AC-S8).
      changeOrigin: false,
    },
  }

  return {
    plugins: [react(), staticPagePathRewrite()],
    // No server.host: the dev server stays on localhost (security.md SR-56).
    server: {
      port: 5173,
      proxy: apiProxy,
    },
    preview: {
      proxy: apiProxy,
    },
    build: {
      rollupOptions: {
        // Multi-page build: each legal page is its own static entry, emitted
        // as dist/<page>/index.html (design.md §1.1).
        input: {
          main: fileURLToPath(new URL('./index.html', import.meta.url)),
          ...Object.fromEntries(
            staticPages.map((page) => [
              page,
              fileURLToPath(new URL(`./${page}/index.html`, import.meta.url)),
            ]),
          ),
        },
      },
    },
  }
})
