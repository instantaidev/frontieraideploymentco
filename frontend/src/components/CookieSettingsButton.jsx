import { cookieSettingsCopy } from '../data/site.js'
import { openCookieSettings } from '../lib/consent.js'
import { isAnalyticsAvailable } from '../lib/analytics.js'

// Opens the Cookie settings panel (footer Legal column, /cookies). A button,
// not a link: it changes state on this page rather than navigating. Not
// rendered when the build has no analytics (nothing to opt out of).
function CookieSettingsButton({ className }) {
  if (!isAnalyticsAvailable()) return null
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      onClick={(event) => openCookieSettings(event.currentTarget)}
    >
      {cookieSettingsCopy.settings}
    </button>
  )
}

export default CookieSettingsButton
