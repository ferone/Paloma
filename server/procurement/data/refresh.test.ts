// The refresh layer (Stage 7, U6b) driven through the REAL adapters: no adapter is mocked away. A
// fake fetch plays every publisher (fixtures of this folder; the SRA homepage answers HTTP 508, as
// the live site did on 2026-11-11), the per-host spacing runs on a fake clock, and every case runs
// on an in-memory database — nothing here reaches the network. Each partial marker is driven by
// the adapter whose wording it reads, so a reworded failure turns this file red.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { setSetting } from '../../db/repo.js'
import type { JobContext } from '../../jobs/registry.js'
import { DATA_SOURCE_IDS, type DataLastRun } from '../../../shared/procurement/dataApi.js'
import { requirementsView } from '../views.js'
import { DATA_LAST_RUN_KEY } from './drivers.js'
import { NOAA_INDEX_URL } from './enso.js'
import { GAIN_NOTICE, GAIN_REPORTS, gainDocKey, gainUrl } from './gain.js'
import { __resetRateLimitForTests, __setClockForTests } from './http.js'
import { NASS_NOTICE } from './notices.js'
import { loadPdfjs } from './pdf.js'
import { PSD_ZIPS } from './psd.js'
import { PXWEB_BASE, type JsonStat2 } from './pxweb.js'
import { DATA_SOURCES, OFFLINE_SKIP, PARTIAL_MARKERS, REFRESH_FAILED_MAX, REFRESH_PART_MAX, RefreshAllFailedError, dataStatus, isPartialSummary, readLastRun, refreshAll, type RefreshReport } from './refresh.js'
import { countReleases, listDocuments, releaseVintages, seriesStatus, upsertDocument, upsertReleases, upsertSeries } from './repo.js'
import { SRA_HOME_URL } from './sra.js'
import { wasdeCsvUrl } from './wasde.js'

// --- fixtures ---------------------------------------------------------------------------

const fixturePath = (name: string): string => fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url))
const fixture = (name: string): string => readFileSync(fixturePath(name), 'utf8')
const BSP_HTML = fixture('bsp-day99.html')
const ONI_TEXT = fixture('oni.sample.txt')
const RONI_TEXT = fixture('roni.sample.txt')
const OCT = fixture('wasde/oce-wasde-report-data-2026-10.sample.csv')
const PX_FIXTURE = JSON.parse(fixture('pxweb/0032M4AFN01.json')) as JsonStat2
const MINI_ZIP = readFileSync(fixturePath('psd/mini.zip'))
const TINY_PDF = readFileSync(fixturePath('tiny.pdf'))
const WASDE_HEADER = '"WasdeNumber","ReportDate","ReportTitle","Attribute","ReliabilityProjection","Commodity","Region","MarketYear","ProjEstFlag","AnnualQuarterFlag","Value","Unit","ReleaseDate","ReleaseTime","ForecastYear","ForecastMonth"'
/** WASDE-677 (November 2026) as published: the three corn lines wasde.test.ts quotes (data/router.test.ts reads the same). */
const NOV = [
  WASDE_HEADER,
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1758.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16255.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.60","$/bu","2026-11-10","12:00:00.0000000","2026","11"',
].join('\r\n')

// The real extractor reads tiny.pdf for GAIN (refreshAll has no extractor seam); where pdf.js cannot load the GAIN-ok cases are skipped (gain.test.ts precedent).
const pdfjsLoadError = await loadPdfjs().then(
  () => null,
  (e: unknown) => (e instanceof Error ? e.message : String(e)),
)
if (pdfjsLoadError) console.warn(`[refresh.test] pdfjs-dist could not load, skipping the cases that store GAIN reports: ${pdfjsLoadError}`)

/** A json-stat2 dataset with the PSA split Year × Period dimensions (series.test.ts builder). */
function pxDataset(years: string[], periods: string[], value: (number | null)[], periodName = 'Period'): JsonStat2 {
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

/** agtransport rows with every catalog field (the VLSFO column is sparse before 2020, so the bunker row is a 2026 one). */
const SOCRATA: Record<string, Record<string, string>[]> = {
  'kuwq-7w23': [
    { yearmonth: '2026-10-01T00:00:00.000', gulf_to_japan: '76.00', pnw_to_japan: '38.00' },
    { yearmonth: '2026-09-01T00:00:00.000', gulf_to_japan: '76.38', pnw_to_japan: '37.31' },
  ],
  '8uye-ieij': [
    { date: '2026-11-04T00:00:00.000', gulf_vessel: '190.06', pacific_vessel: '185.20', barge: '221.39' },
    { date: '2026-10-28T00:00:00.000', gulf_vessel: '188.40', pacific_vessel: '186.90', barge: '219.80' },
  ],
  '4v3x-mj86': [{ day: '2026-11-04T00:00:00.000', vlsfo_fuel_oil_imo_2020_grade_0_5: '893.50', marine_gas_oil: '1490.50' }],
}

// --- the fake publishers ----------------------------------------------------------------------

const csv = (t: string) => new Response(t, { status: 200, headers: { 'content-type': 'text/csv' } })
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
const html = (t: string) => new Response(t, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
const plain = (t: string) => new Response(t, { status: 200, headers: { 'content-type': 'text/plain' } })
const bytes = (b: Uint8Array, type: string) => new Response(b, { status: 200, headers: { 'content-type': type } })
const refused = (code: number) => new Response('refused', { status: code, headers: { 'content-type': 'text/html' } })
const notFound = () => new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } })

