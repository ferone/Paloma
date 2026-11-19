// Strategy run of the Commodity Procurement module (Stage 9, S9-2 part 2; decisions 4, 9, 15, 16, 17, 20
// and section 5a of data/scratch/stage9/facts.md): runStrategy() turns the signals, the coverage ladder
// and the policy into twelve stored recommendations per line, the CFaR before and after them, the
// procurement:strategy artifact and the two value-trigger alerts. Decisions a reader must know:
// - One run per line, through the strategy repository: createStrategyRun → insertRecommendations
//   (the ladder months M0..M11 from the as-of month) → completeStrategyRun, the last two in one
//   transaction; a throw rolls them back and failStrategyRun marks the run failed OUTSIDE it. A line
//   that fails never stops the others. A month the ladder cannot judge (no requirement, no band) is not
//   stored — the run summary lists it with its reason (ethanol, without requirements, stores none).
// - Deterministic for a given as-of and store: nothing reads the clock but the future-as-of guard
//   (`today`). The release blackout is judged over the WHOLE as-of day: a verified WASDE due during it
//   (an intraday run on the release day) or within 24 h after its end (the daily job runs after the
//   close: the next day's tranches) holds the tranches until the day after the release. The CFaR is
//   seeded (DEFAULT_SEED 20261108) with the same path count before and after.
// - A future as-of is refused (StrategyAsOfError): a succeeded run dated in the future would stay the
//   line's latest and make every later run stale for the seam. A PAST as-of is allowed, but it is not
//   point-in-time for the book: the ladder, the subjects awaiting approval, the fixations and the line's
//   latest strategy backtest are read as they stand at run time (the manifest says so); and such a run
//   never touches the live value triggers unless it is the line's latest run (below).
// - The coverage ladders are laddered ONCE for every line (coverageFor({ asOf })), so a one-line run
//   reads exactly what an all-line run reads. Decision 20: the tonnes of the line's subjects in state
//   submitted are counted as covered before the action rule, each exactly as the ladder will count it
//   once approved — a fixed, basis or to-be-fixed contract its quantity in its delivery month (an index
//   contract nothing: the ladder never prices one), a BUY commodity hedge linkedMonths share × lots × lot
//   tonnes × delta (a sell or an FX leg nothing) — and the card carries the "Awaiting approval" chip, so
//   a run the day after a submit never recommends the same tonnes twice. Extended to the approved side:
//   the ladder prices a counted basis or to-be-fixed contract only through its fixations, so its UNFIXED
//   tonnes are counted as covered too (the "On basis, futures not fixed" chip): an approved CFR basis
//   contract whose futures are not fixed yet is never bought again. Both enter the gap through
//   coverageGapAt(cell, ladder + awaiting + unfixed, awaiting, unfixed), so the coverage chip says both
//   ('…, N t awaiting approval counted, N t on basis unfixed counted': 5b B5). The CFaR counts neither
//   (the ladder's approved price protection only).
// - Signals: the U2 readers at the as-of with the run's policy version; the forecast cell per month
//   at the origin-based h (decision 1); the substitution chip for corn and feed wheat from one read per
//   run; the line's OWN latest strategy backtest WITH results for validation, expected saving and worst
//   case (5b B3: a newer run without results is said beside the validation; 5a: sugar, molasses, ethanol
//   and malt state why they have none). 5b B1: an SRA-regulated line (sugar, molasses) never acts on a
//   world price — its value, carry and COT are gated with REGULATED_WORLD_PRICE_REASON (regulatedGate),
//   once, before anything reads them, and so are its seasonal windows (ICE No. 11's SB.out) and its
//   forecast tilt (the ICE No. 11 fan): B1's headline and "its cards follow the coverage gap" hold only
//   with every world-price component gated (the windows and the forecast's own reading stay shown). Feed
//   wheat keeps its ZW signals (ZW prices its landed cost). The sizing price of the authority rule is the coverage
//   reference of the month (coverage.ts referenceUsdTFor: the budget known at the as-of,
//   else the landed strip at the budget origin, USD/t) at the governance FX (fx.ts governanceFx: the
//   budget rate) — the tier governance would name; governance re-sizes the drafted subject at submit.
//   A wait's call is priced through optionOverlayFor (decision 4), its notes kept, sized on its delta in
//   whole lots within the band max (5b B2, recommend.ts) and judged on the line's hedge ceiling against
//   the cell's derivativeT as governance judges it (policy.ts). The band max of a call is cumulative:
//   the month's held calls (heldCallsByMonth: bought calls submitted, or approved and open on the ladder)
//   count at their full notional against it, so successive runs never pile call tonnes past it. What
//   each stored card was sized on (ladder, price, rate, notional, breach, cover, delta) is kept in the
//   summary's `sizing`, the held calls in `heldCalls`.
// - CFaR (decision 4): simulateGroup (jobs.ts) over the LINE's ladder alone, the exposure's marks of
//   every root, the run's seed and paths; "after" adds each month's recommended COVER to its
//   price-protected tonnes (5b B2: a call at delta × its tonnes, as the ladder will count it; the
//   netting of a submitted call is delta-adjusted the same way). simulateGroup is imported at call
//   time: jobs.ts registers this job and imports this file, so a static import would be a module
//   cycle. Stored in the run summary
//   (StrategyRunSummary.cfar, the 'before' CFaR95 beside it), never re-simulated on a read.
// - The artifact is rebuilt from the latest succeeded recommend run of EVERY line (a one-line run never
//   erases the other assets): per asset the first recommendation with tonnes or a binding clip across
//   its lines, else the first month; cfar95Php the sum of its lines' 'before' CFaR95 (a line with nothing
//   to simulate adds nothing; one that could not be simulated, or has no run, makes it null). Its asOf is
//   the newest as-of among its entries (a backdated run never moves it back), the run's without entries.
// - Value triggers (decision 17): per line, value_trigger_buy at or below the buy percentile and
//   value_trigger_restrict at or above the restrict one, key '<kind>:<line>:', the book's tag; every
//   other open row of those two kinds for the line is resolved (openAlerts + resolveAlert, line by line:
//   never another line's, never another kind). A SCORED value only: malt's cash proxy (stance null) and
//   an SRA-regulated line's B1-gated ICE No. 11 value never alert — the sync still runs on the gated value,
//   so an open trigger of such a line is resolved — while feed wheat alerts on its ZW proxy. Only the
//   line's LATEST run syncs them (latestStrategyRun after the commit): a backdated run leaves the live
//   alerts as they are, and says so (StrategyLineResult.triggersNotSynced, the job summary), as it does
//   when the sync throws (the line's run stays succeeded).
import { z } from 'zod'
import type { JobContext } from '../../jobs/registry.js'
import {
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  commoditiesForAsset,
  commoditySchema,
  isCalendarDate,
  isFxHedge,
  isoDateSchema,
  lotTonnes,
  monthOf,
  monthsAhead,
  type AlertKind,
  type ApprovalLadder,
  type Contract,
  type CoverageCell,
  type CoverageLadder,
  type CoverageResponse,
  type ExposureView,
  type Fixation,
  type Hedge,
  type HedgeRoot,
  type Persona,
  type ProcCommodityId,
  type ProcPolicyVersion,
} from '../../../shared/procurement.js'
import { ARTIFACTS, type ProcurementStrategyLite } from '../../../shared/artifacts.js'
import type { CfarSide, CfarView, WindowCalendarView } from '../../../shared/procurement-views.js'
import { SIGNAL_WEIGHTS, type BuyWindow, type CarryRead, type EvidenceChip, type RecommendationAction, type RecommendationHedge, type SignalKey } from '../../../shared/procurement/strategy.js'
import { writeArtifact } from '../../db/repo.js'
import { bookTag } from '../alerts.js'
import { coverageFor, referenceUsdTFor, type ReferencePrices } from '../coverage.js'
import { trackedReleaseState } from '../data/calendar.js'
import { exposureView } from '../exposure.js'
import { governanceFx } from '../fx.js'
import type { GovernanceFx } from '../governance.js'
import { currentPolicy, ensureProcurement, listContracts, listFixations, listHedges, openAlerts, raiseAlert, resolveAlert, withTransaction, type ProcTag } from '../repo.js'
import { DEFAULT_PATHS, DEFAULT_SEED, MAX_PATHS, MIN_PATHS, estimateFactors, type CfarSimulation, type FactorEstimate } from '../risk.js'
import { backtestLineOf } from './backtest/paths.js'
import { readCarrySignal, type CarrySignal } from './carry.js'
import { readCotSignal, type CotSignal } from './cot.js'
import { STRATEGY_MONTHS, coverageGapAt } from './coverage.js'
import { optionOverlayFor } from './options.js'
import { compareStructures, hedgeBlock, structureWanted } from './structure.js'
import { MIN_TONNES, isBinding, type HeldCalls, type ReleaseBlackout } from './policy.js'
import { recommend, strategyBacktestRead, windowScore, type AwaitingSubject, type BacktestAttemptRead, type BacktestRead, type RecommendInput, type RecommendSignals, type UnfixedBasis } from './recommend.js'
import { completeStrategyRun, createStrategyRun, failStrategyRun, insertRecommendations, latestRecommendations, latestStrategyBacktests, latestStrategyRun, type RecommendationInput, type StoredRecommendation } from './repo.js'
import { readSeasonalSignal, type SeasonalRead, type SeasonalSignal } from './seasonal.js'
import { endOfAsOf, fmtNum, forecastSignal, monthLabel, ordinal, readForecastContext, type ForecastSignal, type SignalComponent } from './skillGate.js'
import { readSubstitution, substitutionChip, type SubstitutionRead } from './substitution.js'
import { readValueSignal, type ValueSignal } from './value.js'

