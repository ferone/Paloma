import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetRateLimitForTests, __setClockForTests, OfflineError } from './http.js'
import { PXWEB_BASE, PXWEB_FORMAT, buildQuery, fetchPxTable, fromJsonStat1, isJsonStat2, parseJsonStat2, tableUrl, type JsonStat2 } from './pxweb.js'

const fixture = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/pxweb/${name}`, import.meta.url)), 'utf8'))
const FIXTURE = fixture('0032M4AFN01.json') as JsonStat2
/** Live captures of 2026-11-11 (yellow corn farmgate, Philippines, 2025–2026): the same query answered as JSON-stat 1.x and as json-stat2. */
const LIVE_V1 = fixture('0032M4AFN01.2025-2026.json-stat1.json')
const LIVE_V2_DEGENERATE = fixture('0032M4AFN01.2025-2026.json-stat2-degenerate.json') as JsonStat2

/** A dataset with pinned Commodity/Geolocation and the PSA split Year × Period dimensions (the period dimension's name is a parameter: AFN01 says 'Period', AFN12 'Month'). */
function dataset(years: string[], periods: string[], value: (number | string | null)[], extra: Partial<JsonStat2> = {}, periodName = 'Period'): JsonStat2 {
  const index = (codes: string[]) => Object.fromEntries(codes.map((c, i) => [c, i]))
  return {
    version: '2.0',
    class: 'dataset',
    id: ['Classification', 'Geolocation', 'Year', periodName],
    size: [1, 1, years.length, periods.length],
    dimension: {
      Classification: { category: { index: { '0': 0 }, label: { '0': 'All Farms' } } },
      Geolocation: { category: { index: { '608': 0 }, label: { '608': 'PHILIPPINES' } } },
      Year: { category: { index: index(years.map((_, i) => String(10 + i))), label: Object.fromEntries(years.map((y, i) => [String(10 + i), y])) } },
      [periodName]: { category: { index: index(periods.map((_, i) => String(i))), label: Object.fromEntries(periods.map((p, i) => [String(i), p])) } },
    },
    value,
    ...extra,
  }
}

beforeEach(() => {
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
})
afterEach(() => {
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

describe('buildQuery', () => {
  it('produces the POST body of research 21 §4 (item filters, values in order) asking for JSON-stat 1.x, the format whose values PSA actually serves', () => {
    const q = { table: 'DB/2E/LP/INV/NEW/0032E4FINS0.px', selection: { Classification: ['0'], Geolocation: ['608'] } }
    expect(PXWEB_FORMAT).toBe('json-stat')
    expect(buildQuery(q)).toEqual({
      query: [
        { code: 'Classification', selection: { filter: 'item', values: ['0'] } },
        { code: 'Geolocation', selection: { filter: 'item', values: ['608'] } },
      ],
      response: { format: 'json-stat' },
    })
    expect(buildQuery(q, 'json-stat2').response).toEqual({ format: 'json-stat2' })
  })

  it('applies per-code filter overrides and copies the value arrays', () => {
    const selection = { Commodity: ['3'], Geolocation: ['000000000'], Year: ['1'] }
    const body = buildQuery({ table: 'DB/2M/NFG/0032M4AFN01.px', selection, filter: { Year: 'top' } })
    expect(body.query[2]).toEqual({ code: 'Year', selection: { filter: 'top', values: ['1'] } })
    body.query[0].selection.values.push('9')
    expect(selection.Commodity).toEqual(['3'])
  })

  it('tableUrl joins the table path to the PxWeb base', () => {
    expect(tableUrl('DB/2M/NFG/0032M4AFN01.px')).toBe(`${PXWEB_BASE}DB/2M/NFG/0032M4AFN01.px`)
    expect(tableUrl('/DB/2M/NFG/0032M4AFN01.px')).toBe('https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px')
  })
})

describe('parseJsonStat2', () => {
  it('reads the fixture in row-major order: 3 dated monthly points, the null/".." cell dropped', () => {
    expect(isJsonStat2(FIXTURE)).toBe(true)
    expect(parseJsonStat2(FIXTURE, { timeKind: 'month' })).toEqual([
      { date: '2025-08-01', value: 14.52 },
      { date: '2025-09-01', value: 14.87 },
      { date: '2026-08-01', value: 16.31 },
    ])
  })

  it('treats a literal ".." (and "-", "") as missing and accepts numeric strings', () => {
    const js = dataset(['2026'], ['January', 'February', 'March', 'April'], ['..', '15.2', '-', ''])
    expect(parseJsonStat2(js, { timeKind: 'month' })).toEqual([{ date: '2026-02-01', value: 15.2 }])
  })

  it('maps quarterly as-of periods to the first day of the quarter month and skips the annual total', () => {
    const js = dataset(['2025', '2026'], ['01 Jan', '01 Apr', '01 Jul', '01 Oct', 'Annual'], [9.1, 9.2, 9.3, 9.4, 37, 9.5, 9.6, null, null, null])
    expect(parseJsonStat2(js, { timeKind: 'quarter' })).toEqual([
      { date: '2025-01-01', value: 9.1 },
      { date: '2025-04-01', value: 9.2 },
      { date: '2025-07-01', value: 9.3 },
      { date: '2025-10-01', value: 9.4 },
      { date: '2026-01-01', value: 9.5 },
      { date: '2026-04-01', value: 9.6 },
    ])
  })

  it("reads the AFN12 shape, where the monthly dimension next to 'Year' is named 'Month' (and a 'Quarter' twin), with no explicit periodDim", () => {
    // research 21 §4.2: DB/2M/NFG/0032M4AFN12.px (hog / broiler farmgate) = 'Year 0=2025, 1=2026. Month 0 to 11, plus 12 = Annual'.
    const js = dataset(['2025', '2026'], ['January', 'February', 'Annual'], [1, 2, 3, 4, 5, 6], {}, 'Month')
    expect(js.id).toEqual(['Classification', 'Geolocation', 'Year', 'Month'])
    expect(parseJsonStat2(js, { timeKind: 'month' })).toEqual([
      { date: '2025-01-01', value: 1 },
      { date: '2025-02-01', value: 2 },
      { date: '2026-01-01', value: 4 },
      { date: '2026-02-01', value: 5 },
    ])
    const q = dataset(['2026'], ['Q1', 'Q2'], [7, 8], {}, 'Quarter')
    expect(parseJsonStat2(q, { timeKind: 'quarter' })).toEqual([
      { date: '2026-01-01', value: 7 },
      { date: '2026-04-01', value: 8 },
    ])
    // Without a 'Year' dimension, 'Month' is still the single combined time dimension.
    const single: JsonStat2 = {
      id: ['Geolocation', 'Month'],
      size: [1, 2],
      dimension: {
        Geolocation: { category: { index: ['608'], label: { '608': 'PHILIPPINES' } } },
        Month: { category: { index: ['a', 'b'], label: { a: '2026M01', b: '2026M02' } } },
      },
      value: [9, 10],
    }
    expect(parseJsonStat2(single, { timeKind: 'month' })).toEqual([
      { date: '2026-01-01', value: 9 },
      { date: '2026-02-01', value: 10 },
    ])
  })

  it('reads quarter labels in their other spellings', () => {
    const js = dataset(['2026'], ['Q1', '2nd Quarter', 'Quarter 3', 'Oct-Dec'], [1, 2, 3, 4])
    expect(parseJsonStat2(js, { timeKind: 'quarter' }).map((p) => p.date)).toEqual(['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01'])
  })

  it('reads a single combined time dimension (2026M09 / 2026-09 / September 2026 / 2026Q3)', () => {
    const js: JsonStat2 = {
      id: ['Geolocation', 'Time'],
      size: [1, 4],
      dimension: {
        Geolocation: { category: { index: ['608'], label: { '608': 'PHILIPPINES' } } },
        Time: { category: { index: ['a', 'b', 'c', 'd'], label: { a: '2026M09', b: '2026-10', c: 'November 2026', d: '2026' } } },
      },
      value: [1, 2, 3, 99],
    }
    expect(parseJsonStat2(js, { timeKind: 'month' })).toEqual([
      { date: '2026-09-01', value: 1 },
      { date: '2026-10-01', value: 2 },
      { date: '2026-11-01', value: 3 },
    ])
    const q: JsonStat2 = { ...js, size: [1, 1], dimension: { ...js.dimension, Time: { category: { index: ['a'], label: { a: '2026Q3' } } } }, value: [7] }
    expect(parseJsonStat2(q, { timeKind: 'quarter', timeDim: 'Time' })).toEqual([{ date: '2026-07-01', value: 7 }])
  })

  it('falls back to the year code when the year label is not a year', () => {
    const js = dataset(['2026'], ['January'], [5])
    js.dimension.Year.category = { index: { '2026': 0 }, label: { '2026': 'Calendar year' } }
    expect(parseJsonStat2(js, { timeKind: 'month' })).toEqual([{ date: '2026-01-01', value: 5 }])
  })

  it('refuses data it cannot trust: an unpinned dimension, a value/size mismatch, a missing dimension, an unreadable period', () => {
    const two = dataset(['2026'], ['January'], [1, 2])
    two.size = [2, 1, 1, 1]
    two.dimension.Classification = { category: { index: { '0': 0, '3': 1 }, label: { '0': 'All', '3': 'Commercial' } } }
    expect(() => parseJsonStat2(two, { timeKind: 'month' })).toThrow(/Classification has 2 categories; pin it/)

    const short = dataset(['2026'], ['January', 'February'], [1])
    expect(() => parseJsonStat2(short, { timeKind: 'month' })).toThrow(/1 values for 2 cells/)

    const missing = dataset(['2026'], ['January'], [1])
    delete (missing.dimension as Record<string, unknown>).Period
    expect(() => parseJsonStat2(missing, { timeKind: 'month' })).toThrow(/dimension Period missing/)

    const odd = dataset(['2026'], ['Semester 1'], [1])
    expect(() => parseJsonStat2(odd, { timeKind: 'month' })).toThrow(/cannot read the period label "Semester 1"/)

    expect(() => parseJsonStat2({ id: ['A'], size: [1], dimension: { A: { category: { index: ['x'] } } }, value: [1] }, { timeKind: 'month' })).toThrow(/no time dimension/)
    expect(() => parseJsonStat2({ hello: 1 } as unknown as JsonStat2, { timeKind: 'month' })).toThrow(/not a json-stat2 dataset/)
  })
})

describe('fromJsonStat1 (the live PSA answer)', () => {
  it('lifts the 1.x bundle into the 2.0 shape: id, size and role leave `dimension`, the values keep their precision', () => {
    const ds = fromJsonStat1(LIVE_V1)
    expect(ds).not.toBeNull()
    expect(ds).toMatchObject({ class: 'dataset', id: ['Geolocation', 'Commodity', 'Year', 'Period'], size: [1, 1, 2, 13], role: { time: ['Year'] }, source: 'Philippine Statistics Authority (PSA)' })
    expect(Object.keys(ds!.dimension)).toEqual(['Geolocation', 'Commodity', 'Year', 'Period'])
    expect(ds!.value).toHaveLength(26)
    expect(ds!.status).toEqual({ '22': '..', '23': '..', '24': '..', '25': '..' })

    // 2025 January–December, the 2025 annual total skipped, 2026 January–September; October onward not published yet.
    const points = parseJsonStat2(ds!, { timeKind: 'month' })
    expect(points).toHaveLength(21)
    expect(points[0]).toEqual({ date: '2025-01-01', value: 13.2642493221255 })
    expect(points[11]).toEqual({ date: '2025-12-01', value: 15.4458655186211 })
    expect(points[12]).toEqual({ date: '2026-01-01', value: 17.2498902627809 })
    expect(points[20]).toEqual({ date: '2026-09-01', value: 19.8408980657528 })
  })

  it("refuses PSA's json-stat2 answer of the same query: a full cube declared, one value served", () => {
    expect(isJsonStat2(LIVE_V2_DEGENERATE)).toBe(true)
    expect(LIVE_V2_DEGENERATE.size).toEqual([1, 1, 2, 13])
    expect(LIVE_V2_DEGENERATE.value).toEqual([1])
    expect(() => parseJsonStat2(LIVE_V2_DEGENERATE, { timeKind: 'month' })).toThrow(/1 values for 26 cells/)
  })

  it('answers null for anything that is not a 1.x bundle', () => {
    expect(fromJsonStat1(FIXTURE)).toBeNull() // already a 2.0 dataset
    expect(fromJsonStat1(null)).toBeNull()
    expect(fromJsonStat1('dataset')).toBeNull()
    expect(fromJsonStat1({ dataset: null })).toBeNull()
    expect(fromJsonStat1({ dataset: { value: [1], dimension: { Year: { category: {} } } } })).toBeNull() // no id / size
    expect(fromJsonStat1({ dataset: { dimension: { id: ['Year'], size: [1], Year: { category: {} } } } })).toBeNull() // no value array
    expect(fromJsonStat1({ dataset: { value: [1, 2], dimension: { id: ['Year'], size: [2, 1], Year: { category: {} } } } })).toBeNull() // id and size disagree
  })
})

describe('fetchPxTable', () => {
  const query = { table: 'DB/2M/NFG/0032M4AFN01.px', selection: { Commodity: ['3'], Geolocation: ['000000000'] } }

  it('lifts the JSON-stat 1.x bundle PSA serves and hands the parser a dataset it can read', async () => {
    const bodies: unknown[] = []
    const f = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify(LIVE_V1), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })
    }) as unknown as typeof fetch
    const js = await fetchPxTable(query, f)
    expect(bodies).toEqual([buildQuery(query)])
    expect((bodies[0] as { response: unknown }).response).toEqual({ format: 'json-stat' })
    expect(js.id).toEqual(['Geolocation', 'Commodity', 'Year', 'Period'])
    expect(parseJsonStat2(js, { timeKind: 'month' })).toHaveLength(21)
  })

  it('POSTs the built query as JSON to the table URL through procFetch and passes a json-stat2 dataset through', async () => {
    const calls: { url: string; init: RequestInit & { headers: Record<string, string> } }[] = []
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init: (init ?? {}) as (typeof calls)[number]['init'] })
      return new Response(JSON.stringify(FIXTURE), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })
    }) as unknown as typeof fetch
    const js = await fetchPxTable(query, f)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers['Content-Type']).toBe('application/json')
    expect(calls[0].init.headers['User-Agent']).toMatch(/Mozilla/)
    expect(JSON.parse(String(calls[0].init.body))).toEqual(buildQuery(query))
    expect(parseJsonStat2(js, { timeKind: 'month' })).toHaveLength(3)
  })

  it('rejects an answer that is not a JSON-stat dataset in either version, and an HTML page', async () => {
    const notDataset = (async () => new Response(JSON.stringify({ title: 'metadata only', variables: [] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    await expect(fetchPxTable(query, notDataset)).rejects.toThrow(/PxWeb DB\/2M\/NFG\/0032M4AFN01\.px: the response is not a JSON-stat dataset/)
    const page = (async () => new Response('<html>403</html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch
    await expect(fetchPxTable(query, page)).rejects.toThrow(/not released/)
  })

  it('throws OfflineError under OFFLINE=1 without calling fetch', async () => {
    vi.stubEnv('OFFLINE', '1')
    const f = vi.fn() as unknown as typeof fetch
    await expect(fetchPxTable(query, f)).rejects.toBeInstanceOf(OfflineError)
    expect(f).not.toHaveBeenCalled()
  })
})
