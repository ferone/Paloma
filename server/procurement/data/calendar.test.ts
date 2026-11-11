// Release calendar service (Stage 7 part B, U6a) on the seeded calendar of an in-memory database:
// the 29 rows of RELEASE_CALENDAR_ROWS (WASDE-677 2026-11-10T17:00Z and WASDE-678 2026-12-10T17:00Z
// verified, twelve tentative 2027 WASDE placeholders, the COT, ENSO, Pink Sheet and FAO rows).
// Every case passes its own `now`; nothing here reads the wall clock.
import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import type { CalendarRow } from '../../../shared/procurement/releases.js'
import {
  CALENDAR_AHEAD_DAYS,
  CALENDAR_BACK_DAYS,
  RELEASE_BLACKOUT_HOURS,
  TRACKED_RELEASES,
  calendarView,
  nextRelease,
  releaseLine,
  releaseState,
  trackedReleaseState,
  trackedReleaseStates,
  upcomingReleases,
} from './calendar.js'
import { ProcDataError, RELEASE_CALENDAR_ROWS, deleteCalendarRows, upsertCalendarRows } from './repo.js'

beforeEach(() => {
  useTestDb()
})

const brief = (rows: CalendarRow[]): string[] => rows.map((r) => `${r.releaseAt} ${r.source}/${r.report}${r.tentative ? ' (tentative)' : ''}`)
const wasde = (now: Date | string) => releaseState('usda', 'WASDE', now)

describe('constants', () => {
  it('pins the blackout, the default window and the tracked reports in the seeded vocabulary', () => {
    expect(RELEASE_BLACKOUT_HOURS).toBe(24)
    expect([CALENDAR_BACK_DAYS, CALENDAR_AHEAD_DAYS]).toEqual([7, 60])
    expect(TRACKED_RELEASES).toEqual({
      wasde: { source: 'usda', report: 'WASDE' },
      cot: { source: 'cftc', report: 'COT' },
      enso: { source: 'noaa', report: 'ENSO diagnostic discussion' },
    })
    // Each tracked pair exists in the seed, so a state is never empty by a misspelt name.
    for (const { source, report } of Object.values(TRACKED_RELEASES)) {
      expect(RELEASE_CALENDAR_ROWS.some((r) => r.source === source && r.report === report), `${source}/${report}`).toBe(true)
    }
  })
})

