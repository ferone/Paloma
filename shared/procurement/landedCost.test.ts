import { describe, expect, it } from 'vitest'
import { QUOTA_LINES, WATERFALL_KEYS, type FreightRoute, type FxQuote, type LandedCostInput, type LandedCostResult, type TariffRate, type WaterfallKey } from '../procurement'
import { ASEAN, VAT_RATE, fobFromFutures, freightUsdT, landedCost, regimesForOrigin, stepsSumCheck, tariffApplied, tariffFor, waterfallTotal, type TariffQuery } from './landedCost'

// Tariff fixture: the reference rows of blueprint C task 4 (migration 082 seeds the same rows).
const rate = (
  id: string,
  commodity: TariffRate['commodity'],
  hsCode: string,
  regime: TariffRate['regime'],
  quotaBucket: TariffRate['quotaBucket'],
  ratePct: number,
  validFrom: string,
  validTo: string | null,
  source: string,
  confidence: TariffRate['confidence'],
  note?: string,
): TariffRate => ({ id, commodity, hsCode, regime, quotaBucket, ratePct, validFrom, validTo, source, sourceUrl: null, confidence, note })

const EO62 = 'USDA GAIN RP2026-0007 Table 8 (EO 62)'
const TARIFFS: TariffRate[] = [
  rate('corn-mfn-in', 'corn', '1005.90', 'MFN', 'in', 5, '2024-07-01', '2028-12-31', EO62, 'high'),
  rate('corn-mfn-out', 'corn', '1005.90', 'MFN', 'out', 15, '2024-07-01', '2028-12-31', EO62, 'high'),
  rate('corn-mfn-in-2029', 'corn', '1005.90', 'MFN', 'in', 35, '2029-01-01', null, EO62, 'high', 'reversion'),
  rate('corn-mfn-out-2029', 'corn', '1005.90', 'MFN', 'out', 50, '2029-01-01', null, EO62, 'high', 'reversion'),
  rate('corn-aanzfta-in', 'corn', '1005.90', 'AANZFTA', 'in', 28, '2024-07-01', null, 'AANZFTA PH schedule', 'medium', 'beats MFN only after the 2029 reversion'),
  rate('corn-aanzfta-out', 'corn', '1005.90', 'AANZFTA', 'out', 40, '2024-07-01', null, 'AANZFTA PH schedule', 'medium', 'beats MFN only after the 2029 reversion'),
  rate('milling-wheat-mfn', 'milling_wheat', '1001.99.19', 'MFN', 'na', 0, '2024-07-01', '2028-12-31', 'USDA GAIN RP2026-0007', 'high'),
  rate('feed-wheat-mfn', 'feed_wheat', '1001.99.99', 'MFN', 'na', 7, '2024-07-01', '2028-12-31', 'USDA GAIN RP2026-0007', 'high'),
  rate('feed-wheat-aanzfta', 'feed_wheat', '1001.99.99', 'AANZFTA', 'na', 0, '2024-07-01', null, 'AANZFTA PH Annex', 'medium'),
  rate('soymeal-mfn', 'soymeal', '2304.00', 'MFN', 'na', 0, '2024-07-01', '2028-12-31', 'USDA GAIN RP2025-0022', 'high'),
  rate('soymeal-aanzfta', 'soymeal', '2304.00', 'AANZFTA', 'na', 0, '2024-07-01', null, 'AANZFTA PH Annex', 'medium'),
  rate('malt-mfn', 'malt', '1107.10', 'MFN', 'na', 1, '2022-01-01', null, 'USDA GAIN RP2022-0060', 'medium', 'predates EO 62'),
  rate('malt-atiga', 'malt', '1107.10', 'ATIGA', 'na', 0, '2022-01-01', null, 'ATIGA PH schedule', 'medium'),
  rate('malt-aanzfta', 'malt', '1107.10', 'AANZFTA', 'na', 0, '2022-01-01', null, 'AANZFTA PH Annex', 'medium'),
  rate('sugar-mfn-in', 'sugar', '1701', 'MFN', 'in', 50, '2025-01-01', null, 'USDA GAIN RP2025-0043', 'high'),
  rate('sugar-mfn-out', 'sugar', '1701', 'MFN', 'out', 65, '2025-01-01', null, 'USDA GAIN RP2025-0043', 'high'),
  rate('sugar-atiga', 'sugar', '1701', 'ATIGA', 'na', 5, '2025-01-01', null, 'USDA GAIN RP2025-0043', 'high', 'one 2021 article says 0%'),
  rate('molasses-mfn', 'molasses', '1703', 'MFN', 'na', 5, '2025-01-01', null, 'research estimate', 'low', 'not verified this session'),
]

const USD: FxQuote = { currency: 'USD', toPhp: 63.143, usdPhp: 63.143, kind: 'spot', asOf: '2026-11-06', source: 'BSP' }
const AUD: FxQuote = { currency: 'AUD', toPhp: 41.2, usdPhp: 63.143, kind: 'spot', asOf: '2026-11-06', source: 'Yahoo AUDPHP=X' }

const query = (q: TariffQuery) => tariffFor(TARIFFS, q)
const applied = (q: TariffQuery) => {
  const row = query(q)
  if (!row) throw new Error(`no tariff row for ${q.commodity} ${q.origin} ${q.quotaBucket} ${q.date}`)
  return tariffApplied(row)
}

