/// <reference types="node" />
// Generator of src/features/procurement/__fixtures__/smc-demo.json: the demo payloads the
// Commodity Procurement pages render until the BFF (server/procurement/views.ts) exists, keyed by
// API path. Run from the repo root with `npm run proc:fixture`. Only the INPUTS are hand-written
// here: the requirement model (annual tonnes per line, the business-unit split, the seasonal
// indices, the scale priors and the research anchors), the demo book (suppliers, stock on hand,
// contracts with their fixations, hedges, approvals, audit events), the policy (DEFAULT_POLICY as
// version 1), the 2026-11-06 snapshot prices, the FX tick and forward strip, the regime flags, the
// forecast skill table and the purchase-price-variance matrix. Everything else is DERIVED by the
// hub engines so the fixture can never disagree with them:
//   - coverageLadder() / poolCoverage() build every served ladder month (the as-of month included);
//   - landedCost() builds every waterfall leg and origin row; freightUsdT() the freight derivation;
//   - black76Call() marks the option hedge and prices its delta; lotTonnes() sizes hedge tonnes;
//   - requiredTier() / allowedActions() stamp the approvals; validationStatus() every promotion gate;
//   - one seeded Monte Carlo over rng.ts (mulberry32 + Cholesky, seed 20261108, 2,000 correlated
//     lognormal paths, the futures curve as the expected path) yields the strategy CFaR block, the
//     per-line and group cost-at-risk, the earnings-at-risk of the derivative book and every
//     pOverBudget on one tonnage base: open tonnes × landed cost against open tonnes × budget;
//   - the committee report's six numbers, its exposure block and the coverage alerts are read off
//     the served ladders; one Diebold–Mariano p-value per (line, target, horizon) is copied to every
//     surface (skill grid, leaderboard, scorecard, evidence chips, calendar gate reasons).
// Deterministic by construction (no clock, no Math.random): running it twice yields a
// byte-identical file. The JSON is sorted by API path and written with 2-space indentation for the
// containers and one record per line (a cell, a contract, an approval: objects up to 1,000
// characters and arrays of primitives stay inline), numbers at 12 significant digits, so the file
// keeps under the 150 KB fixture budget; it refuses to write a file over that budget.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BUSINESS_UNITS,
  DEFAULT_COEFFICIENTS,
  DEFAULT_DOA,
  DEFAULT_HORIZON_BAND,
  DEFAULT_POLICY,
  FORECAST_METHODS,
  HEDGE_ROOT_SPECS,
  HORIZON_BUCKETS,
  MIN_SCORED_ORIGINS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  QUOTA_LINES,
  allowedActions,
  businessUnit,
  commoditiesForAsset,
  doaLimitPhp,
  lotTonnes,
  monthRange,
  monthsAhead,
  requiredTier,
  requirementBand,
  usdEquivalent,
  type ApprovalLadder,
  type BusinessUnitId,
  type Contract,
  type ContractStatus,
  type CoverageStatus,
  type Currency,
  type Derivation,
  type Fixation,
  type FreightRoute,
  type FxQuote,
  type Hedge,
  type HedgeRoot,
  type Incoterm,
  type Inventory,
  type LandedCostInput,
  type Origin,
  type Persona,
  type ProcCommodityId,
  type ProcMeta,
  type QuotaBucket,
  type ResolvedRequirement,
  type SourceConfidence,
  type SourceRef,
  type Supplier,
  type TariffApplied,
  type WaterfallKey,
  type WaterfallStep,
} from '../../shared/procurement.js'
import { UNIVERSE, usdPerTonne, type AssetId } from '../../shared/universe.js'
import type { Provenance } from '../../shared/api.js'
import { procSeries } from '../../shared/procurement/series.js'
import { coverageLadder, poolCoverage } from '../../shared/procurement/coverage.js'
import { freightUsdT, landedCost, stepsSumCheck } from '../../shared/procurement/landedCost.js'
import { black76Call, normCdf } from '../../shared/procurement/black76.js'
import { choleskyShrunk, correlatedNormals, mulberry32, quantile } from '../../shared/procurement/rng.js'
import { HORIZON_BUCKET_IDS, validationStatus, type FvaStep, type HorizonBucket, type LeaderboardRow, type ValidationStatus } from '../../shared/procurement/forecast.js'
import { SIGNAL_WEIGHTS, type EvidenceChip, type SignalKey, type StrategyBacktestResult } from '../../shared/procurement/strategy.js'
import type {
  ApprovalRow,
  AuditRow,
  BasisSeries,
  BookView,
  BridgeLeg,
  CfarSide,
  CoefficientView,
  CommitteeReportView,
  ContractRow,
  CoverageGapRow,
  DriverSeries,
  FanView,
  FxTile,
  HedgeRow,
  LadderView,
  LandedCostView,
  MtmRow,
  OriginComparisonRow,
  OutlookView,
  PpvComponent,
  ProcAlert,
  ProcOverview,
  ProcOverviewLine,
  ProcOverviewRow,
  RecommendationView,
  RegimeStrip,
  RequirementCell,
  RequirementsView,
  SkillCell,
  StrategyView,
  SupplierRow,
  WaterfallLeg,
} from '../../shared/procurement-views.js'

const OUT = fileURLToPath(new URL('../../src/features/procurement/__fixtures__/smc-demo.json', import.meta.url))
const SIZE_BUDGET_BYTES = 150 * 1024

// ── Constants ────────────────────────────────────────────────────────────────
const ASOF = '2026-11-06'
const ASOF_MONTH = '2026-11'
const SPOT = 63.143
const BUDGET_FX = 63.65
const FWD12 = 64.111
const AUDUSD = 0.655
const PERSONA: Persona = 'desk'
const STAMP = { persona: PERSONA, authenticated: false as const }
const DEMO = { db: 'data/demo.db', seeded: true }
const POLICY = DEFAULT_POLICY
const POLICY_VERSION = 1
const SEED = 20261108
const N_PATHS = 2000
const MONTHS12 = monthRange('2026-12', 12)
/** The requirement model spans the as-of month (ahead 0) and the twelve forward months. */
const MODEL_MONTHS = [ASOF_MONTH, ...MONTHS12]
/**
 * Served ladder horizon per line (months ahead of the as-of month, inclusive): corn to the Sep-2027
 * 'wait' month, feed wheat through Jan-2027 for the pool view, the rest the as-of month and December
 * (molasses the as-of month only). Ethanol has no model.
 */
const HORIZON: Record<ProcCommodityId, number | null> = { corn: 10, milling_wheat: 1, feed_wheat: 2, soymeal: 1, malt: 1, sugar: 1, molasses: 0, ethanol: null }
const LADDER_LINES = (Object.keys(HORIZON) as ProcCommodityId[]).filter((l) => HORIZON[l] != null)

const r0 = (x: number) => Math.round(x)
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100
const r3 = (x: number) => Math.round(x * 1000) / 1000
const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0)
const prov = (source: string, modeled = true, note?: string): Provenance => ({ source, asOf: ASOF, modeled, ...(note ? { note } : {}) })
const src = (name: string, url: string | null, date: string | null, note?: string): SourceRef => ({ name, url, date, ...(note ? { note } : {}) })
const coef = (id: string) => DEFAULT_COEFFICIENTS.find((c) => c.id === id)!
const calMonth = (m: string) => Number(m.slice(5, 7))
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortMonth = (m: string) => `${MONTH_SHORT[calMonth(m) - 1]}-${m.slice(0, 4)}`
const MONTH_CODES = ['F', 'G', 'H', 'J', 'K', 'M', 'N', 'Q', 'U', 'V', 'X', 'Z']
const contractCode = (root: HedgeRoot, month: string) => `${root}${MONTH_CODES[calMonth(month) - 1]}${month.slice(2, 4)}`
const fail = (msg: string): never => {
  throw new Error(msg)
}

// ── Snapshot prices (2026-11-06 settles) ─────────────────────────────────────
const ZC_SETTLES: Record<string, number> = { '2026-12': 434.25, '2027-03': 441.5, '2027-05': 450, '2027-07': 457.75, '2027-09': 454.5, '2027-12': 462 }
/** ZWH27 settle, ¢/bu: the underlying of the milling-wheat call. */
const ZW_H27 = 552
/** ZMN27 settle, $/st: the mark of the soybean-meal futures. */
const ZM_N27 = 300
/** Linear interpolation between the listed months, flat outside them. */
function interpQuote(quotes: Record<string, number>, month: string): number {
  const keys = Object.keys(quotes)
  const t = monthsAhead('2026-01', month)
  const before = keys.filter((k) => monthsAhead('2026-01', k) <= t).pop()
  const after = keys.find((k) => monthsAhead('2026-01', k) >= t)
  if (!before) return quotes[after!]
  if (!after || before === after) return quotes[before]
  const t0 = monthsAhead('2026-01', before)
  const t1 = monthsAhead('2026-01', after)
  return quotes[before] + ((quotes[after] - quotes[before]) * (t - t0)) / (t1 - t0)
}
const cornUsdT = (centsPerBu: number) => usdPerTonne('corn', centsPerBu) ?? fail('corn has no tonne factor')
const ZC_QUOTE: Record<string, number> = Object.fromEntries(MODEL_MONTHS.map((m) => [m, interpQuote(ZC_SETTLES, m)]))
/** The forward-month strip in USD/t (the fan's futures line), 2 decimals as a quoted input. */
const ZC_STRIP = MONTHS12.map((m) => r2(cornUsdT(ZC_QUOTE[m])))

// 12 monthly USD/PHP forward points: linear 1M → 12M with a small convex bump so the mean is 63.65 exactly.
const FWD_STRIP = Array.from({ length: 12 }, (_, i) => r3(63.171 + ((FWD12 - 63.171) * i) / 11 + (i > 0 && i < 11 ? 0.0108 : 0)))
const FWD_MEAN = r3(sum(FWD_STRIP) / 12)
if (FWD_MEAN !== BUDGET_FX) fail(`forward strip mean ${FWD_MEAN} ≠ ${BUDGET_FX}`)
const FX_SPOT: FxQuote = { currency: 'USD', toPhp: SPOT, usdPhp: SPOT, kind: 'spot', asOf: ASOF, source: 'BSP weighted average' }

// ── Requirement model (inputs) ───────────────────────────────────────────────
const ANNUAL: Record<ProcCommodityId, number | null> = { corn: 1_080_000, milling_wheat: 620_000, feed_wheat: 400_000, soymeal: 590_000, malt: 100_000, sugar: 60_000, molasses: 310_000, ethanol: null }
const SEASON: Partial<Record<ProcCommodityId, number[]>> = {
  corn: coef('feed_season').profile!,
  feed_wheat: coef('feed_season').profile!,
  soymeal: coef('feed_season').profile!,
  milling_wheat: coef('flour_season').profile!,
  malt: coef('malt_season').profile!,
  sugar: coef('sugar_season').profile!,
  molasses: coef('sugar_season').profile!,
}
const SCALE_PRIOR: Partial<Record<ProcCommodityId, { low: number; high: number; note: string }>> = {
  corn: { low: 760_000, high: 1_490_000, note: 'Feed 2.1–3.3 Mt × corn share 36–45 %' },
  milling_wheat: { low: 520_000, high: 700_000, note: 'BOI flour base ÷ extraction 0.72–0.76 × growth 1.0–1.3' },
  feed_wheat: { low: 300_000, high: 480_000, note: 'Feed 2.1–3.3 Mt × feed-wheat share 8–22 % (pool swing)' },
  soymeal: { low: 500_000, high: 690_000, note: 'Feed 2.1–3.3 Mt × SBM inclusion 19–25 %' },
  malt: { low: 85_000, high: 113_000, note: 'Beer 14.5–17.2 mhL × 5.0–6.5 kg/hL; WITS national malt imports 103.9–112.9 kt' },
  sugar: { low: 48_000, high: 75_000, note: 'Brewery, processed meats and spirits sweetener volumes' },
  molasses: { low: 250_000, high: 380_000, note: 'Ginebra absolute alcohol × own-distilled share ÷ 240–260 L/t' },
}
const BU_SHARE: Record<ProcCommodityId, { bu: BusinessUnitId; share: number }[]> = {
  corn: [
    { bu: 'bmeg', share: 0.75 },
    { bu: 'magnolia', share: 0.25 },
  ],
  feed_wheat: [{ bu: 'bmeg', share: 1 }],
  soymeal: [{ bu: 'bmeg', share: 1 }],
  milling_wheat: [{ bu: 'smmi', share: 1 }],
  malt: [{ bu: 'smb', share: 1 }],
  sugar: [{ bu: 'smb', share: 1 }],
  molasses: [{ bu: 'gsmi', share: 1 }],
  ethanol: [],
}
/** Client plan rows: the B-MEG group feed-mill turnaround, low case 25 % of P50 (every corn business unit, so the cell resolves to `plan`). */
const PLAN_MONTH = '2027-07'

function requirementCells(line: ProcCommodityId, months: string[]): RequirementCell[] {
  const annual = ANNUAL[line] ?? fail(`${line} has no requirement model`)
  const idx = SEASON[line] ?? fail(`${line} has no seasonal index`)
  const cells: RequirementCell[] = []
  for (const m of months) {
    const h = monthsAhead(ASOF_MONTH, m)
    for (const { bu, share } of BU_SHARE[line]) {
      const p50 = r0((annual / 12) * idx[calMonth(m) - 1] * share)
      const band = requirementBand(p50, h)
      const plan = line === 'corn' && m === PLAN_MONTH
      cells.push({ line, bu, month: m, p10: plan ? r0(0.25 * p50) : r0(band.p10), p50, p90: r0(band.p90), source: plan ? 'plan' : 'modeled', state: plan ? 'client' : 'modeled', derivationId: plan ? null : `req_${line}_12m` })
    }
  }
  return cells
}
const CELLS: Partial<Record<ProcCommodityId, RequirementCell[]>> = Object.fromEntries(LADDER_LINES.map((line) => [line, requirementCells(line, MODEL_MONTHS)]))
const resolvedRows = (line: ProcCommodityId): ResolvedRequirement[] =>
  CELLS[line]!.map((c) => ({ commodity: line, entityId: c.bu, month: c.month, p10: c.p10, p50: c.p50, p90: c.p90, sourceUsed: c.source, lineIds: [`req_${line}_${c.bu}_${c.month}`] }))

