// Forecasting contract (Blueprint D): targets, protocol constants, the run / point / score /
// test / live / FVA / scorecard records the server persists (server/procurement/forecast/*)
// and the RESULT JSON the Python pipeline (ml/procurement/run.py) hands back. Forecasts are
// keyed by requirement line (`ProcCommodityId`): the price target of a line is its asset's
// covering contract in USD/t plus basis; the demand target is the line's own tonnes.
// Method ids, licences and metric ids live in shared/procurement.ts. PURE: types + tiny helpers,
// the Stage 8 conventions (run line per asset, Outlook headline bucket and reliability horizon,
// target-month bar floor) and forecastResultFileSchema, the zod gate every RESULT passes before
// anything is stored.
import { z } from 'zod'
import type { Provenance } from '../api.js'
import { FORECAST_METHOD_IDS, FORECAST_METRICS, MIN_SCORED_ORIGINS, PROC_COMMODITY_IDS, isCalendarDate, type ForecastMethodId, type MetricId, type ProcCommodityId } from '../procurement.js'
import type { AssetId } from '../universe.js'

export { MIN_SCORED_ORIGINS }
export type { ForecastMethodId, MetricId }

/** `price_usd`: USD/t of the covering contract. `price_php`: landed PHP/t. `demand`: tonnes required. */
export type ForecastTarget = 'price_usd' | 'price_php' | 'demand'
export const FORECAST_TARGETS: readonly ForecastTarget[] = ['price_usd', 'price_php', 'demand']

/** Monthly horizons scored, 1..HORIZONS. */
export const HORIZONS = 12
/** Expanding window: first origin needs this much history (contract-level history starts 2010-06). */
export const MIN_TRAIN_MONTHS = 96
/** Fixed rolling window used for the Giacomini–White comparison. */
export const FIXED_WINDOW_MONTHS = 96
/** Quantiles every probabilistic method must report. */
export const QUANTILES = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95] as const
export type QuantileKey = '0.05' | '0.1' | '0.25' | '0.5' | '0.75' | '0.9' | '0.95'

export type HorizonBucket = 'h1' | 'h1-3' | 'h4-6' | 'h7-12' | 'all'
export const HORIZON_BUCKET_IDS: readonly HorizonBucket[] = ['h1', 'h1-3', 'h4-6', 'h7-12', 'all']

/** The bucket a horizon belongs to for the scorecard (h1 is also inside h1-3). */
export function horizonBucketOf(h: number): Exclude<HorizonBucket, 'h1' | 'all'> | null {
  if (!Number.isInteger(h) || h < 1) return null
  if (h <= 3) return 'h1-3'
  if (h <= 6) return 'h4-6'
  if (h <= 12) return 'h7-12'
  return null
}

export type ForecastWindow = 'expanding' | 'fixed' | 'live'
export type ValidationStatus = 'passed' | 'failed' | 'untested'

export interface ForecastParams {
  horizons: number
  minTrainMonths: number
  fixedWindowMonths: number
  methods: ForecastMethodId[]
  /** Months between refits of the statistical / ML models. */
  refitEvery: number
  bootstrapDraws: number
  budgetSec: number
  seed: number
  lite: boolean
}

/** What the run saw: every input with its data-through date and lag, so a run is reproducible and leakage-auditable. */
export interface InputManifest {
  targetSource: 'contract_settles' | 'yahoo_front' | 'imf_monthly' | 'sra' | 'empty'
  firstOrigin: string | null
  /** Scored origins per horizon. */
  originCount: Record<number, number>
  series: { id: string; dataThrough: string; publicationLagDays: number }[]
  releases: { report: string; latestVintage: string }[]
  modeled: { component: string; derivation: string }[]
  /** First origin on which a method's forecasts are "clean" (after its weights' release). */
  cleanWindowFrom: Partial<Record<ForecastMethodId, string>>
}

export interface ForecastRunSummary {
  methods: ForecastMethodId[]
  origins: number
  warnings: string[]
  /** Best method per bucket by rRMSE vs the futures benchmark (or 'futures' when nothing beats it). */
  bestByBucket: Partial<Record<HorizonBucket, ForecastMethodId>>
}

