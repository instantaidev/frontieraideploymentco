// LinkedIn Insight Tag loader (on by default, same opt-out as GA) and the
// conversion helper.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  INSIGHT_SRC,
  canTrackLinkedIn,
  deleteLinkedInCookies,
  initLinkedIn,
  isLinkedInAvailable,
  resolveLinkedInConfig,
  startLinkedIn,
  stopLinkedIn,
  trackLinkedInConversion,
} from './linkedin.js'
import { initTracking, isTrackingAvailable, stopTracking, startTracking } from './tracking.js'
import { writeOptOut } from './consent.js'
import { linkedinConversions } from '../data/site.js'
import { TEST_PARTNER, gtagScript, insightScript, resetAnalytics } from '../test/analyticsHelpers.js'

beforeEach(() => resetAnalytics({ measurementId: '', partnerId: TEST_PARTNER }))
afterEach(() => resetAnalytics({ measurementId: '' }))

describe('config', () => {
  it('production build: partner ID 10659660 from site.js', () => {
    expect(resolveLinkedInConfig({ DEV: false })).toEqual({ partnerId: '10659660' })
  })

  it('VITE_LINKEDIN_PARTNER_ID overrides it; empty or invalid disables the tag', () => {
    expect(resolveLinkedInConfig({ DEV: false, VITE_LINKEDIN_PARTNER_ID: '123' }).partnerId).toBe('123')
    expect(resolveLinkedInConfig({ DEV: false, VITE_LINKEDIN_PARTNER_ID: '' }).partnerId).toBe('')
    expect(resolveLinkedInConfig({ DEV: false, VITE_LINKEDIN_PARTNER_ID: 'abc"' }).partnerId).toBe('')
  })

  it('off in vite dev unless VITE_GA_DEBUG=1 or VITE_LINKEDIN_DEBUG=1', () => {
    expect(resolveLinkedInConfig({ DEV: true }).partnerId).toBe('')
    expect(resolveLinkedInConfig({ DEV: true, VITE_GA_DEBUG: '1' }).partnerId).toBe('10659660')
    expect(resolveLinkedInConfig({ DEV: true, VITE_LINKEDIN_DEBUG: '1' }).partnerId).toBe('10659660')
  })

  it('the unit-test build itself has the tag off', () => {
    expect(resolveLinkedInConfig(import.meta.env).partnerId).toBe('')
  })

  it('no conversion IDs are configured yet', () => {
    expect(linkedinConversions).toEqual({ formSubmitSuccess: null, bookCallClick: null, emailClick: null })
  })
})

describe('on visit', () => {
  it('sets the partner globals, the lintrk queue stub and injects insight.min.js (async)', () => {
    initLinkedIn()
    expect(window._linkedin_partner_id).toBe(TEST_PARTNER)
    expect(window._linkedin_data_partner_ids).toEqual([TEST_PARTNER])
    expect(typeof window.lintrk).toBe('function')
    expect(window.lintrk.q).toEqual([])
    window.lintrk('track', { conversion_id: 1 })
    expect(window.lintrk.q).toEqual([['track', { conversion_id: 1 }]])
    const script = insightScript()
    expect(script.src).toBe(INSIGHT_SRC)
    expect(script.async).toBe(true)
    expect(script.parentNode).toBe(document.head)
    expect(canTrackLinkedIn()).toBe(true)
  })

  it('keeps an existing lintrk and never pushes the partner ID or injects twice', () => {
    const existing = vi.fn()
    window.lintrk = existing
    startLinkedIn()
    startLinkedIn()
    expect(window.lintrk).toBe(existing)
    expect(window._linkedin_data_partner_ids).toEqual([TEST_PARTNER])
    expect(document.querySelectorAll('script#li-insight')).toHaveLength(1)
  })

  it('disabled (empty partner ID): nothing is set or loaded', () => {
    resetAnalytics({ measurementId: '', partnerId: '' })
    initLinkedIn()
    expect(isLinkedInAvailable()).toBe(false)
    expect(startLinkedIn()).toBe(false)
    expect(insightScript()).toBeNull()
    expect(window.lintrk).toBeUndefined()
    expect(window._linkedin_data_partner_ids).toBeUndefined()
  })
})

