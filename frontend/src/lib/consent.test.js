// Analytics opt-out record in localStorage and the Cookie settings panel
// open-state store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONSENT_KEY,
  clearOptOut,
  closeCookieSettings,
  getSettingsState,
  isOptedOut,
  openCookieSettings,
  readOptOut,
  resetSettingsForTests,
  subscribeSettings,
  writeOptOut,
} from './consent.js'

beforeEach(() => {
  window.localStorage.clear()
  resetSettingsForTests()
})
afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('opt-out storage', () => {
  it('uses the key fadc-consent-v1', () => {
    expect(CONSENT_KEY).toBe('fadc-consent-v1')
  })

  it('nothing stored -> not opted out', () => {
    expect(readOptOut()).toBeNull()
    expect(isOptedOut()).toBe(false)
  })

  it('writeOptOut stores denied with an ISO timestamp, and reads it back', () => {
    const now = new Date('2026-12-23T10:00:00.000Z')
    writeOptOut(now)
    expect(JSON.parse(window.localStorage.getItem(CONSENT_KEY))).toEqual({
      value: 'denied',
      ts: '2026-12-23T10:00:00.000Z',
    })
    expect(readOptOut()).toEqual({ value: 'denied', ts: '2026-12-23T10:00:00.000Z' })
    expect(isOptedOut()).toBe(true)
  })

  it('writes nothing else to storage', () => {
    writeOptOut()
    expect(window.localStorage.length).toBe(1)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('clearOptOut removes the record (opting back in)', () => {
    writeOptOut()
    clearOptOut()
    expect(window.localStorage.length).toBe(0)
    expect(isOptedOut()).toBe(false)
  })

  it.each([
    ['not JSON', '{oops'],
    ['unknown value', '{"value":"maybe","ts":"x"}'],
    ['bare string', '"denied"'],
    ['legacy granted record', '{"value":"granted","ts":"2026-12-23T10:00:00.000Z"}'],
  ])('a record that is not an opt-out (%s) counts as not opted out', (_label, raw) => {
    window.localStorage.setItem(CONSENT_KEY, raw)
    expect(readOptOut()).toBeNull()
    expect(isOptedOut()).toBe(false)
  })

  it('blocked storage: reads as not opted out and writing does not throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    expect(isOptedOut()).toBe(false)
    expect(() => writeOptOut()).not.toThrow()
    expect(() => clearOptOut()).not.toThrow()
  })
})

describe('Cookie settings panel state', () => {
  it('is closed by default; opening and closing notify and return the opener', () => {
    expect(getSettingsState()).toEqual({ open: false })
    const listener = vi.fn()
    const unsubscribe = subscribeSettings(listener)
    const opener = document.createElement('button')
    openCookieSettings(opener)
    expect(getSettingsState()).toEqual({ open: true })
    expect(closeCookieSettings()).toBe(opener)
    expect(getSettingsState().open).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
  })
})
