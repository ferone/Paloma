// Point-in-time landed-cost paths and the one modeled demand path of the decision backtest (Stage 9,
// facts §4 "Paths" and "Demand"). Per decision month t — a COMPLETE month at the as-of, its origin
// the month's last calendar day — and every h = 1..12 (delivery month t + h):
// - futures: the close on or before the origin of the contract covering the delivery month
//   (forecast/strip.ts buildStrip: tradingCoverMonth, USD/t). No bar dated after the origin is read.
// - FOB basis: the lane's derived Gulf series (BASIS_GULF_CORN / BASIS_GULF_WHEAT: IMF FOB − the CBOT
//   front, shared/procurement/series.ts) as public at the origin — its date stamp + the catalog's
//   publicationLagDays (60) on or before it — else the policy's defaultBasis at the lane's origin
//   (today's policy, held for every month). Both modeled. A lane with neither (sugar: no derived
//   series, no policy basis) has NO price — the strip alone is not a price (landedCost.ts) — so its
//   landed cost is null in every cell, said; the strip is still served. A month of a series lane
//   with no value public yet (a store before npm run proc:data, or a month before the series starts)
//   is not landed either — the policy default never fills a series lane's gap — and the path says
//   so: 'basis' joins its `missing` and one note names those months and the command that fills the
//   series (each cell's gap names it too).
// - ocean freight: the lane route's proxy (FRT_GULF_JAPAN / FRT_PNW_JAPAN) as public at the origin
//   (stamp + the catalog lag, 45) × the distance factor + the parcel premium, else the route's fixed
//   estimate (shared freightUsdT without the bunker term: VLSFO starts 2019-10). Modeled.
// - USD/PHP: the spot on or before the origin, from ONE source for the whole path (fx.ts fxSeries
//   never mixes regimes): the first of BSP → Yahoo → ECB whose first point is on or before the first
//   origin (BSP starts 2025-11 on the demo database, so Yahoo PHP=X serves a 2010 path); else the
//   source reaching furthest back. No historical forward strip exists: the spot stands in for the
//   forward (modeled).
// - every other leg frozen at TODAY's landed parameters and tariff: resolveLandedInput at the as-of
//   with a stand-in FOB price (it then needs no settle; its params, VAT treatment and tariff are the
//   live resolver's own), held for every month (modeled: the tariff rows before 2024-07 do not exist).
// The landed PHP/t of (t, t + h) is landedCost's effectiveCostPhpT — the COGS view budgetPhpT carries
// — when the price chain is complete (landedCost.ts complete()), else null with the gap. Only the
// saving against ratable is reported downstream, so the frozen legs largely cancel; modeledComponents
// names every leg, generated from the waterfall's own step keys.
// Lanes: the import route each backtested line is landed on — its BUDGET_ORIGINS route for corn,
// milling wheat, feed wheat and soybean meal (feed wheat: the CBOT ZW strip, its proxy, landed at its
// own origin, Australia, with the policy's feed-wheat basis and feed wheat's own frozen legs); sugar
// from Thailand, its only import origin (its budget origin is the domestic SRA route, which the strip
// does not price). The route is the one the landed resolver ships the line on from that origin
// (landedCost.ts DEFAULT_ROUTES is private: PATH_LANES copies it and a test pins the two together).
// Malt, molasses and ethanol have no decision backtest.
// Demand: ONE modeled path, identical for every strategy — today's 12-month profile (resolveRequirements:
// actual > plan > modeled, summed over the units, the 12 months from the as-of month) repeated by
// calendar month. A calendar month the profile does not hold is null with the reason, never filled.
// PURE cores (buildLandedPath, demandPathFrom) take rows; landedPath and demandPath are the readers.
import { HORIZONS } from '../../../../shared/procurement/forecast.js'
import {
  MONTH_RE,
  WATERFALL_KEYS,
  addMonths,
  isCalendarDate,
  monthEnd,
  monthOf,
  monthRange,
  monthsAhead,
  type FreightRoute,
  type FxQuote,
  type HedgeRoot,
  type LandedCostInput,
  type LandedCostResult,
  type ProcCommodityId,
  type ResolvedRequirement,
} from '../../../../shared/procurement.js'
import { freightUsdT, landedCost } from '../../../../shared/procurement/landedCost.js'
import { availableAt, procSeries } from '../../../../shared/procurement/series.js'
import type { AssetId } from '../../../../shared/universe.js'
import { readMacro } from '../../../db/shared-repo.js'
import { buildStrip, type StripRow } from '../../forecast/strip.js'
import { readRootContractBars, targetRootOf, todayUtc, type TargetBar } from '../../forecast/targets.js'
import { FX_SOURCE_LABEL, dateOf, fxSeries, type FxSource } from '../../fx.js'
import { DATA_FIX, complete, resolveLandedInput } from '../../landedCost.js'
import { currentPolicy, ensureProcurement, listFreightRoutes } from '../../repo.js'
import { resolveRequirements } from '../../requirements.js'

