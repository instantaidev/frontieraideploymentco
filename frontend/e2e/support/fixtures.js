// Shared Playwright fixtures for the e2e suite.
import { test as base, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const backendDir = resolve(here, '..', '..', '..', 'backend')
const pg = createRequire(resolve(backendDir, 'package.json'))('pg')

const CONTROL = `http://127.0.0.1:${process.env.QA_CONTROL_PORT || 18099}`
const ADMIN_URL =
  process.env.SUPABASE_DB_ADMIN_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

export const DEV_ORIGIN = 'http://localhost:5173'
export const EMAIL_DOMAIN = 'qa-e2e.example'
export const SUCCESS =
  'Thanks — your message has reached our engineers. We reply within two working days.'

let xffCounter = Math.floor(Math.random() * 200)
export const uniqueXff = () => {
  xffCounter += 1
  return `198.18.${Math.floor(xffCounter / 250)}.${(xffCounter % 250) + 1}, 34.120.0.1`
}
export const uniqueEmail = (tag) =>
  `${tag}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}@${EMAIL_DOMAIN}`

export async function setMode(mode) {
  const res = await fetch(`${CONTROL}/mode`, { method: 'POST', body: JSON.stringify(mode) })
  return res.json()
}
// Messages the harness SMTP sink received (parsed headers, decoded text, envelope).
export const emails = async () => (await fetch(`${CONTROL}/emails`)).json()
// Correlate by enquiry id: it is in the body ("Enquiry ID: <id>"), never taken from input.
export const emailsFor = async (id) => (await emails()).filter((m) => m.text.includes(`Enquiry ID: ${id}`))
export const smtpStats = async () => (await fetch(`${CONTROL}/smtp`)).json()
export const backendLogs = async () => (await fetch(`${CONTROL}/logs`)).json()

export async function dbRows(email) {
  const c = new pg.Client({ connectionString: ADMIN_URL })
  await c.connect()
  try {
    const { rows } = await c.query(
      `select id::text, name, email, company, workflow, ip_hash, notification_status,
              notification_attempts, notified_at, received_at
         from public.enquiries where email = $1`,
      [email],
    )
    return rows
  } finally {
    await c.end()
  }
}

// Analytics. The production build has GA4 on (default ID) and loads it on
// every page view unless the visitor has opted out, so:
// - every test starts opted out by default (`consent: 'denied'` seeds the
//   opt-out record before any page script runs), so unrelated tests see no
//   third-party requests; a test or describe can `test.use({ consent: null })`
//   to be a fresh visitor with analytics on;
// - every request to a Google analytics host is answered locally with a stub
//   (tests never talk to Google) and recorded in `googleRequests`.
export const CONSENT_KEY = 'fadc-consent-v1'
export const GA_ID = 'G-PQNK9BQCCX'
const GOOGLE_HOST_RE = /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com)$/
export const isGoogleAnalyticsUrl = (url) => GOOGLE_HOST_RE.test(new URL(url).hostname)

// LinkedIn Insight Tag (task 006): same opt-out as GA. Every request to a
// LinkedIn host (snap.licdn.com, px.ads.linkedin.com, *.linkedin.com) is
// answered locally and recorded in `linkedinRequests`; tests never talk to
// LinkedIn. The insight.min.js stub only flags that it ran.
export const LINKEDIN_PARTNER_ID = '10659660'
export const INSIGHT_SRC = 'https://snap.licdn.com/li.lms-analytics/insight.min.js'
const LINKEDIN_HOST_RE = /(^|\.)(licdn\.com|linkedin\.com)$/

export const test = base.extend({
  consent: ['denied', { option: true }],
  seedConsent: [
    async ({ context, consent }, use) => {
      if (consent) {
        await context.addInitScript(
          ([key, value]) => {
            try {
              if (!localStorage.getItem(key)) {
                localStorage.setItem(key, JSON.stringify({ value, ts: new Date().toISOString() }))
              }
            } catch {
              // opaque origins (about:blank) have no storage
            }
          },
          [CONSENT_KEY, consent],
        )
      }
      await use(consent)
    },
    { auto: true },
  ],
  googleRequests: [
    async ({ context }, use) => {
      const seen = []
      await context.route(
        (url) => GOOGLE_HOST_RE.test(url.hostname),
        (route) => {
          const url = route.request().url()
          seen.push(url)
          if (new URL(url).pathname === '/gtag/js') {
            return route.fulfill({
              status: 200,
              contentType: 'application/javascript',
              body: '/* gtag.js stub (e2e) */ window.__gtagStubLoaded = true\n',
            })
          }
          return route.fulfill({ status: 204, body: '' })
        },
      )
      await use(seen)
    },
    { auto: true },
  ],
  linkedinRequests: [
    async ({ context }, use) => {
      const seen = []
      await context.route(
        (url) => LINKEDIN_HOST_RE.test(url.hostname),
        (route) => {
          const url = route.request().url()
          seen.push(url)
          if (url.startsWith(INSIGHT_SRC)) {
            return route.fulfill({
              status: 200,
              contentType: 'application/javascript',
              body: '/* insight.min.js stub (e2e) */ window.__insightStubLoaded = true\n',
            })
          }
          return route.fulfill({ status: 204, body: '' })
        },
      )
      await use(seen)
    },
    { auto: true },
  ],
  // Per test: a distinct client IP (rate-limit key = 2nd-from-right XFF, as
  // behind the Google ALB). Only /api requests are touched; nothing is added
  // to third-party requests. (Origin mapping is done by the harness.)
  xff: async ({}, use) => use(uniqueXff()),
  apiRequests: async ({ page, xff }, use) => {
    const seen = []
    const isOwnApi = (url) => url.hostname === 'localhost' && url.pathname.startsWith('/api/')
    await page.route(isOwnApi, async (route) => {
      const req = route.request()
      seen.push({ url: req.url(), method: req.method(), body: req.postData(), headers: req.headers() })
      await route.continue({ headers: { ...req.headers(), 'x-forwarded-for': xff } })
    })
    await use(seen)
  },
  pageErrors: async ({ page }, use) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`)
    })
    await use(errors)
  },
  hosts: async ({ page }, use) => {
    const list = []
    page.on('request', (r) => list.push(new URL(r.url()).host))
    await use(list)
  },
})

export { expect }

export async function fillForm(page, v) {
  await page.locator('#c-name').fill(v.name)
  await page.locator('#c-email').fill(v.email)
  if (v.company !== undefined) await page.locator('#c-company').fill(v.company)
  await page.locator('#c-workflow').fill(v.workflow)
}

export const validValues = (tag) => ({
  name: 'Asha Rao',
  email: uniqueEmail(tag),
  company: 'Example Bank',
  workflow: 'Reconciling statements by hand every Friday.\nTwo people, four hours.',
})
