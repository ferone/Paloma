// The Stage 6 BFF views on an in-memory database: the empty shapes (nothing invented, the seed
// named), the driver series of the requirements view off the stored catalog series (panels in
// mapping order, the as-of cut by stored date, the notes for what is not loaded or has no free
// series), the seeded demo (overview rows and totals, the FX tile off the snapshot, the requirements
// matrix and its states, the book's rows, ladders, MTM tie, approvals per persona, audit chain and
// policy), the derivation drawer (stored anchors and the budget FX rate off the strip), the CFO
// override flipping a cell to 'client', the HTTP endpoints through the real mounting order, a
// plan-only matrix (the client's figures, no model behind them) with a short window, and a second
// seeded database for the probes that mutate the book (unpriced deliveries withholding the group
// PPV, closed and expired hedges, the supplier count) and a pinned as-of (stock counts, group mark).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { useTestDb } from '../db/client.js'
import { setSetting } from '../db/repo.js'
import { mountRoutes } from '../routes/index.js'
import { HEDGE_ROOT_SPECS, PERSONAS, monthRange, type Derivation } from '../../shared/procurement.js'
import type { ProcOverview, RequirementsView } from '../../shared/procurement-views.js'
import { exposureView } from './exposure.js'
import { DATA_LAST_RUN_KEY } from './data/drivers.js'
import { upsertSeries } from './data/repo.js'
import { PROCUREMENT_JOBS } from './jobs.js'
import { budgetsFromStrip } from './landedCost.js'
import { getContract, getHedge, listBudgets, listRequirements, upsertBudgets, upsertContract, upsertHedge } from './repo.js'
import { applyOverride, revertOverride, writePlan } from './requirements.js'
import { seedDemo } from './seed-demo.js'
import { SCORECARD_NOTE, alertRoute, bookView, derivationView, ensoPhase, fxBudgetDerivation, lineStatus, overviewView, requirementsView, type BookViewResponse } from './views.js'

const AS_OF = '2026-11-08'
const OPTS = { asOf: AS_OF, clock: `${AS_OF}T01:00:00Z` }
const SNAP = '2026-11-06'
const BSP = 63.143
/** The 1M…12M mean of the ensured 2026-11-06 strip. */
const BUDGET_FX = 63.650667
const NEXT_MONTH = '2026-12'
const ANCHOR = 'req:corn:bmeg:2027-03'

const desk = (asOf = AS_OF) => ({ asOf, persona: 'desk' as const })
const cfo = (asOf = AS_OF) => ({ asOf, persona: 'cfo' as const })
/** What loads a driver series, and the corn line's sentence while none of its six is stored (shared/procurement/drivers.ts). */
const DRIVER_FIX = 'run npm run proc:data (Data Center → Jobs → procurement.data.refresh)'
const CORN_NOT_LOADED = `Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${DRIVER_FIX}`

/**
 * The FY2026 budgets off the strip, set at the test as-of: budgetsFromStrip stamps the wall clock
 * and repo budgetFor reads "set on or before the as-of", so a budget built today would be unseen
 * by a view as of 2026-11-08 (the seed's own FY2027 rows are, by that rule).
 */
function budgetsAsOf(): string[] {
  const built = budgetsFromStrip(2026, { setBy: 'system', asOf: AS_OF, tag: 'DEMO' })
  upsertBudgets(built.rows.map((r) => ({ ...r, setAt: `${AS_OF}T00:00:00Z` })))
  return built.rows.map((r) => `${r.commodity}:${r.month}`)
}

