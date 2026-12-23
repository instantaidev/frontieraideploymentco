import {
  company,
  footerCompanyLinks,
  industries,
  legalLinks,
  osLayers,
  services,
} from '../data/site.js'

// Link columns, built from the existing section data (no duplicated copy).
// `heading.href` is null for Company and Legal: their headings are plain text.
// Legal links are absolute paths (/terms, /cookies, /privacy), so `resolve`
// leaves them unchanged.
const columns = [
  {
    heading: 'Services',
    href: '#services',
    links: services.map((s) => ({ href: `#${s.id}`, label: s.title })),
  },
  {
    heading: 'Industries',
    href: '#products',
    links: industries.map((i) => ({ href: `#${i.id}`, label: i.title })),
  },
  {
    heading: 'DeploymentOS',
    href: '#os',
    links: osLayers.map((l) => ({ href: `#${l.id}`, label: l.title })),
  },
  { heading: 'Company', href: null, links: footerCompanyLinks },
  { heading: 'Legal', href: null, links: legalLinks },
]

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
            <a className="footer-brand-link" href={resolve('#top')}>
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
            <a className="btn btn-primary footer-cta" href={resolve('#contact')}>
              {company.ctaLabel}
            </a>
            <dl className="footer-contact-list">
              <div className="footer-contact-item">
                <dt className="footer-contact-label">Email</dt>
                <dd>
                  <a href={`mailto:${company.email}`}>{company.email}</a>
                </dd>
              </div>
              <div className="footer-contact-item">
                <dt className="footer-contact-label">Web</dt>
                <dd>
                  <a href={company.siteUrl}>{company.site}</a>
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
                  {col.href ? <a href={resolve(col.href)}>{col.heading}</a> : col.heading}
                </h2>
                <ul className="footer-list">
                  {col.links.map((link) => (
                    <li key={link.href}>
                      <a className="footer-link" href={resolve(link.href)}>
                        {link.label}
                      </a>
                    </li>
                  ))}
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