// ---------------------------------------------------------------------------
// Lanes
// ---------------------------------------------------------------------------

/** The lines a decision backtest runs on (facts §4 Scope, 5b B4: feed wheat on its own lane). */
export const BACKTEST_LINES = ['corn', 'milling_wheat', 'feed_wheat', 'soymeal', 'sugar'] as const
export type BacktestLine = (typeof BACKTEST_LINES)[number]

export interface PathLane {
  line: BacktestLine
  /** Import origin the path is landed from (ISO-3166 alpha-2). */
  origin: string
  /** The freight route (proc_freight_routes id) the landed resolver ships the line on from that origin. */
  routeId: string
  /** The lane's derived FOB-basis series (shared/procurement/series.ts), or null when the policy default stands in. */
  basisSeries: string | null
}

/** The import lane of each backtested line (header). */
export const PATH_LANES: Readonly<Record<BacktestLine, PathLane>> = {
  corn: { line: 'corn', origin: 'US', routeId: 'us_gulf', basisSeries: 'BASIS_GULF_CORN' },
  milling_wheat: { line: 'milling_wheat', origin: 'US', routeId: 'us_pnw', basisSeries: 'BASIS_GULF_WHEAT' },
  feed_wheat: { line: 'feed_wheat', origin: 'AU', routeId: 'australia_kwinana', basisSeries: null },
  soymeal: { line: 'soymeal', origin: 'US', routeId: 'us_gulf', basisSeries: null },
  sugar: { line: 'sugar', origin: 'TH', routeId: 'thailand', basisSeries: null },
}

/** The empty state of a line without a decision backtest (facts §4 Scope). */
export const NO_DECISION_BACKTEST = 'No decision backtest: cash-only / regulated line'

export type BacktestLineOf = { line: BacktestLine; note: string | null } | { line: null; reason: string }

/** The path a requirement line's decision backtest reads: its own (feed wheat's: the ZW strip at its own origin), none for malt, molasses and ethanol (the reason said). PURE. */
export function backtestLineOf(commodity: ProcCommodityId): BacktestLineOf {
  switch (commodity) {
    case 'corn':
    case 'milling_wheat':
    case 'soymeal':
    case 'sugar':
      return { line: commodity, note: null }
    case 'feed_wheat':
      return { line: 'feed_wheat', note: "the CBOT ZW strip (a proxy) at feed wheat's own origin" }
    case 'malt':
      return { line: null, reason: `${NO_DECISION_BACKTEST} (malt: no listed future, priced by supplier contract)` }
    case 'molasses':
      return { line: null, reason: `${NO_DECISION_BACKTEST} (molasses: SRA-regulated, no free price series)` }
    case 'ethanol':
      return { line: null, reason: `${NO_DECISION_BACKTEST} (ethanol: bought-in, no reference price)` }
  }
}

// ---------------------------------------------------------------------------
// Landed paths
// ---------------------------------------------------------------------------

export interface PathCell {
  /** Months from the decision month to the delivery month (1..12). */
  h: number
  deliveryMonth: string
  /** Covering contract of the delivery month (tradingCoverMonth), e.g. 'ZCH27'. */
  contract: string
  /** Date of the close used (the last on or before the origin); null without one. */
  settleDate: string | null
  /** That close in USD/t; null with settleDate. */
  futuresUsdT: number | null
  /** FOB = futures + basis, USD/t; null when either is missing. */
  fobUsdT: number | null
  /** Landed cost, COGS view (effectiveCostPhpT), PHP/t; null unless the price chain is complete. */
  landedPhpT: number | null
  /** Why landedPhpT is null; null when priced. */
  gap: string | null
}

