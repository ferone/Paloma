// The single writer of proc_forecast_actuals (Stage 8, S8-6): the realised price_usd target of a
// month, which the live vintages are scored against (forecast/service.ts scoreLive). Decisions a
// reader must know:
// - One definition of the target. An actual is the target series of the export layer —
//   priceTargetSeries (targets.ts): the mean of the daily closes, dated inside the month, of the
//   contract that covers it and still trades in it, in USD/t, at least MIN_TARGET_BARS closes — so
//   a vintage is scored on exactly what the backtest scored on. Only complete months are targets (the
//   month has ended AND a bar of the root dated after its last day is stored), so the as-of month and
//   a month whose last sessions are not stored yet never get an actual; a gap month (below the floor)
//   never gets one either. Nothing is interpolated.
// - Every month of the series with a value is written, not only the months a vintage targets: the
//   table mirrors the target, and repo.ts upsertActual keeps an identical (value, source) 'unchanged'
//   (its computed_at too), so a daily run rewrites nothing. A value that moved (a corrected bar) or a
//   month that now prices off another contract is 'updated', which makes the vintages scored on the
//   old value due again (repo.ts unscoredLive). The source names the contract: 'contract_bars:ZCH27'.
// - Lines. Actuals are stored under the line whose run holds the vintages: priceRunLine (feed wheat
//   → milling wheat; molasses and ethanol → sugar), and only lines with a listed future have a target
//   (malt, a cost build-up, has none and is said in the report). priceRunLines() is that set.
// - A stored actual is never deleted here (a month that became a gap keeps its last actual).
import { getDb } from '../../db/client.js'
import { PROC_COMMODITY_IDS, isCalendarDate, type ProcCommodityId } from '../../../shared/procurement.js'
import { priceRunLine } from '../../../shared/procurement/forecast.js'
import { upsertActual } from './repo.js'
import { priceTargetSeries, targetRootOf, todayUtc } from './targets.js'

/** The source of an actual: the contract whose closes made it. */
export const ACTUAL_SOURCE_PREFIX = 'contract_bars:'

/** True when a line holds a price_usd run: it has a listed future (malt, priced by a cost build-up, does not). PURE. */
export function hasPriceRun(line: ProcCommodityId): boolean {
  try {
    targetRootOf(line)
    return true
  } catch {
    return false
  }
}

/** The lines that hold a price_usd run: every line's priceRunLine with a listed future, in PROC_COMMODITY_IDS order (corn, milling_wheat, soymeal, sugar). PURE. */
export function priceRunLines(): ProcCommodityId[] {
  const out: ProcCommodityId[] = []
  for (const line of PROC_COMMODITY_IDS) {
    const run = priceRunLine(line)
    if (!out.includes(run) && hasPriceRun(run)) out.push(run)
  }
  return out
}

/** What computeActuals wrote for one run line. */
export interface ActualsLine {
  /** The run line the actuals are stored under. */
  line: ProcCommodityId
  /** Months of the target series with a value (each one an actual). */
  months: number
  inserted: number
  updated: number
  unchanged: number
  /** The newest month with an actual ('YYYY-MM-01'); null when none. */
  through: string | null
  /** Months inside the series below the floor ('YYYY-MM'): no actual. */
  gaps: string[]
  /** Why nothing was written (no listed future, no complete month); null otherwise. */
  note: string | null
}

export interface ActualsReport {
  /** The cut: no bar dated after it was read. */
  asOf: string
  lines: ActualsLine[]
  inserted: number
  updated: number
  unchanged: number
}

export interface ComputeActualsOptions {
  /** The cut 'YYYY-MM-DD' (default today, UTC). */
  asOf?: string
  /** Lines to compute (each mapped through priceRunLine, de-duplicated); default priceRunLines(). */
  lines?: readonly ProcCommodityId[]
  /** The instant stamped as computed_at on a new or changed actual (default now). */
  computedAt?: string
}

/**
 * Write the realised price_usd target of every complete month of each run line (header), one
 * transaction per line. Returns what was inserted, updated or left unchanged per line; a line
 * without a listed future is reported with a note, never an error. Throws on an as-of that is not a
 * calendar date.
 */
export function computeActuals(opts: ComputeActualsOptions = {}): ActualsReport {
  const asOf = opts.asOf ?? todayUtc()
  if (!isCalendarDate(asOf)) throw new Error(`computeActuals: asOf must be a calendar date YYYY-MM-DD, got ${JSON.stringify(asOf)}`)
  const asked = opts.lines ?? priceRunLines()
  const lines: ProcCommodityId[] = []
  for (const l of asked) {
    const run = priceRunLine(l)
    if (!lines.includes(run)) lines.push(run)
  }
  const report: ActualsReport = { asOf, lines: [], inserted: 0, updated: 0, unchanged: 0 }
  for (const line of lines) {
    const out: ActualsLine = { line, months: 0, inserted: 0, updated: 0, unchanged: 0, through: null, gaps: [], note: null }
    report.lines.push(out)
    if (!hasPriceRun(line)) {
      out.note = `${line} has no listed future: no price_usd actual (a cost build-up applies)`
      continue
    }
    const series = priceTargetSeries(line, { asOf })
    const valued = series.months.filter((t) => t.y != null)
    out.months = valued.length
    out.gaps = series.gaps
    if (valued.length === 0) {
      out.note = series.notes.at(-1) ?? `no complete month of ${line} history on ${asOf}`
      continue
    }
    getDb().transaction(() => {
      for (const t of valued) {
        const r = upsertActual({ commodity: line, target: 'price_usd', month: t.ds, value: t.y as number, source: `${ACTUAL_SOURCE_PREFIX}${t.contract}`, asOf: opts.computedAt })
        out[r]++
      }
    })()
    out.through = valued[valued.length - 1].ds
    report.inserted += out.inserted
    report.updated += out.updated
    report.unchanged += out.unchanged
  }
  return report
}

/** One line of a report: 'corn 108 (2 new, 0 revised) through 2024-01', or the line's note. PURE. */
export function actualsLineText(l: ActualsLine): string {
  if (l.note) return `${l.line}: ${l.note}`
  return `${l.line} ${l.months} month(s) through ${l.through?.slice(0, 7)} (${l.inserted} new, ${l.updated} revised)`
}
