// Canonical 400 messages from the API contract (requirements.md, "Canonical 400 messages";
// design.md §4.2). They are returned verbatim and never echo the submitted value (SR-8).
// Strings marked † in the contract are provisional and are used as-is.
// The frontend keeps its own copy of this list; AC-33 requires the two to match.

export const MESSAGES = Object.freeze({
  name: Object.freeze({
    required: 'Enter your name.',
    tooLong: 'Shorten your name to 100 characters or fewer.',
    badChars: 'Remove line breaks and special characters from your name.', // †
  }),
  email: Object.freeze({
    required: 'Enter your work email.',
    invalid: 'Enter an email address in the form name@company.com.',
    tooLong: 'Shorten the email address to 254 characters or fewer.',
  }),
  company: Object.freeze({
    tooLong: 'Shorten the company name to 200 characters or fewer.',
    badChars: 'Remove line breaks and special characters from the company name.', // †
  }),
  workflow: Object.freeze({
    required: 'Describe the workflow — a sentence or two is enough.',
    tooLong: 'Shorten this to 5,000 characters or fewer — one paragraph is enough.',
    badChars: 'Remove unsupported invisible characters from the description.', // B-5
  }),
  body: Object.freeze({
    unreadable: 'The request could not be read.', // †
  }),
});

// Fixed bodies for non-400 statuses (API contract "Responses").
export const ERROR_BODIES = Object.freeze({
  403: { error: 'forbidden' },
  404: { error: 'not_found' },
  405: { error: 'method_not_allowed' },
  413: { error: 'too_large' },
  415: { error: 'unsupported_media_type' },
  429: { error: 'rate_limited' },
  500: { error: 'internal' },
  503: { error: 'unavailable' },
});

export const BODY_ERROR = Object.freeze({ errors: { body: MESSAGES.body.unreadable } });
