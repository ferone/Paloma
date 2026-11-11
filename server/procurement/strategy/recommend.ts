// Strategy engine (Stage 9, S9-2 part 2, decisions 2, 4, 6, 10, 11 and 20 of data/scratch/stage9/facts.md):
// the RECOMMENDATION of one line and delivery month — one PURE core, recommend(), that the strategy run
// calls for M0..M11 and the decision backtest calls month by month on point-in-time inputs. Every input
// is an argument: the five weighted signals, the month's coverage gap AFTER decision 20's netting, the
// versioned policy, the line's strategy-backtest read, the option overlay, the release blackout and the
// sizing price. Decisions a reader must know:
// - Score (decision 6): S = Σ SIGNAL_WEIGHTS × component over the NON-gated components (a gated or
//   absent component — a failed or untested forecast cell, a seasonal walk-forward that did not pass, a
//   stale value — is out of the sum and out of Σ w: it never counts as 0); |S| ≤ 4. The calendar total is
//   S ÷ Σ w over the same components, null when Σ w = 0 (never 0/0).
// - Action, in this order, from the gap's shares (current, reachable target, effective min and max of
//   P50; coverage.ts, each edge with the 1e-9 tolerance): restrict when current ≥ max, or the value
//   trigger is at or above the restrict percentile and current ≥ target (0 t); buy_now when S ≥ 1 (tonnes
//   to the max); wait when S ≤ −1 (the top-up to the minimum when below it, else 0 t); layer when below
//   the target (tonnes to it); otherwise wait with 0 t, "covered to target". A proxy value (malt's
//   PBARLUSDM) has no trigger (stance null) and never drives an action (5a). A size below the
//   materiality floor (policy.ts MIN_TONNES, 1 t) is nothing to execute: a buy or a layer of less
//   becomes the 0 t wait "covered to target", a top-up of less the 0 t wait on the signals, said in the
//   provenance note (the month's tolerance alone would print "Buy 0 t" for a sliver).
// - Current counts, besides the ladder's price-protected tonnes, two kinds of contracted tonnes the
//   service nets (decision 20, extended): the subjects awaiting approval (the gap's awaitingT, their
//   own chip) and the UNFIXED tonnes of the line's counted basis and to-be-fixed contracts (the ladder
//   counts those only through their fixations: without the netting an approved CFR basis contract
//   whose futures are not fixed yet would be recommended — bought — again). The latter carry the chip
//   "On basis, futures not fixed" naming the contracts: fix their futures, do not buy the volume again.
// - Instrument (decisions 6, 11; 5a): by the delivery LEAD (months from the as-of month, not the forecast
//   h): lead ≤ 2 → physical_fixed; lead ≥ 3 → carry's instrumentHint (physical_fixed when the curve pays
//   to build stock) else cfr_basis_fix_futures. A candidate must be allowed by the month's band
//   (bandFor: cfr_basis_fix_futures is the policy's physical_basis) and feasible for the line (a CFR basis
//   contract with a futures leg, or a call, needs a futures-priced line — never the SRA-regulated sugar
//   lines or malt): otherwise the other physical instrument. A wait's top-up to the minimum uses a CALL
//   only when value sits at or above the restrict percentile, the band allows calls and the option
//   overlay is priced (decision 4: the service prices it through optionOverlayFor, so its notes — the
//   "budget priced … off …" one included — are kept); else the lead rule. 0 t → none. Never a collar or
//   bare futures. A band that allows none of the proposed instruments gives a wait with 0 t, said.
// - Clips: policy.ts policyClip in the frozen order (the authority row routes, never shrinks). A call
//   is judged on the line's hedge ceiling exactly as governance judges the drafted hedge (the ladder
//   cell's derivativeT plus the call's whole lots × lot tonnes × delta): above it the approval routes to
//   the DOA's breachRoutesTo, said in the authority row — the size is kept, as governance keeps it.
// - Tranches: count = clamp(round(tonnes ÷ parcel), 1, 10) (PARCEL_T), every 7 days, complete by the
//   start + count × 7 days, the start being the as-of or, in a verified release's blackout, the day
//   after the release.
// - Evidence chips are the signals' own (built relative to buying now) re-stanced for a wait or a hold
//   (stanceFor(score, −1)) when the score is known; gated and proxy chips keep theirs. Then the coverage
//   chip, the awaiting-approval chip (decision 20), the unfixed-basis chip, the substitution chip (corn
//   and feed wheat), the call's overlay chip and the VALIDATION chip — kind 'forecast' (EvidenceKind has
//   no validation kind), label 'Strategy backtest (ladder_model vs ratable)', naming the line's strategy
//   backtest (decision 2). (kind, label) is unique on a card: the client keys evidence on it.
// - Agreement = the share of the non-gated weight whose component points the action's way (0 when Σ w =
//   0). Confidence: high when at least 3 evidence chips support the action AND the forecast tilt is
//   allowed AND the strategy backtest's saving CI excludes 0 on the saving side (ciLo > 0); medium when
//   at least 2 support it AND at least one live WEIGHTED signal points the action's way (the coverage
//   chip supports every layer by construction: a layer every live signal leans against is low); low
//   otherwise (the validation, awaiting and unfixed-basis chips are not counted).
// - Validation (decision 2): the forecast gate status at h where the tilt is allowed (a model is
//   involved), else the line's OWN strategy backtest: passed when ladder_model's saving vs ratable has a
//   CI lower bound > 0 AND a permutation p < 0.10; failed when one exists without that; untested
//   without one. Expected saving and worst case are that backtest's ladder_model row (n = the months
//   of its period, periodFrom → periodTo: the monthly saving vector spans it), else null.
// - The counter-argument is the strongest contradicting chip (the weighted signals by weight × |score|
//   first, then coverage and substitution); without one, what the engine cannot see (a failed backtest,
//   gated signals) is said. The sentence follows Blueprint D:403's example.
// PURE: windowScore, chooseInstrument, strategyBacktestRead, validationChip, awaitingChip,
// unfixedBasisChip, recommend.
import type { Provenance } from '../../../shared/api.js'
import { PROC_COMMODITIES, bandFor, lotTonnes, monthOf, monthsAhead, type ApprovalLadder, type PolicyInstrument, type ProcCommodityId, type ProcPolicy } from '../../../shared/procurement.js'
import type { ValidationStatus } from '../../../shared/procurement/forecast.js'
import { SIGNAL_WEIGHTS, type CarryVerdict, type EvidenceChip, type RecommendationAction, type SignalKey, type StrategyBacktestResult, type StrategyInstrument } from '../../../shared/procurement/strategy.js'
import { coverageChip, type CoverageGap } from './coverage.js'
import type { OptionOverlay } from './options.js'
import { MIN_TONNES, TONNES_EPS, isBinding, policyClip, tonnesEps, type HedgeCeilingCheck, type NotionalPrice, type ReleaseBlackout } from './policy.js'
import type { RecommendationInput } from './repo.js'
import { clamp, fmtNum, fmtSigned, monthLabel, ordinal, pValueText, stanceFor, type SignalComponent } from './skillGate.js'
import { valueThresholds } from './value.js'

