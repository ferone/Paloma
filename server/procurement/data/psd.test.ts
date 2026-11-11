import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import type { JobContext } from '../../jobs/registry.js'
import { RELEASE_KEY_PREFIX, type CalendarRow } from '../../../shared/procurement/releases.js'
import { NotReleasedError, OfflineError, __resetRateLimitForTests, __setClockForTests } from './http.js'
import { countReleases, latestVintage, listCalendar, readReleases, upsertCalendarRows, upsertReleases } from './repo.js'
import { csvEntry } from './zip.js'
import {
  PSD_CODES,
  PSD_COUNTRIES,
  PSD_DEFAULT_CODES,
  PSD_DEFAULT_ZIPS,
  PSD_REPORT,
  PSD_ZIPS,
  parsePsdCsv,
  psdBalance,
  psdMarketYearLabel,
  psdPubTimestamp,
  psdSeriesKey,
  psdVintage,
  refreshPsd,
  revisionHistory,
  scanPsdCsv,
  toReleases,
  type PsdRow,
} from './psd.js'

const MINI = readFileSync(fileURLToPath(new URL('./__fixtures__/psd/mini.zip', import.meta.url)))
const CSV = csvEntry(MINI, /\.csv$/i)
const FILTER = { commodityCodes: [PSD_CODES.corn], countryCodes: PSD_COUNTRIES }
const IMPORTS_RP = 'PSD:0440000:RP:Imports'
const HEADER = 'Commodity_Code,Commodity_Description,Country_Code,Country_Name,Market_Year,Calendar_Year,Month,Attribute_ID,Attribute_Description,Unit_ID,Unit_Description,Value'

const ctx: JobContext = { progress() {}, log() {}, runId: null }

/** A verified WASDE row for October 2026 (not in the seeded calendar, which starts at WASDE-677). */
const WASDE_OCT: CalendarRow = { source: 'usda', report: 'WASDE', releaseAt: '2026-10-09T17:00:00Z', label: 'WASDE-676', tentative: false, note: null }
const row = (country: string, name: string, my: number, cy: number, month: number, attr: string, value: string, code = PSD_CODES.corn): string =>
  [code, 'Corn', country, name, my, cy, month, '57', attr, '8', '(1000 MT)', value].join(',')
const csvOf = (header: string, ...rows: string[]): string => [header, ...rows].join('\r\n') + '\r\n'

interface Call {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}

/** A fake fetch: the handler answers per URL; every call is recorded. Nothing reaches the network. */
function fake(handler: (url: string, init: Call['init']) => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const call = { url, init: (init ?? {}) as Call['init'] }
    calls.push(call)
    return handler(url, call.init)
  }) as unknown as typeof fetch
  return { f, calls }
}

const zipResponse = (bytes: Uint8Array) => new Response(bytes, { status: 200, headers: { 'content-type': 'application/x-zip-compressed' } })