/** Every publisher answering like its published file; the SRA site answers 508 (live, 2026-11-11). */
function publisher(url: string): Response {
  const u = new URL(url)
  switch (u.hostname) {
    case 'fred.stlouisfed.org':
      return csv(`observation_date,${u.searchParams.get('id') ?? 'X'}\n2026-09-01,210.5\n2026-10-01,205.1\n`)
    case 'agtransport.usda.gov': {
      const rows = SOCRATA[u.pathname.replace('/resource/', '').replace('.json', '')]
      return rows ? json(rows) : notFound()
    }
    case 'www.bsp.gov.ph':
      return html(BSP_HTML)
    case 'api.frankfurter.dev': {
      const range = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(u.pathname)
      return range ? json({ amount: 1, base: 'USD', start_date: range[1], end_date: range[2], rates: { [range[2]]: { PHP: 58.1 } } }) : notFound()
    }
    case 'www.cpc.ncep.noaa.gov':
      return url === NOAA_INDEX_URL.oni ? plain(ONI_TEXT) : url === NOAA_INDEX_URL.roni ? plain(RONI_TEXT) : notFound()
    case 'openstat.psa.gov.ph': {
      const table = url.replace(PXWEB_BASE, '')
      return json(table.includes('0032M4AFN01') ? PX_FIXTURE : table.includes('0032M4AFN12') ? MONTHLY_AFN12 : QUARTERLY)
    }
    case 'www.sra.gov.ph':
      return refused(508)
    case 'www.usda.gov':
      return url === wasdeCsvUrl('2026-10') ? csv(OCT) : notFound()
    case 'apps.fas.usda.gov':
      if (u.pathname.startsWith('/psdonline/')) return bytes(MINI_ZIP, 'application/x-zip-compressed')
      if (u.pathname.startsWith('/newgainapi/')) return bytes(TINY_PDF, 'application/pdf')
      return notFound()
    default:
      return notFound()
  }
}

/** The fake fetch: `override` answers first (undefined falls through to the publishers); every call is recorded. */
function world(override: (url: string) => Response | Promise<Response> | undefined = () => undefined) {
  const calls: string[] = []
  const f = (async (input: string | URL | Request) => {
    const url = String(input)
    calls.push(url)
    return (await override(url)) ?? publisher(url)
  }) as unknown as typeof fetch
  return { f, calls }
}

function makeCtx() {
  const logs: string[] = []
  const progress: [number, string | undefined][] = []
  const ctx: JobContext = { runId: null, progress: (f, m) => void progress.push([f, m]), log: (m) => void logs.push(m) }
  return { ctx, logs, progress }
}