/** The job that runs the strategy (jobs.ts registers it: Stage 9 decision 18). */
export const JOB_STRATEGY = 'procurement.strategy'
export const STRATEGY_DESCRIPTION = 'Daily strategy run: up to twelve recommendations per line (M0..M11; a month without a requirement is skipped) clipped by policy, CFaR before and after them, the procurement:strategy artifact and the value-trigger alerts (params asOf, line, paths)'
/** What fills a line without a run (decision 16's sentence). */
export const STRATEGY_RUN_FIX = 'run procurement.strategy (Data Center → Jobs) or npm run proc:strategy'
/** What fills a line without a strategy backtest (decision 18). */
export const STRATEGY_BACKTEST_FIX = 'run npm run proc:backtest -- kind=strategy or npm run proc:strategy -- backtest=yes (the Data Center’s Run now starts the price-forecast backtest, procurement.backtest’s default kind)'
/** The validation chip of a line whose strategy backtest has not run yet (decision 2). */
export const NO_STRATEGY_BACKTEST = 'No strategy backtest yet'
/** Sugar's explicit state (5a). */
export const SUGAR_NO_BACKTEST = 'No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only)'
/** The two kinds this run raises and resolves (decision 17); alerts.ts owns every other kind. */
export const VALUE_TRIGGER_KINDS = ['value_trigger_buy', 'value_trigger_restrict'] as const satisfies readonly AlertKind[]
export type ValueTriggerKind = (typeof VALUE_TRIGGER_KINDS)[number]

/** procurement.strategy params (every key optional: the scheduler passes none). */
export const strategyJobParamsSchema = z.strictObject({
  /** The as-of, a calendar date (UTC today when omitted); a future one is refused when the run starts. */
  asOf: isoDateSchema.optional(),
  /** One line; every line when omitted. */
  line: commoditySchema.optional(),
  /** Simulation paths of the CFaR (the engine's default when omitted). */
  paths: z.number().int().min(MIN_PATHS).max(MAX_PATHS).optional(),
})
export type StrategyJobParams = z.input<typeof strategyJobParamsSchema>

/** A refused as-of (malformed, or after today): a 400 for the router, a message for the CLI. */
export class StrategyAsOfError extends Error {
  override name = 'StrategyAsOfError'
}

const todayUtc = (): string => new Date().toISOString().slice(0, 10)
const NOOP: JobContext = { progress() {}, log() {}, runId: null }

/** The as-of of a run: a calendar date, never after `today` (header). PURE. */
export function assertStrategyAsOf(asOf: string, today: string): string {
  if (typeof asOf !== 'string' || !isCalendarDate(asOf)) throw new StrategyAsOfError(`as-of must be a calendar date YYYY-MM-DD (got ${JSON.stringify(asOf)})`)
  if (asOf > today) throw new StrategyAsOfError(`as-of ${asOf} is in the future (today is ${today}): a run dated in the future would stay the latest and make every later run stale for the seam`)
  return asOf
}

/** Why a line has no strategy backtest to read (decision 2, 5a). PURE. */
export function noBacktestReason(line: ProcCommodityId): string {
  if (line === 'sugar') return SUGAR_NO_BACKTEST
  const b = backtestLineOf(line)
  return b.line == null ? b.reason : NO_STRATEGY_BACKTEST
}

// ---------------------------------------------------------------------------
// 5b B1: regulated lines never act on a world price
// ---------------------------------------------------------------------------

/** Why an SRA-regulated line's world-price components (value, carry, COT, the seasonal windows, the forecast tilt) are gated (5b B1, frozen wording). */
export const REGULATED_WORLD_PRICE_REASON = 'ICE No. 11 is a world reference for an SRA-regulated line: it never drives a regulated purchase'

/** What B1 gates on a regulated line, as the run manifest says it. */
const REGULATED_COMPONENTS_TEXT = 'value, seasonal, forecast, carry and COT'

/** An SRA-regulated line (priceBasis 'regulated': sugar, molasses), whose world-price components never score (5b B1). Feed wheat is not one: ZW prices its landed cost. PURE. */
export function isRegulatedLine(line: ProcCommodityId): boolean {
  return PROC_COMMODITIES[line].priceBasis === 'regulated'
}

/** A B1-gated chip: a reading the reader scored stays shown, never scored; one it had gated says both reasons. */
function regulatedChip(c: Pick<SignalComponent, 'gated' | 'gateReason' | 'chip'>): EvidenceChip {
  if (!c.gated) return { ...c.chip, value: `${c.chip.value} — not scored: ${REGULATED_WORLD_PRICE_REASON}`, stance: 'neutral' }
  return { ...c.chip, value: `Not judged: ${REGULATED_WORLD_PRICE_REASON}${c.gateReason ? ` (${c.gateReason})` : ''}`, stance: 'absent' }
}

/**
 * The forecast's B1 chip in decision 2's shape (no forecast tilt: the reason in the label, stance
 * absent): a tilt the reader allowed stays on the value, not scored; a cell the reader had gated keeps its
 * value and its own reason.
 */
function regulatedForecastChip(c: ForecastSignal): EvidenceChip {
  return { ...c.chip, label: `No forecast tilt: ${REGULATED_WORLD_PRICE_REASON}`, value: `${c.chip.value} — ${c.gated ? (c.gateReason ?? 'no forecast cell') : 'not scored'}`, stance: 'absent' }
}

/** The components an SRA-regulated line gates (5b B1): every one that reads the ICE No. 11 world price. */
export type RegulatedComponent = ValueSignal | CarrySignal | CotSignal | SeasonalSignal | ForecastSignal

