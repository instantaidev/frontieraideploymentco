// Tracking opt-out record. Google Analytics and the LinkedIn Insight Tag run
// on every page load unless the visitor has opted out with "Cookie settings"
// (one opt-out covers both, lib/tracking.js). Only an opt-out is
// stored: one localStorage entry (strictly necessary, see the Cookie Policy):
//
//   fadc-consent-v1 = {"value":"denied","ts":"<ISO 8601>"}
//
// Turning tracking back on removes the entry. Records from the earlier
// consent-banner version ({"value":"granted",...}) count as "not opted out".
//
// Also a tiny external store for the Cookie settings panel: whether it is
// open, and who opened it (so focus can go back to the "Cookie settings"
// button).

export const CONSENT_KEY = 'fadc-consent-v1'
export const DENIED = 'denied'

function storage() {
  try {
    return window.localStorage
  } catch {
    // Storage blocked (privacy modes, sandboxed frames): behave as "not opted out".
    return null
  }
}

// Returns { value: 'denied', ts } when the visitor has opted out, else null.
export function readOptOut() {
  let raw
  try {
    raw = storage()?.getItem(CONSENT_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && parsed.value === DENIED) {
      return { value: DENIED, ts: typeof parsed.ts === 'string' ? parsed.ts : null }
    }
  } catch {
    // fall through: an unreadable record is not an opt-out
  }
  return null
}

export function isOptedOut() {
  return readOptOut() !== null
}

export function writeOptOut(now = new Date()) {
  const record = { value: DENIED, ts: now.toISOString() }
  try {
    storage()?.setItem(CONSENT_KEY, JSON.stringify(record))
  } catch {
    // Quota / blocked storage: the opt-out applies to this page view only.
  }
  return record
}

// Removes the record (opting back in, or a stale non-opt-out record).
export function clearOptOut() {
  try {
    storage()?.removeItem(CONSENT_KEY)
  } catch {
    // blocked storage: nothing stored anyway
  }
}

// ── Cookie settings panel open state ─────────────────────────────────────
let state = { open: false }
const listeners = new Set()
let opener = null

function setState(next) {
  state = next
  for (const listener of listeners) listener()
}

export function subscribeSettings(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSettingsState() {
  return state
}

// "Cookie settings": open the panel. `from` is the control that opened it;
// focus returns there when the panel closes.
export function openCookieSettings(from = null) {
  opener = from
  setState({ open: true })
}

export function closeCookieSettings() {
  const returnTo = opener
  opener = null
  setState({ open: false })
  return returnTo
}

// Tests only.
export function resetSettingsForTests() {
  opener = null
  state = { open: false }
  listeners.clear()
}
