import {
  company,
  footerCompanyLinks,
  industries,
  legalLinks,
  linkedinConversions,
  osLayers,
  services,
} from '../data/site.js'
import { itemId, track } from '../lib/analytics.js'
import { trackLinkedInConversion } from '../lib/linkedin.js'
import { isTrackingAvailable } from '../lib/tracking.js'
import CookieSettingsButton from './CookieSettingsButton.jsx'

// Link columns, built from the existing section data (no duplicated copy).
// `heading.href` is null for Company and Legal: their headings are plain text.
// Legal links are absolute paths (/terms, /cookies, /privacy), so `resolve`
// leaves them unchanged.
// `id` is the `column` param of the footer_click analytics event.
const columns = [
  {
    id: 'services',
    heading: 'Services',
    href: '#services',
    links: services.map((s) => ({ href: `#${s.id}`, label: s.title })),
  },
  {
    id: 'industries',
    heading: 'Industries',
    href: '#products',
    links: industries.map((i) => ({ href: `#${i.id}`, label: i.title })),
  },
  {
    id: 'os',
    heading: 'DeploymentOS',
    href: '#os',
    links: osLayers.map((l) => ({ href: `#${l.id}`, label: l.title })),
  },
  { id: 'company', heading: 'Company', href: null, links: footerCompanyLinks },
  // The Legal column also ends with the "Cookie settings" button (task 005).
  { id: 'legal', heading: 'Legal', href: null, links: legalLinks, cookieSettings: true },
]

const footerClick = (column, href) => () =>
  track('footer_click', { column, item_id: itemId(href) })

// `linkBase` is prepended to every fragment-only link: '' on the homepage
// (same-document scroll, no reload even with a query string) and '/' on
// the legal pages (cross-document to the homepage section).
function Footer({ linkBase = '' }) {
  const resolve = (href) => (href.startsWith('#') ? linkBase + href : href)

  return (
    <footer className="site-footer section-dark">
      <div className="shell footer-shell">
        <div className="footer-top">
          <div className="footer-brand">
            <a
              className="footer-brand-link"
              href={resolve('#top')}
              onClick={footerClick('brand', '#top')}
            >
              <img
                className="footer-brand-mark"
                src="/logo-mark.svg"
                alt=""
                aria-hidden="true"
                width="1536"
                height="1024"
              />
              {company.name}
            </a>
            <p className="section-title footer-tagline">
              <span>AI in production.</span>
              <span className="accent">Not in pilot.</span>
            </p>
            <p className="footer-lede">
              We embed forward-deployed engineers inside your operation, ship AI systems into
              production, and run them.
            </p>
          </div>

          <div className="footer-contact">
            <a
              className="btn btn-primary footer-cta"
              href={resolve('#contact')}
              onClick={() => {
                track('cta_click', { cta_id: 'book_call', location: 'footer' })
                trackLinkedInConversion(linkedinConversions.bookCallClick)
              }}
            >
              {company.ctaLabel}
            </a>
            <dl className="footer-contact-list">
              <div className="footer-contact-item">
                <dt className="footer-contact-label">Email</dt>
                <dd>
                  <a
                    href={`mailto:${company.email}`}
                    onClick={() => {
                      track('contact_click', { method: 'email', location: 'footer' })
                      trackLinkedInConversion(linkedinConversions.emailClick)
                    }}
                  >
                    {company.email}
                  </a>
                </dd>
              </div>
              <div className="footer-contact-item">
                <dt className="footer-contact-label">Web</dt>
                <dd>
                  <a
                    href={company.siteUrl}
                    onClick={() => track('contact_click', { method: 'web', location: 'footer' })}
                  >
                    {company.site}
                  </a>
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <nav className="footer-nav" aria-label="Footer">
          {columns
            .filter((col) => col.links.length > 0)
            .map((col) => (
              <div className="footer-col" key={col.heading}>
                <h2 className="footer-heading">
                  {col.href ? (
                    <a href={resolve(col.href)} onClick={footerClick(col.id, col.href)}>
                      {col.heading}
                    </a>
                  ) : (
                    col.heading
                  )}
                </h2>
                <ul className="footer-list">
                  {col.links.map((link) => (
                    <li key={link.href}>
                      <a
                        className="footer-link"
                        href={resolve(link.href)}
                        onClick={footerClick(col.id, link.href)}
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                  {col.cookieSettings && isTrackingAvailable() && (
                    <li>
                      <CookieSettingsButton className="footer-link footer-link-button" />
                    </li>
                  )}
                </ul>
              </div>
            ))}
        </nav>

        <div className="footer-bottom">
          <p className="footer-copy">
            © {new Date().getFullYear()} {company.name}
          </p>
        </div>
      </div>
      <div className="footer-mega" aria-hidden="true">
        <span className="footer-mega-f">F</span>rontier
      </div>
    </footer>
  )
}

export default Footer
