// Contact form end to end: real browser -> vite preview /api proxy -> real
// backend app -> local Supabase (supabase-js, service_role) -> mock Resend.
import {
  backendLogs,
  dbRows,
  emails,
  expect,
  fillForm,
  setMode,
  SUCCESS,
  test,
  validValues,
  DEV_ORIGIN,
} from './support/fixtures.js'

const button = (page) => page.locator('.contact-submit button')
const statusRegion = (page) => page.locator('.contact-feedback [role="status"]')
const alertRegion = (page) => page.locator('.contact-feedback [role="alert"]')

test.beforeEach(async () => {
  await setMode({ resend: 'ok' })
})

test.describe('happy path', () => {
  test('AC-1/3/16/17, AC-S9: submit stores a row, sends one email, shows success, only same-origin hosts', async ({
    page,
    apiRequests,
    hosts,
    pageErrors,
    xff,
  }) => {
    const v = validValues('happy')
    await page.goto('/#contact')
    await fillForm(page, { ...v, name: `  ${v.name}  ` })
    const responseP = page.waitForResponse((r) => r.url().endsWith('/api/enquiries'))
    await button(page).click()
    const response = await responseP
    expect(response.status()).toBe(201)
    // The form does not read the body of a 2xx (AC-3 keys on status), so
    // Chromium never finishes the body for response.json(); the id is taken
    // from the stored row instead and cross-checked against the email.

    await expect(statusRegion(page)).toHaveText(SUCCESS)
    await expect(alertRegion(page)).toBeEmpty()
    for (const id of ['c-name', 'c-email', 'c-company', 'c-workflow']) {
      await expect(page.locator(`#${id}`)).toHaveValue('')
    }

    // AC-1: exactly one POST, same origin, exactly the five keys
    const posts = apiRequests.filter((r) => r.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(new URL(posts[0].url).pathname).toBe('/api/enquiries')
    expect(new URL(posts[0].url).origin).toBe(new URL(page.url()).origin)
    const body = JSON.parse(posts[0].body)
    expect(Object.keys(body).sort()).toEqual(
      ['company', 'email', 'name', 'website', 'workflow'].sort(),
    )
    expect(body.website).toBe('')

    // AC-16: row in public.enquiries
    const rows = await dbRows(v.email)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    const id = row.id
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(row).toMatchObject({
      name: v.name,
      email: v.email,
      company: v.company,
      workflow: v.workflow,
      notification_status: 'sent',
      notification_attempts: 1,
    })
    expect(row.ip_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.ip_hash).not.toContain(xff.split(',')[0])
    expect(row.notified_at).not.toBeNull()

    // AC-17: one email to the team, Reply-To the submitter, plain text, Idempotency-Key = id
    const mail = (await emails()).filter((m) => m.idempotencyKey === id)
    expect(mail).toHaveLength(1)
    const p = mail[0].payload
    expect(p.to).toEqual(['agent@frontierdeploy.co'])
    expect(p.reply_to).toBe(v.email)
    expect(p.from).toBe('notifications@notify.frontierdeploy.co')
    expect(p.subject).toBe(`New enquiry: ${v.name} (${v.company})`)
    expect(p.html).toBeUndefined()
    expect(p.cc).toBeUndefined()
    expect(p.bcc).toBeUndefined()
    expect(p.text).toMatch(/^Unverified website submission/)
    expect(p.text).toContain(id)
    expect(p.text).not.toContain(row.ip_hash)

    // AC-S9: no third-party hosts at all (so no Supabase); only our origin
    const external = [...new Set(hosts)].filter((h) => !h.startsWith('localhost'))
    expect(external).toEqual([])

    // AC-22: application log line for this request carries no PII
    const logs = (await backendLogs()).join('')
    expect(logs).toContain(id)
    for (const needle of [v.email, v.name, v.company, 'Reconciling', xff.split(',')[0]]) {
      expect(logs).not.toContain(needle)
    }
    expect(pageErrors).toEqual([])
  })

  test('AC-18: notification fails twice -> still 201 + success, row marked failed after 2 attempts', async ({
    page,
    apiRequests,
  }) => {
    await setMode({ resend: 'fail' })
    const v = validValues('notifyfail')
    await page.goto('/#contact')
    await fillForm(page, v)
    await button(page).click()
    await expect(statusRegion(page)).toHaveText(SUCCESS)
    const [row] = await dbRows(v.email)
    expect(row.notification_status).toBe('failed')
    expect(row.notification_attempts).toBe(2)
    const mail = (await emails()).filter((m) => m.idempotencyKey === row.id)
    expect(mail).toHaveLength(2) // same Idempotency-Key on both attempts
    expect(apiRequests.filter((r) => r.method === 'POST')).toHaveLength(1)
    const logs = (await backendLogs()).join('')
    expect(logs).toMatch(/"outcome":"notify_failed"/)
  })

  test('AC-13: honeypot filled -> success shown, nothing stored, nothing sent', async ({ page, apiRequests }) => {
    const v = validValues('honeypot')
    const before = (await emails()).length
    await page.goto('/#contact')
    await fillForm(page, v)
    await page.locator('#c-website').fill('http://spam.example', { force: true })
    const responseP = page.waitForResponse((r) => r.url().endsWith('/api/enquiries'))
    await button(page).click()
    const res = await responseP
    expect(res.status()).toBe(201)
    await expect(statusRegion(page)).toHaveText(SUCCESS)
    expect(await dbRows(v.email)).toHaveLength(0)
    expect((await emails()).length).toBe(before)
    expect(JSON.parse(apiRequests[0].body).website).toBe('http://spam.example')
  })
})

test.describe('AC-2 in-flight guard in a real browser', () => {
  test('double-click and repeated Enter send exactly one request; focus stays on the button; aria-disabled not disabled', async ({
    page,
    apiRequests,
  }) => {
    const v = validValues('dblclick')
    await page.goto('/#contact')
    await fillForm(page, v)
    // Hold the response so the in-flight state can be observed.
    let release
    const gate = new Promise((r) => (release = r))
    await page.route('**/api/enquiries', async (route) => {
      await gate
      await route.fallback()
    })
    await button(page).dblclick()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(button(page)).toHaveText('Sending…')
    await expect(button(page)).toHaveAttribute('aria-disabled', 'true')
    expect(await button(page).getAttribute('disabled')).toBeNull()
    await expect(page.locator('#c-name')).toHaveAttribute('readonly', '')
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Sending…')
    release()
    await expect(statusRegion(page)).toHaveText(SUCCESS)
    expect(apiRequests.filter((r) => r.method === 'POST')).toHaveLength(1)
    expect(await dbRows(v.email)).toHaveLength(1)
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Send it over')
  })
})

test.describe('validation', () => {
  test('AC-7: empty submit -> inline errors, focus on Name, no request', async ({ page, apiRequests }) => {
    await page.goto('/#contact')
    await button(page).click()
    const name = page.locator('#c-name')
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(name).toHaveAccessibleDescription('Enter your name.')
    await expect(page.locator('#c-email')).toHaveAccessibleDescription('Enter your work email.')
    await expect(page.locator('#c-workflow')).toHaveAccessibleDescription(
      'Describe the workflow — a sentence or two is enough.',
    )
    expect(apiRequests).toHaveLength(0)
    await expect(statusRegion(page)).toBeEmpty()
  })

  test('AC-4/AC-9 via the real backend: server 400 for a field -> inline error, focus, values kept', async ({
    page,
    apiRequests,
  }) => {
    // Client validation now mirrors every server rule (src/lib/enquiry.js), so
    // no typed value reaches a server 400. The form is filled with valid values
    // and the outgoing body is rewritten in flight: the REAL backend receives a
    // stray control character in the workflow and rejects it.
    const v = validValues('server400')
    await page.route(
      (url) => url.hostname === 'localhost' && url.pathname === '/api/enquiries',
      (route) => {
        const body = JSON.parse(route.request().postData() || '{}')
        route.fallback({ postData: JSON.stringify({ ...body, workflow: 'Bad \u0007 bell character' }) })
      },
    )
    await page.goto('/#contact')
    await fillForm(page, v)
    const responseP = page.waitForResponse((r) => r.url().endsWith('/api/enquiries'))
    await button(page).click()
    const res = await responseP
    expect(res.status()).toBe(400)
    const json = await res.json()
    expect(JSON.stringify(json)).not.toContain('bell')
    await expect(page.locator('#c-name')).toHaveValue(v.name)
    await expect(page.locator('#c-workflow')).toHaveValue(v.workflow)
    await expect(page.locator('#c-workflow')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#c-workflow')).toBeFocused()
    await expect(statusRegion(page)).toBeEmpty()
    await expect(page.getByText(/Thanks/)).toHaveCount(0)
    expect(await dbRows(v.email)).toHaveLength(0)
    expect(apiRequests).toHaveLength(1)
    // Report the observed server body and UI for the test report.
    test.info().annotations.push({ type: 'server-400-body', description: JSON.stringify(json) })
    test.info().annotations.push({ type: 'alert-text', description: (await alertRegion(page).textContent()) || '' })
  })
})

test.describe('AC-5 / AC-15 non-success paths through the real backend', () => {
  test('AC-15(a): real 429 after 30 attempts from one client -> rate-limited alert', async ({ page, request, xff, apiRequests }) => {
    // Burn the attempt budget for this client key directly against the API.
    for (let i = 0; i < 30; i += 1) {
      const r = await request.post('/api/enquiries', {
        headers: { origin: DEV_ORIGIN, 'x-forwarded-for': xff, 'content-type': 'application/json' },
        data: '{',
      })
      expect(r.status()).toBe(400)
    }
    const v = validValues('ratelimit')
    await page.goto('/#contact')
    await fillForm(page, v)
    const responseP = page.waitForResponse((r) => r.url().endsWith('/api/enquiries'))
    await button(page).click()
    const res = await responseP
    expect(res.status()).toBe(429)
    expect(Number(res.headers()['retry-after'])).toBeGreaterThan(0)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
    await expect(alertRegion(page)).toContainText(
      'We have received several messages from your connection in a short time.',
    )
    await expect(page.locator('#c-workflow')).toHaveValue(v.workflow)
    expect(await dbRows(v.email)).toHaveLength(0)
    expect(apiRequests).toHaveLength(1)
  })

  test('AC-6: the same error twice is re-inserted into role=alert', async ({ page }) => {
    await page.route('**/api/enquiries', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }),
    )
    await page.goto('/#contact')
    await fillForm(page, validValues('twice'))
    await button(page).click()
    await expect(alertRegion(page)).toContainText('Something went wrong on our side.')
    await page.evaluate(() => {
      window.__alertMutations = 0
      new MutationObserver((m) => (window.__alertMutations += m.length)).observe(
        document.querySelector('.contact-feedback [role="alert"]'),
        { childList: true },
      )
    })
    await button(page).click()
    await expect(button(page)).toHaveText('Send it over')
    await expect(alertRegion(page)).toContainText('Something went wrong on our side.')
    expect(await page.evaluate(() => window.__alertMutations)).toBeGreaterThanOrEqual(1)
  })
})

