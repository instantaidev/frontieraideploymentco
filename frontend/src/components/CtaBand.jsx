import { company } from '../data/site.js'
import { track } from '../lib/analytics.js'

function CtaBand() {
  return (
    <section className="cta-band">
      <div className="shell">
        <h2 className="cta-band-title">
          <span>Bring us your hardest workflow.</span>
          <span>We will run it in production.</span>
        </h2>
        <div className="button-row">
          <a
            className="btn btn-secondary"
            href={`mailto:${company.email}`}
            onClick={() => track('contact_click', { method: 'email', location: 'cta_band' })}
          >
            {company.email}
          </a>
          <a
            className="btn btn-primary"
            href="#contact"
            onClick={() => track('cta_click', { cta_id: 'book_call', location: 'cta_band' })}
          >
            {company.ctaLabel}
          </a>
        </div>
      </div>
    </section>
  )
}

export default CtaBand
