import { beforeEach, describe, expect, it } from 'vitest'
import { getDb, useTestDb } from '../../db/client.js'
import { upsertDailyBars } from '../../db/repo.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import { DEFAULT_POLICY, lotTonnes, type BudgetRow, type Hedge, type LandedCostResult, type ProcPolicy, type ProcPolicyVersion } from '../../../shared/procurement.js'
import { black76Call, capAtBudget } from '../../../shared/procurement/black76.js'
import { OPTION_RATE, commodityHedgeMtm } from '../exposure.js'
import { optionMarketFor } from '../optionPricer.js'
import { budgetsFromStrip } from '../landedCost.js'
import { auditProc, currentPolicy, ensureProcurement, listAudit, upsertBudgets, upsertPriceSnapshots } from '../repo.js'
import { DEFAULT_VOLS_ANNUAL, defaultFactors, type FactorEstimate } from '../risk.js'
import {
  black76CallDelta,
  budgetPricedLine,
  noBudgetLeg,
  optionOverlay,
  optionOverlayFor,
  overlayRefusal,
  policyVersionAt,
  rateFromIrx,
  realisedVol,
  sigmaChain,
  strikeFromBudget,
  yearsToExpiry,
  type OptionOverlayInput,
  type PricedOverlay,
} from './options.js'

const AS_OF = '2026-11-12'
const CORN = 0.393683
/** The demo database's corn FY2027 budget: contract-price leg 223.8110445 USD/t FOB = ZCH27 441.5 ¢/bu + the US basis 50. */
const LEG = 223.8110445
const BUDGET_SET_AT = '2026-11-10T17:03:17.989Z'

/** A hand-built landed waterfall as budgetsFromStrip stores it (only the fields the strike reads matter). */
const components = (contractUsdT: number, o: Partial<LandedCostResult> = {}): LandedCostResult => ({
  commodity: 'corn',
  route: 'import',
  steps: [
    { key: 'contract_price', label: 'Contract price (FOB)', phpT: contractUsdT * 63.261, usdT: contractUsdT, modeled: true, note: `${contractUsdT} USD/t FOB` },
    { key: 'freight', label: 'Ocean freight', phpT: 86 * 63.261, usdT: 86, modeled: true, note: null },
  ],
  fobUsdT: contractUsdT,
  cifUsdT: contractUsdT + 86,
  dutiablePhpT: (contractUsdT + 86) * 63.261,
  dutyPhpT: 0,
  vatPhpT: 0,
  ddpMillPhpT: 21_982,
  ddpMillUsdT: 347.4862449212123,
  effectiveCostPhpT: 21_982,
  missing: [],
  fx: { currency: 'USD', toPhp: 63.261, usdPhp: 63.261, kind: 'forward', asOf: '2026-11-06', source: 'test forward' },
  tariffApplied: null,
  modeled: true,
  ...o,
})

const budgetRow = (o: Partial<BudgetRow> = {}): BudgetRow => ({
  id: 'B-2027-v1-corn-2027-01',
  fiscalYear: 2027,
  version: 1,
  commodity: 'corn',
  month: '2027-01',
  budgetUsdT: 347.4862449212123,
  budgetPhpT: 21_982,
  fxAssumption: 63.261,
  components: components(LEG),
  setAt: BUDGET_SET_AT,
  setBy: 'system',
  tag: 'live',
  ...o,
})

/** A policy version whose corn US default basis is `cornUs`. */
const pv = (version: number, setAt: string, cornUs: number | null): Pick<ProcPolicyVersion, 'version' | 'setAt' | 'policy'> => ({
  version,
  setAt,
  policy: { ...DEFAULT_POLICY, defaultBasis: cornUs == null ? {} : { ...DEFAULT_POLICY.defaultBasis, corn: { US: { usdT: cornUs, note: `test basis ${cornUs}` } } } },
})

const withMultiplier = (volMultiplier: number): ProcPolicy => ({ ...DEFAULT_POLICY, options: { ...DEFAULT_POLICY.options, volMultiplier } })

