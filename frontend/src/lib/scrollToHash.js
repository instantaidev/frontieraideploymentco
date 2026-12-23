// B-1 / R-1: React renders the homepage after the browser has already tried
// (and failed) to scroll to the URL fragment, so a fresh load of /#contact,
// or a link from /privacy to /#about, used to stay at the top. Called once
// after the first commit.
//
// - The scroll is instant (design.md §6: no animated scroll is added), so it
//   is the same with or without prefers-reduced-motion. The
//   `[id] { scroll-margin-top: var(--nav-offset) }` rule keeps the target
//   clear of the sticky nav.
// - Focus is not moved: a native fragment navigation does not move focus
//   either, and design.md only moves focus for form errors.
export function scrollToHash(win = window) {
  const raw = win.location.hash.slice(1)
  if (!raw) return false
  let id
  try {
    id = decodeURIComponent(raw)
  } catch {
    id = raw
  }
  const target = win.document.getElementById(id)
  if (!target || typeof target.scrollIntoView !== 'function') return false
  try {
    target.scrollIntoView({ behavior: 'instant', block: 'start' })
  } catch {
    // Engines that reject the 'instant' enum value.
    target.scrollIntoView(true)
  }
  return true
}
