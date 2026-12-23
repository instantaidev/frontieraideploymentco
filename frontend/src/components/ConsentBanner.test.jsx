// Consent banner behaviour (task 005): nothing loads before Accept, Accept
// loads gtag.js, Decline (also after Accept) stops tracking and deletes the
// _ga* cookies, keyboard flow, "Cookie settings" reopen.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ConsentBanner from './ConsentBanner.jsx'
import Footer from './Footer.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import { initAnalytics, track } from '../lib/analytics.js'
import { readConsent } from '../lib/consent.js'
import { events, gtagScript, resetAnalytics } from '../test/analyticsHelpers.js'

function Page() {
  return (
    <>
      <ConsentBanner />
      <a href="#first">First page link</a>
      <Footer />
    </>
  )
}

function setup() {
  act(() => initAnalytics())
  const user = userEvent.setup()
  const utils = render(<Page />)
  const banner = () => screen.queryByRole('region', { name: 'Analytics cookies' })
  return { user, banner, ...utils }
}

beforeEach(() => resetAnalytics())
afterEach(() => resetAnalytics({ measurementId: '' }))

describe('first visit', () => {
  it('shows the banner, loads nothing, stores nothing', () => {
    const { banner } = setup()
    const region = banner()
    expect(region).toBeInTheDocument()
    expect(within(region).getByRole('link', { name: 'Cookie Policy' })).toHaveAttribute('href', '/cookies')
    const accept = within(region).getByRole('button', { name: 'Accept analytics' })
    const decline = within(region).getByRole('button', { name: 'Decline' })
    // equal prominence: identical classes
    expect(accept.className).toBe(decline.className)
    expect(gtagScript()).toBeNull()
    expect(window.dataLayer).toBeUndefined()
    expect(window.localStorage.length).toBe(0)
    expect(document.cookie).toBe('')
    expect(track('cta_click', { cta_id: 'book_call', location: 'hero' })).toBe(false)
  })

  it('does not steal focus on load and is the first Tab stop (not trapped)', async () => {
    const { user, banner } = setup()
    expect(document.body).toHaveFocus()
    await user.tab()
    expect(within(banner()).getByRole('link', { name: 'Cookie Policy' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Accept analytics' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Decline' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'First page link' })).toHaveFocus()
  })

  it('Escape does not dismiss it without a choice', async () => {
    const { user, banner } = setup()
    await user.tab()
    await user.keyboard('{Escape}')
    expect(banner()).toBeInTheDocument()
  })
})

describe('Accept', () => {
  it('stores granted, injects gtag.js, closes the banner, enables track()', async () => {
    const { user, banner } = setup()
    await user.tab() // Cookie Policy link
    await user.tab() // Accept analytics
    await user.keyboard('{Enter}')
    expect(readConsent().value).toBe('granted')
    expect(gtagScript()?.src).toBe('https://www.googletagmanager.com/gtag/js?id=G-TEST12345')
    expect(banner()).toBeNull()
    expect(track('cta_click', { cta_id: 'book_call', location: 'hero' })).toBe(true)
    expect(events().at(-1)).toEqual(['event', 'cta_click', { cta_id: 'book_call', location: 'hero' }])
  })
})

describe('Decline', () => {
  it('stores denied, loads nothing, sets no cookie', async () => {
    const { user, banner } = setup()
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    expect(readConsent().value).toBe('denied')
    expect(banner()).toBeNull()
    expect(gtagScript()).toBeNull()
    expect(window.dataLayer).toBeUndefined()
    expect(document.cookie).toBe('')
    expect(window.localStorage.length).toBe(1)
  })

  it('after Accept, via "Cookie settings": stops tracking, deletes _ga cookies, focus returns', async () => {
    const { user, banner } = setup()
    await user.click(screen.getByRole('button', { name: 'Accept analytics' }))
    document.cookie = '_ga=GA1.1.1.2; path=/'
    document.cookie = '_ga_TEST12345=GS1.1.3; path=/'

    const settings = screen.getByRole('button', { name: 'Cookie settings' })
    await user.click(settings)
    const region = banner()
    expect(region).toHaveFocus()
    expect(region).toHaveTextContent('Analytics is currently on.')

    await user.click(within(region).getByRole('button', { name: 'Decline' }))
    expect(readConsent().value).toBe('denied')
    expect(banner()).toBeNull()
    expect(document.cookie).toBe('')
    expect(window['ga-disable-G-TEST12345']).toBe(true)
    const before = events().length
    expect(track('cta_click', { cta_id: 'book_call', location: 'footer' })).toBe(false)
    expect(events()).toHaveLength(before)
    expect(settings).toHaveFocus()
  })
})

describe('Cookie settings', () => {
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

  it('a reopened banner closes on Escape without changing the choice', async () => {
    const { user, banner } = setup()
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    const settings = screen.getByRole('button', { name: 'Cookie settings' })
    await user.click(settings)
    expect(banner()).toHaveTextContent('Analytics is currently off.')
    await user.keyboard('{Escape}')
    expect(banner()).toBeNull()
    expect(readConsent().value).toBe('denied')
    expect(settings).toHaveFocus()
  })

  it('analytics disabled (empty ID): no banner and no Cookie settings button', () => {
    resetAnalytics({ measurementId: '' })
    const { banner } = setup()
    expect(banner()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cookie settings' })).toBeNull()
  })
})
