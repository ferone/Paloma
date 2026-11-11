import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import type { JobContext } from '../../jobs/registry.js'
import { NotReleasedError, OfflineError, __resetRateLimitForTests, __setClockForTests } from './http.js'
import { countReleases, readReleases, releaseVintages, upsertReleases } from './repo.js'
import {
  WASDE_ARCHIVES,
  WASDE_BACKFILL_FROM,
  WASDE_CSV_URL,
  WASDE_FILE_URL,
  WASDE_MARKETING_YEAR_START_MONTH,
  WASDE_MONTHLY_FROM,
  WASDE_SELECTION,
  addMonths,
  backfillWasde,
  fetchWasdeCsv,
  ingestWasdeCsv,
  lastDayOfMonth,
  latestWasdeVintage,
  marketingYearStart,
  missingSelections,
  monthOfDate,
  monthsSince,
  parseWasdeCsv,
  refreshWasde,
  reportMonthOf,
  stocksToUse,
  toReleases,
  wasdeArchiveUrl,
  wasdeCsvUrl,
  wasdeFileUrl,
  wasdeReleases,
  wasdeSeriesKey,
} from './wasde.js'

// ---------------------------------------------------------------------------
// Fixtures: the October 2026 sample is cut byte-for-byte from the published file
// (oce-wasde-report-data-2026-10.csv, fetched 2026-11-11) — WASDE-676, released 2026-10-09 —
// plus four trap rows: the "Reliability" rows (no MarketYear), the world-table Corn / United States
// row in metric tons, a quarterly Beef row and a blank-value Rice row. apology.html is USDA's
// please_wait/apology.htm as served on 2026-11-11.
// ---------------------------------------------------------------------------

const fixture = (name: string): string => readFileSync(fileURLToPath(new URL(`./__fixtures__/wasde/${name}`, import.meta.url)), 'utf8')
const OCT = fixture('oce-wasde-report-data-2026-10.sample.csv')
const APOLOGY = fixture('apology.html')

const HEADER = '"WasdeNumber","ReportDate","ReportTitle","Attribute","ReliabilityProjection","Commodity","Region","MarketYear","ProjEstFlag","AnnualQuarterFlag","Value","Unit","ReleaseDate","ReleaseTime","ForecastYear","ForecastMonth"'
const csvOf = (...lines: string[]): string => [HEADER, ...lines].join('\r\n') + '\r\n'

// Published lines of other vintages (byte-for-byte from the OCE files), used as small monthly files.
const MAY_V2 = csvOf(
  '"671","May 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.40","$/bu","2026-05-13","12:00:00.0000000","2026","5"',
  '"671","May 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1957.00","Million Bushels","2026-05-13","12:00:00.0000000","2026","5"',
  '"671","May 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16205.00","Million Bushels","2026-05-13","12:00:00.0000000","2026","5"',
)
const JUL = csvOf(
  '"673","July 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.40","$/bu","2026-07-10","12:00:00.0000000","2026","7"',
  '"673","July 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1790.00","Million Bushels","2026-07-10","12:00:00.0000000","2026","7"',
  '"673","July 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16255.00","Million Bushels","2026-07-10","12:00:00.0000000","2026","7"',
)
const AUG = csvOf(
  '"674","August 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.50","$/bu","2026-08-12","12:00:00.0000000","2026","8"',
  '"674","August 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1653.00","Million Bushels","2026-08-12","12:00:00.0000000","2026","8"',
  '"674","August 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16330.00","Million Bushels","2026-08-12","12:00:00.0000000","2026","8"',
)
// WASDE-675 (September 2026, released 2026-09-11) as the October report prints its "Sep" column.
const SEP = csvOf(
  '"675","September 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.80","$/bu","2026-09-11","12:00:00.0000000","2026","9"',
  '"675","September 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1567.00","Million Bushels","2026-09-11","12:00:00.0000000","2026","9"',
  '"675","September 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16180.00","Million Bushels","2026-09-11","12:00:00.0000000","2026","9"',
)
// WASDE-677 (November 2026, released 2026-11-10 12:00 ET), from oce-wasde-report-data-2026-11.csv.
const NOV = csvOf(
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1758.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16255.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.60","$/bu","2026-11-10","12:00:00.0000000","2026","11"',
)
// The new-crop farm price of WASDE-481 … 587 as the 2010-04-to-2015-12 archive holds it: a High / Low
// range (WASDE-481 in the lower-case spelling, WASDE-500 of November 2011 capitalised) beside the
// point price of the earlier years of the same vintage.
const FARM_PRICE_RANGE = csvOf(
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Avg. farm price - High","","Corn","United States","2009/10","Proj.","Annual","3.70","$/bu","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Avg. farm price - Low","","Corn","United States","2009/10","Proj.","Annual","3.50","$/bu","2010-04-09","08:30:00.0000000","2010","4"',
  '"500","November 2011","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2009/10","","Annual","3.55","$/bu","2011-11-09","08:30:00.0000000","2011","11"',
  '"500","November 2011","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2010/11","Est.","Annual","5.18","$/bu","2011-11-09","08:30:00.0000000","2011","11"',
  '"500","November 2011","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price - High","","Corn","United States","2011/12","Proj.","Annual","7.20","$/bu","2011-11-09","08:30:00.0000000","2011","11"',
  '"500","November 2011","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price - Low","","Corn","United States","2011/12","Proj.","Annual","6.20","$/bu","2011-11-09","08:30:00.0000000","2011","11"',
  '"500","November 2011","U.S. Soybeans and Products Supply and Use (Domestic Measure)","Avg. Farm Price - High","","Meal, Soybean","United States","2011/12","Proj.","Annual","340.00","$/s.t.","2011-11-09","08:30:00.0000000","2011","11"',
  '"500","November 2011","U.S. Soybeans and Products Supply and Use (Domestic Measure)","Avg. Farm Price - Low","","Meal, Soybean","United States","2011/12","Proj.","Annual","310.00","$/s.t.","2011-11-09","08:30:00.0000000","2011","11"',
)
// The 2021 monthly files are unquoted, with 'MM/DD/YYYY' release dates and a bare ReleaseTime: one
// published Corn / United States line each (WASDE-609, 610, 611).
const UNQUOTED_HEADER = 'WasdeNumber,ReportDate,ReportTitle,Attribute,ReliabilityProjection,Commodity,Region,MarketYear,ProjEstFlag,AnnualQuarterFlag,Value,Unit,ReleaseDate,ReleaseTime,ForecastYear,ForecastMonth'
const unquoted = (...lines: string[]): string => [UNQUOTED_HEADER, ...lines].join('\n') + '\n'
const FEB21 = unquoted('609,February 2021,U.S. Feed Grain and Corn Supply and Use,Ending Stocks,,Corn,United States,2020/21,Proj.,Annual,1502,Million Bushels,02/09/2021,12:00:00,2021,2')
const MAR21 = unquoted('610,March 2021,U.S. Feed Grain and Corn Supply and Use,Ending Stocks,,Corn,United States,2020/21,Proj.,Annual,1502,Million Bushels,03/09/2021,12:00:00,2021,3')
const APR21 = unquoted('611,April 2021,U.S. Feed Grain and Corn Supply and Use,Ending Stocks,,Corn,United States,2020/21,Proj.,Annual,1352,Million Bushels,04/09/2021,12:00:00,2021,4')
// WASDE-481 (April 2010, released 8:30 ET) and 482 as the 2010-04-to-2015-12 archive holds them: the
// lower-case spellings and soybean meal's 'Domestic' (renamed 'Domestic Disappearance' at WASDE-506).
const ARCHIVE_2010 = csvOf(
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Avg. farm price","","Corn","United States","2007/08","","Annual","4.20","$/bu","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Ending stocks","","Corn","United States","2007/08","","Annual","1624.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Use, total","","Corn","United States","2007/08","","Annual","12737.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Avg. farm price","","Corn","United States","2008/09","Est.","Annual","4.06","$/bu","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Ending stocks","","Corn","United States","2008/09","Est.","Annual","1673.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Use, total","","Corn","United States","2008/09","Est.","Annual","12056.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Ending stocks","","Corn","United States","2009/10","Proj.","Annual","1899.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Feed Grain and Corn Supply and Use","Use, total","","Corn","United States","2009/10","Proj.","Annual","12915.00","Million Bushels","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Soybeans and Products Supply and Use (Domestic Measure)","Domestic","","Meal, Soybean","United States","2009/10","Proj.","Annual","30400.00","Thousand Short Tons","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Soybeans and Products Supply and Use (Domestic Measure)","Ending stocks","","Meal, Soybean","United States","2009/10","Proj.","Annual","300.00","Thousand Short Tons","2010-04-09","08:30:00.0000000","2010","4"',
  '"481","April 2010","U.S. Soybeans and Products Supply and Use (Domestic Measure)","Use, total","","Meal, Soybean","United States","2009/10","Proj.","Annual","40850.00","Thousand Short Tons","2010-04-09","08:30:00.0000000","2010","4"',
  '"482","May 2010","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2010/11","Proj.","Annual","1818.00","Million Bushels","2010-05-11","08:30:00.0000000","2010","5"',
  '"482","May 2010","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2010/11","Proj.","Annual","13300.00","Million Bushels","2010-05-11","08:30:00.0000000","2010","5"',
)

