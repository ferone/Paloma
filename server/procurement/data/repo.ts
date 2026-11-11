// Repository of the procurement DATA layer (migration 085): the vintage store proc_releases, the
// release calendar proc_release_calendar, the document store proc_documents, and the typed series
// helpers over the shared macro_series table for the catalog of shared/procurement/series.ts.
// The ONLY place that reads or writes those three tables. Decisions a reader must know:
// - Leakage contract. readReleases(key, { availableAt }) returns, per effective_date, the latest
//   vintage (max pub_timestamp, then max vintage) whose pub_timestamp ≤ availableAt; a later
//   vintage is invisible at an earlier availableAt; two vintages of one (series_key,
//   effective_date) coexist because the primary key includes the vintage. Without availableAt and
//   without vintage EVERY stored vintage comes back (the input of a revision history).
// - Stamps. pub_timestamp, release_at, fetched_at and every availableAt / asOf / from / to argument
//   go through releaseInstant() (shared/procurement/releases.ts): one shape 'YYYY-MM-DDTHH:MM:SSZ',
//   offsets converted to UTC, a day that must exist (no Feb 30th rolled into March), and the edge
//   deciding the rest — a stamp or a `from` rounds a fraction UP and reads a bare date as the START
//   of the day; an availableAt / asOf cut rounds DOWN and still reads a bare date as the START of
//   the day (a release published during that day is not yet visible — the conservative reading); a
//   `to` rounds DOWN and reads a bare date as its LAST second. The tables' GLOB CHECKs refuse any
//   other shape, so the ≤ in SQL compares instants.
// - Nothing is invented. A row with a non-finite value, a bare-date pub_timestamp, an unknown
//   source, a series key outside its source's namespace (RELEASE_KEY_PREFIX: readReleases filters
//   by series_key alone, so the prefix is what keeps two sources apart), an unknown series id or a
//   referenced (macro-owned) series id throws ProcDataError BEFORE anything is written; every
//   multi-row write is one transaction.
// - Series. upsertSeries() writes a PROC_SERIES id with its catalog source through upsertMacro;
//   PROC_REFERENCED_SERIES (PBARLUSDM, USDPHP, …) may be read, never written here (macro domain).
// - The calendar rows are DATA, tag-free, present on every database: ensureCalendar() seeds them
//   with INSERT OR IGNORE (an edit survives a boot); a tentative placeholder is seeded only while
//   no verified row of the same (source, report) sits in its supersession window (the month for a
//   monthly report, the regular Friday through the day after for a shifted COT Monday), so the
//   replacement recipe — upsertCalendarRows() of the verified schedule + deleteCalendarRows() of
//   the placeholders — survives a boot. listCalendar(), upsertCalendarRows() and
//   deleteCalendarRows() ensure once per connection (an edit issued before any list still lands on
//   the seeded table), and ensureProcurement() (../repo.ts) calls ensureCalendar() too. This module
//   never imports ../repo.js (it imports us), so there is no cycle.
import Database from 'better-sqlite3'
import { getDb } from '../../db/client.js'
import { readMacro, upsertMacro, type MacroPoint } from '../../db/shared-repo.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import {
  DOCUMENT_SOURCES,
  RELEASE_KEY_PREFIX,
  RELEASE_SOURCES,
  isInstantInput,
  releaseInstant,
  type CalendarRow,
  type DocumentSource,
  type InstantEdge,
  type ProcDocument,
  type ProcDocumentSummary,
  type ReleaseRow,
  type ReleaseSource,
} from '../../../shared/procurement/releases.js'
import { PROC_REFERENCED_SERIES, isProcSource, procSeries, type ProcSource } from '../../../shared/procurement/series.js'

/**
 * A write the data layer refuses (untrusted input: a bad stamp, a non-finite value, an unknown
 * source or series) or a SQLite constraint failure; `code` is then the SQLite constraint code.
 */
export class ProcDataError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message)
  }
}

/** Run a write; a SQLite constraint failure becomes a ProcDataError that keeps the message and the code. */
function guarded<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof Database.SqliteError && err.code.startsWith('SQLITE_CONSTRAINT')) throw new ProcDataError(err.message, err.code)
    throw err
  }
}

function instant(x: string, what: string, edge: InstantEdge = 'start'): string {
  try {
    return releaseInstant(x, edge)
  } catch (err) {
    throw new ProcDataError(`${what}: ${(err as Error).message}`)
  }
}

