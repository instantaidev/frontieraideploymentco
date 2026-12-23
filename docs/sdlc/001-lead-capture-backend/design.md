# 001 — Design: contact form wiring, states, and `/privacy`

- Track: **Full**. Phase: UI/UX (this file). Reads: `requirements.md` (Gate 1 approved
  2026-12-19 with all OQ defaults and Supabase as the database).
- Owner of the next step: `secops-engineer` (design review), then `frontend-engineer`.
- Files the design touches: `frontend/src/components/Contact.jsx`, `Footer.jsx`,
  `frontend/src/data/site.js`, `frontend/src/index.css`, a new `frontend/privacy/index.html`
  plus `frontend/src/privacy.jsx` and `frontend/src/components/PrivacyPolicy.jsx`,
  `frontend/vite.config.js` (second entry and the `/api` dev proxy). `Hero.jsx`,
  `CtaBand.jsx` and `Nav.jsx` keep their markup. They inherit only the site-wide focus-ring fix.

Decisions that apply throughout:
- Same-origin `POST /api/enquiries` (OQ-3). Turnstile in managed mode with `appearance:
  'interaction-only'` plus a honeypot (OQ-4). Workflow is required (OQ-10). Success copy is
  per OQ-9 and appears only after a 2xx. There is no auto-acknowledgement email (OQ-6).
- "Book a deployment call" keeps its label and still links to `#contact` (Hero, Nav,
  CtaBand). Calendar booking is out of scope.
- No animation is added anywhere, so reduced motion needs nothing new beyond the existing
  `scroll-behavior` override.

---

## 1. Placement

| Where | What changes |
|---|---|
| `#contact` section, right column (`.contact-form`) | Form gets labels with an optional marker, `autocomplete`, `maxlength`, inline errors, a Turnstile slot, a hidden honeypot, a feedback block (live regions), the submit button with a busy state, and the privacy notice directly under the button. |
| `#contact` section, left column | No change. The lede and the email / web details stay. The lede promise ("replies within two working days") is consistent with OQ-9. |
| Global `:focus-visible` | The ring colour becomes a token that is black on light grounds and peach on `.section-dark`. This fixes the 1.75:1 ring site-wide, including the peach CTA band where the ring is currently invisible. |
| Footer | A "Privacy" link is added. All footer hrefs become root-relative (`/#services` …) so they also work on `/privacy`. |
| New page `/privacy` | A separate Vite HTML entry (see §1.1) with a slim header, the policy body, and the shared footer. |

### 1.1 How `/privacy` is served: second Vite entry (multi-page build)

**Decision:** add `frontend/privacy/index.html` as a second `build.rollupOptions.input`.
Vite emits `dist/privacy/index.html`. It loads a small module, `src/privacy.jsx`, which renders
`<PrivacyHeader/>`, `<PrivacyPolicy/>` and the existing `<Footer/>`, and imports `index.css`.

Why this and not an in-app view (`if (location.pathname === '/privacy')` in `main.jsx`):
1. **Correct document metadata without JS hacks.** The page gets its own static `<title>`,
   `<meta name="description">` and `<link rel="canonical" href="https://frontierdeploy.co/privacy">`
   in HTML. An in-app view inherits the homepage's title and description and would have to
   patch them at runtime. That is weaker for SEO (the NFR says `/privacy` is indexable).
2. **No routing logic.** The site has no router, and adding pathname branching to `main.jsx`
   starts one. A second entry keeps `App.jsx` untouched.
3. **Works with the existing nginx config.** With the directory `dist/privacy/` present,
   `try_files $uri $uri/ /index.html` resolves `/privacy` through `$uri/` and the `index`
   directive to `privacy/index.html`. Nothing in `nginx.conf` changes (AC-S2 is unaffected).
   It also keeps working if the SPA fallback is later tightened to a 404.
4. **CSP-safe.** It needs no inline script or style. Vite emits external hashed module and CSS
   files, which `script-src 'self'; style-src 'self'` allow. Turnstile is **not** loaded on
   this page.
5. **The bundle is shared.** React and `index.css` are common chunks, so the extra weight is
   the policy text only. The homepage's initial JS bundle does not grow from the policy.

Verification items for devops/QA, because I cannot run them from a design:
`curl -sI https://frontierdeploy.co/privacy` must return `200` with the privacy `<title>`,
not a `301` to `/privacy/` and not the homepage. If nginx answers `301 → /privacy/`, that is
acceptable functionally, and the canonical tag still names `/privacy`. In Vite dev,
`http://localhost:5173/privacy` must serve the privacy entry. If Vite 5's HTML fallback serves
the homepage instead, use `/privacy/` in dev only.

Links to the page use `/privacy` everywhere.

---

## 2. Structure

### 2.1 Contact form (`Contact.jsx`)

