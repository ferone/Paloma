// USDA WASDE adapter (Stage 7, S7-4): the monthly World Agricultural Supply and Demand Estimates
// as vintages in proc_releases, read from OCE's "Historical WASDE Report Data" files. A port of
// CommodityFutures lib/data/usda-wasde.ts with its defects fixed (the T00:00Z stamp, the
// single-file backfill assumption) and the source layout verified on 2026-11-11:
//   • 2010-04 → 2020-12 live ONLY in two ZIP archives at the CSV path with a .zip extension
//     (oce-wasde-report-data-2010-04-to-2015-12.zip, …-2016-01-to-2020-12.zip), one long CSV each
//     (~60 MB inflated, ~330k rows); 2021-01 → one CSV per report month
//     (oce-wasde-report-data-YYYY-MM.csv). A re-issued month exists ONLY under the -V2 name
//     (2026-05, 2026-06: the original was removed); a month with no report (2025-10, shutdown) has
//     no file at all.
//   • Every file shares one 16-column schema: WasdeNumber, ReportDate ("October 2026" — a month
//     label, NOT a date), ReportTitle, Attribute, ReliabilityProjection, Commodity, Region,
//     MarketYear ("2026/27"), ProjEstFlag, AnnualQuarterFlag, Value, Unit, ReleaseDate,
//     ReleaseTime, ForecastYear, ForecastMonth. The archives and the 2026 files quote every cell
//     and write ISO release dates; the 2021 files are unquoted with 'MM/DD/YYYY' dates and a bare
//     ReleaseTime — csv.ts reads both shapes.
//   • Vintages 481 … 587 (2010-04 → 2019-04) published the NEW-CROP season-average farm price as a
//     range — 'Avg. Farm Price - High' / 'Avg. Farm Price - Low' — and no point for that year (the
//     earlier years of the same vintage carry the point); from WASDE-588 every year is a point. Both
//     ends are kept as OPTIONAL attributes of the four U.S. tables (their absence from a file is
//     never reported); the midpoint is Stage 8's decision — nothing is invented here.
//   • The same (Commodity, Region, Attribute) appears in several tables: the U.S. table in bushels,
//     the world table in metric tons (Region "United States" again) and the "Reliability of …
//     Projections" table with no MarketYear. A selection therefore pins the TABLE (ReportTitle),
//     the UNIT and the attribute, and skips rows without a marketing year.
//   • Labels drift only cosmetically: WASDE-481 (April 2010) wrote "Ending stocks", "Use, total",
//     "Avg. farm price"; soybean meal's "Domestic" became "Domestic Disappearance" at WASDE-506. The
//     selection matches case-insensitively and writes ITS canonical spelling into the series key,
//     so one series never forks. The U.S. soybean-meal table is labelled "Meal, Soybean" (the world
//     table "Soybean Meal"); soybeans are "Oilseed, Soybean". Keys carry those labels verbatim.
// Decisions a reader must know:
// - Stamp. pub_timestamp = ReleaseDate + 'T17:00:00Z' (12:00 ET in EST; one hour conservative in
//   EDT) — never a bare date (the CommodityFutures defect) and never derived from ReleaseTime: the
//   2010–2012 files say 08:30:00 (the report was released at 8:30 ET then), so 17:00Z is later than
//   reality — leakage-safe. ReleaseTime is kept in meta.
// - Key and effective date. series_key = 'WASDE:<Commodity>:<Region>:<Attribute>', vintage = the
//   WasdeNumber, and effective_date = the START of the marketing year the value is about
//   ('2026/27' corn → 2026-09-01): one vintage carries three marketing years of the same attribute,
//   and the primary key (source, series_key, effective_date, vintage) can only hold them apart
//   through the effective date. The start months are USDA's own table footnotes (WASDE-676 PDF):
//   "Marketing year beginning June 1" (U.S. wheat), "Marketing year beginning September 1 for corn
//   and sorghum" (U.S. feed grain and corn), "Marketing year beginning September 1 for soybeans;
//   October 1 for soybean oil and soybean meal" (U.S. soybeans and products). The world tables are
//   an "Aggregate of local marketing years" with no single start, so a World row is keyed on the
//   U.S. month of its commodity and says so in meta.marketYearBasis. Within a vintage the new-crop
//   projection is the row with the greatest effective_date; readReleases(key, { availableAt })
//   therefore answers one row per marketing year, each the latest vintage visible at the cut.
// - Stocks-to-use. Derived per (table, vintage, marketing year) as Ending Stocks / the table's use
//   measure — 'Use, Total' in the U.S. tables, 'Domestic Total' in the world tables (world exports
//   are intra-world trade, not use) — under '…:StocksToUse', unit 'ratio', both operands in meta.
// - Nothing is invented. A blank or non-numeric Value is skipped (proc_releases.value is NOT NULL);
//   a selected row without a parseable ReleaseDate or WasdeNumber, a header without the known
//   columns, a monthly file whose ReportDate month is not the month requested, or two rows of one
//   (key, effective_date, vintage) with DIFFERENT values make the parser throw WasdeFileError and
//   nothing of that file is written (one transaction per file). The daily refresh reports such a
//   file for its month and still pulls the other month; the backfill stops (the job records it).
// - Network. Everything goes through procFetch (OfflineError under OFFLINE=1, browser UA — usda.gov
//   answers 403 to anything else — and the not-released shapes). A 404 for a monthly name moves to
//   the -V2 / -V3 re-issue names — a re-issue is looked for only when the original name is gone,
//   the one pattern observed; a -V2 posted beside a surviving original would not be seen
//   (documented limit). A past month with no file is tolerated and listed in the summary ('no
//   file'), one the site does not serve today (apology page, placeholder, HTML) is listed apart
//   ('not served today'); the current month's missing CSV is read against the release calendar; a
//   403 ends the walk with the cached vintages standing. The release-day XML
//   (usda.gov/oce/commodity/wasde/wasdeMMYY.xml, up at 12:00 ET while the CSV follows a day later)
//   is probed only as a release DETECTOR, never parsed.
// - Up to date. The backfill makes no request at all only when the three most recent months hold
//   a vintage AND the stored history reaches `from`: the daily refresh keeps the recent months
//   stored, so the first condition alone would silence the archives forever. Otherwise the walk
//   runs and skips every file already stored.
// - Terms. Public-domain USDA data; the site requires a browser User-Agent; everything fetched is
//   stored, so no file is pulled twice unless forced.
import { isCalendarDate } from '../../../shared/procurement.js'
import { RELEASE_KEY_PREFIX, type ReleaseRow } from '../../../shared/procurement/releases.js'
import type { JobContext } from '../../jobs/registry.js'
import { iterCsvRows, parseNumber, toIsoDate } from './csv.js'
import { isHttpError, isNotReleasedError, procFetch, textOf, type NotReleasedError, type NotReleasedReason } from './http.js'
import { latestVintage, listCalendar, releaseVintages, upsertReleases } from './repo.js'
import { csvEntry } from './zip.js'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The proc_releases.report value of every WASDE row (also the calendar's report name). */
export const WASDE_REPORT = 'WASDE'
/** The source label of every row. */
export const WASDE_SOURCE = 'wasde' as const
/** Monthly long-format CSV; {YYYY-MM} is the report month. Archives sit at the same path with a .zip extension. */
export const WASDE_CSV_URL = 'https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv'
/** The report files published at release time: wasde1126.xml / .txt / .pdf / .xls. */
export const WASDE_FILE_URL = 'https://www.usda.gov/oce/commodity/wasde/wasde{MMYY}.{ext}'
/** The hour every WASDE value is stamped public: 12:00 ET read as EST (conservative in EDT). */
export const WASDE_PUB_TIME_UTC = '17:00:00Z'
/** First month of the OCE history. */
export const WASDE_BACKFILL_FROM = '2010-04'
/** First month published as its own CSV; earlier months live in the archives. */
export const WASDE_MONTHLY_FROM = '2021-01'
/** The two ZIP archives (one CSV each) holding 2010-04 → 2020-12. */
export const WASDE_ARCHIVES = [
  { span: '2010-04-to-2015-12', from: '2010-04', to: '2015-12' },
  { span: '2016-01-to-2020-12', from: '2016-01', to: '2020-12' },
] as const
/** Monthly file name variants tried in order: the original, then the re-issues (a re-issue replaces the original). */
export const WASDE_VARIANT_SUFFIXES = ['', '-V2', '-V3'] as const

/**
 * The month a marketing year begins, per CSV commodity label, from the tables' footnotes
 * (WASDE-676 PDF, October 2026): U.S. wheat "beginning June 1"; U.S. feed grain and corn
 * "beginning September 1 for corn"; U.S. soybeans and products "beginning September 1 for soybeans;
 * October 1 for soybean oil and soybean meal". World tables ("Aggregate of local marketing years")
 * use the same month as their U.S. commodity — see marketingYearStart().
 */
export const WASDE_MARKETING_YEAR_START_MONTH: Readonly<Record<string, number>> = {
  Corn: 9,
  Wheat: 6,
  'Oilseed, Soybean': 9,
  'Meal, Soybean': 10,
  'Soybean Meal': 10,
}

// ---------------------------------------------------------------------------
// Selection: which tables, attributes and units become series
// ---------------------------------------------------------------------------

/** One attribute of a table: the canonical name written into the key, its unit, and older spellings that map onto it. */
export interface WasdeAttributeSpec {
  name: string
  unit: string
  /** Earlier labels of the same line ('Domestic' for soybean meal's 'Domestic Disappearance'); case differences need no alias. */
  aliases?: readonly string[]
  /** Carried by some vintages only (the new-crop farm-price range of WASDE-481 … 587): missingSelections() never reports it. */
  optional?: boolean
}

/** One table of the report: the CSV's Commodity and Region labels, the ReportTitle that pins the table, its attributes and its stocks-to-use definition. */
export interface WasdeSelection {
  /** The CSV's Commodity label, verbatim — the key's second segment ('Corn', 'Wheat', 'Meal, Soybean', 'Oilseed, Soybean', 'Soybean Meal'). */
  commodity: string
  /** The CSV's Region label, verbatim — the key's third segment ('United States', 'World'). */
  region: string
  /** The CSV's ReportTitle (matched ignoring case and punctuation): the same labels recur in other tables with other units. */
  table: string
  attributes: readonly WasdeAttributeSpec[]
  /** The ratio series '…:StocksToUse' = numerator / denominator per marketing year; absent = no ratio for this table. */
  stocksToUse?: { numerator: string; denominator: string }
}

const MB = 'Million Bushels'
const MMT = 'Million Metric Tons'
const TST = 'Thousand Short Tons'
const a = (name: string, unit: string, extra: Pick<WasdeAttributeSpec, 'aliases' | 'optional'> = {}): WasdeAttributeSpec => ({ name, unit, ...extra })
/** The 2010–2019 new-crop farm-price range (see the header): optional, so the files that carry the point alone never report it missing. */
const farmPriceRange = (unit: string): WasdeAttributeSpec[] => [a('Avg. Farm Price - High', unit, { optional: true }), a('Avg. Farm Price - Low', unit, { optional: true })]
const US_RATIO = { numerator: 'Ending Stocks', denominator: 'Use, Total' }
const WORLD_RATIO = { numerator: 'Ending Stocks', denominator: 'Domestic Total' }
const WORLD_GRAIN = [a('Beginning Stocks', MMT), a('Production', MMT), a('Imports', MMT), a('Domestic Feed', MMT), a('Domestic Total', MMT), a('Exports', MMT), a('Ending Stocks', MMT)]

/**
 * The series kept from every report, with the labels of the published files (verified against
 * WASDE-481 … 677: every non-optional attribute is in every file): the U.S. corn, wheat, soybean
 * and soybean-meal balance sheets (bushels / short tons, farm price, the 2010–2019 farm-price range
 * as optional attributes), and the world corn, wheat and soybean-meal tables (metric tons).
 */
export const WASDE_SELECTION: readonly WasdeSelection[] = [
  {
    commodity: 'Corn',
    region: 'United States',
    table: 'U.S. Feed Grain and Corn Supply and Use',
    attributes: [
      a('Beginning Stocks', MB),
      a('Production', MB),
      a('Imports', MB),
      a('Supply, Total', MB),
      a('Feed and Residual', MB),
      a('Food, Seed & Industrial', MB),
      a('Ethanol & by-products', MB),
      a('Domestic, Total', MB),
      a('Exports', MB),
      a('Use, Total', MB),
      a('Ending Stocks', MB),
      a('Avg. Farm Price', '$/bu'),
      ...farmPriceRange('$/bu'),
    ],
    stocksToUse: US_RATIO,
  },
  {
    commodity: 'Wheat',
    region: 'United States',
    table: 'U.S. Wheat Supply and Use',
    attributes: [
      a('Beginning Stocks', MB),
      a('Production', MB),
      a('Imports', MB),
      a('Supply, Total', MB),
      a('Food', MB),
      a('Seed', MB),
      a('Feed and Residual', MB),
      a('Domestic, Total', MB),
      a('Exports', MB),
      a('Use, Total', MB),
      a('Ending Stocks', MB),
      a('Avg. Farm Price', '$/bu'),
      ...farmPriceRange('$/bu'),
    ],
    stocksToUse: US_RATIO,
  },
  {
    commodity: 'Meal, Soybean',
    region: 'United States',
    table: 'U.S. Soybeans and Products Supply and Use (Domestic Measure)',
    attributes: [
      a('Beginning Stocks', TST),
      a('Production', TST),
      a('Imports', TST),
      a('Supply, Total', TST),
      a('Domestic Disappearance', TST, { aliases: ['Domestic'] }),
      a('Exports', TST),
      a('Use, Total', TST),
      a('Ending Stocks', TST),
      a('Avg. Farm Price', '$/s.t.'),
      ...farmPriceRange('$/s.t.'),
    ],
    stocksToUse: US_RATIO,
  },
  {
    commodity: 'Oilseed, Soybean',
    region: 'United States',
    table: 'U.S. Soybeans and Products Supply and Use (Domestic Measure)',
    attributes: [
      a('Beginning Stocks', MB),
      a('Production', MB),
      a('Imports', MB),
      a('Supply, Total', MB),
      a('Crushings', MB),
      a('Exports', MB),
      a('Seed', MB),
      a('Residual', MB),
      a('Use, Total', MB),
      a('Ending Stocks', MB),
      a('Avg. Farm Price', '$/bu'),
      ...farmPriceRange('$/bu'),
    ],
    stocksToUse: US_RATIO,
  },
  { commodity: 'Corn', region: 'World', table: 'World Corn Supply and Use', attributes: WORLD_GRAIN, stocksToUse: WORLD_RATIO },
  { commodity: 'Wheat', region: 'World', table: 'World Wheat Supply and Use', attributes: WORLD_GRAIN, stocksToUse: WORLD_RATIO },
  {
    commodity: 'Soybean Meal',
    region: 'World',
    table: 'World Soybean Meal Supply and Use',
    attributes: [a('Beginning Stocks', MMT), a('Production', MMT), a('Imports', MMT), a('Domestic Total', MMT), a('Exports', MMT), a('Ending Stocks', MMT)],
    stocksToUse: WORLD_RATIO,
  },
]

/** The attribute name of the derived ratio series. */
export const STOCKS_TO_USE = 'StocksToUse'

/** 'WASDE:<Commodity>:<Region>:<Attribute>' with the labels verbatim (labels hold commas, never colons). */
export function wasdeSeriesKey(commodity: string, region: string, attribute: string): string {
  return `${RELEASE_KEY_PREFIX.wasde}${commodity}:${region}:${attribute}`
}

/** Case- and whitespace-insensitive label comparison (WASDE-481 wrote 'Ending stocks'). */
const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')
/** Table titles are compared without punctuation ('World and U.S Supply…' vs 'U.S.'). */
const normTitle = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

const MARKET_YEAR_RE = /^(\d{4})\/(\d{2}|\d{4})$/

/**
 * The first day of the marketing year a WASDE label names, for a commodity label of the CSV:
 * marketingYearStart('Corn', '2026/27') → '2026-09-01'; ('Wheat', '2026/27') → '2026-06-01';
 * ('Meal, Soybean' | 'Soybean Meal', '2026/27') → '2026-10-01'. Throws on a commodity without a
 * footnoted start month or a label that is not 'YYYY/YY' (the reliability tables carry none).
 */
export function marketingYearStart(commodity: string, marketYear: string): string {
  const month = WASDE_MARKETING_YEAR_START_MONTH[commodity] ?? WASDE_MARKETING_YEAR_START_MONTH[Object.keys(WASDE_MARKETING_YEAR_START_MONTH).find((k) => norm(k) === norm(commodity)) ?? '']
  if (month === undefined) throw new Error(`WASDE: no marketing-year start month for commodity ${JSON.stringify(commodity)} (WASDE_MARKETING_YEAR_START_MONTH)`)
  const m = MARKET_YEAR_RE.exec(marketYear.trim())
  if (!m) throw new Error(`WASDE: ${JSON.stringify(marketYear)} is not a marketing-year label (YYYY/YY)`)
  const date = `${m[1]}-${String(month).padStart(2, '0')}-01`
  if (!isCalendarDate(date)) throw new Error(`WASDE: marketing-year start ${date} is not a calendar date`)
  return date
}

// ---------------------------------------------------------------------------
// Parsing (PURE)
// ---------------------------------------------------------------------------

/**
 * A file the parser cannot trust — a header without the known columns, no data rows, a selected row
 * without a parseable ReleaseDate or WasdeNumber, a monthly file naming another month or several
 * WasdeNumbers, two different values for one (key, effective date, vintage) cell, a file with none
 * of the selected tables. Nothing of such a file is written. The refresh reports it for its month
 * and goes on; the backfill lets it propagate (the job records it).
 */
export class WasdeFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WasdeFileError'
  }
}

