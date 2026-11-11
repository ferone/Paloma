import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import type { ReleaseRow } from '../../../shared/procurement/releases.js'
import { addMonths } from '../../../shared/procurement.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { upsertReleases } from '../data/repo.js'
import { contractSymbol } from '../prices.js'
import { buildStrip, futuresStrip, marketingYearOf, marketYearLabel, wasdePriceRows, wasdePriceRowsAt, wasdeUsdPerTonne, type WasdePriceRow } from './strip.js'
import { readRootContractBars } from './targets.js'

const CORN = UNIVERSE.corn.tonneFactor!

const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })

describe('futures strip: the covering contract\'s last close on or before the origin', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('prices every horizon off its covering contract with bars dated on or before the origin only; no bar → empty', () => {
    upsertContractBars([
      bar('ZCZ26', '2026-10-29', 418),
      bar('ZCZ26', '2026-10-30', 420),
      bar('ZCH27', '2026-10-29', 452),
      bar('ZCH27', '2026-10-30', 455.75),
      bar('ZCH27', '2026-11-02', 999), // after the origin: never read
      bar('ZCK27', '2026-11-02', 470), // listed only after the origin
      bar('ZCN27', '2026-09-15', 480), // an old close is still the last one on or before the origin
    ])
    const rows = futuresStrip('corn', ['2026-10-31'])
    expect(rows).toHaveLength(12)
    expect(rows.map((r) => r.horizon)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(rows[0]).toEqual({ origin: '2026-10-31', horizon: 1, targetMonth: '2026-11', contract: 'ZCZ26', settleDate: '2026-10-30', implied: 420 * CORN })
    expect(rows[1]).toMatchObject({ targetMonth: '2026-12', contract: 'ZCZ26', implied: 420 * CORN })
    // h = 5: March 2027 → ZCH27's close of 30 October, not the 999 of 2 November
    expect(rows[4]).toEqual({ origin: '2026-10-31', horizon: 5, targetMonth: '2027-03', contract: 'ZCH27', settleDate: '2026-10-30', implied: 455.75 * CORN })
    expect(rows[2]).toMatchObject({ targetMonth: '2027-01', contract: 'ZCH27' })
    // h = 6: April 2027 → ZCK27, no bar on or before the origin
    expect(rows[5]).toEqual({ origin: '2026-10-31', horizon: 6, targetMonth: '2027-04', contract: 'ZCK27', settleDate: null, implied: null })
    expect(rows[7]).toEqual({ origin: '2026-10-31', horizon: 8, targetMonth: '2027-06', contract: 'ZCN27', settleDate: '2026-09-15', implied: 480 * CORN })
    expect(rows[11]).toMatchObject({ targetMonth: '2027-10', contract: 'ZCZ27', implied: null })
  })

  it('cuts per origin: one bar set, two origins, each sees only its own past', () => {
    const bars = [
      { symbol: 'ZCH27', date: '2026-09-30', close: 440 },
      { symbol: 'ZCH27', date: '2026-10-30', close: 455.75 },
    ]
    const rows = buildStrip({ root: 'ZC', asset: 'corn', origins: ['2026-10-31', '2026-09-30'], bars, horizons: 6 })
    expect(rows.map((r) => r.origin)).toEqual([...Array(6).fill('2026-09-30'), ...Array(6).fill('2026-10-31')])
    const march = (origin: string) => rows.find((r) => r.origin === origin && r.targetMonth === '2027-03')!
    expect(march('2026-09-30')).toMatchObject({ horizon: 6, settleDate: '2026-09-30', implied: 440 * CORN })
    expect(march('2026-10-31')).toMatchObject({ horizon: 5, settleDate: '2026-10-30', implied: 455.75 * CORN })
  })

  it('a line without a listed future has no strip', () => {
    expect(() => futuresStrip('malt', ['2026-10-31'])).toThrow('no listed future')
  })

  it('reads only the covering contracts of its cells — the same rows as from the root\'s whole history', () => {
    // every ZC contract of 2025–2028 with one close a month from 15 months before its contract month, a decade of other contracts beside them
    const rows = []
    for (let y = 2016; y <= 2028; y++) {
      for (const m of [3, 5, 7, 9, 12]) {
        const c = `${y}-${String(m).padStart(2, '0')}`
        for (let k = -15; k <= 0; k++) {
          const month = addMonths(c, k)
          rows.push(bar(contractSymbol('ZC', c), `${month}-10`, 400 + y - 2016 + m + k / 10))
        }
      }
    }
    upsertContractBars(rows)
    const origins = ['2026-10-31', '2025-06-30', '2027-01-31', '2026-02-28']
    const own = futuresStrip('corn', origins)
    expect(own).toEqual(buildStrip({ root: 'ZC', asset: 'corn', origins, bars: readRootContractBars('ZC', '2027-01-31') }))
    expect(own).toHaveLength(4 * 12)
    expect(own.every((r) => r.implied != null && r.settleDate! <= r.origin)).toBe(true)
    expect(futuresStrip('corn', ['2026-10-31'], { horizons: 3 }).map((r) => r.contract)).toEqual(['ZCZ26', 'ZCZ26', 'ZCH27'])
  })
})

