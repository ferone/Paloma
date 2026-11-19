// Correlated Monte Carlo cost-at-risk (CFaR) and earnings-at-risk (EaR) of the Commodity Procurement
// module, on the seeded helpers of shared/procurement/rng.ts. simulateCost takes an already resolved
// book (per line and month: open and covered tonnes, today's landed reference USD/t, the basis, the
// FX locks; the derivative book with today's marks per root) so the engine is pure and never touches
// the database; estimateFactors is the only reader (prices_daily, macro_series) and the mark job
// passes its result in. Decisions a reader must know:
// - Paths: every factor is a monthly random walk of log changes centred on the reference curve
//   (E[P_m] = referenceUsdT_m; the shock h months ahead has σ√(h/12), the as-of month none), the
//   factors correlated by Cholesky at every step. Basis is additive and proportional to its level
//   (B × max(0, 1 + W_basis)); FX multiplies USD-priced open tonnes whose FX leg is not locked.
//   Covered tonnes carry no price shock: they cost their locked PHP price on every path (the
//   default) or, when the caller says their FX leg is still open (`coveredFxLocked: false`, a USD
//   contract without a locked rate), `coveredUsdT` × the simulated FX. The whole landed reference
//   moves with the price unless the caller names the fixed legs (`fixedUsdT`); basis and fixed legs
//   above the reference are an input error (thrown), never an inverted shock.
// - Determinism: no Math.random. The standard normal draws come from mulberry32(seed) once per call,
//   in (path, step, factor) order (paths × steps × 8 doubles: 8 MB at the defaults, 15 MB over 24
//   months, 77 MB at the 50,000-path cap), and the base run and the five sensitivities all consume
//   that one set, so "vols × 1.5" differs from the base run by the vols alone.
// - A leg without a price (open tonnes without a reference, covered tonnes without a locked cost or
//   a reference) is left out, listed in `missing` and named in the note with the fix; it is never
//   priced at 0. A book with nothing priced inside the horizon is an explicit empty state (`empty`,
//   note prefix), not a zero.
// - The EaR counts the approved and open hedges that are not hedge-accounted (a designated hedge's
//   effective MTM goes to OCI, not P&L) and anchors every leg at today's mark (`marks` per root; a
//   hedge without one falls back to its trade price, named in the note). Margin stress counts the
//   designated hedges too: the exchange calls margin regardless of accounting.
// - estimateFactors uses a series only with ≥ 24 complete monthly observations, trying the Yahoo
//   front first and then the Databento continuous front `<root>.c.0` (the order prices.ts uses),
//   and shrinks sample vols and correlations toward the defaults (λ = 0.5 below 60 observations,
//   0.25 beyond); the basis factor has no series, so `source` is 'estimated' once every factor WITH
//   a series was estimated.
import { readDailyBars } from '../db/repo.js'
import { readMacro } from '../db/shared-repo.js'
import { HEDGE_ROOT_SPECS, ISO_DATE_RE, MONTH_RE, PROC_COMMODITIES, addMonths, isFxHedge, isMonth, lotTonnes, monthsAhead, type CfarResult, type Hedge, type HedgeRoot, type ProcCommodityId, type ProcPolicy } from '../../shared/procurement.js'
import { choleskyShrunk, gaussian, mulberry32, quantile, shrinkToIdentity } from '../../shared/procurement/rng.js'
import { MACRO_SYMBOLS, UNIVERSE, usdPerTonne, type AssetId } from '../../shared/universe.js'

// ---------------------------------------------------------------------------
// Factors and their defaults
// ---------------------------------------------------------------------------

/** Risk factors in matrix order: the five price assets, the FOB basis and the two peso crosses. */
export const RISK_FACTORS = ['corn', 'wheat', 'soymeal', 'sugar', 'barley', 'basis', 'usdphp', 'audphp'] as const
export type RiskFactor = (typeof RISK_FACTORS)[number]
const NF = RISK_FACTORS.length
const BASIS = RISK_FACTORS.indexOf('basis')
const USDPHP = RISK_FACTORS.indexOf('usdphp')

export function isRiskFactor(x: unknown): x is RiskFactor {
  return typeof x === 'string' && (RISK_FACTORS as readonly string[]).includes(x)
}

/** Annualised lognormal vols (analyst priors; estimateFactors replaces them where history exists). */
export const DEFAULT_VOLS_ANNUAL: Record<RiskFactor, number> = { corn: 0.25, wheat: 0.28, soymeal: 0.28, sugar: 0.3, barley: 0.18, basis: 0.08, usdphp: 0.07, audphp: 0.09 }

/** The three CBOT grains; barley (a cash series) carries only its own link to wheat. */
const GRAINS: readonly RiskFactor[] = ['corn', 'wheat', 'soymeal']
const CORR_PAIRS: [RiskFactor, RiskFactor, number][] = [
  ['corn', 'wheat', 0.6],
  ['corn', 'soymeal', 0.45],
  ['wheat', 'soymeal', 0.35],
  ...GRAINS.map((g): [RiskFactor, RiskFactor, number] => ['sugar', g, 0.2]),
  ['barley', 'wheat', 0.5],
  ...GRAINS.map((g): [RiskFactor, RiskFactor, number] => ['usdphp', g, -0.1]),
  ['audphp', 'usdphp', 0.6],
]

function identity(n: number): number[][] {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))
}

/** Default correlation matrix in RISK_FACTORS order (basis independent; unlisted pairs 0). */
export const DEFAULT_CORR: number[][] = (() => {
  const m = identity(NF)
  for (const [a, b, rho] of CORR_PAIRS) {
    const i = RISK_FACTORS.indexOf(a)
    const j = RISK_FACTORS.indexOf(b)
    m[i][j] = rho
    m[j][i] = rho
  }
  return m
})()

const copyMatrix = (m: number[][]): number[][] => m.map((row) => [...row])

export const DEFAULT_WINDOW_MONTHS = 36
/** Monthly observations below which a series (or a pair) keeps its default. */
export const MIN_OBSERVATIONS = 24

/** The factor an asset's price is: the five procurement assets are factors by name. */
function factorOfAsset(asset: AssetId): RiskFactor {
  if (!isRiskFactor(asset)) throw new Error(`risk: ${asset} is not a risk factor`)
  return asset
}

