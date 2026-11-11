// Strategy engine (Stage 9, S9-2 part 2, decision 10 of data/scratch/stage9/facts.md): the POLICY CLIPS
// of one recommendation — the rules that may change the tonnes the action rule proposed, applied in
// the frozen order max → p10cap → min → authority → liquidity → margin → value_restrict →
// release_blackout. Each rule that applies leaves one row { rule, before, after, reason } (at most one
// per rule: the card keys them by rule); a row with after = before names a rule that routes or holds
// rather than resizes. Decisions a reader must know:
// - max: never price-protect beyond the BAND's maximum (the raw band max, % of P50); p10cap: never
//   beyond the P10 low case (the hard rule capAtP10, never overridable); min: never below the
//   EFFECTIVE minimum (the band minimum the P10 cap may lower). The action rule already sizes inside
//   the effective corridor, so on a recommendation these three bind only on inputs the corridor did
//   not see; they are the policy's backstop and are tested as such.
// - authority (F11): routing only, it NEVER shrinks the size. The required tier is the hub's
//   requiredTier over the policy's DOA chain for the notional of the FINAL tonnes (after every clip),
//   on the ladder of the instrument (a call is a derivative, the rest physical). The notional is
//   tonnes × the sizing price the caller names (USD/t) × the USD/PHP rate it names; governance re-sizes
//   on the drafted subject at submit. Unpriced (no price or no rate) → the top of the chain, said: a
//   notional that cannot be priced cannot be shown to fit a lower tier's limit. A CALL is also judged
//   on the line's hedge ceiling exactly as governance judges the drafted hedge at submit (the ladder
//   cell's delta-adjusted derivative tonnes — approved and open hedges — plus the call's whole lots,
//   max(1, round(tonnes ÷ lot tonnes)), × lot tonnes × delta, strictly above the ceiling % of P50): a
//   breach routes to the DOA's breachRoutesTo whatever the size, said in the row. The row appears when
//   there are tonnes to approve and the tier ranks above the band's approver (or the notional is
//   unpriced, or a breach routes it), to say which tier must approve; its before = after.
// - liquidity and margin: "not judged: no margin facility recorded" — Blueprint D's rule is the margin
//   stress of the exchange lots against a facility size the hub does not hold (risk.ts marginStress).
//   The rows appear only when there are tonnes and the instrument carries an exchange leg (the futures
//   fixation of a CFR basis contract, a call); before = after. A fixed-price physical purchase has none.
// - value_restrict: at or above the restrict percentile a buy_now never goes above the reachable
//   target (Blueprint D: "never buy_now above target").
// - release_blackout: a VERIFIED WASDE due during the as-of day or within 24 h after its end (the
//   caller passes the verdict: service.ts releaseBlackoutAt) holds the tranches until the release:
//   before = after, and the tranches start the day AFTER the release's UTC date (a 17:00Z release falls
//   after the whole of that date in Manila, so no tranche executes before it).
// - Tonnes are compared with the month's tolerance (tonnesEps: 1e-9 of P50 — the coverage gap's own
//   edge — and at least 1e-6 t): a month the gap reads exactly at its minimum is never topped up by a
//   sliver, and the caps (max, p10cap, value_restrict) bind beyond it only, so a size never crosses a
//   cap governance would call a breach.
// - The materiality floor (MIN_TONNES, 1 t): a size below it is nothing to execute — no supplier or
//   exchange trades a fraction of a tonne. The min rule never tops up less than it, and tonnes left
//   below it after the clips are 0 (no authority, liquidity, margin or blackout row then; the tonnes
//   zeroed are returned in belowFloorT for the provenance note). Separate from tonnesEps.
// PURE: no database, no clock.
import { PERSONA_LABEL, requiredTier, type ApprovalLadder, type BucketKey, type DoaPolicy, type Persona, type ProcCommodityId } from '../../../shared/procurement.js'
import { STRATEGY_INSTRUMENT_LABEL, type ClipRule, type PolicyClip, type RecommendationAction, type StrategyInstrument } from '../../../shared/procurement/strategy.js'
import { fmtNum, monthLabel, ordinal } from './skillGate.js'

