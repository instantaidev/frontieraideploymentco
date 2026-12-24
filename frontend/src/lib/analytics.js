// Google Analytics 4, on by default with an opt-out.
//
// - On every page load, unless the visitor has opted out (consent.js record =
//   denied), gtag.js is injected with createElement (no inline script: the
//   CSP has no 'unsafe-inline') and configured straight away.
// - Disabled entirely when the measurement ID is empty, and in `vite dev`
//   unless VITE_GA_DEBUG=1.
// - track() is the only way components send events. It no-ops after an
//   opt-out and drops any event whose params could carry personal data
//   (form field names as keys, email-like values, long free text).
// - Opting out turns GA off for the rest of the page view (and later page
//   views never load it) and deletes the _ga* cookies.

import { analytics as analyticsData } from '../data/site.js'
import { clearOptOut, isOptedOut } from './consent.js'

const GTAG_SRC = 'https://www.googletagmanager.com/gtag/js?id='
const SCRIPT_ID = 'ga-gtag'
const ID_RE = /^G-[A-Z0-9]{4,20}$/

// Build-time config. VITE_GA_MEASUREMENT_ID overrides the default from
// site.js when it is defined at all, so an empty value turns analytics off.
export function resolveConfig(env) {
  const raw = env.VITE_GA_MEASUREMENT_ID
  const id = (raw === undefined ? analyticsData.measurementId : String(raw)).trim()
  const debug = env.VITE_GA_DEBUG === '1'
  const enabled = ID_RE.test(id) && (!env.DEV || debug)
  return { measurementId: enabled ? id : '', debug }
}

let config = resolveConfig(import.meta.env)
let configured = false // consent default + config have been pushed

export function isAnalyticsAvailable() {
  return Boolean(config.measurementId)
}

export function canTrack() {
  return isAnalyticsAvailable() && !isOptedOut()
}

function gtag() {
  // gtag.js expects the Arguments object itself, not an array.
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments)
}

function ensureDataLayer() {
  window.dataLayer = window.dataLayer || []
  if (typeof window.gtag !== 'function') window.gtag = gtag
}

// ── URL hygiene: no query strings that could carry personal data ────────
const KEPT_QUERY = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']

