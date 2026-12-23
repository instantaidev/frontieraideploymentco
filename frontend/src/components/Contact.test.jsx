// Contact form behaviour (AC-1 to AC-8, AC-13 markup, AC-33 rendering, AC-S6
// client side). fetch is faked; the real network flow is in e2e/.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Contact from './Contact.jsx'
import { company, contactForm } from '../data/site.js'
import { CANONICAL_FIELD_ERRORS } from '../lib/enquiry.js'

const E = contactForm.errors
const A = contactForm.alerts
const SUCCESS = 'Thanks — your message has reached our engineers. We reply within two working days.'

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let fetchMock
beforeEach(() => {
  fetchMock = vi.fn(() => Promise.resolve(json(201, { id: '6f1c1a8e-0000-4000-8000-000000000000' })))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup() {
  const user = userEvent.setup()
  const utils = render(<Contact />)
  const form = utils.container.querySelector('form')
  const fields = {
    name: screen.getByLabelText('Name'),
    email: screen.getByLabelText('Work email'),
    company: screen.getByLabelText(/Company/),
    workflow: screen.getByLabelText('The workflow'),
  }
  const button = screen.getByRole('button', { name: /Send it over|Sending/ })
  const status = utils.container.querySelector('[role="status"]')
  const alertRegion = utils.container.querySelector('[role="alert"]')
  return { user, form, fields, button, status, alertRegion, ...utils }
}

async function fillValid(user, fields, overrides = {}) {
  const v = {
    name: 'Asha Rao',
    email: 'asha@example.com',
    company: 'Example Bank',
    workflow: 'Reconciling statements by hand every Friday.',
    ...overrides,
  }
  for (const [k, value] of Object.entries(v)) {
    if (value) await user.type(fields[k], value)
  }
  return v
}

const flush = () => act(async () => {})

describe('initial markup', () => {
  it('form is novalidate and labelled by the section heading', () => {
    const { form } = setup()
    expect(form).toHaveAttribute('novalidate')
    expect(form).toHaveAttribute('aria-labelledby', 'contact-title')
    expect(document.getElementById('contact-title')).toHaveTextContent('Tell us the workflow')
  })

  it('AC-7: required / type / maxlength / autocomplete match the server rules', () => {
    const { fields } = setup()
    expect(fields.name).toBeRequired()
    expect(fields.name).toHaveAttribute('maxlength', '100')
    expect(fields.name).toHaveAttribute('autocomplete', 'name')
    expect(fields.email).toBeRequired()
    expect(fields.email).toHaveAttribute('type', 'email')
    expect(fields.email).toHaveAttribute('maxlength', '254')
    expect(fields.email).toHaveAttribute('autocomplete', 'email')
    expect(fields.company).not.toBeRequired()
    expect(fields.company).toHaveAttribute('maxlength', '200')
    expect(fields.company).toHaveAttribute('autocomplete', 'organization')
    expect(screen.getByText('(optional)')).toBeInTheDocument()
    expect(fields.workflow).toBeRequired()
    expect(fields.workflow).toHaveAttribute('maxlength', '5000')
  })

  it('AC-6: both live regions exist and are empty from mount', () => {
    const { status, alertRegion } = setup()
    expect(status).toBeInTheDocument()
    expect(alertRegion).toBeInTheDocument()
    expect(status).toBeEmptyDOMElement()
    expect(alertRegion).toBeEmptyDOMElement()
  })

  it('AC-13: honeypot is off-screen markup, aria-hidden wrapper, tabindex -1, autocomplete off', () => {
    const { container } = setup()
    const hp = container.querySelector('input[name="website"]')
    expect(hp).toHaveAttribute('tabindex', '-1')
    expect(hp).toHaveAttribute('autocomplete', 'off')
    expect(hp).toHaveAttribute('type', 'text')
    const wrapper = hp.closest('.hp-field')
    expect(wrapper).toHaveAttribute('aria-hidden', 'true')
    // not exposed to assistive tech
    expect(screen.queryByLabelText('Website')).toBeInTheDocument() // label exists for markup validity
    expect(screen.queryByRole('textbox', { name: 'Website' })).toBeNull()
  })

  it('AC-13 / design §6: keyboard path skips the honeypot', async () => {
    const { user, fields, button } = setup()
    const order = []
    await user.click(fields.name)
    order.push(document.activeElement)
    for (let i = 0; i < 5; i += 1) {
      await user.tab()
      order.push(document.activeElement)
    }
    expect(order.slice(0, 5)).toEqual([fields.name, fields.email, fields.company, fields.workflow, button])
    expect(order[5]).toHaveAttribute('href', '/privacy')
  })

  it('AC-8: privacy notice sits directly below the submit button and opens /privacy in a new tab, announced', () => {
    const { button } = setup()
    const submitWrap = button.closest('.contact-submit')
    const notice = submitWrap.nextElementSibling
    expect(notice).toHaveClass('contact-privacy')
    expect(notice).toHaveTextContent(
      'We use these details only to reply to your enquiry; our privacy policy (opens in a new tab) explains how we store them.',
    )
    const link = within(notice).getByRole('link', { name: 'privacy policy (opens in a new tab)' })
    expect(link).toHaveAttribute('href', '/privacy')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toMatch(/noopener/)
    expect(link.querySelector('.visually-hidden')).toHaveTextContent('(opens in a new tab)')
  })

  it('button is idle, not disabled, not aria-disabled', () => {
    const { button } = setup()
    expect(button).toHaveTextContent('Send it over')
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).not.toBeDisabled()
    expect(button).toHaveAttribute('type', 'submit')
  })
})

describe('AC-7 client-side validation (before any request)', () => {
  it('empty submit: no request, inline errors, aria-invalid + aria-describedby, focus on first invalid', async () => {
    const { user, button, fields, alertRegion, status } = setup()
    await user.click(button)
    expect(fetchMock).not.toHaveBeenCalled()
    for (const [key, msg] of [
      ['name', E.name.required],
      ['email', E.email.required],
      ['workflow', E.workflow.required],
    ]) {
      expect(fields[key]).toHaveAttribute('aria-invalid', 'true')
      expect(fields[key]).toHaveAttribute('aria-describedby', `c-${key}-error`)
      expect(document.getElementById(`c-${key}-error`)).toHaveTextContent(msg)
      expect(fields[key]).toHaveAccessibleDescription(msg)
    }
    expect(fields.company).not.toHaveAttribute('aria-invalid')
    expect(fields.company).not.toHaveAttribute('aria-describedby')
    expect(fields.name).toHaveFocus()
    expect(alertRegion).toBeEmptyDOMElement()
    expect(status).toBeEmptyDOMElement()
  })

  it('no errors are shown before the first submit (typing / blur alone)', async () => {
    const { user, fields, container } = setup()
    await user.type(fields.email, 'bad')
    await user.tab()
    expect(container.querySelector('.field-error')).toBeNull()
    expect(fields.email).not.toHaveAttribute('aria-invalid')
  })

  it('invalid email -> email message, focus moves to email, values kept', async () => {
    const { user, button, fields } = setup()
    await fillValid(user, fields, { email: 'not-an-email' })
    await user.click(button)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(fields.email).toHaveAccessibleDescription(E.email.invalid)
    expect(fields.email).toHaveFocus()
    expect(fields.email).toHaveValue('not-an-email')
    expect(fields.name).toHaveValue('Asha Rao')
  })

  it('pasted over-length name and control characters use the canonical copy', async () => {
    const { user, button, fields } = setup()
    await fillValid(user, fields)
    fireEvent.change(fields.name, { target: { value: 'a'.repeat(101) } })
    await user.click(button)
    expect(fields.name).toHaveAccessibleDescription(E.name.tooLong)
    // <input type=text> strips CR/LF itself, so use a bidi override (U+202E).
    fireEvent.change(fields.name, { target: { value: `abc${String.fromCodePoint(0x202e)}def` } })
    expect(fields.name).toHaveAccessibleDescription(E.name.invalidChars)
    fireEvent.change(fields.company, { target: { value: 'c'.repeat(201) } })
    await user.click(button)
    expect(fields.company).toHaveAccessibleDescription(E.company.tooLong)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an error clears as soon as the field becomes valid (re-validated on input)', async () => {
    const { user, button, fields } = setup()
    await user.click(button)
    expect(fields.name).toHaveAttribute('aria-invalid', 'true')
    await user.type(fields.name, 'A')
    expect(fields.name).not.toHaveAttribute('aria-invalid')
    expect(document.getElementById('c-name-error')).toBeNull()
    expect(fields.email).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('AC-1 request', () => {
  it('a valid submit sends exactly one POST to /api/enquiries with exactly the five keys', async () => {
    const { user, button, fields } = setup()
    await fillValid(user, fields, { name: '  Asha Rao  ' })
    await user.click(button)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/enquiries')
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(init.credentials).toBe('same-origin')
    const body = JSON.parse(init.body)
    expect(Object.keys(body).sort()).toEqual(
      ['company', 'email', 'name', 'website', 'workflow'].sort(),
    )
    expect(body).toEqual({
      name: 'Asha Rao',
      email: 'asha@example.com',
      company: 'Example Bank',
      workflow: 'Reconciling statements by hand every Friday.',
      website: '',
    })
  })

  it('company may be empty: still sent as ""', async () => {
    const { user, button, fields } = setup()
    await fillValid(user, fields, { company: '' })
    await user.click(button)
    await flush()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).company).toBe('')
  })

  it('a filled honeypot is sent as-is (server decides)', async () => {
    const { user, button, fields, container } = setup()
    await fillValid(user, fields)
    fireEvent.change(container.querySelector('input[name="website"]'), { target: { value: 'http://spam' } })
    await user.click(button)
    await flush()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).website).toBe('http://spam')
  })
})

describe('AC-2 in-flight state', () => {
  it('aria-disabled (not disabled), "Sending…", readOnly fields, focus stays on the button', async () => {
    const pending = deferred()
    fetchMock.mockImplementation(() => pending.promise)
    const { user, button, fields } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveTextContent('Sending…')
    for (const f of Object.values(fields)) expect(f).toHaveAttribute('readonly')
    expect(document.activeElement).toBe(button)
    await act(async () => pending.resolve(json(201, { id: 'x' })))
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).toHaveTextContent('Send it over')
    expect(document.activeElement).toBe(button)
  })

  it('double-click sends exactly one request', async () => {
    const pending = deferred()
    fetchMock.mockImplementation(() => pending.promise)
    const { user, button, fields } = setup()
    await fillValid(user, fields)
    await user.dblClick(button)
    await user.click(button)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve(json(201, { id: 'x' })))
  })

  it('repeated Enter / submit events send exactly one request', async () => {
    const pending = deferred()
    fetchMock.mockImplementation(() => pending.promise)
    const { user, button, fields, form } = setup()
    await fillValid(user, fields)
    button.focus()
    await user.keyboard('{Enter}{Enter}{Enter}')
    fireEvent.submit(form)
    fireEvent.submit(form)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve(json(201, { id: 'x' })))
  })

  it('the guard is synchronous: two submits in the same tick send one', async () => {
    const pending = deferred()
    fetchMock.mockImplementation(() => pending.promise)
    const { user, fields, form } = setup()
    await fillValid(user, fields)
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve(json(201, { id: 'x' })))
  })
})

