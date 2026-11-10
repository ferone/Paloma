import { beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { UNIVERSE } from '../../shared/universe.js'
import { landedCost, stepsSumCheck } from '../../shared/procurement/landedCost.js'
import { monthRange, type Contract, type LandedCostResult, type ProcCommodityId, type WaterfallKey } from '../../shared/procurement.js'
import { BUDGET_ORIGINS, DEFAULT_DOMESTIC_DISCOUNT_PHP_T, DEFAULT_ORIGINS, DEFAULT_REFINING_PREMIUM_PHP_T, PRICE_BASIS_OF_INCOTERM, budgetsFromStrip, complete, landedCostResponse, quoteLandedCost, resolveLandedInput } from './landedCost.js'
import { FX_SOURCE_LABEL } from './fx.js'
import { activeMonthsOf, deliverySettle, frontPrice, hrwSrwBasis, keStrip, newestObservationDate, priceSnapshot, settleFor, strip } from './prices.js'
import { ensureProcurement, latestBudgetVersion, listAudit, listBudgets, upsertContract, upsertPriceSnapshots } from './repo.js'

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143

const bar = (symbol: string, close: number, date = SNAP) => upsertContractBars([{ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'yahoo' }])
const yahoo = (symbol: string, close: number, date = SNAP) => upsertDailyBars([{ symbol, date, close, source: 'yahoo' }])
const macro = (seriesId: string, value: number, date: string, source: string) => upsertMacro([{ seriesId, date, value, source }])
const step = (r: LandedCostResult, key: WaterfallKey) => r.steps.find((s) => s.key === key)!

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

describe('corn from the US Gulf (the room reference)', () => {
  beforeEach(seedReference)

  it('prices ZCH27 + the modeled Gulf basis, freight 76 × 1.1 + 4, duty 5 % MFN in-quota (default bucket), VAT exempt, FX labelled; steps sum within 1e-6', () => {
    const res = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    const r = res.result!
    expect(r.route).toBe('import')
    expect(r.fobUsdT).toBeCloseTo(455.25 * UNIVERSE.corn.tonneFactor! + 50, 6)
    expect(r.fobUsdT).toBeCloseTo(229.22, 2)
    expect(step(r, 'contract_price').usdT).toBeCloseTo(229.22, 2)
    expect(step(r, 'contract_price').modeled).toBe(true)
    const freight = step(r, 'freight')
    expect(freight.usdT).toBeCloseTo(87.6, 6)
    expect(freight.modeled).toBe(true)
    expect(step(r, 'duty').label).toBe('Duty 5% MFN in-quota')
    expect(r.tariffApplied).toMatchObject({ ratePct: 5, regime: 'MFN', quotaBucket: 'in' })
    expect(step(r, 'vat').phpT).toBe(0)
    expect(step(r, 'vat').label).toContain('(exempt)')
    expect(step(r, 'fx').note).toContain('Yahoo PHP=X (indicative)')
    expect(r.fx).toMatchObject({ usdPhp: PHP, kind: 'spot', asOf: SNAP })
    expect(stepsSumCheck(r)).toBe(true)
    expect(r.missing).toEqual(['handling'])
    expect(r.modeled).toBe(true)
    expect(res.inputs!.vat).toMatchObject({ exempt: true, creditable: true })
    expect(res.provenance.modeled).toBe(true)
    expect(res.provenance.asOf).toBe('2026-10-01')
    expect(res.provenance.source).toContain('ZCH27 settle 455.25')
    expect(res.provenance.source).toContain('FRT_GULF_JAPAN 76 × 1.1 + 4')
    expect(res.provenance.source).toContain('Yahoo PHP=X (indicative)')
    expect(res.provenance.source).toContain('(default bucket)')
    expect(res.provenance.note).toContain('handling')
    expect(res.alternatives.map((a) => a.origin)).toEqual(['PH', 'BR', 'AR', 'MM', 'VN'])
    const br = res.alternatives.find((a) => a.origin === 'BR')!
    expect(br.ddpMillPhpT).toBeGreaterThan(0)
    expect(br.effectiveCostPhpT).toBe(br.ddpMillPhpT)
    expect(res.alternatives.find((a) => a.origin === 'MM')).toMatchObject({ ddpMillPhpT: null, missing: expect.arrayContaining(['basis']) })
    expect(res.alternatives.find((a) => a.origin === 'PH')).toMatchObject({ ddpMillPhpT: null, missing: expect.arrayContaining(['farmgate']) })
  })

  it('out-quota pays 15 %, a B-MEG query is VAT exempt but not creditable, and a 2029 delivery pays the reverted 35 % off a 2029 settle', () => {
    const out = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', quotaBucket: 'out', asOf: AS_OF }).result!
    expect(step(out, 'duty').label).toBe('Duty 15% MFN out-quota')
    expect(step(out, 'duty').phpT).toBeCloseTo(out.dutiablePhpT! * 0.15, 6)
    const bmeg = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', entityId: 'bmeg', asOf: AS_OF }).result!
    expect(bmeg.fx.usdPhp).toBe(PHP)
    expect(bmeg.effectiveCostPhpT).toBe(bmeg.ddpMillPhpT)
    expect(landedCostResponse({ commodity: 'corn', origin: 'US', month: '2029-03', asOf: AS_OF }).result).toBeNull()
    bar('ZCH29', 470)
    const reverted = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2029-03', asOf: AS_OF }).result!
    expect(step(reverted, 'duty').label).toBe('Duty 35% MFN in-quota')
    expect(reverted.fobUsdT).toBeCloseTo(470 * UNIVERSE.corn.tonneFactor! + 50, 6)
  })

  it('a delivery month without its own contract prices off its covering contract (the strip flags it nearest:), and the FX leg front is the one resolver', () => {
    const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-01', asOf: AS_OF })
    expect(r.input!.price!.value).toBeCloseTo(229.22, 2)
    expect(r.sources.join(' ')).toContain('ZC ZCH27 settle 455.25 ¢/bu (yahoo, 2026-11-06)')
    expect(r.notes.join(' ')).not.toContain('nearest later')
    expect(deliverySettle('ZC', '2027-01', AS_OF)).toEqual({ price: 455.25, source: 'yahoo', asOf: SNAP, month: '2027-03', symbol: 'ZCH27', covering: true })
    expect(frontPrice('USDPHP', AS_OF)).toEqual({ price: PHP, source: FX_SOURCE_LABEL.yahoo, asOf: SNAP })
    expect(strip('ZC', ['2027-01', '2027-03', '2028-12'], AS_OF)).toEqual([
      { month: '2027-01', settle: 455.25, source: 'nearest:ZCH27', asOf: SNAP },
      { month: '2027-03', settle: 455.25, source: 'yahoo', asOf: SNAP },
      { month: '2028-12', settle: null, source: null, asOf: null },
    ])
    expect(settleFor('ZC', '2027-03', '2026-11-05')).toBeNull()
    expect(() => settleFor('USDPHP', '2027-03', AS_OF)).toThrow(/FX leg/)
  })

  it('adds the route bunker beta × the VLSFO move since the proxy was observed, when both points are stored', () => {
    macro('BUNKER_VLSFO', 500, '2026-10-01', 'agtransport')
    macro('BUNKER_VLSFO', 540, SNAP, 'agtransport')
    const res = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    expect(step(res.result!, 'freight').usdT).toBeCloseTo(76 * 1.1 + 4 + 0.05 * 40, 6)
    expect(res.provenance.source).toContain('0.05 × bunker Δ 40')
  })

  it('quoteLandedCost applies a what-if override to the resolved input without persisting it; unknown keys, the line and the route are never overridden; a wrong shape is a ZodError', () => {
    const whatIf = quoteLandedCost({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { freightUsdT: 100, bogus: 1, route: 'domestic', commodity: 'malt' } })
    expect(step(whatIf.result!, 'freight').usdT).toBeCloseTo(100, 9)
    expect(whatIf.inputs!.freightUsdT).toBe(100)
    expect(whatIf.inputs).toMatchObject({ route: 'import', commodity: 'corn' })
    expect(whatIf.provenance.note).toContain('what-if: freightUsdT overridden (not persisted)')
    expect(step(landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF }).result!, 'freight').usdT).toBeCloseTo(87.6, 6)
    expect(() => quoteLandedCost({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { vat: null } })).toThrow(ZodError)
    expect(() => quoteLandedCost({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { price: 'cheap' } })).toThrow(ZodError)
    const empty = quoteLandedCost({ commodity: 'soymeal', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { freightUsdT: 100 } })
    expect(empty.result).toBeNull()
    expect(empty.provenance.note).toContain('what-if overrides ignored')
  })

  it('the price snapshot covers the as-of month plus the horizon with the front, the strip and the FX block', () => {
    yahoo('ZC=F', 441.5)
    const snap = priceSnapshot('corn', AS_OF)
    expect(snap.root).toBe('ZC')
    expect(snap.months).toHaveLength(25)
    expect(snap.months[0]).toEqual({ month: '2026-11', settle: 455.25, source: 'nearest:ZCH27', asOf: SNAP })
    expect(snap.months[4]).toMatchObject({ month: '2027-03', source: 'yahoo' })
    expect(snap.front).toEqual({ price: 441.5, asOf: SNAP, source: 'yahoo' })
    expect(snap.fx).toMatchObject({ usdPhp: PHP, audPhp: null, asOf: SNAP })
    expect(snap.note).toBeNull()
    expect(priceSnapshot('ethanol', AS_OF)).toMatchObject({ root: null, months: [], front: null, note: 'no reference price' })
    expect(priceSnapshot('sugar', AS_OF)).toMatchObject({ root: 'SB', note: expect.stringContaining('world reference only') })
    upsertDailyBars([{ symbol: 'PBARLUSDM', date: '2026-10-01', close: 182.4, source: 'fred' }])
    expect(priceSnapshot('malt', AS_OF)).toMatchObject({ root: null, months: [], front: { price: 182.4, asOf: '2026-10-01', source: expect.stringContaining('monthly cash series') } })
  })
})

