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
    expect(availableAt(procSeries('PMAIZMTUSDM')!, '2026-09-01')).toBe('2026-09-26')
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
    expect(Object.keys(STRATEGY_LABEL)).toEqual(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'perfect_foresight'])
  })
})
