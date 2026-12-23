import { privacyPolicy } from '../data/site.js'
import { privacyPolicyCopy, privacyPolicySections } from '../data/privacyPolicy.js'
import LegalPage from './LegalPage.jsx'

function PrivacyPolicy() {
  return <LegalPage meta={privacyPolicy} copy={privacyPolicyCopy} sections={privacyPolicySections} />
}

export default PrivacyPolicy
