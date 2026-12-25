// Shared reset for the analytics / opt-out tests.
import { setConfigForTests } from '../lib/analytics.js'
import { resetSettingsForTests } from '../lib/consent.js'
import { setLinkedInConfigForTests } from '../lib/linkedin.js'

export const TEST_ID = 'G-TEST12345'
export const TEST_PARTNER = '10659660'

export function clearCookies() {
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0].trim()
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
  }
}

export function resetAnalytics({ measurementId = TEST_ID, partnerId = '' } = {}) {
  window.localStorage.clear()
  clearCookies()
  document.getElementById('ga-gtag')?.remove()
  delete window.dataLayer
  delete window.gtag
  delete window[`ga-disable-${TEST_ID}`]
  resetSettingsForTests()
  setConfigForTests({ measurementId })
  document.getElementById('li-insight')?.remove()
  delete window._linkedin_partner_id
  delete window._linkedin_data_partner_ids
  delete window.lintrk
  setLinkedInConfigForTests({ partnerId })
}

export const insightScript = () => document.getElementById('li-insight')

// dataLayer entries are Arguments objects; turn them into plain arrays.
export const calls = () => (window.dataLayer || []).map((args) => Array.from(args))
export const events = () => calls().filter(([kind]) => kind === 'event')
export const gtagScript = () => document.getElementById('ga-gtag')
