// Single source of truth for the tradable universe. Every domain (portfolio,
// quant, macro, ML, markets) is parameterized by `AssetId` and reads its
// instruments, units, sessions and data sources from here. Adding an asset is
// a data change: extend `AssetId`, add a `UNIVERSE` entry, done.
import type { ModuleId } from './modules.js' // type-only: no runtime cycle (modules.ts imports UNIVERSE)

export type AssetId = 'gold' | 'silver' | 'platinum' | 'palladium' | 'copper' | 'btc' | 'corn' | 'wheat' | 'soymeal' | 'sugar' | 'barley'
export const ASSETS: readonly AssetId[] = ['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as const

export type AssetClass = 'precious' | 'industrial' | 'crypto' | 'grain' | 'soft'
export const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  precious: 'Precious metals',
  industrial: 'Industrial metals',
  crypto: 'Digital assets',
  grain: 'Grains & oilseeds',
  soft: 'Softs',
}

/**
 * Unit the price is quoted per (and the unit exposure is measured in).
 * `bu` bushel (CBOT grains, quoted in cents), `st` short ton (soybean meal), `t` metric tonne (cash series).
 */
export type PriceUnit = 'oz' | 'lb' | 'BTC' | 'bu' | 'st' | 't'

/** When the reference market trades. `globex`: CME Sun 18:00 – Fri 17:00 ET. `24x7`: continuous. */
export type TradingSession = 'globex' | '24x7'

export type InstrumentKind = 'etf' | 'future' | 'physical' | 'cash' | 'equity'

export type Exchange = 'COMEX' | 'NYMEX' | 'CME' | 'CBOT' | 'ICE'
const YAHOO_SUFFIX: Record<Exchange, string> = { COMEX: '.CMX', NYMEX: '.NYM', CME: '.CME', CBOT: '.CBT', ICE: '.NYB' }

/** Databento dataset a futures product's history comes from. */
export type DatabentoDataset = 'GLBX.MDP3' | 'IFUS.IMPACT'

export interface FuturesProduct {
  /** Root used across the app and by Databento (`<root>.FUT` parent symbology). */
  root: string
  name: string
  exchange: Exchange
  /** Databento dataset (CME Globex for CME/CBOT/NYMEX/COMEX, ICE Futures US for softs). */
  dataset: DatabentoDataset
  /** Yahoo continuous front-month symbol for live quotes. */
  yahoo: string
  /** Mirror the listed contract months from Yahoo (`<root><M><yy>.<suffix>`)? Default true; false for ICE products. */
  yahooMonths?: boolean
  /** Units of the underlying per contract (oz, lb, BTC, bu, st — see the asset's `priceUnit`). */
  contractSize: number
  /**
   * Dollars per 1.00 move in the QUOTED price unit. The ONLY dollar multiplier; never
   * hardcode 100/5000. Cents-quoted products (¢/bu, ¢/lb) have pointValue = contractSize/100.
   */
  pointValue: number
  /** Minimum price increment. */
  tickSize: number
  /** Liquid/active contract months (1-12). Serial months are ignored by curves and calendars. */
  activeMonths: number[]
  /** Months used for roll-clean seasonal pairs (defaults to `activeMonths`). */
  seasonalMonths?: number[]
  /** Cash-settled (no delivery / first notice): rolls key off last trade instead. */
  cashSettled: boolean
}

export interface PhysicalSpec {
  /** Unit holdings are counted in. */
  unit: 'oz' | 'BTC'
  /** `bullion`: bars/coins in a vault (fine oz, purity, serials). `custody`: a balance in a wallet/exchange account. */
  kind: 'bullion' | 'custody'
  /** Stable instrument id for the physical holding (e.g. XAU-PHYS). */
  instrumentId: string
}

export interface CotSpec {
  /** CFTC report family: disaggregated (commodities) or Traders in Financial Futures (financials, incl. bitcoin). */
  report: 'disagg' | 'tff'
  /** CFTC contract market code. */
  code: string
  /** Stable market key used in the cot tables and APIs. */
  market: string
}

