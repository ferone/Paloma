// Strategy engine (Stage 9, S9-2, decision 6 of data/scratch/stage9/facts.md): POSITIONING — the
// managed-money net position as a share of open interest, ranked within its trailing three years
// (deriveCot: 156 weekly reports inclusive, at least 26), from the reports PUBLISHED on or before the
// as-of. Decisions a reader must know:
// - k = +1 when crowded short (percentile ≤ 0.2: the funds' selling is stretched — supportive for buying
//   flat price), −1 when crowded long (≥ 0.8: washout risk — favour options or waiting), 0 otherwise
//   (cotScore; inclusive boundaries with a 1e-9 tolerance).
// - Point in time. A report is public from cotAvailableAt(published_at) (a bare date is the END of that
//   day; a row without a usable stamp, or stamped before its own report date, is skipped — the forecast
//   covariates' rule). cotPoints() runs deriveCot ONCE over every report with a usable stamp (look-ahead
//   safe per report: the statistic of report i reads reports ≤ i only) and cotSignal() picks the point
//   with the latest REPORT DATE among those public by the end of the as-of day (whatever order the caller
//   passes them in), so the decision backtest calls the same pair month by month without re-deriving.
// - The market is the line's asset's (shared/universe.ts): CORN, WHEAT_SRW (milling and feed wheat),
//   SOYMEAL, SUGAR. A proxy line (lineReference: feed wheat on ZW, sugar on ICE No. 11) carries its note
//   in the chip. Barley has no COT market; molasses and ethanol have no free price series: gated. The
//   positions are read from cot_positions, else from the wide cot_reports table (the covariates'
//   fallback).
// - The stored published_at is the ingest's SCHEDULED release (report date + 3 days at 20:30Z): a report
//   CFTC delayed reads as public before it was. No staleness gate exists (decision 6 names none): the
//   chip states the report date and its publication date.
// PURE: cotScore, cotPoints, cotSignal; readCotSignal does the I/O.
import { PROC_COMMODITIES, type ProcCommodityId } from '../../../shared/procurement.js'
import type { CotPoint } from '../../../shared/macro.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { readCot } from '../../db/shared-repo.js'
import { deriveCot, fromCotRow, type CotReport } from '../../macro/cot.js'
import { readCotReports } from '../../macro/cot-repo.js'
import { cotAvailableAt } from '../forecast/covariates.js'
import { assertAsOf, endOfAsOf, fmtNum, lineReference, ordinal, stanceFor, type SignalComponent } from './skillGate.js'

/** Percentile at or above which managed money is crowded long (decision 6). */
export const COT_CROWDED_LONG = 0.8
/** Percentile at or below which managed money is crowded short (decision 6). */
export const COT_CROWDED_SHORT = 0.2
const EPS = 1e-9

/** k of decision 6: +1 at or below COT_CROWDED_SHORT, −1 at or above COT_CROWDED_LONG, else 0; null without a percentile. PURE. */
export function cotScore(pct: number | null): number | null {
  if (pct == null || !Number.isFinite(pct)) return null
  if (pct <= COT_CROWDED_SHORT + EPS) return 1
  if (pct >= COT_CROWDED_LONG - EPS) return -1
  return 0
}

/** The instant a report became public, or null when its stamp is unusable (header). PURE. */
export function cotPublicAt(r: { reportDate: string; publishedAt: string | null }): string | null {
  const at = cotAvailableAt(r.publishedAt)
  return at != null && at >= `${r.reportDate}T00:00:00Z` ? at : null
}

/** deriveCot over the reports with a usable stamp, ascending by report date (header). PURE. */
export function cotPoints(reports: readonly CotReport[]): CotPoint[] {
  const usable = reports.filter((r) => cotPublicAt(r) != null).sort((a, b) => (a.reportDate < b.reportDate ? -1 : a.reportDate > b.reportDate ? 1 : 0))
  return deriveCot(usable)
}

export interface CotSignalInput {
  asOf: string
  /** The CFTC market ('CORN'); null for a line without one. */
  market: string | null
  /** cotPoints() of the market's reports. */
  points: readonly CotPoint[]
  /** Why there is no market (when `market` is null). */
  unavailable?: string | null
  /** A world-reference read (sugar on ICE No. 11): the chip says so. */
  proxyNote?: string | null
}

