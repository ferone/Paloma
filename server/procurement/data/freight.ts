// USDA agtransport (Socrata SODA) ingestion for the freight and bunker series of the procurement
// catalog (Stage 7): kuwq-7w23 (monthly Gulf/PNW → Japan grain freight, USD/t), 8uye-ieij (weekly
// Gulf/Pacific vessel and barge rate indices) and 4v3x-mj86 (daily VLSFO/MGO bunker). INGESTION
// ONLY: the Manila freight model lives on proc_freight_routes (Stage 5 landedCost.ts), never here.
// Decisions a reader must know (field names verified against the datasets' metadata 2026-11-11):
// - One fetch per DATASET, every series of that dataset parsed from the same rows; pages of
//   SOCRATA_PAGE rows with $offset until a short page; no app token (low volume, usda.gov spacing).
// - Every Socrata value is a numeric STRING ('27.67') and every date a calendar_date stamp
//   ('1996-01-01T00:00:00.000'); a monthly series keys its points on the first of the month.
// - A column can be sparse (the VLSFO grade only exists from the IMO 2020 rows on): a row without
//   the field, or with an empty / non-numeric cell, is a missing observation and is skipped. A field
//   absent from EVERY row, or present with no numeric value at all, is a wrong field name and
//   THROWS — a parser that cannot trust its input never returns an empty series as if it were data;
//   so does an unreadable date and two different values for one date.
// - `since` becomes a $where lower bound on the date field — floored to the first of its month
//   for a monthly dataset, whose rows are stamped on the 1st, so the month the operator named is
//   included; `force` is meaningless (the pull is the whole dataset by default — they are small)
//   and ignored. Per-dataset / per-series failures are isolated the way the macro refresh does it;
//   OfflineError is rethrown at once.
// - The SoQL query is spelled the way the SODA docs' curl --data-urlencode examples send it: the
//   parameter names literal ($order, $limit, $offset, $where) and the values percent-encoded with a
//   space as %20 — never the form-encoding '+' that URLSearchParams emits, which the build-time
//   probe ($limit=1 only) never put on the wire.
import type { JobContext } from '../../jobs/registry.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { PROC_SERIES, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import { parseNumber, toIsoDate } from './csv.js'
import type { RefreshOpts } from './fredSeries.js'
import { isOfflineError, jsonOf, procFetch } from './http.js'
import { upsertSeries } from './repo.js'

export const SOCRATA_BASE = 'https://agtransport.usda.gov/resource/'
/** Rows per page ($limit); Socrata caps a page at 50,000. */
export const SOCRATA_PAGE = 5000
/** Pages before fetchSocrata gives up (100,000 rows: none of the catalog datasets comes near). */
export const SOCRATA_MAX_PAGES = 20

export type SocrataDateKind = 'yearmonth' | 'date'

export interface SocrataFetchOpts {
  /** Field to order by (descending). */
  orderBy: string
  /** Rows per page; default SOCRATA_PAGE. */
  limit?: number
  /** SoQL $where clause, e.g. "yearmonth >= '2026-01-01T00:00:00'". */
  where?: string
  fetchImpl?: typeof fetch
  maxPages?: number
}

type SocrataSpec = ProcSeriesSpec & { fetch: { kind: 'socrata'; dataset: string; orderBy: string; valueField: string; dateField: string } }

/** The catalog entries this adapter serves, in catalog order. PURE. */
export function socrataProcSpecs(): SocrataSpec[] {
  return PROC_SERIES.filter((s): s is SocrataSpec => s.fetch.kind === 'socrata')
}

/** How a series keys its dates: a monthly series on the first of the month, the others on the day as given. PURE. */
export function socrataDateKind(spec: Pick<ProcSeriesSpec, 'frequency'>): SocrataDateKind {
  return spec.frequency === 'monthly' ? 'yearmonth' : 'date'
}

/** The SODA URL of one page: literal $-parameter names, percent-encoded values (a space is %20, never '+'). PURE. */
export function socrataUrl(dataset: string, q: { orderBy: string; limit: number; offset?: number; where?: string }): string {
  const params = [`$order=${encodeURIComponent(`${q.orderBy} DESC`)}`, `$limit=${q.limit}`]
  if (q.offset) params.push(`$offset=${q.offset}`)
  if (q.where) params.push(`$where=${encodeURIComponent(q.where)}`)
  return `${SOCRATA_BASE}${dataset}.json?${params.join('&')}`
}

/** The SoQL lower bound for a calendar_date field from a calendar date. PURE. */
export function socrataSince(dateField: string, since: string): string {
  if (!isCalendarDate(since)) throw new Error(`agtransport: since must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(since)}`)
  return `${dateField} >= '${since}T00:00:00'`
}

/**
 * Every row of a dataset (ordered by `orderBy` descending), paged with $offset until a page comes
 * back short. Throws when a page is not a JSON array; OfflineError / HttpError pass through.
 */
export async function fetchSocrata(dataset: string, opts: SocrataFetchOpts): Promise<Record<string, unknown>[]> {
  const limit = opts.limit ?? SOCRATA_PAGE
  const maxPages = opts.maxPages ?? SOCRATA_MAX_PAGES
  const all: Record<string, unknown>[] = []
  for (let page = 0, offset = 0; ; page++, offset += limit) {
    if (page >= maxPages) throw new Error(`Socrata ${dataset}: more than ${maxPages} pages of ${limit} rows — refusing to page on`)
    const res = await procFetch(socrataUrl(dataset, { orderBy: opts.orderBy, limit, offset, where: opts.where }), { expect: 'json', fetchImpl: opts.fetchImpl })
    const rows = jsonOf(res)
    if (!Array.isArray(rows)) throw new Error(`Socrata ${dataset}: expected a JSON array of rows, got ${rows === null ? 'null' : typeof rows}`)
    for (const r of rows) {
      if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new Error(`Socrata ${dataset}: a row is not an object`)
      all.push(r as Record<string, unknown>)
    }
    if (rows.length < limit) return all
  }
}

function cellNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string') return parseNumber(raw)
  return null
}

/**
 * Dated points of one field of a Socrata row set: the date field (a calendar_date stamp) read to
 * the day, the first of the month for the 'yearmonth' kind; rows lacking the value field or
 * holding an empty / non-numeric cell are missing observations and skipped. Throws when the value
 * field is absent from every row or holds no number at all (a wrong field name), when a date
 * cannot be read, or when two rows give one date different values. Ascending. PURE.
 */
export function parseSocrataSeries(rows: Record<string, unknown>[], dateField: string, valueField: string, dateKind: SocrataDateKind): SeriesPoint[] {
  const byDate = new Map<string, number>()
  let fieldSeen = false
  for (const [i, row] of rows.entries()) {
    const rawDate = row[dateField]
    if (typeof rawDate !== 'string') throw new Error(`Socrata row ${i}: date field ${JSON.stringify(dateField)} is missing (fields: ${Object.keys(row).join(', ')})`)
    const iso = toIsoDate(rawDate)
    if (iso === null || !isCalendarDate(iso)) throw new Error(`Socrata row ${i}: cannot read the date ${JSON.stringify(rawDate)} in ${JSON.stringify(dateField)}`)
    const date = dateKind === 'yearmonth' ? `${iso.slice(0, 7)}-01` : iso
    if (!(valueField in row)) continue
    fieldSeen = true
    const value = cellNumber(row[valueField])
    if (value === null) continue
    const prev = byDate.get(date)
    if (prev !== undefined && prev !== value) throw new Error(`Socrata: two different values for ${date} in ${JSON.stringify(valueField)} (${prev} vs ${value})`)
    byDate.set(date, value)
  }
  if (rows.length > 0 && !fieldSeen) throw new Error(`Socrata: field ${JSON.stringify(valueField)} is absent from every row (fields: ${Object.keys(rows[0]).join(', ')})`)
  if (rows.length > 0 && byDate.size === 0) throw new Error(`Socrata: field ${JSON.stringify(valueField)} holds no numeric value in ${rows.length} rows`)
  return [...byDate.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * Refresh every socrata-kind catalog series: one paged fetch per dataset (kuwq-7w23, 8uye-ieij,
 * 4v3x-mj86), then parseSocrataSeries per series → upsertSeries(id, points, 'agtransport').
 * `since` bounds the rows ($where on the date field; floored to the first of its month for a
 * monthly dataset); `force` is ignored (whole datasets by default). Returns one line with the
 * series written, the point counts and date ranges, failed datasets / series as 'error: …';
 * throws when nothing succeeded, OfflineError at once.
 */
export async function refreshFreight(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  const since = opts.since
  if (since != null && !isCalendarDate(since)) throw new Error(`agtransport: since must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(since)}`)
  const specs = socrataProcSpecs()
  const groups = new Map<string, SocrataSpec[]>()
  for (const s of specs) groups.set(s.fetch.dataset, [...(groups.get(s.fetch.dataset) ?? []), s])
  const results: string[] = []
  const errors: string[] = []
  let points = 0
  let i = 0
  for (const [dataset, group] of groups) {
    ctx.progress(i++ / groups.size, `agtransport ${dataset}`)
    const { dateField, orderBy } = group[0].fetch
    const mixed = group.find((s) => s.fetch.dateField !== dateField || s.fetch.orderBy !== orderBy)
    if (mixed) {
      errors.push(`${dataset}: catalog entries disagree on the date field (${group[0].id} vs ${mixed.id})`)
      continue
    }
    // A monthly dataset stamps its rows on the 1st: a mid-month `since` would skip the month asked for.
    const monthly = group.some((s) => socrataDateKind(s) === 'yearmonth')
    const where = since == null ? undefined : socrataSince(dateField, monthly ? `${since.slice(0, 7)}-01` : since)
    let rows: Record<string, unknown>[]
    try {
      rows = await fetchSocrata(dataset, { orderBy, where, fetchImpl: opts.fetchImpl })
    } catch (err) {
      if (isOfflineError(err)) throw err
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${dataset}: ${msg}`)
      ctx.log(`agtransport: ${dataset} failed — ${msg}`)
      continue
    }
    for (const s of group) {
      try {
        const pts = parseSocrataSeries(rows, dateField, s.fetch.valueField, socrataDateKind(s))
        const n = upsertSeries(s.id, pts, 'agtransport')
        points += n
        results.push(n > 0 ? `${s.id} ${n} pts ${pts[0].date}→${pts[pts.length - 1].date}` : `${s.id} 0 pts (no rows${opts.since ? ` since ${opts.since}` : ''})`)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        errors.push(`${s.id}: ${msg}`)
        ctx.log(`agtransport: ${s.id} failed — ${msg}`)
      }
    }
  }
  if (results.length === 0 && errors.length > 0) throw new Error(`agtransport: every series failed — ${errors.join(' · ')}`)
  return [`agtransport: ${results.length}/${specs.length} series · ${points} points`, ...results, ...errors.map((e) => `error: ${e}`)].join(' · ')
}