describe('opted out', () => {
  it('opted out earlier: nothing loads on the page and its first-party cookies are deleted', () => {
    writeOptOut()
    document.cookie = 'li_fat_id=abc; path=/'
    initLinkedIn()
    expect(insightScript()).toBeNull()
    expect(window.lintrk).toBeUndefined()
    expect(window._linkedin_data_partner_ids).toBeUndefined()
    expect(document.cookie).toBe('')
  })

  it('opting out empties the partner queue, blocks conversions and future loads, deletes li cookies', () => {
    vi.useFakeTimers()
    try {
      initLinkedIn()
      document.cookie = 'li_fat_id=abc; path=/'
      document.cookie = 'li_sugr=def; path=/'
      document.cookie = 'unrelated=keep; path=/'
      writeOptOut()
      stopLinkedIn()
      expect(window._linkedin_data_partner_ids).toEqual([])
      expect(document.cookie).toBe('unrelated=keep')
      expect(canTrackLinkedIn()).toBe(false)
      const queued = window.lintrk.q.length
      expect(trackLinkedInConversion(123)).toBe(false)
      expect(window.lintrk.q).toHaveLength(queued)
      // a cookie written back by a request in flight is swept again
      document.cookie = 'li_fat_id=again; path=/'
      vi.advanceTimersByTime(1000)
      expect(document.cookie).toBe('unrelated=keep')
    } finally {
      vi.useRealTimers()
    }
    // next page view (fresh document): still opted out, nothing injected
    insightScript().remove()
    initLinkedIn()
    expect(insightScript()).toBeNull()
  })

  it('turning back on restores the partner ID and loads the tag', () => {
    writeOptOut()
    initLinkedIn()
    window.localStorage.clear()
    expect(startLinkedIn()).toBe(true)
    expect(window._linkedin_data_partner_ids).toEqual([TEST_PARTNER])
    expect(insightScript().src).toBe(INSIGHT_SRC)
    expect(canTrackLinkedIn()).toBe(true)
  })

  it('deleteLinkedInCookies only touches li_fat_id and li_sugr', () => {
    document.cookie = 'li_fat_id=1; path=/'
    document.cookie = 'li_sugr=2; path=/'
    document.cookie = '_ga=3; path=/'
    expect(deleteLinkedInCookies().sort()).toEqual(['li_fat_id', 'li_sugr'])
    expect(document.cookie).toBe('_ga=3')
  })
})

describe('trackLinkedInConversion', () => {
  it('sends only the conversion ID when configured and tracking is on', () => {
    initLinkedIn()
    expect(trackLinkedInConversion(4567)).toBe(true)
    expect(trackLinkedInConversion('890')).toBe(true)
    expect(window.lintrk.q).toEqual([
      ['track', { conversion_id: 4567 }],
      ['track', { conversion_id: 890 }],
    ])
  })

  it('no-op without an ID (null, empty, non-numeric)', () => {
    initLinkedIn()
    for (const id of [null, undefined, '', 'abc', 'a@b.co', {}, -1]) {
      expect(trackLinkedInConversion(id)).toBe(false)
    }
    expect(trackLinkedInConversion(linkedinConversions.formSubmitSuccess)).toBe(false)
    expect(window.lintrk.q).toEqual([])
  })

  it('no-op when the tag is disabled or not started', () => {
    expect(trackLinkedInConversion(123)).toBe(false) // not started
    resetAnalytics({ measurementId: '', partnerId: '' })
    startLinkedIn()
    expect(trackLinkedInConversion(123)).toBe(false)
    expect(window.lintrk).toBeUndefined()
  })
})

describe('tracking.js: one switch for GA and LinkedIn', () => {
  it('init loads both; stop/start applies to both', () => {
    resetAnalytics({ partnerId: TEST_PARTNER })
    expect(isTrackingAvailable()).toBe(true)
    initTracking()
    expect(gtagScript()).not.toBeNull()
    expect(insightScript()).not.toBeNull()
    writeOptOut()
    stopTracking()
    expect(window._linkedin_data_partner_ids).toEqual([])
    expect(canTrackLinkedIn()).toBe(false)
    window.localStorage.clear()
    startTracking()
    expect(canTrackLinkedIn()).toBe(true)
  })

  it('available when only one tracker is configured; not when neither is', () => {
    resetAnalytics({ measurementId: '', partnerId: TEST_PARTNER })
    expect(isTrackingAvailable()).toBe(true)
    resetAnalytics({ partnerId: '' })
    expect(isTrackingAvailable()).toBe(true)
    resetAnalytics({ measurementId: '', partnerId: '' })
    expect(isTrackingAvailable()).toBe(false)
  })
})
