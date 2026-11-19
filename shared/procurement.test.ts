import { describe, expect, it } from 'vitest'
import {
  ALERT_KINDS,
  BUCKET_KEYS,
  BUSINESS_UNITS,
  BUSINESS_UNIT_IDS,
  DEFAULT_COEFFICIENTS,
  DEFAULT_DOA,
  DEFAULT_POLICY,
  FORECAST_METHODS,
  FORECAST_METHOD_IDS,
  FORECAST_METRICS,
  HEDGE_ROOT_SPECS,
  HORIZON_BUCKETS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  TERMINAL_STATES,
  TRANSITIONS,
  addMonths,
  allowedActions,
  bandFor,
  bucketFor,
  checkTransition,
  commoditiesForAsset,
  contractInputSchema,
  figureState,
  hedgeInputSchema,
  horizonBandPct,
  isAllowedMethod,
  isCalendarDate,
  isFxHedge,
  isoDateSchema,
  ladderForSubject,
  lotTonnes,
  monthEnd,
  monthRange,
  monthsAhead,
  policyInputSchema,
  requirementBand,
  requirementPlanSchema,
  requiredTier,
  usdEquivalent,
  approvalFromRecommendationSchema,
  PROC_ERROR_CODES,
  type ProcPolicy,
  type ProcState,
} from './procurement'
import { ASSETS, UNIVERSE } from './universe'

describe('commodity vocabulary', () => {
  it('has eight requirement lines, each on a procurement asset, sub-lines under sugar', () => {
    expect(PROC_COMMODITY_IDS).toHaveLength(8)
    for (const id of PROC_COMMODITY_IDS) {
      const s = PROC_COMMODITIES[id]
      expect(s.id).toBe(id)
      expect(UNIVERSE[s.asset].module).toBe('procurement')
      if (s.subLineOf) expect(s.subLineOf).toBe('sugar')
      if (s.hedgeable) expect(s.priceBasis).toBe('futures')
    }
    expect(PROC_COMMODITIES.ethanol.priceBasis).toBe('none')
  })

  it('maps assets to their lines in display order and covers every line exactly once', () => {
    expect(commoditiesForAsset('wheat')).toEqual(['milling_wheat', 'feed_wheat'])
    expect(commoditiesForAsset('sugar')).toEqual(['sugar', 'molasses', 'ethanol'])
    expect(commoditiesForAsset('barley')).toEqual(['malt'])
    expect(commoditiesForAsset('gold')).toEqual([])
    const all = PROC_ASSETS.flatMap((a) => commoditiesForAsset(a))
    expect([...all].sort()).toEqual([...PROC_COMMODITY_IDS].sort())
    expect(PROC_ASSETS).toEqual(ASSETS.filter((a) => UNIVERSE[a].module === 'procurement'))
  })

  it('lists seven business units with the VAT credit flag and only known lines', () => {
    expect(BUSINESS_UNITS.map((b) => b.id)).toEqual([...BUSINESS_UNIT_IDS])
    expect(BUSINESS_UNITS.find((b) => b.id === 'bmeg')?.vatCreditable).toBe(false)
    for (const b of BUSINESS_UNITS) for (const c of b.buys) expect(PROC_COMMODITY_IDS).toContain(c)
  })
})

