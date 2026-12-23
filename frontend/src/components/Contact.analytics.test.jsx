// Contact form analytics (task 005): form_start, form_validation_error,
// form_submit_success, form_submit_error. Only field NAMES and an error kind
// leave the page, never a value.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Contact from './Contact.jsx'
import { writeConsent } from '../lib/consent.js'
import { events, resetAnalytics } from '../test/analyticsHelpers.js'

const VALUES = {
  name: 'Asha Rao',
  email: 'asha@example-bank.test',
  company: 'Example Bank',
  workflow: 'Reconciling statements by hand every Friday.',
}

function setup() {
  const user = userEvent.setup()
  render(<Contact />)
  const fields = {
    name: screen.getByLabelText('Name'),
    email: screen.getByLabelText('Work email'),
    company: screen.getByLabelText(/Company/),
    workflow: screen.getByLabelText('The workflow'),
  }
  const button = screen.getByRole('button', { name: /Send it over|Sending/ })
  return { user, fields, button }
}

async function fill(user, fields) {
  for (const [key, value] of Object.entries(VALUES)) await user.type(fields[key], value)
}

function expectNoValuesSent() {
  const sent = JSON.stringify(events())
  for (const value of Object.values(VALUES)) expect(sent).not.toContain(value)
  expect(sent).not.toContain('@')
}

beforeEach(() => {
  resetAnalytics()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }))))
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetAnalytics({ measurementId: '' })
})

describe('with consent', () => {
  beforeEach(() => writeConsent('granted'))

  it('form_start once on first field focus; validation errors name fields only', async () => {
    const { user, fields, button } = setup()
    await user.click(fields.name)
    await user.click(fields.email)
    await user.click(button)
    expect(events()).toEqual([
      ['event', 'form_start', { form_id: 'contact' }],
      ['event', 'form_validation_error', { form_id: 'contact', source: 'client', fields: 'name,email,workflow' }],
    ])
  })

  it('form_submit_success on 2xx, with no field values', async () => {
    const { user, fields, button } = setup()
    await fill(user, fields)
    await user.click(button)
    await screen.findByText(/Thanks/)
    expect(events().map((e) => e[1])).toEqual(['form_start', 'form_submit_success'])
    expectNoValuesSent()
  })

  it.each([
    ['429', () => Promise.resolve(new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } })), 'rate_limited'],
    ['503', () => Promise.resolve(new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })), 'server'],
    ['network failure', () => Promise.reject(new TypeError('Failed to fetch')), 'network'],
  ])('form_submit_error on %s -> error_kind %s', async (_label, impl, kind) => {
    fetch.mockImplementation(impl)
    const { user, fields, button } = setup()
    await fill(user, fields)
    await user.click(button)
    await screen.findByText(/not sent/)
    expect(events().at(-1)).toEqual(['event', 'form_submit_error', { form_id: 'contact', error_kind: kind }])
    expectNoValuesSent()
  })
})

describe('without consent', () => {
  it('sends nothing', async () => {
    const { user, fields, button } = setup()
    await fill(user, fields)
    await user.click(button)
    await screen.findByText(/Thanks/)
    expect(window.dataLayer).toBeUndefined()
  })
})
