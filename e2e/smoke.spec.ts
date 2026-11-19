import { expect, test, type Page } from '@playwright/test'

// Every page renders its heading, logs no console errors and never scrolls
// sideways — on desktop, and (tagged @mobile) on a phone viewport.

const ROUTES = [
  '/', '/portfolio', '/portfolio/ledger', '/portfolio/performance', '/portfolio/vault', '/portfolio/scenario', '/investor',
  '/markets', '/markets/curve', '/markets/etfs', '/markets/signals', '/markets/comparison', '/markets/liquidity',
  '/quant', '/quant/spreads', '/quant/seasonality', '/quant/relative-value', '/quant/curve', '/quant/backtest',
  '/macro', '/macro/positioning', '/macro/correlations', '/macro/analyst',
  '/intelligence', '/intelligence/validation', '/intelligence/features', '/intelligence/calibration', '/intelligence/runs',
  '/data', '/data/download', '/data/databento', '/data/jobs', '/settings',
]

// The Commodity Procurement section: the five pages under the layout with every tab of
// src/features/procurement/tabs.ts (the first tab is the page's own path), then the committee report,
// which sits outside the layout. The e2e API runs OFFLINE, so every live quote the top bar and the
// ticker poll answers 500 and is retried; on these pages the browser answers them itself with the API's
// own offline response (the stub e2e/procurement.spec.ts uses), so the 13 pages on two projects never
// push the suite past the API's 600-a-minute limiter (server/middleware/rate-limiter.ts).
const PROCUREMENT_ROUTES = [
  '/procurement',
  '/procurement/requirements', '/procurement/requirements/drivers',
  '/procurement/outlook', '/procurement/outlook/scorecard',
  '/procurement/strategy', '/procurement/strategy/plan', '/procurement/strategy/landed-cost', '/procurement/strategy/evidence',
  '/procurement/book', '/procurement/book/coverage', '/procurement/book/approvals', '/procurement/book/governance',
  '/procurement/report',
]

// Offline mode answers some live-quote endpoints with errors on purpose; the
// browser logs those as failed resources. Anything else is a real failure.
const IGNORED = [/Failed to load resource/i, /Download the React DevTools/i]

function watchConsole(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.some((re) => re.test(m.text()))) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  return errors
}

async function rendersCleanly(page: Page, route: string) {
  const errors = watchConsole(page)
  await page.goto(route)
  // Generous: the first page of a run may wait for Vite's dependency pre-bundling.
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 45_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, 'horizontal overflow (px)').toBeLessThanOrEqual(1)
  expect(errors, 'console errors').toEqual([])
}

/**
 * Every /api response that failed (4xx or 5xx), the live quotes aside, from the moment it is called (call it before the
 * page is opened). The browser logs a failed request as a "Failed to load resource" line, which the console check ignores.
 */
function watchApi(page: Page): string[] {
  const failed: string[] = []
  page.on('response', (r) => {
    const { pathname, search } = new URL(r.url())
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/quotes/') && r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${pathname}${search}`)
  })
  return failed
}

for (const route of ROUTES) {
  test(`${route} renders cleanly @mobile`, async ({ page }) => {
    await rendersCleanly(page, route)
  })
}

test.describe('procurement', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/quotes/**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to fetch quote' }) }))
  })

  // Under the layout, main's h1 is the section's own ("Commodity Procurement"), drawn before the tab's page loads, so the
  // heading alone would pass a tab whose view failed: that tab shows an error note (role="alert") under an intact h1. Every
  // /api call the page made must answer, and no error note may be on the page. The response check is the one that cannot
  // miss: a failed query is retried twice before its error note shows, which can come after the network goes idle.
  for (const route of PROCUREMENT_ROUTES) {
    test(`${route} renders cleanly @mobile`, async ({ page }) => {
      const failed = watchApi(page)
      await rendersCleanly(page, route)
      expect(failed, 'failed /api responses (the live quotes aside)').toEqual([])
      await expect(page.locator('main [role="alert"]'), 'error notes on the page').toHaveCount(0)
    })
  }
})
