// Request validation for POST /api/enquiries (AC-9, SR-5, SR-6).
//
// Two layers:
//  1. A JSON Schema checked by Fastify's Ajv (configured with removeAdditional:false,
//     coerceTypes:false): the body must be an object, every key must be one of the five
//     contract keys, and every value must be a string. Any failure -> `body` error.
//  2. validateEnquiry(): NFC-normalise, trim and apply the per-field rules in code points,
//     returning the canonical message for each failing field.

import { MESSAGES } from './messages.js';

export const LIMITS = Object.freeze({
  name: 100,
  email: 254,
  emailLocal: 64,
  company: 200,
  workflow: 5000,
});

export const enquiryBodySchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    email: { type: 'string' },
    company: { type: 'string' },
    workflow: { type: 'string' },
    website: { type: 'string' },
  },
});

// C0 + DEL + C1 control characters.
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/u;
// Line/paragraph separators and bidi overrides/isolates (SR-5), plus LRM/RLM/ALM marks.
const BIDI_RE = /[\u2028\u2029\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u;
// Workflow may contain \t \n \r but no other control character.
const WORKFLOW_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

// RFC 5322 dot-atom local part, without quoted strings (SR-6). atext excludes
// space, quotes, <>, comma, semicolon, colon, parentheses and backslash.
const LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
// LDH label, 1-63 chars, not starting or ending with a hyphen.
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// TLD: letters, or an IDN TLD in punycode.
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function codePointLength(s) {
  let n = 0;
  for (const _ of s) n += 1; // eslint-disable-line no-unused-vars
  return n;
}

export function normalise(s) {
  return s.normalize('NFC').trim();
}

/**
 * Validate an email address as a bare addr-spec (SR-6). Input must already be trimmed.
 * Returns the address with the domain lower-cased, or null if invalid.
 */
export function parseEmail(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (CONTROL_RE.test(value) || BIDI_RE.test(value)) return null;
  // ASCII only: IDN domains must be punycode; SMTPUTF8 local parts are not accepted.
  if (!/^[\x21-\x7E]+$/.test(value)) return null;
  if (value.length > LIMITS.email) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at !== value.indexOf('@')) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1).toLowerCase();
  if (local.length > LIMITS.emailLocal || !LOCAL_RE.test(local)) return null;
  if (domain.length === 0 || domain.length > 253) return null;
  const labels = domain.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL_RE.test(l))) return null;
  if (!TLD_RE.test(labels[labels.length - 1])) return null;
  return `${local}@${domain}`;
}

/**
 * Apply the AC-9 field rules to a body that already passed the schema (all values are
 * strings, no unknown keys). Returns { errors } with canonical messages, or { value } with
 * the normalised enquiry. `bodyError: true` means the request must get the `body` error
 * (malformed Unicode: a lone surrogate in any value). A forbidden control character in the
 * workflow is a `workflow` field error reported alongside the other field errors (B-5).
 */
export function validateEnquiry(body) {
  const errors = {};
  let bodyError = false;

  for (const v of Object.values(body)) {
    // Lone surrogates cannot be stored or mailed faithfully.
    if (typeof v === 'string' && !v.isWellFormed()) bodyError = true;
  }
  if (bodyError) return { bodyError: true };

  // name (required)
  const rawName = body.name === undefined ? '' : body.name.normalize('NFC');
  const name = rawName.trim();
  if (name.length === 0) errors.name = MESSAGES.name.required;
  else if (CONTROL_RE.test(rawName) || BIDI_RE.test(rawName)) errors.name = MESSAGES.name.badChars;
  else if (codePointLength(name) > LIMITS.name) errors.name = MESSAGES.name.tooLong;

  // email (required)
  const rawEmail = body.email === undefined ? '' : body.email.normalize('NFC');
  const emailTrimmed = rawEmail.trim();
  let email = null;
  if (emailTrimmed.length === 0) errors.email = MESSAGES.email.required;
  else if (codePointLength(emailTrimmed) > LIMITS.email) errors.email = MESSAGES.email.tooLong;
  else if (CONTROL_RE.test(rawEmail)) errors.email = MESSAGES.email.invalid;
  else {
    email = parseEmail(emailTrimmed);
    if (email === null) errors.email = MESSAGES.email.invalid;
  }

  // company (optional; absent or "" -> null)
  const rawCompany = body.company === undefined ? '' : body.company.normalize('NFC');
  const companyTrimmed = rawCompany.trim();
  let company = null;
  if (companyTrimmed.length > 0) {
    if (CONTROL_RE.test(rawCompany) || BIDI_RE.test(rawCompany)) errors.company = MESSAGES.company.badChars;
    else if (codePointLength(companyTrimmed) > LIMITS.company) errors.company = MESSAGES.company.tooLong;
    else company = companyTrimmed;
  }

  // workflow (required, OQ-10)
  const rawWorkflow = body.workflow === undefined ? '' : body.workflow.normalize('NFC');
  const workflow = rawWorkflow.trim();
  if (workflow.length === 0) errors.workflow = MESSAGES.workflow.required;
  else if (codePointLength(workflow) > LIMITS.workflow) errors.workflow = MESSAGES.workflow.tooLong;
  else if (WORKFLOW_CONTROL_RE.test(rawWorkflow)) errors.workflow = MESSAGES.workflow.badChars; // B-5

  if (Object.keys(errors).length > 0) return { errors };

  const website = body.website === undefined ? '' : body.website;
  return {
    value: { name, email, company, workflow },
    honeypot: website.trim().length > 0,
  };
}