/** The frozen clip order (decision 10). */
export const CLIP_ORDER = ['max', 'p10cap', 'min', 'authority', 'liquidity', 'margin', 'value_restrict', 'release_blackout'] as const satisfies readonly ClipRule[]
/** What the liquidity and margin rows say (decision 10, F13). */
export const MARGIN_NOT_JUDGED = 'not judged: no margin facility recorded'
/** Tonnes within this of each other are equal (a clip binds only beyond it), at least. */
export const TONNES_EPS = 1e-6
/** The coverage gap's share tolerance (coverage.ts): a month's tonnes are judged with the same edge, × P50. */
export const SHARE_EPS = 1e-9
/** The materiality floor (header): a size below one tonne is nothing to execute. */
export const MIN_TONNES = 1

/**
 * The tonnes tolerance of a month: the larger of TONNES_EPS and the gap's share tolerance × P50, so a
 * month the gap reads exactly at its minimum (within 1e-9 of P50) is never topped up by a sliver. PURE.
 */
export function tonnesEps(r50: number): number {
  return Math.max(TONNES_EPS, Number.isFinite(r50) && r50 > 0 ? SHARE_EPS * r50 : 0)
}

/** A clip row that changed the tonnes (after ≠ before); authority, liquidity, margin and the blackout never do. PURE. */
export function isBinding(c: Pick<PolicyClip, 'before' | 'after'>): boolean {
  return Math.abs(c.after - c.before) > TONNES_EPS
}

/** The approval ladder an instrument is governed on: a call (or any exchange derivative) is a hedge, the rest physical purchases. PURE. */
export function ladderOfInstrument(i: StrategyInstrument): ApprovalLadder {
  return i === 'call' || i === 'futures' || i === 'collar' ? 'derivative' : 'physical'
}

/** The instrument carries an exchange leg (liquidity and margin apply): the futures fixation of a CFR basis contract, an option, futures. PURE. */
export function hasExchangeLeg(i: StrategyInstrument): boolean {
  return i === 'cfr_basis_fix_futures' || i === 'call' || i === 'futures' || i === 'collar'
}

/** A verified release close enough to hold the tranches (data/calendar.ts trackedReleaseState, read by the caller). */
export interface ReleaseBlackout {
  inBlackout: boolean
  /** 'WASDE-678'; null without a next release. */
  label: string | null
  /** The release instant 'YYYY-MM-DDTHH:MM:SSZ'; null without one. */
  releaseAt: string | null
}

/** How the notional of the authority rule is priced (header). */
export interface NotionalPrice {
  /** USD per tonne of the size; null when unpriced. */
  priceUsdT: number | null
  /** Pesos per dollar; null when no rate is stored. */
  usdPhp: number | null
  /** What the price is ('the coverage reference (budget, else the landed strip)'), for the reason. */
  label: string
}

/** A call's hedge-ceiling check (header): the line's ceiling and what governance counts at submit. */
export interface HedgeCeilingCheck {
  /** The line's ceiling, % of P50 (policy.hedgeCeilingPct). */
  pct: number
  /** 'disclosed' | 'proposal' (said in the reason). */
  basis: string
  /** The month's delta-adjusted derivative tonnes on the ladder (CoverageCell.derivativeT: approved and open hedges). */
  derivativeT: number
  /** The call's Black-76 delta. */
  delta: number
  /** Tonnes per lot of the call's root (lotTonnes). */
  lotT: number
}

/**
 * Governance's hedge_ceiling routing breach for a call of `tonnes` in `month` (header): the reason, or
 * null when the call stays within the ceiling (or adds nothing). PURE.
 */
export function hedgeCeilingBreach(tonnes: number, r50: number, month: string, c: HedgeCeilingCheck): string | null {
  if (!(tonnes > 0) || !(r50 > 0) || !(c.lotT > 0) || !Number.isFinite(c.delta) || !Number.isFinite(c.derivativeT)) return null
  const lots = Math.max(1, Math.round(tonnes / c.lotT))
  const addedT = c.delta * lots * c.lotT
  const afterPct = (100 * (c.derivativeT + addedT)) / r50
  if (!(addedT > 1e-9) || !(afterPct > c.pct)) return null
  return `hedge_ceiling in ${month}: derivatives ${pct(afterPct)} % of P50 vs the ${pct(c.pct)} % ceiling (${c.basis}) once this call's ${fmtNum(lots, 0)} lots (delta ${fmtNum(c.delta, 2)}, ${t(addedT)} t delta-adjusted) count`
}

