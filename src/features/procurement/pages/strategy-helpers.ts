import { ORIGIN_LABEL, type Origin, type ProcCommodityId } from '@shared/procurement'
import type { ValidationStatus } from '@shared/procurement/forecast'
import { STRATEGY_LABEL, type ClipRule, type EvidenceChip, type PolicyClip, type StrategyBacktestResult } from '@shared/procurement/strategy'
import { FX_MODES, type BacktestView, type CarryRead, type CfarView, type CoverageGapRow, type FxMode, type LandedCostView, type OriginComparisonRow, type RecommendationView, type SeasonalBlock, type StrategyView, type SubstitutionView, type WaterfallLeg } from '@shared/procurement-views'
import type { AssetId } from '@shared/universe'
import { monthLabel } from '../../../charts/procurement-util'
import { fmtDate, fmtNum, fmtPerTonne, fmtPhp, fmtSigned, fmtUsd, fmtUsdSigned } from '../../../design/format'
import type { ChipTone } from '../../../ui'
import { lineLabel } from './outlook-helpers'

// PURE reading of the Strategy view (no React, no DOM): which state the view is in, how the
// recommendation cards are grouped and folded, how each card's validation and forecast gate are
// worded, the seasonal block for the SeasonalPattern chart, the landed-cost and substitution reads,
// the decision backtest, the cost-at-risk rows and every sentence the page and the assistant
// summary share — so a reading's figures are the page's. Decisions (data/scratch/stage9/facts.md):
// (1) nothing is computed that the server owns: the forecast horizon comes from the server's chip
// (the view carries no origin), the side of a seasonal window is never read off the sign of its mean
// move (BuyWindow carries no side: decision 5a), and a figure the view does not carry is said to be
// missing, never filled; (2) decision 2's wording: a month without a forecast tilt shows the
// server's 'No forecast tilt: …' chip apart from its validation, which is then the line's STRATEGY
// backtest AS THE RUN READ IT — the card's own validation chip (kind 'forecast', label 'Strategy
// backtest …', recommend.ts) printed verbatim; only a card without that chip is worded from the
// view's backtest, and then only when it is the card's own line and still reads as the card's status
// (a backtest re-run after the recommend run is never quoted against the card); (3) decision 9's
// fold: a card with tonnes, a clip that changed the tonnes, an approval or an action stays on screen,
// the rest fold as 'N months inside policy' (authority, liquidity, margin and release-blackout rows are
// before = after by decision 10: they never unfold a card and are worded '<Rule>: <reason>', never
// 'Clipped by'); a month whose tonnes await approval (decision 20's chip, netted out of its gap) says
// so on its row and on the fold, since the gap table shows the ladder as booked; (4) no run
// (`runId == null`, read from the structure) is decision 16's sentence, naming the job and the
// command; each line names its own recommend run (one run per line, facts §5a).

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isArr = Array.isArray
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nullOr = (x: unknown, ok: (v: unknown) => boolean) => x === null || ok(x)

const isCard = (r: unknown): boolean =>
  isObj(r) && isNum(r.id) && typeof r.line === 'string' && typeof r.action === 'string' && typeof r.deliveryMonth === 'string' && isNum(r.sizeT) && isArr(r.evidence) && isArr(r.clips) && isArr(r.allowedActions) && isObj(r.coverage) && isObj(r.expectedSavingVsRatablePhp) && isObj(r.window) && isObj(r.tranches) && isArr(r.sizeRangeT)

/**
 * A 200 body that is a strategy view: every key the page and the summary read without a guard — the
 * lines, the calendar's three arrays, the cards (each with its evidence, clips, actions, coverage, window,
 * tranches and saving), the gap rows, and each nullable block with the arrays it is drawn from (the
 * seasonal envelope, ticks and windows; the substitution series and its current read; the landed legs,
 * origins, comparison rows and FX quote; the backtest results; the CFaR before side) and the provenance.
 * Anything else is a refusal, never a crash.
 */
