// Strategy contract (Blueprint D): purchase-window recommendations, the evidence behind them,
// the policy clips applied, the decision backtest and the documented signal constants. The
// engine is server/procurement/strategy/* (Stage 9); the CFaR type and the substitution rule
// live in shared/procurement.ts. PURE: types + constants.
import type { Provenance } from '../api.js'
import type { ProcCommodityId } from '../procurement.js'
import type { ValidationStatus } from './forecast.js'

export type RecommendationAction = 'buy_now' | 'layer' | 'wait' | 'restrict'
export const RECOMMENDATION_ACTION_LABEL: Record<RecommendationAction, string> = {
  buy_now: 'Buy now',
  layer: 'Layer in',
  wait: 'Wait',
  restrict: 'Hold minimum',
}

/** How the uncovered tonnes should be secured. */
import type { Outlook, StructureKind, StructureMetrics } from './hedgeStructure'

export type StrategyInstrument = 'cfr_basis_fix_futures' | 'physical_fixed' | 'futures' | 'call' | 'collar' | 'none'
export const STRATEGY_INSTRUMENT_LABEL: Record<StrategyInstrument, string> = {
  cfr_basis_fix_futures: 'CFR basis contract, fix futures',
  physical_fixed: 'Fixed-price physical',
  futures: 'Futures',
  call: 'Call option',
  collar: 'Collar',
  none: 'No action',
}

export type EvidenceKind = 'seasonal' | 'value' | 'carry' | 'forecast' | 'cot' | 'coverage' | 'substitution' | 'fx' | 'freight' | 'fundamental' | 'ai'
export type EvidenceStance = 'supports' | 'contradicts' | 'neutral' | 'absent'

/** A dated piece of evidence shown on the recommendation card. */
export interface EvidenceChip {
  kind: EvidenceKind
  label: string
  value: string
  asOf: string | null
  stance: EvidenceStance
  modeled: boolean
  source: string
}

export type ClipRule = 'min' | 'max' | 'p10cap' | 'authority' | 'liquidity' | 'value_restrict' | 'margin' | 'release_blackout' | 'hedge_ceiling'

/** A policy rule that changed the recommended tonnes (before → after). */
export interface PolicyClip {
  rule: ClipRule
  before: number
  after: number
  reason: string
}

export interface Recommendation {
  id: number
  runId: number
  commodity: ProcCommodityId
  asOf: string
  deliveryMonth: string
  action: RecommendationAction
  tonnes: number
  tonnesRange: [number, number]
  instrument: StrategyInstrument
  tranches: { count: number; cadenceDays: number; completeBy: string }
  confidence: 'high' | 'medium' | 'low'
  /** Modeled saving vs a ratable programme, PHP per tonne, from the decision backtest. */
  expectedSavingVsRatablePhpPerT: { mean: number; ciLo: number; ciHi: number; n: number } | null
  worstCasePhpPerT: number | null
  validation: ValidationStatus
  evidence: EvidenceChip[]
  /** The strongest argument against the recommendation (always present). */
  counterArgument: string
  /** Share of signals agreeing with the action, 0..1. */
  agreementScore: number
  clips: PolicyClip[]
  coverage: { current: number; target: number; min: number; max: number; p10Cap: number }
  policyVersion: number
  text: string
  modeled: true
  provenance: Provenance
  /** Options program: the price-protection structures compared for the month (lock, call, collar) and the one picked; null/absent when none were compared. */
  hedge?: RecommendationHedge | null
}

/** One option leg of a recommended structure, in the root's quote unit and USD/t. */
export interface HedgeLeg {
  kind: 'call' | 'put'
  side: 'buy' | 'sell'
  strikeQuote: number
  strikeUsdT: number
  premiumQuote: number
  premiumUsdT: number
  delta: number
}

