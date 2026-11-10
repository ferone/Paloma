// Coverage service of the Commodity Procurement module: builds the pure ladder's inputs from the
// stores (the resolved requirements over the as-of month and the horizon, the whole book of the
// line — every contract status and every stock count, the pure ladder filters — the current policy
// version and a reference landed USD/t per month) and calls shared/procurement/coverage.ts; no
// layer is re-implemented here. Decisions a reader must know:
// - The reference USD/t that sizes a month's open FX exposure is the budget row of the month known
//   at the as-of date (set on or before it; newest fiscal year, highest version — a budget set after
//   a backtest's or a past-dated mark's as-of is unseen), else the landed cost at the line's
//   BUDGET_ORIGINS route off the strip at the spot rate (modeled, and only when its price chain is
//   complete: a legs-only waterfall is never a reference), else null — the cell's openUsdExposure is
//   then null, never 0. Corn's domestic default origin (PH farmgate, a peso figure) is deliberately
//   not the USD reference.
// - A strip-priced line (a listed future, an import origin) reads its strip once per ladder and
//   resolves the landed legs only for the months the strip settles: a month without a settle is
//   unpriced by construction, and the resolver's note for the first unpriced month stands for all
//   of them. An empty or sparse store then costs a handful of reads per line instead of a 36-month
//   scan per delivery month.
// - Every stock count of the line goes in as stored, zero counts included: a count of zero tonnes
//   still makes stock the source of truth for arrived grain (the ladder then stops counting
//   delivered contracts). The pure ladder is the one place that drops counts dated after the as-of
//   date — on the date part, so a datetime-stamped count on the as-of day counts — so a backtest or
//   a past-dated mark sees only what was known.
// - The pool view is the whole feed-energy pool (corn + feed wheat) whenever a pool line is in
//   scope: a pool line the scope leaves out is laddered for the pool alone, without a reference,
//   so the corn-equivalent cover never reads as "corn alone". SPECIES_MIX is a modeled constant
//   until the client supplies the poultry / swine split.
// - An entity scope ladders that unit's requirements, contracts and stock; hedges booked to the
//   unit count, group-level hedges (entityId null) do not — they belong to the group view.
import type { Provenance } from '../../shared/api.js'
import {
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  commoditiesForAsset,
  monthOf,
  monthRange,
  type BudgetRow,
  type BusinessUnitId,
  type CoverageLadder,
  type CoverageResponse,
  type CoverageStatus,
  type Fixation,
  type Hedge,
  type LandedCostResult,
  type PoolCoverage,
  type ProcCommodityId,
  type ProcPolicyVersion,
} from '../../shared/procurement.js'
import { coverageLadder, poolCoverage } from '../../shared/procurement/coverage.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import type { AssetId } from '../../shared/universe.js'
import { dateOf } from './fx.js'
import { BUDGET_ORIGINS, resolveLandedInput } from './landedCost.js'
import { rootOf, strip } from './prices.js'
import { currentPolicy, ensureProcurement, listBudgets, listContracts, listFixations, listHedges, listInventory } from './repo.js'
import { resolveRequirements } from './requirements.js'

/** Poultry / swine share of the feed-energy pool (modeled constant until the client supplies the species split). */
export const SPECIES_MIX: { poultry: number; swine: number } = { poultry: 0.6, swine: 0.4 }
/** The policy horizon: months ahead of the as-of month, inclusive (25 cells); the policy buckets end there. */
export const DEFAULT_HORIZON_MONTHS = 24
/** Cells the overview status judges: the as-of month and the next five. */
export const SUMMARY_STATUS_MONTHS = 6

/** Severity order of a cell status (lower is worse): capped > below_min > above_max > in_band > no_band > no_requirement. */
const STATUS_RANK: Record<CoverageStatus, number> = { capped: 0, below_min: 1, above_max: 2, in_band: 3, no_band: 4, no_requirement: 5 }
const today = (): string => new Date().toISOString().slice(0, 10)
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label

