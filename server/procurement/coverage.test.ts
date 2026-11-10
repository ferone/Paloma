import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { PROC_COMMODITY_IDS, lotTonnes, monthRange, type BudgetRow, type Contract, type Hedge, type Inventory, type RequirementLine } from '../../shared/procurement.js'
import { coverageLadder } from '../../shared/procurement/coverage.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import { DEFAULT_HORIZON_MONTHS, SPECIES_MIX, SUMMARY_STATUS_MONTHS, coverageFor, coverageScope, coverageSummaryAll, referenceUsdTFor, worstStatus } from './coverage.js'
import { resolveLandedInput } from './landedCost.js'
import { addFixation, budgetFor, currentPolicy, ensureProcurement, listContracts, listFixations, listHedges, listInventory, upsertBudgets, upsertContract, upsertHedge, upsertInventory, upsertRequirements } from './repo.js'
import { resolveRequirements } from './requirements.js'

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143
const ZC_T = lotTonnes('ZC')
const MONTHS = monthRange('2026-11', DEFAULT_HORIZON_MONTHS + 1)

const req = (id: string, o: Partial<RequirementLine> = {}): RequirementLine => ({ id, entityId: 'bmeg', commodity: 'corn', month: '2027-01', scenario: 'base', source: 'modeled', p10: 63_000, p50: 90_000, p90: 124_000, derivation: null, modelId: null, asOf: SNAP, tag: 'live', ...o })

const contract = (o: Pick<Contract, 'id' | 'deliveryMonth' | 'quantityT' | 'priceType'> & Partial<Contract>): Contract => ({
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: null,
  dischargePort: null,
  incoterm: 'CFR',
  tolerancePct: 0.05,
  shipmentStart: '2026-12-01',
  shipmentEnd: '2026-12-20',
  currency: 'USD',
  fixedPrice: null,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'in',
  status: 'approved',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'live',
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...o,
})

const hedge = (o: Pick<Hedge, 'id' | 'lots' | 'linkedMonths'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: SNAP,
  counterparty: null,
  status: 'open',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: null,
  ndfNoPreterminate: true,
  notes: null,
  tag: 'live',
  ...o,
})

const stock = (o: Pick<Inventory, 'id' | 'asOf' | 'tonnes'> & Partial<Inventory>): Inventory => ({ entityId: 'bmeg', commodity: 'corn', location: 'Mariveles', avgCostPhpT: null, source: 'manual', tag: 'live', ...o })

