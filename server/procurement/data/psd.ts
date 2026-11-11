// FAS PSD (Production, Supply and Distribution) bulk adapter — vintage-aware, publication-gated.
//
// Source: the key-less bulk zips of apps.fas.usda.gov/psdonline/downloads (research 21 §3.2;
// the PSD APIs need a key). Each zip holds ONE CSV with the 12 columns Commodity_Code,
// Commodity_Description, Country_Code, Country_Name, Market_Year, Calendar_Year, Month,
// Attribute_ID, Attribute_Description, Unit_ID, Unit_Description, Value. A bulk file is a
// snapshot: one row per (commodity, country, market year, attribute) carrying the CURRENT value,
// and Calendar_Year + Month name the publication that last changed it — that pair IS the row's
// vintage ('YYYY-MM'). Pulling the file every month therefore accumulates vintages across pulls
// (a revised cell lands as a new (effective_date, vintage) row; an unchanged one upserts in
// place), which is what revisionHistory() reads. The test fixture carries two vintages of one
// market year in a single file to exercise that path; a real file does not.
//
// Decisions (facts.md §1 wins):
// - Filter FIRST, parse after: the lazy row scanner of csv.ts walks the entry text without
//   materialising records; a row is kept only when its Commodity_Code and Country_Code are in the
//   filter (codes compared as strings — '0440000' keeps its leading zero). The alldata CSV is
//   202 MB uncompressed; grains + oilseeds (3–4 MB zips) are the default and carry corn, wheat,
//   barley, soybean meal; sugar (0612000) is only in 'all'.
// - A file that cannot be trusted throws: a missing column, a Market_Year / Calendar_Year /
//   Month that is not an integer in range on a row that passed the filter. A blank or
//   non-numeric Value is skipped and counted (proc_releases.value is NOT NULL; nothing is
//   invented). Each zip's rows are written in one upsertReleases() transaction.
// - Stamp: pub_timestamp is the VERIFIED (tentative === false) usda/WASDE calendar row of the
//   vintage month when one exists (PSD updates ship with the WASDE), the latest such row when a
//   month holds two (later = conservative), else `${vintage}-13T00:00:00Z` — the day after the
//   9th–12th WASDE window, so a backtest never sees a PSD figure before it could have been
//   public (±3-day approximation, stated in the manifest). Tentative placeholders (the 2027
//   WASDE rows) are ignored HERE, inside toReleases(), whatever the caller passed.
// - Series key `PSD:<commodityCode>:<countryCode>:<Attribute_Description>` (the attribute text
//   verbatim: nothing is renamed), effective_date `${Market_Year}-01-01` as the anchor of the
//   market year (PSD's local marketing years start in different months per commodity and
//   country; that table is not in the bulk file, so no start month is stored), meta carries
//   marketYear, marketYearLabel ('2026/27' for Market_Year 2026, the PSD convention), the
//   commodity and country names and the id columns.
// Public domain USDA data; the browser User-Agent of procFetch is what the site requires.
import type { JobContext } from '../../jobs/registry.js'
import { RELEASE_KEY_PREFIX, type CalendarRow, type ReleaseRow } from '../../../shared/procurement/releases.js'
import { iterCsvRows, parseNumber } from './csv.js'
import { procFetch } from './http.js'
import { listCalendar, readReleases, releaseSeriesKeys, upsertReleases } from './repo.js'
import { csvEntry } from './zip.js'

export const PSD_ZIPS = {
  grains: 'https://apps.fas.usda.gov/psdonline/downloads/psd_grains_pulses_csv.zip',
  oilseeds: 'https://apps.fas.usda.gov/psdonline/downloads/psd_oilseeds_csv.zip',
  /** Every commodity (10 MB zip, 202 MB CSV): the only bulk file that carries sugar. */
  all: 'https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip',
} as const
export type PsdZipId = keyof typeof PSD_ZIPS

/** The zips a refresh pulls by default: corn, wheat, barley (grains) and soybean meal (oilseeds). */
export const PSD_DEFAULT_ZIPS: readonly PsdZipId[] = ['grains', 'oilseeds']

/** PSD commodity codes verified from psd_alldata.csv (research 21 §3.1). Not HS codes. */
export const PSD_CODES = {
  corn: '0440000',
  wheat: '0410000',
  soymeal: '0813100',
  barley: '0430000',
  sugar: '0612000',
  palm_oil: '4243000',
  rice: '0422110',
  soybeans: '2222000',
} as const
export type PsdCommodity = keyof typeof PSD_CODES

/** The codes a refresh keeps by default (facts.md: corn, wheat, soybean meal, barley, sugar). */
export const PSD_DEFAULT_CODES: readonly string[] = [PSD_CODES.corn, PSD_CODES.wheat, PSD_CODES.soymeal, PSD_CODES.barley, PSD_CODES.sugar]

