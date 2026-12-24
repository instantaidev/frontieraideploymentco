// Cookie Policy text for /cookies.
//
// Factual basis (checked when written): on every page view, unless the
// visitor has opted out, Google Analytics 4 loads (gtag.js, lib/analytics.js)
// and sets _ga and _ga_<container-id> (2 years each); ad storage, Google
// signals and ad personalisation are off. Opting out with "Cookie settings"
// writes one localStorage entry, fadc-consent-v1 (lib/consent.js), stops GA
// and deletes the _ga* cookies; turning analytics back on removes the entry.
// Nothing else in frontend/src or the HTML entries uses document.cookie or
// web storage. The contact form POSTs to our own /api with no cookie set by
// the backend. If any of that changes, update this text first.
//
// Kept out of site.js so the text does not ship in the homepage bundle.
// `{email}` renders as a mailto: link to company.email. `cookieSettings: true`
// renders the "Cookie settings" button after the section.

export const cookiePolicyCopy = {
  eyebrow: 'Legal',
  title: 'Cookie Policy',
  updatedLabel: 'Effective date',
}

export const cookiePolicySections = [
  {
    id: 'c-summary',
    heading: 'In short',
    body: [
      'frontierdeploy.co is the website of Frontier AI Deployment Company, a brand operated by Digiplug Technologies Private Limited, a company incorporated in India (CIN U74999GJ2020PTC114190, GSTIN 24AAHCD7977R1ZN) with its registered office at Bipin Villa, Nr. Dashaporwad Society, Opp. Namohari Appartment, Paldi, Ahmedabad, Gujarat, India - 380007, and an operating office in Bengaluru, Karnataka ("Digiplug Technologies", "we", "us" or "our"). This site uses cookies only for Google Analytics, which we use to count visits and see how the site is used. The Google Analytics cookies are set when you visit, and you can opt out at any time (see "How to opt out" below). The site uses no advertising or social-media tracking.',
    ],
  },
  {
    id: 'c-what',
    heading: 'What cookies are',
    body: [
      'Cookies are small text files a website can ask your browser to store. Similar technologies include local storage and session storage. The next section lists everything this site stores on your device.',
    ],
  },
  {
    id: 'c-list',
    heading: 'Cookies and storage we use',
    list: [
      '_ga (analytics cookie) — set by Google Analytics (provider: Google) when you visit, to tell one visitor apart from another with a random identifier, so we can count visitors rather than page loads. Expires after 2 years.',
      '_ga_PQNK9BQCCX (analytics cookie) — set by Google Analytics (provider: Google) when you visit, to keep track of the current visit (session). Expires after 2 years.',
      'fadc-consent-v1 (local storage, strictly necessary) — set by us only if you opt out of analytics, to remember that you opted out and when, so analytics stays off on every page. It holds only "denied" and a timestamp, is never sent to us or anyone else, and is removed when you turn analytics back on or clear your browser storage.',
    ],
  },
  {
    id: 'c-analytics',
    heading: 'Google Analytics',
    body: [
      'We use Google Analytics 4, a service provided by Google, to produce aggregate usage statistics: which pages and sections are viewed, which buttons and links are clicked, whether the contact form is started, sent or fails, the type of device and browser, and an approximate location. We use these statistics only to understand how the site is used and to improve it.',
      'Google Analytics never receives what you type into the contact form. IP addresses are truncated (anonymised) by Google Analytics, and we have turned off Google signals, advertising features and ad personalisation. Google may process this data outside India, including in the United States. Google explains how it uses data from sites that use its services at policies.google.com/technologies/partner-sites.',
    ],
  },
  {
    id: 'c-choice',
    heading: 'How to opt out',
    body: [
      'You can opt out of Google Analytics at any time with "Cookie settings" at the bottom of every page, or the button below. When you opt out, analytics stops straight away, we delete the Google Analytics cookies from this site, and analytics stays off on later visits from the same browser. You can turn it back on the same way. The site works the same either way. If you clear your browser storage, your opt-out is cleared too.',
      'You can also block or delete cookies in your browser settings, or use Google\'s opt-out browser add-on (tools.google.com/dlpage/gaoptout).',
    ],
    cookieSettings: true,
  },
  {
    id: 'c-form',
    heading: 'The contact form',
    body: [
      'Sending the contact form does not set a cookie, and nothing you type into it is sent to Google Analytics. Your details go only to our own server; our Privacy Policy explains how we store and delete them.',
    ],
  },
  {
    id: 'c-cache',
    heading: 'What your browser may store anyway',
    body: [
      "Like any website, your browser may keep a cached copy of the site's pages, images and other files so they load faster next time. This is standard browser behaviour, not something we set, and you can clear it at any time in your browser settings.",
    ],
  },
  {
    id: 'c-changes',
    heading: 'If this changes',
    body: [
      'If we add other cookies or similar technologies, we will update this policy before they are used and list each one with its purpose and how long it lasts.',
    ],
  },
  {
    id: 'c-contact',
    heading: 'Contact',
    body: ['Questions about this policy: email {email}.'],
  },
]
