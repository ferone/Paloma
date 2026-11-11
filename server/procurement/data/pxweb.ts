// PSA OpenSTAT PxWeb v1 client and JSON-stat parser (research 21 §4). Data retrieval is a
// POST of { query: [...], response: { format } } to the table URL. The format requested is
// JSON-stat 1.x ('json-stat'), NOT 'json-stat2': observed live on 2026-11-11, PSA's json-stat2
// answer declares the full cube in `id`/`size` and carries `"value": [1]` for every table
// (221 cells, one value), while the 1.x answer of the same query holds every cell at full
// precision with a `status` entry per missing one. fromJsonStat1() lifts the 1.x bundle into
// the 2.0 dataset shape, so one parser reads both and its value-count check refuses the
// degenerate 2.0 answer should a server send it. In that shape the `value` array is
// row-major over `id`/`size`. PSA splits time
// into a 'Year' dimension (positional codes, labels '2010'…) and a period dimension named
// 'Period' (the AFN01 cereals table), 'Month' (the AFN12 livestock farmgate tables) or
// 'Quarter' (months 'January'…, quarterly as-of dates '01 Jan'/'01 Apr'/…, and an 'Annual'
// total that is skipped). The two national geocodes (608 vs 000000000) are the catalog
// query's business, not the parser's. The parser is PURE; fetchPxTable goes through procFetch.
import type { SeriesPoint } from '../../../shared/macro.js'
import { jsonOf, procFetch } from './http.js'

export const PXWEB_BASE = 'https://openstat.psa.gov.ph/PXWeb/api/v1/en/'

export type PxFilter = 'item' | 'top' | 'all'

export interface PxQuery {
  /** Table path under the base, e.g. 'DB/2M/NFG/0032M4AFN01.px'. */
  table: string
  /** Variable code → selected values (filter 'item' unless overridden). */
  selection: Record<string, string[]>
  /** Per-code filter override ('top' selects the latest N, 'all' a wildcard). */
  filter?: Record<string, PxFilter>
}

export type PxFormat = 'json-stat' | 'json-stat2'

/** The format asked of PSA: JSON-stat 1.x (its json-stat2 output is degenerate — header). */
export const PXWEB_FORMAT: PxFormat = 'json-stat'

export interface PxQueryBody {
  query: { code: string; selection: { filter: PxFilter; values: string[] } }[]
  response: { format: PxFormat }
}

export interface JsonStat2Dimension {
  label?: string
  category: {
    /** code → position (object form) or the codes in position order (array form). */
    index?: Record<string, number> | string[]
    label?: Record<string, string>
  }
}

export interface JsonStat2 {
  version?: string
  class?: string
  label?: string
  source?: string
  updated?: string
  id: string[]
  size: number[]
  dimension: Record<string, JsonStat2Dimension>
  /** Row-major over id/size; null (with a `status` entry) or '..' marks a missing cell. */
  value: (number | string | null)[]
  status?: Record<string, string> | string[] | string
  role?: { time?: string[]; geo?: string[]; metric?: string[] }
  note?: string[]
}

/** The POST body for a table query (JSON-stat 1.x unless another format is asked). PURE. */
export function buildQuery(q: PxQuery, format: PxFormat = PXWEB_FORMAT): PxQueryBody {
  return {
    query: Object.entries(q.selection).map(([code, values]) => ({
      code,
      selection: { filter: q.filter?.[code] ?? 'item', values: [...values] },
    })),
    response: { format },
  }
}

/** Full URL of a table under the PxWeb base. PURE. */
export function tableUrl(table: string): string {
  return `${PXWEB_BASE}${table.replace(/^\/+/, '')}`
}

/** True for an object with the json-stat2 dataset essentials (id, size, dimension, value). PURE. */
export function isJsonStat2(x: unknown): x is JsonStat2 {
  if (typeof x !== 'object' || x === null) return false
  const o = x as Record<string, unknown>
  return (
    Array.isArray(o.id) &&
    Array.isArray(o.size) &&
    o.id.length === o.size.length &&
    typeof o.dimension === 'object' &&
    o.dimension !== null &&
    Array.isArray(o.value)
  )
}

/**
 * A JSON-stat 1.x bundle ({ dataset: { dimension: { id, size, role, <dims> }, value, status, … } })
 * as the 2.0 dataset shape the parser reads; null when `x` is not such a bundle. In 1.x the
 * `id`, `size` and `role` live INSIDE `dimension` beside the dimensions themselves. PURE.
 */
export function fromJsonStat1(x: unknown): JsonStat2 | null {
  if (typeof x !== 'object' || x === null) return null
  const ds = (x as { dataset?: unknown }).dataset
  if (typeof ds !== 'object' || ds === null) return null
  const d = ds as Record<string, unknown>
  const dim = d.dimension
  if (typeof dim !== 'object' || dim === null) return null
  const { id, size, role, ...dimensions } = dim as Record<string, unknown>
  const lifted = {
    version: '2.0',
    class: 'dataset',
    ...(typeof d.label === 'string' ? { label: d.label } : {}),
    ...(typeof d.source === 'string' ? { source: d.source } : {}),
    ...(typeof d.updated === 'string' ? { updated: d.updated } : {}),
    id,
    size,
    dimension: dimensions,
    value: d.value,
    ...(d.status !== undefined ? { status: d.status } : {}),
    ...(typeof role === 'object' && role !== null ? { role } : {}),
  }
  return isJsonStat2(lifted) ? lifted : null
}