export interface ForecastRun {
  id: number
  kind: 'backtest' | 'live' | 'score' | 'lp' | 'cfar'
  commodity: ProcCommodityId
  target: ForecastTarget
  status: 'running' | 'succeeded' | 'failed'
  params: ForecastParams
  manifest: InputManifest
  env: { interpreter: string; mode: 'full' | 'lite'; versions: Record<string, string | null> }
  startedAt: string
  finishedAt: string | null
  durationSec: number | null
  dataThrough: string | null
  summary: ForecastRunSummary | null
  error: string | null
  jobRunId: number | null
  tag: 'live' | 'DEMO'
}

export interface ForecastPoint {
  method: ForecastMethodId
  origin: string
  horizon: number
  targetMonth: string
  point: number | null
  quantiles: Partial<Record<QuantileKey, number>>
  window: ForecastWindow
  /** Origin on or after the method's clean window (false for a foundation model before its release). */
  clean: boolean
}

export interface ForecastScore {
  method: ForecastMethodId
  window: ForecastWindow
  horizon: number | null
  bucket: HorizonBucket
  metric: MetricId
  value: number | null
  ciLo: number | null
  ciHi: number | null
  n: number
  benchmark: ForecastMethodId | null
  regime: string | null
}

export interface ForecastTest {
  methodA: ForecastMethodId
  methodB: ForecastMethodId
  horizon: number
  test: 'dm_hln' | 'gw' | 'pt'
  statistic: number | null
  pValue: number | null
  n: number
  loss: 'se' | 'ae' | 'pinball'
}

/** An immutable live vintage (append-only triggers), scored when the actual arrives. */
export interface LiveForecast {
  id: number
  runId: number
  commodity: ProcCommodityId
  target: ForecastTarget
  method: ForecastMethodId
  origin: string
  horizon: number
  targetMonth: string
  point: number | null
  quantiles: Partial<Record<QuantileKey, number>>
  modelVersion: string
  inputHash: string
  createdAt: string
  actual: number | null
  scoredAt: string | null
  error: number | null
}

export interface ForecastActual {
  commodity: ProcCommodityId
  target: ForecastTarget
  month: string
  value: number
  source: string
  asOf: string
}

export type FvaStepId = 'naive' | 'futures' | 'stat' | 'ml' | 'ensemble' | 'override' | 'committee'
export const FVA_STEPS: readonly FvaStepId[] = ['naive', 'futures', 'stat', 'ml', 'ensemble', 'override', 'committee']

/** Forecast value added: error of each step of the process vs the previous one. */
export interface FvaStep {
  bucket: HorizonBucket
  step: FvaStepId
  metric: 'mae' | 'wape'
  value: number | null
  deltaVsPrev: number | null
  n: number
}

export type MethodFamilyLabel = 'naive' | 'futures' | 'stat' | 'ml' | 'tsfm' | 'ensemble' | 'judgment'

export interface LeaderboardRow {
  method: ForecastMethodId
  family: MethodFamilyLabel
  rrmseVsFutures: number | null
  ci: [number, number] | null
  crpsSkill: number | null
  coverage80: number | null
  coverage90: number | null
  winkler90: number | null
  hitRate: number | null
  ptP: number | null
  dmP: number | null
  n: number
  cleanWindow: boolean
  licence: string
}

export interface Scorecard {
  commodity: ProcCommodityId
  target: ForecastTarget
  runId: number | null
  dataThrough: string | null
  originsScored: Record<number, number>
  /** Fewer than MIN_SCORED_ORIGINS at the horizon that matters. */
  trackRecordBuilding: boolean
  leaderboard: LeaderboardRow[]
  fva: FvaStep[]
  reliability: { horizon: number; rmse: number | null; band90: number | null; sentence: string }[]
  /** Promotion gate per horizon: a method may tilt a recommendation only where `passed`. */
  validation: Record<number, ValidationStatus>
  provenance: Provenance
}

/**
 * The score of one live vintage against its target month's actual (`liveScores` of the `score`
 * RESULT; stored in proc_forecast_live_scores). Conventions of shared/procurement/metrics.ts.
 */
export interface LiveScore {
  /** proc_forecast_live.id of the vintage scored. */
  liveId: number
  /** The actual the vintage was scored on. */
  actual: number
  /** e = actual − point (positive = the forecast ran low). */
  error: number
  absErr: number
  /** error / actual as a fraction; null when it cannot be computed (an actual of 0). */
  pctErr: number | null
  /** Pinball loss per tau, keyed like the quantiles ('0.05' … '0.95'). */
  pinball: Partial<Record<QuantileKey, number>>
  /** CRPS from the quantiles; null without them. */
  crps: number | null
  /** The actual fell inside the 10–90 % band / the 5–95 % band; null without those quantiles. */
  in80: boolean | null
  in90: boolean | null
  /** Probability integral transform of the actual under the vintage's quantiles; null without them. */
  pit: number | null
}