/** The structures compared for a month and the one picked (options program Stage 4; every figure modeled). */
export interface RecommendationHedge {
  pick: StructureKind
  why: string
  /** The covering contract the options are written on ('ZCK27') and its last option trading day. */
  contract: string
  optionExpiry: string
  /** The root's quote unit ('¢/bu'). */
  unit: string
  forwardUsdT: number
  budgetUsdT: number
  outlook: Outlook
  /** Lock, call and collar on one footing: premium, worst / best case, expected and P90 cost, scenarios (USD/t of the futures leg). */
  candidates: StructureMetrics[]
  /** The picked structure's option legs (empty for a lock). */
  legs: HedgeLeg[]
  /** The picked structure's net premium for the card's tonnes; null for a lock or without an FX rate (PHP). */
  premiumUsdTotal: number | null
  premiumPhpTotal: number | null
  /** The net premium per tonne of requirement covered (PHP/t); null for a lock or without an FX rate. */
  premiumPhpPerT: number | null
  usdPhp: number | null
  modeled: true
}

/** A recommendation's coverage figures, percent of the month's P50 requirement. */
export type RecommendationCoverage = Recommendation['coverage']

/**
 * A card's target and corridor as the engine applies them. The stored coverage holds the band's own target and minimum
 * beside the effective maximum (the coverage chip quotes them and says when the P10 cap holds them), so a capped month
 * read "target 100 %" beside "P10 cap 94 %" wherever one corridor is shown; this caps both at the effective maximum, the
 * target and the floor the engine sized against. PURE.
 */
export function reachableCoverage(c: RecommendationCoverage): RecommendationCoverage {
  return { ...c, target: Math.min(c.target, c.max), min: Math.min(c.min, c.max) }
}

export type StrategyId = 'ratable' | 'budget_lock' | 'ladder_time' | 'ladder_model' | 'ladder_options' | 'perfect_foresight'
export const STRATEGY_LABEL: Record<StrategyId, string> = {
  ratable: 'Ratable (buy evenly)',
  budget_lock: 'Budget lock (fix at budget)',
  ladder_time: 'Policy ladder, time triggers',
  ladder_model: 'Policy ladder + signal tilt',
  ladder_options: 'Ladder + options at dear prices',
  perfect_foresight: 'Perfect foresight (ceiling)',
}

export interface StrategyBacktestResult {
  commodity: ProcCommodityId
  strategy: StrategyId
  periodFrom: string
  periodTo: string
  achievedPhpPerT: number
  ratablePhpPerT: number
  savingPhpPerT: { mean: number; ciLo: number; ciHi: number }
  pBeatRatable: number | null
  worst12m: number | null
  cfar95: number | null
  turnover: number | null
  /** Circular-shift permutation test of the model tilt (null when not run). */
  permutation: { pValue: number; nullMean: number; null95: number; nShifts: number } | null
  regimes: { name: string; months: number; savingExRegime: number | null }[]
  modeledComponents: string[]
  path: { month: string; achieved: number; ratable: number; coverage: number }[]
}

export interface BuyWindow {
  entryMonth: string
  exitMonth: string
  /** Mean move over the window, buyer's sign (negative = prices fall into the window). */
  meanPct: number
  winRate: number
  years: number
  oos: ValidationStatus
}

export type CarryVerdict = 'buy_deferred_paper' | 'build_stock' | 'neutral'

export interface CarryRead {
  spreadUsdT: number | null
  physicalCarryUsdT: number | null
  verdict: CarryVerdict
  trending: boolean
  asOf: string | null
  modeled: boolean
}

/** Documented signal weights of the window score (never fitted). */
export const SIGNAL_WEIGHTS = { value: 1, seasonal: 1, forecast: 1, carry: 0.5, cot: 0.5 } as const
export type SignalKey = keyof typeof SIGNAL_WEIGHTS

/** Inflation-adjusted price percentile rule (4-year lookback): buy below the 30th, hold the minimum above the 80th. */
export const VALUE_TRIGGER = { buyPct: 0.3, restrictPct: 0.8, lookbackMonths: 48 } as const

// The Strategy page accepts a recommendation with POST /approvals/from-recommendation
// (approvalFromRecommendationSchema in shared/procurement.ts; the persona travels in the header).
