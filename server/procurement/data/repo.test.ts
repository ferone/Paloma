import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertMacro } from '../../db/shared-repo.js'
import { PROC_REFERENCED_SERIES, PROC_SERIES } from '../../../shared/procurement/series.js'
import { availableAtSchema, calendarPutSchema, instantSchema, releaseInstant, releasesQuerySchema, type CalendarRow, type ReleaseRow } from '../../../shared/procurement/releases.js'
import { ensureProcurement } from '../repo.js'
import {
  ProcDataError,
  RELEASE_CALENDAR_ROWS,
  countReleases,
  deleteCalendarRows,
  ensureCalendar,
  getDocument,
  latestSeriesDate,
  latestVintage,
  listCalendar,
  listDocuments,
  readReleases,
  readSeries,
  releaseSeriesKeys,
  releaseVintages,
  seriesStatus,
  upsertCalendarRows,
  upsertDocument,
  upsertReleases,
  upsertSeries,
} from './repo.js'

const KEY = 'WASDE:Corn:United States:Ending Stocks'

/** A WASDE row the way wasde.ts will stamp it: the marketing-year start as effective_date, ReleaseDate + 17:00Z, the WASDE number as vintage. */
const wasde = (vintage: string, pubTimestamp: string, value: number, effectiveDate = '2026-10-01', seriesKey = KEY): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey,
  effectiveDate,
  pubTimestamp,
  vintage,
  value,
  unit: 'Million Bushels',
  meta: { marketYear: '2026/27', projEstFlag: 'Proj.' },
})