describe('upcomingReleases', () => {
  it('lists the next 14 days by default, ascending', () => {
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z'))).toEqual([
      '2026-11-10T17:00:00Z usda/Crop Production',
      '2026-11-10T17:00:00Z usda/WASDE',
      '2026-11-12T15:00:00Z noaa/ENSO diagnostic discussion',
      '2026-11-16T20:30:00Z cftc/COT',
      '2026-11-20T20:30:00Z cftc/COT',
    ])
  })

  it('takes the horizon in days and keeps the tentative rows, flagged', () => {
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z', 30))).toEqual([
      '2026-11-10T17:00:00Z usda/Crop Production',
      '2026-11-10T17:00:00Z usda/WASDE',
      '2026-11-12T15:00:00Z noaa/ENSO diagnostic discussion',
      '2026-11-16T20:30:00Z cftc/COT',
      '2026-11-20T20:30:00Z cftc/COT',
      '2026-11-30T20:30:00Z cftc/COT (tentative)',
      '2026-12-03T00:00:00Z worldbank/Pink Sheet (tentative)',
      '2026-12-04T00:00:00Z fao/FAO Food Price Index (tentative)',
      '2026-12-04T20:30:00Z cftc/COT',
    ])
    expect(upcomingReleases('2026-11-09T12:00:00Z', 0)).toEqual([])
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z', 1.5))).toEqual(['2026-11-10T17:00:00Z usda/Crop Production', '2026-11-10T17:00:00Z usda/WASDE'])
  })

  it('a release AT now is no longer upcoming; one exactly at the end of the horizon still is', () => {
    expect(brief(upcomingReleases('2026-11-10T16:59:59Z', 1))).toEqual(['2026-11-10T17:00:00Z usda/Crop Production', '2026-11-10T17:00:00Z usda/WASDE'])
    expect(upcomingReleases('2026-11-10T17:00:00Z', 1)).toEqual([])
    expect(brief(upcomingReleases('2026-11-09T17:00:00Z', 1))).toEqual(['2026-11-10T17:00:00Z usda/Crop Production', '2026-11-10T17:00:00Z usda/WASDE'])
    expect(upcomingReleases('2026-11-09T16:59:59Z', 1)).toEqual([])
    // Compared in milliseconds: half a second before the release it is still upcoming, half a second after it is not.
    expect(upcomingReleases('2026-11-10T16:59:59.500Z', 1)).toHaveLength(2)
    expect(upcomingReleases('2026-11-10T17:00:00.500Z', 1)).toEqual([])
  })

  it('reads now as a Date, a bare date (the start of that UTC day) or an instant with an offset; filters by publisher / report', () => {
    const fromDate = upcomingReleases(new Date('2026-11-09T12:00:00Z'))
    expect(fromDate).toEqual(upcomingReleases('2026-11-09T12:00:00Z'))
    expect(upcomingReleases('2026-11-09T20:00:00+08:00')).toEqual(fromDate)
    expect(brief(upcomingReleases('2026-11-10', 1))).toEqual(['2026-11-10T17:00:00Z usda/Crop Production', '2026-11-10T17:00:00Z usda/WASDE'])
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z', 60, { source: 'usda', report: 'WASDE' }))).toEqual(['2026-11-10T17:00:00Z usda/WASDE', '2026-12-10T17:00:00Z usda/WASDE'])
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z', 14, { source: 'cftc' }))).toEqual(['2026-11-16T20:30:00Z cftc/COT', '2026-11-20T20:30:00Z cftc/COT'])
    expect(upcomingReleases('2026-11-09T12:00:00Z', 14, { source: 'nobody' })).toEqual([])
  })

  it('refuses a now or a horizon it cannot read', () => {
    expect(() => upcomingReleases('2026-11-09 12:00')).toThrow(RangeError)
    expect(() => upcomingReleases('2026-11-09T12:00:00')).toThrow(/now must be a Date, an ISO date \(YYYY-MM-DD\) or an ISO instant with a zone/)
    expect(() => upcomingReleases('2026-02-30')).toThrow(RangeError)
    expect(() => upcomingReleases(new Date('nope'))).toThrow(/invalid Date/)
    expect(() => upcomingReleases('2026-11-09', -1)).toThrow(/days must be a non-negative number/)
    expect(() => upcomingReleases('2026-11-09', Number.NaN)).toThrow(RangeError)
    expect(() => upcomingReleases('2026-11-09', Number.POSITIVE_INFINITY)).toThrow(/days must be a non-negative number/)
  })

  it('refuses a horizon that ends past the last instant the calendar can hold — its own RangeError, not the repository refusal', () => {
    // 3,000,000 days end in the year 10240: the bound would reach listCalendar as '+010240-…' and come back a ProcDataError.
    for (const days of [3_000_000, 1e9, Number.MAX_VALUE]) {
      expect(() => upcomingReleases('2026-11-09T12:00:00Z', days), String(days)).toThrow(RangeError)
      expect(() => upcomingReleases('2026-11-09T12:00:00Z', days), String(days)).toThrow(`upcomingReleases: now + days must not pass 9999-12-31T23:59:59Z, got days ${String(days)}`)
      expect(() => upcomingReleases('2026-11-09T12:00:00Z', days), String(days)).not.toThrow(ProcDataError)
    }
    // The longest horizon that still ends inside year 9999 is served: 2,912,130 whole days from this instant.
    expect(brief(upcomingReleases('2026-11-09T12:00:00Z', 2_912_130)).slice(-1)).toEqual(['2027-12-10T17:00:00Z usda/WASDE (tentative)'])
    expect(() => upcomingReleases('2026-11-09T12:00:00Z', 2_912_131)).toThrow(/must not pass/)
    expect(upcomingReleases('9999-12-30T23:59:59Z', 1)).toEqual([])
    expect(() => upcomingReleases('9999-12-30T23:59:59Z', 1.001)).toThrow(/must not pass/)
  })

  it('refuses a now outside the years the calendar can write, whatever the function', () => {
    const far = new Date(Date.UTC(10000, 0, 1))
    expect(() => upcomingReleases(far)).toThrow(RangeError)
    expect(() => upcomingReleases(far)).toThrow('upcomingReleases: now must lie between 0000-01-01T00:00:00Z and 9999-12-31T23:59:59Z, got +010000-01-01T00:00:00.000Z')
    expect(() => nextRelease(far)).toThrow(/nextRelease: now must lie between/)
    expect(() => wasde(far)).toThrow(/releaseState: now must lie between/)
    expect(() => calendarView(far)).toThrow(/calendarView: now must lie between/)
    // A string of year 9999 or 0000 leaves the range once its offset is applied.
    expect(() => nextRelease('9999-12-31T23:59:59-01:00')).toThrow(RangeError)
    expect(() => nextRelease('0000-01-01T00:00:00+01:00')).toThrow(/now must lie between .* got "0000-01-01T00:00:00\+01:00"/)
    // The edges themselves are read, and the default window of calendarView stays inside them.
    expect(nextRelease('9999-12-31T23:59:59Z')).toBeNull()
    expect(nextRelease('0000-01-01')).toMatchObject({ releaseAt: '2026-11-04T00:00:00Z' })
    expect(calendarView('9999-12-31T23:59:59Z')).toMatchObject({ now: '9999-12-31T23:59:59Z', from: '9999-12-24T23:59:59Z', to: '9999-12-31T23:59:59Z', rows: [], next: null })
    expect(calendarView('0000-01-01')).toMatchObject({ now: '0000-01-01T00:00:00Z', from: '0000-01-01T00:00:00Z', to: '0000-03-01T00:00:00Z', rows: [] })
  })
})

