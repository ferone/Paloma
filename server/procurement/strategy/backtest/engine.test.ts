import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../../db/client.js'
import { upsertDailyBars } from '../../../db/repo.js'
import { upsertContractBars, upsertContracts, upsertMacro, type ContractBar, type ContractRow } from '../../../db/shared-repo.js'
import { publishedAtFor, type CotReport } from '../../../macro/cot.js'
import { upsertCotReports } from '../../../macro/cot-repo.js'
import { contractExpiry } from '../../../quant/universe/contracts.js'
import type { SeriesPoint } from '../../../quant/types/index.js'
import { DEFAULT_POLICY, addMonths, lotTonnes, monthEnd, monthOf, monthRange, monthsAhead, type FreightRoute, type RequirementLine } from '../../../../shared/procurement.js'
import { freightUsdT } from '../../../../shared/procurement/landedCost.js'
import { mulberry32 } from '../../../../shared/procurement/rng.js'
import type { EvidenceChip, SignalKey, StrategyBacktestResult } from '../../../../shared/procurement/strategy.js'
import { usdPerTonne } from '../../../../shared/universe.js'
import { tradingCoverMonth, type TargetBar } from '../../forecast/targets.js'
import { resolveLandedInput } from '../../landedCost.js'
import { contractSymbol } from '../../prices.js'
import { ensureProcurement, listFreightRoutes, upsertRequirements } from '../../repo.js'
import { EMPTY_REQUIREMENTS_NOTE } from '../../requirements.js'
import { cotPoints as cotPointsOf } from '../cot.js'
import { strategyBacktestRead, type RecommendSignals } from '../recommend.js'
import { latestStrategyBacktests, listStrategyRuns, readStrategyBacktests } from '../repo.js'
import { NO_STRATEGY_BACKTEST, StrategyAsOfError, noBacktestReason } from '../service.js'
import {
  BACKTEST_RUN_LINES,
  FORECAST_GATED_IN_BACKTEST,
  MIN_DELIVERY_MONTHS,
  backtestLine,
  backtestViewOf,
  pointInTimeSignals,
  runStrategyBacktest,
  seasonalFolds,
  type LineBacktestInput,
  type SeasonalFold,
  type StrategyBacktestSummary,
} from './engine.js'
import { PATH_LANES, buildLandedPath, landedPath, pathFxSeries, type LandedPath, type PathLane } from './paths.js'
import type { RegimeWindow } from './regimes.js'
import type { PriceGrid } from './strategies.js'

const AS_OF = '2026-11-12'
const H = 12
/** What the reader's states of a missing or too short ZC history name as their fix. */
const ZC_HISTORY_FIX = 'fill the ZC contract_bars history: npm run data:import-cf -- cf=<its data dir> roots=ZC (free) or npm run data:backfill -- roots=ZC schemas=ohlcv-1d (paid), each a dry run until confirm=yes'

// The failure paths of a line's run: createStrategyRun refuses the run of one named line; insertStrategyBacktests
// stores the rows, then throws inside the storing transaction (the rest of the strategy repository is real).
const failing = vi.hoisted(() => ({ create: null as string | null, insert: false }))
vi.mock('../repo.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../repo.js')>()
  return {
    ...mod,
    createStrategyRun: (input: Parameters<typeof mod.createStrategyRun>[0]) => {
      if (failing.create != null && input.commodity === failing.create) throw new Error(`test: createStrategyRun refused for ${failing.create}`)
      return mod.createStrategyRun(input)
    },
    insertStrategyBacktests: (runId: number, results: Parameters<typeof mod.insertStrategyBacktests>[1]) => {
      const n = mod.insertStrategyBacktests(runId, results)
      if (failing.insert) throw new Error('test: insertStrategyBacktests threw after storing the rows')
      return n
    },
  }
})

// ---------------------------------------------------------------------------
// Synthetic inputs
// ---------------------------------------------------------------------------

const chip = (kind: EvidenceChip['kind']): EvidenceChip => ({ kind, label: `${kind} (test)`, value: 'test', asOf: null, stance: 'neutral', modeled: false, source: 'test' })
const comp = <K extends SignalKey>(key: K, score: number | null) => ({ key, score, gated: score == null, gateReason: score == null ? `${key} gated (test)` : null, chip: chip(key) })
/** A month's signals: value scored `v` (stance from it), every other component gated (unless given). */
function month(v: number | null, o: { carry?: number | null; cot?: number | null; seasonal?: number | null } = {}): RecommendSignals {
  return {
    value: { ...comp('value', v), stance: v == null ? null : v === 1 ? 'buy' : v === -1 ? 'restrict' : 'neutral', pct: v == null ? null : v === 1 ? 0.1 : v === -1 ? 0.9 : 0.5 },
    seasonal: comp('seasonal', o.seasonal ?? null),
    forecast: { ...comp('forecast', null), h: null, allowed: false, gateStatus: 'untested' },
    carry: { ...comp('carry', o.carry ?? null), verdict: null, instrumentHint: null },
    cot: comp('cot', o.cot ?? null),
  }
}
const GATED = month(null)

function gridOf(from: string, n: number, landed: (i: number, h: number) => number, cost: (i: number) => number = () => 0): PriceGrid {
  const months = monthRange(from, n)
  return { months, landed: months.map((_, i) => Array.from({ length: H }, (_, k) => landed(i, k + 1))), costPhpT: months.map((_, i) => cost(i)) }
}

/** A seeded, non-periodic random walk of monthly levels. */
function walk(n: number, seed: number, step = 0.08): number[] {
  const r = mulberry32(seed)
  const out: number[] = []
  let p = 20_000
  for (let i = 0; i < n; i++) {
    p *= 1 + (r() - 0.5) * step
    out.push(p)
  }
  return out
}

