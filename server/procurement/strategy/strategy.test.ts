// Tests of the strategy engine's recommendation core (recommend.ts), its policy clips (policy.ts) and the
// strategy run (service.ts): the PURE cores on hand-built signals and gaps, then runStrategy over a fresh
// in-memory database (useTestDb) seeded with requirements, settles, CPI and FX. No network, no Python.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { getDb, useTestDb } from '../../db/client.js'
import { readArtifact } from '../../db/repo.js'
import { upsertContractBars, upsertMacro } from '../../db/shared-repo.js'
import { DEFAULT_POLICY, PROC_COMMODITY_IDS as PROC_IDS, addMonths, lotTonnes, monthRange, monthsAhead, type Contract, type CoverageCell, type ForecastMethodId, type Hedge, type ProcCommodityId, type RequirementLine } from '../../../shared/procurement.js'
import { ARTIFACTS, type ProcurementStrategyLite } from '../../../shared/artifacts.js'
import type { SeasonalityDetail, SeasonalWindowView } from '../../../shared/quant.js'
import { validationStatus, type LiveForecast, type QuantileKey } from '../../../shared/procurement/forecast.js'
import type { EvidenceChip, StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import type { JobContext } from '../../jobs/registry.js'
import type { HorizonGate } from '../forecast/repo.js'
import { tradingCoverMonth } from '../forecast/targets.js'
import { governanceFx } from '../fx.js'
import { submit, transition } from '../governance.js'
import { contractSymbol } from '../prices.js'
import { addFixation, ensureProcurement, listAlerts, listPolicyVersions, openAlerts, upsertBudgets, upsertContract, upsertHedge, upsertRequirements } from '../repo.js'
import { estimateFactors } from '../risk.js'
import { carryPair, readCarrySignal } from './carry.js'
import { readCotSignal } from './cot.js'
import { coverageGap, coverageGapAt } from './coverage.js'
import { optionOverlay, optionOverlayFor, type PricedOverlay } from './options.js'
import { CLIP_ORDER, MARGIN_NOT_JUDGED, MIN_TONNES, hedgeCeilingBreach, isBinding, policyClip, type ClipInput } from './policy.js'
import { PARCEL_T, VALIDATION_CHIP_LABEL, backtestAttemptText, callSize, chooseInstrument, recommend, strategyBacktestRead, unfixedBasisChip, windowScore, type RecommendInput, type RecommendSignals } from './recommend.js'
import { completeStrategyRun, createStrategyRun, getStrategyRun, insertStrategyBacktests, latestRecommendations, listStrategyRuns, readRecommendations, type StoredRecommendation } from './repo.js'
import {
  NO_STRATEGY_BACKTEST,
  REGULATED_WORLD_PRICE_REASON,
  SUGAR_NO_BACKTEST,
  StrategyAsOfError,
  assertStrategyAsOf,
  awaitingByMonth,
  heldCallsByMonth,
  isRegulatedLine,
  noBacktestReason,
  regulatedGate,
  releaseBlackoutAt,
  runStrategy,
  runStrategyJob,
  syncValueTriggers,
  unfixedBasisByMonth,
  valueTriggerKey,
  windowCalendar,
  type StrategyRunSummary,
  type ValueTriggerRead,
} from './service.js'
import { dateOfDoy, readSeasonalSignal } from './seasonal.js'
import { Z90, fmtNum, forecastSignal, lineReference, stanceFor, type ForecastContext } from './skillGate.js'
import { CPI_SERIES, readValueSignal } from './value.js'

const AS_OF = '2026-11-12'
const P = DEFAULT_POLICY
const NOOP: JobContext = { progress() {}, log() {}, runId: null }

// The failure paths: completeStrategyRun refuses the run of one named line, raiseAlert the alert of one
// named line (the rest of both repositories is real).
const failing = vi.hoisted(() => ({ line: null as string | null, alert: null as string | null }))
vi.mock('./repo.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./repo.js')>()
  return {
    ...mod,
    completeStrategyRun: (runId: number, input: Parameters<typeof mod.completeStrategyRun>[1]) => {
      const line = (input.summary as { line?: unknown } | null)?.line
      if (failing.line != null && line === failing.line) throw new Error(`test: completeStrategyRun refused for ${String(line)}`)
      return mod.completeStrategyRun(runId, input)
    },
  }
})
vi.mock('../repo.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../repo.js')>()
  return {
    ...mod,
    raiseAlert: (input: Parameters<typeof mod.raiseAlert>[0]) => {
      if (failing.alert != null && input.commodity === failing.alert) throw new Error(`test: raiseAlert refused for ${String(input.commodity)}`)
      return mod.raiseAlert(input)
    },
  }
})
// The CFaR's inputs: simulateGroup (jobs.ts, imported by the service at call time) records the ladder cells it is
// given — the 'before' then the 'after' side of each line — and runs unchanged.
const cfarCalls = vi.hoisted(() => [] as { commodity: string; cells: { month: string; priceProtectedT: number }[] }[])
vi.mock('../jobs.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../jobs.js')>()
  return {
    ...mod,
    simulateGroup: (...args: Parameters<typeof mod.simulateGroup>) => {
      for (const l of args[0].ladders) cfarCalls.push({ commodity: l.commodity, cells: l.cells.map((c) => ({ month: c.month, priceProtectedT: c.priceProtectedT })) })
      return mod.simulateGroup(...args)
    },
  }
})

// ---------------------------------------------------------------------------
// Fixtures of the PURE cores
// ---------------------------------------------------------------------------

/** Mar-2027 corn at the 2026-11-12 as-of: M3-4 band 70/85/100, P10 cap 94 %, 52 % price-protected. */
function cell(over: Partial<CoverageCell> = {}): CoverageCell {
  return {
    month: '2027-03',
    monthsAhead: 4,
    bucket: 'M3-4',
    r10: 94_000,
    r50: 100_000,
    r90: 106_000,
    sourceUsed: 'plan',
    inventoryT: 0,
    volumeSecuredT: 52_000,
    priceProtectedT: 52_000,
    basisFixedT: 0,
    derivativeT: 0,
    fxHedgedUsd: 0,
    openUsdExposure: null,
    pct: { inventory: 0, volumeSecured: 52, priceProtected: 52, basisFixed: 0, fxCovered: null, derivative: 0 },
    band: { minPct: 70, targetPct: 85, maxPct: 100, approver: 'desk' },
    p10CapPct: 94,
    effectiveMinPct: 70,
    effectiveMaxPct: 94,
    status: 'below_min',
    breaches: ['below_min'],
    contractIds: [],
    hedgeIds: [],
    inventoryIds: [],
    ...over,
  }
}

const chipOf = (kind: EvidenceChip['kind'], label: string, lean: number | null): EvidenceChip => ({ kind, label, value: `${label}: test`, asOf: AS_OF, stance: stanceFor(lean), modeled: false, source: 'test' })
const comp = <K extends 'value' | 'seasonal' | 'forecast' | 'carry' | 'cot'>(key: K, score: number | null) => ({ key, score, gated: score == null, gateReason: score == null ? `${key} gated (test)` : null, chip: chipOf(key, `${key} test`, score) })

/** The five signals from their scores (null = gated); value ±1 sets its trigger, carry ±1 its verdict and hint. */
function sig(o: { value?: number | null; seasonal?: number | null; tilt?: number | null; carry?: number | null; cot?: number | null; h?: number | null } = {}): RecommendSignals {
  const v = o.value ?? null
  const t = o.tilt ?? null
  const c = o.carry ?? null
  return {
    value: { ...comp('value', v), stance: v == null ? null : v > 0 ? 'buy' : v < 0 ? 'restrict' : 'neutral', pct: v == null ? null : v > 0 ? 0.27 : v < 0 ? 0.85 : 0.5 },
    seasonal: comp('seasonal', o.seasonal ?? null),
    forecast: { ...comp('forecast', t), h: o.h === undefined ? 5 : o.h, allowed: t != null, gateStatus: t != null ? 'passed' : 'failed' },
    carry: { ...comp('carry', c), verdict: c == null ? null : c > 0 ? 'build_stock' : c < 0 ? 'buy_deferred_paper' : 'neutral', instrumentHint: c == null ? null : c > 0 ? 'physical_fixed' : c < 0 ? 'cfr_basis_fix_futures' : null },
    cot: comp('cot', o.cot ?? null),
  }
}

const NONE = strategyBacktestRead(null, NO_STRATEGY_BACKTEST)

function input(over: Partial<RecommendInput> = {}): RecommendInput {
  return {
    line: 'corn',
    asOf: AS_OF,
    policyVersion: 1,
    policy: P,
    gap: coverageGap(cell()),
    bandMaxPct: 100,
    signals: sig({ value: 1, carry: -1 }),
    backtest: NONE,
    notional: { priceUsdT: 250, usdPhp: 63.65, label: 'test price' },
    ...over,
  }
}

const ok = (r: ReturnType<typeof recommend>) => {
  if (!r.ok) throw new Error(`not ok: ${r.reason}`)
  return r
}

/** A ladder_model backtest row (decision 2's figures by default: PHP 420/t, CI −110…950, 76 months, p 0.31). */
function btRow(over: Partial<StrategyBacktestResult> = {}): StrategyBacktestResult {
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
    ...over,
  }
}

// The forecast cells (skillGate.ts's own shapes).
type Cand = { method: ForecastMethodId; rrmse: number; dmP: number | null; n: number }
function gate(h: number, cands: Cand[]): HorizonGate {
  const candidates = cands.map((c) => ({ ...c, status: validationStatus(c.rrmse, c.dmP, c.n) })).sort((a, b) => a.rrmse - b.rrmse)
  const best = candidates[0] ?? null
  return { horizon: h, status: best?.status ?? 'untested', best, promoted: candidates.find((c) => c.status === 'passed')?.method ?? 'futures', candidates }
}
const ORIGIN = '2026-10-31'
const qsOf = (p50: number, q10: number, q90: number): Partial<Record<QuantileKey, number>> => ({ '0.1': q10, '0.5': p50, '0.9': q90 })
const liveRow = (method: ForecastMethodId, h: number, point: number, quantiles: Partial<Record<QuantileKey, number>>): LiveForecast => ({
  id: 0,
  runId: 9,
  commodity: 'corn',
  target: 'price_usd',
  method,
  origin: ORIGIN,
  horizon: h,
  targetMonth: `${addMonths(ORIGIN, h)}-01`,
  point,
  quantiles,
  modelVersion: `${method}@test`,
  inputHash: 'sha256:x',
  createdAt: '2026-11-05T00:00:00Z',
  actual: null,
  scoredAt: null,
  error: null,
})
const ctxOf = (gates: HorizonGate[], live: LiveForecast[] = []): ForecastContext => ({ line: 'corn', runLine: 'corn', asOf: AS_OF, reference: lineReference('corn'), unavailable: null, backtestRunId: 1, gates, buckets: [], liveOrigin: ORIGIN, liveRunIds: [9], live })

// ---------------------------------------------------------------------------
// policy.ts
// ---------------------------------------------------------------------------

function clipInput(over: Partial<ClipInput> = {}): ClipInput {
  return {
    line: 'corn',
    deliveryMonth: '2027-03',
    asOf: AS_OF,
    action: 'buy_now',
    instrument: 'cfr_basis_fix_futures',
    tonnes: 100_000,
    r50: 100_000,
    r10: 70_000,
    protectedT: 10_000,
    bucket: 'M3-4',
    bandMaxPct: 85,
    effectiveMinPct: 30,
    p10CapPct: 70,
    gapToTargetT: 40_000,
    value: { restrict: true, pct: 0.85, restrictPct: 0.8 },
    notional: { priceUsdT: 250, usdPhp: 63.65, label: 'test price' },
    doa: P.doa,
    bandApprover: 'desk',
    release: { inBlackout: true, label: 'WASDE-678', releaseAt: '2026-11-13T17:00:00Z' },
    ...over,
  }
}