/** One numeric row of an OCE file, labels verbatim; releaseDate normalised to ISO. */
export interface WasdeRow {
  wasdeNumber: string
  /** The month label as published ('October 2026'). */
  reportDate: string
  reportTitle: string
  attribute: string
  commodity: string
  region: string
  /** '2026/27' for the balance sheets; '' in the reliability tables; a calendar year for livestock. */
  marketYear: string
  /** '', 'Est.', 'Proj.', '(Est.)', '(Proj.)'. */
  projEstFlag: string
  /** 'Annual' (or '' in the oldest files) for the balance sheets; I–IV for quarterly livestock rows. */
  annualQuarterFlag: string
  value: number
  unit: string
  /** 'YYYY-MM-DD'. */
  releaseDate: string
  /** As published: '12:00:00.0000000' (08:30:00 before 2013). */
  releaseTime: string
}

const REQUIRED_COLUMNS = ['WasdeNumber', 'ReportDate', 'ReportTitle', 'Attribute', 'Commodity', 'Region', 'MarketYear', 'Value', 'Unit', 'ReleaseDate'] as const
const OPTIONAL_COLUMNS = ['ProjEstFlag', 'AnnualQuarterFlag', 'ReleaseTime'] as const
type Column = (typeof REQUIRED_COLUMNS)[number] | (typeof OPTIONAL_COLUMNS)[number]

const normKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Column positions by the csv.ts field() rule (case / space / punctuation insensitive); a required column that is missing throws. */
function resolveColumns(header: string[]): Record<Column, number> {
  const keys = header.map(normKey)
  const out = {} as Record<Column, number>
  const missing: string[] = []
  for (const c of [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS]) {
    const i = keys.indexOf(normKey(c))
    if (i < 0 && (REQUIRED_COLUMNS as readonly string[]).includes(c)) missing.push(c)
    out[c] = i
  }
  if (missing.length) throw new WasdeFileError(`WASDE CSV: header lacks the column(s) ${missing.join(', ')} (got: ${header.join(', ')})`)
  return out
}

/** A matched selection attribute for a row: the entry, the canonical spec. */
interface Match {
  entry: WasdeSelection
  spec: WasdeAttributeSpec
}

/** Pre-indexed selection: (commodity|region) → entries; each entry's title and attribute labels normalised once. */
class SelectionIndex {
  private readonly byKey = new Map<string, { entry: WasdeSelection; title: string; attrs: Map<string, WasdeAttributeSpec> }[]>()
  constructor(selection: readonly WasdeSelection[]) {
    for (const entry of selection) {
      const attrs = new Map<string, WasdeAttributeSpec>()
      for (const spec of entry.attributes) {
        attrs.set(`${norm(spec.name)}|${norm(spec.unit)}`, spec)
        for (const alias of spec.aliases ?? []) attrs.set(`${norm(alias)}|${norm(spec.unit)}`, spec)
      }
      const k = `${norm(entry.commodity)}|${norm(entry.region)}`
      const list = this.byKey.get(k) ?? []
      list.push({ entry, title: normTitle(entry.table), attrs })
      this.byKey.set(k, list)
    }
  }
  match(commodity: string, region: string, title: string, attribute: string, unit: string): Match | null {
    const list = this.byKey.get(`${norm(commodity)}|${norm(region)}`)
    if (!list) return null
    const t = normTitle(title)
    const ak = `${norm(attribute)}|${norm(unit)}`
    for (const e of list) {
      if (e.title !== t) continue
      const spec = e.attrs.get(ak)
      if (spec) return { entry: e.entry, spec }
    }
    return null
  }
}

