// Vintage-preserving external releases (WASDE, PSD, NASS), the release calendar and the fetched
// documents (GAIN, SRA) of the Commodity Procurement module: the contract between the data layer
// (server/procurement/data/*, migration 085) and its router and pages. PURE: types, constants,
// the timestamp normaliser the leakage contract rests on, and the zod schemas of the data
// router's query params and of the admin calendar PUT body.
//
// The leakage contract. A release row is (series_key, effective_date, vintage) → value plus the
// instant it became public (pub_timestamp). readReleases(key, { availableAt }) answers "what did
// the world know at availableAt": per effective_date the latest vintage whose pub_timestamp ≤
// availableAt. Both sides of that comparison go through releaseInstant(), which yields the one
// stored shape 'YYYY-MM-DDTHH:MM:SSZ', so the string comparison in SQL IS an instant comparison.
// A bare date given as availableAt means the START of that UTC day (a release published later
// that day is not yet visible) — the conservative reading; pass an instant to include it. A
// fractional second rounds towards the conservative side of the comparison: UP for a stamp or a
// lower bound, DOWN for an availableAt / asOf / `to` cut (nothing is visible before its stamp).
// Every instant must name a day that exists: Date.parse() rolls '2026-02-30' to March 2nd, so the
// calendar date is checked before the parse and an impossible date is refused, never invented.
import { z } from 'zod'
import { isCalendarDate, isoDateSchema } from '../procurement.js'

export const RELEASE_SOURCES = ['wasde', 'psd', 'nass'] as const
export type ReleaseSource = (typeof RELEASE_SOURCES)[number]
/** The series-key prefix each source writes under: the key's namespace (see ReleaseRow.seriesKey). */
export const RELEASE_KEY_PREFIX: Record<ReleaseSource, string> = { wasde: 'WASDE:', psd: 'PSD:', nass: 'NASS:' }

export const DOCUMENT_SOURCES = ['gain', 'sra'] as const
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number]

/** One value of one series as published in one vintage (proc_releases). */
export interface ReleaseRow {
  source: ReleaseSource
  /** The report the row came from ('WASDE', 'PSD grains', 'NASS Quick Stats', …). */
  report: string
  /**
   * 'WASDE:<Commodity>:<Region>:<Attribute>', 'PSD:<commodityCode>:<countryCode>:<Attribute>', 'NASS:<KEY>'.
   * The prefix IS the namespace: readReleases() filters by series_key alone (not by source), so
   * upsertReleases() refuses a key whose prefix does not match its source (RELEASE_KEY_PREFIX).
   */
  seriesKey: string
  /** The date the value is about (ISO date): the WASDE marketing-year start (meta.marketYear carries the label), the PSD market-year start, the NASS period start. */
  effectiveDate: string
  /** The instant the value became public, 'YYYY-MM-DDTHH:MM:SSZ' after normalisation (never a bare date). */
  pubTimestamp: string
  /** The publication the value belongs to: the WASDE number, 'YYYY-MM' for PSD, the NASS load date. */
  vintage: string
  value: number
  unit: string | null
  /** Free JSON (market year, projection flag, …); stored as text, never interpreted by the repo. */
  meta: Record<string, unknown>
}

/** A scheduled publication (proc_release_calendar): data, tag-free, present on every database. */
export interface CalendarRow {
  /** The publisher: 'usda', 'cftc', 'noaa', 'worldbank', 'fao', … (free text; the seeded values are the convention). */
  source: string
  /** The report: 'WASDE', 'Crop Production', 'COT', 'ENSO diagnostic discussion', 'Pink Sheet', 'FAO Food Price Index'. */
  report: string
  /** UTC instant, 'YYYY-MM-DDTHH:MM:SSZ'. */
  releaseAt: string
  label: string
  /** True for a placeholder derived from the publisher's pattern, not a date the publisher has confirmed. */
  tentative: boolean
  note: string | null
}

/** A fetched document (proc_documents) with its extracted text. */
export interface ProcDocument {
  source: DocumentSource
  /** Stable key: 'gain:<reportKey>', 'sra:<token>'. */
  docKey: string
  title: string
  url: string
  /** ISO date or instant the publisher gives; null when it gives none. */
  publishedAt: string | null
  /** Lower-case hex SHA-256 of the fetched bytes: an unchanged document is a no-op on re-fetch. */
  sha256: string
  pages: number | null
  text: string
  excerpt: string
  /** 'YYYY-MM-DDTHH:MM:SSZ'. */
  fetchedAt: string
}

/** A document without its text (list views). */
export type ProcDocumentSummary = Omit<ProcDocument, 'text'>

// ---------------------------------------------------------------------------
// Instants
// ---------------------------------------------------------------------------

/** The one stored shape of every stamp: 'YYYY-MM-DDTHH:MM:SSZ'. */
export const RELEASE_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
/** Accepted input shapes: an ISO instant with an explicit zone ('Z' or ±HH:MM), seconds and fraction optional. */
const INSTANT_INPUT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

/**
 * True for an ISO instant with an explicit zone on a day that exists (a bare date is NOT one — see
 * releaseInstant). The calendar date is checked on its own because Date.parse() silently rolls an
 * impossible day forward ('2026-02-30T17:00:00Z' → March 2nd); the time part is left to the parser,
 * which refuses minute 60, hour 25 and offsets beyond ±23:59 but accepts the ISO end-of-day
 * 'T24:00:00Z' (normalised to the next day's 00:00:00Z).
 */
