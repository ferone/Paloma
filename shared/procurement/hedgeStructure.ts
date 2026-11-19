// How to protect a month's price (options program Stage 4): a futures lock, a cap-at-budget call or a
// zero-cost collar, compared on the same tonnes. PURE: no Node or DOM APIs, every input an argument.
// What a reader must know:
// - Effective cost, USD/t of the futures leg (the basis, freight and FX are common to the three and left
//   out): lock = F whatever happens; call = min(S, K) + call premium; collar = clamp(S, Kp, Kc) + call
//   premium − put premium. S is the futures price when the hedge ends.
// - The outlook is a lognormal for S: the model's fan where the forecast cell promotes a model (centre
//   its P50, log-spread from its 10–90 band), else the futures price itself with the option market's
//   σ√T. Under that second, risk-neutral outlook the three structures cost the same on average BY
//   CONSTRUCTION (a fairly priced option adds nothing on average): they differ in their worst case, in
//   what they leave on the table when prices fall, and in the premium paid now. The choice is therefore
//   about risk and cash, never about a forecast the engine does not have.
// - Expected cost uses the closed forms E[(S − K)+] = Black-76 undiscounted on the outlook (F = centre,
//   σ√T = log-spread, r = 0); P90 is the effective cost at the outlook's 90th percentile (every structure's
//   cost is non-decreasing in S, so the quantile maps through).
// - Scenarios are the price ±1σ of the option market at expiry (F·e^{±σ√T}) and flat (F).
// - The collar has its own cap — the budget's futures leg or the forward × (1 + policy collarCapPct),
//   whichever is higher: capped at a forward-level budget its zero-cost put would land on the same
//   strike and the collar would be a lock — and the zero-cost put below it (black76.ts
//   zeroCostPutStrike). The put is SOLD, so it carries margin and a floor (falls below the put strike
//   are not passed on).
import { black76Call } from './black76'

export type StructureKind = 'lock' | 'call' | 'collar'
/** Months nearer than this are bought physical at a fixed price (the lead rule): no structure is compared. */
export const MIN_STRUCTURE_LEAD = 3
export const STRUCTURE_LABEL: Record<StructureKind, string> = { lock: 'Lock (fix futures)', call: 'Call (cap)', collar: 'Zero-cost collar' }

/** z of the 90th percentile of a standard normal. */
const Z90 = 1.2815515655446004

export interface StructurePricing {
  /** F: the covering contract's futures price, USD/t. */
  forwardUsdT: number
  /** The cap: the budget's futures leg, USD/t. */
  callStrikeUsdT: number
  callPremiumUsdT: number
  /** The zero-cost collar: its own cap (at or above the budget leg, never at the forward), the put's floor and both premiums; null when no collar exists. */
  collarCallStrikeUsdT: number | null
  collarCallPremiumUsdT: number | null
  putStrikeUsdT: number | null
  putPremiumUsdT: number | null
  /** The option market's annualised σ and the years to the option's expiry (the scenarios' ±1σ). */
  sigma: number
  T: number
}

export interface Outlook {
  /** The distribution's mean of S, USD/t. */
  centerUsdT: number
  /** Log-spread of S at the hedge's end (σ√T). */
  sigmaLog: number
  /** 'model' = the forecast cell's promoted fan; 'futures' = risk-neutral on the futures price. */
  source: 'model' | 'futures'
}

export interface StructureMetrics {
  kind: StructureKind
  /** The band and the line allow it, and it exists (a collar needs a put strike). */
  available: boolean
  /** Why it is not available; null when it is. */
  unavailable: string | null
  /** Premium paid now per tonne (net for a collar; negative = a credit). */
  premiumUsdT: number
  /** The most the futures leg can cost, USD/t (lock: F; call: K + premium; collar: Kc + net premium). */
  worstUsdT: number
  /** The least it can cost; null when a fall is passed on all the way (a call). */
  bestUsdT: number | null
  /** Mean effective cost under the outlook. */
  expectedUsdT: number
  /** Effective cost at the outlook's 90th percentile. */
  p90UsdT: number
  /** Effective cost if prices fall 1σ, stay flat, rise 1σ by expiry. */
  scenarios: { downUsdT: number; flatUsdT: number; upUsdT: number }
  /** A sold leg: margin is called on it. The lock is fixed through the basis contract with the supplier (physical ladder), not an exchange position: not margined. */
  margined: boolean
}

/** E[(S − K)+] under a lognormal with mean m and log-spread s (Black-76 undiscounted). */
const callOn = (m: number, K: number, s: number): number => black76Call(m, K, s, 1, 0)

function effective(kind: StructureKind, S: number, p: StructurePricing): number {
  if (kind === 'lock') return p.forwardUsdT
  if (kind === 'call') return Math.min(S, p.callStrikeUsdT) + p.callPremiumUsdT
  const floor = p.putStrikeUsdT ?? 0
  return Math.min(Math.max(S, floor), p.collarCallStrikeUsdT ?? p.callStrikeUsdT) + (p.collarCallPremiumUsdT ?? 0) - (p.putPremiumUsdT ?? 0)
}