/** The factor a line's price moves with: its universe asset (feed and milling wheat → wheat, malt → barley, the sugar sub-lines → sugar). */
export function factorOfLine(commodity: ProcCommodityId): RiskFactor {
  return factorOfAsset(PROC_COMMODITIES[commodity].asset)
}

export interface FactorEstimate {
  vols: Record<RiskFactor, number>
  /** Correlation matrix in RISK_FACTORS order, positive definite. */
  corr: number[][]
  source: 'estimated' | 'default' | 'mixed'
  /** Monthly observations common to every estimated series (0 when nothing was estimated). */
  n: number
  windowMonths: number
  /** Factors whose vol (and pairwise correlations) came from stored history. */
  estimated: RiskFactor[]
  /** The stored series that fed each estimated factor: 'ZC=F (yahoo)', 'ZC.c.0 (databento)', 'PBARLUSDM (macro_series)'. */
  series: Partial<Record<RiskFactor, string>>
  /** Identity shrinkage the Cholesky needed for a positive-definite matrix (0 normally). */
  pdShrinkage: number
}

/** The analyst defaults as a FactorEstimate (what simulateCost uses when no estimate is passed). */
export function defaultFactors(windowMonths = DEFAULT_WINDOW_MONTHS): FactorEstimate {
  return { vols: { ...DEFAULT_VOLS_ANNUAL }, corr: copyMatrix(DEFAULT_CORR), source: 'default', n: 0, windowMonths, estimated: [], series: {}, pdShrinkage: 0 }
}

// ---------------------------------------------------------------------------
// Factor estimation from stored history
// ---------------------------------------------------------------------------

/** Where a factor's history may live: a prices_daily symbol under one source, or a macro_series id. */
interface SeriesCandidate {
  symbol: string
  source: 'yahoo' | 'fred' | 'databento' | 'macro'
}

/** The Yahoo front, then the Databento continuous front (prices.ts order); a cash asset's series in prices_daily, then macro_series. */
function assetSeries(asset: AssetId): SeriesCandidate[] {
  const u = UNIVERSE[asset]
  if (u.spotSource === 'fred') return [{ symbol: u.spot, source: 'fred' }, { symbol: u.spot, source: 'macro' }]
  const root = u.futures[0]?.root
  return root ? [{ symbol: u.spot, source: 'yahoo' }, { symbol: `${root}.c.0`, source: 'databento' }] : [{ symbol: u.spot, source: 'yahoo' }]
}

/** Candidate series per factor in preference order (none for the basis). The AUD cross is an EXTRA_HISTORY_SYMBOLS entry. */
const FACTOR_SERIES: Partial<Record<RiskFactor, SeriesCandidate[]>> = {
  corn: assetSeries('corn'),
  wheat: assetSeries('wheat'),
  soymeal: assetSeries('soymeal'),
  sugar: assetSeries('sugar'),
  barley: assetSeries('barley'),
  usdphp: [{ symbol: MACRO_SYMBOLS.usdphp, source: 'yahoo' }],
  audphp: [{ symbol: 'AUDPHP=X', source: 'yahoo' }],
}
const SERIES_FACTORS = RISK_FACTORS.filter((f) => FACTOR_SERIES[f] != null)

const seriesLabel = (c: SeriesCandidate): string => `${c.symbol} (${c.source === 'macro' ? 'macro_series' : c.source})`

/** A real YYYY-MM-DD with a month 01–12 (a malformed as-of would otherwise yield NaN months, never an error). */
function assertIsoDate(fn: string, asOf: string): void {
  if (!ISO_DATE_RE.test(asOf) || !MONTH_RE.test(asOf.slice(0, 7))) throw new Error(`${fn}: asOf must be an ISO date (YYYY-MM-DD with a month 01–12), got ${JSON.stringify(asOf)}`)
}

/** Shrinkage toward the default: half the weight below 60 observations, a quarter beyond. */
const lambda = (n: number): number => (n < 60 ? 0.5 : 0.25)
const blend = (sample: number, fallback: number, n: number): number => (1 - lambda(n)) * sample + lambda(n) * fallback

/** Last positive value per complete calendar month before `asOfMonth` (rows arrive ascending, so the last one wins). */
function monthEndLevels(c: SeriesCandidate, fromMonth: string, asOfMonth: string): Map<string, number> {
  const from = `${fromMonth}-01`
  const points = c.source === 'macro' ? readMacro(c.symbol, from).map((p) => ({ date: p.date, value: p.value })) : readDailyBars(c.symbol, { source: c.source, from }).map((b) => ({ date: b.date, value: b.close }))
  const levels = new Map<string, number>()
  for (const p of points) {
    const month = p.date.slice(0, 7)
    if (month < asOfMonth && Number.isFinite(p.value) && p.value > 0) levels.set(month, p.value)
  }
  return levels
}

/** Log change of each of the last `count` months before `asOfMonth`, keyed by month; a month whose predecessor is missing yields none. */
function monthlyLogChanges(levels: Map<string, number>, asOfMonth: string, count: number): Map<string, number> {
  const out = new Map<string, number>()
  for (let k = count; k >= 1; k--) {
    const month = addMonths(asOfMonth, -k)
    const cur = levels.get(month)
    const prev = levels.get(addMonths(month, -1))
    if (cur != null && prev != null) out.set(month, Math.log(cur / prev))
  }
  return out
}

function sampleVolAnnual(r: number[]): number {
  const n = r.length
  const mean = r.reduce((s, x) => s + x, 0) / n
  const variance = r.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (n - 1)
  return Math.sqrt(variance * 12)
}

/** Pearson correlation; 0 when either side is constant (no information, the default fills in). */
function pearson(x: number[], y: number[]): number {
  const n = x.length
  const mx = x.reduce((s, v) => s + v, 0) / n
  const my = y.reduce((s, v) => s + v, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) * (x[i] - mx)
    syy += (y[i] - my) * (y[i] - my)
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0
}

/**
 * Vols and correlations from the monthly log changes of the stored series (the fronts ZC=F / ZW=F
 * / ZM=F / SB=F in prices_daily or, failing them, the Databento continuous fronts ZC.c.0 …; the
 * barley cash series PBARLUSDM; PHP=X and AUDPHP=X) over the last `windowMonths` complete months
 * before `asOf`. Per factor the first candidate series with ≥ 24 observations contributes its
 * sample vol (×√12) and is named in `series`; a pair with ≥ 24 common months contributes its
 * sample correlation; both are shrunk toward the defaults and everything else keeps its default.
 * The matrix is made positive definite with choleskyShrunk (the shrinkage applied is reported).
 * Nothing is estimated on an empty store.
 */