describe('releaseState', () => {
  it('2026-11-09T12:00Z: the next WASDE is 2026-11-10T17:00Z, 1,740 minutes away, no blackout yet', () => {
    const s = wasde('2026-11-09T12:00:00Z')
    expect(s.last).toBeNull()
    expect(s.next).toMatchObject({ source: 'usda', report: 'WASDE', releaseAt: '2026-11-10T17:00:00Z', label: 'WASDE-677', tentative: false })
    expect(s.minutesToNext).toBe(1740)
    expect(s.inBlackout).toBe(false)
  })

  it('the blackout starts exactly 24 h before a verified release and not one second earlier', () => {
    expect(wasde('2026-11-09T17:00:00Z')).toMatchObject({ minutesToNext: 1440, inBlackout: true })
    expect(wasde('2026-11-09T16:59:59Z')).toMatchObject({ minutesToNext: 1441, inBlackout: false })
    expect(wasde('2026-11-09T16:59:59.999Z').inBlackout).toBe(false)
    expect(wasde('2026-11-10T16:59:59Z')).toMatchObject({ minutesToNext: 1, inBlackout: true })
    expect(wasde(new Date('2026-11-10T12:00:00Z'))).toMatchObject({ minutesToNext: 300, inBlackout: true })
  })

  it('at the release instant the release is the last row and the next one is WASDE-678', () => {
    const s = wasde('2026-11-10T17:00:00Z')
    expect(s.last).toMatchObject({ label: 'WASDE-677', releaseAt: '2026-11-10T17:00:00Z' })
    expect(s.next).toMatchObject({ label: 'WASDE-678', releaseAt: '2026-12-10T17:00:00Z', tentative: false })
    expect(s.minutesToNext).toBe(30 * 1440)
    expect(s.inBlackout).toBe(false)
    // One millisecond earlier the release is still ahead.
    expect(wasde('2026-11-10T16:59:59.999Z')).toMatchObject({ last: null, minutesToNext: 1, inBlackout: true })
    expect(wasde('2026-11-10T16:59:59.999Z').next?.label).toBe('WASDE-677')
  })

  it('a tentative next row never triggers a blackout, however close', () => {
    const s = wasde('2027-01-12T00:00:00Z')
    expect(s.last).toMatchObject({ label: 'WASDE-678', tentative: false })
    expect(s.next).toMatchObject({ releaseAt: '2027-01-12T17:00:00Z', label: 'WASDE (January 2027)', tentative: true })
    expect(s.minutesToNext).toBe(17 * 60)
    expect(s.inBlackout).toBe(false)
    expect(wasde('2027-01-12T16:59:59Z')).toMatchObject({ minutesToNext: 1, inBlackout: false })

    // The same instant stored as a verified row gates.
    upsertCalendarRows([{ source: 'usda', report: 'WASDE', releaseAt: '2027-01-12T17:00:00Z', label: 'WASDE-679', tentative: false, note: null }])
    expect(wasde('2027-01-12T00:00:00Z')).toMatchObject({ minutesToNext: 1020, inBlackout: true })
    expect(wasde('2027-01-12T00:00:00Z').next?.label).toBe('WASDE-679')
  })

  it('the last row may be a tentative one, flagged by its own field', () => {
    const s = releaseState('cftc', 'COT', '2026-12-01T00:00:00Z')
    expect(s.last).toMatchObject({ releaseAt: '2026-11-30T20:30:00Z', tentative: true })
    expect(s.next).toMatchObject({ releaseAt: '2026-12-04T20:30:00Z', tentative: false })
    expect(s.inBlackout).toBe(false)
  })

  it('answers an explicit empty state past the last row and for a report the calendar does not hold', () => {
    const past = wasde('2028-01-01')
    expect(past.last).toMatchObject({ releaseAt: '2027-12-10T17:00:00Z', tentative: true })
    expect(past).toMatchObject({ next: null, minutesToNext: null, inBlackout: false })
    expect(releaseState('usda', 'Grain Stocks', '2026-11-09')).toEqual({ last: null, next: null, minutesToNext: null, inBlackout: false })
    deleteCalendarRows({ source: 'usda', report: 'WASDE' })
    expect(wasde('2026-11-09T12:00:00Z')).toEqual({ last: null, next: null, minutesToNext: null, inBlackout: false })
  })

  it('refuses a now it cannot read', () => {
    expect(() => wasde('yesterday')).toThrow(RangeError)
    expect(() => wasde('2026-11-09T12:00:00')).toThrow(/releaseState: now must be/)
    expect(() => wasde(new Date(Number.NaN))).toThrow(/releaseState: now is an invalid Date/)
  })
})