describe('empty database', () => {
  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
  })

  it('overviewView answers rows [] with the seed named, the FX tile off the ensured strip alone and an honest regime strip', () => {
    const o = overviewView(desk())
    expect(o).toMatchObject({ asOf: AS_OF, persona: 'desk', authenticated: false, rows: [], alerts: [], demo: { seeded: false } })
    expect(o.totals).toEqual({ requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null })
    expect(o.provenance.note).toMatch(/npm run proc:seed-demo/)
    expect(o.provenance.note).toMatch(/Strategy arrives in Stage 9/)
    expect(o.fx).toMatchObject({ bspRate: null, bspDate: null, bspSeries: 'weighted_avg', budgetDerivationId: 'fx_budget_rate', forward12m: 64.111 })
    expect(o.fx.budgetRate).toBeCloseTo(BUDGET_FX, 5)
    expect(o.fx.source).toMatch(/no USD\/PHP spot stored/)
    expect(o.regime.enso).toMatchObject({ oni: null, roni: null, asOf: null, phase: expect.stringMatching(/no ENSO series stored — run npm run proc:data/) })
    expect(o.regime.flags.map((f) => f.id)).toEqual(['eo62_sugar', 'bsp_circular_1212', 'eo129_mav_2026', 'wasde_release_2026_11'])
    expect(o.regime.flags[2]).toMatchObject({ label: 'EO 129', detail: expect.stringMatching(/minimum access volume/), asOf: '2026-01-01', url: 'https://www.pna.gov.ph/' })
  })

  it('requirementsView answers an empty matrix with the seed named, the catalog coefficients of the lines and the override gate per persona', () => {
    const r = requirementsView('corn', desk())
    expect(r).toMatchObject({ asset: 'corn', lines: ['corn'], asOf: AS_OF, cells: [], drivers: [], scorecard: [], scoredQuarters: 0, overrides: [], nationalShare: [], priors: [], persona: 'desk', authenticated: false })
    expect(r.months).toHaveLength(24)
    expect(r.months[0]).toBe('2026-11')
    expect(r.coefficients.map((c) => c.id)).toEqual(['corn_share_feed', 'corn_incl_broiler', 'corn_incl_layer', 'corn_incl_swine', 'corn_import_share'])
    expect(r.coefficients.every((c) => c.state === 'modeled')).toBe(true)
    expect(r.override).toEqual({ allowed: false, blockedReason: 'Only the CFO or the Head of Procurement may override a modeled figure' })
    expect(requirementsView('corn', cfo()).override).toEqual({ allowed: true, blockedReason: null })
    expect(r.provenance.note).toMatch(/^No requirements yet: run DB_PATH=data\/demo\.db npm run proc:seed-demo/)
    // no driver series is stored: no panel, every mapped series named with the command that loads it, and the same sentence closes the note
    expect(r.driverNotes).toEqual([CORN_NOT_LOADED])
    expect(r.provenance.note).toBe(`No requirements yet: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes · ${SCORECARD_NOTE} · ${CORN_NOT_LOADED}`)
  })

  it('bookView answers empty rows with the seed named, every line laddered without a requirement, a verified empty chain and policy v1', () => {
    const b = bookView(desk())
    expect(b).toMatchObject({ asOf: AS_OF, contracts: [], hedges: [], inventory: [], suppliers: [], mtm: [], basis: [], approvals: [], demo: { seeded: false }, persona: 'desk', authenticated: false })
    expect(b.audit).toEqual({ rows: [], verify: { ok: true, rows: 0, brokenAt: null, head: null } })
    expect(b.ladders).toHaveLength(8)
    expect(b.ladders.every((l) => l.cells.length === 25 && l.cells.every((c) => c.status === 'no_requirement'))).toBe(true)
    expect(b.pool?.lines).toEqual(['corn', 'feed_wheat'])
    expect(b.pool?.cells.every((c) => c.pct === null && c.cornEquivalentReqT === 0)).toBe(true)
    expect(b.ladders.find((l) => l.commodity === 'malt')?.asset).toBe('barley')
    expect(b.policy).toMatchObject({ version: 1, setBy: 'system' })
    expect(b.policy.limits).toHaveLength(10)
    expect(b.policy.fxRate).toBeCloseTo(BUDGET_FX, 5)
    expect(b.provenance.note).toMatch(/^No book yet: run DB_PATH=data\/demo\.db npm run proc:seed-demo/)
    expect(b.provenance.note).toMatch(/KE–ZW basis: no Yahoo KE=F \/ ZW=F history stored — run npm run data:yahoo/)
  })

  it('derivationView serves the budget FX rate derived from the stored strip and null for anything not stored', () => {
    const d = derivationView('fx_budget_rate', AS_OF)
    expect(d).not.toBeNull()
    expect(d).toMatchObject({ id: 'fx_budget_rate', unit: '₱/$', low: 63.171, high: 64.111, confidence: 'B', override: null, scalePrior: null, horizonBand: null })
    expect(d!.value).toBeCloseTo(BUDGET_FX, 5)
    expect(d!.inputs.map((i) => i.anchorId)).toEqual(Array.from({ length: 12 }, (_, i) => `fx_fwd_m${String(i + 1).padStart(2, '0')}`))
    expect(d!.inputs.every((i) => i.tier === 'C' && i.source.date === SNAP)).toBe(true)
    expect(d!.formula).toMatch(/Mean of the 1M…12M USD\/PHP forward mids of the 2026-11-06 strip \(63\.171, .*\) = 63\.6507; a tenor/)
    expect(fxBudgetDerivation(AS_OF)).toEqual(d)
    expect(derivationView('req:corn:bmeg:2027-03', AS_OF)).toBeNull()
    expect(derivationView('nope', AS_OF)).toBeNull()
  })

  it('pure helpers: the line status reads a capped cell through its breaches (a breach beats the cap), ENSO phases follow the CPC thresholds and every alert kind routes into the IA', () => {
    expect(lineStatus([{ status: 'capped', breaches: [] }, { status: 'in_band', breaches: [] }])).toBe('capped')
    expect(lineStatus([{ status: 'capped', breaches: [] }, { status: 'below_min', breaches: ['below_min'] }])).toBe('below_min')
    expect(lineStatus([{ status: 'capped', breaches: ['below_min'] }])).toBe('below_min')
    expect(lineStatus([{ status: 'capped', breaches: ['p10_cap', 'above_max'] }])).toBe('above_max')
    expect(lineStatus([{ status: 'capped', breaches: ['p10_cap'] }])).toBe('above_max')
    expect(lineStatus([{ status: 'capped', breaches: ['hedge_ceiling'] }, { status: 'in_band', breaches: [] }])).toBe('capped')
    expect(lineStatus([])).toBe('no_requirement')
    expect(ensoPhase(2.46)).toBe('El Niño · very strong')
    expect(ensoPhase(-0.7)).toBe('La Niña · weak')
    expect(ensoPhase(0.2)).toBe('Neutral')
    expect(ensoPhase(null)).toMatch(/no ENSO series stored/)
    expect(alertRoute('coverage_below_min', 'milling_wheat')).toBe('/procurement/book/coverage?asset=wheat')
    expect(alertRoute('fx_doc_threshold', 'corn')).toBe('/procurement/book?asset=corn')
    expect(alertRoute('budget_at_risk', null)).toBe('/procurement/book/coverage')
    expect(alertRoute('policy_event', null)).toBe('/procurement')
    expect(alertRoute('data_stale', null)).toBe('/data')
  })
})

