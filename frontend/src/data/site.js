// Single source of truth for the landing page. Section ids double as the
// anchors the nav dropdowns link to, so ordering here drives both.

export const company = {
  name: 'Frontier AI Deployment Company',
  email: 'agent@frontierdeploy.co',
  site: 'frontierdeploy.co',
  siteUrl: 'https://frontierdeploy.co',
  ctaLabel: 'Book a deployment call',
}

export const stats = [
  { value: '7', label: 'Services, strategy to AI Ops' },
  { value: '8', label: 'Industries with AI-native products' },
  { value: '7', label: 'DeploymentOS layers under every build' },
  { value: '1', label: 'Team accountable end to end' },
]

export const services = [
  {
    id: 'ai-strategy',
    title: 'AI Strategy',
    body: 'Where AI earns its keep in your P&L, in what order, and what it costs to get there. A sequenced portfolio with owners and a build-or-buy call on every line.',
  },
  {
    id: 'ai-transformation',
    title: 'AI Transformation',
    body: 'Rebuilding the operating model around AI — processes, decision rights, governance and funding — so deployed systems change how the business runs, not just what it demos.',
  },
  {
    id: 'ai-integration',
    title: 'AI Integration',
    body: 'Wiring models into the systems of record — ERP, CRM, core banking, MES — with the identity, data contracts and audit trails your security review will ask for.',
  },
  {
    id: 'ai-ops',
    title: 'AI Ops',
    body: 'Running what we ship: on-call, drift and eval regression, cost per task, model upgrades. Production AI is an operated system, and someone has to own the pager.',
  },
  {
    id: 'ai-workforce',
    title: 'AI Workforce Transformation',
    body: 'Role-by-role redesign, enablement and incentives, so the people around a deployed system adopt it instead of routing around it.',
  },
  {
    id: 'ai-native-sdlc',
    title: 'AI-Native SDLC',
    body: 'Your delivery organisation rebuilt around agents: spec-to-code workflows, evals in CI, review gates that assume machine authorship. Throughput, with the controls intact.',
  },
  {
    id: 'agentic-ai',
    title: 'Agentic AI Development',
    body: 'Agents that take actions in real systems — scoped tools, human checkpoints, replayable traces — built for the failure modes, not the demo path.',
  },
]

export const industries = [
  {
    id: 'bfsi',
    title: 'BFSI',
    body: 'Underwriting, KYC remediation and surveillance copilots that hold up to the regulator.',
    applications: [
      'Underwriting copilot',
      'KYC remediation',
      'Surveillance copilots',
    ],
  },
  {
    id: 'manufacturing',
    title: 'Manufacturing',
    body: 'Yield, quality inspection and maintenance agents wired to the plant floor, not a dashboard.',
    applications: [
      'Yield optimisation',
      'Quality inspection',
      'Maintenance agents',
    ],
  },
  {
    id: 'aerospace',
    title: 'Aerospace',
    body: 'Airworthiness documentation, MRO triage and compliance evidence assembled automatically.',
    applications: [
      'Airworthiness documentation',
      'MRO triage',
      'Compliance evidence',
    ],
  },
  {
    id: 'defence',
    title: 'Defence',
    body: 'Sovereign, air-gapped deployments with full provenance on every model and prompt.',
    applications: [
      'Sovereign, air-gapped deployment',
      'Model and prompt provenance',
    ],
  },
  {
    id: 'retail',
    title: 'Retail',
    body: 'Assortment, pricing and service agents that read the catalogue as well as your buyers do.',
    applications: [
      'Assortment planning',
      'Pricing agents',
      'Service agents',
    ],
  },
  {
    id: 'supply-chain',
    title: 'Supply Chain',
    body: 'Demand sensing and exception handling that resolves the disruption instead of reporting it.',
    applications: [
      'Demand sensing',
      'Exception handling',
    ],
  },
  {
    id: 'logistics',
    title: 'Logistics',
    body: 'Dispatch, yard and freight-audit agents working the queue in real time.',
    applications: [
      'Dispatch agents',
      'Yard management',
      'Freight audit',
    ],
  },
  {
    id: 'real-estate',
    title: 'Real Estate',
    body: 'Lease abstraction, diligence and portfolio intelligence over documents nobody has read.',
    applications: [
      'Lease abstraction',
      'Due diligence',
      'Portfolio intelligence',
    ],
  },
]

