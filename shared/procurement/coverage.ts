// PURE coverage ladder arithmetic shared by the server (coverage service, marks, alerts) and the
// client (Book › Coverage chart): one cell per month from the as-of month, the layers in order
// (stock on hand → fixed physical → basis-fixed → delta-adjusted derivatives → open), the
// policy corridor actually enforced and the feed-energy pool view. Decisions a reader should
// know: (1) the horizon is inclusive (default 24 → 25 cells, ahead 0..24, so the M19-24 bucket
// is fully shown) and "next N months" always means the first N cells; (2) the P10 hard cap wins
// over the band — `effectiveMax = min(band.max, p10Cap)` and `effectiveMin = min(band.min,
// effectiveMax)` — so a demand collapse can never leave the desk with a minimum above its
// maximum (status `capped`); (3) stock counts dated after the as-of date are ignored, so a
// backtest or a past-dated mark never sees a future count; (4) when the inputs carry ANY stock
// count for the line dated on or before the as-of date, inventory is the source of truth for
// grain that has arrived and `delivered` contracts are NOT counted (they would double count the
// stock they became) — with no count at all, `delivered` contracts keep counting; (5) a contract
// priced in PHP carries no USD exposure, like one with a locked FX rate (AUD contracts stay in
// the USD exposure until the FX resolver converts them). All ids come from ../procurement.ts.
import {
  HEDGE_ROOT_SPECS,
  ISO_DATE_RE,
  MONTH_RE,
  PROC_COMMODITIES,
  bandFor,
  bucketFor,
  isHedgeRoot,
  lotTonnes,
  monthRange,
  monthsAhead,
  type Contract,
  type CoverageBreach,
  type CoverageCell,
  type CoverageLadder,
  type CoverageStatus,
  type Fixation,
  type Hedge,
  type Inventory,
  type PolicyBand,
  type PoolCoverage,
  type ProcCommodityId,
  type ProcPolicy,
  type RequirementSource,
  type ResolvedRequirement,
  type SubstitutionRule,
} from '../procurement.js'

export { bucketFor }

export interface CoverageInputs {
  /** ISO date (YYYY-MM-DD); the ladder starts at its month. */
  asOf: string
  commodity: ProcCommodityId
  requirements: ResolvedRequirement[]
  contracts: Contract[]
  fixations: Fixation[]
  hedges: Hedge[]
  /** Stock counts; rows dated after `asOf` are ignored, and any row known at `asOf` stops `delivered` contracts counting. */
  inventory: Inventory[]
  policy: ProcPolicy
  policyVersion: number
  /** Month → reference landed USD/t used to size the open FX exposure; null = unknown. */
  referenceUsdT: Record<string, number | null>
  /** Months ahead of the as-of month, inclusive (default 24 → 25 cells). */
  horizonMonths?: number
}

/** Counted contracts; `delivered` only while the line has no stock count known at the as-of date (header, decision 4). */
const COUNTED_CONTRACT = new Set<Contract['status']>(['approved', 'open', 'shipped', 'delivered'])
const PIPELINE_CONTRACT = new Set<Contract['status']>(['approved', 'open', 'shipped'])
const COUNTED_HEDGE = new Set<Hedge['status']>(['approved', 'open'])
const SOURCE_RANK: Record<RequirementSource, number> = { modeled: 0, plan: 1, actual: 2 }
const DAYS_PER_MONTH = 30.4375

/** Finite or zero: a NaN tonne never reaches a cell. */
const fin = (x: number | null | undefined): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

const pctOf = (x: number, base: number): number | null => (base > 0 ? (100 * x) / base : null)

/** FX legs (forwards, NDFs, options on a USD notional) never go through lotTonnes. */
function isFxHedge(h: Hedge): boolean {
  return h.instrument.startsWith('fx_') || (isHedgeRoot(h.root) && HEDGE_ROOT_SPECS[h.root].kind === 'fx')
}

/**
 * The corridor actually enforced: the P10 hard cap lowers the maximum, and the minimum can
 * never sit above that maximum. Null when there is no band or no requirement (no cap).
 */
