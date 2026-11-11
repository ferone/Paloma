// The two benchmarks the TS side prices for the forecasting pipeline (Stage 8, facts §2.6):
// - futures: for an origin (a month's last calendar day) and h = 1..12, the LAST CLOSE ON OR BEFORE
//   THE ORIGIN of the contract covering the target month (targets.ts tradingCoverMonth: the first active
//   contract still trading in that month — the target's own rule, so both name one contract), in USD/t. Only
//   bars dated on or before the origin are ever read. No later-contract substitution and no snapshot
//   fallback (prices.ts deliverySettle / settleFor do both): a covering contract without a bar on or
//   before the origin is an EMPTY `implied` that Python fills with no-change and counts.
// - wasde: the season-average farm price ('Avg. Farm Price') of the target month's marketing year
//   from the latest WASDE vintage published on or before the origin at 23:59:59Z. The rows are read
//   with readReleases(key, { availableAt }) per origin, so the leakage cut is the repository's (a
//   17:00Z release on the origin day is visible, one the next day is not). Vintages 481–587
//   (2010-04 → 2019-04) published some prices as a range only ('Avg. Farm Price - High' / '- Low'
//   of one vintage) — the new-crop year, and (the stored files show, e.g. WASDE-577 … 580 for
//   2017/18) the estimated year until its price settled around September: the midpoint, basis
//   'range_midpoint'. The choice is data-driven, never by vintage number: per marketing year the
//   more recent of the point row and a complete High + Low pair is used (a lone High or Low is nothing).
//   A target month whose marketing year is in no visible vintage yet takes the latest visible
//   marketing year, basis 'prior_year' / 'prior_year_range_midpoint'; nothing visible → the
//   (origin, target month) pair is omitted. `market_year` names the marketing year the value IS
//   ('2018/19'), so a prior-year row names the earlier year. Prices convert to USD/t from the
//   published unit: '$/bu' is ×100 into the ¢/bu quote of the asset, '$/s.t.' is already the $/st
//   quote of soybean meal; both then go through usdPerTonne (4.20 $/bu corn → 165.34686 USD/t).
// PURE helpers take their bars / rows as parameters; futuresStrip / wasdePriceRows read.
import { HORIZONS } from '../../../shared/procurement/forecast.js'
import type { ReleaseRow } from '../../../shared/procurement/releases.js'
import { addMonths, monthOf, type HedgeRoot, type ProcCommodityId } from '../../../shared/procurement.js'
import { UNIVERSE, usdPerTonne, type AssetId } from '../../../shared/universe.js'
import { readReleases } from '../data/repo.js'
import { WASDE_MARKETING_YEAR_START_MONTH, wasdeSeriesKey } from '../data/wasde.js'
import { contractSymbol } from '../prices.js'
import { barsBySymbol, lastBarOnOrBefore, readRootContractBars, targetRootOf, tradingCoverMonth, type TargetBar } from './targets.js'

/** One row of strip.csv. */
export interface StripRow {
  /** 'YYYY-MM-DD' (a month's last calendar day). */
  origin: string
  horizon: number
  /** 'YYYY-MM'. */
  targetMonth: string
  /** Covering contract of the target month ('ZCH27'). */
  contract: string
  /** Date of the close used; null when the contract has no bar on or before the origin. */
  settleDate: string | null
  /** That close in USD/t; null with settleDate. */
  implied: number | null
}

export interface BuildStripInput {
  root: HedgeRoot
  asset: AssetId
  /** Origins 'YYYY-MM-DD', any order (rows come back ascending by origin, then horizon). */
  origins: readonly string[]
  bars: readonly TargetBar[]
  /** Horizons 1..n (default HORIZONS = 12). */
  horizons?: number
}