export function sanitizeUrl(href) {
  let url
  try {
    url = new URL(href)
  } catch {
    return undefined
  }
  const kept = new URLSearchParams()
  for (const key of KEPT_QUERY) {
    const value = url.searchParams.get(key)
    if (value && isSafeString(value)) kept.set(key, value)
  }
  const query = kept.toString()
  return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`
}

function referrer() {
  if (!document.referrer) return undefined
  try {
    const url = new URL(document.referrer)
    return `${url.origin}${url.pathname}`
  } catch {
    return undefined
  }
}

// ── PII guard ────────────────────────────────────────────────────────────
const EVENT_RE = /^[a-z][a-z0-9_]{0,39}$/
const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/
// Any key that names (or contains, as a _-separated word) a contact-form
// field or another personal-data field is rejected.
const FORBIDDEN_KEY_RE =
  /(^|_)(name|email|e_mail|mail|company|workflow|message|phone|address|website|ip|user|text|value)(_|$)/
const MAX_VALUE_LENGTH = 100

function isSafeString(value) {
  return value.length <= MAX_VALUE_LENGTH && !value.includes('@')
}

// Returns the params to send, or null when the event must be dropped.
export function sanitizeParams(event, params = {}) {
  if (typeof event !== 'string' || !EVENT_RE.test(event)) return null
  if (params === null || typeof params !== 'object' || Array.isArray(params)) return null
  const clean = {}
  for (const [key, value] of Object.entries(params)) {
    if (!KEY_RE.test(key) || FORBIDDEN_KEY_RE.test(key)) return null
    if (typeof value === 'number' || typeof value === 'boolean') clean[key] = value
    else if (typeof value === 'string' && isSafeString(value)) clean[key] = value
    else if (value !== undefined) return null
  }
  return clean
}

function warn(message) {
  if (import.meta.env.DEV) console.warn(`[analytics] ${message}`)
}

// Sends a GA4 event. Returns true only when the event was handed to gtag.
export function track(event, params = {}) {
  if (!canTrack()) return false
  const clean = sanitizeParams(event, params)
  if (!clean) {
    warn(`dropped event "${event}": params failed the personal-data guard`)
    return false
  }
  ensureDataLayer()
  gtag('event', event, clean)
  return true
}

// ── load / stop ──────────────────────────────────────────────────────────
function injectScript(id) {
  if (document.getElementById(SCRIPT_ID)) return
  const script = document.createElement('script')
  script.id = SCRIPT_ID
  script.async = true
  script.src = GTAG_SRC + encodeURIComponent(id)
  document.head.appendChild(script)
}

// Called on page load (unless opted out) and on "Turn analytics back on".
export function startAnalytics() {
  if (!isAnalyticsAvailable()) return false
  const id = config.measurementId
  window[`ga-disable-${id}`] = false
  ensureDataLayer()
  if (!configured) {
    gtag('consent', 'default', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    })
    gtag('js', new Date())
    gtag('config', id, {
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: sanitizeUrl(window.location.href),
      page_referrer: referrer(),
      ...(config.debug ? { debug_mode: true } : {}),
    })
    configured = true
  } else {
    gtag('consent', 'update', { analytics_storage: 'granted' })
  }
  injectScript(id)
  return true
}

// Called on "Opt out of analytics". gtag.js cannot be unloaded, so the
// per-property kill switch and a consent update stop it for the rest of this
// page view; later page views never load it.
export function stopAnalytics() {
  const id = config.measurementId
  if (id) {
    if (configured) gtag('consent', 'update', { analytics_storage: 'denied' })
    window[`ga-disable-${id}`] = true
  }
  deleteGaCookies()
  // A hit already in flight can write the cookie back; sweep once more.
  setTimeout(() => deleteGaCookies(), 1000)
}

// Expires every _ga* cookie for this host and each parent domain (GA sets
// them on the registrable domain, e.g. .frontierdeploy.co).
export function deleteGaCookies(doc = document, hostname = window.location.hostname) {
  const names = doc.cookie
    .split(';')
    .map((pair) => pair.split('=')[0].trim())
    .filter((name) => name.startsWith('_ga'))
  if (names.length === 0) return []
  const labels = hostname.split('.')
  const domains = [null]
  for (let i = 0; i < labels.length - 1; i += 1) {
    const domain = labels.slice(i).join('.')
    domains.push(domain, `.${domain}`)
  }
  for (const name of new Set(names)) {
    for (const domain of domains) {
      doc.cookie =
        `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/` +
        (domain ? `; domain=${domain}` : '')
    }
  }
  return [...new Set(names)]
}

// Page bootstrap (main.jsx, legalEntry.jsx), before the first render.
export function initAnalytics() {
  if (!isAnalyticsAvailable()) return
  if (isOptedOut()) {
    deleteGaCookies()
    return
  }
  // Any stored record that is not an opt-out (e.g. "granted" from the
  // earlier consent banner) is stale: storage only ever records an opt-out.
  clearOptOut()
  startAnalytics()
}

// ── section views ────────────────────────────────────────────────────────
// One section_view per section per page, when at least half of the section
// is visible, or (for sections taller than the screen) when it fills at
// least half of the viewport. A view seen while opted out is not marked, so
// it can still be counted if analytics is turned back on. Returns a cleanup
// function.
export function observeSectionViews(ids, doc = document) {
  if (typeof IntersectionObserver === 'undefined') return () => {}
  const sent = new Set()
  const thresholds = Array.from({ length: 21 }, (_, i) => i / 20)
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const id = entry.target.id
        if (sent.has(id) || !entry.isIntersecting) continue
        const viewport = entry.rootBounds?.height || window.innerHeight
        const visible =
          entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= viewport * 0.5
        if (visible && track('section_view', { section_id: id })) {
          sent.add(id)
          observer.unobserve(entry.target)
        }
      }
    },
    { threshold: thresholds },
  )
  for (const id of ids) {
    const el = doc.getElementById(id)
    if (el) observer.observe(el)
  }
  return () => observer.disconnect()
}

// Slug for item_id params: '#ai-strategy' -> 'ai-strategy', '/terms' -> 'terms'.
export function itemId(href) {
  return href.replace(/^[/#]+/, '').replace(/[^a-z0-9-]/gi, '_').slice(0, 60) || 'home'
}

// ── tests only ───────────────────────────────────────────────────────────
export function setConfigForTests(next) {
  config = { measurementId: '', debug: false, ...next }
  configured = false
}