/** Parcel size per line (decision 6): the tranche unit. */
export const PARCEL_T: Readonly<Record<ProcCommodityId, number>> = {
  corn: 30_000,
  milling_wheat: 25_000,
  feed_wheat: 25_000,
  soymeal: 10_000,
  sugar: 5_000,
  molasses: 5_000,
  ethanol: 5_000,
  malt: 5_000,
}
/** Days between tranches (decision 6). */
export const TRANCHE_CADENCE_DAYS = 7
/** Tranches at most (decision 6). */
export const MAX_TRANCHES = 10
/** |S| at or beyond which the signals decide (buy_now at +1, wait at −1). */
export const ACTION_SCORE = 1
/** Significance of the strategy backtest's permutation test (decision 2). */
export const BACKTEST_P_MAX = 0.1
/** The label of the validation chip (header). */
export const VALIDATION_CHIP_LABEL = 'Strategy backtest (ladder_model vs ratable)'
const S_EPS = 1e-9
const KEYS = Object.keys(SIGNAL_WEIGHTS) as SignalKey[]

/** The instruments the engine proposes (decision 11); 'none' for 0 t. */
export type ProposedInstrument = 'physical_fixed' | 'cfr_basis_fix_futures' | 'call'
/** The policy's name for each proposed instrument (a CFR basis contract is the policy's physical_basis). */
export const POLICY_INSTRUMENT_OF: Readonly<Record<ProposedInstrument, PolicyInstrument>> = { physical_fixed: 'physical_fixed', cfr_basis_fix_futures: 'physical_basis', call: 'call' }

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

/** One weighted signal as the core reads it (U2's SignalComponent: the score is relative to buying now). */
export type ComponentRead = Pick<SignalComponent, 'key' | 'score' | 'gated' | 'gateReason' | 'chip'>

/** The five weighted signals of a month (the readers' results, or the backtest's point-in-time cores). */
export interface RecommendSignals {
  /** The value trigger: stance 'restrict' at or above the restrict percentile (null for a proxy, never scored). */
  value: ComponentRead & { stance: 'buy' | 'neutral' | 'restrict' | null; pct: number | null }
  seasonal: ComponentRead
  /** The month's forecast cell: h from the live origin, the tilt allowed only where a model is promoted. */
  forecast: ComponentRead & { h: number | null; allowed: boolean; gateStatus: ValidationStatus }
  carry: ComponentRead & { verdict: CarryVerdict | null; instrumentHint: StrategyInstrument | null }
  cot: ComponentRead
}

export interface ScoredComponent {
  key: SignalKey
  weight: number
  /** Null when gated or absent (out of Σ w). */
  score: number | null
  gated: boolean
  gateReason: string | null
}

export interface WindowScore {
  /** Σ w × score over the non-gated components. */
  S: number
  /** Σ w over the same components. */
  sumW: number
  /** S ÷ Σ w (−1..1); null when Σ w = 0. */
  total: number | null
  components: ScoredComponent[]
}

