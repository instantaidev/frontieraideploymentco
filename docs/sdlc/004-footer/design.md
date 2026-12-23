# 004 — Footer redesign: UX design

Owner: ux-designer. Inputs: user request (2026-12-21) "make footer look wow", the
orchestrator's brief (no `requirements.md` exists for 004 — see "Open issues"),
`Footer.jsx`, `Nav.jsx`, `CtaBand.jsx`, `Hero.jsx`, `DeploymentOS.jsx`, `data/site.js`,
`index.css`, `privacy.jsx`, `PrivacyPolicy.test.jsx`, `e2e/site.spec.js`, screenshot
`fix-1440.png`.

---

## 1. Concept

The footer becomes the last of the page's inset panels: a black rounded panel that
closes the sequence peach CTA → black footer, the way the black hero opens it. It
repeats the hero's line "AI in production. / Not in pilot." with "Not in pilot." in
peach. It also carries a full sitemap in four hairline-ruled columns, each marked by
one of the brand's peach and pastel colours. At the bottom an oversized Cambria
"Frontier" wordmark is cut off by the panel's lower edge. Its "F" is the logo peach
and the remaining letters are charcoal, so the wordmark reads as a larger version of
the logo badge. It is CSS and text only. It adds no images, web fonts or JS
animation.

---

## 2. Placement

- `App.jsx`: `<Footer />` stays last, directly after `<CtaBand />`. No order change.
- `privacy.jsx`: `<Footer linkBase="/" />` stays last, after `<PrivacyPolicy />`.
- Changed: `frontend/src/components/Footer.jsx` (rewritten), `frontend/src/data/site.js`
  (`footerLinks` replaced, see §6), `frontend/src/index.css` (footer block rewritten,
  `.site-footer` added to the inset-panel selector list).
- No other component changes.

---

## 3. ASCII mocks

### Desktop (>1024px, panel max 1200px, inner content 1056px at 1440 viewport)

```
 ┌──────────────── peach CTA panel (existing) ────────────────┐
 └─────────────────────────────────────────────────────────────┘
                     24px white gap (--panel-gap)
 ╭─────────────────────────────────────────────────────────────╮  #0d0d0d, radius 28px
 │ ░ faint 48px grid, fading out toward the bottom ░            │
 │                                                              │
 │  [F] Frontier AI Deployment Company        BOOK A CALL BLOCK │
 │                                            ┌───────────────┐ │
 │  AI in production.                         │Book a         │ │  peach .btn-primary
 │  Not in pilot.            (peach)          │deployment call│ │
 │                                            └───────────────┘ │
 │  We embed forward-deployed engineers       EMAIL             │
 │  inside your operation, ship AI systems    hello@frontier…   │
 │  into production, and run them.            WEB               │
 │                                            frontierdeploy.co │
 │ ──────────────────────────────────────────────────────────── │  1px charcoal rule
 │ ▬ SERVICES      │ ▬ INDUSTRIES  │ ▬ DEPLOYMENTOS  │ ▬ COMPANY │  bars: peach/blue/mint/blush
 │ AI Strategy     │ BFSI          │ Finetuning      │ How we    │
 │ AI Transform…   │ Manufacturing │ Inferencing     │  work     │
 │ AI Integration  │ Aerospace     │ Evals           │ About     │
 │ AI Ops          │ Defence       │ Observability   │ Contact   │
 │ AI Workforce    │ Retail        │ Deployment      │           │
 │  Transformation │ Supply Chain  │  Platform       │           │
 │ AI-Native SDLC  │ Logistics     │ FDE-Led         │           │
 │ Agentic AI Dev… │ Real Estate   │  Deployment…    │           │
 │ ──────────────────────────────────────────────────────────── │
 │ © 2026 Frontier AI Deployment Company              Privacy   │
 │                                                              │
 │  F r o n t i e r          (oversized Cambria, ~240px)        │
 │ ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀  bottom ~15% of glyphs cut by edge  │
 ╰─────────────────────────────────────────────────────────────╯
                     24px white gap
```

### Tablet (721–1024px)

