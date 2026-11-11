// HTTP surface of the procurement price forecasts (Stage 8, S8-6), mounted at
// /api/procurement/forecast by ../router.ts AFTER its ensureProcurement middleware, so behind
// requireModule('procurement'). Reads of the stored runs and vintages (forecast/repo.ts) — none
// spawns Python (facts §1: only the jobs and the CLI do) — plus POST /run, which starts a job.
// Decisions a reader must know:
// - createForecastRouter(wrap) takes the module's error wrapper as a PARAMETER (importing it from
//   ../router.js would be an import cycle), as data/router.ts does. A local layer maps the forecast
//   repository's ForecastRepoError to 400 invalid (409 conflict when it carries a SQLite code) and a
//   line without a price run to 400, before wrap (ZodError 400, JobBusyError 409, anything else 500).
// - Every GET takes a line and answers its price run's figures: GET /feed_wheat/... reads
//   milling_wheat's run (priceRunLine; `line` and `runLine` both answered). A line without a listed
//   future (malt) is not an error: 200 with status 'not_computed' and the cost build-up sentence.
// - Status of a line, from its latest SUCCEEDED backtest (service.ts lineForecastState):
//   'not_computed' (no backtest, a backtest with no origin — the needs-96-months or gap sentence —
//   or, on /fan and /live, no live vintage yet) with `message` and the `action` that fills it (the
//   backtest command; for a gap, the months and the commands that fill their contract bars, then
//   the backtest; for a short history, nothing to run until it allows an origin);
//   'track_record_building' (fewer than MIN_SCORED_ORIGINS origins scored at RELIABILITY_HORIZON:
//   the figures are shown, flagged); 'ok'. An empty state is never a 404.
// - The scorecard: the leaderboard from one bucket's rows (default OUTLOOK_HEADLINE_BUCKET 'h1-3',
//   window expanding), one row per method of the run, sorted by rRMSE vs futures (the futures row is
//   1 by definition): ci the stored bootstrap CI, crpsSkill = 1 − crps / crps(futures), dmP the
//   bucket's dm_p_futures, n the origins scored at every horizon of the bucket (the DM row's n; the
//   futures row takes the origins scored at the bucket's largest horizon), family from the method
//   registry as views.ts labels it (naive and snaive 'naive', the futures strip 'futures', the WASDE
//   season-average price 'judgment': a USDA committee projection). `validation` and `gate` are the
//   promotion gate per horizon (repo.ts gateByHorizon: the lowest-rRMSE method's status, the promoted
//   method, every candidate). Reliability per horizon is the method the fan shows there: rmse,
//   band90 = the mean half-width (q0.95 − q0.05) / 2 of its backtest points, and a sentence built
//   from those numbers; below MIN_SCORED_ORIGINS origins scored at that horizon rmse and band90 are
//   null and the sentence says the track record is building (facts §5b withholds them).
// - The fan: the live vintages of one origin (default the latest), per horizon the method the latest
//   backtest promotes (repo.ts promotedByHorizon; 'futures' when none passed or there is no
//   backtest), the futures vintage when the promoted method has no vintage there (counted in
//   `fallbacks`; that row's validation is 'untested', the futures benchmark is never gated), the
//   futures vintage beside it, and the asked line's budget USD/t of the month.
// - The hedgehog: the last `vintages` (default 60, at most 120) origins of the latest backtest
//   (expanding window) plus every live origin, each a 12-month path of the P50 (q0.5, else the point)
//   of the method shown at each horizon; dates are 'YYYY-MM' months, vintages aligned on them; the
//   realised values are the target series (targets.ts) read from the first date's month only.
// - POST /run { line, kind: 'backtest' | 'live', force? } starts procurement.backtest or
//   procurement.forecast for that line (202); 409 while a forecast-folder job runs (the job refuses
//   inside its promise too); 400 for a line without a price run or `force` on a backtest.
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import type { Provenance } from '../../../shared/api.js'
import { FORECAST_METHODS, FORECAST_METHOD_IDS, MIN_SCORED_ORIGINS, addMonths, commoditySchema, isMonth, isoDateSchema, monthEnd, monthOf, type ForecastMethodId, type ProcCommodityId } from '../../../shared/procurement.js'
import {
  HORIZONS,
  HORIZON_BUCKET_IDS,
  OUTLOOK_HEADLINE_BUCKET,
  RELIABILITY_HORIZON,
  priceRunLine,
  type FvaStep,
  type HorizonBucket,
  type LeaderboardRow,
  type LiveForecast,
  type MethodFamilyLabel,
  type QuantileKey,
  type Scorecard,
  type ValidationStatus,
} from '../../../shared/procurement/forecast.js'
import { runJob } from '../../jobs/registry.js'
import { JOB_BACKTEST, JOB_FORECAST, assertForecastJobsIdle } from '../jobs.js'
import { budgetFor } from '../repo.js'
import {
  ForecastRepoError,
  gateByHorizon,
  latestLiveOrigin,
  latestRun,
  listRuns,
  readFva,
  readLive,
  readLiveScores,
  readPoints,
  readScores,
  type ForecastRunRecord,
  type HorizonGate,
  type StoredLiveScore,
} from './repo.js'
import { FORECAST_TARGET, backtestAction, hasPriceRun, lineForecastState, liveAction, scoredOriginsAt } from './service.js'
import { priceTargetSeries, readRootContractBars, targetRootOf, todayUtc } from './targets.js'

