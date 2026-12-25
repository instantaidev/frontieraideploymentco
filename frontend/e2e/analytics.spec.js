// GA4 on every page load with an opt-out ("Cookie settings"). Every Google
// host is stubbed in fixtures.js (`googleRequests`), so nothing here reaches
// Google.
import { CONSENT_KEY, GA_ID, expect, fillForm, test } from './support/fixtures.js'

const PAGES = ['/', '/privacy', '/terms', '/cookies']
const panel = (page) => page.getByRole('dialog', { name: 'Cookie settings' })
const gtagSrc = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`

// dataLayer entries are Arguments objects.
const dataLayer = (page) =>
  page.evaluate(() => (window.dataLayer || []).map((args) => Array.from(args)))
const gaEvents = async (page) => (await dataLayer(page)).filter(([kind]) => kind === 'event')
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), CONSENT_KEY)

async function waitForGtag(page, googleRequests) {
  await expect.poll(() => googleRequests.includes(gtagSrc)).toBe(true)
  await expect.poll(() => page.evaluate(() => window.__gtagStubLoaded === true)).toBe(true)
}

test.describe('first visit (analytics on by default)', () => {
  test.use({ consent: null })

  for (const path of PAGES) {
    test(`${path}: gtag.js (stubbed) is requested on load with the privacy config; no banner`, async ({
      page,
      googleRequests,
    }) => {
      await page.goto(path)
      await waitForGtag(page, googleRequests)
      expect(await page.locator('script#ga-gtag').getAttribute('src')).toBe(gtagSrc)
      // no consent banner, no panel, nothing stored
      await expect(page.getByRole('region', { name: 'Analytics cookies' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Accept analytics' })).toHaveCount(0)
      await expect(panel(page)).toHaveCount(0)
      expect(await stored(page)).toBeNull()

      const calls = await dataLayer(page)
      expect(calls[0]).toEqual([
        'consent',
        'default',
        { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' },
      ])
      const config = calls.find(([kind]) => kind === 'config')
      expect(config[1]).toBe(GA_ID)
      expect(config[2]).toMatchObject({
        anonymize_ip: true,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      })
    })
  }

  test('Cookie settings -> Opt out: stops tracking, deletes the _ga cookies, persists across pages', async ({
    page,
    context,
    googleRequests,
  }) => {
    await page.goto('/')
    await waitForGtag(page, googleRequests)
    const { hostname } = new URL(page.url())
    await context.addCookies([
      { name: '_ga', value: 'GA1.1.111.222', domain: hostname, path: '/' },
      { name: `_ga_${GA_ID.slice(2)}`, value: 'GS1.1.333', domain: hostname, path: '/' },
      { name: 'unrelated', value: 'keep', domain: hostname, path: '/' },
    ])

    const settings = page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' })
    await settings.focus()
    await page.keyboard.press('Enter')
    await expect(panel(page)).toBeFocused()
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are on.')
    await panel(page).getByRole('button', { name: 'Opt out of tracking' }).click()
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are off.')
    await expect(panel(page).getByRole('button', { name: 'Turn tracking back on' })).toBeFocused()

    expect(JSON.parse(await stored(page)).value).toBe('denied')
    expect((await context.cookies()).map((c) => c.name)).toEqual(['unrelated'])
    expect(await page.evaluate((id) => window[`ga-disable-${id}`], GA_ID)).toBe(true)

    await page.keyboard.press('Escape')
    await expect(panel(page)).toHaveCount(0)
    await expect(settings).toBeFocused()

    const before = (await gaEvents(page)).length
    await page.getByRole('banner').getByRole('link', { name: 'Book a deployment call' }).click()
    expect(await gaEvents(page)).toHaveLength(before)

    // later page views: nothing loads, no _ga cookie comes back
    const count = googleRequests.length
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.locator('#root')).not.toBeEmpty()
      expect(await page.locator('script[src*="googletagmanager"]').count()).toBe(0)
      expect(JSON.parse(await stored(page)).value).toBe('denied')
    }
    await page.waitForTimeout(500)
    expect(googleRequests).toHaveLength(count)
    expect((await context.cookies()).map((c) => c.name)).toEqual(['unrelated'])
  })
})

test.describe('opted out earlier', () => {
  // default fixture: the opt-out record is seeded before page scripts run

  test('no request to Google on any page, and the only storage is the opt-out record', async ({
    page,
    context,
    googleRequests,
    hosts,
  }) => {
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.locator('#root')).not.toBeEmpty()
      const keys = await page.evaluate(() => [Object.keys(localStorage), sessionStorage.length])
      expect(keys).toEqual([[CONSENT_KEY], 0])
    }
    await page.waitForTimeout(500)
    expect(googleRequests).toEqual([])
    expect(hosts.filter((h) => !h.startsWith('localhost'))).toEqual([])
    expect(await page.evaluate(() => window.dataLayer)).toBeUndefined()
    expect(await context.cookies()).toEqual([])
  })

  test('Cookie settings on /cookies -> Turn tracking back on loads gtag.js (stubbed)', async ({
    page,
    googleRequests,
  }) => {
    await page.goto('/cookies')
    const button = page.getByRole('main').getByRole('button', { name: 'Cookie settings' })
    await button.click()
    await expect(panel(page)).toBeFocused()
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are off.')
    expect(googleRequests).toEqual([])

    await panel(page).getByRole('button', { name: 'Turn tracking back on' }).click()
    await waitForGtag(page, googleRequests)
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are on.')
    expect(await stored(page)).toBeNull()
    const config = (await dataLayer(page)).find(([kind]) => kind === 'config')
    expect(config[1]).toBe(GA_ID)

    await panel(page).getByRole('button', { name: 'Close' }).click()
    await expect(panel(page)).toHaveCount(0)
    await expect(button).toBeFocused()
  })

  test('mobile 375px: the open panel never covers the contact form submit button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    // html has scroll-behavior: smooth; reduced motion makes focus scrolling
    // instant so the positions can be measured straight away.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/#contact')
    await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
    const submit = page.locator('.contact-submit button')
    await expect(panel(page)).toBeVisible()
    const panelBox = await panel(page).boundingBox()
    expect(panelBox.height).toBeLessThan(667 * 0.5)

    // keyboard focus is scrolled clear of the panel (scroll-padding-bottom)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator('#c-workflow').focus()
    await page.keyboard.press('Tab')
    await expect(submit).toBeFocused()
    const box = await submit.boundingBox()
    expect(box.y + box.height).toBeLessThanOrEqual(panelBox.y)

    // and at the very bottom of the page the last content clears it
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const footerCopy = await page.locator('.footer-copy').boundingBox()
    expect(footerCopy.y + footerCopy.height).toBeLessThanOrEqual(panelBox.y)
  })

  test('reduced motion: the panel does not animate', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
    expect(await panel(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await panel(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('cookie-panel-in')
  })
})

test.describe('events (no personal data)', () => {
  test.use({ consent: null })

  for (const path of PAGES) {
    test(`${path}: page_view config with a query-free page_location`, async ({ page, googleRequests }) => {
      await page.goto(`${path}?email=asha%40example.com&utm_source=newsletter`)
      await waitForGtag(page, googleRequests)
      const config = (await dataLayer(page)).find(([kind]) => kind === 'config')
      const { origin, pathname } = new URL(page.url())
      expect(config[2].page_location).toBe(`${origin}${pathname}?utm_source=newsletter`)
    })
  }

  test('CTA, nav, footer, mailto and legal clicks; section views; form events', async ({ page, googleRequests }) => {
    await page.route('**/api/enquiries', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"x"}' }),
    )
    await page.goto('/')
    await waitForGtag(page, googleRequests)

    await page.locator('.hero').getByRole('link', { name: 'Book a deployment call' }).click()
    await page.locator('.hero').getByRole('link', { name: 'See DeploymentOS' }).click()
    await page.getByRole('button', { name: 'Services' }).click()
    await page.locator('.nav-dropdown a').first().click()
    await page.locator('.cta-band').getByRole('link', { name: 'Book a deployment call' }).click()
    await page.getByRole('contentinfo').getByRole('link', { name: 'Book a deployment call' }).click()
    await page.getByRole('contentinfo').getByRole('link', { name: 'About', exact: true }).click()
    // mailto: would open a mail client; stop the navigation, keep the click
    await page.locator('.cta-band a[href^="mailto:"]').evaluate((a) =>
      a.addEventListener('click', (e) => e.preventDefault(), { once: true }),
    )
    await page.locator('.cta-band a[href^="mailto:"]').click()

    for (const id of ['services', 'products', 'os', 'model', 'about', 'contact']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded()
      await page.waitForTimeout(150)
    }

    await page.locator('#c-name').focus()
    await page.locator('.contact-submit button').click() // empty -> validation error
    await fillForm(page, {
      name: 'Asha Rao',
      email: 'asha@qa-e2e.example',
      company: 'Example Bank',
      workflow: 'Reconciling statements by hand.',
    })
    await page.locator('.contact-submit button').click()
    await expect(page.locator('.contact-sent')).toBeVisible()

    const events = await gaEvents(page)
    const has = (name, params) =>
      expect(events).toContainEqual(['event', name, expect.objectContaining(params)])
    has('cta_click', { cta_id: 'book_call', location: 'hero' })
    has('cta_click', { cta_id: 'see_deploymentos', location: 'hero' })
    has('cta_click', { cta_id: 'book_call', location: 'cta_band' })
    has('cta_click', { cta_id: 'book_call', location: 'footer' })
    has('nav_menu_open', { menu: 'services' })
    has('nav_menu_click', { menu: 'services', item_id: 'ai-strategy' })
    has('footer_click', { column: 'company', item_id: 'about' })
    has('contact_click', { method: 'email', location: 'cta_band' })
    for (const id of ['services', 'products', 'os', 'model', 'about', 'contact']) {
      has('section_view', { section_id: id })
    }
    expect(events.filter(([, n, p]) => n === 'section_view' && p.section_id === 'services')).toHaveLength(1)
    has('form_start', { form_id: 'contact' })
    has('form_validation_error', { form_id: 'contact', fields: 'name,email,workflow' })
    has('form_submit_success', { form_id: 'contact' })

    const sent = JSON.stringify(events)
    for (const pii of ['Asha', 'qa-e2e.example', 'Example Bank', 'Reconciling', '@']) {
      expect(sent).not.toContain(pii)
    }
  })

  test('footer legal links send footer_click with column legal', async ({ page, googleRequests }) => {
    await page.goto('/')
    await waitForGtag(page, googleRequests)
    // stay on the page to read the dataLayer: block the navigation
    const link = page.getByRole('contentinfo').getByRole('link', { name: 'Terms of Service' })
    await link.evaluate((a) => a.addEventListener('click', (e) => e.preventDefault(), { once: true }))
    await link.click()
    expect(await gaEvents(page)).toContainEqual(['event', 'footer_click', { column: 'legal', item_id: 'terms' }])
  })
})