describe('black76CallDelta', () => {
  it('matches a hand computation (erf by its Taylor series): F 4.70, K 5.00, σ 0.25, T 0.5, r 0.04 → 0.388945446', () => {
    // d1 = (ln 0.94 + ½·0.25²·0.5) / (0.25·√0.5) = −0.2616317928; N(d1) = 0.3968026652; e^{−0.02} = 0.9801986733.
    expect(black76CallDelta(4.7, 5, 0.25, 0.5, 0.04)).toBeCloseTo(0.388945446, 6)
  })

  it('is exactly ½·e^{−rT} when d1 = 0 (F = K·e^{−½σ²T})', () => {
    const [K, sigma, T, r] = [180, 0.3, 0.75, 0.05]
    expect(black76CallDelta(K * Math.exp(-0.5 * sigma * sigma * T), K, sigma, T, r)).toBeCloseTo(0.5 * Math.exp(-r * T), 8)
  })

  it('is the slope of black76Call in the forward (central difference)', () => {
    const [F, K, sigma, T, r, eps] = [181.59, 173.81, 0.22, 120 / 365, 0.04115, 1e-4]
    const fd = (black76Call(F + eps, K, sigma, T, r) - black76Call(F - eps, K, sigma, T, r)) / (2 * eps)
    expect(black76CallDelta(F, K, sigma, T, r)).toBeCloseTo(fd, 4)
  })

  it('takes the intrinsic payoff slope where black76Call is degenerate, and throws like the pricers', () => {
    expect(black76CallDelta(110, 100, 0.2, 0, 0.04)).toBe(1)
    expect(black76CallDelta(90, 100, 0.2, -0.1, 0.04)).toBe(0)
    expect(black76CallDelta(100, 100, 0.2, 0, 0.04)).toBe(0.5)
    expect(black76CallDelta(110, 100, 0, 0.5, 0.04)).toBeCloseTo(Math.exp(-0.02), 12)
    expect(black76CallDelta(110, 0, 0.2, 0.5, 0.04)).toBeCloseTo(Math.exp(-0.02), 12)
    expect(() => black76CallDelta(0, 100, 0.2, 0.5, 0.04)).toThrow(RangeError)
    expect(() => black76CallDelta(100, -1, 0.2, 0.5, 0.04)).toThrow(RangeError)
    expect(() => black76CallDelta(Number.NaN, 100, 0.2, 0.5, 0.04)).toThrow(RangeError)
  })
})

describe('yearsToExpiry', () => {
  it('counts calendar days ÷ 365 to the last trade (ZCH27 trades until 2027-03-12: 120 days from 2026-11-12)', () => {
    expect(yearsToExpiry(AS_OF, '2027-03-12')).toBeCloseTo(120 / 365, 12)
    expect(yearsToExpiry(AS_OF, AS_OF)).toBe(0)
    expect(yearsToExpiry(AS_OF, '2026-11-02')).toBeLessThan(0)
    expect(() => yearsToExpiry('2026-13-01', AS_OF)).toThrow()
  })
})

describe('realisedVol (the realisedVolCovariate rule on one contract)', () => {
  const hand = [100, 101, 99.5, 102, 101.5, 103].map((close, i) => ({ date: `2026-11-0${i + 2}`, close }))

  it('is the sample sd of the last N daily log returns × √252 (hand: 0.2514126545)', () => {
    const r = realisedVol(hand, 5, '2026-11-07')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.vol.value).toBeCloseTo(0.25141265452529293, 12)
    expect(r.vol).toMatchObject({ sessions: 5, from: '2026-11-02', to: '2026-11-07' })
  })

  it('reads only closes on or before the as-of and only the last N + 1 of them', () => {
    const later = [...hand, { date: '2026-11-08', close: 999 }]
    const earlier = [{ date: '2026-10-30', close: 5 }, { date: '2026-10-31', close: 500 }, ...hand]
    const base = realisedVol(hand, 5, '2026-11-07')
    expect(realisedVol(later, 5, '2026-11-07')).toEqual(base)
    expect(realisedVol(earlier, 5, '2026-11-07')).toEqual(base)
  })

  it('is not ok with too few closes or a window that never moves, and throws on a bad window', () => {
    expect(realisedVol(hand, 6, '2026-11-07')).toEqual({ ok: false, reason: '6 close(s) on or before 2026-11-07, 7 needed for 6 sessions' })
    const flat = hand.map((c) => ({ ...c, close: 100 }))
    const r = realisedVol(flat, 5, '2026-11-07')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/never move/)
    expect(() => realisedVol(hand, 1, '2026-11-07')).toThrow(RangeError)
    expect(() => realisedVol(hand, 2.5, '2026-11-07')).toThrow(RangeError)
  })
})