export interface PathMonth {
  /** Decision month t 'YYYY-MM'. */
  month: string
  /** Its last calendar day: every input is the latest public on or before it. */
  origin: string
  /** The FOB basis used at t: the series value public at the origin (its date stamp), or the policy default (stamp null). */
  basis: { usdT: number | null; stamp: string | null; source: string }
  /** Ocean freight at t, USD/t: the proxy public at the origin (its date stamp) × factor + premium, or the fixed estimate (stamp null). */
  freight: { usdT: number | null; proxyStamp: string | null; note: string }
  /** USD/PHP spot on or before the origin (the path's one source). */
  fx: { usdPhp: number | null; date: string | null }
  /** h = 1..12, ascending. */
  cells: PathCell[]
}

export interface LandedPath {
  line: BacktestLine
  asset: AssetId
  root: HedgeRoot
  origin: string
  routeId: string
  /** As-of of the frozen legs (today's landed parameters and tariff) and the cut of every read. */
  asOf: string
  /** The one USD/PHP source of the whole path (fx.ts label); null when no rate is stored. */
  fxSource: string | null
  months: PathMonth[]
  /**
   * Gaps of the whole path: the frozen legs' ('handling', 'tariff', 'params' …); 'basis' for a lane
   * without one, or whose basis series has no value public at some decision months (those months are
   * not landed; a note names them); 'route' without its route.
   */
  missing: string[]
  /** One line per modeled component, '<waterfall key> (<label>): <derivation>', generated from the waterfall's own steps (StrategyBacktestResult.modeledComponents). */
  modeledComponents: string[]
  notes: string[]
  modeled: true
}

/** A dated series point. */
export interface SeriesPoint {
  date: string
  value: number
}

export interface LandedPathInput {
  lane: PathLane
  /** The as-of 'YYYY-MM-DD' of the frozen legs; a decision month must have ended before its month. */
  asOf: string
  /** Decision months 'YYYY-MM' (any order; deduplicated and sorted; months not complete at the as-of are dropped, said). */
  months: readonly string[]
  /** Contract bars of the line's root (buildStrip reads only those on or before each origin). */
  bars: readonly TargetBar[]
  /** The lane's basis series with its catalog lag; null when the lane has none. */
  basisSeries: { id: string; lagDays: number; points: readonly SeriesPoint[] } | null
  /** The policy default basis at the lane's origin (today's policy), or null. */
  defaultBasis: { usdT: number; note: string; policyVersion: number } | null
  /** The lane's freight route; null when it is not stored. */
  route: FreightRoute | null
  /** The route's proxy series with its catalog lag; null when the route has none (or the catalog no lag for it). */
  freightProxy: { id: string; lagDays: number; points: readonly SeriesPoint[] } | null
  /** USD/PHP spots from ONE source. */
  fx: { source: string | null; points: readonly { date: string; usdPhp: number }[] }
  /** Today's landed resolution with a stand-in price (resolveLandedInput): the frozen legs, its gaps and sources. */
  frozen: { input: LandedCostInput | null; missing: readonly string[]; notes: readonly string[]; sources: readonly string[] }
  /** Horizons 1..n (default HORIZONS = 12). */
  horizons?: number
}

const byDate = <T extends { date: string }>(a: T, b: T): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

/** The last point public at `origin` (stamp + lagDays on or before it) in a date-ascending list with finite values; null when none. */
function lastPublic(points: readonly SeriesPoint[], lagDays: number, origin: string): SeriesPoint | null {
  let lo = 0
  let hi = points.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (availableAt({ publicationLagDays: lagDays }, points[mid].date) <= origin) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found < 0 ? null : points[found]
}

/** The last spot dated on or before `origin` in a date-ascending list; null when none. */
function lastSpot(points: readonly { date: string; usdPhp: number }[], origin: string): { date: string; usdPhp: number } | null {
  let lo = 0
  let hi = points.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].date <= origin) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found < 0 ? null : points[found]
}

/** Calendar-dated points with finite values (positive for a spot), ascending; a repeated date keeps its last row. */
function cleanPoints(points: readonly SeriesPoint[]): SeriesPoint[] {
  const m = new Map<string, number>()
  for (const p of points) if (isCalendarDate(p.date) && Number.isFinite(p.value)) m.set(p.date, p.value)
  return [...m.entries()].map(([date, value]) => ({ date, value })).sort(byDate)
}