/** The futures-implied strip at every origin and h = 1..horizons (see the header). PURE. */
export function buildStrip(input: BuildStripInput): StripRow[] {
  const horizons = input.horizons ?? HORIZONS
  const bySymbol = barsBySymbol(input.bars.filter((b) => typeof b.close === 'number' && Number.isFinite(b.close) && b.close > 0))
  const out: StripRow[] = []
  for (const origin of [...input.origins].sort()) {
    for (let h = 1; h <= horizons; h++) {
      const targetMonth = addMonths(monthOf(origin), h)
      const contract = contractSymbol(input.root, tradingCoverMonth(input.root, targetMonth))
      const bar = lastBarOnOrBefore(bySymbol.get(contract), origin)
      const implied = bar == null ? null : usdPerTonne(input.asset, bar.close)
      out.push({ origin, horizon: h, targetMonth, contract, settleDate: bar != null && implied != null ? bar.date : null, implied })
    }
  }
  return out
}

export interface StripOptions {
  horizons?: number
  /** Bars already read (readRootContractBars, cut at the last origin or later — buildStrip cuts per origin; never cut by date: an old close can still be the last on or before an origin). */
  bars?: readonly TargetBar[]
}

/** The distinct covering contracts of every (origin, h = 1..horizons) cell — the only symbols buildStrip ever looks up. PURE. */
function coveringSymbols(root: HedgeRoot, origins: readonly string[], horizons: number): string[] {
  const out = new Set<string>()
  for (const origin of origins) for (let h = 1; h <= horizons; h++) out.add(contractSymbol(root, tradingCoverMonth(root, addMonths(monthOf(origin), h))))
  return [...out]
}

/**
 * The futures strip of a line at the given origins from contract_bars: bars after the last origin
 * are not read, and only the covering contracts of the cells are (every bar of each — the same rows
 * buildStrip would pick from the root's whole history, read in a fraction of the time).
 */
export function futuresStrip(commodity: ProcCommodityId, origins: readonly string[], opts: StripOptions = {}): StripRow[] {
  const { root, asset } = targetRootOf(commodity)
  if (origins.length === 0) return []
  const horizons = opts.horizons ?? HORIZONS
  const last = [...origins].sort()[origins.length - 1]
  const bars = opts.bars ?? readRootContractBars(root, last, { symbols: coveringSymbols(root, origins, horizons) })
  return buildStrip({ root, asset, origins, bars, horizons })
}

// ---------------------------------------------------------------------------
// WASDE season-average farm price
// ---------------------------------------------------------------------------

/** The WASDE commodity labels of an asset's U.S. and World tables (server/procurement/data/wasde.ts WASDE_SELECTION); absent when WASDE carries no table for it. */
export const WASDE_COMMODITY_BY_ASSET: Partial<Record<AssetId, { us: string; world: string }>> = {
  corn: { us: 'Corn', world: 'Corn' },
  wheat: { us: 'Wheat', world: 'Wheat' },
  soymeal: { us: 'Meal, Soybean', world: 'Soybean Meal' },
}

export const WASDE_PRICE_ATTRIBUTE = 'Avg. Farm Price'
export const WASDE_PRICE_HIGH = 'Avg. Farm Price - High'
export const WASDE_PRICE_LOW = 'Avg. Farm Price - Low'

export type WasdeBasis = 'point' | 'range_midpoint' | 'prior_year' | 'prior_year_range_midpoint'

/** One row of wasde_price.csv. */
export interface WasdePriceRow {
  /** 'YYYY-MM-DD'. */
  origin: string
  /** 'YYYY-MM'. */
  targetMonth: string
  /** The marketing year the value is about ('2018/19'): the target's own, or the earlier one for a prior-year basis. */
  marketYear: string
  /** USD/t. */
  value: number
  /** WASDE number of the row(s) used ('587'). */
  vintage: string
  /** pub_timestamp of the row(s) used ('YYYY-MM-DDTHH:MM:SSZ'). */
  availableAt: string
  basis: WasdeBasis
}

/** The rows of the three farm-price keys readReleases(key, { availableAt }) returns at one origin. */
export interface WasdeVisibleRows {
  point: readonly ReleaseRow[]
  high: readonly ReleaseRow[]
  low: readonly ReleaseRow[]
}

