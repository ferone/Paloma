// The committee report (Stage 11; data/scratch/stage11/facts.md decisions 1–11): GET /views/report →
// CommitteeReportView (shared/procurement-views.ts, frozen). A READ composed from what the stores hold
// through the readers the Overview, Book, Outlook and Strategy views use (views.ts, exported for this
// file with their behaviour unchanged); nothing is written (ensureProcurement's idempotent seed aside)
// and a figure that cannot be served is null with its reason in provenance.note, every reason opening
// with a fixed head (REPORT_NOTE_HEADS) so a reader finds the sentence behind a dash. Decisions a reader
// must know:
// - One window: the 12 delivery months from the as-of month (the cockpit's and the requirement's,
//   SUMMARY_MONTHS); the as-of is the UTC date as every view. `period` is the as-of month and the latest
//   WASDE vintage public at the cut the Outlook's release panel reads — the current instant on the live
//   path, the start of a pinned as-of day (a release later that day is not public yet) — or the month
//   alone without one; `preparedBy` is the asserted persona (never authenticated); `fx` is the
//   Overview's tile.
// - Six numbers. requirement12mT: Σ of every line's resolved 12-month P50 (the Overview's
//   totals.requirementT), its state the weakest-source rule over the lines that hold months (an override
//   in force flips it to client), its derivation the group window sum (sum:group:<from>:<to>); with no
//   month in the window the note names the seed only when the store holds no requirement row at all
//   (the Overview's empty state), else the empty window.
//   priceProtectedPct: Σ price-protected ÷ Σ P50 over the window's cells of every ladder, in percent.
//   landedVsBudgetPct: the P50-weighted mean of (landed − budget) ÷ budget, in percent, over the lines
//   that have BOTH for the next delivery month (the Overview's per-line figures, lineFigures: the COGS
//   landed cost at the budget origin and the budget row known at the as-of), each weighted by its
//   12-month P50; the lines left out are named. ppvYtdPhp: the Overview's rule (the priced lines' sum,
//   withheld while a line with deliveries this fiscal year cannot be priced). cfar95Php: the latest group
//   mark on or before the as-of. skillVsFutures: the ensemble's rRMSE vs the futures benchmark at h3
//   of the line with the largest 12-month P50 among the lines whose price run has a scored h3 cell;
//   scoredOrigins is that cell's n (never the Outlook's h6 count). Its note words the stored gate by
//   the method it PROMOTES (the Outlook's gateNotes reading): a passing runner-up is named as passing
//   even when the lowest-rRMSE method fails or is untested; 'futures wins' only where the gate failed
//   and promotes no model.
// - Decisions (pickDecisions, PURE): from each line's latest succeeded recommend run, the action cards
//   (buy now or layer, tonnes > 0) whose required tier is the CFO or the risk committee (the approval's
//   tier once linked, as the card shows it), the earliest delivery month per line, ranked by notional
//   PHP (unpriced last), then delivery month, three at most; fewer are filled from the Overview's next
//   actions (the procurement:strategy artifact's card per asset, sized by its own run) in the same
//   order, never a card twice. Only cards for a delivery month of the report's window are candidates
//   or fill (decision 2's one window: a stale run's month already past is never a committee decision);
//   the cards left out for their month are named in the note. Read-only: allowedActions [] and
//   blockedReason null; validation, saving and worst case exactly as stored.
// - Ladders: one per line with a requirement in the window, cockpit order (the procurement assets, then
//   each asset's lines: malt last), the hub ladder's first 12 cells with its summary, whose breach count
//   is taken over those 12 cells (the hub counts every month of its longer ladder; the other summary
//   figures already read the first 3 or 12 cells).
// - PPV bridge: the YTD split of exposure.ts ppvAttribution (price, basis, freight, fx, volume — no
//   'other' leg: the landed legs outside the four factors are booked to volume there) summed over the
//   priced lines, total pesos per leg (what Waterfall reads); legs [] and total 0 while ppvYtdPhp is null.
// - Exposure over the window's cells of every line: open tonnes = Σ max(0, P50 − price-protected) (the
//   mark's and exposure.ts' rule); fxOpenUsd = Σ (openUsdExposure − fxHedgedUsd) over the cells that carry
//   a USD exposure (null when none does); openPhp = Σ openUsdExposure × the tile's BSP rate over the
//   same cells, null when none carries a USD exposure or without a BSP rate (a peso-priced line carries
//   no peso exposure on the ladder, so it adds nothing — said); the cost-at-risk, the
//   earnings-at-risk and P(over budget) are the group mark's, P(over budget) null with the lines that
//   have no budget for a requirement month of the mark's horizon.
// - Scorecard: one row per line with a requirement in the window, each reading its price run
//   (priceRunLine: feed wheat → milling wheat, molasses → sugar) at h3, h6 and h12 through skillCell (the
//   ensemble vs futures); null cells, and the reason in the note, when that run line has no listed future,
//   no succeeded backtest or no ensemble score.
// - Derivations: the group sum, the per-line sums of the ladders' lines and fx_budget_rate, through
//   derivationView. Sources: those derivations' own sources plus the stored rows the other figures read
//   (the spot, the group mark, the scored backtests, the decisions' strategy runs, the WASDE vintage, its
//   instant read as a date, time and zone), deduplicated, and sources only: a seasonal profile's shape
//   note, which the stored derivations carry as a source, is listed as the analyst estimate it is with
//   the note beside it (sourceList; the derivations themselves stay as the drawer serves them).
//   Methodology: seven sentences of the engines' rules with the parameters the stores record (the
//   mark's paths, seed and horizon, its paths centred on the reference curve as jobs.ts/risk.ts build
//   them; the stored gates by their promoted method and the decision backtests, a saving worded as
//   one with its sign; the policy's ladder, its limits as the Book prints them (pesoLimit), and breach
//   route; what the decisions shown are: committee cards or next actions) — never a result the stores
//   do not hold.
// - The frozen contract types exposure.cfar95Php and exposure.openPhp as number: without a group mark,
//   or without a BSP rate, the JSON carries null (as the Strategy view's notional does), never an
//   invented 0; the Demo-book sentence opens the note when the book holds DEMO rows (the Book's rule).
import {
  PERSONA_LABEL,
  PROC_ASSETS,
  PROC_COMMODITIES,
  addMonths,
  commoditiesForAsset,
  doaLimitPhp,
  monthOf,
  type Coefficient,
  type CoverageCell,
  type CoverageLadder,
  type Derivation,
  type FigureState,
  type Persona,
  type ProcCommodityId,
  type SourceRef,
} from '../../shared/procurement.js'
import type { BridgeLeg, CommitteeReportView, LadderView, PpvComponent, RecommendationView, SkillCell } from '../../shared/procurement-views.js'
import { MIN_SCORED_ORIGINS, priceRunLine } from '../../shared/procurement/forecast.js'
import { reportPlan } from '../../shared/procurement/hedgePlan.js'
import type { RecommendationAction } from '../../shared/procurement/strategy.js'
import type { AssetId } from '../../shared/universe.js'
import { coverageFor } from './coverage.js'
import { latestWasdeVintage, wasdeFileUrl } from './data/wasde.js'
import { exposureView, fiscalYearOf } from './exposure.js'
import { gateByHorizon, readScores, type ForecastRunRecord, type HorizonGate } from './forecast/repo.js'
import { lineForecastState } from './forecast/service.js'
import { dateOf, fxRate, governanceFx } from './fx.js'
import * as repo from './repo.js'
import { EMPTY_REQUIREMENTS_NOTE } from './requirements.js'
import { BACKTEST_P_MAX, strategyBacktestRead } from './strategy/recommend.js'
import { getRecommendation, getStrategyRun, latestRecommendations, latestStrategyBacktests, type StoredRecommendation, type StrategyRun } from './strategy/repo.js'
import { STRATEGY_BACKTEST_FIX, STRATEGY_RUN_FIX } from './strategy/service.js'
import {
  SUMMARY_MONTHS,
  derivationView,
  emptyReasonOf,
  fxTile,
  groupMarkAsOf,
  grp,
  hasDeliveries,
  hedgePlanFor,
  instantText,
  lineFigures,
  lineRequirement,
  monthLabel,
  num,
  provenance as viewProvenance,
  recommendationView,
  scoreIndex,
  seededDemo,
  skillCell,
  sourcesState,
  stamp,
  strategyNextActions,
  sumGroupDerivationId,
  summaryOf,
  today,
  type CardContext,
  type LineRequirement,
  type ScoreAt,
  type SizingEntry,
  type ViewOptions,
} from './views.js'

