// Cookie Policy text for /cookies.
//
// Factual basis (checked when written): on every page view, unless the
// visitor has opted out, Google Analytics 4 loads (gtag.js, lib/analytics.js)
// and sets _ga and _ga_<container-id> (2 years each); ad storage, Google
// signals and ad personalisation are off. Opting out with "Cookie settings"
// writes one localStorage entry, fadc-consent-v1 (lib/consent.js), stops GA
// and deletes the _ga* cookies; turning analytics back on removes the entry.
// The LinkedIn Insight Tag (task 006, lib/linkedin.js, partner ID 10659660)
// loads insight.min.js from snap.licdn.com on every page view under the same
// opt-out; LinkedIn sets its own cookies (most on linkedin.com, third-party;
// li_fat_id can be first-party). Opting out stops it on later pages and
// deletes li_fat_id / li_sugr where the site can reach them. Each HTML entry
// also has a <noscript> LinkedIn pixel that the JS opt-out cannot stop.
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
      'frontierdeploy.co is the website of Frontier AI Deployment Company ("we", "us" or "our"). This site uses cookies for two things: Google Analytics, which we use to count visits and see how the site is used, and the LinkedIn Insight Tag, which we use to measure our advertising on LinkedIn. The Google Analytics and LinkedIn cookies are set when you visit, and you can opt out of both at any time (see "How to opt out" below).',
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
      'LinkedIn cookies (advertising cookies) — set by the LinkedIn Insight Tag (provider: LinkedIn) when you visit, such as li_sugr, bcookie, lidc, UserMatchHistory, AnalyticsSyncHistory and li_fat_id. Most of them are set on LinkedIn\'s own domain (linkedin.com) as third-party cookies; li_fat_id can be set on this site\'s domain. LinkedIn uses them to recognise your browser, to measure our campaigns and to build advertising audiences. LinkedIn decides how long they last; its Cookie Policy (linkedin.com/legal/cookie-policy) gives the details.',
      'fadc-consent-v1 (local storage, strictly necessary) — set by us only if you opt out of tracking, to remember that you opted out and when, so Google Analytics and the LinkedIn Insight Tag stay off on every page. It holds only "denied" and a timestamp, is never sent to us or anyone else, and is removed when you turn tracking back on or clear your browser storage.',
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
    id: 'c-linkedin',
    heading: 'LinkedIn Insight Tag',
    body: [
      'We use the LinkedIn Insight Tag, a service provided by LinkedIn, to measure how our advertising on LinkedIn performs, to show our ads on LinkedIn to people who have visited this site (retargeting and matched audiences), and to see aggregated information about our visitors, such as job function, industry and company size. LinkedIn gives us only aggregated reports; we cannot see who you are.',
      'When you visit, the tag sends LinkedIn the page address, the referring page, your IP address, your device and browser details and a timestamp, and LinkedIn reads and sets its cookies. If you are signed in to LinkedIn in the same browser, LinkedIn can connect the visit to your LinkedIn account. We may also tell LinkedIn when the contact form is sent or a "Book a deployment call" or email link is clicked, as a conversion; only a conversion number is sent, never what you type into the form. LinkedIn may process this data outside India. LinkedIn explains how it uses this data in its Privacy Policy (linkedin.com/legal/privacy-policy) and Cookie Policy (linkedin.com/legal/cookie-policy).',
    ],
  },
  {
    id: 'c-choice',
    heading: 'How to opt out',
    body: [
      'You can opt out of Google Analytics and the LinkedIn Insight Tag at any time with "Cookie settings" at the bottom of every page, or the button below. When you opt out, Google Analytics stops straight away, no further data is sent to LinkedIn from this site, we delete the Google Analytics cookies and the LinkedIn cookies set on this site\'s own domain, and both stay off on later visits from the same browser. You can turn them back on the same way. The site works the same either way. If you clear your browser storage, your opt-out is cleared too.',
      'LinkedIn cookies set on linkedin.com are third-party cookies that this site cannot delete. You can block or delete them, and any other cookies, in your browser settings. You can also use Google\'s opt-out browser add-on (tools.google.com/dlpage/gaoptout), and, if you have a LinkedIn account, control how LinkedIn uses data from other sites for ads in your LinkedIn settings (linkedin.com/psettings/advertising).',
      'If JavaScript is turned off in your browser, "Cookie settings" cannot run, and the page may load a small LinkedIn image (a tracking pixel) that tells LinkedIn about the visit. To stop it, block third-party cookies and images from linkedin.com in your browser settings.',
    ],
    cookieSettings: true,
  },
  {
    id: 'c-form',
    heading: 'The contact form',
    body: [
      'Sending the contact form does not set a cookie, and nothing you type into it is sent to Google Analytics or LinkedIn. Your details go only to our own server; our Privacy Policy explains how we store and delete them.',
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