const CORN_FOB = fobFromFutures('corn', 441.5, 50)
const CORN_IN_2027 = applied({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2027-01-15' })
const FEED_WHEAT_AU = applied({ commodity: 'feed_wheat', origin: 'AU', quotaBucket: 'na', date: '2027-01-15' })
/** Port charges of the corn fixture (wharfage + handling + port dues in pesos), with no SRA fee. */
const CORN_PORT_PHP = 18.325 + 40 + 0.2 * 63.143

/** Corn, US Gulf, FOB off the strip, B-MEG (VAT-exempt feed input): the fixture's landed params. */
function input(o: Partial<LandedCostInput> = {}): LandedCostInput {
  return {
    commodity: 'corn',
    route: 'import',
    price: { basis: 'fob', value: CORN_FOB, currency: 'USD' },
    freightUsdT: 86,
    insurancePct: 0.001,
    fx: USD,
    tariff: CORN_IN_2027,
    portDuesUsdT: 0.2,
    wharfagePhpT: 18.325,
    handlingPhpT: 40,
    brokeragePhpT: 150,
    sraFeePhpT: 0,
    shrinkPct: 0.0075,
    inlandPhpT: 400,
    financeDays: 45,
    financeRate: 0.065,
    vat: { exempt: true, creditable: false },
    demurrageExpPhpT: 60,
    domestic: null,
    modeledKeys: [],
    ...o,
  }
}

const results: LandedCostResult[] = []
const run = (i: LandedCostInput): LandedCostResult => {
  const r = landedCost(i)
  results.push(r)
  return r
}
const step = (r: LandedCostResult, key: WaterfallKey) => {
  const s = r.steps.find((x) => x.key === key)
  if (!s) throw new Error(`no ${key} step`)
  return s
}
/** The corn fixture's fixed charges in pesos: port, brokerage, demurrage, inland (what a legs-only figure holds beside the known legs). */
const CORN_FIXED_PHP = CORN_PORT_PHP + 150 + 60 + 400
/** The spec's import formula on a known CIF value in pesos, for the corn fixture's charges. */
const cornDdp = (cifPhp: number, dutyRate: number) => {
  const duty = cifPhp * dutyRate
  const shrink = (cifPhp + duty) * 0.0075
  const finance = ((cifPhp + duty) * 0.065 * 45) / 360
  return cifPhp + duty + CORN_FIXED_PHP + shrink + finance
}

describe('landed cost waterfall', () => {
  it('(1) corn US Gulf: FOB 223.81 → CFR 309.81 → CIF 310.12, 5 % MFN in-quota, VAT exempt, steps sum to the total', () => {
    expect(CORN_FOB).toBeCloseTo(223.81, 2)
    expect(CORN_FOB).toBeCloseTo(441.5 * 0.393683 + 50, 9)
    const r = run(input())
    expect(r.fobUsdT).toBeCloseTo(223.81, 2)
    const cfr = CORN_FOB + 86
    expect(cfr).toBeCloseTo(309.81, 2)
    expect(r.cifUsdT).toBeCloseTo(310.12, 2)
    expect(r.cifUsdT).toBeCloseTo(cfr * 1.001, 9)
    const cifPhp = cfr * 1.001 * 63.143
    expect(r.dutiablePhpT).toBeCloseTo(cifPhp, 6)
    expect(r.dutyPhpT).toBeCloseTo(cifPhp * 0.05, 6)
    expect(r.tariffApplied).toMatchObject({ ratePct: 5, regime: 'MFN', quotaBucket: 'in', validTo: '2028-12-31' })
    expect(step(r, 'duty').label).toBe('Duty 5% MFN in-quota')
    expect(r.vatPhpT).toBe(0)
    expect(step(r, 'vat').label).toBe('Import VAT 12% (exempt)')
    expect(r.effectiveCostPhpT).toBe(r.ddpMillPhpT)
    expect(r.ddpMillPhpT).toBeCloseTo(cornDdp(cifPhp, 0.05), 6)
    expect(r.ddpMillUsdT).toBeCloseTo(r.ddpMillPhpT / 63.143, 9)
    expect(step(r, 'contract_price').phpT).toBeCloseTo(CORN_FOB * 63.143, 6)
    expect(step(r, 'freight').phpT).toBeCloseTo(86 * 63.143, 6)
    expect(step(r, 'insurance').phpT).toBeCloseTo(cfr * 0.001 * 63.143, 6)
    expect(step(r, 'fx')).toMatchObject({ phpT: 0, usdT: 0, note: '63.143 PHP/USD · spot · BSP · 2026-11-06' })
    expect(step(r, 'finance').label).toBe('Finance 45 d at 6.5%')
    expect(r.steps.map((s) => s.key)).toEqual(WATERFALL_KEYS.filter((k) => k !== 'fx_cross' && k !== 'millsite' && k !== 'premium'))
    expect(r.missing).toEqual([])
    expect(r.modeled).toBe(false)
    expect(Math.abs(waterfallTotal(r.steps) - r.ddpMillPhpT)).toBeLessThan(1e-6)
    expect(stepsSumCheck(r)).toBe(true)
  })

  it('(2) out-quota 15 % and the EO 62 reversion to 35 / 50 from 2029', () => {
    const out = applied({ commodity: 'corn', origin: 'US', quotaBucket: 'out', date: '2027-01-15' })
    expect(out).toEqual({ ratePct: 15, regime: 'MFN', quotaBucket: 'out', source: EO62, validTo: '2028-12-31' })
    expect(applied({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-02-01' })).toMatchObject({ ratePct: 35, validTo: null })
    expect(applied({ commodity: 'corn', origin: 'US', quotaBucket: 'out', date: '2029-02-01' })).toMatchObject({ ratePct: 50, validTo: null })
    const cifPhp = (CORN_FOB + 86) * 1.001 * 63.143
    const rOut = run(input({ tariff: out }))
    expect(step(rOut, 'duty').label).toBe('Duty 15% MFN out-quota')
    expect(rOut.dutyPhpT).toBeCloseTo(cifPhp * 0.15, 6)
    expect(rOut.ddpMillPhpT).toBeCloseTo(cornDdp(cifPhp, 0.15), 6)
    const r2029 = run(input({ tariff: applied({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-02-01' }) }))
    expect(step(r2029, 'duty').label).toBe('Duty 35% MFN in-quota')
    expect(r2029.dutyPhpT).toBeCloseTo(cifPhp * 0.35, 6)
    expect(r2029.ddpMillPhpT).toBeCloseTo(cornDdp(cifPhp, 0.35), 6)
    // After the reversion Australian corn clears under AANZFTA (28 in / 40 out beat 35 / 50); a month query resolves on its first day.
    const rAu2030 = run(input({ tariff: applied({ commodity: 'corn', origin: 'AU', quotaBucket: 'in', date: '2030-01' }) }))
    expect(step(rAu2030, 'duty').label).toBe('Duty 28% AANZFTA in-quota')
    expect(rAu2030.dutyPhpT).toBeCloseTo(cifPhp * 0.28, 6)
    expect(rAu2030.ddpMillPhpT).toBeCloseTo(cornDdp(cifPhp, 0.28), 6)
  })

  it('(3) feed wheat: Australia clears under AANZFTA at 0 %, the US pays MFN 7 %', () => {
    expect(FEED_WHEAT_AU).toMatchObject({ ratePct: 0, regime: 'AANZFTA', quotaBucket: 'na' })
    const us = applied({ commodity: 'feed_wheat', origin: 'US', quotaBucket: 'na', date: '2027-01-15' })
    expect(us).toMatchObject({ ratePct: 7, regime: 'MFN' })
    const rAu = run(input({ commodity: 'feed_wheat', price: { basis: 'fob', value: 230, currency: 'USD' }, freightUsdT: 27, tariff: FEED_WHEAT_AU, shrinkPct: 0.005 }))
    expect(rAu.tariffApplied?.regime).toBe('AANZFTA')
    expect(rAu.dutyPhpT).toBe(0)
    expect(step(rAu, 'duty').label).toBe('Duty 0% AANZFTA')
    const rUs = run(input({ commodity: 'feed_wheat', price: { basis: 'fob', value: 240, currency: 'USD' }, freightUsdT: 86, tariff: us, shrinkPct: 0.005 }))
    expect(step(rUs, 'duty').label).toBe('Duty 7% MFN')
    expect(rUs.dutyPhpT).toBeCloseTo((240 + 86) * 1.001 * 63.143 * 0.07, 6)
    expect(rUs.ddpMillPhpT).toBeGreaterThan(rAu.ddpMillPhpT)
  })

  it('(4) an AUD-priced contract crosses through pesos and adds an fx_cross step; without the AUD quote the cross is missing', () => {
    const r = run(input({ commodity: 'feed_wheat', price: { basis: 'fob', value: 326, currency: 'AUD' }, fx: AUD, freightUsdT: 27, tariff: FEED_WHEAT_AU, shrinkPct: 0.005 }))
    expect(r.fobUsdT).toBeCloseTo((326 * 41.2) / 63.143, 9)
    expect(r.steps.map((s) => s.key).slice(0, 3)).toEqual(['contract_price', 'fx_cross', 'freight'])
    expect(r.steps.map((s) => s.key)).toEqual(WATERFALL_KEYS.filter((k) => k !== 'millsite' && k !== 'premium'))
    const cross = step(r, 'fx_cross')
    expect(cross.phpT).toBe(0)
    expect(cross.label).toBe('AUD → USD cross')
    expect(cross.note).toBe('326 AUD/t × 41.2 PHP/AUD ÷ 63.143 PHP/USD')
    expect(step(r, 'contract_price')).toMatchObject({ label: 'Contract price (FOB)', note: '326 AUD/t FOB' })
    expect(step(r, 'contract_price').phpT).toBeCloseTo(326 * 41.2, 6)
    expect(r.cifUsdT).toBeCloseTo(((326 * 41.2) / 63.143 + 27) * 1.001, 9)
    expect(r.missing).toEqual([])
    const m = run(input({ commodity: 'feed_wheat', price: { basis: 'fob', value: 326, currency: 'AUD' }, fx: USD, freightUsdT: 27, tariff: FEED_WHEAT_AU }))
    expect(m.missing).toEqual(['fx:AUD'])
    expect(m.fobUsdT).toBeNull()
    expect(m.cifUsdT).toBeNull()
    expect(m.dutiablePhpT).toBeNull()
    expect(step(m, 'contract_price')).toMatchObject({ phpT: 0, note: 'no AUD/PHP quote (missing)' })
    expect(step(m, 'fx_cross')).toMatchObject({ phpT: 0, note: 'no AUD/PHP quote (missing)' })
    expect(m.modeled).toBe(true)
    // Without the cross there is no customs value: the ad-valorem legs are 0 and the total is legs-only.
    expect(step(m, 'freight').phpT).toBeCloseTo(27 * 63.143, 6)
    for (const k of ['insurance', 'duty', 'shrink', 'finance'] as const) expect(step(m, k)).toMatchObject({ phpT: 0, note: 'base incomplete (missing fx:AUD)' })
    expect(step(m, 'duty').label).toBe('Duty 0% AANZFTA')
    expect(m.dutyPhpT).toBe(0)
    expect(m.ddpMillPhpT).toBeCloseTo(27 * 63.143 + CORN_FIXED_PHP, 6)
  })

  it('(5) malt carries 12 % VAT on the s.107 base: creditable leaves the COGS view, not creditable stays', () => {
    const malt = (creditable: boolean) =>
      input({
        commodity: 'malt',
        price: { basis: 'fob', value: 520, currency: 'USD' },
        freightUsdT: 55,
        tariff: applied({ commodity: 'malt', origin: 'EU', quotaBucket: 'na', date: '2027-01-15' }),
        shrinkPct: 0.002,
        inlandPhpT: 600,
        vat: { exempt: false, creditable },
      })
    const yes = run(malt(true))
    const no = run(malt(false))
    expect(step(yes, 'duty').label).toBe('Duty 1% MFN')
    const cifPhp = (520 + 55) * 1.001 * 63.143
    const duty = cifPhp * 0.01
    expect(yes.vatPhpT).toBeCloseTo(VAT_RATE * (cifPhp + duty + 150 + CORN_PORT_PHP), 6)
    expect(yes.vatPhpT).toBeGreaterThan(0)
    expect(no.vatPhpT).toBeCloseTo(yes.vatPhpT, 9)
    expect(no.ddpMillPhpT).toBeCloseTo(yes.ddpMillPhpT, 9)
    expect(yes.effectiveCostPhpT).toBeCloseTo(yes.ddpMillPhpT - yes.vatPhpT, 9)
    expect(no.effectiveCostPhpT).toBe(no.ddpMillPhpT)
    expect(step(yes, 'vat').label).toBe('Import VAT 12% (creditable)')
    expect(step(no, 'vat').label).toBe('Import VAT 12% (not creditable)')
    // Finance carries the VAT (paid at release); shrink does not.
    const finance = ((cifPhp + duty + yes.vatPhpT) * 0.065 * 45) / 360
    expect(step(yes, 'finance').phpT).toBeCloseTo(finance, 6)
    expect(step(yes, 'shrink').phpT).toBeCloseTo((cifPhp + duty) * 0.002, 6)
  })

  it('(6) ASEAN refined sugar: ATIGA 5 % beats the MFN quota rates and the SRA fee enters the VAT base', () => {
    const t = applied({ commodity: 'sugar', origin: 'TH', quotaBucket: 'in', date: '2027-01-15' })
    expect(t).toMatchObject({ ratePct: 5, regime: 'ATIGA', quotaBucket: 'na' })
    const r = run(input({ commodity: 'sugar', price: { basis: 'cfr', value: 560, currency: 'USD' }, freightUsdT: null, tariff: t, sraFeePhpT: 60, shrinkPct: 0.002, vat: { exempt: false, creditable: true } }))
    expect(step(r, 'duty').label).toBe('Duty 5% ATIGA')
    expect(step(r, 'sra_fee')).toMatchObject({ key: 'sra_fee', phpT: 60 })
    expect(r.missing).toEqual([])
    expect(step(r, 'freight')).toMatchObject({ phpT: 0, note: 'included in the CFR price' })
    expect(step(r, 'insurance').phpT).toBeCloseTo(560 * 0.001 * 63.143, 6)
    expect(r.fobUsdT).toBeNull()
    expect(r.cifUsdT).toBeCloseTo(560 * 1.001, 9)
    const cifPhp = 560 * 1.001 * 63.143
    const duty = cifPhp * 0.05
    expect(r.vatPhpT).toBeCloseTo(VAT_RATE * (cifPhp + duty + 150 + CORN_PORT_PHP + 60), 6)
    expect(r.effectiveCostPhpT).toBeCloseTo(r.ddpMillPhpT - r.vatPhpT, 9)
  })

  it('(7) domestic sugar: millsite 51,981.6 + 10,000 premium, 12 % VAT on both, inland outside the base', () => {
    const sugar = (creditable: boolean) =>
      input({
        commodity: 'sugar',
        route: 'domestic',
        price: null,
        freightUsdT: null,
        tariff: null,
        domestic: { millsitePhpT: 51_981.6, premiumPhpT: 10_000, inlandPhpT: 350, vatExempt: false },
        vat: { exempt: false, creditable },
      })
    const r = run(sugar(true))
    expect(r.route).toBe('domestic')
    expect(r.steps.map((s) => s.key)).toEqual(['millsite', 'premium', 'vat', 'inland'])
    expect(r.ddpMillPhpT).toBeCloseTo(61_981.6 * 1.12 + 350, 6)
    expect(r.vatPhpT).toBeCloseTo(61_981.6 * 0.12, 6)
    expect(r.effectiveCostPhpT).toBeCloseTo(61_981.6 + 350, 6)
    expect(r.ddpMillUsdT).toBeCloseTo(r.ddpMillPhpT / 63.143, 9)
    expect(r.fobUsdT).toBeNull()
    expect(r.cifUsdT).toBeNull()
    expect(r.dutiablePhpT).toBeNull()
    expect(r.dutyPhpT).toBe(0)
    expect(r.tariffApplied).toBeNull()
    expect(r.missing).toEqual([])
    expect(r.modeled).toBe(false)
    expect(step(r, 'millsite').label).toBe('Millsite price')
    expect(step(r, 'vat').label).toBe('VAT 12% (creditable)')
    const cash = run(sugar(false))
    expect(cash.effectiveCostPhpT).toBe(cash.ddpMillPhpT)
    expect(step(cash, 'vat').label).toBe('VAT 12% (not creditable)')
  })

  it('(8) a null handling charge is reported missing and makes the result modeled; modeled keys hatch their steps', () => {
    const r = run(input({ handlingPhpT: null }))
    expect(r.missing).toEqual(['handling'])
    expect(r.modeled).toBe(true)
    expect(r.steps.every((s) => !s.modeled)).toBe(true)
    expect(step(r, 'handling')).toMatchObject({ phpT: 0, note: 'missing' })
    expect(r.ddpMillPhpT).toBeCloseTo(run(input()).ddpMillPhpT - 40, 6)
    const m = run(input({ modeledKeys: ['freight', 'fx'] }))
    expect(m.missing).toEqual([])
    expect(step(m, 'freight').modeled).toBe(true)
    expect(step(m, 'fx').modeled).toBe(true)
    expect(step(m, 'duty').modeled).toBe(false)
    expect(m.modeled).toBe(true)
  })

  it('(9) freight: proxy × distance factor + parcel premium, bunker beta only with a delta, never below the proxy', () => {
    const gulf: FreightRoute = {
      id: 'us_gulf',
      origin: 'US',
      originLabel: 'US Gulf',
      dischargePort: 'Batangas',
      proxySeries: 'FREIGHT_GULF_JAPAN',
      distanceFactor: 1.1,
      parcelPremiumUsdT: 4,
      bunkerBeta: null,
      fixedUsdT: null,
      lowUsdT: 82,
      highUsdT: 90,
      vesselClass: 'Panamax',
      asOf: '2026-11-08',
      confidence: 'low',
      note: null,
    }
    const f = freightUsdT(gulf, 76)
    expect(f.value).toBeCloseTo(87.6, 9)
    expect(f.modeled).toBe(true)
    expect(f.note).toBe('FREIGHT_GULF_JAPAN 76 × 1.1 + 4')
    const bunker = freightUsdT({ ...gulf, bunkerBeta: 0.05 }, 76, 20)
    expect(bunker.value).toBeCloseTo(88.6, 9)
    expect(bunker.note).toBe('FREIGHT_GULF_JAPAN 76 × 1.1 + 4 + 0.05 × bunker Δ 20')
    expect(freightUsdT({ ...gulf, bunkerBeta: 0.05 }, 76).value).toBeCloseTo(87.6, 9)
    expect(freightUsdT(gulf, 76, 20).value).toBeCloseTo(87.6, 9)
    expect(() => freightUsdT({ ...gulf, distanceFactor: 0.9 }, 76)).toThrow(/below 1/)
    expect(() => freightUsdT({ ...gulf, distanceFactor: NaN }, 76)).toThrow(/below 1/)
    expect(freightUsdT({ ...gulf, distanceFactor: 1, parcelPremiumUsdT: 0 }, 76)).toEqual({ value: 76, modeled: true, note: 'FREIGHT_GULF_JAPAN 76 × 1 + 0' })
    // A bunker fall never pushes the estimate under the proxy: a breach is floored and says so; a dip that stays above it is not.
    expect(freightUsdT({ ...gulf, bunkerBeta: 0.5 }, 76, -30)).toEqual({ value: 76, modeled: true, note: 'FREIGHT_GULF_JAPAN 76 × 1.1 + 4 + 0.5 × bunker Δ -30 · floored at the proxy' })
    const dip = freightUsdT({ ...gulf, bunkerBeta: 0.05 }, 76, -30)
    expect(dip.value).toBeCloseTo(86.1, 9)
    expect(dip.note).toBe('FREIGHT_GULF_JAPAN 76 × 1.1 + 4 + 0.05 × bunker Δ -30')
    const santos: FreightRoute = { ...gulf, id: 'brazil_santos', origin: 'BR', proxySeries: null, distanceFactor: 1, parcelPremiumUsdT: 0, fixedUsdT: 60, lowUsdT: 55, highUsdT: 65 }
    expect(freightUsdT(santos, null)).toEqual({ value: 60, modeled: true, note: 'fixed estimate' })
    expect(freightUsdT(gulf, null)).toEqual({ value: null, modeled: false, note: 'no freight proxy' })
    expect(freightUsdT({ ...gulf, fixedUsdT: 85 }, null).value).toBe(85)
    // A non-positive proxy value is no quote: the fixed estimate when the route has one, else nothing.
    expect(freightUsdT(gulf, 0)).toEqual({ value: null, modeled: false, note: 'no freight proxy' })
    expect(freightUsdT(gulf, -5)).toEqual({ value: null, modeled: false, note: 'no freight proxy' })
    expect(freightUsdT({ ...gulf, fixedUsdT: 85 }, 0)).toEqual({ value: 85, modeled: true, note: 'fixed estimate' })
    expect(() => freightUsdT(gulf, NaN)).toThrow(/proxyValue/)
  })

  it('(10) tariffFor: null outside every window, the lowest applicable rate, ties to MFN', () => {
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2023-01-01' })).toBeNull()
    expect(query({ commodity: 'feed_wheat', origin: 'US', quotaBucket: 'na', date: '2029-06-01' })).toBeNull()
    expect(query({ commodity: 'ethanol', origin: 'US', quotaBucket: 'na', date: '2027-01-15' })).toBeNull()
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'na', date: '2027-01-15' })).toBeNull()
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2028-12-31' })?.ratePct).toBe(5)
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-01-01' })?.ratePct).toBe(35)
    expect(query({ commodity: 'malt', origin: 'TH', quotaBucket: 'na', date: '2027-01-15' })).toMatchObject({ regime: 'ATIGA', ratePct: 0 })
    expect(query({ commodity: 'malt', origin: 'EU', quotaBucket: 'na', date: '2027-01-15' })).toMatchObject({ regime: 'MFN', ratePct: 1 })
    expect(query({ commodity: 'corn', origin: 'AU', quotaBucket: 'in', date: '2027-01-15' })).toMatchObject({ regime: 'MFN', ratePct: 5 })
    expect(query({ commodity: 'soymeal', origin: 'AU', quotaBucket: 'na', date: '2027-01-15' })).toMatchObject({ regime: 'MFN', ratePct: 0 })
    expect(query({ commodity: 'sugar', origin: 'TH', quotaBucket: 'out', date: '2027-01-15' })).toMatchObject({ regime: 'ATIGA', ratePct: 5 })
    expect(query({ commodity: 'sugar', origin: 'BR', quotaBucket: 'out', date: '2027-01-15' })).toMatchObject({ regime: 'MFN', ratePct: 65 })
    expect(query({ commodity: 'molasses', origin: 'ID', quotaBucket: 'na', date: '2027-01-15' })).toMatchObject({ regime: 'MFN', ratePct: 5, confidence: 'low' })
    expect(tariffFor([{ ...TARIFFS[0], ratePct: NaN }], { commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2027-01-15' })).toBeNull()
    // A month resolves on its first day, so the boundary month of the reversion is read right; any other shape is a bug.
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2028-12' })).toMatchObject({ id: 'corn-mfn-in', ratePct: 5 })
    expect(query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-01' })).toMatchObject({ id: 'corn-mfn-in-2029', ratePct: 35 })
    expect(() => query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-01-01T00:00:00Z' })).toThrow(/YYYY-MM-DD or YYYY-MM/)
    expect(() => query({ commodity: 'corn', origin: 'US', quotaBucket: 'in', date: 'tomorrow' })).toThrow(/YYYY-MM-DD or YYYY-MM/)
    // Australian corn: MFN until the reversion, AANZFTA (28 / 40) after it; the origin is read case-insensitively.
    expect(query({ commodity: 'corn', origin: 'AU', quotaBucket: 'in', date: '2030-01-01' })).toMatchObject({ id: 'corn-aanzfta-in', regime: 'AANZFTA', ratePct: 28 })
    expect(query({ commodity: 'corn', origin: 'au', quotaBucket: 'out', date: '2030-01-01' })).toMatchObject({ id: 'corn-aanzfta-out', regime: 'AANZFTA', ratePct: 40 })
    expect(query({ commodity: 'malt', origin: 'th', quotaBucket: 'na', date: '2027-01-15' })).toMatchObject({ regime: 'ATIGA', ratePct: 0 })
    // An 'na' query never matches a quota row: the quota lines need a bucket (the hub makes their contracts state it).
    expect(query({ commodity: 'sugar', origin: 'BR', quotaBucket: 'na', date: '2027-01-15' })).toBeNull()
    expect(QUOTA_LINES).toEqual([...new Set(TARIFFS.filter((r) => r.quotaBucket !== 'na').map((r) => r.commodity))])
    expect(regimesForOrigin('AU')).toEqual(['AANZFTA', 'MFN'])
    expect(regimesForOrigin('NZ')).toEqual(['AANZFTA', 'MFN'])
    expect(regimesForOrigin('VN')).toEqual(['ATIGA', 'MFN'])
    expect(regimesForOrigin('US')).toEqual(['MFN'])
    expect(regimesForOrigin('EU')).toEqual(['MFN'])
    expect(regimesForOrigin('au')).toEqual(['AANZFTA', 'MFN'])
    expect(regimesForOrigin('nz')).toEqual(['AANZFTA', 'MFN'])
    expect(regimesForOrigin('vn')).toEqual(['ATIGA', 'MFN'])
    expect(ASEAN).toHaveLength(10)
    expect(ASEAN).toContain('PH')
    expect(ASEAN).toContain('MM')
  })

  it('(11) domestic corn: farmgate price with a negative quality discount, VAT exempt, no freight or duty', () => {
    const r = run(input({ route: 'domestic', price: null, freightUsdT: null, tariff: null, domestic: { millsitePhpT: 18_500, premiumPhpT: -800, inlandPhpT: 350, vatExempt: true } }))
    expect(r.steps.map((s) => [s.key, s.phpT])).toEqual([
      ['millsite', 18_500],
      ['premium', -800],
      ['vat', 0],
      ['inland', 350],
    ])
    expect(r.ddpMillPhpT).toBeCloseTo(18_050, 9)
    expect(r.effectiveCostPhpT).toBeCloseTo(18_050, 9)
    expect(step(r, 'millsite').label).toBe('Farmgate price')
    expect(step(r, 'premium').label).toBe('Quality premium / discount')
    expect(step(r, 'vat').label).toBe('VAT 12% (exempt)')
    expect(r.missing).toEqual([])
    expect(r.tariffApplied).toBeNull()
    expect(r.dutyPhpT).toBe(0)
    expect(r.fobUsdT).toBeNull()
    const m = run(input({ route: 'domestic', domestic: null }))
    expect(m.missing).toEqual(['domestic'])
    expect(m.ddpMillPhpT).toBe(0)
    expect(m.modeled).toBe(true)
    expect(step(m, 'millsite')).toMatchObject({ phpT: 0, note: 'missing' })
  })

  it('reports a missing price, freight or tariff; an incomplete price chain zeroes the ad-valorem legs and leaves a legs-only figure', () => {
    const noPrice = run(input({ price: null }))
    expect(noPrice.missing).toEqual(['price'])
    expect(noPrice.fobUsdT).toBeNull()
    expect(noPrice.cifUsdT).toBeNull()
    expect(noPrice.dutiablePhpT).toBeNull()
    expect(step(noPrice, 'contract_price')).toMatchObject({ phpT: 0, label: 'Contract price (missing)', note: 'missing' })
    expect(step(noPrice, 'freight').phpT).toBeCloseTo(86 * 63.143, 6)
    // No customs value: insurance, duty, shrink and finance are 0 and say why (the duty keeps its rate in the label);
    // the exempt VAT is a structural 0 and keeps its own (absent) note; the total is the freight leg plus the fixed charges.
    for (const k of ['insurance', 'duty', 'shrink', 'finance'] as const) expect(step(noPrice, k)).toMatchObject({ phpT: 0, note: 'base incomplete (missing price)' })
    expect(step(noPrice, 'duty').label).toBe('Duty 5% MFN in-quota')
    expect(step(noPrice, 'vat')).toMatchObject({ phpT: 0, label: 'Import VAT 12% (exempt)', note: null })
    expect(noPrice.dutyPhpT).toBe(0)
    expect(noPrice.vatPhpT).toBe(0)
    expect(noPrice.ddpMillPhpT).toBeCloseTo(86 * 63.143 + CORN_FIXED_PHP, 6)
    expect(noPrice.modeled).toBe(true)
    // A VAT-able line without freight: the VAT note is the base note, not the line's own, and nothing is credited.
    const noFreight = run(input({ freightUsdT: null, vat: { exempt: false, creditable: true, note: 'RMC 55-2014' } }))
    expect(noFreight.missing).toEqual(['freight'])
    expect(noFreight.fobUsdT).toBeCloseTo(CORN_FOB, 9)
    expect(noFreight.cifUsdT).toBeNull()
    expect(step(noFreight, 'freight')).toMatchObject({ phpT: 0, note: 'missing' })
    expect(step(noFreight, 'vat')).toMatchObject({ phpT: 0, label: 'Import VAT 12% (creditable)', note: 'base incomplete (missing freight)' })
    expect(noFreight.vatPhpT).toBe(0)
    expect(noFreight.effectiveCostPhpT).toBe(noFreight.ddpMillPhpT)
    expect(noFreight.ddpMillPhpT).toBeCloseTo(CORN_FOB * 63.143 + CORN_FIXED_PHP, 6)
    // A complete chain without a tariff row is still a full waterfall at 0 % duty.
    const noTariff = run(input({ tariff: null }))
    expect(noTariff.missing).toEqual(['tariff'])
    expect(noTariff.dutyPhpT).toBe(0)
    expect(noTariff.tariffApplied).toBeNull()
    expect(step(noTariff, 'duty')).toMatchObject({ label: 'Duty', phpT: 0, note: 'no tariff row (missing)' })
    expect(step(noTariff, 'insurance').phpT).toBeCloseTo((CORN_FOB + 86) * 0.001 * 63.143, 6)
    expect(noTariff.ddpMillPhpT).toBeCloseTo(cornDdp((CORN_FOB + 86) * 1.001 * 63.143, 0), 6)
    // The base note names the base gaps only; a missing tariff row keeps its own reason.
    const everything = run(input({ price: null, freightUsdT: null, tariff: null, handlingPhpT: null }))
    expect(everything.missing).toEqual(['price', 'freight', 'tariff', 'handling'])
    expect(step(everything, 'insurance')).toMatchObject({ phpT: 0, note: 'base incomplete (missing price, freight)' })
    expect(step(everything, 'duty')).toMatchObject({ label: 'Duty', phpT: 0, note: 'no tariff row (missing)' })
    expect(everything.ddpMillPhpT).toBeCloseTo(CORN_FIXED_PHP - 40, 6)
    // A CIF price in AUD without the cross: the insurance keeps its structural note, the other legs carry the base note.
    const cifAud = run(input({ price: { basis: 'cif', value: 480, currency: 'AUD' }, fx: USD }))
    expect(cifAud.missing).toEqual(['fx:AUD'])
    expect(step(cifAud, 'freight')).toMatchObject({ phpT: 0, note: 'included in the CIF price' })
    expect(step(cifAud, 'insurance')).toMatchObject({ phpT: 0, note: 'included in the CIF price' })
    expect(step(cifAud, 'duty')).toMatchObject({ phpT: 0, note: 'base incomplete (missing fx:AUD)' })
    expect(cifAud.ddpMillPhpT).toBeCloseTo(CORN_FIXED_PHP, 6)
    // A zero price is a value, not a sign error: the chain is complete.
    const free = run(input({ price: { basis: 'fob', value: 0, currency: 'USD' } }))
    expect(free.missing).toEqual([])
    expect(free.cifUsdT).toBeCloseTo(86 * 1.001, 9)
  })

  it('a CIF-priced contract needs neither freight nor insurance', () => {
    const r = run(input({ price: { basis: 'cif', value: 310, currency: 'USD' }, freightUsdT: 86 }))
    expect(r.missing).toEqual([])
    expect(r.fobUsdT).toBeNull()
    expect(r.cifUsdT).toBe(310)
    expect(r.dutiablePhpT).toBeCloseTo(310 * 63.143, 9)
    expect(step(r, 'contract_price')).toMatchObject({ label: 'Contract price (CIF)', note: '310 USD/t CIF' })
    expect(step(r, 'freight')).toMatchObject({ phpT: 0, note: 'included in the CIF price' })
    expect(step(r, 'insurance')).toMatchObject({ phpT: 0, note: 'included in the CIF price' })
    expect(r.ddpMillPhpT).toBeCloseTo(cornDdp(310 * 63.143, 0.05), 6)
  })

  it('throws on a bug rather than returning NaN: bad FX, non-finite inputs, negative amounts, an asset without a tonne factor', () => {
    expect(() => landedCost(input({ fx: { ...USD, usdPhp: 0 } }))).toThrow(/usdPhp must be positive/)
    expect(() => landedCost(input({ fx: { ...USD, usdPhp: NaN } }))).toThrow(/usdPhp must be a finite number/)
    expect(() => landedCost(input({ insurancePct: NaN }))).toThrow(/insurancePct/)
    expect(() => landedCost(input({ price: { basis: 'fob', value: NaN, currency: 'USD' } }))).toThrow(/price\.value/)
    expect(() => landedCost(input({ price: { basis: 'fob', value: 326, currency: 'AUD' }, fx: { ...AUD, toPhp: 0 } }))).toThrow(/toPhp must be positive/)
    expect(() => landedCost(input({ route: 'domestic', domestic: { millsitePhpT: Infinity, premiumPhpT: 0, inlandPhpT: 0, vatExempt: true } }))).toThrow(/millsitePhpT/)
    // A negative price, freight or millsite price is a sign error, not a data state (the freight is checked even when a CFR / CIF basis ignores it).
    expect(() => landedCost(input({ price: { basis: 'fob', value: -1000, currency: 'USD' } }))).toThrow(/price\.value must not be negative/)
    expect(() => landedCost(input({ freightUsdT: -10 }))).toThrow(/freightUsdT must not be negative/)
    expect(() => landedCost(input({ price: { basis: 'cif', value: 310, currency: 'USD' }, freightUsdT: -10 }))).toThrow(/freightUsdT must not be negative/)
    expect(() => landedCost(input({ route: 'domestic', domestic: { millsitePhpT: -100, premiumPhpT: 0, inlandPhpT: 0, vatExempt: true } }))).toThrow(/millsitePhpT must not be negative/)
    expect(() => landedCost(input({ tariff: { ...CORN_IN_2027, ratePct: NaN }, price: null }))).toThrow(/tariff\.ratePct/)
    expect(() => fobFromFutures('gold', 2400, 0)).toThrow(/no tonne factor/)
    expect(() => fobFromFutures('corn', NaN, 50)).toThrow(/priceNative/)
    expect(fobFromFutures('wheat', 550, 70)).toBeCloseTo(550 * 0.367437 + 70, 9)
    expect(fobFromFutures('soymeal', 300, 25)).toBeCloseTo(300 * 1.10231 + 25, 9)
  })

  it('(12) the sum check holds on every case, in both currencies, with keys in waterfall order', () => {
    expect(results.length).toBeGreaterThanOrEqual(20)
    for (const r of results) {
      expect(stepsSumCheck(r)).toBe(true)
      expect(Math.abs(r.steps.reduce((s, x) => s + x.usdT, 0) - r.ddpMillUsdT)).toBeLessThan(1e-6)
      for (const s of r.steps) expect(s.usdT).toBeCloseTo(s.phpT / r.fx.usdPhp, 9)
      const keys = r.steps.map((s) => s.key)
      // The import route follows the vocabulary order of WATERFALL_KEYS; the domestic build-up has its own four.
      if (r.route === 'import') expect(keys).toEqual(WATERFALL_KEYS.filter((k) => keys.includes(k)))
      else expect(keys).toEqual(['millsite', 'premium', 'vat', 'inland'])
      expect(new Set(keys).size).toBe(keys.length)
      for (const v of [r.ddpMillPhpT, r.ddpMillUsdT, r.effectiveCostPhpT, r.dutyPhpT, r.vatPhpT]) expect(Number.isFinite(v)).toBe(true)
      expect(r.effectiveCostPhpT).toBeLessThanOrEqual(r.ddpMillPhpT + 1e-9)
    }
    const r = results[0]
    expect(stepsSumCheck({ steps: r.steps, ddpMillPhpT: r.ddpMillPhpT + 1e-5 })).toBe(false)
    expect(waterfallTotal([{ phpT: 1 }, { phpT: 2.5 }, { phpT: -0.5 }])).toBe(3)
  })
})
