// Pure helpers for the contact form: client validation that mirrors the
// server rules (requirements.md "API contract", security.md SR-5/SR-6), the
// canonical-message rendering rule (AC-4, AC-33, SR-55) and response
// classification (design.md §3.1). No DOM or React here, so it can be unit
// tested on its own.

import { contactForm } from '../data/site.js'

export const ENDPOINT = '/api/enquiries'
export const CLIENT_TIMEOUT_MS = 15000

// Server limits in Unicode code points, after NFC + trim.
export const LIMITS = { name: 100, email: 254, company: 200, workflow: 5000 }
export const FIELD_ORDER = ['name', 'email', 'company', 'workflow']
export const COUNTER_THRESHOLD = 500

const msg = contactForm.errors

// Canonical 400 messages per key. The form renders a server message only if
// it is exactly one of these strings for that key.
export const CANONICAL_FIELD_ERRORS = {
  name: Object.values(msg.name),
  email: Object.values(msg.email),
  company: Object.values(msg.company),
  workflow: Object.values(msg.workflow),
}

// Character rules, identical to backend/src/validation.js (SR-5, AC-7):
//   CONTROL  = C0, DEL and C1 controls            (CONTROL_RE)
//   BIDI     = U+2028/U+2029, bidi embeddings/overrides U+202A-U+202E,
//              isolates U+2066-U+2069, LRM U+200E, RLM U+200F, ALM U+061C
//                                                  (BIDI_RE)
//   WORKFLOW = controls except \t \n \r          (WORKFLOW_CONTROL_RE)
// Like the server, they are tested on the NFC value BEFORE trimming, so a
// trailing tab or vertical tab is caught too.
// Built from escaped strings: as a regex literal, esbuild emits raw
// U+2028/U+2029 (JS line terminators) and breaks the bundle.
const CONTROL = '\\u0000-\\u001f\\u007f-\\u009f'
const BIDI = '\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069\\u200e\\u200f\\u061c'
const SINGLE_LINE_FORBIDDEN = new RegExp(`[${CONTROL}${BIDI}]`, 'u')
const WORKFLOW_FORBIDDEN = new RegExp(
  '[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]',
  'u',
)

// Conservative dot-atom addr-spec (SR-6): no quotes, spaces, <>,;:()\ ;
// LDH domain labels with an alphabetic or punycode TLD.
const LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/
const LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
const TLD_RE = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/

export function normalise(value) {
  return typeof value === 'string' ? value.normalize('NFC').trim() : ''
}

export function codePoints(value) {
  return Array.from(value).length
}

export function isValidEmail(address) {
  const at = address.lastIndexOf('@')
  if (at <= 0 || at !== address.indexOf('@')) return false
  const local = address.slice(0, at)
  const domain = address.slice(at + 1)
  if (local.length > 64 || !LOCAL_RE.test(local)) return false
  const labels = domain.split('.')
  if (labels.length < 2) return false
  if (!labels.every((label) => LABEL_RE.test(label))) return false
  return TLD_RE.test(labels[labels.length - 1])
}

function nfc(value) {
  return typeof value === 'string' ? value.normalize('NFC') : ''
}

// Returns the message for one field, or null when the value is valid.
// The check order per field is the server's (backend/src/validation.js), so
// the same input gets the same message on both sides.
export function validateField(key, raw) {
  const full = nfc(raw) // untrimmed, for the character rules
  const value = full.trim()
  switch (key) {
    case 'name':
      if (!value) return msg.name.required
      if (SINGLE_LINE_FORBIDDEN.test(full)) return msg.name.invalidChars
      if (codePoints(value) > LIMITS.name) return msg.name.tooLong
      return null
    case 'email':
      if (!value) return msg.email.required
      if (codePoints(value) > LIMITS.email) return msg.email.tooLong
      if (SINGLE_LINE_FORBIDDEN.test(full) || !isValidEmail(value)) return msg.email.invalid
      return null
    case 'company':
      if (!value) return null
      if (SINGLE_LINE_FORBIDDEN.test(full)) return msg.company.invalidChars
      if (codePoints(value) > LIMITS.company) return msg.company.tooLong
      return null
    case 'workflow':
      // Server order: required, length, then characters.
      if (!value) return msg.workflow.required
      if (codePoints(value) > LIMITS.workflow) return msg.workflow.tooLong
      if (WORKFLOW_FORBIDDEN.test(full)) return msg.workflow.invalidChars
      return null
    default:
      return null
  }
}

// { field: message } for every invalid field, in DOM order.
export function validateEnquiry(values) {
  const errors = {}
  for (const key of FIELD_ORDER) {
    const error = validateField(key, values[key])
    if (error) errors[key] = error
  }
  return errors
}

// AC-4 / AC-33 rendering rule: a server message is shown only if it exactly
// matches a canonical string for that key. Otherwise the form uses its own
// copy: the client-side verdict for the current value, else the field's
// first (generic) message. Server text outside the list is never rendered.
export function fieldMessageFromServer(key, serverMessage, value) {
  const allowed = CANONICAL_FIELD_ERRORS[key]
  if (!allowed) return null
  if (typeof serverMessage === 'string' && allowed.includes(serverMessage)) {
    return serverMessage
  }
  return validateField(key, value) || allowed[0]
}

// The JSON body is exactly the five contract keys, all strings (AC-1).
export function buildPayload(values) {
  return {
    name: normalise(values.name),
    email: normalise(values.email),
    company: normalise(values.company),
    workflow: normalise(values.workflow),
    website: typeof values.website === 'string' ? values.website : '',
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Maps a finished HTTP response to a form outcome (design.md §3.1 order:
// 2xx, 400 with JSON errors, 429, >= 500 or non-JSON, other 4xx).
//   { kind: 'success' }
//   { kind: 'fields', fieldErrors: {key: message} }
//   { kind: 'alert', alert: 'rateLimited' | 'serverError' | 'generic' }
// `json` is the parsed body, or undefined when the body was not JSON.
export function classifyResponse(status, json, values) {
  if (status >= 200 && status < 300) return { kind: 'success' }

  if (status === 400 && isPlainObject(json) && isPlainObject(json.errors)) {
    const fieldErrors = {}
    for (const key of FIELD_ORDER) {
      if (Object.prototype.hasOwnProperty.call(json.errors, key)) {
        fieldErrors[key] = fieldMessageFromServer(key, json.errors[key], values[key])
      }
    }
    if (Object.keys(fieldErrors).length > 0) {
      return { kind: 'fields', fieldErrors }
    }
    return { kind: 'alert', alert: 'generic' }
  }

  if (status === 429) return { kind: 'alert', alert: 'rateLimited' }
  if (status >= 500 || json === undefined) return { kind: 'alert', alert: 'serverError' }
  return { kind: 'alert', alert: 'generic' }
}

// Remaining-characters hint for the workflow (design.md §4.1). Counts UTF-16
// units like the browser's maxlength does; null when the hint is hidden.
export function counterText(value) {
  const left = LIMITS.workflow - value.length
  if (left > COUNTER_THRESHOLD) return null
  const c = contactForm.counter
  if (left <= 0) return c.none
  if (left === 1) return c.one
  return c.many.replace('{n}', left.toLocaleString('en'))
}
