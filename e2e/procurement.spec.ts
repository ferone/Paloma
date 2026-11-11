import { expect, test, type Locator, type Page } from '@playwright/test'

// Stage 6 of the Commodity Procurement module on the seeded e2e database: e2e/start-api.mjs runs
// server/procurement/seed-demo.ts after the portfolio seed, with MODULES fund,procurement and the
// OpenRouter key blanked. The three pages render the demo book, the derivation drawer opens from a
// modeled figure and headlines the figure that was clicked, the persona flow is enforced by the
// SERVER (the Head of Procurement is refused the corn purchase above the DOA limit, the CFO
// approves it), the audit chain verifies, a policy edit goes through the admin PIN and the AI
// analyst stays in its not-configured state. Two decisions: every number asserted is one the seed
// fixes (21 contracts, 5 hedges, 7 suppliers, 6 approvals, the 1,080 kt corn requirement, the
// 63.143 / 63.65 FX ticks) or is read off the live views in the same test (the P10–P90 band and a
// month's tonnage depend on the day the suite runs; approval ids are assigned by the database, so
// the corn item is found by its title); and the tests run in file order on one worker, so the
// approval and the policy version they write stay in the throwaway database for the later tests,
// a CI retry (one, on the same database) finds the corn item already approved and skips to the
// final assertions, and the policy edit comes last.

// Offline mode answers some live-quote endpoints with errors on purpose; the
// browser logs those as failed resources. Anything else is a real failure.
const IGNORED = [/Failed to load resource/i, /Download the React DevTools/i]
const PIN = '2468'
const CORN_ITEM = /Corn 60,000 t/
/** The modeled budget USD/PHP rate (12-month forward-strip average) as the FX tile prints it: a figure that owns its derivation on every surface. */
const FX_BUDGET = '63.65'
const FX_DERIVATION = 'Budget USD/PHP (12-month forward-strip average)'

type Band = { p10: number; p50: number; p90: number }

function watchConsole(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.some((re) => re.test(m.text()))) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  return errors
}

/** The section is mounted (its header is the layout's) and the first page of a run may wait for Vite's dependency pre-bundling. */
async function openSection(page: Page, path: string) {
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeVisible({ timeout: 45_000 })
}

/** Pick the demo persona in the top bar — the banner landmark; the Approvals tab mounts a second picker inline and both write the one store. */
async function pickPersona(page: Page, persona: 'desk' | 'head_procurement' | 'treasury' | 'cfo' | 'risk_committee', label: string) {
  await page.getByRole('banner').getByRole('combobox', { name: 'Demo persona' }).selectOption({ value: persona })
  await expect(page.getByText(/acting as/)).toContainText(`acting as ${label}`)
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

/** A view as the live API answers it, through the Vite proxy; without X-Persona the server reads the desk. */
async function liveJson<T>(page: Page, path: string): Promise<T> {
  const r = await page.request.get(path)
  expect(r.ok(), `${path} answered ${r.status()}`).toBe(true)
  return (await r.json()) as T
}

/** '903.7 kt' as src/design/format.ts fmtKt prints it (en-US grouping, one decimal). */
const kt = (tonnes: number) => `${(tonnes / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kt`

/** The USD/PHP tile of the overview (the innermost section under that heading). */
const fxTile = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'USD/PHP' }) }).last()

/** The drawer's first section: the figure in its own unit beside its chip. */
const headline = (dialog: Locator) => dialog.locator('section').first()

/** Every derivation body renders these three sections, whatever the figure. */
async function expectDerivationBody(dialog: Locator) {
  for (const section of ['Formula', 'Inputs', 'Sources']) await expect(dialog.getByRole('heading', { name: section })).toBeVisible()
}