/**
 * Cash-and-carry basis inputs: the asset's front CASH-SETTLED future against a
 * daily spot series, compared with a cash benchmark. Any asset with a spot
 * series and cash-settled futures can declare one; the quant engine then builds
 * the `<root>.basis` instrument (see `basisInstrumentId`).
 */
export interface CarryBasisSpec {
  /** Yahoo symbol of the spot series the future converges to (daily close, `prices_daily`). */
  spot: string
  /** Yahoo symbol of the cash benchmark, quoted in percent (e.g. `^IRX`, the 13-week T-bill). */
  rate: string
  /** Human name of the cash benchmark. */
  rateLabel: string
  /** Reference rate the futures settle to (named in caveats). */
  settlement: string
}

/** 13-week US T-bill discount yield (Yahoo, quoted in percent). */
export const TBILL_13W = '^IRX'

export interface AssetSpec {
  id: AssetId
  label: string
  /** Compact label for tickers and chips ("Au", "BTC"). */
  short: string
  assetClass: AssetClass
  /** Product module that owns the asset (shared/modules.ts); hidden when that module is off. */
  module: ModuleId
  /**
   * Reference price series (weekday bars; used for NAV, ML, correlations). A Yahoo
   * symbol by default; a FRED series id when `spotSource` is 'fred' (monthly cash price).
   */
  spot: string
  /** Where `spot` comes from. 'fred': a monthly cash series (no live quote, no daily history). */
  spotSource?: 'yahoo' | 'fred'
  /** Optional 24/7 display quote (e.g. BTC-USD) shown in tickers; never used for calculations. */
  displaySpot?: string
  priceUnit: PriceUnit
  /** Human price unit, e.g. "$/oz", "¢/bu". */
  unitLabel: string
  /** Decimals for prices of this asset. */
  displayDecimals: number
  session: TradingSession
  futures: FuturesProduct[]
  /** Physically backed / spot ETFs (holdings, premium/discount, flows) — or futures-based funds (see `etfBacking`). */
  etfs: string[]
  /** What the ETFs hold: physical metal/coins (default) or a strip of futures (Teucrium grain funds). */
  etfBacking?: 'physical' | 'futures'
  /** Miners/equity proxy ETF (beta proxy, not the asset). */
  miners?: string
  /** ETF used as the default benchmark for this asset; null when none is listed. */
  benchmarkEtf: string | null
  /** USD per metric tonne for a price of 1.00 in the quoted unit (procurement conversions); absent for non-commodities. */
  tonneFactor?: number
  /** How the fund can hold the asset directly; null when it cannot. */
  physical: PhysicalSpec | null
  cot: CotSpec | null
  /** Cash-and-carry basis (front cash-settled future vs spot); absent when the asset has none. */
  basis?: CarryBasisSpec
  /** CSS custom property holding this asset's chart colour. */
  colorVar: string
}