/** The window score of a month (header): S, Σ w and the calendar total over the non-gated components. PURE. */
export function windowScore(components: readonly ComponentRead[]): WindowScore {
  let S = 0
  let sumW = 0
  const out: ScoredComponent[] = []
  for (const c of components) {
    const weight = SIGNAL_WEIGHTS[c.key]
    const live = !c.gated && c.score != null && Number.isFinite(c.score)
    out.push({ key: c.key, weight, score: live ? c.score : null, gated: !live, gateReason: live ? null : (c.gateReason ?? `${c.key}: no score`) })
    if (live) {
      S += weight * c.score!
      sumW += weight
    }
  }
  return { S, sumW, total: sumW > 0 ? S / sumW : null, components: out }
}

// ---------------------------------------------------------------------------
// Instrument
// ---------------------------------------------------------------------------

/** The line can carry a futures leg (a CFR basis contract, a call): it is priced off a listed future. PURE. */
export function futuresPriced(line: ProcCommodityId): boolean {
  return PROC_COMMODITIES[line].priceBasis === 'futures'
}

export interface InstrumentChoice {
  /** The instrument the tonnes go through; null when the band allows none of the proposed ones. */
  instrument: ProposedInstrument | null
  /** Why a preferred candidate was passed over (said in the provenance note). */
  notes: string[]
}

/**
 * The instrument of a month (header): a wanted call first (when allowed, feasible and its overlay is
 * priced), then the lead rule with carry's hint, then the other physical instrument. PURE.
 */
export function chooseInstrument(input: {
  line: ProcCommodityId
  lead: number
  allowed: readonly PolicyInstrument[]
  carryHint: StrategyInstrument | null
  wantsCall: boolean
  overlay: OptionOverlay | null | undefined
  bucket: string
}): InstrumentChoice {
  const notes: string[] = []
  const feasible = (i: ProposedInstrument): boolean => i === 'physical_fixed' || futuresPriced(input.line)
  const allowed = (i: ProposedInstrument): boolean => input.allowed.includes(POLICY_INSTRUMENT_OF[i])
  const ok = (i: ProposedInstrument): boolean => feasible(i) && allowed(i)
  const why = (i: ProposedInstrument): string => (!feasible(i) ? `${PROC_COMMODITIES[input.line].short} carries no futures leg` : `the ${input.bucket} band does not allow ${POLICY_INSTRUMENT_OF[i]}`)
  if (input.wantsCall) {
    if (!ok('call')) notes.push(`no call: ${why('call')}`)
    else if (input.overlay?.priced) return { instrument: 'call', notes }
    else notes.push(input.overlay ? `no call: ${input.overlay.reason}` : 'no call: no option overlay priced')
  }
  const hint = input.carryHint === 'physical_fixed' || input.carryHint === 'cfr_basis_fix_futures' ? input.carryHint : null
  const order: ProposedInstrument[] = input.lead <= 2 ? ['physical_fixed', 'cfr_basis_fix_futures'] : [...(hint ? [hint] : []), 'cfr_basis_fix_futures', 'physical_fixed']
  const tried: ProposedInstrument[] = []
  for (const i of order) {
    if (tried.includes(i)) continue
    tried.push(i)
    if (ok(i)) return { instrument: i, notes }
    notes.push(`no ${STRATEGY_LABEL_SHORT[i]}: ${why(i)}`)
  }
  return { instrument: null, notes }
}

const STRATEGY_LABEL_SHORT: Record<ProposedInstrument, string> = { physical_fixed: 'fixed-price physical', cfr_basis_fix_futures: 'CFR basis contract', call: 'call' }

// ---------------------------------------------------------------------------
// Validation: the line's strategy backtest (decision 2)
// ---------------------------------------------------------------------------

/** What the line's latest strategy backtest says (decision 2). */
export interface BacktestRead {
  status: ValidationStatus
  /** The latest succeeded backtest run; null without one. */
  runId: number | null
  asOf: string | null
  period: { from: string; to: string } | null
  /** ladder_model's saving vs ratable, PHP/t (n = the months of its period, periodFrom → periodTo); null without a ladder_model row. */
  saving: { mean: number; ciLo: number; ciHi: number; n: number } | null
  /** ladder_model's worst 12 months, PHP/t; null when not computed. */
  worst12m: number | null
  /** The permutation p of the model tilt; null when not run. */
  pValue: number | null
  /** The validation chip's value (decision 2's wording). */
  text: string
}

const monthIdx = (m: string): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1
const ciText = (lo: number, hi: number): string => `${fmtNum(lo, 0)}…${fmtNum(hi, 0)}`

/**
 * The validation read of a line (decision 2) from its latest succeeded strategy backtest (null before
 * the first), with `untested` saying why there is none ('No strategy backtest yet', or the line's
 * explicit 'No decision backtest: …' state). PURE.
 */