export type ForecastRouteHandler = (req: Request, res: Response) => unknown
/** The module's error wrapper (../router.ts `wrap`), handed in to avoid the import cycle (header). */
export type ForecastRouteWrap = (fn: ForecastRouteHandler) => (req: Request, res: Response) => Promise<void>

export type ForecastStatus = 'ok' | 'not_computed' | 'track_record_building'

/** What every GET of a line answers besides its figures (header). */
export interface ForecastLineState {
  /** The line asked for. */
  line: ProcCommodityId
  /** The line whose price run answers (priceRunLine). */
  runLine: ProcCommodityId
  target: typeof FORECAST_TARGET
  status: ForecastStatus
  /** Why the figures are empty or flagged; null when status is 'ok'. */
  message: string | null
  /** What fills them (a job or a command), or why nothing does; null when nothing is needed. */
  action: string | null
  /** The latest succeeded backtest of the run line; null before the first. */
  backtestRunId: number | null
  /** Origins scored at RELIABILITY_HORIZON in that backtest (0 without scores). */
  scoredOrigins: number
  requiredOrigins: number
}

const PROVENANCE_NOTE = 'Lite mode: statsmodels ETS / Theta / SARIMAX and xgboost quantile regression; Chronos-2 and LightGBM are not run'

/** The gap sentence of a hand-off without an origin (export.ts; service.ts noOriginReason passes it through, alone or after the needs-96 one). */
const GAP_NOTE_RE = /gap months? inside the series/

/**
 * What fills the state of a backtest without scores (header). For a gap inside the series: the gap
 * months (the run's stored export manifest lists them) and the commands that fill their contract
 * bars — the free import of the sibling repo's store and a priced Databento pull, both dry runs
 * until confirm=yes — then the backtest. Otherwise the history itself has to grow.
 */
function noOriginAction(runLine: ProcCommodityId, backtest: ForecastRunRecord, note: string | null): string {
  if (note == null || !GAP_NOTE_RE.test(note)) return 'Nothing to run until the contract history allows an origin: procurement.backtest picks the line up then'
  const { root } = targetRootOf(runLine)
  const listed = (backtest.manifest as unknown as { gaps?: unknown }).gaps
  const gaps = (Array.isArray(listed) ? listed : []).map((g) => (typeof g === 'string' ? g.slice(0, 7) : '')).filter(isMonth).sort()
  const months = gaps.length > 0 ? `the gap month${gaps.length === 1 ? '' : 's'} ${gaps.join(', ')}` : 'the gap months'
  const window = gaps.length > 0 ? ` start=${gaps[0]}-01 end=${addMonths(gaps[gaps.length - 1], 1)}-01` : ''
  return (
    `Fill ${months} with ${root} contract bars, then run the backtest again (Data Center → Jobs, procurement.backtest, or npm run proc:backtest -- line=${runLine}): ` +
    `npm run data:import-cf -- cf=<its data dir> roots=${root} imports the sibling repo's Databento bars (free; a dry run until confirm=yes), ` +
    `npm run data:backfill -- roots=${root} schemas=ohlcv-1d${window} prices a Databento pull (a dry run; confirm=yes downloads it, paid)`
  )
}

