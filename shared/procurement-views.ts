// View models rendered by the Commodity Procurement pages (src/features/procurement/*), composed
// by the BFF server/procurement/views.ts from C's domain services and D's forecast / strategy
// engines. Every id and domain type is imported from shared/procurement.ts and
// shared/procurement/*; this file only adds the shapes the six pages render, re-exports the
// domain types they need and two label helpers. Two non-obvious decisions: (1) every page view is
// persona-scoped — the server resolves the X-Persona header into `persona` plus the per-row
// `allowedActions` / `blockedReason`, and stamps the whole response `authenticated: false`
// (demo personas are asserted, never authenticated); (2) a ladder month IS the hub's
// CoverageCell (row ids kept for the drill-down) and an audit row IS the hub's ProcAuditEntry:
// no parallel definitions of a number the policy engine already computes.
//
// Endpoints (all under /api/procurement, behind requireModule('procurement'); the X-Persona
// header travels on every call; 403 module_disabled beats 401 admin_required):
//   GET    /views/overview                               → ProcOverview
//   GET    /views/requirements?asset                     → RequirementsView
//   GET    /views/outlook?asset                          → OutlookView
//   GET    /views/strategy?asset&origin&fx               → StrategyView      (fx: spot | forward | budget | locked)
//   GET    /views/book                                   → BookView
//   GET    /views/report                                 → CommitteeReportView
//   GET    /derivations/:id                              → Derivation
//   POST   /overrides { kind, target, value, note }      → OverrideResult    (persona-stamped, audited, no PIN)
//   DELETE /overrides/:anchorId                          → OverrideResult
//   POST   /approvals/from-recommendation { recommendationId, note? } → ApprovalRow
//          (the desk accepts a Strategy recommendation: draft + submit in one step; the persona is
//          the X-Persona header, never a body field; body = hub approvalFromRecommendationSchema)
//   POST   /approvals/:id/:action { reason, actorNote? } → ApprovalRow | 403 / 409 ProcErrorBody
//   GET    /audit/verify                                 → AuditVerifyResponse
//   GET    /policy                                       → PolicyView
//   PUT    /policy { policy, note? }                     → PolicyView        (admin PIN, pre-registered in server/routes/index.ts)
//   GET    /meta                                         → ProcMeta
import type { z } from 'zod'
import type { Provenance } from './api.js'
import type { AssetId } from './universe.js'
import {
  FIGURE_STATE_LABEL,
  type AlertKind,
  type AlertSeverity,
  type ApprovalLadder,
  type Advice,
  type ApprovalSubject,
  type AuditVerifyResponse,
  type BusinessUnitId,
  type CfarResult,
  type ConfidenceTier,
  type ContractStatus,
  type CoverageCell,
  type CoverageLadder,
  type CoverageStatus,
  type Currency,
  type Derivation,
  type ExposureView,
  type FigureState,
  type FxQuote,
  type HedgeInstrument,
  type HedgeRoot,
  type HedgeStatus,
  type Incoterm,
  type Inventory,
  type Origin,
  type Persona,
  type PoolCoverage,
  type PriceBasis,
  type PriceType,
  type ProcAction,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcState,
  type QuotaBucket,
  type RequirementSource,
  type ScalePrior,
  type SourceConfidence,
  type SourceRef,
  type Supplier,
  type TariffApplied,
  type TariffRegime,
  type WaterfallKey,
  type approvalFromRecommendationSchema,
  type landedCostQuoteSchema,
  type overrideSchema,
  type policyPutSchema,
  type transitionSchema,
} from './procurement.js'
import type { ForecastTarget, FvaStep, HorizonBucket, LeaderboardRow, ValidationStatus } from './procurement/forecast.js'
import type { SeriesFrequency } from './procurement/series.js'
import type { ExpiryWatch } from './procurement/optionLifecycle.js'
import type { BuyWindow, CarryRead, EvidenceChip, PolicyClip, RecommendationAction, RecommendationHedge, SignalKey, StrategyBacktestResult, StrategyInstrument } from './procurement/strategy.js'

// The domain types the pages render next to the view shapes, re-exported so page code imports
// from one place (a rename in the hub is then one import line here).
export type { AssetId } from './universe.js'
export type { Provenance } from './api.js'
export type {
  AlertKind,
  AlertSeverity,
  ApprovalLadder,
  ApprovalSubject,
  BusinessUnitId,
  CfarResult,
  ConfidenceTier,
  CoverageBreach,
  CoverageCell,
  CoverageLadder,
  CoverageStatus,
  Derivation,
  DerivationInput,
  FigureState,
  FxQuote,
  HedgeRoot,
  HorizonBand,
  Inventory,
  Origin,
  Persona,
  PolicyBand,
  PoolCoverage,
  PriceBasis,
  ProcAction,
  ProcCommodityId,
  ProcErrorBody,
  ProcMeta,
  ProcPolicy,
  ProcState,
  ScalePrior,
  SourceRef,
  WaterfallKey,
} from './procurement.js'
export type { FvaStep, HorizonBucket, LeaderboardRow, ValidationStatus } from './procurement/forecast.js'
export type { BuyWindow, CarryRead, EvidenceChip, PolicyClip, RecommendationAction, RecommendationHedge, StrategyBacktestResult, StrategyInstrument } from './procurement/strategy.js'