const NOW = new Date('2026-11-09T12:00:00Z')
const STAMP = '2026-11-09T12:00:00Z'
/** The GAIN list's length (a report may be added to it; nothing here pins the count). */
const GAIN_N = GAIN_REPORTS.length
const hoursBefore = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
const minutesBefore = (m: number): string => new Date(NOW.getTime() - m * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
const record = (id: string, r: DataLastRun): void => setSetting(`${DATA_LAST_RUN_KEY}${id}`, r)
const stateOf = (report: RefreshReport): Record<string, string> => Object.fromEntries(report.results.map((r) => [r.id, r.state]))
const only1 = (report: RefreshReport) => {
  expect(report.results).toHaveLength(1)
  return report.results[0]
}

beforeEach(() => {
  useTestDb()
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
  vi.stubEnv('OFFLINE', '0')
  vi.stubEnv('FRED_API_KEY', '')
  vi.stubEnv('USDA_NASS_API_KEY', '')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

// --- the table ---------------------------------------------------------------------------------

describe('DATA_SOURCES and PARTIAL_MARKERS', () => {
  it('runs the twelve sources in the vocabulary order with their cadences; derived alone has no network', () => {
    expect(DATA_SOURCES.map((s) => s.id)).toEqual([...DATA_SOURCE_IDS])
    expect(Object.fromEntries(DATA_SOURCES.map((s) => [s.id, s.cadenceHours]))).toEqual({ fred: 24, agtransport: 24, bsp: 24, frankfurter: 24, noaa: 168, psa: 168, sra: 168, wasde: 24, psd: 168, nass: 168, gain: 168, derived: 24 })
    expect(DATA_SOURCES.filter((s) => !s.network).map((s) => s.id)).toEqual(['derived'])
    expect(DATA_SOURCES.every((s) => s.label.trim().length > 0)).toBe(true)
    expect(DATA_LAST_RUN_KEY).toBe('procurement.data.lastRun.')
  })

  it('keys the markers by source: one source wording never classifies another; GAIN "not found" and WASDE "not released yet" are not markers', () => {
    expect(Object.keys(PARTIAL_MARKERS).sort()).toEqual(['agtransport', 'fred', 'gain', 'noaa', 'psa', 'sra', 'wasde'])
    expect(isPartialSummary('fred', 'fred: 8/9 series · 16 points · error: WPU012: HTTP 404 @ x')).toBe(true)
    expect(isPartialSummary('bsp', 'bsp: x · error: y')).toBe(false)
    expect(isPartialSummary('derived', 'derived: 2 series · 0 points · error: z')).toBe(false)
    expect(isPartialSummary('psd', 'PSD: refused (HTTP 403)')).toBe(false)
    expect(isPartialSummary('gain', 'gain: 6 stored (6 new, 0 unchanged, 0 skipped) · not found: RP2099-0001')).toBe(false)
    expect(isPartialSummary('wasde', 'WASDE: 2026-10: vintage 676 stored (49 rows); 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')).toBe(false)
  })
})

// --- a full run ----------------------------------------------------------------------------------

describe('refreshAll over every publisher', () => {
  it.skipIf(!!pdfjsLoadError)('runs every adapter with its real options: ten ok, SRA partial (HTTP 508), NASS skipped without a key; one record each; the summary format', async () => {
    const w = world()
    const { ctx, logs, progress } = makeCtx()
    const report = await refreshAll(ctx, { fetchImpl: w.f, now: NOW })
    expect(stateOf(report)).toEqual({ fred: 'ok', agtransport: 'ok', bsp: 'ok', frankfurter: 'ok', noaa: 'ok', psa: 'ok', sra: 'partial', wasde: 'ok', psd: 'ok', nass: 'skipped', gain: 'ok', derived: 'ok' })
    const by = Object.fromEntries(report.results.map((r) => [r.id, r.summary]))
    expect(by.fred).toMatch(/^fred: 9\/9 series · 18 points · 2026-09-01 → 2026-10-01 · via csv · PMAIZMTUSDM 2 pts/)
    expect(by.agtransport).toMatch(/^agtransport: 7\/7 series · 12 points/)
    expect(by.bsp).toBe("bsp: USDPHP_BSP 48 points 2026-09-01 → 2026-11-06 (the page's trailing window)")
    expect(by.frankfurter).toMatch(/^frankfurter: USDPHP_ECB \d+ points 2000-01-03 → \d{4}-\d{2}-\d{2} \(\d+ requests from 1999-01-04\)$/)
    expect(by.noaa).toBe('noaa: 2/2 series · 36 points · ENSO_ONI 23 pts 1950-01-01→2026-09-01 · ENSO_RONI 13 pts 1950-01-01→2026-09-01')
    expect(by.psa).toMatch(/^psa: 7\/7 series · 31 points/)
    expect(by.sra).toBe('sra: not loaded — HTTP 508 @ https://www.sra.gov.ph/; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored)')
    expect(by.wasde).toBe('WASDE: 2026-10: vintage 676 stored (49 rows, 41 attribute(s) missing); 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')
    expect(by.psd).toBe('PSD 2026-10: 20 rows for RP/US (grains, oilseeds)')
    expect(by.nass).toBe('skipped (NASS key missing)')
    expect(by.gain).toBe(`gain: ${GAIN_N} stored (${GAIN_N} new, 0 unchanged, 0 skipped)`)
    expect(by.derived).toMatch(/^derived: 2 series · 0 points · BASIS_GULF_CORN 0 months \(no ZC=F or ZC\.c\.0 daily bars stored/)

    // The summary: the counts, then one part per source, its own '<id>: ' lead dropped, at most 160 characters.
    expect(report.summary).toMatch(/^procurement data: 10 ok, 1 partial, 0 failed, 1 skipped — fred: 9\/9 series · 18 points/)
    const parts = report.summary.slice(report.summary.indexOf(' — ') + 3).split(' | ')
    expect(parts.map((p) => p.slice(0, p.indexOf(':')))).toEqual([...DATA_SOURCE_IDS])
    for (const p of parts) expect(p.length - p.indexOf(': ') - 2).toBeLessThanOrEqual(REFRESH_PART_MAX)
    expect(parts.find((p) => p.startsWith('fred:'))!.endsWith('…')).toBe(true) // fred's full line is longer than 160 characters
    expect(parts).toContain('wasde: 2026-10: vintage 676 stored (49 rows, 41 attribute(s) missing); 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')
    expect(parts).toContain('nass: skipped (NASS key missing)')

    // One record per source, stamped by the run's clock; only ok sets lastOkAt.
    for (const r of report.results) {
      const kept = r.summary.length <= 500 ? r.summary : `${r.summary.slice(0, 499).trimEnd()}…`
      expect(readLastRun(r.id), r.id).toEqual({ at: STAMP, state: r.state, summary: kept, lastOkAt: r.state === 'ok' ? STAMP : null })
    }
    // The store holds what each adapter wrote.
    expect(seriesStatus('PMAIZMTUSDM').rows).toBe(2)
    expect(seriesStatus('USDPHP_BSP').rows).toBe(48)
    expect(seriesStatus('ENSO_ONI').rows).toBe(23)
    expect(seriesStatus('PH_SUGAR_MILLSITE_COMPOSITE').rows).toBe(0)
    expect(countReleases('wasde')).toBe(49)
    expect(countReleases('psd')).toBe(10)
    expect(listDocuments('gain')).toHaveLength(GAIN_N)
    expect(w.calls.some((u) => u.includes('quickstats.nass.usda.gov'))).toBe(false)

    // ctx: each source's full summary as it ends; progress opens each source's slice and never runs backwards.
    expect(logs).toContain(`sra [partial] ${by.sra}`)
    expect(logs).toContain(`nass [skipped] skipped (NASS key missing)`)
    expect(logs.filter((l) => /^[a-z]+ \[(ok|partial|failed|skipped)\] /.test(l))).toHaveLength(12)
    DATA_SOURCE_IDS.forEach((id, i) => expect(progress).toContainEqual([i / 12, id]))
    expect(progress.map(([f]) => f)).toEqual([...progress.map(([f]) => f)].sort((a, b) => a - b))
    expect(progress.at(-1)).toEqual([1, 'procurement data: done'])
  })
})

// --- partial markers, each driven by its adapter ---------------------------------------------------

describe('partial: each documented marker, through the real adapter', () => {
  it('fred: a series the site answers 404 is an " · error: " segment → partial (lastOkAt stays); every series served → ok', async () => {
    const r1 = only1(await refreshAll(makeCtx().ctx, { only: ['fred'], fetchImpl: world((u) => (u.includes('id=WPU012') ? notFound() : undefined)).f, now: NOW }))
    expect(r1.state).toBe('partial')
    expect(r1.summary).toMatch(/^fred: 8\/9 series · .* · error: WPU012: HTTP 404 @ https:\/\/fred\.stlouisfed\.org\//)
    expect(readLastRun('fred')).toMatchObject({ state: 'partial', lastOkAt: null })
    // A partial run is not fresh: the next run retries at once, no force needed.
    const r2 = only1(await refreshAll(makeCtx().ctx, { only: ['fred'], fetchImpl: world().f, now: NOW }))
    expect(r2.state).toBe('ok')
    expect(readLastRun('fred')).toMatchObject({ state: 'ok', lastOkAt: STAMP })
  })

  it('agtransport: a dataset answering 500 → partial', async () => {
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['agtransport'], fetchImpl: world((u) => (u.includes('8uye-ieij') ? refused(500) : undefined)).f, now: NOW }))
    expect(r.state).toBe('partial')
    expect(r.summary).toMatch(/^agtransport: 4\/7 series · .* · error: 8uye-ieij: HTTP 500 @ /)
  })

  it('noaa: one index file answering 500 → partial', async () => {
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], fetchImpl: world((u) => (u === NOAA_INDEX_URL.roni ? refused(500) : undefined)).f, now: NOW }))
    expect(r.state).toBe('partial')
    expect(r.summary).toMatch(/^noaa: 1\/2 series · 23 points · ENSO_ONI 23 pts .* · error: ENSO_RONI: HTTP 500 @ /)
  })

  it('psa: one table answering 500 → partial', async () => {
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['psa'], fetchImpl: world((u) => (u.includes('0032E4FINS0') ? refused(500) : undefined)).f, now: NOW }))
    expect(r.state).toBe('partial')
    expect(r.summary).toMatch(/^psa: 5\/7 series · .* · error: PH_SWINE_INV_TOTAL: HTTP 500 @ /)
  })

  it('sra: the homepage answering HTTP 508 (the live answer) is the soft "sra: not loaded" → partial, and the Drivers tab then quotes that run', async () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa') // sugar's other driver is served, so the SRA sentence is the first note
    const w = world()
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['sra'], fetchImpl: w.f, now: NOW }))
    expect(r).toEqual({ id: 'sra', state: 'partial', summary: 'sra: not loaded — HTTP 508 @ https://www.sra.gov.ph/; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored)' })
    expect(w.calls).toEqual([SRA_HOME_URL])
    expect(readLastRun('sra')).toEqual({ at: STAMP, state: 'partial', summary: r.summary, lastOkAt: null })
    const notes = requirementsView('sugar', { persona: 'cfo' }).driverNotes
    expect(notes[0]).toMatch(/^Refresh ran, nothing stored: PH sugar millsite composite \(last run 2026-11-09: sra: not loaded — HTTP 508 @ https:\/\/www\.sra\.gov\.ph\//)
  })

  it('wasde: a refused CSV, a refused release-day probe and a rejected file → partial; "not released yet" → ok', async () => {
    const forbidden = only1(await refreshAll(makeCtx().ctx, { only: ['wasde'], fetchImpl: world((u) => (u.includes('www.usda.gov') ? refused(403) : undefined)).f, now: NOW }))
    expect(forbidden.state).toBe('partial')
    expect(forbidden.summary).toBe('WASDE: 2026-10: usda.gov refused the request (HTTP 403) — the cached vintages stand; 2026-11: usda.gov refused the request (HTTP 403) — the cached vintages stand')

    // After the verified 2026-11-10T17:00Z instant the November CSV is missing and the release-day XML probe is refused.
    const probe = only1(await refreshAll(makeCtx().ctx, { only: ['wasde'], fetchImpl: world((u) => (u.endsWith('.xml') ? refused(403) : undefined)).f, now: new Date('2026-11-10T18:00:00Z') }))
    expect(probe.state).toBe('partial')
    expect(probe.summary).toContain('2026-11: not released yet (scheduled WASDE-677 2026-11-10T17:00:00Z; usda.gov refused the wasde1126.xml probe, HTTP 403)')

    // A monthly file whose ReportDate names another month is rejected, nothing of it written.
    const mislabeled = only1(await refreshAll(makeCtx().ctx, { only: ['wasde'], fetchImpl: world((u) => (u === wasdeCsvUrl('2026-11') ? csv(OCT) : undefined)).f, now: new Date('2026-11-11T09:00:00Z') }))
    expect(mislabeled.state).toBe('partial')
    expect(mislabeled.summary).toContain("2026-11: file rejected (the file's ReportDate names 2026-10, not 2026-11) — the cached vintages stand")

    const fine = only1(await refreshAll(makeCtx().ctx, { only: ['wasde'], fetchImpl: world().f, now: NOW }))
    expect(fine.state).toBe('ok')
    expect(fine.summary).toContain('2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')
  })

  it.skipIf(!!pdfjsLoadError)('gain: a verified report the endpoint does not serve beside the stored others → partial', async () => {
    const missing = GAIN_REPORTS.find((r) => r.key === 'RP2026-0013')!
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['gain'], fetchImpl: world((u) => (u === gainUrl(missing.fileName) ? notFound() : undefined)).f, now: NOW }))
    expect(r.state).toBe('partial')
    expect(r.summary).toBe(`gain: ${GAIN_N - 1} stored (${GAIN_N - 1} new, 0 unchanged, 0 skipped) · error: RP2026-0013: verified file not served — HTTP 404`)
    expect(listDocuments('gain')).toHaveLength(GAIN_N - 1)
  })
})

