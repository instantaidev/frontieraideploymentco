import CookieSettingsButton from './CookieSettingsButton.jsx'
import EmailText from './EmailText.jsx'

// Shared layout for the legal pages. `meta` is the page's { status, updated }
// release flag from site.js: anything other than 'approved' shows the draft
// banner (fail safe). `copy` holds draftBanner / eyebrow / title /
// updatedLabel; each section has `body` (paragraphs) and optionally `list`
// and `cookieSettings: true` (renders the "Cookie settings" button after it).
function LegalPage({ meta, copy, sections }) {
  return (
    <main className="policy">
      <div className="shell policy-shell">
        {meta.status !== 'approved' && (
          <p className="policy-draft" role="note">
            {copy.draftBanner}
          </p>
        )}
        <span className="eyebrow">{copy.eyebrow}</span>
        <h1 className="section-title policy-title">{copy.title}</h1>
        <p className="policy-meta">
          {copy.updatedLabel} {meta.updated}
        </p>

        {sections.map((section) => (
          <section key={section.id} aria-labelledby={section.id}>
            <h2 className="policy-heading" id={section.id}>
              {section.heading}
            </h2>
            {section.body?.map((paragraph) => (
              <p className="policy-body" key={paragraph}>
                <EmailText text={paragraph} />
              </p>
            ))}
            {section.list && (
              <ul className="policy-list">
                {section.list.map((item) => (
                  <li key={item}>
                    <EmailText text={item} />
                  </li>
                ))}
              </ul>
            )}
            {section.cookieSettings && (
              <p className="policy-body">
                <CookieSettingsButton className="btn btn-secondary policy-settings" />
              </p>
            )}
          </section>
        ))}
      </div>
    </main>
  )
}

export default LegalPage