const CORN_ES = wasdeSeriesKey('Corn', 'United States', 'Ending Stocks')
const CORN_SU = wasdeSeriesKey('Corn', 'United States', 'StocksToUse')

// ---------------------------------------------------------------------------
// Fake network: routes by exact URL on an unthrottled host; every call is recorded.
// ---------------------------------------------------------------------------

const CSV_TPL = 'https://files.example.org/oce-wasde-report-data-{YYYY-MM}.csv'
const FILE_TPL = 'https://files.example.org/wasde{MMYY}.{ext}'
const csvUrl = (month: string, suffix = '') => wasdeCsvUrl(month, suffix, CSV_TPL)

const csv = (text: string) => new Response(text, { status: 200, headers: { 'content-type': 'text/csv' } })
const html = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const notFound = () => html('<html><body>Page not found</body></html>', 404)
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })
const xml = () => new Response('<Report Name="wasde" Report_Month="November 2026"></Report>', { status: 200, headers: { 'content-type': 'application/xml' } })
const zip = (name: string, text: string) => new Response(Buffer.from(zipSync({ [name]: strToU8(text) })), { status: 200, headers: { 'content-type': 'application/zip' } })

function fake(routes: Record<string, () => Response>) {
  const calls: string[] = []
  const f = (async (input: string | URL | Request) => {
    const url = String(input)
    calls.push(url)
    return (routes[url] ?? notFound)()
  }) as unknown as typeof fetch
  return { f, calls }
}

function makeCtx() {
  const logs: string[] = []
  const progress: number[] = []
  const ctx: JobContext = {
    runId: null,
    log: (m) => {
      logs.push(m)
    },
    progress: (fraction) => {
      progress.push(fraction)
    },
  }
  return { ctx, logs, progress }
}

const at = (key: string, availableAt: string) => readReleases(key, { availableAt }).map((r) => [r.effectiveDate, r.vintage, r.value])

beforeEach(() => {
  useTestDb()
  __resetRateLimitForTests()
  __setClockForTests({ sleep: async () => {} })
})