// --- the cadence gate ---------------------------------------------------------------------------------

describe('refreshAll: the cadence gate', () => {
  it('a 2-hour-old ok run is skipped unless force — naming the source does not lift the gate — and the skip leaves the ok record as it is', async () => {
    record('bsp', { at: hoursBefore(2), state: 'ok', summary: 'bsp: USDPHP_BSP 48 points', lastOkAt: hoursBefore(2) })
    const w = world()
    const { ctx, logs } = makeCtx()
    const skipped = only1(await refreshAll(ctx, { only: ['bsp'], fetchImpl: w.f, now: NOW }))
    expect(skipped).toEqual({ id: 'bsp', state: 'skipped', summary: 'skipped (fresh — last ok run 2 h ago, cadence 24 h; pass force=yes)' })
    expect(w.calls).toEqual([])
    expect(logs).toContain(`bsp [skipped] ${skipped.summary}`)
    // A skip by the gate is no attempt: the record still names the ok run that made the source fresh.
    expect(readLastRun('bsp')).toEqual({ at: hoursBefore(2), state: 'ok', summary: 'bsp: USDPHP_BSP 48 points', lastOkAt: hoursBefore(2) })
    // Still fresh after that skip (a skip is no failure); force lifts the gate and moves lastOkAt.
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['bsp'], fetchImpl: w.f, now: NOW })).state).toBe('skipped')
    const forced = only1(await refreshAll(makeCtx().ctx, { only: ['bsp'], force: true, fetchImpl: w.f, now: NOW }))
    expect(forced.state).toBe('ok')
    expect(w.calls).toHaveLength(1)
    expect(readLastRun('bsp')).toMatchObject({ state: 'ok', lastOkAt: STAMP })
  })

  it('ages under an hour read in minutes; a run as old as its cadence is due; a partial or failed last run is due at once', async () => {
    record('noaa', { at: hoursBefore(35 / 60), state: 'ok', summary: 'noaa: …', lastOkAt: hoursBefore(35 / 60) })
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], fetchImpl: world().f, now: NOW })).summary).toBe('skipped (fresh — last ok run 35 min ago, cadence 168 h; pass force=yes)')
    record('noaa', { at: hoursBefore(168), state: 'ok', summary: 'noaa: …', lastOkAt: hoursBefore(168) })
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], fetchImpl: world().f, now: NOW })).state).toBe('ok')
    for (const state of ['partial', 'failed'] as const) {
      record('noaa', { at: hoursBefore(1), state, summary: 'x', lastOkAt: hoursBefore(3) })
      const w = world()
      expect(only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], fetchImpl: w.f, now: NOW })).state, state).toBe('ok')
      expect(w.calls, state).toEqual([NOAA_INDEX_URL.oni, NOAA_INDEX_URL.roni])
    }
  })

  it('only an ok last attempt makes a source fresh: after a skip by its adapter (the NASS key missing) it is due again, whatever lastOkAt says', async () => {
    record('nass', { at: hoursBefore(1), state: 'skipped', summary: 'skipped (NASS key missing)', lastOkAt: hoursBefore(2) })
    const w = world()
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['nass'], fetchImpl: w.f, now: NOW }))).toEqual({ id: 'nass', state: 'skipped', summary: 'skipped (NASS key missing)' })
    expect(w.calls).toEqual([]) // the adapter ran and refused before any request
    // An adapter's own skip is an attempt: the record moves, lastOkAt is carried over.
    expect(readLastRun('nass')).toEqual({ at: STAMP, state: 'skipped', summary: 'skipped (NASS key missing)', lastOkAt: hoursBefore(2) })
  })

  it('a source is due within a margin of its cadence (a tenth of it, at most 2 h): a daily source is fresh at 21 h 59 min and due at 22 h, a weekly one fresh at 165 h 59 min and due at 166 h', async () => {
    const cases = [
      { id: 'bsp' as const, fresh: 21 * 60 + 59, due: 22 * 60, line: 'skipped (fresh — last ok run 21 h ago, cadence 24 h; pass force=yes)' },
      { id: 'noaa' as const, fresh: 165 * 60 + 59, due: 166 * 60, line: 'skipped (fresh — last ok run 165 h ago, cadence 168 h; pass force=yes)' },
    ]
    for (const c of cases) {
      record(c.id, { at: minutesBefore(c.fresh), state: 'ok', summary: `${c.id}: …`, lastOkAt: minutesBefore(c.fresh) })
      const gated = world()
      expect(only1(await refreshAll(makeCtx().ctx, { only: [c.id], fetchImpl: gated.f, now: NOW })), c.id).toEqual({ id: c.id, state: 'skipped', summary: c.line })
      expect(gated.calls, c.id).toEqual([])
      record(c.id, { at: minutesBefore(c.due), state: 'ok', summary: `${c.id}: …`, lastOkAt: minutesBefore(c.due) })
      const due = world()
      expect(only1(await refreshAll(makeCtx().ctx, { only: [c.id], fetchImpl: due.f, now: NOW })).state, c.id).toBe('ok')
      expect(due.calls.length, c.id).toBeGreaterThan(0)
      expect(readLastRun(c.id), c.id).toMatchObject({ state: 'ok', lastOkAt: STAMP })
    }
  })

  it('with the clock running (the job and the CLI pass no `now`), daily sources started at the same minute 24 h later run again, and WASDE stores the vintage released that day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let novemberOut = false
    const calls: string[] = []
    const f = (async (input: string | URL | Request) => {
      const url = String(input)
      calls.push(url)
      vi.setSystemTime(new Date(Date.now() + 5_000)) // each request takes 5 s: a source's record is stamped after the run started
      if (url === wasdeCsvUrl('2026-11')) return novemberOut ? csv(NOV) : notFound()
      return publisher(url)
    }) as unknown as typeof fetch
    const only = ['bsp', 'wasde', 'derived']

    vi.setSystemTime(new Date('2026-11-09T22:31:00Z')) // the scheduler's minute
    expect(stateOf(await refreshAll(makeCtx().ctx, { only, fetchImpl: f }))).toEqual({ bsp: 'ok', wasde: 'ok', derived: 'ok' })
    expect(readLastRun('bsp')!.lastOkAt! > '2026-11-09T22:31:00Z').toBe(true)
    expect(releaseVintages('wasde').map((v) => v.vintage)).toEqual(['676'])

    novemberOut = true // WASDE-677 was released at 2026-11-10T17:00:00Z
    vi.setSystemTime(new Date('2026-11-10T22:31:00Z')) // the same minute the next day: 5 s short of 24 h since the bsp stamp
    const before = calls.length
    const day2 = await refreshAll(makeCtx().ctx, { only, fetchImpl: f })
    expect(stateOf(day2)).toEqual({ bsp: 'ok', wasde: 'ok', derived: 'ok' })
    expect(calls.length).toBeGreaterThan(before)
    expect(day2.results.find((r) => r.id === 'wasde')!.summary).toContain('2026-11: vintage 677 stored')
    expect(releaseVintages('wasde').map((v) => v.vintage)).toEqual(['676', '677'])
  })

  it('backfill lifts the gate for wasde alone, and `since` sets the first month of the backfill walk', async () => {
    record('wasde', { at: hoursBefore(2), state: 'ok', summary: 'WASDE: …', lastOkAt: hoursBefore(2) })
    record('bsp', { at: hoursBefore(2), state: 'ok', summary: 'bsp: …', lastOkAt: hoursBefore(2) })
    const w = world()
    const report = await refreshAll(makeCtx().ctx, { only: ['bsp', 'wasde'], backfill: true, since: '2026-10-15', fetchImpl: w.f, now: NOW })
    expect(stateOf(report)).toEqual({ bsp: 'skipped', wasde: 'ok' })
    const wasde = report.results.find((r) => r.id === 'wasde')!.summary
    expect(wasde.startsWith('WASDE backfill: 1 file(s) read (0 archive, 1 monthly) · 1 vintages 676 → 676 · 49 rows · 2026-11: not released yet (next WASDE-677 2026-11-10T17:00:00Z)')).toBe(true)
    // From 2026-10: no archive, the October and November names only.
    expect(w.calls).toEqual([wasdeCsvUrl('2026-10'), wasdeCsvUrl('2026-11'), wasdeCsvUrl('2026-11', '-V2'), wasdeCsvUrl('2026-11', '-V3')])
  })
})

