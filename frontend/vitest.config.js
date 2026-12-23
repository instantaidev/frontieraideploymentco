import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Component and unit tests (jsdom). Page-level flows live in e2e/ (Playwright).
// Kept separate from vite.config.js so the dev/preview proxy and the
// multi-page build input do not apply to tests.
export default defineConfig({
  plugins: [react()],
  // AC-33 cross-suite test reads the backend's canonical messages module.
  server: { fs: { allow: ['..'] } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['./src/test/setup.js'],
    restoreMocks: true,
  },
})
