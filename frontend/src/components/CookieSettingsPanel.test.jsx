// Analytics on load + Cookie settings opt-out panel: no banner, GA loads on
// the first visit, "Cookie settings" opens a small dialog that opts out
// (stops tracking, deletes _ga* cookies, persists) or turns analytics back on.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import CookieSettingsPanel from './CookieSettingsPanel.jsx'
import Footer from './Footer.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import { initAnalytics, track } from '../lib/analytics.js'
import { CONSENT_KEY, isOptedOut, writeOptOut } from '../lib/consent.js'
import { TEST_ID, calls, events, gtagScript, resetAnalytics } from '../test/analyticsHelpers.js'

function Page() {
  return (
    <>
      <a href="#first">First page link</a>
      <Footer />
      <CookieSettingsPanel />
    </>
  )
}

function setup() {
  act(() => initAnalytics())
  const user = userEvent.setup()
  const utils = render(<Page />)
  const panel = () => screen.queryByRole('dialog', { name: 'Cookie settings' })
  const settings = () => screen.getByRole('button', { name: 'Cookie settings' })
  return { user, panel, settings, ...utils }
}

beforeEach(() => resetAnalytics())
afterEach(() => resetAnalytics({ measurementId: '' }))

describe('first visit', () => {
  it('loads gtag.js straight away, shows no banner or panel, stores nothing', () => {
    const { panel } = setup()
    expect(gtagScript()?.src).toBe(`https://www.googletagmanager.com/gtag/js?id=${TEST_ID}`)
    expect(panel()).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.queryByRole('button', { name: /accept/i })).toBeNull()
    expect(window.localStorage.length).toBe(0)
    expect(track('cta_click', { cta_id: 'book_call', location: 'hero' })).toBe(true)
  })
})

describe('Cookie settings panel', () => {
  it('opens as a labelled dialog that says analytics is on, with focus moved into it', async () => {
    const { user, panel, settings } = setup()
    expect(settings()).toHaveAttribute('aria-haspopup', 'dialog')
    await user.click(settings())
    const dialog = panel()
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveAccessibleDescription('Google Analytics is on.')
    expect(within(dialog).getByRole('link', { name: 'Cookie Policy' })).toHaveAttribute('href', '/cookies')
    expect(within(dialog).getByRole('button', { name: 'Opt out of analytics' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Turn analytics back on' })).toBeNull()
  })

  it('Opt out: stores denied, stops tracking, deletes _ga cookies; panel says off', async () => {
    const { user, panel, settings } = setup()
    document.cookie = '_ga=GA1.1.1.2; path=/'
    document.cookie = '_ga_TEST12345=GS1.1.3; path=/'
    await user.click(settings())
    const optOut = within(panel()).getByRole('button', { name: 'Opt out of analytics' })
    await user.click(optOut)

    expect(isOptedOut()).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(CONSENT_KEY)).value).toBe('denied')
    expect(document.cookie).toBe('')
    expect(window[`ga-disable-${TEST_ID}`]).toBe(true)
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'denied' }])
    const before = events().length
    expect(track('cta_click', { cta_id: 'book_call', location: 'footer' })).toBe(false)
    expect(events()).toHaveLength(before)

    expect(panel()).toHaveTextContent('Google Analytics is off.')
    // same button element, new label, keeps focus
    expect(optOut).toHaveAccessibleName('Turn analytics back on')
    expect(optOut).toHaveFocus()
  })

  it('Turn analytics back on: removes the record, re-enables gtag and track()', async () => {
    const { user, panel, settings } = setup()
    await user.click(settings())
    await user.click(within(panel()).getByRole('button', { name: 'Opt out of analytics' }))
    await user.click(within(panel()).getByRole('button', { name: 'Turn analytics back on' }))
    expect(isOptedOut()).toBe(false)
    expect(window.localStorage.length).toBe(0)
    expect(window[`ga-disable-${TEST_ID}`]).toBe(false)
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'granted' }])
    expect(track('cta_click', { cta_id: 'book_call', location: 'footer' })).toBe(true)
    expect(panel()).toHaveTextContent('Google Analytics is on.')
  })

  it('opted out on load: nothing loads; turning back on injects gtag.js with the full config', async () => {
    writeOptOut()
    const { user, panel, settings } = setup()
    expect(gtagScript()).toBeNull()
    expect(window.dataLayer).toBeUndefined()
    await user.click(settings())
    expect(panel()).toHaveAccessibleDescription('Google Analytics is off.')
    await user.click(within(panel()).getByRole('button', { name: 'Turn analytics back on' }))
    expect(gtagScript()?.src).toBe(`https://www.googletagmanager.com/gtag/js?id=${TEST_ID}`)
    expect(calls()[0]).toEqual([
      'consent',
      'default',
      { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' },
    ])
    expect(calls().find(([kind]) => kind === 'config')[1]).toBe(TEST_ID)
  })

  it('Close and Escape close it without changing anything; focus returns to the opener', async () => {
    const { user, panel, settings } = setup()
    await user.click(settings())
    await user.click(within(panel()).getByRole('button', { name: 'Close' }))
    expect(panel()).toBeNull()
    expect(settings()).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(panel()).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(panel()).toBeNull()
    expect(settings()).toHaveFocus()
    expect(isOptedOut()).toBe(false)
  })

  it('keyboard: Tab moves through the link and both buttons (focus not trapped)', async () => {
    const { user, panel, settings } = setup()
    await user.click(settings())
    await user.tab()
    expect(within(panel()).getByRole('link', { name: 'Cookie Policy' })).toHaveFocus()
    await user.tab()
    expect(within(panel()).getByRole('button', { name: 'Opt out of analytics' })).toHaveFocus()
    await user.tab()
    expect(within(panel()).getByRole('button', { name: 'Close' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(panel()).toBeNull()
  })
})

describe('Cookie settings button', () => {
  it('is in the footer Legal column and on /cookies', () => {
    act(() => initAnalytics())
    render(
      <>
        <Footer linkBase="/" />
        <CookiePolicy />
      </>,
    )
    const legal = screen.getByRole('heading', { level: 2, name: 'Legal' }).closest('.footer-col')
    expect(within(legal).getByRole('button', { name: 'Cookie settings' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Cookie settings' })).toHaveLength(2)
  })

  it('analytics disabled (empty ID): no Cookie settings button, nothing loaded', () => {
    resetAnalytics({ measurementId: '' })
    const { panel } = setup()
    expect(panel()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cookie settings' })).toBeNull()
    expect(gtagScript()).toBeNull()
  })
})