test.describe('AC-S6 frontend survives backend outage', () => {
  test('API aborted (network error) -> unreachable alert, no Thanks, no uncaught errors', async ({ page, pageErrors }) => {
    await page.route('**/api/enquiries', (route) => route.abort('connectionrefused'))
    await page.goto('/')
    await expect(page.locator('#services')).toBeVisible()
    await page.locator('#contact').scrollIntoViewIfNeeded()
    await fillForm(page, validValues('abort'))
    const t0 = Date.now()
    await button(page).click()
    await expect(alertRegion(page)).toContainText('We could not reach our server.')
    expect(Date.now() - t0).toBeLessThan(15_000)
    await expect(page.getByText(/Thanks/)).toHaveCount(0)
    expect(pageErrors.filter((e) => e.startsWith('pageerror'))).toEqual([])
  })

  test('API returns 503 -> server-error alert', async ({ page, pageErrors }) => {
    await page.route('**/api/enquiries', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }),
    )
    await page.goto('/#contact')
    await fillForm(page, validValues('f503'))
    await button(page).click()
    await expect(alertRegion(page)).toContainText('Something went wrong on our side.')
    await expect(page.getByText(/Thanks/)).toHaveCount(0)
    expect(pageErrors.filter((e) => e.startsWith('pageerror'))).toEqual([])
  })

  test('LB-style 502 HTML -> server-error alert', async ({ page }) => {
    await page.route('**/api/enquiries', (route) =>
      route.fulfill({ status: 502, contentType: 'text/html', body: '<html><b>Bad gateway</b></html>' }),
    )
    await page.goto('/#contact')
    await fillForm(page, validValues('f502'))
    await button(page).click()
    await expect(alertRegion(page)).toContainText('Something went wrong on our side.')
    await expect(page.locator('.contact-form b')).toHaveCount(0)
  })

  test('backend process not running (proxy to a closed port) -> page loads, error alert, no Thanks', async ({
    page,
    pageErrors,
  }) => {
    const down = `http://localhost:${process.env.QA_DOWN_PORT || 4174}`
    const res = await page.goto(`${down}/`)
    expect(res.status()).toBe(200)
    for (const id of ['services', 'products', 'os', 'model', 'about', 'contact']) {
      await expect(page.locator(`#${id}`)).toBeAttached()
    }
    await page.locator('#contact').scrollIntoViewIfNeeded()
    await fillForm(page, validValues('down'))
    const t0 = Date.now()
    const responseP = page.waitForResponse((r) => r.url().endsWith('/api/enquiries'))
    await button(page).click()
    const apiRes = await responseP
    await expect(alertRegion(page)).toContainText('Your message was not sent.')
    expect(Date.now() - t0).toBeLessThan(15_000)
    await expect(page.getByText(/Thanks/)).toHaveCount(0)
    expect(pageErrors.filter((e) => e.startsWith('pageerror'))).toEqual([])
    test.info().annotations.push({ type: 'proxy-status', description: String(apiRes.status()) })
    test.info().annotations.push({ type: 'alert-text', description: (await alertRegion(page).textContent()) || '' })
  })

  test('client timeout: no response within 15 s -> "may not have been sent" alert', async ({ page }) => {
    test.setTimeout(45_000)
    await page.route('**/api/enquiries', () => {
      /* never answer */
    })
    await page.goto('/#contact')
    await fillForm(page, validValues('timeout'))
    const t0 = Date.now()
    await button(page).click()
    await expect(alertRegion(page)).toContainText('Your message may not have been sent.', { timeout: 20_000 })
    const elapsed = Date.now() - t0
    expect(elapsed).toBeGreaterThan(13_000)
    expect(elapsed).toBeLessThan(17_000)
    await expect(page.getByText(/Thanks/)).toHaveCount(0)
  })
})