/** Week-1 countries: the Philippines ('RP' — PSD codes are not ISO) and the United States. */
export const PSD_COUNTRIES: readonly string[] = ['RP', 'US']

/** The `report` column of every PSD release row. */
export const PSD_REPORT = 'PSD'

/** Day of the vintage month used as the stamp when the calendar holds no verified WASDE row for it. */
export const PSD_FALLBACK_DAY = 13

/** The 12 bulk-file columns, in file order. */
export const PSD_COLUMNS = [
  'Commodity_Code',
  'Commodity_Description',
  'Country_Code',
  'Country_Name',
  'Market_Year',
  'Calendar_Year',
  'Month',
  'Attribute_ID',
  'Attribute_Description',
  'Unit_ID',
  'Unit_Description',
  'Value',
] as const
type PsdColumn = (typeof PSD_COLUMNS)[number]

/** One kept bulk-file row, typed. */
export interface PsdRow {
  commodityCode: string
  commodity: string
  countryCode: string
  country: string
  marketYear: number
  calendarYear: number
  /** 1–12: with calendarYear, the publication (vintage) that last set the value. */
  month: number
  attributeId: string
  attribute: string
  unitId: string
  unit: string
  value: number
}

export interface PsdFilter {
  commodityCodes: readonly string[]
  countryCodes: readonly string[]
}

export interface PsdScan {
  rows: PsdRow[]
  /** Data rows in the file (header excluded). */
  records: number
  /** Rows that passed the filter but carried a blank / non-numeric Value (withheld; never stored as null). */
  skippedValues: number
}

const normKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const INT_RE = /^\d{1,4}$/

/** Column positions, matched the way csv.ts field() matches names (case / space / punctuation-insensitive). */
function columnIndexes(header: readonly string[]): Record<PsdColumn, number> {
  const norm = header.map(normKey)
  const out = {} as Record<PsdColumn, number>
  const missing: string[] = []
  for (const col of PSD_COLUMNS) {
    const i = norm.indexOf(normKey(col))
    if (i < 0) missing.push(col)
    else out[col] = i
  }
  if (missing.length) throw new Error(`PSD CSV: missing column(s) ${missing.join(', ')} (header: ${header.join(', ')})`)
  return out
}

function intCell(raw: string | undefined, what: string, rowNo: number, min: number, max: number): number {
  const s = (raw ?? '').trim()
  if (!INT_RE.test(s)) throw new Error(`PSD CSV row ${rowNo}: ${what} is not an integer (${JSON.stringify(s)})`)
  const n = Number(s)
  if (n < min || n > max) throw new Error(`PSD CSV row ${rowNo}: ${what} ${n} is outside ${min}–${max}`)
  return n
}

/**
 * Scan a PSD bulk CSV lazily, keeping the rows whose Commodity_Code AND Country_Code are in the
 * filter, with counts. Throws on a missing column or an unreadable Market_Year / Calendar_Year /
 * Month of a kept row (the file cannot be trusted); a kept row whose Value is blank or not a
 * number is skipped and counted. PURE.
 */
export function scanPsdCsv(csv: string, filter: PsdFilter): PsdScan {
  const codes = new Set(filter.commodityCodes.map((c) => c.trim()))
  const countries = new Set(filter.countryCodes.map((c) => c.trim()))
  let idx: Record<PsdColumn, number> | null = null
  const rows: PsdRow[] = []
  let records = 0
  let skippedValues = 0
  let rowNo = 0
  for (const cells of iterCsvRows(csv)) {
    rowNo++
    if (idx === null) {
      idx = columnIndexes(cells.map((c) => c.trim()))
      continue
    }
    records++
    const commodityCode = (cells[idx.Commodity_Code] ?? '').trim()
    if (!codes.has(commodityCode)) continue
    const countryCode = (cells[idx.Country_Code] ?? '').trim()
    if (!countries.has(countryCode)) continue
    const value = parseNumber(cells[idx.Value])
    if (value === null) {
      skippedValues++
      continue
    }
    rows.push({
      commodityCode,
      commodity: (cells[idx.Commodity_Description] ?? '').trim(),
      countryCode,
      country: (cells[idx.Country_Name] ?? '').trim(),
      marketYear: intCell(cells[idx.Market_Year], 'Market_Year', rowNo, 1900, 2200),
      calendarYear: intCell(cells[idx.Calendar_Year], 'Calendar_Year', rowNo, 1900, 2200),
      month: intCell(cells[idx.Month], 'Month', rowNo, 1, 12),
      attributeId: (cells[idx.Attribute_ID] ?? '').trim(),
      attribute: (cells[idx.Attribute_Description] ?? '').trim(),
      unitId: (cells[idx.Unit_ID] ?? '').trim(),
      unit: (cells[idx.Unit_Description] ?? '').trim(),
      value,
    })
  }
  if (idx === null) throw new Error('PSD CSV: empty file (no header row)')
  return { rows, records, skippedValues }
}