describe('tracked reports', () => {
  it('serves the WASDE, COT and ENSO states of one instant', () => {
    const s = trackedReleaseStates('2026-11-11T12:00:00Z')
    expect(Object.keys(s)).toEqual(['wasde', 'cot', 'enso'])
    expect(s.wasde).toMatchObject({ minutesToNext: 29 * 1440 + 300, inBlackout: false })
    expect(s.wasde.last?.label).toBe('WASDE-677')
    expect(s.wasde.next?.label).toBe('WASDE-678')
    expect(s.cot.last).toBeNull()
    expect(s.cot.next).toMatchObject({ releaseAt: '2026-11-16T20:30:00Z', tentative: false })
    expect(s.enso.next).toMatchObject({ releaseAt: '2026-11-12T15:00:00Z', tentative: false })
    expect(s.enso).toMatchObject({ minutesToNext: 27 * 60, inBlackout: false })
    expect(trackedReleaseState('enso', '2026-11-11T15:00:00Z')).toMatchObject({ minutesToNext: 1440, inBlackout: true })
    expect(trackedReleaseState('wasde', '2026-11-11T12:00:00Z')).toEqual(s.wasde)
    expect(trackedReleaseState('cot', '2026-11-11T12:00:00Z')).toEqual(releaseState('cftc', 'COT', '2026-11-11T12:00:00Z'))
  })
})

