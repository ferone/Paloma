import { expect, test, type Page } from '@playwright/test'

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

/** Pick the asset in focus from the top-bar listbox. */
async function pickAsset(page: Page, label: string) {
  await page.getByRole('button', { name: /^Asset in focus:/ }).click()
  const list = page.getByRole('listbox', { name: 'Asset in focus' })
  await list.getByRole('option', { name: new RegExp(`^${label}\\b`) }).click()
  await expect(page.getByRole('button', { name: `Asset in focus: ${label}` })).toBeVisible()
}

/**
 * Type the admin PIN into the gate (first run creates it, later runs unlock). The
 * unlock token lasts 30 minutes and survives navigation, so after the first save the
 * gate may not appear at all: `required: false` tolerates that.
 */
async function answerPin(page: Page, pin: string, { required = true } = {}) {
  const gate = page.getByRole('dialog', { name: /admin PIN/i })
  const shown = await gate.waitFor({ state: 'visible', timeout: required ? 15_000 : 4_000 }).then(() => true, () => false)
  if (!shown) {
    expect(required, 'the admin PIN gate did not open').toBe(false)
    return
  }
  await gate.getByLabel('PIN', { exact: true }).fill(pin)
  const repeat = gate.getByLabel('Repeat PIN')
  if (await repeat.count()) await repeat.fill(pin)
  await gate.getByRole('button', { name: /^(Set PIN|Unlock)$/ }).click()
  await expect(gate).toBeHidden()
}

test.describe('asset in focus', () => {
  const ROUTES = ['/markets', '/markets/curve', '/markets/liquidity', '/quant', '/quant/spreads', '/quant/seasonality', '/macro', '/macro/positioning', '/intelligence']

  test('corn: every research page renders in cents without console errors', async ({ page }) => {
    const errors = watchConsole(page)
    await page.goto('/')
    await pickAsset(page, 'Corn')
    for (const route of ROUTES) {
      await page.goto(route)
      await expect(page.locator('main h1').first()).toBeVisible()
      await page.waitForLoadState('networkidle').catch(() => {})
    }
    await expect(page.getByRole('button', { name: 'Asset in focus: Corn' })).toBeVisible()
    await expect(page.locator('main')).toContainText(/CBOT|ZC/)
    expect(errors, 'console errors').toEqual([])
  })

  test('barley: a cash-only asset gets named empty states, never a crash', async ({ page }) => {
    const errors = watchConsole(page)
    await page.goto('/')
    await pickAsset(page, 'Barley')
    for (const route of ROUTES) {
      await page.goto(route)
      await expect(page.locator('main h1').first()).toBeVisible()
      await page.waitForLoadState('networkidle').catch(() => {})
    }
    await page.goto('/markets/curve')
    await expect(page.getByText('No listed futures for barley')).toBeVisible()
    await page.goto('/quant/spreads')
    await expect(page.getByText('No listed futures for Barley')).toBeVisible()
    await page.goto('/intelligence')
    await expect(page.getByText('No model for barley')).toBeVisible()
    expect(errors, 'console errors').toEqual([])
  })
})

test.describe('ledger', () => {
  test('recording a subscription adds a row to the ledger', async ({ page }) => {
    await page.goto('/portfolio/ledger')
    const eyebrow = page.getByText(/^\d+ recorded$/)
    await expect(eyebrow).toBeVisible()
    const before = Number((await eyebrow.innerText()).split(' ')[0])

    await page.getByRole('button', { name: 'New transaction' }).click()
    const drawer = page.getByRole('dialog', { name: 'New transaction' })
    await drawer.getByLabel('Type').selectOption('subscription')
    await drawer.getByLabel('Amount (USD)').fill('1000')
    await drawer.getByLabel('Notes').fill('e2e subscription')
    await drawer.getByRole('button', { name: 'Record transaction' }).click()

    await expect(drawer).toBeHidden()
    await expect(page.getByText(`${before + 1} recorded`)).toBeVisible()
  })
})

