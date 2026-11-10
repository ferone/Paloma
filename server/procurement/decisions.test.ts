import { beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { blockBootstrapCi } from '../../shared/procurement/metrics.js'
import { monthRange, type BudgetRow, type Contract, type Decision, type DecisionOutcome, type ProcCommodityId } from '../../shared/procurement.js'
import * as unit from './decisions.js'
import { BOOTSTRAP, DecisionInputError, EMPTY_TRACK_RECORD_NOTE, OUTCOME_METHOD, VIEWS_NOTE, decisionBacktest, getDecision, listDecisions, recordDecision, scoreDecisions, type BenchmarkSources, type DecisionBody } from './decisions.js'
import { FX_FIX, type FxKind } from './fx.js'
import { landedCostResponse } from './landedCost.js'
import { ProcNotFoundError, ensureProcurement, insertDecision, listAudit, upsertBudgets, upsertContract, upsertDecisionOutcome, upsertPriceSnapshots, verifyChain } from './repo.js'

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143
const SETTLES_FIX = 'run npm run data:yahoo or the CommodityFutures import first'

const bar = (symbol: string, close: number, date = SNAP) => upsertContractBars([{ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'yahoo' }])
const yahoo = (symbol: string, close: number, date = SNAP) => upsertDailyBars([{ symbol, date, close, source: 'yahoo' }])
const macro = (seriesId: string, value: number, date: string, source: string) => upsertMacro([{ seriesId, date, value, source }])

const body = (o: Partial<DecisionBody> = {}): DecisionBody => ({
  commodity: 'corn',
  entityId: null,
  kind: 'recommendation',
  targetMonth: '2027-03',
  action: 'buy_physical',
  tonnes: 60_000,
  rationale: 'Cover M3-4 to the band target while the curve is flat',
  signals: { carry: 0.01 },
  overrideOf: null,
  reasonCode: null,
  ...o,
})

const budget = (commodity: ProcCommodityId, month: string, budgetPhpT: number): BudgetRow => ({
  id: `B-2027-v1-${commodity}-${month}`,
  fiscalYear: 2027,
  version: 1,
  commodity,
  month,
  budgetUsdT: budgetPhpT / 63.65,
  budgetPhpT,
  fxAssumption: 63.65,
  components: null,
  setAt: '2026-11-01T00:00:00Z',
  setBy: 'admin',
  tag: 'live',
})

/** The sibling unit's malt fixture: an AUD CFR contract from the budget origin AU, delivered 2027-02. */
const maltContract = (o: Partial<Contract> = {}): Contract => ({
  id: 'C-MALT-1',
  entityId: 'smb',
  commodity: 'malt',
  supplierId: null,
  origin: 'AU',
  loadPort: 'Geelong',
  dischargePort: 'Mariveles',
  incoterm: 'CFR',
  quantityT: 5_000,
  tolerancePct: 0.05,
  shipmentStart: '2027-01-05',
  shipmentEnd: '2027-01-25',
  deliveryMonth: '2027-02',
  priceType: 'fixed',
  currency: 'AUD',
  fixedPrice: 620,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'na',
  status: 'open',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'live',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  ...o,
})

/** The reference route's landed cost as the sibling unit prices it (the cross-check of every benchmark). */
const landed = (commodity: ProcCommodityId, origin: string, month: string, fxKind: FxKind, asOf: string, entityId?: Decision['entityId']) => landedCostResponse({ commodity, origin, month, fxKind, asOf, entityId: entityId ?? undefined }).result!

const sources = (d: Decision): BenchmarkSources => d.signals.benchmarkSources as BenchmarkSources

/** The research reference: ZCH27 settle, Yahoo PHP=X and the Gulf–Japan freight proxy. */
function seedReference() {
  bar('ZCH27', 455.25)
  yahoo('PHP=X', PHP)
  macro('FRT_GULF_JAPAN', 76, '2026-10-01', 'agtransport')
}

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('recordDecision pre-registers the benchmarks', () => {
  beforeEach(seedReference)

  it('captures the ratable (mean of the forward-FX landed costs over the window), the budget lock and the curve from the seeded prices and budget, in the COGS view, with every source and observation date, audited', () => {
    upsertBudgets([budget('corn', '2027-03', 15_000)])
    const d = recordDecision(body(), 'desk', { asOf: AS_OF })
    expect(d.id).toBe('DEC-2026-11-08-corn-001')
    expect(d).toMatchObject({ asOf: AS_OF, commodity: 'corn', entityId: null, kind: 'recommendation', targetMonth: '2027-03', action: 'buy_physical', tonnes: 60_000, policyVersion: 1, tag: 'live', outcome: null, approvalId: null, forecastRunId: null, overrideOf: null })
    const curve = landed('corn', 'US', '2027-03', 'forward', AS_OF)
    expect(curve.fx.kind).toBe('forward')
    expect(d.benchmarks.futuresCurvePhpT).toBeCloseTo(curve.effectiveCostPhpT, 6)
    expect(d.referencePhpT).toBeCloseTo(curve.effectiveCostPhpT, 6)
    expect(d.referenceUsdT).toBeCloseTo(curve.ddpMillUsdT, 6)
    const window = monthRange('2026-11', 5)
    const perMonth = window.map((m) => landed('corn', 'US', m, 'forward', AS_OF).effectiveCostPhpT)
    expect(d.benchmarks.ratablePhpT).toBeCloseTo(perMonth.reduce((s, x) => s + x, 0) / perMonth.length, 6)
    // The forward USD/PHP differs by tenor, so the ratable is not the curve figure.
    expect(Math.abs(d.benchmarks.ratablePhpT! - d.benchmarks.futuresCurvePhpT!)).toBeGreaterThan(1)
    expect(d.benchmarks.budgetLockPhpT).toBe(15_000)
    expect(d.signals.carry).toBe(0.01)
    const src = sources(d)
    expect(src.method).toBe(OUTCOME_METHOD)
    expect(src.views).toBe(VIEWS_NOTE)
    expect(src.origin).toBe('US')
    expect(src.reference).toEqual({
      month: '2027-03',
      phpT: d.benchmarks.futuresCurvePhpT,
      usdT: d.referenceUsdT,
      usdPhp: curve.fx.usdPhp,
      priceSource: expect.stringContaining('ZC ZCH27 settle 455.25 ¢/bu (yahoo, 2026-11-06)'),
      priceAsOf: SNAP,
      fxSource: expect.stringContaining('USDPHP 4M forward'),
      fxKind: 'forward',
      fxAsOf: '2026-11-06',
      asOf: '2026-10-01',
      missing: ['handling'],
    })
    expect(src.ratable.months).toEqual(window)
    expect(src.ratable.priced.map((p) => p.month)).toEqual(window)
    expect(src.ratable.priced[0]).toMatchObject({ fxSource: 'Yahoo PHP=X (indicative)', fxKind: 'spot', fxAsOf: SNAP, priceAsOf: SNAP })
    expect(src.ratable.priced[0].priceSource).toContain('nearest later listed month after ZCZ26')
    expect(src.budget).toEqual({ id: 'B-2027-v1-corn-2027-03', fiscalYear: 2027, version: 1, setBy: 'admin', tag: 'live' })
    expect(src.notes).toEqual([expect.stringContaining('handling (arrastre / stevedoring) is a required input')])
    expect(getDecision(d.id)).toEqual(d)
    expect(listDecisions({ commodity: 'corn' })).toEqual([d])
    const audit = listAudit({ entity: 'decision' })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ entityId: d.id, action: 'create', actorPersona: 'desk', after: { benchmarks: d.benchmarks, referencePhpT: d.referencePhpT, policyVersion: 1 }, context: { asOf: AS_OF, origin: 'US' } })
    expect(verifyChain().ok).toBe(true)
  })

  it('records null benchmarks, never 0, naming the fix when the prices or the budget are missing; ethanol is the explicit empty state', () => {
    const sbm = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01', entityId: 'bmeg' }), 'head_procurement', { asOf: AS_OF })
    expect(sbm.id).toBe('DEC-2026-11-08-soymeal-001')
    expect(sbm.entityId).toBe('bmeg')
    expect(sbm.benchmarks).toEqual({ ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null })
    expect(sbm.referencePhpT).toBeNull()
    expect(sbm.referenceUsdT).toBeNull()
    const src = sources(sbm)
    expect(src).toMatchObject({ origin: 'US', reference: null, ratable: { months: ['2026-11', '2026-12', '2027-01'], priced: [] }, budget: null })
    expect(src.notes).toEqual([
      expect.stringContaining('budgetLockPhpT not set: no budget row for Soybean meal 2027-01'),
      expect.stringMatching(/ratablePhpT not set: 3 of 3 months in the window could not be priced — US 2026-11: missing prices — No stored settlements for ZM — run npm run data:yahoo/),
      expect.stringMatching(/futuresCurvePhpT not set: US 2027-01: missing prices/),
    ])
    const eth = recordDecision(body({ commodity: 'ethanol', targetMonth: '2027-01', action: 'wait', tonnes: 0 }), 'cfo', { asOf: AS_OF })
    expect(eth.benchmarks).toEqual({ ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null })
    expect(sources(eth)).toMatchObject({ origin: null, reference: null, ratable: { months: [], priced: [] }, notes: [expect.stringContaining('budgetLockPhpT not set'), expect.stringContaining('Ethanol (bought-in, Ginebra) has no reference price (bought-in)')] })
    expect(listAudit({ entity: 'decision' })).toHaveLength(2)
  })

  it("names the gap's own fix for every month, not the forward-FX stand-in remark the resolver records first when the as-of precedes the strip", () => {
    yahoo('PHP=X', 62.9, '2026-11-05')
    const sbm = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01' }), 'desk', { asOf: '2026-11-05' })
    const notes = sources(sbm).notes
    const ratable = notes.find((n) => n.startsWith('ratablePhpT not set'))!
    for (const m of ['2026-11', '2026-12', '2027-01']) expect(ratable).toContain(`US ${m}: missing prices — No stored settlements for ZM — ${SETTLES_FIX}`)
    expect(ratable).not.toContain('forward rate not stored')
    expect(notes.find((n) => n.startsWith('futuresCurvePhpT not set'))).toBe(`futuresCurvePhpT not set: US 2027-01: missing prices — No stored settlements for ZM — ${SETTLES_FIX}`)
  })

  it('is append-only: the same body again is a new id, the unit exports no update or delete, and every refusal happens before any write', () => {
    const first = recordDecision(body(), 'desk', { asOf: AS_OF })
    const second = recordDecision(body(), 'desk', { asOf: AS_OF })
    expect([first.id, second.id]).toEqual(['DEC-2026-11-08-corn-001', 'DEC-2026-11-08-corn-002'])
    expect(second.benchmarks).toEqual(first.benchmarks)
    const demoParent = recordDecision(body(), 'desk', { asOf: '2026-11-09', tag: 'DEMO', at: '2026-11-09T00:00:00Z' })
    const demo = recordDecision(body({ kind: 'override', overrideOf: demoParent.id, reasonCode: 'desk_view' }), 'cfo', { asOf: '2026-11-09', tag: 'DEMO', at: '2026-11-09T01:00:00Z', approvalId: 7, forecastRunId: 3 })
    expect(demo).toMatchObject({ id: 'DEC-2026-11-09-corn-002', kind: 'override', overrideOf: demoParent.id, reasonCode: 'desk_view', tag: 'DEMO', createdAt: '2026-11-09T01:00:00Z', approvalId: 7, forecastRunId: 3 })
    expect(listAudit({ entity: 'decision', entityId: demo.id })[0]).toMatchObject({ actorPersona: 'cfo', at: '2026-11-09T01:00:00Z', context: { overrideOf: demoParent.id, approvalId: 7, forecastRunId: 3 } })
    expect(Object.keys(unit).filter((k) => /update|delete|remove|patch/i.test(k))).toEqual([])
    expect(() => recordDecision(body({ targetMonth: '2026-10' }), 'desk', { asOf: AS_OF })).toThrow(DecisionInputError)
    expect(() => recordDecision(body(), 'desk', { asOf: `${AS_OF}T09:00:00Z` })).toThrow(ZodError)
    expect(() => recordDecision(body({ overrideOf: 'DEC-nope' }), 'desk', { asOf: AS_OF })).toThrow(ProcNotFoundError)
    // An override carries its parent's tag: a live override of a DEMO parent would block the demo clear, a DEMO override of a live parent leaks the demo set into the live one.
    expect(() => recordDecision(body({ kind: 'override', overrideOf: demoParent.id }), 'cfo', { asOf: AS_OF })).toThrow(/a live decision cannot override the DEMO decision DEC-2026-11-09-corn-001/)
    expect(() => recordDecision(body({ kind: 'override', overrideOf: first.id }), 'cfo', { asOf: AS_OF, tag: 'DEMO' })).toThrow(DecisionInputError)
    // The hub's isoDateSchema is a bare regex; the as-of becomes part of the id, so an impossible date is refused here.
    expect(() => recordDecision(body(), 'desk', { asOf: '2026-13-45' })).toThrow(ZodError)
    expect(() => recordDecision(body(), 'desk', { asOf: '2027-02-29' })).toThrow(ZodError)
    // A decision is priced at a unit that buys the line.
    expect(() => recordDecision(body({ commodity: 'sugar', entityId: 'bmeg' }), 'desk', { asOf: AS_OF })).toThrow(/bmeg does not buy Sugar/)
    expect(listDecisions()).toHaveLength(4)
    expect(listAudit({ entity: 'decision' })).toHaveLength(4)
    // The as-of month itself is a one-month window: ratable = curve = that month's landed cost at spot.
    const m0 = recordDecision(body({ targetMonth: '2026-11' }), 'desk', { asOf: AS_OF })
    expect(m0.benchmarks.ratablePhpT).toBeCloseTo(landed('corn', 'US', '2026-11', 'forward', AS_OF).effectiveCostPhpT, 6)
    expect(m0.benchmarks.ratablePhpT).toBeCloseTo(m0.benchmarks.futuresCurvePhpT!, 9)
    expect(sources(m0).reference!.fxSource).toBe('Yahoo PHP=X (indicative)')
  })

  it('reads the budget lock as of the decision date: a budget set after the as-of is unseen, one set on it is the lock', () => {
    upsertBudgets([{ ...budget('corn', '2027-03', 15_000), setAt: '2026-11-09T00:00:00Z' }])
    const unseen = recordDecision(body(), 'desk', { asOf: AS_OF })
    expect(unseen.benchmarks.budgetLockPhpT).toBeNull()
    expect(sources(unseen).budget).toBeNull()
    expect(sources(unseen).notes).toContainEqual(expect.stringContaining(`budgetLockPhpT not set: no budget row for Yellow corn 2027-03 set on or before ${AS_OF}`))
    const seen = recordDecision(body(), 'desk', { asOf: '2026-11-09' })
    expect(seen.benchmarks.budgetLockPhpT).toBe(15_000)
    expect(sources(seen).budget).toMatchObject({ id: 'B-2027-v1-corn-2027-03' })
  })

  it("tells a decision at a unit whose VAT credit differs from the line's default buyer that the budget lock is on another VAT basis", () => {
    upsertBudgets([budget('soymeal', '2027-01', 20_000)])
    // Soybean meal budgets are built at B-MEG (the first buyer, VAT not creditable); Magnolia credits its VAT.
    const magnolia = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01', entityId: 'magnolia' }), 'desk', { asOf: AS_OF })
    expect(magnolia.benchmarks.budgetLockPhpT).toBe(20_000)
    expect(sources(magnolia).notes).toContainEqual(expect.stringContaining('budgetLockPhpT is on another VAT basis: budgets are built at the line\'s default buyer (B-MEG, import VAT not creditable and a cost) while the benchmarks and the realised cost are priced at Magnolia, import VAT creditable and removed from the COGS view'))
    const bmeg = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01', entityId: 'bmeg' }), 'desk', { asOf: AS_OF })
    expect(sources(bmeg).notes.some((n) => n.includes('VAT basis'))).toBe(false)
    const unnamed = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01' }), 'desk', { asOf: AS_OF })
    expect(sources(unnamed).notes.some((n) => n.includes('VAT basis'))).toBe(false)
  })

  it('a stored row that makes the pure formula throw leaves the benchmarks null with the reason as the month note instead of surfacing a bare Error', () => {
    upsertContract(maltContract({ fixedPrice: -480 }))
    const d = recordDecision(body({ commodity: 'malt', targetMonth: '2027-02', entityId: 'smb' }), 'desk', { asOf: AS_OF })
    expect(d.benchmarks).toEqual({ ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null })
    expect(d.referencePhpT).toBeNull()
    const notes = sources(d).notes
    expect(notes.find((n) => n.startsWith('ratablePhpT not set'))).toContain('4 of 4 months in the window could not be priced — AU 2026-11: not priced: price.value must not be negative (got -480)')
    expect(notes.find((n) => n.startsWith('futuresCurvePhpT not set'))).toBe('futuresCurvePhpT not set: AU 2027-02: not priced: price.value must not be negative (got -480)')
    expect(listDecisions()).toEqual([d])
  })
})

