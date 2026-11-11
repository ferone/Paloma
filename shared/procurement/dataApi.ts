// The data layer's HTTP surface (Stage 7): the request bodies and query schemas the router of
// /api/procurement/data validates (server/procurement/data/router.ts) and the response shapes it
// serves, shared by the server and the client. PURE: zod and types only, with one clock read —
// refreshBodySchema refuses a `since` after today's UTC date, read when a body is parsed (never at
// import). Decisions a reader must know:
// - Server types of plain JSON shape — calendar.ts ReleaseState and CalendarView, repo.ts
//   SeriesStatus, psd.ts PsdBalanceYear and PsdRevision — are declared here STRUCTURALLY (shared
//   code never imports server code). The router annotates every response with these types, so
//   the compiler proves the two sides stay in step.
// - Every read keeps ONE shape whatever the store holds and carries `empty`: null when there is
//   something to show, else { message, action } where the action is the command or the Data
//   Center path that fills it, or a sentence saying no command does (PSD sugar, an empty calendar
//   window). An empty store is never a 404; a 404 means the id itself is unknown (a series outside
//   the catalog, a document key not stored, a PSD commodity without a code).
// - The refresh sources are the run order of the refresh layer (refresh.ts DATA_SOURCES asserts
//   it). A run ends in one of four states: ok (the adapter wrote what the publisher serves),
//   partial (its summary carries a documented failure marker; retried next run), failed (it threw;
//   the other sources still ran) and skipped (offline, fresh within its cadence, the NASS key
//   missing or not released yet). Only ok counts as fresh. The last-run record is the source's
//   last ATTEMPT: a skip by the cadence gate or by OFFLINE leaves it as it stands.
import { z } from 'zod'
import type { JobState, Provenance } from '../api.js'
import { isCalendarDate, isoDateSchema } from '../procurement.js'
import { DRIVER_JOB } from './drivers.js'
import { asOfQuerySchema, availableAtSchema, type CalendarRow, type DocumentSource, type ProcDocument, type ProcDocumentSummary, type ReleaseRow, type ReleaseSource } from './releases.js'
import type { ProcSeriesSpec } from './series.js'

// ---------------------------------------------------------------------------
// Refresh sources and run records
// ---------------------------------------------------------------------------

/** The refresh layer's sources, in run order (derived last: it recomputes from the stored legs). */
export const DATA_SOURCE_IDS = ['fred', 'agtransport', 'bsp', 'frankfurter', 'noaa', 'psa', 'sra', 'wasde', 'psd', 'nass', 'gain', 'derived'] as const
export type DataSourceId = (typeof DATA_SOURCE_IDS)[number]

export function isDataSourceId(x: unknown): x is DataSourceId {
  return typeof x === 'string' && (DATA_SOURCE_IDS as readonly string[]).includes(x)
}

export const DATA_RUN_STATES = ['ok', 'partial', 'failed', 'skipped'] as const
export type DataRunState = (typeof DATA_RUN_STATES)[number]

/** The most characters of a run's summary the last-run record keeps. */
export const DATA_RUN_SUMMARY_MAX = 500

/**
 * The last attempt of one refresh source: settings `procurement.data.lastRun.<id>`. Written by
 * every run that called the source's adapter (ok, partial, failed, or skipped by the adapter: the
 * NASS key missing, not released yet). A skip by the cadence gate or by OFFLINE is no attempt: it
 * leaves an existing record as it stands and writes one (skipped, lastOkAt null) only for a
 * source that has none.
 */
export interface DataLastRun {
  /** When the source's run ended, 'YYYY-MM-DDTHH:MM:SSZ'. */
  at: string
  state: DataRunState
  /** What the run reported (the adapter's summary, or the skip / failure line), at most DATA_RUN_SUMMARY_MAX characters. */
  summary: string
  /** When the source last ended ok; carried over by every other state (null before any ok run). */
  lastOkAt: string | null
}

/** The explicit empty state of a read: what is missing, and the command or Data Center path that fills it (or a sentence saying no command does). */
export interface DataEmpty {
  message: string
  action: string
}

/** The command and the Data Center path that run the data refresh, optionally for one source. */
export function dataRefreshAction(source?: DataSourceId): string {
  return `npm run proc:data${source ? ` -- source=${source}` : ''} (Data Center → Jobs → ${DRIVER_JOB})`
}