export const osLayers = [
  {
    id: 'finetuning',
    title: 'Finetuning',
    body: 'Domain adaptation on your data, with the provenance and rollback story to match.',
  },
  {
    id: 'inferencing',
    title: 'Inferencing',
    body: 'Serving at a known latency and a known cost per task — in your cloud, region or rack.',
  },
  {
    id: 'evals',
    title: 'Evals',
    body: 'Task-level test suites that gate releases. If it cannot be evaluated, it does not ship.',
  },
  {
    id: 'observability',
    title: 'Observability',
    body: 'Traces, drift and spend on one pane, so a regression is a ticket rather than a rumour.',
  },
  {
    id: 'deployment-platform',
    title: 'Deployment Platform',
    body: 'Environments, secrets, guardrails and release pipelines, standard on day one.',
  },
  {
    id: 'fde-model',
    title: 'FDE-Led Deployment Model',
    body: 'Forward-deployed engineers inside your team — the delivery method, made part of the stack.',
  },
  {
    id: 'agentic-ai-factory',
    title: 'Agentic AI Factory',
    body: 'A repeatable line for building, evaluating and shipping agents — shared tools, templates and guardrails, so every new agent starts from a production-ready base.',
  },
]

export const phases = [
  {
    when: 'Week 1—2',
    title: 'Sit with the work',
    body: 'Our engineers work alongside your operators, find the tasks worth automating, and write down what "better" measures.',
  },
  {
    when: 'Week 3—8',
    title: 'Ship into production',
    body: 'One workflow, live, on DeploymentOS — real users, real data, evals in CI. No parallel pilot environment to migrate out of later.',
  },
  {
    when: 'Ongoing',
    title: 'Run it and widen it',
    body: 'We hold the pager while your team takes over, then repeat across the next workflow — or hand the whole thing off.',
  },
]

export const academicBackground = ['IIT', 'IIIT', 'IISc', 'BITS Pilani', 'IIM']

export const employers = [
  'Oracle Cloud Infrastructure',
  'Google',
  'Microsoft',
  'IBM',
  'Jio',
  'Honeywell',
  'Fidelity Investments',
  'Utopus Insights',
  'Okta',
]

// Section links are fragment-only so that on the homepage they stay
// same-document scrolls even when the URL has a query string
// (/?utm_source=…). Footer prefixes them with its `linkBase` prop ('/' on
// /privacy), and App.jsx scrolls to the hash after the first render.
//
// Footer "Company" column. The Services / Industries / DeploymentOS columns
// are built in Footer.jsx from `services`, `industries` and `osLayers`.
export const footerCompanyLinks = [
  { href: '#model', label: 'How we work' },
  { href: '#about', label: 'About' },
  { href: '#contact', label: 'Contact' },
]

// Footer "Legal" column: one static page each (separate Vite entries, see
// vite.config.js). Privacy Policy is the only footer link named "Privacy".
export const legalLinks = [
  { href: '/terms', label: 'Terms of Service' },
  { href: '/cookies', label: 'Cookie Policy' },
  { href: '/privacy', label: 'Privacy Policy' },
]

// Slim header shared by the legal pages (LegalHeader.jsx).
export const legalHeaderCopy = { backLink: 'Back to the homepage' }