describe('other lines and origins', () => {
  beforeEach(seedReference)

  it('Australian feed wheat prices off ZWH27 + the AU basis, ships on the fixed Kwinana estimate and pays 0 % under AANZFTA', () => {
    bar('ZWH27', 602.75)
    const res = landedCostResponse({ commodity: 'feed_wheat', origin: 'au', month: '2027-03', asOf: AS_OF })
    const r = res.result!
    expect(r.fobUsdT).toBeCloseTo(602.75 * UNIVERSE.wheat.tonneFactor! + 25, 6)
    expect(step(r, 'freight').usdT).toBeCloseTo(27, 9)
    expect(step(r, 'duty').label).toBe('Duty 0% AANZFTA')
    expect(r.tariffApplied!.regime).toBe('AANZFTA')
    expect(step(r, 'vat').label).toContain('(exempt)')
    expect(res.inputs!.vat.creditable).toBe(false)
    expect(res.provenance.source).toContain('australia_kwinana')
    expect(stepsSumCheck(r)).toBe(true)
    expect(res.alternatives).toEqual([{ origin: 'US', ddpMillPhpT: expect.any(Number), effectiveCostPhpT: expect.any(Number), missing: ['handling'] }])
  })

  it('when the covering contract has no settle the nearest later listed month stands in, named in the sources and the note', () => {
    bar('ZWK27', 610.5)
    expect(strip('ZW', ['2027-03'], AS_OF)).toEqual([{ month: '2027-03', settle: 610.5, source: 'nearest:ZWK27', asOf: SNAP }])
    expect(deliverySettle('ZW', '2027-03', AS_OF)).toMatchObject({ symbol: 'ZWK27', month: '2027-05', covering: false })
    const res = landedCostResponse({ commodity: 'feed_wheat', origin: 'AU', month: '2027-03', asOf: AS_OF })
    expect(res.result!.fobUsdT).toBeCloseTo(610.5 * UNIVERSE.wheat.tonneFactor! + 25, 6)
    expect(res.provenance.source).toContain('ZW ZWK27 settle 610.5 ¢/bu (yahoo, nearest later listed month after ZWH27, 2026-11-06)')
    expect(res.provenance.note).toContain('ZWH27 has no stored settle on or before 2026-11-08; 2027-03 is priced off ZWK27')
  })

  it('an AUD malt contract is missing fx:AUD until an AUD/PHP cross is stored, then crosses through pesos; freight is included in its CFR price', () => {
    upsertContract(maltContract())
    const before = landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF })
    const r0 = before.result!
    expect(r0.missing).toEqual(['fx:AUD', 'handling'])
    expect(r0.cifUsdT).toBeNull()
    expect(step(r0, 'fx_cross').note).toContain('no AUD/PHP quote (missing)')
    expect(before.provenance.note).toContain('AUDPHP=X')
    yahoo('AUDPHP=X', 41.2)
    const after = landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF })
    const r = after.result!
    expect(r.missing).toEqual(['handling'])
    expect(r.cifUsdT).not.toBeNull()
    expect(r.fx).toMatchObject({ currency: 'AUD', toPhp: 41.2, usdPhp: PHP })
    expect(step(r, 'contract_price').usdT).toBeCloseTo((620 * 41.2) / PHP, 6)
    expect(step(r, 'fx_cross').note).toContain('620 AUD/t × 41.2')
    expect(step(r, 'freight').phpT).toBe(0)
    expect(step(r, 'freight').note).toBe('included in the CFR price')
    expect(step(r, 'duty').label).toBe('Duty 0% AANZFTA')
    expect(step(r, 'vat').label).toContain('(creditable)')
    expect(r.effectiveCostPhpT).toBeCloseTo(r.ddpMillPhpT - r.vatPhpT, 6)
    expect(after.inputs!.price).toEqual({ basis: 'cfr', value: 620, currency: 'AUD' })
    expect(after.inputs!.freightUsdT).toBeNull()
    expect(after.provenance.source).toContain('contract C-MALT-1 620 AUD/t CFR (open)')
    expect(stepsSumCheck(r)).toBe(true)
  })

  it('malt without a contract is a legs-only figure with price missing; a USD contract prices as is', () => {
    const eu = landedCostResponse({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF })
    expect(resolveLandedInput({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF }).missing).toEqual(['price', 'handling'])
    expect(eu.inputs!.price).toBeNull()
    expect(eu.result!.missing).toEqual(['price', 'handling'])
    expect(eu.result!.cifUsdT).toBeNull()
    expect(step(eu.result!, 'freight').usdT).toBeCloseTo(55, 9)
    expect(eu.result!.ddpMillPhpT).toBeGreaterThan(0)
    expect(eu.provenance.note).toContain('no open or approved Barley malt contract from EU')
    upsertContract(maltContract({ id: 'C-MALT-2', origin: 'EU', currency: 'USD', fixedPrice: 480, incoterm: 'CIF', status: 'approved' }))
    const r = landedCostResponse({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF }).result!
    expect(step(r, 'contract_price').usdT).toBeCloseTo(480, 9)
    expect(step(r, 'insurance').note).toBe('included in the CIF price')
    expect(r.missing).toEqual(['handling'])
    expect(r.cifUsdT).toBeCloseTo(480, 9)
  })

  it('soybean meal without any ZM settle is the empty state naming data:yahoo; a dated snapshot fills it, labelled', () => {
    const empty = landedCostResponse({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF })
    expect(empty.result).toBeNull()
    expect(empty.inputs).toBeNull()
    expect(empty.provenance.note).toMatch(/No stored settlements for ZM — run npm run data:yahoo/)
    expect(empty.provenance.modeled).toBe(false)
    expect(empty.provenance.asOf).toBeNull()
    expect(empty.provenance.source).toContain('Yahoo PHP=X (indicative)')
    expect(resolveLandedInput({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF }).missing).toEqual(['prices'])
    expect(empty.alternatives).toEqual([{ origin: 'AR', ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['prices'] }])
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'ZMF27', price: 319.7, source: 'yahoo', tag: 'DEMO' }])
    const res = landedCostResponse({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF })
    expect(res.result!.fobUsdT).toBeCloseTo(319.7 * UNIVERSE.soymeal.tonneFactor! + 25, 6)
    expect(res.provenance.source).toContain('ZMF27 settle 319.7 $/st (snapshot:yahoo, 2026-11-06)')
    expect(step(res.result!, 'vat').note).toContain('RMC 55-2014')
  })

  it('domestic sugar builds up from the SRA millsite composite plus the modeled refining premium with 12 % VAT and no tariff', () => {
    macro('PH_SUGAR_MILLSITE_COMPOSITE', 51_981.6, '2026-11-02', 'sra')
    const res = landedCostResponse({ commodity: 'sugar', origin: 'PH', month: '2027-01', asOf: AS_OF })
    const r = res.result!
    expect(r.route).toBe('domestic')
    expect(r.steps.map((s) => s.key)).toEqual(['millsite', 'premium', 'vat', 'inland'])
    expect(step(r, 'millsite')).toMatchObject({ label: 'Millsite price', phpT: 51_981.6, modeled: false })
    expect(step(r, 'premium')).toMatchObject({ phpT: DEFAULT_REFINING_PREMIUM_PHP_T, modeled: true })
    expect(step(r, 'vat').phpT).toBeCloseTo(0.12 * (51_981.6 + 10_000), 6)
    expect(step(r, 'inland').phpT).toBe(400)
    expect(r.ddpMillPhpT).toBeCloseTo((51_981.6 + 10_000) * 1.12 + 400, 6)
    expect(r.effectiveCostPhpT).toBeCloseTo(r.ddpMillPhpT - r.vatPhpT, 6)
    expect(r.tariffApplied).toBeNull()
    expect(r.missing).toEqual([])
    expect(res.provenance.asOf).toBe('2026-11-02')
    expect(res.provenance.source).toContain('PH_SUGAR_MILLSITE_COMPOSITE')
    expect(res.alternatives).toEqual([{ origin: 'TH', ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['prices'] }])
    expect(resolveLandedInput({ commodity: 'molasses', origin: 'PH', month: '2027-01', asOf: AS_OF })).toMatchObject({ missing: ['millsite'], notes: [expect.stringContaining('no domestic price series')] })
  })

  it('domestic corn is the PSA farmgate (PHP/kg × 1000) less the modeled drying / aflatoxin discount, VAT exempt, trucked to the mill', () => {
    expect(resolveLandedInput({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF }).missing).toEqual(['farmgate'])
    macro('PH_CORN_FARMGATE_YELLOW', 18.5, '2026-10-01', 'psa')
    const res = landedCostResponse({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF })
    const r = res.result!
    expect(r.route).toBe('domestic')
    expect(step(r, 'millsite')).toMatchObject({ label: 'Farmgate price', phpT: 18_500 })
    expect(step(r, 'premium')).toMatchObject({ phpT: DEFAULT_DOMESTIC_DISCOUNT_PHP_T, modeled: true })
    expect(step(r, 'vat').phpT).toBe(0)
    expect(step(r, 'inland').phpT).toBe(350)
    expect(r.ddpMillPhpT).toBeCloseTo(18_500 - 800 + 350, 9)
    expect(r.missing).toEqual([])
    expect(res.provenance.source).toContain('drying / aflatoxin discount')
    expect(res.provenance.source).toContain('PH_CORN_FARMGATE_YELLOW')
    expect(res.alternatives.find((a) => a.origin === 'US')!.ddpMillPhpT).toBeGreaterThan(0)
  })

  it('ethanol is the explicit empty state and a line without a domestic route says so', () => {
    const res = landedCostResponse({ commodity: 'ethanol', origin: 'PH', month: '2027-01', asOf: AS_OF })
    expect(res.result).toBeNull()
    expect(res.alternatives).toEqual([])
    expect(res.provenance.note).toContain('no free reference price')
    expect(resolveLandedInput({ commodity: 'ethanol', origin: 'US', month: '2027-01', asOf: AS_OF }).missing).toEqual(['reference_price'])
    expect(resolveLandedInput({ commodity: 'feed_wheat', origin: 'PH', month: '2027-01', asOf: AS_OF })).toMatchObject({ input: null, missing: ['route'] })
    expect(DEFAULT_ORIGINS.ethanol).toEqual([])
    expect(BUDGET_ORIGINS.ethanol).toBeNull()
  })

  it('without any USD/PHP rate the input is null and the note names the fix; a datetime as-of is read as its date', () => {
    useTestDb()
    ensureProcurement()
    bar('ZCH27', 455.25)
    const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: `${AS_OF}T09:00:00Z` })
    expect(r.input).toBeNull()
    expect(r.missing).toEqual(['fx'])
    expect(r.notes[0]).toContain('npm run data:yahoo')
  })
})