export function estimateFactors(asOf: string, windowMonths = DEFAULT_WINDOW_MONTHS): FactorEstimate {
  assertIsoDate('estimateFactors', asOf)
  const window = Math.max(2, Math.floor(windowMonths))
  const asOfMonth = asOf.slice(0, 7)
  const fromMonth = addMonths(asOfMonth, -(window + 1))
  const returns = new Map<RiskFactor, Map<string, number>>()
  const series: Partial<Record<RiskFactor, string>> = {}
  for (const f of SERIES_FACTORS) {
    for (const c of FACTOR_SERIES[f]!) {
      const r = monthlyLogChanges(monthEndLevels(c, fromMonth, asOfMonth), asOfMonth, window)
      if (r.size < MIN_OBSERVATIONS) continue
      returns.set(f, r)
      series[f] = seriesLabel(c)
      break
    }
  }

  const vols = { ...DEFAULT_VOLS_ANNUAL }
  for (const [f, r] of returns) vols[f] = blend(sampleVolAnnual([...r.values()]), DEFAULT_VOLS_ANNUAL[f], r.size)

  let corr = copyMatrix(DEFAULT_CORR)
  for (let i = 0; i < NF; i++) {
    for (let j = i + 1; j < NF; j++) {
      const ri = returns.get(RISK_FACTORS[i])
      const rj = returns.get(RISK_FACTORS[j])
      if (!ri || !rj) continue
      const months = [...ri.keys()].filter((m) => rj.has(m))
      if (months.length < MIN_OBSERVATIONS) continue
      const rho = blend(
        pearson(
          months.map((m) => ri.get(m)!),
          months.map((m) => rj.get(m)!),
        ),
        DEFAULT_CORR[i][j],
        months.length,
      )
      corr[i][j] = rho
      corr[j][i] = rho
    }
  }
  const { shrinkage } = choleskyShrunk(corr)
  if (shrinkage > 0) corr = shrinkToIdentity(corr, shrinkage)

  const estimated = RISK_FACTORS.filter((f) => returns.has(f))
  const common = estimated.map((f) => new Set(returns.get(f)!.keys())).reduce<Set<string> | null>((acc, months) => (acc == null ? months : new Set([...acc].filter((m) => months.has(m)))), null)
  return {
    vols,
    corr,
    source: estimated.length === 0 ? 'default' : estimated.length === SERIES_FACTORS.length ? 'estimated' : 'mixed',
    n: common?.size ?? 0,
    windowMonths: window,
    estimated,
    series,
    pdShrinkage: shrinkage,
  }
}

// ---------------------------------------------------------------------------
// Cost-at-risk simulation
// ---------------------------------------------------------------------------

export interface RiskMonth {
  month: string
  /** Tonnes still to be bought at market (price, basis and FX risk). */
  openT: number
  /** Tonnes already price-protected: no price shock (FX shock only when `coveredFxLocked` is false). */
  coveredT: number
  /** Today's landed reference, USD/t, for the month's open tonnes; null = no price (the open tonnes are left out and reported). */
  referenceUsdT: number | null
  /** FOB basis over the future inside the reference, USD/t (shocked additively around its level). */
  basisUsdT: number
  /** The open tonnes' FX leg is locked (contract rate / PHP-priced): no FX shock, immune to the FX sensitivities. */
  fxLocked: boolean
  /** Locked cost of the covered tonnes, PHP/t (a PHP contract, or a USD contract at its locked rate); defaults to coveredUsdT, else today's reference, at the spot rate. */
  coveredPhpT?: number | null
  /** USD/t of the covered tonnes (a USD contract); defaults to coveredPhpT at the spot rate, else today's reference. */
  coveredUsdT?: number | null
  /**
   * The covered tonnes' FX leg is locked (default true: they cost coveredPhpT on every path). False =
   * a USD contract without a locked rate: they cost coveredUsdT × the simulated FX, so the usdphp
   * factor and the FX sensitivities reach them. The mark job derives it from Contract.currency and
   * fxRateLocked (false when the currency is USD and no rate is locked).
   */
  coveredFxLocked?: boolean
  /** Part of the reference that does not move with the price (freight, port charges, inland), USD/t; default 0. */
  fixedUsdT?: number | null
}

export interface RiskLine {
  commodity: ProcCommodityId
  months: RiskMonth[]
}

export interface RiskInput {
  /** ISO date; the as-of month is month 0 of the horizon. */
  asOf: string
  /** Months ahead simulated, inclusive (default 12, at most 24). */
  horizonMonths?: number
  lines: RiskLine[]
  /** The derivative book; approved and open hedges count (the hedge-accounted ones for margin only). */
  hedges: Hedge[]
  /**
   * Today's quote per commodity root (the universe unit: ¢/bu, $/st, ¢/lb) anchoring the derivative
   * book's MTM paths and notional; a root without a mark falls back to each hedge's trade price,
   * named in the EaR note. The FX leg is anchored at fx.usdPhp, so marks.USDPHP is never read.
   */
  marks?: Partial<Record<HedgeRoot, number>>
  /**
   * Pesos per dollar today. `audPhp` is accepted for AUD-priced lines but not consumed: the month
   * shape has no currency yet because AUD contracts stay in the USD exposure until the FX resolver
   * converts them (same deferral as the coverage ladder); the audphp factor is still estimated and
   * correlated so a future AUD month plugs in without a model change.
   */
  fx: { usdPhp: number; audPhp?: number | null }
  budgetPhp: number | null
  /** Default 10,000, at most 50,000. */
  paths?: number
  /** Default 20261108; taken as a 32-bit unsigned integer (mulberry32), reported as such. */
  seed?: number
  /** estimateFactors(asOf) from the mark job; the defaults when omitted. */
  factors?: FactorEstimate
  /**
   * Options program Stage 7: the underlying an option leg is priced off — its OWN contract's settle (ZCK27 for a May
   * collar), not the root's front mark; null falls back to the mark, then the hedge's trade price.
   */
  optionForwardQuote?: (h: Hedge) => number | null
}