/** The B1 gate of one component (regulatedGate's body, on the concrete union). PURE. */
function gateRegulated(c: RegulatedComponent): RegulatedComponent {
  const gated = { score: null, gated: true, gateReason: REGULATED_WORLD_PRICE_REASON }
  switch (c.key) {
    case 'value':
      return { ...c, ...gated, chip: regulatedChip(c), stance: null }
    case 'carry':
      return { ...c, ...gated, chip: regulatedChip(c), read: null, verdict: null, instrumentHint: null }
    case 'cot':
      return { ...c, ...gated, chip: regulatedChip(c), stance: null }
    case 'seasonal':
      // The windows (and a SeasonalRead's block) stay: the page still draws them; none counts.
      return { ...c, ...gated, chip: regulatedChip(c), counting: [] }
    case 'forecast':
      // No tilt (decision 2: validation falls back to the line's strategy backtest); the gate status stays the cell's own.
      return { ...c, ...gated, chip: regulatedForecastChip(c), allowed: false, tilt: null, gateStatus: c.allowed ? (c.gate?.status ?? 'untested') : c.gateStatus }
  }
}

/**
 * A component read as the engine uses it (5b B1): unchanged for every line but an SRA-regulated one, whose
 * world-price components are GATED with REGULATED_WORLD_PRICE_REASON — score null (out of S and Σ w);
 * value: no trigger (stance null: no value-trigger alert, no restrict rule); carry: no read, verdict or
 * instrument hint; COT: no stance; seasonal: no counting window (the windows and the block kept); forecast:
 * no tilt (allowed false) — each reading kept on its chip. The cards of a regulated line then follow the
 * coverage gap. PURE.
 */
export function regulatedGate<T extends RegulatedComponent>(line: ProcCommodityId, c: T): T {
  if (!isRegulatedLine(line)) return c
  return gateRegulated(c) as T
}

/**
 * The release blackout of the as-of day's tranches (header): a verified WASDE due during the as-of day
 * (judged at its start) or within 24 h after its end (judged at its end) — the later one when both.
 * Reads the calendar only.
 */
export function releaseBlackoutAt(asOf: string): ReleaseBlackout {
  const start = trackedReleaseState('wasde', `${asOf}T00:00:00Z`)
  const end = trackedReleaseState('wasde', endOfAsOf(asOf))
  const held = [start, end].filter((s) => s.inBlackout && s.next != null).sort((a, b) => (a.next!.releaseAt < b.next!.releaseAt ? 1 : -1))[0]
  if (held) return { inBlackout: true, label: held.next!.label, releaseAt: held.next!.releaseAt }
  return { inBlackout: false, label: end.next?.label ?? null, releaseAt: end.next?.releaseAt ?? null }
}

// ---------------------------------------------------------------------------
// Decision 20: tonnes awaiting approval
// ---------------------------------------------------------------------------

/**
 * The line's subjects in state submitted per delivery month (decision 20), each counted as the ladder
 * will count it once approved (header): a fixed, basis or to-be-fixed contract's quantity in its
 * delivery month (an index contract none: the ladder never prices one); a BUY commodity hedge's
 * linkedMonths share × lots × the root's lot tonnes × its delta in each linked month (a sell hedge
 * never raises cover; FX legs carry no tonnes). Any other status is ignored. PURE.
 */
export function awaitingByMonth(
  contracts: readonly Pick<Contract, 'id' | 'status' | 'deliveryMonth' | 'quantityT' | 'priceType' | 'approvalId'>[],
  hedges: readonly Pick<Hedge, 'id' | 'status' | 'instrument' | 'root' | 'side' | 'lots' | 'delta' | 'linkedMonths' | 'approvalId'>[],
): Map<string, AwaitingSubject[]> {
  const out = new Map<string, AwaitingSubject[]>()
  const add = (month: string, s: AwaitingSubject): void => {
    if (!(s.tonnes > 0) || !Number.isFinite(s.tonnes)) return
    const list = out.get(month) ?? []
    list.push(s)
    out.set(month, list)
  }
  for (const c of contracts) if (c.status === 'submitted' && c.priceType !== 'index') add(c.deliveryMonth, { subjectType: 'contract', subjectId: c.id, approvalId: c.approvalId, tonnes: c.quantityT })
  for (const h of hedges) {
    if (h.status !== 'submitted' || h.side !== 'buy' || isFxHedge(h) || !(h.lots > 0)) continue
    const perLot = lotTonnes(h.root)
    for (const m of h.linkedMonths) add(m.month, { subjectType: 'hedge', subjectId: h.id, approvalId: h.approvalId, tonnes: m.share * h.lots * perLot * h.delta })
  }
  return out
}

/**
 * The unfixed tonnes of the counted basis and to-be-fixed contracts per month (header): for each cell,
 * the contracts the ladder counted there (CoverageCell.contractIds) priced 'basis' or 'tbf', their
 * quantity less what their fixations price (never below 0). PURE.
 */
export function unfixedBasisByMonth(
  cells: readonly Pick<CoverageCell, 'month' | 'contractIds'>[],
  contracts: readonly Pick<Contract, 'id' | 'priceType' | 'quantityT'>[],
  fixations: readonly Pick<Fixation, 'contractId' | 'tonnes'>[],
): Map<string, UnfixedBasis[]> {
  const byId = new Map(contracts.map((c) => [c.id, c]))
  const fixed = new Map<string, number>()
  for (const f of fixations) fixed.set(f.contractId, (fixed.get(f.contractId) ?? 0) + Math.max(0, Number.isFinite(f.tonnes) ? f.tonnes : 0))
  const out = new Map<string, UnfixedBasis[]>()
  for (const cell of cells) {
    const list: UnfixedBasis[] = []
    for (const id of cell.contractIds) {
      const c = byId.get(id)
      if (c == null || (c.priceType !== 'basis' && c.priceType !== 'tbf')) continue
      const q = Number.isFinite(c.quantityT) ? Math.max(0, c.quantityT) : 0
      const tonnes = q - Math.min(q, fixed.get(id) ?? 0)
      if (tonnes > 0) list.push({ contractId: id, tonnes })
    }
    if (list.length) out.set(cell.month, list)
  }
  return out
}

/** A month's held calls with the hedges behind them (heldCallsByMonth). */
export interface HeldCallsMonth extends HeldCalls {
  hedgeIds: string[]
}

/**
 * The line's held calls per month (header, 5b B2 cumulative): the bought commodity option calls whose
 * cover the gap already counts — submitted ones in every linked month (decision 20's netting), approved
 * and open ones in the months whose ladder cell counted them (CoverageCell.hedgeIds) — each with its
 * full notional (linked share × lots × the root's lot tonnes) and that notional × its delta (the cover
 * counted). A sell, an FX leg, futures and puts are not held calls. PURE.
 */
export function heldCallsByMonth(
  cells: readonly Pick<CoverageCell, 'month' | 'hedgeIds'>[],
  hedges: readonly Pick<Hedge, 'id' | 'status' | 'instrument' | 'root' | 'side' | 'lots' | 'delta' | 'linkedMonths'>[],
): Map<string, HeldCallsMonth> {
  const counted = new Map(cells.map((c) => [c.month, new Set(c.hedgeIds)]))
  const out = new Map<string, HeldCallsMonth>()
  for (const h of hedges) {
    if (h.instrument !== 'option_call' || h.side !== 'buy' || isFxHedge(h) || !(h.lots > 0) || !Number.isFinite(h.lots)) continue
    const onLadder = h.status === 'approved' || h.status === 'open'
    if (h.status !== 'submitted' && !onLadder) continue
    const perLot = lotTonnes(h.root)
    // A call's delta lies in [0, 1]; a stored value outside it (bad data) is clamped, never a throw that fails the line.
    const delta = Number.isFinite(h.delta) ? Math.min(1, Math.max(0, h.delta)) : 0
    for (const m of h.linkedMonths) {
      if (!(m.share > 0) || !Number.isFinite(m.share)) continue
      if (onLadder && !(counted.get(m.month)?.has(h.id) ?? false)) continue
      const notionalT = m.share * h.lots * perLot
      const cur = out.get(m.month) ?? { notionalT: 0, coverT: 0, hedgeIds: [] }
      cur.notionalT += notionalT
      cur.coverT += notionalT * delta
      if (!cur.hedgeIds.includes(h.id)) cur.hedgeIds.push(h.id)
      out.set(m.month, cur)
    }
  }
  return out
}