describe('the KE strip and the HRW–SRW basis', () => {
  it('reads KE months from the Yahoo .CBT rows in prices_daily, else the dated snapshot; the basis is KE front − ZW front', () => {
    expect(keStrip(['2027-03'], AS_OF)).toEqual([{ month: '2027-03', settle: null, source: null, asOf: null }])
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'KEH27', price: 640, source: 'yahoo' }])
    expect(keStrip(['2027-03'], AS_OF)[0]).toMatchObject({ settle: 640, source: 'snapshot:yahoo' })
    yahoo('KEH27.CBT', 639.75)
    expect(keStrip(['2027-01', '2027-03'], AS_OF)).toEqual([
      { month: '2027-01', settle: 639.75, source: 'nearest:KEH27', asOf: SNAP },
      { month: '2027-03', settle: 639.75, source: 'yahoo', asOf: SNAP },
    ])
    expect(hrwSrwBasis(AS_OF)).toBeNull()
    yahoo('KE=F', 639.75)
    yahoo('ZW=F', 602.75, '2026-11-05')
    const b = hrwSrwBasis(AS_OF)!
    expect(b.cPerBu).toBeCloseTo(37, 9)
    expect(b.usdT).toBeCloseTo(37 * UNIVERSE.wheat.tonneFactor!, 9)
    expect(b.asOf).toBe('2026-11-05')
    expect(b.source).toBe('KE=F yahoo 2026-11-06 − ZW=F yahoo 2026-11-05')
  })

  it('reads the active months off the hub spec (KE declares the CBOT wheat cycle) and refuses the FX leg', () => {
    expect(activeMonthsOf('KE')).toEqual([3, 5, 7, 9, 12])
    expect(activeMonthsOf('SB')).toEqual([3, 5, 7, 10])
    expect(activeMonthsOf('ZM')).toEqual(UNIVERSE.soymeal.futures[0].activeMonths)
    expect(() => activeMonthsOf('USDPHP')).toThrow(/FX leg/)
  })

  it('newestObservationDate: the newest contract-month date on or before the as-of across bars, the KE Yahoo rows and the snapshots, never a continuous front', () => {
    expect(newestObservationDate('ZC', AS_OF)).toBeNull()
    yahoo('ZC=F', 441.5, AS_OF)
    upsertDailyBars([{ symbol: 'ZC.c.0', date: AS_OF, close: 441.5, source: 'databento' }])
    expect(newestObservationDate('ZC', AS_OF)).toBeNull() // the fronts are other series
    bar('ZCH27', 455.25, '2026-10-20')
    expect(newestObservationDate('ZC', AS_OF)).toBe('2026-10-20')
    bar('ZCZ26', 440, '2026-11-05') // any month of the root counts, not only the as-of month's strip
    expect(newestObservationDate('ZC', AS_OF)).toBe('2026-11-05')
    bar('ZCH27', 456, '2026-11-09') // after the as-of: unseen
    expect(newestObservationDate('ZC', AS_OF)).toBe('2026-11-05')
    expect(newestObservationDate('ZC', '2026-11-09')).toBe('2026-11-09')
    upsertPriceSnapshots([{ asOf: '2026-11-07', symbol: 'ZCK27', price: 450, source: 'demo' }])
    expect(newestObservationDate('ZC', AS_OF)).toBe('2026-11-07')
    expect(newestObservationDate('ZW', AS_OF)).toBeNull() // another root's symbols never match
    yahoo('KEH27.CBT', 639.75)
    expect(newestObservationDate('KE', AS_OF)).toBe(SNAP)
    expect(newestObservationDate('KE', '2026-11-05')).toBeNull()
    expect(() => newestObservationDate('USDPHP', AS_OF)).toThrow(/FX leg/)
    expect(() => newestObservationDate('ZC', 'soon')).toThrow(/ISO date/)
  })
})