afterEach(() => {
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

// ---------------------------------------------------------------------------

describe('parseWasdeCsv', () => {
  it('reads every numeric row of the published October 2026 sample with its labels verbatim', () => {
    const rows = parseWasdeCsv(OCT)
    // 47 data lines, one with a blank Value (Rice harvested acres) → 46 rows.
    expect(rows).toHaveLength(46)
    const es = rows.find((r) => r.commodity === 'Corn' && r.region === 'United States' && r.attribute === 'Ending Stocks' && r.marketYear === '2026/27' && r.unit === 'Million Bushels')
    expect(es).toMatchObject({
      wasdeNumber: '676',
      reportDate: 'October 2026',
      reportTitle: 'U.S. Feed Grain and Corn Supply and Use',
      projEstFlag: 'Proj.',
      annualQuarterFlag: 'Annual',
      value: 1849,
      releaseDate: '2026-10-09',
      releaseTime: '12:00:00.0000000',
    })
    expect(rows.find((r) => r.attribute === 'Avg. Farm Price' && r.commodity === 'Corn' && r.marketYear === '2026/27')).toMatchObject({ value: 4.7, unit: '$/bu' })
    // Blank values never become rows; the reliability rows (no marketing year) and the quarterly Beef row are parsed as published.
    expect(rows.some((r) => r.attribute === 'Harvested Acres')).toBe(false)
    expect(rows.filter((r) => r.reportTitle.startsWith('Reliability')).map((r) => r.marketYear)).toEqual(['', '', ''])
    expect(rows.find((r) => r.commodity === 'Beef')).toMatchObject({ annualQuarterFlag: 'IV', marketYear: '2025' })
  })

  it('with the selection keeps only the pinned tables, attributes and units', () => {
    const rows = parseWasdeCsv(OCT, { selection: WASDE_SELECTION })
    // Corn 24 (12 attributes for 2026/27, 6 each for the two earlier years) + Wheat 9 + Meal 4 + Soybeans 2 + World corn 2 = 41.
    expect(rows).toHaveLength(41)
    expect(rows.some((r) => r.reportTitle.startsWith('Reliability'))).toBe(false)
    expect(rows.some((r) => r.commodity === 'Beef')).toBe(false)
    // The world table's Corn / United States row (46.97 Million Metric Tons) is another table: not selected under the U.S. entry.
    expect(rows.filter((r) => r.commodity === 'Corn' && r.region === 'United States').every((r) => r.reportTitle === 'U.S. Feed Grain and Corn Supply and Use')).toBe(true)
    expect(rows.filter((r) => r.region === 'World').map((r) => [r.attribute, r.value])).toEqual([
      ['Domestic Total', 1320.47],
      ['Ending Stocks', 280.44],
    ])
  })

  it('throws on a header without the known columns, an empty file and a row it cannot date', () => {
    expect(() => parseWasdeCsv(OCT.replace('"ReleaseDate"', '"Published"'))).toThrow(/header lacks the column\(s\) ReleaseDate/)
    expect(() => parseWasdeCsv('')).toThrow(/empty file/)
    expect(() => parseWasdeCsv(HEADER + '\r\n')).toThrow(/no data rows/)
    expect(() => parseWasdeCsv(MAY_V2.replace('"2026-05-13"', '"May 13, 2026"'))).toThrow(/no parseable ReleaseDate: "May 13, 2026"/)
    expect(() => parseWasdeCsv(MAY_V2.replace('"671"', '""'))).toThrow(/has no WasdeNumber/)
    // The column getter is case / punctuation insensitive, as csv.ts field() is.
    expect(parseWasdeCsv(MAY_V2.replace('"WasdeNumber","ReportDate"', '"wasde_number","Report Date"'))).toHaveLength(3)
  })
})

describe('toReleases', () => {
  it('stamps 17:00Z, keys by the published labels and dates each value by its marketing-year start', () => {
    const rel = toReleases(parseWasdeCsv(OCT))
    expect(rel).toHaveLength(41)
    expect(rel.every((r) => r.source === 'wasde' && r.report === 'WASDE' && r.vintage === '676' && r.pubTimestamp === '2026-10-09T17:00:00Z')).toBe(true)
    const es = rel.filter((r) => r.seriesKey === CORN_ES).sort((x, y) => x.effectiveDate.localeCompare(y.effectiveDate))
    expect(es.map((r) => [r.effectiveDate, r.value, r.meta.marketYear, r.meta.projEstFlag])).toEqual([
      ['2024-09-01', 1551, '2024/25', ''],
      ['2025-09-01', 2095, '2025/26', 'Est.'],
      ['2026-09-01', 1849, '2026/27', 'Proj.'],
    ])
    expect(es[2]).toMatchObject({ unit: 'Million Bushels', meta: { unit: 'Million Bushels', reportTitle: 'U.S. Feed Grain and Corn Supply and Use', reportDate: 'October 2026', releaseTime: '12:00:00.0000000' } })
    expect(es[2].meta).not.toHaveProperty('attribute')
    expect(es[2].meta).not.toHaveProperty('marketYearBasis')
    // Never a bare date, never T00:00Z (the CommodityFutures defect).
    expect(rel.some((r) => r.pubTimestamp.endsWith('T00:00:00Z') || !r.pubTimestamp.includes('T'))).toBe(false)
    // Other tables: wheat begins June 1, soybean meal October 1, soybeans September 1; the world row carries its basis.
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Wheat', 'United States', 'Ending Stocks') && r.meta.marketYear === '2026/27')).toMatchObject({ effectiveDate: '2026-06-01', value: 740 })
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Meal, Soybean', 'United States', 'Ending Stocks'))).toMatchObject({ effectiveDate: '2026-10-01', value: 450, unit: 'Thousand Short Tons' })
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Meal, Soybean', 'United States', 'Avg. Farm Price'))).toMatchObject({ value: 340, unit: '$/s.t.' })
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Oilseed, Soybean', 'United States', 'Ending Stocks'))).toMatchObject({ effectiveDate: '2026-09-01', value: 315 })
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Corn', 'World', 'Ending Stocks'))).toMatchObject({ effectiveDate: '2026-09-01', value: 280.44, unit: 'Million Metric Tons', meta: { marketYearBasis: expect.stringContaining('Aggregate of local marketing years') } })
    // The traps: the metric-ton Corn / United States row, the reliability rows and the Beef row produce nothing.
    expect(rel.some((r) => r.value === 46.97)).toBe(false)
    expect(rel.filter((r) => r.seriesKey === CORN_ES).some((r) => [331, 1187, 18].includes(r.value))).toBe(false)
    expect(rel.some((r) => r.seriesKey.includes('Beef'))).toBe(false)
  })

  it('canonicalises the WASDE-481 spellings and the soybean-meal rename so one series never forks', () => {
    const rel = toReleases(parseWasdeCsv(ARCHIVE_2010))
    expect(rel).toHaveLength(13)
    const keys = new Set(rel.map((r) => r.seriesKey))
    expect(keys).toEqual(
      new Set([
        CORN_ES,
        wasdeSeriesKey('Corn', 'United States', 'Use, Total'),
        wasdeSeriesKey('Corn', 'United States', 'Avg. Farm Price'),
        wasdeSeriesKey('Meal, Soybean', 'United States', 'Domestic Disappearance'),
        wasdeSeriesKey('Meal, Soybean', 'United States', 'Ending Stocks'),
        wasdeSeriesKey('Meal, Soybean', 'United States', 'Use, Total'),
      ]),
    )
    const domestic = rel.find((r) => r.seriesKey.endsWith(':Domestic Disappearance'))
    expect(domestic).toMatchObject({ value: 30400, effectiveDate: '2009-10-01', meta: { attribute: 'Domestic', marketYear: '2009/10' } })
    const es481 = rel.find((r) => r.seriesKey === CORN_ES && r.meta.marketYear === '2009/10')
    expect(es481).toMatchObject({ value: 1899, vintage: '481', effectiveDate: '2009-09-01', pubTimestamp: '2010-04-09T17:00:00Z', meta: { attribute: 'Ending stocks', releaseTime: '08:30:00.0000000' } })
    expect(rel.find((r) => r.vintage === '482' && r.seriesKey === CORN_ES)).toMatchObject({ value: 1818, effectiveDate: '2010-09-01', pubTimestamp: '2010-05-11T17:00:00Z' })
  })

  it('keeps the 2010–2019 new-crop farm-price range as its own High / Low series, with no midpoint invented', () => {
    const rel = toReleases(parseWasdeCsv(FARM_PRICE_RANGE))
    expect(rel).toHaveLength(8)
    const corn = (attribute: string) => rel.filter((r) => r.seriesKey === wasdeSeriesKey('Corn', 'United States', attribute)).map((r) => [r.vintage, r.effectiveDate, r.value])
    expect(corn('Avg. Farm Price')).toEqual([
      ['500', '2009-09-01', 3.55],
      ['500', '2010-09-01', 5.18],
    ])
    expect(corn('Avg. Farm Price - High')).toEqual([
      ['481', '2009-09-01', 3.7],
      ['500', '2011-09-01', 7.2],
    ])
    expect(corn('Avg. Farm Price - Low')).toEqual([
      ['481', '2009-09-01', 3.5],
      ['500', '2011-09-01', 6.2],
    ])
    // The 2010 spelling maps onto the canonical key and is kept in meta; the range year has no point price (nothing invented).
    expect(rel.find((r) => r.vintage === '481' && r.seriesKey.endsWith('- High'))!.meta).toMatchObject({ attribute: 'Avg. farm price - High', marketYear: '2009/10' })
    expect(rel.some((r) => r.seriesKey.endsWith(':Avg. Farm Price') && r.meta.marketYear === '2011/12')).toBe(false)
    expect(rel.find((r) => r.seriesKey === wasdeSeriesKey('Meal, Soybean', 'United States', 'Avg. Farm Price - High'))).toMatchObject({ value: 340, unit: '$/s.t.', effectiveDate: '2011-10-01' })
    // The range attributes are optional: a 2026 file (point prices only) never reports them missing.
    const optional = WASDE_SELECTION.flatMap((e) => e.attributes.filter((x) => x.optional).map((x) => `${e.commodity}:${x.name}:${x.unit}`))
    expect(optional).toEqual([
      'Corn:Avg. Farm Price - High:$/bu',
      'Corn:Avg. Farm Price - Low:$/bu',
      'Wheat:Avg. Farm Price - High:$/bu',
      'Wheat:Avg. Farm Price - Low:$/bu',
      'Meal, Soybean:Avg. Farm Price - High:$/s.t.',
      'Meal, Soybean:Avg. Farm Price - Low:$/s.t.',
      'Oilseed, Soybean:Avg. Farm Price - High:$/bu',
      'Oilseed, Soybean:Avg. Farm Price - Low:$/bu',
    ])
    expect(missingSelections(parseWasdeCsv(OCT)).some((m) => m.includes('Avg. Farm Price -'))).toBe(false)
  })

  it('collapses identical duplicates of one cell and refuses conflicting ones', () => {
    const line = '"676","October 2026","World Wheat Supply and Use","Ending Stocks","","Wheat","World","2026/27","Proj.","Annual","273.25","Million Metric Tons","2026-10-09","12:00:00.0000000","2026","10"'
    expect(toReleases(parseWasdeCsv(csvOf(line, line)))).toHaveLength(1)
    expect(() => toReleases(parseWasdeCsv(csvOf(line, line.replace('"273.25"', '"273.26"'))))).toThrow(/conflicting values for attribute WASDE:Wheat:World:Ending Stocks \(2026\/27, vintage 676\): 273.25 vs 273.26/)
  })
})

describe('stocksToUse', () => {
  it('divides Ending Stocks by the table’s use measure per marketing year, within 1e-9', () => {
    const rows = parseWasdeCsv(OCT)
    const ratios = stocksToUse(rows)
    // Corn 3 marketing years + Wheat 3 + Meal 1 + World corn 1; soybeans carry no Use, Total in the sample.
    expect(ratios).toHaveLength(8)
    const corn = ratios.filter((r) => r.seriesKey === CORN_SU).sort((x, y) => x.effectiveDate.localeCompare(y.effectiveDate))
    expect(corn.map((r) => r.effectiveDate)).toEqual(['2024-09-01', '2025-09-01', '2026-09-01'])
    expect(Math.abs(corn[2].value - 1849 / 16305)).toBeLessThan(1e-9)
    expect(Math.abs(corn[1].value - 2095 / 16451)).toBeLessThan(1e-9)
    expect(corn[2]).toMatchObject({ source: 'wasde', report: 'WASDE', vintage: '676', pubTimestamp: '2026-10-09T17:00:00Z', unit: 'ratio', meta: { marketYear: '2026/27', numerator: 'Ending Stocks', denominator: 'Use, Total', numeratorValue: 1849, denominatorValue: 16305, unit: 'Million Bushels' } })
    const wheat = ratios.find((r) => r.seriesKey === wasdeSeriesKey('Wheat', 'United States', 'StocksToUse') && r.meta.marketYear === '2026/27')
    expect(Math.abs(wheat!.value - 740 / 1859)).toBeLessThan(1e-9)
    const meal = ratios.find((r) => r.seriesKey === wasdeSeriesKey('Meal, Soybean', 'United States', 'StocksToUse'))
    expect(Math.abs(meal!.value - 450 / 66800)).toBeLessThan(1e-9)
    const world = ratios.find((r) => r.seriesKey === wasdeSeriesKey('Corn', 'World', 'StocksToUse'))
    expect(Math.abs(world!.value - 280.44 / 1320.47)).toBeLessThan(1e-9)
    expect(world!.meta).toMatchObject({ denominator: 'Domestic Total', denominatorValue: 1320.47 })
    expect(wasdeReleases(rows)).toHaveLength(41 + 8)
  })

  it('yields nothing for a cell missing an operand or dividing by zero', () => {
    const only = toReleases(parseWasdeCsv(NOV)).length
    expect(only).toBe(3)
    expect(stocksToUse(parseWasdeCsv(NOV.replace(/"Use, Total"/, '"Use, Totals"')))).toEqual([])
    expect(stocksToUse(parseWasdeCsv(NOV.replace('"16255.00"', '"0"')))).toEqual([])
    expect(stocksToUse(parseWasdeCsv(NOV))).toHaveLength(1)
  })
})

describe('selection and helpers', () => {
  it('every selected table has a marketing-year start month and a ratio defined on its own attributes', () => {
    for (const entry of WASDE_SELECTION) {
      expect(WASDE_MARKETING_YEAR_START_MONTH[entry.commodity], entry.commodity).toBeGreaterThan(0)
      const names = entry.attributes.map((x) => x.name)
      expect(names).toContain(entry.stocksToUse!.numerator)
      expect(names).toContain(entry.stocksToUse!.denominator)
    }
    // The sample carries every corn attribute for 2026/27 and a subset of the other tables: 64 selected attributes
    // (the 8 optional farm-price range attributes aside), 23 present.
    const missing = missingSelections(parseWasdeCsv(OCT))
    expect(missing).toHaveLength(41)
    expect(missing).toContain('Wheat / United States / Production')
    expect(missing).toContain('Soybean Meal / World / Ending Stocks')
    expect(missing).not.toContain('Corn / United States / Ending Stocks')
    expect(missing).not.toContain('Corn / United States / Avg. Farm Price')
    expect(missing).not.toContain('Meal, Soybean / United States / Domestic Disappearance')
  })

  it('marketingYearStart follows the footnotes and refuses what it cannot place', () => {
    expect(marketingYearStart('Corn', '2026/27')).toBe('2026-09-01')
    expect(marketingYearStart('Wheat', '2026/27')).toBe('2026-06-01')
    expect(marketingYearStart('Oilseed, Soybean', '2026/27')).toBe('2026-09-01')
    expect(marketingYearStart('Meal, Soybean', '2026/27')).toBe('2026-10-01')
    expect(marketingYearStart('Soybean Meal', '2009/10')).toBe('2009-10-01')
    expect(marketingYearStart('corn', '1999/2000')).toBe('1999-09-01')
    expect(() => marketingYearStart('Sugar', '2026/27')).toThrow(/no marketing-year start month for commodity "Sugar"/)
    expect(() => marketingYearStart('Corn', '2026')).toThrow(/not a marketing-year label/)
    expect(() => marketingYearStart('Corn', '')).toThrow(/not a marketing-year label/)
  })

  it('months and URLs are pure functions of the templates', () => {
    expect(monthOfDate(new Date('2026-11-11T01:00:00Z'))).toBe('2026-11')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-05', -14)).toBe('2025-03')
    expect(monthsSince('2026-09', new Date('2026-11-11T00:00:00Z'))).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(monthsSince('2026-12', new Date('2026-11-11T00:00:00Z'))).toEqual([])
    expect(monthsSince(WASDE_BACKFILL_FROM, new Date('2026-10-15T00:00:00Z'))).toHaveLength(199)
    expect(() => monthsSince('2026-13', new Date())).toThrow(/expected a month/)
    expect(lastDayOfMonth('2026-02')).toBe('2026-02-28')
    expect(lastDayOfMonth('2028-02')).toBe('2028-02-29')
    expect(lastDayOfMonth('2026-11')).toBe('2026-11-30')
    expect(reportMonthOf('October 2026')).toBe('2026-10')
    expect(reportMonthOf(' january 2010 ')).toBe('2010-01')
    expect(reportMonthOf('Oct 2026')).toBeNull()
    expect(reportMonthOf('2026-10')).toBeNull()
    expect(wasdeCsvUrl('2026-10')).toBe('https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-10.csv')
    expect(wasdeCsvUrl('2026-05', '-V2')).toBe('https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-05-V2.csv')
    expect(wasdeArchiveUrl(WASDE_ARCHIVES[0].span)).toBe('https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2010-04-to-2015-12.zip')
    expect(wasdeFileUrl('2026-11', 'xml')).toBe('https://www.usda.gov/oce/commodity/wasde/wasde1126.xml')
    expect(wasdeFileUrl('2026-10', 'txt', FILE_TPL)).toBe('https://files.example.org/wasde1026.txt')
    expect(WASDE_CSV_URL).toContain('{YYYY-MM}')
    expect(WASDE_FILE_URL).toContain('{MMYY}')
    expect(WASDE_MONTHLY_FROM).toBe('2021-01')
    expect(WASDE_ARCHIVES.map((ar) => [ar.from, ar.to])).toEqual([
      ['2010-04', '2015-12'],
      ['2016-01', '2020-12'],
    ])
    expect(wasdeSeriesKey('Meal, Soybean', 'United States', 'Use, Total')).toBe('WASDE:Meal, Soybean:United States:Use, Total')
  })
})

describe('fetchWasdeCsv', () => {
  it('the apology body (200) and the apology redirect (302) are NotReleasedError at the first name — no re-issue is tried', async () => {
    const body = fake({ [csvUrl('2026-11')]: () => html(APOLOGY) })
    const e1 = await fetchWasdeCsv('2026-11', { fetchImpl: body.f, csvUrl: CSV_TPL }).catch((e: unknown) => e)
    expect(e1).toBeInstanceOf(NotReleasedError)
    expect((e1 as NotReleasedError).reason).toBe('placeholder_body')
    expect(body.calls).toHaveLength(1)

    const redir = fake({ [csvUrl('2026-11')]: () => redirect('https://www.usda.gov/please_wait/apology.htm') })
    const e2 = await fetchWasdeCsv('2026-11', { fetchImpl: redir.f, csvUrl: CSV_TPL }).catch((e: unknown) => e)
    expect((e2 as NotReleasedError).reason).toBe('apology_redirect')
    expect(redir.calls).toHaveLength(1)
  })

  it('a 404 moves to the -V2 and -V3 names; when all are missing the first name’s 404 is thrown', async () => {
    const { f, calls } = fake({ [csvUrl('2026-05', '-V2')]: () => csv(MAY_V2) })
    const file = await fetchWasdeCsv('2026-05', { fetchImpl: f, csvUrl: CSV_TPL })
    expect(file).toMatchObject({ suffix: '-V2', url: csvUrl('2026-05', '-V2') })
    expect(file.text).toBe(MAY_V2)
    expect(calls).toEqual([csvUrl('2026-05'), csvUrl('2026-05', '-V2')])

    const none = fake({})
    const err = await fetchWasdeCsv('2026-06', { fetchImpl: none.f, csvUrl: CSV_TPL }).catch((e: unknown) => e)
    expect((err as NotReleasedError).reason).toBe('http_404')
    expect((err as NotReleasedError).url).toBe(csvUrl('2026-06'))
    expect(none.calls).toEqual([csvUrl('2026-06'), csvUrl('2026-06', '-V2'), csvUrl('2026-06', '-V3')])

    // Documented limit: a re-issue is looked for only when the original name is gone (every observed
    // re-issue replaced its original); a -V2 posted beside a surviving original is not seen.
    const both = fake({ [csvUrl('2026-05')]: () => csv(JUL), [csvUrl('2026-05', '-V2')]: () => csv(MAY_V2) })
    expect(await fetchWasdeCsv('2026-05', { fetchImpl: both.f, csvUrl: CSV_TPL })).toMatchObject({ suffix: '', text: JUL })
    expect(both.calls).toEqual([csvUrl('2026-05')])
  })
})

describe('ingestWasdeCsv and the leakage contract', () => {
  it('stores one vintage per file and reports what it wrote', () => {
    const r = ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    // 41 attribute rows + 8 ratios.
    expect(r).toMatchObject({ vintages: ['676'], releaseDates: ['2026-10-09'], rows: 49 })
    expect(r.missing).toHaveLength(41)
    expect(r.missing).toContain('Wheat / United States / Production')
    expect(countReleases('wasde', 'WASDE')).toBe(49)
    // A re-run of the same vintage updates in place.
    expect(ingestWasdeCsv(OCT, { expectMonth: '2026-10' }).rows).toBe(49)
    expect(countReleases('wasde')).toBe(49)
  })

  it('refuses a monthly file naming another month, several vintages in a monthly file, and a file without the selected tables', () => {
    expect(() => ingestWasdeCsv(OCT, { expectMonth: '2026-09' })).toThrow(/WASDE 2026-09: the file's ReportDate names 2026-10, not 2026-09/)
    expect(() => ingestWasdeCsv(ARCHIVE_2010, { expectMonth: '2010-04' })).toThrow(/names 2010-04, 2010-05, not 2010-04/)
    expect(() => ingestWasdeCsv(csvOf(OCT.split(/\r?\n/)[47]), { label: 'beef' })).toThrow(/WASDE beef: no selected rows/)
    expect(countReleases('wasde')).toBe(0)
  })

  it('two vintages of one attribute coexist; a later vintage is invisible before its 17:00Z stamp and visible from it', () => {
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    ingestWasdeCsv(NOV, { expectMonth: '2026-11' })
    expect(readReleases(CORN_ES).map((r) => [r.effectiveDate, r.vintage, r.value])).toEqual([
      ['2024-09-01', '676', 1551],
      ['2025-09-01', '676', 2095],
      ['2026-09-01', '676', 1849],
      ['2026-09-01', '677', 1758],
    ])
    expect(at(CORN_ES, '2026-10-09T16:00:00Z')).toEqual([])
    expect(at(CORN_ES, '2026-10-09T17:00:00Z')).toEqual([
      ['2024-09-01', '676', 1551],
      ['2025-09-01', '676', 2095],
      ['2026-09-01', '676', 1849],
    ])
    expect(at(CORN_ES, '2026-11-10T16:59:59Z')).toEqual([
      ['2024-09-01', '676', 1551],
      ['2025-09-01', '676', 2095],
      ['2026-09-01', '676', 1849],
    ])
    // At the November stamp the new-crop row (the greatest effective date) is WASDE-677's; the other years keep October's.
    expect(at(CORN_ES, '2026-11-10T17:00:00Z')).toEqual([
      ['2024-09-01', '676', 1551],
      ['2025-09-01', '676', 2095],
      ['2026-09-01', '677', 1758],
    ])
    // A bare date is the start of that UTC day: the 17:00Z release of 10 November is not yet visible on '2026-11-10'.
    expect(at(CORN_ES, '2026-11-10').map((r) => r[1])).toEqual(['676', '676', '676'])
    expect(at(CORN_ES, '2026-11-11').map((r) => r[1])).toEqual(['676', '676', '677'])
    expect(readReleases(CORN_ES, { vintage: '677' }).map((r) => r.value)).toEqual([1758])
    const su = readReleases(CORN_SU, { availableAt: '2026-11-11' }).find((r) => r.effectiveDate === '2026-09-01')!
    expect(su.vintage).toBe('677')
    expect(Math.abs(su.value - 1758 / 16255)).toBeLessThan(1e-9)
  })

  it('latestWasdeVintage follows the as-of cut', () => {
    expect(latestWasdeVintage()).toBeNull()
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    expect(latestWasdeVintage()).toEqual({ number: '676', releaseDate: '2026-10-09', pubTimestamp: '2026-10-09T17:00:00Z' })
    expect(latestWasdeVintage('2026-10-09T16:59:59Z')).toBeNull()
    expect(latestWasdeVintage('2026-10-09')).toBeNull()
    expect(latestWasdeVintage('2026-10-09T17:00:00Z')).toMatchObject({ number: '676' })
    ingestWasdeCsv(NOV, { expectMonth: '2026-11' })
    expect(latestWasdeVintage()).toMatchObject({ number: '677', releaseDate: '2026-11-10' })
    expect(latestWasdeVintage('2026-11-10T16:00:00Z')).toMatchObject({ number: '676' })
    expect(latestWasdeVintage('2026-11-11T01:00:00+08:00')).toMatchObject({ number: '677' })
  })
})

describe('backfillWasde', () => {
  const NOW = new Date('2026-10-15T00:00:00Z')
  const monthly = () =>
    fake({
      [csvUrl('2026-05', '-V2')]: () => csv(MAY_V2),
      [csvUrl('2026-07')]: () => csv(JUL),
      [csvUrl('2026-08')]: () => csv(AUG),
      [csvUrl('2026-09')]: () => csv(SEP),
      [csvUrl('2026-10')]: () => csv(OCT),
    })

  it('walks the months, uses the -V2 re-issue, tolerates a month with no file and lists it, then is up to date', async () => {
    const { f, calls } = monthly()
    const { ctx, logs, progress } = makeCtx()
    const summary = await backfillWasde(ctx, { from: '2026-05', now: NOW, fetchImpl: f, csvUrl: CSV_TPL, fileUrl: FILE_TPL })
    expect(summary).toContain('WASDE backfill: 5 file(s) read (0 archive, 5 monthly)')
    expect(summary).toContain('5 vintages 671 → 676')
    // 49 rows from the October sample + 4 (three attributes and one ratio) from each of the four small files.
    expect(summary).toContain('65 rows')
    expect(summary).toContain('no file: 2026-06')
    expect(summary).toContain('re-issue: 2026-05-V2')
    expect(summary).toContain('selected attribute(s) absent from some files')
    expect(summary).not.toContain('403')
    expect(calls).toEqual([
      csvUrl('2026-05'),
      csvUrl('2026-05', '-V2'),
      csvUrl('2026-06'),
      csvUrl('2026-06', '-V2'),
      csvUrl('2026-06', '-V3'),
      csvUrl('2026-07'),
      csvUrl('2026-08'),
      csvUrl('2026-09'),
      csvUrl('2026-10'),
    ])
    expect(calls.some((u) => u.endsWith('.zip'))).toBe(false)
    expect(releaseVintages('wasde', 'WASDE').map((v) => [v.vintage, v.pubTimestamp])).toEqual([
      ['671', '2026-05-13T17:00:00Z'],
      ['673', '2026-07-10T17:00:00Z'],
      ['674', '2026-08-12T17:00:00Z'],
      ['675', '2026-09-11T17:00:00Z'],
      ['676', '2026-10-09T17:00:00Z'],
    ])
    expect(countReleases('wasde')).toBe(65)
    expect(logs.some((l) => l.includes('WASDE 2026-06: no file under any name (http_404)'))).toBe(true)
    expect(logs.some((l) => l.includes('WASDE 2026-05: re-issue -V2 used'))).toBe(true)
    expect(logs.some((l) => l.includes('selected attribute(s) not in the file'))).toBe(true)
    expect(progress.length).toBeGreaterThan(0)
    // The revision history of the new-crop ending stocks across the stored vintages (every vintage, no cut).
    expect(readReleases(CORN_ES, { from: '2026-09-01' }).map((r) => [r.vintage, r.value])).toEqual([
      ['671', 1957],
      ['673', 1790],
      ['674', 1653],
      ['675', 1567],
      ['676', 1849],
    ])

    // The three most recent months are stored: the next run makes no request.
    const again = await backfillWasde(makeCtx().ctx, { from: '2026-05', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })
    expect(again).toMatch(/^WASDE backfill: up to date \(5 vintages stored, 671 → 676/)
    expect(calls).toHaveLength(9)

    // force re-pulls every month; the upserts leave the counts unchanged.
    const forced = await backfillWasde(makeCtx().ctx, { from: '2026-05', now: NOW, fetchImpl: f, csvUrl: CSV_TPL, force: true })
    expect(forced).toContain('5 file(s) read')
    expect(calls).toHaveLength(18)
    expect(countReleases('wasde')).toBe(65)
  })

  it('pulls the earlier history when the recent months are stored but the history does not reach `from`', async () => {
    // The daily refresh has run for a month: September, October and November are stored, nothing earlier.
    ingestWasdeCsv(SEP, { expectMonth: '2026-09' })
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    ingestWasdeCsv(NOV, { expectMonth: '2026-11' })
    const now = new Date('2026-11-15T00:00:00Z')
    const { f, calls } = monthly()
    const summary = await backfillWasde(makeCtx().ctx, { from: '2026-05', now, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).not.toContain('up to date')
    expect(summary).toContain('3 file(s) read (0 archive, 3 monthly)')
    expect(summary).toContain('3 vintages 671 → 674')
    expect(summary).toContain('3 file(s) already stored (skipped)')
    expect(summary).toContain('no file: 2026-06')
    expect(calls).toEqual([csvUrl('2026-05'), csvUrl('2026-05', '-V2'), csvUrl('2026-06'), csvUrl('2026-06', '-V2'), csvUrl('2026-06', '-V3'), csvUrl('2026-07'), csvUrl('2026-08')])
    expect(releaseVintages('wasde').map((v) => v.vintage)).toEqual(['671', '673', '674', '675', '676', '677'])

    // Now the history reaches `from`: the next run is up to date without a request.
    const again = await backfillWasde(makeCtx().ctx, { from: '2026-05', now, fetchImpl: f, csvUrl: CSV_TPL })
    expect(again).toMatch(/^WASDE backfill: up to date \(6 vintages stored, 671 → 677; the last three months are present and the history reaches 2026-05/)
    expect(calls).toHaveLength(7)
  })

  it('with the default `from`, three stored recent months do not keep the archives from being pulled', async () => {
    ingestWasdeCsv(FEB21, { expectMonth: '2021-02' })
    ingestWasdeCsv(MAR21, { expectMonth: '2021-03' })
    ingestWasdeCsv(APR21, { expectMonth: '2021-04' })
    expect(releaseVintages('wasde').map((v) => [v.vintage, v.pubTimestamp])).toEqual([
      ['609', '2021-02-09T17:00:00Z'],
      ['610', '2021-03-09T17:00:00Z'],
      ['611', '2021-04-09T17:00:00Z'],
    ])
    const now = new Date('2021-04-15T00:00:00Z')
    const name = `oce-wasde-report-data-${WASDE_ARCHIVES[0].span}.csv`
    const { f, calls } = fake({ [wasdeArchiveUrl(WASDE_ARCHIVES[0].span, CSV_TPL)]: () => zip(name, ARCHIVE_2010) })
    const summary = await backfillWasde(makeCtx().ctx, { now, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).not.toContain('up to date')
    expect(summary).toContain('1 file(s) read (1 archive, 0 monthly)')
    expect(summary).toContain('2 vintages 481 → 482')
    expect(summary).toContain('3 file(s) already stored (skipped)')
    expect(summary).toContain(`no file: ${WASDE_ARCHIVES[1].span}, 2021-01`)
    // Both archives, then the three names of 2021-01; the stored months are never requested.
    expect(calls.slice(0, 2)).toEqual([wasdeArchiveUrl(WASDE_ARCHIVES[0].span, CSV_TPL), wasdeArchiveUrl(WASDE_ARCHIVES[1].span, CSV_TPL)])
    expect(calls).toHaveLength(5)
    expect(readReleases(CORN_ES, { vintage: '481' })).toHaveLength(3)

    // The history reaches 2010-04 now: the next run is up to date. (The missing second archive and 2021-01 are only looked for again with force.)
    expect(await backfillWasde(makeCtx().ctx, { now, fetchImpl: f, csvUrl: CSV_TPL })).toMatch(/^WASDE backfill: up to date \(5 vintages stored, 481 → 611/)
    expect(calls).toHaveLength(5)
  })

  it('the current month before its release is read against the calendar, not listed as a missing file', async () => {
    const { f, calls } = fake({ [csvUrl('2026-10')]: () => csv(OCT) })
    const { ctx, logs } = makeCtx()
    const summary = await backfillWasde(ctx, { from: '2026-10', now: new Date('2026-11-05T12:00:00Z'), fetchImpl: f, csvUrl: CSV_TPL, fileUrl: FILE_TPL })
    expect(summary).toContain('1 file(s) read (0 archive, 1 monthly)')
    expect(summary).toContain('2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')
    expect(summary).not.toContain('no file')
    expect(calls).toEqual([csvUrl('2026-10'), csvUrl('2026-11'), csvUrl('2026-11', '-V2'), csvUrl('2026-11', '-V3')])
    expect(logs).toContain('WASDE 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')

    // After the verified instant the release-day XML decides, as in the refresh.
    const up = fake({ [wasdeFileUrl('2026-11', 'xml', FILE_TPL)]: () => xml() })
    const s2 = await backfillWasde(makeCtx().ctx, { from: '2026-10', now: new Date('2026-11-10T18:00:00Z'), fetchImpl: up.f, csvUrl: CSV_TPL, fileUrl: FILE_TPL })
    expect(s2).toContain('1 file(s) already stored (skipped)')
    expect(s2).toContain('2026-11: released (wasde1126.xml is up; the OCE CSV is not posted yet) — scheduled WASDE-677 2026-11-10T17:00:00Z')
    expect(up.calls).toEqual([csvUrl('2026-11'), csvUrl('2026-11', '-V2'), csvUrl('2026-11', '-V3'), wasdeFileUrl('2026-11', 'xml', FILE_TPL)])
  })

  it('a past month the site does not serve today is listed apart from a month with no file', async () => {
    const { f } = fake({ [csvUrl('2026-09')]: () => redirect('https://www.usda.gov/please_wait/apology.htm'), [csvUrl('2026-10')]: () => csv(OCT) })
    const { ctx, logs } = makeCtx()
    const summary = await backfillWasde(ctx, { from: '2026-08', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).toContain('no file: 2026-08')
    expect(summary).toContain('not served today: 2026-09 (redirects to the apology page)')
    expect(summary).toContain('1 file(s) read')
    expect(logs).toContain('WASDE 2026-09: not served today (apology_redirect)')
    expect(countReleases('wasde')).toBe(49)
  })

  it('skips months already stored when the recent ones are missing, instead of re-pulling them', async () => {
    ingestWasdeCsv(JUL, { expectMonth: '2026-07' })
    ingestWasdeCsv(AUG, { expectMonth: '2026-08' })
    const { f, calls } = monthly()
    const summary = await backfillWasde(makeCtx().ctx, { from: '2026-07', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).toContain('2 file(s) read (0 archive, 2 monthly)')
    expect(summary).toContain('2 file(s) already stored (skipped)')
    expect(calls).toEqual([csvUrl('2026-09'), csvUrl('2026-10')])
  })

  it('reads the archive for the pre-2021 history, canonicalising the 2010 labels and stamping 17:00Z', async () => {
    const now = new Date('2010-06-15T00:00:00Z')
    const name = `oce-wasde-report-data-${WASDE_ARCHIVES[0].span}.csv`
    const { f, calls } = fake({ [wasdeArchiveUrl(WASDE_ARCHIVES[0].span, CSV_TPL)]: () => zip(name, ARCHIVE_2010) })
    const { ctx, logs } = makeCtx()
    const summary = await backfillWasde(ctx, { now, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).toContain('1 file(s) read (1 archive, 0 monthly)')
    expect(summary).toContain('2 vintages 481 → 482')
    // 13 attribute rows + 5 ratios (corn 481 × 3 marketing years, meal 481, corn 482).
    expect(summary).toContain('18 rows')
    expect(calls).toEqual([wasdeArchiveUrl(WASDE_ARCHIVES[0].span, CSV_TPL)])
    expect(logs.some((l) => l.startsWith(`WASDE archive ${WASDE_ARCHIVES[0].span}: 2 vintages (481 → 482)`))).toBe(true)
    expect(releaseVintages('wasde').map((v) => [v.vintage, v.pubTimestamp, v.rows])).toEqual([
      ['481', '2010-04-09T17:00:00Z', 15],
      ['482', '2010-05-11T17:00:00Z', 3],
    ])
    expect(readReleases(CORN_ES, { vintage: '481' }).map((r) => [r.effectiveDate, r.value])).toEqual([
      ['2007-09-01', 1624],
      ['2008-09-01', 1673],
      ['2009-09-01', 1899],
    ])
    expect(readReleases(wasdeSeriesKey('Meal, Soybean', 'United States', 'Domestic Disappearance'))).toHaveLength(1)
    expect(readReleases(wasdeSeriesKey('Meal, Soybean', 'United States', 'Domestic'))).toEqual([])
    const su = readReleases(CORN_SU, { vintage: '482' })[0]
    expect(Math.abs(su.value - 1818 / 13300)).toBeLessThan(1e-9)

    // Without its last month stored the archive would be pulled again; once 2015-12 is stored it is skipped.
    upsertReleases([{ source: 'wasde', report: 'WASDE', seriesKey: CORN_ES, effectiveDate: '2015-09-01', pubTimestamp: '2015-12-09T17:00:00Z', vintage: '548', value: 1785, unit: 'Million Bushels', meta: {} }])
    const skipped = await backfillWasde(makeCtx().ctx, { now, fetchImpl: f, csvUrl: CSV_TPL })
    expect(skipped).toContain('0 file(s) read')
    expect(skipped).toContain('1 file(s) already stored (skipped)')
    expect(calls).toHaveLength(1)
  })

  it('a missing archive is tolerated like a missing month', async () => {
    const { f } = fake({})
    const summary = await backfillWasde(makeCtx().ctx, { now: new Date('2010-06-15T00:00:00Z'), fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).toContain(`no file: ${WASDE_ARCHIVES[0].span}`)
    expect(summary).toContain('no vintages')
  })

  it('a 403 from the host ends the walk with the cached vintages standing, never a throw', async () => {
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    const { f, calls } = fake({ [csvUrl('2026-08')]: () => html('<html>Access denied</html>', 403) })
    const summary = await backfillWasde(makeCtx().ctx, { from: '2026-08', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })
    expect(summary).toContain('usda.gov refused the request for 2026-08 (HTTP 403): walk stopped, the cached vintages stand')
    expect(calls).toEqual([csvUrl('2026-08')])
    expect(countReleases('wasde')).toBe(49)
  })

  it('a file that cannot be trusted makes the run fail and writes nothing of that file', async () => {
    const { f } = fake({ [csvUrl('2026-09')]: () => csv(OCT) })
    await expect(backfillWasde(makeCtx().ctx, { from: '2026-09', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })).rejects.toThrow(/WASDE 2026-09: the file's ReportDate names 2026-10, not 2026-09/)
    expect(countReleases('wasde')).toBe(0)
  })

  it('propagates OfflineError before any request when OFFLINE=1', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = monthly()
    await expect(backfillWasde(makeCtx().ctx, { from: '2026-09', now: NOW, fetchImpl: f, csvUrl: CSV_TPL })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toEqual([])
  })
})

describe('refreshWasde', () => {
  const opts = (f: typeof fetch, now: string) => ({ fetchImpl: f, now: new Date(now), csvUrl: CSV_TPL, fileUrl: FILE_TPL })
  const xmlUrl = (month: string) => wasdeFileUrl(month, 'xml', FILE_TPL)

  it('stores the previous month and, before the scheduled instant, names the next release without probing the XML', async () => {
    const { f, calls } = fake({ [csvUrl('2026-10')]: () => csv(OCT) })
    const summary = await refreshWasde(makeCtx().ctx, opts(f, '2026-11-09T12:00:00Z'))
    expect(summary).toBe('WASDE: 2026-10: vintage 676 stored (49 rows, 41 attribute(s) missing); 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')
    expect(calls).toEqual([csvUrl('2026-10'), csvUrl('2026-11'), csvUrl('2026-11', '-V2'), csvUrl('2026-11', '-V3')])
    expect(latestWasdeVintage()).toMatchObject({ number: '676' })
  })

  it('on or after a verified release instant probes the XML: an apology means not released, a body means released with the CSV pending', async () => {
    const apology = fake({ [csvUrl('2026-10')]: () => csv(OCT), [xmlUrl('2026-11')]: () => redirect('https://www.usda.gov/please_wait/apology.htm') })
    const s1 = await refreshWasde(makeCtx().ctx, opts(apology.f, '2026-11-10T18:00:00Z'))
    expect(s1).toContain('2026-11: not released yet (scheduled WASDE-677 2026-11-10T17:00:00Z; wasde1126.xml redirects to the apology page)')
    expect(apology.calls.at(-1)).toBe(xmlUrl('2026-11'))

    const released = fake({ [csvUrl('2026-10')]: () => csv(OCT), [xmlUrl('2026-11')]: () => xml() })
    const s2 = await refreshWasde(makeCtx().ctx, opts(released.f, '2026-11-10T17:00:00Z'))
    expect(s2).toContain('2026-11: released (wasde1126.xml is up; the OCE CSV is not posted yet) — scheduled WASDE-677 2026-11-10T17:00:00Z')

    const gone = fake({ [csvUrl('2026-10')]: () => csv(OCT), [xmlUrl('2026-11')]: () => html(APOLOGY) })
    const s3 = await refreshWasde(makeCtx().ctx, opts(gone.f, '2026-11-10T18:00:00Z'))
    expect(s3).toContain('wasde1126.xml answers the placeholder page')
  })

  it('once the CSV is posted the current month is stored like any other (since / force of the uniform signature are accepted)', async () => {
    const { f } = fake({ [csvUrl('2026-10')]: () => csv(OCT), [csvUrl('2026-11')]: () => csv(NOV) })
    const summary = await refreshWasde(makeCtx().ctx, { ...opts(f, '2026-11-11T09:00:00Z'), since: '2026-01-01', force: true })
    expect(summary).toContain('2026-11: vintage 677 stored (4 rows')
    expect(latestWasdeVintage()).toEqual({ number: '677', releaseDate: '2026-11-10', pubTimestamp: '2026-11-10T17:00:00Z' })
  })

  it('a tentative calendar row is named but never gates the probe; a month without a row says so', async () => {
    const { f, calls } = fake({})
    const s1 = await refreshWasde(makeCtx().ctx, opts(f, '2027-01-13T12:00:00Z'))
    expect(s1).toContain('2026-12: not released yet (scheduled WASDE-678 2026-12-10T17:00:00Z; wasde1226.xml is not there (404))')
    expect(s1).toContain('2027-01: not released yet (next WASDE (January 2027) 2027-01-12T17:00:00Z (tentative))')
    expect(calls).toContain(xmlUrl('2026-12'))
    expect(calls).not.toContain(xmlUrl('2027-01'))

    const s2 = await refreshWasde(makeCtx().ctx, opts(f, '2026-02-15T12:00:00Z'))
    expect(s2).toBe('WASDE: 2026-01: not released yet (no calendar row for 2026-01); 2026-02: not released yet (no calendar row for 2026-02)')
  })

  it('a 403 degrades to the cached vintages; OFFLINE=1 propagates OfflineError before any request', async () => {
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    const refused = fake({ [csvUrl('2026-10')]: () => html('denied', 403), [csvUrl('2026-11')]: () => html('denied', 403) })
    const summary = await refreshWasde(makeCtx().ctx, opts(refused.f, '2026-11-11T09:00:00Z'))
    expect(summary).toBe('WASDE: 2026-10: usda.gov refused the request (HTTP 403) — the cached vintages stand; 2026-11: usda.gov refused the request (HTTP 403) — the cached vintages stand')
    expect(countReleases('wasde')).toBe(49)

    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fake({})
    await expect(refreshWasde(makeCtx().ctx, opts(f, '2026-11-11T09:00:00Z'))).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toEqual([])
  })

  it('a file the parser rejects is reported for its month; the other month is still pulled and stored', async () => {
    // October's file with one extra, conflicting Ending Stocks line (1850 beside the published 1849); November is sound.
    const conflict = OCT.trimEnd() + '\r\n' + '"676","October 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1850.00","Million Bushels","2026-10-09","12:00:00.0000000","2026","10"' + '\r\n'
    const { f, calls } = fake({ [csvUrl('2026-10')]: () => csv(conflict), [csvUrl('2026-11')]: () => csv(NOV) })
    const { ctx, logs } = makeCtx()
    const summary = await refreshWasde(ctx, opts(f, '2026-11-11T09:00:00Z'))
    expect(summary).toBe(
      'WASDE: 2026-10: file rejected (conflicting values for attribute WASDE:Corn:United States:Ending Stocks (2026/27, vintage 676): 1849 vs 1850) — the cached vintages stand; 2026-11: vintage 677 stored (4 rows, 61 attribute(s) missing)',
    )
    expect(calls).toEqual([csvUrl('2026-10'), csvUrl('2026-11')])
    expect(countReleases('wasde')).toBe(4)
    expect(logs).toContain('WASDE 2026-10: file rejected — conflicting values for attribute WASDE:Corn:United States:Ending Stocks (2026/27, vintage 676): 1849 vs 1850')

    // A monthly file naming another month is rejected the same way, nothing of it written.
    const mislabeled = fake({ [csvUrl('2026-10')]: () => csv(NOV), [csvUrl('2026-11')]: () => csv(NOV) })
    const s2 = await refreshWasde(makeCtx().ctx, opts(mislabeled.f, '2026-11-11T09:00:00Z'))
    expect(s2).toContain("2026-10: file rejected (the file's ReportDate names 2026-11, not 2026-10) — the cached vintages stand")
    expect(s2).toContain('2026-11: vintage 677 stored')
    expect(readReleases(CORN_ES, { vintage: '677' })).toHaveLength(1)
  })

  it('a stored month whose CSV the site does not serve today is reported as stored, nothing re-pulled', async () => {
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    const { f, calls } = fake({ [csvUrl('2026-10')]: () => redirect('https://www.usda.gov/please_wait/apology.htm'), [csvUrl('2026-11')]: () => csv(NOV) })
    const summary = await refreshWasde(makeCtx().ctx, opts(f, '2026-11-11T09:00:00Z'))
    expect(summary).toBe('WASDE: 2026-10: vintage 676 stored; the CSV redirects to the apology page today (nothing re-pulled); 2026-11: vintage 677 stored (4 rows, 61 attribute(s) missing)')
    expect(calls).toEqual([csvUrl('2026-10'), csvUrl('2026-11')])
    expect(countReleases('wasde')).toBe(53)
  })
})
