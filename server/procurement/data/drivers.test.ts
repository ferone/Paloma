// The driver series off the store, on an in-memory database: an empty store serves no panel and
// names every mapped series with the fix; stored series come back in mapping order with the
// catalog's wording and the last served date as the source date; the as-of cuts by stored date;
// a series stored only after the as-of is never called "not loaded"; a series whose refresh
// source ran and stored nothing is named with that run instead of the command (read off the
// source's last-run record; a skipped run or an unreadable record claims nothing); a line without
// a free series gets its reason; two lines sharing a series name it once; a mapping that names a
// series outside the catalog is refused. Nothing here reaches the network: the module only reads.
import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { getSetting, setSetting } from '../../db/repo.js'
import { commoditiesForAsset } from '../../../shared/procurement.js'
import { DRIVER_POINTS_MAX, DRIVER_SERIES_BY_LINE } from '../../../shared/procurement/drivers.js'
import { DATA_LAST_RUN_KEY, driverSeries, driversEmptyRuns, driversStoredLater, driversView } from './drivers.js'
import { ProcDataError, upsertSeries } from './repo.js'

const AS_OF = '2026-11-08'
const FIX = 'run npm run proc:data (Data Center → Jobs → procurement.data.refresh)'
const ETHANOL_GAP = 'Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'
/** The record the refresh layer keeps per source under procurement.data.lastRun.<source> (facts sheet 2.1 / 2.6). */
const lastRun = (source: string, record: unknown): void => setSetting(`${DATA_LAST_RUN_KEY}${source}`, record)
const SRA_SAID = 'sra: not loaded — HTTP 508 from https://www.sra.gov.ph/; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored)'
const SRA_RAN = { at: '2026-11-07T22:31:07.412Z', state: 'partial', summary: SRA_SAID, lastOkAt: null }
const SWINE = [
  { date: '2025-10-01', value: 9_720_000 },
  { date: '2026-01-01', value: 9_810_000 },
  { date: '2026-04-01', value: 9_950_000 },
  { date: '2026-07-01', value: 10_120_000 },
]
const FARMGATE = [
  { date: '2026-07-01', value: 17.3 },
  { date: '2026-08-01', value: 17.5 },
  { date: '2026-09-01', value: 17.2 },
]

beforeEach(() => {
  useTestDb()
})