describe('AC-3 success', () => {
  it('only after 2xx: OQ-9 copy in role=status, fields cleared', async () => {
    const pending = deferred()
    fetchMock.mockImplementation(() => pending.promise)
    const { user, button, fields, status, alertRegion } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(status).toBeEmptyDOMElement()
    expect(screen.queryByText(/Thanks/)).toBeNull()
    await act(async () => pending.resolve(json(201, { id: 'x' })))
    expect(status).toHaveTextContent(SUCCESS)
    expect(alertRegion).toBeEmptyDOMElement()
    for (const f of Object.values(fields)) expect(f).toHaveValue('')
  })

  it('a 2xx with a non-JSON body still counts as success', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })),
    )
    const { user, button, fields, status } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(status).toHaveTextContent(SUCCESS)
  })

  it('the success message clears when the user types again', async () => {
    const { user, button, fields, status } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(status).toHaveTextContent(SUCCESS)
    await user.type(fields.name, 'B')
    expect(status).toBeEmptyDOMElement()
  })
})

describe('AC-4 / AC-33 server field errors', () => {
  it('400 field errors: inline, aria-invalid, aria-describedby, focus on first invalid (DOM order), values kept', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json(400, { errors: { workflow: E.workflow.tooLong, email: E.email.invalid } })),
    )
    const { user, button, fields, status, alertRegion } = setup()
    const v = await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(fields.email).toHaveAttribute('aria-invalid', 'true')
    expect(fields.email).toHaveAccessibleDescription(E.email.invalid)
    expect(fields.workflow).toHaveAttribute('aria-invalid', 'true')
    expect(fields.workflow).toHaveAccessibleDescription(E.workflow.tooLong)
    expect(fields.name).not.toHaveAttribute('aria-invalid')
    expect(fields.email).toHaveFocus()
    for (const [k, value] of Object.entries(v)) expect(fields[k]).toHaveValue(value)
    expect(status).toBeEmptyDOMElement()
    expect(alertRegion).toBeEmptyDOMElement()
  })

  const allCanonical = Object.entries(CANONICAL_FIELD_ERRORS).flatMap(([key, list]) =>
    list.map((message) => [key, message]),
  )
  it.each(allCanonical)('canonical %s message is rendered as-is: %s', async (key, message) => {
    fetchMock.mockImplementation(() => Promise.resolve(json(400, { errors: { [key]: message } })))
    const { user, button, fields } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(document.getElementById(`c-${key}-error`).textContent).toBe(message)
    expect(fields[key]).toHaveFocus()
  })

  it('a non-canonical server string ("<b>x</b>") is never rendered; own copy is used', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json(400, { errors: { name: '<b>x</b>', company: 'Your input "Acme" is bad' } })),
    )
    const { user, button, fields, container } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    // name value is valid client-side -> first generic message for the key
    expect(document.getElementById('c-name-error').textContent).toBe(E.name.required)
    expect(document.getElementById('c-company-error').textContent).toBe(E.company.tooLong)
    expect(container.innerHTML).not.toContain('<b>x</b>')
    expect(container.textContent).not.toContain('<b>x</b>')
    expect(container.textContent).not.toContain('is bad')
    expect(container.querySelector('b')).toBeNull()
  })

})