export function strategyBacktestRead(latest: { run: { id: number; asOf: string; summary?: Record<string, unknown> | null }; results: readonly StrategyBacktestResult[] } | null, untested: string): BacktestRead {
  const none = (text: string, run: { id: number; asOf: string } | null = null): BacktestRead => ({ status: 'untested', runId: run?.id ?? null, asOf: run?.asOf ?? null, period: null, saving: null, worst12m: null, pValue: null, text })
  if (latest == null) return none(untested)
  const lm = latest.results.find((r) => r.strategy === 'ladder_model')
  if (lm == null) {
    const said = latest.run.summary && typeof latest.run.summary.reason === 'string' ? latest.run.summary.reason : null
    return none(said ?? `${untested} (strategy backtest #${latest.run.id} holds no ladder_model result)`, latest.run)
  }
  const s = lm.savingPhpPerT
  // n = the months of the backtest period (the monthly saving vector spans it; a thinned path would undercount).
  const n = monthIdx(lm.periodTo) - monthIdx(lm.periodFrom) + 1
  const p = lm.permutation?.pValue ?? null
  const passed = s.ciLo > 0 && p != null && p < BACKTEST_P_MAX
  const text = passed
    ? `Strategy backtest: saving vs ratable PHP ${fmtNum(s.mean, 0)}/t, CI ${ciText(s.ciLo, s.ciHi)}, p ${pValueText(p)}`
    : `Strategy backtest: no significant saving vs ratable (${p == null ? `CI ${ciText(s.ciLo, s.ciHi)}, permutation not run` : p < BACKTEST_P_MAX ? `CI ${ciText(s.ciLo, s.ciHi)}, p ${pValueText(p)}` : `p ${pValueText(p)}`})`
  return {
    status: passed ? 'passed' : 'failed',
    runId: latest.run.id,
    asOf: latest.run.asOf,
    period: { from: lm.periodFrom, to: lm.periodTo },
    saving: { mean: s.mean, ciLo: s.ciLo, ciHi: s.ciHi, n },
    worst12m: lm.worst12m,
    pValue: p,
    text,
  }
}

/** The validation chip of a card (header): the line's strategy backtest. PURE. */
export function validationChip(read: BacktestRead): EvidenceChip {
  return {
    kind: 'forecast',
    label: VALIDATION_CHIP_LABEL,
    value: read.text,
    asOf: read.asOf,
    stance: read.status === 'passed' ? 'supports' : read.status === 'failed' ? 'neutral' : 'absent',
    modeled: true,
    source: read.runId == null ? 'proc_strategy_backtests (no run)' : `proc_strategy_backtests run #${read.runId}${read.period ? ` (${read.period.from} → ${read.period.to})` : ''}`,
  }
}

// ---------------------------------------------------------------------------
// Awaiting approval (decision 20)
// ---------------------------------------------------------------------------

/** A subject of the line in state submitted whose tonnes are netted out of a month's gap (what the ladder will count once it is approved). */
export interface AwaitingSubject {
  subjectType: 'contract' | 'hedge'
  subjectId: string
  approvalId: number | null
  /** A contract's quantity; a buy hedge's share × lots × lot tonnes × delta (sells and index contracts are not netted: service.ts awaitingByMonth). */
  tonnes: number
}