// A database of its own per case: ENSO_ONI and the millsite composite also feed the regime strip
// and the sugar landed cost, so no driver point may leak into the seeded suites below.
describe('requirementsView driver series (stored catalog series, no requirement rows needed)', () => {
  const SWINE = [
    { date: '2026-01-01', value: 9_810_000 },
    { date: '2026-04-01', value: 9_950_000 },
    { date: '2026-07-01', value: 10_120_000 },
  ]
  const noteTail = (note: string | undefined) => (note ?? '').split(' · ').slice(2)

  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
  })

  it('serves the stored series as panels in mapping order with the last date as the source date, names the rest, and closes the note with the same sentence', () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    upsertSeries('PH_CORN_FARMGATE_YELLOW', [{ date: '2026-08-01', value: 17.5 }, { date: '2026-09-01', value: 17.2 }], 'psa')
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    const r = requirementsView('corn', desk())
    expect(r.drivers.map((d) => [d.id, d.source.date, d.points.length])).toEqual([
      ['PH_SWINE_INV_TOTAL', '2026-07-01', 3],
      ['PH_CORN_FARMGATE_YELLOW', '2026-09-01', 2],
      ['ENSO_ONI', '2026-09-01', 1],
    ])
    expect(r.drivers[0]).toEqual({
      id: 'PH_SWINE_INV_TOTAL',
      label: 'PH swine inventory, total',
      unit: 'heads',
      frequency: 'quarterly',
      points: SWINE,
      source: { name: 'PH swine inventory, total', url: 'https://openstat.psa.gov.ph/PXWeb/pxweb/en/DB/2E/LP/INV/NEW/0032E4FINS0.px', date: '2026-07-01' },
      job: 'procurement.data.refresh',
    })
    expect(PROCUREMENT_JOBS).toContain(r.drivers[0].job) // the job a panel names is one of the module's contract job names
    const notLoaded = `Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory — ${DRIVER_FIX}`
    expect(r.driverNotes).toEqual([notLoaded])
    expect(noteTail(r.provenance.note)).toEqual([notLoaded]) // after the empty-requirements and scorecard sentences
    expect(r.provenance.note).not.toMatch(/Driver series arrive/)
    // the drivers are context beside the matrix: they add no cell and do not make the (empty) matrix modeled
    expect(r.cells).toEqual([])
    expect(r.provenance.modeled).toBe(false)
  })

  it('is silent once every mapped series is served: no driver note on the view and none in the provenance note', () => {
    for (const id of ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW']) upsertSeries(id, [{ date: '2026-07-01', value: 1 }], 'psa')
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    const r = requirementsView('corn', desk())
    expect(r.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI'])
    expect(r.driverNotes).toEqual([])
    expect(r.provenance.note).toBe(`No requirements yet: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes · ${SCORECARD_NOTE}`)
  })

  it('cuts by stored date at the as-of: a later point is not served earlier, and a series stored only after the as-of is named apart, never as "not loaded"', () => {
    upsertSeries('PH_SWINE_INV_TOTAL', [...SWINE, { date: '2026-10-01', value: 10_300_000 }], 'psa')
    const pinned = requirementsView('corn', desk('2026-08-15'))
    expect(pinned.drivers).toHaveLength(1)
    expect(pinned.drivers[0].points).toEqual(SWINE)
    expect(pinned.drivers[0].source.date).toBe('2026-07-01')
    const today = requirementsView('corn', desk())
    expect(today.drivers[0].points).toHaveLength(4)
    expect(today.drivers[0].source.date).toBe('2026-10-01')
    const before = requirementsView('corn', desk('2025-12-31'))
    expect(before.drivers).toEqual([])
    expect(before.driverNotes).toEqual([
      `Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${DRIVER_FIX}`,
      'No stored point on or before 2025-12-31 (later points are stored): PH swine inventory, total',
    ])
  })

  it('barley has no panel and says why; wheat and sugar name a series two lines share once and keep the reason of the line that has none', () => {
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    upsertSeries('PH_SUGAR_MILLSITE_COMPOSITE', [{ date: '2026-11-01', value: 51_981.6 }], 'sra')
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    const barley = requirementsView('barley', desk())
    expect(barley.lines).toEqual(['malt'])
    expect(barley.drivers).toEqual([])
    expect(barley.driverNotes).toEqual(['Barley malt: no driver series — the excise-implied beer volume is not a free series'])
    expect(noteTail(barley.provenance.note)).toEqual(barley.driverNotes)
    const wheat = requirementsView('wheat', desk())
    expect(wheat.lines).toEqual(['milling_wheat', 'feed_wheat'])
    expect(wheat.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL'])
    expect(wheat.driverNotes).toEqual([`Not loaded yet: PH broiler inventory; PH layer inventory; PH yellow corn farmgate — ${DRIVER_FIX}`, 'Milling wheat: no driver series — flour demand has no free monthly series'])
    const sugar = requirementsView('sugar', desk())
    expect(sugar.lines).toEqual(['sugar', 'molasses', 'ethanol'])
    expect(sugar.drivers.map((d) => [d.id, d.unit, d.frequency, d.source.date])).toEqual([
      ['PH_SUGAR_MILLSITE_COMPOSITE', 'PHP/t', 'weekly', '2026-11-01'],
      ['ENSO_ONI', '°C', 'monthly', '2026-09-01'],
    ])
    expect(sugar.driverNotes).toEqual(['Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'])
  })

  it('a series whose refresh source ran and stored nothing is named with that run, not with the command, on the view and at the end of the note', () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    const notLoaded = `Not loaded yet: PH sugar millsite composite — ${DRIVER_FIX}`
    const ethanol = 'Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'
    // before the source has run: the sentence with the command
    expect(requirementsView('sugar', desk()).driverNotes).toEqual([notLoaded, ethanol])
    // the SRA adapter ran and wrote nothing: its last-run record (the refresh layer's settings key) replaces the command with the run
    setSetting(`${DATA_LAST_RUN_KEY}sra`, { at: '2026-11-07T22:31:07.412Z', state: 'partial', summary: 'sra: not loaded — HTTP 508 · PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored)', lastOkAt: null })
    const sugar = requirementsView('sugar', desk())
    const ran = 'Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-07: sra: not loaded — HTTP 508; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored))'
    expect(sugar.drivers.map((d) => d.id)).toEqual(['ENSO_ONI'])
    expect(sugar.driverNotes).toEqual([ran, ethanol])
    // the quoted summary cannot split the note: the tail is still exactly the two driver sentences
    expect(noteTail(sugar.provenance.note)).toEqual([ran, ethanol])
    expect(sugar.provenance.note).not.toContain('proc:data')
    // a skipped run is not an attempt: the command stands again
    setSetting(`${DATA_LAST_RUN_KEY}sra`, { at: '2026-11-08T22:30:00Z', state: 'skipped', summary: 'skipped (offline)', lastOkAt: null })
    expect(requirementsView('sugar', desk()).driverNotes).toEqual([notLoaded, ethanol])
  })
})

