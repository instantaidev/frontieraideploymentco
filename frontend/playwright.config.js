import { defineConfig, devices } from '@playwright/test'

// Page-level flows against the production build served by `vite preview`,
// with /api proxied (vite.config.js) to the real backend app running on the
// local Supabase stack (e2e/support/backend-server.mjs). Requires:
//   - `supabase start` (local stack, migrations applied) and the backend package installed (npm ci in the backend dir)
//   - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in the env (CI), or the `supabase` CLI on PATH
//     so the harness can read them from `supabase status -o json`
//   - `npx playwright install chromium`
// Ports are overridable for machines where they are taken.
const PREVIEW_PORT = Number(process.env.QA_PREVIEW_PORT || 4173)
const DOWN_PORT = Number(process.env.QA_DOWN_PORT || 4174)
const BACKEND_PORT = Number(process.env.QA_BACKEND_PORT || 18080)
const CONTROL_PORT = Number(process.env.QA_CONTROL_PORT || 18099)

export default defineConfig({
  testDir: './e2e',
  outputDir: './node_modules/.playwright/test-results',
  fullyParallel: false,
  workers: 1, // one shared backend (rate limits, provider modes)
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PREVIEW_PORT}`,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 900 },
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      name: 'backend',
      command: 'node e2e/support/backend-server.mjs',
      url: `http://127.0.0.1:${CONTROL_PORT}/healthz`,
      env: {
        QA_BACKEND_PORT: String(BACKEND_PORT),
        QA_CONTROL_PORT: String(CONTROL_PORT),
        QA_REWRITE_ORIGINS: `http://localhost:${PREVIEW_PORT}`,
      },
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'preview',
      command: `vite build --outDir node_modules/.e2e-dist --emptyOutDir && vite preview --outDir node_modules/.e2e-dist --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}/`,
      env: { DEV_API_PROXY_TARGET: `http://127.0.0.1:${BACKEND_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // Same build, /api proxied to a closed port: "backend stopped" (AC-S6).
      name: 'preview-backend-down',
      command: `vite build --outDir node_modules/.e2e-dist-down --emptyOutDir && vite preview --outDir node_modules/.e2e-dist-down --port ${DOWN_PORT} --strictPort`,
      url: `http://localhost:${DOWN_PORT}/`,
      env: { DEV_API_PROXY_TARGET: 'http://127.0.0.1:9' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