// Contact form copy (design.md §4.1–4.3). `{email}` is rendered as a mailto:
// link to company.email. The field-error strings are also the canonical 400
// messages the backend returns verbatim (requirements.md "API contract"); the
// form shows a server message only if it is one of these exact strings.
export const contactForm = {
  fields: {
    name: { label: 'Name', placeholder: 'Your name' },
    email: { label: 'Work email', placeholder: 'you@company.com' },
    company: { label: 'Company', placeholder: 'Company and industry' },
    workflow: { label: 'The workflow', placeholder: 'What runs badly today, and who feels it' },
  },
  optionalMarker: '(optional)',
  honeypotLabel: 'Website',
  buttonIdle: 'Send it over',
  buttonBusy: 'Sending…',
  success:
    'Thanks — your message has reached our engineers. We reply within two working days.',
  counter: {
    many: '{n} characters left',
    one: '1 character left',
    none: 'No characters left',
  },
  errors: {
    name: {
      required: 'Enter your name.',
      tooLong: 'Shorten your name to 100 characters or fewer.',
      invalidChars: 'Remove line breaks and special characters from your name.',
    },
    email: {
      required: 'Enter your work email.',
      invalid: 'Enter an email address in the form name@company.com.',
      tooLong: 'Shorten the email address to 254 characters or fewer.',
    },
    company: {
      tooLong: 'Shorten the company name to 200 characters or fewer.',
      invalidChars: 'Remove line breaks and special characters from the company name.',
    },
    workflow: {
      required: 'Describe the workflow — a sentence or two is enough.',
      tooLong: 'Shorten this to 5,000 characters or fewer — one paragraph is enough.',
      invalidChars: 'Remove unsupported invisible characters from the description.',
    },
  },
  alerts: {
    rateLimited: {
      lead: 'Your message was not sent.',
      body: 'We have received several messages from your connection in a short time. Your text is still here — try again in a few minutes, or email us at {email}.',
    },
    serverError: {
      lead: 'Your message was not sent.',
      body: 'Something went wrong on our side. Your text is still here — try again in a minute, or email us at {email}.',
    },
    timeout: {
      lead: 'Your message may not have been sent.',
      body: 'Our server took too long to respond. Your text is still here — try again, or email us at {email}. If both arrive, we will reply once.',
    },
    offline: {
      lead: 'Your message was not sent.',
      body: 'Your device appears to be offline. Your text is still here — try again once you are back online, or email us at {email}.',
    },
    unreachable: {
      lead: 'Your message was not sent.',
      body: 'We could not reach our server. Your text is still here — try again in a minute, or email us at {email}.',
    },
    generic: {
      lead: 'Your message was not sent.',
      body: 'Your text is still here — reload the page and try again, or email us at {email}.',
    },
  },
  privacyNotice: {
    before: 'We use these details only to reply to your enquiry; our ',
    link: 'privacy policy',
    newTab: ' (opens in a new tab)',
    after: ' explains how we store them.',
  },
}

// Release gate (AC-34): go-live requires status 'approved' and every
// [bracketed] placeholder in data/privacyPolicy.js filled in. While 'draft',
// /privacy shows a draft banner. The policy text itself lives in
// data/privacyPolicy.js so it stays out of the homepage bundle (NFR performance).
export const privacyPolicy = {
  status: 'draft', // 'draft' | 'approved'
  updated: '23 December 2026',
}

// Same release gate for the other legal pages: while not 'approved', the page
// shows the draft banner. Text lives in data/termsOfService.js and
// data/cookiePolicy.js; every [bracketed] item must be filled and counsel must
// review before status becomes 'approved'.
export const termsOfService = {
  status: 'draft', // 'draft' | 'approved'
  updated: '23 December 2026',
}

export const cookiePolicy = {
  status: 'draft', // 'draft' | 'approved'
  updated: '23 December 2026',
}

// Google Analytics 4 (task 005). The measurement ID is a public value (it is
// in every page that loads gtag.js), not a secret. VITE_GA_MEASUREMENT_ID
// overrides it at build time; set it to an empty string to build without
// analytics. lib/analytics.js loads nothing until the visitor accepts.
export const analytics = {
  measurementId: 'G-36V46EBNZ9',
}

// Consent banner and the "Cookie settings" control (footer Legal column and
// /cookies). Both buttons get the same styling (equal prominence).
export const consentCopy = {
  heading: 'Analytics cookies',
  body: 'With your permission we use Google Analytics cookies to count visits and see which pages are used. Nothing is set or sent to Google unless you accept.',
  policyLink: 'Cookie Policy',
  accept: 'Accept analytics',
  decline: 'Decline',
  settings: 'Cookie settings',
  // Shown when the banner is reopened from "Cookie settings".
  currentGranted: 'Analytics is currently on.',
  currentDenied: 'Analytics is currently off.',
}