/** The fill command of a release source's store: the WASDE history needs the backfill, NASS a key. */
export function releaseAction(source: ReleaseSource): string {
  if (source === 'wasde') return `npm run proc:data -- source=wasde backfill=yes (Data Center → Jobs → ${DRIVER_JOB} refreshes the last two months)`
  if (source === 'nass') return `${dataRefreshAction('nass')} — needs USDA_NASS_API_KEY (Settings → API keys)`
  return dataRefreshAction(source)
}

/** The fill command of a series the macro domain owns (PROC_REFERENCED_SERIES). */
export const MACRO_REFRESH_ACTION = 'npm run macro:refresh (Data Center → Jobs → macro.refresh)'

// ---------------------------------------------------------------------------
// GET /series, GET /series/:id
// ---------------------------------------------------------------------------

/** What the store holds for one series (repo.ts SeriesStatus): row count, date span, the source label of the latest point. */
export interface DataSeriesStatus {
  id: string
  rows: number
  from: string | null
  to: string | null
  source: string | null
}

export interface DataSeriesEntry {
  id: string
  /** True for a series the macro domain owns and refreshes (PROC_REFERENCED_SERIES); its spec is null. */
  referenced: boolean
  /** The catalog entry (shared/procurement/series.ts); null for a referenced series. */
  spec: ProcSeriesSpec | null
  status: DataSeriesStatus
}

/** GET /series: the catalog (PROC_SERIES in catalog order, then the referenced ids) with what each holds. */
export interface DataSeriesListResponse {
  series: DataSeriesEntry[]
  provenance: Provenance
  empty: DataEmpty | null
}

export interface DataSeriesPoint {
  date: string
  value: number
  /** The source label stored with the value. */
  source: string
}

/** GET /series/:id?from=: the stored points of one catalog or referenced series. */
export interface DataSeriesResponse {
  id: string
  referenced: boolean
  /** The catalog entry (label, unit, frequency, publisher URL, publication lag); null for a referenced series. */
  meta: ProcSeriesSpec | null
  /** What the store holds for the id, whatever `from` says. */
  status: DataSeriesStatus
  /** The `from` filter applied (YYYY-MM-DD); null when none. */
  from: string | null
  /** Ascending by date, every stored point on or after `from`. */
  points: DataSeriesPoint[]
  provenance: Provenance
  empty: DataEmpty | null
}

// ---------------------------------------------------------------------------
// GET /releases, /releases/wasde/latest, /releases/psd/:commodity
// ---------------------------------------------------------------------------

/** GET /releases: the rows of one series key (readReleases under the filters), or a source's series keys. */
export interface ReleasesResponse {
  /** The series read; null when the source's keys are listed instead. */
  seriesKey: string | null
  /** The source of the series (its key prefix) or the source listed. */
  source: ReleaseSource | null
  /** Ascending by effective date; [] in the key listing. */
  rows: ReleaseRow[]
  /** The source's series keys, sorted; [] when one series is read. */
  seriesKeys: string[]
  provenance: Provenance
  empty: DataEmpty | null
}

/** Where one report stands at an instant (calendar.ts ReleaseState, structurally). */
export interface DataReleaseState {
  /** The latest row at or before the instant (a tentative row included; its own field says so). */
  last: CalendarRow | null
  /** The first row strictly after it. */
  next: CalendarRow | null
  /** Whole minutes to `next`, rounded up; null without a next row. */
  minutesToNext: number | null
  /** True only when `next` is verified and starts within 24 hours. */
  inBlackout: boolean
}

/** The reports the calendar tracks (calendar.ts TRACKED_RELEASES). */
export const DATA_TRACKED_RELEASES = ['wasde', 'cot', 'enso'] as const
export type DataTrackedRelease = (typeof DATA_TRACKED_RELEASES)[number]

/** A WASDE vintage (wasde.ts latestWasdeVintage): the WASDE number, its release date and instant. */
export interface WasdeVintageRef {
  number: string
  releaseDate: string
  pubTimestamp: string
}

/** The marketing years a WASDE table view shows (the three the report carries). */
export const WASDE_LATEST_YEARS = 3

export interface WasdeColumn {
  /** The marketing year as published ('2026/27'). */
  marketYear: string
  /** Its start (the effective date the store keys it on). */
  effectiveDate: string
  /** 'Est.' / 'Proj.' as published; null for a year the report gives without one. */
  flag: string | null
}

export interface WasdeCell {
  /** The latest vintage's value; null when it gives none for this year. */
  value: number | null
  /** The prior vintage's value for the same marketing year; null when it gives none. */
  prior: number | null
  /** value − prior when both exist. */
  change: number | null
}

