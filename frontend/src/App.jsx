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

function App() {
  // Land on the section named in the URL fragment (B-1, R-1).
  useEffect(() => {
    scrollToHash()
  }, [])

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
