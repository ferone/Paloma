// The price target of the forecasting pipeline (Stage 8, facts §2.4) and the contract-bar reads the
// whole export layer shares. y(M) for a delivery month M is the MEAN of the daily closes, dated
// inside calendar month M, of the contract covering M — the first active month on or after M whose
// contract still TRADES in M (tradingCoverMonth: its last trade, from the exchange calendar of
// server/quant/universe/contracts.ts, falls on or after the first day of M). February and March
// corn both price off ZCH, which trades until the business day before the 15th of March; an ICE
// No. 11 sugar contract stops on the last business day of the month BEFORE its contract month, so
// March sugar prices off SBK (May), not the expired SBH — the strip uses the same rule, so a target
// and its futures benchmark always name one contract. Converted to USD/t with the universe tonne
// factor (usdPerTonne: ¢/bu × 0.393683 for corn). Decisions a reader must know:
// - Floor. A month needs MIN_TARGET_BARS = 5 closes (shared/procurement/forecast.ts; facts §2.4 — not
//   the blueprint's 10: a contract trades only 9–10 sessions in its own expiry month). Below the floor
//   a month INSIDE the series is a GAP: its row keeps the contract and the count with an empty y,
//   it is listed in `gaps`, and nothing is refused here — the Python loader refuses a gapped series
//   and names the months. Months before the first month that meets the floor are the start of the
//   history, not gaps: they are skipped and said in `notes`. (Under the plain "first active month on
//   or after M" rule every SB delivery month was a gap of 0 — 32 of 95 months on the demo database —
//   which tradingCoverMonth removes.)
// - Complete months only. The as-of only CUTS the bars (nothing dated after it is read). A month is
//   a target only when it has ended AND the store holds a bar of the root dated after its last day:
//   on a stale database (the nightly pull failed) a month the calendar has closed but whose last
//   sessions are missing is never averaged — it waits, and `notes` says why. Since every bar read
//   is on or before the as-of, the as-of month itself (not ended, even on its last day) is never a
//   target. A live vintage is immutable: a partial month must never become one's origin value.
// - Same symbols as prices.ts. The symbols and roots are prices.ts's (contractSymbol, rootOf; the
//   covering rule starts from its coveringMonth); the bars are the root's canonical contract symbols in contract_bars
//   ('ZCH27': root, month code, two-digit year — never a continuous front) with close > 0, the GLOB
//   and filter prices.ts uses. No later-contract substitution (deliverySettle) and no snapshot
//   fallback (settleFor): a target is the covering contract's own closes or a gap.
// PURE helpers take the bars as parameters; readRootContractBars / priceTargetSeries are the readers.
import { getDb } from '../../db/client.js'
import { MIN_TARGET_BARS, MIN_TRAIN_MONTHS } from '../../../shared/procurement/forecast.js'
import { HEDGE_ROOT_SPECS, PROC_COMMODITIES, addMonths, isCalendarDate, isMonth, monthEnd, monthOf, type HedgeRoot, type ProcCommodityId } from '../../../shared/procurement.js'
import { MONTH_CODES, usdPerTonne, type AssetId } from '../../../shared/universe.js'
import { contractExpiry } from '../../quant/universe/contracts.js'
import { contractSymbol, coveringMonth, rootOf } from '../prices.js'

/**
 * The contract month a delivery month M prices off in the forecast target and the strip (header):
 * the first active month on or after M whose contract still trades in M — its last trade (the
 * exchange calendar of contractExpiry) on or after the first day of M. CBOT grains keep their own
 * month (ZCH trades until the business day before 15 March); ICE No. 11 sugar moves to the next
 * active month (SBH stops on the last business day of February, so March sugar is SBK). A root the
 * calendar does not know keeps prices.ts coveringMonth. PURE.
 */
export function tradingCoverMonth(root: HedgeRoot, month: string): string {
  let m = coveringMonth(root, month)
  // At most one step per active month of a year: an expiry rule never skips more than that.
  for (let i = 0; i < 12; i++) {
    const [year, mm] = m.split('-').map(Number)
    const expiry = contractExpiry(root, mm, year)
    if (!expiry || expiry.lastTrade == null || expiry.lastTrade >= `${month}-01`) return m
    m = coveringMonth(root, addMonths(m, 1))
  }
  throw new Error(`${root}: no contract still trading in ${month}`)
}

/** One stored close as the export layer reads it (contract_bars, close > 0). */
export interface TargetBar {
  symbol: string
  date: string
  close: number
}