describe('parsePsdCsv', () => {
  it('keeps the RP and US corn rows of mini.zip (10 of 11, Vietnam dropped) as typed rows', () => {
    const rows = parsePsdCsv(CSV, FILTER)
    expect(rows).toHaveLength(10)
    expect(new Set(rows.map((r) => r.countryCode))).toEqual(new Set(['RP', 'US']))
    expect(rows.every((r) => r.commodityCode === '0440000' && r.commodity === 'Corn' && r.unit === '(1000 MT)')).toBe(true)
    expect(rows.find((r) => r.countryCode === 'RP' && r.marketYear === 2025 && r.attribute === 'Imports')).toEqual({
      commodityCode: '0440000',
      commodity: 'Corn',
      countryCode: 'RP',
      country: 'Philippines',
      marketYear: 2025,
      calendarYear: 2026,
      month: 10,
      attributeId: '57',
      attribute: 'Imports',
      unitId: '8',
      unit: '(1000 MT)',
      value: 2765,
    })
    // Month is the bare integer in the file ('9'), typed as a number.
    expect(rows.filter((r) => r.month === 9).map((r) => r.value)).toEqual([7900, 2900, 6500])
    expect(rows.find((r) => r.countryCode === 'US')).toMatchObject({ country: 'United States', marketYear: 2026, attribute: 'Imports', value: 635 })
  })

  it('filters by commodity code too, comparing codes as strings (leading zero kept)', () => {
    expect(parsePsdCsv(CSV, { commodityCodes: [PSD_CODES.wheat], countryCodes: PSD_COUNTRIES })).toEqual([])
    expect(parsePsdCsv(CSV, { commodityCodes: ['440000'], countryCodes: PSD_COUNTRIES })).toEqual([])
    expect(parsePsdCsv(CSV, { commodityCodes: PSD_DEFAULT_CODES, countryCodes: ['RP'] })).toHaveLength(9)
    expect(parsePsdCsv(CSV, { commodityCodes: [], countryCodes: PSD_COUNTRIES })).toEqual([])
  })

  it('matches column names case / space / punctuation-insensitively (header drift across vintages)', () => {
    const drifted = csvOf('commodity code,Commodity Description,COUNTRY_CODE,Country Name,Market Year,Calendar Year,month,Attribute ID,Attribute Description,Unit ID,Unit Description,value', row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000'))
    expect(parsePsdCsv(drifted, FILTER)).toMatchObject([{ marketYear: 2026, calendarYear: 2026, month: 10, attribute: 'Imports', value: 3000 }])
  })

  it('throws, naming the columns, when the header lacks one; throws on an empty file', () => {
    const noValue = csvOf(HEADER.replace(',Value', ''), row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000').replace(',3000', ''))
    expect(() => parsePsdCsv(noValue, FILTER)).toThrow(/PSD CSV: missing column\(s\) Value/)
    expect(() => parsePsdCsv('', FILTER)).toThrow(/empty file/)
    expect(() => parsePsdCsv('﻿', FILTER)).toThrow(/empty file/)
  })

  it('throws on an unreadable Month / Market_Year / Calendar_Year of a kept row; a filtered-out row is never parsed', () => {
    expect(() => parsePsdCsv(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 13, 'Imports', '3000')), FILTER)).toThrow(/PSD CSV row 2: Month 13 is outside 1–12/)
    expect(() => parsePsdCsv(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 0, 'Imports', '3000')), FILTER)).toThrow(/Month 0 is outside/)
    expect(() => parsePsdCsv(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000').replace('2026,2026', 'MY26,2026')), FILTER)).toThrow(/row 2: Market_Year is not an integer \("MY26"\)/)
    expect(() => parsePsdCsv(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000').replace('2026,2026', '2026,26')), FILTER)).toThrow(/Calendar_Year 26 is outside/)
    // The same bad cells on a Vietnam row never reach the parser.
    expect(parsePsdCsv(csvOf(HEADER, row('VM', 'Vietnam', 2026, 2026, 13, 'Imports', 'x')), FILTER)).toEqual([])
  })

  it('skips a blank or withheld Value and counts it: nothing is stored as null', () => {
    const scan = scanPsdCsv(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 10, 'Imports', ''), row('RP', 'Philippines', 2026, 2026, 10, 'Production', '(D)'), row('RP', 'Philippines', 2026, 2026, 10, 'Ending Stocks', '334'), row('VM', 'Vietnam', 2026, 2026, 10, 'Imports', '')), FILTER)
    expect(scan.records).toBe(4)
    expect(scan.skippedValues).toBe(2)
    expect(scan.rows.map((r) => [r.attribute, r.value])).toEqual([['Ending Stocks', 334]])
    const full = scanPsdCsv(CSV, FILTER)
    expect(full).toMatchObject({ records: 11, skippedValues: 0 })
    expect(full.rows).toHaveLength(10)
  })

  it('reads quoted cells (a commodity name with a comma) like the bulk file writes them', () => {
    const quoted = csvOf(HEADER, ['0813100', '"Meal, Soybean"', 'RP', 'Philippines', '2026', '2026', '10', '57', 'Imports', '8', '(1000 MT)', '"3,850"'].join(','))
    expect(parsePsdCsv(quoted, { commodityCodes: [PSD_CODES.soymeal], countryCodes: ['RP'] })).toMatchObject([{ commodity: 'Meal, Soybean', value: 3850 }])
  })
})

