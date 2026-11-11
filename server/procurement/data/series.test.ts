// Series adapters of the procurement data layer (Stage 7, U3): the pure parsers on fixtures and
// every refresh function against a fake fetch writing to an in-memory database — nothing here
// reaches the network. Fixture provenance: the three socrata/*.json files are the verbatim
// $limit=1 answers of the 2026-11-11 probe; bsp-day99.html follows the layout research 13 §8
// describes (27–30 Oct and 3–6 Nov 2026 are the BSP weighted averages of research 22, the rest
// synthetic); oni/roni.sample.txt carry the real 2026 ONI (JJA 1.80, JAS 2.16, ASO 2.46) and RONI
// (ASO 1.97) with synthetic earlier seasons; sra-millsite.sample.txt holds the two real October
// 2026 weeks of research 23 §2a (2,553.52 / 2,599.08; molasses 18,400) plus a 'Terminated' row.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertDailyBars } from '../../db/repo.js'
import type { JobContext } from '../../jobs/registry.js'
import { HEDGE_ROOT_SPECS } from '../../../shared/procurement.js'
import { PROC_REFERENCED_SERIES, availableAt, procSeries } from '../../../shared/procurement/series.js'
import { usdPerTonne } from '../../../shared/universe.js'
import { basisLegs, basisPoints, derivedProcSpecs, frontBars, monthlyAverage, refreshDerived } from './derived.js'
import { NOAA_INDEX_URL, ensoPhaseOf, ensoState, parseOniAscii, refreshEnso } from './enso.js'
import { FRED_HISTORY_FROM, fredProcSpecs, fredStartDate, refreshFredProcSeries, viaProcFetch } from './fredSeries.js'
import { SOCRATA_BASE, fetchSocrata, parseSocrataSeries, refreshFreight, socrataDateKind, socrataProcSpecs, socrataSince, socrataUrl } from './freight.js'
import { BSP_DAY99_URL, BSP_MIN_CELLS, FRANKFURTER_START, bspMonthLabel, frankfurterChunks, frankfurterStart, frankfurterUrl, htmlTables, parseBspDay99, parseFrankfurter, plusDays, refreshBsp, refreshFrankfurter } from './fx.js'
import { BROWSER_UA, OfflineError, PLAIN_UA, __resetRateLimitForTests, __setClockForTests } from './http.js'
import { sha256 } from './pdf.js'
import { pxTimeKind, pxwebProcSpecs, refreshPsa } from './psa.js'
import type { JsonStat2 } from './pxweb.js'
import { getDocument, listDocuments, readSeries, seriesStatus, upsertSeries } from './repo.js'
import { LKG_PER_TONNE, SRA_HOME_URL, SRA_SERIES_ID, parseSraMillsiteText, refreshSra, sraMillsiteToken, sraPeriodDate, sraPoints } from './sra.js'

// --- fixtures and fakes ----------------------------------------------------------------

const fixture = (name: string): string => readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url)), 'utf8')
const BSP_HTML = fixture('bsp-day99.html')
/** The rate table of the live page, captured 2026-11-11 (tag attributes dropped; structure and cell texts untouched). */
const BSP_LIVE_HTML = fixture('bsp-day99.live-2026-11-11.html')
const ONI_TEXT = fixture('oni.sample.txt')
const RONI_TEXT = fixture('roni.sample.txt')
const SRA_TEXT = fixture('sra-millsite.sample.txt')
const PX_FIXTURE = JSON.parse(fixture('pxweb/0032M4AFN01.json')) as JsonStat2
const socrataSample = (dataset: string): Record<string, string>[] => JSON.parse(fixture(`socrata/${dataset}.json`)) as Record<string, string>[]

/** The column names each dataset's Socrata metadata (/api/views/<id>.json) listed on 2026-11-11. */
const SOCRATA_METADATA_FIELDS: Record<string, string[]> = {
  'kuwq-7w23': ['yearmonth', 'month', 'year', 'gulf_to_japan', 'pnw_to_japan', 'gulf_pnw_spread', 'total_ins', 'gulf_ins', 'pnw_ins', 'gulf_ins_share', 'pnw_ins_share'],
  '8uye-ieij': ['date', 'week', 'month', 'year', 'truck', 'shuttle_train', 'barge', 'gulf_vessel', 'pacific_vessel'],
  '4v3x-mj86': ['day', 'month', 'year', 'vlsfo_fuel_oil_imo_2020_grade_0_5', 'marine_gas_oil', 'intermdiate_fuel_oil_180cst', 'intermdiate_fuel_oil_380cst'],
}

interface Call {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}

/** A fake fetch: the handler answers per URL; every call is recorded. */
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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=utf-8' } })
const html = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const plain = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/plain' } })
const csv = (text: string) => new Response(text, { status: 200, headers: { 'content-type': 'text/csv' } })
const pdf = (bytes: Uint8Array) => new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf' } })
const serverError = () => new Response('boom', { status: 500, headers: { 'content-type': 'text/plain' } })

function ctx(): JobContext & { logs: string[] } {
  const logs: string[] = []
  return { logs, runId: null, progress() {}, log: (m) => void logs.push(m) }
}

const headerOf = (init: Call['init'], name: string): string | undefined => Object.entries(init.headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]

beforeEach(() => {
  useTestDb()
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  __setClockForTests(null)
})

// --- catalog ----------------------------------------------------------------------------

describe('catalog: agtransport field names (verified by the 2026-11-11 $limit=1 probe)', () => {
  it('pins the seven (dataset, dateField, valueField) triples the probe verified or corrected', () => {
    const triples = Object.fromEntries(socrataProcSpecs().map((s) => [s.id, [s.fetch.dataset, s.fetch.dateField, s.fetch.valueField]]))
    expect(triples).toEqual({
      FRT_GULF_JAPAN: ['kuwq-7w23', 'yearmonth', 'gulf_to_japan'],
      FRT_PNW_JAPAN: ['kuwq-7w23', 'yearmonth', 'pnw_to_japan'],
      FRT_IDX_GULF_VESSEL: ['8uye-ieij', 'date', 'gulf_vessel'],
      FRT_IDX_PACIFIC_VESSEL: ['8uye-ieij', 'date', 'pacific_vessel'],
      FRT_IDX_BARGE: ['8uye-ieij', 'date', 'barge'],
      BUNKER_VLSFO: ['4v3x-mj86', 'day', 'vlsfo_fuel_oil_imo_2020_grade_0_5'],
      BUNKER_MGO: ['4v3x-mj86', 'day', 'marine_gas_oil'],
    })
  })

  it('every date and value field exists in the dataset metadata; the date field is in the sampled row; orderBy is the date field', () => {
    for (const s of socrataProcSpecs()) {
      const fields = SOCRATA_METADATA_FIELDS[s.fetch.dataset]
      expect(fields, s.id).toContain(s.fetch.dateField)
      expect(fields, s.id).toContain(s.fetch.valueField)
      expect(s.fetch.orderBy, s.id).toBe(s.fetch.dateField)
      const row = socrataSample(s.fetch.dataset)[0]
      expect(row, s.id).toHaveProperty(s.fetch.dateField)
      // The 2019 bunker sample predates the IMO 2020 grade: the VLSFO column is sparse.
      if (s.id !== 'BUNKER_VLSFO') expect(row, s.id).toHaveProperty(s.fetch.valueField)
    }
    expect(socrataSample('4v3x-mj86')[0]).not.toHaveProperty('vlsfo_fuel_oil_imo_2020_grade_0_5')
  })

  it('a monthly series keys on the first of the month, weekly and daily series on the day', () => {
    expect(socrataDateKind({ frequency: 'monthly' })).toBe('yearmonth')
    expect(socrataDateKind({ frequency: 'weekly' })).toBe('date')
    expect(socrataDateKind({ frequency: 'daily' })).toBe('date')
  })
})

// --- Socrata ----------------------------------------------------------------------------

const KUWQ_1996 = socrataSample('kuwq-7w23')[0]
const KUWQ_ROWS: Record<string, unknown>[] = [
  { yearmonth: '2026-10-01T00:00:00.000', month: '10', year: '2026', gulf_to_japan: '76.00', pnw_to_japan: '38.00', gulf_pnw_spread: '38.00' },
  { yearmonth: '2026-09-01T00:00:00.000', month: '9', year: '2026', gulf_to_japan: '76.38', pnw_to_japan: '37.31', gulf_pnw_spread: '39.07' },
  KUWQ_1996,
]
const BUNKER_2026 = { day: '2026-11-04T00:00:00.000', month: 'November', year: '2026', vlsfo_fuel_oil_imo_2020_grade_0_5: '893.50', marine_gas_oil: '1490.50' }
const BUNKER_ROWS: Record<string, unknown>[] = [BUNKER_2026, socrataSample('4v3x-mj86')[0]]
const GTCI_ROWS: Record<string, unknown>[] = [socrataSample('8uye-ieij')[0], { date: '2026-10-28T00:00:00.000', week: '43', month: '10', year: '2026', truck: '236', shuttle_train: '127', barge: '219.80', gulf_vessel: '188.40', pacific_vessel: '186.90' }]