function assertDate(x: unknown, what: string): string {
  if (typeof x !== 'string' || !isCalendarDate(x)) throw new ProcDataError(`${what}: expected a calendar date (YYYY-MM-DD), got ${JSON.stringify(x)}`)
  return x
}

function assertText(x: unknown, what: string): string {
  if (typeof x !== 'string' || x.trim() === '') throw new ProcDataError(`${what}: expected a non-empty string, got ${JSON.stringify(x)}`)
  return x
}

function assertFinite(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new ProcDataError(`${what}: expected a finite number, got ${JSON.stringify(x)}`)
  return x
}

const nowIso = (): string => releaseInstant(new Date().toISOString())

// ---------------------------------------------------------------------------
// Releases (proc_releases)
// ---------------------------------------------------------------------------

interface ReleaseParams {
  source: ReleaseSource
  report: string
  seriesKey: string
  effectiveDate: string
  pubTimestamp: string
  vintage: string
  value: number
  unit: string | null
  meta: string
}

type ReleaseDbRow = Omit<ReleaseRow, 'meta'> & { meta: string }

const RELEASE_COLS = `source, report, series_key AS seriesKey, effective_date AS effectiveDate, pub_timestamp AS pubTimestamp, vintage, value, unit, meta`

function releaseParams(r: ReleaseRow, i: number): ReleaseParams {
  const at = `upsertReleases: row ${i}`
  if (!(RELEASE_SOURCES as readonly string[]).includes(r.source)) throw new ProcDataError(`${at}: unknown release source ${JSON.stringify(r.source)} (expected ${RELEASE_SOURCES.join(' | ')})`)
  const pub = r.pubTimestamp
  if (typeof pub !== 'string' || !isInstantInput(pub)) throw new ProcDataError(`${at}: pub_timestamp must be an ISO instant with a zone on a day that exists (the release hour, never a bare date), got ${JSON.stringify(pub)}`)
  const meta = r.meta == null ? {} : r.meta
  if (typeof meta !== 'object' || Array.isArray(meta)) throw new ProcDataError(`${at}: meta must be an object`)
  const seriesKey = assertText(r.seriesKey, `${at}: seriesKey`)
  const prefix = RELEASE_KEY_PREFIX[r.source]
  if (!seriesKey.startsWith(prefix)) throw new ProcDataError(`${at}: seriesKey must start with ${JSON.stringify(prefix)} for source ${JSON.stringify(r.source)} (the prefix is the namespace: readReleases filters by series_key alone), got ${JSON.stringify(seriesKey)}`)
  return {
    source: r.source,
    report: assertText(r.report, `${at}: report`),
    seriesKey,
    effectiveDate: assertDate(r.effectiveDate, `${at}: effectiveDate`),
    pubTimestamp: instant(pub, `${at}: pubTimestamp`),
    vintage: assertText(r.vintage, `${at}: vintage`),
    value: assertFinite(r.value, `${at}: value`),
    unit: r.unit == null ? null : String(r.unit),
    meta: JSON.stringify(meta),
  }
}

function toRelease(r: ReleaseDbRow): ReleaseRow {
  return { ...r, meta: JSON.parse(r.meta) as Record<string, unknown> }
}

/**
 * Insert or update release rows on (source, series_key, effective_date, vintage): a re-run of the
 * same vintage updates value / unit / meta / pub_timestamp in place; a new vintage of an existing
 * effective_date is a new row. Every row is validated and normalised BEFORE the (single)
 * transaction opens, so a bad row means nothing is written. Returns the number of rows given.
 */
export function upsertReleases(rows: ReleaseRow[]): number {
  const params = rows.map(releaseParams)
  if (params.length === 0) return 0
  const db = getDb()
  const stmt = db.prepare(
    `INSERT INTO proc_releases (source, report, series_key, effective_date, pub_timestamp, vintage, value, unit, meta)
     VALUES (@source, @report, @seriesKey, @effectiveDate, @pubTimestamp, @vintage, @value, @unit, @meta)
     ON CONFLICT(source, series_key, effective_date, vintage) DO UPDATE SET
       report = excluded.report, pub_timestamp = excluded.pub_timestamp, value = excluded.value,
       unit = excluded.unit, meta = excluded.meta`,
  )
  guarded(() => db.transaction((ps: ReleaseParams[]) => ps.forEach((p) => stmt.run(p)))(params))
  return params.length
}

export interface ReadReleasesOptions {
  /** Date or instant: only vintages published at or before it, the latest per effective_date (a bare date = the start of that UTC day; a fraction rounds down). */
  availableAt?: string
  /** Exactly this vintage. */
  vintage?: string
  /** Inclusive effective_date range. */
  from?: string
  to?: string
}

