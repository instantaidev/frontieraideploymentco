// /terms and /cookies: draft banner (same release-flag mechanism as /privacy),
// page structure and the required [bracketed] placeholders. All three legal
// pages: the legal entity is Digiplug Technologies; Frontier AI Deployment
// Company is only a brand it operates.
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import TermsOfService from './TermsOfService.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import PrivacyPolicy from './PrivacyPolicy.jsx'
import { company, cookiePolicy, termsOfService } from '../data/site.js'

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
      'Limitation of liability',
      'Changes to these terms',
      'Governing law',
      'Contact',
    ],
    placeholders: [ENTITY, '[registration status — to confirm]', '[To be completed by counsel.]', '[Governing law and jurisdiction — counsel to confirm.]', '[legal contact'],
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
      'Your choice, and how to change it',
      'The contact form',
      'What your browser may store anyway',
      'If this changes',
      'Contact',
    ],
    placeholders: [ENTITY, '[privacy contact', '[renewal period for the consent choice', "[Google's role and transfer safeguards"],
  },
]

describe.each(pages)('$name', ({ name, Page, meta, h2s, placeholders }) => {
  const original = meta.status
  afterEach(() => {
    meta.status = original
  })

  it("is 'draft' and shows the exact draft banner as a note", () => {
    expect(meta.status).toBe('draft')
    render(<Page />)
    expect(screen.getByRole('note').textContent).toBe(BANNER)
  })

  it("'approved' hides the banner; any other value keeps it (fail safe)", () => {
    meta.status = 'approved'
    const { unmount } = render(<Page />)
    expect(screen.queryByRole('note')).toBeNull()
    unmount()
    meta.status = 'aproved'
    render(<Page />)
    expect(screen.getByRole('note')).toHaveTextContent(BANNER)
  })

  it('has the H1, the expected h2 sections, placeholders and a mailto contact link', () => {
    render(<Page />)
    expect(screen.getByRole('heading', { level: 1, name })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(h2s)
    const text = document.body.textContent
    for (const p of placeholders) expect(text).toContain(p)
    expect(screen.getByRole('link', { name: company.email })).toHaveAttribute('href', `mailto:${company.email}`)
  })
})

describe('Cookie Policy describes the consent-gated Google Analytics cookies (task 005)', () => {
  it('lists _ga, _ga_<container-id> (2 years), the consent record, provider, purpose and withdrawal', () => {
    render(<CookiePolicy />)
    const text = document.body.textContent
    expect(text).not.toContain('This site sets no cookies.')
    expect(text).toContain('This site uses cookies only for Google Analytics, and only if you accept them.')
    expect(text).toMatch(/_ga \(analytics cookie, only with your consent\)[^]*provider: Google[^]*Expires after 2 years\./)
    expect(text).toMatch(/_ga_<container-id> \(analytics cookie, only with your consent; on this site _ga_36V46EBNZ9\)[^]*Expires after 2 years\./)
    expect(text).toContain('fadc-consent-v1 (local storage, strictly necessary)')
    expect(text).toContain('aggregate usage statistics')
    expect(text).toContain('"Cookie settings" at the bottom of every page')
    expect(text).toContain('browser settings')
    expect(text).toContain('no advertising or social-media tracking')
  })
})

describe('Privacy Policy names Google Analytics as a consent-only processor (task 005)', () => {
  it('lists Google Analytics with consent, IP truncation and no form contents', () => {
    render(<PrivacyPolicy />)
    const text = document.body.textContent
    expect(text).not.toContain('The site sets no advertising or analytics cookies.')
    expect(text).toContain('Google Analytics, operated by Google — only if you accept analytics cookies')
    expect(text).toContain('IP addresses are truncated (anonymised), no contact-form contents are sent')
    expect(text).toContain('[Lawful basis for analytics — consent; counsel to confirm.]')
    expect(text).toContain('You can withdraw your consent to analytics cookies at any time')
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
        '"Frontier AI Deployment Company" and its logo are trademarks or brands of Digiplug Technologies [registration status — to confirm].',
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
        'Digiplug Technologies decides how and why the personal information collected through this site is used and is responsible for it [role under applicable law — e.g. data controller (GDPR) / data fiduciary (India DPDP Act) — counsel to confirm].',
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