describe('AC-5 / AC-S6 non-success outcomes', () => {
  const emailLink = (region) => within(region).getByRole('link', { name: company.email })

  const cases = [
    ['429', () => json(429, { error: 'rate_limited' }, { 'retry-after': '600' }), 'rateLimited'],
    ['500 JSON', () => json(500, { error: 'internal' }), 'serverError'],
    ['503 JSON', () => json(503, { error: 'unavailable' }), 'serverError'],
    ['502 HTML from LB', () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }), 'serverError'],
    ['404 non-JSON', () => new Response('Not Found', { status: 404 }), 'serverError'],
    ['400 non-JSON', () => new Response('nope', { status: 400 }), 'serverError'],
    ['500 malformed JSON', () => new Response('{', { status: 500, headers: { 'content-type': 'application/json' } }), 'serverError'],
    ['403', () => json(403, { error: 'forbidden' }), 'generic'],
    ['413', () => json(413, { error: 'too_large' }), 'generic'],
    ['415', () => json(415, { error: 'unsupported_media_type' }), 'generic'],
    ['400 body', () => json(400, { errors: { body: 'The request could not be read.' } }), 'generic'],
  ]

  it.each(cases)('%s -> %s alert, values kept, no Thanks', async (_d, response, key) => {
    fetchMock.mockImplementation(() => Promise.resolve(response()))
    const { user, button, fields, alertRegion, status } = setup()
    const v = await fillValid(user, fields)
    await user.click(button)
    await flush()
    const copy = A[key]
    expect(alertRegion).toHaveTextContent(copy.lead)
    expect(alertRegion.querySelector('strong')).toHaveTextContent(copy.lead)
    if (copy.body.includes('{email}')) {
      expect(emailLink(alertRegion)).toHaveAttribute('href', `mailto:${company.email}`)
    }
    expect(status).toBeEmptyDOMElement()
    expect(screen.queryByText(/Thanks/)).toBeNull()
    for (const [k, value] of Object.entries(v)) expect(fields[k]).toHaveValue(value)
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).toHaveFocus()
  })

  it('network failure while online -> unreachable copy with mailto', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    const { user, button, fields, alertRegion } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(alertRegion).toHaveTextContent('We could not reach our server.')
    expect(emailLink(alertRegion)).toHaveAttribute('href', `mailto:${company.email}`)
  })

  it('network failure while offline -> offline copy', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { user, button, fields, alertRegion } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(alertRegion).toHaveTextContent('Your device appears to be offline.')
  })

  it('client timeout at 15 s -> timeout copy, request aborted', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let signal
    fetchMock.mockImplementation((_url, init) => {
      signal = init.signal
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { container } = render(<Contact />)
    const alertRegion = container.querySelector('[role="alert"]')
    await user.type(screen.getByLabelText('Name'), 'Asha')
    await user.type(screen.getByLabelText('Work email'), 'a@example.com')
    await user.type(screen.getByLabelText('The workflow'), 'w')
    await user.click(screen.getByRole('button', { name: 'Send it over' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_000)
    })
    expect(alertRegion).toBeEmptyDOMElement()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500)
    })
    expect(signal.aborted).toBe(true)
    expect(alertRegion).toHaveTextContent('Your message may not have been sent.')
    expect(alertRegion).toHaveTextContent('Our server took too long to respond.')
    expect(screen.queryByText(/Thanks/)).toBeNull()
  })

  it('AC-6: two identical errors in a row are re-announced (alert content node is replaced)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json(500, { error: 'internal' })))
    const { user, button, fields, alertRegion } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    const first = alertRegion.firstElementChild
    expect(first).toHaveTextContent(A.serverError.lead)
    await user.click(button)
    await flush()
    const second = alertRegion.firstElementChild
    expect(second).toHaveTextContent(A.serverError.lead)
    expect(second).not.toBe(first)
    expect(first.isConnected).toBe(false)
  })

  it('the alert is cleared at the start of the next attempt', async () => {
    const pending = deferred()
    fetchMock
      .mockImplementationOnce(() => Promise.resolve(json(503, { error: 'unavailable' })))
      .mockImplementationOnce(() => pending.promise)
    const { user, button, fields, alertRegion } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(alertRegion).not.toBeEmptyDOMElement()
    await user.click(button)
    await flush()
    expect(alertRegion).toBeEmptyDOMElement()
    await act(async () => pending.resolve(json(201, { id: 'x' })))
  })

  it('expected failures do not log to console.error', async () => {
    const spy = vi.spyOn(console, 'error')
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')))
    const { user, button, fields } = setup()
    await fillValid(user, fields)
    await user.click(button)
    await flush()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('workflow counter', () => {
  it('appears only when 500 or fewer characters remain and is referenced by aria-describedby', async () => {
    const { fields } = setup()
    fireEvent.change(fields.workflow, { target: { value: 'w'.repeat(4499) } })
    expect(document.getElementById('c-workflow-count')).toBeNull()
    fireEvent.change(fields.workflow, { target: { value: 'w'.repeat(4500) } })
    expect(document.getElementById('c-workflow-count')).toHaveTextContent('500 characters left')
    expect(fields.workflow.getAttribute('aria-describedby')).toContain('c-workflow-count')
  })
})