export function effectiveCorridor(band: Pick<PolicyBand, 'minPct' | 'maxPct'> | null, p10CapPct: number | null): { effectiveMinPct: number | null; effectiveMaxPct: number | null } {
  if (!band || p10CapPct == null) return { effectiveMinPct: null, effectiveMaxPct: null }
  const effectiveMaxPct = Math.min(band.maxPct, p10CapPct)
  return { effectiveMinPct: Math.min(band.minPct, effectiveMaxPct), effectiveMaxPct }
}

/**
 * Cell status with the frozen precedence: no_requirement > no_band > capped (the cap sits
 * below the band minimum, so the hard rule lowered the floor) > below_min > above_max > in_band.
 * `below_min` / `above_max` are judged against the effective corridor, never the raw band.
 */
export function cellStatus(a: { r50: number; band: Pick<PolicyBand, 'minPct' | 'maxPct'> | null; p10CapPct: number | null; priceProtectedPct: number | null }): CoverageStatus {
  if (a.r50 <= 0 || a.priceProtectedPct == null || a.p10CapPct == null) return 'no_requirement'
  if (!a.band) return 'no_band'
  const { effectiveMinPct, effectiveMaxPct } = effectiveCorridor(a.band, a.p10CapPct)
  if (a.p10CapPct < a.band.minPct) return 'capped'
  if (effectiveMinPct != null && a.priceProtectedPct < effectiveMinPct) return 'below_min'
  if (effectiveMaxPct != null && a.priceProtectedPct > effectiveMaxPct) return 'above_max'
  return 'in_band'
}

/** One month of requirement: the `all` row when present, else the sum of the entity rows (weakest source wins). */
function requirementFor(rows: ResolvedRequirement[]): { r10: number; r50: number; r90: number; sourceUsed: RequirementSource | null } {
  if (rows.length === 0) return { r10: 0, r50: 0, r90: 0, sourceUsed: null }
  const all = rows.find((r) => r.entityId === 'all')
  const use = all ? [all] : rows
  let r10 = 0
  let r50 = 0
  let r90 = 0
  let sourceUsed: RequirementSource = 'actual'
  for (const r of use) {
    r10 += fin(r.p10)
    r50 += fin(r.p50)
    r90 += fin(r.p90)
    if (SOURCE_RANK[r.sourceUsed] < SOURCE_RANK[sourceUsed]) sourceUsed = r.sourceUsed
  }
  return { r10, r50, r90, sourceUsed }
}

/**
 * Stock on hand known at the as-of date: the latest row per entity and location (a recount
 * replaces, never adds). Rows dated after the as-of date are ignored, so an earlier count of
 * the same location stands in for a future one.
 */
