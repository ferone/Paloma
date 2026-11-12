import { getDb } from '../db/client.js'
import { GENERIC_EXPORT_TABLES, type FreshnessResponse, type FreshnessRow } from '../../shared/marketdata.js'
import { dateColumn, tableColumns, tableExists } from './export.js'
import { openInterestCoverage } from './open-interest.js'

// Data freshness per (dataset, source): counts, coverage, the last successful
// job that writes it, and a staleness flag against a tolerance.
//
// The tolerance belongs to the SOURCE where one table holds publishers of
// different cadence. macro_series is shared by the macro domain (fred, derived,
// yahoo) and the procurement data adapters (server/procurement/data: fred,
// agtransport, bsp, frankfurter, psa, noaa, sra, derived): a daily rate is stale
// after a week, a quarterly survey is not. proc_releases (the WASDE, FAS PSD and
// NASS vintages) is dated by publication, so its age is "days since this source
// last published a vintage we hold".
//
// lastJob keeps one rule: the patterns of a row are tried in order and the first
// one with a succeeded run wins (cot_reports prefers macro.cot over any macro
// job). For the two labels both domains write — fred and derived — that order is
// macro first, so the procurement refresh is named only when no macro job has
// succeeded yet. A succeeded procurement.data.% run is named for every row it
// writes, also when that run skipped the row's source (its cadence was not due,
// the process was offline, the module was switched off): lastJob says the job
// ran, not that this source was fetched. The per-source record is the data
// layer's own (settings procurement.data.lastRun.<id>).

interface DatasetSpec {
  table: string
  dateCol: string
  symbolCol: string
  /** Column that splits the table into sources (null = whole table is one row). */
  sourceCol: string | null
  /**
   * Max acceptable age in calendar days of the latest data point: one figure for
   * the table, or a function of the row's source when its publishers differ
   * (Infinity = not tracked). The '—' row of an empty or missing table reports the
   * value of an unnamed source.
   */
  maxAgeDays: number | ((source: string) => number)
  /** job_runs name patterns (SQL LIKE) that write this dataset, per source; the first with a succeeded run wins. */
  jobs: (source: string) => string[]
}

const DAILY_TOLERANCE = 4 // covers a weekend plus a holiday
/**
 * A monthly IMF price stamped on the first of its month (the barley cash series in prices_daily).
 * The first live pull (2026-11-11) found September the newest at 71 days and October not out after
 * 41, so the newest value peaks between 73 and 102 days old before the next one lands: 105, the
 * figure PSA's monthly farmgate prices use for the same shape.
 */
const MONTHLY_CASH_TOLERANCE = 105
const MACRO_TOLERANCE = 7

/** The procurement data refresh (server/procurement/jobs.ts registers 'procurement.data.refresh'). */
const PROCUREMENT_DATA_JOBS = 'procurement.data.%'

/**
 * agtransport is aged against two weekly batches. On the first live pull (2026-11-11, right after a
 * successful refresh) its two daily bunker series and its three weekly indices all ended on the
 * same Wednesday, 2026-11-04, 7 days back: USDA posts the daily values with the weekly ones, in
 * weekly batches (read from that one pull), and a week's tolerance turned the row Stale the next
 * day on the same data. Between two batches the newest observation ages 7 more days, so wherever
 * that pull fell in the cycle the age never passes 14: the smallest figure that holds for every
 * weekly cycle the pull allows.
 */
const AGTRANSPORT_TOLERANCE = 14

/**
 * PSA is aged against its monthly farmgate prices. A price stamped on the first of its month is
 * published d days after that stamp, so the newest stored one peaks at d + 31 days old on the day
 * the next month's lands (the quarterly inventories only ever make the row younger). The first
 * live pull (2026-11-11) brackets d: October's prices were not out 41 days after their stamp and
 * September's were the newest at 71, so d is at most 71 and the peak at most 102. 105 holds for
 * every delay that pull allows; 80 would have flagged a publisher that was merely on its own rhythm.
 */
const PSA_TOLERANCE = 105

/**
 * macro_series by source label: who refreshes it and how old its latest observation may be.
 * A label that is not listed is the macro domain's alone (7 days, macro.%), as before.
 * - agtransport 14: weekly batches (AGTRANSPORT_TOLERANCE).
 * - noaa 110: a three-month season is dated on the first of its centre month and published about
 *   70 days later, so the newest stored point is 70 to about 100 days old in the normal cycle.
 * - psa 105 (PSA_TOLERANCE): monthly farmgate prices stamped on the first of their month and
 *   quarterly inventories stamped on their as-of day (1 Jan, 1 Apr …); the row reads the newer of
 *   the two.
 * - sra 30: a weekly bulletin, with gaps between issues.
 * The tolerance is the SOURCE's, read against its newest observation over all of its series: for
 * agtransport the bunker prices and the weekly indices, not its monthly freight rates.
 */