describe('sigmaChain: realised → estimateFactors → DEFAULT_VOLS_ANNUAL, the fallback named', () => {
  const realisedOk = { ok: true as const, vol: { value: 0.22, sessions: 60, from: '2026-08-14', to: '2026-11-11' } }
  const realisedNo = { ok: false as const, reason: '12 close(s) on or before 2026-11-12, 61 needed for 60 sessions' }
  const estimated = (vol: number): FactorEstimate => ({ ...defaultFactors(), vols: { ...DEFAULT_VOLS_ANNUAL, corn: vol }, source: 'mixed', n: 36, estimated: ['corn'], series: { corn: 'ZC=F (yahoo)' } })

  it('uses the realised vol of the covering contract, × the policy multiplier', () => {
    const s = sigmaChain({ commodity: 'corn', symbol: 'ZCH27', realised: realisedOk, factors: null, multiplier: 1.5 })
    expect(s).toMatchObject({ source: 'realised', base: 0.22, multiplier: 1.5, fallbacks: [] })
    expect(s.sigma).toBeCloseTo(0.33, 12)
    expect(s.label).toBe('realised vol of ZCH27 over 60 sessions (2026-08-14 → 2026-11-11)')
  })

  it('falls back to the factor vol estimateFactors estimated, naming why the realised vol is missing', () => {
    const s = sigmaChain({ commodity: 'corn', symbol: 'ZCH27', realised: realisedNo, factors: estimated(0.21), multiplier: 1.5 })
    expect(s).toMatchObject({ source: 'estimated', base: 0.21 })
    expect(s.sigma).toBeCloseTo(0.315, 12)
    expect(s.label).toMatch(/estimateFactors corn vol from ZC=F \(yahoo\)/)
    expect(s.fallbacks).toEqual([`no realised vol of ZCH27: ${realisedNo.reason}`])
  })

  it('falls back to DEFAULT_VOLS_ANNUAL when the factor was not estimated (its vol is then the default), naming both rungs', () => {
    const s = sigmaChain({ commodity: 'milling_wheat', symbol: 'ZWH27', realised: realisedNo, factors: defaultFactors(), multiplier: 2 })
    expect(s).toMatchObject({ source: 'default', base: DEFAULT_VOLS_ANNUAL.wheat, multiplier: 2 })
    expect(s.sigma).toBeCloseTo(2 * DEFAULT_VOLS_ANNUAL.wheat, 12)
    expect(s.label).toMatch(/^DEFAULT_VOLS_ANNUAL\.wheat 0\.28/)
    expect(s.fallbacks).toEqual([`no realised vol of ZWH27: ${realisedNo.reason}`, 'estimateFactors holds no stored history for wheat (its vol is the default)'])
    const none = sigmaChain({ commodity: 'corn', symbol: 'ZCH27', realised: realisedNo, factors: null, multiplier: 1 })
    expect(none.fallbacks[1]).toBe('estimateFactors not available')
    expect(() => sigmaChain({ commodity: 'corn', symbol: 'ZCH27', realised: realisedOk, factors: null, multiplier: 0 })).toThrow(RangeError)
  })
})

describe('rateFromIrx: the last ^IRX close on or before the as-of ÷ 100, else OPTION_RATE named', () => {
  it('reads the close on or before the as-of, never a later one', () => {
    const r = rateFromIrx(
      [
        { date: '2026-11-13', close: 9.99 },
        { date: '2026-11-10', close: 4.115 },
        { date: '2026-11-09', close: 4.035 },
      ],
      AS_OF,
    )
    expect(r).toMatchObject({ source: 'irx', asOf: '2026-11-10', fallback: null })
    expect(r.r).toBeCloseTo(0.04115, 12)
  })

  it('falls back to OPTION_RATE without a usable close and says so', () => {
    const r = rateFromIrx([{ date: '2026-11-13', close: 4.2 }, { date: '2026-11-11', close: 0 }, { date: '2026-11-10', close: Number.NaN }], AS_OF)
    expect(r).toMatchObject({ r: OPTION_RATE, source: 'default', asOf: null, fallback: 'no ^IRX close on or before 2026-11-12' })
    expect(r.label).toMatch(/^OPTION_RATE 0\.04/)
  })
})

describe('policyVersionAt compares instants, not strings', () => {
  it('a budget stamped …17.989Z is after policy v1 stamped …17Z (a string comparison orders them the other way)', () => {
    expect(BUDGET_SET_AT < '2026-11-10T17:03:17Z').toBe(true)
    expect(policyVersionAt([{ version: 1, setAt: '2026-11-10T17:03:17Z' }], BUDGET_SET_AT)).toBe(1)
  })

  it('is the highest version set at or before the instant; null before every version or for an unreadable instant', () => {
    const versions = [
      { version: 1, setAt: '2026-01-01T00:00:00Z' },
      { version: 2, setAt: '2026-06-01T00:00:00Z' },
      { version: 3, setAt: '2026-12-01T00:00:00Z' },
    ]
    expect(policyVersionAt(versions, BUDGET_SET_AT)).toBe(2)
    expect(policyVersionAt(versions, '2025-12-31T23:59:59Z')).toBeNull()
    expect(policyVersionAt(versions, 'not a date')).toBeNull()
  })

  it('attributes a version appended in the same second AFTER a build to that build (the documented limit: versions are stamped in whole seconds)', () => {
    // v2 appended at 00:00:00.700 is stored as 00:00:00Z, so a budget built at 00:00:00.500 reads it.
    const versions = [
      { version: 1, setAt: '2026-11-01T00:00:00Z' },
      { version: 2, setAt: '2026-11-05T00:00:00Z' },
    ]
    expect(policyVersionAt(versions, '2026-11-05T00:00:00.500Z')).toBe(2)
    expect(policyVersionAt(versions, '2026-11-04T23:59:59.999Z')).toBe(1)
  })
})