const NO_REGIMES: RegimeWindow[] = []
function input(grid: PriceGrid, signals: RecommendSignals[], o: Partial<LineBacktestInput> = {}): LineBacktestInput {
  return { commodity: 'corn', asOf: AS_OF, policy: DEFAULT_POLICY, policyVersion: 1, grid, demand: (m) => 90_000 + 1_000 * Number(m.slice(5, 7)), signals, regimes: NO_REGIMES, modeledComponents: ['test leg: modeled'], options: { bootstrapDraws: 300 }, ...o }
}
const row = (results: StrategyBacktestResult[], s: StrategyBacktestResult['strategy']): StrategyBacktestResult => results.find((r) => r.strategy === s)!

/** The planted-signal line (header of the test): 72 decision months, a flat curve per month on a random walk, value = the sign of the next six months' mean move. */
const N_PLANT = 72
const LEVEL = walk(N_PLANT + 6, 2024)
const PLANTED: number[] = Array.from({ length: N_PLANT }, (_, i) => {
  const ahead = LEVEL.slice(i + 1, i + 7)
  return ahead.reduce((a, b) => a + b, 0) / ahead.length > LEVEL[i] ? 1 : -1
})
const plantedGrid = (): PriceGrid => gridOf('2015-01', N_PLANT, (i) => LEVEL[i])

// ---------------------------------------------------------------------------
// The S9-G gate properties (TODO S9-G)
// ---------------------------------------------------------------------------

describe('backtestLine (pure): the gate properties', () => {
  it('is deterministic: the same inputs give identical results, bootstrap and permutation included', async () => {
    const a = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v, { carry: v === 1 ? 0 : -1 }))))
    const b = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v, { carry: v === 1 ? 0 : -1 }))))
    expect(a.ok).toBe(true)
    expect(b).toEqual(a)
  })

  it('on a flat path ratable equals the landed cost exactly, and so does every strategy (no saving anywhere)', async () => {
    const out = await backtestLine(input(gridOf('2015-01', 40, () => 20_000), Array.from({ length: 40 }, () => month(1))))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    for (const r of out.results) {
      expect(r.achievedPhpPerT, r.strategy).toBe(20_000)
      expect(r.ratablePhpPerT).toBe(20_000)
      expect(r.savingPhpPerT).toEqual({ mean: 0, ciLo: 0, ciHi: 0 })
      expect(r.path.every((p) => p.achieved === 20_000 && p.ratable === 20_000)).toBe(true)
    }
    // With a transaction cost the landed cost carries it, tonne for tonne.
    const withCost = await backtestLine(input(gridOf('2015-01', 40, () => 20_000, () => 162.5), Array.from({ length: 40 }, () => GATED)))
    expect(withCost.ok && row(withCost.results, 'ratable').achievedPhpPerT).toBe(20_162.5)
  })

  it('perfect foresight is never beaten: per delivery month and over the period', async () => {
    const lv = walk(80, 77, 0.12)
    const g = gridOf('2015-01', 80, (i, h) => lv[i] * (1 + 0.004 * h), (i) => 150 + (i % 5))
    const r = mulberry32(8)
    const out = await backtestLine(input(g, Array.from({ length: 80 }, () => month(r() < 0.4 ? 1 : r() < 0.5 ? -1 : 0, { carry: r() < 0.5 ? -1 : 1 }))))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const pf = row(out.results, 'perfect_foresight')
    for (const x of out.results) {
      expect(pf.achievedPhpPerT, x.strategy).toBeLessThanOrEqual(x.achievedPhpPerT + 1e-9)
      expect(pf.savingPhpPerT.mean, x.strategy).toBeGreaterThanOrEqual(x.savingPhpPerT.mean - 1e-9)
      pf.path.forEach((p, j) => expect(p.achieved, `${x.strategy} ${p.month}`).toBeLessThanOrEqual(x.path[j].achieved + 1e-9))
    }
    expect(pf.pBeatRatable).toBe(1)
  })

  it('a planted signal (72 decision months, 49 shifts) gives p < 0.05; the same series with a scrambled signal does not', async () => {
    const planted = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v))))
    expect(planted.ok).toBe(true)
    if (!planted.ok) return
    const lm = row(planted.results, 'ladder_model')
    expect(planted.summary.decisionMonths).toBe(N_PLANT)
    expect(lm.permutation?.nShifts).toBe(N_PLANT - 23)
    expect(lm.permutation!.pValue).toBeLessThan(0.05)
    expect(lm.savingPhpPerT.mean).toBeGreaterThan(lm.permutation!.null95)
    expect(planted.summary.ladderModel).toMatchObject({ pValue: lm.permutation!.pValue, nShifts: N_PLANT - 23 })
    // Scrambled: the planted values in a seeded random order — no timing left.
    const r = mulberry32(31)
    const scrambled = [...PLANTED]
    for (let i = scrambled.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1))
      ;[scrambled[i], scrambled[j]] = [scrambled[j], scrambled[i]]
    }
    const noise = await backtestLine(input(plantedGrid(), scrambled.map((v) => month(v))))
    expect(noise.ok && row(noise.results, 'ladder_model').permutation!.pValue).toBeGreaterThanOrEqual(0.05)
    // p = (1 + #{null ≥ real}) / (1 + N): never 0, at most 1.
    expect(lm.permutation!.pValue).toBeGreaterThanOrEqual(1 / (1 + (N_PLANT - 23)))
  })

  it('a regime window’s delivery months are excluded from the saving ex-regime (and a window outside the period changes nothing)', async () => {
    const regimes: RegimeWindow[] = [
      { name: 'Test-2018', start: '2018-03-15', end: '2018-08-31', note: 'test' },
      { name: 'Before-2010', start: '2009-01-01', end: '2009-12-31', note: 'test' },
    ]
    const out = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v)), { regimes }))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const demand = (m: string): number => 90_000 + 1_000 * Number(m.slice(5, 7))
    const exOf = (r: StrategyBacktestResult, keep: (m: string) => boolean): number => {
      const kept = r.path.filter((p) => keep(p.month))
      return kept.reduce((s, p) => s + (p.ratable - p.achieved) * demand(p.month), 0) / kept.reduce((s, p) => s + demand(p.month), 0)
    }
    for (const r of out.results) {
      const [inside, before] = r.regimes
      expect(inside).toMatchObject({ name: 'Test-2018', months: 6 })
      expect(inside.savingExRegime!).toBeCloseTo(exOf(r, (m) => m < '2018-03' || m > '2018-08'), 6)
      expect(before).toMatchObject({ name: 'Before-2010', months: 0 })
      expect(before.savingExRegime!).toBeCloseTo(r.savingPhpPerT.mean, 6)
    }
    // Robust = passed and positive with each window and all of them removed.
    const lm = row(out.results, 'ladder_model')
    const passed = lm.savingPhpPerT.ciLo > 0 && lm.permutation!.pValue < 0.1
    expect(passed).toBe(true)
    expect(out.summary.savingExAllRegimesPhpT!).toBeCloseTo(exOf(lm, (m) => m < '2018-03' || m > '2018-08'), 6)
    expect(out.summary.regimeRobust).toBe(passed && out.summary.savingExAllRegimesPhpT! > 0 && lm.regimes[0].savingExRegime! > 0)
  })

  it('names the explicit state when the path holds fewer than 24 consecutive complete delivery months', async () => {
    const out = await backtestLine(input(gridOf('2015-01', 30, () => 20_000), Array.from({ length: 30 }, () => GATED)))
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.reason).toBe(`No decision backtest: needs at least ${MIN_DELIVERY_MONTHS} consecutive delivery months with a complete landed path and a demand — the longest run is 19 month(s) (2016-01 → 2017-07)`)
    expect(out.summary).toMatchObject({ reason: out.reason, period: null, deliveryMonths: 19, ladderModel: null, regimeRobust: null })
    const none = await backtestLine(input(gridOf('2015-01', 8, () => 20_000), Array.from({ length: 8 }, () => GATED)))
    expect(!none.ok && none.reason).toMatch(/no delivery month has its 12 decision months/)
  })
})