export interface ParseWasdeOptions {
  /** Keep only rows of these tables / attributes / units (the archives hold ~330k rows; the selection keeps a few thousand). */
  selection?: readonly WasdeSelection[]
}

/**
 * Every numeric row of an OCE WASDE CSV (optionally only the selected ones), labels verbatim.
 * Rows with a blank or non-numeric Value are skipped (withheld cells, never nulls). Throws
 * WasdeFileError when the header lacks a known column, when the file has no data rows, or when a
 * kept row has no parseable ReleaseDate or WasdeNumber — the shapes a reader cannot trust. PURE.
 */
export function parseWasdeCsv(csv: string, opts: ParseWasdeOptions = {}): WasdeRow[] {
  const index = opts.selection ? new SelectionIndex(opts.selection) : null
  const out: WasdeRow[] = []
  let cols: Record<Column, number> | null = null
  let n = 0
  const cell = (row: string[], i: number): string => (i >= 0 ? (row[i] ?? '').trim() : '')
  for (const row of iterCsvRows(csv)) {
    if (!cols) {
      cols = resolveColumns(row.map((h) => h.trim()))
      continue
    }
    n++
    const commodity = cell(row, cols.Commodity)
    const region = cell(row, cols.Region)
    const reportTitle = cell(row, cols.ReportTitle)
    const attribute = cell(row, cols.Attribute)
    const unit = cell(row, cols.Unit)
    if (index && !index.match(commodity, region, reportTitle, attribute, unit)) continue
    const value = parseNumber(cell(row, cols.Value))
    if (value === null) continue
    const releaseDate = toIsoDate(cell(row, cols.ReleaseDate))
    if (!releaseDate || !isCalendarDate(releaseDate)) throw new WasdeFileError(`WASDE CSV: data row ${n} (${commodity} / ${region} / ${attribute}) has no parseable ReleaseDate: ${JSON.stringify(cell(row, cols.ReleaseDate))}`)
    const wasdeNumber = cell(row, cols.WasdeNumber)
    if (!/^\d+$/.test(wasdeNumber)) throw new WasdeFileError(`WASDE CSV: data row ${n} (${commodity} / ${region} / ${attribute}) has no WasdeNumber: ${JSON.stringify(wasdeNumber)}`)
    out.push({
      wasdeNumber,
      reportDate: cell(row, cols.ReportDate),
      reportTitle,
      attribute,
      commodity,
      region,
      marketYear: cell(row, cols.MarketYear),
      projEstFlag: cell(row, cols.ProjEstFlag),
      annualQuarterFlag: cell(row, cols.AnnualQuarterFlag),
      value,
      unit,
      releaseDate,
      releaseTime: cell(row, cols.ReleaseTime),
    })
  }
  if (!cols) throw new WasdeFileError('WASDE CSV: empty file (no header)')
  if (n === 0) throw new WasdeFileError('WASDE CSV: no data rows')
  return out
}

/** 'October 2026' → '2026-10'; null for anything else. PURE. */
export function reportMonthOf(label: string): string | null {
  const m = /^([A-Za-z]+)\s+(\d{4})$/.exec(label.trim())
  if (!m) return null
  const i = MONTH_NAMES.indexOf(m[1].toLowerCase())
  return i < 0 ? null : `${m[2]}-${String(i + 1).padStart(2, '0')}`
}
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

// ---------------------------------------------------------------------------
// Rows → releases (PURE)
// ---------------------------------------------------------------------------

/** A selected balance-sheet row with the fields every release derives from. */
interface Selected {
  row: WasdeRow
  entry: WasdeSelection
  spec: WasdeAttributeSpec
  effectiveDate: string
  pubTimestamp: string
}

/** Rows of the balance sheets only: a matching table / attribute / unit, a marketing-year label, an annual row. */
function selectRows(rows: readonly WasdeRow[], selection: readonly WasdeSelection[]): Selected[] {
  const index = new SelectionIndex(selection)
  const out: Selected[] = []
  for (const row of rows) {
    const m = index.match(row.commodity, row.region, row.reportTitle, row.attribute, row.unit)
    if (!m) continue
    if (!MARKET_YEAR_RE.test(row.marketYear.trim())) continue // reliability tables carry no marketing year
    const aq = norm(row.annualQuarterFlag)
    if (aq !== '' && aq !== 'annual') continue
    if (!isCalendarDate(row.releaseDate)) throw new WasdeFileError(`WASDE: release date ${JSON.stringify(row.releaseDate)} is not a calendar date`)
    out.push({ row, entry: m.entry, spec: m.spec, effectiveDate: marketingYearStart(m.entry.commodity, row.marketYear), pubTimestamp: `${row.releaseDate}T${WASDE_PUB_TIME_UTC}` })
  }
  return out
}

const WORLD_BASIS = 'Aggregate of local marketing years (WASDE table footnote); keyed on the U.S. marketing-year start of the commodity.'

function baseMeta(s: Selected): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    marketYear: s.row.marketYear.trim(),
    projEstFlag: s.row.projEstFlag,
    unit: s.row.unit,
    reportTitle: s.row.reportTitle,
    reportDate: s.row.reportDate,
    releaseTime: s.row.releaseTime,
  }
  if (norm(s.entry.region) !== 'united states') meta.marketYearBasis = WORLD_BASIS
  return meta
}

