// Release calendar service of the procurement data layer (Stage 7): what is about to be
// published, what was published last, and whether a verified release is close enough to hold a
// pricing decision back. A thin service over listCalendar() (repo.ts): it reads
// proc_release_calendar and writes nothing. Decisions a reader must know:
// - No hidden clock. Every function takes `now` (a Date, a calendar date read as the START of
//   that UTC day, or an ISO instant with a zone); anything else is a RangeError — also an instant
//   outside the years the stored shape can write (0000–9999) and a horizon that would end past
//   them, which the repository would otherwise refuse with its own error. Instants are compared
//   in milliseconds, never on second-rounded strings.
// - A release AT `now` has happened: `last` is the latest row at or before `now`, `next` and
//   every 'upcoming' row are strictly after it.
// - Blackout. `inBlackout` is true only when the NEXT row of the report is VERIFIED (tentative
//   false) and starts within RELEASE_BLACKOUT_HOURS (≤ 24 h) after `now`. A tentative placeholder
//   never triggers one — its date and hour are a pattern guess, display-grade only — and it is
//   not looked past: a verified row behind a tentative `next` does not trigger either (the seeded
//   conventions stamp a report at one hour of the day, so the two never sit less than 24 h apart).
//   `minutesToNext` rounds UP, so inBlackout ⇔ a verified next with minutesToNext ≤ 1,440.
// - The date-level rows (World Bank Pink Sheet, FAO Food Price Index: 00:00Z, time of day
//   unverified) count as released from the start of their day; they are tentative, so nothing
//   gates on them.
// - calendarView() is what GET /calendar serves: the rows of a window, the next row after `now`
//   and the WASDE / COT / ENSO states. The default window (CALENDAR_BACK_DAYS back to
//   CALENDAR_AHEAD_DAYS ahead of `now`) applies only when NEITHER bound is given; a given bound is
//   honoured as listCalendar() reads it (a bare `to` date includes its whole day) and the other
//   side stays open, so `from=2027-01-01` lists every 2027 row.
import { isCalendarDate } from '../../../shared/procurement.js'
import { isAvailableAtInput, releaseInstant, type CalendarRow } from '../../../shared/procurement/releases.js'
import { listCalendar } from './repo.js'

/** A verified release this close (hours, inclusive) puts its report in blackout. */
export const RELEASE_BLACKOUT_HOURS = 24
/** The default window of calendarView(): this many days before `now` … */
export const CALENDAR_BACK_DAYS = 7
/** … to this many days after it. */
export const CALENDAR_AHEAD_DAYS = 60

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
/** The first and the last instant the stored shape ('YYYY-MM-DDTHH:MM:SSZ') can write. */
const FIRST_INSTANT = '0000-01-01T00:00:00Z'
const LAST_INSTANT = '9999-12-31T23:59:59Z'
const FIRST_INSTANT_MS = Date.parse(FIRST_INSTANT)
const LAST_INSTANT_MS = Date.parse(LAST_INSTANT)

/** The reports the pages and the refresh layer track, in the calendar's seeded vocabulary. */
export const TRACKED_RELEASES = {
  wasde: { source: 'usda', report: 'WASDE' },
  cot: { source: 'cftc', report: 'COT' },
  enso: { source: 'noaa', report: 'ENSO diagnostic discussion' },
} as const
export type TrackedRelease = keyof typeof TRACKED_RELEASES

/**
 * `now` in epoch milliseconds: a Date, a calendar date (the start of that UTC day) or an ISO
 * instant with a zone, within the years the stored shape can write (a Date may lie outside them,
 * and so may a year-0000 or year-9999 instant once its offset is applied).
 */
function instantMs(now: Date | string, what: string): number {
  let ms: number
  if (now instanceof Date) {
    ms = now.getTime()
    if (!Number.isFinite(ms)) throw new RangeError(`${what}: now is an invalid Date`)
  } else {
    if (typeof now !== 'string' || !isAvailableAtInput(now)) {
      throw new RangeError(`${what}: now must be a Date, an ISO date (YYYY-MM-DD) or an ISO instant with a zone, got ${JSON.stringify(now)}`)
    }
    ms = Date.parse(isCalendarDate(now) ? `${now}T00:00:00Z` : now)
  }
  if (ms < FIRST_INSTANT_MS || ms > LAST_INSTANT_MS) {
    throw new RangeError(`${what}: now must lie between ${FIRST_INSTANT} and ${LAST_INSTANT}, got ${now instanceof Date ? now.toISOString() : JSON.stringify(now)}`)
  }
  return ms
}

const iso = (ms: number): string => new Date(ms).toISOString()
const at = (row: CalendarRow): number => Date.parse(row.releaseAt)

/**
 * The releases strictly after `now` and at or before `now + days`, ascending, optionally of one
 * publisher / report. `days` is a non-negative number (a fraction is a part of a day; 0 is empty)
 * and the horizon must end by 9999-12-31T23:59:59Z, the last instant the calendar can hold: a
 * longer one is a RangeError here, never the repository's refusal of a bound it cannot read.
 */
