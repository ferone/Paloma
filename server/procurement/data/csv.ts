// CSV primitives for the data adapters: a port of CommodityFutures lib/data/usda-wasde.ts
// parseCsv (quoted fields with commas, quotes and newlines; CRLF; a leading BOM) split into
// a lazy row scanner so a multi-megabyte PSD file can be filtered without materialising
// every record, plus the tolerant column getter and the date/number readers every USDA file
// needs. PURE: no I/O.

/** Scan CSV rows lazily. Rows whose every cell is empty are dropped; cells are NOT trimmed. */
export function* iterCsvRows(text: string): Generator<string[], void, undefined> {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const n = text.length
  let field = ''
  let row: string[] = []
  let inQuotes = false
  for (; i < n; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((x) => x !== '')) yield row
      row = []
    } else field += c
  }
  if (field !== '' || row.length) {
    row.push(field)
    if (row.some((x) => x !== '')) yield row
  }
}

/** Every row as an array of cells (header included). PURE. */
export function parseCsv(text: string): string[][] {
  return [...iterCsvRows(text)]
}

/** Header-keyed records (keys and values trimmed), yielded lazily. PURE. */
export function* iterCsvRecords(text: string): Generator<Record<string, string>, void, undefined> {
  let header: string[] | null = null
  for (const row of iterCsvRows(text)) {
    if (!header) {
      header = row.map((h) => h.trim())
      continue
    }
    const obj: Record<string, string> = {}
    for (let k = 0; k < header.length; k++) obj[header[k]] = (row[k] ?? '').trim()
    yield obj
  }
}

/** Header-keyed records (keys and values trimmed). PURE. */
export function csvRecords(text: string): Record<string, string>[] {
  return [...iterCsvRecords(text)]
}

const normKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Case/space/punctuation-insensitive column getter (CSV headers drift across vintages:
 * 'MarketYear' / 'Market Year' / 'market_year' all match). The first name that matches wins;
 * undefined when none does. PURE.
 */
export function field(row: Record<string, string>, names: readonly string[]): string | undefined {
  const keys = Object.keys(row)
  for (const want of names) {
    const w = normKey(want)
    const k = keys.find((kk) => normKey(kk) === w)
    if (k !== undefined) return row[k]
  }
  return undefined
}

/** 'YYYY-MM-DD' when the month is 1–12 and the day 1–31; null for an impossible date (a day-first or malformed cell). */
function isoDate(y: string, m: string, d: string): string | null {
  const month = Number(m)
  const day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
}

/**
 * 'M/D/YYYY' (optionally followed by a time) or an ISO date/datetime → 'YYYY-MM-DD';
 * null when the value is empty, in another shape ('October 2026' is not a date) or names an
 * impossible month or day ('13/01/2026' is day-first, never 2026-13-01). PURE.
 */
export function toIsoDate(v: string | null | undefined): string | null {
  if (!v) return null
  const s = v.trim()
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/)
  if (mdy) return isoDate(mdy[3], mdy[1], mdy[2])
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:\D|$)/)
  return iso ? isoDate(iso[1], iso[2], iso[3]) : null
}

/** A decimal literal, optionally signed, optionally with an exponent — never hex/octal/binary or 'Infinity'. */
const DECIMAL_RE = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

/**
 * A numeric cell: '1,849', '$4.70', ' 2765 ' → number; '', '.', 'NA', '(D)' (NASS withheld)
 * and anything else that is not a decimal literal ('0x10', 'Infinity') → null. PURE.
 */
export function parseNumber(raw: string | null | undefined): number | null {
  if (raw == null) return null
  const s = raw.replace(/[$,\s]/g, '')
  if (!DECIMAL_RE.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