describe('vintage, key and stamp helpers', () => {
  it('psdVintage pads the month; psdSeriesKey carries the PSD namespace; the market-year label is PSD style', () => {
    expect(psdVintage({ calendarYear: 2026, month: 9 })).toBe('2026-09')
    expect(psdVintage({ calendarYear: 2026, month: 10 })).toBe('2026-10')
    expect(psdSeriesKey('0440000', 'RP', 'Imports')).toBe(IMPORTS_RP)
    expect(IMPORTS_RP.startsWith(RELEASE_KEY_PREFIX.psd)).toBe(true)
    expect(psdMarketYearLabel(2026)).toBe('2026/27')
    expect(psdMarketYearLabel(1999)).toBe('1999/00')
  })

  it('psdPubTimestamp uses the verified WASDE row of the vintage month, else the 13th; placeholders and other reports never count', () => {
    expect(psdPubTimestamp('2026-10', [])).toBe('2026-10-13T00:00:00Z')
    expect(psdPubTimestamp('2026-10', [WASDE_OCT])).toBe('2026-10-09T17:00:00Z')
    expect(psdPubTimestamp('2026-09', [WASDE_OCT])).toBe('2026-09-13T00:00:00Z')
    // A tentative placeholder in the month is display-grade, not a stamp (the 2027 leakage warning).
    expect(psdPubTimestamp('2026-10', [{ ...WASDE_OCT, tentative: true }])).toBe('2026-10-13T00:00:00Z')
    // Crop Production ships at the same instant but is not the WASDE row; a CFTC row is another publisher.
    expect(psdPubTimestamp('2026-10', [{ ...WASDE_OCT, report: 'Crop Production' }])).toBe('2026-10-13T00:00:00Z')
    expect(psdPubTimestamp('2026-10', [{ ...WASDE_OCT, source: 'cftc', report: 'COT' }])).toBe('2026-10-13T00:00:00Z')
    // Two verified rows in one month: the later one (conservative).
    expect(psdPubTimestamp('2026-10', [{ ...WASDE_OCT, releaseAt: '2026-10-12T17:00:00Z' }, WASDE_OCT])).toBe('2026-10-12T17:00:00Z')
  })

  it('toReleases maps the fixture rows: keys, the market-year anchor, vintages, stamps, unit and meta', () => {
    const rows = parsePsdCsv(CSV, FILTER)
    const rel = toReleases(rows, [WASDE_OCT])
    expect(rel).toHaveLength(10)
    expect(rel.every((r) => r.source === 'psd' && r.report === PSD_REPORT && r.unit === '(1000 MT)' && r.seriesKey.startsWith(RELEASE_KEY_PREFIX.psd))).toBe(true)
    const imports = rel.filter((r) => r.seriesKey === IMPORTS_RP)
    expect(imports.map((r) => [r.effectiveDate, r.vintage, r.pubTimestamp, r.value])).toEqual([
      ['2025-01-01', '2026-10', '2026-10-09T17:00:00Z', 2765],
      ['2026-01-01', '2026-10', '2026-10-09T17:00:00Z', 3000],
      ['2026-01-01', '2026-09', '2026-09-13T00:00:00Z', 2900],
    ])
    expect(imports[1].meta).toEqual({ marketYear: 2026, marketYearLabel: '2026/27', commodity: 'Corn', country: 'Philippines', attributeId: '57', unitId: '8' })
    expect(rel.find((r) => r.seriesKey === 'PSD:0440000:US:Imports')).toMatchObject({ effectiveDate: '2026-01-01', vintage: '2026-10', value: 635, meta: { country: 'United States' } })
    expect(toReleases(rows, []).filter((r) => r.vintage === '2026-10').every((r) => r.pubTimestamp === '2026-10-13T00:00:00Z')).toBe(true)
    expect(toReleases([], [WASDE_OCT])).toEqual([])
  })
})

