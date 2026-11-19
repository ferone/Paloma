// The decision backtest of the strategy engine (Stage 9, S9-3 part 2; data/scratch/stage9/facts.md §4 and
// 5a): the strategies of strategies.ts (five, plus ladder_options when options are priced: Stage 7) on a line's point-in-time landed-cost path, scored against
// ratable with honest significance, and stored per line through the strategy repository. Decisions a
// reader must know:
// - Lines (5a, 5b B4). Corn, milling wheat, feed wheat and soybean meal, each on its own landed path
//   (backtest/paths.ts landedPath and its PATH_LANES: feed wheat's lane is the ZW strip, CBOT SRW, its
//   proxy, landed at its budget origin, Australia, on the route the landed resolver ships it on, with the
//   policy's feed-wheat basis and feed wheat's frozen legs), in its own run. Sugar, molasses, ethanol and
//   malt answer the explicit state of noBacktestReason (service.ts) and store nothing.
// - Period. Decisions run from the first month the 48-month value warm-up allows (the price target
//   series' first month + 48); a delivery month D counts when its 12 decision cells are priced and its
//   demand is known, and the period is the longest run of consecutive such months (strategies.ts), so the
//   monthly saving vector is contiguous and n is the period's span. Fewer than MIN_DELIVERY_MONTHS: the
//   run stores no rows and says why in summary.reason (strategyBacktestRead shows it); so does a store
//   the core cannot start on (no bars, a history shorter than the warm-up, no demand path), naming the
//   command that fills it.
// - Demand: the one modeled path of paths.ts (today's 12-month P50 profile repeated by calendar month),
//   identical for every strategy; P10 at each decision's own horizon (strategies.ts).
// - Costs (modeled): commission 5 USD + bid/ask one tick (the quant specs' tick value: ZC / ZW 12.5,
//   ZM 10 USD) per lot of the root, over its lot tonnes, + a physical premium of 3 USD/t, on every tonne
//   bought, converted at the decision month's spot. Equal per tonne across strategies but for the FX of
//   the month a tonne is bought in.
// - Signals at decision month t, point in time at its last calendar day, through the SAME pure cores the
//   live run calls: value — the last settle of month t of t's covering contract, ranked among the 48
//   complete months before t, CPI usable 50 days after its stamp (decision 8; no staleness judged: the
//   settle is month t's own); seasonal — the walk-forward fold of t's season: the best window found on the
//   seasons before year(t) with the walk-forward's own options, counting only when the instrument
//   walk-forward computed on those completed seasons passed (the quant simulation's oosBeforeYear),
//   gated otherwise; carry — the covering contract of t against the next active month on their last
//   common session, at the path's spot, with NO quant trend veto (the quant read is a stored snapshot:
//   flat is judged on the pair, the trend not judged — a stated limitation); COT — the reports published
//   by the end of t; the FORECAST is gated throughout (re-testing the forecast gate on every prefix of
//   origins would pass some cells by chance: a stated limitation). The signals are computed once per
//   decision month; the permutation and the ablation only re-index that vector.
// - Statistics, all on the monthly saving vector over the period: s(D) = (ratable(D) − achieved(D)) ×
//   demand(D) ÷ mean demand, so its mean is the tonnage-weighted saving (ratablePhpPerT −
//   achievedPhpPerT). CI: the moving-block bootstrap blockBootstrapCi(s, 12, 1000, 7, mean). Permutation
//   (ladder_model only): the signal vector of the period's n decision months shifted circularly by every
//   k ∈ [12, n − 12] — ALL n − 23 distinct shifts, enumerated, no draw — ladder_model re-run on each, p =
//   (1 + #{null ≥ real}) / (1 + N) with a 1e-9 tie tolerance (a shift that changes nothing ties, and counts
//   against the signal). pBeatRatable / worst12m: the share of rolling 12-delivery-month windows whose
//   saving is positive / the lowest; cfar95: P95 − mean of the rolling 12-month achieved cost; turnover:
//   tonnes bought ÷ tonnes delivered (1: no strategy sells). Regimes: per joined window
//   (backtest/regimes.ts), the delivery months inside it and the saving with them removed; ladder_model
//   is regime-robust when it passed (CI lower bound > 0 and p < 0.10, decision 2) and its saving stays
//   positive with each window's months removed and with all of them removed. Ablation: ladder_model re-run
//   with each live signal gated, the uplift = the full saving − that one.
// - Storage: createStrategyRun(kind 'backtest') → insertStrategyBacktests + completeStrategyRun in one
//   transaction; failStrategyRun outside it on a throw. What the frozen StrategyBacktestResult has no
//   field for (the period's counts, the permutation note, regime robustness, the ablation, the live
//   signals, the path's gaps, the costs) is the run summary (StrategyBacktestSummary).
// - Deterministic: the one random draw is the bootstrap's (seed 7); nothing reads the clock but the
//   future-as-of guard and the durations.
// PURE: seasonalFoldAt, seasonalFolds, pointInTimeSignals, backtestLine, backtestViewOf. Reader:
// runStrategyBacktest (it yields the event loop between seasons, phases, shifts and lines: the job runs in
// the API process).
import type { BacktestOptionsSummary, BacktestView } from '../../../../shared/procurement-views.js'
import { black76Call, black76Put, zeroCostPutStrike } from '../../../../shared/procurement/black76.js'
import { MIN_STRUCTURE_LEAD, chooseHedgeStructure, evaluateStructures } from '../../../../shared/procurement/hedgeStructure.js'
import {
  PROC_COMMODITY_IDS,
  addMonths,
  bandFor,
  bucketFor,
  isProcCommodity,
  lotTonnes,
  monthEnd,
  monthOf,
  monthRange,
  monthsAhead,
  optionsPolicy,
  type CarryParams,
  type HedgeRoot,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcPolicyVersion,
} from '../../../../shared/procurement.js'
import { priceRunLine, type ValidationStatus } from '../../../../shared/procurement/forecast.js'
import { blockBootstrapCi } from '../../../../shared/procurement/metrics.js'
import { quantile } from '../../../../shared/procurement/rng.js'
import type { SignalKey, StrategyBacktestResult, StrategyId } from '../../../../shared/procurement/strategy.js'
import type { CotPoint } from '../../../../shared/macro.js'
import { UNIVERSE, usdPerTonne, type AssetId } from '../../../../shared/universe.js'
import { listContracts, readCot, readMacro } from '../../../db/shared-repo.js'
import type { JobContext } from '../../../jobs/registry.js'
import { fromCotRow } from '../../../macro/cot.js'
import { readCotReports } from '../../../macro/cot-repo.js'
import { buildContinuousLegs, combineSeries, prepareContracts } from '../../../quant/data/continuous.js'
import { structureCost } from '../../../quant/run/analyze.js'
import { findSeasonalWindows } from '../../../quant/seasonality/findWindows.js'
import type { SeriesPoint } from '../../../quant/types/index.js'
import { getInstrument } from '../../../quant/universe/registry.js'
import { SPECS } from '../../../quant/universe/specs.js'
import type { CostConfig } from '../../../quant/validation/costModel.js'
import { walkForwardSeasonal, type WalkForwardFold } from '../../../quant/validation/walkForward.js'
import { bookTag } from '../../alerts.js'
import { macroLagDays } from '../../forecast/covariates.js'
import { barsBySymbol, lastBarOnOrBefore, priceTargetSeries, readRootContractBars, targetRootOf, tradingCoverMonth, type TargetBar } from '../../forecast/targets.js'
import { cachedOptionMarket, type OptionMarketCache } from '../../optionPricer.js'
import { contractSymbol } from '../../prices.js'
import { currentPolicy, ensureProcurement, withTransaction, type ProcTag } from '../../repo.js'
import { EMPTY_REQUIREMENTS_NOTE } from '../../requirements.js'
import { carryPair, carrySignal, commonSession, type CarrySignal } from '../carry.js'
import { cotPoints, cotSignal, type CotSignal } from '../cot.js'
import { BACKTEST_P_MAX, recommend, strategyBacktestRead, type RecommendSignals } from '../recommend.js'
import { completeStrategyRun, createStrategyRun, failStrategyRun, insertStrategyBacktests } from '../repo.js'
import { seasonalSignal, type SeasonalSignal } from '../seasonal.js'
import { assertStrategyAsOf, noBacktestReason } from '../service.js'
import { fmtNum, fmtSigned, forecastSignal, lineReference, pValueText, type ForecastContext, type ForecastSignal } from '../skillGate.js'
import { CPI_SERIES, VALUE_LOOKBACK_MONTHS, valueSignal, valueThresholds, type CpiPoint, type ValueMonth, type ValueSignal, type ValueThresholds } from '../value.js'
import { demandPath, landedPath } from './paths.js'
import { backtestRegimes, regimesOfMonth, type RegimeWindow } from './regimes.js'
import { budgetLock, deliverySchedule, futuresControl, ladder, ladderGap, ladderOptions, ladderTimeDecide, perfectForesight, ratable, type DecideFn, type OptionTranche, type PickFn, type PriceGrid, type StrategyOutcome } from './strategies.js'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The lines with a decision backtest (5a); the others answer noBacktestReason. */
export const BACKTEST_RUN_LINES = ['corn', 'milling_wheat', 'feed_wheat', 'soymeal'] as const satisfies readonly ProcCommodityId[]
export type BacktestRunLine = (typeof BACKTEST_RUN_LINES)[number]
/** The bootstrap's seed (facts §4: blockBootstrapCi(saving, 12, 1000, 7, mean)). */
export const BACKTEST_SEED = 7
export const BOOTSTRAP_DRAWS = 1000
export const BLOCK_MONTHS = 12
/** The smallest circular shift of the permutation, each way (facts §4: k ∈ [12, n − 12]). */
export const MIN_SHIFT_MONTHS = 12
/** Delivery months a backtest needs: two years of the monthly saving vector. */
export const MIN_DELIVERY_MONTHS = 24
/** Commission per lot, USD (facts §4; the quant cost model's per-contract commission). */
export const COMMISSION_USD_PER_LOT = 5
/** Supplier premium of a physical purchase, USD/t (facts §4, modeled). */
export const PHYSICAL_PREMIUM_USD_T = 3
/** Why the forecast component is gated in every decision month (facts §4). */
export const FORECAST_GATED_IN_BACKTEST =
  'the decision backtest never uses a forecast tilt: re-testing the forecast gate on every prefix of origins would pass some cells by chance (a stated limitation, facts §4)'