test.describe('settings', () => {
  test('API keys are listed masked, and saving one asks for an admin PIN', async ({ page }) => {
    await page.goto('/settings')
    for (const label of ['Databento', 'OpenRouter', 'FRED', 'CFTC (Socrata)']) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    }
    // No key material is ever rendered beyond the masked last four characters.
    await expect(page.locator('body')).not.toContainText(/sk-or-v1-[A-Za-z0-9]{8,}|db-[A-Za-z0-9]{12,}/)

    await page.getByRole('button', { name: 'Add key' }).first().click()
    await page.getByLabel(/^New .* key$/).fill('e2e-not-a-real-key-0000')
    await page.getByRole('button', { name: 'Save' }).first().click()
    const gate = page.getByRole('dialog', { name: /admin PIN/i })
    await expect(gate).toBeVisible()
    await gate.getByRole('button', { name: 'Cancel' }).click()
    await expect(gate).toBeHidden()
  })
})

test.describe('assistant', () => {
  test('Ctrl+J opens the assistant with the page context chip; answers stream in', async ({ page }) => {
    // Mock the assistant endpoints: no OpenRouter call, no spend.
    await page.route('**/api/ai/assistant/usage', (r) =>
      r.fulfill({ json: { monthSpendUsd: 0, capUsd: 5, model: 'mock/model', fallbackModel: 'mock/cheap', configured: true, state: 'ok' } }),
    )
    await page.route('**/api/ai/assistant/chat', (r) =>
      r.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body:
          'event: delta\ndata: {"text":"A butterfly is "}\n\n' +
          'event: delta\ndata: {"text":"long the wings, short 2x the body."}\n\n' +
          'event: done\ndata: {"costUsd":0.001,"tokens":42,"model":"mock/model","fallback":false,"monthSpendUsd":0.001,"capUsd":5}\n\n',
      }),
    )
    await page.goto('/quant')
    await expect(page.locator('main h1').first()).toBeVisible()
    await page.keyboard.press('Control+j')
    await expect(page.getByText(/Looking at/i).first()).toBeVisible()
    const box = page.getByPlaceholder(/Ask about this page/i)
    await box.fill('What is a butterfly?')
    await box.press('Enter')
    await expect(page.getByText('long the wings, short 2x the body.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(box).toBeHidden()
  })
})

// Last in this file: it changes server state (module set, admin PIN) and restores it,
// and waits for the server to confirm before the next spec starts.
test.describe('modules', () => {
  const fundEnabled = async (page: Page) => ((await (await page.request.get('/api/status')).json()) as { modules: { enabled: string[] } }).modules.enabled.includes('fund')

  test('switching the fund off hides its nav and pages; switching it back restores them', async ({ page }) => {
    await page.goto('/settings')
    const fund = page.getByLabel('Real Assets Fund', { exact: true })
    await expect(fund).toBeChecked()
    await expect(page.getByRole('link', { name: 'Portfolio', exact: true }).first()).toBeVisible()

    // The checkbox stays checked until the save lands: the 401 opens the PIN gate, the request replays.
    await fund.click()
    await answerPin(page, '2468')
    await expect(fund).not.toBeChecked()
    await expect(page.getByRole('link', { name: 'Portfolio', exact: true })).toHaveCount(0)
    await expect.poll(() => fundEnabled(page)).toBe(false)

    // Deep links keep working and say why the page is gone.
    await page.goto('/portfolio')
    await expect(page.getByText('Real Assets Fund is switched off')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Settings → Modules' })).toBeVisible()

    // Procurement is the last module on: it cannot be switched off.
    await page.goto('/settings')
    await expect(page.getByLabel('Commodity Procurement', { exact: true })).toBeDisabled()

    // Restore. Usually still unlocked from the first save, so the gate stays closed and the save just lands;
    // under load either the gate or the save can take a while — wait for whichever comes first.
    const fundAgain = page.getByLabel('Real Assets Fund', { exact: true })
    const gate = page.getByRole('dialog', { name: /admin PIN/i })
    await fundAgain.click()
    await expect.poll(async () => (await gate.isVisible()) || (await fundAgain.isChecked()), { timeout: 20_000 }).toBe(true)
    if (await gate.isVisible()) await answerPin(page, '2468')
    await expect(fundAgain).toBeChecked()
    await expect(page.getByRole('link', { name: 'Portfolio', exact: true }).first()).toBeVisible()
    await expect.poll(() => fundEnabled(page)).toBe(true)
  })
})
