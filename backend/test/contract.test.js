// AC-9, AC-33, SR-5, SR-6, SR-8: every row of the API contract's canonical-message table,
// asserting the exact response string and the exact JSON shape.

import { describe, it, expect } from 'vitest';
import { makeApp, post, validBody, UUID_RE } from './helpers.js';
import { MESSAGES } from '../src/messages.js';
import { parseEmail, validateEnquiry } from '../src/validation.js';

const RLO = String.fromCodePoint(0x202e);
const LS = String.fromCodePoint(0x2028);
const BODY = { errors: { body: 'The request could not be read.' } };

// [description, body overrides (undefined value = key removed), expected errors object]
const CONTRACT_ROWS = [
  ['name missing', { name: undefined }, { name: 'Enter your name.' }],
  ['name empty', { name: '' }, { name: 'Enter your name.' }],
  ['name blank (whitespace incl. tab)', { name: '   \t ' }, { name: 'Enter your name.' }],
  ['name only spaces', { name: '    ' }, { name: 'Enter your name.' }],
  ['name 101 code points', { name: 'a'.repeat(101) }, { name: 'Shorten your name to 100 characters or fewer.' }],
  ['name CRLF header injection', { name: 'a\r\nBcc: x@example.com' }, { name: 'Remove line breaks and special characters from your name.' }],
  ['name bidi override', { name: `abc${RLO}def` }, { name: 'Remove line breaks and special characters from your name.' }],
  ['name line separator', { name: `abc${LS}def` }, { name: 'Remove line breaks and special characters from your name.' }],
  ['email missing', { email: undefined }, { email: 'Enter your work email.' }],
  ['email empty', { email: '' }, { email: 'Enter your work email.' }],
  ['email invalid', { email: 'not-an-email' }, { email: 'Enter an email address in the form name@company.com.' }],
  ['email with control chars', { email: 'x@y.co\nBcc:z@w.co' }, { email: 'Enter an email address in the form name@company.com.' }],
  ['email over 254', { email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com` }, { email: 'Shorten the email address to 254 characters or fewer.' }],
  ['company over 200', { company: 'c'.repeat(201) }, { company: 'Shorten the company name to 200 characters or fewer.' }],
  ['company control char', { company: 'Acme\nBcc: x' }, { company: 'Remove line breaks and special characters from the company name.' }],
  ['company bidi', { company: `Acme${RLO}` }, { company: 'Remove line breaks and special characters from the company name.' }],
  ['workflow missing', { workflow: undefined }, { workflow: 'Describe the workflow — a sentence or two is enough.' }],
  ['workflow blank', { workflow: ' \n\n ' }, { workflow: 'Describe the workflow — a sentence or two is enough.' }],
  ['workflow over 5000', { workflow: 'w'.repeat(5001) }, { workflow: 'Shorten this to 5,000 characters or fewer — one paragraph is enough.' }],
  ['workflow NUL (B-5)', { workflow: 'abc\u0000def' }, { workflow: 'Remove unsupported invisible characters from the description.' }],
  ['workflow vertical tab (B-5)', { workflow: 'abc\u000Bdef' }, { workflow: 'Remove unsupported invisible characters from the description.' }],
  ['workflow BEL (B-5)', { workflow: 'ring\u0007' }, { workflow: 'Remove unsupported invisible characters from the description.' }],
  ['workflow DEL (B-5)', { workflow: 'x\u007Fy' }, { workflow: 'Remove unsupported invisible characters from the description.' }],
  ['workflow C1 NEL (B-5)', { workflow: 'x\u0085y' }, { workflow: 'Remove unsupported invisible characters from the description.' }],
];

function withOverrides(overrides) {
  const b = validBody();
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete b[k];
    else b[k] = v;
  }
  return b;
}

describe('canonical 400 messages (contract table)', () => {
  it.each(CONTRACT_ROWS)('%s', async (_desc, overrides, expected) => {
    const { app, db, transport } = makeApp();
    const body = withOverrides(overrides);
    const res = await post(app, body);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ errors: expected });
    // Nothing stored or sent for local validation failures.
    expect(db.inserts).toHaveLength(0);
    expect(transport.calls).toHaveLength(0);
  });

  it('multiple invalid fields are reported together', async () => {
    const { app } = makeApp();
    const res = await post(app, withOverrides({ name: '', email: 'bad', workflow: '' }));
    expect(res.json()).toEqual({
      errors: {
        name: MESSAGES.name.required,
        email: MESSAGES.email.invalid,
        workflow: MESSAGES.workflow.required,
      },
    });
  });

  it('B-5: a workflow control character does not suppress other field errors', async () => {
    const { app, db, transport } = makeApp();
    const res = await post(app, withOverrides({ name: '', email: 'bad', workflow: 'abc\u0000def' }));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      errors: {
        name: MESSAGES.name.required,
        email: MESSAGES.email.invalid,
        workflow: 'Remove unsupported invisible characters from the description.',
      },
    });
    expect(res.json().errors).not.toHaveProperty('body');
    expect(db.inserts).toHaveLength(0);
    expect(transport.calls).toHaveLength(0);
  });

  it('B-5: requirements QA case - workflow U+0000 with an empty name -> both field messages, no body key', async () => {
    const { app } = makeApp();
    const res = await post(app, withOverrides({ name: '', workflow: '\u0000' }));
    expect(res.json()).toEqual({
      errors: { name: 'Enter your name.', workflow: 'Remove unsupported invisible characters from the description.' },
    });
  });

  it('B-5: precedence inside workflow is required -> too long -> characters', async () => {
    const { app } = makeApp();
    expect((await post(app, withOverrides({ workflow: `${'w'.repeat(5001)}\u0007` }))).json())
      .toEqual({ errors: { workflow: MESSAGES.workflow.tooLong } });
    // The character check runs on the untrimmed value, so a trailing VT is still reported.
    expect((await post(app, withOverrides({ workflow: 'ok\u000B' }))).json())
      .toEqual({ errors: { workflow: MESSAGES.workflow.badChars } });
  });

  it('the message table matches the contract exactly (AC-33)', () => {
    const contract = [
      'Enter your name.',
      'Shorten your name to 100 characters or fewer.',
      'Remove line breaks and special characters from your name.',
      'Enter your work email.',
      'Enter an email address in the form name@company.com.',
      'Shorten the email address to 254 characters or fewer.',
      'Shorten the company name to 200 characters or fewer.',
      'Remove line breaks and special characters from the company name.',
      'Describe the workflow — a sentence or two is enough.',
      'Shorten this to 5,000 characters or fewer — one paragraph is enough.',
      'Remove unsupported invisible characters from the description.',
      'The request could not be read.',
    ];
    const ours = Object.values(MESSAGES).flatMap((group) => Object.values(group));
    expect(new Set(ours)).toEqual(new Set(contract));
    expect(ours).toHaveLength(contract.length);
  });
});

describe('body errors (AC-9 key `body`, SR-5, SR-7)', () => {
  const cases = [
    ['unknown key (not stripped, not 201)', JSON.stringify({ ...validBody(), extra: 'x' })],
    ['number for name (no coercion)', JSON.stringify({ ...validBody(), name: 42 })],
    ['boolean for email', JSON.stringify({ ...validBody(), email: true })],
    ['null value', JSON.stringify({ ...validBody(), company: null })],
    ['array value', JSON.stringify({ ...validBody(), workflow: ['a'] })],
    ['JSON array body', '[]'],
    ['JSON string body', '"hello"'],
    ['JSON null body', 'null'],
    ['malformed JSON', '{"name": '],
    ['empty body', ''],
    ['__proto__ poisoning', '{"__proto__":{"isAdmin":true},"name":"a"}'],
    ['constructor poisoning', '{"constructor":{"prototype":{"x":1}}}'],
    ['lone surrogate', '{"name":"\\ud800","email":"a@b.co","workflow":"w","website":""}'],
    ['lone surrogate in workflow', '{"name":"a","email":"a@b.co","workflow":"x\\udc00","website":""}'],
    ['lone surrogate plus other field errors (body wins: unreadable)', '{"name":"","email":"bad","workflow":"\\ud800"}'],
  ];
  it.each(cases)('%s -> 400 body', async (_d, payload) => {
    const { app, db, transport } = makeApp();
    const res = await post(app, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual(BODY);
    expect(db.inserts).toHaveLength(0);
    expect(transport.calls).toHaveLength(0);
  });
});

describe('accepted edge values', () => {
  it.each([
    ['name exactly 100 code points incl. astral', { name: '😀'.repeat(100) }],
    ['company absent', { company: undefined }],
    ['company empty', { company: '' }],
    ['company exactly 200', { company: 'c'.repeat(200) }],
    ['workflow exactly 5000 with tabs/newlines', { workflow: `${'w'.repeat(4990)}\n\r\n\t  end` }],
    ['website absent', { website: undefined }],
    ['email with plus and apostrophe', { email: "o'brien+leads@Sub.Example.CO" }],
  ])('%s -> 201', async (_d, overrides) => {
    const { app, db } = makeApp();
    const res = await post(app, withOverrides(overrides));
    expect(res.statusCode).toBe(201);
    expect(res.json().id).toMatch(UUID_RE);
    expect(db.inserts).toHaveLength(1);
  });

  it('stores NFC-normalised, trimmed values; company "" becomes null; domain lower-cased', async () => {
    const { app, db } = makeApp();
    const decomposed = 'José'; // e + combining acute
    await post(app, withOverrides({ name: `  ${decomposed}  `, company: '', email: ' Me@Example.COM ' }));
    const row = db.inserts[0].row;
    expect(row.name).toBe('José');
    expect(row.company).toBeNull();
    expect(row.email).toBe('Me@example.com');
  });
});

describe('SR-6 email syntax', () => {
  it.each([
    'a@b.co, c@d.co',
    '"x"@y.co',
    'x@y.co\nBcc:z@w.co',
    'Name <a@b.co>',
    'a@b',
    'a@-b.co',
    'a@b-.co',
    'a..b@c.co',
    '.a@b.co',
    'a@b.c0m',
    'a b@c.co',
    'a@b.co;c@d.co',
    'a(b)@c.co',
    'a\\b@c.co',
    'ü@b.co',
    'a@bü.co',
    `${'a'.repeat(65)}@b.co`,
  ])('rejects %j', (addr) => {
    expect(parseEmail(addr)).toBeNull();
  });

  it.each(['a@b.co', 'first.last@sub.domain.example', 'x@xn--80ak6aa92e.xn--p1ai', "o'neil@b.io"])('accepts %j', (addr) => {
    expect(parseEmail(addr)).not.toBeNull();
  });
});

describe('SR-8: responses never echo the submitted value', () => {
  it('no 400 body contains any submitted value', async () => {
    const { app } = makeApp();
    const canary = 'CANARY_ECHO_77';
    for (const body of [
      withOverrides({ name: `${canary}\r\n` }),
      withOverrides({ email: `${canary}@` }),
      withOverrides({ company: `${canary}`.repeat(30) }),
      withOverrides({ workflow: canary.repeat(500) }),
      { ...validBody(), [canary]: canary },
      `{"name": "${canary}`,
    ]) {
      const res = await post(app, body);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(canary);
    }
  });

  it('validateEnquiry never returns a message that is not canonical', () => {
    const all = new Set(Object.values(MESSAGES).flatMap((g) => Object.values(g)));
    for (const [, overrides] of CONTRACT_ROWS) {
      const r = validateEnquiry(withOverrides(overrides));
      for (const m of Object.values(r.errors ?? {})) expect(all.has(m)).toBe(true);
    }
  });
});
