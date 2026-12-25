import { company, legalHeaderCopy, linkedinConversions } from '../data/site.js'
import { track } from '../lib/analytics.js'
import { trackLinkedInConversion } from '../lib/linkedin.js'

// Slim header for the legal pages (/terms, /cookies, /privacy): the homepage
// Nav's dropdowns link to anchors that do not exist on these pages.
function LegalHeader() {
  return (
    <header className="site-nav">
      <a
        className="nav-brand"
        href="/"
        onClick={() => track('nav_click', { item_id: 'home' })}
      >
        <img
          className="nav-brand-mark"
          src="/logo-mark.svg"
          alt=""
          aria-hidden="true"
          width="1536"
          height="1024"
        />
        {company.name}
      </a>
      <a
        className="nav-link"
        href="/"
        onClick={() => track('nav_click', { item_id: 'back_home' })}
      >
        {legalHeaderCopy.backLink}
      </a>
      <a
        className="btn btn-primary"
        href="/#contact"
        onClick={() => {
          track('cta_click', { cta_id: 'book_call', location: 'nav' })
          trackLinkedInConversion(linkedinConversions.bookCallClick)
        }}
      >
        {company.ctaLabel}
      </a>
    </header>
  )
}

export default LegalHeader
