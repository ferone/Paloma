// Read-only price access of the Commodity Procurement module over the tables the other domains
// ingest (contract_bars, prices_daily, macro_series) and the module's own dated snapshots
// (proc_price_snapshots): settles per contract month, fronts, strips, the KE strip and HRW–SRW
// basis of milling wheat, freight proxies and the per-line PriceSnapshot. Never ingests, never
// calls Databento or the network. Two decisions a reader must know:
// - A settle is the latest contract_bars row on or before the as-of (one row per date; the Yahoo
//   mirror never overwrites a Databento row, so the source preference is enforced at write time
//   and rides on the point), then — KE only, a hedge root that is not a universe product, so
//   nothing mirrors its months — the Yahoo listed-month row in prices_daily ('KEH27.CBT'), then
//   the dated snapshot labelled 'snapshot:<source>'. Nothing is ever interpolated or invented.
// - A delivery month prices off its covering contract (the first active month on or after it)
//   or, when that has no settle, the nearest LATER active month that has one; a strip flags any
//   contract other than the month's own as 'nearest:<symbol>'. The FX leg's front is fx.ts's.
import { getDb } from '../db/client.js'
import { HEDGE_ROOT_SPECS, MONTH_RE, PROC_COMMODITIES, isHedgeRoot, monthOf, monthRange, type HedgeRoot, type PriceSnapshot, type ProcCommodityId } from '../../shared/procurement.js'
import { MONTH_CODES, UNIVERSE, type AssetId } from '../../shared/universe.js'
import { canonicalSymbol } from '../marketdata/contracts.js'
import { dateOf, fxRate, fxSnapshot } from './fx.js'
import { latestSnapshot, newestSnapshotDate } from './repo.js'

/** Yahoo files KE months under .CBT; yahooContractSymbol() cannot say so because KE is not a universe product. */
const KE_YAHOO_SUFFIX = '.CBT'
/** SQLite GLOB of a root's canonical contract symbols ('ZCH27': root, month code, two-digit year), never its continuous fronts. */
const contractGlob = (root: HedgeRoot): string => `${root}[${MONTH_CODES.join('')}][0-9][0-9]`
/** Label of a cash-only asset's front (the IMF monthly series the macro refresh mirrors into prices_daily, source 'fred'). */
const CASH_SERIES_LABEL = 'monthly cash series (IMF via FRED PBARLUSDM)'
/** How far past a delivery month's covering contract a later listed settle is looked for. */
const NEAREST_LOOKAHEAD_MONTHS = 36

/** A stored price with where and when it was observed. */
export interface PricePoint {
  price: number
  source: string
  asOf: string
}

/** A stored daily close or series value with its date and source. */
export interface Observation {
  date: string
  value: number
  source: string
}

/** Latest prices_daily close of a symbol on or before `asOf` (any source, or one source); null when none. */
export function dailyLatest(symbol: string, asOf: string, source?: string): Observation | null {
  const row = getDb()
    .prepare(`SELECT date, close AS value, source FROM prices_daily WHERE symbol = ? AND (? IS NULL OR source = ?) AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1`)
    .get(symbol, source ?? null, source ?? null, dateOf(asOf)) as Observation | undefined
  return row ?? null
}

/** Latest macro_series value of a series on or before `asOf`; null when none. */
export function macroLatest(seriesId: string, asOf: string): Observation | null {
  const row = getDb().prepare(`SELECT date, value, source FROM macro_series WHERE series_id = ? AND date <= ? ORDER BY date DESC LIMIT 1`).get(seriesId, dateOf(asOf)) as Observation | undefined
  return row ?? null
}

function contractBarLatest(symbol: string, asOf: string): PricePoint | null {
  const row = getDb().prepare(`SELECT date, close, source FROM contract_bars WHERE symbol = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1`).get(symbol, dateOf(asOf)) as { date: string; close: number; source: string } | undefined
  return row ? { price: row.close, source: row.source, asOf: row.date } : null
}

function snapshotPoint(symbol: string, asOf: string): PricePoint | null {
  const s = latestSnapshot(symbol, dateOf(asOf))
  return s ? { price: s.price, source: `snapshot:${s.source}`, asOf: s.asOf } : null
}

function commodityRoot(root: HedgeRoot): void {
  if (HEDGE_ROOT_SPECS[root].kind !== 'commodity') throw new Error(`${root} is an FX leg: no contract months`)
}

function splitMonth(month: string): { year: number; m: number } {
  if (!MONTH_RE.test(month)) throw new Error(`month must be YYYY-MM (got ${month})`)
  const [year, m] = month.split('-').map(Number)
  return { year, m }
}

