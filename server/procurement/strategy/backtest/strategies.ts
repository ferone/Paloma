// The strategies of the decision backtest (Stage 9, S9-3 part 2; ladder_options added by the options program, Stage 7; data/scratch/stage9/facts.md §4 and
// 5a) and the delivery-month accounting the engine (engine.ts) reads. Decisions a reader must know:
// - The grid. Per decision month t — consecutive complete months, each decided at its last calendar day
//   (the path's origin) — and h = 1..12: the landed cost PHP/t of delivery month t + h (backtest/paths.ts:
//   the strip close on or before the origin, the FOB basis, freight and spot public then, today's frozen
//   legs) and the transaction cost PHP/t of a tonne bought at t (the engine's costs). A cell without a
//   price is null, never filled. A tonne's all-in unit cost is the two added.
// - Delivery months. D enters only when its 12 cells (t = D − 12 … D − 1, h = D − t) are all priced and its
//   demand is known; the schedule keeps the LONGEST run of consecutive such months (ties: the latest), so
//   the monthly saving vector is contiguous (bootstrap blocks, circular shifts) and its span is the
//   backtest period. Every strategy buys D only in those 12 cells and buys exactly its demand: what a
//   strategy has left open after its decision at t = D − 1 is bought there, at the h = 1 cell — the path
//   holds no delivery-month (h = 0) price, so the last strip point stands in for spot (modeled). Hence the
//   turnover is 1 for every strategy, ratable equals the landed cost on a flat path, and perfect foresight
//   (the cheapest all-in cell of the 12) is never beaten, per delivery month and over the period.
// - The strategies (facts §4): ratable — 1/12 of D in each of its 12 decision months; budget_lock — all of D
//   in the December before its calendar year (h = D's calendar month); ladder_time — at each decision, top D
//   up to the REACHABLE target of its bucket (coverageGapAt on the synthetic cell below: the band target
//   capped by the P10 rule), a size below the materiality floor (policy.ts MIN_TONNES) left unbought —
//   exactly what recommend() decides when every signal is gated; ladder_model — the SAME recommend() core
//   decides at every (t, D) on the point-in-time signals (the engine passes it in as a DecideFn);
//   perfect_foresight — all of D at its cheapest all-in cell (ties: the earliest decision).
// - The synthetic ladder cell of (t, D): as-of month t, lead h, bucket bucketFor(h), the versioned policy's
//   band (bandFor: feed wheat's overrides included), P50 = the demand path's, P10 = P50 × (1 − the hub's
//   horizon band at h) (requirementBand: 5 % at h1 to 20 % at h12 — the decision's own horizon, never the
//   one today's profile was banded at) and the corridor the live ladder enforces (effectiveCorridor). Its
//   price-protected tonnes are what the strategy has bought of D so far: no stock, no subjects awaiting
//   approval, no other book.
// PURE: no database, no clock.
import { HORIZONS } from '../../../../shared/procurement/forecast.js'
import { DEFAULT_HORIZON_BAND, MONTH_RE, addMonths, bandFor, bucketFor, monthsAhead, requirementBand, type CoverageCell, type HorizonBand, type ProcCommodityId, type ProcPolicy } from '../../../../shared/procurement.js'
import { cellStatus, effectiveCorridor } from '../../../../shared/procurement/coverage.js'
import type { StrategyId } from '../../../../shared/procurement/strategy.js'
import { coverageGapAt, type CoverageGap } from '../coverage.js'
import { MIN_TONNES, tonnesEps } from '../policy.js'

/** Decisions per delivery month: t = D − 12 … D − 1 (h = 12 … 1). */
export const DECISIONS_PER_DELIVERY = HORIZONS

/** The priced grid of a line (header). */
export interface PriceGrid {
  /** Decision months 'YYYY-MM', consecutive and ascending. */
  months: readonly string[]
  /** futuresUsdT[i][h − 1]: the covering contract's close at the end of months[i] for delivery months[i] + h, USD/t (ladder_options). */
  futuresUsdT?: readonly (readonly (number | null)[])[]
  /** USD/PHP spot at the end of months[i] (ladder_options' premiums and payoffs). */
  usdPhp?: readonly (number | null)[]
  /** landed[i][h − 1]: the landed cost PHP/t at the end of months[i] of delivery month months[i] + h; null when unpriced. */
  landed: readonly (readonly (number | null)[])[]
  /** The transaction cost PHP/t of a tonne bought at the end of months[i]; null when it cannot be priced (no USD/PHP spot). */
  costPhpT: readonly (number | null)[]
}