/** The report's window: the 12 delivery months from the as-of month (the cockpit's and the requirement's). */
export const REPORT_WINDOW_MONTHS = SUMMARY_MONTHS
/** Decision cards the report carries at most (decision 4). */
export const REPORT_DECISIONS = 3
/** The scorecard's horizons and the horizon of the headline skill figure (decisions 3 and 8). */
export const SCORECARD_HORIZONS = [3, 6, 12] as const
export const SKILL_HORIZON = 3
/** The tiers a card must need to be a committee decision (decision 4). */
export const COMMITTEE_TIERS: readonly Persona[] = ['cfo', 'risk_committee']
/** The actions that buy (decision 4): a wait or a restrict is never a committee decision. */
export const ACTION_CARDS: readonly RecommendationAction[] = ['buy_now', 'layer']
/** The Book's demo sentence (views.ts bookView), the first sentence of the note when the book holds DEMO rows. */
export const DEMO_BOOK_NOTE = 'Demo book: a fictional book, never a statement about the client positions'
/**
 * The heads the note's sentences open with ('<head>: <reason>'), one per figure or block that can be
 * empty, so the page (and a reader) finds the reason behind a dash.
 */
export const REPORT_NOTE_HEADS = {
  period: 'Period',
  fx: 'FX',
  requirement: 'Requirement',
  priceProtected: 'Price protected',
  landed: 'Landed vs budget',
  ppv: 'PPV YTD',
  cfar: 'Cost at risk',
  pOverBudget: 'P(over budget)',
  exposure: 'Exposure',
  skill: 'Skill vs futures',
  scorecard: 'Scorecard',
  decisions: 'Decisions',
  ladders: 'Ladders',
} as const

const FUTURES_RRMSE = { benchmark: 'futures', metric: 'rrmse' } as const
/** 'the CFO or the Risk Committee' (COMMITTEE_TIERS in words). */
const COMMITTEE_WORDS = COMMITTEE_TIERS.map((p) => `the ${PERSONA_LABEL[p]}`).join(' or ')
/** What the group mark's paths are centred on (jobs.ts simulateGroup through coverage.ts referenceUsdTFor; risk.ts; DATA_MODEL.md §5.5). */
const MARK_CENTRE = "centred on the reference curve (each month's budget USD/t known at the mark, else the landed cost off the futures strip)"
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WASDE_FIX = 'run npm run proc:data -- source=wasde (Data Center → Jobs → procurement.data.refresh)'
const BACKTEST_FIX = 'run procurement.backtest (Data Center → Jobs) or npm run proc:backtest'
const MARK_FIX = 'run procurement.mark (Data Center → Jobs)'
/** The bridge legs: ppvAttribution's split keys in its frozen order (exposure.ts header). */
const BRIDGE_LEGS: readonly { key: Exclude<PpvComponent, 'other'>; label: string; note: string | null }[] = [
  { key: 'price', label: 'Price vs budget', note: null },
  { key: 'basis', label: 'Basis vs budget', note: null },
  { key: 'freight', label: 'Freight vs budget', note: null },
  { key: 'fx', label: 'FX vs budget rate', note: null },
  { key: 'volume', label: 'Volume and other landed legs', note: 'Tonnes vs budget at the actual cost, plus the landed legs outside price, basis, freight and FX (duty, VAT, port charges)' },
]

