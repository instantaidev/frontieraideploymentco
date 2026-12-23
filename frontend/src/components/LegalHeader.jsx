import { company, legalHeaderCopy } from '../data/site.js'

// Slim header for the legal pages (/terms, /cookies, /privacy): the homepage
// Nav's dropdowns link to anchors that do not exist on these pages.
function LegalHeader() {
  return (
    <header className="site-nav">
      <a className="nav-brand" href="/">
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
      <a className="nav-link" href="/">
        {legalHeaderCopy.backLink}
      </a>
      <a className="btn btn-primary" href="/#contact">
        {company.ctaLabel}
      </a>
    </header>
  )
}

export default LegalHeader
