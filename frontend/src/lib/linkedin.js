// LinkedIn Insight Tag, on by default with the same opt-out as GA.
//
// - LinkedIn's snippet is an inline <script>, which the CSP forbids (no
//   'unsafe-inline'), so it is re-implemented here in bundled code: the same
//   globals (_linkedin_partner_id, _linkedin_data_partner_ids), the same
//   window.lintrk queue stub, and insight.min.js injected with createElement.
// - Loaded on every page load unless the visitor opted out ("Cookie
//   settings", consent.js). Disabled entirely when the partner ID is empty,
//   and in `vite dev` unless VITE_GA_DEBUG=1 or VITE_LINKEDIN_DEBUG=1.
// - The Insight Tag records the page view itself when it loads (there is no
//   router, so every page is a real load). trackLinkedInConversion() sends a
//   Campaign Manager conversion ID and nothing else.
// - Opting out stops later loads, empties _linkedin_data_partner_ids (so a
//   script still in flight sends nothing), blocks conversions and deletes the
//   first-party LinkedIn cookies this site can reach. insight.min.js cannot be
//   unloaded once it has run, and LinkedIn's own cookies on linkedin.com are
//   third-party cookies the site cannot delete.

import { linkedin as linkedinData } from '../data/site.js'
import { isOptedOut } from './consent.js'
import { deleteCookies } from './cookies.js'

export const INSIGHT_SRC = 'https://snap.licdn.com/li.lms-analytics/insight.min.js'
export const SCRIPT_ID = 'li-insight'
const PARTNER_RE = /^\d{1,12}$/
const CONVERSION_RE = /^\d{1,12}$/
// First-party cookies the Insight Tag can set on this site's own domain.
export const LINKEDIN_FIRST_PARTY_COOKIES = ['li_fat_id', 'li_sugr']

// Build-time config. VITE_LINKEDIN_PARTNER_ID overrides the default from
// site.js when it is defined at all, so an empty value turns the tag off.
export function resolveLinkedInConfig(env) {
  const raw = env.VITE_LINKEDIN_PARTNER_ID
  const id = (raw === undefined ? linkedinData.partnerId : String(raw)).trim()
  const debug = env.VITE_GA_DEBUG === '1' || env.VITE_LINKEDIN_DEBUG === '1'
  const enabled = PARTNER_RE.test(id) && (!env.DEV || debug)
  return { partnerId: enabled ? id : '' }
}

let config = resolveLinkedInConfig(import.meta.env)
let started = false // started in this page view and not stopped since

export function isLinkedInAvailable() {
  return Boolean(config.partnerId)
}

export function canTrackLinkedIn() {
  return isLinkedInAvailable() && started && !isOptedOut() && typeof window.lintrk === 'function'
}

function insightScript() {
  return document.getElementById(SCRIPT_ID)
}

// Same globals and queue stub as LinkedIn's snippet:
//   _linkedin_partner_id = "<id>";
//   window._linkedin_data_partner_ids = window._linkedin_data_partner_ids || [];
//   window._linkedin_data_partner_ids.push(_linkedin_partner_id);
//   if (!window.lintrk) { window.lintrk = function(a,b){window.lintrk.q.push([a,b])}; window.lintrk.q=[] }
function setGlobals(id) {
  window._linkedin_partner_id = id
  window._linkedin_data_partner_ids = window._linkedin_data_partner_ids || []
  if (!window._linkedin_data_partner_ids.includes(id)) window._linkedin_data_partner_ids.push(id)
  if (!window.lintrk) {
    window.lintrk = function lintrk(a, b) {
      window.lintrk.q.push([a, b])
    }
    window.lintrk.q = []
  }
}

function injectScript() {
  if (insightScript()) return
  const script = document.createElement('script')
  script.id = SCRIPT_ID
  script.type = 'text/javascript'
  script.async = true
  script.src = INSIGHT_SRC
  document.head.appendChild(script)
}

// Called on page load (unless opted out) and on "Turn tracking back on".
export function startLinkedIn() {
  if (!isLinkedInAvailable()) return false
  setGlobals(config.partnerId)
  injectScript()
  started = true
  return true
}

// Called on "Opt out of tracking".
export function stopLinkedIn() {
  started = false
  // insight.min.js reads the partner IDs when it runs: emptied, a script
  // that has not run yet sends nothing.
  if (isLinkedInAvailable()) window._linkedin_data_partner_ids = []
  deleteLinkedInCookies()
  // A request already in flight can write a cookie back; sweep once more.
  setTimeout(() => deleteLinkedInCookies(), 1000)
}

export function deleteLinkedInCookies(doc = document, hostname = window.location.hostname) {
  return deleteCookies((name) => LINKEDIN_FIRST_PARTY_COOKIES.includes(name), doc, hostname)
}

// Page bootstrap (via lib/tracking.js), before the first render.
export function initLinkedIn() {
  if (!isLinkedInAvailable()) return
  if (isOptedOut()) {
    deleteLinkedInCookies()
    return
  }
  startLinkedIn()
}

// Sends a LinkedIn conversion. `conversionId` is a Campaign Manager
// conversion ID (number or digit string) from site.js linkedinConversions;
// null/empty/invalid means "not configured" and nothing is sent. Nothing
// but the ID is ever sent. Returns true only when it was handed to lintrk.
export function trackLinkedInConversion(conversionId) {
  if (conversionId === null || conversionId === undefined) return false
  const id = String(conversionId).trim()
  if (!CONVERSION_RE.test(id)) return false
  if (!canTrackLinkedIn()) return false
  window.lintrk('track', { conversion_id: Number(id) })
  return true
}

// ── tests only ───────────────────────────────────────────────────────────
export function setLinkedInConfigForTests(next) {
  config = { partnerId: '', ...next }
  started = false
}