/** The step keys whose input changes with t (the rest is frozen at today's legs). */
const PER_MONTH_KEYS = new Set<string>(['contract_price', 'freight', 'fx'])
/** Gaps of today's resolution a path replaces month by month (the stand-in price, its basis, the as-of freight and spot). */
const REPLACED_GAPS = new Set<string>(['price', 'prices', 'basis', 'freight', 'fx'])
/** What fills a lane's derived basis series (named where a month has no value public). */
const BASIS_FIX = `${DATA_FIX} (the derived Gulf basis)`
const fmt = (x: number, dp = 2): string => String(+x.toFixed(dp))

/**
 * The landed-cost path of a lane (header) from rows: per complete decision month, the basis,
 * freight and spot public at its origin and the 12 cells of the strip with their landed COGS PHP/t
 * (null with the gap unless the chain is complete). PURE (no database, no clock); throws on a
 * malformed as-of or month.
 */
export function buildLandedPath(input: LandedPathInput): LandedPath {
  const { lane } = input
  const { root, asset } = targetRootOf(lane.line)
  const asOf = dateOf(input.asOf)
  if (!isCalendarDate(asOf)) throw new Error(`buildLandedPath: asOf must be a calendar date (got ${input.asOf})`)
  const horizons = input.horizons ?? HORIZONS
  const notes: string[] = []
  const missing = new Set<string>()

  // Decision months: complete at the as-of only.
  const requested = [...new Set(input.months)]
  for (const m of requested) if (!MONTH_RE.test(m)) throw new Error(`buildLandedPath: month must be YYYY-MM (got ${m})`)
  requested.sort()
  const lastComplete = addMonths(monthOf(asOf), -1)
  const months = requested.filter((m) => m <= lastComplete)
  if (months.length < requested.length) notes.push(`${requested.length - months.length} month(s) after ${lastComplete} dropped: a decision month must have ended before the as-of month (${monthOf(asOf)})`)

  // The strip at every origin (bars after an origin are never read for it).
  const origins = months.map((m) => monthEnd(m))
  const stripByOrigin = new Map<string, StripRow[]>()
  for (const row of buildStrip({ root, asset, origins, bars: input.bars, horizons })) {
    const list = stripByOrigin.get(row.origin)
    if (list) list.push(row)
    else stripByOrigin.set(row.origin, [row])
  }

  // Basis: the series public at the origin, else the policy default, else none (the lane is unpriced).
  const basisPoints = input.basisSeries ? cleanPoints(input.basisSeries.points) : []
  const basisNone = input.basisSeries == null && input.defaultBasis == null
  const noBasisReason = `no FOB basis for ${lane.line} from ${lane.origin}: no derived basis series and no policy defaultBasis — the strip alone is not a price, so the landed cost is not computed`
  if (basisNone) {
    missing.add('basis')
    notes.push(noBasisReason)
  }
  const basisAt = (origin: string): PathMonth['basis'] => {
    if (input.basisSeries) {
      const p = lastPublic(basisPoints, input.basisSeries.lagDays, origin)
      return p ? { usdT: p.value, stamp: p.date, source: input.basisSeries.id } : { usdT: null, stamp: null, source: `${input.basisSeries.id}: no value public by ${origin} (stamp + ${input.basisSeries.lagDays} days) — ${BASIS_FIX}` }
    }
    if (input.defaultBasis) return { usdT: input.defaultBasis.usdT, stamp: null, source: `policy v${input.defaultBasis.policyVersion} defaultBasis ${lane.line} ${lane.origin}` }
    return { usdT: null, stamp: null, source: noBasisReason }
  }

  // Freight: the route's proxy public at the origin, else its fixed estimate (freightUsdT's own rule), no bunker term.
  const route = input.route
  if (!route) {
    missing.add('route')
    notes.push(`no freight route ${lane.routeId} stored: freight is missing in every cell`)
  }
  const proxyPoints = input.freightProxy ? cleanPoints(input.freightProxy.points) : []
  const freightAt = (origin: string): PathMonth['freight'] => {
    if (!route) return { usdT: null, proxyStamp: null, note: `no freight route ${lane.routeId}` }
    const p = input.freightProxy ? lastPublic(proxyPoints, input.freightProxy.lagDays, origin) : null
    const est = freightUsdT(route, p?.value ?? null, null)
    // freightUsdT's own branch condition: a proxy series on the route and a positive proxy value.
    const usedProxy = route.proxySeries != null && p != null && p.value > 0
    return { usdT: est.value, proxyStamp: usedProxy ? p.date : null, note: est.note }
  }

  // FX: the one source's spot on or before the origin.
  const fxPoints = input.fx.points.filter((p) => isCalendarDate(p.date) && Number.isFinite(p.usdPhp) && p.usdPhp > 0).sort(byDate)
  const fxSource = input.fx.source
  const quote = (usdPhp: number, date: string): FxQuote => ({ currency: 'USD', toPhp: usdPhp, usdPhp, kind: 'spot', asOf: date, source: `${fxSource ?? 'USD/PHP spot'} (spot standing in for the forward)` })

  // Today's frozen legs.
  const frozen = input.frozen.input
  for (const g of input.frozen.missing) if (frozen == null || !REPLACED_GAPS.has(g)) missing.add(g)
  const frozenGap = `today's landed legs are not resolved (${input.frozen.notes[0] ?? (input.frozen.missing.join(', ') || 'no input')})`
  if (frozen == null) notes.push(frozenGap)

  const out: PathMonth[] = months.map((month, i) => {
    const origin = origins[i]
    const basis = basisAt(origin)
    const freight = freightAt(origin)
    const spot = lastSpot(fxPoints, origin)
    const fx = { usdPhp: spot?.usdPhp ?? null, date: spot?.date ?? null }
    const cells = (stripByOrigin.get(origin) ?? []).map((row): PathCell => {
      const futuresUsdT = row.implied
      const fobUsdT = futuresUsdT != null && basis.usdT != null ? futuresUsdT + basis.usdT : null
      const cell: PathCell = { h: row.horizon, deliveryMonth: row.targetMonth, contract: row.contract, settleDate: row.settleDate, futuresUsdT, fobUsdT, landedPhpT: null, gap: null }
      if (frozen == null) cell.gap = frozenGap
      else if (futuresUsdT == null) cell.gap = `no ${row.contract} close on or before ${origin}`
      else if (basis.usdT == null) cell.gap = basis.source
      else if (fobUsdT == null || !(fobUsdT >= 0)) cell.gap = `FOB ${fobUsdT} USD/t (futures ${fmt(futuresUsdT)} + basis ${fmt(basis.usdT)}) is not a price`
      else if (spot == null) cell.gap = `no USD/PHP spot on or before ${origin}${fxSource ? ` (${fxSource})` : ''}`
      else {
        const res = landedCost({ ...frozen, price: { basis: 'fob', value: fobUsdT, currency: 'USD' }, freightUsdT: freight.usdT, fx: quote(spot.usdPhp, spot.date), modeledKeys: [...WATERFALL_KEYS] })
        if (complete(res)) cell.landedPhpT = res.effectiveCostPhpT
        else cell.gap = `price chain incomplete: missing ${res.missing.join(', ')}`
      }
      return cell
    })
    return { month, origin, basis, freight, fx, cells }
  })

  // A series lane's months with no basis value public: never filled by the default, said once for the path.
  const unpublished = input.basisSeries ? out.filter((m) => m.basis.usdT == null) : []
  if (input.basisSeries && unpublished.length) {
    const { id } = input.basisSeries
    const first = unpublished[0].month
    const last = unpublished[unpublished.length - 1].month
    const span = first === last ? first : `${first} → ${last}`
    missing.add('basis')
    notes.push(
      basisPoints.length === 0
        ? `${id} holds no stored value: no decision month is landed (${unpublished.length} month(s), ${span}) — ${BASIS_FIX}`
        : `${id}: no value public by the end of ${unpublished.length} decision month(s) (${span}): those months are not landed — ${BASIS_FIX}`,
    )
  }

  const firstNoFx = out.find((m) => m.fx.usdPhp == null)
  if (firstNoFx) notes.push(`no USD/PHP spot on or before ${firstNoFx.origin}${fxSource ? ` in ${fxSource}` : ''}: months without one are not landed`)

  return {
    line: lane.line,
    asset,
    root,
    origin: lane.origin,
    routeId: lane.routeId,
    asOf,
    fxSource,
    months: out,
    missing: [...missing],
    modeledComponents: modeledComponentsOf(input, asOf),
    notes,
    modeled: true,
  }
}