describe('parseSocrataSeries', () => {
  it('reads numeric strings, keys a monthly series on the first of the month and sorts ascending', () => {
    expect(parseSocrataSeries(KUWQ_ROWS, 'yearmonth', 'gulf_to_japan', 'yearmonth')).toEqual([
      { date: '1996-01-01', value: 27.67 },
      { date: '2026-09-01', value: 76.38 },
      { date: '2026-10-01', value: 76 },
    ])
    expect(parseSocrataSeries(KUWQ_ROWS, 'yearmonth', 'pnw_to_japan', 'yearmonth').map((p) => p.value)).toEqual([15.62, 37.31, 38])
  })

  it('keeps the day of a calendar_date stamp for the date kind', () => {
    expect(parseSocrataSeries(GTCI_ROWS, 'date', 'gulf_vessel', 'date')).toEqual([
      { date: '2026-10-28', value: 188.4 },
      { date: '2026-11-04', value: 190.06 },
    ])
  })

  it('skips rows without the (sparse) field and empty cells, but refuses a field absent from every row', () => {
    expect(parseSocrataSeries(BUNKER_ROWS, 'day', 'vlsfo_fuel_oil_imo_2020_grade_0_5', 'date')).toEqual([{ date: '2026-11-04', value: 893.5 }])
    expect(parseSocrataSeries(BUNKER_ROWS, 'day', 'marine_gas_oil', 'date')).toEqual([
      { date: '2019-01-29', value: 636.5 },
      { date: '2026-11-04', value: 1490.5 },
    ])
    expect(parseSocrataSeries([{ ...BUNKER_2026, marine_gas_oil: '' }, { ...BUNKER_2026, day: '2026-11-03T00:00:00.000', marine_gas_oil: 'NA' }, BUNKER_2026], 'day', 'marine_gas_oil', 'date')).toEqual([{ date: '2026-11-04', value: 1490.5 }])
    expect(() => parseSocrataSeries(BUNKER_ROWS, 'day', 'vlsfo', 'date')).toThrow(/field "vlsfo" is absent from every row/)
    // A field present everywhere but never numeric is a wrong column (a text column), not an empty series.
    expect(() => parseSocrataSeries([{ ...BUNKER_2026, marine_gas_oil: '' }, { ...BUNKER_2026, day: '2026-11-03T00:00:00.000', marine_gas_oil: 'NA' }], 'day', 'marine_gas_oil', 'date')).toThrow(/holds no numeric value in 2 rows/)
    expect(() => parseSocrataSeries(BUNKER_ROWS, 'day', 'month', 'date')).toThrow(/field "month" holds no numeric value/)
    expect(parseSocrataSeries([], 'day', 'vlsfo', 'date')).toEqual([])
  })

  it('refuses a missing or unreadable date and two different values for one date; accepts a repeated identical row and a number cell', () => {
    expect(() => parseSocrataSeries([{ gulf_to_japan: '1' }], 'yearmonth', 'gulf_to_japan', 'yearmonth')).toThrow(/date field "yearmonth" is missing/)
    expect(() => parseSocrataSeries([{ yearmonth: 'October 2026', gulf_to_japan: '1' }], 'yearmonth', 'gulf_to_japan', 'yearmonth')).toThrow(/cannot read the date "October 2026"/)
    expect(() => parseSocrataSeries([{ yearmonth: '2026-13-01T00:00:00.000', gulf_to_japan: '1' }], 'yearmonth', 'gulf_to_japan', 'yearmonth')).toThrow(/cannot read the date/)
    const dup = [{ day: '2026-11-04T00:00:00.000', x: '1' }, { day: '2026-11-04T00:00:00.000', x: '2' }]
    expect(() => parseSocrataSeries(dup, 'day', 'x', 'date')).toThrow(/two different values for 2026-11-04/)
    expect(parseSocrataSeries([{ day: '2026-11-04T00:00:00.000', x: '1' }, { day: '2026-11-04T00:00:00.000', x: 1 }], 'day', 'x', 'date')).toEqual([{ date: '2026-11-04', value: 1 }])
  })
})

