import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, bucketFor as hubBucketFor, lotTonnes, monthRange, monthsAhead, requirementBand, type Contract, type Hedge, type Inventory, type ProcCommodityId, type ResolvedRequirement } from '../procurement'
import { bucketFor, cellStatus, coverageLadder, effectiveCorridor, poolCoverage, poolShare, substitutionSignal, type CoverageInputs } from './coverage'

// Fixtures: the spec's corn book as of 2026-11-08 (requirements Jan–Dec 2027, 90 kt a month).
const ZC = lotTonnes('ZC')
const AS_OF = '2026-11-08'
const JAN_TO_DEC_2027 = monthRange('2027-01', 12)

const req = (month: string, p50: number, p10: number, p90: number, commodity: ProcCommodityId = 'corn'): ResolvedRequirement => ({
  commodity,
  entityId: 'all',
  month,
  p10,
  p50,
  p90,
  sourceUsed: 'modeled',
  lineIds: [],
})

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
  quotaBucket: 'na',
  status: 'open',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'DEMO',
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...o,
})

const hedge = (o: Pick<Hedge, 'id' | 'root' | 'lots' | 'linkedMonths'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  contractMonth: '2027-03',
  side: 'buy',
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: '2026-11-06',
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
  tag: 'DEMO',
  ...o,
})

const inventory = (o: Pick<Inventory, 'id' | 'asOf' | 'location' | 'tonnes'> & Partial<Inventory>): Inventory => ({
  entityId: 'bmeg',
  commodity: 'corn',
  avgCostPhpT: null,
  source: 'manual',
  tag: 'DEMO',
  ...o,
})

