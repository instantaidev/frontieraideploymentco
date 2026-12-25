// Expires every cookie whose name passes `match`, for this host and each
// parent domain (trackers set them on the registrable domain, e.g.
// .frontierdeploy.co). Only cookies readable by this page can be deleted:
// third-party cookies (e.g. on linkedin.com) are out of reach. Returns the
// names that were found.
export function deleteCookies(match, doc = document, hostname = window.location.hostname) {
  const names = [
    ...new Set(
      doc.cookie
        .split(';')
        .map((pair) => pair.split('=')[0].trim())
        .filter((name) => name && match(name)),
    ),
  ]
  if (names.length === 0) return []
  const labels = hostname.split('.')
  const domains = [null]
  for (let i = 0; i < labels.length - 1; i += 1) {
    const domain = labels.slice(i).join('.')
    domains.push(domain, `.${domain}`)
  }
  for (const name of names) {
    for (const domain of domains) {
      doc.cookie =
        `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/` +
        (domain ? `; domain=${domain}` : '')
    }
  }
  return names
}
