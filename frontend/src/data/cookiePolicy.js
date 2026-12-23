// Cookie Policy text for /cookies. DRAFT for legal review. Every [bracketed]
// item is a placeholder to fill before cookiePolicy.status in site.js becomes
// 'approved'.
//
// Factual basis (checked when written, task 005): before the visitor chooses
// in the consent banner, nothing in frontend/src or the HTML entries uses
// document.cookie or web storage and no third-party script loads. Choosing
// writes one localStorage entry, fadc-consent-v1 (lib/consent.js). Accepting
// loads Google Analytics 4 (gtag.js, lib/analytics.js), which sets _ga and
// _ga_<container-id> (2 years each); ad storage, Google signals and ad
// personalisation are off. Declining (or withdrawing) deletes the _ga*
// cookies. The contact form POSTs to our own /api with no cookie set by the
// backend. If any of that changes, update this text first.
//
// Kept out of site.js so the text does not ship in the homepage bundle.
// `{email}` renders as a mailto: link to company.email. `cookieSettings: true`
// renders the "Cookie settings" button after the section.

export const cookiePolicyCopy = {
  draftBanner: 'Draft for legal review — not yet in effect.',
  eyebrow: 'Legal',
  title: 'Cookie Policy',
  updatedLabel: 'Effective date',
}

export const cookiePolicySections = [
  {
    id: 'c-summary',
    heading: 'In short',
    body: [
      'frontierdeploy.co is the website of Frontier AI Deployment Company, a brand operated by Digiplug Technologies Private Limited, a company incorporated in India (CIN U74999GJ2020PTC114190, GSTIN 24AAHCD7977R1ZN) with its registered office at Bipin Villa, Nr. Dashaporwad Society, Opp. Namohari Appartment, Paldi, Ahmedabad, Gujarat, India - 380007, and an operating office in Bengaluru, Karnataka ("Digiplug Technologies", "we", "us" or "our"). This site uses cookies only for Google Analytics, and only if you accept them. Until you click "Accept analytics", no analytics cookies are set and nothing is sent to Google. The site uses no advertising or social-media tracking.',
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
      'fadc-consent-v1 (local storage, strictly necessary) — set by us when you click "Accept analytics" or "Decline", to remember your choice and when you made it so the banner does not ask again on every page. It holds only "granted" or "denied" and a timestamp, is never sent to us or anyone else, and stays until you change your choice or clear your browser storage [renewal period for the consent choice — counsel to confirm].',
      '_ga (analytics cookie, only with your consent) — set by Google Analytics (provider: Google) to tell one visitor apart from another with a random identifier, so we can count visitors rather than page loads. Expires after 2 years.',
      '_ga_<container-id> (analytics cookie, only with your consent; on this site _ga_PQNK9BQCCX) — set by Google Analytics (provider: Google) to keep track of the current visit (session). Expires after 2 years.',
    ],
  },
  {
    id: 'c-analytics',
    heading: 'Google Analytics',
    body: [
      'If you accept, we use Google Analytics 4, a service provided by Google, to produce aggregate usage statistics: which pages and sections are viewed, which buttons and links are clicked, whether the contact form is started, sent or fails, the type of device and browser, and an approximate location. We use these statistics only to understand how the site is used and to improve it.',
      'Google Analytics never receives what you type into the contact form. IP addresses are truncated (anonymised) by Google Analytics, and we have turned off Google signals, advertising features and ad personalisation. Google may process this data outside India, including in the United States [Google\'s role and transfer safeguards — counsel to confirm]. Google explains how it uses data from sites that use its services at policies.google.com/technologies/partner-sites.',
    ],
  },
  {
    id: 'c-choice',
    heading: 'Your choice, and how to change it',
    body: [
      'On your first visit a banner asks whether you accept analytics cookies; "Accept analytics" and "Decline" are equally easy to choose, and the site works the same either way. You can change your mind at any time with "Cookie settings" at the bottom of every page, or the button below. If you withdraw consent, analytics stops straight away and we delete the Google Analytics cookies from this site.',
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
      'If we add other cookies or similar technologies, we will update this policy before they are used, list each one with its purpose and how long it lasts, and ask for your consent where the law requires it.',
    ],
  },
  {
    id: 'c-contact',
    heading: 'Contact',
    body: ['Questions about this policy: email [privacy contact — default {email}].'],
  },
]
