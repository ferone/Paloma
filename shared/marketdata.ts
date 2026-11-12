// Contracts for the market-data domain (/api/marketdata). Owned by the
// marketdata workstream. Server and client both import from here.
import { ASSETS, UNIVERSE, datasetOfRoot, futuresRoots, type DatabentoDataset } from './universe.js'

/**
 * Roots with stored Databento history that are not an asset's futures product:
 * soybeans (ZS) come with the CommodityFutures import as crush context for
 * soybean meal. Never part of the nightly plan unless on the auto-pull list.
 */
export const EXTRA_DATABENTO_ROOTS: readonly string[] = ['ZS']

/**
 * Futures roots the Databento domain knows: every futures product in the
 * universe (`<root>.FUT` parent symbology), in universe order, then the extras.
 */
export const DATABENTO_ROOTS = [...futuresRoots(), ...EXTRA_DATABENTO_ROOTS] as unknown as readonly [string, ...string[]]
/** A futures root from the universe (validated at the API boundary with `isDatabentoRoot`). */
export type DatabentoRoot = string

export const DATABENTO_SCHEMAS = ['ohlcv-1d', 'statistics'] as const
export type DatabentoSchema = (typeof DATABENTO_SCHEMAS)[number]

/** Per-dataset licence window: history is clamped to `historyStart`, so an ICE root never asks for 2010. */
export const DATASET_INFO: Record<DatabentoDataset, { label: string; historyStart: string }> = {
  'GLBX.MDP3': { label: 'CME Globex (CME, CBOT, NYMEX, COMEX)', historyStart: '2010-06-06' },
  'IFUS.IMPACT': { label: 'ICE Futures US', historyStart: '2018-12-23' },
}

/** "Databento (GLBX.MDP3 · IFUS.IMPACT)" — the one way the UI names the contract-history source. */
export const DATABENTO_SOURCE_LABEL = `Databento (${Object.keys(DATASET_INFO).join(' · ')})`

/** First licensed date of a root's dataset (CME Globex when the root is unknown). */
export const historyStartOf = (root: string): string => DATASET_INFO[datasetOfRoot(root)].historyStart

/** @deprecated The Globex dataset; roots carry their own dataset (`datasetOfRoot`). */
export const DATABENTO_DATASET: DatabentoDataset = 'GLBX.MDP3'
/** @deprecated First date GLBX.MDP3 history is licensed from; use `historyStartOf(root)`. */
export const DATABENTO_HISTORY_START = DATASET_INFO['GLBX.MDP3'].historyStart

/** Symbol of the continuous front-month series written to prices_daily (source 'databento'). */
export function continuousSymbol(root: string): string {
  return `${root}.c.0`
}

/** CFTC market keys of every asset with a COT report (cot_reports.market). */
export const COT_MARKETS: readonly string[] = ASSETS.flatMap((a) => {
  const cot = UNIVERSE[a].cot
  return cot ? [cot.market] : []
})

export function isDatabentoRoot(x: unknown): x is DatabentoRoot {
  return typeof x === 'string' && (DATABENTO_ROOTS as readonly string[]).includes(x)
}

// ── Cost estimate / backfill ────────────────────────────────────────────────

export interface CostLine {
  root: DatabentoRoot
  schema: DatabentoSchema
  /** USD, from the free metadata.get_cost endpoint. */
  cost: number
  /** Dataset the root lives on. */
  dataset: DatabentoDataset
}

export interface CostEstimate {
  /** Dataset(s) covered, ' · '-joined when the request spans both. */
  dataset: string
  /** Earliest clamped start over the roots (each root is clamped to its own dataset's licence start). */
  start: string
  /** Exclusive end (YYYY-MM-DD). */
  end: string
  lines: CostLine[]
  total: number
  /** DATABENTO_BUDGET: the most a pull may cost without an explicit maxCost. */
  budget: number
  withinBudget: boolean
}

export interface EstimateRequest {
  roots: DatabentoRoot[]
  start: string
  /** Exclusive; defaults to the dataset's available end. */
  end?: string
  schemas: DatabentoSchema[]
}

export interface BackfillRequest extends EstimateRequest {
  /** Explicit spending cap (USD). Required to exceed DATABENTO_BUDGET. */
  maxCost?: number
  /**
   * Months per request window (default 1). Cost is identical — Databento bills by
   * data, not requests — so large backfills of light schemas (ohlcv-1d) run far
   * faster with 12. Keep statistics at 1: it is heavy and slow server-side.
   */
  windowMonths?: number
}

/** 402 body when a pull would exceed its allowed cost (per-pull budget) or the cumulative ceiling. */
export interface OverBudgetBody {
  error: 'over_budget' | 'over_ceiling'
  message: string
  limit: number
  estimate: CostEstimate
}

export interface DatabentoSpend {
  /** Sum of estimated cost of every pull actually downloaded (imports count $0). */
  totalUsd: number
  pulls: number
  lastPullAt: string | null
}

// ── Freshness ───────────────────────────────────────────────────────────────