export interface ClipInput {
  line: ProcCommodityId
  deliveryMonth: string
  asOf: string
  action: RecommendationAction
  /** The instrument the tonnes would be secured with (decides the ladder and the exchange-leg rows). */
  instrument: StrategyInstrument
  /** The tonnes proposed (≥ 0). */
  tonnes: number
  r50: number
  r10: number
  /** Price-protected tonnes counted for the month (the ladder's plus those awaiting approval). */
  protectedT: number
  bucket: BucketKey | null
  /** The band's own maximum (% of P50): the max rule. */
  bandMaxPct: number | null
  /** The effective minimum (% of P50): the min rule. */
  effectiveMinPct: number | null
  /** The P10 cap (% of P50): the p10cap rule. */
  p10CapPct: number | null
  /** Tonnes to the reachable target (negative above it): the value_restrict cap. */
  gapToTargetT: number | null
  /** The value trigger at or above the restrict percentile, with the figures the reason states. */
  value: { restrict: boolean; pct: number | null; restrictPct: number }
  notional: NotionalPrice
  doa: DoaPolicy
  /** The band's approver (informational: the authority row appears when the DOA names a higher tier). */
  bandApprover: Persona | null
  release: ReleaseBlackout | null
  /** A call's hedge-ceiling check (header); null or absent for a physical instrument or a line without a ceiling. */
  hedgeCeiling?: HedgeCeilingCheck | null
}

export interface ClipResult {
  /** The tonnes after every clip (0, or at least MIN_TONNES). */
  tonnes: number
  /** The rows of the rules that applied, in CLIP_ORDER. */
  clips: PolicyClip[]
  ladder: ApprovalLadder
  /** The tier that must approve the final tonnes (requiredTier over the DOA chain; breachRoutesTo on a policy breach). */
  requiredTier: Persona
  /** The notional of the final tonnes; null when unpriced or nothing to approve. */
  notionalPhp: number | null
  notionalUsd: number | null
  /** The policy breach the approval routes on (a call above the hedge ceiling); null when none. */
  policyBreach: string | null
  /** Tonnes the clips left below the materiality floor and that were set to 0; null when none. */
  belowFloorT: number | null
  /** The first day a tranche may execute: the as-of, or the day after the release in a blackout. */
  trancheStart: string
  /** A release blackout applied to the tranches. */
  blackout: boolean
}