/**
 * Rows of one series, ascending by effective_date. With `availableAt`: per effective_date the
 * latest vintage (max pub_timestamp, then max vintage) published at or before it — the leakage-
 * safe view. With `vintage`: that vintage only. With neither: every stored vintage (ascending
 * effective_date, pub_timestamp, vintage), the input of a revision history.
 */
export function readReleases(seriesKey: string, opts: ReadReleasesOptions = {}): ReleaseRow[] {
  const where: string[] = ['series_key = ?']
  const args: unknown[] = [seriesKey]
  if (opts.availableAt != null) {
    where.push('pub_timestamp <= ?')
    args.push(instant(opts.availableAt, 'readReleases: availableAt', 'asOf'))
  }
  if (opts.vintage != null) {
    where.push('vintage = ?')
    args.push(opts.vintage)
  }
  if (opts.from != null) {
    where.push('effective_date >= ?')
    args.push(assertDate(opts.from, 'readReleases: from'))
  }
  if (opts.to != null) {
    where.push('effective_date <= ?')
    args.push(assertDate(opts.to, 'readReleases: to'))
  }
  const sql =
    opts.availableAt != null
      ? `SELECT ${RELEASE_COLS} FROM (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY effective_date ORDER BY pub_timestamp DESC, vintage DESC) AS rn
           FROM proc_releases WHERE ${where.join(' AND ')}
         ) WHERE rn = 1 ORDER BY effective_date`
      : `SELECT ${RELEASE_COLS} FROM proc_releases WHERE ${where.join(' AND ')} ORDER BY effective_date, pub_timestamp, vintage`
  return (getDb().prepare(sql).all(...args) as ReleaseDbRow[]).map(toRelease)
}

/**
 * The most recently published vintage of a source (optionally of one report), or the latest one
 * published at or before `asOf` (date or instant, read like an availableAt: a bare date is the
 * start of that UTC day, a fraction rounds down); null when the store holds none.
 */
export function latestVintage(source: ReleaseSource, report?: string, asOf?: string): { vintage: string; pubTimestamp: string } | null {
  const where: string[] = ['source = ?']
  const args: unknown[] = [source]
  if (report != null) {
    where.push('report = ?')
    args.push(report)
  }
  if (asOf != null) {
    where.push('pub_timestamp <= ?')
    args.push(instant(asOf, 'latestVintage: asOf', 'asOf'))
  }
  const row = getDb()
    .prepare(`SELECT vintage, pub_timestamp AS pubTimestamp FROM proc_releases WHERE ${where.join(' AND ')} ORDER BY pub_timestamp DESC, vintage DESC LIMIT 1`)
    .get(...args) as { vintage: string; pubTimestamp: string } | undefined
  return row ?? null
}

/** Every vintage of a source (optionally of one report) with its stamp and row count, ascending by stamp. */
export function releaseVintages(source: ReleaseSource, report?: string): { vintage: string; pubTimestamp: string; rows: number }[] {
  const sql = `SELECT vintage, MAX(pub_timestamp) AS pubTimestamp, COUNT(*) AS rows FROM proc_releases
               WHERE source = ? ${report != null ? 'AND report = ?' : ''} GROUP BY vintage ORDER BY pubTimestamp, vintage`
  const args = report != null ? [source, report] : [source]
  return getDb().prepare(sql).all(...args) as { vintage: string; pubTimestamp: string; rows: number }[]
}

/** Distinct series keys stored for a source, sorted. */
export function releaseSeriesKeys(source: ReleaseSource): string[] {
  return (getDb().prepare(`SELECT DISTINCT series_key AS k FROM proc_releases WHERE source = ? ORDER BY series_key`).all(source) as { k: string }[]).map((r) => r.k)
}

/** Number of stored rows (every vintage) of a source, optionally of one report. */
export function countReleases(source: ReleaseSource, report?: string): number {
  const sql = `SELECT COUNT(*) AS n FROM proc_releases WHERE source = ? ${report != null ? 'AND report = ?' : ''}`
  const args = report != null ? [source, report] : [source]
  return (getDb().prepare(sql).get(...args) as { n: number }).n
}

// ---------------------------------------------------------------------------
// Release calendar (proc_release_calendar)
// ---------------------------------------------------------------------------

