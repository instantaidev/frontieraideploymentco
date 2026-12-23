import { useEffect, useRef, useSyncExternalStore } from 'react'
import { consentCopy } from '../data/site.js'
import {
  DENIED,
  GRANTED,
  closeBanner,
  getBannerState,
  readConsent,
  subscribeBanner,
  writeConsent,
} from '../lib/consent.js'
import { isAnalyticsAvailable, startAnalytics, stopAnalytics } from '../lib/analytics.js'

// Small fixed panel at the bottom of the viewport (not modal: the page stays
// usable and focus is not trapped). Rendered first in the DOM so it is the
// first Tab stop. While it is open, --consent-banner-space pads the page and
// the scroll-padding so nothing (e.g. the contact form's submit button) is
// stuck underneath it.
function ConsentBanner() {
  const { open, reopened } = useSyncExternalStore(subscribeBanner, getBannerState, getBannerState)
  const ref = useRef(null)
  const visible = open && isAnalyticsAvailable()

  // Reopened from "Cookie settings": move focus into the banner. On first
  // load focus is left alone.
  useEffect(() => {
    if (visible && reopened) ref.current?.focus()
  }, [visible, reopened])

  useEffect(() => {
    const root = document.documentElement
    const el = ref.current
    if (!visible || !el) return undefined
    const update = () => {
      const gap = parseFloat(getComputedStyle(el).bottom) || 0
      root.style.setProperty('--consent-banner-space', `${Math.ceil(el.offsetHeight + gap * 2)}px`)
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      root.style.removeProperty('--consent-banner-space')
    }
  }, [visible])

  if (!visible) return null

  const finish = () => {
    const returnTo = closeBanner()
    if (returnTo && typeof returnTo.focus === 'function' && returnTo.isConnected) returnTo.focus()
  }

  const choose = (value) => {
    writeConsent(value)
    if (value === GRANTED) startAnalytics()
    else stopAnalytics()
    finish()
  }

  // Escape closes a reopened banner without changing the stored choice. On
  // first load a choice is required, so Escape does nothing there.
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && reopened && readConsent()) {
      event.stopPropagation()
      finish()
    }
  }

  const current = reopened ? readConsent()?.value : null

  return (
    <section
      className="consent-banner section-dark"
      aria-labelledby="consent-heading"
      tabIndex={-1}
      ref={ref}
      onKeyDown={onKeyDown}
    >
      <div className="consent-text">
        <p className="consent-heading" id="consent-heading">
          {consentCopy.heading}
        </p>
        <p className="consent-body">
          {consentCopy.body} <a href="/cookies">{consentCopy.policyLink}</a>
          {current && (
            <span className="consent-current">
              {' '}
              {current === GRANTED ? consentCopy.currentGranted : consentCopy.currentDenied}
            </span>
          )}
        </p>
      </div>
      <div className="consent-actions">
        <button type="button" className="btn consent-btn" onClick={() => choose(GRANTED)}>
          {consentCopy.accept}
        </button>
        <button type="button" className="btn consent-btn" onClick={() => choose(DENIED)}>
          {consentCopy.decline}
        </button>
      </div>
    </section>
  )
}

export default ConsentBanner