describe('fetchSocrata', () => {
  it('builds the SODA URL ($order DESC, $limit, $offset, $where; literal $-names, %20 spacing) and pages until a short page', async () => {
    const raw = socrataUrl('kuwq-7w23', { orderBy: 'yearmonth', limit: 5000 })
    // The wire spelling the SODA docs send: the $-names literal, the values percent-encoded, a space as %20 (never the form-encoding '+').
    expect(raw).toBe(`${SOCRATA_BASE}kuwq-7w23.json?$order=yearmonth%20DESC&$limit=5000`)
    const u = new URL(raw)
    expect(u.origin + u.pathname).toBe(`${SOCRATA_BASE}kuwq-7w23.json`)
    expect(u.searchParams.get('$order')).toBe('yearmonth DESC')
    expect(u.searchParams.get('$limit')).toBe('5000')
    expect(u.searchParams.has('$offset')).toBe(false)
    const paged = socrataUrl('x', { orderBy: 'day', limit: 2, offset: 4, where: "day >= '2026-01-01T00:00:00'" })
    expect(paged).toBe(`${SOCRATA_BASE}x.json?$order=day%20DESC&$limit=2&$offset=4&$where=day%20%3E%3D%20'2026-01-01T00%3A00%3A00'`)
    expect(paged).not.toContain('+')
    expect(new URL(paged).searchParams.get('$where')).toBe("day >= '2026-01-01T00:00:00'")
    expect(new URL(paged).searchParams.get('$offset')).toBe('4')
    expect(socrataSince('day', '2026-01-01')).toBe("day >= '2026-01-01T00:00:00'")
    expect(() => socrataSince('day', '2026-1-1')).toThrow(/since must be a calendar date/)

    const { f, calls } = fake((url) => json(new URL(url).searchParams.get('$offset') === '2' ? [KUWQ_1996] : KUWQ_ROWS.slice(0, 2)))
    const rows = await fetchSocrata('kuwq-7w23', { orderBy: 'yearmonth', limit: 2, fetchImpl: f })
    expect(rows).toHaveLength(3)
    expect(calls.map((c) => new URL(c.url).searchParams.get('$offset'))).toEqual([null, '2'])
    expect(headerOf(calls[0].init, 'user-agent')).toBe(BROWSER_UA)
  })

  it('refuses a non-array body, a row that is not an object and an endless paging, and is offline-safe', async () => {
    await expect(fetchSocrata('x', { orderBy: 'day', fetchImpl: fake(() => json({ error: true })).f })).rejects.toThrow(/expected a JSON array of rows, got object/)
    await expect(fetchSocrata('x', { orderBy: 'day', fetchImpl: fake(() => json([1])).f })).rejects.toThrow(/a row is not an object/)
    await expect(fetchSocrata('x', { orderBy: 'day', limit: 1, maxPages: 2, fetchImpl: fake(() => json([{ day: '2026-11-04T00:00:00.000' }])).f })).rejects.toThrow(/more than 2 pages/)
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fake(() => json([]))
    await expect(fetchSocrata('x', { orderBy: 'day', fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })
})

const freightFake = (fail: string[] = []) =>
  fake((url) => {
    const dataset = new URL(url).pathname.replace('/resource/', '').replace('.json', '')
    if (fail.includes(dataset)) return serverError()
    if (dataset === 'kuwq-7w23') return json(KUWQ_ROWS)
    if (dataset === '8uye-ieij') return json(GTCI_ROWS)
    if (dataset === '4v3x-mj86') return json(BUNKER_ROWS)
    return new Response('not found', { status: 404 })
  })

describe('refreshFreight', () => {
  it('fetches each dataset once and writes the seven series under source agtransport, the sparse VLSFO column shorter', async () => {
    const { f, calls } = freightFake()
    const c = ctx()
    const summary = await refreshFreight(c, { fetchImpl: f })
    // 3 + 3 (kuwq) + 2 × 3 (8uye) + 1 (sparse VLSFO) + 2 (MGO) = 15 points
    expect(summary).toMatch(/^agtransport: 7\/7 series · 15 points/)
    expect(summary).toContain('FRT_GULF_JAPAN 3 pts 1996-01-01→2026-10-01')
    expect(summary).toContain('BUNKER_VLSFO 1 pts 2026-11-04→2026-11-04')
    expect(summary).not.toContain('error:')
    expect(calls).toHaveLength(3)
    expect(calls.map((x) => new URL(x.url).searchParams.get('$order'))).toEqual(['yearmonth DESC', 'date DESC', 'day DESC'])
    expect(readSeries('FRT_GULF_JAPAN').map((p) => [p.date, p.value, p.source])).toEqual([
      ['1996-01-01', 27.67, 'agtransport'],
      ['2026-09-01', 76.38, 'agtransport'],
      ['2026-10-01', 76, 'agtransport'],
    ])
    expect(readSeries('FRT_IDX_BARGE').map((p) => p.value)).toEqual([219.8, 221.39])
    expect(readSeries('BUNKER_VLSFO')).toEqual([{ seriesId: 'BUNKER_VLSFO', date: '2026-11-04', value: 893.5, source: 'agtransport' }])
    expect(readSeries('BUNKER_MGO').map((p) => p.value)).toEqual([636.5, 1490.5])
    expect(c.logs).toEqual([])
  })

  it('passes `since` as a $where lower bound on each dataset date field, floored to the 1st for the monthly dataset', async () => {
    const { f, calls } = freightFake()
    await refreshFreight(ctx(), { fetchImpl: f, since: '2026-01-01' })
    expect(calls.map((x) => new URL(x.url).searchParams.get('$where'))).toEqual(["yearmonth >= '2026-01-01T00:00:00'", "date >= '2026-01-01T00:00:00'", "day >= '2026-01-01T00:00:00'"])
    // kuwq-7w23 stamps a month on its 1st: a mid-month `since` must not skip the month asked for; the weekly and daily datasets keep the day.
    const mid = freightFake()
    await refreshFreight(ctx(), { fetchImpl: mid.f, since: '2026-01-15' })
    expect(mid.calls.map((x) => new URL(x.url).searchParams.get('$where'))).toEqual(["yearmonth >= '2026-01-01T00:00:00'", "date >= '2026-01-15T00:00:00'", "day >= '2026-01-15T00:00:00'"])
    const bad = freightFake()
    await expect(refreshFreight(ctx(), { fetchImpl: bad.f, since: 'yesterday' })).rejects.toThrow(/since must be a calendar date \(YYYY-MM-DD\), got "yesterday"/)
    expect(bad.calls).toHaveLength(0)
  })

  it('isolates a failing dataset (the others are written, the error is in the summary) and throws only when everything failed', async () => {
    const c = ctx()
    const summary = await refreshFreight(c, { fetchImpl: freightFake(['8uye-ieij']).f })
    expect(summary).toMatch(/^agtransport: 4\/7 series/)
    expect(summary).toMatch(/error: 8uye-ieij: HTTP 500 @ https:\/\/agtransport\.usda\.gov\/resource\/8uye-ieij\.json/)
    expect(seriesStatus('FRT_IDX_GULF_VESSEL').rows).toBe(0)
    expect(seriesStatus('FRT_GULF_JAPAN').rows).toBe(3)
    expect(c.logs.some((l) => l.includes('8uye-ieij failed'))).toBe(true)
    await expect(refreshFreight(ctx(), { fetchImpl: freightFake(['kuwq-7w23', '8uye-ieij', '4v3x-mj86']).f })).rejects.toThrow(/every series failed/)
  })

  it('throws OfflineError before any request under OFFLINE=1 and writes nothing', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = freightFake()
    await expect(refreshFreight(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
    for (const s of socrataProcSpecs()) expect(seriesStatus(s.id).rows).toBe(0)
  })
})

// --- BSP day99 --------------------------------------------------------------------------

/** A minimal day99-shaped page: months as header cells, one row per day with the given cells. */
function bspPage(months: string[], rows: (string | number)[][]): string {
  const tr = (cells: (string | number)[], tag = 'td') => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`
  return `<html><body><table>${tr(['Day', ...months], 'th')}${rows.map((r) => tr(r)).join('')}</table></body></html>`
}
/** `n` weekday-like rows (days 1..n) of positive rates for every month. */
const bspRows = (n: number, months: number, base = 58): (string | number)[][] => Array.from({ length: n }, (_, i) => [i + 1, ...Array.from({ length: months }, (_, m) => (base + m + i / 100).toFixed(3))])

describe('parseBspDay99', () => {
  it('tokenises tables and reads month labels in the shapes BSP and its exports use', () => {
    expect(htmlTables(BSP_HTML)).toHaveLength(2)
    expect(htmlTables(BSP_HTML)[1][0]).toEqual(['Day', 'Sep-26', 'Oct-26', 'Nov-26'])
    expect(htmlTables('<table><tr><td>a&nbsp;b</td><td><b>1</b>&amp;2</td></tr></table>')[0][0]).toEqual(['a b', '1 &2'])
    expect(bspMonthLabel('Nov-25')).toBe('2025-11')
    expect(bspMonthLabel('Nov 2025')).toBe('2025-11')
    expect(bspMonthLabel('November 2025')).toBe('2025-11')
    expect(bspMonthLabel("Sept '26")).toBe('2026-09')
    expect(bspMonthLabel('2025-11')).toBe('2025-11')
    expect(bspMonthLabel('Day')).toBeNull()
    expect(bspMonthLabel('Average')).toBeNull()
    expect(bspMonthLabel('63.143')).toBeNull()
    expect(bspMonthLabel('Foo-25')).toBeNull()
  })

  it('reads the fixture: 48 rates ascending, dashes / nbsp-dashes / blanks skipped, the Average footer ignored', () => {
    const pts = parseBspDay99(BSP_HTML)
    expect(pts).toHaveLength(48)
    expect(pts[0]).toEqual({ date: '2026-09-01', value: 57.012 })
    expect(pts[pts.length - 1]).toEqual({ date: '2026-11-06', value: 63.143 })
    expect(pts).toContainEqual({ date: '2026-10-29', value: 64.061 })
    expect(pts).toContainEqual({ date: '2026-11-03', value: 63.672 })
    const dates = pts.map((p) => p.date)
    expect(dates).toEqual([...dates].sort())
    expect(dates).not.toContain('2026-11-01')
    expect(dates).not.toContain('2026-09-06')
    expect(dates).not.toContain('2026-11-07')
    expect(dates.every((d) => /^2026-(09|10|11)-\d{2}$/.test(d))).toBe(true)
  })

  it('reads the LIVE page (captured 2026-11-11): an Excel export whose rows open with a spacer cell, so the day column is the one labelled Date, not the first non-month cell', () => {
    const table = htmlTables(BSP_LIVE_HTML)[0]
    expect(table.find((r) => r.includes('Date'))).toEqual(['', 'Date', '', 'Nov-25', 'Dec-25', 'Jan-26', 'Feb-26', 'Mar-26', 'Apr-26', 'May-26', 'Jun-26', 'Jul-26', 'Aug-26', 'Sep-26', 'Oct-26', 'Nov-26', ''])
    const pts = parseBspDay99(BSP_LIVE_HTML)
    expect(pts).toHaveLength(251)
    expect(pts[0]).toEqual({ date: '2025-11-03', value: 58.771 })
    expect(pts[pts.length - 1]).toEqual({ date: '2026-11-11', value: 63.04 })
    expect(pts).toContainEqual({ date: '2026-11-06', value: 63.143 }) // the booking rate the demo snapshot carries
    expect(pts).toContainEqual({ date: '2026-10-29', value: 64.061 }) // the year's weakest peso
    expect(pts).toContainEqual({ date: '2026-07-31', value: 61.432 }) // the only month with a 31st trading day
    const perMonth = new Map<string, number>()
    for (const p of pts) perMonth.set(p.date.slice(0, 7), (perMonth.get(p.date.slice(0, 7)) ?? 0) + 1)
    expect([...perMonth.values()]).toEqual([20, 18, 21, 19, 21, 19, 19, 21, 23, 19, 22, 22, 7])
    // The AVERAGE footer row (… 63.100 for Oct-26, 63.307 for Nov-26) is not a day row and never becomes a rate.
    expect(pts.some((p) => p.value === 63.307 || p.value === 63.1)).toBe(false)
  })

  it('finds the day column without a Date label: the non-month column holding the day numbers, wherever the spacer cells sit', () => {
    const rows = bspRows(10, 2).map((r) => ['', '', ...r.map(String), ''])
    const page = `<html><table><tr><td></td><td></td><td></td><td>Nov-25</td><td>Dec-25</td><td></td></tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></html>`
    const pts = parseBspDay99(page)
    expect(pts).toHaveLength(20)
    expect(pts[0]).toEqual({ date: '2025-11-01', value: 58 })
    // No non-month column holds a day number: the layout alarm, never a guess.
    const noDays = `<html><table><tr><td></td><td>Nov-25</td><td>Dec-25</td></tr>${Array.from({ length: 12 }, () => '<tr><td>x</td><td>58.1</td><td>58.2</td></tr>').join('')}</table></html>`
    expect(() => parseBspDay99(noDays)).toThrow(/no day column beside the months/)
  })

  it('refuses a page without a month header, a table too small to be the 13-month table, a rate on an impossible day, a stray word and a zero rate', () => {
    expect(() => parseBspDay99('<html><table><tr><td>Day</td><td>Rate</td></tr><tr><td>1</td><td>63.1</td></tr></table></html>')).toThrow(/no table with a month-label header row/)
    expect(() => parseBspDay99(bspPage(['Nov-25', 'Dec-25'], bspRows(5, 2)))).toThrow(new RegExp(`only 10 rate cells parsed, expected at least ${BSP_MIN_CELLS}`))
    expect(parseBspDay99(bspPage(['Nov-25', 'Dec-25'], bspRows(10, 2)))).toHaveLength(20)
    expect(() => parseBspDay99(bspPage(['Jan-26', 'Feb-26'], [...bspRows(10, 2), [30, '58.1', '58.2']]))).toThrow(/impossible date 2026-02-30/)
    expect(() => parseBspDay99(bspPage(['Jan-26', 'Feb-26'], [...bspRows(10, 2), [11, 'Holiday', '58.2']]))).toThrow(/unexpected cell "Holiday" under 2026-01 day 11/)
    expect(() => parseBspDay99(bspPage(['Jan-26', 'Feb-26'], [...bspRows(10, 2), [11, '0', '58.2']]))).toThrow(/non-positive rate 0/)
  })
})

describe('refreshBsp', () => {
  it('writes USDPHP_BSP from the day99 page under source bsp with the plain client name (BSP answers a claimed browser 403)', async () => {
    const { f, calls } = fake((url) => (url === BSP_DAY99_URL ? html(BSP_HTML) : new Response('nope', { status: 404 })))
    const summary = await refreshBsp(ctx(), { fetchImpl: f })
    expect(summary).toBe('bsp: USDPHP_BSP 48 points 2026-09-01 → 2026-11-06 (the page\'s trailing window)')
    expect(calls).toHaveLength(1)
    expect(headerOf(calls[0].init, 'user-agent')).toBe(PLAIN_UA)
    const rows = readSeries('USDPHP_BSP')
    expect(rows).toHaveLength(48)
    expect(rows.every((r) => r.source === 'bsp')).toBe(true)
    expect(rows.find((r) => r.date === '2026-11-06')?.value).toBe(63.143)
    expect(seriesStatus('USDPHP_BSP')).toEqual({ id: 'USDPHP_BSP', rows: 48, from: '2026-09-01', to: '2026-11-06', source: 'bsp' })
  })

  it('writes nothing when the page cannot be trusted, and is offline-safe', async () => {
    await expect(refreshBsp(ctx(), { fetchImpl: fake(() => html('<html><body>maintenance</body></html>')).f })).rejects.toThrow(/no table with a month-label header row/)
    await expect(refreshBsp(ctx(), { fetchImpl: fake(() => new Response('forbidden', { status: 403 })).f })).rejects.toThrow(/HTTP 403/)
    expect(seriesStatus('USDPHP_BSP').rows).toBe(0)
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fake(() => html(BSP_HTML))
    await expect(refreshBsp(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })
})

// --- Frankfurter ------------------------------------------------------------------------

const frankfurterBody = (rates: Record<string, number>) => ({ amount: 1.0, base: 'USD', start_date: Object.keys(rates)[0] ?? '2026-01-01', end_date: Object.keys(rates).at(-1) ?? '2026-01-01', rates: Object.fromEntries(Object.entries(rates).map(([d, v]) => [d, { PHP: v }])) })

describe('Frankfurter', () => {
  it('builds the v1 range URL, does UTC day arithmetic and cuts a range into ≤ 365-day chunks', () => {
    expect(frankfurterUrl('2024-01-01', '2024-12-30')).toBe('https://api.frankfurter.dev/v1/2024-01-01..2024-12-30?base=USD&symbols=PHP')
    expect(plusDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(plusDays('2023-12-31', 1)).toBe('2024-01-01')
    expect(plusDays('2026-11-11', -1)).toBe('2026-11-10')
    expect(frankfurterChunks('1999-01-04', '2000-01-10')).toEqual([
      ['1999-01-04', '2000-01-03'],
      ['2000-01-04', '2000-01-10'],
    ])
    expect(frankfurterChunks('2026-11-11', '2026-11-11')).toEqual([['2026-11-11', '2026-11-11']])
    expect(frankfurterChunks('2026-11-12', '2026-11-11')).toEqual([])
    const chunks = frankfurterChunks(FRANKFURTER_START, '2026-11-11')
    for (const [i, [a, b]] of chunks.entries()) {
      expect((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000).toBeLessThanOrEqual(364)
      if (i > 0) expect(a).toBe(plusDays(chunks[i - 1][1], 1))
    }
    expect(chunks[0][0]).toBe(FRANKFURTER_START)
    expect(chunks[chunks.length - 1][1]).toBe('2026-11-11')
    expect(() => frankfurterChunks('1999-1-4', '2000-01-10')).toThrow(/chunk bounds must be calendar dates/)
  })

  it('parses the rates object ascending and refuses any other shape', () => {
    expect(parseFrankfurter(frankfurterBody({ '2026-11-06': 63.017, '2026-11-05': 63.2 }))).toEqual([
      { date: '2026-11-05', value: 63.2 },
      { date: '2026-11-06', value: 63.017 },
    ])
    expect(parseFrankfurter({ amount: 1, base: 'USD', rates: {} })).toEqual([])
    expect(() => parseFrankfurter({ amount: 1, base: 'USD' })).toThrow(/no rates object/)
    expect(() => parseFrankfurter(null)).toThrow(/no rates object/)
    expect(() => parseFrankfurter({ rates: [] })).toThrow(/no rates object/)
    expect(() => parseFrankfurter({ rates: { '2026-02-30': { PHP: 63 } } })).toThrow(/unexpected date key "2026-02-30"/)
    expect(() => parseFrankfurter({ rates: { '2026-11-06': { EUR: 0.9 } } })).toThrow(/no PHP rate for 2026-11-06/)
    expect(() => parseFrankfurter({ rates: { '2026-11-06': { PHP: '63' } } })).toThrow(/no PHP rate/)
  })

  it('starts the day after the latest stored point, from 1999-01-04 when empty or forced, or at `since`', () => {
    expect(frankfurterStart({})).toBe(FRANKFURTER_START)
    upsertSeries('USDPHP_ECB', [{ date: '2026-11-05', value: 63.2 }], 'frankfurter')
    expect(frankfurterStart({})).toBe('2026-11-06')
    expect(frankfurterStart({ force: true })).toBe(FRANKFURTER_START)
    expect(frankfurterStart({ since: '2020-01-01' })).toBe('2020-01-01')
    expect(() => frankfurterStart({ since: '2020-1-1' })).toThrow(/since must be a calendar date/)
  })

  it('refreshFrankfurter: one incremental request to today, chunks written as they arrive, up to date without a request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T08:00:00Z'))
    upsertSeries('USDPHP_ECB', [{ date: '2026-11-05', value: 63.2 }], 'frankfurter')
    const { f, calls } = fake((url) => json(url.includes('2026-11-06..') ? frankfurterBody({ '2026-11-06': 63.017, '2026-11-09': 63.1, '2026-11-10': 63.05 }) : frankfurterBody({})))
    const summary = await refreshFrankfurter(ctx(), { fetchImpl: f })
    expect(calls.map((c) => c.url)).toEqual(['https://api.frankfurter.dev/v1/2026-11-06..2026-11-11?base=USD&symbols=PHP'])
    expect(summary).toBe('frankfurter: USDPHP_ECB 3 points 2026-11-06 → 2026-11-10 (1 request from 2026-11-06)')
    expect(readSeries('USDPHP_ECB').map((p) => [p.date, p.value, p.source])).toEqual([
      ['2026-11-05', 63.2, 'frankfurter'],
      ['2026-11-06', 63.017, 'frankfurter'],
      ['2026-11-09', 63.1, 'frankfurter'],
      ['2026-11-10', 63.05, 'frankfurter'],
    ])
    // The latest stored point is yesterday: today is still due (one request, an empty weekend-style answer).
    const again = await refreshFrankfurter(ctx(), { fetchImpl: f })
    expect(calls.map((c) => c.url)).toEqual([expect.stringContaining('2026-11-06..2026-11-11'), 'https://api.frankfurter.dev/v1/2026-11-11..2026-11-11?base=USD&symbols=PHP'])
    expect(again).toBe('frankfurter: USDPHP_ECB 0 points (1 request from 2026-11-11)')
    // With today's point stored nothing is due: no request at all.
    upsertSeries('USDPHP_ECB', [{ date: '2026-11-11', value: 63.0 }], 'frankfurter')
    expect(await refreshFrankfurter(ctx(), { fetchImpl: f })).toBe('frankfurter: USDPHP_ECB up to date (latest 2026-11-11); 0 new points')
    expect(calls).toHaveLength(2)
  })

  it('refreshFrankfurter: a full backfill walks every ≤ 365-day chunk from 1999-01-04 to today in order', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T08:00:00Z'))
    const expected = frankfurterChunks(FRANKFURTER_START, '2026-11-11')
    const { f, calls } = fake((url) => json(url.includes('1999-01-04..') ? frankfurterBody({ '1999-01-04': 39.1, '1999-01-05': 39.2 }) : frankfurterBody({})))
    const summary = await refreshFrankfurter(ctx(), { fetchImpl: f, force: true })
    expect(calls.map((c) => c.url)).toEqual(expected.map(([a, b]) => frankfurterUrl(a, b)))
    expect(summary).toBe(`frankfurter: USDPHP_ECB 2 points 1999-01-04 → 1999-01-05 (${expected.length} requests from 1999-01-04)`)
    expect(seriesStatus('USDPHP_ECB')).toMatchObject({ rows: 2, from: '1999-01-04', to: '1999-01-05', source: 'frankfurter' })
  })

  it('refreshFrankfurter: a bad chunk throws after the earlier chunks were written; offline throws before any request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2000-06-01T08:00:00Z'))
    const { f, calls } = fake((url) => (url.includes('1999-01-04..') ? json(frankfurterBody({ '1999-01-04': 39.1 })) : json({ message: 'not found' })))
    await expect(refreshFrankfurter(ctx(), { fetchImpl: f })).rejects.toThrow(/no rates object/)
    expect(calls).toHaveLength(2)
    expect(readSeries('USDPHP_ECB')).toHaveLength(1)
    vi.stubEnv('OFFLINE', '1')
    await expect(refreshFrankfurter(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(2)
  })
})

// --- NOAA ENSO --------------------------------------------------------------------------

describe('parseOniAscii', () => {
  it('dates each season on the first of its centre month and reads the real 2026 values of the fixtures', () => {
    const oni = parseOniAscii(ONI_TEXT, 'oni')
    expect(oni).toHaveLength(23)
    expect(oni[0]).toEqual({ date: '1950-01-01', value: -1.53 })
    expect(oni).toContainEqual({ date: '2025-12-01', value: 0.74 })
    expect(oni).toContainEqual({ date: '2026-07-01', value: 1.8 })
    expect(oni[oni.length - 1]).toEqual({ date: '2026-09-01', value: 2.46 })
    expect(oni.map((p) => p.date)).toEqual([...oni.map((p) => p.date)].sort())
    const roni = parseOniAscii(RONI_TEXT, 'roni')
    expect(roni[roni.length - 1]).toEqual({ date: '2026-09-01', value: 1.97 })
    expect(roni).toHaveLength(13)
  })

  it('finds the value column by header name (ANOM, else the index name, else the last column) rather than by position', () => {
    expect(parseOniAscii(' SEAS  YR  TOTAL  CLIM  ANOM  FLAG\n ASO  2026  29.08  26.62  2.46  1\n', 'oni')).toEqual([{ date: '2026-09-01', value: 2.46 }])
    expect(parseOniAscii(' SEAS  YR  NINO34  TROPICS  RONI\n ASO  2026  29.08  27.11  1.97\n', 'roni')).toEqual([{ date: '2026-09-01', value: 1.97 }])
    expect(parseOniAscii(' SEAS  YR  VALUE\n ndj  2025  0.74\n', 'oni')).toEqual([{ date: '2025-12-01', value: 0.74 }])
  })

  it('refuses a file it cannot trust: no header, a stray line, an unreadable value, a sentinel, a duplicate season', () => {
    expect(() => parseOniAscii('no header here\n ASO 2026 29.08 2.46\n', 'oni')).toThrow(/no header line naming SEAS and YR/)
    expect(() => parseOniAscii(`${ONI_TEXT}Data updated 2026-11-05\n`, 'oni')).toThrow(/unexpected line "Data updated 2026-11-05" — not a season row/)
    expect(() => parseOniAscii(' SEAS YR TOTAL ANOM\n ASO 2026 29.08 xx\n', 'oni')).toThrow(/cannot read the ANOM value/)
    expect(() => parseOniAscii(' SEAS YR TOTAL ANOM\n ASO 2026 29.08 -99.9\n', 'oni')).toThrow(/implausible anomaly -99.9/)
    expect(() => parseOniAscii(' SEAS YR TOTAL ANOM\n ASO 20x6 29.08 2.46\n', 'oni')).toThrow(/cannot read the year/)
    expect(() => parseOniAscii(' SEAS YR TOTAL ANOM\n ASO 2026 29.08 2.46\n ASO 2026 29.08 2.46\n', 'oni')).toThrow(/appears twice/)
    expect(() => parseOniAscii(' SEAS YR\n ASO 2026\n', 'oni')).toThrow(/value column cannot be the season or year column/)
  })
})

describe('ensoPhaseOf / ensoState', () => {
  it('maps ONI to the five regimes with ±0.5 and ±1.5 thresholds', () => {
    expect(ensoPhaseOf(2.46)).toBe('el_nino_strong')
    expect(ensoPhaseOf(1.5)).toBe('el_nino_strong')
    expect(ensoPhaseOf(0.7)).toBe('el_nino')
    expect(ensoPhaseOf(0.5)).toBe('el_nino')
    expect(ensoPhaseOf(0.49)).toBe('neutral')
    expect(ensoPhaseOf(-0.49)).toBe('neutral')
    expect(ensoPhaseOf(-0.5)).toBe('la_nina')
    expect(ensoPhaseOf(-1.5)).toBe('la_nina_strong')
  })

  it('answers from the latest season whose availableAt (catalog lag 70 days from the centre-month date: the season has closed and CPC has posted it) is on or before the date', () => {
    expect(ensoState('2026-11-11')).toBeNull()
    upsertSeries('ENSO_ONI', parseOniAscii(ONI_TEXT, 'oni'), 'noaa')
    const spec = procSeries('ENSO_ONI')
    expect(spec?.publicationLagDays).toBe(70)
    expect(procSeries('ENSO_RONI')?.publicationLagDays).toBe(70)
    // 'ASO 2026' (Aug–Oct, stored 2026-09-01) closes on 2026-10-31 and is usable from 2026-11-10 — never inside its own window.
    expect(availableAt(spec!, '2026-09-01')).toBe('2026-11-10')
    expect(ensoState('2026-09-10')).toEqual({ phase: 'el_nino_strong', oni: 1.8, season: '2026-07-01', availableAt: '2026-09-09', source: 'noaa' })
    expect(ensoState('2026-10-09')?.season).toBe('2026-07-01')
    expect(ensoState('2026-10-10')).toEqual({ phase: 'el_nino_strong', oni: 2.16, season: '2026-08-01', availableAt: '2026-10-10', source: 'noaa' })
    // Mid-October: JAS is the latest closed-and-posted season; ASO is still running.
    expect(ensoState('2026-10-15')?.season).toBe('2026-08-01')
    expect(ensoState('2026-11-09')?.season).toBe('2026-08-01')
    expect(ensoState('2026-11-10')).toEqual({ phase: 'el_nino_strong', oni: 2.46, season: '2026-09-01', availableAt: '2026-11-10', source: 'noaa' })
    expect(ensoState('2026-11-11T08:00:00Z')).toMatchObject({ season: '2026-09-01' })
    expect(ensoState('1950-03-11')).toBeNull()
    expect(ensoState('1950-03-12')).toMatchObject({ phase: 'la_nina_strong', oni: -1.53, season: '1950-01-01', availableAt: '1950-03-12' })
    expect(() => ensoState('yesterday')).toThrow(/date must be YYYY-MM-DD/)
  })
})

const ensoFake = (fail: string[] = []) =>
  fake((url) => {
    if (fail.includes(url)) return serverError()
    if (url === NOAA_INDEX_URL.oni) return plain(ONI_TEXT)
    if (url === NOAA_INDEX_URL.roni) return plain(RONI_TEXT)
    return new Response('nope', { status: 404 })
  })

describe('refreshEnso', () => {
  it('writes ENSO_ONI and ENSO_RONI under source noaa, one request per file', async () => {
    const { f, calls } = ensoFake()
    const summary = await refreshEnso(ctx(), { fetchImpl: f })
    expect(summary).toBe('noaa: 2/2 series · 36 points · ENSO_ONI 23 pts 1950-01-01→2026-09-01 · ENSO_RONI 13 pts 1950-01-01→2026-09-01')
    expect(calls.map((c) => c.url)).toEqual([NOAA_INDEX_URL.oni, NOAA_INDEX_URL.roni])
    expect(readSeries('ENSO_ONI').at(-1)).toEqual({ seriesId: 'ENSO_ONI', date: '2026-09-01', value: 2.46, source: 'noaa' })
    expect(readSeries('ENSO_RONI').at(-1)).toEqual({ seriesId: 'ENSO_RONI', date: '2026-09-01', value: 1.97, source: 'noaa' })
  })

  it('isolates a failing file, throws when both fail, and is offline-safe', async () => {
    const c = ctx()
    const summary = await refreshEnso(c, { fetchImpl: ensoFake([NOAA_INDEX_URL.roni]).f })
    expect(summary).toMatch(/^noaa: 1\/2 series · 23 points · ENSO_ONI 23 pts .* · error: ENSO_RONI: HTTP 500 @ /)
    expect(seriesStatus('ENSO_RONI').rows).toBe(0)
    expect(c.logs).toHaveLength(1)
    await expect(refreshEnso(ctx(), { fetchImpl: ensoFake([NOAA_INDEX_URL.oni, NOAA_INDEX_URL.roni]).f })).rejects.toThrow(/every series failed/)
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = ensoFake()
    await expect(refreshEnso(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })
})

// --- SRA --------------------------------------------------------------------------------

const SRA_TOKEN = '6bcEA0Vfovg3mED'
const SRA_PDF_URL = `https://www.sra.gov.ph/view_file/millsite_prices/${SRA_TOKEN}`
const SRA_HOME = `<html><body><div class="situation"><a href="/view_file/millsite_prices/${SRA_TOKEN}">Millsite Prices</a> <a href="/view_file/metro_manila_prices/oQXycKYQTPhYCNS">Metro Manila Prices</a></div></body></html>`
const PDF_BYTES = new TextEncoder().encode('%PDF-1.4 fake bytes for the sha256 only')
const sraExtract = (text = SRA_TEXT) => async () => ({ text, pages: 1 })

describe('parseSraMillsiteText', () => {
  it('finds the current token on the homepage', () => {
    expect(sraMillsiteToken(SRA_HOME)).toBe(SRA_TOKEN)
    expect(sraMillsiteToken('<a href="https://www.sra.gov.ph/view_file/millsite_prices/VfohKw9e5OD7amq">x</a>')).toBe('VfohKw9e5OD7amq')
    expect(sraMillsiteToken('<a href="/view_file/metro_manila_prices/oQXycKYQTPhYCNS">x</a>')).toBeNull()
  })

  it('reads the period date in the spellings a bulletin may use and skips lines that do not start with a day', () => {
    expect(sraPeriodDate('October 11, 2026 - 2,599.08')).toEqual({ date: '2026-10-11', rest: '- 2,599.08' })
    expect(sraPeriodDate('Oct. 11, 2026 x')).toEqual({ date: '2026-10-11', rest: 'x' })
    expect(sraPeriodDate('11 Oct 2026 x')).toEqual({ date: '2026-10-11', rest: 'x' })
    expect(sraPeriodDate('11-Oct-26 x')).toEqual({ date: '2026-10-11', rest: 'x' })
    expect(sraPeriodDate('2026-10-11 x')).toEqual({ date: '2026-10-11', rest: 'x' })
    // A slashed numeric date is refused, not read month-first: '10/11/2026' is 11 October or 10 November.
    expect(() => sraPeriodDate('10/11/2026 x')).toThrow(/"10\/11\/2026 x" is a slashed numeric date — the day\/month order is ambiguous/)
    expect(() => sraPeriodDate('Week of 11/10/2026 - 1 1')).toThrow(/ambiguous/)
    expect(() => sraPeriodDate('25/10/26 x')).toThrow(/ambiguous/)
    expect(() => parseSraMillsiteText('10/11/2026 - 2,599.08 2,599.08')).toThrow(/ambiguous/)
    expect(sraPeriodDate('Week of October 11, 2026 x')).toEqual({ date: '2026-10-11', rest: 'x' })
    expect(sraPeriodDate('Week ending: 11 October 2026')).toEqual({ date: '2026-10-11', rest: '' })
    expect(sraPeriodDate('PERIOD "A" US QUOTA')).toBeNull()
    expect(sraPeriodDate('October 2026 (month to date) - 2,576.30')).toBeNull()
    expect(sraPeriodDate('CROP YEAR 2026-2027')).toBeNull()
    expect(() => sraPeriodDate('February 30, 2026 - 1 1')).toThrow(/impossible date/)
  })

  it('reads the fixture: two priced weeks, the Terminated week and the month-to-date line skipped, A empty', () => {
    expect(parseSraMillsiteText(SRA_TEXT)).toEqual([
      { weekOf: '2026-10-04', aUsQuotaPhpPerLkg: null, bDomesticPhpPerLkg: 2553.52, compositePhpPerLkg: 2553.52, molassesPhpPerT: 18400 },
      { weekOf: '2026-10-11', aUsQuotaPhpPerLkg: null, bDomesticPhpPerLkg: 2599.08, compositePhpPerLkg: 2599.08, molassesPhpPerT: 18400 },
    ])
    expect(sraPoints(parseSraMillsiteText(SRA_TEXT))).toEqual([
      { date: '2026-10-04', value: 51070.4 },
      { date: '2026-10-11', value: 51981.6 },
    ])
    expect(LKG_PER_TONNE).toBe(20)
    expect(parseSraMillsiteText('October 11, 2026 2,500.00 2,599.08 2,599.08')).toEqual([{ weekOf: '2026-10-11', aUsQuotaPhpPerLkg: 2500, bDomesticPhpPerLkg: 2599.08, compositePhpPerLkg: 2599.08, molassesPhpPerT: null }])
    expect(parseSraMillsiteText('October 11, 2026 - - - 18,400.00')).toEqual([])
    expect(parseSraMillsiteText('')).toEqual([])
  })

  it('refuses a row it cannot trust: too few cells, a stray word, a composite outside the PHP/LKg band, a repeated week', () => {
    expect(() => parseSraMillsiteText('October 11, 2026 2,599.08')).toThrow(/has 1 cell\(s\); expected A, B, Composite/)
    expect(() => parseSraMillsiteText('October 11, 2026 - 2,599.08 abc')).toThrow(/unexpected cell "abc" in the row for 2026-10-11/)
    expect(() => parseSraMillsiteText('October 11, 2026 2,599.08 2,599.08 18,400.00')).toThrow(/composite 18400 PHP\/LKg for 2026-10-11 is outside 500–6000/)
    expect(() => parseSraMillsiteText('October 11, 2026 - 1 1\nOctober 11, 2026 - 2 2')).toThrow(/outside 500–6000/)
    expect(() => parseSraMillsiteText('October 11, 2026 - 2,599.08 2,599.08\n11-Oct-26 - 2,599.08 2,599.08')).toThrow(/week of 2026-10-11 appears twice/)
  })
})

describe('refreshSra', () => {
  const sraFake = (answers: Partial<Record<'home' | 'pdf', () => Response>> = {}) =>
    fake((url) => {
      if (url === SRA_HOME_URL) return (answers.home ?? (() => html(SRA_HOME)))()
      if (url === SRA_PDF_URL) return (answers.pdf ?? (() => pdf(PDF_BYTES)))()
      return new Response('nope', { status: 404 })
    })

  it('homepage → token → PDF → text → PH_SUGAR_MILLSITE_COMPOSITE in PHP/t, the bulletin stored as a document; a re-run is a no-op', async () => {
    const { f, calls } = sraFake()
    const c = ctx()
    const summary = await refreshSra(c, { fetchImpl: f, extract: sraExtract() })
    expect(summary).toBe(`sra: ${SRA_SERIES_ID} 2 points 2026-10-04 → 2026-10-11 (PHP/t = composite PHP/LKg × 20; document sra:millsite_prices:${SRA_TOKEN} inserted)`)
    expect(calls.map((x) => x.url)).toEqual([SRA_HOME_URL, SRA_PDF_URL])
    expect(headerOf(calls[1].init, 'accept')).toContain('application/pdf')
    expect(readSeries(SRA_SERIES_ID).map((p) => [p.date, p.value, p.source])).toEqual([
      ['2026-10-04', 51070.4, 'sra'],
      ['2026-10-11', 51981.6, 'sra'],
    ])
    const docs = listDocuments('sra')
    expect(docs).toHaveLength(1)
    expect(docs[0]).toMatchObject({ source: 'sra', docKey: `sra:millsite_prices:${SRA_TOKEN}`, url: SRA_PDF_URL, publishedAt: '2026-10-11', pages: 1, sha256: sha256(PDF_BYTES), title: 'SRA weekly millsite prices (week of 2026-10-11)' })
    expect(getDocument(`sra:millsite_prices:${SRA_TOKEN}`)?.text).toBe(SRA_TEXT)
    expect(docs[0].excerpt.length).toBeGreaterThan(0)
    expect(c.logs).toEqual([])
    const again = await refreshSra(ctx(), { fetchImpl: f, extract: sraExtract() })
    expect(again).toContain('unchanged')
    expect(listDocuments('sra')).toHaveLength(1)
    expect(seriesStatus(SRA_SERIES_ID).rows).toBe(2)
  })

  it('soft-fails on a missing link, a 403, an HTML page instead of the PDF, an extractor failure and a bulletin without price rows — writing nothing', async () => {
    const soft = async (f: typeof fetch, extract = sraExtract()) => {
      const c = ctx()
      const summary = await refreshSra(c, { fetchImpl: f, extract })
      expect(summary).toMatch(new RegExp(`^sra: not loaded — .*; ${SRA_SERIES_ID} unchanged \\(0 rows stored\\)$`))
      expect(c.logs).toHaveLength(1)
      expect(c.logs[0]).toMatch(/^sra: soft error — /)
      return summary
    }
    expect(await soft(sraFake({ home: () => html('<html><body>no links today</body></html>') }).f)).toContain('no /view_file/millsite_prices/<token> link found on https://www.sra.gov.ph/')
    expect(await soft(sraFake({ home: () => new Response('forbidden', { status: 403 }) }).f)).toContain('HTTP 403 @ https://www.sra.gov.ph/')
    expect(await soft(sraFake({ pdf: () => html('<html><body>login</body></html>') }).f)).toContain('not released: HTML page instead of the file')
    expect(await soft(sraFake().f, async () => { throw new Error('pdf.js could not load') })).toContain('pdf.js could not load')
    expect(await soft(sraFake().f, sraExtract('SUGAR REGULATORY ADMINISTRATION\nPERIOD A B COMPOSITE\n'))).toContain('yielded no price row')
    expect(await soft(sraFake().f, sraExtract('October 11, 2026 2,599.08 2,599.08 18,400.00'))).toContain('outside 500–6000')
    // A repo refusal AFTER the series write (upsertDocument refuses a fractional page count) rolls the series back: both writes share one transaction, so 'unchanged (0 rows stored)' stays true.
    expect(await soft(sraFake().f, async () => ({ text: SRA_TEXT, pages: 1.5 }))).toContain('pages must be null or a non-negative integer')
    expect(seriesStatus(SRA_SERIES_ID).rows).toBe(0)
    expect(listDocuments('sra')).toEqual([])
  })

  it('does not soften OfflineError: the job layer must see it', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = sraFake()
    await expect(refreshSra(ctx(), { fetchImpl: f, extract: sraExtract() })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })
})

// --- PSA ---------------------------------------------------------------------------------

/** A json-stat2 dataset with the PSA split Year × Period dimensions and pinned categories. */
function pxDataset(years: string[], periods: string[], value: (number | string | null)[], periodName = 'Period'): JsonStat2 {
  const index = (codes: string[]) => Object.fromEntries(codes.map((c, i) => [c, i]))
  return {
    version: '2.0',
    class: 'dataset',
    id: ['Pinned', 'Geolocation', 'Year', periodName],
    size: [1, 1, years.length, periods.length],
    dimension: {
      Pinned: { category: { index: { '0': 0 }, label: { '0': 'All' } } },
      Geolocation: { category: { index: { '608': 0 }, label: { '608': 'PHILIPPINES' } } },
      Year: { category: { index: index(years.map((_, i) => String(10 + i))), label: Object.fromEntries(years.map((y, i) => [String(10 + i), y])) } },
      [periodName]: { category: { index: index(periods.map((_, i) => String(i))), label: Object.fromEntries(periods.map((p, i) => [String(i), p])) } },
    },
    value,
  }
}
const QUARTERLY = pxDataset(['2025', '2026'], ['01 Jan', '01 Apr', '01 Jul', '01 Oct', 'Annual'], [9.1, 9.2, 9.3, 9.4, 37, 9.5, 9.6, null, null, null])
const MONTHLY_AFN12 = pxDataset(['2026'], ['August', 'September'], [310.5, 315.2], 'Month')

const psaFake = (fail: string[] = [], tweak: (table: string, js: JsonStat2) => JsonStat2 = (_, js) => js) =>
  fake((url) => {
    const table = url.replace('https://openstat.psa.gov.ph/PXWeb/api/v1/en/', '')
    if (fail.includes(table)) return serverError()
    const js = table.includes('0032M4AFN01') ? PX_FIXTURE : table.includes('0032M4AFN12') ? MONTHLY_AFN12 : QUARTERLY
    return json(tweak(table, js))
  })

describe('refreshPsa', () => {
  it('serves the seven catalog series with the time kind of their frequency', () => {
    expect(pxwebProcSpecs().map((s) => s.id)).toEqual(['PH_CORN_FARMGATE_YELLOW', 'PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'])
    expect(pxTimeKind({ frequency: 'quarterly' })).toBe('quarter')
    expect(pxTimeKind({ frequency: 'monthly' })).toBe('month')
  })

  it('POSTs one JSON-stat query per series (its pinned selection in the body) and writes every series under source psa', async () => {
    const { f, calls } = psaFake()
    const summary = await refreshPsa(ctx(), { fetchImpl: f })
    // 3 (corn, monthly fixture) + 4 quarterly series × 6 + 2 monthly AFN12 series × 2 = 31 points
    expect(summary).toMatch(/^psa: 7\/7 series · 31 points · PH_CORN_FARMGATE_YELLOW 3 pts 2025-08-01→2026-08-01 · PH_SWINE_INV_TOTAL 6 pts 2025-01-01→2026-04-01/)
    expect(calls).toHaveLength(7)
    expect(calls.every((c) => c.init.method === 'POST')).toBe(true)
    expect(calls[0].url).toBe('https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      query: [
        { code: 'Commodity', selection: { filter: 'item', values: ['3'] } },
        { code: 'Geolocation', selection: { filter: 'item', values: ['000000000'] } },
      ],
      response: { format: 'json-stat' },
    })
    expect(readSeries('PH_CORN_FARMGATE_YELLOW').map((p) => [p.date, p.value, p.source])).toEqual([
      ['2025-08-01', 14.52, 'psa'],
      ['2025-09-01', 14.87, 'psa'],
      ['2026-08-01', 16.31, 'psa'],
    ])
    expect(readSeries('PH_BROILER_INV').map((p) => p.date)).toEqual(['2025-01-01', '2025-04-01', '2025-07-01', '2025-10-01', '2026-01-01', '2026-04-01'])
    expect(readSeries('PH_HOG_FARMGATE').map((p) => [p.date, p.value])).toEqual([
      ['2026-08-01', 310.5],
      ['2026-09-01', 315.2],
    ])
  })

  it('records a failing table or an unreadable period label as an error while writing the others; throws when all fail; offline-safe', async () => {
    const c = ctx()
    const broken = (table: string, js: JsonStat2): JsonStat2 => (table.includes('0032M4AFN12') ? { ...js, dimension: { ...js.dimension, Month: { category: { index: { '0': 0, '1': 1 }, label: { '0': 'Wk 31', '1': 'Wk 35' } } } } } : js)
    const summary = await refreshPsa(c, { fetchImpl: psaFake(['DB/2E/LP/INV/NEW/0032E4FINS0.px'], broken).f })
    expect(summary).toMatch(/^psa: 3\/7 series/)
    expect(summary).toMatch(/error: PH_SWINE_INV_TOTAL: HTTP 500 @ https:\/\/openstat\.psa\.gov\.ph\/PXWeb\/api\/v1\/en\/DB\/2E\/LP\/INV\/NEW\/0032E4FINS0\.px/)
    expect(summary).toMatch(/error: PH_HOG_FARMGATE: cannot read the period label "Wk 31"/)
    expect(seriesStatus('PH_SWINE_INV_TOTAL').rows).toBe(0)
    expect(seriesStatus('PH_HOG_FARMGATE').rows).toBe(0)
    expect(seriesStatus('PH_BROILER_INV').rows).toBe(6)
    expect(c.logs).toHaveLength(4)
    await expect(refreshPsa(ctx(), { fetchImpl: fake(() => serverError()).f })).rejects.toThrow(/every series failed/)
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = psaFake()
    await expect(refreshPsa(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })
})

// --- derived basis -----------------------------------------------------------------------

const IMF_CORN = [
  { date: '2026-09-01', value: 210 },
  { date: '2026-10-01', value: 205 },
  { date: '2026-11-01', value: 200 },
]
const ZC_CLOSES = [
  { date: '2026-09-02', close: 420 },
  { date: '2026-09-03', close: 430 },
  { date: '2026-10-05', close: 440 },
  { date: '2026-10-06', close: 0 },
]
const bars = (symbol: string, source: string) => ZC_CLOSES.map((b) => ({ symbol, date: b.date, close: b.close, source }))
const corn = (cPerBu: number): number => usdPerTonne('corn', cPerBu)!

describe('derived basis', () => {
  it('monthlyAverage keys means on the first of the month and ignores non-finite values', () => {
    expect(monthlyAverage([{ date: '2026-10-03', value: 4 }, { date: '2026-10-04', value: 6 }, { date: '2026-11-02', value: 10 }, { date: '2026-11-03', value: NaN }, { date: '2026-09-30', value: 1 }])).toEqual([
      { date: '2026-09-01', value: 1 },
      { date: '2026-10-01', value: 5 },
      { date: '2026-11-01', value: 10 },
    ])
    expect(monthlyAverage([])).toEqual([])
  })

  it('reads the legs off the catalog: the IMF series and the hedge root of the front, with the asset for the tonne conversion', () => {
    const [cornSpec, wheatSpec] = derivedProcSpecs()
    expect(basisLegs(cornSpec)).toEqual({ id: 'BASIS_GULF_CORN', imfId: 'PMAIZMTUSDM', root: 'ZC', asset: 'corn' })
    expect(basisLegs(wheatSpec)).toEqual({ id: 'BASIS_GULF_WHEAT', imfId: 'PWHEAMTUSDM', root: 'ZW', asset: 'wheat' })
    expect(() => basisLegs({ ...cornSpec, fetch: { kind: 'derived', of: ['PMAIZMTUSDM', 'USDPHP.c.0'] } })).toThrow(/must name an IMF series and a commodity front/)
    expect(HEDGE_ROOT_SPECS.ZC.yahoo).toBe('ZC=F')
  })

  it('basisPoints = IMF monthly − monthly average front in USD/t, only for months with both legs', () => {
    const pts = basisPoints(IMF_CORN, ZC_CLOSES.filter((b) => b.close > 0).map((b) => ({ date: b.date, value: b.close })), 'corn')
    expect(pts).toEqual([
      { date: '2026-09-01', value: Number((210 - corn(425)).toFixed(6)) },
      { date: '2026-10-01', value: Number((205 - corn(440)).toFixed(6)) },
    ])
    expect(pts[0].value).toBeCloseTo(210 - 425 * 0.393683, 6)
  })

  it('frontBars prefers the Yahoo continuous front, falls back to the Databento front, drops non-positive closes, null when neither is stored', () => {
    expect(frontBars('ZC')).toBeNull()
    upsertDailyBars(bars('ZC.c.0', 'databento'))
    expect(frontBars('ZC')).toMatchObject({ symbol: 'ZC.c.0', source: 'databento' })
    expect(frontBars('ZC')?.points.map((p) => p.date)).toEqual(['2026-09-02', '2026-09-03', '2026-10-05'])
    upsertDailyBars(bars('ZC=F', 'yahoo'))
    expect(frontBars('ZC')).toMatchObject({ symbol: 'ZC=F', source: 'yahoo' })
    expect(frontBars('ZW')).toBeNull()
  })

  it('refreshDerived names the missing leg while a series stays empty, then writes BASIS_GULF_CORN under source derived', async () => {
    const empty = await refreshDerived(ctx())
    expect(empty).toBe('derived: 2 series · 0 points · BASIS_GULF_CORN 0 months (no PMAIZMTUSDM points stored (fred source); no ZC=F or ZC.c.0 daily bars stored — run npm run data:yahoo) · BASIS_GULF_WHEAT 0 months (no PWHEAMTUSDM points stored (fred source); no ZW=F or ZW.c.0 daily bars stored — run npm run data:yahoo)')
    upsertSeries('PMAIZMTUSDM', IMF_CORN, 'fred')
    expect(await refreshDerived(ctx())).toContain('BASIS_GULF_CORN 0 months (no ZC=F or ZC.c.0 daily bars stored — run npm run data:yahoo)')
    upsertDailyBars(bars('ZC=F', 'yahoo'))
    const summary = await refreshDerived(ctx())
    expect(summary).toContain('derived: 2 series · 2 points · BASIS_GULF_CORN 2 months 2026-09-01→2026-10-01 (PMAIZMTUSDM − ZC=F yahoo)')
    expect(readSeries('BASIS_GULF_CORN')).toEqual([
      { seriesId: 'BASIS_GULF_CORN', date: '2026-09-01', value: Number((210 - corn(425)).toFixed(6)), source: 'derived' },
      { seriesId: 'BASIS_GULF_CORN', date: '2026-10-01', value: Number((205 - corn(440)).toFixed(6)), source: 'derived' },
    ])
    expect(seriesStatus('BASIS_GULF_WHEAT').rows).toBe(0)
  })
})

// --- FRED ---------------------------------------------------------------------------------

const FRED_CSV = 'observation_date,PMAIZMTUSDM\n2026-09-01,210.5\n2026-10-01,205.1\n2026-11-01,.\n'
/** `fail` ids answer 404; `empty` ids answer a 200 text/plain outage notice (not a FRED CSV: parses to no observation). */
const fredFake = (fail: string[] = [], empty: string[] = []) =>
  fake((url) => {
    const u = new URL(url)
    const id = u.searchParams.get('id') ?? u.searchParams.get('series_id') ?? ''
    if (fail.includes(id)) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } })
    if (empty.includes(id)) return plain('Service temporarily unavailable, try again later')
    if (u.hostname === 'api.stlouisfed.org') return json({ observations: [{ date: '2026-09-01', value: '210.5' }, { date: '2026-10-01', value: '205.1' }] })
    return csv(FRED_CSV)
  })

describe('refreshFredProcSeries', () => {
  beforeEach(() => vi.stubEnv('FRED_API_KEY', ''))

  it('serves the nine fred-kind catalog entries and never PBARLUSDM', () => {
    expect(fredProcSpecs().map((s) => s.fetch.fredId)).toEqual(['PMAIZMTUSDM', 'PWHEAMTUSDM', 'PSMEAUSDM', 'PSUGAISAUSDM', 'PPOILUSDM', 'PRICENPQUSDM', 'PCU483111483111', 'DDFUELUSGULF', 'WPU012'])
    expect(fredProcSpecs().some((s) => PROC_REFERENCED_SERIES.includes(s.fetch.fredId))).toBe(false)
  })

  it('starts from the latest stored date, from 1990 when empty or forced, or at `since`', () => {
    expect(fredStartDate('PMAIZMTUSDM', {})).toBe(FRED_HISTORY_FROM)
    upsertSeries('PMAIZMTUSDM', [{ date: '2026-10-01', value: 205.1 }], 'fred')
    expect(fredStartDate('PMAIZMTUSDM', {})).toBe('2026-10-01')
    expect(fredStartDate('PMAIZMTUSDM', { force: true })).toBe(FRED_HISTORY_FROM)
    expect(fredStartDate('PMAIZMTUSDM', { since: '2020-01-01' })).toBe('2020-01-01')
    expect(() => fredStartDate('PMAIZMTUSDM', { since: '2020' })).toThrow(/since must be a calendar date/)
  })

  it('viaProcFetch hands fetchFredSeries a fetch that goes through procFetch (the plain client name FRED answers — it never answers a claimed browser — Accept passthrough, OFFLINE at call time)', async () => {
    const { f, calls } = fake(() => csv('observation_date,X\n2026-01-01,1\n'))
    const res = await viaProcFetch(f)('https://fred.stlouisfed.org/graph/fredgraph.csv?id=X', { headers: { Accept: 'text/csv' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv')
    expect(await res.text()).toBe('observation_date,X\n2026-01-01,1\n')
    expect(headerOf(calls[0].init, 'user-agent')).toBe(PLAIN_UA)
    expect(headerOf(calls[0].init, 'accept')).toBe('text/csv')
    vi.stubEnv('OFFLINE', '1')
    await expect(viaProcFetch(f)('https://fred.stlouisfed.org/graph/fredgraph.csv?id=X')).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(1)
  })

  it('keyless: one fredgraph.csv request per series from 1990, written under source fred; incremental and forced starts', async () => {
    const { f, calls } = fredFake()
    const summary = await refreshFredProcSeries(ctx(), { fetchImpl: f })
    expect(summary).toMatch(/^fred: 9\/9 series · 18 points · 2026-09-01 → 2026-10-01 · via csv · PMAIZMTUSDM 2 pts 2026-09-01→2026-10-01/)
    expect(calls).toHaveLength(9)
    expect(calls[0].url).toBe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=PMAIZMTUSDM&cosd=1990-01-01')
    expect(calls.every((c) => new URL(c.url).searchParams.get('cosd') === FRED_HISTORY_FROM)).toBe(true)
    expect(calls.some((c) => c.url.includes('PBARLUSDM'))).toBe(false)
    expect(headerOf(calls[0].init, 'accept')).toBe('text/csv')
    expect(headerOf(calls[0].init, 'user-agent')).toBe(PLAIN_UA)
    expect(readSeries('PMAIZMTUSDM').map((p) => [p.date, p.value, p.source])).toEqual([
      ['2026-09-01', 210.5, 'fred'],
      ['2026-10-01', 205.1, 'fred'],
    ])
    expect(seriesStatus('WPU012')).toMatchObject({ rows: 2, source: 'fred' })

    const second = fredFake()
    await refreshFredProcSeries(ctx(), { fetchImpl: second.f })
    expect(second.calls.map((c) => new URL(c.url).searchParams.get('cosd'))).toEqual(Array(9).fill('2026-10-01'))
    const forced = fredFake()
    await refreshFredProcSeries(ctx(), { fetchImpl: forced.f, force: true })
    expect(forced.calls.every((c) => new URL(c.url).searchParams.get('cosd') === FRED_HISTORY_FROM)).toBe(true)
    const since = fredFake()
    await refreshFredProcSeries(ctx(), { fetchImpl: since.f, since: '2024-01-01' })
    expect(since.calls.every((c) => new URL(c.url).searchParams.get('cosd') === '2024-01-01')).toBe(true)
  })

  it('with a FRED key: the JSON observations API with observation_start, reported as via api', async () => {
    vi.stubEnv('FRED_API_KEY', 'test-key')
    const { f, calls } = fredFake()
    const summary = await refreshFredProcSeries(ctx(), { fetchImpl: f })
    expect(summary).toContain('via api')
    const u = new URL(calls[0].url)
    expect(u.origin + u.pathname).toBe('https://api.stlouisfed.org/fred/series/observations')
    expect(u.searchParams.get('series_id')).toBe('PMAIZMTUSDM')
    expect(u.searchParams.get('api_key')).toBe('test-key')
    expect(u.searchParams.get('observation_start')).toBe(FRED_HISTORY_FROM)
    expect(readSeries('PSMEAUSDM').map((p) => p.value)).toEqual([210.5, 205.1])
  })

  it('isolates a failing series (an HttpError with the masked URL), throws when all fail, and is offline-safe', async () => {
    const c = ctx()
    const summary = await refreshFredProcSeries(c, { fetchImpl: fredFake(['WPU012']).f })
    expect(summary).toMatch(/^fred: 8\/9 series · 16 points/)
    expect(summary).toMatch(/error: WPU012: HTTP 404 @ https:\/\/fred\.stlouisfed\.org\/graph\/fredgraph\.csv\?id=WPU012&cosd=1990-01-01/)
    expect(seriesStatus('WPU012').rows).toBe(0)
    expect(seriesStatus('PMAIZMTUSDM').rows).toBe(2)
    expect(c.logs).toHaveLength(1)
    await expect(refreshFredProcSeries(ctx(), { fetchImpl: fredFake(fredProcSpecs().map((s) => s.fetch.fredId)).f })).rejects.toThrow(/every series failed/)
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fredFake()
    await expect(refreshFredProcSeries(ctx(), { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })

  it('records a series that yields no observation as an error — a 200 that is not a FRED CSV never counts as written — and throws when every series is empty', async () => {
    const c = ctx()
    const summary = await refreshFredProcSeries(c, { fetchImpl: fredFake([], ['WPU012']).f })
    expect(summary).toMatch(/^fred: 8\/9 series · 16 points · 2026-09-01 → 2026-10-01 · via csv/)
    expect(summary).toContain('error: WPU012: 0 observations from 1990-01-01 (FRED answered with no parseable rows)')
    expect(summary).not.toContain('0 pts')
    expect(seriesStatus('WPU012').rows).toBe(0)
    expect(seriesStatus('PMAIZMTUSDM').rows).toBe(2)
    expect(c.logs).toEqual(['fred: WPU012 failed — 0 observations from 1990-01-01 (FRED answered with no parseable rows)'])
    // Incremental: the stored latest point is re-returned, so an empty answer is still an error, named from that date.
    const again = ctx()
    expect(await refreshFredProcSeries(again, { fetchImpl: fredFake([], ['PMAIZMTUSDM']).f })).toContain('error: PMAIZMTUSDM: 0 observations from 2026-10-01')
    expect(seriesStatus('PMAIZMTUSDM').rows).toBe(2)
    await expect(refreshFredProcSeries(ctx(), { fetchImpl: fredFake([], fredProcSpecs().map((s) => s.fetch.fredId)).f })).rejects.toThrow(/^fred: every series failed — PMAIZMTUSDM: 0 observations from 2026-10-01 \(FRED answered with no parseable rows\) · PWHEAMTUSDM: 0 observations/)
  })
})
