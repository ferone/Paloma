import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import type { JobContext } from '../../jobs/registry.js'
import { RELEASE_KEY_PREFIX } from '../../../shared/procurement/releases.js'
import { HttpError, OfflineError, __resetRateLimitForTests, __setClockForTests } from './http.js'
import { NASS_NOTICE as NOTICE_CONST } from './notices.js'
import { countReleases, readReleases, upsertReleases } from './repo.js'
import {
  NASS_BASE,
  NASS_LOAD_TIME_OFFSET_HOURS,
  NASS_NOTICE,
  NASS_QUERIES,
  NASS_REPORT,
  NASS_SKIPPED_KEY_MISSING,
  NassKeyMissingError,
  fetchNassParamValues,
  fetchNassRecords,
  isNassKeyMissingError,
  nassLoadTimeToInstant,
  nassMonth,
  nassUrl,
  parseNassMonthly,
  parseNassValue,
  refreshNass,
  resolveShortDesc,
  scanNassRecords,
  toReleases,
  type NassQuerySpec,
  type NassRecord,
} from './nass.js'

const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('./__fixtures__/nass/corn-stocks.sample.json', import.meta.url)), 'utf8')) as { data: NassRecord[] }
const CORN = NASS_QUERIES[0]
const BARLEY_SPEC = NASS_QUERIES.find((q) => q.key === 'NASS:BARLEY_PRICE_MALTING')!
const KEY = 'test-nass-key-7F2A'
const ctx: JobContext = { progress() {}, log() {}, runId: null }

const rec = (year: number | string, begin: string, period: string, loadTime: string | undefined, value: string, extra: Partial<NassRecord> = {}): NassRecord => ({
  Value: value,
  year,
  begin_code: begin,
  end_code: begin,
  reference_period_desc: period,
  freq_desc: 'POINT IN TIME',
  unit_desc: 'BU',
  short_desc: CORN.shortDesc,
  agg_level_desc: 'NATIONAL',
  ...(loadTime === undefined ? {} : { load_time: loadTime }),
  ...extra,
})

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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const param = (url: string, name: string): string | null => new URL(url).searchParams.get(name)

/** Inline series for the other queries (fixture-local values). */
const WHEAT: NassRecord[] = [rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '1,087,000', { short_desc: 'WHEAT - STOCKS, MEASURED IN BU' }), rec(2024, '06', 'FIRST OF JUN', '2024-06-28 12:00:00', '702,000', { short_desc: 'WHEAT - STOCKS, MEASURED IN BU' })]
const SOY: NassRecord[] = [rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '1,845,000', { short_desc: 'SOYBEANS - STOCKS, MEASURED IN BU' })]
const MALTING = 'BARLEY, MALTING - PRICE RECEIVED, MEASURED IN $ / BU'
const BARLEY_CANDIDATES = ['BARLEY - PRICE RECEIVED, MEASURED IN $ / BU', 'BARLEY, FEED - PRICE RECEIVED, MEASURED IN $ / BU', MALTING]
const BARLEY: NassRecord[] = [
  rec(2024, '07', 'JUL', '2024-08-30 15:00:00', '6.41', { freq_desc: 'MONTHLY', unit_desc: '$ / BU', short_desc: MALTING }),
  rec(2024, '08', 'AUG', '2024-09-30 15:00:00', '6.12', { freq_desc: 'MONTHLY', unit_desc: '$ / BU', short_desc: MALTING }),
  rec(2024, '00', 'MARKETING YEAR', '2025-07-31 15:00:00', '6.30', { freq_desc: 'ANNUAL', unit_desc: '$ / BU', short_desc: MALTING }),
]