/** Tonnes of a line-month left out of the simulation because they have no price. */
export interface RiskGap {
  commodity: ProcCommodityId
  month: string
  note: string
}

export interface CfarSimulation extends CfarResult {
  missing: RiskGap[]
  /** True when no priced open or covered tonnes fell inside the horizon: an empty state, not a zero. */
  empty: boolean
}

export const DEFAULT_SEED = 20261108
export const DEFAULT_PATHS = 10_000
export const MIN_PATHS = 100
export const MAX_PATHS = 50_000
export const MAX_HORIZON_MONTHS = 24
/** The earnings-at-risk horizon (one quarter), always simulated even when the cost horizon is shorter. */
const EAR_STEPS = 3
const COUNTED_HEDGE = new Set<Hedge['status']>(['approved', 'open'])
const INV_SQRT12 = 1 / Math.sqrt(12)

function num(name: string, v: number | null | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`risk: ${name} must be a finite number (got ${v})`)
  return v
}

function positive(name: string, v: number | null | undefined): number {
  const x = num(name, v)
  if (x <= 0) throw new Error(`risk: ${name} must be positive (got ${x})`)
  return x
}

/** How a line without a price gets one, by its price basis. */
function fixFor(commodity: ProcCommodityId): string {
  switch (PROC_COMMODITIES[commodity].priceBasis) {
    case 'futures':
      return 'run npm run data:yahoo'
    case 'contract':
      return 'run npm run macro:refresh (barley cash series) or record a contract price'
    case 'regulated':
      return 'record the SRA millsite price in proc_price_snapshots'
    default:
      return 'no reference price exists for this line (empty state)'
  }
}

/** One simulated line-month, pre-resolved for the path loop. */
interface Entry {
  line: number
  factor: number
  step: number
  openT: number
  coveredT: number
  /** The month has a reference price (its open tonnes are priced; "no cover" can re-price its covered tonnes). */
  hasRef: boolean
  /** The price-linked part of the reference: reference − basis − fixed legs (0 without a reference). */
  flatUsd: number
  basisUsd: number
  fixedUsd: number
  fxLocked: boolean
  coveredFxLocked: boolean
  /** Locked cost, PHP/t, of the covered tonnes (when coveredFxLocked). */
  coveredPhpT: number
  /** USD/t of the covered tonnes carried at the simulated FX (when not coveredFxLocked). */
  coveredUsdT: number
}

/** One counted hedge: ΔMTM (PHP) over the quarter = phpPerUnit × (factor level at step 3 − 1). */
interface HedgeEntry {
  factor: number
  phpPerUnit: number
  grossUsd: number
  /** Commodity root, null for an FX leg. */
  root: HedgeRoot | null
  /** No mark was given for the root: anchored at the hedge's trade price. */
  atTradePrice: boolean
}

/**
 * A counted option leg priced by its PAYOFF on each path (options program Stage 7), in the month it protects: the
 * tonnes the ladder counted at its delta are released from that month's covered tonnes to its open ones (bought at
 * the simulated price), and the leg adds its premium (paid by a bought leg, received by a sold one, PHP at today's
 * rate) less its payoff at the simulated futures price (owed by a sold leg), USD at the simulated FX. A bought call
 * therefore caps the month's cost at its strike plus premium on every path, instead of locking a delta's share of it.
 */
interface OptionEntry {
  line: number
  factor: number
  step: number
  /** +1 bought, −1 sold. */
  sign: number
  kind: 'call' | 'put'
  /** The leg's notional tonnes in the month (lots × lot tonnes × linked share). */
  tonnes: number
  /** Today's underlying (the root's mark, else the hedge's trade price) and the strike, USD/t. */
  forwardUsdT: number
  strikeUsdT: number
  premiumUsdT: number
}

interface Compiled {
  paths: number
  seed: number
  horizon: number
  /** Steps simulated: the horizon, or the EaR quarter when the horizon is shorter. */
  steps: number
  usdPhp: number
  commodities: ProcCommodityId[]
  entries: Entry[]
  options: OptionEntry[]
  hedges: HedgeEntry[]
  /** Counted hedges left out of the EaR because they are hedge-accounted. */
  designated: number
  missing: RiskGap[]
}

/** Approved and open hedges with positive lots: a non-finite or negative lots row is corrupt and throws, zero lots carry nothing. */
function countedHedges(hedges: Hedge[]): Hedge[] {
  return hedges.filter((h) => {
    if (!COUNTED_HEDGE.has(h.status)) return false
    const lots = num(`hedge ${h.id} lots`, h.lots)
    if (lots < 0) throw new Error(`risk: hedge ${h.id} lots must not be negative (got ${lots})`)
    return lots > 0
  })
}

function compileHedge(h: Hedge, usdPhp: number, marks: RiskInput['marks']): HedgeEntry {
  const sign = h.side === 'buy' ? 1 : -1
  const delta = num(`hedge ${h.id} delta`, h.delta)
  if (isFxHedge(h)) {
    const notional = num(`hedge ${h.id} notionalUsd`, h.notionalUsd)
    return { factor: USDPHP, phpPerUnit: sign * notional * delta * usdPhp, grossUsd: Math.abs(notional), root: null, atTradePrice: false }
  }
  const asset = HEDGE_ROOT_SPECS[h.root].asset
  if (asset == null) throw new Error(`risk: ${h.root} is an FX leg without an instrument prefix fx_`)
  const mark = marks?.[h.root]
  const quote = mark != null ? positive(`marks.${h.root}`, mark) : positive(`hedge ${h.id} price`, h.price)
  const priceUsdT = usdPerTonne(asset, quote)
  if (priceUsdT == null) throw new Error(`risk: ${h.root} has no tonne factor`)
  const notionalUsd = h.lots * lotTonnes(h.root) * priceUsdT
  return { factor: RISK_FACTORS.indexOf(factorOfAsset(asset)), phpPerUnit: sign * notionalUsd * delta * usdPhp, grossUsd: Math.abs(notionalUsd), root: h.root, atTradePrice: mark == null }
}

interface MonthContext {
  line: number
  factor: number
  step: number
  usdPhp: number
}