/** The walk-forward's own fold options (server/quant/validation/walkForward.ts defaults): a season's window is picked with them. */
export const SEASONAL_FOLD_OPTIONS = { minTrainYears: 5, minWinRate: 0.7, minYearsInSample: 5, originDoy: 1 } as const
/** The carry limitation (header). */
export const CARRY_NO_TREND_NOTE = 'carry: no quant trend veto in the backtest (the stored quant read is a snapshot of today): flat is judged on the pair, the trend not judged'
/** The validation read handed to recommend() inside the backtest (no strategy backtest is read inside it). */
const IN_BACKTEST_READ = strategyBacktestRead(null, 'inside the decision backtest: no strategy backtest is read')
const KEYS: readonly SignalKey[] = ['value', 'seasonal', 'forecast', 'carry', 'cot']
const STRATEGY_ORDER: readonly StrategyId[] = ['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight']
const TIE_TOL = 1e-9
const DROPPED_SHOWN = 12
/** The rolling window of the 12-month figures (pBeatRatable, worst12m, cfar95), in delivery months. */
const ROLL_MONTHS = 12

const sum = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0)
const meanOf = (xs: readonly number[]): number => (xs.length === 0 ? 0 : sum(xs) / xs.length)
const meanStat = (xs: number[]): number | null => (xs.length === 0 ? null : sum(xs) / xs.length)
const mod = (a: number, n: number): number => ((a % n) + n) % n
const php = (x: number): string => `${x < 0 ? '−' : ''}PHP ${fmtNum(Math.abs(x), 0)}/t`

// ---------------------------------------------------------------------------
// Point-in-time signals (PURE)
// ---------------------------------------------------------------------------

/** The walk-forward state of one season (calendar year) of a root's front outright (header). */
export interface SeasonalFold {
  year: number
  /** The best window found on the seasons before `year` with the walk-forward's options; null when none qualifies or fewer than 5 seasons precede it. */
  window: { entryDoy: number; exitDoy: number; side: 'long' | 'short'; years: number; winRate: number } | null
  /** The instrument walk-forward over the completed seasons before `year` (the quant simulation's oosBeforeYear). */
  status: ValidationStatus
  reason: string
  /** The last date of the series before `year` (what the fold saw); null when none. */
  dataThrough: string | null
}

const yearOfDate = (d: string): number => Number(d.slice(0, 4))

/** The walk-forward's fold memo, shared by the seasons of one series (seasonalFoldAt). */
export type FoldCache = Map<number, WalkForwardFold | null>

const byDate = (a: SeriesPoint, b: SeriesPoint): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

/**
 * The walk-forward fold of one season of a date-ascending series (header): the window findSeasonalWindows
 * picks on the seasons before it with the walk-forward's own options (never reading the season itself),
 * and the walk-forward status over those completed seasons. `foldCache` may serve every season of the
 * same series: a fold of test season T reads seasons < T and T only, all complete in every prefix that
 * holds T. PURE (the cache aside).
 */
export function seasonalFoldAt(sorted: readonly SeriesPoint[], year: number, o: { pointValue: number; cost: CostConfig }, foldCache: FoldCache): SeasonalFold {
  const prior = sorted.filter((p) => yearOfDate(p.date) < year)
  const dataThrough = prior.length ? prior[prior.length - 1].date : null
  if (prior.length === 0) return { year, window: null, status: 'untested', reason: `no season before ${year}`, dataThrough }
  const trainYears = new Set(prior.map((p) => yearOfDate(p.date))).size
  let window: SeasonalFold['window'] = null
  if (trainYears >= SEASONAL_FOLD_OPTIONS.minTrainYears) {
    const w = findSeasonalWindows(prior, { minWinRate: SEASONAL_FOLD_OPTIONS.minWinRate, minYears: Math.min(SEASONAL_FOLD_OPTIONS.minYearsInSample, trainYears), pointValue: o.pointValue, topN: 1, originDoy: SEASONAL_FOLD_OPTIONS.originDoy })[0]
    if (w) window = { entryDoy: w.entryDoy, exitDoy: w.exitDoy, side: w.side, years: w.years, winRate: w.winRate }
  }
  const wf = walkForwardSeasonal(prior, { pointValue: o.pointValue, cost: o.cost, foldCache })
  return { year, window, status: wf.validationStatus, reason: wf.reason, dataThrough }
}

/** The fold of each requested season of a series (seasonalFoldAt over one shared cache). PURE. */
export function seasonalFolds(series: readonly SeriesPoint[], o: { pointValue: number; cost: CostConfig }, years: readonly number[]): Map<number, SeasonalFold> {
  const sorted = [...series].sort(byDate)
  const foldCache: FoldCache = new Map()
  const out = new Map<number, SeasonalFold>()
  for (const year of [...new Set(years)].sort((a, b) => a - b)) out.set(year, seasonalFoldAt(sorted, year, o, foldCache))
  return out
}

/** Everything the signal cores read, already filtered to the store's as-of (the reader's rows). */
export interface SignalRows {
  line: ProcCommodityId
  root: HedgeRoot
  asset: AssetId
  /** The decision months (the grid's), consecutive. */
  months: readonly string[]
  thresholds: ValueThresholds
  /** The price target series (monthly mean of the covering contract, USD/t, complete months). */
  series: readonly ValueMonth[]
  /** The root's contract bars by symbol, each ascending. */
  bySymbol: ReadonlyMap<string, readonly TargetBar[]>
  cpi: readonly CpiPoint[]
  cpiLagDays: number
  /** USD/PHP spot of each decision month (the path's one source); null when none. */
  usdPhp: readonly (number | null)[]
  fxSource: string | null
  carry: CarryParams
  seasonal: { folds: ReadonlyMap<number, SeasonalFold>; source: string } | { unavailable: string }
  cot: { market: string; points: readonly CotPoint[] } | { market: null; unavailable: string }
}

/** One decision month's signals as the cores return them (assignable to recommend()'s RecommendSignals). */
export interface PointInTimeSignals extends RecommendSignals {
  value: ValueSignal
  seasonal: SeasonalSignal
  forecast: ForecastSignal
  carry: CarrySignal
  cot: CotSignal
}

