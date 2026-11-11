// The driver series of the Requirements → Drivers tab, read off the stored catalog series
// (macro_series through ./repo.ts). The mapping, the panel builder and the note sentences are
// PURE and live in shared/procurement/drivers.ts (the fixture generator shares them); this file
// only adds the store. Decisions a reader must know:
// - A panel shows what is STORED: the points dated on or before the as-of by their stored date,
//   the latest DRIVER_POINTS_MAX of them. No publication lag is applied — that gate
//   (availableAt of shared/procurement/series.ts) belongs to the forecast loader, which must
//   never see a value before it was public; a page that charts the store says what the store
//   holds.
// - Only a series with at least one such point is served. An empty chart is never sent: what is
//   missing is said in words (driverNotes), with the command that loads it.
// - A series that is stored but holds nothing on or before the as-of (a pinned as-of earlier than
//   its first observation; the pages never pin one) is named apart, without a fix: it is loaded,
//   so "run npm run proc:data" would be the wrong advice.
// - A series that holds nothing although its refresh source RAN is named apart too, with the day
//   and the summary of that run and without the fix: the command was tried and stored nothing
//   (the SRA site refuses every client today), so naming it again would promise a change it
//   cannot make. "Ran" is read off the source's last-run record — the settings key
//   procurement.data.lastRun.<source> the refresh layer writes ({ at, state, summary, lastOkAt })
//   — and means its state is ok, partial or failed. A skipped run (offline, or inside its
//   cadence) is not an attempt, and a missing or unreadable record claims nothing: in both cases
//   the series stays "not loaded yet" with the fix. Until the refresh layer writes that record
//   the sentence cannot appear.
// - No network and no write: reads only.
import { getSetting } from '../../db/repo.js'
import { isCalendarDate, type ProcCommodityId } from '../../../shared/procurement.js'
import type { DriverSeries } from '../../../shared/procurement-views.js'
import { DRIVER_JOB, driverIdsFor, driverNotes, driverOf, driverPointsAt, type DriverEmptyRun } from '../../../shared/procurement/drivers.js'
import { procSeries, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import { ProcDataError, readSeries, seriesStatus } from './repo.js'

/** Settings key prefix of a refresh source's last run: `procurement.data.lastRun.<source>` holds { at, state, summary, lastOkAt }, written by the refresh layer after every attempt (a skip by the cadence gate or by OFFLINE leaves it as it stands). */
export const DATA_LAST_RUN_KEY = 'procurement.data.lastRun.'
/** States of a last-run record that mean the source actually ran; 'skipped' (offline, inside its cadence, a missing key) does not. */
const RAN_STATES: readonly unknown[] = ['ok', 'partial', 'failed']

function asOfDay(asOf: string, what: string): string {
  const day = asOf.slice(0, 10)
  if (!isCalendarDate(day)) throw new ProcDataError(`${what}: asOf must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(asOf)}`)
  return day
}

/** The catalog entry of a mapped id; a mapping that names anything else is a build error, said with the place to fix it. */
function specOf(id: string, what: string): ProcSeriesSpec {
  const spec = procSeries(id)
  if (!spec) throw new ProcDataError(`${what}: ${JSON.stringify(id)} is mapped to a line (DRIVER_SERIES_BY_LINE) but is not a PROC_SERIES id`)
  return spec
}

/**
 * The panels of the lines at the as-of, in mapping order (driverIdsFor): each mapped series that
 * holds a stored point on or before the as-of, with its latest DRIVER_POINTS_MAX points, the
 * catalog's label / unit / frequency, the last served date as the source date and the job that
 * refreshes it. A series without such a point is left out.
 */
export function driverSeries(lines: readonly ProcCommodityId[], asOf: string): DriverSeries[] {
  const day = asOfDay(asOf, 'driverSeries')
  const out: DriverSeries[] = []
  for (const id of driverIdsFor(lines)) {
    const spec = specOf(id, 'driverSeries')
    const points = driverPointsAt(readSeries(id), day)
    if (points.length > 0) out.push(driverOf(spec, points, DRIVER_JOB))
  }
  return out
}

/** The mapped series of the lines that are not among `servedIds`, split by what the store holds: points (all dated after the as-of) or nothing at all. */
function unservedByStore(lines: readonly ProcCommodityId[], servedIds: readonly string[]): { later: string[]; empty: string[] } {
  const served = new Set(servedIds)
  const later: string[] = []
  const empty: string[] = []
  for (const id of driverIdsFor(lines)) {
    if (served.has(id)) continue
    if (seriesStatus(id).rows > 0) later.push(id)
    else empty.push(id)
  }
  return { later, empty }
}

/** The last run of a refresh source when it actually ran (header): its timestamp and summary; null when it never ran, was skipped, or the record cannot be trusted. */
function lastRan(source: string): { at: string; summary: string } | null {
  const record = getSetting<unknown>(`${DATA_LAST_RUN_KEY}${source}`, null)
  if (typeof record !== 'object' || record === null) return null
  const { at, state, summary } = record as { at?: unknown; state?: unknown; summary?: unknown }
  if (!RAN_STATES.includes(state) || typeof at !== 'string' || !isCalendarDate(at.slice(0, 10))) return null
  return { at, summary: typeof summary === 'string' ? summary : '' }
}

/** The empty series grouped by catalog source, in first-seen order, for the sources whose last run actually ran. */
function emptyRunsOf(emptyIds: readonly string[]): DriverEmptyRun[] {
  const bySource = new Map<string, string[]>()
  for (const id of emptyIds) {
    const { source } = specOf(id, 'driversEmptyRuns')
    const ids = bySource.get(source)
    if (ids) ids.push(id)
    else bySource.set(source, [id])
  }
  const runs: DriverEmptyRun[] = []
  for (const [source, ids] of bySource) {
    const ran = lastRan(source)
    if (ran) runs.push({ ids, at: ran.at, summary: ran.summary })
  }
  return runs
}

/** The mapped series of the lines that are stored but not among `servedIds`: every point they hold is dated after the as-of. */
export function driversStoredLater(lines: readonly ProcCommodityId[], servedIds: readonly string[]): string[] {
  return unservedByStore(lines, servedIds).later
}

/**
 * The mapped series of the lines that hold no stored point although their refresh source ran
 * (header), one entry per source in mapping order: the series, when the source last ran and what
 * that run reported. [] while no source of an empty series has run.
 */
export function driversEmptyRuns(lines: readonly ProcCommodityId[], servedIds: readonly string[]): DriverEmptyRun[] {
  return emptyRunsOf(unservedByStore(lines, servedIds).empty)
}

export interface DriversView {
  drivers: DriverSeries[]
  /** What the tab does not show, as sentences (shared driverNotes); [] when every mapped series is served and every line maps to one. */
  driverNotes: string[]
}

/** The two driver fields of the requirements view: the served panels and the notes for everything else. */
export function driversView(lines: readonly ProcCommodityId[], asOf: string): DriversView {
  const day = asOfDay(asOf, 'driversView')
  const drivers = driverSeries(lines, day)
  const served = drivers.map((d) => d.id)
  const { later, empty } = unservedByStore(lines, served)
  return { drivers, driverNotes: driverNotes(lines, served, { ids: later, asOf: day }, emptyRunsOf(empty)) }
}