```
 ╭───────────────────────────────────────────────╮
 │ [F] Frontier AI Deployment Company  BOOK BLOCK│  top band stays two-up if it fits,
 │ AI in production.                   [Book a…] │  wraps to stacked otherwise (flex-wrap)
 │ Not in pilot.                       EMAIL/WEB │
 │ We embed …                                    │
 │ ───────────────────────────────────────────── │
 │ ▬ SERVICES             │ ▬ INDUSTRIES         │  2 x 2 grid
 │ …                      │ …                    │
 │ ───────────────────────┼───────────────────── │
 │ ▬ DEPLOYMENTOS         │ ▬ COMPANY            │
 │ …                      │ …                    │
 │ ───────────────────────────────────────────── │
 │ © 2026 Frontier AI Deployment Company  Privacy│
 │ Frontier  (≈18vw)                             │
 ╰───────────────────────────────────────────────╯
```

### Mobile (≤720px; 375px shown, panel inset 16px, radius 20px)

```
 ╭───────────────────────────────╮
 │ [F] Frontier AI Deployment    │
 │     Company                   │
 │                               │
 │ AI in production.             │
 │ Not in pilot.                 │
 │ We embed forward-deployed …   │
 │ ┌───────────────────────────┐ │
 │ │  Book a deployment call   │ │  full width
 │ └───────────────────────────┘ │
 │ EMAIL                         │
 │ hello@frontierdeploy.co       │
 │ WEB                           │
 │ frontierdeploy.co             │
 │ ───────────────────────────── │
 │ ▬ SERVICES   │ ▬ INDUSTRIES   │  2 columns (481–720)
 │ …            │ …              │
 │ ▬ DEPLOYMENTOS│ ▬ COMPANY     │
 │ …            │ …              │
 │ ───────────────────────────── │
 │ © 2026 Frontier AI Deployment │  stacked, left-aligned
 │ Company                       │
 │ Privacy                       │
 │ Frontier (≈64px)              │
 ╰───────────────────────────────╯
   ≤480px: link columns go to 1 column.
```

---

## 4. Structure (exact elements and class names)

```html
<footer class="site-footer section-dark">
  <div class="shell footer-shell">

    <div class="footer-top">
      <div class="footer-brand">
        <a class="footer-brand-link" href="{linkBase}#top">
          <img class="footer-brand-mark" src="/logo-mark.svg" alt="" aria-hidden="true"
               width="1536" height="1024" />
          Frontier AI Deployment Company            <!-- company.name -->
        </a>
        <p class="section-title footer-tagline">
          <span>AI in production.</span>
          <span class="accent">Not in pilot.</span>
        </p>
        <p class="footer-lede">We embed forward-deployed engineers inside your
          operation, ship AI systems into production, and run them.</p>
      </div>

      <div class="footer-contact">
        <a class="btn btn-primary footer-cta" href="{linkBase}#contact">
          Book a deployment call                    <!-- company.ctaLabel -->
        </a>
        <dl class="footer-contact-list">
          <div class="footer-contact-item">
            <dt class="footer-contact-label">Email</dt>
            <dd><a href="mailto:{company.email}">{company.email}</a></dd>
          </div>
          <div class="footer-contact-item">
            <dt class="footer-contact-label">Web</dt>
            <dd><a href="{company.siteUrl}">{company.site}</a></dd>
          </div>
        </dl>
      </div>
    </div>

    <nav class="footer-nav" aria-label="Footer">
      <div class="footer-col">                       <!-- x4 -->
        <h2 class="footer-heading"><a href="{linkBase}#services">Services</a></h2>
        <ul class="footer-list">
          <li><a class="footer-link" href="{linkBase}#ai-strategy">AI Strategy</a></li>
          …
        </ul>
      </div>
      …
      <div class="footer-col">                       <!-- Company: heading is NOT a link -->
        <h2 class="footer-heading">Company</h2>
        <ul class="footer-list">…</ul>
      </div>
    </nav>

    <div class="footer-bottom">
      <p class="footer-copy">© {new Date().getFullYear()} Frontier AI Deployment Company</p>
      <a class="footer-link footer-legal" href="/privacy">Privacy</a>
    </div>

  </div>
  <div class="footer-mega" aria-hidden="true"><span class="footer-mega-f">F</span>rontier</div>
</footer>
```

Notes:
- `footer-mega` sits **outside** `.shell` so it can use the full panel width and be
  cut off by the panel's bottom edge. It is `aria-hidden`. Do not use a pseudo-element
  for it: screen readers read pseudo-element `content` text.
- `<dl>` for Email/Web matches the label/value pattern Contact already uses visually.
  `<dt>` gets the eyebrow-style label.
