// /privacy, /terms and /cookies: published (no draft banner), page structure,
// no unfinished clauses (no [bracketed] placeholders, no "counsel" notes), and
// the Cookie / Privacy Policy describe analytics-on-load with an opt-out. All
// three legal pages: the legal entity is Digiplug Technologies; Frontier AI
// Deployment Company is only a brand it operates.
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import TermsOfService from './TermsOfService.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import PrivacyPolicy from './PrivacyPolicy.jsx'
import { company, cookiePolicy, privacyPolicy, termsOfService } from '../data/site.js'

const BANNER = 'Draft for legal review — not yet in effect.'
const ENTITY = 'Digiplug Technologies Private Limited, a company incorporated in India (CIN U74999GJ2020PTC114190, GSTIN 24AAHCD7977R1ZN) with its registered office at Bipin Villa, Nr. Dashaporwad Society, Opp. Namohari Appartment, Paldi, Ahmedabad, Gujarat, India - 380007, and an operating office in Bengaluru, Karnataka'

const pages = [
  {
    name: 'Terms of Service',
    Page: TermsOfService,
    meta: termsOfService,
    h2s: [
      'Acceptance of these terms',
      'Use of the site',
      'Intellectual property',
      'Information only — no professional advice',
      'Third-party links',
      'Disclaimers',
      'Changes to these terms',
      'Contact',
    ],
    contains: [ENTITY, 'Questions about these terms: email agent@frontierdeploy.co.'],
  },
  {
    name: 'Cookie Policy',
    Page: CookiePolicy,
    meta: cookiePolicy,
    h2s: [
      'In short',
      'What cookies are',
      'Cookies and storage we use',
      'Google Analytics',
      'How to opt out',
      'The contact form',
      'What your browser may store anyway',
      'If this changes',
      'Contact',
    ],
    contains: [ENTITY, 'Questions about this policy: email agent@frontierdeploy.co.'],
  },
  {
    name: 'Privacy policy',
    Page: PrivacyPolicy,
    meta: privacyPolicy,
    h2s: [
      'Who we are',
      'What we collect',
      'Why we use it',
      'Where it is stored',
      'Who processes it for us',
      'How long we keep it',
      'Your rights',
      'Contact',
    ],
    contains: [ENTITY, 'Email agent@frontierdeploy.co with "Privacy" in the subject.'],
  },
]

describe.each(pages)('$name', ({ name, Page, meta, h2s, contains }) => {
  it("is 'approved', dated 23 December 2026, and shows no draft banner", () => {
    expect(meta.status).toBe('approved')
    expect(meta.updated).toBe('23 December 2026')
    render(<Page />)
    expect(screen.queryByRole('note')).toBeNull()
    expect(document.body.textContent).not.toContain(BANNER)
    expect(document.body.textContent).not.toMatch(/draft/i)
    expect(document.body.textContent).toContain('23 December 2026')
  })

  it('has the H1, the expected h2 sections and a mailto contact link', () => {
    render(<Page />)
    expect(screen.getByRole('heading', { level: 1, name })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(h2s)
    const text = document.body.textContent
    for (const p of contains) expect(text).toContain(p)
    expect(screen.getByRole('link', { name: company.email })).toHaveAttribute('href', `mailto:${company.email}`)
  })

  it('has no unfinished clauses: no "[" or "]", no "counsel", no "to confirm", no "{email}" token', () => {
    render(<Page />)
    const text = document.body.textContent
    expect(text).not.toMatch(/[[\]]/)
    expect(text).not.toMatch(/counsel/i)
    expect(text).not.toMatch(/to confirm|to be completed/i)
    expect(text).not.toContain('{email}')
  })

  it('has no consent-gating wording', () => {
    render(<Page />)
    const text = document.body.textContent
    expect(text).not.toMatch(/only with your consent|unless you accept|if you accept|Accept analytics/i)
  })
})

describe('Cookie Policy describes Google Analytics on load with an opt-out', () => {
  it('lists _ga and _ga_PQNK9BQCCX (2 years, set when you visit), the opt-out record and how to opt out', () => {
    render(<CookiePolicy />)
    const text = document.body.textContent
    expect(text).toContain('The Google Analytics cookies are set when you visit, and you can opt out at any time')
    expect(text).toMatch(/_ga \(analytics cookie\) — set by Google Analytics \(provider: Google\) when you visit[^]*Expires after 2 years\./)
    expect(text).toMatch(/_ga_PQNK9BQCCX \(analytics cookie\) — set by Google Analytics \(provider: Google\) when you visit[^]*Expires after 2 years\./)
    expect(text).toContain('fadc-consent-v1 (local storage, strictly necessary) — set by us only if you opt out of analytics')
    expect(text).toContain('aggregate usage statistics')
    expect(text).toContain('"Cookie settings" at the bottom of every page')
    expect(text).toContain('browser settings')
    expect(text).toContain('tools.google.com/dlpage/gaoptout')
    expect(text).toContain('no advertising or social-media tracking')
  })
})

describe('Privacy Policy names Google Analytics as a processor, with an opt-out', () => {
  it('lists Google Analytics, IP truncation, no form contents and the opt-out', () => {
    render(<PrivacyPolicy />)
    const text = document.body.textContent
    expect(text).toContain('Google Analytics, operated by Google — measures how the site is used when you visit')
    expect(text).toContain('IP addresses are truncated (anonymised), no contact-form contents are sent')
    expect(text).toContain('You can opt out of analytics at any time with "Cookie settings" at the bottom of every page')
    expect(text).toContain('the _ga cookies expire after 2 years')
  })
})

describe('Legal entity: Digiplug Technologies operates the Frontier AI Deployment Company brand', () => {
  const firstMention = [
    {
      name: 'Terms of Service',
      Page: TermsOfService,
      sentences: [
        `Frontier AI Deployment Company is a brand operated by ${ENTITY} ("Digiplug Technologies", "we", "us" or "our").`,
        'References in these terms to Frontier AI Deployment Company mean Digiplug Technologies acting under that brand.',
        'belong to Digiplug Technologies or its licensors.',
        '"Frontier AI Deployment Company" and its logo are trademarks or brands of Digiplug Technologies.',
      ],
    },
    {
      name: 'Cookie Policy',
      Page: CookiePolicy,
      sentences: [
        `frontierdeploy.co is the website of Frontier AI Deployment Company, a brand operated by ${ENTITY} ("Digiplug Technologies", "we", "us" or "our").`,
      ],
    },
    {
      name: 'Privacy Policy',
      Page: PrivacyPolicy,
      sentences: [
        `frontierdeploy.co is the website of Frontier AI Deployment Company, a brand operated by ${ENTITY} ("Digiplug Technologies", "we", "us" or "our").`,
        'Digiplug Technologies decides how and why the personal information collected through this site is used and is responsible for it.',
      ],
    },
  ]

  it.each(firstMention)('$name names Digiplug Technologies as the operator', ({ Page, sentences }) => {
    render(<Page />)
    const text = document.body.textContent
    for (const s of sentences) expect(text).toContain(s)
    expect(text).not.toContain('part of Digiplug Technologies')
    expect(text).not.toContain('[company type and registration number')
    expect(text).not.toContain('[registered address]')
    expect(text).not.toMatch(/operated by Frontier AI Deployment Company/)
  })
})