/** The three farm-price series keys of an asset's U.S. table; null when WASDE has no table for it. */
export function wasdePriceKeys(asset: AssetId): { point: string; high: string; low: string; startMonth: number } | null {
  const t = WASDE_COMMODITY_BY_ASSET[asset]
  if (!t) return null
  const startMonth = WASDE_MARKETING_YEAR_START_MONTH[t.us]
  if (startMonth === undefined) throw new Error(`WASDE: no marketing-year start month for ${t.us}`)
  return {
    point: wasdeSeriesKey(t.us, 'United States', WASDE_PRICE_ATTRIBUTE),
    high: wasdeSeriesKey(t.us, 'United States', WASDE_PRICE_HIGH),
    low: wasdeSeriesKey(t.us, 'United States', WASDE_PRICE_LOW),
    startMonth,
  }
}

/**
 * A WASDE farm price in USD/t from its published unit: '$/<u>' where <u> is the asset's price unit
 * ('bu' or 's.t.' for 'st'); a cents-quoted asset (unitLabel '¢/…') takes ×100 first; anything else
 * (another unit, an asset without a tonne factor, a price that is not positive) is null — never
 * guessed. PURE.
 */
export function wasdeUsdPerTonne(asset: AssetId, value: number, unit: string | null): number | null {
  if (!Number.isFinite(value) || !(value > 0) || unit == null) return null
  const m = /^\$\s*\/\s*(.+)$/.exec(unit.trim())
  if (!m) return null
  const per = m[1].toLowerCase().replace(/[^a-z]/g, '')
  const spec = UNIVERSE[asset]
  if (per !== spec.priceUnit) return null
  return usdPerTonne(asset, spec.unitLabel.startsWith('¢') ? value * 100 : value)
}

/** The first day of the marketing year holding `month` ('YYYY-MM'), for a start month (9 → September). PURE. */
export function marketingYearOf(month: string, startMonth: number): string {
  const [y, m] = month.split('-').map(Number)
  const startYear = m >= startMonth ? y : y - 1
  return `${startYear}-${String(startMonth).padStart(2, '0')}-01`
}

/** '2018-09-01' → '2018/19'. PURE. */
export function marketYearLabel(effectiveDate: string): string {
  const y = Number(effectiveDate.slice(0, 4))
  return `${y}/${String((y + 1) % 100).padStart(2, '0')}`
}

interface PriceCandidate {
  effectiveDate: string
  vintage: string
  pubTimestamp: string
  value: number
  range: boolean
}

const vintageOrder = (a: string, b: string): number => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0)

/** a is the more recent candidate: later stamp, then the higher vintage, then a point over a range of the same vintage. */
function isNewer(a: PriceCandidate, b: PriceCandidate): boolean {
  if (a.pubTimestamp !== b.pubTimestamp) return a.pubTimestamp > b.pubTimestamp
  const v = vintageOrder(a.vintage, b.vintage)
  if (v !== 0) return v > 0
  return !a.range && b.range
}

export interface WasdePriceAtInput {
  asset: AssetId
  origin: string
  /** Target months 'YYYY-MM'. */
  targetMonths: readonly string[]
  visible: WasdeVisibleRows
  /** Marketing-year start month of the asset's U.S. table. */
  startMonth: number
}

/**
 * The wasde benchmark per (origin, target month) from the rows visible at that origin (see the
 * header). Returns the rows (target-month order) and the count of rows skipped for an unconvertible
 * unit. PURE.
 */