/** Insert `r` unless an identical (key, effective date, vintage) is already present; a different value for the same cell is untrusted input. */
function addUnique(out: Map<string, ReleaseRow>, r: ReleaseRow, label: string): void {
  const k = `${r.seriesKey}\u0000${r.effectiveDate}\u0000${r.vintage}`
  const prev = out.get(k)
  if (!prev) {
    out.set(k, r)
    return
  }
  if (prev.value !== r.value) throw new WasdeFileError(`WASDE: conflicting values for ${label} ${r.seriesKey} (${r.meta.marketYear as string}, vintage ${r.vintage}): ${prev.value} vs ${r.value}`)
}

/**
 * The selected balance-sheet rows as release rows: source 'wasde', report 'WASDE',
 * series_key 'WASDE:<Commodity>:<Region>:<canonical Attribute>', effective_date = the marketing-year
 * start (marketingYearStart), pub_timestamp = ReleaseDate + 'T17:00:00Z', vintage = WasdeNumber,
 * unit as published, meta { marketYear, projEstFlag, unit, reportTitle, reportDate, releaseTime,
 * attribute (the published label when it differs from the canonical one), marketYearBasis (World
 * rows) }. Rows outside the selection, without a marketing year or non-annual are dropped; two rows
 * of one cell with the same value collapse into one, with different values throw WasdeFileError. PURE.
 */
export function toReleases(rows: readonly WasdeRow[], selection: readonly WasdeSelection[] = WASDE_SELECTION): ReleaseRow[] {
  const out = new Map<string, ReleaseRow>()
  for (const s of selectRows(rows, selection)) {
    const meta = baseMeta(s)
    if (s.row.attribute !== s.spec.name) meta.attribute = s.row.attribute
    addUnique(
      out,
      {
        source: WASDE_SOURCE,
        report: WASDE_REPORT,
        seriesKey: wasdeSeriesKey(s.entry.commodity, s.entry.region, s.spec.name),
        effectiveDate: s.effectiveDate,
        pubTimestamp: s.pubTimestamp,
        vintage: s.row.wasdeNumber,
        value: s.row.value,
        unit: s.row.unit,
        meta,
      },
      'attribute',
    )
  }
  return [...out.values()]
}

/**
 * The derived ratio per (table, vintage, marketing year): numerator / denominator of the entry's
 * stocksToUse definition ('Ending Stocks' / 'Use, Total' for the U.S. tables, / 'Domestic Total'
 * for the world tables), under 'WASDE:<Commodity>:<Region>:StocksToUse', unit 'ratio', meta
 * { marketYear, projEstFlag, numerator, denominator, numeratorValue, denominatorValue, unit (of the
 * operands), … }. A cell whose operands are not both present, or whose denominator is 0, yields no
 * ratio. PURE.
 */
export function stocksToUse(rows: readonly WasdeRow[], selection: readonly WasdeSelection[] = WASDE_SELECTION): ReleaseRow[] {
  const cells = new Map<string, { num?: Selected; den?: Selected }>()
  for (const s of selectRows(rows, selection)) {
    const def = s.entry.stocksToUse
    if (!def) continue
    const isNum = norm(s.spec.name) === norm(def.numerator)
    const isDen = norm(s.spec.name) === norm(def.denominator)
    if (!isNum && !isDen) continue
    const k = `${s.entry.commodity}\u0000${s.entry.region}\u0000${s.row.wasdeNumber}\u0000${s.effectiveDate}`
    const cell = cells.get(k) ?? {}
    if (isNum) cell.num = s
    if (isDen) cell.den = s
    cells.set(k, cell)
  }
  const out = new Map<string, ReleaseRow>()
  for (const { num, den } of cells.values()) {
    if (!num || !den || den.row.value === 0) continue
    const def = num.entry.stocksToUse!
    const meta = { ...baseMeta(num), unit: num.row.unit, numerator: def.numerator, denominator: def.denominator, numeratorValue: num.row.value, denominatorValue: den.row.value }
    addUnique(
      out,
      {
        source: WASDE_SOURCE,
        report: WASDE_REPORT,
        seriesKey: wasdeSeriesKey(num.entry.commodity, num.entry.region, STOCKS_TO_USE),
        effectiveDate: num.effectiveDate,
        pubTimestamp: num.pubTimestamp,
        vintage: num.row.wasdeNumber,
        value: num.row.value / den.row.value,
        unit: 'ratio',
        meta,
      },
      'ratio',
    )
  }
  return [...out.values()]
}

/** toReleases() followed by stocksToUse(): everything one file contributes. PURE. */
export function wasdeReleases(rows: readonly WasdeRow[], selection: readonly WasdeSelection[] = WASDE_SELECTION): ReleaseRow[] {
  return [...toReleases(rows, selection), ...stocksToUse(rows, selection)]
}

/**
 * Selection attributes no row of `rows` carries, as 'Commodity / Region / Attribute' — the labels
 * USDA may have renamed (or a sample that holds a subset). Optional attributes (the 2010–2019
 * farm-price range) are never listed. The job logs them; nothing throws. PURE.
 */
export function missingSelections(rows: readonly WasdeRow[], selection: readonly WasdeSelection[] = WASDE_SELECTION): string[] {
  const seen = new Set<string>()
  for (const s of selectRows(rows, selection)) seen.add(`${s.entry.commodity}\u0000${s.entry.region}\u0000${s.spec.name}`)
  const out: string[] = []
  for (const entry of selection) for (const spec of entry.attributes) if (!spec.optional && !seen.has(`${entry.commodity}\u0000${entry.region}\u0000${spec.name}`)) out.push(`${entry.commodity} / ${entry.region} / ${spec.name}`)
  return out
}

// ---------------------------------------------------------------------------
// Months and URLs (PURE)
// ---------------------------------------------------------------------------

const YM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

function assertMonth(ym: string, what: string): string {
  if (!YM_RE.test(ym)) throw new Error(`${what}: expected a month 'YYYY-MM', got ${JSON.stringify(ym)}`)
  return ym
}