export interface CoverageQuery {
  commodity?: ProcCommodityId
  /** Every requirement line priced off the asset (ignored when `commodity` is given). */
  asset?: AssetId
  entityId?: BusinessUnitId
  /** Requirement scenario, default 'base'. */
  scenario?: string
  /** ISO date (a datetime is truncated to its date part); today when omitted. */
  asOf?: string
  /** Months ahead of the as-of month, inclusive, clamped to 0…24; default 24. */
  horizonMonths?: number
}

/** The lines a query covers: one line, an asset's lines, or every line. */
export function coverageScope(q: Pick<CoverageQuery, 'commodity' | 'asset'>): ProcCommodityId[] {
  if (q.commodity) return [q.commodity]
  if (q.asset) return commoditiesForAsset(q.asset)
  return [...PROC_COMMODITY_IDS]
}

function clampHorizon(h: number | undefined): number {
  return h != null && Number.isFinite(h) ? Math.min(DEFAULT_HORIZON_MONTHS, Math.max(0, Math.floor(h))) : DEFAULT_HORIZON_MONTHS
}

// ---------------------------------------------------------------------------
// Budgets as of a date
// ---------------------------------------------------------------------------

/**
 * The budget row of each month of a line known at `asOf` (set on or before that date, compared on
 * the date part; the newest fiscal year, then the highest version, per month). A budget set after
 * a backtest's or a past-dated mark's as-of is unseen (the leakage rule the stock counts follow).
 */
export function budgetsAsOf(commodity: ProcCommodityId, asOf: string): Map<string, BudgetRow> {
  const out = new Map<string, BudgetRow>()
  for (const b of listBudgets({ commodity })) {
    if (b.setAt.slice(0, 10) > asOf) continue
    const cur = out.get(b.month)
    if (!cur || b.fiscalYear > cur.fiscalYear || (b.fiscalYear === cur.fiscalYear && b.version > cur.version)) out.set(b.month, b)
  }
  return out
}

/** repo.budgetFor at a date: the budget row of a month set on or before `asOf` (newest fiscal year, highest version); null when none. */
export function budgetAsOf(commodity: ProcCommodityId, month: string, asOf: string): BudgetRow | null {
  return budgetsAsOf(commodity, asOf).get(month.slice(0, 7)) ?? null
}

// ---------------------------------------------------------------------------
// Reference USD/t per month (budget → landed strip → null)
// ---------------------------------------------------------------------------

export interface ReferencePrices {
  /** Month → reference landed USD/t; null = no price (the cell's openUsdExposure is then null). */
  byMonth: Record<string, number | null>
  budgetMonths: string[]
  /** Months priced off today's strip at the budget origin (modeled). */
  landedMonths: string[]
  unpricedMonths: string[]
  /** The resolver's price line of the strip months (what they were priced off); null when none. */
  landedSource: string | null
  /** Why a month is unpriced (the first gap met, with its fix); null when every month is priced. */
  note: string | null
}

type LandedReference = { usdT: number | null; source: string | null; note: string | null }

/** The price chain of a waterfall is complete: a landed cost, not a legs-only figure (the landed-cost service's own rule). */
function complete(r: LandedCostResult): boolean {
  return r.route === 'domestic' ? !r.missing.includes('domestic') : r.cifUsdT != null
}

/** The landed cost of a month at an origin off today's strip; null with the gaps when the chain is incomplete. */
function landedReference(commodity: ProcCommodityId, origin: string, month: string, asOf: string): LandedReference {
  const r = resolveLandedInput({ commodity, origin, month, asOf })
  const res = r.input ? landedCost(r.input) : null
  if (res && complete(res)) return { usdT: res.ddpMillUsdT, source: r.priceSource, note: null }
  const gaps = [...new Set([...r.missing, ...(res?.missing ?? [])])]
  return { usdT: null, source: null, note: `${origin} ${month}: missing ${gaps.join(', ')}${r.notes.length ? ` — ${r.notes[0]}` : ''}` }
}

/**
 * The months a strip-priced route can price at all: those the root's strip settles (one memoised
 * read per contract month). Null when the route is not priced off a strip — the domestic route,
 * a contract-priced line (malt) or a line without a listed future — so every month is resolved.
 */