/**
 * One line-month resolved for the path loop. Each leg is kept only with its price: open tonnes
 * need the reference, covered tonnes a locked cost (given in PHP or USD) or, failing that, the
 * reference at the spot rate; the tonnes left out are reported as a gap. Basis and fixed legs
 * above the reference would invert the price shock, so they throw.
 */
function compileMonth(commodity: ProcCommodityId, m: RiskMonth, ctx: MonthContext): { entry: Entry | null; gap: RiskGap | null } {
  const at = `${commodity} ${m.month}`
  const openT = Math.max(0, num(`${at} openT`, m.openT))
  const coveredT = Math.max(0, num(`${at} coveredT`, m.coveredT))
  if (openT === 0 && coveredT === 0) return { entry: null, gap: null }
  const ref = m.referenceUsdT == null ? null : num(`${at} referenceUsdT`, m.referenceUsdT)
  const hasRef = ref != null
  const basisUsd = hasRef ? num(`${at} basisUsdT`, m.basisUsdT) : 0
  const fixedUsd = hasRef && m.fixedUsdT != null ? num(`${at} fixedUsdT`, m.fixedUsdT) : 0
  const flatUsd = hasRef ? ref - basisUsd - fixedUsd : 0
  if (flatUsd < 0) throw new Error(`risk: ${at}: basis + fixed legs (${basisUsd + fixedUsd}) exceed the reference (${ref})`)
  const givenPhp = m.coveredPhpT == null ? null : num(`${at} coveredPhpT`, m.coveredPhpT)
  const givenUsd = m.coveredUsdT == null ? null : num(`${at} coveredUsdT`, m.coveredUsdT)
  const coveredPhpT = givenPhp ?? (givenUsd != null ? givenUsd * ctx.usdPhp : hasRef ? ref * ctx.usdPhp : null)
  const coveredUsdT = givenUsd ?? (givenPhp != null ? givenPhp / ctx.usdPhp : ref)
  const keptOpen = hasRef ? openT : 0
  const keptCovered = coveredPhpT != null ? coveredT : 0
  const leftOut = openT - keptOpen + (coveredT - keptCovered)
  const gap = leftOut > 0 ? { commodity, month: m.month, note: `no reference price for ${at} (${leftOut} t left out): ${fixFor(commodity)}` } : null
  const entry =
    keptOpen > 0 || keptCovered > 0
      ? { line: ctx.line, factor: ctx.factor, step: ctx.step, openT: keptOpen, coveredT: keptCovered, hasRef, flatUsd, basisUsd, fixedUsd, fxLocked: m.fxLocked, coveredFxLocked: m.coveredFxLocked ?? true, coveredPhpT: coveredPhpT ?? 0, coveredUsdT: coveredUsdT ?? 0 }
      : null
  return { entry, gap }
}

function compile(input: RiskInput): Compiled {
  assertIsoDate('simulateCost', input.asOf)
  const usdPhp = positive('fx.usdPhp', input.fx.usdPhp)
  const horizon = Math.min(MAX_HORIZON_MONTHS, Math.max(1, Math.floor(num('horizonMonths', input.horizonMonths ?? 12))))
  const paths = Math.min(MAX_PATHS, Math.max(MIN_PATHS, Math.floor(num('paths', input.paths ?? DEFAULT_PATHS))))
  const seed = num('seed', input.seed ?? DEFAULT_SEED) >>> 0
  const asOfMonth = input.asOf.slice(0, 7)
  const commodities: ProcCommodityId[] = []
  const entries: Entry[] = []
  const missing: RiskGap[] = []
  for (const l of input.lines) {
    let line = commodities.indexOf(l.commodity)
    if (line < 0) line = commodities.push(l.commodity) - 1
    const factor = RISK_FACTORS.indexOf(factorOfLine(l.commodity))
    for (const m of l.months) {
      if (!isMonth(m.month)) throw new Error(`risk: ${l.commodity} month must be YYYY-MM, got ${JSON.stringify(m.month)}`)
      const step = monthsAhead(asOfMonth, m.month)
      if (step < 0 || step > horizon) continue
      const { entry, gap } = compileMonth(l.commodity, m, { line, factor, step, usdPhp })
      if (entry) entries.push(entry)
      if (gap) missing.push(gap)
    }
  }
  const counted = countedHedges(input.hedges)
  const hedges = counted.filter((h) => !h.hedgeAccounted).map((h) => compileHedge(h, usdPhp, input.marks))
  const options = compileOptions(counted, entries, commodities, asOfMonth, input.marks, input.optionForwardQuote)
  return { paths, seed, horizon, steps: Math.max(horizon, EAR_STEPS), usdPhp, commodities, entries, options, hedges, designated: counted.length - hedges.length, missing }
}

/** The counted option legs as payoff entries, their delta-counted tonnes released from the months' covered tonnes (OptionEntry). */
function compileOptions(counted: readonly Hedge[], entries: Entry[], commodities: readonly ProcCommodityId[], asOfMonth: string, marks: RiskInput['marks'], ownQuote?: RiskInput['optionForwardQuote']): OptionEntry[] {
  const out: OptionEntry[] = []
  for (const h of counted) {
    if ((h.instrument !== 'option_call' && h.instrument !== 'option_put') || h.strike == null || isFxHedge(h)) continue
    const line = commodities.indexOf(h.commodity)
    const asset = HEDGE_ROOT_SPECS[h.root].asset
    if (line < 0 || asset == null) continue
    const own = ownQuote?.(h) ?? null
    const mark = marks?.[h.root]
    const toUsdT = (q: number) => usdPerTonne(asset, q)
    const forwardUsdT = toUsdT(own != null && own > 0 ? own : mark != null && mark > 0 ? mark : h.price)
    const strikeUsdT = toUsdT(h.strike)
    const premiumUsdT = h.premium != null ? toUsdT(h.premium) : 0
    if (forwardUsdT == null || strikeUsdT == null || premiumUsdT == null) continue
    const sign = h.side === 'buy' ? 1 : -1
    for (const l of h.linkedMonths) {
      const step = monthsAhead(asOfMonth, l.month)
      const e = entries.find((x) => x.line === line && x.step === step)
      if (e == null || !e.hasRef || !(l.share > 0)) continue
      const tonnes = h.lots * lotTonnes(h.root) * l.share
      const released = Math.min(Math.max(0, sign * tonnes * h.delta), e.coveredT)
      e.coveredT -= released
      e.openT += released
      out.push({ line, factor: e.factor, step, sign, kind: h.instrument === 'option_call' ? 'call' : 'put', tonnes, forwardUsdT, strikeUsdT, premiumUsdT })
    }
  }
  return out
}

