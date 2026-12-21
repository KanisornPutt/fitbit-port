/* Smoke test (R14-A08): the app loads, every page opens without a console error, Today shows
   its cards, and the "can't reach" banner appears when the backend stops answering. Synthetic
   data only (demo or a fresh Docker volume); never run it against your real app. */
import { expect, type Page, test } from '@playwright/test'

const PAGES = ['/today', '/journal', '/coach', '/sleep', '/vitals', '/activity', '/insights', '/goals', '/settings']

// Errors that say nothing wrong about the app: web fonts blocked or offline, and the
// background-service endpoint, which answers 404 on purpose in demo and server mode (that is
// how Settings knows there is no service switch there).
const IGNORED = [/fonts\.(googleapis|gstatic)\.com/, /status of 404 .*\/api\/service$/]

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const where = msg.location()?.url ?? ''
    const text = `${msg.text()} ${where}`
    if (!IGNORED.some((re) => re.test(text))) errors.push(text)
  })
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  return errors
}

test('every page opens without a console error', async ({ page }) => {
  const errors = watchErrors(page)
  for (const path of PAGES) {
    await page.goto(path)
    // Each page leads with a heading (often a sentence about your day, so not matched by name).
    await expect(page.getByRole('heading').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(errors, `console errors on ${path}`).toEqual([])
  }
})

test('Today shows its cards', async ({ page }) => {
  await page.goto('/today')
  await page.waitForLoadState('networkidle')
  const cards = page.locator('main h2')
  await expect(cards.first()).toBeVisible()
  expect(await cards.count()).toBeGreaterThanOrEqual(4)
  await expect(page.getByRole('status').filter({ hasText: "Can't reach FitBit Port" })).toHaveCount(0)
})

test('the banner shows when the server stops answering, and clears when it is back', async ({ page }) => {
  await page.goto('/today')
  await page.waitForLoadState('networkidle')
  // What nginx answers when the backend is down (and what Vite's proxy does, near enough).
  const down = (route: import('@playwright/test').Route) => route.fulfill({ status: 502, body: 'Bad Gateway' })
  await page.route('**/health', down)
  await page.route('**/api/**', down)
  await page.goto('/sleep')
  const banner = page.getByRole('status').filter({ hasText: "Can't reach FitBit Port" })
  await expect(banner).toBeVisible({ timeout: 15_000 })

  await page.unroute('**/health')
  await page.unroute('**/api/**')
  await banner.getByRole('button', { name: /retry/i }).click()
  await expect(banner).toHaveCount(0, { timeout: 10_000 })
})
