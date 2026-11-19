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
// final assertions, and the policy edit comes last. Stage 9: e2e/run-strategy.ts runs the strategy
// once after the seed, so the Strategy tabs read stored runs, the Overview names the headline card and
// the desk sends a REAL recommendation to committee (after the persona flow, which counts 6 approvals;
// a retry sends the next card the server still offers). Stage 11: the derivative ladder's persona flow on
// the seed's draft USD/PHP forward (after the corn flow, so its count of 6 holds), the committee report
// (light without a saved theme, read-only cards, prints clean) and barley malt's empty states, each read
// off the live view in the same test.

// Offline mode answers some live-quote endpoints with errors on purpose; the
// browser logs those as failed resources. Anything else is a real failure.
const IGNORED = [/Failed to load resource/i, /Download the React DevTools/i]
const PIN = '2468'
const CORN_ITEM = /Corn 60,000 t/
/** The modeled budget USD/PHP rate (12-month forward-strip average) as the FX tile prints it: a figure that owns its derivation on every surface. */
const FX_BUDGET = '63.65'
const FX_DERIVATION = 'Budget USD/PHP (12-month forward-strip average)'

type Band = { p10: number; p50: number; p90: number }

/** The fields of GET /views/strategy (shared/procurement-views.ts StrategyView) the Strategy specs read. */
type StrategyLive = {
  runId: number | null
  calendar: { components: { gated: boolean }[] }
  recommendations: { id: number; sizeT: number; allowedActions: string[] }[]
  coverageGap: unknown[]
  seasonal: unknown
  landed: { totalPhpT: number; legs: { phpT: number }[]; byOrigin: unknown[] } | null
  backtest: unknown
  cfar: unknown
}

/** The seed books this USD/PHP forward ($10 M, May-2027) as a draft without an approval: the derivative ladder's item for the hedge flow. */
const FX_HEDGE = 'DEMO-HG-0004'

/** An approval as GET /approvals/:id answers it for one persona (server/procurement/views.ts approvalRow): the allowed actions and every refusal sentence. */
type ApprovalLive = {
  id: number
  title: string
  subjectType: string
  subjectId: string
  state: string
  ladder: string
  requiredTier: string
  decidedBy: string | null
  allowedActions: string[]
  blocked: Partial<Record<string, string>>
  blockedReason: string | null
  subject?: { id: string; status: string } | null
}

/** The fields of GET /views/report (shared/procurement-views.ts CommitteeReportView) the report spec reads. */
type ReportLive = {
  preparedBy: string
  sixNumbers: { requirement12mT: { value: number | null; derivationId: string | null }; ppvYtdPhp: number | null }
  decisions: { id: number; allowedActions: string[]; blockedReason: string | null }[]
  ladders: { commodity: string; cells: unknown[] }[]
  ppvBridge: { legs: unknown[]; totalPhp: number }
  derivations: { id: string; inputs: unknown[] }[]
}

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