export const UNIVERSE: Record<AssetId, AssetSpec> = {
  gold: {
    id: 'gold',
    label: 'Gold',
    short: 'Au',
    assetClass: 'precious',
    module: 'fund',
    spot: 'GC=F',
    priceUnit: 'oz',
    unitLabel: '$/oz',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      { root: 'GC', name: 'COMEX Gold', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'GC=F', contractSize: 100, pointValue: 100, tickSize: 0.1, activeMonths: [2, 4, 6, 8, 10, 12], cashSettled: false },
      { root: 'MGC', name: 'COMEX Micro Gold', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'MGC=F', contractSize: 10, pointValue: 10, tickSize: 0.1, activeMonths: [2, 4, 6, 8, 10, 12], cashSettled: false },
    ],
    etfs: ['GLD', 'IAU', 'GLDM', 'SGOL', 'PHYS'],
    miners: 'GDX',
    benchmarkEtf: 'GLD',
    physical: { unit: 'oz', kind: 'bullion', instrumentId: 'XAU-PHYS' },
    cot: { report: 'disagg', code: '088691', market: 'GOLD' },
    colorVar: '--asset-gold',
  },
  silver: {
    id: 'silver',
    label: 'Silver',
    short: 'Ag',
    assetClass: 'precious',
    module: 'fund',
    spot: 'SI=F',
    priceUnit: 'oz',
    unitLabel: '$/oz',
    displayDecimals: 3,
    session: 'globex',
    futures: [
      { root: 'SI', name: 'COMEX Silver', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'SI=F', contractSize: 5000, pointValue: 5000, tickSize: 0.005, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
      { root: 'SIL', name: 'COMEX Micro Silver', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'SIL=F', contractSize: 1000, pointValue: 1000, tickSize: 0.005, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
    ],
    etfs: ['SLV', 'SIVR', 'PSLV'],
    miners: 'SILJ',
    benchmarkEtf: 'SLV',
    physical: { unit: 'oz', kind: 'bullion', instrumentId: 'XAG-PHYS' },
    cot: { report: 'disagg', code: '084691', market: 'SILVER' },
    colorVar: '--asset-silver',
  },
  platinum: {
    id: 'platinum',
    label: 'Platinum',
    short: 'Pt',
    assetClass: 'precious',
    module: 'fund',
    spot: 'PL=F',
    priceUnit: 'oz',
    unitLabel: '$/oz',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      // NYMEX platinum: 50 troy oz, $0.10 tick ($5); liquid cycle Jan/Apr/Jul/Oct.
      { root: 'PL', name: 'NYMEX Platinum', exchange: 'NYMEX', dataset: 'GLBX.MDP3', yahoo: 'PL=F', contractSize: 50, pointValue: 50, tickSize: 0.1, activeMonths: [1, 4, 7, 10], cashSettled: false },
    ],
    etfs: ['PPLT'],
    // No dedicated PGM miners ETF exists (Sibanye-Stillwater is a single stock), so no miners proxy.
    benchmarkEtf: 'PPLT',
    physical: { unit: 'oz', kind: 'bullion', instrumentId: 'XPT-PHYS' },
    cot: { report: 'disagg', code: '076651', market: 'PLATINUM' },
    colorVar: '--asset-platinum',
  },
  palladium: {
    id: 'palladium',
    label: 'Palladium',
    short: 'Pd',
    assetClass: 'precious',
    module: 'fund',
    spot: 'PA=F',
    priceUnit: 'oz',
    unitLabel: '$/oz',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      // NYMEX palladium: 100 troy oz, $0.50 tick ($50); liquid cycle Mar/Jun/Sep/Dec.
      { root: 'PA', name: 'NYMEX Palladium', exchange: 'NYMEX', dataset: 'GLBX.MDP3', yahoo: 'PA=F', contractSize: 100, pointValue: 100, tickSize: 0.5, activeMonths: [3, 6, 9, 12], cashSettled: false },
    ],
    etfs: ['PALL'],
    benchmarkEtf: 'PALL',
    physical: { unit: 'oz', kind: 'bullion', instrumentId: 'XPD-PHYS' },
    cot: { report: 'disagg', code: '075651', market: 'PALLADIUM' },
    colorVar: '--asset-palladium',
  },
  copper: {
    id: 'copper',
    label: 'Copper',
    short: 'Cu',
    assetClass: 'industrial',
    module: 'fund',
    spot: 'HG=F',
    priceUnit: 'lb',
    unitLabel: '$/lb',
    displayDecimals: 4,
    session: 'globex',
    futures: [
      // COMEX copper: 25,000 lb, every month listed; liquidity sits in the quarterly cycle H/K/N/U/Z.
      { root: 'HG', name: 'COMEX Copper', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'HG=F', contractSize: 25000, pointValue: 25000, tickSize: 0.0005, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
      { root: 'MHG', name: 'COMEX Micro Copper', exchange: 'COMEX', dataset: 'GLBX.MDP3', yahoo: 'MHG=F', contractSize: 2500, pointValue: 2500, tickSize: 0.0005, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
    ],
    etfs: ['CPER'],
    miners: 'COPX',
    benchmarkEtf: 'CPER',
    physical: null,
    cot: { report: 'disagg', code: '085692', market: 'COPPER' },
    colorVar: '--asset-copper',
  },
  btc: {
    id: 'btc',
    label: 'Bitcoin',
    short: 'BTC',
    assetClass: 'crypto',
    module: 'fund',
    // Reference series: the CME front future (weekday bars keep NAV, ML and
    // 252-day conventions consistent with the other assets). Spot trades 24/7
    // and is shown on tickers via displaySpot only.
    spot: 'BTC=F',
    displaySpot: 'BTC-USD',
    priceUnit: 'BTC',
    unitLabel: '$/BTC',
    displayDecimals: 0,
    session: '24x7',
    futures: [
      // CME Bitcoin: cash-settled to the CME CF BRR, every calendar month listed, expires the last Friday.
      { root: 'BTC', name: 'CME Bitcoin', exchange: 'CME', dataset: 'GLBX.MDP3', yahoo: 'BTC=F', contractSize: 5, pointValue: 5, tickSize: 5, activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], seasonalMonths: [3, 6, 9, 12], cashSettled: true },
      { root: 'MBT', name: 'CME Micro Bitcoin', exchange: 'CME', dataset: 'GLBX.MDP3', yahoo: 'MBT=F', contractSize: 0.1, pointValue: 0.1, tickSize: 5, activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], seasonalMonths: [3, 6, 9, 12], cashSettled: true },
    ],
    etfs: ['IBIT', 'FBTC'],
    benchmarkEtf: 'IBIT',
    physical: { unit: 'BTC', kind: 'custody', instrumentId: 'BTC-SPOT' },
    cot: { report: 'tff', code: '133741', market: 'BTC' },
    basis: { spot: 'BTC-USD', rate: TBILL_13W, rateLabel: '13-week T-bill', settlement: 'CME CF Bitcoin Reference Rate' },
    colorVar: '--asset-bitcoin',
  },
  // ── Procurement module: grains and softs. CBOT grains are quoted in CENTS per
  // bushel (Yahoo and Databento alike), so pointValue = contractSize / 100 and
  // `tonneFactor` converts a quote to USD per metric tonne (¢/bu × 0.393683 for corn).
  corn: {
    id: 'corn',
    label: 'Corn',
    short: 'Corn',
    assetClass: 'grain',
    module: 'procurement',
    spot: 'ZC=F',
    priceUnit: 'bu',
    unitLabel: '¢/bu',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      // CBOT corn: 5,000 bu, ¼¢ tick ($12.50); liquid cycle Mar/May/Jul/Sep/Dec; physically delivered.
      { root: 'ZC', name: 'CBOT Corn', exchange: 'CBOT', dataset: 'GLBX.MDP3', yahoo: 'ZC=F', contractSize: 5000, pointValue: 50, tickSize: 0.25, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
    ],
    etfs: ['CORN'],
    etfBacking: 'futures',
    benchmarkEtf: 'CORN',
    tonneFactor: 0.393683,
    physical: null,
    cot: { report: 'disagg', code: '002602', market: 'CORN' },
    colorVar: '--asset-corn',
  },
  wheat: {
    id: 'wheat',
    label: 'Wheat',
    short: 'Wheat',
    assetClass: 'grain',
    module: 'procurement',
    spot: 'ZW=F',
    priceUnit: 'bu',
    unitLabel: '¢/bu',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      // CBOT soft red winter wheat: 5,000 bu, ¼¢ tick; Mar/May/Jul/Sep/Dec. KC hard red winter (KE)
      // is a different product, NOT a sizing mirror of ZW — it stays a history-only symbol (EXTRA_HISTORY_SYMBOLS).
      { root: 'ZW', name: 'CBOT SRW Wheat', exchange: 'CBOT', dataset: 'GLBX.MDP3', yahoo: 'ZW=F', contractSize: 5000, pointValue: 50, tickSize: 0.25, activeMonths: [3, 5, 7, 9, 12], cashSettled: false },
    ],
    etfs: ['WEAT'],
    etfBacking: 'futures',
    benchmarkEtf: 'WEAT',
    tonneFactor: 0.367437,
    physical: null,
    cot: { report: 'disagg', code: '001602', market: 'WHEAT_SRW' },
    colorVar: '--asset-wheat',
  },
  soymeal: {
    id: 'soymeal',
    label: 'Soybean meal',
    short: 'SBM',
    assetClass: 'grain',
    module: 'procurement',
    spot: 'ZM=F',
    priceUnit: 'st',
    unitLabel: '$/st',
    displayDecimals: 1,
    session: 'globex',
    futures: [
      // CBOT soybean meal: 100 short tons, $0.10 tick ($10); Jan/Mar/May/Jul/Aug/Sep/Oct/Dec; physically delivered.
      { root: 'ZM', name: 'CBOT Soybean Meal', exchange: 'CBOT', dataset: 'GLBX.MDP3', yahoo: 'ZM=F', contractSize: 100, pointValue: 100, tickSize: 0.1, activeMonths: [1, 3, 5, 7, 8, 9, 10, 12], cashSettled: false },
    ],
    // No soybean-meal fund is listed (SOYB tracks soybeans), so no ETF and no benchmark fund.
    etfs: [],
    benchmarkEtf: null,
    tonneFactor: 1.10231,
    physical: null,
    cot: { report: 'disagg', code: '026603', market: 'SOYMEAL' },
    colorVar: '--asset-soymeal',
  },
  sugar: {
    id: 'sugar',
    label: 'Sugar',
    short: 'Sugar',
    assetClass: 'soft',
    module: 'procurement',
    spot: 'SB=F',
    priceUnit: 'lb',
    unitLabel: '¢/lb',
    displayDecimals: 2,
    session: 'globex',
    futures: [
      // ICE Sugar No. 11 (raw, FOB): 112,000 lb, 0.01¢ tick ($11.20); Mar/May/Jul/Oct. ICE Futures US
      // history lives on IFUS.IMPACT (from 2018-12-23); Yahoo lists months as SBH27.NYB but they are not
      // mirrored by default (yahooMonths false) — the Quant Lab term structure comes from stored bars.
      { root: 'SB', name: 'ICE Sugar No. 11', exchange: 'ICE', dataset: 'IFUS.IMPACT', yahoo: 'SB=F', yahooMonths: false, contractSize: 112000, pointValue: 1120, tickSize: 0.01, activeMonths: [3, 5, 7, 10], cashSettled: false },
    ],
    etfs: ['CANE'],
    etfBacking: 'futures',
    benchmarkEtf: 'CANE',
    tonneFactor: 22.0462,
    physical: null,
    cot: { report: 'disagg', code: '080732', market: 'SUGAR' },
    colorVar: '--asset-sugar',
  },
  barley: {
    id: 'barley',
    label: 'Barley',
    short: 'Barley',
    assetClass: 'grain',
    module: 'procurement',
    // No listed futures anywhere liquid. The reference price is the IMF monthly cash
    // series on FRED: US No. 2 feed barley, Minneapolis, USD/t (regime break 2012-06;
    // a feed-barley price, never a malt price). Every page shows an explicit empty
    // state for curves, seasonals, technicals and live quotes.
    spot: 'PBARLUSDM',
    spotSource: 'fred',
    priceUnit: 't',
    unitLabel: '$/t',
    displayDecimals: 2,
    session: 'globex',
    futures: [],
    etfs: [],
    benchmarkEtf: null,
    tonneFactor: 1,
    physical: null,
    cot: null,
    colorVar: '--asset-barley',
  },
}