/** The default NASS routes: the fixture for corn, inline rows for the rest, the three barley descriptors. */
function nassServer(overrides: Partial<Record<'corn' | 'wheat' | 'soy' | 'barley' | 'params', (url: string) => Response>> = {}) {
  return fake((url) => {
    if (url.startsWith(`${NASS_BASE}/get_param_values/`)) return overrides.params?.(url) ?? json({ short_desc: BARLEY_CANDIDATES })
    const sd = param(url, 'short_desc') ?? ''
    if (sd === CORN.shortDesc) return overrides.corn?.(url) ?? json(FIXTURE)
    if (sd.startsWith('WHEAT')) return overrides.wheat?.(url) ?? json({ data: WHEAT })
    if (sd.startsWith('SOYBEANS')) return overrides.soy?.(url) ?? json({ data: SOY })
    if (sd === MALTING) return overrides.barley?.(url) ?? json({ data: BARLEY })
    return json({ error: [`bad request - unknown short_desc ${sd}`] }, 400)
  })
}

beforeEach(() => {
  useTestDb()
  delete process.env.USDA_NASS_API_KEY
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
})
afterEach(() => {
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

describe('parseNassValue', () => {
  it('reads thousands-separated levels and decimals; withheld / empty / non-numeric → null', () => {
    expect(parseNassValue('11,797,000')).toBe(11797000)
    expect(parseNassValue('8,347,118,000')).toBe(8347118000)
    expect(parseNassValue('6.41')).toBe(6.41)
    expect(parseNassValue('-3')).toBe(-3)
    expect(parseNassValue(' 42 ')).toBe(42)
    expect(parseNassValue(42)).toBe(42)
    for (const v of ['(D)', '(NA)', '(Z)', '', 'NA', undefined, null, Number.NaN]) expect(parseNassValue(v)).toBeNull()
  })
})

describe('nassLoadTimeToInstant', () => {
  it('reads load_time as US Eastern and stamps UTC (+5 h), never the bare value with a Z', () => {
    expect(NASS_LOAD_TIME_OFFSET_HOURS).toBe(5)
    expect(nassLoadTimeToInstant('2024-03-28 12:00:00')).toBe('2024-03-28T17:00:00Z')
    // CommodityFutures stamped this '2024-02-23T15:00:00Z' — five hours before the figure was public.
    expect(nassLoadTimeToInstant('2024-02-23 15:00:00')).toBe('2024-02-23T20:00:00Z')
    expect(nassLoadTimeToInstant('2025-01-10 21:30:00')).toBe('2025-01-11T02:30:00Z')
    expect(nassLoadTimeToInstant('2024-12-31 19:00:00')).toBe('2025-01-01T00:00:00Z')
    expect(nassLoadTimeToInstant('2024-03-28T12:00:00')).toBe('2024-03-28T17:00:00Z')
    expect(nassLoadTimeToInstant('2024-03-28 12:00')).toBe('2024-03-28T17:00:00Z')
  })

  it('rounds a non-zero fractional second UP, as the store does for a stamp (never earlier than the true instant)', () => {
    expect(nassLoadTimeToInstant(' 2024-03-28 12:00:00.5 ')).toBe('2024-03-28T17:00:01Z')
    expect(nassLoadTimeToInstant('2024-03-28 12:00:00.9')).toBe('2024-03-28T17:00:01Z')
    expect(nassLoadTimeToInstant('2024-03-28 12:00:00.001')).toBe('2024-03-28T17:00:01Z')
    expect(nassLoadTimeToInstant('2024-03-28 12:00:00.0')).toBe('2024-03-28T17:00:00Z')
    expect(nassLoadTimeToInstant('2024-03-28 12:00:00.000')).toBe('2024-03-28T17:00:00Z')
    // The carry runs through the minute, the hour and the day.
    expect(nassLoadTimeToInstant('2024-03-28 12:00:59.1')).toBe('2024-03-28T17:01:00Z')
    expect(nassLoadTimeToInstant('2024-12-31 18:59:59.5')).toBe('2025-01-01T00:00:00Z')
    // A fraction without seconds is not a Quick Stats shape.
    expect(nassLoadTimeToInstant('2024-03-28 12:00.5')).toBeNull()
  })

  it('reads a bare date as the end of that Eastern day; refuses anything else (nothing invented)', () => {
    expect(nassLoadTimeToInstant('2024-03-28')).toBe('2024-03-29T04:59:59Z')
    for (const v of ['2024-02-30 12:00:00', '2024-13-01 12:00:00', '2024-03-28 24:00:00', '2024-03-28 12:60:00', 'March 28, 2024', '', undefined, null, '2024-03-28 12:00:00Z']) expect(nassLoadTimeToInstant(v)).toBeNull()
  })
})

describe('nassMonth', () => {
  it('takes begin_code first, then a whole-word month token; annual rows have no month', () => {
    expect(nassMonth({ begin_code: '03', reference_period_desc: 'FIRST OF MAR' })).toBe(3)
    expect(nassMonth({ begin_code: '3' })).toBe(3)
    expect(nassMonth({ begin_code: '12' })).toBe(12)
    expect(nassMonth({ begin_code: '', reference_period_desc: 'FIRST OF SEP' })).toBe(9)
    expect(nassMonth({ reference_period_desc: 'JUL' })).toBe(7)
    expect(nassMonth({ reference_period_desc: 'DEC' })).toBe(12)
    // 'MARKETING YEAR' contains 'MAR': CommodityFutures read it as March. A whole word is required.
    expect(nassMonth({ begin_code: '00', reference_period_desc: 'MARKETING YEAR' })).toBeNull()
    expect(nassMonth({ reference_period_desc: 'MARKETING YEAR' })).toBeNull()
    expect(nassMonth({ reference_period_desc: 'YEAR' })).toBeNull()
    expect(nassMonth({ begin_code: '13' })).toBeNull()
    expect(nassMonth({ begin_code: '03', freq_desc: 'ANNUAL' })).toBeNull()
    expect(nassMonth({})).toBeNull()
    // A WEEKLY row's begin_code is the week number, not a month; only MONTHLY / POINT IN TIME (or no freq_desc) name one.
    expect(nassMonth({ begin_code: '05', freq_desc: 'WEEKLY', reference_period_desc: 'WEEK #05' })).toBeNull()
    expect(nassMonth({ begin_code: '14', freq_desc: 'WEEKLY', reference_period_desc: 'WEEK #14' })).toBeNull()
    expect(nassMonth({ begin_code: '05', freq_desc: 'SEASON' })).toBeNull()
    expect(nassMonth({ begin_code: '05', freq_desc: 'MONTHLY' })).toBe(5)
    expect(nassMonth({ begin_code: '05', freq_desc: ' monthly ' })).toBe(5)
    expect(nassMonth({ begin_code: '03', freq_desc: 'POINT IN TIME', reference_period_desc: 'FIRST OF MAR' })).toBe(3)
    expect(nassMonth({ freq_desc: 'POINT IN TIME', reference_period_desc: 'FIRST OF SEP' })).toBe(9)
  })
})

describe('scanNassRecords / parseNassMonthly', () => {
  it('turns the fixture into three stamped observations and counts what it skipped', () => {
    const { observations, skipped } = scanNassRecords(FIXTURE.data)
    expect(skipped).toEqual({ withheld: 1, noMonth: 1, noLoadTime: 1, badYear: 0, duplicate: 0 })
    expect(observations).toEqual([
      { effectiveDate: '2024-03-01', pubTimestamp: '2024-03-28T17:00:00Z', level: 11797000, unit: 'BU', period: 'FIRST OF MAR', loadTime: '2024-03-28 12:00:00' },
      { effectiveDate: '2024-09-01', pubTimestamp: '2024-09-30T17:00:00Z', level: 4711000, unit: 'BU', period: 'FIRST OF SEP', loadTime: '2024-09-30 12:00:00' },
      { effectiveDate: '2024-12-01', pubTimestamp: '2025-01-11T02:30:00Z', level: 12074000, unit: 'BU', period: 'FIRST OF DEC', loadTime: '2025-01-10 21:30:00' },
    ])
    expect(parseNassMonthly(FIXTURE.data)).toEqual(observations)
  })

  it('sorts, keeps every (period, load date) pair as its own observation, and lets the later record win a tie (counted when the values differ)', () => {
    const records = [
      rec(2024, '06', 'FIRST OF JUN', '2024-06-28 12:00:00', '4,993,000'),
      rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '8,347,000'),
      // The March figure revised in June: a second vintage of the same period, not an overwrite.
      rec(2024, '03', 'FIRST OF MAR', '2024-06-28 12:00:00', '8,352,000'),
      // Same period, same stamp, another value: the later record wins, one observation, one duplicate counted.
      rec(2024, '06', 'FIRST OF JUN', '2024-06-28 12:00:00', '4,994,000'),
      rec('abc', '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '1'),
      rec(2024, '09', 'FIRST OF SEP', undefined, '1,760,000'),
      // A weekly row (begin_code = week number) has no month.
      rec(2024, '05', 'WEEK #05', '2024-02-05 16:00:00', '55', { freq_desc: 'WEEKLY' }),
    ]
    const { observations, skipped } = scanNassRecords(records)
    expect(skipped).toEqual({ withheld: 0, noMonth: 1, noLoadTime: 1, badYear: 1, duplicate: 1 })
    expect(observations.map((o) => [o.effectiveDate, o.pubTimestamp, o.level])).toEqual([
      ['2024-03-01', '2024-03-28T17:00:00Z', 8347000],
      ['2024-03-01', '2024-06-28T17:00:00Z', 8352000],
      ['2024-06-01', '2024-06-28T17:00:00Z', 4994000],
    ])
    // An identical repeat drops nothing and is not counted.
    const exact = scanNassRecords([rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '1'), rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '1')])
    expect(exact.observations).toHaveLength(1)
    expect(exact.skipped.duplicate).toBe(0)
    expect(scanNassRecords([])).toEqual({ observations: [], skipped: { withheld: 0, noMonth: 0, noLoadTime: 0, badYear: 0, duplicate: 0 } })
  })
})

