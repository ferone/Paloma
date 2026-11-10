// Forecasting contract (Blueprint D): targets, protocol constants, the run / point / score /
// test / live / FVA / scorecard records the server persists (server/procurement/forecast/*)
// and the RESULT JSON the Python pipeline (ml/procurement/run.py) hands back. Forecasts are
// keyed by requirement line (`ProcCommodityId`): the price target of a line is its asset's
// covering contract in USD/t plus basis; the demand target is the line's own tonnes.
// Method ids, licences and metric ids live in shared/procurement.ts. PURE: types + tiny helpers.
import type { Provenance } from '../api.js'
import { MIN_SCORED_ORIGINS, type ForecastMethodId, type MetricId, type ProcCommodityId } from '../procurement.js'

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