/** One month of the target series. */
export interface TargetMonth {
  /** 'YYYY-MM'. */
  month: string
  /** 'YYYY-MM-01' — the `ds` of target_price_usd.csv. */
  ds: string
  /** The month's last calendar day 'YYYY-MM-DD' — the origin that closes it. */
  origin: string
  /** Canonical symbol of the covering contract ('ZCH27'). */
  contract: string
  /** Closes of the covering contract dated inside the month. */
  nBars: number
  /** Mean close in USD/t; null below the floor (a gap). */
  y: number | null
}

export interface TargetSeries {
  asset: AssetId
  root: HedgeRoot
  /** The cut: bars dated after it are never read. */
  asOf: string
  /** Newest bar of the root's contracts on or before the as-of (how far the store reaches); null when none. */
  storeThrough: string | null
  /** Newest bar of the root on or before the last month's origin — the newest observation the hand-off can hold; null for an empty series. */
  dataThrough: string | null
  /** Contiguous months, ascending, from the first month that meets the floor through the last complete month. */
  months: TargetMonth[]
  /** Months inside the series below the floor ('YYYY-MM'), ascending. */
  gaps: string[]
  /** Why months are absent: the skipped start of the history, months that ended without a later bar, the month not ended yet. */
  notes: string[]
}

/** 'YYYY-MM' → 'YYYY-MM-01' (the month shape of every hand-off file). */
export function monthStart(month: string): string {
  return `${month.slice(0, 7)}-01`
}

/** 'YYYY-MM' (or any date of it) → its last calendar day 'YYYY-MM-DD': the origin closing that month. */
export function originOf(month: string): string {
  return monthEnd(month.slice(0, 7))
}

/** 'YYYY-MM-DD' of today in UTC (the default as-of of the readers). */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

function assertDate(x: string, what: string): string {
  if (typeof x !== 'string' || !isCalendarDate(x)) throw new Error(`${what}: expected a calendar date YYYY-MM-DD, got ${JSON.stringify(x)}`)
  return x
}

/** The hedge root a line's price target reads; throws for a line without a listed future (malt) or with the FX leg. */
export function targetRootOf(commodity: ProcCommodityId): { root: HedgeRoot; asset: AssetId } {
  const root = rootOf(commodity)
  if (root == null || HEDGE_ROOT_SPECS[root].kind !== 'commodity') throw new Error(`${commodity} has no listed future: no price_usd target (a cost build-up applies)`)
  return { root, asset: PROC_COMMODITIES[commodity].asset }
}

/** SQLite GLOB of a root's canonical contract symbols ('ZC[FGHJKMNQUVXZ][0-9][0-9]'), the pattern prices.ts reads. */
export function contractGlob(root: HedgeRoot): string {
  return `${root}[${MONTH_CODES.join('')}][0-9][0-9]`
}

/** The same canonical symbols as a RegExp (root, month code, two-digit year). */
function symbolPattern(root: HedgeRoot): RegExp {
  return new RegExp(`^${root}[${MONTH_CODES.join('')}]\\d{2}$`)
}

/** Bars grouped by symbol, each list ascending by date (the shape every pure helper indexes). */
export function barsBySymbol(bars: readonly TargetBar[]): Map<string, TargetBar[]> {
  const out = new Map<string, TargetBar[]>()
  for (const b of bars) {
    const list = out.get(b.symbol)
    if (list) list.push(b)
    else out.set(b.symbol, [b])
  }
  for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return out
}

/** The last bar dated on or before `date` in an ascending list (binary search); null when none. */
export function lastBarOnOrBefore(list: readonly TargetBar[] | undefined, date: string): TargetBar | null {
  if (!list || list.length === 0) return null
  let lo = 0
  let hi = list.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].date <= date) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found < 0 ? null : list[found]
}

/** A bar the target may read: the root's canonical symbol, a calendar date on or before the cut, a finite close above 0. */
function usable(b: TargetBar, symbolRe: RegExp, asOf: string): boolean {
  return symbolRe.test(b.symbol) && isCalendarDate(b.date) && b.date <= asOf && typeof b.close === 'number' && Number.isFinite(b.close) && b.close > 0
}

export interface BuildTargetInput {
  root: HedgeRoot
  asset: AssetId
  /** Bars of the root's contracts (any symbol; others are ignored). */
  bars: readonly TargetBar[]
  /** The cut 'YYYY-MM-DD'. */
  asOf: string
  /** Closes a month needs (default MIN_TARGET_BARS). */
  floor?: number
}