export interface WasdeRowView {
  /** The canonical attribute ('Ending Stocks', 'StocksToUse'). */
  attribute: string
  unit: string | null
  /** The series key the row reads ('WASDE:Corn:United States:Ending Stocks'). */
  key: string
  /** True for the derived stocks-to-use ratio. */
  ratio: boolean
  /** One cell per column, in column order. */
  cells: WasdeCell[]
}

export interface WasdeTableView {
  commodity: string
  region: string
  /** The report's table title. */
  title: string
  columns: WasdeColumn[]
  rows: WasdeRowView[]
}

/** GET /releases/wasde/latest?asOf=: the latest vintage visible at the as-of against the one before it, per selected table. */
export interface WasdeLatestResponse {
  /** The cut applied, 'YYYY-MM-DDTHH:MM:SSZ' (a bare date is the START of that day); null for the latest stored. */
  asOf: string | null
  vintage: WasdeVintageRef | null
  prior: WasdeVintageRef | null
  /** The U.S. and world tables of the selection that the vintage carries, in selection order. */
  tables: WasdeTableView[]
  /** The WASDE release state at the as-of (now when none). */
  release: DataReleaseState
  next: CalendarRow | null
  provenance: Provenance
  empty: DataEmpty | null
}

/** PSD country codes the refresh keeps (psd.ts PSD_COUNTRIES): the Philippines and the United States. */
export const PSD_COUNTRY_CODES = ['RP', 'US'] as const
export type PsdCountryCode = (typeof PSD_COUNTRY_CODES)[number]

/** GET /releases/psd/:commodity: the country (RP by default) and the as-of cut (asOf or availableAt). */
export const psdQuerySchema = asOfQuerySchema.extend({ country: z.enum(PSD_COUNTRY_CODES).optional() })

/** The market years a PSD balance view shows (the latest ones). */
export const PSD_BALANCE_YEARS = 6

/** The attributes whose revision history the PSD view serves, as the bulk file spells them (those present are served). */
export const PSD_REVISION_ATTRIBUTES = ['Production', 'Imports', 'Domestic Consumption', 'Feed Dom. Consumption', 'Ending Stocks'] as const

export interface PsdBalanceCellView {
  value: number
  unit: string | null
  vintage: string
  pubTimestamp: string
}

export interface PsdBalanceYearView {
  marketYear: number
  marketYearLabel: string
  /** Attribute_Description (verbatim) → the latest vintage visible. */
  attributes: Record<string, PsdBalanceCellView>
}

export interface PsdRevisionView {
  vintage: string
  pubTimestamp: string
  value: number
}

/** GET /releases/psd/:commodity?country=&asOf=: the balance per market year and the revisions of the latest one. */
export interface PsdBalanceResponse {
  commodity: string
  /** The PSD commodity code ('0440000'). */
  code: string
  country: PsdCountryCode
  /** The cut applied, 'YYYY-MM-DDTHH:MM:SSZ'; null for the latest stored. */
  asOf: string | null
  /** The last PSD_BALANCE_YEARS market years, ascending. */
  years: PsdBalanceYearView[]
  /** Every vintage published at or before the cut of the latest market year shown, per attribute present. */
  revisions: { marketYear: number | null; attributes: Record<string, PsdRevisionView[]> }
  provenance: Provenance
  empty: DataEmpty | null
}

// ---------------------------------------------------------------------------
// GET / PUT / DELETE /calendar
// ---------------------------------------------------------------------------

/** GET /calendar: the rows of a window (default 7 days back to 60 ahead of now), the next row and the tracked states (calendar.ts CalendarView). */
export interface DataCalendarResponse {
  /** 'YYYY-MM-DDTHH:MM:SSZ'. */
  now: string
  /** The window applied; null on a side left open. */
  from: string | null
  to: string | null
  rows: CalendarRow[]
  /** The first row after now within the source / report filter, whatever the window. */
  next: CalendarRow | null
  states: Record<DataTrackedRelease, DataReleaseState>
  provenance: Provenance
  empty: DataEmpty | null
}

/** DELETE /calendar (admin PIN): one publisher, optionally one report and a release range; tentativeOnly defaults to true. */
export const calendarDeleteQuerySchema = z.object({
  source: z.string().min(1).max(40),
  report: z.string().min(1).max(80).optional(),
  from: availableAtSchema.optional(),
  to: availableAtSchema.optional(),
  tentativeOnly: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
})