export function wasdePriceRowsAt(input: WasdePriceAtInput): { rows: WasdePriceRow[]; unconvertible: number } {
  const byYear = new Map<string, PriceCandidate>()
  let unconvertible = 0
  const consider = (c: PriceCandidate): void => {
    const prev = byYear.get(c.effectiveDate)
    if (!prev || isNewer(c, prev)) byYear.set(c.effectiveDate, c)
  }
  // The repository already cut at the origin; the pure helper re-applies the cut so it is leakage-safe on its own.
  const cut = originCut(input.origin)
  const seen = (rows: readonly ReleaseRow[]): ReleaseRow[] => rows.filter((r) => r.pubTimestamp <= cut)
  for (const r of seen(input.visible.point)) {
    const value = wasdeUsdPerTonne(input.asset, r.value, r.unit)
    if (value == null) unconvertible++
    else consider({ effectiveDate: r.effectiveDate, vintage: r.vintage, pubTimestamp: r.pubTimestamp, value, range: false })
  }
  // A range is a High and a Low of the SAME vintage and marketing year.
  const lows = new Map(seen(input.visible.low).map((r) => [`${r.effectiveDate}\u0000${r.vintage}`, r]))
  for (const hi of seen(input.visible.high)) {
    const lo = lows.get(`${hi.effectiveDate}\u0000${hi.vintage}`)
    if (!lo || lo.unit !== hi.unit) continue
    const value = wasdeUsdPerTonne(input.asset, (hi.value + lo.value) / 2, hi.unit)
    if (value == null) unconvertible++
    else consider({ effectiveDate: hi.effectiveDate, vintage: hi.vintage, pubTimestamp: hi.pubTimestamp, value, range: true })
  }
  const latestYear = [...byYear.keys()].sort().at(-1) ?? null
  const rows: WasdePriceRow[] = []
  for (const targetMonth of input.targetMonths) {
    const year = marketingYearOf(targetMonth, input.startMonth)
    let c = byYear.get(year)
    let prior = false
    if (!c && latestYear != null && latestYear < year) {
      c = byYear.get(latestYear)
      prior = true
    }
    if (!c) continue
    const basis: WasdeBasis = prior ? (c.range ? 'prior_year_range_midpoint' : 'prior_year') : c.range ? 'range_midpoint' : 'point'
    rows.push({ origin: input.origin, targetMonth, marketYear: marketYearLabel(c.effectiveDate), value: c.value, vintage: c.vintage, availableAt: c.pubTimestamp, basis })
  }
  return { rows, unconvertible }
}

/** The instant an origin's cut is read at: its last second, so a 17:00Z release that day is visible. */
export function originCut(origin: string): string {
  return `${origin.slice(0, 10)}T23:59:59Z`
}

/**
 * The wasde benchmark of a line at every origin and h = 1..horizons: per origin, readReleases of the
 * point, High and Low keys with availableAt = the origin at 23:59:59Z (the repository's leakage
 * cut), then wasdePriceRowsAt. An asset WASDE carries no table for (sugar) → no rows and a note.
 */
export function wasdePriceRows(commodity: ProcCommodityId, origins: readonly string[], opts: { horizons?: number } = {}): { rows: WasdePriceRow[]; notes: string[] } {
  const { asset } = targetRootOf(commodity)
  const keys = wasdePriceKeys(asset)
  if (!keys) return { rows: [], notes: [`wasde benchmark absent: WASDE carries no ${UNIVERSE[asset].label.toLowerCase()} table in the stored selection`] }
  const horizons = opts.horizons ?? HORIZONS
  const rows: WasdePriceRow[] = []
  let unconvertible = 0
  for (const origin of [...origins].sort()) {
    const availableAt = originCut(origin)
    const visible: WasdeVisibleRows = {
      point: readReleases(keys.point, { availableAt }),
      high: readReleases(keys.high, { availableAt }),
      low: readReleases(keys.low, { availableAt }),
    }
    const targetMonths = Array.from({ length: horizons }, (_, i) => addMonths(monthOf(origin), i + 1))
    const at = wasdePriceRowsAt({ asset, origin, targetMonths, visible, startMonth: keys.startMonth })
    rows.push(...at.rows)
    unconvertible += at.unconvertible
  }
  const notes: string[] = []
  if (unconvertible > 0) notes.push(`wasde benchmark: ${unconvertible} visible row(s) with a unit that does not convert to USD/t or a price that is not positive were skipped`)
  return { rows, notes }
}