interface Scenario {
  vols: Float64Array
  /** Lower-triangular Cholesky factor, row-major NF × NF. */
  L: Float64Array
  /** Multiplier on the simulated FX level of unlocked legs (the FX ±10 % sensitivities). */
  fxShift: number
  /** Covered tonnes bought at market instead (the "no cover" sensitivity). */
  noCover: boolean
}

interface Run {
  total: Float64Array
  byLine: Float64Array[]
  mtm: Float64Array | null
}

const flatten = (m: number[][]): Float64Array => Float64Array.from(m.flat())

/** Independent standard normals for every (path, step, factor), from the seeded generator in that order. */
function drawNormals(c: Compiled): Float64Array {
  const rng = mulberry32(c.seed)
  const z = new Float64Array(c.paths * c.steps * NF)
  for (let i = 0; i < z.length; i++) z[i] = gaussian(rng)
  return z
}

/**
 * The path loop. Per path: NF correlated normals per step (the stored draws through the Cholesky
 * factor), cumulated into log walks (basis as a plain walk), then every entry's cost at its step
 * (open tonnes at the simulated price and FX, covered tonnes at their locked cost or at their USD
 * cost and the simulated FX; "no cover" buys the covered tonnes of a month with a reference at
 * market) and, when the book is non-empty, the quarterly MTM change of the derivatives.
 */
function runScenario(c: Compiled, s: Scenario, draws: Float64Array, detail: boolean): Run {
  const { paths, steps, usdPhp, entries, hedges } = c
  const walk = new Float64Array(NF)
  const level = new Float64Array((steps + 1) * NF)
  const sigStep = new Float64Array(NF)
  const drift = new Float64Array(NF)
  for (let f = 0; f < NF; f++) {
    sigStep[f] = s.vols[f] * INV_SQRT12
    drift[f] = (s.vols[f] * s.vols[f]) / 24
  }
  const total = new Float64Array(paths)
  const byLine = detail ? c.commodities.map(() => new Float64Array(paths)) : []
  const mtm = detail && hedges.length > 0 ? new Float64Array(paths) : null

  for (let p = 0; p < paths; p++) {
    walk.fill(0)
    for (let f = 0; f < NF; f++) level[f] = 1
    for (let k = 1; k <= steps; k++) {
      const z = (p * steps + k - 1) * NF
      const base = k * NF
      for (let f = 0; f < NF; f++) {
        let eps = 0
        for (let g = 0; g <= f; g++) eps += s.L[f * NF + g] * draws[z + g]
        walk[f] += sigStep[f] * eps
        level[base + f] = f === BASIS ? 1 + walk[f] : Math.exp(walk[f] - k * drift[f])
      }
    }
    let cost = 0
    for (const e of entries) {
      const at = e.step * NF
      const usd = e.flatUsd * level[at + e.factor] + e.basisUsd * Math.max(0, level[at + BASIS]) + e.fixedUsd
      const fxPhp = usdPhp * s.fxShift * level[at + USDPHP]
      const php = e.fxLocked ? usdPhp : fxPhp
      const covered = e.coveredFxLocked ? e.coveredT * e.coveredPhpT : e.coveredT * e.coveredUsdT * fxPhp
      const c0 = s.noCover && e.hasRef ? (e.openT + e.coveredT) * usd * php : e.openT * usd * php + covered
      cost += c0
      if (detail) byLine[e.line][p] += c0
    }
    // Options at their payoff (Stage 7); "no cover" buys every tonne at market without them.
    if (!s.noCover) {
      for (const o of c.options) {
        const at = o.step * NF
        const S = o.forwardUsdT * level[at + o.factor]
        const payoff = o.kind === 'call' ? Math.max(S - o.strikeUsdT, 0) : Math.max(o.strikeUsdT - S, 0)
        const c0 = o.sign * o.tonnes * (o.premiumUsdT * usdPhp - payoff * usdPhp * s.fxShift * level[at + USDPHP])
        cost += c0
        if (detail) byLine[o.line][p] += c0
      }
    }
    total[p] = cost
    if (mtm) {
      let change = 0
      for (const h of hedges) change += h.phpPerUnit * (level[EAR_STEPS * NF + h.factor] - 1)
      mtm[p] = change
    }
  }
  return { total, byLine, mtm }
}

const mean = (x: Float64Array): number => x.reduce((s, v) => s + v, 0) / x.length
const sorted = (x: Float64Array): Float64Array => Float64Array.from(x).sort()

function tail95(x: Float64Array): { expected: number; p05: number; p50: number; p95: number; cfar95: number } {
  const expected = mean(x)
  const s = sorted(x)
  const p95 = quantile(s, 0.95)
  return { expected, p05: quantile(s, 0.05), p50: quantile(s, 0.5), p95, cfar95: p95 - expected }
}

function gapsNote(missing: RiskGap[]): string {
  if (missing.length === 0) return ''
  const shown = missing.slice(0, 6).map((g) => `${g.commodity} ${g.month}`)
  const more = missing.length > shown.length ? ` and ${missing.length - shown.length} more` : ''
  const fixes = [...new Set(missing.map((g) => fixFor(g.commodity)))]
  return ` Excluded ${missing.length} line-month(s) without a reference price (${shown.join(', ')}${more}): ${fixes.join('; ')}.`
}

const uniqueRoots = (hedges: HedgeEntry[], atTradePrice: boolean): HedgeRoot[] => [...new Set(hedges.filter((h) => h.root != null && h.atTradePrice === atTradePrice).map((h) => h.root!))]

/** How the EaR legs are priced: commodity legs at the marks given (or the trade prices of the roots without one), FX legs on their notional. */
function legsNote(hedges: HedgeEntry[], usdPhp: number): string {
  const marked = uniqueRoots(hedges, false)
  const fallback = uniqueRoots(hedges, true)
  const fx = hedges.some((h) => h.root == null)
  const anchors = [marked.length ? `today's marks (${marked.join(', ')})` : '', fallback.length ? `the trade prices of the ${fallback.join(', ')} hedges (no mark given)` : ''].filter(Boolean)
  if (anchors.length === 0) return `FX legs on their USD notional at today's ${usdPhp} PHP/USD`
  return `commodity legs anchored at ${anchors.join(' and ')} and translated at today's ${usdPhp} PHP/USD${fx ? ', FX legs on their USD notional at that rate' : ''}`
}