/** PUT /calendar: the rows as stored after the write. */
export interface CalendarWriteResult {
  written: number
  rows: CalendarRow[]
}

/** DELETE /calendar: the rows deleted and the filter applied. */
export interface CalendarDeleteResult {
  deleted: number
  source: string
  report: string | null
  from: string | null
  to: string | null
  tentativeOnly: boolean
}

// ---------------------------------------------------------------------------
// GET /status
// ---------------------------------------------------------------------------

/** What one refresh source has put in the store; a part is null when the source writes nothing of that kind. */
export interface DataSourceStored {
  /** Series sources: points summed over the source's catalog ids, the earliest and the latest date, and each id. */
  series: { rows: number; from: string | null; to: string | null; ids: DataSeriesStatus[] } | null
  /** WASDE, PSD and NASS: release rows (every vintage) and the most recently published vintage. */
  releases: { rows: number; latestVintage: { vintage: string; pubTimestamp: string } | null } | null
  /** GAIN and SRA: documents stored and the latest publication date among them. */
  documents: { count: number; latestPublishedAt: string | null } | null
}

export interface DataSourceStatus {
  id: DataSourceId
  label: string
  cadenceHours: number
  /** False for the derived source (no request; it runs offline too). */
  network: boolean
  /** The last-run record (the last attempt; a gated or offline skip leaves it as it stands); null before the source ever ran. */
  lastRun: DataLastRun | null
  /** Hours since the last ok run (one decimal); null before any. */
  ageHours: number | null
  /** No ok run yet, or the last one is older than twice the cadence. */
  stale: boolean
  stored: DataSourceStored
  /** WASDE: the next scheduled release; null for every other source. */
  nextRelease: CalendarRow | null
  /** The terms that come with the source's data (NASS, GAIN); null otherwise. */
  notice: string | null
}

/** The refresh job as the registry sees it. */
export interface DataJobView {
  name: string
  state: JobState
  startedAt: string | null
  finishedAt: string | null
  message: string | null
  progress: number | null
}

/** GET /status: every refresh source with its last run, age, store and notice, and the job. */
export interface DataStatusResponse {
  /** 'YYYY-MM-DDTHH:MM:SSZ'. */
  now: string
  sources: DataSourceStatus[]
  job: DataJobView | null
  provenance: Provenance
  empty: DataEmpty | null
}

// ---------------------------------------------------------------------------
// GET /documents, GET /documents/:docKey
// ---------------------------------------------------------------------------

/** GET /documents?source=: the stored documents without their text, newest published first. */
export interface DocumentsResponse {
  source: DocumentSource | null
  rows: ProcDocumentSummary[]
  provenance: Provenance
  empty: DataEmpty | null
}

/** GET /documents/:docKey: one stored document with its text (a key not stored is a 404). */
export interface DocumentResponse {
  document: ProcDocument
  /** The terms of a GAIN report (cite the number and the URL); null for an SRA bulletin. */
  notice: string | null
  provenance: Provenance
  empty: DataEmpty | null
}

// ---------------------------------------------------------------------------
// POST /refresh
// ---------------------------------------------------------------------------

/**
 * The body of POST /refresh and the params of the procurement.data.refresh job: the sources to run
 * (all when omitted; they run in DATA_SOURCE_IDS order), `force` (ignore the cadence), `backfill`
 * (WASDE: the whole history instead of the last two months) and `since` (YYYY-MM-DD, not after
 * today's UTC date: where the series adapters that take a start begin, and the WASDE backfill's
 * first month). Unknown keys are refused.
 */
export const refreshBodySchema = z
  .object({
    only: z.array(z.enum(DATA_SOURCE_IDS)).min(1).max(DATA_SOURCE_IDS.length).optional(),
    force: z.boolean().optional(),
    backfill: z.boolean().optional(),
    since: isoDateSchema
      .superRefine((d, ctx) => {
        // Read at parse time: a future start would end ok with nothing read and gate the source as fresh.
        const today = new Date().toISOString().slice(0, 10)
        if (isCalendarDate(d) && d > today) ctx.addIssue({ code: 'custom', message: `since must not be after today (${today} UTC)` })
      })
      .optional(),
  })
  .strict()
export type RefreshBody = z.infer<typeof refreshBodySchema>

/** POST /refresh → 202: the job started. */
export interface RefreshAccepted {
  job: string
  state: JobState
  startedAt: string | null
}
