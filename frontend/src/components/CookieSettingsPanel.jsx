import { useEffect, useReducer, useRef, useSyncExternalStore } from 'react'
import { cookieSettingsCopy } from '../data/site.js'
import {
  clearOptOut,
  closeCookieSettings,
  getSettingsState,
  isOptedOut,
  subscribeSettings,
  writeOptOut,
} from '../lib/consent.js'
import { isAnalyticsAvailable, startAnalytics, stopAnalytics } from '../lib/analytics.js'

// Small non-modal dialog fixed to the bottom of the viewport, opened only by
// a "Cookie settings" button (footer Legal column, /cookies). Focus moves
// into it on open and back to the opener on close (Close button or Escape);
// focus is not trapped and the page stays usable. While it is open,
// --cookie-panel-space pads the page and the scroll-padding so nothing is
// stuck underneath it.
function CookieSettingsPanel() {
  const { open } = useSyncExternalStore(subscribeSettings, getSettingsState, getSettingsState)
  const [, rerender] = useReducer((n) => n + 1, 0)
  const ref = useRef(null)
  const visible = open && isAnalyticsAvailable()

  useEffect(() => {
    if (visible) ref.current?.focus()
  }, [visible])

  useEffect(() => {
    const root = document.documentElement
    const el = ref.current
    if (!visible || !el) return undefined
    const update = () => {
      const gap = parseFloat(getComputedStyle(el).bottom) || 0
      root.style.setProperty('--cookie-panel-space', `${Math.ceil(el.offsetHeight + gap * 2)}px`)
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      root.style.removeProperty('--cookie-panel-space')
    }
  }, [visible])

  if (!visible) return null

  const optedOut = isOptedOut()

  const close = () => {
    const returnTo = closeCookieSettings()
    if (returnTo && typeof returnTo.focus === 'function' && returnTo.isConnected) returnTo.focus()
  }

  // The panel stays open so the visitor sees the new state; the status line
  // is a polite live region, and the toggle button keeps focus (same element,
  // new label).
  const toggle = () => {
    if (optedOut) {
      clearOptOut()
      startAnalytics()
    } else {
      writeOptOut()
      stopAnalytics()
    }
    rerender()
  }

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  return (
    <div
      className="cookie-panel section-dark"
      role="dialog"
      aria-labelledby="cookie-panel-heading"
      aria-describedby="cookie-panel-status"
      tabIndex={-1}
      ref={ref}
      onKeyDown={onKeyDown}
    >
      <div className="cookie-panel-text">
        <h2 className="cookie-panel-heading" id="cookie-panel-heading">
          {cookieSettingsCopy.heading}
        </h2>
        <p className="cookie-panel-status" id="cookie-panel-status" aria-live="polite">
          {optedOut ? cookieSettingsCopy.statusOff : cookieSettingsCopy.statusOn}
        </p>
        <p className="cookie-panel-body">
          {cookieSettingsCopy.body} <a href="/cookies">{cookieSettingsCopy.policyLink}</a>
        </p>
      </div>
      <div className="cookie-panel-actions">
        <button type="button" className="btn cookie-panel-btn" onClick={toggle}>
          {optedOut ? cookieSettingsCopy.optIn : cookieSettingsCopy.optOut}
        </button>
        <button type="button" className="btn cookie-panel-btn" onClick={close}>
          {cookieSettingsCopy.close}
        </button>
      </div>
    </div>
  )
}

export default CookieSettingsPanel
