import { useEffect } from 'react'
import Nav from './components/Nav.jsx'
import Hero from './components/Hero.jsx'
import Services from './components/Services.jsx'
import Industries from './components/Industries.jsx'
import DeploymentOS from './components/DeploymentOS.jsx'
import HowWeWork from './components/HowWeWork.jsx'
import About from './components/About.jsx'
import Contact from './components/Contact.jsx'
import CtaBand from './components/CtaBand.jsx'
import Footer from './components/Footer.jsx'
import { scrollToHash } from './lib/scrollToHash.js'
import { observeSectionViews } from './lib/analytics.js'

// section_view is sent once per page for these sections (task 005).
const TRACKED_SECTIONS = ['services', 'products', 'os', 'model', 'about', 'contact']

function App() {
  // Land on the section named in the URL fragment (B-1, R-1).
  useEffect(() => {
    scrollToHash()
  }, [])

  useEffect(() => observeSectionViews(TRACKED_SECTIONS), [])

  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Services />
        <Industries />
        <DeploymentOS />
        <HowWeWork />
        <About />
        <Contact />
        <CtaBand />
      </main>
      <Footer />
    </>
  )
}

export default App
