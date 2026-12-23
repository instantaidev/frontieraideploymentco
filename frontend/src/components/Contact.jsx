import { useEffect, useRef, useState } from 'react'
import { company, contactForm } from '../data/site.js'
import {
  CLIENT_TIMEOUT_MS,
  ENDPOINT,
  FIELD_ORDER,
  LIMITS,
  buildPayload,
  classifyResponse,
  counterText,
  validateEnquiry,
  validateField,
} from '../lib/enquiry.js'
import EmailText from './EmailText.jsx'

const EMPTY = { name: '', email: '', company: '', workflow: '', website: '' }

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

// POSTs the payload and maps every outcome, including network failure and the
// client timeout, to a form outcome. Never throws. Returns null only when the
// request was aborted because the form unmounted.
async function send(payload, values, budgetMs, abortRef) {
  const abort = new AbortController()
  abortRef.current = abort
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    abort.abort()
  }, Math.max(budgetMs, 1000))

  try {
    let response
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: abort.signal,
      })
    } catch {
      if (timedOut) return { kind: 'alert', alert: 'timeout' }
      if (abort.signal.aborted) return null
      return { kind: 'alert', alert: isOffline() ? 'offline' : 'unreachable' }
    }

    // AC-3 keys on 2xx; the body (the new id) is not needed.
    if (response.ok) return { kind: 'success' }

    let json
    const type = response.headers.get('content-type') || ''
    if (/^application\/json\b/i.test(type)) {
      try {
        json = JSON.parse(await response.text())
      } catch {
        if (timedOut) return { kind: 'alert', alert: 'timeout' }
        if (abort.signal.aborted) return null
        json = undefined
      }
    }
    return classifyResponse(response.status, json, values)
  } finally {
    clearTimeout(timer)
    if (abortRef.current === abort) abortRef.current = null
  }
}