/** The resolver's source line that starts with `prefix` ('params ', 'tariff '), or null. */
const sourceLine = (sources: readonly string[], prefix: string): string | null => sources.find((s) => s.startsWith(prefix)) ?? null

/**
 * One line per waterfall step of the path ('<key> (<label>): <derivation>'), from the steps landedCost
 * itself produces on today's frozen legs: the three per-month legs (contract price, freight, FX) and
 * every frozen one. Without frozen legs only the per-month legs are described.
 */
function modeledComponentsOf(input: LandedPathInput, asOf: string): string[] {
  const { lane } = input
  const basisText = input.basisSeries
    ? `the ${input.basisSeries.id} FOB basis public at that month-end (date stamp + ${input.basisSeries.lagDays} days)`
    : input.defaultBasis
      ? `the policy default FOB basis ${input.defaultBasis.usdT} USD/t at ${lane.origin} (policy v${input.defaultBasis.policyVersion}: ${input.defaultBasis.note}), held for every month`
      : `no FOB basis (none in the policy or the series catalog): not priced`
  const route = input.route
  const freightText = !route
    ? `no freight route ${lane.routeId}: missing`
    : input.freightProxy
      ? `route ${route.id}: ${input.freightProxy.id} public at each month-end (date stamp + ${input.freightProxy.lagDays} days) × ${route.distanceFactor} + ${route.parcelPremiumUsdT} USD/t, the fixed estimate ${route.fixedUsdT ?? 'none'} USD/t where no value is public; no bunker term`
      : `route ${route.id}: fixed estimate ${route.fixedUsdT ?? 'none'} USD/t in every month`
  const perMonth: Record<string, string> = {
    contract_price: `the close on or before each month-end of the contract covering the delivery month (tradingCoverMonth), USD/t, + ${basisText}; modeled`,
    freight: `${freightText}; modeled`,
    fx: `USD/PHP spot (${input.fx.source ?? 'no source stored'}) on or before each month-end stands in for the forward: no historical forward strip is stored; modeled`,
  }
  const frozen = input.frozen.input
  if (!frozen) return [...PER_MONTH_KEYS].map((k) => `${k}: ${perMonth[k]}`)
  // The template waterfall: today's legs with a stand-in price, freight and the as-of spot — only its step keys and labels are read.
  const template: LandedCostResult = landedCost({ ...frozen, price: { basis: 'fob', value: 1, currency: 'USD' }, freightUsdT: 1, modeledKeys: [...WATERFALL_KEYS] })
  const paramsLine = sourceLine(input.frozen.sources, 'params ') ?? 'the landed params row'
  const tariffLine = sourceLine(input.frozen.sources, 'tariff ')
  return template.steps.map((s) => {
    if (PER_MONTH_KEYS.has(s.key)) return `${s.key} (${s.label}): ${perMonth[s.key]}`
    if (s.key === 'duty') {
      return frozen.tariff
        ? `duty (${s.label}): today's (${asOf}) ${tariffLine ?? `tariff ${frozen.tariff.regime} ${frozen.tariff.ratePct}%`} held for every month — the tariff rows before 2024-07 do not exist; modeled`
        : `duty (${s.label}): no tariff row valid at ${asOf} (missing): no duty in any month; modeled`
    }
    if (s.key === 'vat') return `vat (${s.label}): today's (${asOf}) VAT treatment (${frozen.vat.exempt ? 'exempt' : frozen.vat.creditable ? 'creditable' : 'not creditable'}) held for every month; modeled`
    return `${s.key} (${s.label}): frozen at today's (${asOf}) ${paramsLine} for every month; modeled`
  })
}