describe('backtestLine (pure): the rows, ladder_time against ladder_model, the ablation', () => {
  it('ladder_model takes ladder_time’s decisions when every signal is gated: every shift ties (p = 1)', async () => {
    const out = await backtestLine(input(plantedGrid(), Array.from({ length: N_PLANT }, () => GATED)))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const lt = row(out.results, 'ladder_time')
    const lm = row(out.results, 'ladder_model')
    expect(lm.path.map((p) => p.achieved)).toEqual(lt.path.map((p) => p.achieved))
    expect(lm.path.map((p) => p.coverage)).toEqual(lt.path.map((p) => p.coverage))
    expect(lm.permutation).toMatchObject({ pValue: 1, nShifts: N_PLANT - 23 })
    expect(out.summary.ablation).toEqual([])
    expect(out.summary.notes.some((n) => n.startsWith('no weighted signal was live'))).toBe(true)
    expect(out.summary.liveSignals).toEqual({ value: 0, seasonal: 0, forecast: 0, carry: 0, cot: 0 })
  })

  it('the ablation removes each live signal in turn: without the only live one, ladder_model is ladder_time', async () => {
    const out = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v, { cot: 0 }))))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const [value, cot] = out.summary.ablation
    expect(value).toMatchObject({ signal: 'value', liveMonths: N_PLANT })
    expect(value.savingWithoutPhpT).toBeCloseTo(row(out.results, 'ladder_time').savingPhpPerT.mean, 6)
    expect(value.upliftPhpT).toBeCloseTo(row(out.results, 'ladder_model').savingPhpPerT.mean - value.savingWithoutPhpT, 6)
    // COT is live (scored) but always 0: removing it changes nothing.
    expect(cot).toMatchObject({ signal: 'cot', liveMonths: N_PLANT, upliftPhpT: 0 })
  })

  it('fills every frozen field: the ratable row, the rolling figures, the path, the period', async () => {
    const out = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v))))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.results.map((r) => r.strategy)).toEqual(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'perfect_foresight'])
    const n = out.summary.deliveryMonths
    expect(out.summary.period).toEqual({ from: '2016-01', to: addMonths('2016-01', n - 1) })
    expect(monthsAhead(out.summary.period!.from, out.summary.period!.to) + 1).toBe(n)
    const rat = row(out.results, 'ratable')
    expect(rat).toMatchObject({ savingPhpPerT: { mean: 0, ciLo: 0, ciHi: 0 }, pBeatRatable: null, worst12m: 0, permutation: null })
    for (const r of out.results) {
      expect(r).toMatchObject({ commodity: 'corn', periodFrom: '2016-01', modeledComponents: ['test leg: modeled'] })
      expect(r.path).toHaveLength(n)
      expect(r.turnover).toBeCloseTo(1, 12)
      expect(r.cfar95).toBeGreaterThanOrEqual(0)
      expect(r.savingPhpPerT.ciLo).toBeLessThanOrEqual(r.savingPhpPerT.ciHi)
      expect(r.path.every((p) => p.coverage > 0 && p.coverage <= 1 + 1e-12)).toBe(true)
      if (r.strategy !== 'ratable') expect(r.pBeatRatable).toBeGreaterThanOrEqual(0)
    }
    expect(row(out.results, 'ladder_model').permutation).not.toBeNull()
    expect(row(out.results, 'budget_lock').permutation).toBeNull()
  })

  it('backtestViewOf maps a stored run to the frozen BacktestView', async () => {
    const out = await backtestLine(input(plantedGrid(), PLANTED.map((v) => month(v))))
    if (!out.ok) throw new Error(out.reason)
    const view = backtestViewOf({ run: { summary: { ...out.summary } as unknown as Record<string, unknown> }, results: out.results })
    expect(view).toEqual({
      line: 'corn',
      period: out.summary.period,
      nYears: Math.round((out.summary.deliveryMonths / 12) * 10) / 10,
      results: out.results,
      permutationP: row(out.results, 'ladder_model').permutation!.pValue,
      regimeRobust: out.summary.regimeRobust,
      options: null,
    })
    expect(backtestViewOf(null)).toBeNull()
    expect(backtestViewOf({ run: { summary: { reason: 'No decision backtest: test' } }, results: [] })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Point-in-time signals and folds
// ---------------------------------------------------------------------------

describe('pointInTimeSignals (pure)', () => {
  const ZC = 0.393683
  const bars: TargetBar[] = [
    { symbol: 'ZCH20', date: '2020-01-10', close: 380 },
    { symbol: 'ZCH20', date: '2020-01-30', close: 390 },
    { symbol: 'ZCH20', date: '2020-02-27', close: 400 },
    { symbol: 'ZCK20', date: '2020-01-30', close: 395 },
    { symbol: 'ZCK20', date: '2020-02-27', close: 404 },
  ]
  const bySymbol = new Map<string, TargetBar[]>()
  for (const b of bars) bySymbol.set(b.symbol, [...(bySymbol.get(b.symbol) ?? []), b])
  const fold = (status: SeasonalFold['status']): Map<number, SeasonalFold> => new Map([[2020, { year: 2020, window: { entryDoy: 20, exitDoy: 50, side: 'long', years: 6, winRate: 0.83 }, status, reason: `test ${status}`, dataThrough: '2019-12-31' }]])
  const cot: CotReport[] = Array.from({ length: 60 }, (_, i) => {
    const reportDate = new Date(Date.UTC(2018, 11, 4) + i * 7 * 86_400_000).toISOString().slice(0, 10)
    return { market: 'CORN', report: 'disagg', reportDate, publishedAt: publishedAtFor(reportDate), openInterest: 100_000, positions: { mm: { long: 50_000 + i * 500, short: 50_000 } } }
  })
  const rows = (status: SeasonalFold['status']) => ({
    line: 'corn' as const,
    root: 'ZC' as const,
    asset: 'corn' as const,
    months: ['2020-01', '2020-02', '2020-03'],
    thresholds: { buyPct: 0.3, restrictPct: 0.8 },
    series: monthRange('2015-01', 61).map((m, i) => ({ month: m, value: 150 + i })),
    bySymbol,
    cpi: monthRange('2014-01', 73).map((m, i) => ({ date: `${m}-01`, value: 230 + i * 0.2 })),
    cpiLagDays: 50,
    usdPhp: [50, 51, 52],
    fxSource: 'test spot',
    carry: DEFAULT_POLICY.carry,
    seasonal: { folds: fold(status), source: 'test ZC.out' },
    cot: { market: 'CORN', points: cotPointsOf(cot) },
  })

  it('reads every component as of the decision month’s last day, the forecast gated throughout', () => {
    const [jan, feb, mar] = pointInTimeSignals(rows('passed'))
    // Value: the last settle of month t of t's covering contract (ZCH20 for Jan and Feb), ranked among the 48 months before t.
    expect(jan.value).toMatchObject({ gated: false, current: { date: '2020-01-30', label: 'ZCH20 settle' }, window: { from: '2016-01', to: '2019-12', months: 48 } })
    expect(jan.value.current!.price).toBeCloseTo(390 * ZC, 9)
    expect(feb.value.current).toMatchObject({ date: '2020-02-27' })
    // March: ZCH20 still covers March but holds no March settle — gated, never the February one.
    expect(mar.value).toMatchObject({ gated: true, gateReason: 'no ZCH20 settle in 2020-03 (the contract covering 2020-03)' })
    // Seasonal: the 2020 fold's long window 20 → 50 doy is active on 31 Jan (+1), past on 29 Feb (0, the next is a year away).
    expect(jan.seasonal).toMatchObject({ gated: false, score: 1 })
    expect(feb.seasonal).toMatchObject({ gated: false, score: 0 })
    // Carry: ZCH20 → ZCK20 on their last common session on or before the month-end, at the month's spot.
    expect(jan.carry).toMatchObject({ gated: false, near: { symbol: 'ZCH20' }, far: { symbol: 'ZCK20' }, read: { asOf: '2020-01-30' } })
    expect(jan.carry.physicalPerMonthUsdT).toBeCloseTo((390 * ZC * 0.09) / 12 + 150 / 50 + 390 * ZC * 0.002 + 390 * ZC * 0.0005, 9)
    // COT: the latest report published by the end of the month.
    const janCot = jan.cot
    expect(janCot.reportDate! <= '2020-01-31').toBe(true)
    expect(janCot.publishedAt! <= '2020-01-31T23:59:59Z').toBe(true)
    expect(cot.some((c) => c.reportDate > janCot.reportDate! && (c.publishedAt ?? '') <= '2020-01-31T23:59:59Z')).toBe(false)
    // Forecast: gated everywhere with the backtest's reason; no horizon, no tilt.
    for (const s of [jan, feb, mar]) expect(s.forecast).toMatchObject({ gated: true, score: null, allowed: false, h: null, gateStatus: 'untested', gateReason: FORECAST_GATED_IN_BACKTEST })
  })

  it('gates the seasonal component when the walk-forward before the season did not pass', () => {
    const [jan] = pointInTimeSignals(rows('failed'))
    expect(jan.seasonal.gated).toBe(true)
    expect(jan.seasonal.gateReason).toMatch(/instrument walk-forward \(seasonal-window strategy\) failed: walk-forward on the seasons before 2020: test failed/)
  })
})

describe('seasonalFolds (pure)', () => {
  /** Business days 2009 … 2018 with a planted rise from doy 100 to 140 every year (a buy-before window) and seeded noise (the same draws whatever `flipYear` is). */
  function series(flipYear: number | null = null): SeriesPoint[] {
    const r = mulberry32(17)
    const out: SeriesPoint[] = []
    for (let y = 2009; y <= 2018; y++) {
      for (let d = 1; d <= 360; d++) {
        const noise = (r() - 0.5) * 3
        const date = new Date(Date.UTC(y, 0, d)).toISOString().slice(0, 10)
        const dow = new Date(Date.UTC(y, 0, d)).getUTCDay()
        if (dow === 0 || dow === 6) continue
        const rise = d < 100 ? 0 : d <= 140 ? (d - 100) * 0.5 : 20
        out.push({ date, value: 400 + (y === flipYear ? -rise : rise) + noise })
      }
    }
    return out
  }
  const opts = { pointValue: 50, cost: { commission: 5, bidAsk: 12.5, slippage: 0 } }

  it('picks each season’s window on the seasons before it only, and judges the walk-forward on those completed seasons', () => {
    const f = seasonalFolds(series(), opts, [2009, 2013, 2014, 2015, 2018])
    expect(f.get(2009)).toMatchObject({ window: null, status: 'untested', reason: 'no season before 2009', dataThrough: null })
    // Four seasons before 2013: no fold window yet (5 needed).
    expect(f.get(2013)?.window).toBeNull()
    // Five seasons before 2014: a long window holding the planted rise (doy 100 → 140) is found.
    const w = f.get(2014)!.window!
    expect(w.side).toBe('long')
    expect(w.entryDoy).toBeLessThanOrEqual(100)
    expect(w.exitDoy).toBeGreaterThanOrEqual(140)
    expect(f.get(2014)).toMatchObject({ status: 'untested', dataThrough: '2013-12-26' })
    // Three folds (2014, 2015, 2016) before 2017's decisions … and four before 2018's: passed.
    expect(f.get(2018)).toMatchObject({ status: 'passed' })
  })

  it('never reads the season it decides in: changing that season changes nothing of its fold', () => {
    const base = seasonalFolds(series(), opts, [2016])
    const flipped = seasonalFolds(series(2016), opts, [2016, 2017])
    expect(flipped.get(2016)).toEqual(base.get(2016))
    // The next season's walk-forward does read 2016 (a completed season by then).
    expect(flipped.get(2017)!.reason).not.toBe(seasonalFolds(series(), opts, [2017]).get(2017)!.reason)
  })
})

// ---------------------------------------------------------------------------
// The reader on an in-memory database
// ---------------------------------------------------------------------------

describe('runStrategyBacktest (reader)', () => {
  beforeEach(() => {
    useTestDb()
    ensureProcurement()
  })
  afterEach(() => {
    failing.create = null
    failing.insert = false
  })

  it('answers the explicit empty state for the lines without a landed path, storing nothing', async () => {
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF })
    for (const line of ['sugar', 'molasses', 'ethanol', 'malt'] as const) {
      expect(res.lines.find((l) => l.line === line)).toEqual({ line, status: 'empty', runId: null, message: noBacktestReason(line), durationMs: 0, ladderModel: null })
    }
    expect(noBacktestReason('sugar')).toMatch(/^No decision backtest: sugar is an SRA-regulated domestic line/)
    // The four lines with a path store a run (unavailable here: an empty store); the four others none.
    expect(listStrategyRuns({ kind: 'backtest' }).map((r) => r.commodity).sort()).toEqual([...BACKTEST_RUN_LINES].sort())
    expect(res.summary).toMatch(/ · no decision backtest: malt, sugar, molasses, ethanol$/)
  })

  it('stores a line whose store cannot support it as a run with its reason and no rows (the validation shows it)', async () => {
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, line: 'corn' })
    expect(res.lines[0]).toMatchObject({ line: 'corn', status: 'unavailable' })
    expect(res.lines[0].message).toBe(`No decision backtest: no complete month of ZC history (the price target series is empty: no ZC contract bars stored on or before 2026-11-12) — the 48-month value warm-up cannot start; ${ZC_HISTORY_FIX}`)
    const latest = latestStrategyBacktests('corn')!
    expect(latest.results).toEqual([])
    expect(latest.run).toMatchObject({ kind: 'backtest', status: 'succeeded', asOf: AS_OF, tag: 'live' })
    expect((latest.run.summary as unknown as StrategyBacktestSummary).reason).toBe(res.lines[0].message)
    expect(strategyBacktestRead(latest, NO_STRATEGY_BACKTEST)).toMatchObject({ status: 'untested', text: res.lines[0].message })
  })

  it('names the history fix when the history is shorter than the value warm-up', async () => {
    seedCorn({ from: '2023-03', to: '2026-10', requirements: false })
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, line: 'corn' })
    const s = latestStrategyBacktests('corn')!.run.summary as unknown as StrategyBacktestSummary
    expect(s.warmUpFrom! > '2026-10').toBe(true)
    expect(res.lines[0]).toMatchObject({ status: 'unavailable', message: `No decision backtest: the landed path of corn holds no decision month from ${s.warmUpFrom} (the end of the 48-month value warm-up) to 2026-10; ${ZC_HISTORY_FIX}` })
    expect(s.reason).toBe(res.lines[0].message)
  })

  it('names the requirements fix when no requirement is stored for the profile months', async () => {
    seedCorn({ requirements: false })
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, line: 'corn' })
    expect(res.lines[0]).toMatchObject({ status: 'unavailable', message: `No decision backtest: no requirement for corn in 2026-11 → 2027-10: no demand path — ${EMPTY_REQUIREMENTS_NOTE}` })
    const s = latestStrategyBacktests('corn')!.run.summary as unknown as StrategyBacktestSummary
    expect(s.reason).toBe(res.lines[0].message)
    expect(s.demand?.missingCalendarMonths).toHaveLength(12)
  })

  it('refuses a future as-of before reading or writing anything', async () => {
    await expect(runStrategyBacktest(undefined, { asOf: '2026-11-13', today: AS_OF })).rejects.toThrow(StrategyAsOfError)
    expect(listStrategyRuns({ kind: 'backtest' })).toEqual([])
  })

  /** The ZW strip of 2024-01 (its covering contracts closing on 2024-01-20) and Yahoo PHP=X at that origin and today. */
  const zwStrip = (): TargetBar[] => {
    const symbols = [...new Set(Array.from({ length: H }, (_, k) => contractSymbol('ZW', tradingCoverMonth('ZW', addMonths('2024-01', k + 1)))))]
    upsertDailyBars([
      { symbol: 'PHP=X', date: '2024-01-31', close: 56, source: 'yahoo' },
      { symbol: 'PHP=X', date: '2026-11-11', close: 63.04, source: 'yahoo' },
    ])
    return symbols.map((symbol) => ({ symbol, date: '2024-01-20', close: 600 }))
  }

  it('builds feed wheat’s own path through paths.ts (5b B4): the ZW strip at AU with the feed-wheat basis (not milling wheat’s) and feed wheat’s frozen legs', () => {
    const bars = zwStrip()
    const path = landedPath('feed_wheat', { asOf: AS_OF, bars })
    expect(path).toMatchObject({ line: 'feed_wheat', root: 'ZW', origin: 'AU', routeId: PATH_LANES.feed_wheat.routeId, fxSource: 'Yahoo PHP=X (indicative)' })
    const jan = path.months.find((m) => m.month === '2024-01')!
    expect(jan.basis).toEqual({ usdT: DEFAULT_POLICY.defaultBasis.feed_wheat!.AU.usdT, stamp: null, source: 'policy v1 defaultBasis feed_wheat AU' })
    expect(DEFAULT_POLICY.defaultBasis.feed_wheat!.AU.usdT).not.toBe(DEFAULT_POLICY.defaultBasis.milling_wheat!.AU.usdT)
    expect(jan.freight.usdT).toBe(freightUsdT(listFreightRoutes().find((x) => x.id === 'australia_kwinana') as FreightRoute, null).value)
    const zwUsdT = usdPerTonne('wheat', 600)!
    expect(jan.cells.every((c) => c.fobUsdT != null && Math.abs(c.fobUsdT - (zwUsdT + 25)) < 1e-9 && c.landedPhpT != null && c.gap == null)).toBe(true)
    expect(path.modeledComponents.find((c) => c.startsWith('contract_price ('))).toMatch(/policy default FOB basis 25 USD\/t at AU \(policy v1: Australian feed wheat over CBOT, modeled\)/)
    expect(path.modeledComponents.some((c) => /params feed_wheat:/.test(c))).toBe(true)
  })

  it('the feed-wheat lane lands, cell for cell, what the retired engine assembly landed (5b B4: the rows a backtest computes from it are unchanged)', () => {
    const bars = zwStrip()
    const lane = landedPath('feed_wheat', { asOf: AS_OF, bars })
    const retired = retiredFeedWheatPath(AS_OF, bars)
    expect(lane.months.length).toBeGreaterThan(30)
    expect(lane.months.flatMap((m) => m.cells).filter((c) => c.landedPhpT != null).length).toBeGreaterThanOrEqual(H)
    // Everything the grid, the costs, the carry rate and the rows read: identical (only the line key and its basis label differ).
    expect(figures(lane)).toEqual(figures(retired))
    expect(retired.line).toBe('milling_wheat')
    expect(retired.months[0].basis.source).toBe('policy v1 defaultBasis milling_wheat AU')
    expect(lane.months[0].basis.source).toBe('policy v1 defaultBasis feed_wheat AU')
  })

  it('runs corn end to end on a seeded store: six rows (ladder_options beside ladder_model), every shift, the summary, the validation read', async () => {
    seedCorn()
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, line: 'corn', bootstrapDraws: 200 })
    expect(res.lines[0]).toMatchObject({ line: 'corn', status: 'succeeded' })
    const latest = latestStrategyBacktests('corn')!
    expect(latest.run).toMatchObject({ id: res.lines[0].runId, kind: 'backtest', status: 'succeeded', tag: 'live' })
    // Options program Stage 7: the reader prices options, so ladder_options runs beside ladder_model.
    expect(latest.results.map((r) => r.strategy)).toEqual(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight'])
    const s = latest.run.summary as unknown as StrategyBacktestSummary
    expect(s.options).toMatchObject({ note: expect.any(String) })
    expect(latest.results.find((r) => r.strategy === 'ladder_options')!.modeledComponents.some((c) => c.startsWith('ladder_options: '))).toBe(true)
    // Warm-up: the series starts 2014-01 → decisions from 2018-01; the ZC contracts stop at ZCZ22 → deliveries 2019-01 … 2022-12.
    expect(s).toMatchObject({ reason: null, warmUpFrom: '2018-01', period: { from: '2019-01', to: '2022-12' }, deliveryMonths: 48, decisionMonths: 59 })
    const lm = latest.results.find((r) => r.strategy === 'ladder_model')!
    expect(lm.permutation?.nShifts).toBe(59 - 23)
    expect(s.ladderModel).toMatchObject({ nShifts: 36, pValue: lm.permutation!.pValue })
    expect(s.liveSignals.value).toBeGreaterThan(0)
    expect(s.liveSignals.cot).toBeGreaterThan(0)
    expect(s.liveSignals.forecast).toBe(0)
    expect(s.costs!.perTonneUsd).toBeCloseTo((5 + 12.5) / lotTonnes('ZC') + 3, 12)
    // The seasonal walk-forward per decision season: four seasons (2014 … 2017) before 2018 — no fold window yet.
    expect(s.seasonal).toMatchObject({ unavailable: null, source: expect.stringMatching(/^quant ZC\.out front outright/) })
    expect(s.seasonal!.seasons.map((x) => x.year)).toEqual(Array.from({ length: 9 }, (_, k) => 2018 + k))
    expect(s.seasonal!.seasons[0]).toMatchObject({ year: 2018, status: 'untested', window: null })
    expect(s.path).toMatchObject({ line: 'corn', origin: 'US', routeId: 'us_gulf', fxSource: 'Yahoo PHP=X (indicative)' })
    expect(lm.modeledComponents.some((c) => c.startsWith('contract_price ('))).toBe(true)
    expect(lm.modeledComponents.some((c) => c.startsWith('costs: commission 5 USD'))).toBe(true)
    expect(lm.modeledComponents.some((c) => c.startsWith('delivery: '))).toBe(true)
    const pf = latest.results.find((r) => r.strategy === 'perfect_foresight')!
    for (const r of latest.results) expect(pf.savingPhpPerT.mean).toBeGreaterThanOrEqual(r.savingPhpPerT.mean - 1e-9)
    expect(latest.results.find((r) => r.strategy === 'ratable')!.turnover).toBeCloseTo(1, 12)
    // The line's validation reads it (decision 2), and the view maps it.
    const read = strategyBacktestRead(latest, NO_STRATEGY_BACKTEST)
    expect(read.runId).toBe(latest.run.id)
    expect(read.text).toMatch(/^Strategy backtest: /)
    expect(read.saving?.n).toBe(48)
    expect(backtestViewOf(latest)).toMatchObject({ line: 'corn', period: { from: '2019-01', to: '2022-12' }, nYears: 4, permutationP: lm.permutation!.pValue })
  }, 60_000)

  /** Every line but corn answers as it does on a store holding only corn: its explicit state stored, or nothing for a line without a backtest. */
  const othersAsUsual = (lines: readonly { line: string; status: string }[]): void => {
    for (const l of lines) if (l.line !== 'corn') expect(l.status, l.line).toBe((BACKTEST_RUN_LINES as readonly string[]).includes(l.line) ? 'unavailable' : 'empty')
  }

  it('fails a line whose rows cannot be stored: the rows roll back with the transaction, the run is failed, the other lines still run, nothing throws', async () => {
    seedCorn()
    failing.insert = true
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, bootstrapDraws: 50 })
    const corn = res.lines.find((l) => l.line === 'corn')!
    expect(corn).toMatchObject({ status: 'failed', message: 'test: insertStrategyBacktests threw after storing the rows', ladderModel: null })
    expect(corn.runId).toEqual(expect.any(Number))
    const runs = listStrategyRuns({ kind: 'backtest', commodity: 'corn' })
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ id: corn.runId, status: 'failed', error: corn.message, summary: null })
    expect(readStrategyBacktests(corn.runId!)).toEqual([])
    expect(latestStrategyBacktests('corn')).toBeNull()
    othersAsUsual(res.lines)
    expect(listStrategyRuns({ kind: 'backtest', status: 'succeeded' }).map((r) => r.commodity).sort()).toEqual(BACKTEST_RUN_LINES.filter((l) => l !== 'corn').sort())
    expect(res.summary).toMatch(/^strategy backtest as of 2026-11-12: 0 of 4 lines · unavailable: /)
    expect(res.summary).toContain(` · failed: corn (${corn.message})`)
  }, 60_000)

  it('fails a line whose run cannot be created, storing nothing for it, and runs the other lines', async () => {
    failing.create = 'corn'
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF })
    expect(res.lines.find((l) => l.line === 'corn')).toMatchObject({ status: 'failed', runId: null, message: 'test: createStrategyRun refused for corn', ladderModel: null })
    expect(listStrategyRuns({ kind: 'backtest', commodity: 'corn' })).toEqual([])
    othersAsUsual(res.lines)
    expect(res.summary).toContain(' · failed: corn (test: createStrategyRun refused for corn)')
  })

  it('runs feed wheat end to end on its own lane (5b B4): its own run and rows, the ZW strip landed from AU with the feed-wheat basis', async () => {
    seedCorn({ root: 'ZW', requirements: false })
    upsertRequirements(monthRange('2026-11', 12).map((month, i) => ({ id: `R-fw-${month}`, entityId: 'bmeg', commodity: 'feed_wheat', month, scenario: 'base', source: 'modeled', p10: 18_000 + i, p50: 20_000 + 100 * i, p90: 24_000 + i, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' })))
    const res = await runStrategyBacktest(undefined, { asOf: AS_OF, today: AS_OF, line: 'feed_wheat', bootstrapDraws: 100 })
    expect(res.lines[0]).toMatchObject({ line: 'feed_wheat', status: 'succeeded' })
    const latest = latestStrategyBacktests('feed_wheat')!
    expect(latest.run).toMatchObject({ id: res.lines[0].runId, commodity: 'feed_wheat', status: 'succeeded' })
    expect(latest.results.map((r) => r.strategy)).toEqual(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight'])
    expect(latest.results.every((r) => r.commodity === 'feed_wheat')).toBe(true)
    const s = latest.run.summary as unknown as StrategyBacktestSummary
    expect(s.path).toMatchObject({ line: 'feed_wheat', lane: 'feed_wheat lane (backtest/paths.ts PATH_LANES)', origin: 'AU', routeId: 'australia_kwinana' })
    // The policy basis prices every month (no 'basis' gap; a frozen-leg gap of the params rows is the resolver's own).
    expect(s.path!.missing).not.toContain('basis')
    expect(latest.results[0].modeledComponents.find((c) => c.startsWith('contract_price ('))).toMatch(/policy default FOB basis 25 USD\/t at AU/)
    // Milling wheat's backtest is not feed wheat's: none was run for it.
    expect(latestStrategyBacktests('milling_wheat')).toBeNull()
  }, 60_000)
})

/** The figures of a landed path the decision backtest reads (the grid, the costs' and carry's FX, the modeled components): never its labels. */
function figures(p: LandedPath) {
  return {
    root: p.root,
    origin: p.origin,
    routeId: p.routeId,
    fxSource: p.fxSource,
    missing: p.missing,
    modeledComponents: p.modeledComponents,
    months: p.months.map((m) => ({ month: m.month, origin: m.origin, basis: m.basis.usdT, stamp: m.basis.stamp, freight: m.freight, fx: m.fx, cells: m.cells.map((c) => ({ ...c })) })),
  }
}

/**
 * The feed-wheat path engine.ts assembled before 5b B4 (its retired feedWheatPath, minus the relabelling of
 * the basis words): the ZW strip under milling wheat's line key, landed at feed wheat's origin and route
 * with the policy's feed-wheat basis and feed wheat's frozen legs. Kept here only as the reference the
 * paths.ts lane must land identically.
 */
function retiredFeedWheatPath(asOf: string, bars: readonly TargetBar[]): LandedPath {
  const lane: PathLane = { line: 'milling_wheat', origin: 'AU', routeId: 'australia_kwinana', basisSeries: null }
  const lastComplete = addMonths(monthOf(asOf), -1)
  const firstBar = bars.reduce<string | null>((d, b) => (d == null || b.date < d ? b.date : d), null)
  const from = firstBar ? monthOf(firstBar) : lastComplete
  const months = from <= lastComplete ? monthRange(from, monthsAhead(from, lastComplete) + 1) : []
  const def = DEFAULT_POLICY.defaultBasis.feed_wheat!.AU
  const route = listFreightRoutes().find((r) => r.id === lane.routeId) ?? null
  if (route?.proxySeries) throw new Error('the reference assumes the Kwinana route has no freight proxy (its fixed estimate)')
  const fx = months.length ? pathFxSeries(monthEnd(months[0]), asOf) : { source: null, points: [] }
  const r = resolveLandedInput({ commodity: 'feed_wheat', origin: 'AU', month: monthOf(asOf), asOf, fxKind: 'spot', price: { basis: 'fob', value: 1, currency: 'USD' } })
  return buildLandedPath({
    lane,
    asOf,
    months,
    bars,
    basisSeries: null,
    defaultBasis: { usdT: def.usdT, note: def.note, policyVersion: 1 },
    route,
    freightProxy: null,
    fx,
    frozen: { input: r.input, missing: r.missing, notes: r.notes, sources: r.sources.filter((s) => !s.startsWith('given price')) },
  })
}

/**
 * A corn store of bars `from` … `to` (default 2014-01 … 2021-12): ZC contracts of the years around them
 * (2013-H … 2022-Z by default) with closes every other day, the Gulf basis, Yahoo PHP=X, CPI, CORN COT and,
 * unless `requirements` is false, the corn requirement profile. `root: 'ZW'` seeds the same shape on the
 * wheat root (ZW contracts and closes, WHEAT_SRW COT) for the wheat lines.
 */
function seedCorn(o: { from?: string; to?: string; requirements?: boolean; root?: 'ZC' | 'ZW' } = {}): void {
  const from = o.from ?? '2014-01'
  const to = o.to ?? '2021-12'
  const root = o.root ?? 'ZC'
  const pad = (n: number): string => String(n).padStart(2, '0')
  const contracts: ContractRow[] = []
  for (let y = Number(from.slice(0, 4)) - 1; y <= Number(to.slice(0, 4)) + 1; y++) {
    for (const m of [3, 5, 7, 9, 12]) {
      const e = contractExpiry(root, m, y)
      contracts.push({ symbol: contractSymbol(root, `${y}-${pad(m)}`), root, year: y, month: m, lastTrade: e?.lastTrade ?? null, firstNotice: e?.firstNotice ?? null })
    }
  }
  upsertContracts(contracts)
  const bars: ContractBar[] = []
  for (const c of contracts) {
    const cm = `${c.year}-${pad(c.month)}`
    for (let k = -15; k <= 0; k++) {
      const m = addMonths(cm, k)
      if (m < from || m > to) continue
      const t = monthsAhead(from, m)
      for (let day = 2; day <= 28; day += 2) {
        const date = `${m}-${pad(day)}`
        if (c.lastTrade && date > c.lastTrade) continue
        const close = 380 + 40 * Math.sin(t / 5) + 25 * Math.sin(t / 2.3) + 0.6 * (k + 15) + day * 0.05
        bars.push({ symbol: c.symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })
      }
    }
  }
  upsertContractBars(bars)
  upsertMacro(monthRange('2013-01', 120).map((m) => ({ seriesId: 'BASIS_GULF_CORN', date: `${m}-01`, value: 40, source: 'derived' })))
  upsertMacro(monthRange('2008-01', 225).map((m, i) => ({ seriesId: 'CPIAUCSL', date: `${m}-01`, value: 210 + 0.3 * i, source: 'fred' })))
  upsertDailyBars(monthRange('2013-12', 156).map((m, i) => ({ symbol: 'PHP=X', date: monthEnd(m), close: 48 + i / 25, source: 'yahoo' })))
  const reports: CotReport[] = Array.from({ length: 520 }, (_, i) => {
    const reportDate = new Date(Date.UTC(2012, 0, 3) + i * 7 * 86_400_000).toISOString().slice(0, 10)
    return { market: root === 'ZC' ? 'CORN' : 'WHEAT_SRW', report: 'disagg', reportDate, publishedAt: publishedAtFor(reportDate), openInterest: 1_000_000, positions: { mm: { long: 300_000 + 150_000 * Math.sin(i / 9), short: 300_000 } } }
  })
  upsertCotReports(reports)
  const rows: RequirementLine[] = monthRange('2026-11', 12).map((month, i) => ({ id: `R-bmeg-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'modeled', p10: 80_000 + i, p50: 90_000 + 1_000 * i, p90: 110_000 + i, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' }))
  if (o.requirements !== false) upsertRequirements(rows)
  // Sanity of the seed: the covering contract of a month trades in it.
  if (contractSymbol('ZC', tradingCoverMonth('ZC', '2019-02')) !== 'ZCH19') throw new Error('seed: unexpected covering contract')
  if (usdPerTonne('corn', 400) == null) throw new Error('seed: corn has no tonne factor')
}