describe('cross-unit exports: priceAsOf, complete, a caller price', () => {
  beforeEach(seedReference)

  it('priceAsOf is the date the settle or the domestic point was observed, null for a contract price; complete() is the price-chain rule', () => {
    const corn = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    expect(corn.priceAsOf).toBe(SNAP)
    expect(complete(landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF }).result!)).toBe(true)
    macro('PH_SUGAR_MILLSITE_COMPOSITE', 51_981.6, '2026-11-02', 'sra')
    const sugar = resolveLandedInput({ commodity: 'sugar', origin: 'PH', month: '2027-01', asOf: AS_OF })
    expect(sugar.priceAsOf).toBe('2026-11-02')
    expect(resolveLandedInput({ commodity: 'molasses', origin: 'PH', month: '2027-01', asOf: AS_OF }).priceAsOf).toBeNull()
    upsertContract(maltContract({ id: 'C-MALT-USD', origin: 'EU', currency: 'USD', fixedPrice: 480, incoterm: 'CIF' }))
    const malt = resolveLandedInput({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF })
    expect(malt.priceSource).toContain('contract C-MALT-USD')
    expect(malt.priceAsOf).toBeNull()
    expect(complete(landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF }).result!)).toBe(false) // no AU contract: legs only
    expect(resolveLandedInput({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF })).toMatchObject({ input: null, priceSource: null, priceAsOf: null })
    expect(PRICE_BASIS_OF_INCOTERM).toEqual({ FOB: 'fob', CFR: 'cfr', CIF: 'cif', DAP: 'cif', EXW: 'fob' })
  })

  it('a query with its own price skips the strip (no settle needed), prices the legs, is not an observation, and leaves the alternatives and the domestic route alone', () => {
    const price = { basis: 'cfr' as const, value: 320, currency: 'USD' as const }
    const r = resolveLandedInput({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF, price })
    expect(r.input).toMatchObject({ route: 'import', price, freightUsdT: null })
    expect(r.missing).not.toContain('prices')
    expect(r.priceSource).toBe("given price 320 USD/t CFR (the query's own, not an observation)")
    expect(r.priceAsOf).toBeNull()
    expect(r.input!.modeledKeys).not.toContain('contract_price')
    const res = landedCostResponse({ commodity: 'soymeal', origin: 'US', month: '2027-01', asOf: AS_OF, price })
    expect(complete(res.result!)).toBe(true)
    expect(res.result!.cifUsdT).toBeCloseTo(320 * (1 + res.inputs!.insurancePct), 9)
    expect(step(res.result!, 'freight').note).toBe('included in the CFR price')
    expect(res.provenance.source).toContain('given price 320 USD/t CFR')
    expect(res.alternatives).toEqual([{ origin: 'AR', ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['prices'] }]) // the price belongs to the quoted origin alone
    // An AUD price crosses through the AUD leg like a contract's.
    const aud = resolveLandedInput({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF, price: { basis: 'cfr', value: 620, currency: 'AUD' } })
    expect(aud.missing).toEqual(['fx:AUD', 'handling'])
    yahoo('AUDPHP=X', 41.2)
    const crossed = resolveLandedInput({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF, price: { basis: 'cfr', value: 620, currency: 'AUD' } })
    expect(crossed.input!.fx).toMatchObject({ currency: 'AUD', toPhp: 41.2 })
    expect(step(landedCost(crossed.input!), 'contract_price').usdT).toBeCloseTo((620 * 41.2) / PHP, 6)
    // The domestic route prices its own leg: the given price is ignored and the note says so.
    macro('PH_CORN_FARMGATE_YELLOW', 17.5, '2026-10-01', 'psa')
    const ph = resolveLandedInput({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF, price })
    expect(ph.input).toMatchObject({ route: 'domestic', price: null })
    expect(ph.input!.domestic).toMatchObject({ millsitePhpT: 17_500 })
    expect(ph.notes).toContainEqual(expect.stringContaining('the given price (320 USD/t CFR) is ignored on the domestic route'))
  })

  it("budgetsFromStrip names the gaps' own notes in a skip reason, never the stand-in remark recorded first", () => {
    yahoo('PHP=X', 62.9, '2026-11-05')
    const out = budgetsFromStrip(2027, { setBy: 'admin', asOf: '2026-11-05', commodities: ['soymeal'] })
    expect(out.rows).toEqual([])
    expect(out.skipped).toHaveLength(1)
    expect(out.skipped[0].reason).toBe('US 2027-01: missing prices — No stored settlements for ZM — run npm run data:yahoo or the CommodityFutures import first')
    expect(out.skipped[0].reason).not.toContain('stands in')
  })
})