/**
 * POST the query and return the dataset in the 2.0 shape: the JSON-stat 1.x bundle PSA is asked
 * for is lifted with fromJsonStat1; a 2.0 dataset is passed through (its value count is checked
 * by the parser). Throws when the answer is neither.
 */
export async function fetchPxTable(q: PxQuery, fetchImpl?: typeof fetch): Promise<JsonStat2> {
  const url = tableUrl(q.table)
  const res = await procFetch(url, { method: 'POST', body: JSON.stringify(buildQuery(q)), expect: 'json', fetchImpl })
  const js = jsonOf(res)
  const dataset = isJsonStat2(js) ? js : fromJsonStat1(js)
  if (!dataset) throw new Error(`PxWeb ${q.table}: the response is not a JSON-stat dataset (neither a 1.x bundle nor a json-stat2 dataset)`)
  return dataset
}

export interface ParseJsonStatOpts {
  /** How dates are formed: the first of the month, or the first day of the quarter. */
  timeKind: 'month' | 'quarter'
  /** A single time dimension (labels like '2026M09', '2026-09', 'September 2026', '2026Q3'). */
  timeDim?: string
  /**
   * The split PSA dimensions; default 'Year' + one of 'Period' / 'Month' / 'Quarter' when
   * both exist. Pass periodDim when a table names its period dimension differently.
   */
  yearDim?: string
  periodDim?: string
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}
const ORDINAL_QUARTER: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4 }
const SKIP_PERIOD = /^(annual|total|year|yearly|whole year|all)$/i

/** A year label ('2026'; a '2026/27' crop year keeps the first year). */
function parseYear(label: string): number | null {
  const m = label.trim().match(/^(\d{4})(?:\D|$)/)
  return m ? Number(m[1]) : null
}

/**
 * A period label → the month that starts the period: month names and 'dd Mon' as-of dates →
 * that month; quarters ('Q1', '1st Quarter', 'Quarter 1', 'Jan-Mar') → 1/4/7/10; a bare
 * number → the month (month kind) or quarter (quarter kind); null for the annual total; throws
 * for anything it cannot read.
 */
function parsePeriodMonth(label: string, kind: 'month' | 'quarter'): number | null {
  const s = label.trim()
  if (SKIP_PERIOD.test(s)) return null
  const lower = s.toLowerCase()
  const mon = lower.match(/^(?:\d{1,2}\s+)?([a-z]+)\.?(?:\s+\d{4})?$/)
  if (mon && MONTHS[mon[1]] !== undefined) return MONTHS[mon[1]]
  const range = lower.match(/^([a-z]+)\s*[-–]\s*([a-z]+)$/)
  if (range && MONTHS[range[1]] !== undefined && MONTHS[range[2]] !== undefined) return MONTHS[range[1]]
  const q = lower.match(/^(?:q|quarter\s*)(\d)$/) ?? lower.match(/^(\d)(?:st|nd|rd|th)\s+quarter$/) ?? lower.match(/^([a-z0-9]+)\s+quarter$/)
  if (q) {
    const n = /^\d$/.test(q[1]) ? Number(q[1]) : ORDINAL_QUARTER[q[1]]
    if (n >= 1 && n <= 4) return (n - 1) * 3 + 1
  }
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s)
    if (kind === 'quarter' && n >= 1 && n <= 4) return (n - 1) * 3 + 1
    if (kind === 'month' && n >= 1 && n <= 12) return n
  }
  throw new Error(`cannot read the period label "${label}"`)
}

/** A combined time label → [year, startMonth]; null for an annual value; throws when unreadable. */
function parseTimeLabel(label: string, kind: 'month' | 'quarter'): [number, number] | null {
  const s = label.trim()
  let m = s.match(/^(\d{4})\s*M\s*(\d{1,2})$/i) ?? s.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/)
  if (m) return [Number(m[1]), Number(m[2])]
  m = s.match(/^(\d{4})\s*[QK]\s*([1-4])$/i)
  if (m) return [Number(m[1]), (Number(m[2]) - 1) * 3 + 1]
  m = s.match(/^(\d{4})\s+(.+)$/) ?? s.match(/^(.+?)\s+(\d{4})$/)
  if (m) {
    const year = parseYear(/^\d{4}$/.test(m[1]) ? m[1] : m[2])
    const rest = /^\d{4}$/.test(m[1]) ? m[2] : m[1]
    if (year !== null) {
      const month = parsePeriodMonth(rest, kind)
      return month === null ? null : [year, month]
    }
  }
  if (/^\d{4}$/.test(s)) return null // an annual value
  throw new Error(`cannot read the time label "${label}"`)
}

