// Last trading day of the STANDARD-month exchange option on a procurement hedge root. The option's
// time to expiry T is measured to this date (never to the future's own last trade, which comes
// weeks later), so the strategy's premium and the book's marks age the same way. PURE: dates are
// ISO strings on the rule-based CME calendar (shared/calendar/cme.ts), nothing reads "now".
// Rules, from the exchanges' contract specifications (read 2026-11-19):
// - CBOT grains and oilseeds (ZC corn, ZW SRW wheat, KE HRW wheat, ZM soybean meal): a standard
//   option expires on the last Friday that precedes the underlying future's first notice day by at
//   least two business days; when that Friday is not a business day, on the business day before
//   it. First notice day = the last business day of the month before the contract month. "By at
//   least two business days" counts the business days after the Friday up to and including the
//   first notice day (checked on published expiries: Jul-25 corn 2025-06-20 because 2025-06-27 is
//   one business day before FND 2025-06-30; Sep-25 2025-08-22; Dec-25 2025-11-21; Mar-26 2026-02-20).
//   Options are American-style; an option in the money at expiry is exercised automatically unless
//   the holder instructs otherwise. Exercise delivers ONE futures contract of the option's month.
// - ICE Sugar No. 11 (SB): the 15th calendar day of the month before the option month, or the first
//   business day after it when the 15th is a weekend or an exchange holiday. American-style;
//   automatic exercise at one tick or more in the money. The ICE US holiday set is approximated by
//   the CME set (the softs close on the same US holidays; ad-hoc ICE closures are not modelled).
// - Standard months only: the root's listed futures months. Serial months (an option on the next
//   listed future) and weekly or short-dated options are not modelled; a month the root does not
//   list returns null, as does the FX leg (an OTC FX option has no exchange calendar).
import { HEDGE_ROOT_SPECS, isHedgeRoot } from '../procurement.js'
import { addCalendarDays, businessDayOnOrAfter, dayOfWeek, isBusinessDay, previousBusinessDay } from '../calendar/cme.js'

export interface OptionExpiry {
  /** Last trading day of the option, YYYY-MM-DD. */
  lastTrade: string
  /** The underlying future's first notice day (CBOT) or null (ICE: the rule does not use it). */
  firstNotice: string | null
  exchange: 'CBOT' | 'ICE'
  exercise: 'american'
  /** What happens to an unhandled position at expiry. */
  autoExercise: string
  /** The rule in words, for a note or a tooltip. */
  rule: string
  /** What the calendar approximates (empty when nothing). */
  caveat: string
}

const CBOT_ROOTS = new Set(['ZC', 'ZW', 'KE', 'ZM'])
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

const pad = (n: number): string => String(n).padStart(2, '0')

/** The month before 'YYYY-MM' as [year, month]. */
function previousMonth(year: number, month: number): [number, number] {
  return month === 1 ? [year - 1, 12] : [year, month - 1]
}

/** Last business day of a calendar month. */
function lastBusinessDayOf(year: number, month: number): string {
  const [ny, nm] = month === 12 ? [year + 1, 1] : [year, month + 1]
  return previousBusinessDay(`${ny}-${pad(nm)}-01`)
}

/** Business days strictly after `from` up to and including `to`. */
function businessDaysAfter(from: string, to: string): number {
  let n = 0
  for (let d = addCalendarDays(from, 1); d <= to; d = addCalendarDays(d, 1)) if (isBusinessDay(d)) n++
  return n
}

/** CBOT standard-option expiry for a contract month (header). */
function cbotExpiry(year: number, month: number): { lastTrade: string; firstNotice: string } {
  const [py, pm] = previousMonth(year, month)
  const firstNotice = lastBusinessDayOf(py, pm)
  // The last Friday on or before the first notice day, then back a week until it precedes FND by ≥ 2 business days.
  let friday = addCalendarDays(firstNotice, -((dayOfWeek(firstNotice) - 5 + 7) % 7))
  while (businessDaysAfter(friday, firstNotice) < 2) friday = addCalendarDays(friday, -7)
  return { lastTrade: isBusinessDay(friday) ? friday : previousBusinessDay(friday), firstNotice }
}

/** ICE Sugar No. 11 option expiry: the 15th of the month before, or the next business day (header). */
function iceSugarExpiry(year: number, month: number): string {
  const [py, pm] = previousMonth(year, month)
  return businessDayOnOrAfter(`${py}-${pad(pm)}-15`)
}

/**
 * The standard option's last trading day for a hedge root and contract month 'YYYY-MM', or null
 * when the root has no listed option here (the FX leg, an unknown root) or does not list that
 * month. Throws on a malformed month.
 */
export function optionExpiry(root: string, contractMonth: string): OptionExpiry | null {
  const m = MONTH.exec(contractMonth)
  if (!m) throw new Error(`optionExpiry: contractMonth must be YYYY-MM (got ${contractMonth})`)
  if (!isHedgeRoot(root)) return null
  const spec = HEDGE_ROOT_SPECS[root]
  const year = Number(m[1])
  const month = Number(m[2])
  if (spec.kind !== 'commodity' || !spec.activeMonths.includes(month)) return null
  if (CBOT_ROOTS.has(root)) {
    const { lastTrade, firstNotice } = cbotExpiry(year, month)
    return {
      lastTrade,
      firstNotice,
      exchange: 'CBOT',
      exercise: 'american',
      autoExercise: 'in the money at expiry: exercised automatically into one future of the month per option',
      rule: 'last Friday preceding the first notice day of the future by at least two business days (business day before it when that Friday is a holiday)',
      caveat: 'CME holiday calendar is rule-based; ad-hoc closures are not modelled',
    }
  }
  if (root === 'SB') {
    return {
      lastTrade: iceSugarExpiry(year, month),
      firstNotice: null,
      exchange: 'ICE',
      exercise: 'american',
      autoExercise: 'one tick or more in the money at expiry: exercised automatically into one future of the month per option',
      rule: '15th calendar day of the month before the option month (first business day after it on a weekend or holiday)',
      caveat: 'ICE US holidays approximated by the CME set',
    }
  }
  return null
}
