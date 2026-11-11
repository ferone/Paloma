// Demand-driver series of the Requirements → Drivers tab: which catalog series (./series.ts) are
// charted for each requirement line, how a stored series becomes the DriverSeries of a panel, and
// the sentences that say what is not on screen. PURE (no Node or DOM APIs, no database), so the
// BFF (server/procurement/data/drivers.ts) and the fixture generator
// (scripts/procurement/gen-fixture.ts) build the same panels and the same notes. Decisions a
// reader must know:
// - The series are charted beside the model, not through it. Today no consumption model reads a
//   stored series (server/procurement/requirements.ts evaluateConsumptionModel runs on the
//   coefficients and the model's own annual driver value), so no sentence built here, and no page
//   copy, says what the requirement model reads — re-check that function before one does.
// - A panel shows what is STORED: points dated on or before the as-of by their stored date, the
//   latest DRIVER_POINTS_MAX of them. The publication-lag gate (availableAt) belongs to the
//   forecast loader, not to this page.
// - Three lines map to no series because no free one exists; each says why (DRIVER_GAP_BY_LINE)
//   instead of showing an empty chart. A line has a mapping or a reason, never both.
// - An unserved series is named in exactly one of three sentences, by what is known about it:
//   "Not loaded yet" with the command that loads it, while its source has not run; "Refresh ran,
//   nothing stored" with the day and the summary of that run and NO command, once the source did
//   run and left it empty (a publisher that cannot be reached: running the job again would change
//   nothing, and saying so would mislead); "No stored point on or before <as-of>" when it is
//   stored but only later. The sentences open with exported heads, so a page can tell them apart
//   without parsing prose.
// - A note never contains the ' · ' separator: the view's provenance.note joins sentences with it.
//   A quoted run summary has it replaced (adapters join their own segments with it).
import { PROC_COMMODITIES, isCalendarDate, type ProcCommodityId } from '../procurement.js'
import type { DriverSeries } from '../procurement-views.js'
import { procSeries, type ProcSeriesSpec } from './series.js'

/** The job that refreshes every mapped series (registered under this name in server/procurement/jobs.ts). */
export const DRIVER_JOB = 'procurement.data.refresh'
/** Points a panel carries at most: the latest 120 (ten years of a monthly series, thirty of a quarterly one). */
export const DRIVER_POINTS_MAX = 120
/** What loads a series that is not stored yet: the command and where the same job sits in the app. */
export const DRIVER_FIX = `run npm run proc:data (Data Center → Jobs → ${DRIVER_JOB})`
/** How the sentence for series whose source has not run opens (it ends with DRIVER_FIX). */
export const DRIVER_NOT_LOADED_HEAD = 'Not loaded yet: '
/** How the sentence for series whose source ran and stored nothing opens (it carries no fix). */
export const DRIVER_RAN_EMPTY_HEAD = 'Refresh ran, nothing stored: '
/** How the sentence for series stored only after the as-of opens (the as-of date follows). */
export const DRIVER_AFTER_ASOF_HEAD = 'No stored point on or before '
/** Characters of a refresh run's summary a note quotes at most. */
export const DRIVER_RUN_SUMMARY_MAX = 120

/**
 * Catalog series (PROC_SERIES ids) charted for each requirement line, in display order: the swine
 * and poultry herds behind the feed lines, the farmgate prices of yellow corn, hogs and broilers,
 * the SRA millsite price for the sugar lines, and ENSO beside the two lines with a domestic crop
 * (corn, sugar).
 */
export const DRIVER_SERIES_BY_LINE: Record<ProcCommodityId, readonly string[]> = {
  corn: ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI'],
  feed_wheat: ['PH_SWINE_INV_TOTAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW'],
  milling_wheat: [],
  soymeal: ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'],
  malt: [],
  sugar: ['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'],
  molasses: ['PH_SUGAR_MILLSITE_COMPOSITE'],
  ethanol: [],
}

/** Why a line maps to no series: the reason a reader gets in place of a chart. */
export const DRIVER_GAP_BY_LINE: Partial<Record<ProcCommodityId, string>> = {
  milling_wheat: 'flour demand has no free monthly series',
  malt: 'the excise-implied beer volume is not a free series',
  ethanol: 'bought-in alcohol has no public volume or price series',
}

/** The series a line maps; [] for an id this build does not know (a view served by a newer server must not crash an older page). */
const mappedTo = (line: ProcCommodityId): readonly string[] => (DRIVER_SERIES_BY_LINE as Partial<Record<string, readonly string[]>>)[line] ?? []

/** The series mapped to the lines: their union, each id once, in first-seen order (line order, then mapping order). */
export function driverIdsFor(lines: readonly ProcCommodityId[]): string[] {
  return [...new Set(lines.flatMap((line) => mappedTo(line)))]
}

export interface DriverPoint {
  date: string
  value: number
}

/**
 * The points a panel shows at an as-of: those dated on or before it by their stored date (a
 * datetime as-of is read at its date), ascending, the latest `max` of them. Throws on an as-of
 * that is not a calendar date, so a malformed cut can never read as "nothing stored".
 */