// ---------------------------------------------------------------------------
// Landed path reader
// ---------------------------------------------------------------------------

/** The FX sources in fx.ts precedence (BSP → Yahoo → ECB). */
const FX_ORDER: readonly FxSource[] = ['bsp', 'yahoo', 'ecb']

/**
 * The path's one USD/PHP series (header): every source's own series from the month before the first
 * origin to the as-of (fxSeries with that source preferred, kept only when that source answered),
 * then the first in precedence whose first point is on or before the first origin, else the one
 * reaching furthest back. No source → no points.
 */
export function pathFxSeries(firstOrigin: string, asOf: string): { source: string | null; points: { date: string; usdPhp: number }[] } {
  const from = `${addMonths(monthOf(firstOrigin), -1)}-01`
  const own = FX_ORDER.map((s) => ({ s, series: fxSeries(from, asOf, s) })).filter((c) => c.series.source === FX_SOURCE_LABEL[c.s] && c.series.points.length > 0)
  if (own.length === 0) return { source: null, points: [] }
  const covering = own.find((c) => c.series.points[0].date <= firstOrigin)
  const pick = covering ?? own.reduce((best, c) => (c.series.points[0].date < best.series.points[0].date ? c : best))
  return { source: pick.series.source, points: pick.series.points }
}