const t = (x: number): string => fmtNum(x, 0)
const pct = (x: number): string => (Math.abs(x - Math.round(x)) < 0.05 ? fmtNum(x, 0) : fmtNum(x, 1))
/** The calendar day after a 'YYYY-MM-DD' date. PURE. */
const dayAfter = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** Pesos for a reason: ₱1.23 B, ₱45.6 M, ₱12,345 (alerts.ts formatPhp's shape, kept local: this file is PURE). */
export function formatPhp(x: number): string {
  const abs = Math.abs(x)
  const sign = x < 0 ? '−' : ''
  if (abs >= 1e9) return `${sign}₱${fmtNum(abs / 1e9, 2)} B`
  if (abs >= 1e6) return `${sign}₱${fmtNum(abs / 1e6, 1)} M`
  return `${sign}₱${fmtNum(abs, 0)}`
}

/** The rank of a persona on a ladder's DOA chain (−1 off the chain: the desk, or the other ladder's first tier). */
const chainRank = (doa: DoaPolicy, ladder: ApprovalLadder, p: Persona | null): number => (p == null ? -1 : doa.chains[ladder].indexOf(p))

/** The notional of `tonnes` at the caller's price, or null when unpriced. */
function notionalOf(tonnes: number, n: NotionalPrice): { php: number; usd: number } | null {
  if (n.priceUsdT == null || n.usdPhp == null || !Number.isFinite(n.priceUsdT) || !Number.isFinite(n.usdPhp) || !(n.priceUsdT > 0) || !(n.usdPhp > 0)) return null
  const usd = tonnes * n.priceUsdT
  return { usd, php: usd * n.usdPhp }
}

/** The tier the DOA names for a notional, with the limits of the lower chain tiers it is above; a policy breach routes to breachRoutesTo (header). */
function tierOf(tonnes: number, ladder: ApprovalLadder, n: NotionalPrice, doa: DoaPolicy, breach: string | null): { tier: Persona; notional: { php: number; usd: number } | null; why: string } {
  const chain = doa.chains[ladder]
  if (!(tonnes > 0)) return { tier: requiredTier(0, ladder, false, doa), notional: null, why: 'nothing to approve' }
  const notional = notionalOf(tonnes, n)
  if (breach != null) {
    const to = requiredTier(notional?.php ?? 0, ladder, true, doa)
    const sized = notional ? ` (${formatPhp(notional.php)} notional: ${t(tonnes)} t × ${fmtNum(n.priceUsdT!, 2)} USD/t, ${n.label}, × ${fmtNum(n.usdPhp!, 2)} PHP/USD)` : ''
    return { tier: to, notional, why: `${breach}: a policy breach routes to the ${PERSONA_LABEL[to]} whatever the size${sized}` }
  }
  if (notional == null) {
    const top = chain[chain.length - 1]
    const missing = n.priceUsdT == null || !(n.priceUsdT > 0) ? `no ${n.label}` : 'no USD/PHP rate'
    return { tier: top, notional: null, why: `the notional of ${t(tonnes)} t is not priced (${missing}): routed to the ${PERSONA_LABEL[top]}, the top of the ${ladder} chain, until it can be shown to fit a lower tier's limit` }
  }
  const tier = requiredTier(notional.php, ladder, false, doa)
  const above = chain
    .slice(0, Math.max(0, chain.indexOf(tier)))
    .map((p) => {
      const limit = (ladder === 'physical' ? doa.physicalPhp : doa.derivativePhp)[p]
      return limit == null ? null : `the ${PERSONA_LABEL[p]}'s ${formatPhp(limit)} limit`
    })
    .filter((x): x is string => x != null)
  const head = `${formatPhp(notional.php)} notional (${t(tonnes)} t × ${fmtNum(n.priceUsdT!, 2)} USD/t, ${n.label}, × ${fmtNum(n.usdPhp!, 2)} PHP/USD)`
  return { tier, notional, why: `${head} needs the ${PERSONA_LABEL[tier]}${above.length ? `: above ${above.join(' and ')}` : ''}` }
}

/**
 * The clips of one recommendation in the frozen order (header): the tonnes after every rule, the rows
 * of the rules that applied, the approval ladder and tier of the final tonnes, and when the tranches
 * may start. PURE.
 */
export function policyClip(input: ClipInput): ClipResult {
  if (!Number.isFinite(input.tonnes) || input.tonnes < 0) throw new RangeError(`policyClip: tonnes must be a finite number ≥ 0 (got ${input.tonnes})`)
  const rows: PolicyClip[] = []
  const bucket = input.bucket ?? 'the month'
  const mon = monthLabel(input.deliveryMonth)
  const eps = tonnesEps(input.r50)
  const floor = Math.max(MIN_TONNES, eps)
  let tonnes = input.tonnes
  const room = (capT: number): number => Math.max(0, capT - input.protectedT)

  // max: the band's own maximum.
  if (input.bandMaxPct != null && input.r50 > 0) {
    const cap = room((input.bandMaxPct / 100) * input.r50)
    if (tonnes > cap + eps) {
      rows.push({ rule: 'max', before: tonnes, after: cap, reason: `the ${bucket} band's maximum is ${pct(input.bandMaxPct)} % of P50 (${t((input.bandMaxPct / 100) * input.r50)} t of ${mon}) and ${t(input.protectedT)} t are price-protected: at most ${t(cap)} t more` })
      tonnes = cap
    }
  }
  // p10cap: the hard rule.
  if (input.p10CapPct != null && input.r50 > 0) {
    const cap = room(input.r10)
    if (tonnes > cap + eps) {
      rows.push({ rule: 'p10cap', before: tonnes, after: cap, reason: `hard rule: price-protected cover never exceeds the P10 low case (${t(input.r10)} t, ${pct(input.p10CapPct)} % of P50) and ${t(input.protectedT)} t are price-protected: at most ${t(cap)} t more` })
      tonnes = cap
    }
  }
  // min: the effective floor (never a top-up below the materiality floor).
  if (input.effectiveMinPct != null && input.r50 > 0) {
    const need = (input.effectiveMinPct / 100) * input.r50 - input.protectedT
    if (need >= floor && tonnes < need - eps) {
      rows.push({ rule: 'min', before: tonnes, after: need, reason: `the ${bucket} band's effective minimum is ${pct(input.effectiveMinPct)} % of P50 (${t((input.effectiveMinPct / 100) * input.r50)} t of ${mon}) and ${t(input.protectedT)} t are price-protected: top up ${t(need)} t` })
      tonnes = need
    }
  }
  const atAuthority = tonnes
  // value_restrict (applied now, its row placed in order below): never buy now above the reachable target.
  let valueRow: PolicyClip | null = null
  if (input.action === 'buy_now' && input.value.restrict && input.gapToTargetT != null) {
    const cap = Math.max(0, input.gapToTargetT)
    if (tonnes > cap + eps) {
      const at = input.value.pct == null ? 'at or above' : `at the ${ordinal(input.value.pct * 100)} percentile, at or above`
      valueRow = { rule: 'value_restrict', before: tonnes, after: cap, reason: `value ${at} the ${ordinal(input.value.restrictPct * 100)}: never buy now above the reachable target (${t(cap)} t to it)` }
      tonnes = cap
    }
  }
  // Below the materiality floor nothing is left to execute (header).
  const final = tonnes >= floor ? tonnes : 0
  const belowFloorT = final === 0 && tonnes > eps ? tonnes : null
  const ladder = ladderOfInstrument(input.instrument)
  const breach = final > 0 && input.hedgeCeiling ? hedgeCeilingBreach(final, input.r50, input.deliveryMonth, input.hedgeCeiling) : null
  const tier = tierOf(final, ladder, input.notional, input.doa, breach)
  // authority: routing only (before = after = the tonnes at its place in the order); the tier is the FINAL size's.
  if (final > 0 && (breach != null || tier.notional == null || chainRank(input.doa, ladder, tier.tier) > chainRank(input.doa, ladder, input.bandApprover))) {
    const later = Math.abs(final - atAuthority) > eps ? `after the value_restrict clip below, ` : ''
    const band = input.bandApprover ? `; the ${bucket} band names the ${PERSONA_LABEL[input.bandApprover]}` : ''
    rows.push({ rule: 'authority', before: atAuthority, after: atAuthority, reason: `${later}${tier.why}${band} — authority routes the approval, it never shrinks the size` })
  }
  if (final > 0 && hasExchangeLeg(input.instrument)) {
    const leg = `${STRATEGY_INSTRUMENT_LABEL[input.instrument]} carries an exchange leg`
    rows.push({ rule: 'liquidity', before: atAuthority, after: atAuthority, reason: `${MARGIN_NOT_JUDGED} (the liquidity rule stresses the exchange lots against that facility; ${leg})` })
    rows.push({ rule: 'margin', before: atAuthority, after: atAuthority, reason: `${MARGIN_NOT_JUDGED} (${leg})` })
  }
  if (valueRow) rows.push(valueRow)
  // release_blackout: the tranches wait for a verified release, starting the day after its UTC date (header).
  let trancheStart = input.asOf
  let blackout = false
  const rel = input.release
  if (final > 0 && rel?.inBlackout && rel.releaseAt) {
    const after = dayAfter(rel.releaseAt.slice(0, 10))
    trancheStart = after > input.asOf ? after : input.asOf
    blackout = true
    rows.push({ rule: 'release_blackout', before: final, after: final, reason: `${rel.label ?? 'a verified release'} is due ${rel.releaseAt} (verified, during or within 24 h of the as-of day): tranches start from ${trancheStart}, after the release` })
  }
  const order = new Map<ClipRule, number>(CLIP_ORDER.map((r, i) => [r, i]))
  rows.sort((a, b) => (order.get(a.rule) ?? 99) - (order.get(b.rule) ?? 99))
  return { tonnes: final, clips: rows, ladder, requiredTier: tier.tier, notionalPhp: tier.notional?.php ?? null, notionalUsd: tier.notional?.usd ?? null, policyBreach: breach, belowFloorT, trancheStart, blackout }
}