/** The JSON file `ml/procurement/run.py` writes and announces with `RESULT <path>`. */
export interface ForecastResultFile {
  kind: 'backtest' | 'forecast' | 'score'
  commodity: ProcCommodityId
  target: ForecastTarget
  params: ForecastParams
  env: ForecastRun['env']
  dataThrough: string | null
  manifest: InputManifest
  points: ForecastPoint[]
  scores: ForecastScore[]
  tests: ForecastTest[]
  fva: FvaStep[]
  runtimeSec: number
  warnings: string[]
  /** `score` only: one row per live vintage scored. */
  liveScores?: LiveScore[]
}

/**
 * The promotion gate of a method at a horizon: it may tilt a recommendation only when it beats
 * the futures-implied benchmark (rRMSE < 1), the Diebold–Mariano / HLN test is significant at 10 %
 * and enough origins were scored. PURE.
 */
export function validationStatus(rrmseVsFutures: number | null, dmP: number | null, scoredOrigins: number): ValidationStatus {
  if (scoredOrigins < MIN_SCORED_ORIGINS || rrmseVsFutures == null || dmP == null) return 'untested'
  return rrmseVsFutures < 1 && dmP < 0.1 ? 'passed' : 'failed'
}

// ---------------------------------------------------------------------------
// Stage 8: the run line of each asset, the Outlook conventions, the target-month floor
// ---------------------------------------------------------------------------

/**
 * The requirement line whose price run serves each procurement asset (Stage 8 decision 2): wheat →
 * milling wheat (feed wheat reads the same ZW run: one contract, one series); barley → malt, which
 * has no run and no fan (a cost build-up applies). A fund asset has no entry.
 */
export const FORECAST_LINE_BY_ASSET: Readonly<Partial<Record<AssetId, ProcCommodityId>>> = {
  corn: 'corn',
  wheat: 'milling_wheat',
  soymeal: 'soymeal',
  sugar: 'sugar',
  barley: 'malt',
}

const PRICE_RUN_ALIAS: Readonly<Partial<Record<ProcCommodityId, ProcCommodityId>>> = { feed_wheat: 'milling_wheat', molasses: 'sugar', ethanol: 'sugar' }

/** The line whose `price_usd` run a line reads: feed wheat → milling wheat; molasses and ethanol → sugar; every other line → itself. PURE. */
export function priceRunLine(line: ProcCommodityId): ProcCommodityId {
  return PRICE_RUN_ALIAS[line] ?? line
}

/** The bucket of the Outlook view's headline `validation`. */
export const OUTLOOK_HEADLINE_BUCKET: HorizonBucket = 'h1-3'

/** The horizon of the Outlook view's reliability figures; its `scoredOrigins` are counted there too. */
export const RELIABILITY_HORIZON = 6

/** Backtest vintages the Outlook hedgehog draws at most (the latest ones), beside every live vintage — the view's cap and the page's wording. */
export const HEDGEHOG_BACKTEST_VINTAGES = 60

/** How ml/procurement/backtest.py opens the warning of a run that scored no origin; it need not be the run's first warning. */
export const NO_BACKTEST_ORIGIN_HEAD = 'no backtest origin yet'

/** The warning that explains a backtest which scored no origin: the one backtest.py opens with NO_BACKTEST_ORIGIN_HEAD, else the first. */
export function noOriginWarning(warnings: readonly string[] | null | undefined): string | null {
  if (!warnings?.length) return null
  return warnings.find((w) => w.startsWith(NO_BACKTEST_ORIGIN_HEAD)) ?? warnings[0]
}

/**
 * Daily closes a target month needs from its covering contract. Not the blueprint's 10: a contract
 * trades only 9–10 sessions in its own expiry month, so 10 would delete a third of the months.
 */
export const MIN_TARGET_BARS = 5