export function isStrategyView(x: unknown): x is StrategyView {
  if (!isObj(x)) return false
  const { calendar, seasonal, substitution, landed, backtest, cfar } = x
  return (
    typeof x.asset === 'string' &&
    typeof x.line === 'string' &&
    isArr(x.lines) &&
    typeof x.asOf === 'string' &&
    nullOr(x.runId, isNum) &&
    isNum(x.policyVersion) &&
    isObj(calendar) &&
    isArr(calendar.months) &&
    isArr(calendar.components) &&
    isArr(calendar.total) &&
    nullOr(seasonal, (s) => isObj(s) && isArr(s.envelope) && isArr(s.monthTicks) && isArr(s.windows) && isObj(s.provenance)) &&
    nullOr(x.carry, isObj) &&
    isArr(x.recommendations) &&
    x.recommendations.every(isCard) &&
    isArr(x.coverageGap) &&
    nullOr(substitution, (s) => isObj(s) && isArr(s.dates) && isArr(s.ratio) && isArr(s.cornLandedPhpT) && isObj(s.current) && isObj(s.thresholds)) &&
    nullOr(landed, (l) => isObj(l) && isArr(l.legs) && isArr(l.origins) && isArr(l.byOrigin) && isObj(l.fx) && isNum(l.totalPhpT)) &&
    nullOr(backtest, (b) => isObj(b) && isArr(b.results) && isObj(b.period)) &&
    nullOr(cfar, (c) => isObj(c) && isObj(c.before)) &&
    isObj(x.provenance)
  )
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export const NO_RUN_TITLE = 'No strategy run yet'
/** Decision 16's sentence: what fills the page, named as the job and the command. */
export const NO_RUN_SENTENCE = 'No strategy run yet: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy'
/** Decision 16's sentence as the page prints it, the command as code. */
export const NO_RUN_LINE = 'No strategy run yet: run procurement.strategy (Data Center → Jobs) or `npm run proc:strategy`.'
/** The no-run body under its title: the job, the command and what a run writes. */
export const NO_RUN_TEXT = 'Run procurement.strategy from Data Center → Jobs, or `npm run proc:strategy` from the command line: it scores the purchase windows and writes up to twelve recommendations per line (a month without a requirement is skipped), sized inside the policy.'

/** No strategy run is stored for the asset: read from the structure (`runId`), never from a sentence. */
export const hasRun = (v: Pick<StrategyView, 'runId'>): boolean => v.runId != null

/** 'Yellow corn' or 'Milling wheat · Feed wheat': the lines the view covers. */
export function linesText(v: Pick<StrategyView, 'line' | 'lines'>): string {
  const lines = v.lines.length ? v.lines : [v.line]
  return lines.map(lineLabel).join(' · ')
}

/** 'run #14' or the no-run title. */
export const runText = (v: Pick<StrategyView, 'runId'>): string => (v.runId != null ? `run #${v.runId}` : NO_RUN_TITLE)

/**
 * The run the strip names: 'run #14' — or, when the lines' cards come from different recommend runs (one
 * run per line, facts §5a: wheat's milling and feed lines are run apart), each line with its own
 * ('Milling wheat run #7 · Feed wheat run #8'), so one line's cards are never credited to another's run.
 * A line without a card names no run; the no-run title without a run.
 */
export function runsText(v: Pick<StrategyView, 'runId' | 'line' | 'lines' | 'recommendations'>): string {
  if (v.runId == null) return NO_RUN_TITLE
  const own = cardGroups(v).filter((g): g is CardGroup & { runId: number } => g.runId != null)
  if (own.every((g) => g.runId === v.runId)) return runText(v)
  return own.map((g) => `${g.label} run #${g.runId}`).join(' · ')
}

/** The lines of the view in order: the served list, then any line a card names that the list does not. */
export function viewLines(v: Pick<StrategyView, 'line' | 'lines' | 'recommendations'>): ProcCommodityId[] {
  const out: ProcCommodityId[] = [...(v.lines.length ? v.lines : [v.line])]
  for (const r of v.recommendations) if (!out.includes(r.line)) out.push(r.line)
  return out
}

// ---------------------------------------------------------------------------
// Cards: shown, folded (decision 9), the policy rows and the tonnes awaiting approval
// ---------------------------------------------------------------------------

/** Tonnes within this of each other are equal: the engine's own tolerance for a binding clip (server/procurement/strategy/policy.ts TONNES_EPS, isBinding). */
export const CLIP_EPS = 1e-6

/** A clip that changed the tonnes (|after − before| > 1e-6 t, the engine's isBinding); authority, liquidity, margin and release-blackout rows are before = after (decision 10). */
export const bindingClip = (c: Pick<PolicyClip, 'before' | 'after'>): boolean => Math.abs(c.after - c.before) > CLIP_EPS

/**
 * Action cards shown in full per line: the nearest (the Overview's next action); every later action month is a one-line row
 * that opens into its full card, so a line with eleven months to layer reads as a list, not eleven walls of evidence.
 */
export const FEATURED_CARDS = 1

/** A card that stays on screen: tonnes to secure, a binding clip, an approval or an action the persona may take. */
export const isActionCard = (r: Pick<RecommendationView, 'sizeT' | 'clips' | 'approvalId' | 'allowedActions'>): boolean => r.sizeT > 0 || r.clips.some(bindingClip) || r.approvalId != null || r.allowedActions.length > 0

export interface CardGroup {
  line: ProcCommodityId
  label: string
  /** The recommend run of the line's cards (each line has its own run, facts §5a); null for a line without a card. */
  runId: number | null
  shown: RecommendationView[]
  folded: RecommendationView[]
}

/** The cards per line in the view's line order, each split into the cards shown and those folded ('N months inside policy'); the server's order is kept inside each group, and each group names the run of its own cards. */
export function cardGroups(v: Pick<StrategyView, 'line' | 'lines' | 'recommendations'>): CardGroup[] {
  return viewLines(v).map((line) => {
    const own = v.recommendations.filter((r) => r.line === line)
    return { line, label: lineLabel(line), runId: own[0]?.runId ?? null, shown: own.filter(isActionCard), folded: own.filter((r) => !isActionCard(r)) }
  })
}

/** '10 months inside policy' (decision 9). */
export const foldTitle = (n: number): string => `${fmtNum(n, 0)} ${n === 1 ? 'month' : 'months'} inside policy`

/** How each policy rule is named on a row that changes nothing. */
export const CLIP_RULE_LABEL: Record<ClipRule, string> = {
  max: 'Band maximum',
  p10cap: 'P10 cap',
  min: 'Minimum top-up',
  authority: 'Authority',
  liquidity: 'Liquidity',
  margin: 'Margin',
  value_restrict: 'Value restrict',
  release_blackout: 'Release blackout',
  hedge_ceiling: 'Hedge ceiling',
}

export interface PolicyNote {
  rule: ClipRule
  /** 'Release blackout' */
  label: string
  /** The engine's reason, verbatim. */
  reason: string
}

/**
 * The policy rows of a card that change nothing (before = after, decision 10: authority routes the
 * approval, liquidity and margin are not judged, a release blackout holds the tranches until the release),
 * worded '<Rule>: <reason>' — never 'Clipped by …: X → X'. The rows that changed the tonnes stay on the card.
 */
export const policyNotes = (r: Pick<RecommendationView, 'clips'>): PolicyNote[] => r.clips.filter((c) => !bindingClip(c)).map((c) => ({ rule: c.rule, label: CLIP_RULE_LABEL[c.rule] ?? c.rule, reason: c.reason }))

/** '3 tranches every 7 d, complete by 15 Dec 2026' (the card's words); '1 tranche, complete by …'; null without tranches. */
export function tranchesText(r: Pick<RecommendationView, 'tranches'>): string | null {
  const t = r.tranches
  if (!(t.count > 0)) return null
  return t.count === 1 ? `1 tranche, complete by ${fmtDate(t.completeBy)}` : `${fmtNum(t.count, 0)} tranches every ${fmtNum(t.cadenceDays, 0)} d, complete by ${fmtDate(t.completeBy)}`
}

/** Decision 20's chip opens with these words: its label (the engine's 'Awaiting approval'), or its value in an older shape. */
const AWAITING_HEAD = /^awaiting approval\b/i

/**
 * Decision 20's chip on a card — the tonnes of the line's subjects awaiting approval in its month, netted
 * out of the month's gap: kind 'coverage' with a label (or value) that OPENS with 'Awaiting approval'.
 * Never the month's coverage chip, which is also kind 'coverage', comes first and merely counts the tonnes
 * ('… 60,000 t awaiting approval counted'). Null when nothing awaits.
 */
export const awaitingChipOf = (r: Pick<RecommendationView, 'evidence'>): EvidenceChip | null => r.evidence.find((e) => e.kind === 'coverage' && (AWAITING_HEAD.test(e.label) || AWAITING_HEAD.test(e.value))) ?? null

/** 'Awaiting approval: 60,000 t (approval #12)' — decision 20's chip as one line; null when nothing awaits. */
export function awaitingText(r: Pick<RecommendationView, 'evidence'>): string | null {
  const c = awaitingChipOf(r)
  if (!c) return null
  return AWAITING_HEAD.test(c.label) ? `${c.label}: ${c.value}` : c.value
}

/** What the awaiting tonnes do on the card, and why the coverage gap table still shows them open. */
export const AWAITING_NOTE = 'counted as cover for this month, so the run never proposes them twice; the coverage gap table shows the ladder as booked (approved contracts and hedges only)'

/** The engine's unfixed-basis chip opens its label with these words (recommend.ts unfixedBasisChip). */
const UNFIXED_HEAD = /^on basis, futures not fixed\b/i

/**
 * The engine's unfixed-basis chip on a card: the month's counted basis contracts whose futures are not
 * fixed yet — counted as cover, so the month asks to fix them, never to buy the volume again (kind
 * 'coverage', label 'On basis, futures not fixed'). Like decision 20's chip it sits behind the card's
 * three evidence rows, so the page says it under the card. Null when none.
 */
export const unfixedChipOf = (r: Pick<RecommendationView, 'evidence'>): EvidenceChip | null => r.evidence.find((e) => e.kind === 'coverage' && UNFIXED_HEAD.test(e.label)) ?? null

/** 'On basis, futures not fixed: 7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again'; null when none. */
export function unfixedText(r: Pick<RecommendationView, 'evidence'>): string | null {
  const c = unfixedChipOf(r)
  return c ? `${c.label}: ${c.value}` : null
}

/** 'Mar ’27', 'Nov ’26 and Mar ’27', 'Nov ’26, Dec ’26 and Mar ’27': the months of the cards a test picks; null when none. */
function monthsWith(rs: readonly Pick<RecommendationView, 'evidence' | 'deliveryMonth'>[], pick: (r: Pick<RecommendationView, 'evidence'>) => boolean): string | null {
  const months = rs.filter(pick).map((r) => monthLabel(r.deliveryMonth))
  if (months.length === 0) return null
  return months.length === 1 ? months[0] : `${months.slice(0, -1).join(', ')} and ${months[months.length - 1]}`
}

/** The fold's mention of its months whose tonnes await approval ('tonnes awaiting approval counted as cover in Mar ’27'); null when none. */
export function foldAwaitingText(rs: readonly Pick<RecommendationView, 'evidence' | 'deliveryMonth'>[]): string | null {
  const list = monthsWith(rs, (r) => awaitingChipOf(r) != null)
  return list ? `tonnes awaiting approval counted as cover in ${list}` : null
}

/** The fold's mention of its months whose basis contracts still need their futures fixed ('basis futures to fix in Apr ’27'); null when none. */
export function foldUnfixedText(rs: readonly Pick<RecommendationView, 'evidence' | 'deliveryMonth'>[]): string | null {
  const list = monthsWith(rs, (r) => unfixedChipOf(r) != null)
  return list ? `basis futures to fix in ${list}` : null
}

/** The card a hash ('#rec-101') points at; null for any other hash. */
export function recIdFromHash(hash: string | null | undefined): number | null {
  const m = /^#rec-(\d+)$/.exec(hash ?? '')
  return m ? Number(m[1]) : null
}

/** '71.8%' (one decimal: the card's coverage) and '85%' (whole: a band figure); an em dash when missing. */
export const pctText = (v: number | null | undefined, dp = 1): string => (isNum(v) ? `${fmtNum(v, dp)}%` : '—')

// ---------------------------------------------------------------------------
// Forecast gate and validation (decisions 1 and 2)
// ---------------------------------------------------------------------------

/** The validation chip's label opens with these words (recommend.ts VALIDATION_CHIP_LABEL, 'Strategy backtest (ladder_model vs ratable)'; the client cannot import the server's constant). */
const VALIDATION_HEAD = /^Strategy backtest\b/

/** The engine's validation chip: kind 'forecast' (EvidenceKind has no validation kind), labelled 'Strategy backtest …' (decision 2). */
export const isValidationChip = (e: Pick<EvidenceChip, 'kind' | 'label'>): boolean => e.kind === 'forecast' && VALIDATION_HEAD.test(e.label)

/** The card's validation chip — its line's strategy backtest as the run read it; null when the card carries none (a view that predates it). */
export const validationChipOf = (r: Pick<RecommendationView, 'evidence'>): EvidenceChip | null => r.evidence.find(isValidationChip) ?? null

/** The card's forecast chip (the forecast SIGNAL's, kind 'forecast'), as the server worded it — never the validation chip, which shares its kind, wherever either sits; null when the card carries none. */
export const forecastChipOf = (r: Pick<RecommendationView, 'evidence'>): EvidenceChip | null => r.evidence.find((e) => e.kind === 'forecast' && !isValidationChip(e)) ?? null

/** A forecast tilt is applied to the card: its forecast chip takes a stance (a gated month's chip is 'absent'). */
export const tiltApplied = (r: Pick<RecommendationView, 'evidence'>): boolean => {
  const chip = forecastChipOf(r)
  return chip != null && chip.stance !== 'absent'
}

/** The forecast line of a card: the server's chip — 'No forecast tilt: futures wins at h5' alone, or the tilt's label with its value; null without a chip. */
export function forecastNote(r: Pick<RecommendationView, 'evidence'>): string | null {
  const chip = forecastChipOf(r)
  if (!chip) return null
  return chip.stance === 'absent' ? chip.label : `${chip.label}: ${chip.value}`
}

/**
 * Why a line has no decision backtest at all (facts §5a: sugar, molasses, ethanol and malt); absent for a
 * line that has one (corn, both wheats, soybean meal). The engine's own words: sugar is
 * server/procurement/strategy/service.ts SUGAR_NO_BACKTEST, the others backtest/paths.ts backtestLineOf.
 */
export const NO_DECISION_BACKTEST: Partial<Record<ProcCommodityId, string>> = {
  sugar: 'No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only)',
  molasses: 'No decision backtest: cash-only / regulated line (molasses: SRA-regulated, no free price series)',
  ethanol: 'No decision backtest: cash-only / regulated line (ethanol: bought-in, no reference price)',
  malt: 'No decision backtest: cash-only / regulated line (malt: no listed future, priced by supplier contract)',
}

/** The validation of a line whose strategy backtest has not run yet (service.ts NO_STRATEGY_BACKTEST). */
export const NO_STRATEGY_BACKTEST = 'No strategy backtest yet'

/** The job and the command that store the decision backtests — the engine's words (service.ts STRATEGY_BACKTEST_FIX), the command as code. */
export const backtestCommand = (): string => 'run `npm run proc:backtest -- kind=strategy` or `npm run proc:strategy -- backtest=yes` (the Data Center’s Run now starts the price-forecast backtest, procurement.backtest’s default kind)'

/** A strategy backtest validates when its ladder_model saving vs ratable has a 95 % CI lower bound above 0 AND a permutation p below this (decision 2; recommend.ts BACKTEST_P_MAX). */
export const BACKTEST_P_MAX = 0.1

/** The ladder_model row of a backtest (the strategy a recommendation is validated by); null without one. */
export const ladderModelOf = (b: Pick<BacktestView, 'results'> | null | undefined): StrategyBacktestResult | null => b?.results.find((r) => r.strategy === 'ladder_model') ?? null

/** The permutation p of the model tilt and its number of shifts: the ladder_model row's, else the view's p alone. */
export function permutationOf(b: Pick<BacktestView, 'results' | 'permutationP'> | null | undefined): { p: number | null; nShifts: number | null } {
  const perm = ladderModelOf(b)?.permutation ?? null
  if (perm) return { p: perm.pValue, nShifts: perm.nShifts }
  return { p: b?.permutationP ?? null, nShifts: null }
}

/** A p-value in words: two decimals, '< 0.01' below them; an em dash when missing. */
export const pText = (p: number | null | undefined): string => (!isNum(p) ? '—' : p < 0.01 ? '< 0.01' : fmtNum(p, 2))

/** 'p 0.08 over 78 shifts' (the permutation p with its number of shifts, facts §4). */
export function permutationText(b: Pick<BacktestView, 'results' | 'permutationP'> | null | undefined): string {
  const { p, nShifts } = permutationOf(b)
  if (p == null) return 'permutation test not run'
  return `p ${pText(p)}${nShifts != null ? ` over ${fmtNum(nShifts, 0)} circular shifts` : ''}`
}

const STATUS_WORD: Record<ValidationStatus, string> = { passed: 'passed', failed: 'failed', untested: 'untested' }

/** The status decision 2 gives a backtest from its ladder_model row (recommend.ts strategyBacktestRead's rule); null without a ladder_model row. */
export function backtestStatusOf(b: Pick<BacktestView, 'results' | 'permutationP'> | null | undefined): Exclude<ValidationStatus, 'untested'> | null {
  const m = ladderModelOf(b)
  if (!m) return null
  const { p } = permutationOf(b)
  return m.savingPhpPerT.ciLo > 0 && p != null && p < BACKTEST_P_MAX ? 'passed' : 'failed'
}

/**
 * A card's validation line (decision 2). Where a forecast tilt is applied, the forecast gate validates the
 * card. Otherwise its line's STRATEGY backtest does, as the recommend run read it: the card's own validation
 * chip, verbatim — the same read as its validation status, whatever backtest ran since. Only a card without
 * that chip is worded here: from the view's backtest when it is the card's own line AND still reads as the
 * card's status (recommend.ts's three failed branches: the CI with 'permutation not run', the CI with the
 * p when the CI failed, the p alone), else by the status alone; a line without a decision backtest by
 * design says why.
 */
export function validationNote(r: Pick<RecommendationView, 'line' | 'validation' | 'evidence'>, backtest: BacktestView | null): string {
  if (tiltApplied(r)) {
    const h = /\bh(\d+)\b/.exec(forecastChipOf(r)?.label ?? '')?.[1]
    return `Forecast gate ${STATUS_WORD[r.validation]}${h ? ` at h${h}` : ''}: the model tilt is applied`
  }
  const chip = validationChipOf(r)
  if (typeof chip?.value === 'string' && chip.value.trim() !== '') return chip.value
  const own = backtest != null && backtest.line === r.line ? backtest : null
  const m = backtestStatusOf(own) === r.validation ? ladderModelOf(own) : null
  const { p } = permutationOf(own)
  if (r.validation === 'passed') {
    if (m) return `Strategy backtest: saving vs ratable ${fmtPerTonne(m.savingPhpPerT.mean, 'PHP')}, CI ${fmtPhp(m.savingPhpPerT.ciLo)} … ${fmtPhp(m.savingPhpPerT.ciHi)}, p ${pText(p)}`
    return `Strategy backtest of ${lineLabel(r.line)}: significant saving vs ratable`
  }
  if (r.validation === 'failed') {
    if (m) {
      const ci = `CI ${fmtPhp(m.savingPhpPerT.ciLo)} … ${fmtPhp(m.savingPhpPerT.ciHi)}`
      return `Strategy backtest: no significant saving vs ratable (${p == null ? `${ci}, permutation not run` : p < BACKTEST_P_MAX ? `${ci}, p ${pText(p)}` : `p ${pText(p)}`})`
    }
    return `Strategy backtest of ${lineLabel(r.line)}: no significant saving vs ratable`
  }
  return NO_DECISION_BACKTEST[r.line] ?? NO_STRATEGY_BACKTEST
}

// ---------------------------------------------------------------------------
// Calendar, carry and the seasonal block
// ---------------------------------------------------------------------------

/** The gated components of the calendar with their reasons ('Validated model tilt: futures wins at h5: …'). */
export function gatedComponents(cal: StrategyView['calendar']): { label: string; reason: string }[] {
  return cal.components.filter((c) => c.gated).map((c) => ({ label: c.label, reason: c.gateReason ?? 'gated' }))
}

const CARRY_VERDICT: Record<CarryRead['verdict'], string> = { buy_deferred_paper: 'Buy deferred paper', build_stock: 'Build stock', neutral: 'Neutral' }

/** The carry read in one line ('Curve carry +$5.1 /t vs physical carry $12.4 /t over the spread's months → Buy deferred paper'); null without one. */
export function carryText(c: CarryRead | null): string | null {
  if (!c) return null
  const spread = c.spreadUsdT == null ? 'Curve carry not read' : `Curve carry ${fmtUsdSigned(c.spreadUsdT, 1)} /t`
  const physical = c.physicalCarryUsdT == null ? 'physical carry not priced' : `physical carry ${fmtUsd(c.physicalCarryUsdT, 1)} /t over the spread's months`
  return `${spread} vs ${physical} → ${CARRY_VERDICT[c.verdict] ?? c.verdict}${c.trending ? ' (the curve is trending: carry gives no signal)' : ''}`
}

/** The windows table shows at most this many (the quant engine's list holds near-duplicates: facts §5a notes). */
export const SEASONAL_WINDOWS_MAX = 5

export interface WindowRow {
  key: string
  /** "Jul ’27 → Oct ’27" */
  span: string
  /** The mean PRICE move over the window, its own sign (never the buyer's side: decision 5a). */
  move: string
  won: string
  years: string
  oos: ValidationStatus
}

/** The block's windows as table rows: one per distinct month span (the first, the quant engine's rank), at most SEASONAL_WINDOWS_MAX, with how many were left out. */
export function seasonalWindows(block: Pick<SeasonalBlock, 'windows'>): { rows: WindowRow[]; hidden: number } {
  const seen = new Set<string>()
  const rows: WindowRow[] = []
  for (const w of block.windows) {
    const key = `${w.entryMonth}|${w.exitMonth}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ key, span: `${monthLabel(w.entryMonth)} → ${monthLabel(w.exitMonth)}`, move: `${fmtSigned(w.meanPct, 1)} %`, won: isNum(w.winRate) ? `${fmtNum(w.winRate * 100, 0)}%` : '—', years: isNum(w.years) ? fmtNum(w.years, 0) : '—', oos: w.oos })
  }
  return { rows: rows.slice(0, SEASONAL_WINDOWS_MAX), hidden: Math.max(0, rows.length - SEASONAL_WINDOWS_MAX) }
}

/** The walk-forward status behind the windows (one per root, decision 3); null when the block lists none or the windows disagree (each row then shows its own). */
export function seasonalStatus(block: Pick<SeasonalBlock, 'windows'>): ValidationStatus | null {
  const statuses = [...new Set(block.windows.map((w) => w.oos))]
  return statuses.length === 1 ? statuses[0] : null
}

/**
 * The envelope can be drawn: the SeasonalPattern chart draws a DAILY envelope (the quant engine's
 * SeasonalityDetail rows), breaking its lines at every missing day, so an envelope served at sparse
 * points would draw an empty axis — it is said instead, never interpolated.
 */
export function seasonalDrawable(block: Pick<SeasonalBlock, 'envelope'>): boolean {
  const e = block.envelope
  for (let i = 1; i < e.length; i++) if (e[i].doy - e[i - 1].doy === 1 && (e[i].p50 ?? e[i].mean) != null && (e[i - 1].p50 ?? e[i - 1].mean) != null) return true
  return false
}

/** Why the envelope is not drawn: how many points it is served at. */
export const sparseSeasonalText = (block: Pick<SeasonalBlock, 'envelope'>): string => `The seasonal envelope is served at ${fmtNum(block.envelope.length, 0)} points, not day by day: the pattern chart draws a daily envelope only. The windows below are the series' own.`

/** Why no seasonal envelope is served: the calendar's seasonal reason when gated, else the page's sentence. */
export function noSeasonalText(v: Pick<StrategyView, 'calendar' | 'line'>): string {
  const reason = v.calendar.components.find((c) => c.key === 'seasonal')?.gateReason
  return reason ? `No seasonal envelope for ${lineLabel(v.line)}: ${reason}` : `No seasonal envelope for ${lineLabel(v.line)}: the quant engine stores no seasonality for its series (run quant.recompute from Data Center → Jobs).`
}

// ---------------------------------------------------------------------------
// Coverage gap
// ---------------------------------------------------------------------------

/** The P10 cap binds below the band's maximum (BE: the 'capped' chip). */
export const gapCapped = (g: Pick<CoverageGapRow, 'p10CapPct' | 'maxPct'>): boolean => g.p10CapPct != null && g.maxPct != null && g.p10CapPct < g.maxPct - 1e-9

/** The gap to the raw band target differs from the reachable one (the cap trims it). */
export const capTrimsGap = (g: Pick<CoverageGapRow, 'gapToTargetT' | 'gapToBandTargetT'>): boolean => g.gapToTargetT != null && g.gapToBandTargetT != null && Math.abs(g.gapToBandTargetT - g.gapToTargetT) > 0.5

/** '90–95%' (the effective corridor), an em dash when it is not served. */
export const corridorText = (g: Pick<CoverageGapRow, 'effectiveMinPct' | 'effectiveMaxPct'>): string => (g.effectiveMinPct == null || g.effectiveMaxPct == null ? '—' : `${fmtNum(g.effectiveMinPct, 0)}–${fmtNum(g.effectiveMaxPct, 0)}%`)

/**
 * A gap row's target as the engine sizes against it: the band target capped at the effective maximum (the P10 cap where
 * it binds) — reachableCoverage's rule for the cards, and the target `gapToTargetT` is measured to — so a month never reads
 * 'target 100%' beside 'corridor 90–95%'. The band target alone without an effective maximum; null without a target. PURE.
 */
export function gapTargetPct(g: Pick<CoverageGapRow, 'targetPct' | 'effectiveMaxPct'>): number | null {
  if (!isNum(g.targetPct)) return null
  return isNum(g.effectiveMaxPct) ? Math.min(g.targetPct, g.effectiveMaxPct) : g.targetPct
}

/** The cap holds the reachable target under the band's own: the row names the band target beneath it, as the gap names the band gap. */
export const capHoldsTarget = (g: Pick<CoverageGapRow, 'targetPct' | 'effectiveMaxPct'>): boolean => {
  const t = gapTargetPct(g)
  return t != null && isNum(g.targetPct) && t < g.targetPct - 1e-9
}

/** The gap note under the table: it is the ladder as booked (approved contracts and hedges only); tonnes awaiting approval are netted on the cards (decision 20). */
export const GAP_NOTE = 'The target is the reachable one, the band target clipped by the P10 cap (the band’s own beneath, where the cap holds it), and the gap is measured to it, on the ladder as booked (approved contracts and hedges). Tonnes awaiting approval are netted on the recommendations, never twice. Hard rule: price-protected cover never exceeds the P10 (low-case) requirement.'

// ---------------------------------------------------------------------------
// Landed cost
// ---------------------------------------------------------------------------

export const FX_LABEL: Record<FxMode, string> = { spot: 'Spot', forward: 'Forward', budget: 'Budget', locked: 'Locked' }
export const FX_OPTIONS: readonly { value: FxMode; label: string }[] = FX_MODES.map((m) => ({ value: m, label: FX_LABEL[m] }))

/** The 'FX vs budget' leg (decision 13: the `fx` key, total at the selected FX less the total at the budget FX); null when not served. */
export const fxLegOf = (l: Pick<LandedCostView, 'legs'>): WaterfallLeg | null => l.legs.find((x) => x.key === 'fx') ?? null

/** The rate the served view is priced at, from the served quote (never the picked mode: a locked request may come back forward). */
export function fxRateText(l: Pick<LandedCostView, 'fx' | 'fxMode' | 'budgetFxRate'>): string {
  const q = l.fx
  const at = `${FX_LABEL[l.fxMode] ?? l.fxMode} USD/PHP ${fmtNum(q.usdPhp, 3)}`
  const src = [q.source, q.asOf ? fmtDate(q.asOf) : null].filter(Boolean).join(', ')
  const budget = l.budgetFxRate != null && l.fxMode !== 'budget' ? ` · budget rate ${fmtNum(l.budgetFxRate, 3)}` : ''
  return `Priced at ${at}${src ? ` (${src})` : ''}${budget}`
}

/** The served mode differs from the one asked for (a locked request answered at the forward rate): said, never silent. */
export const fxFellBack = (asked: FxMode, l: Pick<LandedCostView, 'fxMode'>): boolean => asked !== l.fxMode

/** 'US — United States' */
export const originName = (o: Origin): string => ORIGIN_LABEL[o] ?? o

/** The duty basis of an origin row: 'MFN 5%', 'AANZFTA 0%', the quota bucket on the origin priced, 'Domestic: no duty'. */
export function dutyText(row: Pick<OriginComparisonRow, 'route' | 'dutyPct' | 'dutyRegime' | 'origin'>, l?: Pick<LandedCostView, 'origin' | 'tariff'> | null): string {
  if (row.route === 'domestic') return 'Domestic: no duty'
  if (row.dutyPct == null) return '—'
  const pct = `${fmtNum(row.dutyPct, Number.isInteger(row.dutyPct) ? 0 : 1)}%`
  const bucket = l && l.origin === row.origin && l.tariff ? (l.tariff.quotaBucket === 'in' ? ' · in-quota' : l.tariff.quotaBucket === 'out' ? ' · out-of-quota' : '') : ''
  return `${row.dutyRegime ?? 'Duty'} ${pct}${bucket}`
}

/** "No budget for Yellow corn": neither the landed view nor CFaR carries the month a missing budget belongs to, so the page names the line (decision 14) and the server's notes name the months. */
export const noBudgetText = (line: ProcCommodityId): string => `No budget for ${lineLabel(line)}`

/** The server's notes that speak of a missing budget, verbatim (they can name the month). */
export const budgetNotes = (notes: readonly string[]): string[] => notes.filter((n) => /\bno budget\b/i.test(n))

// ---------------------------------------------------------------------------
// Substitution monitor (decision 5)
// ---------------------------------------------------------------------------

/** The monitor applies to the feed-energy pool's assets (corn, wheat). */
export const substitutionApplies = (asset: AssetId): boolean => asset === 'corn' || asset === 'wheat'

export const VERDICT_LABEL: Record<SubstitutionView['current']['verdict'], string> = {
  corn: 'Corn cheaper per unit of energy',
  wheat: 'Feed wheat cheaper per unit of energy',
  indifferent: 'Indifferent: inside the hurdle',
}

export const NOT_JUDGED = 'Not judged'

export interface SubstitutionRead {
  /** A current ratio is served: the verdict is a judgement. Without one the frozen 'indifferent' is never shown (facts §5a). */
  judged: boolean
  ratio: number | null
  verdict: string
  /** Corn landed at the current date and the feed-wheat price below which wheat wins, per species: corn × (ME ratio − hurdle). */
  breakEven: { cornPhpT: number; poultry: number; swine: number } | null
  /** The switch thresholds the verdict reads (ME ratio less the hurdle). */
  switches: { poultry: number; swine: number }
}

/** The history point the current read is: its date exactly, else the last date of its month (a monthly series); −1 when none. */
function currentIndex(s: Pick<SubstitutionView, 'dates' | 'current'>): number {
  const at = s.current.asOf
  if (at == null) return -1
  const exact = s.dates.indexOf(at)
  if (exact >= 0) return exact
  for (let i = s.dates.length - 1; i >= 0; i--) if (s.dates[i].slice(0, 7) === at.slice(0, 7)) return i
  return -1
}

export function substitutionRead(s: SubstitutionView): SubstitutionRead {
  const t = s.thresholds
  const switches = { poultry: t.poultry - t.hurdlePct, swine: t.swine - t.hurdlePct }
  const ratio = isNum(s.current.ratio) ? s.current.ratio : null
  if (ratio == null) return { judged: false, ratio: null, verdict: NOT_JUDGED, breakEven: null, switches }
  const corn = s.cornLandedPhpT[currentIndex(s)] ?? null
  return {
    judged: true,
    ratio,
    verdict: VERDICT_LABEL[s.current.verdict] ?? s.current.verdict,
    breakEven: isNum(corn) && corn > 0 ? { cornPhpT: corn, poultry: corn * switches.poultry, swine: corn * switches.swine } : null,
    switches,
  }
}

/** The LP's state (decision 5: descoped to the break-even rule); null when a solved LP is served. */
export function lpState(s: Pick<SubstitutionView, 'lpStatus' | 'shadowPrices'>): { title: string; text: string } | null {
  if (s.lpStatus === 'ok' && s.shadowPrices && s.shadowPrices.length > 0) return null
  if (s.lpStatus === 'unavailable') return { title: 'Least-cost ration LP unavailable', text: 'The LP solver is not available on this machine; the break-even rule above stands in for it.' }
  return { title: 'Least-cost ration LP not run', text: 'Descoped to the break-even rule: feed wheat is preferred for a species when its landed price falls below corn × (ME ratio − hurdle). No shadow prices are computed.' }
}

// ---------------------------------------------------------------------------
// Decision backtest and cost at risk
// ---------------------------------------------------------------------------

/** The regime chip of a backtest: survives, does not, or not tested. */
export function regimeChip(robust: boolean | null): { label: string; tone: ChipTone } {
  if (robust === true) return { label: 'Survives regimes', tone: 'strong' }
  if (robust === false) return { label: 'Not regime-robust', tone: 'watch' }
  return { label: 'Regimes not tested', tone: 'neutral' }
}

export type BacktestState = { kind: 'served'; backtest: BacktestView } | { kind: 'none'; title: string; text: string }

/**
 * A line's decision backtest on the Evidence tab: the view's own (it serves the backtest of `view.line`
 * only), the explicit reason of a line that has none by design (facts §5a), the command for a line that
 * has none yet, or — for the other line of a multi-line asset — that the view serves one line's backtest.
 */
export function backtestState(v: Pick<StrategyView, 'line' | 'backtest'>, line: ProcCommodityId): BacktestState {
  const reason = NO_DECISION_BACKTEST[line]
  if (reason) return { kind: 'none', title: `${lineLabel(line)}: no decision backtest`, text: reason }
  if (line === v.line) {
    if (v.backtest && v.backtest.line === line) return { kind: 'served', backtest: v.backtest }
    return { kind: 'none', title: `No decision backtest of ${lineLabel(line)} yet`, text: `No strategy backtest is stored for ${lineLabel(line)}: ${backtestCommand()}.` }
  }
  return { kind: 'none', title: `${lineLabel(line)}: not in this view`, text: `The strategy view serves the decision backtest of ${lineLabel(v.line)} only; ${lineLabel(line)} has its own run.` }
}

/** 'Policy ladder + signal tilt' (the shared strategy labels). */
export const strategyLabel = (s: StrategyBacktestResult['strategy']): string => STRATEGY_LABEL[s] ?? s

/** '₱460 /t [₱110, ₱810]' — the saving vs ratable with its 95 % CI. */
export const savingText = (r: Pick<StrategyBacktestResult, 'savingPhpPerT'>): string => `${fmtPerTonne(r.savingPhpPerT.mean, 'PHP')} [${fmtPhp(r.savingPhpPerT.ciLo)}, ${fmtPhp(r.savingPhpPerT.ciHi)}]`

export interface CfarRow {
  label: string
  p5: number
  p50: number
  p95: number
  expected: number
}

/** The RangeBars rows: before, and after the proposed actions when served. */
export function cfarRows(c: Pick<CfarView, 'before' | 'after'>): CfarRow[] {
  const row = (label: string, s: CfarView['before']): CfarRow => ({ label, p5: s.p5Php, p50: s.p50Php, p95: s.p95Php, expected: s.expectedPhp })
  return [row('Before', c.before), ...(c.after ? [row('After', c.after)] : [])]
}

/** '+0.25' — a calendar score as the WindowCalendar prints it. */
export const scoreText = (v: number | null | undefined): string => (isNum(v) ? fmtSigned(v, 2) : '—')
