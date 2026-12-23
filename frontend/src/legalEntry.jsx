import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import LegalHeader from './components/LegalHeader.jsx'
import Footer from './components/Footer.jsx'
import './index.css'

// Shared bootstrap for the legal-page Vite entries (privacy.jsx, terms.jsx,
// cookies.jsx). None of them loads anything from the contact form.
export function renderLegalPage(Page) {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <LegalHeader />
      <Page />
      <Footer linkBase="/" />
    </StrictMode>,
  )
}