/**
 * Cost-at-risk of the open and covered book over the horizon, in nominal pesos, from `paths`
 * correlated lognormal paths (see the header for the model). Returns the distribution of the
 * horizon cost (expected, P5/P50/P95, CFaR95 = P95 − expected), the probability of exceeding the
 * budget, the per-line contributions from the same paths (their CFaR95s do not add up to the
 * group's: diversification), the 95 % quarterly MTM swing of the non-hedge-accounted derivative
 * book anchored at today's marks (null without such hedges), five sensitivities re-run with the
 * same seed and the factor inputs. Deterministic for a given seed; tonnes without a price are left
 * out and reported in `missing`, and a book with nothing priced inside the horizon is `empty`.
 */
export function simulateCost(input: RiskInput): CfarSimulation {
  const c = compile(input)
  const factors = input.factors ?? defaultFactors()
  const vols = Float64Array.from(RISK_FACTORS.map((f) => num(`vols.${f}`, factors.vols[f])))
  const { L, shrinkage } = choleskyShrunk(factors.corr)
  const corr = shrinkage > 0 ? shrinkToIdentity(factors.corr, shrinkage) : copyMatrix(factors.corr)
  const base: Scenario = { vols, L: flatten(L), fxShift: 1, noCover: false }
  const draws = drawNormals(c)

  const run = runScenario(c, base, draws, true)
  const group = tail95(run.total)
  const budget = input.budgetPhp == null ? null : num('budgetPhp', input.budgetPhp)
  const cfar95Of = (s: Scenario): number => tail95(runScenario(c, s, draws, false).total).cfar95
  const sensitivities: CfarResult['sensitivities'] = [
    { label: 'Vols × 1.5', cfar95Php: cfar95Of({ ...base, vols: vols.map((v) => v * 1.5) }) },
    { label: 'Factors independent (corr → identity)', cfar95Php: cfar95Of({ ...base, L: flatten(identity(NF)) }) },
    { label: 'FX +10 %', cfar95Php: cfar95Of({ ...base, fxShift: 1.1 }) },
    { label: 'FX −10 %', cfar95Php: cfar95Of({ ...base, fxShift: 0.9 }) },
    { label: 'No cover', cfar95Php: cfar95Of({ ...base, noCover: true }) },
  ]

  const byCommodity = c.commodities.map((commodity, i) => {
    const t = tail95(run.byLine[i])
    return { commodity, expectedPhp: t.expected, cfar95Php: t.cfar95, openTonnes: c.entries.filter((e) => e.line === i).reduce((s, e) => s + e.openT, 0) }
  })

  const designatedNote = c.designated > 0 ? ` ${c.designated} hedge-accounted (designated) hedge(s) excluded: their effective MTM goes to OCI, not P&L.` : ''
  const earningsAtRisk =
    run.mtm == null
      ? null
      : {
          quarterlyMtmSwing95Php: quantile(sorted(run.mtm.map((v) => Math.abs(v))), 0.95),
          derivativeNotionalUsd: c.hedges.reduce((s, h) => s + h.grossUsd, 0),
          note: `Two-sided: 95th percentile of |quarterly MTM change| of the approved and open derivative book that is not hedge-accounted (P&L, not OCI) over the same paths; ${legsNote(c.hedges, c.usdPhp)}.${designatedNote}`,
        }

  const estimatedNote = factors.estimated.map((f) => (factors.series[f] ? `${f} from ${factors.series[f]}` : f)).join(', ')
  const correlationNote = factors.source === 'default' ? 'default correlations and vols' : `${factors.source} vols and correlations (${estimatedNote}; ${factors.n} monthly observations over ${factors.windowMonths} months, shrunk toward the defaults)`
  const pdNote = shrinkage > 0 ? ` Correlation matrix shrunk ${shrinkage.toFixed(2)} toward the identity to be positive definite.` : ''
  const empty = c.entries.length === 0
  const emptyNote = empty ? `Nothing to simulate: no priced open or covered tonnes inside the horizon${earningsAtRisk ? " (the derivative book's earnings-at-risk still runs)" : ''}. ` : ''
  const note =
    emptyNote +
    `Modeled: lognormal price and FX paths (monthly random walk centred on the reference curve, σ√(h/12) at h months), basis additive and proportional to its level, FX on USD-priced tonnes with an unlocked FX leg only, covered tonnes without a price shock at their locked cost${c.options.length ? `; ${c.options.length} option leg-month${c.options.length === 1 ? '' : 's'} at their payoff on each path (premium plus the market price less the payoff for a bought leg, the premium received less the payoff owed for a sold one), their delta-counted tonnes priced at market` : ''}; ${correlationNote}; nominal PHP. Ignores mean reversion and jumps (2012 drought, 2022 Black Sea): complement with the regime stress scenarios.` +
    pdNote +
    gapsNote(c.missing)

  return {
    asOf: input.asOf,
    horizonMonths: c.horizon,
    paths: c.paths,
    seed: c.seed,
    currency: 'PHP',
    expectedCostPhp: group.expected,
    p05Php: group.p05,
    p50Php: group.p50,
    p95Php: group.p95,
    cfar95Php: group.cfar95,
    cfar95Pct: group.expected > 0 ? group.cfar95 / group.expected : 0,
    budgetPhp: budget,
    budgetAtRisk: budget == null ? null : run.total.reduce((n, v) => n + (v > budget ? 1 : 0), 0) / c.paths,
    byCommodity,
    earningsAtRisk,
    sensitivities,
    inputs: { vols: { ...factors.vols }, corr, factors: [...RISK_FACTORS], source: factors.source, windowMonths: factors.windowMonths },
    modeled: true,
    note,
    missing: c.missing,
    empty,
  }
}

// ---------------------------------------------------------------------------
// Margin stress of the derivative book
// ---------------------------------------------------------------------------

/** 99 % one-tailed normal quantile × √(5 trading days): the stress move of a five-day margin call. */
const STRESS_Z = 2.33
const STRESS_DAYS = 5
const TRADING_DAYS = 252

