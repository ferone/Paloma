// BFF of the Commodity Procurement pages (contract.md §3.4c, Stage 6 part 1): composes the Stage 5
// services into the view shapes of shared/procurement-views.ts — overviewView (the CFO cockpit),
// requirementsView (the plan matrix), bookView (positions, coverage, MTM, approvals, audit, policy),
// derivationView (the drawer), outlookView (Stage 8) and strategyView (Stage 9, with the
// recommendation → decision → approval seam, approvalFromRecommendation: see the Strategy section's
// header) — and owns the two row mappers the domain router already serves under /policy and
// /approvals (policyView, approvalRow), moved here so the Book reads the same sentences without
// re-wrapping those paths. The Overview's next action is the procurement:strategy artifact's
// (decision 16, B6). Decisions a reader must know:
// - One ladder pass per view: coverageFor({ asOf }) once, handed to exposureView as the mark job
//   does, so the overview status, the book ladders and the MTM never disagree. "Next N months" is
//   the hub's: the first N cells from the as-of month (the requirements matrix spans the as-of
//   month and 23 more; the 12-month figures are the as-of month and 11 more, the window
//   requirements.ts nationalShare compares).
// - A figure that cannot be priced is null with its reason in provenance.note, never 0: a line's
//   budget is the stored row of the month after the as-of month known at the as-of (budgetFor), its
//   landed cost the BUDGET_ORIGINS route for that same month off the one FX resolver's spot, served
//   as the COGS figure (effectiveCostPhpT, what a budget row carries) and only when the price chain
//   is complete (landedCost.ts complete()). An MTM row needs both; a line missing either is left
//   out and named.
// - A requirement cell's state follows its resolved source: 'actual' for an actual row, 'client'
//   for a plan row (an admin plan or a CFO override: the client's figure either way, the chip flip
//   the contract names), 'modeled' for a modeled row (its stamp, if any, read through figureState).
//   Its derivationId is the modeled row's anchor, so the drawer opens on the modeled figure a plan
//   replaced, stamp and all. A line's overview state is the hub's weakest-source rule over its 12
//   resolved months (requirements.ts resolveRequirements: any modeled month keeps the figure
//   Modeled, none leaves it the client's, all actual is Actual), except that a CFO override in
//   force on any of its months flips it to 'client' — the override is the one client hand on the
//   figure and the chip follows it; an asset row applies the same rule over its lines. A window
//   holding fewer than 12 stored months is served as the stored sum and named in the note (the
//   national-share panel annualises instead). The 12-month figures (a line's, an asset's) anchor a
//   window-sum derivation of their own (sumDerivation: Σ of the resolved months with one input per
//   line and month), so the drawer opens on the number that was clicked, never on one business
//   unit's month; the national-share panel keeps the first modeled cell as its anchor because the
//   scale prior lives there.
// - Policy status of a line (ProcOverviewLine's rule): over the next 12 cells a breach beats a
//   binding cap beats in band — a capped cell is read through its breaches (below_min under its
//   lowered floor, above_max over the cap or the P10 cap) — unlike the cell precedence
//   shared/procurement/coverage.ts applies and the six-month hub strip (coverageSummaryAll) keeps.
// - A pinned as-of pins the stores it can: the stock counts (listInventory asOfMax), the group
//   mark (the latest on or before it, else null totals with a note) and the budgets; the open
//   alerts are the live set the latest mark raised, and the note says so. The group PPV YTD is
//   withheld (null, the lines named) when any line with delivered contracts could not be priced: a
//   partial sum would read as the group's variance.
// - The FX tile names the BSP tick only when the resolver's label says BSP (the demo's dated
//   snapshot included, labelled 'snapshot:BSP …'); another spot source leaves bspRate null and
//   travels in the label. 'fx_budget_rate' is derived here from the stored strip (derivationView),
//   so the Modeled budget rate opens a drawer like every other modeled figure.
// - Alert routes follow the contract's IA (path tabs under /procurement/book), the regime strip
//   reads ENSO from macro_series (ENSO_ONI / ENSO_RONI) and the policy events in force on the
//   as-of or starting within 120 days; nothing is invented where a feed has not run (Stage 7).
// - Book rows: a contract's USD value is its fixed price, or the fixed futures leg plus basis with
//   the unfixed share at the stored settle (null without one); hedge marks sit on the premium basis
//   for options (exposure.ts commodityHedgeMtm) and at the spot for FX legs; a closed or expired
//   leg marks at its close (0 for an option that expired worthless) and its realised P&L is
//   converted at the as-of spot, not the close-date rate — one FX tick on every surface, the book
//   note says so; the MTM split's basis is the policy default on both sides, so its basis effect
//   is 0 until a fixed basis is observed (noted); a supplier's contract count is the book its
//   volume share counts (approved, open, shipped, delivered); supplier OTIF is null (no delivery
//   record exists); the basis monitor serves the KE–ZW and Gulf corn series only when the stores
//   hold both legs, else [] with the job that fills them.
import { basename } from 'node:path'
import type { Provenance } from '../../shared/api.js'
import type { z } from 'zod'
import {
  BUSINESS_UNITS,
  canAdvise,
  FORECAST_METHODS,
  FORECAST_METHOD_IDS,
  HEDGE_ROOT_SPECS,
  ORIGINS,
  PERSONAS,
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  QUOTA_LINES,
  addMonths,
  checkTransition,
  commoditiesForAsset,
  contractInputSchema,
  decisionInputSchema,
  doaLimitPhp,
  figureState,
  hedgeInputSchema,
  collarInputSchema,
  type CollarInput,
  isFxHedge,
  isProcCommodity,
  lotTonnes,
  monthEnd,
  monthOf,
  monthRange,
  monthsAhead,
  optionsPolicy,
  usdEquivalent,
  type AlertKind,
  type Approval,
  type ApprovalLadder,
  type ApprovalSubject,
  type BudgetRow,
  type BusinessUnit,
  type Coefficient,
  type Contract,
  type CoverageCell,
  type ConfidenceTier,
  type CoverageStatus,
  type Currency,
  type Decision,
  type DecisionAction,
  type Derivation,
  type DerivationInput,
  type FigureState,
  type Fixation,
  type ForecastFamily,
  type ForecastMethodId,
  type FxQuote,
  type Hedge,
  type HedgeRoot,
  type LandedCostInput,
  type LandedCostResult,
  type MetricId,
  type Origin,
  type Persona,
  type ProcAction,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcPolicyVersion,
  type ProcState,
  type QuotaBucket,
  type RequirementLine,
  type ResolvedRequirement,
  type SourceRef,
  type WaterfallStep,
} from '../../shared/procurement.js'
import type {
  ApprovalRow,
  BasisSeries,
  BookView,
  CoefficientView,
  ContractRow,
  CoverageGapRow,
  DoaLimitView,
  FanView,
  FxMode,
  HedgePlanView,
  PlanExpiry,
  HedgePositionAction,
  FxTile,
  HedgeRow,
  LadderView,
  LandedCostView,
  LandedSnapshot,
  MtmRow,
  NationalShareRow,
  OriginComparisonRow,
  OutlookView,
  OverrideLogRow,
  PolicyView,
  ProcAlert,
  ProcOverview,
  ProcOverviewLine,
  ProcOverviewRow,
  RecommendationView,
  RegimeFlag,
  RegimeStrip,
  RequirementCell,
  RequirementsView,
  SeasonalityPrior,
  SkillCell,
  SkillGrid,
  StrategyView,
  SupplierRow,
  WaterfallLeg,
  WindowCalendarView,
} from '../../shared/procurement-views.js'
import { ARTIFACTS, type ProcurementStrategyAssetLite, type ProcurementStrategyLite } from '../../shared/artifacts.js'
import type { RecommendationAction, StrategyInstrument } from '../../shared/procurement/strategy.js'
import { DRIVER_FIX } from '../../shared/procurement/drivers.js'
import {
  FORECAST_LINE_BY_ASSET,
  HEDGEHOG_BACKTEST_VINTAGES,
  HORIZON_BUCKET_IDS,
  HORIZONS,
  MIN_SCORED_ORIGINS,
  MIN_TARGET_BARS,
  MIN_TRAIN_MONTHS,
  OUTLOOK_HEADLINE_BUCKET,
  RELIABILITY_HORIZON,
  noOriginWarning,
  priceRunLine,
  type ForecastPoint,
  type ForecastScore,
  type HorizonBucket,
  type LeaderboardRow,
  type LiveForecast,
  type MethodFamilyLabel,
  type QuantileKey,
  type ValidationStatus,
} from '../../shared/procurement/forecast.js'
import { landedCost, tariffFor } from '../../shared/procurement/landedCost.js'
import { procSeries } from '../../shared/procurement/series.js'
import { MONTH_CODES, UNIVERSE, usdPerTonne, type AssetId } from '../../shared/universe.js'
import { dbPath } from '../db/client.js'
import { readArtifact, readDailyBars } from '../db/repo.js'
import { readMacro } from '../db/shared-repo.js'
import { bookTag } from './alerts.js'
import { coverageFor } from './coverage.js'
import { trackedReleaseState, type ReleaseState } from './data/calendar.js'
import { driversView } from './data/drivers.js'
import { SEASON_CENTRE_MONTH, ensoState } from './data/enso.js'
import { readReleases, readSeries } from './data/repo.js'
import { STOCKS_TO_USE, wasdeSeriesKey } from './data/wasde.js'
import { recordDecision } from './decisions.js'
import { collarLegs, optionFieldsAtBooking } from './optionBook.js'
import { derivativeActorRefusal, expiryOf } from './optionActions.js'
import { businessDaysBetween } from '../../shared/procurement/optionLifecycle.js'
import { cachedOptionMarket, priceOption, type OptionMarketCache } from './optionPricer.js'
import { commodityHedgeMtm, expiredWorthless, exposureView, optionMarketOf, fiscalYearOf, fxLegMtmPhp, ppvAttribution, realisedPnlUsd, type PpvComponents } from './exposure.js'
import { wasdeStocksToUseCovariate } from './forecast/covariates.js'
import { gateByBucket, gateByHorizon, getRun, latestLiveOrigin, latestRun, readFva, readLive, readPoints, readScores, type BucketGate, type ForecastRunRecord, type HorizonGate } from './forecast/repo.js'
import { WASDE_COMMODITY_BY_ASSET, futuresStrip } from './forecast/strip.js'
import { buildTargetSeries, priceTargetSeries, readRootContractBars, targetRootOf, tradingCoverMonth } from './forecast/targets.js'
import { FX_FIX, budgetRate, dateOf, fxForward, fxQuoteFor, fxRate, governanceFx, type FxKind } from './fx.js'
import { actionsFor, submit, type GovernanceFx } from './governance.js'
import { BUDGET_ORIGINS, DEFAULT_ORIGINS, SETTLES_FIX, complete, resolveLandedInput, type ResolvedLanded } from './landedCost.js'
import { contractSymbol, coveringMonth, macroLatest, rootOf, settleFor } from './prices.js'
import type { PolicyEvent } from './reference-data.js'
import * as repo from './repo.js'
import { EMPTY_REQUIREMENTS_NOTE, coefficientDerivation, derivationDetail, nationalShare, overrideAllowed, resolveByEntity, resolveRequirements } from './requirements.js'
import { backtestViewOf } from './strategy/backtest/engine.js'
import { STRATEGY_MONTHS, coverageGapRow } from './strategy/coverage.js'
import { optionOverlayFor } from './strategy/options.js'
import { MIN_TONNES, ladderOfInstrument } from './strategy/policy.js'
import { hedgePlan, type OptionMark, type PlanPendingInput } from '../../shared/procurement/hedgePlan.js'
import { getRecommendation, latestRecommendations, latestStrategyBacktests, latestStrategyRun, linkRecommendation, type StoredRecommendation, type StrategyRun } from './strategy/repo.js'
import { readSeasonalSignal } from './strategy/seasonal.js'
import { STRATEGY_RUN_FIX, type StrategyRunSummary } from './strategy/service.js'
import { readSubstitution } from './strategy/substitution.js'

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Months the requirements matrix spans and the 12-month figures sum, from the as-of month (hub convention: the first N cells). */
export const REQUIREMENT_MONTHS = 24
export const SUMMARY_MONTHS = 12
/** Policy events starting within this many days ahead of the as-of join the regime strip. */
export const REGIME_LOOKAHEAD_DAYS = 120
/**
 * The Requirements page's demand scorecard. A quarter is scored only against recorded actual offtake, from a demand
 * forecast stored before it; the forecast store holds price targets only (no demand target is built), so the sentence
 * holds in every state and scoredQuarters stays 0 — nothing is backdated.
 */
export const SCORECARD_NOTE = 'Track record building (demand): no demand forecast is stored yet to score against actual offtake'
const ENSO_MISSING = `no ENSO series stored — ${DRIVER_FIX}`
const SEED_FIX = 'run DB_PATH=data/demo.db npm run proc:seed-demo'
const FX_BUDGET_ID = 'fx_budget_rate'
const ALERTS_NOTE = 'Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of'
const BASIS_SPLIT_NOTE = 'MTM variance split: basis at the policy default on both sides, so the basis effect is 0 until a fixed basis is observed'
const REALISED_FX_NOTE = 'Realised hedge P&L (closed and expired legs) is converted at the as-of spot, not the close-date rate'

export interface ViewOptions {
  /** ISO date (a datetime is truncated); today (UTC) when omitted. */
  asOf?: string
  persona: Persona
}

export const today = (): string => new Date().toISOString().slice(0, 10)
export const stamp = (persona: Persona) => ({ persona, authenticated: false as const })
/** A provenance whose source list is deduplicated (the composed services name some tables twice). */
export const provenance = (source: string, asOf: string | null, extra: Partial<Provenance> = {}): Provenance => ({ source: [...new Set(source.split(' · '))].join(' · '), asOf, ...extra })
/** The newest date among dated values (date parts); null when none. */
const latestDate = (dates: readonly (string | null | undefined)[]): string | null => dates.reduce<string | null>((m, d) => (d && (!m || d.slice(0, 10) > m) ? d.slice(0, 10) : m), null)
/** A number in a sentence without a locale dependency (titles and formulas are byte-stable): integer part grouped, at most `d` decimals, no trailing zeros, typographic minus. */
export function num(x: number, d = 4): string {
  const [int, frac = ''] = Math.abs(Number(x.toFixed(d))).toString().split('.')
  return `${x < 0 ? '−' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac ? `.${frac}` : ''}`
}
/** Thousands-grouped integer (rounded). */
export const grp = (x: number): string => num(Math.round(x), 0)
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const assetOf = (c: ProcCommodityId): AssetId => PROC_COMMODITIES[c].asset
const isOrigin = (x: string | null): x is Origin => x != null && (ORIGINS as readonly string[]).includes(x)
const utcMs = (date: string): number => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
const plusDays = (date: string, days: number): string => new Date(utcMs(date) + days * 86_400_000).toISOString().slice(0, 10)
export const seededDemo = (): boolean => Object.entries(repo.demoCounts()).some(([table, n]) => table !== 'proc_audit_log' && n > 0)
const demoStamp = () => ({ db: basename(dbPath()), seeded: seededDemo() })

// ---------------------------------------------------------------------------
// Approval rows (E's ApprovalRow over the hub's Approval) and the policy view — served by the
// router under /approvals and /policy and reused by the Book
// ---------------------------------------------------------------------------