/** An approval as the API answers it for the persona in the X-Persona header. */
async function approvalAs(page: Page, id: number, persona: string): Promise<ApprovalLive> {
  const r = await page.request.get(`/api/procurement/approvals/${id}`, { headers: { 'X-Persona': persona } })
  expect(r.ok(), `approval #${id} as ${persona} answered ${r.status()}`).toBe(true)
  return (await r.json()) as ApprovalLive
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
  // The e2e API runs OFFLINE, so every live quote the top bar and the ticker poll answers 500, retried twice by the query
  // client: several hundred failing requests a minute that, with the Stage 9 pages, push the suite past the API's
  // 600-a-minute limiter (server/middleware/rate-limiter.ts) and turn a later page into a 429. The browser answers them
  // itself with the API's own offline response, so they never reach the limiter; nothing in this spec reads a quote.
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/quotes/**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to fetch quote' }) }))
  })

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

  test('the book positions list the 21 seeded contracts, the 9 hedges (none hedge-accounted) and the 7 suppliers', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/book')
    await expect(page.getByRole('heading', { name: 'Physical contracts' })).toBeVisible()
    await expect(page.getByText(/^21 contracts · /)).toBeVisible()
    await expect(page.getByRole('table', { name: 'Physical contracts' }).getByRole('row')).toHaveCount(1 + 21)
    await expect(page.getByText('DEMO-CT-0001')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hedges' })).toBeVisible()
    // five, plus the options program's demo (Stage 8): the collar's two legs, the Jul call, the Dec call near expiry
    await expect(page.getByText(/^9 legs · /)).toBeVisible()
    await expect(page.getByRole('table', { name: 'Hedges' }).getByRole('row')).toHaveCount(1 + 9)
    await expect(page.getByText('DEMO-HG-0005')).toBeVisible()
    await expect(page.getByText('DEMO-HG-0009')).toBeVisible()
    // the header note plus one chip per leg: nothing is hedge-accounted (PFRS 9)
    await expect(page.getByText('Not hedge-accounted')).toHaveCount(1 + 9)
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
    await expect(page.getByText(/· 8 in total$/)).toBeVisible() // six, plus the two option approvals of the options program (Stage 8)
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

  // Stage 11: the derivative ladder (shared/procurement.ts TRANSITIONS and DEFAULT_DOA). Treasury approves, and Treasury, the CFO or the Risk Committee executes (never the approver)
  // derivatives and FX within ₱320 M, the Head of Procurement holds no derivative authority and only the desk submits; the
  // forward's notional sits above Treasury's limit, so the CFO decides and Treasury executes. Every sentence asserted is the
  // server's for the persona, read off GET /approvals/:id in the same test. After the corn flow, so its count of 6 holds.
  test('the persona flow on a hedge: the Head holds no derivative authority, Treasury is refused above its limit, the CFO approves and only Treasury executes', async ({ page }) => {
    const errors = watchConsole(page)
    // The Book has no submit button for a draft subject: the desk (the API's default persona) submits the forward. A retried
    // run (CI retries once, on the same database) finds the approval it opened and carries on from its state.
    const queue = await liveJson<{ rows: ApprovalLive[] }>(page, '/api/procurement/approvals')
    let approval = queue.rows.filter((a) => a.subjectType === 'hedge' && a.subjectId === FX_HEDGE).at(-1)
    if (!approval) {
      const submitted = await page.request.post('/api/procurement/approvals', { data: { subjectType: 'hedge', subjectId: FX_HEDGE, note: 'e2e: USD/PHP cover for the May-2027 cargoes' } })
      expect(submitted.status()).toBe(201)
      approval = (await submitted.json()) as ApprovalLive
    }
    expect(approval).toMatchObject({ subjectType: 'hedge', subjectId: FX_HEDGE, ladder: 'derivative', requiredTier: 'cfo' })
    const id = approval.id
    await openSection(page, '/procurement/book/approvals')
    const row = page.getByRole('row').filter({ has: page.getByText(`#${id}`, { exact: true }) })

    if (approval.state === 'submitted') {
      // Head of Procurement (the Procurement Director): off the derivative chain — no decision, only Advise (options program
      // Stage 3), the row saying so, and the API refuses the approval.
      await pickPersona(page, 'head_procurement', 'Head of Procurement')
      const head = await approvalAs(page, id, 'head_procurement')
      expect(head.allowedActions).toEqual([])
      expect(head.blockedReason, 'the Head reads why it cannot act').toBeTruthy()
      await expect(row).toContainText('Advice asked: no derivative authority')
      await expect(row.getByRole('button', { name: 'Advise' })).toBeVisible()
      await expect(row.getByRole('button', { name: /^(Approve|Reject|Escalate|Execute)$/ })).toHaveCount(0)
      const headRefused = await page.request.post(`/api/procurement/approvals/${id}/approve`, { headers: { 'X-Persona': 'head_procurement' }, data: { reason: 'e2e: no derivative authority' } })
      expect(headRefused.status()).toBe(403)
      expect(await headRefused.json()).toMatchObject({ error: 'persona_not_allowed', ladder: 'derivative', message: head.blocked.approve })

      // Treasury: on the derivative chain, but the forward is above its limit — Reject and Escalate only, with the refusal beside them.
      await pickPersona(page, 'treasury', 'Treasury')
      const treasury = await approvalAs(page, id, 'treasury')
      expect(treasury.allowedActions).toEqual(['reject', 'escalate'])
      expect(treasury.blocked.approve).toMatch(/^Exceeds the Treasury derivative limit of .* — requires CFO$/)
      await expect(row.getByRole('button', { name: 'Reject' })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Escalate' })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0)
      await expect(row).toContainText(treasury.blocked.approve!)
      const refused = await page.request.post(`/api/procurement/approvals/${id}/approve`, { headers: { 'X-Persona': 'treasury' }, data: { reason: 'e2e: above the treasury limit' } })
      expect(refused.status()).toBe(403)
      expect(await refused.json()).toMatchObject({ error: 'doa_exceeded', requiredTier: 'cfo', ladder: 'derivative', message: treasury.blocked.approve })

      // CFO: approves with a reason; the queue refreshes from the server.
      await pickPersona(page, 'cfo', 'CFO')
      await row.getByRole('button', { name: 'Approve' }).click()
      const form = page.getByRole('form', { name: `Approve approval #${id}` })
      await form.getByLabel('Reason').fill('e2e: within the CFO derivative limit')
      await form.getByRole('button', { name: 'Confirm' }).click()
      await expect(page.getByText(new RegExp(`^Approve recorded for #${id} as CFO`))).toBeVisible()
      approval = { ...approval, state: 'approved' }
    }

    if (approval.state === 'approved') {
      // The desk executes physical purchases only: no Execute on a hedge, and the API refuses it.
      await pickPersona(page, 'desk', 'Desk (buyer)')
      await expect(row.getByText('approved', { exact: true })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Execute' })).toHaveCount(0)
      const desk = await approvalAs(page, id, 'desk')
      const deskRefused = await page.request.post(`/api/procurement/approvals/${id}/execute`, { data: { reason: 'e2e: the desk executes physical purchases only' } })
      expect(deskRefused.status()).toBe(403)
      expect(await deskRefused.json()).toMatchObject({ error: 'persona_not_allowed', ladder: 'derivative', message: desk.blocked.execute })
      // Four-eyes on execution: the CFO approved, so the CFO cannot execute it.
      const cfoRefused = await page.request.post(`/api/procurement/approvals/${id}/execute`, { headers: { 'X-Persona': 'cfo' }, data: { reason: 'e2e: the approver never executes' } })
      expect(cfoRefused.status()).toBe(403)
      expect(await cfoRefused.json()).toMatchObject({ error: 'approver_cannot_execute' })

      // Treasury executes through group treasury.
      await pickPersona(page, 'treasury', 'Treasury')
      await row.getByRole('button', { name: 'Execute' }).click()
      const form = page.getByRole('form', { name: `Execute approval #${id}` })
      await form.getByLabel('Reason').fill('e2e: executed through SMC treasury')
      await form.getByRole('button', { name: 'Confirm' }).click()
      await expect(page.getByText(new RegExp(`^Execute recorded for #${id} as Treasury`))).toBeVisible()
      // Executed is terminal, but the row the persona just acted on stays in view under Open (the tab's default) with its
      // new state until the filter changes: executed, no longer open, no button, and the chain said to have ended.
      await expect(row.getByText('executed', { exact: true })).toBeVisible()
      await expect(row.getByText('no longer open', { exact: true })).toBeVisible()
      await expect(row.getByText('No further action: executed', { exact: true })).toBeVisible()
      await expect(row.locator('button')).toHaveCount(0)
    }

    // Under All the item reads executed, decided by the CFO, with no button; the forward itself is now open.
    const states = page.getByRole('group', { name: 'Approval state' })
    await states.getByRole('button', { name: 'All', exact: true }).click()
    await expect(row.getByText('executed', { exact: true })).toBeVisible()
    await expect(row.locator('button')).toHaveCount(0)
    expect(await approvalAs(page, id, 'treasury')).toMatchObject({ state: 'executed', decidedBy: 'cfo', allowedActions: [], subject: { id: FX_HEDGE, status: 'open' } })
    // The filter changed, so the executed item is no longer kept: back under Open it is gone.
    await states.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(row).toHaveCount(0)
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  // ── Stage 9: the Strategy page over the run e2e/run-strategy.ts stored after the seed ──────────────
  // The e2e store holds no contract bars, so every weighted signal is gated and the cards rest on the
  // coverage gap, priced off the dated snapshots. Every figure asserted is read off the live view in the
  // same test (the run's ids and tonnes depend on the day the suite runs).

  test('the Strategy page, Windows & actions: the stored run, the calendar with its gated signals, the cards, the coverage gap and the seasonal panel', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/strategy')
    const view = await liveJson<StrategyLive>(page, '/api/procurement/views/strategy?asset=corn')
    expect(view.runId, 'e2e/run-strategy.ts stored a corn run').not.toBeNull()
    await expect(page.getByText(`run #${view.runId}`, { exact: true })).toBeVisible()
    await expect(page.getByText('No strategy run yet', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Purchase windows — next 12 months' })).toBeVisible()
    const calendar = page.getByRole('table', { name: /^Purchase-window scores by signal and month/ })
    await expect(calendar).toBeVisible()
    await expect(calendar.getByText('gated', { exact: true })).toHaveCount(view.calendar.components.filter((c) => c.gated).length)
    await expect(page.getByRole('heading', { name: 'Recommended actions' })).toBeVisible()
    // Every card with tonnes stays on screen under its own anchor; the months with nothing to do fold.
    const shown = view.recommendations.filter((r) => r.sizeT > 0)
    expect(shown.length, 'the run proposes tonnes for corn').toBeGreaterThan(0)
    for (const r of shown) await expect(page.locator(`#rec-${r.id}`)).toBeVisible()
    await expect(page.getByRole('table', { name: 'Coverage gap per month, Yellow corn' }).getByRole('row')).toHaveCount(1 + view.coverageGap.length)
    await expect(page.getByRole('heading', { name: 'Seasonal pattern' })).toBeVisible()
    if (view.seasonal == null) await expect(page.getByText(/^No seasonal envelope for Yellow corn: /)).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('the Strategy page, Landed cost and Evidence: the waterfall at the selected FX with its FX vs budget leg and the origins; the decision backtest state and the cost at risk', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/strategy/landed-cost')
    const view = await liveJson<StrategyLive>(page, '/api/procurement/views/strategy?asset=corn')
    expect(view.landed, 'the e2e snapshots land corn at its budget origin').not.toBeNull()
    await expect(page.getByRole('heading', { name: 'Landed cost build-up — CFR Manila to mill' })).toBeVisible()
    await expect(page.getByLabel(/^Landed cost build-up for Yellow corn from United States at the spot rate: /)).toBeVisible()
    await expect(page.getByText(/^FX vs budget: /).first()).toBeVisible()
    // The legs the server serves sum to the total at the selected rate (decision 13).
    const sum = view.landed!.legs.reduce((s, l) => s + l.phpT, 0)
    expect(Math.abs(sum - view.landed!.totalPhpT)).toBeLessThan(1e-6)
    await expect(page.getByRole('table', { name: 'Landed cost by origin, Yellow corn' }).getByRole('row')).toHaveCount(1 + view.landed!.byOrigin.length)
    // The budget rate: the FX leg falls to zero and the chart is redrawn at it.
    await page.getByRole('group', { name: 'FX rate' }).getByRole('button', { name: 'Budget' }).click()
    await expect(page.getByLabel(/^Landed cost build-up for Yellow corn from United States at the budget rate: /)).toBeVisible()
    // The leg owns the budget rate's derivation: it opens the drawer on that figure.
    await page.getByRole('button', { name: /^FX vs budget: .* — show derivation$/ }).click()
    const dialog = page.getByRole('dialog', { name: FX_DERIVATION })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Substitution monitor — feed wheat vs corn' })).toBeVisible()

    await openSection(page, '/procurement/strategy/evidence')
    await expect(page.getByRole('heading', { name: 'Decision backtest — strategies on identical demand' })).toBeVisible()
    if (view.backtest == null) await expect(page.getByText('No decision backtest of Yellow corn yet', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: /^Cost at risk — \d+ months, before and after the proposed actions$/ })).toBeVisible()
    if (view.cfar != null) await expect(page.getByLabel('Cost at risk before and after')).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('the Overview’s next action names the recommendation the run headlines and opens it on the Strategy page; a run that proposes nothing reads inside policy', async ({ page }) => {
    await openSection(page, '/procurement')
    const overview = await liveJson<{ rows: { asset: string; nextAction: { text: string; recommendationId: number | null } | null }[] }>(page, '/api/procurement/views/overview')
    const corn = overview.rows.find((r) => r.asset === 'corn')?.nextAction
    expect(corn?.recommendationId, 'the corn run headlines a recommendation').toBeTruthy()
    const cockpit = page.getByRole('table', { name: /Procurement cockpit/ })
    for (const r of overview.rows.filter((x) => x.nextAction != null && x.nextAction.recommendationId == null)) {
      expect(r.nextAction!.text).toMatch(/^Inside policy: no purchase proposed \(strategy run of \d{4}-\d{2}-\d{2}\)$/)
      await expect(cockpit.getByText(r.nextAction!.text, { exact: true })).toBeVisible()
    }
    const open = cockpit.getByRole('link', { name: `Open ${corn!.text}` })
    await expect(open).toHaveAttribute('href', `/procurement/strategy#rec-${corn!.recommendationId}`)
    await open.click()
    await expect(page).toHaveURL(new RegExp(`/procurement/strategy#rec-${corn!.recommendationId}$`))
    await expect(page.locator(`#rec-${corn!.recommendationId}`)).toBeVisible()
  })

  test('the desk sends a recommendation to committee: one approval in Book › Approvals, the card follows it, a second submit is refused', async ({ page }) => {
    const errors = watchConsole(page)
    // A fresh browser context acts as the desk (the persona store's default), as the API does without X-Persona.
    await openSection(page, '/procurement/strategy')
    const view = await liveJson<StrategyLive>(page, '/api/procurement/views/strategy?asset=corn')
    // The server offers Send to committee only on a card its seam can draft today — priced off the covering contract's
    // dated snapshot on this store. A retried run finds the card it sent linked (no submit) and takes the next one.
    const pick = view.recommendations.find((r) => r.allowedActions.includes('submit'))
    expect(pick, 'a corn card the desk may submit').toBeTruthy()
    const card = page.locator(`#rec-${pick!.id}`)
    await card.getByRole('button', { name: 'Send to committee' }).click()
    const form = page.getByRole('form', { name: `Send to committee: recommendation ${pick!.id}` })
    await form.getByLabel('Note').fill('e2e: per the committee')
    await form.getByRole('button', { name: 'Confirm' }).click()
    const done = card.getByRole('status')
    await expect(done).toContainText(/^Send to committee: approval #\d+ \(.+\) — submitted, requires /)
    const approvalId = Number(/approval #(\d+)/.exec((await done.innerText()) ?? '')?.[1])
    expect(approvalId).toBeGreaterThan(0)
    // The card now follows its approval: the maker may withdraw it, nobody may send it again.
    await expect(card.getByRole('button', { name: 'Send to committee' })).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Withdraw' })).toBeVisible()
    const again = await page.request.post('/api/procurement/approvals/from-recommendation', { data: { recommendationId: pick!.id, note: null } })
    expect(again.status()).toBe(409)
    expect(((await again.json()) as { error: string }).error).toBe('already_linked')
    const approval = await liveJson<{ id: number; title: string; state: string; evidence: { recommendationId?: number } }>(page, `/api/procurement/approvals/${approvalId}`)
    expect(approval).toMatchObject({ id: approvalId, state: 'submitted', evidence: { recommendationId: pick!.id } })
    const decisions = await liveJson<{ rows: { approvalId: number | null; kind: string }[] }>(page, '/api/procurement/decisions?commodity=corn')
    expect(decisions.rows.filter((d) => d.approvalId === approvalId)).toEqual([expect.objectContaining({ kind: 'recommendation' })])

    await openSection(page, '/procurement/book/approvals')
    const queue = await liveJson<{ rows: unknown[] }>(page, '/api/procurement/approvals')
    await expect(page.getByText(new RegExp(`· ${queue.rows.length} in total$`))).toBeVisible()
    const row = page.getByRole('row').filter({ has: page.getByText(`#${approvalId}`, { exact: true }) })
    await expect(row).toBeVisible()
    await expect(row).toContainText(approval.title)
    await expect(row.getByText('submitted', { exact: true })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  test('/procurement/strategy renders its four tabs without horizontal overflow @mobile', async ({ page }) => {
    const errors = watchConsole(page)
    const tabs: [string, string][] = [
      ['/procurement/strategy', 'Recommended actions'],
      ['/procurement/strategy/plan', 'Month by month'],
      ['/procurement/strategy/landed-cost', 'Landed cost by origin'],
      ['/procurement/strategy/evidence', 'Decision backtest — strategies on identical demand'],
    ]
    for (const [path, heading] of tabs) {
      await openSection(page, path)
      await expect(page.getByRole('heading', { name: heading })).toBeVisible()
      await page.waitForLoadState('networkidle').catch(() => {})
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, `horizontal overflow on ${path} (px)`).toBeLessThanOrEqual(1)
    }
    expect(errors, 'console errors').toEqual([])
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

  // Stage 10: the advisory AI window check under a strategy card. The e2e API blanks the OpenRouter key, so the
  // card says so and offers no paid check, and the API answers not configured to the lookup and to the click alike.
  test('the AI window check on a strategy card shows its not-configured state and never offers a paid check', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/strategy')
    await expect(page.getByRole('heading', { name: 'Recommended actions' })).toBeVisible()
    const view = await liveJson<StrategyLive>(page, '/api/procurement/views/strategy?asset=corn')
    expect(view.recommendations.length, 'e2e/run-strategy.ts stored corn cards').toBeGreaterThan(0)
    // The featured card's check (a later month's row looks its check up only once opened).
    const check = page.getByRole('region', { name: /^AI window check, recommendation \d+$/ }).first()
    await expect(check).toBeVisible()
    await expect(check).toContainText('AI not configured: add an OpenRouter key in Settings → API keys')
    await expect(check.getByRole('link', { name: 'Settings → API keys' })).toHaveAttribute('href', '/settings')
    await expect(page.getByRole('button', { name: /Is this window aligned/ })).toHaveCount(0)
    await expect(check.getByRole('button')).toHaveCount(0)
    const id = view.recommendations[0].id
    const url = `/api/procurement/strategy/recommendations/${id}/window-check`
    for (const r of [await page.request.get(url), await page.request.post(url, { data: {} })]) {
      expect(r.status()).toBe(200)
      expect(await r.json()).toMatchObject({ status: 'not_configured', missing: ['OPENROUTER_API_KEY'] })
    }
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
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

  // Stage 11: the committee report (/procurement/report, outside the layout). It shows the light theme while it is open and
  // never writes the saved choice; the decisions are the stored cards, read-only (no action button, no window check); a
  // figure carries its chip, never the derivation drawer; and the printed page holds no control and no AI section when no
  // fresh reading is stored (the e2e API blanks the OpenRouter key, so the panel is in its not-configured state).
  test('the committee report: light without a saved theme, the six numbers, read-only cards, ladders, the PPV empty state, and it prints clean', async ({ page }) => {
    const errors = watchConsole(page)
    // Record every write of the saved theme (index.html reads gid.theme before paint): the report must never persist one.
    await page.addInitScript(() => {
      const w = window as unknown as { __themeWrites: string[] }
      w.__themeWrites = []
      const setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'gid.theme') w.__themeWrites.push(value)
        return setItem.call(this, key, value)
      }
    })
    const themeWrites = () => page.evaluate(() => (window as unknown as { __themeWrites: string[] }).__themeWrites)
    const savedTheme = () => page.evaluate(() => localStorage.getItem('gid.theme'))
    await page.goto('/procurement/report')
    await expect(page.getByRole('heading', { level: 1, name: 'Procurement committee report' })).toBeVisible({ timeout: 45_000 })
    // A direct load paints the Suspense skeleton in the saved theme (dark by default); the page holds light once mounted.
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
    expect(await themeWrites()).toEqual([])
    expect(await savedTheme()).toBeNull()
    // The TopBar's theme switch stands down while the report holds the theme (asserted on screen: the bar is no-print).
    const themeSwitch = page.getByRole('banner').getByRole('button', { name: 'Switch to dark theme' })
    await expect(themeSwitch).toBeDisabled()
    await expect(themeSwitch).toHaveAttribute('title', 'The committee report is shown in the light theme for print; the theme switch returns when you leave it')

    const view = await liveJson<ReportLive>(page, '/api/procurement/views/report')
    await expect(page.getByText(/^Prepared by Desk \(buyer\) — demo persona, not authenticated$/)).toBeVisible()
    expect(view.preparedBy).toBe('desk')
    await expect(page.getByText('Demo book', { exact: true }).first()).toBeVisible()

    // The six numbers: the grid is the section's first list (a label repeats in the notes under it); the 12-month P50 the
    // view serves, with its Modeled chip; no figure on the report opens the derivation drawer (FigureChip only).
    const grid = page.getByRole('region', { name: 'Six numbers' }).locator('dl').first()
    for (const label of ['12-month requirement', 'Price-protected', 'Landed cost vs budget', 'PPV year to date', 'Cost at risk (CFaR95)', 'Forecast skill vs futures']) {
      await expect(grid.getByText(label, { exact: true })).toBeVisible()
    }
    expect(view.sixNumbers.requirement12mT.value, 'the group requirement is served').not.toBeNull()
    await expect(grid.getByText(kt(view.sixNumbers.requirement12mT.value!), { exact: true })).toBeVisible()
    await expect(grid.getByText('Modeled', { exact: true }).first()).toBeVisible()
    await expect(page.locator('main [aria-haspopup="dialog"]')).toHaveCount(0)

    // The decisions: up to three stored cards, served read-only to every persona; the page mounts them with no action button,
    // no "Discuss" control and no AI window check (the only paid control on the page is the AI panel's own Read).
    const decisions = page.getByRole('region', { name: 'Decisions for the committee' })
    expect(view.decisions).toHaveLength(3)
    for (const d of view.decisions) expect(d, `card #${d.id}`).toMatchObject({ allowedActions: [], blockedReason: null })
    const cards = decisions.locator('article[aria-label]')
    await expect(cards).toHaveCount(view.decisions.length)
    await expect(decisions.locator('button')).toHaveCount(0)
    await expect(decisions.getByRole('link', { name: 'Open on the Strategy page' })).toHaveCount(view.decisions.length)
    await expect(page.getByRole('region', { name: /^AI window check/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Is this window aligned/ })).toHaveCount(0)

    // One coverage ladder per line with a requirement in the window, twelve delivery months each, drawn as a labelled image.
    expect(view.ladders.length).toBeGreaterThan(0)
    for (const l of view.ladders) expect(l.cells, `${l.commodity} ladder`).toHaveLength(12)
    await expect(page.getByRole('region', { name: 'Coverage against policy' }).getByRole('img', { name: /^Coverage ladder, 12 months / })).toHaveCount(view.ladders.length)

    // No contract delivered this fiscal year: no bridge, the view's own sentence in its place.
    expect(view.sixNumbers.ppvYtdPhp).toBeNull()
    expect(view.ppvBridge).toEqual({ legs: [], totalPhp: 0 })
    const ppv = page.getByRole('region', { name: 'Purchase-price variance, year to date' })
    await expect(ppv.getByText(/^No contract delivered in FY\d{4} up to \d{4}-\d{2} — the PPV bridge starts with the first delivery\.$/)).toBeVisible()
    await expect(ppv.locator('[role="img"]')).toHaveCount(0)

    // The appendix: the group requirement's derivation, its inputs a collapsed list on screen.
    const group = view.derivations.find((d) => d.id === view.sixNumbers.requirement12mT.derivationId)
    expect(group, 'the group derivation is served with the report').toBeTruthy()
    const inputs = `${group!.inputs.length} inputs`
    const sources = page.getByRole('region', { name: 'Sources and methodology' })
    await expect(sources.getByText(inputs, { exact: true })).toBeVisible()
    await expect(sources.locator('details[open]')).toHaveCount(0)

    // The AI panel on screen: its not-configured state, with no paid read offered.
    const analyst = page.getByRole('heading', { name: 'What the data says' })
    await expect(analyst).toBeVisible()
    await expect(page.getByText(/needs an OpenRouter API key/i).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Read this page/ })).toHaveCount(0)

    // Printed: no control is left, the AI panel is gone (no fresh reading is stored), the cards, ladders and the PPV sentence
    // stay, and each derivation prints the count of its inputs instead of the list.
    await page.emulateMedia({ media: 'print' })
    await expect(page.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Open on the Strategy page' })).toHaveCount(0)
    await expect(analyst).toBeHidden()
    await expect(page.getByText(/needs an OpenRouter API key/i).first()).toBeHidden()
    await expect(cards.first()).toBeVisible()
    await expect(page.getByRole('img', { name: /^Coverage ladder, 12 months / })).toHaveCount(view.ladders.length)
    await expect(ppv.getByText(/^No contract delivered in FY\d{4} up to \d{4}-\d{2}/)).toBeVisible()
    await expect(sources.getByText(inputs, { exact: true })).toBeHidden()
    await expect(sources.getByText(`${inputs}, each with its source, in the app under this figure.`, { exact: true })).toBeVisible()
    // The paper is A4 whatever the print dialog starts on: the article is the named page `committee`, which the compiled
    // stylesheet sizes A4 (src/styles/index.css @page committee; vitest never compiles CSS, so it is read here); the
    // forecast scorecard prints whole, its heading never at a sheet's foot without a row.
    const paper = await page.evaluate(() => {
      const rules: string[] = []
      const walk = (list: CSSRuleList) => {
        for (const r of Array.from(list)) {
          if (r instanceof CSSPageRule) rules.push(`${r.selectorText}|${r.style.getPropertyValue('size')}|${r.style.getPropertyValue('margin')}`)
          else if ('cssRules' in r) walk((r as CSSGroupingRule).cssRules)
        }
      }
      for (const s of Array.from(document.styleSheets)) {
        try {
          walk(s.cssRules)
        } catch {
          // a stylesheet from another origin cannot be read; the app's own sheet can
        }
      }
      const article = document.querySelector('h1')?.closest('article')
      return { page: article ? getComputedStyle(article).getPropertyValue('page') : null, rules }
    })
    expect(paper.page).toBe('committee')
    expect(paper.rules).toContain('committee|a4|14mm')
    await expect(page.getByRole('region', { name: 'Forecast scorecard' })).toHaveCSS('break-inside', 'avoid')
    await page.emulateMedia({ media: 'screen' })

    // Leaving the report shows the saved theme again (dark, the default) and the switch returns; still nothing written.
    await page.getByRole('link', { name: '← Procurement' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeVisible()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.getByRole('banner').getByRole('button', { name: 'Switch to light theme' })).toBeEnabled()
    expect(await themeWrites()).toEqual([])
    expect(await savedTheme()).toBeNull()
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(errors, 'console errors').toEqual([])
  })

  // Stage 11: barley lists no future (malt is priced by supplier contract), so every asset-scoped page states what it cannot
  // build instead of drawing an empty chart. The server's sentences are read off the live views; the page's own are its fixed
  // texts (outlook-helpers noForecastText, the Strategy page's empty states).
  test('barley malt in focus: no fan, no forecast to score, no landed cost, no decision backtest, no draftable card and no driver series — each said', async ({ page }) => {
    const errors = watchConsole(page)
    await openSection(page, '/procurement/outlook')
    await page.getByRole('group', { name: 'Commodity in focus' }).getByRole('button', { name: 'Barley', exact: true }).click()
    const outlook = await liveJson<{ line: string; runId: number | null; emptyReason: string | null; fans: { usdT: unknown; landedPhpT: unknown }; scoredOrigins: number; fva: unknown[]; leaderboard: unknown[] }>(page, '/api/procurement/views/outlook?asset=barley')
    expect(outlook).toMatchObject({ line: 'malt', runId: null, fans: { usdT: null, landedPhpT: null }, scoredOrigins: 0, fva: [], leaderboard: [] })
    expect(outlook.emptyReason, 'the server says why malt has no fan').toBeTruthy()
    const noForecast = 'No forecast is run for Barley malt: Barley lists no future, so there is no promotion gate and no track record to score (a cost build-up prices the line).'
    const fan = page.locator('section', { has: page.getByRole('heading', { name: 'Twelve-month fan' }) }).last()
    await expect(fan.getByText('No price fan for Barley malt', { exact: true })).toBeVisible()
    await expect(fan.getByText(outlook.emptyReason!, { exact: true })).toBeVisible()
    await expect(fan.locator('[role="img"]')).toHaveCount(0)
    await expect(page.getByText('No forecast to score', { exact: true })).toBeVisible()
    await expect(page.getByText(noForecast, { exact: true })).toBeVisible()
    await expect(page.getByText(/^Track record building/)).toHaveCount(0)

    await openSection(page, '/procurement/outlook/scorecard')
    await expect(page.getByText('No skill scored yet', { exact: true })).toBeVisible()
    await expect(page.getByText(noForecast, { exact: true })).toBeVisible()
    await expect(page.getByText('No price fan for Barley malt', { exact: true })).toBeVisible()
    // No chart is drawn (a chart is an svg with role img and its label; the icons carry no role).
    await expect(page.locator('main [role="img"]')).toHaveCount(0)

    // Strategy: the run is stored, but no card can be drafted (no reference settle) and every signal is gated with its reason.
    await openSection(page, '/procurement/strategy')
    const strategy = await liveJson<{ line: string; runId: number | null; landed: unknown; backtest: unknown; cfar: unknown; seasonal: unknown; calendar: { components: { key: string; gated: boolean; gateReason: string | null }[] }; recommendations: { id: number; sizeT: number; allowedActions: string[]; blockedReason: string | null }[] }>(page, '/api/procurement/views/strategy?asset=barley')
    expect(strategy).toMatchObject({ line: 'malt', landed: null, backtest: null, cfar: null, seasonal: null })
    expect(strategy.runId, 'e2e/run-strategy.ts stored a malt run').not.toBeNull()
    await expect(page.getByText(`run #${strategy.runId}`, { exact: true })).toBeVisible()
    expect(strategy.calendar.components.length).toBeGreaterThan(0)
    expect(strategy.calendar.components.every((c) => c.gated)).toBe(true)
    const sized = strategy.recommendations.filter((r) => r.sizeT > 0)
    expect(sized.length, 'the malt run sizes layers').toBeGreaterThan(0)
    for (const r of strategy.recommendations) expect(r.allowedActions, `card #${r.id}`).not.toContain('submit')
    await expect(page.getByRole('button', { name: 'Send to committee' })).toHaveCount(0)
    const unpriced = sized[0].blockedReason
    expect(unpriced).toMatch(/^Barley malt has no listed future: no reference settle to price a draft/)
    await expect(page.getByText(unpriced!, { exact: true }).first()).toBeVisible()
    const seasonalReason = strategy.calendar.components.find((c) => c.key === 'seasonal')?.gateReason
    expect(seasonalReason, 'the seasonal signal says why it is gated').toBeTruthy()
    await expect(page.getByText(`No seasonal envelope for Barley malt: ${seasonalReason}`, { exact: true })).toBeVisible()

    await openSection(page, '/procurement/strategy/landed-cost')
    await expect(page.getByText('No landed cost for Barley malt', { exact: true })).toBeVisible()
    await expect(page.getByText('The line has no reference price to land: no waterfall and no origin comparison are built for it.', { exact: true })).toBeVisible()
    await expect(page.locator('main [role="img"]')).toHaveCount(0)

    await openSection(page, '/procurement/strategy/evidence')
    await expect(page.getByText('Barley malt: no decision backtest', { exact: true })).toBeVisible()
    await expect(page.getByText('No decision backtest: cash-only / regulated line (malt: no listed future, priced by supplier contract)', { exact: true })).toBeVisible()
    await expect(page.getByText('No cost at risk served', { exact: true })).toBeVisible()
    await expect(page.getByText('The run serves no cost-at-risk block for Barley malt.', { exact: true })).toBeVisible()

    // Requirements › Drivers: no free series is mapped to malt, and the server says why.
    await openSection(page, '/procurement/requirements/drivers')
    const requirements = await liveJson<{ lines: string[]; drivers: unknown[]; driverNotes: string[] }>(page, '/api/procurement/views/requirements?asset=barley')
    expect(requirements).toMatchObject({ lines: ['malt'], drivers: [] })
    expect(requirements.driverNotes.length).toBeGreaterThan(0)
    await expect(page.getByText('No free driver series for Barley', { exact: true })).toBeVisible()
    for (const note of requirements.driverNotes) await expect(page.getByText(note, { exact: true })).toBeVisible()
    await page.waitForLoadState('networkidle').catch(() => {})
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