describe('with the seeded calendar', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('stamps a November 2026 vintage from the verified WASDE-677 row and a 2027 vintage from the 13th (placeholders ignored)', () => {
    const calendar = listCalendar({ source: 'usda', report: 'WASDE' })
    expect(calendar.some((r) => r.releaseAt.startsWith('2027-01-') && r.tentative)).toBe(true)
    const base: PsdRow = { commodityCode: '0440000', commodity: 'Corn', countryCode: 'RP', country: 'Philippines', marketYear: 2026, calendarYear: 2026, month: 11, attributeId: '57', attribute: 'Imports', unitId: '8', unit: '(1000 MT)', value: 3100 }
    const rel = toReleases([base, { ...base, calendarYear: 2027, month: 1, value: 3150 }, { ...base, calendarYear: 2026, month: 10 }], calendar)
    expect(rel.map((r) => [r.vintage, r.pubTimestamp])).toEqual([
      ['2026-11', '2026-11-10T17:00:00Z'],
      ['2027-01', '2027-01-13T00:00:00Z'],
      ['2026-10', '2026-10-13T00:00:00Z'],
    ])
  })

  it('stores the fixture, reads the revision history ascending by vintage and keeps the leakage contract', () => {
    expect(upsertReleases(toReleases(parsePsdCsv(CSV, FILTER), listCalendar({ source: 'usda', report: 'WASDE' })))).toBe(10)
    expect(countReleases('psd')).toBe(10)
    expect(countReleases('psd', PSD_REPORT)).toBe(10)
    expect(revisionHistory(IMPORTS_RP, 2026)).toEqual([
      { vintage: '2026-09', pubTimestamp: '2026-09-13T00:00:00Z', value: 2900 },
      { vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z', value: 3000 },
    ])
    expect(revisionHistory(IMPORTS_RP, 2025)).toEqual([{ vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z', value: 2765 }])
    expect(revisionHistory(IMPORTS_RP, 2024)).toEqual([])
    expect(revisionHistory('PSD:0440000:RP:Nope', 2026)).toEqual([])
    // availableAt '2026-10-01' sees only the 2026-09 vintage: MY2025 (2026-10 only) is not there yet.
    expect(readReleases(IMPORTS_RP, { availableAt: '2026-10-01' }).map((r) => [r.effectiveDate, r.vintage, r.value])).toEqual([['2026-01-01', '2026-09', 2900]])
    expect(readReleases(IMPORTS_RP, { availableAt: '2026-10-12T23:59:59Z' }).map((r) => r.vintage)).toEqual(['2026-09'])
    expect(readReleases(IMPORTS_RP, { availableAt: '2026-10-13T00:00:00Z' }).map((r) => [r.effectiveDate, r.vintage, r.value])).toEqual([
      ['2025-01-01', '2026-10', 2765],
      ['2026-01-01', '2026-10', 3000],
    ])
    expect(latestVintage('psd')).toEqual({ vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' })
    expect(latestVintage('psd', PSD_REPORT, '2026-10-01')).toEqual({ vintage: '2026-09', pubTimestamp: '2026-09-13T00:00:00Z' })
    expect(latestVintage('psd', PSD_REPORT, '2026-09-01')).toBeNull()
  })

  it('psdBalance reads the balance sheet per market year — latest stored, or leakage-safe at a cut', () => {
    upsertReleases(toReleases(parsePsdCsv(CSV, FILTER), []))
    const latest = psdBalance('0440000', 'RP')
    expect(latest.map((y) => [y.marketYear, y.marketYearLabel])).toEqual([
      [2025, '2025/26'],
      [2026, '2026/27'],
    ])
    expect(latest[0].attributes).toEqual({
      Production: { value: 8198, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' },
      Imports: { value: 2765, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' },
      'Feed Dom. Consumption': { value: 6550, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' },
    })
    expect(Object.fromEntries(Object.entries(latest[1].attributes).map(([k, v]) => [k, v.value]))).toEqual({ Production: 7850, Imports: 3000, 'Feed Dom. Consumption': 6600 })
    const asOf = psdBalance('0440000', 'RP', '2026-10-01')
    expect(asOf).toHaveLength(1)
    expect(asOf[0].marketYear).toBe(2026)
    expect(Object.fromEntries(Object.entries(asOf[0].attributes).map(([k, v]) => [k, [v.value, v.vintage]]))).toEqual({ Production: [7900, '2026-09'], Imports: [2900, '2026-09'], 'Feed Dom. Consumption': [6500, '2026-09'] })
    expect(psdBalance('0440000', 'US')).toEqual([{ marketYear: 2026, marketYearLabel: '2026/27', attributes: { Imports: { value: 635, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' } } }])
    expect(psdBalance('0410000', 'RP')).toEqual([])
    expect(psdBalance('0440000', 'RP', '2026-09-01')).toEqual([])
  })
})

describe('refreshPsd', () => {
  beforeEach(() => {
    useTestDb()
    __resetRateLimitForTests()
    __setClockForTests({ now: () => 0, sleep: async () => undefined })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    __setClockForTests(null)
  })

  it('pulls grains + oilseeds by default as zips, stores the kept rows (idempotent) and summarises', async () => {
    const { f, calls } = fake(() => zipResponse(MINI))
    const messages: string[] = []
    const recording: JobContext = { progress: (_, m) => m && messages.push(m), log: (m) => messages.push(m), runId: null }
    expect(await refreshPsd(recording, { fetchImpl: f })).toBe('PSD 2026-10: 20 rows for RP/US (grains, oilseeds)')
    expect(PSD_DEFAULT_ZIPS).toEqual(['grains', 'oilseeds'])
    expect(calls.map((c) => c.url)).toEqual([PSD_ZIPS.grains, PSD_ZIPS.oilseeds])
    expect(calls[0].init.headers.Accept).toContain('application/zip')
    // The same rows from both zips upsert in place: 10 stored, not 20.
    expect(countReleases('psd')).toBe(10)
    expect(messages).toContain('PSD grains: 11 records scanned, 10 kept for RP/US')
    expect(messages.at(-1)).toBe('PSD: done')
    expect(await refreshPsd(ctx, { fetchImpl: f })).toBe('PSD 2026-10: 20 rows for RP/US (grains, oilseeds)')
    expect(countReleases('psd')).toBe(10)
    // The vintage filter alone returns both market years of that publication, ascending by effective_date.
    expect(readReleases(IMPORTS_RP, { vintage: '2026-10' }).map((r) => [r.effectiveDate, r.value])).toEqual([
      ['2025-01-01', 2765],
      ['2026-01-01', 3000],
    ])
    expect(readReleases(IMPORTS_RP, { vintage: '2026-10', from: '2026-01-01' })[0]).toMatchObject({ value: 3000, pubTimestamp: '2026-10-13T00:00:00Z', unit: '(1000 MT)' })
  })

  it('stamps from the WASDE calendar in the store: a verified October row replaces the 13th', async () => {
    upsertCalendarRows([WASDE_OCT])
    const { f } = fake(() => zipResponse(MINI))
    await refreshPsd(ctx, { fetchImpl: f, zips: ['grains'] })
    expect(readReleases(IMPORTS_RP, { vintage: '2026-10' }).map((r) => r.pubTimestamp)).toEqual(['2026-10-09T17:00:00Z', '2026-10-09T17:00:00Z'])
    expect(readReleases(IMPORTS_RP, { vintage: '2026-09' }).map((r) => r.pubTimestamp)).toEqual(['2026-09-13T00:00:00Z'])
    // An explicit calendar wins over the store.
    useTestDb()
    await refreshPsd(ctx, { fetchImpl: f, zips: ['grains'], calendar: [] })
    expect(readReleases(IMPORTS_RP, { vintage: '2026-10' }).map((r) => r.pubTimestamp)).toEqual(['2026-10-13T00:00:00Z', '2026-10-13T00:00:00Z'])
  })

  it('honours the zips / codes / countries options and refuses an unknown zip before any request', async () => {
    const { f, calls } = fake(() => zipResponse(MINI))
    expect(await refreshPsd(ctx, { fetchImpl: f, zips: ['all'], countryCodes: ['RP'] })).toBe('PSD 2026-10: 9 rows for RP (all)')
    expect(calls.map((c) => c.url)).toEqual([PSD_ZIPS.all])
    expect(countReleases('psd')).toBe(9)
    expect(await refreshPsd(ctx, { fetchImpl: f, zips: ['oilseeds'], commodityCodes: [PSD_CODES.soymeal] })).toBe('PSD: 0 rows for RP/US (oilseeds)')
    await expect(refreshPsd(ctx, { fetchImpl: f, zips: ['grains', 'sugar' as 'all'] })).rejects.toThrow(/unknown zip "sugar"/)
    expect(calls).toHaveLength(2)
  })

  it('OFFLINE=1: OfflineError before any request, nothing stored', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fake(() => zipResponse(MINI))
    await expect(refreshPsd(ctx, { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
    expect(countReleases('psd')).toBe(0)
  })

  it('an HTML page where the zip should be is NotReleasedError, a 404 too; nothing stored', async () => {
    const html = fake(() => new Response('<!doctype html><html><body>maintenance</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    const err = await refreshPsd(ctx, { fetchImpl: html.f }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotReleasedError)
    expect((err as NotReleasedError).reason).toBe('html_body')
    const gone = fake(() => new Response('', { status: 404 }))
    await expect(refreshPsd(ctx, { fetchImpl: gone.f })).rejects.toMatchObject({ name: 'NotReleasedError', reason: 'http_404' })
    expect(countReleases('psd')).toBe(0)
  })

  it('a zip without a CSV entry or with a drifted header throws and stops before the next zip; earlier zips stay stored', async () => {
    const noCsv = zipSync({ 'README.txt': strToU8('nothing here') })
    const first = fake(() => zipResponse(noCsv))
    await expect(refreshPsd(ctx, { fetchImpl: first.f })).rejects.toThrow(/zip: no entry matches/)
    expect(first.calls).toHaveLength(1)
    expect(countReleases('psd')).toBe(0)
    const broken = zipSync({ 'psd_grains.csv': strToU8(csvOf(HEADER.replace(',Value', ',Val'), row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000'))) })
    const second = fake((url) => zipResponse(url === PSD_ZIPS.grains ? MINI : broken))
    await expect(refreshPsd(ctx, { fetchImpl: second.f })).rejects.toThrow(/missing column\(s\) Value/)
    expect(second.calls).toHaveLength(2)
    // grains landed in its own transaction; the oilseeds failure wrote nothing.
    expect(countReleases('psd')).toBe(10)
  })

  it('reports blank values skipped in the summary', async () => {
    const withBlank = zipSync({ 'psd_grains.csv': strToU8(csvOf(HEADER, row('RP', 'Philippines', 2026, 2026, 10, 'Imports', '3000'), row('RP', 'Philippines', 2026, 2026, 10, 'Production', ''))) })
    const { f } = fake(() => zipResponse(withBlank))
    expect(await refreshPsd(ctx, { fetchImpl: f, zips: ['grains'] })).toBe('PSD 2026-10: 1 rows for RP/US (grains) · 1 blank values skipped')
    expect(countReleases('psd')).toBe(1)
  })
})