/** The state of a line from its latest backtest (header). */
export function lineState(line: ProcCommodityId): ForecastLineState {
  const runLine = priceRunLine(line)
  const base = { line, runLine, target: FORECAST_TARGET, requiredOrigins: MIN_SCORED_ORIGINS }
  if (!hasPriceRun(runLine)) {
    return { ...base, status: 'not_computed', message: `${line} has no listed future: no price forecast (a cost build-up applies)`, action: 'No command computes it: the line is priced by a cost build-up', backtestRunId: null, scoredOrigins: 0 }
  }
  const s = lineForecastState(runLine)
  if (!s.backtest) return { ...base, status: 'not_computed', message: `No forecast backtest of ${runLine} yet`, action: backtestAction(runLine), backtestRunId: null, scoredOrigins: 0 }
  if (!s.scored) return { ...base, status: 'not_computed', message: s.note, action: noOriginAction(runLine, s.backtest, s.note), backtestRunId: s.backtest.id, scoredOrigins: 0 }
  if (s.scoredOrigins < MIN_SCORED_ORIGINS) {
    return { ...base, status: 'track_record_building', message: `Track record building: ${s.scoredOrigins} of ${MIN_SCORED_ORIGINS} origins scored ${RELIABILITY_HORIZON} months ahead`, action: null, backtestRunId: s.backtest.id, scoredOrigins: s.scoredOrigins }
  }
  return { ...base, status: 'ok', message: null, action: null, backtestRunId: s.backtest.id, scoredOrigins: s.scoredOrigins }
}

const provenance = (source: string, asOf: string | null, note?: string): Provenance => ({ source, asOf, ...(note ? { note } : {}) })
const runSource = (run: ForecastRunRecord | null): string => (run ? `proc_forecast_runs #${run.id} (${run.kind}, ${run.env.mode} mode)` : 'proc_forecast_runs')
const latestBacktest = (state: ForecastLineState): ForecastRunRecord | null => (state.backtestRunId == null ? null : latestRun('backtest', state.runLine, FORECAST_TARGET))

/**
 * The state of figures that exist without a scored backtest (live vintages, a fan): the track
 * record is building — no method has passed the gate, so every horizon shows the futures vintage,
 * untested — rather than 'not computed'.
 */
function withVintages(state: ForecastLineState): ForecastLineState {
  if (state.status !== 'not_computed' || !hasPriceRun(state.runLine)) return state
  return { ...state, status: 'track_record_building', message: `${state.message}: the futures-implied vintages are shown, every horizon untested` }
}
const H = Array.from({ length: HORIZONS }, (_, i) => i + 1)
/** The largest horizon a bucket pools (h1 → 1, all → 12). */
const BUCKET_END: Record<HorizonBucket, number> = { h1: 1, 'h1-3': 3, 'h4-6': 6, 'h7-12': 12, all: 12 }

/** The family label of a method (header), as views.ts methodFamily labels the Outlook's leaderboard: futures 'futures', the WASDE season-average price 'judgment' (a USDA committee projection), naive and snaive 'naive'. PURE. */
export function familyOf(method: ForecastMethodId): MethodFamilyLabel {
  if (method === 'futures') return 'futures'
  if (method === 'wasde') return 'judgment'
  const family = FORECAST_METHODS[method].family
  if (family === 'benchmark') return 'naive'
  if (family === 'statistical') return 'stat'
  if (family === 'foundation') return 'tsfm'
  return family
}

const p50Of = (q: Partial<Record<QuantileKey, number>>, point: number | null): number | null => q['0.5'] ?? point

// ---------------------------------------------------------------------------
// Scorecard
// ---------------------------------------------------------------------------

/** The shared Scorecard (its target narrowed to the one run) with the line's state. */
export interface ScorecardResponse extends Omit<Scorecard, 'target'>, ForecastLineState {
  bucket: HorizonBucket
  window: 'expanding' | 'fixed'
  /** The promotion gate at every horizon (best, promoted, every candidate). */
  gate: HorizonGate[]
  /** The warnings of the backtest RESULT (fills, skips, borrowed quantiles …). */
  warnings: string[]
}

const LEADERBOARD_METRICS = ['rrmse_futures', 'crps', 'cov80', 'cov90', 'winkler90', 'dir_acc', 'pt_p', 'dm_p_futures', 'rmse'] as const

