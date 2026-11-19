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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { getDb, useTestDb } from '../db/client.js'
import { readArtifact, setSetting, writeArtifact } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import type { JobContext } from '../jobs/registry.js'
import { mountRoutes } from '../routes/index.js'
import { ARTIFACTS, type ProcurementStrategyLite } from '../../shared/artifacts.js'
import {
  HEDGE_ROOT_SPECS,
  PERSONAS,
  PROC_COMMODITIES,
  addMonths,
  lotTonnes,
  monthEnd,
  monthOf,
  monthRange,
  type Contract,
  type Derivation,
  type ForecastMethodId,
  type MetricId,
  type ProcCommodityId,
  type RequirementLine,
} from '../../shared/procurement.js'
import type { OutlookView, ProcOverview, RequirementsView, StrategyView } from '../../shared/procurement-views.js'
import type { StrategyBacktestResult } from '../../shared/procurement/strategy.js'
import {
  HORIZONS,
  HORIZON_BUCKET_IDS,
  horizonBucketOf,
  type ForecastParams,
  type ForecastPoint,
  type ForecastScore,
  type FvaStep,
  type HorizonBucket,
  type InputManifest,
  type QuantileKey,
} from '../../shared/procurement/forecast.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import type { ReleaseRow } from '../../shared/procurement/releases.js'
import { UNIVERSE, usdPerTonne } from '../../shared/universe.js'
import { exposureView } from './exposure.js'
import { DATA_LAST_RUN_KEY } from './data/drivers.js'
import { upsertReleases, upsertSeries } from './data/repo.js'
import { completeRun, createRun, failRun, promotedByHorizon, storeResult, validationByBucket, validationByHorizon } from './forecast/repo.js'
import { tradingCoverMonth } from './forecast/targets.js'
import { fxRate, governanceFx } from './fx.js'
import { transition } from './governance.js'
import { PROCUREMENT_JOBS } from './jobs.js'
import { budgetsFromStrip, resolveLandedInput } from './landedCost.js'
import { contractSymbol, settleFor } from './prices.js'
import {
  appendPolicy,
  currentPolicy,
  getContract,
  getHedge,
  listApprovals,
  listBudgets,
  listContracts,
  listDecisions,
  listEntities,
  listPolicyVersions,
  listRequirements,
  upsertBudgets,
  upsertContract,
  upsertHedge,
  upsertPriceSnapshots,
  upsertRequirements,
} from './repo.js'
import { applyOverride, revertOverride, writePlan } from './requirements.js'
import { seedDemo } from './seed-demo.js'
import { completeStrategyRun, createStrategyRun, getRecommendation, insertStrategyBacktests, latestRecommendations, type StoredRecommendation } from './strategy/repo.js'
import { runStrategy, type StrategyRunSummary } from './strategy/service.js'
import {
  OUTLOOK_LITE_NOTE,
  OUTLOOK_MALT_REASON,
  OUTLOOK_NO_LIVE_NOTE,
  SCORECARD_NOTE,
  RecommendationSeamError,
  alertRoute,
  approvalFromRecommendation,
  bookView,
  derivationView,
  ensoPhase,
  fxBudgetDerivation,
  insidePolicyText,
  instantText,
  lineStatus,
  nothingToSubmit,
  outlookView,
  overviewView,
  requirementsView,
  seamDraft,
  strategyView,
  type BookViewResponse,
} from './views.js'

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
/** An instant as the page reads it (instantText): '10 Nov 2026 17:00 UTC', the date and the time with its zone each held by no-break spaces. */
const at = (date: string, time: string): string => `${date.replace(/ /g, '\u00a0')} ${time}\u00a0UTC`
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
    expect(o.provenance.note).not.toMatch(/Stage 9/)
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

  it('an instant on the page reads as a date, time and zone (UTC, the day zero-padded, seconds only when set); anything else is shown as stored', () => {
    // A line may break between the date and the time, never inside the date or between the time and its zone.
    expect(instantText('2026-11-10T17:00:00Z')).toBe('10\u00a0Nov\u00a02026 17:00\u00a0UTC')
    expect(instantText('2026-11-10T17:00:00Z').replace(/\u00a0/g, ' ')).toBe('10 Nov 2026 17:00 UTC')
    expect(instantText('2026-10-09T16:00:00Z')).toBe(at('09 Oct 2026', '16:00'))
    expect(instantText('2026-11-16T20:30:00Z')).toBe(at('16 Nov 2026', '20:30'))
    expect(instantText('2026-11-10T17:00:30Z')).toBe(at('10 Nov 2026', '17:00:30'))
    expect(instantText('2026-11-10T17:00:00.250Z')).toBe(at('10 Nov 2026', '17:00'))
    // An offset is read into UTC (01:00 in Manila on the 11th is 17:00 UTC on the 10th).
    expect(instantText('2026-11-11T01:00:00+08:00')).toBe(at('10 Nov 2026', '17:00'))
    // Never guessed: a bare date, an instant without a zone and a sentence stay as they are.
    for (const raw of ['2026-11-10', '2026-11-10T17:00:00', 'no release scheduled', '2026-02-30T17:00:00Z']) expect(instantText(raw)).toBe(raw)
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
    // An impossible month is no id (it once served a sum labelled 'undefined-2026').
    expect(derivationView('sum:line:corn:2026-13:2027-10', AS_OF)).toBeNull()
    expect(derivationView('sum:asset:wheat:2026-11:2027-00', AS_OF)).toBeNull()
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
    expect(book.hedges).toHaveLength(9) // Stage 8: the collar's two legs, the Jul call awaiting a signatory, the Dec call near expiry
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
    // The ZC futures (−103,125 USD) and, since Stage 8, the corn options of the demo (the collar, the Jul call awaiting a signatory is not counted, the Dec call): the sum of the counted corn legs' marks.
    const cornLegs = book.hedges.filter((h) => h.line === 'corn' && h.asset != null && (h.status === 'open' || h.status === 'approved'))
    expect(cornLegs.some((h) => h.id === 'DEMO-HG-0001' && Math.abs(h.mtmUsd! + 103_125) < 1e-6)).toBe(true)
    expect(exposure.hedgeMtmPhp).toBeCloseTo(cornLegs.reduce((s, h) => s + h.mtmPhp!, 0), 4)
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
    expect(book.approvals).toHaveLength(8)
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

  it('every hedge names the date of its mark (Stage 12, G5): the settle’s for a future or an option, the spot’s for the FX leg, the close date for a closed or expired leg, none without a mark', () => {
    const b = bookView(desk())
    const row = (id: string) => b.hedges.find((h) => h.id === id)!
    // a future and an option mark at the settle on or before the as-of: the date is that settle's own
    for (const id of ['DEMO-HG-0002', 'DEMO-HG-0003']) {
      const h = row(id)
      const settle = settleFor(h.root, h.contractMonth, b.asOf)
      expect(settle, id).not.toBeNull()
      expect(h.markDate, id).toBe(settle!.asOf.slice(0, 10))
      expect(h.markDate! <= b.asOf, id).toBe(true)
    }
    expect(row('DEMO-HG-0002').mark).toBe(settleFor('ZM', row('DEMO-HG-0002').contractMonth, b.asOf)!.price)
    // the FX leg marks at the as-of spot
    const fx = row('DEMO-HG-0004')
    expect(fx.root).toBe('USDPHP')
    expect(fx.mark).toBe(BSP)
    expect(fx.markDate).toBe(fxRate(b.asOf)!.asOf!.slice(0, 10))
    // a closed leg marks at its close, dated by its close date; undated, its mark carries no date
    const zm = getHedge('DEMO-HG-0002')!
    upsertHedge({ ...zm, id: 'PROBE-HG-MARKDATE', status: 'closed', closePrice: 288, closeDate: '2026-10-21', approvalId: null })
    upsertHedge({ ...zm, id: 'PROBE-HG-NODATE', status: 'closed', closePrice: 288, closeDate: null, approvalId: null })
    const after = bookView(desk())
    expect(after.hedges.find((h) => h.id === 'PROBE-HG-MARKDATE')).toMatchObject({ mark: 288, markDate: '2026-10-21', status: 'closed' })
    expect(after.hedges.find((h) => h.id === 'PROBE-HG-NODATE')).toMatchObject({ mark: 288, markDate: null })
    // dated again, so the soybean meal MTM row the undated close withholds is served to the tests after this one
    upsertHedge({ ...zm, id: 'PROBE-HG-NODATE', status: 'closed', closePrice: 288, closeDate: '2026-10-21', approvalId: null })
    // an expired option without a close price marks at 0, dated by its close date
    const zw = getHedge('DEMO-HG-0003')!
    upsertHedge({ ...zw, id: 'PROBE-HG-EXPIRED-DATE', status: 'expired', closePrice: null, closeDate: '2026-10-30', approvalId: null })
    expect(bookView(desk()).hedges.find((h) => h.id === 'PROBE-HG-EXPIRED-DATE')).toMatchObject({ mark: 0, markDate: '2026-10-30' })
  })

  it('every overview line carries the spans its breach count reads (Stage 12, G2): the ladder’s months and its breaching months among the first 12', () => {
    const o = overviewView(desk())
    const book = bookView(desk())
    let checked = 0
    for (const r of o.rows)
      for (const l of r.lines) {
        const ladder = book.ladders.find((x) => x.commodity === l.line)
        if (l.coverage == null || !ladder) {
          expect(l.ladderMonths ?? null, l.line).toBeNull()
          continue
        }
        expect(l.ladderMonths, l.line).toBe(ladder.cells.length)
        expect(l.next12mBreaches, l.line).toBe(ladder.cells.slice(0, 12).filter((c) => c.breaches.length > 0).length)
        expect(l.coverage.breaches, l.line).toBe(ladder.summary.breaches)
        checked++
      }
    expect(checked).toBeGreaterThan(0)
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

// ---------------------------------------------------------------------------
// outlookView (Stage 8): hand-built ZC bars, backtest and live RESULTs stored through
// forecast/repo.ts storeResult, budgets, ENSO, WASDE stocks-to-use — every state and the promoted
// method per horizon, asserted by value (strip, history, quantiles, landed transform).
// ---------------------------------------------------------------------------

const O_AS_OF = '2026-11-11'
const ZC_TF = UNIVERSE.corn.tonneFactor!
const H12 = Array.from({ length: HORIZONS }, (_, i) => i + 1)
const LIVE_ORIGIN = '2026-10-31'
const LAST_OBSERVED = '2026-10'
/** The 30 backtest origins, 2024-04-30 … 2026-09-30. */
const BT_ORIGINS = monthRange('2024-04', 30).map(monthEnd)
/** Every close of a month's covering contract (¢/bu): 400 + months since 2018-01; the month's target is that × the tonne factor. */
const zcClose = (month: string): number => 400 + (Number(month.slice(0, 4)) - 2018) * 12 + Number(month.slice(5, 7)) - 1
const yOf = (month: string): number => zcClose(month) * ZC_TF
/** The forward contracts' closes on 2026-10-30, the strip at the 2026-10-31 origin (ZCZ26's own is October's 505). */
const STRIP_CLOSES: Record<string, number> = { ZCH27: 460, ZCK27: 465, ZCN27: 470, ZCU27: 475, ZCZ27: 480 }
/** The strip expected at h = 1..12 from that origin, by the covering contract of each target month (tradingCoverMonth). */
const EXPECTED_STRIP = [505, 505, 460, 460, 460, 465, 465, 470, 470, 475, 475, 480].map((c) => c * ZC_TF)
const PARAMS: ForecastParams = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures', 'ets', 'ensemble'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const MANIFEST: InputManifest = { targetSource: 'contract_settles', firstOrigin: BT_ORIGINS[0], originCount: { 1: 30 }, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
const ENV = { interpreter: 'C:/Python313/python.exe', mode: 'lite' as const, versions: { statsmodels: '0.14.6', xgboost: '3.1.3' } }
const OFFSET: Partial<Record<ForecastMethodId, number>> = { naive: 0, futures: 1, ets: -1, ensemble: 0.5 }
const BENCH: Partial<Record<MetricId, ForecastMethodId>> = { rrmse_futures: 'futures', dm_p_futures: 'futures', skill_naive: 'naive', dm_p_naive: 'naive' }

/** Seven quantiles around a value; tau 0.5 sits 0.5 above it, so a P50 read off the point would show. */
const qs = (v: number): Partial<Record<QuantileKey, number>> => ({ '0.05': v - 10, '0.1': v - 8, '0.25': v - 4, '0.5': v + 0.5, '0.75': v + 4, '0.9': v + 8, '0.95': v + 10 })
/**
 * A backtest point's quantiles: qs(v) with the 5–95 % pair at ±(10 + h) for futures and ±(8 + h) for
 * the other methods, 30 wider on a target month beyond the data — so the reliability band pins its
 * method, its horizon and its population (futures at h6: 16 over the 25 scored targets, 21 over all 30
 * points; ets 14, futures at h5 15, at h7 17).
 */
function btQs(method: ForecastMethodId, h: number, target: string, v: number): Partial<Record<QuantileKey, number>> {
  const w = (method === 'futures' ? 10 : 8) + h + (target > LAST_OBSERVED ? 30 : 0)
  return { ...qs(v), '0.05': v - w, '0.95': v + w }
}
const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })

/** ZC: five closes (the 3rd … 7th) of each month's covering contract from `from` through 2026-10 (three in a `thin` month: a gap), one November bar completing October, and the strip closes on 2026-10-30. */
function seedZc(from = '2018-01', thin: readonly string[] = []): void {
  const rows = []
  for (let m = from; m <= LAST_OBSERVED; m = addMonths(m, 1)) {
    const symbol = contractSymbol('ZC', tradingCoverMonth('ZC', m))
    for (const day of thin.includes(m) ? [3, 4, 5] : [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, zcClose(m)))
  }
  rows.push(bar('ZCZ26', '2026-11-02', 999))
  for (const [symbol, close] of Object.entries(STRIP_CLOSES)) rows.push(bar(symbol, '2026-10-30', close))
  upsertContractBars(rows)
}

/** SB the same way from 2018-12 (95 months through 2026-10: the sugar history of the demo database). */
function seedSb(): void {
  const rows = []
  for (let m = '2018-12'; m <= LAST_OBSERVED; m = addMonths(m, 1)) {
    const symbol = contractSymbol('SB', tradingCoverMonth('SB', m))
    for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, 20))
  }
  rows.push(bar(contractSymbol('SB', tradingCoverMonth('SB', '2026-11')), '2026-11-02', 20))
  upsertContractBars(rows)
}

