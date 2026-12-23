import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import ConsentBanner from './components/ConsentBanner.jsx'
import { initAnalytics } from './lib/analytics.js'
import './index.css'

// Loads GA only if consent was granted earlier; otherwise opens the banner.
initAnalytics()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ConsentBanner />
    <App />
  </StrictMode>,
)
