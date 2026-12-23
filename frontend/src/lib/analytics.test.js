// GA4 loader, track() consent gate and personal-data guard (task 005).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canTrack,
  deleteGaCookies,
  initAnalytics,
  isAnalyticsAvailable,
  itemId,
  resolveConfig,
  sanitizeParams,
  sanitizeUrl,
  startAnalytics,
  stopAnalytics,
  track,
} from './analytics.js'
import { getBannerState, writeConsent } from './consent.js'
import { TEST_ID, calls, events, gtagScript, resetAnalytics } from '../test/analyticsHelpers.js'

beforeEach(() => resetAnalytics())
afterEach(() => resetAnalytics({ measurementId: '' }))

describe('config', () => {
  it('production build: default ID G-PQNK9BQCCX from site.js', () => {
    expect(resolveConfig({ DEV: false })).toEqual({ measurementId: 'G-PQNK9BQCCX', debug: false })
  })

  it('VITE_GA_MEASUREMENT_ID overrides it; empty disables analytics', () => {
    expect(resolveConfig({ DEV: false, VITE_GA_MEASUREMENT_ID: 'G-OTHER123' }).measurementId).toBe('G-OTHER123')
    expect(resolveConfig({ DEV: false, VITE_GA_MEASUREMENT_ID: '' }).measurementId).toBe('')
    expect(resolveConfig({ DEV: false, VITE_GA_MEASUREMENT_ID: 'not-an-id' }).measurementId).toBe('')
  })

  it('off in vite dev unless VITE_GA_DEBUG=1', () => {
    expect(resolveConfig({ DEV: true }).measurementId).toBe('')
    expect(resolveConfig({ DEV: true, VITE_GA_DEBUG: '1' })).toEqual({
      measurementId: 'G-PQNK9BQCCX',
      debug: true,
    })
  })

  it('the unit-test build itself has analytics off', () => {
    expect(resolveConfig(import.meta.env).measurementId).toBe('')
  })
})

describe('track() without consent', () => {
  it.each([
    ['no choice', null],
    ['declined', 'denied'],
  ])('%s: no-op, nothing queued, no script', (_label, choice) => {
    if (choice) writeConsent(choice)
    expect(canTrack()).toBe(false)
    expect(track('cta_click', { cta_id: 'book_call', location: 'hero' })).toBe(false)
    expect(window.dataLayer).toBeUndefined()
    expect(gtagScript()).toBeNull()
  })

  it('granted but analytics disabled (empty ID): no-op', () => {
    resetAnalytics({ measurementId: '' })
    writeConsent('granted')
    expect(isAnalyticsAvailable()).toBe(false)
    expect(track('cta_click', { cta_id: 'x' })).toBe(false)
    expect(startAnalytics()).toBe(false)
    expect(window.dataLayer).toBeUndefined()
    expect(gtagScript()).toBeNull()
  })
})

describe('track() with consent', () => {
  beforeEach(() => writeConsent('granted'))

  it('sends the event with its params', () => {
    expect(track('cta_click', { cta_id: 'book_call', location: 'hero' })).toBe(true)
    expect(events()).toEqual([['event', 'cta_click', { cta_id: 'book_call', location: 'hero' }]])
  })

  it.each(['name', 'email', 'company', 'workflow', 'message', 'user_email', 'company_name', 'phone'])(
    'PII guard: drops the whole event when a param key is %j',
    (key) => {
      expect(track('form_submit_success', { form_id: 'contact', [key]: 'x' })).toBe(false)
      expect(events()).toEqual([])
    },
  )

  it.each([
    ['an email-like value', { item_id: 'asha@example.com' }],
    ['free text over 100 characters', { item_id: 'x'.repeat(101) }],
    ['an object value', { item_id: { nested: 1 } }],
    ['a bad key', { 'Item ID': 'x' }],
  ])('PII guard: drops the event for %s', (_label, params) => {
    expect(track('nav_click', params)).toBe(false)
    expect(events()).toEqual([])
  })

  it('rejects malformed event names', () => {
    expect(track('Bad Event', {})).toBe(false)
    expect(sanitizeParams('ok_event', ['array'])).toBeNull()
  })

  it('field NAMES as a value are fine (form_validation_error)', () => {
    expect(track('form_validation_error', { form_id: 'contact', fields: 'name,email' })).toBe(true)
  })
})