describe('policyClip (PURE, decision 10)', () => {
  it('applies every rule in the frozen order: max → p10cap → min → authority → liquidity → margin → value_restrict → release_blackout', () => {
    expect([...CLIP_ORDER]).toEqual(['max', 'p10cap', 'min', 'authority', 'liquidity', 'margin', 'value_restrict', 'release_blackout'])
    const r = policyClip(clipInput())
    expect(r.clips.map((c) => c.rule)).toEqual(['max', 'p10cap', 'authority', 'liquidity', 'margin', 'value_restrict', 'release_blackout'])
    const by = Object.fromEntries(r.clips.map((c) => [c.rule, c]))
    // max: 85 % of 100,000 less 10,000 protected; p10cap: 70,000 less 10,000; value_restrict: the 40,000 t to the reachable target.
    expect(by.max).toMatchObject({ before: 100_000, after: 75_000 })
    expect(by.p10cap).toMatchObject({ before: 75_000, after: 60_000 })
    expect(by.value_restrict).toMatchObject({ before: 60_000, after: 40_000 })
    expect(by.value_restrict.reason).toBe('value at the 85th percentile, at or above the 80th: never buy now above the reachable target (40,000 t to it)')
    // Routing and holding rows never resize: before = after, in sequence with their neighbours.
    for (const rule of ['authority', 'liquidity', 'margin'] as const) expect(by[rule]).toMatchObject({ before: 60_000, after: 60_000 })
    expect(by.release_blackout).toMatchObject({ before: 40_000, after: 40_000 })
    expect(r.clips.filter(isBinding).map((c) => c.rule)).toEqual(['max', 'p10cap', 'value_restrict'])
    expect(by.liquidity.reason.startsWith(MARGIN_NOT_JUDGED)).toBe(true)
    expect(by.margin.reason.startsWith(MARGIN_NOT_JUDGED)).toBe(true)
    // The tranches start the day AFTER the release's UTC date (a 17:00Z release falls after the whole of that date in Manila).
    expect(by.release_blackout.reason).toBe('WASDE-678 is due 2026-11-13T17:00:00Z (verified, during or within 24 h of the as-of day): tranches start from 2026-11-14, after the release')
    expect(r).toMatchObject({ tonnes: 40_000, trancheStart: '2026-11-14', blackout: true, ladder: 'physical', policyBreach: null, belowFloorT: null })
    // The tier is the FINAL size's: 40,000 t × 250 USD/t × 63.65 = ₱636.5 M, above the head's ₱320 M.
    expect(r.requiredTier).toBe('cfo')
    expect(r.notionalPhp).toBeCloseTo(40_000 * 250 * 63.65, 6)
    expect(by.authority.reason).toBe("after the value_restrict clip below, ₱636.5 M notional (40,000 t × 250.00 USD/t, test price, × 63.65 PHP/USD) needs the CFO: above the Head of Procurement's ₱320.0 M limit; the M3-4 band names the Desk (buyer) — authority routes the approval, it never shrinks the size")
  })

  it('min tops up to the effective minimum; a fixed-price purchase carries no liquidity or margin row', () => {
    const r = policyClip(clipInput({ action: 'wait', instrument: 'physical_fixed', tonnes: 0, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null }))
    expect(r.clips.map((c) => c.rule)).toEqual(['min', 'authority'])
    expect(r.clips[0]).toMatchObject({ rule: 'min', before: 0, after: 20_000 })
    expect(r.tonnes).toBe(20_000)
    // ₱318.25 M fits the head's limit, above the desk the band names.
    expect(r.requiredTier).toBe('head_procurement')
  })

  it('authority never shrinks: the CFO named on a large notional, no row when the band already names the tier, the top of the chain when unpriced', () => {
    const big = policyClip(clipInput({ tonnes: 95_000, protectedT: 0, r10: 100_000, bandMaxPct: 100, p10CapPct: 100, gapToTargetT: 95_000, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null }))
    expect(big.tonnes).toBe(95_000)
    expect(big.clips.filter(isBinding)).toEqual([])
    expect(big.requiredTier).toBe('cfo')
    expect(big.clips.find((c) => c.rule === 'authority')).toMatchObject({ before: 95_000, after: 95_000 })
    // A head-sized notional (10,000 t: ₱159 M) in a bucket whose band names the head: no authority row.
    const small = { protectedT: 0, effectiveMinPct: 0, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null }
    const head = policyClip(clipInput({ ...small, instrument: 'physical_fixed', tonnes: 10_000, bandApprover: 'head_procurement' }))
    expect(head.requiredTier).toBe('head_procurement')
    expect(head.clips).toEqual([])
    // Unpriced: routed to the risk committee, said.
    const unpriced = policyClip(clipInput({ ...small, instrument: 'physical_fixed', tonnes: 10_000, notional: { priceUsdT: null, usdPhp: 63.65, label: 'the landed strip' } }))
    expect(unpriced.requiredTier).toBe('risk_committee')
    expect(unpriced.notionalPhp).toBeNull()
    expect(unpriced.clips.map((c) => c.rule)).toEqual(['authority'])
    expect(unpriced.clips[0].reason).toContain('is not priced (no the landed strip)')
    // A call is governed on the derivative ladder (treasury first).
    expect(policyClip(clipInput({ ...small, action: 'wait', instrument: 'call', tonnes: 5_000 }))).toMatchObject({ ladder: 'derivative', requiredTier: 'treasury' })
    // Nothing to approve: no rows, the chain's first tier with a limit.
    expect(policyClip(clipInput({ tonnes: 0, effectiveMinPct: 0, release: null }))).toMatchObject({ tonnes: 0, clips: [], requiredTier: 'head_procurement' })
  })

  it('a call above the hedge ceiling keeps its size and routes to the breach tier, as governance judges the drafted hedge (whole lots × lot tonnes × delta)', () => {
    const lotT = lotTonnes('ZC')
    const small = { protectedT: 0, effectiveMinPct: 0, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null }
    // 5,000 t is 39 whole lots: 0.5 × 39 × 127.0 = 2,477 t delta-adjusted, on top of 24,000 t: 26.5 % of P50 > the 25 % ceiling.
    const check = { pct: 25, basis: 'proposal', derivativeT: 24_000, delta: 0.5, lotT }
    expect(hedgeCeilingBreach(5_000, 100_000, '2027-03', check)).toBe(`hedge_ceiling in 2027-03: derivatives 26.5 % of P50 vs the 25 % ceiling (proposal) once this call's 39 lots (delta 0.50, ${fmtNum(0.5 * 39 * lotT, 0)} t delta-adjusted) count`)
    const over = policyClip(clipInput({ ...small, action: 'wait', instrument: 'call', tonnes: 5_000, hedgeCeiling: check }))
    expect(over).toMatchObject({ tonnes: 5_000, ladder: 'derivative', requiredTier: 'risk_committee' })
    expect(over.policyBreach).toContain('hedge_ceiling in 2027-03: derivatives 26.5 % of P50 vs the 25 % ceiling (proposal)')
    expect(over.clips.map((c) => c.rule)).toEqual(['authority', 'liquidity', 'margin'])
    expect(over.clips[0]).toMatchObject({ before: 5_000, after: 5_000 })
    expect(over.clips[0].reason).toContain('a policy breach routes to the Risk Committee whatever the size (₱79.6 M notional: 5,000 t × 250.00 USD/t, test price, × 63.65 PHP/USD)')
    // Within the ceiling (no derivatives yet: 2.5 %), the notional decides: the treasury.
    const within = policyClip(clipInput({ ...small, action: 'wait', instrument: 'call', tonnes: 5_000, hedgeCeiling: { ...check, derivativeT: 0 } }))
    expect(within).toMatchObject({ requiredTier: 'treasury', policyBreach: null })
    // Whole lots, as the seam rounds them: 1 t is still one lot.
    expect(hedgeCeilingBreach(1, 1_000, '2027-03', { ...check, derivativeT: 200, delta: 1 })).toContain("once this call's 1 lots")
    expect(hedgeCeilingBreach(1, 1_000, '2027-03', { ...check, derivativeT: 0, delta: 1 })).toBeNull()
  })

  it('the materiality floor: no top-up below 1 t, and a size the clips leave below it is 0 with no routing rows', () => {
    // 0.5 t under a 30 % minimum: no min row, nothing to approve.
    const sliver = policyClip(clipInput({ action: 'wait', instrument: 'physical_fixed', tonnes: 0, protectedT: 29_999.5, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null }))
    expect(sliver).toMatchObject({ tonnes: 0, clips: [], belowFloorT: null })
    // A 0.5 t proposal is 0: no authority, liquidity, margin or blackout row.
    const half = policyClip(clipInput({ action: 'layer', instrument: 'cfr_basis_fix_futures', tonnes: 0.5, effectiveMinPct: 0, value: { restrict: false, pct: 0.5, restrictPct: 0.8 } }))
    expect(half).toMatchObject({ tonnes: 0, clips: [], belowFloorT: 0.5, blackout: false, trancheStart: AS_OF })
    // The band's max leaves 0.5 t of a 100 t proposal: the max row stays honest, the floor zeroes the rest.
    const capped = policyClip(clipInput({ action: 'layer', instrument: 'cfr_basis_fix_futures', tonnes: 100, protectedT: 84_999.5, r10: 100_000, p10CapPct: 100, effectiveMinPct: 0, value: { restrict: false, pct: 0.5, restrictPct: 0.8 } }))
    expect(capped.clips.map((c) => [c.rule, c.before, c.after])).toEqual([['max', 100, 0.5]])
    expect(capped).toMatchObject({ tonnes: 0, belowFloorT: 0.5 })
    expect(MIN_TONNES).toBe(1)
  })

  it('5b B2: a call is delta-counted — its own tonnes against the band max, its cover against the P10 cap, the minimum and the target, in whole lots', () => {
    const call = { action: 'wait' as const, instrument: 'call' as const, delta: 0.5, lotT: 100, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null, hedgeCeiling: null }
    // 70,000 t of calls are 35,000 t of cover: within the P10 room (60,000 t) and the band room (75,000 t): no clip …
    expect(policyClip(clipInput({ ...call, tonnes: 70_000 })).clips.filter(isBinding)).toEqual([])
    // … where 70,000 t of fixed-price physical are clipped by the P10 cap.
    expect(policyClip(clipInput({ ...call, instrument: 'physical_fixed', delta: null, lotT: null, tonnes: 70_000 })).clips.filter(isBinding).map((c) => [c.rule, c.after])).toEqual([['p10cap', 60_000]])
    // The band max bounds the call's OWN tonnes (at full delta they are price protection): 80,000 → 750 whole lots.
    const max = policyClip(clipInput({ ...call, tonnes: 80_000 }))
    expect(max.clips.filter(isBinding)).toEqual([{ rule: 'max', before: 80_000, after: 75_000, reason: expect.stringContaining('at most 75,000 t more (the call: 75,000 t, 750 whole lots, 37,500 t of cover at delta 0.50)') }])
    expect(max.tonnes).toBe(75_000)
    // The P10 cap judges the cover, the call floored to whole lots: 130,000 t (65,000 t of cover) → 1,200 lots.
    const p10 = policyClip(clipInput({ ...call, tonnes: 130_000, bandMaxPct: 200 }))
    expect(p10.clips.filter(isBinding).map((c) => [c.rule, c.before, c.after])).toEqual([['p10cap', 130_000, 120_000]])
    const p10lots = policyClip(clipInput({ ...call, lotT: 127, tonnes: 130_000, bandMaxPct: 200 }))
    expect(p10lots.tonnes).toBeCloseTo(Math.floor(60_000 / 0.5 / 127) * 127, 9)
    // The minimum judges the cover: 1,000 t of calls (500 t of cover) top up to 400 whole lots (20,000 t of cover) …
    const min = policyClip(clipInput({ ...call, tonnes: 1_000 }))
    expect(min.clips.filter(isBinding)).toEqual([{ rule: 'min', before: 1_000, after: 40_000, reason: expect.stringContaining('top up 20,000 t (the call: 40,000 t, 400 whole lots, 20,000 t of cover at delta 0.50)') }])
    // … never past a cap above it: a band room of 30,000 t holds the call at 300 lots (15,000 t of cover).
    expect(policyClip(clipInput({ ...call, tonnes: 1_000, bandMaxPct: 40 })).clips.filter(isBinding).map((c) => [c.rule, c.after])).toEqual([['min', 30_000]])
    // value_restrict judges the cover too: 40,000 t to the target is 800 lots of 0.5-delta calls.
    const restricted = policyClip(clipInput({ ...call, action: 'buy_now', value: { restrict: true, pct: 0.85, restrictPct: 0.8 }, tonnes: 100_000, bandMaxPct: 200, r10: 200_000, p10CapPct: 200 }))
    expect(restricted.clips.filter(isBinding).map((c) => [c.rule, c.before, c.after])).toEqual([['value_restrict', 100_000, 80_000]])
    // Authority sizes the call's own tonnes (governance's notional of its lots): 70,000 t × 250 × 63.65 = ₱1.11 B on the derivative ladder.
    expect(policyClip(clipInput({ ...call, tonnes: 70_000 }))).toMatchObject({ ladder: 'derivative', requiredTier: 'cfo' })
    expect(policyClip(clipInput({ ...call, tonnes: 70_000 })).notionalPhp).toBeCloseTo(70_000 * 250 * 63.65, 3)
    expect(() => policyClip(clipInput({ ...call, delta: 0 }))).toThrow(RangeError)
    expect(() => policyClip(clipInput({ ...call, delta: 1.5 }))).toThrow(RangeError)
    expect(() => policyClip(clipInput({ ...call, lotT: 0 }))).toThrow(RangeError)
  })

  it('5b B2 (cumulative): a call’s band max counts the month’s held calls at their full notional — the max rule and the min rule’s band cap — and a physical tonne never', () => {
    const call = { action: 'wait' as const, instrument: 'call' as const, delta: 0.5, lotT: 100, value: { restrict: false, pct: 0.5, restrictPct: 0.8 }, release: null, hedgeCeiling: null }
    // 10,000 t protected, 4,000 t of them the cover of 20,000 t of held calls at delta 0.2: at full delta the held calls
    // add 16,000 t more, so the room to the 85 % band max is 85,000 − 10,000 − 16,000 = 59,000 t.
    const held = { notionalT: 20_000, coverT: 4_000 }
    const max = policyClip(clipInput({ ...call, tonnes: 80_000, heldCalls: held }))
    expect(max.clips.filter(isBinding)).toEqual([
      {
        rule: 'max',
        before: 80_000,
        after: 59_000,
        reason: "the M3-4 band's maximum is 85 % of P50 (85,000 t of Mar-27) and 10,000 t are price-protected, the 20,000 t of calls already held counted at their full notional (16,000 t beyond the cover counted for them): at most 59,000 t more (the call: 59,000 t, 590 whole lots, 29,500 t of cover at delta 0.50)",
      },
    ])
    // The min rule's top-up stops at the same room: a 40 % band leaves 40,000 − 10,000 − 16,000 = 14,000 t (140 lots),
    // where the per-card room would let it reach 30,000 t.
    expect(policyClip(clipInput({ ...call, tonnes: 1_000, bandMaxPct: 40, heldCalls: held })).clips.filter(isBinding).map((c) => [c.rule, c.after])).toEqual([['min', 14_000]])
    expect(policyClip(clipInput({ ...call, tonnes: 1_000, bandMaxPct: 40 })).clips.filter(isBinding).map((c) => [c.rule, c.after])).toEqual([['min', 30_000]])
    // Held calls whose full notional fits the room change nothing.
    expect(policyClip(clipInput({ ...call, tonnes: 50_000, heldCalls: held }))).toEqual(policyClip(clipInput({ ...call, tonnes: 50_000 })))
    // A physical tonne is judged on the cover the ladder counts: the held calls never touch it.
    const physical = { ...call, instrument: 'physical_fixed' as const, delta: null, lotT: null }
    expect(policyClip(clipInput({ ...physical, tonnes: 80_000, heldCalls: held }))).toEqual(policyClip(clipInput({ ...physical, tonnes: 80_000 })))
    expect(() => policyClip(clipInput({ ...call, heldCalls: { notionalT: -1, coverT: 0 } }))).toThrow(RangeError)
    expect(() => policyClip(clipInput({ ...call, heldCalls: { notionalT: 10, coverT: Number.NaN } }))).toThrow(RangeError)
  })
})

// ---------------------------------------------------------------------------
// recommend.ts
// ---------------------------------------------------------------------------