Element hierarchy, top to bottom inside `.contact-form`. The class names are existing
classes unless they are marked **new**.

```
<form class="contact-form" novalidate aria-labelledby="contact-title" onSubmit>
  <div class="field">
    <label for="c-name">Name</label>
    <input class="input" id="c-name" name="name" type="text"
           autocomplete="name" autocapitalize="words" required maxlength="100"
           placeholder="Your name"
           aria-invalid="true|undefined" aria-describedby="c-name-error (only when error)">
    <p class="field-error" id="c-name-error">…</p>              ← new; rendered only with an error
  </div>
  <div class="field">
    <label for="c-email">Work email</label>
    <input class="input" id="c-email" name="email" type="email"
           autocomplete="email" autocapitalize="off" spellcheck="false"
           required maxlength="254" placeholder="you@company.com" …>
    <p class="field-error" id="c-email-error">…</p>
  </div>
  <div class="field">
    <label for="c-company">Company <span class="field-optional">(optional)</span></label>   ← new span
    <input class="input" id="c-company" name="company" type="text"
           autocomplete="organization" maxlength="200" placeholder="Company and industry" …>
    <p class="field-error" id="c-company-error">…</p>
  </div>
  <div class="field">
    <label for="c-workflow">The workflow</label>
    <textarea class="input" id="c-workflow" name="workflow" rows="4"
              required maxlength="5000"
              placeholder="What runs badly today, and who feels it"
              aria-describedby="[c-workflow-error] [c-workflow-count]"></textarea>
    <p class="field-error" id="c-workflow-error">…</p>
    <p class="field-hint" id="c-workflow-count">…</p>            ← new; only when ≤ 500 chars remain
  </div>

  <div class="hp-field" aria-hidden="true">                       ← new (honeypot, AC-13)
    <label for="c-website">Website</label>
    <input id="c-website" name="website" type="text" tabindex="-1" autocomplete="off">
  </div>

  <div class="contact-turnstile" id="c-turnstile"></div>          ← new; Turnstile renders here

  <div class="contact-feedback">                                  ← new wrapper
    <div role="status" class="contact-status"> [success message] </div>   ← always in DOM (AC-6)
    <div role="alert"  class="contact-status"> [error message]   </div>   ← always in DOM (AC-6)
  </div>

  <div class="contact-submit">
    <button type="submit" class="btn btn-primary"
            aria-disabled="true|undefined">Send it over | Sending…</button>
  </div>

  <p class="contact-privacy" id="c-privacy">                      ← new (AC-8)
    We use these details only to reply to your enquiry; our
    <a href="/privacy" target="_blank" rel="noopener">privacy policy<span class="visually-hidden"> (opens in a new tab)</span></a>
    explains how we store them.
  </p>
</form>
```

Notes:
- The `<h2>` in the left column gets `id="contact-title"`. It is already the visible heading
  for the form.
- `novalidate` turns off browser bubbles so that every error uses one designed pattern. The
  `required`, `type="email"` and `maxlength` attributes stay, because AC-7 requires them to
  match the server, and assistive tech still reads "required".
- **Required indication:** three of the four fields are required, so only the optional one is
  marked, with "(optional)". `required` exposes the rest to assistive tech. No asterisks.
- **Field names in the JSON body:** `name`, `email`, `company`, `workflow`, `website`
  (honeypot) and `turnstileToken`. The backend owns the final names of the last two, because
  AC-9 rejects unknown fields. The frontend and backend engineers must agree on them before
  build.
- The honeypot uses `aria-hidden="true"` on its wrapper, `tabindex="-1"` and
  `autocomplete="off"`. It is hidden by off-screen positioning (not `display:none`, which some
  bots skip). Its label exists only so that the markup validates.
- The `.contact-feedback` block sits **above** the button so that the privacy notice can be
  **directly below** the button, as AC-8 requires. A message placed right above the button is
  still where the eye is when the user presses it.
- The mailto inside error messages uses `company.email`. Never hard-code the address.
- Copy lives in `site.js` (see §4). Add a `contactForm` export with labels, placeholders,
  errors and messages, and a `privacyPolicy` export.

### 2.2 CSS: new tokens

Both are added to `:root` in `index.css`. Each is justified because no existing token passes
the contrast it is needed for.

