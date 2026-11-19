import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { DEFAULT_POLICY, HEDGE_ROOT_SPECS, monthRange, type BudgetRow, type Contract, type FxQuote, type Hedge, type ProcCommodityId, type RequirementLine } from '../../shared/procurement.js'
import { black76Call } from '../../shared/procurement/black76.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import { coverageFor } from './coverage.js'
import { EXPIRED_WORTHLESS_NOTE, LINEAR_DELTA_NOTE, OPTION_RATE, STORED_DELTA_NOTE, commodityHedgeMtm, exposureView, optionMarketOf, fiscalYearOf, fxLegMtmPhp, ppvAttribution, realisedPnlUsd, type PpvComponents } from './exposure.js'
import { FX_FIX } from './fx.js'
import { resolveLandedInput } from './landedCost.js'
import { ensureProcurement, upsertBudgets, upsertContract, upsertHedge, upsertRequirements } from './repo.js'
import { DEFAULT_VOLS_ANNUAL, marginStress } from './risk.js'

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143
const ZC = HEDGE_ROOT_SPECS.ZC.pointValue

const bar = (symbol: string, close: number, date = SNAP) => upsertContractBars([{ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'yahoo' }])
const yahoo = (symbol: string, close: number, date = SNAP) => upsertDailyBars([{ symbol, date, close, source: 'yahoo' }])

