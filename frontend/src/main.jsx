import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import CookieSettingsPanel from './components/CookieSettingsPanel.jsx'
import { initAnalytics } from './lib/analytics.js'
import './index.css'

// Loads GA on every page view unless the visitor has opted out.
initAnalytics()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <CookieSettingsPanel />
  </StrictMode>,
)