/**
 * The five weighted signals of every decision month (header), through the live run's pure cores at the
 * month's last calendar day; the forecast gated throughout. PURE.
 */
export function pointInTimeSignals(rows: SignalRows): PointInTimeSignals[] {
  const ref = lineReference(rows.line)
  const proxyNote = ref.kind === 'proxy' ? ref.note : null
  const lag = rows.cpiLagDays
  const valueLabel = `${rows.root} 4-year inflation-adjusted percentile${proxyNote ? ' (proxy)' : ''}`
  const valueSource = `contract_bars ${rows.root} (monthly mean of the covering contract, USD/t; the last settle of the decision month of its covering contract for the current price) · ${CPI_SERIES} (fred) usable ${lag} days after its stamp${proxyNote ? ` · ${proxyNote}` : ''}`
  const fctx: ForecastContext = {
    line: rows.line,
    runLine: priceRunLine(rows.line),
    asOf: rows.months.length ? monthEnd(rows.months[rows.months.length - 1]) : '1970-01-01',
    reference: ref,
    unavailable: FORECAST_GATED_IN_BACKTEST,
    backtestRunId: null,
    gates: [],
    buckets: [],
    liveOrigin: null,
    liveRunIds: [],
    live: [],
  }
  const forecast = rows.months.length ? forecastSignal(fctx, addMonths(rows.months[0], 1)) : null
  return rows.months.map((t, i) => {
    const asOf = monthEnd(t)
    // Value (decision 8): the last settle of month t of the contract covering t.
    const symbol = contractSymbol(rows.root, tradingCoverMonth(rows.root, t))
    const bar = lastBarOnOrBefore(rows.bySymbol.get(symbol), asOf)
    const price = bar && monthOf(bar.date) === t ? usdPerTonne(rows.asset, bar.close) : null
    const value = valueSignal({
      asOf,
      months: rows.series,
      current: bar && price != null ? { price, date: bar.date, label: `${symbol} settle` } : null,
      currentMissing: `no ${symbol} settle in ${t} (the contract covering ${t})`,
      cpi: rows.cpi,
      cpiLagDays: lag,
      thresholds: rows.thresholds,
      label: valueLabel,
      source: valueSource,
      modeled: proxyNote != null,
    })
    // Seasonal (decision 3): the fold of t's season.
    const year = yearOfDate(t)
    let seasonal: SeasonalSignal
    if ('unavailable' in rows.seasonal) seasonal = seasonalSignal({ asOf, label: rows.root, windows: [], oos: { status: 'untested', reason: rows.seasonal.unavailable }, source: `quant ${rows.root}.out (not built)`, dataThrough: null, unavailable: rows.seasonal.unavailable, proxyNote })
    else {
      const fold = rows.seasonal.folds.get(year)
      const reason = fold ? `walk-forward on the seasons before ${year}: ${fold.reason}` : `no walk-forward fold for ${year}`
      seasonal = seasonalSignal({
        asOf,
        label: rows.root,
        windows: fold?.window ? [{ entryDoy: fold.window.entryDoy, exitDoy: fold.window.exitDoy, side: fold.window.side, years: fold.window.years, winRate: fold.window.winRate, meanPct: null }] : [],
        oos: { status: fold?.status ?? 'untested', reason },
        source: `${rows.seasonal.source} · the fold of ${year} (window on the seasons before it)`,
        dataThrough: fold?.dataThrough ?? null,
        proxyNote,
        unavailable: fold ? null : reason,
      })
    }
    // Carry (decision 7): the covering contract against the next active month, no quant trend veto.
    const pair = carryPair(rows.root, asOf)
    const nearSymbol = contractSymbol(rows.root, pair.near)
    const farSymbol = contractSymbol(rows.root, pair.far)
    const session = commonSession([...(rows.bySymbol.get(nearSymbol) ?? []), ...(rows.bySymbol.get(farSymbol) ?? [])], nearSymbol, farSymbol, asOf)
    const nearUsd = session ? usdPerTonne(rows.asset, session.near) : null
    const farUsd = session ? usdPerTonne(rows.asset, session.far) : null
    const priced = session != null && nearUsd != null && farUsd != null
    const carry = carrySignal({
      asOf,
      root: rows.root,
      near: priced ? { symbol: nearSymbol, month: pair.near, priceUsdT: nearUsd } : null,
      far: priced ? { symbol: farSymbol, month: pair.far, priceUsdT: farUsd } : null,
      date: priced ? session.date : null,
      usdPhp: rows.usdPhp[i] ?? null,
      fxSource: rows.fxSource,
      params: rows.carry,
      quantRead: null,
      unavailable: `no session on or before ${asOf} on which both ${nearSymbol} and ${farSymbol} closed (contract_bars)`,
      proxyNote,
    })
    // Positioning (decision 6): the reports published by the end of t.
    const cot = rows.cot.market == null ? cotSignal({ asOf, market: null, points: [], unavailable: rows.cot.unavailable }) : cotSignal({ asOf, market: rows.cot.market, points: rows.cot.points, proxyNote })
    return { value, seasonal, forecast: forecast!, carry, cot }
  })
}

// ---------------------------------------------------------------------------
// The backtest of one line (PURE)
// ---------------------------------------------------------------------------

export interface LineBacktestOptions {
  bootstrapDraws?: number
  blockMonths?: number
  seed?: number
  minDeliveryMonths?: number
  /** Awaited between the permutation's shifts and the ablations (the reader yields the event loop there). */
  pause?: () => Promise<void>
}

export interface LineBacktestInput {
  commodity: ProcCommodityId
  asOf: string
  policy: ProcPolicy
  policyVersion: number
  grid: PriceGrid
  /** The demand path's P50 of a delivery month; null when the profile holds none. */
  demand: (month: string) => number | null
  /** The point-in-time signals of each grid month (index-aligned with grid.months). */
  signals: readonly RecommendSignals[]
  regimes: readonly RegimeWindow[]
  modeledComponents: readonly string[]
  options?: LineBacktestOptions
  /**
   * Options program Stage 7: the option market (σ, r) of the covering contract of grid month i + h at the end of month
   * i, as the live pricer reads it then (optionPricer.ts); null when none. Without it (or without the grid's futures
   * closes) ladder_options is not run and no row is stored for it.
   */
  optionMarketAt?: (i: number, h: number) => { sigma: number; r: number } | null
}

/** One ablated signal: ladder_model with it gated in every decision month. */
export interface AblationRow {
  signal: SignalKey
  /** Decision months of the period in which the signal was live (scored). */
  liveMonths: number
  /** ladder_model's saving vs ratable without it, PHP/t. */
  savingWithoutPhpT: number
  /** The full saving − savingWithoutPhpT, PHP/t (what the signal added). */
  upliftPhpT: number
}

/** What a backtest run's summary holds besides the frozen rows (header). */
export interface BacktestCoreSummary {
  line: ProcCommodityId
  asOf: string
  policyVersion: number
  /** The explicit state of a run that stored no rows; null when the rows exist (strategyBacktestRead shows it as the validation text). */
  reason: string | null
  /** The span of the monthly saving vector (delivery months); null without rows. */
  period: { from: string; to: string } | null
  deliveryMonths: number
  /** Decision months of the period (its first delivery month − 12 … its last − 1): the permutation's n. */
  decisionMonths: number
  /** Delivery months the path spans outside the period, with the first reasons. */
  dropped: { count: number; first: { month: string; reason: string }[] }
  /** ladder_model vs ratable: the headline. */
  ladderModel: { savingPhpT: number; ciLo: number; ciHi: number; pValue: number | null; nShifts: number | null; passed: boolean } | null
  /** Why the permutation did not run; null when it ran. */
  permutationNote: string | null
  /** ladder_model passed and its saving survives every regime window (header); null without rows. */
  regimeRobust: boolean | null
  regimeNote: string | null
  /** ladder_model's saving with every regime month removed, PHP/t; null when none is left. */
  savingExAllRegimesPhpT: number | null
  ablation: AblationRow[]
  /** Decision months of the period in which each weighted signal was live. */
  liveSignals: Record<SignalKey, number>
  /** The forecast component's reason (gated throughout). */
  forecast: string
  /** ladder_options against ladder_model (options program Stage 7); null when it did not run. */
  options: BacktestOptionsSummary | null
  notes: string[]
}