describe('recommend (PURE, decision 6): score, action, instrument, tranches', () => {
  it('the demo shape: value +1, carry buy-deferred-paper −0.5 → S 0.5 → layer to target via CFR basis (lead 4); the BD:403 sentence', () => {
    const r = ok(recommend(input()))
    expect(r.detail).toMatchObject({ S: 0.5, sumW: 1.5, rule: 'layer', direction: 1, candidate: 'cfr_basis_fix_futures' })
    expect(r.detail.total).toBeCloseTo(1 / 3, 12)
    const rec = r.recommendation
    expect(rec).toMatchObject({ action: 'layer', instrument: 'cfr_basis_fix_futures', lead: 4, horizon: 5, score: 0.5, validation: 'untested', confidence: 'medium', policyVersion: 1, modeled: true })
    expect(rec.tonnes).toBeCloseTo(33_000, 6)
    expect(rec.tranches).toEqual({ count: 1, cadenceDays: 7, completeBy: '2026-11-19' })
    expect(rec.coverage).toEqual({ current: 52, target: 85, min: 70, max: 94, p10Cap: 94 })
    // Value (w 1) supports a layer, carry (w 0.5) contradicts it: 1 / 1.5 of the live weight agrees.
    expect(rec.agreementScore).toBeCloseTo(2 / 3, 12)
    // The strongest contradicting chip is carry's; validation names the missing strategy backtest.
    expect(rec.counterArgument).toBe('carry test — carry test: test')
    expect(rec.evidence.map((c) => [c.kind, c.label, c.stance])).toEqual([
      ['value', 'value test', 'supports'],
      ['seasonal', 'seasonal test', 'absent'],
      ['forecast', 'forecast test', 'absent'],
      ['carry', 'carry test', 'contradicts'],
      ['cot', 'cot test', 'absent'],
      ['coverage', 'Mar-27 price-protected', 'supports'],
      ['forecast', VALIDATION_CHIP_LABEL, 'absent'],
    ])
    expect(rec.evidence.at(-1)!.value).toBe('No strategy backtest yet')
    expect(rec.text).toBe('Layer in 33,000 t of Mar-27 corn (M+4) via CFR basis and fix futures in 1 tranche over 7 days; confidence medium; no expected saving vs ratable (no strategy backtest yet).')
    // The authority row: 33,000 t × 250 × 63.65 = ₱525 M → the CFO.
    expect(rec.requiredTier).toBe('cfo')
    expect(rec.clips.map((c) => c.rule)).toEqual(['authority', 'liquidity', 'margin'])
    expect(rec.tonnesRange[0]).toBeCloseTo(18_000, 6)
    expect(rec.tonnesRange[1]).toBeCloseTo(42_000, 6)
    expect(rec.provenance).toMatchObject({ asOf: AS_OF, modeled: true })
    expect(rec.provenance.note).toBe('S +0.50 over Σw 1.5 (total +0.33); gated: seasonal, forecast, cot')
  })

  it('an untested or a failed forecast cell gives no tilt (gated, out of Σ w); a promoted cell tilts and validates', () => {
    const failed = forecastSignal(ctxOf([gate(5, [{ method: 'theta', rrmse: 1.14, dmP: 0.016, n: 97 }])]), '2027-03')
    const untested = forecastSignal(ctxOf([gate(5, [{ method: 'ets', rrmse: 0.9, dmP: 0.05, n: 20 }])]), '2027-03')
    for (const [cellSignal, headline] of [
      [failed, 'No forecast tilt: futures wins at h5'],
      [untested, 'No forecast tilt: untested at h5'],
    ] as const) {
      const r = ok(recommend(input({ signals: { ...sig({ value: 1, carry: -1 }), forecast: cellSignal } })))
      expect(r.detail.components.find((c) => c.key === 'forecast')).toMatchObject({ score: null, gated: true })
      expect(r.detail).toMatchObject({ S: 0.5, sumW: 1.5 })
      expect(r.recommendation.validation).toBe('untested')
      const chip = r.recommendation.evidence.find((c) => c.kind === 'forecast' && c.label.startsWith('No forecast tilt'))!
      expect(chip).toMatchObject({ label: headline, value: 'Futures-implied (model not promoted)', stance: 'absent' })
      expect(r.recommendation.horizon).toBe(5)
    }
    // The calendar's forecast row: gated, scores null, the cell's reason.
    const cal = windowCalendar(['2027-03'], sig({ value: 1, carry: -1 }), [failed])
    expect(cal.components.find((c) => c.key === 'forecast')).toEqual({ key: 'forecast', label: 'Validated model tilt', weight: 1, scores: [null], gated: true, gateReason: 'futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins' })
    expect(cal.total[0]).toBeCloseTo(1 / 3, 12)
    // ets promoted at h5 with its live vintage: tilt (190 − 180) / σ joins S and the validation is the gate's.
    const allowed = forecastSignal(ctxOf([gate(5, [{ method: 'ets', rrmse: 0.9, dmP: 0.05, n: 97 }])], [liveRow('ets', 5, 190, qsOf(190, 170, 210)), liveRow('futures', 5, 180, qsOf(180, 160, 200))]), '2027-03')
    const tilt = 10 / (40 / (2 * Z90))
    const r = ok(recommend(input({ signals: { ...sig({ value: 1, carry: -1 }), forecast: allowed } })))
    expect(r.detail.S).toBeCloseTo(0.5 + tilt, 12)
    expect(r.detail.sumW).toBe(2.5)
    expect(r.recommendation.action).toBe('buy_now')
    expect(r.recommendation.validation).toBe('passed')
  })

  it('the action order: restrict at the max, restrict on value at target, buy_now at S ≥ 1, wait (top-up or 0 t) at S ≤ −1, layer, covered to target', () => {
    const at = (protectedT: number, s: RecommendSignals) => ok(recommend(input({ gap: coverageGap(cell({ priceProtectedT: protectedT })), signals: s })))
    const max = at(95_000, sig({ value: 1, cot: 1 }))
    expect(max.recommendation).toMatchObject({ action: 'restrict', tonnes: 0, instrument: 'none', tranches: { count: 0, cadenceDays: 0, completeBy: AS_OF }, tonnesRange: [0, 0] })
    expect(max.recommendation.text.startsWith('Hold the minimum on Mar-27 corn (M+4): cover is at or above the maximum (95 % of P50, max 94 %)')).toBe(true)
    expect(at(86_000, sig({ value: -1 })).recommendation).toMatchObject({ action: 'restrict', tonnes: 0 })
    expect(at(86_000, sig({ value: -1 })).detail.rule).toBe('value')
    const buy = at(52_000, sig({ value: 1, cot: 1 }))
    expect(buy.recommendation.action).toBe('buy_now')
    expect(buy.recommendation.tonnes).toBeCloseTo(42_000, 6)
    const topUp = at(52_000, sig({ seasonal: -1, carry: -1, cot: -1 }))
    expect(topUp.recommendation).toMatchObject({ action: 'wait', instrument: 'cfr_basis_fix_futures' })
    expect(topUp.recommendation.tonnes).toBeCloseTo(18_000, 6)
    expect(topUp.recommendation.text.startsWith('Wait on Mar-27 corn (M+4) but top up 18,000 t to the minimum via CFR basis and fix futures in 1 tranche over 7 days')).toBe(true)
    const lean = at(75_000, sig({ seasonal: -1, carry: -1, cot: -1 }))
    expect(lean.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(lean.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): the signals lean against buying (score −2.00)')).toBe(true)
    const layer = at(52_000, sig())
    expect(layer.recommendation.action).toBe('layer')
    expect(layer.detail).toMatchObject({ S: 0, sumW: 0, total: null })
    expect(layer.recommendation.agreementScore).toBe(0)
    expect(layer.recommendation.counterArgument).toBe('No live signal contradicts it, but 5 of 5 signals are gated (value, seasonal, forecast, carry, cot): value gated (test)')
    const covered = at(90_000, sig())
    expect(covered.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(covered.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): covered to target (90 % of P50, target 85 %)')).toBe(true)
    // A wait or a hold re-stances the chips: a positive value now contradicts the wait.
    expect(covered.recommendation.evidence.map((c) => c.stance)).toEqual(['absent', 'absent', 'absent', 'absent', 'absent', 'neutral', 'absent'])
    const contra = at(90_000, sig({ cot: 1 }))
    expect(contra.recommendation).toMatchObject({ action: 'wait', tonnes: 0 })
    expect(contra.recommendation.evidence[4].stance).toBe('contradicts')
    expect(contra.recommendation.counterArgument).toBe('cot test — cot test: test')
  })

  it('the instrument: physical within two months, carry’s hint beyond (build stock → physical), never a futures leg on a regulated line, the band checked', () => {
    const near = ok(recommend(input({ gap: coverageGap(cell({ month: '2027-01', monthsAhead: 2, bucket: 'M0-2', band: { minPct: 90, targetPct: 100, maxPct: 105, approver: 'desk' }, effectiveMinPct: 90 })) })))
    expect(near.recommendation).toMatchObject({ instrument: 'physical_fixed', lead: 2 })
    expect(ok(recommend(input({ signals: sig({ value: 1, carry: 1 }) }))).recommendation.instrument).toBe('physical_fixed')
    expect(ok(recommend(input({ signals: sig({ value: 1, carry: 0 }) }))).recommendation.instrument).toBe('cfr_basis_fix_futures')
    // Sugar: carry (ICE proxy) pushes a CFR basis contract, but the SRA line carries no futures leg.
    const sugar = ok(recommend(input({ line: 'sugar', signals: sig({ value: 1, carry: -1 }) })))
    expect(sugar.recommendation.instrument).toBe('physical_fixed')
    expect(sugar.recommendation.provenance.note).toContain('no CFR basis contract: Sugar carries no futures leg')
    // chooseInstrument directly: a band without physical_basis falls back to physical; none allowed → null.
    expect(chooseInstrument({ line: 'corn', lead: 6, allowed: ['physical_fixed'], carryHint: 'cfr_basis_fix_futures', wantsCall: false, overlay: undefined, bucket: 'M5-6' }).instrument).toBe('physical_fixed')
    expect(chooseInstrument({ line: 'corn', lead: 6, allowed: ['call', 'collar'], carryHint: null, wantsCall: false, overlay: undefined, bucket: 'M19-24' })).toMatchObject({ instrument: null })
    const custom = { ...P, ladder: { ...P.ladder, futures: P.ladder.futures.map((b) => (b.bucket === 'M3-4' ? { ...b, allowedInstruments: ['call' as const] } : b)) } }
    const none = ok(recommend(input({ policy: custom })))
    expect(none.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none', clips: [] })
    expect(none.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): the M3-4 band allows none of the instruments the engine proposes (allowed: call)')).toBe(true)
  })

  it('a wait’s top-up at a restrictive value asks for a call; a priced overlay makes it a call on the derivative ladder, a refused one keeps the lead rule', () => {
    const s = sig({ value: -1, carry: -1 })
    const first = ok(recommend(input({ signals: s })))
    expect(first.detail.rule).toBe('wait_topup')
    expect(first.detail.callWanted!.tonnes).toBeCloseTo(18_000, 6)
    expect(first.recommendation.instrument).toBe('cfr_basis_fix_futures')
    expect(first.recommendation.provenance.note).toContain('no call: no option overlay priced')
    const priced = optionOverlay({
      commodity: 'corn',
      deliveryMonth: '2027-03',
      asOf: AS_OF,
      root: 'ZC',
      contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' },
      settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
      strike: { ok: true, strikeUsdT: 173.8, contractPriceUsdT: 223.8, basisUsdT: 50, basisNote: 'test basis', origin: 'US', policyVersion: 1, budgetId: 'B-TEST', budgetSetAt: '2026-11-10T17:03:17Z' },
      sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
      rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
      tonnes: 18_000,
      usdPhp: 63.65,
    })
    expect(priced.priced).toBe(true)
    const call = ok(recommend(input({ signals: s, overlay: priced })))
    expect(call.recommendation).toMatchObject({ action: 'wait', instrument: 'call' })
    expect(call.detail.ladder).toBe('derivative')
    expect(call.recommendation.evidence.find((c) => c.label === 'Cap-at-budget call (ZCH27)')).toMatchObject({ kind: 'value', stance: 'neutral', modeled: true })
    expect(call.recommendation.text).toContain('via a cap-at-budget call')
    const refused = ok(recommend(input({ signals: s, overlay: { priced: false, commodity: 'corn', deliveryMonth: '2027-03', asOf: AS_OF, reason: 'no budget futures leg for corn 2027-03: no budget for corn 2027-03' } })))
    expect(refused.recommendation.instrument).toBe('cfr_basis_fix_futures')
    expect(refused.recommendation.provenance.note).toContain('no call: no budget futures leg for corn 2027-03: no budget for corn 2027-03')
  })

  it('options program: a structure picked by the service makes a layer a collar (net delta, sold put margined) or a call — a cap that buys no grain, untested, never high confidence', () => {
    // Budget leg 190 USD/t above the 181.6 forward: a zero-cost collar exists.
    const priced = optionOverlay({
      commodity: 'corn',
      deliveryMonth: '2027-03',
      asOf: AS_OF,
      root: 'ZC',
      contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-02-19' },
      settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
      strike: { ok: true, strikeUsdT: 190, contractPriceUsdT: 240, basisUsdT: 50, basisNote: 'test basis', origin: 'US', policyVersion: 1, budgetId: 'B-TEST', budgetSetAt: '2026-11-10T17:03:17Z' },
      sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
      rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
      tonnes: 15_000,
      usdPhp: 63.65,
    })
    if (!priced.priced) throw new Error(priced.reason)
    expect(priced.collar).not.toBeNull()
    expect(priced.collar!.netDelta).toBeGreaterThan(priced.delta)
    expect(priced.collar!.netDelta).toBeLessThanOrEqual(1)
    expect(Math.abs(priced.collar!.netPremium.usdT)).toBeLessThan(1e-3) // zero-cost by construction
    const layerFirst = ok(recommend(input({})))
    expect(layerFirst.detail.rule).toBe('layer')
    const collar = ok(recommend(input({ overlay: priced, structure: 'collar' })))
    expect(collar.recommendation).toMatchObject({ action: 'layer', instrument: 'collar', validation: 'untested', expectedSavingVsRatablePhpPerT: null, worstCasePhpPerT: null })
    expect(collar.recommendation.confidence).not.toBe('high')
    expect(collar.detail.ladder).toBe('derivative')
    expect(collar.detail.call!.delta).toBeCloseTo(priced.collar!.netDelta, 12)
    expect(collar.detail.coverT).toBeCloseTo(priced.collar!.netDelta * collar.recommendation.tonnes, 6)
    expect(collar.recommendation.text).toMatch(/^Cap the price of Mar-27 corn \(M\+4\): .* via a zero-cost collar on .* lots at delta .*; the physical tonnes are bought later on basis/)
    expect(collar.recommendation.evidence.find((c) => c.label === 'Zero-cost collar (ZCH27)')!.value).toContain('the sold put is margined')
    expect(collar.recommendation.provenance.note).toContain('options are not in the decision backtest yet')
    const call = ok(recommend(input({ overlay: priced, structure: 'call' })))
    expect(call.recommendation).toMatchObject({ instrument: 'call', validation: 'untested' })
    expect(call.detail.call!.delta).toBeCloseTo(priced.delta, 12)
    // A collar asked for where no put strike exists falls back to the lead rule, said.
    const noPut = ok(recommend(input({ overlay: { ...priced, collar: null }, structure: 'collar' })))
    expect(noPut.recommendation.instrument).toBe('cfr_basis_fix_futures')
    expect(noPut.recommendation.provenance.note).toContain('no collar: no zero-cost put strike')
  })

  it('tranches by parcel (1..10), the blackout start, the size range; months without a requirement are not recommended', () => {
    // 850,000 t is 28 parcels of corn: clamped to 10 tranches.
    const r = ok(recommend(input({ gap: coverageGap(cell({ r50: 1_000_000, r10: 940_000, priceProtectedT: 0 })), notional: null })))
    expect(r.recommendation.tonnes).toBeCloseTo(850_000, 6)
    expect(r.recommendation.tranches).toEqual({ count: 10, cadenceDays: 7, completeBy: '2027-01-21' })
    expect(PARCEL_T).toMatchObject({ corn: 30_000, milling_wheat: 25_000, feed_wheat: 25_000, soymeal: 10_000, sugar: 5_000, molasses: 5_000, ethanol: 5_000, malt: 5_000 })
    const small = ok(recommend(input({ line: 'soymeal', gap: coverageGap(cell({ priceProtectedT: 83_000 })) })))
    expect(small.recommendation.tonnes).toBeCloseTo(2_000, 6)
    expect(small.recommendation.tranches.count).toBe(1)
    // A verified release in blackout: the tranches start the day after its UTC date.
    const held = ok(recommend(input({ release: { inBlackout: true, label: 'WASDE-678', releaseAt: '2026-12-10T17:00:00Z' } })))
    expect(held.recommendation.tranches).toEqual({ count: 1, cadenceDays: 7, completeBy: '2026-12-18' })
    expect(held.detail.trancheStart).toBe('2026-12-11')
    expect(held.recommendation.clips.at(-1)).toMatchObject({ rule: 'release_blackout' })
    expect(held.recommendation.text).toContain('in 1 tranche over 7 days starting after WASDE-678 (from 2026-12-11)')
    expect(recommend(input({ gap: coverageGap(cell({ r50: 0, r10: 0, band: null, p10CapPct: null, effectiveMinPct: null, effectiveMaxPct: null, status: 'no_requirement' })) }))).toEqual({ ok: false, month: '2027-03', reason: 'no requirement for Mar-27' })
  })

  it('confidence high only with three supporting chips, an allowed tilt and a saving CI above 0; validation and the sentence read the strategy backtest', () => {
    const passing = strategyBacktestRead({ run: { id: 7, asOf: '2026-11-11' }, results: [btRow({ savingPhpPerT: { mean: 420, ciLo: 110, ciHi: 950 }, permutation: { pValue: 0.03, nullMean: 40, null95: 410, nShifts: 127 } })] }, NO_STRATEGY_BACKTEST)
    expect(passing).toMatchObject({ status: 'passed', runId: 7, saving: { mean: 420, ciLo: 110, ciHi: 950, n: 76 }, worst12m: -1_300, pValue: 0.03, text: 'Strategy backtest: saving vs ratable PHP 420/t, CI 110…950, p 0.03' })
    const s = { ...sig({ value: 1, seasonal: 1, carry: -1 }), forecast: { ...comp('forecast', 0.2), h: 5, allowed: true, gateStatus: 'passed' as const } }
    const high = ok(recommend(input({ signals: s, backtest: passing })))
    expect(high.recommendation).toMatchObject({ confidence: 'high', validation: 'passed' })
    // Without the tilt the same evidence is medium, and validation is the strategy backtest's.
    expect(ok(recommend(input({ signals: sig({ value: 1, seasonal: 1, carry: -1 }), backtest: passing }))).recommendation).toMatchObject({ confidence: 'medium', validation: 'passed' })
    // A CI that includes 0 never reads high.
    const failing = strategyBacktestRead({ run: { id: 8, asOf: '2026-11-11' }, results: [btRow()] }, NO_STRATEGY_BACKTEST)
    expect(failing).toMatchObject({ status: 'failed', text: 'Strategy backtest: no significant saving vs ratable (p 0.31)' })
    const buy = ok(recommend(input({ signals: { ...s, cot: comp('cot', 1) }, backtest: failing })))
    expect(buy.recommendation).toMatchObject({ action: 'buy_now', confidence: 'medium', validation: 'passed', expectedSavingVsRatablePhpPerT: { mean: 420, ciLo: -110, ciHi: 950, n: 76 }, worstCasePhpPerT: -1_300 })
    expect(buy.recommendation.text).toBe('Buy 42,000 t of Mar-27 corn (M+4) via CFR basis now and fix futures in 1 tranche over 7 days; confidence medium; expected saving vs ratable PHP 420/t (CI −110…+950, n=76); worst case −PHP 1,300/t.')
    expect(ok(recommend(input({ backtest: failing }))).recommendation.validation).toBe('failed')
    // A strategy backtest without a ladder_model row, and the explicit state of a line without one.
    expect(strategyBacktestRead({ run: { id: 9, asOf: '2026-11-11', summary: { reason: 'No decision backtest: test' } }, results: [] }, NO_STRATEGY_BACKTEST)).toMatchObject({ status: 'untested', runId: 9, text: 'No decision backtest: test' })
    expect(noBacktestReason('corn')).toBe('No strategy backtest yet')
    expect(noBacktestReason('feed_wheat')).toBe('No strategy backtest yet')
    expect(noBacktestReason('malt')).toBe('No decision backtest: cash-only / regulated line (malt: no listed future, priced by supplier contract)')
    expect(noBacktestReason('sugar')).toBe('No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only)')
  })

  it('a month the gap reads exactly at its capped minimum is never topped up by a sliver (the clips judge tonnes at the gap’s own tolerance)', () => {
    // Min = max = 94 % (the P10 cap holds a 100/100/100 band), 5e-5 t under it: inside the gap's 1e-9 of P50.
    const capped = cell({ month: '2027-01', monthsAhead: 2, bucket: 'M0-2', band: { minPct: 100, targetPct: 100, maxPct: 100, approver: 'desk' }, effectiveMinPct: 94, effectiveMaxPct: 94, priceProtectedT: 94_000 - 5e-5, status: 'capped' })
    const g = coverageGap(capped)
    expect(g).toMatchObject({ belowMin: false, gapToMax: 0, minTopUpT: 0 })
    expect(ok(recommend(input({ gap: g, signals: sig({ value: 1, carry: -1 }) }))).recommendation).toMatchObject({ action: 'restrict', tonnes: 0, instrument: 'none', clips: [] })
    expect(policyClip(clipInput({ action: 'restrict', tonnes: 0, protectedT: 94_000 - 5e-5, r10: 94_000, effectiveMinPct: 94, bandMaxPct: 100, p10CapPct: 94, release: null }))).toMatchObject({ tonnes: 0, clips: [] })
  })

  it('windowScore: the weights over the non-gated components only', () => {
    expect(windowScore([comp('value', 1), comp('seasonal', null), comp('forecast', null), comp('carry', -1), comp('cot', 1)])).toMatchObject({ S: 1, sumW: 2, total: 0.5 })
    expect(windowScore([comp('value', null), comp('carry', null)])).toMatchObject({ S: 0, sumW: 0, total: null })
  })

  it('a size below the 1 t materiality floor is nothing to execute: never "Buy 0 t", never a throw on a band without a proposed instrument', () => {
    // 0.3 t under an 85 % target on 100 kt: the layer becomes the 0 t wait "covered to target", said in the note.
    const tiny = ok(recommend(input({ gap: coverageGap(cell({ priceProtectedT: 85_000 - 0.3 })) })))
    expect(tiny.detail.proposed.action).toBe('layer')
    expect(tiny.detail.proposed.tonnes).toBeCloseTo(0.3, 6)
    expect(tiny.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none', clips: [], tranches: { count: 0, cadenceDays: 0, completeBy: AS_OF } })
    expect(tiny.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): covered to target (85 % of P50, target 85 %); confidence')).toBe(true)
    expect(tiny.recommendation.provenance.note).toContain('the proposed 0.300 t is below the 1 t materiality floor: nothing to execute')
    // A buy of 0.0002 t (S ≥ 1 at the max) and a top-up of 0.5 t (S ≤ −1 at the minimum) are 0 t waits too.
    const atMax = ok(recommend(input({ gap: coverageGap(cell({ priceProtectedT: 94_000 - 0.0002 })), signals: sig({ value: 1, cot: 1 }) })))
    expect(atMax.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(atMax.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): covered to target')).toBe(true)
    const atMin = ok(recommend(input({ gap: coverageGap(cell({ priceProtectedT: 70_000 - 0.5 })), signals: sig({ seasonal: -1, carry: -1, cot: -1 }) })))
    expect(atMin.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none', clips: [] })
    expect(atMin.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): the signals lean against buying (score −2.00)')).toBe(true)
    // r50 300 t, 5e-7 t under target, a band that allows only calls: no throw, a 0 t wait.
    const custom = { ...P, ladder: { ...P.ladder, futures: P.ladder.futures.map((b) => (b.bucket === 'M3-4' ? { ...b, allowedInstruments: ['call' as const] } : b)) } }
    const sub = ok(recommend(input({ policy: custom, gap: coverageGap(cell({ r50: 300, r10: 282, priceProtectedT: 0.85 * 300 - 5e-7 })) })))
    expect(sub.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(sub.recommendation.text).not.toContain(' ;')
    // The clips leave 0.5 t of a 9,000 t buy (value at the restrict percentile: never above the target): the floor zeroes it, said.
    const s = { ...sig({ value: -1, seasonal: 1, cot: 1 }), forecast: { ...comp('forecast', 1), h: 5, allowed: true, gateStatus: 'passed' as const } }
    const clipped = ok(recommend(input({ signals: s, gap: coverageGap(cell({ priceProtectedT: 85_000 - 0.5 })) })))
    expect(clipped.detail.proposed.action).toBe('buy_now')
    expect(clipped.recommendation).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(clipped.recommendation.clips.map((c) => c.rule)).toEqual(['value_restrict'])
    expect(clipped.recommendation.clips[0].after).toBeCloseTo(0.5, 6)
    expect(clipped.recommendation.text.startsWith('Wait on Mar-27 corn (M+4): the policy clips take the proposed 9,001 t to 0 (value_restrict, the materiality floor)')).toBe(true)
    expect(clipped.recommendation.provenance.note).toContain('the clips leave 0.500 t, below the 1 t materiality floor: nothing to execute')
  })

  it('a seeded sweep keeps the card invariants: 0 t or at least 1 t, none iff 0 t, no dangling sentence, never a throw', () => {
    let a = 20261112
    const R = (): number => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)]
    let checked = 0
    for (let i = 0; i < 1_500; i++) {
      const r50 = pick([40, 300, 900, 30_000, 100_000])
      const anchor = pick([0, 0.7, 0.85, 0.94, R()])
      const noise = pick([0, 1e-12, -3e-10, 2e-9, -2e-9, 1e-6, -1e-6, 3e-6, -5e-3, 5e-3])
      const g = coverageGap(cell({ r50, r10: r50 * 0.94, priceProtectedT: Math.max(0, (anchor + noise) * r50) }))
      const sc = (): number | null => pick([null, -1, 0, 1])
      const res = recommend(input({ line: pick(['corn', 'soymeal', 'sugar', 'malt'] as const), gap: g, signals: sig({ value: sc(), seasonal: sc(), carry: sc(), cot: sc() }) }))
      if (!res.ok) continue
      const rec = res.recommendation
      checked++
      expect(rec.tonnes === 0 || rec.tonnes >= MIN_TONNES).toBe(true)
      expect(rec.instrument === 'none').toBe(rec.tonnes === 0)
      if (rec.action === 'buy_now' || rec.action === 'layer') expect(rec.tonnes).toBeGreaterThanOrEqual(MIN_TONNES)
      expect(rec.text).not.toMatch(/ ;| 0 t of|undefined|NaN/)
    }
    expect(checked).toBeGreaterThan(1_000)
  })

  it('a call is judged on the hedge ceiling as governance judges it: above it the card routes to the risk committee, said in the authority row', () => {
    const priced = optionOverlay({
      commodity: 'corn',
      deliveryMonth: '2027-03',
      asOf: AS_OF,
      root: 'ZC',
      contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' },
      settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
      strike: { ok: true, strikeUsdT: 173.8, contractPriceUsdT: 223.8, basisUsdT: 50, basisNote: 'test basis', origin: 'US', policyVersion: 1, budgetId: 'B-TEST', budgetSetAt: '2026-11-10T17:03:17Z' },
      sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
      rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
      tonnes: 18_000,
      usdPhp: 63.65,
    })
    if (!priced.priced) throw new Error('not priced')
    const s = sig({ value: -1, carry: -1 })
    // 5b B2: the 18,000 t top-up is 18,000 ÷ delta in whole lots (rounded up); with 20,000 t of derivatives already counted the month crosses 25 %.
    const lots = Math.ceil(18_000 / (priced.delta * lotTonnes('ZC')))
    const addedT = priced.delta * lots * lotTonnes('ZC')
    expect(20_000 + addedT).toBeGreaterThan(25_000)
    const over = ok(recommend(input({ signals: s, overlay: priced, derivativeT: 20_000 })))
    expect(over.recommendation).toMatchObject({ action: 'wait', instrument: 'call', requiredTier: 'risk_committee' })
    expect(over.recommendation.tonnes).toBeCloseTo(lots * lotTonnes('ZC'), 6)
    const pctText = (x: number): string => (Math.abs(x - Math.round(x)) < 0.05 ? fmtNum(x, 0) : fmtNum(x, 1))
    expect(over.detail.policyBreach).toContain(`hedge_ceiling in 2027-03: derivatives ${pctText((100 * (20_000 + addedT)) / 100_000)} % of P50 vs the 25 % ceiling (proposal) once this call's ${lots} lots`)
    expect(over.recommendation.clips.find((c) => c.rule === 'authority')!.reason).toContain('a policy breach routes to the Risk Committee whatever the size')
    // The sizing price of a call is its forward, kept on the detail.
    expect(over.detail.notional).toEqual({ priceUsdT: priced.forward.usdT, usdPhp: 63.65, label: 'the ZCH27 forward' })
    // Without derivatives counted the same call fits the ceiling (no breach); its own tonnes' notional decides the tier.
    const within = ok(recommend(input({ signals: s, overlay: priced })))
    const notional = lots * lotTonnes('ZC') * priced.forward.usdT * 63.65
    expect(within.recommendation).toMatchObject({ instrument: 'call', requiredTier: notional > 320e6 ? 'cfo' : 'treasury' })
    expect(within.detail.notionalPhp).toBeCloseTo(notional, 3)
    expect(within.detail.policyBreach).toBeNull()
    // A physical top-up is never judged on the hedge ceiling: 18,000 t × 250 × 63.65 = ₱286 M, the head's.
    const physical = ok(recommend(input({ signals: s, derivativeT: 90_000 })))
    expect(physical.recommendation).toMatchObject({ instrument: 'cfr_basis_fix_futures', requiredTier: 'head_procurement' })
    expect(physical.detail.policyBreach).toBeNull()
  })

  it('5b B2 callSize: the top-up ÷ delta in whole lots, rounded up; its own tonnes within the band max, its cover within the max; refused when no lot fits', () => {
    // 18,000 t of cover at delta 0.5 on 127 t lots: 283.46 → 284 lots.
    expect(callSize(18_000, 0.5, 127, { bandRoomT: 48_000, coverRoomT: 42_000 })).toEqual({ ok: true, size: { tonnes: 284 * 127, lots: 284, lotT: 127, delta: 0.5, coverT: 0.5 * 284 * 127, wantedT: 18_000, capped: null, maxTonnes: 377 * 127 } })
    // An exact number of lots is not rounded up a lot further.
    expect(callSize(6_350, 0.5, 127, { bandRoomT: null, coverRoomT: 42_000 })).toMatchObject({ ok: true, size: { lots: 100 } })
    // At delta 0.3 the top-up asks 473 lots; the band max holds the call's own tonnes to 377 lots, said.
    const band = callSize(18_000, 0.3, 127, { bandRoomT: 48_000, coverRoomT: 42_000 })
    expect(band).toMatchObject({ ok: true, size: { lots: 377, tonnes: 377 * 127, capped: `capped at the band max: the call's own ${fmtNum(377 * 127, 0)} t stay within the 48,000 t of room to it` } })
    if (band.ok) expect(band.size.coverT).toBeCloseTo(0.3 * 377 * 127, 9)
    // At delta 0.9 the cover's room binds first.
    expect(callSize(18_000, 0.9, 127, { bandRoomT: null, coverRoomT: 10_000 })).toMatchObject({ ok: true, size: { lots: Math.floor(10_000 / (0.9 * 127)), capped: 'capped at the max: its cover stays within the 10,000 t of room to it' } })
    // Not one lot: refused with the reason; a delta of 0 adds no cover.
    const none = callSize(18_000, 0.5, 127, { bandRoomT: 100, coverRoomT: 42_000 })
    expect(none.ok).toBe(false)
    if (!none.ok) expect(none.reason).toMatch(/^one lot \(127\.00 t, \d+ t of cover at delta 0\.50\) does not fit within the band max \(100 t of room\)$/)
    const noCover = callSize(18_000, 0.5, 127, { bandRoomT: null, coverRoomT: 50 })
    if (!noCover.ok) expect(noCover.reason).toMatch(/would take cover above the max \(50 t of room\)$/)
    expect(noCover.ok).toBe(false)
    expect(callSize(18_000, 0, 127, { bandRoomT: null, coverRoomT: 42_000 })).toEqual({ ok: false, reason: "the call's delta is 0.00: it adds no cover" })
  })

  it('5b B2: a call card is sized on its delta in whole lots and states both its tonnes and its delta-equivalent cover; capped at the band max it says so; no lot fits → the lead rule', () => {
    const priced = optionOverlay({
      commodity: 'corn',
      deliveryMonth: '2027-03',
      asOf: AS_OF,
      root: 'ZC',
      contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' },
      settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
      strike: { ok: true, strikeUsdT: 173.8, contractPriceUsdT: 223.8, basisUsdT: 50, basisNote: 'test basis', origin: 'US', policyVersion: 1, budgetId: 'B-TEST', budgetSetAt: '2026-11-10T17:03:17Z' },
      sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
      rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
      tonnes: 18_000,
      usdPhp: 63.65,
    }) as PricedOverlay
    const lotT = lotTonnes('ZC')
    const d = priced.delta
    const s = sig({ value: -1, carry: -1 })
    // 52 % protected, the minimum 70 %: 18,000 t of cover.
    const r = ok(recommend(input({ signals: s, overlay: priced })))
    const lots = Math.ceil(18_000 / (d * lotT))
    const rec = r.recommendation
    expect(rec).toMatchObject({ action: 'wait', instrument: 'call' })
    expect(rec.tonnes).toBeCloseTo(lots * lotT, 9)
    expect(r.detail.coverT).toBeCloseTo(d * lots * lotT, 9)
    expect(r.detail.coverT).toBeGreaterThanOrEqual(18_000)
    expect(r.detail.coverT).toBeLessThan(18_000 + d * lotT)
    expect(r.detail.call).toMatchObject({ lots, lotT, delta: d, capped: null })
    expect(r.detail.call!.wantedT).toBeCloseTo(18_000, 6)
    expect(rec.text.startsWith(`Wait on Mar-27 corn (M+4) but top up ${fmtNum(d * lots * lotT, 0)} t of cover to the minimum via a cap-at-budget call on ${fmtNum(lots * lotT, 0)} t (${lots} lots at delta ${fmtNum(d, 2)}) in `)).toBe(true)
    expect(rec.evidence.find((c) => c.label === 'Cap-at-budget call (ZCH27)')!.value.endsWith(`; ${lots} lots (${fmtNum(lots * lotT, 0)} t) count as ${fmtNum(d * lots * lotT, 0)} t of cover (delta-adjusted, as the ladder counts an option)`)).toBe(true)
    expect(rec.provenance.note).toContain(`call: ${lots} lots × ${fmtNum(lotT, 2)} t = ${fmtNum(lots * lotT, 0)} t at delta ${fmtNum(d, 2)}: ${fmtNum(d * lots * lotT, 0)} t of cover, as the ladder counts an option (5b B2)`)
    // Its size range is in the call's own tonnes: whole lots, the top the largest call whose cover stays within the 33,000 t to the target
    // (value restricts) and whose own tonnes stay within the band max (48,000 t of room).
    expect(rec.tonnesRange[0]).toBeCloseTo(rec.tonnes, 9)
    const top = Math.min(Math.floor(48_000 / lotT), Math.floor(33_000 / (d * lotT))) * lotT
    expect(rec.tonnesRange[1]).toBeCloseTo(Math.max(top, rec.tonnes), 9)
    expect(d * rec.tonnesRange[1]).toBeLessThanOrEqual(33_000 + 1e-6)
    // Nothing protected: 70,000 t of cover asks more lots than the band max (100 % of P50) holds — capped, said.
    const bare = ok(recommend(input({ signals: s, overlay: priced, gap: coverageGap(cell({ priceProtectedT: 0 })) })))
    const held = Math.floor(100_000 / lotT)
    expect(bare.recommendation.tonnes).toBeCloseTo(held * lotT, 9)
    expect(bare.detail.call!.capped).toBe(`capped at the band max: the call's own ${fmtNum(held * lotT, 0)} t stay within the 100,000 t of room to it`)
    expect(bare.recommendation.text).toContain(`but top up ${fmtNum(d * held * lotT, 0)} t of cover of the 70,000 t to the minimum (capped at the band max: the call's own ${fmtNum(held * lotT, 0)} t stay within the 100,000 t of room to it) via a cap-at-budget call on ${fmtNum(held * lotT, 0)} t (${held} lots at delta ${fmtNum(d, 2)})`)
    // A band max 100 t above the cover: not one lot fits — the lead rule's instrument, said.
    const tight = ok(recommend(input({ signals: s, overlay: priced, bandMaxPct: 52.1 })))
    expect(tight.recommendation.instrument).toBe('cfr_basis_fix_futures')
    expect(tight.detail.call).toBeNull()
    expect(tight.recommendation.provenance.note).toMatch(/no call: one lot \(127\.01 t, \d+ t of cover at delta \d\.\d\d\) does not fit within the band max \(100 t of room\)/)
  })

  it('5b B2 (cumulative): a new call’s band-max room counts the month’s held calls at their full notional, the clips holding the same room — submitted or approved, the same card', () => {
    const priced = optionOverlay({
      commodity: 'corn',
      deliveryMonth: '2027-03',
      asOf: AS_OF,
      root: 'ZC',
      contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-03-12' },
      settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
      strike: { ok: true, strikeUsdT: 173.8, contractPriceUsdT: 223.8, basisUsdT: 50, basisNote: 'test basis', origin: 'US', policyVersion: 1, budgetId: 'B-TEST', budgetSetAt: '2026-11-10T17:03:17Z' },
      sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
      rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
      tonnes: 18_000,
      usdPhp: 63.65,
    }) as PricedOverlay
    const lotT = lotTonnes('ZC')
    const s = sig({ value: -1, carry: -1 })
    // An earlier call of 30,000 t at delta 0.16 awaits approval: 4,800 t of cover counted, nothing else protected.
    const held = { notionalT: 30_000, coverT: 4_800 }
    const submitted = coverageGapAt(cell({ priceProtectedT: 0 }), 4_800, 4_800, 0)
    const r = ok(recommend(input({ signals: s, overlay: priced, gap: submitted, heldCalls: held })))
    // The room to the 100 % band max: 100,000 − 4,800 counted − 25,200 more at full delta = 70,000 t → 551 whole lots;
    // the 65,200 t top-up asks more, so the call is capped there and says why.
    const room = 100_000 - 4_800 - (30_000 - 4_800)
    const lots = Math.floor(room / lotT)
    expect(Math.ceil(65_200 / (priced.delta * lotT))).toBeGreaterThan(lots)
    const rec = r.recommendation
    expect(rec).toMatchObject({ action: 'wait', instrument: 'call' })
    expect(rec.tonnes).toBeCloseTo(lots * lotT, 9)
    expect(held.notionalT + rec.tonnes).toBeLessThanOrEqual(100_000)
    // The min rule never tops the capped call back up past the same room (no binding clip on the card).
    expect(rec.clips.filter(isBinding)).toEqual([])
    expect(r.detail.call!.capped).toBe(`capped at the band max: the call's own ${fmtNum(lots * lotT, 0)} t stay within the 70,000 t of room to it, the 30,000 t of calls already held counted at their full notional`)
    expect(rec.text).toContain(`(capped at the band max: the call's own ${fmtNum(lots * lotT, 0)} t stay within the 70,000 t of room to it, the 30,000 t of calls already held counted at their full notional)`)
    expect(rec.provenance.note).toContain("calls already held for Mar-27: 30,000 t (4,800 t of cover counted), at their full notional against a new call's band max (5b B2, cumulative)")
    // The size range stays within the same room.
    expect(rec.tonnesRange[1]).toBeLessThanOrEqual(room)
    // Approved, the ladder counts the same cover itself: the same card.
    const approved = ok(recommend(input({ signals: s, overlay: priced, gap: coverageGap(cell({ priceProtectedT: 4_800, derivativeT: 4_800 })), heldCalls: held, derivativeT: 4_800 })))
    expect(approved.recommendation.tonnes).toBeCloseTo(rec.tonnes, 9)
    expect(approved.recommendation.clips.filter(isBinding)).toEqual([])
    // Without heldCalls the bound is per card: 749 lots, and the month's calls would pass the band max.
    const perCard = ok(recommend(input({ signals: s, overlay: priced, gap: submitted })))
    expect(perCard.recommendation.tonnes).toBeCloseTo(Math.floor(95_200 / lotT) * lotT, 9)
    expect(held.notionalT + perCard.recommendation.tonnes).toBeGreaterThan(100_000)
    // A physical card ignores the held calls (judged on the cover the ladder counts): the lead rule's top-up is the same.
    const physical = ok(recommend(input({ signals: s, gap: submitted, heldCalls: held })))
    expect(physical.recommendation).toMatchObject({ instrument: 'cfr_basis_fix_futures' })
    expect(physical.recommendation.tonnes).toBeCloseTo(65_200, 6)
    expect(() => recommend(input({ signals: s, overlay: priced, gap: submitted, heldCalls: { notionalT: Number.NaN, coverT: 0 } }))).toThrow(RangeError)
  })

  it('5b B1 (PURE): an allowed ICE No. 11 forecast tilt never drives a regulated purchase — gated with the B1 reason, the tilt kept on its chip, the validation the line’s backtest', () => {
    // ets promoted at h5, its P50 far above the strip: the tilt is +1.
    const allowed = forecastSignal(ctxOf([gate(5, [{ method: 'ets', rrmse: 0.9, dmP: 0.05, n: 97 }])], [liveRow('ets', 5, 230, qsOf(230, 210, 250)), liveRow('futures', 5, 180, qsOf(180, 160, 200))]), '2027-03')
    expect(allowed).toMatchObject({ allowed: true, gated: false, score: 1, tilt: 1, gateStatus: 'passed' })
    // A sugar month on the regulated 0 / 0 / 100 band, nothing protected: ungated, the tilt alone buys the P10 cap now.
    const sugarCell = cell({ band: { minPct: 0, targetPct: 0, maxPct: 100, approver: 'cfo' }, effectiveMinPct: 0, effectiveMaxPct: 94, priceProtectedT: 0, status: 'in_band', breaches: [] })
    const sugarCard = (forecast: RecommendSignals['forecast']) => ok(recommend(input({ line: 'sugar', gap: coverageGap(sugarCell), signals: { ...sig(), forecast }, notional: null, backtest: strategyBacktestRead(null, SUGAR_NO_BACKTEST) })))
    const ungated = sugarCard(allowed).recommendation
    expect(ungated).toMatchObject({ action: 'buy_now', score: 1, validation: 'passed' })
    expect(ungated.tonnes).toBeCloseTo(94_000, 6)
    // B1: gated with the reason, no tilt, the gate status the cell's own; the reading kept on the chip (decision 2's no-tilt shape).
    const gatedF = regulatedGate('sugar', allowed)
    expect(gatedF).toMatchObject({ allowed: false, gated: true, score: null, tilt: null, gateReason: REGULATED_WORLD_PRICE_REASON, gateStatus: allowed.gate!.status, method: 'ets', p50UsdT: 230 })
    expect(gatedF.chip).toEqual({ ...allowed.chip, label: `No forecast tilt: ${REGULATED_WORLD_PRICE_REASON}`, value: `${allowed.chip.value} — not scored`, stance: 'absent' })
    const r = sugarCard(gatedF).recommendation
    expect(r).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none', score: 0, validation: 'untested', confidence: 'low' })
    expect(r.evidence.find((c) => c.label === VALIDATION_CHIP_LABEL)!.value).toBe(SUGAR_NO_BACKTEST)
    // A cell the reader had gated keeps its own reason after the B1 one; molasses is gated too, corn never.
    const failed = forecastSignal(ctxOf([gate(5, [{ method: 'theta', rrmse: 1.14, dmP: 0.016, n: 97 }])]), '2027-03')
    expect(regulatedGate('molasses', failed)).toMatchObject({ gated: true, gateReason: REGULATED_WORLD_PRICE_REASON, gateStatus: 'failed', chip: { label: `No forecast tilt: ${REGULATED_WORLD_PRICE_REASON}`, value: 'Futures-implied (model not promoted) — futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins', stance: 'absent' } })
    expect(regulatedGate('corn', allowed)).toBe(allowed)
    expect(regulatedGate('feed_wheat', allowed)).toBe(allowed)
  })

  it('confidence medium needs a live weighted signal on the action’s side: coverage and substitution alone are low', () => {
    const subChip = (lean: number) => ({ chip: chipOf('substitution', 'Feed wheat ÷ corn landed (Mar-27)', lean), lean })
    // Carry leans against the layer and nothing weighted supports it: coverage + substitution support it, still low.
    const against = ok(recommend(input({ signals: sig({ value: 0, carry: -1 }), substitution: subChip(1) })))
    expect(against.recommendation).toMatchObject({ action: 'layer', agreementScore: 0, confidence: 'low' })
    expect(against.detail.supporting).toBe(2)
    // Value supports it: medium (the demo shape).
    expect(ok(recommend(input({ signals: sig({ value: 1, carry: -1 }), substitution: subChip(1) }))).recommendation.confidence).toBe('medium')
  })

  it('the unfixed basis tonnes of a month carry their own chip, counted as covered, never counted as support', () => {
    expect(unfixedBasisChip([], AS_OF)).toBeNull()
    const chip = unfixedBasisChip([{ contractId: 'CT-1', tonnes: 7_500 }, { contractId: 'CT-2', tonnes: 0 }], AS_OF)!
    expect(chip).toMatchObject({ kind: 'coverage', label: 'On basis, futures not fixed', value: '7,500 t (CT-1): counted as covered — fix their futures, do not buy the volume again', stance: 'neutral', modeled: false })
    // 52 % protected + 7.5 % on basis: the layer is 25,500 t, the chip on the card, the support count unchanged.
    const c = cell()
    const r = ok(recommend(input({ gap: coverageGapAt(c, c.priceProtectedT + 7_500, 0, 7_500), unfixedBasis: [{ contractId: 'CT-1', tonnes: 7_500 }] })))
    expect(r.recommendation.tonnes).toBeCloseTo(25_500, 6)
    expect(r.recommendation.evidence.find((e) => e.label === 'On basis, futures not fixed')).toMatchObject({ value: chip.value })
    expect(r.detail.supporting).toBe(2)
    // 5b B5: the coverage chip says the unfixed tonnes it counts.
    expect(r.recommendation.evidence.find((e) => e.label === 'Mar-27 price-protected')!.value).toBe('59.5 % of P50 100,000 t (target 85 %, min 70 %, max 94 %, 7,500 t on basis unfixed counted)')
  })

  it('5b B3: the validation reads the backtest with results; a newer run without results is said beside it on the chip', () => {
    const attempt = { run: { id: 12, asOf: '2026-11-20' }, reason: 'No decision backtest: no demand path' }
    const read = strategyBacktestRead({ run: { id: 8, asOf: '2026-11-11' }, results: [btRow()], latestAttempt: attempt }, NO_STRATEGY_BACKTEST)
    expect(read).toMatchObject({ status: 'failed', runId: 8, text: 'Strategy backtest: no significant saving vs ratable (p 0.31)', latestAttempt: { runId: 12, asOf: '2026-11-20', reason: 'No decision backtest: no demand path' } })
    expect(backtestAttemptText(read.latestAttempt!)).toBe('a newer strategy backtest (#12, as of 2026-11-20) stored no results: No decision backtest: no demand path')
    const r = ok(recommend(input({ backtest: read })))
    const v = r.recommendation.evidence.find((e) => e.label === VALIDATION_CHIP_LABEL)!
    expect(v.value).toBe('Strategy backtest: no significant saving vs ratable (p 0.31) · a newer strategy backtest (#12, as of 2026-11-20) stored no results: No decision backtest: no demand path')
    expect(r.recommendation).toMatchObject({ validation: 'failed', expectedSavingVsRatablePhpPerT: { mean: 420, n: 76 } })
    // Without an attempt, nothing is added; the read without one carries null.
    const plain = strategyBacktestRead({ run: { id: 8, asOf: '2026-11-11' }, results: [btRow()] }, NO_STRATEGY_BACKTEST)
    expect(plain.latestAttempt).toBeNull()
    expect(ok(recommend(input({ backtest: plain }))).recommendation.evidence.find((e) => e.label === VALIDATION_CHIP_LABEL)!.value).toBe('Strategy backtest: no significant saving vs ratable (p 0.31)')
    expect(strategyBacktestRead(null, NO_STRATEGY_BACKTEST).latestAttempt).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// service.ts (PURE parts)
// ---------------------------------------------------------------------------

describe('service helpers (PURE)', () => {
  it('awaitingByMonth: each submitted subject as the ladder will count it once approved — contracts but index by delivery month, buy hedges × delta, nothing else', () => {
    const contract = (id: string, status: Contract['status'], month: string, quantityT: number, approvalId: number | null, priceType: Contract['priceType'] = 'fixed') => ({ id, status, deliveryMonth: month, quantityT, priceType, approvalId })
    const hedge = (id: string, status: Hedge['status'], root: Hedge['root'], instrument: Hedge['instrument'], lots: number, linkedMonths: Hedge['linkedMonths'], approvalId: number | null, side: Hedge['side'] = 'buy', delta = 0.5) => ({ id, status, root, instrument, side, lots, delta, linkedMonths, approvalId })
    const m = awaitingByMonth(
      [
        contract('CT-1', 'submitted', '2027-03', 60_000, 12),
        contract('CT-2', 'approved', '2027-03', 9_999, 13),
        contract('CT-3', 'draft', '2027-04', 1, null),
        contract('CT-4', 'submitted', '2027-03', 5_000, 16, 'basis'),
        contract('CT-5', 'submitted', '2027-03', 4_000, 17, 'index'),
      ],
      [
        hedge('HG-1', 'submitted', 'ZC', 'option_call', 100, [{ month: '2027-03', share: 0.5 }, { month: '2027-05', share: 0.5 }], 14),
        hedge('HG-2', 'submitted', 'USDPHP', 'fx_forward', 1, [{ month: '2027-03', share: 1 }], 15),
        hedge('HG-3', 'submitted', 'ZC', 'futures', 50, [{ month: '2027-03', share: 1 }], 18, 'sell', 1),
      ],
    )
    expect([...m.keys()].sort()).toEqual(['2027-03', '2027-05'])
    const mar = m.get('2027-03')!
    // The basis contract counts in full (its fixed part as priced, its unfixed part as basis volume); index, sell and FX legs never.
    expect(mar.map((s) => [s.subjectId, s.approvalId])).toEqual([
      ['CT-1', 12],
      ['CT-4', 16],
      ['HG-1', 14],
    ])
    expect(mar[2].tonnes).toBeCloseTo(0.5 * 100 * lotTonnes('ZC') * 0.5, 9)
  })

  it('unfixedBasisByMonth: the counted basis and to-be-fixed contracts of each cell, less their fixations', () => {
    const cells = [
      { month: '2027-02', contractIds: ['CT-B', 'CT-F', 'CT-T'] },
      { month: '2027-03', contractIds: ['CT-X'] },
    ]
    const contracts = [
      { id: 'CT-B', priceType: 'basis' as const, quantityT: 50_000 },
      { id: 'CT-F', priceType: 'fixed' as const, quantityT: 9_000 },
      { id: 'CT-T', priceType: 'tbf' as const, quantityT: 3_000 },
      { id: 'CT-X', priceType: 'basis' as const, quantityT: 2_000 },
      { id: 'CT-N', priceType: 'basis' as const, quantityT: 7_000 },
    ]
    const m = unfixedBasisByMonth(cells, contracts, [
      { contractId: 'CT-B', tonnes: 30_000 },
      { contractId: 'CT-B', tonnes: 12_500 },
      { contractId: 'CT-X', tonnes: 2_100 },
    ])
    // CT-B 50,000 − 42,500; CT-T unfixed in full; CT-X over-fixed is 0; CT-N is not counted by the ladder.
    expect([...m.entries()]).toEqual([
      [
        '2027-02',
        [
          { contractId: 'CT-B', tonnes: 7_500 },
          { contractId: 'CT-T', tonnes: 3_000 },
        ],
      ],
    ])
  })

  it('heldCallsByMonth (5b B2, cumulative): bought calls submitted in every linked month, approved and open ones where the ladder counted them; sells, puts, futures and FX legs are not held calls', () => {
    const lotT = lotTonnes('ZC')
    const h = (id: string, status: Hedge['status'], over: Partial<Pick<Hedge, 'instrument' | 'root' | 'side' | 'lots' | 'delta' | 'linkedMonths'>> = {}) => ({
      id,
      status,
      instrument: 'option_call' as Hedge['instrument'],
      root: 'ZC' as Hedge['root'],
      side: 'buy' as Hedge['side'],
      lots: 100,
      delta: 0.25,
      linkedMonths: [
        { month: '2027-03', share: 0.5 },
        { month: '2027-04', share: 0.5 },
      ],
      ...over,
    })
    // The ladder counted HG-A (approved) and HG-O (open: an executed call) in March only, and an open sell in March.
    const cells = [
      { month: '2027-03', hedgeIds: ['HG-A', 'HG-O', 'HG-SELL'] },
      { month: '2027-04', hedgeIds: [] },
    ]
    const m = heldCallsByMonth(cells, [
      h('HG-S', 'submitted'),
      h('HG-A', 'approved'),
      h('HG-O', 'open', { lots: 40 }),
      h('HG-D', 'draft'),
      h('HG-C', 'closed'),
      h('HG-SELL', 'open', { side: 'sell' }),
      h('HG-P', 'submitted', { instrument: 'option_put' }),
      h('HG-F', 'submitted', { instrument: 'futures', delta: 1 }),
      h('HG-X', 'submitted', { instrument: 'fx_option', root: 'USDPHP' }),
      // A stored delta above 1 is clamped (never a throw that fails the line).
      h('HG-BAD', 'submitted', { delta: 1.7, linkedMonths: [{ month: '2027-04', share: 1 }] }),
    ])
    expect([...m.keys()].sort()).toEqual(['2027-03', '2027-04'])
    const mar = m.get('2027-03')!
    expect(mar.hedgeIds).toEqual(['HG-S', 'HG-A', 'HG-O'])
    // HG-S and HG-A: 50 lots each in March (share 0.5 of 100); HG-O: 20 (share 0.5 of 40) — at delta 0.25.
    expect(mar.notionalT).toBeCloseTo(120 * lotT, 9)
    expect(mar.coverT).toBeCloseTo(30 * lotT, 9)
    const apr = m.get('2027-04')!
    expect(apr.hedgeIds).toEqual(['HG-S', 'HG-BAD'])
    expect(apr.notionalT).toBeCloseTo(150 * lotT, 9)
    expect(apr.coverT).toBeCloseTo(112.5 * lotT, 9)
    expect(heldCallsByMonth(cells, []).size).toBe(0)
  })

  it('assertStrategyAsOf refuses a future or malformed as-of', () => {
    expect(assertStrategyAsOf('2026-11-12', '2026-11-12')).toBe('2026-11-12')
    expect(() => assertStrategyAsOf('2026-11-13', '2026-11-12')).toThrow(StrategyAsOfError)
    expect(() => assertStrategyAsOf('2026-02-30', '2026-11-12')).toThrow('as-of must be a calendar date')
  })
})

// ---------------------------------------------------------------------------
// runStrategy over a database
// ---------------------------------------------------------------------------

const bar =(symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })

/** Plan requirements of a line for 25 months from 2026-11 (P50 100 kt, P10 94 kt by default). */
function seedRequirements(line: ProcCommodityId, entityId: RequirementLine['entityId'], p50 = 100_000, p10 = 94_000, tag: RequirementLine['tag'] = 'live'): void {
  upsertRequirements(monthRange('2026-11', 25).map((month) => ({ id: `R-${line}-${month}`, entityId, commodity: line, month, scenario: 'base', source: 'plan', p10, p50, p90: p50 * 1.06, derivation: null, modelId: null, asOf: '2026-11-01', tag })))
}

/** ZC: five closes of each month's covering contract 2022-08 … 2026-10 (400 + months since 2022-11 by default), ZCZ26 411.5 and ZCH27 413.5 on 2026-11-11; CPI flat; USD/PHP. */
function seedCornMarket(level: (m: string) => number = (m) => 400 + monthsAhead('2022-11', m), z26 = 411.5, h27 = 413.5): void {
  const rows = []
  for (let m = '2022-08'; m <= '2026-10'; m = addMonths(m, 1)) {
    const symbol = contractSymbol('ZC', tradingCoverMonth('ZC', m))
    for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, level(m)))
  }
  rows.push(bar('ZCZ26', '2026-11-11', z26), bar('ZCH27', '2026-11-11', h27))
  upsertContractBars(rows)
  upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: CPI_SERIES, date: `${m}-01`, value: 300, source: 'fred' })))
  upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
}

/**
 * Any root: five closes of each month's covering contract 2022-08 … 2026-10 at `level(m)`, and on 2026-11-11 the
 * near (the covering contract of the as-of month) and far contracts of the carry pair; CPI flat; USD/PHP.
 */
function seedMarket(root: 'ZW' | 'SB', level: (m: string) => number, near: number, far: number): void {
  const rows = []
  for (let m = '2022-08'; m <= '2026-10'; m = addMonths(m, 1)) {
    const symbol = contractSymbol(root, tradingCoverMonth(root, m))
    for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, level(m)))
  }
  const pair = carryPair(root, AS_OF)
  rows.push(bar(contractSymbol(root, pair.near), '2026-11-11', near), bar(contractSymbol(root, pair.far), '2026-11-11', far))
  upsertContractBars(rows)
  upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: CPI_SERIES, date: `${m}-01`, value: 300, source: 'fred' })))
  upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
}