| Token | Value | Re-pointed in `.section-dark` | Why it is needed |
|---|---|---|---|
| `--color-focus` | `var(--color-black)` (#141414) | `var(--color-accent)` (#f0b896) | Peach is 1.75:1 on white, so it fails 2.4.11/1.4.11. Black is 18.9:1 on white, about 17.1:1 on `--color-surface` and about 10.5:1 on the peach CTA band. Peach is 11.1:1 on `#0d0d0d`, so dark sections keep the brand ring. |
| `--color-error` | `#a3271f` | not re-pointed (the form is only on light ground) | Error text and invalid borders. It is 7.3:1 on `#ffffff` and 6.6:1 on `#f7f3ef`. The palette has no red, and the pastel blush is a background, not a text colour. |

Rule change: `:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }`.
`::selection` keeps the peach.

**Input border: no new token.** `.input` changes from `border-color: var(--color-border)`
(#e6e1db, 1.3:1) to `var(--color-gray-mid)` (#5a5a5a). That is 6.9:1 against the white input
fill and 6.3:1 against the `#f7f3ef` section, so it passes 1.4.11 (3:1). Hover becomes
`var(--color-black)`. The flat, square, ink-led look of the site suits a mid-grey 1px border.
`--color-border` stays for decorative hairlines, which have no contrast requirement.

### 2.3 CSS: new or changed component classes

All values use existing tokens unless stated otherwise.

| Class | Spec |
|---|---|
| `.input` | `border: 1px solid var(--color-gray-mid)`. The `:hover` border is `var(--color-black)`. `:focus-visible` keeps `border-color: var(--color-black); outline-offset: 0`, and the global ring is now black, so the result is a 3px ink ring. |
| `.input[aria-invalid='true']` | `border-color: var(--color-error); box-shadow: inset 0 0 0 1px var(--color-error);`. The border looks 2px thick, so its shape changes as well as its colour (1.4.1). The text message is the primary cue. |
| `.field-optional` | `font-weight: 400`. It inherits the label colour (`--color-text-muted`, #545454, 6.9:1 on surface). |
| `.field-error` | `margin: 6px 0 0; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--color-error);` |
| `.field-hint` | `margin: 6px 0 0; font-size: 13px; line-height: 18px; color: var(--color-text-muted);` |
| `.hp-field` | `position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden;` |
| `.visually-hidden` | The standard clip pattern: `position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; border:0;` |
| `.contact-turnstile` | `min-height: 0`. When Turnstile shows an interactive widget (rare in interaction-only mode), it renders at its own height of about 65px. The `contact-form` grid gap of 20px provides the spacing. No other styles, because the widget is in a cross-origin iframe. |
| `.contact-feedback` | `display: grid; gap: 0`. When both regions are empty, it collapses to zero height, so there is no layout gap. Use `.contact-feedback:empty`-safe markup, meaning no whitespace text nodes. |
| `.contact-status:empty` | `display: none` must **not** be used, because live regions must stay rendered. Empty `div`s already have zero height, so no rule is needed. |
| `.contact-sent` (success, existing class, extended) | `display: block; padding: 12px 16px; font-size: 15px; line-height: 24px; font-weight: 600; color: var(--color-text-strong); background: var(--color-pastel-mint); border-left: 3px solid var(--color-black);`. Contrast is 13.2:1. |
| `.contact-error` (new) | `display: block; padding: 12px 16px; font-size: 15px; line-height: 24px; color: var(--color-text-strong); background: var(--color-pastel-blush); border-left: 3px solid var(--color-error);`. The first sentence is wrapped in `<strong>`. A link inside it is underlined in `--color-text-strong`. Contrast is about 12.6:1. |
| `.btn-primary[aria-disabled='true']` | `cursor: progress;`. It keeps full colour, so "Sending…" stays legible (black/white, 18.9:1). Hover is suppressed with `.btn-primary[aria-disabled='true']:hover { background: var(--color-black); }`. |
| `.contact-privacy` | `margin: 0; font-size: 14px; line-height: 22px; max-width: 52ch; color: var(--color-text-muted);`. The link inside uses the `.contact-detail a` underline treatment (accent `text-decoration-color`, 2px, offset 4px) and `color: var(--color-text-strong)`. The underline is the link cue, so it does not depend on colour. |
| `.contact-submit` | Unchanged. It now holds only the button. |

Privacy page classes are in §2.5.

### 2.4 Footer (`Footer.jsx`, `site.js`)

- `footerLinks` hrefs become `/#services`, `/#products`, `/#os`, `/#about` and `/#contact`.
  On `/` these are same-document fragment navigations, so the behaviour is unchanged. On
  `/privacy` they go back to the homepage section.
- Append `{ href: '/privacy', label: 'Privacy' }`. It opens in the same tab.
- No new styles. `.footer-links` already wraps, and the links have 24px line-height with 24px
  gaps, which meets 2.5.8.

### 2.5 `/privacy` page

```
privacy/index.html
  <title>Privacy policy — Frontier AI Deployment Company</title>
  <meta name="description" content="How Frontier AI Deployment Company collects, stores and deletes the details you send through the contact form.">
  <link rel="canonical" href="https://frontierdeploy.co/privacy">
  <meta name="theme-color" content="#0d0d0d">  (same favicon as index.html)
  <div id="root"></div> <script type="module" src="/src/privacy.jsx"></script>

PrivacyHeader (new, small; in privacy.jsx or components/PrivacyHeader.jsx)
  <header class="site-nav">
    <a class="nav-brand" href="/">Frontier AI Deployment Company</a>
    <a class="nav-link" href="/">Back to the homepage</a>
    <a class="btn btn-primary" href="/#contact">Book a deployment call</a>
  </header>

<main class="policy">                                            ← new
  <div class="shell policy-shell">                               ← new modifier
    [draft only] <p class="policy-draft" role="note">…</p>       ← new
    <span class="eyebrow">Privacy</span>
    <h1 class="section-title policy-title">Privacy policy</h1>
    <p class="policy-meta">Last updated {date}</p>
    <section aria-labelledby="p-who">
      <h2 class="policy-heading" id="p-who">Who we are</h2>
      <p class="policy-body">…</p> / <ul class="policy-list"><li>…</li></ul>
    </section>
    … one <section> per heading in §4.4 …
  </div>
</main>
<Footer/>   (shared component, with the root-relative links from §2.4)
```

Why the page does not reuse `Nav`: its dropdowns link to `#…` anchors that do not exist on
`/privacy`, and a policy page needs no product menus. The header reuses `.site-nav`,
`.nav-brand`, `.nav-link` and `.btn-primary` unchanged, so the page reads as the same site.

New classes:

| Class | Spec |
|---|---|
| `.policy` | `background: var(--color-bg); border-top: 1px solid var(--color-border);` |
| `.policy-shell` | `padding-block: 72px 88px;` and an inner measure of `max-width: 68ch` on the text blocks, not on the shell, so the left edge aligns with the header. |
| `.policy-title` | `margin: 0 0 12px;` |
| `.policy-meta` | `font-size: 14px; color: var(--color-text-muted); margin: 0 0 40px;` |
| `.policy-heading` | `font-size: 23px; line-height: 29px; margin: 40px 0 12px;`. This matches `.phase-title`. |
| `.policy-body`, `.policy-list li` | `font-size: 17px; line-height: 29px; color: var(--color-text-muted); max-width: 68ch;`. This matches `.about-body`. The `ul` uses `padding-left: 1.25em; margin: 0 0 12px;`. |
| `.policy-body a`, `.policy-list a` | The same underline treatment as `.contact-detail a`. |
| `.policy-draft` | `background: var(--color-pastel-yellow); color: var(--color-text-strong); font-weight: 600; padding: 12px 16px; border-left: 3px solid var(--color-black); margin: 0 0 32px;`. Contrast is about 13:1. It is rendered only when `privacyPolicy.status === 'draft'`. |

---

## 3. States

The submit handler holds an in-flight `useRef` guard that is set **synchronously** before any
state update. A double click or a repeated Enter therefore produces one request (AC-2).

### 3.1 Form-level state machine

| State | Trigger | Button | Fields | Feedback regions | Focus |
|---|---|---|---|---|---|
| **Idle** | Initial load | "Send it over", enabled | Editable and empty | Both empty | Unchanged |
| **Field invalid (client)** | Submit with failing client validation (AC-7) | Enabled | Values kept. Each failing field gets `aria-invalid="true"`, `.field-error` text, and `aria-describedby` pointing at the error. | Both empty. The inline errors and focus carry the message, so there is no double announcement. | Moves to the **first** invalid field in DOM order. The browser scrolls it into view, and `[id] { scroll-margin-top: var(--nav-offset) }` keeps it clear of the sticky nav (2.4.11). |
| **Submitting** | Valid submit | "Sending…", `aria-disabled="true"`. Clicks and Enter do nothing. | `readOnly` (focus is kept, values are visible) | Both cleared at the start of the attempt | Stays on the button. It is not `disabled`, so focus is not dropped to `<body>`. |
| **Waiting for Turnstile token** | Submit before the token exists | Same as Submitting | Same | Same | Same. Wait up to **8 s** for the token, then continue to the POST or go to *Turnstile failed*. This wait counts inside the overall 15 s budget. |
| **Success** | Any 2xx (201 expected) | Back to "Send it over" | **Cleared.** All field errors are cleared. | `role="status"` gets the success message (`.contact-sent`). | Stays on the button. Turnstile is reset for a possible next enquiry. |
| **Server field errors (400 with field keys)** | `{ errors: { name/email/company/workflow } }` | Re-enabled | Values kept. Inline errors as in *Field invalid*. | Empty, unless a `captcha` key is also present (see below). | First invalid field (AC-4) |
| **Turnstile rejected (400 `errors.captcha`)** | Expired or invalid token | Re-enabled | Values kept | `role="alert"`: *captcha-expired* copy | Stays on the button. Call `turnstile.reset()` so a fresh token is ready for the retry. |
| **Turnstile failed client-side** | The widget `error-callback`, the script fails to load (blocked, offline, CSP), or no token after 8 s | Re-enabled | Values kept | `role="alert"`: *captcha-failed* copy | Stays on the button |
| **Turnstile expired before submit** | The token expires while the user is still typing (300 s) | No visible change | No visible change | No visible change | The widget's `refresh-expired: 'auto'` gets a new token silently. Only a later server 400 `captcha` surfaces it. |
| **Rate limited (429)** | Per-IP or global cap | Re-enabled | Values kept | `role="alert"`: *rate-limited* copy | Stays on the button |
| **Server error (5xx, or a non-JSON response such as an LB 502/503 or 404)** | Backend down, DB down, siteverify unreachable (503) | Re-enabled | Values kept | `role="alert"`: *server-error* copy | Stays on the button |
| **Timeout (15 s, `AbortController`)** | Cold start plus a stall | Re-enabled | Values kept | `role="alert"`: *timeout* copy | Stays on the button |
| **Network offline** | `fetch` rejects and `navigator.onLine === false` | Re-enabled | Values kept | `role="alert"`: *offline* copy | Stays on the button |
| **Network unreachable** | `fetch` rejects while online (DNS, TLS, LB) | Re-enabled | Values kept | `role="alert"`: *unreachable* copy | Stays on the button |
| **Other client error (400 without known keys, 403, 405, 413, 415)** | This should not happen from the real form | Re-enabled | Values kept | `role="alert"`: *generic* copy | Stays on the button |

Rules:
- **A "Thanks" message never appears** in any state except Success (AC-3, AC-5, AC-S6).
- **Clearing field errors:** once a field shows an error, it is re-validated on every `input`
  event, and the error disappears as soon as the value is valid. Errors are never shown before
  the first submit attempt. Errors do not appear on blur alone.
- **Clearing messages:** the error alert stays until the next submit attempt. The success
  status is cleared when the user next types in any field, so a stale "Thanks" never sits next
  to a new draft. Clearing a live region is silent.
- **Repeated identical errors** (for example two 5xx in a row) must be re-announced. Empty the
  `role="alert"` node, then set the text on the next frame (`requestAnimationFrame`), or key the
  inner element by attempt number.
- **Response classification order:** 2xx, then 400 with JSON `errors`, then 429, then
  `status >= 500` or a non-JSON body, then other 4xx. A missing or unparseable JSON body on a
  2xx still counts as success, because AC-3 keys on 2xx. Never render a server body that is not
  JSON.
- Use **no** `console.error` or uncaught rejections for expected failures (AC-S6). Catch
  everything in the submit handler.
- **Turnstile loading (NFR performance):** inject `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit`
  through `document.createElement('script')`. The `onload` property is set in JS, not as an
  inline attribute. Inject it when an `IntersectionObserver` on `#contact` fires with
  `rootMargin: '600px 0px'`, or on the first `focusin` inside the form, whichever comes first,
  and only once. Render with `{ sitekey, appearance: 'interaction-only', size: 'flexible',
  theme: 'light', language: 'en', 'refresh-expired': 'auto' }`. Use `size: 'compact'` if
  `#c-turnstile` is narrower than 300px.

### 3.2 Interaction states of individual controls

| Control | Default | Hover | Focus-visible | Active | Disabled or busy | Invalid |
|---|---|---|---|---|---|---|
| `.input` / textarea | White fill, 1px `--color-gray-mid` border | Border `--color-black` | Black border plus 2px black outline at offset 0 | n/a | `readOnly` during submit: unchanged visuals, caret hidden by the browser | 2px-looking `--color-error` border plus `.field-error` text |
| Submit `.btn-primary` | Black, white text | `--color-charcoal` | 2px `--color-focus` (black) outline at offset 2px on the `#f7f3ef` surface (17:1) | `--color-gray-mid` | `aria-disabled`: label "Sending…", `cursor: progress`, hover suppressed | n/a |
| Privacy link | Ink text, peach 2px underline | Text `--color-gray-mid` (existing `a:hover`) | Black ring | n/a | n/a | n/a |
| Mailto link inside an alert | Ink, underlined | `--color-gray-mid` | Black ring | n/a | n/a | n/a |

**Loading and empty states.** The form has no data to load, so there is no skeleton. The
only "loading" is Turnstile, which is invisible by design. The "empty" state is Idle.

---

## 4. Copy

Tone: plain, specific, first person plural, no exclamation marks. It keeps the em-dash style
of existing copy. `{email}` is `company.email` rendered as a `mailto:` link. Every error states
**that** the message did not send, **why** if known, that **the text is still there**, and
**what to do** (3.3.1, 3.3.3).

### 4.1 Field labels, placeholders, hints (all in `site.js` → `contactForm`)

| Field | Label | Placeholder (unchanged) | autocomplete |
|---|---|---|---|
| name | `Name` | `Your name` | `name` |
| email | `Work email` | `you@company.com` | `email` |
| company | `Company` + `(optional)` | `Company and industry` | `organization` |
| workflow | `The workflow` | `What runs badly today, and who feels it` | none |

The workflow counter (`.field-hint`) is shown only when 500 or fewer characters remain:
`{n} characters left` (`1 character left` when n = 1, `No characters left` when n = 0).

### 4.2 Inline field errors

The backend should return the same strings in its 400 body. The frontend renders
`errors[field]` from the server as plain text when present, and falls back to this table.

| Field | Condition | Message |
|---|---|---|
| name | Empty or blank | `Enter your name.` |
| name | Over 100 chars | `Shorten your name to 100 characters or fewer.` |
| email | Empty | `Enter your work email.` |
| email | Not a valid address | `Enter an email address in the form name@company.com.` |
| email | Over 254 chars | `Shorten the email address to 254 characters or fewer.` |
| company | Over 200 chars | `Shorten the company name to 200 characters or fewer.` |
| workflow | Empty or blank | `Describe the workflow — a sentence or two is enough.` |
| workflow | Over 5,000 chars | `Shorten this to 5,000 characters or fewer — one paragraph is enough.` |

`maxlength` normally prevents the "over" cases. They exist for paste edge cases and for
server parity.

### 4.3 Button, status and alert messages

| Key | Exact text |
|---|---|
| button idle | `Send it over` |
| button busy | `Sending…` |
| **success** (OQ-9) | `Thanks — your message has reached our engineers. We reply within two working days.` |
| captcha-expired | **`Your message was not sent.`** `The automatic spam check expired. Your text is still here — press Send it over again.` |
| captcha-failed | **`Your message was not sent.`** `We could not complete Cloudflare's automatic spam check. This can happen if a content blocker stops it. Your text is still here — reload the page and try again, or email us at {email}.` |
| rate-limited | **`Your message was not sent.`** `We have received several messages from your connection in a short time. Your text is still here — try again in a few minutes, or email us at {email}.` |
| server-error | **`Your message was not sent.`** `Something went wrong on our side. Your text is still here — try again in a minute, or email us at {email}.` |
| timeout | **`Your message may not have been sent.`** `Our server took too long to respond. Your text is still here — try again, or email us at {email}. If both arrive, we will reply once.` |
| offline | **`Your message was not sent.`** `Your device appears to be offline. Your text is still here — try again once you are back online, or email us at {email}.` |
| unreachable | **`Your message was not sent.`** `We could not reach our server. Your text is still here — try again in a minute, or email us at {email}.` |
| generic | **`Your message was not sent.`** `Your text is still here — reload the page and try again, or email us at {email}.` |
| privacy notice (AC-8, one sentence) | `We use these details only to reply to your enquiry; our privacy policy explains how we store them.` ("privacy policy" is the link. The visually hidden suffix is ` (opens in a new tab)`.) |

The privacy link opens in a new tab on purpose, so that someone reading the policy mid-form
does not lose a typed paragraph. The footer's Privacy link opens in the same tab.

### 4.4 `/privacy` page: template copy (marked for legal review, OQ-7)

The text goes in `site.js` → `privacyPolicy = { status: 'draft' | 'approved', updated, sections: [...] }`.
Bracketed items are placeholders the user must fill. **Go-live requires `status: 'approved'`,
and the release prep (devops) should check it.**

- Draft banner: `Draft for legal review — not yet in effect.`
- Header link: `Back to the homepage`
- Eyebrow `Privacy`, H1 `Privacy policy`, meta `Last updated [DD Month YYYY]`

Sections (h2 headings, then body text):

1. **Who we are** — `[Legal entity name], [registered address] ("we"), runs frontierdeploy.co. This policy covers the details you send us through the contact form.`
2. **What we collect** — `Your name, work email, company (if you give it) and the description of your workflow. To limit abuse we also process your IP address; we store only a salted one-way hash of it, never the address itself. We do not record your browser details, and the site sets no advertising or analytics cookies.`
3. **Why we use it** — `Only to read and reply to your enquiry. We do not add you to a mailing list or use your details for marketing. [Lawful basis — counsel to confirm: consent / legitimate use under the DPDP Act 2023; legitimate interests or steps before a contract under the GDPR.]`
4. **Where it is stored** — `Enquiries are stored in a database in Mumbai, India. A copy is emailed to our team inbox so an engineer can reply.`
5. **Who processes it for us** — a list:
   - `Google Cloud — hosts the website and the service that receives the form (Mumbai, India).`
   - `Supabase — hosts the enquiry database (Mumbai, India). Supabase staff may access it from outside India for support, under its data processing agreement.`
   - `[Email provider, e.g. Resend] — sends the notification email to our team (processes data in [the United States]).`
   - `Cloudflare — runs Turnstile, the automatic spam check on the form, which processes your IP address and browser signals.`
   - `[Mail host, e.g. Google Workspace] — hosts our team inbox.`
6. **How long we keep it** — `We delete each enquiry 12 months after we receive it. Deleted records can remain in encrypted database backups for up to about 7 days more. Emails in our team inbox are kept [retention to confirm].`
7. **Your rights** — `You can ask us to access, correct or delete your details, or withdraw consent, at any time. If you are in the EU or UK you can also object to or restrict our use of your data, ask for a copy in a portable format, and complain to your data protection authority. In India you can raise a grievance with us and then with the Data Protection Board.`
8. **Contact** — `Email [privacy contact, default {email}] with "Privacy" in the subject. We reply within [30] days.`

---

## 5. Responsive

The existing breakpoints and grid do the work. Only one new rule is added.

| Width | Contact section | `/privacy` |
|---|---|---|
| **> 1024px** | `.contact-grid` has two columns (`minmax(300px, 1fr)`): lede and details on the left, the form on the right. The feedback block and privacy note span the form column. The button is its natural width. | Header as on the homepage (50px brand). Text measure 68ch, so the column is left-aligned in `.shell` with whitespace on the right. |
| **721–1024px** | Two columns until the content box can no longer fit 2 × 300px plus the gap (around 700px). Then it falls to one column, with the form below the details. The nav offset is 128px, so focus-scroll clears the nav. | Brand 38px. Same measure, which now fills most of the width. |
| **≤ 720px** | One column. **New:** `.contact-submit .btn { width: 100%; }` gives a full-width thumb target. The privacy note wraps under the button. Alerts are full width. Turnstile uses `flexible`, or `compact` if narrower than 300px. Nav offset 110px. | Brand 26px, and the header links wrap (existing `.site-nav` rules). `.policy-shell` padding-block becomes `48px 64px`. The `policy-heading` margin-top becomes 32px. |

At 320px (WCAG 1.4.10 reflow) no element has a fixed width above 280px, so there is no
horizontal scroll. The only fixed-width element, the Turnstile normal size, is avoided by
`flexible` and `compact`.

---

## 6. Accessibility (WCAG 2.2 AA)

- **Semantics:** a native `<form>` named by the section `<h2>` (`aria-labelledby`), with native
  inputs and a real `<button type="submit">`. Every input keeps its visible `<label for>`
  (NFR: "Labels are kept").
- **Input purpose (1.3.5):** `autocomplete` is `name`, `email` and `organization`.
- **Required (3.3.2):** native `required` on name, email and workflow, and a visible
  "(optional)" on company.
- **Errors (3.3.1, 3.3.3, 1.4.1):** each error is a text message next to its field. It is
  referenced by `aria-describedby` (AC-4), and the field gets `aria-invalid="true"`. The border
  change also changes thickness. Each message says how to fix it. `aria-describedby` is set
  **only** while an error or the counter exists, so empty ids are never referenced.
- **Focus management:**
  - On client or server field errors, focus moves to the first invalid field. Its label, value
    and error are read in one stop (AC-4).
  - On every other outcome, focus stays on the submit button. Because the button uses
    `aria-disabled` rather than `disabled`, focus is never lost to `<body>` during the request.
  - Nothing traps focus.
  - The keyboard path is Name → Work email → Company → The workflow → (Turnstile iframe, only
    if it shows an interactive challenge) → Send it over → privacy policy link. The honeypot is
    skipped (`tabindex="-1"`, `aria-hidden`).
- **Live regions (4.1.3, AC-6):** two persistent nodes, `role="status"` for success and
  `role="alert"` for errors, rendered empty on mount. Messages are inserted as text, which
  makes them announceable. Re-announcement for repeated errors is handled as in §3.1.
- **Focus visible (2.4.7) and not obscured (2.4.11):**
  - The ring is `--color-focus`: black on light grounds (≥ 17:1), peach on dark (11.1:1), and
    black on the peach CTA band (10.5:1).
  - `scroll-margin-top: var(--nav-offset)` already applies to every element with an `id`, so
    programmatically focused fields clear the sticky nav.
- **Non-text contrast (1.4.11):** input borders are 6.3–6.9:1 and error borders are at least
  6.6:1.
- **Target size (2.5.8):** the button is at least 40px tall (full width on mobile). The
  inputs have a 40px minimum height. Footer links have 24px line-height with 24px gaps. Inline
  links in sentences are exempt.
- **Accessible authentication (3.3.8):** Turnstile runs in managed / interaction-only mode,
  which at most shows a checkbox. It never shows an image puzzle. If it fails, the email
  alternative is offered.
- **New contrast pairs (text, 4.5:1 needed):**

| Foreground | Background | Ratio |
|---|---|---|
| `--color-error` #a3271f | #ffffff | 7.3:1 |
| `--color-error` #a3271f | `--color-surface` #f7f3ef | 6.6:1 |
| `--color-text-strong` #1a1a1a | `--color-pastel-blush` #f1ccd3 | about 12.6:1 |
| `--color-text-strong` #1a1a1a | `--color-pastel-mint` #cde6dc | about 13.2:1 |
| `--color-text-strong` #1a1a1a | `--color-pastel-yellow` #f1e3ae | about 13:1 |
| `--color-text-muted` #545454 (privacy note, hint, label) | #f7f3ef | 6.9:1 |
| #ffffff on `.btn-primary` #141414 ("Sending…") | | 18.9:1 |

- **Reduced motion:** no transitions, spinners or animated scroll are added. Programmatic focus
  scrolling is instant, and the existing `prefers-reduced-motion` rule already disables smooth
  anchor scrolling.
- **Language:** `/privacy` has `<html lang="en">`.
- **New tab:** the privacy link announces "(opens in a new tab)" through `.visually-hidden`
  text (3.2.5 courtesy).

---

## 7. Mapping to acceptance criteria and NFRs

| AC / NFR | Design decision(s) |
|---|---|
| AC-1 | Same-origin `/api/enquiries`. The JSON body is the four fields plus `website` and `turnstileToken` (§2.1). |
| AC-2 | A synchronous in-flight ref guard, `aria-disabled`, "Sending…", and `readOnly` fields (§3.1, §3.2). |
| AC-3 | Success only on 2xx, with OQ-9 copy, and the fields are cleared (§3.1, §4.3). |
| AC-4 | Inline `.field-error`, `aria-invalid`, `aria-describedby`, focus on the first invalid field, values kept (§2.1, §3.1, §6). |
| AC-5 | Separate copy for 429, 5xx, timeout, offline and unreachable, each offering `{email}`. Values are kept. No "Thanks" (§3.1, §4.3). |
| AC-6 | Persistent, initially empty `role="status"` and `role="alert"` nodes (§2.1, §6). |
| AC-7 | `novalidate` plus client validation that mirrors the AC-9 limits. `required`, `type="email"` and `maxlength` are kept and match the server (§2.1, §4.2). |
| AC-8 | A one-sentence notice directly below the button, linking `/privacy`. `/privacy` is a second Vite entry served by the existing nginx `try_files` (§1.1, §2.5, §4.4). |
| AC-13 | The `.hp-field` honeypot with `aria-hidden`, `tabindex="-1"` and `autocomplete="off"` (§2.1, §2.3). |
| AC-14 | Turnstile in managed / interaction-only mode. Server `captcha` errors reset the widget. A client-side failure or a 503 shows the email fallback (§3.1). |
| AC-15 | Rate-limited copy for 429 (§4.3). |
| AC-S6 | Any 5xx, non-JSON response, abort or network failure maps to an error state inside 15 s, with no Thanks and no uncaught errors (§3.1). |
| AC-S7 / AC-S9 | The only external origin the page contacts is `challenges.cloudflare.com` (Turnstile). The site key is the only baked-in value. `/privacy` loads no Turnstile (§1.1, §3.1). |
| NFR performance | Turnstile is lazy-injected near the viewport or on focus. The policy text is in a separate entry, not the homepage bundle (§1.1, §3.1). |
| NFR accessibility | §6 in full: labels, 1.3.5, 1.4.1, 1.4.11, 2.4.7, 2.4.11, 2.5.8, 3.3.1, 3.3.3, 3.3.8, 4.1.3. |
| NFR privacy, notice at collection | AC-8 notice, and the §4.4 template naming every processor, the Mumbai location, the 12-month retention plus about 7 days of backups, hashed IP, no UA and no marketing. |
| NFR SEO | `/privacy` is indexable with its own title, description and canonical, and is linked from the footer (§1.1, §2.4). |
| Gap analysis 2026-12-14 | Autocomplete (§2.1). Input border contrast (§2.2). Focus ring 1.75:1 fixed through `--color-focus` (§2.2). Designed error states (§3, §4). The form is cleared on success and locked during send (§3.1). |

---

## 8. Hand-off notes

- **frontend-engineer:** everything in §2–§6. The Vite `/api` dev proxy (AC-S8) and the
  second `rollupOptions.input` go in `vite.config.js`.
- **backend-engineer:** use the §4.2 strings as the 400 messages, and the `captcha` key for
  token failures. Agree the honeypot and token field names with the frontend before build.
- **secops-engineer:** confirm the Turnstile CSP additions (`script-src` and `frame-src
  https://challenges.cloudflare.com`). Check whether Turnstile's injected styles need anything
  beyond `style-src 'self'`. My expectation is that they do not, because it sets styles through
  the CSSOM and inside its own iframe, but this needs a browser test with the real header.
- **devops / qa:** verify `/privacy` returns 200 directly (§1.1). Check
  `privacyPolicy.status === 'approved'` before go-live.