/** A backtest point: the observed target plus the method's offset (the last observed value beyond the data); futures at h6 misses December 2024 high and December 2025 low, outside its 5–95 % band. */
function btValue(method: ForecastMethodId, origin: string, h: number): number {
  const target = addMonths(origin, h)
  const base = target <= LAST_OBSERVED ? yOf(target) : yOf(LAST_OBSERVED)
  if (method === 'futures' && h === 6 && target === '2024-12') return base - 20
  if (method === 'futures' && h === 6 && target === '2025-12') return base + 25
  return base + (OFFSET[method] ?? 0)
}
const btPoints = (methods: readonly ForecastMethodId[] = PARAMS.methods): ForecastPoint[] =>
  methods.flatMap((method) =>
    BT_ORIGINS.flatMap((origin) =>
      H12.map((h) => {
        const v = btValue(method, origin, h)
        return { method, origin, horizon: h, targetMonth: `${addMonths(origin, h)}-01`, point: v, quantiles: btQs(method, h, addMonths(origin, h), v), window: 'expanding' as const, clean: true }
      }),
    ),
  )

const sc = (method: ForecastMethodId, at: number | HorizonBucket, metric: MetricId, value: number | null, n: number, ci: [number, number] | null = null, regime: string | null = null): ForecastScore => ({
  method,
  window: 'expanding',
  horizon: typeof at === 'number' ? at : null,
  bucket: typeof at === 'number' ? horizonBucketOf(at)! : at,
  metric,
  value,
  ciLo: ci?.[0] ?? null,
  ciHi: ci?.[1] ?? null,
  n,
  benchmark: regime == null ? (BENCH[metric] ?? null) : null,
  regime,
})

/**
 * The score rows of the backtest. ets passes the gate at h1–3 (rRMSE 0.9, DM p 0.05, ≥ 28 origins) and
 * fails beyond; the ensemble has the lowest rRMSE at h3 (0.85) but fails DM there (0.3) — the
 * validation-vs-promotion disagreement; scored origins at h are 31 − h (25 at h6). `etsPasses: false`
 * fails ets everywhere (futures wins), `n` sets every count (below 24: the gate is untested), and
 * `etsHorizonDm` replaces ets's DM/HLN p on the h1–3 HORIZON rows only (the bucket rows keep 0.04).
 */
function btScores(o: { etsPasses?: boolean; n?: number; etsHorizonDm?: number } = {}): ForecastScore[] {
  const etsPasses = o.etsPasses ?? true
  const out: ForecastScore[] = []
  for (const h of H12) {
    const n = o.n ?? 31 - h
    const etsGood = etsPasses && h <= 3
    const [er, ed, eci]: [number, number, [number, number]] = h === 3 ? [0.85, 0.3, [0.8, 0.9]] : h <= 2 ? [0.95, 0.2, [0.9, 1]] : [1.05, 0.5, [1, 1.1]]
    out.push(
      ...[sc('futures', h, 'rrmse_futures', 1, n, [1, 1]), sc('futures', h, 'dm_p_futures', null, n), sc('futures', h, 'skill_naive', 0.05, n, [0.01, 0.09]), sc('futures', h, 'dm_p_naive', 0.2, n)],
      ...[sc('futures', h, 'rmse', 8, n), sc('futures', h, 'cov80', 0.75, n), sc('futures', h, 'crps', 6, n)],
      ...[sc('naive', h, 'rrmse_futures', 1.05, n, [1, 1.1]), sc('naive', h, 'dm_p_futures', 0.3, n), sc('naive', h, 'skill_naive', 0, n), sc('naive', h, 'rmse', 8.4, n), sc('naive', h, 'cov80', 0.7, n), sc('naive', h, 'crps', 7, n)],
      ...[sc('ets', h, 'rrmse_futures', etsGood ? 0.9 : 1.1, n, etsGood ? [0.82, 0.98] : [1.02, 1.18]), sc('ets', h, 'dm_p_futures', etsGood ? (o.etsHorizonDm ?? 0.05) : 0.4, n), sc('ets', h, 'skill_naive', 0.1, n, [0.02, 0.18])],
      ...[sc('ets', h, 'rmse', 7.5, n), sc('ets', h, 'cov80', 0.8, n), sc('ets', h, 'crps', 5.5, n)],
      ...[sc('ensemble', h, 'rrmse_futures', er, n, eci), sc('ensemble', h, 'dm_p_futures', ed, n), sc('ensemble', h, 'skill_naive', 0.08, n, [0.01, 0.15]), sc('ensemble', h, 'dm_p_naive', 0.12, n)],
      ...[sc('ensemble', h, 'rmse', 7.8, n), sc('ensemble', h, 'cov80', 0.78, n), sc('ensemble', h, 'crps', 5.8, n)],
    )
  }
  const originsOf: Record<HorizonBucket, number> = { h1: 30, 'h1-3': 28, 'h4-6': 25, 'h7-12': 19, all: 19 }
  for (const b of HORIZON_BUCKET_IDS) {
    const nd = o.n ?? originsOf[b]
    const np = o.n ?? 87
    const early = b === 'h1' || b === 'h1-3'
    const etsGood = etsPasses && early
    const rows = (method: ForecastMethodId, rr: number, ci: [number, number], dm: number | null, crps: number, cov80: number, cov90: number, w90: number, hit: number, pt: number | null, mae: number): ForecastScore[] => [
      sc(method, b, 'rrmse_futures', rr, np, ci),
      sc(method, b, 'dm_p_futures', dm, nd),
      sc(method, b, 'crps', crps, np),
      sc(method, b, 'cov80', cov80, np),
      sc(method, b, 'cov90', cov90, np),
      sc(method, b, 'winkler90', w90, np),
      sc(method, b, 'dir_acc', hit, np),
      sc(method, b, 'pt_p', pt, np),
      sc(method, b, 'mae', mae, np),
    ]
    out.push(
      ...rows('futures', 1, [1, 1], null, 6, 0.75, 0.86, 44, 0.5, 0.5, 6),
      ...rows('naive', 1.05, [1, 1.1], 0.3, 7, 0.7, 0.82, 49, 0.5, null, 6.5),
      ...rows('ets', etsGood ? 0.9 : 1.1, etsGood ? [0.84, 0.97] : [1.02, 1.18], etsGood ? 0.04 : 0.4, 5.4, 0.8, 0.9, 40, 0.56, 0.08, 5.8),
      ...rows('ensemble', early ? 0.92 : 1.04, early ? [0.88, 0.97] : [1, 1.08], early ? 0.25 : 0.5, 5.7, 0.78, 0.88, 41, 0.58, 0.03, 6),
    )
  }
  out.push(sc('ensemble', 'all', 'mae', 9.1, 120, null, 'el_nino'), sc('ensemble', 'all', 'mae', 7.2, 90, null, 'la_nina'), sc('ensemble', 'all', 'mae', 6.5, 60, null, 'neutral'))
  return out
}

const FVA: FvaStep[] = [
  { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 9, deltaVsPrev: null, n: 87 },
  { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 8, deltaVsPrev: -1, n: 87 },
  { bucket: 'h1-3', step: 'stat', metric: 'mae', value: 7.5, deltaVsPrev: -0.5, n: 87 },
  { bucket: 'h1-3', step: 'ml', metric: 'mae', value: 7.75, deltaVsPrev: 0.25, n: 87 },
  { bucket: 'h1-3', step: 'ensemble', metric: 'mae', value: 7.5, deltaVsPrev: -0.25, n: 87 },
]

/** A RESULT JSON as ml/procurement/run.py writes it (facts §4), for a line's price_usd (corn unless given). */
function resultJson(kind: 'backtest' | 'forecast', over: Record<string, unknown> = {}, line: ProcCommodityId = 'corn'): Record<string, unknown> {
  return {
    kind,
    commodity: line,
    target: 'price_usd',
    params: PARAMS,
    env: ENV,
    dataThrough: '2026-10-30',
    manifest: { ...MANIFEST, commodity: line, target: 'price_usd', unit: 'USD/t', lastMonth: `${LAST_OBSERVED}-01`, gaps: [], notes: [] },
    points: [],
    scores: [],
    tests: [],
    fva: [],
    runtimeSec: 1,
    warnings: [],
    ...over,
  }
}

/** Store a backtest RESULT under a new run (storeResult, the orchestration's one path); returns the run id. */
function storeBacktest(o: { line?: ProcCommodityId; scores?: ForecastScore[] } = {}): number {
  const line = o.line ?? 'corn'
  const id = createRun({ kind: 'backtest', commodity: line, target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: '2026-11-10T09:00:00Z' })
  storeResult(id, resultJson('backtest', { points: btPoints(), scores: o.scores ?? btScores(), fva: FVA }, line), { resultPath: `data/procurement/test/${line}/backtest_price_usd.json`, summary: null, finishedAt: '2026-11-10T09:05:00Z' })
  return id
}

/** backtest.py's warning when the series reaches 96 months and its one candidate origin cannot be scored yet (ml/procurement/backtest.py). */
const NO_ORIGIN_W = 'no backtest origin yet: the series has 96 months, and the first candidate origin is scored at h = 1 once the month after it is observed'

/**
 * A SUCCEEDED corn backtest that stored no row — the RESULT backtest.py answers on exactly 96 months —
 * with `manifest` over the echoed hand-off manifest and the summary the orchestration writes; returns the run id.
 */
function storeEmptyBacktest(manifest: Record<string, unknown>, warnings: string[]): number {
  const id = createRun({ kind: 'backtest', commodity: 'corn', target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: '2026-11-10T09:00:00Z' })
  const json = resultJson('backtest', { warnings })
  storeResult(id, { ...json, manifest: { ...(json.manifest as Record<string, unknown>), ...manifest } }, {
    resultPath: 'data/procurement/test/corn/backtest_price_usd.json',
    summary: { methods: PARAMS.methods, origins: 0, warnings, bestByBucket: {} },
    finishedAt: '2026-11-10T09:01:00Z',
  })
  return id
}

/** A live vintage's value: the origin month's target + 3·h + twice the method's offset. */
const liveValue = (method: ForecastMethodId, origin: string, h: number): number => yOf(origin.slice(0, 7)) + 3 * h + 2 * (OFFSET[method] ?? 0)

/** Store a forecast RESULT (the live vintages of one origin) under a new 'live' run of a line (corn unless given); returns the run id. */
function storeLive(origin: string, methods: readonly ForecastMethodId[], at: string, line: ProcCommodityId = 'corn'): number {
  const id = createRun({ kind: 'live', commodity: line, target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: at })
  const points = methods.flatMap((method) =>
    H12.map((h) => {
      const v = liveValue(method, origin, h)
      return { method, origin, horizon: h, targetMonth: `${addMonths(origin, h)}-01`, point: v, quantiles: qs(v), window: 'live' as const, clean: true }
    }),
  )
  storeResult(id, resultJson('forecast', { points, dataThrough: origin === LIVE_ORIGIN ? '2026-10-30' : `${origin.slice(0, 7)}-07` }, line), {
    resultPath: `data/procurement/test/${line}/forecast_price_usd.json`,
    summary: null,
    live: { modelVersion: (m) => `${m}@lite#p7`, inputHash: `sha256:inputs-${origin}`, createdAt: at },
    finishedAt: at,
  })
  return id
}