const sumT = (subjects: readonly { tonnes: number }[] | undefined): number => (subjects ?? []).reduce((s, x) => s + x.tonnes, 0)

// ---------------------------------------------------------------------------
// Decision 17: value-trigger alerts
// ---------------------------------------------------------------------------

/** The dedupe key of a value trigger (alerts.ts's '<kind>:<line>:<third>' shape, no month). */
export const valueTriggerKey = (kind: ValueTriggerKind, line: ProcCommodityId): string => `${kind}:${line}:`

/** The value fields a trigger reads. */
export type ValueTriggerRead = Pick<ValueSignal, 'stance' | 'pct' | 'thresholds' | 'current' | 'window' | 'gated'>

/** The trigger a line's value fires (a scored value at or beyond a threshold), or null. PURE. */
export function valueTriggerFiring(line: ProcCommodityId, value: ValueTriggerRead, asOf: string): { kind: ValueTriggerKind; dedupeKey: string; message: string; payload: Record<string, unknown> } | null {
  if (value.gated || value.pct == null || (value.stance !== 'buy' && value.stance !== 'restrict')) return null
  const kind: ValueTriggerKind = value.stance === 'buy' ? 'value_trigger_buy' : 'value_trigger_restrict'
  const cur = value.current
  const where = `${cur ? `${cur.label} ${fmtNum(cur.price, 2)} USD/t on ${cur.date}` : 'the current price'} sits at the ${ordinal(value.pct * 100)} percentile of ${value.window ? `the ${value.window.months} months ${value.window.from} → ${value.window.to}` : '4 years'} in real terms`
  const rule = kind === 'value_trigger_buy' ? `at or below the ${ordinal(value.thresholds.buyPct * 100)}: cover may go to the band maximum` : `at or above the ${ordinal(value.thresholds.restrictPct * 100)}: hold cover at the band minimum and prefer calls`
  return {
    kind,
    dedupeKey: valueTriggerKey(kind, line),
    message: `${PROC_COMMODITIES[line].label}: ${where} — ${rule} (value trigger, as of ${asOf})`,
    payload: { asOf, pct: value.pct, stance: value.stance, thresholds: value.thresholds, current: cur, window: value.window },
  }
}

/**
 * Raise the line's firing value trigger (the book's tag) and resolve every other open value trigger of
 * the line (header). Returns the kind firing, whether a new row was created and how many were resolved.
 */
export function syncValueTriggers(line: ProcCommodityId, value: ValueTriggerRead, opts: { asOf: string; tag: ProcTag; runId?: number | null }): { firing: ValueTriggerKind | null; created: boolean; resolved: number } {
  const f = valueTriggerFiring(line, value, opts.asOf)
  return withTransaction(() => {
    let created = false
    if (f) {
      const before = new Set(openAlerts({ commodity: line, kind: f.kind }).map((a) => a.id))
      const row = raiseAlert({ kind: f.kind, severity: 'watch', commodity: line, month: null, dedupeKey: f.dedupeKey, message: f.message, payload: { ...f.payload, runId: opts.runId ?? null }, tag: opts.tag })
      created = !before.has(row.id)
    }
    let resolved = 0
    for (const kind of VALUE_TRIGGER_KINDS) {
      for (const a of openAlerts({ commodity: line, kind })) {
        if (f && a.dedupeKey === f.dedupeKey) continue
        resolveAlert(a.id)
        resolved++
      }
    }
    return { firing: f?.kind ?? null, created, resolved }
  })
}

// ---------------------------------------------------------------------------
// The run summary (proc_strategy_runs.summary of a recommend run)
// ---------------------------------------------------------------------------

