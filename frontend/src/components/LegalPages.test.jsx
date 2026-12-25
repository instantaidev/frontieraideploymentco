// /privacy, /terms and /cookies: published (no draft banner), page structure,
// no unfinished clauses (no [bracketed] placeholders, no "counsel" notes), and
// the Cookie / Privacy Policy describe analytics-on-load with an opt-out. All
// three legal pages name the operator only as Frontier AI Deployment Company,
// with no company registration details.
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import TermsOfService from './TermsOfService.jsx'
import CookiePolicy from './CookiePolicy.jsx'
import PrivacyPolicy from './PrivacyPolicy.jsx'
import { company, cookiePolicy, privacyPolicy, termsOfService } from '../data/site.js'

const BANNER = 'Draft for legal review — not yet in effect.'

const pages = [
  {
    name: 'Terms of Service',
    Page: TermsOfService,
    meta: termsOfService,
    date: '23 December 2026',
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
    contains: ['operated by Frontier AI Deployment Company ("we", "us" or "our").', 'Questions about these terms: email agent@frontierdeploy.co.'],
  },
  {
    name: 'Cookie Policy',
    Page: CookiePolicy,
    meta: cookiePolicy,
    date: '25 December 2026',
    h2s: [
      'In short',
      'What cookies are',
      'Cookies and storage we use',
      'Google Analytics',
      'LinkedIn Insight Tag',
      'How to opt out',
      'The contact form',
      'What your browser may store anyway',
      'If this changes',
      'Contact',
    ],
    contains: ['the website of Frontier AI Deployment Company ("we", "us" or "our").', 'Questions about this policy: email agent@frontierdeploy.co.'],
  },
  {
    name: 'Privacy policy',
    Page: PrivacyPolicy,
    meta: privacyPolicy,
    date: '25 December 2026',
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
    contains: ['the website of Frontier AI Deployment Company ("we", "us" or "our").', 'Email agent@frontierdeploy.co with "Privacy" in the subject.'],
  },
]

describe.each(pages)('$name', ({ name, Page, meta, date, h2s, contains }) => {
  it("is 'approved', dated $date, and shows no draft banner", () => {
    expect(meta.status).toBe('approved')
    expect(meta.updated).toBe(date)
    render(<Page />)
    expect(screen.queryByRole('note')).toBeNull()
    expect(document.body.textContent).not.toContain(BANNER)
    expect(document.body.textContent).not.toMatch(/draft/i)
    expect(document.body.textContent).toContain(date)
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
    expect(text).toContain('The Google Analytics and LinkedIn cookies are set when you visit, and you can opt out of both at any time')
    expect(text).toMatch(/_ga \(analytics cookie\) — set by Google Analytics \(provider: Google\) when you visit[^]*Expires after 2 years\./)
    expect(text).toMatch(/_ga_PQNK9BQCCX \(analytics cookie\) — set by Google Analytics \(provider: Google\) when you visit[^]*Expires after 2 years\./)
    expect(text).toContain('fadc-consent-v1 (local storage, strictly necessary) — set by us only if you opt out of tracking')
    expect(text).toContain('aggregate usage statistics')
    expect(text).toContain('"Cookie settings" at the bottom of every page')
    expect(text).toContain('browser settings')
    expect(text).toContain('tools.google.com/dlpage/gaoptout')
  })
})

describe('Cookie Policy describes the LinkedIn Insight Tag on load with an opt-out', () => {
  it('purpose, provider, LinkedIn cookies, third-party cookie limits, opt-out routes and the noscript pixel', () => {
    render(<CookiePolicy />)
    const text = document.body.textContent
    expect(text).toContain('LinkedIn Insight Tag, a service provided by LinkedIn, to measure how our advertising on LinkedIn performs')
    expect(text).toContain('retargeting and matched audiences')
    expect(text).toContain('job function, industry and company size')
    expect(text).toContain(
      'LinkedIn cookies (advertising cookies) — set by the LinkedIn Insight Tag (provider: LinkedIn) when you visit, such as li_sugr, bcookie, lidc, UserMatchHistory, AnalyticsSyncHistory and li_fat_id',
    )
    expect(text).toContain('LinkedIn cookies set on linkedin.com are third-party cookies that this site cannot delete')
    expect(text).toContain('You can opt out of Google Analytics and the LinkedIn Insight Tag at any time with "Cookie settings"')
    expect(text).toContain('linkedin.com/psettings/advertising')
    expect(text).toContain('If JavaScript is turned off in your browser')
    expect(text).toContain('nothing you type into it is sent to Google Analytics or LinkedIn')
    expect(text).not.toContain('no advertising or social-media tracking')
    // no invented LinkedIn cookie lifetimes
    expect(text).toContain('LinkedIn decides how long they last')
  })
})

describe('Privacy Policy names Google Analytics as a processor, with an opt-out', () => {
  it('lists Google Analytics, IP truncation, no form contents and the opt-out', () => {
    render(<PrivacyPolicy />)
    const text = document.body.textContent
    expect(text).toContain('Google Analytics, operated by Google — measures how the site is used when you visit')
    expect(text).toContain('IP addresses are truncated (anonymised), no contact-form contents are sent')
    expect(text).toContain('You can opt out of analytics and LinkedIn tracking at any time with "Cookie settings" at the bottom of every page')
    expect(text).toContain('the _ga cookies expire after 2 years')
  })

  it('names LinkedIn as a recipient for advertising measurement, with no form contents sent', () => {
    render(<PrivacyPolicy />)
    const text = document.body.textContent
    expect(text).toContain('LinkedIn — receives the LinkedIn Insight Tag data described above, for advertising measurement')
    expect(text).toContain('No contact-form contents are sent.')
    expect(text).toContain('a conversion number only, never the form contents')
    expect(text).not.toContain('The site sets no advertising cookies.')
  })
})

describe('Legal entity: the operator is named only as Frontier AI Deployment Company', () => {
  const firstMention = [
    {
      name: 'Terms of Service',
      Page: TermsOfService,
      sentences: [
        'These terms apply to your use of frontierdeploy.co (the "site"), operated by Frontier AI Deployment Company ("we", "us" or "our").',
        'The text, design, graphics and logos on the site belong to Frontier AI Deployment Company or its licensors.',
        '"Frontier AI Deployment Company" and its logo are our trademarks or brands.',
      ],
    },
    {
      name: 'Cookie Policy',
      Page: CookiePolicy,
      sentences: [
        'frontierdeploy.co is the website of Frontier AI Deployment Company ("we", "us" or "our").',
      ],
    },
    {
      name: 'Privacy Policy',
      Page: PrivacyPolicy,
      sentences: [
        'frontierdeploy.co is the website of Frontier AI Deployment Company ("we", "us" or "our").',
        'We decide how and why the personal information collected through this site is used and are responsible for it.',
      ],
    },
  ]

  it.each(firstMention)('$name names Frontier AI Deployment Company as the operator', ({ Page, sentences }) => {
    render(<Page />)
    const text = document.body.textContent
    for (const s of sentences) expect(text).toContain(s)
    expect(text).not.toContain('[company type and registration number')
    expect(text).not.toContain('[registered address]')
  })

  it.each(firstMention)('$name has no former entity name, registration numbers or registered address', ({ Page }) => {
    render(<Page />)
    const text = document.body.textContent
    for (const banned of ['Digiplug', 'GSTIN', 'U74999', '24AAHCD', 'Paldi']) {
      expect(text).not.toContain(banned)
    }
    expect(text).not.toMatch(/\bCIN\b/)
  })
})
