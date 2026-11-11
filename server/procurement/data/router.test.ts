// HTTP tests of the data layer's router through mountRoutes — the real mounting order (module gate,
// admin pre-registrations, the procurement router and its /data mount) on a throwaway express app,
// one fresh in-memory database per test. The global fetch is guarded: the test's own calls reach
// the loopback server, anything else throws (or, for the 409 case, waits on a gate) — the job a
// POST /refresh starts runs the real adapters, and nothing here may reach the network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { useTestDb } from '../../db/client.js'
import { jobStatus } from '../../jobs/registry.js'
import { __resetAdminForTests } from '../../lib/admin.js'
import { setEnabledModules } from '../../lib/modules.js'
import { mountRoutes } from '../../routes/index.js'
import type {
  CalendarDeleteResult,
  CalendarWriteResult,
  DataCalendarResponse,
  DataSeriesListResponse,
  DataSeriesResponse,
  DataStatusResponse,
  DocumentResponse,
  DocumentsResponse,
  PsdBalanceResponse,
  RefreshAccepted,
  ReleasesResponse,
  WasdeLatestResponse,
} from '../../../shared/procurement/dataApi.js'
import { DATA_SOURCE_IDS, MACRO_REFRESH_ACTION } from '../../../shared/procurement/dataApi.js'
import { PROC_REFERENCED_SERIES, PROC_SERIES } from '../../../shared/procurement/series.js'
import type { CalendarRow } from '../../../shared/procurement/releases.js'
import { JOB_DATA_REFRESH } from '../jobs.js'
import { listAudit } from '../repo.js'
import { GAIN_NOTICE } from './gain.js'
import { __resetRateLimitForTests, __setClockForTests } from './http.js'
import { NASS_NOTICE } from './notices.js'
import { upsertDocument, upsertReleases, upsertSeries } from './repo.js'
import { ingestWasdeCsv, wasdeSeriesKey } from './wasde.js'

const D = '/api/procurement/data'
const realFetch = globalThis.fetch
let server: Server
let base = ''
/** What a non-loopback request meets: a refusal by default; the 409 case swaps in a gate. */
let network: (url: string) => Promise<Response> = async (url) => {
  throw new Error(`router.test: no network (${url})`)
}

const guardedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  if (new URL(url).hostname === '127.0.0.1') return realFetch(input, init)
  return network(url)
}) as unknown as typeof fetch

type ErrorBody = { error: string; message?: string; issues?: { path: string; message: string }[]; status?: string; module?: string }

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, token?: string): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers['x-admin-token'] = token
  const r = await realFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : null) as T }
}

const admin = async (): Promise<string> => (await call<{ token: string }>('POST', '/api/admin/pin', { pin: '2468' })).body.token
const settled = async (): Promise<void> => vi.waitFor(() => expect(jobStatus(JOB_DATA_REFRESH)?.state).not.toBe('running'), { timeout: 10_000 })

const OCT = readFileSync(fileURLToPath(new URL('./__fixtures__/wasde/oce-wasde-report-data-2026-10.sample.csv', import.meta.url)), 'utf8')
const HEADER = '"WasdeNumber","ReportDate","ReportTitle","Attribute","ReliabilityProjection","Commodity","Region","MarketYear","ProjEstFlag","AnnualQuarterFlag","Value","Unit","ReleaseDate","ReleaseTime","ForecastYear","ForecastMonth"'
/** WASDE-677 (November 2026) as published: the three corn lines wasde.test.ts quotes. */
const NOV = [
  HEADER,
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Ending Stocks","","Corn","United States","2026/27","Proj.","Annual","1758.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Use, Total","","Corn","United States","2026/27","Proj.","Annual","16255.00","Million Bushels","2026-11-10","12:00:00.0000000","2026","11"',
  '"677","November 2026","U.S. Feed Grain and Corn Supply and Use","Avg. Farm Price","","Corn","United States","2026/27","Proj.","Annual","4.60","$/bu","2026-11-10","12:00:00.0000000","2026","11"',
].join('\r\n')

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  mountRoutes(app)
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  useTestDb()
  __resetAdminForTests()
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
  delete process.env.MODULES
  network = async (url) => {
    throw new Error(`router.test: no network (${url})`)
  }
  vi.stubGlobal('fetch', guardedFetch)
  vi.stubEnv('OFFLINE', '0')
  vi.stubEnv('FRED_API_KEY', '')
  vi.stubEnv('USDA_NASS_API_KEY', '')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  __setClockForTests(null)
})

