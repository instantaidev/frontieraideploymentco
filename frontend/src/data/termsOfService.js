// Terms of Service text for /terms. DRAFT for legal review: standard
// website-terms headings only. Every [bracketed] item is a placeholder the
// company or counsel must fill, and counsel must review the text, before
// termsOfService.status in site.js becomes 'approved'. No specific legal
// commitments, prices, SLAs, liability caps or jurisdictions are stated here.
//
// Kept out of site.js so the text does not ship in the homepage bundle.
// `{email}` renders as a mailto: link to company.email.

export const termsCopy = {
  draftBanner: 'Draft for legal review — not yet in effect.',
  eyebrow: 'Legal',
  title: 'Terms of Service',
  updatedLabel: 'Effective date',
}

export const termsSections = [
  {
    id: 't-acceptance',
    heading: 'Acceptance of these terms',
    body: [
      'These terms apply to your use of frontierdeploy.co (the "site"). Frontier AI Deployment Company is a brand operated by Digiplug Technologies Private Limited, a company incorporated in India (CIN U74999GJ2020PTC114190, GSTIN 24AAHCD7977R1ZN) with its registered office at Bipin Villa, Nr. Dashaporwad Society, Opp. Namohari Appartment, Paldi, Ahmedabad, Gujarat, India - 380007, and an operating office in Bengaluru, Karnataka ("Digiplug Technologies", "we", "us" or "our"). References in these terms to Frontier AI Deployment Company mean Digiplug Technologies acting under that brand. By using the site you agree to them. If you do not agree, please do not use the site.',
      'Our Privacy Policy and Cookie Policy explain how we handle personal data and cookies on the site.',
    ],
  },
  {
    id: 't-use',
    heading: 'Use of the site',
    body: [
      'You may use the site to learn about our services and to contact us, for lawful purposes only. You must not misuse it — for example by trying to gain unauthorised access to it, interfering with how it works, or sending automated or abusive messages through the contact form.',
      'These terms cover the website only. [Counsel to confirm: any engagement for our services is governed by a separate written agreement.]',
    ],
  },
  {
    id: 't-ip',
    heading: 'Intellectual property',
    body: [
      'The text, design, graphics and logos on the site belong to Digiplug Technologies or its licensors. "Frontier AI Deployment Company" and its logo are trademarks or brands of Digiplug Technologies [registration status — to confirm]. You may view and print pages for your own reference, but you may not copy, republish or use them commercially without our written permission.',
      'Names and trademarks of other organisations mentioned on the site belong to their respective owners.',
    ],
  },
  {
    id: 't-info',
    heading: 'Information only — no professional advice',
    body: [
      'The site describes our services in general terms. It is not professional, technical, legal or financial advice, and it is not an offer to provide services on any particular terms.',
    ],
  },
  {
    id: 't-links',
    heading: 'Third-party links',
    body: [
      'The site may link to websites run by others. We do not control those websites and are not responsible for their content or practices.',
    ],
  },
  {
    id: 't-disclaimers',
    heading: 'Disclaimers',
    body: [
      'We aim to keep the site accurate and available, but we do not guarantee that it is complete, current, uninterrupted or free of errors.',
      '[Scope of warranty disclaimer — to be completed by counsel.]',
    ],
  },
  {
    id: 't-liability',
    heading: 'Limitation of liability',
    body: ['[To be completed by counsel.]'],
  },
  {
    id: 't-changes',
    heading: 'Changes to these terms',
    body: [
      'We may update these terms from time to time. The date at the top of this page shows when they last changed. [How changes are notified — counsel to confirm.]',
    ],
  },
  {
    id: 't-law',
    heading: 'Governing law',
    body: ['[Governing law and jurisdiction — counsel to confirm.]'],
  },
  {
    id: 't-contact',
    heading: 'Contact',
    body: ['Questions about these terms: email [legal contact — default {email}].'],
  },
]
