// Consent record in localStorage and the banner open-state store (task 005).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONSENT_KEY,
  closeBanner,
  getBannerState,
  hasGranted,
  openConsentSettings,
  readConsent,
  resetBannerForTests,
  showBannerIfUndecided,
  subscribeBanner,
  writeConsent,
} from './consent.js'

beforeEach(() => {
  window.localStorage.clear()
  resetBannerForTests()
})
afterEach(() => {
  window.localStorage.clear()
})

describe('consent storage', () => {
  it('uses the key fadc-consent-v1', () => {
    expect(CONSENT_KEY).toBe('fadc-consent-v1')
  })

  it('no stored choice -> null, not granted', () => {
    expect(readConsent()).toBeNull()
    expect(hasGranted()).toBe(false)
  })

  it.each(['granted', 'denied'])('stores %s with an ISO timestamp, and reads it back', (value) => {
    const now = new Date('2026-12-23T10:00:00.000Z')
    writeConsent(value, now)
    expect(JSON.parse(window.localStorage.getItem(CONSENT_KEY))).toEqual({
      value,
      ts: '2026-12-23T10:00:00.000Z',
    })
    expect(readConsent()).toEqual({ value, ts: '2026-12-23T10:00:00.000Z' })
    expect(hasGranted()).toBe(value === 'granted')
  })

  it('writes nothing else to storage', () => {
    writeConsent('denied')
    expect(window.localStorage.length).toBe(1)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('rejects values other than granted/denied', () => {
    expect(() => writeConsent('yes')).toThrow()
    expect(window.localStorage.length).toBe(0)
  })

  it.each([
    ['not JSON', '{oops'],
    ['unknown value', '{"value":"maybe","ts":"x"}'],
    ['bare string', '"granted"'],
  ])('an unreadable record (%s) counts as no choice', (_label, raw) => {
    window.localStorage.setItem(CONSENT_KEY, raw)
    expect(readConsent()).toBeNull()
    expect(hasGranted()).toBe(false)
  })

  it('blocked storage: reads as no choice and writing does not throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(readConsent()).toBeNull()
    expect(() => writeConsent('granted')).not.toThrow()
  })
})

describe('banner state', () => {
  it('opens on load only when there is no stored choice', () => {
    showBannerIfUndecided()
    expect(getBannerState()).toEqual({ open: true, reopened: false })
    closeBanner()
    writeConsent('denied')
    showBannerIfUndecided()
    expect(getBannerState().open).toBe(false)
  })

  it('"Cookie settings" reopens it and closing returns the opener', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeBanner(listener)
    const opener = document.createElement('button')
    openConsentSettings(opener)
    expect(getBannerState()).toEqual({ open: true, reopened: true })
    expect(closeBanner()).toBe(opener)
    expect(getBannerState().open).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
  })
})
