// Option overlay of a strategy recommendation (Stage 9, facts §2 decision 4): what a call struck at
// the futures price the budget assumed costs on the delivery month's covering contract, the
// zero-cost collar beside it and the call's Black-76 delta. Nothing here sizes off the forecast fan.
// Decisions a reader must know:
// - Strike K = the budget row's stored contract-price leg (components.steps 'contract_price', USD/t
//   FOB) less the FOB basis that leg included. budgetsFromStrip (landedCost.ts) prices a line at its
//   BUDGET_ORIGINS route as the settle in USD/t + the policy's defaultBasis[line][origin]
//   (fobFromFutures), reading the policy current when it runs, so the basis is read from the policy
//   version in force at the row's set_at — compared as INSTANTS: the store stamps a policy version in
//   whole seconds ('…17:03:17Z') and budgetsFromStrip a row in milliseconds ('…17:03:17.989Z'), which
//   a string comparison would order the wrong way. One limit no tie rule can close: a policy version
//   appended in the same wall-clock second AFTER a budget build is stamped at the start of that
//   second, so it reads as in force at the build and the strike subtracts the newer basis (only a
//   scripted flow does both within one second; refusing a same-second tie would refuse the demo's own
//   strikes — its policy v1 '…17:03:17Z' and its corn budget '…17:03:17.989Z' share a second). Only
//   a budget row that stored its policy version and basis would end the inference. A contract price
//   is never back-solved from the landed budget total (budgetUsdT is the DDP-mill figure, never a
//   strike). No budget known at the as-of (repo budgetFor: set on or before it), no landed
//   components, a domestic or non-FOB leg, a row set before every policy version, no default basis
//   at the budget origin, or a leg not above that basis → no overlay, said: 'no budget futures leg
//   for <line> <month>: <why>'. A row written by hand (PUT /budgets) carries whatever components it
//   was given: the basis read is still the policy's, the one budgetsFromStrip would have included.
// - Forward F = the covering contract's latest settle on or before the as-of (prices.ts settleFor of
//   coveringMonth: contract_bars, then the dated snapshot labelled 'snapshot:<source>'), in USD/t.
//   The covering month is the landed resolver's (the first active month on or after the delivery
//   month) and, as a rule, the budget's. But when that contract had no settle as budgetsFromStrip
//   ran, prices.ts deliverySettle priced the month off the nearest LATER listed month: the strike is
//   then that contract's level while the call is written on the covering contract. The budget's
//   'create' audit row records what each month was priced off (after.priced); when that line names
//   another contract, the overlay says so in a note (budgetPricedLine) and is still priced. A later
//   hand write of the month (PUT /budgets, audited 'update' under the same version) supersedes the
//   line, and a row set by hand has none: nothing is said then. No settle of the covering contract →
//   no overlay (no later contract stands in for the forward).
// - σ: the realised volatility of that contract over policy.options.realizedVolWindowDays sessions —
//   the realisedVolCovariate rule of forecast/covariates.ts re-applied to ONE symbol at the as-of
//   (that covariate is anchored on the nearby at month-ends): the sample standard deviation of the
//   last N daily log returns of N + 1 closes on or before the as-of × √252; a window whose closes
//   never move is stale data, not an estimate. Else the line's factor vol from estimateFactors (risk.ts)
//   when that factor was ESTIMATED from stored history (estimateFactors hands back the default for a
//   factor without enough history: that is the third rung, named as such); else DEFAULT_VOLS_ANNUAL.
//   × policy.options.volMultiplier on every rung. The rung used and why each earlier rung was
//   skipped are named. The book's marks read the same chain (server/procurement/optionPricer.ts).
// - r = the last ^IRX close (13-week T-bill, percent; prices.ts dailyLatest reads positive closes
//   only) on or before the as-of ÷ 100, else OPTION_RATE (0.04, defined here), named.
// - T = (the standard option's last trading day − the as-of) ÷ 365: the option on the covering
//   contract (shared/procurement/optionExpiry.ts, the CBOT and ICE rules), which expires weeks
//   before the future itself. T ≤ 0 → no overlay.
// - capAtBudget (shared/procurement/black76.ts) prices the call and the zero-cost collar in USD/t;
//   the strike, the forward and the premium are also given in the root's quote unit (the hedge is
//   booked in it). The delta e^{−rT}·N(d1) is black76.ts's black76CallDelta, on the same normCdf.
// - exposure.ts marks a booked option through optionPricer.ts with the same σ chain, r and option
//   expiry, so a call priced here marks at its premium on day one (no model gap).
// Every figure is modeled (a realised-vol proxy: no listed implied vols are loaded). PURE cores take
// rows (realisedVol, sigmaChain, rateFromIrx, policyVersionAt, strikeFromBudget, budgetPricedLine,
// overlayRefusal, optionOverlay, black76CallDelta); optionOverlayFor is the thin reader.
import {
  HEDGE_ROOT_SPECS,
  MONTH_RE,
  OPTIONS_DEFAULTS,
  optionsPolicy,
  PROC_COMMODITIES,
  isCalendarDate,
  type BudgetRow,
  type HedgeRoot,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcPolicyVersion,
} from '../../../shared/procurement.js'
import { black76Call, black76CallDelta, black76Delta, black76Put, capAtBudget, zeroCostPutStrike, type CapAtBudgetResult } from '../../../shared/procurement/black76.js'
import { optionExpiry } from '../../../shared/procurement/optionExpiry.js'
import { TBILL_13W, UNIVERSE } from '../../../shared/universe.js'
import { readRootContractBars } from '../forecast/targets.js'
import { dateOf } from '../fx.js'
import { BUDGET_ORIGINS } from '../landedCost.js'
import { contractSymbol, coveringMonth, dailyLatest, rootOf, settleFor } from '../prices.js'
import { budgetFor, currentPolicy, listAudit, listPolicyVersions, policyVersion } from '../repo.js'
import { DEFAULT_VOLS_ANNUAL, estimateFactors, factorOfLine, type FactorEstimate } from '../risk.js'