/** The kept rows of a PSD bulk CSV (see scanPsdCsv for the rules). PURE. */
export function parsePsdCsv(csv: string, filter: PsdFilter): PsdRow[] {
  return scanPsdCsv(csv, filter).rows
}

/** 'YYYY-MM' from Calendar_Year + Month: the publication that set the row's value. PURE. */
export const psdVintage = (row: Pick<PsdRow, 'calendarYear' | 'month'>): string => `${row.calendarYear}-${String(row.month).padStart(2, '0')}`

/** `PSD:<commodityCode>:<countryCode>:<Attribute_Description>`. PURE. */
export const psdSeriesKey = (commodityCode: string, countryCode: string, attribute: string): string => `${RELEASE_KEY_PREFIX.psd}${commodityCode}:${countryCode}:${attribute}`

/** PSD's market-year label: Market_Year 2026 is '2026/27'. PURE. */
export const psdMarketYearLabel = (marketYear: number): string => `${marketYear}/${String(marketYear + 1).slice(-2)}`

/** The market-year anchor stored as effective_date: `${Market_Year}-01-01`. PURE. */
export const psdEffectiveDate = (marketYear: number): string => `${marketYear}-01-01`

/**
 * The publication instant of a PSD vintage: the latest VERIFIED usda/WASDE calendar row inside
 * the vintage month (a tentative placeholder never counts — a 2027 PSD vintage must not be
 * stamped before its real release), else `${vintage}-13T00:00:00Z`. PURE.
 */
export function psdPubTimestamp(vintage: string, calendar: readonly CalendarRow[]): string {
  let best: string | null = null
  for (const row of calendar) {
    if (row.source !== 'usda' || row.report !== 'WASDE' || row.tentative) continue
    if (!row.releaseAt.startsWith(`${vintage}-`)) continue
    if (best === null || row.releaseAt > best) best = row.releaseAt
  }
  return best ?? `${vintage}-${String(PSD_FALLBACK_DAY).padStart(2, '0')}T00:00:00Z`
}

/**
 * Release rows for kept PSD rows: one per row, keyed by series / market-year anchor / vintage,
 * stamped per psdPubTimestamp() from the calendar rows given (filtered to verified usda/WASDE
 * rows here, whatever the caller passed). PURE.
 */
export function toReleases(rows: readonly PsdRow[], calendar: readonly CalendarRow[]): ReleaseRow[] {
  const stamps = new Map<string, string>()
  return rows.map((r) => {
    const vintage = psdVintage(r)
    let pubTimestamp = stamps.get(vintage)
    if (pubTimestamp === undefined) {
      pubTimestamp = psdPubTimestamp(vintage, calendar)
      stamps.set(vintage, pubTimestamp)
    }
    return {
      source: 'psd',
      report: PSD_REPORT,
      seriesKey: psdSeriesKey(r.commodityCode, r.countryCode, r.attribute),
      effectiveDate: psdEffectiveDate(r.marketYear),
      pubTimestamp,
      vintage,
      value: r.value,
      unit: r.unit || null,
      meta: {
        marketYear: r.marketYear,
        marketYearLabel: psdMarketYearLabel(r.marketYear),
        commodity: r.commodity,
        country: r.country,
        attributeId: r.attributeId,
        unitId: r.unitId,
      },
    }
  })
}

export interface PsdRevision {
  vintage: string
  pubTimestamp: string
  value: number
}

/**
 * Every stored vintage of one series for one market year, ascending by vintage: the input of the
 * forecast-revision panel and the PSD AI block. Empty when nothing is stored.
 */
export function revisionHistory(seriesKey: string, marketYear: number): PsdRevision[] {
  const anchor = psdEffectiveDate(marketYear)
  return readReleases(seriesKey, { from: anchor, to: anchor })
    .map((r) => ({ vintage: r.vintage, pubTimestamp: r.pubTimestamp, value: r.value }))
    .sort((a, b) => (a.vintage < b.vintage ? -1 : a.vintage > b.vintage ? 1 : a.pubTimestamp.localeCompare(b.pubTimestamp)))
}

export interface PsdBalanceCell {
  value: number
  unit: string | null
  vintage: string
  pubTimestamp: string
}

export interface PsdBalanceYear {
  marketYear: number
  marketYearLabel: string
  /** Attribute_Description → the value of the latest vintage visible (every PSD attribute stored, names verbatim). */
  attributes: Record<string, PsdBalanceCell>
}

/**
 * The balance sheet of one commodity in one country per market year (ascending), read from the
 * store: with `availableAt` the leakage-safe view (the latest vintage published at or before it,
 * per readReleases), without it the latest stored vintage of every cell. A typed read helper
 * over proc_releases (contract §3.4c: C's psd_balances); empty when nothing is stored.
 */