describe('budgets from the strip', () => {
  beforeEach(() => {
    seedReference()
    bar('ZCK27', 450)
    bar('ZCN27', 457.75)
    bar('ZCU27', 454.5)
    bar('ZCZ27', 462)
  })

  it('writes 12 corn rows at version 1 with the per-month forward FX, skips soybean meal with its reason, audits; a re-run is version 2, never a duplicate', () => {
    const v1 = budgetsFromStrip(2027, { setBy: 'admin', asOf: AS_OF, commodities: ['corn', 'soymeal', 'ethanol'] })
    expect(v1.rows).toHaveLength(12)
    expect(v1.rows.every((r) => r.commodity === 'corn' && r.version === 1 && r.fiscalYear === 2027 && r.tag === 'live')).toBe(true)
    const jan = v1.rows.find((r) => r.month === '2027-01')!
    expect(jan.fxAssumption).toBeCloseTo(63.26, 2)
    expect(jan.components!.fx.kind).toBe('forward')
    expect(jan.budgetUsdT).toBeCloseTo(jan.components!.ddpMillUsdT, 9)
    expect(jan.budgetPhpT).toBeCloseTo(jan.components!.effectiveCostPhpT, 9)
    expect(jan.components!.tariffApplied).toMatchObject({ ratePct: 5, quotaBucket: 'in' })
    expect(jan.components!.cifUsdT).not.toBeNull()
    expect(v1.rows.find((r) => r.month === '2027-12')!.fxAssumption).toBeCloseTo(64.111 + (65.031 - 64.111) / 12, 6)
    expect(v1.skipped).toEqual([
      { commodity: 'soymeal', months: monthRange('2027-01', 12), reason: expect.stringMatching(/US 2027-01: missing prices — No stored settlements for ZM/) },
      { commodity: 'ethanol', months: monthRange('2027-01', 12), reason: expect.stringContaining('no reference price') },
    ])
    expect(listBudgets({ fiscalYear: 2027 })).toHaveLength(12)
    const audit = listAudit({ entity: 'budget' })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ entityId: '2027:v1', action: 'create', actorPersona: 'admin', after: { version: 1, rows: 12, commodities: ['corn'] } })

    const v2 = budgetsFromStrip(2027, { setBy: 'desk', asOf: AS_OF, commodities: ['corn'], fxAssumption: 63.65 })
    expect(v2.rows).toHaveLength(12)
    expect(v2.rows.every((r) => r.version === 2 && r.fxAssumption === 63.65 && r.setBy === 'desk')).toBe(true)
    const jan2 = v2.rows.find((r) => r.month === '2027-01')!
    expect(jan2.components!.fx).toMatchObject({ kind: 'budget', usdPhp: 63.65 })
    expect(jan2.budgetUsdT).toBeCloseTo(jan2.components!.ddpMillUsdT, 9)
    expect(jan2.budgetUsdT).not.toBeCloseTo(jan.budgetUsdT, 6)
    expect(jan2.budgetPhpT).toBeCloseTo(jan2.budgetUsdT * 63.65, 6)
    // The USD legs rescale with the rate; the peso legs (wharfage, brokerage, demurrage, inland) do not.
    const pesoLegs = jan.components!.steps.filter((s) => ['wharfage', 'brokerage', 'demurrage', 'inland'].includes(s.key)).reduce((sum, s) => sum + s.phpT, 0)
    expect(jan2.budgetPhpT).toBeCloseTo((jan.budgetPhpT - pesoLegs) * (63.65 / jan.fxAssumption) + pesoLegs, 6)
    expect(latestBudgetVersion(2027)).toBe(2)
    expect(listBudgets({ fiscalYear: 2027 })).toHaveLength(24)
    expect(listBudgets({ fiscalYear: 2027, version: 1 })).toHaveLength(12)
    expect(listAudit({ entity: 'budget' })[0]).toMatchObject({ entityId: '2027:v2', actorPersona: 'desk' })
  })

  it('writes nothing and uses no version when every line is skipped', () => {
    const out = budgetsFromStrip(2027, { setBy: 'admin', asOf: AS_OF, commodities: ['soymeal'] })
    expect(out.rows).toEqual([])
    expect(out.skipped).toHaveLength(1)
    expect(latestBudgetVersion(2027)).toBe(0)
    expect(listAudit({ entity: 'budget' })).toEqual([])
  })

  it('fix 6: months before the as-of month are never built (reported, not backdated) and the audit names what each built month was priced off', () => {
    const out = budgetsFromStrip(2026, { setBy: 'admin', asOf: AS_OF, commodities: ['corn'] })
    expect(out.rows.map((r) => r.month)).toEqual(['2026-11', '2026-12'])
    expect(out.rows.every((r) => r.version === 1 && r.fiscalYear === 2026)).toBe(true)
    expect(out.skipped).toEqual([{ commodity: 'corn', months: monthRange('2026-01', 10), reason: 'before the as-of month 2026-11: a budget is never backdated' }])
    expect(listBudgets({ fiscalYear: 2026 })).toHaveLength(2)
    const audit = listAudit({ entity: 'budget' })[0]
    expect(audit).toMatchObject({ entityId: '2026:v1', after: { version: 1, rows: 2, commodities: ['corn'], skipped: out.skipped } })
    expect((audit.after as { priced: Record<string, Record<string, string>> }).priced.corn['2026-11']).toBe('ZC ZCH27 settle 455.25 ¢/bu (yahoo, nearest later listed month after ZCZ26, 2026-11-06)')
    const past = budgetsFromStrip(2025, { setBy: 'admin', asOf: AS_OF, commodities: ['corn'] })
    expect(past.rows).toEqual([])
    expect(past.skipped).toEqual([{ commodity: 'corn', months: monthRange('2025-01', 12), reason: expect.stringContaining('never backdated') }])
    expect(latestBudgetVersion(2025)).toBe(0)
    expect(listAudit({ entity: 'budget' })).toHaveLength(1)
  })
})