describe('mounting and gates', () => {
  it('403 module_disabled beats 401 on the calendar writes and blocks the reads while the module is off', async () => {
    setEnabledModules(['fund'])
    for (const method of ['PUT', 'DELETE']) {
      const r = await call<ErrorBody>(method, `${D}/calendar?source=usda`, { rows: [] })
      expect(r.status, method).toBe(403)
      expect(r.body).toMatchObject({ status: 'module_disabled', module: 'procurement' })
    }
    expect((await call('GET', `${D}/status`)).status).toBe(403)
    expect((await call('POST', `${D}/refresh`, {})).status).toBe(403)
    setEnabledModules(['fund', 'procurement'])
    expect((await call('GET', `${D}/status`)).status).toBe(200)
  })

  it('PUT and DELETE /calendar answer 401 admin_required without the PIN; with it the verified rows go in first and the placeholders come out', async () => {
    const row = { source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z', label: 'WASDE-679', tentative: false, note: 'USDA schedule' }
    const put = await call<ErrorBody>('PUT', `${D}/calendar`, { rows: [row] })
    expect(put.status).toBe(401)
    expect(put.body.error).toBe('admin_required')
    const del = await call<ErrorBody>('DELETE', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01&to=2027-12-31`)
    expect(del.status).toBe(401)
    expect(del.body.error).toBe('admin_required')

    const token = await admin()
    // A body the schema refuses (a bare date has no hour) is a 400 with the issues.
    const bad = await call<ErrorBody>('PUT', `${D}/calendar`, { rows: [{ ...row, releaseAt: '2027-01-12' }] }, token)
    expect(bad.status).toBe(400)
    expect(bad.body.error).toBe('invalid')
    expect(bad.body.issues?.[0].path).toBe('rows.0.releaseAt')

    // Every applied write is audited in its transaction: entity release_calendar, one row per publisher / report, actor admin.
    const audit = () => listAudit({ entity: 'release_calendar' })
    expect(audit()).toEqual([])

    // The recipe: verified rows first (this one replaces the tentative January placeholder in place) …
    const written = await call<CalendarWriteResult>('PUT', `${D}/calendar`, { rows: [row] }, token)
    expect(written.status).toBe(200)
    expect(written.body).toEqual({ written: 1, rows: [{ ...row }] })
    expect(audit()).toHaveLength(1)
    expect(audit()[0]).toMatchObject({ entity: 'release_calendar', entityId: 'usda:WASDE', action: 'update', actorPersona: 'admin', after: { rows: [row] } })
    expect((audit()[0].before as { rows: CalendarRow[] }).rows).toEqual([expect.objectContaining({ source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z', tentative: true })])
    // … then the remaining placeholders of the year (tentativeOnly defaults to true, so the verified row stays).
    const deleted = await call<CalendarDeleteResult>('DELETE', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01&to=2027-12-31`, undefined, token)
    expect(deleted.status).toBe(200)
    expect(deleted.body).toEqual({ deleted: 11, source: 'usda', report: 'WASDE', from: '2027-01-01T00:00:00Z', to: '2027-12-31T23:59:59Z', tentativeOnly: true })
    expect(audit()).toHaveLength(2)
    const removal = audit()[0] // newest first
    expect(removal).toMatchObject({ entityId: 'usda:WASDE', action: 'update', actorPersona: 'admin', after: null, context: { deleted: 11, from: '2027-01-01T00:00:00Z', to: '2027-12-31T23:59:59Z', tentativeOnly: true } })
    const removed = (removal.before as { rows: CalendarRow[] }).rows
    expect(removed).toHaveLength(11)
    expect(removed.every((r) => r.tentative && r.source === 'usda' && r.report === 'WASDE' && r.releaseAt.startsWith('2027-'))).toBe(true)
    const year = await call<DataCalendarResponse>('GET', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01`)
    expect(year.body.rows).toEqual([row])
    // A delete that removes nothing changes nothing and writes no audit row.
    expect((await call<CalendarDeleteResult>('DELETE', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01&to=2027-12-31`, undefined, token)).body.deleted).toBe(0)
    // A bound the repository refuses is the local 400 (ProcDataError); a delete without a source is the schema's.
    const nonsense = await call<ErrorBody>('DELETE', `${D}/calendar?source=usda&tentativeOnly=maybe`, undefined, token)
    expect(nonsense.status).toBe(400)
    expect((await call<ErrorBody>('DELETE', `${D}/calendar`, undefined, token)).status).toBe(400)
    expect(audit()).toHaveLength(2)
  })

  it('a DELETE that is the first calendar call of a connection stays deleted: its rows are read outside the transaction, so the seed flag is set before it', async () => {
    const token = await admin()
    const deleted = await call<CalendarDeleteResult>('DELETE', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01&to=2027-12-31`, undefined, token)
    expect(deleted.body.deleted).toBe(12)
    // A first seed run inside the delete's transaction would leave the flag unset, and this read would seed the twelve placeholders again.
    expect((await call<DataCalendarResponse>('GET', `${D}/calendar?source=usda&report=WASDE&from=2027-01-01`)).body.rows).toEqual([])
    expect(listAudit({ entity: 'release_calendar' }).map((a) => [a.entityId, (a.before as { rows: CalendarRow[] }).rows.length])).toEqual([['usda:WASDE', 12]])
  })
})

describe('reads on a fresh database: one shape, an explicit empty state, a 404 only for an unknown id', () => {
  it('series: the catalog and the referenced ids, each empty, with the command that fills them', async () => {
    const list = await call<DataSeriesListResponse>('GET', `${D}/series`)
    expect(list.status).toBe(200)
    expect(list.body.series.map((s) => s.id)).toEqual([...PROC_SERIES.map((s) => s.id), ...PROC_REFERENCED_SERIES])
    expect(list.body.series.every((s) => s.status.rows === 0)).toBe(true)
    expect(list.body.series.filter((s) => s.referenced).map((s) => s.spec)).toEqual(PROC_REFERENCED_SERIES.map(() => null))
    expect(list.body.empty).toEqual({ message: 'No procurement series is stored yet', action: 'npm run proc:data (Data Center → Jobs → procurement.data.refresh)' })

    const one = await call<DataSeriesResponse>('GET', `${D}/series/PMAIZMTUSDM`)
    expect(one.body).toMatchObject({ id: 'PMAIZMTUSDM', referenced: false, meta: { id: 'PMAIZMTUSDM', source: 'fred', unit: 'USD/t' }, from: null, points: [] })
    expect(one.body.empty).toEqual({ message: 'No PMAIZMTUSDM point is stored yet', action: 'npm run proc:data -- source=fred (Data Center → Jobs → procurement.data.refresh)' })
    const referenced = await call<DataSeriesResponse>('GET', `${D}/series/PBARLUSDM`)
    expect(referenced.body).toMatchObject({ id: 'PBARLUSDM', referenced: true, meta: null, empty: { action: MACRO_REFRESH_ACTION } })

    const unknown = await call<ErrorBody>('GET', `${D}/series/NOPE`)
    expect(unknown.status).toBe(404)
    expect(unknown.body.error).toBe('not_found')
    expect((await call<ErrorBody>('GET', `${D}/series/PMAIZMTUSDM?from=2026-13-01`)).status).toBe(400)
  })

  it('releases: neither a key nor a source is a 400; a source lists its keys; a key reads its rows; the WASDE and PSD views', async () => {
    const neither = await call<ErrorBody>('GET', `${D}/releases`)
    expect(neither.status).toBe(400)
    expect(neither.body).toMatchObject({ error: 'invalid', message: expect.stringMatching(/seriesKey .* or source/) })
    expect((await call<ErrorBody>('GET', `${D}/releases?source=wasde&vintage=676`)).status).toBe(400)
    expect((await call<ErrorBody>('GET', `${D}/releases?seriesKey=FOO:bar`)).status).toBe(400)
    expect((await call<ErrorBody>('GET', `${D}/releases?source=psd&seriesKey=WASDE:Corn:United%20States:Ending%20Stocks`)).status).toBe(400)
    expect((await call<ErrorBody>('GET', `${D}/releases?source=gain`)).status).toBe(400)

    const keys = await call<ReleasesResponse>('GET', `${D}/releases?source=wasde`)
    expect(keys.body).toMatchObject({ seriesKey: null, source: 'wasde', rows: [], seriesKeys: [] })
    expect(keys.body.empty?.action).toMatch(/^npm run proc:data -- source=wasde backfill=yes/)
    const rows = await call<ReleasesResponse>('GET', `${D}/releases?seriesKey=${encodeURIComponent(wasdeSeriesKey('Corn', 'United States', 'Ending Stocks'))}`)
    expect(rows.body).toMatchObject({ source: 'wasde', rows: [], seriesKeys: [], empty: { message: expect.stringContaining('every stored vintage') } })
    const nass = await call<ReleasesResponse>('GET', `${D}/releases?source=nass`)
    expect(nass.body.empty?.action).toMatch(/USDA_NASS_API_KEY/)

    const wasde = await call<WasdeLatestResponse>('GET', `${D}/releases/wasde/latest`)
    expect(wasde.status).toBe(200)
    expect(wasde.body).toMatchObject({ asOf: null, vintage: null, prior: null, tables: [], empty: { message: 'No WASDE vintage is stored yet' } })
    expect(wasde.body.release).toEqual(expect.objectContaining({ inBlackout: expect.any(Boolean) }))

    const psd = await call<PsdBalanceResponse>('GET', `${D}/releases/psd/corn`)
    expect(psd.body).toMatchObject({ commodity: 'corn', code: '0440000', country: 'RP', asOf: null, years: [], revisions: { marketYear: null, attributes: {} } })
    expect(psd.body.empty?.action).toMatch(/source=psd/)
    const sugar = await call<PsdBalanceResponse>('GET', `${D}/releases/psd/sugar?country=US`)
    expect(sugar.body.empty).toEqual({
      message: 'No PSD sugar balance for US is stored: sugar is only in the PSD all-data file, which procurement.data.refresh does not read',
      action: 'No command fills it: the PSD refresh reads only the grains and oilseeds downloads',
    })
    expect((await call<ErrorBody>('GET', `${D}/releases/psd/gold`)).status).toBe(404)
    expect((await call<ErrorBody>('GET', `${D}/releases/psd/corn?country=VN`)).status).toBe(400)
  })

  it('status, documents and an empty calendar window', async () => {
    const status = await call<DataStatusResponse>('GET', `${D}/status`)
    expect(status.status).toBe(200)
    expect(status.body.sources.map((s) => s.id)).toEqual([...DATA_SOURCE_IDS])
    expect(status.body.sources.every((s) => s.lastRun == null && s.stale)).toBe(true)
    expect(status.body.sources.find((s) => s.id === 'nass')?.notice).toBe(NASS_NOTICE)
    expect(status.body.sources.find((s) => s.id === 'gain')?.notice).toBe(GAIN_NOTICE)
    expect(status.body.job?.name).toBe(JOB_DATA_REFRESH)
    expect(status.body.empty).toEqual({ message: 'The procurement data refresh has not run yet', action: 'npm run proc:data (Data Center → Jobs → procurement.data.refresh)' })

    const docs = await call<DocumentsResponse>('GET', `${D}/documents`)
    expect(docs.body).toMatchObject({ source: null, rows: [], empty: { message: 'No GAIN report or SRA bulletin is stored yet' } })
    expect((await call<DocumentsResponse>('GET', `${D}/documents?source=gain`)).body.empty?.action).toMatch(/source=gain/)
    expect((await call<ErrorBody>('GET', `${D}/documents?source=pdf`)).status).toBe(400)
    expect((await call<ErrorBody>('GET', `${D}/documents/gain:RP2026-0030`)).status).toBe(404)

    const none = await call<DataCalendarResponse>('GET', `${D}/calendar?from=2030-01-01&to=2030-01-31`)
    expect(none.body).toMatchObject({ from: '2030-01-01T00:00:00Z', to: '2030-01-31T23:59:59Z', rows: [] })
    expect(none.body.empty).toEqual({
      message: 'No release is scheduled between 2030-01-01T00:00:00Z and 2030-01-31T23:59:59Z',
      action: "No command fills the calendar: it holds the publishers' announced schedules, and an administrator adds verified dates with the admin PIN",
    })
    expect(Object.keys(none.body.states)).toEqual(['wasde', 'cot', 'enso'])
    expect((await call<ErrorBody>('GET', `${D}/calendar?from=yesterday`)).status).toBe(400)
  })
})

describe('reads with data', () => {
  it('a stored series, a from filter past it, and the document with its notice', async () => {
    upsertSeries('PMAIZMTUSDM', [{ date: '2026-09-01', value: 210.5 }, { date: '2026-10-01', value: 205.1 }], 'fred')
    const one = await call<DataSeriesResponse>('GET', `${D}/series/PMAIZMTUSDM`)
    expect(one.body).toMatchObject({ points: [{ date: '2026-09-01', value: 210.5, source: 'fred' }, { date: '2026-10-01', value: 205.1, source: 'fred' }], status: { rows: 2, from: '2026-09-01', to: '2026-10-01' }, empty: null })
    expect(one.body.provenance).toMatchObject({ asOf: '2026-10-01', note: expect.stringContaining('usable 60 days after its stored date') })
    const later = await call<DataSeriesResponse>('GET', `${D}/series/PMAIZMTUSDM?from=2026-11-01`)
    expect(later.body).toMatchObject({ from: '2026-11-01', points: [], empty: { message: 'No PMAIZMTUSDM point on or after 2026-11-01 (2 stored, 2026-09-01 → 2026-10-01)' } })
    expect((await call<DataSeriesListResponse>('GET', `${D}/series`)).body.empty).toBeNull()

    upsertDocument({ source: 'gain', docKey: 'gain:RP2026-0030', title: 'Philippines: Grain and Feed Update (GAIN RP2026-0030)', url: 'https://apps.fas.usda.gov/x.pdf', publishedAt: '2026-09-23', sha256: 'b'.repeat(64), pages: 13, text: 'full text', excerpt: 'excerpt' })
    const list = await call<DocumentsResponse>('GET', `${D}/documents?source=gain`)
    expect(list.body.rows.map((r) => r.docKey)).toEqual(['gain:RP2026-0030'])
    expect(list.body.rows[0]).not.toHaveProperty('text')
    expect(list.body.provenance.note).toBe(GAIN_NOTICE)
    const doc = await call<DocumentResponse>('GET', `${D}/documents/gain:RP2026-0030`)
    expect(doc.body).toMatchObject({ document: { docKey: 'gain:RP2026-0030', text: 'full text', pages: 13 }, notice: GAIN_NOTICE, empty: null })
  })

  it('WASDE latest: the newest vintage against the one before it, per table, with the change and the stocks-to-use row; an as-of cut', async () => {
    ingestWasdeCsv(OCT, { expectMonth: '2026-10' })
    ingestWasdeCsv(NOV, { expectMonth: '2026-11' })
    const latest = await call<WasdeLatestResponse>('GET', `${D}/releases/wasde/latest`)
    expect(latest.body).toMatchObject({ asOf: null, vintage: { number: '677', releaseDate: '2026-11-10' }, prior: { number: '676', releaseDate: '2026-10-09' }, empty: null })
    const corn = latest.body.tables.find((t) => t.commodity === 'Corn' && t.region === 'United States')!
    expect(corn.title).toBe('U.S. Feed Grain and Corn Supply and Use')
    expect(corn.columns).toEqual([{ marketYear: '2026/27', effectiveDate: '2026-09-01', flag: 'Proj.' }])
    const row = (attribute: string) => corn.rows.find((r) => r.attribute === attribute)!
    expect(row('Ending Stocks').cells).toEqual([{ value: 1758, prior: 1849, change: -91 }])
    expect(row('Use, Total').cells).toEqual([{ value: 16255, prior: 16305, change: -50 }])
    expect(row('Avg. Farm Price')).toMatchObject({ unit: '$/bu', cells: [{ value: 4.6, prior: 4.7, change: -0.1 }] })
    expect(corn.rows.at(-1)).toMatchObject({ attribute: 'StocksToUse', unit: 'ratio', ratio: true })
    expect(corn.rows.at(-1)!.cells[0].value).toBeCloseTo(1758 / 16255, 6)
    expect(corn.rows.at(-1)!.cells[0].prior).toBeCloseTo(1849 / 16305, 6)
    expect(latest.body.tables.map((t) => `${t.commodity}/${t.region}`)).toEqual(['Corn/United States']) // WASDE-677 here carries the corn table only

    // At the start of 2026-11-10 the November report is not out (17:00Z): WASDE-676 with its three marketing years, no prior stored.
    const cut = await call<WasdeLatestResponse>('GET', `${D}/releases/wasde/latest?asOf=2026-11-10`)
    expect(cut.body).toMatchObject({ asOf: '2026-11-10T00:00:00Z', vintage: { number: '676' }, prior: null, next: { label: 'WASDE-677', releaseAt: '2026-11-10T17:00:00Z' }, release: { inBlackout: true, minutesToNext: 1020 } })
    const oct = cut.body.tables.find((t) => t.commodity === 'Corn' && t.region === 'United States')!
    expect(oct.columns.map((c) => c.marketYear)).toEqual(['2024/25', '2025/26', '2026/27'])
    expect(oct.rows.find((r) => r.attribute === 'Ending Stocks')!.cells).toEqual([
      { value: 1551, prior: null, change: null },
      { value: 2095, prior: null, change: null },
      { value: 1849, prior: null, change: null },
    ])
    expect(cut.body.tables.map((t) => `${t.commodity}/${t.region}`)).toEqual(['Corn/United States', 'Wheat/United States', 'Meal, Soybean/United States', 'Oilseed, Soybean/United States', 'Corn/World'])
    expect((await call<WasdeLatestResponse>('GET', `${D}/releases/wasde/latest?asOf=2026-10-01`)).body).toMatchObject({ vintage: null, empty: { message: 'No WASDE vintage published on or before 2026-10-01T00:00:00Z is stored' } })
    expect((await call<ErrorBody>('GET', `${D}/releases/wasde/latest?asOf=2026-02-30`)).status).toBe(400)
    // An as-of the schema reads but whose offset carries it outside the years the calendar holds is a 400, never a 500.
    for (const asOf of ['9999-12-31T23:59:59-05:00', '0000-01-01T00:00:00%2B01:00']) {
      const outside = await call<ErrorBody>('GET', `${D}/releases/wasde/latest?asOf=${asOf}`)
      expect(outside.status, asOf).toBe(400)
      expect(outside.body, asOf).toMatchObject({ error: 'invalid', message: expect.stringContaining(`the as-of ${decodeURIComponent(asOf)} cannot be placed on the release calendar`) })
    }
  })

  it('PSD: the balance per market year and the revisions of the latest one, cut at the as-of', async () => {
    const cell = (vintage: string, pub: string, value: number, attribute = 'Imports') => ({ source: 'psd' as const, report: 'PSD', seriesKey: `PSD:0440000:RP:${attribute}`, effectiveDate: '2026-01-01', pubTimestamp: pub, vintage, value, unit: '(1000 MT)', meta: { marketYear: 2026 } })
    upsertReleases([cell('2026-09', '2026-09-11T17:00:00Z', 3000), cell('2026-10', '2026-10-09T17:00:00Z', 3100), cell('2026-10', '2026-10-09T17:00:00Z', 8000, 'Production'), cell('2026-10', '2026-10-09T17:00:00Z', 500, 'Exports')])
    const all = await call<PsdBalanceResponse>('GET', `${D}/releases/psd/corn`)
    expect(all.body.years).toEqual([{ marketYear: 2026, marketYearLabel: '2026/27', attributes: { Exports: { value: 500, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z' }, Imports: { value: 3100, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z' }, Production: { value: 8000, unit: '(1000 MT)', vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z' } } }])
    expect(all.body.revisions).toEqual({
      marketYear: 2026,
      attributes: {
        Production: [{ vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z', value: 8000 }],
        Imports: [
          { vintage: '2026-09', pubTimestamp: '2026-09-11T17:00:00Z', value: 3000 },
          { vintage: '2026-10', pubTimestamp: '2026-10-09T17:00:00Z', value: 3100 },
        ],
      },
    })
    expect(all.body.empty).toBeNull()
    const cut = await call<PsdBalanceResponse>('GET', `${D}/releases/psd/corn?asOf=2026-10-01`)
    expect(cut.body.years[0].attributes).toEqual({ Imports: { value: 3000, unit: '(1000 MT)', vintage: '2026-09', pubTimestamp: '2026-09-11T17:00:00Z' } })
    expect(cut.body.revisions.attributes).toEqual({ Imports: [{ vintage: '2026-09', pubTimestamp: '2026-09-11T17:00:00Z', value: 3000 }] })
    expect((await call<PsdBalanceResponse>('GET', `${D}/releases/psd/corn?country=US`)).body.years).toEqual([])
  })

  it('the calendar: the default window around now with the tracked states, and the domain GET /calendar of the same window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'))
    const view = await call<DataCalendarResponse>('GET', `${D}/calendar`)
    expect(view.body).toMatchObject({ now: '2026-11-09T12:00:00Z', from: '2026-11-02T12:00:00Z', to: '2027-01-08T12:00:00Z', empty: null })
    expect(view.body.rows.map((r) => r.releaseAt)).toEqual([...view.body.rows.map((r) => r.releaseAt)].sort())
    expect(view.body.rows[0]).toMatchObject({ source: 'worldbank', report: 'Pink Sheet', releaseAt: '2026-11-04T00:00:00Z', tentative: true })
    expect(view.body.states.wasde).toMatchObject({ last: null, next: { label: 'WASDE-677' }, minutesToNext: 1740, inBlackout: false })
    expect(view.body.next).toMatchObject({ releaseAt: '2026-11-10T17:00:00Z' })
    const domain = await call<{ rows: unknown[]; next: unknown; provenance: { source: string; note?: string } }>('GET', '/api/procurement/calendar')
    expect(domain.body.rows).toEqual(view.body.rows)
    expect(domain.body.next).toEqual(view.body.next)
    expect(domain.body.provenance).toMatchObject({ source: 'proc_release_calendar', note: expect.stringContaining('2026-11-02T12:00:00Z to 2027-01-08T12:00:00Z') })
  })
})

describe('POST /refresh', () => {
  it('validates the body (400), starts the job (202 naming it) and answers 409 while it runs', async () => {
    const bad = await call<ErrorBody>('POST', `${D}/refresh`, { only: ['nope'] })
    expect(bad.status).toBe(400)
    expect(bad.body.issues?.[0].path).toBe('only.0')
    expect((await call<ErrorBody>('POST', `${D}/refresh`, { sources: ['fred'] })).status).toBe(400)
    const future = await call<ErrorBody>('POST', `${D}/refresh`, { since: '2099-01-01' })
    expect(future.status).toBe(400)
    expect(future.body.issues).toEqual([{ path: 'since', message: expect.stringMatching(/^since must not be after today \(\d{4}-\d{2}-\d{2} UTC\)$/) }])
    expect(jobStatus(JOB_DATA_REFRESH)?.state ?? 'idle').not.toBe('running')

    // Hold the run on its first request (NOAA: an unthrottled host) so the second POST meets it running.
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const reached: string[] = []
    network = async (url) => {
      reached.push(url)
      await held
      throw new Error('router.test: network released')
    }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs the failed run
    try {
      const first = await call<RefreshAccepted>('POST', `${D}/refresh`, { only: ['noaa'] })
      expect(first.status).toBe(202)
      expect(first.body).toMatchObject({ job: 'procurement.data.refresh', state: 'running', startedAt: expect.any(String) })
      await vi.waitFor(() => expect(reached).toHaveLength(1))
      const second = await call<ErrorBody>('POST', `${D}/refresh`, { only: ['noaa'] })
      expect(second.status).toBe(409)
      expect(second.body.error).toBe('busy')
      release()
      await settled()
      // Both files refused: the one selected source failed, so the run failed with the summary.
      expect(jobStatus(JOB_DATA_REFRESH)).toMatchObject({ state: 'failed', message: expect.stringMatching(/^procurement data: 0 ok, 0 partial, 1 failed, 0 skipped — noaa: failed — noaa: every series failed/) })
      const status = await call<DataStatusResponse>('GET', `${D}/status`)
      expect(status.body.sources.find((s) => s.id === 'noaa')?.lastRun).toMatchObject({ state: 'failed' })
      expect(status.body.job).toMatchObject({ name: JOB_DATA_REFRESH, state: 'failed' })
      expect(status.body.empty).toBeNull()
    } finally {
      quiet.mockRestore()
    }
  })
})
