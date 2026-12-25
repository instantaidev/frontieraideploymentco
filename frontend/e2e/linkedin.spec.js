// LinkedIn Insight Tag (task 006): loads on every page view under the same
// "Cookie settings" opt-out as GA. Every LinkedIn host is stubbed in
// fixtures.js (`linkedinRequests`), so nothing here reaches LinkedIn.
import AxeBuilder from '@axe-core/playwright'
import {
  CONSENT_KEY,
  INSIGHT_SRC,
  LINKEDIN_PARTNER_ID,
  expect,
  test,
} from './support/fixtures.js'

const PAGES = ['/', '/privacy', '/terms', '/cookies']
const PIXEL = `https://px.ads.linkedin.com/collect/?pid=${LINKEDIN_PARTNER_ID}&fmt=gif`
const panel = (page) => page.getByRole('dialog', { name: 'Cookie settings' })
const insightCount = (requests) => requests.filter((u) => u.startsWith(INSIGHT_SRC)).length

async function waitForInsight(page, linkedinRequests) {
  await expect.poll(() => insightCount(linkedinRequests)).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => window.__insightStubLoaded === true)).toBe(true)
}

test.describe('first visit (LinkedIn on by default)', () => {
  test.use({ consent: null })

  for (const path of PAGES) {
    test(`${path}: insight.min.js (stubbed) is requested on load with the partner globals`, async ({
      page,
      linkedinRequests,
    }) => {
      await page.goto(path)
      await waitForInsight(page, linkedinRequests)
      const script = page.locator('script#li-insight')
      expect(await script.getAttribute('src')).toBe(INSIGHT_SRC)
      expect(await script.evaluate((el) => el.async)).toBe(true)
      const globals = await page.evaluate(() => ({
        id: window._linkedin_partner_id,
        ids: window._linkedin_data_partner_ids,
        lintrk: typeof window.lintrk,
      }))
      expect(globals).toEqual({ id: LINKEDIN_PARTNER_ID, ids: [LINKEDIN_PARTNER_ID], lintrk: 'function' })
      // the <noscript> pixel is inert with JavaScript on
      expect(linkedinRequests.filter((u) => u.startsWith('https://px.ads.linkedin.com/'))).toEqual([])
    })
  }

  test('Opt out: empties the partner queue, deletes li_fat_id, and later pages never load the tag', async ({
    page,
    context,
    linkedinRequests,
  }) => {
    await page.goto('/')
    await waitForInsight(page, linkedinRequests)
    const { hostname } = new URL(page.url())
    await context.addCookies([
      { name: 'li_fat_id', value: 'abc', domain: hostname, path: '/' },
      { name: 'unrelated', value: 'keep', domain: hostname, path: '/' },
    ])

    await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are on.')
    await panel(page).getByRole('button', { name: 'Opt out of tracking' }).click()
    await expect(panel(page)).toContainText('Analytics and LinkedIn tracking are off.')
    expect(await page.evaluate(() => window._linkedin_data_partner_ids)).toEqual([])
    expect((await context.cookies()).map((c) => c.name)).toEqual(['unrelated'])

    const count = linkedinRequests.length
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.locator('#root')).not.toBeEmpty()
      expect(await page.locator('script#li-insight').count()).toBe(0)
      expect(await page.evaluate(() => typeof window.lintrk)).toBe('undefined')
    }
    await page.waitForTimeout(500)
    expect(linkedinRequests).toHaveLength(count)
  })

  test('/ with the tag loaded has 0 axe violations', async ({ page, linkedinRequests }) => {
    await page.goto('/')
    await waitForInsight(page, linkedinRequests)
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(results.violations).toEqual([])
  })
})

test.describe('opted out earlier', () => {
  // default fixture: the opt-out record is seeded before page scripts run

  test('insight.min.js is never requested on any page', async ({ page, linkedinRequests }) => {
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.locator('#root')).not.toBeEmpty()
      expect(await page.evaluate(() => window._linkedin_data_partner_ids)).toBeUndefined()
    }
    await page.waitForTimeout(500)
    expect(linkedinRequests).toEqual([])
  })

  test('Turn tracking back on loads insight.min.js (stubbed)', async ({ page, linkedinRequests }) => {
    await page.goto('/cookies')
    await page.getByRole('main').getByRole('button', { name: 'Cookie settings' }).click()
    expect(linkedinRequests).toEqual([])
    await panel(page).getByRole('button', { name: 'Turn tracking back on' }).click()
    await waitForInsight(page, linkedinRequests)
    expect(await page.evaluate((k) => localStorage.getItem(k), CONSENT_KEY)).toBeNull()
  })
})

test.describe('static HTML', () => {
  for (const path of PAGES) {
    test(`${path}: <noscript> LinkedIn pixel without an inline style, hidden by CSS class`, async ({ request }) => {
      const res = await request.get(path === '/' ? '/' : `${path}/`)
      const html = await res.text()
      const noscript = html.match(/<noscript>([\s\S]*?)<\/noscript>/)
      expect(noscript).not.toBeNull()
      expect(noscript[1]).toContain('class="li-pixel"')
      expect(noscript[1]).toContain('src="https://px.ads.linkedin.com/collect/?pid=10659660&amp;fmt=gif"')
      expect(noscript[1]).not.toMatch(/style=/)
      // no inline scripts anywhere (CSP has no 'unsafe-inline')
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
    })
  }

  test('with JavaScript off, the pixel is the only LinkedIn request and it is not displayed', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL })
    const seen = []
    await context.route(
      (url) => /(^|\.)(licdn\.com|linkedin\.com)$/.test(url.hostname),
      (route) => {
        seen.push(route.request().url())
        return route.fulfill({ status: 204, body: '' })
      },
    )
    const page = await context.newPage()
    await page.goto('/')
    await expect.poll(() => seen).toContain(PIXEL)
    expect(seen.filter((u) => u.startsWith(INSIGHT_SRC))).toEqual([])
    expect(await page.locator('img.li-pixel').evaluate((el) => getComputedStyle(el).display)).toBe('none')
    await context.close()
  })
})

test.describe('legal pages mention LinkedIn', () => {
  test('/cookies has the LinkedIn Insight Tag section and opt-out routes', async ({ page }) => {
    await page.goto('/cookies')
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 2, name: 'LinkedIn Insight Tag' })).toBeVisible()
    await expect(main).toContainText('LinkedIn cookies set on linkedin.com are third-party cookies that this site cannot delete')
    await expect(main).toContainText('linkedin.com/psettings/advertising')
  })

  test('/privacy names LinkedIn as a recipient', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('main')).toContainText('LinkedIn — receives the LinkedIn Insight Tag data described above')
  })
})