/** 'YYYY-MM' of a Date in UTC. PURE. */
export function monthOfDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** 'YYYY-MM' + k months (k may be negative). PURE. */
export function addMonths(ym: string, k: number): string {
  const m = YM_RE.exec(assertMonth(ym, 'addMonths'))!
  const t = Number(m[1]) * 12 + (Number(m[2]) - 1) + k
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

/** Every month from `from` ('YYYY-MM') through the month of `now` (UTC), inclusive; [] when `from` is later. PURE. */
export function monthsSince(from: string, now: Date): string[] {
  const last = monthOfDate(now)
  const out: string[] = []
  for (let ym = assertMonth(from, 'monthsSince'); ym <= last; ym = addMonths(ym, 1)) out.push(ym)
  return out
}

/** The last calendar day of a month, 'YYYY-MM-DD'. PURE. */
export function lastDayOfMonth(ym: string): string {
  const m = YM_RE.exec(assertMonth(ym, 'lastDayOfMonth'))!
  return `${ym}-${String(new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()).padStart(2, '0')}`
}

/** The monthly CSV URL: wasdeCsvUrl('2026-10') → …/oce-wasde-report-data-2026-10.csv; suffix '-V2' names a re-issue. PURE. */
export function wasdeCsvUrl(month: string, suffix: string = '', template: string = WASDE_CSV_URL): string {
  return template.replace('{YYYY-MM}', `${assertMonth(month, 'wasdeCsvUrl')}${suffix}`)
}

/** An archive URL: the CSV template with the span in place of the month and a .zip extension. PURE. */
export function wasdeArchiveUrl(span: string, template: string = WASDE_CSV_URL): string {
  return template.replace('{YYYY-MM}', span).replace(/\.csv(?=$|\?)/i, '.zip')
}

/** The release-day file: wasdeFileUrl('2026-11', 'xml') → …/wasde1126.xml. PURE. */
export function wasdeFileUrl(month: string, ext: 'xml' | 'txt' | 'pdf' | 'xls', template: string = WASDE_FILE_URL): string {
  const m = YM_RE.exec(assertMonth(month, 'wasdeFileUrl'))!
  return template.replace('{MMYY}', `${m[2]}${m[1].slice(2)}`).replace('{ext}', ext)
}

// ---------------------------------------------------------------------------
// Fetching and storing
// ---------------------------------------------------------------------------

export interface WasdeFetchOpts {
  fetchImpl?: typeof fetch
  /** Override of WASDE_CSV_URL (tests point it at an unthrottled host). */
  csvUrl?: string
  /** Override of WASDE_FILE_URL. */
  fileUrl?: string
}

export interface WasdeCsvFile {
  text: string
  url: string
  /** '' for the original name, '-V2' / '-V3' for a re-issue. */
  suffix: string
}

/**
 * One month's CSV, trying the original name and then the re-issue names while the answer is a 404
 * (NotReleasedError http_404): a re-issue REPLACES the original on usda.gov (2026-05 and 2026-06
 * exist only as -V2), so the first name that answers is the file. Documented limit: a -V2 posted
 * beside a surviving original is not looked for (every observed re-issue removed its original).
 * Any other not-released shape (an apology redirect, a placeholder or HTML body) means the name is
 * right and the file is simply not public: it is thrown at once. Throws the first variant's
 * NotReleasedError when every name is missing; OfflineError, HttpError and network errors pass
 * through.
 */
export async function fetchWasdeCsv(month: string, opts: WasdeFetchOpts = {}): Promise<WasdeCsvFile> {
  let first: unknown = null
  for (const suffix of WASDE_VARIANT_SUFFIXES) {
    const url = wasdeCsvUrl(month, suffix, opts.csvUrl)
    try {
      const res = await procFetch(url, { expect: 'csv', fetchImpl: opts.fetchImpl })
      return { text: textOf(res), url, suffix }
    } catch (e) {
      if (!isNotReleasedError(e)) throw e
      first ??= e
      if (e.reason !== 'http_404') throw e
    }
  }
  throw first as Error
}

export interface WasdeIngestOptions {
  selection?: readonly WasdeSelection[]
  /** For a monthly file: every row's ReportDate must name this month ('YYYY-MM') and all rows one WasdeNumber. */
  expectMonth?: string
  /** Named in errors ('2026-10', '2010-04-to-2015-12'). */
  label?: string
}

export interface WasdeIngestResult {
  /** WasdeNumbers stored, ascending numerically. */
  vintages: string[]
  /** Release dates stored, ascending. */
  releaseDates: string[]
  /** Release rows written (attributes + ratios). */
  rows: number
  /** Selection attributes the file does not carry (missingSelections). */
  missing: string[]
}

/**
 * Parse one OCE file (a monthly CSV or an archive's CSV) with the selection, derive the release
 * rows and the ratios, and store them in ONE transaction (upsertReleases: a re-run updates in
 * place). Throws WasdeFileError — writing nothing — when the file has no selected rows, when a
 * monthly file names another month or several WasdeNumbers, or when the parser cannot trust a row.
 */
export function ingestWasdeCsv(text: string, opts: WasdeIngestOptions = {}): WasdeIngestResult {
  const selection = opts.selection ?? WASDE_SELECTION
  const label = opts.label ?? opts.expectMonth ?? 'file'
  const rows = parseWasdeCsv(text, { selection })
  if (rows.length === 0) throw new WasdeFileError(`WASDE ${label}: no selected rows (the file holds none of the selected tables — labels changed?)`)
  if (opts.expectMonth) {
    const months = new Set(rows.map((r) => reportMonthOf(r.reportDate) ?? r.reportDate))
    if (months.size !== 1 || !months.has(opts.expectMonth)) throw new WasdeFileError(`WASDE ${label}: the file's ReportDate names ${[...months].join(', ')}, not ${opts.expectMonth}`)
    const numbers = new Set(rows.map((r) => r.wasdeNumber))
    if (numbers.size !== 1) throw new WasdeFileError(`WASDE ${label}: a monthly file should hold one WasdeNumber, got ${[...numbers].join(', ')}`)
  }
  const releases = wasdeReleases(rows, selection)
  if (releases.length === 0) throw new WasdeFileError(`WASDE ${label}: the selected rows yield no releases (no marketing-year rows?)`)
  const written = upsertReleases(releases)
  const vintages = [...new Set(releases.map((r) => r.vintage))].sort((x, y) => Number(x) - Number(y))
  const releaseDates = [...new Set(releases.map((r) => r.pubTimestamp.slice(0, 10)))].sort()
  return { vintages, releaseDates, rows: written, missing: missingSelections(rows, selection) }
}

/** Months ('YYYY-MM') that already hold a stored WASDE vintage (by the vintage's pub_timestamp month). */
function storedMonths(): Set<string> {
  return new Set(releaseVintages(WASDE_SOURCE, WASDE_REPORT).map((v) => v.pubTimestamp.slice(0, 7)))
}

const fmt = (n: number): string => n.toLocaleString('en-US')

export interface WasdeBackfillOpts extends WasdeFetchOpts {
  /** First month to cover ('YYYY-MM', default WASDE_BACKFILL_FROM = '2010-04'); an archive is pulled whole when its span reaches it. */
  from?: string
  /** Re-fetch files whose months are already stored (and skip the up-to-date short-circuit). */
  force?: boolean
  /** The clock (tests). */
  now?: Date
  selection?: readonly WasdeSelection[]
}

/**
 * Pull the whole OCE history into proc_releases: the two archives for 2010-04 → 2020-12, then one
 * CSV per month from 2021-01 (or `from`) to the current month, each name tried as the original and
 * the -V2 / -V3 re-issues. A past month (or an archive) with no file under any name is tolerated
 * and listed ('no file'); one the site does not serve today (apology page, placeholder, HTML) is
 * listed apart ('not served today') and looked for again next run; the current month's missing
 * CSV is read against the release calendar as the refresh does ('not released yet (next …)',
 * 'released (… the OCE CSV is not posted yet)'). A file already stored (a vintage stamped in that
 * month; for an archive, its last month) is skipped unless `force`. The walk is skipped entirely
 * ('up to date', no request) only when the three most recent months are stored AND the stored
 * history reaches `from` — the daily refresh keeps the recent months stored, so the first
 * condition alone would never let the archives be pulled — unless `force`. A 403 from usda.gov
 * ends the walk with the cached vintages standing (said in the summary); OfflineError, a file the
 * parser cannot trust (WasdeFileError) and other errors propagate (the job records them; earlier
 * files stay stored, each was one transaction). Returns a one-line summary.
 */
export async function backfillWasde(ctx: JobContext, opts: WasdeBackfillOpts = {}): Promise<string> {
  const now = opts.now ?? new Date()
  const from = assertMonth(opts.from ?? WASDE_BACKFILL_FROM, 'backfillWasde: from')
  const current = monthOfDate(now)
  const stored = storedMonths()
  if (!opts.force) {
    const recent = [current, addMonths(current, -1), addMonths(current, -2)]
    const earliest = [...stored].sort()[0]
    if (recent.every((m) => stored.has(m)) && earliest !== undefined && earliest <= from) {
      const all = releaseVintages(WASDE_SOURCE, WASDE_REPORT)
      return `WASDE backfill: up to date (${all.length} vintages stored, ${all[0]?.vintage ?? '—'} → ${all[all.length - 1]?.vintage ?? '—'}; the last three months are present and the history reaches ${from} — pass force to re-pull)`
    }
  }
  const archives = WASDE_ARCHIVES.filter((ar) => ar.to >= from && ar.from <= current)
  const months = monthsSince(from > WASDE_MONTHLY_FROM ? from : WASDE_MONTHLY_FROM, now)
  const total = archives.length + months.length
  let done = 0
  let files = 0
  let archivesRead = 0
  let rows = 0
  let skippedStored = 0
  const noFile: string[] = []
  const notServed: string[] = []
  const pending: string[] = []
  const reissues: string[] = []
  const vintages = new Set<string>()
  const missingSeen = new Set<string>()
  let refused: string | null = null

  const note = (r: WasdeIngestResult, label: string): void => {
    files++
    rows += r.rows
    r.vintages.forEach((v) => vintages.add(v))
    if (r.missing.length) {
      const fresh = r.missing.filter((m) => !missingSeen.has(m))
      fresh.forEach((m) => missingSeen.add(m))
      if (fresh.length) ctx.log(`WASDE ${label}: ${fresh.length} selected attribute(s) not in the file (skipped): ${fresh.join('; ')}`)
    }
  }
  /** A past month or an archive: a 404 under every name is 'no file'; any other not-released shape is 'not served today' (looked for again next run). */
  const tolerate = (label: string, e: NotReleasedError, noFileLog: string): void => {
    if (e.reason === 'http_404') {
      noFile.push(label)
      ctx.log(noFileLog)
    } else {
      notServed.push(`${label} (${NOT_RELEASED_WORDS[e.reason]})`)
      ctx.log(`WASDE ${label}: not served today (${e.reason})`)
    }
  }

  for (const ar of archives) {
    done++
    if (!opts.force && stored.has(ar.to)) {
      skippedStored++
      continue
    }
    ctx.progress(done / total, `WASDE archive ${ar.span}`)
    try {
      const res = await procFetch(wasdeArchiveUrl(ar.span, opts.csvUrl), { expect: 'zip', fetchImpl: opts.fetchImpl })
      const r = ingestWasdeCsv(csvEntry(res.body, /\.csv$/i), { selection: opts.selection, label: ar.span })
      archivesRead++
      note(r, ar.span)
      ctx.log(`WASDE archive ${ar.span}: ${r.vintages.length} vintages (${r.vintages[0]} → ${r.vintages[r.vintages.length - 1]}), ${fmt(r.rows)} rows`)
    } catch (e) {
      if (isNotReleasedError(e)) {
        tolerate(ar.span, e, `WASDE archive ${ar.span}: no file (${e.reason})`)
        continue
      }
      if (isHttpError(e) && e.status === 403) {
        refused = ar.span
        break
      }
      throw e
    }
  }

  if (!refused) {
    for (const m of months) {
      done++
      if (!opts.force && stored.has(m)) {
        skippedStored++
        continue
      }
      ctx.progress(done / total, `WASDE ${m}`)
      try {
        const f = await fetchWasdeCsv(m, opts)
        const r = ingestWasdeCsv(f.text, { selection: opts.selection, expectMonth: m, label: m })
        if (f.suffix) {
          reissues.push(`${m}${f.suffix}`)
          ctx.log(`WASDE ${m}: re-issue ${f.suffix} used (the original name is gone)`)
        }
        note(r, m)
      } catch (e) {
        if (isNotReleasedError(e)) {
          if (m === current) {
            // The current month may simply not be out yet: the calendar (and the release-day XML) say which.
            const line = await notReleasedMessage(m, now, opts, e.reason)
            pending.push(line)
            ctx.log(`WASDE ${line}`)
          } else tolerate(m, e, `WASDE ${m}: no file under any name (${e.reason})`)
          continue
        }
        if (isHttpError(e) && e.status === 403) {
          refused = m
          break
        }
        throw e
      }
    }
  }

  const sorted = [...vintages].sort((x, y) => Number(x) - Number(y))
  const parts = [
    `${files} file(s) read (${archivesRead} archive, ${files - archivesRead} monthly)`,
    sorted.length ? `${sorted.length} vintages ${sorted[0]} → ${sorted[sorted.length - 1]}` : 'no vintages',
    `${fmt(rows)} rows`,
  ]
  if (skippedStored) parts.push(`${skippedStored} file(s) already stored (skipped)`)
  if (noFile.length) parts.push(`no file: ${noFile.join(', ')}`)
  if (notServed.length) parts.push(`not served today: ${notServed.join(', ')}`)
  parts.push(...pending)
  if (reissues.length) parts.push(`re-issue: ${reissues.join(', ')}`)
  if (missingSeen.size) parts.push(`${missingSeen.size} selected attribute(s) absent from some files (see log)`)
  if (refused) parts.push(`usda.gov refused the request for ${refused} (HTTP 403): walk stopped, the cached vintages stand`)
  return `WASDE backfill: ${parts.join(' · ')}`
}

export interface WasdeRefreshOpts extends WasdeFetchOpts {
  /** The clock (tests). */
  now?: Date
  selection?: readonly WasdeSelection[]
  /** Accepted for the uniform refresh signature (facts §3) and ignored: the refresh always re-pulls the previous and the current month. */
  since?: string
  /** Accepted for the uniform refresh signature and ignored (both months are always re-pulled; backfillWasde is where `force` matters). */
  force?: boolean
}

/**
 * The daily pull: the previous and the current month's CSV (re-issues included, each stored in one
 * transaction) — always both, so a re-issue (-V2) replacing its original weeks after its month is
 * caught; `since` and `force` are accepted for the uniform (ctx, { fetchImpl?, since?, force? })
 * shape and have no effect here. A month whose CSV is not public today is reported against the
 * store and the release calendar (listCalendar usda/WASDE): a month whose vintage is already stored
 * is 'vintage N stored; the CSV … today (nothing re-pulled)'; otherwise, before the scheduled
 * instant, 'not released yet (next …)'; on or after a VERIFIED instant the release-day XML
 * (wasdeMMYY.xml) is probed — present means 'released, the OCE CSV is not posted yet', absent means
 * 'not released yet'. Tentative calendar rows are named but never gate the probe. A file the parser
 * cannot trust (WasdeFileError: another month's ReportDate, two values for one cell, an undatable
 * row) is reported for its month ('file rejected (…)'), nothing of it written, and the other month
 * is still pulled. A 403 from usda.gov degrades to the cached vintages (said in the summary);
 * OfflineError, other HTTP and network errors and anything else propagate. Returns a one-line
 * summary.
 */
export async function refreshWasde(ctx: JobContext, opts: WasdeRefreshOpts = {}): Promise<string> {
  const now = opts.now ?? new Date()
  const current = monthOfDate(now)
  const months = [addMonths(current, -1), current]
  const parts: string[] = []
  for (const [i, m] of months.entries()) {
    ctx.progress(i / months.length, `WASDE ${m}`)
    let file: WasdeCsvFile
    try {
      file = await fetchWasdeCsv(m, opts)
    } catch (e) {
      if (isNotReleasedError(e)) {
        parts.push(await notReleasedMessage(m, now, opts, e.reason))
        continue
      }
      if (isHttpError(e) && e.status === 403) {
        parts.push(`${m}: usda.gov refused the request (HTTP 403) — the cached vintages stand`)
        continue
      }
      throw e
    }
    try {
      const r = ingestWasdeCsv(file.text, { selection: opts.selection, expectMonth: m, label: m })
      if (r.missing.length) ctx.log(`WASDE ${m}: ${r.missing.length} selected attribute(s) not in the file (skipped): ${r.missing.join('; ')}`)
      parts.push(`${m}: vintage ${r.vintages[0]} stored (${fmt(r.rows)} rows${file.suffix ? `, re-issue ${file.suffix}` : ''}${r.missing.length ? `, ${r.missing.length} attribute(s) missing` : ''})`)
    } catch (e) {
      // One month's file problem must not keep the other month's vintage out: report it and go on. Anything else is not a file problem.
      if (!(e instanceof WasdeFileError)) throw e
      const reason = e.message.replace(/^WASDE(?: [^:]*)?: /, '')
      ctx.log(`WASDE ${m}: file rejected — ${reason}`)
      parts.push(`${m}: file rejected (${reason}) — the cached vintages stand`)
    }
  }
  ctx.progress(1)
  return `WASDE: ${parts.join('; ')}`
}

/** The line for a month whose CSV is not public today (see refreshWasde); `reason` is the not-released shape the CSV answered. */
async function notReleasedMessage(month: string, now: Date, opts: WasdeFetchOpts, reason: NotReleasedReason): Promise<string> {
  const have = releaseVintages(WASDE_SOURCE, WASDE_REPORT).filter((v) => v.pubTimestamp.slice(0, 7) === month)
  if (have.length) return `${month}: vintage ${have.map((v) => v.vintage).join(', ')} stored; the CSV ${NOT_RELEASED_WORDS[reason]} today (nothing re-pulled)`
  const rows = listCalendar({ source: 'usda', report: WASDE_REPORT, from: `${month}-01`, to: lastDayOfMonth(month) })
  const verified = rows.find((r) => !r.tentative) ?? null
  const next = verified ?? rows[0] ?? null
  if (!next) return `${month}: not released yet (no calendar row for ${month})`
  const scheduled = `${next.label} ${next.releaseAt}${next.tentative ? ' (tentative)' : ''}`
  if (!verified || Date.parse(verified.releaseAt) > now.getTime()) return `${month}: not released yet (next ${scheduled})`
  const file = wasdeFileUrl(month, 'xml', opts.fileUrl)
  const name = file.slice(file.lastIndexOf('/') + 1)
  try {
    await procFetch(file, { expect: 'xml', fetchImpl: opts.fetchImpl })
    return `${month}: released (${name} is up; the OCE CSV is not posted yet) — scheduled ${scheduled}`
  } catch (e) {
    if (isNotReleasedError(e)) return `${month}: not released yet (scheduled ${scheduled}; ${name} ${NOT_RELEASED_WORDS[e.reason]})`
    if (isHttpError(e) && e.status === 403) return `${month}: not released yet (scheduled ${scheduled}; usda.gov refused the ${name} probe, HTTP 403)`
    throw e
  }
}

const NOT_RELEASED_WORDS: Record<NotReleasedReason, string> = {
  apology_redirect: 'redirects to the apology page',
  placeholder_body: 'answers the placeholder page',
  html_body: 'answers an HTML page',
  http_404: 'is not there (404)',
}

/**
 * The most recent WASDE vintage stored, or the latest one public at `asOf` (a date or an instant;
 * a bare date is the start of that UTC day, so the 17:00Z release of that day is not yet counted):
 * { number: '676', releaseDate: '2026-10-09', pubTimestamp: '2026-10-09T17:00:00Z' }; null when none.
 */
export function latestWasdeVintage(asOf?: string): { number: string; releaseDate: string; pubTimestamp: string } | null {
  const v = latestVintage(WASDE_SOURCE, WASDE_REPORT, asOf)
  return v ? { number: v.vintage, releaseDate: v.pubTimestamp.slice(0, 10), pubTimestamp: v.pubTimestamp } : null
}