export type LineBacktestOutput = { ok: true; results: StrategyBacktestResult[]; summary: BacktestCoreSummary } | { ok: false; reason: string; summary: BacktestCoreSummary }

const isLive = (c: { gated: boolean; score: number | null }): boolean => !c.gated && c.score != null && Number.isFinite(c.score)

/** The signals of a month with one component gated (the ablation). PURE. */
function ablate(s: RecommendSignals, key: SignalKey): RecommendSignals {
  const gateReason = `ablated: the ${key} signal removed (decision backtest)`
  switch (key) {
    case 'value':
      return { ...s, value: { ...s.value, score: null, gated: true, gateReason, stance: null } }
    case 'seasonal':
      return { ...s, seasonal: { ...s.seasonal, score: null, gated: true, gateReason } }
    case 'forecast':
      return { ...s, forecast: { ...s.forecast, score: null, gated: true, gateReason, allowed: false } }
    case 'carry':
      return { ...s, carry: { ...s.carry, score: null, gated: true, gateReason } }
    case 'cot':
      return { ...s, cot: { ...s.cot, score: null, gated: true, gateReason } }
  }
}

/**
 * ladder_options' pick (options program Stage 7): the live structure rule (hedgeStructure.ts chooseHedgeStructure) at the
 * decision month, on point-in-time inputs — the value percentile of the month's signals, the band of the lead's bucket,
 * a lead of at least MIN_STRUCTURE_LEAD months, the covering contract's close as the forward and the strike (at the money:
 * the backtest holds no budget leg), σ and r from the pricer at that month-end, T from the decision to D's h = 1 month —
 * and Black-76 premiums (the collar capped at the forward + the policy's collarCapPct, its zero-cost put). PURE.
 */
function optionPick(input: LineBacktestInput): PickFn | null {
  const { grid, optionMarketAt } = input
  if (grid.futuresUsdT == null || grid.usdPhp == null || optionMarketAt == null) return null
  const opts = optionsPolicy(input.policy)
  return (d, h): OptionTranche => {
    if (h < MIN_STRUCTURE_LEAD) return { kind: 'lock' }
    const i = d.at[h - 1]
    const F = grid.futuresUsdT![i]?.[h - 1] ?? null
    const m = optionMarketAt(i, h)
    const bucket = bucketFor(h)
    const allowedList = bucket ? (bandFor(input.policy, input.commodity, bucket)?.allowedInstruments ?? []) : []
    const allowed = { lock: true, call: allowedList.includes('call'), collar: allowedList.includes('collar') }
    const pct = input.signals[i]?.value.pct ?? null
    if (F == null || !(F > 0) || m == null || (!allowed.call && !allowed.collar) || pct == null) return { kind: 'lock' }
    const T = (h - 1) / 12
    const Kc = F * (1 + opts.collarCapPct / 100)
    const Kp = zeroCostPutStrike(F, Kc, m.sigma, T, m.r)
    const call = black76Call(F, F, m.sigma, T, m.r)
    const collarCall = black76Call(F, Kc, m.sigma, T, m.r)
    const put = Kp == null ? null : black76Put(F, Kp, m.sigma, T, m.r)
    const outlook = { centerUsdT: F, sigmaLog: m.sigma * Math.sqrt(T), source: 'futures' as const }
    const candidates = evaluateStructures({ forwardUsdT: F, callStrikeUsdT: F, callPremiumUsdT: call, collarCallStrikeUsdT: Kp == null ? null : Kc, collarCallPremiumUsdT: Kp == null ? null : collarCall, putStrikeUsdT: Kp, putPremiumUsdT: put, sigma: m.sigma, T }, outlook, allowed)
    const choice = chooseHedgeStructure(candidates, { rule: 'layer', valuePct: pct * 100, restrictPct: input.policy.hardRules.valuePctRestrict, maxPremiumPct: opts.maxPremiumPct, forwardUsdT: F, budgetUsdT: F, outlook })
    if (choice.pick === 'call') return { kind: 'call', strikeUsdT: F, premiumUsdT: call, forwardUsdT: F }
    if (choice.pick === 'collar' && Kp != null && put != null) return { kind: 'collar', capUsdT: Kc, floorUsdT: Kp, netPremiumUsdT: collarCall - put, forwardUsdT: F }
    return { kind: 'lock' }
  }
}

/** ladder_model's decide function: the live run's recommend() core on the month's signals (header). PURE. */
function modelDecide(input: LineBacktestInput, asOfOf: readonly string[], signalAt: (i: number) => RecommendSignals): DecideFn {
  const source = `decision backtest (server/procurement/strategy/backtest/engine.ts): ladder_model on point-in-time signals, coverage ladder v${input.policyVersion}`
  return (d, h, protectedT) => {
    const i = d.at[h - 1]
    const { cell, gap } = ladderGap(input.policy, input.commodity, d, h, protectedT)
    const r = recommend({ line: input.commodity, asOf: asOfOf[i], policyVersion: input.policyVersion, policy: input.policy, gap, bandMaxPct: cell.band?.maxPct ?? null, signals: signalAt(i), backtest: IN_BACKTEST_READ, source })
    return r.ok ? r.recommendation.tonnes : 0
  }
}

/**
 * The decision backtest of one line from rows (header): the strategies (ladder_options with the option markets), their saving vs ratable with
 * the block-bootstrap CI, the rolling 12-month figures, the permutation of ladder_model's signal vector
 * over every distinct circular shift, the regime windows and the ablation; or, with too few delivery
 * months, the explicit state. Throws on a malformed input (a caller bug). PURE (the optional pause aside).
 */
