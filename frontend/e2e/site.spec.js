// /privacy, /terms, /cookies, accessibility (axe), AC-S9 and regressions in untouched sections.
import AxeBuilder from '@axe-core/playwright'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, fillForm, test } from './support/fixtures.js'

const here = dirname(fileURLToPath(import.meta.url))
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function axe(page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
  }))
}

test.describe('axe (WCAG 2.2 AA rule set)', () => {
  test('/ has 0 violations', async ({ page }) => {
    await page.goto('/')
    expect(await axe(page)).toEqual([])
  })

  test('/ with the form in its error state has 0 violations', async ({ page }) => {
    await page.goto('/#contact')
    await page.locator('.contact-submit button').click()
    await expect(page.locator('#c-name')).toHaveAttribute('aria-invalid', 'true')
    expect(await axe(page)).toEqual([])
  })

  test('/ with a server-error alert has 0 violations', async ({ page }) => {
    await page.route('**/api/enquiries', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }),
    )
    await page.goto('/#contact')
    await fillForm(page, { name: 'A', email: 'a@qa-e2e.example', workflow: 'w' })
    await page.locator('.contact-submit button').click()
    await expect(page.locator('.contact-error')).toBeVisible()
    expect(await axe(page)).toEqual([])
  })

  test('/privacy has 0 violations', async ({ page }) => {
    await page.goto('/privacy')
    expect(await axe(page)).toEqual([])
  })

  for (const path of ['/terms', '/cookies']) {
    test(`${path} has 0 violations`, async ({ page }) => {
      await page.goto(path)
      expect(await axe(page)).toEqual([])
    })
  }

  test.describe('with the Cookie settings panel open', () => {
    for (const path of ['/', '/privacy', '/terms', '/cookies']) {
      test(`${path} has 0 violations`, async ({ page }) => {
        await page.goto(path)
        await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
        await expect(page.getByRole('dialog', { name: 'Cookie settings' })).toBeFocused()
        expect(await axe(page)).toEqual([])
      })
    }
  })

  test.describe('with analytics on (fresh visitor)', () => {
    test.use({ consent: null })
    for (const path of ['/', '/privacy', '/terms', '/cookies']) {
      test(`${path} has 0 violations`, async ({ page }) => {
        await page.goto(path)
        expect(await axe(page)).toEqual([])
      })
    }
  })
})

