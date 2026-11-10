import { expect, test } from '@playwright/test'

// The AI analyst panel is mounted once per section. The e2e API runs with the
// OpenRouter key blanked (e2e/start-api.mjs), so every panel must show the
// not-configured state and never offer a paid action — the suite cannot bill.

const ROUTES = ['/quant', '/markets/curve', '/', '/portfolio', '/macro/positioning', '/intelligence']

for (const route of ROUTES) {
  test(`${route} shows the AI analyst panel in its not-configured state`, async ({ page }) => {
    await page.goto(route)
    await expect(page.locator('main h1').first()).toBeVisible({ timeout: 45_000 })
    await expect(page.getByText('AI analyst', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(/needs an OpenRouter API key/i).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Read this page/ })).toHaveCount(0)
  })
}

test('the analyst page keeps its own reader and gets no page reading', async ({ page }) => {
  await page.goto('/macro/analyst')
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 45_000 })
  await expect(page.getByText('What the data says')).toHaveCount(0)
})

test('live: one paid reading on /quant renders a headline', async ({ page }) => {
  test.skip(!process.env.E2E_ANALYST_LIVE, 'live generation is opt-in and billed (set E2E_ANALYST_LIVE=1 with a real key)')
  await page.goto('/quant')
  await page.getByRole('button', { name: /^Read this page/ }).click()
  await expect(page.getByText(/confidence (high|medium|low)/)).toBeVisible({ timeout: 120_000 })
})