function codeAt(dim: JsonStat2Dimension, position: number, name: string): string {
  const index = dim.category.index
  if (Array.isArray(index)) {
    const code = index[position]
    if (code === undefined) throw new Error(`dimension ${name}: no category at position ${position}`)
    return code
  }
  if (index && typeof index === 'object') {
    for (const [code, pos] of Object.entries(index)) if (pos === position) return code
    throw new Error(`dimension ${name}: no category at position ${position}`)
  }
  // A dimension of size 1 may carry only a label map.
  const labels = Object.keys(dim.category.label ?? {})
  if (labels.length === 1 && position === 0) return labels[0]
  throw new Error(`dimension ${name}: category index missing`)
}

const labelAt = (dim: JsonStat2Dimension, position: number, name: string): string => {
  const code = codeAt(dim, position, name)
  return dim.category.label?.[code] ?? code
}

function cellValue(raw: number | string | null): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (raw === null) return null
  const s = raw.trim()
  if (s === '' || s === '..' || s === '.' || s === '-' || s === '...') return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

const findDim = (ids: string[], want: string | undefined, fallback: RegExp): string | undefined => {
  if (want) return ids.find((id) => id === want) ?? ids.find((id) => id.toLowerCase() === want.toLowerCase())
  return ids.find((id) => fallback.test(id))
}

/**
 * The dated points of a json-stat2 dataset whose non-time dimensions are pinned to one
 * category each. Dates are 'YYYY-MM-01' (month kind) or the first day of the quarter's first
 * month (quarter kind); annual totals, null/'..' cells are skipped; ascending, one point per
 * date. Throws when a non-time dimension holds more than one category, when `value` does not
 * match `size`, or when a time label cannot be read — a parser that cannot trust its input
 * never returns partial data. PURE.
 */
export function parseJsonStat2(js: JsonStat2, opts: ParseJsonStatOpts): SeriesPoint[] {
  if (!isJsonStat2(js)) throw new Error('not a json-stat2 dataset')
  const ids = js.id
  const sizes = js.size
  const total = sizes.reduce((a, b) => a * b, 1)
  if (js.value.length !== total) throw new Error(`json-stat2: ${js.value.length} values for ${total} cells (${ids.map((d, i) => `${d}=${sizes[i]}`).join(' × ')})`)
  for (const id of ids) if (!js.dimension[id]) throw new Error(`json-stat2: dimension ${id} missing`)

  let yearDim = findDim(ids, opts.yearDim, /^year$/i)
  // 'Month' / 'Quarter' next to a 'Year' dimension is the split shape (AFN12 names its
  // monthly dimension 'Month'); without a 'Year' dimension they fall to the single-dim path.
  let periodDim = findDim(ids, opts.periodDim, /^(period|month|quarter)$/i)
  let timeDim = findDim(ids, opts.timeDim, /^(time|tid|month|quarter|date)$/i)
  if (opts.timeDim || !(yearDim && periodDim)) {
    yearDim = periodDim = undefined
    if (!timeDim && !opts.timeDim) timeDim = findDim(ids, undefined, /^(year|period)$/i)
    if (!timeDim) throw new Error(`json-stat2: no time dimension among ${ids.join(', ')} (pass timeDim or yearDim + periodDim)`)
  } else timeDim = undefined
  const timeDims = new Set([yearDim, periodDim, timeDim].filter((d): d is string => !!d))

  for (let k = 0; k < ids.length; k++) {
    if (!timeDims.has(ids[k]) && sizes[k] !== 1) throw new Error(`json-stat2: dimension ${ids[k]} has ${sizes[k]} categories; pin it to one value in the query`)
  }

  const strides = sizes.map((_, k) => sizes.slice(k + 1).reduce((a, b) => a * b, 1))
  const pos = (i: number, k: number): number => Math.floor(i / strides[k]) % sizes[k]
  const byDate = new Map<string, number>()
  for (let i = 0; i < total; i++) {
    const value = cellValue(js.value[i])
    if (value === null) continue
    let year: number | null
    let month: number | null
    if (timeDim) {
      const k = ids.indexOf(timeDim)
      const parsed = parseTimeLabel(labelAt(js.dimension[timeDim], pos(i, k), timeDim), opts.timeKind)
      if (!parsed) continue
      ;[year, month] = parsed
    } else {
      const ky = ids.indexOf(yearDim!)
      const kp = ids.indexOf(periodDim!)
      const yd = js.dimension[yearDim!]
      const yLabel = labelAt(yd, pos(i, ky), yearDim!)
      year = parseYear(yLabel) ?? parseYear(codeAt(yd, pos(i, ky), yearDim!))
      if (year === null) throw new Error(`json-stat2: cannot read the year label "${yLabel}"`)
      month = parsePeriodMonth(labelAt(js.dimension[periodDim!], pos(i, kp), periodDim!), opts.timeKind)
      if (month === null) continue
    }
    byDate.set(`${year}-${String(month).padStart(2, '0')}-01`, value)
  }
  return [...byDate.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}