/** The leaderboard of one bucket (header), sorted by rRMSE vs futures (null last). */
function leaderboardOf(runId: number, bucket: HorizonBucket, window: 'expanding' | 'fixed', originsAtEnd: number): LeaderboardRow[] {
  const rows = readScores(runId, { window, bucket, horizon: null, regime: null, metric: [...LEADERBOARD_METRICS] })
  const byMethod = new Map<ForecastMethodId, Map<string, (typeof rows)[number]>>()
  for (const r of rows) {
    const m = byMethod.get(r.method) ?? new Map()
    m.set(r.metric, r)
    byMethod.set(r.method, m)
  }
  const futuresCrps = byMethod.get('futures')?.get('crps')?.value ?? null
  const out: LeaderboardRow[] = []
  for (const [method, m] of byMethod) {
    const futures = method === 'futures'
    const rr = m.get('rrmse_futures')
    const crps = m.get('crps')?.value ?? null
    out.push({
      method,
      family: familyOf(method),
      rrmseVsFutures: futures ? 1 : (rr?.value ?? null),
      ci: !futures && rr?.ciLo != null && rr.ciHi != null ? [rr.ciLo, rr.ciHi] : null,
      crpsSkill: crps != null && futuresCrps != null && futuresCrps > 0 ? 1 - crps / futuresCrps : null,
      coverage80: m.get('cov80')?.value ?? null,
      coverage90: m.get('cov90')?.value ?? null,
      winkler90: m.get('winkler90')?.value ?? null,
      hitRate: m.get('dir_acc')?.value ?? null,
      ptP: m.get('pt_p')?.value ?? null,
      dmP: futures ? null : (m.get('dm_p_futures')?.value ?? null),
      n: m.get('dm_p_futures')?.n ?? originsAtEnd,
      cleanWindow: true,
      licence: FORECAST_METHODS[method].licence,
    })
  }
  return out.sort((a, b) => (a.rrmseVsFutures ?? Infinity) - (b.rrmseVsFutures ?? Infinity) || METHOD_ORDER(a.method) - METHOD_ORDER(b.method))
}

const METHOD_ORDER = (m: ForecastMethodId): number => FORECAST_METHOD_IDS.indexOf(m)

const usd = (x: number): string => `USD ${x.toFixed(1)}/t`
const pct = (x: number): string => `${Math.round(x * 100)} %`

/** Reliability of the method shown at each horizon (header): withheld (rmse and band90 null) below MIN_SCORED_ORIGINS origins scored there. */
function reliabilityOf(runId: number, window: 'expanding' | 'fixed', promoted: Record<number, ForecastMethodId>): Scorecard['reliability'] {
  const methods = [...new Set(H.map((h) => promoted[h] ?? 'futures'))]
  const points = readPoints(runId, { method: methods, window })
  const scores = readScores(runId, { method: methods, window, metric: ['rmse', 'cov90'], regime: null }).filter((s) => s.horizon != null)
  return H.map((h) => {
    const method = promoted[h] ?? 'futures'
    const rmseRow = scores.find((s) => s.method === method && s.horizon === h && s.metric === 'rmse')
    const n = rmseRow?.n ?? 0
    const ahead = `${h} month${h === 1 ? '' : 's'} ahead`
    if (n < MIN_SCORED_ORIGINS) return { horizon: h, rmse: null, band90: null, sentence: `Track record building: ${n} of ${MIN_SCORED_ORIGINS} origins scored ${ahead}` }
    const cov90 = scores.find((s) => s.method === method && s.horizon === h && s.metric === 'cov90')?.value ?? null
    const halves = points.filter((p) => p.method === method && p.horizon === h && p.quantiles['0.95'] != null && p.quantiles['0.05'] != null).map((p) => ((p.quantiles['0.95'] as number) - (p.quantiles['0.05'] as number)) / 2)
    const band90 = halves.length > 0 ? halves.reduce((s, x) => s + x, 0) / halves.length : null
    const rmse = rmseRow?.value ?? null
    const Ahead = `${ahead[0].toUpperCase()}${ahead.slice(1)}`
    const band = band90 != null ? `; its 5–95 % band averaged ±${usd(band90)}${cov90 != null ? ` and held ${pct(cov90)} of the outcomes` : ''}` : ''
    const sentence = rmse == null ? `${Ahead}, the ${method} forecast has no RMSE stored (${n} origins scored)${band}` : `${Ahead}, the ${method} forecast missed by ${usd(rmse)} (RMSE over ${n} origins)${band}`
    return { horizon: h, rmse, band90, sentence }
  })
}

