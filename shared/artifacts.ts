// Cross-domain "published" summaries. Each owning domain writes its artifact
// (server/db/repo.ts writeArtifact) whenever it recomputes; other domains read
// it (readArtifact) instead of importing each other's code. Keep these small
// and stable — rich shapes live in shared/<domain>.ts.
import type { ProcCommodityId } from './procurement.js'
import type { ForecastMethodId, ValidationStatus } from './procurement/forecast.js'
import type { Recommendation, RecommendationAction } from './procurement/strategy.js'
import type { AssetId } from './universe.js'

export const ARTIFACTS = {
  /** Written by portfolio on every NAV recompute. */
  portfolioSummary: 'portfolio:summary',
  /** Written by quant on every engine run. */
  quantSnapshot: 'quant:snapshot',
  /** Written by ml on every inference. */
  mlPredictions: 'ml:predictions',
  /** Written by macro on every refresh. */
  macroDashboard: 'macro:dashboard',
  /** Written by procurement after every forecast backtest, live forecast and live scoring (server/procurement/forecast/service.ts). */
  procurementForecasts: 'procurement:forecasts',
  /** Written by procurement after every strategy run (server/procurement/strategy/service.ts runStrategy); the Overview's next action reads it. */
  procurementStrategy: 'procurement:strategy',
} as const

export type Sleeve = 'etf' | 'futures' | 'physical' | 'cash' | 'equity'

export interface PortfolioSummaryLite {
  asOf: string
  nav: number
  navPerUnit: number | null
  unitsOutstanding: number | null
  /** Fractions (0.012 = 1.2%). null when not computable (e.g. no history). */
  dayReturn: number | null
  mtdReturn: number | null
  ytdReturn: number | null
  sinceInceptionReturn: number | null
  dayPnl: number | null
  allocation: { sleeve: Sleeve; value: number; weight: number }[]
  byAsset: { asset: AssetId | 'cash' | 'other'; value: number; weight: number }[]
}

export interface QuantOpportunityLite {
  id: string
  asset: AssetId
  label: string
  /** long/short the instrument (spread, fly, ratio or outright). */
  side: 'long' | 'short'
  tier: 'STRONG' | 'MODERATE' | 'WATCH' | 'AVOID'
  verdict: 'BUY' | 'SELL' | 'AVOID'
  qtRank: number
  z: number | null
  oosStatus: 'passed' | 'failed' | 'untested'
}

/** Cash-and-carry basis summary (annualized percent). */
export interface QuantBasisLite {
  id: string
  asset: AssetId
  asOf: string
  contract: string
  daysToExpiry: number
  basis: number
  tbill: number
  excess: number
  z: number | null
  halfLife: number | null
  oosStatus: 'passed' | 'failed' | 'untested'
  verdict: 'BUY' | 'SELL' | 'AVOID'
}

export interface QuantSnapshotLite {
  asOf: string
  dataThrough: string | null
  opportunities: QuantOpportunityLite[]
  /** Cash-and-carry basis per asset that has one (always published, whatever its rank). */
  basis?: QuantBasisLite[]
}

export interface MlPredictionLite {
  /** Quant instrument id (e.g. 'GC.fly.0-1-2') or outright target id (e.g. 'GC.out'). */
  instrumentId: string
  asset: AssetId
  horizonDays: number
  /** P(price up over horizon) for outrights. */
  pUp?: number
  /** P(spread converges toward mean) for spreads/flies. */
  pConverge?: number
  expectedMove?: number
  validationStatus: 'passed' | 'failed' | 'untested'
  asOf: string
}

export interface MlPredictionsLite {
  asOf: string
  modelRunId: number | null
  predictions: MlPredictionLite[]
}

export interface MacroDriverLite {
  id: string
  label: string
  value: number | null
  change: number | null
  /** Effect on the asset given the current reading. */
  stance: 'tailwind' | 'headwind' | 'neutral'
}

export interface MacroDashboardLite {
  asOf: string
  regime: string
  drivers: MacroDriverLite[]
}

/**
 * The price forecast of one procurement asset: the requirement line whose price_usd run it reads
 * (FORECAST_LINE_BY_ASSET of shared/procurement/forecast.ts — wheat reads milling_wheat; barley
 * reads malt, which has no listed future and so no run), from its latest succeeded backtest and
 * its live vintages.
 */