export function assetSpec(id: AssetId): AssetSpec {
  return UNIVERSE[id]
}

export function isAssetId(x: unknown): x is AssetId {
  return typeof x === 'string' && (ASSETS as readonly string[]).includes(x)
}

/** Parse an untrusted id (query param, localStorage), falling back to the first asset. */
export function parseAssetId(x: unknown, fallback: AssetId = ASSETS[0]): AssetId {
  return isAssetId(x) ? x : fallback
}

export function assetsInClass(cls: AssetClass): AssetId[] {
  return ASSETS.filter((a) => UNIVERSE[a].assetClass === cls)
}

/** Assets the fund can hold directly (vault bullion or custody balances). */
export function physicalAssets(): AssetId[] {
  return ASSETS.filter((a) => UNIVERSE[a].physical != null)
}

/** Every futures root across the universe (Databento parent symbology, contract tables). */
export function futuresRoots(): string[] {
  return ASSETS.flatMap((a) => UNIVERSE[a].futures.map((f) => f.root))
}

/**
 * Quant instrument id of an asset's cash-and-carry basis (`BTC.basis`), or null
 * when the asset declares no basis or its front future is physically settled.
 */
export function basisInstrumentId(id: AssetId): string | null {
  const s = UNIVERSE[id]
  const front = s.futures[0]
  return s.basis && front?.cashSettled ? `${front.root}.basis` : null
}