// ---------------------------------------------------------------------------

const KEY = {
  point: 'WASDE:Corn:United States:Avg. Farm Price',
  high: 'WASDE:Corn:United States:Avg. Farm Price - High',
  low: 'WASDE:Corn:United States:Avg. Farm Price - Low',
}

const rel = (seriesKey: string, vintage: string, pubTimestamp: string, effectiveDate: string, value: number, unit = '$/bu'): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey,
  effectiveDate,
  pubTimestamp,
  vintage,
  value,
  unit,
  meta: { marketYear: marketYearLabel(effectiveDate) },
})

/** Five corn vintages around the 2019 switch from a new-crop range to a point (WASDE-588). */
function seedWasde(): void {
  upsertReleases([
    // 586, 8 March 2019: 2017/18 a point, 2018/19 (new crop) a range only
    rel(KEY.point, '586', '2019-03-08T17:00:00Z', '2017-09-01', 3.36),
    rel(KEY.high, '586', '2019-03-08T17:00:00Z', '2018-09-01', 3.75),
    rel(KEY.low, '586', '2019-03-08T17:00:00Z', '2018-09-01', 3.25),
    // 587, 9 April 2019: the range narrows
    rel(KEY.point, '587', '2019-04-09T17:00:00Z', '2017-09-01', 3.36),
    rel(KEY.high, '587', '2019-04-09T17:00:00Z', '2018-09-01', 3.875),
    rel(KEY.low, '587', '2019-04-09T17:00:00Z', '2018-09-01', 3.375),
    // 588, 10 May 2019: every year a point, 2019/20 introduced
    rel(KEY.point, '588', '2019-05-10T17:00:00Z', '2018-09-01', 3.5),
    rel(KEY.point, '588', '2019-05-10T17:00:00Z', '2019-09-01', 4.2),
    // 589 published ON an origin day (17:00Z ≤ 23:59:59Z: visible that day); 590 the day after (not)
    rel(KEY.point, '589', '2019-06-30T17:00:00Z', '2019-09-01', 3.4),
    rel(KEY.point, '590', '2019-07-01T17:00:00Z', '2019-09-01', 3.6),
  ])
}

const at = (rows: WasdePriceRow[], origin: string, targetMonth: string) => rows.find((r) => r.origin === origin && r.targetMonth === targetMonth)