/** Paths under /api/procurement the hooks and the demo fixture share (query strings excluded). */
export const PROC_VIEW_PATHS = {
  overview: '/views/overview',
  requirements: '/views/requirements',
  outlook: '/views/outlook',
  strategy: '/views/strategy',
  book: '/views/book',
  report: '/views/report',
  derivations: '/derivations',
  overrides: '/overrides',
  approvals: '/approvals',
  approvalsFromRecommendation: '/approvals/from-recommendation',
  auditVerify: '/audit/verify',
  policy: '/policy',
  meta: '/meta',
} as const

/** FX rate a priced surface is quoted at: the hub's FxQuote kinds (`?fx=` on the strategy view). */
export type FxMode = FxQuote['kind']
export const FX_MODES: readonly FxMode[] = ['spot', 'forward', 'budget', 'locked']

/** Request bodies are the hub's zod schemas, never a second definition. */
export type OverrideBody = z.input<typeof overrideSchema>
export type TransitionBody = z.input<typeof transitionSchema>
export type PolicyPutBody = z.input<typeof policyPutSchema>
export type LandedCostQuoteParams = z.input<typeof landedCostQuoteSchema>
/** What the Strategy page posts when the desk accepts a recommendation (POST /approvals/from-recommendation). */
export type ApprovalFromRecommendationBody = z.input<typeof approvalFromRecommendationSchema>

// ---------------------------------------------------------------------------
// Stamps shared by every view
// ---------------------------------------------------------------------------

/** Every view answers for the persona asserted in X-Persona and is never authenticated (demo). */
export interface PersonaStamp {
  persona: Persona
  authenticated: false
}