// --- isolation, offline, NASS, failures -------------------------------------------------------------------

describe('refreshAll: isolation and the error mapping', () => {
  it('one source throwing fails alone: the others still run and persist, and the run returns', async () => {
    const w = world((u) => (u.includes('www.bsp.gov.ph') ? refused(403) : undefined))
    const report = await refreshAll(makeCtx().ctx, { only: ['noaa', 'bsp', 'frankfurter'], fetchImpl: w.f, now: NOW })
    expect(report.results.map((r) => r.id)).toEqual(['bsp', 'frankfurter', 'noaa']) // run order, whatever the order named
    expect(stateOf(report)).toEqual({ bsp: 'failed', frankfurter: 'ok', noaa: 'ok' })
    expect(report.results[0].summary).toBe('failed — HTTP 403 @ https://www.bsp.gov.ph/statistics/external/day99_data.aspx')
    expect(report.summary).toMatch(/^procurement data: 2 ok, 0 partial, 1 failed, 0 skipped — bsp: failed — HTTP 403 @ .* \| frankfurter: USDPHP_ECB \d+ points .* \| noaa: 2\/2 series/)
    expect(readLastRun('bsp')).toMatchObject({ state: 'failed', lastOkAt: null })
    expect(readLastRun('noaa')).toMatchObject({ state: 'ok', lastOkAt: STAMP })
    expect(seriesStatus('ENSO_ONI').rows).toBe(23)
    expect(readLastRun('fred')).toBeNull() // a source left out of `only` is not touched
  })

  it('OFFLINE=1: every network source is skipped before any request, whatever it holds; derived still runs; the run succeeds', async () => {
    vi.stubEnv('OFFLINE', '1')
    record('bsp', { at: hoursBefore(1), state: 'ok', summary: 'bsp: …', lastOkAt: hoursBefore(1) })
    const w = world()
    const report = await refreshAll(makeCtx().ctx, { fetchImpl: w.f, now: NOW })
    expect(w.calls).toEqual([])
    for (const r of report.results) {
      if (r.id === 'derived') expect(r.state).toBe('ok')
      else expect(r, r.id).toEqual({ id: r.id, state: 'skipped', summary: OFFLINE_SKIP })
    }
    expect(report.summary).toMatch(/^procurement data: 1 ok, 0 partial, 0 failed, 11 skipped — fred: skipped \(offline\) \| agtransport: skipped \(offline\)/)
    expect(report.summary).toMatch(/ \| derived: 2 series · 0 points/)
    // A skip by OFFLINE is no attempt: bsp keeps its ok record; a source without one gets its first record, skipped.
    expect(readLastRun('bsp')).toEqual({ at: hoursBefore(1), state: 'ok', summary: 'bsp: …', lastOkAt: hoursBefore(1) })
    expect(readLastRun('fred')).toEqual({ at: STAMP, state: 'skipped', summary: OFFLINE_SKIP, lastOkAt: null })
    expect(readLastRun('derived')).toMatchObject({ state: 'ok', lastOkAt: STAMP })
  })

  it('an OfflineError thrown inside a run (OFFLINE switched on after the check) reads skipped (offline) and, being no attempt, leaves the record as it is', async () => {
    const partial: DataLastRun = { at: hoursBefore(30), state: 'partial', summary: 'WASDE: 2026-10: usda.gov refused the request (HTTP 403) — the cached vintages stand', lastOkAt: hoursBefore(50) }
    record('wasde', partial)
    const w = world()
    const ctx: JobContext = {
      runId: null,
      // refreshWasde's own first progress line ('WASDE 2026-10') comes after refreshAll's OFFLINE check and before its first request.
      progress: (_f, m) => {
        if (m?.startsWith('WASDE ')) vi.stubEnv('OFFLINE', '1')
      },
      log: () => undefined,
    }
    expect(only1(await refreshAll(ctx, { only: ['wasde'], fetchImpl: w.f, now: NOW }))).toEqual({ id: 'wasde', state: 'skipped', summary: OFFLINE_SKIP })
    expect(w.calls).toEqual([])
    expect(readLastRun('wasde')).toEqual(partial)
  })

  it('a partial run is still retried after an offline night: the offline skip leaves the partial record, and the next online run is due at once', async () => {
    const partial: DataLastRun = { at: hoursBefore(30), state: 'partial', summary: 'noaa: 1/2 series · 23 points · error: ENSO_RONI: HTTP 500 @ x', lastOkAt: hoursBefore(100) }
    record('noaa', partial)
    vi.stubEnv('OFFLINE', '1')
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], now: new Date(NOW.getTime() - 20 * 3_600_000) }))).toEqual({ id: 'noaa', state: 'skipped', summary: OFFLINE_SKIP })
    expect(readLastRun('noaa')).toEqual(partial)
    vi.stubEnv('OFFLINE', '0')
    const w = world()
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['noaa'], fetchImpl: w.f, now: NOW })).state).toBe('ok')
    expect(w.calls).toEqual([NOAA_INDEX_URL.oni, NOAA_INDEX_URL.roni])
    expect(readLastRun('noaa')).toMatchObject({ at: STAMP, state: 'ok', lastOkAt: STAMP })
  })

  it('a gated night keeps the Drivers sentence of an ok run that stored nothing (the run that tried is still the one quoted)', async () => {
    record('psa', { at: hoursBefore(2), state: 'ok', summary: 'psa: 7/7 series · 0 points', lastOkAt: hoursBefore(2) })
    const before = requirementsView('corn', { persona: 'cfo' }).driverNotes
    expect(before.some((n) => n.startsWith('Refresh ran, nothing stored: PH swine inventory, total'))).toBe(true)
    const w = world()
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['psa'], fetchImpl: w.f, now: NOW })).summary).toBe('skipped (fresh — last ok run 2 h ago, cadence 168 h; pass force=yes)')
    expect(w.calls).toEqual([])
    expect(requirementsView('corn', { persona: 'cfo' }).driverNotes).toEqual(before)
  })

  it('NASS without a key reads "skipped (NASS key missing)" before any request', async () => {
    const w = world()
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['nass'], fetchImpl: w.f, now: NOW }))
    expect(r).toEqual({ id: 'nass', state: 'skipped', summary: 'skipped (NASS key missing)' })
    expect(w.calls).toEqual([])
    expect(readLastRun('nass')).toMatchObject({ state: 'skipped', lastOkAt: null })
  })

  it('a file that is not published (NotReleasedError) is skipped with its reason and, for psd, the next WASDE release', async () => {
    record('psd', { at: hoursBefore(200), state: 'ok', summary: 'PSD 2026-10: …', lastOkAt: hoursBefore(200) })
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['psd'], fetchImpl: world((u) => (u.includes('/psdonline/') ? notFound() : undefined)).f, now: NOW }))
    expect(r).toEqual({ id: 'psd', state: 'skipped', summary: `not released yet (next WASDE-677 2026-11-10T17:00:00Z): HTTP 404 @ ${PSD_ZIPS.grains}` })
    expect(readLastRun('psd')).toMatchObject({ state: 'skipped', lastOkAt: hoursBefore(200) })
  })

  it('throws RefreshAllFailedError (carrying the report) only when every selected source failed; the records are written', async () => {
    const w = world((u) => (u.includes('bsp.gov.ph') || u.includes('frankfurter') ? refused(500) : undefined))
    const err = await refreshAll(makeCtx().ctx, { only: ['bsp', 'frankfurter'], fetchImpl: w.f, now: NOW }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RefreshAllFailedError)
    const report = (err as RefreshAllFailedError).report
    expect(stateOf(report)).toEqual({ bsp: 'failed', frankfurter: 'failed' })
    expect((err as Error).message).toBe(report.summary)
    expect(report.summary).toMatch(/^procurement data: 0 ok, 0 partial, 2 failed, 0 skipped — bsp: failed — HTTP 500 @ /)
    expect(readLastRun('frankfurter')).toMatchObject({ state: 'failed' })
    // One failed beside one skipped (NASS without a key) is not "every source failed".
    const mixed = await refreshAll(makeCtx().ctx, { only: ['bsp', 'nass'], fetchImpl: w.f, now: NOW })
    expect(stateOf(mixed)).toEqual({ bsp: 'failed', nass: 'skipped' })
  })

  it('a failure line is cut at 300 characters and a query-string credential in it is masked', async () => {
    const boom = (async () => {
      throw new Error(`request to https://fred.stlouisfed.org/graph/fredgraph.csv?api_key=SECRET123&id=X failed ${'x'.repeat(400)}`)
    }) as unknown as typeof fetch
    const err = (await refreshAll(makeCtx().ctx, { only: ['fred'], fetchImpl: boom, now: NOW }).catch((e: unknown) => e)) as RefreshAllFailedError
    const r = only1(err.report)
    expect(r.state).toBe('failed')
    expect(r.summary.startsWith('failed — fred: every series failed — PMAIZMTUSDM: request to https://fred.stlouisfed.org/graph/fredgraph.csv?api_key=••••&id=X failed')).toBe(true)
    expect(r.summary).not.toContain('SECRET123')
    expect(r.summary.length).toBe('failed — '.length + REFRESH_FAILED_MAX)
    expect(r.summary.endsWith('…')).toBe(true)
    expect(readLastRun('fred')!.summary).toBe(r.summary)
  })

  it('refuses an unknown or empty selection, a since that is not a calendar date and an invalid now before anything runs', async () => {
    const w = world()
    await expect(refreshAll(makeCtx().ctx, { only: ['fred', 'nope'], fetchImpl: w.f })).rejects.toThrow('refreshAll: unknown source "nope"; the sources are fred, agtransport, bsp, frankfurter, noaa, psa, sra, wasde, psd, nass, gain, derived')
    await expect(refreshAll(makeCtx().ctx, { only: [], fetchImpl: w.f })).rejects.toThrow(/only must name at least one source/)
    await expect(refreshAll(makeCtx().ctx, { only: ['fred'], since: '2026-02-30', fetchImpl: w.f })).rejects.toThrow(/since must be a calendar date/)
    await expect(refreshAll(makeCtx().ctx, { only: ['fred'], now: new Date('nope'), fetchImpl: w.f })).rejects.toThrow(/now must be a valid Date/)
    expect(w.calls).toEqual([])
    expect(readLastRun('fred')).toBeNull()
  })

  it('refuses a since after the run date (UTC) before anything runs; the run date itself is accepted', async () => {
    const w = world()
    await expect(refreshAll(makeCtx().ctx, { only: ['frankfurter'], since: '2026-11-10', fetchImpl: w.f, now: NOW })).rejects.toThrow('refreshAll: since must not be after today (2026-11-09 UTC), got "2026-11-10"')
    await expect(refreshAll(makeCtx().ctx, { only: ['wasde'], backfill: true, since: '2099-01-01', fetchImpl: w.f, now: NOW })).rejects.toThrow(/since must not be after today/)
    expect(w.calls).toEqual([])
    expect(readLastRun('frankfurter')).toBeNull()
    expect(readLastRun('wasde')).toBeNull()
    expect(only1(await refreshAll(makeCtx().ctx, { only: ['frankfurter'], since: '2026-11-09', fetchImpl: w.f, now: NOW })).state).toBe('ok')
    expect(w.calls.length).toBeGreaterThan(0)
  })

  it('since and force reach the adapters that take them; GAIN is forced only when the operator named it', async () => {
    const w = world()
    await refreshAll(makeCtx().ctx, { only: ['fred'], since: '2024-01-01', fetchImpl: w.f, now: NOW })
    expect(w.calls).toHaveLength(9)
    expect(w.calls.every((u) => new URL(u).searchParams.get('cosd') === '2024-01-01')).toBe(true)

    // Every report stored already: a forced GAIN that was not named makes no request, a named one re-fetches every listed report.
    for (const r of GAIN_REPORTS) upsertDocument({ source: 'gain', docKey: gainDocKey(r.key), title: r.title, url: gainUrl(r.fileName), publishedAt: r.published, sha256: 'a'.repeat(64), pages: 1, text: 'x', excerpt: 'x' })
    const gain = DATA_SOURCES.find((s) => s.id === 'gain')!
    const quiet = world(() => notFound())
    expect(await gain.run(makeCtx().ctx, { fetchImpl: quiet.f, force: true, backfill: false, named: false })).toBe(`gain: ${GAIN_N} stored (0 new, 0 unchanged, ${GAIN_N} skipped)`)
    expect(quiet.calls).toEqual([])
    const named = world(() => notFound())
    const r = only1(await refreshAll(makeCtx().ctx, { only: ['gain'], force: true, fetchImpl: named.f, now: NOW }))
    expect(named.calls).toHaveLength(GAIN_N)
    expect(r.state).toBe('partial') // the verified files were not served this time; the stored rows stand
  })
})