describe('budgetPricedLine: what budgetsFromStrip priced a month off, from the budget version audit rows', () => {
  const line = 'ZC ZCK27 settle 469.25 ¢/bu (databento, nearest later listed month after ZCH27, 2026-11-11)'
  const create = { action: 'create' as const, after: { version: 2, rows: 12, commodities: ['corn'], skipped: [], priced: { corn: { '2027-01': line, '2027-04': 'ZC ZCK27 settle 469.25 ¢/bu (databento, 2026-11-11)' } } }, context: { asOf: AS_OF } }
  /** The row PUT /budgets audits under the same version. */
  const put = (months: string[]) => ({ action: 'update' as const, after: { fiscalYear: 2027, version: 2, rows: months.length }, context: { months, setAt: '2026-11-12T07:00:00.000Z' } })

  it('reads the create row line of the month, newest first; a later hand write of that month supersedes it', () => {
    expect(budgetPricedLine([create], 'corn', '2027-01')).toBe(line)
    expect(budgetPricedLine([create], 'corn', '2027-02')).toBeNull()
    expect(budgetPricedLine([create], 'soymeal', '2027-01')).toBeNull()
    expect(budgetPricedLine([put(['corn:2027-01']), create], 'corn', '2027-01')).toBeNull()
    expect(budgetPricedLine([put(['corn:2027-02']), create], 'corn', '2027-01')).toBe(line)
    expect(budgetPricedLine([], 'corn', '2027-01')).toBeNull()
    // A payload that is not the expected shape (a tampered row is returned as text) is skipped, never thrown on.
    expect(budgetPricedLine([{ action: 'create', after: 'not json', context: null }, { action: 'update', after: null, context: 'x' }, create], 'corn', '2027-01')).toBe(line)
  })
})

describe('strikeFromBudget: the budget row contract-price leg less the basis it included', () => {
  it('derives the strike from a hand-built budget row: (223.8110445 − 50) USD/t = 441.5 ¢/bu, the futures price the budget assumed', () => {
    const s = strikeFromBudget('corn', '2027-01', budgetRow(), [pv(1, '2026-11-10T17:03:17Z', 50)])
    expect(s.ok).toBe(true)
    if (!s.ok) return
    expect(s.strikeUsdT).toBeCloseTo(LEG - 50, 9)
    expect(s.strikeUsdT / CORN).toBeCloseTo(441.5, 9)
    expect(s).toMatchObject({ contractPriceUsdT: LEG, basisUsdT: 50, origin: 'US', policyVersion: 1, budgetId: 'B-2027-v1-corn-2027-01', budgetSetAt: BUDGET_SET_AT })
  })

  it('reads the basis of the policy version in force when the row was set, not the latest one', () => {
    const later = strikeFromBudget('corn', '2027-01', budgetRow(), [pv(1, '2026-01-01T00:00:00Z', 50), pv(2, '2026-12-01T00:00:00Z', 60)])
    expect(later).toMatchObject({ ok: true, basisUsdT: 50, policyVersion: 1 })
    const earlier = strikeFromBudget('corn', '2027-01', budgetRow(), [pv(1, '2026-01-01T00:00:00Z', 50), pv(2, '2026-06-01T00:00:00Z', 60)])
    expect(earlier).toMatchObject({ ok: true, basisUsdT: 60, policyVersion: 2 })
  })

  it('refuses, with the reason, without a budget, a contract-price leg or a readable basis — never back-solving the landed total', () => {
    const policies = [pv(1, '2026-01-01T00:00:00Z', 50)]
    const reason = (budget: BudgetRow | null, ps = policies): string => {
      const s = strikeFromBudget('corn', '2027-01', budget, ps)
      expect(s.ok).toBe(false)
      return s.ok ? '' : s.reason
    }
    const head = noBudgetLeg('corn', '2027-01')
    expect(head).toBe('no budget futures leg for corn 2027-01')
    expect(reason(null)).toBe(`${head}: no budget for corn 2027-01`)
    expect(reason(budgetRow({ components: null }))).toBe(`${head}: budget B-2027-v1-corn-2027-01 carries no landed-cost components (a budget set by hand)`)
    expect(reason(budgetRow({ components: components(LEG, { route: 'domestic' }) }))).toMatch(/domestic-route figure: no contract-price leg$/)
    expect(reason(budgetRow({ components: components(LEG, { steps: [] }) }))).toMatch(/has no priced contract-price leg$/)
    expect(reason(budgetRow({ components: components(LEG, { fobUsdT: null }) }))).toMatch(/is not a FOB price/)
    expect(reason(budgetRow({ setAt: '2025-06-01T00:00:00Z' }))).toMatch(/before the first stored policy version \(2026-01-01T00:00:00Z\): the basis its contract-price leg included cannot be read$/)
    expect(reason(budgetRow(), [pv(1, '2026-01-01T00:00:00Z', null)])).toBe(`${head}: policy v1 has no default FOB basis for corn from US: the leg is not futures + a policy basis`)
    expect(reason(budgetRow({ components: components(40) }))).toMatch(/is not a futures price$/)
    // The landed total (budgetUsdT, DDP mill) is never the strike.
    const s = strikeFromBudget('corn', '2027-01', budgetRow(), policies)
    expect(s.ok).toBe(true)
    if (s.ok) expect(s.strikeUsdT).not.toBeCloseTo(347.4862449212123 - 50, 3)
  })
})

