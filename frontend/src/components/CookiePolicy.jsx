import { cookiePolicy } from '../data/site.js'
import { cookiePolicyCopy, cookiePolicySections } from '../data/cookiePolicy.js'
import LegalPage from './LegalPage.jsx'

function CookiePolicy() {
  return <LegalPage meta={cookiePolicy} copy={cookiePolicyCopy} sections={cookiePolicySections} />
}

export default CookiePolicy