export interface ProcurementForecastLite {
  line: ProcCommodityId
  target: 'price_usd'
  /** The latest succeeded forecast backtest of the line; null before the first. */
  backtestRunId: number | null
  /** Last date of data that backtest saw (YYYY-MM-DD). */
  dataThrough: string | null
  /** Backtest origins scored at the reliability horizon (6 months; the ensemble's rmse n); 0 without a backtest. */
  scoredOrigins: number
  /** scoredOrigins below the 24 scored origins a scorecard needs (false for a line without a listed future: it never builds one). */
  trackRecordBuilding: boolean
  /** The method the fan shows at each horizon 1..12: the lowest-rRMSE method that passed the promotion gate, else 'futures'. Empty without scores. */
  promoted: Record<number, ForecastMethodId>
  /** The promotion gate at each horizon 1..12. Empty without scores. */
  validation: Record<number, ValidationStatus>
  /** The newest origin holding live vintages (YYYY-MM-DD); null before the first live forecast. */
  liveOrigin: string | null
  /** Live vintages of the line scored against their month's actual. */
  liveScored: number
  /** Why there is no scorecard: no backtest yet, fewer than 96 months of history, a gap, no listed future; null when there is one. */
  note: string | null
}

export interface ProcurementForecastsLite {
  asOf: string
  /** One entry per procurement asset (corn, wheat, soymeal, sugar, barley). */
  byAsset: Partial<Record<AssetId, ProcurementForecastLite>>
}

/**
 * The headline of one procurement asset's latest strategy run (Stage 9 decision 16): what the
 * Overview's next-action cell shows, read without importing the strategy domain. The headline
 * recommendation is the one the run lists first for the asset across its lines (the first with
 * tonnes > 0 or a binding clip, else the first month); its fields are always present. Recommend
 * runs are per line, so each entry carries the as-of of the run it comes from: a run of one line
 * may refresh its asset's entry alone.
 */
export interface ProcurementStrategyAssetLite {
  /** The as-of of the recommend run the headline comes from (YYYY-MM-DD). */
  asOf: string
  /** The requirement line of the headline recommendation (wheat: milling_wheat or feed_wheat; sugar: sugar, molasses or ethanol; barley: malt). */
  line: ProcCommodityId
  /**
   * The Overview's next action (ProcOverviewRow.nextAction): the sentence and the recommendation it
   * links to (recommendationId null when the sentence names none); null when the run proposes
   * nothing to submit for the asset (every month inside policy).
   */
  nextAction: { text: string; recommendationId: number | null } | null
  /** Delivery month of the headline recommendation (YYYY-MM). */
  deliveryMonth: string
  /** Its tonnes after the policy clips (0 for a wait or a hold at the minimum). */
  tonnes: number
  action: RecommendationAction
  confidence: Recommendation['confidence']
  validation: ValidationStatus
  /**
   * CFaR 95 in PHP of the asset's lines from the run's simulation of the book as it stands (the
   * 'before' side of the Strategy page's CFaR); null when it could not be simulated.
   */
  cfar95Php: number | null
}

export interface ProcurementStrategyLite {
  /** The as-of of the latest strategy run that wrote the artifact (YYYY-MM-DD); each entry carries its own. */
  asOf: string
  /** One entry per procurement asset with a succeeded recommend run holding at least one recommendation; an asset without one is absent. */
  byAsset: Partial<Record<AssetId, ProcurementStrategyAssetLite>>
}

// ── One-release compatibility shim for stored artifacts ─────────────────────
// Artifacts written before the alias cleanup used `metal` / `byMetal` keys
// (PortfolioSummaryLite.byMetal[].metal, QuantOpportunityLite.metal,
// QuantBasisLite.metal, MlPredictionLite.metal, the macro artifact's byMetal).
// Writers now emit only `asset` / `byAsset`; `readArtifact` passes stored
// payloads through `upgradeArtifact`, which renames the old keys. Remove this
// shim one release after the rename, once every stored artifact was rewritten.

type Loose = Record<string, unknown>
const isObj = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x)

/** `{ metal }` → `{ asset }` on one object (no-op when `asset` is already present). */
function renameMetal(x: unknown): unknown {
  if (!isObj(x) || !('metal' in x) || 'asset' in x) return x
  const { metal, ...rest } = x
  return { ...rest, asset: metal }
}

const mapList = (x: unknown, f: (v: unknown) => unknown): unknown => (Array.isArray(x) ? x.map(f) : x)

/** Upgrade a stored artifact payload to the current key names. PURE. */
export function upgradeArtifact<T>(name: string, data: T): T {
  if (!isObj(data)) return data
  const d: Loose = { ...data }
  if ('byMetal' in d && !('byAsset' in d)) {
    d.byAsset = name === ARTIFACTS.portfolioSummary ? mapList(d.byMetal, renameMetal) : d.byMetal
    delete d.byMetal
  }
  if (name === ARTIFACTS.quantSnapshot) {
    d.opportunities = mapList(d.opportunities, renameMetal)
    if ('basis' in d) d.basis = mapList(d.basis, renameMetal)
  }
  if (name === ARTIFACTS.mlPredictions) d.predictions = mapList(d.predictions, renameMetal)
  return d as T
}
