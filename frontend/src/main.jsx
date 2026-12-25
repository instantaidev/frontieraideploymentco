import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import CookieSettingsPanel from './components/CookieSettingsPanel.jsx'
import { initTracking } from './lib/tracking.js'
import './index.css'

// Loads GA and the LinkedIn Insight Tag on every page view unless the
// visitor has opted out.
initTracking()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <CookieSettingsPanel />
  </StrictMode>,
)