/** What a recommend run stores in its summary: what the views read without recomputing (U7). */
export interface StrategyRunSummary {
  line: ProcCommodityId
  asOf: string
  policyVersion: number
  /** The ladder months M0..M11 of the run. */
  months: string[]
  recommendations: number
  /** Months not stored, with the reason (no requirement, no band). */
  skipped: { month: string; reason: string }[]
  byAction: Record<RecommendationAction, number>
  /** Σ recommended tonnes, each card in its own instrument's tonnes (a call's: its notional, whole lots — 5b B2). */
  tonnes: number
  /** Σ the cover those tonnes add on the ladder (a call at delta × its tonnes, 5b B2): what the 'after' CFaR adds. Optional for readers of runs stored before B2. */
  coverT?: number
  /** The first recommendation with tonnes or a binding clip, else the first month; null without rows (its tonnes the card's own: a call's notional). */
  headline: { recommendationId: number; deliveryMonth: string; action: RecommendationAction; tonnes: number } | null
  /** The window calendar of the line over the twelve months (frozen WindowCalendarView). */
  calendar: WindowCalendarView
  /** The line's carry read (StrategyView.carry); null when carry is gated. */
  carry: CarryRead | null
  /** The seasonal windows (BuyWindow, oos = the instrument walk-forward). */
  windows: BuyWindow[]
  /** Decision 20: tonnes awaiting approval per month and the approvals. */
  awaiting: { month: string; tonnes: number; approvalIds: number[] }[]
  /** The counted basis and to-be-fixed contracts' unfixed tonnes per month, counted as covered (header). */
  unfixedBasis: { month: string; tonnes: number; contractIds: string[] }[]
  /** The held calls per month (heldCallsByMonth): their full notional and the cover counted, at full notional against a new call's band max (5b B2, cumulative). Optional for runs stored before. */
  heldCalls?: { month: string; notionalT: number; coverT: number; hedgeIds: string[] }[]
  /**
   * What each stored card's requiredTier was sized on (finding: the seam and the views read it, never
   * recompute it): the ladder, the sizing price and rate (a call's: its forward), the notional of the
   * final tonnes and the policy breach it routes on; one entry per stored recommendation, month order.
   */
  sizing: {
    month: string
    ladder: ApprovalLadder
    requiredTier: Persona
    priceUsdT: number | null
    usdPhp: number | null
    label: string
    notionalPhp: number | null
    notionalUsd: number | null
    policyBreach: string | null
    /** The card's cover on the ladder (5b B2: a call's delta × its tonnes; else its tonnes). Optional for runs stored before B2. */
    coverT?: number
    /** A call's Black-76 delta (5b B2); null for a physical card. Optional for runs stored before B2. */
    delta?: number | null
  }[]
  /** The line's strategy-backtest read (decision 2); latestAttempt: a newer run without results, said beside it (5b B3; optional for runs stored before B3). */
  validation: { status: BacktestRead['status']; text: string; backtestRunId: number | null; latestAttempt?: BacktestAttemptRead | null }
  value: { pct: number | null; stance: ValueSignal['stance']; gated: boolean; gateReason: string | null }
  forecast: { backtestRunId: number | null; liveOrigin: string | null; unavailable: string | null }
  release: ReleaseBlackout
  /** The Strategy page's CFaR of the line (before / after); null when it could not be simulated or had nothing to simulate. */
  cfar: CfarView | null
  cfarState: 'ok' | 'empty' | 'unavailable'
  cfarNote: string | null
  /** The 'before' CFaR95 (the artifact's figure); null unless cfarState is 'ok'. */
  cfar95Php: number | null
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface RunStrategyOptions {
  /** The as-of (default UTC today); never after `today`. */
  asOf?: string
  /** One line; every line (PROC_COMMODITY_IDS) when omitted. */
  line?: ProcCommodityId
  /** Simulation paths of the CFaR (default DEFAULT_PATHS). */
  paths?: number
  /** Seed of the CFaR (default DEFAULT_SEED 20261108). */
  seed?: number
  /** Tag of the runs and alerts (default the book's: alerts.ts bookTag). */
  tag?: ProcTag
  /** The clock's date for the future guard (default UTC today; tests pin it). */
  today?: string
}

export interface StrategyLineResult {
  line: ProcCommodityId
  status: 'succeeded' | 'failed'
  runId: number | null
  recommendations: number
  tonnes: number
  /** The value trigger firing after the run (null when none or failed). */
  trigger: ValueTriggerKind | null
  /** A value-trigger row was created by this run (an open one is refreshed in place). */
  triggerCreated: boolean
  /** Open value-trigger rows of the line this run resolved. */
  triggersResolved: number
  /** Why this succeeded run left the line's value triggers as they were (an older as-of than the line's latest run, or the sync's error); null when it synced them (or failed). */
  triggersNotSynced: string | null
  message: string
}

export interface StrategyRunResult {
  asOf: string
  lines: StrategyLineResult[]
  artifact: ProcurementStrategyLite
  alerts: { raised: number; resolved: number }
  /** One line for the job registry. */
  summary: string
}

type SimulateGroup = (typeof import('../jobs.js'))['simulateGroup']
type GroupRun = ReturnType<SimulateGroup>

interface Shared {
  asOf: string
  policy: ProcPolicyVersion
  tag: ProcTag
  coverage: CoverageResponse
  exposure: ExposureView
  fx: GovernanceFx
  release: ReleaseBlackout
  paths: number
  seed: number
  simulateGroup: SimulateGroup
  substitution: () => SubstitutionRead
  factors: () => FactorEstimate
}

const once = <T>(fn: () => T): (() => T) => {
  let done = false
  let v: T
  return () => {
    if (!done) {
      v = fn()
      done = true
    }
    return v
  }
}

const CAL_LABEL: Record<SignalKey, string> = { value: 'Value (inflation-adjusted percentile)', seasonal: 'Seasonal window', forecast: 'Validated model tilt', carry: 'Carry (curve vs physical carry)', cot: 'Positioning (COT)' }

/** The window calendar of a line (frozen WindowCalendarView): constant components repeated, the forecast per month, the total S ÷ Σ w (null when Σ w = 0). PURE. */
export function windowCalendar(months: readonly string[], s: { value: RecommendSignals['value']; seasonal: RecommendSignals['seasonal']; carry: RecommendSignals['carry']; cot: RecommendSignals['cot'] }, forecasts: readonly RecommendSignals['forecast'][]): WindowCalendarView {
  const constant = { value: s.value, seasonal: s.seasonal, carry: s.carry, cot: s.cot }
  const components = (Object.keys(SIGNAL_WEIGHTS) as SignalKey[]).map((key) => {
    if (key === 'forecast') {
      const scores = forecasts.map((f) => (f.gated || f.score == null ? null : f.score))
      const gatedReasons = forecasts.map((f, i) => ({ month: months[i], reason: f.gated || f.score == null ? (f.gateReason ?? 'no forecast cell') : null }))
      const distinct = [...new Set(gatedReasons.flatMap((r) => (r.reason == null ? [] : [r.reason])))]
      const gateReason = distinct.length === 0 ? null : distinct.length === 1 ? distinct[0] : gatedReasons.flatMap((r) => (r.reason == null ? [] : [`${monthLabel(r.month)}: ${r.reason}`])).join(' · ')
      return { key, label: CAL_LABEL[key], weight: SIGNAL_WEIGHTS[key], scores, gated: scores.every((x) => x == null), gateReason }
    }
    const c = constant[key]
    const live = !c.gated && c.score != null
    return { key, label: CAL_LABEL[key], weight: SIGNAL_WEIGHTS[key], scores: months.map(() => (live ? c.score : null)), gated: !live, gateReason: live ? null : (c.gateReason ?? `${key}: no score`) }
  })
  const total = forecasts.map((f) => windowScore([s.value, s.seasonal, f, s.carry, s.cot]).total)
  return { months: [...months], components, total }
}

const cfarSide = (r: CfarSimulation): CfarSide => ({ expectedPhp: r.expectedCostPhp, p5Php: r.p05Php, p50Php: r.p50Php, p95Php: r.p95Php, cfar95Php: r.cfar95Php, pOverBudget: r.budgetAtRisk })

/** The coverage response of one line, its cells' price-protected tonnes raised by `add` (the 'after' side). */
function lineCoverage(coverage: CoverageResponse, ladder: CoverageLadder, add?: ReadonlyMap<string, number>): CoverageResponse {
  const cells: CoverageCell[] = add ? ladder.cells.map((c) => (add.has(c.month) ? { ...c, priceProtectedT: c.priceProtectedT + add.get(c.month)! } : c)) : ladder.cells
  return { ...coverage, ladders: [{ ...ladder, cells }] }
}

/** A card's cover on the 'after' side: its month's tonnes as the ladder will count them, and an option card's legs (Stage 7). */
interface LineCover {
  month: string
  coverT: number
  options?: Hedge[]
}

/**
 * The legs of an option card as the hedges the seam would book (status approved, linked to the card's month), for the
 * 'after' side's payoff pricing: whole lots of the card's tonnes on the covering contract, each leg's strike, premium
 * and delta from the hedge block. PURE.
 */
export function cardOptionHedges(line: ProcCommodityId, month: string, tonnes: number, hedge: RecommendationHedge, underlying: { root: HedgeRoot; contractMonth: string; priceQuote: number }): Hedge[] {
  const lots = Math.round(tonnes / lotTonnes(underlying.root))
  if (!(lots > 0)) return []
  return hedge.legs.map((l, i) => ({
    id: `CARD-${line}-${month}-${i}`,
    entityId: null,
    commodity: line,
    instrument: l.kind === 'call' ? 'option_call' : 'option_put',
    root: underlying.root,
    contractMonth: underlying.contractMonth,
    side: l.side,
    lots,
    notionalUsd: null,
    price: underlying.priceQuote,
    strike: l.strikeQuote,
    premium: l.premiumQuote,
    delta: l.delta,
    deltaSource: 'black76',
    tradeDate: month,
    counterparty: null,
    linkedMonths: [{ month, share: 1 }],
    status: 'approved',
    closePrice: null,
    closeDate: null,
    approvalId: null,
    executedVia: 'SMC',
    hedgeAccounted: false,
    docThresholdMet: null,
    ndfNoPreterminate: true,
    notes: 'strategy card (after side)',
    structureId: hedge.legs.length > 1 ? `CARD-${line}-${month}` : null,
    structureKind: hedge.legs.length > 1 ? 'collar' : null,
    tag: 'live',
  }))
}

/**
 * The CFaR of a line before and after its recommended cards (decision 4), as the Strategy page shows it:
 * 'after' adds each card's COVER to its month's price-protected tonnes (5b B2: a call at delta × its
 * tonnes, as the ladder will count it; a physical card its tonnes).
 */
function lineCfar(sh: Shared, ladder: CoverageLadder, covers: readonly LineCover[]): Pick<StrategyRunSummary, 'cfar' | 'cfarState' | 'cfarNote' | 'cfar95Php'> {
  const before: GroupRun = sh.simulateGroup(lineCoverage(sh.coverage, ladder), sh.exposure, sh.asOf, sh.policy.policy, sh.paths, sh.seed)
  if (before.risk == null) return { cfar: null, cfarState: 'unavailable', cfarNote: before.note, cfar95Php: null }
  if (before.risk.empty) return { cfar: null, cfarState: 'empty', cfarNote: before.note ?? 'nothing to simulate', cfar95Php: null }
  const add = new Map<string, number>()
  for (const c of covers) if (c.coverT > 0) add.set(c.month, (add.get(c.month) ?? 0) + c.coverT)
  // An option card also enters as its legs (Stage 7): the engine releases their delta-counted tonnes and prices the legs at their payoff.
  const options = covers.flatMap((c) => c.options ?? [])
  const afterRun = add.size > 0 ? sh.simulateGroup(lineCoverage(sh.coverage, ladder, add), sh.exposure, sh.asOf, sh.policy.policy, sh.paths, sh.seed, options) : null
  const after = afterRun?.risk && !afterRun.risk.empty ? cfarSide(afterRun.risk) : add.size === 0 ? cfarSide(before.risk) : null
  const r = before.risk
  const cfar: CfarView = {
    horizonMonths: r.horizonMonths,
    before: cfarSide(r),
    after,
    budgetPhp: r.budgetPhp,
    method: `simulateGroup (jobs.ts) → simulateCost: correlated lognormal Monte Carlo of ${PROC_COMMODITIES[ladder.commodity].label}'s open and covered tonnes over ${r.horizonMonths} months, the landed reference curve as the expected path; after = the recommended cover added as price-protected in its months (an option card as its legs, priced at their payoff on each path; ${add.size === 0 ? 'none recommended: after = before' : `${add.size} month${add.size === 1 ? '' : 's'}`}); same seed and paths; tonnes awaiting approval are counted on neither side`,
    nPaths: r.paths,
    seed: r.seed,
    earningsAtRisk: r.earningsAtRisk,
    byCommodity: r.byCommodity,
  }
  return { cfar, cfarState: 'ok', cfarNote: afterRun && afterRun.risk == null ? afterRun.note : null, cfar95Php: r.cfar95Php }
}

/** The label of the authority rule's sizing price of a month (header). */
function referenceLabel(ref: ReferencePrices, month: string): string {
  if (ref.budgetMonths.includes(month)) return 'the budget known at the as-of'
  if (ref.landedMonths.includes(month)) return 'the landed strip at the budget origin'
  return 'coverage reference'
}

interface LineOutput {
  recs: RecommendationInput[]
  summary: Omit<StrategyRunSummary, 'recommendations' | 'headline'>
  manifest: Record<string, unknown>
  value: ValueSignal
}

/** The twelve recommendations of a line, its calendar, CFaR and summary (header). Reads only. */
function computeLine(line: ProcCommodityId, sh: Shared, runId: number): LineOutput {
  const { asOf } = sh
  const p = sh.policy.policy
  const ladder = sh.coverage.ladders.find((l) => l.commodity === line)
  if (!ladder) throw new Error(`no coverage ladder for ${line} as of ${asOf}`)
  const cells = ladder.cells.slice(0, STRATEGY_MONTHS)
  const months = cells.map((c) => c.month)
  const contracts = listContracts({ commodity: line })
  // The hedges whose cover the gap counts: submitted (decision 20) and approved / open (the ladder's).
  const hedges = listHedges({ commodity: line, status: ['submitted', 'approved', 'open'] })
  const awaiting = awaitingByMonth(
    contracts.filter((c) => c.status === 'submitted'),
    hedges.filter((h) => h.status === 'submitted'),
  )
  // 5b B2 (cumulative, header): the held calls count at their full notional against a new call's band max.
  const heldCalls = heldCallsByMonth(cells, hedges)
  const countedIds = [...new Set(cells.flatMap((c) => c.contractIds))]
  const unfixed = unfixedBasisByMonth(cells, contracts, countedIds.length ? listFixations(countedIds) : [])
  // 5b B1: an SRA-regulated line's world-price components are gated here, once (the forecast per month below): S, the calendar, the summary, the chips and the value trigger read these.
  const value = regulatedGate(line, readValueSignal(line, asOf, { policy: p }))
  const seasonal: SeasonalRead = regulatedGate(line, readSeasonalSignal(line, asOf))
  const carry: CarrySignal = regulatedGate(line, readCarrySignal(line, asOf, { policy: p }))
  const cot: CotSignal = regulatedGate(line, readCotSignal(line, asOf))
  const fctx = readForecastContext(line, asOf)
  // 5b B3: the latest backtest WITH results; a newer one without is said beside the validation.
  const btLatest = latestStrategyBacktests(line)
  const backtest = strategyBacktestRead(btLatest ? { run: btLatest.run, results: btLatest.results, latestAttempt: btLatest.latestAttempt ?? null } : null, noBacktestReason(line))
  const reference = referenceUsdTFor(line, months, asOf)
  const sub = line === p.substitution.from || line === p.substitution.to ? sh.substitution() : null
  const recs: RecommendationInput[] = []
  const sizing: StrategyRunSummary['sizing'] = []
  /** Each stored card's cover on the ladder (5b B2: a call's delta × its tonnes): what the 'after' CFaR adds. */
  const covers: LineCover[] = []
  const skipped: { month: string; reason: string }[] = []
  const forecasts: ForecastSignal[] = []
  for (const cell of cells) {
    const forecast = regulatedGate(line, forecastSignal(fctx, cell.month))
    forecasts.push(forecast)
    // Decision 20 (extended, header): the ladder's price protection plus the tonnes awaiting approval and the unfixed basis tonnes (5b B5: both said on the coverage chip).
    const awaitingT = sumT(awaiting.get(cell.month))
    const unfixedT = sumT(unfixed.get(cell.month))
    const gap = coverageGapAt(cell, cell.priceProtectedT + awaitingT + unfixedT, awaitingT, unfixedT)
    const point = sub?.forward.find((x) => x.deliveryMonth === cell.month) ?? null
    const input: RecommendInput = {
      line,
      asOf,
      policyVersion: sh.policy.version,
      policy: p,
      gap,
      bandMaxPct: cell.band?.maxPct ?? null,
      signals: { value, seasonal, forecast, carry, cot },
      awaiting: awaiting.get(cell.month) ?? [],
      unfixedBasis: unfixed.get(cell.month) ?? [],
      derivativeT: cell.derivativeT,
      heldCalls: heldCalls.get(cell.month) ?? null,
      substitution: sub ? substitutionChip(line, point, p.substitution) : null,
      backtest,
      release: sh.release,
      notional: { priceUsdT: reference.byMonth[cell.month] ?? null, usdPhp: sh.fx.usdPhp, label: referenceLabel(reference, cell.month) },
      source: `proc_strategy_runs #${runId} (recommend ${line} as of ${asOf}): coverage ladder v${sh.policy.version} and the window signals`,
    }
    let r = recommend(input)
    // Options program Stage 4 (structure.ts): a month that wants price protection compares a futures lock, a
    // cap-at-budget call and a zero-cost collar on the priced overlay; an option pick decides the month again.
    let hedge: RecommendationHedge | null = null
    let underlying: { root: HedgeRoot; contractMonth: string; priceQuote: number } | null = null
    if (r.ok) {
      const lead = monthsAhead(monthOf(asOf), cell.month)
      const wanted = structureWanted({ line, lead, rule: r.detail.rule, tonnes: r.detail.proposed.tonnes, policy: p, bucket: gap.bucket })
      if (wanted.ok) {
        const overlay = optionOverlayFor(line, cell.month, asOf, { tonnes: r.detail.proposed.tonnes, usdPhp: sh.fx.usdPhp, policy: p, factors: sh.factors() })
        if (overlay.priced) {
          underlying = { root: overlay.root, contractMonth: overlay.contract.month, priceQuote: overlay.forward.quote }
          const compared = compareStructures(overlay, { rule: r.detail.rule, valuePct: value.pct, policy: p, forecast, allowed: wanted.allowed })
          const pick = compared.choice.pick
          if (pick !== 'lock') {
            const again = recommend({ ...input, overlay, structure: pick })
            if (again.ok) r = again
          }
          if (r.ok) {
            const fell = pick !== 'lock' && r.recommendation.instrument !== pick ? (r.detail.instrumentNotes.find((n) => n.startsWith(`no ${pick}`)) ?? null) : null
            hedge = hedgeBlock(compared, { instrument: r.recommendation.instrument, tonnes: r.recommendation.tonnes, fallbackNote: fell }, sh.fx.usdPhp)
          }
        }
      }
    }
    if (r.ok) {
      recs.push(hedge ? { ...r.recommendation, hedge } : r.recommendation)
      const d = r.detail
      const legs = hedge && hedge.legs.length > 0 && underlying ? cardOptionHedges(line, cell.month, r.recommendation.tonnes, hedge, underlying) : []
      covers.push({ month: cell.month, coverT: d.coverT, ...(legs.length ? { options: legs } : {}) })
      sizing.push({
        month: cell.month,
        ladder: d.ladder,
        requiredTier: r.recommendation.requiredTier,
        priceUsdT: d.notional.priceUsdT,
        usdPhp: d.notional.usdPhp,
        label: d.notional.label,
        notionalPhp: d.notionalPhp,
        notionalUsd: d.notionalUsd,
        policyBreach: d.policyBreach,
        coverT: d.coverT,
        delta: d.call?.delta ?? null,
      })
    } else skipped.push({ month: r.month, reason: r.reason })
  }
  const byAction: Record<RecommendationAction, number> = { buy_now: 0, layer: 0, wait: 0, restrict: 0 }
  for (const r of recs) byAction[r.action]++
  const cfar = lineCfar(sh, ladder, covers)
  const summary: LineOutput['summary'] = {
    line,
    asOf,
    policyVersion: sh.policy.version,
    months,
    skipped,
    byAction,
    tonnes: recs.reduce((s, r) => s + r.tonnes, 0),
    coverT: covers.reduce((s, c) => s + c.coverT, 0),
    calendar: windowCalendar(months, { value, seasonal, carry, cot }, forecasts),
    carry: carry.read,
    windows: seasonal.windows,
    awaiting: [...awaiting.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, subjects]) => ({ month, tonnes: sumT(subjects), approvalIds: [...new Set(subjects.flatMap((s) => (s.approvalId == null ? [] : [s.approvalId])))] })),
    unfixedBasis: [...unfixed.entries()].map(([month, list]) => ({ month, tonnes: sumT(list), contractIds: list.map((c) => c.contractId) })),
    heldCalls: [...heldCalls.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, h]) => ({ month, notionalT: h.notionalT, coverT: h.coverT, hedgeIds: [...h.hedgeIds] })),
    sizing,
    validation: { status: backtest.status, text: backtest.text, backtestRunId: backtest.runId, latestAttempt: backtest.latestAttempt ?? null },
    value: { pct: value.pct, stance: value.stance, gated: value.gated, gateReason: value.gateReason },
    forecast: { backtestRunId: fctx.backtestRunId, liveOrigin: fctx.liveOrigin, unavailable: fctx.unavailable },
    release: sh.release,
    ...cfar,
  }
  const manifest: Record<string, unknown> = {
    coverage: sh.coverage.provenance,
    reference: { budgetMonths: reference.budgetMonths, landedMonths: reference.landedMonths, unpricedMonths: reference.unpricedMonths, landedSource: reference.landedSource, note: reference.note },
    fx: sh.fx,
    signals: { value: value.chip.source, seasonal: seasonal.chip.source, carry: carry.chip.source, cot: cot.chip.source },
    forecast: { backtestRunId: fctx.backtestRunId, liveOrigin: fctx.liveOrigin, liveRunIds: fctx.liveRunIds },
    strategyBacktestRunId: backtest.runId,
    strategyBacktestAttemptRunId: backtest.latestAttempt?.runId ?? null,
    regulatedLine: isRegulatedLine(line) ? `${REGULATED_COMPONENTS_TEXT} gated: ${REGULATED_WORLD_PRICE_REASON} (5b B1)` : null,
    substitution: sub ? { notes: sub.notes } : null,
    pointInTime:
      'the coverage book (approved, open and submitted subjects, fixations) and the line’s latest strategy backtest are read as they stand at run time, with no as-of cut: a run dated before today is not point-in-time for them',
  }
  return { recs, summary, manifest, value }
}