// ── Book inputs: suppliers, stock on hand, contracts (+ fixations), hedges ──
const SUPPLIER_INPUTS: (Supplier & { volumeShare12m: number; otif: number })[] = [
  { id: 'S-01', name: 'Gulf Grain Trading (US)', kind: 'trader', country: 'US', origins: ['US'], commodities: ['corn', 'milling_wheat', 'soymeal'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.41, otif: 0.94 },
  { id: 'S-02', name: 'Paranaguá Export SA (BR)', kind: 'trader', country: 'BR', origins: ['BR'], commodities: ['corn'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.12, otif: 0.9 },
  { id: 'S-03', name: 'Río Paraná Cereales (AR)', kind: 'trader', country: 'AR', origins: ['AR'], commodities: ['corn', 'soymeal'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.2, otif: 0.88 },
  { id: 'S-04', name: 'Southern Cross Grains (AU)', kind: 'trader', country: 'AU', origins: ['AU'], commodities: ['milling_wheat', 'feed_wheat'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.13, otif: 0.96 },
  { id: 'S-05', name: 'Isabela Corn Cooperative (PH)', kind: 'domestic', country: 'PH', origins: ['PH'], commodities: ['corn'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.01, otif: 0.8 },
  { id: 'S-06', name: 'Maltster A (EU)', kind: 'maltster', country: 'BE', origins: ['EU'], commodities: ['malt'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.08, otif: 0.98 },
  { id: 'S-07', name: 'Victoria Sugar Mill (PH)', kind: 'sugar', country: 'PH', origins: ['PH'], commodities: ['sugar', 'molasses'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.02, otif: 0.92 },
]
const supplierName = (id: string | null) => SUPPLIER_INPUTS.find((s) => s.id === id)?.name ?? null

const inv = (n: number, entityId: BusinessUnitId, commodity: ProcCommodityId, location: string, tonnes: number, avgCostPhpT: number): Inventory => ({ id: `DEMO-INV-${String(n).padStart(4, '0')}`, entityId, commodity, asOf: ASOF, location, tonnes, avgCostPhpT, source: 'DEMO seed', tag: 'DEMO' })
/** Stock on hand sized so every as-of month sits inside its corridor; malt holds exactly its Nov-2026 P10 (8,914 t), the cap the crop-year rule collides with. */
const INVENTORY: Inventory[] = [
  inv(1, 'bmeg', 'corn', 'Mariveles silo', 60_000, 20_850),
  inv(2, 'bmeg', 'corn', 'Cebu flat store', 30_000, 21_120),
  inv(3, 'smmi', 'milling_wheat', 'Mabini silo', 50_000, 23_400),
  inv(4, 'bmeg', 'soymeal', 'Mariveles warehouse', 48_000, 27_900),
  inv(5, 'bmeg', 'feed_wheat', 'Mariveles flat store', 33_000, 16_950),
  inv(6, 'smb', 'malt', 'Manila malt store', 8_914, 41_200),
]

type PriceSpec = { fixed: number; currency?: Currency } | { basis: number; root: HedgeRoot; month: string; fixedPct: number; fixedAt: number }
interface CtExtra {
  approvalId?: number
  vessel?: string
  quotaBucket?: QuotaBucket
  fxRateLocked?: number
}
/** A hub Contract plus the Fixation that records how much of a basis contract has its futures leg fixed. */
function ct(
  n: number,
  entityId: BusinessUnitId,
  commodity: ProcCommodityId,
  supplierId: string,
  origin: Origin,
  loadPort: string,
  dischargePort: string,
  incoterm: Incoterm,
  quantityT: number,
  deliveryMonth: string,
  ship: [string, string],
  price: PriceSpec,
  status: ContractStatus,
  extra: CtExtra = {},
): { contract: Contract; fixation: Fixation | null } {
  const id = `DEMO-CT-${String(n).padStart(4, '0')}`
  const createdAt = `2026-10-${String(n).padStart(2, '0')}T02:00:00Z`
  const basis = 'basis' in price
  const contract: Contract = {
    id,
    entityId,
    commodity,
    supplierId,
    origin,
    loadPort,
    dischargePort,
    incoterm,
    quantityT,
    tolerancePct: 0.05,
    shipmentStart: ship[0],
    shipmentEnd: ship[1],
    deliveryMonth,
    priceType: basis ? 'basis' : 'fixed',
    currency: basis ? 'USD' : (price.currency ?? 'USD'),
    fixedPrice: basis ? null : price.fixed,
    basis: basis ? price.basis : null,
    futuresRoot: basis ? price.root : null,
    futuresMonth: basis ? price.month : null,
    indexRef: null,
    fxRateLocked: extra.fxRateLocked ?? null,
    // Imported corn and sugar must state their quota bucket (hub contractInputSchema); a domestic (PH) row pays no tariff.
    quotaBucket: extra.quotaBucket ?? (QUOTA_LINES.includes(commodity) && origin !== 'PH' ? 'in' : 'na'),
    status,
    approvalId: extra.approvalId ?? null,
    vessel: extra.vessel ?? null,
    notes: null,
    tag: 'DEMO',
    createdAt,
    updatedAt: createdAt,
  }
  const fixation: Fixation | null =
    basis && price.fixedPct > 0
      ? { id: `DEMO-FX-${String(n).padStart(4, '0')}`, contractId: id, fixedAt: createdAt.slice(0, 10), tonnes: quantityT * price.fixedPct, futuresPrice: price.fixedAt, note: price.fixedPct < 1 ? `${Math.round(price.fixedPct * 100)} % fixed; the balance floats on ${contractCode(price.root, price.month)}` : null }
      : null
  return { contract, fixation }
}

const BOOK = [
  // corn (B-MEG, Magnolia, Monterey): Nov covered by stock, Dec by two cargoes, Jan short, Feb basis-fixed + futures, Jul the client's turnaround month
  ct(1, 'bmeg', 'corn', 'S-01', 'US', 'New Orleans', 'Mariveles', 'CFR', 35_000, '2026-12', ['2026-11-05', '2026-11-18'], { basis: 50, root: 'ZC', month: '2027-03', fixedPct: 1, fixedAt: 455.25 }, 'shipped', { vessel: 'MV Ocean Prime', fxRateLocked: 62.95 }),
  ct(2, 'bmeg', 'corn', 'S-02', 'BR', 'Paranaguá', 'Mariveles', 'CFR', 45_000, '2027-01', ['2026-11-25', '2026-12-10'], { fixed: 262 }, 'open'),
  ct(3, 'bmeg', 'corn', 'S-03', 'AR', 'Rosario', 'Cebu', 'CFR', 50_000, '2027-02', ['2026-12-15', '2027-01-05'], { basis: 40, root: 'ZC', month: '2027-03', fixedPct: 0.85, fixedAt: 448 }, 'open'),
  ct(4, 'bmeg', 'corn', 'S-01', 'US', 'New Orleans', 'Mariveles', 'CFR', 62_000, '2027-03', ['2027-01-20', '2027-02-05'], { basis: 48, root: 'ZC', month: '2027-05', fixedPct: 1, fixedAt: 452.5 }, 'approved'),
  ct(5, 'magnolia', 'corn', 'S-02', 'BR', 'Santos', 'Mariveles', 'CFR', 12_000, '2027-04', ['2027-02-20', '2027-03-05'], { fixed: 258.5 }, 'open'),
  ct(6, 'bmeg', 'corn', 'S-03', 'AR', 'Rosario', 'Mariveles', 'CFR', 44_000, '2027-05', ['2027-03-20', '2027-04-08'], { basis: 38, root: 'ZC', month: '2027-07', fixedPct: 1, fixedAt: 456 }, 'open'),
  ct(7, 'bmeg', 'corn', 'S-01', 'US', 'New Orleans', 'Cebu', 'CFR', 30_000, '2027-06', ['2027-04-20', '2027-05-06'], { fixed: 268 }, 'open'),
  ct(8, 'bmeg', 'corn', 'S-05', 'PH', 'Isabela', 'Mariveles', 'DAP', 9_000, '2027-07', ['2027-07-01', '2027-07-31'], { fixed: 17_500, currency: 'PHP' }, 'open'),
  ct(9, 'monterey', 'corn', 'S-01', 'US', 'New Orleans', 'Mariveles', 'CFR', 30_000, '2027-08', ['2027-06-20', '2027-07-06'], { fixed: 270.5 }, 'open'),
  ct(10, 'bmeg', 'corn', 'S-02', 'BR', 'Paranaguá', 'Mariveles', 'CFR', 15_000, '2027-09', ['2027-07-25', '2027-08-10'], { fixed: 266 }, 'open'),
  // DEMO-APR-0001: the 60 kt / US$14.2 M purchase routed to the CFO (submitted, not yet in cover)
  ct(11, 'bmeg', 'corn', 'S-01', 'US', 'New Orleans', 'Mariveles', 'FOB', 60_000, '2027-04', ['2027-03-15', '2027-04-10'], { basis: 59.5, root: 'ZC', month: '2027-05', fixedPct: 1, fixedAt: 450 }, 'submitted', { approvalId: 1 }),
  // milling wheat (SMMI): December in cover, the AU Apr-2027 cargo escalated
  ct(12, 'smmi', 'milling_wheat', 'S-01', 'US', 'Portland', 'Mabini', 'CFR', 48_000, '2026-12', ['2026-11-01', '2026-11-12'], { fixed: 298 }, 'open'),
  ct(13, 'smmi', 'milling_wheat', 'S-04', 'AU', 'Kwinana', 'Mabini', 'CFR', 25_000, '2027-04', ['2027-03-01', '2027-03-15'], { fixed: 445, currency: 'AUD' }, 'submitted', { approvalId: 3 }),
  // feed wheat (B-MEG, pool rule)
  ct(14, 'bmeg', 'feed_wheat', 'S-04', 'AU', 'Geelong', 'Mariveles', 'CFR', 30_000, '2026-12', ['2026-11-02', '2026-11-16'], { fixed: 252 }, 'open'),
  ct(15, 'bmeg', 'feed_wheat', 'S-04', 'AU', 'Geelong', 'Mariveles', 'CFR', 20_000, '2027-01', ['2026-12-02', '2026-12-16'], { fixed: 254 }, 'open'),
  // soybean meal (B-MEG)
  ct(16, 'bmeg', 'soymeal', 'S-01', 'US', 'New Orleans', 'Mariveles', 'CFR', 48_000, '2026-12', ['2026-10-28', '2026-11-10'], { fixed: 415 }, 'open'),
  ct(17, 'bmeg', 'soymeal', 'S-03', 'AR', 'Rosario', 'Mariveles', 'CFR', 11_000, '2027-03', ['2027-01-20', '2027-02-05'], { fixed: 420 }, 'approved', { approvalId: 4 }),
  // malt (SMB crop-year call-offs)
  ct(18, 'smb', 'malt', 'S-06', 'EU', 'Antwerp', 'Manila', 'CIF', 7_900, '2026-12', ['2026-10-20', '2026-11-02'], { fixed: 618 }, 'open'),
  ct(19, 'smb', 'malt', 'S-06', 'EU', 'Antwerp', 'Manila', 'CIF', 7_900, '2027-01', ['2026-11-20', '2026-12-02'], { fixed: 618 }, 'open'),
  // sugar (SRA allocation, domestic)
  ct(20, 'smb', 'sugar', 'S-07', 'PH', 'Victorias', 'Manila', 'DAP', 4_000, '2026-12', ['2026-12-01', '2026-12-20'], { fixed: 62_000, currency: 'PHP' }, 'open'),
  // the second December corn cargo (Santos, afloat): keeps December inside its band once the stock on hand is consumed in November
  ct(21, 'bmeg', 'corn', 'S-02', 'BR', 'Santos', 'Mariveles', 'CFR', 52_000, '2026-12', ['2026-11-08', '2026-11-20'], { fixed: 259 }, 'shipped', { vessel: 'MV Santos Trader' }),
]
const CONTRACTS: Contract[] = BOOK.map((b) => b.contract)
const FIXATIONS: Fixation[] = BOOK.flatMap((b) => (b.fixation ? [b.fixation] : []))
const fixedTonnes = (c: Contract) => (c.priceType === 'fixed' ? c.quantityT : sum(FIXATIONS.filter((f) => f.contractId === c.id).map((f) => f.tonnes)))

/** Black-76 inputs of the milling-wheat call: ZWH27 at the snapshot, 60-day realised vol × the policy multiplier, 105 days to the 2027-02-19 expiry, 4 % rate. */
const OPTION = { F: ZW_H27, K: 600, sigma: 0.27 * POLICY.options.volMultiplier, T: 105 / 365, r: 0.04 }
const callDelta = (F: number, K: number, sigma: number, T: number, r: number): number => {
  const sT = sigma * Math.sqrt(T)
  return Math.exp(-r * T) * normCdf((Math.log(F / K) + 0.5 * sT * sT) / sT)
}
const OPTION_MARK = black76Call(OPTION.F, OPTION.K, OPTION.sigma, OPTION.T, OPTION.r)
const OPTION_DELTA = callDelta(OPTION.F, OPTION.K, OPTION.sigma, OPTION.T, OPTION.r)

const HEDGE_BASE = { counterparty: 'SMC Treasury', closePrice: null, closeDate: null, executedVia: 'SMC' as const, hedgeAccounted: false, docThresholdMet: null, ndfNoPreterminate: true, notes: null, tag: 'DEMO' as const }
const HEDGE_INPUTS: Hedge[] = [
  { ...HEDGE_BASE, id: 'DEMO-HG-0001', entityId: 'bmeg', commodity: 'corn', instrument: 'futures', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: 150, notionalUsd: null, price: 455.25, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: '2026-10-21', linkedMonths: [{ month: '2027-02', share: 1 }], status: 'open', approvalId: null },
  { ...HEDGE_BASE, id: 'DEMO-HG-0002', entityId: 'bmeg', commodity: 'soymeal', instrument: 'futures', root: 'ZM', contractMonth: '2027-07', side: 'buy', lots: 150, notionalUsd: null, price: 296.5, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: '2026-11-03', linkedMonths: [{ month: '2027-04', share: 0.5 }, { month: '2027-05', share: 0.5 }], status: 'open', approvalId: 2 },
  { ...HEDGE_BASE, id: 'DEMO-HG-0003', entityId: 'smmi', commodity: 'milling_wheat', instrument: 'option_call', root: 'ZW', contractMonth: '2027-03', side: 'buy', lots: 100, notionalUsd: null, price: 560, strike: 600, premium: 22.5, delta: OPTION_DELTA, deltaSource: 'black76', tradeDate: '2026-09-15', linkedMonths: [{ month: '2027-03', share: 1 }], status: 'open', approvalId: null },
  { ...HEDGE_BASE, id: 'DEMO-HG-0004', entityId: 'bmeg', commodity: 'corn', instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2027-05', side: 'buy', lots: 1, notionalUsd: 10_000_000, price: 63.611, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: ASOF, linkedMonths: [{ month: '2027-05', share: 1 }], status: 'draft', approvalId: 6, docThresholdMet: true },
]
/** Snapshot marks per hedge: the futures settle, the Black-76 premium of the call, nothing for the draft forward. */
const MARK: Record<string, number | null> = { 'DEMO-HG-0001': ZC_SETTLES['2027-03'], 'DEMO-HG-0002': ZM_N27, 'DEMO-HG-0003': OPTION_MARK, 'DEMO-HG-0004': null }
/** Mark of the underlying (quote unit) for notional sizing: the call's underlying is the ZWH27 future, not its premium. */
const UNDERLYING_MARK: Record<string, number> = { 'DEMO-HG-0001': ZC_SETTLES['2027-03'], 'DEMO-HG-0002': ZM_N27, 'DEMO-HG-0003': ZW_H27 }

// ── Landed cost (inputs → landedCost()) ──────────────────────────────────────
const BASIS_CORN = POLICY.defaultBasis.corn ?? fail('no corn basis in the policy')
const FOB_FUT = cornUsdT(ZC_SETTLES['2027-03'])
const BUDGET_CORN = 21_400
/** USD Gulf → Japan grain freight, USDA AMS, October 2026 (USD/t): the proxy every Atlantic route scales. */
const FRT_GULF_JAPAN_OCT = 76
const route = (id: string, origin: Origin, originLabel: string, o: Partial<FreightRoute>): FreightRoute => ({
  id,
  origin,
  originLabel,
  dischargePort: 'Mariveles',
  proxySeries: null,
  distanceFactor: 1,
  parcelPremiumUsdT: 0,
  bunkerBeta: null,
  fixedUsdT: null,
  lowUsdT: null,
  highUsdT: null,
  vesselClass: 'Panamax',
  asOf: '2026-10-31',
  confidence: 'medium',
  note: null,
  ...o,
})
const ROUTE_US = route('FRT-US-GULF-MNL', 'US', 'US Gulf', { proxySeries: 'FRT_GULF_JAPAN', distanceFactor: 1.1, parcelPremiumUsdT: 4, lowUsdT: 80, highUsdT: 96, note: 'Proxy route × distance factor + parcel premium (Modeled)' })
const ROUTE_BR = route('FRT-BR-PNG-MNL', 'BR', 'Paranaguá / Santos', { proxySeries: 'FRT_GULF_JAPAN', distanceFactor: 1.15, parcelPremiumUsdT: 4.6 })
const ROUTE_AR = route('FRT-AR-UPR-MNL', 'AR', 'Up-River / Rosario', { proxySeries: 'FRT_GULF_JAPAN', distanceFactor: 1.2, parcelPremiumUsdT: 4.3 })
const ROUTE_MM = route('FRT-MM-YGN-MNL', 'MM', 'Yangon', { fixedUsdT: 38, vesselClass: 'Supramax', confidence: 'low' })
const ROUTE_VN = route('FRT-VN-HCM-MNL', 'VN', 'Ho Chi Minh', { fixedUsdT: 36, vesselClass: 'Supramax', confidence: 'low' })
const freightOf = (r: FreightRoute): number => freightUsdT(r, FRT_GULF_JAPAN_OCT).value ?? fail(`route ${r.id} has no freight estimate`)
const FREIGHT_US = freightUsdT(ROUTE_US, FRT_GULF_JAPAN_OCT)
const FREIGHT_US_VALUE = FREIGHT_US.value ?? fail('US Gulf route has no freight estimate')

const TARIFF_MFN_IN: TariffApplied = { ratePct: 5, regime: 'MFN', quotaBucket: 'in', source: 'EO 62 corn schedule, in-quota 5 % (MAV 500 kt for 2026 under EO 129); Tariff Commission', validTo: '2028-12-31' }
const TARIFF_ATIGA: TariffApplied = { ratePct: 5, regime: 'ATIGA', quotaBucket: 'na', source: 'ATIGA schedule, corn (ASEAN sensitive list) — unverified', validTo: null }
const LANDED_PARAMS = { insurancePct: 0.003, portDuesUsdT: 0.45, wharfagePhpT: 18.325, handlingPhpT: 420, brokeragePhpT: 85, sraFeePhpT: 0, shrinkPct: 0.005, inlandPhpT: 350, financeDays: 45, financeRate: 0.075, demurrageExpPhpT: 60 }
const VAT_CORN = { exempt: true, creditable: businessUnit('bmeg').vatCreditable, note: 'Exempt: agricultural product in its original state (NIRC s.109(1)(A))' }
const IMPORT_MODELED: WaterfallKey[] = ['freight', 'insurance', 'port_dues', 'handling', 'brokerage', 'shrink', 'demurrage', 'inland', 'finance']
const cornImport = (fobUsdT: number, freight: number, tariff: TariffApplied, extraModeled: WaterfallKey[] = []): LandedCostInput => ({
  commodity: 'corn',
  route: 'import',
  price: { basis: 'fob', value: fobUsdT, currency: 'USD' },
  freightUsdT: freight,
  fx: FX_SPOT,
  tariff,
  ...LANDED_PARAMS,
  vat: VAT_CORN,
  domestic: null,
  modeledKeys: [...extraModeled, ...IMPORT_MODELED],
})
const CORN_DOMESTIC: LandedCostInput = {
  commodity: 'corn',
  route: 'domestic',
  price: null,
  freightUsdT: null,
  fx: FX_SPOT,
  tariff: null,
  ...LANDED_PARAMS,
  vat: { exempt: true, creditable: VAT_CORN.creditable, note: 'Domestic corn in its original state: VAT-exempt' },
  // PSA yellow corn farmgate ₱17.20/kg (Sep-2026), drying to 14 % moisture, inland from Isabela
  domestic: { millsitePhpT: 17_200, premiumPhpT: 700, inlandPhpT: 400, vatExempt: true },
  modeledKeys: ['millsite', 'premium', 'inland'],
}
const ORIGIN_SPECS: { origin: Origin; input: LandedCostInput; confidence: SourceConfidence | null; unverified: boolean; note: string | null }[] = [
  { origin: 'US', input: cornImport(FOB_FUT + BASIS_CORN.US.usdT, FREIGHT_US_VALUE, TARIFF_MFN_IN), confidence: 'high', unverified: false, note: null },
  { origin: 'BR', input: cornImport(FOB_FUT + BASIS_CORN.BR.usdT, freightOf(ROUTE_BR), TARIFF_MFN_IN, ['contract_price']), confidence: 'high', unverified: false, note: 'Paranaguá basis modeled' },
  { origin: 'AR', input: cornImport(FOB_FUT + BASIS_CORN.AR.usdT, freightOf(ROUTE_AR), TARIFF_MFN_IN, ['contract_price']), confidence: 'high', unverified: false, note: 'Up-River basis modeled' },
  { origin: 'MM', input: cornImport(235, freightOf(ROUTE_MM), TARIFF_ATIGA, ['contract_price', 'duty']), confidence: 'low', unverified: true, note: 'ATIGA corn rate unverified (sensitive list); FOB is a cash-market estimate; aflatoxin and quality risk' },
  { origin: 'VN', input: cornImport(238, freightOf(ROUTE_VN), TARIFF_ATIGA, ['contract_price', 'duty']), confidence: 'low', unverified: true, note: 'ATIGA corn rate unverified (sensitive list); FOB is a cash-market estimate' },
  { origin: 'PH', input: CORN_DOMESTIC, confidence: null, unverified: false, note: 'PSA yellow corn farmgate ₱17.20/kg (Sep-2026) + drying to 14 % + inland; harvest windows Apr–May and Aug–Oct; import share 70 % (client override)' },
]
const ORIGIN_RESULTS = ORIGIN_SPECS.map((o) => ({ ...o, result: landedCost(o.input) }))
for (const o of ORIGIN_RESULTS) if (!stepsSumCheck(o.result)) fail(`${o.origin}: waterfall steps do not sum to the total`)
const US = ORIGIN_RESULTS[0].result
const BEST_LANDED = Math.min(...ORIGIN_RESULTS.map((o) => o.result.ddpMillPhpT))
const BY_ORIGIN: OriginComparisonRow[] = ORIGIN_RESULTS.map((o) => ({
  origin: o.origin,
  route: o.result.route,
  fobUsdT: o.result.fobUsdT,
  freightUsdT: o.input.freightUsdT,
  dutyPct: o.input.tariff?.ratePct ?? null,
  dutyRegime: o.input.tariff?.regime ?? null,
  dutyConfidence: o.confidence,
  landedPhpT: o.result.ddpMillPhpT,
  effectiveCostPhpT: o.result.effectiveCostPhpT,
  deltaVsBestPhpT: o.result.ddpMillPhpT - BEST_LANDED,
  modeledLegs: o.result.steps.filter((s) => s.modeled).map((s) => s.key),
  missing: o.result.missing,
  unverified: o.unverified,
  note: o.note,
}))
const AMS = src('USDA AMS Grain Transportation Report: US Gulf → Japan grain freight', 'https://agtransport.usda.gov/d/kuwq-7w23', '2026-10-31')
const FREIGHT_DERIVATION: Derivation = {
  id: 'freight_us_gulf_manila',
  label: 'Ocean freight, US Gulf → Manila (Panamax)',
  value: FREIGHT_US_VALUE,
  unit: 'USD/t',
  low: ROUTE_US.lowUsdT,
  high: ROUTE_US.highUsdT,
  formula: `${FREIGHT_US.note} = ${+FREIGHT_US_VALUE.toFixed(4)} USD/t (proxy route × distance factor + parcel premium)`,
  inputs: [
    { anchorId: 'frt_gulf_japan', label: `${procSeries('FRT_GULF_JAPAN')!.label}, Oct-2026`, value: FRT_GULF_JAPAN_OCT, unit: 'USD/t', source: src(procSeries('FRT_GULF_JAPAN')!.label, procSeries('FRT_GULF_JAPAN')!.url, '2026-10-31'), tier: 'B' },
    { anchorId: 'frt_distance_factor_manila', label: 'Distance factor, Manila over Japan', value: ROUTE_US.distanceFactor, unit: '×', source: src('Analyst estimate: route distance ratio, never below the proxy', null, '2026-10-31'), tier: 'C' },
    { anchorId: 'frt_parcel_premium', label: 'Parcel premium (smaller Philippine discharge parcels)', value: ROUTE_US.parcelPremiumUsdT, unit: 'USD/t', source: src('Analyst estimate', null, '2026-10-31'), tier: 'C' },
  ],
  sources: [AMS],
  confidence: 'C',
  askSmc: true,
  askSmcQuestion: 'Current CFR Manila freight quotes',
  override: null,
  scalePrior: null,
  horizonBand: null,
}
const LEG_SOURCES: Partial<Record<WaterfallKey, SourceRef>> = {
  contract_price: src('CBOT ZC settle 2026-11-06 + modeled Gulf basis', null, ASOF, `ZCH27 ${ZC_SETTLES['2027-03']}¢ × ${UNIVERSE.corn.tonneFactor} + $${BASIS_CORN.US.usdT}/t basis`),
  freight: AMS,
  duty: src('Tariff Commission (EO 62 corn schedule)', 'https://tariffcommission.gov.ph/', '2024-07-05'),
  wharfage: src('PPA tariff, bulk grains', 'https://www.ppa.com.ph/', '2025-01-01'),
}
const toLeg = (s: WaterfallStep): WaterfallLeg => ({ key: s.key, label: s.label, phpT: s.phpT, usdT: s.usdT, modeled: s.modeled, derivationId: s.key === 'freight' ? FREIGHT_DERIVATION.id : null, source: LEG_SOURCES[s.key] ?? null, note: s.note })
const LANDED_CORN: LandedCostView = {
  line: 'corn',
  entityId: 'bmeg',
  origin: 'US',
  origins: ORIGIN_SPECS.map((o) => o.origin),
  route: 'import',
  fxMode: 'spot',
  fx: FX_SPOT,
  budgetFxRate: BUDGET_FX,
  tariff: TARIFF_MFN_IN,
  legs: US.steps.map(toLeg),
  totalPhpT: US.ddpMillPhpT,
  effectiveCostPhpT: US.effectiveCostPhpT,
  vatCreditable: VAT_CORN.creditable,
  budgetPhpT: BUDGET_CORN,
  byOrigin: BY_ORIGIN,
}
const LANDED_CORN_PHP = US.ddpMillPhpT
/** Corn landed cost at each month's forward price (the curve is the expected path of the Monte Carlo). */
const CORN_LANDED_BY_MONTH: Record<string, number> = Object.fromEntries(MODEL_MONTHS.map((m) => [m, landedCost(cornImport(cornUsdT(ZC_QUOTE[m]) + BASIS_CORN.US.usdT, FREIGHT_US_VALUE, TARIFF_MFN_IN)).ddpMillPhpT]))
/** Landed and budget PHP/t of the other lines (modeled inputs; no waterfall is served for them). */
const LANDED_PHP: Record<ProcCommodityId, number | null> = { corn: LANDED_CORN_PHP, milling_wheat: 23_900, feed_wheat: 17_100, soymeal: 28_350, malt: 41_500, sugar: 63_200, molasses: 9_600, ethanol: null }
const BUDGET_PHP: Record<ProcCommodityId, number | null> = { corn: BUDGET_CORN, milling_wheat: 23_300, feed_wheat: 16_800, soymeal: 27_600, malt: 40_800, sugar: 61_500, molasses: 9_400, ethanol: null }
const LANDED_ORIGIN: Partial<Record<ProcCommodityId, Origin>> = { corn: 'US', milling_wheat: 'AU', feed_wheat: 'AU', soymeal: 'AR', malt: 'EU', sugar: 'PH', molasses: 'PH' }
const OTHER_MODELED_LEGS: WaterfallKey[] = ['freight', 'insurance', 'inland']
/** Reference CFR USD/t per line used to size the open FX exposure (corn from the strip; PHP-priced lines have none). */
const REF_CFR_USD: Partial<Record<ProcCommodityId, number>> = { milling_wheat: 305, feed_wheat: 253, soymeal: 416, malt: 618 }
const referenceUsdT = (line: ProcCommodityId): Record<string, number | null> =>
  Object.fromEntries(MODEL_MONTHS.map((m) => [m, line === 'corn' ? cornUsdT(ZC_QUOTE[m]) + BASIS_CORN.US.usdT + FREIGHT_US_VALUE : (REF_CFR_USD[line] ?? null)]))

// ── Coverage ladders (the engine over the book) ─────────────────────────────
function ladder(line: ProcCommodityId): LadderView {
  const cov = coverageLadder({
    asOf: ASOF,
    commodity: line,
    requirements: resolvedRows(line),
    contracts: CONTRACTS,
    fixations: FIXATIONS,
    hedges: HEDGE_INPUTS,
    inventory: INVENTORY,
    policy: POLICY,
    policyVersion: POLICY_VERSION,
    referenceUsdT: referenceUsdT(line),
    horizonMonths: HORIZON[line] ?? fail(`${line} has no served horizon`),
  })
  return { ...cov, asset: PROC_COMMODITIES[line].asset }
}
const LADDERS: LadderView[] = LADDER_LINES.map(ladder)
const ladderOf = (line: ProcCommodityId) => LADDERS.find((l) => l.commodity === line) ?? fail(`no ladder for ${line}`)
const CORN_LADDER = ladderOf('corn')
const cornCell = (month: string) => CORN_LADDER.cells.find((c) => c.month === month) ?? fail(`no corn cell ${month}`)
/** Species mix of the feed-energy pool (poultry / swine tonnes), a modeled input of the ME weighting. */
const SPECIES_MIX = { poultry: 0.6, swine: 0.4 }
/** The pool view covers the months every pool line serves (feed wheat's horizon), so no cell reads corn alone. */
const POOL_LADDERS = LADDERS.filter((l) => PROC_COMMODITIES[l.commodity].feedEnergyPool)
const POOL_MONTHS = POOL_LADDERS.map((l) => new Set(l.cells.map((c) => c.month))).reduce((acc, s) => new Set([...acc].filter((m) => s.has(m))))
const POOL = poolCoverage(
  POOL_LADDERS.map((l) => ({ commodity: l.commodity, ladder: { ...l, cells: l.cells.filter((c) => POOL_MONTHS.has(c.month)) } })),
  POLICY.substitution,
  SPECIES_MIX,
)

/** Worst status over a ladder: a breach beats a binding cap beats in band (distinct from the cell precedence, documented on ProcOverviewLine). */
const STATUS_RANK: Record<CoverageStatus, number> = { below_min: 5, above_max: 5, capped: 4, in_band: 2, no_band: 1, no_requirement: 0 }
const worstStatus = (statuses: CoverageStatus[]): CoverageStatus => statuses.reduce<CoverageStatus>((w, s) => (STATUS_RANK[s] > STATUS_RANK[w] ? s : w), 'no_requirement')

// ── Book rows (hub rows → view rows) ─────────────────────────────────────────
const quoteOf = (root: HedgeRoot, month: string): number => (root === 'ZC' ? interpQuote(ZC_SETTLES, month) : root === 'ZM' ? ZM_N27 : ZW_H27)
const quoteToUsdT = (root: HedgeRoot, quote: number): number => {
  const asset = HEDGE_ROOT_SPECS[root].asset ?? fail(`${root} is an FX leg`)
  return usdPerTonne(asset, quote) ?? fail(`${asset} has no tonne factor`)
}
/** USD/t of a contract: a fixed price in its currency, or the fixed futures leg plus basis with the unfixed share at the current strip. */
function contractUsdT(c: Contract): number {
  if (c.priceType === 'fixed') {
    const px = c.fixedPrice ?? fail(`${c.id} has no fixed price`)
    return c.currency === 'PHP' ? px / SPOT : c.currency === 'AUD' ? px * AUDUSD : px
  }
  const root = c.futuresRoot ?? fail(`${c.id} has no futures root`)
  const month = c.futuresMonth ?? fail(`${c.id} has no futures month`)
  const basis = c.basis ?? 0
  const fixations = FIXATIONS.filter((f) => f.contractId === c.id)
  const fixedT = sum(fixations.map((f) => f.tonnes))
  const fixedLeg = fixedT > 0 ? sum(fixations.map((f) => quoteToUsdT(root, f.futuresPrice) * f.tonnes)) / fixedT + basis : 0
  const current = quoteToUsdT(root, quoteOf(root, month)) + basis
  const pct = Math.min(1, fixedT / c.quantityT)
  return fixedLeg * pct + current * (1 - pct)
}
function contractPriceDetail(c: Contract): string {
  if (c.priceType === 'fixed') return `${c.currency === 'PHP' ? '₱' : c.currency === 'AUD' ? 'A$' : '$'}${c.fixedPrice!.toLocaleString('en-US')}/t ${c.incoterm} fixed`
  const root = c.futuresRoot!
  const unit = root === 'ZM' ? '$/st' : '¢/bu'
  const fixations = FIXATIONS.filter((f) => f.contractId === c.id)
  const pct = Math.round((100 * sum(fixations.map((f) => f.tonnes))) / c.quantityT)
  const at = fixations.length > 0 ? ` at ${fixations[0].futuresPrice} ${unit}` : ''
  return `${contractCode(root, c.futuresMonth!)} + $${c.basis}/t ${c.incoterm}, fixed ${pct} %${at}`
}
const CONTRACT_ROWS: ContractRow[] = CONTRACTS.map((c) => {
  const valueUsd = contractUsdT(c) * c.quantityT
  return {
    id: c.id,
    entityId: c.entityId,
    asset: PROC_COMMODITIES[c.commodity].asset,
    line: c.commodity,
    supplierId: c.supplierId,
    supplier: supplierName(c.supplierId),
    origin: c.origin,
    incoterm: c.incoterm,
    priceType: c.priceType,
    currency: c.currency,
    priceDetail: contractPriceDetail(c),
    volumeT: c.quantityT,
    shipFrom: c.shipmentStart,
    shipTo: c.shipmentEnd,
    deliveryMonth: c.deliveryMonth,
    status: c.status,
    fixedPct: fixedTonnes(c) / c.quantityT,
    valueUsd,
    valuePhp: c.currency === 'PHP' ? c.fixedPrice! * c.quantityT : valueUsd * SPOT,
    fxRateLocked: c.fxRateLocked,
    quotaBucket: c.quotaBucket,
    approvalId: c.approvalId,
    vessel: c.vessel,
    tag: c.tag,
  }
})

function hedgePriceDetail(h: Hedge): string {
  const spec = HEDGE_ROOT_SPECS[h.root]
  if (spec.kind === 'fx') return `USD/PHP ${h.contractMonth.slice(0, 7)} forward ${h.price} (notional $${(h.notionalUsd ?? 0).toLocaleString('en-US')})`
  const code = contractCode(h.root, h.contractMonth)
  if (h.instrument.startsWith('option')) return `${code} ${h.strike} ${h.instrument === 'option_call' ? 'call' : 'put'}, premium ${h.premium} ${spec.unitLabel} (${code} ${h.price} at trade)`
  return `${code} ${h.side} ${h.lots} lots at ${h.price} ${spec.unitLabel}`
}
/** Option rows carry entry and mark on the premium basis; futures on the price; MTM = (mark − entry) × pointValue × lots, signed by side. */
function hedgeRow(h: Hedge): HedgeRow {
  const spec = HEDGE_ROOT_SPECS[h.root]
  const fx = spec.kind === 'fx'
  const entry = h.instrument.startsWith('option') ? (h.premium ?? fail(`${h.id} has no premium`)) : h.price
  const mark = MARK[h.id] ?? null
  const mtmUsd = fx || mark == null ? null : (mark - entry) * spec.pointValue * h.lots * (h.side === 'buy' ? 1 : -1)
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
    tonnes: fx ? null : h.lots * lotTonnes(h.root) * h.delta,
    notionalUsd: h.notionalUsd,
    strike: h.strike,
    entry,
    premium: h.premium,
    mark,
    mtmUsd,
    mtmPhp: mtmUsd == null ? null : mtmUsd * SPOT,
    delta: h.delta,
    deltaSource: h.deltaSource,
    priceDetail: hedgePriceDetail(h),
    linkedMonths: h.linkedMonths,
    status: h.status,
    executedVia: h.executedVia,
    hedgeAccounted: h.hedgeAccounted,
    approvalId: h.approvalId,
    tag: h.tag,
  }
}
const HEDGE_ROWS: HedgeRow[] = HEDGE_INPUTS.map(hedgeRow)
const SUPPLIERS: SupplierRow[] = SUPPLIER_INPUTS.map((s) => ({ id: s.id, name: s.name, kind: s.kind, commodities: s.commodities, origins: s.origins, volumeShare12m: s.volumeShare12m, contracts: CONTRACTS.filter((c) => c.supplierId === s.id).length, otif: s.otif, accredited: s.accredited, sourceNote: s.sourceNote, tag: s.tag }))

// ── Monte Carlo: one run for the strategy CFaR, the per-line and group cost-at-risk, the EaR ──
const FACTORS = ['corn', 'wheat', 'soymeal', 'barley', 'sugar', 'fx'] as const
type Factor = (typeof FACTORS)[number]
/** Annualised lognormal vols (realised-vol proxies) and the correlation of the monthly log-returns (modeled inputs). */
const VOL: Record<Factor, number> = { corn: 0.25, wheat: 0.27, soymeal: 0.24, barley: 0.18, sugar: 0.28, fx: 0.06 }
const CORR: number[][] = [
  [1, 0.55, 0.45, 0.3, 0.2, -0.1],
  [0.55, 1, 0.4, 0.35, 0.2, -0.1],
  [0.45, 0.4, 1, 0.25, 0.15, -0.1],
  [0.3, 0.35, 0.25, 1, 0.1, -0.1],
  [0.2, 0.2, 0.15, 0.1, 1, -0.1],
  [-0.1, -0.1, -0.1, -0.1, -0.1, 1],
]
const FX_FACTOR = FACTORS.indexOf('fx')
const factorOf = (asset: AssetId | null): number => {
  const i = FACTORS.indexOf(asset as Factor)
  return i >= 0 ? i : fail(`no risk factor for ${asset}`)
}
interface McCell {
  line: ProcCommodityId
  h: number
  openT: number
  landedPhpT: number
  budgetPhpT: number
}
/** Open tonnes of every served ladder cell (P50 less price-protected), at the month's landed cost and the line's budget. */
const MC_CELLS: McCell[] = LADDERS.flatMap((l) =>
  l.cells
    .map((c) => ({ line: l.commodity, h: c.monthsAhead, openT: Math.max(0, c.r50 - c.priceProtectedT), landedPhpT: l.commodity === 'corn' ? CORN_LANDED_BY_MONTH[c.month] : (LANDED_PHP[l.commodity] ?? fail(`${l.commodity} has no landed cost`)), budgetPhpT: BUDGET_PHP[l.commodity] ?? fail(`${l.commodity} has no budget`) }))
    .filter((c) => c.openT > 0),
)
/** The layer recommendation: 12,000 t of Mar-2027 corn locked at today's CFR (USD legs fixed, FX still floating). */
const LOCK = { month: '2027-03', tonnes: 12_000 }
const LOCK_H = monthsAhead(ASOF_MONTH, LOCK.month)
/** Derivative book for the earnings-at-risk: notional USD × delta of every counted commodity hedge. */
const DERIV_BOOK = HEDGE_INPUTS.filter((h) => (h.status === 'open' || h.status === 'approved') && HEDGE_ROOT_SPECS[h.root].kind === 'commodity').map((h) => ({
  factor: factorOf(HEDGE_ROOT_SPECS[h.root].asset),
  notionalUsd: h.lots * lotTonnes(h.root) * quoteToUsdT(h.root, UNDERLYING_MARK[h.id] ?? fail(`${h.id} has no underlying mark`)),
  delta: h.delta,
  sign: h.side === 'buy' ? 1 : -1,
}))
interface McRun {
  byLine: Partial<Record<ProcCommodityId, number[]>>
  group: number[]
  cornAfter: number[]
  /** Quarterly MTM loss of the derivative book per path, PHP (positive = loss). */
  derivativeLossPhp: number[]
}
function simulate(): McRun {
  const { L } = choleskyShrunk(CORR)
  const rand = mulberry32(SEED)
  const H = Math.max(3, LOCK_H, ...MC_CELLS.map((c) => c.h))
  const dt = 1 / 12
  const byLine: Partial<Record<ProcCommodityId, number[]>> = {}
  const group: number[] = []
  const cornAfter: number[] = []
  const derivativeLossPhp: number[] = []
  const cornFactor = factorOf('corn')
  for (let p = 0; p < N_PATHS; p++) {
    // Log-levels of every factor per month ahead, driftless after the Itô correction so the curve stays the expected path.
    const X = FACTORS.map(() => new Array<number>(H + 1).fill(0))
    for (let h = 1; h <= H; h++) {
      const z = correlatedNormals(L, rand)
      FACTORS.forEach((f, i) => {
        X[i][h] = X[i][h - 1] + VOL[f] * Math.sqrt(dt) * z[i] - 0.5 * VOL[f] * VOL[f] * dt
      })
    }
    const lineCost: Partial<Record<ProcCommodityId, number>> = {}
    for (const c of MC_CELLS) {
      const f = factorOf(PROC_COMMODITIES[c.line].asset)
      lineCost[c.line] = (lineCost[c.line] ?? 0) + c.openT * c.landedPhpT * Math.exp(X[f][c.h] + X[FX_FACTOR][c.h])
    }
    let g = 0
    for (const line of LADDER_LINES) {
      const v = lineCost[line] ?? 0
      ;(byLine[line] ??= []).push(v)
      g += v
    }
    group.push(g)
    cornAfter.push((lineCost.corn ?? 0) - LOCK.tonnes * CORN_LANDED_BY_MONTH[LOCK.month] * (Math.exp(X[cornFactor][LOCK_H] + X[FX_FACTOR][LOCK_H]) - Math.exp(X[FX_FACTOR][LOCK_H])))
    let swingUsd = 0
    for (const d of DERIV_BOOK) swingUsd += d.notionalUsd * d.delta * d.sign * (Math.exp(X[d.factor][3]) - 1)
    derivativeLossPhp.push(-swingUsd * SPOT * Math.exp(X[FX_FACTOR][3]))
  }
  return { byLine, group, cornAfter, derivativeLossPhp }
}
const MC = simulate()
const cfarSide = (costs: number[], budgetPhp: number): CfarSide => {
  const sorted = [...costs].sort((a, b) => a - b)
  const expectedPhp = sum(sorted) / sorted.length
  const p95Php = quantile(sorted, 0.95)
  return { expectedPhp, p5Php: quantile(sorted, 0.05), p50Php: quantile(sorted, 0.5), p95Php, cfar95Php: p95Php - expectedPhp, pOverBudget: sorted.filter((c) => c > budgetPhp).length / sorted.length }
}
const mcBudget = (line: ProcCommodityId | null) => sum(MC_CELLS.filter((c) => line == null || c.line === line).map((c) => c.openT * c.budgetPhpT))
const mcOpenT = (line: ProcCommodityId) => sum(MC_CELLS.filter((c) => c.line === line).map((c) => c.openT))
const CFAR_LINE: Partial<Record<ProcCommodityId, CfarSide>> = Object.fromEntries(LADDER_LINES.filter((l) => MC.byLine[l]).map((l) => [l, cfarSide(MC.byLine[l]!, mcBudget(l))]))
const CFAR_GROUP = cfarSide(MC.group, mcBudget(null))
const CFAR_CORN_AFTER = cfarSide(MC.cornAfter, mcBudget('corn'))
const EAR95_PHP = quantile([...MC.derivativeLossPhp].sort((a, b) => a - b), 0.95)
const DERIV_NOTIONAL_USD = sum(DERIV_BOOK.map((d) => d.notionalUsd))
const OPEN_PHP = sum(MC_CELLS.map((c) => c.openT * c.landedPhpT))
const OPEN_T = sum(MC_CELLS.map((c) => c.openT))
const cfarOfAsset = (asset: AssetId) => sum(commoditiesForAsset(asset).map((l) => CFAR_LINE[l]?.cfar95Php ?? 0))

// ── Derivations ──────────────────────────────────────────────────────────────
const GAIN = src('USDA GAIN RP2025-0017, Grain and Feed Annual (Philippines), Table 10', 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Annual_Manila_Philippines_RP2025-0017.pdf', '2025-04-14')
const SMC_17Q = src('SMC SEC Form 17-Q, 1H-2026 (Animal Nutrition and Health segment)', 'https://www.sanmiguel.com.ph/', '2026-08-14')
const SMC_17A = src('SMC SEC Form 17-A FY2025 (feed-mill capacity)', 'https://www.sanmiguel.com.ph/', '2026-04-15')
const BOI = src('BOI income-tax-holiday registration, San Miguel Mills (flour base)', 'https://boi.gov.ph/', null, 'Basis year unstated')
const REQ_CORN: Derivation = {
  id: 'req_corn_12m',
  label: 'Yellow corn, 12-month requirement (all feed entities)',
  value: ANNUAL.corn!,
  unit: 't',
  low: SCALE_PRIOR.corn!.low,
  high: SCALE_PRIOR.corn!.high,
  formula: 'feed_total_mt × corn_share_feed = 2.7 Mt × 0.40 = 1,080,000 t; low/high from the scale prior (feed 2.1–3.3 Mt × share 0.36–0.45); months = annual ÷ 12 × feed_season index',
  inputs: [
    { anchorId: 'feed_total_mt', label: 'Total feed produced (commercial plus captive)', value: 2.7, unit: 'Mt', source: SMC_17Q, tier: 'C', coefficientId: 'feed_total_mt' },
    { anchorId: 'corn_share_feed', label: 'Corn share of feed', value: 0.4, unit: 'share', source: GAIN, tier: 'C', coefficientId: 'corn_share_feed' },
    { anchorId: 'mill_capacity_tph', label: 'Installed feed-mill capacity', value: 900, unit: 't/h', source: SMC_17A, tier: 'A' },
    { anchorId: 'anh_revenue_php_bn', label: 'ANH segment revenue, 1H-2026', value: 39.4, unit: '₱ bn', source: SMC_17Q, tier: 'A' },
  ],
  sources: [SMC_17Q, SMC_17A, GAIN],
  confidence: 'C',
  askSmc: true,
  askSmcQuestion: 'Commercial and captive feed tonnage by mill, and the corn inclusion by species',
  override: null,
  scalePrior: { low: SCALE_PRIOR.corn!.low, high: SCALE_PRIOR.corn!.high, unit: 't', note: SCALE_PRIOR.corn!.note },
  horizonBand: DEFAULT_HORIZON_BAND,
}
const BSP = src('BSP reference exchange rate bulletin (weighted average)', 'https://www.bsp.gov.ph/SitePages/Statistics/ExchangeRate.aspx', ASOF)
const FWD_SRC = src('Bank forward quotes (modeled)', null, ASOF)
const FX_BUDGET: Derivation = {
  id: 'fx_budget_rate',
  label: 'Budget USD/PHP (12-month forward-strip average)',
  value: BUDGET_FX,
  unit: '₱/$',
  low: FWD_STRIP[0],
  high: FWD12,
  formula: 'Mean of the 12 monthly USD/PHP forward points (1M 63.171 … 12M 64.111), rounded to 0.001',
  inputs: [
    { anchorId: 'usdphp_spot_bsp', label: 'BSP weighted-average spot', value: SPOT, unit: '₱/$', source: BSP, tier: 'A' },
    ...FWD_STRIP.map((v, i) => ({ anchorId: `fx_fwd_m${String(i + 1).padStart(2, '0')}`, label: `${i + 1}M forward`, value: v, unit: '₱/$', source: FWD_SRC, tier: 'C' as const })),
  ],
  sources: [BSP],
  confidence: 'B',
  askSmc: false,
  askSmcQuestion: null,
  override: null,
  scalePrior: null,
  horizonBand: null,
}
const FX_TILE: FxTile = { bspRate: SPOT, bspDate: ASOF, bspSeries: 'weighted_avg', budgetRate: BUDGET_FX, budgetDerivationId: FX_BUDGET.id, forward12m: FWD12, source: 'BSP weighted average (USDPHP_BSP); budget = 12M forward strip (Modeled)' }

const REGIME: RegimeStrip = {
  enso: { oni: 2.46, roni: 1.97, phase: 'El Niño · very strong', asOf: '2026-10-31', source: 'NOAA CPC ONI / RONI, ASO 2026' },
  flags: [
    { id: 'eo129', label: 'EO 129', detail: 'Corn MAV 500 kt at the 5 % in-quota rate, 2026 only', asOf: '2026-01-01', url: 'https://www.officialgazette.gov.ph/' },
    { id: 'eo62', label: 'EO 62 cliff', detail: 'Reduced rice and corn tariff schedule ends 2029-01-01', asOf: '2029-01-01', url: 'https://www.officialgazette.gov.ph/' },
    { id: 'asf_vaccine', label: 'ASF vaccine', detail: 'Commercial rollout started 2026-09-02: hog restocking ahead', asOf: '2026-09-02', url: 'https://www.da.gov.ph/' },
    { id: 'peso_record', label: 'Peso record', detail: 'USD/PHP 64.17 on 2026-10-27', asOf: '2026-10-27', url: 'https://www.bsp.gov.ph/' },
  ],
}

// ── Approvals, audit ─────────────────────────────────────────────────────────
type ApSpec = Omit<ApprovalRow, 'requiredTier' | 'allowedActions' | 'blockedReason' | 'asset' | 'tag' | 'notionalPhp'> & { notionalPhp?: number }
function approval(a: ApSpec): ApprovalRow {
  const notionalPhp = a.notionalPhp ?? r0((a.notionalUsd ?? 0) * BUDGET_FX)
  const tier = requiredTier(notionalPhp, a.ladder, a.policyBreach, POLICY.doa)
  const limit = doaLimitPhp(POLICY.doa, a.ladder, PERSONA)
  const acts = allowedActions(a.state, PERSONA, { ladder: a.ladder, isMaker: a.makerPersona === PERSONA, withinLimit: limit === null || (limit > 0 && limit >= notionalPhp) }).map((t) => t.action)
  const terminal = ['rejected', 'withdrawn', 'executed', 'superseded'].includes(a.state)
  return { ...a, asset: PROC_COMMODITIES[a.line].asset, notionalPhp, requiredTier: tier, allowedActions: [...new Set(acts)], blockedReason: acts.length > 0 ? null : terminal ? `${a.state}: no further transitions` : `Awaiting ${PERSONA_LABEL[tier]}`, tag: 'DEMO' }
}
const T0 = '2026-11-04T01:12:00Z'
const APPROVALS: ApprovalRow[] = [
  approval({ id: 1, subjectType: 'contract', subjectId: 'DEMO-CT-0011', line: 'corn', ladder: 'physical', title: 'Corn 60,000 t US Gulf FOB, ZCK27 + $59.5/t, Apr-2027', notionalUsd: 14_200_000, volumeT: 60_000, window: { from: '2027-03-15', to: '2027-04-10' }, state: 'submitted', makerPersona: 'desk', decidedBy: null, decisionNote: null, policyVersion: POLICY_VERSION, policyBreach: false, evidence: { forecastRunId: 12, pricesAsOf: ASOF, zck27: 450, aiReportHash: 'sha256:3f9a2c0e7b14d6a8', coverageAprPct: 14 }, createdAt: '2026-11-05T02:40:00Z', updatedAt: '2026-11-05T02:41:00Z' }),
  approval({ id: 2, subjectType: 'hedge', subjectId: 'DEMO-HG-0002', line: 'soymeal', ladder: 'derivative', title: 'SBM ZMN27 futures, buy 150 lots (13,608 t), Apr–May 2027', notionalUsd: 4_500_000, volumeT: 13_608, window: { from: '2027-04-01', to: '2027-05-31' }, state: 'executed', makerPersona: 'desk', decidedBy: 'treasury', decisionNote: 'Executed through SMC treasury at 296.50', policyVersion: POLICY_VERSION, policyBreach: false, evidence: { forecastRunId: 12, pricesAsOf: '2026-11-03', zmn27: 296.5 }, createdAt: '2026-11-02T06:10:00Z', updatedAt: '2026-11-03T01:05:00Z' }),
  approval({ id: 3, subjectType: 'contract', subjectId: 'DEMO-CT-0013', line: 'milling_wheat', ladder: 'physical', title: 'Milling wheat 25,000 t AU CFR, A$445/t, Apr-2027', notionalUsd: r0(25_000 * 445 * AUDUSD), volumeT: 25_000, window: { from: '2027-03-01', to: '2027-03-15' }, state: 'escalated', makerPersona: 'desk', decidedBy: null, decisionNote: 'Escalated: AUD-priced contract, FX cross not yet hedged', policyVersion: POLICY_VERSION, policyBreach: false, evidence: { pricesAsOf: ASOF, audusd: AUDUSD }, createdAt: '2026-11-03T03:20:00Z', updatedAt: '2026-11-04T07:30:00Z' }),
  approval({ id: 4, subjectType: 'contract', subjectId: 'DEMO-CT-0017', line: 'soymeal', ladder: 'physical', title: 'SBM 11,000 t AR CFR, $420/t fixed, Mar-2027', notionalUsd: 4_620_000, volumeT: 11_000, window: { from: '2027-01-20', to: '2027-02-05' }, state: 'approved', makerPersona: 'desk', decidedBy: 'head_procurement', decisionNote: 'Within authority; fills the March minimum', policyVersion: POLICY_VERSION, policyBreach: false, evidence: { pricesAsOf: '2026-11-02' }, createdAt: '2026-11-02T02:00:00Z', updatedAt: '2026-11-02T08:15:00Z' }),
  approval({ id: 5, subjectType: 'policy_exception', subjectId: 'origin-share-2026-12', line: 'corn', ladder: 'physical', title: 'Exception: US share of the Dec-2026 bucket above 60 %', notionalUsd: 2_200_000, volumeT: 35_000, window: { from: '2026-12-01', to: '2026-12-31' }, state: 'rejected', makerPersona: 'desk', decidedBy: 'risk_committee', decisionNote: 'Rejected: split the parcel with a South American origin', policyVersion: POLICY_VERSION, policyBreach: true, evidence: { rule: 'originMaxShare', share: 0.68 }, createdAt: '2026-10-28T05:00:00Z', updatedAt: '2026-10-30T09:45:00Z' }),
  approval({ id: 6, subjectType: 'hedge', subjectId: 'DEMO-HG-0004', line: 'corn', ladder: 'derivative', title: 'USD/PHP forward, buy $10.0 M at 63.611 (6M), May-2027 corn cargo', notionalUsd: 10_000_000, notionalPhp: 636_110_000, volumeT: null, window: { from: '2027-05-01', to: '2027-05-31' }, state: 'draft', makerPersona: 'desk', decidedBy: null, decisionNote: null, policyVersion: POLICY_VERSION, policyBreach: false, evidence: { fwd6m: 63.611, docThresholdUsd: POLICY.fx.docThresholdUsd }, createdAt: '2026-11-06T01:30:00Z', updatedAt: '2026-11-06T01:30:00Z' }),
  approval({ id: 7, subjectType: 'supplier_award', subjectId: 'S-06', line: 'malt', ladder: 'physical', title: 'Malt crop-year award 2026/27, 100,000 t, Maltster A (EU)', notionalUsd: 62_000_000, volumeT: 100_000, window: { from: '2026-12-01', to: '2027-11-30' }, state: 'withdrawn', makerPersona: 'desk', decidedBy: null, decisionNote: 'Withdrawn: re-tendered in two lots', policyVersion: POLICY_VERSION, policyBreach: false, evidence: { tender: 'MALT-2627' }, createdAt: '2026-10-20T02:00:00Z', updatedAt: '2026-10-22T06:00:00Z' }),
]
for (const a of APPROVALS) {
  if (a.subjectType === 'contract' && !CONTRACTS.some((c) => c.id === a.subjectId)) fail(`approval ${a.id} references an unknown contract ${a.subjectId}`)
  if (a.subjectType === 'hedge' && !HEDGE_INPUTS.some((h) => h.id === a.subjectId)) fail(`approval ${a.id} references an unknown hedge ${a.subjectId}`)
  if (a.subjectType === 'supplier_award' && !SUPPLIER_INPUTS.some((s) => s.id === a.subjectId && s.commodities.includes(a.line))) fail(`approval ${a.id} references a supplier that does not sell ${a.line}`)
}

const canonical = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, (v as Record<string, unknown>)[k]])) : v))
function chain(rows: Omit<AuditRow, 'id' | 'prevHash' | 'rowHash'>[]): AuditRow[] {
  let prev: string | null = null
  return rows.map((r, i) => {
    const rowHash = createHash('sha256')
      .update((prev ?? '') + canonical(r))
      .digest('hex')
    const out: AuditRow = { id: i + 1, ...r, prevHash: prev, rowHash }
    prev = rowHash
    return out
  })
}
const AUDIT: AuditRow[] = chain([
  { entity: 'seed', entityId: 'DEMO', action: 'seed', actorPersona: 'system', actorNote: 'proc:seed-demo', reason: null, before: null, after: { contracts: CONTRACTS.length, fixations: FIXATIONS.length, inventory: INVENTORY.length, hedges: HEDGE_INPUTS.length, approvals: APPROVALS.length }, context: { db: DEMO.db }, at: '2026-11-01T00:00:00Z' },
  { entity: 'approval', entityId: '4', action: 'approve', actorPersona: 'head_procurement', actorNote: null, reason: 'Within authority; fills the March minimum', before: { state: 'submitted' }, after: { state: 'approved' }, context: { limitPhp: doaLimitPhp(POLICY.doa, 'physical', 'head_procurement') }, at: '2026-11-02T08:15:00Z' },
  { entity: 'approval', entityId: '2', action: 'approve', actorPersona: 'treasury', actorNote: null, reason: 'Delta cover for Apr–May SBM', before: { state: 'submitted' }, after: { state: 'approved' }, context: { limitPhp: doaLimitPhp(POLICY.doa, 'derivative', 'treasury') }, at: '2026-11-02T09:40:00Z' },
  { entity: 'approval', entityId: '2', action: 'execute', actorPersona: 'treasury', actorNote: 'SMC treasury desk', reason: null, before: { state: 'approved' }, after: { state: 'executed', fill: 296.5 }, context: { hedge: 'DEMO-HG-0002' }, at: '2026-11-03T01:05:00Z' },
  { entity: 'coefficient', entityId: 'corn_import_share', action: 'override', actorPersona: 'cfo', actorNote: null, reason: 'Imports will carry 35 % with the El Niño harvest', before: { value: 0.3 }, after: { value: 0.35 }, context: { kind: 'coefficient' }, at: T0 },
  { entity: 'approval', entityId: '1', action: 'create', actorPersona: 'desk', actorNote: null, reason: null, before: null, after: { state: 'draft', notionalPhp: APPROVALS[0].notionalPhp }, context: { subject: 'DEMO-CT-0011' }, at: '2026-11-05T02:40:00Z' },
  { entity: 'approval', entityId: '1', action: 'submit', actorPersona: 'desk', actorNote: null, reason: null, before: { state: 'draft' }, after: { state: 'submitted', requiredTier: APPROVALS[0].requiredTier }, context: null, at: '2026-11-05T02:41:00Z' },
])

// ── Forecast skill (one cell per line × target × horizon; every surface copies it) ──
interface SkillInput {
  rrmse: number | null
  dmP: number | null
  n: number
}
/** Half-width of the rRMSE bootstrap CI shown beside every cell (modeled input). */
const CI_HALF = 0.05
const SKILL: Partial<Record<ProcCommodityId, Record<number, SkillInput>>> = {
  corn: {
    1: { rrmse: 0.9, dmP: 0.03, n: 96 },
    2: { rrmse: 0.915, dmP: 0.05, n: 95 },
    3: { rrmse: 0.93, dmP: 0.07, n: 94 },
    4: { rrmse: 0.94, dmP: 0.08, n: 93 },
    5: { rrmse: 0.955, dmP: 0.13, n: 92 },
    6: { rrmse: 0.97, dmP: 0.19, n: 91 },
    7: { rrmse: 0.985, dmP: 0.24, n: 90 },
    8: { rrmse: 0.995, dmP: 0.28, n: 89 },
    9: { rrmse: 1.005, dmP: 0.31, n: 88 },
    10: { rrmse: 1.02, dmP: 0.35, n: 87 },
    11: { rrmse: 1.03, dmP: 0.37, n: 86 },
    12: { rrmse: 1.042, dmP: 0.41, n: 85 },
  },
  milling_wheat: { 3: { rrmse: 0.96, dmP: 0.09, n: 94 }, 6: { rrmse: 1.01, dmP: 0.44, n: 91 }, 12: { rrmse: 1.06, dmP: 0.62, n: 85 } },
  feed_wheat: { 3: { rrmse: 0.965, dmP: 0.11, n: 94 }, 6: { rrmse: 1.01, dmP: 0.46, n: 91 }, 12: { rrmse: 1.06, dmP: 0.62, n: 85 } },
  soymeal: { 3: { rrmse: 0.95, dmP: 0.06, n: 94 }, 6: { rrmse: 0.99, dmP: 0.21, n: 91 }, 12: { rrmse: 1.03, dmP: 0.5, n: 85 } },
  malt: { 3: { rrmse: null, dmP: null, n: 7 }, 6: { rrmse: null, dmP: null, n: 4 } },
}
const skillInput = (line: ProcCommodityId, h: number): SkillInput => SKILL[line]?.[h] ?? fail(`no skill cell for ${line} h${h}`)
const skillCell = (line: ProcCommodityId, h: number): SkillCell => {
  const s = skillInput(line, h)
  return { line, target: 'price_usd', h, value: s.rrmse, ciLow: s.rrmse == null ? null : r3(s.rrmse - CI_HALF), ciHigh: s.rrmse == null ? null : r3(s.rrmse + CI_HALF), dmP: s.dmP, n: s.n }
}
const gateAt = (line: ProcCommodityId, h: number): ValidationStatus => {
  const s = skillInput(line, h)
  return validationStatus(s.rrmse, s.dmP, s.n)
}
/** A bucket passes when every horizon in it passes; it fails when any horizon fails; untested otherwise. */
const BUCKET_HORIZONS: Record<HorizonBucket, number[]> = { h1: [1], 'h1-3': [1, 2, 3], 'h4-6': [4, 5, 6], 'h7-12': [7, 8, 9, 10, 11, 12], all: Array.from({ length: 12 }, (_, i) => i + 1) }
function bucketGate(line: ProcCommodityId, bucket: HorizonBucket): ValidationStatus {
  const gates = BUCKET_HORIZONS[bucket].map((h) => (SKILL[line]?.[h] ? gateAt(line, h) : 'untested'))
  if (gates.every((g) => g === 'passed')) return 'passed'
  return gates.some((g) => g === 'failed') ? 'failed' : 'untested'
}
const validationByBucket = (line: ProcCommodityId): Record<HorizonBucket, ValidationStatus> => Object.fromEntries(HORIZON_BUCKET_IDS.map((b) => [b, bucketGate(line, b)])) as Record<HorizonBucket, ValidationStatus>
const CORN_HORIZONS = Object.keys(SKILL.corn!).map(Number)
const CORN_PASSED_H = CORN_HORIZONS.filter((h) => gateAt('corn', h) === 'passed')
const skillText = (line: ProcCommodityId, h: number): string => {
  const s = skillInput(line, h)
  return `rRMSE ${s.rrmse}, DM p ${s.dmP}`
}

// ── Overview ─────────────────────────────────────────────────────────────────
/** Year-to-date purchase-price variance by asset and component, PHP (positive = cost above budget): ONE base for the overview rows and the report bridge. */
const PPV_COMPONENTS: PpvComponent[] = ['price', 'basis', 'freight', 'fx', 'volume']
const PPV_YTD: Partial<Record<AssetId, Record<PpvComponent, number>>> = {
  corn: { price: -400_000_000, basis: 30_000_000, freight: 75_000_000, fx: 120_000_000, volume: -63_000_000, other: 0 },
  wheat: { price: -130_000_000, basis: 10_000_000, freight: 30_000_000, fx: 50_000_000, volume: -54_000_000, other: 0 },
  soymeal: { price: -80_000_000, basis: 5_000_000, freight: 18_000_000, fx: 30_000_000, volume: -34_000_000, other: 0 },
  sugar: { price: 4_000_000, basis: 0, freight: 0, fx: 0, volume: 5_000_000, other: 0 },
  barley: { price: -4_000_000, basis: 0, freight: 5_000_000, fx: 10_000_000, volume: -39_000_000, other: 0 },
}
const ppvOfAsset = (asset: AssetId): number | null => (PPV_YTD[asset] ? sum(Object.values(PPV_YTD[asset]!)) : null)
const ppvOfComponent = (k: PpvComponent): number => sum(Object.values(PPV_YTD).map((row) => row[k]))
const PPV_TOTAL = sum(PPV_COMPONENTS.map(ppvOfComponent))

const LINE_IDS = Object.keys(ANNUAL) as ProcCommodityId[]
function overviewLine(line: ProcCommodityId): ProcOverviewLine {
  const spec = PROC_COMMODITIES[line]
  const l = LADDERS.find((x) => x.commodity === line) ?? null
  const annual = ANNUAL[line]
  const landed = LANDED_PHP[line]
  return {
    line,
    label: spec.label,
    priceBasis: spec.priceBasis,
    p50T: annual,
    derivationId: annual == null ? null : `req_${line}_12m`,
    state: 'modeled', // no requirement override is recorded in the demo book; the CFO override targets a coefficient
    coverage: l ? l.summary : null,
    policyStatus: l ? worstStatus(l.cells.map((c) => c.status)) : 'no_requirement',
    budgetPhpT: BUDGET_PHP[line],
    landed: landed == null ? null : { value: landed, origin: LANDED_ORIGIN[line] ?? null, asOf: ASOF, modeledLegs: line === 'corn' ? US.steps.filter((s) => s.modeled).map((s) => s.key) : OTHER_MODELED_LEGS },
    emptyReason: line === 'ethanol' ? 'Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes' : null,
  }
}
const MAR = cornCell(LOCK.month)
const SEP = cornCell('2027-09')
const pct1 = (x: number | null) => (x == null ? '—' : String(r1(x)))
const NEXT_ACTION: Partial<Record<AssetId, { text: string; recommendationId: number | null }>> = {
  corn: { text: `Layer ${LOCK.tonnes.toLocaleString('en-US')} t for ${shortMonth(LOCK.month)} in 3 tranches after WASDE-677 (cover ${pct1(MAR.pct.priceProtected)} % → ${MAR.band!.targetPct} % target)`, recommendationId: 101 },
  wheat: { text: 'Hold: milling wheat Apr-2027 purchase awaits the escalation decision', recommendationId: null },
  soymeal: { text: 'Hold minimum: price percentile 83rd (restrict)', recommendationId: null },
  sugar: { text: 'SRA allocation: physical only, next tranche Dec-2026', recommendationId: null },
  barley: { text: `Crop-year contract fixed ${pct1(ladderOf('malt').summary.next3mPriceProtectedPct)} %; cap at P10 (95 %) binds near months`, recommendationId: null },
}
const OVERVIEW_ROWS: ProcOverviewRow[] = (['corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[]).map((asset) => {
  const lines = commoditiesForAsset(asset).map(overviewLine)
  const own = commoditiesForAsset(asset).filter((id) => ANNUAL[id] != null)
  return {
    asset,
    lines,
    requirement12m: {
      p10: sum(own.map((id) => SCALE_PRIOR[id]!.low)),
      p50: sum(own.map((id) => ANNUAL[id]!)),
      p90: sum(own.map((id) => SCALE_PRIOR[id]!.high)),
      derivationId: own.length === 1 ? `req_${own[0]}_12m` : null,
      state: lines.some((l) => l.state === 'client') ? 'client' : 'modeled',
    },
    policyStatus: worstStatus(lines.map((l) => l.policyStatus)),
    ppvYtdPhp: ppvOfAsset(asset),
    cfar95Php: cfarOfAsset(asset),
    nextAction: NEXT_ACTION[asset] ?? null,
  }
})

/** Hand-written context for a cell's alert (the approval or client figure behind it) and the route it opens. */
const ALERT_NOTES: Record<string, { suffix: string; route?: string }> = {
  'corn:2027-04': { suffix: ' — DEMO-APR-0001 (60 kt) awaits the CFO', route: '/procurement/book?tab=approvals' },
  'corn:2027-07': { suffix: ' (client plan: mill turnaround)', route: '/procurement/requirements?asset=corn' },
}
type AlertSpec = Omit<ProcAlert, 'id' | 'asOf'>
function cellAlerts(l: LadderView): AlertSpec[] {
  const label = PROC_COMMODITIES[l.commodity].short
  const out: AlertSpec[] = []
  for (const c of l.cells) {
    const note = ALERT_NOTES[`${l.commodity}:${c.month}`]
    const route = note?.route ?? `/procurement/book?asset=${l.asset}`
    const base = { commodity: l.commodity, month: c.month, route }
    const when = `${label} ${shortMonth(c.month)}`
    if (c.breaches.includes('below_min')) out.push({ ...base, kind: 'coverage_below_min', severity: 'breach', text: `${when}: price-protected ${pct1(c.pct.priceProtected)} % vs minimum ${pct1(c.effectiveMinPct)} %${c.status === 'capped' ? ` (P10 cap ${pct1(c.p10CapPct)} % below the ${c.band!.minPct} % band minimum)` : ''}${note?.suffix ?? ''}` })
    else if (c.breaches.includes('p10_cap')) out.push({ ...base, kind: 'p10_cap_breach', severity: 'breach', text: `${when}: price-protected ${pct1(c.pct.priceProtected)} % above the P10 cap ${pct1(c.p10CapPct)} %${note?.suffix ?? ''}` })
    else if (c.breaches.includes('above_max')) out.push({ ...base, kind: 'coverage_above_max', severity: 'breach', text: `${when}: price-protected ${pct1(c.pct.priceProtected)} % above the effective maximum ${pct1(c.effectiveMaxPct)} %${note?.suffix ?? ''}` })
    else if (c.status === 'capped') out.push({ ...base, kind: 'coverage_capped', severity: 'watch', text: `${when}: the band asks ${c.band!.minPct} %, the P10 cap (${pct1(c.p10CapPct)} %) wins — corridor ${pct1(c.effectiveMinPct)}–${pct1(c.effectiveMaxPct)} %${note?.suffix ?? ''}` })
    if (c.breaches.includes('hedge_ceiling')) out.push({ ...base, kind: 'hedge_ceiling', severity: 'breach', text: `${when}: derivative cover ${pct1(c.pct.derivative)} % above the hedge ceiling` })
  }
  return out
}
const ALERT_SPECS: AlertSpec[] = [
  ...LADDERS.flatMap(cellAlerts),
  ...(CFAR_GROUP.pOverBudget != null && CFAR_GROUP.pOverBudget > POLICY.hardRules.budgetAtRiskMax
    ? [{ kind: 'budget_at_risk', severity: 'breach', commodity: null, month: null, text: `Open book: probability of exceeding budget ${pct1(CFAR_GROUP.pOverBudget * 100)} % vs the ${POLICY.hardRules.budgetAtRiskMax * 100} % limit (budgetAtRiskMax); corn drives it`, route: '/procurement/strategy?asset=corn&tab=risk' } satisfies AlertSpec]
    : []),
  { kind: 'policy_event', severity: 'info', commodity: 'corn', month: null, text: 'EO 129: corn MAV 500 kt at 5 % in-quota applies to 2026 only — the 2027 allocation is pending', route: '/procurement/strategy?asset=corn&tab=landed' },
  { kind: 'data_stale', severity: 'watch', commodity: null, month: null, text: 'COT delayed to Mon 16-Nov (CFTC backlog); WASDE-677 due 01:00 PHT Wed 11-Nov', route: '/procurement/outlook?asset=corn' },
]
const ALERTS: ProcAlert[] = ALERT_SPECS.map((a, i) => ({ id: i + 1, ...a, asOf: ASOF }))
const OVERVIEW: ProcOverview = {
  ...STAMP,
  asOf: ASOF,
  rows: OVERVIEW_ROWS,
  totals: {
    requirementT: sum(OVERVIEW_ROWS.map((r) => r.requirement12m.p50)),
    spendPhp: sum(LINE_IDS.filter((id) => ANNUAL[id] != null && LANDED_PHP[id] != null).map((id) => ANNUAL[id]! * LANDED_PHP[id]!)),
    ppvYtdPhp: PPV_TOTAL,
    cfar95Php: CFAR_GROUP.cfar95Php,
    earningsAtRiskPhp: EAR95_PHP,
  },
  fx: FX_TILE,
  regime: REGIME,
  alerts: ALERTS,
  demo: DEMO,
  provenance: prov('server/procurement/views.ts (DEMO seed, 2026-11-06 snapshot prices)', true, 'DEMO personas are asserted, never authenticated'),
}

// ── Requirements view (corn) ─────────────────────────────────────────────────
const driver = (id: string, points: { date: string; value: number }[]): DriverSeries => {
  const s = procSeries(id) ?? fail(`unknown series ${id}`)
  return { id, label: s.label, unit: s.unit, frequency: s.frequency, points, source: src(s.label, s.url, points[points.length - 1].date), job: 'procurement.data.refresh' }
}
const coefView = (id: string, state: 'modeled' | 'client' = 'modeled', value?: number): CoefficientView => {
  const c = coef(id)
  return { id, label: c.label, value: value ?? c.value, unit: c.unit, range: c.low != null && c.high != null ? [c.low, c.high] : null, profile: c.profile, tier: c.tier, source: src(c.source ?? 'Analyst estimate', c.sourceUrl, c.asOf), askSmc: c.askSmc, askSmcQuestion: c.askSmcQuestion, state }
}
const REQUIREMENTS_CORN: RequirementsView = {
  ...STAMP,
  asset: 'corn',
  lines: ['corn'],
  asOf: ASOF,
  months: MONTHS12,
  cells: CELLS.corn!.filter((c) => c.month !== ASOF_MONTH),
  priors: [
    { id: 'feed_season', label: 'Feed seasonality (monthly index)', quarters: null, months: coef('feed_season').profile, halves: null, source: src('Analyst estimate: Sep–Dec +10 %, Q2 dip', null, '2026-11-01'), tier: 'C', enabled: true, unverified: true },
    { id: 'hog_restock_asf', label: 'Hog restocking after the ASF vaccine (quarterly)', quarters: [0.97, 0.99, 1.01, 1.03], months: null, halves: null, source: src('DA ASF vaccine rollout memo', 'https://www.da.gov.ph/', '2026-09-02'), tier: 'C', enabled: false, unverified: true },
  ],
  drivers: [
    driver('PH_SWINE_INV_TOTAL', [
      { date: '2025-10-01', value: 9_720_000 },
      { date: '2026-01-01', value: 9_810_000 },
      { date: '2026-04-01', value: 9_950_000 },
      { date: '2026-07-01', value: 10_120_000 },
    ]),
    driver('PH_CORN_FARMGATE_YELLOW', [
      { date: '2026-04-01', value: 16.8 },
      { date: '2026-05-01', value: 16.4 },
      { date: '2026-06-01', value: 16.9 },
      { date: '2026-07-01', value: 17.3 },
      { date: '2026-08-01', value: 17.5 },
      { date: '2026-09-01', value: 17.2 },
    ]),
  ],
  coefficients: [coefView('feed_total_mt'), coefView('corn_share_feed'), coefView('corn_incl_broiler'), coefView('corn_import_share', 'client', 0.35), coefView('feed_season')],
  scorecard: ([1, 2, 3, 4] as const).map((q) => ({ line: 'corn' as const, horizonQ: q, wape: null, bias: null, maseVsSeasonalNaive: null, coverage80: null, nOrigins: 0 })),
  scoredQuarters: 0,
  overrides: [{ id: 1, kind: 'coefficient', anchorId: 'corn_import_share', label: 'Imported share of corn', before: 0.3, after: 0.35, unit: 'share', persona: 'cfo', note: 'Imports will carry 35 % with the El Niño harvest', at: T0, fvaPp: null }],
  nationalShare: [
    {
      line: 'corn',
      smcCentralT: ANNUAL.corn!,
      scalePrior: REQ_CORN.scalePrior,
      derivationId: REQ_CORN.id,
      nationalT: 9_400_000,
      nationalLabel: 'PH corn supply 2025/26: production 8.4 Mt + imports 1.0 Mt (USDA PSD)',
      nationalSource: src('USDA FAS PSD Online, corn, Philippines, 2025/26', 'https://apps.fas.usda.gov/psdonline/', '2026-10-09'),
      sharePct: (100 * ANNUAL.corn!) / 9_400_000,
    },
  ],
  override: { allowed: false, blockedReason: 'Only the CFO or the Head of Procurement may override a modeled figure' },
  provenance: prov('proc_requirements (modeled) + proc_requirements plan rows (Jul-2027)', true),
}

// ── Outlook (corn, barley) ───────────────────────────────────────────────────
const CORN_HIST_12 = [176.2, 178.9, 181.4, 179.6, 183.2, 186.8, 184.1, 179.3, 174.5, 170.2, 168.9, 171.4] // Dec-2025 … Nov-2026, USD/t
const HIST_MONTHS = monthRange('2026-06', 6)
const FAN_DATES = [...HIST_MONTHS, ...MONTHS12]
const CORN_HIST_USD = CORN_HIST_12.slice(6)
function fan(history: number[], strip: number[], p50Path: number[], widths: number[], unit: string, budget: number | null, scale = 1): FanView {
  const n = history.length
  const q = (k: number) => [...Array<null>(n).fill(null), ...p50Path.map((v, i) => r2((v + k * widths[i]) * scale))]
  return {
    dates: FAN_DATES,
    history: [...history.map((v) => r2(v * scale)), ...Array<null>(12).fill(null)],
    forecast: { p10: q(-1.2816), p25: q(-0.6745), p50: q(0), p75: q(0.6745), p90: q(1.2816) },
    futuresStrip: [...Array<null>(n).fill(null), ...strip.map((v) => r2(v * scale))],
    budget,
    unit,
    realisedCoverage80: { hit: 77, n: 96 },
  }
}
/** Ensemble P50 path (USD/t) and 1-sigma widths: a modeled tilt over the strip, widening with the horizon. */
const CORN_P50 = ZC_STRIP.map((v, i) => r2(v * (1 + 0.012 + 0.004 * i)))
const CORN_W = MONTHS12.map((_, i) => r2(6.5 + 1.9 * i))
const CFR_STRIP = ZC_STRIP.map((v) => v + BASIS_CORN.US.usdT + FREIGHT_US_VALUE)
/** PHP landed per USD of CIF at the snapshot (the modeled scale from the USD fan to the landed fan). */
const LANDED_PER_USD = LANDED_CORN_PHP / (US.cifUsdT ?? fail('US waterfall has no CIF'))
/** CRPS skill vs the naive benchmark per horizon (modeled input; the DM test is run against the futures benchmark only). */
const CRPS_SKILL_NAIVE = CORN_HORIZONS.map((h) => r3(0.12 - 0.011 * (h - 1)))
const SKILL_GRIDS: OutlookView['skill'] = [
  { benchmark: 'futures', metric: 'rrmse', cells: CORN_HORIZONS.map((h) => skillCell('corn', h)) },
  { benchmark: 'naive', metric: 'crps_skill', cells: CORN_HORIZONS.map((h, i) => ({ line: 'corn' as const, target: 'price_usd' as const, h, value: CRPS_SKILL_NAIVE[i], ciLow: r3(CRPS_SKILL_NAIVE[i] - CI_HALF), ciHigh: r3(CRPS_SKILL_NAIVE[i] + CI_HALF), dmP: null, n: skillInput('corn', h).n })) },
]
/** The horizon the leaderboard and the report headline are read at. */
const HEADLINE_H = 3
const lb = (method: LeaderboardRow['method'], family: LeaderboardRow['family'], rrmse: number | null, crps: number | null, cov80: number | null, cov90: number | null, winkler: number | null, hit: number | null, ptP: number | null, dmP: number | null, n: number, clean = true): LeaderboardRow => ({
  method,
  family,
  rrmseVsFutures: rrmse,
  ci: rrmse == null ? null : [r3(rrmse - CI_HALF), r3(rrmse + CI_HALF)],
  crpsSkill: crps,
  coverage80: cov80,
  coverage90: cov90,
  winkler90: winkler,
  hitRate: hit,
  ptP,
  dmP,
  n,
  cleanWindow: clean,
  licence: FORECAST_METHODS[method].licence,
})
const ENSEMBLE_H3 = skillInput('corn', HEADLINE_H)
const LEADERBOARD: LeaderboardRow[] = [
  lb('ensemble', 'ensemble', ENSEMBLE_H3.rrmse, CRPS_SKILL_NAIVE[HEADLINE_H - 1], 0.8, 0.9, 38.2, 0.58, 0.03, ENSEMBLE_H3.dmP, ENSEMBLE_H3.n),
  lb('lgbm', 'ml', 0.95, 0.09, 0.78, 0.88, 40.1, 0.57, 0.05, 0.11, ENSEMBLE_H3.n),
  lb('chronos', 'tsfm', 0.96, 0.08, 0.77, 0.87, 41.5, 0.55, 0.21, 0.33, 12, false),
  lb('arimax', 'stat', 0.97, 0.06, 0.79, 0.89, 40.8, 0.55, 0.08, 0.18, ENSEMBLE_H3.n),
  lb('theta', 'stat', 0.98, 0.04, 0.81, 0.9, 42.3, 0.53, 0.12, 0.27, ENSEMBLE_H3.n),
  lb('ets', 'stat', 0.99, 0.03, 0.8, 0.9, 42.9, 0.52, 0.15, 0.41, ENSEMBLE_H3.n),
  lb('futures', 'futures', 1, 0, 0.74, 0.86, 44, 0.5, null, null, ENSEMBLE_H3.n),
  lb('naive', 'naive', 1.08, -0.07, 0.69, 0.82, 49.3, 0.5, null, 0.02, ENSEMBLE_H3.n),
]
const FVA: FvaStep[] = [
  { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 9.8, deltaVsPrev: null, n: 96 },
  { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 8.1, deltaVsPrev: -1.7, n: 96 },
  { bucket: 'h1-3', step: 'stat', metric: 'mae', value: 7.9, deltaVsPrev: -0.2, n: 96 },
  { bucket: 'h1-3', step: 'ml', metric: 'mae', value: 7.6, deltaVsPrev: -0.3, n: 96 },
  { bucket: 'h1-3', step: 'ensemble', metric: 'mae', value: 7.4, deltaVsPrev: -0.2, n: 96 },
  { bucket: 'h1-3', step: 'override', metric: 'mae', value: null, deltaVsPrev: null, n: 0 },
  { bucket: 'h1-3', step: 'committee', metric: 'mae', value: null, deltaVsPrev: null, n: 0 },
]
const HH_DATES = monthRange('2026-01', 17)
const HH_REALISED = [178.9, 181.4, 179.6, 183.2, 186.8, 184.1, 179.3, 174.5, 170.2, 168.9, 171.4, ...Array<null>(6).fill(null)]
const vintage = (origin: string, start: number, path: number[]) => ({ origin, values: HH_DATES.map((_, i) => (i >= start && i < start + path.length ? path[i - start] : null)) })
const ENSO_TEXT = 'El Niño · very strong (ONI +2.46, RONI +1.97, ASO 2026)'
const CORN_BUCKETS = validationByBucket('corn')
const OUTLOOK_CORN: OutlookView = {
  ...STAMP,
  asset: 'corn',
  line: 'corn',
  asOf: ASOF,
  origin: ASOF_MONTH,
  dataThrough: ASOF,
  ensembleVersion: 'ens-2026.11-r12',
  runId: 12,
  validation: CORN_BUCKETS['h1-3'],
  validationByBucket: CORN_BUCKETS,
  fans: {
    usdT: fan(CORN_HIST_USD, ZC_STRIP, CORN_P50, CORN_W, 'USD/t (CBOT front, continuous)', 178),
    landedPhpT: fan(
      CORN_HIST_USD.map((v) => v + BASIS_CORN.US.usdT + FREIGHT_US_VALUE),
      CFR_STRIP,
      CORN_P50.map((v) => v + BASIS_CORN.US.usdT + FREIGHT_US_VALUE),
      CORN_W,
      'PHP/t landed, Mariveles (Modeled)',
      BUDGET_CORN,
      LANDED_PER_USD,
    ),
  },
  skill: SKILL_GRIDS,
  leaderboard: LEADERBOARD,
  fva: FVA,
  hedgehog: {
    dates: HH_DATES,
    realised: HH_REALISED,
    vintages: [vintage('2026-05', 5, [185.9, 185.2, 184.6, 184.1, 183.9, 183.6, 183.4, 183.5, 183.8, 184.2, 184.6, 185.1]), vintage('2026-08', 8, [173.1, 171.8, 170.9, 170.6, 170.8, 171.3, 171.9, 172.6, 173.2]), vintage('2026-11', 11, CORN_P50.slice(0, 6))],
  },
  reliability: { sentence: 'At h = 6 the 90 % band is ±$21/t (RMSE $12.7/t); 2 of 8 years fell above it and 1 below', rmse: 12.7, band90: 21, h: 6, yearsAbove: 2, yearsBelow: 1 },
  regime: {
    enso: ENSO_TEXT,
    stocksToUseTercile: 'high',
    flags: ['WASDE-676 current until 01:00 PHT Wed 11-Nov; WASDE-677 pre-registered', 'COT delayed to Mon 16-Nov (CFTC backlog)'],
    errorByRegime: [
      { regime: 'El Niño', mae: 8.9, n: 22 },
      { regime: 'La Niña', mae: 7.4, n: 31 },
      { regime: 'Neutral', mae: 7.1, n: 43 },
    ],
  },
  scoredOrigins: 96,
  requiredOrigins: MIN_SCORED_ORIGINS,
  trackRecordBuilding: false,
  emptyReason: null,
  provenance: prov('proc_forecast_runs #12 (backtest 2018-06 → 2026-10) + live vintage 2026-11', true),
}
const OUTLOOK_BARLEY: OutlookView = {
  ...STAMP,
  asset: 'barley',
  line: 'malt',
  asOf: ASOF,
  origin: ASOF_MONTH,
  dataThrough: '2026-10-31',
  ensembleVersion: null,
  runId: 13,
  validation: bucketGate('malt', 'h1-3'),
  validationByBucket: validationByBucket('malt'),
  fans: { usdT: null, landedPhpT: null },
  skill: [],
  leaderboard: [],
  fva: [],
  hedgehog: { dates: [], realised: [], vintages: [] },
  reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
  regime: { enso: ENSO_TEXT, stocksToUseTercile: null, flags: ['Barley is a monthly cash series (IMF via FRED), never a malt price'], errorByRegime: [] },
  scoredOrigins: 7,
  requiredOrigins: MIN_SCORED_ORIGINS,
  trackRecordBuilding: true,
  emptyReason: 'Malt has no fan: a cost build-up and the crop-year contracting rule apply; the barley cash series scores 7 of 24 origins',
  provenance: prov('proc_forecast_runs #13 (IMF barley, 2026-03 → 2026-10)', true),
}

// ── Strategy (corn) ──────────────────────────────────────────────────────────
/** Window-score inputs per signal and forward month; the forecast tilt is served only where its horizon passes the gate. */
const CAL_INPUT: Record<SignalKey, (number | null)[]> = {
  value: [0.6, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.3, 0.25, 0.2, 0.2],
  seasonal: [0.3, 0.45, 0.6, 0.5, 0.2, -0.1, -0.4, -0.6, -0.7, -0.5, -0.2, 0.1],
  forecast: [0.4, 0.45, 0.5, 0.5, 0.45, 0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.1],
  carry: [-0.3, -0.3, -0.35, -0.35, -0.3, -0.25, -0.2, -0.15, -0.1, -0.1, -0.05, -0.05],
  cot: Array<null>(12).fill(null),
}
const CAL_SCORES: Record<SignalKey, (number | null)[]> = { ...CAL_INPUT, forecast: CAL_INPUT.forecast.map((v, i) => (CORN_PASSED_H.includes(i + 1) ? v : null)) }
const SIGNAL_KEYS = Object.keys(SIGNAL_WEIGHTS) as SignalKey[]
const CAL_TOTAL = MONTHS12.map((_, i) => {
  const parts = SIGNAL_KEYS.map((k) => ({ w: SIGNAL_WEIGHTS[k], s: CAL_SCORES[k][i] })).filter((p) => p.s != null)
  const w = sum(parts.map((p) => p.w))
  return w > 0 ? r3(sum(parts.map((p) => p.w * p.s!)) / w) : null
})
const PASSED_INPUTS = CORN_PASSED_H.map((h) => skillInput('corn', h))
const FORECAST_GATE_REASON = `Validated at h1–h${Math.max(...CORN_PASSED_H)} (rRMSE ≤ ${Math.max(...PASSED_INPUTS.map((s) => s.rrmse!))}, DM p ≤ ${Math.max(...PASSED_INPUTS.map((s) => s.dmP!))} on ≥ ${Math.min(...PASSED_INPUTS.map((s) => s.n))} origins); withheld beyond`
const CFR_MAR = r2(FOB_FUT + BASIS_CORN.US.usdT + FREIGHT_US_VALUE)
const REC_LAYER_USD = r0(LOCK.tonnes * CFR_MAR)
const REC_LAYER_PHP = r0(REC_LAYER_USD * BUDGET_FX)
const forecastChip = (h: number, stance: EvidenceChip['stance']): EvidenceChip => {
  const i = h - 1
  const gate = gateAt('corn', h)
  return { kind: 'forecast', label: `Ensemble h${h} vs futures`, value: gate === 'passed' ? `P50 $${CORN_P50[i]}/t vs strip $${ZC_STRIP[i]}/t (${skillText('corn', h)})` : `Not validated (${skillText('corn', h)})`, asOf: ASOF, stance, modeled: true, source: 'proc_forecast_runs #12' }
}
const REC_LAYER: RecommendationView = {
  id: 101,
  runId: 14,
  asset: 'corn',
  line: 'corn',
  action: 'layer',
  deliveryMonth: LOCK.month,
  sizeT: LOCK.tonnes,
  sizeRangeT: [8_000, 16_000],
  instrument: 'cfr_basis_fix_futures',
  window: { from: '2026-11-11', to: '2026-12-15' },
  tranches: { count: 3, cadenceDays: 10, completeBy: '2026-12-15' },
  confidence: 'medium',
  validation: gateAt('corn', LOCK_H),
  evidence: [
    { kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (buy below the 30th)', asOf: ASOF, stance: 'supports', modeled: true, source: 'contract_bars ZC front, CPIAUCSL' },
    { kind: 'seasonal', label: 'Nov → Mar seasonal move', value: '+4.1 % mean, 63 % of years (16 y)', asOf: ASOF, stance: 'supports', modeled: false, source: 'ZC continuous 2010–2026' },
    forecastChip(LOCK_H, 'supports'),
    { kind: 'carry', label: 'Mar → May spread', value: '+$3.4/t (physical carry ≈ $4.9/t)', asOf: ASOF, stance: 'contradicts', modeled: true, source: 'ZC H27/K27 settles; carry from policy.carry' },
    { kind: 'coverage', label: `${shortMonth(LOCK.month)} price-protected`, value: `${pct1(MAR.pct.priceProtected)} % of P50 (target ${MAR.band!.targetPct} %, min ${MAR.band!.minPct} %)`, asOf: ASOF, stance: 'supports', modeled: false, source: `coverage ladder v${POLICY_VERSION}` },
  ],
  counterArgument: `The curve carries $3.4/t to May and US ending stocks sit in the high tercile: a ratable buyer who waits for the March delivery window has historically paid less in 6 of the last 16 years. Layering only ${LOCK.tonnes / 1000} kt keeps ${pct1(100 - MAR.pct.priceProtected! - (100 * LOCK.tonnes) / MAR.r50)} % of March open to that downside.`,
  agreementScore: 0.8,
  clips: [],
  coverage: { current: MAR.pct.priceProtected!, target: MAR.band!.targetPct, min: MAR.band!.minPct, max: MAR.effectiveMaxPct!, p10Cap: MAR.p10CapPct! },
  expectedSavingVsRatablePhp: { value: LOCK.tonnes * 800, ciLow: LOCK.tonnes * -400, ciHigh: LOCK.tonnes * 2_000 },
  worstCasePhp: LOCK.tonnes * -2_600,
  notionalUsd: REC_LAYER_USD,
  notionalPhp: REC_LAYER_PHP,
  fxRate: BUDGET_FX,
  ladder: 'physical',
  requiredTier: requiredTier(REC_LAYER_PHP, 'physical', false, POLICY.doa),
  approvalId: null,
  state: null,
  allowedActions: ['submit'],
  blockedReason: null,
  policyVersion: POLICY_VERSION,
  text: `Layer in ${LOCK.tonnes.toLocaleString('en-US')} t of ${shortMonth(LOCK.month)} corn as a CFR basis contract (fix the ZCH27 leg in three tranches) between 11-Nov and 15-Dec: value and seasonal signals agree, the ensemble is validated at h${LOCK_H}, and March sits ${pct1(MAR.band!.targetPct - MAR.pct.priceProtected!)} points below target. Carry contradicts.`,
  modeled: true,
}
const WAIT_H = monthsAhead(ASOF_MONTH, SEP.month)
const REC_WAIT: RecommendationView = {
  id: 102,
  runId: 14,
  asset: 'corn',
  line: 'corn',
  action: 'wait',
  deliveryMonth: SEP.month,
  sizeT: 0,
  sizeRangeT: [0, 15_000],
  instrument: 'none',
  window: { from: '2026-11-11', to: '2026-11-30' },
  tranches: { count: 0, cadenceDays: 0, completeBy: '2026-11-30' },
  confidence: 'low',
  validation: gateAt('corn', WAIT_H),
  evidence: [
    { kind: 'seasonal', label: 'Jul → Oct harvest low', value: '−6.2 % mean, 69 % of years (16 y)', asOf: ASOF, stance: 'supports', modeled: false, source: 'ZC continuous 2010–2026' },
    { kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (cover may go to the maximum)', asOf: ASOF, stance: 'contradicts', modeled: true, source: 'contract_bars ZC front, CPIAUCSL' },
    forecastChip(WAIT_H, 'absent'),
    { kind: 'cot', label: 'Managed-money net position', value: 'Delayed to Mon 16-Nov', asOf: '2026-10-21', stance: 'absent', modeled: false, source: 'CFTC COT (disaggregated)' },
  ],
  counterArgument: 'At the 27th percentile the value trigger says cover may go to the maximum; waiting for the harvest low has failed in 5 of 16 years, most recently 2020/21 when Chinese buying removed the dip.',
  agreementScore: 0.5,
  clips: [
    { rule: 'release_blackout', before: 15_000, after: 0, reason: 'WASDE-677 due 01:00 PHT Wed 11-Nov: no new positions until the release' },
    { rule: 'liquidity', before: 15_000, after: 0, reason: 'ZCU27 open interest 4,120 lots, below the 10,000-lot floor for a 118-lot layer' },
  ],
  coverage: { current: SEP.pct.priceProtected!, target: SEP.band!.targetPct, min: SEP.band!.minPct, max: SEP.effectiveMaxPct!, p10Cap: SEP.p10CapPct! },
  expectedSavingVsRatablePhp: { value: null, ciLow: null, ciHigh: null },
  worstCasePhp: null,
  notionalUsd: 0,
  notionalPhp: 0,
  fxRate: BUDGET_FX,
  ladder: 'physical',
  requiredTier: requiredTier(0, 'physical', false, POLICY.doa),
  approvalId: null,
  state: null,
  allowedActions: [],
  blockedReason: 'No tonnes to submit: the recommendation is to wait',
  policyVersion: POLICY_VERSION,
  text: `Wait on ${shortMonth(SEP.month)}: cover sits at the band minimum, the harvest-low window favours later buying, and both the release blackout and ZCU27 liquidity clip the 15 kt the model proposed to zero. Re-assess after WASDE-677 (11-Nov) and the COT (16-Nov).`,
  modeled: true,
}
/** Gap to the reachable target (band target clipped by the effective maximum) and to the raw band target. */
const COVERAGE_GAP: CoverageGapRow[] = CORN_LADDER.cells.map((c) => ({
  month: c.month,
  bucket: c.bucket,
  r50: c.r50,
  r10: c.r10,
  priceProtectedPct: c.pct.priceProtected,
  targetPct: c.band?.targetPct ?? null,
  minPct: c.band?.minPct ?? null,
  maxPct: c.band?.maxPct ?? null,
  effectiveMinPct: c.effectiveMinPct,
  effectiveMaxPct: c.effectiveMaxPct,
  p10CapPct: c.p10CapPct,
  gapToTargetT: c.band && c.effectiveMaxPct != null ? (Math.min(c.band.targetPct, c.effectiveMaxPct) / 100) * c.r50 - c.priceProtectedT : null,
  gapToBandTargetT: c.band ? (c.band.targetPct / 100) * c.r50 - c.priceProtectedT : null,
  status: c.status,
}))
const SUB_DATES = monthRange('2025-12', 12)
const SUB_CORN = [20_980, 21_240, 21_510, 21_320, 21_690, 22_040, 21_780, 21_310, 20_860, 20_420, 20_310, 20_640]
const SUB_WHEAT = [17_420, 17_610, 17_950, 17_880, 18_120, 18_460, 18_210, 17_830, 17_540, 17_260, 17_150, 17_180]
const SUBSTITUTION: StrategyView['substitution'] = {
  dates: SUB_DATES,
  ratio: SUB_DATES.map((_, i) => r3(SUB_WHEAT[i] / SUB_CORN[i])),
  wheatLandedPhpT: SUB_WHEAT,
  cornLandedPhpT: SUB_CORN,
  thresholds: { poultry: POLICY.substitution.meRatio.poultry, swine: POLICY.substitution.meRatio.swine, hurdlePct: POLICY.substitution.hurdlePct },
  current: { ratio: r3(SUB_WHEAT[11] / SUB_CORN[11]), verdict: 'wheat', asOf: ASOF },
  pool: POOL,
  shadowPrices: null,
  lpStatus: 'not_run',
}
const bt = (strategy: StrategyBacktestResult['strategy'], achieved: number, saving: number, lo: number, hi: number, pBeat: number | null, worst: number | null, cfar: number | null, turnover: number | null, perm: StrategyBacktestResult['permutation']): StrategyBacktestResult => ({
  commodity: 'corn',
  strategy,
  periodFrom: '2018-06',
  periodTo: '2026-10',
  achievedPhpPerT: achieved,
  ratablePhpPerT: 19_640,
  savingPhpPerT: { mean: saving, ciLo: lo, ciHi: hi },
  pBeatRatable: pBeat,
  worst12m: worst,
  cfar95: cfar,
  turnover,
  permutation: perm,
  regimes: [{ name: 'El Niño', months: 22, savingExRegime: saving == 0 ? null : r0(saving * 0.9) }],
  modeledComponents: ['freight proxy route', 'Gulf basis', 'budget FX strip'],
  path: ['2026-09', '2026-10'].map((month, i) => ({ month, achieved: achieved + 40 * i, ratable: 19_640 + 35 * i, coverage: 0.55 + 0.05 * i })),
})
const BACKTEST: StrategyView['backtest'] = {
  line: 'corn',
  period: { from: '2018-06', to: '2026-10' },
  nYears: 8.4,
  results: [
    bt('ratable', 19_640, 0, 0, 0, null, 0, 2_310, 1, null),
    bt('budget_lock', 19_920, -280, -610, 50, 0.41, -1_140, 1_880, 0.6, null),
    bt('ladder_time', 19_410, 230, -90, 550, 0.62, -820, 2_050, 1.4, null),
    bt('ladder_model', 19_180, 460, 110, 810, 0.71, -760, 2_120, 1.9, { pValue: 0.08, nullMean: 40, null95: 410, nShifts: 480 }),
    bt('perfect_foresight', 17_950, 1_690, 1_420, 1_960, 1, 0, 1_640, 2.6, null),
  ],
  permutationP: 0.08,
  regimeRobust: true,
}
const CFAR: StrategyView['cfar'] = {
  horizonMonths: HORIZON.corn! + 1,
  before: CFAR_LINE.corn ?? fail('corn has no simulated cost'),
  after: CFAR_CORN_AFTER,
  budgetPhp: mcBudget('corn'),
  method: `Correlated lognormal Monte Carlo (shared/procurement/rng.ts mulberry32 + Cholesky, ${FACTORS.length} factors), the futures curve as the expected path; open tonnes × landed cost per served ladder month vs open tonnes × budget`,
  nPaths: N_PATHS,
  seed: SEED,
  earningsAtRisk: { quarterlyMtmSwing95Php: EAR95_PHP, derivativeNotionalUsd: DERIV_NOTIONAL_USD, note: '95 % quarterly MTM loss of the non-hedge-accounted derivative book (ZC and ZM futures, the ZW call at its Black-76 delta) from the same paths' },
  byCommodity: LADDER_LINES.filter((l) => CFAR_LINE[l]).map((l) => ({ commodity: l, expectedPhp: CFAR_LINE[l]!.expectedPhp, cfar95Php: CFAR_LINE[l]!.cfar95Php, openTonnes: mcOpenT(l) })),
}
const DOY_TICKS = [1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335].map((doy, i) => ({ doy, label: MONTH_SHORT[i] }))
const SEASONAL: StrategyView['seasonal'] = {
  envelope: Array.from({ length: 13 }, (_, i) => {
    const doy = 1 + i * 30
    const p50 = r2(100 + 4.5 * Math.sin(((doy - 60) / 365) * 2 * Math.PI) - (doy > 200 && doy < 300 ? 3 : 0))
    return { doy, p10: r2(p50 - 7.5), p25: r2(p50 - 3.6), p50, p75: r2(p50 + 3.4), p90: r2(p50 + 7.1), mean: r2(p50 + 0.3) }
  }),
  current: { year: 2026, points: Array.from({ length: 11 }, (_, i) => ({ doy: 1 + i * 30, value: r2(102 - i + (i % 3) * 0.8) })) },
  monthTicks: DOY_TICKS,
  windows: [
    { entryMonth: '2027-07', exitMonth: '2027-10', meanPct: -6.2, winRate: 0.69, years: 16, oos: 'passed' },
    { entryMonth: '2027-02', exitMonth: '2027-04', meanPct: 4.1, winRate: 0.63, years: 16, oos: 'failed' },
  ],
  unit: 'Index (1 Jan = 100), ZC continuous front',
  provenance: { source: 'contract_bars ZC continuous, 2010–2026', asOf: ASOF },
}
const CAL_LABEL: Record<SignalKey, string> = { value: 'Value (inflation-adjusted percentile)', seasonal: 'Seasonal window', forecast: 'Validated model tilt', carry: 'Carry (curve vs physical carry)', cot: 'Positioning (COT)' }
const STRATEGY_CORN: StrategyView = {
  ...STAMP,
  asset: 'corn',
  line: 'corn',
  lines: ['corn'],
  asOf: ASOF,
  runId: 14,
  policyVersion: POLICY_VERSION,
  calendar: {
    months: MONTHS12,
    components: SIGNAL_KEYS.map((key) => ({
      key,
      label: CAL_LABEL[key],
      weight: SIGNAL_WEIGHTS[key],
      scores: CAL_SCORES[key],
      gated: key === 'cot',
      gateReason: key === 'forecast' ? FORECAST_GATE_REASON : key === 'cot' ? 'COT delayed to Mon 16-Nov (CFTC backlog)' : null,
    })),
    total: CAL_TOTAL,
  },
  seasonal: SEASONAL,
  carry: { spreadUsdT: 3.4, physicalCarryUsdT: 4.9, verdict: 'buy_deferred_paper', trending: false, asOf: ASOF, modeled: true },
  recommendations: [REC_LAYER, REC_WAIT],
  coverageGap: COVERAGE_GAP,
  substitution: SUBSTITUTION,
  landed: LANDED_CORN,
  backtest: BACKTEST,
  cfar: CFAR,
  provenance: prov('proc_strategy_runs #14 (2026-11-06) over coverage ladder v1 and forecast run #12', true),
}

// ── Book ─────────────────────────────────────────────────────────────────────
/**
 * Mark-to-market of the open book (contracted and hedged tonnes not yet delivered): the covered
 * tonnes valued at the line's served landed cost (the same figure the Overview row shows) vs its
 * budget. Every peso figure is adverse-positive (cost above budget), so the hedge results are
 * served with their P&L sign flipped: a hedge gain lowers the cost and reads negative. Split
 * shares are modeled inputs.
 */
const MTM_SPLIT: Record<PpvComponent, number> = { price: 0.62, basis: 0.08, freight: 0.12, fx: 0.15, volume: 0.03, other: 0 }
/** Realised hedge P&L this fiscal year, gain positive (hand input; served sign-flipped). */
const HEDGE_REALISED_PNL: Partial<Record<ProcCommodityId, number>> = { corn: 12_400_000, soymeal: -3_100_000 }
const MTM: MtmRow[] = LADDERS.filter((l) => l.commodity !== 'molasses').map((l) => {
  const covered = sum(l.cells.map((c) => c.priceProtectedT - c.inventoryT))
  const physicalBudgetPhp = covered * BUDGET_PHP[l.commodity]!
  const physicalCurrentPhp = covered * LANDED_PHP[l.commodity]!
  const hedgeMtmPhp = -sum(HEDGE_ROWS.filter((h) => h.line === l.commodity && h.mtmPhp != null).map((h) => h.mtmPhp!))
  const hedgeRealisedPhp = -(HEDGE_REALISED_PNL[l.commodity] ?? 0)
  const physicalVariancePhp = physicalCurrentPhp - physicalBudgetPhp
  return {
    line: l.commodity,
    asset: l.asset,
    physicalBudgetPhp,
    physicalCurrentPhp,
    physicalVariancePhp,
    hedgeRealisedPhp,
    hedgeMtmPhp,
    netPhp: physicalVariancePhp + hedgeRealisedPhp + hedgeMtmPhp,
    varianceSplit: { price: physicalVariancePhp * MTM_SPLIT.price, basis: physicalVariancePhp * MTM_SPLIT.basis, freight: physicalVariancePhp * MTM_SPLIT.freight, fx: physicalVariancePhp * MTM_SPLIT.fx, volume: physicalVariancePhp * MTM_SPLIT.volume },
    asOf: ASOF,
  }
})
const BASIS_DATES = monthRange('2025-12', 12)
const BASIS: BasisSeries[] = [
  {
    id: 'BASIS_GULF_CORN',
    label: 'Gulf corn basis (IMF FOB − CBOT front)',
    dates: BASIS_DATES,
    local: [219.4, 221.8, 224.1, 222.6, 226.9, 230.2, 227.4, 221.9, 216.8, 213.1, 212.4, 215.6],
    reference: CORN_HIST_12,
    unit: 'USD/t',
    localLabel: 'IMF US Gulf FOB maize (monthly)',
    referenceLabel: 'CBOT corn front, monthly average',
    sources: [src('FRED PMAIZMTUSDM', 'https://fred.stlouisfed.org/series/PMAIZMTUSDM', '2026-10-31'), src('contract_bars ZC front', null, ASOF)],
    note: 'Modeled proxy basis: the Gulf FOB is a monthly IMF average, not a daily quote',
    modeled: true,
  },
  {
    id: 'HRW_SRW_SPREAD',
    label: 'HRW – SRW wheat spread (KE − ZW front)',
    dates: BASIS_DATES,
    local: [598.5, 604.2, 611.8, 607.4, 615.9, 622.3, 618.7, 609.1, 598.4, 589.6, 584.2, 591.3],
    reference: [552.1, 556.8, 563.2, 558.9, 566.4, 571.8, 567.3, 559.6, 550.2, 542.7, 538.1, 546.5],
    unit: '¢/bu',
    localLabel: 'KC HRW wheat front (KE)',
    referenceLabel: 'CBOT SRW wheat front (ZW)',
    sources: [src('Yahoo KE=F, ZW=F monthly averages', 'https://finance.yahoo.com/quote/KE=F', ASOF)],
    note: `Spread in ¢/bu; USD/t = ¢/bu × ${UNIVERSE.wheat.tonneFactor}`,
    modeled: false,
  },
]
const LIMITS = (['physical', 'derivative'] as ApprovalLadder[]).flatMap((ladderId) =>
  PERSONAS.map((persona) => {
    const limitPhp = doaLimitPhp(POLICY.doa, ladderId, persona)
    return { ladder: ladderId, persona, limitPhp, limitUsd: usdEquivalent(limitPhp, BUDGET_FX) }
  }),
)
const POLICY_VIEW: BookView['policy'] = { version: POLICY_VERSION, setAt: '2026-11-01T00:00:00Z', setBy: 'system', note: 'v1 seeded from DEFAULT_POLICY (proposal; calibrate with the client treasury)', fxRate: BUDGET_FX, fxSource: 'Budget rate (12M forward strip, Modeled)', limits: LIMITS, policy: POLICY }
const BOOK_VIEW: BookView = {
  ...STAMP,
  asOf: ASOF,
  demo: DEMO,
  contracts: CONTRACT_ROWS,
  hedges: HEDGE_ROWS,
  inventory: INVENTORY,
  suppliers: SUPPLIERS,
  ladders: LADDERS,
  pool: POOL,
  mtm: MTM,
  basis: BASIS,
  approvals: APPROVALS,
  audit: { rows: AUDIT, verify: { ok: true, rows: AUDIT.length, brokenAt: null, head: AUDIT[AUDIT.length - 1].rowHash } },
  policy: POLICY_VIEW,
  provenance: prov('proc_contracts, proc_fixations, proc_hedges, proc_inventory, proc_approvals, proc_audit_log (DEMO)', true, 'Fictional book, never a statement about the client positions'),
}

// ── Committee report ─────────────────────────────────────────────────────────
const PPV_LEG_META: Record<PpvComponent, { label: string; modeled: boolean; note: string | null }> = {
  price: { label: 'Futures price vs budget', modeled: false, note: null },
  basis: { label: 'Basis vs budget', modeled: true, note: 'Gulf basis modeled' },
  freight: { label: 'Freight vs budget', modeled: true, note: 'Proxy route freight' },
  fx: { label: 'FX vs budget rate', modeled: false, note: 'Peso weaker than the FY2026 budget rate' },
  volume: { label: 'Volume vs plan', modeled: true, note: null },
  other: { label: 'Other', modeled: true, note: null },
}
const PPV_LEGS: BridgeLeg[] = PPV_COMPONENTS.map((key) => ({ key, ...PPV_LEG_META[key], phpT: ppvOfComponent(key) }))
const ALL_CELLS = LADDERS.flatMap((l) => l.cells)
const REPORT: CommitteeReportView = {
  ...STAMP,
  asOf: ASOF,
  period: 'November 2026 (WASDE-676 cycle)',
  preparedBy: 'head_procurement',
  fx: FX_TILE,
  sixNumbers: {
    requirement12mT: { value: OVERVIEW.totals.requirementT, state: 'modeled', derivationId: null },
    priceProtectedPct: (100 * sum(ALL_CELLS.map((c) => c.priceProtectedT))) / sum(ALL_CELLS.map((c) => c.r50)),
    landedVsBudgetPct: (100 * (LANDED_CORN_PHP - BUDGET_CORN)) / BUDGET_CORN,
    ppvYtdPhp: OVERVIEW.totals.ppvYtdPhp,
    cfar95Php: OVERVIEW.totals.cfar95Php,
    skillVsFutures: { value: ENSEMBLE_H3.rrmse, scoredOrigins: OUTLOOK_CORN.scoredOrigins, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: OUTLOOK_CORN.trackRecordBuilding },
  },
  decisions: [REC_LAYER],
  // Trimmed: the corn ladder's next quarter; the other lines keep their summary only.
  ladders: LADDERS.map((l) => ({ ...l, cells: l.commodity === 'corn' ? l.cells.slice(0, 3) : [] })),
  ppvBridge: { legs: PPV_LEGS, totalPhp: PPV_TOTAL },
  exposure: {
    openT: OPEN_T,
    openPhp: OPEN_PHP,
    cfar95Php: CFAR_GROUP.cfar95Php,
    pOverBudget: CFAR_GROUP.pOverBudget,
    fxOpenUsd: sum(ALL_CELLS.map((c) => (c.openUsdExposure == null ? 0 : Math.max(0, c.openUsdExposure - c.fxHedgedUsd)))),
    earningsAtRiskPhp: EAR95_PHP,
  },
  scorecard: [
    { line: 'corn', asset: 'corn', h3: skillCell('corn', 3), h6: skillCell('corn', 6), h12: skillCell('corn', 12) },
    { line: 'milling_wheat', asset: 'wheat', h3: skillCell('milling_wheat', 3), h6: skillCell('milling_wheat', 6), h12: skillCell('milling_wheat', 12) },
    { line: 'feed_wheat', asset: 'wheat', h3: skillCell('feed_wheat', 3), h6: skillCell('feed_wheat', 6), h12: skillCell('feed_wheat', 12) },
    { line: 'soymeal', asset: 'soymeal', h3: skillCell('soymeal', 3), h6: skillCell('soymeal', 6), h12: skillCell('soymeal', 12) },
    { line: 'malt', asset: 'barley', h3: skillCell('malt', 3), h6: skillCell('malt', 6), h12: null },
  ],
  derivations: [REQ_CORN],
  sources: [SMC_17Q, SMC_17A, GAIN, BOI, BSP, AMS, src('SMC preliminary prospectus, 2026-07-06, p. 94 (hedging policy: up to 20 % of wheat and soybean meal requirements)', null, '2026-07-06'), src('USDA WASDE-676', 'https://www.usda.gov/oce/commodity/wasde', '2026-10-09')],
  methodology: [
    'Requirements: coefficient model (feed tonnage × inclusion by species) with a scale prior and a horizon-shaped P10/P90 band; client figures replace modeled ones where supplied.',
    'Coverage: inventory → fixed physical → basis-fixed → derivatives (delta-adjusted) → open; the price-protected share is tested against the policy band with the P10 cap as a hard ceiling.',
    'Landed cost: FOB (futures + basis) + proxy-route freight + insurance → CIF × BSP rate → duty, port and inland legs; VAT base per NIRC s.107, COGS view when creditable.',
    `Forecasts: expanding-window backtest since 2018-06 against the futures-implied strip; a method tilts a recommendation only where rRMSE < 1 and the Diebold–Mariano (HLN) p < 0.10 on ≥ ${MIN_SCORED_ORIGINS} origins (corn passes at h1–h${Math.max(...CORN_PASSED_H)}).`,
    `Risk: ${N_PATHS.toLocaleString('en-US')} correlated lognormal paths (seed ${SEED}), the futures curve as the expected path; CFaR95 is the 95th-percentile cost less the expected cost of the open tonnes at landed cost; pOverBudget counts the paths above open tonnes × budget; earnings-at-risk is the 95 % quarterly MTM loss of the derivative book from the same paths.`,
  ],
  provenance: prov('server/procurement/views.ts report composer (DEMO)', true, 'All volumes modeled unless marked Client figure'),
}

// ── Meta ─────────────────────────────────────────────────────────────────────
const META: ProcMeta = {
  commodities: Object.values(PROC_COMMODITIES),
  businessUnits: BUSINESS_UNITS,
  buckets: HORIZON_BUCKETS,
  personas: PERSONAS.map((id) => ({ id, label: PERSONA_LABEL[id], physicalLimitPhp: DEFAULT_DOA.physicalPhp[id], derivativeLimitPhp: DEFAULT_DOA.derivativePhp[id] })),
  policyVersion: POLICY_VERSION,
  authenticated: false,
  demo: DEMO,
  provenance: prov('shared/procurement.ts registries + proc_policy_versions v1', false),
}

// ── Write ────────────────────────────────────────────────────────────────────
const FIXTURE: Record<string, unknown> = {
  '/views/overview': OVERVIEW,
  '/views/requirements?asset=corn': REQUIREMENTS_CORN,
  '/views/outlook?asset=corn': OUTLOOK_CORN,
  '/views/outlook?asset=barley': OUTLOOK_BARLEY,
  '/views/strategy?asset=corn': STRATEGY_CORN,
  '/views/book': BOOK_VIEW,
  '/views/report': REPORT,
  [`/derivations/${REQ_CORN.id}`]: REQ_CORN,
  [`/derivations/${FX_BUDGET.id}`]: FX_BUDGET,
  [`/derivations/${FREIGHT_DERIVATION.id}`]: FREIGHT_DERIVATION,
  '/meta': META,
}
const SORTED = Object.fromEntries(Object.entries(FIXTURE).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** A non-finite number would serialise as null and hide a broken tie: refuse to write it. */
function assertFinite(v: unknown, path: string): void {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(`${path} is ${v}`)
  } else if (Array.isArray(v)) v.forEach((x, i) => assertFinite(x, `${path}[${i}]`))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) assertFinite(x, `${path}.${k}`)
}
assertFinite(SORTED, '')

const INLINE_OBJECT = 1000
const INLINE_ARRAY = 1000
/** Numbers are written with 12 significant digits: every tie holds to 1e-9 and float noise (87.60000000000001) never reaches the file. */
const num = (x: number): number => Number(x.toPrecision(12))
/** 2-space indented JSON with one record per line: arrays of primitives and objects up to 1,000 characters stay on one line (a cell, a contract, an approval), containers expand. */
function stringify(v: unknown, indent = ''): string {
  if (typeof v === 'number') return JSON.stringify(num(v))
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  const inner = `${indent}  `
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]'
    const parts = v.map((x) => stringify(x, inner))
    const flat = `[${parts.join(', ')}]`
    if (!flat.includes('\n') && flat.length <= (v.every((x) => x === null || typeof x !== 'object') ? INLINE_ARRAY : INLINE_OBJECT)) return flat
    return `[\n${parts.map((p) => inner + p).join(',\n')}\n${indent}]`
  }
  const entries = Object.entries(v).filter(([, x]) => x !== undefined)
  if (entries.length === 0) return '{}'
  const parts = entries.map(([k, x]) => `${JSON.stringify(k)}: ${stringify(x, inner)}`)
  const flat = `{ ${parts.join(', ')} }`
  if (!flat.includes('\n') && flat.length <= INLINE_OBJECT) return flat
  return `{\n${parts.map((p) => inner + p).join(',\n')}\n${indent}}`
}
const text = `${stringify(SORTED)}\n`
if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(SORTED, (_k, v: unknown) => (typeof v === 'number' ? num(v) : v))) fail('the compact printer did not round-trip the fixture')
const bytes = Buffer.byteLength(text, 'utf8')
if (bytes > SIZE_BUDGET_BYTES) {
  const kb = (v: unknown) => `${(Buffer.byteLength(stringify(v), 'utf8') / 1024).toFixed(1)} KB`
  const breakdown = Object.entries(SORTED).map(([k, v]) => `${k} ${kb(v)}: ${Object.entries(v as object).map(([sk, sv]) => `${sk} ${kb(sv)}`).join(', ')}`)
  fail(`fixture is ${bytes} bytes, above the ${SIZE_BUDGET_BYTES}-byte budget:\n  ${breakdown.join('\n  ')}`)
}
writeFileSync(OUT, text)

const CELL_COUNT = sum(LADDERS.map((l) => l.cells.length))
console.log(`wrote ${OUT}: ${(bytes / 1024).toFixed(1)} KB, ${Object.keys(SORTED).length} payloads`)
console.log(`counts: contracts ${CONTRACTS.length}, fixations ${FIXATIONS.length}, inventory ${INVENTORY.length}, hedges ${HEDGE_INPUTS.length}, suppliers ${SUPPLIERS.length}, ladders ${LADDERS.length} (${CELL_COUNT} cells), pool months ${POOL.cells.length}, approvals ${APPROVALS.length}, audit rows ${AUDIT.length}, alerts ${ALERTS.length}, derivations ${Object.keys(SORTED).filter((k) => k.startsWith('/derivations/')).length}, skill cells ${sum(SKILL_GRIDS.map((g) => g.cells.length))}, Monte Carlo paths ${N_PATHS}`)
console.log(`corn ladder: ${CORN_LADDER.cells.map((c) => `${shortMonth(c.month)} ${pct1(c.pct.priceProtected)}% ${c.status}${c.breaches.length ? ` [${c.breaches.join(',')}]` : ''}`).join(' | ')}`)
console.log(`others: ${LADDERS.filter((l) => l.commodity !== 'corn').map((l) => `${l.commodity} ${l.cells.map((c) => `${shortMonth(c.month)} ${pct1(c.pct.priceProtected)}% ${c.status}`).join(', ')}`).join(' | ')}`)
console.log(`landed corn US ${r2(LANDED_CORN_PHP)} PHP/t (budget ${BUDGET_CORN}); CFaR corn p5/p50/p95 ${[CFAR.before.p5Php, CFAR.before.p50Php, CFAR.before.p95Php].map((v) => (v / 1e9).toFixed(2)).join('/')} bn vs budget ${(CFAR.budgetPhp! / 1e9).toFixed(2)} bn, pOverBudget ${CFAR.before.pOverBudget} → after ${CFAR.after!.pOverBudget}; group cfar95 ${(CFAR_GROUP.cfar95Php / 1e9).toFixed(2)} bn, pOverBudget ${CFAR_GROUP.pOverBudget}; EaR95 ${(EAR95_PHP / 1e6).toFixed(1)} M`)
console.log(`approvals: ${APPROVALS.map((a) => `${a.id}:${a.state}:${a.requiredTier}:${a.allowedActions.join('/') || '-'}`).join(' ')}; option mark ${r2(OPTION_MARK)}¢ delta ${r3(OPTION_DELTA)}; gates ${JSON.stringify(CORN_BUCKETS)}`)