const budget = (month: string, budgetUsdT: number): BudgetRow => ({ id: `B-2027-v1-corn-${month}`, fiscalYear: 2027, version: 1, commodity: 'corn', month, budgetUsdT, budgetPhpT: budgetUsdT * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-01T00:00:00Z', setBy: 'cfo', tag: 'live' })

/** The spec's corn book: modeled B-MEG requirements Jan–Jun 2027, a plan row for February, two contracts, a draft, a basis contract with one fixation and a ZC hedge. */
function seedCornBook(): void {
  upsertRequirements([...monthRange('2027-01', 6).map((m) => req(`M-${m}`, { month: m })), req('P-2027-02', { month: '2027-02', source: 'plan', p10: 70_000, p50: 80_000, p90: 90_000 })])
  upsertContract(contract({ id: 'C-FIX-JAN', deliveryMonth: '2027-01', quantityT: 55_000, priceType: 'fixed', fixedPrice: 265 }))
  upsertContract(contract({ id: 'C-DRAFT-JAN', deliveryMonth: '2027-01', quantityT: 40_000, priceType: 'fixed', fixedPrice: 260, status: 'draft' }))
  upsertContract(contract({ id: 'C-BASIS-MAR', deliveryMonth: '2027-03', quantityT: 60_000, priceType: 'basis', basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03', status: 'open' }))
  addFixation({ contractId: 'C-BASIS-MAR', fixedAt: '2026-11-05', tonnes: 20_000, futuresPrice: 441.5, note: null })
  upsertHedge(
    hedge({
      id: 'H-ZC-MAR',
      lots: 200,
      linkedMonths: [
        { month: '2027-03', share: 0.5 },
        { month: '2027-04', share: 0.5 },
      ],
    }),
  )
}

/** The research reference the landed fallback prices off: ZCH27 settle, Yahoo PHP=X and the Gulf–Japan freight proxy. */
function seedReference(): void {
  upsertContractBars([{ symbol: 'ZCH27', date: SNAP, open: null, high: null, low: null, close: 455.25, volume: null, openInterest: null, source: 'yahoo' }])
  upsertDailyBars([{ symbol: 'PHP=X', date: SNAP, close: PHP, source: 'yahoo' }])
  upsertMacro([{ seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' }])
}

const cell = (res: ReturnType<typeof coverageFor>, commodity: string, month: string) => {
  const c = res.ladders.find((l) => l.commodity === commodity)?.cells.find((x) => x.month === month)
  if (!c) throw new Error(`no cell ${commodity} ${month}`)
  return c
}

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('coverageFor', () => {
  it('empty DB: one ladder per line, every cell no_requirement, the note names each empty line, the pool is present and unpriced', () => {
    const res = coverageFor({ asOf: AS_OF })
    expect(res.ladders.map((l) => l.commodity)).toEqual([...PROC_COMMODITY_IDS])
    expect(res.ladders.every((l) => l.cells.length === 25 && l.cells.every((c) => c.status === 'no_requirement' && c.openUsdExposure == null))).toBe(true)
    expect(res.policyVersion).toBe(1)
    expect(res.provenance.source).toBe('proc_contracts · proc_hedges · proc_inventory · proc_requirements · policy v1')
    expect(res.provenance.asOf).toBe(AS_OF)
    expect(res.provenance.modeled).toBe(false)
    expect(res.provenance.note).toContain('No requirements for Yellow corn')
    expect(res.provenance.note).toContain('No requirements for Ethanol (bought-in, Ginebra)')
    expect(res.pool).not.toBeNull()
    expect(res.pool!.lines).toEqual(['corn', 'feed_wheat'])
    expect(res.pool!.cells.every((c) => c.pct == null && c.cornEquivalentReqT === 0)).toBe(true)
  })

  it('seeded book: the cells equal the pure ladder on the same inputs, the draft is ignored, the plan row wins February, the hedge adds 12.7 kt to March', () => {
    seedCornBook()
    upsertBudgets([budget('2027-01', 300)])
    const res = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(res.ladders).toHaveLength(1)
    const ladder = res.ladders[0]
    expect(ladder).toMatchObject({ commodity: 'corn', asOf: AS_OF, policyVersion: 1 })
    const jan = cell(res, 'corn', '2027-01')
    expect(jan).toMatchObject({ r50: 90_000, sourceUsed: 'modeled', volumeSecuredT: 55_000, priceProtectedT: 55_000, contractIds: ['C-FIX-JAN'], openUsdExposure: (55_000 + 35_000) * 300 })
    expect(cell(res, 'corn', '2027-02')).toMatchObject({ r50: 80_000, sourceUsed: 'plan' })
    const mar = cell(res, 'corn', '2027-03')
    expect(mar.priceProtectedT).toBeCloseTo(20_000 + 100 * ZC_T, 6)
    expect(mar.derivativeT).toBeCloseTo(100 * ZC_T, 6)
    expect(mar).toMatchObject({ volumeSecuredT: 60_000, basisFixedT: 60_000, contractIds: ['C-BASIS-MAR'], hedgeIds: ['H-ZC-MAR'], openUsdExposure: null })
    expect(cell(res, 'corn', '2027-04').derivativeT).toBeCloseTo(100 * ZC_T, 6)
    expect(res.provenance.modeled).toBe(true)
    expect(res.provenance.note).toContain('corn: no reference USD/t for 24 of 25 months')

    const pv = currentPolicy()
    const pure = coverageLadder({
      asOf: AS_OF,
      commodity: 'corn',
      requirements: resolveRequirements({ commodity: 'corn', from: '2026-11', to: '2028-11' }),
      contracts: listContracts({ commodity: 'corn' }),
      fixations: listFixations(),
      hedges: listHedges({ commodity: 'corn' }),
      inventory: listInventory({ commodity: 'corn', asOfMax: AS_OF }),
      policy: pv.policy,
      policyVersion: pv.version,
      referenceUsdT: referenceUsdTFor('corn', MONTHS, AS_OF).byMonth,
      horizonMonths: DEFAULT_HORIZON_MONTHS,
    })
    expect(ladder.cells).toEqual(pure.cells)
    expect(ladder.summary).toEqual(pure.summary)
  })

  it('an asset scope expands to its lines; the pool is the whole feed-energy pool whenever a pool line is in scope, else null', () => {
    seedCornBook()
    const wheat = coverageFor({ asset: 'wheat', asOf: AS_OF })
    expect(wheat.ladders.map((l) => l.commodity)).toEqual(['milling_wheat', 'feed_wheat'])
    expect(wheat.pool!.lines).toEqual(['corn', 'feed_wheat'])
    const janPool = wheat.pool!.cells.find((c) => c.month === '2027-01')!
    expect(janPool.byLine.corn).toEqual({ reqT: 90_000, coveredT: 55_000 })
    expect(janPool.cornEquivalentReqT).toBe(90_000)
    expect(janPool.pct).toBeCloseTo((100 * 55_000) / 90_000, 9)
    expect(coverageFor({ commodity: 'soymeal', asOf: AS_OF }).pool).toBeNull()
    const corn = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(corn.ladders.map((l) => l.commodity)).toEqual(['corn'])
    expect(corn.pool!.lines).toEqual(['corn', 'feed_wheat'])
    expect(coverageScope({})).toEqual([...PROC_COMMODITY_IDS])
    expect(coverageScope({ asset: 'gold' })).toEqual([])
    expect(coverageScope({ commodity: 'malt', asset: 'wheat' })).toEqual(['malt'])
    expect(SPECIES_MIX).toEqual({ poultry: 0.6, swine: 0.4 })
  })

  it('the as-of month is always the first cell (a datetime is truncated, the horizon clamps) and a bad as-of throws', () => {
    upsertRequirements([req('P-2026-11', { month: '2026-11', source: 'plan', p10: 45_000, p50: 50_000, p90: 55_000 })])
    const res = coverageFor({ commodity: 'corn', asOf: '2026-11-08T10:00:00Z', horizonMonths: 2 })
    expect(res.ladders[0].asOf).toBe(AS_OF)
    expect(res.ladders[0].cells.map((c) => c.month)).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(res.ladders[0].cells[0]).toMatchObject({ r50: 50_000, sourceUsed: 'plan', monthsAhead: 0 })
    expect(coverageFor({ commodity: 'corn', asOf: AS_OF, horizonMonths: 99 }).ladders[0].cells).toHaveLength(25)
    expect(() => coverageFor({ asOf: '2026-13-01' })).toThrow(/asOf/)
    expect(() => coverageFor({ asOf: 'yesterday' })).toThrow(/ISO date/)
  })

  it('coverageSummaryAll: the worst status of the next six months by the frozen precedence, the headline shares, breaches and days of cover', () => {
    expect(worstStatus(['in_band', 'above_max', 'below_min', 'capped'])).toBe('capped')
    expect(worstStatus(['in_band', 'above_max', 'below_min'])).toBe('below_min')
    expect(worstStatus(['no_requirement', 'in_band', 'above_max'])).toBe('above_max')
    expect(worstStatus(['no_band', 'no_requirement', 'in_band'])).toBe('in_band')
    expect(worstStatus(['no_requirement', 'no_band'])).toBe('no_band')
    expect(worstStatus([])).toBe('no_requirement')
    seedCornBook()
    upsertInventory(stock({ id: 'INV-1', asOf: '2026-11-01', tonnes: 30_000 }))
    const rows = coverageSummaryAll(AS_OF)
    expect(rows.map((r) => r.commodity)).toEqual([...PROC_COMMODITY_IDS])
    const corn = rows.find((r) => r.commodity === 'corn')!
    const ladder = coverageFor({ commodity: 'corn', asOf: AS_OF }).ladders[0]
    expect(SUMMARY_STATUS_MONTHS).toBe(6)
    expect(ladder.cells.slice(0, 6).map((c) => c.status)).toEqual(['no_requirement', 'no_requirement', 'capped', 'below_min', 'below_min', 'below_min'])
    expect(corn).toEqual({ commodity: 'corn', next3mPct: ladder.summary.next3mPriceProtectedPct, next12mPct: ladder.summary.next12mPriceProtectedPct, status: 'capped', breaches: ladder.summary.breaches, daysOfCover: ladder.summary.daysOfCover })
    expect(corn.daysOfCover).toBeGreaterThan(0)
    expect(corn.breaches).toBeGreaterThan(0)
    expect(rows.find((r) => r.commodity === 'ethanol')).toEqual({ commodity: 'ethanol', next3mPct: null, next12mPct: null, status: 'no_requirement', breaches: 0, daysOfCover: null })
  })

  it('referenceUsdT falls back budget → landed strip at the budget origin (complete chains only) → null, and the cells size their FX exposure off it', () => {
    upsertRequirements(monthRange('2027-01', 6).map((m) => req(`M-${m}`, { month: m })))
    upsertBudgets([budget('2027-01', 300)])
    seedReference()
    const ref = referenceUsdTFor('corn', MONTHS, AS_OF)
    expect(ref.budgetMonths).toEqual(['2027-01'])
    expect(ref.byMonth['2027-01']).toBe(300)
    const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    const landed = landedCost(r.input!)
    expect(landed.cifUsdT).not.toBeNull()
    expect(ref.byMonth['2027-03']).toBeCloseTo(landed.ddpMillUsdT, 9)
    expect(ref.byMonth['2026-11']).toBeCloseTo(landed.ddpMillUsdT, 9)
    expect(ref.landedMonths).toEqual(['2026-11', '2026-12', '2027-02', '2027-03'])
    expect(ref.landedSource).toContain('ZC ZCH27 settle 455.25')
    expect(ref.byMonth['2027-05']).toBeNull()
    expect(ref.unpricedMonths).toHaveLength(20)
    expect(ref.note).toContain('US 2027-04: missing prices')
    const res = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(cell(res, 'corn', '2027-01').openUsdExposure).toBe(90_000 * 300)
    expect(cell(res, 'corn', '2027-03').openUsdExposure).toBeCloseTo(90_000 * landed.ddpMillUsdT, 6)
    expect(cell(res, 'corn', '2027-05').openUsdExposure).toBeNull()
    expect(res.provenance.modeled).toBe(true)
    expect(res.provenance.note).toContain('corn: no reference USD/t for 20 of 25 months')
    expect(referenceUsdTFor('ethanol', ['2027-01'], AS_OF)).toMatchObject({ byMonth: { '2027-01': null }, unpricedMonths: ['2027-01'], note: expect.stringContaining('no reference route') })
  })

  it('every stock count reaches the ladder as stored: a zero count stops delivered contracts counting, a count dated after the as-of is unseen', () => {
    upsertRequirements([req('M-2026-12', { month: '2026-12' }), req('M-2027-01')])
    upsertContract(contract({ id: 'C-DEL-DEC', deliveryMonth: '2026-12', quantityT: 30_000, priceType: 'fixed', fixedPrice: 250, status: 'delivered' }))
    expect(cell(coverageFor({ commodity: 'corn', asOf: AS_OF }), 'corn', '2026-12')).toMatchObject({ volumeSecuredT: 30_000, contractIds: ['C-DEL-DEC'], inventoryT: 0 })
    upsertInventory(stock({ id: 'INV-ZERO', asOf: '2026-11-01', tonnes: 0 }))
    expect(cell(coverageFor({ commodity: 'corn', asOf: AS_OF }), 'corn', '2026-12')).toMatchObject({ volumeSecuredT: 0, contractIds: [], inventoryT: 0 })
    upsertInventory(stock({ id: 'INV-LATER', asOf: '2026-11-09', tonnes: 50_000 }))
    const before = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(cell(before, 'corn', '2026-12')).toMatchObject({ inventoryT: 0, inventoryIds: [] })
    expect(before.ladders[0].summary.daysOfCover).toBe(0)
    const after = coverageFor({ commodity: 'corn', asOf: '2026-11-09' })
    expect(cell(after, 'corn', '2026-12')).toMatchObject({ inventoryT: 50_000, inventoryIds: ['INV-LATER'] })
    expect(after.ladders[0].summary.daysOfCover).toBeGreaterThan(0)
  })

  it("an entity scope ladders the unit's requirements, contracts and stock; its own hedges count, group-level hedges do not", () => {
    seedCornBook()
    upsertRequirements([req('M-mag-2027-01', { entityId: 'magnolia', p10: 14_000, p50: 20_000, p90: 28_000 })])
    upsertContract(contract({ id: 'C-MAG-JAN', entityId: 'magnolia', deliveryMonth: '2027-01', quantityT: 10_000, priceType: 'fixed', fixedPrice: 270 }))
    upsertHedge(hedge({ id: 'H-BMEG-MAR', entityId: 'bmeg', lots: 10, linkedMonths: [{ month: '2027-03', share: 1 }] }))
    const group = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(cell(group, 'corn', '2027-01')).toMatchObject({ r50: 110_000, volumeSecuredT: 65_000, contractIds: ['C-FIX-JAN', 'C-MAG-JAN'] })
    expect(cell(group, 'corn', '2027-03').hedgeIds).toEqual(['H-BMEG-MAR', 'H-ZC-MAR'])
    const bmeg = coverageFor({ commodity: 'corn', entityId: 'bmeg', asOf: AS_OF })
    expect(cell(bmeg, 'corn', '2027-01')).toMatchObject({ r50: 90_000, volumeSecuredT: 55_000, contractIds: ['C-FIX-JAN'] })
    expect(cell(bmeg, 'corn', '2027-03')).toMatchObject({ hedgeIds: ['H-BMEG-MAR'] })
    expect(cell(bmeg, 'corn', '2027-03').derivativeT).toBeCloseTo(10 * ZC_T, 6)
    expect(cell(coverageFor({ commodity: 'corn', entityId: 'magnolia', asOf: AS_OF }), 'corn', '2027-01')).toMatchObject({ r50: 20_000, volumeSecuredT: 10_000, contractIds: ['C-MAG-JAN'] })
  })
})

describe('adversarial review fixes', () => {
  it('fix 6: a budget set after the as-of date is unseen (no leakage into a backtest or a past-dated mark); set on or before it, it is the reference; a later version set later never shadows the one known', () => {
    upsertRequirements([req('M-2027-01')])
    seedReference()
    const landed = landedCost(resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-01', asOf: AS_OF }).input!)
    upsertBudgets([{ ...budget('2027-01', 300), setAt: '2026-11-09T00:00:00Z' }])
    const late = referenceUsdTFor('corn', ['2027-01'], AS_OF)
    expect(late).toMatchObject({ budgetMonths: [], landedMonths: ['2027-01'] })
    expect(late.byMonth['2027-01']).toBeCloseTo(landed.ddpMillUsdT, 9)
    expect(budgetFor('corn', '2027-01', AS_OF)).toBeNull()
    expect(cell(coverageFor({ commodity: 'corn', asOf: AS_OF }), 'corn', '2027-01').openUsdExposure).toBeCloseTo(90_000 * landed.ddpMillUsdT, 6)
    expect(cell(coverageFor({ commodity: 'corn', asOf: '2026-11-09' }), 'corn', '2027-01').openUsdExposure).toBe(90_000 * 300)
    upsertBudgets([{ ...budget('2027-01', 300), setAt: '2026-11-08T22:30:00Z' }])
    expect(budgetFor('corn', '2027-01', AS_OF)?.budgetUsdT).toBe(300)
    expect(cell(coverageFor({ commodity: 'corn', asOf: AS_OF }), 'corn', '2027-01').openUsdExposure).toBe(90_000 * 300)
    upsertBudgets([{ ...budget('2027-01', 320), id: 'B-2027-v2-corn-2027-01', version: 2, setAt: '2026-11-20T00:00:00Z' }])
    expect(budgetFor('corn', '2027-01', AS_OF)?.budgetUsdT).toBe(300)
    expect(referenceUsdTFor('corn', ['2027-01'], AS_OF).byMonth['2027-01']).toBe(300)
    expect(referenceUsdTFor('corn', ['2027-01'], '2026-11-20').byMonth['2027-01']).toBe(320)
    expect(budgetFor('corn', '2027-01', '2026-11-20')).toMatchObject({ version: 2, budgetUsdT: 320 })
    expect(budgetFor('corn', '2027-01-15', '2026-11-20')?.version).toBe(2)
  })

  it('fix 8: a stock count stamped with a datetime on the as-of day reaches the ladder — the pure ladder applies the date rule, one place', () => {
    upsertRequirements([req('M-2026-12', { month: '2026-12' })])
    upsertInventory(stock({ id: 'INV-T', asOf: '2026-11-08T10:00:00Z', tonnes: 20_000 }))
    expect(listInventory({ commodity: 'corn', asOfMax: AS_OF })).toEqual([])
    const res = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(cell(res, 'corn', '2026-12')).toMatchObject({ inventoryT: 20_000, inventoryIds: ['INV-T'] })
    expect(res.ladders[0].summary.daysOfCover).toBeGreaterThan(0)
    expect(cell(coverageFor({ commodity: 'corn', asOf: '2026-11-07' }), 'corn', '2026-12')).toMatchObject({ inventoryT: 0, inventoryIds: [] })
  })

  it('fix 10: a strip-priced line reads its strip once and resolves the legs only for the months it settles — a sparse store costs a fraction of the reads, the references unchanged', () => {
    const db = useTestDb()
    ensureProcurement()
    seedReference()
    upsertRequirements(monthRange('2027-01', 6).map((m) => req(`M-${m}`, { month: m })))
    const reads = (fn: () => void): number => {
      const orig = db.prepare.bind(db)
      let n = 0
      db.prepare = ((sql: string) => {
        n++
        return orig(sql)
      }) as typeof db.prepare
      try {
        fn()
      } finally {
        Reflect.deleteProperty(db, 'prepare')
      }
      return n
    }
    coverageFor({ commodity: 'corn', asOf: AS_OF })
    // 774 statements before the fix (a 36-month settle scan for each of the 20 unpriced months), 153 after
    expect(reads(() => coverageFor({ commodity: 'corn', asOf: AS_OF }))).toBeLessThan(300)
    const landed = landedCost(resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF }).input!)
    const ref = referenceUsdTFor('corn', MONTHS, AS_OF)
    expect(ref.landedMonths).toEqual(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03'])
    expect(ref.unpricedMonths).toHaveLength(20)
    expect(ref.byMonth['2027-03']).toBeCloseTo(landed.ddpMillUsdT, 9)
    expect(ref.byMonth['2027-04']).toBeNull()
    expect(ref.note).toContain('US 2027-04: missing prices')
    const res = coverageFor({ commodity: 'corn', asOf: AS_OF })
    expect(cell(res, 'corn', '2027-03').openUsdExposure).toBeCloseTo(90_000 * landed.ddpMillUsdT, 6)
    expect(cell(res, 'corn', '2027-04').openUsdExposure).toBeNull()
    expect(res.provenance.note).toContain('corn: no reference USD/t for 20 of 25 months (US 2027-04: missing prices')
  })
})