export async function backtestLine(input: LineBacktestInput): Promise<LineBacktestOutput> {
  const o = {
    draws: input.options?.bootstrapDraws ?? BOOTSTRAP_DRAWS,
    block: input.options?.blockMonths ?? BLOCK_MONTHS,
    seed: input.options?.seed ?? BACKTEST_SEED,
    min: input.options?.minDeliveryMonths ?? MIN_DELIVERY_MONTHS,
    pause: input.options?.pause,
  }
  if (input.signals.length !== input.grid.months.length) throw new Error(`backtestLine(${input.commodity}): ${input.signals.length} signal months for ${input.grid.months.length} grid months`)
  if (!(o.min >= o.block) || !Number.isInteger(o.min)) throw new Error(`backtestLine(${input.commodity}): minDeliveryMonths (${o.min}) must be an integer of at least the block (${o.block})`)
  const sched = deliverySchedule(input.grid, input.demand)
  const D = sched.deliveries
  const forecastReason = input.signals[0]?.forecast.gateReason ?? FORECAST_GATED_IN_BACKTEST
  const live0: Record<SignalKey, number> = { value: 0, seasonal: 0, forecast: 0, carry: 0, cot: 0 }
  const base: BacktestCoreSummary = {
    line: input.commodity,
    asOf: input.asOf,
    policyVersion: input.policyVersion,
    reason: null,
    period: null,
    deliveryMonths: D.length,
    decisionMonths: 0,
    dropped: { count: sched.dropped.length, first: sched.dropped.slice(0, DROPPED_SHOWN) },
    ladderModel: null,
    permutationNote: null,
    regimeRobust: null,
    regimeNote: null,
    savingExAllRegimesPhpT: null,
    ablation: [],
    liveSignals: live0,
    forecast: forecastReason,
    options: null,
    notes: [],
  }
  if (D.length < o.min) {
    const firstGap = sched.dropped.find((x) => !x.reason.startsWith('outside the longest run'))
    const why =
      sched.candidates === 0
        ? `the landed path holds ${input.grid.months.length} decision month(s) from the value warm-up on: no delivery month has its 12 decision months`
        : D.length === 0
          ? `no delivery month has its 12 cells priced and a demand${firstGap ? ` (first: ${firstGap.month}: ${firstGap.reason})` : ''}`
          : `the longest run is ${D.length} month(s) (${D[0].month} → ${D[D.length - 1].month})${firstGap ? `; first gap ${firstGap.month}: ${firstGap.reason}` : ''}`
    const reason = `No decision backtest: needs at least ${o.min} consecutive delivery months with a complete landed path and a demand — ${why}`
    return { ok: false, reason, summary: { ...base, reason } }
  }

  // The decision months of the period and their as-ofs.
  const i0 = D[0].at[D[0].at.length - 1]
  const i1 = D[D.length - 1].at[0]
  const nt = i1 - i0 + 1
  const asOfOf = input.grid.months.map((m) => monthEnd(m))
  const liveSignals = { ...live0 }
  for (let i = i0; i <= i1; i++) for (const k of KEYS) if (isLive(input.signals[i][k])) liveSignals[k]++

  // The five strategies (ladder_options follows, from ladder_model's tonnes).
  const rat = ratable(D)
  const runModel = (signalAt: (i: number) => RecommendSignals): StrategyOutcome => ladder('ladder_model', D, modelDecide(input, asOfOf, signalAt))
  const model = runModel((i) => input.signals[i])
  const outcomes = {
    ratable: rat,
    budget_lock: budgetLock(D),
    ladder_time: ladder('ladder_time', D, ladderTimeDecide(input.policy, input.commodity)),
    ladder_model: model,
    perfect_foresight: perfectForesight(D),
  } as Record<StrategyId, StrategyOutcome>
  // ladder_options (options program Stage 7): only with the futures closes and the option markets; else no row.
  const pick = optionPick(input)
  const withOptions = pick ? ladderOptions(model, D, input.grid, pick) : null
  // The like-for-like control: the same tranches locked on futures at the decision, physical at the same last cell.
  const control = pick ? ladderOptions(model, D, input.grid, futuresControl(pick)) : null
  if (withOptions) outcomes.ladder_options = withOptions
  const order = STRATEGY_ORDER.filter((s) => s !== 'ladder_options' || withOptions != null)

  // The saving machinery (header): tonnage-weighted, against ratable.
  const demandT = D.map((d) => d.demandT)
  const totalT = sum(demandT)
  const meanT = totalT / D.length
  const savingOf = (x: StrategyOutcome, keep?: readonly boolean[]): number | null => {
    let num = 0
    let den = 0
    D.forEach((_, j) => {
      if (keep && !keep[j]) return
      num += (rat.achieved[j] - x.achieved[j]) * demandT[j]
      den += demandT[j]
    })
    return den > 0 ? num / den : null
  }
  const real = savingOf(model)!

  // Permutation of ladder_model's signal vector (header).
  let permutation: StrategyBacktestResult['permutation'] = null
  let permutationNote: string | null = null
  const nShifts = nt - 2 * MIN_SHIFT_MONTHS + 1
  if (nShifts < 1) permutationNote = `not run: ${nt} decision months allow no circular shift of at least ${MIN_SHIFT_MONTHS} months each way`
  else {
    const nulls: number[] = []
    for (let k = MIN_SHIFT_MONTHS; k <= nt - MIN_SHIFT_MONTHS; k++) {
      if (o.pause) await o.pause()
      nulls.push(savingOf(runModel((i) => input.signals[i0 + mod(i - i0 - k, nt)]))!)
    }
    const tol = TIE_TOL * Math.max(1, Math.abs(real))
    const atLeast = nulls.filter((x) => x >= real - tol).length
    permutation = { pValue: (1 + atLeast) / (1 + nulls.length), nullMean: meanOf(nulls), null95: quantile([...nulls].sort((a, b) => a - b), 0.95), nShifts: nulls.length }
  }

  // Ablation: each live signal gated in every decision month.
  const ablation: AblationRow[] = []
  for (const k of KEYS) {
    if (liveSignals[k] === 0) continue
    if (o.pause) await o.pause()
    const without = savingOf(runModel((i) => ablate(input.signals[i], k)))!
    ablation.push({ signal: k, liveMonths: liveSignals[k], savingWithoutPhpT: without, upliftPhpT: real - without })
  }

  // Regime windows: the delivery months inside each.
  const inWindow = input.regimes.map((w) => D.map((d) => regimesOfMonth(d.month, [w]).length > 0))
  const outsideAll = D.map((_, j) => !inWindow.some((w) => w[j]))

  // Rolling 12-delivery-month windows.
  const W = D.length - ROLL_MONTHS + 1
  const rolling = (x: StrategyOutcome): { saving: number[]; cost: number[] } => {
    const saving: number[] = []
    const cost: number[] = []
    for (let j = 0; j < W; j++) {
      let s = 0
      let c = 0
      let den = 0
      for (let q = j; q < j + ROLL_MONTHS; q++) {
        s += (rat.achieved[q] - x.achieved[q]) * demandT[q]
        c += x.achieved[q] * demandT[q]
        den += demandT[q]
      }
      saving.push(s / den)
      cost.push(c / den)
    }
    return { saving, cost }
  }

  // Tonnage-weighted means, accounted from the first month (algebraically Σ x·d ÷ Σ d; exact on a flat path).
  const weighted = (xs: readonly number[]): number => xs[0] + sum(xs.map((x, j) => (x - xs[0]) * demandT[j])) / totalT
  const ratablePhpPerT = weighted(rat.achieved)
  const results: StrategyBacktestResult[] = order.map((strategy) => {
    const x = outcomes[strategy]
    const achievedPhpPerT = weighted(x.achieved)
    const vec = D.map((_, j) => ((rat.achieved[j] - x.achieved[j]) * demandT[j]) / meanT)
    const ci = blockBootstrapCi(vec, o.block, o.draws, o.seed, meanStat)
    if (ci == null) throw new Error(`backtestLine(${input.commodity}): no bootstrap interval for ${strategy} (${vec.length} months, block ${o.block})`)
    const roll = rolling(x)
    const sortedCost = [...roll.cost].sort((a, b) => a - b)
    const bought = sum(x.bought.map((row) => sum(row)))
    return {
      commodity: input.commodity,
      strategy,
      periodFrom: D[0].month,
      periodTo: D[D.length - 1].month,
      achievedPhpPerT,
      ratablePhpPerT,
      // ratable against itself: every difference is exactly 0 (the same figures subtracted).
      savingPhpPerT: { mean: ratablePhpPerT - achievedPhpPerT, ciLo: Math.min(ci.lo, ci.hi), ciHi: Math.max(ci.lo, ci.hi) },
      pBeatRatable: strategy === 'ratable' ? null : roll.saving.filter((s) => s > 0).length / W,
      worst12m: Math.min(...roll.saving),
      cfar95: quantile(sortedCost, 0.95) - meanOf(roll.cost),
      turnover: bought / totalT,
      permutation: strategy === 'ladder_model' ? permutation : null,
      regimes: input.regimes.map((w, k) => ({ name: w.name, months: inWindow[k].filter(Boolean).length, savingExRegime: savingOf(x, inWindow[k].map((inside) => !inside)) })),
      modeledComponents: [...input.modeledComponents],
      path: D.map((d, j) => ({ month: d.month, achieved: x.achieved[j], ratable: rat.achieved[j], coverage: x.coverage[j] })),
    }
  })

  // Regime robustness and the headline (header).
  const lm = results.find((r) => r.strategy === 'ladder_model')!
  const p = lm.permutation?.pValue ?? null
  const passed = lm.savingPhpPerT.ciLo > 0 && p != null && p < BACKTEST_P_MAX
  const exAll = savingOf(model, outsideAll)
  const hurt = lm.regimes.filter((r) => r.months > 0 && !(r.savingExRegime != null && r.savingExRegime > 0))
  const regimeRobust = passed && exAll != null && exAll > 0 && hurt.length === 0
  const ciWords = `CI ${fmtNum(lm.savingPhpPerT.ciLo, 0)}…${fmtNum(lm.savingPhpPerT.ciHi, 0)}${p == null ? ', permutation not run' : `, p ${pValueText(p)}`}`
  const regimeNote = !passed
    ? `ladder_model has no significant saving vs ratable (${php(lm.savingPhpPerT.mean)}, ${ciWords}): not regime-robust`
    : regimeRobust
      ? `the saving holds with each window's months removed and with all of them removed (${php(exAll!)} over ${outsideAll.filter(Boolean).length} months)`
      : `the saving does not hold ex-regime: ${[...hurt.map((r) => `${r.name} (${r.savingExRegime == null ? 'no month left' : php(r.savingExRegime)} without its ${r.months} months)`), ...(exAll == null || !(exAll > 0) ? [`all windows (${exAll == null ? 'no month left' : php(exAll)})`] : [])].join('; ')}`
  const notes: string[] = [
    `policy v${input.policyVersion}, the version in force at the run, decides every decision month (bands, value thresholds, carry parameters): the backtest replays today's rules, not the rules of the time`,
    CARRY_NO_TREND_NOTE,
  ]
  if (KEYS.every((k) => liveSignals[k] === 0)) notes.push('no weighted signal was live in any decision month: ladder_model takes ladder_time’s decisions, and every shift ties')
  // ladder_options against ladder_model, paired month by month (a fairly priced option saves nothing on average against ratable by construction: the question is what it changes against the lock it replaces).
  let options: BacktestOptionsSummary | null = null
  if (withOptions && control) {
    const n = withOptions.calls + withOptions.collars
    const paired = (a: readonly number[], b: readonly number[]): { mean: number; ciLo: number; ciHi: number } | null => {
      if (n === 0) return null
      const v = D.map((_, j) => ((a[j] - b[j]) * demandT[j]) / meanT)
      const mean = v.reduce((s, x) => s + x, 0) / v.length
      const ci = blockBootstrapCi(v, o.block, o.draws, o.seed, meanStat)
      return { mean, ciLo: Math.min(ci?.lo ?? mean, ci?.hi ?? mean), ciHi: Math.max(ci?.lo ?? mean, ci?.hi ?? mean) }
    }
    const vsModel = paired(model.achieved, withOptions.achieved)
    const vsFutures = paired(control.achieved, withOptions.achieved)
    const drift = paired(model.achieved, control.achieved)
    const meanDiff = vsModel?.mean ?? 0
    options = {
      calls: withOptions.calls,
      collars: withOptions.collars,
      months: withOptions.optionedMonths,
      vsModelPhpT: vsModel,
      vsFuturesPhpT: vsFutures,
      deferralPhpT: drift,
      note:
        n === 0
          ? 'no decision of the period met the options rule (a dear price at a lead of 3 months or more): ladder_options is ladder_model'
          : `${withOptions.calls} call and ${withOptions.collars} collar tranche(s) over ${withOptions.optionedMonths} delivery month(s). Against ladder_model's full locks: ${php(meanDiff)}, of which deferring the physical to the last cell (basis, freight and FX left open; the same tranches locked on futures instead) is ${php(drift?.mean ?? 0)} and the options themselves ${php(vsFutures?.mean ?? 0)} (positive = cheaper). One tonne of option per tonne decided, at the money on the covering contract's close, Black-76 on the pricer's σ and r at each month-end; one price history, mostly one episode (2020–22); modeled`,
    }
  }
  const summary: BacktestCoreSummary = {
    ...base,
    options,
    period: { from: D[0].month, to: D[D.length - 1].month },
    decisionMonths: nt,
    ladderModel: { savingPhpT: lm.savingPhpPerT.mean, ciLo: lm.savingPhpPerT.ciLo, ciHi: lm.savingPhpPerT.ciHi, pValue: p, nShifts: lm.permutation?.nShifts ?? null, passed },
    permutationNote,
    regimeRobust,
    regimeNote,
    savingExAllRegimesPhpT: exAll,
    ablation,
    liveSignals,
    notes,
  }
  return { ok: true, results, summary }
}