/** GET /:line/scorecard (header). */
export function scorecardFor(line: ProcCommodityId, opts: { bucket?: HorizonBucket; window?: 'expanding' | 'fixed' } = {}): ScorecardResponse {
  const bucket = opts.bucket ?? OUTLOOK_HEADLINE_BUCKET
  const window = opts.window ?? 'expanding'
  const state = lineState(line)
  const run = latestBacktest(state)
  const empty: ScorecardResponse = {
    ...state,
    commodity: state.runLine,
    runId: run?.id ?? null,
    dataThrough: run?.dataThrough ?? null,
    originsScored: {},
    trackRecordBuilding: state.scoredOrigins < MIN_SCORED_ORIGINS,
    leaderboard: [],
    fva: [],
    reliability: [],
    validation: {},
    bucket,
    window,
    gate: [],
    warnings: run?.summary?.warnings ?? [],
    provenance: provenance(runSource(run), run?.dataThrough ?? null, PROVENANCE_NOTE),
  }
  if (!run || state.status === 'not_computed') return empty
  const originsScored = Object.fromEntries(H.map((h) => [h, scoredOriginsAt(run.id, h, window)]))
  const gate = gateByHorizon(run.id, window)
  const promoted = Object.fromEntries(gate.map((g) => [g.horizon, g.promoted])) as Record<number, ForecastMethodId>
  return {
    ...empty,
    originsScored,
    leaderboard: leaderboardOf(run.id, bucket, window, originsScored[BUCKET_END[bucket]] ?? 0),
    fva: readFva(run.id),
    reliability: reliabilityOf(run.id, window, promoted),
    validation: Object.fromEntries(gate.map((g) => [g.horizon, g.status])) as Record<number, ValidationStatus>,
    gate,
  }
}

// ---------------------------------------------------------------------------
// Fan
// ---------------------------------------------------------------------------

export interface FanRow {
  h: number
  /** 'YYYY-MM'. */
  targetMonth: string
  /** The method shown at h (the promoted one, or futures: see `fallback`); null without any vintage there. */
  method: ForecastMethodId | null
  /** The promoted method had no vintage at h: the futures vintage is shown. */
  fallback: boolean
  /** The gate's verdict on what the row shows: the horizon's gate status when it shows the gate's choice (the promoted method, or futures when none passed); 'untested' on a fallback row (the futures benchmark is never gated). */
  validation: ValidationStatus
  point: number | null
  p05: number | null
  p10: number | null
  p25: number | null
  p50: number | null
  p75: number | null
  p90: number | null
  p95: number | null
  /** The futures-implied value at the origin (the futures vintage's point). */
  futures: number | null
  /** The asked line's budget USD/t of the month (the latest version); null when none is stored. */
  budgetUsdT: number | null
}

export interface FanResponse extends ForecastLineState {
  /** The origin read ('YYYY-MM-DD'); null without a live vintage. */
  origin: string | null
  /** The run that wrote the vintages shown (each key's first vintage). */
  liveRunIds: number[]
  rows: FanRow[]
  /** Horizons whose promoted method had no vintage (the futures one is shown). */
  fallbacks: number
  provenance: Provenance
}

const Q = (v: LiveForecast | undefined, k: QuantileKey): number | null => v?.quantiles[k] ?? null