/** Assets with a cash-and-carry basis instrument. */
export function basisAssets(): AssetId[] {
  return ASSETS.filter((a) => basisInstrumentId(a) !== null)
}

/** Relative-value pairs the quant engine analyses. `ratio` = num/den; `spread` = num − hedge·den (vol-parity). */
export interface RelativeValuePair {
  /** Stable id used in instrument ids (`<id>.ratio`, `<id>.spread`) and the `pair` query param. */
  id: string
  /** URL/query key (kept for backward compatibility: 'gold-silver'). */
  key: string
  label: string
  numerator: AssetId
  denominator: AssetId
  /**
   * How the two legs are compared: raw quotes (default; both legs share a unit) or
   * USD per metric tonne (legs in different units, e.g. $/st vs ¢/bu). See `pairScale`.
   */
  basis?: 'quote' | 'usdPerTonne'
}

export const RELATIVE_VALUE_PAIRS: RelativeValuePair[] = [
  { id: 'GS', key: 'gold-silver', label: 'Gold / silver', numerator: 'gold', denominator: 'silver' },
  // Gold over platinum: historically near 1 or below; a high ratio means platinum is cheap vs gold.
  { id: 'GP', key: 'gold-platinum', label: 'Gold / platinum', numerator: 'gold', denominator: 'platinum' },
  // Palladium over platinum: the autocatalyst substitution trade (gasoline vs diesel loadings).
  { id: 'DP', key: 'palladium-platinum', label: 'Palladium / platinum', numerator: 'palladium', denominator: 'platinum' },
  // Copper over gold: the classic growth-vs-fear gauge (cyclical demand vs haven demand).
  { id: 'CG', key: 'copper-gold', label: 'Copper / gold', numerator: 'copper', denominator: 'gold' },
  // Bitcoin priced in ounces of gold: the "digital vs physical store of value" gauge.
  { id: 'BG', key: 'btc-gold', label: 'Bitcoin / gold', numerator: 'btc', denominator: 'gold' },
  // Wheat over corn (both ¢/bu): feed substitution — wheat displaces corn in rations as the ratio falls toward ~1.1.
  { id: 'WC', key: 'wheat-corn', label: 'Wheat / corn', numerator: 'wheat', denominator: 'corn' },
  // Soybean meal over corn on a USD/t basis: the protein-vs-energy price of a ration.
  { id: 'MC', key: 'soymeal-corn', label: 'Soybean meal / corn', numerator: 'soymeal', denominator: 'corn', basis: 'usdPerTonne' },
]

