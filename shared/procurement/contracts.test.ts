import { describe, expect, it } from 'vitest'
import { FORECAST_METHOD_IDS, MIN_SCORED_ORIGINS } from '../procurement'
import { FIXED_WINDOW_MONTHS, HORIZONS, MIN_TRAIN_MONTHS, QUANTILES, horizonBucketOf, validationStatus } from './forecast'
import { PROC_REFERENCED_SERIES, PROC_SERIES, availableAt, isProcSource, procSeries } from './series'
import { SIGNAL_WEIGHTS, STRATEGY_LABEL, VALUE_TRIGGER } from './strategy'

describe('series catalog', () => {
  it('has unique ids, a publication lag and a URL on every series; referenced ids are not redefined', () => {
    const ids = PROC_SERIES.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of PROC_SERIES) {
      expect(s.publicationLagDays).toBeGreaterThanOrEqual(0)
      expect(s.url).toMatch(/^https:\/\//)
      expect(isProcSource(s.source)).toBe(true)
      if (s.fetch.kind === 'derived') for (const of of s.fetch.of) expect(of.length).toBeGreaterThan(0)
    }
    for (const r of PROC_REFERENCED_SERIES) expect(ids).not.toContain(r)
    expect(procSeries('FRT_GULF_JAPAN')?.fetch).toMatchObject({ kind: 'socrata', dataset: 'kuwq-7w23', valueField: 'gulf_to_japan' })
    expect(procSeries('nope')).toBeUndefined()
  })

  it('gates a value by its publication lag', () => {
    expect(availableAt({ publicationLagDays: 25 }, '2026-10-31')).toBe('2026-11-25')
    expect(availableAt({ publicationLagDays: 0 }, '2026-11-06')).toBe('2026-11-06')
    // September's IMF price is stamped 2026-09-01: usable from 31 October, never inside September.
    expect(availableAt(procSeries('PMAIZMTUSDM')!, '2026-09-01')).toBe('2026-10-31')
  })

  it('measures every lag from the stored date stamp: a monthly value stamped on the 1st is never usable before its month has ended', () => {
    const lastDay = (month: string): string => {
      const [y, m] = month.split('-').map(Number)
      return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    }
    const monthly = PROC_SERIES.filter((s) => s.frequency === 'monthly')
    expect(monthly.length).toBeGreaterThanOrEqual(14)
    for (const s of monthly) {
      for (const month of ['2026-01', '2026-02', '2026-10', '2026-12', '2028-02']) {
        expect(availableAt(s, `${month}-01`) > lastDay(month), `${s.id} ${month}`).toBe(true)
      }
    }
    // A derived series is never usable before the leg it is computed from.
    for (const s of PROC_SERIES) {
      if (s.fetch.kind !== 'derived') continue
      for (const legId of s.fetch.of) {
        const leg = procSeries(legId)
        if (leg) expect(s.publicationLagDays, `${s.id} vs ${legId}`).toBeGreaterThanOrEqual(leg.publicationLagDays)
      }
    }
  })

  it('respects what the first live pull observed (2026-11-11): a value the publisher had not posted yet is not usable on that day', () => {
    const PULL_DAY = '2026-11-11'
    // [series, the stamp of the first observation that was NOT on the wire on the pull day]
    const absent: [string, string][] = [
      ['PMAIZMTUSDM', '2026-10-01'],
      ['PWHEAMTUSDM', '2026-10-01'],
      ['PSMEAUSDM', '2026-10-01'],
      ['PSUGAISAUSDM', '2026-10-01'],
      ['PPOILUSDM', '2026-10-01'],
      ['PRICENPQUSDM', '2026-10-01'],
      ['PCU483111483111', '2026-10-01'],
      ['WPU012', '2026-10-01'],
      ['DDFUELUSGULF', '2026-11-04'],
      ['FRT_GULF_JAPAN', '2026-11-01'],
      ['FRT_PNW_JAPAN', '2026-11-01'],
      ['BUNKER_VLSFO', '2026-11-05'],
      ['BUNKER_MGO', '2026-11-05'],
      ['PH_CORN_FARMGATE_YELLOW', '2026-10-01'],
      ['PH_HOG_FARMGATE', '2026-10-01'],
      ['PH_BROILER_FARMGATE', '2026-10-01'],
      ['BASIS_GULF_CORN', '2026-10-01'],
      ['BASIS_GULF_WHEAT', '2026-10-01'],
    ]
    for (const [id, stamp] of absent) expect(availableAt(procSeries(id)!, stamp) > PULL_DAY, `${id} ${stamp}`).toBe(true)
    // [series, the stamp of the newest observation that WAS on the wire]: the gate must have opened by the pull day only where
    // the lag is the publisher's real delay; these are conservative on purpose, so only the quarterly inventories are pinned as open.
    for (const id of ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV', 'PH_LAYER_INV']) {
      // The 1 October 2026 count was published 41 days after its as-of date; the 45-day lag opens it four days later.
      expect(availableAt(procSeries(id)!, '2026-10-01')).toBe('2026-11-15')
    }
    // ENSO: the Aug–Oct season (stamp 2026-09-01) was on the wire on the pull day and is usable from 10 November.
    expect(availableAt(procSeries('ENSO_ONI')!, '2026-09-01')).toBe('2026-11-10')
  })
})

describe('forecast contract', () => {
  it('pins the protocol constants', () => {
    expect(HORIZONS).toBe(12)
    expect(MIN_TRAIN_MONTHS).toBe(96)
    expect(FIXED_WINDOW_MONTHS).toBe(96)
    expect(MIN_SCORED_ORIGINS).toBe(24)
    expect(QUANTILES).toEqual([0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95])
    expect(FORECAST_METHOD_IDS).toContain('futures')
  })

  it('buckets horizons for the scorecard', () => {
    expect(horizonBucketOf(1)).toBe('h1-3')
    expect(horizonBucketOf(4)).toBe('h4-6')
    expect(horizonBucketOf(12)).toBe('h7-12')
    expect(horizonBucketOf(13)).toBeNull()
    expect(horizonBucketOf(0)).toBeNull()
  })

  it('promotes a method only when it beats futures, significantly, on enough origins', () => {
    expect(validationStatus(0.9, 0.05, 30)).toBe('passed')
    expect(validationStatus(0.9, 0.2, 30)).toBe('failed')
    expect(validationStatus(1.05, 0.01, 30)).toBe('failed')
    expect(validationStatus(0.9, 0.05, 23)).toBe('untested')
    expect(validationStatus(null, 0.05, 30)).toBe('untested')
  })
})

describe('strategy constants', () => {
  it('documents the signal weights and the value trigger', () => {
    expect(SIGNAL_WEIGHTS).toEqual({ value: 1, seasonal: 1, forecast: 1, carry: 0.5, cot: 0.5 })
    expect(VALUE_TRIGGER).toEqual({ buyPct: 0.3, restrictPct: 0.8, lookbackMonths: 48 })
    expect(Object.keys(STRATEGY_LABEL)).toEqual(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight'])
  })
})