describe('toReleases', () => {
  it('keeps raw levels under source nass with the load date as vintage; the store accepts them', () => {
    const rel = toReleases(parseNassMonthly(FIXTURE.data), CORN)
    expect(rel).toHaveLength(3)
    expect(rel[0]).toEqual({
      source: 'nass',
      report: NASS_REPORT,
      seriesKey: 'NASS:CORN_STOCKS',
      effectiveDate: '2024-03-01',
      pubTimestamp: '2024-03-28T17:00:00Z',
      vintage: '2024-03-28',
      value: 11797000,
      unit: 'BU',
      meta: { shortDesc: CORN.shortDesc, aggLevel: 'NATIONAL', period: 'FIRST OF MAR', loadTime: '2024-03-28 12:00:00' },
    })
    // The December figure loaded late on 2025-01-10 Eastern is vintage 2025-01-11 (UTC), like its stamp.
    expect(rel[2]).toMatchObject({ vintage: '2025-01-11', pubTimestamp: '2025-01-11T02:30:00Z', value: 12074000 })
    expect(rel.every((r) => r.seriesKey.startsWith(RELEASE_KEY_PREFIX.nass) && Math.abs(r.value) > 1)).toBe(true)
    expect(upsertReleases(rel)).toBe(3)
    expect(readReleases('NASS:CORN_STOCKS').map((r) => r.value)).toEqual([11797000, 4711000, 12074000])
    expect(readReleases('NASS:CORN_STOCKS', { availableAt: '2024-03-28T16:59:59Z' })).toEqual([])
    expect(readReleases('NASS:CORN_STOCKS', { availableAt: '2024-03-28T17:00:00Z' })).toHaveLength(1)
    expect(() => toReleases([], { key: 'CORN_STOCKS', shortDesc: 'x' })).toThrow(/must start with "NASS:"/)
  })
})