describe('adversarial review fixes', () => {
  beforeEach(seedReference)

  it('fix 1: a quota bucket of na on a quota line is read as in, so the MFN in-quota duty is never silently dropped; other lines ignore the bucket', () => {
    const res = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', quotaBucket: 'na', asOf: AS_OF })
    const r = res.result!
    expect(step(r, 'duty').label).toBe('Duty 5% MFN in-quota')
    expect(step(r, 'duty').phpT).toBeCloseTo(r.dutiablePhpT! * 0.05, 6)
    expect(r.missing).toEqual(['handling'])
    expect(res.provenance.source).toContain('in-quota (na read as in)')
    expect(res.provenance.note).toContain("quota bucket 'na' is not a bucket of imported yellow corn: priced in-quota")
    expect(res.alternatives.find((a) => a.origin === 'BR')!.ddpMillPhpT).toBe(landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF }).alternatives.find((a) => a.origin === 'BR')!.ddpMillPhpT)
    // Vietnam: the unverified ATIGA row ties with MFN in-quota and MFN wins, exactly as on the default path.
    expect(resolveLandedInput({ commodity: 'corn', origin: 'VN', month: '2027-03', quotaBucket: 'na', asOf: AS_OF }).input!.tariff).toMatchObject({ ratePct: 5, regime: 'MFN', quotaBucket: 'in' })
    bar('ZWH27', 602.75)
    const wheat = landedCostResponse({ commodity: 'feed_wheat', origin: 'US', month: '2027-03', quotaBucket: 'out', asOf: AS_OF })
    expect(wheat.result!.tariffApplied).toMatchObject({ ratePct: 7, quotaBucket: 'na' })
    expect(wheat.provenance.note ?? '').not.toContain('quota bucket')
  })

  it('fix 2: a stored farmgate or millsite point that is not positive is no quote — reported, never priced — and the import quotes still answer', () => {
    macro('PH_CORN_FARMGATE_YELLOW', 0, '2026-10-01', 'psa')
    const zero = resolveLandedInput({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF })
    expect(zero.missing).toEqual(['farmgate'])
    expect(zero.notes).toEqual([expect.stringContaining('PSA farmgate point 0 on 2026-10-01 (PH_CORN_FARMGATE_YELLOW) is not a price: a non-positive point is no quote')])
    const res = landedCostResponse({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF })
    expect(res.result!.missing).toEqual(['domestic'])
    expect(res.provenance.note).toContain('no quote')
    macro('PH_CORN_FARMGATE_YELLOW', -1, '2026-10-02', 'psa')
    expect(resolveLandedInput({ commodity: 'corn', origin: 'PH', month: '2027-01', asOf: AS_OF }).missing).toEqual(['farmgate'])
    const us = landedCostResponse({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    expect(us.result!.ddpMillPhpT).toBeGreaterThan(0)
    expect(us.alternatives.find((a) => a.origin === 'PH')).toEqual({ origin: 'PH', ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['farmgate', 'domestic'] })
    macro('PH_SUGAR_MILLSITE_COMPOSITE', 0, '2026-11-02', 'sra')
    expect(resolveLandedInput({ commodity: 'sugar', origin: 'PH', month: '2027-01', asOf: AS_OF }).missing).toEqual(['millsite'])
    expect(landedCostResponse({ commodity: 'sugar', origin: 'PH', month: '2027-01', asOf: AS_OF }).result!.missing).toEqual(['domestic'])
  })

  it('fix 2b: an alternative origin whose stored row makes the formula throw degrades to missing [error] with the message in the note; quoting that origin itself still throws', () => {
    upsertContract(maltContract({ id: 'C-BAD', origin: 'EU', currency: 'USD', fixedPrice: -480 }))
    const res = landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF })
    expect(res.result).not.toBeNull()
    expect(res.alternatives).toEqual([{ origin: 'EU', ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['error'] }])
    expect(res.provenance.note).toContain('alternative EU not priced: price.value must not be negative (got -480)')
    expect(() => landedCostResponse({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF })).toThrow(/price.value must not be negative/)
  })

  it('fix 3: a contract with a locked FX rate is priced at the lock (kind locked, PHP per unit of its currency) without any AUD cross; a USD lock converts the whole waterfall', () => {
    upsertContract(maltContract({ id: 'C-LOCK', fxRateLocked: 40 }))
    const res = landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF })
    const r = res.result!
    expect(r.fx).toEqual({ currency: 'AUD', toPhp: 40, usdPhp: PHP, kind: 'locked', asOf: SNAP, source: `AUD/PHP 40 locked on contract C-LOCK · USD leg ${FX_SOURCE_LABEL.yahoo}` })
    expect(r.missing).toEqual(['handling'])
    expect(r.cifUsdT).not.toBeNull()
    expect(step(r, 'contract_price').phpT).toBeCloseTo(620 * 40, 6)
    expect(step(r, 'fx_cross').note).toContain('620 AUD/t × 40 PHP/AUD')
    expect(step(r, 'fx').note).toContain('locked on contract C-LOCK')
    expect(res.inputs!.fx.kind).toBe('locked')
    expect(res.provenance.source).toContain('FX 63.143 PHP/USD locked (AUD/PHP 40 locked on contract C-LOCK')
    expect(res.provenance.source).not.toContain('AUDPHP=X')
    expect(res.provenance.note).not.toContain('AUD/PHP cross')
    expect(stepsSumCheck(r)).toBe(true)
    yahoo('AUDPHP=X', 41.2)
    expect(landedCostResponse({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF }).result!.fx).toMatchObject({ toPhp: 40, kind: 'locked' })
    upsertContract(maltContract({ id: 'C-LOCK-USD', origin: 'EU', currency: 'USD', fixedPrice: 480, incoterm: 'CIF', fxRateLocked: 58.2 }))
    const usd = landedCostResponse({ commodity: 'malt', origin: 'EU', month: '2027-02', asOf: AS_OF }).result!
    expect(usd.fx).toEqual({ currency: 'USD', toPhp: 58.2, usdPhp: 58.2, kind: 'locked', asOf: null, source: 'USD/PHP 58.2 locked on contract C-LOCK-USD' })
    expect(step(usd, 'contract_price').phpT).toBeCloseTo(480 * 58.2, 6)
    expect(usd.ddpMillUsdT).toBeCloseTo(usd.ddpMillPhpT / 58.2, 6)
    expect(usd.modeled).toBe(true)
    expect(stepsSumCheck(usd)).toBe(true)
  })

  it('fix 4: before the forward strip exists (a backtest as-of) the forward kind is the labelled spot, so the quote and its budget still price', () => {
    yahoo('PHP=X', 58.9, '2026-09-30')
    for (const s of ['ZCH27', 'ZCK27', 'ZCN27', 'ZCU27', 'ZCZ27']) bar(s, 450, '2026-09-30')
    const r = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', fxKind: 'forward', asOf: '2026-10-01' })
    expect(r.input!.fx).toMatchObject({ kind: 'spot', usdPhp: 58.9, asOf: '2026-09-30' })
    expect(r.input!.fx.source).toContain('spot stands in for the 5M forward')
    expect(r.missing).toEqual(['handling'])
    expect(r.notes).toContainEqual(expect.stringContaining('USD/PHP forward rate not stored on or before 2026-10-01: the spot rate stands in'))
    expect(resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-03', fxKind: 'forward', asOf: AS_OF }).notes.join(' ')).not.toContain('stands in')
    const b = budgetsFromStrip(2027, { setBy: 'admin', asOf: '2026-10-01', commodities: ['corn'] })
    expect(b.rows).toHaveLength(12)
    expect(b.rows.every((x) => x.fxAssumption === 58.9 && x.components!.fx.kind === 'spot')).toBe(true)
    expect(b.skipped).toEqual([])
  })

  it('fix 5: semantic input errors are ZodErrors (the router 400), never an Error thrown from inside the formula', () => {
    const q = { commodity: 'corn' as const, origin: 'US', month: '2027-03', asOf: AS_OF }
    expect(() => quoteLandedCost({ ...q, overrides: { fx: { currency: 'USD', toPhp: 0, usdPhp: 0, kind: 'spot', asOf: null, source: 'x' } } })).toThrow(ZodError)
    expect(() => quoteLandedCost({ ...q, overrides: { fx: { currency: 'USD', toPhp: 63, usdPhp: -63, kind: 'spot', asOf: null, source: 'x' } } })).toThrow(ZodError)
    expect(() => quoteLandedCost({ ...q, overrides: { price: { basis: 'fob', value: -1, currency: 'USD' } } })).toThrow(ZodError)
    expect(() => quoteLandedCost({ ...q, overrides: { freightUsdT: -5 } })).toThrow(ZodError)
    expect(() => quoteLandedCost({ ...q, overrides: { domestic: { millsitePhpT: -1, premiumPhpT: 0, inlandPhpT: 0, vatExempt: true } } })).toThrow(ZodError)
    expect(quoteLandedCost({ ...q, overrides: { price: { basis: 'fob', value: 0, currency: 'USD' } } }).result!.fobUsdT).toBe(0)
    expect(() => budgetsFromStrip(2027, { setBy: 'admin', asOf: AS_OF, fxAssumption: 0 })).toThrow(ZodError)
    expect(() => budgetsFromStrip(2027, { setBy: 'admin', asOf: AS_OF, commodities: ['bogus' as unknown as ProcCommodityId] })).toThrow(ZodError)
    expect(() => budgetsFromStrip(2027, { setBy: '', asOf: AS_OF })).toThrow(ZodError)
    expect(() => budgetsFromStrip(2027, { setBy: 'admin', asOf: `${AS_OF}T09:00:00Z` })).toThrow(ZodError)
    expect(() => budgetsFromStrip(27, { setBy: 'admin', asOf: AS_OF })).toThrow(ZodError)
    expect(latestBudgetVersion(2027)).toBe(0)
  })

  it('fix 7: an override that fills a resolution gap retires that gap note, so the provenance agrees with result.missing', () => {
    const filled = quoteLandedCost({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { handlingPhpT: 500 } })
    expect(filled.result!.missing).toEqual([])
    expect(filled.provenance.note).toBe('what-if: handlingPhpT overridden (not persisted); fills handling')
    const kept = quoteLandedCost({ commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF, overrides: { handlingPhpT: null, freightUsdT: 90 } })
    expect(kept.result!.missing).toEqual(['handling'])
    expect(kept.provenance.note).toContain('handling (arrastre / stevedoring) is a required input')
    expect(kept.provenance.note).toContain('what-if: freightUsdT, handlingPhpT overridden (not persisted)')
    expect(kept.provenance.note).not.toContain('fills')
    upsertContract(maltContract())
    const aud = quoteLandedCost({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF, overrides: { fx: { currency: 'AUD', toPhp: 41, usdPhp: PHP, kind: 'spot', asOf: null, source: 'desk quote' } } })
    expect(aud.result!.missing).toEqual(['handling'])
    expect(aud.provenance.note).not.toContain('no AUD/PHP cross')
    expect(aud.provenance.note).toContain('fills fx:AUD')
    const usdFx = quoteLandedCost({ commodity: 'malt', origin: 'AU', month: '2027-02', asOf: AS_OF, overrides: { fx: { currency: 'USD', toPhp: 63, usdPhp: 63, kind: 'spot', asOf: null, source: 'desk quote' } } })
    expect(usdFx.result!.missing).toEqual(['fx:AUD', 'handling'])
    expect(usdFx.provenance.note).toContain('no AUD/PHP cross')
  })
})