/** The frozen BacktestView of a line's latest strategy backtest (U7's GET /views/strategy); null without rows. PURE. */
export function backtestViewOf(latest: { run: { summary?: Record<string, unknown> | null }; results: readonly StrategyBacktestResult[] } | null): BacktestView | null {
  if (latest == null || latest.results.length === 0) return null
  const r0 = latest.results[0]
  const months = monthsAhead(r0.periodFrom, r0.periodTo) + 1
  const lm = latest.results.find((r) => r.strategy === 'ladder_model')
  const robust = latest.run.summary?.regimeRobust
  return {
    line: r0.commodity,
    period: { from: r0.periodFrom, to: r0.periodTo },
    nYears: Math.round((months / 12) * 10) / 10,
    results: [...latest.results],
    permutationP: lm?.permutation?.pValue ?? null,
    regimeRobust: typeof robust === 'boolean' ? robust : null,
    options: (latest.run.summary?.options as BacktestOptionsSummary | null | undefined) ?? null,
  }
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

/** What one root's signals read, shared by the lines on it (milling and feed wheat: ZW). */
interface RootRead {
  root: HedgeRoot
  asset: AssetId
  bars: TargetBar[]
  bySymbol: Map<string, TargetBar[]>
  series: ValueMonth[]
  seriesStart: string | null
  seriesNotes: string[]
  seasonal: SignalRows['seasonal']
  cot: SignalRows['cot']
}

/** The root's bars, price target series, front outright walk-forward folds and COT points as of the run; yields the event loop between seasons. Reads only. */
async function readRoot(line: ProcCommodityId, asOf: string): Promise<RootRead> {
  const { root, asset } = targetRootOf(line)
  const bars = readRootContractBars(root, asOf)
  const series = priceTargetSeries(line, { asOf, bars })
  const months: ValueMonth[] = series.months.map((m) => ({ month: m.month, value: m.y }))
  const seriesStart = months[0]?.month ?? null
  // The quant engine's front outright (<root>.out): the stitched c0 of the stored contracts, cut at the as-of;
  // a fold per season the decisions can fall in (the value warm-up's end through the as-of's year).
  let seasonal: SignalRows['seasonal']
  const inst = getInstrument(`${root}.out`)
  const contracts = listContracts(root)
  if (seriesStart == null) seasonal = { unavailable: `no ${root} price target series: no decision month` }
  else if (inst == null) seasonal = { unavailable: `no quant instrument ${root}.out in the registry` }
  else if (contracts.length === 0) seasonal = { unavailable: `no ${root} contracts in the contracts table: no front outright (${root}.out) to walk forward` }
  else {
    const prepared = prepareContracts(root, contracts, bars.map((b) => ({ symbol: b.symbol, date: b.date, close: b.close, volume: null, openInterest: null })))
    const c0 = buildContinuousLegs(prepared, 0)[0]?.series ?? []
    const out = combineSeries([{ weight: 1, series: c0 }])
    if (out.length === 0) seasonal = { unavailable: `no ${root} front outright (${root}.out) on or before ${asOf}: the stored contracts hold no bar` }
    else {
      const first = yearOfDate(addMonths(seriesStart, VALUE_LOOKBACK_MONTHS))
      const o = { pointValue: inst.pointValue, cost: structureCost(inst) }
      const sorted = [...out].sort(byDate)
      const foldCache: FoldCache = new Map()
      const folds = new Map<number, SeasonalFold>()
      for (let year = first; year <= yearOfDate(asOf); year++) {
        await yieldLoop()
        folds.set(year, seasonalFoldAt(sorted, year, o, foldCache))
      }
      seasonal = { folds, source: `quant ${root}.out front outright (contract_bars stitched over the active months, cut at ${asOf})` }
    }
  }
  const cotSpec = UNIVERSE[asset].cot
  let cot: SignalRows['cot']
  if (cotSpec == null) cot = { market: null, unavailable: `${UNIVERSE[asset].label} has no COT market (shared/universe.ts)` }
  else {
    let reports = readCotReports(cotSpec.market, cotSpec.report)
    if (reports.length === 0 && cotSpec.report === 'disagg') reports = readCot(cotSpec.market).map(fromCotRow)
    cot = { market: cotSpec.market, points: cotPoints(reports) }
  }
  return { root, asset, bars, bySymbol: barsBySymbol(bars), series: months, seriesStart, seriesNotes: series.notes, seasonal, cot }
}

/** What the reader adds to a run's summary. */
export interface BacktestReaderSummary {
  path: { line: ProcCommodityId; lane: string; origin: string; routeId: string; fxSource: string | null; missing: string[]; notes: string[] } | null
  demand: { derivation: string; reason: string | null; missingCalendarMonths: number[] } | null
  costs: { root: HedgeRoot; lotT: number; commissionUsdPerLot: number; bidAskUsdPerLot: number; physicalPremiumUsdT: number; perTonneUsd: number } | null
  /** The seasonal walk-forward per season (what the seasonal component read in each decision year), or why there is none. */
  seasonal: { source: string | null; unavailable: string | null; seasons: { year: number; status: ValidationStatus; window: string | null; reason: string }[] } | null
  /** The first decision month the 48-month value warm-up allows; null without a target series. */
  warmUpFrom: string | null
  durationMs: number
}

/** A backtest run's summary (StrategyRun.summary of kind 'backtest'). */
export type StrategyBacktestSummary = BacktestCoreSummary & BacktestReaderSummary

/**
 * What fills a root's contract-bar history, named by the reader's states of a missing or too short one:
 * the free import of the sibling repo's Databento store, else a priced pull, both dry runs until
 * confirm=yes (the forecast router's and alerts.ts's own commands). Not the nightly incremental job: it
 * only extends a root that already holds Databento history.
 */
const historyFix = (root: HedgeRoot): string =>
  `fill the ${root} contract_bars history: npm run data:import-cf -- cf=<its data dir> roots=${root} (free) or npm run data:backfill -- roots=${root} schemas=ohlcv-1d (paid), each a dry run until confirm=yes`

/** The inputs of one line, or its explicit state; yields the event loop between its phases. Reads only. */
async function readLineInputs(line: BacktestRunLine, asOf: string, policy: ProcPolicyVersion, cache: Map<HedgeRoot, RootRead>): Promise<{ input: LineBacktestInput; reader: Omit<BacktestReaderSummary, 'durationMs'> } | { reason: string; reader: Omit<BacktestReaderSummary, 'durationMs'> }> {
  const { root } = targetRootOf(line)
  const rr = cache.get(root) ?? (await readRoot(line, asOf))
  cache.set(root, rr)
  await yieldLoop()
  const path = landedPath(line, { asOf, bars: rr.bars })
  await yieldLoop()
  const lane = `${line} lane (backtest/paths.ts PATH_LANES)`
  const tick = SPECS[root]?.tickValue
  if (tick == null || !Number.isFinite(tick)) throw new Error(`no tick value for ${root} in the quant specs`)
  const lotT = lotTonnes(root)
  const perTonneUsd = (COMMISSION_USD_PER_LOT + tick) / lotT + PHYSICAL_PREMIUM_USD_T
  const warmUpFrom = rr.seriesStart ? addMonths(rr.seriesStart, VALUE_LOOKBACK_MONTHS) : null
  const reader: Omit<BacktestReaderSummary, 'durationMs'> = {
    path: { line, lane, origin: path.origin, routeId: path.routeId, fxSource: path.fxSource, missing: path.missing, notes: path.notes },
    demand: null,
    costs: { root, lotT, commissionUsdPerLot: COMMISSION_USD_PER_LOT, bidAskUsdPerLot: tick, physicalPremiumUsdT: PHYSICAL_PREMIUM_USD_T, perTonneUsd },
    seasonal:
      'unavailable' in rr.seasonal
        ? { source: null, unavailable: rr.seasonal.unavailable, seasons: [] }
        : {
            source: rr.seasonal.source,
            unavailable: null,
            seasons: [...rr.seasonal.folds.values()].map((f) => ({ year: f.year, status: f.status, window: f.window ? `${f.window.side} doy ${f.window.entryDoy} → ${f.window.exitDoy} (in sample ${fmtNum(f.window.winRate * 100, 0)} % of ${f.window.years} seasons)` : null, reason: f.reason })),
          },
    warmUpFrom,
  }
  if (warmUpFrom == null) return { reason: `No decision backtest: no complete month of ${root} history (the price target series is empty${rr.seriesNotes[0] ? `: ${rr.seriesNotes[0]}` : ''}) — the 48-month value warm-up cannot start; ${historyFix(root)}`, reader }
  const pm = path.months.filter((m) => m.month >= warmUpFrom)
  if (pm.length === 0) return { reason: `No decision backtest: the landed path of ${line} holds no decision month from ${warmUpFrom} (the end of the 48-month value warm-up) to ${addMonths(monthOf(asOf), -1)}; ${historyFix(root)}`, reader }
  const months = pm.map((m) => m.month)
  const grid: PriceGrid = {
    months,
    landed: pm.map((m) => Array.from({ length: 12 }, (_, k) => m.cells.find((c) => c.h === k + 1)?.landedPhpT ?? null)),
    costPhpT: pm.map((m) => (m.fx.usdPhp != null && m.fx.usdPhp > 0 ? perTonneUsd * m.fx.usdPhp : null)),
    // Options program Stage 7: the covering contract's close per cell and the month's spot (ladder_options).
    futuresUsdT: pm.map((m) => Array.from({ length: 12 }, (_, k) => m.cells.find((c) => c.h === k + 1)?.futuresUsdT ?? null)),
    usdPhp: pm.map((m) => (m.fx.usdPhp != null && m.fx.usdPhp > 0 ? m.fx.usdPhp : null)),
  }
  // The live pricer's σ and r of the cell's covering contract at the month-end (point in time: its bars on or before it), read lazily.
  const markets: OptionMarketCache = new Map()
  const optionMarketAt = (i: number, h: number): { sigma: number; r: number } | null => {
    const m = months[i]
    if (m == null) return null
    const res = cachedOptionMarket(markets, { root, contractMonth: tradingCoverMonth(root, addMonths(m, h)), commodity: line, asOf: monthEnd(m), policy: policy.policy })
    return res.ok && Number.isFinite(res.market.sigma) && res.market.sigma > 0 ? { sigma: res.market.sigma, r: res.market.r } : null
  }
  const deliveries = monthRange(addMonths(months[0], 12), Math.max(0, months.length - 11))
  const dp = demandPath(line, deliveries, { asOf })
  const byMonth = new Map(dp.months.map((m) => [m.month, m.p50]))
  reader.demand = { derivation: dp.derivation, reason: dp.reason, missingCalendarMonths: dp.missingCalendarMonths }
  if (dp.missingCalendarMonths.length === 12) return { reason: `No decision backtest: ${dp.reason ?? `no requirement for ${line}`} — ${EMPTY_REQUIREMENTS_NOTE}`, reader }
  await yieldLoop()
  const signals = pointInTimeSignals({
    line,
    root,
    asset: rr.asset,
    months,
    thresholds: valueThresholds(policy.policy),
    series: rr.series,
    bySymbol: rr.bySymbol,
    cpi: readMacro(CPI_SERIES).map((p) => ({ date: p.date, value: p.value })),
    cpiLagDays: macroLagDays(CPI_SERIES),
    usdPhp: pm.map((m) => m.fx.usdPhp),
    fxSource: path.fxSource,
    carry: policy.policy.carry,
    seasonal: rr.seasonal,
    cot: rr.cot,
  })
  const modeledComponents = [
    ...path.modeledComponents,
    `demand: ${dp.derivation}; P10 at each decision's own horizon (requirementBand: P50 × (1 − 5 % at h1 … 20 % at h12)); modeled`,
    `costs: commission ${COMMISSION_USD_PER_LOT} USD + bid/ask one tick ${tick} USD per ${root} lot of ${fmtNum(lotT, 2)} t, + a physical premium of ${PHYSICAL_PREMIUM_USD_T} USD/t = ${fmtNum(perTonneUsd, 3)} USD/t on every tonne bought, at the decision month's spot; modeled`,
    'delivery: what a strategy leaves open after its decision at D − 1 is bought at the h = 1 cell (the path holds no delivery-month price); modeled',
    "ladder_options: ladder_model's tonnes; a tranche the live structure rule protects with an option (a dear price at a lead of 3 months or more) is bought physical at D's h = 1 cell with a call at the money, or a zero-cost collar capped at the forward + the policy's collarCapPct, on the covering contract's close — Black-76 on the live pricer's σ and r at the month-end (its realised vol then), T to D's h = 1 month, premium at the decision month's spot, payoff at the h = 1 close and spot; one tonne of option per tonne decided (the live seam books tonnes ÷ delta); modeled",
  ]
  return {
    input: { commodity: line, asOf, policy: policy.policy, policyVersion: policy.version, grid, demand: (m) => byMonth.get(m) ?? null, signals, regimes: backtestRegimes(rr.asset), modeledComponents, optionMarketAt },
    reader,
  }
}

export interface StrategyBacktestOptions {
  /** The as-of (UTC today when omitted); a future one is refused (StrategyAsOfError). */
  asOf?: string
  /** One line; every line when omitted. */
  line?: ProcCommodityId
  /** Today (tests); UTC today when omitted. */
  today?: string
  /** The runs' tag (the book's, bookTag(), when omitted). */
  tag?: ProcTag
  /** Bootstrap draws (BOOTSTRAP_DRAWS when omitted). */
  bootstrapDraws?: number
}

export interface StrategyBacktestLineResult {
  line: ProcCommodityId
  /** succeeded: rows stored; unavailable: a run stored with its explicit state and no rows; empty: no backtest for the line by design (nothing stored); failed: the run is marked failed. */
  status: 'succeeded' | 'unavailable' | 'empty' | 'failed'
  runId: number | null
  message: string
  durationMs: number
  ladderModel: BacktestCoreSummary['ladderModel']
}

export interface StrategyBacktestRunResult {
  asOf: string
  lines: StrategyBacktestLineResult[]
  summary: string
}

const NOOP: JobContext = { progress() {}, log() {}, runId: null }
const todayUtc = (): string => new Date().toISOString().slice(0, 10)
/** Yield the event loop (the job runs in the API process). */
const yieldLoop = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve))