const SPEC_CONTRACTS: Contract[] = [
  contract({ id: 'C-FIX-JAN', deliveryMonth: '2027-01', quantityT: 55_000, priceType: 'fixed', fixedPrice: 265 }),
  contract({ id: 'C-BASIS-MAR', deliveryMonth: '2027-03', quantityT: 60_000, priceType: 'basis', basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03' }),
  contract({ id: 'C-INDEX-MAY', deliveryMonth: '2027-05', quantityT: 30_000, priceType: 'index', indexRef: 'CBOT settle' }),
  contract({ id: 'C-DRAFT-JAN', deliveryMonth: '2027-01', quantityT: 40_000, priceType: 'fixed', fixedPrice: 260, status: 'draft' }),
]

const SPEC_HEDGES: Hedge[] = [
  hedge({
    id: 'H-ZC-MAR',
    root: 'ZC',
    lots: 200,
    linkedMonths: [
      { month: '2027-03', share: 0.5 },
      { month: '2027-04', share: 0.5 },
    ],
  }),
  hedge({ id: 'H-CALL-MAR', root: 'ZC', instrument: 'option_call', lots: 100, strike: 480, premium: 12.5, delta: 0.4, deltaSource: 'black76', linkedMonths: [{ month: '2027-03', share: 1 }] }),
  hedge({ id: 'H-FX-JAN', root: 'USDPHP', instrument: 'fx_forward', contractMonth: '2027-01', lots: 1, notionalUsd: 10_000_000, price: 63.5, linkedMonths: [{ month: '2027-01', share: 1 }] }),
]

const spec = (o: Partial<CoverageInputs> = {}): CoverageInputs => ({
  asOf: AS_OF,
  commodity: 'corn',
  requirements: JAN_TO_DEC_2027.map((m) => req(m, 90_000, 63_000, 124_000)),
  contracts: SPEC_CONTRACTS,
  fixations: [{ id: 'F-1', contractId: 'C-BASIS-MAR', fixedAt: '2026-11-05', tonnes: 20_000, futuresPrice: 441.5, note: null }],
  hedges: SPEC_HEDGES,
  inventory: [],
  policy: DEFAULT_POLICY,
  policyVersion: 1,
  referenceUsdT: Object.fromEntries(JAN_TO_DEC_2027.map((m) => [m, 320])),
  ...o,
})

const cell = (ladder: ReturnType<typeof coverageLadder>, month: string) => {
  const c = ladder.cells.find((x) => x.month === month)
  if (!c) throw new Error(`no cell ${month}`)
  return c
}

describe('coverage ladder (spec fixture: corn as of 2026-11-08)', () => {
  const ladder = coverageLadder(spec())

  it('builds one cell per month from the as-of month through the inclusive horizon, bucketed and banded', () => {
    expect(bucketFor).toBe(hubBucketFor)
    expect(ladder.cells).toHaveLength(25)
    expect(ladder.cells[0]).toMatchObject({ month: '2026-11', monthsAhead: 0, bucket: 'M0-2', status: 'no_requirement', sourceUsed: null })
    expect(ladder.cells[24]).toMatchObject({ month: '2028-11', monthsAhead: 24, bucket: 'M19-24' })
    expect(cell(ladder, '2027-01')).toMatchObject({ monthsAhead: 2, bucket: 'M0-2', band: { minPct: 90, targetPct: 100, maxPct: 105, approver: 'desk' }, sourceUsed: 'modeled' })
    expect(cell(ladder, '2027-03').bucket).toBe('M3-4')
    expect(ladder).toMatchObject({ commodity: 'corn', asOf: AS_OF, policyVersion: 1 })
    expect(coverageLadder(spec({ horizonMonths: 11 })).cells).toHaveLength(12)
  })

  it('Jan: counts the open fixed contract, ignores the draft, and the P10 cap (70) lowers the 90/105 corridor to 70/70 → capped', () => {
    const jan = cell(ladder, '2027-01')
    expect(jan).toMatchObject({ r10: 63_000, r50: 90_000, r90: 124_000, inventoryT: 0, volumeSecuredT: 55_000, priceProtectedT: 55_000, basisFixedT: 55_000, derivativeT: 0 })
    expect(jan.contractIds).toEqual(['C-FIX-JAN'])
    expect(jan.pct.volumeSecured).toBeCloseTo(61.111, 2)
    expect(jan.pct.priceProtected).toBeCloseTo(61.111, 2)
    expect(jan.pct.basisFixed).toBeCloseTo(61.111, 2)
    expect(jan.pct.inventory).toBe(0)
    expect(jan.pct.derivative).toBe(0)
    expect(jan.p10CapPct).toBeCloseTo(70, 9)
    expect(jan.effectiveMinPct).toBe(70)
    expect(jan.effectiveMaxPct).toBe(70)
    expect(jan.status).toBe('capped')
    expect(jan.breaches).toEqual(['below_min'])
  })

  it('Mar: fixation plus delta-adjusted futures and call; 70/70 is not capped (strict), so the shortfall reads below_min', () => {
    const mar = cell(ladder, '2027-03')
    const futuresT = 200 * ZC * 0.5
    const callT = 100 * ZC * 0.4
    expect(futuresT).toBeCloseTo(12_700, -1)
    expect(callT).toBeCloseTo(5_080, -1)
    expect(mar.derivativeT).toBeCloseTo(futuresT + callT, 6)
    expect(mar.priceProtectedT).toBeCloseTo(20_000 + futuresT + callT, 6)
    expect(mar.priceProtectedT).toBeCloseTo(37_780, -1)
    expect(mar.volumeSecuredT).toBe(60_000)
    expect(mar.basisFixedT).toBe(60_000)
    expect(mar.pct.derivative).toBeCloseTo(19.76, 1)
    expect(mar.hedgeIds).toEqual(['H-ZC-MAR', 'H-CALL-MAR'])
    expect(mar.band).toMatchObject({ minPct: 70, maxPct: 100 })
    expect(mar.effectiveMinPct).toBe(70)
    expect(mar.effectiveMaxPct).toBe(70)
    expect(mar.status).toBe('below_min')
    expect(mar.breaches).toEqual(['below_min'])
  })

  it('Apr carries the other half of the futures; May secures volume on an index contract without protecting its price', () => {
    const apr = cell(ladder, '2027-04')
    expect(apr.derivativeT).toBeCloseTo(200 * ZC * 0.5, 6)
    expect(apr.priceProtectedT).toBeCloseTo(apr.derivativeT, 9)
    expect(apr.volumeSecuredT).toBe(0)
    expect(apr).toMatchObject({ bucket: 'M5-6', effectiveMinPct: 50, effectiveMaxPct: 70, status: 'below_min' })
    const may = cell(ladder, '2027-05')
    expect(may).toMatchObject({ volumeSecuredT: 30_000, priceProtectedT: 0, basisFixedT: 0, derivativeT: 0, contractIds: ['C-INDEX-MAY'], status: 'below_min' })
    expect(may.pct.volumeSecured).toBeCloseTo(33.333, 2)
    expect(may.pct.priceProtected).toBe(0)
  })

  it('FX: the forward covers part of the open USD exposure and never enters the tonnes, whatever its instrument says', () => {
    const jan = cell(ladder, '2027-01')
    expect(jan.fxHedgedUsd).toBe(10_000_000)
    expect(jan.openUsdExposure).toBe(28_800_000) // (55,000 unlocked + 35,000 unbought) × 320
    expect(jan.pct.fxCovered).toBeCloseTo(34.722, 2)
    expect(jan.hedgeIds).toEqual(['H-FX-JAN'])
    expect(jan.derivativeT).toBe(0)
    expect(cell(ladder, '2027-02').pct.fxCovered).toBe(0)
    expect(cell(ladder, '2028-01').openUsdExposure).toBeNull() // no reference price → unknown
    // A mislabelled FX leg (futures instrument on the USDPHP root) is still the FX leg: lotTonnes is never asked for it.
    const odd = hedge({ id: 'H-ODD', root: 'USDPHP', instrument: 'futures', lots: 5, notionalUsd: 2_000_000, side: 'sell', linkedMonths: [{ month: '2027-01', share: 1 }] })
    const withOdd = coverageLadder(spec({ hedges: [...SPEC_HEDGES, odd] }))
    expect(cell(withOdd, '2027-01').fxHedgedUsd).toBe(8_000_000)
    expect(cell(withOdd, '2027-01').derivativeT).toBe(0)
    // A locked FX rate on the contract removes its tonnes from the exposure.
    const locked = coverageLadder(spec({ contracts: SPEC_CONTRACTS.map((c) => (c.id === 'C-FIX-JAN' ? { ...c, fxRateLocked: 63.65 } : c)) }))
    expect(cell(locked, '2027-01').openUsdExposure).toBe(35_000 * 320)
  })

  it('summarises the first 3 and 12 cells and counts the breaching cells', () => {
    const s = ladder.summary
    expect(s.next3mPriceProtectedPct).toBeCloseTo(61.111, 2) // Nov, Dec (no requirement) and Jan
    const protected12 = 55_000 + cell(ladder, '2027-03').priceProtectedT + cell(ladder, '2027-04').priceProtectedT
    expect(s.next12mPriceProtectedPct).toBeCloseTo((100 * protected12) / 900_000, 9)
    expect(s.next12mPriceProtectedPct).toBeCloseTo(11.72, 1)
    expect(s.next12mVolumeSecuredPct).toBeCloseTo((100 * 145_000) / 900_000, 9)
    expect(s.derivativeSharePct).toBeCloseTo((100 * (cell(ladder, '2027-03').derivativeT + cell(ladder, '2027-04').derivativeT)) / 900_000, 9)
    expect(s.daysOfCover).toBe(0) // no stock, but a requirement exists
    // Jan–Nov 2027 fall short of their effective minimum; Dec (M13-18, min 0) is in band; 2028 has no requirement.
    expect(s.breaches).toBe(ladder.cells.filter((c) => c.breaches.length > 0).length)
    expect(s.breaches).toBe(11)
    expect(cell(ladder, '2027-12')).toMatchObject({ status: 'in_band', breaches: [], effectiveMinPct: 0, effectiveMaxPct: 40 })
  })

  it('ignores the book of other lines; a KE hedge covers a wheat line like ZW', () => {
    const foreign = [
      contract({ id: 'C-WHEAT', commodity: 'milling_wheat', entityId: 'smmi', deliveryMonth: '2027-01', quantityT: 50_000, priceType: 'fixed', fixedPrice: 300 }),
      ...SPEC_CONTRACTS,
    ]
    const ke = hedge({ id: 'H-KE', commodity: 'milling_wheat', root: 'KE', lots: 100, linkedMonths: [{ month: '2027-01', share: 1 }] })
    const corn = coverageLadder(spec({ contracts: foreign, hedges: [...SPEC_HEDGES, ke], inventory: [inventory({ id: 'INV-W', commodity: 'milling_wheat', asOf: '2026-11-01', location: 'Mabini', tonnes: 10_000 })] }))
    expect(cell(corn, '2027-01')).toMatchObject({ volumeSecuredT: 55_000, priceProtectedT: 55_000, derivativeT: 0, inventoryT: 0, contractIds: ['C-FIX-JAN'] })
    const wheat = coverageLadder(spec({ commodity: 'milling_wheat', requirements: [req('2027-01', 60_000, 56_000, 64_000, 'milling_wheat')], contracts: foreign, hedges: [...SPEC_HEDGES, ke] }))
    const jan = cell(wheat, '2027-01')
    expect(jan.derivativeT).toBeCloseTo(100 * lotTonnes('KE'), 6)
    expect(jan.priceProtectedT).toBeCloseTo(50_000 + 100 * lotTonnes('KE'), 6)
    expect(jan.contractIds).toEqual(['C-WHEAT'])
    expect(jan.hedgeIds).toEqual(['H-KE'])
  })

  it('refuses a malformed as-of date instead of producing NaN months or a ladder that silently starts next January', () => {
    expect(() => coverageLadder(spec({ asOf: 'tomorrow' }))).toThrow(/asOf/)
    expect(() => coverageLadder(spec({ asOf: '2026-13-40' }))).toThrow(/asOf/) // month 13 would have normalised to 2027-01
    expect(() => coverageLadder(spec({ asOf: '2026-00-10' }))).toThrow(/asOf/)
    expect(() => coverageLadder(spec({ asOf: '2026-11' }))).toThrow(/asOf/)
    expect(() => coverageLadder(spec({ asOf: '2026-11-08T00:00:00Z' }))).toThrow(/asOf/) // a date, never a datetime
    expect(coverageLadder(spec({ asOf: '2026-12-31' })).cells[0].month).toBe('2026-12')
  })

  it('a contract priced in PHP carries no USD exposure, like a locked FX rate; an AUD contract stays in the exposure for now', () => {
    const php = contract({ id: 'C-PHP-JAN', deliveryMonth: '2027-01', quantityT: 50_000, priceType: 'fixed', fixedPrice: 15_500, origin: 'PH', currency: 'PHP' })
    const usd = contract({ id: 'C-USD-JAN', deliveryMonth: '2027-01', quantityT: 20_000, priceType: 'fixed', fixedPrice: 265 })
    const jan = cell(coverageLadder(spec({ contracts: [php, usd], fixations: [], hedges: [] })), '2027-01')
    expect(jan).toMatchObject({ volumeSecuredT: 70_000, priceProtectedT: 70_000, contractIds: ['C-PHP-JAN', 'C-USD-JAN'] })
    expect(jan.openUsdExposure).toBe((20_000 + 20_000) * 320) // the USD contract plus the 20,000 t unbought; the peso tonnes are out
    expect(jan.pct.fxCovered).toBe(0)
    // The same book in USD or AUD keeps every contracted tonne in the USD exposure (AUD conversion is the FX resolver's call).
    for (const currency of ['USD', 'AUD'] as const) {
      const alt = cell(coverageLadder(spec({ contracts: [{ ...php, currency }, usd], fixations: [], hedges: [] })), '2027-01')
      expect(alt.openUsdExposure).toBe((70_000 + 20_000) * 320)
    }
  })
})

describe('policy engine invariant', () => {
  const horizonReqs = (ratioAt?: (h: number) => number) =>
    monthRange('2026-11', 25).map((m) => {
      const h = monthsAhead('2026-11', m)
      if (ratioAt) return req(m, 90_000, 90_000 * ratioAt(h), 90_000 * (2 - ratioAt(h)))
      const b = requirementBand(90_000, h)
      return req(m, b.p50, b.p10, b.p90)
    })

  it('with a horizon-shaped band (±6.4 % two months out) Jan is below_min with effectiveMin 90 under a 93.6 cap', () => {
    const ladder = coverageLadder(spec({ requirements: horizonReqs() }))
    const jan = cell(ladder, '2027-01')
    expect(jan.p10CapPct).toBeCloseTo(93.636, 2)
    expect(jan.effectiveMaxPct).toBeCloseTo(93.636, 2)
    expect(jan.effectiveMinPct).toBe(90)
    expect(jan.status).toBe('below_min')
    expect(jan.breaches).toEqual(['below_min'])
    // Twenty-four months out the band is ±30 % (cap 70) against a 0/0/25 options-only band.
    const far = cell(coverageLadder(spec({ requirements: horizonReqs(), contracts: [contract({ id: 'C-FAR', deliveryMonth: '2028-11', quantityT: 67_500, priceType: 'fixed', fixedPrice: 250 })] })), '2028-11')
    expect(far.p10CapPct).toBeCloseTo(70, 9)
    expect(far.pct.priceProtected).toBeCloseTo(75, 9)
    expect(far).toMatchObject({ effectiveMinPct: 0, effectiveMaxPct: 25, status: 'above_max', breaches: ['p10_cap', 'above_max'] })
  })

  it('a cell at 75 % with r10/r50 = 0.7 breaches the P10 cap, with or without a band', () => {
    const mar = cell(coverageLadder(spec({ contracts: [contract({ id: 'C-75', deliveryMonth: '2027-03', quantityT: 67_500, priceType: 'fixed', fixedPrice: 250 })], hedges: [] })), '2027-03')
    expect(mar.pct.priceProtected).toBeCloseTo(75, 9)
    expect(mar).toMatchObject({ effectiveMinPct: 70, effectiveMaxPct: 70, status: 'above_max', breaches: ['p10_cap', 'above_max'] })
    // Beyond the 24-month ladder there is no band, but the hard rule still applies.
    const beyond = coverageLadder(spec({ horizonMonths: 30, requirements: [req('2029-01', 90_000, 63_000, 124_000)], contracts: [contract({ id: 'C-29', deliveryMonth: '2029-01', quantityT: 67_500, priceType: 'fixed', fixedPrice: 250 })], hedges: [] }))
    expect(cell(beyond, '2029-01')).toMatchObject({ bucket: null, band: null, effectiveMinPct: null, effectiveMaxPct: null, status: 'no_band', breaches: ['p10_cap'] })
    expect(cell(beyond, '2029-01').p10CapPct).toBeCloseTo(70, 9)
  })

  it('a P10 collapse (r10/r50 = 0.5) never yields min > max: the near cells cap at 50/50', () => {
    const ladder = coverageLadder(spec({ requirements: horizonReqs(() => 0.5), hedges: [] }))
    for (const c of ladder.cells) {
      expect(c.p10CapPct).toBeCloseTo(50, 9)
      expect(c.effectiveMinPct).not.toBeNull()
      expect(c.effectiveMaxPct).not.toBeNull()
      expect(c.effectiveMinPct!).toBeLessThanOrEqual(c.effectiveMaxPct!)
      expect(c.effectiveMaxPct).toBe(Math.min(50, c.band!.maxPct))
      expect(c.status).not.toBe('no_requirement')
    }
    const jan = cell(ladder, '2027-01')
    expect(jan).toMatchObject({ effectiveMinPct: 50, effectiveMaxPct: 50, status: 'capped', breaches: ['p10_cap', 'above_max'] }) // 61 % protected
    expect(cell(ladder, '2026-11')).toMatchObject({ effectiveMinPct: 50, effectiveMaxPct: 50, status: 'capped', breaches: ['below_min'] }) // 0 % protected
    expect(cell(ladder, '2027-04')).toMatchObject({ effectiveMinPct: 50, effectiveMaxPct: 50, status: 'below_min' }) // M5-6 min 50: not capped (strict)
    expect(cell(ladder, '2027-06')).toMatchObject({ effectiveMinPct: 30, effectiveMaxPct: 50, status: 'below_min' })
    expect(ladder.cells.map((c) => c.status).filter((s) => s === 'capped')).toHaveLength(5) // ahead 0..4: M0-2 (90) and M3-4 (70)
  })

  it('exposes the corridor and status helpers to the chart layer', () => {
    expect(effectiveCorridor({ minPct: 90, maxPct: 105 }, 70)).toEqual({ effectiveMinPct: 70, effectiveMaxPct: 70 })
    expect(effectiveCorridor({ minPct: 30, maxPct: 70 }, 95)).toEqual({ effectiveMinPct: 30, effectiveMaxPct: 70 })
    expect(effectiveCorridor(null, 70)).toEqual({ effectiveMinPct: null, effectiveMaxPct: null })
    expect(effectiveCorridor({ minPct: 90, maxPct: 105 }, null)).toEqual({ effectiveMinPct: null, effectiveMaxPct: null })
    const band = { minPct: 90, maxPct: 105 }
    expect(cellStatus({ r50: 0, band, p10CapPct: null, priceProtectedPct: null })).toBe('no_requirement')
    expect(cellStatus({ r50: 1, band: null, p10CapPct: 70, priceProtectedPct: 80 })).toBe('no_band')
    expect(cellStatus({ r50: 1, band, p10CapPct: 70, priceProtectedPct: 95 })).toBe('capped')
    expect(cellStatus({ r50: 1, band, p10CapPct: 95, priceProtectedPct: 80 })).toBe('below_min')
    expect(cellStatus({ r50: 1, band, p10CapPct: 95, priceProtectedPct: 96 })).toBe('above_max')
    expect(cellStatus({ r50: 1, band, p10CapPct: 95, priceProtectedPct: 92 })).toBe('in_band')
    expect(cellStatus({ r50: 1, band, p10CapPct: 90, priceProtectedPct: 90 })).toBe('in_band') // cap equal to the minimum is not capped
  })

  it('hedge ceiling 20 % (soymeal, disclosed): 21 % of the requirement in ZM breaches it, 19.9 % does not', () => {
    const ZM = lotTonnes('ZM')
    const r50 = (200 * ZM) / 0.2 // 200 lots = exactly 20 %
    const soy = (lots: number) => coverageLadder(spec({ commodity: 'soymeal', requirements: [req('2027-03', r50, 0.9 * r50, 1.1 * r50, 'soymeal')], contracts: [], fixations: [], hedges: [hedge({ id: 'H-ZM', commodity: 'soymeal', root: 'ZM', lots, linkedMonths: [{ month: '2027-03', share: 1 }] })] }))
    expect(DEFAULT_POLICY.hedgeCeilingPct.soymeal?.pct).toBe(20)
    const breached = cell(soy(210), '2027-03')
    expect(breached.pct.derivative).toBeCloseTo(21, 9)
    expect(breached.breaches).toEqual(['hedge_ceiling', 'below_min'])
    expect(breached.status).toBe('below_min')
    const fine = cell(soy(199), '2027-03')
    expect(fine.pct.derivative).toBeCloseTo(19.9, 9)
    expect(fine.breaches).toEqual(['below_min'])
  })

  it('a short futures hedge reduces derivativeT and never makes priceProtected negative', () => {
    const short = hedge({ id: 'H-SHORT', root: 'ZC', side: 'sell', lots: 100, linkedMonths: [{ month: '2027-03', share: 1 }] })
    const alone = cell(coverageLadder(spec({ contracts: [], fixations: [], hedges: [short] })), '2027-03')
    expect(alone.derivativeT).toBeCloseTo(-100 * ZC, 6)
    expect(alone.priceProtectedT).toBe(0)
    expect(alone.pct.priceProtected).toBe(0)
    expect(alone.pct.derivative).toBeCloseTo((-100 * ZC * 100) / 90_000, 6)
    expect(alone.breaches).toEqual(['below_min'])
    const long = hedge({ id: 'H-LONG', root: 'ZC', lots: 200, linkedMonths: [{ month: '2027-03', share: 1 }] })
    const net = cell(coverageLadder(spec({ contracts: [], fixations: [], hedges: [long, short] })), '2027-03')
    expect(net.derivativeT).toBeCloseTo(100 * ZC, 6)
    expect(net.priceProtectedT).toBeCloseTo(100 * ZC, 6)
    expect(net.hedgeIds).toEqual(['H-LONG', 'H-SHORT'])
    // Only approved and open hedges count.
    const closed = cell(coverageLadder(spec({ contracts: [], fixations: [], hedges: [{ ...long, status: 'closed' }, { ...short, status: 'submitted' }] })), '2027-03')
    expect(closed.derivativeT).toBe(0)
    expect(closed.hedgeIds).toEqual([])
  })
})

describe('inventory layer', () => {
  it('allocates the latest count per location to the nearest months, counts it as secured and priced, and reports days of cover', () => {
    const rows = [
      inventory({ id: 'INV-1', asOf: '2026-11-01', location: 'Batangas', tonnes: 20_000 }), // superseded by the later count
      inventory({ id: 'INV-2', asOf: '2026-11-07', location: 'Batangas', tonnes: 30_000 }),
    ]
    const ladder = coverageLadder(spec({ inventory: rows }))
    expect(cell(ladder, '2026-11').inventoryT).toBe(0) // no requirement in the as-of month: carried forward
    const jan = cell(ladder, '2027-01')
    expect(jan).toMatchObject({ inventoryT: 30_000, inventoryIds: ['INV-2'], volumeSecuredT: 85_000, priceProtectedT: 85_000, basisFixedT: 55_000 })
    expect(jan.pct.inventory).toBeCloseTo(33.333, 2)
    expect(jan.pct.priceProtected).toBeCloseTo(94.444, 2)
    expect(jan.openUsdExposure).toBe((55_000 + 5_000) * 320) // stock carries no USD exposure
    expect(jan.status).toBe('capped')
    expect(jan.breaches).toEqual(['p10_cap', 'above_max'])
    expect(cell(ladder, '2027-02').inventoryT).toBe(0)
    // The spec fixture has no Nov/Dec requirement, so the first three cells hold Jan's 90,000 t alone:
    // 30,000 t ÷ (90,000 t / 91.3125 days) = 30.4375 days. With the as-of month modelled it is ≈ 10 days (next test).
    expect(ladder.summary.daysOfCover).toBeCloseTo(30.4375, 6)
    expect(ladder.summary.next3mPriceProtectedPct).toBeCloseTo(94.444, 2)
  })

  it('days of cover: stock over the average daily P50 of the first three cells, the as-of month included', () => {
    const requirements = monthRange('2026-11', 14).map((m) => req(m, 90_000, 63_000, 124_000))
    const ladder = coverageLadder(spec({ requirements, contracts: [], fixations: [], hedges: [], inventory: [inventory({ id: 'INV-DOC', asOf: '2026-11-07', location: 'Batangas', tonnes: 30_000 })] }))
    expect(cell(ladder, '2026-11')).toMatchObject({ inventoryT: 30_000, inventoryIds: ['INV-DOC'] })
    expect(cell(ladder, '2026-12').inventoryT).toBe(0)
    expect(ladder.summary.daysOfCover).toBeCloseTo((30_000 * 3 * 30.4375) / 270_000, 9) // 30 kt against 90 kt a month over Nov–Jan
    expect(ladder.summary.daysOfCover).toBeCloseTo(10.15, 2)
    expect(ladder.summary.next3mPriceProtectedPct).toBeCloseTo(11.111, 2)
  })

  it('carries the remainder forward across months, one location at a time', () => {
    const rows = [inventory({ id: 'INV-2', asOf: '2026-11-07', location: 'Batangas', tonnes: 30_000 }), inventory({ id: 'INV-4', asOf: '2026-11-07', location: 'Subic', tonnes: 120_000 })]
    const ladder = coverageLadder(spec({ inventory: rows }))
    expect(cell(ladder, '2027-01')).toMatchObject({ inventoryT: 90_000, inventoryIds: ['INV-2', 'INV-4'] })
    expect(cell(ladder, '2027-02')).toMatchObject({ inventoryT: 60_000, inventoryIds: ['INV-4'], volumeSecuredT: 60_000, priceProtectedT: 60_000 })
    expect(cell(ladder, '2027-03').inventoryT).toBe(0)
    expect(ladder.summary.daysOfCover).toBeCloseTo((150_000 * 3 * 30.4375) / 90_000, 6) // Jan's requirement alone in the first three cells again
    expect(coverageLadder(spec({ inventory: rows, requirements: [] })).summary.daysOfCover).toBeNull()
  })

  it('ignores a count dated after the as-of date: the earlier count of the same location stands, a count on the day counts', () => {
    const rows = [
      inventory({ id: 'INV-OLD', asOf: '2026-11-01', location: 'Batangas', tonnes: 20_000 }),
      inventory({ id: 'INV-FUTURE', asOf: '2027-06-30', location: 'Batangas', tonnes: 30_000 }), // a backtest must never see it
      inventory({ id: 'INV-SUBIC', asOf: '2026-11-09', location: 'Subic', tonnes: 40_000 }), // tomorrow: unknown today
    ]
    const ladder = coverageLadder(spec({ inventory: rows }))
    expect(cell(ladder, '2027-01')).toMatchObject({ inventoryT: 20_000, inventoryIds: ['INV-OLD'], volumeSecuredT: 75_000 })
    expect(ladder.cells.every((c) => !c.inventoryIds.includes('INV-FUTURE') && !c.inventoryIds.includes('INV-SUBIC'))).toBe(true)
    expect(ladder.summary.daysOfCover).toBeCloseTo((20_000 * 3 * 30.4375) / 90_000, 6)
    const onTheDay = coverageLadder(spec({ inventory: [...rows, inventory({ id: 'INV-TODAY', asOf: AS_OF, location: 'Subic', tonnes: 10_000 })] }))
    expect(cell(onTheDay, '2027-01')).toMatchObject({ inventoryT: 30_000, inventoryIds: ['INV-OLD', 'INV-TODAY'] })
    expect(coverageLadder(spec({ inventory: [rows[1]] })).summary.daysOfCover).toBe(0) // only a future count: no stock known
  })
})

describe('delivered contracts and stock on hand', () => {
  // The as-of month carries a requirement; a delivered fixed cargo and a delivered basis cargo (fully fixed) landed in it.
  const delivered: Contract[] = [
    contract({ id: 'C-DEL', deliveryMonth: '2026-11', quantityT: 50_000, priceType: 'fixed', fixedPrice: 262, status: 'delivered' }),
    contract({ id: 'C-DEL-BASIS', deliveryMonth: '2026-11', quantityT: 20_000, priceType: 'basis', basis: 45, futuresRoot: 'ZC', futuresMonth: '2026-12', status: 'delivered' }),
  ]
  const book = (o: Partial<CoverageInputs> = {}) =>
    spec({
      requirements: [req('2026-11', 90_000, 63_000, 124_000), ...JAN_TO_DEC_2027.map((m) => req(m, 90_000, 63_000, 124_000))],
      contracts: [...delivered, ...SPEC_CONTRACTS],
      fixations: [{ id: 'F-DEL', contractId: 'C-DEL-BASIS', fixedAt: '2026-10-20', tonnes: 20_000, futuresPrice: 430, note: null }],
      hedges: [],
      ...o,
    })

  it('with a stock count known at the as-of date, inventory is the source of truth and delivered contracts (and their fixations) are not counted', () => {
    const nov = cell(coverageLadder(book({ inventory: [inventory({ id: 'INV-NOV', asOf: '2026-11-07', location: 'Batangas', tonnes: 70_000 })] })), '2026-11')
    expect(nov).toMatchObject({ inventoryT: 70_000, volumeSecuredT: 70_000, priceProtectedT: 70_000, basisFixedT: 0, contractIds: [], inventoryIds: ['INV-NOV'] })
    expect(nov.pct.priceProtected).toBeCloseTo(77.778, 2) // 70,000 t of grain, not 140,000
    // A count of zero tonnes is still a count: the pipeline statuses alone are counted.
    const empty = cell(coverageLadder(book({ inventory: [inventory({ id: 'INV-ZERO', asOf: '2026-11-07', location: 'Batangas', tonnes: 0 })] })), '2026-11')
    expect(empty).toMatchObject({ inventoryT: 0, volumeSecuredT: 0, priceProtectedT: 0, contractIds: [] })
    // Open contracts in other months are unaffected by the rule.
    expect(cell(coverageLadder(book({ inventory: [inventory({ id: 'INV-NOV', asOf: '2026-11-07', location: 'Batangas', tonnes: 70_000 })] })), '2027-01')).toMatchObject({ volumeSecuredT: 55_000, priceProtectedT: 55_000, contractIds: ['C-FIX-JAN'] })
  })

  it('without any stock count, delivered contracts keep counting as before', () => {
    const nov = cell(coverageLadder(book()), '2026-11')
    expect(nov).toMatchObject({ inventoryT: 0, volumeSecuredT: 70_000, priceProtectedT: 70_000, basisFixedT: 70_000, contractIds: ['C-DEL', 'C-DEL-BASIS'] })
    expect(nov.pct.priceProtected).toBeCloseTo(77.778, 2)
    // A count dated after the as-of date, or a count of another line, is no count for this line.
    const future = coverageLadder(book({ inventory: [inventory({ id: 'INV-FUTURE', asOf: '2027-06-30', location: 'Batangas', tonnes: 70_000 })] }))
    expect(cell(future, '2026-11')).toMatchObject({ inventoryT: 0, volumeSecuredT: 70_000, priceProtectedT: 70_000, contractIds: ['C-DEL', 'C-DEL-BASIS'] })
    const otherLine = coverageLadder(book({ inventory: [inventory({ id: 'INV-W', commodity: 'milling_wheat', entityId: 'smmi', asOf: '2026-11-07', location: 'Mabini', tonnes: 70_000 })] }))
    expect(cell(otherLine, '2026-11')).toMatchObject({ inventoryT: 0, volumeSecuredT: 70_000, contractIds: ['C-DEL', 'C-DEL-BASIS'] })
  })
})

describe('feed-energy pool', () => {
  const rule = DEFAULT_POLICY.substitution

  it('substitutionSignal prefers wheat only below the ME ratio less the hurdle', () => {
    expect(substitutionSignal(20_000, 18_900, 'poultry', rule)).toEqual({ preferWheat: false, ratio: 0.945, threshold: expect.closeTo(0.933, 9) })
    const cheap = substitutionSignal(20_000, 18_500, 'poultry', rule)
    expect(cheap.preferWheat).toBe(true)
    expect(cheap.ratio).toBeCloseTo(0.925, 9)
    expect(substitutionSignal(20_000, 19_000, 'swine', rule)).toMatchObject({ preferWheat: true, threshold: expect.closeTo(0.959, 9) })
    expect(substitutionSignal(20_000, 19_000, 'poultry', rule).preferWheat).toBe(false)
    expect(substitutionSignal(0, 18_500, 'poultry', rule)).toEqual({ preferWheat: false, ratio: null, threshold: expect.closeTo(0.933, 9) })
  })

  it('substitutionSignal needs BOTH prices finite and positive: a wheat price coalesced to 0 never reads as "prefer wheat"', () => {
    const threshold = expect.closeTo(0.933, 9)
    expect(substitutionSignal(20_000, 0, 'poultry', rule)).toEqual({ preferWheat: false, ratio: null, threshold })
    expect(substitutionSignal(20_000, -5, 'poultry', rule)).toEqual({ preferWheat: false, ratio: null, threshold })
    expect(substitutionSignal(20_000, Number.NaN, 'poultry', rule)).toEqual({ preferWheat: false, ratio: null, threshold })
    expect(substitutionSignal(Number.POSITIVE_INFINITY, 18_500, 'poultry', rule).ratio).toBeNull()
    // The chain into the pool split: a null ratio yields no share, never the ~1.0 a zero ratio would.
    expect(poolShare(substitutionSignal(20_000, 0, 'poultry', rule).ratio, rule, 'poultry')).toBeNull()
  })

  it('poolShare is a logistic in the price ratio around the threshold with steepness k', () => {
    const threshold = rule.meRatio.poultry - rule.hurdlePct
    expect(poolShare(threshold, rule, 'poultry')).toBeCloseTo(0.5, 9)
    expect(poolShare(0.925, rule, 'poultry')).toBeCloseTo(1 / (1 + Math.exp(-0.2)), 9)
    expect(poolShare(threshold - 0.04, rule, 'poultry')).toBeCloseTo(0.731, 3)
    expect(poolShare(1, rule, 'poultry')).toBeLessThan(0.2)
    expect(poolShare(0.5, rule, 'poultry')).toBeGreaterThan(0.99)
    expect(poolShare(null, rule, 'swine')).toBeNull()
    expect(poolShare(Number.NaN, rule, 'swine')).toBeNull()
  })

  it('poolCoverage sums corn-equivalents: corn 1 : 1, feed wheat × the species-weighted ME ratio', () => {
    const corn = coverageLadder(spec())
    const wheat = coverageLadder(
      spec({
        commodity: 'feed_wheat',
        requirements: [req('2027-01', 40_000, 28_000, 52_000, 'feed_wheat')],
        contracts: [contract({ id: 'C-FW', commodity: 'feed_wheat', deliveryMonth: '2027-01', quantityT: 20_000, priceType: 'fixed', fixedPrice: 240, origin: 'AU', currency: 'AUD' })],
        fixations: [],
        hedges: [],
      }),
    )
    const soy = coverageLadder(spec({ commodity: 'soymeal', requirements: [req('2027-01', 10_000, 9_000, 11_000, 'soymeal')], contracts: [], fixations: [], hedges: [] }))
    const pool = poolCoverage(
      [
        { commodity: 'corn', ladder: corn },
        { commodity: 'feed_wheat', ladder: wheat },
        { commodity: 'soymeal', ladder: soy },
      ],
      rule,
      { poultry: 0.6, swine: 0.4 },
    )
    const factor = 0.6 * 0.948 + 0.4 * 0.974 // 0.9584
    expect(pool.asOf).toBe(AS_OF)
    expect(pool.lines).toEqual(['corn', 'feed_wheat'])
    expect(pool.cells).toHaveLength(25)
    const jan = pool.cells.find((c) => c.month === '2027-01')!
    expect(jan.cornEquivalentReqT).toBeCloseTo(90_000 + factor * 40_000, 6)
    expect(jan.cornEquivalentCoveredT).toBeCloseTo(55_000 + factor * 20_000, 6)
    expect(jan.pct).toBeCloseTo((100 * (55_000 + factor * 20_000)) / (90_000 + factor * 40_000), 9)
    expect(jan.byLine).toEqual({ corn: { reqT: 90_000, coveredT: 55_000 }, feed_wheat: { reqT: 40_000, coveredT: 20_000 } })
    expect(pool.cells.find((c) => c.month === '2026-11')).toMatchObject({ cornEquivalentReqT: 0, cornEquivalentCoveredT: 0, pct: null })
    // The mix is normalised, so shares in any unit give the same pool.
    expect(poolCoverage([{ commodity: 'feed_wheat', ladder: wheat }], rule, { poultry: 60, swine: 40 }).cells.find((c) => c.month === '2027-01')?.cornEquivalentReqT).toBeCloseTo(factor * 40_000, 6)
    expect(poolCoverage([], rule, { poultry: 1, swine: 0 })).toEqual({ asOf: '', lines: [], cells: [] })
  })
})
