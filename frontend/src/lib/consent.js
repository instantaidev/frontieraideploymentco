// Analytics consent record (task 005). Nothing is stored before the visitor
// chooses; after they choose, one localStorage entry remembers the choice
// (strictly necessary, see the Cookie Policy) and no cookie is set unless the
// choice is "granted" (then Google Analytics sets its own):
//
//   fadc-consent-v1 = {"value":"granted"|"denied","ts":"<ISO 8601>"}
//
// Also a tiny external store for the banner: whether it is open, and who
// opened it (so focus can go back to the "Cookie settings" button).

export const CONSENT_KEY = 'fadc-consent-v1'
export const GRANTED = 'granted'
export const DENIED = 'denied'

function storage() {
  try {
    return window.localStorage
  } catch {
    // Storage blocked (privacy modes, sandboxed frames): behave as "no choice".
    return null
  }
}

// Returns { value, ts } or null when there is no valid stored choice.
export function readConsent() {
  let raw
  try {
    raw = storage()?.getItem(CONSENT_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && (parsed.value === GRANTED || parsed.value === DENIED)) {
      return { value: parsed.value, ts: typeof parsed.ts === 'string' ? parsed.ts : null }
    }
  } catch {
    // fall through: unreadable record counts as no choice
  }
  return null
}

export function writeConsent(value, now = new Date()) {
  if (value !== GRANTED && value !== DENIED) throw new Error(`invalid consent value: ${value}`)
  const record = { value, ts: now.toISOString() }
  try {
    storage()?.setItem(CONSENT_KEY, JSON.stringify(record))
  } catch {
    // Quota / blocked storage: the choice applies to this page view only.
  }
  return record
}

export function hasGranted() {
  return readConsent()?.value === GRANTED
}

// ── banner open state ────────────────────────────────────────────────────
let state = { open: false, reopened: false }
const listeners = new Set()
let opener = null

function setState(next) {
  state = next
  for (const listener of listeners) listener()
}

export function subscribeBanner(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getBannerState() {
  return state
}

// Shown on load when no choice is stored.
export function showBannerIfUndecided() {
  if (!readConsent()) setState({ open: true, reopened: false })
}

// "Cookie settings": reopen the banner. `from` is the control that opened
// it; focus returns there when the banner closes.
export function openConsentSettings(from = null) {
  opener = from
  setState({ open: true, reopened: true })
}

export function closeBanner() {
  const returnTo = opener
  opener = null
  setState({ open: false, reopened: false })
  return returnTo
}

// Tests only.
export function resetBannerForTests() {
  opener = null
  state = { open: false, reopened: false }
  listeners.clear()
}