/** One delivery month of the schedule: its demand and its 12 all-in cells. */
export interface DeliveryMonth {
  month: string
  /** The demand path's P50, tonnes (> 0). */
  demandT: number
  /** Grid index of the decision month D − h, at index h − 1. */
  at: readonly number[]
  /** All-in PHP/t (landed + cost) of a tonne of D bought at D − h, at index h − 1. */
  unit: readonly number[]
}

export interface DeliverySchedule {
  /** The longest run of consecutive complete delivery months (header), ascending. */
  deliveries: DeliveryMonth[]
  /** Delivery months the grid spans that are left out, each with its reason, ascending. */
  dropped: { month: string; reason: string }[]
  /** Delivery months the grid spans (its first month + 12 through its last month + 1). */
  candidates: number
}

/** Throws unless the grid is well formed (consecutive months, 12 cells and a cost per month): a caller bug is never a data state. */
function checkGrid(grid: PriceGrid): void {
  const n = grid.months.length
  if (grid.landed.length !== n || grid.costPhpT.length !== n) throw new Error(`PriceGrid: ${n} months but ${grid.landed.length} landed rows and ${grid.costPhpT.length} costs`)
  grid.months.forEach((m, i) => {
    if (!MONTH_RE.test(m)) throw new Error(`PriceGrid: month must be YYYY-MM (got ${m})`)
    if (i > 0 && m !== addMonths(grid.months[i - 1], 1)) throw new Error(`PriceGrid: months must be consecutive (${grid.months[i - 1]} then ${m})`)
    if (grid.landed[i].length < DECISIONS_PER_DELIVERY) throw new Error(`PriceGrid: ${m} holds ${grid.landed[i].length} cells, ${DECISIONS_PER_DELIVERY} expected`)
  })
}

const usable = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x)

/**
 * The delivery months a grid can backtest (header): every D whose 12 cells are priced and whose demand is
 * known, the longest consecutive run of them kept (ties: the latest); the others are listed with their
 * reason. PURE.
 */
export function deliverySchedule(grid: PriceGrid, demand: (month: string) => number | null): DeliverySchedule {
  checkGrid(grid)
  const n = grid.months.length
  if (n === 0) return { deliveries: [], dropped: [], candidates: 0 }
  const first = addMonths(grid.months[0], DECISIONS_PER_DELIVERY)
  const last = addMonths(grid.months[n - 1], 1)
  const all: ({ ok: true; d: DeliveryMonth } | { ok: false; month: string; reason: string })[] = []
  for (let month = first; month <= last; month = addMonths(month, 1)) {
    const dT = demand(month)
    if (!usable(dT) || !(dT > 0)) {
      all.push({ ok: false, month, reason: `no demand for ${month} in the demand path` })
      continue
    }
    const at: number[] = []
    const unit: number[] = []
    let gap: string | null = null
    for (let h = 1; h <= DECISIONS_PER_DELIVERY && gap == null; h++) {
      const i = monthsAhead(grid.months[0], month) - h
      const t = grid.months[i]
      const landed = grid.landed[i][h - 1]
      const cost = grid.costPhpT[i]
      if (!usable(landed)) gap = `no landed cost of ${month} at the end of ${t} (h${h})`
      else if (!usable(cost)) gap = `no transaction cost at the end of ${t} (no USD/PHP spot)`
      else {
        at.push(i)
        unit.push(landed + cost)
      }
    }
    all.push(gap == null ? { ok: true, d: { month, demandT: dT, at, unit } } : { ok: false, month, reason: gap })
  }
  // The longest run of consecutive complete months; a later run wins a tie.
  let best = { from: 0, len: 0 }
  let start = -1
  all.forEach((x, k) => {
    if (x.ok) {
      if (start < 0) start = k
      const len = k - start + 1
      if (len >= best.len) best = { from: start, len }
    } else start = -1
  })
  const deliveries: DeliveryMonth[] = []
  const dropped: DeliverySchedule['dropped'] = []
  const runFrom = best.len > 0 ? (all[best.from] as { d: DeliveryMonth }).d.month : null
  const runTo = best.len > 0 ? (all[best.from + best.len - 1] as { d: DeliveryMonth }).d.month : null
  all.forEach((x, k) => {
    const inRun = best.len > 0 && k >= best.from && k < best.from + best.len
    if (x.ok && inRun) deliveries.push(x.d)
    else if (x.ok) dropped.push({ month: x.d.month, reason: `outside the longest run of consecutive complete delivery months (${runFrom} → ${runTo})` })
    else dropped.push({ month: x.month, reason: x.reason })
  })
  return { deliveries, dropped, candidates: all.length }
}

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/** What one strategy did over the schedule. */
export interface StrategyOutcome {
  strategy: StrategyId
  /** Per delivery month (schedule order): tonnes bought at D − h, at index h − 1; they sum to the demand. */
  bought: number[][]
  /** Per delivery month: the all-in cost PHP/t of its demand. */
  achieved: number[]
  /** Per delivery month: the mean share of its demand price-protected after each of its 12 decisions (0..1). */
  coverage: number[]
}