describe('scoreDecisions', () => {
  beforeEach(() => {
    seedReference()
    upsertBudgets([budget('corn', '2027-01', 15_000)])
  })

  it('scores a decision once its target month has ended, off the settle and the spot FX on or before the last day of that month, once; the rest are skipped with reasons and retried', () => {
    const jan = recordDecision(body({ targetMonth: '2027-01' }), 'desk', { asOf: AS_OF })
    const mar = recordDecision(body({ targetMonth: '2027-03' }), 'desk', { asOf: AS_OF })
    const sbm = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01' }), 'desk', { asOf: AS_OF })
    bar('ZCH27', 470, '2027-01-29')
    bar('ZCH27', 480, '2027-02-02')
    yahoo('PHP=X', 64, '2027-01-29')
    yahoo('PHP=X', 65, '2027-02-02')
    expect(scoreDecisions('2027-01-15')).toEqual({
      scored: 0,
      skipped: [
        { id: jan.id, reason: 'target month 2027-01 has not ended as of 2027-01-15' },
        { id: mar.id, reason: 'target month 2027-03 has not ended as of 2027-01-15' },
        { id: sbm.id, reason: 'target month 2027-01 has not ended as of 2027-01-15' },
      ],
    })
    const run = scoreDecisions('2027-02-10')
    expect(run.scored).toBe(1)
    expect(run.skipped).toEqual([
      { id: mar.id, reason: 'target month 2027-03 has not ended as of 2027-02-10' },
      { id: sbm.id, reason: expect.stringMatching(/^realised cost at 2027-01-31: US 2027-01: missing prices — No stored settlements for ZM — run npm run data:yahoo/) },
    ])
    const realised = landed('corn', 'US', '2027-01', 'spot', '2027-01-31')
    expect(realised.fx).toMatchObject({ usdPhp: 64, kind: 'spot', asOf: '2027-01-29' })
    const o = getDecision(jan.id)!.outcome!
    expect(o).toMatchObject({ decisionId: jan.id, method: 'landedCost@v1' })
    expect(o.realisedPhpT).toBeCloseTo(realised.effectiveCostPhpT, 6)
    expect(o.realisedUsdT).toBeCloseTo(realised.ddpMillUsdT, 6)
    expect(o.scoredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(o.note).toContain('realised off ZC ZCH27 settle 470 ¢/bu (yahoo, 2027-01-29) · FX 64 PHP/USD spot (Yahoo PHP=X (indicative))')
    expect(o.note).toContain('landed legs missing: handling')
    expect(o.note).not.toContain('snapshot')
    expect(o.note).not.toContain('no pre-registered')
    // Corn is VAT-exempt on import: the two views tie, so the note stays silent about them.
    expect(o.realisedUsdT * 64).toBeCloseTo(o.realisedPhpT, 6)
    expect(o.note).not.toContain('does not tie')
    // Once: a second run neither rescores nor lists it.
    const again = scoreDecisions('2027-02-10')
    expect(again.scored).toBe(0)
    expect(again.skipped.map((s) => s.id)).toEqual([mar.id, sbm.id])
    expect(getDecision(jan.id)!.outcome).toEqual(o)
    // The soybean meal decision is retried once a settle for its month exists.
    bar('ZMF27', 320, '2027-01-20')
    expect(scoreDecisions('2027-02-10').scored).toBe(1)
    expect(getDecision(sbm.id)!.outcome).toMatchObject({ vsRatablePhpT: null, vsBudgetPhpT: null, vsCurvePhpT: null, note: expect.stringContaining('no pre-registered ratablePhpT, budgetLockPhpT, futuresCurvePhpT: the matching vs figure is null') })
    expect(listDecisions({ scored: true }).map((d) => d.id)).toEqual([jan.id, sbm.id])
    expect(() => scoreDecisions('2027-02')).toThrow(ZodError)
    expect(() => scoreDecisions('2027-02-30')).toThrow(ZodError)
  })

  it('never realises a month off the quote it was recorded on: a month whose settle or spot FX was not observed inside it is skipped (retried) until both are, then scored off them', () => {
    const dec = recordDecision(body({ targetMonth: '2026-12' }), 'desk', { asOf: AS_OF })
    expect(dec.benchmarks.ratablePhpT).not.toBeNull()
    // The stores hold only the 2026-11-06 bar and spot: the latest observation on or before 2026-12-31 is the record-time quote (the resolver's priceAsOf).
    expect(scoreDecisions('2027-01-05')).toEqual({
      scored: 0,
      skipped: [{ id: dec.id, reason: `realised cost at 2026-12-31: no price observed inside 2026-12 — latest ZC ZCH27 settle 455.25 ¢/bu (yahoo, nearest later listed month after ZCZ26, 2026-11-06) — ${SETTLES_FIX}` }],
    })
    expect(getDecision(dec.id)!.outcome).toBeNull()
    expect(decisionBacktest({ asOf: '2027-01-05' })).toMatchObject({ n: 1, scored: 0, pBeatRatable: null, provenance: { note: expect.stringContaining('1 past months not yet priced (retried on the next mark)') } })
    bar('ZCH27', 500, '2026-12-30')
    expect(scoreDecisions('2027-01-05')).toEqual({ scored: 0, skipped: [{ id: dec.id, reason: `realised cost at 2026-12-31: no USD/PHP spot observed inside 2026-12 (latest 2026-11-06) — ${FX_FIX}` }] })
    yahoo('PHP=X', 66, '2026-12-30')
    expect(scoreDecisions('2027-01-06')).toEqual({ scored: 1, skipped: [] })
    const realised = landed('corn', 'US', '2026-12', 'spot', '2026-12-31')
    expect(realised.fx).toMatchObject({ usdPhp: 66, asOf: '2026-12-30' })
    const o = getDecision(dec.id)!.outcome!
    expect(o.realisedPhpT).toBeCloseTo(realised.effectiveCostPhpT, 6)
    expect(o.note).toContain('realised off ZC ZCH27 settle 500 ¢/bu (yahoo, nearest later listed month after ZCZ26, 2026-12-30) · FX 66 PHP/USD spot (Yahoo PHP=X (indicative))')
    expect(o.vsRatablePhpT).toBeCloseTo(o.realisedPhpT - dec.benchmarks.ratablePhpT!, 6)
    // A later run leaves the outcome as written.
    bar('ZCH27', 520, '2026-12-31')
    expect(scoreDecisions('2027-02-01')).toEqual({ scored: 0, skipped: [] })
    expect(getDecision(dec.id)!.outcome).toEqual(o)
  })

  it('a domestic line is gated on its SRA point the same way: sugar skips while the latest millsite point predates the month, then scores off a point inside it', () => {
    macro('PH_SUGAR_MILLSITE_COMPOSITE', 51_981.6, '2026-11-02', 'sra')
    const sugar = recordDecision(body({ commodity: 'sugar', targetMonth: '2026-12', entityId: 'smb', tonnes: 2_000 }), 'desk', { asOf: AS_OF })
    expect(sugar.benchmarks.futuresCurvePhpT).toBeCloseTo(landed('sugar', 'PH', '2026-12', 'forward', AS_OF, 'smb').effectiveCostPhpT, 6)
    expect(sources(sugar).reference).toMatchObject({ priceAsOf: '2026-11-02', fxKind: 'forward' })
    expect(scoreDecisions('2027-01-05')).toEqual({
      scored: 0,
      skipped: [{ id: sugar.id, reason: 'realised cost at 2026-12-31: no price observed inside 2026-12 — latest millsite 51981.6 PHP/t (PH sugar millsite composite (PH_SUGAR_MILLSITE_COMPOSITE, PHP/t), 2026-11-02) — run npm run proc:data' }],
    })
    macro('PH_SUGAR_MILLSITE_COMPOSITE', 52_500, '2026-12-14', 'sra')
    expect(scoreDecisions('2027-01-05')).toEqual({ scored: 0, skipped: [{ id: sugar.id, reason: `realised cost at 2026-12-31: no USD/PHP spot observed inside 2026-12 (latest 2026-11-06) — ${FX_FIX}` }] })
    yahoo('PHP=X', 66, '2026-12-30')
    expect(scoreDecisions('2027-01-05')).toEqual({ scored: 1, skipped: [] })
    const realised = landed('sugar', 'PH', '2026-12', 'spot', '2026-12-31', 'smb')
    const o = getDecision(sugar.id)!.outcome!
    expect(o.realisedPhpT).toBeCloseTo(realised.effectiveCostPhpT, 6)
    expect(o.note).toContain('realised off millsite 52500 PHP/t (PH sugar millsite composite (PH_SUGAR_MILLSITE_COMPOSITE, PHP/t), 2026-12-14) · FX 66 PHP/USD spot')
    expect(o.vsCurvePhpT).toBeCloseTo(o.realisedPhpT - sugar.benchmarks.futuresCurvePhpT!, 6)
  })

  it("a contract-priced line has no price observation and a locked contract rate is not a quote: only a spot leg is gated, and the note names the lock and the two views where they differ", () => {
    upsertContract(maltContract({ fxRateLocked: 40 }))
    const malt = recordDecision(body({ commodity: 'malt', targetMonth: '2027-02', entityId: 'smb', tonnes: 5_000 }), 'desk', { asOf: AS_OF })
    expect(malt.benchmarks.futuresCurvePhpT).not.toBeNull()
    expect(sources(malt).reference).toMatchObject({ priceAsOf: null, fxKind: 'locked', fxAsOf: SNAP })
    // Nothing was observed in February, yet the price is the contract's and the FX its lock.
    expect(scoreDecisions('2027-03-01')).toEqual({ scored: 1, skipped: [] })
    const realised = landed('malt', 'AU', '2027-02', 'spot', '2027-02-28', 'smb')
    expect(realised.fx).toMatchObject({ kind: 'locked', toPhp: 40 })
    const o = getDecision(malt.id)!.outcome!
    expect(o.realisedPhpT).toBeCloseTo(realised.effectiveCostPhpT, 6)
    expect(o.realisedUsdT).toBeCloseTo(realised.ddpMillUsdT, 6)
    expect(o.note).toContain('FX 63.143 PHP/USD locked (AUD/PHP 40 locked on contract C-MALT-1 · USD leg Yahoo PHP=X (indicative))')
    expect(o.note).toContain("the contract locks its FX rate: the month's spot is not used")
    // Malt is VAT-able and SMB credits it: realisedUsdT (cash view) × FX is not realisedPhpT (COGS view), and the note says so.
    expect(o.realisedUsdT * realised.fx.usdPhp).toBeCloseTo(realised.ddpMillPhpT, 6)
    expect(realised.ddpMillPhpT - realised.vatPhpT).toBeCloseTo(o.realisedPhpT, 6)
    expect(o.note).toContain('realisedUsdT is the DDP-mill cash view (VAT included) and realisedPhpT the COGS view (VAT credited): the pair does not tie through the FX')
  })

  it('vs* = realised − benchmark and null where the benchmark was null; a snapshot-priced month and a nearest-month stand-in are named in the note', () => {
    const jan = recordDecision(body({ targetMonth: '2027-01' }), 'desk', { asOf: AS_OF })
    const dec = recordDecision(body({ targetMonth: '2026-12' }), 'desk', { asOf: AS_OF })
    const sbm = recordDecision(body({ commodity: 'soymeal', targetMonth: '2027-01' }), 'desk', { asOf: AS_OF })
    bar('ZCH27', 462, '2026-12-15')
    bar('ZCH27', 470, '2027-01-29')
    yahoo('PHP=X', 63.5, '2026-12-15')
    yahoo('PHP=X', 64, '2027-01-29')
    upsertPriceSnapshots([{ asOf: '2027-01-20', symbol: 'ZMF27', price: 320, source: 'desk' }])
    expect(scoreDecisions('2027-02-10')).toMatchObject({ scored: 3, skipped: [] })
    const o = getDecision(jan.id)!.outcome!
    expect(o.vsBudgetPhpT).toBeCloseTo(o.realisedPhpT - 15_000, 6)
    expect(o.vsCurvePhpT).toBeCloseTo(o.realisedPhpT - jan.benchmarks.futuresCurvePhpT!, 6)
    expect(o.vsRatablePhpT).toBeCloseTo(o.realisedPhpT - jan.benchmarks.ratablePhpT!, 6)
    const d = getDecision(dec.id)!.outcome!
    expect(dec.benchmarks.budgetLockPhpT).toBeNull()
    expect(d.vsBudgetPhpT).toBeNull()
    expect(d.vsRatablePhpT).toBeCloseTo(d.realisedPhpT - dec.benchmarks.ratablePhpT!, 6)
    expect(d.vsCurvePhpT).toBeCloseTo(d.realisedPhpT - dec.benchmarks.futuresCurvePhpT!, 6)
    expect(d.realisedPhpT).toBeCloseTo(landed('corn', 'US', '2026-12', 'spot', '2026-12-31').effectiveCostPhpT, 6)
    expect(d.note).toContain('realised off ZC ZCH27 settle 462 ¢/bu (yahoo, nearest later listed month after ZCZ26, 2026-12-15) · FX 63.5 PHP/USD spot')
    expect(d.note).toContain("the delivery month's covering contract has no settle on or before 2026-12-31")
    expect(d.note).toContain('no pre-registered budgetLockPhpT: the matching vs figure is null')
    const s = getDecision(sbm.id)!.outcome!
    expect(s.note).toContain('realised off ZM ZMF27 settle 320 $/st (snapshot:desk, 2027-01-20)')
    expect(s.note).toContain('priced off a dated snapshot, not the market-data store: ZM ZMF27 settle 320 $/st (snapshot:desk, 2027-01-20)')
    expect(s.vsRatablePhpT).toBeNull()
    expect(s.realisedPhpT).toBeGreaterThan(0)
  })
})

describe('decisionBacktest', () => {
  const seeded = (id: string, o: Partial<Decision> = {}): Decision => ({
    id,
    asOf: '2026-11-08',
    commodity: 'corn',
    entityId: null,
    kind: 'recommendation',
    targetMonth: '2027-01',
    action: 'buy_physical',
    tonnes: 1_000,
    rationale: 'seeded',
    signals: {},
    referenceUsdT: null,
    referencePhpT: null,
    benchmarks: { ratablePhpT: 15_000, budgetLockPhpT: 15_000, futuresCurvePhpT: 15_000 },
    forecastRunId: null,
    policyVersion: null,
    approvalId: null,
    overrideOf: null,
    reasonCode: null,
    tag: 'live',
    createdAt: '2026-11-08T00:00:00Z',
    outcome: null,
    ...o,
  })
  const outcome = (decisionId: string, vs: { ratable: number | null; budget: number | null; curve: number | null }, scoredAt = '2027-02-01T00:00:00Z'): DecisionOutcome => ({
    decisionId,
    realisedPhpT: 15_000 + (vs.ratable ?? 0),
    realisedUsdT: 236,
    vsRatablePhpT: vs.ratable,
    vsBudgetPhpT: vs.budget,
    vsCurvePhpT: vs.curve,
    scoredAt,
    method: OUTCOME_METHOD,
    note: null,
  })
  const scored = (id: string, row: Partial<Decision>, vs: { ratable: number | null; budget: number | null; curve: number | null }, scoredAt?: string) => {
    insertDecision(seeded(id, row))
    upsertDecisionOutcome(outcome(id, vs, scoredAt))
  }

  it('means, pBeatRatable and the worst year over three scored decisions; n counts the unscored ones too, split by why they are unscored', () => {
    scored('A', { asOf: '2026-11-01', targetMonth: '2027-01' }, { ratable: -100, budget: 10, curve: null })
    scored('B', { asOf: '2026-11-02', targetMonth: '2027-06' }, { ratable: 50, budget: 20, curve: 5 })
    scored('C', { asOf: '2026-11-03', targetMonth: '2028-02' }, { ratable: -20, budget: 30, curve: 5 }, '2028-03-01T06:00:00Z')
    insertDecision(seeded('D', { asOf: '2026-11-04', targetMonth: '2028-06' }))
    const bt = decisionBacktest({ commodity: 'corn', asOf: '2028-03-01' })
    expect(bt).toMatchObject({ commodity: 'corn', n: 4, scored: 3 })
    expect(bt.meanVsRatablePhpT).toBeCloseTo(-70 / 3, 9)
    expect(bt.meanVsBudgetPhpT).toBeCloseTo(20, 9)
    expect(bt.meanVsCurvePhpT).toBeCloseTo(5, 9)
    expect(bt.pBeatRatable).toBeCloseTo(2 / 3, 9)
    // 2027 averages −25, 2028 averages −20: the highest mean vsRatable (adverse-positive) is the worst year.
    expect(bt.worstYear).toBe('2028')
    // Three values and a block of three: one block, every resample is the series, the interval is the estimate.
    expect(bt.ci95![0]).toBeCloseTo(bt.meanVsRatablePhpT!, 9)
    expect(bt.ci95![1]).toBeCloseTo(bt.meanVsRatablePhpT!, 9)
    expect(bt.provenance).toMatchObject({ asOf: '2028-03-01', modeled: true, source: expect.stringContaining('block bootstrap (blockLen 3, 1000 draws, seed 7)') })
    expect(bt.provenance.note).toContain('Track record building: 3 of 24 decisions scored')
    expect(bt.provenance.note).toContain('1 awaiting the end of their target month')
    expect(bt.provenance.note).not.toContain('not yet priced')
    expect(bt.provenance.note).not.toContain('never scored')
    expect(bt.provenance.note).toContain('collapses to the estimate at three decisions')
    expect(decisionBacktest({ asOf: '2028-03-01' })).toMatchObject({ commodity: 'all', n: 4, scored: 3, worstYear: '2028' })
    // Judged at a later date D's month is past: it is awaiting the next mark, not the end of its month; a bought-in line never scores whatever its month (molasses has a reference route, PH, and is retried like any other line).
    insertDecision(seeded('E', { asOf: '2026-11-05', commodity: 'ethanol', targetMonth: '2027-01' }))
    insertDecision(seeded('F', { asOf: '2026-11-06', commodity: 'ethanol', targetMonth: '2029-01' }))
    const later = decisionBacktest({ asOf: '2028-07-15' })
    expect(later.n).toBe(6)
    expect(later.provenance.note).toContain('1 past months not yet priced (retried on the next mark)')
    expect(later.provenance.note).toContain('2 without a reference price (never scored)')
    expect(later.provenance.note).not.toContain('awaiting')
    expect(() => decisionBacktest({ asOf: '2028-02-30' })).toThrow(ZodError)
  })

  it('the bootstrap interval is deterministic for the seed, brackets the mean and is the shared engine at blockLen 3, 1,000 draws, seed 7', () => {
    const values = [-120, 40, -60, 15, -90, 70, -30, -10]
    values.forEach((v, i) => scored(`S${i}`, { asOf: `2026-11-${String(i + 1).padStart(2, '0')}` }, { ratable: v, budget: v, curve: v }))
    const a = decisionBacktest()
    const b = decisionBacktest()
    expect(a).toEqual(b)
    expect(a.scored).toBe(8)
    const [lo, hi] = a.ci95!
    expect(lo).toBeLessThan(hi)
    expect(lo).toBeLessThanOrEqual(a.meanVsRatablePhpT!)
    expect(hi).toBeGreaterThanOrEqual(a.meanVsRatablePhpT!)
    expect(a.meanVsRatablePhpT).toBeCloseTo(values.reduce((s, x) => s + x, 0) / values.length, 9)
    expect(a.pBeatRatable).toBeCloseTo(5 / 8, 9)
    const direct = blockBootstrapCi(values, BOOTSTRAP.blockLen, BOOTSTRAP.draws, BOOTSTRAP.seed, (s) => s.reduce((x, y) => x + y, 0) / s.length)!
    expect(a.ci95).toEqual([direct.lo, direct.hi])
    expect(BOOTSTRAP).toEqual({ blockLen: 3, draws: 1000, seed: 7 })
    expect(a.provenance.note).not.toContain('collapses')
  })

  it('the empty state is n 0, scored 0, nulls and the track-record note; a scored decision without a ratable benchmark is left out of pBeatRatable', () => {
    expect(decisionBacktest()).toEqual({
      commodity: 'all',
      n: 0,
      scored: 0,
      meanVsRatablePhpT: null,
      meanVsBudgetPhpT: null,
      meanVsCurvePhpT: null,
      pBeatRatable: null,
      ci95: null,
      worstYear: null,
      provenance: { source: expect.stringContaining('landedCost@v1'), asOf: null, modeled: false, note: EMPTY_TRACK_RECORD_NOTE },
    })
    expect(EMPTY_TRACK_RECORD_NOTE).toBe('The decision track record starts on the first recorded recommendation — nothing is backdated')
    scored('A', {}, { ratable: null, budget: 10, curve: null })
    const bt = decisionBacktest()
    expect(bt).toMatchObject({ n: 1, scored: 1, meanVsRatablePhpT: null, meanVsBudgetPhpT: 10, meanVsCurvePhpT: null, pBeatRatable: null, ci95: null, worstYear: null })
    expect(bt.provenance.note).toContain('1 scored without a pre-registered ratable benchmark')
    expect(bt.provenance.asOf).toBe('2027-02-01')
  })

  it('filters by commodity, by the as-of window and by tag (both tags when omitted); a malformed bound is a ZodError', () => {
    scored('A', { asOf: '2026-11-01' }, { ratable: -10, budget: null, curve: null })
    scored('B', { asOf: '2026-12-01', commodity: 'soymeal' }, { ratable: 30, budget: null, curve: null })
    scored('DEMO-1', { asOf: '2026-12-02', tag: 'DEMO' }, { ratable: 90, budget: null, curve: null })
    expect(decisionBacktest({ commodity: 'soymeal' })).toMatchObject({ commodity: 'soymeal', n: 1, scored: 1, meanVsRatablePhpT: 30, pBeatRatable: 0 })
    expect(decisionBacktest({ from: '2026-11-15', tag: 'live' })).toMatchObject({ n: 1, meanVsRatablePhpT: 30 })
    expect(decisionBacktest({ to: '2026-11-30' })).toMatchObject({ n: 1, meanVsRatablePhpT: -10, pBeatRatable: 1 })
    expect(decisionBacktest({ from: '2026-11-01', to: '2026-12-01' })).toMatchObject({ n: 2, meanVsRatablePhpT: 10, pBeatRatable: 0.5 })
    // The track record of one tag never blends with the other's.
    expect(decisionBacktest({ tag: 'live' })).toMatchObject({ n: 2, scored: 2, meanVsRatablePhpT: 10, pBeatRatable: 0.5 })
    expect(decisionBacktest({ tag: 'DEMO' })).toMatchObject({ n: 1, scored: 1, meanVsRatablePhpT: 90, pBeatRatable: 0 })
    expect(decisionBacktest()).toMatchObject({ n: 3, scored: 3 })
    expect(decisionBacktest({ commodity: 'malt' })).toMatchObject({ commodity: 'malt', n: 0, provenance: { note: EMPTY_TRACK_RECORD_NOTE } })
    expect(() => decisionBacktest({ from: '2026-11' })).toThrow(ZodError)
    expect(() => decisionBacktest({ to: '2026-12-01T00:00:00Z' })).toThrow(ZodError)
    expect(() => decisionBacktest({ to: '2026-11-31' })).toThrow(ZodError)
    expect(() => decisionBacktest({ commodity: 'gold' as unknown as ProcCommodityId })).toThrow(ZodError)
  })
})