/** The action whose refusal headlines `blockedReason` when the persona can do nothing: the decision, then the execution, then the rest in table order. */
const HEADLINE_ORDER: readonly ProcAction[] = ['approve', 'execute', 'submit', 'escalate', 'reject', 'withdraw', 'supersede']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CURRENCY_SIGN: Record<Currency, string> = { USD: '$', AUD: 'A$', PHP: '₱' }
const SUBJECT_LABEL: Record<ApprovalSubject, string> = { contract: 'Contract', hedge: 'Hedge', budget: 'Budget', supplier_award: 'Supplier award', policy_exception: 'Policy exception' }
const LADDERS: readonly ApprovalLadder[] = ['physical', 'derivative']
/** 'Mar-2027' */
export const monthLabel = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]}-${month.slice(0, 4)}`
/** 'ZCH27' */
const symbolOf = (root: string, month: string): string => `${root}${MONTH_CODES[Number(month.slice(5, 7)) - 1]}${month.slice(2, 4)}`
/** 'futures' · 'call' · 'put' · 'swap' · 'forward' · 'ndf' · 'option' */
const instrumentLabel = (instrument: Hedge['instrument']): string => instrument.replace(/^(fx|option)_/, '').replace(/_/g, ' ')
const isOption = (h: Hedge): boolean => h.instrument.startsWith('option')

/** The contract's price in one phrase: 'ZCH27 + $50/t' (basis), '$420/t fixed', '<index>-linked', 'to be fixed'. */
function priceLine(c: Contract): string {
  if (c.priceType === 'fixed' && c.fixedPrice != null) return `${CURRENCY_SIGN[c.currency]}${num(c.fixedPrice)}/t fixed`
  if (c.priceType === 'basis' && c.futuresRoot && c.futuresMonth) return `${symbolOf(c.futuresRoot, c.futuresMonth)} ${(c.basis ?? 0) < 0 ? '−' : '+'} $${num(Math.abs(c.basis ?? 0))}/t`
  if (c.priceType === 'index') return `${c.indexRef ?? 'index'}-linked`
  return 'to be fixed'
}

/** E's ApprovalRow.title from the stored subject ('Corn 60,000 t US CFR, ZCH27 + $50/t, Mar-2027'); a subject that is not in the book reads as its key. */
function titleFor(a: Approval): string {
  const short = PROC_COMMODITIES[a.commodity].short
  if (a.subjectType === 'contract') {
    const c = repo.getContract(a.subjectId)
    if (c) return `${short} ${grp(c.quantityT)} t ${c.origin} ${c.incoterm}, ${priceLine(c)}, ${monthLabel(c.deliveryMonth)}`
  } else if (a.subjectType === 'hedge') {
    const h = repo.getHedge(a.subjectId)
    if (h && isFxHedge(h)) return `USD/PHP ${instrumentLabel(h.instrument)}, ${h.side} ${h.notionalUsd != null ? `$${grp(h.notionalUsd)}` : `${h.lots} lots`} at ${num(h.price)}, ${monthLabel(h.contractMonth)}`
    if (h?.structureKind === 'collar') {
      const put = repo.listHedges({ commodity: h.commodity }).find((x) => x.structureId === h.structureId && x.instrument === 'option_put')
      return `${short} ${symbolOf(h.root, h.contractMonth)} collar: buy ${num(h.strike ?? 0)} call / sell ${put?.strike != null ? num(put.strike) : '—'} put, ${h.lots} lots, ${monthLabel(h.contractMonth)}`
    }
    if (h) return `${short} ${symbolOf(h.root, h.contractMonth)} ${instrumentLabel(h.instrument)}, ${h.side} ${h.lots} lots, ${monthLabel(h.contractMonth)}`
  }
  return `${SUBJECT_LABEL[a.subjectType]} ${a.subjectId} (${short})`
}

/** An approval as the client reads it: the hub's row, E's ApprovalRow fields and, per persona, the allowed actions, every refusal sentence and the one headline the row shows when nothing is allowed. */
export type ApprovalResponseRow = Approval & ApprovalRow & { blocked: Partial<Record<ProcAction, string>> }

export function approvalRow(a: Approval, persona: Persona, fx: GovernanceFx): ApprovalResponseRow {
  const { allowed, blocked } = actionsFor(a, persona, fx)
  const blockedReason = allowed.length ? null : (HEADLINE_ORDER.map((x) => blocked[x]).find((s) => s != null) ?? null)
  return {
    ...a,
    line: a.commodity,
    asset: assetOf(a.commodity),
    title: titleFor(a),
    window: { from: a.windowStart, to: a.windowEnd },
    allowedActions: allowed,
    blocked,
    blockedReason,
    advice: repo.listAdvice({ approvalId: a.id }),
    canAdvise: canAdvise(persona, a.ladder, a.state),
  }
}

/** E's PolicyView with the domain provenance (`fxRate` is null in the one state no USD/PHP rate is stored at all). */
export type PolicyResponse = PolicyView & { provenance: Provenance }

/** A policy version as the client reads it: the budget rate its USD equivalents use (fx.ts budgetRate, Modeled) and the DOA limits of both ladders per persona. */
export function policyView(v: ProcPolicyVersion, asOf: string = today()): PolicyResponse {
  const day = dateOf(asOf)
  const budget = budgetRate(day)
  const fxRate = budget?.usdPhp ?? null
  const limits: DoaLimitView[] = LADDERS.flatMap((ladder) =>
    PERSONAS.map((persona) => {
      const limitPhp = doaLimitPhp(v.policy.doa, ladder, persona)
      return { ladder, persona, limitPhp, limitUsd: usdEquivalent(limitPhp, fxRate) }
    }),
  )
  return {
    version: v.version,
    setAt: v.setAt,
    setBy: v.setBy,
    note: v.note,
    fxRate,
    fxSource: budget?.source ?? `no USD/PHP rate stored on or before ${day} — ${FX_FIX}`,
    limits,
    policy: v.policy,
    provenance: provenance('proc_policy_versions · proc_fx_forwards', v.setAt.slice(0, 10), { modeled: true, note: v.policy.note }),
  }
}

// ---------------------------------------------------------------------------
// Derivations: the stored ones (requirements.ts) plus the budget FX rate derived from the strip
// ---------------------------------------------------------------------------

/** The budget USD/PHP as a derivation of the stored strip (header): the mean of the 1M…12M mids; null without a strip on or before the as-of. */
export function fxBudgetDerivation(asOf: string = today()): Derivation | null {
  const d = dateOf(asOf)
  const rows = repo.listFxForwards(d)
  const budget = budgetRate(d)
  if (rows.length === 0 || !budget || budget.kind !== 'budget') return null
  const tenors = Array.from({ length: 12 }, (_, i) => fxForward(i + 1, d)).filter((f): f is NonNullable<typeof f> => f != null)
  const strip: SourceRef = { name: `${rows[0].source}${rows[0].indicative ? ' (indicative)' : ''}`, url: null, date: rows[0].asOf }
  const spot = fxRate(d)
  const inputs: DerivationInput[] = [
    ...(spot ? [{ anchorId: 'usdphp_spot', label: 'USD/PHP spot', value: spot.usdPhp, unit: '₱/$', source: { name: spot.source, url: null, date: spot.asOf }, tier: 'A' as const }] : []),
    ...tenors.map((f, i): DerivationInput => ({ anchorId: `fx_fwd_m${String(i + 1).padStart(2, '0')}`, label: `${i + 1}M forward`, value: f.mid, unit: '₱/$', source: strip, tier: f.indicative ? 'C' : 'B' })),
  ]
  const mids = tenors.map((f) => f.mid)
  return {
    id: FX_BUDGET_ID,
    label: 'Budget USD/PHP (12-month forward-strip average)',
    value: budget.usdPhp,
    unit: '₱/$',
    low: mids.length ? Math.min(...mids) : null,
    high: mids.length ? Math.max(...mids) : null,
    formula: `Mean of the 1M…12M USD/PHP forward mids of the ${rows[0].asOf} strip (${mids.map((m) => num(m, 3)).join(', ')}) = ${num(budget.usdPhp, 4)}; a tenor the strip lacks is interpolated between its neighbours`,
    inputs,
    sources: [strip],
    confidence: 'B',
    askSmc: false,
    askSmcQuestion: null,
    override: null,
    scalePrior: null,
    horizonBand: null,
  }
}

/** GET /derivations/:id: a stored requirement or coefficient derivation (requirements.ts derivationDetail), the budget FX rate derived from the strip, or a window sum (sumDerivation); null when nothing matches. */
export function derivationView(id: string, asOf: string = today()): Derivation | null {
  if (id === FX_BUDGET_ID) return fxBudgetDerivation(asOf)
  if (id.startsWith(SUM_PREFIX)) return sumDerivation(id, asOf)
  return derivationDetail(id)
}

// ---------------------------------------------------------------------------
// Window sums: the 12-month figures of the Overview open a derivation of their own
// ---------------------------------------------------------------------------

const SUM_PREFIX = 'sum:'
const SUM_RE = /^sum:(line|asset):([a-z_]+):(\d{4}-(?:0[1-9]|1[0-2])):(\d{4}-(?:0[1-9]|1[0-2]))$/
/** The group scope names no key: every procurement line together (the committee report's 12-month requirement); a month is 01–12 (an impossible month is no window). */
const SUM_GROUP_RE = /^sum:group:(\d{4}-(?:0[1-9]|1[0-2])):(\d{4}-(?:0[1-9]|1[0-2]))$/
const TIER_RANK: Record<ConfidenceTier, number> = { A: 0, B: 1, C: 2 }
const weakestTier = (tiers: readonly ConfidenceTier[]): ConfidenceTier => tiers.reduce<ConfidenceTier>((w, t) => (TIER_RANK[t] > TIER_RANK[w] ? t : w), 'A')

/** The drawer id of a window sum: one line (`sum:line:corn:2026-11:2027-10`) or an asset's lines together (`sum:asset:wheat:…`). */
export function sumDerivationId(scope: 'line' | 'asset', id: ProcCommodityId | AssetId, from: string, to: string): string {
  return `${SUM_PREFIX}${scope}:${id}:${from}:${to}`
}

/** The drawer id of the group window sum: every procurement line together (`sum:group:2026-11:2027-10`, the committee report's requirement). */
export function sumGroupDerivationId(from: string, to: string): string {
  return `${SUM_PREFIX}group:${from}:${to}`
}

/** The scope, lines (cockpit order for the group) and window of a window-sum id; null for any other id. */
function sumScope(id: string): { scope: 'line' | 'asset' | 'group'; lines: ProcCommodityId[]; from: string; to: string } | null {
  const g = SUM_GROUP_RE.exec(id)
  if (g) return { scope: 'group', lines: PROC_ASSETS.flatMap((a) => commoditiesForAsset(a)), from: g[1], to: g[2] }
  const m = SUM_RE.exec(id)
  if (!m) return null
  const [, scope, key, from, to] = m
  const lines: ProcCommodityId[] = scope === 'line' ? (isProcCommodity(key) ? [key] : []) : (PROC_ASSETS as readonly string[]).includes(key) ? commoditiesForAsset(key as AssetId) : []
  return { scope: scope === 'line' ? 'line' : 'asset', lines, from, to }
}

/**
 * The derivation behind a window sum (header): Σ P50 of the resolved months (entity 'all',
 * actual > plan > modeled per business unit and month) over the lines in scope (one line, an asset's
 * lines, or for the group scope every line, those without requirement rows named), with one input
 * per line and month carrying its resolved source and the weakest confidence of the modeled rows
 * behind it. It is a derived figure — no override form (the drawer's footer says so; the inputs'
 * own anchors take the client figures) — so `override` is null and the state the page shows is the
 * line's weakest-source rule, not this derivation's. Null for an unknown scope, a reversed window
 * or a window with no resolved month.
 */
export function sumDerivation(id: string, asOf: string = today()): Derivation | null {
  const s = sumScope(id)
  if (!s) return null
  const { scope, lines, from, to } = s
  if (from > to) return null
  if (lines.length === 0) return null
  const resolved = lines.flatMap((line) => resolveRequirements({ commodity: line, entityId: 'all', from, to }).map((r) => ({ line, ...r })))
  if (resolved.length === 0) return null
  const modeled = lines.flatMap((line) => repo.listRequirements({ commodity: line, scenario: 'base', source: 'modeled', from, to })).sort(byMonthEntity)
  const tierOf = (line: ProcCommodityId, month: string): ConfidenceTier => {
    const tiers = modeled.filter((r) => r.commodity === line && r.month === month && r.derivation).map((r) => r.derivation!.confidence)
    return tiers.length ? weakestTier(tiers) : 'B'
  }
  const inputs: DerivationInput[] = resolved.map((r) => ({
    anchorId: `${r.line}:${r.month}`,
    label: `${lines.length > 1 ? `${label(r.line)} · ` : ''}${monthLabel(r.month)}`,
    value: r.p50,
    unit: 't',
    source: { name: `proc_requirements · ${r.sourceUsed} (${r.lineIds.length} business-unit row${r.lineIds.length === 1 ? '' : 's'})`, url: null, date: asOf },
    tier: r.sourceUsed === 'modeled' ? tierOf(r.line, r.month) : 'A',
  }))
  const sum = (k: 'p10' | 'p50' | 'p90'): number => resolved.reduce((s, r) => s + r[k], 0)
  const counts = (['actual', 'plan', 'modeled'] as const).map((s) => [s, resolved.filter((r) => r.sourceUsed === s).length] as const).filter(([, n]) => n > 0)
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1
  // The group counts the lines that hold a resolved month: a line without requirement rows (ethanol, bought in) is named, never read as missing months.
  const counted = scope === 'group' ? lines.filter((line) => resolved.some((r) => r.line === line)) : lines
  const absent = lines.filter((line) => !counted.includes(line))
  const expected = counted.length * months
  const names = counted.map(label).join(' + ')
  const seen = new Set<string>()
  const sources: SourceRef[] = [
    { name: 'proc_requirements, resolved actual > plan > modeled per business unit and month (requirements.ts resolveRequirements)', url: null, date: asOf },
    ...modeled.flatMap((r) => r.derivation?.sources ?? []).filter((s) => (seen.has(`${s.name}|${s.url}`) ? false : (seen.add(`${s.name}|${s.url}`), true))).slice(0, 6),
  ]
  const ask = modeled.find((r) => r.derivation?.askSmc)?.derivation ?? null
  return {
    id,
    label: `${scope === 'group' ? 'All procurement lines' : names} · ${months}-month requirement (${monthLabel(from)} – ${monthLabel(to)})`,
    value: sum('p50'),
    unit: 't',
    low: sum('p10'),
    high: sum('p90'),
    formula: `Σ P50 of ${names} over ${monthLabel(from)}…${monthLabel(to)} across the business units (${counts.map(([s, n]) => `${n} ${s}`).join(', ')} month rows${resolved.length < expected ? `; ${resolved.length} of ${expected} stored` : ''}) = ${grp(sum('p50'))} t; P10 and P90 summed the same way${absent.length ? `; no requirement rows for ${absent.map(label).join(', ')}` : ''}`,
    inputs,
    sources,
    confidence: weakestTier(inputs.map((i) => i.tier)),
    askSmc: ask != null,
    askSmcQuestion: ask?.askSmcQuestion ?? null,
    override: null,
    scalePrior: lines.length === 1 ? linePrior(modeled) : null,
    horizonBand: lines.length === 1 ? (modeled[0]?.derivation?.horizonBand ?? null) : null,
  }
}

// ---------------------------------------------------------------------------
// Per-line figures shared by the Overview and the Book
// ---------------------------------------------------------------------------

export interface LineFigures {
  /** The month after the as-of month: the delivery month the budget and the landed cost are quoted for. */
  month: string
  budget: BudgetRow | null
  landed: LandedSnapshot | null
  /** The landed waterfall behind `landed` (the MTM attribution reads its legs); null when unpriced. */
  result: LandedCostResult | null
  /** Why the budget or the landed cost is missing, naming the fix. */
  notes: string[]
}

/** The budget row of the next month known at the as-of and the landed cost at the line's budget origin for that month (header); nulls with their reasons. */
export function lineFigures(line: ProcCommodityId, asOf: string, asOfMonth: string): LineFigures {
  const spec = PROC_COMMODITIES[line]
  const month = addMonths(asOfMonth, 1)
  const budget = repo.budgetFor(line, month, asOf)
  const notes: string[] = []
  if (!budget && spec.priceBasis !== 'none') notes.push(`${spec.label}: no budget row for ${month} set on or before ${asOf} — POST /api/procurement/budgets/from-strip`)
  const origin = BUDGET_ORIGINS[line]
  if (!origin) return { month, budget, landed: null, result: null, notes }
  const r = resolveLandedInput({ commodity: line, origin, month, asOf, fxKind: 'spot' })
  const result = r.input ? landedCost(r.input) : null
  if (result && complete(result)) {
    return { month, budget, landed: { value: result.effectiveCostPhpT, origin: isOrigin(origin) ? origin : null, asOf: r.asOf, modeledLegs: result.steps.filter((s) => s.modeled).map((s) => s.key) }, result, notes }
  }
  const gaps = [...new Set([...r.missing, ...(result?.missing ?? [])])]
  notes.push(`${spec.label} ${origin} ${month}: landed cost missing ${gaps.join(', ')}${r.notes.length ? ` — ${r.notes[0]}` : ''}`)
  return { month, budget, landed: null, result: null, notes }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/**
 * Line status over a set of cells (ProcOverviewLine's rule, header): a breach beats a binding cap
 * beats in band, so a capped cell is read through its breaches — below_min under its lowered
 * floor, above_max over the cap (or the P10 cap), capped when it breaches nothing. The domain
 * /overview strip (coverage.ts coverageSummaryAll) keeps the hub's cell precedence (capped first)
 * over six months, so the two surfaces can differ by design.
 */
const LINE_RANK: Record<CoverageStatus, number> = { below_min: 5, above_max: 5, capped: 4, in_band: 2, no_band: 1, no_requirement: 0 }
export function lineStatus(cells: readonly Pick<CoverageCell, 'status' | 'breaches'>[]): CoverageStatus {
  return cells.reduce<CoverageStatus>((worst, c) => {
    const s: CoverageStatus = c.status !== 'capped' ? c.status : c.breaches.includes('below_min') ? 'below_min' : c.breaches.includes('above_max') || c.breaches.includes('p10_cap') ? 'above_max' : 'capped'
    return LINE_RANK[s] > LINE_RANK[worst] ? s : worst
  }, 'no_requirement')
}

/** The status of an asset: the worst of its lines under the same rule. */
const worstLineStatus = (statuses: readonly CoverageStatus[]): CoverageStatus => statuses.reduce<CoverageStatus>((w, s) => (LINE_RANK[s] > LINE_RANK[w] ? s : w), 'no_requirement')

/** ENSO phase from the Oceanic Niño Index (NOAA CPC thresholds: ±0.5 weak, 1.0 moderate, 1.5 strong, 2.0 very strong). */
export function ensoPhase(oni: number | null): string {
  if (oni == null) return ENSO_MISSING
  const a = Math.abs(oni)
  if (a < 0.5) return 'Neutral'
  const strength = a >= 2 ? 'very strong' : a >= 1.5 ? 'strong' : a >= 1 ? 'moderate' : 'weak'
  return `${oni > 0 ? 'El Niño' : 'La Niña'} · ${strength}`
}

/** The client route an alert opens: the contract's IA (path tabs under /procurement/book), the asset in focus as `?asset=`. */
export function alertRoute(kind: AlertKind, commodity: ProcCommodityId | null): string {
  const asset = commodity ? `?asset=${assetOf(commodity)}` : ''
  switch (kind) {
    case 'coverage_below_min':
    case 'coverage_above_max':
    case 'coverage_capped':
    case 'p10_cap_breach':
    case 'hedge_ceiling':
    case 'time_trigger':
    case 'budget_at_risk':
      return `/procurement/book/coverage${asset}`
    case 'origin_concentration':
    case 'fx_doc_threshold':
      return `/procurement/book${asset}`
    case 'value_trigger_buy':
    case 'value_trigger_restrict':
      return `/procurement/strategy${asset}`
    case 'policy_event':
      return commodity ? `/procurement/book/coverage${asset}` : '/procurement'
    case 'data_stale':
      return '/data'
  }
}

/** The FX tile (header): the one resolver's spot named as BSP only when its label says so, the budget rate and the 12M forward off the strip. */
export function fxTile(asOf: string): { tile: FxTile; notes: string[] } {
  const spot = fxRate(asOf)
  const budget = budgetRate(asOf)
  const fwd = fxForward(12, asOf)
  const bsp = spot != null && /BSP/i.test(spot.source)
  const notes: string[] = []
  if (!spot) notes.push(`no USD/PHP spot stored on or before ${asOf} — ${FX_FIX}`)
  if (!budget || budget.kind !== 'budget') notes.push(`no USD/PHP forward strip on or before ${asOf}: no budget rate (store one in proc_fx_forwards)`)
  const budgetRateValue = budget?.kind === 'budget' ? budget.usdPhp : null
  return {
    tile: {
      bspRate: bsp ? spot.usdPhp : null,
      bspDate: bsp ? spot.asOf : null,
      bspSeries: 'weighted_avg',
      budgetRate: budgetRateValue,
      budgetDerivationId: budgetRateValue == null ? null : FX_BUDGET_ID,
      forward12m: fwd?.mid ?? null,
      source: `${spot ? spot.source : 'no USD/PHP spot stored'}; budget = ${budget?.kind === 'budget' ? '12M forward-strip average (Modeled)' : 'no strip stored'}`,
    },
    notes,
  }
}

/** A policy event's label and detail: the title split on its first ': ' (else the title and the value's note or the source). */
function regimeFlag(e: PolicyEvent): RegimeFlag {
  const i = e.title.indexOf(': ')
  const note = typeof e.value.note === 'string' ? e.value.note : null
  return { id: e.id, label: i > 0 ? e.title.slice(0, i) : e.title, detail: i > 0 ? e.title.slice(i + 2) : (note ?? e.source), asOf: e.effectiveFrom.slice(0, 10), url: e.sourceUrl }
}

/** The regime strip (header): ENSO from macro_series and the policy events in force on the as-of or starting within REGIME_LOOKAHEAD_DAYS; a release is a point event. */
function regimeStrip(asOf: string): RegimeStrip {
  const oni = macroLatest('ENSO_ONI', asOf)
  const roni = macroLatest('ENSO_RONI', asOf)
  const horizon = plusDays(asOf, REGIME_LOOKAHEAD_DAYS)
  const flags = repo
    .listPolicyEvents()
    .filter((e) => {
      const from = e.effectiveFrom.slice(0, 10)
      const to = (e.effectiveTo ?? (e.kind === 'release' ? e.effectiveFrom : null))?.slice(0, 10) ?? null
      return from <= horizon && (to == null || to >= asOf)
    })
    .map(regimeFlag)
  return {
    enso: { oni: oni?.value ?? null, roni: roni?.value ?? null, phase: ensoPhase(oni?.value ?? null), asOf: oni?.date ?? null, source: oni ? `NOAA CPC ONI${roni ? ' / RONI' : ''} (macro_series, ${oni.source})` : 'macro_series ENSO_ONI / ENSO_RONI' },
    flags,
  }
}

/** The resolved 12-month requirement of a line: the sums, the window-sum derivation id (the line's drawer anchor: the figure clicked is the figure shown), the sources behind the state and the state itself. */
export interface LineRequirement {
  /** Resolved months (entity 'all'); empty for a line without requirement rows. */
  months: number
  p10: number
  p50: number
  p90: number
  derivationId: string | null
  /** A CFO override is in force on one of the window's modeled rows. */
  stamped: boolean
  /** Some resolved month (any business unit) is still the model's. */
  modeledMonths: boolean
  /** Every resolved month is an actual. */
  actual: boolean
  state: FigureState
  /** The window holds fewer than SUMMARY_MONTHS stored months (header); null otherwise. */
  note: string | null
}

const byMonthEntity = (a: RequirementLine, b: RequirementLine): number => a.month.localeCompare(b.month) || a.entityId.localeCompare(b.entityId)

/** The hub's weakest-source rule over resolved sources, the override stamp first (header). */
export function sourcesState(s: { stamped: boolean; modeledMonths: boolean; actual: boolean }): FigureState {
  return s.stamped ? 'client' : s.actual ? 'actual' : s.modeledMonths ? 'modeled' : 'client'
}

export function lineRequirement(line: ProcCommodityId, from: string, to: string): LineRequirement {
  const rows = repo.listRequirements({ commodity: line, scenario: 'base', from, to })
  const resolved = resolveRequirements({ commodity: line, entityId: 'all', from, to })
  const modeled = rows.filter((r) => r.source === 'modeled' && r.derivation != null).sort(byMonthEntity)
  const sum = (k: 'p10' | 'p50' | 'p90'): number => resolved.reduce((s, r) => s + r[k], 0)
  const sources = {
    stamped: modeled.some((r) => r.derivation?.override != null),
    modeledMonths: resolved.some((r) => r.sourceUsed === 'modeled'),
    actual: resolved.length > 0 && resolved.every((r) => r.sourceUsed === 'actual'),
  }
  const months = resolved.length
  return {
    months,
    p10: sum('p10'),
    p50: sum('p50'),
    p90: sum('p90'),
    derivationId: months > 0 ? sumDerivationId('line', line, from, to) : null,
    ...sources,
    state: months === 0 ? 'modeled' : sourcesState(sources),
    note: months > 0 && months < SUMMARY_MONTHS ? `${label(line)}: the 12-month figure is Σ of ${months} of ${SUMMARY_MONTHS} stored months — extend the requirement horizon (the national-share panel annualises)` : null,
  }
}

/** Why a line has no figure: the bought-in line's explicit empty state, or the missing requirement rows. */
export function emptyReasonOf(line: ProcCommodityId, req: LineRequirement): string | null {
  if (PROC_COMMODITIES[line].priceBasis === 'none') return 'Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes'
  return req.months === 0 ? `No requirements for ${label(line)}: ${SEED_FIX} or enter plan volumes` : null
}

/** The asset's cost-at-risk from the latest group mark: the sum of its simulated lines; null when none was simulated. */
function cfarOfAsset(group: repo.GroupMarkRow | null, lines: readonly ProcCommodityId[]): number | null {
  const slices = (group?.risk.byCommodity ?? []).filter((b) => lines.includes(b.commodity) && (b.openTonnes > 0 || b.expectedPhp > 0))
  return slices.length ? slices.reduce((s, b) => s + b.cfar95Php, 0) : null
}

/** Delivered contracts of the fiscal year up to the as-of month: the lines whose PPV the exposure view must price. */
export function hasDeliveries(line: ProcCommodityId, asOf: string, asOfMonth: string): boolean {
  return repo.listContracts({ commodity: line, status: ['delivered'] }).some((c) => fiscalYearOf(c.deliveryMonth) === fiscalYearOf(asOf) && c.deliveryMonth <= asOfMonth)
}

/** The group mark the view reads (header): the latest on or before the as-of; null with the reason when none is. */
export function groupMarkAsOf(asOf: string): { mark: repo.GroupMarkRow | null; note: string | null } {
  const marks = repo.listGroupMarks()
  const onOrBefore = marks.filter((m) => m.asOf <= asOf)
  const mark = onOrBefore.length ? onOrBefore[onOrBefore.length - 1] : null
  if (mark) return { mark, note: null }
  const later = marks.length ? ` (the earliest mark is ${marks[0].asOf})` : ''
  return { mark: null, note: `No group mark on or before ${asOf}${later}: cost-at-risk and spend appear after procurement.mark runs (Data Center → Jobs)` }
}

/**
 * GET /views/overview (header): one row per procurement asset with its lines, the 12-month
 * requirement, the coverage summary and policy status off one ladder pass, budget vs landed for
 * the next month, the PPV and cost-at-risk, the FX tile, the regime strip, the open alerts and the
 * demo stamp. An empty database (no requirement row at all) answers rows [] and names the seed.
 */
export function overviewView(opts: ViewOptions): ProcOverview {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const to = addMonths(asOfMonth, SUMMARY_MONTHS - 1)
  const seeded = repo.listRequirements().length > 0
  const notes: string[] = []
  const fx = fxTile(asOf)
  notes.push(...fx.notes)
  const { mark: group, note: markNote } = groupMarkAsOf(asOf)
  if (markNote) notes.push(markNote)
  const alerts: ProcAlert[] = repo.openAlerts().map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, commodity: a.commodity, month: a.month, text: a.message, route: alertRoute(a.kind, a.commodity), asOf: a.raisedAt.slice(0, 10) }))
  if (alerts.length) notes.push(ALERTS_NOTE)
  const base = { asOf, fx: fx.tile, regime: regimeStrip(asOf), alerts, demo: demoStamp(), ...stamp(opts.persona) }
  if (!seeded) {
    return {
      ...base,
      rows: [],
      totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null },
      provenance: provenance('proc_requirements', null, { modeled: false, note: [EMPTY_REQUIREMENTS_NOTE, ...notes].join(' · ') }),
    }
  }
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  if (exposure.provenance.note) notes.push(exposure.provenance.note)
  const strategy = strategyNextActions(asOf)
  if (strategy.note) notes.push(strategy.note)
  const ladders = new Map(coverage.ladders.map((l) => [l.commodity, l]))
  const exposures = new Map(exposure.byCommodity.map((x) => [x.commodity, x]))
  /** Lines with delivered contracts the exposure view could not price: the group PPV is withheld while any exists (header). */
  const unpricedLines: ProcCommodityId[] = []
  const rows: ProcOverviewRow[] = PROC_ASSETS.map((asset) => {
    const lineIds = commoditiesForAsset(asset)
    const requirements = new Map(lineIds.map((line) => [line, lineRequirement(line, asOfMonth, to)]))
    const lines: ProcOverviewLine[] = lineIds.map((line) => {
      const spec = PROC_COMMODITIES[line]
      const req = requirements.get(line)!
      const ladder = ladders.get(line) ?? null
      const figures = lineFigures(line, asOf, asOfMonth)
      notes.push(...figures.notes)
      if (req.note) notes.push(req.note)
      const has = req.months > 0
      return {
        line,
        label: spec.label,
        priceBasis: spec.priceBasis,
        p50T: has ? req.p50 : null,
        derivationId: req.derivationId,
        state: req.state,
        coverage: has && ladder ? ladder.summary : null,
        // The spans the breach counts read (Stage 12): the whole ladder (coverage.breaches) and its first 12 months (the status's).
        ladderMonths: has && ladder ? ladder.cells.length : null,
        next12mBreaches: has && ladder ? ladder.cells.slice(0, SUMMARY_MONTHS).filter((c) => c.breaches.length > 0).length : null,
        policyStatus: has && ladder ? lineStatus(ladder.cells.slice(0, SUMMARY_MONTHS)) : 'no_requirement',
        budgetPhpT: figures.budget?.budgetPhpT ?? null,
        landed: figures.landed,
        emptyReason: emptyReasonOf(line, req),
      }
    })
    const reqs = [...requirements.values()].filter((r) => r.months > 0)
    const ppvLines = lineIds.map((line) => ({ line, ppv: exposures.get(line)?.ppvVsBudgetPhp ?? null }))
    const unpriced = ppvLines.filter((x) => x.ppv == null && hasDeliveries(x.line, asOf, asOfMonth)).map((x) => x.line)
    unpricedLines.push(...unpriced)
    const priced = ppvLines.filter((x) => x.ppv != null)
    return {
      asset,
      lines,
      requirement12m: {
        p10: reqs.reduce((s, r) => s + r.p10, 0),
        p50: reqs.reduce((s, r) => s + r.p50, 0),
        p90: reqs.reduce((s, r) => s + r.p90, 0),
        derivationId: reqs.length === 0 ? null : reqs.length === 1 ? reqs[0].derivationId : sumDerivationId('asset', asset, asOfMonth, to),
        state: reqs.length === 0 ? 'modeled' : sourcesState({ stamped: reqs.some((r) => r.stamped), modeledMonths: reqs.some((r) => r.modeledMonths), actual: reqs.every((r) => r.actual) }),
      },
      policyStatus: worstLineStatus(lines.map((l) => l.policyStatus)),
      ppvYtdPhp: unpriced.length > 0 || priced.length === 0 ? null : priced.reduce((s, x) => s + (x.ppv ?? 0), 0),
      cfar95Php: cfarOfAsset(group, lineIds),
      nextAction: strategy.nextAction(asset),
    }
  })
  const ppv = rows.filter((r) => r.ppvYtdPhp != null)
  if (unpricedLines.length) notes.push(`PPV YTD withheld: ${unpricedLines.map(label).join(', ')} ${unpricedLines.length === 1 ? 'has' : 'have'} delivered contracts that could not be priced (see the exposure note)`)
  return {
    ...base,
    rows,
    totals: {
      requirementT: rows.reduce((s, r) => s + r.requirement12m.p50, 0),
      spendPhp: group?.risk.expectedCostPhp ?? null,
      ppvYtdPhp: unpricedLines.length === 0 && ppv.length ? ppv.reduce((s, r) => s + (r.ppvYtdPhp ?? 0), 0) : null,
      cfar95Php: group?.risk.cfar95Php ?? null,
      earningsAtRiskPhp: group?.risk.earningsAtRisk?.quarterlyMtmSwing95Php ?? null,
    },
    provenance: provenance(`proc_requirements · ${coverage.provenance.source} · proc_budgets · landedCost@v1 · ${exposure.provenance.source} · proc_marks_group${group ? ` (${group.asOf})` : ''} · proc_alerts · proc_policy_events`, asOf, {
      modeled: true,
      note: [...new Set(notes)].join(' · '),
    }),
  }
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

const entityOrder = (id: string): number => BUSINESS_UNITS.findIndex((b) => b.id === id)

/** A coefficient applies to the asset's lines when an appliesTo entry names one of them, or names (without a commodity) a unit whose consumption model builds one of them. */
function appliesToLines(c: Coefficient, lines: readonly ProcCommodityId[], modelled: ReadonlySet<string>): boolean {
  return c.appliesTo.some((a) => (a.commodity != null ? lines.includes(a.commodity) : a.entityId != null && modelled.has(a.entityId)))
}

/** The business units whose stored consumption models build one of the lines. */
const modellingUnits = (lines: readonly ProcCommodityId[]): Set<string> => new Set(lines.flatMap((line) => repo.listConsumptionModels({ commodity: line }).map((m) => m.entityId)))

const coefficientSource = (c: Coefficient): SourceRef => ({ name: c.source ?? `Analyst estimate (${c.label})`, url: c.sourceUrl ?? null, date: c.asOf ?? null })

function coefficientView(c: Coefficient): CoefficientView {
  return {
    id: c.id,
    label: c.label,
    value: c.value,
    unit: c.unit,
    range: c.low != null && c.high != null ? [c.low, c.high] : null,
    profile: c.profile,
    tier: c.tier,
    source: coefficientSource(c),
    askSmc: c.askSmc,
    askSmcQuestion: c.askSmcQuestion,
    state: figureState(coefficientDerivation(c)),
  }
}

/** The seasonal profiles of the lines (header): those a consumption model of the lines names (enabled) plus the profile coefficients that apply to them (not enabled). */
function priors(lines: readonly ProcCommodityId[], coefficients: Coefficient[], modelled: ReadonlySet<string>): SeasonalityPrior[] {
  const used = new Set(lines.flatMap((line) => repo.listConsumptionModels({ commodity: line }).flatMap((m) => (m.spec.driver.seasonalityCoefficientId ? [m.spec.driver.seasonalityCoefficientId] : []))))
  return coefficients
    .filter((c) => c.profile != null && (used.has(c.id) || appliesToLines(c, lines, modelled)))
    .map((c) => {
      const p = c.profile ?? []
      return {
        id: c.id,
        label: c.label,
        quarters: p.length === 4 ? ([p[0], p[1], p[2], p[3]] as [number, number, number, number]) : null,
        months: p.length === 12 ? [...p] : null,
        halves: null,
        source: coefficientSource(c),
        tier: c.tier,
        enabled: used.has(c.id),
        unverified: c.tier !== 'A',
      }
    })
}

/** The override log of the lines (header): the audit rows of requirement anchors of the lines and of the coefficients in view, newest first, minus the overrides a later revert undid (a revert row names it in context.overrideAuditId, as requirements.ts reads the trail). */
function overrideLog(lines: readonly ProcCommodityId[], coefficientIds: ReadonlySet<string>): OverrideLogRow[] {
  const anchorLine = (anchorId: string): ProcCommodityId | null => {
    const parts = anchorId.split(':')
    return parts[0] === 'req' && parts.length === 4 && (PROC_COMMODITY_IDS as readonly string[]).includes(parts[1]) ? (parts[1] as ProcCommodityId) : null
  }
  const inScope = (e: ProcAuditEntry): boolean => {
    const line = anchorLine(e.entityId)
    return line != null ? lines.includes(line) : coefficientIds.has(e.entityId)
  }
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
  const trail = repo.listAudit({ entity: 'override', limit: 500 })
  const undone = new Set(trail.flatMap((e) => (e.action === 'revert' ? [(e.context as { overrideAuditId?: unknown } | null)?.overrideAuditId] : [])))
  return trail
    .filter((e) => e.action === 'override' && !undone.has(e.id) && inScope(e))
    .flatMap((e): OverrideLogRow[] => {
      const ctx = (e.context ?? {}) as { kind?: unknown; label?: unknown; unit?: unknown }
      const kind = ctx.kind === 'coefficient' ? 'coefficient' : 'requirement'
      const before = kind === 'coefficient' ? num((e.before as { value?: unknown } | null)?.value) : num((e.before as { p50?: unknown } | null)?.p50)
      const after = kind === 'coefficient' ? num((e.after as { value?: unknown } | null)?.value) : num((e.after as { p50?: unknown } | null)?.p50)
      if (before == null || after == null) return []
      return [{ id: e.id, kind, anchorId: e.entityId, label: typeof ctx.label === 'string' ? ctx.label : e.entityId, before, after, unit: typeof ctx.unit === 'string' ? ctx.unit : kind === 'requirement' ? 't' : '', persona: e.actorPersona as Persona, note: e.reason, at: e.at, fvaPp: null }]
    })
}

/** The line's scale prior: the sum of its modeled rows' priors over the business units (each model carries its unit's share); the first prior's note without the share suffix. */
function linePrior(rows: RequirementLine[]): NationalShareRow['scalePrior'] {
  const month = rows[0]?.month
  const priorsOfMonth = rows.filter((r) => r.month === month && r.source === 'modeled').map((r) => r.derivation?.scalePrior ?? null)
  const present = priorsOfMonth.filter((p): p is NonNullable<typeof p> => p != null)
  if (present.length === 0) return null
  return { low: present.reduce((s, p) => s + p.low, 0), high: present.reduce((s, p) => s + p.high, 0), unit: present[0].unit, note: present[0].note.replace(/\s·\s\d+ % of the line$/, '') }
}

function nationalShareRows(lines: readonly ProcCommodityId[], asOf: string): { rows: NationalShareRow[]; notes: string[] } {
  const rows: NationalShareRow[] = []
  const notes: string[] = []
  for (const line of lines) {
    const n = nationalShare(line, asOf)
    if (!n) continue
    const modeled = repo.listRequirements({ commodity: line, scenario: 'base', source: 'modeled', from: n.months.from, to: n.months.to }).sort(byMonthEntity)
    rows.push({
      line,
      smcCentralT: n.smcCentralT,
      scalePrior: linePrior(modeled),
      derivationId: modeled[0]?.derivation?.id ?? null,
      nationalT: n.nationalT,
      nationalLabel: n.nationalLabel,
      nationalSource: n.nationalSource,
      sharePct: n.sharePct,
      note: n.annualised ? n.provenance.note : null,
    })
    if (n.annualised && n.provenance.note) notes.push(`${label(line)}: ${n.provenance.note}`)
  }
  return { rows, notes }
}

/** A cell's state (header): its resolved source — an actual, the client's plan, or the model (whose row may carry a stamp). */
function cellState(sourceUsed: ResolvedRequirement['sourceUsed'], modeled: RequirementLine | undefined): FigureState {
  if (sourceUsed === 'actual') return 'actual'
  if (sourceUsed === 'plan') return 'client'
  return modeled?.derivation ? figureState(modeled.derivation) : 'modeled'
}

/**
 * GET /views/requirements?asset (header): the resolved cells per (line, business unit, month) over
 * the as-of month and the next 23, the seasonal priors, the coefficients in view, the override log,
 * the national-share sanity check and whether the persona may override. The driver series are the
 * stored catalog series mapped to the lines (data/drivers.ts: points on or before the as-of by
 * their stored date, only series that hold one); driverNotes names what is not loaded with the
 * fix, what a refresh that ran left empty (with that run, without the fix), what is stored only
 * after the as-of and each line that has no free series, and the same sentences close
 * provenance.note (last, after the requirement caveats). The demand scorecard is an explicit empty
 * state until Stage 7.
 */
export function requirementsView(asset: AssetId, opts: ViewOptions): RequirementsView {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const months = monthRange(asOfMonth, REQUIREMENT_MONTHS)
  const to = months[months.length - 1]
  const lines = commoditiesForAsset(asset)
  const cells: RequirementCell[] = []
  const stored: RequirementLine[] = []
  for (const line of lines) {
    const rows = repo.listRequirements({ commodity: line, scenario: 'base', from: asOfMonth, to })
    stored.push(...rows)
    const modeled = new Map(rows.filter((r) => r.source === 'modeled').map((r) => [`${r.entityId}|${r.month}`, r]))
    for (const r of resolveByEntity({ commodity: line, from: asOfMonth, to })) {
      if (r.entityId === 'all') continue
      const m = modeled.get(`${r.entityId}|${r.month}`)
      cells.push({ line, bu: r.entityId, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90, source: r.sourceUsed, state: cellState(r.sourceUsed, m), derivationId: m?.derivation?.id ?? null })
    }
  }
  cells.sort((a, b) => a.month.localeCompare(b.month) || lines.indexOf(a.line) - lines.indexOf(b.line) || entityOrder(a.bu) - entityOrder(b.bu))
  const coefficients = repo.listCoefficients()
  const modelled = modellingUnits(lines)
  const inView = coefficients.filter((c) => appliesToLines(c, lines, modelled))
  const share = nationalShareRows(lines, asOf)
  const served = driversView(lines, asOf)
  const notes = [SCORECARD_NOTE, ...share.notes, ...served.driverNotes]
  if (stored.length === 0) notes.unshift(EMPTY_REQUIREMENTS_NOTE)
  return {
    ...stamp(opts.persona),
    asset,
    lines,
    asOf,
    months,
    cells,
    priors: priors(lines, coefficients, modelled),
    drivers: served.drivers,
    driverNotes: served.driverNotes,
    coefficients: inView.map(coefficientView),
    scorecard: [],
    scoredQuarters: 0,
    overrides: overrideLog(lines, new Set(inView.map((c) => c.id))),
    nationalShare: share.rows,
    override: overrideAllowed(opts.persona),
    provenance: provenance('proc_requirements · proc_coefficients · proc_consumption_models · proc_audit_log (overrides)', latestDate(stored.map((r) => r.asOf)) ?? asOf, {
      modeled: cells.some((c) => c.source === 'modeled'),
      note: notes.join(' · '),
    }),
  }
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

/** The FX ticks the book is valued at: the spot (commodity legs, open FX) and the AUD cross. */
interface BookFx {
  spot: FxQuote | null
  aud: FxQuote | null
}

/** The quote unit of a root for the price detail ('¢/bu', '$/st'). */
const unitOf = (root: Hedge['root']): string => HEDGE_ROOT_SPECS[root].unitLabel

/** USD per tonne of a futures quote in the root's unit (the universe tonne factor); null for the FX leg. */
function rootUsdT(root: Hedge['root'], quote: number): number | null {
  const asset = HEDGE_ROOT_SPECS[root].asset
  return asset == null ? null : usdPerTonne(asset, quote)
}

/** 'ZCH27 + $50/t CFR, fixed 100 % at 455.25 ¢/bu' · '$262/t CFR fixed' · 'to be fixed'. */
function contractPriceDetail(c: Contract, own: Fixation[]): string {
  if (c.priceType === 'fixed' && c.fixedPrice != null) return `${CURRENCY_SIGN[c.currency]}${num(c.fixedPrice)}/t ${c.incoterm} fixed`
  if (c.priceType === 'basis' && c.futuresRoot && c.futuresMonth) {
    const fixedT = own.reduce((s, f) => s + f.tonnes, 0)
    const pct = Math.round((100 * Math.min(fixedT, c.quantityT)) / c.quantityT)
    const at = own.length ? ` at ${num(own[0].futuresPrice)} ${unitOf(c.futuresRoot)}` : ''
    return `${symbolOf(c.futuresRoot, c.futuresMonth)} ${(c.basis ?? 0) < 0 ? '−' : '+'} $${num(Math.abs(c.basis ?? 0))}/t ${c.incoterm}, fixed ${pct} %${at}`
  }
  if (c.priceType === 'index') return `${c.indexRef ?? 'index'}-linked, ${c.incoterm}`
  return `to be fixed, ${c.incoterm}`
}

/** A contract's USD value (header): the fixed price in its currency, or the fixed futures leg plus basis with the unfixed share at the stored settle; null when a leg cannot be priced. */
function contractValueUsd(c: Contract, own: Fixation[], asOf: string, fx: BookFx): number | null {
  if (c.priceType === 'fixed') {
    if (c.fixedPrice == null) return null
    if (c.currency === 'USD') return c.fixedPrice * c.quantityT
    if (c.currency === 'AUD') return fx.aud ? (c.fixedPrice * fx.aud.toPhp * c.quantityT) / fx.aud.usdPhp : null
    return fx.spot ? (c.fixedPrice * c.quantityT) / fx.spot.usdPhp : null
  }
  if (c.priceType !== 'basis' || c.futuresRoot == null || c.futuresMonth == null) return null
  const basis = c.basis ?? 0
  const fixedT = own.reduce((s, f) => s + f.tonnes, 0)
  let value = 0
  for (const f of own) {
    const usdT = rootUsdT(c.futuresRoot, f.futuresPrice)
    if (usdT == null) return null
    value += (usdT + basis) * f.tonnes
  }
  const unfixedT = Math.max(0, c.quantityT - fixedT)
  if (unfixedT > 0) {
    const settle = settleFor(c.futuresRoot, c.futuresMonth, asOf)
    const usdT = settle ? rootUsdT(c.futuresRoot, settle.price) : null
    if (usdT == null) return null
    value += (usdT + basis) * unfixedT
  }
  return value
}

/** Pesos of the contract's value: PHP-priced as is, a locked rate first, else the spot. */
function contractValuePhp(c: Contract, valueUsd: number | null, fx: BookFx): number | null {
  if (c.currency === 'PHP') return c.fixedPrice == null ? null : c.fixedPrice * c.quantityT
  if (c.fxRateLocked != null && c.fxRateLocked > 0) {
    if (c.currency === 'USD') return valueUsd == null ? null : valueUsd * c.fxRateLocked
    return c.fixedPrice == null ? null : c.fixedPrice * c.fxRateLocked * c.quantityT
  }
  return valueUsd == null || !fx.spot ? null : valueUsd * fx.spot.usdPhp
}

function contractRow(c: Contract, fixations: Fixation[], suppliers: Map<string, string>, asOf: string, fx: BookFx): ContractRow {
  const own = fixations.filter((f) => f.contractId === c.id)
  const fixedT = c.priceType === 'fixed' ? c.quantityT : Math.min(c.quantityT, own.reduce((s, f) => s + f.tonnes, 0))
  const valueUsd = contractValueUsd(c, own, asOf, fx)
  return {
    id: c.id,
    entityId: c.entityId,
    asset: assetOf(c.commodity),
    line: c.commodity,
    supplierId: c.supplierId,
    supplier: c.supplierId ? (suppliers.get(c.supplierId) ?? null) : null,
    origin: c.origin,
    incoterm: c.incoterm,
    priceType: c.priceType,
    currency: c.currency,
    priceDetail: contractPriceDetail(c, own),
    volumeT: c.quantityT,
    shipFrom: c.shipmentStart,
    shipTo: c.shipmentEnd,
    deliveryMonth: c.deliveryMonth,
    status: c.status,
    fixedPct: c.quantityT > 0 ? fixedT / c.quantityT : 0,
    valueUsd,
    valuePhp: contractValuePhp(c, valueUsd, fx),
    fxRateLocked: c.fxRateLocked,
    quotaBucket: c.quotaBucket,
    approvalId: c.approvalId,
    vessel: c.vessel,
    tag: c.tag,
  }
}

/** 'ZCH27 buy 150 lots at 455.25 ¢/bu' · 'ZWH27 600 call, premium 22.5 ¢/bu (ZWH27 560 at trade)' · 'USD/PHP forward, buy $10,000,000 at 63.611, May-2027'. */
function hedgePriceDetail(h: Hedge): string {
  if (isFxHedge(h)) return `USD/PHP ${instrumentLabel(h.instrument)}, ${h.side} ${h.notionalUsd != null ? `$${grp(h.notionalUsd)}` : `${h.lots} lots`} at ${num(h.price)}, ${monthLabel(h.contractMonth)}`
  const code = symbolOf(h.root, h.contractMonth)
  if (isOption(h)) return `${code} ${h.strike == null ? '—' : num(h.strike)} ${h.instrument === 'option_call' ? 'call' : 'put'}, premium ${h.premium == null ? '—' : num(h.premium)} ${unitOf(h.root)} (${code} ${num(h.price)} at trade)`
  return `${code} ${h.side} ${h.lots} lots at ${num(h.price)} ${unitOf(h.root)}`
}

const REALISED_HEDGE = new Set<Hedge['status']>(['closed', 'expired'])

/** A hedge's mark on one basis with the entry (header): the settle for futures, the premium-basis value for options, the spot for FX legs; a closed or expired leg marks at its close (0 for an option that expired worthless, as exposure.ts values it) with its realised P&L converted at the as-of spot. */
/**
 * What the reader may do to an open position now (options program Stage 6; optionActions.ts decides): sell (close) any open
 * derivative leg — a collar by its sold leg first —, exercise a bought single option up to its expiry, settle an option or a
 * collar (by its bought leg) once its expiry has come. None for a persona that is not a derivative signatory or that approved it.
 */
function positionActionsOf(h: Hedge, persona: Persona, day: string): Pick<HedgeRow, 'positionActions' | 'positionBlocked'> {
  if (h.status !== 'open') return { positionActions: [], positionBlocked: null }
  const refused = derivativeActorRefusal(h, persona)
  if (refused) return { positionActions: [], positionBlocked: refused.message }
  const option = h.instrument === 'option_call' || h.instrument === 'option_put'
  const expiry = option ? expiryOf(h) : null
  const liveSold = h.side === 'buy' && h.structureId ? repo.listHedges({ commodity: h.commodity }).some((x) => x.structureId === h.structureId && x.side === 'sell' && (x.status === 'open' || x.status === 'approved')) : false
  const actions: HedgePositionAction[] = []
  if (!liveSold && (expiry == null || day <= expiry)) actions.push('close')
  if (option && h.side === 'buy' && !liveSold && expiry != null && day <= expiry) actions.push('exercise')
  if (option && h.side === 'buy' && expiry != null && day >= expiry) actions.push('expire')
  return { positionActions: actions, positionBlocked: null }
}

function hedgeRow(h: Hedge, ctx: { asOf: string; asOfMonth: string; fx: BookFx; policy: ProcPolicyVersion['policy']; optionMarkets: OptionMarketCache; persona: Persona; today: string }): HedgeRow {
  const spec = HEDGE_ROOT_SPECS[h.root]
  const fxLeg = isFxHedge(h)
  const entry = isOption(h) ? (h.premium ?? h.price) : h.price
  const spot = ctx.fx.spot?.usdPhp ?? null
  let mark: number | null = null
  // The date the mark is read at (Stage 12): the close date of a realised leg, the spot's for the FX leg, the settle's own.
  let markDate: string | null = null
  let mtmUsd: number | null = null
  let mtmPhp: number | null = null
  if (REALISED_HEDGE.has(h.status)) {
    mark = h.closePrice ?? (expiredWorthless(h) ? 0 : null)
    markDate = mark != null ? h.closeDate : null
    mtmUsd = realisedPnlUsd(h)
    mtmPhp = mtmUsd != null && spot != null ? mtmUsd * spot : null
  } else if (fxLeg) {
    if (spot != null) {
      mark = spot
      markDate = ctx.fx.spot?.asOf?.slice(0, 10) ?? null
      mtmPhp = fxLegMtmPhp(h, spot)
      mtmUsd = mtmPhp == null ? null : mtmPhp / spot
    }
  } else {
    const settle = settleFor(h.root, h.contractMonth, ctx.asOf)
    if (settle) {
      // An option is valued at the date of the settle it is marked at (its time to expiry from that date): a function of the data, never the clock.
      const m = commodityHedgeMtm(h, settle.price, optionMarketOf(h, settle.asOf.slice(0, 10), ctx.policy, ctx.optionMarkets))
      mtmUsd = m.mtmUsd
      const scale = spec.pointValue * h.lots * (h.side === 'buy' ? 1 : -1)
      mark = isOption(h) ? (m.mtmUsd == null ? null : entry + m.mtmUsd / scale) : settle.price
      markDate = mark != null ? settle.asOf.slice(0, 10) : null
      mtmPhp = mtmUsd != null && spot != null ? mtmUsd * spot : null
    }
  }
  return {
    id: h.id,
    entityId: h.entityId,
    asset: spec.asset,
    line: h.commodity,
    instrument: h.instrument,
    root: h.root,
    contractMonth: h.contractMonth,
    side: h.side,
    lots: h.lots,
    tonnes: fxLeg ? null : h.lots * lotTonnes(h.root) * h.delta,
    notionalUsd: h.notionalUsd,
    strike: h.strike,
    entry,
    mark,
    markDate,
    premium: isOption(h) ? h.premium : null,
    mtmUsd,
    mtmPhp,
    delta: h.delta,
    deltaSource: h.deltaSource,
    priceDetail: hedgePriceDetail(h),
    linkedMonths: h.linkedMonths,
    status: h.status,
    executedVia: h.executedVia,
    hedgeAccounted: h.hedgeAccounted,
    approvalId: h.approvalId,
    tag: h.tag,
    optionExpiry: h.optionExpiry ?? null,
    structureId: h.structureId ?? null,
    structureKind: h.structureKind ?? null,
    quoteSource: h.quoteSource ?? null,
    impliedVol: h.impliedVol ?? null,
    closeReason: h.closeReason ?? null,
    parentHedgeId: h.parentHedgeId ?? null,
    ...positionActionsOf(h, ctx.persona, ctx.today),
  }
}

const VOLUME_CONTRACT = new Set<Contract['status']>(['approved', 'open', 'shipped', 'delivered'])

/** Suppliers with the count of their contracts in the book (approved, open, shipped, delivered — drafts, submissions and cancellations excluded) and their share of the book's tonnes delivering in the 12 months from the as-of month; OTIF null: no delivery record exists. */
function supplierRows(contracts: Contract[], asOfMonth: string): SupplierRow[] {
  const to = addMonths(asOfMonth, SUMMARY_MONTHS - 1)
  const book = contracts.filter((c) => VOLUME_CONTRACT.has(c.status))
  const window = book.filter((c) => c.deliveryMonth >= asOfMonth && c.deliveryMonth <= to)
  const totalT = window.reduce((s, c) => s + c.quantityT, 0)
  return repo.listSuppliers().map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    commodities: s.commodities,
    origins: s.origins,
    volumeShare12m: totalT > 0 ? window.filter((c) => c.supplierId === s.id).reduce((t, c) => t + c.quantityT, 0) / totalT : null,
    contracts: book.filter((c) => c.supplierId === s.id).length,
    otif: null,
    accredited: s.accredited,
    sourceNote: s.sourceNote,
    tag: s.tag,
  }))
}

/** The price, basis, freight and FX factors of a landed figure for ppvAttribution: an all-in figure when the waterfall has no FOB (the domestic route) or no components. */
function ppvFactors(fob: number | null, freight: number | null, basis: number, usdPhp: number, volumeT: number, landedPhpT: number): PpvComponents {
  if (fob == null) return { priceUsdT: landedPhpT / usdPhp, basisUsdT: 0, freightUsdT: 0, usdPhp, volumeT, landedPhpT }
  return { priceUsdT: fob - basis, basisUsdT: basis, freightUsdT: freight ?? 0, usdPhp, volumeT, landedPhpT }
}

/** The MTM row of a line's open book (header, MtmRow): null with the reason when the budget, the landed cost, the spot or a hedge figure the line needs is missing; a closed or expired hedge without a close date withholds the row (its fiscal year is unknown, exposure.ts says so). */
function mtmRow(ladder: LadderView, figures: LineFigures, exposure: ReturnType<typeof exposureView>['byCommodity'][number] | undefined, spot: FxQuote | null, policy: ProcPolicyVersion['policy'], asOf: string): { row: MtmRow | null; note: string | null } {
  const line = ladder.commodity
  const fail = (why: string): { row: null; note: string } => ({ row: null, note: `${label(line)} MTM not served: ${why}` })
  const covered = ladder.cells.reduce((s, c) => s + Math.max(0, c.priceProtectedT - c.inventoryT), 0)
  if (!figures.budget) return fail(`no budget row for ${figures.month}`)
  const landedValue = figures.landed?.value ?? null
  if (landedValue == null || !figures.result) return fail(`no landed cost for ${figures.month}`)
  if (!spot) return fail(`no USD/PHP spot on or before ${asOf} — ${FX_FIX}`)
  const counted = repo.listHedges({ commodity: line, status: ['approved', 'open'] })
  const hedgeMtm = exposure?.hedgeMtmPhp ?? null
  if (counted.length > 0 && hedgeMtm == null) return fail('an open hedge cannot be marked (exposure note)')
  const realised = repo.listHedges({ commodity: line, status: ['closed', 'expired'] }).filter((h) => h.closeDate == null || (h.closeDate <= asOf && fiscalYearOf(h.closeDate) === fiscalYearOf(asOf)))
  const realisedUsd = exposure?.realisedYtdUsd ?? null
  if (realised.length > 0 && realisedUsd == null) return fail('a closed or expired hedge cannot be valued (exposure note)')
  const budget = figures.budget
  const result = figures.result
  const physicalBudgetPhp = covered * budget.budgetPhpT
  const physicalCurrentPhp = covered * landedValue
  const physicalVariancePhp = physicalCurrentPhp - physicalBudgetPhp
  const origin = BUDGET_ORIGINS[line]
  const basis = (origin && policy.defaultBasis[line]?.[origin]?.usdT) || 0
  const comp = budget.components
  const freightOf = (r: LandedCostResult): number | null => r.steps.find((s) => s.key === 'freight')?.usdT ?? null
  const varianceSplit =
    comp && covered > 0
      ? ppvAttribution(ppvFactors(comp.fobUsdT, freightOf(comp), basis, budget.fxAssumption, covered, budget.budgetPhpT), ppvFactors(result.fobUsdT, freightOf(result), basis, result.fx.usdPhp, covered, landedValue)).split
      : { price: physicalVariancePhp, basis: 0, freight: 0, fx: 0, volume: 0 }
  const hedgeRealisedPhp = realisedUsd == null ? 0 : -realisedUsd * spot.usdPhp
  const hedgeMtmPhp = hedgeMtm == null ? 0 : -hedgeMtm
  return {
    row: { line, asset: ladder.asset, physicalBudgetPhp, physicalCurrentPhp, physicalVariancePhp, hedgeRealisedPhp, hedgeMtmPhp, netPhp: physicalVariancePhp + hedgeRealisedPhp + hedgeMtmPhp, varianceSplit, asOf },
    note: comp ? null : `${label(line)}: budget ${budget.id} has no components — the variance is one price effect`,
  }
}

/** Monthly averages of dated points over `months` (null for a month without a point). */
function monthlyAverages(points: { date: string; value: number }[], months: readonly string[]): (number | null)[] {
  const sums = new Map<string, { s: number; n: number }>()
  for (const p of points) {
    if (!(p.value > 0)) continue
    const m = p.date.slice(0, 7)
    const cur = sums.get(m) ?? { s: 0, n: 0 }
    sums.set(m, { s: cur.s + p.value, n: cur.n + 1 })
  }
  return months.map((m) => {
    const x = sums.get(m)
    return x ? x.s / x.n : null
  })
}

const HRW_SRW = 'HRW_SRW_SPREAD'
const GULF_CORN = 'BASIS_GULF_CORN'

/** The basis monitor (header): the KE–ZW spread and the Gulf corn basis over the last 12 months when the stores hold both legs; [] with the job that fills them otherwise. */
function basisSeries(asOf: string, asOfMonth: string): { series: BasisSeries[]; notes: string[] } {
  const months = monthRange(addMonths(asOfMonth, 1 - SUMMARY_MONTHS), SUMMARY_MONTHS)
  const from = `${months[0]}-01`
  const bars = (symbol: string) => readDailyBars(symbol, { source: 'yahoo', from }).filter((b) => b.date <= asOf).map((b) => ({ date: b.date, value: b.close }))
  const series: BasisSeries[] = []
  const notes: string[] = []
  const ke = bars('KE=F')
  const zw = bars('ZW=F')
  if (ke.length && zw.length) {
    series.push({ id: HRW_SRW, label: 'HRW – SRW wheat spread (KE − ZW front)', dates: months, local: monthlyAverages(ke, months), reference: monthlyAverages(zw, months), unit: '¢/bu', localLabel: 'KC HRW wheat front (KE=F)', referenceLabel: 'CBOT SRW wheat front (ZW=F)', sources: [{ name: 'Yahoo KE=F, ZW=F daily closes, monthly averages', url: null, date: latestDate([...ke, ...zw].map((p) => p.date)) }], note: 'Spread in ¢/bu; monthly averages of the continuous fronts', modeled: false })
  } else notes.push('KE–ZW basis: no Yahoo KE=F / ZW=F history stored — run npm run data:yahoo')
  const gulf = readMacro('PMAIZMTUSDM', from).filter((p) => p.date <= asOf)
  const zc = bars('ZC=F')
  if (gulf.length && zc.length) {
    const spec = procSeries('PMAIZMTUSDM')
    const reference = monthlyAverages(zc, months).map((v) => (v == null ? null : usdPerTonne('corn', v)))
    series.push({ id: GULF_CORN, label: 'Gulf corn basis (IMF FOB − CBOT front)', dates: months, local: monthlyAverages(gulf, months), reference, unit: 'USD/t', localLabel: spec?.label ?? 'IMF US Gulf FOB maize (monthly)', referenceLabel: 'CBOT corn front, monthly average (USD/t)', sources: [{ name: 'FRED PMAIZMTUSDM', url: spec?.url ?? null, date: latestDate(gulf.map((p) => p.date)) }, { name: 'Yahoo ZC=F daily closes, monthly averages', url: null, date: latestDate(zc.map((p) => p.date)) }], note: 'Modeled proxy basis: the Gulf FOB is a monthly IMF average, not a daily quote', modeled: true })
  } else notes.push('Gulf corn basis: no IMF PMAIZMTUSDM or Yahoo ZC=F history stored — run npm run macro:refresh and npm run data:yahoo')
  return { series, notes }
}

/** E's BookView with the approval and policy blocks as the router serves them under /approvals and /policy (every refusal sentence under `blocked`, the policy's provenance). */
export type BookViewResponse = Omit<BookView, 'approvals' | 'policy'> & { approvals: ApprovalResponseRow[]; policy: PolicyResponse }

/**
 * GET /views/book (header): the contracts, hedges, stock and suppliers as rows, every line's ladder
 * off one pass with the pool view, the adverse-positive MTM of the lines that can be priced, the
 * basis monitor, the approvals with the persona's actions, the audit log with its chain
 * verification and the policy view.
 */
export function bookView(opts: ViewOptions): BookViewResponse {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const policy = repo.currentPolicy()
  const fx: BookFx = { spot: fxRate(asOf), aud: fxQuoteFor('spot', asOf, undefined, 'AUD') }
  const notes: string[] = []
  if (!fx.spot) notes.push(`no USD/PHP spot stored on or before ${asOf} — ${FX_FIX}`)
  const contracts = repo.listContracts()
  const fixations = repo.listFixations()
  const hedges = repo.listHedges()
  const suppliers = new Map(repo.listSuppliers().map((s) => [s.id, s.name]))
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  if (coverage.provenance.note) notes.push(coverage.provenance.note)
  if (exposure.provenance.note) notes.push(exposure.provenance.note)
  const exposures = new Map(exposure.byCommodity.map((x) => [x.commodity, x]))
  const ladders: LadderView[] = coverage.ladders.map((l) => ({ ...l, asset: assetOf(l.commodity) }))
  const mtm: MtmRow[] = []
  for (const ladder of ladders) {
    if (!ladder.cells.some((c) => c.r50 > 0)) continue
    const r = mtmRow(ladder, lineFigures(ladder.commodity, asOf, asOfMonth), exposures.get(ladder.commodity), fx.spot, policy.policy, asOf)
    if (r.row) mtm.push(r.row)
    if (r.note) notes.push(r.note)
  }
  if (mtm.length) notes.push(BASIS_SPLIT_NOTE)
  if (hedges.some((h) => REALISED_HEDGE.has(h.status))) notes.push(REALISED_FX_NOTE)
  const basis = basisSeries(asOf, asOfMonth)
  notes.push(...basis.notes)
  const gfx = governanceFx(asOf)
  const approvals = repo.listApprovals().map((a) => approvalRow(a, opts.persona, gfx))
  const audit = repo.listAudit({ limit: 500 })
  const seeded = seededDemo()
  const optionMarkets: OptionMarketCache = new Map()
  if (contracts.length === 0 && hedges.length === 0) notes.unshift(`No book yet: ${SEED_FIX} or enter contracts and hedges`)
  return {
    ...stamp(opts.persona),
    asOf,
    demo: { db: basename(dbPath()), seeded },
    contracts: contracts.map((c) => contractRow(c, fixations, suppliers, asOf, fx)),
    hedges: hedges.map((h) => hedgeRow(h, { asOf, asOfMonth, fx, policy: policy.policy, optionMarkets, persona: opts.persona, today: today() })),
    inventory: repo.listInventory({ asOfMax: asOf }),
    suppliers: supplierRows(contracts, asOfMonth),
    ladders,
    pool: coverage.pool,
    mtm,
    basis: basis.series,
    approvals,
    audit: { rows: audit, verify: repo.verifyChain() },
    policy: policyView(policy, asOf),
    provenance: provenance(`proc_contracts · proc_fixations · proc_hedges · proc_inventory · proc_suppliers · ${coverage.provenance.source} · ${exposure.provenance.source} · proc_approvals · proc_audit_log · proc_policy_versions`, asOf, {
      modeled: true,
      note: [...(seeded ? ['Demo book: a fictional book, never a statement about the client positions'] : []), ...new Set(notes)].join(' · '),
    }),
  }
}

// ---------------------------------------------------------------------------
// Outlook (Stage 8): the price fan, the backtest scorecard and the regime read
// ---------------------------------------------------------------------------
//
// GET /views/outlook?asset (Stage 8 facts §5b and decisions 2, 3, 7, 8). A READ: the latest
// SUCCEEDED backtest of the asset's run line (priceRunLine(FORECAST_LINE_BY_ASSET[asset]); window
// 'expanding' throughout) and the live vintages of the latest live origin, read by ORIGIN — a forced
// re-run of an origin stores nothing new, so its first vintage and that vintage's run are the ones
// shown. Nothing spawns Python and nothing is written (ensureProcurement's idempotent seed aside).
// Decisions a reader must know:
// - Every state is text. Malt (no listed future): emptyReason, no fan, no run, no scored origin. No
//   backtest with scores: emptyReason from the UNCUT target series — its gap months (named: no run is
//   possible), fewer than 96 months with a value (the export's manifest note, word for word), else
//   'not computed — run the backtest …' with the run line. One exception: a SUCCEEDED backtest that
//   stored no score although it saw this very history (its echoed manifest's lastMonth is not before
//   the series' last month, and its origins list, when it carries one, is not empty — at exactly 96
//   months the one candidate origin is scored only once the month after it is observed, so running it
//   again changes nothing) is track record building, served like any run: its id, the gate untested,
//   scoredOrigins 0, the futures fan of the live vintage and the run's no-origin warning in the note.
//   A zero-score run that predates the series (an earlier lastMonth, none named, or an empty origins
//   list: a gap since filled) keeps 'not computed'. No live vintage: both fans null and the reason in
//   provenance.note, with the run line (npm run proc:forecast alone forecasts the default lines only),
//   so the scorecard stays on the page. Track record building: scoredOrigins (the n of the ensemble's rmse row at
//   RELIABILITY_HORIZON) below MIN_SCORED_ORIGINS, reliability withheld. Sugar: ICE No. 11 is a world
//   reference (provenance.note) and its budget origin is the domestic SRA route, so it has no landed
//   fan. A newer failed or running backtest attempt is said in the note. A quoted run text (a
//   warning, an error) has the note separator ' · ' replaced, so no sentence carries it.
// - The gate sentences read the horizon gates the fan follows: "futures wins at every horizon" only
//   when every horizon FAILED, a failed / untested mix names both sets of horizons, and a headline
//   bucket (OUTLOOK_HEADLINE_BUCKET, the view's `validation`) that passes on its pooled row while no
//   single horizon promotes a model is said, so the page's bucket finding and the fan never read as
//   a contradiction.
// - The fan is anchored at the live origin: the OUTLOOK_HISTORY_MONTHS observed months up to its
//   month, then the 12 target months after it. At each h it shows the live vintage of the method
//   gateByHorizon promotes (promotedByHorizon's rule: the lowest-rRMSE PASSED method, else the futures
//   benchmark with its bands); a promoted method without a live row at h falls back to the futures
//   vintage, and the note says where. Values are placed by target month, never by index; P50 is
//   tau 0.5 (the point only when a row has no 0.5). The strip is the futures-implied value AT THE
//   LIVE ORIGIN (strip.ts, the benchmark's own information set), by target month. The USD/t fan has
//   no budget line: budget rows store a landed DDP-mill USD/t (budgetsFromStrip), not the contract
//   price the fan is quoted in, and a contract price is never back-solved from them. realisedCoverage80
//   = Σ_h round(cov80 × n) over Σ_h n for the method shown at each h.
// - The landed fan (decision 3) pushes every value of the USD/t fan (history, quantiles, strip)
//   through the landed-cost formula at the line's budget origin: FOB = the value + the policy's
//   default basis, the legs as stored (resolveLandedInput, resolved once per delivery month), the
//   budget USD/PHP rate (kind 'budget' only: a spot stand-in is not the budget rate), served as the
//   COGS figure (effectiveCostPhpT, what budgetPhpT is). It is null with the reason when the budget
//   origin is the domestic route or absent, or the basis, the params, the budget rate or a complete
//   price chain is missing. It is the view's only Modeled figure (provenance.modeled).
// - Scorecard: the leaderboard of the OUTLOOK_HEADLINE_BUCKET rows (n = the dm_p_futures row's n, the
//   origins scored at every horizon of the bucket, never the pooled pairs; the futures row's rRMSE is
//   1 by definition, with no interval); four cross-asset skill grids of the ensemble, one row of
//   cells per line with a run (rrmse vs naive = 1 − skill_naive with its interval flipped; crps_skill
//   = 1 − the CRPS ratio, no stored interval); the FVA rows as stored; the hedgehog = the last
//   OUTLOOK_HEDGEHOG_VINTAGES backtest vintages plus every live vintage (a live vintage replaces the
//   backtest one of its origin), each the P50 path of the method the fan shows at each h; reliability
//   at RELIABILITY_HORIZON for the method promoted there — the stored rmse, the mean half-width of the
//   5–95 % band and the December outcomes above / below it, over the SCORED targets only: the h = 6
//   points whose target month the run observed (through the run manifest's lastMonth) and the store
//   holds, the population the stored RMSE beside it is computed over. Facts §5b's "averaged over the
//   backtest" is read as that population (an unscored point has no outcome to pair with), and the
//   sentence says how many targets it averages.
// - Regime: the ENSO season usable at the as-of (ensoState) in the cockpit's wording (ensoPhase; with
//   no ENSO series stored, the cockpit's ENSO_MISSING, which names the data job — DRIVER_FIX); the
//   WASDE / COT release states at the current instant, or at the
//   START of a pinned as-of day (calendar.ts's reading of a bare date: a release later that day is
//   still next, with its blackout); the tercile of the latest US stocks-to-use vintage stamped at or
//   before THAT SAME instant, among every such vintage (mid-rank, at least three) — so a vintage the
//   flags still call next never feeds it; the ensemble's MAE by the ENSO phase of the origin.
// - The target series is read from the earliest month the view shows (readRootContractBars `from`:
//   identical values for the months it holds) when a run exists, and uncut only in the no-run state,
//   where the 96-month count needs the whole history. `origin` is the live origin's month, else the
//   last complete target month (where the next live forecast starts); `dataThrough` is the run of the
//   live vintage shown, else the backtest's, else the target series'. The as-of pins the target read,
//   the budgets, the FX rate, ENSO, the WASDE vintages and the calendar; the runs read are the latest
//   stored (a run carries its own dataThrough, and §5b reads the latest succeeded backtest), so when
//   one is newer than a pinned as-of day — the backtest finished after it, the live vintage shown has
//   its origin or its creation after it — the note names it.

/** Months of observed history the fan shows before its 12 forecast months. */
export const OUTLOOK_HISTORY_MONTHS = 6
/** Backtest vintages the hedgehog shows: the latest ones (expanding window); the shared cap the page words too. */
export const OUTLOOK_HEDGEHOG_VINTAGES = HEDGEHOG_BACKTEST_VINTAGES
/** The lite-mode sentence of provenance.note (Stage 8 decision 1). */
export const OUTLOOK_LITE_NOTE = 'lite mode: statsmodels ETS / Theta / SARIMAX and xgboost quantile; Chronos-2 and LightGBM not run'
/** Why both fans are null while a backtest exists: how that provenance.note sentence opens (it goes on with ' -- line=<run line>'). */
export const OUTLOOK_NO_LIVE_NOTE = 'no live forecast yet — run npm run proc:forecast'
/** The malt state (emptyReason). */
export const OUTLOOK_MALT_REASON = 'Malt has no fan: a cost build-up and the crop-year contracting rule apply (no listed future; the barley series is US feed barley, IMF via FRED, never a malt price)'
const OUTLOOK_USD_BUDGET_NOTE = 'USD/t fan: no budget line — the budget rows store a landed DDP-mill USD/t, not the contract price the fan is quoted in (the budget is on the landed PHP/t fan)'
const OUTLOOK_LANDED_UNIT = 'PHP/t landed (budget origin, legs as stored, FX at the budget rate) — Modeled'
const OUTLOOK_FUTURES_WINS = 'No model beats the futures strip at any horizon (promotion gate: rRMSE vs futures < 1, DM/HLN p < 0.10, at least 24 scored origins): the fan is the futures-implied benchmark with its own bands'
const OUTLOOK_UNTESTED = 'The promotion gate is untested at every horizon (fewer than 24 scored origins or no evidence): the fan is the futures-implied benchmark with its own bands'
const OUTLOOK_REGIME_NOTE = "error by regime: the ensemble's MAE over every horizon by the ENSO phase at the origin (expanding window)"
const OUTLOOK_HS: readonly number[] = Array.from({ length: HORIZONS }, (_, i) => i + 1)
const REGIME_LABELS = [
  ['el_nino', 'El Niño'],
  ['la_nina', 'La Niña'],
  ['neutral', 'Neutral'],
] as const
const SEASON_OF_MONTH: Readonly<Record<number, string>> = Object.fromEntries(Object.entries(SEASON_CENTRE_MONTH).map(([code, month]) => [month, code]))
const LEADERBOARD_METRICS: MetricId[] = ['rrmse_futures', 'dm_p_futures', 'crps', 'cov80', 'cov90', 'winkler90', 'dir_acc', 'pt_p']
const SKILL_METRICS: MetricId[] = ['rrmse_futures', 'skill_naive', 'crps', 'dm_p_futures', 'dm_p_naive']
const SKILL_GRIDS: readonly Pick<SkillGrid, 'benchmark' | 'metric'>[] = [
  { benchmark: 'futures', metric: 'rrmse' },
  { benchmark: 'futures', metric: 'crps_skill' },
  { benchmark: 'naive', metric: 'rrmse' },
  { benchmark: 'naive', metric: 'crps_skill' },
]
/** MethodFamilyLabel has no benchmark slot: the registry family of every non-benchmark method. */
const FAMILY_OF: Record<ForecastFamily, MethodFamilyLabel> = { benchmark: 'naive', statistical: 'stat', ml: 'ml', foundation: 'tsfm', ensemble: 'ensemble', judgment: 'judgment' }
/** Opens the note that names a run newer than a pinned as-of day (header). */
const OUTLOOK_UNPINNED_HEAD = 'the forecast runs are the latest stored, not pinned to the as-of'

const notComputed = (line: ProcCommodityId): string => `not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=${line}`
const countOf = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`
/** A run's own text (a warning, an error) quoted in a note: the note separator ' · ' never appears inside a sentence. */
const quoted = (s: string): string => s.split(' · ').join('; ')
/** A bucket in a sentence: 'h1–3', 'all horizons'. */
const bucketLabel = (b: HorizonBucket): string => (b === 'all' ? 'all horizons' : b.replace('-', '–'))