/** Active contract months of a commodity hedge root (the hub's HEDGE_ROOT_SPECS); throws for the FX leg. */
export function activeMonthsOf(root: HedgeRoot): readonly number[] {
  commodityRoot(root)
  return HEDGE_ROOT_SPECS[root].activeMonths
}

/** Canonical contract symbol of a root's month ('ZCH27'). */
export function contractSymbol(root: HedgeRoot, month: string): string {
  const { year, m } = splitMonth(month)
  return canonicalSymbol(root, m, year)
}

/** The covering contract of a delivery month: the first active month on or after it ('2027-01' → '2027-03' for ZC). */
export function coveringMonth(root: HedgeRoot, month: string): string {
  const active = activeMonthsOf(root)
  for (const m of monthRange(month, 12)) if (active.includes(splitMonth(m).m)) return m
  throw new Error(`${root} has no active contract month`)
}

/**
 * Settle of a contract month on or before `asOf`: contract_bars, then (KE only) the Yahoo
 * listed-month row in prices_daily, then the dated snapshot labelled 'snapshot:<source>'; null
 * when none is stored. Throws for the FX leg (USDPHP has no contract months).
 */
export function settleFor(root: HedgeRoot, month: string, asOf: string): PricePoint | null {
  commodityRoot(root)
  const symbol = contractSymbol(root, month)
  const bar = contractBarLatest(symbol, asOf)
  if (bar) return bar
  if (root === 'KE') {
    const d = dailyLatest(`${symbol}${KE_YAHOO_SUFFIX}`, asOf, 'yahoo')
    if (d) return { price: d.value, source: d.source, asOf: d.date }
  }
  return snapshotPoint(symbol, asOf)
}

/** The settle a delivery month prices off, with the contract month that supplied it. */
export interface DeliverySettle extends PricePoint {
  /** Contract month used (YYYY-MM) and its canonical symbol. */
  month: string
  symbol: string
  /** False when a later active month stood in because the delivery month's covering contract has no settle. */
  covering: boolean
}

/**
 * The settle a delivery month prices off: its covering contract, or the nearest later active
 * month (within NEAREST_LOOKAHEAD_MONTHS) that has a settle; null when none is stored. A strip
 * passes a memoised `settle` so one contract is read once for every month it covers.
 */
export function deliverySettle(root: HedgeRoot, month: string, asOf: string, settle: (contractMonth: string) => PricePoint | null = (m) => settleFor(root, m, asOf)): DeliverySettle | null {
  const active = activeMonthsOf(root)
  const covering = coveringMonth(root, month)
  for (const m of monthRange(covering, NEAREST_LOOKAHEAD_MONTHS)) {
    if (!active.includes(splitMonth(m).m)) continue
    const pt = settle(m)
    if (pt) return { ...pt, month: m, symbol: contractSymbol(root, m), covering: m === covering }
  }
  return null
}

/**
 * Front price of a commodity hedge root on or before `asOf`: the Yahoo continuous symbol in
 * prices_daily ('ZC=F', 'KE=F'), else the Databento continuous front ('<root>.c.0'), else a dated
 * snapshot under either symbol; the FX leg is the one resolver's spot (fx.ts). Null when none is stored.
 */
export function frontPrice(root: HedgeRoot, asOf: string): PricePoint | null {
  const spec = HEDGE_ROOT_SPECS[root]
  if (spec.kind === 'fx') {
    const q = fxRate(asOf)
    return q && q.asOf != null ? { price: q.usdPhp, source: q.source, asOf: q.asOf } : null
  }
  const d = spec.yahoo ? dailyLatest(spec.yahoo, asOf, 'yahoo') : null
  if (d) return { price: d.value, source: d.source, asOf: d.date }
  const c = dailyLatest(`${root}.c.0`, asOf, 'databento')
  if (c) return { price: c.value, source: c.source, asOf: c.date }
  return (spec.yahoo ? snapshotPoint(spec.yahoo, asOf) : null) ?? snapshotPoint(root, asOf)
}

/**
 * Settles for delivery months (deliverySettle per month): the source is the stored point's for a
 * month settled by its own contract and 'nearest:<symbol>' for any other contract; null settle
 * when nothing later is stored.
 */
export function strip(root: HedgeRoot, months: readonly string[], asOf: string): PriceSnapshot['months'] {
  const cache = new Map<string, PricePoint | null>()
  const settle = (m: string): PricePoint | null => {
    const hit = cache.get(m)
    if (hit !== undefined) return hit
    const pt = settleFor(root, m, asOf)
    cache.set(m, pt)
    return pt
  }
  return months.map((month) => {
    const s = deliverySettle(root, month, asOf, settle)
    return s ? { month, settle: s.price, source: s.month === month ? s.source : `nearest:${s.symbol}`, asOf: s.asOf } : { month, settle: null, source: null, asOf: null }
  })
}

