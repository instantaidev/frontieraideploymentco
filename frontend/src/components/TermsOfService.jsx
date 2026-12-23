import { termsOfService } from '../data/site.js'
import { termsCopy, termsSections } from '../data/termsOfService.js'
import LegalPage from './LegalPage.jsx'

function TermsOfService() {
  return <LegalPage meta={termsOfService} copy={termsCopy} sections={termsSections} />
}

export default TermsOfService