/** Horizons as runs of consecutive ones: [1, 2, 3, 5, 8, 9] → 'h1–h3, h5, h8–h9'. PURE. */
function horizonSpans(hs: readonly number[]): string {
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
/** A signed figure for the ENSO line ('+2.46', '−0.7'). */
const signed = (x: number): string => `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(Math.abs(x), 2)}`
const meanOf = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const untestedBuckets = (): Record<HorizonBucket, ValidationStatus> => Object.fromEntries(HORIZON_BUCKET_IDS.map((b) => [b, 'untested'])) as Record<HorizonBucket, ValidationStatus>
const nullReliability = (): OutlookView['reliability'] => ({ sentence: null, rmse: null, band90: null, h: RELIABILITY_HORIZON, yearsAbove: null, yearsBelow: null })

/** The leaderboard family of a method: the futures strip 'futures', the WASDE season-average price 'judgment' (a USDA committee projection), naive and seasonal naive 'naive', every other method by its registry family. */
function methodFamily(m: ForecastMethodId): MethodFamilyLabel {
  if (m === 'futures') return 'futures'
  if (m === 'wasde') return 'judgment'
  return FAMILY_OF[FORECAST_METHODS[m].family]
}

export type ScoreAt = (method: ForecastMethodId, metric: MetricId, at: number | HorizonBucket) => ForecastScore | undefined

/** An index of score rows without a regime: a horizon row by its horizon, a bucket row by its bucket (the caller reads one window). */
export function scoreIndex(rows: readonly ForecastScore[]): ScoreAt {
  const map = new Map<string, ForecastScore>()
  for (const r of rows) if (r.regime == null) map.set(`${r.method}|${r.metric}|${r.horizon ?? r.bucket}`, r)
  return (method, metric, at) => map.get(`${method}|${metric}|${at}`)
}

type Quantiled = Pick<ForecastPoint, 'point' | 'quantiles'>
const tauOf = (r: Quantiled, key: QuantileKey): number | null => {
  const v = r.quantiles[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
/** The P50 of a row: tau 0.5, else its point. */
const p50Of = (r: Quantiled): number | null => tauOf(r, '0.5') ?? (r.point != null && Number.isFinite(r.point) ? r.point : null)

/** The run lines of the procurement assets with a listed future, in asset order (feed wheat reads milling wheat's run; malt has none). */
function outlookRunLines(): ProcCommodityId[] {
  const out: ProcCommodityId[] = []
  for (const asset of PROC_ASSETS) {
    const line = FORECAST_LINE_BY_ASSET[asset]
    if (line == null) continue
    const run = priceRunLine(line)
    if (rootOf(run) != null && !out.includes(run)) out.push(run)
  }
  return out
}

/** One heatmap cell of the ensemble at h against a benchmark (header). */
export function skillCell(line: ProcCommodityId, h: number, grid: Pick<SkillGrid, 'benchmark' | 'metric'>, at: ScoreAt): SkillCell {
  const ens = (metric: MetricId) => at('ensemble', metric, h)
  const base = { line, target: 'price_usd' as const, h, dmP: ens(grid.benchmark === 'futures' ? 'dm_p_futures' : 'dm_p_naive')?.value ?? null }
  if (grid.metric === 'rrmse') {
    if (grid.benchmark === 'futures') {
      const r = ens('rrmse_futures')
      return { ...base, value: r?.value ?? null, ciLow: r?.ciLo ?? null, ciHigh: r?.ciHi ?? null, n: r?.n ?? 0 }
    }
    const s = ens('skill_naive')
    return { ...base, value: s?.value == null ? null : 1 - s.value, ciLow: s?.ciHi == null ? null : 1 - s.ciHi, ciHigh: s?.ciLo == null ? null : 1 - s.ciLo, n: s?.n ?? 0 }
  }
  const mine = ens('crps')
  const theirs = at(grid.benchmark, 'crps', h)
  const value = mine?.value != null && theirs?.value != null && theirs.value > 0 ? 1 - mine.value / theirs.value : null
  return { ...base, value, ciLow: null, ciHigh: null, n: Math.min(mine?.n ?? 0, theirs?.n ?? 0) }
}

/** The four skill grids of the ensemble over every line with a scored backtest (the heatmap rows are the assets); [] when no line has one. */
function outlookSkill(runs: readonly { line: ProcCommodityId; run: ForecastRunRecord }[]): SkillGrid[] {
  const lines = runs.flatMap(({ line, run }) => {
    const rows = readScores(run.id, { window: 'expanding', regime: null, method: ['ensemble', 'futures', 'naive'], metric: SKILL_METRICS })
    return rows.length > 0 ? [{ line, at: scoreIndex(rows) }] : []
  })
  if (lines.length === 0) return []
  return SKILL_GRIDS.map((grid) => ({ ...grid, cells: lines.flatMap(({ line, at }) => OUTLOOK_HS.map((h) => skillCell(line, h, grid, at))) }))
}

/** One row per method of the run from the headline bucket's rows (header), lowest rRMSE vs futures first. */
function outlookLeaderboard(at: ScoreAt, methods: readonly ForecastMethodId[]): LeaderboardRow[] {
  const bucket = OUTLOOK_HEADLINE_BUCKET
  const crpsFutures = at('futures', 'crps', bucket)?.value ?? null
  const rows = methods.map((method): LeaderboardRow => {
    const get = (metric: MetricId) => at(method, metric, bucket)
    const rr = get('rrmse_futures')
    const dm = get('dm_p_futures')
    const crps = get('crps')?.value ?? null
    const futures = method === 'futures'
    return {
      method,
      family: methodFamily(method),
      rrmseVsFutures: futures ? 1 : (rr?.value ?? null),
      ci: futures || rr?.ciLo == null || rr.ciHi == null ? null : [rr.ciLo, rr.ciHi],
      crpsSkill: crps != null && crpsFutures != null && crpsFutures > 0 ? 1 - crps / crpsFutures : null,
      coverage80: get('cov80')?.value ?? null,
      coverage90: get('cov90')?.value ?? null,
      winkler90: get('winkler90')?.value ?? null,
      hitRate: get('dir_acc')?.value ?? null,
      ptP: get('pt_p')?.value ?? null,
      dmP: futures ? null : (dm?.value ?? null),
      n: dm?.n ?? rr?.n ?? 0,
      cleanWindow: true,
      licence: FORECAST_METHODS[method].licence,
    }
  })
  const order = (m: ForecastMethodId): number => FORECAST_METHOD_IDS.indexOf(m)
  return rows.sort((a, b) => (a.rrmseVsFutures ?? Infinity) - (b.rrmseVsFutures ?? Infinity) || order(a.method) - order(b.method))
}

/** The target values of a line from `from` (a month) through the last complete month at the as-of: y by 'YYYY-MM' (null for a gap). */
function outlookTargets(line: ProcCommodityId, asOf: string, from: string): { y: Map<string, number | null>; lastMonth: string | null; dataThrough: string | null } {
  const { root, asset } = targetRootOf(line)
  const series = buildTargetSeries({ root, asset, bars: readRootContractBars(root, asOf, { from }), asOf })
  return { y: new Map(series.months.map((t) => [t.month, t.y])), lastMonth: series.months.at(-1)?.month ?? null, dataThrough: series.dataThrough }
}

/**
 * Why a line with a listed future has no backtest to show (header), from the uncut series: its gap
 * months or fewer than 96 months with a value (`blocked`: no run can score while they hold), else not
 * computed.
 */
function outlookNoRun(line: ProcCommodityId, asOf: string): { reason: string; blocked: boolean; lastMonth: string | null; dataThrough: string | null } {
  const series = priceTargetSeries(line, { asOf })
  const valued = series.months.filter((t) => t.y != null).length
  const parts: string[] = []
  if (valued < MIN_TRAIN_MONTHS) parts.push(`needs ${MIN_TRAIN_MONTHS} months of contract history; ${valued} available${series.gaps.length > 0 ? ` (${countOf(series.months.length, 'month')} in the series, ${series.gaps.length} of them gaps)` : ''}`)
  if (series.gaps.length > 0) parts.push(`${countOf(series.gaps.length, 'gap month')} inside the ${series.root} series below ${MIN_TARGET_BARS} closes of the covering contract: ${series.gaps.join(', ')} — no run is possible until they are filled (the pipeline never interpolates)`)
  return { reason: parts.length > 0 ? parts.join('; ') : notComputed(line), blocked: parts.length > 0, lastMonth: series.months.at(-1)?.month ?? null, dataThrough: series.dataThrough }
}

/**
 * What a run's echoed hand-off manifest (facts §3) says: its last target month ('YYYY-MM'; null when
 * it names none) and how many candidate origins it listed (null when it carries no list: unknown, not
 * none — only an explicit empty list says the hand-off had no origin).
 */
function echoedManifest(run: ForecastRunRecord): { lastMonth: string | null; origins: number | null } {
  const m = run.manifest as unknown as Record<string, unknown>
  return {
    lastMonth: typeof m.lastMonth === 'string' && /^\d{4}-\d{2}/.test(m.lastMonth) ? monthOf(m.lastMonth) : null,
    origins: Array.isArray(m.origins) ? m.origins.length : null,
  }
}

/** The note of a succeeded backtest that stored no score: its hand-off's last month and the warning that says why (backtest.py's no-origin sentence first, else the first warning). */
function noScoresNote(run: ForecastRunRecord, lastMonth: string | null): string {
  const why = noOriginWarning(run.summary?.warnings)
  return `the latest backtest #${run.id}${lastMonth ? ` (series through ${lastMonth})` : ''} stored no scores${why ? `: ${quoted(why)}` : ''}`
}

/** A newer backtest attempt than the one shown that failed or is still running, as a sentence; null otherwise. */
function attemptNote(line: ProcCommodityId, shown: ForecastRunRecord | null): string | null {
  const attempt = latestRun('backtest', line, 'price_usd', { status: 'any' })
  if (attempt == null || attempt.status === 'succeeded' || (shown != null && attempt.id < shown.id)) return null
  return attempt.status === 'failed'
    ? `the latest backtest attempt #${attempt.id} (${attempt.startedAt.slice(0, 10)}) failed: ${attempt.error == null ? 'no reason stored' : quoted(attempt.error)}`
    : `backtest #${attempt.id} is running since ${attempt.startedAt}`
}

/**
 * The promotion-gate sentences (header). Where no horizon promotes a model: the gate untested at every
 * horizon, futures winning at every horizon (only when every horizon FAILED), or the failed and the
 * untested horizons named — plus the headline bucket's pooled pass when it passed although no single
 * horizon did. Otherwise: where a model is shown, and every horizon whose lowest-rRMSE method fails
 * while a runner-up passed.
 */
function gateNotes(gates: readonly HorizonGate[], headline: BucketGate | null): string[] {
  const shown = gates.filter((g) => g.promoted !== 'futures')
  if (shown.length === 0) {
    // A horizon that promotes no model is failed or untested ('passed' promotes its best method).
    const failed = gates.filter((g) => g.status === 'failed').map((g) => g.horizon)
    const untested = gates.filter((g) => g.status !== 'failed').map((g) => g.horizon)
    const notes = [
      failed.length === 0
        ? OUTLOOK_UNTESTED
        : untested.length === 0
          ? OUTLOOK_FUTURES_WINS
          : `No model passes the promotion gate at any horizon: futures wins at ${horizonSpans(failed)}; ${horizonSpans(untested)} ${untested.length === 1 ? 'is' : 'are'} untested (fewer than ${MIN_SCORED_ORIGINS} scored origins or no evidence) — the fan is the futures-implied benchmark with its own bands`,
    ]
    const pooled = headline?.status === 'passed' ? headline.best : null
    if (pooled != null && headline != null)
      notes.push(
        `${pooled.method} passes the promotion gate over ${bucketLabel(headline.bucket)} pooled (rRMSE vs futures ${num(pooled.rrmse, 3)}, DM/HLN p ${pooled.dmP == null ? '—' : num(pooled.dmP, 3)}, n ${pooled.n}) but at no single horizon, so the fan shows the futures benchmark at every horizon`,
      )
    return notes
  }
  const notes = [`The fan shows a model where it passed the promotion gate — ${shown.map((g) => `${g.promoted} at h${g.horizon}`).join(', ')} — and the futures-implied benchmark at every other horizon`]
  for (const g of shown) {
    if (g.status !== 'passed' && g.best != null) notes.push(`h${g.horizon}: ${g.best.method} has the lowest rRMSE vs futures (${num(g.best.rrmse, 3)}) but ${g.best.status === 'failed' ? 'fails' : 'is untested at'} the gate (DM/HLN p ${g.best.dmP == null ? '—' : num(g.best.dmP, 3)}, n ${g.best.n}); ${g.promoted}, which passed, is shown`)
  }
  return notes
}

/** The USD/t fan at the live origin (header); null with the reason when the vintage holds none of the methods it shows. */
function outlookUsdFan(a: {
  line: ProcCommodityId
  root: HedgeRoot
  origin: string
  live: readonly LiveForecast[]
  promoted: Readonly<Record<number, ForecastMethodId>>
  y: ReadonlyMap<string, number | null>
  at: ScoreAt
}): { fan: FanView | null; notes: string[] } {
  const originMonth = monthOf(a.origin)
  const dates = [...monthRange(addMonths(originMonth, 1 - OUTLOOK_HISTORY_MONTHS), OUTLOOK_HISTORY_MONTHS), ...OUTLOOK_HS.map((h) => addMonths(originMonth, h))]
  const slot = new Map(dates.map((d, i) => [d, i]))
  const blank = (): (number | null)[] => dates.map(() => null)
  const forecast = { p10: blank(), p25: blank(), p50: blank(), p75: blank(), p90: blank() }
  const shown: Partial<Record<number, ForecastMethodId>> = {}
  const fellBack: string[] = []
  const absent: number[] = []
  for (const h of OUTLOOK_HS) {
    const want = a.promoted[h] ?? 'futures'
    const own = a.live.find((r) => r.method === want && r.horizon === h)
    const row = own ?? (want === 'futures' ? undefined : a.live.find((r) => r.method === 'futures' && r.horizon === h))
    const i = row == null ? undefined : slot.get(monthOf(row.targetMonth))
    if (row == null || i == null) {
      absent.push(h)
      continue
    }
    if (own == null) fellBack.push(`h${h} (${want})`)
    shown[h] = row.method
    forecast.p10[i] = tauOf(row, '0.1')
    forecast.p25[i] = tauOf(row, '0.25')
    forecast.p50[i] = p50Of(row)
    forecast.p75[i] = tauOf(row, '0.75')
    forecast.p90[i] = tauOf(row, '0.9')
  }
  const notes: string[] = []
  if (fellBack.length) notes.push(`no live vintage of the promoted method at ${fellBack.join(', ')} for origin ${originMonth}: the futures benchmark's live vintage is shown there`)
  if (absent.length === OUTLOOK_HS.length) {
    const methods = [...new Set(OUTLOOK_HS.map((h) => a.promoted[h] ?? 'futures'))]
    return { fan: null, notes: [...notes, `the live vintage of origin ${originMonth} holds neither the methods the fan shows (${methods.join(', ')}) nor the futures benchmark: no fan`] }
  }
  if (absent.length) notes.push(`no live value at ${absent.map((h) => `h${h}`).join(', ')} for origin ${originMonth}`)
  const strip = new Map(futuresStrip(a.line, [a.origin]).map((s) => [s.targetMonth, s.implied]))
  const stripValues = dates.map((d, i) => (i < OUTLOOK_HISTORY_MONTHS ? null : (strip.get(d) ?? null)))
  if (stripValues.every((v) => v == null)) notes.push(`futures strip: no ${a.root} close of the covering contracts on or before ${a.origin}`)
  let hit = 0
  let n = 0
  for (const h of OUTLOOK_HS) {
    const method = shown[h]
    const r = method == null ? undefined : a.at(method, 'cov80', h)
    if (r?.value == null || !(r.n > 0)) continue
    hit += Math.round(r.value * r.n)
    n += r.n
  }
  notes.push(OUTLOOK_USD_BUDGET_NOTE)
  return {
    fan: {
      dates,
      history: dates.map((d, i) => (i < OUTLOOK_HISTORY_MONTHS ? (a.y.get(d) ?? null) : null)),
      forecast,
      futuresStrip: stripValues.some((v) => v != null) ? stripValues : null,
      budget: null,
      unit: `USD/t (${a.root} contract covering the month)`,
      realisedCoverage80: n > 0 ? { hit, n } : null,
    },
    notes,
  }
}

/** The landed PHP/t fan (decision 3, header): the USD/t fan through the landed-cost formula at the budget origin and the budget rate; null with the reason. */
function outlookLandedFan(line: ProcCommodityId, usd: FanView, asOf: string): { fan: FanView | null; notes: string[] } {
  const spec = PROC_COMMODITIES[line]
  const fail = (why: string): { fan: null; notes: string[] } => ({ fan: null, notes: [`landed PHP/t fan not built: ${why}`] })
  const origin = BUDGET_ORIGINS[line]
  if (origin == null) return fail(`${spec.label} has no budget origin`)
  if (origin.toUpperCase() === 'PH') return fail(`the ${spec.short.toLowerCase()} budget origin is the domestic route (PH), which the contract price does not price${spec.hedgeNote ? ` — ${spec.hedgeNote}` : ''}`)
  const basis = repo.currentPolicy().policy.defaultBasis[line]?.[origin]
  if (basis == null) return fail(`no default FOB basis for ${line} from ${origin} in the policy (defaultBasis): the contract price alone is not a landed price`)
  const inputs = new Map<string, LandedCostInput>()
  const unpriced = new Map<string, string[]>()
  for (const month of usd.dates) {
    const r = resolveLandedInput({ commodity: line, origin, month, asOf, fxKind: 'budget', price: { basis: 'fob', value: 0, currency: 'USD' } })
    if (r.input == null) return fail(`${origin} ${month}: missing ${r.missing.join(', ')}${r.notes.length ? ` — ${r.notes[0]}` : ''}`)
    if (r.input.fx.kind !== 'budget') return fail(`no budget USD/PHP rate on or before ${asOf} (no forward strip in proc_fx_forwards; a spot stand-in is not the budget rate)`)
    const probe = landedCost(r.input)
    if (!complete(probe)) return fail(`${origin} ${month}: the price chain is incomplete (missing ${probe.missing.join(', ')})`)
    for (const leg of probe.missing) unpriced.set(leg, [...(unpriced.get(leg) ?? []), month])
    inputs.set(month, r.input)
  }
  const toLanded = (month: string, usdT: number | null): number | null => {
    const input = inputs.get(month)
    const fob = usdT == null ? null : usdT + basis.usdT
    return input == null || fob == null || !(fob >= 0) ? null : landedCost({ ...input, price: { basis: 'fob', value: fob, currency: 'USD' } }).effectiveCostPhpT
  }
  const map = (values: readonly (number | null)[]): (number | null)[] => values.map((v, i) => toLanded(usd.dates[i], v))
  const fx = inputs.get(usd.dates[0])!.fx
  const ahead = usd.dates.slice(OUTLOOK_HISTORY_MONTHS)
  const budgets = ahead.map((m) => repo.budgetFor(line, m, asOf)?.budgetPhpT ?? null).filter((v): v is number => v != null)
  const notes = [
    `landed PHP/t fan: the ${origin} route, FOB = the contract price + the policy basis ${num(basis.usdT)} USD/t (${basis.note}), the other legs as stored and FX at the budget rate ${num(fx.usdPhp, 4)} PHP/USD (12M forward-strip average${fx.asOf ? ` as of ${fx.asOf}` : ''}); every leg is Modeled and the FX uncertainty lives in cost-at-risk, not in this fan`,
  ]
  for (const [leg, months] of unpriced) notes.push(`landed PHP/t fan: priced without ${leg} in ${months.length === usd.dates.length ? 'every month' : months.join(', ')}`)
  if (budgets.length === 0) notes.push(`landed PHP/t fan: no budget row for ${ahead[0]} … ${ahead[ahead.length - 1]} set on or before ${asOf} — POST /api/procurement/budgets/from-strip`)
  else if (budgets.length < ahead.length) notes.push(`landed PHP/t budget: the mean of the ${budgets.length} of ${ahead.length} forecast months with a budget row`)
  return {
    fan: {
      dates: usd.dates,
      history: map(usd.history),
      forecast: { p10: map(usd.forecast.p10), p25: map(usd.forecast.p25), p50: map(usd.forecast.p50), p75: map(usd.forecast.p75), p90: map(usd.forecast.p90) },
      futuresStrip: usd.futuresStrip ? map(usd.futuresStrip) : null,
      budget: meanOf(budgets),
      unit: OUTLOOK_LANDED_UNIT,
      realisedCoverage80: usd.realisedCoverage80,
    },
    notes,
  }
}

/** Reliability at RELIABILITY_HORIZON for the method promoted there (header), over the scored targets only (the backtest's own observed target months). */
function outlookReliability(a: { method: ForecastMethodId; at: ScoreAt; points: readonly ForecastPoint[]; y: ReadonlyMap<string, number | null>; through: string | null }): OutlookView['reliability'] {
  const h = RELIABILITY_HORIZON
  const rmse = a.at(a.method, 'rmse', h)?.value ?? null
  const outcomes = a.points
    .filter((p) => p.method === a.method && p.horizon === h && (a.through == null || monthOf(p.targetMonth) <= a.through))
    .flatMap((p) => {
      const month = monthOf(p.targetMonth)
      const actual = a.y.get(month) ?? null
      const lo = tauOf(p, '0.05')
      const hi = tauOf(p, '0.95')
      return actual == null || lo == null || hi == null ? [] : [{ month, actual, lo, hi }]
    })
  const band90 = meanOf(outcomes.map((o) => (o.hi - o.lo) / 2))
  const decembers = outcomes.filter((o) => o.month.endsWith('-12'))
  const years = decembers.length
  const yearsAbove = years > 0 ? decembers.filter((o) => o.actual > o.hi).length : null
  const yearsBelow = years > 0 ? decembers.filter((o) => o.actual < o.lo).length : null
  const tail = years > 0 ? `; ${yearsAbove} of ${countOf(years, 'year')} ended above it and ${yearsBelow} below (December outcomes)` : ''
  const sentence = rmse == null || band90 == null ? null : `At h = ${h} (${FORECAST_METHODS[a.method].label}) the 90 % band is ±$${num(band90, 1)}/t over the ${countOf(outcomes.length, 'scored target')} (RMSE $${num(rmse, 1)}/t)${tail}`
  return { sentence, rmse, band90, h, yearsAbove, yearsBelow }
}

type VintageRow = Quantiled & { method: ForecastMethodId; origin: string; horizon: number; targetMonth: string }

/** The hedgehog (decision 8, header): the last backtest vintages plus every live vintage, each the P50 path of the method the fan shows at each h. */
function outlookHedgehog(a: { points: readonly VintageRow[]; live: readonly VintageRow[]; promoted: Readonly<Record<number, ForecastMethodId>>; y: ReadonlyMap<string, number | null> }): { hedgehog: OutlookView['hedgehog']; note: string | null } {
  const byOrigin = (rows: readonly VintageRow[]): Map<string, VintageRow[]> => {
    const out = new Map<string, VintageRow[]>()
    for (const r of rows) out.set(r.origin, [...(out.get(r.origin) ?? []), r])
    return out
  }
  const back = byOrigin(a.points)
  const live = byOrigin(a.live)
  const backOrigins = [...back.keys()].sort().slice(-OUTLOOK_HEDGEHOG_VINTAGES)
  const liveOrigins = [...live.keys()].sort()
  const chosen = new Map<string, VintageRow[]>([...backOrigins.map((o) => [o, back.get(o)!] as const), ...liveOrigins.map((o) => [o, live.get(o)!] as const)])
  const origins = [...chosen.keys()].sort()
  if (origins.length === 0) return { hedgehog: { dates: [], realised: [], vintages: [] }, note: null }
  const first = addMonths(monthOf(origins[0]), 1)
  const dates = monthRange(first, monthsAhead(first, addMonths(monthOf(origins[origins.length - 1]), HORIZONS)) + 1)
  const slot = new Map(dates.map((d, i) => [d, i]))
  const vintages = origins.map((origin) => {
    const rows = chosen.get(origin)!
    const values: (number | null)[] = dates.map(() => null)
    for (const h of OUTLOOK_HS) {
      const r = rows.find((x) => x.method === a.promoted[h] && x.horizon === h) ?? rows.find((x) => x.method === 'futures' && x.horizon === h)
      const i = r == null ? undefined : slot.get(monthOf(r.targetMonth))
      if (r != null && i != null) values[i] = p50Of(r)
    }
    return { origin: monthOf(origin), values }
  })
  const backShown = backOrigins.filter((o) => !live.has(o))
  const span = (os: readonly string[]): string => (os.length ? `, origins ${monthOf(os[0])} → ${monthOf(os[os.length - 1])}` : '')
  return {
    hedgehog: { dates, realised: dates.map((d) => a.y.get(d) ?? null), vintages },
    note: `hedgehog: ${countOf(backShown.length, 'backtest vintage')} (expanding window${span(backShown)}) and ${countOf(liveOrigins.length, 'live vintage')}${span(liveOrigins)}, each the P50 path of the method the fan shows at each horizon; a live vintage replaces the backtest one of its origin`,
  }
}

/** The ENSO line (header): the season usable at the as-of in the cockpit's wording, with its ONI, the RONI of the same season when stored and the season; without an ENSO series, the data job that stores it. */
function outlookEnso(asOf: string): string {
  const state = ensoState(asOf)
  if (state == null) return readSeries('ENSO_ONI').length === 0 ? ENSO_MISSING : `no ENSO season public on or before ${asOf}`
  const roni = readSeries('ENSO_RONI').find((p) => p.date === state.season)?.value ?? null
  const season = `${SEASON_OF_MONTH[Number(state.season.slice(5, 7))] ?? state.season.slice(0, 7)} ${state.season.slice(0, 4)}`
  return `${ensoPhase(state.oni)} (ONI ${signed(state.oni)}${roni == null ? '' : `, RONI ${signed(roni)}`}, ${season})`
}

/**
 * The tercile of the latest visible US stocks-to-use vintage among every visible vintage (header):
 * visible = stamped at or before `cut`, the instant the release flags are read at; `when` words that
 * instant without a wall clock. Null without a WASDE table or below three vintages.
 */
function outlookStocksToUse(asset: AssetId, cut: string, when: string): { tercile: OutlookView['regime']['stocksToUseTercile']; note: string | null } {
  const table = WASDE_COMMODITY_BY_ASSET[asset]
  if (table == null) return { tercile: null, note: null }
  const key = wasdeSeriesKey(table.us, 'United States', STOCKS_TO_USE)
  const rows = wasdeStocksToUseCovariate('wasde_stu_us', readReleases(key)).filter((r) => r.availableAt <= cut)
  if (rows.length < 3) return { tercile: null, note: `stocks-to-use tercile: ${countOf(rows.length, 'visible vintage')} of ${key} ${when} (three are needed)` }
  const latest = rows.reduce((a, b) => (b.availableAt > a.availableAt ? b : a))
  const rank = (rows.filter((r) => r.value < latest.value).length + rows.filter((r) => r.value === latest.value).length / 2) / rows.length
  const tercile = rank < 1 / 3 ? 'low' : rank > 2 / 3 ? 'high' : 'mid'
  return { tercile, note: `stocks-to-use: US ${num(latest.value, 4)} in the vintage of ${latest.ds}, the ${tercile} tercile of ${rows.length} visible vintages` }
}

/**
 * An instant in a sentence the page shows: '10 Nov 2026 17:00 UTC' — the day zero-padded as the client's fmtDate prints
 * dates, the seconds only when not :00, the date and the time with its zone each held together by no-break spaces (a
 * line breaks only between them, never inside a date or between a time and its zone). A value that is not an ISO
 * instant with a zone, or names a day or time that does not exist (Date.parse would roll 30 February into March), is
 * returned as stored, never hidden or guessed. PURE.
 */
export function instantText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.exec(iso)
  if (!m) return iso
  const [y, mo, day, h, min, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  const date = new Date(Date.UTC(y, mo - 1, day))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== day || h > 23 || min > 59 || s > 59) return iso
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const d = new Date(t)
  const two = (n: number): string => String(n).padStart(2, '0')
  const sec = d.getUTCSeconds()
  const nb = '\u00a0'
  return `${two(d.getUTCDate())}${nb}${MONTH_NAMES[d.getUTCMonth()]}${nb}${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${sec ? `:${two(sec)}` : ''}${nb}UTC`
}

/**
 * One release flag: the last release, the next one (a placeholder says tentative) and the blackout, in the words
 * calendar.ts releaseLine gives a summary line, each instant read as a date, time and zone (instantText).
 */
function releaseFlagOf(name: string, s: ReleaseState): string {
  const when = (r: NonNullable<ReleaseState['next']>): string => `${instantText(r.releaseAt)}${r.tentative ? ' (tentative)' : ''}`
  const last = s.last ? `${s.last.label} out ${when(s.last)}` : 'no earlier release in the calendar'
  const next = s.next ? `next ${s.next.label} ${when(s.next)}` : 'no release scheduled'
  return `${name}: ${last}; ${next}${s.inBlackout ? ' — within 24 h (blackout)' : ''}`
}

/** The WASDE and COT states at `now` (the current instant, or the start of a pinned as-of day) for an asset with a WASDE table / a COT market. */
function outlookFlags(asset: AssetId, now: Date | string): string[] {
  const flags: string[] = []
  if (WASDE_COMMODITY_BY_ASSET[asset] != null) flags.push(releaseFlagOf('WASDE', trackedReleaseState('wasde', now)))
  if (UNIVERSE[asset].cot != null) flags.push(releaseFlagOf('COT', trackedReleaseState('cot', now)))
  return flags
}

/** The ensemble's regime rows (MAE over every horizon by the ENSO phase at the origin, expanding window). */
function outlookErrorByRegime(runId: number): OutlookView['regime']['errorByRegime'] {
  const rows = readScores(runId, { method: 'ensemble', window: 'expanding', horizon: null, bucket: 'all', metric: 'mae' }).filter((r) => r.regime != null)
  return REGIME_LABELS.flatMap(([id, regime]) => {
    const r = rows.find((x) => x.regime === id)
    return r ? [{ regime, mae: r.value, n: r.n }] : []
  })
}

/**
 * The runs a pinned as-of day does not pin (header): the backtest finished after it, the live vintage
 * shown with its origin or any of its rows created after it (a forced re-run can add a method's rows
 * later); null when none is.
 */
function unpinnedRunsNote(asOf: string, backtest: ForecastRunRecord, live: readonly LiveForecast[]): string | null {
  const after: string[] = []
  const finished = backtest.finishedAt?.slice(0, 10) ?? null
  if (finished != null && finished > asOf) after.push(`backtest #${backtest.id} finished ${finished}`)
  if (live.length > 0) {
    const created = live.map((r) => r.createdAt.slice(0, 10)).sort()
    const [first, last] = [created[0], created[created.length - 1]]
    if (live[0].origin.slice(0, 10) > asOf || last > asOf) after.push(`live vintage of origin ${monthOf(live[0].origin)} created ${first}${last !== first ? ` … ${last}` : ''}`)
  }
  return after.length ? `${OUTLOOK_UNPINNED_HEAD} ${asOf}: ${after.join(', ')}` : null
}

/**
 * OutlookView.latestSettle: the newest stored settle of the contract covering the as-of month — the covering rule of the
 * value signal and the forecast target (forecast/targets.ts tradingCoverMonth: the first active month on or after it whose
 * contract still trades in it), read as prices.ts reads a settle (settleFor: the contract_bars close on or before the
 * as-of, then for KE the Yahoo listed-month row, then a dated snapshot) — in its native quote (the universe unitLabel) and
 * in USD per tonne. Null for a line without a listed future (malt), with no settle stored, or with a row the readers
 * refuse: it never costs the view.
 */
function outlookLatestSettle(root: HedgeRoot | null, asset: AssetId, asOf: string): OutlookView['latestSettle'] {
  if (root == null) return null
  try {
    const month = tradingCoverMonth(root, monthOf(asOf))
    const settle = settleFor(root, month, asOf)
    const usdT = settle == null ? null : usdPerTonne(asset, settle.price)
    return settle == null || usdT == null ? null : { contract: contractSymbol(root, month), date: settle.asOf, price: settle.price, unit: UNIVERSE[asset].unitLabel, usdT }
  } catch {
    return null
  }
}

/**
 * GET /views/outlook?asset: the price fan of the asset's line, its backtest scorecard against the
 * futures-implied benchmark and the regime read (see the Outlook section header). Throws for an
 * asset without a procurement price line (the router validates the asset first).
 */
export function outlookView(asset: AssetId, opts: ViewOptions): OutlookView {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const line = FORECAST_LINE_BY_ASSET[asset]
  if (line == null) throw new Error(`outlookView: ${asset} has no procurement price line (FORECAST_LINE_BY_ASSET)`)
  const runLine = priceRunLine(line)
  const root = rootOf(runLine)
  const spec = PROC_COMMODITIES[line]
  // The newest settle of the contract covering the as-of month (the run line's root): every return path carries it.
  const latestSettle = outlookLatestSettle(root, PROC_COMMODITIES[runLine].asset, asOf)
  const backtests = outlookRunLines().flatMap((l) => {
    const run = latestRun('backtest', l, 'price_usd')
    return run ? [{ line: l, run }] : []
  })
  const skill = outlookSkill(backtests)
  // The regime panel's release reads share ONE instant: the current one on the live path, the start of a pinned as-of day
  // (calendar.ts reads a bare date so) — a release later that day is still the next one, its blackout shows, and its
  // stocks-to-use vintage is not counted yet.
  const releaseNow: Date | string = opts.asOf == null ? new Date() : asOf
  const releaseCut = typeof releaseNow === 'string' ? `${releaseNow}T00:00:00Z` : `${releaseNow.toISOString().slice(0, 19)}Z`
  const stu = outlookStocksToUse(asset, releaseCut, opts.asOf == null ? `on or before ${asOf}` : `at the start of ${asOf}`)
  const regimeBase = { enso: outlookEnso(asOf), stocksToUseTercile: stu.tercile, flags: outlookFlags(asset, releaseNow) }
  const notes: string[] = []
  if (root != null && spec.priceBasis === 'regulated') notes.push(`${spec.short}: ${spec.hedgeNote ?? `${HEDGE_ROOT_SPECS[root].label} is a world reference only`}`)
  const regimeNotes = stu.note ? [stu.note] : []
  const empty = {
    ...stamp(opts.persona),
    asset,
    line,
    asOf,
    ensembleVersion: null,
    runId: null,
    validation: 'untested' as const,
    validationByBucket: untestedBuckets(),
    fans: { usdT: null, landedPhpT: null },
    skill,
    leaderboard: [],
    fva: [],
    hedgehog: { dates: [], realised: [], vintages: [] },
    reliability: nullReliability(),
    regime: { ...regimeBase, errorByRegime: [] },
    scoredOrigins: 0,
    requiredOrigins: MIN_SCORED_ORIGINS,
    trackRecordBuilding: true,
    latestSettle,
  }

  // Malt: no listed future, no run, no fan.
  if (root == null) {
    return {
      ...empty,
      origin: addMonths(asOfMonth, -1),
      dataThrough: null,
      emptyReason: OUTLOOK_MALT_REASON,
      provenance: provenance(`proc_forecast_runs (no ${line} run: no listed future) · macro_series ENSO_ONI · proc_release_calendar`, asOf, { modeled: false, note: [...notes, ...regimeNotes].join(' · ') }),
    }
  }

  const backtest = backtests.find((b) => b.line === runLine)?.run ?? null
  const attempt = attemptNote(runLine, backtest)
  if (attempt) notes.push(attempt)
  const rows = backtest == null ? [] : readScores(backtest.id, { window: 'expanding', regime: null })
  // The echoed hand-off manifest (facts §3): the last target month the backtest observed and its candidate origins.
  const echoed = backtest == null ? null : echoedManifest(backtest)

  // No backtest with scores: why, from the uncut target series — unless the run saw this very history and scored nothing
  // yet (header: at exactly 96 months its one candidate origin is scored once the month after it is observed), which is
  // track record building and is served below like any run.
  if (backtest == null || rows.length === 0) {
    const state = outlookNoRun(runLine, asOf)
    const sawHistory = echoed != null && !state.blocked && echoed.origins !== 0 && echoed.lastMonth != null && (state.lastMonth == null || echoed.lastMonth >= state.lastMonth)
    if (backtest != null) notes.push(noScoresNote(backtest, echoed?.lastMonth ?? null))
    if (backtest == null || !sawHistory) {
      if (backtest != null && !state.blocked)
        notes.push(`backtest #${backtest.id} ran on an earlier history (${echoed?.lastMonth == null ? 'its manifest names no last target month' : `months through ${echoed.lastMonth}`}${echoed?.origins === 0 ? ', no candidate origin' : ''}); the series now runs through ${state.lastMonth ?? '—'}`)
      return {
        ...empty,
        origin: state.lastMonth ?? addMonths(asOfMonth, -1),
        dataThrough: state.dataThrough,
        emptyReason: state.reason,
        provenance: provenance(`proc_forecast_runs (no scored backtest of ${runLine}) · contract_bars ${root} · macro_series ENSO_ONI · proc_releases WASDE · proc_release_calendar`, state.dataThrough ?? asOf, { modeled: false, note: [...notes, ...regimeNotes].join(' · ') }),
      }
    }
  }

  const at = scoreIndex(rows)
  const gates = gateByHorizon(backtest.id)
  const promoted: Record<number, ForecastMethodId> = Object.fromEntries(gates.map((g) => [g.horizon, g.promoted]))
  // validationByBucket's projection of the bucket gates, read once: the headline bucket's gate also words the pooled pass.
  const bucketGates = gateByBucket(backtest.id)
  const byBucket = Object.fromEntries(bucketGates.map((g) => [g.bucket, g.status])) as Record<HorizonBucket, ValidationStatus>
  const shownMethods = [...new Set(OUTLOOK_HS.map((h) => promoted[h]))]
  const relMethod = promoted[RELIABILITY_HORIZON]
  const scoredOrigins = (at('ensemble', 'rmse', RELIABILITY_HORIZON) ?? at('futures', 'rmse', RELIABILITY_HORIZON))?.n ?? 0
  const trackRecordBuilding = scoredOrigins < MIN_SCORED_ORIGINS
  const headline = rows.filter((r) => r.horizon == null && r.bucket === OUTLOOK_HEADLINE_BUCKET && (LEADERBOARD_METRICS as string[]).includes(r.metric))
  const leaderboard = outlookLeaderboard(at, FORECAST_METHOD_IDS.filter((m) => headline.some((r) => r.method === m)))
  if (backtest.env.mode !== 'full') notes.unshift(OUTLOOK_LITE_NOTE)
  notes.push(...gateNotes(gates, bucketGates.find((g) => g.bucket === OUTLOOK_HEADLINE_BUCKET) ?? null))

  // Stored rows the fan, the hedgehog and the reliability read.
  const points = readPoints(backtest.id, { method: [...new Set([...shownMethods, relMethod])], window: 'expanding' })
  const liveOrigin = latestLiveOrigin(runLine, 'price_usd')
  const live = liveOrigin == null ? [] : readLive({ commodity: runLine, target: 'price_usd', origin: liveOrigin })
  const liveAll = readLive({ commodity: runLine, target: 'price_usd', method: [...new Set([...shownMethods, 'futures' as const])] })
  const earliest = [
    ...points.map((p) => monthOf(p.origin)),
    ...liveAll.map((r) => monthOf(r.origin)),
    ...(liveOrigin ? [addMonths(monthOf(liveOrigin), 1 - OUTLOOK_HISTORY_MONTHS)] : []),
  ].reduce<string | null>((m, x) => (m == null || x < m ? x : m), null)
  const target = outlookTargets(runLine, asOf, earliest ?? addMonths(asOfMonth, -OUTLOOK_HISTORY_MONTHS))
  const through = echoed?.lastMonth ?? null
  if (opts.asOf != null) {
    const unpinned = unpinnedRunsNote(asOf, backtest, live)
    if (unpinned) notes.push(unpinned)
  }

  // The fans. The forecast command names the run line: without line= it forecasts the default lines only.
  let usdT: FanView | null = null
  let landedPhpT: FanView | null = null
  const liveRun = live.length > 0 ? getRun(live[0].runId) : null
  if (liveOrigin == null) notes.push(`${OUTLOOK_NO_LIVE_NOTE} -- line=${runLine}`)
  else {
    const originMonth = monthOf(liveOrigin)
    if (target.lastMonth != null && target.lastMonth > originMonth) notes.push(`the live vintage is from origin ${originMonth}; ${target.lastMonth} has ended since and has no live vintage yet — run npm run proc:forecast -- line=${runLine}`)
    const usd = outlookUsdFan({ line: runLine, root, origin: liveOrigin, live, promoted, y: target.y, at })
    usdT = usd.fan
    notes.push(...usd.notes)
    if (usdT != null) {
      // A stored leg the pure formula refuses (a non-finite rate, a negative charge) costs the landed fan, never the view.
      let landed: { fan: FanView | null; notes: string[] }
      try {
        landed = outlookLandedFan(line, usdT, asOf)
      } catch (err) {
        landed = { fan: null, notes: [`landed PHP/t fan not built: ${quoted(err instanceof Error ? err.message : String(err))}`] }
      }
      landedPhpT = landed.fan
      notes.push(...landed.notes)
    }
  }

  const hedgehog = outlookHedgehog({ points, live: liveAll, promoted, y: target.y })
  if (hedgehog.note) notes.push(hedgehog.note)
  const errorByRegime = outlookErrorByRegime(backtest.id)
  if (errorByRegime.length) regimeNotes.push(OUTLOOK_REGIME_NOTE)
  const firstOrigin = points.length ? monthOf(points.reduce((m, p) => (p.origin < m ? p.origin : m), points[0].origin)) : null
  const lastOrigin = points.length ? monthOf(points.reduce((m, p) => (p.origin > m ? p.origin : m), points[0].origin)) : null
  const dataThrough = liveRun?.dataThrough ?? backtest.dataThrough ?? target.dataThrough
  const source = [
    `proc_forecast_runs #${backtest.id} (backtest${firstOrigin ? ` ${firstOrigin} → ${lastOrigin}` : ''}, expanding window)`,
    ...(liveOrigin ? [`live vintage ${monthOf(liveOrigin)}${liveRun ? ` (run #${liveRun.id})` : ''}`] : []),
    'proc_forecast_scores',
    'proc_forecast_points',
    'proc_forecast_live',
    `contract_bars ${root}`,
    ...(landedPhpT ? ['proc_budgets', 'landedCost@v1'] : []),
    'macro_series ENSO_ONI',
    'proc_releases WASDE',
    'proc_release_calendar',
  ].join(' · ')
  return {
    ...empty,
    origin: liveOrigin ? monthOf(liveOrigin) : (target.lastMonth ?? through ?? addMonths(asOfMonth, -1)),
    dataThrough,
    ensembleVersion: live.find((r) => r.method === 'ensemble')?.modelVersion ?? null,
    runId: backtest.id,
    validation: byBucket[OUTLOOK_HEADLINE_BUCKET],
    validationByBucket: byBucket,
    fans: { usdT, landedPhpT },
    leaderboard,
    fva: readFva(backtest.id),
    hedgehog: hedgehog.hedgehog,
    reliability: trackRecordBuilding || relMethod == null ? nullReliability() : outlookReliability({ method: relMethod, at, points, y: target.y, through }),
    regime: { ...regimeBase, errorByRegime },
    scoredOrigins,
    trackRecordBuilding,
    emptyReason: null,
    provenance: provenance(source, dataThrough ?? asOf, { modeled: landedPhpT != null, note: [...new Set([...notes, ...regimeNotes])].join(' · ') }),
  }
}

// ---------------------------------------------------------------------------
// Strategy (Stage 9): the Overview's next action, GET /views/strategy and the seam
// ---------------------------------------------------------------------------
// Decisions a reader must know (data/scratch/stage9/facts.md decisions 9, 12, 13, 16, 20 and 5b):
// - The view reads the stored runs, one per line (strategy/repo.ts latestRecommendations: the latest
//   SUCCEEDED recommend run of each line of the asset and its rows); it never re-runs the engine. It
//   serves the cards of every line, and for the line in focus (the asset's first line) the calendar,
//   the carry read and the CFaR its run summary stored. Each card's notional, FX and ladder come from
//   summary.sizing (B7), joined by delivery month. The view is AS OF that run (another line's run may be
//   older: its cards name it) and its live reads take the same as-of: the ladder as booked for the
//   coverage-gap rows (the run's twelve months M0..M11, decision 9), the seasonal block, the
//   substitution read, the landed cost and the line's latest strategy backtest (B3: the latest one with
//   results; a newer attempt that stored none is named in the note). Without any run the as-of is the
//   request's (today by default), the calendar is empty (the page names the job) and every other block
//   is still read.
// - A card's expected saving and worst case are the per-tonne figures × its tonnes (null for a 0 t card).
//   Its window is the tranches' span (starting after a release blackout), or for 0 t the review window
//   from the as-of to the end of the as-of month (the ladder's next monthly roll). A 0 t card's notional
//   is 0; a card with tonnes the run could not price (malt: no reference price) has none. The frozen
//   type says number; the JSON then carries null and the page prints a dash, never an invented 0.
// - Actions (decision 12). A linked card carries its approval's state, the persona's actions and the
//   headline refusal (approvalRow over actionsFor), and its approval's requiredTier and ladder: they bind
//   once submitted (governance sized the drafted subject at the submit day, and an escalation raises the
//   tier), while its notional stays the run's sizing (B7). An unlinked card with nothing to submit (no
//   tonnes or no instrument: a wait or a hold at the minimum) says so. Otherwise only the desk may submit
//   (TRANSITIONS.draft), and only when the seam can draft it today: the SAME seamDraft() the seam writes
//   from runs dry, so a card it would refuse (a delivery month already past, a regulated line, malt, a
//   month without a settle, no USD/PHP rate to size it) shows the reason instead of a button.
// - Landed cost (decision 13): the line in focus, the origin asked for or its budget origin
//   (BUDGET_ORIGINS), delivery month M1 (the Overview's month), at the unit the budgets are built at. The
//   legs are the waterfall at the BUDGET rate with its 'fx' step (0 by construction) replaced by "FX vs
//   budget" = the total at the selected rate − the total at the budget rate. Both totals come from two
//   resolver runs, never from scaling, so the legs sum to the total at the selected rate. 'locked' is the
//   tonnage-weighted fxRateLocked of the USD contracts the ladder counts in that month (an AUD lock is
//   not a USD/PHP rate), else the forward rate with its source saying so; fxMode is the kind served. A
//   price chain the resolver cannot complete is landed null with the gaps named: a legs-only total is
//   not a landed cost.
// - The seam (approvalFromRecommendation) runs in ONE outer transaction: 404, 409 already_linked, 409
//   stale_recommendation (naming the line's latest run), then the draft's refusals, all before any write
//   (422 nothing_to_submit, 409 stale_recommendation for a delivery month already past, 422
//   no_reference_price when it cannot be priced or sized, governance's own code), governance.submit as the
//   asserted persona (the desk only: governance's guard), recordDecision with the approval and the
//   forecast run, and linkRecommendation LAST. Any throw rolls every row back. The subject, the approval
//   and the decision take bookTag() and are dated the submit day; the evidence keeps the run's dates.

/** B6: the next action of an asset whose latest strategy run proposes nothing to submit. */
export const insidePolicyText = (asOf: string): string => `Inside policy: no purchase proposed (strategy run of ${asOf})`

/** The artifact entry of an asset; null when the artifact holds none (or a malformed one). */
function strategyEntry(art: ProcurementStrategyLite | null, asset: AssetId): ProcurementStrategyAssetLite | null {
  const byAsset: unknown = art?.byAsset
  if (byAsset == null || typeof byAsset !== 'object') return null
  const e = (byAsset as Partial<Record<AssetId, unknown>>)[asset]
  return e != null && typeof e === 'object' && typeof (e as ProcurementStrategyAssetLite).asOf === 'string' ? (e as ProcurementStrategyAssetLite) : null
}

/**
 * The Overview's next action per asset (decision 16, B6), read from the procurement:strategy artifact
 * (no domain import): the entry's own next action, "Inside policy: …" when its run proposes nothing, and
 * null (the page's "No strategy run yet" sentence) only for an asset without an entry. The note names
 * the runs' as-ofs when they are not the Overview's.
 */
export function strategyNextActions(asOf: string): { nextAction: (asset: AssetId) => ProcOverviewRow['nextAction']; note: string | null } {
  const art = readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)?.data ?? null
  const nextAction = (asset: AssetId): ProcOverviewRow['nextAction'] => {
    const e = strategyEntry(art, asset)
    if (e == null) return null
    const n = e.nextAction
    if (n != null && typeof n.text === 'string' && n.text !== '') return { text: n.text, recommendationId: typeof n.recommendationId === 'number' ? n.recommendationId : null }
    return { text: insidePolicyText(e.asOf), recommendationId: null }
  }
  const dates = [
    ...new Set(
      PROC_ASSETS.flatMap((a) => {
        const e = strategyEntry(art, a)
        return e ? [e.asOf] : []
      }),
    ),
  ].sort()
  const note = dates.some((d) => d !== asOf) ? `Next actions: the latest strategy run of each asset (as of ${dates.join(', ')}), not pinned to the as-of ${asOf}` : null
  return { nextAction, note }
}

/** Codes of the seam's own refusals (decision 12); governance's (403, 422 on sizing) stay GovernanceError. */
export type SeamErrorCode = 'not_found' | 'already_linked' | 'stale_recommendation' | 'nothing_to_submit' | 'no_reference_price' | 'no_buyer'

/** A refusal of POST /approvals/from-recommendation with its status; `body()` is the JSON the router answers ({ error, message, …extra }). */
export class RecommendationSeamError extends Error {
  constructor(
    readonly status: 404 | 409 | 422,
    readonly code: SeamErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'RecommendationSeamError'
  }
  body(): Record<string, unknown> {
    return { error: this.code, message: this.message, ...this.extra }
  }
}

/** The instruments the seam drafts (decisions 11 and 12, options program Stage 4): one contract, one call, or a collar's two legs. */
type SeamInstrument = 'physical_fixed' | 'cfr_basis_fix_futures' | 'call' | 'collar'
const isSeamInstrument = (i: StrategyInstrument): i is SeamInstrument => i === 'physical_fixed' || i === 'cfr_basis_fix_futures' || i === 'call' || i === 'collar'
const ACTION_PHRASE: Record<RecommendationAction, string> = { buy_now: 'buy now', layer: 'layer in', wait: 'wait', restrict: 'hold the minimum' }
const round2 = (x: number): number => Math.round(x * 100) / 100
const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

export type ContractDraftInput = z.output<typeof contractInputSchema>
export type HedgeDraftInput = z.output<typeof hedgeInputSchema>

/** A seam draft before it is written: the book row's input (the hub's schemas parsed it), the decision's action and what it was priced off. */
export type SeamDraft =
  | { subjectType: 'contract'; input: ContractDraftInput; action: DecisionAction; priceSource: string }
  | { subjectType: 'hedge'; input: HedgeDraftInput; action: DecisionAction; priceSource: string }
  /** A collar: both legs written with one structure id; the approval's subject is the bought call. */
  | { subjectType: 'collar'; input: CollarInput; action: DecisionAction; priceSource: string }

export type SeamDraftResult = { ok: true; draft: SeamDraft } | { ok: false; error: RecommendationSeamError }

/**
 * Why a recommendation has nothing to submit (decision 12): no tonnes or no instrument to draft (a wait
 * or a hold at the minimum — a wait's top-up to the minimum carries tonnes and IS submitted), or an
 * instrument the seam never drafts; null when it has something. PURE.
 */
export function nothingToSubmit(rec: Pick<StoredRecommendation, 'action' | 'tonnes' | 'instrument'>): string | null {
  if (rec.instrument === 'none' || !(rec.tonnes >= MIN_TONNES)) return `No tonnes to submit: the recommendation is to ${ACTION_PHRASE[rec.action]}`
  if (!isSeamInstrument(rec.instrument)) return `Nothing to submit: a ${rec.instrument} recommendation has no draft (the seam drafts a fixed-price or CFR basis contract, a call or a collar)`
  return null
}

/** The unit a seam draft is booked to (decision 12): the first business unit that buys the line (decisions.ts defaultBuyer's rule, the unit landedCost.ts prices at without an entity). */
function seamBuyer(line: ProcCommodityId): BusinessUnit | null {
  return repo.listEntities().find((e) => e.buys.includes(line)) ?? null
}

const refusal = (status: 404 | 409 | 422, code: SeamErrorCode, message: string, extra: Record<string, unknown> = {}): { ok: false; error: RecommendationSeamError } => ({
  ok: false,
  error: new RecommendationSeamError(status, code, message, extra),
})
/** governance's own test of a usable rate (usdPhpOf): a finite number above 0. */
const hasRate = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0

/**
 * The draft book subject a recommendation becomes (decision 12), built from the stores at `asOf` (the
 * submit day) WITHOUT writing anything: the seam writes it, the view runs it dry so the desk sees Send to
 * committee only on a card the seam can draft and governance can size. Defaults the recommendation does
 * not carry: the first unit that buys the line, its budget origin (BUDGET_ORIGINS), the quota bucket 'in'
 * where the line needs one, the delivery month as the shipment window, USD, no FX lock, no supplier.
 * - physical_fixed → an FOB contract at the covering contract's settle (prices.ts settleFor: contract
 *   bars, then the dated snapshot) + the policy's FOB basis at the origin, the price the landed resolver
 *   uses there.
 * - cfr_basis_fix_futures → a CFR basis contract on the covering contract, the basis = that FOB basis + the
 *   route's freight as the landed resolver prices it (the CFR premium over futures).
 * - call → a buy option_call on the covering contract: the cap-at-budget overlay (optionOverlayFor: the
 *   budget's strike, the Black-76 premium and delta) in whole lots of the card's tonnes.
 * Refused, in this order, before any settle is read: nothing to submit (422); a delivery month
 * before the submit day's month (409 stale_recommendation: recordDecision cannot pre-register a benchmark
 * for a month already past, and the next run recommends the current months); an SRA-regulated line (5b B1:
 * ICE No. 11 never prices a regulated purchase); no unit buying the line, no reference route or no listed
 * future; then no USD/PHP rate (every draft is in USD and governance sizes its peso notional at that tick:
 * its own sentence). A missing price is 422 no_reference_price naming the gap; the settle is the covering
 * contract's own, never a later month's, because governance sizes a basis contract off its own futures
 * month.
 */
export function seamDraft(rec: StoredRecommendation, asOf: string, ctx: { policy?: ProcPolicyVersion; fx?: GovernanceFx } = {}): SeamDraftResult {
  const nothing = nothingToSubmit(rec)
  if (nothing != null) return refusal(422, 'nothing_to_submit', nothing)
  const instrument = rec.instrument as SeamInstrument
  const line = rec.commodity
  const spec = PROC_COMMODITIES[line]
  const month = rec.deliveryMonth
  if (month < monthOf(asOf)) {
    return refusal(409, 'stale_recommendation', `delivery month ${month} has passed (submit day ${asOf}): ${STRATEGY_RUN_FIX} for a current recommendation`, {
      recommendationId: rec.id,
      runId: rec.runId,
      runAsOf: rec.asOf,
      deliveryMonth: month,
      submitDay: asOf,
    })
  }
  if (spec.priceBasis === 'regulated') return refusal(422, 'no_reference_price', `${spec.label} is an SRA-regulated line bought at the SRA price: ICE No. 11 is a world reference only and never prices a draft`)
  const buyer = seamBuyer(line)
  if (buyer == null) return refusal(422, 'no_buyer', `no business unit buys ${spec.label}: a draft is booked to the first unit that buys the line`)
  const origin = BUDGET_ORIGINS[line]
  if (origin == null) return refusal(422, 'no_reference_price', `${spec.label} has no reference route (no free reference price): there is no price to draft a purchase at`)
  const root = rootOf(line)
  if (root == null) return refusal(422, 'no_reference_price', `${spec.label} has no listed future: no reference settle to price a draft (it is priced by supplier contract)`)
  const fx = ctx.fx ?? governanceFx(asOf)
  if (!hasRate(fx.usdPhp)) return refusal(422, 'no_reference_price', `no USD/PHP rate to size the peso notional: none stored on or before ${asOf} — ${FX_FIX}`)
  const policy = ctx.policy ?? repo.currentPolicy()
  const from = `recommendation #${rec.id} (strategy run #${rec.runId} as of ${rec.asOf})`
  if (instrument === 'call' || instrument === 'collar') {
    const ov = optionOverlayFor(line, month, asOf, { tonnes: rec.tonnes, usdPhp: fx.usdPhp, policy: policy.policy })
    if (!ov.priced) return refusal(422, 'no_reference_price', ov.reason)
    const lots = Math.max(1, Math.round(rec.tonnes / lotTonnes(ov.root)))
    if (instrument === 'collar') {
      if (ov.collar == null) return refusal(422, 'no_reference_price', `no zero-cost collar on ${ov.contract.symbol} as of ${asOf}: no put strike pays for the cap`)
      const priceSource = `zero-cost collar on ${ov.contract.symbol}: forward ${num(ov.forward.quote)} ${ov.unit} (${ov.forward.source}, ${ov.forward.date}), buy the ${num(ov.collar.callStrike.quote)} call (premium ${num(ov.collar.callPremium.quote)}), sell the ${num(ov.collar.putStrike.quote)} put (premium ${num(ov.collar.putPremium.quote)}) ${ov.unit}, net delta ${num(ov.collar.netDelta, 4)} (Black-76, modeled); ${lots} lots`
      const input = collarInputSchema.parse({
        entityId: buyer.id,
        commodity: line,
        root: ov.root,
        contractMonth: ov.contract.month,
        lots,
        price: ov.forward.quote,
        callStrike: ov.collar.callStrike.quote,
        callPremium: ov.collar.callPremium.quote,
        putStrike: ov.collar.putStrike.quote,
        putPremium: ov.collar.putPremium.quote,
        tradeDate: asOf,
        counterparty: null,
        linkedMonths: [{ month, share: 1 }],
        executedVia: 'SMC',
        quoteSource: 'model',
        notes: cut(`Drafted from ${from}: ${priceSource}`, 1000),
      })
      return { ok: true, draft: { subjectType: 'collar', input, action: 'collar', priceSource } }
    }
    const priceSource = `cap-at-budget call on ${ov.contract.symbol}: forward ${num(ov.forward.quote)} ${ov.unit} (${ov.forward.source}, ${ov.forward.date}), strike ${num(ov.strike.quote)} ${ov.unit} (the budget's futures leg), premium ${num(ov.premium.quote)} ${ov.unit}, Black-76 delta ${num(ov.delta, 4)} (modeled); ${lots} lots`
    const input = hedgeInputSchema.parse({
      entityId: buyer.id,
      commodity: line,
      instrument: 'option_call',
      root: ov.root,
      contractMonth: ov.contract.month,
      side: 'buy',
      lots,
      notionalUsd: null,
      price: ov.forward.quote,
      strike: ov.strike.quote,
      premium: ov.premium.quote,
      delta: ov.delta,
      deltaSource: 'black76',
      tradeDate: asOf,
      counterparty: null,
      linkedMonths: [{ month, share: 1 }],
      executedVia: 'SMC',
      docThresholdMet: null,
      quoteSource: 'model',
      notes: cut(`Drafted from ${from}: ${priceSource}`, 1000),
    })
    return { ok: true, draft: { subjectType: 'hedge', input, action: 'buy_call', priceSource } }
  }
  const basis = policy.policy.defaultBasis[line]?.[origin]
  if (basis == null) return refusal(422, 'no_reference_price', `no default FOB basis for ${line} from ${origin} in the policy (defaultBasis): the settle alone is not a price`)
  const covering = coveringMonth(root, month)
  const symbol = contractSymbol(root, covering)
  const settle = settleFor(root, covering, asOf)
  if (settle == null) return refusal(422, 'no_reference_price', `no ${symbol} settle on or before ${asOf} (the contract covering ${month}): ${SETTLES_FIX}, or store a dated proc_price_snapshots row`)
  const usdT = usdPerTonne(spec.asset, settle.price)
  if (usdT == null || !(usdT > 0)) return refusal(422, 'no_reference_price', `${symbol} settle ${settle.price} on ${settle.asOf} is not a price in USD/t`)
  const settleLine = `${symbol} settle ${num(settle.price)} ${UNIVERSE[spec.asset].unitLabel} on ${settle.asOf} (${settle.source}) = ${num(usdT, 2)} USD/t`
  const basisLine = `FOB basis ${num(basis.usdT)} USD/t (policy v${policy.version} defaultBasis ${line} ${origin}, modeled)`
  const base = {
    entityId: buyer.id,
    commodity: line,
    supplierId: null,
    origin,
    loadPort: null,
    dischargePort: null,
    quantityT: rec.tonnes,
    shipmentStart: `${month}-01`,
    shipmentEnd: monthEnd(month),
    deliveryMonth: month,
    currency: 'USD',
    fxRateLocked: null,
    quotaBucket: QUOTA_LINES.includes(line) && origin !== 'PH' ? 'in' : 'na',
    vessel: null,
  }
  if (instrument === 'physical_fixed') {
    const fixedPrice = round2(usdT + basis.usdT)
    const priceSource = `fixed ${num(fixedPrice, 2)} USD/t FOB = ${settleLine} + ${basisLine}`
    const input = contractInputSchema.parse({ ...base, incoterm: 'FOB', priceType: 'fixed', fixedPrice, notes: cut(`Drafted from ${from}: ${priceSource}`, 1000) })
    return { ok: true, draft: { subjectType: 'contract', input, action: 'buy_physical', priceSource } }
  }
  const r = resolveLandedInput({ commodity: line, origin, month, asOf, fxKind: 'spot', entityId: buyer.id })
  const freight = r.input?.freightUsdT ?? null
  if (freight == null) {
    const gap = r.gaps.find((g) => g.key === 'freight') ?? r.gaps[0]
    return refusal(422, 'no_reference_price', `the CFR premium of ${spec.label} from ${origin} cannot be priced: ${quoted(gap?.note ?? 'the landed resolver priced no freight')}`)
  }
  const cfr = round2(basis.usdT + freight)
  const freightLine = r.sources.find((s) => s.startsWith('freight ')) ?? `freight ${num(freight, 2)} USD/t`
  const priceSource = `CFR basis ${num(cfr, 2)} USD/t over ${symbol} = ${basisLine} + ${freightLine}; ${settleLine}`
  const input = contractInputSchema.parse({ ...base, incoterm: 'CFR', priceType: 'basis', basis: cfr, futuresRoot: root, futuresMonth: covering, notes: cut(`Drafted from ${from}: ${priceSource}`, 1000) })
  return { ok: true, draft: { subjectType: 'contract', input, action: 'buy_physical', priceSource } }
}

/** What POST /approvals/from-recommendation wrote. */
export interface SeamResult {
  approval: Approval
  decision: Decision
  /** The recommendation, now linked to the approval and the decision. */
  recommendation: StoredRecommendation
  subject: { type: 'contract' | 'hedge'; id: string }
  /** The FX tick governance sized the approval at (the router maps the row with it). */
  fx: GovernanceFx
}

/** Write the drafted subject and its 'create' audit row as POST /contracts and POST /hedges do (the persona, the subject's tag). */
function writeSeamDraft(draft: SeamDraft, persona: Persona, tag: repo.ProcTag, rec: StoredRecommendation): SeamResult['subject'] {
  const at = new Date().toISOString()
  const context = { recommendationId: rec.id, runId: rec.runId }
  if (draft.subjectType === 'contract') {
    const id = repo.nextBookId('CT', new Set(repo.listContracts().map((c) => c.id)))
    const created = repo.upsertContract({ id, ...draft.input, status: 'draft', approvalId: null, tag, createdAt: at, updatedAt: at })
    repo.auditProc({ entity: 'contract', entityId: id, action: 'create', actorPersona: persona, before: null, after: created, context, tag })
    return { type: 'contract', id }
  }
  const taken = new Set(repo.listHedges().map((h) => h.id))
  // Every option leg is booked as POST /hedges books it (optionBook.ts): its expiry, quote source and Black-76 delta.
  if (draft.subjectType === 'collar') {
    const legs = collarLegs(draft.input)
    if (!legs.ok) throw new RecommendationSeamError(422, 'no_reference_price', legs.reason)
    const structureId = repo.nextBookId('ST', new Set(repo.listHedges().flatMap((h) => (h.structureId ? [h.structureId] : []))))
    const ids = legs.legs.map((leg) => {
      const id = repo.nextBookId('HG', taken)
      taken.add(id)
      const created = repo.upsertHedge({ ...leg, id, structureId, status: 'draft', closePrice: null, closeDate: null, approvalId: null, hedgeAccounted: false, tag })
      repo.auditProc({ entity: 'hedge', entityId: id, action: 'create', actorPersona: persona, before: null, after: created, context: { ...context, structureId }, tag })
      return id
    })
    return { type: 'hedge', id: ids[0] }
  }
  const booking = optionFieldsAtBooking(draft.input)
  if (!booking.ok) throw new RecommendationSeamError(422, 'no_reference_price', booking.reason)
  const id = repo.nextBookId('HG', taken)
  const created = repo.upsertHedge({ id, ...draft.input, ...booking.fields, status: 'draft', closePrice: null, closeDate: null, approvalId: null, hedgeAccounted: false, tag })
  repo.auditProc({ entity: 'hedge', entityId: id, action: 'create', actorPersona: persona, before: null, after: created, context, tag })
  return { type: 'hedge', id }
}

/**
 * POST /approvals/from-recommendation (decision 12; section header): in ONE transaction, refuse an
 * unknown recommendation (404), one already submitted (409 already_linked), one whose run is not the
 * line's latest succeeded recommend run (409 stale_recommendation, naming that run), one with nothing
 * to submit (422 nothing_to_submit) and one whose delivery month has passed (409 stale_recommendation);
 * draft its subject (422 no_reference_price without a price or a USD/PHP rate: seamDraft); submit
 * it as `persona` (governance: the desk only); record the decision with the approval, the forecast run
 * the card's gate was read from and the book's tag; link the recommendation LAST. `asOf` is the submit
 * day (today by default): the subject, the approval and the decision are dated it.
 */
export function approvalFromRecommendation(body: { recommendationId: number; note?: string | null }, persona: Persona, opts: { asOf?: string } = {}): SeamResult {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const fx = governanceFx(asOf)
  return repo.withTransaction(() => {
    const rec = getRecommendation(body.recommendationId)
    if (rec == null) throw new RecommendationSeamError(404, 'not_found', `recommendation ${body.recommendationId} not found`)
    if (rec.approvalId != null || rec.decisionId != null) {
      const a = rec.approvalId == null ? null : repo.getApproval(rec.approvalId)
      throw new RecommendationSeamError(409, 'already_linked', `recommendation ${rec.id} was already submitted: approval #${rec.approvalId}${a ? ` (${a.state})` : ''}, decision ${rec.decisionId} — a recommendation is submitted once`, {
        recommendationId: rec.id,
        approvalId: rec.approvalId,
        decisionId: rec.decisionId,
        state: a?.state ?? null,
      })
    }
    const latest = latestStrategyRun('recommend', rec.commodity)
    if (latest == null || latest.id !== rec.runId) {
      const which = latest == null ? `no succeeded strategy run of ${label(rec.commodity)} is stored` : `the latest strategy run of ${label(rec.commodity)} is #${latest.id} (as of ${latest.asOf})`
      throw new RecommendationSeamError(409, 'stale_recommendation', `recommendation ${rec.id} is from strategy run #${rec.runId} (as of ${rec.asOf}); ${which}: submit one of its recommendations`, {
        recommendationId: rec.id,
        runId: rec.runId,
        latestRunId: latest?.id ?? null,
        latestAsOf: latest?.asOf ?? null,
      })
    }
    // The run was computed over a book of one tag; every row the seam writes takes the book's tag NOW. A book
    // that changed tag since (the demo book cleared and a live one entered, or the reverse) makes the run stale:
    // its recommendations sized another book, and a mixed-tag chain would survive or break a demo clear.
    const tag = bookTag()
    if (rec.tag !== tag) {
      throw new RecommendationSeamError(409, 'stale_recommendation', `the book changed since strategy run #${rec.runId} (its recommendations are ${rec.tag}, the book is now ${tag}): ${STRATEGY_RUN_FIX} for a current recommendation`, {
        recommendationId: rec.id,
        runId: rec.runId,
        runTag: rec.tag,
        bookTag: tag,
      })
    }
    const d = seamDraft(rec, asOf, { policy: repo.currentPolicy(), fx })
    if (!d.ok) throw d.error
    const subject = writeSeamDraft(d.draft, persona, tag, rec)
    const summary = (latest.summary ?? null) as Partial<StrategyRunSummary> | null
    const forecastRunId = summary?.forecast?.backtestRunId ?? null
    const card = { action: rec.action, instrument: rec.instrument, tonnes: rec.tonnes, tonnesRange: rec.tonnesRange, confidence: rec.confidence, validation: rec.validation, requiredTier: rec.requiredTier, score: rec.score, horizon: rec.horizon, lead: rec.lead }
    // The approval's evidence stays readable as the Book prints it (one line per key): the full snapshot — chips, clips,
    // coverage — is the decision's signals and the recommendation row the approval links back to.
    const evidence = {
      recommendationId: rec.id,
      runId: rec.runId,
      runAsOf: rec.asOf,
      deliveryMonth: rec.deliveryMonth,
      action: rec.action,
      instrument: rec.instrument,
      tonnes: rec.tonnes,
      confidence: rec.confidence,
      validation: rec.validation,
      forecastRunId,
      priceSource: d.draft.priceSource,
      recommendation: rec.text,
    }
    const approval = submit({ subjectType: subject.type, subjectId: subject.id, evidence, ...(body.note ? { note: body.note } : {}) }, persona, fx, { asOf })
    const decisionBody = decisionInputSchema.parse({
      commodity: rec.commodity,
      entityId: d.draft.input.entityId,
      kind: 'recommendation',
      targetMonth: rec.deliveryMonth,
      action: d.draft.action,
      tonnes: rec.tonnes,
      rationale: cut(rec.text, 2000),
      signals: { recommendationId: rec.id, runId: rec.runId, runAsOf: rec.asOf, recommendation: card, chips: rec.evidence, clips: rec.clips, coverage: rec.coverage, forecast: summary?.forecast ?? null, subject, priceSource: d.draft.priceSource },
    })
    const decision = recordDecision(decisionBody, persona, { asOf, approvalId: approval.id, forecastRunId, tag })
    const recommendation = linkRecommendation(rec.id, { approvalId: approval.id, decisionId: decision.id })
    return { approval, decision, recommendation, subject, fx }
  })
}

// --- The Strategy view -------------------------------------------------------

export type SizingEntry = StrategyRunSummary['sizing'][number]

/** A stored run's summary as the views read it (a field a run did not store reads undefined). */
export const summaryOf = (run: StrategyRun | null | undefined): Partial<StrategyRunSummary> | null => (run?.summary ?? null) as Partial<StrategyRunSummary> | null

/** A figure the run could not price: null, never 0. */
const unpricedOr = (x: number | null | undefined): number | null => x ?? null

/** The card's window (section header): the tranches' span, else the review window to the end of the as-of month. */
function cardWindow(rec: StoredRecommendation): { from: string; to: string } {
  const t = rec.tranches
  if (rec.tonnes > 0 && t.count > 0) return { from: plusDays(t.completeBy, -t.count * t.cadenceDays), to: t.completeBy }
  return { from: rec.asOf, to: monthEnd(monthOf(rec.asOf)) }
}

export interface CardContext {
  persona: Persona
  fx: GovernanceFx
  /** The submit day the dry-run draft is priced at. */
  today: string
  policy: ProcPolicyVersion
}

/** The persona's actions on a card (decision 12; section header); `a` is the card's stored approval (null when unlinked or not stored). */
function cardActions(rec: StoredRecommendation, a: Approval | null, ctx: CardContext): Pick<RecommendationView, 'approvalId' | 'state' | 'allowedActions' | 'blockedReason'> {
  if (rec.approvalId != null) {
    if (a == null) return { approvalId: rec.approvalId, state: null, allowedActions: [], blockedReason: `approval #${rec.approvalId} is not stored` }
    const row = approvalRow(a, ctx.persona, ctx.fx)
    return { approvalId: a.id, state: a.state, allowedActions: row.allowedActions, blockedReason: row.blockedReason }
  }
  const unlinked = { approvalId: null, state: null as ProcState | null }
  const nothing = nothingToSubmit(rec)
  if (nothing != null) return { ...unlinked, allowedActions: [], blockedReason: nothing }
  if (!checkTransition('draft', 'submit', ctx.persona, { ladder: ladderOfInstrument(rec.instrument), isMaker: true, withinLimit: true }).ok) return { ...unlinked, allowedActions: [], blockedReason: 'Only the desk can submit' }
  const d = seamDraft(rec, ctx.today, { policy: ctx.policy, fx: ctx.fx })
  if (!d.ok) return { ...unlinked, allowedActions: [], blockedReason: d.error.message }
  return { ...unlinked, allowedActions: ['submit'], blockedReason: null }
}

/** A stored recommendation as the card the page renders (section header). */
export function recommendationView(rec: StoredRecommendation, asset: AssetId, sizing: SizingEntry | undefined, ctx: CardContext): RecommendationView {
  const t = rec.tonnes
  const perT = rec.expectedSavingVsRatablePhpPerT
  const has = t > 0
  // Once submitted, the approval's routing binds (section header): governance sized the drafted subject, and an escalation raises its tier.
  const approval = rec.approvalId == null ? null : repo.getApproval(rec.approvalId)
  return {
    id: rec.id,
    runId: rec.runId,
    asset,
    line: rec.commodity,
    action: rec.action,
    deliveryMonth: rec.deliveryMonth,
    sizeT: t,
    sizeRangeT: rec.tonnesRange,
    instrument: rec.instrument,
    window: cardWindow(rec),
    tranches: rec.tranches,
    confidence: rec.confidence,
    validation: rec.validation,
    evidence: rec.evidence,
    counterArgument: rec.counterArgument,
    agreementScore: rec.agreementScore,
    clips: rec.clips,
    coverage: rec.coverage,
    expectedSavingVsRatablePhp: has && perT != null ? { value: perT.mean * t, ciLow: perT.ciLo * t, ciHigh: perT.ciHi * t } : { value: null, ciLow: null, ciHigh: null },
    worstCasePhp: has && rec.worstCasePhpPerT != null ? rec.worstCasePhpPerT * t : null,
    // The notional of no tonnes is 0; a card with tonnes the run could not price has none (null, never 0).
    notionalUsd: has ? unpricedOr(sizing?.notionalUsd) : 0,
    notionalPhp: has ? unpricedOr(sizing?.notionalPhp) : 0,
    fxRate: unpricedOr(sizing?.usdPhp),
    ladder: approval?.ladder ?? sizing?.ladder ?? ladderOfInstrument(rec.instrument),
    requiredTier: approval?.requiredTier ?? rec.requiredTier,
    ...cardActions(rec, approval, ctx),
    policyVersion: rec.policyVersion,
    text: rec.text,
    hedge: rec.hedge ?? null,
    modeled: true,
  }
}

/** A line's open approvals (submitted, escalated, approved) with their subject's delivery months, for the Monthly plan (a card of the latest run may link none of them). */
function planPending(line: ProcCommodityId): PlanPendingInput[] {
  return repo.listApprovals({ commodity: line, state: ['submitted', 'escalated', 'approved'] }).flatMap((a): PlanPendingInput[] => {
    if (a.subjectType === 'contract') {
      const c = repo.getContract(a.subjectId)
      return c ? [{ approval: a, title: titleFor(a), layer: 'physical', months: [{ month: c.deliveryMonth, tonnes: c.quantityT }] }] : []
    }
    if (a.subjectType === 'hedge') {
      const h = repo.getHedge(a.subjectId)
      if (h == null || isFxHedge(h)) return []
      const perLot = lotTonnes(h.root)
      return [{ approval: a, title: titleFor(a), layer: h.instrument === 'futures' ? 'futures' : 'options', months: h.linkedMonths.map((m) => ({ month: m.month, tonnes: m.share * h.lots * perLot })) }]
    }
    return []
  })
}

/** Consecutive months as spans ('2026-11 → 2027-01, 2027-03'). */
function monthSpans(months: readonly string[]): string {
  const spans: string[][] = []
  for (const m of [...months].sort()) {
    const last = spans[spans.length - 1]
    if (last && monthsAhead(last[last.length - 1], m) === 1) last.push(m)
    else spans.push([m])
  }
  return spans.map((s) => (s.length === 1 ? s[0] : `${s[0]} → ${s[s.length - 1]}`)).join(', ')
}

/** The lock of fx=locked (decision 13): the tonnage-weighted fxRateLocked of the USD contracts the ladder counts in the month; null when none locks. */
function lockedRate(line: ProcCommodityId, cell: CoverageCell | null): { usdPhp: number; tonnes: number; ids: string[] } | null {
  if (cell == null || cell.contractIds.length === 0) return null
  const counted = new Set(cell.contractIds)
  const locked = repo.listContracts({ commodity: line }).filter((c) => counted.has(c.id) && c.currency === 'USD' && c.fxRateLocked != null && c.fxRateLocked > 0 && c.quantityT > 0)
  const tonnes = locked.reduce((s, c) => s + c.quantityT, 0)
  if (!(tonnes > 0)) return null
  return { usdPhp: locked.reduce((s, c) => s + c.quantityT * (c.fxRateLocked ?? 0), 0) / tonnes, tonnes, ids: locked.map((c) => c.id) }
}

/** An input's FX at the lock: the USD leg moved to the locked rate; an AUD leg crossed on it (its AUD/USD cross kept). */
function atLock(fx: FxQuote, lock: { usdPhp: number; tonnes: number; ids: string[] }, month: string): FxQuote {
  const toPhp = fx.currency === 'USD' ? lock.usdPhp : fx.currency === 'PHP' ? 1 : (fx.toPhp * lock.usdPhp) / fx.usdPhp
  return {
    currency: fx.currency,
    toPhp,
    usdPhp: lock.usdPhp,
    kind: 'locked',
    asOf: null,
    source: `USD/PHP ${num(lock.usdPhp)} locked: the tonnage-weighted fxRateLocked of ${lock.ids.join(', ')} (${grp(lock.tonnes)} t counted in ${month})${fx.currency === 'AUD' ? `; AUD crossed on it (${fx.source})` : ''}`,
  }
}

interface LandedRun {
  origin: Origin
  r: ResolvedLanded | null
  input: LandedCostInput | null
  res: LandedCostResult | null
  /** A stored row the pure formula refused. */
  error: string | null
}

/** One origin's landed cost at an FX mode (decision 13): the resolver at the mode's kind, the lock applied for 'locked' (the forward standing in, said, without one). */
function landedRun(line: ProcCommodityId, origin: Origin, month: string, asOf: string, entityId: BusinessUnit['id'] | undefined, mode: FxMode, lock: ReturnType<typeof lockedRate>): LandedRun {
  const kind: FxKind = mode === 'locked' ? 'forward' : mode
  try {
    const r = resolveLandedInput({ commodity: line, origin, month, asOf, fxKind: kind, entityId })
    let input = r.input
    if (input != null && mode === 'locked' && input.fx.kind !== 'locked') {
      input = lock != null ? { ...input, fx: atLock(input.fx, lock, month) } : { ...input, fx: { ...input.fx, source: `${input.fx.source} · no USD contract counted in ${month} locks its FX: the forward rate stands in for the locked rate` } }
    }
    return { origin, r, input, res: input ? landedCost(input) : null, error: null }
  } catch (err) {
    return { origin, r: null, input: null, res: null, error: err instanceof Error ? err.message : String(err) }
  }
}

const priced = (run: LandedRun): run is LandedRun & { r: ResolvedLanded; input: LandedCostInput; res: LandedCostResult } => run.res != null && run.input != null && run.r != null && complete(run.res)

/** Why an origin is not landed: the formula's refusal, else the resolver's gaps with the first note. */
function landedGap(run: LandedRun): string {
  if (run.error != null) return `not priced: ${run.error}`
  const gaps = [...new Set([...(run.r?.missing ?? []), ...(run.res?.missing ?? [])])]
  return `missing ${gaps.join(', ') || 'a price'}${run.r?.notes.length ? ` — ${run.r.notes[0]}` : ''}`
}

/** Where a waterfall step's number comes from, off the resolver's source lines. */
function legSource(key: WaterfallStep['key'], r: ResolvedLanded, input: LandedCostInput): SourceRef | null {
  const line = (prefix: string): SourceRef | null => {
    const s = r.sources.find((x) => x.startsWith(prefix))
    return s ? { name: s, url: null, date: null } : null
  }
  switch (key) {
    case 'contract_price':
    case 'millsite':
      return r.priceSource ? { name: r.priceSource, url: null, date: r.priceAsOf } : null
    case 'freight':
      return line('freight ')
    case 'premium':
      return line('premium ')
    case 'duty':
      return input.tariff ? { name: input.tariff.source, url: null, date: null } : null
    case 'fx':
    case 'fx_cross':
      return { name: input.fx.source, url: null, date: input.fx.asOf }
    case 'vat':
      return null
    default:
      return line('params ')
  }
}

const FX_WORD: Record<FxQuote['kind'], string> = { spot: 'spot', forward: 'forward', budget: 'budget', locked: 'locked' }

/**
 * The Landed cost tab (decision 13; section header): the line in focus at an origin, delivery month M1,
 * the selected FX mode, the waterfall at the budget rate plus "FX vs budget", the origins compared at the
 * selected rate. Null (the reason in `notes`) for a line without a reference price or an incomplete chain.
 */
function landedView(line: ProcCommodityId, asked: Origin | null, mode: FxMode, asOf: string, cells: readonly CoverageCell[], notes: string[]): LandedCostView | null {
  const spec = PROC_COMMODITIES[line]
  if (spec.priceBasis === 'none') {
    notes.push(`No landed cost for ${spec.label}: no reference price (bought-in)`)
    return null
  }
  const origins = DEFAULT_ORIGINS[line].filter(isOrigin)
  const budgetOrigin = BUDGET_ORIGINS[line]
  const origin = asked ?? (isOrigin(budgetOrigin) ? budgetOrigin : (origins[0] ?? null))
  if (origin == null) {
    notes.push(`No landed cost for ${spec.label}: no origin is quoted for the line`)
    return null
  }
  const month = addMonths(monthOf(asOf), 1)
  const buyer = seamBuyer(line)
  const lock = mode === 'locked' ? lockedRate(line, cells.find((c) => c.month === month) ?? null) : null
  const runs = new Map<Origin, LandedRun>()
  const at = (o: Origin): LandedRun => {
    const hit = runs.get(o)
    if (hit) return hit
    const run = landedRun(line, o, month, asOf, buyer?.id, mode, lock)
    runs.set(o, run)
    return run
  }
  const sel = at(origin)
  if (!priced(sel)) {
    notes.push(`No landed cost for ${spec.label} from ${origin} for delivery ${month}: ${quoted(landedGap(sel))}`)
    return null
  }
  const bud = mode === 'budget' ? sel : landedRun(line, origin, month, asOf, buyer?.id, 'budget', null)
  const budP = priced(bud) && bud.res.route === sel.res.route ? bud : null
  const base = budP ?? sel
  const selFx = sel.input.fx
  const budFx = budP?.input.fx ?? null
  const delta = budP ? sel.res.ddpMillPhpT - budP.res.ddpMillPhpT : 0
  const fxNote =
    budFx == null
      ? `no budget-rate landed cost to compare with (${quoted(landedGap(bud))}): the FX vs budget leg is 0`
      : mode === 'budget'
        ? `at the budget rate ${num(budFx.usdPhp)} PHP/USD: no FX difference (${quoted(budFx.source)})`
        : `${FX_WORD[selFx.kind]} ${num(selFx.usdPhp)} vs budget ${num(budFx.usdPhp)} PHP/USD: the landed cost at the ${FX_WORD[selFx.kind]} rate less the same legs at the budget rate (${quoted(budFx.source)})`
  const legs: WaterfallLeg[] = base.res.steps.map((s) =>
    s.key === 'fx'
      ? { key: 'fx', label: 'FX vs budget', phpT: delta, usdT: delta / selFx.usdPhp, modeled: false, derivationId: budFx?.kind === 'budget' ? FX_BUDGET_ID : null, source: { name: selFx.source, url: null, date: selFx.asOf }, note: fxNote }
      : { key: s.key, label: s.label, phpT: s.phpT, usdT: s.usdT, modeled: s.modeled, derivationId: null, source: legSource(s.key, base.r, base.input), note: s.note },
  )
  const tariffs = repo.listTariffs(line)
  const routes = repo.listFreightRoutes()
  const quotaBucket: QuotaBucket = QUOTA_LINES.includes(line) ? 'in' : 'na'
  const compared = origins.map(at)
  const totals = compared.filter(priced).map((x) => x.res.ddpMillPhpT)
  const best = totals.length ? Math.min(...totals) : null
  const byOrigin: OriginComparisonRow[] = compared.map((run) => {
    const ok = priced(run)
    const route = run.input?.route ?? (run.origin === 'PH' ? 'domestic' : 'import')
    const tariffRow = route === 'import' ? tariffFor(tariffs, { commodity: line, origin: run.origin, quotaBucket, date: month }) : null
    const routeId = /^freight (\S+) /.exec(run.r?.sources.find((s) => s.startsWith('freight ')) ?? '')?.[1]
    const freightRoute = routeId ? routes.find((x) => x.id === routeId) : undefined
    return {
      origin: run.origin,
      route,
      fobUsdT: run.res?.fobUsdT ?? null,
      freightUsdT: run.input?.freightUsdT ?? null,
      dutyPct: run.input?.tariff?.ratePct ?? null,
      dutyRegime: run.input?.tariff?.regime ?? null,
      dutyConfidence: tariffRow?.confidence ?? null,
      landedPhpT: ok ? run.res.ddpMillPhpT : null,
      effectiveCostPhpT: ok ? run.res.effectiveCostPhpT : null,
      deltaVsBestPhpT: ok && best != null ? run.res.ddpMillPhpT - best : null,
      modeledLegs: run.res ? run.res.steps.filter((s) => s.modeled).map((s) => s.key) : [],
      missing: [...new Set([...(run.r?.missing ?? []), ...(run.res?.missing ?? [])])],
      unverified: tariffRow?.confidence === 'low' || freightRoute?.confidence === 'low',
      note: ok ? null : quoted(landedGap(run)),
    }
  })
  const budget = budgetRate(asOf)
  notes.push(`Landed cost: ${spec.label} from ${origin}${asked ? '' : ' (the budget origin)'} for delivery ${month} (the Overview's month), at the ${FX_WORD[selFx.kind]} rate${selFx.kind !== mode ? ` (${mode} asked)` : ''}`)
  for (const n of sel.r.notes) notes.push(`${spec.label} ${origin}: ${quoted(n)}`)
  return {
    line,
    entityId: buyer?.id ?? repo.listEntities()[0].id,
    origin,
    origins,
    route: sel.res.route,
    fxMode: selFx.kind,
    fx: selFx,
    budgetFxRate: budget?.kind === 'budget' ? budget.usdPhp : null,
    tariff: sel.input.tariff,
    legs,
    totalPhpT: sel.res.ddpMillPhpT,
    effectiveCostPhpT: sel.res.effectiveCostPhpT,
    vatCreditable: sel.input.vat.creditable,
    budgetPhpT: repo.budgetFor(line, month, asOf)?.budgetPhpT ?? null,
    byOrigin,
  }
}

/**
 * The Monthly plan of some lines (options program Stage 5; shared/procurement/hedgePlan.ts), each on its own ladder as of
 * its latest run (the plan's as-of without one), its cards, its open approvals and its book. `known` reuses a ladder the
 * caller already read. Shared by the Strategy page (the asset's lines) and the committee report (every line).
 */
export function hedgePlanFor(
  reads: readonly { line: ProcCommodityId; latest: ReturnType<typeof latestRecommendations> }[],
  asOf: string,
  policy: ProcPolicyVersion,
  known: { line: ProcCommodityId; asOf: string; cells: readonly CoverageCell[] } | null = null,
): HedgePlanView {
  const now = today()
  const markets: OptionMarketCache = new Map()
  return hedgePlan(
    reads.map(({ line: l, latest }) => {
      const lineAsOf = latest?.run.asOf ?? asOf
      const cells = known && known.line === l && known.asOf === lineAsOf ? known.cells : (coverageFor({ commodity: l, asOf: lineAsOf }).ladders.find((x) => x.commodity === l)?.cells ?? [])
      const recs = latest?.recommendations ?? []
      const approvals = new Map(recs.flatMap((r) => (r.approvalId == null ? [] : [[r.approvalId, repo.getApproval(r.approvalId)] as const])).filter((x): x is readonly [number, Approval] => x[1] != null))
      return {
        line: l,
        cells,
        hedges: repo.listHedges({ commodity: l }),
        run: latest ? { id: latest.run.id, asOf: latest.run.asOf } : null,
        recs,
        windowOf: cardWindow,
        submittable: (r: StoredRecommendation) => nothingToSubmit(r) == null,
        approvals,
        ladderOf: (r: StoredRecommendation) => ladderOfInstrument(r.instrument),
        pending: planPending(l),
        cfar: summaryOf(latest?.run)?.cfar ?? null,
        optionMarks: optionMarksOf(l, now, policy.policy, markets),
      }
    }),
    asOf,
    policy.policy,
    // Expiry decisions are judged today, whatever the run's as-of (a stale run never hides an expiry).
    { today: now, warnDays: optionsPolicy(policy.policy).expiryWarnDays, usdPhp: governanceFx(now).usdPhp ?? null },
  )
}

/**
 * The expiry decisions due now, every line's (the Overview's "Waiting on you"): each open option inside its decision window
 * (the policy's expiryWarnDays business days before its last trading day) or past it and still open, with its decision and
 * who takes it, exactly as the Monthly plan's Expiry watch says it. Only the lines holding such an option are planned, so
 * a book without one costs a hedge scan. Nearest expiry first.
 */
export function expiryDecisions(): PlanExpiry[] {
  const day = today()
  const policy = repo.currentPolicy()
  const warn = optionsPolicy(policy.policy).expiryWarnDays
  const lines = new Set<ProcCommodityId>()
  for (const h of repo.listHedges({ status: ['open'] })) {
    if (h.side !== 'buy' || (h.instrument !== 'option_call' && h.instrument !== 'option_put')) continue
    const expiry = expiryOf(h)
    if (expiry != null && businessDaysBetween(day, expiry) <= warn) lines.add(h.commodity)
  }
  if (lines.size === 0) return []
  const plan = hedgePlanFor([...lines].map((l) => ({ line: l, latest: latestRecommendations(l) })), day, policy)
  return plan.expiries.filter((e) => e.watch.window !== 'far')
}

/**
 * Each approved or open option leg of a line, marked today for its expiry decision: its contract's settle, its Black-76
 * value on the marks' chain (σ, r, T to its expiry; the intrinsic value once T is 0) and who approved it.
 */
function optionMarksOf(line: ProcCommodityId, day: string, policy: ProcPolicy, markets: OptionMarketCache): Map<string, OptionMark> {
  const out = new Map<string, OptionMark>()
  for (const h of repo.listHedges({ commodity: line, status: ['approved', 'open'] })) {
    if ((h.instrument !== 'option_call' && h.instrument !== 'option_put') || h.strike == null) continue
    // Past its expiry the option is judged at the expiry-day settle, never a later price of the future that trades on.
    const expiry = expiryOf(h)
    const s = settleFor(h.root, h.contractMonth, expiry != null && expiry < day ? expiry : day)
    const settle = s ? { quote: s.price, date: s.asOf } : null
    const kind = h.instrument === 'option_call' ? 'call' : 'put'
    let valueQuote: number | null = null
    if (settle) {
      // Priced at the settle's own date (time to expiry from there), so the value is the data's, not the clock's.
      const m = cachedOptionMarket(markets, { root: h.root, contractMonth: h.contractMonth, commodity: h.commodity, asOf: settle.date.slice(0, 10), policy, impliedVol: h.impliedVol })
      valueQuote = m.ok && m.market.T > 0 ? priceOption(kind, settle.quote, h.strike, m.market).premium : Math.max(kind === 'call' ? settle.quote - h.strike : h.strike - settle.quote, 0)
    }
    out.set(h.id, { settle, valueQuote, decidedBy: h.approvalId != null ? (repo.getApproval(h.approvalId)?.decidedBy ?? null) : null })
  }
  return out
}

/**
 * GET /views/strategy?asset&origin&fx (Stage 9, S9-4; section header): the asset's lines, the latest
 * recommend run of each with its cards (the persona's actions on each), and for the line in focus the
 * calendar, carry, coverage gap, seasonal block, landed cost at `origin` and `fx`, decision backtest and
 * CFaR; the substitution monitor for the feed-energy pool's assets. `opts.asOf` is the as-of only when no
 * strategy run is stored for the asset (the view is otherwise as of the line's latest run).
 */
export function strategyView(asset: AssetId, origin: Origin | null, fx: FxMode, opts: ViewOptions): StrategyView {
  repo.ensureProcurement()
  const lines = commoditiesForAsset(asset)
  if (lines.length === 0) throw new Error(`strategyView: ${asset} has no procurement line`)
  const line = lines[0]
  const reads = lines.map((l) => ({ line: l, latest: latestRecommendations(l) }))
  const main = reads[0].latest
  const anyRun = main ?? reads.find((x) => x.latest != null)?.latest ?? null
  const asOf = anyRun?.run.asOf ?? dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const policy = repo.currentPolicy()
  const notes: string[] = []
  const ctx: CardContext = { persona: opts.persona, fx: governanceFx(today()), today: today(), policy }

  // The cards of every line, each from its own run (B7: the sizing stored with the run).
  const recommendations: RecommendationView[] = []
  for (const { line: l, latest } of reads) {
    if (latest == null) {
      if (lines.length > 1) notes.push(`No strategy run yet for ${label(l)}: ${STRATEGY_RUN_FIX}`)
      continue
    }
    const s = summaryOf(latest.run)
    const sizing = new Map((s?.sizing ?? []).map((x) => [x.month, x]))
    for (const rec of latest.recommendations) recommendations.push(recommendationView(rec, asset, sizing.get(rec.deliveryMonth), ctx))
    if (s?.skipped?.length) notes.push(`${label(l)}: ${s.skipped.length} month${s.skipped.length === 1 ? '' : 's'} not recommended (${quoted(s.skipped[0].reason)})`)
    if (s?.sizing == null) notes.push(`${label(l)}: strategy run #${latest.run.id} stored no sizing: its cards carry no notional`)
  }

  // The ladder as booked over the run's months (decision 9) and the pool the substitution reads.
  const coverage = coverageFor({ commodity: line, asOf })
  const ladder = coverage.ladders.find((x) => x.commodity === line)
  const cells = (ladder?.cells ?? []).slice(0, STRATEGY_MONTHS)
  const coverageGap: CoverageGapRow[] = cells.map(coverageGapRow)

  // Decision 14: every month of the grid without a budget known at the as-of, per line.
  for (const l of lines) {
    if (PROC_COMMODITIES[l].priceBasis === 'none') continue
    const missing = monthRange(asOfMonth, STRATEGY_MONTHS).filter((m) => repo.budgetFor(l, m, asOf) == null)
    if (missing.length) notes.push(`no budget for ${label(l)} ${monthSpans(missing)}`)
  }

  const mainSummary = summaryOf(main?.run)
  const calendar: WindowCalendarView = mainSummary?.calendar ?? { months: [], components: [], total: [] }
  const seasonal = readSeasonalSignal(line, asOf).block
  const pool = lines.some((l) => PROC_COMMODITIES[l].feedEnergyPool)
  let substitution: StrategyView['substitution'] = null
  if (pool) {
    // Milling wheat (wheat's line in focus) is outside the pool: its coverage read carries none, and the reader then ladders the pool itself.
    const sub = readSubstitution(asOf, { ...(coverage.pool ? { pool: coverage.pool } : {}), forwardMonths: 0 })
    substitution = sub.view
    for (const n of sub.notes) notes.push(`Substitution: ${quoted(n)}`)
  }
  const landed = landedView(line, origin, fx, asOf, cells, notes)

  // Decision 2 / B3: the line's latest strategy backtest with results; a newer attempt without any is named.
  const bt = latestStrategyBacktests(line)
  const backtest = backtestViewOf(bt)
  const attempt = bt?.latestAttempt ?? null
  if (attempt != null) notes.push(`${label(line)}: the latest strategy backtest attempt #${attempt.run.id} (as of ${attempt.run.asOf}) stored no result — ${quoted(attempt.reason)}${backtest && bt ? `; the backtest shown is run #${bt.run.id} (as of ${bt.run.asOf})` : ''}`)
  else if (bt != null && backtest == null) {
    const reason = typeof bt.run.summary?.reason === 'string' ? bt.run.summary.reason : 'no result stored'
    notes.push(`${label(line)}: strategy backtest #${bt.run.id} (as of ${bt.run.asOf}) stored no result — ${quoted(reason)}`)
  }

  const cfar = mainSummary?.cfar ?? null
  if (main != null && cfar == null) notes.push(`Cost at risk of ${label(line)}: ${quoted(mainSummary?.cfarNote ?? 'not stored with the run')}`)
  if (cfar != null && lines.length > 1) notes.push(`Cost at risk: ${label(line)} only (each line's run simulates its own line)`)

  // The Monthly plan (options program Stage 5): every line of the asset on its own ladder, as of the line's run.
  const plan = hedgePlanFor(reads, asOf, policy, { line, asOf, cells: ladder?.cells ?? [] })

  const runs = reads.flatMap((x) => (x.latest ? [`#${x.latest.run.id} (${x.line} ${x.latest.run.asOf})`] : []))
  const root = rootOf(line)
  const source = [
    runs.length ? `proc_strategy_runs ${runs.join(', ')}` : 'proc_strategy_runs (none)',
    'proc_recommendations',
    `coverage ladder v${coverage.policyVersion}`,
    ...(root ? [`quant_instruments ${root}.out`] : []),
    'landedCost@v1',
    'proc_strategy_backtests',
  ].join(' · ')
  return {
    ...stamp(opts.persona),
    asset,
    line,
    lines,
    asOf,
    runId: anyRun?.run.id ?? null,
    policyVersion: main?.run.policyVersion ?? anyRun?.run.policyVersion ?? policy.version,
    calendar,
    seasonal,
    carry: mainSummary?.carry ?? null,
    recommendations,
    coverageGap,
    substitution,
    landed,
    backtest,
    cfar,
    plan,
    provenance: provenance(source, asOf, { modeled: true, ...(notes.length ? { note: [...new Set(notes)].join(' · ') } : {}) }),
  }
}
