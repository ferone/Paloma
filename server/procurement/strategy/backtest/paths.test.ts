import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../../db/client.js'
import { upsertDailyBars } from '../../../db/repo.js'
import { upsertContractBars, upsertMacro } from '../../../db/shared-repo.js'
import { DEFAULT_POLICY, WATERFALL_KEYS, addMonths, monthEnd, monthRange, type FreightRoute, type FxQuote, type LandedCostInput, type RequirementLine } from '../../../../shared/procurement.js'
import { freightUsdT, landedCost } from '../../../../shared/procurement/landedCost.js'
import { tradingCoverMonth, type TargetBar } from '../../forecast/targets.js'
import { resolveLandedInput } from '../../landedCost.js'
import { contractSymbol, freightProxy } from '../../prices.js'
import { appendPolicy, ensureProcurement, listFreightRoutes, upsertRequirements } from '../../repo.js'
import { BACKTEST_LINES, NO_DECISION_BACKTEST, PATH_LANES, backtestLineOf, buildLandedPath, demandPath, demandPathFrom, landedPath, pathFxSeries, type LandedPathInput } from './paths.js'

const AS_OF = '2026-11-12'
const CORN = 0.393683
const SUGAR = 22.0462
const STAND_IN = { basis: 'fob', value: 1, currency: 'USD' } as const

/** A copy of the stored us_gulf route (reference-data.ts). */
const GULF: FreightRoute = { id: 'us_gulf', origin: 'US', originLabel: 'US Gulf', dischargePort: 'Batangas', proxySeries: 'FRT_GULF_JAPAN', distanceFactor: 1.1, parcelPremiumUsdT: 4, bunkerBeta: 0.05, fixedUsdT: 86, lowUsdT: 82, highUsdT: 90, vesselClass: 'Panamax', asOf: '2026-11-08', confidence: 'low', note: null }
const THAILAND: FreightRoute = { ...GULF, id: 'thailand', origin: 'TH', originLabel: 'Thailand (sugar)', dischargePort: 'Manila', proxySeries: null, distanceFactor: 1, parcelPremiumUsdT: 0, bunkerBeta: null, fixedUsdT: 25, vesselClass: 'Supramax' }

/** Today's frozen legs, hand-built (what resolveLandedInput returns with a stand-in price). */
const FROZEN: LandedCostInput = {
  commodity: 'corn',
  route: 'import',
  price: { ...STAND_IN },
  freightUsdT: 86,
  insurancePct: 0.0015,
  fx: { currency: 'USD', toPhp: 63, usdPhp: 63, kind: 'spot', asOf: '2026-11-11', source: 'test spot' },
  tariff: { ratePct: 5, regime: 'MFN', quotaBucket: 'in', source: 'test tariff', validTo: '2028-12-31' },
  portDuesUsdT: 1.5,
  wharfagePhpT: 50,
  handlingPhpT: 250,
  brokeragePhpT: 150,
  sraFeePhpT: 0,
  shrinkPct: 0.0075,
  inlandPhpT: 400,
  financeDays: 60,
  financeRate: 0.07,
  vat: { exempt: true, creditable: true },
  demurrageExpPhpT: 100,
  domestic: null,
  modeledKeys: [],
}

const MONTHS = monthRange('2024-01', 6)
/** Every contract the strip of MONTHS reads (the covering contracts of t + 1 … t + 12). */
const covering = (root: 'ZC' | 'SB', months: readonly string[]): string[] => [...new Set(months.flatMap((t) => Array.from({ length: 12 }, (_, i) => contractSymbol(root, tradingCoverMonth(root, addMonths(t, i + 1))))))]
/** One close per contract on the 20th of each month from 2023-12 to 2024-06. */
const flatBars = (root: 'ZC' | 'SB', close: number): TargetBar[] => covering(root, MONTHS).flatMap((symbol) => monthRange('2023-12', 7).map((m) => ({ symbol, date: `${m}-20`, close })))
const monthly = (from: string, count: number, value: number) => monthRange(from, count).map((m) => ({ date: `${m}-01`, value }))
const spotQuote = (usdPhp: number, asOf: string): FxQuote => ({ currency: 'USD', toPhp: usdPhp, usdPhp, kind: 'spot', asOf, source: 'test' })