describe('releaseLine', () => {
  it('writes one sentence: the next release, a tentative one flagged, or none scheduled', () => {
    expect(releaseLine(wasde('2026-11-10T17:00:00Z'))).toBe('next WASDE-678 2026-12-10T17:00:00Z')
    expect(releaseLine(wasde('2026-11-09T12:00:00Z'))).toBe('next WASDE-677 2026-11-10T17:00:00Z')
    expect(releaseLine(wasde('2026-12-10T17:00:00Z'))).toBe('next WASDE (January 2027) 2027-01-12T17:00:00Z (tentative)')
    expect(releaseLine(wasde('2028-01-01'))).toBe('no release scheduled')
    expect(releaseLine({ next: null })).toBe('no release scheduled')
    expect(releaseLine({ next: { source: 'cftc', report: 'COT', releaseAt: '2026-11-16T20:30:00Z', label: 'COT (positions as of 10-Nov-2026)', tentative: false, note: null } })).toBe(
      'next COT (positions as of 10-Nov-2026) 2026-11-16T20:30:00Z',
    )
  })
})

describe('nextRelease', () => {
  it('is the first row strictly after now, optionally of one publisher or report', () => {
    expect(nextRelease('2026-11-09T12:00:00Z')).toMatchObject({ source: 'usda', report: 'Crop Production', releaseAt: '2026-11-10T17:00:00Z' })
    expect(nextRelease('2026-11-10T17:00:00Z')).toMatchObject({ source: 'noaa', releaseAt: '2026-11-12T15:00:00Z' })
    expect(nextRelease('2026-11-09T12:00:00Z', { source: 'cftc' })).toMatchObject({ report: 'COT', releaseAt: '2026-11-16T20:30:00Z' })
    expect(nextRelease('2026-11-09T12:00:00Z', { report: 'Pink Sheet' })).toMatchObject({ source: 'worldbank', releaseAt: '2026-12-03T00:00:00Z', tentative: true })
    expect(nextRelease('2026-11-09T12:00:00Z', { source: 'usda', report: 'WASDE' })).toEqual(wasde('2026-11-09T12:00:00Z').next)
    expect(nextRelease('2028-01-01')).toBeNull()
    expect(nextRelease('2026-11-09T12:00:00Z', { source: 'nobody' })).toBeNull()
  })
})