/** A Mar-2027 corn budget of 250 USD/t (the authority rule's sizing price for that month). */
function seedBudget(): void {
  upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 250, budgetPhpT: 250 * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-10T17:03:17Z', setBy: 'test', tag: 'live' }])
}

/** A Mar-2027 corn contract (draft, CFR basis over ZCH27 by default: the seam's cfr_basis_fix_futures draft). */
function contractRow(over: Partial<Contract> = {}): Contract {
  return {
    id: 'CT-TEST-B',
    entityId: 'bmeg',
    commodity: 'corn',
    supplierId: null,
    origin: 'US',
    loadPort: null,
    dischargePort: null,
    incoterm: 'CFR',
    quantityT: 30_000,
    tolerancePct: 0.05,
    shipmentStart: '2027-02-01',
    shipmentEnd: '2027-02-28',
    deliveryMonth: '2027-03',
    priceType: 'basis',
    currency: 'USD',
    fixedPrice: null,
    basis: 50,
    futuresRoot: 'ZC',
    futuresMonth: '2027-03',
    indexRef: null,
    fxRateLocked: null,
    quotaBucket: 'in',
    status: 'draft',
    approvalId: null,
    vessel: null,
    notes: null,
    tag: 'live',
    createdAt: '',
    updatedAt: '',
    ...over,
  }
}