const WASDE_NOTE = 'Released 12:00 ET and stamped 17:00Z (exact in EST; one hour conservative in EDT), the convention of every WASDE pub_timestamp.'
const WASDE_2027_NOTE = 'Placeholder on the 9th–12th pattern (the latest weekday in that window); USDA publishes the 2027 calendar in December 2026 — replace this row then.'
const COT_NOTE = 'Commitments of Traders, 15:30 ET Friday (20:30Z in EST); positions as of the preceding Tuesday.'
const ENSO_NOTE = 'CPC ENSO diagnostic discussion, issued the morning (US Eastern) of the second Thursday; stamped 15:00Z.'
const DATE_ONLY_NOTE = 'Time of day unverified: date-level stamp (00:00Z) — a display row, nothing gates on it.'

/** An inclusive release_at range in the stored instant shape, compared as strings in SQL. */
type SupersessionWindow = readonly [from: string, to: string]

/**
 * A seed row. A placeholder (tentative) names the window within which a verified row of the same
 * (source, report) supersedes it: ensureCalendar() does not seed the placeholder while such a row
 * exists, so a deleted placeholder stays deleted once the real schedule is stored. The verified
 * seed rows never sit inside a placeholder's window (the fresh-database tests pin all 29 rows).
 */
interface SeedRow extends CalendarRow {
  supersededWithin?: SupersessionWindow
}

/** The calendar month of the placeholder ('YYYY-MM-31' sorts after every real day of that month). */
const monthWindow = (releaseAt: string): SupersessionWindow => [`${releaseAt.slice(0, 7)}-01T00:00:00Z`, `${releaseAt.slice(0, 7)}-31T23:59:59Z`]
/** `before` days before through `after` days after the placeholder's day, whole UTC days. */
function daysAround(releaseAt: string, before: number, after: number): SupersessionWindow {
  const day = (offset: number): string => new Date(Date.parse(releaseAt) + offset * 86_400_000).toISOString().slice(0, 10)
  return [`${day(-before)}T00:00:00Z`, `${day(after)}T23:59:59Z`]
}

const usda = (report: string, releaseAt: string, label: string, note: string): SeedRow => ({ source: 'usda', report, releaseAt, label, tentative: false, note })
/** A 2027 WASDE placeholder: a verified WASDE row anywhere in that month supersedes it. */
const wasde2027 = (releaseAt: string, month: string): SeedRow => ({ source: 'usda', report: 'WASDE', releaseAt, label: `WASDE (${month} 2027)`, tentative: true, note: WASDE_2027_NOTE, supersededWithin: monthWindow(releaseAt) })
const cot = (releaseAt: string, asOf: string, note: string = COT_NOTE): SeedRow => ({ source: 'cftc', report: 'COT', releaseAt, label: `COT (positions as of ${asOf})`, tentative: false, note })
/** A holiday-week COT Monday: a verified COT row from the regular Friday through the day after the Monday supersedes it (the next regular Friday, four days on, does not). */
const cotHolidayMonday = (releaseAt: string, asOf: string, note: string): SeedRow => ({ ...cot(releaseAt, asOf, note), tentative: true, supersededWithin: daysAround(releaseAt, 3, 1) })
/** A monthly report whose date is pattern-derived: a verified row of that report in the same month supersedes it. */
const monthly = (source: string, report: string, releaseAt: string, label: string, note: string): SeedRow => ({ source, report, releaseAt, label, tentative: true, note, supersededWithin: monthWindow(releaseAt) })