function stripPricedMonths(commodity: ProcCommodityId, origin: string, months: readonly string[], asOf: string): Set<string> | null {
  const root = rootOf(commodity)
  if (root == null || origin === 'PH' || PROC_COMMODITIES[commodity].priceBasis === 'contract') return null
  return new Set(strip(root, months, asOf).flatMap((m) => (m.settle == null ? [] : [m.month])))
}

/**
 * The reference landed USD/t of each month: the budget row of the month known at `asOf` (newest
 * fiscal year, highest version), else the landed cost at the line's BUDGET_ORIGINS route off the
 * strip as of `asOf` (spot FX; only a complete price chain counts), else null. A line without a
 * budget origin (ethanol) is unpriced with the reason; a month the strip cannot price is unpriced
 * without a resolver call once the first gap's note is known.
 */
export function referenceUsdTFor(commodity: ProcCommodityId, months: readonly string[], asOf: string): ReferencePrices {
  const out: ReferencePrices = { byMonth: {}, budgetMonths: [], landedMonths: [], unpricedMonths: [], landedSource: null, note: null }
  const origin = BUDGET_ORIGINS[commodity]
  const budgets = budgetsAsOf(commodity, asOf)
  const priced = origin ? stripPricedMonths(commodity, origin, months, asOf) : null
  for (const month of months) {
    const budget = budgets.get(month)
    if (budget) {
      out.byMonth[month] = budget.budgetUsdT
      out.budgetMonths.push(month)
      continue
    }
    const landed: LandedReference = !origin
      ? { usdT: null, source: null, note: `${label(commodity)}: no reference route (no free reference price)` }
      : priced && !priced.has(month) && out.note
        ? { usdT: null, source: null, note: out.note }
        : landedReference(commodity, origin, month, asOf)
    out.byMonth[month] = landed.usdT
    if (landed.usdT != null) {
      out.landedMonths.push(month)
      out.landedSource ??= landed.source
    } else {
      out.unpricedMonths.push(month)
      out.note ??= landed.note
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Ladders
// ---------------------------------------------------------------------------

interface Scope {
  asOf: string
  months: string[]
  horizon: number
  entityId?: BusinessUnitId
  scenario?: string
  policy: ProcPolicyVersion
  fixations: Fixation[]
}

/** Hedges of a line; under an entity scope only those booked to the unit (group-level hedges belong to the group view). */
function bookHedges(line: ProcCommodityId, entityId?: BusinessUnitId): Hedge[] {
  const hedges = listHedges({ commodity: line })
  return entityId ? hedges.filter((h) => h.entityId === entityId) : hedges
}

/** The pure ladder of one line over the scope: the whole book of the line as stored (every status, every stock count), the pure function filters. */
function ladderFor(line: ProcCommodityId, s: Scope, referenceUsdT: Record<string, number | null>): { ladder: CoverageLadder; requirementRows: number } {
  const requirements = resolveRequirements({ commodity: line, entityId: s.entityId, scenario: s.scenario, from: s.months[0], to: s.months[s.months.length - 1] })
  const ladder = coverageLadder({
    asOf: s.asOf,
    commodity: line,
    requirements,
    contracts: listContracts({ commodity: line, entityId: s.entityId }),
    fixations: s.fixations,
    hedges: bookHedges(line, s.entityId),
    inventory: listInventory({ commodity: line, entityId: s.entityId }),
    policy: s.policy.policy,
    policyVersion: s.policy.version,
    referenceUsdT,
    horizonMonths: s.horizon,
  })
  return { ladder, requirementRows: requirements.length }
}

const lineOrder = (c: ProcCommodityId): number => PROC_COMMODITY_IDS.indexOf(c)

/** The whole feed-energy pool when a pool line is in scope (a pool line outside the scope is laddered for the pool alone); null otherwise. */
function poolFor(ladders: CoverageLadder[], s: Scope): PoolCoverage | null {
  const inScope = ladders.filter((l) => PROC_COMMODITIES[l.commodity].feedEnergyPool)
  if (inScope.length === 0) return null
  const missing = PROC_COMMODITY_IDS.filter((c) => PROC_COMMODITIES[c].feedEnergyPool && !inScope.some((l) => l.commodity === c))
  const pool = [...inScope, ...missing.map((c) => ladderFor(c, s, {}).ladder)].sort((a, b) => lineOrder(a.commodity) - lineOrder(b.commodity))
  return poolCoverage(
    pool.map((ladder) => ({ commodity: ladder.commodity, ladder })),
    s.policy.policy.substitution,
    SPECIES_MIX,
  )
}

/**
 * GET /coverage: the ladder of every line in scope from the as-of month through the horizon, the
 * pool view and the policy version. Requirements are resolved actual > plan > modeled over the
 * same months (the as-of month is always the first cell); the book is read whole and the pure
 * ladder decides what counts. Empty state: a line without requirements keeps its ladder (every
 * cell `no_requirement`) and the note says so. Throws on an as-of that is not a real date.
 */
export function coverageFor(q: CoverageQuery = {}): CoverageResponse {
  ensureProcurement()
  const asOf = dateOf(q.asOf ?? today())
  const horizon = clampHorizon(q.horizonMonths)
  const policy = currentPolicy()
  const s: Scope = { asOf, months: monthRange(monthOf(asOf), horizon + 1), horizon, entityId: q.entityId, scenario: q.scenario, policy, fixations: listFixations() }
  const empty: ProcCommodityId[] = []
  const references: [ProcCommodityId, ReferencePrices][] = []
  const ladders = coverageScope(q).map((line) => {
    const ref = referenceUsdTFor(line, s.months, asOf)
    references.push([line, ref])
    const { ladder, requirementRows } = ladderFor(line, s, ref.byMonth)
    if (requirementRows === 0) empty.push(line)
    return ladder
  })
  const notes = [...empty.map((c) => `No requirements for ${label(c)}`), ...references.flatMap(([c, r]) => (r.unpricedMonths.length ? [`${c}: no reference USD/t for ${r.unpricedMonths.length} of ${s.months.length} months (${r.note})`] : []))]
  const provenance: Provenance = {
    source: `proc_contracts · proc_hedges · proc_inventory · proc_requirements · policy v${policy.version}`,
    asOf,
    modeled: ladders.some((l) => l.cells.some((c) => c.sourceUsed === 'modeled')) || references.some(([, r]) => r.landedMonths.length > 0),
    ...(notes.length ? { note: notes.join(' · ') } : {}),
  }
  return { ladders, pool: poolFor(ladders, s), policyVersion: policy.version, provenance }
}

// ---------------------------------------------------------------------------
// Overview summary
// ---------------------------------------------------------------------------

/** The most severe status of a set of cells: capped > below_min > above_max > in_band > no_band > no_requirement (an empty set is `no_requirement`). */
export function worstStatus(statuses: readonly CoverageStatus[]): CoverageStatus {
  return statuses.reduce<CoverageStatus>((worst, s) => (STATUS_RANK[s] < STATUS_RANK[worst] ? s : worst), 'no_requirement')
}

export interface CoverageSummaryRow {
  commodity: ProcCommodityId
  next3mPct: number | null
  next12mPct: number | null
  /** Worst cell status over the first SUMMARY_STATUS_MONTHS cells. */
  status: CoverageStatus
  breaches: number
  daysOfCover: number | null
}

/** The overview strip: per line the next-3 / next-12 price-protected share, the worst status of the next six months, the breach count and the days of cover. */
export function coverageSummaryAll(asOf?: string): CoverageSummaryRow[] {
  return coverageFor({ asOf }).ladders.map((l) => ({
    commodity: l.commodity,
    next3mPct: l.summary.next3mPriceProtectedPct,
    next12mPct: l.summary.next12mPriceProtectedPct,
    status: worstStatus(l.cells.slice(0, SUMMARY_STATUS_MONTHS).map((c) => c.status)),
    breaches: l.summary.breaches,
    daysOfCover: l.summary.daysOfCover,
  }))
}