- The tagline is a `<p>`, not a heading. It repeats the page's `<h1>`, and a second
  heading with that text would add noise to the heading outline.
- The year is computed in render: `new Date().getFullYear()`. The SPA renders on the
  client, so there is no build-time staleness.

### Why the column headings are `<h2>`

- The footer is a top-level landmark, not inside a sectioning element with its own
  heading. The page's other top-level blocks use `h2`, so `h2` keeps the outline flat
  and correct. On `/privacy`, policy sections are also `h2`, so the levels match there
  too.
- Screen-reader users can jump between column headings (H key or the headings list).
  A styled `<p>` would lose that and force them to tab through 24 links.
- The headings do not duplicate section titles. The sections are titled "The work, in
  seven parts", "AI-native products, per sector" and "DeploymentOS". Only
  "DeploymentOS" repeats, and the footer heading links to that section, so the repeat
  is useful.
- The first three headings contain a link to their section (`#services`, `#products`,
  `#os`). That keeps the exact link names "Services", "Industries" and "DeploymentOS"
  that `e2e/site.spec.js` clicks inside `contentinfo`, without adding "All services"
  style links.

---

## 5. CSS — tokens, rules, new classes

**No new `:root` tokens.** Everything uses existing tokens. The only literal values
are the decorative grid alpha, the wordmark size clamp, and `#f6cdb1`, which is the
existing hover peach used by `.btn-primary` / `.btn-accent`.

### Panel

- Add `.site-footer` to the existing inset-panel list
  (`#top.section-dark, #os.section-dark, .contact, .cta-band, .site-footer`). That
  gives width `calc(100% - 2 * var(--panel-gutter))`, `max-width: var(--shell-max)`,
  `margin: var(--panel-gap) auto`, `border-radius: var(--panel-radius)`.
- `.section-dark` on the footer re-points the tokens: bg `--color-black-deep` #0d0d0d,
  text #fff, muted `rgb(255 255 255 / 0.72)`, border `--color-charcoal`, focus
  `--color-accent`.
- `.site-footer`: `position: relative; overflow: hidden; overflow: clip;`. The
  wordmark crop depends on this. Focusable elements sit inside the shell padding, so
  outlines are never clipped. Add a `background-image` grid:
  `linear-gradient(rgb(255 255 255 / 0.035) 1px, transparent 1px),
   linear-gradient(90deg, rgb(255 255 255 / 0.035) 1px, transparent 1px)`,
  `background-size: 48px 48px`. Fade it out with
  `mask-image: linear-gradient(to bottom, #000 0%, transparent 70%)`. Do **not** mask
  the footer itself, because that would fade the content too. Put the grid on a
  `::before` pseudo-element (`position:absolute; inset:0; pointer-events:none;
  z-index:0`) and give `.footer-shell` `position:relative; z-index:1`. CSP-safe: no
  `url()`, no inline style.
- Delete the old `.site-footer` flex/centre rules, `.footer-links`,
  `.site-footer a { color: muted }` and `.site-footer a:hover { color: black }`. The
  last one would make hover text black on black.
- Forced colours: `@media (forced-colors: active) { .site-footer { border: 1px solid CanvasText; } .site-footer::before { display: none; } }`.
  Without it the panel edge disappears in Windows high-contrast mode.

### Classes