export function psdBalance(commodityCode: string, countryCode: string, availableAt?: string): PsdBalanceYear[] {
  const prefix = psdSeriesKey(commodityCode, countryCode, '')
  const years = new Map<number, PsdBalanceYear>()
  for (const key of releaseSeriesKeys('psd')) {
    if (!key.startsWith(prefix)) continue
    const attribute = key.slice(prefix.length)
    // Without a cut, readReleases returns every vintage ascending by (effective_date, pub_timestamp, vintage): the last row per date is the latest.
    const latest = new Map<string, ReleaseRow>()
    for (const row of readReleases(key, availableAt === undefined ? {} : { availableAt })) latest.set(row.effectiveDate, row)
    for (const row of latest.values()) {
      const my = Number(row.effectiveDate.slice(0, 4))
      const year = years.get(my) ?? { marketYear: my, marketYearLabel: psdMarketYearLabel(my), attributes: {} }
      year.attributes[attribute] = { value: row.value, unit: row.unit, vintage: row.vintage, pubTimestamp: row.pubTimestamp }
      years.set(my, year)
    }
  }
  return [...years.values()].sort((a, b) => a.marketYear - b.marketYear)
}

export interface RefreshPsdOptions {
  fetchImpl?: typeof fetch
  /** Zips to pull; default grains + oilseeds ('all' is the only one with sugar — 10 MB download, 202 MB CSV). */
  zips?: readonly PsdZipId[]
  /** Commodity codes to keep; default PSD_DEFAULT_CODES. */
  commodityCodes?: readonly string[]
  /** Country codes to keep; default PSD_COUNTRIES. */
  countryCodes?: readonly string[]
  /** The calendar rows to stamp from; default listCalendar({ source: 'usda', report: 'WASDE' }). */
  calendar?: readonly CalendarRow[]
  /** Per-request timeout; the bulk zips are large. Default 120 s. */
  timeoutMs?: number
}

const fmt = (n: number): string => n.toLocaleString('en-US')

/**
 * Pull the PSD bulk zips, keep the filtered rows and store them as releases — one upsert
 * transaction per zip, so a zip that fails leaves the earlier zips' complete rows and nothing
 * half-written. OfflineError (OFFLINE=1), NotReleasedError (an HTML page or a 404 where the zip
 * should be), HttpError and a parser throw propagate: the job records the error. Returns a
 * one-line summary such as 'PSD 2026-10: 1,240 rows for RP/US (grains, oilseeds)'.
 */
export async function refreshPsd(ctx: JobContext, opts: RefreshPsdOptions = {}): Promise<string> {
  const zips = opts.zips ?? PSD_DEFAULT_ZIPS
  const filter: PsdFilter = { commodityCodes: opts.commodityCodes ?? PSD_DEFAULT_CODES, countryCodes: opts.countryCodes ?? PSD_COUNTRIES }
  zips.forEach((z, i) => {
    if (!Object.hasOwn(PSD_ZIPS, z)) throw new Error(`refreshPsd: unknown zip ${JSON.stringify(z)} (expected ${Object.keys(PSD_ZIPS).join(' | ')}) at position ${i}`)
  })
  const calendar = opts.calendar ?? listCalendar({ source: 'usda', report: 'WASDE' })
  let total = 0
  let skippedValues = 0
  let latestVintage: string | null = null
  for (let i = 0; i < zips.length; i++) {
    const zip = zips[i]
    const url = PSD_ZIPS[zip]
    ctx.progress(i / zips.length, `PSD ${zip}: downloading`)
    const res = await procFetch(url, { expect: 'zip', fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs ?? 120_000 })
    ctx.progress((i + 0.5) / zips.length, `PSD ${zip}: scanning`)
    const scan = scanPsdCsv(csvEntry(res.body, /\.csv$/i), filter)
    const releases = toReleases(scan.rows, calendar)
    upsertReleases(releases)
    total += releases.length
    skippedValues += scan.skippedValues
    for (const r of releases) if (latestVintage === null || r.vintage > latestVintage) latestVintage = r.vintage
    ctx.log(`PSD ${zip}: ${fmt(scan.records)} records scanned, ${fmt(releases.length)} kept for ${filter.countryCodes.join('/')}${scan.skippedValues ? `, ${scan.skippedValues} blank values skipped` : ''}`)
  }
  ctx.progress(1, 'PSD: done')
  const head = latestVintage === null ? 'PSD' : `PSD ${latestVintage}`
  return `${head}: ${fmt(total)} rows for ${filter.countryCodes.join('/')} (${zips.join(', ')})${skippedValues ? ` · ${skippedValues} blank values skipped` : ''}`
}
