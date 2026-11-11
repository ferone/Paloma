// USD/PHP INGESTION for the procurement catalog (Stage 7): the BSP "Daily Peso per US Dollar Rate"
// page (day99_data.aspx, the booking rate SMC treasury uses) → USDPHP_BSP, and the ECB reference
// cross from the Frankfurter API → USDPHP_ECB. Ingestion only: the ONE resolver that chooses
// between them (BSP → Yahoo PHP=X → ECB → the dated snapshot) is server/procurement/fx.ts (Stage 5);
// nothing here answers "what is the rate on a date". Decisions a reader must know:
// - BSP publishes no download or API, only an HTML table: the header row names the months of the
//   trailing 13-month window ('Nov-25' … 'Nov-26') and the rows are the days 1..31, '-' or blank
//   where there was no fixing. parseBspDay99 tokenises <tr>/<td|th> with regexes (no DOM library),
//   reads the first table whose header row holds ≥ 2 month labels, and REFUSES the page (throws, so
//   the job records the error and nothing is written) when no such header exists, a cell under a
//   month is neither a rate nor a blank marker, a rate sits on an impossible day (Feb 30th: the
//   table was misread), one date gets two rates, or fewer than BSP_MIN_CELLS rates come out — a
//   13-month table holds ~270, so 20 is a layout-change alarm, not a tolerance. The live layout is
//   UNVERIFIED (research 13 §8 describes it; no sample was fetched): the first live pull may throw.
// - Frankfurter (https://api.frankfurter.dev/v1/{from}..{to}?base=USD&symbols=PHP) answers
//   { rates: { 'YYYY-MM-DD': { PHP } } }; the parser is PURE over that JSON whatever query spelling
//   produced it, and throws on any other shape. History starts 1999-01-04 (ECB reference rates);
//   it is pulled in ≤ 365-day chunks from the day after the latest stored point (`since` names the
//   start instead; `force` restarts from 1999-01-04), each chunk written as it arrives — every
//   point is a true observation, so an interrupted backfill leaves a correct, shorter history.
// - Every point is written with its catalog source ('bsp' / 'frankfurter'), the label the resolver
//   carries onto every surface; nothing is interpolated across a missing day.
import type { JobContext } from '../../jobs/registry.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { parseNumber } from './csv.js'
import type { RefreshOpts } from './fredSeries.js'
import { jsonOf, procFetch, textOf } from './http.js'
import { latestSeriesDate, upsertSeries } from './repo.js'

// ---------------------------------------------------------------------------
// BSP day99
// ---------------------------------------------------------------------------

export const BSP_DAY99_URL = 'https://www.bsp.gov.ph/statistics/external/day99_data.aspx'
/** Fewer parsed rate cells than this means the layout changed (a 13-month table holds ~270). */
export const BSP_MIN_CELLS = 20
export const BSP_SERIES_ID = 'USDPHP_BSP'

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}
const pad2 = (n: number): string => String(n).padStart(2, '0')
/** A cell that means "no fixing that day": empty, a dash, dots, n/a, an asterisk. */
const BLANK_CELL = /^(-|–|—|\.{1,3}|n\/?a|\*)?$/i

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

/**
 * The tables of an HTML document as rows of cell texts (<td> and <th>, tags stripped, entities
 * decoded, whitespace collapsed); tables without rows are dropped. Nested tables are not
 * modelled: an inner table ends the outer one's match. PURE.
 */
export function htmlTables(html: string): string[][][] {
  const tables: string[][][] = []
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows: string[][] = []
    for (const tr of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells: string[] = []
      for (const td of tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)) cells.push(decodeEntities(td[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim())
      if (cells.length) rows.push(cells)
    }
    if (rows.length) tables.push(rows)
  }
  return tables
}