const SEED_ROWS: readonly SeedRow[] = [
  usda('WASDE', '2026-11-10T17:00:00Z', 'WASDE-677', WASDE_NOTE),
  usda('WASDE', '2026-12-10T17:00:00Z', 'WASDE-678', WASDE_NOTE),
  usda('Crop Production', '2026-11-10T17:00:00Z', 'Crop Production (November 2026)', 'NASS, released with the WASDE at 12:00 ET; stamped 17:00Z.'),
  usda('Crop Production', '2026-12-10T17:00:00Z', 'Crop Production (December 2026)', 'NASS, released with the WASDE at 12:00 ET; stamped 17:00Z.'),
  wasde2027('2027-01-12T17:00:00Z', 'January'),
  wasde2027('2027-02-12T17:00:00Z', 'February'),
  wasde2027('2027-03-12T17:00:00Z', 'March'),
  wasde2027('2027-04-12T17:00:00Z', 'April'),
  wasde2027('2027-05-12T17:00:00Z', 'May'),
  wasde2027('2027-06-11T17:00:00Z', 'June'),
  wasde2027('2027-07-12T17:00:00Z', 'July'),
  wasde2027('2027-08-12T17:00:00Z', 'August'),
  wasde2027('2027-09-10T17:00:00Z', 'September'),
  wasde2027('2027-10-12T17:00:00Z', 'October'),
  wasde2027('2027-11-12T17:00:00Z', 'November'),
  wasde2027('2027-12-10T17:00:00Z', 'December'),
  cot('2026-11-16T20:30:00Z', '10-Nov-2026', 'Shifted from Fri 13-Nov by the Veterans Day holiday (Wed 11-Nov); 15:30 ET Monday (20:30Z).'),
  cot('2026-11-20T20:30:00Z', '17-Nov-2026'),
  cotHolidayMonday('2026-11-30T20:30:00Z', '24-Nov-2026', 'Thanksgiving week (Thu 26-Nov): the CFTC normally releases the following Monday instead of Fri 27-Nov — confirm on cftc.gov.'),
  cot('2026-12-04T20:30:00Z', '1-Dec-2026'),
  cot('2026-12-11T20:30:00Z', '8-Dec-2026'),
  cot('2026-12-18T20:30:00Z', '15-Dec-2026'),
  cotHolidayMonday('2026-12-28T20:30:00Z', '22-Dec-2026', 'Christmas Day falls on Fri 25-Dec: the CFTC normally releases the following Monday — confirm on cftc.gov.'),
  { source: 'noaa', report: 'ENSO diagnostic discussion', releaseAt: '2026-11-12T15:00:00Z', label: 'CPC ENSO diagnostic discussion (November 2026)', tentative: false, note: ENSO_NOTE },
  { source: 'noaa', report: 'ENSO diagnostic discussion', releaseAt: '2026-12-10T15:00:00Z', label: 'CPC ENSO diagnostic discussion (December 2026)', tentative: false, note: ENSO_NOTE },
  monthly('worldbank', 'Pink Sheet', '2026-11-04T00:00:00Z', 'World Bank Pink Sheet (November 2026)', `About the 3rd business day of the month. ${DATE_ONLY_NOTE}`),
  monthly('worldbank', 'Pink Sheet', '2026-12-03T00:00:00Z', 'World Bank Pink Sheet (December 2026)', `About the 3rd business day of the month. ${DATE_ONLY_NOTE}`),
  monthly('fao', 'FAO Food Price Index', '2026-11-06T00:00:00Z', 'FAO Food Price Index (November 2026)', `First Friday of the month. ${DATE_ONLY_NOTE}`),
  monthly('fao', 'FAO Food Price Index', '2026-12-04T00:00:00Z', 'FAO Food Price Index (December 2026)', `First Friday of the month. ${DATE_ONLY_NOTE}`),
]

/**
 * The hard-coded schedule: verified anchors (tentative false) and pattern-derived placeholders
 * (tentative true) — DATA, tag-free, present on every database through ensureCalendar().
 * WASDE/Crop Production 2026-11-10 and 2026-12-10 at 17:00Z; COT 2026-11-16 (Veterans Day
 * shift) then Fridays 20:30Z through 2026 (holiday weeks tentative); CPC ENSO 2026-11-12 and
 * 2026-12-10 at 15:00Z; World Bank Pink Sheet (~3rd business day) and FAO FFPI (first Friday)
 * for Nov–Dec 2026, tentative; WASDE 2027 placeholders, tentative. Plain CalendarRow objects
 * (the supersession windows are ensureCalendar()'s business).
 */
export const RELEASE_CALENDAR_ROWS: readonly CalendarRow[] = SEED_ROWS.map(({ source, report, releaseAt, label, tentative, note }) => ({ source, report, releaseAt, label, tentative, note }))

interface CalendarParams {
  source: string
  report: string
  releaseAt: string
  label: string
  tentative: number
  note: string | null
}

function calendarParams(r: CalendarRow, i: number): CalendarParams {
  const at = `calendar row ${i}`
  const releaseAt = r.releaseAt
  if (typeof releaseAt !== 'string' || !isInstantInput(releaseAt)) throw new ProcDataError(`${at}: releaseAt must be an ISO instant with a zone, got ${JSON.stringify(releaseAt)}`)
  return {
    source: assertText(r.source, `${at}: source`),
    report: assertText(r.report, `${at}: report`),
    releaseAt: instant(releaseAt, `${at}: releaseAt`),
    label: assertText(r.label, `${at}: label`),
    tentative: r.tentative ? 1 : 0,
    note: r.note == null ? null : String(r.note),
  }
}

const CALENDAR_COLS = `source, report, release_at AS releaseAt, label, tentative, note`
const toCalendar = (r: Omit<CalendarRow, 'tentative'> & { tentative: number }): CalendarRow => ({ ...r, tentative: r.tentative === 1 })