describe('driverSeries / driversView', () => {
  it('an empty store serves no panel and names every mapped series with the command that loads it', () => {
    expect(driverSeries(['corn'], AS_OF)).toEqual([])
    expect(driversView(['corn'], AS_OF)).toEqual({
      drivers: [],
      driverNotes: [`Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${FIX}`],
    })
    expect(driversStoredLater(['corn'], [])).toEqual([])
  })

  it('serves the stored series in mapping order with the catalog wording, the last date as the source date and the refreshing job; the rest stay named', () => {
    // written out of mapping order, and beside a catalog series no line maps
    upsertSeries('ENSO_ONI', [{ date: '2026-08-01', value: 2.16 }, { date: '2026-09-01', value: 2.46 }], 'noaa')
    upsertSeries('PH_CORN_FARMGATE_YELLOW', FARMGATE, 'psa')
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    upsertSeries('FRT_GULF_JAPAN', [{ date: '2026-10-01', value: 76 }], 'agtransport')
    const view = driversView(['corn'], AS_OF)
    expect(view.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI'])
    expect(view.drivers[0]).toEqual({
      id: 'PH_SWINE_INV_TOTAL',
      label: 'PH swine inventory, total',
      unit: 'heads',
      frequency: 'quarterly',
      points: SWINE,
      source: { name: 'PH swine inventory, total', url: 'https://openstat.psa.gov.ph/PXWeb/pxweb/en/DB/2E/LP/INV/NEW/0032E4FINS0.px', date: '2026-07-01' },
      job: 'procurement.data.refresh',
    })
    expect(view.drivers[1]).toMatchObject({ unit: 'PHP/kg', frequency: 'monthly', points: FARMGATE, source: { date: '2026-09-01' } })
    expect(view.drivers[2]).toMatchObject({ label: 'ENSO ONI', unit: '°C', points: [{ date: '2026-08-01', value: 2.16 }, { date: '2026-09-01', value: 2.46 }], source: { url: 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt', date: '2026-09-01' } })
    // a point carries its date and value only: the store's series id and source label stay behind
    for (const d of view.drivers) for (const p of d.points) expect(Object.keys(p)).toEqual(['date', 'value'])
    expect(view.driverNotes).toEqual([`Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory — ${FIX}`])
    expect(driverSeries(['corn'], AS_OF)).toEqual(view.drivers)
  })

  it('is silent once every mapped series of the lines is served', () => {
    for (const id of ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE']) upsertSeries(id, [{ date: '2026-07-01', value: 1 }], 'psa')
    const view = driversView(['soymeal'], AS_OF)
    expect(view.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'])
    expect(view.driverNotes).toEqual([])
  })

  it('cuts by stored date: a point dated after the as-of is not served, and the source date is the last one that is', () => {
    upsertSeries('PH_SWINE_INV_TOTAL', [...SWINE, { date: '2026-10-01', value: 10_300_000 }], 'psa')
    const [early] = driverSeries(['corn'], '2026-08-15')
    expect(early.points).toEqual(SWINE)
    expect(early.source.date).toBe('2026-07-01')
    const [onTheDay] = driverSeries(['corn'], '2026-10-01')
    expect(onTheDay.points).toHaveLength(5)
    expect(onTheDay.source.date).toBe('2026-10-01')
    // a datetime as-of is read at its date
    expect(driverSeries(['corn'], '2026-09-30T23:59:59Z')[0].source.date).toBe('2026-07-01')
  })

  it('a series stored only after the as-of is not served and not called "not loaded": it is named apart, without a fix', () => {
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    const view = driversView(['corn'], '2025-06-30')
    expect(view.drivers).toEqual([])
    expect(driversStoredLater(['corn'], [])).toEqual(['PH_SWINE_INV_TOTAL'])
    expect(view.driverNotes).toEqual([
      `Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${FIX}`,
      'No stored point on or before 2025-06-30 (later points are stored): PH swine inventory, total',
    ])
    // at an as-of the series reaches, it is served and the sentence is gone
    const later = driversView(['corn'], AS_OF)
    expect(later.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL'])
    expect(later.driverNotes).toHaveLength(1)
    expect(later.driverNotes[0]).toMatch(/^Not loaded yet: PH swine inventory, commercial; /)
  })

  it('carries the latest DRIVER_POINTS_MAX points of a long series', () => {
    const months = Array.from({ length: 150 }, (_, i) => ({ date: `${2014 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`, value: 100 + i }))
    upsertSeries('PH_HOG_FARMGATE', months, 'psa')
    const hog = driverSeries(['soymeal'], AS_OF).find((d) => d.id === 'PH_HOG_FARMGATE')!
    expect(hog.points).toHaveLength(DRIVER_POINTS_MAX)
    expect(hog.points[0]).toEqual({ date: '2016-07-01', value: 130 })
    expect(hog.points[hog.points.length - 1]).toEqual({ date: '2026-06-01', value: 249 })
    expect(hog.source.date).toBe('2026-06-01')
  })

  it('barley serves no panel and gives the reason no refresh can fill; wheat and sugar name a shared series once', () => {
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    upsertSeries('PH_SUGAR_MILLSITE_COMPOSITE', [{ date: '2026-10-25', value: 51_070.4 }, { date: '2026-11-01', value: 51_981.6 }], 'sra')
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    expect(driversView(commoditiesForAsset('barley'), AS_OF)).toEqual({ drivers: [], driverNotes: ['Barley malt: no driver series — the excise-implied beer volume is not a free series'] })
    // wheat = milling wheat (nothing mapped) + feed wheat (four series): one panel per stored series, the union named once
    const wheat = driversView(commoditiesForAsset('wheat'), AS_OF)
    expect(wheat.drivers.map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL'])
    expect(wheat.driverNotes).toEqual([`Not loaded yet: PH broiler inventory; PH layer inventory; PH yellow corn farmgate — ${FIX}`, 'Milling wheat: no driver series — flour demand has no free monthly series'])
    // sugar = sugar + molasses (both map the millsite composite) + ethanol (nothing mapped)
    const sugar = driversView(commoditiesForAsset('sugar'), AS_OF)
    expect(sugar.drivers.map((d) => d.id)).toEqual(['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'])
    expect(sugar.drivers[0]).toMatchObject({ unit: 'PHP/t', frequency: 'weekly', source: { name: 'PH sugar millsite composite', url: 'https://sra.gov.ph/', date: '2026-11-01' } })
    expect(sugar.driverNotes).toEqual(['Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'])
  })

  it('refuses an as-of that is not a calendar date, also for lines that map nothing', () => {
    expect(() => driverSeries(['corn'], '2026-13-01')).toThrow(ProcDataError)
    expect(() => driverSeries(['malt'], 'yesterday')).toThrow(/driverSeries: asOf must be a calendar date \(YYYY-MM-DD\), got "yesterday"/)
    expect(() => driversView(['malt'], '')).toThrow(/driversView: asOf must be a calendar date/)
  })

  it('refuses a mapping that names a series outside the catalog, and answers normally once the mapping is restored', () => {
    const mapping = DRIVER_SERIES_BY_LINE as Record<string, readonly string[]>
    const corn = mapping.corn
    upsertSeries('PH_SWINE_INV_TOTAL', SWINE, 'psa')
    try {
      mapping.corn = ['PH_SWINE_INV_TOTAL', 'NOT_A_CATALOG_SERIES']
      const refusal = '"NOT_A_CATALOG_SERIES" is mapped to a line (DRIVER_SERIES_BY_LINE) but is not a PROC_SERIES id'
      expect(() => driverSeries(['corn'], AS_OF)).toThrow(ProcDataError)
      expect(() => driverSeries(['corn'], AS_OF)).toThrow(`driverSeries: ${refusal}`)
      expect(() => driversView(['corn'], AS_OF)).toThrow(ProcDataError)
      expect(() => driversView(['corn'], AS_OF)).toThrow(`driverSeries: ${refusal}`)
      // a line that does not map the bad id is unaffected
      expect(driverSeries(['feed_wheat'], AS_OF).map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL'])
    } finally {
      mapping.corn = corn
    }
    expect(DRIVER_SERIES_BY_LINE.corn).toBe(corn)
    expect(driverSeries(['corn'], AS_OF).map((d) => d.id)).toEqual(['PH_SWINE_INV_TOTAL'])
    useTestDb()
    expect(driverSeries(['corn'], AS_OF)).toEqual([])
  })
})

describe('a refresh that ran and stored nothing (the last-run record of the series source)', () => {
  const sugar = commoditiesForAsset('sugar')

  it('reads the record under procurement.data.lastRun.<source>', () => {
    expect(DATA_LAST_RUN_KEY).toBe('procurement.data.lastRun.')
    lastRun('sra', SRA_RAN)
    expect(getSetting('procurement.data.lastRun.sra', null)).toEqual(SRA_RAN)
  })

  it('names the series with that run and without the fix, while a source that has not run keeps the frozen sentence', () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    // no record yet: the sheet's sentence, byte for byte
    expect(driversView(sugar, AS_OF).driverNotes).toEqual([`Not loaded yet: PH sugar millsite composite — ${FIX}`, ETHANOL_GAP])
    expect(driversEmptyRuns(sugar, ['ENSO_ONI'])).toEqual([])
    // the SRA adapter ran and wrote nothing (its site refuses every client): the run is quoted, the command is not named again
    lastRun('sra', SRA_RAN)
    const view = driversView(sugar, AS_OF)
    expect(view.drivers.map((d) => d.id)).toEqual(['ENSO_ONI'])
    expect(view.driverNotes).toEqual([`Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-07: ${SRA_SAID})`, ETHANOL_GAP])
    expect(view.driverNotes.join('\n')).not.toContain('proc:data')
    expect(driversEmptyRuns(sugar, ['ENSO_ONI'])).toEqual([{ ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-07T22:31:07.412Z', summary: SRA_SAID }])
    // corn does not map the SRA series: its sentence is untouched by that record
    expect(driversView(['corn'], AS_OF).driverNotes).toEqual([`Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate — ${FIX}`])
  })

  it('groups the empty series by source, one sentence per source that ran, and never splits provenance.note with a quoted summary', () => {
    lastRun('psa', { at: '2026-11-08T22:30:41Z', state: 'failed', summary: 'failed — PSA OpenSTAT: HTTP 503 · error: PH_SWINE_INV_TOTAL: no answer', lastOkAt: '2026-11-01T22:30:00Z' })
    lastRun('noaa', { at: '2026-11-08T22:30:12Z', state: 'ok', summary: 'noaa: ENSO_ONI 921 points, ENSO_RONI 921 points', lastOkAt: '2026-11-08T22:30:12Z' })
    upsertSeries('PH_CORN_FARMGATE_YELLOW', FARMGATE, 'psa')
    const view = driversView(['corn'], AS_OF)
    expect(view.drivers.map((d) => d.id)).toEqual(['PH_CORN_FARMGATE_YELLOW'])
    expect(view.driverNotes).toEqual([
      'Refresh ran, nothing stored: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory (last run 2026-11-08: failed — PSA OpenSTAT: HTTP 503; error: PH_SWINE_INV_TOTAL: no answer)',
      'Refresh ran, nothing stored: ENSO ONI (last run 2026-11-08: noaa: ENSO_ONI 921 points, ENSO_RONI 921 points)',
    ])
    for (const note of view.driverNotes) expect(note).not.toContain(' · ')
    expect(driversEmptyRuns(['corn'], ['PH_CORN_FARMGATE_YELLOW']).map((r) => r.ids)).toEqual([['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV'], ['ENSO_ONI']])
  })

  it('a skipped run is not an attempt, and a record that cannot be trusted claims nothing: the frozen sentence stands', () => {
    const frozen = [`Not loaded yet: PH sugar millsite composite; ENSO ONI — ${FIX}`, ETHANOL_GAP]
    const untrusted: unknown[] = [
      { at: '2026-11-07T22:31:07Z', state: 'skipped', summary: 'skipped (offline)', lastOkAt: null },
      { at: '2026-11-07T22:31:07Z', state: 'skipped', summary: 'skipped (fresh — last ok run 2 h ago, cadence 168 h; pass force=yes)', lastOkAt: '2026-11-07T20:31:00Z' },
      { at: '2026-11-07T22:31:07Z', state: 'running', summary: 'x', lastOkAt: null },
      { at: '2026-11-07T22:31:07Z', summary: 'no state', lastOkAt: null },
      { at: 'last night', state: 'partial', summary: SRA_SAID, lastOkAt: null },
      { at: '2026-02-30T00:00:00Z', state: 'partial', summary: SRA_SAID, lastOkAt: null },
      { at: 20261107, state: 'partial', summary: SRA_SAID, lastOkAt: null },
      { state: 'partial', summary: SRA_SAID },
      'sra: not loaded',
      ['partial'],
      42,
      null,
    ]
    for (const record of untrusted) {
      lastRun('sra', record)
      lastRun('noaa', record)
      expect(driversView(sugar, AS_OF).driverNotes, JSON.stringify(record)).toEqual(frozen)
      expect(driversEmptyRuns(sugar, []), JSON.stringify(record)).toEqual([])
    }
    // a run that said nothing readable is still a run: dated, with no quote
    lastRun('sra', { at: '2026-11-07', state: 'failed', summary: { code: 508 } })
    expect(driversView(sugar, AS_OF).driverNotes).toEqual([`Not loaded yet: ENSO ONI — ${FIX}`, 'Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-07)', ETHANOL_GAP])
  })

  it('says nothing about a run once the series holds a point: served at an as-of it reaches, named as stored later before it', () => {
    lastRun('sra', SRA_RAN)
    upsertSeries('PH_SUGAR_MILLSITE_COMPOSITE', [{ date: '2026-11-01', value: 51_981.6 }], 'sra')
    upsertSeries('ENSO_ONI', [{ date: '2026-09-01', value: 2.46 }], 'noaa')
    expect(driversView(sugar, AS_OF)).toMatchObject({ drivers: [{ id: 'PH_SUGAR_MILLSITE_COMPOSITE' }, { id: 'ENSO_ONI' }], driverNotes: [ETHANOL_GAP] })
    expect(driversEmptyRuns(sugar, [])).toEqual([])
    expect(driversView(sugar, '2026-10-15').driverNotes).toEqual(['No stored point on or before 2026-10-15 (later points are stored): PH sugar millsite composite', ETHANOL_GAP])
    expect(driversStoredLater(sugar, ['ENSO_ONI'])).toEqual(['PH_SUGAR_MILLSITE_COMPOSITE'])
  })
})