/** A stand-in FOB price: it lets today's resolution skip the strip; every cell replaces it. */
const STAND_IN_PRICE = { basis: 'fob', value: 1, currency: 'USD' } as const

export interface LandedPathOptions {
  /** The as-of 'YYYY-MM-DD' (default today, UTC): the frozen legs and the cut of every read. */
  asOf?: string
  /** First decision month 'YYYY-MM' (default the month of the root's first stored bar). */
  from?: string
  /** Last decision month (default, and at most, the last complete month before the as-of month). */
  to?: string
  /** The root's contract bars already read (readRootContractBars at the as-of). */
  bars?: readonly TargetBar[]
}

/**
 * The landed-cost path of a backtested line (header): reads the root's bars, the lane's basis series
 * or the current policy's default, the route and its proxy, the path's one FX series and today's
 * frozen legs, then buildLandedPath. Throws on a malformed as-of or month.
 */
export function landedPath(line: BacktestLine, opts: LandedPathOptions = {}): LandedPath {
  ensureProcurement()
  const lane = PATH_LANES[line]
  const { root } = targetRootOf(line)
  const asOf = dateOf(opts.asOf ?? todayUtc())
  for (const m of [opts.from, opts.to]) if (m != null && !MONTH_RE.test(m)) throw new Error(`landedPath: from / to must be YYYY-MM (got ${m})`)
  const bars = opts.bars ?? readRootContractBars(root, asOf)
  const lastComplete = addMonths(monthOf(asOf), -1)
  const firstBar = bars.reduce<string | null>((d, b) => (d == null || b.date < d ? b.date : d), null)
  const from = opts.from ?? (firstBar ? monthOf(firstBar) : lastComplete)
  const to = opts.to != null && opts.to < lastComplete ? opts.to : lastComplete
  const months = from <= to ? monthRange(from, monthsAhead(from, to) + 1) : []

  const basisSpec = lane.basisSeries ? procSeries(lane.basisSeries) : undefined
  if (lane.basisSeries && !basisSpec) throw new Error(`landedPath: ${lane.basisSeries} is not in the series catalog`)
  const basisSeries = basisSpec ? { id: basisSpec.id, lagDays: basisSpec.publicationLagDays, points: readMacro(basisSpec.id).map((p) => ({ date: p.date, value: p.value })) } : null
  const policy = currentPolicy()
  const def = lane.basisSeries ? undefined : policy.policy.defaultBasis[line]?.[lane.origin]
  const defaultBasis = def ? { usdT: def.usdT, note: def.note, policyVersion: policy.version } : null

  const route = listFreightRoutes().find((r) => r.id === lane.routeId) ?? null
  const proxySpec = route?.proxySeries ? procSeries(route.proxySeries) : undefined
  const freightProxy = proxySpec ? { id: proxySpec.id, lagDays: proxySpec.publicationLagDays, points: readMacro(proxySpec.id).map((p) => ({ date: p.date, value: p.value })) } : null

  const fx = months.length ? pathFxSeries(monthEnd(months[0]), asOf) : { source: null, points: [] }
  const r = resolveLandedInput({ commodity: line, origin: lane.origin, month: monthOf(asOf), asOf, fxKind: 'spot', price: STAND_IN_PRICE })
  const path = buildLandedPath({
    lane,
    asOf,
    months,
    bars,
    basisSeries,
    defaultBasis,
    route,
    freightProxy,
    fx,
    frozen: { input: r.input, missing: r.missing, notes: r.notes, sources: r.sources.filter((s) => !s.startsWith('given price')) },
  })
  if (route?.proxySeries && !proxySpec) path.notes.push(`freight proxy ${route.proxySeries} has no publication lag in the series catalog: the route's fixed estimate stands in`)
  return path
}

// ---------------------------------------------------------------------------
// Demand
// ---------------------------------------------------------------------------

export interface DemandMonth {
  month: string
  /** The profile month whose figures it repeats (same calendar month); null when the profile has none. */
  profileMonth: string | null
  p10: number | null
  p50: number | null
  p90: number | null
}

