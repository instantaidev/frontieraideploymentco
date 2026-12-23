// Cookie Policy text for /cookies. DRAFT for legal review. Every [bracketed]
// item is a placeholder to fill before cookiePolicy.status in site.js becomes
// 'approved'.
//
// Factual basis (checked when written): nothing in frontend/src or the HTML
// entries uses document.cookie, localStorage, sessionStorage or indexedDB;
// there are no analytics, advertising or third-party scripts (fonts are system
// fonts); the contact form POSTs to our own /api with no cookie set by the
// backend. If any of that changes, update this text first.
//
// Kept out of site.js so the text does not ship in the homepage bundle.
// `{email}` renders as a mailto: link to company.email.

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
      'frontierdeploy.co is the website of Frontier AI Deployment Company, a brand operated by Digiplug Technologies Private Limited, a company incorporated in India (CIN U74999GJ2020PTC114190, GSTIN 24AAHCD7977R1ZN) with its registered office at Bipin Villa, Nr. Dashaporwad Society, Opp. Namohari Appartment, Paldi, Ahmedabad, Gujarat, India - 380007, and an operating office in Bengaluru, Karnataka ("Digiplug Technologies", "we", "us" or "our"). This site sets no cookies. It uses no analytics, advertising or social-media tracking, and loads no third-party scripts.',
    ],
  },
  {
    id: 'c-what',
    heading: 'What cookies are',
    body: [
      'Cookies are small text files a website can ask your browser to store. Similar technologies include local storage and session storage. This site uses none of them.',
    ],
  },
  {
    id: 'c-form',
    heading: 'The contact form',
    body: [
      'Sending the contact form does not set a cookie. Your details go only to our own server; our Privacy Policy explains how we store and delete them.',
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
      'If we ever add cookies or similar technologies — for example for analytics or spam protection — we will update this policy before they are used, list each one with its purpose and how long it lasts, and ask for your consent where the law requires it.',
    ],
  },
  {
    id: 'c-contact',
    heading: 'Contact',
    body: ['Questions about this policy: email [privacy contact — default {email}].'],
  },
]
