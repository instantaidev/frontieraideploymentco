// Unit tests for the pure contact-form helpers (AC-1, AC-4, AC-5, AC-7, AC-33).
import { describe, expect, it } from 'vitest'
import {
  CANONICAL_FIELD_ERRORS,
  ENDPOINT,
  LIMITS,
  buildPayload,
  classifyResponse,
  counterText,
  fieldMessageFromServer,
  isValidEmail,
  validateEnquiry,
  validateField,
} from './enquiry.js'
import { contactForm } from '../data/site.js'

const E = contactForm.errors
const valid = {
  name: 'Asha Rao',
  email: 'asha@example.com',
  company: '',
  workflow: 'Reconciling statements by hand.',
  website: '',
}

describe('AC-1 endpoint and payload', () => {
  it('posts to the same-origin relative path', () => {
    expect(ENDPOINT).toBe('/api/enquiries')
  })

  it('payload has exactly the five contract keys, all strings', () => {
    const p = buildPayload({ ...valid, name: '  Asha  ' })
    expect(Object.keys(p).sort()).toEqual(
      ['company', 'email', 'name', 'website', 'workflow'].sort(),
    )
    for (const v of Object.values(p)) expect(typeof v).toBe('string')
    expect(p.name).toBe('Asha')
    expect(p.website).toBe('')
  })

  it('payload NFC-normalises and keeps the honeypot value verbatim', () => {
    const p = buildPayload({ ...valid, name: 'René', website: ' bot ' })
    expect(p.name).toBe('René')
    expect(p.website).toBe(' bot ')
  })
})

describe('AC-7 client validation mirrors AC-9 limits', () => {
  it('limits match the server (code points)', () => {
    expect(LIMITS).toEqual({ name: 100, email: 254, company: 200, workflow: 5000 })
  })

  it.each([
    ['name', '', E.name.required],
    ['name', '   \t', E.name.required],
    ['name', 'a'.repeat(101), E.name.tooLong],
    ['name', 'a\r\nBcc: x@example.com', E.name.invalidChars],
    ['name', `abc${String.fromCodePoint(0x202e)}def`, E.name.invalidChars],
    ['email', '', E.email.required],
    ['email', 'not-an-email', E.email.invalid],
    ['email', 'x@y.co\nBcc:z@w.co', E.email.invalid],
    ['email', `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`, E.email.tooLong],
    ['company', 'c'.repeat(201), E.company.tooLong],
    ['company', 'Acme\nBcc: x', E.company.invalidChars],
    ['workflow', '', E.workflow.required],
    ['workflow', ' \n\n ', E.workflow.required],
    ['workflow', 'w'.repeat(5001), E.workflow.tooLong],
  ])('%s = %j -> canonical message', (key, value, expected) => {
    expect(validateField(key, value)).toBe(expected)
  })

  it.each([
    ['name', 'a'.repeat(100)],
    ['name', '😀'.repeat(100)], // 100 code points, 200 UTF-16 units
    ['company', ''],
    ['company', 'c'.repeat(200)],
    ['workflow', 'line one\nline two\tend'],
    ['workflow', 'w'.repeat(5000)],
    ['email', 'first.last+tag@sub.example.co.in'],
  ])('%s valid at the boundary', (key, value) => {
    expect(validateField(key, value)).toBeNull()
  })

  it('validateEnquiry returns errors in DOM order', () => {
    const errors = validateEnquiry({ name: '', email: 'bad', company: '', workflow: '' })
    expect(Object.keys(errors)).toEqual(['name', 'email', 'workflow'])
  })

  it.each(['a@b', 'a@@b.co', '"a b"@c.co', 'a@-b.co', 'a b@c.co', '<a@b.co>', 'a@b.c0'])(
    'rejects %s',
    (address) => expect(isValidEmail(address)).toBe(false),
  )
})

describe('AC-4 / AC-33 rendering rule', () => {
  it('a canonical server message is returned as-is', () => {
    for (const [key, list] of Object.entries(CANONICAL_FIELD_ERRORS)) {
      for (const message of list) {
        expect(fieldMessageFromServer(key, message, '')).toBe(message)
      }
    }
  })

  it('a non-canonical server string falls back to own copy', () => {
    expect(fieldMessageFromServer('name', '<b>x</b>', '')).toBe(E.name.required)
    expect(fieldMessageFromServer('email', '<b>x</b>', 'bad')).toBe(E.email.invalid)
    // valid value client-side -> first (generic) message for the key
    expect(fieldMessageFromServer('company', '<b>x</b>', 'Acme')).toBe(E.company.tooLong)
  })

  it('another key\'s canonical string is not accepted for this key', () => {
    expect(fieldMessageFromServer('name', E.email.required, '')).toBe(E.name.required)
  })
})

describe('AC-5 response classification order (design §3.1)', () => {
  it.each([
    [201, { id: 'x' }, { kind: 'success' }],
    [200, undefined, { kind: 'success' }],
    [400, { errors: { body: 'x' } }, { kind: 'alert', alert: 'generic' }],
    [400, undefined, { kind: 'alert', alert: 'serverError' }],
    [429, { error: 'rate_limited' }, { kind: 'alert', alert: 'rateLimited' }],
    [500, { error: 'internal' }, { kind: 'alert', alert: 'serverError' }],
    [502, undefined, { kind: 'alert', alert: 'serverError' }],
    [503, { error: 'unavailable' }, { kind: 'alert', alert: 'serverError' }],
    [404, undefined, { kind: 'alert', alert: 'serverError' }],
    [403, { error: 'forbidden' }, { kind: 'alert', alert: 'generic' }],
    [413, { error: 'too_large' }, { kind: 'alert', alert: 'generic' }],
    [415, { error: 'unsupported_media_type' }, { kind: 'alert', alert: 'generic' }],
  ])('%i %j', (status, json, expected) => {
    expect(classifyResponse(status, json, valid)).toEqual(expected)
  })

  it('400 with field keys -> fields', () => {
    expect(
      classifyResponse(400, { errors: { email: E.email.invalid } }, valid),
    ).toEqual({ kind: 'fields', fieldErrors: { email: E.email.invalid } })
  })
})

describe('workflow counter (design §4.1)', () => {
  it.each([
    [0, null],
    [4499, null],
    [4500, '500 characters left'],
    [4999, '1 character left'],
    [5000, 'No characters left'],
  ])('%i chars -> %j', (n, expected) => {
    expect(counterText('w'.repeat(n))).toBe(expected)
  })
})

describe('AC-7 character-rule parity with the server (backend validation BIDI_RE)', () => {
  // The backend rejects LRM, RLM and ALM in name/company (SR-5 bidi marks).
  // The client should flag the same characters before sending.
  it.each([
    ['U+200E LRM', '‎'],
    ['U+200F RLM', '‏'],
    ['U+061C ALM', '؜'],
  ])('name containing %s -> invalidChars', (_d, ch) => {
    expect(validateField('name', `Asha${ch}Rao`)).toBe(E.name.invalidChars)
    expect(validateField('company', `Acme${ch}Bank`)).toBe(E.company.invalidChars)
  })
})