/** A BSP month header ('Nov-25', 'Nov 2025', 'November 2025', '2025-11') → 'YYYY-MM'; null for any other cell. PURE. */
export function bspMonthLabel(cell: string): string | null {
  const s = cell.trim()
  const named = s.match(/^([A-Za-z]{3,9})\.?[\s\-/']*(\d{4}|\d{2})$/)
  if (named) {
    const m = MONTHS[named[1].toLowerCase()]
    if (m === undefined) return null
    const y = named[2].length === 2 ? 2000 + Number(named[2]) : Number(named[2])
    return `${y}-${pad2(m)}`
  }
  const iso = s.match(/^(\d{4})-(\d{2})$/)
  return iso && Number(iso[2]) >= 1 && Number(iso[2]) <= 12 ? `${iso[1]}-${iso[2]}` : null
}

const DAY_CELL = /^\d{1,2}$/
const isDayCell = (cell: string | undefined): boolean => cell !== undefined && DAY_CELL.test(cell) && Number(cell) >= 1 && Number(cell) <= 31

/**
 * The column of the day numbers: the non-month header cell labelled 'Date' or 'Day' when the page
 * names it, else the non-month column whose body cells hold day numbers (1..31) most often (the
 * first on a tie); −1 when no non-month column holds any. The live page is an Excel export whose
 * rows open with an empty spacer cell — the header reads ['', 'Date', '', 'Nov-25', …] — so the
 * first non-month cell is NOT the day column (observed 2026-11-11: that reading parsed 0 rates).
 */
function bspDayColumn(header: (string | null)[], labels: string[], body: string[][]): number {
  const candidates = header.flatMap((l, c) => (l === null ? [c] : []))
  const named = candidates.find((c) => /^(date|day)$/i.test((labels[c] ?? '').trim()))
  if (named !== undefined) return named
  let best = -1
  let bestCount = 0
  for (const c of candidates) {
    const count = body.reduce((n, row) => n + (isDayCell(row[c]) ? 1 : 0), 0)
    if (count > bestCount) {
      best = c
      bestCount = count
    }
  }
  return best
}

/**
 * The daily rates of the BSP day99 page, ascending by date: the first table whose header row holds
 * ≥ 2 month labels, its rows whose day cell is 1..31, one point per (month, day) cell that holds a
 * positive number; '-' / blank cells are skipped; footer rows ('Average') are not day rows. Throws
 * when no header is found, a cell is neither a rate nor a blank marker, a rate sits on an
 * impossible day, a date gets two rates, or fewer than BSP_MIN_CELLS rates parse. PURE.
 */
export function parseBspDay99(html: string): SeriesPoint[] {
  let header: (string | null)[] | null = null
  let headerLabels: string[] = []
  let body: string[][] = []
  for (const rows of htmlTables(html)) {
    const at = rows.findIndex((r) => r.filter((c) => bspMonthLabel(c) !== null).length >= 2)
    if (at >= 0) {
      headerLabels = rows[at]
      header = headerLabels.map(bspMonthLabel)
      body = rows.slice(at + 1)
      break
    }
  }
  if (!header) throw new Error('BSP day99: no table with a month-label header row (Mon-YY) found — the page layout changed')
  const dayCol = bspDayColumn(header, headerLabels, body)
  if (dayCol < 0) throw new Error('BSP day99: the header row has no day column beside the months — the page layout changed')
  const byDate = new Map<string, number>()
  for (const row of body) {
    const dayCell = row[dayCol]
    if (dayCell === undefined || !/^\d{1,2}$/.test(dayCell)) continue
    const day = Number(dayCell)
    if (day < 1 || day > 31) continue
    for (const [c, ym] of header.entries()) {
      if (ym === null) continue
      const cell = row[c] ?? ''
      if (BLANK_CELL.test(cell)) continue
      const value = parseNumber(cell)
      if (value === null) throw new Error(`BSP day99: unexpected cell ${JSON.stringify(cell)} under ${ym} day ${day} — neither a rate nor a blank marker`)
      if (!(value > 0)) throw new Error(`BSP day99: non-positive rate ${value} under ${ym} day ${day}`)
      const date = `${ym}-${pad2(day)}`
      if (!isCalendarDate(date)) throw new Error(`BSP day99: a rate sits on the impossible date ${date} — the table was misread`)
      const prev = byDate.get(date)
      if (prev !== undefined && prev !== value) throw new Error(`BSP day99: two different rates for ${date} (${prev} vs ${value})`)
      byDate.set(date, value)
    }
  }
  if (byDate.size < BSP_MIN_CELLS) throw new Error(`BSP day99: only ${byDate.size} rate cells parsed, expected at least ${BSP_MIN_CELLS} from the 13-month table — the page layout changed`)
  return [...byDate.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * Refresh USDPHP_BSP from the day99 page (source 'bsp'): the page always shows the trailing
 * 13 months, so `since` and `force` do not apply. Returns one line with the points written and
 * their date range; throws (OfflineError, HttpError, a parse refusal) and writes nothing otherwise.
 */
export async function refreshBsp(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  ctx.progress(0, 'BSP day99')
  const res = await procFetch(BSP_DAY99_URL, { expect: 'html', fetchImpl: opts.fetchImpl })
  const points = parseBspDay99(textOf(res))
  const n = upsertSeries(BSP_SERIES_ID, points, 'bsp')
  ctx.progress(1)
  return `bsp: ${BSP_SERIES_ID} ${n} points ${points[0].date} → ${points[points.length - 1].date} (the page's trailing window)`
}

// ---------------------------------------------------------------------------
// Frankfurter (ECB reference rates)
// ---------------------------------------------------------------------------

export const FRANKFURTER_BASE = 'https://api.frankfurter.dev/v1/'
/** First ECB reference-rate day. */
export const FRANKFURTER_START = '1999-01-04'
/** Longest range requested in one call. */
export const FRANKFURTER_MAX_DAYS = 365
export const ECB_SERIES_ID = 'USDPHP_ECB'

/** The time-series URL for an inclusive range. PURE. */
export function frankfurterUrl(from: string, to: string): string {
  return `${FRANKFURTER_BASE}${from}..${to}?base=USD&symbols=PHP`
}

/** A calendar date plus `days` (UTC arithmetic). PURE. */
export function plusDays(date: string, days: number): string {
  const t = new Date(`${date}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + days)
  return t.toISOString().slice(0, 10)
}

/** Today's UTC calendar date. */
export const todayUtc = (): string => new Date().toISOString().slice(0, 10)

/** Consecutive inclusive ranges of at most `maxDays` days covering from..to; [] when from > to. PURE. */
export function frankfurterChunks(from: string, to: string, maxDays = FRANKFURTER_MAX_DAYS): [string, string][] {
  if (!isCalendarDate(from) || !isCalendarDate(to)) throw new Error(`frankfurter: chunk bounds must be calendar dates, got ${JSON.stringify(from)}..${JSON.stringify(to)}`)
  if (!(maxDays >= 1)) throw new Error('frankfurter: maxDays must be ≥ 1')
  const out: [string, string][] = []
  for (let a = from; a <= to; ) {
    const end = plusDays(a, maxDays - 1)
    const b = end < to ? end : to
    out.push([a, b])
    a = plusDays(b, 1)
  }
  return out
}

/**
 * The PHP rates of a Frankfurter time-series answer ({ rates: { 'YYYY-MM-DD': { PHP } } }),
 * ascending; an empty `rates` is an empty range (a weekend). Throws when `rates` is not an
 * object, a key is not a calendar date, or a day lacks a finite positive PHP rate. PURE.
 */
export function parseFrankfurter(json: unknown): SeriesPoint[] {
  const rates = typeof json === 'object' && json !== null ? (json as { rates?: unknown }).rates : undefined
  if (typeof rates !== 'object' || rates === null || Array.isArray(rates)) throw new Error('Frankfurter: the response has no rates object')
  const out: SeriesPoint[] = []
  for (const [date, v] of Object.entries(rates as Record<string, unknown>)) {
    if (!isCalendarDate(date)) throw new Error(`Frankfurter: unexpected date key ${JSON.stringify(date)} in rates`)
    const php = typeof v === 'object' && v !== null ? (v as { PHP?: unknown }).PHP : undefined
    if (typeof php !== 'number' || !Number.isFinite(php) || php <= 0) throw new Error(`Frankfurter: no PHP rate for ${date}`)
    out.push({ date, value: php })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** The first day to request: `since`, else FRANKFURTER_START under `force` or with nothing stored, else the day after the latest stored point. */
export function frankfurterStart(opts: RefreshOpts): string {
  if (opts.since != null) {
    if (!isCalendarDate(opts.since)) throw new Error(`frankfurter: since must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(opts.since)}`)
    return opts.since
  }
  const latest = opts.force ? null : latestSeriesDate(ECB_SERIES_ID)
  return latest == null ? FRANKFURTER_START : plusDays(latest, 1)
}

/**
 * Refresh USDPHP_ECB (source 'frankfurter') in ≤ 365-day chunks from frankfurterStart(opts) to
 * today (UTC), writing each chunk as it arrives. Returns one line with the points written, their
 * date range and the request count, or 'up to date' without a request when nothing is due; throws
 * on OfflineError, HttpError or a parse refusal (the chunks already written stand: true points).
 */
export async function refreshFrankfurter(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  const start = frankfurterStart(opts)
  const chunks = frankfurterChunks(start, todayUtc())
  if (chunks.length === 0) return `frankfurter: ${ECB_SERIES_ID} up to date (latest ${latestSeriesDate(ECB_SERIES_ID) ?? '—'}); 0 new points`
  let n = 0
  let first: string | null = null
  let last: string | null = null
  for (const [i, [a, b]] of chunks.entries()) {
    ctx.progress(i / chunks.length, `Frankfurter ${a}..${b}`)
    const res = await procFetch(frankfurterUrl(a, b), { expect: 'json', fetchImpl: opts.fetchImpl })
    const points = parseFrankfurter(jsonOf(res))
    n += upsertSeries(ECB_SERIES_ID, points, 'frankfurter')
    if (points.length) {
      first ??= points[0].date
      last = points[points.length - 1].date
    }
  }
  ctx.progress(1)
  return `frankfurter: ${ECB_SERIES_ID} ${n} points${first && last ? ` ${first} → ${last}` : ''} (${chunks.length} request${chunks.length === 1 ? '' : 's'} from ${start})`
}