export function driverPointsAt(points: readonly DriverPoint[], asOf: string, max: number = DRIVER_POINTS_MAX): DriverPoint[] {
  const day = asOf.slice(0, 10)
  if (!isCalendarDate(day)) throw new Error(`driverPointsAt: asOf must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(asOf)}`)
  if (!Number.isInteger(max) || max < 1) throw new Error(`driverPointsAt: max must be a positive integer, got ${String(max)}`)
  return points
    .filter((p) => p.date.slice(0, 10) <= day)
    .map((p) => ({ date: p.date, value: p.value }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-max)
}

/**
 * One panel: label, unit and frequency from the catalog entry; the source named by the entry's
 * label and URL and dated on the last point (null without points); the job that refreshes it.
 * `points` are taken as given, ascending by date (driverPointsAt yields them so).
 */
export function driverOf(spec: Pick<ProcSeriesSpec, 'id' | 'label' | 'unit' | 'frequency' | 'url'>, points: readonly DriverPoint[], job: string | null = DRIVER_JOB): DriverSeries {
  const shown = points.map((p) => ({ date: p.date, value: p.value }))
  return { id: spec.id, label: spec.label, unit: spec.unit, frequency: spec.frequency, points: shown, source: { name: spec.label, url: spec.url, date: shown.length ? shown[shown.length - 1].date : null }, job }
}

const seriesLabel = (id: string): string => procSeries(id)?.label ?? id

/** A refresh source whose last run left mapped series without a single stored point. */
export interface DriverEmptyRun {
  /** The mapped series of that source that hold nothing. */
  ids: readonly string[]
  /** When the source last ran: an ISO date or datetime, printed at its date. */
  at: string
  /** What that run reported, in its own words; '' when it said nothing. */
  summary: string
}

/** A run summary as a note quotes it: one line, the note separator replaced, at most DRIVER_RUN_SUMMARY_MAX characters. */
function quotedSummary(summary: string): string {
  const flat = [...summary.replace(/\s*·\s*/g, '; ').replace(/\s+/g, ' ').trim()]
  return flat.length > DRIVER_RUN_SUMMARY_MAX ? `${flat.slice(0, DRIVER_RUN_SUMMARY_MAX - 1).join('').trimEnd()}…` : flat.join('')
}

/**
 * What the Drivers tab does not show, as sentences: one naming the mapped series that are not
 * loaded, with the fix; one per line in view that maps to no series, with its reason (it stays
 * however much is loaded — no refresh can fill it). [] when every line maps to series and all of
 * them are served.
 *
 * `storedLater` (optional) names mapped series that ARE stored but hold no point on or before the
 * as-of — reachable only with a pinned as-of earlier than a series' first observation. They get
 * their own sentence without a fix, so a loaded series is never called "not loaded".
 *
 * `emptyRuns` (optional) names mapped series that hold nothing although their refresh source ran:
 * one sentence per run, in the order given, with the run's day and summary and without the fix —
 * the command was already tried. A series is named once: as stored later, else under the first
 * run listing it, else as not loaded; ids that are served or not mapped to the lines are ignored.
 */
export function driverNotes(lines: readonly ProcCommodityId[], servedIds: readonly string[], storedLater?: { ids: readonly string[]; asOf: string }, emptyRuns: readonly DriverEmptyRun[] = []): string[] {
  const inView = [...new Set(lines)]
  const served = new Set(servedIds)
  const later = new Set(storedLater?.ids ?? [])
  const unserved = driverIdsFor(inView).filter((id) => !served.has(id))
  const afterAsOf = unserved.filter((id) => later.has(id))
  const ranEmpty = new Set<string>()
  const runs = emptyRuns.map((run) => {
    const ids = unserved.filter((id) => !later.has(id) && !ranEmpty.has(id) && run.ids.includes(id))
    for (const id of ids) ranEmpty.add(id)
    return { ids, run }
  })
  const notLoaded = unserved.filter((id) => !later.has(id) && !ranEmpty.has(id))
  const notes: string[] = []
  if (notLoaded.length > 0) notes.push(`${DRIVER_NOT_LOADED_HEAD}${notLoaded.map(seriesLabel).join('; ')} — ${DRIVER_FIX}`)
  for (const { ids, run } of runs) {
    if (ids.length === 0) continue
    const said = quotedSummary(run.summary)
    notes.push(`${DRIVER_RAN_EMPTY_HEAD}${ids.map(seriesLabel).join('; ')} (last run ${run.at.slice(0, 10)}${said ? `: ${said}` : ''})`)
  }
  if (storedLater && afterAsOf.length > 0) notes.push(`${DRIVER_AFTER_ASOF_HEAD}${storedLater.asOf.slice(0, 10)} (later points are stored): ${afterAsOf.map(seriesLabel).join('; ')}`)
  for (const line of inView) {
    if (mappedTo(line).length > 0) continue
    const label = (PROC_COMMODITIES as Partial<Record<string, { label: string }>>)[line]?.label ?? line
    notes.push(`${label}: no driver series — ${DRIVER_GAP_BY_LINE[line] ?? 'no free series is mapped to this line'}`)
  }
  return notes
}