function latestInventory(rows: Inventory[], commodity: ProcCommodityId, asOf: string): Inventory[] {
  const latest = new Map<string, Inventory>()
  for (const r of rows) {
    if (r.commodity !== commodity || r.asOf.slice(0, 10) > asOf) continue
    const key = `${r.entityId}:${r.location}`
    const cur = latest.get(key)
    if (!cur || r.asOf > cur.asOf || (r.asOf === cur.asOf && r.id > cur.id)) latest.set(key, r)
  }
  return [...latest.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * First layer: stock fills the nearest months in order, each up to its P50 requirement, and
 * the remainder carries forward; stock beyond the horizon's requirements stays unallocated.
 */
function allocateInventory(stock: Inventory[], r50ByMonth: number[]): { tonnes: number[]; ids: string[][] } {
  const tonnes = r50ByMonth.map(() => 0)
  const ids = r50ByMonth.map((): string[] => [])
  let m = 0
  for (const row of stock) {
    let left = Math.max(0, fin(row.tonnes))
    while (left > 0 && m < r50ByMonth.length) {
      const room = r50ByMonth[m] - tonnes[m]
      if (room <= 0) {
        m++
        continue
      }
      const take = Math.min(room, left)
      tonnes[m] += take
      ids[m].push(row.id)
      left -= take
      if (left > 0) m++
    }
  }
  return { tonnes, ids }
}

/** Fixed tonnes of a counted contract: fixed → all; basis / tbf → what has been fixed; index → none. */
function fixedPhysicalT(c: Contract, fixedByContract: Map<string, number>): number {
  const q = fin(c.quantityT)
  if (c.priceType === 'fixed') return q
  if (c.priceType === 'index') return 0
  return Math.min(q, fixedByContract.get(c.id) ?? 0)
}

/** Share of a hedge linked to a month (linked shares sum to 1 per the input schema). */
function linkedShare(h: Hedge, month: string): number {
  let s = 0
  for (const l of h.linkedMonths) if (l.month === month) s += fin(l.share)
  return s
}

/**
 * The coverage ladder of one line: cells from the as-of month to the horizon (inclusive) with
 * every layer, the policy corridor and the hard-rule breaches, plus the headline summary.
 * Counted book: contracts approved | open | shipped, plus delivered only while the line has no
 * stock count dated on or before the as-of date (header, decision 4); hedges approved | open;
 * rows of other lines are ignored. Throws unless the as-of date is a real YYYY-MM-DD (month
 * 01–12): the only alternative is NaN months, or a ladder silently starting next January.
 */
export function coverageLadder(i: CoverageInputs): CoverageLadder {
  if (!ISO_DATE_RE.test(i.asOf) || !MONTH_RE.test(i.asOf.slice(0, 7))) throw new Error(`coverageLadder: asOf must be an ISO date (YYYY-MM-DD with a month 01–12), got ${JSON.stringify(i.asOf)}`)
  const asOfMonth = i.asOf.slice(0, 7)
  const horizon = Number.isFinite(i.horizonMonths) ? Math.max(0, Math.floor(i.horizonMonths as number)) : 24
  const months = monthRange(asOfMonth, horizon + 1)
  const commodity = i.commodity

  const reqByMonth = new Map<string, ResolvedRequirement[]>()
  for (const r of i.requirements) {
    if (r.commodity !== commodity) continue
    const list = reqByMonth.get(r.month) ?? []
    list.push(r)
    reqByMonth.set(r.month, list)
  }
  const requirements = months.map((m) => requirementFor(reqByMonth.get(m) ?? []))

  const stock = latestInventory(i.inventory, commodity, i.asOf)
  const totalStockT = stock.reduce((s, r) => s + Math.max(0, fin(r.tonnes)), 0)
  const inventory = allocateInventory(stock, requirements.map((r) => r.r50))

  // A stock count (even of zero tonnes) makes inventory the source of truth for arrived grain.
  const countedStatus = stock.length > 0 ? PIPELINE_CONTRACT : COUNTED_CONTRACT
  const contracts = i.contracts.filter((c) => c.commodity === commodity && countedStatus.has(c.status))
  const counted = new Set(contracts.map((c) => c.id))
  const fixedByContract = new Map<string, number>()
  for (const f of i.fixations) {
    if (!counted.has(f.contractId)) continue
    fixedByContract.set(f.contractId, (fixedByContract.get(f.contractId) ?? 0) + Math.max(0, fin(f.tonnes)))
  }
  const hedges = i.hedges.filter((h) => h.commodity === commodity && COUNTED_HEDGE.has(h.status))

  const cells: CoverageCell[] = months.map((month, idx) => {
    const { r10, r50, r90, sourceUsed } = requirements[idx]
    const ahead = monthsAhead(asOfMonth, month)
    const bucket = bucketFor(ahead)
    const band = bucket ? bandFor(i.policy, commodity, bucket) : null

    const own = contracts.filter((c) => c.deliveryMonth === month)
    let contractT = 0
    let fixedT = 0
    let basisFixedT = 0
    let pesoFixedT = 0 // tonnes with no USD exposure: FX rate locked on the contract, or priced in PHP
    for (const c of own) {
      const q = fin(c.quantityT)
      contractT += q
      fixedT += fixedPhysicalT(c, fixedByContract)
      if (c.priceType === 'fixed' || c.priceType === 'basis') basisFixedT += q
      if (c.fxRateLocked != null || c.currency === 'PHP') pesoFixedT += q
    }

    let derivativeT = 0
    let fxHedgedUsd = 0
    const hedgeIds: string[] = []
    for (const h of hedges) {
      const share = linkedShare(h, month)
      if (share <= 0) continue
      const sign = h.side === 'buy' ? 1 : -1
      if (isFxHedge(h)) fxHedgedUsd += sign * fin(h.notionalUsd) * share
      else derivativeT += sign * fin(h.lots) * lotTonnes(h.root) * fin(h.delta) * share
      hedgeIds.push(h.id)
    }

    const inventoryT = inventory.tonnes[idx]
    const volumeSecuredT = inventoryT + contractT
    const priceProtectedT = inventoryT + fixedT + Math.max(0, derivativeT)
    const ref = i.referenceUsdT[month]
    const openUsdExposure = typeof ref === 'number' && Number.isFinite(ref) ? (contractT - pesoFixedT + Math.max(0, r50 - volumeSecuredT)) * ref : null

    const pct: CoverageCell['pct'] = {
      inventory: pctOf(inventoryT, r50),
      volumeSecured: pctOf(volumeSecuredT, r50),
      priceProtected: pctOf(priceProtectedT, r50),
      basisFixed: pctOf(basisFixedT, r50),
      fxCovered: openUsdExposure != null && openUsdExposure !== 0 ? (100 * fxHedgedUsd) / openUsdExposure : null,
      derivative: pctOf(derivativeT, r50),
    }
    const p10CapPct = pctOf(r10, r50)
    const { effectiveMinPct, effectiveMaxPct } = effectiveCorridor(band, p10CapPct)
    const status = cellStatus({ r50, band, p10CapPct, priceProtectedPct: pct.priceProtected })

    const breaches: CoverageBreach[] = []
    const ceiling = i.policy.hedgeCeilingPct[commodity]
    if (pct.priceProtected != null && p10CapPct != null && pct.priceProtected > p10CapPct) breaches.push('p10_cap')
    if (ceiling && pct.derivative != null && pct.derivative > ceiling.pct) breaches.push('hedge_ceiling')
    if (pct.priceProtected != null && effectiveMaxPct != null && pct.priceProtected > effectiveMaxPct) breaches.push('above_max')
    if (pct.priceProtected != null && effectiveMinPct != null && pct.priceProtected < effectiveMinPct) breaches.push('below_min')

    return {
      month,
      monthsAhead: ahead,
      bucket,
      r10,
      r50,
      r90,
      sourceUsed,
      inventoryT,
      volumeSecuredT,
      priceProtectedT,
      basisFixedT,
      derivativeT,
      fxHedgedUsd,
      openUsdExposure,
      pct,
      band: band ? { minPct: band.minPct, targetPct: band.targetPct, maxPct: band.maxPct, approver: band.approver } : null,
      p10CapPct,
      effectiveMinPct,
      effectiveMaxPct,
      status,
      breaches,
      contractIds: own.map((c) => c.id),
      hedgeIds,
      inventoryIds: inventory.ids[idx],
    }
  })

  const sum = (n: number, pick: (c: CoverageCell) => number) => cells.slice(0, n).reduce((s, c) => s + pick(c), 0)
  const r50Next3 = sum(3, (c) => c.r50)
  const r50Next12 = sum(12, (c) => c.r50)
  return {
    commodity,
    asOf: i.asOf,
    policyVersion: i.policyVersion,
    cells,
    summary: {
      next3mPriceProtectedPct: pctOf(sum(3, (c) => c.priceProtectedT), r50Next3),
      next12mPriceProtectedPct: pctOf(sum(12, (c) => c.priceProtectedT), r50Next12),
      next12mVolumeSecuredPct: pctOf(sum(12, (c) => c.volumeSecuredT), r50Next12),
      derivativeSharePct: pctOf(sum(12, (c) => c.derivativeT), r50Next12),
      daysOfCover: r50Next3 > 0 ? totalStockT / (r50Next3 / (3 * DAYS_PER_MONTH)) : null,
      breaches: cells.filter((c) => c.breaches.length > 0).length,
    },
  }
}

/** Corn-equivalent factor of feed wheat: the species-weighted metabolisable-energy ratio (mix normalised; 50/50 when empty). */
function wheatFactor(rule: SubstitutionRule, mix: { poultry: number; swine: number }): number {
  const poultry = Math.max(0, fin(mix.poultry))
  const swine = Math.max(0, fin(mix.swine))
  const total = poultry + swine
  const wp = total > 0 ? poultry / total : 0.5
  return wp * rule.meRatio.poultry + (1 - wp) * rule.meRatio.swine
}

/**
 * The feed-energy pool in corn-equivalent tonnes: corn 1 : 1, feed wheat × the species-weighted
 * ME ratio. Lines outside the pool are ignored; `byLine` keeps each line's native tonnes for the
 * drill-down and "covered" is the ladder's price-protected tonnes.
 */
export function poolCoverage(ladders: { commodity: ProcCommodityId; ladder: CoverageLadder }[], rule: SubstitutionRule, speciesMix: { poultry: number; swine: number }): PoolCoverage {
  const pool = ladders.filter((l) => PROC_COMMODITIES[l.commodity].feedEnergyPool)
  const factorOf = (c: ProcCommodityId): number => (c === rule.to ? wheatFactor(rule, speciesMix) : 1)
  const months = [...new Set(pool.flatMap((l) => l.ladder.cells.map((c) => c.month)))].sort()
  const cells: PoolCoverage['cells'] = months.map((month) => {
    let cornEquivalentReqT = 0
    let cornEquivalentCoveredT = 0
    const byLine: Record<string, { reqT: number; coveredT: number }> = {}
    for (const l of pool) {
      const cell = l.ladder.cells.find((c) => c.month === month)
      if (!cell) continue
      const f = factorOf(l.commodity)
      const reqT = fin(cell.r50)
      const coveredT = fin(cell.priceProtectedT)
      byLine[l.commodity] = { reqT, coveredT }
      cornEquivalentReqT += f * reqT
      cornEquivalentCoveredT += f * coveredT
    }
    return { month, cornEquivalentReqT, cornEquivalentCoveredT, pct: pctOf(cornEquivalentCoveredT, cornEquivalentReqT), byLine }
  })
  return { asOf: pool[0]?.ladder.asOf ?? '', lines: pool.map((l) => l.commodity), cells }
}

/**
 * Feed-energy switch rule: wheat is preferred when its landed price per tonne, relative to corn,
 * sits below the species ME ratio less the decision hurdle (0.948 − 0.015 = 0.933 for poultry).
 * `ratio` is null (and wheat is never preferred) unless BOTH landed prices are finite and
 * positive: a missing price coalesced to 0 must not flip the switch either way.
 */
export function substitutionSignal(landedCornPhpT: number, landedWheatPhpT: number, species: 'poultry' | 'swine', rule: SubstitutionRule): { preferWheat: boolean; ratio: number | null; threshold: number } {
  const threshold = rule.meRatio[species] - rule.hurdlePct
  const ratio = Number.isFinite(landedCornPhpT) && landedCornPhpT > 0 && Number.isFinite(landedWheatPhpT) && landedWheatPhpT > 0 ? landedWheatPhpT / landedCornPhpT : null
  return { preferWheat: ratio != null && ratio < threshold, ratio, threshold }
}

/**
 * Logistic share of feed wheat in the pool: 1 / (1 + exp(k · (ratio − threshold))), so the
 * share is 0.5 at the threshold, rises toward 1 as wheat gets cheaper and falls toward 0 as it
 * gets dearer; `rule.k` is the steepness per unit of price ratio (k = 25: a 4 % advantage ≈ 0.73).
 */
export function poolShare(ratio: number | null, rule: SubstitutionRule, species: 'poultry' | 'swine'): number | null {
  if (ratio == null || !Number.isFinite(ratio)) return null
  const threshold = rule.meRatio[species] - rule.hurdlePct
  return 1 / (1 + Math.exp(rule.k * (ratio - threshold)))
}
