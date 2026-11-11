// The driver mapping and its pure builders: every mapped id is a catalog series, every line has a
// mapping or a reason (never both), the union over an asset's lines names each series once, the
// as-of cut is by stored date, a panel carries the catalog's label / unit / frequency with the
// last point's date as its source date, and the notes say exactly what is not on screen — a
// series whose refresh ran and stored nothing is named with that run, never with the command.
import { describe, expect, it } from 'vitest'
import { PROC_COMMODITIES, PROC_COMMODITY_IDS, commoditiesForAsset, type ProcCommodityId } from '../procurement'
import {
  DRIVER_AFTER_ASOF_HEAD,
  DRIVER_FIX,
  DRIVER_GAP_BY_LINE,
  DRIVER_JOB,
  DRIVER_NOT_LOADED_HEAD,
  DRIVER_POINTS_MAX,
  DRIVER_RAN_EMPTY_HEAD,
  DRIVER_RUN_SUMMARY_MAX,
  DRIVER_SERIES_BY_LINE,
  driverIdsFor,
  driverNotes,
  driverOf,
  driverPointsAt,
} from './drivers'
import { PROC_SERIES, procSeries } from './series'

const CORN_IDS = ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI']
const FEED_WHEAT_IDS = ['PH_SWINE_INV_TOTAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW']
const FIX = 'run npm run proc:data (Data Center → Jobs → procurement.data.refresh)'
const CORN_NOT_LOADED = `Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${FIX}`
const MILLING_GAP = 'Milling wheat: no driver series — flour demand has no free monthly series'
const MALT_GAP = 'Barley malt: no driver series — the excise-implied beer volume is not a free series'
const ETHANOL_GAP = 'Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'