| Class | Rules (tokens) |
|---|---|
| `.footer-shell` | `.shell` padding-inline; `padding-block: 72px 0` (56px ≤1024, 48px ≤720) |
| `.footer-top` | `display:flex; flex-wrap:wrap; justify-content:space-between; gap: 40px var(--space-8); padding-bottom: 56px` |
| `.footer-brand` | `flex: 1 1 420px; max-width: 560px` |
| `.footer-brand-link` | `font-family: var(--font-heading); font-weight: var(--font-heading-weight); font-size: 22px; line-height: 1.2; color: #fff; display:inline-block; min-height:24px`; hover `color: var(--color-accent)` (overrides `.section-dark a:hover` by being the same) |
| `.footer-brand-mark` | reuse the existing class but change it to `height: 0.8em; width:auto; display:inline-block; margin-right:0.3em; vertical-align:-0.06em; box-shadow: 0 0 0 1px var(--color-charcoal)`. The logo's #000 rectangle is about 1.1:1 against #0d0d0d, and the charcoal ring outlines the badge |
| `.footer-tagline` | inherits `.section-title` size `clamp(30px, 3.4vw, 44px)`; `margin: 28px 0 0`; `span { display:block }`; `.accent { color: var(--color-accent) }` |
| `.footer-lede` | `font-size:16px; line-height:28px; color: var(--color-text-muted); max-width: 44ch; margin: 20px 0 0` |
| `.footer-contact` | `flex: 0 1 280px; display:grid; gap: 28px; align-content:start` |
| `.footer-cta` | uses `.section-dark .btn-primary` (peach / ink). `min-height: 44px; padding-inline: 20px` |
| `.footer-contact-list` | `margin:0; display:grid; gap: 16px` |
| `.footer-contact-item` | `border-top: 1px solid var(--color-border)` (charcoal); `padding-top: 12px` |
| `.footer-contact-label` | same style as `.contact-detail-label`: 13px/600/0.1em uppercase, `color: var(--color-text-muted)`; `margin: 0 0 4px` |
| `.footer-contact-item dd` | `margin:0` |
| `.footer-contact-item a` | 17px/25px, `color:#fff`, `text-decoration: underline; text-decoration-color: var(--color-accent); text-decoration-thickness: 2px; text-underline-offset: 4px; overflow-wrap:anywhere`; hover `color: var(--color-accent)` |
| `.footer-nav` | `display:grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 1px; background: var(--color-charcoal); border-block: 1px solid var(--color-charcoal)`. The hairline gaps use the same trick as `.os-grid` |
| `.footer-col` | `background: var(--color-black-deep); padding: 32px 24px 36px 0` (first column) / `32px 24px 36px` (others, via `.footer-col + .footer-col { padding-left: 24px }`) |
| `.footer-heading` | `font-family: var(--font-body); font-size:13px; font-weight:600; line-height:16px; letter-spacing:0.1em; text-transform:uppercase; color:#fff; margin: 0 0 18px; display:flex; align-items:center; gap:10px` |
| `.footer-heading::before` | `content:''; width:22px; height:3px; flex:none; background: var(--color-accent)`; `.footer-col:nth-child(2)` → `--color-pastel-blue`, `(3)` → `--color-pastel-mint`, `(4)` → `--color-pastel-blush`. Same bar as `.eyebrow::before` |
| `.footer-heading a` | `color: inherit; display:inline-flex; align-items:center; min-height:24px` |
| `.footer-list` | `list-style:none; margin:0; padding:0; display:grid; gap: 4px` |
| `.footer-link` | `display:inline-flex; align-items:center; min-height: 28px; font-size:15px; line-height:20px; color: var(--color-text-muted)` |
| `.footer-bottom` | `display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap: 8px 24px; padding-block: 24px; font-size:14px; line-height:24px; color: var(--color-text-muted)` |
| `.footer-copy` | `margin:0` |
| `.footer-legal` | `.footer-link` at 14px |
| `.footer-mega` | `font-family: var(--font-heading); font-weight: var(--font-heading-weight); font-size: clamp(64px, 18vw, 248px); line-height: 0.8; letter-spacing: -0.03em; white-space: nowrap; color: var(--color-charcoal); padding-inline: var(--shell-pad); margin: 8px 0 -0.12em; user-select:none; pointer-events:none; position:relative; z-index:1` |
| `.footer-mega-f` | `color: #fcc69b` (the logo SVG's peach, so the oversized F matches the badge exactly). The page accent `--color-accent` #f0b896 is also acceptable if the engineer prefers to stay on a token. Decorative either way |

Width check for `.footer-mega` ("Frontier" is about 3.6em in Cambria and about 4.0em in
the Georgia fallback):
- 1440 viewport: 248px × 4.0 = 992px, inside 1056px of content.
- 1024: 184px → 736px, inside about 874px.
- 375: 67.5px → 270px, inside 303px.
- `overflow: clip` on the panel is the last-resort guard.

---

## 6. Link sources and `linkBase`

Replace `footerLinks` in `site.js` with:

```js
export const footerCompanyLinks = [
  { href: '#model', label: 'How we work' },
  { href: '#about', label: 'About' },
  { href: '#contact', label: 'Contact' },
]
export const privacyLink = { href: '/privacy', label: 'Privacy' }
```

Columns are built in `Footer.jsx` from existing data (no duplicated copy):

| Column | Heading href | Items | Item href |
|---|---|---|---|
| Services | `#services` | `services` (7) | `#${service.id}` (ids on `.service-title` h3) |
| Industries | `#products` | `industries` (8) | `#${industry.id}` (ids on `.industry-title`) |
| DeploymentOS | `#os` | `osLayers` (6) | `#${layer.id}` (ids on `.os-card-title`) |
| Company | none (plain text) | `footerCompanyLinks` (3) | as listed |

Rule, as today: `href.startsWith('#') ? linkBase + href : href`. Apply it to **every**
fragment link: column headings, items, the brand link (`#top`) and the CTA
(`#contact`).
- On `/`: `#services`, a same-document scroll with no reload.
- On `/privacy`: `/#services`, which navigates to the homepage, and `App.jsx` scrolls
  to the hash. `[id] { scroll-margin-top: var(--nav-offset) }` already clears the
  sticky nav.
- `/privacy`, `mailto:` and `company.siteUrl` are used as-is.

Keep React keys unique across columns by using `href`. The ids are already unique.

---

## 7. Copy (exact)

All of it reuses existing strings. Nothing is invented.

| Element | String | Source |
|---|---|---|
| Brand link | Frontier AI Deployment Company | `company.name` |
| Tagline | AI in production. / Not in pilot. | `Hero.jsx` h1 |
| Lede | We embed forward-deployed engineers inside your operation, ship AI systems into production, and run them. | first sentence of `Hero.jsx` lede |
| CTA | Book a deployment call | `company.ctaLabel` |
| Contact labels | Email / Web | same labels as the Contact section |
| Contact values | hello@frontierdeploy.co / frontierdeploy.co | `company.email`, `company.site` |
| Column headings | Services / Industries / DeploymentOS / Company | nav labels; "Company" is the brief's label |
| Items | `title` of each entry; How we work / About / Contact | `site.js`, `Nav.jsx` |
| Bottom bar | © {year} Frontier AI Deployment Company | brief |
| Legal | Privacy | existing footer label |
| Wordmark | Frontier | first word of `company.name` (decorative) |

**Omitted:** "Built and run on DeploymentOS". That wording does not exist in the site's
copy. The closest strings are "DeploymentOS layers under every build" (stats) and "The
layer underneath every engagement" (OS lede). Neither works as a footer credit, and a
"built and run on" line would be a new claim about how the site is hosted, which is
untrue: it runs on Cloud Run/nginx.

---

## 8. States

All on the #0d0d0d panel. Focus uses the global
`:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px }`, where
`.section-dark` sets the focus colour to peach.

| Element | Default | Hover | Focus-visible | Active |
|---|---|---|---|---|
| `.footer-link` | muted white (72%) | `color: var(--color-accent)`; underline 1px peach, offset 4px | peach 2px outline, offset 2px | same as hover |
| `.footer-heading a` | #fff | peach + underline | peach outline | same as hover |
| `.footer-brand-link` | #fff | peach | peach outline (wraps badge + text) | same as hover |
| `.footer-contact-item a` | #fff, 2px peach underline | text peach | peach outline | same as hover |
| `.footer-cta` (`.btn-primary` on dark) | peach bg #f0b896 / ink #141414 | bg #f6cdb1 (existing rule) | peach outline offset 2px over #0d0d0d (11.1:1 against the panel) | bg #f0b896 |
| `.footer-legal` | muted | peach + underline | peach outline | — |

- Transitions: `color 120ms ease, text-decoration-color 120ms ease` on links only. No
  transforms, no movement, no animated wordmark. Under
  `@media (prefers-reduced-motion: reduce)` set `transition: none` on footer links,
  even though colour fades are not motion, to stay consistent.
- Loading, empty, error, success: not applicable. The footer is static, has no async
  feedback and needs no `aria-live`. The data arrays are compile-time constants. If one
  were empty, skip that column instead of showing an empty heading (`items.length > 0`
  guard).
- Optional, not required: on `/privacy` the "Privacy" link may take
  `aria-current="page"`. That needs an explicit prop (for example `current="privacy"`),
  not inference from `linkBase`.

---

## 9. Responsive

| | >1024px | 721–1024px | ≤720px |
|---|---|---|---|
| Panel | gutter/gap 24, radius 28 (tokens) | same | gutter/gap 16, radius 20 (existing ≤720 token overrides) |
| Shell padding-block | 72px top | 56px | 48px |
| `.footer-top` | brand left, contact block right (space-between) | same while it fits; `flex-wrap` stacks contact under brand when the brand's 420px basis + 280px no longer fit | stacked; `.footer-cta` `width:100%`; contact block `flex-basis:100%` |
| Tagline | 44px max | about 35px (3.4vw) | 30px (clamp min) |
| `.footer-nav` | `repeat(4, minmax(0,1fr))` | `repeat(2, minmax(0,1fr))` | `repeat(2, minmax(0,1fr))` |
| ≤480px (existing query) | — | — | `grid-template-columns: minmax(0,1fr)` |
| `.footer-col` padding | `32px 24px 36px`, first col no left pad | every col `28px 20px 32px`; odd cols no left pad | ≤720: `24px 16px 28px`; ≤480: `20px 0 24px` |
| `.footer-bottom` | one row, space-between | one row | `flex-direction: column; align-items: flex-start` |
| `.footer-mega` | up to 248px | about 18vw | 64px min |

- No horizontal overflow. Grid tracks use `minmax(0,1fr)`, long titles wrap
  ("AI Workforce Transformation", "FDE-Led Deployment Model"), the email uses
  `overflow-wrap:anywhere`, and the wordmark is size-checked in §5 and clipped by the
  panel.
- In the 2-column layout the hairline-gap grid shows a charcoal line between rows as
  well as columns. That is intended (same as `.os-grid`). The 4 columns divide evenly
  by 2 and 1, so there are never empty grey cells.

---

## 10. Accessibility

- **Landmarks:** a single `<footer>` (contentinfo) on both pages, and a single
  `<nav aria-label="Footer">`. The header nav has no label, so the names do not clash.
- **Headings:** four `h2` (see §4). Tagline and wordmark are not headings.
- **Keyboard path (DOM order = visual order):** brand link → CTA → email → web →
  Services heading → 7 items → Industries heading → 8 → DeploymentOS heading → 6 →
  How we work → About → Contact → Privacy. 29 stops. The wordmark is not focusable. No
  focus management is needed because nothing opens or changes.
- **Names:** the logo image is `alt="" aria-hidden="true"`, so the brand link's name is
  the company name. The CTA name stays exactly "Book a deployment call". If an arrow
  glyph is added later, wrap it in `aria-hidden="true"`.
- **Target size (2.5.8):** every link is at least 24px tall (`.footer-link` 28px,
  headings 24px, CTA 44px), with at least 4px vertical spacing. Inline contact links
  are 25px line-height.
- **Reduced motion:** nothing moves. See §8.
- **Forced colours:** panel border added, decorative grid removed. See §5.
- **Zoom/reflow (1.4.10):** at 320 CSS px (400% zoom) the ≤480 single-column rules
  apply and no horizontal scrolling occurs.

### Contrast (WCAG 2.2 AA, computed with relative luminance; #0d0d0d L = 0.00395)

| Foreground | Background | Use | Ratio | Requirement |
|---|---|---|---|---|
| #ffffff | #0d0d0d | headings, brand, tagline line 1, contact values | **19.5:1** | 4.5 ✔ |
| rgb(255 255 255/0.72) → #bbbbbb | #0d0d0d | lede, list links, labels, © line | **10.2:1** | 4.5 ✔ |
| #f0b896 (accent) | #0d0d0d | "Not in pilot.", link hover text | **11.1:1** | 4.5 ✔ |
| #141414 | #f0b896 | CTA label | **10.5:1** | 4.5 ✔ |
| #141414 | #f6cdb1 | CTA label, hover | **12.5:1** | 4.5 ✔ |
| #f0b896 focus ring | #0d0d0d | focus indicator | **11.1:1** | 3:1 ✔ |
| #f0b896 focus ring | #f0b896 CTA | ring sits 2px outside the button, over #0d0d0d | n/a, measured against the panel: 11.1:1 | 3:1 ✔ |
| pastel bars (blue #c7d9ec / mint #cde6dc / blush #f1ccd3) | #0d0d0d | decorative markers | 13.5 / 14.8 / 13.3:1 | decorative |
| #323232 charcoal hairlines, wordmark "rontier" | #0d0d0d | decorative only | 1.5:1 | exempt (decoration, `aria-hidden`); conveys nothing |
| #fcc69b wordmark "F" | #0d0d0d | decorative | about 12:1 | exempt |
| grid lines rgb(255 255 255/0.035) | #0d0d0d | texture | about 1.1:1 | exempt |

No new colour is used for text. The only new colour pair is #fcc69b on #0d0d0d, and it
is decorative.

---

## 11. Mapping to the brief (no 004 `requirements.md` exists, so the brief's items are numbered B1–B8)

| Brief item | Satisfied by |
|---|---|
| B1 Inset-panel consistency | §5 panel selector reuse, `.section-dark`; black follows peach, matching the hero/OS panels |
| B2 Brand moment, CSS-only, CSP-safe | logo badge + wordmark link, hero tagline/lede reuse, `.footer-mega` cut-off "Frontier", pastel column bars, masked grid; no images, fonts, inline styles or JS animation |
| B3 Link columns from data, work on `/` and `/privacy` | §6 table + `linkBase` rule applied to every fragment link |
| B4 Contact + primary CTA | `.footer-contact`: `.btn-primary` → `#contact`, mailto, site |
| B5 Bottom bar | `© {getFullYear()} …` + Privacy; "Built and run on DeploymentOS" omitted (§7) |
| B6 Accessibility | §10: landmark, labelled nav, h2 rationale, contrast table, peach focus on dark, ≥24px targets |
| B7 Responsive | §9 at >1024 / 721–1024 / ≤720 (+ existing 480) |
| B8 Fast | no new requests; the logo SVG is already cached from the nav; CSS only |

---

## 12. What NOT to do

- Don't add images, background SVG `url()`s, web fonts, inline `style=` attributes or
  `<style>` tags (CSP). Don't use JS for the year beyond `getFullYear()` in render.
- Don't animate the wordmark (no marquee, parallax, scroll-linked or hover-grow
  effects).
- Don't render the wordmark with `::after { content: 'Frontier' }`, because screen
  readers read it. Use the `aria-hidden` element.
- Don't put a second "Privacy" link in the Company column (see Open issue 1).
- Don't invent copy: no "trusted by", no client logos, no newsletter signup, no social
  icons (no accounts exist in the data), no "Built and run on DeploymentOS".
- Don't leave the old `.site-footer a:hover { color: var(--color-black) }`. On the new
  black panel it makes links invisible on hover.
- Don't make the tagline an `h1`/`h2`. Don't make the Company heading a link to
  nowhere.
- Don't hard-code `/#…` hrefs. Always go through `linkBase`.
- Don't let peach become body text colour. Peach is for accent, hover and focus only,
  as everywhere else on the site.
- Don't put `overflow:hidden` on an inner wrapper that contains focusable elements,
  because it clips focus rings. Only the panel clips, and only the wordmark reaches its
  edge.

---

## 13. Open issues for the orchestrator / engineer

1. **Privacy link conflict with tests.** The brief lists Privacy in both the Company
   column and the bottom bar. `e2e/site.spec.js:84` uses
   `getByRole('contentinfo').getByRole('link', { name: 'Privacy' })`. That match is
   case-insensitive and partial, so two links fail it under Playwright strict mode.
   **Design choice: one Privacy link, in the bottom bar.** If the user wants both, the
   e2e test must change.
2. **`PrivacyPolicy.test.jsx:69-73` needs rewriting.** It asserts the exact list of 6
   footer hrefs, and it expects `/#services` from `render(<Footer />)` even though the
   default `linkBase` is `''`. As written it looks stale against the current code. With
   about 29 links in the new footer, the qa/frontend engineer must replace it, for
   example by rendering with `linkBase="/"` and asserting every fragment href starts
   with `/#`.
3. **`hello@frontierdeploy.co` cannot receive mail** (no MX record, per CLAUDE.md
   "Known facts"). The footer adds a third prominent mailto. Not a design blocker, but
   the business should fix MX before or alongside this change.
4. **The CTA repeats directly after the CTA band** ("Book a deployment call" plus the
   email appear in the peach band right above). The brief requires them. They are kept
   but visually secondary to the tagline. If it feels repetitive in review, drop the
   footer button and keep the email/web list.
5. **No `requirements.md` for task 004.** This went straight to design. The orchestrator
   should decide whether this counts as the Light track (style change) or Full. The link
   set changes, which affects tests, so this design leans toward Full-lite with a qa pass.