// ---------------------------------------------------------------------------
// The RESULT schema: what the orchestration runs on every RESULT before storing anything.
// Its shape is the interfaces above. It refuses an unknown method, a non-finite number where a
// number is required (zod 4's number refuses NaN and ±Infinity; JSON.parse turns 1e999 into
// Infinity) and a quantile key outside QUANTILES. It also mirrors every CHECK migration 086 puts on a
// column a RESULT fills, so a RESULT that validates never fails half-way through storage: an origin
// on its month's last day, target month = the origin's month + horizon, horizons 1..HORIZONS, a
// horizon row in its horizon's bucket, counts and absErr ≥ 0, one row per stored key. Two statements
// of the CLI contract are enforced because breaking them would store the wrong thing for good: a
// `forecast` RESULT carries `live` points only and the other kinds none (live vintages are
// immutable), and a `score` RESULT carries `liveScores`. A manifest that names its commodity or
// target must name the RESULT's. The metadata objects (params, env, manifest and its entries) keep
// extra keys, so the hand-off extras of the manifest survive; every other object is strict.
// ---------------------------------------------------------------------------

const QUANTILE_KEYS = ['0.05', '0.1', '0.25', '0.5', '0.75', '0.9', '0.95'] as const satisfies readonly QuantileKey[]
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** True for a calendar date that is the last day of its month (an origin). */
function isMonthEnd(d: string): boolean {
  if (!isCalendarDate(d)) return false
  const [y, m, day] = d.split('-').map(Number)
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return day === (m === 2 && leap ? 29 : DAYS_IN_MONTH[m - 1])
}