describe('seeded demo database', () => {
  let overview: ProcOverview
  let book: BookViewResponse
  let corn: RequirementsView
  let budgeted: string[]

  beforeAll(async () => {
    useTestDb()
    delete process.env.MODULES
    await seedDemo(OPTS)
    budgeted = budgetsAsOf()
    overview = overviewView(desk())
    book = bookView(desk())
    corn = requirementsView('corn', cfo())
  })

  it('overviewView: five asset rows with eight lines, the modeled corn requirement, coverage and policy status off the ladders, the next-month budget and landed cost, the FX tile off the snapshot', () => {
    expect(overview.rows.map((r) => r.asset)).toEqual(['corn', 'wheat', 'soymeal', 'sugar', 'barley'])
    expect(overview.rows.flatMap((r) => r.lines.map((l) => l.line))).toEqual(['corn', 'milling_wheat', 'feed_wheat', 'soymeal', 'sugar', 'molasses', 'ethanol', 'malt'])
    const cornRow = overview.rows[0]
    expect(cornRow.requirement12m.p50).toBeGreaterThan(0)
    expect(cornRow.requirement12m.p50).toBeCloseTo(1_080_000, 3)
    expect(cornRow.requirement12m.p10).toBeLessThan(cornRow.requirement12m.p50)
    expect(cornRow.requirement12m.p90).toBeGreaterThan(cornRow.requirement12m.p50)
    expect(cornRow.requirement12m).toMatchObject({ state: 'modeled', derivationId: 'sum:line:corn:2026-11:2027-10' })
    expect(cornRow.nextAction).toBeNull()
    expect(cornRow.cfar95Php).toBeGreaterThan(0)
    expect(cornRow.ppvYtdPhp).toBeNull() // nothing delivered yet: never 0
    const line = cornRow.lines[0]
    expect(line).toMatchObject({ line: 'corn', priceBasis: 'futures', state: 'modeled', derivationId: 'sum:line:corn:2026-11:2027-10', emptyReason: null, policyStatus: 'below_min' })
    expect(line.p50T).toBeCloseTo(1_080_000, 3)
    expect(line.coverage).not.toBeNull()
    expect(line.coverage!.breaches).toBeGreaterThan(0)
    expect(line.coverage!.next12mPriceProtectedPct).toBeGreaterThan(0)
    expect(budgeted).toContain(`corn:${NEXT_MONTH}`)
    expect(line.budgetPhpT).toBeGreaterThan(0)
    expect(line.landed).toMatchObject({ origin: 'US', asOf: SNAP })
    expect(line.landed!.value).toBeGreaterThan(0)
    expect(line.landed!.modeledLegs).toEqual(expect.arrayContaining(['contract_price', 'freight', 'handling']))
    // Every line with a model carries a coverage summary; the lines whose chain is incomplete are null with the fix in the note, never 0.
    for (const l of overview.rows.flatMap((r) => r.lines).filter((l) => l.line !== 'ethanol')) expect(l.coverage, l.line).not.toBeNull()
    // Malt budgets at an AU origin the demo book has no maltster contract for: no budget, no landed cost, both named with the fix.
    const malt = overview.rows[4].lines[0]
    expect(budgeted).not.toContain(`malt:${NEXT_MONTH}`)
    expect(malt.budgetPhpT).toBeNull()
    expect(malt.landed).toBeNull()
    expect(overview.provenance.note).toMatch(/Barley malt: no budget row for 2026-12 set on or before 2026-11-08 — POST \/api\/procurement\/budgets\/from-strip/)
    expect(overview.provenance.note).toMatch(/Barley malt AU 2026-12: landed cost missing price — no open or approved Barley malt contract from AU/)
    const sugar = overview.rows[3].lines[0]
    expect(sugar.landed).toBeNull()
    expect(overview.provenance.note).toMatch(/Sugar \(domestic, SRA-regulated\) PH 2026-12: landed cost missing millsite, domestic — no SRA millsite point/)
    expect(overview.rows[1].requirement12m.derivationId).toBe('sum:asset:wheat:2026-11:2027-10') // two wheat lines own the figure: the asset-level sum
    expect(overview.fx).toMatchObject({ bspRate: BSP, bspDate: SNAP, bspSeries: 'weighted_avg', budgetDerivationId: 'fx_budget_rate', forward12m: 64.111 })
    expect(overview.fx.budgetRate).toBeCloseTo(BUDGET_FX, 5)
    expect(overview.fx.source).toMatch(/^snapshot:BSP weighted average; budget = 12M forward-strip average \(Modeled\)$/)
    expect(overview.demo.seeded).toBe(true)
    expect(overview.totals.requirementT).toBeCloseTo(overview.rows.reduce((s, r) => s + r.requirement12m.p50, 0), 6)
    expect(overview.totals.cfar95Php).toBeGreaterThan(0)
    expect(overview.totals.earningsAtRiskPhp).toBeGreaterThan(0)
    expect(overview.totals.spendPhp).toBeGreaterThan(0)
    expect(overview.totals.ppvYtdPhp).toBeNull()
  })

  it('overviewView: ethanol is the explicit empty state, the alerts route into the IA and the regime strip carries the events in force', () => {
    const ethanol = overview.rows[3].lines.find((l) => l.line === 'ethanol')!
    expect(ethanol).toMatchObject({ p50T: null, derivationId: null, coverage: null, policyStatus: 'no_requirement', budgetPhpT: null, landed: null, emptyReason: expect.stringMatching(/^Bought-in alcohol/) })
    expect(overview.alerts.length).toBeGreaterThan(0)
    for (const a of overview.alerts) {
      expect(a.route).toMatch(/^\/(procurement|data)/)
      expect(a.text.length).toBeGreaterThan(0)
      expect(a.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/) // the raise date (the mark stamps the wall clock)
    }
    expect(overview.alerts.some((a) => a.kind === 'coverage_below_min' && a.commodity === 'corn' && a.route === '/procurement/book/coverage?asset=corn')).toBe(true)
    expect(overview.regime.flags.map((f) => f.id)).toContain('eo129_mav_2026')
    expect(overview.regime.flags.map((f) => f.id)).not.toContain('eo62_corn_reversion') // 2029: outside the 120-day lookahead
  })

  it('requirementsView(corn): 24 months × 2 business units, every modeled cell Modeled and the two client-plan cells Client figure before any override, priors and coefficients of the line, the national-share sanity check', () => {
    expect(corn.months).toEqual(Array.from({ length: 24 }, (_, i) => `${2026 + Math.floor((10 + i) / 12)}-${String(((10 + i) % 12) + 1).padStart(2, '0')}`))
    expect(corn.cells).toHaveLength(48)
    expect(new Set(corn.cells.map((c) => c.bu))).toEqual(new Set(['bmeg', 'magnolia']))
    expect(corn.cells.every((c) => c.state === (c.source === 'plan' ? 'client' : 'modeled'))).toBe(true)
    expect(corn.cells.filter((c) => c.state === 'client').map((c) => [c.bu, c.month])).toEqual([
      ['bmeg', '2027-07'],
      ['magnolia', '2027-07'],
    ])
    expect(corn.cells.every((c) => c.derivationId === `req:corn:${c.bu}:${c.month}`)).toBe(true) // a plan cell opens the drawer on the modeled figure it replaced
    expect(corn.cells.every((c) => c.p10 < c.p50 && c.p50 < c.p90)).toBe(true)
    expect(corn.cells.filter((c) => c.source === 'plan').map((c) => [c.bu, c.month])).toEqual([
      ['bmeg', '2027-07'],
      ['magnolia', '2027-07'],
    ])
    expect(corn.cells[0]).toMatchObject({ line: 'corn', bu: 'bmeg', month: '2026-11', source: 'modeled' })
    expect(corn.priors).toEqual([expect.objectContaining({ id: 'feed_season', enabled: true, unverified: true, quarters: null })])
    expect(corn.priors[0].months).toHaveLength(12)
    expect(corn.coefficients.map((c) => c.id)).toEqual(expect.arrayContaining(['feed_total_mt', 'corn_share_feed', 'corn_import_share', 'feed_season', 'broiler_fcr']))
    expect(corn.coefficients.map((c) => c.id)).not.toContain('beer_volume_mhl')
    expect(corn.coefficients.find((c) => c.id === 'feed_total_mt')).toMatchObject({ range: [2.1, 3.3], askSmc: true, state: 'modeled', tier: 'C' })
    expect(corn.overrides).toEqual([])
    expect(corn.nationalShare).toHaveLength(1)
    expect(corn.nationalShare[0]).toMatchObject({ line: 'corn', nationalT: 11_100_000, derivationId: 'req:corn:bmeg:2026-11', scalePrior: { low: 760_000, high: 1_490_000, unit: 't' }, note: null })
    expect(corn.nationalShare[0].smcCentralT).toBeCloseTo(1_080_000, 3)
    expect(corn.nationalShare[0].sharePct).toBeCloseTo((100 * 1_080_000) / 11_100_000, 6)
    expect(corn.override).toEqual({ allowed: true, blockedReason: null })
    expect(corn.provenance).toMatchObject({ asOf: AS_OF, modeled: true, note: expect.stringMatching(/Track record building/) })
    // the seed stores no catalog series: no driver panel, the six mapped series named with the fix, that sentence last in the note
    expect(corn.drivers).toEqual([])
    expect(corn.driverNotes).toEqual([CORN_NOT_LOADED])
    expect(corn.provenance.note).toBe(`${SCORECARD_NOTE} · ${CORN_NOT_LOADED}`)
    const wheat = requirementsView('wheat', desk())
    expect(wheat.lines).toEqual(['milling_wheat', 'feed_wheat'])
    expect(wheat.cells).toHaveLength(48)
    expect(wheat.cells.slice(0, 2).map((c) => [c.line, c.bu])).toEqual([
      ['milling_wheat', 'smmi'],
      ['feed_wheat', 'bmeg'],
    ])
    expect(wheat.nationalShare.map((n) => n.line)).toEqual(['milling_wheat', 'feed_wheat'])
  })

  it('derivationView of a cell anchor returns the stored derivation with its scale prior and horizon band', () => {
    const d = derivationView(ANCHOR, AS_OF)
    expect(d).toMatchObject({ id: ANCHOR, unit: 't', confidence: 'C', override: null, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 } })
    expect(d!.scalePrior).toMatchObject({ low: 760_000 * 0.75, high: 1_490_000 * 0.75 })
    expect(d!.value).toBe(corn.cells.find((c) => c.bu === 'bmeg' && c.month === '2027-03')!.p50)
    expect(d!.inputs.length).toBeGreaterThan(0)
  })

  it('derivationView of a 12-month figure returns the window sum: the clicked value, one input per line and month, the weakest tier behind them, no override form', () => {
    const cornRow = overview.rows[0]
    const d = derivationView(cornRow.requirement12m.derivationId!, AS_OF)!
    expect(d).toMatchObject({ id: 'sum:line:corn:2026-11:2027-10', unit: 't', confidence: 'C', override: null, askSmc: false, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 } })
    expect(d.label).toBe('Yellow corn · 12-month requirement (Nov-2026 – Oct-2027)')
    expect(d.value).toBe(cornRow.requirement12m.p50)
    expect(d.low).toBe(cornRow.requirement12m.p10)
    expect(d.high).toBe(cornRow.requirement12m.p90)
    expect(d.inputs).toHaveLength(12)
    expect(d.inputs[0]).toMatchObject({ anchorId: 'corn:2026-11', label: 'Nov-2026', unit: 't', tier: 'C' })
    expect(d.inputs.reduce((s, i) => s + Number(i.value), 0)).toBeCloseTo(d.value, 6)
    expect(d.formula).toMatch(/^Σ P50 of Yellow corn over Nov-2026…Oct-2027 across the business units \(1 plan, 11 modeled month rows\) = 1,080,000 t/) // the seed's CFO override is the plan month
    expect(d.scalePrior).toMatchObject({ low: 760_000, high: 1_490_000, unit: 't' })
    expect(d.sources[0].name).toMatch(/^proc_requirements, resolved actual > plan > modeled/)
    expect(d.sources.length).toBeGreaterThan(1) // the public anchors behind the model travel with the sum
    const wheat = derivationView(overview.rows[1].requirement12m.derivationId!, AS_OF)!
    expect(wheat.label).toBe('Milling wheat + Feed wheat · 12-month requirement (Nov-2026 – Oct-2027)')
    expect(wheat.inputs).toHaveLength(24)
    expect(wheat.inputs[0].label).toBe('Milling wheat · Nov-2026')
    expect(wheat.value).toBeCloseTo(overview.rows[1].requirement12m.p50, 6) // the overview sums per line, the derivation the flattened months
    expect(wheat).toMatchObject({ scalePrior: null, horizonBand: null })
    expect(derivationView('sum:line:nope:2026-11:2027-10', AS_OF)).toBeNull()
    expect(derivationView('sum:asset:corn:2027-10:2026-11', AS_OF)).toBeNull()
    expect(derivationView('sum:line:ethanol:2026-11:2027-10', AS_OF)).toBeNull() // no requirement rows
  })

  it('bookView: contracts and hedges as rows valued off the snapshot, suppliers with their counts and shares, every ladder with 25 cells and the corn ladder capped and breached', () => {
    expect(book.contracts).toHaveLength(21)
    const c1 = book.contracts.find((c) => c.id === 'DEMO-CT-0001')!
    expect(c1).toMatchObject({ asset: 'corn', supplier: 'Gulf Grain Trading (US)', priceDetail: 'ZCH27 + $50/t CFR, fixed 100 % at 455.25 ¢/bu', fixedPct: 1, fxRateLocked: 62.95, tag: 'DEMO' })
    expect(c1.valueUsd).toBeCloseTo(8_022_846.50125, 3)
    expect(c1.valuePhp).toBeCloseTo(8_022_846.50125 * 62.95, 3)
    const c13 = book.contracts.find((c) => c.id === 'DEMO-CT-0013')!
    expect(c13).toMatchObject({ currency: 'AUD', priceDetail: 'A$445/t CFR fixed', status: 'submitted' })
    expect(c13.valueUsd).toBeCloseTo(445 * 0.655 * 25_000, 3)
    const c8 = book.contracts.find((c) => c.id === 'DEMO-CT-0008')!
    expect(c8.valuePhp).toBe(17_500 * 9_000)
    expect(c8.valueUsd).toBeCloseTo((17_500 * 9_000) / BSP, 3)
    expect(c8.priceDetail).toMatch(/^₱17,500\/t [A-Z]{3} fixed$/) // grouped without a locale, as the approval titles are
    expect(book.hedges).toHaveLength(5)
    expect(book.hedges.every((h) => h.executedVia === 'SMC' && h.hedgeAccounted === false)).toBe(true)
    const futures = book.hedges.find((h) => h.id === 'DEMO-HG-0001')!
    expect(futures).toMatchObject({ entry: 455.25, mark: 441.5, mtmUsd: -103_125, premium: null, priceDetail: 'ZCH27 buy 150 lots at 455.25 ¢/bu' })
    expect(futures.mtmPhp).toBeCloseTo(-103_125 * BSP, 6)
    expect(futures.tonnes).toBeCloseTo(150 * 127.0059, 1)
    const call = book.hedges.find((h) => h.id === 'DEMO-HG-0003')!
    expect(call).toMatchObject({ entry: 22.5, premium: 22.5, deltaSource: 'black76', priceDetail: 'ZWH27 600 call, premium 22.5 ¢/bu (ZWH27 560 at trade)' })
    expect(call.mark).toBeGreaterThan(0)
    expect(call.mark).toBeLessThan(22.5) // out of the money at the ZWH27 552 settle: the premium-basis mark sits under the entry
    expect(call.mtmUsd).toBeCloseTo((call.mark! - 22.5) * 50 * 100, 6)
    const fx = book.hedges.find((h) => h.id === 'DEMO-HG-0004')!
    expect(fx).toMatchObject({ asset: null, tonnes: null, entry: 63.611, mark: BSP, status: 'draft' })
    expect(fx.mtmPhp).toBeCloseTo((BSP - 63.611) * 10_000_000, 3)
    expect(book.inventory).toHaveLength(6)
    expect(book.suppliers).toHaveLength(7)
    const s1 = book.suppliers.find((s) => s.id === 'S-01')!
    expect(s1).toMatchObject({ contracts: 6, otif: null, accredited: true }) // seven stored, DEMO-CT-0011 still awaiting approval: not in the book the share counts
    expect(s1.volumeShare12m).toBeGreaterThan(0.4)
    expect(book.suppliers.reduce((s, x) => s + (x.volumeShare12m ?? 0), 0)).toBeCloseTo(1, 6)
    expect(book.ladders).toHaveLength(8)
    expect(book.ladders.every((l) => l.cells.length === 25)).toBe(true)
    const cornLadder = book.ladders.find((l) => l.commodity === 'corn')!
    expect(cornLadder.asset).toBe('corn')
    expect(cornLadder.cells.some((c) => c.status === 'capped' || c.status === 'below_min')).toBe(true)
    expect(cornLadder.cells.find((c) => c.month === '2027-07')?.status).toBe('capped') // the client plan's low case binds
    expect(book.pool?.lines).toEqual(['corn', 'feed_wheat'])
    expect(book.pool?.cells).toHaveLength(25)
    expect(book.basis).toEqual([])
    expect(book.demo.seeded).toBe(true)
    expect(book.provenance.note).toMatch(/^Demo book: a fictional book/)
  })

  it('bookView: the MTM rows of the budgeted lines tie adverse-positive, the lines without a budget are left out and named', () => {
    // The strip prices Nov–Dec 2026 for the four futures lines (ZW and ZM off their one listed month); malt, sugar and molasses have no budget.
    expect(book.mtm.map((m) => m.line)).toEqual(['corn', 'feed_wheat', 'milling_wheat', 'soymeal'])
    for (const row of book.mtm) expect(row.netPhp, row.line).toBeCloseTo(row.physicalVariancePhp + row.hedgeRealisedPhp + row.hedgeMtmPhp, 6)
    const m = book.mtm[0]
    expect(m.asset).toBe('corn')
    expect(m.physicalBudgetPhp).toBeGreaterThan(0)
    expect(m.physicalVariancePhp).toBeCloseTo(m.physicalCurrentPhp - m.physicalBudgetPhp, 6)
    expect(m.netPhp).toBeCloseTo(m.physicalVariancePhp + m.hedgeRealisedPhp + m.hedgeMtmPhp, 6)
    // The register's hedge P&L (gain positive) is served sign-flipped: the ZC futures loss raises the cost.
    const exposure = exposureView(AS_OF).byCommodity.find((x) => x.commodity === 'corn')!
    expect(exposure.hedgeMtmPhp).toBeCloseTo(-103_125 * BSP, 6)
    expect(m.hedgeMtmPhp).toBeCloseTo(-exposure.hedgeMtmPhp!, 6)
    expect(m.hedgeRealisedPhp).toBe(0)
    const split = m.varianceSplit!
    expect(split.price + split.basis + split.freight + split.fx + split.volume).toBeCloseTo(m.physicalVariancePhp, 4)
    // covered tonnes × (landed − budget) = the Overview line's landed.value / budgetPhpT, one figure on both surfaces
    const line = overview.rows[0].lines[0]
    expect(m.physicalCurrentPhp / m.physicalBudgetPhp).toBeCloseTo(line.landed!.value! / line.budgetPhpT!, 9)
    expect(book.provenance.note).toMatch(/Barley malt MTM not served: no budget row for 2026-12/)
    expect(book.provenance.note).not.toMatch(/Yellow corn MTM not served/)
    expect(listBudgets({ fiscalYear: 2026, commodity: 'corn' }).map((b) => b.month)).toEqual(['2026-11', '2026-12'])
    expect(listBudgets({ fiscalYear: 2026, commodity: 'malt' })).toEqual([])
  })

  it('bookView: approvals carry the persona\'s actions (desk vs CFO differ on #1), the audit chain verifies and policy v1 carries both ladders\' limits', () => {
    expect(book.approvals).toHaveLength(6)
    const first = book.approvals.find((a) => a.subjectId === 'DEMO-CT-0011')!
    expect(first).toMatchObject({ state: 'submitted', requiredTier: 'cfo', ladder: 'physical', makerPersona: 'desk', line: 'corn', asset: 'corn', allowedActions: ['withdraw'], blockedReason: null, tag: 'DEMO' })
    expect(first.title).toMatch(/^Corn 60,000 t US FOB, ZCK27 \+ \$59\.5\/t, Apr-2027$/)
    expect(first.notionalUsd).toBeCloseTo(14_199_441, 0)
    const asCfo = bookView(cfo()).approvals.find((a) => a.subjectId === 'DEMO-CT-0011')!
    expect(asCfo.allowedActions).toEqual(['approve', 'reject', 'escalate'])
    const asHead = bookView({ asOf: AS_OF, persona: 'head_procurement' }).approvals.find((a) => a.subjectId === 'DEMO-CT-0011')!
    expect(asHead.allowedActions).toEqual(['reject', 'escalate'])
    expect(asHead.blocked.approve).toMatch(/^Exceeds the Head of Procurement physical limit of ₱320 M .*— requires CFO$/)
    const executed = book.approvals.find((a) => a.subjectId === 'DEMO-HG-0002')!
    expect(executed).toMatchObject({ state: 'executed', allowedActions: [], blockedReason: 'Approve is not available from executed' })
    expect(book.audit.verify).toMatchObject({ ok: true, brokenAt: null })
    expect(book.audit.verify!.rows).toBeGreaterThan(10)
    expect(book.audit.rows).toHaveLength(book.audit.verify!.rows)
    expect(book.audit.rows[0].id).toBeGreaterThan(book.audit.rows[1].id) // newest first
    expect(book.policy).toMatchObject({ version: 1, setBy: 'system' })
    expect(book.policy.fxRate).toBeCloseTo(BUDGET_FX, 5)
    for (const ladder of ['physical', 'derivative'] as const) {
      expect(book.policy.limits.filter((l) => l.ladder === ladder).map((l) => l.persona)).toEqual([...PERSONAS])
    }
    expect(book.policy.limits.find((l) => l.ladder === 'physical' && l.persona === 'cfo')).toMatchObject({ limitPhp: 1_600_000_000 })
    expect(book.policy.limits.find((l) => l.ladder === 'derivative' && l.persona === 'head_procurement')).toMatchObject({ limitPhp: 0, limitUsd: 0 })
    expect(book.policy.policy.doa.chains.derivative).toEqual(['treasury', 'cfo', 'risk_committee'])
  })

  describe('HTTP through mountRoutes', () => {
    let server: Server
    let base = ''

    const call = async <T = Record<string, unknown>>(path: string, persona?: string): Promise<{ status: number; body: T }> => {
      const r = await fetch(`${base}${path}`, { headers: persona === undefined ? {} : { 'x-persona': persona } })
      return { status: r.status, body: (await r.json()) as T }
    }

    beforeAll(async () => {
      const app = express()
      app.use(express.json())
      mountRoutes(app)
      await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/procurement`
    })

    afterAll(() => {
      server.close()
    })

    it('GET /views/overview, /views/requirements?asset and /views/book answer the shapes for the asserted persona; ?asset=gold and a bad persona are 400s', async () => {
      const o = await call<ProcOverview>(`/views/overview?asOf=${AS_OF}`, 'cfo')
      expect(o.status).toBe(200)
      expect(o.body).toMatchObject({ persona: 'cfo', authenticated: false, asOf: AS_OF, demo: { seeded: true } })
      expect(o.body.rows).toHaveLength(5)
      expect(o.body.fx.bspRate).toBe(BSP)
      const r = await call<RequirementsView>(`/views/requirements?asset=corn&asOf=${AS_OF}`)
      expect(r.status).toBe(200)
      expect(r.body).toMatchObject({ persona: 'desk', asset: 'corn', override: { allowed: false }, drivers: [], driverNotes: [CORN_NOT_LOADED] })
      expect(r.body.cells).toHaveLength(48)
      const gold = await call<{ error: string; issues: { path: string }[] }>(`/views/requirements?asset=gold&asOf=${AS_OF}`)
      expect(gold.status).toBe(400)
      expect(gold.body.error).toBe('invalid')
      expect(gold.body.issues.some((i) => i.path === 'asset')).toBe(true)
      expect((await call(`/views/requirements?asOf=${AS_OF}`)).status).toBe(400)
      const b = await call<BookViewResponse>(`/views/book?asOf=${AS_OF}`, 'treasury')
      expect(b.status).toBe(200)
      expect(b.body.persona).toBe('treasury')
      expect(b.body.ladders).toHaveLength(8)
      expect(b.body.approvals.find((a) => a.subjectId === 'DEMO-CT-0011')?.allowedActions).toEqual([])
      expect(b.body.audit.verify?.ok).toBe(true)
      const bad = await call<{ error: string }>(`/views/book?asOf=${AS_OF}`, 'ceo')
      expect(bad.status).toBe(400)
      expect(bad.body.error).toBe('invalid_persona')
      expect((await call(`/views/overview?asOf=2026-13-01`)).status).toBe(400)
    })

    it('GET /derivations/:id serves a stored anchor and the budget FX rate, 404 otherwise', async () => {
      const cell = await call<Derivation>(`/derivations/${encodeURIComponent(ANCHOR)}`)
      expect(cell.status).toBe(200)
      expect(cell.body.id).toBe(ANCHOR)
      const fx = await call<Derivation>(`/derivations/fx_budget_rate?asOf=${AS_OF}`)
      expect(fx.status).toBe(200)
      expect(fx.body.value).toBeCloseTo(BUDGET_FX, 5)
      expect((await call('/derivations/nope')).status).toBe(404)
    })
  })

  it('a CFO override flips the cell, the overview line and the drawer to the client figure and lands in the override log; a revert takes it back out', () => {
    const before = corn.cells.find((c) => c.bu === 'bmeg' && c.month === '2027-03')!
    const out = applyOverride({ kind: 'requirement', target: ANCHOR, value: 80_000, note: 'Mill turnaround moved to March' }, 'cfo', { asOf: AS_OF, at: '2026-11-08T02:00:00Z' })
    expect(out.affected).toBe(2)
    const after = requirementsView('corn', cfo())
    const cell = after.cells.find((c) => c.bu === 'bmeg' && c.month === '2027-03')!
    expect(cell).toMatchObject({ source: 'plan', state: 'client', p50: 80_000, derivationId: ANCHOR })
    expect(after.cells.filter((c) => c.state === 'client')).toHaveLength(3) // the override plus the two Jul-2027 client-plan cells
    expect(after.cells).toHaveLength(48)
    expect(after.overrides).toHaveLength(1)
    expect(after.overrides[0]).toMatchObject({ kind: 'requirement', anchorId: ANCHOR, before: before.p50, after: 80_000, unit: 't', persona: 'cfo', note: 'Mill turnaround moved to March', at: '2026-11-08T02:00:00Z', fvaPp: null })
    expect(after.overrides[0].label).toMatch(/Yellow corn · B-MEG · 2027-03/)
    const d = derivationView(ANCHOR, AS_OF)!
    expect(d.override).toMatchObject({ value: 80_000, persona: 'cfo', note: 'Mill turnaround moved to March' })
    const o = overviewView(desk())
    expect(o.rows[0].lines[0].state).toBe('client') // the one client hand on the figure flips the line; the Jul-2027 plan alone did not (modeled months remain)
    expect(o.rows[0].requirement12m.state).toBe('client')
    expect(o.rows[0].requirement12m.p50).toBeCloseTo(overview.rows[0].requirement12m.p50 - before.p50 + 80_000, 3)
    expect(listRequirements({ commodity: 'corn', entityId: 'bmeg', from: '2027-03', to: '2027-03' }).map((r) => r.source).sort()).toEqual(['modeled', 'plan'])
    // The revert undoes the override in force: the log drops it (its audit row stays on the chain) and the cell reads modeled again.
    expect(revertOverride(ANCHOR, 'cfo', { at: '2026-11-08T03:00:00Z' }).reverted).toBe(2)
    const reverted = requirementsView('corn', cfo())
    expect(reverted.overrides).toEqual([])
    expect(reverted.cells.find((c) => c.bu === 'bmeg' && c.month === '2027-03')).toMatchObject({ source: 'modeled', state: 'modeled', p50: before.p50 })
    expect(overviewView(desk()).rows[0].lines[0].state).toBe('modeled')
    expect(bookView(desk()).audit.verify).toMatchObject({ ok: true, rows: book.audit.verify!.rows + 2 })
  })
})

describe('plan-only requirements (the client figures, no model behind them)', () => {
  beforeAll(() => {
    useTestDb()
    delete process.env.MODULES
  })

  it('an admin plan serves every cell as the client figure with no derivation and a matrix that is not modeled; the overview line and asset read client and name a window shorter than 12 months', () => {
    const entries = (n: number) => monthRange('2026-11', n).map((month) => ({ entityId: 'bmeg' as const, commodity: 'corn' as const, month, p50: 80_000 }))
    writePlan({ entries: entries(6), scenario: 'base' }, 'admin', { asOf: AS_OF })
    const r = requirementsView('corn', desk())
    expect(r.cells).toHaveLength(6)
    expect(r.cells.every((c) => c.source === 'plan' && c.state === 'client' && c.derivationId === null)).toBe(true)
    expect(r.provenance.modeled).toBe(false)
    const o = overviewView(desk())
    expect(o.rows[0].lines[0]).toMatchObject({ line: 'corn', state: 'client', p50T: 6 * 80_000, derivationId: 'sum:line:corn:2026-11:2027-10', emptyReason: null })
    expect(o.rows[0].requirement12m).toMatchObject({ state: 'client', p50: 6 * 80_000, derivationId: 'sum:line:corn:2026-11:2027-10' })
    expect(o.provenance.note).toMatch(/Yellow corn: the 12-month figure is Σ of 6 of 12 stored months — extend the requirement horizon/)
    const sum = derivationView('sum:line:corn:2026-11:2027-10', AS_OF)!
    expect(sum).toMatchObject({ value: 6 * 80_000, confidence: 'A', askSmc: false, override: null, scalePrior: null, horizonBand: null })
    expect(sum.inputs).toHaveLength(6)
    expect(sum.inputs.every((i) => i.tier === 'A' && i.source.name.startsWith('proc_requirements · plan'))).toBe(true)
    expect(sum.formula).toMatch(/\(6 plan month rows; 6 of 12 stored\) = 480,000 t/)
    writePlan({ entries: entries(12), scenario: 'base' }, 'admin', { asOf: AS_OF })
    const full = overviewView(desk())
    expect(full.rows[0].lines[0]).toMatchObject({ state: 'client', p50T: 12 * 80_000 })
    expect(full.provenance.note).not.toMatch(/Σ of \d+ of 12/)
  })
})

describe('seeded demo database: book mutations and a pinned as-of', () => {
  const ZM = HEDGE_ROOT_SPECS.ZM.pointValue
  const ZW = HEDGE_ROOT_SPECS.ZW.pointValue

  beforeAll(async () => {
    useTestDb()
    delete process.env.MODULES
    await seedDemo(OPTS)
    budgetsAsOf()
  })

  it('the group PPV YTD is withheld, the lines named, while any line with deliveries cannot be priced; it is the sum of the priced rows once none is', () => {
    const corn = getContract('DEMO-CT-0007')!
    upsertContract({ ...corn, id: 'PROBE-CT-CORN', status: 'delivered', deliveryMonth: '2026-11', shipmentStart: '2026-10-05', shipmentEnd: '2026-10-20', approvalId: null })
    const malt = getContract('DEMO-CT-0018')!
    upsertContract({ ...malt, id: 'PROBE-CT-MALT', status: 'delivered', deliveryMonth: '2026-11', shipmentStart: '2026-10-05', shipmentEnd: '2026-10-20', approvalId: null })
    const o = overviewView(desk())
    expect(o.rows[0].ppvYtdPhp).not.toBeNull() // corn: priced off its own price against the FY2026 budget
    expect(o.rows[4].ppvYtdPhp).toBeNull() // malt: no budget row
    expect(o.totals.ppvYtdPhp).toBeNull()
    expect(o.provenance.note).toMatch(/PPV YTD withheld: Barley malt has delivered contracts that could not be priced \(see the exposure note\)/)
    expect(o.provenance.note).toMatch(/PROBE-CT-MALT: no budget row for malt 2026-11 set on or before 2026-11-08/)
    expect(bookView(desk()).suppliers.find((s) => s.id === 'S-06')!.contracts).toBe(3)
    upsertContract({ ...malt, id: 'PROBE-CT-MALT', status: 'cancelled', deliveryMonth: '2026-11', shipmentStart: '2026-10-05', shipmentEnd: '2026-10-20', approvalId: null })
    const after = overviewView(desk())
    expect(after.totals.ppvYtdPhp).toBeCloseTo(after.rows[0].ppvYtdPhp!, 6)
    expect(after.provenance.note).not.toMatch(/PPV YTD withheld/)
    expect(bookView(desk()).suppliers.find((s) => s.id === 'S-06')!.contracts).toBe(2) // a cancelled contract is not in the book
  })

  it('a closed hedge without a close date marks at its close but withholds the line MTM row; dated, its realised P&L is served adverse-positive at the as-of spot, noted', () => {
    const zm = getHedge('DEMO-HG-0002')!
    upsertHedge({ ...zm, id: 'PROBE-HG-CLOSED', status: 'closed', closePrice: 290, closeDate: null, approvalId: null })
    const undated = bookView(desk())
    const row = undated.hedges.find((h) => h.id === 'PROBE-HG-CLOSED')!
    expect(row).toMatchObject({ mark: 290, entry: 296.5, status: 'closed' })
    expect(row.mtmUsd).toBeCloseTo((290 - 296.5) * ZM * 150, 6)
    expect(row.mtmPhp).toBeCloseTo((290 - 296.5) * ZM * 150 * BSP, 3)
    expect(undated.mtm.map((m) => m.line)).not.toContain('soymeal')
    expect(undated.provenance.note).toMatch(/MTM not served: a closed or expired hedge cannot be valued \(exposure note\)/)
    expect(undated.provenance.note).toMatch(/soymeal: closed hedge PROBE-HG-CLOSED has no close date/)
    expect(undated.provenance.note).toMatch(/Realised hedge P&L \(closed and expired legs\) is converted at the as-of spot, not the close-date rate/)
    upsertHedge({ ...zm, id: 'PROBE-HG-CLOSED', status: 'closed', closePrice: 290, closeDate: '2026-10-15', approvalId: null })
    const dated = bookView(desk())
    const soy = dated.mtm.find((m) => m.line === 'soymeal')!
    expect(soy.hedgeRealisedPhp).toBeCloseTo(-(290 - 296.5) * ZM * 150 * BSP, 3) // the loss raises the cost
    expect(soy.netPhp).toBeCloseTo(soy.physicalVariancePhp + soy.hedgeRealisedPhp + soy.hedgeMtmPhp, 6)
  })

  it('an expired option without a close price marks at 0, so mark − entry is the premium lost per unit (the HedgeRow invariant) and the line row carries it realised', () => {
    const zw = getHedge('DEMO-HG-0003')!
    upsertHedge({ ...zw, id: 'PROBE-HG-EXPIRED', commodity: 'feed_wheat', entityId: 'bmeg', status: 'expired', closePrice: null, closeDate: '2026-10-30', approvalId: null })
    const b = bookView(desk())
    const row = b.hedges.find((h) => h.id === 'PROBE-HG-EXPIRED')!
    expect(row).toMatchObject({ mark: 0, entry: 22.5, premium: 22.5, status: 'expired' })
    expect(row.mtmUsd).toBeCloseTo((0 - 22.5) * ZW * 100, 6)
    expect(b.mtm.find((m) => m.line === 'feed_wheat')!.hedgeRealisedPhp).toBeCloseTo(22.5 * ZW * 100 * BSP, 3)
  })

  it('a pinned as-of pins the stock counts and the group mark (null risk totals with the note before the first mark) while the alerts stay the live open set, noted', () => {
    const early = overviewView(desk('2026-10-31'))
    expect(early.totals).toMatchObject({ spendPhp: null, cfar95Php: null, earningsAtRiskPhp: null })
    expect(early.rows[0].cfar95Php).toBeNull()
    expect(early.provenance.note).toMatch(/No group mark on or before 2026-10-31 \(the earliest mark is 2026-11-08\): cost-at-risk and spend appear after procurement\.mark runs/)
    expect(early.alerts.length).toBeGreaterThan(0)
    expect(early.provenance.note).toMatch(/Alerts are the live open set the latest procurement\.mark raised, not filtered to the as-of/)
    expect(bookView(desk('2026-10-31')).inventory).toEqual([])
    expect(bookView(desk()).inventory).toHaveLength(6)
    expect(overviewView(desk()).totals.cfar95Php).toBeGreaterThan(0)
  })
})