test.describe('keyboard only', () => {
  test('Tab from the top of the page to the form, type, submit with Enter, success; focus ring visible', async ({
    page,
    apiRequests,
  }) => {
    const v = validValues('keyboard')
    await page.goto('/')
    let found = false
    for (let i = 0; i < 120; i += 1) {
      await page.keyboard.press('Tab')
      if (await page.evaluate(() => document.activeElement?.id === 'c-name')) {
        found = true
        break
      }
    }
    expect(found).toBe(true)
    await page.keyboard.type(v.name)
    await page.keyboard.press('Tab')
    await page.keyboard.type(v.email)
    await page.keyboard.press('Tab')
    await page.keyboard.type(v.company)
    await page.keyboard.press('Tab')
    await page.keyboard.type('Keyboard only workflow.')
    await page.keyboard.press('Tab')
    // The honeypot has tabIndex -1, so the next stop is the button.
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Send it over')
    const outline = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement)
      return { style: s.outlineStyle, width: s.outlineWidth }
    })
    expect(outline.style).not.toBe('none')
    expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2)
    await page.keyboard.press('Enter')
    await expect(statusRegion(page)).toHaveText(SUCCESS)
    expect(apiRequests.filter((r) => r.method === 'POST')).toHaveLength(1)
    expect(await dbRows(v.email)).toHaveLength(1)
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('href'))).toBe('/privacy')
  })
})

test.describe('mobile 375px', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test('no horizontal scroll, full-width button, submit works', async ({ page }) => {
    const v = validValues('mobile')
    await page.goto('/')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.locator('#contact').scrollIntoViewIfNeeded()
    const btn = await button(page).boundingBox()
    const form = await page.locator('.contact-form').boundingBox()
    expect(Math.abs(btn.width - form.width)).toBeLessThanOrEqual(2)
    expect(btn.height).toBeGreaterThanOrEqual(24)
    await fillForm(page, v)
    await button(page).tap()
    await expect(statusRegion(page)).toHaveText(SUCCESS)
    expect(await dbRows(v.email)).toHaveLength(1)
    await page.screenshot({ path: test.info().outputPath('mobile-375-success.png'), fullPage: false })
  })

  test('/privacy has no horizontal scroll at 375px', async ({ page }) => {
    await page.goto('/privacy')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