describe('startAnalytics / initAnalytics', () => {
  it('injects gtag.js via createElement with consent default and the privacy config', () => {
    writeConsent('granted')
    window.history.replaceState(null, '', '/?utm_source=li&email=a%40b.co#contact')
    expect(startAnalytics()).toBe(true)
    const script = gtagScript()
    expect(script.tagName).toBe('SCRIPT')
    expect(script.async).toBe(true)
    expect(script.src).toBe(`https://www.googletagmanager.com/gtag/js?id=${TEST_ID}`)
    expect(script.textContent).toBe('')
    const [consent, js, config] = calls()
    expect(consent).toEqual([
      'consent',
      'default',
      { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' },
    ])
    expect(js[0]).toBe('js')
    expect(config[0]).toBe('config')
    expect(config[1]).toBe(TEST_ID)
    expect(config[2]).toMatchObject({
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: 'http://localhost:3000/?utm_source=li',
    })
    // a second start does not add a second script
    startAnalytics()
    expect(document.querySelectorAll('#ga-gtag')).toHaveLength(1)
    window.history.replaceState(null, '', '/')
  })

  it('initAnalytics: no choice -> banner opens, nothing loaded', () => {
    initAnalytics()
    expect(getBannerState().open).toBe(true)
    expect(gtagScript()).toBeNull()
    expect(window.dataLayer).toBeUndefined()
  })

  it('initAnalytics: previously granted -> loads gtag on page load, no banner', () => {
    writeConsent('granted')
    initAnalytics()
    expect(gtagScript()).not.toBeNull()
    expect(getBannerState().open).toBe(false)
  })

  it('initAnalytics: previously denied -> nothing loaded, no banner', () => {
    writeConsent('denied')
    initAnalytics()
    expect(gtagScript()).toBeNull()
    expect(getBannerState().open).toBe(false)
  })

  it('initAnalytics with analytics disabled: no banner at all', () => {
    resetAnalytics({ measurementId: '' })
    initAnalytics()
    expect(getBannerState().open).toBe(false)
  })
})

describe('stopAnalytics / deleteGaCookies', () => {
  it('declining after accepting: consent update denied, kill switch, _ga* cookies deleted', () => {
    vi.useFakeTimers()
    writeConsent('granted')
    startAnalytics()
    document.cookie = '_ga=GA1.1.123.456; path=/'
    document.cookie = `_ga_TEST12345=GS1.1.789; path=/`
    document.cookie = 'unrelated=keep; path=/'
    writeConsent('denied')
    stopAnalytics()
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'denied' }])
    expect(window[`ga-disable-${TEST_ID}`]).toBe(true)
    expect(document.cookie).toBe('unrelated=keep')
    expect(track('cta_click', { cta_id: 'book_call' })).toBe(false)
    vi.runAllTimers()
    vi.useRealTimers()
  })

  it('tries the host and every parent domain', () => {
    const writes = []
    const doc = {
      get cookie() {
        return '_ga=1; _ga_ABC=2; other=3'
      },
      set cookie(v) {
        writes.push(v)
      },
    }
    expect(deleteGaCookies(doc, 'www.frontierdeploy.co')).toEqual(['_ga', '_ga_ABC'])
    const domains = writes.filter((w) => w.startsWith('_ga=')).map((w) => /domain=([^;]+)/.exec(w)?.[1] ?? null)
    expect(domains).toEqual([null, 'www.frontierdeploy.co', '.www.frontierdeploy.co', 'frontierdeploy.co', '.frontierdeploy.co'])
    expect(writes.every((w) => /max-age=0; path=\//.test(w))).toBe(true)
    expect(writes.some((w) => w.startsWith('other='))).toBe(false)
  })
})

describe('helpers', () => {
  it('sanitizeUrl keeps only utm_* params without "@" and drops the fragment', () => {
    expect(sanitizeUrl('https://frontierdeploy.co/cookies?name=Asha&utm_medium=x#c-list')).toBe(
      'https://frontierdeploy.co/cookies?utm_medium=x',
    )
    expect(sanitizeUrl('https://frontierdeploy.co/?utm_source=a@b.co')).toBe('https://frontierdeploy.co/')
  })

  it('itemId slugs hrefs', () => {
    expect(itemId('#ai-strategy')).toBe('ai-strategy')
    expect(itemId('/terms')).toBe('terms')
    expect(itemId('/')).toBe('home')
  })
})
