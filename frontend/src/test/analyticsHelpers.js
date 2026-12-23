// Shared reset for the analytics/consent tests (task 005).
import { setConfigForTests } from '../lib/analytics.js'
import { resetBannerForTests } from '../lib/consent.js'

export const TEST_ID = 'G-TEST12345'

export function clearCookies() {
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0].trim()
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
  }
}

export function resetAnalytics({ measurementId = TEST_ID } = {}) {
  window.localStorage.clear()
  clearCookies()
  document.getElementById('ga-gtag')?.remove()
  delete window.dataLayer
  delete window.gtag
  delete window[`ga-disable-${TEST_ID}`]
  resetBannerForTests()
  setConfigForTests({ measurementId })
}

// dataLayer entries are Arguments objects; turn them into plain arrays.
export const calls = () => (window.dataLayer || []).map((args) => Array.from(args))
export const events = () => calls().filter(([kind]) => kind === 'event')
export const gtagScript = () => document.getElementById('ga-gtag')