describe('calendarView', () => {
  it('without bounds serves 7 days back to 60 days ahead of now, the next row and the three states', () => {
    const v = calendarView('2026-11-09T12:00:00Z')
    expect(v.now).toBe('2026-11-09T12:00:00Z')
    expect([v.from, v.to]).toEqual(['2026-11-02T12:00:00Z', '2027-01-08T12:00:00Z'])
    expect(brief(v.rows)).toEqual([
      '2026-11-04T00:00:00Z worldbank/Pink Sheet (tentative)',
      '2026-11-06T00:00:00Z fao/FAO Food Price Index (tentative)',
      '2026-11-10T17:00:00Z usda/Crop Production',
      '2026-11-10T17:00:00Z usda/WASDE',
      '2026-11-12T15:00:00Z noaa/ENSO diagnostic discussion',
      '2026-11-16T20:30:00Z cftc/COT',
      '2026-11-20T20:30:00Z cftc/COT',
      '2026-11-30T20:30:00Z cftc/COT (tentative)',
      '2026-12-03T00:00:00Z worldbank/Pink Sheet (tentative)',
      '2026-12-04T00:00:00Z fao/FAO Food Price Index (tentative)',
      '2026-12-04T20:30:00Z cftc/COT',
      '2026-12-10T15:00:00Z noaa/ENSO diagnostic discussion',
      '2026-12-10T17:00:00Z usda/Crop Production',
      '2026-12-10T17:00:00Z usda/WASDE',
      '2026-12-11T20:30:00Z cftc/COT',
      '2026-12-18T20:30:00Z cftc/COT',
      '2026-12-28T20:30:00Z cftc/COT (tentative)',
    ])
    expect(v.next).toMatchObject({ source: 'usda', report: 'Crop Production', releaseAt: '2026-11-10T17:00:00Z' })
    expect(v.states).toEqual(trackedReleaseStates('2026-11-09T12:00:00Z'))
    expect(v.states.wasde).toMatchObject({ minutesToNext: 1740, inBlackout: false })
  })

  it('reports now in the stored shape (a fraction rounded down) for a Date, a fractional instant and a bare date', () => {
    expect(calendarView(new Date('2026-11-09T12:00:00.750Z')).now).toBe('2026-11-09T12:00:00Z')
    expect(calendarView('2026-11-09T20:00:00.750+08:00').now).toBe('2026-11-09T12:00:00Z')
    expect(calendarView('2026-11-09').now).toBe('2026-11-09T00:00:00Z')
    // The default window keeps the listCalendar edges: `from` rounds up, `to` rounds down.
    const v = calendarView('2026-11-09T12:00:00.750Z')
    expect([v.from, v.to]).toEqual(['2026-11-02T12:00:01Z', '2027-01-08T12:00:00Z'])
  })

  it('honours a given bound as it is and leaves the other side open', () => {
    const y2027 = calendarView('2026-11-09T12:00:00Z', { from: '2027-01-01' })
    expect([y2027.from, y2027.to]).toEqual(['2027-01-01T00:00:00Z', null])
    expect(y2027.rows).toHaveLength(12)
    expect(y2027.rows.every((r) => r.source === 'usda' && r.report === 'WASDE' && r.tentative)).toBe(true)
    expect(y2027.next?.releaseAt).toBe('2026-11-10T17:00:00Z')

    // A bare `to` date includes its whole day: the 17:00Z release of 2026-12-10 is in.
    const upTo = calendarView('2026-11-09T12:00:00Z', { to: '2026-12-10' })
    expect([upTo.from, upTo.to]).toEqual([null, '2026-12-10T23:59:59Z'])
    expect(brief(upTo.rows).slice(-3)).toEqual(['2026-12-10T15:00:00Z noaa/ENSO diagnostic discussion', '2026-12-10T17:00:00Z usda/Crop Production', '2026-12-10T17:00:00Z usda/WASDE'])
    expect(upTo.rows[0].releaseAt).toBe('2026-11-04T00:00:00Z')
    expect(upTo.rows).toHaveLength(14)

    // An instant `to` is exact: 16:59:59Z stops short of the release.
    expect(brief(calendarView('2026-11-09T12:00:00Z', { from: '2026-12-10', to: '2026-12-10T16:59:59Z' }).rows)).toEqual(['2026-12-10T15:00:00Z noaa/ENSO diagnostic discussion'])
    expect(calendarView('2026-11-09T12:00:00Z', { from: '2026-12-11', to: '2026-12-10' }).rows).toEqual([])
  })

  it('filters rows and next by publisher / report; the states stay the three tracked ones', () => {
    const v = calendarView('2026-11-11T12:00:00Z', { source: 'usda', report: 'WASDE' })
    expect(brief(v.rows)).toEqual(['2026-11-10T17:00:00Z usda/WASDE', '2026-12-10T17:00:00Z usda/WASDE'])
    expect(v.next).toMatchObject({ label: 'WASDE-678' })
    expect(v.states).toEqual(trackedReleaseStates('2026-11-11T12:00:00Z'))
    const cot = calendarView('2026-11-11T12:00:00Z', { source: 'cftc' })
    expect(cot.rows.every((r) => r.source === 'cftc')).toBe(true)
    expect(cot.next?.releaseAt).toBe('2026-11-16T20:30:00Z')
    const none = calendarView('2026-11-11T12:00:00Z', { source: 'nobody' })
    expect(none).toMatchObject({ rows: [], next: null })
    expect(none.states.wasde.next?.label).toBe('WASDE-678')
  })

  it('past the last row: no next, the window still echoed', () => {
    const v = calendarView('2028-03-01T00:00:00Z')
    expect(v).toMatchObject({ rows: [], next: null, from: '2028-02-23T00:00:00Z', to: '2028-04-30T00:00:00Z' })
    expect(v.states.wasde).toMatchObject({ next: null, minutesToNext: null, inBlackout: false })
  })

  it('a bound that is neither a date nor a zoned instant is the repository refusal; a bad now is a RangeError', () => {
    expect(() => calendarView('2026-11-09T12:00:00Z', { from: 'last week' })).toThrow(ProcDataError)
    expect(() => calendarView('2026-11-09T12:00:00Z', { to: '2026-02-30' })).toThrow(/listCalendar: to/)
    expect(() => calendarView('soon')).toThrow(RangeError)
  })
})