describe('wasde benchmark: the latest vintage visible at the origin, range midpoints, prior years', () => {
  beforeEach(() => {
    useTestDb()
    seedWasde()
  })

  it('reads the new-crop range of WASDE-481…587 as its midpoint and a later point over it', () => {
    const { rows } = wasdePriceRows('corn', ['2019-03-31', '2019-04-30', '2019-05-31'])
    expect(at(rows, '2019-03-31', '2019-04')).toEqual({ origin: '2019-03-31', targetMonth: '2019-04', marketYear: '2018/19', value: 350 * CORN, vintage: '586', availableAt: '2019-03-08T17:00:00Z', basis: 'range_midpoint' })
    expect(at(rows, '2019-04-30', '2019-08')).toEqual({ origin: '2019-04-30', targetMonth: '2019-08', marketYear: '2018/19', value: 362.5 * CORN, vintage: '587', availableAt: '2019-04-09T17:00:00Z', basis: 'range_midpoint' })
    expect(at(rows, '2019-05-31', '2019-06')).toEqual({ origin: '2019-05-31', targetMonth: '2019-06', marketYear: '2018/19', value: 350 * CORN, vintage: '588', availableAt: '2019-05-10T17:00:00Z', basis: 'point' })
    const sep = at(rows, '2019-05-31', '2019-09')!
    expect(sep).toMatchObject({ marketYear: '2019/20', vintage: '588', basis: 'point' })
    expect(sep.value).toBeCloseTo(165.34686, 9) // 4.20 $/bu × 100 × 0.393683
  })

  it('a marketing year in no visible vintage takes the latest visible one, flagged prior_year (and _range_midpoint)', () => {
    const { rows } = wasdePriceRows('corn', ['2019-03-31'])
    expect(rows).toHaveLength(12)
    expect(at(rows, '2019-03-31', '2019-08')).toMatchObject({ marketYear: '2018/19', basis: 'range_midpoint' })
    // September 2019 starts 2019/20, which no vintage published before 31 March 2019 carries
    expect(at(rows, '2019-03-31', '2019-09')).toEqual({ origin: '2019-03-31', targetMonth: '2019-09', marketYear: '2018/19', value: 350 * CORN, vintage: '586', availableAt: '2019-03-08T17:00:00Z', basis: 'prior_year_range_midpoint' })
    expect(at(rows, '2019-03-31', '2020-03')).toMatchObject({ basis: 'prior_year_range_midpoint' })
    // a point-only prior year (built from the pure helper with the 588 rows alone)
    const pure = wasdePriceRowsAt({ asset: 'corn', origin: '2019-05-31', targetMonths: ['2020-09'], visible: { point: [rel(KEY.point, '588', '2019-05-10T17:00:00Z', '2019-09-01', 4.2)], high: [], low: [] }, startMonth: 9 })
    expect(pure.rows).toEqual([{ origin: '2019-05-31', targetMonth: '2020-09', marketYear: '2019/20', value: 420 * CORN, vintage: '588', availableAt: '2019-05-10T17:00:00Z', basis: 'prior_year' }])
  })

  it('cuts at the origin day 23:59:59Z: a release that afternoon is visible, one the next day is not; nothing visible → no row', () => {
    const { rows } = wasdePriceRows('corn', ['2019-02-28', '2019-06-30'])
    expect(rows.filter((r) => r.origin === '2019-02-28')).toEqual([])
    expect(at(rows, '2019-06-30', '2019-09')).toMatchObject({ vintage: '589', value: 340 * CORN, basis: 'point', availableAt: '2019-06-30T17:00:00Z' })
    expect(rows.some((r) => r.vintage === '590')).toBe(false)
  })

  it('a range needs a High and a Low of one vintage; the pure helper re-applies the cut to rows it is handed', () => {
    const lone = wasdePriceRowsAt({ asset: 'corn', origin: '2019-03-31', targetMonths: ['2019-04'], visible: { point: [], high: [rel(KEY.high, '586', '2019-03-08T17:00:00Z', '2018-09-01', 3.75)], low: [] }, startMonth: 9 })
    expect(lone.rows).toEqual([])
    const mixed = wasdePriceRowsAt({
      asset: 'corn',
      origin: '2019-04-30', // both rows visible, from two vintages: not a range
      targetMonths: ['2019-05'],
      visible: { point: [], high: [rel(KEY.high, '586', '2019-03-08T17:00:00Z', '2018-09-01', 3.75)], low: [rel(KEY.low, '587', '2019-04-09T17:00:00Z', '2018-09-01', 3.4)] },
      startMonth: 9,
    })
    expect(mixed.rows).toEqual([])
    const leaked = wasdePriceRowsAt({ asset: 'corn', origin: '2019-03-31', targetMonths: ['2019-04'], visible: { point: [rel(KEY.point, '588', '2019-05-10T17:00:00Z', '2018-09-01', 3.5)], high: [], low: [] }, startMonth: 9 })
    expect(leaked.rows).toEqual([])
  })

  it('sugar has no WASDE table: no rows and a note', () => {
    expect(wasdePriceRows('sugar', ['2026-10-31'])).toEqual({ rows: [], notes: ['wasde benchmark absent: WASDE carries no sugar table in the stored selection'] })
  })
})

describe('WASDE units and marketing years', () => {
  it('converts $/bu through the ¢/bu quote and $/s.t. straight through the $/st quote; anything else is null', () => {
    expect(wasdeUsdPerTonne('corn', 4.2, '$/bu')).toBeCloseTo(165.34686, 9)
    expect(wasdeUsdPerTonne('wheat', 5, '$/bu')).toBe(500 * UNIVERSE.wheat.tonneFactor!)
    expect(wasdeUsdPerTonne('soymeal', 310, '$/s.t.')).toBe(310 * UNIVERSE.soymeal.tonneFactor!)
    expect(wasdeUsdPerTonne('corn', 4.2, 'Million Bushels')).toBeNull()
    expect(wasdeUsdPerTonne('corn', 310, '$/s.t.')).toBeNull()
    expect(wasdeUsdPerTonne('soymeal', 3.5, '$/bu')).toBeNull()
    expect(wasdeUsdPerTonne('corn', Number.NaN, '$/bu')).toBeNull()
    expect(wasdeUsdPerTonne('corn', 0, '$/bu')).toBeNull()
    expect(wasdeUsdPerTonne('corn', -1, '$/bu')).toBeNull()
  })

  it('a farm price that is not positive is skipped and counted, never written', () => {
    const zero = wasdePriceRowsAt({ asset: 'corn', origin: '2019-05-31', targetMonths: ['2019-06'], visible: { point: [rel(KEY.point, '588', '2019-05-10T17:00:00Z', '2018-09-01', 0)], high: [], low: [] }, startMonth: 9 })
    expect(zero).toEqual({ rows: [], unconvertible: 1 })
  })

  it('places a month in its marketing year by the U.S. table footnotes (corn September, wheat June, soybean meal October)', () => {
    expect(marketingYearOf('2019-08', 9)).toBe('2018-09-01')
    expect(marketingYearOf('2019-09', 9)).toBe('2019-09-01')
    expect(marketingYearOf('2019-05', 6)).toBe('2018-06-01')
    expect(marketingYearOf('2019-06', 6)).toBe('2019-06-01')
    expect(marketingYearOf('2019-10', 10)).toBe('2019-10-01')
    expect(marketYearLabel('2019-09-01')).toBe('2019/20')
    expect(marketYearLabel('1999-09-01')).toBe('1999/00')
  })
})