/** How the exchange treats a counted hedge: futures and written options are margined, a bought option pays its premium, FX forwards and swaps are OTC. */
type MarginClass = 'futures' | 'long_option' | 'short_option' | 'otc'

function marginClass(h: Hedge): MarginClass {
  if (isFxHedge(h) || h.instrument === 'swap') return 'otc'
  if (h.instrument.startsWith('option')) return h.side === 'buy' ? 'long_option' : 'short_option'
  return 'futures'
}

export interface MarginStressRoot {
  root: HedgeRoot
  /** Margined lots: |net futures lots (buys − sells)| plus written option lots (bought options carry no margin). */
  lots: number
  /** Delta-weighted net exposure in lots, |Σ side × lots × delta| (futures at delta 1, options at their delta, bought ones included). */
  deltaLots: number
  /** Initial margin of the margined lots at the policy's modeled rate; null when the policy has no margin row for the root. */
  initialUsd: number | null
  /** Five-day 99 % adverse move on the delta-weighted net notional at the default annual vol (daily = annual / √252). */
  stressUsd: number
  note: string | null
}

export interface MarginStress {
  byRoot: MarginStressRoot[]
  /** Initial margin (where known) plus the stress move, USD and pesos. */
  totalUsd: number
  totalPhp: number
  /** totalUsd over the facility; null without a facility size. */
  facilityShare: number | null
  /** facilityShare above the policy's marginStressMaxOfFacility; null without a facility size. */
  breach: boolean | null
  modeled: true
  note: string
}

export interface MarginStressOptions {
  /** Committed margin facility, USD (none is known from the hub). */
  facilityUsd?: number | null
  /** Current quote per root (the universe unit) for the notional; defaults to the lots-weighted trade price. */
  priceByRoot?: Partial<Record<HedgeRoot, number>>
}

interface RootAccumulator {
  netFutures: number
  shortOptionLots: number
  deltaLots: number
  gross: number
  priceLots: number
}

/**
 * Margin stress of the exchange-traded book: per commodity root, the initial margin of the
 * margined lots (|net futures| plus written options; a bought option pays its premium and carries
 * no margin; no SPAN offsets) at the policy's modeled rate, and the five-day 99 % adverse move
 * (σ_daily × 2.33 × √5) on the delta-weighted net notional. FX forwards and swaps are OTC and carry
 * no exchange margin, so they are excluded and named in the note. Approved and open hedges count,
 * hedge-accounted ones included: the exchange calls margin regardless of accounting.
 */
export function marginStress(hedges: Hedge[], policy: ProcPolicy, fx: { usdPhp: number }, opts: MarginStressOptions = {}): MarginStress {
  const usdPhp = positive('fx.usdPhp', fx.usdPhp)
  const counted = countedHedges(hedges)
  const otc: Hedge[] = []
  const byRootMap = new Map<HedgeRoot, RootAccumulator>()
  for (const h of counted) {
    const cls = marginClass(h)
    if (cls === 'otc') {
      otc.push(h)
      continue
    }
    const acc = byRootMap.get(h.root) ?? { netFutures: 0, shortOptionLots: 0, deltaLots: 0, gross: 0, priceLots: 0 }
    const sign = h.side === 'buy' ? 1 : -1
    if (cls === 'futures') acc.netFutures += sign * h.lots
    else if (cls === 'short_option') acc.shortOptionLots += h.lots
    acc.deltaLots += sign * h.lots * num(`hedge ${h.id} delta`, h.delta)
    acc.gross += h.lots
    acc.priceLots += h.lots * positive(`hedge ${h.id} price`, h.price)
    byRootMap.set(h.root, acc)
  }
  const byRoot: MarginStressRoot[] = [...byRootMap.entries()].map(([root, acc]) => {
    const spec = HEDGE_ROOT_SPECS[root]
    const asset = spec.asset!
    const price = opts.priceByRoot?.[root] ?? acc.priceLots / acc.gross
    const priceUsdT = usdPerTonne(asset, positive(`${root} price`, price))
    if (priceUsdT == null) throw new Error(`risk: ${root} has no tonne factor`)
    const lots = Math.abs(acc.netFutures) + acc.shortOptionLots
    const deltaLots = Math.abs(acc.deltaLots)
    const sigmaDaily = DEFAULT_VOLS_ANNUAL[factorOfAsset(asset)] / Math.sqrt(TRADING_DAYS)
    const margin = policy.margins[root]
    return {
      root,
      lots,
      deltaLots,
      initialUsd: margin ? lots * margin.initialUsdPerLot : null,
      stressUsd: deltaLots * lotTonnes(root) * priceUsdT * sigmaDaily * STRESS_Z * Math.sqrt(STRESS_DAYS),
      note: margin ? `${margin.source} (as of ${margin.asOf})` : 'no initial margin in the policy for this root',
    }
  })
  const totalUsd = byRoot.reduce((s, r) => s + (r.initialUsd ?? 0) + r.stressUsd, 0)
  const facility = opts.facilityUsd == null ? null : num('facilityUsd', opts.facilityUsd)
  const facilityShare = facility != null && facility > 0 ? totalUsd / facility : null
  const otcNote = otc.length ? ` ${otc.length} OTC leg(s) excluded (${[...new Set(otc.map((h) => h.instrument))].join(', ')}): no exchange margin.` : ''
  const unknown = byRoot.filter((r) => r.initialUsd == null).map((r) => r.root)
  const unknownNote = unknown.length ? ` Initial margin unknown for ${unknown.join(', ')} (stress move only).` : ''
  return {
    byRoot,
    totalUsd,
    totalPhp: totalUsd * usdPhp,
    facilityShare,
    breach: facilityShare == null ? null : facilityShare > policy.hardRules.marginStressMaxOfFacility,
    modeled: true,
    note: `Modeled: initial margin at the policy's approximate exchange rates on the margined lots per root (|net futures| plus written options; bought options pay their premium and carry no margin; no SPAN offsets), plus a five-day 99 % adverse move (σ_daily = σ_annual / √252, × 2.33 × √5) on the delta-weighted net notional (futures at delta 1, options at their delta) at ${opts.priceByRoot ? 'the given marks' : 'the lots-weighted trade prices'}.${otcNote}${unknownNote}`,
  }
}
