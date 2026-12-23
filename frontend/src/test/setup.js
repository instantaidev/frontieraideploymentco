import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Node 25+ ships its own Web Storage globals, which throw unless Node runs
// with --localstorage-file, and they shadow jsdom's. Point the globals back
// at jsdom's per-document storage (the consent record lives there).
if (globalThis.jsdom) {
  for (const key of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get: () => globalThis.jsdom.window[key],
    })
  }
}

afterEach(() => {
  cleanup()
})