/** The headline of stored rows: the first with material tonnes (MIN_TONNES) or a binding clip, else the first. PURE. */
export function headlineOf<T extends { tonnes: number; clips: { before: number; after: number }[] }>(rows: readonly T[]): T | null {
  return rows.find((r) => r.tonnes >= MIN_TONNES || r.clips.some(isBinding)) ?? rows[0] ?? null
}

/** One line's run (header): create → compute → insert + complete in one transaction; fail outside it. */
function runLine(line: ProcCommodityId, sh: Shared, ctx: JobContext): StrategyLineResult {
  const failed = (runId: number | null, err: unknown): StrategyLineResult => {
    const message = err instanceof Error ? err.message : String(err)
    if (runId != null) failStrategyRun(runId, message)
    ctx.log(`${line}: failed — ${message}`)
    return { line, status: 'failed', runId, recommendations: 0, tonnes: 0, trigger: null, triggerCreated: false, triggersResolved: 0, triggersNotSynced: null, message }
  }
  let runId: number
  try {
    runId = createStrategyRun({ kind: 'recommend', commodity: line, asOf: sh.asOf, params: { asOf: sh.asOf, line, paths: sh.paths, seed: sh.seed }, manifest: {}, policyVersion: sh.policy.version, jobRunId: ctx.runId, tag: sh.tag })
  } catch (err) {
    return failed(null, err)
  }
  let out: LineOutput
  let stored: StoredRecommendation[]
  try {
    out = computeLine(line, sh, runId)
    stored = withTransaction(() => {
      const rows = insertRecommendations(runId, out.recs)
      const head = headlineOf(rows)
      const summary: StrategyRunSummary = { ...out.summary, recommendations: rows.length, headline: head ? { recommendationId: head.id, deliveryMonth: head.deliveryMonth, action: head.action, tonnes: head.tonnes } : null }
      completeStrategyRun(runId, { summary, manifest: out.manifest })
      return rows
    })
  } catch (err) {
    return failed(runId, err)
  }
  // The live value triggers follow the line's LATEST run only (header): a backdated run leaves them as they are.
  let sync = { firing: null as ValueTriggerKind | null, created: false, resolved: 0 }
  let triggersNotSynced: string | null = null
  try {
    const latest = latestStrategyRun('recommend', line)
    if (latest != null && latest.id !== runId) triggersNotSynced = `left as they are: run #${runId} (as of ${sh.asOf}) is older than the line's latest run #${latest.id} (as of ${latest.asOf})`
    else sync = syncValueTriggers(line, out.value, { asOf: sh.asOf, tag: sh.tag, runId })
  } catch (err) {
    triggersNotSynced = `the sync failed: ${err instanceof Error ? err.message : String(err)}`
  }
  if (triggersNotSynced != null) ctx.log(`${line}: value triggers not synced — ${triggersNotSynced}`)
  const tonnes = stored.reduce((s, r) => s + r.tonnes, 0)
  const withTonnes = stored.filter((r) => r.tonnes > 0).length
  return {
    line,
    status: 'succeeded',
    runId,
    recommendations: stored.length,
    tonnes,
    trigger: sync.firing,
    triggerCreated: sync.created,
    triggersResolved: sync.resolved,
    triggersNotSynced,
    message: `${stored.length} recommendation${stored.length === 1 ? '' : 's'}, ${withTonnes} with tonnes (${fmtNum(tonnes, 0)} t)${out.summary.skipped.length ? `, ${out.summary.skipped.length} month(s) skipped (${out.summary.skipped[0].reason})` : ''}`,
  }
}