const MACRO_SOURCES = new Map<string, { maxAgeDays: number; jobs: string[] }>([
  ['fred', { maxAgeDays: MACRO_TOLERANCE, jobs: ['macro.%', PROCUREMENT_DATA_JOBS] }],
  ['derived', { maxAgeDays: MACRO_TOLERANCE, jobs: ['macro.%', PROCUREMENT_DATA_JOBS] }],
  ['agtransport', { maxAgeDays: AGTRANSPORT_TOLERANCE, jobs: [PROCUREMENT_DATA_JOBS] }],
  ['bsp', { maxAgeDays: 7, jobs: [PROCUREMENT_DATA_JOBS] }],
  ['frankfurter', { maxAgeDays: 7, jobs: [PROCUREMENT_DATA_JOBS] }],
  ['psa', { maxAgeDays: PSA_TOLERANCE, jobs: [PROCUREMENT_DATA_JOBS] }],
  ['noaa', { maxAgeDays: 110, jobs: [PROCUREMENT_DATA_JOBS] }],
  ['sra', { maxAgeDays: 30, jobs: [PROCUREMENT_DATA_JOBS] }],
])

/**
 * proc_releases by source: days since the latest vintage was published. WASDE and PSD are monthly
 * (a release every 28 to 35 days), NASS grain stocks quarterly.
 */
const RELEASE_TOLERANCE = new Map<string, number>([
  ['wasde', 45],
  ['psd', 45],
  ['nass', 120],
])
const RELEASE_TOLERANCE_DEFAULT = 45

export const DATASETS: DatasetSpec[] = [
  {
    table: 'prices_daily',
    dateCol: 'date',
    symbolCol: 'symbol',
    sourceCol: 'source',
    // The FRED rows are the monthly US feed barley cash price (PBARLUSDM): aged as a monthly IMF
    // series (MONTHLY_CASH_TOLERANCE), never against the 4 days of a daily close.
    maxAgeDays: (s) => (s === 'fred' ? MONTHLY_CASH_TOLERANCE : DAILY_TOLERANCE),
    jobs: (s) => (s === 'yahoo' ? ['marketdata.yahoo'] : s === 'databento' ? ['marketdata.databento.%'] : [`%${s}%`]),
  },
  { table: 'contracts', dateCol: 'last_trade', symbolCol: 'symbol', sourceCol: null, maxAgeDays: Infinity, jobs: () => ['marketdata.%'] },
  {
    table: 'contract_bars',
    dateCol: 'date',
    symbolCol: 'symbol',
    sourceCol: 'source',
    maxAgeDays: DAILY_TOLERANCE,
    jobs: (s) => (s === 'yahoo' ? ['marketdata.yahoo'] : ['marketdata.databento.%']),
  },
  {
    table: 'macro_series',
    dateCol: 'date',
    symbolCol: 'series_id',
    sourceCol: 'source',
    maxAgeDays: (s) => MACRO_SOURCES.get(s)?.maxAgeDays ?? MACRO_TOLERANCE,
    jobs: (s) => MACRO_SOURCES.get(s)?.jobs ?? ['macro.%'],
  },
  { table: 'cot_reports', dateCol: 'report_date', symbolCol: 'market', sourceCol: null, maxAgeDays: 10, jobs: () => ['macro.%cot%', 'macro.%'] },
  // from/to are publication instants; daysBetween() reads their date part.
  {
    table: 'proc_releases',
    dateCol: 'pub_timestamp',
    symbolCol: 'series_key',
    sourceCol: 'source',
    maxAgeDays: (s) => RELEASE_TOLERANCE.get(s) ?? RELEASE_TOLERANCE_DEFAULT,
    jobs: () => [PROCUREMENT_DATA_JOBS],
  },
]

/** The source of a row that stands for a whole table (no source column, or nothing stored). */
const NO_SOURCE = '—'

const toleranceOf = (d: DatasetSpec, source: string): number => (typeof d.maxAgeDays === 'function' ? d.maxAgeDays(source) : d.maxAgeDays)
/** The tolerance as reported: null when the dataset is not tracked. */
const tracked = (maxAgeDays: number): number | null => (Number.isFinite(maxAgeDays) ? maxAgeDays : null)

/** Jobs of a generic table: its owning domain's (`<domain>.%`), read from the table prefix. */
function domainOf(table: string): string {
  return table.startsWith('ml_') ? 'ml' : table.startsWith('ai_') ? 'ai' : table.startsWith('proc_') ? 'procurement' : 'portfolio'
}

/**
 * Generic tables whose writer is one job of their domain, named by that job rather than by the
 * domain's latest one: the GAIN reports and SRA bulletins are fetched by the data refresh, and the
 * release calendar belongs to the data layer — the daily mark, which runs after it, writes neither.
 * The procurement tables of Stage 10 name the job that writes each of them (read from the writers):
 * - proc_forecast_live: procurement.forecast. Live vintages come from forecast RESULTs only
 *   (forecast/repo.ts storeResult → insertLive); procurement.score writes the actuals and the live
 *   scores (other tables) and procurement.backtest the backtest rows.
 * - proc_forecast_scores: procurement.backtest. Only a backtest RESULT carries score rows (run.py's
 *   forecast and score RESULTs hold none).
 * - proc_recommendations: procurement.strategy (strategy/service.ts runStrategy).
 * - proc_strategy_backtests: procurement.backtest, its kinds strategy and both (strategy/backtest/engine.ts).
 * - proc_marks: procurement.mark (jobs.ts runMark).
 * - proc_window_checks: no job writes it — the AI window check is generated on demand from a strategy
 *   card — so an empty pattern list: if the table is ever listed, "Last refresh" reads never, and the
 *   procurement.% fallback can never name a job for it. It is not in the export lists today.
 * As for the data refresh, lastJob names a job that ran, not what it chose to write: a
 * procurement.backtest of kind forecast is named for the decision backtests too (one job name, its
 * kind lives in its params), and the CLI commands write no job_runs row at all.
 */
