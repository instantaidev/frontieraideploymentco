// Privacy policy text for /privacy (design.md §4.4, requirements.md
// "Prerequisites" item 10, security.md SR-74/SR-75).
//
// Kept separate from site.js because site.js is shared with the homepage and
// the policy text must not ship in the homepage bundle.
//
// `{email}` renders as a mailto: link to company.email. Each section has
// `body` (paragraphs) and optionally `list` (bullet items).

export const privacyPolicyCopy = {
  eyebrow: 'Privacy',
  title: 'Privacy policy',
  updatedLabel: 'Last updated',
}

export const privacyPolicySections = [
  {
    id: 'p-who',
    heading: 'Who we are',
    body: [
      'frontierdeploy.co is the website of Frontier AI Deployment Company ("we", "us" or "our"). We decide how and why the personal information collected through this site is used and are responsible for it. This policy covers the details you send us through the contact form and the usage data collected by Google Analytics and the LinkedIn Insight Tag when you visit the site.',
    ],
  },
  {
    id: 'p-what',
    heading: 'What we collect',
    body: [
      'Your name, work email, company (if you give it) and the description of your workflow.',
      'To limit abuse we also process your IP address. Our application stores only a keyed one-way hash (HMAC) of it, never the address itself, and does not store your browser details. Separately, the request logs kept by our hosting provider record your IP address, browser user-agent and the referring page for every visit; see "How long we keep it".',
      'Usage statistics, when you visit the site: Google Analytics records which pages and sections you view, which buttons and links you click, whether the contact form was started, sent or failed (never its contents), your device and browser type and your approximate location, together with a random identifier stored in the _ga cookies. Your IP address is truncated (anonymised) by Google Analytics. You can opt out at any time with "Cookie settings" at the bottom of every page; our Cookie Policy lists the cookies and the other ways to opt out.',
      'Advertising measurement, when you visit the site: the LinkedIn Insight Tag sends LinkedIn the page address, the referring page, your IP address, your device and browser details and a timestamp, and LinkedIn sets its own cookies. When the contact form is sent or a "Book a deployment call" or email link is clicked, we may tell LinkedIn that this happened (a conversion number only, never the form contents). The same "Cookie settings" opt-out turns this off.',
    ],
  },
  {
    id: 'p-why',
    heading: 'Why we use it',
    body: [
      'Only to read and reply to your enquiry. We do not add you to a mailing list or use your details for marketing.',
      'Usage statistics (Google Analytics): to understand how the site is used and improve it. We do not use them to identify you or for advertising.',
      'Advertising measurement (LinkedIn Insight Tag): to measure how our advertising on LinkedIn performs, to show our ads on LinkedIn to people who have visited the site, and to see aggregated information about our visitors such as job function, industry and company size. LinkedIn gives us only aggregated reports, not information about individual visitors.',
    ],
  },
  {
    id: 'p-where',
    heading: 'Where it is stored',
    body: [
      'Enquiries are stored in a database in Mumbai, India. A copy is sent by email through Google Workspace (Gmail) to our team inbox, also hosted on Google Workspace, so an engineer can reply.',
    ],
  },
  {
    id: 'p-processors',
    heading: 'Who processes it for us',
    list: [
      'Google Cloud — hosts the website and the service that receives the form (Mumbai, India), and keeps the request logs described below.',
      'Supabase — hosts the enquiry database (Mumbai, India). Supabase staff may access it from outside India for support, under its data processing agreement.',
      'Google Workspace (Gmail), operated by Google — sends the notification email to our team, hosts our team inbox, and is used to receive and send enquiry emails. Google may process this data outside India, including in the United States.',
      'Google Analytics, operated by Google — measures how the site is used when you visit and gives us aggregate usage statistics. IP addresses are truncated (anonymised), no contact-form contents are sent, and Google signals and advertising features are turned off. You can opt out at any time. Google may process this data outside India, including in the United States.',
      'LinkedIn — receives the LinkedIn Insight Tag data described above, for advertising measurement, retargeting and aggregated visitor reports. No contact-form contents are sent. LinkedIn also uses this data for its own purposes as described in its Privacy Policy (linkedin.com/legal/privacy-policy). You can opt out at any time. LinkedIn may process this data outside India.',
    ],
  },
  {
    id: 'p-retention',
    heading: 'How long we keep it',
    list: [
      'Enquiry database: we delete each enquiry 12 months after we receive it. Deleted records can remain in encrypted database backups for up to about 7 days more.',
      'Hosting request logs: Google Cloud keeps request logs, which include your IP address and browser user-agent, for 30 days.',
      'Google Analytics: the _ga cookies expire after 2 years, unless you opt out (we then delete them) or delete them in your browser.',
      'LinkedIn: LinkedIn decides how long its cookies and the Insight Tag data are kept; its Cookie Policy and Privacy Policy give the details. When you opt out we delete the LinkedIn cookies set on this site\'s own domain; LinkedIn cookies on linkedin.com can only be deleted in your browser.',
    ],
  },
  {
    id: 'p-rights',
    heading: 'Your rights',
    body: [
      'You can ask us to access, correct or delete your details, or withdraw consent, at any time. If you are in the EU or UK you can also object to or restrict our use of your data, ask for a copy in a portable format, and complain to your data protection authority. In India you can raise a grievance with us and then with the Data Protection Board.',
      'You can opt out of analytics and LinkedIn tracking at any time with "Cookie settings" at the bottom of every page; Google Analytics stops straight away, no further data is sent to LinkedIn from this site, and the Google Analytics cookies and the LinkedIn cookies set on this site\'s own domain are deleted.',
    ],
  },
  {
    id: 'p-contact',
    heading: 'Contact',
    body: [
      'Email {email} with "Privacy" in the subject.',
    ],
  },
]