/** The headline sentence of a line's ladder_model result. */
function headline(lm: NonNullable<BacktestCoreSummary['ladderModel']>): string {
  return `ladder_model saving vs ratable ${fmtSigned(lm.savingPhpT, 0)} PHP/t (CI ${fmtNum(lm.ciLo, 0)}…${fmtNum(lm.ciHi, 0)}${lm.pValue == null ? ', no permutation' : `, p ${pValueText(lm.pValue)} over ${lm.nShifts} shifts`})${lm.passed ? ', passed' : ''}`
}

/** One line's backtest run (header): create → compute → insert + complete in one transaction; fail outside it. */
async function runLine(line: ProcCommodityId, sh: { asOf: string; policy: ProcPolicyVersion; tag: ProcTag; draws: number; cache: Map<HedgeRoot, RootRead> }, ctx: JobContext): Promise<StrategyBacktestLineResult> {
  const started = Date.now()
  if (!(BACKTEST_RUN_LINES as readonly string[]).includes(line)) return { line, status: 'empty', runId: null, message: noBacktestReason(line), durationMs: 0, ladderModel: null }
  const failed = (runId: number | null, err: unknown): StrategyBacktestLineResult => {
    const message = err instanceof Error ? err.message : String(err)
    if (runId != null) failStrategyRun(runId, message)
    ctx.log(`${line}: strategy backtest failed — ${message}`)
    return { line, status: 'failed', runId, message, durationMs: Date.now() - started, ladderModel: null }
  }
  const params = { asOf: sh.asOf, line, seed: BACKTEST_SEED, bootstrapDraws: sh.draws, blockMonths: BLOCK_MONTHS, minDeliveryMonths: MIN_DELIVERY_MONTHS, minShiftMonths: MIN_SHIFT_MONTHS }
  let runId: number
  try {
    runId = createStrategyRun({ kind: 'backtest', commodity: line, asOf: sh.asOf, params, manifest: {}, policyVersion: sh.policy.version, jobRunId: ctx.runId, tag: sh.tag })
  } catch (err) {
    return failed(null, err)
  }
  try {
    const read = await readLineInputs(line as BacktestRunLine, sh.asOf, sh.policy, sh.cache)
    const readMs = Date.now() - started
    const out: LineBacktestOutput =
      'reason' in read
        ? { ok: false, reason: read.reason, summary: emptySummary(line, sh.asOf, sh.policy.version, read.reason) }
        : await backtestLine({ ...read.input, options: { bootstrapDraws: sh.draws, pause: yieldLoop } })
    const durationMs = Date.now() - started
    ctx.log(`${line}: inputs read in ${readMs} ms, backtest computed in ${durationMs - readMs} ms`)
    const summary: StrategyBacktestSummary = { ...out.summary, ...read.reader, durationMs }
    const manifest = { path: read.reader.path, costs: read.reader.costs, signals: 'value, seasonal, carry and COT point in time at each decision month-end; the forecast gated throughout', forecast: FORECAST_GATED_IN_BACKTEST, carry: CARRY_NO_TREND_NOTE }
    withTransaction(() => {
      if (out.ok) insertStrategyBacktests(runId, out.results)
      completeStrategyRun(runId, { summary, manifest, durationMs })
    })
    if (!out.ok) {
      ctx.log(`${line}: ${out.reason}`)
      return { line, status: 'unavailable', runId, message: out.reason, durationMs, ladderModel: null }
    }
    const lm = out.summary.ladderModel!
    return { line, status: 'succeeded', runId, message: `${out.summary.period!.from} → ${out.summary.period!.to} (${out.summary.deliveryMonths} months): ${headline(lm)}`, durationMs, ladderModel: lm }
  } catch (err) {
    return failed(runId, err)
  }
}

