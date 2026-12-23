import { consentCopy } from '../data/site.js'
import { openConsentSettings } from '../lib/consent.js'
import { isAnalyticsAvailable } from '../lib/analytics.js'

// Reopens the consent banner (footer Legal column, /cookies). A button, not
// a link: it changes state on this page rather than navigating. Not rendered
// when the build has no analytics (nothing to consent to).
function CookieSettingsButton({ className }) {
  if (!isAnalyticsAvailable()) return null
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => openConsentSettings(event.currentTarget)}
    >
      {consentCopy.settings}
    </button>
  )
}

export default CookieSettingsButton
