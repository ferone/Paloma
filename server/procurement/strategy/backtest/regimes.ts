// Shock windows of the decision backtest (Stage 9, facts §4 "Statistics"): the Philippine buyer's
// own exogenous, dated events (blueprint D, BD:415) joined with the quant engine's windows of the
// line's asset class (server/quant/validation/regimes.ts regimesForAsset: grain = US-Drought-2012,
// COVID-Ethanol-2020, Black-Sea-2022; soft = COVID-Ethanol-Parity-2020, Brazil-Frost-2021,
// India-Export-Curbs-2023). The engine reports the saving with each window's months removed and
// whether it survives. Decisions a reader must know:
// - The list is FROZEN like the quant lists: a window is a documented exogenous event with its
//   dates, never a price-pattern read. Peso-2026 and El-Nino-2026-27 sit at the very end of the
//   stored history (they can hold few or no backtest months yet).
// - The join de-duplicates by NAME, the asset class's window winning a tie (Black-Sea-2022 is in
//   both lists with the same dates), and orders by start then name. The quant arrays are shared
//   module state: they are copied, never mutated.
// - A month belongs to a window when at least one of its days falls inside [start, end] (both
//   inclusive): Black-Sea-2022 (2022-02-24 → 2022-07-31) holds Feb…Jul 2022.
// PURE: no database, no clock.
import { MONTH_RE, addMonths, isCalendarDate, monthOf } from '../../../../shared/procurement.js'
import type { AssetId } from '../../../../shared/universe.js'
import { regimesForAsset, type RegimeWindow } from '../../../quant/validation/regimes.js'

export type { RegimeWindow }

/** The Philippine buyer's shock windows (BD:415), frozen: exogenous dated events only. */
export const PH_REGIME_WINDOWS: readonly RegimeWindow[] = Object.freeze([
  { name: 'ASF-2019-21', start: '2019-08-01', end: '2021-12-31', note: 'African swine fever cut the Philippine hog herd from 12.7M (Jan 2019) toward 8.8M; feed demand fell.' },
  { name: 'COVID-2020', start: '2020-03-01', end: '2020-06-30', note: 'Pandemic logistics and demand shock.' },
  { name: 'Black-Sea-2022', start: '2022-02-24', end: '2022-07-31', note: 'Ukraine export closure; wheat limit-up.' },
  { name: 'Peso-2026', start: '2026-07-01', end: '2026-12-31', note: 'USD/PHP from 56.75 (Jul-2025) to a 64.06 BSP high (29 Oct 2026).' },
  { name: 'El-Nino-2026-27', start: '2026-09-01', end: '2027-06-30', note: 'CPC El Niño advisory (ONI +2.46 ASO 2026); PAGASA very strong El Niño.' },
].map((w) => Object.freeze({ ...w })))

const byStartThenName = (a: RegimeWindow, b: RegimeWindow): number => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/**
 * The windows a line's decision backtest is judged against: regimesForAsset(asset) ∪
 * PH_REGIME_WINDOWS, de-duplicated by name (the asset class's window wins), ordered by start then
 * name. Fresh copies: mutating the result never touches either source list. PURE.
 */
export function backtestRegimes(asset: AssetId): RegimeWindow[] {
  const byName = new Map<string, RegimeWindow>()
  for (const w of [...regimesForAsset(asset), ...PH_REGIME_WINDOWS]) if (!byName.has(w.name)) byName.set(w.name, { ...w })
  return [...byName.values()].sort(byStartThenName)
}

/** The months ('YYYY-MM') with at least one day inside the window, both ends inclusive; throws on a window that is not two calendar dates in order. PURE. */
export function regimeMonths(window: RegimeWindow): string[] {
  if (!isCalendarDate(window.start) || !isCalendarDate(window.end) || window.end < window.start) {
    throw new Error(`regimeMonths: ${window.name} must run between two calendar dates in order (got ${window.start} → ${window.end})`)
  }
  const out: string[] = []
  for (let m = monthOf(window.start); m <= monthOf(window.end); m = addMonths(m, 1)) out.push(m)
  return out
}

/** The names of the windows a month ('YYYY-MM') overlaps, in the order given; throws on a malformed month. PURE. */
export function regimesOfMonth(month: string, windows: readonly RegimeWindow[]): string[] {
  if (!MONTH_RE.test(month)) throw new Error(`regimesOfMonth: month must be YYYY-MM (got ${month})`)
  return windows.filter((w) => monthOf(w.start) <= month && month <= monthOf(w.end)).map((w) => w.name)
}