export function isInstantInput(x: unknown): x is string {
  return typeof x === 'string' && INSTANT_INPUT_RE.test(x) && isCalendarDate(x.slice(0, 10)) && Number.isFinite(Date.parse(x))
}

/** True for a value releaseInstant() accepts: a calendar date or an instant with a zone. */
export function isAvailableAtInput(x: unknown): x is string {
  return typeof x === 'string' && (isCalendarDate(x) || isInstantInput(x))
}

/**
 * What a stamp is for, which decides how a bare date and a fractional second are read:
 * - 'start' (the default): a stamp or a lower bound (`from`). A bare date is the START of that UTC
 *   day; a fraction rounds UP (a stamp is never earlier than the true instant; a lower bound
 *   rounded up admits nothing the true bound excluded).
 * - 'asOf': an availableAt / asOf cut. A bare date is still the START of that UTC day (the
 *   conservative reading: a release published later that day is not yet visible) but a fraction
 *   rounds DOWN, so a release stamped 17:00:00Z is not visible at 16:59:59.5Z.
 * - 'end': an inclusive range end (`to`). A bare date is the LAST SECOND of that UTC day; a
 *   fraction rounds DOWN.
 */
export type InstantEdge = 'start' | 'asOf' | 'end'

/**
 * Normalise a stamp to 'YYYY-MM-DDTHH:MM:SSZ'. An instant with an offset is converted to UTC; a
 * bare calendar date and a fractional second are read per `edge` (see InstantEdge). Anything else
 * — a zone-less time, '2026-13-01', '2026-02-30T17:00:00Z' (a day that does not exist), a number —
 * throws a RangeError, so a caller never stores a stamp it did not understand. The ISO end-of-day
 * 'T24:00:00Z' is accepted and normalised to the next day's 00:00:00Z.
 */
export function releaseInstant(x: string, edge: InstantEdge = 'start'): string {
  if (typeof x !== 'string') throw new RangeError(`releaseInstant: expected a string, got ${typeof x}`)
  if (isCalendarDate(x)) return `${x}T${edge === 'end' ? '23:59:59' : '00:00:00'}Z`
  if (!INSTANT_INPUT_RE.test(x)) throw new RangeError(`releaseInstant: '${x}' is neither an ISO date nor an ISO instant with a zone (YYYY-MM-DDTHH:MM:SSZ)`)
  if (!isCalendarDate(x.slice(0, 10))) throw new RangeError(`releaseInstant: '${x}' names a day that does not exist`)
  const ms = Date.parse(x)
  if (!Number.isFinite(ms)) throw new RangeError(`releaseInstant: '${x}' is not a valid instant`)
  const whole = (edge === 'start' ? Math.ceil(ms / 1000) : Math.floor(ms / 1000)) * 1000
  return `${new Date(whole).toISOString().slice(0, 19)}Z`
}

// ---------------------------------------------------------------------------
// Zod schemas: the data router's query params and the admin calendar PUT body.
// Express hands query values over as strings; every field here is a string the repo normalises.
// ---------------------------------------------------------------------------

export const releaseSourceSchema = z.enum(RELEASE_SOURCES)
export const documentSourceSchema = z.enum(DOCUMENT_SOURCES)

/** An ISO instant with a zone, as the calendar PUT requires (no bare dates: a release has an hour). */
export const instantSchema = z.string().refine(isInstantInput, { message: 'expected an ISO instant with a zone, e.g. 2026-11-10T17:00:00Z' })
/** A calendar date or an instant; a bare date means the start of that UTC day and a fraction rounds down (releaseInstant 'asOf'). */
export const availableAtSchema = z.string().refine(isAvailableAtInput, { message: 'expected an ISO date (YYYY-MM-DD) or an ISO instant with a zone (YYYY-MM-DDTHH:MM:SSZ)' })

/** GET /releases: one series key, optionally one vintage or an availableAt cut, and an effective-date range. */
export const releasesQuerySchema = z.object({
  source: releaseSourceSchema.optional(),
  seriesKey: z.string().min(1).max(200).optional(),
  availableAt: availableAtSchema.optional(),
  vintage: z.string().min(1).max(40).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
})
export type ReleasesQuery = z.infer<typeof releasesQuerySchema>

/** GET /series/:id. */
export const seriesQuerySchema = z.object({ from: isoDateSchema.optional() })

/** GET /releases/wasde/latest, /releases/psd/:commodity: the as-of cut (date or instant). */
export const asOfQuerySchema = z.object({ asOf: availableAtSchema.optional(), availableAt: availableAtSchema.optional() })

/** GET /calendar: a release_at range (a bare `to` date is inclusive of that day) and the publisher / report. */
export const calendarQuerySchema = z.object({
  from: availableAtSchema.optional(),
  to: availableAtSchema.optional(),
  source: z.string().min(1).max(40).optional(),
  report: z.string().min(1).max(80).optional(),
})

/** GET /documents. */
export const documentsQuerySchema = z.object({ source: documentSourceSchema.optional() })

/** One editable calendar row (PUT /calendar body item). */
export const calendarRowSchema = z.object({
  source: z.string().min(1).max(40),
  report: z.string().min(1).max(80),
  releaseAt: instantSchema,
  label: z.string().min(1).max(120),
  tentative: z.boolean().default(false),
  note: z.string().max(500).nullable().default(null),
})
export const calendarPutSchema = z.object({ rows: z.array(calendarRowSchema).min(1).max(1000) })
export type CalendarPut = z.infer<typeof calendarPutSchema>