/**
 * The outcome of a purchase plan: achieved cost and mean cover per delivery month. The tonnes of a month sum
 * to its demand, so its cost is accounted from its first cell: u12 + Σ tonnes × (u_h − u12) ÷ demand —
 * algebraically Σ tonnes × u_h ÷ demand, and exact on a flat path (no 12 × (demand ÷ 12) rounding). PURE.
 */
export function outcomeOf(strategy: StrategyId, deliveries: readonly DeliveryMonth[], bought: number[][]): StrategyOutcome {
  if (bought.length !== deliveries.length) throw new Error(`outcomeOf(${strategy}): ${bought.length} plans for ${deliveries.length} delivery months`)
  const achieved: number[] = []
  const coverage: number[] = []
  deliveries.forEach((d, j) => {
    const row = bought[j]
    const ref = d.unit[DECISIONS_PER_DELIVERY - 1]
    let excess = 0
    let cover = 0
    let held = 0
    for (let h = DECISIONS_PER_DELIVERY; h >= 1; h--) {
      const t = row[h - 1]
      if (!Number.isFinite(t) || t < 0) throw new Error(`outcomeOf(${strategy}): ${t} t of ${d.month} at h${h}`)
      excess += t * (d.unit[h - 1] - ref)
      held += t
      cover += held / d.demandT
    }
    achieved.push(ref + excess / d.demandT)
    coverage.push(cover / DECISIONS_PER_DELIVERY)
  })
  return { strategy, bought, achieved, coverage }
}

const plan = (h: number, tonnes: number): number[] => {
  const row = new Array<number>(DECISIONS_PER_DELIVERY).fill(0)
  row[h - 1] = tonnes
  return row
}

/** Ratable: 1/12 of each delivery month in each of its 12 decision months. PURE. */
export function ratable(deliveries: readonly DeliveryMonth[]): StrategyOutcome {
  return outcomeOf(
    'ratable',
    deliveries,
    deliveries.map((d) => new Array<number>(DECISIONS_PER_DELIVERY).fill(d.demandT / DECISIONS_PER_DELIVERY)),
  )
}

/** Budget lock: all of D in the December before its calendar year (h = D's calendar month). PURE. */
export function budgetLock(deliveries: readonly DeliveryMonth[]): StrategyOutcome {
  return outcomeOf(
    'budget_lock',
    deliveries,
    deliveries.map((d) => plan(Number(d.month.slice(5, 7)), d.demandT)),
  )
}

/** Perfect foresight: all of D at its cheapest all-in cell (ties: the earliest decision). PURE. */
export function perfectForesight(deliveries: readonly DeliveryMonth[]): StrategyOutcome {
  return outcomeOf(
    'perfect_foresight',
    deliveries,
    deliveries.map((d) => {
      let best = DECISIONS_PER_DELIVERY
      for (let h = DECISIONS_PER_DELIVERY - 1; h >= 1; h--) if (d.unit[h - 1] < d.unit[best - 1]) best = h
      return plan(best, d.demandT)
    }),
  )
}

/** A ladder's decision at D − h: the tonnes of D to buy given what it already holds (clamped to [0, open] by the caller). */
export type DecideFn = (d: DeliveryMonth, h: number, protectedT: number) => number

/**
 * A ladder strategy (header): at h = 12 … 2 the decide function sizes the purchase of D (never below 0,
 * never above what is still open); at h = 1 the strategy completes D (its decision there and the residual
 * fall on the same cell, so the decision is not asked). PURE when `decide` is.
 */