/** A Mar-2027 ZC call (draft, 100 lots, delta 0.5). */
function hedgeRow(over: Partial<Hedge> = {}): Hedge {
  return {
    id: 'HG-TEST-1',
    entityId: 'bmeg',
    commodity: 'corn',
    instrument: 'option_call',
    root: 'ZC',
    contractMonth: '2027-03',
    side: 'buy',
    lots: 100,
    notionalUsd: null,
    price: 413.5,
    strike: 420,
    premium: 20,
    delta: 0.5,
    deltaSource: 'black76',
    tradeDate: '2026-11-12',
    counterparty: null,
    linkedMonths: [{ month: '2027-03', share: 1 }],
    status: 'draft',
    closePrice: null,
    closeDate: null,
    approvalId: null,
    executedVia: 'SMC',
    hedgeAccounted: false,
    docThresholdMet: null,
    ndfNoPreterminate: false,
    notes: null,
    tag: 'live',
    ...over,
  }
}

/**
 * A stored quant seasonality of SB.out (ICE No. 11, sugar's world reference): one long window 22 Nov → 7 Dec measured
 * on 2024 and 2025, its instrument walk-forward `status` — at the 2026-11-12 as-of it starts in 10 days.
 */
function sbSeasonality(status: 'passed' | 'failed'): SeasonalityDetail {
  const path = (year: number, at: Record<number, number>) => ({ year, points: Object.entries(at).map(([doy, value]) => ({ doy: Number(doy), value })) })
  const years = [2024, 2025]
  const window: SeasonalWindowView = {
    entryDoy: 326,
    exitDoy: 341,
    entryLabel: '22 Nov',
    exitLabel: '7 Dec',
    side: 'long',
    years: years.length,
    winRate: 1,
    avgPnl: 100,
    medianPnl: 100,
    tStat: 3,
    profitFactor: 999,
    avgMae: 0,
    avgMfe: 0,
    active: false,
    perYear: years.map((year) => ({ year, entryDate: dateOfDoy(year, 326), exitDate: dateOfDoy(year, 341), pnl: 1, mae: 0, mfe: 1 })),
  }
  return {
    id: 'SB.out',
    label: 'Sugar No. 11 outright',
    kind: 'outright',
    metal: 'sugar',
    unit: '%',
    originDoy: 1,
    monthTicks: [{ doy: 1, label: 'Jan' }],
    rebase: 'rebasePct',
    envelope: [{ doy: 2, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, mean: 0 }],
    current: path(2026, { 2: 0, 315: 2.5 }),
    perYear: [path(2024, { 2: 0, 326: 10, 341: 21 }), path(2025, { 2: 0, 326: 20, 341: 26 })],
    monthly: { basis: 'pct', years: [], cells: [], summary: [] },
    windows: [window],
    oos: { status, method: 'seasonal-window', reason: `test: walk-forward ${status}`, trades: 11, winRate: 0.8, avgPnl: 27.95, totalPnl: 307.5, sharpe: 1, tStat: 3, maxDrawdown: -100, pnlUnit: '$', yearly: [], regime: null },
    asOf: '2026-11-11',
    dataThrough: '2026-11-11',
    provenance: { source: 'test', asOf: '2026-11-11' },
  }
}