/**
 * The target series from the given bars (see the header): per month the covering contract, its
 * closes dated inside the month, their mean in USD/t or null below the floor; contiguous from the
 * first month that meets the floor through the last complete month; gaps listed, never refused.
 * PURE.
 */
export function buildTargetSeries(input: BuildTargetInput): TargetSeries {
  const { root, asset } = input
  const asOf = assertDate(input.asOf, 'buildTargetSeries: asOf')
  const floor = input.floor ?? MIN_TARGET_BARS
  if (!Number.isInteger(floor) || floor < 1) throw new Error(`buildTargetSeries: floor must be a positive integer, got ${floor}`)
  const symbolRe = symbolPattern(root)
  const bars = input.bars.filter((b) => usable(b, symbolRe, asOf))
  const empty: TargetSeries = { asset, root, asOf, storeThrough: null, dataThrough: null, months: [], gaps: [], notes: [] }
  if (bars.length === 0) return { ...empty, notes: [`no ${root} contract bars stored on or before ${asOf}`] }

  let first = bars[0].date
  let storeThrough = bars[0].date
  // symbol → month → closes
  const closes = new Map<string, Map<string, number[]>>()
  for (const b of bars) {
    if (b.date < first) first = b.date
    if (b.date > storeThrough) storeThrough = b.date
    const m = monthOf(b.date)
    let byMonth = closes.get(b.symbol)
    if (!byMonth) closes.set(b.symbol, (byMonth = new Map()))
    const list = byMonth.get(m)
    if (list) list.push(b.close)
    else byMonth.set(m, [b.close])
  }

  const notes: string[] = []
  const asOfMonth = monthOf(asOf)
  // A month counts once a bar dated after its last day is stored; bars are ≤ asOf, so the as-of month never does.
  const lastComplete = addMonths(monthOf(storeThrough), -1)
  const lastEnded = addMonths(asOfMonth, -1)
  for (let m = addMonths(lastComplete, 1); m <= lastEnded; m = addMonths(m, 1)) notes.push(`${m} has ended but no ${root} bar dated after ${originOf(m)} is stored (newest ${storeThrough}): not a target until one is`)
  notes.push(`${asOfMonth} has not ended on ${asOf}: not a target`)

  const all: TargetMonth[] = []
  for (let m = monthOf(first); m <= lastComplete; m = addMonths(m, 1)) {
    const contract = contractSymbol(root, tradingCoverMonth(root, m))
    const inMonth = closes.get(contract)?.get(m) ?? []
    const nBars = inMonth.length
    const mean = nBars >= floor ? inMonth.reduce((s, x) => s + x, 0) / nBars : null
    const y = mean == null ? null : usdPerTonne(asset, mean)
    if (mean != null && y == null) throw new Error(`buildTargetSeries: ${asset} has no tonne factor (shared/universe.ts)`)
    all.push({ month: m, ds: monthStart(m), origin: originOf(m), contract, nBars, y })
  }
  if (all.length === 0) return { ...empty, storeThrough, notes: [...notes, `no complete ${root} month yet (bars ${first} → ${storeThrough}): no target series`] }
  const start = all.findIndex((t) => t.y != null)
  if (start < 0) return { ...empty, storeThrough, notes: [...notes, `no complete month of ${root} history has ${floor} closes of its covering contract: no target series`] }
  if (start > 0) notes.unshift(`${start} month(s) ${all[0].month} → ${all[start - 1].month} before the first month with ${floor} closes of its covering contract (${all[start].month}): the start of the history, skipped`)
  const months = all.slice(start)
  const gaps = months.filter((t) => t.y == null).map((t) => t.month)
  const lastOrigin = months[months.length - 1].origin
  const dataThrough = bars.reduce<string | null>((d, b) => (b.date <= lastOrigin && (d == null || b.date > d) ? b.date : d), null)
  return { asset, root, asOf, storeThrough, dataThrough, months, gaps, notes }
}

/**
 * Candidate origins of a series (facts §2.5): the last calendar day of every month from the
 * `minTrainMonths`-th month of the series through its last month (the live origin included);
 * [] below `minTrainMonths` months. PURE.
 */
export function candidateOrigins(months: readonly TargetMonth[], minTrainMonths: number = MIN_TRAIN_MONTHS): string[] {
  return months.length < minTrainMonths ? [] : months.slice(minTrainMonths - 1).map((t) => t.origin)
}