/** GET /:line/fan (header). */
export function fanFor(line: ProcCommodityId, opts: { origin?: string } = {}): FanResponse {
  const state = lineState(line)
  const base: FanResponse = { ...state, origin: null, liveRunIds: [], rows: [], fallbacks: 0, provenance: provenance('proc_forecast_live', null, PROVENANCE_NOTE) }
  if (!hasPriceRun(state.runLine)) return base
  const origin = opts.origin ?? latestLiveOrigin(state.runLine, FORECAST_TARGET)
  const vintages = origin ? readLive({ commodity: state.runLine, target: FORECAST_TARGET, origin }) : []
  if (!origin || vintages.length === 0) {
    const message = origin ? `No live vintage of ${state.runLine} for the origin ${origin}` : `No live forecast of ${state.runLine} yet`
    return { ...base, origin: origin ?? null, status: 'not_computed', message, action: liveAction(state.runLine) }
  }
  const run = latestBacktest(state)
  const gate = run && state.scoredOrigins > 0 ? gateByHorizon(run.id) : []
  const shownState = withVintages(state)
  let fallbacks = 0
  const rows: FanRow[] = H.map((h) => {
    const g = gate.find((x) => x.horizon === h)
    const promoted: ForecastMethodId = g?.promoted ?? 'futures'
    const futures = vintages.find((v) => v.method === 'futures' && v.horizon === h)
    let shown = vintages.find((v) => v.method === promoted && v.horizon === h)
    const fallback = shown == null && promoted !== 'futures'
    if (fallback) {
      fallbacks++
      shown = futures
    }
    const targetMonth = addMonths(monthOf(origin), h)
    return {
      h,
      targetMonth,
      method: shown?.method ?? null,
      fallback,
      validation: fallback ? 'untested' : (g?.status ?? 'untested'),
      point: shown?.point ?? null,
      p05: Q(shown, '0.05'),
      p10: Q(shown, '0.1'),
      p25: Q(shown, '0.25'),
      p50: shown ? p50Of(shown.quantiles, shown.point) : null,
      p75: Q(shown, '0.75'),
      p90: Q(shown, '0.9'),
      p95: Q(shown, '0.95'),
      futures: futures?.point ?? null,
      budgetUsdT: budgetFor(line, targetMonth)?.budgetUsdT ?? null,
    }
  })
  const liveRunIds = [...new Set(vintages.map((v) => v.runId))].sort((a, b) => a - b)
  return { ...base, ...shownState, origin, liveRunIds, rows, fallbacks, provenance: provenance(`proc_forecast_live (runs ${liveRunIds.join(', ')})${run ? ` · gate of backtest #${run.id}` : ''}`, origin, PROVENANCE_NOTE) }
}

// ---------------------------------------------------------------------------
// Hedgehog
// ---------------------------------------------------------------------------

export interface HedgehogVintage {
  /** 'YYYY-MM' of the origin. */
  origin: string
  kind: 'backtest' | 'live'
  /** Aligned on `dates`: the P50 of the method shown at each horizon, null outside the vintage's 12 months. */
  values: (number | null)[]
}

export interface HedgehogResponse extends ForecastLineState {
  /** 'YYYY-MM' months from the first vintage's first target month to the last vintage's last. */
  dates: string[]
  /** The target series on those months (null where it has no value yet). */
  realised: (number | null)[]
  vintages: HedgehogVintage[]
  /** The method shown at each horizon 1..12. */
  methods: Record<number, ForecastMethodId>
  provenance: Provenance
}

export const HEDGEHOG_VINTAGES = 60
export const HEDGEHOG_MAX_VINTAGES = 120

/** GET /:line/hedgehog (header). */
export function hedgehogFor(line: ProcCommodityId, opts: { vintages?: number; asOf?: string } = {}): HedgehogResponse {
  const state = lineState(line)
  const base: HedgehogResponse = { ...state, dates: [], realised: [], vintages: [], methods: {}, provenance: provenance('proc_forecast_points · proc_forecast_live', null, PROVENANCE_NOTE) }
  if (!hasPriceRun(state.runLine)) return base
  const run = latestBacktest(state)
  const gate = run && state.scoredOrigins > 0 ? gateByHorizon(run.id) : []
  const methods = Object.fromEntries(H.map((h) => [h, gate.find((g) => g.horizon === h)?.promoted ?? 'futures'])) as Record<number, ForecastMethodId>
  const shownMethods = [...new Set(Object.values(methods))]
  const paths: { origin: string; kind: 'backtest' | 'live'; byH: Map<number, number | null> }[] = []

  if (run && state.scoredOrigins > 0) {
    const points = readPoints(run.id, { method: shownMethods, window: 'expanding' })
    const origins = [...new Set(points.map((p) => p.origin))].sort().slice(-Math.min(HEDGEHOG_MAX_VINTAGES, Math.max(1, opts.vintages ?? HEDGEHOG_VINTAGES)))
    const keep = new Set(origins)
    const byOrigin = new Map<string, Map<number, number | null>>()
    for (const p of points) {
      if (!keep.has(p.origin) || p.method !== methods[p.horizon]) continue
      const m = byOrigin.get(p.origin) ?? new Map<number, number | null>()
      m.set(p.horizon, p50Of(p.quantiles, p.point))
      byOrigin.set(p.origin, m)
    }
    for (const o of origins) paths.push({ origin: o, kind: 'backtest', byH: byOrigin.get(o) ?? new Map() })
  }
  const live = readLive({ commodity: state.runLine, target: FORECAST_TARGET })
  for (const o of [...new Set(live.map((v) => v.origin))].sort()) {
    const byH = new Map<number, number | null>()
    for (const h of H) {
      const v = live.find((x) => x.origin === o && x.horizon === h && x.method === methods[h]) ?? live.find((x) => x.origin === o && x.horizon === h && x.method === 'futures')
      byH.set(h, v ? p50Of(v.quantiles, v.point) : null)
    }
    paths.push({ origin: o, kind: 'live', byH })
  }
  if (paths.length === 0) return { ...base, methods, status: 'not_computed', message: state.message ?? `No backtest or live vintage of ${state.runLine} yet`, action: state.action ?? backtestAction(state.runLine) }

  const first = addMonths(monthOf(paths.reduce((m, p) => (p.origin < m ? p.origin : m), paths[0].origin)), 1)
  const last = addMonths(monthOf(paths.reduce((m, p) => (p.origin > m ? p.origin : m), paths[0].origin)), HORIZONS)
  const dates: string[] = []
  for (let m = first; m <= last; m = addMonths(m, 1)) dates.push(m)
  const index = new Map(dates.map((d, i) => [d, i]))
  const vintages: HedgehogVintage[] = paths.map((p) => {
    const values: (number | null)[] = dates.map(() => null)
    for (const [h, v] of p.byH) {
      const i = index.get(addMonths(monthOf(p.origin), h))
      if (i != null) values[i] = v
    }
    return { origin: monthOf(p.origin), kind: p.kind, values }
  })
  // The realised values: the target series, read from the first date's month only (targets.ts ContractBarsOptions: identical values for the months it holds).
  const asOf = opts.asOf ?? todayUtc()
  const { root } = targetRootOf(state.runLine)
  const series = priceTargetSeries(state.runLine, { asOf, bars: readRootContractBars(root, asOf, { from: first }) })
  const values = new Map(series.months.map((t) => [t.month, t.y]))
  const realised = dates.map((d) => values.get(d) ?? null)
  return {
    ...base,
    ...withVintages(state),
    dates,
    realised,
    vintages,
    methods,
    provenance: provenance(`${run ? `proc_forecast_points of backtest #${run.id} (expanding window)` : 'no backtest'} · proc_forecast_live · ${root} contract settles`, series.dataThrough, PROVENANCE_NOTE),
  }
}

// ---------------------------------------------------------------------------
// FVA, live vintages, runs
// ---------------------------------------------------------------------------

export interface FvaResponse extends ForecastLineState {
  runId: number | null
  rows: FvaStep[]
  provenance: Provenance
}

/** GET /:line/fva: the forecast-value-added stairstep of the latest backtest (MAE: naive → futures → stat → ml → ensemble per bucket). */
export function fvaFor(line: ProcCommodityId, opts: { bucket?: HorizonBucket } = {}): FvaResponse {
  const state = lineState(line)
  const run = latestBacktest(state)
  const rows = run ? readFva(run.id, { bucket: opts.bucket }) : []
  return { ...state, runId: run?.id ?? null, rows, provenance: provenance(runSource(run), run?.dataThrough ?? null, 'Pooled MAE of the expanding window; stat is the best of ETS / Theta / SARIMAX in the bucket (not recorded per row)') }
}

export interface LiveRow extends LiveForecast {
  score: StoredLiveScore | null
}

export interface LiveResponse extends ForecastLineState {
  /** Distinct origins of the rows, ascending. */
  origins: string[]
  rows: LiveRow[]
  scored: number
  provenance: Provenance
}

/** GET /:line/live: the live vintages (optionally of one origin or method) with their scores. */
export function liveFor(line: ProcCommodityId, opts: { origin?: string; method?: ForecastMethodId } = {}): LiveResponse {
  const state = lineState(line)
  if (!hasPriceRun(state.runLine)) return { ...state, origins: [], rows: [], scored: 0, provenance: provenance('proc_forecast_live', null) }
  const vintages = readLive({ commodity: state.runLine, target: FORECAST_TARGET, origin: opts.origin, method: opts.method })
  const scores = new Map(readLiveScores({ commodity: state.runLine, target: FORECAST_TARGET, origin: opts.origin }).map((s) => [s.liveId, s]))
  const rows = vintages.map((v) => ({ ...v, score: scores.get(v.id) ?? null }))
  const origins = [...new Set(rows.map((r) => r.origin))].sort()
  const scored = rows.filter((r) => r.score != null).length
  const out: LiveResponse = { ...withVintages(state), origins, rows, scored, provenance: provenance('proc_forecast_live · proc_forecast_live_scores', origins.at(-1) ?? null, 'Vintages are immutable: the first vintage of each (method, origin, horizon) is the one kept') }
  if (rows.length === 0) return { ...out, status: 'not_computed', message: `No live vintage of ${state.runLine}${opts.origin ? ` for the origin ${opts.origin}` : ''} yet`, action: liveAction(state.runLine) }
  return out
}

export interface RunsResponse {
  rows: ForecastRunRecord[]
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// The router
// ---------------------------------------------------------------------------

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
/** The query as strings (a repeated key keeps its first value) for the zod query schemas. */
const query = (req: Request): Record<string, string | undefined> => Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, str(Array.isArray(v) ? v[0] : v)]))
const lineParam = (req: Request): ProcCommodityId => commoditySchema.parse(req.params.line)
const methodSchema = z.enum(FORECAST_METHOD_IDS)
const originSchema = isoDateSchema.refine((d) => d === monthEnd(monthOf(d)), 'an origin is the last calendar day of its month (YYYY-MM-DD)')
const runsQuery = z.object({
  line: commoditySchema.optional(),
  kind: z.enum(['backtest', 'live', 'score']).optional(),
  status: z.enum(['running', 'succeeded', 'failed']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})
const runBodySchema = z
  .strictObject({ line: commoditySchema, kind: z.enum(['backtest', 'live']), force: z.boolean().optional() })
  .superRefine((b, ctx) => {
    if (b.kind === 'backtest' && b.force != null) ctx.addIssue({ code: 'custom', path: ['force'], message: 'force re-runs a live forecast; a backtest always runs' })
  })

/** POST /run's answer. */
export interface RunAccepted {
  job: string
  state: string
  startedAt: string | null
  line: ProcCommodityId
  runLine: ProcCommodityId
  kind: 'backtest' | 'live'
}

/** The forecast router (header). `wrap` is the module's error wrapper; the caller mounts it at /forecast after its ensureProcurement middleware. */
export function createForecastRouter(wrap: ForecastRouteWrap): Router {
  const router = Router()

  /** The forecast repository's refusals (header), then the module's mapping. */
  const route = (fn: ForecastRouteHandler) =>
    wrap(async (req, res) => {
      try {
        await fn(req, res)
      } catch (err) {
        if (!(err instanceof ForecastRepoError)) throw err
        const conflict = err.code != null
        res.status(conflict ? 409 : 400).json({ error: conflict ? 'conflict' : 'invalid', message: err.message, ...(conflict ? { code: err.code } : {}) })
      }
    })

  const runs = (line: ProcCommodityId | undefined, req: Request, res: Response): void => {
    const q = runsQuery.parse(query(req))
    const named = line ?? q.line
    const rows = listRuns({ commodity: named ? priceRunLine(named) : undefined, kind: q.kind, status: q.status, limit: q.limit ?? 50 })
    const out: RunsResponse = { rows, provenance: provenance('proc_forecast_runs', rows[0]?.startedAt.slice(0, 10) ?? null, rows.length ? undefined : 'No forecast run yet: run procurement.backtest (Data Center → Jobs) or npm run proc:backtest') }
    res.json(out)
  }

  router.get('/runs', route((req, res) => runs(undefined, req, res)))
  router.get('/:line/runs', route((req, res) => runs(lineParam(req), req, res)))

  router.get(
    '/:line/scorecard',
    route((req, res) => {
      const line = lineParam(req)
      const q = z.object({ bucket: z.enum(HORIZON_BUCKET_IDS as [HorizonBucket, ...HorizonBucket[]]).optional(), window: z.enum(['expanding', 'fixed']).optional() }).parse(query(req))
      res.json(scorecardFor(line, q))
    }),
  )

  router.get(
    '/:line/fan',
    route((req, res) => {
      const line = lineParam(req)
      const q = z.object({ origin: originSchema.optional() }).parse(query(req))
      res.json(fanFor(line, q))
    }),
  )

  router.get(
    '/:line/hedgehog',
    route((req, res) => {
      const line = lineParam(req)
      const q = z.object({ vintages: z.coerce.number().int().min(1).max(HEDGEHOG_MAX_VINTAGES).optional() }).parse(query(req))
      res.json(hedgehogFor(line, q))
    }),
  )

  router.get(
    '/:line/fva',
    route((req, res) => {
      const line = lineParam(req)
      const q = z.object({ bucket: z.enum(HORIZON_BUCKET_IDS as [HorizonBucket, ...HorizonBucket[]]).optional() }).parse(query(req))
      res.json(fvaFor(line, q))
    }),
  )

  router.get(
    '/:line/live',
    route((req, res) => {
      const line = lineParam(req)
      const q = z.object({ origin: originSchema.optional(), method: methodSchema.optional() }).parse(query(req))
      res.json(liveFor(line, q))
    }),
  )

  router.post(
    '/run',
    route((req, res) => {
      const body = runBodySchema.parse(req.body ?? {})
      const runLine = priceRunLine(body.line)
      if (!hasPriceRun(runLine)) return res.status(400).json({ error: 'invalid', message: `${body.line} has no listed future: no price forecast to run (a cost build-up applies)` })
      const job = body.kind === 'backtest' ? JOB_BACKTEST : JOB_FORECAST
      assertForecastJobsIdle(job)
      const status = runJob(job, body.kind === 'live' ? { line: body.line, ...(body.force ? { force: true } : {}) } : { line: body.line })
      const out: RunAccepted = { job: status.name, state: status.state, startedAt: status.startedAt, line: body.line, runLine, kind: body.kind }
      res.status(202).json(out)
    }),
  )

  return router
}