export function ladder(strategy: 'ladder_time' | 'ladder_model', deliveries: readonly DeliveryMonth[], decide: DecideFn): StrategyOutcome {
  const bought = deliveries.map((d) => {
    const row = new Array<number>(DECISIONS_PER_DELIVERY).fill(0)
    let held = 0
    for (let h = DECISIONS_PER_DELIVERY; h >= 1; h--) {
      const open = Math.max(0, d.demandT - held)
      let t: number
      if (h === 1) t = open
      else {
        const want = decide(d, h, held)
        if (!Number.isFinite(want)) throw new Error(`ladder(${strategy}): the decision for ${d.month} at h${h} is ${want} t`)
        t = Math.min(Math.max(0, want), open)
      }
      row[h - 1] = t
      held += t
    }
    return row
  })
  return outcomeOf(strategy, deliveries, bought)
}

// ---------------------------------------------------------------------------
// ladder_options (options program Stage 7)
// ---------------------------------------------------------------------------

/** What ladder_options decides for one tranche: the structure, and when an option, its economics in USD/t of the futures leg. */
export type OptionTranche =
  | { kind: 'lock' }
  | { kind: 'call'; strikeUsdT: number; premiumUsdT: number; forwardUsdT?: number }
  | { kind: 'collar'; capUsdT: number; floorUsdT: number; netPremiumUsdT: number; forwardUsdT?: number }

/**
 * The control of ladder_options (the advisor's like-for-like test): the same tranches, but each one optioned is instead
 * a futures position at the decision's forward (a collar with cap = floor = F, no premium) on physical bought at the same
 * last cell. Against ladder_model it measures the drift of deferring the physical (basis, freight and FX left open to
 * the last cell); against ladder_options it measures the options themselves. PURE.
 */
export function futuresControl(pick: PickFn): PickFn {
  return (d, h) => {
    const p = pick(d, h)
    if (p.kind === 'lock' || p.forwardUsdT == null) return p
    return { kind: 'collar', capUsdT: p.forwardUsdT, floorUsdT: p.forwardUsdT, netPremiumUsdT: 0 }
  }
}

/** The structure of the tranche ladder_model bought of D at D − h (the live rule on point-in-time inputs); 'lock' keeps the model's purchase. */
export type PickFn = (d: DeliveryMonth, h: number) => OptionTranche

/**
 * ladder_options (header of engine.ts): ladder_model's tonnes, decision by decision, but a tranche the live rule would
 * protect with an option is bought physical at D's h = 1 cell instead (all-in u1), with the option's premium paid at the
 * decision month's spot and its payoff at the h = 1 close of D's covering contract received at that month's spot: a call
 * pays max(S − K, 0); a collar max(S − Kc, 0) − max(Kp − S, 0). One tonne of option per tonne decided (the seam books the
 * card's tonnes ÷ delta: stated). The bought and coverage rows are the model's (a call or a collar prices the tranche as
 * the ladder counts it, at its decision). PURE.
 */
export function ladderOptions(model: StrategyOutcome, deliveries: readonly DeliveryMonth[], grid: PriceGrid, pick: PickFn): StrategyOutcome & { calls: number; collars: number; optionedMonths: number } {
  if (grid.futuresUsdT == null || grid.usdPhp == null) throw new Error('ladderOptions: the grid carries no futures closes or spot')
  let calls = 0
  let collars = 0
  let optionedMonths = 0
  const achieved = deliveries.map((d, j) => {
    const row = model.bought[j]
    const i1 = d.at[0]
    const S = grid.futuresUsdT![i1]?.[0] ?? null
    const fx1 = grid.usdPhp![i1] ?? null
    // Accounted from the first cell as outcomeOf does (u12 + Σ tonnes × (u − u12) ÷ demand), so an all-lock run IS ladder_model, to the bit.
    const ref = d.unit[DECISIONS_PER_DELIVERY - 1]
    let excess = 0
    let optioned = false
    for (let h = DECISIONS_PER_DELIVERY; h >= 1; h--) {
      const t = row[h - 1]
      if (!(t > 0)) continue
      const p = S == null || fx1 == null ? ({ kind: 'lock' } as const) : pick(d, h)
      const fxi = grid.usdPhp![d.at[h - 1]] ?? null
      if (p.kind === 'lock' || fxi == null) {
        excess += t * (d.unit[h - 1] - ref)
        continue
      }
      optioned = true
      const payoff = p.kind === 'call' ? Math.max(S! - p.strikeUsdT, 0) : Math.max(S! - p.capUsdT, 0) - Math.max(p.floorUsdT - S!, 0)
      const premium = p.kind === 'call' ? p.premiumUsdT : p.netPremiumUsdT
      if (p.kind === 'call') calls++
      else collars++
      excess += t * (d.unit[0] - payoff * fx1! + premium * fxi - ref)
    }
    if (optioned) optionedMonths++
    return ref + excess / d.demandT
  })
  return { strategy: 'ladder_options', bought: model.bought, achieved, coverage: model.coverage, calls, collars, optionedMonths }
}