/** Scored origins per horizon: candidate origins whose month origin+h is in the series with a value. PURE. */
export function originCountByHorizon(months: readonly TargetMonth[], origins: readonly string[], horizons: number): Record<number, number> {
  const observed = new Set(months.filter((t) => t.y != null).map((t) => t.month))
  const out: Record<number, number> = {}
  for (let h = 1; h <= horizons; h++) out[h] = origins.filter((o) => observed.has(addMonths(monthOf(o), h))).length
  return out
}

/**
 * Optional cuts of readRootContractBars. Without them every bar of the root up to the as-of is read
 * (what the export does, and must do). They only shorten the read for a caller that needs less —
 * e.g. a view inside an HTTP request, where reading a root's whole history blocks the event loop.
 */
export interface ContractBarsOptions {
  /**
   * Read only bars dated on or after the FIRST DAY of this month: 'YYYY-MM' or 'YYYY-MM-01' (any other
   * date is refused — a mid-month cut gives a first month whose closes pass the floor with a wrong
   * mean). For showing recent history only: a target series built from a cut read starts later, so
   * its origins and its 'needs 96 months' count are not the series' own — never compute either from
   * it. Never cut a strip's read by date either: a cut drops a contract's older closes, and an old
   * close can still be the last one on or before an origin (read a strip by `symbols`).
   */
  from?: string
  /** Read only these canonical symbols of the root (e.g. the covering contracts a strip needs); a symbol of another root is refused; [] reads nothing. */
  symbols?: readonly string[]
}

/** The first day of a `from` month; throws for anything but 'YYYY-MM' or 'YYYY-MM-01'. */
function fromMonthStart(from: string): string {
  if (typeof from === 'string' && isCalendarDate(from) && from.endsWith('-01')) return from
  if (isMonth(from)) return `${from}-01`
  throw new Error(`readRootContractBars: from must be a month ('YYYY-MM' or 'YYYY-MM-01'), got ${JSON.stringify(from)} — a mid-month cut would give a partial first month`)
}

/**
 * Every contract_bars row of a commodity root's canonical contract symbols dated on or before the
 * cut, close > 0 (the GLOB and filter of prices.ts), ascending by symbol then date. The contracts
 * table is not joined (bars are stored without it in several paths). `opts` can only shorten the
 * read (see ContractBarsOptions); without it, nothing changes.
 */
export function readRootContractBars(root: HedgeRoot, asOf: string, opts: ContractBarsOptions = {}): TargetBar[] {
  if (HEDGE_ROOT_SPECS[root].kind !== 'commodity') throw new Error(`${root} is an FX leg: no contract bars`)
  const where = ['symbol GLOB ?', 'date <= ?', 'close > 0']
  const params: string[] = [contractGlob(root), assertDate(asOf, 'readRootContractBars: asOf')]
  if (opts.from !== undefined) {
    where.push('date >= ?')
    params.push(fromMonthStart(opts.from))
  }
  if (opts.symbols !== undefined) {
    const re = symbolPattern(root)
    const foreign = opts.symbols.filter((s) => !re.test(s))
    if (foreign.length > 0) throw new Error(`readRootContractBars: ${foreign.map((s) => JSON.stringify(s)).join(', ')} not canonical ${root} contract symbol(s)`)
    const unique = [...new Set(opts.symbols)]
    if (unique.length === 0) return []
    where.push(`symbol IN (${unique.map(() => '?').join(', ')})`)
    params.push(...unique)
  }
  return getDb()
    .prepare(`SELECT symbol, date, close FROM contract_bars WHERE ${where.join(' AND ')} ORDER BY symbol, date`)
    .all(...params) as TargetBar[]
}

export interface PriceTargetOptions {
  /** The cut 'YYYY-MM-DD' (default today, UTC). */
  asOf?: string
  /** Closes a month needs (default MIN_TARGET_BARS). */
  floor?: number
  /** Bars already read (readRootContractBars) — the export reads them once for every file. */
  bars?: readonly TargetBar[]
}

/** The price_usd target series of a line from contract_bars (see the header); throws for a line without a listed future. */
export function priceTargetSeries(commodity: ProcCommodityId, opts: PriceTargetOptions = {}): TargetSeries {
  const { root, asset } = targetRootOf(commodity)
  const asOf = assertDate(opts.asOf ?? todayUtc(), 'priceTargetSeries: asOf')
  return buildTargetSeries({ root, asset, bars: opts.bars ?? readRootContractBars(root, asOf), asOf, floor: opts.floor })
}