/** The three candidates priced on the same footing (header); `allowed` is the band's and the line's say. PURE. */
export function evaluateStructures(p: StructurePricing, outlook: Outlook, allowed: Record<StructureKind, boolean>): StructureMetrics[] {
  const { centerUsdT: m, sigmaLog: s } = outlook
  const q90 = m * Math.exp(-0.5 * s * s + Z90 * s)
  const sT = p.sigma * Math.sqrt(Math.max(p.T, 0))
  const [down, flat, up] = [p.forwardUsdT * Math.exp(-sT), p.forwardUsdT, p.forwardUsdT * Math.exp(sT)]
  const scen = (k: StructureKind) => ({ downUsdT: effective(k, down, p), flatUsdT: effective(k, flat, p), upUsdT: effective(k, up, p) })
  const K = p.callStrikeUsdT
  const collarExists = p.putStrikeUsdT != null && p.putPremiumUsdT != null && p.collarCallStrikeUsdT != null && p.collarCallPremiumUsdT != null
  const metric = (kind: StructureKind, expected: number, premium: number, worst: number, best: number | null, margined: boolean, missing: string | null): StructureMetrics => {
    const why = missing ?? (allowed[kind] ? null : `the band does not allow a ${STRUCTURE_LABEL[kind].toLowerCase()}`)
    return { kind, available: why == null, unavailable: why, premiumUsdT: premium, worstUsdT: worst, bestUsdT: best, expectedUsdT: expected, p90UsdT: effective(kind, q90, p), scenarios: scen(kind), margined }
  }
  const lock = metric('lock', p.forwardUsdT, 0, p.forwardUsdT, p.forwardUsdT, false, null)
  const call = metric('call', m - callOn(m, K, s) + p.callPremiumUsdT, p.callPremiumUsdT, K + p.callPremiumUsdT, null, false, null)
  const net = (p.collarCallPremiumUsdT ?? 0) - (p.putPremiumUsdT ?? 0)
  const Kp = p.putStrikeUsdT ?? 0
  const Kc = p.collarCallStrikeUsdT ?? K
  const collar = collarExists
    ? metric('collar', Kp + callOn(m, Kp, s) - callOn(m, Kc, s) + net, net, Kc + net, Kp + net, true, null)
    : metric('collar', Number.NaN, Number.NaN, Number.NaN, null, true, 'no zero-cost collar: no put strike pays for the cap')
  return [lock, call, collar]
}

export interface StructureChoiceContext {
  /** The action rule's branch: 'buy', 'layer' or 'wait_topup' (a top-up to the minimum while waiting). */
  rule: string
  /** The value percentile of today's price (0–100, higher = dearer than its history); null when unknown. */
  valuePct: number | null
  /** The policy's restrict percentile (valuePctRestrict, 80 by default): at or above it, "prefer calls / collars". */
  restrictPct: number
  /** The most a cap may cost, % of the forward (policy options.maxPremiumPct). */
  maxPremiumPct: number
  forwardUsdT: number
  /** The budget's futures leg (= the call strike), USD/t. */
  budgetUsdT: number
  outlook: Outlook
}

export interface StructureChoice {
  pick: StructureKind
  /** One sentence the card shows: why this structure and not the others. */
  why: string
}

/**
 * Today's rule (Stage 9, kept as the reference): a call only for a wait's top-up to the minimum when the
 * price sits at or above the restrict percentile, else a lock. PURE.
 */
export function stage9Choice(candidates: readonly StructureMetrics[], ctx: StructureChoiceContext): StructureChoice {
  const call = candidates.find((c) => c.kind === 'call')
  const dear = ctx.valuePct != null && ctx.valuePct >= ctx.restrictPct
  if (ctx.rule === 'wait_topup' && dear && call?.available) return { pick: 'call', why: `price at the ${Math.round(ctx.valuePct!)}th percentile (restrict ≥ ${ctx.restrictPct}): top up the minimum with a cap, not a lock` }
  return { pick: 'lock', why: 'lock the price (the Stage 9 rule: options only for a top-up at a restrictive value)' }
}

/**
 * The structure for a month's price protection: lock, call or collar. Receives the three candidates
 * (each with `available`, its premium, worst / best case, expected and P90 cost under the outlook, and
 * the up / flat / down scenarios) and the context (the action rule's branch, how dear today's price is
 * against its history, the premium budget, the budget strike and where the outlook came from).
 * Must return an AVAILABLE candidate's kind ('lock' is always available) and one sentence saying why.
 * PURE.
 */
export function chooseHedgeStructure(candidates: readonly StructureMetrics[], ctx: StructureChoiceContext): StructureChoice {
  // Value-driven (user decision 2026-11-19): below the restrict percentile the price is not dear, so lock it
  // (the most predictable cost); at or above it keep the downside — a call when its premium fits the
  // policy's limit, else the zero-cost collar, else a lock. The rule's branch does not matter here.
  if (ctx.valuePct == null) return { pick: 'lock', why: 'no value percentile for today’s price: lock it, the most predictable cost' }
  const pct = Math.round(ctx.valuePct)
  if (ctx.valuePct < ctx.restrictPct) return { pick: 'lock', why: `price at the ${pct}th percentile, under the restrict ${ctx.restrictPct}th: lock it, the most predictable cost` }
  const dear = `price at the ${pct}th percentile (restrict ≥ ${ctx.restrictPct})`
  const call = candidates.find((c) => c.kind === 'call')
  const collar = candidates.find((c) => c.kind === 'collar')
  const premiumPct = call && ctx.forwardUsdT > 0 ? (call.premiumUsdT / ctx.forwardUsdT) * 100 : Number.POSITIVE_INFINITY
  if (call?.available && premiumPct <= ctx.maxPremiumPct) return { pick: 'call', why: `${dear}: cap it with a call and keep a fall; its premium is ${premiumPct.toFixed(1)} % of the forward (limit ${ctx.maxPremiumPct} %)` }
  const callNo = call?.available ? `a call would cost ${premiumPct.toFixed(1)} % of the forward (limit ${ctx.maxPremiumPct} %)` : (call?.unavailable ?? 'no call')
  if (collar?.available) return { pick: 'collar', why: `${dear}: ${callNo}, so a zero-cost collar caps the rise and keeps a fall down to its floor (the sold put is margined)` }
  return { pick: 'lock', why: `${dear}, but ${callNo} and ${collar?.unavailable ?? 'no collar'}: lock` }
}