describe('optionOverlay (pure): capAtBudget wrapped, every figure in USD/t and the quote unit', () => {
  const policies = [pv(1, '2026-01-01T00:00:00Z', 50)]
  const input = (o: Partial<OptionOverlayInput> = {}): OptionOverlayInput => ({
    commodity: 'corn',
    deliveryMonth: '2027-01',
    asOf: AS_OF,
    root: 'ZC',
    contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' },
    settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
    strike: strikeFromBudget('corn', '2027-01', budgetRow(), policies),
    sigma: sigmaChain({ commodity: 'corn', symbol: 'ZCH27', realised: { ok: true, vol: { value: 0.22, sessions: 60, from: '2026-08-14', to: '2026-11-11' } }, factors: null, multiplier: 1 }),
    rate: rateFromIrx([{ date: '2026-11-10', close: 4.115 }], AS_OF),
    tonnes: 12_700,
    usdPhp: 63.04,
    ...o,
  })

  it('prices the call at F = the settle in USD/t and K = the budget futures leg, with the delta and capAtBudget unchanged', () => {
    const o = optionOverlay(input())
    expect(o.priced).toBe(true)
    if (!o.priced) return
    const F = 461.25 * CORN
    const K = LEG - 50
    const T = 120 / 365
    expect(o.forward).toEqual({ usdT: F, quote: 461.25, date: '2026-11-11', source: 'databento' })
    expect(o.strike.strikeUsdT).toBeCloseTo(K, 9)
    expect(o.strike.quote).toBeCloseTo(441.5, 9)
    expect(o.years).toBeCloseTo(T, 12)
    expect(o.premium.usdT).toBeCloseTo(black76Call(F, K, 0.22, T, 0.04115), 12)
    expect(o.premium.quote).toBeCloseTo(o.premium.usdT / CORN, 12)
    expect(o.delta).toBeCloseTo(black76CallDelta(F, K, 0.22, T, 0.04115), 12)
    expect(o.delta).toBeGreaterThan(0.5) // in the money: F 181.6 > K 173.8 USD/t
    expect(o.cap).toEqual(capAtBudget({ forwardUsdT: F, budgetUsdT: o.strike.strikeUsdT, sigma: 0.22, T, r: 0.04115, tonnes: 12_700, tonneFactor: CORN, pointValue: 50, usdPhp: 63.04 }))
    expect(o.cap.callStrike).toBe(o.strike.strikeUsdT)
    expect(o.cap.lots).toBeCloseTo(12_700 / lotTonnes('ZC'), 9)
    expect(o).toMatchObject({ unit: '¢/bu', modeled: true, contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' } })
    expect(o.notes[0]).toMatch(/^Modeled: a realised-vol proxy/)
  })

  it('refuses in order: the budget leg, the settle, the calendar, the time to expiry', () => {
    const refused = (o: Partial<OptionOverlayInput>): string => {
      const r = optionOverlay(input(o))
      expect(r.priced).toBe(false)
      return r.priced ? '' : r.reason
    }
    expect(refused({ strike: strikeFromBudget('corn', '2027-01', null, policies), settle: null })).toBe('no budget futures leg for corn 2027-01: no budget for corn 2027-01')
    expect(refused({ settle: null })).toBe('no option overlay for corn 2027-01: no settle of the covering contract ZCH27 on or before 2026-11-12')
    expect(refused({ contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: null } })).toMatch(/no listed option on ZCH27/)
    expect(refused({ asOf: '2027-03-12' })).toBe('no option overlay for corn 2027-01: the ZCH27 option expired on 2027-03-12 (no time left on it)')
    expect(overlayRefusal(input())).toBeNull()
  })

  it('says when the budget priced the month off a later contract than the covering one, still pricing the same call, and says nothing otherwise', () => {
    const later = 'ZC ZCK27 settle 469.25 ¢/bu (databento, nearest later listed month after ZCH27, 2026-11-11)'
    const o = optionOverlay(input({ budgetPriced: later })) as PricedOverlay
    expect(o.priced).toBe(true)
    expect(o.notes).toContain(`the budget priced 2027-01 off ZCK27 (nearest later listed month): the call on ZCH27 is struck at that contract's level — budget audit: ${later}`)
    const plain = optionOverlay(input()) as PricedOverlay
    expect(o.premium).toEqual(plain.premium)
    expect(o.cap).toEqual(plain.cap)
    const said = (budgetPriced: string | null | undefined): boolean => (optionOverlay(input({ budgetPriced })) as PricedOverlay).notes.some((n) => n.startsWith('the budget priced'))
    expect(said('ZC ZCH27 settle 461.25 ¢/bu (databento, 2026-11-11)')).toBe(false) // its own covering contract
    expect(said(null)).toBe(false) // a budget set by hand: no audit line
    expect(said(undefined)).toBe(false)
    expect(said('ZW ZWH27 settle 540 ¢/bu (databento, 2026-11-11)')).toBe(false) // not a line of this root
    expect(said('given price 1 USD/t FOB')).toBe(false)
  })
})

describe('optionOverlayFor (reader) on an in-memory database', () => {
  /** Weekday closes of ZCH27 from 2026-08-03 to 2026-11-11 (73 sessions), deterministic. */
  const zch27 = (() => {
    const out: { date: string; close: number }[] = []
    for (let t = Date.parse('2026-08-03T00:00:00Z'), i = 0; t <= Date.parse('2026-11-11T00:00:00Z'); t += 86_400_000) {
      const day = new Date(t).getUTCDay()
      if (day === 0 || day === 6) continue
      out.push({ date: new Date(t).toISOString().slice(0, 10), close: Math.round((450 + 8 * Math.sin(i / 3) + 0.1 * i) * 4) / 4 })
      i++
    }
    return out
  })()
  const bars = (symbol: string, rows: readonly { date: string; close: number }[]) => upsertContractBars(rows.map((r) => ({ symbol, date: r.date, open: null, high: null, low: null, close: r.close, volume: null, openInterest: null, source: 'databento' })))
  const setPolicyAt = (setAt: string) => getDb().prepare('UPDATE proc_policy_versions SET set_at = ?').run(setAt)

  beforeEach(() => {
    useTestDb()
    ensureProcurement()
    setPolicyAt('2026-01-01T00:00:00Z')
    bars('ZCH27', [...zch27, { date: '2026-11-13', close: 999 }])
    upsertDailyBars([
      { symbol: '^IRX', date: '2026-11-10', close: 4.115, source: 'yahoo' },
      { symbol: '^IRX', date: '2026-11-13', close: 9.99, source: 'yahoo' },
    ])
    upsertBudgets([budgetRow()])
  })

  it('prices corn 2027-01 off ZCH27: the settle and the realised vol on or before the as-of, ^IRX on or before it, T to the ZCH27 option expiry', () => {
    const o = optionOverlayFor('corn', '2027-01', AS_OF, { tonnes: 12_700, usdPhp: 63.04 })
    expect(o.priced).toBe(true)
    if (!o.priced) return
    const last = zch27[zch27.length - 1]
    expect(o.contract).toEqual({ month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-02-19' })
    expect(o.forward).toEqual({ usdT: last.close * CORN, quote: last.close, date: '2026-11-11', source: 'databento' })
    const rv = realisedVol(zch27, 60, AS_OF)
    expect(rv.ok).toBe(true)
    expect(o.sigma).toMatchObject({ source: 'realised', multiplier: 1, fallbacks: [] })
    if (rv.ok) expect(o.sigma.base).toBe(rv.vol.value)
    expect(o.sigma.label).toBe(`realised vol of ZCH27 over 60 sessions (${zch27[zch27.length - 61].date} → 2026-11-11)`)
    expect(o.rate).toMatchObject({ source: 'irx', asOf: '2026-11-10' })
    expect(o.rate.r).toBeCloseTo(0.04115, 12)
    expect(o.strike).toMatchObject({ policyVersion: 1, basisUsdT: 50, origin: 'US', budgetId: 'B-2027-v1-corn-2027-01' })
    expect(o.strike.quote).toBeCloseTo(441.5, 9)
    expect(o.years).toBeCloseTo(99 / 365, 12) // 2026-11-12 → the ZCH27 option's 2027-02-19
    expect(o.premium.usdT).toBeCloseTo(black76Call(o.forward.usdT, o.strike.strikeUsdT, o.sigma.sigma, o.years, o.rate.r), 12)
    expect(o.cap.premiumPhpTotal).toBeCloseTo(o.premium.usdT * 12_700 * 63.04, 6)
    // A budget row set by hand has no audit line: nothing is said about what it was priced off.
    expect(o.notes.some((n) => n.startsWith('the budget priced'))).toBe(false)
  })

  it('parity with the book: the marks read the same σ, r and T, so a call booked at the overlay premium marks at 0 on the day', () => {
    const o = optionOverlayFor('corn', '2027-01', AS_OF, { tonnes: 12_700 })
    expect(o.priced).toBe(true)
    if (!o.priced) return
    const res = optionMarketFor({ root: 'ZC', contractMonth: '2027-03', commodity: 'corn', asOf: AS_OF, policy: currentPolicy().policy })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.market.sigma).toBe(o.sigma.sigma)
    expect(res.market.r).toBe(o.rate.r)
    expect(res.market.T).toBe(o.years)
    const booked: Hedge = { id: 'P1', entityId: null, commodity: 'corn', instrument: 'option_call', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: 100, notionalUsd: null, price: o.forward.quote, strike: o.strike.quote, premium: o.premium.quote, delta: o.delta, deltaSource: 'black76', tradeDate: AS_OF, counterparty: null, linkedMonths: [{ month: '2027-01', share: 1 }], status: 'open', closePrice: null, closeDate: null, approvalId: null, executedVia: 'SMC', hedgeAccounted: false, docThresholdMet: null, ndfNoPreterminate: false, notes: null, tag: 'live' }
    expect(commodityHedgeMtm(booked, o.forward.quote, res.market).mtmUsd).toBeCloseTo(0, 6)
  })

  it('names the later contract a budget was priced off when its covering contract had no settle at the build, and still writes the call on the covering contract', () => {
    // Build FY2027 corn while ZCH27 has no settle: budgetsFromStrip prices Jan–Mar 2027 off ZCK27, the nearest later listed month.
    getDb().prepare(`DELETE FROM contract_bars WHERE symbol = 'ZCH27'`).run()
    bars('ZCK27', [{ date: '2026-11-11', close: 469.25 }])
    bars('ZCN27', [{ date: '2026-11-11', close: 476.75 }])
    bars('ZCU27', [{ date: '2026-11-11', close: 470 }])
    bars('ZCZ27', [{ date: '2026-11-11', close: 478 }])
    upsertDailyBars([{ symbol: 'PHP=X', date: '2026-11-11', close: 63.04, source: 'yahoo' }])
    const built = budgetsFromStrip(2027, { commodities: ['corn'], setBy: 'system', asOf: AS_OF })
    expect(built.rows).toHaveLength(12)
    expect(built.rows.every((r) => r.version === 2)).toBe(true) // the hand-built row of beforeEach is v1
    // budgetsFromStrip stamps the wall clock: pin v2 inside the as-of so budgetFor sees it whatever day the suite runs.
    getDb().prepare(`UPDATE proc_budgets SET set_at = '2026-11-12T06:00:00.000Z' WHERE fiscal_year = 2027 AND version = 2`).run()
    const line = 'ZC ZCK27 settle 469.25 ¢/bu (databento, nearest later listed month after ZCH27, 2026-11-11)'
    expect(budgetPricedLine(listAudit({ entity: 'budget', entityId: '2027:v2' }), 'corn', '2027-01')).toBe(line)

    // ZCH27 settles again: the call is written on it, struck at ZCK27's level, and a note says so.
    bars('ZCH27', zch27)
    const o = optionOverlayFor('corn', '2027-01', AS_OF) as PricedOverlay
    expect(o.priced).toBe(true)
    expect(o.contract.symbol).toBe('ZCH27')
    expect(o.forward.quote).toBe(zch27[zch27.length - 1].close)
    expect(o.strike).toMatchObject({ budgetId: 'B-2027-v2-corn-2027-01', policyVersion: 1, basisUsdT: 50 })
    expect(o.strike.quote).toBeCloseTo(469.25, 9)
    expect(o.notes).toContain(`the budget priced 2027-01 off ZCK27 (nearest later listed month): the call on ZCH27 is struck at that contract's level — budget audit: ${line}`)

    // April's covering contract is ZCK27 itself: nothing to say.
    const apr = optionOverlayFor('corn', '2027-04', AS_OF) as PricedOverlay
    expect(apr.priced).toBe(true)
    expect(apr.contract.symbol).toBe('ZCK27')
    expect(apr.strike.quote).toBeCloseTo(469.25, 9)
    expect(apr.notes.some((n) => n.startsWith('the budget priced'))).toBe(false)

    // A later hand write of January under the same version (PUT /budgets audits 'update' naming it) supersedes the line.
    auditProc({ entity: 'budget', entityId: '2027:v2', action: 'update', actorPersona: 'admin', before: null, after: { fiscalYear: 2027, version: 2, rows: 1 }, context: { months: ['corn:2027-01'], setAt: '2026-11-12T07:00:00.000Z' } })
    const put = optionOverlayFor('corn', '2027-01', AS_OF) as PricedOverlay
    expect(put.priced).toBe(true)
    expect(put.notes.some((n) => n.startsWith('the budget priced'))).toBe(false)
  })

  it('applies the policy vol multiplier and names the σ fallback chain when the contract has too few sessions', () => {
    getDb().prepare(`DELETE FROM contract_bars WHERE symbol = 'ZCH27' AND date < '2026-10-28'`).run()
    const def = optionOverlayFor('corn', '2027-01', AS_OF, { policy: withMultiplier(1.5) }) as PricedOverlay
    expect(def.priced).toBe(true)
    expect(def.sigma).toMatchObject({ source: 'default', base: DEFAULT_VOLS_ANNUAL.corn, multiplier: 1.5 })
    expect(def.sigma.sigma).toBeCloseTo(1.5 * DEFAULT_VOLS_ANNUAL.corn, 12)
    expect(def.sigma.fallbacks[0]).toMatch(/^no realised vol of ZCH27: 11 close\(s\) on or before 2026-11-12, 61 needed for 60 sessions$/)
    expect(def.sigma.fallbacks[1]).toBe('estimateFactors holds no stored history for corn (its vol is the default)')

    // 40 month-ends of the Yahoo front: estimateFactors now estimates corn.
    const front: { symbol: string; date: string; close: number; source: string }[] = []
    for (let k = 0; k < 40; k++) {
      const y = 2023 + Math.floor((6 + k) / 12)
      const m = ((6 + k) % 12) + 1
      front.push({ symbol: 'ZC=F', date: `${y}-${String(m).padStart(2, '0')}-15`, close: 450 * Math.exp(0.06 * Math.sin(k * 1.7)), source: 'yahoo' })
    }
    upsertDailyBars(front)
    const est = optionOverlayFor('corn', '2027-01', AS_OF) as PricedOverlay
    expect(est.sigma.source).toBe('estimated')
    expect(est.sigma.label).toMatch(/estimateFactors corn vol from ZC=F \(yahoo\)/)
    expect(est.sigma.fallbacks).toHaveLength(1)

    // Given factors are reused instead of re-estimating.
    const given = optionOverlayFor('corn', '2027-01', AS_OF, { factors: defaultFactors() }) as PricedOverlay
    expect(given.sigma.source).toBe('default')
  })

  it('names OPTION_RATE when no ^IRX close is stored on or before the as-of', () => {
    getDb().prepare(`DELETE FROM prices_daily WHERE symbol = '^IRX' AND date <= ?`).run(AS_OF)
    const o = optionOverlayFor('corn', '2027-01', AS_OF) as PricedOverlay
    expect(o.rate).toMatchObject({ r: OPTION_RATE, source: 'default', fallback: 'no ^IRX close on or before 2026-11-12' })
  })

  it('prices off the dated snapshot when the covering contract has no bar (the e2e database), σ falling back', () => {
    upsertBudgets([budgetRow({ id: 'B-2027-v1-corn-2027-05', month: '2027-05' })])
    upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCK27', price: 450, source: 'demo seed' }])
    const o = optionOverlayFor('corn', '2027-05', AS_OF) as PricedOverlay
    expect(o.priced).toBe(true)
    expect(o.forward).toMatchObject({ quote: 450, date: '2026-11-06', source: 'snapshot:demo seed' })
    expect(o.sigma.source).toBe('default')
    expect(o.notes.some((n) => n.startsWith('the forward is a dated snapshot'))).toBe(true)
  })

  it('refuses without a budget, without a settle, before the policy that set the basis, and for a line without a listed future', () => {
    const reason = (commodity: Parameters<typeof optionOverlayFor>[0], month: string): string => {
      const o = optionOverlayFor(commodity, month, AS_OF)
      expect(o.priced).toBe(false)
      return o.priced ? '' : o.reason
    }
    expect(reason('corn', '2026-12')).toBe('no budget futures leg for corn 2026-12: no budget for corn 2026-12')
    upsertBudgets([budgetRow({ id: 'B-2027-v1-corn-2027-07', month: '2027-07' })])
    expect(reason('corn', '2027-07')).toBe('no option overlay for corn 2027-07: no settle of the covering contract ZCN27 on or before 2026-11-12')
    expect(reason('malt', '2027-01')).toBe('no option overlay for malt 2027-01: Barley malt has no listed future')
    // Ethanol's asset is sugar (SB), so it reaches the budget check: it has no budget origin, hence no budget.
    expect(reason('ethanol', '2027-01')).toBe('no budget futures leg for ethanol 2027-01: no budget for ethanol 2027-01')
    setPolicyAt('2026-11-11T00:00:00Z')
    expect(reason('corn', '2027-01')).toMatch(/^no budget futures leg for corn 2027-01: budget B-2027-v1-corn-2027-01 was set at 2026-11-10T17:03:17\.989Z, before the first stored policy version/)
    setPolicyAt('2026-01-01T00:00:00Z')
    expect(optionOverlayFor('corn', '2027-01', AS_OF).priced).toBe(true)
    // A budget set after the as-of is unseen (budgetFor reads the rows set on or before it).
    const early = optionOverlayFor('corn', '2027-01', '2026-11-09')
    expect(early.priced ? '' : early.reason).toBe('no budget futures leg for corn 2027-01: no budget for corn 2027-01')
    expect(() => optionOverlayFor('corn', '2027-1', AS_OF)).toThrow()
  })
})