describe('driver mapping', () => {
  it('pins the frozen mapping: the series of each line in display order, and the three lines without a free series', () => {
    expect(DRIVER_SERIES_BY_LINE).toEqual({
      corn: CORN_IDS,
      feed_wheat: FEED_WHEAT_IDS,
      milling_wheat: [],
      soymeal: ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'],
      malt: [],
      sugar: ['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'],
      molasses: ['PH_SUGAR_MILLSITE_COMPOSITE'],
      ethanol: [],
    })
    expect(DRIVER_GAP_BY_LINE).toEqual({
      milling_wheat: 'flour demand has no free monthly series',
      malt: 'the excise-implied beer volume is not a free series',
      ethanol: 'bought-in alcohol has no public volume or price series',
    })
    expect(DRIVER_JOB).toBe('procurement.data.refresh')
    expect(DRIVER_POINTS_MAX).toBe(120)
    expect(DRIVER_FIX).toBe(FIX)
    // the heads a page tells the sentences apart by: no head opens another, and none carries the note separator
    const heads = [DRIVER_NOT_LOADED_HEAD, DRIVER_RAN_EMPTY_HEAD, DRIVER_AFTER_ASOF_HEAD]
    expect(heads).toEqual(['Not loaded yet: ', 'Refresh ran, nothing stored: ', 'No stored point on or before '])
    for (const a of heads) for (const b of heads) if (a !== b) expect(a.startsWith(b)).toBe(false)
    for (const head of heads) expect(head).not.toContain(' · ')
    expect(DRIVER_RUN_SUMMARY_MAX).toBe(120)
  })

  it('maps only catalog series, each once per line, and gives every line a mapping or a reason, never both', () => {
    const catalog = new Set(PROC_SERIES.map((s) => s.id))
    expect(Object.keys(DRIVER_SERIES_BY_LINE).sort()).toEqual([...PROC_COMMODITY_IDS].sort())
    for (const line of PROC_COMMODITY_IDS) {
      const ids = DRIVER_SERIES_BY_LINE[line]
      for (const id of ids) expect(catalog.has(id), `${line} → ${id}`).toBe(true)
      expect(new Set(ids).size, line).toBe(ids.length)
      expect(ids.length > 0, line).toBe(DRIVER_GAP_BY_LINE[line] == null)
    }
    // provenance.note joins sentences with ' · ' and the page summary splits on it: no label, reason or fix may carry it
    const words = [...new Set(Object.values(DRIVER_SERIES_BY_LINE).flat())].map((id) => procSeries(id)!.label)
    for (const text of [...words, ...Object.values(DRIVER_GAP_BY_LINE), ...PROC_COMMODITY_IDS.map((l) => PROC_COMMODITIES[l].label), DRIVER_FIX]) expect(text).not.toContain(' · ')
  })

  it('driverIdsFor is the union over the lines, each id once, in first-seen order', () => {
    expect(driverIdsFor(['corn'])).toEqual(CORN_IDS)
    // wheat: milling wheat maps nothing, so the asset's panels are feed wheat's four
    expect(commoditiesForAsset('wheat')).toEqual(['milling_wheat', 'feed_wheat'])
    expect(driverIdsFor(commoditiesForAsset('wheat'))).toEqual(FEED_WHEAT_IDS)
    // sugar: sugar and molasses share the millsite composite — once; ethanol adds nothing
    expect(commoditiesForAsset('sugar')).toEqual(['sugar', 'molasses', 'ethanol'])
    expect(driverIdsFor(commoditiesForAsset('sugar'))).toEqual(['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'])
    expect(driverIdsFor(['molasses', 'sugar'])).toEqual(['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'])
    // two lines sharing the herd: the second adds only what the first did not name
    expect(driverIdsFor(['corn', 'soymeal'])).toEqual([...CORN_IDS, 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'])
    expect(driverIdsFor(['soymeal', 'corn'])).toEqual(['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV', 'PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI'])
    expect(driverIdsFor(commoditiesForAsset('barley'))).toEqual([])
    expect(driverIdsFor([])).toEqual([])
  })

  it('tolerates a line id this build does not know (a view from a newer server): no series and a plain reason, never a throw', () => {
    const unknown = 'rice' as unknown as ProcCommodityId
    expect(driverIdsFor([unknown, 'sugar'])).toEqual(['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'])
    expect(driverNotes([unknown], [])).toEqual(['rice: no driver series — no free series is mapped to this line'])
  })
})

describe('driverPointsAt', () => {
  const points = [
    { date: '2026-01-01', value: 9_810_000 },
    { date: '2026-04-01', value: 9_950_000 },
    { date: '2026-07-01', value: 10_120_000 },
    { date: '2026-10-01', value: 10_300_000 },
  ]

  it('keeps the points dated on or before the as-of by their stored date: a later point is not served at an earlier as-of', () => {
    expect(driverPointsAt(points, '2026-08-15')).toEqual(points.slice(0, 3))
    expect(driverPointsAt(points, '2026-10-01')).toEqual(points) // the as-of day itself is served
    expect(driverPointsAt(points, '2026-09-30')).toEqual(points.slice(0, 3))
    expect(driverPointsAt(points, '2025-12-31')).toEqual([])
    expect(driverPointsAt([], '2026-11-08')).toEqual([])
    // a datetime as-of is read at its date
    expect(driverPointsAt(points, '2026-07-01T00:00:00Z')).toEqual(points.slice(0, 3))
  })

  it('returns the latest max points ascending, as bare { date, value } copies, without touching the input', () => {
    const stored = [
      { seriesId: 'PH_BROILER_INV', date: '2026-07-01', value: 3, source: 'psa' },
      { seriesId: 'PH_BROILER_INV', date: '2026-01-01', value: 1, source: 'psa' },
      { seriesId: 'PH_BROILER_INV', date: '2026-04-01', value: 2, source: 'psa' },
    ]
    const before = structuredClone(stored)
    expect(driverPointsAt(stored, '2026-11-08')).toEqual([
      { date: '2026-01-01', value: 1 },
      { date: '2026-04-01', value: 2 },
      { date: '2026-07-01', value: 3 },
    ])
    expect(driverPointsAt(stored, '2026-11-08', 2)).toEqual([
      { date: '2026-04-01', value: 2 },
      { date: '2026-07-01', value: 3 },
    ])
    expect(stored).toEqual(before)
    const long = Array.from({ length: 150 }, (_, i) => ({ date: `${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`, value: i }))
    const cut = driverPointsAt(long, '2026-11-08')
    expect(cut).toHaveLength(DRIVER_POINTS_MAX)
    expect(cut[0]).toEqual({ date: '2002-07-01', value: 30 })
    expect(cut[cut.length - 1]).toEqual({ date: '2012-06-01', value: 149 })
  })

  it('refuses an as-of that is not a calendar date and a cap that is not a positive integer', () => {
    expect(() => driverPointsAt(points, '')).toThrow(/asOf must be a calendar date \(YYYY-MM-DD\), got ""/)
    expect(() => driverPointsAt(points, '2026-02-30')).toThrow(/asOf must be a calendar date/)
    expect(() => driverPointsAt(points, '2026-11')).toThrow(/asOf must be a calendar date/)
    expect(() => driverPointsAt(points, '2026-11-08', 0)).toThrow(/max must be a positive integer/)
    expect(() => driverPointsAt(points, '2026-11-08', 1.5)).toThrow(/max must be a positive integer/)
  })
})

describe('driverOf', () => {
  it('builds a panel from the catalog entry: label, unit, frequency, the source dated on the last point, the refreshing job', () => {
    const spec = procSeries('PH_SWINE_INV_TOTAL')!
    const points = [
      { date: '2026-04-01', value: 9_950_000 },
      { date: '2026-07-01', value: 10_120_000 },
    ]
    const d = driverOf(spec, points)
    expect(d).toEqual({
      id: 'PH_SWINE_INV_TOTAL',
      label: 'PH swine inventory, total',
      unit: 'heads',
      frequency: 'quarterly',
      points,
      source: { name: 'PH swine inventory, total', url: 'https://openstat.psa.gov.ph/PXWeb/pxweb/en/DB/2E/LP/INV/NEW/0032E4FINS0.px', date: '2026-07-01' },
      job: 'procurement.data.refresh',
    })
    // the wire order the fixture is written in
    expect(Object.keys(d)).toEqual(['id', 'label', 'unit', 'frequency', 'points', 'source', 'job'])
    expect(Object.keys(d.source)).toEqual(['name', 'url', 'date'])
    expect(d.points).not.toBe(points)
    const enso = driverOf(procSeries('ENSO_ONI')!, [{ date: '2026-09-01', value: 2.46 }], null)
    expect(enso).toMatchObject({ label: 'ENSO ONI', unit: '°C', frequency: 'monthly', job: null, source: { url: 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt', date: '2026-09-01' } })
  })

  it('carries only date and value per point, and dates the source null when there is no point', () => {
    const stored = [{ seriesId: 'PH_SUGAR_MILLSITE_COMPOSITE', date: '2026-11-02', value: 51_981.6, source: 'sra' }]
    const d = driverOf(procSeries('PH_SUGAR_MILLSITE_COMPOSITE')!, stored)
    expect(d.points).toEqual([{ date: '2026-11-02', value: 51_981.6 }])
    expect(d).toMatchObject({ unit: 'PHP/t', frequency: 'weekly', source: { name: 'PH sugar millsite composite', date: '2026-11-02' } })
    const empty = driverOf(procSeries('PH_LAYER_INV')!, [])
    expect(empty.points).toEqual([])
    expect(empty.source).toEqual({ name: 'PH layer inventory', url: 'https://openstat.psa.gov.ph/PXWeb/pxweb/en/DB/2E/LP/INV/NEW/0042E4FINC2.px', date: null })
  })
})

describe('driverNotes', () => {
  it('names every mapped series that is not served, with the fix, and is empty once all of them are', () => {
    expect(driverNotes(['corn'], [])).toEqual([CORN_NOT_LOADED])
    expect(driverNotes(['corn'], ['PH_SWINE_INV_TOTAL', 'PH_CORN_FARMGATE_YELLOW'])).toEqual([`Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; ENSO ONI — ${FIX}`])
    expect(driverNotes(['corn'], CORN_IDS)).toEqual([])
    // an id served but not mapped to the lines changes nothing
    expect(driverNotes(['corn'], [...CORN_IDS, 'PH_HOG_FARMGATE'])).toEqual([])
    expect(driverNotes(['soymeal'], [])).toEqual([`Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH hog farmgate; PH broiler farmgate — ${FIX}`])
    expect(driverNotes([], [])).toEqual([])
  })

  it('gives a line without any mapped series its reason, and keeps it however much is loaded', () => {
    // barley: nothing is mapped, so nothing is "not loaded" — only the reason
    expect(driverNotes(commoditiesForAsset('barley'), [])).toEqual([MALT_GAP])
    // wheat: the union of the two lines named once, then milling wheat's reason
    const wheat = commoditiesForAsset('wheat')
    expect(driverNotes(wheat, [])).toEqual([`Not loaded yet: PH swine inventory, total; PH broiler inventory; PH layer inventory; PH yellow corn farmgate — ${FIX}`, MILLING_GAP])
    expect(driverNotes(wheat, FEED_WHEAT_IDS)).toEqual([MILLING_GAP])
    // sugar: the composite is named once although two lines map it; ethanol's reason stays when everything mapped is served
    const sugar = commoditiesForAsset('sugar')
    expect(driverNotes(sugar, [])).toEqual([`Not loaded yet: PH sugar millsite composite; ENSO ONI — ${FIX}`, ETHANOL_GAP])
    expect(driverNotes(sugar, ['ENSO_ONI'])).toEqual([`Not loaded yet: PH sugar millsite composite — ${FIX}`, ETHANOL_GAP])
    expect(driverNotes(sugar, ['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'])).toEqual([ETHANOL_GAP])
    // a line listed twice is one line
    expect(driverNotes(['malt', 'malt'], [])).toEqual([MALT_GAP])
  })

  it('never calls a stored series "not loaded": one stored only after the as-of gets its own sentence, without a fix', () => {
    const later = { ids: ['ENSO_ONI', 'PH_LAYER_INV'], asOf: '1949-12-31' }
    expect(driverNotes(['corn'], ['PH_SWINE_INV_TOTAL'], later)).toEqual([
      `Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH yellow corn farmgate — ${FIX}`,
      'No stored point on or before 1949-12-31 (later points are stored): PH layer inventory; ENSO ONI',
    ])
    // every unserved series is stored later: no "not loaded" sentence at all
    expect(driverNotes(['sugar'], [], { ids: ['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'], asOf: '1949-12-31T00:00:00Z' })).toEqual(['No stored point on or before 1949-12-31 (later points are stored): PH sugar millsite composite; ENSO ONI'])
    // a served id wins over the later list; an id outside the lines' mapping is ignored; an empty list is the two-argument answer
    expect(driverNotes(['corn'], CORN_IDS, later)).toEqual([])
    expect(driverNotes(['malt'], [], { ids: ['ENSO_ONI'], asOf: '2026-11-08' })).toEqual([MALT_GAP])
    expect(driverNotes(['corn'], [], { ids: [], asOf: '2026-11-08' })).toEqual(driverNotes(['corn'], []))
  })

  it('names a series whose refresh ran and stored nothing with that run and without the fix; the rest keep the frozen sentences', () => {
    const SRA_SAID = 'sra: not loaded — HTTP 508 from https://www.sra.gov.ph/; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored)'
    const sra = { ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-10T22:31:07.412Z', summary: SRA_SAID }
    const sugar = commoditiesForAsset('sugar')
    // the SRA case: ENSO is charted, the composite's source ran and stored nothing — the run is quoted, no command is named
    const notes = driverNotes(sugar, ['ENSO_ONI'], undefined, [sra])
    expect(notes).toEqual([`Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: ${SRA_SAID})`, ETHANOL_GAP])
    expect(notes[0].startsWith(DRIVER_RAN_EMPTY_HEAD)).toBe(true)
    expect(notes[0]).not.toContain('proc:data')
    // a source that has not run keeps the frozen sentence beside it, first; one sentence per run, in the order given
    const psa = { ids: ['PH_SWINE_INV_TOTAL', 'PH_LAYER_INV', 'PH_BROILER_INV'], at: '2026-11-09', summary: '' }
    expect(driverNotes(['corn'], ['PH_CORN_FARMGATE_YELLOW'], undefined, [psa])).toEqual([
      `Not loaded yet: PH swine inventory, commercial; ENSO ONI — ${FIX}`,
      // mapping order inside the sentence, whatever order the run lists its series in; a run that said nothing is dated only
      'Refresh ran, nothing stored: PH swine inventory, total; PH broiler inventory; PH layer inventory (last run 2026-11-09)',
    ])
    const noaa = { ids: ['ENSO_ONI'], at: '2026-11-10T22:30:00Z', summary: 'failed — HTTP 503 from https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt' }
    expect(driverNotes(sugar, [], undefined, [sra, noaa])).toEqual([
      `Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: ${SRA_SAID})`,
      'Refresh ran, nothing stored: ENSO ONI (last run 2026-11-10: failed — HTTP 503 from https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt)',
      ETHANOL_GAP,
    ])
    // a series is named once: served and stored-later ids win over a run, the first run listing an id keeps it, an id outside the lines is ignored
    expect(driverNotes(sugar, ['PH_SUGAR_MILLSITE_COMPOSITE', 'ENSO_ONI'], undefined, [sra, noaa])).toEqual([ETHANOL_GAP])
    expect(driverNotes(sugar, [], { ids: ['ENSO_ONI'], asOf: '1949-12-31' }, [sra, noaa])).toEqual([
      `Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: ${SRA_SAID})`,
      'No stored point on or before 1949-12-31 (later points are stored): ENSO ONI',
      ETHANOL_GAP,
    ])
    expect(driverNotes(sugar, [], undefined, [sra, { ...noaa, ids: ['ENSO_ONI', 'PH_SUGAR_MILLSITE_COMPOSITE', 'PH_HOG_FARMGATE'] }])[1]).toMatch(/^Refresh ran, nothing stored: ENSO ONI \(last run /)
    expect(driverNotes(['malt'], [], undefined, [sra])).toEqual([MALT_GAP])
    // no run given, or an empty list, is the frozen answer
    expect(driverNotes(sugar, ['ENSO_ONI'], undefined, [])).toEqual(driverNotes(sugar, ['ENSO_ONI']))
  })

  it('quotes a run summary on one line, within its budget and without the note separator', () => {
    // adapters join their own segments with ' · ' — the separator provenance.note is split on
    const said = 'psa: 5 of 7 series stored · error: PH_LAYER_INV: table moved\n  · error: PH_BROILER_INV: HTTP 500'
    const [note] = driverNotes(['corn'], ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_CORN_FARMGATE_YELLOW', 'ENSO_ONI'], undefined, [{ ids: ['PH_BROILER_INV', 'PH_LAYER_INV'], at: '2026-11-10T22:30:00Z', summary: said }])
    expect(note).toBe('Refresh ran, nothing stored: PH broiler inventory; PH layer inventory (last run 2026-11-10: psa: 5 of 7 series stored; error: PH_LAYER_INV: table moved; error: PH_BROILER_INV: HTTP 500)')
    expect(note).not.toContain('·')
    expect(note).not.toContain('\n')
    // a long summary is cut to the budget with an ellipsis, on a character boundary
    const long = `failed — ${'₱'.repeat(200)}`
    const [cut] = driverNotes(['molasses'], [], undefined, [{ ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-10', summary: long }])
    const quoted = cut.slice(cut.indexOf(': ', cut.indexOf('(last run ')) + 2, -1)
    expect([...quoted]).toHaveLength(DRIVER_RUN_SUMMARY_MAX)
    expect(quoted).toBe(`failed — ${'₱'.repeat(DRIVER_RUN_SUMMARY_MAX - 10)}…`)
    // exactly at the budget: quoted whole
    const exact = 'x'.repeat(DRIVER_RUN_SUMMARY_MAX)
    expect(driverNotes(['molasses'], [], undefined, [{ ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-10', summary: exact }])).toEqual([`Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: ${exact})`])
  })
})