const GENERIC_TABLE_JOBS = new Map<string, string[]>([
  ['proc_documents', [PROCUREMENT_DATA_JOBS]],
  ['proc_release_calendar', [PROCUREMENT_DATA_JOBS]],
  ['proc_forecast_live', ['procurement.forecast']],
  ['proc_forecast_scores', ['procurement.backtest']],
  ['proc_recommendations', ['procurement.strategy']],
  ['proc_strategy_backtests', ['procurement.backtest']],
  ['proc_marks', ['procurement.mark']],
  ['proc_window_checks', []],
])

const genericJobs = (table: string): string[] => GENERIC_TABLE_JOBS.get(table) ?? [`${domainOf(table)}.%`]

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.floor((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000)
}

function lastSuccessfulJob(patterns: string[]): { name: string; finishedAt: string } | null {
  const db = getDb()
  for (const p of patterns) {
    const r = db
      .prepare(
        `SELECT name, finished_at AS finishedAt FROM job_runs WHERE state = 'succeeded' AND name LIKE ?
         ORDER BY finished_at DESC LIMIT 1`,
      )
      .get(p) as { name: string; finishedAt: string } | undefined
    if (r) return { name: r.name, finishedAt: `${r.finishedAt.replace(' ', 'T')}Z` }
  }
  return null
}

function missing(table: string, maxAgeDays: number | null): FreshnessRow {
  return { dataset: table, source: NO_SOURCE, exists: false, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays }
}

export function freshness(today = new Date().toISOString().slice(0, 10)): FreshnessResponse {
  const db = getDb()
  const rows: FreshnessRow[] = []
  for (const d of DATASETS) {
    const tableMaxAge = tracked(toleranceOf(d, NO_SOURCE))
    if (!tableExists(d.table)) {
      rows.push(missing(d.table, tableMaxAge))
      continue
    }
    const src = d.sourceCol ? d.sourceCol : `'${NO_SOURCE}'`
    const groups = db
      .prepare(
        `SELECT ${src} AS source, COUNT(*) AS rows, COUNT(DISTINCT ${d.symbolCol}) AS symbols,
           MIN(${d.dateCol}) AS "from", MAX(${d.dateCol}) AS "to"
         FROM ${d.table} GROUP BY 1 ORDER BY 1`,
      )
      .all() as { source: string; rows: number; symbols: number; from: string | null; to: string | null }[]
    if (!groups.length) {
      rows.push({ ...missing(d.table, tableMaxAge), exists: true })
      continue
    }
    for (const g of groups) {
      const maxAgeDays = toleranceOf(d, g.source)
      // Contracts list future expiries: "to" is the furthest listed month, not data age.
      const ageDays = g.to && Number.isFinite(maxAgeDays) ? Math.max(0, daysBetween(g.to, today)) : null
      rows.push({
        dataset: d.table,
        source: g.source,
        exists: true,
        rows: g.rows,
        symbols: g.symbols,
        from: g.from,
        to: g.to,
        lastJob: lastSuccessfulJob(d.jobs(g.source)),
        ageDays,
        stale: ageDays != null && ageDays > maxAgeDays,
        maxAgeDays: tracked(maxAgeDays),
      })
    }
  }
  // Tables other domains own: report presence, size and date coverage when they exist.
  for (const t of GENERIC_EXPORT_TABLES) {
    if (!tableExists(t)) {
      rows.push(missing(t, null))
      continue
    }
    const dc = dateColumn(tableColumns(t))
    const r = db
      .prepare(`SELECT COUNT(*) AS rows ${dc ? `, MIN("${dc}") AS "from", MAX("${dc}") AS "to"` : ''} FROM "${t}"`)
      .get() as { rows: number; from?: string | null; to?: string | null }
    rows.push({
      dataset: t,
      source: NO_SOURCE,
      exists: true,
      rows: r.rows,
      symbols: 0,
      from: r.from ?? null,
      to: r.to ?? null,
      lastJob: lastSuccessfulJob(genericJobs(t)),
      ageDays: r.to ? Math.max(0, daysBetween(r.to, today)) : null,
      stale: false,
      maxAgeDays: null,
    })
  }
  const openInterest = tableExists('contract_bars') && tableExists('contracts') ? openInterestCoverage() : []
  return { generatedAt: new Date().toISOString(), rows, openInterest }
}