const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const assetOf = (c: ProcCommodityId): AssetId => PROC_COMMODITIES[c].asset
/** 'Yellow corn, Milling wheat and Soybean meal' */
const listOf = (xs: readonly string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/** A no-break space: in a methodology sentence a figure stays on one line with its unit and its comparator ('≤ ₱320 M', '−82 PHP/t'). */
const NB = String.fromCharCode(0xa0)
/**
 * A DOA limit in a sentence as the Book's governance sentences print one ('₱320 M', '₱1.6 B'; governance.ts, the unit
 * held to its number by a no-break space), never rounded: a limit the compact form cannot state exactly (to three
 * decimals of its unit) keeps every peso. PURE.
 */
export function pesoLimit(x: number): string {
  for (const [scale, unit] of [
    [1e9, 'B'],
    [1e6, 'M'],
  ] as const) {
    const v = x / scale
    if (Math.abs(x) >= scale && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6) return `₱${num(v, 3)}${NB}${unit}`
  }
  return `₱${grp(x)}`
}

/**
 * The Data sources name sources only (header). The stored requirement derivations carry a seasonal index's `source`
 * text as a source, and for a tier-C profile that text describes the profile's shape ('Sep–Dec +10 %, Q2 dip'), not
 * where it comes from: such an entry is listed as what it is, 'Analyst estimate (<label>)' — the name a coefficient
 * without a source text already gets (requirements.ts coefSource) — with the text kept as its note. Matched on the
 * coefficients passed (the stored ones): a seasonal index (a profile) of tier C whose source text, without a link,
 * names the entry and no other kind of coefficient; every other entry is listed as served. PURE.
 */
export function sourceList(refs: readonly SourceRef[], coefficients: readonly Coefficient[]): SourceRef[] {
  const plain = new Set(coefficients.filter((c) => c.profile == null).map((c) => c.source))
  const shapes = new Map<string, Coefficient>()
  for (const c of coefficients) if (c.profile != null && c.tier === 'C' && c.source != null && c.sourceUrl == null && !plain.has(c.source)) shapes.set(c.source, c)
  return refs.map((s) => {
    const c = s.url == null ? shapes.get(s.name) : undefined
    return c ? { name: `Analyst estimate (${c.label})`, url: null, date: s.date, note: s.name } : s
  })
}

/** The lines in cockpit order: the procurement assets, then each asset's lines (malt last). PURE. */
export function cockpitLines(): ProcCommodityId[] {
  return PROC_ASSETS.flatMap((a) => commoditiesForAsset(a))
}

/** 'November 2026' */
export function monthTitle(month: string): string {
  return `${MONTH_FULL[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
}

/** A source list without repeats (name, url and date). PURE. */
export function dedupeSources(refs: readonly SourceRef[]): SourceRef[] {
  const seen = new Set<string>()
  return refs.filter((s) => {
    const k = `${s.name}|${s.url ?? ''}|${s.date ?? ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Horizons as runs of consecutive ones: [1, 2, 3, 6] → 'h1–h3, h6'. PURE. */
function spans(hs: readonly number[]): string {
  const sorted = [...hs].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    out.push(j === i ? `h${sorted[i]}` : `h${sorted[i]}–h${sorted[j]}`)
    i = j + 1
  }
  return out.join(', ')
}

// ---------------------------------------------------------------------------
// Decisions (PURE rule)
// ---------------------------------------------------------------------------

/** What the decision rule reads of a card (a RecommendationView's fields). */
export interface DecisionCandidate {
  id: number
  line: ProcCommodityId
  action: RecommendationAction
  sizeT: number
  requiredTier: Persona
  deliveryMonth: string
  /** Null when the run could not price the card: ranked last, never as 0. */
  notionalPhp: number | null
}

/** The decision order: notional PHP descending (an unpriced card last), then the delivery month, then the id. PURE. */
export function byNotional(a: DecisionCandidate, b: DecisionCandidate): number {
  if (a.notionalPhp == null || b.notionalPhp == null) {
    if (a.notionalPhp != null) return -1
    if (b.notionalPhp != null) return 1
  } else if (a.notionalPhp !== b.notionalPhp) return b.notionalPhp - a.notionalPhp
  return a.deliveryMonth.localeCompare(b.deliveryMonth) || a.id - b.id
}

/** A committee card: an action card (buy now or layer) with tonnes that needs the CFO or the risk committee. PURE. */
export function isCommitteeCard(c: DecisionCandidate): boolean {
  return ACTION_CARDS.includes(c.action) && c.sizeT > 0 && COMMITTEE_TIERS.includes(c.requiredTier)
}

/**
 * The report's decisions (decision 4; header): the committee cards of `cards` (each line's latest run),
 * the earliest delivery month per line, ranked by notional (byNotional), `max` at most; fewer are filled
 * from `fill` (the Overview's next actions) in the same order, never a card twice. PURE.
 */
export function pickDecisions<T extends DecisionCandidate>(cards: readonly T[], fill: readonly T[], max: number = REPORT_DECISIONS): { chosen: T[]; filled: number; cut: T[] } {
  const earliest = new Map<ProcCommodityId, T>()
  for (const c of cards.filter(isCommitteeCard)) {
    const e = earliest.get(c.line)
    if (e == null || c.deliveryMonth < e.deliveryMonth || (c.deliveryMonth === e.deliveryMonth && c.id < e.id)) earliest.set(c.line, c)
  }
  const ranked = [...earliest.values()].sort(byNotional)
  const chosen = ranked.slice(0, max)
  const taken = new Set(chosen.map((c) => c.id))
  const extra: T[] = []
  for (const c of fill) {
    if (taken.has(c.id)) continue
    taken.add(c.id)
    extra.push(c)
  }
  const added = extra.sort(byNotional).slice(0, Math.max(0, max - chosen.length))
  return { chosen: [...chosen, ...added], filled: added.length, cut: ranked.slice(max) }
}

// ---------------------------------------------------------------------------
// The figures
// ---------------------------------------------------------------------------

/** A card with what it is built from: the stored row and its run's sizing entry. */
type Card = DecisionCandidate & { rec: StoredRecommendation; sizing: SizingEntry | undefined; run: StrategyRun | null }

/** The decision fields of a stored card (the approval's tier once linked, the run's notional; 0 for no tonnes). */
function cardOf(rec: StoredRecommendation, run: StrategyRun | null): Card {
  const sizing = (summaryOf(run)?.sizing ?? []).find((s) => s.month === rec.deliveryMonth)
  const approval = rec.approvalId == null ? null : repo.getApproval(rec.approvalId)
  return {
    id: rec.id,
    line: rec.commodity,
    action: rec.action,
    sizeT: rec.tonnes,
    requiredTier: approval?.requiredTier ?? rec.requiredTier,
    deliveryMonth: rec.deliveryMonth,
    notionalPhp: rec.tonnes > 0 ? (sizing?.notionalPhp ?? null) : 0,
    rec,
    sizing,
    run,
  }
}

/**
 * What the decisions shown are, for the Governance sentence: the committee cards, then the Overview's
 * next actions that filled the block (none shown said with its reason). PURE.
 */
function decisionsShown(committee: number, filled: number): string {
  if (committee === 0 && filled === 0) return `no decision is shown (no strategy card in the window needs ${COMMITTEE_WORDS} and the Overview's next actions add none)`
  if (filled === 0) return committee === 1 ? `the decision shown is the card that needs ${COMMITTEE_WORDS}` : `the decisions shown are the cards that need ${COMMITTEE_WORDS}`
  const next = filled === 1 ? "the Overview's next action" : "the Overview's next actions"
  if (committee === 0) return `no strategy card in the window needs ${COMMITTEE_WORDS}, so ${filled === 1 ? `the decision shown is ${next}` : `the ${filled} decisions shown are ${next}`}`
  return `${committee} of the decisions shown need${committee === 1 ? 's' : ''} ${COMMITTEE_WORDS}, the other ${filled} ${filled === 1 ? 'is' : 'are'} ${next}`
}

/** The decisions block (header): the cards of the window, read-only, the note's sentences and what the block holds (committee cards, next actions). */
function decisionsOf(
  lines: readonly ProcCommodityId[],
  asOf: string,
  persona: Persona,
  window: { from: string; to: string },
): { decisions: RecommendationView[]; runs: StrategyRun[]; notes: string[]; committee: number; filled: number } {
  const notes: string[] = []
  const H = REPORT_NOTE_HEADS.decisions
  const runs = new Map<number, StrategyRun | null>()
  const runOf = (id: number): StrategyRun | null => {
    if (!runs.has(id)) runs.set(id, getStrategyRun(id))
    return runs.get(id) ?? null
  }
  const cards: Card[] = []
  const runDates = new Set<string>()
  for (const line of lines) {
    const latest = latestRecommendations(line)
    if (latest == null) continue
    runs.set(latest.run.id, latest.run)
    runDates.add(latest.run.asOf)
    for (const rec of latest.recommendations) cards.push(cardOf(rec, latest.run))
  }
  const next = strategyNextActions(asOf)
  const fill: Card[] = []
  for (const asset of PROC_ASSETS) {
    const id = next.nextAction(asset)?.recommendationId ?? null
    const rec = id == null ? null : getRecommendation(id)
    if (rec != null) fill.push(cardOf(rec, runOf(rec.runId)))
  }
  // One window (decision 2): a card for a delivery month outside it is no candidate and no fill.
  const inWindow = (c: Card): boolean => c.deliveryMonth >= window.from && c.deliveryMonth <= window.to
  const { chosen, filled, cut } = pickDecisions(cards.filter(inWindow), fill.filter(inWindow))
  const committee = chosen.length - filled
  // Named when left out for their month: every committee card, and the next actions while the block had room for them.
  const outsideCommittee = cards.filter((c) => isCommitteeCard(c) && !inWindow(c))
  const outsideFill = committee < REPORT_DECISIONS ? fill.filter((c) => !inWindow(c)) : []
  const outside = [...new Map([...outsideCommittee, ...outsideFill].map((c) => [c.id, c])).values()]
  const cardName = (c: DecisionCandidate): string => `#${c.id} ${label(c.line)} ${monthLabel(c.deliveryMonth)}${c.notionalPhp == null ? ', unpriced' : ''}`
  if (runDates.size === 0 && fill.length === 0) notes.push(`${H}: no strategy run yet — ${STRATEGY_RUN_FIX}`)
  else {
    notes.push(
      `${H}: ${committee} card${committee === 1 ? '' : 's'} needing ${COMMITTEE_WORDS} (the earliest delivery month per line in the window, ranked by notional)${filled ? `, plus ${filled} of the Overview's next actions` : ''}${chosen.length < REPORT_DECISIONS ? `; no other card qualifies` : ''}${cut.length ? `; not shown: ${cut.map(cardName).join(', ')}` : ''}`,
    )
    if (outside.length) notes.push(`${H}: outside the window ${monthLabel(window.from)} – ${monthLabel(window.to)}, not shown: ${outside.map(cardName).join(', ')}`)
    const dates = [...runDates].sort()
    if (dates.some((d) => d !== asOf)) notes.push(`${H}: the latest strategy run of each line (as of ${dates.join(', ')}), not pinned to the as-of ${asOf}`)
    for (const c of chosen) if (c.sizeT > 0 && c.notionalPhp == null) notes.push(`${H}: card #${c.id} (${label(c.line)} ${monthLabel(c.deliveryMonth)}) has no notional: its run could not price it`)
  }
  // The card is built exactly as the Strategy page builds it, then served read-only.
  const ctx: CardContext = { persona, fx: governanceFx(today()), today: today(), policy: repo.currentPolicy() }
  const decisions = chosen.map((c): RecommendationView => ({ ...recommendationView(c.rec, assetOf(c.line), c.sizing, ctx), allowedActions: [], blockedReason: null }))
  const used = chosen.flatMap((c) => (c.run ? [c.run] : []))
  return { decisions, runs: [...new Map(used.map((r) => [r.id, r])).values()], notes, committee, filled }
}

/** The price run a scorecard line reads, with its ensemble scores; `reason` when it has none. */
interface RunRead {
  runLine: ProcCommodityId
  run: ForecastRunRecord | null
  at: ScoreAt | null
  reason: string | null
}

function runReadOf(runLine: ProcCommodityId): RunRead {
  const state = lineForecastState(runLine)
  if (state.backtest == null) return { runLine, run: null, at: null, reason: state.note ?? `no forecast backtest of ${runLine} yet — ${BACKTEST_FIX}` }
  const rows = readScores(state.backtest.id, { window: 'expanding', regime: null, method: ['ensemble'], metric: ['rrmse_futures', 'dm_p_futures'] })
  if (rows.length === 0) return { runLine, run: state.backtest, at: null, reason: state.note ?? `backtest #${state.backtest.id} holds no ensemble score` }
  return { runLine, run: state.backtest, at: scoreIndex(rows), reason: null }
}

/**
 * The verdict of a horizon gate in a sentence, keyed on the method the gate PROMOTES (forecast/repo.ts
 * gateOf: the passed method with the lowest rRMSE, else futures), as the Outlook's gateNotes reads it:
 * a passing runner-up is named as passing, with the lower-rRMSE method that fails or is untested beside
 * it; 'futures wins' only where the gate failed and promotes no model; untested otherwise.
 */
function gateVerdict(g: HorizonGate | undefined): string {
  const h = g?.horizon ?? SKILL_HORIZON
  if (g != null && g.promoted !== 'futures') {
    const best = g.best != null && g.best.method !== g.promoted ? g.best : null
    return `${g.promoted} passes the promotion gate at h${h}${best ? ` (${best.method} has the lowest rRMSE vs futures, ${num(best.rrmse, 3)}, but ${best.status === 'failed' ? 'fails' : 'is untested at'} the gate)` : ''}`
  }
  if (g != null && g.status === 'failed') return `futures wins at h${h} (no model passes the promotion gate)`
  return `the promotion gate is untested at h${h} (fewer than ${MIN_SCORED_ORIGINS} scored origins or no evidence)`
}

/** The P(over budget) reason (header): the lines without a budget for a requirement month of the mark's horizon, at the as-of. */
function noBudgetReason(mark: repo.GroupMarkRow, ladders: readonly CoverageLadder[], asOf: string): string {
  const horizon = mark.risk.horizonMonths
  const lacking = cockpitLines().filter((line) => ladders.some((l) => l.commodity === line && l.cells.some((c) => c.monthsAhead <= horizon && c.r50 > 0 && repo.budgetFor(line, c.month, asOf) == null)))
  const missing = typeof mark.totals.budgetMissing === 'number' ? mark.totals.budgetMissing : null
  const stored = `the group mark of ${mark.asOf} holds no group budget${missing != null ? `, ${grp(missing)} requirement line-months without one` : ''}`
  if (lacking.length === 0) return `not computed — ${stored}; every requirement month now has a budget, so the next procurement.mark computes it`
  return `not computed: ${listOf(lacking.map(label))} ${lacking.length === 1 ? 'has' : 'have'} no budget for some requirement months of the ${horizon}-month horizon; ${stored}`
}

/** The seven methodology sentences (header): the rules, with the parameters the stores record. */
function methodologyOf(a: {
  from: string
  to: string
  policyVersion: number
  risk: repo.GroupMarkRow['risk'] | null
  markAsOf: string | null
  asOf: string
  runReads: readonly RunRead[]
  lines: readonly ProcCommodityId[]
  /** The decisions shown: the committee cards and the Overview's next actions that filled the block. */
  committee: number
  filled: number
}): string[] {
  const doa = repo.currentPolicy().policy.doa
  const out: string[] = []
  out.push(
    `Window: the ${REPORT_WINDOW_MONTHS} delivery months ${monthLabel(a.from)} – ${monthLabel(a.to)} from the as-of month; a month's price-protected tonnes are the stock on hand, fixed-price physical (a basis contract once its futures are fixed) and delta-adjusted derivatives, read against its P50 requirement on the coverage ladder of policy v${a.policyVersion}.`,
  )
  out.push(
    'Requirements and the Modeled rule: each month resolves actual > plan > modeled per business unit; a figure built from a model or an assumption (requirements, landed costs, budgets off the forward strip, cost at risk, the PPV split) carries Modeled until a client or actual figure replaces it, and a figure the stores cannot support is left blank with its reason, never filled.',
  )
  const risk = a.risk
  out.push(
    risk && a.markAsOf
      ? `Cost at risk: the group mark of ${a.markAsOf} simulates ${grp(risk.paths)} correlated lognormal paths (seed ${risk.seed}) over ${risk.horizonMonths} months ${MARK_CENTRE}; CFaR95 is the 95th-percentile cost less the expected cost, earnings-at-risk the 95 % quarterly MTM swing of the derivative book that is not hedge-accounted, from the same paths, and P(over budget) needs a budget for every requirement month of the horizon.`
      : `Cost at risk: no group mark on or before ${a.asOf} — ${MARK_FIX}; the mark simulates the open book ${MARK_CENTRE}.`,
  )
  const scored = a.runReads.filter((r) => r.at != null && r.run != null)
  const unscored = a.runReads.filter((r) => r.at == null).map((r) => label(r.runLine))
  // A horizon shows a model where the gate PROMOTES one (gateVerdict's reading), whatever the lowest-rRMSE method did.
  const passing = scored.map((r) => ({ r, hs: gateByHorizon(r.run!.id).filter((g) => g.promoted !== 'futures').map((g) => g.horizon) }))
  const found =
    scored.length === 0
      ? 'no scored backtest is stored yet'
      : passing.every((p) => p.hs.length === 0)
        ? `in the stored backtests no model passes at any horizon for ${listOf(scored.map((r) => label(r.runLine)))}, so the futures strip stands`
        : passing.map((p) => (p.hs.length ? `a model passes for ${label(p.r.runLine)} at ${spans(p.hs)}` : `no model passes for ${label(p.r.runLine)}`)).join('; ')
  out.push(
    `Forecasts: a model may move a decision only where its rRMSE against the futures strip is below 1, the Diebold–Mariano/HLN p is below 0.10 and at least ${MIN_SCORED_ORIGINS} origins are scored (expanding-window backtest); ${found}${unscored.length ? `; ${listOf(unscored)} ${unscored.length === 1 ? 'has' : 'have'} no scored backtest` : ''}.`,
  )
  const reads = a.lines.flatMap((line) => {
    const latest = latestStrategyBacktests(line)
    if (latest == null) return []
    const r = strategyBacktestRead({ run: latest.run, results: latest.results, latestAttempt: latest.latestAttempt ?? null }, 'no stored decision backtest')
    return r.saving == null ? [] : [{ line, r }]
  })
  if (reads.length === 0) out.push(`Timing: no decision backtest is stored yet — ${STRATEGY_BACKTEST_FIX}.`)
  else {
    const periodText = (p: { from: string; to: string } | null): string => (p ? `${monthLabel(p.from)} – ${monthLabel(p.to)}` : 'period not stored')
    const periods = new Set(reads.map(({ r }) => periodText(r.period)))
    const shared = periods.size === 1 ? [...periods][0] : null
    const each = reads.map(
      ({ line, r }) => `${num(r.saving!.mean, 0)}${NB}PHP/t for ${label(line)} (95 % CI ${num(r.saving!.ciLo, 0)} to ${num(r.saving!.ciHi, 0)}${r.pValue == null ? ', permutation not run' : `, permutation p ${num(r.pValue, 2)}`}${shared == null ? `, ${periodText(r.period)}` : ''})`,
    )
    const passed = reads.filter(({ r }) => r.status === 'passed').map(({ line }) => label(line))
    // A saving is worded as the saving it is, its sign kept; what a negative one means is said once, as a rule (the list
    // may mix signs), when one is shown.
    const negative = reads.some(({ r }) => r.saving!.mean < 0)
    out.push(
      `Timing: the decision backtest of the policy ladder with the signal tilt against buying ratably${shared ? ` (${shared})` : ''} puts the ladder's saving${negative ? ' (a negative saving means the ladder cost more than buying ratably)' : ''} at ${listOf(each)}; ${passed.length ? `the saving is significant for ${listOf(passed)}` : `no line's saving clears zero with a permutation p below ${num(BACKTEST_P_MAX, 2)}`}.`,
    )
  }
  const chain = (ladder: 'physical' | 'derivative'): string =>
    doa.chains[ladder]
      .map((p) => {
        const limit = doaLimitPhp(doa, ladder, p)
        return `${PERSONA_LABEL[p]} (${limit == null ? 'unlimited' : `≤${NB}${pesoLimit(limit)}`})`
      })
      .join(' → ')
  out.push(
    `Governance: physical purchases route ${chain('physical')}, derivatives ${chain('derivative')}, and a policy breach goes to the ${PERSONA_LABEL[doa.breachRoutesTo]} whatever its size; ${decisionsShown(a.committee, a.filled)}, and the report is read-only (personas are asserted, never authenticated).`,
  )
  out.push(
    "Landed vs budget and PPV: the landed cost (COGS view) of the next delivery month at each line's budget origin against that month's budget, weighted by the line's 12-month P50; the PPV counts the contracts delivered in the fiscal year against their month's budget, split price → basis → freight → FX → volume.",
  )
  return out
}

/**
 * GET /views/report (header): the committee report for the asserted persona at the as-of (today, UTC,
 * by default). Reads only; never throws on an empty store (every block then answers its empty state
 * with the reason in the note).
 */
export function reportView(opts: ViewOptions): CommitteeReportView {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const from = asOfMonth
  const to = addMonths(asOfMonth, REPORT_WINDOW_MONTHS - 1)
  const N = REPORT_NOTE_HEADS
  const notes: string[] = []
  const sources: SourceRef[] = []
  const lines = cockpitLines()

  // Period: the as-of month and the WASDE cycle public at the Outlook's release cut (header).
  const cut = opts.asOf == null ? new Date().toISOString() : asOf
  const wasde = latestWasdeVintage(cut)
  const period = wasde ? `${monthTitle(asOfMonth)} · WASDE-${wasde.number} cycle` : monthTitle(asOfMonth)
  if (wasde) sources.push({ name: `USDA WASDE-${wasde.number} (proc_releases, public from ${instantText(wasde.pubTimestamp)})`, url: wasdeFileUrl(wasde.releaseDate.slice(0, 7), 'pdf'), date: wasde.releaseDate })
  else notes.push(`${N.period}: no WASDE vintage published ${opts.asOf == null ? 'by now' : `before ${asOf}`} is stored — ${WASDE_FIX}`)

  // FX: the Overview's tile.
  const fx = fxTile(asOf)
  for (const n of fx.notes) notes.push(`${N.fx}: ${n}`)
  const spot = fxRate(asOf)
  if (spot) sources.push({ name: `USD/PHP spot: ${spot.source}`, url: null, date: spot.asOf })

  // Requirement: every line's resolved 12-month figure; the group state and the group window sum.
  const reqs = new Map<ProcCommodityId, LineRequirement>(lines.map((line) => [line, lineRequirement(line, from, to)]))
  const held = [...reqs.values()].filter((r) => r.months > 0)
  for (const r of held) if (r.note) notes.push(`${N.requirement}: ${r.note}`)
  // The seed is named only for an empty store (the Overview's rule); rows outside the window leave an empty window.
  if (held.length === 0) notes.push(`${N.requirement}: ${repo.listRequirements().length === 0 ? EMPTY_REQUIREMENTS_NOTE : `no line has a requirement month in the window ${monthLabel(from)} – ${monthLabel(to)}`}`)
  const requirement12mT: CommitteeReportView['sixNumbers']['requirement12mT'] = {
    value: held.reduce((s, r) => s + r.p50, 0),
    state: held.length === 0 ? ('modeled' as FigureState) : sourcesState({ stamped: held.some((r) => r.stamped), modeledMonths: held.some((r) => r.modeledMonths), actual: held.every((r) => r.actual) }),
    derivationId: held.length === 0 ? null : sumGroupDerivationId(from, to),
  }

  // One ladder pass, handed to the exposure view as the Overview does.
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  const ladderOf = new Map(coverage.ladders.map((l) => [l.commodity, l]))
  const windowOf = (line: ProcCommodityId): CoverageCell[] => (ladderOf.get(line)?.cells ?? []).slice(0, REPORT_WINDOW_MONTHS)
  const reportLines = lines.filter((line) => windowOf(line).some((c) => c.r50 > 0))
  for (const line of lines.filter((l) => !reportLines.includes(l))) {
    const why = emptyReasonOf(line, reqs.get(line)!)
    notes.push(`${N.ladders}: ${label(line)} has no requirement in the window${why ? ` (${why})` : ''}`)
  }
  const cells = lines.flatMap((line) => windowOf(line).map((c) => ({ line, c })))
  const r50 = cells.reduce((s, x) => s + x.c.r50, 0)
  const priceProtectedPct = r50 > 0 ? (100 * cells.reduce((s, x) => s + x.c.priceProtectedT, 0)) / r50 : null
  if (priceProtectedPct == null) notes.push(`${N.priceProtected}: not computed — no requirement in the window ${monthLabel(from)} – ${monthLabel(to)}`)

  // Landed vs budget: the Overview's per-line figures for the next delivery month, P50-weighted.
  const nextMonth = addMonths(asOfMonth, 1)
  const priced: { line: ProcCommodityId; w: number; pct: number }[] = []
  const left: string[] = []
  const leftNotes: string[] = []
  for (const line of reportLines) {
    const f = lineFigures(line, asOf, asOfMonth)
    const budget = f.budget?.budgetPhpT ?? null
    const landed = f.landed?.value ?? null
    const w = reqs.get(line)!.p50
    if (budget != null && budget > 0 && landed != null && w > 0) priced.push({ line, w, pct: (100 * (landed - budget)) / budget })
    else {
      left.push(`${label(line)}: ${budget == null && landed == null ? 'no budget, no landed cost' : budget == null ? 'no budget' : 'no landed cost'}`)
      leftNotes.push(...f.notes)
    }
  }
  const weight = priced.reduce((s, p) => s + p.w, 0)
  const landedVsBudgetPct = priced.length && weight > 0 ? priced.reduce((s, p) => s + p.w * p.pct, 0) / weight : null
  if (priced.length) notes.push(`${N.landed}: the P50-weighted mean of (landed − budget) ÷ budget for delivery ${nextMonth} over ${listOf(priced.map((p) => label(p.line)))}, each weighted by its 12-month P50${left.length ? `; not included — ${left.join('; ')}` : ''}`)
  else if (reportLines.length) notes.push(`${N.landed}: not computed — no line has both a landed cost and a budget for delivery ${nextMonth}: ${left.join('; ')}`)
  else notes.push(`${N.landed}: not computed — no line has a requirement in the window`)
  for (const n of leftNotes) notes.push(`${N.landed}: ${n}`)

  // PPV YTD: the Overview's rule over the exposure view's lines, and its bridge.
  const exposures = new Map(exposure.byCommodity.map((x) => [x.commodity, x]))
  const unpriced = lines.filter((line) => exposures.get(line)?.ppvVsBudgetPhp == null && hasDeliveries(line, asOf, asOfMonth))
  const pricedPpv = lines.flatMap((line) => {
    const x = exposures.get(line)
    return x?.ppvVsBudgetPhp != null ? [x] : []
  })
  const ppvYtdPhp = unpriced.length === 0 && pricedPpv.length > 0 ? pricedPpv.reduce((s, x) => s + (x.ppvVsBudgetPhp ?? 0), 0) : null
  const legs: BridgeLeg[] =
    ppvYtdPhp == null ? [] : BRIDGE_LEGS.map((leg) => ({ key: leg.key, label: leg.label, phpT: pricedPpv.reduce((s, x) => s + (x.ppvSplit?.[leg.key] ?? 0), 0), modeled: true, note: leg.note }))
  if (unpriced.length) {
    notes.push(`${N.ppv}: withheld — ${listOf(unpriced.map(label))} ${unpriced.length === 1 ? 'has' : 'have'} delivered contracts this fiscal year that could not be priced`)
    for (const n of (exposure.provenance.note ?? '').split(' · ')) if (unpriced.some((line) => n.startsWith(`${line}: `))) notes.push(`${N.ppv}: ${n}`)
  } else if (ppvYtdPhp == null) notes.push(`${N.ppv}: no contract delivered in FY${fiscalYearOf(asOf)} up to ${asOfMonth} — the PPV bridge starts with the first delivery`)

  // The group mark: cost-at-risk, earnings-at-risk, P(over budget).
  const { mark, note: markNote } = groupMarkAsOf(asOf)
  if (markNote) notes.push(`${N.cfar}: ${markNote}`)
  if (mark == null) notes.push(`${N.pOverBudget}: not computed — no group mark on or before ${asOf} (${MARK_FIX})`)
  else {
    sources.push({ name: `proc_marks_group: the group mark of ${mark.asOf} (procurement.mark, ${grp(mark.risk.paths)} paths, seed ${mark.risk.seed})`, url: null, date: mark.asOf })
    if (mark.risk.earningsAtRisk == null) notes.push(`${N.cfar}: the group mark of ${mark.asOf} carries no earnings-at-risk (no counted derivative)`)
    if (mark.risk.budgetAtRisk == null) notes.push(`${N.pOverBudget}: ${noBudgetReason(mark, coverage.ladders, asOf)}`)
  }

  // Exposure over the window's cells.
  const openT = cells.reduce((s, x) => s + Math.max(0, x.c.r50 - x.c.priceProtectedT), 0)
  const usdCells = cells.filter((x) => x.c.openUsdExposure != null)
  const fxOpenUsd = usdCells.length ? usdCells.reduce((s, x) => s + ((x.c.openUsdExposure ?? 0) - x.c.fxHedgedUsd), 0) : null
  const bsp = fx.tile.bspRate
  // Null, never 0, when no cell carries a USD exposure (as fxOpenUsd): open tonnes may still exist.
  const openPhp = bsp == null || usdCells.length === 0 ? null : usdCells.reduce((s, x) => s + (x.c.openUsdExposure ?? 0), 0) * bsp
  const noUsd = new Map<ProcCommodityId, number>()
  for (const x of cells) if (x.c.r50 > 0 && x.c.openUsdExposure == null) noUsd.set(x.line, (noUsd.get(x.line) ?? 0) + 1)
  if (noUsd.size)
    notes.push(
      `${N.exposure}: the USD exposure and its peso value leave out the requirement months without a USD reference — ${listOf([...noUsd].map(([line, n]) => `${label(line)} (${n} month${n === 1 ? '' : 's'})`))}; a peso-priced line carries no peso exposure on the ladder, so it adds nothing to the peso figure`,
    )
  if (fxOpenUsd == null) notes.push(`${N.exposure}: open USD exposure and its peso value not computed — no month of the window carries a USD reference`)
  if (bsp == null) notes.push(`${N.exposure}: open exposure in pesos not computed — the FX tile names no BSP rate (${fx.tile.source})`)

  // Scorecard and the headline skill.
  const runReads = new Map<ProcCommodityId, RunRead>()
  const runRead = (line: ProcCommodityId): RunRead => {
    const runLine = priceRunLine(line)
    if (!runReads.has(runLine)) runReads.set(runLine, runReadOf(runLine))
    return runReads.get(runLine)!
  }
  const scorecard: CommitteeReportView['scorecard'] = reportLines.map((line) => {
    const r = runRead(line)
    const via = r.runLine !== line ? ` reads the ${PROC_COMMODITIES[r.runLine].short} price run` : ''
    if (r.at == null) {
      notes.push(`${N.scorecard}: ${label(line)}${via}: ${r.reason}`)
      return { line, asset: assetOf(line), h3: null, h6: null, h12: null }
    }
    if (via) notes.push(`${N.scorecard}: ${label(line)}${via} (backtest #${r.run!.id})`)
    const at = r.at
    const cell = (h: (typeof SCORECARD_HORIZONS)[number]): SkillCell => skillCell(r.runLine, h, FUTURES_RRMSE, at)
    return { line, asset: assetOf(line), h3: cell(3), h6: cell(6), h12: cell(12) }
  })
  const skillLine = reportLines
    .filter((line) => {
      const r = runRead(line)
      return r.at != null && skillCell(r.runLine, SKILL_HORIZON, FUTURES_RRMSE, r.at).n > 0
    })
    .reduce<ProcCommodityId | null>((best, line) => (best == null || reqs.get(line)!.p50 > reqs.get(best)!.p50 ? line : best), null)
  let skillVsFutures: CommitteeReportView['sixNumbers']['skillVsFutures'] = { value: null, scoredOrigins: 0, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: true }
  if (skillLine == null) notes.push(`${N.skill}: no line has a scored backtest — ${BACKTEST_FIX}`)
  else {
    const r = runRead(skillLine)
    const cell = skillCell(r.runLine, SKILL_HORIZON, FUTURES_RRMSE, r.at!)
    skillVsFutures = { value: cell.value, scoredOrigins: cell.n, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: cell.n < MIN_SCORED_ORIGINS }
    const gate = gateByHorizon(r.run!.id).find((g) => g.horizon === SKILL_HORIZON)
    notes.push(
      `${N.skill}: ${label(skillLine)} (the largest 12-month P50 among the lines with scored origins), the ensemble at h${SKILL_HORIZON} of backtest #${r.run!.id}${r.runLine !== skillLine ? ` (${label(r.runLine)}'s run)` : ''}: rRMSE ${cell.value == null ? '—' : num(cell.value, 3)} vs the futures strip over ${cell.n} origins — ${gateVerdict(gate)}`,
    )
  }
  for (const r of runReads.values()) if (r.run != null && r.at != null) sources.push({ name: `proc_forecast_scores: backtest #${r.run.id} of ${label(r.runLine)} (expanding window)`, url: null, date: r.run.dataThrough ?? r.run.finishedAt?.slice(0, 10) ?? null })

  // Decisions: the cards of the window.
  const d = decisionsOf(lines, asOf, opts.persona, { from, to })
  notes.push(...d.notes)
  for (const run of d.runs) sources.push({ name: `proc_strategy_runs #${run.id}: the ${run.commodity ? label(run.commodity) : 'group'} recommend run`, url: null, date: run.asOf })

  // The Monthly plan (options program Stage 5): every line with a requirement, each from its latest run, compacted for paper.
  const plan = reportPlan(hedgePlanFor(reportLines.map((line) => ({ line, latest: latestRecommendations(line) })), asOf, repo.currentPolicy()))

  // Ladders: the window's cells of the lines with a requirement, cockpit order; the breach count over the cells served.
  const ladders: LadderView[] = reportLines.map((line) => {
    const l = ladderOf.get(line)!
    const served = l.cells.slice(0, REPORT_WINDOW_MONTHS)
    return { ...l, cells: served, summary: { ...l.summary, breaches: served.filter((c) => c.breaches.length > 0).length }, asset: assetOf(line) }
  })

  // Derivations of the figures on the report, and their sources.
  const ids = [requirement12mT.derivationId, ...reportLines.map((line) => reqs.get(line)!.derivationId), fx.tile.budgetDerivationId].filter((id): id is string => id != null)
  const derivations = [...new Set(ids)].map((id) => derivationView(id, asOf)).filter((x): x is Derivation => x != null)
  const allSources = dedupeSources(sourceList([...derivations.flatMap((x) => x.sources), ...sources], repo.listCoefficients()))

  const methodology = methodologyOf({
    from,
    to,
    policyVersion: coverage.policyVersion,
    risk: mark?.risk ?? null,
    markAsOf: mark?.asOf ?? null,
    asOf,
    runReads: [...runReads.values()],
    lines: reportLines,
    committee: d.committee,
    filled: d.filled,
  })

  const source = [
    'proc_requirements',
    `coverage ladder v${coverage.policyVersion}`,
    'proc_budgets',
    'landedCost@v1',
    exposure.provenance.source,
    mark ? `proc_marks_group (${mark.asOf})` : 'proc_marks_group (none)',
    d.runs.length ? `proc_strategy_runs ${d.runs.map((r) => `#${r.id}`).join(', ')}` : 'proc_strategy_runs',
    'proc_recommendations',
    'proc_forecast_scores',
    'proc_releases WASDE',
    'proc_fx_forwards',
  ].join(' · ')
  const note = [...(seededDemo() ? [DEMO_BOOK_NOTE] : []), ...new Set(notes)].join(' · ')
  return {
    ...stamp(opts.persona),
    asOf,
    period,
    preparedBy: opts.persona,
    fx: fx.tile,
    sixNumbers: {
      requirement12mT,
      priceProtectedPct,
      landedVsBudgetPct,
      ppvYtdPhp,
      // The frozen type says number: without a group mark the JSON carries null (header), never an invented 0.
      cfar95Php: mark?.risk.cfar95Php ?? null,
      skillVsFutures,
    },
    decisions: d.decisions,
    plan,
    ladders,
    ppvBridge: { legs, totalPhp: ppvYtdPhp ?? 0 },
    exposure: {
      openT,
      // Typed number (frozen): null on the wire without a BSP rate or a group mark (header).
      openPhp: openPhp as number,
      cfar95Php: (mark?.risk.cfar95Php ?? null) as number,
      pOverBudget: mark?.risk.budgetAtRisk ?? null,
      fxOpenUsd,
      earningsAtRiskPhp: mark?.risk.earningsAtRisk?.quarterlyMtmSwing95Php ?? null,
    },
    scorecard,
    derivations,
    sources: allSources,
    methodology,
    provenance: viewProvenance(source, asOf, { modeled: true, ...(note ? { note } : {}) }),
  }
}