describe('units and lots', () => {
  it('pins tonnes per lot from the universe contract sizes and tonne factors', () => {
    expect(lotTonnes('ZC')).toBeCloseTo(127.0, 1)
    expect(lotTonnes('ZW')).toBeCloseTo(136.08, 2)
    expect(lotTonnes('KE')).toBeCloseTo(136.08, 2)
    expect(lotTonnes('ZM')).toBeCloseTo(90.72, 2)
    expect(lotTonnes('SB')).toBeCloseTo(50.8, 2)
    expect(() => lotTonnes('USDPHP')).toThrow(/FX leg/)
    expect(() => lotTonnes('GC')).toThrow(/Unknown hedge root/)
    expect(HEDGE_ROOT_SPECS.ZC.pointValue).toBe(50)
    expect(HEDGE_ROOT_SPECS.USDPHP.kind).toBe('fx')
  })

  it('carries the listed contract months per root: the universe cycle for ZC/ZW/ZM/SB, the CBOT wheat cycle for KE, none for the FX leg', () => {
    expect(HEDGE_ROOT_SPECS.ZC.activeMonths).toEqual(UNIVERSE.corn.futures[0].activeMonths)
    expect(HEDGE_ROOT_SPECS.ZW.activeMonths).toEqual([3, 5, 7, 9, 12])
    expect(HEDGE_ROOT_SPECS.ZM.activeMonths).toEqual(UNIVERSE.soymeal.futures[0].activeMonths)
    expect(HEDGE_ROOT_SPECS.SB.activeMonths).toEqual([3, 5, 7, 10])
    expect(HEDGE_ROOT_SPECS.KE.activeMonths).toEqual([3, 5, 7, 9, 12])
    expect(HEDGE_ROOT_SPECS.USDPHP.activeMonths).toEqual([])
    expect(HEDGE_ROOT_SPECS.ZC.activeMonths).not.toBe(UNIVERSE.corn.futures[0].activeMonths) // a copy, never the universe's own array
  })

  it('tells an FX leg from a commodity hedge by instrument or root', () => {
    expect(isFxHedge({ instrument: 'fx_forward', root: 'USDPHP' })).toBe(true)
    expect(isFxHedge({ instrument: 'fx_option', root: 'USDPHP' })).toBe(true)
    expect(isFxHedge({ instrument: 'futures', root: 'USDPHP' })).toBe(true)
    expect(isFxHedge({ instrument: 'futures', root: 'ZC' })).toBe(false)
    expect(isFxHedge({ instrument: 'option_call', root: 'KE' })).toBe(false)
  })

  it('does month arithmetic', () => {
    expect(monthsAhead('2026-11', '2027-03')).toBe(4)
    expect(monthsAhead('2026-11-08', '2026-10')).toBe(-1)
    expect(addMonths('2026-11', 2)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(monthRange('2026-12', 3)).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(monthEnd('2027-02')).toBe('2027-02-28')
    expect(monthEnd('2028-02')).toBe('2028-02-29')
    expect(monthEnd('2026-12')).toBe('2026-12-31')
    expect(monthEnd('2026-11-08')).toBe('2026-11-30')
  })

  it('accepts only real calendar dates: the ISO shape alone lets a 13th month or a 30 February through', () => {
    expect(isCalendarDate('2026-11-08')).toBe(true)
    expect(isCalendarDate('2024-02-29')).toBe(true)
    expect(isCalendarDate('2026-02-29')).toBe(false)
    expect(isCalendarDate('2026-13-01')).toBe(false)
    expect(isCalendarDate('2026-02-30')).toBe(false)
    expect(isCalendarDate('2026-11-08T00:00:00Z')).toBe(false)
    expect(isCalendarDate('2026-1-8')).toBe(false)
    expect(isoDateSchema.safeParse('2026-11-08').success).toBe(true)
    expect(isoDateSchema.safeParse('2026-13-01').success).toBe(false)
    expect(isoDateSchema.safeParse('2026-02-30').success).toBe(false)
    const r = isoDateSchema.safeParse('2026-02-30')
    if (!r.success) expect(r.error.issues[0].message).toBe('date must be a calendar date')
    // Every request body built on it refuses the impossible date too.
    const hedge = { commodity: 'corn', instrument: 'futures', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: 1, price: 450, linkedMonths: [{ month: '2027-03', share: 1 }] }
    expect(hedgeInputSchema.safeParse({ ...hedge, tradeDate: '2026-11-31' }).success).toBe(false)
    expect(hedgeInputSchema.safeParse({ ...hedge, tradeDate: '2026-11-30' }).success).toBe(true)
    const contract = { entityId: 'bmeg', commodity: 'corn', origin: 'US', incoterm: 'CFR', quantityT: 1, shipmentEnd: '2026-03-01', deliveryMonth: '2026-03', priceType: 'fixed', fixedPrice: 1, quotaBucket: 'in' }
    expect(contractInputSchema.safeParse({ ...contract, shipmentStart: '2026-02-30' }).success).toBe(false)
    expect(contractInputSchema.safeParse({ ...contract, shipmentStart: '2026-02-28' }).success).toBe(true)
  })

  it('buckets months ahead and refuses the past and beyond 24 months', () => {
    expect(HORIZON_BUCKETS).toHaveLength(7)
    expect(bucketFor(0)).toBe('M0-2')
    expect(bucketFor(2)).toBe('M0-2')
    expect(bucketFor(3)).toBe('M3-4')
    expect(bucketFor(12)).toBe('M10-12')
    expect(bucketFor(24)).toBe('M19-24')
    expect(bucketFor(25)).toBeNull()
    expect(bucketFor(-1)).toBeNull()
  })
})

describe('governance', () => {
  it('has five personas including treasury, with labels', () => {
    expect(PERSONAS).toEqual(['desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee'])
    for (const p of PERSONAS) expect(PERSONA_LABEL[p]).toBeTruthy()
  })

  it('transitions point at known states; terminal states have none', () => {
    const states = Object.keys(TRANSITIONS) as ProcState[]
    for (const s of states) for (const t of TRANSITIONS[s]) expect(states).toContain(t.to)
    for (const s of TERMINAL_STATES) expect(TRANSITIONS[s]).toEqual([])
    expect(ladderForSubject('hedge')).toBe('derivative')
    expect(ladderForSubject('contract')).toBe('physical')
  })

  it('routes approvals by ladder: head approves physical, treasury derivatives; treasury, the CFO or the risk committee executes a hedge, never its approver', () => {
    const ctx = { isMaker: false, withinLimit: true }
    expect(allowedActions('submitted', 'head_procurement', { ...ctx, ladder: 'physical' }).map((t) => t.action)).toEqual(['approve', 'reject', 'escalate'])
    expect(allowedActions('submitted', 'head_procurement', { ...ctx, ladder: 'derivative' })).toEqual([])
    expect(allowedActions('submitted', 'treasury', { ...ctx, ladder: 'derivative' }).map((t) => t.action)).toEqual(['approve', 'reject', 'escalate'])
    expect(allowedActions('submitted', 'treasury', { ...ctx, ladder: 'physical' })).toEqual([])
    expect(allowedActions('approved', 'treasury', { ...ctx, ladder: 'derivative' }).map((t) => t.action)).toEqual(['execute', 'supersede'])
    // Four-eyes on execution: the persona that approved never executes; another derivative signatory does.
    expect(allowedActions('approved', 'treasury', { ...ctx, ladder: 'derivative', isApprover: true }).map((t) => t.action)).toEqual(['supersede'])
    expect(allowedActions('approved', 'cfo', { ...ctx, ladder: 'derivative' }).map((t) => t.action)).toEqual(['execute', 'supersede'])
    expect(allowedActions('approved', 'risk_committee', { ...ctx, ladder: 'derivative' }).map((t) => t.action)).toEqual(['execute'])
    expect(allowedActions('approved', 'head_procurement', { ...ctx, ladder: 'derivative' })).toEqual([])
    expect(checkTransition('approved', 'execute', 'cfo', { ...ctx, ladder: 'derivative', isApprover: true })).toEqual({ ok: false, error: 'approver_cannot_execute' })
    expect(allowedActions('approved', 'desk', { ...ctx, ladder: 'derivative' })).toEqual([])
    expect(allowedActions('approved', 'desk', { ...ctx, ladder: 'physical' }).map((t) => t.action)).toEqual(['execute'])
    // Maker-checker and the limit remove approve but keep escalate.
    expect(allowedActions('submitted', 'cfo', { ladder: 'physical', isMaker: true, withinLimit: true }).map((t) => t.action)).toEqual(['escalate'])
    expect(allowedActions('submitted', 'head_procurement', { ladder: 'physical', isMaker: false, withinLimit: false }).map((t) => t.action)).toEqual(['reject', 'escalate'])
  })

  it('names the first failing rule of a refused transition', () => {
    const ok = { ladder: 'physical' as const, isMaker: false, withinLimit: true }
    expect(checkTransition('submitted', 'approve', 'cfo', ok)).toMatchObject({ ok: true })
    expect(checkTransition('executed', 'approve', 'cfo', ok)).toEqual({ ok: false, error: 'invalid_transition' })
    expect(checkTransition('submitted', 'approve', 'desk', ok)).toEqual({ ok: false, error: 'persona_not_allowed' })
    expect(checkTransition('submitted', 'approve', 'treasury', ok)).toEqual({ ok: false, error: 'persona_not_allowed' })
    expect(checkTransition('submitted', 'approve', 'cfo', { ...ok, isMaker: true })).toEqual({ ok: false, error: 'maker_checker' })
    expect(checkTransition('submitted', 'approve', 'head_procurement', { ...ok, withinLimit: false })).toEqual({ ok: false, error: 'doa_exceeded' })
    expect(PROC_ERROR_CODES).toContain('invalid_persona')
    expect(approvalFromRecommendationSchema.parse({ recommendationId: 101 })).toEqual({ recommendationId: 101, note: null })
    expect(approvalFromRecommendationSchema.safeParse({ recommendationId: 0 }).success).toBe(false)
  })

  it('picks the required tier per ladder in pesos; a breach always goes to the risk committee', () => {
    const usd = (n: number) => n * 63.65
    expect(requiredTier(usd(3_000_000), 'physical', false)).toBe('head_procurement')
    expect(requiredTier(usd(12_000_000), 'physical', false)).toBe('cfo')
    expect(requiredTier(usd(14_200_000), 'physical', false)).toBe('cfo') // DEMO-APR-0001: corn 60 kt / $14.2 M
    expect(requiredTier(usd(40_000_000), 'physical', false)).toBe('risk_committee')
    expect(requiredTier(usd(3_000_000), 'derivative', false)).toBe('treasury')
    expect(requiredTier(usd(12_000_000), 'derivative', false)).toBe('cfo')
    expect(requiredTier(1, 'physical', true)).toBe('risk_committee')
    expect(DEFAULT_DOA.physicalPhp.treasury).toBe(0)
    expect(DEFAULT_DOA.derivativePhp.head_procurement).toBe(0)
    expect(usdEquivalent(320_000_000, 63.65)).toBeCloseTo(5_027_494, 0)
    expect(usdEquivalent(1, null)).toBeNull()
  })
})

describe('policy', () => {
  it('accepts the default policy and rejects a band with min above max', () => {
    expect(policyInputSchema.parse(DEFAULT_POLICY)).toBeTruthy()
    const bad: ProcPolicy = structuredClone(DEFAULT_POLICY)
    bad.ladder.futures[0] = { ...bad.ladder.futures[0], minPct: 110, targetPct: 100, maxPct: 105 }
    expect(policyInputSchema.safeParse(bad).success).toBe(false)
  })

  it('requires every ladder to cover the seven buckets once among its generic bands', () => {
    const bad: ProcPolicy = structuredClone(DEFAULT_POLICY)
    bad.ladder.contract = bad.ladder.contract.slice(1)
    const r = policyInputSchema.safeParse(bad)
    expect(r.success).toBe(false)
    if (!r.success) expect(JSON.stringify(r.error.issues)).toMatch(/M0-2 must appear exactly once/)
  })

  it('resolves per-line overrides before the generic band of the price basis', () => {
    expect(bandFor(DEFAULT_POLICY, 'corn', 'M0-2')).toMatchObject({ minPct: 90, targetPct: 100, maxPct: 105, approver: 'desk' })
    expect(bandFor(DEFAULT_POLICY, 'feed_wheat', 'M0-2')).toMatchObject({ minPct: 50, commodity: 'feed_wheat' })
    expect(bandFor(DEFAULT_POLICY, 'malt', 'M3-4')).toMatchObject({ minPct: 80, allowedInstruments: ['physical_fixed'] })
    expect(bandFor(DEFAULT_POLICY, 'sugar', 'M10-12')?.allowedInstruments).toEqual(['physical_fixed', 'physical_basis'])
    expect(bandFor(DEFAULT_POLICY, 'ethanol', 'M0-2')).toMatchObject({ minPct: 0, maxPct: 100 })
    for (const k of BUCKET_KEYS) for (const c of PROC_COMMODITY_IDS) expect(bandFor(DEFAULT_POLICY, c, k)).not.toBeNull()
  })

  it('carries the disclosed hedge ceilings and the corn proposal', () => {
    expect(DEFAULT_POLICY.hedgeCeilingPct.soymeal).toMatchObject({ pct: 20, basis: 'disclosed', includesPhysicalForwards: true })
    expect(DEFAULT_POLICY.hedgeCeilingPct.milling_wheat?.basis).toBe('disclosed')
    expect(DEFAULT_POLICY.hedgeCeilingPct.corn).toMatchObject({ pct: 25, basis: 'proposal' })
    expect(DEFAULT_POLICY.hardRules.capAtP10).toBe(true)
    expect(DEFAULT_POLICY.substitution.meRatio).toEqual({ poultry: 0.948, swine: 0.974 })
    expect(DEFAULT_POLICY.margins.ZC?.modeled).toBe(true)
  })
})

describe('derivations and requirement bands', () => {
  it('shapes P10/P90 by horizon: ±5 % at one month, ±20 % at twelve, ±30 % at twenty-four', () => {
    expect(horizonBandPct(1)).toBeCloseTo(0.05, 9)
    expect(horizonBandPct(0)).toBeCloseTo(0.05, 9)
    expect(horizonBandPct(12)).toBeCloseTo(0.2, 9)
    expect(horizonBandPct(24)).toBeCloseTo(0.3, 9)
    expect(horizonBandPct(30)).toBeCloseTo(0.3, 9)
    expect(horizonBandPct(6.5)).toBeCloseTo(0.125, 9)
    expect(horizonBandPct(18)).toBeCloseTo(0.25, 9)
    expect(requirementBand(90_000, 12)).toEqual({ p10: 72_000, p50: 90_000, p90: 108_000 })
  })

  it('derives the figure state from the override', () => {
    expect(figureState({ override: null })).toBe('modeled')
    expect(figureState({ override: { value: 1, at: '2026-11-10', note: null, persona: 'cfo' } })).toBe('client')
    expect(figureState({ override: null }, true)).toBe('actual')
  })

  it('seeds coefficients with unique ids, tiers and index profiles that average to one', () => {
    const ids = DEFAULT_COEFFICIENTS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const c of DEFAULT_COEFFICIENTS) {
      expect(['A', 'B', 'C']).toContain(c.tier)
      if (c.low != null && c.high != null) expect(c.low <= c.value && c.value <= c.high).toBe(true)
      if (c.profile) expect(c.profile.reduce((s, v) => s + v, 0) / c.profile.length).toBeCloseTo(1, 2)
      if (c.askSmc) expect(c.askSmcQuestion).toBeTruthy()
    }
    expect(DEFAULT_COEFFICIENTS.find((c) => c.id === 'me_ratio_wheat_poultry')).toMatchObject({ value: 0.948, tier: 'A' })
  })
})