/** Continuously compounded rate of an option price when no ^IRX close is stored (assumption; exposure.ts re-exports it). */
export const OPTION_RATE = 0.04

/** Trading sessions a year: the annualisation of the realised vol (forecast/covariates.ts rv60, server/ml/features.ts). */
const SESSIONS_PER_YEAR = 252
/** Days a year in T (blueprint D: T = (last trade − as-of) ÷ 365). */
const DAYS_PER_YEAR = 365
const DAY_MS = 86_400_000
/** What every overlay is, said on each priced result. */
export const OVERLAY_MODELED_NOTE = 'Modeled: a realised-vol proxy, no listed implied vols are loaded'

const fmt = (x: number, dp = 4): string => String(+x.toFixed(dp))

// ---------------------------------------------------------------------------
// Black-76 delta
// ---------------------------------------------------------------------------

/** The call delta lives in shared/procurement/black76.ts (the book's marks use it too); re-exported for the strategy's callers. */
export { black76CallDelta }

/** Years from the as-of to a last trading day: (last trade − as-of) ÷ 365, negative once it has passed. PURE. */
export function yearsToExpiry(asOf: string, lastTrade: string): number {
  if (!isCalendarDate(asOf) || !isCalendarDate(lastTrade)) throw new Error(`yearsToExpiry: dates must be YYYY-MM-DD (got ${asOf}, ${lastTrade})`)
  return (Date.parse(`${lastTrade}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / DAY_MS / DAYS_PER_YEAR
}

// ---------------------------------------------------------------------------
// σ: realised vol → estimateFactors → DEFAULT_VOLS_ANNUAL
// ---------------------------------------------------------------------------

export interface RealisedVol {
  /** Annualised: the sample standard deviation of the daily log returns × √252. */
  value: number
  /** Daily returns in the window (policy.options.realizedVolWindowDays). */
  sessions: number
  /** Dates of the window's first and last close. */
  from: string
  to: string
}

export type RealisedVolResult = { ok: true; vol: RealisedVol } | { ok: false; reason: string }

/**
 * Realised volatility of ONE contract at an as-of (header): its closes dated on or before the as-of
 * (a calendar date, a finite close above 0; a repeated date keeps its last row), the last
 * `sessions` + 1 of them, the sample standard deviation of their `sessions` daily log returns × √252.
 * Too few closes, or a window whose closes never move, is not ok, with the reason. Throws on a
 * `sessions` that is not an integer ≥ 2 or a malformed as-of. PURE.
 */
export function realisedVol(closes: readonly { date: string; close: number }[], sessions: number, asOf: string): RealisedVolResult {
  if (!Number.isInteger(sessions) || sessions < 2) throw new RangeError(`realisedVol: sessions must be an integer ≥ 2 (got ${sessions})`)
  if (!isCalendarDate(asOf)) throw new Error(`realisedVol: asOf must be YYYY-MM-DD (got ${asOf})`)
  const byDate = new Map<string, number>()
  for (const c of closes) if (isCalendarDate(c.date) && c.date <= asOf && Number.isFinite(c.close) && c.close > 0) byDate.set(c.date, c.close)
  const list = [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  if (list.length < sessions + 1) return { ok: false, reason: `${list.length} close(s) on or before ${asOf}, ${sessions + 1} needed for ${sessions} sessions` }
  const window = list.slice(list.length - sessions - 1)
  const rets = window.slice(1).map(([, c], i) => Math.log(c / window[i][1]))
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (rets.length - 1))
  const from = window[0][0]
  const to = window[window.length - 1][0]
  if (!Number.isFinite(sd) || !(sd > 0)) return { ok: false, reason: `the ${sessions + 1} closes ${from} → ${to} never move (a zero volatility is stale data, not an estimate)` }
  return { ok: true, vol: { value: sd * Math.sqrt(SESSIONS_PER_YEAR), sessions, from, to } }
}

export type SigmaSource = 'realised' | 'estimated' | 'default'

export interface SigmaQuote {
  /** Annualised σ the call is priced at: base × multiplier. */
  sigma: number
  /** σ of the rung used, before the multiplier. */
  base: number
  /** policy.options.volMultiplier. */
  multiplier: number
  source: SigmaSource
  /** What the base is ('realised vol of ZCH27 over 60 sessions (2026-08-14 → 2026-11-11)'). */
  label: string
  /** Why each earlier rung of the chain was skipped, in chain order ([] when the realised vol stood). */
  fallbacks: string[]
}

export interface SigmaChainInput {
  commodity: ProcCommodityId
  /** The contract the realised vol was measured on ('ZCH27'). */
  symbol: string
  realised: RealisedVolResult
  /** estimateFactors at the as-of; null when it was not consulted (the realised vol stood) or is unavailable. */
  factors: FactorEstimate | null
  multiplier: number
}

/**
 * σ of the overlay (header): the realised vol of the covering contract, else the line's factor vol
 * from estimateFactors when that factor was estimated from stored history, else DEFAULT_VOLS_ANNUAL;
 * × the policy multiplier on every rung, the rung and each skipped rung's reason named. Throws on a
 * multiplier that is not a positive finite number. PURE.
 */
export function sigmaChain(input: SigmaChainInput): SigmaQuote {
  const { multiplier } = input
  if (!Number.isFinite(multiplier) || !(multiplier > 0)) throw new RangeError(`sigmaChain: the vol multiplier must be a positive finite number (got ${multiplier})`)
  const factor = factorOfLine(input.commodity)
  const quote = (base: number, source: SigmaSource, label: string, fallbacks: string[]): SigmaQuote => ({ sigma: base * multiplier, base, multiplier, source, label, fallbacks })
  if (input.realised.ok) {
    const v = input.realised.vol
    return quote(v.value, 'realised', `realised vol of ${input.symbol} over ${v.sessions} sessions (${v.from} → ${v.to})`, [])
  }
  const fallbacks = [`no realised vol of ${input.symbol}: ${input.realised.reason}`]
  const f = input.factors
  if (f && f.estimated.includes(factor) && Number.isFinite(f.vols[factor]) && f.vols[factor] > 0) {
    return quote(f.vols[factor], 'estimated', `estimateFactors ${factor} vol from ${f.series[factor] ?? 'stored history'} (monthly log changes over ${f.windowMonths} months, shrunk toward the default)`, fallbacks)
  }
  fallbacks.push(f ? `estimateFactors holds no stored history for ${factor} (its vol is the default)` : 'estimateFactors not available')
  return quote(DEFAULT_VOLS_ANNUAL[factor], 'default', `DEFAULT_VOLS_ANNUAL.${factor} ${DEFAULT_VOLS_ANNUAL[factor]} (analyst prior, risk.ts)`, fallbacks)
}

// ---------------------------------------------------------------------------
// r: ^IRX → OPTION_RATE
// ---------------------------------------------------------------------------

export interface RateQuote {
  /** Continuously compounded rate the call is discounted at. */
  r: number
  source: 'irx' | 'default'
  /** Date of the ^IRX close used; null for the default. */
  asOf: string | null
  label: string
  /** Why the default stands in; null when ^IRX was read. */
  fallback: string | null
}

/**
 * r of the overlay: the last ^IRX close (percent) dated on or before the as-of ÷ 100 — rows in any
 * order; a row after the as-of, an unreadable date or a close that is not a positive finite number
 * (dailyLatest's rule) is never read — else OPTION_RATE, named. PURE.
 */
export function rateFromIrx(rows: readonly { date: string; close: number }[], asOf: string): RateQuote {
  let best: { date: string; close: number } | null = null
  for (const row of rows) if (isCalendarDate(row.date) && row.date <= asOf && Number.isFinite(row.close) && row.close > 0 && (best == null || row.date > best.date)) best = row
  if (best) return { r: best.close / 100, source: 'irx', asOf: best.date, label: `${TBILL_13W} ${best.close} % on ${best.date} (13-week T-bill) ÷ 100`, fallback: null }
  const fallback = `no ${TBILL_13W} close on or before ${asOf}`
  return { r: OPTION_RATE, source: 'default', asOf: null, label: `OPTION_RATE ${OPTION_RATE} (exposure.ts assumption) — ${fallback}`, fallback }
}

// ---------------------------------------------------------------------------
// Strike: the budget's futures leg
// ---------------------------------------------------------------------------

const instant = (s: string): number => Date.parse(s)

/**
 * The policy version in force at an instant: the highest version whose set_at is at or before it,
 * both read as instants (header); null when the instant is unreadable or precedes every version. A
 * version with an unreadable set_at is skipped. PURE.
 */
export function policyVersionAt(versions: readonly Pick<ProcPolicyVersion, 'version' | 'setAt'>[], at: string): number | null {
  const t = instant(at)
  if (!Number.isFinite(t)) return null
  let best: number | null = null
  for (const v of versions) {
    const vt = instant(v.setAt)
    if (Number.isFinite(vt) && vt <= t && (best == null || v.version > best)) best = v.version
  }
  return best
}

export interface BudgetStrike {
  /** The futures price the budget assumed, USD/t: the contract-price leg less the FOB basis it included. */
  strikeUsdT: number
  /** The row's contract-price leg (components.steps 'contract_price'), USD/t FOB. */
  contractPriceUsdT: number
  /** The FOB basis that leg included: the policy's defaultBasis at the budget origin, USD/t. */
  basisUsdT: number
  basisNote: string
  /** The origin the budget was built at (BUDGET_ORIGINS). */
  origin: string
  /** The policy version whose defaultBasis the leg included (in force at the row's set_at). */
  policyVersion: number
  budgetId: string
  budgetSetAt: string
}

export type BudgetStrikeResult = ({ ok: true } & BudgetStrike) | { ok: false; reason: string }

/** The refusal prefix of every budget-side reason (facts decision 4). */
export function noBudgetLeg(commodity: ProcCommodityId, month: string): string {
  return `no budget futures leg for ${commodity} ${month}`
}

/**
 * The strike (header): the budget row's contract-price leg less the policy default basis
 * budgetsFromStrip priced it with. Refused, with the reason, for a missing row, a row without
 * landed components, a domestic-route or non-FOB leg, a set_at before every policy version (or
 * unreadable), a policy without a default basis at the budget origin, or a leg not above that basis.
 * `policies` are the stored versions with their bodies (any order). PURE.
 */
export function strikeFromBudget(commodity: ProcCommodityId, month: string, budget: BudgetRow | null, policies: readonly Pick<ProcPolicyVersion, 'version' | 'setAt' | 'policy'>[]): BudgetStrikeResult {
  const refuse = (why: string): BudgetStrikeResult => ({ ok: false, reason: `${noBudgetLeg(commodity, month)}: ${why}` })
  if (!budget) return refuse(`no budget for ${commodity} ${month}`)
  const c = budget.components
  if (!c || typeof c !== 'object' || !Array.isArray(c.steps)) return refuse(`budget ${budget.id} carries no landed-cost components (a budget set by hand)`)
  if (c.route === 'domestic') return refuse(`budget ${budget.id} is a domestic-route figure: no contract-price leg`)
  if (c.route !== 'import') return refuse(`budget ${budget.id}'s components are not a landed-cost waterfall`)
  const step = c.steps.find((s) => s != null && s.key === 'contract_price')
  if (!step || !Number.isFinite(step.usdT) || !(step.usdT > 0)) return refuse(`budget ${budget.id} has no priced contract-price leg`)
  if (c.fobUsdT == null) return refuse(`budget ${budget.id}'s contract-price leg is not a FOB price (no futures + basis to read)`)
  const origin = BUDGET_ORIGINS[commodity]
  if (origin == null) return refuse(`${commodity} has no budget origin`)
  const version = policyVersionAt(policies, budget.setAt)
  if (version == null) {
    const first = policies.reduce<string | null>((m, p) => (Number.isFinite(instant(p.setAt)) && (m == null || instant(p.setAt) < instant(m)) ? p.setAt : m), null)
    return refuse(`budget ${budget.id} was set at ${budget.setAt}, ${first ? `before the first stored policy version (${first})` : 'with no policy version stored'}: the basis its contract-price leg included cannot be read`)
  }
  const policy = policies.find((p) => p.version === version)!.policy
  const basis = policy.defaultBasis?.[commodity]?.[origin]
  if (!basis || !Number.isFinite(basis.usdT)) return refuse(`policy v${version} has no default FOB basis for ${commodity} from ${origin}: the leg is not futures + a policy basis`)
  const strikeUsdT = step.usdT - basis.usdT
  if (!(strikeUsdT > 0)) return refuse(`the leg ${fmt(step.usdT)} USD/t less the ${origin} basis ${fmt(basis.usdT)} USD/t is not a futures price`)
  return { ok: true, strikeUsdT, contractPriceUsdT: step.usdT, basisUsdT: basis.usdT, basisNote: basis.note, origin, policyVersion: version, budgetId: budget.id, budgetSetAt: budget.setAt }
}

const isRecord = (x: unknown): x is Record<string, unknown> => x != null && typeof x === 'object' && !Array.isArray(x)

/**
 * What budgetsFromStrip priced a budget month off (header): the line its 'create' audit row recorded
 * for the month (after.priced[line][month], e.g. 'ZC ZCK27 settle 469.25 ¢/bu (databento, nearest
 * later listed month after ZCH27, 2026-11-11)'), read from the budget version's audit rows NEWEST
 * FIRST: a later hand write of that month (PUT /budgets: action 'update' naming '<line>:<month>' in
 * its context.months) supersedes the line → null, as does a version without one (a budget set by
 * hand). A payload that is not the expected shape is skipped, never thrown on. PURE.
 */
export function budgetPricedLine(audit: readonly Pick<ProcAuditEntry, 'action' | 'after' | 'context'>[], commodity: ProcCommodityId, month: string): string | null {
  const key = `${commodity}:${month}`
  for (const row of audit) {
    if (row.action === 'update' && isRecord(row.context) && Array.isArray(row.context.months) && row.context.months.includes(key)) return null
    if (row.action !== 'create' || !isRecord(row.after) || !isRecord(row.after.priced)) continue
    const line = row.after.priced[commodity]
    const priced = isRecord(line) ? line[month] : undefined
    if (typeof priced === 'string') return priced
  }
  return null
}

/** The contract a budget audit line names ('ZC ZCK27 settle …' → 'ZCK27'), only when it is a settle line of `root`; else null. */
function pricedSymbol(line: string | null | undefined, root: HedgeRoot): string | null {
  const m = line == null ? null : /^(\S+) (\S+) settle /.exec(line)
  return m != null && m[1] === root ? m[2] : null
}

// ---------------------------------------------------------------------------
// The overlay
// ---------------------------------------------------------------------------

export interface CoveringContract {
  /** Contract month 'YYYY-MM' (prices.ts coveringMonth of the delivery month). */
  month: string
  /** Canonical symbol ('ZCH27'). */
  symbol: string
  /** Last trading day of the standard OPTION on this contract (shared/procurement/optionExpiry.ts); null when the root lists no option for the month. */
  lastTrade: string | null
}

export interface OptionOverlayInput {
  commodity: ProcCommodityId
  deliveryMonth: string
  asOf: string
  root: HedgeRoot
  contract: CoveringContract
  /** The covering contract's latest settle on or before the as-of in its quote unit (prices.ts settleFor); null when none is stored. */
  settle: { price: number; asOf: string; source: string } | null
  strike: BudgetStrikeResult
  sigma: SigmaQuote
  rate: RateQuote
  /** Tonnes the call would cover (≥ 0; 0 prices per tonne only). */
  tonnes: number
  /** Pesos per dollar for the peso premium total; null leaves it null. */
  usdPhp: number | null
  /** The collar's cap at least this % above the forward (policy options.collarCapPct; default OPTIONS_DEFAULTS). */
  collarCapPct?: number
  /**
   * What budgetsFromStrip priced the delivery month off (budgetPricedLine); null or absent when no
   * audit line says (a budget set by hand). Read only to say when it names another contract than the
   * covering one (the strike is then that contract's level); never a refusal.
   */
  budgetPriced?: string | null
}

export interface PricedOverlay {
  priced: true
  commodity: ProcCommodityId
  deliveryMonth: string
  asOf: string
  root: HedgeRoot
  contract: CoveringContract & { lastTrade: string }
  /** F: the covering contract's latest settle, USD/t and in the quote unit. */
  forward: { usdT: number; quote: number; date: string; source: string }
  /** K: the futures price the budget assumed (strikeFromBudget), USD/t and in the quote unit. */
  strike: BudgetStrike & { quote: number }
  sigma: SigmaQuote
  rate: RateQuote
  /** T in years: (last trade − as-of) ÷ 365. */
  years: number
  /** The Black-76 call premium, USD/t and in the quote unit. */
  premium: { usdT: number; quote: number }
  /** e^{−rT}·N(d1): the hedge's delta (deltaSource 'black76'). */
  delta: number
  /**
   * The zero-cost collar on the same contract (options program): the call above plus a SOLD put at the
   * strike that pays for it (capAtBudget's collarPutStrike); null when no such put exists (the budget
   * below the forward). netDelta = the call's delta − the put's (negative) delta: the cover the ladder
   * counts for the two legs together.
   */
  collar: {
    /** The collar's cap: max(the budget's futures leg, the forward × (1 + collarCapPct)). */
    callStrike: { usdT: number; quote: number }
    callPremium: { usdT: number; quote: number }
    callDelta: number
    putStrike: { usdT: number; quote: number }
    putPremium: { usdT: number; quote: number }
    putDelta: number
    netPremium: { usdT: number; quote: number }
    netDelta: number
  } | null
  /** capAtBudget's result: the call, the zero-cost collar, the totals for `tonnes` and the unrounded lots. */
  cap: CapAtBudgetResult
  /** The root's quote unit ('¢/bu', '$/st', '¢/lb'). */
  unit: string
  modeled: true
  notes: string[]
}

export interface RefusedOverlay {
  priced: false
  commodity: ProcCommodityId
  deliveryMonth: string
  asOf: string
  reason: string
}

export type OptionOverlay = PricedOverlay | RefusedOverlay

/**
 * Why no overlay can be priced, the first refusal in order — the budget's futures leg, the covering
 * contract's settle, its exchange calendar, time left before its last trade — or null. The reader
 * asks this before it reads the vols, so a refused month costs no estimateFactors run. PURE.
 */
export function overlayRefusal(input: Pick<OptionOverlayInput, 'commodity' | 'deliveryMonth' | 'asOf' | 'contract' | 'settle' | 'strike'>): string | null {
  const head = `no option overlay for ${input.commodity} ${input.deliveryMonth}`
  if (!input.strike.ok) return input.strike.reason
  if (!input.settle) return `${head}: no settle of the covering contract ${input.contract.symbol} on or before ${input.asOf}`
  if (!Number.isFinite(input.settle.price) || !(input.settle.price > 0)) return `${head}: the ${input.contract.symbol} settle ${input.settle.price} is not a price`
  if (input.contract.lastTrade == null) return `${head}: no listed option on ${input.contract.symbol} (no option expiry, no time to expiry)`
  if (!(yearsToExpiry(input.asOf, input.contract.lastTrade) > 0)) return `${head}: the ${input.contract.symbol} option expired on ${input.contract.lastTrade} (no time left on it)`
  return null
}

/**
 * The overlay (header): refused with overlayRefusal's reason, else capAtBudget at F (the settle in
 * USD/t), K (the budget's futures leg), σ, T and r, the delta, and every figure in USD/t and in the
 * root's quote unit. Throws when the root is not a commodity root or `tonnes` is negative. PURE.
 */
export function optionOverlay(input: OptionOverlayInput): OptionOverlay {
  const { commodity, deliveryMonth, asOf, root, strike, settle } = input
  const lastTrade = input.contract.lastTrade
  const reason = overlayRefusal(input)
  // overlayRefusal is null only when the strike is ok and the settle and the last trade are present.
  if (reason != null || !strike.ok || settle == null || lastTrade == null) return { priced: false, commodity, deliveryMonth, asOf, reason: reason ?? `no option overlay for ${commodity} ${deliveryMonth}` }
  const spec = HEDGE_ROOT_SPECS[root]
  const tonneFactor = spec.asset ? UNIVERSE[spec.asset].tonneFactor : undefined
  if (spec.kind !== 'commodity' || tonneFactor == null) throw new Error(`optionOverlay: ${root} is not a commodity root with a tonne factor`)
  if (!Number.isFinite(input.tonnes) || input.tonnes < 0) throw new RangeError(`optionOverlay: tonnes must be a finite number ≥ 0 (got ${input.tonnes})`)
  const F = settle.price * tonneFactor
  const K = strike.strikeUsdT
  const T = yearsToExpiry(asOf, lastTrade)
  const { sigma, rate } = input
  const cap = capAtBudget({ forwardUsdT: F, budgetUsdT: K, sigma: sigma.sigma, T, r: rate.r, tonnes: input.tonnes, tonneFactor, pointValue: spec.pointValue, usdPhp: input.usdPhp })
  const notes = [
    OVERLAY_MODELED_NOTE,
    `σ ${fmt(sigma.sigma)} = ${sigma.label} × ${sigma.multiplier} (policy volMultiplier)${sigma.fallbacks.length ? `; fallback: ${sigma.fallbacks.join('; ')}` : ''}`,
    `r ${fmt(rate.r, 5)}: ${rate.label}`,
    `T ${fmt(T)} y to the ${input.contract.symbol} option's last trading day ${lastTrade}`,
    `strike = budget ${strike.budgetId} contract-price leg ${fmt(strike.contractPriceUsdT)} USD/t FOB less the ${strike.origin} basis ${fmt(strike.basisUsdT)} USD/t (policy v${strike.policyVersion})`,
  ]
  const pricedOff = pricedSymbol(input.budgetPriced, root)
  if (pricedOff != null && pricedOff !== input.contract.symbol) {
    notes.push(`the budget priced ${deliveryMonth} off ${pricedOff} (nearest later listed month): the call on ${input.contract.symbol} is struck at that contract's level — budget audit: ${input.budgetPriced}`)
  }
  if (settle.source.startsWith('snapshot:')) notes.push(`the forward is a dated snapshot (${settle.source}, ${settle.asOf}), not a stored contract bar`)
  if (input.usdPhp == null) notes.push('no USD/PHP rate given: the peso premium total is not computed')
  return {
    priced: true,
    commodity,
    deliveryMonth,
    asOf,
    root,
    contract: { ...input.contract, lastTrade },
    forward: { usdT: F, quote: settle.price, date: settle.asOf, source: settle.source },
    strike: { ...stripOk(strike), quote: K / tonneFactor },
    sigma,
    rate,
    years: T,
    premium: { usdT: cap.callPremiumUsdT, quote: cap.callPremiumUsdT / tonneFactor },
    delta: black76CallDelta(F, K, sigma.sigma, T, rate.r),
    collar: collarOf(F, Math.max(K, F * (1 + (input.collarCapPct ?? OPTIONS_DEFAULTS.collarCapPct) / 100)), sigma.sigma, T, rate.r, tonneFactor),
    cap,
    unit: spec.unitLabel,
    modeled: true,
    notes,
  }
}

/** The zero-cost collar's put leg and the pair's net figures, in USD/t and the quote unit; null without a put strike. */
function collarOf(F: number, Kc: number, sigma: number, T: number, r: number, tonneFactor: number): PricedOverlay['collar'] {
  const Kp = zeroCostPutStrike(F, Kc, sigma, T, r)
  if (Kp == null) return null
  const put = black76Put(F, Kp, sigma, T, r)
  const call = black76Call(F, Kc, sigma, T, r)
  const callDelta = black76CallDelta(F, Kc, sigma, T, r)
  const putDelta = black76Delta('put', F, Kp, sigma, T, r)
  const both = (usdT: number) => ({ usdT, quote: usdT / tonneFactor })
  return { callStrike: both(Kc), callPremium: both(call), callDelta, putStrike: both(Kp), putPremium: both(put), putDelta, netPremium: both(call - put), netDelta: callDelta - putDelta }
}

/** A BudgetStrike without the result's `ok` flag. */
function stripOk(s: { ok: true } & BudgetStrike): BudgetStrike {
  const { strikeUsdT, contractPriceUsdT, basisUsdT, basisNote, origin, policyVersion, budgetId, budgetSetAt } = s
  return { strikeUsdT, contractPriceUsdT, basisUsdT, basisNote, origin, policyVersion, budgetId, budgetSetAt }
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export interface OptionOverlayOptions {
  /** Tonnes the call would cover (default 0: per-tonne figures only). */
  tonnes?: number
  /** Pesos per dollar for the peso premium total (default null: premiumPhpTotal null). */
  usdPhp?: number | null
  /** The policy whose options block sizes σ (default the current version). */
  policy?: ProcPolicy
  /** estimateFactors(asOf) already computed (e.g. the service's CFaR run), reused when the realised vol is missing. */
  factors?: FactorEstimate
}

/**
 * The option overlay of a line and delivery month at an as-of (header). Reads the budget known at
 * the as-of, the policy versions, the covering contract's settle and its bars, the budget version's
 * audit rows (what each month was priced off), ^IRX and — only when the realised vol is missing and
 * no `factors` were given — estimateFactors; a refusal is decided before the audit or any vol is
 * read. A line without a listed future (malt) is refused with the reason; the
 * sugar lines (SB, a world reference only) reach the budget check and are refused there: a sugar or
 * molasses budget is a domestic-route figure, and ethanol has no budget origin. Throws on a
 * malformed delivery month or as-of.
 */
export function optionOverlayFor(commodity: ProcCommodityId, deliveryMonth: string, asOf: string, opts: OptionOverlayOptions = {}): OptionOverlay {
  if (!MONTH_RE.test(deliveryMonth)) throw new Error(`optionOverlayFor: deliveryMonth must be YYYY-MM (got ${deliveryMonth})`)
  const d = dateOf(asOf)
  if (!isCalendarDate(d)) throw new Error(`optionOverlayFor: asOf must be a calendar date (got ${asOf})`)
  const root = rootOf(commodity)
  if (root == null) return { priced: false, commodity, deliveryMonth, asOf: d, reason: `no option overlay for ${commodity} ${deliveryMonth}: ${PROC_COMMODITIES[commodity].label} has no listed future` }
  const policy = opts.policy ?? currentPolicy().policy
  const month = coveringMonth(root, deliveryMonth)
  const symbol = contractSymbol(root, month)
  const contract: CoveringContract = { month, symbol, lastTrade: optionExpiry(root, month)?.lastTrade ?? null }
  const policies = listPolicyVersions().flatMap((v) => {
    const full = policyVersion(v.version)
    return full ? [full] : []
  })
  const budget = budgetFor(commodity, deliveryMonth, d)
  const strike = strikeFromBudget(commodity, deliveryMonth, budget, policies)
  const point = strike.ok ? settleFor(root, month, d) : null
  const settle = point ? { price: point.price, asOf: point.asOf, source: point.source } : null
  const refusal = overlayRefusal({ commodity, deliveryMonth, asOf: d, contract, settle, strike })
  if (refusal != null) return { priced: false, commodity, deliveryMonth, asOf: d, reason: refusal }
  // What the budget priced the month off (its 'create' audit line), to say when that is not the covering contract.
  const budgetPriced = budget ? budgetPricedLine(listAudit({ entity: 'budget', entityId: `${budget.fiscalYear}:v${budget.version}` }), commodity, deliveryMonth) : null
  const realised = realisedVol(readRootContractBars(root, d, { symbols: [symbol] }), policy.options.realizedVolWindowDays, d)
  const factors = realised.ok ? null : (opts.factors ?? estimateFactors(d))
  const sigma = sigmaChain({ commodity, symbol, realised, factors, multiplier: policy.options.volMultiplier })
  const irx = dailyLatest(TBILL_13W, d)
  const rate = rateFromIrx(irx ? [{ date: irx.date, close: irx.value }] : [], d)
  return optionOverlay({ commodity, deliveryMonth, asOf: d, root, contract, settle, strike, sigma, rate, tonnes: opts.tonnes ?? 0, usdPhp: opts.usdPhp ?? null, budgetPriced, collarCapPct: optionsPolicy(policy).collarCapPct })
}
