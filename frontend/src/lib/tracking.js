// One switch for every tracker on the site: Google Analytics (analytics.js)
// and the LinkedIn Insight Tag (linkedin.js). Both load on every page view
// unless the visitor opted out with "Cookie settings" (consent.js); one
// opt-out covers both.

import { initAnalytics, isAnalyticsAvailable, startAnalytics, stopAnalytics } from './analytics.js'
import { initLinkedIn, isLinkedInAvailable, startLinkedIn, stopLinkedIn } from './linkedin.js'

// False when the build has no tracker at all (nothing to opt out of).
export function isTrackingAvailable() {
  return isAnalyticsAvailable() || isLinkedInAvailable()
}

// Page bootstrap (main.jsx, legalEntry.jsx), before the first render.
export function initTracking() {
  initAnalytics()
  initLinkedIn()
}

// "Turn tracking back on".
export function startTracking() {
  startAnalytics()
  startLinkedIn()
}

// "Opt out of tracking".
export function stopTracking() {
  stopAnalytics()
  stopLinkedIn()
}
