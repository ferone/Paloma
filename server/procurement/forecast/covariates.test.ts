import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars, upsertCot, upsertMacro } from '../../db/shared-repo.js'
import { upsertCotReports } from '../../macro/cot-repo.js'
import type { ReleaseRow } from '../../../shared/procurement/releases.js'
import { upsertReleases, upsertSeries } from '../data/repo.js'
import { buildCovariates, cotAvailableAt, cotCovariate, curveSlopeCovariate, macroLagDays, nearbyPair, realisedVolCovariate, regimeOf, regimesAt, seriesCovariate, wasdeStocksToUseCovariate, type CovariateRow } from './covariates.js'

const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })

const stu = (seriesKey: string, vintage: string, pubTimestamp: string, effectiveDate: string, value: number): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey,
  effectiveDate,
  pubTimestamp,
  vintage,
  value,
  unit: 'ratio',
  meta: {},
})

/** Weekdays ending at `to`, `n` of them, ascending. */
function lastWeekdays(to: string, n: number): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${to}T00:00:00Z`); out.length < n; t -= 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.unshift(d.toISOString().slice(0, 10))
  }
  return out
}

const of = (rows: CovariateRow[], name: string) => rows.filter((r) => r.name === name)

describe('covariate rows: each value with the instant it became public', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('a catalog series is available its catalog lag after the stored stamp (ENSO_ONI: 70 days, at T00:00:00Z)', () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-08-01', value: 2.16 }, { date: '2026-09-01', value: 2.46 }], 'noaa')
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(of(set.rows, 'enso_oni')).toEqual([
      { name: 'enso_oni', ds: '2026-08-01', availableAt: '2026-10-10T00:00:00Z', value: 2.16 },
      { name: 'enso_oni', ds: '2026-09-01', availableAt: '2026-11-10T00:00:00Z', value: 2.46 },
    ])
    expect(set.sources.find((s) => s.name === 'enso_oni')).toMatchObject({ source: 'ENSO_ONI', publicationLagDays: 70, rows: 2, dataThrough: '2026-09-01' })
    // the as-of cut: on 9 November the September season is not public yet, so it is not written
    expect(of(buildCovariates('corn', { asOf: '2026-11-09', months: [] }).rows, 'enso_oni').map((r) => r.ds)).toEqual(['2026-08-01'])
  })

  it('a macro-catalog series has no catalog lag: 2 days for a daily series (dxy_broad, wti; usdbrl for sugar only)', () => {
    expect(macroLagDays('DTWEXBGS')).toBe(2)
    expect(macroLagDays('DCOILWTICO')).toBe(2)
    expect(macroLagDays('DEXBZUS')).toBe(2)
    expect(macroLagDays('CPIAUCSL')).toBe(50)
    expect(() => macroLagDays('NOPE')).toThrow('not in the macro catalog')
    upsertMacro([
      { seriesId: 'DTWEXBGS', date: '2026-10-30', value: 120.5, source: 'fred' },
      { seriesId: 'DTWEXBGS', date: '2026-11-10', value: 121, source: 'fred' }, // public 12 November: after the as-of
      { seriesId: 'DEXBZUS', date: '2026-10-30', value: 5.4, source: 'fred' },
    ])
    const corn = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(of(corn.rows, 'dxy_broad')).toEqual([{ name: 'dxy_broad', ds: '2026-10-30', availableAt: '2026-11-01T00:00:00Z', value: 120.5 }])
    expect(of(corn.rows, 'usdbrl')).toEqual([])
    expect(corn.absent.map((a) => a.name)).not.toContain('usdbrl')
    expect(corn.absent).toContainEqual({ name: 'wti', reason: 'no stored rows of macro series DCOILWTICO' })
    const sugar = buildCovariates('sugar', { asOf: '2026-11-11', months: [] })
    expect(of(sugar.rows, 'usdbrl')).toEqual([{ name: 'usdbrl', ds: '2026-10-30', availableAt: '2026-11-01T00:00:00Z', value: 5.4 }])
  })

  it('WASDE stocks-to-use: one row per vintage — its new-crop marketing year — at pub_timestamp; sugar has no table', () => {
    const us = 'WASDE:Corn:United States:StocksToUse'
    upsertReleases([
      stu(us, '676', '2026-10-09T17:00:00Z', '2024-09-01', 0.1),
      stu(us, '676', '2026-10-09T17:00:00Z', '2025-09-01', 0.12),
      stu(us, '676', '2026-10-09T17:00:00Z', '2026-09-01', 0.14),
      stu(us, '677', '2026-11-10T17:00:00Z', '2025-09-01', 0.121),
      stu(us, '677', '2026-11-10T17:00:00Z', '2026-09-01', 0.135),
      stu('WASDE:Corn:World:StocksToUse', '676', '2026-10-09T17:00:00Z', '2026-09-01', 0.25),
    ])
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(of(set.rows, 'wasde_stu_us')).toEqual([
      { name: 'wasde_stu_us', ds: '2026-10-09', availableAt: '2026-10-09T17:00:00Z', value: 0.14 },
      { name: 'wasde_stu_us', ds: '2026-11-10', availableAt: '2026-11-10T17:00:00Z', value: 0.135 },
    ])
    expect(of(set.rows, 'wasde_stu_world')).toEqual([{ name: 'wasde_stu_world', ds: '2026-10-09', availableAt: '2026-10-09T17:00:00Z', value: 0.25 }])
    // the vintage of 10 November is not public on the 9th
    expect(of(buildCovariates('corn', { asOf: '2026-11-09', months: [] }).rows, 'wasde_stu_us')).toHaveLength(1)
    const sugar = buildCovariates('sugar', { asOf: '2026-11-11', months: [] })
    expect(sugar.absent).toContainEqual({ name: 'wasde_stu_us', reason: 'WASDE carries no sugar table in the stored selection' })
    // the pure helper takes every vintage and keeps each one's newest marketing year
    expect(wasdeStocksToUseCovariate('wasde_stu_us', [stu(us, '600', '2020-01-10T17:00:00Z', '2019-09-01', 0.2), stu(us, '600', '2020-01-10T17:00:00Z', '2018-09-01', 0.3)])).toEqual([{ name: 'wasde_stu_us', ds: '2020-01-10', availableAt: '2020-01-10T17:00:00Z', value: 0.2 }])
  })

  it('COT managed money net / OI at published_at (cot_positions; cot_reports when it holds nothing); unusable rows skipped and counted', () => {
    upsertCotReports([
      { market: 'CORN', report: 'disagg', reportDate: '2026-10-27', publishedAt: '2026-10-30T20:30:00Z', openInterest: 1_500_000, positions: { mm: { long: 300_000, short: 150_000 } } },
      { market: 'CORN', report: 'disagg', reportDate: '2026-11-03', publishedAt: '2026-11-06', openInterest: 1_600_000, positions: { mm: { long: 200_000, short: 280_000 } } },
      { market: 'CORN', report: 'disagg', reportDate: '2026-10-20', publishedAt: null, openInterest: 1_400_000, positions: { mm: { long: 1, short: 1 } } },
    ])
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(of(set.rows, 'cot_mm_net_oi')).toEqual([
      { name: 'cot_mm_net_oi', ds: '2026-10-27', availableAt: '2026-10-30T20:30:00Z', value: 0.1 },
      { name: 'cot_mm_net_oi', ds: '2026-11-03', availableAt: '2026-11-06T23:59:59Z', value: -0.05 },
    ])
    expect(set.notes).toContain('cot_mm_net_oi: 1 CORN report(s) skipped (no usable published_at, position or open interest)')
    expect(set.sources.find((s) => s.name === 'cot_mm_net_oi')).toMatchObject({ source: 'COT CORN managed money (cot_positions)', publicationLagDays: 3 })
    // the 27 October stamp is the ingest's schedule (Tuesday + 3 days at 20:30Z, publishedAtFor): modeled, counted
    expect(set.modeled).toEqual([
      {
        component: 'cot_mm_net_oi available_at',
        derivation:
          '1 of 2 CORN published_at stamps are the scheduled release the COT ingest writes (report date + 3 days at 20:30Z, server/macro/cot.ts publishedAtFor), not an observed publication instant: at or after a normal Friday 15:30 ET release, but a release CFTC delayed (a holiday week, a government-shutdown backlog) reads as public before it was',
      },
    ])
    expect(set.sources.find((s) => s.name === 'cot_mm_net_oi')!.rule).toBe('available_at = published_at of the report (a bare date read as the end of that day); ds = the report (Tuesday) date; 1 of 2 stored published_at stamps are the scheduled release (report date + 3 days at 20:30Z), modeled — see manifest.modeled')
    // the count is over the rows written: on 5 November the 3 November report is not public yet
    expect(buildCovariates('corn', { asOf: '2026-11-05', months: [] }).modeled[0].derivation).toMatch(/^1 of 1 CORN published_at stamps/)
    // a market only cot_reports holds
    upsertCot([{ market: 'SOYMEAL', reportDate: '2026-10-27', publishedAt: '2026-10-30T20:30:00Z', openInterest: 500_000, prodLong: null, prodShort: null, swapLong: null, swapShort: null, mmLong: 50_000, mmShort: 100_000, otherLong: null, otherShort: null, nonrepLong: null, nonrepShort: null }])
    const meal = buildCovariates('soymeal', { asOf: '2026-11-11', months: [] })
    expect(of(meal.rows, 'cot_mm_net_oi')).toEqual([{ name: 'cot_mm_net_oi', ds: '2026-10-27', availableAt: '2026-10-30T20:30:00Z', value: -0.1 }])
    expect(meal.sources.find((s) => s.name === 'cot_mm_net_oi')!.source).toBe('COT SOYMEAL managed money (cot_reports)')
    expect(meal.modeled).toHaveLength(1)
    expect(meal.modeled[0].derivation).toMatch(/^1 of 1 SOYMEAL published_at stamps are the scheduled release/)
  })

  it('a COT stamp that is not the ingest\'s schedule (an observed release time) is not modeled', () => {
    upsertCotReports([{ market: 'CORN', report: 'disagg', reportDate: '2026-10-27', publishedAt: '2026-10-30T19:30:00Z', openInterest: 1_000, positions: { mm: { long: 300, short: 100 } } }])
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(of(set.rows, 'cot_mm_net_oi')).toEqual([{ name: 'cot_mm_net_oi', ds: '2026-10-27', availableAt: '2026-10-30T19:30:00Z', value: 0.2 }])
    expect(set.modeled).toEqual([])
    expect(set.sources.find((s) => s.name === 'cot_mm_net_oi')!.rule).not.toContain('modeled')
  })

  it('reads a stored published_at conservatively: offsets to UTC, a fraction rounded up, a bare date as the end of its day', () => {
    expect(cotAvailableAt('2026-10-30T15:30:00-05:00')).toBe('2026-10-30T20:30:00Z')
    expect(cotAvailableAt('2026-10-30T20:30:00.400Z')).toBe('2026-10-30T20:30:01Z')
    expect(cotAvailableAt('2026-10-30')).toBe('2026-10-30T23:59:59Z')
    expect(cotAvailableAt('30/10/2026')).toBeNull()
    expect(cotAvailableAt(null)).toBeNull()
    const r = cotCovariate([{ reportDate: '2026-10-27', publishedAt: '2026-10-30T20:30:00Z', openInterest: 0, long: 1, short: 0 }])
    expect(r).toEqual({ rows: [], skipped: 1, maxLagDays: 0 })
    // a stamp before the report date itself is not a publication instant (the loader refuses a value public before its date)
    expect(cotCovariate([{ reportDate: '2026-10-27', publishedAt: '2026-10-26T20:30:00Z', openInterest: 10, long: 2, short: 1 }])).toEqual({ rows: [], skipped: 1, maxLagDays: 0 })
  })

  it('two vintages stamped at one instant give one stocks-to-use row (the greater vintage), never a repeated key', () => {
    const us = 'WASDE:Corn:United States:StocksToUse'
    expect(
      wasdeStocksToUseCovariate('wasde_stu_us', [stu(us, '99', '2020-01-10T17:00:00Z', '2019-09-01', 0.3), stu(us, '100', '2020-01-10T17:00:00Z', '2019-09-01', 0.2), stu(us, '101', '2020-02-10T17:00:00Z', '2019-09-01', 0.25)]),
    ).toEqual([
      { name: 'wasde_stu_us', ds: '2020-01-10', availableAt: '2020-01-10T17:00:00Z', value: 0.2 },
      { name: 'wasde_stu_us', ds: '2020-02-10', availableAt: '2020-02-10T17:00:00Z', value: 0.25 },
    ])
  })

  it('price-derived values sit at T23:59:59Z of their session: the slope on the month\'s last common session of the two nearbys', () => {
    expect(nearbyPair('ZC', '2026-10')).toEqual({ nearby: '2026-12', second: '2027-03' })
    expect(nearbyPair('ZC', '2026-11')).toEqual({ nearby: '2026-12', second: '2027-03' })
    expect(nearbyPair('ZC', '2026-12')).toEqual({ nearby: '2027-03', second: '2027-05' })
    expect(nearbyPair('SB', '2027-02')).toEqual({ nearby: '2027-03', second: '2027-05' })
    upsertContractBars([bar('ZCZ26', '2026-10-29', 420), bar('ZCZ26', '2026-10-30', 421), bar('ZCH27', '2026-10-29', 430), bar('ZCZ26', '2026-11-02', 500), bar('ZCH27', '2026-11-02', 400)])
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: ['2026-10'] })
    // 30 October has no ZCH27 close: the slope is read on the 29th
    expect(of(set.rows, 'curve_slope_c2c1')).toEqual([{ name: 'curve_slope_c2c1', ds: '2026-10-29', availableAt: '2026-10-29T23:59:59Z', value: (430 - 420) / 420 }])
    // a month whose last common session falls in an earlier month is absent
    expect(curveSlopeCovariate('ZC', ['2026-10'], [{ symbol: 'ZCZ26', date: '2026-09-30', close: 1 }, { symbol: 'ZCH27', date: '2026-09-30', close: 2 }])).toEqual([])
  })

  it('rv60 is the nearby\'s own last 60 log returns, sample sd × √252, ending inside the month; fewer closes → absent', () => {
    const dates = lastWeekdays('2026-10-30', 61)
    const closes = dates.map((_, i) => 400 * Math.exp(0.01 * Math.sin(i)))
    upsertContractBars(dates.map((d, i) => bar('ZCZ26', d, closes[i])))
    const rets = closes.slice(1).map((c, i) => Math.log(c / closes[i]))
    const m = rets.reduce((s, x) => s + x, 0) / 60
    const expected = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / 59) * Math.sqrt(252)
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: ['2026-10'] })
    const rv = of(set.rows, 'rv60')
    expect(rv).toHaveLength(1)
    expect(rv[0]).toMatchObject({ ds: '2026-10-30', availableAt: '2026-10-30T23:59:59Z' })
    expect(rv[0].value).toBeCloseTo(expected, 12)
    const sixty = dates.slice(1).map((d, i) => ({ symbol: 'ZCZ26', date: d, close: closes[i + 1] }))
    expect(realisedVolCovariate('ZC', ['2026-10'], sixty)).toEqual([])
  })

  it('a source with no rows is absent and listed — never an error', () => {
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: ['2026-10'] })
    expect(set.rows).toEqual([])
    expect(set.sources).toEqual([])
    expect(set.modeled).toEqual([])
    expect(set.absent.map((a) => a.name)).toEqual(['wasde_stu_us', 'wasde_stu_world', 'enso_oni', 'curve_slope_c2c1', 'rv60', 'cot_mm_net_oi', 'dxy_broad', 'wti'])
    expect(set.absent.find((a) => a.name === 'enso_oni')!.reason).toBe('no stored ENSO_ONI season')
  })

  it('writes rows in COVARIATE_NAMES order, each name ascending by ds', () => {
    upsertSeries('ENSO_ONI', [{ date: '2026-08-01', value: 2.16 }], 'noaa')
    upsertMacro([{ seriesId: 'DTWEXBGS', date: '2026-10-01', value: 120, source: 'fred' }, { seriesId: 'DTWEXBGS', date: '2026-09-01', value: 119, source: 'fred' }])
    upsertReleases([stu('WASDE:Corn:United States:StocksToUse', '676', '2026-10-09T17:00:00Z', '2026-09-01', 0.14)])
    const set = buildCovariates('corn', { asOf: '2026-11-11', months: [] })
    expect(set.rows.map((r) => `${r.name} ${r.ds}`)).toEqual(['wasde_stu_us 2026-10-09', 'enso_oni 2026-08-01', 'dxy_broad 2026-09-01', 'dxy_broad 2026-10-01'])
  })

  it('seriesCovariate skips non-finite values and non-dates', () => {
    expect(seriesCovariate('wti', [{ date: '2026-10-01', value: Number.NaN }, { date: 'x', value: 1 }, { date: '2026-10-02', value: 70 }], 2)).toEqual([{ name: 'wti', ds: '2026-10-02', availableAt: '2026-10-04T00:00:00Z', value: 70 }])
  })
})

describe('regimes: the ENSO phase usable on each origin day', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('folds the strong phases into their base and answers unknown before any season is usable', () => {
    expect(regimeOf('el_nino_strong')).toBe('el_nino')
    expect(regimeOf('la_nina_strong')).toBe('la_nina')
    expect(regimeOf('el_nino')).toBe('el_nino')
    expect(regimeOf('neutral')).toBe('neutral')
    expect(regimeOf(null)).toBe('unknown')
    upsertSeries('ENSO_ONI', [{ date: '2022-08-01', value: 1.7 }, { date: '2022-09-01', value: 0.2 }, { date: '2022-10-01', value: -1.6 }], 'noaa')
    // usable from 2022-10-10, 2022-11-10 and 2022-12-10
    expect(regimesAt(['2022-12-31', '2022-09-30', '2022-10-31', '2022-11-30'])).toEqual([
      { origin: '2022-09-30', regime: 'unknown' },
      { origin: '2022-10-31', regime: 'el_nino' },
      { origin: '2022-11-30', regime: 'neutral' },
      { origin: '2022-12-31', regime: 'la_nina' },
    ])
  })
})