// --- status ------------------------------------------------------------------------------------------------

describe('dataStatus', () => {
  it('before any run: every source stale without a record, nothing stored, WASDE names its next release, NASS and GAIN carry their notices', () => {
    const status = dataStatus(NOW)
    expect(status.map((s) => s.id)).toEqual([...DATA_SOURCE_IDS])
    for (const s of status) expect(s, s.id).toMatchObject({ lastRun: null, ageHours: null, stale: true })
    const by = Object.fromEntries(status.map((s) => [s.id, s]))
    expect(by.wasde.nextRelease).toMatchObject({ source: 'usda', report: 'WASDE', label: 'WASDE-677', releaseAt: '2026-11-10T17:00:00Z', tentative: false })
    expect(status.filter((s) => s.nextRelease != null).map((s) => s.id)).toEqual(['wasde'])
    expect(by.nass.notice).toBe(NASS_NOTICE)
    expect(by.gain.notice).toBe(GAIN_NOTICE)
    expect(status.filter((s) => s.notice != null).map((s) => s.id)).toEqual(['nass', 'gain'])
    expect(by.fred.stored).toMatchObject({ series: { rows: 0, from: null, to: null }, releases: null, documents: null })
    expect(by.fred.stored.series!.ids).toHaveLength(9)
    expect(by.derived.stored.series!.ids.map((x) => x.id)).toEqual(['BASIS_GULF_CORN', 'BASIS_GULF_WHEAT'])
    expect(by.wasde.stored).toEqual({ series: null, releases: { rows: 0, latestVintage: null }, documents: null })
    expect(by.gain.stored).toEqual({ series: null, releases: null, documents: { count: 0, latestPublishedAt: null } })
    expect(by.sra.stored).toMatchObject({ series: { rows: 0 }, releases: null, documents: { count: 0 } })
  })

  it('after runs: the age of the last ok run, stale past twice the cadence, a skipped run never freshens, the stored sums', () => {
    record('bsp', { at: hoursBefore(1), state: 'skipped', summary: OFFLINE_SKIP, lastOkAt: hoursBefore(30) })
    record('noaa', { at: hoursBefore(400), state: 'ok', summary: 'noaa: …', lastOkAt: hoursBefore(400) })
    record('frankfurter', { at: hoursBefore(1), state: 'skipped', summary: OFFLINE_SKIP, lastOkAt: null })
    record('psa', { at: hoursBefore(2), state: 'partial', summary: 'psa: … · error: …', lastOkAt: hoursBefore(2.25) })
    upsertSeries('PMAIZMTUSDM', [{ date: '2026-09-01', value: 210.5 }, { date: '2026-10-01', value: 205.1 }], 'fred')
    upsertSeries('DDFUELUSGULF', [{ date: '2026-11-03', value: 2.4 }], 'fred')
    upsertReleases([{ source: 'psd', report: 'PSD', seriesKey: 'PSD:0440000:RP:Imports', effectiveDate: '2026-01-01', pubTimestamp: '2026-10-09T17:00:00Z', vintage: '2026-10', value: 3000, unit: '(1000 MT)', meta: {} }])
    const by = Object.fromEntries(dataStatus(NOW).map((s) => [s.id, s]))
    expect(by.bsp).toMatchObject({ ageHours: 30, stale: false, lastRun: { state: 'skipped' } })
    expect(by.noaa).toMatchObject({ ageHours: 400, stale: true })
    expect(by.frankfurter).toMatchObject({ ageHours: null, stale: true })
    expect(by.psa).toMatchObject({ ageHours: 2.3, stale: false, lastRun: { state: 'partial' } })
    expect(by.fred.stored.series).toMatchObject({ rows: 3, from: '2026-09-01', to: '2026-11-03' })
    expect(by.psd.stored.releases).toEqual({ rows: 1, latestVintage: { vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z' } })
  })
})