export function upcomingReleases(now: Date | string, days = 14, filter: { source?: string; report?: string } = {}): CalendarRow[] {
  const t = instantMs(now, 'upcomingReleases')
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 0) throw new RangeError(`upcomingReleases: days must be a non-negative number, got ${String(days)}`)
  const end = t + days * DAY_MS
  // `!(end <= …)` also refuses the Infinity an enormous finite `days` multiplies into.
  if (!(end <= LAST_INSTANT_MS)) throw new RangeError(`upcomingReleases: now + days must not pass ${LAST_INSTANT}, got days ${String(days)}`)
  return listCalendar({ from: iso(t), to: iso(end), source: filter.source, report: filter.report }).filter((r) => at(r) > t)
}

/** The first release strictly after `now`, optionally of one publisher / report; null when none is scheduled. */
export function nextRelease(now: Date | string, filter: { source?: string; report?: string } = {}): CalendarRow | null {
  const t = instantMs(now, 'nextRelease')
  return listCalendar({ from: iso(t), source: filter.source, report: filter.report }).find((r) => at(r) > t) ?? null
}

export interface ReleaseState {
  /** The latest row at or before `now` (a tentative row included; its own `tentative` field says so); null when none. */
  last: CalendarRow | null
  /** The first row strictly after `now`; null when nothing is scheduled. */
  next: CalendarRow | null
  /** Whole minutes from `now` to `next`, rounded up (never 0 before the release); null without a next row. */
  minutesToNext: number | null
  /** True only when `next` is verified (tentative false) and starts within RELEASE_BLACKOUT_HOURS after `now`. */
  inBlackout: boolean
}

/** Where one report stands at `now`: the last and the next row, the minutes to the next and the blackout flag. */
export function releaseState(source: string, report: string, now: Date | string): ReleaseState {
  const t = instantMs(now, 'releaseState')
  let last: CalendarRow | null = null
  let next: CalendarRow | null = null
  for (const row of listCalendar({ source, report })) {
    if (at(row) > t) {
      next = row
      break
    }
    last = row
  }
  const msToNext = next ? at(next) - t : null
  return {
    last,
    next,
    minutesToNext: msToNext == null ? null : Math.ceil(msToNext / MINUTE_MS),
    inBlackout: next != null && msToNext != null && !next.tentative && msToNext <= RELEASE_BLACKOUT_HOURS * HOUR_MS,
  }
}

/** releaseState() of a tracked report ('wasde' | 'cot' | 'enso'). */
export function trackedReleaseState(id: TrackedRelease, now: Date | string): ReleaseState {
  const { source, report } = TRACKED_RELEASES[id]
  return releaseState(source, report, now)
}

/** The WASDE, COT and ENSO states at `now`. */
export function trackedReleaseStates(now: Date | string): Record<TrackedRelease, ReleaseState> {
  return { wasde: trackedReleaseState('wasde', now), cot: trackedReleaseState('cot', now), enso: trackedReleaseState('enso', now) }
}

/**
 * One sentence for a summary line: 'next WASDE-678 2026-12-10T17:00:00Z', the same with
 * ' (tentative)' for a placeholder, 'no release scheduled' without a next row. PURE.
 */
export function releaseLine(state: Pick<ReleaseState, 'next'>): string {
  const next = state.next
  return next ? `next ${next.label} ${next.releaseAt}${next.tentative ? ' (tentative)' : ''}` : 'no release scheduled'
}

/** The filters of GET /calendar (calendarQuerySchema): a release_at window and the publisher / report. */
export interface CalendarQuery {
  /** Date or instant; a bare date is the start of that UTC day. */
  from?: string
  /** Date or instant; a bare date INCLUDES that whole UTC day. */
  to?: string
  source?: string
  report?: string
}

export interface CalendarView {
  /** `now` as a stored-shape instant ('YYYY-MM-DDTHH:MM:SSZ', a fraction rounded down). */
  now: string
  /** The window applied, as instants; null on a side left open. */
  from: string | null
  to: string | null
  /** The rows of the window, ascending, within the publisher / report filter. */
  rows: CalendarRow[]
  /** The first row strictly after `now` within the publisher / report filter — whatever the window. */
  next: CalendarRow | null
  /** The tracked reports' states at `now` — whatever the window and the filter. */
  states: Record<TrackedRelease, ReleaseState>
}

/**
 * What GET /calendar serves at `now`. Without `from` AND without `to` the window is
 * CALENDAR_BACK_DAYS before `now` to CALENDAR_AHEAD_DAYS after it (held within the instants the
 * calendar can store); a given bound is passed to listCalendar() as it is and the other side
 * stays open. A bound that is neither a date nor a zoned instant throws the repository's
 * ProcDataError.
 */
export function calendarView(now: Date | string, query: CalendarQuery = {}): CalendarView {
  const t = instantMs(now, 'calendarView')
  const open = query.from == null && query.to == null
  const from = open ? iso(Math.max(FIRST_INSTANT_MS, t - CALENDAR_BACK_DAYS * DAY_MS)) : query.from
  const to = open ? iso(Math.min(LAST_INSTANT_MS, t + CALENDAR_AHEAD_DAYS * DAY_MS)) : query.to
  // listCalendar validates and reads the bounds (a bare `to` date includes its day); the echo below uses the same edges.
  const rows = listCalendar({ from, to, source: query.source, report: query.report })
  return {
    now: releaseInstant(iso(t), 'asOf'),
    from: from == null ? null : releaseInstant(from, 'start'),
    to: to == null ? null : releaseInstant(to, 'end'),
    rows,
    next: nextRelease(now, { source: query.source, report: query.report }),
    states: trackedReleaseStates(now),
  }
}