test.describe('AC-8 /privacy', () => {
  test('GET /privacy is 200 with its own title, description, canonical (not the homepage)', async ({ request }) => {
    const res = await request.get('/privacy', { maxRedirects: 0 })
    expect([200, 301]).toContain(res.status())
    const final = res.status() === 301 ? await request.get('/privacy/') : res
    expect(final.status()).toBe(200)
    const html = await final.text()
    expect(html).toContain('<title>Privacy policy — Frontier AI Deployment Company</title>')
    expect(html).toContain('<link rel="canonical" href="https://frontierdeploy.co/privacy"')
    expect(html).toMatch(/<meta\s+name="description"\s+content="How Frontier AI Deployment Company collects/)
    expect(html).toContain('<html lang="en">')
  })

  test('renders the policy without a draft banner; opted out, it loads no third-party hosts', async ({ page, hosts }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
    await expect(page.getByRole('note')).toHaveCount(0)
    await expect(page.getByText('Draft for legal review')).toHaveCount(0)
    await page.waitForTimeout(2_000)
    expect(hosts.filter((h) => !h.startsWith('localhost'))).toEqual([])
  })

  test('form privacy link opens /privacy in a new tab and renders the policy', async ({ page, context }) => {
    await page.goto('/#contact')
    const link = page.locator('.contact-privacy a')
    await expect(link).toHaveAccessibleName('privacy policy (opens in a new tab)')
    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()])
    await popup.waitForLoadState()
    expect(new URL(popup.url()).pathname).toMatch(/^\/privacy\/?$/)
    await expect(popup.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
    await expect(popup).toHaveTitle('Privacy policy — Frontier AI Deployment Company')
  })

  test('footer Privacy Policy link (same tab) renders the policy', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy Policy', exact: true }).click()
    await expect(page).toHaveTitle('Privacy policy — Frontier AI Deployment Company')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
  })

  test('footer links on /privacy return to the homepage sections', async ({ page }) => {
    for (const [label, id] of [
      ['Services', 'services'],
      ['Industries', 'products'],
      ['DeploymentOS', 'os'],
      ['About', 'about'],
      ['Contact', 'contact'],
    ]) {
      await page.goto('/privacy')
      await page.getByRole('contentinfo').getByRole('link', { name: label, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/#${id}$`))
      await expect(page.locator(`#${id}`)).toBeInViewport()
    }
  })

  test('privacy header links go home and to the contact form', async ({ page }) => {
    await page.goto('/privacy')
    await page.getByRole('link', { name: 'Back to the homepage' }).click()
    await expect(page).toHaveURL(/\/$/)
    await page.goto('/privacy')
    await page.getByRole('banner').getByRole('link', { name: 'Book a deployment call' }).click()
    await expect(page).toHaveURL(/\/#contact$/)
    await expect(page.locator('#contact')).toBeInViewport()
  })
})

test.describe('legal pages /terms and /cookies', () => {
  for (const [path, title, h1] of [
    ['/terms', 'Terms of Service — Frontier AI Deployment Company', 'Terms of Service'],
    ['/cookies', 'Cookie Policy — Frontier AI Deployment Company', 'Cookie Policy'],
  ]) {
    test(`GET ${path} is 200 with its own title and canonical (not the homepage)`, async ({ request }) => {
      const res = await request.get(path, { maxRedirects: 0 })
      expect([200, 301]).toContain(res.status())
      const final = res.status() === 301 ? await request.get(`${path}/`) : res
      expect(final.status()).toBe(200)
      const html = await final.text()
      expect(html).toContain(`<title>${title}</title>`)
      expect(html).toContain(`<link rel="canonical" href="https://frontierdeploy.co${path}"`)
    })

    test(`footer ${h1} link (same tab) renders ${path} without a draft banner`, async ({ page }) => {
      await page.goto('/')
      await page.getByRole('contentinfo').getByRole('link', { name: h1, exact: true }).click()
      await expect(page).toHaveTitle(title)
      await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible()
      await expect(page.getByRole('note')).toHaveCount(0)
    })
  }

  for (const path of ['/privacy', '/terms', '/cookies']) {
    test(`${path}: no draft banner and no unfinished clauses in the rendered text`, async ({ page }) => {
      await page.goto(path)
      const text = await page.getByRole('main').innerText()
      expect(text).not.toContain('Draft for legal review')
      expect(text).not.toMatch(/[[\]]/)
      expect(text).not.toMatch(/counsel/i)
      expect(text).not.toMatch(/to confirm|to be completed/i)
      const label = path === '/privacy' ? 'Last updated' : 'Effective date'
      const date = path === '/terms' ? '23 December 2026' : '25 December 2026'
      expect(text).toContain(`${label} ${date}`)
    })
  }

  test.describe('web storage (analytics on, then opted out)', () => {
    test.use({ consent: null })

    test('a fresh visit stores nothing in web storage; opting out stores only the opt-out record', async ({ page }) => {
      for (const path of ['/', '/terms', '/cookies', '/privacy']) {
        await page.goto(path)
        const storage = await page.evaluate(() => [localStorage.length, sessionStorage.length])
        expect(storage).toEqual([0, 0])
      }
      await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
      await page
        .getByRole('dialog', { name: 'Cookie settings' })
        .getByRole('button', { name: 'Opt out of tracking' })
        .click()
      for (const path of ['/', '/terms', '/cookies', '/privacy']) {
        await page.goto(path)
        const keys = await page.evaluate(() => [Object.keys(localStorage), sessionStorage.length])
        expect(keys).toEqual([['fadc-consent-v1'], 0])
      }
    })
  })
})

test.describe('AC-S9 / AC-S7 built bundle', () => {
  function files(dir) {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f)
      return statSync(p).isDirectory() ? files(p) : [p]
    })
  }

  test('no Supabase hostname, keys, JWTs or connection strings in the bundle', () => {
    const dist = resolve(here, '..', 'node_modules', '.e2e-dist')
    const all = files(dist)
      .filter((f) => /\.(js|html|css|map|json|txt)$/.test(f))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n')
    for (const re of [/supabase\.co/i, /eyJ[A-Za-z0-9_-]{10,}/, /sb_publishable_/, /sb_secret_/, /postgres(ql)?:\/\//i, /re_[A-Za-z0-9]{16,}/]) {
      expect(all).not.toMatch(re)
    }
    expect(all).not.toMatch(/VITE_SUPABASE/)
    // the only baked-in backend values: the relative API path and the site key
    expect(all).toContain('/api/enquiries')
    expect(all).not.toMatch(/https?:\/\/[^"'\s]*\/api\/enquiries/)
  })
})

test.describe('regressions in untouched sections', () => {
  test('nav dropdowns open, list anchors, close on Escape and outside click', async ({ page }) => {
    await page.goto('/')
    for (const label of ['Services', 'Industries', 'DeploymentOS']) {
      const trigger = page.getByRole('button', { name: label })
      await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const dropdown = page.locator('.nav-dropdown')
      await expect(dropdown).toBeVisible()
      expect(await dropdown.locator('a').count()).toBeGreaterThan(2)
      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    }
    await page.getByRole('button', { name: 'Services' }).click()
    await page.mouse.click(5, 600)
    await expect(page.locator('.nav-dropdown')).toHaveCount(0)
  })

  test('dropdown item navigates to its anchor and every anchor target exists', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Services' }).click()
    const first = page.locator('.nav-dropdown a').first()
    const href = await first.getAttribute('href')
    await first.click()
    await expect(page).toHaveURL(new RegExp(`${href}$`))
    await expect(page.locator(href)).toBeInViewport()
    const hrefs = await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    const missing = await page.evaluate(
      (list) => [...new Set(list)].filter((h) => h.length > 1 && !document.getElementById(h.slice(1))),
      hrefs,
    )
    expect(missing).toEqual([])
  })

  test('both "Book a deployment call" CTAs and Contact link go to #contact; contact mailto intact', async ({ page }) => {
    await page.goto('/')
    const ctas = page.getByRole('link', { name: 'Book a deployment call' })
    expect(await ctas.count()).toBeGreaterThanOrEqual(2)
    for (const href of await ctas.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
      expect(href).toBe('#contact')
    }
    await ctas.first().click()
    await expect(page.locator('#contact')).toBeInViewport()
    await expect(page.locator('.contact-detail a[href="mailto:agent@frontierdeploy.co"]')).toBeVisible()
    await expect(page.locator('.contact-detail a[href="https://frontierdeploy.co"]')).toBeVisible()
  })

  test('home page title unchanged and no console errors on load', async ({ page, pageErrors }) => {
    await page.goto('/')
    await expect(page).toHaveTitle(/Frontier AI Deployment Company/)
    await page.locator('#contact').scrollIntoViewIfNeeded()
    await page.waitForLoadState('networkidle')
    expect(pageErrors).toEqual([])
  })
})

test.describe('API through the /api proxy (AC-10, AC-11, AC-12, AC-23)', () => {
  test('foreign Origin -> 403, wrong method -> 405 Allow: POST, healthz 200; SR-47 headers, no CORS', async ({ request }) => {
    const evil = await request.post('/api/enquiries', {
      headers: { origin: 'https://frontierdeploy.co.evil.com', 'content-type': 'application/json' },
      data: '{}',
    })
    expect(evil.status()).toBe(403)
    expect(await evil.json()).toEqual({ error: 'forbidden' })
    const noOrigin = await request.post('/api/enquiries', { headers: { 'content-type': 'application/json' }, data: '{}' })
    expect(noOrigin.status()).toBe(403)
    const get = await request.get('/api/enquiries')
    expect(get.status()).toBe(405)
    expect(get.headers().allow).toBe('POST')
    const health = await request.get('/api/healthz')
    expect(health.status()).toBe(200)
    for (const r of [evil, get, health]) {
      const h = r.headers()
      expect(h['cache-control']).toBe('no-store')
      expect(h['x-content-type-options']).toBe('nosniff')
      expect(h['x-robots-tag']).toBe('noindex')
      expect(Object.keys(h).filter((k) => k.startsWith('access-control-'))).toEqual([])
    }
  })
})