/** USD per metric tonne for a quote in the asset's unit; null when the asset has no tonne conversion. */
export function usdPerTonne(id: AssetId, price: number): number | null {
  const f = UNIVERSE[id].tonneFactor
  return f == null || !Number.isFinite(price) ? null : price * f
}

/** Per-leg multipliers of a pair: tonne factors when the pair is compared in USD/t, else 1/1. */
export function pairScale(p: RelativeValuePair): { num: number; den: number } {
  if (p.basis !== 'usdPerTonne') return { num: 1, den: 1 }
  return { num: UNIVERSE[p.numerator].tonneFactor ?? 1, den: UNIVERSE[p.denominator].tonneFactor ?? 1 }
}

/** Databento dataset of a futures root (CME Globex when unknown). */
export function datasetOfRoot(root: string): DatabentoDataset {
  return futuresProduct(root)?.dataset ?? 'GLBX.MDP3'
}

/** An asset priced only by a monthly cash series: no futures, no live quote, no daily history. */
export function isCashOnly(id: AssetId): boolean {
  const s = UNIVERSE[id]
  return s.futures.length === 0 && s.spotSource === 'fred'
}

/** Futures month codes (CME convention). */
export const MONTH_CODES = ['F', 'G', 'H', 'J', 'K', 'M', 'N', 'Q', 'U', 'V', 'X', 'Z'] as const