const wasdeStu = (vintage: string, pubTimestamp: string, effectiveDate: string, value: number): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey: 'WASDE:Corn:United States:StocksToUse',
  effectiveDate,
  pubTimestamp,
  vintage,
  value,
  unit: 'ratio',
  meta: {},
})

/** ENSO (ASO 2026 usable from 2026-11-10, JAS before), a RONI for ASO, and corn stocks-to-use: five visible new-crop vintages rising to 0.18 and a later one at 0.05 that is not visible on 2026-11-11. */
function seedRegime(): void {
  upsertSeries('ENSO_ONI', [{ date: '2026-08-01', value: 2.3 }, { date: '2026-09-01', value: 2.5 }], 'noaa')
  upsertSeries('ENSO_RONI', [{ date: '2026-09-01', value: 1.97 }], 'noaa')
  const vintages: [string, string, number][] = [
    ['670', '2026-04-09T16:00:00Z', 0.1],
    ['671', '2026-05-12T16:00:00Z', 0.12],
    ['672', '2026-06-11T16:00:00Z', 0.14],
    ['673', '2026-07-11T16:00:00Z', 0.16],
    ['674', '2026-08-12T16:00:00Z', 0.18],
    ['678', '2026-12-10T17:00:00Z', 0.05],
  ]
  upsertReleases(vintages.flatMap(([v, at, value]) => [wasdeStu(v, at, '2025-09-01', 0.3), wasdeStu(v, at, '2026-09-01', value)]))
}

/** PHP/t budget rows of corn for the 12 forecast months (21,000 + 10·i), set before the as-of. */
function seedBudgets(): number[] {
  const months = monthRange('2026-11', 12)
  const php = months.map((_, i) => 21_000 + 10 * i)
  upsertBudgets(months.map((month, i) => ({ id: `B-T-corn-${month}`, fiscalYear: Number(month.slice(0, 4)), version: 1, commodity: 'corn', month, budgetUsdT: 330, budgetPhpT: php[i], fxAssumption: 63.65, components: null, setAt: '2026-11-01T00:00:00Z', setBy: 'system', tag: 'live' })))
  return php
}

/** The landed value the view must serve: FOB = the contract price + the policy's US basis (50), the US route's legs for the month, the budget rate. */
function landedOf(month: string, usdT: number, asOf = O_AS_OF): number {
  const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month, asOf, fxKind: 'budget', price: { basis: 'fob', value: usdT + 50, currency: 'USD' } })
  expect(r.input?.fx.kind).toBe('budget')
  return landedCost(r.input!).effectiveCostPhpT
}

const deskO = (asOf = O_AS_OF) => ({ asOf, persona: 'desk' as const })
const slotOf = (fan: { dates: string[] }, month: string): number => fan.dates.indexOf(month)
const notesOf = (v: OutlookView): string[] => v.provenance.note!.split(' · ')
/** The gate sentences of a fan that shows the futures benchmark at every horizon. */
const FUTURES_WINS = 'No model beats the futures strip at any horizon (promotion gate: rRMSE vs futures < 1, DM/HLN p < 0.10, at least 24 scored origins): the fan is the futures-implied benchmark with its own bands'
const GATE_UNTESTED = 'The promotion gate is untested at every horizon (fewer than 24 scored origins or no evidence): the fan is the futures-implied benchmark with its own bands'
const FAILED_THEN_UNTESTED = 'No model passes the promotion gate at any horizon: futures wins at h1–h7; h8–h12 are untested (fewer than 24 scored origins or no evidence) — the fan is the futures-implied benchmark with its own bands'