/** "Demo book" chip: a fictional book, never a statement about the client's positions. */
export interface DemoStamp {
  db: string
  seeded: boolean
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/** One FX tick with its source label, shown identically on every surface. */
export interface FxTile {
  bspRate: number | null
  bspDate: string | null
  bspSeries: 'weighted_avg' | 'rerb'
  /** 12-month forward-strip average (Modeled); its derivation explains the strip. */
  budgetRate: number | null
  budgetDerivationId: string | null
  forward12m: number | null
  source: string
}

export interface RegimeFlag {
  id: string
  label: string
  detail: string
  asOf: string | null
  url: string | null
}

export interface RegimeStrip {
  enso: { oni: number | null; roni: number | null; phase: string; asOf: string | null; source: string }
  flags: RegimeFlag[]
}

export interface ProcAlert {
  id: number
  kind: AlertKind
  severity: AlertSeverity
  commodity: ProcCommodityId | null
  month: string | null
  text: string
  /** Client route the alert opens. */
  route: string
  asOf: string
}

export interface LandedSnapshot {
  value: number | null
  origin: Origin | null
  asOf: string | null
  /** Waterfall keys whose inputs are modeled (rendered hatched). */
  modeledLegs: WaterfallKey[]
}

export interface ProcOverviewLine {
  line: ProcCommodityId
  label: string
  priceBasis: PriceBasis
  /** 12-month P50 tonnes; null for a line without a model (ethanol: explicit empty state). */
  p50T: number | null
  derivationId: string | null
  state: FigureState
  coverage: CoverageLadder['summary'] | null
  /**
   * Months the coverage ladder serves (the as-of month and the next 24): the span `coverage.breaches` counts over. Null
   * without a ladder; absent from an older server (Stage 12, additive).
   */
  ladderMonths?: number | null
  /** Breaching months among the ladder's first 12 (the span `policyStatus` reads). Null without a ladder; absent from an older server (Stage 12, additive). */
  next12mBreaches?: number | null
  /** Most severe cell status over the next 12 months (a breach beats a binding cap beats in band). */
  policyStatus: CoverageStatus
  budgetPhpT: number | null
  landed: LandedSnapshot | null
  emptyReason: string | null
}

export interface ProcOverviewRow {
  asset: AssetId
  lines: ProcOverviewLine[]
  /** Sum of the asset's lines; `derivationId` opens the window-sum derivation (`sum:line:…` when one line owns the figure, `sum:asset:…` over several); null without requirement rows. */
  requirement12m: { p10: number; p50: number; p90: number; derivationId: string | null; state: FigureState }
  policyStatus: CoverageStatus
  ppvYtdPhp: number | null
  cfar95Php: number | null
  nextAction: { text: string; recommendationId: number | null } | null
}

export interface ProcOverview extends PersonaStamp {
  asOf: string
  rows: ProcOverviewRow[]
  totals: { requirementT: number; spendPhp: number | null; ppvYtdPhp: number | null; cfar95Php: number | null; earningsAtRiskPhp: number | null }
  fx: FxTile
  regime: RegimeStrip
  alerts: ProcAlert[]
  demo: DemoStamp
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

export interface RequirementCell {
  line: ProcCommodityId
  bu: BusinessUnitId
  month: string
  p10: number
  p50: number
  p90: number
  source: RequirementSource
  state: FigureState
  derivationId: string | null
}

export interface SeasonalityPrior {
  id: string
  label: string
  quarters: [number, number, number, number] | null
  months: number[] | null
  halves: [number, number] | null
  source: SourceRef
  tier: ConfidenceTier
  enabled: boolean
  unverified: boolean
}

export interface DriverSeries {
  id: string
  label: string
  unit: string
  frequency: SeriesFrequency
  points: { date: string; value: number }[]
  source: SourceRef
  /** Job that refreshes the series (null for a static input). */
  job: string | null
}

/** The trimmed coefficient the drawer edits; the stored one is the hub's Coefficient. */
export interface CoefficientView {
  id: string
  label: string
  value: number
  unit: string
  range: [number, number] | null
  profile: number[] | null
  tier: ConfidenceTier
  source: SourceRef
  askSmc: boolean
  askSmcQuestion: string | null
  /** `client` once an override patched it. */
  state: FigureState
}

export interface DemandScorecardRow {
  line: ProcCommodityId
  horizonQ: 1 | 2 | 3 | 4
  wape: number | null
  bias: number | null
  maseVsSeasonalNaive: number | null
  coverage80: number | null
  nOrigins: number
}

export interface OverrideLogRow {
  id: number
  kind: OverrideBody['kind']
  anchorId: string
  label: string
  before: number
  after: number
  unit: string
  persona: Persona
  note: string | null
  at: string
  /** Forecast value added by the override, percentage points (null until scored). */
  fvaPp: number | null
}

export interface NationalShareRow {
  line: ProcCommodityId
  smcCentralT: number
  scalePrior: ScalePrior | null
  derivationId: string | null
  nationalT: number
  nationalLabel: string
  nationalSource: SourceRef
  sharePct: number
  /** A caveat on the comparison, e.g. an annualised window behind smcCentralT; absent or null when the figures are like for like. */
  note?: string | null
}

export interface RequirementsView extends PersonaStamp {
  asset: AssetId
  lines: ProcCommodityId[]
  asOf: string
  months: string[]
  cells: RequirementCell[]
  priors: SeasonalityPrior[]
  /** The driver series mapped to the lines that hold a stored point on or before the as-of, charted as stored (shared/procurement/drivers.ts). */
  drivers: DriverSeries[]
  /**
   * What the Drivers tab does not show, as sentences (shared/procurement/drivers.ts driverNotes, each kind opening with its exported head):
   * the mapped series not loaded yet with the fix; those a refresh that ran left empty, with that run and no fix; those stored only after
   * the as-of; and each line that has no free series with its reason. [] when nothing is missing.
   */
  driverNotes: string[]
  coefficients: CoefficientView[]
  scorecard: DemandScorecardRow[]
  scoredQuarters: number
  overrides: OverrideLogRow[]
  nationalShare: NationalShareRow[]
  /** Whether the asserted persona may override a modeled figure (cfo, head_procurement). */
  override: { allowed: boolean; blockedReason: string | null }
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// Outlook (price fans, skill, leaderboard; forecasts are keyed by line)
// ---------------------------------------------------------------------------

export interface Quantiles {
  p10: (number | null)[]
  p25: (number | null)[]
  p50: (number | null)[]
  p75: (number | null)[]
  p90: (number | null)[]
}

export interface FanView {
  dates: string[]
  history: (number | null)[]
  forecast: Quantiles
  futuresStrip: (number | null)[] | null
  budget: number | null
  unit: string
  realisedCoverage80: { hit: number; n: number } | null
}

export interface SkillCell {
  line: ProcCommodityId
  target: ForecastTarget
  h: number
  value: number | null
  ciLow: number | null
  ciHigh: number | null
  dmP: number | null
  n: number
}

export interface SkillGrid {
  benchmark: 'futures' | 'naive'
  metric: 'rrmse' | 'crps_skill'
  cells: SkillCell[]
}

export interface OutlookView extends PersonaStamp {
  asset: AssetId
  line: ProcCommodityId
  asOf: string
  /** Forecast origin month. */
  origin: string
  dataThrough: string | null
  ensembleVersion: string | null
  /**
   * The backtest whose scorecard the page can show; null with no run, a history the pipeline refuses (fewer
   * than 96 months, a gap), a run older than the series, or malt. The forecast API's backtestRunId names the
   * latest succeeded backtest whatever it holds, a no-origin run included.
   */
  runId: number | null
  /** Promotion gate at the horizon that matters; per bucket below. */
  validation: ValidationStatus
  validationByBucket: Partial<Record<HorizonBucket, ValidationStatus>>
  /** Null fans are an explicit empty state (malt: cost build-up and the crop-year rule, no fan). */
  fans: { usdT: FanView | null; landedPhpT: FanView | null }
  skill: SkillGrid[]
  leaderboard: LeaderboardRow[]
  fva: FvaStep[]
  hedgehog: { dates: string[]; realised: (number | null)[]; vintages: { origin: string; values: (number | null)[] }[] }
  reliability: { sentence: string | null; rmse: number | null; band90: number | null; h: number; yearsAbove: number | null; yearsBelow: number | null }
  regime: {
    enso: string
    stocksToUseTercile: 'low' | 'mid' | 'high' | null
    flags: string[]
    errorByRegime: { regime: string; mae: number | null; n: number }[]
  }
  scoredOrigins: number
  requiredOrigins: number
  /** Fewer scored origins than required: "Track record building: n of 24 origins scored". */
  trackRecordBuilding: boolean
  emptyReason: string | null
  /**
   * The newest stored settle on or before the as-of (prices.ts settleFor: contract_bars, then for KE the
   * Yahoo listed-month row, then a dated snapshot) of the contract covering the as-of month — the
   * procurement covering-contract rule the value signal reads (forecast/targets.ts tradingCoverMonth: the
   * first active month on or after it whose contract still trades in it) — in its native quote (`price`
   * in `unit`, the universe's unitLabel: '$/st', '¢/bu', '¢/lb') and in USD per metric tonne. Not the
   * fan's history, which is a month's mean close. Null when none is stored or the line has no listed
   * future (malt); absent from an older server (say nothing then).
   */
  latestSettle?: { contract: string; date: string; price: number; unit: string; usdT: number } | null
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// Strategy
// ---------------------------------------------------------------------------

export interface WindowCalendarView {
  months: string[]
  components: { key: SignalKey; label: string; weight: number; scores: (number | null)[]; gated: boolean; gateReason: string | null }[]
  total: (number | null)[]
}

/** The recommendation card: D's Recommendation sized in tonnes and pesos, with the persona's actions. */
export interface RecommendationView {
  id: number
  runId: number
  asset: AssetId
  line: ProcCommodityId
  action: RecommendationAction
  deliveryMonth: string
  sizeT: number
  sizeRangeT: [number, number]
  instrument: StrategyInstrument
  /** Execution window (buy_now / layer) or review window (wait / restrict). */
  window: { from: string; to: string }
  tranches: { count: number; cadenceDays: number; completeBy: string }
  confidence: 'high' | 'medium' | 'low'
  validation: ValidationStatus
  evidence: EvidenceChip[]
  /** The strongest argument against the recommendation (always present). */
  counterArgument: string
  /** Share of signals agreeing with the action, 0..1. */
  agreementScore: number
  clips: PolicyClip[]
  coverage: { current: number; target: number; min: number; max: number; p10Cap: number }
  expectedSavingVsRatablePhp: { value: number | null; ciLow: number | null; ciHigh: number | null }
  worstCasePhp: number | null
  /** Null when the run could not price the month (no reference price or no FX): never a 0 that reads as free. */
  notionalUsd: number | null
  notionalPhp: number | null
  /** USD/PHP the peso notional was converted at (the budget rate unless the contract locks FX); null without one. */
  fxRate: number | null
  ladder: ApprovalLadder
  requiredTier: Persona
  approvalId: number | null
  state: ProcState | null
  allowedActions: ProcAction[]
  blockedReason: string | null
  policyVersion: number
  text: string
  /** Options program: lock, call and collar compared for the month and the one picked; null when none were compared (or the run predates the comparison). */
  hedge: RecommendationHedge | null
  modeled: true
}

export interface CoverageGapRow {
  month: string
  bucket: CoverageCell['bucket']
  r50: number
  r10: number
  priceProtectedPct: number | null
  targetPct: number | null
  minPct: number | null
  maxPct: number | null
  effectiveMinPct: number | null
  effectiveMaxPct: number | null
  p10CapPct: number | null
  /** Tonnes to the REACHABLE target: the band target clipped by `effectiveMaxPct` (the P10 cap); negative when above it. */
  gapToTargetT: number | null
  /** Tonnes to the raw band target, ignoring the cap (what the band alone would ask for). */
  gapToBandTargetT: number | null
  status: CoverageStatus
}

export interface SubstitutionView {
  dates: string[]
  /** Feed-wheat landed price over corn landed price, per tonne. */
  ratio: (number | null)[]
  wheatLandedPhpT: (number | null)[]
  cornLandedPhpT: (number | null)[]
  thresholds: { poultry: number; swine: number; hurdlePct: number }
  current: { ratio: number | null; verdict: 'corn' | 'wheat' | 'indifferent'; asOf: string | null }
  pool: PoolCoverage | null
  shadowPrices: { ingredient: string; shadowPhpT: number | null; breakEvenPhpT: number | null; binding: boolean }[] | null
  lpStatus: 'ok' | 'not_run' | 'unavailable'
}

/** One rendered waterfall step: the hub's WaterfallStep plus where the number comes from. */
export interface WaterfallLeg {
  key: WaterfallKey
  label: string
  phpT: number
  usdT: number | null
  modeled: boolean
  derivationId: string | null
  source: SourceRef | null
  note: string | null
}

export interface OriginComparisonRow {
  origin: Origin
  route: 'import' | 'domestic'
  fobUsdT: number | null
  freightUsdT: number | null
  dutyPct: number | null
  dutyRegime: TariffRegime | null
  dutyConfidence: SourceConfidence | null
  /** Cash view (DDP mill) and COGS view (VAT removed when creditable). */
  landedPhpT: number | null
  effectiveCostPhpT: number | null
  deltaVsBestPhpT: number | null
  modeledLegs: WaterfallKey[]
  missing: string[]
  /** A tariff or freight row flagged low confidence (e.g. the ATIGA corn rate). */
  unverified: boolean
  note: string | null
}

export interface LandedCostView {
  line: ProcCommodityId
  entityId: BusinessUnitId
  origin: Origin
  origins: Origin[]
  route: 'import' | 'domestic'
  fxMode: FxMode
  fx: FxQuote
  budgetFxRate: number | null
  tariff: TariffApplied | null
  legs: WaterfallLeg[]
  /** Cash view: the legs sum to this within 1e-6. */
  totalPhpT: number
  /** COGS view: VAT removed when the business unit can credit it. */
  effectiveCostPhpT: number
  vatCreditable: boolean
  budgetPhpT: number | null
  byOrigin: OriginComparisonRow[]
}

export interface BacktestView {
  line: ProcCommodityId
  period: { from: string; to: string }
  nYears: number
  results: StrategyBacktestResult[]
  /** Circular-shift permutation p-value of the model tilt (ladder_model). */
  permutationP: number | null
  regimeRobust: boolean | null
  /** Options program Stage 7: what ladder_options did and how it compares with ladder_model; null when the run stored none. */
  options: BacktestOptionsSummary | null
}

/** ladder_options against ladder_model (options program Stage 7): the tranches it optioned and the paired saving. */
export interface BacktestOptionsSummary {
  calls: number
  collars: number
  /** Delivery months with at least one optioned tranche. */
  months: number
  /** Mean of (ladder_model − ladder_options) achieved cost, tonnage-weighted, PHP/t, with its block-bootstrap interval: > 0 = the options cost less. */
  vsModelPhpT: { mean: number; ciLo: number; ciHi: number } | null
  /** The options' own effect: (the same tranches locked on futures at the decision, physical at the same last cell − ladder_options); > 0 = the options cost less. */
  vsFuturesPhpT?: { mean: number; ciLo: number; ciHi: number } | null
  /** The deferral's effect: (ladder_model − that futures control), what leaving basis, freight and FX open to the last cell did. */
  deferralPhpT?: { mean: number; ciLo: number; ciHi: number } | null
  note: string
}

export interface CfarSide {
  expectedPhp: number
  p5Php: number
  p50Php: number
  p95Php: number
  cfar95Php: number
  pOverBudget: number | null
}

/** Cost-at-risk before and after the recommendations on the page, from the shared risk engine. */
export interface CfarView {
  horizonMonths: number
  before: CfarSide
  after: CfarSide | null
  budgetPhp: number | null
  method: string
  nPaths: number
  seed: number
  earningsAtRisk: CfarResult['earningsAtRisk']
  byCommodity: CfarResult['byCommodity']
}

export interface SeasonalBlock {
  envelope: { doy: number; p10: number | null; p25: number | null; p50: number | null; p75: number | null; p90: number | null; mean: number | null }[]
  current: { year: number; points: { doy: number; value: number }[] } | null
  monthTicks: { doy: number; label: string }[]
  windows: BuyWindow[]
  unit: string
  provenance: { source: string; asOf: string | null }
}

export interface StrategyView extends PersonaStamp {
  asset: AssetId
  line: ProcCommodityId
  lines: ProcCommodityId[]
  asOf: string
  runId: number | null
  policyVersion: number
  calendar: WindowCalendarView
  seasonal: SeasonalBlock | null
  carry: CarryRead | null
  recommendations: RecommendationView[]
  coverageGap: CoverageGapRow[]
  substitution: SubstitutionView | null
  /** Null for a line without a reference price (ethanol). */
  landed: LandedCostView | null
  backtest: BacktestView | null
  cfar: CfarView | null
  /** The Monthly plan tab: every line of the asset, month by month (options program Stage 5). */
  plan: HedgePlanView
  provenance: Provenance
}

// ── The Monthly plan (options program Stage 5) ──────────────────────────────
// One row per delivery month: what is priced and how (physical, futures, options), what is still open,
// the month's action, who moves it next and what it costs. Persona-free: the same figures for everyone.

/** Where a month's price-protected tonnes come from. Options count at their delta cover, as the ladder counts them. */
export interface PlanLayers {
  /** Stock on hand allocated to the month. */
  inventoryT: number
  /** Physical bought at a fixed price, plus the fixed tonnes of basis contracts. */
  physicalT: number
  /** Futures hedges (a short is negative). */
  futuresT: number
  /** Bought calls not part of a collar, at delta. */
  callsT: number
  /** Collars, at their net delta (bought call less sold put). */
  collarsT: number
  /** Any other derivative leg (a bought put, a swap), at delta. */
  otherT: number
  /** Bought on basis or index, futures not fixed yet: volume secured, price still open (not in the protected sum). */
  priceOpenT: number
  /** Requirement (P50) not price-protected. */
  openT: number
  /** A net-short derivative book protects nothing: its tonnes, shown instead of negative layers (0 otherwise). */
  netShortT: number
}

/** A booked option position linked to the month (a collar is one entry, its two legs together). */
export interface PlanOption {
  /** The bought leg's id (the approval subject of a collar). */
  hedgeId: string
  structureId: string | null
  kind: 'call' | 'collar' | 'put'
  root: HedgeRoot
  contractMonth: string
  status: HedgeStatus
  lots: number
  /** The month's share of the position's notional tonnes. */
  notionalT: number
  /** The month's share of its delta cover. */
  coverT: number
  /** Cap (call strike) and, for a collar, floor (put strike), in the root's quote unit. */
  capQuote: number | null
  floorQuote: number | null
  unit: string
  /** Last trading day of the option: the book's, else the exchange calendar's for its root and month (null when neither knows it). */
  expiry: string | null
  /** What to do as it nears its expiry (optionLifecycle.ts), judged today; null for an approved option not yet executed (not a position) or without an expiry. */
  watch: ExpiryWatch | null
}

/** A booked option's expiry decision across the months it protects, with who takes it (options program Stage 6). */
export interface PlanExpiry {
  line: ProcCommodityId
  hedgeId: string
  structureId: string | null
  kind: PlanOption['kind']
  root: HedgeRoot
  contractMonth: string
  lots: number
  capQuote: number | null
  floorQuote: number | null
  unit: string
  months: string[]
  watch: ExpiryWatch
  /** Treasury, the CFO or the Risk Committee, never the persona that approved the option. */
  next: PlanNextStep
}

export const PLAN_STEPS = ['submit', 'approve', 'execute', 'done', 'closed', 'none'] as const
export type PlanStep = (typeof PLAN_STEPS)[number]

/** Who moves a month's action next (persona-free: the roles, never the reader). */
export interface PlanNextStep {
  step: PlanStep
  /** The personas who can take the step (the approver's tier and above; an executor other than the approver). */
  who: Persona[]
  /** One line: 'Desk submits', 'Treasury approves (Head of Procurement advises)', 'Treasury, CFO or Risk Committee executes, not the approver'. */
  label: string
}

export const PLAN_LAYER_KINDS = ['physical', 'futures', 'options'] as const
export type PlanLayerKind = (typeof PLAN_LAYER_KINDS)[number]

export interface PlanAction {
  recommendationId: number
  action: RecommendationAction
  instrument: StrategyInstrument
  /** The layer the action adds to: physical (fixed-price purchase), futures (a basis contract with its futures fixed: the lock) or options (a call or collar). */
  layer: PlanLayerKind | null
  tonnes: number
  window: { from: string; to: string }
  /** The window opens on or before the end of the plan's month: to do now. */
  dueNow: boolean
  text: string
  approvalId: number | null
  state: ProcState | null
  ladder: ApprovalLadder
  requiredTier: Persona
  next: PlanNextStep
  hedge: RecommendationHedge | null
  /** Why no structures were compared for a month with tonnes; null when they were or there is nothing to protect. */
  noHedgeReason: string | null
}

/** An open approval (submitted, escalated or approved, not yet executed) on a subject delivering in the month — linked to a card or not. */
export interface PlanPending {
  approvalId: number
  state: ProcState
  /** The book subject in one line ('Corn 30,000 t US CFR, basis +50, Apr ’27'). */
  title: string
  layer: PlanLayerKind
  /** The month's tonnes of the subject (a contract's quantity; a hedge's linked share of its notional). */
  tonnes: number
  next: PlanNextStep
}

export interface HedgePlanRow {
  month: string
  monthsAhead: number
  bucket: CoverageCell['bucket']
  requirementT: number
  priceProtectedT: number
  pricedPct: number | null
  band: { minPct: number; targetPct: number; maxPct: number } | null
  layers: PlanLayers
  options: PlanOption[]
  /** Open approvals delivering in the month, other than the action's own. */
  pending: PlanPending[]
  /** Stock and physical already price the month to its target while derivatives still sit on it: unwind them (options program Stage 6). */
  unwind: { hedgeIds: string[]; why: string } | null
  action: PlanAction | null
}

export interface HedgePlanLine {
  line: ProcCommodityId
  runId: number | null
  runAsOf: string | null
  rows: HedgePlanRow[]
  /** The run's cost at risk before and after its actions; options at their payoff on each path (risk.ts, Stage 7). */
  cfar: { beforeCfar95Php: number; afterCfar95Php: number | null } | null
  notes: string[]
}

export interface HedgePlanToDo {
  line: ProcCommodityId
  month: string
  /** The card behind the to-do; null for an open approval no card of the latest run links. */
  recommendationId: number | null
  approvalId: number | null
  /** The book subject of an open approval no card links ('Corn 30,000 t US CFR, …'); null for a card's action. */
  title: string | null
  layer: PlanLayerKind | null
  /** The card's action; null for an open approval. */
  action: RecommendationAction | null
  tonnes: number
  next: PlanNextStep
  /** Net option premium for the action (PHP); null for a lock or without an FX rate. */
  premiumPhp: number | null
}

export interface HedgePlanView {
  asOf: string
  /** The day the expiry decisions are judged on (today, not the run's as-of). */
  today: string
  /** Every open option's expiry decision, nearest expiry first. */
  expiries: PlanExpiry[]
  /** The calendar month "this month" refers to (the as-of's month). */
  month: string
  lines: HedgePlanLine[]
  thisMonth: {
    items: HedgePlanToDo[]
    /** Sum of the items' option premiums (PHP); null when none has one. */
    premiumPhp: number | null
  }
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

export interface ContractRow {
  id: string
  entityId: BusinessUnitId
  asset: AssetId
  line: ProcCommodityId
  supplierId: string | null
  supplier: string | null
  origin: string
  incoterm: Incoterm
  priceType: PriceType
  currency: Currency
  /** Human price line ("ZCH27 + $50/t CFR, fixed 455.25¢"). */
  priceDetail: string
  volumeT: number
  shipFrom: string
  shipTo: string
  deliveryMonth: string
  status: ContractStatus
  /** Share of the volume with its price fixed (1 for a fixed-price contract). */
  fixedPct: number
  valueUsd: number | null
  valuePhp: number | null
  fxRateLocked: number | null
  quotaBucket: QuotaBucket
  approvalId: number | null
  vessel: string | null
  tag: 'live' | 'DEMO'
}

export interface HedgeRow {
  id: string
  entityId: BusinessUnitId | null
  /** Null for the FX leg. */
  asset: AssetId | null
  line: ProcCommodityId
  instrument: HedgeInstrument
  root: HedgeRoot
  contractMonth: string
  side: 'buy' | 'sell'
  lots: number
  /** Delta-adjusted tonnes (null for the FX leg). */
  tonnes: number | null
  notionalUsd: number | null
  strike: number | null
  /** Entry and mark on ONE basis: the price for futures / forwards, the premium for options (so mark − entry is the MTM per unit). */
  entry: number
  mark: number | null
  /**
   * The date of the mark: the settle's own date for a future or an option, the spot's for the FX leg, the close date for
   * a closed or expired leg. Null when there is no mark or the close is undated; absent from an older server (Stage 12).
   */
  markDate?: string | null
  /** Premium paid per unit for an option (the option row's `entry`); null for futures and FX legs. */
  premium: number | null
  mtmUsd: number | null
  mtmPhp: number | null
  delta: number
  deltaSource: 'linear' | 'black76' | 'manual'
  /** Human price line ("ZWH27 600 call, premium 22.5 ¢/bu (ZWH27 560 at trade)"): the underlying at trade lives here for options. */
  priceDetail: string
  linkedMonths: { month: string; share: number }[]
  status: HedgeStatus
  /** Executed through group treasury (derivatives are never traded by the desk). */
  executedVia: 'SMC' | 'bank' | 'broker'
  /** Nothing is hedge-accounted (PFRS 9): MTM goes through P&L. */
  hedgeAccounted: boolean
  approvalId: number | null
  tag: 'live' | 'DEMO'
  // Options program (Stage 2); absent from an older server.
  /** The option's last trading day; null for futures and FX legs. */
  optionExpiry?: string | null
  /** Legs of one structure (a collar) share an id. */
  structureId?: string | null
  structureKind?: 'collar' | null
  /** Where the premium came from (model or broker quote) and the implied vol a broker quote prices at. */
  quoteSource?: 'model' | 'broker' | null
  impliedVol?: number | null
  /** Why the hedge left the book (sold, exercised, assigned, lapsed, unwound). */
  closeReason?: 'sold' | 'exercised' | 'assigned' | 'lapsed' | 'unwound' | null
  parentHedgeId?: string | null
  /** Options program Stage 6, persona-scoped: what the reader may do to this open position now (sell it, exercise it, settle it at expiry). */
  positionActions?: HedgePositionAction[]
  /** Why the reader may do none of them, when the position is open; null otherwise. */
  positionBlocked?: string | null
}

export const HEDGE_POSITION_ACTIONS = ['close', 'exercise', 'expire'] as const
export type HedgePositionAction = (typeof HEDGE_POSITION_ACTIONS)[number]

export interface SupplierRow {
  id: string
  name: string
  kind: Supplier['kind']
  commodities: ProcCommodityId[]
  origins: string[]
  volumeShare12m: number | null
  contracts: number
  otif: number | null
  accredited: boolean
  sourceNote: string | null
  tag: 'live' | 'DEMO'
}

/** One month of a coverage ladder: the hub's cell, ids included for the drill-down. */
export type LadderMonth = CoverageCell

/** A line's coverage ladder with the asset it is priced off. */
export type LadderView = CoverageLadder & { asset: AssetId }

/**
 * Mark-to-market of the OPEN book of a line: the contracted and hedged tonnes not yet delivered,
 * valued at budget vs the line's served landed cost (the Overview line's `landed.value`, so
 * `physicalCurrentPhp / physicalBudgetPhp` equals `landed.value / budgetPhpT`). It is NOT the
 * year-to-date purchase-price variance (that is `ProcOverviewRow.ppvYtdPhp` and the report's
 * `ppvBridge`, which share one YTD base). Sign convention on EVERY peso figure here: positive =
 * cost above budget (adverse); the hedge results are therefore the register's P&L with the sign
 * flipped (a hedge gain lowers the cost and reads negative), and `netPhp` is additive.
 */
export interface MtmRow {
  line: ProcCommodityId
  asset: AssetId
  physicalBudgetPhp: number
  physicalCurrentPhp: number
  /** physicalCurrentPhp − physicalBudgetPhp (positive = cost above budget). */
  physicalVariancePhp: number
  /** −(realised hedge P&L this fiscal year): a realised gain reads negative. */
  hedgeRealisedPhp: number
  /** −Σ open hedge MTM of the line (`HedgeRow.mtmPhp` is P&L, gain positive). */
  hedgeMtmPhp: number
  /** physicalVariancePhp + hedgeRealisedPhp + hedgeMtmPhp. */
  netPhp: number
  /** Split of `physicalVariancePhp` by driver (same sign convention; the hub's ExposureView split shape). */
  varianceSplit: ExposureView['byCommodity'][number]['ppvSplit']
  asOf: string
}

export interface BasisSeries {
  id: string
  label: string
  dates: string[]
  local: (number | null)[]
  reference: (number | null)[]
  unit: string
  localLabel: string
  referenceLabel: string
  sources: SourceRef[]
  note: string
  modeled: boolean
}

export interface ApprovalRow {
  id: number
  subjectType: ApprovalSubject
  subjectId: string
  line: ProcCommodityId
  asset: AssetId
  ladder: ApprovalLadder
  title: string
  notionalPhp: number
  notionalUsd: number | null
  volumeT: number | null
  window: { from: string | null; to: string | null }
  state: ProcState
  requiredTier: Persona
  makerPersona: Persona
  decidedBy: Persona | null
  decisionNote: string | null
  policyVersion: number
  policyBreach: boolean
  evidence: Record<string, unknown>
  createdAt: string
  updatedAt: string
  /** Transitions the asserted persona may perform now; why none, when blocked. */
  allowedActions: ProcAction[]
  blockedReason: string | null
  tag: 'live' | 'DEMO'
  /** Advice given on the approval, oldest first (options program Stage 3); absent from an older server. */
  advice?: Advice[]
  /** The asserted persona may advise on it now (the Head of Procurement on an open derivative). */
  canAdvise?: boolean
}

export interface ApprovalListView extends PersonaStamp {
  asOf: string
  rows: ApprovalRow[]
  /**
   * Open options inside their expiry decision window or past it (the Monthly plan's Expiry watch, nearest first), each
   * naming who decides; empty under a state filter. Absent from an older server.
   */
  expiries?: PlanExpiry[]
  provenance: Provenance
}

/** Hash-chained audit row: the hub's entry as stored. */
export type AuditRow = ProcAuditEntry

/** A delegation-of-authority limit in pesos with its USD equivalent at the tile rate. */
export interface DoaLimitView {
  ladder: ApprovalLadder
  persona: Persona
  limitPhp: number | null
  limitUsd: number | null
}

export interface PolicyView {
  version: number
  setAt: string
  setBy: string
  note: string | null
  /** USD/PHP used for the USD equivalents (the budget rate); null when no USD/PHP rate is stored at all (`fxSource` names the fix). */
  fxRate: number | null
  fxSource: string
  limits: DoaLimitView[]
  /** Bands (`policy.ladder`, hub PolicyBand), hard rules and hedge ceilings read from the stored policy. */
  policy: ProcPolicy
}

export interface BookView extends PersonaStamp {
  asOf: string
  demo: DemoStamp
  contracts: ContractRow[]
  hedges: HedgeRow[]
  inventory: Inventory[]
  suppliers: SupplierRow[]
  ladders: LadderView[]
  pool: PoolCoverage | null
  mtm: MtmRow[]
  basis: BasisSeries[]
  approvals: ApprovalRow[]
  audit: { rows: AuditRow[]; verify: AuditVerifyResponse | null }
  policy: PolicyView
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// Committee report
// ---------------------------------------------------------------------------

export type PpvComponent = 'price' | 'basis' | 'freight' | 'fx' | 'volume' | 'other'

/**
 * Year-to-date purchase-price-variance bridge leg (budget → actual); the legs sum to the bridge
 * total, which equals the overview's `totals.ppvYtdPhp` (one YTD base). Sign convention:
 * positive = cost above budget (adverse), negative = favourable.
 */
export interface BridgeLeg {
  key: PpvComponent
  label: string
  phpT: number
  modeled: boolean
  note: string | null
}

export interface CommitteeReportView extends PersonaStamp {
  asOf: string
  period: string
  preparedBy: Persona
  fx: FxTile
  sixNumbers: {
    requirement12mT: { value: number; state: FigureState; derivationId: string | null }
    priceProtectedPct: number | null
    landedVsBudgetPct: number | null
    ppvYtdPhp: number | null
    cfar95Php: number | null
    skillVsFutures: { value: number | null; scoredOrigins: number; requiredOrigins: number; trackRecordBuilding: boolean }
  }
  decisions: RecommendationView[]
  /** The Monthly plan of every line with a requirement (options program Stage 5), compacted for paper (hedgePlan.ts reportPlan). */
  plan: HedgePlanView
  ladders: LadderView[]
  ppvBridge: { legs: BridgeLeg[]; totalPhp: number }
  exposure: { openT: number; openPhp: number; cfar95Php: number; pOverBudget: number | null; fxOpenUsd: number | null; earningsAtRiskPhp: number | null }
  scorecard: { line: ProcCommodityId; asset: AssetId; h3: SkillCell | null; h6: SkillCell | null; h12: SkillCell | null }[]
  derivations: Derivation[]
  sources: SourceRef[]
  methodology: string[]
  provenance: Provenance
}

// ---------------------------------------------------------------------------
// Write results
// ---------------------------------------------------------------------------

export interface OverrideResult {
  kind: OverrideBody['kind']
  target: string
  /** The derivation after the write (null when a coefficient patch owns no derivation). */
  derivation: Derivation | null
  auditId: number
  recomputed: ('requirements' | 'coverage' | 'budgets' | 'cfar')[]
}

export interface AlertRecomputeResult {
  asOf: string
  raised: number
  resolved: number
  open: number
}

// ---------------------------------------------------------------------------
// Label helpers (PURE)
// ---------------------------------------------------------------------------

export type Tone = 'pos' | 'neg' | 'watch' | 'muted'

const COVERAGE_TONE: Record<CoverageStatus, Tone> = {
  in_band: 'pos',
  below_min: 'neg',
  above_max: 'neg',
  capped: 'watch',
  no_band: 'muted',
  no_requirement: 'muted',
}

/** Chip tone of a cell status: a band breach reads negative, a binding P10 cap is a watch state, no band or no requirement is muted. */
export function coverageTone(status: CoverageStatus): Tone {
  return COVERAGE_TONE[status] ?? 'muted'
}

/** Chip wording of a requirement figure's state (Modeled · Client figure · Actual); unknown input never renders undefined. */
export function requirementStateLabel(state: FigureState): string {
  return FIGURE_STATE_LABEL[state] ?? 'Unknown'
}