/**
 * Seed RELEASE_CALENDAR_ROWS with INSERT OR IGNORE: idempotent, and a row edited through
 * upsertCalendarRows() keeps its edit on the next boot. A tentative placeholder is skipped while a
 * verified row of the same (source, report) exists inside its supersession window, so the
 * replacement recipe (upsertCalendarRows() of the verified schedule, then deleteCalendarRows() of
 * the placeholders) survives a boot. Residual: a placeholder deleted with NO verified row in its
 * window is seeded again on the next boot (a tombstone would be needed to remember the deletion).
 * Returns the number of rows inserted.
 */
export function ensureCalendar(): number {
  const db = getDb()
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO proc_release_calendar (source, report, release_at, label, tentative, note)
     SELECT @source, @report, @releaseAt, @label, @tentative, @note
     WHERE @windowFrom IS NULL OR NOT EXISTS (
       SELECT 1 FROM proc_release_calendar c
       WHERE c.source = @source AND c.report = @report AND c.tentative = 0 AND c.release_at >= @windowFrom AND c.release_at <= @windowTo)`,
  )
  return guarded(() =>
    db.transaction((rows: readonly SeedRow[]) =>
      rows.reduce((n, r, i) => n + stmt.run({ ...calendarParams(r, i), windowFrom: r.supersededWithin?.[0] ?? null, windowTo: r.supersededWithin?.[1] ?? null }).changes, 0),
    )(SEED_ROWS),
  )
}

let calendarDb: unknown = null

/** ensureCalendar() once per connection (a useTestDb() swap re-seeds); the flag is set only outside a transaction. */
function ensureCalendarOnce(): void {
  const db = getDb()
  if (calendarDb === db) return
  ensureCalendar()
  if (!db.inTransaction) calendarDb = db
}

export interface CalendarFilter {
  /** Date or instant; a bare date is the start of that UTC day. */
  from?: string
  /** Date or instant; a bare date is INCLUSIVE of that whole UTC day. */
  to?: string
  source?: string
  report?: string
}

/** Calendar rows ascending by release_at, optionally within a range and for one publisher / report. */
export function listCalendar(f: CalendarFilter = {}): CalendarRow[] {
  ensureCalendarOnce()
  const where: string[] = []
  const args: unknown[] = []
  if (f.from != null) {
    where.push('release_at >= ?')
    args.push(instant(f.from, 'listCalendar: from'))
  }
  if (f.to != null) {
    where.push('release_at <= ?')
    args.push(instant(f.to, 'listCalendar: to', 'end'))
  }
  if (f.source != null) {
    where.push('source = ?')
    args.push(f.source)
  }
  if (f.report != null) {
    where.push('report = ?')
    args.push(f.report)
  }
  const sql = `SELECT ${CALENDAR_COLS} FROM proc_release_calendar ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY release_at, source, report`
  return (getDb().prepare(sql).all(...args) as (Omit<CalendarRow, 'tentative'> & { tentative: number })[]).map(toCalendar)
}

/**
 * Insert or update rows on (source, report, release_at): label, tentative and note are the editable
 * columns. Every row is validated before the (single) transaction opens; the seed is ensured first,
 * so an edit issued before any list lands on the seeded table. Returns the number of rows given.
 */
export function upsertCalendarRows(rows: CalendarRow[]): number {
  const params = rows.map(calendarParams)
  if (params.length === 0) return 0
  ensureCalendarOnce()
  const db = getDb()
  const stmt = db.prepare(
    `INSERT INTO proc_release_calendar (source, report, release_at, label, tentative, note) VALUES (@source, @report, @releaseAt, @label, @tentative, @note)
     ON CONFLICT(source, report, release_at) DO UPDATE SET label = excluded.label, tentative = excluded.tentative, note = excluded.note`,
  )
  guarded(() => db.transaction((ps: CalendarParams[]) => ps.forEach((p) => stmt.run(p)))(params))
  return params.length
}

/**
 * Delete calendar rows of one publisher (optionally one report, a release_at range, placeholders
 * only): the way a verified schedule replaces its tentative placeholders (store the verified rows
 * first — see ensureCalendar()). The seed is ensured first, so a delete issued before any list hits
 * the seeded rows instead of an empty table the first list would then fill. Returns the rows deleted.
 */
export function deleteCalendarRows(f: { source: string; report?: string; from?: string; to?: string; tentativeOnly?: boolean }): number {
  const where: string[] = ['source = ?']
  const args: unknown[] = [assertText(f.source, 'deleteCalendarRows: source')]
  ensureCalendarOnce()
  if (f.report != null) {
    where.push('report = ?')
    args.push(f.report)
  }
  if (f.from != null) {
    where.push('release_at >= ?')
    args.push(instant(f.from, 'deleteCalendarRows: from'))
  }
  if (f.to != null) {
    where.push('release_at <= ?')
    args.push(instant(f.to, 'deleteCalendarRows: to', 'end'))
  }
  if (f.tentativeOnly) where.push('tentative = 1')
  return getDb().prepare(`DELETE FROM proc_release_calendar WHERE ${where.join(' AND ')}`).run(...args).changes
}

// ---------------------------------------------------------------------------
// Documents (proc_documents)
// ---------------------------------------------------------------------------

export type ProcDocumentInput = Omit<ProcDocument, 'fetchedAt'> & { fetchedAt?: string }

const SHA256_RE = /^[0-9a-f]{64}$/

function documentParams(d: ProcDocumentInput): ProcDocument {
  const at = `upsertDocument ${JSON.stringify(d.docKey)}`
  if (!(DOCUMENT_SOURCES as readonly string[]).includes(d.source)) throw new ProcDataError(`${at}: unknown document source ${JSON.stringify(d.source)} (expected ${DOCUMENT_SOURCES.join(' | ')})`)
  if (typeof d.sha256 !== 'string' || !SHA256_RE.test(d.sha256)) throw new ProcDataError(`${at}: sha256 must be 64 lower-case hex characters`)
  if (d.pages != null && (!Number.isInteger(d.pages) || d.pages < 0)) throw new ProcDataError(`${at}: pages must be null or a non-negative integer`)
  if (typeof d.text !== 'string' || typeof d.excerpt !== 'string') throw new ProcDataError(`${at}: text and excerpt must be strings`)
  let publishedAt: string | null = null
  if (d.publishedAt != null) {
    if (typeof d.publishedAt !== 'string' || !(isCalendarDate(d.publishedAt) || isInstantInput(d.publishedAt))) throw new ProcDataError(`${at}: publishedAt must be null, an ISO date or an ISO instant with a zone`)
    publishedAt = isCalendarDate(d.publishedAt) ? d.publishedAt : instant(d.publishedAt, `${at}: publishedAt`)
  }
  if (d.fetchedAt != null && !isInstantInput(d.fetchedAt)) throw new ProcDataError(`${at}: fetchedAt must be an ISO instant with a zone, got ${JSON.stringify(d.fetchedAt)}`)
  return {
    source: d.source,
    docKey: assertText(d.docKey, `${at}: docKey`),
    title: assertText(d.title, `${at}: title`),
    url: assertText(d.url, `${at}: url`),
    publishedAt,
    sha256: d.sha256,
    pages: d.pages ?? null,
    text: d.text,
    excerpt: d.excerpt,
    fetchedAt: d.fetchedAt == null ? nowIso() : instant(d.fetchedAt, `${at}: fetchedAt`),
  }
}

const DOC_SUMMARY_COLS = `source, doc_key AS docKey, title, url, published_at AS publishedAt, sha256, pages, excerpt, fetched_at AS fetchedAt`

/**
 * Store a fetched document under its doc_key. A row with the same key AND the same sha256 is left
 * untouched (fetched_at included) and reported 'unchanged', so a re-fetch of an unchanged file is
 * a no-op; a changed file replaces every column ('updated'); a new key is 'inserted'.
 */
export function upsertDocument(doc: ProcDocumentInput): 'inserted' | 'updated' | 'unchanged' {
  const p = documentParams(doc)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const existing = db.prepare(`SELECT sha256 FROM proc_documents WHERE doc_key = ?`).get(p.docKey) as { sha256: string } | undefined
      if (existing?.sha256 === p.sha256) return 'unchanged' as const
      db.prepare(
        `INSERT INTO proc_documents (source, doc_key, title, url, published_at, sha256, pages, text, excerpt, fetched_at)
         VALUES (@source, @docKey, @title, @url, @publishedAt, @sha256, @pages, @text, @excerpt, @fetchedAt)
         ON CONFLICT(doc_key) DO UPDATE SET source = excluded.source, title = excluded.title, url = excluded.url, published_at = excluded.published_at,
           sha256 = excluded.sha256, pages = excluded.pages, text = excluded.text, excerpt = excluded.excerpt, fetched_at = excluded.fetched_at`,
      ).run(p)
      return existing ? ('updated' as const) : ('inserted' as const)
    })(),
  )
}

/** One document with its text, or null. */
export function getDocument(docKey: string): ProcDocument | null {
  const row = getDb().prepare(`SELECT ${DOC_SUMMARY_COLS}, text FROM proc_documents WHERE doc_key = ?`).get(docKey) as ProcDocument | undefined
  return row ?? null
}

/** Documents without their text, newest published first (then newest fetched), optionally of one source. */
export function listDocuments(source?: DocumentSource): ProcDocumentSummary[] {
  const sql = `SELECT ${DOC_SUMMARY_COLS} FROM proc_documents ${source != null ? 'WHERE source = ?' : ''} ORDER BY published_at DESC, fetched_at DESC, doc_key`
  return (source != null ? getDb().prepare(sql).all(source) : getDb().prepare(sql).all()) as ProcDocumentSummary[]
}

// ---------------------------------------------------------------------------
// Series helpers (macro_series through server/db/shared-repo.ts)
// ---------------------------------------------------------------------------

function assertReadableSeries(id: string, what: string): void {
  if (procSeries(id) == null && !PROC_REFERENCED_SERIES.includes(id)) throw new ProcDataError(`${what}: ${JSON.stringify(id)} is neither a PROC_SERIES id nor a PROC_REFERENCED_SERIES id (shared/procurement/series.ts)`)
}

/**
 * Write the points of a catalog series (PROC_SERIES) to macro_series under the id and its
 * catalog source. A PROC_REFERENCED_SERIES id (owned by the macro domain), an unknown id, a source
 * other than the catalog's, a non-finite value or a non-date throw BEFORE anything is written.
 * Returns the number of points written (the last point wins when two share a date).
 */
export function upsertSeries(id: string, points: SeriesPoint[], source: ProcSource): number {
  const spec = procSeries(id)
  if (spec == null) {
    if (PROC_REFERENCED_SERIES.includes(id)) throw new ProcDataError(`upsertSeries: ${JSON.stringify(id)} is owned by the macro domain (PROC_REFERENCED_SERIES) and is never written here`)
    throw new ProcDataError(`upsertSeries: ${JSON.stringify(id)} is not a PROC_SERIES id (shared/procurement/series.ts)`)
  }
  if (!isProcSource(source)) throw new ProcDataError(`upsertSeries ${id}: unknown source ${JSON.stringify(source)}`)
  if (source !== spec.source) throw new ProcDataError(`upsertSeries ${id}: source ${JSON.stringify(source)} is not the catalog source ${JSON.stringify(spec.source)}`)
  const rows: MacroPoint[] = points.map((p, i) => ({
    seriesId: id,
    date: assertDate(p.date, `upsertSeries ${id}: point ${i} date`),
    value: assertFinite(p.value, `upsertSeries ${id}: point ${i} value`),
    source,
  }))
  if (rows.length === 0) return 0
  return guarded(() => upsertMacro(rows))
}

/** Points of a catalog or referenced series ascending by date, each with its stored source label. */
export function readSeries(id: string, from?: string): MacroPoint[] {
  assertReadableSeries(id, 'readSeries')
  return readMacro(id, from == null ? undefined : assertDate(from, 'readSeries: from'))
}

/** The latest stored observation date of a catalog or referenced series, or null. */
export function latestSeriesDate(id: string): string | null {
  assertReadableSeries(id, 'latestSeriesDate')
  const row = getDb().prepare(`SELECT MAX(date) AS d FROM macro_series WHERE series_id = ?`).get(id) as { d: string | null }
  return row.d ?? null
}

export interface SeriesStatus {
  id: string
  rows: number
  from: string | null
  to: string | null
  /** The source label of the latest stored point (the one that travels with the value); null when empty. */
  source: string | null
}

/** Row count, date span and the source of the latest point of a catalog or referenced series. */
export function seriesStatus(id: string): SeriesStatus {
  assertReadableSeries(id, 'seriesStatus')
  const db = getDb()
  const span = db.prepare(`SELECT COUNT(*) AS rows, MIN(date) AS "from", MAX(date) AS "to" FROM macro_series WHERE series_id = ?`).get(id) as { rows: number; from: string | null; to: string | null }
  const latest = span.rows > 0 ? (db.prepare(`SELECT source FROM macro_series WHERE series_id = ? ORDER BY date DESC LIMIT 1`).get(id) as { source: string }) : null
  return { id, rows: span.rows, from: span.from, to: span.to, source: latest?.source ?? null }
}