/** The summary of a run whose inputs are missing (the explicit state before the core). PURE. */
function emptySummary(line: ProcCommodityId, asOf: string, policyVersion: number, reason: string): BacktestCoreSummary {
  return {
    line,
    asOf,
    policyVersion,
    reason,
    period: null,
    deliveryMonths: 0,
    decisionMonths: 0,
    dropped: { count: 0, first: [] },
    ladderModel: null,
    permutationNote: null,
    regimeRobust: null,
    regimeNote: null,
    savingExAllRegimesPhpT: null,
    ablation: [],
    liveSignals: { value: 0, seasonal: 0, forecast: 0, carry: 0, cot: 0 },
    forecast: FORECAST_GATED_IN_BACKTEST,
    options: null,
    notes: [],
  }
}

/**
 * The decision backtest (header): for every line (or `opts.line`) at `opts.asOf` (UTC today when omitted;
 * a future as-of is refused with StrategyAsOfError before anything is read or written), one backtest run
 * per line with a landed path; sugar, molasses, ethanol and malt answer their explicit state and store
 * nothing. A line that fails is marked failed and the others run. Returns per line what happened and one
 * summary sentence; never throws for a line's failure.
 */
export async function runStrategyBacktest(ctx: JobContext = NOOP, opts: StrategyBacktestOptions = {}): Promise<StrategyBacktestRunResult> {
  const today = opts.today ?? todayUtc()
  const asOf = assertStrategyAsOf(opts.asOf ?? today, today)
  if (opts.line != null && !isProcCommodity(opts.line)) throw new Error(`runStrategyBacktest: unknown line ${JSON.stringify(opts.line)}`)
  const draws = opts.bootstrapDraws ?? BOOTSTRAP_DRAWS
  if (!Number.isInteger(draws) || draws < 1) throw new Error(`runStrategyBacktest: bootstrapDraws must be a positive integer (got ${draws})`)
  const lines: ProcCommodityId[] = opts.line ? [opts.line] : [...PROC_COMMODITY_IDS]
  ensureProcurement()
  const sh = { asOf, policy: currentPolicy(), tag: opts.tag ?? bookTag(), draws, cache: new Map<HedgeRoot, RootRead>() }
  const results: StrategyBacktestLineResult[] = []
  for (const [i, line] of lines.entries()) {
    await yieldLoop()
    ctx.progress(0.02 + (0.96 * i) / lines.length, `${line}: strategy backtest as of ${asOf}`)
    results.push(await runLine(line, sh, ctx))
  }
  const ran = results.filter((r) => r.status !== 'empty')
  const ok = results.filter((r) => r.status === 'succeeded')
  const parts = ok.map((r) => `${r.line}: ${headline(r.ladderModel!)}`)
  const unavailable = results.filter((r) => r.status === 'unavailable').map((r) => `${r.line} (${r.message})`)
  const bad = results.filter((r) => r.status === 'failed').map((r) => `${r.line} (${r.message})`)
  const empty = results.filter((r) => r.status === 'empty').map((r) => r.line)
  const summary = `strategy backtest as of ${asOf}: ${ok.length} of ${ran.length} line${ran.length === 1 ? '' : 's'}${parts.length ? ` — ${parts.join('; ')}` : ''}${unavailable.length ? ` · unavailable: ${unavailable.join('; ')}` : ''}${bad.length ? ` · failed: ${bad.join('; ')}` : ''}${empty.length ? ` · no decision backtest: ${empty.join(', ')}` : ''}`
  ctx.progress(1, summary)
  return { asOf, lines: results, summary }
}