describe('nassUrl / fetchNassRecords / fetchNassParamValues', () => {
  it('without a key: NassKeyMissingError before any request, carrying the summary the refresh layer reports', async () => {
    const { f, calls } = fake(() => json(FIXTURE))
    const err = await fetchNassRecords(CORN, { fetchImpl: f }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NassKeyMissingError)
    expect(isNassKeyMissingError(err)).toBe(true)
    expect((err as NassKeyMissingError).message).toBe('USDA_NASS_API_KEY is not set')
    expect((err as NassKeyMissingError).summary).toBe('skipped (NASS key missing)')
    expect((err as NassKeyMissingError).code).toBe('nass_key_missing')
    expect(NASS_SKIPPED_KEY_MISSING).toBe('skipped (NASS key missing)')
    expect(calls).toHaveLength(0)
    await expect(fetchNassParamValues('short_desc', { commodity_desc: 'BARLEY' }, { fetchImpl: f })).rejects.toBeInstanceOf(NassKeyMissingError)
    expect(isNassKeyMissingError(new Error('USDA_NASS_API_KEY is not set'))).toBe(false)
  })

  it('reads the key from the environment at call time and builds the api_GET query (short_desc, NATIONAL, JSON, years)', async () => {
    vi.stubEnv('USDA_NASS_API_KEY', KEY)
    const { f, calls } = fake(() => json(FIXTURE))
    expect(await fetchNassRecords(CORN, { fetchImpl: f })).toEqual(FIXTURE.data)
    expect(calls).toHaveLength(1)
    const u = new URL(calls[0].url)
    expect(u.origin + u.pathname).toBe(`${NASS_BASE}/api_GET/`)
    expect(param(calls[0].url, 'key')).toBe(KEY)
    expect(param(calls[0].url, 'short_desc')).toBe(CORN.shortDesc)
    expect(param(calls[0].url, 'agg_level_desc')).toBe('NATIONAL')
    expect(param(calls[0].url, 'format')).toBe('JSON')
    expect(calls[0].init.headers.Accept).toContain('application/json')
    await fetchNassRecords({ shortDesc: 'X', aggLevel: 'STATE' }, { fetchImpl: f, years: [2023, 2024], apiKey: 'explicit' })
    const second = new URL(calls[1].url)
    expect(second.searchParams.getAll('year')).toEqual(['2023', '2024'])
    expect(second.searchParams.get('agg_level_desc')).toBe('STATE')
    expect(second.searchParams.get('key')).toBe('explicit')
    expect(nassUrl('get_param_values', { key: 'k', param: 'source_desc' })).toBe(`${NASS_BASE}/get_param_values/?key=k&param=source_desc`)
  })

  it('a body-level NASS error, a missing data array and non-JSON throw; HTTP errors mask the key', async () => {
    const bad = fake(() => json({ error: ['bad request - unsupported media type'] }))
    await expect(fetchNassRecords(CORN, { fetchImpl: bad.f, apiKey: KEY })).rejects.toThrow(/NASS error: bad request - unsupported media type/)
    const noData = fake(() => json({ rows: [] }))
    await expect(fetchNassRecords(CORN, { fetchImpl: noData.f, apiKey: KEY })).rejects.toThrow(/no "data" field \(keys: rows\)/)
    const notArray = fake(() => json({ data: 'x' }))
    await expect(fetchNassRecords(CORN, { fetchImpl: notArray.f, apiKey: KEY })).rejects.toThrow(/"data" is not an array/)
    const html = fake(() => new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    await expect(fetchNassRecords(CORN, { fetchImpl: html.f, apiKey: KEY })).rejects.toMatchObject({ name: 'NotReleasedError' })
    const unauthorized = fake(() => json({ error: ['unauthorized'] }, 401))
    const err = await fetchNassRecords(CORN, { fetchImpl: unauthorized.f, apiKey: KEY }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(401)
    expect((err as HttpError).message).not.toContain(KEY)
    expect((err as HttpError).message).toMatch(/^HTTP 401 @ https:\/\/quickstats\.nass\.usda\.gov\/api\/api_GET\/\?key=(%E2%80%A2){4}&short_desc=/)
  })

  it('OFFLINE=1 with a key: OfflineError, no request', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = fake(() => json(FIXTURE))
    await expect(fetchNassRecords(CORN, { fetchImpl: f, apiKey: KEY })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })

  it('fetchNassParamValues returns the listed values and sends the filters', async () => {
    const { f, calls } = fake(() => json({ short_desc: BARLEY_CANDIDATES }))
    expect(await fetchNassParamValues('short_desc', { commodity_desc: 'BARLEY', statisticcat_desc: 'PRICE RECEIVED' }, { fetchImpl: f, apiKey: KEY })).toEqual(BARLEY_CANDIDATES)
    const u = new URL(calls[0].url)
    expect(u.origin + u.pathname).toBe(`${NASS_BASE}/get_param_values/`)
    expect(u.searchParams.get('param')).toBe('short_desc')
    expect(u.searchParams.get('commodity_desc')).toBe('BARLEY')
    expect(u.searchParams.get('statisticcat_desc')).toBe('PRICE RECEIVED')
    const wrong = fake(() => json({ short_desc: 'x' }))
    await expect(fetchNassParamValues('short_desc', {}, { fetchImpl: wrong.f, apiKey: KEY })).rejects.toThrow(/"short_desc" is not an array/)
  })
})

describe('resolveShortDesc', () => {
  const barley = BARLEY_SPEC

  it('a plain query is its own descriptor without a request', async () => {
    const { f, calls } = fake(() => json({}))
    expect(await resolveShortDesc(CORN, { fetchImpl: f, apiKey: KEY })).toEqual({ shortDesc: CORN.shortDesc, candidates: [] })
    expect(calls).toHaveLength(0)
  })

  it('a discovered query takes the preferred descriptor when NASS lists it, else the first MALTING match, else null', async () => {
    expect(barley.optional).toBe(true)
    const exact = fake(() => json({ short_desc: [...BARLEY_CANDIDATES, barley.shortDesc] }))
    expect((await resolveShortDesc(barley, { fetchImpl: exact.f, apiKey: KEY })).shortDesc).toBe(barley.shortDesc)
    const malting = fake(() => json({ short_desc: BARLEY_CANDIDATES }))
    expect(await resolveShortDesc(barley, { fetchImpl: malting.f, apiKey: KEY })).toEqual({ shortDesc: MALTING, candidates: BARLEY_CANDIDATES })
    const none = fake(() => json({ short_desc: BARLEY_CANDIDATES.slice(0, 2) }))
    expect(await resolveShortDesc(barley, { fetchImpl: none.f, apiKey: KEY })).toEqual({ shortDesc: null, candidates: BARLEY_CANDIDATES.slice(0, 2) })
  })

  it("the preference is anchored on the spec's unit: a $ / CWT malting price is never taken, whatever NASS lists first", async () => {
    expect(String(barley.discover!.prefer)).toBe('/MALTING.*MEASURED IN \\$ \\/ BU$/')
    const CWT = 'BARLEY, MALTING - PRICE RECEIVED, MEASURED IN $ / CWT'
    const cwtFirst = fake(() => json({ short_desc: [CWT, MALTING] }))
    expect((await resolveShortDesc(barley, { fetchImpl: cwtFirst.f, apiKey: KEY })).shortDesc).toBe(MALTING)
    const cwtOnly = fake(() => json({ short_desc: [CWT, BARLEY_CANDIDATES[1]] }))
    expect(await resolveShortDesc(barley, { fetchImpl: cwtOnly.f, apiKey: KEY })).toEqual({ shortDesc: null, candidates: [CWT, BARLEY_CANDIDATES[1]] })
  })
})

describe('refreshNass', () => {
  it('stores every series as raw levels (one upsert per query), discovers the barley descriptor and ends the summary with the notice', async () => {
    vi.stubEnv('USDA_NASS_API_KEY', KEY)
    const { f, calls } = nassServer()
    const logs: string[] = []
    const summary = await refreshNass({ progress() {}, log: (m) => logs.push(m), runId: null }, { fetchImpl: f })
    expect(summary).toBe(
      `NASS: 8 rows in 4 series · CORN_STOCKS 3 rows (2024-03-01→2024-12-01), skipped 1 withheld, 1 noMonth, 1 noLoadTime · WHEAT_STOCKS 2 rows (2024-03-01→2024-06-01) · SOYBEANS_STOCKS 1 rows (2024-03-01→2024-03-01) · BARLEY_PRICE_MALTING 2 rows (2024-07-01→2024-08-01), skipped 1 noMonth · ${NASS_NOTICE}`,
    )
    expect(summary.endsWith('This product uses the NASS API but is not endorsed or certified by NASS.')).toBe(true)
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(['/api/api_GET/', '/api/api_GET/', '/api/api_GET/', '/api/get_param_values/', '/api/api_GET/'])
    expect(calls.every((c) => param(c.url, 'key') === KEY)).toBe(true)
    expect(countReleases('nass')).toBe(8)
    expect(countReleases('nass', NASS_REPORT)).toBe(8)
    expect(readReleases('NASS:CORN_STOCKS').map((r) => r.value)).toEqual([11797000, 4711000, 12074000])
    expect(readReleases('NASS:BARLEY_PRICE_MALTING').map((r) => [r.effectiveDate, r.value, r.unit, r.vintage])).toEqual([
      ['2024-07-01', 6.41, '$ / BU', '2024-08-30'],
      ['2024-08-01', 6.12, '$ / BU', '2024-09-30'],
    ])
    expect(readReleases('NASS:BARLEY_PRICE_MALTING')[0].meta).toMatchObject({ shortDesc: MALTING, aggLevel: 'NATIONAL', period: 'JUL' })
    expect(logs.some((l) => l.includes(`via "${MALTING}"`))).toBe(true)
    // A second run upserts in place.
    expect(await refreshNass(ctx, { fetchImpl: f })).toBe(summary)
    expect(countReleases('nass')).toBe(8)
  })

  it('without a key: NassKeyMissingError before any request; under OFFLINE=1 the network is refused first (OfflineError, key or no key)', async () => {
    const { f, calls } = nassServer()
    const missing = await refreshNass(ctx, { fetchImpl: f }).catch((e: unknown) => e)
    expect(isNassKeyMissingError(missing)).toBe(true)
    expect((missing as NassKeyMissingError).summary).toBe(NASS_SKIPPED_KEY_MISSING)
    // OFFLINE=1 with no key: 'skipped (offline)' like every other network source (facts.md §1), not the key.
    vi.stubEnv('OFFLINE', '1')
    const offline = await refreshNass(ctx, { fetchImpl: f }).catch((e: unknown) => e)
    expect(offline).toBeInstanceOf(OfflineError)
    expect(isNassKeyMissingError(offline)).toBe(false)
    await expect(fetchNassRecords(CORN, { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    await expect(fetchNassParamValues('short_desc', {}, { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
    expect(countReleases('nass')).toBe(0)
  })

  it('OFFLINE=1 with a key: OfflineError, nothing stored', async () => {
    vi.stubEnv('OFFLINE', '1')
    const { f, calls } = nassServer()
    await expect(refreshNass(ctx, { fetchImpl: f, apiKey: KEY })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
    expect(countReleases('nass')).toBe(0)
  })

  it('barley without a MALTING descriptor is a skipped line, never a feed-barley series under the malting key', async () => {
    const { f } = nassServer({ params: () => json({ short_desc: BARLEY_CANDIDATES.slice(0, 2) }) })
    const summary = await refreshNass(ctx, { fetchImpl: f, apiKey: KEY })
    expect(summary).toContain('NASS: 6 rows in 3 series')
    expect(summary).toContain(`BARLEY_PRICE_MALTING skipped (no NASS short_desc matches ${String(BARLEY_SPEC.discover!.prefer)} among 2 candidate(s): ${BARLEY_CANDIDATES[0]} | ${BARLEY_CANDIDATES[1]})`)
    expect(summary).toContain('matches /MALTING.*MEASURED IN \\$ \\/ BU$/ among')
    expect(readReleases('NASS:BARLEY_PRICE_MALTING')).toEqual([])
    expect(countReleases('nass')).toBe(6)
  })

  it('a required query answered with nothing usable is a failure, never a silent empty success; an optional one is a line', async () => {
    // An accepted descriptor that names nothing ({ data: [] }) must not record a clean run and silence the source.
    const empty = nassServer({ wheat: () => json({ data: [] }) })
    const err = await refreshNass(ctx, { fetchImpl: empty.f, apiKey: KEY }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/^NASS: WHEAT_STOCKS returned no usable observations \(0 records\) · stored: CORN_STOCKS 3 rows/)
    expect(countReleases('nass')).toBe(6)
    expect(readReleases('NASS:WHEAT_STOCKS')).toEqual([])
    // Records that are all withheld count the same: an answer, no datum.
    const withheld = nassServer({ corn: () => json({ data: [rec(2024, '03', 'FIRST OF MAR', '2024-03-28 12:00:00', '(D)'), rec(2024, '06', 'FIRST OF JUN', '2024-06-28 12:00:00', '(NA)')] }) })
    await expect(refreshNass(ctx, { fetchImpl: withheld.f, apiKey: KEY })).rejects.toThrow(/^NASS: CORN_STOCKS returned no usable observations \(2 records, skipped 2 withheld\)/)
    // An optional series with nothing usable is reported, not failed, and not counted as stored.
    const logs: string[] = []
    const optional = nassServer({ barley: () => json({ data: [] }) })
    const summary = await refreshNass({ progress() {}, log: (m) => logs.push(m), runId: null }, { fetchImpl: optional.f, apiKey: KEY })
    expect(summary).toContain('NASS: 6 rows in 3 series')
    expect(summary).toContain('BARLEY_PRICE_MALTING returned no usable observations (0 records)')
    expect(logs).toContain(`NASS BARLEY_PRICE_MALTING returned no usable observations (0 records) via "${MALTING}"`)
  })

  it('a required query failing is collected: the others are stored, then the run throws naming it', async () => {
    const { f } = nassServer({ wheat: () => json({ error: ['bad request - invalid short_desc'] }, 400) })
    const err = await refreshNass(ctx, { fetchImpl: f, apiKey: KEY }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/^NASS: WHEAT_STOCKS failed: HTTP 400 @ https:\/\/quickstats\.nass\.usda\.gov\/api\/api_GET\/\?key=%E2%80%A2%E2%80%A2%E2%80%A2%E2%80%A2&/)
    expect((err as Error).message).toContain('stored: CORN_STOCKS 3 rows')
    expect((err as Error).message).toContain('BARLEY_PRICE_MALTING 2 rows')
    expect((err as Error).message).not.toContain(KEY)
    expect(countReleases('nass')).toBe(6)
    expect(readReleases('NASS:WHEAT_STOCKS')).toEqual([])
  })

  it('a 401 / 403 stops the run at once as "rejected the key"', async () => {
    const { f, calls } = nassServer({ corn: () => json({ error: ['unauthorized'] }, 401) })
    await expect(refreshNass(ctx, { fetchImpl: f, apiKey: KEY })).rejects.toThrow(/^NASS rejected the key \(HTTP 401\); nothing stored$/)
    expect(calls).toHaveLength(1)
    expect(countReleases('nass')).toBe(0)
    const later = nassServer({ wheat: () => new Response('forbidden', { status: 403 }) })
    await expect(refreshNass(ctx, { fetchImpl: later.f, apiKey: KEY })).rejects.toThrow(/^NASS rejected the key \(HTTP 403\); stored before the refusal: CORN_STOCKS 3 rows/)
    expect(countReleases('nass')).toBe(3)
  })

  it('an optional query failing is a summary line, not a failure; a custom query list is honoured', async () => {
    const { f, calls } = nassServer({ barley: () => json({ error: ['exceeds limit=50000'] }, 413) })
    const summary = await refreshNass(ctx, { fetchImpl: f, apiKey: KEY })
    expect(summary).toContain('NASS: 6 rows in 3 series')
    expect(summary).toMatch(/BARLEY_PRICE_MALTING failed: HTTP 413 @ /)
    expect(summary).not.toContain(KEY)
    const only: NassQuerySpec[] = [{ key: 'NASS:SOYBEANS_STOCKS', shortDesc: 'SOYBEANS - STOCKS, MEASURED IN BU', label: 'soy' }]
    calls.length = 0
    expect(await refreshNass(ctx, { fetchImpl: f, apiKey: KEY, queries: only })).toBe(`NASS: 1 rows in 1 series · SOYBEANS_STOCKS 1 rows (2024-03-01→2024-03-01) · ${NASS_NOTICE}`)
    expect(calls).toHaveLength(1)
  })

  it('re-exports the NASS terms notice from notices.ts verbatim', () => {
    expect(NASS_NOTICE).toBe(NOTICE_CONST)
    expect(NASS_NOTICE).toBe('This product uses the NASS API but is not endorsed or certified by NASS.')
  })
})