/** 'YYYY-MM-01' of the month `months` after the month of a calendar date. */
function monthAfter(date: string, months: number): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`
}

const methodSchema = z.enum(FORECAST_METHOD_IDS)
const windowSchema = z.enum(['expanding', 'fixed', 'live'])
const bucketSchema = z.enum(HORIZON_BUCKET_IDS)
const finite = z.number()
const count = z.number().int().min(0)
const horizonSchema = z.number().int().min(1).max(HORIZONS)
const originSchema = z.string().refine(isMonthEnd, 'an origin is the last calendar day of its month (YYYY-MM-DD)')
const monthStartSchema = z.string().refine((d) => isCalendarDate(d) && d.endsWith('-01'), 'a target month is YYYY-MM-01')
const quantilesSchema = z.partialRecord(z.enum(QUANTILE_KEYS), finite)
/** A flag the pipeline may write as a JSON boolean or as 0 / 1. */
const flagSchema = z.union([z.boolean(), z.literal(0).transform(() => false), z.literal(1).transform(() => true)]).nullable()

const pointSchema = z.strictObject({
  method: methodSchema,
  origin: originSchema,
  horizon: horizonSchema,
  targetMonth: monthStartSchema,
  point: finite.nullable(),
  quantiles: quantilesSchema,
  window: windowSchema,
  clean: z.boolean(),
})

const scoreSchema = z.strictObject({
  method: methodSchema,
  window: windowSchema,
  horizon: horizonSchema.nullable(),
  bucket: bucketSchema,
  metric: z.enum(FORECAST_METRICS),
  value: finite.nullable(),
  ciLo: finite.nullable(),
  ciHi: finite.nullable(),
  n: count,
  benchmark: methodSchema.nullable(),
  regime: z.string().nullable(),
})

const testSchema = z.strictObject({
  methodA: methodSchema,
  methodB: methodSchema,
  horizon: horizonSchema,
  test: z.enum(['dm_hln', 'gw', 'pt']),
  statistic: finite.nullable(),
  pValue: finite.nullable(),
  n: count,
  loss: z.enum(['se', 'ae', 'pinball']),
})

const fvaSchema = z.strictObject({
  bucket: bucketSchema,
  step: z.enum(FVA_STEPS),
  metric: z.enum(['mae', 'wape']),
  value: finite.nullable(),
  deltaVsPrev: finite.nullable(),
  n: count,
})

const liveScoreSchema = z.strictObject({
  liveId: z.number().int().positive(),
  actual: finite,
  error: finite,
  absErr: finite.min(0),
  pctErr: finite.nullable(),
  pinball: quantilesSchema,
  crps: finite.nullable(),
  in80: flagSchema,
  in90: flagSchema,
  pit: finite.nullable(),
})

const paramsSchema = z.looseObject({
  horizons: finite,
  minTrainMonths: finite,
  fixedWindowMonths: finite,
  methods: z.array(methodSchema),
  refitEvery: finite,
  bootstrapDraws: finite,
  budgetSec: finite,
  seed: finite,
  lite: z.boolean(),
})

const envSchema = z.looseObject({
  interpreter: z.string(),
  mode: z.enum(['full', 'lite']),
  versions: z.record(z.string(), z.string().nullable()),
})

const manifestSchema = z.looseObject({
  targetSource: z.enum(['contract_settles', 'yahoo_front', 'imf_monthly', 'sra', 'empty']),
  firstOrigin: z.string().nullable(),
  originCount: z.record(z.string().regex(/^\d+$/, 'originCount is keyed by horizon'), count),
  series: z.array(z.looseObject({ id: z.string(), dataThrough: z.string(), publicationLagDays: finite })),
  releases: z.array(z.looseObject({ report: z.string(), latestVintage: z.string() })),
  modeled: z.array(z.looseObject({ component: z.string(), derivation: z.string() })),
  cleanWindowFrom: z.partialRecord(methodSchema, z.string()),
})

type Issue = (path: (string | number)[], message: string) => void

/** One issue per row whose stored key repeats an earlier row's. */
function flagDuplicates<T>(rows: readonly T[], key: (row: T) => string, at: string, issue: Issue): void {
  const seen = new Map<string, number>()
  rows.forEach((row, i) => {
    const k = key(row)
    const first = seen.get(k)
    if (first == null) seen.set(k, i)
    else issue([at, i], `repeats the stored key of ${at}[${first}] (one row per key)`)
  })
}

/**
 * Validates a RESULT JSON (`ml/procurement/run.py`) before anything is stored; `.parse()` returns a
 * ForecastResultFile (0 / 1 flags of `liveScores` read as booleans). See the block comment above
 * for what it refuses.
 */
export const forecastResultFileSchema: z.ZodType<ForecastResultFile> = z
  .strictObject({
    kind: z.enum(['backtest', 'forecast', 'score']),
    commodity: z.enum(PROC_COMMODITY_IDS),
    target: z.enum(FORECAST_TARGETS),
    params: paramsSchema,
    env: envSchema,
    dataThrough: z.string().refine(isCalendarDate, 'dataThrough is a calendar date YYYY-MM-DD').nullable(),
    manifest: manifestSchema,
    points: z.array(pointSchema),
    scores: z.array(scoreSchema),
    tests: z.array(testSchema),
    fva: z.array(fvaSchema),
    runtimeSec: finite.min(0),
    warnings: z.array(z.string()),
    liveScores: z.array(liveScoreSchema).optional(),
  })
  .superRefine((r, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message })
    r.points.forEach((p, i) => {
      if ((r.kind === 'forecast') !== (p.window === 'live')) issue(['points', i, 'window'], r.kind === 'forecast' ? `a forecast RESULT carries 'live' points only, got '${p.window}'` : `a ${r.kind} RESULT carries no 'live' point`)
      const expected = monthAfter(p.origin, p.horizon)
      if (p.targetMonth !== expected) issue(['points', i, 'targetMonth'], `targetMonth is the origin's month + horizon (${expected}), got ${p.targetMonth}`)
    })
    flagDuplicates(r.points, (p) => [p.method, p.window, p.horizon, p.origin].join('|'), 'points', issue)
    r.scores.forEach((s, i) => {
      const bucket = s.horizon == null ? null : horizonBucketOf(s.horizon)
      if (bucket != null && s.bucket !== bucket) issue(['scores', i, 'bucket'], `a horizon-${s.horizon} row sits in bucket '${bucket}', got '${s.bucket}'`)
    })
    flagDuplicates(r.scores, (s) => [s.method, s.window, s.metric, s.bucket, s.horizon ?? '', s.regime ?? ''].join('|'), 'scores', issue)
    flagDuplicates(r.tests, (t) => [t.methodA, t.methodB, t.horizon, t.test, t.loss].join('|'), 'tests', issue)
    flagDuplicates(r.fva, (f) => [f.bucket, f.step, f.metric].join('|'), 'fva', issue)
    if (r.kind === 'score' && r.liveScores == null) issue(['liveScores'], 'a score RESULT carries liveScores')
    if (r.liveScores) flagDuplicates(r.liveScores, (s) => String(s.liveId), 'liveScores', issue)
    for (const key of ['commodity', 'target'] as const) {
      const named = r.manifest[key]
      if (typeof named === 'string' && named !== r[key]) issue(['manifest', key], `the manifest names ${key} '${named}', the RESULT '${r[key]}'`)
    }
  })