// ---------------------------------------------------------------------------
// The synthetic ladder cell and ladder_time
// ---------------------------------------------------------------------------

/**
 * The coverage-ladder cell of delivery month `month` seen h months ahead with `protectedT` tonnes bought
 * (header): the band of the versioned policy, P10 from the hub's horizon band at h, the enforced corridor
 * and the ladder's status. PURE.
 */
export function ladderCell(policy: ProcPolicy, commodity: ProcCommodityId, month: string, h: number, p50: number, protectedT: number, horizonBand: HorizonBand = DEFAULT_HORIZON_BAND): CoverageCell {
  const bucket = bucketFor(h)
  const band = bucket ? bandFor(policy, commodity, bucket) : null
  const { p10, p90 } = requirementBand(p50, h, horizonBand)
  const pct = (x: number): number | null => (p50 > 0 ? (100 * x) / p50 : null)
  const p10CapPct = pct(p10)
  const { effectiveMinPct, effectiveMaxPct } = effectiveCorridor(band, p10CapPct)
  const protectedPct = pct(protectedT)
  return {
    month,
    monthsAhead: h,
    bucket,
    r10: p10,
    r50: p50,
    r90: p90,
    sourceUsed: 'modeled',
    inventoryT: 0,
    volumeSecuredT: protectedT,
    priceProtectedT: protectedT,
    basisFixedT: 0,
    derivativeT: 0,
    fxHedgedUsd: 0,
    openUsdExposure: null,
    pct: { inventory: pct(0), volumeSecured: protectedPct, priceProtected: protectedPct, basisFixed: pct(0), fxCovered: null, derivative: pct(0) },
    band: band ? { minPct: band.minPct, targetPct: band.targetPct, maxPct: band.maxPct, approver: band.approver } : null,
    p10CapPct,
    effectiveMinPct,
    effectiveMaxPct,
    status: cellStatus({ r50: p50, band, p10CapPct, priceProtectedPct: protectedPct }),
    breaches: [],
    contractIds: [],
    hedgeIds: [],
    inventoryIds: [],
  }
}

/** The cell of (D − h, D) and its coverage gap for the tonnes a strategy holds of D. PURE. */
export function ladderGap(policy: ProcPolicy, commodity: ProcCommodityId, d: Pick<DeliveryMonth, 'month' | 'demandT'>, h: number, protectedT: number): { cell: CoverageCell; gap: CoverageGap } {
  const cell = ladderCell(policy, commodity, d.month, h, d.demandT, protectedT)
  return { cell, gap: coverageGapAt(cell, protectedT) }
}

/**
 * ladder_time's size (header): the tonnes to the reachable target when the gap is open and the size reaches
 * the materiality floor (max(MIN_TONNES, tonnesEps(P50))), else 0 — recommend()'s own layer rule with
 * every signal gated. PURE.
 */
export function ladderTimeTonnes(gap: CoverageGap): number {
  if (gap.gapToTarget == null || gap.gapToMax == null || gap.gapToTargetT == null) return 0
  if (!(gap.gapToMax > 0) || !(gap.gapToTarget > 0)) return 0
  return gap.gapToTargetT >= Math.max(MIN_TONNES, tonnesEps(gap.r50)) ? gap.gapToTargetT : 0
}

/** ladder_time's decide function for a line under a policy. PURE. */
export function ladderTimeDecide(policy: ProcPolicy, commodity: ProcCommodityId): DecideFn {
  return (d, h, protectedT) => ladderTimeTonnes(ladderGap(policy, commodity, d, h, protectedT).gap)
}