/** Store a quant seasonality as the quant engine does (quant_instruments). */
function seedSeasonality(detail: SeasonalityDetail): void {
  getDb().prepare(`INSERT INTO quant_instruments (id, metal, kind, label, run_id, detail, seasonality) VALUES (?, ?, 'outright', ?, 1, ?, ?)`).run(detail.id, detail.metal, detail.id, JSON.stringify({ asOf: detail.asOf }), JSON.stringify(detail))
}

const GOV_FX = { usdPhp: 63.65 }
const marchCard = (): StoredRecommendation => latestRecommendations('corn')!.recommendations.find((r) => r.deliveryMonth === '2027-03')!

/** The rows of a run without the per-run ids and stamps (determinism). */
const comparable = (rows: readonly StoredRecommendation[]) => rows.map((r) => ({ ...r, id: 0, runId: 0, createdAt: '', provenance: { ...r.provenance, source: r.provenance.source.replace(/#\d+/g, '#') } }))

describe('runStrategy (service.ts)', () => {
  beforeEach(() => {
    useTestDb()
  })
  afterEach(() => {
    failing.line = null
    failing.alert = null
  })

  it('a line that fails is marked failed outside the rolled-back transaction, holds no row, and the others still run', async () => {
    seedRequirements('corn', 'bmeg')
    seedRequirements('soymeal', 'bmeg', 50_000, 47_000)
    failing.line = 'corn'
    const logs: string[] = []
    const res = await runStrategy({ progress() {}, log: (m) => logs.push(m), runId: null }, { asOf: AS_OF, today: AS_OF, paths: 200 })
    const corn = res.lines.find((l) => l.line === 'corn')!
    expect(corn).toMatchObject({ status: 'failed', recommendations: 0, message: 'test: completeStrategyRun refused for corn' })
    const run = getStrategyRun(corn.runId!)!
    expect(run).toMatchObject({ status: 'failed', error: 'test: completeStrategyRun refused for corn', summary: null })
    expect(readRecommendations(corn.runId!)).toEqual([])
    expect(latestRecommendations('corn')).toBeNull()
    expect(res.lines.filter((l) => l.line !== 'corn').every((l) => l.status === 'succeeded')).toBe(true)
    expect(latestRecommendations('soymeal')!.recommendations).toHaveLength(12)
    expect(logs).toEqual(['corn: failed — test: completeStrategyRun refused for corn'])
    expect(res.summary).toContain('failed: corn (test: completeStrategyRun refused for corn)')
    // The artifact still carries the lines that ran.
    expect(Object.keys(res.artifact.byAsset)).toEqual(['soymeal'])
  })

  it('the release blackout is judged over the whole as-of day: the day before and the release day itself hold the tranches until the day after the release', async () => {
    ensureProcurement()
    const held = { inBlackout: true, label: 'WASDE-678', releaseAt: '2026-12-10T17:00:00Z' }
    expect(releaseBlackoutAt('2026-12-08').inBlackout).toBe(false)
    expect(releaseBlackoutAt('2026-12-09')).toEqual(held)
    // The release day: a run before 17:00Z (an intraday POST /run) must not start the tranches before it.
    expect(releaseBlackoutAt('2026-12-10')).toEqual(held)
    expect(releaseBlackoutAt('2026-12-11').inBlackout).toBe(false)
    seedRequirements('corn', 'bmeg')
    for (const asOf of ['2026-12-09', '2026-12-10']) {
      await runStrategy(NOOP, { asOf, today: asOf, line: 'corn', paths: 200 })
      const latest = latestRecommendations('corn')!
      expect(latest.run.asOf).toBe(asOf)
      expect((latest.run.summary as unknown as StrategyRunSummary).release).toEqual(held)
      const withTonnes = latest.recommendations.filter((r) => r.tonnes > 0)
      expect(withTonnes.length).toBeGreaterThan(0)
      for (const r of withTonnes) {
        expect(r.clips.at(-1)).toMatchObject({ rule: 'release_blackout', before: r.tonnes, after: r.tonnes })
        expect(r.clips.at(-1)!.reason).toContain('tranches start from 2026-12-11, after the release')
        expect(r.tranches.completeBy).toBe(new Date(Date.parse('2026-12-11T00:00:00Z') + r.tranches.count * 7 * 86_400_000).toISOString().slice(0, 10))
      }
    }
  })

  it('stores twelve recommendations M0..M11 for a line with requirements in one succeeded run, with its summary, CFaR and the artifact', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    seedBudget()
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(res.lines).toHaveLength(1)
    expect(res.lines[0]).toMatchObject({ line: 'corn', status: 'succeeded', recommendations: 12, trigger: 'value_trigger_buy' })
    const latest = latestRecommendations('corn')!
    expect(latest.run).toMatchObject({ kind: 'recommend', commodity: 'corn', asOf: AS_OF, status: 'succeeded', policyVersion: 1 })
    expect(latest.recommendations.map((r) => r.deliveryMonth)).toEqual(monthRange('2026-11', 12))
    expect(latest.recommendations.map((r) => r.lead)).toEqual(Array.from({ length: 12 }, (_, i) => i))
    // Value +1 (the 25th percentile) and carry −0.5 (ZCZ26 → ZCH27 pays less than storage): S 0.5, every month layers to its reachable target.
    expect(latest.recommendations.every((r) => r.score === 0.5 && r.action === 'layer')).toBe(true)
    expect(latest.recommendations.slice(0, 3).every((r) => r.instrument === 'physical_fixed')).toBe(true)
    expect(latest.recommendations.slice(3).every((r) => r.instrument === 'cfr_basis_fix_futures')).toBe(true)
    // Mar-2027 (M3-4: target 85 %): 85,000 t; sized at its 250 USD/t budget → ₱1.35 B → the CFO, named by the authority row.
    const mar = latest.recommendations.find((r) => r.deliveryMonth === '2027-03')!
    expect(mar.tonnes).toBeCloseTo(85_000, 6)
    expect(mar.requiredTier).toBe('cfo')
    expect(mar.clips.find((c) => c.rule === 'authority')!.reason).toContain('needs the CFO')
    expect(mar.evidence[0]).toMatchObject({ kind: 'value', stance: 'supports' })
    expect(mar.evidence[3]).toMatchObject({ kind: 'carry', stance: 'contradicts' })
    const summary = latest.run.summary as unknown as StrategyRunSummary
    expect(summary).toMatchObject({ line: 'corn', asOf: AS_OF, recommendations: 12, skipped: [], byAction: { buy_now: 0, layer: 12, wait: 0, restrict: 0 }, validation: { status: 'untested', text: 'No strategy backtest yet' } })
    expect(summary.headline).toMatchObject({ recommendationId: latest.recommendations[0].id, deliveryMonth: '2026-11', action: 'layer' })
    // What each card's tier was sized on is stored with the run (the seam and the views never recompute it).
    expect(summary.sizing.map((s) => s.month)).toEqual(monthRange('2026-11', 12))
    const marSizing = summary.sizing.find((s) => s.month === '2027-03')!
    expect(marSizing).toMatchObject({ ladder: 'physical', requiredTier: 'cfo', priceUsdT: 250, label: 'the budget known at the as-of', policyBreach: null })
    expect(marSizing.notionalPhp).toBeCloseTo(85_000 * 250 * marSizing.usdPhp!, 3)
    expect(summary.unfixedBasis).toEqual([])
    expect(summary.calendar.months).toEqual(monthRange('2026-11', 12))
    expect(summary.calendar.components.map((c) => [c.key, c.gated])).toEqual([
      ['value', false],
      ['seasonal', true],
      ['forecast', true],
      ['carry', false],
      ['cot', true],
    ])
    expect(summary.calendar.total.every((t) => t != null && Math.abs(t - 1 / 3) < 1e-12)).toBe(true)
    expect(summary.carry).toMatchObject({ verdict: 'buy_deferred_paper' })
    // CFaR before and after on the same seed and paths: the 85 kt of March priced at its budget leave the open book smaller.
    expect(summary.cfarState).toBe('ok')
    expect(summary.cfar).toMatchObject({ nPaths: 200, seed: 20261108 })
    expect(summary.cfar!.after!.cfar95Php).toBeLessThan(summary.cfar!.before.cfar95Php)
    expect(summary.cfar95Php).toBe(summary.cfar!.before.cfar95Php)
    const artifact = readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)!.data
    expect(artifact.asOf).toBe(AS_OF)
    expect(artifact.byAsset.corn).toMatchObject({ asOf: AS_OF, line: 'corn', deliveryMonth: '2026-11', action: 'layer', validation: 'untested', nextAction: { recommendationId: latest.recommendations[0].id }, cfar95Php: summary.cfar95Php })
    expect(artifact.byAsset.corn!.nextAction!.text).toBe(latest.recommendations[0].text)
    expect(artifact.byAsset.wheat).toBeUndefined()
  })

  it('is deterministic: two runs on one as-of store the same rows apart from ids and timestamps', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    seedBudget()
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const first = latestRecommendations('corn')!
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const second = latestRecommendations('corn')!
    expect(second.run.id).toBeGreaterThan(first.run.id)
    expect(comparable(second.recommendations)).toEqual(comparable(first.recommendations))
    const strip = (s: unknown) => {
      const { headline, ...rest } = s as StrategyRunSummary
      return { ...rest, headline: headline && { ...headline, recommendationId: 0 } }
    }
    expect(strip(second.run.summary)).toEqual(strip(first.run.summary))
    // The value trigger is refreshed in place, not raised twice.
    expect(openAlerts({ commodity: 'corn', kind: 'value_trigger_buy' })).toHaveLength(1)
  })

  it('nets a submitted subject out of its month (decision 20) and says so on the card', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    const base: Contract = {
      id: 'CT-TEST-001',
      entityId: 'bmeg',
      commodity: 'corn',
      supplierId: null,
      origin: 'US',
      loadPort: null,
      dischargePort: null,
      incoterm: 'FOB',
      quantityT: 30_000,
      tolerancePct: 0.05,
      shipmentStart: '2027-02-01',
      shipmentEnd: '2027-02-28',
      deliveryMonth: '2027-03',
      priceType: 'fixed',
      currency: 'USD',
      fixedPrice: 230,
      basis: null,
      futuresRoot: null,
      futuresMonth: null,
      indexRef: null,
      fxRateLocked: null,
      quotaBucket: 'in',
      status: 'draft',
      approvalId: null,
      vessel: null,
      notes: null,
      tag: 'live',
      createdAt: '',
      updatedAt: '',
    }
    upsertContract(base)
    const approval = submit({ subjectType: 'contract', subjectId: base.id, evidence: {} }, 'desk', { usdPhp: 63.65 }, { asOf: AS_OF })
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const mar = latestRecommendations('corn')!.recommendations.find((r) => r.deliveryMonth === '2027-03')!
    // 85 % of 100,000 t less the 30,000 t awaiting approval.
    expect(mar.tonnes).toBeCloseTo(55_000, 6)
    expect(mar.coverage.current).toBeCloseTo(30, 9)
    expect(mar.evidence.find((c) => c.label === 'Awaiting approval')).toMatchObject({ kind: 'coverage', value: `30,000 t (approval #${approval.id})`, stance: 'neutral' })
    expect(mar.evidence.find((c) => c.label === 'Mar-27 price-protected')!.value).toContain('30,000 t awaiting approval counted')
    const summary = latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary
    expect(summary.awaiting).toEqual([{ month: '2027-03', tonnes: 30_000, approvalIds: [approval.id] }])
    // The other months are untouched (Apr-2027 is M5-6: target 65 %).
    expect(latestRecommendations('corn')!.recommendations.find((r) => r.deliveryMonth === '2027-04')!.tonnes).toBeCloseTo(65_000, 6)
  })

  it('a CFR basis contract is never bought twice: netted while submitted, its unfixed tonnes counted once approved, its fixations moving them to price-protected', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    const run = () => runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    await run()
    expect(marchCard().tonnes).toBeCloseTo(85_000, 6)
    upsertContract(contractRow())
    const a = submit({ subjectType: 'contract', subjectId: 'CT-TEST-B', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    await run()
    expect(marchCard().tonnes).toBeCloseTo(55_000, 6)
    expect(marchCard().evidence.find((c) => c.label === 'Awaiting approval')!.value).toBe(`30,000 t (approval #${a.id})`)
    // Approved without a fixation: the ladder prices none of it, the engine still counts the volume, and says to fix its futures.
    expect(transition(a.id, 'approve', a.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    await run()
    const approved = marchCard()
    expect(approved.tonnes).toBeCloseTo(55_000, 6)
    expect(approved.coverage.current).toBeCloseTo(30, 9)
    expect(approved.evidence.find((c) => c.label === 'Awaiting approval')).toBeUndefined()
    expect(approved.evidence.find((c) => c.label === 'On basis, futures not fixed')).toMatchObject({ kind: 'coverage', stance: 'neutral', value: '30,000 t (CT-TEST-B): counted as covered — fix their futures, do not buy the volume again' })
    expect((latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).unfixedBasis).toEqual([{ month: '2027-03', tonnes: 30_000, contractIds: ['CT-TEST-B'] }])
    // 5b B5: the coverage chip says the unfixed tonnes its percent counts.
    expect(approved.evidence.find((c) => c.label === 'Mar-27 price-protected')!.value).toBe('30.0 % of P50 100,000 t (target 85 %, min 70 %, max 94 %, 30,000 t on basis unfixed counted)')
    // A 10,000 t fixation: priced by the ladder now, the rest still on basis — the same tonnes either way.
    addFixation({ contractId: 'CT-TEST-B', fixedAt: '2026-11-12T15:00:00Z', tonnes: 10_000, futuresPrice: 413.5, note: null })
    await run()
    expect(marchCard().tonnes).toBeCloseTo(55_000, 6)
    expect(marchCard().evidence.find((c) => c.label === 'On basis, futures not fixed')!.value.startsWith('20,000 t (CT-TEST-B)')).toBe(true)
    expect(marchCard().evidence.find((c) => c.label === 'Mar-27 price-protected')!.value).toBe('30.0 % of P50 100,000 t (target 85 %, min 70 %, max 94 %, 20,000 t on basis unfixed counted)')
  })

  it('a submitted call is netted delta-adjusted, as the ladder counts it once approved: the same tonnes on both sides of the approval', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    upsertHedge(hedgeRow())
    const a = submit({ subjectType: 'hedge', subjectId: 'HG-TEST-1', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    const netted = 0.5 * 100 * lotTonnes('ZC')
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(marchCard().tonnes).toBeCloseTo(85_000 - netted, 6)
    expect(marchCard().evidence.find((c) => c.label === 'Awaiting approval')!.value).toBe(`${fmtNum(netted, 0)} t (approval #${a.id})`)
    expect(transition(a.id, 'approve', a.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(marchCard().tonnes).toBeCloseTo(85_000 - netted, 6)
    expect(marchCard().evidence.find((c) => c.label === 'Awaiting approval')).toBeUndefined()
  })

  it('the card names the tier governance names for the seam-shaped call: a hedge-ceiling breach routes both to the risk committee', async () => {
    ensureProcurement()
    seedRequirements('corn', 'bmeg')
    // A flat 400 history and ZCZ26 at 600: value at the 100th percentile (restrict), so Mar-27 tops up to its minimum through a call.
    seedCornMarket(() => 400, 600, 610)
    // The budget leg (290 − 50 = 240 USD/t) sits at the forward (610 ¢/bu): this at-the-money call costs more than the 5 % premium limit on the seeded history's vol — allowed, these test the call's sizing.
    getDb().prepare("UPDATE proc_policy_versions SET policy = json_set(policy, '$.options.maxPremiumPct', 100) WHERE version = 1").run()
    // The policy row is stamped by SQLite's real clock; pin it to the test's as-of so the budget set a second later is known by then (as views.test.ts does).
    getDb().prepare('UPDATE proc_policy_versions SET set_at = ? WHERE version = 1').run(`${AS_OF}T00:00:00Z`)
    const setAt = new Date(Date.parse(`${listPolicyVersions()[0].setAt.replace(' ', 'T').replace(/Z?$/, 'Z')}`) + 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 290 }], fobUsdT: 290 } as never, setAt, setBy: 'test', tag: 'live' }])
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const mar = marchCard()
    expect(mar).toMatchObject({ action: 'wait', instrument: 'call', requiredTier: 'risk_committee' })
    // 5b B2: 70,000 t of cover ÷ delta asks more lots than the band max (100 % of P50: 100,000 t of room) holds — capped, said.
    const lotT = lotTonnes('ZC')
    const held = Math.floor(100_000 / lotT)
    expect(mar.tonnes).toBeCloseTo(held * lotT, 6)
    expect(mar.text).toContain(`of the 70,000 t to the minimum (capped at the band max: the call's own ${fmtNum(held * lotT, 0)} t stay within the 100,000 t of room to it) via a cap-at-budget call on ${fmtNum(held * lotT, 0)} t (${held} lots at delta `)
    expect(mar.clips.find((c) => c.rule === 'authority')!.reason).toContain('hedge_ceiling in 2027-03')
    const sizing = (latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).sizing.find((s) => s.month === '2027-03')!
    expect(sizing).toMatchObject({ ladder: 'derivative', requiredTier: 'risk_committee', label: 'the ZCH27 forward' })
    expect(sizing.policyBreach).toContain('vs the 25 % ceiling (proposal)')
    // The seam's draft (decision 12): whole lots of the card's tonnes at the overlay's delta, priced as the run priced it.
    const ov = optionOverlayFor('corn', '2027-03', AS_OF, { tonnes: mar.tonnes, usdPhp: governanceFx(AS_OF).usdPhp, policy: P, factors: estimateFactors(AS_OF) })
    if (!ov.priced) throw new Error(`overlay not priced: ${ov.reason}`)
    expect(sizing.delta).toBe(ov.delta)
    expect(sizing.coverT).toBeCloseTo(ov.delta * held * lotT, 6)
    expect(Math.max(1, Math.round(mar.tonnes / lotT))).toBe(held)
    upsertHedge(hedgeRow({ id: 'HG-TEST-CALL', lots: Math.max(1, Math.round(mar.tonnes / lotT)), price: ov.forward.quote, strike: ov.strike.quote, premium: ov.premium.quote, delta: ov.delta }))
    const approval = submit({ subjectType: 'hedge', subjectId: 'HG-TEST-CALL', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    expect(approval).toMatchObject({ requiredTier: mar.requiredTier, policyBreach: true })
    // The next run: the capped call is netted at its cover, the month still below its minimum. The band max of a call is
    // CUMULATIVE (5b B2): the held call counts at its full notional, so its 787 lots leave 46 t of room — not one lot —
    // and the lead rule tops up the rest of the minimum: the month's call tonnes never pass the band max.
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const second = marchCard()
    const awaitingCover = ov.delta * held * lotT
    expect(second).toMatchObject({ action: 'wait', instrument: 'cfr_basis_fix_futures' })
    expect(second.evidence.find((c) => c.label === 'Awaiting approval')!.value).toBe(`${fmtNum(awaitingCover, 0)} t (approval #${approval.id})`)
    expect(second.tonnes).toBeCloseTo(70_000 - awaitingCover, 6)
    expect(second.provenance.note).toContain(
      `no call: one lot (${fmtNum(lotT, 2)} t, ${fmtNum(ov.delta * lotT, 0)} t of cover at delta ${fmtNum(ov.delta, 2)}) does not fit within the band max (${fmtNum(100_000 - held * lotT, 0)} t of room, the ${fmtNum(held * lotT, 0)} t of calls already held counted at their full notional)`,
    )
    const heldRow = { month: '2027-03', notionalT: expect.closeTo(held * lotT, 6), coverT: expect.closeTo(awaitingCover, 6), hedgeIds: ['HG-TEST-CALL'] }
    expect((latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).heldCalls).toEqual([heldRow])
    // Approved (the risk committee: the breach routes there), the ladder counts the call itself: the same room, the same card.
    expect(transition(approval.id, 'approve', approval.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const third = marchCard()
    expect(third).toMatchObject({ action: 'wait', instrument: 'cfr_basis_fix_futures' })
    expect(third.tonnes).toBeCloseTo(second.tonnes, 6)
    expect(third.evidence.find((c) => c.label === 'Awaiting approval')).toBeUndefined()
    expect((latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).heldCalls).toEqual([heldRow])
  })

  it('5b B2 (cumulative): a partial earlier call — submitted, then approved — leaves a new call the band max less its full notional, the clips holding the same room', async () => {
    ensureProcurement()
    seedRequirements('corn', 'bmeg')
    // Value at the 100th percentile (restrict) and the curve under storage: S −1.5, a wait whose top-up goes through a call.
    seedCornMarket(() => 400, 600, 610)
    // The budget leg (290 − 50 = 240 USD/t) sits at the forward (610 ¢/bu): this at-the-money call costs more than the 5 % premium limit on the seeded history's vol — allowed, these test the call's sizing.
    getDb().prepare("UPDATE proc_policy_versions SET policy = json_set(policy, '$.options.maxPremiumPct', 100) WHERE version = 1").run()
    // The policy row is stamped by SQLite's real clock; pin it to the test's as-of so the budget set a second later is known by then (as views.test.ts does).
    getDb().prepare('UPDATE proc_policy_versions SET set_at = ? WHERE version = 1').run(`${AS_OF}T00:00:00Z`)
    const setAt = new Date(Date.parse(`${listPolicyVersions()[0].setAt.replace(' ', 'T').replace(/Z?$/, 'Z')}`) + 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 290 }], fobUsdT: 290 } as never, setAt, setBy: 'test', tag: 'live' }])
    // An earlier Mar-27 call of 100 lots at delta 0.5 (hedgeRow), awaiting approval: its cover is counted, its notional held.
    upsertHedge(hedgeRow())
    const a = submit({ subjectType: 'hedge', subjectId: 'HG-TEST-1', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    const lotT = lotTonnes('ZC')
    const heldT = 100 * lotT
    const room = 100_000 - heldT
    const lots = Math.floor(room / lotT + 1e-9)
    const run = () => runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    await run()
    const mar = marchCard()
    expect(mar).toMatchObject({ action: 'wait', instrument: 'call' })
    // Capped at the band max less the held call's full notional, said; the month's calls stay within the band max.
    expect(mar.tonnes).toBeCloseTo(lots * lotT, 6)
    expect(heldT + mar.tonnes).toBeLessThanOrEqual(100_000 + 1e-6)
    expect(mar.clips.filter(isBinding)).toEqual([])
    expect(mar.text).toContain(`(capped at the band max: the call's own ${fmtNum(lots * lotT, 0)} t stay within the ${fmtNum(room, 0)} t of room to it, the ${fmtNum(heldT, 0)} t of calls already held counted at their full notional)`)
    expect(mar.provenance.note).toContain(`calls already held for Mar-27: ${fmtNum(heldT, 0)} t (${fmtNum(0.5 * heldT, 0)} t of cover counted), at their full notional against a new call's band max (5b B2, cumulative)`)
    const heldRow = { month: '2027-03', notionalT: expect.closeTo(heldT, 6), coverT: expect.closeTo(0.5 * heldT, 6), hedgeIds: ['HG-TEST-1'] }
    expect((latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).heldCalls).toEqual([heldRow])
    // Approved, the ladder counts it (CoverageCell.hedgeIds): the same room, the same card.
    expect(transition(a.id, 'approve', a.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    await run()
    const after = marchCard()
    expect(after).toMatchObject({ action: 'wait', instrument: 'call' })
    expect(after.tonnes).toBeCloseTo(mar.tonnes, 6)
    expect(after.clips.filter(isBinding)).toEqual([])
    expect(after.evidence.find((c) => c.label === 'Awaiting approval')).toBeUndefined()
    expect((latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary).heldCalls).toEqual([heldRow])
  })

  it('5b B2: a call closes its top-up — sized on its delta, it is netted at its cover once submitted and counted the same once approved; the after CFaR adds its cover, not its tonnes', async () => {
    ensureProcurement()
    seedRequirements('corn', 'bmeg')
    // Value at the 100th percentile (restrict) and the curve under storage: S −1.5, a wait whose top-up goes through a call.
    seedCornMarket(() => 400, 600, 610)
    // The budget leg (290 − 50 = 240 USD/t) sits at the forward (610 ¢/bu): this at-the-money call costs more than the 5 % premium limit on the seeded history's vol — allowed, these test the call's sizing.
    getDb().prepare("UPDATE proc_policy_versions SET policy = json_set(policy, '$.options.maxPremiumPct', 100) WHERE version = 1").run()
    // The policy row is stamped by SQLite's real clock; pin it to the test's as-of so the budget set a second later is known by then (as views.test.ts does).
    getDb().prepare('UPDATE proc_policy_versions SET set_at = ? WHERE version = 1').run(`${AS_OF}T00:00:00Z`)
    const setAt = new Date(Date.parse(`${listPolicyVersions()[0].setAt.replace(' ', 'T').replace(/Z?$/, 'Z')}`) + 1_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: { route: 'import', steps: [{ key: 'contract_price', usdT: 290 }], fobUsdT: 290 } as never, setAt, setBy: 'test', tag: 'live' }])
    // 50,000 t of Mar-27 already fixed (approved): the top-up to the 70 % minimum is 20,000 t of cover.
    upsertContract(contractRow({ id: 'CT-TEST-F', priceType: 'fixed', fixedPrice: 230, basis: null, futuresRoot: null, futuresMonth: null, incoterm: 'FOB', quantityT: 50_000 }))
    const fixed = submit({ subjectType: 'contract', subjectId: 'CT-TEST-F', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    expect(transition(fixed.id, 'approve', fixed.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    const ov = optionOverlayFor('corn', '2027-03', AS_OF, { tonnes: 20_000, usdPhp: governanceFx(AS_OF).usdPhp, policy: P, factors: estimateFactors(AS_OF) })
    if (!ov.priced) throw new Error(`overlay not priced: ${ov.reason}`)
    const lotT = lotTonnes('ZC')
    const lots = Math.ceil(20_000 / (ov.delta * lotT))
    const coverT = ov.delta * lots * lotT
    cfarCalls.length = 0
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const mar = marchCard()
    expect(mar).toMatchObject({ action: 'wait', instrument: 'call' })
    expect(mar.tonnes).toBeCloseTo(lots * lotT, 6)
    expect(mar.text).toContain(`but top up ${fmtNum(coverT, 0)} t of cover to the minimum via a cap-at-budget call on ${fmtNum(lots * lotT, 0)} t (${lots} lots at delta ${fmtNum(ov.delta, 2)})`)
    // The 'after' CFaR adds the call's cover in March, never its tonnes (the ladder counts an option at delta).
    const [before, after] = cfarCalls.filter((c) => c.commodity === 'corn')
    const marchOf = (c: (typeof cfarCalls)[number]) => c.cells.find((x) => x.month === '2027-03')!.priceProtectedT
    expect(marchOf(after) - marchOf(before)).toBeCloseTo(coverT, 6)
    const summary = latestRecommendations('corn')!.run.summary as unknown as StrategyRunSummary
    expect(summary.sizing.find((s) => s.month === '2027-03')).toMatchObject({ ladder: 'derivative', delta: ov.delta, policyBreach: null })
    expect(summary.coverT).toBeCloseTo(summary.sizing.reduce((s, x) => s + (x.coverT ?? 0), 0), 6)
    expect(summary.coverT!).toBeLessThan(summary.tonnes)
    // The seam's draft: whole lots of the card's tonnes at the overlay's delta; governance names the card's tier.
    upsertHedge(hedgeRow({ id: 'HG-TEST-CALL', lots: Math.max(1, Math.round(mar.tonnes / lotT)), price: ov.forward.quote, strike: ov.strike.quote, premium: ov.premium.quote, delta: ov.delta }))
    const a = submit({ subjectType: 'hedge', subjectId: 'HG-TEST-CALL', evidence: {} }, 'desk', GOV_FX, { asOf: AS_OF })
    expect(a).toMatchObject({ requiredTier: mar.requiredTier, policyBreach: false })
    // Submitted: netted at its cover — the month reached its minimum, no second top-up.
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const next = marchCard()
    expect(next).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(next.evidence.find((c) => c.label === 'Awaiting approval')!.value).toBe(`${fmtNum(coverT, 0)} t (approval #${a.id})`)
    expect(next.coverage.current).toBeGreaterThanOrEqual(70)
    // Approved: the ladder counts it the same way — still no top-up.
    expect(transition(a.id, 'approve', a.requiredTier, { reason: null }, GOV_FX).state).toBe('approved')
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(marchCard()).toMatchObject({ action: 'wait', tonnes: 0, instrument: 'none' })
    expect(marchCard().coverage.current).toBeCloseTo(next.coverage.current, 9)
  })

  it('a backdated run never touches the live value triggers nor moves the artifact back, and says so', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    const now = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(now.lines[0]).toMatchObject({ trigger: 'value_trigger_buy', triggersNotSynced: null })
    const open = openAlerts({ commodity: 'corn' })
    expect(open.map((x) => x.kind)).toEqual(['value_trigger_buy'])
    const logs: string[] = []
    const past = await runStrategy({ progress() {}, log: (m) => logs.push(m), runId: null }, { asOf: '2026-09-15', today: AS_OF, line: 'corn', paths: 200 })
    const why = `left as they are: run #${past.lines[0].runId} (as of 2026-09-15) is older than the line's latest run #${now.lines[0].runId} (as of ${AS_OF})`
    expect(past.lines[0]).toMatchObject({ status: 'succeeded', trigger: null, triggerCreated: false, triggersResolved: 0, triggersNotSynced: why })
    expect(past.alerts).toEqual({ raised: 0, resolved: 0 })
    expect(past.summary.endsWith(` · value triggers not synced: corn (${why})`)).toBe(true)
    expect(past.summary).not.toContain('value triggers: none')
    expect(logs).toEqual([`corn: value triggers not synced — ${why}`])
    expect(openAlerts({ commodity: 'corn' })).toEqual(open)
    // The line's latest run, and so the artifact, stay today's.
    expect(latestRecommendations('corn')!.run.id).toBe(now.lines[0].runId)
    expect(past.artifact.asOf).toBe(AS_OF)
    const artifact = readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)!.data
    expect(artifact.asOf).toBe(AS_OF)
    expect(artifact.byAsset.corn!.asOf).toBe(AS_OF)
  })

  it('a value-trigger sync that throws leaves the run succeeded and is named in the summary, never as "none"', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    failing.alert = 'corn'
    const logs: string[] = []
    const res = await runStrategy({ progress() {}, log: (m) => logs.push(m), runId: null }, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(res.lines[0]).toMatchObject({ status: 'succeeded', recommendations: 12, trigger: null, triggersNotSynced: 'the sync failed: test: raiseAlert refused for corn' })
    expect(res.summary).toBe(`strategy as of ${AS_OF}: 1 of 1 line (12 recommendations) · value triggers not synced: corn (the sync failed: test: raiseAlert refused for corn)`)
    expect(logs).toEqual(['corn: value triggers not synced — the sync failed: test: raiseAlert refused for corn'])
    expect(openAlerts({ commodity: 'corn' })).toEqual([])
    expect(latestRecommendations('corn')!.recommendations).toHaveLength(12)
  })

  it('raises and resolves the two value-trigger kinds, line by line', () => {
    const value = (stance: ValueTriggerRead['stance'], pct: number | null, gated = false): ValueTriggerRead => ({
      stance,
      pct,
      gated,
      thresholds: { buyPct: 0.3, restrictPct: 0.8 },
      current: { price: 176.47, date: '2026-11-11', label: 'ZCZ26 settle', real: 0.588, cpiStamp: '2026-09-01' },
      window: { from: '2022-11', to: '2026-10', months: 48 },
    })
    const buy = syncValueTriggers('corn', value('buy', 0.271), { asOf: AS_OF, tag: 'live', runId: 1 })
    expect(buy).toEqual({ firing: 'value_trigger_buy', created: true, resolved: 0 })
    const open = openAlerts({ commodity: 'corn', kind: 'value_trigger_buy' })
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ dedupeKey: valueTriggerKey('value_trigger_buy', 'corn'), severity: 'watch', month: null })
    expect(open[0].dedupeKey).toBe('value_trigger_buy:corn:')
    expect(open[0].message).toBe('Yellow corn: ZCZ26 settle 176.47 USD/t on 2026-11-11 sits at the 27th percentile of the 48 months 2022-11 → 2026-10 in real terms — at or below the 30th: cover may go to the band maximum (value trigger, as of 2026-11-12)')
    // Another line's trigger is never touched by corn's sync.
    syncValueTriggers('milling_wheat', value('buy', 0.25), { asOf: AS_OF, tag: 'live' })
    expect(syncValueTriggers('corn', value('buy', 0.28), { asOf: AS_OF, tag: 'live' })).toEqual({ firing: 'value_trigger_buy', created: false, resolved: 0 })
    expect(syncValueTriggers('corn', value('restrict', 0.86), { asOf: AS_OF, tag: 'live' })).toEqual({ firing: 'value_trigger_restrict', created: true, resolved: 1 })
    expect(openAlerts({ commodity: 'corn' }).map((a) => a.kind)).toEqual(['value_trigger_restrict'])
    expect(syncValueTriggers('corn', value('neutral', 0.5), { asOf: AS_OF, tag: 'live' })).toEqual({ firing: null, created: false, resolved: 1 })
    expect(openAlerts({ commodity: 'corn' })).toEqual([])
    // A gated value (a stale store) judges nothing: an open trigger is resolved; a proxy (stance null) never alerts.
    syncValueTriggers('corn', value('buy', 0.2), { asOf: AS_OF, tag: 'live' })
    expect(syncValueTriggers('corn', value(null, null, true), { asOf: AS_OF, tag: 'live' })).toEqual({ firing: null, created: false, resolved: 1 })
    expect(syncValueTriggers('malt', value(null, 0.42, true), { asOf: AS_OF, tag: 'live' }).firing).toBeNull()
    expect(openAlerts({ commodity: 'milling_wheat' })).toHaveLength(1)
    expect(listAlerts({ commodity: 'corn' }).every((a) => a.resolvedAt != null)).toBe(true)
  })

  it('refuses a future as-of before anything is written; a line without requirements stores a succeeded run with no row', async () => {
    await expect(runStrategy(NOOP, { asOf: '2026-11-13', today: AS_OF })).rejects.toThrow(StrategyAsOfError)
    expect(listStrategyRuns()).toEqual([])
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'ethanol', paths: 200 })
    expect(res.lines[0]).toMatchObject({ line: 'ethanol', status: 'succeeded', recommendations: 0 })
    const run = getStrategyRun(res.lines[0].runId!)!
    const summary = run.summary as unknown as StrategyRunSummary
    expect(summary.skipped).toHaveLength(12)
    expect(summary.skipped[0]).toEqual({ month: '2026-11', reason: 'no requirement for Nov-26' })
    expect(summary.cfarState).toBe('unavailable')
    expect(latestRecommendations('ethanol')).toMatchObject({ recommendations: [] })
    expect(readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)!.data.byAsset.sugar).toBeUndefined()
  })

  it('every line runs on an empty database (the e2e shape): no throw, recommendations rest on the coverage gap alone', async () => {
    seedRequirements('corn', 'bmeg')
    seedRequirements('malt', 'smb', 10_000, 9_400)
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, paths: 200 })
    expect(res.lines.map((l) => l.status)).toEqual(Array(8).fill('succeeded'))
    const corn = latestRecommendations('corn')!.recommendations
    expect(corn).toHaveLength(12)
    expect(corn.every((r) => r.score === 0 && r.validation === 'untested' && r.confidence === 'low')).toBe(true)
    // Malt rests on its contract ladder: physical only, never a futures leg.
    const malt = latestRecommendations('malt')!.recommendations
    expect(malt).toHaveLength(12)
    expect(malt.every((r) => r.instrument === 'physical_fixed' || r.instrument === 'none')).toBe(true)
    expect(malt[0].evidence.find((c) => c.label === VALIDATION_CHIP_LABEL)!.value).toBe('No decision backtest: cash-only / regulated line (malt: no listed future, priced by supplier contract)')
    const artifact = readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)!.data
    expect(Object.keys(artifact.byAsset).sort()).toEqual(['barley', 'corn'])
    expect(res.summary.startsWith(`strategy as of ${AS_OF}: 8 of 8 lines`)).toBe(true)
  })

  it('takes the book’s tag: on an all-DEMO book the run, its recommendations and the value trigger are DEMO (a demo clear removes them together)', async () => {
    seedRequirements('corn', 'bmeg', 100_000, 94_000, 'DEMO')
    seedCornMarket()
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    expect(getStrategyRun(res.lines[0].runId!)!.tag).toBe('DEMO')
    expect(latestRecommendations('corn')!.recommendations.every((r) => r.tag === 'DEMO')).toBe(true)
    expect(getDb().prepare('SELECT tag FROM proc_alerts WHERE dedupe_key = ?').get(valueTriggerKey('value_trigger_buy', 'corn'))).toEqual({ tag: 'DEMO' })
  })

  it('runStrategyJob validates the params, refuses a future as-of and fails only when every line it ran failed', async () => {
    await expect(runStrategyJob(NOOP, { bogus: 1 })).rejects.toThrow(ZodError)
    await expect(runStrategyJob(NOOP, { paths: 5 })).rejects.toThrow(ZodError)
    await expect(runStrategyJob(NOOP, { asOf: '2999-01-01' })).rejects.toThrow(StrategyAsOfError)
    expect(listStrategyRuns()).toEqual([])
    seedRequirements('corn', 'bmeg')
    failing.line = 'corn'
    await expect(runStrategyJob(NOOP, { line: 'corn', paths: 200 })).rejects.toThrow('failed: corn (test: completeStrategyRun refused for corn)')
    failing.line = null
    await expect(runStrategyJob(NOOP, { line: 'ethanol', paths: 200 })).resolves.toMatch(/^strategy as of \d{4}-\d{2}-\d{2}: 1 of 1 line \(0 recommendations\)/)
  })

  it('reads its own line’s strategy backtest for validation, expected saving and worst case', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    const bt = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: 1 })
    insertStrategyBacktests(bt, [btRow()])
    completeStrategyRun(bt, { summary: {} })
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const rec = latestRecommendations('corn')!.recommendations[4]
    expect(rec).toMatchObject({ validation: 'failed', expectedSavingVsRatablePhpPerT: { mean: 420, ciLo: -110, ciHi: 950, n: 76 }, worstCasePhpPerT: -1_300 })
    expect(rec.evidence.find((c) => c.label === VALIDATION_CHIP_LABEL)).toMatchObject({ value: 'Strategy backtest: no significant saving vs ratable (p 0.31)', stance: 'neutral', source: `proc_strategy_backtests run #${bt} (2020-07 → 2026-10)` })
    expect(rec.text.endsWith('expected saving vs ratable PHP 420/t (CI −110…+950, n=76); worst case −PHP 1,300/t.')).toBe(true)
    // Feed wheat never reads corn's (or milling wheat's) backtest.
    expect(noBacktestReason('feed_wheat')).toBe(NO_STRATEGY_BACKTEST)
  })

  it('5b B3: the cards read the line’s latest backtest WITH results; a newer run that stored none is said beside the validation', async () => {
    seedRequirements('corn', 'bmeg')
    seedCornMarket()
    const good = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-10', params: {}, manifest: {}, policyVersion: 1 })
    insertStrategyBacktests(good, [btRow()])
    completeStrategyRun(good, { summary: {} })
    const lost = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: 1 })
    completeStrategyRun(lost, { summary: { reason: 'No decision backtest: no demand path' } })
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const latest = latestRecommendations('corn')!
    const rec = latest.recommendations[4]
    // The older run's rows still validate: failed (not untested), with its expected saving and worst case.
    expect(rec).toMatchObject({ validation: 'failed', expectedSavingVsRatablePhpPerT: { mean: 420, ciLo: -110, ciHi: 950, n: 76 }, worstCasePhpPerT: -1_300 })
    expect(rec.evidence.find((c) => c.label === VALIDATION_CHIP_LABEL)).toMatchObject({
      value: `Strategy backtest: no significant saving vs ratable (p 0.31) · a newer strategy backtest (#${lost}, as of 2026-11-11) stored no results: No decision backtest: no demand path`,
      source: `proc_strategy_backtests run #${good} (2020-07 → 2026-10)`,
    })
    const summary = latest.run.summary as unknown as StrategyRunSummary
    expect(summary.validation).toEqual({ status: 'failed', text: 'Strategy backtest: no significant saving vs ratable (p 0.31)', backtestRunId: good, latestAttempt: { runId: lost, asOf: '2026-11-11', reason: 'No decision backtest: no demand path' } })
    expect(latest.run.manifest).toMatchObject({ strategyBacktestRunId: good, strategyBacktestAttemptRunId: lost })
  })

  it('5b B1: an SRA-regulated line never acts on a world price — sugar’s live ICE No. 11 value, carry and COT are gated, its cards follow the coverage gap, no value trigger', async () => {
    expect(PROC_IDS.filter(isRegulatedLine)).toEqual(['sugar', 'molasses'])
    seedRequirements('sugar', 'smb')
    // SB rising 20 → 22.35 ¢/lb over 2022-11 … 2026-10; the near contract at 18 (the 0th percentile: buy), the far at 19 (the curve pays above storage).
    seedMarket('SB', (m) => 20 + 0.05 * monthsAhead('2022-11', m), 18, 19)
    // Not vacuous: ungated, the readers score value +1 and carry +1 — S 1.5, a buy now.
    const raw = { value: readValueSignal('sugar', AS_OF), carry: readCarrySignal('sugar', AS_OF), cot: readCotSignal('sugar', AS_OF) }
    expect(raw.value).toMatchObject({ gated: false, score: 1, stance: 'buy', pct: 0 })
    expect(raw.carry).toMatchObject({ gated: false, score: 1, verdict: 'build_stock' })
    expect(windowScore([raw.value, raw.carry, raw.cot]).S).toBe(1.5)
    // A sugar value trigger raised before B1 is resolved by the run, and none is raised.
    syncValueTriggers('sugar', raw.value, { asOf: AS_OF, tag: 'live' })
    expect(openAlerts({ commodity: 'sugar' }).map((a) => a.kind)).toEqual(['value_trigger_buy'])
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'sugar', paths: 200 })
    expect(res.lines[0]).toMatchObject({ status: 'succeeded', recommendations: 12, trigger: null, triggerCreated: false, triggersResolved: 1, triggersNotSynced: null })
    expect(openAlerts({ commodity: 'sugar' })).toEqual([])
    const latest = latestRecommendations('sugar')!
    // The cards follow the coverage gap: S 0 and the regulated 0 / 0 / 100 ladder covered to its 0 % target every month.
    expect(latest.recommendations.every((r) => r.score === 0 && r.action === 'wait' && r.tonnes === 0 && r.instrument === 'none')).toBe(true)
    const card = latest.recommendations[4]
    const chip = (kind: EvidenceChip['kind']) => card.evidence.find((c) => c.kind === kind)!
    expect(chip('value').stance).toBe('neutral')
    expect(chip('value').value.startsWith('0th percentile: ')).toBe(true)
    expect(chip('value').value.endsWith(` — not scored: ${REGULATED_WORLD_PRICE_REASON}`)).toBe(true)
    expect(chip('carry').stance).toBe('neutral')
    expect(chip('carry').value.endsWith(` — not scored: ${REGULATED_WORLD_PRICE_REASON}`)).toBe(true)
    // COT had no report: the B1 reason first, the reader's own after it.
    expect(chip('cot').stance).toBe('absent')
    expect(chip('cot').value.startsWith(`Not judged: ${REGULATED_WORLD_PRICE_REASON} (`)).toBe(true)
    // The seasonal windows and the forecast read ICE No. 11 too (no SB.out stored, no forecast run here): gated with the B1 reason first.
    expect(chip('seasonal')).toMatchObject({ stance: 'absent', value: `Not judged: ${REGULATED_WORLD_PRICE_REASON} (no quant seasonality for SB.out — run quant.recompute (Data Center → Jobs) or npm run quant:recompute)` })
    expect(chip('forecast')).toMatchObject({ label: `No forecast tilt: ${REGULATED_WORLD_PRICE_REASON}`, stance: 'absent' })
    expect(chip('forecast').value.startsWith('Futures-implied (model not promoted) — ')).toBe(true)
    const summary = latest.run.summary as unknown as StrategyRunSummary
    for (const key of ['value', 'seasonal', 'forecast', 'carry', 'cot'] as const) expect(summary.calendar.components.find((c) => c.key === key)).toMatchObject({ gated: true, gateReason: REGULATED_WORLD_PRICE_REASON, scores: Array(12).fill(null) })
    expect(summary.calendar.total.every((t) => t == null)).toBe(true)
    expect(summary.value).toEqual({ pct: 0, stance: null, gated: true, gateReason: REGULATED_WORLD_PRICE_REASON })
    expect(summary.carry).toBeNull()
    expect(latest.run.manifest.regulatedLine).toBe(`value, seasonal, forecast, carry and COT gated: ${REGULATED_WORLD_PRICE_REASON} (5b B1)`)
    // The gate itself: every other line's reads pass through untouched.
    for (const line of ['corn', 'feed_wheat', 'milling_wheat', 'soymeal', 'malt', 'ethanol'] as const) expect(regulatedGate(line, raw.value)).toBe(raw.value)
  })

  it('5b B1: nor its ICE No. 11 seasonal windows — a passed SB.out window that would buy the P10 cap of sugar now is gated with the B1 reason, the windows still listed', async () => {
    seedRequirements('sugar', 'smb')
    seedSeasonality(sbSeasonality('passed'))
    // Not vacuous: ungated, the window starting in 10 days scores +1 — S 1 on its own, a buy now.
    const raw = readSeasonalSignal('sugar', AS_OF)
    expect(raw).toMatchObject({ gated: false, score: 1, chip: { label: 'Buy before 22 Nov → 7 Dec', stance: 'supports' } })
    expect(raw.counting).toHaveLength(1)
    expect(windowScore([raw]).S).toBe(1)
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'sugar', paths: 200 })
    expect(res.lines[0]).toMatchObject({ status: 'succeeded', recommendations: 12, trigger: null })
    const latest = latestRecommendations('sugar')!
    // The cards follow the coverage gap: S 0, covered to the regulated 0 % target every month.
    expect(latest.recommendations.every((r) => r.score === 0 && r.action === 'wait' && r.tonnes === 0 && r.instrument === 'none')).toBe(true)
    const chip = latest.recommendations[0].evidence.find((c) => c.kind === 'seasonal')!
    expect(chip).toMatchObject({ label: 'Buy before 22 Nov → 7 Dec', stance: 'neutral' })
    expect(chip.value).toBe(`${raw.chip.value} — not scored: ${REGULATED_WORLD_PRICE_REASON}`)
    const summary = latest.run.summary as unknown as StrategyRunSummary
    expect(summary.calendar.components.find((c) => c.key === 'seasonal')).toMatchObject({ gated: true, gateReason: REGULATED_WORLD_PRICE_REASON, scores: Array(12).fill(null) })
    // The windows stay listed (the page draws them, with the instrument status); none counts.
    expect(summary.windows).toEqual(raw.windows)
    expect(summary.windows).toEqual([expect.objectContaining({ entryMonth: '2026-11', exitMonth: '2026-12', oos: 'passed' })])
    const gated = regulatedGate('sugar', raw)
    expect(gated).toMatchObject({ gated: true, score: null, gateReason: REGULATED_WORLD_PRICE_REASON, counting: [], windows: raw.windows, occurrences: raw.occurrences, oos: raw.oos })
    expect(gated.block).toEqual(raw.block)
    expect(regulatedGate('corn', raw)).toBe(raw)
  })

  it('5b B1: feed wheat keeps its ZW signals (ZW prices its landed cost) — scored, its value trigger raised', async () => {
    seedRequirements('feed_wheat', 'bmeg')
    seedMarket('ZW', (m) => 600 + monthsAhead('2022-11', m), 611.5, 613.5)
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'feed_wheat', paths: 200 })
    expect(res.lines[0]).toMatchObject({ status: 'succeeded', recommendations: 12, trigger: 'value_trigger_buy' })
    const latest = latestRecommendations('feed_wheat')!
    const summary = latest.run.summary as unknown as StrategyRunSummary
    expect(summary.value).toMatchObject({ gated: false, stance: 'buy', gateReason: null })
    expect(summary.calendar.components.find((c) => c.key === 'value')).toMatchObject({ gated: false, gateReason: null })
    expect(summary.carry).not.toBeNull()
    expect(latest.recommendations.every((r) => r.score === 0.5)).toBe(true)
    expect(latest.run.manifest.regulatedLine).toBeNull()
  })
})