const hedge = (o: Pick<Hedge, 'id'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 200,
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: '2026-10-15',
  counterparty: null,
  linkedMonths: [{ month: '2027-03', share: 1 }],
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

const contract = (o: Pick<Contract, 'id'> & Partial<Contract>): Contract => ({
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: null,
  dischargePort: null,
  incoterm: 'CFR',
  quantityT: 55_000,
  tolerancePct: 0.05,
  shipmentStart: '2026-12-01',
  shipmentEnd: '2026-12-20',
  deliveryMonth: '2027-01',
  priceType: 'fixed',
  currency: 'USD',
  fixedPrice: 265,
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

const req = (month: string): RequirementLine => ({ id: `M-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'modeled', p10: 63_000, p50: 90_000, p90: 124_000, derivation: null, modelId: null, asOf: SNAP, tag: 'live' })

/** A hand-entered budget row (no components) at the 63.65 FX assumption, set well before the as-of. */
const budgetRow = (commodity: ProcCommodityId, month: string, budgetUsdT: number, budgetPhpT: number): BudgetRow => ({ id: `B-${month.slice(0, 4)}-v1-${commodity}-${month}`, fiscalYear: Number(month.slice(0, 4)), version: 1, commodity, month, budgetUsdT, budgetPhpT, fxAssumption: 63.65, components: null, setAt: '2026-01-05T00:00:00Z', setBy: 'cfo', tag: 'live' })

const corn = (asOf = AS_OF) => {
  const view = exposureView(asOf, { commodity: 'corn' })
  return { view, line: view.byCommodity[0] }
}

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('exposureView: hedge marks', () => {
  it('marks a long future at the stored settle: 200 ZC at 455.25 against 441.5 → −137,500 USD, pesos at the spot, one snapshot per line', () => {
    yahoo('PHP=X', PHP)
    yahoo('ZC=F', 441.5)
    bar('ZCH27', 441.5)
    upsertHedge(hedge({ id: 'H1' }))
    const { view, line } = corn()
    expect(view.asOf).toBe(AS_OF)
    expect(line.hedgeMtmUsd).toBeCloseTo((441.5 - 455.25) * ZC * 200, 6)
    expect(line.hedgeMtmUsd).toBe(-137_500)
    expect(line.hedgeMtmPhp).toBeCloseTo(-137_500 * PHP, 6)
    expect(line).toMatchObject({ commodity: 'corn', contractMtmUsd: null, realisedYtdUsd: null, ppvVsBudgetPhp: null, ppvSplit: null })
    expect(view.prices).toHaveLength(1)
    expect(view.prices[0]).toMatchObject({ root: 'ZC', fx: { usdPhp: PHP, asOf: SNAP } })
    expect(view.prices[0].months.find((m) => m.month === '2027-03')).toEqual({ month: '2027-03', settle: 441.5, source: 'yahoo', asOf: SNAP })
    expect(view.prices[0].note).toBeNull()
    expect(view.provenance.asOf).toBe(SNAP)
    expect(view.provenance.note).toBeUndefined()
    expect(view.provenance.source).toContain('Yahoo PHP=X (indicative)')
    const sell = exposureView(AS_OF, { commodity: 'corn', entityId: 'bmeg' })
    expect(sell.byCommodity[0].hedgeMtmUsd).toBeNull()
  })

  it('marks an FX leg in pesos at the spot and adds it to the peso MTM; the USD figure counts commodity legs only', () => {
    yahoo('PHP=X', PHP)
    upsertHedge(hedge({ id: 'FX1', instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2027-01', lots: 1, notionalUsd: 10_000_000, price: 63.5, linkedMonths: [{ month: '2027-01', share: 1 }] }))
    const { line } = corn()
    expect(line.hedgeMtmUsd).toBeNull()
    expect(line.hedgeMtmPhp).toBeCloseTo((PHP - 63.5) * 10_000_000, 6)
    expect(fxLegMtmPhp(hedge({ id: 'x', instrument: 'fx_option', root: 'USDPHP', notionalUsd: 1_000_000, price: 63, delta: 0.5, side: 'sell' }), 64)).toBeCloseTo(-500_000, 9)
    bar('ZCH27', 441.5)
    upsertHedge(hedge({ id: 'H1' }))
    const both = corn().line
    expect(both.hedgeMtmUsd).toBe(-137_500)
    expect(both.hedgeMtmPhp).toBeCloseTo(-137_500 * PHP + (PHP - 63.5) * 10_000_000, 6)
    expect(both.marginStressUsd).toBeCloseTo(marginStress([hedge({ id: 'H1' })], DEFAULT_POLICY, { usdPhp: PHP }).totalUsd, 6)
  })

  it('marks options on the premium basis: Black-76 on the settle when the stored delta is Black-76, else the labelled linear-delta approximation', () => {
    yahoo('PHP=X', PHP)
    bar('ZCH27', 441.5)
    const call = hedge({ id: 'C1', instrument: 'option_call', lots: 100, strike: 480, premium: 12.5, delta: 0.4, deltaSource: 'black76' })
    // The pricer's chain on this db: one bar (no realised vol) and no factors → the default vol; no ^IRX → OPTION_RATE; T to the ZCH27 option's last trade (2027-02-19).
    const sigma = DEFAULT_POLICY.options.volMultiplier * DEFAULT_VOLS_ANNUAL.corn
    const T = (Date.parse('2027-02-19') - Date.parse(AS_OF)) / 86_400_000 / 365
    const value = black76Call(441.5, 480, sigma, T, OPTION_RATE)
    const market = optionMarketOf(call, AS_OF, DEFAULT_POLICY, new Map())
    expect(market).toMatchObject({ sigma, r: OPTION_RATE, sigmaSource: 'default', expiry: { lastTrade: '2027-02-19' } })
    expect(commodityHedgeMtm(call, 441.5, market).mtmUsd).toBeCloseTo((value - 12.5) * ZC * 100, 9)
    expect(commodityHedgeMtm({ ...call, deltaSource: 'linear' }, 441.5)).toEqual({ mtmUsd: (441.5 - 455.25) * 0.4 * ZC * 100, method: 'linear_delta', note: LINEAR_DELTA_NOTE })
    expect(commodityHedgeMtm({ ...call, deltaSource: 'manual', delta: 0.3 }, 441.5)).toEqual({ mtmUsd: (441.5 - 455.25) * 0.3 * ZC * 100, method: 'linear_delta', note: STORED_DELTA_NOTE })
    // Past the option's expiry the mark is the intrinsic value.
    const expired = optionMarketOf(call, '2027-02-22', DEFAULT_POLICY, new Map())
    expect(commodityHedgeMtm(call, 500, expired).mtmUsd).toBeCloseTo((500 - 480 - 12.5) * ZC * 100, 9)
    expect(commodityHedgeMtm({ ...call, premium: null }, 441.5, market)).toMatchObject({ mtmUsd: null, note: expect.stringContaining('without strike or premium') })
    // A month the root lists no option for cannot be marked, said.
    const serial = optionMarketOf({ ...call, contractMonth: '2027-04' }, AS_OF, DEFAULT_POLICY, new Map())
    expect(commodityHedgeMtm(call, 441.5, serial)).toMatchObject({ mtmUsd: null, note: expect.stringContaining('no listed standard option') })
    upsertHedge(call)
    const b76 = corn()
    // The view values the option at its settle's own date (the snapshot day), never the clock: T from there.
    const atSettle = black76Call(441.5, 480, sigma, (Date.parse('2027-02-19') - Date.parse(SNAP)) / 86_400_000 / 365, OPTION_RATE)
    expect(b76.line.hedgeMtmUsd).toBeCloseTo((atSettle - 12.5) * ZC * 100, 6)
    expect(b76.view.provenance.modeled).toBe(true)
    upsertHedge({ ...call, deltaSource: 'linear' })
    const lin = corn()
    expect(lin.line.hedgeMtmUsd).toBeCloseTo(-27_500, 6)
    expect(lin.view.provenance.note).toContain(`corn: C1 ${LINEAR_DELTA_NOTE}`)
  })

  it('answers null with a note naming the fix when a counted leg has no settle, and null without a note when there is nothing to mark', () => {
    yahoo('PHP=X', PHP)
    yahoo('ZC=F', 441.5)
    upsertHedge(hedge({ id: 'H1' }))
    const { view, line } = corn()
    expect(line.hedgeMtmUsd).toBeNull()
    expect(line.hedgeMtmPhp).toBeNull()
    expect(view.provenance.note).toContain('corn: H1 ZCH27 has no settle on or before 2026-11-08 — run npm run data:yahoo')
    expect(line.marginStressUsd).toBeCloseTo(marginStress([hedge({ id: 'H1' })], DEFAULT_POLICY, { usdPhp: PHP }, { priceByRoot: { ZC: 441.5 } }).totalUsd, 6)
    const all = exposureView(AS_OF)
    expect(all.byCommodity).toHaveLength(8)
    expect(all.prices).toHaveLength(8)
    const soymeal = all.byCommodity.find((l) => l.commodity === 'soymeal')!
    expect(soymeal).toEqual({ commodity: 'soymeal', openTonnesByMonth: expect.any(Array), hedgeMtmUsd: null, hedgeMtmPhp: null, contractMtmUsd: null, realisedYtdUsd: null, ppvVsBudgetPhp: null, ppvSplit: null, marginStressUsd: null })
    expect(all.provenance.note).not.toContain('soymeal:')
    expect(all.provenance.note).toContain('ethanol: no reference price')
    expect(() => exposureView('2026-13-01')).toThrow(/asOf/)
  })

  it('without any USD/PHP rate the peso figures and the margin stress are null and the note names the fix', () => {
    bar('ZCH27', 441.5)
    upsertHedge(hedge({ id: 'H1' }))
    const { view, line } = corn()
    expect(line.hedgeMtmUsd).toBe(-137_500)
    expect(line.hedgeMtmPhp).toBeNull()
    expect(line.marginStressUsd).toBeNull()
    expect(view.provenance.note).toContain(`corn: no USD/PHP rate stored on or before ${AS_OF} — ${FX_FIX}`)
    expect(view.provenance.note).toContain(`corn: margin stress needs a USD/PHP rate — ${FX_FIX}`)
    expect(view.provenance.source).toContain('no USD/PHP rate')
    expect(view.provenance.asOf).toBe(SNAP)
  })

  it('sums the realised P&L of the hedges closed in the fiscal year on or before the as-of (options at their premium, FX legs at the close rate)', () => {
    yahoo('PHP=X', PHP)
    upsertHedge(hedge({ id: 'R1', lots: 10, status: 'closed', closePrice: 470, closeDate: '2026-03-15' }))
    upsertHedge(hedge({ id: 'R2', instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2026-06', lots: 1, notionalUsd: 5_000_000, price: 63, status: 'closed', closePrice: 64, closeDate: '2026-06-30' }))
    upsertHedge(hedge({ id: 'R3', lots: 10, status: 'closed', closePrice: 400, closeDate: '2025-12-31' }))
    upsertHedge(hedge({ id: 'R4', lots: 10, status: 'closed', closePrice: 400, closeDate: '2026-11-20' }))
    expect(realisedPnlUsd(hedge({ id: 'R1', lots: 10, status: 'closed', closePrice: 470 }))).toBe((470 - 455.25) * ZC * 10)
    expect(realisedPnlUsd(hedge({ id: 'o', instrument: 'option_put', side: 'sell', lots: 4, strike: 440, premium: 9, status: 'closed', closePrice: 4 }))).toBe((4 - 9) * ZC * 4 * -1)
    expect(realisedPnlUsd(hedge({ id: 'n', status: 'closed' }))).toBeNull()
    expect(fiscalYearOf('2026-11-08')).toBe(2026)
    const { line } = corn()
    expect(line.realisedYtdUsd).toBeCloseTo(7_375 + ((64 - 63) * 5_000_000) / 64, 6)
    expect(line.hedgeMtmUsd).toBeNull()
    expect(corn('2026-12-01').line.realisedYtdUsd).toBeCloseTo(7_375 + 78_125 + (400 - 455.25) * ZC * 10, 6)
    upsertHedge(hedge({ id: 'R5', lots: 1, status: 'closed', closePrice: null, closeDate: '2026-07-01' }))
    const broken = corn()
    expect(broken.line.realisedYtdUsd).toBeNull()
    expect(broken.view.provenance.note).toContain('corn: closed hedge R5 has no close price')
    upsertHedge(hedge({ id: 'R5', status: 'cancelled' }))
    upsertHedge(hedge({ id: 'R6', lots: 1, status: 'closed', closePrice: 460, closeDate: null }))
    const undated = corn()
    expect(undated.line.realisedYtdUsd).toBeNull()
    expect(undated.view.provenance.note).toContain('corn: closed hedge R6 has no close date')
  })
})

describe('exposureView: fixed contracts, open tonnes and PPV', () => {
  /** The research reference: ZCH27 settle, Yahoo PHP=X and the Gulf–Japan freight proxy. */
  function seedReference(): void {
    bar('ZCH27', 455.25)
    yahoo('PHP=X', PHP)
    upsertMacro([{ seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' }])
  }

  it('marks a fixed contract at its own origin and legs: landed at the strip less landed at the fixed price, gain positive when the market is above the fix', () => {
    seedReference()
    upsertContract(contract({ id: 'C-FIX' }))
    upsertContract(contract({ id: 'C-DRAFT', status: 'draft', fixedPrice: 100 }))
    const input = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-01', asOf: AS_OF }).input!
    const current = landedCost(input)
    const fixed = landedCost({ ...input, price: { basis: 'cfr', value: 265, currency: 'USD' } })
    expect(current.ddpMillUsdT).toBeGreaterThan(fixed.ddpMillUsdT)
    const { view, line } = corn()
    expect(line.contractMtmUsd).toBeCloseTo((current.ddpMillUsdT - fixed.ddpMillUsdT) * 55_000, 6)
    expect(line.contractMtmUsd).toBeGreaterThan(0)
    expect(view.provenance.modeled).toBe(true)
    upsertContract(contract({ id: 'C-FIX', fixedPrice: 400 }))
    expect(corn().line.contractMtmUsd).toBeLessThan(0)
    upsertContract(contract({ id: 'C-PHP', currency: 'PHP', fixedPrice: 20_000, status: 'open' }))
    upsertContract(contract({ id: 'C-PHP-2', currency: 'PHP', fixedPrice: 21_000, status: 'shipped' }))
    const php = corn()
    expect(php.line.contractMtmUsd).toBeNull()
    expect(php.view.provenance.note).toContain('corn: C-PHP, C-PHP-2: peso-priced: no USD market leg')
    upsertContract(contract({ id: 'C-PHP', status: 'cancelled' }))
    upsertContract(contract({ id: 'C-PHP-2', status: 'cancelled' }))
    upsertContract(contract({ id: 'C-MALT', commodity: 'malt', entityId: 'smb', origin: 'AU', fixedPrice: 620, quantityT: 5_000 }))
    const malt = exposureView(AS_OF, { commodity: 'malt' })
    expect(malt.byCommodity[0].contractMtmUsd).toBeNull()
    expect(malt.provenance.note).toContain('malt: C-MALT: Barley malt has no market leg (priced by its own contracts)')
  })

  it('open tonnes per month are the P50 less the price-protected tonnes, floored at zero', () => {
    seedReference()
    upsertRequirements(monthRange('2027-01', 3).map(req))
    upsertContract(contract({ id: 'C-FIX' }))
    upsertContract(contract({ id: 'C-BIG', deliveryMonth: '2027-02', quantityT: 120_000 }))
    const { line } = corn()
    expect(line.openTonnesByMonth).toHaveLength(25)
    expect(line.openTonnesByMonth[0]).toEqual({ month: '2026-11', openT: 0, r50: 0 })
    expect(line.openTonnesByMonth.find((m) => m.month === '2027-01')).toEqual({ month: '2027-01', openT: 35_000, r50: 90_000 })
    expect(line.openTonnesByMonth.find((m) => m.month === '2027-02')).toEqual({ month: '2027-02', openT: 0, r50: 90_000 })
    expect(line.openTonnesByMonth.find((m) => m.month === '2027-03')).toEqual({ month: '2027-03', openT: 90_000, r50: 90_000 })
  })

  it('ppvAttribution: sequential price → basis → freight → fx → volume, telescoping to the total; a residual beyond the four factors sits in volume', () => {
    const budget: PpvComponents = { priceUsdT: 229, basisUsdT: 50, freightUsdT: 86, usdPhp: 63.26, volumeT: 1_000 }
    const actual: PpvComponents = { priceUsdT: 240, basisUsdT: 50, freightUsdT: 90, usdPhp: 63.9, volumeT: 1_000 }
    const a = ppvAttribution(budget, actual)
    expect(a.split.price).toBeCloseTo(11 * 63.26 * 1_000, 6)
    expect(a.split.basis).toBeCloseTo(0, 6)
    expect(a.split.freight).toBeCloseTo(4 * 63.26 * 1_000, 6)
    expect(a.split.fx).toBeCloseTo(380 * (63.9 - 63.26) * 1_000, 6)
    expect(a.split.volume).toBeCloseTo(0, 6)
    expect(a.residualPhp).toBeCloseTo(0, 6)
    expect(a.totalPhp).toBeCloseTo((380 * 63.9 - 365 * 63.26) * 1_000, 6)
    expect(a.split.price + a.split.basis + a.split.freight + a.split.fx + a.split.volume).toBeCloseTo(a.totalPhp, 6)
    const withTotals = ppvAttribution({ ...budget, landedPhpT: 365 * 63.26 + 1_500 }, { ...actual, landedPhpT: 380 * 63.9 + 2_100 })
    expect(withTotals.totalPhp).toBeCloseTo((380 * 63.9 + 2_100 - 365 * 63.26 - 1_500) * 1_000, 6)
    expect(withTotals.residualPhp).toBeCloseTo(600 * 1_000, 6)
    expect(withTotals.split).toMatchObject({ price: a.split.price, basis: a.split.basis, freight: a.split.freight, fx: a.split.fx })
    expect(withTotals.split.volume).toBeCloseTo(600 * 1_000, 6)
    const more = ppvAttribution(budget, { ...actual, volumeT: 1_200 })
    expect(more.split.volume).toBeCloseTo(200 * 380 * 63.9, 6)
    expect(more.residualPhp).toBeCloseTo(0, 6)
    expect(more.split.price + more.split.basis + more.split.freight + more.split.fx + more.split.volume).toBeCloseTo(more.totalPhp, 6)
    expect(() => ppvAttribution(budget, { ...actual, usdPhp: Number.NaN })).toThrow(/actual\.usdPhp/)
  })

  it('PPV vs budget: the delivered contracts of the fiscal year against their month’s budget row; a hand-entered budget is one all-in figure, so the split carries the whole landed difference in price and the FX move on it, noted; null without a budget', () => {
    seedReference()
    yahoo('PHP=X', 62.9, '2026-10-30')
    upsertContract(contract({ id: 'C-DEL', deliveryMonth: '2026-10', shipmentStart: '2026-09-01', shipmentEnd: '2026-09-20', quantityT: 50_000, fixedPrice: 300, status: 'delivered' }))
    upsertContract(contract({ id: 'C-DEL-2025', deliveryMonth: '2025-12', shipmentStart: '2025-11-01', shipmentEnd: '2025-11-20', quantityT: 50_000, fixedPrice: 300, status: 'delivered' }))
    const none = corn()
    expect(none.line.ppvVsBudgetPhp).toBeNull()
    expect(none.view.provenance.note).toContain(`corn: C-DEL: no budget row for corn 2026-10 set on or before ${AS_OF} — run POST /api/procurement/budgets/from-strip`)
    upsertBudgets([budgetRow('corn', '2026-10', 330, 21_000)])
    const input = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2026-10', asOf: AS_OF }).input!
    const fx: FxQuote = { currency: 'USD', toPhp: 62.9, usdPhp: 62.9, kind: 'spot', asOf: '2026-10-30', source: 'Yahoo PHP=X (indicative)' }
    const realised = landedCost({ ...input, fx, price: { basis: 'cfr', value: 300, currency: 'USD' } })
    const { view, line } = corn()
    expect(line.ppvVsBudgetPhp).toBeCloseTo((realised.effectiveCostPhpT - 21_000) * 50_000, 3)
    const s = line.ppvSplit!
    const landedUsdT = realised.effectiveCostPhpT / 62.9
    expect(s.price).toBeCloseTo((landedUsdT - 330) * 63.65 * 50_000, 3)
    expect(s.basis).toBe(0)
    expect(s.freight).toBe(0)
    expect(s.fx).toBeCloseTo(landedUsdT * (62.9 - 63.65) * 50_000, 3)
    // the residual is the budget row's own rounding (21,000 PHP/t against 330 × 63.65 = 21,004.5), nothing of the actual's legs
    expect(s.volume).toBeCloseTo((330 * 63.65 - 21_000) * 50_000, 3)
    expect(s.price + s.basis + s.freight + s.fx + s.volume).toBeCloseTo(line.ppvVsBudgetPhp!, 3)
    expect(view.provenance.modeled).toBe(true)
    expect(view.provenance.note).toBe('corn: PPV split against the all-in budget of 2026-10 (no components: the price effect carries the whole landed difference, basis and freight 0 — POST /api/procurement/budgets/from-strip builds component budgets)')
  })
})

describe('adversarial review fixes', () => {
  /** The research reference: ZCH27 settle, Yahoo PHP=X and the Gulf–Japan freight proxy. */
  function seedReference(): void {
    bar('ZCH27', 455.25)
    yahoo('PHP=X', PHP)
    upsertMacro([{ seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' }])
  }
  const domestic = (o: Pick<Contract, 'id'> & Partial<Contract>): Contract => contract({ origin: 'PH', incoterm: 'DAP', currency: 'PHP', quotaBucket: 'na', deliveryMonth: '2026-10', shipmentStart: '2026-10-01', shipmentEnd: '2026-10-31', status: 'delivered', ...o })

  it('fix 1: a delivered domestic (PH) contract is priced off its own contract price, never the farmgate / millsite series; sugar adds 12 % VAT (creditable for SMB) on the VAT-exclusive price, EXW adds the trucking', () => {
    yahoo('PHP=X', PHP)
    upsertMacro([
      { seriesId: 'PH_CORN_FARMGATE_YELLOW', date: '2026-10-01', value: 17.2, source: 'psa' },
      { seriesId: 'PH_SUGAR_MILLSITE_COMPOSITE', date: '2026-11-02', value: 50_000, source: 'sra' },
    ])
    upsertBudgets([budgetRow('corn', '2026-10', 330, 21_000), budgetRow('sugar', '2026-10', 61_500 / 63.65, 61_500)])
    upsertContract(domestic({ id: 'C-PH', fixedPrice: 17_500, quantityT: 9_000 }))
    const { view, line } = corn()
    expect(line.ppvVsBudgetPhp).toBeCloseTo((17_500 - 21_000) * 9_000, 3)
    expect(line.ppvSplit!.price).toBeCloseTo((17_500 - 330 * 63.65) * 9_000, 3)
    expect(line.ppvSplit).toMatchObject({ basis: 0, freight: 0, fx: 0 })
    expect(line.ppvSplit!.volume).toBeCloseTo((330 * 63.65 - 21_000) * 9_000, 3)
    expect(view.provenance.modeled).toBe(true)
    // the series figure (17,200 − 800 + 350 = 16,750 PHP/t) appears nowhere
    expect(Math.abs(line.ppvVsBudgetPhp! - (16_750 - 21_000) * 9_000)).toBeGreaterThan(1_000_000)
    upsertContract(domestic({ id: 'C-PH', fixedPrice: 17_500, quantityT: 9_000, incoterm: 'EXW' }))
    expect(corn().line.ppvVsBudgetPhp).toBeCloseTo((17_500 + 350 - 21_000) * 9_000, 3)
    upsertContract(domestic({ id: 'S-PH', commodity: 'sugar', entityId: 'smb', fixedPrice: 62_000, quantityT: 4_000 }))
    const sugar = exposureView(AS_OF, { commodity: 'sugar' }).byCommodity[0]
    expect(sugar.ppvVsBudgetPhp).toBeCloseTo((62_000 - 61_500) * 4_000, 3)
    expect(sugar.ppvSplit!.price).toBeCloseTo(500 * 4_000, 3)
    expect(sugar.ppvSplit!.volume).toBeCloseTo(0, 3)
    // a unit that cannot credit the 12 % VAT (B-MEG) bears it: the realised cost is 62,000 × 1.12
    upsertContract(domestic({ id: 'S-PH', commodity: 'sugar', entityId: 'bmeg', fixedPrice: 62_000, quantityT: 4_000 }))
    expect(exposureView(AS_OF, { commodity: 'sugar' }).byCommodity[0].ppvVsBudgetPhp).toBeCloseTo((62_000 * 1.12 - 61_500) * 4_000, 3)
  })

  it('fix 1b: against a budget with components the domestic contract books its basis and freight at budget (effects 0) and the whole per-tonne difference to price', () => {
    seedReference()
    yahoo('PHP=X', 62.9, '2026-10-30')
    const input = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2026-10', asOf: AS_OF }).input!
    const components = landedCost(input)
    expect(components.cifUsdT).not.toBeNull()
    upsertBudgets([{ ...budgetRow('corn', '2026-10', components.ddpMillUsdT, components.effectiveCostPhpT), components }])
    upsertContract(domestic({ id: 'C-PH', fixedPrice: 17_500, quantityT: 9_000 }))
    const { line } = corn()
    const fob = components.fobUsdT!
    const freight = components.steps.find((s) => s.key === 'freight')!.usdT
    expect(line.ppvVsBudgetPhp).toBeCloseTo((17_500 - components.effectiveCostPhpT) * 9_000, 3)
    expect(line.ppvSplit!.price).toBeCloseTo((17_500 / 63.65 - fob - freight) * 63.65 * 9_000, 3)
    expect(line.ppvSplit).toMatchObject({ basis: 0, freight: 0, fx: 0 })
    expect(line.ppvSplit!.price + line.ppvSplit!.volume).toBeCloseTo(line.ppvVsBudgetPhp!, 3)
  })

  it('fix 2: a delivered fixed contract with a budget and an FX rate but no stored settle is priced through its own price (the resolver takes a caller price); a settle arriving later changes nothing', () => {
    yahoo('PHP=X', PHP)
    yahoo('PHP=X', 62.9, '2026-10-30')
    upsertBudgets([budgetRow('corn', '2026-10', 330, 21_000)])
    upsertContract(contract({ id: 'C-DEL', deliveryMonth: '2026-10', shipmentStart: '2026-09-01', shipmentEnd: '2026-09-20', quantityT: 50_000, fixedPrice: 300, status: 'delivered' }))
    const { view, line } = corn()
    const input = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2026-10', asOf: AS_OF, price: { basis: 'cfr', value: 300, currency: 'USD' } }).input!
    const fx: FxQuote = { currency: 'USD', toPhp: 62.9, usdPhp: 62.9, kind: 'spot', asOf: '2026-10-30', source: 'Yahoo PHP=X (indicative)' }
    const realised = landedCost({ ...input, fx })
    expect(line.ppvVsBudgetPhp).toBeCloseTo((realised.effectiveCostPhpT - 21_000) * 50_000, 3)
    expect(view.provenance.note ?? '').not.toContain('C-DEL')
    bar('ZCH27', 455.25)
    expect(corn().line.ppvVsBudgetPhp).toBeCloseTo((realised.effectiveCostPhpT - 21_000) * 50_000, 3)
  })

  it('fix 4: expired hedges count in the realised P&L — a commodity option with no close price expired worthless (noted, modeled), one with a close price at it; an expired future needs its close price', () => {
    yahoo('PHP=X', PHP)
    upsertHedge(hedge({ id: 'E1', instrument: 'option_call', lots: 100, strike: 480, premium: 12.5, delta: 0.4, status: 'expired', closeDate: '2026-09-15' }))
    const { view, line } = corn()
    expect(line.realisedYtdUsd).toBeCloseTo(-12.5 * ZC * 100, 6)
    expect(view.provenance.note).toContain(`corn: expired option_call E1 ${EXPIRED_WORTHLESS_NOTE}`)
    expect(view.provenance.modeled).toBe(true)
    upsertHedge(hedge({ id: 'E2', instrument: 'option_put', side: 'sell', lots: 10, strike: 440, premium: 9, delta: -0.3, status: 'expired', closePrice: 4, closeDate: '2026-08-20' }))
    upsertHedge(hedge({ id: 'E-LAST-YEAR', instrument: 'option_call', lots: 1, strike: 480, premium: 20, status: 'expired', closeDate: '2025-12-15' }))
    const two = corn()
    expect(two.line.realisedYtdUsd).toBeCloseTo(-12.5 * ZC * 100 + (4 - 9) * ZC * 10 * -1, 6)
    expect(two.view.provenance.note).not.toContain('E2 ')
    upsertHedge(hedge({ id: 'E3', lots: 5, status: 'expired', closePrice: null, closeDate: '2026-07-01' }))
    const broken = corn()
    expect(broken.line.realisedYtdUsd).toBeNull()
    expect(broken.view.provenance.note).toContain('corn: expired hedge E3 has no close price')
    expect(realisedPnlUsd(hedge({ id: 'x', instrument: 'option_call', lots: 1, strike: 480, premium: 12.5, status: 'expired' }))).toBe(-12.5 * ZC)
    expect(realisedPnlUsd(hedge({ id: 'y', status: 'expired' }))).toBeNull()
    expect(realisedPnlUsd(hedge({ id: 'z', instrument: 'fx_option', root: 'USDPHP', notionalUsd: 1_000_000, price: 63, delta: 0.5, status: 'expired' }))).toBeNull()
  })

  it('fix 5: margin stress without a stored front is at the trade price and says so; the marks are passed only for the roots that have one', () => {
    yahoo('PHP=X', PHP)
    bar('ZCH27', 441.5)
    upsertHedge(hedge({ id: 'H1' }))
    const { view, line } = corn()
    expect(line.marginStressUsd).toBeCloseTo(marginStress([hedge({ id: 'H1' })], DEFAULT_POLICY, { usdPhp: PHP }).totalUsd, 6)
    expect(view.provenance.note).toBe(`corn: margin stress at the trade price — no front for ZC on or before ${AS_OF} (run npm run data:yahoo or seed a dated proc_price_snapshots row)`)
    yahoo('ZC=F', 441.5)
    const front = corn()
    expect(front.line.marginStressUsd).toBeCloseTo(marginStress([hedge({ id: 'H1' })], DEFAULT_POLICY, { usdPhp: PHP }, { priceByRoot: { ZC: 441.5 } }).totalUsd, 6)
    expect(front.view.provenance.note).toBeUndefined()
  })

  it('fix 6: the PPV budget is the row known at the as-of — one set after it is unseen, named in the note', () => {
    seedReference()
    yahoo('PHP=X', 62.9, '2026-10-30')
    upsertContract(contract({ id: 'C-DEL', deliveryMonth: '2026-10', shipmentStart: '2026-09-01', shipmentEnd: '2026-09-20', quantityT: 50_000, fixedPrice: 300, status: 'delivered' }))
    upsertBudgets([{ ...budgetRow('corn', '2026-10', 330, 21_000), setAt: '2026-11-09T00:00:00Z' }])
    const late = corn()
    expect(late.line.ppvVsBudgetPhp).toBeNull()
    expect(late.view.provenance.note).toContain(`corn: C-DEL: no budget row for corn 2026-10 set on or before ${AS_OF}`)
    expect(corn('2026-11-09').line.ppvVsBudgetPhp).not.toBeNull()
    upsertBudgets([{ ...budgetRow('corn', '2026-10', 330, 21_000), setAt: '2026-11-08T22:30:00Z' }])
    expect(corn().line.ppvVsBudgetPhp).not.toBeNull()
  })

  it('fix 7: ppvAttribution refuses a non-finite landed total as it does a non-finite factor', () => {
    const budget: PpvComponents = { priceUsdT: 229, basisUsdT: 50, freightUsdT: 86, usdPhp: 63.26, volumeT: 1_000, landedPhpT: 24_000 }
    const actual: PpvComponents = { priceUsdT: 240, basisUsdT: 50, freightUsdT: 90, usdPhp: 63.9, volumeT: 1_000, landedPhpT: 25_000 }
    expect(() => ppvAttribution(budget, { ...actual, landedPhpT: Number.NaN })).toThrow(/actual\.landedPhpT must be a finite number/)
    expect(() => ppvAttribution({ ...budget, landedPhpT: Number.POSITIVE_INFINITY }, actual)).toThrow(/budget\.landedPhpT/)
    expect(ppvAttribution({ ...budget, landedPhpT: null }, actual).totalPhp).toBeCloseTo(25_000 * 1_000 - 365 * 63.26 * 1_000, 6)
  })

  it('fix 9: an FX option is marked by its delta on its reference rate (the first-order premium basis), labelled approximate and modeled; its realised P&L carries the same delta', () => {
    yahoo('PHP=X', PHP)
    const option = hedge({ id: 'FXO', instrument: 'fx_option', root: 'USDPHP', contractMonth: '2027-03', lots: 1, notionalUsd: 5_000_000, price: 63, delta: 0.5, strike: 63.5, premium: 0.4 })
    upsertHedge(option)
    const { view, line } = corn()
    expect(line.hedgeMtmUsd).toBeNull()
    expect(line.hedgeMtmPhp).toBeCloseTo((PHP - 63) * 5_000_000 * 0.5, 6)
    expect(view.provenance.note).toBe(`corn: FXO ${LINEAR_DELTA_NOTE}`)
    expect(view.provenance.modeled).toBe(true)
    expect(fxLegMtmPhp({ ...option, side: 'sell' }, 64)).toBeCloseTo(-(64 - 63) * 5_000_000 * 0.5, 9)
    expect(realisedPnlUsd({ ...option, status: 'closed', closePrice: 64 })).toBeCloseTo(((64 - 63) * 5_000_000 * 0.5) / 64, 6)
    upsertHedge(hedge({ id: 'FWD', instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2027-01', lots: 1, notionalUsd: 10_000_000, price: 63.5, linkedMonths: [{ month: '2027-01', share: 1 }] }))
    const both = corn()
    expect(both.line.hedgeMtmPhp).toBeCloseTo((PHP - 63) * 5_000_000 * 0.5 + (PHP - 63.5) * 10_000_000, 6)
    expect(both.view.provenance.note).toBe(`corn: FXO ${LINEAR_DELTA_NOTE}`)
  })

  it('fix 10: exposureView reuses a precomputed coverage for the same as-of and scope instead of laddering again, and refuses one as of another date', () => {
    seedReference()
    upsertRequirements(monthRange('2027-01', 3).map(req))
    upsertContract(contract({ id: 'C-FIX' }))
    upsertHedge(hedge({ id: 'H1' }))
    const coverage = coverageFor({ asOf: AS_OF, commodity: 'corn' })
    const reused = exposureView(AS_OF, { commodity: 'corn', coverage })
    expect(reused).toEqual(exposureView(AS_OF, { commodity: 'corn' }))
    expect(reused.byCommodity[0].openTonnesByMonth.find((m) => m.month === '2027-01')).toEqual({ month: '2027-01', openT: 35_000, r50: 90_000 })
    expect(() => exposureView('2026-11-09', { commodity: 'corn', coverage })).toThrow(/as of 2026-11-08, not 2026-11-09/)
  })
})