export interface FreshnessRow {
  /** Table name (prices_daily, contract_bars, proc_releases, …). */
  dataset: string
  /** Data source within the table ('yahoo', 'databento', 'fred', 'psa', 'wasde', …) or '—'. */
  source: string
  exists: boolean
  rows: number
  symbols: number
  /**
   * Earliest and latest value of the dataset's date column: an observation date for the market
   * tables, the publication instant ('YYYY-MM-DDTHH:MM:SSZ') for proc_releases — when its vintages
   * were published, not the marketing years they describe.
   */
  from: string | null
  to: string | null
  /** Most recent successful job that writes this dataset. */
  lastJob: { name: string; finishedAt: string } | null
  /** Days between `to` and today. */
  ageDays: number | null
  stale: boolean
  /**
   * Max acceptable age in days of THIS row (null = not tracked). A table shared by publishers of
   * different cadence carries one tolerance per source: in macro_series a daily rate is stale after
   * 7 days, NOAA's seasonal index after 110.
   */
  maxAgeDays: number | null
}

export interface FreshnessResponse {
  generatedAt: string
  rows: FreshnessRow[]
  /** Open-interest collection per Databento root (OI is collected going forward, not backfilled). */
  openInterest?: OpenInterestCoverage[]
}

/**
 * How much open-interest history a root really has. The statistics schema was
 * never backfilled; the daily incremental job collects it going forward.
 */
export interface OpenInterestCoverage {
  root: string
  /** First date of the current continuous collection (null = nothing collected). */
  since: string | null
  /** Latest date with open interest. */
  last: string | null
  /** Trading days with open interest in the current collection. */
  days: number
  /** The latest open interest is within a week of the root's latest Databento bar. */
  current: boolean
  /** An older, disconnected sample before `since` (e.g. a one-month test pull). */
  earlierSample: { from: string; to: string } | null
}

// ── Series / contracts ─────────────────────────────────────────────────────

export interface Bar {
  date: string
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
  openInterest: number | null
  source: string
}

export interface ContractSummary {
  symbol: string
  root: string
  year: number
  month: number
  lastTrade: string | null
  firstNotice: string | null
  bars: number
  firstDate: string | null
  lastDate: string | null
  lastClose: number | null
  lastOpenInterest: number | null
}

export interface SeriesResponse {
  symbol: string
  source: string | null
  bars: Bar[]
  provenance: { source: string; asOf: string | null; note?: string }
}

export interface SymbolListRow {
  symbol: string
  source: string
  rows: number
  from: string
  to: string
}

// ── Export ─────────────────────────────────────────────────────────────────

/**
 * Tables with typed filters, each one a first-class dataset of the freshness view (one row per
 * source). `proc_releases` is the procurement vintage store (WASDE, FAS PSD, NASS): filtered by
 * series key, source and publication date. New names are appended, so the order of the rows that
 * already existed never moves.
 */
export const MARKET_EXPORT_DATASETS = ['prices_daily', 'contracts', 'contract_bars', 'macro_series', 'cot_reports', 'proc_releases'] as const
/**
 * Tables owned by other domains, exported verbatim if they exist (one freshness row per table).
 * `proc_documents` (GAIN reports and SRA bulletins with their extracted text) and
 * `proc_release_calendar` are the procurement data layer's; the five after them are what the
 * procurement jobs store, for the CFO's analysts (Stage 10): the live forecast vintages, the
 * forecast backtests' scores, the strategy's recommendations, the decision backtests and the daily
 * marks. A table is listed here OR above, never in both (it would be reported twice); new names are
 * appended.
 */
export const GENERIC_EXPORT_TABLES = [
  'pf_transactions',
  'pf_nav_snapshots',
  'pf_physical_items',
  'pf_fund_units',
  'cot_positions',
  'ai_reports',
  'ml_predictions',
  'ml_runs',
  'proc_documents',
  'proc_release_calendar',
  'proc_forecast_live',
  'proc_forecast_scores',
  'proc_recommendations',
  'proc_strategy_backtests',
  'proc_marks',
] as const
export const EXPORT_DATASETS = [...MARKET_EXPORT_DATASETS, ...GENERIC_EXPORT_TABLES] as const
export type ExportDataset = (typeof EXPORT_DATASETS)[number]
export type ExportFormat = 'csv' | 'json'

export function isExportDataset(x: unknown): x is ExportDataset {
  return typeof x === 'string' && (EXPORT_DATASETS as readonly string[]).includes(x)
}

// ── Scheduler / jobs ────────────────────────────────────────────────────────

export interface ScheduleConfig {
  enabled: boolean
  /** Daily run time, "HH:MM" in UTC (after the CME close, e.g. 22:30). */
  timeUtc: string
  skipWeekends: boolean
  /** Registered job names, run sequentially in this order. */
  jobs: string[]
}

export interface ScheduleStatus extends ScheduleConfig {
  /** ISO timestamp of the next scheduled run (null when disabled). */
  nextRunAt: string | null
  lastRun: { date: string; startedAt: string; finishedAt: string | null; results: { job: string; outcome: string }[] } | null
  running: boolean
  /** Configured jobs no domain has registered (yet). */
  unknownJobs: string[]
  /** True until a schedule is saved: the built-in default (on, 22:30 UTC) applies. */
  isDefault?: boolean
}

export interface JobRunRow {
  id: number
  name: string
  state: 'running' | 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string | null
  message: string | null
}
