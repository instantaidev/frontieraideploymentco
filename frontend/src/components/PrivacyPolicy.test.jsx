// AC-8 (page content), AC-34 (draft banner unless 'approved'), footer links.
import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import PrivacyPolicy from './PrivacyPolicy.jsx'
import LegalHeader from './LegalHeader.jsx'
import Footer from './Footer.jsx'
import {
  company,
  footerCompanyLinks,
  industries,
  legalLinks,
  osLayers,
  privacyPolicy,
  services,
} from '../data/site.js'

const BANNER = 'Draft for legal review — not yet in effect.'
const original = privacyPolicy.status

afterEach(() => {
  privacyPolicy.status = original
})

describe('AC-34 privacy status flag', () => {
  it("site.js exports privacyPolicy.status as 'draft' or 'approved'", () => {
    expect(['draft', 'approved']).toContain(privacyPolicy.status)
  })

  it("currently 'draft' (go-live blocker 3 is open)", () => {
    expect(privacyPolicy.status).toBe('draft')
  })

  it("'draft' shows the exact banner as a note", () => {
    privacyPolicy.status = 'draft'
    render(<PrivacyPolicy />)
    const note = screen.getByRole('note')
    expect(note).toHaveTextContent(BANNER)
    expect(note.textContent).toBe(BANNER)
  })

  it("'approved' hides the banner", () => {
    privacyPolicy.status = 'approved'
    render(<PrivacyPolicy />)
    expect(screen.queryByText(BANNER)).toBeNull()
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('any value other than approved (e.g. typo) still shows the banner (fail safe)', () => {
    privacyPolicy.status = 'aproved'
    render(<PrivacyPolicy />)
    expect(screen.getByText(BANNER)).toBeInTheDocument()
  })
})

describe('AC-8 policy page structure', () => {
  it('has the H1, one h2 per section with labelled sections, and processors named', () => {
    render(<PrivacyPolicy />)
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeInTheDocument()
    const h2s = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(h2s).toEqual(
      expect.arrayContaining(['Who we are', 'What we collect', 'Why we use it', 'Where it is stored', 'How long we keep it', 'Your rights', 'Contact']),
    )
    const text = document.body.textContent
    for (const p of ['Google Cloud', 'Supabase', 'Google Workspace (Gmail)', 'Mumbai', '12 months']) {
      expect(text).toContain(p)
    }
  })

  it('header links back to the homepage and the contact section', () => {
    render(<LegalHeader />)
    expect(screen.getByRole('link', { name: 'Back to the homepage' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: company.ctaLabel })).toHaveAttribute('href', '/#contact')
  })
})

describe('footer (shared by / and the legal pages)', () => {
  // Every fragment-only link (brand, CTA, column headings, items) goes
  // through `linkBase`; the Legal links, mailto: and the site URL are used as-is.
  const navFragments = [
    '#services',
    ...services.map((s) => `#${s.id}`),
    '#products',
    ...industries.map((i) => `#${i.id}`),
    '#os',
    ...osLayers.map((l) => `#${l.id}`),
    ...footerCompanyLinks.map((l) => l.href),
  ]
  const expected = (base) => [
    `${base}#top`,
    `${base}#contact`,
    `mailto:${company.email}`,
    company.siteUrl,
    ...navFragments.map((f) => base + f),
    '/terms',
    '/cookies',
    '/privacy',
  ]

  it.each([
    ['homepage', ''],
    ['/privacy', '/'],
  ])('%s: links resolve against linkBase %j in DOM order', (_page, base) => {
    render(<Footer linkBase={base} />)
    const footer = screen.getByRole('contentinfo')
    const hrefs = within(footer).getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(expected(base))
    const prefix = base === '/' ? '/#' : '#'
    for (const href of hrefs.filter((h) => h.includes('#'))) {
      expect(href.startsWith(prefix)).toBe(true)
    }
  })

  it('has one labelled nav, five h2 column headings and a single Privacy Policy link (same tab)', () => {
    render(<Footer />)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('navigation', { name: 'Footer' })).toBeInTheDocument()
    const h2s = within(footer).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(h2s).toEqual(['Services', 'Industries', 'DeploymentOS', 'Company', 'Legal'])
    const privacy = within(footer).getAllByRole('link', { name: /privacy/i })
    expect(privacy).toHaveLength(1)
    expect(privacy[0]).toHaveAccessibleName('Privacy Policy')
    expect(privacy[0]).toHaveAttribute('href', '/privacy')
    expect(privacy[0]).not.toHaveAttribute('target')
    expect(within(footer).getByRole('link', { name: company.ctaLabel })).toHaveAttribute('href', '#contact')
    expect(within(footer).getByRole('link', { name: company.name })).toHaveAttribute('href', '#top')
  })

  it('Legal column lists Terms of Service, Cookie Policy and Privacy Policy, and the bottom bar has no links', () => {
    const { container } = render(<Footer linkBase="/" />)
    const legal = screen.getByRole('heading', { level: 2, name: 'Legal' }).closest('.footer-col')
    const links = within(legal).getAllByRole('link')
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(
      legalLinks.map((l) => [l.label, l.href]),
    )
    expect(links.map((a) => a.textContent)).toEqual(['Terms of Service', 'Cookie Policy', 'Privacy Policy'])
    for (const a of links) expect(a).not.toHaveAttribute('target')
    expect(container.querySelectorAll('.footer-bottom a')).toHaveLength(0)
  })

  it('shows the current year and hides the decorative wordmark from assistive tech', () => {
    const { container } = render(<Footer />)
    expect(screen.getByText(`© ${new Date().getFullYear()} ${company.name}`)).toBeInTheDocument()
    const mega = container.querySelector('.footer-mega')
    expect(mega).toHaveAttribute('aria-hidden', 'true')
    expect(mega.textContent).toBe('Frontier')
  })
})