const rawCount = (table: string): number => (currentDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
let currentDb: () => ReturnType<typeof useTestDb>

beforeEach(() => {
  const db = useTestDb()
  currentDb = () => db
})

describe('migration 085', () => {
  it('applies 085_procurement_data.sql, creates the three tables and the leakage index, keeps foreign keys clean', () => {
    const db = currentDb()
    const applied = (db.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name)
    expect(applied).toContain('085_procurement_data.sql')
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('proc_releases', 'proc_release_calendar', 'proc_documents') ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(tables).toEqual(['proc_documents', 'proc_release_calendar', 'proc_releases'])
    const indexes = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'proc_releases' AND name LIKE 'idx_%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(indexes).toEqual(['idx_proc_releases_series_pub', 'idx_proc_releases_source_pub'])
    expect(db.pragma('foreign_key_check')).toEqual([])
    // Tag-free: these are data tables, never demo rows.
    for (const t of tables) expect((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)).not.toContain('tag')
  })

  it('pins the stamp shape, the vocabulary and the vintage-inclusive key at the database level', () => {
    const db = currentDb()
    const ins = (vintage: string, pub: string, source = 'wasde') =>
      db.prepare(`INSERT INTO proc_releases (source, report, series_key, effective_date, pub_timestamp, vintage, value) VALUES (?, 'WASDE', ?, '2026-10-01', ?, ?, 1)`).run(source, KEY, pub, vintage)
    expect(() => ins('676', '2026-10-09T17:00:00.000Z')).toThrow(/CHECK/)
    expect(() => ins('676', '2026-10-09')).toThrow(/CHECK/)
    expect(() => ins('676', '2026-10-09T17:00:00+00:00')).toThrow(/CHECK/)
    expect(() => ins('676', '2026-10-09T17:00:00Z', 'cftc')).toThrow(/CHECK/)
    expect(() => ins('', '2026-10-09T17:00:00Z')).toThrow(/CHECK/)
    ins('676', '2026-10-09T17:00:00Z')
    expect(() => ins('676', '2026-10-09T17:00:00Z')).toThrow(/UNIQUE/)
    ins('677', '2026-11-10T17:00:00Z')
    expect(rawCount('proc_releases')).toBe(2)
    expect(() => db.prepare(`INSERT INTO proc_release_calendar (source, report, release_at, label, tentative) VALUES ('usda', 'WASDE', '2027-01-12T17:00:00Z', 'x', 2)`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_release_calendar (source, report, release_at, label) VALUES ('usda', 'WASDE', '2027-01-12', 'x')`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_documents (source, doc_key, title, url, sha256, text, excerpt, fetched_at) VALUES ('gain', 'k', 't', 'u', 'abc', '', '', '2026-11-11T00:00:00Z')`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_documents (source, doc_key, title, url, sha256, text, excerpt, fetched_at) VALUES ('usda', 'k', 't', 'u', '${'a'.repeat(64)}', '', '', '2026-11-11T00:00:00Z')`).run()).toThrow(/CHECK/)
  })
})

describe('releases', () => {
  it('stores two vintages of one effective date side by side and updates a re-run of the same vintage in place', () => {
    expect(upsertReleases([wasde('676', '2026-10-09T17:00:00Z', 1849), wasde('677', '2026-11-10T17:00:00Z', 1850)])).toBe(2)
    expect(countReleases('wasde')).toBe(2)
    upsertReleases([wasde('677', '2026-11-10T17:00:00Z', 1851)])
    expect(countReleases('wasde')).toBe(2)
    const all = readReleases(KEY)
    expect(all.map((r) => [r.vintage, r.value])).toEqual([
      ['676', 1849],
      ['677', 1851],
    ])
    expect(all[0].meta).toEqual({ marketYear: '2026/27', projEstFlag: 'Proj.' })
    expect(all[0].unit).toBe('Million Bushels')
    expect(upsertReleases([])).toBe(0)
  })

  it('validates every row before writing anything: a bad row in a batch means no row is written', () => {
    const good = wasde('676', '2026-10-09T17:00:00Z', 1849)
    const cases: [ReleaseRow, RegExp][] = [
      [{ ...good, source: 'cftc' as ReleaseRow['source'] }, /unknown release source "cftc"/],
      [{ ...good, pubTimestamp: '2026-10-09' }, /never a bare date/],
      [{ ...good, pubTimestamp: '2026-10-09T17:00:00' }, /never a bare date/],
      [{ ...good, pubTimestamp: '2026-13-09T17:00:00Z' }, /pub_timestamp must be an ISO instant with a zone/],
      // Date.parse would roll Feb 30th into March 2nd: a day that does not exist is refused, never invented.
      [{ ...good, pubTimestamp: '2026-02-30T17:00:00Z' }, /pub_timestamp must be an ISO instant with a zone on a day that exists/],
      [{ ...good, pubTimestamp: '2026-04-31T17:00:00Z' }, /pub_timestamp/],
      [{ ...good, effectiveDate: '2026-10' }, /effectiveDate: expected a calendar date/],
      [{ ...good, effectiveDate: '2026-02-30' }, /effectiveDate: expected a calendar date/],
      [{ ...good, value: Number.NaN }, /value: expected a finite number/],
      [{ ...good, value: '1849' as unknown as number }, /value: expected a finite number/],
      [{ ...good, vintage: '' }, /vintage: expected a non-empty string/],
      [{ ...good, seriesKey: ' ' }, /seriesKey: expected a non-empty string/],
      // The prefix is the namespace (readReleases filters by series_key alone): a key outside its source's prefix is refused.
      [{ ...good, seriesKey: 'PSD:0440000:US:Ending Stocks' }, /seriesKey must start with "WASDE:" for source "wasde"/],
      [{ ...good, source: 'nass', seriesKey: 'WASDE:Corn:United States:Ending Stocks' }, /seriesKey must start with "NASS:" for source "nass"/],
      [{ ...good, meta: [1] as unknown as Record<string, unknown> }, /meta must be an object/],
    ]
    for (const [bad, re] of cases) {
      expect(() => upsertReleases([good, bad])).toThrow(ProcDataError)
      expect(() => upsertReleases([good, bad])).toThrow(re)
      expect(() => upsertReleases([good, bad])).toThrow(/row 1/)
    }
    expect(countReleases('wasde')).toBe(0)
  })

  it('normalises offsets and fractional seconds into the one stored shape (fractions round up, never down)', () => {
    upsertReleases([wasde('677', '2026-11-11T01:00:00+08:00', 1850), wasde('676', '2026-10-09T17:00:00.250Z', 1849), wasde('675', '2026-09-11T16:00Z', 1800)])
    expect(readReleases(KEY).map((r) => [r.vintage, r.pubTimestamp])).toEqual([
      ['675', '2026-09-11T16:00:00Z'],
      ['676', '2026-10-09T17:00:01Z'],
      ['677', '2026-11-10T17:00:00Z'],
    ])
  })

  it('leakage contract: a later vintage is invisible at an earlier availableAt and visible from its pub_timestamp on', () => {
    upsertReleases([wasde('676', '2026-10-09T17:00:00Z', 1849), wasde('677', '2026-11-10T17:00:00Z', 1850)])
    const at = (availableAt: string) => readReleases(KEY, { availableAt }).map((r) => r.vintage)
    expect(at('2026-10-09T16:59:59Z')).toEqual([])
    expect(at('2026-10-09T17:00:00Z')).toEqual(['676'])
    // A fractional cut rounds DOWN: half a second before the release nothing is visible yet; half a second after it is.
    expect(at('2026-10-09T16:59:59.500Z')).toEqual([])
    expect(at('2026-10-09T17:00:00.500Z')).toEqual(['676'])
    expect(at('2026-11-10T16:59:59Z')).toEqual(['676'])
    expect(at('2026-11-10T17:00:00Z')).toEqual(['677'])
    expect(at('2026-11-11T01:00:00+08:00')).toEqual(['677'])
    // A bare date is the START of that UTC day: the 17:00Z release of the 10th is not yet visible on '2026-11-10'.
    expect(at('2026-11-10')).toEqual(['676'])
    expect(at('2026-11-11')).toEqual(['677'])
    // Each cut returns one row per effective_date, the latest vintage, never both.
    expect(readReleases(KEY, { availableAt: '2027-01-01' })).toHaveLength(1)
    expect(readReleases(KEY, { availableAt: '2027-01-01' })[0].value).toBe(1850)
    expect(() => readReleases(KEY, { availableAt: '2026-11-10T17:00' })).toThrow(/availableAt/)
    expect(() => readReleases(KEY, { availableAt: '2026-02-30T00:00:00Z' })).toThrow(/availableAt.*does not exist/)
  })

  it('returns every vintage without a cut, one vintage with `vintage`, and honours the effective-date range', () => {
    upsertReleases([
      wasde('676', '2026-10-09T17:00:00Z', 1849, '2026-10-01'),
      wasde('677', '2026-11-10T17:00:00Z', 1850, '2026-10-01'),
      wasde('677', '2026-11-10T17:00:00Z', 1700, '2026-11-01'),
      wasde('677', '2026-11-10T17:00:00Z', 99, '2026-11-01', 'WASDE:Wheat:United States:Ending Stocks'),
    ])
    expect(readReleases(KEY).map((r) => [r.effectiveDate, r.vintage])).toEqual([
      ['2026-10-01', '676'],
      ['2026-10-01', '677'],
      ['2026-11-01', '677'],
    ])
    expect(readReleases(KEY, { vintage: '676' }).map((r) => r.value)).toEqual([1849])
    expect(readReleases(KEY, { vintage: '677' }).map((r) => r.value)).toEqual([1850, 1700])
    expect(readReleases(KEY, { from: '2026-11-01' }).map((r) => r.value)).toEqual([1700])
    expect(readReleases(KEY, { to: '2026-10-31' }).map((r) => r.value)).toEqual([1849, 1850])
    expect(readReleases(KEY, { availableAt: '2026-12-01', from: '2026-10-01', to: '2026-11-01' }).map((r) => r.value)).toEqual([1850, 1700])
    expect(readReleases('WASDE:Nothing')).toEqual([])
    expect(() => readReleases(KEY, { from: '2026-11' })).toThrow(/from: expected a calendar date/)
  })

  it('latestVintage answers by source, by report and as of a cut', () => {
    expect(latestVintage('wasde')).toBeNull()
    upsertReleases([
      wasde('676', '2026-10-09T17:00:00Z', 1849),
      wasde('677', '2026-11-10T17:00:00Z', 1850),
      { ...wasde('2026-10', '2026-10-13T00:00:00Z', 2765), source: 'psd', report: 'PSD grains', seriesKey: 'PSD:0440000:RP:Imports', effectiveDate: '2025-01-01' },
      { ...wasde('2026-10', '2026-10-13T00:00:00Z', 1, '2025-01-01', 'PSD:2222000:RP:Imports'), source: 'psd', report: 'PSD oilseeds' },
    ])
    expect(latestVintage('wasde')).toEqual({ vintage: '677', pubTimestamp: '2026-11-10T17:00:00Z' })
    expect(latestVintage('wasde', 'WASDE', '2026-11-10T16:59:59Z')).toEqual({ vintage: '676', pubTimestamp: '2026-10-09T17:00:00Z' })
    expect(latestVintage('wasde', 'WASDE', '2026-11-10T16:59:59.999Z')).toEqual({ vintage: '676', pubTimestamp: '2026-10-09T17:00:00Z' })
    expect(latestVintage('wasde', undefined, '2026-10-09T16:59:59.500Z')).toBeNull()
    expect(latestVintage('wasde', 'WASDE', '2026-10-09')).toBeNull()
    expect(latestVintage('wasde', 'Crop Production')).toBeNull()
    expect(latestVintage('psd', 'PSD oilseeds')).toEqual({ vintage: '2026-10', pubTimestamp: '2026-10-13T00:00:00Z' })
    expect(latestVintage('nass')).toBeNull()
  })

  it('lists the stored series keys, counts rows and summarises vintages per source and report', () => {
    upsertReleases([
      wasde('676', '2026-10-09T17:00:00Z', 1849),
      wasde('677', '2026-11-10T17:00:00Z', 1850),
      wasde('677', '2026-11-10T17:00:00Z', 99, '2026-10-01', 'WASDE:Wheat:United States:Ending Stocks'),
      { ...wasde('2026-10', '2026-10-13T00:00:00Z', 2765, '2025-01-01', 'PSD:0440000:RP:Imports'), source: 'psd', report: 'PSD grains' },
    ])
    expect(releaseSeriesKeys('wasde')).toEqual([KEY, 'WASDE:Wheat:United States:Ending Stocks'])
    expect(releaseSeriesKeys('nass')).toEqual([])
    expect(countReleases('wasde')).toBe(3)
    expect(countReleases('wasde', 'Crop Production')).toBe(0)
    expect(countReleases('psd')).toBe(1)
    expect(releaseVintages('wasde')).toEqual([
      { vintage: '676', pubTimestamp: '2026-10-09T17:00:00Z', rows: 1 },
      { vintage: '677', pubTimestamp: '2026-11-10T17:00:00Z', rows: 2 },
    ])
    expect(releaseVintages('psd', 'PSD oilseeds')).toEqual([])
  })
})

describe('release calendar', () => {
  const VERIFIED: [string, string, string][] = [
    ['usda', 'WASDE', '2026-11-10T17:00:00Z'],
    ['usda', 'WASDE', '2026-12-10T17:00:00Z'],
    ['usda', 'Crop Production', '2026-11-10T17:00:00Z'],
    ['usda', 'Crop Production', '2026-12-10T17:00:00Z'],
    ['cftc', 'COT', '2026-11-16T20:30:00Z'],
    ['cftc', 'COT', '2026-11-20T20:30:00Z'],
    ['cftc', 'COT', '2026-12-04T20:30:00Z'],
    ['cftc', 'COT', '2026-12-11T20:30:00Z'],
    ['cftc', 'COT', '2026-12-18T20:30:00Z'],
    ['noaa', 'ENSO diagnostic discussion', '2026-11-12T15:00:00Z'],
    ['noaa', 'ENSO diagnostic discussion', '2026-12-10T15:00:00Z'],
  ]
  const weekday = (iso: string): number => new Date(iso).getUTCDay()

  it('is present on a fresh database (listCalendar ensures once), seeds idempotently and keeps an edit across boots', () => {
    expect(rawCount('proc_release_calendar')).toBe(0)
    const rows = listCalendar()
    expect(rows).toHaveLength(RELEASE_CALENDAR_ROWS.length)
    expect(rows).toHaveLength(29)
    expect(ensureCalendar()).toBe(0)
    expect(rawCount('proc_release_calendar')).toBe(29)
    const key = { source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z' }
    expect(upsertCalendarRows([{ ...key, label: 'WASDE-679', tentative: false, note: 'confirmed by the 2027 calendar' }])).toBe(1)
    expect(ensureCalendar()).toBe(0)
    const edited = listCalendar({ source: 'usda', report: 'WASDE', from: '2027-01-01', to: '2027-01-31' })
    expect(edited).toEqual([{ ...key, label: 'WASDE-679', tentative: false, note: 'confirmed by the 2027 calendar' }])
    expect(rawCount('proc_release_calendar')).toBe(29)
  })

  it('is seeded by ensureProcurement() too, tag-free, so every entry point sees the same rows', () => {
    expect(rawCount('proc_release_calendar')).toBe(0)
    ensureProcurement()
    expect(rawCount('proc_release_calendar')).toBe(29)
  })

  it('carries exactly the verified anchors as non-tentative rows: WASDE-677 at 2026-11-10T17:00:00Z, the COT Veterans Day shift, the CPC second Thursdays', () => {
    const verified = listCalendar().filter((r) => !r.tentative)
    const key = (r: readonly string[]) => r.join('|')
    expect(verified.map((r) => key([r.source, r.report, r.releaseAt])).sort()).toEqual(VERIFIED.map(key).sort())
    const wasde677 = verified.find((r) => r.report === 'WASDE' && r.releaseAt === '2026-11-10T17:00:00Z')!
    expect(wasde677.label).toBe('WASDE-677')
    expect(wasde677.releaseAt.endsWith('T17:00:00Z')).toBe(true)
    const cotShift = verified.find((r) => r.report === 'COT' && r.releaseAt === '2026-11-16T20:30:00Z')!
    expect(weekday(cotShift.releaseAt)).toBe(1)
    expect(cotShift.note).toMatch(/Veterans Day/)
    for (const r of verified.filter((x) => x.report === 'COT' && x.releaseAt !== '2026-11-16T20:30:00Z')) expect(weekday(r.releaseAt)).toBe(5)
    for (const r of verified.filter((x) => x.report === 'ENSO diagnostic discussion')) {
      expect(weekday(r.releaseAt)).toBe(4)
      expect(Number(r.releaseAt.slice(8, 10))).toBeGreaterThanOrEqual(8)
      expect(Number(r.releaseAt.slice(8, 10))).toBeLessThanOrEqual(14)
    }
  })

  it('flags every pattern-derived row tentative: the twelve 2027 WASDE placeholders (a weekday in the 9th–12th window at 17:00Z), the COT holiday weeks, the Pink Sheet and FFPI rows', () => {
    const tentative = listCalendar().filter((r) => r.tentative)
    expect(tentative).toHaveLength(18)
    const wasde2027 = tentative.filter((r) => r.report === 'WASDE')
    expect(wasde2027.map((r) => r.releaseAt.slice(0, 7))).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12'])
    for (const r of wasde2027) {
      const day = Number(r.releaseAt.slice(8, 10))
      expect(day).toBeGreaterThanOrEqual(9)
      expect(day).toBeLessThanOrEqual(12)
      expect([1, 2, 3, 4, 5]).toContain(weekday(r.releaseAt))
      expect(r.releaseAt.endsWith('T17:00:00Z')).toBe(true)
      expect(r.note).toMatch(/2027 calendar in December/)
    }
    expect(tentative.filter((r) => r.report === 'COT').map((r) => r.releaseAt)).toEqual(['2026-11-30T20:30:00Z', '2026-12-28T20:30:00Z'])
    for (const r of tentative.filter((x) => x.report === 'COT')) expect(weekday(r.releaseAt)).toBe(1)
    expect(tentative.filter((r) => r.source === 'worldbank').map((r) => r.releaseAt)).toEqual(['2026-11-04T00:00:00Z', '2026-12-03T00:00:00Z'])
    expect(tentative.filter((r) => r.source === 'fao').map((r) => r.releaseAt)).toEqual(['2026-11-06T00:00:00Z', '2026-12-04T00:00:00Z'])
    for (const r of tentative.filter((x) => x.source === 'fao')) expect(weekday(r.releaseAt)).toBe(5)
    for (const r of tentative.filter((x) => x.source === 'fao' || x.source === 'worldbank')) expect(r.note).toMatch(/Time of day unverified/)
  })

  it('filters by range (a bare `to` date is inclusive of its whole day, a bare `from` starts the day), publisher and report, ascending', () => {
    const nov = listCalendar({ from: '2026-11-01', to: '2026-11-30' })
    expect(nov.map((r) => r.releaseAt)).toEqual(['2026-11-04T00:00:00Z', '2026-11-06T00:00:00Z', '2026-11-10T17:00:00Z', '2026-11-10T17:00:00Z', '2026-11-12T15:00:00Z', '2026-11-16T20:30:00Z', '2026-11-20T20:30:00Z', '2026-11-30T20:30:00Z'])
    expect(listCalendar({ from: '2026-11-10', to: '2026-11-10' }).map((r) => r.report)).toEqual(['Crop Production', 'WASDE'])
    expect(listCalendar({ from: '2026-11-10T17:00:01Z', to: '2026-11-10' })).toEqual([])
    // A fractional `to` rounds DOWN (an inclusive upper bound never reaches past the true instant); a fractional `from` rounds UP.
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2026-11-10', to: '2026-11-10T16:59:59.500Z' })).toEqual([])
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2026-11-10', to: '2026-11-10T17:00:00.500Z' }).map((r) => r.label)).toEqual(['WASDE-677'])
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2026-11-10T17:00:00.500Z', to: '2026-11-10' })).toEqual([])
    expect(listCalendar({ source: 'cftc' })).toHaveLength(7)
    expect(listCalendar({ source: 'usda', report: 'Crop Production' }).map((r) => r.releaseAt)).toEqual(['2026-11-10T17:00:00Z', '2026-12-10T17:00:00Z'])
    expect(listCalendar({ source: 'nobody' })).toEqual([])
    expect(() => listCalendar({ from: 'yesterday' })).toThrow(/listCalendar: from/)
  })

  it('upserts editable rows on (source, report, release_at), refuses a bare date or a zone-less time, and deletes placeholders on request', () => {
    listCalendar()
    const row: CalendarRow = { source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00+00:00', label: 'WASDE-679', tentative: false, note: null }
    expect(upsertCalendarRows([row])).toBe(1)
    expect(rawCount('proc_release_calendar')).toBe(29)
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2027-01-01', to: '2027-01-31' })[0]).toEqual({ ...row, releaseAt: '2027-01-12T17:00:00Z' })
    expect(() => upsertCalendarRows([{ ...row, releaseAt: '2027-02-12' }])).toThrow(/releaseAt must be an ISO instant with a zone/)
    expect(() => upsertCalendarRows([{ ...row, releaseAt: '2027-02-12T17:00:00' }])).toThrow(/releaseAt must be an ISO instant with a zone/)
    expect(() => upsertCalendarRows([{ ...row, releaseAt: '2027-02-30T17:00:00Z' }])).toThrow(/releaseAt must be an ISO instant with a zone/)
    expect(() => upsertCalendarRows([{ ...row, label: '' }])).toThrow(/label: expected a non-empty string/)
    expect(rawCount('proc_release_calendar')).toBe(29)
    // Replacing a verified 2027 schedule: drop the placeholders of that report in the range, keep the verified January row.
    expect(deleteCalendarRows({ source: 'usda', report: 'WASDE', from: '2027-01-01', to: '2027-12-31', tentativeOnly: true })).toBe(11)
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2027-01-01' }).map((r) => r.label)).toEqual(['WASDE-679'])
    expect(deleteCalendarRows({ source: 'fao' })).toBe(2)
    expect(deleteCalendarRows({ source: 'fao' })).toBe(0)
    expect(rawCount('proc_release_calendar')).toBe(16)
  })

  it('keeps a replaced placeholder gone across boots once a verified row of its report sits in its window, and honours a delete issued before any list', () => {
    // A fresh connection: the delete ensures the seed first, so it hits the twelve placeholders, not an empty table the first list would then fill.
    expect(rawCount('proc_release_calendar')).toBe(0)
    expect(deleteCalendarRows({ source: 'usda', report: 'WASDE', tentativeOnly: true })).toBe(12)
    expect(listCalendar({ source: 'usda', report: 'WASDE' }).map((r) => r.label)).toEqual(['WASDE-677', 'WASDE-678'])
    // Residual (documented on ensureCalendar): with no verified row in their windows the placeholders come back on the next boot.
    expect(ensureCalendar()).toBe(12)
    // The recipe: store the verified January date (the 11th, not the placeholder's 12th), then drop the placeholders of the range.
    const jan: CalendarRow = { source: 'usda', report: 'WASDE', releaseAt: '2027-01-11T17:00:00Z', label: 'WASDE-679', tentative: false, note: 'USDA 2027 calendar' }
    expect(upsertCalendarRows([jan])).toBe(1)
    expect(deleteCalendarRows({ source: 'usda', report: 'WASDE', from: '2027-01-01', to: '2027-01-31', tentativeOnly: true })).toBe(1)
    expect(ensureCalendar()).toBe(0)
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2027-01-01', to: '2027-01-31' })).toEqual([jan])
    // A verified row reaches its own month only: February's placeholder (never deleted) is untouched.
    expect(listCalendar({ source: 'usda', report: 'WASDE', from: '2027-02-01', to: '2027-02-28' }).map((r) => [r.releaseAt, r.tentative])).toEqual([['2027-02-12T17:00:00Z', true]])
    // COT: a verified Friday supersedes the holiday Monday of ITS week; the Christmas Monday, with no verified row in its window, is seeded again.
    const fri: CalendarRow = { source: 'cftc', report: 'COT', releaseAt: '2026-11-27T20:30:00Z', label: 'COT (positions as of 24-Nov-2026)', tentative: false, note: 'Confirmed on cftc.gov: released Friday as usual.' }
    expect(upsertCalendarRows([fri])).toBe(1)
    expect(deleteCalendarRows({ source: 'cftc', report: 'COT', tentativeOnly: true })).toBe(2)
    expect(ensureCalendar()).toBe(1)
    expect(listCalendar({ source: 'cftc', from: '2026-11-25', to: '2026-12-31' }).map((r) => [r.releaseAt, r.tentative])).toEqual([
      ['2026-11-27T20:30:00Z', false],
      ['2026-12-04T20:30:00Z', false],
      ['2026-12-11T20:30:00Z', false],
      ['2026-12-18T20:30:00Z', false],
      ['2026-12-28T20:30:00Z', true],
    ])
    // The seed order never suppresses a seed row: a fresh database still holds every row.
    useTestDb()
    expect(listCalendar()).toHaveLength(RELEASE_CALENDAR_ROWS.length)
  })
})

describe('documents', () => {
  const sha = (c: string) => c.repeat(64)
  const doc = { source: 'gain' as const, docKey: 'gain:RP2025-0017', title: 'Grain and Feed Annual', url: 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=x', publishedAt: '2025-04-15', sha256: sha('a'), pages: 32, text: 'Corn imports are forecast at 2.765 million tons.', excerpt: 'Corn imports are forecast…', fetchedAt: '2026-11-11T08:00:00Z' }

  it('inserts, treats the same sha256 as a no-op that keeps fetched_at, and replaces a changed file', () => {
    expect(upsertDocument(doc)).toBe('inserted')
    expect(upsertDocument({ ...doc, fetchedAt: '2026-11-12T08:00:00Z', title: 'ignored: same bytes' })).toBe('unchanged')
    expect(getDocument(doc.docKey)).toEqual(doc)
    expect(upsertDocument({ ...doc, sha256: sha('b'), pages: 33, text: 'revised', excerpt: 'revised', fetchedAt: '2026-11-12T08:00:00Z' })).toBe('updated')
    expect(getDocument(doc.docKey)).toEqual({ ...doc, sha256: sha('b'), pages: 33, text: 'revised', excerpt: 'revised', fetchedAt: '2026-11-12T08:00:00Z' })
    expect(rawCount('proc_documents')).toBe(1)
    expect(getDocument('gain:missing')).toBeNull()
  })

  it('lists summaries without the text, newest published first, optionally per source; stamps fetched_at when the caller gives none', () => {
    upsertDocument(doc)
    upsertDocument({ ...doc, source: 'sra', docKey: 'sra:millsite-2026-45', title: 'Millsite prices, week 45', publishedAt: '2026-11-06T09:00:00+08:00', sha256: sha('c'), pages: null })
    upsertDocument({ ...doc, docKey: 'gain:RP2026-0001', publishedAt: null, sha256: sha('d'), fetchedAt: undefined })
    const all = listDocuments()
    expect(all.map((d) => d.docKey)).toEqual(['sra:millsite-2026-45', 'gain:RP2025-0017', 'gain:RP2026-0001'])
    for (const d of all) expect(d).not.toHaveProperty('text')
    expect(all[0].publishedAt).toBe('2026-11-06T01:00:00Z')
    expect(all[0].pages).toBeNull()
    expect(all[2].fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    expect(listDocuments('sra').map((d) => d.docKey)).toEqual(['sra:millsite-2026-45'])
    expect(listDocuments('gain')).toHaveLength(2)
  })

  it('refuses an unknown source, a malformed sha256, negative pages, a zone-less publishedAt and an empty key', () => {
    expect(() => upsertDocument({ ...doc, source: 'usda' as unknown as 'gain' })).toThrow(/unknown document source "usda"/)
    expect(() => upsertDocument({ ...doc, sha256: 'ABC' })).toThrow(/sha256 must be 64 lower-case hex/)
    expect(() => upsertDocument({ ...doc, sha256: sha('A') })).toThrow(/sha256 must be 64 lower-case hex/)
    expect(() => upsertDocument({ ...doc, pages: -1 })).toThrow(/pages must be null or a non-negative integer/)
    expect(() => upsertDocument({ ...doc, pages: 1.5 })).toThrow(/pages must be null or a non-negative integer/)
    expect(() => upsertDocument({ ...doc, publishedAt: '2025-04-15T10:00:00' })).toThrow(/publishedAt must be null, an ISO date or an ISO instant/)
    expect(() => upsertDocument({ ...doc, publishedAt: '2026-02-30T10:00:00Z' })).toThrow(/publishedAt must be null, an ISO date or an ISO instant/)
    expect(() => upsertDocument({ ...doc, docKey: '' })).toThrow(/docKey: expected a non-empty string/)
    expect(() => upsertDocument({ ...doc, fetchedAt: '2026-11-11' })).toThrow(/fetchedAt/)
    expect(() => upsertDocument({ ...doc, fetchedAt: '2026-04-31T00:00:00Z' })).toThrow(/fetchedAt/)
    expect(rawCount('proc_documents')).toBe(0)
  })
})

describe('series helpers', () => {
  it('writes a catalog series to macro_series under its catalog source and reads it back with the label', () => {
    expect(upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-09-01', value: 74.5 }, { date: '2026-10-01', value: 76 }], 'agtransport')).toBe(2)
    expect(readSeries('FRT_GULF_JAPAN')).toEqual([
      { seriesId: 'FRT_GULF_JAPAN', date: '2026-09-01', value: 74.5, source: 'agtransport' },
      { seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' },
    ])
    expect(readSeries('FRT_GULF_JAPAN', '2026-10-01').map((p) => p.value)).toEqual([76])
    expect(latestSeriesDate('FRT_GULF_JAPAN')).toBe('2026-10-01')
    expect(seriesStatus('FRT_GULF_JAPAN')).toEqual({ id: 'FRT_GULF_JAPAN', rows: 2, from: '2026-09-01', to: '2026-10-01', source: 'agtransport' })
    // A re-run of the same date updates in place (the last point wins).
    expect(upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-10-01', value: 77 }], 'agtransport')).toBe(1)
    expect(readSeries('FRT_GULF_JAPAN').map((p) => p.value)).toEqual([74.5, 77])
    expect(upsertSeries('FRT_GULF_JAPAN', [], 'agtransport')).toBe(0)
    // Every catalog entry is writable with its own source.
    for (const s of PROC_SERIES) expect(upsertSeries(s.id, [{ date: '2026-01-01', value: 1 }], s.source)).toBe(1)
  })

  it('never writes a referenced (macro-owned) series, an unknown id, a foreign source, a non-finite value or a non-date', () => {
    for (const id of PROC_REFERENCED_SERIES) expect(() => upsertSeries(id, [{ date: '2026-01-01', value: 1 }], 'fred')).toThrow(/owned by the macro domain/)
    expect(() => upsertSeries('NOPE', [{ date: '2026-01-01', value: 1 }], 'fred')).toThrow(/not a PROC_SERIES id/)
    expect(() => upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-01-01', value: 1 }], 'fred')).toThrow(/source "fred" is not the catalog source "agtransport"/)
    expect(() => upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-01-01', value: 1 }], 'cf-import' as never)).toThrow(/unknown source "cf-import"/)
    expect(() => upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-01-01', value: 1 }, { date: '2026-02-01', value: Number.POSITIVE_INFINITY }], 'agtransport')).toThrow(/point 1 value: expected a finite number/)
    expect(() => upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-01', value: 1 }], 'agtransport')).toThrow(/point 0 date: expected a calendar date/)
    expect(rawCount('macro_series')).toBe(0)
    expect(() => upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-01-01', value: 1 }], 'fred')).toThrow(ProcDataError)
  })

  it('reads referenced series the macro domain wrote and reports an empty status honestly', () => {
    upsertMacro([{ seriesId: 'PBARLUSDM', date: '2026-09-01', value: 230, source: 'fred' }])
    expect(readSeries('PBARLUSDM').map((p) => p.value)).toEqual([230])
    expect(latestSeriesDate('PBARLUSDM')).toBe('2026-09-01')
    expect(seriesStatus('PBARLUSDM')).toEqual({ id: 'PBARLUSDM', rows: 1, from: '2026-09-01', to: '2026-09-01', source: 'fred' })
    expect(seriesStatus('ENSO_ONI')).toEqual({ id: 'ENSO_ONI', rows: 0, from: null, to: null, source: null })
    expect(latestSeriesDate('ENSO_ONI')).toBeNull()
    expect(readSeries('ENSO_ONI')).toEqual([])
    expect(() => readSeries('GSR')).toThrow(/neither a PROC_SERIES id nor a PROC_REFERENCED_SERIES id/)
    expect(() => seriesStatus('GSR')).toThrow(ProcDataError)
    expect(() => readSeries('ENSO_ONI', '2026-1-1')).toThrow(/from: expected a calendar date/)
  })
})

describe('shared/procurement/releases.ts', () => {
  it('releaseInstant: one stored shape, UTC, the edge deciding how a bare date and a fraction are read, days that do not exist refused', () => {
    expect(releaseInstant('2026-11-10T17:00:00Z')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-11T01:00:00+08:00')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-10T12:00:00-05:00')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-10T17:00:00.000Z')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-10T17:00Z')).toBe('2026-11-10T17:00:00Z')
    // 'start' (a stamp or a `from`): a fraction rounds UP, a bare date is the start of the day.
    expect(releaseInstant('2026-11-10T17:00:00.001Z')).toBe('2026-11-10T17:00:01Z')
    expect(releaseInstant('2026-11-10')).toBe('2026-11-10T00:00:00Z')
    // 'asOf' (an availableAt cut): a fraction rounds DOWN, a bare date is still the start of the day.
    expect(releaseInstant('2026-11-10T17:00:00.999Z', 'asOf')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-10T16:59:59.500Z', 'asOf')).toBe('2026-11-10T16:59:59Z')
    expect(releaseInstant('2026-11-10', 'asOf')).toBe('2026-11-10T00:00:00Z')
    // 'end' (an inclusive `to`): a fraction rounds DOWN, a bare date is its last second.
    expect(releaseInstant('2026-11-10T17:00:00.999Z', 'end')).toBe('2026-11-10T17:00:00Z')
    expect(releaseInstant('2026-11-10', 'end')).toBe('2026-11-10T23:59:59Z')
    // The ISO end-of-day is the next day's midnight; a leap day exists only in a leap year.
    expect(releaseInstant('2026-11-10T24:00:00Z')).toBe('2026-11-11T00:00:00Z')
    expect(releaseInstant('2028-02-29T17:00:00Z')).toBe('2028-02-29T17:00:00Z')
    for (const bad of ['2026-11-10T17:00:00', '2026-11-10 17:00:00Z', '2026-13-10', '2026-02-30', '2026-11-10T25:00:00Z', 'now', '', '1762794000'])
      expect(() => releaseInstant(bad), bad).toThrow(RangeError)
    // Date.parse would roll these into the next month; the calendar gate refuses them on every edge.
    for (const bad of ['2026-02-30T17:00:00Z', '2026-02-29T17:00:00Z', '2026-04-31T17:00:00Z', '2026-06-31T00:00:00+08:00', '2026-11-10T24:00:01Z'])
      for (const edge of ['start', 'asOf', 'end'] as const) expect(() => releaseInstant(bad, edge), `${bad} ${edge}`).toThrow(RangeError)
  })

  it('zod: the query schemas accept strings the repo normalises and refuse the shapes it would refuse', () => {
    expect(releasesQuerySchema.parse({ seriesKey: KEY, availableAt: '2026-11-10', from: '2026-01-01' })).toEqual({ seriesKey: KEY, availableAt: '2026-11-10', from: '2026-01-01' })
    expect(releasesQuerySchema.parse({ availableAt: '2026-11-10T17:00:00+08:00', source: 'psd', vintage: '2026-10' }).availableAt).toBe('2026-11-10T17:00:00+08:00')
    expect(releasesQuerySchema.safeParse({ availableAt: '2026-11-10T17:00' }).success).toBe(false)
    expect(releasesQuerySchema.safeParse({ source: 'cftc' }).success).toBe(false)
    expect(releasesQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false)
    expect(availableAtSchema.safeParse('2026-11-10').success).toBe(true)
    expect(instantSchema.safeParse('2026-11-10').success).toBe(false)
    expect(instantSchema.safeParse('2026-11-10T17:00:00Z').success).toBe(true)
    // A day that does not exist fails every schema built on the instant predicates.
    expect(instantSchema.safeParse('2026-02-30T00:00:00Z').success).toBe(false)
    expect(availableAtSchema.safeParse('2026-02-30T00:00:00Z').success).toBe(false)
    expect(releasesQuerySchema.safeParse({ availableAt: '2026-04-31T17:00:00Z' }).success).toBe(false)
    expect(calendarPutSchema.safeParse({ rows: [{ source: 'usda', report: 'WASDE', releaseAt: '2027-02-30T17:00:00Z', label: 'x' }] }).success).toBe(false)
    const put = calendarPutSchema.parse({ rows: [{ source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z', label: 'WASDE-679' }] })
    expect(put.rows[0]).toEqual({ source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z', label: 'WASDE-679', tentative: false, note: null })
    expect(calendarPutSchema.safeParse({ rows: [] }).success).toBe(false)
    expect(calendarPutSchema.safeParse({ rows: [{ source: 'usda', report: 'WASDE', releaseAt: '2027-01-12', label: 'x' }] }).success).toBe(false)
  })
})