export interface CotSignal extends SignalComponent {
  key: 'cot'
  market: string | null
  reportDate: string | null
  publishedAt: string | null
  /** Managed-money net long as a fraction of open interest. */
  netPctOi: number | null
  /** Its percentile within the trailing 3 years (156 reports), 0..1. */
  pct3y: number | null
  z3y: number | null
  stance: 'crowded_long' | 'crowded_short' | 'neutral' | null
  /** Reports public by the as-of. */
  reports: number
}

/**
 * The positioning component at an as-of (header): the latest point public by the end of the as-of day,
 * scored on its 3-year percentile. PURE: the caller passes cotPoints() of the market's reports.
 */
export function cotSignal(input: CotSignalInput): CotSignal {
  const asOf = assertAsOf(input.asOf, 'cotSignal: asOf')
  const label = `Managed-money net position${input.market ? ` (${input.market})` : ''}`
  const source = input.market ? `CFTC COT disaggregated, managed money (${input.market})${input.proxyNote ? ` · ${input.proxyNote}` : ''}` : 'CFTC COT'
  const base: CotSignal = {
    key: 'cot',
    score: null,
    gated: true,
    gateReason: null,
    chip: { kind: 'cot', label, value: '', asOf: null, stance: 'absent', modeled: false, source },
    market: input.market,
    reportDate: null,
    publishedAt: null,
    netPctOi: null,
    pct3y: null,
    z3y: null,
    stance: null,
    reports: 0,
  }
  const gated = (reason: string, over: Partial<CotSignal> = {}): CotSignal => ({ ...base, ...over, gated: true, score: null, gateReason: reason, chip: { ...base.chip, asOf: over.reportDate ?? null, value: `Not judged: ${reason}`, stance: 'absent' } })
  if (input.market == null) return gated(input.unavailable ?? 'no COT market for this line')
  const cut = endOfAsOf(asOf)
  const visible = input.points.filter((p) => {
    const at = cotPublicAt(p)
    return at != null && at <= cut
  })
  // The latest report date, not the caller's last element (a filtered or concatenated list need not be sorted); ties keep the later one.
  const last = visible.reduce<CotPoint | null>((m, p) => (m == null || p.reportDate >= m.reportDate ? p : m), null)
  if (last == null) return gated(`no ${input.market} COT report published on or before ${asOf}`)
  const over: Partial<CotSignal> = { reportDate: last.reportDate, publishedAt: last.publishedAt, netPctOi: last.specNetPctOi, pct3y: last.specPercentile3y, z3y: last.specZ3y, reports: visible.length }
  if (last.specPercentile3y == null) return gated(`the ${input.market} report of ${last.reportDate} has no 3-year percentile (fewer than 26 reports with a net position and open interest in its window)`, over)
  const k = cotScore(last.specPercentile3y)!
  const stance = k === 1 ? 'crowded_short' : k === -1 ? 'crowded_long' : 'neutral'
  const words = k === 1 ? 'crowded short' : k === -1 ? 'crowded long' : 'not crowded'
  const net = last.specNetPctOi
  const value = `${words}: net ${net == null ? '—' : `${net >= 0 ? 'long' : 'short'} ${fmtNum(Math.abs(net) * 100, 1)} % of open interest`}, ${ordinal(last.specPercentile3y * 100)} percentile of 3 years (report ${last.reportDate}, published ${(last.publishedAt ?? '').slice(0, 10)})${input.proxyNote ? ` — ${input.proxyNote}` : ''}`
  return { ...base, ...over, score: k, gated: false, gateReason: null, stance, chip: { ...base.chip, asOf: last.reportDate, value, stance: stanceFor(k) } }
}

/** The positioning component of a line at an as-of (header). Reads only. */
export function readCotSignal(line: ProcCommodityId, asOf: string): CotSignal {
  assertAsOf(asOf, 'readCotSignal: asOf')
  const spec = PROC_COMMODITIES[line]
  const ref = lineReference(line)
  if (ref.kind === 'none') return cotSignal({ asOf, market: null, points: [], unavailable: `${ref.note}: positioning does not apply` })
  const cot = UNIVERSE[spec.asset].cot
  if (cot == null) return cotSignal({ asOf, market: null, points: [], unavailable: `${UNIVERSE[spec.asset].label} has no COT market (shared/universe.ts)` })
  let reports = readCotReports(cot.market, cot.report)
  if (reports.length === 0 && cot.report === 'disagg') reports = readCot(cot.market).map(fromCotRow)
  return cotSignal({ asOf, market: cot.market, points: cotPoints(reports), proxyNote: ref.kind === 'proxy' ? ref.note : null })
}