/**
 * The strategy run (header): for every line (or `opts.line`) at `opts.asOf` (UTC today when omitted;
 * a future as-of is refused with StrategyAsOfError before anything is read or written), one recommend
 * run with its twelve recommendations, CFaR and value triggers; then the procurement:strategy artifact.
 * A line that fails is marked failed and the others run. Returns per line what happened and one
 * summary sentence; never throws for a line's failure.
 */
export async function runStrategy(ctx: JobContext = NOOP, opts: RunStrategyOptions = {}): Promise<StrategyRunResult> {
  const today = opts.today ?? todayUtc()
  const asOf = assertStrategyAsOf(opts.asOf ?? today, today)
  if (opts.line != null && !(PROC_COMMODITY_IDS as readonly string[]).includes(opts.line)) throw new Error(`runStrategy: unknown line ${JSON.stringify(opts.line)}`)
  const lines: ProcCommodityId[] = opts.line ? [opts.line] : [...PROC_COMMODITY_IDS]
  ensureProcurement()
  // Imported at call time: jobs.ts imports this file (header).
  const { simulateGroup } = await import('../jobs.js')
  const policy = currentPolicy()
  const tag = opts.tag ?? bookTag()
  ctx.progress(0.02, `coverage ladders and exposure as of ${asOf}`)
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  const sh: Shared = {
    asOf,
    policy,
    tag,
    coverage,
    exposure,
    fx: governanceFx(asOf),
    release: releaseBlackoutAt(asOf),
    paths: opts.paths ?? DEFAULT_PATHS,
    seed: opts.seed ?? DEFAULT_SEED,
    simulateGroup,
    substitution: once(() => readSubstitution(asOf, { pool: coverage.pool })),
    factors: once(() => estimateFactors(asOf)),
  }
  const results: StrategyLineResult[] = []
  for (const [i, line] of lines.entries()) {
    // Let the event loop breathe between lines (the run is synchronous SQLite and Monte Carlo work).
    await new Promise<void>((resolve) => setImmediate(resolve))
    ctx.progress(0.05 + (0.9 * i) / lines.length, `${line}: signals, recommendations, CFaR`)
    results.push(runLine(line, sh, ctx))
  }
  ctx.progress(0.97, 'procurement:strategy artifact')
  const artifact = publishStrategyArtifact(asOf)
  const ok = results.filter((r) => r.status === 'succeeded')
  const bad = results.filter((r) => r.status === 'failed')
  const recs = ok.reduce((s, r) => s + r.recommendations, 0)
  const triggers = ok.filter((r) => r.trigger != null).map((r) => `${r.line} ${r.trigger === 'value_trigger_buy' ? 'buy' : 'restrict'}`)
  // The synced lines' triggers ('none' when none fires); a line left alone or failing to sync is named apart, never counted in 'none'.
  const notSynced = ok.filter((r) => r.triggersNotSynced != null)
  const triggerPart = notSynced.length < ok.length || ok.length === 0 ? ` · value triggers: ${triggers.length ? triggers.join(', ') : 'none'}` : ''
  const notSyncedPart = notSynced.length ? ` · value triggers not synced: ${notSynced.map((r) => `${r.line} (${r.triggersNotSynced})`).join('; ')}` : ''
  const summary = `strategy as of ${asOf}: ${ok.length} of ${results.length} line${results.length === 1 ? '' : 's'} (${recs} recommendations)${bad.length ? ` · failed: ${bad.map((r) => `${r.line} (${r.message})`).join('; ')}` : ''}${triggerPart}${notSyncedPart}`
  return { asOf, lines: results, artifact, alerts: { raised: ok.filter((r) => r.triggerCreated).length, resolved: ok.reduce((s, r) => s + r.triggersResolved, 0) }, summary }
}