describe('outlookView (Stage 8)', () => {
  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
  })

  it('a stored backtest and live vintage: the promoted method per horizon (ets at h1–3, the futures benchmark elsewhere), the fan, the strip and the landed transform by value', () => {
    seedZc()
    seedRegime()
    const budgets = seedBudgets()
    const runId = storeBacktest()
    storeLive('2026-09-30', ['futures', 'ets'], '2026-10-05T08:00:00Z')
    const liveRun = storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const v: OutlookView = outlookView('corn', deskO())

    // The gate the fan follows, from the stored rows: ets passes at h1–3, nothing beats futures beyond.
    const promoted = promotedByHorizon(runId)
    expect(H12.map((h) => promoted[h])).toEqual(['ets', 'ets', 'ets', ...Array<string>(9).fill('futures')])
    expect(validationByHorizon(runId)[3]).toBe('failed') // the ensemble's lower rRMSE fails DM at h3; ets, which passed, is shown
    expect(v).toMatchObject({ persona: 'desk', authenticated: false, asset: 'corn', line: 'corn', asOf: O_AS_OF, origin: '2026-10', dataThrough: '2026-10-30', runId, ensembleVersion: 'ensemble@lite#p7', emptyReason: null })
    expect(v.validation).toBe('passed')
    // h7-12 and all: only 19 origins are scored at every horizon of the bucket (the DM row's n), below 24 — untested, not failed
    expect(v.validationByBucket).toEqual({ h1: 'passed', 'h1-3': 'passed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' })
    expect(v.validationByBucket).toEqual(validationByBucket(runId))

    // The USD/t fan: six observed months to the origin, then the 12 target months; values placed by target month.
    const usd = v.fans.usdT!
    expect(usd.dates).toEqual([...monthRange('2026-05', 6), ...monthRange('2026-11', 12)])
    expect(usd.unit).toBe('USD/t (ZC contract covering the month)')
    usd.history.slice(0, 6).forEach((x, i) => expect(x).toBeCloseTo(yOf(usd.dates[i]), 9))
    expect(usd.history.slice(6)).toEqual(Array(12).fill(null))
    for (const h of H12) {
      const method: ForecastMethodId = h <= 3 ? 'ets' : 'futures'
      const p = liveValue(method, LIVE_ORIGIN, h)
      const i = slotOf(usd, addMonths(LAST_OBSERVED, h))
      expect(usd.forecast.p50[i], `p50 h${h}`).toBeCloseTo(p + 0.5, 9) // tau 0.5, not the point
      expect(usd.forecast.p10[i]).toBeCloseTo(p - 8, 9)
      expect(usd.forecast.p25[i]).toBeCloseTo(p - 4, 9)
      expect(usd.forecast.p75[i]).toBeCloseTo(p + 4, 9)
      expect(usd.forecast.p90[i]).toBeCloseTo(p + 8, 9)
      expect(usd.futuresStrip![i], `strip h${h}`).toBeCloseTo(EXPECTED_STRIP[h - 1], 9)
    }
    expect(usd.forecast.p50.slice(0, 6)).toEqual(Array(6).fill(null))
    expect(usd.futuresStrip!.slice(0, 6)).toEqual(Array(6).fill(null))
    expect(usd.budget).toBeNull() // the budget rows store a landed DDP-mill USD/t, never the contract price
    let hit = 0
    let n = 0
    for (const h of H12) {
      const [cov, count] = h <= 3 ? [0.8, 31 - h] : [0.75, 31 - h]
      hit += Math.round(cov * count)
      n += count
    }
    expect(usd.realisedCoverage80).toEqual({ hit, n })
    expect(usd.realisedCoverage80).toEqual({ hit: 225, n: 294 })

    // The landed fan: every value through the landed-cost formula at the US budget origin and the budget rate.
    const landed = v.fans.landedPhpT!
    expect(landed.unit).toBe('PHP/t landed (budget origin, legs as stored, FX at the budget rate) — Modeled')
    expect(landed.dates).toEqual(usd.dates)
    for (const [i, month] of usd.dates.entries()) {
      for (const k of ['p10', 'p50', 'p90'] as const) {
        const x = usd.forecast[k][i]
        if (x == null) expect(landed.forecast[k][i]).toBeNull()
        else expect(landed.forecast[k][i]!).toBeCloseTo(landedOf(month, x), 6)
      }
      if (usd.history[i] != null) expect(landed.history[i]!).toBeCloseTo(landedOf(month, usd.history[i]!), 6)
      if (usd.futuresStrip![i] != null) expect(landed.futuresStrip![i]!).toBeCloseTo(landedOf(month, usd.futuresStrip![i]!), 6)
    }
    const i6 = slotOf(usd, '2027-04')
    expect(landed.forecast.p10[i6]!).toBeLessThan(landed.forecast.p50[i6]!)
    expect(landed.forecast.p50[i6]!).toBeLessThan(landed.forecast.p90[i6]!)
    expect(landed.budget).toBeCloseTo(budgets.reduce((s, x) => s + x, 0) / 12, 9)
    expect(landed.realisedCoverage80).toEqual(usd.realisedCoverage80)
    expect(v.provenance.modeled).toBe(true)

    // Leaderboard (h1–3 rows): lowest rRMSE first; futures 1 by definition; n = the DM row's origins.
    expect(v.leaderboard.map((r) => r.method)).toEqual(['ets', 'ensemble', 'futures', 'naive'])
    expect(v.leaderboard[0]).toMatchObject({ method: 'ets', family: 'stat', rrmseVsFutures: 0.9, ci: [0.84, 0.97], coverage80: 0.8, coverage90: 0.9, winkler90: 40, hitRate: 0.56, ptP: 0.08, dmP: 0.04, n: 28, cleanWindow: true })
    expect(v.leaderboard[0].crpsSkill).toBeCloseTo(0.1, 12)
    expect(v.leaderboard[0].licence).toMatch(/statsmodels/)
    expect(v.leaderboard[2]).toMatchObject({ method: 'futures', family: 'futures', rrmseVsFutures: 1, ci: null, crpsSkill: 0, dmP: null, n: 28, licence: 'n/a' })
    expect(v.leaderboard[3]).toMatchObject({ method: 'naive', family: 'naive', rrmseVsFutures: 1.05 })
    expect(v.leaderboard[3].crpsSkill).toBeCloseTo(1 - 7 / 6, 12)

    // Skill grids: four, the ensemble per horizon of the one line with a run.
    expect(v.skill.map((g) => `${g.benchmark}/${g.metric}`)).toEqual(['futures/rrmse', 'futures/crps_skill', 'naive/rrmse', 'naive/crps_skill'])
    expect(v.skill.every((g) => g.cells.length === 12 && g.cells.every((c) => c.line === 'corn' && c.target === 'price_usd'))).toBe(true)
    expect(v.skill[0].cells[2]).toEqual({ line: 'corn', target: 'price_usd', h: 3, value: 0.85, ciLow: 0.8, ciHigh: 0.9, dmP: 0.3, n: 28 })
    const naiveH1 = v.skill[2].cells[0]
    expect(naiveH1).toMatchObject({ h: 1, dmP: 0.12, n: 30 })
    expect(naiveH1.value).toBeCloseTo(0.92, 12) // 1 − skill_naive
    expect(naiveH1.ciLow).toBeCloseTo(0.85, 12) // 1 − the upper end
    expect(naiveH1.ciHigh).toBeCloseTo(0.99, 12)
    expect(v.skill[1].cells[4]).toMatchObject({ h: 5, ciLow: null, ciHigh: null, dmP: 0.5, n: 26 })
    expect(v.skill[1].cells[4].value).toBeCloseTo(1 - 5.8 / 6, 12)
    expect(v.skill[3].cells[11].value).toBeCloseTo(1 - 5.8 / 7, 12)

    expect(v.fva).toEqual(FVA)

    // Hedgehog: 29 backtest vintages + 2 live (the live 2026-09 replaces the backtest one), P50 of the method shown at each h.
    expect(v.hedgehog.vintages.map((x) => x.origin)).toEqual([...monthRange('2024-04', 29), '2026-09', '2026-10'])
    expect(v.hedgehog.dates).toEqual(monthRange('2024-05', 42))
    const hh = (origin: string, month: string) => v.hedgehog.vintages.find((x) => x.origin === origin)!.values[v.hedgehog.dates.indexOf(month)]
    expect(hh('2026-09', '2026-10')).toBeCloseTo(liveValue('ets', '2026-09-30', 1) + 0.5, 9) // live, not the backtest point
    expect(hh('2026-09', '2027-01')).toBeCloseTo(liveValue('futures', '2026-09-30', 4) + 0.5, 9)
    expect(hh('2026-08', '2026-09')).toBeCloseTo(btValue('ets', '2026-08-31', 1) + 0.5, 9)
    expect(hh('2026-08', '2027-08')).toBeCloseTo(btValue('futures', '2026-08-31', 12) + 0.5, 9)
    expect(hh('2026-08', '2026-08')).toBeNull()
    expect(v.hedgehog.realised[v.hedgehog.dates.indexOf('2026-10')]).toBeCloseTo(yOf('2026-10'), 9)
    expect(v.hedgehog.realised[v.hedgehog.dates.indexOf('2026-11')]).toBeNull()

    // Reliability at h6 for the method shown there (futures): the stored rmse, the band half-width and the December misses.
    expect(v.reliability).toMatchObject({ sentence: 'At h = 6 (Futures-implied strip) the 90 % band is ±$16/t over the 25 scored targets (RMSE $8/t); 1 of 2 years ended above it and 1 below (December outcomes)', rmse: 8, h: 6, yearsAbove: 1, yearsBelow: 1 })
    // band90 = the mean (q0.95 − q0.05) / 2 of the futures h6 points whose target month is observed — not of every h6 point
    const halfWidths = (scoredOnly: boolean): number[] =>
      btPoints(['futures'])
        .filter((p) => p.horizon === 6 && (!scoredOnly || monthOf(p.targetMonth) <= LAST_OBSERVED))
        .map((p) => (p.quantiles['0.95']! - p.quantiles['0.05']!) / 2)
    const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length
    expect(halfWidths(true)).toHaveLength(25)
    expect(mean(halfWidths(false))).toBeCloseTo(21, 9) // the five unscored targets are wider: averaging every point would read 21
    expect(v.reliability.band90).toBeCloseTo(mean(halfWidths(true)), 9)
    expect(v.reliability.band90).toBeCloseTo(16, 9) // futures (10 + h), at h = 6, over the scored targets
    expect(v).toMatchObject({ scoredOrigins: 25, requiredOrigins: 24, trackRecordBuilding: false })

    // Regime: the ENSO season usable on the as-of, the stocks-to-use tercile, the release states, the ensemble's error by phase.
    expect(v.regime.enso).toBe('El Niño · very strong (ONI +2.5, RONI +1.97, ASO 2026)')
    expect(v.regime.stocksToUseTercile).toBe('high') // 0.18 tops the five visible new-crop vintages; the later 0.05 is not visible
    // Each release instant reads as a date, time and zone on the page, never a raw ISO instant.
    expect(v.regime.flags).toEqual([`WASDE: WASDE-677 out ${at('10 Nov 2026', '17:00')}; next WASDE-678 ${at('10 Dec 2026', '17:00')}`, `COT: no earlier release in the calendar; next COT (positions as of 10-Nov-2026) ${at('16 Nov 2026', '20:30')}`])
    expect(v.regime.errorByRegime).toEqual([
      { regime: 'El Niño', mae: 9.1, n: 120 },
      { regime: 'La Niña', mae: 7.2, n: 90 },
      { regime: 'Neutral', mae: 6.5, n: 60 },
    ])

    // Provenance: the runs, the lite-mode sentence first, the gate wording, the landed legs and the hedgehog's two kinds of vintage.
    expect(v.provenance.source).toMatch(new RegExp(`^proc_forecast_runs #${runId} \\(backtest 2024-04 → 2026-09, expanding window\\) · live vintage 2026-10 \\(run #${liveRun}\\)`))
    expect(v.provenance.asOf).toBe('2026-10-30')
    const notes = v.provenance.note!.split(' · ')
    expect(notes[0]).toBe(OUTLOOK_LITE_NOTE)
    expect(notes).toContain('The fan shows a model where it passed the promotion gate — ets at h1, ets at h2, ets at h3 — and the futures-implied benchmark at every other horizon')
    expect(notes).toContain('h3: ensemble has the lowest rRMSE vs futures (0.85) but fails the gate (DM/HLN p 0.3, n 28); ets, which passed, is shown')
    expect(notes.some((s) => /^USD\/t fan: no budget line — the budget rows store a landed DDP-mill USD\/t/.test(s))).toBe(true)
    expect(notes.some((s) => /^landed PHP\/t fan: the US route, FOB = the contract price \+ the policy basis 50 USD\/t .*FX at the budget rate 63\.6507 PHP\/USD \(12M forward-strip average as of 2026-11-06\)/.test(s))).toBe(true)
    expect(notes).toContain('hedgehog: 29 backtest vintages (expanding window, origins 2024-04 → 2026-08) and 2 live vintages, origins 2026-09 → 2026-10, each the P50 path of the method the fan shows at each horizon; a live vintage replaces the backtest one of its origin')
    expect(notes).toContain('stocks-to-use: US 0.18 in the vintage of 2026-08-12, the high tercile of 5 visible vintages')
    expect(notes.some((s) => s.startsWith(OUTLOOK_NO_LIVE_NOTE))).toBe(false)
    // the runs read are not newer than the as-of day (backtest finished 2026-11-10, live vintage created 2026-11-05): nothing to disclose
    expect(notes.some((s) => s.startsWith('the forecast runs are the latest stored'))).toBe(false)
  })

  it('no live vintage yet: both fans null with the reason in the note, the scorecard, hedgehog and reliability still served', () => {
    seedZc()
    const runId = storeBacktest()
    const v = outlookView('corn', deskO())
    expect(v.fans).toEqual({ usdT: null, landedPhpT: null })
    expect(v.emptyReason).toBeNull() // the scorecard stays on the page
    // the command names the run line: npm run proc:forecast alone forecasts the default lines only
    expect(notesOf(v)).toContain(`${OUTLOOK_NO_LIVE_NOTE} -- line=corn`)
    expect(v.provenance.modeled).toBe(false)
    expect(v).toMatchObject({ runId, origin: '2026-10', dataThrough: '2026-10-30', ensembleVersion: null, validation: 'passed', scoredOrigins: 25, trackRecordBuilding: false })
    expect(v.leaderboard).toHaveLength(4)
    expect(v.hedgehog.vintages).toHaveLength(30)
    expect(v.reliability.rmse).toBe(8)
    // no ENSO stored, no stocks-to-use vintage: said, never guessed — with the data job that stores ENSO, not a build stage
    expect(v.regime.enso).toBe(`no ENSO series stored — ${DRIVER_FIX}`)
    expect(v.regime.enso).not.toMatch(/Stage/)
    expect(v.regime.stocksToUseTercile).toBeNull()
    expect(v.provenance.note).toMatch(/stocks-to-use tercile: 0 visible vintages of WASDE:Corn:United States:StocksToUse at the start of 2026-11-11 \(three are needed\)/)
  })

  it('a promoted method without a live vintage falls back to the futures vintage at those horizons, said in the note', () => {
    seedZc()
    storeBacktest()
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    const usd = v.fans.usdT!
    for (const h of H12) expect(usd.forecast.p50[slotOf(usd, addMonths(LAST_OBSERVED, h))]).toBeCloseTo(liveValue('futures', LIVE_ORIGIN, h) + 0.5, 9)
    expect(v.provenance.note).toMatch(/no live vintage of the promoted method at h1 \(ets\), h2 \(ets\), h3 \(ets\) for origin 2026-10: the futures benchmark's live vintage is shown there/)
    // the coverage counts the method actually shown: futures at every horizon
    expect(usd.realisedCoverage80).toEqual({ hit: H12.reduce((s, h) => s + Math.round(0.75 * (31 - h)), 0), n: H12.reduce((s, h) => s + 31 - h, 0) })
  })

  it('no model passes at any horizon: the fan is the futures benchmark, and the note says futures wins only where the gate was tested — the untested horizons are named apart', () => {
    seedZc()
    const runId = storeBacktest({ scores: btScores({ etsPasses: false }) })
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(Object.values(promotedByHorizon(runId))).toEqual(Array(12).fill('futures'))
    // 31 − h origins at h: 24 at h7, 23 at h8 — failed through h7, untested beyond
    expect(H12.map((h) => validationByHorizon(runId)[h])).toEqual([...Array<string>(7).fill('failed'), ...Array<string>(5).fill('untested')])
    expect(v.validation).toBe('failed')
    expect(v.validationByBucket['h1-3']).toBe('failed')
    const usd = v.fans.usdT!
    for (const h of H12) expect(usd.forecast.p50[slotOf(usd, addMonths(LAST_OBSERVED, h))]).toBeCloseTo(liveValue('futures', LIVE_ORIGIN, h) + 0.5, 9)
    expect(notesOf(v)).toContain(FAILED_THEN_UNTESTED)
    expect(notesOf(v)).not.toContain(FUTURES_WINS) // never a futures win at a horizon the gate did not test
    expect(v.leaderboard.map((r) => r.method)).toEqual(['ensemble', 'futures', 'naive', 'ets'])
  })

  it('futures wins at every horizon only when every horizon failed; a headline bucket that passes pooled while no single horizon does is said beside the fan', () => {
    seedZc()
    const failed = storeBacktest({ scores: btScores({ etsPasses: false, n: 30 }) })
    expect(Object.values(validationByHorizon(failed))).toEqual(Array(12).fill('failed'))
    const all = outlookView('corn', deskO())
    expect(all.validation).toBe('failed')
    expect(notesOf(all)).toContain(FUTURES_WINS)
    expect(notesOf(all).some((s) => /pooled/.test(s))).toBe(false)

    useTestDb()
    seedZc()
    // ets fails DM/HLN at h1, h2 and h3 one by one (p 0.2) but passes on the h1–3 bucket's pooled row (p 0.04 over 28 origins)
    const runId = storeBacktest({ scores: btScores({ etsHorizonDm: 0.2 }) })
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(Object.values(promotedByHorizon(runId))).toEqual(Array(12).fill('futures'))
    expect(H12.map((h) => validationByHorizon(runId)[h])).toEqual([...Array<string>(7).fill('failed'), ...Array<string>(5).fill('untested')])
    expect(v.validation).toBe('passed')
    expect(v.validationByBucket).toEqual(validationByBucket(runId))
    const usd = v.fans.usdT!
    for (const h of H12) expect(usd.forecast.p50[slotOf(usd, addMonths(LAST_OBSERVED, h))]).toBeCloseTo(liveValue('futures', LIVE_ORIGIN, h) + 0.5, 9)
    const notes = notesOf(v)
    expect(notes).toContain(FAILED_THEN_UNTESTED)
    expect(notes).toContain('ets passes the promotion gate over h1–3 pooled (rRMSE vs futures 0.9, DM/HLN p 0.04, n 28) but at no single horizon, so the fan shows the futures benchmark at every horizon')
    expect(notes).not.toContain(FUTURES_WINS)
  })

  it('track record building: fewer than 24 scored origins — the gate untested, the reliability withheld, the fan still the futures benchmark', () => {
    seedZc()
    storeBacktest({ scores: btScores({ n: 10 }) })
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(v).toMatchObject({ scoredOrigins: 10, requiredOrigins: 24, trackRecordBuilding: true, validation: 'untested', emptyReason: null })
    expect(v.reliability).toEqual({ sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null })
    expect(v.fans.usdT).not.toBeNull()
    expect(notesOf(v)).toContain(GATE_UNTESTED)
  })

  it('the landed fan is null with the reason without a budget rate (a spot stand-in is not one) or without landed parameters; the USD fan stays', () => {
    seedZc()
    storeBacktest()
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    // 2026-11-05 is before the ensured forward strip (2026-11-06): a BSP spot alone is no budget rate
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-04', value: 63.1, source: 'bsp' }])
    const early = outlookView('corn', deskO('2026-11-05'))
    expect(early.fans.usdT).not.toBeNull()
    expect(early.fans.landedPhpT).toBeNull()
    expect(early.provenance.modeled).toBe(false)
    expect(early.provenance.note).toMatch(/landed PHP\/t fan not built: no budget USD\/PHP rate on or before 2026-11-05 \(no forward strip in proc_fx_forwards; a spot stand-in is not the budget rate\)/)
    getDb().prepare(`DELETE FROM proc_landed_params WHERE commodity = 'corn'`).run()
    const v = outlookView('corn', deskO())
    expect(v.fans.usdT).not.toBeNull()
    expect(v.fans.landedPhpT).toBeNull()
    expect(v.provenance.note).toMatch(/landed PHP\/t fan not built: US 2026-05: missing params — no landed-cost parameters for corn:US or corn:\* — PUT \/api\/procurement\/landed-params/)
  })

  it('a stored leg the landed formula refuses costs the landed fan (null with the message), never the view', () => {
    seedZc()
    storeBacktest()
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    expect(outlookView('corn', deskO()).fans.landedPhpT).not.toBeNull()
    getDb().prepare(`UPDATE proc_freight_routes SET fixed_usd_t = -5 WHERE id = 'us_gulf'`).run()
    const v = outlookView('corn', deskO())
    expect(v.fans.usdT).not.toBeNull()
    expect(v.fans.landedPhpT).toBeNull()
    expect(v.provenance.note).toMatch(/landed PHP\/t fan not built: freightUsdT must not be negative \(got -5\)/)
  })

  it('no run: not computed with the backtest command for the run line, a newer failed attempt said; nothing else is invented', () => {
    seedZc()
    const failed = createRun({ kind: 'backtest', commodity: 'corn', target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: '2026-11-10T09:00:00Z' })
    failRun(failed, 'run.py backtest exited with 1: python crashed', '2026-11-10T09:01:00Z')
    const v = outlookView('corn', deskO())
    expect(v.emptyReason).toBe('not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=corn')
    expect(v).toMatchObject({ runId: null, origin: '2026-10', dataThrough: '2026-10-30', ensembleVersion: null, validation: 'untested', fans: { usdT: null, landedPhpT: null }, skill: [], leaderboard: [], fva: [], scoredOrigins: 0, requiredOrigins: 24, trackRecordBuilding: true })
    expect(v.validationByBucket).toEqual({ h1: 'untested', 'h1-3': 'untested', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' })
    expect(v.hedgehog).toEqual({ dates: [], realised: [], vintages: [] })
    expect(v.reliability.sentence).toBeNull()
    expect(v.provenance.note).toMatch(new RegExp(`the latest backtest attempt #${failed} \\(2026-11-10\\) failed: run\\.py backtest exited with 1: python crashed`))
    expect(v.provenance.note).not.toContain(OUTLOOK_LITE_NOTE)
    // the wheat asset reads the milling-wheat run line
    expect(outlookView('wheat', deskO())).toMatchObject({ asset: 'wheat', line: 'milling_wheat', runId: null, emptyReason: 'needs 96 months of contract history; 0 available' })
  })

  it('no run on a short or gapped history: the export manifest note (needs 96 months) or the gap months, never "run the backtest"', () => {
    seedZc('2019-01')
    expect(outlookView('corn', deskO()).emptyReason).toBe('needs 96 months of contract history; 94 available')
    useTestDb()
    seedZc('2018-01', ['2020-03', '2021-07'])
    expect(outlookView('corn', deskO()).emptyReason).toBe('2 gap months inside the ZC series below 5 closes of the covering contract: 2020-03, 2021-07 — no run is possible until they are filled (the pipeline never interpolates)')
  })

  it('a succeeded backtest that scored nothing on the history it saw whole (exactly 96 months) is track record building — its run, the untested gate, the futures fan of the live vintage — never "not computed"', () => {
    seedZc('2018-11') // 2018-11 … 2026-10: 96 months, one candidate origin (2026-10-31), scored at h = 1 only once November is observed
    // The RESULT as stored by the verifier's recipe: the echoed manifest names lastMonth 2026-10-01 and carries no origins list.
    const runId = storeEmptyBacktest({}, [NO_ORIGIN_W])
    const bare = outlookView('corn', deskO())
    expect(bare).toMatchObject({ runId, emptyReason: null, origin: '2026-10', dataThrough: '2026-10-30', validation: 'untested', scoredOrigins: 0, requiredOrigins: 24, trackRecordBuilding: true, leaderboard: [], fva: [] })
    expect(bare.fans).toEqual({ usdT: null, landedPhpT: null })
    expect(bare.validationByBucket).toEqual({ h1: 'untested', 'h1-3': 'untested', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' })
    expect(bare.reliability).toEqual({ sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null })
    const notes = notesOf(bare)
    expect(notes[0]).toBe(OUTLOOK_LITE_NOTE)
    expect(notes).toContain(`the latest backtest #${runId} (series through 2026-10) stored no scores: ${NO_ORIGIN_W}`)
    expect(notes).toContain(GATE_UNTESTED)
    expect(notes).toContain(`${OUTLOOK_NO_LIVE_NOTE} -- line=corn`)
    expect(notes.some((s) => s.startsWith('not computed') || s.includes('ran on an earlier history'))).toBe(false)

    // With the live vintage of its origin (the recipe's three methods): the futures benchmark's fan at every horizon, no coverage scored yet.
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(v).toMatchObject({ runId, emptyReason: null, origin: '2026-10', trackRecordBuilding: true, scoredOrigins: 0, ensembleVersion: 'ensemble@lite#p7' })
    const usd = v.fans.usdT!
    expect(usd.unit).toBe('USD/t (ZC contract covering the month)')
    for (const h of H12) expect(usd.forecast.p50[slotOf(usd, addMonths(LAST_OBSERVED, h))]).toBeCloseTo(liveValue('futures', LIVE_ORIGIN, h) + 0.5, 9)
    expect(usd.realisedCoverage80).toBeNull()
    expect(v.hedgehog.vintages.map((x) => x.origin)).toEqual(['2026-10'])
    expect(notesOf(v).some((s) => s.startsWith(OUTLOOK_NO_LIVE_NOTE))).toBe(false)

    // The pipeline's own echo lists the candidate origin; the note quotes the run's no-origin sentence, not its first warning.
    useTestDb()
    seedZc('2018-11')
    const added = 'methods: snaive added - every relative metric and the FVA are measured against them'
    const listed = storeEmptyBacktest({ lastMonth: '2026-10-01', origins: ['2026-10-31'] }, [added, NO_ORIGIN_W])
    const w = outlookView('corn', deskO())
    expect(w).toMatchObject({ runId: listed, emptyReason: null, trackRecordBuilding: true })
    expect(notesOf(w)).toContain(`the latest backtest #${listed} (series through 2026-10) stored no scores: ${NO_ORIGIN_W}`)
  })

  it('a zero-score run keeps the no-run state while the history still blocks a run (95 months) and while it predates the series (an earlier last month, none named, or no candidate origin)', () => {
    // 95 months: the orchestration's no-origin run (Python never started), the manifest's sentence in its summary.
    seedZc('2018-12')
    const short = createRun({
      kind: 'backtest',
      commodity: 'corn',
      target: 'price_usd',
      params: { ...PARAMS, methods: [] },
      manifest: { ...MANIFEST, lastMonth: '2026-10-01', origins: [] } as InputManifest,
      env: { interpreter: 'not started: the hand-off has no origin', mode: 'lite', versions: {} },
      startedAt: '2026-11-10T09:00:00Z',
    })
    completeRun(short, { dataThrough: '2026-10-30', summary: { methods: [], origins: 0, warnings: ['needs 96 months of contract history; 95 available'], bestByBucket: {} }, resultPath: null, finishedAt: '2026-11-10T09:00:01Z' })
    const v95 = outlookView('corn', deskO())
    expect(v95).toMatchObject({ runId: null, emptyReason: 'needs 96 months of contract history; 95 available', fans: { usdT: null, landedPhpT: null } })
    expect(notesOf(v95)).toContain(`the latest backtest #${short} (series through 2026-10) stored no scores: needs 96 months of contract history; 95 available`)
    expect(notesOf(v95).some((s) => s.includes('ran on an earlier history'))).toBe(false) // the history explains it

    // 97 months now, but the run saw 96 (one candidate origin, scored at nothing yet): running it again scores 2026-09 at h = 1.
    const NOT_COMPUTED = 'not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=corn'
    useTestDb()
    seedZc('2018-10')
    const older = storeEmptyBacktest({ lastMonth: '2026-09-01', origins: ['2026-09-30'] }, [NO_ORIGIN_W])
    const v97 = outlookView('corn', deskO())
    expect(v97).toMatchObject({ runId: null, emptyReason: NOT_COMPUTED, origin: '2026-10', trackRecordBuilding: true })
    expect(notesOf(v97)).toContain(`backtest #${older} ran on an earlier history (months through 2026-09); the series now runs through 2026-10`)

    // The same months, but the run listed no candidate origin (a gap since filled) or names no last month: it did not see this history.
    useTestDb()
    seedZc('2018-11')
    const noOrigin = storeEmptyBacktest({ lastMonth: '2026-10-01', origins: [] }, ['1 gap month inside the series: 2020-03'])
    expect(outlookView('corn', deskO())).toMatchObject({ runId: null, emptyReason: NOT_COMPUTED })
    expect(notesOf(outlookView('corn', deskO()))).toContain(`backtest #${noOrigin} ran on an earlier history (months through 2026-10, no candidate origin); the series now runs through 2026-10`)
    useTestDb()
    seedZc('2018-11')
    const unnamed = storeEmptyBacktest({ lastMonth: null, origins: ['2026-10-31'] }, [NO_ORIGIN_W])
    const vUnnamed = outlookView('corn', deskO())
    expect(vUnnamed).toMatchObject({ runId: null, emptyReason: NOT_COMPUTED })
    expect(notesOf(vUnnamed)).toContain(`backtest #${unnamed} ran on an earlier history (its manifest names no last target month); the series now runs through 2026-10`)
  })

  it('sugar without a run: the world-reference sentence, the 95-month state and its COT release flag', () => {
    seedSb()
    const v = outlookView('sugar', deskO())
    expect(v).toMatchObject({ asset: 'sugar', line: 'sugar', runId: null, fans: { usdT: null, landedPhpT: null } })
    expect(v.emptyReason).toBe('needs 96 months of contract history; 95 available')
    expect(v.provenance.note!.split(' · ')).toContain('Sugar: ICE No. 11 is a world reference only; the domestic price is set by SRA allocation')
    expect(v.regime.stocksToUseTercile).toBeNull() // WASDE carries no sugar table in the stored selection
    expect(v.regime.flags).toEqual([`COT: no earlier release in the calendar; next COT (positions as of 10-Nov-2026) ${at('16 Nov 2026', '20:30')}`])
  })

  it('sugar with a run (once its history reaches 96 months): the ICE No. 11 USD/t fan, but no landed fan — its budget origin is the domestic SRA route', () => {
    seedSb()
    const runId = storeBacktest({ line: 'sugar' })
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z', 'sugar')
    const v = outlookView('sugar', deskO())
    expect(v).toMatchObject({ line: 'sugar', runId, emptyReason: null, origin: '2026-10' })
    expect(v.fans.usdT).not.toBeNull()
    expect(v.fans.usdT!.unit).toBe('USD/t (SB contract covering the month)')
    expect(v.fans.usdT!.history[5]).toBeCloseTo(20 * UNIVERSE.sugar.tonneFactor!, 9)
    expect(v.fans.landedPhpT).toBeNull()
    expect(v.provenance.modeled).toBe(false)
    const notes = v.provenance.note!.split(' · ')
    expect(notes).toContain('landed PHP/t fan not built: the sugar budget origin is the domestic route (PH), which the contract price does not price — ICE No. 11 is a world reference only; the domestic price is set by SRA allocation')
    expect(notes).toContain('Sugar: ICE No. 11 is a world reference only; the domestic price is set by SRA allocation')
  })

  it('on a release day the WASDE is still next until it is out, with its blackout: a pinned as-of reads the calendar at the start of its day', () => {
    const v = outlookView('corn', deskO('2026-11-10'))
    expect(v.regime.flags).toEqual([`WASDE: no earlier release in the calendar; next WASDE-677 ${at('10 Nov 2026', '17:00')} — within 24 h (blackout)`, `COT: no earlier release in the calendar; next COT (positions as of 10-Nov-2026) ${at('16 Nov 2026', '20:30')}`])
    expect(outlookView('corn', deskO('2026-11-11')).regime.flags[0]).toBe(`WASDE: WASDE-677 out ${at('10 Nov 2026', '17:00')}; next WASDE-678 ${at('10 Dec 2026', '17:00')}`)
  })

  it('the stocks-to-use tercile reads the instant the release flags read: on a pinned release day the day\'s vintage is not counted while the flags still call it next', () => {
    seedRegime()
    upsertReleases([wasdeStu('677', '2026-11-10T17:00:00Z', '2025-09-01', 0.3), wasdeStu('677', '2026-11-10T17:00:00Z', '2026-09-01', 0.02)])
    const day = outlookView('corn', deskO('2026-11-10'))
    expect(day.regime.flags[0]).toBe(`WASDE: no earlier release in the calendar; next WASDE-677 ${at('10 Nov 2026', '17:00')} — within 24 h (blackout)`)
    expect(day.regime.stocksToUseTercile).toBe('high') // 0.18 still tops the five vintages out before the day
    expect(day.provenance.note).toContain('stocks-to-use: US 0.18 in the vintage of 2026-08-12, the high tercile of 5 visible vintages')
    const after = outlookView('corn', deskO('2026-11-11'))
    expect(after.regime.flags[0]).toBe(`WASDE: WASDE-677 out ${at('10 Nov 2026', '17:00')}; next WASDE-678 ${at('10 Dec 2026', '17:00')}`)
    expect(after.regime.stocksToUseTercile).toBe('low')
    expect(after.provenance.note).toContain('stocks-to-use: US 0.02 in the vintage of 2026-11-10, the low tercile of 6 visible vintages')
  })

  it('a pinned as-of names the runs it does not pin: the stored backtest and live vintage newer than the as-of day, and only those', () => {
    seedZc()
    const runId = storeBacktest()
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const past = outlookView('corn', deskO('2025-06-15'))
    expect(past).toMatchObject({ asOf: '2025-06-15', runId, origin: '2026-10' }) // the latest stored runs (facts §5b), not cut by the as-of
    expect(notesOf(past)).toContain(`the forecast runs are the latest stored, not pinned to the as-of 2025-06-15: backtest #${runId} finished 2026-11-10, live vintage of origin 2026-10 created 2026-11-05`)
    expect(notesOf(outlookView('corn', deskO('2026-11-06')))).toContain(`the forecast runs are the latest stored, not pinned to the as-of 2026-11-06: backtest #${runId} finished 2026-11-10`)
    expect(outlookView('corn', deskO('2026-11-10')).provenance.note).not.toContain('the forecast runs are the latest stored')
  })

  it('the forecast command names the run line: a live vintage older than the last complete month, and a line outside the default three without a live vintage', () => {
    seedZc()
    storeBacktest()
    storeLive('2026-09-30', ['futures', 'ets'], '2026-10-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(v.origin).toBe('2026-09')
    expect(notesOf(v)).toContain('the live vintage is from origin 2026-09; 2026-10 has ended since and has no live vintage yet — run npm run proc:forecast -- line=corn')
    useTestDb()
    seedSb()
    storeBacktest({ line: 'sugar' })
    const sugar = outlookView('sugar', deskO())
    expect(sugar.fans).toEqual({ usdT: null, landedPhpT: null })
    expect(notesOf(sugar)).toContain(`${OUTLOOK_NO_LIVE_NOTE} -- line=sugar`)
  })

  it('malt: no fan and no run (the cost build-up and the crop-year rule), while the cross-asset skill grids carry the lines that have one', () => {
    storeBacktest()
    const v = outlookView('barley', deskO())
    expect(v).toMatchObject({
      asset: 'barley',
      line: 'malt',
      origin: '2026-10',
      dataThrough: null,
      runId: null,
      validation: 'untested',
      fans: { usdT: null, landedPhpT: null },
      leaderboard: [],
      fva: [],
      scoredOrigins: 0,
      trackRecordBuilding: true,
      emptyReason: OUTLOOK_MALT_REASON,
    })
    expect(v.regime).toMatchObject({ stocksToUseTercile: null, flags: [], errorByRegime: [] })
    expect(v.skill).toHaveLength(4)
    expect(v.skill.every((g) => g.cells.length === 12 && g.cells.every((c) => c.line === 'corn'))).toBe(true)
    expect(v.provenance.modeled).toBe(false)
  })

  it('latestSettle: the newest stored settle of the contract covering the as-of month, native and in USD/t, on every path; null for malt and with none stored', () => {
    seedZc()
    // No backtest yet (the early return): ZCZ26 covers November; its newest close on or before the as-of, in ¢/bu.
    const bare = outlookView('corn', deskO())
    expect(bare.runId).toBeNull()
    expect(bare.latestSettle).toEqual({ contract: 'ZCZ26', date: '2026-11-02', price: 999, unit: '¢/bu', usdT: expect.closeTo(999 * ZC_TF, 9) })
    // A bar after the as-of is never read: pinned to 2026-11-01, the newest ZCZ26 close is October's.
    expect(outlookView('corn', deskO('2026-11-01')).latestSettle).toEqual({ contract: 'ZCZ26', date: '2026-10-07', price: zcClose('2026-10'), unit: '¢/bu', usdT: expect.closeTo(yOf('2026-10'), 9) })
    // With a run and a live vintage the same settle rides beside the fan, whose history is the month's mean close, not a settle.
    storeBacktest()
    storeLive(LIVE_ORIGIN, ['naive', 'futures', 'ets', 'ensemble'], '2026-11-05T08:00:00Z')
    const v = outlookView('corn', deskO())
    expect(v.runId).not.toBeNull()
    expect(v.latestSettle).toEqual(bare.latestSettle)
    expect(v.fans.usdT!.history[5]).toBeCloseTo(yOf('2026-10'), 9)
    // ICE No. 11: SBH27 covers November (tradingCoverMonth), quoted in ¢/lb.
    seedSb()
    expect(outlookView('sugar', deskO()).latestSettle).toEqual({ contract: 'SBH27', date: '2026-11-02', price: 20, unit: '¢/lb', usdT: expect.closeTo(20 * UNIVERSE.sugar.tonneFactor!, 9) })
    // Malt has no listed future; wheat with no ZW settle stored has none to show.
    expect(outlookView('barley', deskO()).latestSettle).toBeNull()
    expect(outlookView('wheat', deskO()).latestSettle).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Strategy (Stage 9): the view over the stored runs, the seam's drafts and the Overview's next action
// ---------------------------------------------------------------------------

const S_AS_OF = '2026-11-12'
const S_NOOP: JobContext = { progress() {}, log() {}, runId: null }
const S_PHP = 63.143
const deskS = { asOf: S_AS_OF, persona: 'desk' as const }
const headS = { asOf: S_AS_OF, persona: 'head_procurement' as const }

/** Plan requirements of a line for 25 months from 2026-11. */
function seedPlan(line: ProcCommodityId, entityId: RequirementLine['entityId'], p50: number, p10: number): void {
  upsertRequirements(monthRange('2026-11', 25).map((month) => ({ id: `R-${line}-${month}`, entityId, commodity: line, month, scenario: 'base', source: 'plan', p10, p50, p90: p50 * 1.06, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' })))
}

/** The dated corn strip the e2e database holds (ZCZ26 … ZCN27; none for ZCU27 or ZCZ27) and USD/PHP. */
function seedCornSnapshots(): void {
  const rows: [string, number][] = [
    ['ZCZ26', 434.25],
    ['ZCH27', 441.5],
    ['ZCK27', 450],
    ['ZCN27', 457.75],
    ['USDPHP', S_PHP],
  ]
  upsertPriceSnapshots(rows.map(([symbol, price]) => ({ asOf: SNAP, symbol, price, source: 'CME settle (test snapshot)' })))
}

/** An approved USD fixed-price corn contract (counted by the ladder in its delivery month). */
function approvedContract(over: Partial<Contract>): Contract {
  const at = '2026-11-06T00:00:00Z'
  return { id: 'T-CT', entityId: 'bmeg', commodity: 'corn', supplierId: null, origin: 'US', loadPort: null, dischargePort: null, incoterm: 'CFR', quantityT: 10_000, tolerancePct: 0.05, shipmentStart: '2026-12-01', shipmentEnd: '2026-12-20', deliveryMonth: '2026-12', priceType: 'fixed', currency: 'USD', fixedPrice: 230, basis: null, futuresRoot: null, futuresMonth: null, indexRef: null, fxRateLocked: null, quotaBucket: 'in', status: 'approved', approvalId: null, vessel: null, notes: null, tag: 'live', createdAt: at, updatedAt: at, ...over }
}

/** A strategy backtest row of corn (ladder_model, saving 420 PHP/t, CI −110…950, p 0.31). */
function backtestRow(): StrategyBacktestResult {
  return {
    commodity: 'corn',
    strategy: 'ladder_model',
    periodFrom: '2020-07',
    periodTo: '2026-10',
    achievedPhpPerT: 19_180,
    ratablePhpPerT: 19_600,
    savingPhpPerT: { mean: 420, ciLo: -110, ciHi: 950 },
    pBeatRatable: 0.6,
    worst12m: -1_300,
    cfar95: null,
    turnover: 1.9,
    permutation: { pValue: 0.31, nullMean: 40, null95: 410, nShifts: 53 },
    regimes: [],
    modeledComponents: ['freight'],
    path: monthRange('2020-07', 76).map((month) => ({ month, achieved: 19_000, ratable: 19_400, coverage: 0.5 })),
  }
}

const cornCard = (month: string): StoredRecommendation => latestRecommendations('corn')!.recommendations.find((r) => r.deliveryMonth === month)!
const cardOf = (v: StrategyView, month: string, line: ProcCommodityId = 'corn') => v.recommendations.find((r) => r.line === line && r.deliveryMonth === month)!
const legsSum = (v: StrategyView): number => v.landed!.legs.reduce((s, l) => s + l.phpT, 0)
const fxLeg = (v: StrategyView) => v.landed!.legs.find((l) => l.key === 'fx')

describe('strategyView, the seam and the next action (Stage 9)', () => {
  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
    // The view drafts each card at the submit day (today) and the seam dates its rows with it: pinned.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${S_AS_OF}T03:00:00Z`))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('without a run: the empty calendar, no card, the ladder as booked over twelve months; the landed cost null with its gap, no budget and no substitution said', () => {
    seedPlan('corn', 'bmeg', 50_000, 47_000)
    const v = strategyView('corn', null, 'spot', deskS)
    expect(v).toMatchObject({ asset: 'corn', line: 'corn', lines: ['corn'], asOf: S_AS_OF, runId: null, policyVersion: 1, calendar: { months: [], components: [], total: [] }, carry: null, recommendations: [], landed: null, backtest: null, cfar: null, seasonal: null, substitution: null, persona: 'desk', authenticated: false })
    expect(v.coverageGap.map((g) => g.month)).toEqual(monthRange('2026-11', 12))
    expect(v.coverageGap[0]).toMatchObject({ r50: 50_000, priceProtectedPct: 0, targetPct: 100, effectiveMaxPct: 94, status: 'below_min' })
    // Each figure missing is said, never filled: the landed gap, the budget months (decision 14), the substitution read.
    expect(v.provenance.note).toMatch(/No landed cost for Yellow corn from US for delivery 2026-12: missing fx — no USD\/PHP rate stored on or before 2026-11-12/)
    expect(v.provenance.note).toMatch(/no budget for Yellow corn 2026-11 → 2027-10/)
    expect(v.provenance.note).toMatch(/Substitution: no substitution view: not one history date prices/)
    expect(v.provenance.source).toMatch(/^proc_strategy_runs \(none\)/)
  })

  it('after a run: one card per stored month, sized from the run (B7), with its window, totals and the persona’s actions; the gap rows on the run’s months; the backtest the cards read', async () => {
    seedPlan('corn', 'bmeg', 50_000, 47_000)
    seedCornSnapshots()
    // Aug-27 above its 70 % maximum: a hold at the minimum (0 t).
    upsertContract(approvedContract({ id: 'T-CT-AUG', quantityT: 40_000, shipmentStart: '2027-07-10', shipmentEnd: '2027-07-31', deliveryMonth: '2027-08' }))
    const bt = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: 1 })
    insertStrategyBacktests(bt, [backtestRow()])
    completeStrategyRun(bt, { summary: { regimeRobust: false } })
    const res = await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const stored = latestRecommendations('corn')!
    const summary = stored.run.summary as unknown as StrategyRunSummary
    const v = strategyView('corn', null, 'spot', deskS)
    expect(v).toMatchObject({ runId: res.lines[0].runId, asOf: S_AS_OF, policyVersion: stored.run.policyVersion, carry: summary.carry })
    expect(v.calendar).toEqual(summary.calendar)
    expect(v.coverageGap.map((g) => g.month)).toEqual(v.calendar.months)
    expect(v.recommendations.map((r) => r.id)).toEqual(stored.recommendations.map((r) => r.id))
    for (const r of v.recommendations) {
      const rec = stored.recommendations.find((x) => x.id === r.id)!
      const sizing = summary.sizing.find((s) => s.month === rec.deliveryMonth)!
      expect(r).toMatchObject({ runId: stored.run.id, asset: 'corn', line: 'corn', action: rec.action, deliveryMonth: rec.deliveryMonth, sizeT: rec.tonnes, sizeRangeT: rec.tonnesRange, instrument: rec.instrument, tranches: rec.tranches, confidence: rec.confidence, validation: rec.validation, clips: rec.clips, coverage: rec.coverage, requiredTier: rec.requiredTier, text: rec.text, modeled: true })
      // The notional of no tonnes is 0; with tonnes it is the run's (null when the run could not price it).
      expect([r.notionalPhp, r.notionalUsd, r.fxRate, r.ladder]).toEqual([rec.tonnes > 0 ? sizing.notionalPhp : 0, rec.tonnes > 0 ? sizing.notionalUsd : 0, sizing.usdPhp, sizing.ladder])
      // The totals are the per-tonne figures × the tonnes; a 0 t card carries none.
      const perT = rec.expectedSavingVsRatablePhpPerT
      if (rec.tonnes > 0 && perT) {
        expect(r.expectedSavingVsRatablePhp.value).toBeCloseTo(perT.mean * rec.tonnes, 6)
        expect(r.expectedSavingVsRatablePhp.ciLow).toBeCloseTo(perT.ciLo * rec.tonnes, 6)
        expect(r.worstCasePhp).toBeCloseTo(rec.worstCasePhpPerT! * rec.tonnes, 6)
      } else expect([r.expectedSavingVsRatablePhp, r.worstCasePhp]).toEqual([{ value: null, ciLow: null, ciHigh: null }, null])
    }
    // A layer through a CFR basis contract: its window is its tranches; the desk may send it to committee.
    const feb = cardOf(v, '2027-02')
    expect(feb).toMatchObject({ action: 'layer', instrument: 'cfr_basis_fix_futures', approvalId: null, state: null, allowedActions: ['submit'], blockedReason: null })
    expect(feb.window.to).toBe(feb.tranches.completeBy)
    expect(feb.window.from >= S_AS_OF && feb.window.from < feb.window.to).toBe(true)
    expect(feb.expectedSavingVsRatablePhp.value).toBeCloseTo(420 * feb.sizeT, 6)
    // A hold at the minimum: nothing to submit; its review window ends with the as-of month.
    const aug = cardOf(v, '2027-08')
    expect(aug).toMatchObject({ action: 'restrict', sizeT: 0, instrument: 'none', allowedActions: [], blockedReason: 'No tonnes to submit: the recommendation is to hold the minimum', window: { from: S_AS_OF, to: '2026-11-30' } })
    // Sep-27 has tonnes but no ZCU27 price: the run could not size it and the seam could not draft it — said, never a 0.
    const sep = cardOf(v, '2027-09')
    expect(sep.sizeT).toBeGreaterThan(0)
    expect([sep.notionalPhp, sep.notionalUsd]).toEqual([null, null])
    expect(sep.allowedActions).toEqual([])
    expect(sep.blockedReason).toMatch(/^no ZCU27 settle on or before 2026-11-12 \(the contract covering 2027-09\)/)
    // Another persona is told who submits.
    expect(cardOf(strategyView('corn', null, 'spot', headS), '2027-02')).toMatchObject({ allowedActions: [], blockedReason: 'Only the desk can submit' })
    // The line's strategy backtest, as the cards read it.
    expect(v.backtest).toMatchObject({ line: 'corn', period: { from: '2020-07', to: '2026-10' }, nYears: 6.3, permutationP: 0.31, regimeRobust: false })
    expect(v.backtest!.results.map((x) => x.strategy)).toEqual(['ladder_model'])
    // B3: a newer attempt that stored no result never hides the backtest with results; the view names it beside it.
    const attempt = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: S_AS_OF, params: {}, manifest: {}, policyVersion: 1 })
    completeStrategyRun(attempt, { summary: { reason: 'No decision backtest: the requirement profile misses a calendar month' } })
    const later = strategyView('corn', null, 'spot', deskS)
    expect(later.backtest).toMatchObject({ line: 'corn', permutationP: 0.31 })
    expect(later.provenance.note).toContain(`Yellow corn: the latest strategy backtest attempt #${attempt} (as of ${S_AS_OF}) stored no result — No decision backtest: the requirement profile misses a calendar month; the backtest shown is run #${bt} (as of 2026-11-11)`)
    // The Overview's next action is the artifact's: this run proposes tonnes (Feb-27 above), so its entry headlines one of the stored cards, served as is.
    const artifact = readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)!.data
    const next = artifact.byAsset.corn!.nextAction
    expect(next).not.toBeNull()
    expect(stored.recommendations.map((r) => r.id)).toContain(next!.recommendationId)
    expect(next!.text).not.toBe(insidePolicyText(S_AS_OF))
    const o = overviewView(deskS)
    expect(o.rows.find((x) => x.asset === 'corn')!.nextAction).toEqual(next)
  })

  it('the landed tab: the waterfall at the budget rate plus FX vs budget sums to the total at every FX mode; locked is the counted contracts’ lock, else the forward said; a domestic origin has no FX leg', async () => {
    seedPlan('corn', 'bmeg', 50_000, 47_000)
    seedCornSnapshots()
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const at = (fx: 'spot' | 'forward' | 'budget' | 'locked', origin: 'US' | 'PH' | null = null) => strategyView('corn', origin, fx, deskS)
    for (const mode of ['spot', 'forward', 'budget', 'locked'] as const) {
      const v = at(mode)
      expect(v.landed, mode).toMatchObject({ line: 'corn', origin: 'US', route: 'import', origins: ['PH', 'BR', 'AR', 'MM', 'VN', 'US'] })
      expect(Math.abs(legsSum(v) - v.landed!.totalPhpT), mode).toBeLessThanOrEqual(1e-6)
      expect(v.landed!.legs.filter((l) => l.key === 'fx'), mode).toHaveLength(1)
      expect(fxLeg(v), mode).toMatchObject({ label: 'FX vs budget', modeled: false })
      expect(v.provenance.note).toMatch(/Landed cost: Yellow corn from US \(the budget origin\) for delivery 2026-12 \(the Overview's month\)/)
    }
    const spot = at('spot').landed!
    const budget = at('budget').landed!
    expect(spot).toMatchObject({ fxMode: 'spot', fx: { kind: 'spot', usdPhp: S_PHP }, entityId: listEntities().find((e) => e.buys.includes('corn'))!.id })
    expect(budget).toMatchObject({ fxMode: 'budget', fx: { kind: 'budget' } })
    expect(budget.budgetFxRate).toBeCloseTo(BUDGET_FX, 5)
    // FX vs budget = the total at the selected rate − the total at the budget rate, both resolved (never scaled).
    expect(spot.legs.find((l) => l.key === 'fx')!.phpT).toBeCloseTo(spot.totalPhpT - budget.totalPhpT, 6)
    expect(budget.legs.find((l) => l.key === 'fx')!).toMatchObject({ phpT: 0, derivationId: 'fx_budget_rate' })
    expect(spot.legs.filter((l) => l.key !== 'fx')).toEqual(budget.legs.filter((l) => l.key !== 'fx'))
    // The by-origin comparison at the selected rate: US priced as the waterfall; Myanmar has no policy basis.
    const us = spot.byOrigin.find((o) => o.origin === 'US')!
    expect(us.landedPhpT).toBeCloseTo(spot.totalPhpT, 6)
    expect(us.deltaVsBestPhpT).toBeGreaterThanOrEqual(0)
    const mm = spot.byOrigin.find((o) => o.origin === 'MM')!
    expect(mm).toMatchObject({ landedPhpT: null, deltaVsBestPhpT: null })
    expect(mm.missing).toContain('basis')
    // Locked without a lock: the forward stands in and says so; with an approved USD contract locked in Dec-26, the lock.
    expect(at('locked').landed!).toMatchObject({ fxMode: 'forward', fx: { source: expect.stringMatching(/no USD contract counted in 2026-12 locks its FX: the forward rate stands in/) } })
    upsertContract(approvedContract({ id: 'T-CT-LOCK', fxRateLocked: 60.5 }))
    const locked = at('locked')
    expect(locked.landed!).toMatchObject({ fxMode: 'locked', fx: { kind: 'locked', usdPhp: 60.5 } })
    expect(locked.landed!.fx.source).toMatch(/^USD\/PHP 60\.5 locked: the tonnage-weighted fxRateLocked of T-CT-LOCK \(10,000 t counted in 2026-12\)/)
    expect(Math.abs(legsSum(locked) - locked.landed!.totalPhpT)).toBeLessThanOrEqual(1e-6)
    // A domestic origin: priced in pesos, no FX leg, the legs still the total.
    upsertMacro([{ seriesId: 'PH_CORN_FARMGATE_YELLOW', date: '2026-10-01', value: 17.5, source: 'psa' }])
    const ph = at('spot', 'PH')
    expect(ph.landed!).toMatchObject({ origin: 'PH', route: 'domestic' })
    expect(fxLeg(ph)).toBeUndefined()
    expect(Math.abs(legsSum(ph) - ph.landed!.totalPhpT)).toBeLessThanOrEqual(1e-6)
  })

  it('a multi-line asset serves each line’s cards under its own run; the CFaR and the backtest of the line in focus, or why there is none', async () => {
    seedPlan('milling_wheat', 'smmi', 30_000, 28_000)
    seedPlan('feed_wheat', 'bmeg', 20_000, 19_000)
    const milling = await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'milling_wheat', paths: 200 })
    const feed = await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'feed_wheat', paths: 200 })
    const bt = createStrategyRun({ kind: 'backtest', commodity: 'milling_wheat', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: 1 })
    completeStrategyRun(bt, { summary: { reason: 'no ZW contract bars: run npm run data:import-cf' } })
    const v = strategyView('wheat', null, 'spot', deskS)
    expect(v).toMatchObject({ asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], runId: milling.lines[0].runId, backtest: null })
    // The feed-energy pool's monitor applies to wheat too; milling wheat is outside the pool, so the reader ladders it (nothing prices here: no view).
    expect(v.substitution).toBeNull()
    expect(v.provenance.note).toMatch(/Substitution: no substitution view: not one history date prices/)
    expect([...new Set(v.recommendations.filter((r) => r.line === 'milling_wheat').map((r) => r.runId))]).toEqual([milling.lines[0].runId])
    expect([...new Set(v.recommendations.filter((r) => r.line === 'feed_wheat').map((r) => r.runId))]).toEqual([feed.lines[0].runId])
    expect(v.recommendations).toHaveLength(24)
    expect(v.provenance.note).toContain(`Milling wheat: strategy backtest #${bt} (as of 2026-11-11) stored no result — no ZW contract bars: run npm run data:import-cf`)
    // Neither wheat line has a USD/PHP rate here: the run stored no CFaR and the view says why.
    expect(v.cfar).toBeNull()
    expect(v.provenance.note).toMatch(/Cost at risk of Milling wheat: /)
    expect(v.provenance.note).toMatch(/no budget for Milling wheat 2026-11 → 2027-10 · no budget for Feed wheat 2026-11 → 2027-10/)
  })

  it('the seam’s drafts: nothing to submit for 0 t; a fixed-price FOB contract at the covering settle + the policy basis; a call as a buy option_call in whole lots at the overlay’s delta (the hedge branch)', async () => {
    expect(nothingToSubmit({ action: 'wait', tonnes: 0, instrument: 'none' })).toBe('No tonnes to submit: the recommendation is to wait')
    expect(nothingToSubmit({ action: 'restrict', tonnes: 0, instrument: 'none' })).toBe('No tonnes to submit: the recommendation is to hold the minimum')
    expect(nothingToSubmit({ action: 'wait', tonnes: 12_000, instrument: 'call' })).toBeNull() // a wait's top-up to the minimum is submitted
    expect(nothingToSubmit({ action: 'layer', tonnes: 500, instrument: 'collar' })).toBeNull() // options program: a collar drafts its two legs
    expect(nothingToSubmit({ action: 'layer', tonnes: 500, instrument: 'futures' })).toMatch(/^Nothing to submit: a futures recommendation has no draft/)

    seedPlan('corn', 'bmeg', 100_000, 94_000)
    // A flat 400 history and ZCZ26 at 600: value at the restrict percentile, so Mar-27 tops up to its minimum through a call.
    const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })
    const rows = []
    for (let m = '2022-08'; m <= '2026-10'; m = addMonths(m, 1)) {
      const symbol = contractSymbol('ZC', tradingCoverMonth('ZC', m))
      for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, 400))
    }
    rows.push(bar('ZCZ26', '2026-11-11', 600), bar('ZCH27', '2026-11-11', 610))
    upsertContractBars(rows)
    upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: 'CPIAUCSL', date: `${m}-01`, value: 300, source: 'fred' })))
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
    // proc_policy_versions.set_at is stamped by SQLite's own clock, which the fake Date does not reach: version 1 is pinned to
    // the as-of day, so the budget set a second after it is known at the as-of whatever the real date of the run (unpinned,
    // the case passed only while the real UTC date was on or before S_AS_OF).
    listPolicyVersions()
    // The budget leg (240 USD/t) sits at the forward (610 ¢/bu): this at-the-money call costs more than the 5 % premium limit on the seeded vol; allowed so the seam's call branch is tested.
    getDb().prepare("UPDATE proc_policy_versions SET policy = json_set(policy, '$.options.maxPremiumPct', 100) WHERE version = 1").run()
    getDb().prepare('UPDATE proc_policy_versions SET set_at = ? WHERE version = 1').run(`${S_AS_OF}T00:00:00Z`)
    const setAt = new Date(Date.parse(`${listPolicyVersions()[0].setAt.replace(' ', 'T').replace(/Z?$/, 'Z')}`) + 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 290 }], fobUsdT: 290 } as never, setAt, setBy: 'test', tag: 'live' }])
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const buyer = listEntities().find((e) => e.buys.includes('corn'))!

    // Nov-26 (lead 0): a fixed-price FOB contract at ZCZ26's settle + the US basis of the policy (50 USD/t).
    const nov = cornCard('2026-11')
    const fixed = seamDraft(nov, S_AS_OF)
    if (!fixed.ok) throw fixed.error
    expect(fixed.draft).toMatchObject({ subjectType: 'contract', action: 'buy_physical', input: { entityId: buyer.id, origin: 'US', incoterm: 'FOB', priceType: 'fixed', quantityT: nov.tonnes, deliveryMonth: '2026-11', shipmentStart: '2026-11-01', shipmentEnd: '2026-11-30', currency: 'USD', quotaBucket: 'in', fxRateLocked: null, supplierId: null } })
    expect(fixed.draft.subjectType === 'contract' && fixed.draft.input.fixedPrice).toBeCloseTo(usdPerTonne('corn', 600)! + 50, 2)
    expect(fixed.draft.priceSource).toMatch(/^fixed .* USD\/t FOB = ZCZ26 settle 600 .* on 2026-11-11 \(databento\)/)

    // Mar-27: the call. The seam writes the hedge, submits it, records buy_call and links the card.
    const mar = cornCard('2027-03')
    expect(mar).toMatchObject({ action: 'wait', instrument: 'call' })
    const out = approvalFromRecommendation({ recommendationId: mar.id, note: null }, 'desk')
    const hedge = getHedge(out.subject.id)!
    expect(out.subject.type).toBe('hedge')
    expect(hedge).toMatchObject({ entityId: buyer.id, commodity: 'corn', instrument: 'option_call', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: Math.max(1, Math.round(mar.tonnes / lotTonnes('ZC'))), deltaSource: 'black76', tradeDate: S_AS_OF, linkedMonths: [{ month: '2027-03', share: 1 }], status: 'submitted', approvalId: out.approval.id, tag: 'live', executedVia: 'SMC' })
    expect(hedge.delta).toBeGreaterThan(0)
    expect(hedge.delta).toBeLessThan(1)
    expect(hedge.price).toBe(610)
    // Decision 4: the strike is the futures price the budget assumed — its contract-price leg (290 USD/t) less the FOB basis it included (50) — in ¢/bu.
    expect(hedge.strike!).toBeCloseTo((290 - 50) / UNIVERSE.corn.tonneFactor!, 4)
    expect(hedge.premium!).toBeGreaterThan(0)
    expect(hedge.premium!).toBeLessThan(hedge.price)
    expect(out.approval).toMatchObject({ subjectType: 'hedge', ladder: 'derivative', state: 'submitted', requiredTier: mar.requiredTier })
    expect(out.decision).toMatchObject({ action: 'buy_call', kind: 'recommendation', targetMonth: '2027-03', approvalId: out.approval.id, asOf: S_AS_OF })
    expect(getRecommendation(mar.id)).toMatchObject({ approvalId: out.approval.id, decisionId: out.decision.id })
    // The card now follows its approval; a second submit is refused.
    expect(cardOf(strategyView('corn', null, 'spot', deskS), '2027-03')).toMatchObject({ approvalId: out.approval.id, state: 'submitted', allowedActions: ['withdraw'] })
    expect(() => approvalFromRecommendation({ recommendationId: mar.id }, 'desk')).toThrow(RecommendationSeamError)
  })

  it('options program: the seam drafts a collar as both legs (bought call at the budget leg or 5 % above the forward, sold zero-cost put)', async () => {
    seedPlan('corn', 'bmeg', 100_000, 94_000)
    const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })
    const rows = []
    for (let m = '2022-08'; m <= '2026-10'; m = addMonths(m, 1)) {
      const symbol = contractSymbol('ZC', tradingCoverMonth('ZC', m))
      for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, 400))
    }
    rows.push(bar('ZCZ26', '2026-11-11', 600), bar('ZCH27', '2026-11-11', 610))
    upsertContractBars(rows)
    upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: 'CPIAUCSL', date: `${m}-01`, value: 300, source: 'fred' })))
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
    listPolicyVersions()
    getDb().prepare('UPDATE proc_policy_versions SET set_at = ? WHERE version = 1').run(`${S_AS_OF}T00:00:00Z`)
    const setAt = new Date(Date.parse(`${listPolicyVersions()[0].setAt.replace(' ', 'T').replace(/Z?$/, 'Z')}`) + 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    // The budget's futures leg 280 USD/t (330 less the 50 basis) sits above the ZCH27 forward (≈ 240 USD/t): a zero-cost put exists.
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 340, budgetPhpT: 340 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 330 }], fobUsdT: 330 } as never, setAt, setBy: 'test', tag: 'live' }])
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const mar = cornCard('2027-03')
    const d = seamDraft({ ...mar, instrument: 'collar' }, S_AS_OF)
    if (!d.ok) throw d.error
    expect(d.draft).toMatchObject({ subjectType: 'collar', action: 'collar', input: { commodity: 'corn', root: 'ZC', contractMonth: '2027-03', price: 610, quoteSource: 'model', linkedMonths: [{ month: '2027-03', share: 1 }] } })
    if (d.draft.subjectType !== 'collar') return
    expect(d.draft.input.callStrike).toBeCloseTo(280 / UNIVERSE.corn.tonneFactor!, 4)
    expect(d.draft.input.putStrike).toBeLessThan(d.draft.input.price)
    expect(Math.abs(d.draft.input.callPremium - d.draft.input.putPremium)).toBeLessThan(0.01) // zero-cost
    expect(d.draft.priceSource).toMatch(/^zero-cost collar on ZCH27: .* buy the .* call .* sell the .* put/)
    // A budget leg under the forward: the collar's cap is the forward + 5 % (policy collarCapPct), never a lock at the budget.
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 250, budgetPhpT: 250 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 250 }], fobUsdT: 250 } as never, setAt, setBy: 'test', tag: 'live' }])
    const low = seamDraft({ ...mar, instrument: 'collar' }, S_AS_OF)
    if (!low.ok) throw low.error
    if (low.draft.subjectType === 'collar') {
      expect(low.draft.input.callStrike).toBeCloseTo(610 * 1.05, 6)
      expect(low.draft.input.putStrike).toBeLessThan(610)
    }
  })

  it('a linked card names its approval’s tier and ladder, which bind once submitted (an escalation included), where the run sized the card on another price; its notional stays the run’s', async () => {
    // P50 20 kt: the run sizes Nov-26 on its landed reference, above the Head's ₱320 M (the CFO); governance sizes the drafted FOB contract, under it (the Head).
    seedPlan('corn', 'bmeg', 20_000, 18_800)
    seedCornSnapshots()
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const nov = cornCard('2026-11')
    expect(nov).toMatchObject({ instrument: 'physical_fixed', requiredTier: 'cfo' })
    const sizing = (latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).sizing.find((s) => s.month === '2026-11')!
    expect(cardOf(strategyView('corn', null, 'spot', deskS), '2026-11')).toMatchObject({ approvalId: null, requiredTier: 'cfo', ladder: 'physical', allowedActions: ['submit'] })
    const out = approvalFromRecommendation({ recommendationId: nov.id }, 'desk')
    // The precondition: the two sizings disagree on this card (service.ts sizes on the landed reference, governance on the draft).
    expect(out.approval).toMatchObject({ state: 'submitted', ladder: 'physical', requiredTier: 'head_procurement' })
    expect(out.approval.requiredTier).not.toBe(nov.requiredTier)
    const linked = cardOf(strategyView('corn', null, 'spot', deskS), '2026-11')
    expect(linked).toMatchObject({ approvalId: out.approval.id, state: 'submitted', requiredTier: 'head_procurement', ladder: 'physical', allowedActions: ['withdraw'] })
    expect([linked.notionalPhp, linked.notionalUsd, linked.fxRate]).toEqual([sizing.notionalPhp, sizing.notionalUsd, sizing.usdPhp])
    // The Head escalates: the approval's tier rises and the card follows it.
    const up = transition(out.approval.id, 'escalate', 'head_procurement', { reason: 'test: the committee asks for the CFO' }, governanceFx(S_AS_OF))
    expect(up.state).toBe('escalated')
    expect(up.requiredTier).not.toBe('head_procurement')
    expect(cardOf(strategyView('corn', null, 'spot', headS), '2026-11')).toMatchObject({ approvalId: out.approval.id, state: 'escalated', requiredTier: up.requiredTier })
  })

  it('a regulated line never drafts off ICE No. 11 (5b B1): sugar and molasses are refused for every instrument, even once the policy carries a basis for them, and the view offers nothing', async () => {
    seedPlan('sugar', 'smb', 8_000, 7_500)
    upsertPriceSnapshots([
      { asOf: SNAP, symbol: 'SBH27', price: 15.1, source: 'ICE settle (test snapshot)' },
      { asOf: SNAP, symbol: 'SBK27', price: 15, source: 'ICE settle (test snapshot)' },
      { asOf: SNAP, symbol: 'USDPHP', price: S_PHP, source: 'BSP (test snapshot)' },
    ])
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'sugar', paths: 200 })
    const stored = latestRecommendations('sugar')!.recommendations
    // An admin adds a world-price FOB basis for both regulated lines: the settle, the basis and the FX would all price a draft now.
    const cur = currentPolicy().policy
    appendPolicy({ ...cur, defaultBasis: { ...cur.defaultBasis, sugar: { PH: { usdT: 30, note: 'test' } }, molasses: { PH: { usdT: 10, note: 'test' } } } }, 'admin', 'test: a world-price basis for the regulated lines')
    const regulated = (line: ProcCommodityId): string => `${PROC_COMMODITIES[line].label} is an SRA-regulated line bought at the SRA price: ICE No. 11 is a world reference only and never prices a draft`
    for (const r of strategyView('sugar', null, 'spot', deskS).recommendations.filter((x) => x.line === 'sugar')) {
      expect(r.allowedActions, r.deliveryMonth).toEqual([])
      if (r.sizeT >= 1 && r.instrument !== 'none') expect(r.blockedReason, r.deliveryMonth).toBe(regulated('sugar'))
    }
    // The engine gives a regulated card no world-price tonnes; hand-made buys show the seam refuses one whatever the instrument.
    const base = stored[0]
    const variants: StoredRecommendation[] = [
      { ...base, action: 'buy_now', instrument: 'physical_fixed', tonnes: 5_000 },
      { ...base, action: 'layer', instrument: 'cfr_basis_fix_futures', tonnes: 5_000 },
      { ...base, action: 'wait', instrument: 'call', tonnes: 5_000 },
      { ...base, commodity: 'molasses', action: 'buy_now', instrument: 'physical_fixed', tonnes: 5_000 },
    ]
    for (const rec of variants) {
      const d = seamDraft(rec, S_AS_OF)
      expect(d.ok, `${rec.commodity} ${rec.instrument}`).toBe(false)
      if (!d.ok) expect(d.error, `${rec.commodity} ${rec.instrument}`).toMatchObject({ status: 422, code: 'no_reference_price', message: regulated(rec.commodity) })
    }
  })

  it('without any USD/PHP rate the desk is offered nothing to send: every card with tonnes names the FX gap governance would refuse it on, and the seam refuses before writing', async () => {
    seedPlan('corn', 'bmeg', 50_000, 47_000)
    seedCornSnapshots()
    await runStrategy(S_NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    getDb().prepare('DELETE FROM proc_fx_forwards').run()
    getDb().prepare(`DELETE FROM proc_price_snapshots WHERE symbol = 'USDPHP'`).run()
    const fxGap = `no USD/PHP rate to size the peso notional: none stored on or before ${S_AS_OF} — run npm run data:yahoo (Yahoo PHP=X) or npm run proc:data (BSP)`
    const withTonnes = strategyView('corn', null, 'spot', deskS).recommendations.filter((r) => r.sizeT >= 1 && r.instrument !== 'none')
    // Fixed-price and CFR basis cards alike: the FX gap is named before the settle or the freight is read.
    expect(withTonnes.some((r) => r.instrument === 'physical_fixed') && withTonnes.some((r) => r.instrument === 'cfr_basis_fix_futures')).toBe(true)
    for (const r of withTonnes) expect(r, r.deliveryMonth).toMatchObject({ allowedActions: [], blockedReason: fxGap })
    const counts = { contracts: listContracts().length, approvals: listApprovals().length, decisions: listDecisions().length }
    expect(() => approvalFromRecommendation({ recommendationId: cornCard('2026-11').id }, 'desk')).toThrow(fxGap)
    expect({ contracts: listContracts().length, approvals: listApprovals().length, decisions: listDecisions().length }).toEqual(counts)
  })

  it('overviewView: the next action is the artifact’s, "Inside policy" when its run proposes nothing, null only for an asset without an entry; the runs’ dates are named when they are not the as-of', () => {
    seedPlan('corn', 'bmeg', 50_000, 47_000)
    seedPlan('malt', 'smb', 5_000, 4_700)
    const none = overviewView(deskS)
    expect(none.rows.map((r) => r.nextAction)).toEqual([null, null, null, null, null])
    expect(none.provenance.note).not.toMatch(/Next actions/)
    const entry = (asOf: string, line: ProcCommodityId, nextAction: { text: string; recommendationId: number | null } | null) => ({ asOf, line, nextAction, deliveryMonth: '2027-02', tonnes: nextAction ? 42_500 : 0, action: nextAction ? ('layer' as const) : ('wait' as const), confidence: 'low' as const, validation: 'untested' as const, cfar95Php: null })
    const lite: ProcurementStrategyLite = { asOf: S_AS_OF, byAsset: { corn: entry(S_AS_OF, 'corn', { text: 'Layer in 42,500 t of Feb-27 corn', recommendationId: 7 }), barley: entry('2026-11-11', 'malt', null) } }
    writeArtifact(ARTIFACTS.procurementStrategy, lite)
    const o = overviewView(deskS)
    const by = Object.fromEntries(o.rows.map((r) => [r.asset, r.nextAction]))
    expect(by).toEqual({ corn: { text: 'Layer in 42,500 t of Feb-27 corn', recommendationId: 7 }, wheat: null, soymeal: null, sugar: null, barley: { text: 'Inside policy: no purchase proposed (strategy run of 2026-11-11)', recommendationId: null } })
    expect(o.provenance.note).toMatch(/Next actions: the latest strategy run of each asset \(as of 2026-11-11, 2026-11-12\), not pinned to the as-of 2026-11-12/)
  })
})