/** The KC HRW wheat strip of milling wheat (informational beside the ZW strip it is priced off). */
export function keStrip(months: readonly string[], asOf: string): PriceSnapshot['months'] {
  return strip('KE', months, asOf)
}

/**
 * The newest date on or before `asOf` on which any contract month of a commodity root was
 * observed, across the three sources settleFor reads (contract_bars, the KE Yahoo listed-month
 * rows, the dated snapshots) and never a continuous front; null when nothing is stored. Throws for
 * the FX leg.
 */
export function newestObservationDate(root: HedgeRoot, asOf: string): string | null {
  commodityRoot(root)
  const d = dateOf(asOf)
  const glob = contractGlob(root)
  const dates: (string | null)[] = [
    (getDb().prepare(`SELECT MAX(date) AS date FROM contract_bars WHERE symbol GLOB ? AND date <= ? AND close > 0`).get(glob, d) as { date: string | null }).date,
    newestSnapshotDate(glob, d),
  ]
  if (root === 'KE') dates.push((getDb().prepare(`SELECT MAX(date) AS date FROM prices_daily WHERE symbol GLOB ? AND source = 'yahoo' AND date <= ? AND close > 0`).get(`${glob}${KE_YAHOO_SUFFIX}`, d) as { date: string | null }).date)
  return dates.reduce<string | null>((newest, x) => (x != null && (newest == null || x > newest) ? x : newest), null)
}

export interface HrwSrwBasis {
  cPerBu: number
  usdT: number
  source: string
  /** The older of the two front dates (the basis is only as fresh as its stalest leg). */
  asOf: string
}

/** HRW–SRW basis: the KE front less the ZW front, in ¢/bu and USD/t; null unless both fronts are stored. */
export function hrwSrwBasis(asOf: string): HrwSrwBasis | null {
  const ke = frontPrice('KE', asOf)
  const zw = frontPrice('ZW', asOf)
  if (!ke || !zw) return null
  const cPerBu = ke.price - zw.price
  return { cPerBu, usdT: cPerBu * UNIVERSE.wheat.tonneFactor!, source: `KE=F ${ke.source} ${ke.asOf} − ZW=F ${zw.source} ${zw.asOf}`, asOf: ke.asOf < zw.asOf ? ke.asOf : zw.asOf }
}

export interface FreightProxy {
  value: number
  asOf: string
  source: string
}

/** Latest value of a freight proxy series (USDA AMS routes, bunker) on or before `asOf`; null when none is stored. */
export function freightProxy(seriesId: string, asOf: string): FreightProxy | null {
  const p = macroLatest(seriesId, asOf)
  return p ? { value: p.value, asOf: p.date, source: p.source } : null
}

/** The hedge root a line is priced off: the first future of its asset, null for a cash-only asset. */
export function rootOf(commodity: ProcCommodityId): HedgeRoot | null {
  const root = UNIVERSE[PROC_COMMODITIES[commodity].asset].futures[0]?.root
  return root != null && isHedgeRoot(root) ? root : null
}

function cashFront(asset: AssetId, asOf: string): PriceSnapshot['front'] {
  const series = UNIVERSE[asset].spot
  const d = dailyLatest(series, asOf, 'fred') ?? macroLatest(series, asOf)
  return d ? { price: d.value, asOf: d.date, source: CASH_SERIES_LABEL } : null
}

/**
 * The prices a line is marked and priced with on `asOf`: the strip over the as-of month plus
 * `horizonMonths` (the coverage ladder's inclusive horizon, 25 months by default), the front and
 * the FX block and the caveat (`note`) the page shows beside them. A line with no listed future
 * (malt) carries the monthly cash front and no months; the sugar lines carry the SB world-reference
 * caveat; ethanol is the explicit empty state.
 */
export function priceSnapshot(commodity: ProcCommodityId, asOf: string, horizonMonths = 24): PriceSnapshot {
  const spec = PROC_COMMODITIES[commodity]
  const d = dateOf(asOf)
  const fx = fxSnapshot(d)
  if (spec.priceBasis === 'none') return { root: null, months: [], front: null, fx, note: 'no reference price' }
  const root = rootOf(commodity)
  if (root == null) return { root: null, months: [], front: cashFront(spec.asset, d), fx, note: spec.hedgeNote ?? CASH_SERIES_LABEL }
  const months = monthRange(monthOf(d), horizonMonths + 1)
  return { root, months: strip(root, months, d), front: frontPrice(root, d), fx, note: spec.hedgeNote ?? null }
}