const flatInput = (o: Partial<LandedPathInput> = {}): LandedPathInput => ({
  lane: PATH_LANES.corn,
  asOf: AS_OF,
  months: MONTHS,
  bars: flatBars('ZC', 450),
  basisSeries: { id: 'BASIS_GULF_CORN', lagDays: 60, points: monthly('2023-01', 18, 40) },
  defaultBasis: null,
  route: GULF,
  freightProxy: { id: 'FRT_GULF_JAPAN', lagDays: 45, points: monthly('2023-01', 18, 60) },
  fx: { source: 'Yahoo PHP=X (indicative)', points: monthRange('2023-12', 7).map((m) => ({ date: monthEnd(m), usdPhp: 58 })) },
  frozen: { input: FROZEN, missing: [], notes: [], sources: ['params corn:* (test params, modeled)', 'tariff T-1 5% MFN in-quota (test tariff)'] },
  ...o,
})

describe('buildLandedPath (pure)', () => {
  it('gives a flat landed cost on a flat path: every cell equals the waterfall of the flat inputs', () => {
    const path = buildLandedPath(flatInput())
    const cells = path.months.flatMap((m) => m.cells)
    expect(path.months.map((m) => m.month)).toEqual(MONTHS)
    expect(cells).toHaveLength(6 * 12)
    expect(cells.every((c) => c.gap === null && c.landedPhpT != null)).toBe(true)
    const values = cells.map((c) => c.landedPhpT as number)
    expect(Math.max(...values) - Math.min(...values)).toBe(0)
    const expected = landedCost({ ...FROZEN, price: { basis: 'fob', value: 450 * CORN + 40, currency: 'USD' }, freightUsdT: 60 * 1.1 + 4, fx: spotQuote(58, '2024-01-31'), modeledKeys: [...WATERFALL_KEYS] }).effectiveCostPhpT
    expect(values[0]).toBeCloseTo(expected, 9)
    expect(path.months[0].cells.map((c) => c.h)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
    expect(path.months[0].cells.map((c) => c.deliveryMonth)).toEqual(monthRange('2024-02', 12))
    expect(path).toMatchObject({ line: 'corn', asset: 'corn', root: 'ZC', origin: 'US', routeId: 'us_gulf', asOf: AS_OF, fxSource: 'Yahoo PHP=X (indicative)', modeled: true, missing: [] })
  })

  it('never reads a bar dated after an origin into that origin strip', () => {
    const zch24 = contractSymbol('ZC', '2024-03')
    const bars = [
      ...flatBars('ZC', 450).filter((b) => b.symbol !== zch24),
      { symbol: zch24, date: '2024-01-20', close: 400 },
      { symbol: zch24, date: '2024-01-31', close: 410 },
      { symbol: zch24, date: '2024-02-01', close: 999 },
      { symbol: zch24, date: '2024-02-20', close: 420 },
    ]
    const path = buildLandedPath(flatInput({ months: ['2024-01', '2024-02'], bars }))
    const [jan, feb] = path.months
    expect(jan.cells[0]).toMatchObject({ h: 1, deliveryMonth: '2024-02', contract: 'ZCH24', settleDate: '2024-01-31', futuresUsdT: 410 * CORN })
    expect(jan.cells[1]).toMatchObject({ h: 2, deliveryMonth: '2024-03', contract: 'ZCH24', settleDate: '2024-01-31', futuresUsdT: 410 * CORN })
    expect(feb.cells[0]).toMatchObject({ h: 1, deliveryMonth: '2024-03', contract: 'ZCH24', settleDate: '2024-02-20', futuresUsdT: 420 * CORN })
    expect(path.months.every((m) => m.cells.every((c) => c.settleDate == null || c.settleDate <= m.origin))).toBe(true)
    // January's strip is the same whether or not the later bars exist.
    const cut = buildLandedPath(flatInput({ months: ['2024-01'], bars: bars.filter((b) => b.date <= '2024-01-31') }))
    expect(cut.months[0]).toEqual(jan)
  })

  it('reads the basis, the freight proxy and the spot as public at each origin, never a later point', () => {
    const path = buildLandedPath(
      flatInput({
        months: ['2024-01', '2024-02', '2024-03'],
        // BASIS_GULF_CORN: stamp + 60 days. 2023-12-01 → public 2024-01-30; 2024-01-01 → public 2024-03-01.
        basisSeries: { id: 'BASIS_GULF_CORN', lagDays: 60, points: [{ date: '2024-01-01', value: 999 }, { date: '2023-11-01', value: 30 }, { date: '2023-12-01', value: 35 }] },
        // FRT_GULF_JAPAN: stamp + 45 days. 2023-12-01 → public 2024-01-15; 2024-01-01 → public 2024-02-15.
        freightProxy: { id: 'FRT_GULF_JAPAN', lagDays: 45, points: [{ date: '2023-12-01', value: 60 }, { date: '2024-01-01', value: 500 }] },
        fx: { source: 'Yahoo PHP=X (indicative)', points: [{ date: '2024-02-01', usdPhp: 99 }, { date: '2024-01-31', usdPhp: 58 }] },
      }),
    )
    const [jan, feb, mar] = path.months
    expect(jan.basis).toEqual({ usdT: 35, stamp: '2023-12-01', source: 'BASIS_GULF_CORN' })
    expect(feb.basis).toEqual({ usdT: 35, stamp: '2023-12-01', source: 'BASIS_GULF_CORN' })
    expect(mar.basis).toEqual({ usdT: 999, stamp: '2024-01-01', source: 'BASIS_GULF_CORN' })
    expect(jan.freight).toEqual({ usdT: 60 * 1.1 + 4, proxyStamp: '2023-12-01', note: 'FRT_GULF_JAPAN 60 × 1.1 + 4' })
    expect(feb.freight).toEqual({ usdT: 500 * 1.1 + 4, proxyStamp: '2024-01-01', note: 'FRT_GULF_JAPAN 500 × 1.1 + 4' })
    expect(jan.fx).toEqual({ usdPhp: 58, date: '2024-01-31' })
    expect(feb.fx).toEqual({ usdPhp: 99, date: '2024-02-01' })
    expect(jan.cells[0].fobUsdT).toBeCloseTo(450 * CORN + 35, 12)

    // No proxy value public yet: the route's fixed estimate, no stamp.
    const early = buildLandedPath(flatInput({ months: ['2024-01'], freightProxy: { id: 'FRT_GULF_JAPAN', lagDays: 45, points: [{ date: '2024-01-01', value: 500 }] } }))
    expect(early.months[0].freight).toEqual({ usdT: 86, proxyStamp: null, note: 'fixed estimate' })
    // No basis public yet: no FOB price, no landed cost, the reason and the command said.
    const noBasis = buildLandedPath(flatInput({ months: ['2024-01'], basisSeries: { id: 'BASIS_GULF_CORN', lagDays: 60, points: [{ date: '2024-01-01', value: 40 }] } }))
    expect(noBasis.months[0].cells[0]).toMatchObject({ fobUsdT: null, landedPhpT: null, gap: 'BASIS_GULF_CORN: no value public by 2024-01-31 (stamp + 60 days) — run npm run proc:data (the derived Gulf basis)' })
    expect(noBasis.missing).toEqual(['basis'])
    expect(noBasis.notes).toEqual(['BASIS_GULF_CORN: no value public by the end of 1 decision month(s) (2024-01): those months are not landed — run npm run proc:data (the derived Gulf basis)'])
  })

  it('says at the path level when a basis series has no value public at some months, or none at all, and never fills them from the policy default', () => {
    // BASIS_GULF_CORN from 2024-01-01 only: public 2024-03-01, so January and February have no basis.
    const late = buildLandedPath(
      flatInput({
        months: ['2024-01', '2024-02', '2024-03'],
        basisSeries: { id: 'BASIS_GULF_CORN', lagDays: 60, points: [{ date: '2024-01-01', value: 40 }] },
        defaultBasis: { usdT: 50, note: 'never read on a series lane', policyVersion: 1 },
      }),
    )
    const [jan, feb, mar] = late.months
    expect([jan, feb].every((m) => m.basis.usdT === null && m.cells.every((c) => c.landedPhpT === null && c.gap === `BASIS_GULF_CORN: no value public by ${m.origin} (stamp + 60 days) — run npm run proc:data (the derived Gulf basis)`))).toBe(true)
    expect(mar.basis).toEqual({ usdT: 40, stamp: '2024-01-01', source: 'BASIS_GULF_CORN' })
    expect(mar.cells.every((c) => c.gap === null && c.landedPhpT != null)).toBe(true)
    expect(late.missing).toEqual(['basis'])
    expect(late.notes).toEqual(['BASIS_GULF_CORN: no value public by the end of 2 decision month(s) (2024-01 → 2024-02): those months are not landed — run npm run proc:data (the derived Gulf basis)'])

    // A store before npm run proc:data: the series holds nothing, no month is landed.
    const empty = buildLandedPath(flatInput({ basisSeries: { id: 'BASIS_GULF_CORN', lagDays: 60, points: [] } }))
    expect(empty.months.flatMap((m) => m.cells).every((c) => c.landedPhpT === null)).toBe(true)
    expect(empty.missing).toEqual(['basis'])
    expect(empty.notes).toEqual(['BASIS_GULF_CORN holds no stored value: no decision month is landed (6 month(s), 2024-01 → 2024-06) — run npm run proc:data (the derived Gulf basis)'])

    // Every month public: nothing said.
    const full = buildLandedPath(flatInput())
    expect(full.missing).toEqual([])
    expect(full.notes).toEqual([])
  })

  it('lists every frozen leg in modeledComponents, read off the waterfall steps themselves', () => {
    const path = buildLandedPath(flatInput())
    const steps = landedCost({ ...FROZEN, price: { basis: 'fob', value: 217, currency: 'USD' }, freightUsdT: 70, fx: spotQuote(58, '2024-01-31'), modeledKeys: [...WATERFALL_KEYS] }).steps
    expect(steps.every((s) => s.modeled)).toBe(true)
    expect(path.modeledComponents).toHaveLength(steps.length)
    const frozenKeys = steps.map((s) => s.key).filter((k) => k !== 'contract_price' && k !== 'freight' && k !== 'fx')
    expect(frozenKeys.length).toBeGreaterThan(8)
    for (const key of frozenKeys) {
      const line = path.modeledComponents.find((c) => c.startsWith(`${key} (`))
      expect(line, key).toBeDefined()
      expect(line, key).toMatch(/today's \(2026-11-12\)/)
      expect(line, key).toMatch(/modeled$/)
    }
    expect(path.modeledComponents.find((c) => c.startsWith('duty ('))).toMatch(/tariff T-1 5% MFN in-quota \(test tariff\) held for every month — the tariff rows before 2024-07 do not exist/)
    expect(path.modeledComponents.find((c) => c.startsWith('handling ('))).toMatch(/params corn:\* \(test params, modeled\)/)
    expect(path.modeledComponents.find((c) => c.startsWith('contract_price ('))).toMatch(/BASIS_GULF_CORN FOB basis public at that month-end \(date stamp \+ 60 days\)/)
    expect(path.modeledComponents.find((c) => c.startsWith('freight ('))).toMatch(/route us_gulf: FRT_GULF_JAPAN public at each month-end \(date stamp \+ 45 days\) × 1\.1 \+ 4 USD\/t/)
    expect(path.modeledComponents.find((c) => c.startsWith('fx ('))).toMatch(/spot \(Yahoo PHP=X \(indicative\)\) on or before each month-end stands in for the forward/)
  })

  it('serves the strip but no landed cost for a lane without a basis (sugar), saying why', () => {
    const path = buildLandedPath(
      flatInput({
        lane: PATH_LANES.sugar,
        bars: flatBars('SB', 20),
        basisSeries: null,
        defaultBasis: null,
        route: THAILAND,
        freightProxy: null,
        frozen: { input: { ...FROZEN, commodity: 'sugar' }, missing: [], notes: [], sources: [] },
      }),
    )
    const cells = path.months.flatMap((m) => m.cells)
    expect(cells.every((c) => c.futuresUsdT === 20 * SUGAR && c.landedPhpT === null)).toBe(true)
    expect(cells[0].gap).toMatch(/^no FOB basis for sugar from TH: no derived basis series and no policy defaultBasis — the strip alone is not a price/)
    expect(path.missing).toEqual(['basis'])
    expect(path.months[0].freight).toEqual({ usdT: 25, proxyStamp: null, note: 'fixed estimate' })
    expect(path.modeledComponents.find((c) => c.startsWith('contract_price ('))).toMatch(/no FOB basis/)
    // A policy default basis for sugar from TH would land every cell, with no code change.
    const priced = buildLandedPath(
      flatInput({ lane: PATH_LANES.sugar, bars: flatBars('SB', 20), basisSeries: null, defaultBasis: { usdT: 30, note: 'test sugar basis', policyVersion: 2 }, route: THAILAND, freightProxy: null, frozen: { input: { ...FROZEN, commodity: 'sugar' }, missing: [], notes: [], sources: [] } }),
    )
    expect(priced.missing).toEqual([])
    expect(priced.months.flatMap((m) => m.cells).every((c) => c.gap === null && c.fobUsdT === 20 * SUGAR + 30 && c.landedPhpT != null)).toBe(true)
  })

  it('prices off the policy default basis where the lane has no series, and states every gap', () => {
    const def = buildLandedPath(flatInput({ lane: PATH_LANES.soymeal, basisSeries: null, defaultBasis: { usdT: 25, note: 'US Gulf FOB basis over CBOT, modeled', policyVersion: 1 } }))
    expect(def.months[0].basis).toEqual({ usdT: 25, stamp: null, source: 'policy v1 defaultBasis soymeal US' })
    // Today's legs not resolved: every cell says so, the resolver's gaps are the path's.
    const none = buildLandedPath(flatInput({ frozen: { input: null, missing: ['params'], notes: ['no landed-cost parameters for corn:US or corn:*'], sources: [] } }))
    expect(none.months[0].cells[0].gap).toBe("today's landed legs are not resolved (no landed-cost parameters for corn:US or corn:*)")
    expect(none.missing).toEqual(['params'])
    // A month not complete at the as-of is dropped, said; no spot is a gap, not a guess.
    const late = buildLandedPath(flatInput({ months: ['2026-10', '2026-11'], fx: { source: null, points: [] } }))
    expect(late.months.map((m) => m.month)).toEqual(['2026-10'])
    expect(late.notes[0]).toMatch(/^1 month\(s\) after 2026-10 dropped/)
    expect(late.months[0].cells.every((c) => c.landedPhpT === null)).toBe(true)
    expect(() => buildLandedPath(flatInput({ months: ['2024-1'] }))).toThrow()
  })
})

describe('backtestLineOf', () => {
  it('maps every line to its path or to the empty state; feed wheat answers its own lane (5b B4)', () => {
    for (const line of BACKTEST_LINES) if (line !== 'feed_wheat') expect(backtestLineOf(line)).toEqual({ line, note: null })
    expect(backtestLineOf('feed_wheat')).toEqual({ line: 'feed_wheat', note: "the CBOT ZW strip (a proxy) at feed wheat's own origin" })
    expect(BACKTEST_LINES).toEqual(['corn', 'milling_wheat', 'feed_wheat', 'soymeal', 'sugar'])
    // Feed wheat's lane: its budget origin, the route the resolver ships it on from there, the policy basis.
    expect(PATH_LANES.feed_wheat).toEqual({ line: 'feed_wheat', origin: 'AU', routeId: 'australia_kwinana', basisSeries: null })
    for (const line of ['malt', 'molasses', 'ethanol'] as const) {
      const r = backtestLineOf(line)
      expect(r.line).toBeNull()
      if (r.line === null) expect(r.reason.startsWith(NO_DECISION_BACKTEST)).toBe(true)
    }
  })
})

describe('demandPathFrom (pure): one modeled path, today’s profile repeated by calendar month', () => {
  const profileMonths = monthRange('2026-11', 12)
  const resolved = profileMonths.filter((m) => m !== '2027-04').map((m, i) => ({ month: m, p10: 900 + i, p50: 1000 + 10 * i, p90: 1100 + i, sourceUsed: 'modeled' as const }))

  it('repeats each calendar month of the profile and leaves a month without a requirement null, said', () => {
    const d = demandPathFrom('corn', profileMonths, resolved, monthRange('2015-01', 24))
    expect(d.months).toHaveLength(24)
    for (const m of d.months) {
      const calendar = m.month.slice(5, 7)
      if (calendar === '04') {
        expect(m).toEqual({ month: m.month, profileMonth: null, p10: null, p50: null, p90: null })
        continue
      }
      const p = resolved.find((r) => r.month.slice(5, 7) === calendar)!
      expect(m).toEqual({ month: m.month, profileMonth: p.month, p10: p.p10, p50: p.p50, p90: p.p90 })
    }
    expect(d.missingCalendarMonths).toEqual([4])
    expect(d.reason).toBe('the 2026-11 → 2027-10 profile holds no requirement for calendar month(s) 4: their demand is null, never filled')
    expect(d.profile.find((p) => p.month === '2027-04')).toEqual({ month: '2027-04', p10: null, p50: null, p90: null, sourceUsed: null })
    expect(d.modeled).toBe(true)
    expect(d.derivation).toMatch(/one modeled path, identical for every strategy/)
  })

  it('is the same path for any delivery months asked, and refuses a profile that is not 12 consecutive months', () => {
    const a = demandPathFrom('corn', profileMonths, resolved, ['2019-03'])
    const b = demandPathFrom('corn', profileMonths, resolved, ['2015-03', '2019-03'])
    expect(a.months[0]).toEqual(b.months[1])
    expect(demandPathFrom('corn', profileMonths, [], ['2019-03']).reason).toBe('no requirement for corn in 2026-11 → 2027-10: no demand path')
    expect(() => demandPathFrom('corn', profileMonths.slice(1), resolved, ['2019-03'])).toThrow()
    expect(() => demandPathFrom('corn', [...profileMonths.slice(0, 11), '2028-01'], resolved, ['2019-03'])).toThrow()
  })
})

describe('readers on an in-memory database', () => {
  beforeEach(() => {
    useTestDb()
    ensureProcurement()
  })

  /** ZC bars of the strip of 2024-01 … 2024-03, one per contract on the 20th of each month (and, unless `basis` is false, the derived Gulf corn basis). */
  function seedCorn({ basis = true }: { basis?: boolean } = {}) {
    const months = monthRange('2024-01', 3)
    const symbols = [...new Set(months.flatMap((t) => Array.from({ length: 12 }, (_, i) => contractSymbol('ZC', tradingCoverMonth('ZC', addMonths(t, i + 1))))))]
    upsertContractBars(symbols.flatMap((symbol, k) => monthRange('2023-12', 4).map((m, j) => ({ symbol, date: `${m}-20`, open: null, high: null, low: null, close: 440 + k + j, volume: null, openInterest: null, source: 'databento' }))))
    if (basis) upsertMacro(monthRange('2023-06', 10).map((m) => ({ seriesId: 'BASIS_GULF_CORN', date: `${m}-01`, value: 38.5, source: 'derived' })))
    upsertMacro(monthRange('2023-06', 41).map((m) => ({ seriesId: 'FRT_GULF_JAPAN', date: `${m}-01`, value: 62, source: 'agtransport' })))
    // Yahoo PHP=X from 2023-12 (one close per month-end), BSP only from 2025-11: the path takes Yahoo, never mixing.
    upsertDailyBars(monthRange('2023-12', 36).map((m, i) => ({ symbol: 'PHP=X', date: monthEnd(m), close: 55 + i / 10, source: 'yahoo' })))
    upsertMacro(monthRange('2025-11', 12).map((m) => ({ seriesId: 'USDPHP_BSP', date: `${m}-03`, value: 70, source: 'bsp' })))
  }

  it('lands the corn path off the stores: one FX source, today’s frozen legs, the resolver’s own waterfall', () => {
    seedCorn()
    const path = landedPath('corn', { asOf: AS_OF, from: '2024-01', to: '2024-03' })
    expect(path.fxSource).toBe('Yahoo PHP=X (indicative)')
    expect(path.months.map((m) => m.month)).toEqual(['2024-01', '2024-02', '2024-03'])
    expect(path.months.every((m) => m.fx.usdPhp != null && m.fx.usdPhp < 70)).toBe(true)
    expect(path.months[0].basis).toEqual({ usdT: 38.5, stamp: '2023-12-01', source: 'BASIS_GULF_CORN' })
    // Each contract also has bars on 2024-02-20 and 2024-03-20: January's strip never reads them.
    expect(path.months[0].cells[0]).toMatchObject({ h: 1, deliveryMonth: '2024-02', contract: 'ZCH24', settleDate: '2024-01-20', futuresUsdT: 441 * CORN })
    expect(path.months[1].cells[0]).toMatchObject({ h: 1, deliveryMonth: '2024-03', contract: 'ZCH24', settleDate: '2024-02-20', futuresUsdT: 442 * CORN })
    expect(path.months.every((m) => m.cells.every((c) => c.settleDate != null && c.settleDate <= m.origin))).toBe(true)
    expect(path.months[0].freight.usdT).toBeCloseTo(62 * 1.1 + 4, 12)
    // corn:* params carry no handling: a frozen-leg gap of the whole path, the cells still landed (budgetsFromStrip's rule).
    expect(path.missing).toEqual(['handling'])
    const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2026-11', asOf: AS_OF, fxKind: 'spot', price: STAND_IN })
    expect(r.input).not.toBeNull()
    for (const m of path.months) {
      for (const c of m.cells) {
        expect(c.gap, `${m.month} h${c.h}`).toBeNull()
        const expected = landedCost({ ...r.input!, price: { basis: 'fob', value: (c.futuresUsdT as number) + 38.5, currency: 'USD' }, freightUsdT: m.freight.usdT, fx: spotQuote(m.fx.usdPhp as number, m.fx.date as string), modeledKeys: [...WATERFALL_KEYS] }).effectiveCostPhpT
        expect(c.landedPhpT).toBeCloseTo(expected, 9)
      }
    }
    // The decision months stop at the last complete month before the as-of month.
    const capped = landedPath('corn', { asOf: '2024-03-15', from: '2024-01', to: '2024-12' })
    expect(capped.months.map((m) => m.month)).toEqual(['2024-01', '2024-02'])
    // Today's tariff at a 2024-03 as-of: the MFN rows start 2024-07, so the duty leg is missing — said, not invented.
    expect(capped.missing).toContain('tariff')
  })

  it('names the empty basis series and the command that fills it on a store before npm run proc:data', () => {
    seedCorn({ basis: false })
    const path = landedPath('corn', { asOf: AS_OF, from: '2024-01', to: '2024-03' })
    const cells = path.months.flatMap((m) => m.cells)
    expect(cells).toHaveLength(36)
    expect(cells.every((c) => c.futuresUsdT != null && c.landedPhpT === null)).toBe(true)
    expect(path.months[0].cells[0].gap).toBe('BASIS_GULF_CORN: no value public by 2024-01-31 (stamp + 60 days) — run npm run proc:data (the derived Gulf basis)')
    expect(path.missing).toEqual(['handling', 'basis'])
    expect(path.notes).toContain('BASIS_GULF_CORN holds no stored value: no decision month is landed (3 month(s), 2024-01 → 2024-03) — run npm run proc:data (the derived Gulf basis)')
  })

  it('ships each lane on the route the landed resolver picks from its origin (feed wheat from AU included)', () => {
    upsertDailyBars([{ symbol: 'PHP=X', date: '2026-11-11', close: 63.04, source: 'yahoo' }])
    upsertMacro([
      { seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' },
      { seriesId: 'FRT_PNW_JAPAN', date: '2026-10-01', value: 41, source: 'agtransport' },
    ])
    expect(BACKTEST_LINES).toContain('feed_wheat')
    for (const line of BACKTEST_LINES) {
      const lane = PATH_LANES[line]
      const r = resolveLandedInput({ commodity: line, origin: lane.origin, month: '2026-11', asOf: AS_OF, price: STAND_IN })
      const route = listFreightRoutes().find((x) => x.id === lane.routeId)
      expect(route, line).toBeDefined()
      const proxy = route?.proxySeries ? freightProxy(route.proxySeries, AS_OF) : null
      expect(r.input?.freightUsdT, line).toBe(freightUsdT(route as FreightRoute, proxy?.value ?? null).value)
    }
  })

  it('takes the first FX source reaching back to the first origin, else the one reaching furthest', () => {
    seedCorn()
    expect(pathFxSeries('2024-01-31', AS_OF).source).toBe('Yahoo PHP=X (indicative)')
    // From 2025-12 on BSP covers the first origin and wins the precedence.
    expect(pathFxSeries('2025-12-31', AS_OF).source).toBe('BSP weighted average (USDPHP_BSP)')
    useTestDb()
    ensureProcurement()
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-01-05', value: 59, source: 'bsp' }])
    expect(pathFxSeries('2024-01-31', AS_OF)).toEqual({ source: 'BSP weighted average (USDPHP_BSP)', points: [{ date: '2026-01-05', usdPhp: 59 }] })
    useTestDb()
    ensureProcurement()
    expect(pathFxSeries('2024-01-31', AS_OF)).toEqual({ source: null, points: [] })
  })

  it('reads the sugar strip and refuses its landed cost (no FOB basis anywhere)', () => {
    const symbols = covering('SB', ['2024-01'])
    upsertContractBars(symbols.map((symbol) => ({ symbol, date: '2024-01-22', open: null, high: null, low: null, close: 23.5, volume: null, openInterest: null, source: 'databento' })))
    upsertDailyBars([{ symbol: 'PHP=X', date: '2024-01-31', close: 56, source: 'yahoo' }, { symbol: 'PHP=X', date: '2026-11-11', close: 63.04, source: 'yahoo' }])
    const path = landedPath('sugar', { asOf: AS_OF, from: '2024-01', to: '2024-01' })
    expect(path.months[0].cells.every((c) => c.futuresUsdT === 23.5 * SUGAR && c.landedPhpT === null)).toBe(true)
    expect(path.missing).toContain('basis')
    expect(path.notes.some((n) => n.startsWith('no FOB basis for sugar from TH'))).toBe(true)
    // The day the policy carries a sugar TH basis, the same reader lands the path.
    appendPolicy({ ...DEFAULT_POLICY, defaultBasis: { ...DEFAULT_POLICY.defaultBasis, sugar: { TH: { usdT: 30, note: 'test sugar basis' } } } }, 'admin', 'test: a sugar TH basis')
    const landed = landedPath('sugar', { asOf: AS_OF, from: '2024-01', to: '2024-01' })
    expect(landed.missing).not.toContain('basis')
    expect(landed.months[0].basis).toMatchObject({ usdT: 30, stamp: null })
    expect(landed.months[0].cells.every((c) => c.gap === null && c.landedPhpT != null)).toBe(true)
  })

  it('builds the demand path from today’s resolved requirements summed over the units', () => {
    const rows: RequirementLine[] = monthRange('2026-11', 12).flatMap((month, i) =>
      (['bmeg', 'smb'] as const).map((entityId, k) => ({ id: `R-${entityId}-${month}`, entityId, commodity: 'corn' as const, month, scenario: 'base', source: 'modeled' as const, p10: 800 + i + k, p50: 1000 + 10 * i + 100 * k, p90: 1200 + i + k, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' as const })),
    )
    upsertRequirements(rows)
    const d = demandPath('corn', ['2019-03', '2024-11'], { asOf: AS_OF })
    expect(d.reason).toBeNull()
    expect(d.profile).toHaveLength(12)
    expect(d.months[0]).toEqual({ month: '2019-03', profileMonth: '2027-03', p10: 804 + 805, p50: 1040 + 1140, p90: 1204 + 1205 })
    expect(d.months[1]).toMatchObject({ month: '2024-11', profileMonth: '2026-11', p50: 1000 + 1100 })
    expect(demandPath('soymeal', ['2019-03'], { asOf: AS_OF }).reason).toBe('no requirement for soymeal in 2026-11 → 2027-10: no demand path')
  })
})
