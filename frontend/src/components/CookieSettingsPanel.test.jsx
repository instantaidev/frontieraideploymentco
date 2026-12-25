// Analytics on load + Cookie settings opt-out panel: no banner, GA loads on
// the first visit, "Cookie settings" opens a small dialog that opts out
// (stops tracking, deletes _ga* cookies, persists) or turns analytics back on.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import CookieSettingsPanel from './CookieSettingsPanel.jsx'
import Footer from './Footer.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import { track } from '../lib/analytics.js'
import { INSIGHT_SRC, canTrackLinkedIn } from '../lib/linkedin.js'
import { initTracking } from '../lib/tracking.js'
import { CONSENT_KEY, isOptedOut, writeOptOut } from '../lib/consent.js'
import {
  TEST_ID,
  TEST_PARTNER,
  calls,
  events,
  gtagScript,
  insightScript,
  resetAnalytics,
} from '../test/analyticsHelpers.js'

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
  act(() => initTracking())
  const user = userEvent.setup()
  const utils = render(<Page />)
  const panel = () => screen.queryByRole('dialog', { name: 'Cookie settings' })
  const settings = () => screen.getByRole('button', { name: 'Cookie settings' })
  return { user, panel, settings, ...utils }
}

beforeEach(() => resetAnalytics({ partnerId: TEST_PARTNER }))
afterEach(() => resetAnalytics({ measurementId: '' }))

describe('first visit', () => {
  it('loads gtag.js and insight.min.js straight away, shows no banner or panel, stores nothing', () => {
    const { panel } = setup()
    expect(gtagScript()?.src).toBe(`https://www.googletagmanager.com/gtag/js?id=${TEST_ID}`)
    expect(insightScript()?.src).toBe(INSIGHT_SRC)
    expect(window._linkedin_data_partner_ids).toEqual([TEST_PARTNER])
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
    expect(dialog).toHaveAccessibleDescription('Analytics and LinkedIn tracking are on.')
    expect(within(dialog).getByRole('link', { name: 'Cookie Policy' })).toHaveAttribute('href', '/cookies')
    expect(within(dialog).getByRole('button', { name: 'Opt out of tracking' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Turn tracking back on' })).toBeNull()
  })

  it('Opt out: stores denied, stops GA and LinkedIn, deletes _ga and li cookies; panel says off', async () => {
    const { user, panel, settings } = setup()
    document.cookie = '_ga=GA1.1.1.2; path=/'
    document.cookie = '_ga_TEST12345=GS1.1.3; path=/'
    document.cookie = 'li_fat_id=abc; path=/'
    await user.click(settings())
    const optOut = within(panel()).getByRole('button', { name: 'Opt out of tracking' })
    await user.click(optOut)

    expect(isOptedOut()).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(CONSENT_KEY)).value).toBe('denied')
    expect(document.cookie).toBe('')
    expect(window[`ga-disable-${TEST_ID}`]).toBe(true)
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'denied' }])
    const before = events().length
    expect(track('cta_click', { cta_id: 'book_call', location: 'footer' })).toBe(false)
    expect(events()).toHaveLength(before)
    expect(window._linkedin_data_partner_ids).toEqual([])
    expect(canTrackLinkedIn()).toBe(false)

    expect(panel()).toHaveTextContent('Analytics and LinkedIn tracking are off.')
    // same button element, new label, keeps focus
    expect(optOut).toHaveAccessibleName('Turn tracking back on')
    expect(optOut).toHaveFocus()
  })

  it('Turn tracking back on: removes the record, re-enables gtag and track()', async () => {
    const { user, panel, settings } = setup()
    await user.click(settings())
    await user.click(within(panel()).getByRole('button', { name: 'Opt out of tracking' }))
    await user.click(within(panel()).getByRole('button', { name: 'Turn tracking back on' }))
    expect(isOptedOut()).toBe(false)
    expect(window.localStorage.length).toBe(0)
    expect(window[`ga-disable-${TEST_ID}`]).toBe(false)
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'granted' }])
    expect(track('cta_click', { cta_id: 'book_call', location: 'footer' })).toBe(true)
    expect(window._linkedin_data_partner_ids).toEqual([TEST_PARTNER])
    expect(canTrackLinkedIn()).toBe(true)
    expect(panel()).toHaveTextContent('Analytics and LinkedIn tracking are on.')
  })

  it('opted out on load: nothing loads; turning back on injects gtag.js with the full config', async () => {
    writeOptOut()
    const { user, panel, settings } = setup()
    expect(gtagScript()).toBeNull()
    expect(insightScript()).toBeNull()
    expect(window.dataLayer).toBeUndefined()
    await user.click(settings())
    expect(panel()).toHaveAccessibleDescription('Analytics and LinkedIn tracking are off.')
    await user.click(within(panel()).getByRole('button', { name: 'Turn tracking back on' }))
    expect(gtagScript()?.src).toBe(`https://www.googletagmanager.com/gtag/js?id=${TEST_ID}`)
    expect(insightScript()?.src).toBe(INSIGHT_SRC)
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
    expect(within(panel()).getByRole('button', { name: 'Opt out of tracking' })).toHaveFocus()
    await user.tab()
    expect(within(panel()).getByRole('button', { name: 'Close' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(panel()).toBeNull()
  })
})

describe('Cookie settings button', () => {
  it('is in the footer Legal column and on /cookies', () => {
    act(() => initTracking())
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
    resetAnalytics({ measurementId: '', partnerId: '' })
    const { panel } = setup()
    expect(panel()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cookie settings' })).toBeNull()
    expect(gtagScript()).toBeNull()
    expect(insightScript()).toBeNull()
  })

  it('LinkedIn only (no GA ID): the button and panel still work and cover LinkedIn', async () => {
    resetAnalytics({ measurementId: '', partnerId: TEST_PARTNER })
    const { user, panel, settings } = setup()
    expect(insightScript()).not.toBeNull()
    await user.click(settings())
    await user.click(within(panel()).getByRole('button', { name: 'Opt out of tracking' }))
    expect(window._linkedin_data_partner_ids).toEqual([])
    expect(canTrackLinkedIn()).toBe(false)
  })
})