/**
 * procurement.strategy's body for the job registry (jobs.ts registers it; the module self-skip is the
 * registration's): the params validated (a ZodError before anything runs), the run, its summary. Fails
 * (throws) only when every line it ran failed.
 */
export async function runStrategyJob(ctx: JobContext = NOOP, params: unknown = {}): Promise<string> {
  const p = strategyJobParamsSchema.parse(params ?? {})
  const result = await runStrategy(ctx, { asOf: p.asOf, line: p.line, paths: p.paths })
  if (result.lines.length > 0 && result.lines.every((l) => l.status === 'failed')) throw new Error(result.summary)
  return result.summary
}

// ---------------------------------------------------------------------------
// The artifact (decision 16)
// ---------------------------------------------------------------------------

/** The asset's CFaR95 from its lines' runs (header): null when a line has no run or could not be simulated. */
function assetCfar(reads: readonly { latest: ReturnType<typeof latestRecommendations> }[]): number | null {
  let sum = 0
  let any = false
  for (const r of reads) {
    if (r.latest == null) return null
    const s = r.latest.run.summary as Partial<StrategyRunSummary> | null
    if (s?.cfarState === 'empty') continue
    if (s?.cfarState !== 'ok' || typeof s.cfar95Php !== 'number') return null
    sum += s.cfar95Php
    any = true
  }
  return any ? sum : null
}

/**
 * The procurement:strategy artifact from the latest succeeded recommend run of every line (header): its
 * asOf is the newest as-of among the entries (a backdated run never moves it back), `asOf` (the run's)
 * when there are none. Reads only.
 */
export function buildStrategyArtifact(asOf: string): ProcurementStrategyLite {
  const byAsset: ProcurementStrategyLite['byAsset'] = {}
  let newest: string | null = null
  for (const asset of PROC_ASSETS) {
    const reads = commoditiesForAsset(asset).map((line) => ({ line, latest: latestRecommendations(line) }))
    const rows = reads.flatMap((r) => (r.latest ? r.latest.recommendations.map((rec) => ({ rec, run: r.latest!.run })) : []))
    if (rows.length === 0) continue
    const head = rows.find((x) => x.rec.tonnes >= MIN_TONNES || x.rec.clips.some(isBinding)) ?? rows[0]
    if (newest == null || head.run.asOf > newest) newest = head.run.asOf
    byAsset[asset] = {
      asOf: head.run.asOf,
      line: head.rec.commodity,
      nextAction: head.rec.tonnes >= MIN_TONNES ? { text: head.rec.text, recommendationId: head.rec.id } : null,
      deliveryMonth: head.rec.deliveryMonth,
      tonnes: head.rec.tonnes,
      action: head.rec.action,
      confidence: head.rec.confidence,
      validation: head.rec.validation,
      cfar95Php: assetCfar(reads),
    }
  }
  return { asOf: newest ?? asOf, byAsset }
}

/** Rebuild and write the procurement:strategy artifact; returns what was written. */
export function publishStrategyArtifact(asOf: string): ProcurementStrategyLite {
  const lite = buildStrategyArtifact(asOf)
  writeArtifact(ARTIFACTS.procurementStrategy, lite)
  return lite
}