/** The chip "Awaiting approval: 60,000 t (approval #12)" of a month; null when nothing awaits. PURE. */
export function awaitingChip(subjects: readonly AwaitingSubject[], asOf: string): EvidenceChip | null {
  const live = subjects.filter((s) => s.tonnes > TONNES_EPS)
  if (live.length === 0) return null
  const total = live.reduce((s, x) => s + x.tonnes, 0)
  const ids = [...new Set(live.flatMap((s) => (s.approvalId == null ? [] : [s.approvalId])))].sort((a, b) => a - b)
  const unlinked = live.filter((s) => s.approvalId == null).map((s) => `${s.subjectType} ${s.subjectId}`)
  const named = [...(ids.length ? [`${ids.length === 1 ? 'approval' : 'approvals'} ${ids.map((i) => `#${i}`).join(', ')}`] : []), ...unlinked]
  return {
    kind: 'coverage',
    label: 'Awaiting approval',
    value: `${fmtNum(total, 0)} t (${named.join('; ')})`,
    asOf,
    stance: 'neutral',
    modeled: false,
    source: 'proc_contracts and proc_hedges in state submitted (a hedge delta-adjusted, as the ladder counts it once approved): counted as covered for this month (decision 20)',
  }
}

/** A counted basis or to-be-fixed contract of the month with tonnes whose futures are not fixed yet (header). */
export interface UnfixedBasis {
  contractId: string
  /** Quantity less the tonnes its fixations price (≥ 0). */
  tonnes: number
}

/** The chip "On basis, futures not fixed: 7,500 t (DEMO-CT-0003)" of a month; null when nothing is unfixed. PURE. */
export function unfixedBasisChip(contracts: readonly UnfixedBasis[], asOf: string): EvidenceChip | null {
  const live = contracts.filter((c) => c.tonnes > TONNES_EPS)
  if (live.length === 0) return null
  const total = live.reduce((s, c) => s + c.tonnes, 0)
  return {
    kind: 'coverage',
    label: 'On basis, futures not fixed',
    value: `${fmtNum(total, 0)} t (${live.map((c) => c.contractId).join(', ')}): counted as covered — fix their futures, do not buy the volume again`,
    asOf,
    stance: 'neutral',
    modeled: false,
    source: 'proc_contracts priced on basis or to be fixed, counted by the ladder, less their proc_fixations: the ladder prices them only once fixed',
  }
}

// ---------------------------------------------------------------------------
// The recommendation
// ---------------------------------------------------------------------------

export interface RecommendInput {
  line: ProcCommodityId
  asOf: string
  policyVersion: number
  policy: ProcPolicy
  /** The month's gap after decision 20's netting (coverage.ts coverageGapAt(cell, ladder + awaiting + unfixed basis, awaiting)). */
  gap: CoverageGap
  /** The band's own maximum, % of P50 (cell.band.maxPct): the max clip. */
  bandMaxPct: number | null
  signals: RecommendSignals
  /** The month's subjects awaiting approval (their tonnes are already in the gap). */
  awaiting?: readonly AwaitingSubject[]
  /** The month's counted basis contracts with unfixed tonnes (their tonnes are already in the gap's protectedT). */
  unfixedBasis?: readonly UnfixedBasis[]
  /** The month's delta-adjusted derivative tonnes on the ladder (CoverageCell.derivativeT): a call's hedge ceiling. Absent: 0. */
  derivativeT?: number | null
  /** The substitution chip and its lean (corn and feed wheat). */
  substitution?: { chip: EvidenceChip; lean: number | null } | null
  backtest: BacktestRead
  /** The cap-at-budget call priced for a wanted call (optionOverlayFor); undefined when not priced yet. */
  overlay?: OptionOverlay | null
  release?: ReleaseBlackout | null
  /** The sizing price of the authority rule; null or absent: unpriced. */
  notional?: NotionalPrice | null
  /** The provenance source (default the engine). */
  source?: string
}

export interface RecommendDetail extends WindowScore {
  /** +1 for buy_now / layer, −1 for wait / restrict. */
  direction: 1 | -1
  /** Which branch of the action rule decided ('max', 'value', 'buy', 'wait_topup', 'wait_signals', 'layer', 'covered', 'no_instrument', 'clipped'). */
  rule: string
  /** The action rule's action and tonnes, before the materiality floor and the clips. */
  proposed: { action: RecommendationAction; tonnes: number }
  /** The instrument candidate (before a 0 t result turns it into none). */
  candidate: ProposedInstrument | null
  instrumentNotes: string[]
  /** A wait's top-up wants a call: the service prices an overlay for these tonnes. */
  callWanted: { tonnes: number } | null
  ladder: ApprovalLadder
  /** The sizing price the authority rule used (a call's: the overlay's forward). */
  notional: NotionalPrice
  notionalPhp: number | null
  notionalUsd: number | null
  /** The policy breach the approval routes on (a call above the hedge ceiling); null when none. */
  policyBreach: string | null
  trancheStart: string
  blackout: boolean
  /** Evidence chips that support the action (confidence). */
  supporting: number
}

export type RecommendResult = { ok: true; recommendation: RecommendationInput; detail: RecommendDetail } | { ok: false; month: string; reason: string }

const DAY_MS = 86_400_000
const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const tt = (x: number): string => fmtNum(x, 0)
const pctWord = (x: number): string => (Math.abs(x - Math.round(x)) < 0.05 ? fmtNum(x, 0) : fmtNum(x, 1))
const php = (x: number): string => `${x < 0 ? '−' : ''}PHP ${fmtNum(Math.abs(x), 0)}/t`
const lowerFirst = (s: string): string => (s.length ? s[0].toLowerCase() + s.slice(1) : s)
const lineWord = (line: ProcCommodityId): string => {
  const s = PROC_COMMODITIES[line].short
  return s === s.toUpperCase() ? s : s.toLowerCase()
}

/** Why a month cannot be recommended (no requirement, no band); null when it can. PURE. */
export function gapUnavailable(g: CoverageGap): string | null {
  if (g.current != null && g.target != null && g.min != null && g.max != null && g.pct != null && g.gapToTarget != null && g.gapToMax != null && g.gapToTargetT != null && g.gapToMaxT != null && g.minTopUpT != null && g.belowMin != null) return null
  return !(g.r50 > 0) ? `no requirement for ${monthLabel(g.month)}` : `no policy band for ${monthLabel(g.month)} (${g.status.replace(/_/g, ' ')})`
}

const INSTRUMENT_WORDS: Record<ProposedInstrument, { via: string; fix: string }> = {
  physical_fixed: { via: 'at a fixed price (physical)', fix: '' },
  cfr_basis_fix_futures: { via: 'via CFR basis', fix: ' and fix futures' },
  call: { via: 'via a cap-at-budget call', fix: '' },
}

/**
 * The recommendation of one line and delivery month (header): the action and its tonnes, the policy
 * clips, the instrument, tranches, evidence, agreement, confidence, validation, counter-argument and
 * sentence — the frozen Recommendation plus the run columns (horizon, score, lead, requiredTier) — or
 * the reason a month cannot be recommended (no requirement, no band). PURE.
 */
export function recommend(input: RecommendInput): RecommendResult {
  const { line, asOf, policy, signals, backtest } = input
  const g = input.gap
  const lead = monthsAhead(monthOf(asOf), g.month)
  if (lead < 0) return { ok: false, month: g.month, reason: `${g.month} is before the as-of month ${monthOf(asOf)}` }
  const unavailable = gapUnavailable(g)
  if (unavailable != null) return { ok: false, month: g.month, reason: unavailable }
  const current = g.current!
  const gapToTarget = g.gapToTarget!
  const gapToMax = g.gapToMax!
  const pctOf = g.pct!
  const band = g.bucket ? bandFor(policy, line, g.bucket) : null
  const bucket = g.bucket ?? monthLabel(g.month)
  const ws = windowScore([signals.value, signals.seasonal, signals.forecast, signals.carry, signals.cot])
  const thresholds = valueThresholds(policy)
  const valueRestrict = signals.value.stance === 'restrict' && !signals.value.gated && signals.value.score != null

  // The action rule (decision 6 order), before the clips.
  let action: RecommendationAction
  let raw: number
  let rule: string
  if (!(gapToMax > 0)) [action, raw, rule] = ['restrict', 0, 'max']
  else if (valueRestrict && !(gapToTarget > 0)) [action, raw, rule] = ['restrict', 0, 'value']
  else if (ws.S >= ACTION_SCORE - S_EPS) [action, raw, rule] = ['buy_now', g.gapToMaxT!, 'buy']
  else if (ws.S <= -ACTION_SCORE + S_EPS) [action, raw, rule] = g.belowMin ? ['wait', g.minTopUpT!, 'wait_topup'] : ['wait', 0, 'wait_signals']
  else if (gapToTarget > 0) [action, raw, rule] = ['layer', g.gapToTargetT!, 'layer']
  else [action, raw, rule] = ['wait', 0, 'covered']
  const proposed = { action, tonnes: raw }
  // The month's tonnes tolerance (policy.ts tonnesEps: the gap's own edge × P50) and the materiality floor (header).
  const eps = tonnesEps(g.r50)
  const floorT = Math.max(MIN_TONNES, eps)
  const notes: string[] = []
  if ((rule === 'buy' || rule === 'layer' || rule === 'wait_topup') && !(raw >= floorT)) {
    if (raw > eps) notes.push(`the proposed ${fmtNum(raw, 3)} t is below the ${fmtNum(MIN_TONNES, 0)} t materiality floor: nothing to execute`)
    ;[action, raw, rule] = rule === 'wait_topup' ? ['wait', 0, 'wait_signals'] : ['wait', 0, 'covered']
  }

  // The instrument (decisions 6 and 11, 5a).
  const wantsCall = action === 'wait' && raw > 0 && valueRestrict
  const choice = chooseInstrument({ line, lead, allowed: band?.allowedInstruments ?? [], carryHint: signals.carry.gated ? null : signals.carry.instrumentHint, wantsCall, overlay: input.overlay, bucket })
  const callWanted = wantsCall && (band?.allowedInstruments ?? []).includes('call') && futuresPriced(line) ? { tonnes: raw } : null
  const notional: NotionalPrice =
    choice.instrument === 'call' && input.overlay?.priced
      ? { priceUsdT: input.overlay.forward.usdT, usdPhp: input.notional?.usdPhp ?? null, label: `the ${input.overlay.contract.symbol} forward` }
      : (input.notional ?? { priceUsdT: null, usdPhp: null, label: 'sizing price' })
  // A call is judged on the line's hedge ceiling as governance judges the drafted hedge (header).
  const ceiling = policy.hedgeCeilingPct[line]
  const hedgeCeiling: HedgeCeilingCheck | null =
    choice.instrument === 'call' && input.overlay?.priced && ceiling ? { pct: ceiling.pct, basis: ceiling.basis, derivativeT: input.derivativeT ?? 0, delta: input.overlay.delta, lotT: lotTonnes(input.overlay.root) } : null

  // The clips (decision 10); a band that allows no proposed instrument leaves nothing to execute.
  let clipped
  if (choice.instrument == null && raw > 0) {
    clipped = policyClip({ line, deliveryMonth: g.month, asOf, action: 'wait', instrument: 'none', tonnes: 0, r50: g.r50, r10: g.r10, protectedT: g.protectedT, bucket: g.bucket, bandMaxPct: null, effectiveMinPct: null, p10CapPct: null, gapToTargetT: g.gapToTargetT, value: { restrict: valueRestrict, pct: signals.value.pct, restrictPct: thresholds.restrictPct }, notional, doa: policy.doa, bandApprover: band?.approver ?? null, release: null })
    ;[action, rule] = ['wait', 'no_instrument']
  } else {
    clipped = policyClip({
      line,
      deliveryMonth: g.month,
      asOf,
      action,
      instrument: choice.instrument ?? 'none',
      tonnes: raw,
      r50: g.r50,
      r10: g.r10,
      protectedT: g.protectedT,
      bucket: g.bucket,
      bandMaxPct: input.bandMaxPct,
      effectiveMinPct: g.min! * 100,
      p10CapPct: pctOf.p10Cap,
      gapToTargetT: g.gapToTargetT,
      value: { restrict: valueRestrict, pct: signals.value.pct, restrictPct: thresholds.restrictPct },
      notional,
      doa: policy.doa,
      bandApprover: band?.approver ?? null,
      release: input.release ?? null,
      hedgeCeiling,
    })
  }
  // policyClip returns 0 or at least the materiality floor.
  const tonnes = clipped.tonnes
  if (clipped.belowFloorT != null) notes.push(`the clips leave ${fmtNum(clipped.belowFloorT, 3)} t, below the ${fmtNum(MIN_TONNES, 0)} t materiality floor: nothing to execute`)
  if (tonnes === 0 && raw > 0 && rule !== 'no_instrument') [action, rule] = ['wait', 'clipped']
  const instrument: StrategyInstrument = tonnes > 0 && choice.instrument ? choice.instrument : 'none'
  const direction: 1 | -1 = action === 'buy_now' || action === 'layer' ? 1 : -1

  // Tranches and the size range.
  const count = tonnes > 0 ? clamp(Math.round(tonnes / PARCEL_T[line]), 1, MAX_TRANCHES) : 0
  const tranches = tonnes > 0 ? { count, cadenceDays: TRANCHE_CADENCE_DAYS, completeBy: addDays(clipped.trancheStart, count * TRANCHE_CADENCE_DAYS) } : { count: 0, cadenceDays: 0, completeBy: asOf }
  let hi = Math.max(0, g.gapToMaxT!)
  if (valueRestrict) hi = Math.min(hi, Math.max(0, g.gapToTargetT!))
  const lo = Math.min(g.minTopUpT!, tonnes)
  const range: [number, number] = [lo, Math.max(hi, tonnes, lo)]

  // Evidence (header): the signals re-stanced for a wait or a hold, coverage, awaiting, unfixed basis, substitution, the call, validation.
  const orient = (chip: EvidenceChip, lean: number | null): EvidenceChip => (direction === 1 || lean == null || !Number.isFinite(lean) ? chip : { ...chip, stance: stanceFor(lean, -1) })
  const signalChips = [signals.value, signals.seasonal, signals.forecast, signals.carry, signals.cot].map((c) => ({ key: c.key, chip: orient(c.chip, c.gated ? null : c.score), strength: c.gated || c.score == null ? 0 : SIGNAL_WEIGHTS[c.key] * Math.abs(c.score) }))
  const cov = coverageChip(g, { asOf, policyVersion: input.policyVersion })
  const coverage = orient(cov.chip, cov.lean)
  const awaiting = awaitingChip(input.awaiting ?? [], asOf)
  const unfixed = unfixedBasisChip(input.unfixedBasis ?? [], asOf)
  const substitution = input.substitution ? orient(input.substitution.chip, input.substitution.lean) : null
  const overlayChip: EvidenceChip | null =
    instrument === 'call' && input.overlay?.priced
      ? {
          kind: 'value',
          label: `Cap-at-budget call (${input.overlay.contract.symbol})`,
          value: `strike ${fmtNum(input.overlay.strike.quote, 2)} ${input.overlay.unit} (the budget's futures leg), premium ${fmtNum(input.overlay.premium.quote, 2)} ${input.overlay.unit} (${fmtNum(input.overlay.premium.usdT, 2)} USD/t), delta ${fmtNum(input.overlay.delta, 2)} — Black-76, modeled`,
          asOf: input.overlay.forward.date,
          stance: 'neutral',
          modeled: true,
          source: input.overlay.notes.join(' · '),
        }
      : null
  const vChip = validationChip(backtest)
  const evidence = [...signalChips.map((s) => s.chip), coverage, ...(awaiting ? [awaiting] : []), ...(unfixed ? [unfixed] : []), ...(substitution ? [substitution] : []), ...(overlayChip ? [overlayChip] : []), vChip]
  const judged = [...signalChips.map((s) => s.chip), coverage, ...(substitution ? [substitution] : [])]
  const supporting = judged.filter((c) => c.stance === 'supports').length

  // Agreement, confidence, validation (header): medium needs a live weighted signal on the action's side.
  const supportW = ws.components.reduce((s, c) => s + (c.score != null && Math.sign(c.score) === direction ? c.weight : 0), 0)
  const agreementScore = ws.sumW > 0 ? supportW / ws.sumW : 0
  const ciPositive = backtest.saving != null && backtest.saving.ciLo > 0
  const confidence = supporting >= 3 && signals.forecast.allowed && ciPositive ? 'high' : supporting >= 2 && supportW > 0 ? 'medium' : 'low'
  const validation: ValidationStatus = signals.forecast.allowed ? signals.forecast.gateStatus : backtest.status

  // The counter-argument: the strongest contradicting chip (signals first), else what the engine cannot see.
  const contra = [
    ...signalChips.filter((s) => s.chip.stance === 'contradicts').map((s, i) => ({ chip: s.chip, rank: [1, s.strength, -i] as const })),
    ...[coverage, ...(substitution ? [substitution] : [])].filter((c) => c.stance === 'contradicts').map((c, i) => ({ chip: c, rank: [0, 0, -i] as const })),
  ].sort((a, b) => b.rank[0] - a.rank[0] || b.rank[1] - a.rank[1] || b.rank[2] - a.rank[2])
  const gatedKeys = ws.components.filter((c) => c.gated)
  let counterArgument: string
  if (contra.length > 0) counterArgument = `${contra[0].chip.label} — ${contra[0].chip.value}`
  else if (backtest.status === 'failed') counterArgument = `No signal contradicts it, but the engine's own record is not significant — ${backtest.text}`
  else if (gatedKeys.length > 0) counterArgument = `No live signal contradicts it, but ${gatedKeys.length} of ${KEYS.length} signals are gated (${gatedKeys.map((c) => c.key).join(', ')}): ${gatedKeys[0].gateReason}`
  else counterArgument = 'No signal contradicts it: every weighted signal agrees with the action or is neutral'

  // The sentence (Blueprint D:403's example).
  const mon = `${monthLabel(g.month)} ${lineWord(line)} (M+${lead})`
  const words = choice.instrument ? INSTRUMENT_WORDS[choice.instrument] : null
  const trancheText = tonnes > 0 ? `in ${count} tranche${count === 1 ? '' : 's'} over ${count * TRANCHE_CADENCE_DAYS} days${clipped.blackout ? ` starting after ${input.release?.label ?? 'the release'} (from ${clipped.trancheStart})` : ''}` : ''
  const cur = `${pctWord(current * 100)} % of P50`
  const noInstrument = `Wait on ${mon}: the ${bucket} band allows none of the instruments the engine proposes (allowed: ${(band?.allowedInstruments ?? []).join(', ') || 'none'})`
  let head: string
  switch (rule) {
    case 'buy':
      head = words ? `Buy ${tt(tonnes)} t of ${mon} ${words.via} now${words.fix} ${trancheText}` : noInstrument
      break
    case 'layer':
      head = words ? `Layer in ${tt(tonnes)} t of ${mon} ${words.via}${words.fix} ${trancheText}` : noInstrument
      break
    case 'wait_topup':
      head = words ? `Wait on ${mon} but top up ${tt(tonnes)} t to the minimum ${words.via}${words.fix} ${trancheText}` : noInstrument
      break
    case 'wait_signals':
      head = `Wait on ${mon}: the signals lean against buying (score ${fmtSigned(ws.S)}) and cover sits at or above the minimum (${cur})`
      break
    case 'covered':
      head = `Wait on ${mon}: covered to target (${cur}, target ${pctWord(g.target! * 100)} %)`
      break
    case 'max':
      head = `Hold the minimum on ${mon}: cover is at or above the maximum (${cur}, max ${pctWord(pctOf.max)} %)`
      break
    case 'value':
      head = `Hold the minimum on ${mon}: value sits at or above the ${ordinal(thresholds.restrictPct * 100)} percentile and cover is at or above target (${cur}, target ${pctWord(g.target! * 100)} %)`
      break
    case 'no_instrument':
      head = noInstrument
      break
    default: {
      const binding = clipped.clips.filter(isBinding).map((c) => c.rule)
      head = `Wait on ${mon}: the policy clips take the proposed ${tt(raw)} t to 0 (${[...binding, ...(clipped.belowFloorT != null ? ['the materiality floor'] : [])].join(', ')})`
    }
  }
  const saving = backtest.saving ? `expected saving vs ratable ${php(backtest.saving.mean)} (CI ${fmtSigned(backtest.saving.ciLo, 0)}…${fmtSigned(backtest.saving.ciHi, 0)}, n=${backtest.saving.n})` : `no expected saving vs ratable (${lowerFirst(backtest.text)})`
  const worst = backtest.worst12m != null ? `; worst case ${php(backtest.worst12m)}` : ''
  const text = `${head}; confidence ${confidence}; ${saving}${worst}.`

  const gatedNote = gatedKeys.length ? `; gated: ${gatedKeys.map((c) => c.key).join(', ')}` : ''
  const allNotes = [`S ${fmtSigned(ws.S)} over Σw ${fmtNum(ws.sumW, 1)}${ws.total == null ? '' : ` (total ${fmtSigned(ws.total)})`}${gatedNote}`, ...choice.notes, ...notes]
  const provenance: Provenance = { source: input.source ?? `strategy engine (server/procurement/strategy/recommend.ts): coverage ladder v${input.policyVersion} and the window signals`, asOf, modeled: true, note: allNotes.join(' · ') }

  const recommendation: RecommendationInput = {
    commodity: line,
    asOf,
    deliveryMonth: g.month,
    action,
    tonnes,
    tonnesRange: range,
    instrument,
    tranches,
    confidence,
    expectedSavingVsRatablePhpPerT: backtest.saving,
    worstCasePhpPerT: backtest.worst12m,
    validation,
    evidence,
    counterArgument,
    agreementScore,
    clips: clipped.clips,
    coverage: { current: pctOf.current, target: pctOf.target, min: pctOf.min, max: pctOf.max, p10Cap: pctOf.p10Cap },
    policyVersion: input.policyVersion,
    text,
    modeled: true,
    provenance,
    horizon: signals.forecast.h,
    score: ws.S,
    lead,
    requiredTier: clipped.requiredTier,
  }
  return {
    ok: true,
    recommendation,
    detail: {
      ...ws,
      direction,
      rule,
      proposed,
      candidate: choice.instrument,
      instrumentNotes: choice.notes,
      callWanted,
      ladder: clipped.ladder,
      notional,
      notionalPhp: clipped.notionalPhp,
      notionalUsd: clipped.notionalUsd,
      policyBreach: clipped.policyBreach,
      trancheStart: clipped.trancheStart,
      blackout: clipped.blackout,
      supporting,
    },
  }
}