describe('request schemas', () => {
  it('validates a plan, rejecting p10 above p50', () => {
    const ok = requirementPlanSchema.parse({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-01', p50: 90_000 }] })
    expect(ok.scenario).toBe('base')
    expect(requirementPlanSchema.safeParse({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-01', p50: 90_000, p10: 95_000 }] }).success).toBe(false)
    expect(requirementPlanSchema.safeParse({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-13', p50: 1 }] }).success).toBe(false)
  })

  it('validates hedges: shares sum to one, options need strike and premium, FX legs need a notional', () => {
    const base = {
      commodity: 'corn',
      instrument: 'futures',
      root: 'ZC',
      contractMonth: '2027-03',
      side: 'buy',
      lots: 200,
      price: 455.25,
      tradeDate: '2026-11-06',
      linkedMonths: [
        { month: '2027-03', share: 0.5 },
        { month: '2027-04', share: 0.5 },
      ],
    }
    expect(hedgeInputSchema.parse(base).delta).toBe(1)
    expect(hedgeInputSchema.safeParse({ ...base, linkedMonths: [{ month: '2027-03', share: 0.9 }] }).success).toBe(false)
    expect(hedgeInputSchema.safeParse({ ...base, instrument: 'option_call' }).success).toBe(false)
    expect(hedgeInputSchema.safeParse({ ...base, instrument: 'option_call', strike: 480, premium: 12.5 }).success).toBe(true)
    expect(hedgeInputSchema.safeParse({ ...base, instrument: 'fx_forward', root: 'USDPHP' }).success).toBe(false)
    expect(hedgeInputSchema.safeParse({ ...base, instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 10_000_000, price: 63.5 }).success).toBe(true)
    expect(hedgeInputSchema.safeParse({ ...base, root: 'USDPHP' }).success).toBe(false)
  })

  it('validates contracts: fixed needs a price, basis needs its futures leg, dates in order', () => {
    const base = {
      entityId: 'bmeg',
      commodity: 'corn',
      origin: 'US',
      incoterm: 'CFR',
      quantityT: 55_000,
      shipmentStart: '2026-12-01',
      shipmentEnd: '2026-12-20',
      deliveryMonth: '2027-01',
      priceType: 'fixed',
      fixedPrice: 265,
      quotaBucket: 'in',
    }
    expect(contractInputSchema.parse(base)).toMatchObject({ currency: 'USD', quotaBucket: 'in', tolerancePct: 0.05 })
    // Imported quota lines must say which bucket they clear under; domestic rows and other lines default to 'na'.
    expect(contractInputSchema.safeParse({ ...base, quotaBucket: undefined }).success).toBe(false)
    expect(contractInputSchema.safeParse({ ...base, origin: 'PH', quotaBucket: undefined }).success).toBe(true)
    expect(contractInputSchema.safeParse({ ...base, commodity: 'soymeal', quotaBucket: undefined }).success).toBe(true)
    expect(contractInputSchema.safeParse({ ...base, fixedPrice: null }).success).toBe(false)
    expect(contractInputSchema.safeParse({ ...base, priceType: 'basis', basis: 50 }).success).toBe(false)
    expect(contractInputSchema.safeParse({ ...base, priceType: 'basis', basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03' }).success).toBe(true)
    expect(contractInputSchema.safeParse({ ...base, shipmentEnd: '2026-11-01' }).success).toBe(false)
    expect(contractInputSchema.safeParse({ ...base, deliveryMonth: '2026-11' }).success).toBe(false)
  })
})

describe('forecast registries', () => {
  it('allows the registered methods and excludes the non-permissive models', () => {
    expect(FORECAST_METHOD_IDS).toContain('chronos')
    expect(isAllowedMethod('chronos')).toBe(true)
    expect(isAllowedMethod('timesfm-3')).toBe(false)
    expect(isAllowedMethod('moirai-2')).toBe(false)
    expect(FORECAST_METHODS.chronos.releaseDate).toBe('2025-10-20')
    expect(FORECAST_METHODS.chronos.lite).toBe(false)
    expect(FORECAST_METRICS).toContain('rrmse_futures')
    expect(FORECAST_METRICS).toContain('crps')
    expect(new Set(FORECAST_METRICS).size).toBe(FORECAST_METRICS.length)
    expect(ALERT_KINDS).toContain('coverage_capped')
  })
})