function Contact() {
  const [values, setValues] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState(false)
  const [alert, setAlert] = useState(null) // { key, attempt }
  const [focusRequest, setFocusRequest] = useState(null) // { key, attempt }

  const abortRef = useRef(null)
  const inFlightRef = useRef(false)
  const attemptRef = useRef(0)
  const mountedRef = useRef(false)
  const fieldRefs = {
    name: useRef(null),
    email: useRef(null),
    company: useRef(null),
    workflow: useRef(null),
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  // Focus moves after the commit, so the field's aria-invalid and error are
  // already in place when the screen reader reads it (AC-4).
  useEffect(() => {
    if (focusRequest) fieldRefs[focusRequest.key].current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest])

  const focusFirst = (fieldErrors, attempt) => {
    const key = FIELD_ORDER.find((k) => fieldErrors[k])
    if (key) setFocusRequest({ key, attempt })
  }

  const onChange = (event) => {
    const { name, value } = event.target
    setValues((current) => ({ ...current, [name]: value }))
    if (success) setSuccess(false)
    // A field that shows an error is re-validated on every input.
    if (errors[name]) {
      const error = validateField(name, value)
      setErrors((current) => {
        const next = { ...current }
        if (error) next[name] = error
        else delete next[name]
        return next
      })
    }
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    // Synchronous in-flight guard: double clicks and repeated Enter send
    // nothing while a request is open (AC-2).
    if (inFlightRef.current) return

    const snapshot = values
    const attempt = ++attemptRef.current
    setSuccess(false)
    setAlert(null)

    const clientErrors = validateEnquiry(snapshot)
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors)
      focusFirst(clientErrors, attempt)
      return
    }

    inFlightRef.current = true
    setErrors({})
    setBusy(true)

    let outcome
    try {
      outcome = await send(buildPayload(snapshot), snapshot, CLIENT_TIMEOUT_MS, abortRef)
    } catch {
      outcome = { kind: 'alert', alert: 'generic' }
    }

    if (!mountedRef.current || outcome === null) return
    inFlightRef.current = false
    setBusy(false)

    if (outcome.kind === 'success') {
      setValues(EMPTY)
      setErrors({})
      setSuccess(true)
    } else if (outcome.kind === 'fields') {
      setErrors(outcome.fieldErrors)
      focusFirst(outcome.fieldErrors, attempt)
    } else {
      setAlert({ key: outcome.alert, attempt })
    }
  }

  const describedBy = (...ids) => ids.filter(Boolean).join(' ') || undefined

  const fieldProps = (key) => ({
    id: `c-${key}`,
    name: key,
    className: 'input',
    value: values[key],
    onChange,
    readOnly: busy,
    maxLength: LIMITS[key],
    placeholder: contactForm.fields[key].placeholder,
    ref: fieldRefs[key],
    'aria-invalid': errors[key] ? 'true' : undefined,
  })

  const fieldError = (key) =>
    errors[key] ? (
      <p className="field-error" id={`c-${key}-error`}>
        {errors[key]}
      </p>
    ) : null

  const counter = counterText(values.workflow)
  const alertCopy = alert ? contactForm.alerts[alert.key] : null
  const labels = contactForm.fields
  const notice = contactForm.privacyNotice

  return (
    <section className="contact" id="contact">
      <div className="shell">
        <div className="section-intro">
          <span className="eyebrow">Contact us</span>
          <h2 className="section-title contact-title" id="contact-title">
            Tell us the workflow
          </h2>
          <p className="contact-lede">
            One paragraph is enough. An engineer — not a salesperson — replies within two
            working days, usually with questions.
          </p>
        </div>

        <div className="contact-grid">
          <div>
            <div className="contact-details">
              <div className="contact-detail">
                <p className="contact-detail-label">Email</p>
                <a href={`mailto:${company.email}`}>{company.email}</a>
              </div>
              <div className="contact-detail">
                <p className="contact-detail-label">Web</p>
                <a href={company.siteUrl}>{company.site}</a>
              </div>
            </div>
          </div>

          <form
            className="contact-form"
            noValidate
            aria-labelledby="contact-title"
            onSubmit={onSubmit}
          >
            <div className="field">
              <label htmlFor="c-name">{labels.name.label}</label>
              <input
                {...fieldProps('name')}
                type="text"
                autoComplete="name"
                autoCapitalize="words"
                required
                aria-describedby={describedBy(errors.name && 'c-name-error')}
              />
              {fieldError('name')}
            </div>
            <div className="field">
              <label htmlFor="c-email">{labels.email.label}</label>
              <input
                {...fieldProps('email')}
                type="email"
                autoComplete="email"
                autoCapitalize="off"
                spellCheck={false}
                required
                aria-describedby={describedBy(errors.email && 'c-email-error')}
              />
              {fieldError('email')}
            </div>
            <div className="field">
              <label htmlFor="c-company">
                {labels.company.label}{' '}
                <span className="field-optional">{contactForm.optionalMarker}</span>
              </label>
              <input
                {...fieldProps('company')}
                type="text"
                autoComplete="organization"
                aria-describedby={describedBy(errors.company && 'c-company-error')}
              />
              {fieldError('company')}
            </div>
            <div className="field">
              <label htmlFor="c-workflow">{labels.workflow.label}</label>
              <textarea
                {...fieldProps('workflow')}
                rows="4"
                required
                aria-describedby={describedBy(
                  errors.workflow && 'c-workflow-error',
                  counter && 'c-workflow-count',
                )}
              />
              {fieldError('workflow')}
              {counter && (
                <p className="field-hint" id="c-workflow-count">
                  {counter}
                </p>
              )}
            </div>

            <div className="hp-field" aria-hidden="true">
              <label htmlFor="c-website">{contactForm.honeypotLabel}</label>
              <input
                id="c-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={values.website}
                onChange={onChange}
                readOnly={busy}
              />
            </div>

            <div className="contact-feedback">
              <div role="status" className="contact-status">
                {success && <p className="contact-sent">{contactForm.success}</p>}
              </div>
              <div role="alert" className="contact-status">
                {alertCopy && (
                  <p className="contact-error" key={alert.attempt}>
                    <strong>{alertCopy.lead}</strong> <EmailText text={alertCopy.body} />
                  </p>
                )}
              </div>
            </div>

            <div className="contact-submit">
              <button
                type="submit"
                className="btn btn-primary"
                aria-disabled={busy ? 'true' : undefined}
              >
                {busy ? contactForm.buttonBusy : contactForm.buttonIdle}
              </button>
            </div>

            <p className="contact-privacy" id="c-privacy">
              {notice.before}
              <a href="/privacy" target="_blank" rel="noopener">
                {notice.link}
                <span className="visually-hidden">{notice.newTab}</span>
              </a>
              {notice.after}
            </p>
          </form>
        </div>
      </div>
    </section>
  )
}

export default Contact