export interface DemandProfileMonth {
  month: string
  p10: number | null
  p50: number | null
  p90: number | null
  /** The weakest source summed into the month (actual > plan > modeled); null without a requirement. */
  sourceUsed: string | null
}

export interface DemandPath {
  commodity: ProcCommodityId
  /** The 12 profile months M0..M11 from the as-of month with their resolved figures (null where none is stored). */
  profile: DemandProfileMonth[]
  months: DemandMonth[]
  /** Calendar months (1–12) the profile holds no requirement for, ascending; their demand is null. */
  missingCalendarMonths: number[]
  /** Why some or every month is null; null when the profile is complete. */
  reason: string | null
  derivation: string
  modeled: true
}

/**
 * The one modeled demand path (header) from the resolved requirements of the 12 profile months:
 * each delivery month repeats the profile month of its calendar month; a calendar month without a
 * requirement is null with the reason. Throws unless `profileMonths` are 12 consecutive months or on
 * a malformed delivery month. PURE.
 */
export function demandPathFrom(commodity: ProcCommodityId, profileMonths: readonly string[], resolved: readonly Pick<ResolvedRequirement, 'month' | 'p10' | 'p50' | 'p90' | 'sourceUsed'>[], deliveryMonths: readonly string[]): DemandPath {
  if (profileMonths.length !== 12 || !MONTH_RE.test(profileMonths[0]) || profileMonths.some((m, i) => m !== addMonths(profileMonths[0], i))) {
    throw new Error(`demandPathFrom: the profile must be 12 consecutive months (got ${profileMonths.join(', ')})`)
  }
  for (const m of deliveryMonths) if (!MONTH_RE.test(m)) throw new Error(`demandPathFrom: delivery month must be YYYY-MM (got ${m})`)
  const byMonth = new Map<string, Pick<ResolvedRequirement, 'month' | 'p10' | 'p50' | 'p90' | 'sourceUsed'>>()
  for (const r of resolved) if (profileMonths.includes(r.month) && Number.isFinite(r.p50)) byMonth.set(r.month, r)
  const profile: DemandProfileMonth[] = profileMonths.map((month) => {
    const r = byMonth.get(month)
    return r ? { month, p10: r.p10, p50: r.p50, p90: r.p90, sourceUsed: r.sourceUsed } : { month, p10: null, p50: null, p90: null, sourceUsed: null }
  })
  const calendar = (m: string): number => Number(m.slice(5, 7))
  const byCalendar = new Map(profile.filter((p) => p.p50 != null).map((p) => [calendar(p.month), p]))
  const missingCalendarMonths = Array.from({ length: 12 }, (_, i) => i + 1).filter((c) => !byCalendar.has(c))
  const months: DemandMonth[] = deliveryMonths.map((month) => {
    const p = byCalendar.get(calendar(month))
    return p ? { month, profileMonth: p.month, p10: p.p10, p50: p.p50, p90: p.p90 } : { month, profileMonth: null, p10: null, p50: null, p90: null }
  })
  const first = profileMonths[0]
  const last = profileMonths[11]
  const reason =
    missingCalendarMonths.length === 0
      ? null
      : missingCalendarMonths.length === 12
        ? `no requirement for ${commodity} in ${first} → ${last}: no demand path`
        : `the ${first} → ${last} profile holds no requirement for calendar month(s) ${missingCalendarMonths.join(', ')}: their demand is null, never filled`
  return {
    commodity,
    profile,
    months,
    missingCalendarMonths,
    reason,
    derivation: `today's 12-month profile (${first} → ${last}: resolved actual > plan > modeled and summed over the business units) repeated by calendar month — one modeled path, identical for every strategy`,
    modeled: true,
  }
}

/** The demand path of a line for the given delivery months, from today's 12-month profile (the as-of month and the next 11). */
export function demandPath(commodity: ProcCommodityId, deliveryMonths: readonly string[], opts: { asOf?: string } = {}): DemandPath {
  ensureProcurement()
  const asOf = dateOf(opts.asOf ?? todayUtc())
  const profileMonths = monthRange(monthOf(asOf), 12)
  const resolved = resolveRequirements({ commodity, from: profileMonths[0], to: profileMonths[11] })
  return demandPathFrom(commodity, profileMonths, resolved, deliveryMonths)
}