/** Yahoo symbol for a specific contract month, e.g. ('GC', 12, 2026) -> 'GCZ26.CMX'; ('BTC', 12, 2026) -> 'BTCZ26.CME'. */
export function yahooContractSymbol(root: string, month: number, year: number): string {
  const exchange = futuresProduct(root)?.exchange ?? 'COMEX'
  return `${root}${MONTH_CODES[month - 1]}${String(year).slice(-2)}${YAHOO_SUFFIX[exchange]}`
}

export function futuresProduct(root: string): FuturesProduct | undefined {
  for (const a of ASSETS) {
    const p = UNIVERSE[a].futures.find((f) => f.root === root)
    if (p) return p
  }
  return undefined
}

/** Asset owning a futures root. */
export function assetOfRoot(root: string): AssetId | undefined {
  return ASSETS.find((a) => UNIVERSE[a].futures.some((f) => f.root === root))
}

// A contract-month symbol: ROOT + month code + 2-digit year, optional exchange suffix (GCZ26, GCZ26.CMX).
const CONTRACT_RE = /^([A-Z]+)([FGHJKMNQUVXZ])(\d{2})(\.[A-Z]+)?$/

/**
 * Asset for any Yahoo/Databento symbol, matched EXACTLY: spot/display quotes,
 * ETFs, miners, continuous futures (GC=F) and contract months (GCZ26.CMX).
 * Prefix matching is deliberately avoided (PL would match PLTR, PA → PAAS).
 */
export function assetOfSymbol(symbol: string): AssetId | undefined {
  for (const a of ASSETS) {
    const s = UNIVERSE[a]
    if (s.spot === symbol || s.displaySpot === symbol || s.etfs.includes(symbol) || s.miners === symbol) return a
    if (s.futures.some((f) => f.yahoo === symbol || f.root === symbol)) return a
  }
  const m = CONTRACT_RE.exec(symbol)
  return m ? assetOfRoot(m[1]) : undefined
}


/** Market/macro reference symbols (Yahoo). */
export const MACRO_SYMBOLS = {
  dxy: 'DX-Y.NYB',
  us10y: '^TNX',
  vix: '^VIX',
  spx: 'SPY',
  tips: 'TIP',
  /** Philippine pesos per US dollar: the landed-cost currency of the procurement module. */
  usdphp: 'PHP=X',
} as const

/**
 * Yahoo symbols kept as daily history without being assets: KC hard red winter
 * wheat (the milling-wheat hedge complex), soybeans and soybean oil (crush
 * context for soybean meal), and the Australian dollar crosses (feed-wheat
 * currency driver). Never pulled from Databento; never in the asset picker.
 */
export const EXTRA_HISTORY_SYMBOLS: readonly string[] = ['KE=F', 'ZS=F', 'ZL=F', 'AUDPHP=X', 'AUDUSD=X']

export const TROY_OZ_PER_GRAM = 1 / 31.1034768
export const TROY_OZ_PER_KG = 1000 / 31.1034768
