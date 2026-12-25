// LinkedIn conversions are wired where GA sends form_submit_success,
// cta_click(book_call) and contact_click(email). They are sent only when a
// conversion ID is configured in site.js, only the ID is sent, and never
// after an opt-out.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Contact from './Contact.jsx'
import CtaBand from './CtaBand.jsx'
import Footer from './Footer.jsx'
import Hero from './Hero.jsx'
import LegalHeader from './LegalHeader.jsx'
import Nav from './Nav.jsx'
import { linkedinConversions } from '../data/site.js'
import { writeOptOut } from '../lib/consent.js'
import { initLinkedIn } from '../lib/linkedin.js'
import { TEST_PARTNER, resetAnalytics } from '../test/analyticsHelpers.js'

const IDS = { formSubmitSuccess: 111, bookCallClick: 222, emailClick: 333 }
const queue = () => window.lintrk?.q ?? []
const sent = () => queue().map(([kind, data]) => [kind, data.conversion_id])

function stopNavigation() {
  // jsdom cannot navigate; keep the click, drop the default action.
  const block = (e) => {
    if (e.target.closest('a')) e.preventDefault()
  }
  document.addEventListener('click', block)
  return () => document.removeEventListener('click', block)
}

let unblock
beforeEach(() => {
  resetAnalytics({ measurementId: '', partnerId: TEST_PARTNER })
  Object.assign(linkedinConversions, IDS)
  unblock = stopNavigation()
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }))),
  )
})
afterEach(() => {
  unblock()
  vi.unstubAllGlobals()
  Object.assign(linkedinConversions, { formSubmitSuccess: null, bookCallClick: null, emailClick: null })
  resetAnalytics({ measurementId: '' })
})

describe('with conversion IDs configured', () => {
  it('every "Book a deployment call" CTA sends bookCallClick', async () => {
    initLinkedIn()
    const user = userEvent.setup()
    render(
      <>
        <Nav />
        <Hero />
        <CtaBand />
        <Footer />
        <LegalHeader />
      </>,
    )
    const ctas = screen.getAllByRole('link', { name: 'Book a deployment call' })
    expect(ctas).toHaveLength(5)
    for (const cta of ctas) await user.click(cta)
    expect(sent()).toEqual(Array(5).fill(['track', IDS.bookCallClick]))
  })

  it('email links send emailClick (CTA band, footer, contact section); the web link sends nothing', async () => {
    initLinkedIn()
    const user = userEvent.setup()
    render(
      <>
        <CtaBand />
        <Footer />
        <Contact />
      </>,
    )
    for (const link of document.querySelectorAll('a[href^="mailto:"]')) await user.click(link)
    expect(sent()).toEqual(Array(3).fill(['track', IDS.emailClick]))
    await user.click(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'frontierdeploy.co' }))
    expect(sent()).toHaveLength(3)
  })

  it('a sent contact form sends formSubmitSuccess with only the ID', async () => {
    initLinkedIn()
    const user = userEvent.setup()
    render(<Contact />)
    await user.type(screen.getByLabelText('Name'), 'Asha Rao')
    await user.type(screen.getByLabelText('Work email'), 'asha@example-bank.test')
    await user.type(screen.getByLabelText('The workflow'), 'Reconciling statements by hand.')
    await user.click(screen.getByRole('button', { name: /Send it over/ }))
    await screen.findByText(/Thanks/)
    expect(queue()).toEqual([['track', { conversion_id: IDS.formSubmitSuccess }]])
    expect(JSON.stringify(queue())).not.toMatch(/Asha|example-bank|Reconciling|@/)
  })

  it('opted out: nothing is sent', async () => {
    writeOptOut()
    initLinkedIn()
    const user = userEvent.setup()
    render(<Hero />)
    await user.click(screen.getByRole('link', { name: 'Book a deployment call' }))
    expect(window.lintrk).toBeUndefined()
  })
})

describe('without conversion IDs (current config)', () => {
  it('clicks send nothing to LinkedIn', async () => {
    Object.assign(linkedinConversions, { formSubmitSuccess: null, bookCallClick: null, emailClick: null })
    initLinkedIn()
    const user = userEvent.setup()
    render(<CtaBand />)
    for (const link of screen.getAllByRole('link')) await user.click(link)
    expect(queue()).toEqual([])
  })
})