test.describe('procurement', () => {
  test('the overview renders the cockpit with its modeled figures, the horizon band, the FX tile and the demo chip', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement')
    const cockpit = page.getByRole('table', { name: /Procurement cockpit/ })
    await expect(cockpit).toBeVisible()
    // the corn row: the twelve-month P50 the seed fixes, with the P10–P90 hint the server computes
    const overview = await liveJson<{ rows: { asset: string; requirement12m: Band }[] }>(page, '/api/procurement/views/overview')
    const corn = overview.rows.find((r) => r.asset === 'corn')?.requirement12m
    expect(corn, 'the overview serves a corn row').toBeTruthy()
    expect(corn!.p50).toBe(1_080_000)
    await expect(cockpit.getByText('1,080.0 kt', { exact: true })).toBeVisible()
    await expect(cockpit.getByText(`P10–P90 ${kt(corn!.p10)} – ${kt(corn!.p90)}`, { exact: true })).toBeVisible()
    // the band is the horizon-shaped forecast band, never the scale prior (contract §3.4c): strictly
    // inside the annual low–high the national-share panel shows
    const requirements = await liveJson<{ nationalShare: { line: string; scalePrior: { low: number; high: number } | null }[] }>(page, '/api/procurement/views/requirements?asset=corn')
    const prior = requirements.nationalShare.find((r) => r.line === 'corn')?.scalePrior
    expect(prior, 'the corn line carries a scale prior').toBeTruthy()
    expect(corn!.p10).toBeGreaterThan(prior!.low)
    expect(corn!.p90).toBeLessThan(prior!.high)
    await expect(page.getByText('Modeled').first()).toBeVisible()
    await expect(page.getByText('Demo book').first()).toBeVisible()
    // one FX tick on every surface: the BSP tick and the modeled budget rate (12M forward-strip average), which owns its derivation
    const fx = fxTile(page)
    await expect(fx).toBeVisible()
    await expect(fx.getByText('63.143', { exact: true })).toBeVisible()
    await expect(fx.getByRole('button', { name: FX_BUDGET })).toHaveAttribute('aria-haspopup', 'dialog')
    await expect(fx.getByText('Modeled', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Open alerts' })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('the requirements matrix renders for the commodity in focus with the national-share panel', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/requirements')
    await expect(page.getByRole('table', { name: /Monthly P50 requirement/ })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'B-MEG · Corn' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'Magnolia · Corn' })).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'All units' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'National share sanity' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Override log' })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('the book positions list the 21 seeded contracts, the 5 hedges (none hedge-accounted) and the 7 suppliers', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/book')
    await expect(page.getByRole('heading', { name: 'Physical contracts' })).toBeVisible()
    await expect(page.getByText(/^21 contracts · /)).toBeVisible()
    await expect(page.getByRole('table', { name: 'Physical contracts' }).getByRole('row')).toHaveCount(1 + 21)
    await expect(page.getByText('DEMO-CT-0001')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hedges' })).toBeVisible()
    await expect(page.getByText(/^5 legs · /)).toBeVisible()
    await expect(page.getByRole('table', { name: 'Hedges' }).getByRole('row')).toHaveCount(1 + 5)
    await expect(page.getByText('DEMO-HG-0005')).toBeVisible()
    // the header note plus one chip per leg: nothing is hedge-accounted (PFRS 9)
    await expect(page.getByText('Not hedge-accounted')).toHaveCount(1 + 5)
    await expect(page.getByRole('heading', { name: 'Suppliers' })).toBeVisible()
    await expect(page.getByText(/^7 suppliers · /)).toBeVisible()
    await expect(page.getByText('Demo book').first()).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('the coverage tab draws the ladder of the line in focus as a keyboard-reachable group', async ({ page }) => {
    await openSection(page, '/procurement/book/coverage')
    const ladder = page.getByRole('group', { name: /^Coverage ladder/ })
    await expect(ladder).toBeVisible()
    await expect(ladder.getByRole('button').first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'MTM and P&L attribution' })).toBeVisible()
  })

  test('the derivation drawer opens from a modeled figure, headlines the figure that was clicked and closes with Escape', async ({ page }) => {
    await openSection(page, '/procurement')
    const figure = fxTile(page).getByRole('button', { name: FX_BUDGET })
    await figure.click()
    const dialog = page.getByRole('dialog', { name: FX_DERIVATION })
    await expect(dialog).toBeVisible()
    // the headline is the clicked figure in its own unit, with its chip
    await expect(headline(dialog).getByText(`${FX_BUDGET} ₱/$`, { exact: true })).toBeVisible()
    await expect(headline(dialog).getByText('Modeled', { exact: true })).toBeVisible()
    await expectDerivationBody(dialog)
    // a rate derived from the strip takes no client figure: the sentence, never the form
    await expect(dialog.getByText(/^Derived figure — it follows from the inputs above/)).toBeVisible()
    await expect(dialog.getByRole('form', { name: 'Client figure override' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(figure).toBeFocused()
  })

  test('a requirement cell opens its own month: the drawer headlines the tonnage clicked and the desk may not enter a client figure', async ({ page }) => {
    await openSection(page, '/procurement/requirements')
    await page.getByRole('group', { name: 'Matrix unit' }).getByRole('button', { name: 'Tonnes' }).click()
    const table = page.getByRole('table', { name: /Monthly P50 requirement/ })
    // the first modeled month of the B-MEG corn row; its title is its band ('P10 68,614 t · P50 72,225 t · P90 75,836 t')
    const cell = table.getByRole('row', { name: /B-MEG · Corn/ }).getByRole('button').first()
    await expect(cell).toBeVisible()
    const band = (await cell.getAttribute('title')) ?? ''
    const p50 = /P50 ([\d,]+ t)/.exec(band)?.[1]
    expect(p50, `band of the first B-MEG corn cell: "${band}"`).toBeTruthy()
    await cell.click()
    const dialog = page.getByRole('dialog', { name: /^Yellow corn · B-MEG · \d{4}-\d{2}$/ })
    await expect(dialog).toBeVisible()
    await expect(headline(dialog).getByText(p50!, { exact: true })).toBeVisible()
    await expect(headline(dialog).getByText('Modeled', { exact: true })).toBeVisible()
    await expectDerivationBody(dialog)
    // the scale prior and the horizon band are separate sections (contract §3.4c)
    await expect(dialog.getByRole('heading', { name: 'Scale prior' })).toBeVisible()
    await expect(dialog.getByRole('heading', { name: /^Forecast band/ })).toBeVisible()
    // a stored requirement anchor takes a client figure, but not from the desk
    const form = dialog.getByRole('form', { name: 'Client figure override' })
    await expect(form.getByRole('spinbutton', { name: 'Client figure' })).toBeDisabled()
    await expect(form.getByText(/Only the CFO or the Head of Procurement may enter a client figure/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('the twelve-month figure of the cockpit never opens the derivation of another number', async ({ page }) => {
    await openSection(page, '/procurement')
    const figure = page.getByRole('table', { name: /Procurement cockpit/ }).getByText('1,080.0 kt', { exact: true }).first()
    await expect(figure).toBeVisible()
    // A sum of twelve months over two business units carries no anchor of its own (the Requirements
    // page's SumFigure rule) unless the server serves a genuine 12-month derivation: either way, no
    // drawer opened from it may headline one business unit's month.
    if (await figure.evaluate((el) => el.closest('button') != null)) {
      await figure.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const opened = await dialog.getByRole('heading', { level: 2 }).first().innerText()
      await expect(headline(dialog).getByText('1,080,000 t', { exact: true }), `the 12-month figure opened "${opened}"`).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } else {
      await expect(figure.locator('..').getByText('Modeled', { exact: true })).toBeVisible()
    }
  })

  test('the persona flow is enforced by the server: the desk cannot approve, the Head is refused above the limit, the CFO approves', async ({ page }) => {
    await openSection(page, '/procurement/book/approvals')
    await expect(page.getByText(/· 6 in total$/)).toBeVisible()
    const row = page.locator('tr', { hasText: CORN_ITEM })
    await pickPersona(page, 'desk', 'Desk (buyer)')
    await expect(row).toBeVisible()

    // A retried run (CI retries once, on the same database) finds the item already approved: the
    // maker and the Head have nothing left to do and only the final assertions apply.
    if (await row.getByText('submitted', { exact: true }).isVisible()) {
      // Desk: the maker may only withdraw its own item; nothing says Approve.
      await expect(row.getByRole('button', { name: 'Withdraw' })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0)
      const id = (await row.getByText(/^#\d+$/).innerText()).slice(1)

      // Head of Procurement: the server computes no Approve (the ₱320 M physical limit) and says why
      // beside Reject and Escalate; the API refuses the approval outright with the same sentence.
      await pickPersona(page, 'head_procurement', 'Head of Procurement')
      await expect(row).toContainText(/requires CFO/)
      await expect(row.getByRole('button', { name: 'Escalate' })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0)
      const refused = await page.request.post(`/api/procurement/approvals/${id}/approve`, { headers: { 'X-Persona': 'head_procurement' }, data: { reason: 'e2e: above the limit' } })
      expect(refused.status()).toBe(403)
      const body = (await refused.json()) as { error: string; requiredTier: string; message: string }
      expect(body.error).toBe('doa_exceeded')
      expect(body.requiredTier).toBe('cfo')
      expect(body.message).toMatch(/requires CFO/)
    }

    // CFO: approves with a reason; the queue and the audit trail refresh from the server.
    await pickPersona(page, 'cfo', 'CFO')
    const approve = row.getByRole('button', { name: 'Approve' })
    if (await approve.count()) {
      await approve.click()
      const form = page.getByRole('form', { name: /^Approve approval #\d+$/ })
      await form.getByLabel('Reason').fill('e2e: within the FY2027 plan')
      await form.getByRole('button', { name: 'Confirm' }).click()
      await expect(page.getByText(/Approve recorded for #\d+ as CFO/)).toBeVisible()
    }
    await expect(row.getByText('approved', { exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  })

  test('the audit trail verifies the hash chain', async ({ page }) => {
    await openSection(page, '/procurement/book/governance')
    await expect(page.getByText('Audit trail')).toBeVisible()
    await expect(page.getByText(/^Chain verified/)).toBeVisible()
    await expect(page.getByRole('listitem').first()).toBeVisible()
    await expect(page.getByText('Policy (read-only)')).toBeVisible()
  })

  test('the AI analyst shows its not-configured state on /procurement and never offers a paid read', async ({ page }) => {
    await openSection(page, '/procurement')
    await expect(page.getByText('AI analyst', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(/needs an OpenRouter API key/i).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Read this page/ })).toHaveCount(0)
  })

  test('/procurement renders without horizontal overflow @mobile', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement')
    await expect(page.getByRole('table', { name: /Procurement cockpit/ })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, 'horizontal overflow (px)').toBeLessThanOrEqual(1)
    expect(errors, 'console errors').toEqual([])
  })

  // The seeded e2e database holds no forecast run and no contract bars (neither seed writes
  // contract_bars, and the e2e API runs OFFLINE with no Python), so corn has no run: the server
  // answers its no-run state with its own reason — on an empty store 'needs 96 months of contract
  // history; 0 available', the count read off the live view rather than fixed here. Every assertion
  // is unconditional: the no-run shape of the view, the page's title for it, the server's sentence in
  // place of the fan (never a blank chart), the track record at 0 of 24, and a phone without overflow.
  test('/procurement/outlook shows the no-run state in place of the fan without horizontal overflow @mobile', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/outlook')
    const fan = page.locator('section', { has: page.getByRole('heading', { name: 'Twelve-month fan' }) }).last()
    await expect(fan).toBeVisible()
    const view = await liveJson<{ runId: number | null; emptyReason: string | null; fans: { usdT: unknown; landedPhpT: unknown }; scoredOrigins: number; requiredOrigins: number; trackRecordBuilding: boolean }>(page, '/api/procurement/views/outlook?asset=corn')
    expect(view.runId, 'the e2e database holds no backtest').toBeNull()
    expect(view.fans, 'the e2e database holds no live forecast').toEqual({ usdT: null, landedPhpT: null })
    expect(view.emptyReason, 'a line without a run carries the server reason').toBeTruthy()
    expect(view).toMatchObject({ scoredOrigins: 0, requiredOrigins: 24, trackRecordBuilding: true })
    await expect(fan.getByText('No price forecast for Corn yet', { exact: true })).toBeVisible()
    await expect(fan).toContainText(view.emptyReason ?? '')
    await expect(fan.getByRole('img')).toHaveCount(0)
    await expect(fan.getByRole('group', { name: 'Fan unit' })).toHaveCount(0)
    await expect(page.getByText('Track record building: 0 of 24 origins scored', { exact: true })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, 'horizontal overflow (px)').toBeLessThanOrEqual(1)
    expect(errors, 'console errors').toEqual([])
  })

  // Last: it appends a policy version to the throwaway database.
  test('Settings → Procurement policy: changing a limit asks for the admin PIN and saves a new version', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByRole('heading', { name: 'Procurement policy' })).toBeVisible({ timeout: 45_000 })
    const limit = page.getByLabel('Head of Procurement · Physical procurement authority (PHP)')
    await expect(limit).not.toHaveValue('')
    // Raise the stored limit by ₱10 M (a retried run starts from the saved value): still far below
    // the corn purchase (₱903.8 M), so the CFO routing above stands.
    const next = String(Number(await limit.inputValue()) + 10_000_000)
    await limit.fill(next)
    await page.getByRole('button', { name: 'Save policy' }).click()
    // A fresh browser context never carries the tab-scoped admin token, so the write 401s and the gate opens.
    await answerPin(page, PIN)
    await expect(page.getByText(/^Saved as policy v\d+$/)).toBeVisible()
    await expect(page.getByLabel('Head of Procurement · Physical procurement authority (PHP)')).toHaveValue(next)
  })
})
