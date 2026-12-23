import { Fragment } from 'react'
import { company } from '../data/site.js'

// Renders copy that contains `{email}` with the token as a mailto: link to
// company.email. Plain React text nodes only (no HTML injection).
function EmailText({ text }) {
  const parts = text.split('{email}')
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 && <a href={`mailto:${company.email}`}>{company.email}</a>}
    </Fragment>
  ))
}

export default EmailText
