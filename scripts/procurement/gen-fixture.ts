/// <reference types="node" />
// Generator of src/features/procurement/__fixtures__/smc-demo.json: the demo payloads the
// Commodity Procurement pages render until the BFF (server/procurement/views.ts) exists, keyed by
// API path. Run from the repo root with `npm run proc:fixture`. The demo INPUTS the seed shares —
// the requirement model (annual tonnes per line, the business-unit split, the seasonal indices,
// the scale priors), the demo book (suppliers, stock on hand, contracts with their fixations,
// hedges) and the 2026-11-06 snapshot prices — come from shared/procurement/demo-book.ts, so the
// demo database and this fixture agree on every shared input. Hand-written HERE are the page-only
// inputs (they are the fixture's own and differ from the seed's: seven approvals with their own
// titles against the seed's six, `req_<line>_12m` derivation ids against the server's
// `sum:line:…` / `req:<line>:<bu>:<month>` anchors): the
// research anchors, the approvals and audit events as the pages show them, the policy
// (DEFAULT_POLICY as version 1), the forward strip, the regime flags, the forecast skill table and
// the purchase-price-variance matrix. Everything else is DERIVED by the hub engines so the fixture
// can never disagree with them:
//   - coverageLadder() / poolCoverage() build every served ladder month (the as-of month included);
//   - landedCost() builds every waterfall leg and origin row; freightUsdT() the freight derivation;
//   - black76Call() marks the option hedge and prices its delta; lotTonnes() sizes hedge tonnes;
//   - requiredTier() / allowedActions() stamp the approvals; validationStatus() every promotion gate;
//   - driverOf() / driverNotes() (shared/procurement/drivers.ts, the BFF's own builders) word the
//     requirement view's driver panels and the sentence naming the mapped series it does not show;
//   - one seeded Monte Carlo over rng.ts (mulberry32 + Cholesky, seed 20261108, 2,000 correlated
//     lognormal paths, the futures curve as the expected path) yields the strategy CFaR block, the
//     per-line and group cost-at-risk, the earnings-at-risk of the derivative book and every
//     pOverBudget on one tonnage base: open tonnes × landed cost against open tonnes × budget;
//   - the coverage alerts are read off the served ladders; one Diebold–Mariano p-value per (line,
//     target, horizon) is copied to every surface (skill grid, leaderboard, scorecard, evidence
//     chips, calendar gate reasons);
//   - the committee report follows server/procurement/report.ts's definitions (Stage 11): one window,
//     the first 12 cells of every served ladder (every served cell here), for the price protection,
//     the exposure and the ladders (each summary's breach count over the cells served); the decision
//     rule (each line's earliest card of the window needing the CFO or the risk committee by notional,
//     three at most, filled from the Overview's next actions, read-only); the group window sum its
//     requirement opens, served among its derivations (one input per line here: the Overview's
//     12-month P50); the PPV bridge empty while the PPV YTD is null; a scorecard row per report line
//     through its price run; a methodology of rules that never claims a forecast passes, whose
//     governance sentence reads the policy's breach route and says what the decisions shown are, and
//     whose cost-at-risk sentence describes THIS fixture's Monte Carlo (centred on the landed cost, the
//     budget only its comparison base), not the mark job's reference curve;
//   - a recommendation reads the forecast cell at its ORIGIN-based horizon (Stage 9 decision 1) and its
//     validation follows decision 2: the gate where a tilt is allowed, else the strategy backtest's status.
// Deterministic by construction (no clock, no Math.random): running it twice yields a
// byte-identical file. The JSON is sorted by API path and written with 2-space indentation for the
// containers and one record per line (a cell, a contract, an approval: objects up to 1,000
// characters and arrays of primitives stay inline), numbers at 12 significant digits, so the file
// keeps under the 175 KB fixture budget; it refuses to write a file over that budget.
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
  type CoverageStatus,
  type Derivation,
  type FreightRoute,
  type FxQuote,
  type Hedge,
  type HedgeRoot,
  type LandedCostInput,
  type Origin,
  type Persona,
  type ProcCommodityId,
  type ProcMeta,
  type ResolvedRequirement,
  type ScalePrior,
  type SourceConfidence,
  type SourceRef,
  type TariffApplied,
  type WaterfallKey,
  type WaterfallStep,
} from '../../shared/procurement.js'
import { UNIVERSE, usdPerTonne, type AssetId } from '../../shared/universe.js'
import type { Provenance } from '../../shared/api.js'
import { procSeries } from '../../shared/procurement/series.js'
import { driverIdsFor, driverNotes, driverOf, driverPointsAt } from '../../shared/procurement/drivers.js'
import { coverageLadder, poolCoverage } from '../../shared/procurement/coverage.js'
import { freightUsdT, landedCost, stepsSumCheck } from '../../shared/procurement/landedCost.js'
import { black76Call, black76Put, zeroCostPutStrike } from '../../shared/procurement/black76.js'
import { chooseHedgeStructure, evaluateStructures, type StructurePricing } from '../../shared/procurement/hedgeStructure.js'
import { hedgePlan, reportPlan, type PlanRec } from '../../shared/procurement/hedgePlan.js'
import { optionExpiry } from '../../shared/procurement/optionExpiry.js'
import type { RecommendationHedge } from '../../shared/procurement/strategy.js'
import {
  DEMO_AS_OF,
  DEMO_CONTRACTS,
  DEMO_FIXATIONS,
  DEMO_FX,
  DEMO_HEDGES,
  DEMO_INVENTORY,
  DEMO_KE_HEDGE,
  DEMO_OPTION,
  DEMO_OPTION_DELTA,
  DEMO_PLAN,
  DEMO_REQUIREMENT_MODELS,
  DEMO_SETTLES,
  DEMO_SUPPLIERS,
  contractCode,
  type DemoSupplier,
} from '../../shared/procurement/demo-book.js'
import { choleskyShrunk, correlatedNormals, mulberry32, quantile } from '../../shared/procurement/rng.js'
import { HORIZON_BUCKET_IDS, priceRunLine, validationStatus, type FvaStep, type HorizonBucket, type LeaderboardRow, type ValidationStatus } from '../../shared/procurement/forecast.js'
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
/** 190 KB since the options program (175 KB since Stage 11, 150 KB before): the strategy view serves the Monthly plan (twelve corn months with their layers, about 8 KB) and each card its lock / call / collar comparison. */
const SIZE_BUDGET_BYTES = 190 * 1024

// ── Constants ────────────────────────────────────────────────────────────────
const ASOF = DEMO_AS_OF
const ASOF_MONTH = '2026-11'
const SPOT = DEMO_FX.usdPhp
const BUDGET_FX = 63.65
const FWD12 = 64.111
const AUDUSD = DEMO_FX.audUsd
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
/** The 12-month figures of the overview: the as-of month and eleven more (server/procurement/views.ts SUMMARY_MONTHS). */
const SUMMARY_WINDOW = MODEL_MONTHS.slice(0, 12)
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
const fail = (msg: string): never => {
  throw new Error(msg)
}

// ── Snapshot prices (2026-11-06 settles, shared with the seed) ──────────────
const ZC_SETTLES: Record<string, number> = DEMO_SETTLES.ZC ?? fail('the demo book has no ZC strip')
/** ZWH27 settle, ¢/bu: the underlying of the milling-wheat call. */
const ZW_H27 = DEMO_SETTLES.ZW?.['2027-03'] ?? fail('the demo book has no ZWH27 settle')
/** ZMN27 settle, $/st: the mark of the soybean-meal futures. */
const ZM_N27 = DEMO_SETTLES.ZM?.['2027-07'] ?? fail('the demo book has no ZMN27 settle')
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

// ── Requirement model (inputs shared with the seed) ─────────────────────────
const modelOf = (line: ProcCommodityId) => DEMO_REQUIREMENT_MODELS.find((m) => m.commodity === line) ?? null
/** The lines in the demo book's order, ethanol (no model) last: the order the overview totals are summed in. */
const MODEL_LINES: ProcCommodityId[] = [...DEMO_REQUIREMENT_MODELS.map((m) => m.commodity), 'ethanol']
const ANNUAL = Object.fromEntries(MODEL_LINES.map((l) => [l, modelOf(l)?.annualT ?? null])) as Record<ProcCommodityId, number | null>
const SEASON: Partial<Record<ProcCommodityId, number[]>> = Object.fromEntries(DEMO_REQUIREMENT_MODELS.map((m) => [m.commodity, coef(m.seasonCoefficientId).profile!]))
const SCALE_PRIOR: Partial<Record<ProcCommodityId, ScalePrior>> = Object.fromEntries(DEMO_REQUIREMENT_MODELS.map((m) => [m.commodity, m.scalePrior]))
const BU_SHARE = Object.fromEntries(MODEL_LINES.map((l) => [l, modelOf(l)?.shares ?? []])) as Record<ProcCommodityId, { bu: BusinessUnitId; share: number }[]>
/** Client plan rows: the B-MEG group feed-mill turnaround, low case 25 % of P50 (every corn business unit, so the cell resolves to `plan`). */
const PLAN_MONTH = DEMO_PLAN.month

function requirementCells(line: ProcCommodityId, months: string[]): RequirementCell[] {
  const annual = ANNUAL[line] ?? fail(`${line} has no requirement model`)
  const idx = SEASON[line] ?? fail(`${line} has no seasonal index`)
  const cells: RequirementCell[] = []
  for (const m of months) {
    const h = monthsAhead(ASOF_MONTH, m)
    for (const { bu, share } of BU_SHARE[line]) {
      const p50 = r0((annual / 12) * idx[calMonth(m) - 1] * share)
      const band = requirementBand(p50, h)
      const plan = line === DEMO_PLAN.commodity && m === PLAN_MONTH
      cells.push({ line, bu, month: m, p10: plan ? r0(DEMO_PLAN.p10Share * p50) : r0(band.p10), p50, p90: r0(band.p90), source: plan ? 'plan' : 'modeled', state: plan ? 'client' : 'modeled', derivationId: plan ? null : `req_${line}_12m` })
    }
  }
  return cells
}
const CELLS: Partial<Record<ProcCommodityId, RequirementCell[]>> = Object.fromEntries(LADDER_LINES.map((line) => [line, requirementCells(line, MODEL_MONTHS)]))
const resolvedRows = (line: ProcCommodityId): ResolvedRequirement[] =>
  CELLS[line]!.map((c) => ({ commodity: line, entityId: c.bu, month: c.month, p10: c.p10, p50: c.p50, p90: c.p90, sourceUsed: c.source, lineIds: [`req_${line}_${c.bu}_${c.month}`] }))

// ── Book inputs (shared with the seed): suppliers, stock on hand, contracts (+ fixations), hedges ──
const SUPPLIER_INPUTS: DemoSupplier[] = DEMO_SUPPLIERS
const supplierName = (id: string | null) => SUPPLIER_INPUTS.find((s) => s.id === id)?.name ?? null
const INVENTORY = DEMO_INVENTORY
const CONTRACTS = DEMO_CONTRACTS
const FIXATIONS = DEMO_FIXATIONS
const fixedTonnes = (c: Contract) => (c.priceType === 'fixed' ? c.quantityT : sum(FIXATIONS.filter((f) => f.contractId === c.id).map((f) => f.tonnes)))

/** The milling-wheat call's Black-76 mark on the shared inputs (its delta rides on the hedge row). */
const OPTION_MARK = black76Call(DEMO_OPTION.F, DEMO_OPTION.K, DEMO_OPTION.sigma, DEMO_OPTION.T, DEMO_OPTION.r)
/** The seed's book: the shared hedges plus the KE strip hedge (server/procurement/seed-demo.ts DEMO_BOOK). */
const HEDGE_INPUTS = [...DEMO_HEDGES, DEMO_KE_HEDGE]
const KE_H27 = DEMO_SETTLES.KE?.['2027-03'] ?? fail('the demo book has no KEH27 settle')
/** Snapshot marks per hedge: the futures settle, the Black-76 premium of the call, nothing for the draft forward. */
const MARK: Record<string, number | null> = { 'DEMO-HG-0001': ZC_SETTLES['2027-03'], 'DEMO-HG-0002': ZM_N27, 'DEMO-HG-0003': OPTION_MARK, 'DEMO-HG-0004': null, 'DEMO-HG-0005': KE_H27 }
/** Mark of the underlying (quote unit) for notional sizing: the call's underlying is the ZWH27 future, not its premium. */
const UNDERLYING_MARK: Record<string, number> = { 'DEMO-HG-0001': ZC_SETTLES['2027-03'], 'DEMO-HG-0002': ZM_N27, 'DEMO-HG-0003': ZW_H27, 'DEMO-HG-0005': KE_H27 }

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
/** The lock's LEAD: months from the as-of month, the Monte Carlo's time axis (never the forecast horizon, which counts from the forecast origin: decision 1). */
const LOCK_LEAD = monthsAhead(ASOF_MONTH, LOCK.month)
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
  const H = Math.max(3, LOCK_LEAD, ...MC_CELLS.map((c) => c.h))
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
    cornAfter.push((lineCost.corn ?? 0) - LOCK.tonnes * CORN_LANDED_BY_MONTH[LOCK.month] * (Math.exp(X[cornFactor][LOCK_LEAD] + X[FX_FACTOR][LOCK_LEAD]) - Math.exp(X[FX_FACTOR][LOCK_LEAD])))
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
const cfarOfAsset = (asset: AssetId) => sum(commoditiesForAsset(asset).map((l) => CFAR_LINE[l]?.cfar95Php ?? 0))

// ── Derivations ──────────────────────────────────────────────────────────────
const GAIN = src('USDA GAIN RP2025-0017, Grain and Feed Annual (Philippines), Table 10', 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Annual_Manila_Philippines_RP2025-0017.pdf', '2025-04-14')
const SMC_17Q = src('SMC SEC Form 17-Q, 1H-2026 (Animal Nutrition and Health segment)', 'https://www.sanmiguel.com.ph/', '2026-08-14')
const SMC_17A = src('SMC SEC Form 17-A FY2025 (feed-mill capacity)', 'https://www.sanmiguel.com.ph/', '2026-04-15')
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
  approval({ id: 2, subjectType: 'hedge', subjectId: 'DEMO-HG-0002', line: 'soymeal', ladder: 'derivative', title: 'SBM ZMN27 futures, buy 150 lots (13,608 t), Apr–May 2027', notionalUsd: 4_500_000, volumeT: 13_608, window: { from: '2027-04-01', to: '2027-05-31' }, state: 'executed', makerPersona: 'desk', decidedBy: 'cfo', decisionNote: 'Delta cover for Apr–May SBM', policyVersion: POLICY_VERSION, policyBreach: false, evidence: { forecastRunId: 12, pricesAsOf: '2026-11-03', zmn27: 296.5 }, createdAt: '2026-11-02T06:10:00Z', updatedAt: '2026-11-03T01:05:00Z' }),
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
  { entity: 'approval', entityId: '2', action: 'approve', actorPersona: 'cfo', actorNote: null, reason: 'Delta cover for Apr–May SBM', before: { state: 'submitted' }, after: { state: 'approved' }, context: { limitPhp: doaLimitPhp(POLICY.doa, 'derivative', 'cfo') }, at: '2026-11-02T09:40:00Z' },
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
  // Feed wheat reads the milling wheat run (shared/procurement/forecast.ts priceRunLine): one ZW series, one skill row.
  milling_wheat: { 3: { rrmse: 0.96, dmP: 0.09, n: 94 }, 6: { rrmse: 1.01, dmP: 0.44, n: 91 }, 12: { rrmse: 1.06, dmP: 0.62, n: 85 } },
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
  // The P10–P90 of the 12-month figure is the horizon-shaped band summed over the window's cells
  // (contract.md §3.4c: the band, never the scale prior); a line without cells keeps its prior.
  const bandSum = (id: ProcCommodityId, k: 'p10' | 'p90'): number => {
    const cells = (CELLS[id] ?? []).filter((c) => SUMMARY_WINDOW.includes(c.month))
    return cells.length ? sum(cells.map((c) => c[k])) : SCALE_PRIOR[id]![k === 'p10' ? 'low' : 'high']
  }
  return {
    asset,
    lines,
    requirement12m: {
      p10: sum(own.map((id) => bandSum(id, 'p10'))),
      p50: sum(own.map((id) => ANNUAL[id]!)),
      p90: sum(own.map((id) => bandSum(id, 'p90'))),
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
/**
 * A driver panel through the builders the BFF uses (shared/procurement/drivers.ts): the series must
 * be mapped to the corn line, its hand-written points must all be dated on or before the as-of (the
 * cut the server applies by stored date), and driverOf() words the panel.
 */
const driver = (id: string, points: { date: string; value: number }[]): DriverSeries => {
  if (!driverIdsFor(['corn']).includes(id)) fail(`driver ${id} is not mapped to the corn line (DRIVER_SERIES_BY_LINE)`)
  const shown = driverPointsAt(points, ASOF)
  if (shown.length === 0 || shown.length !== points.length) fail(`driver ${id}: ${points.length - shown.length} of ${points.length} points are dated after ${ASOF} (or none is given)`)
  return driverOf(procSeries(id) ?? fail(`unknown series ${id}`), shown)
}
/** Two of the corn line's six mapped series, as if only those were loaded: the view's notes name the other four (driverNotes). */
const DRIVERS_CORN: DriverSeries[] = [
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
]
{
  // The server serves panels in mapping order: the fixture must not show an order the BFF never produces.
  const served = DRIVERS_CORN.map((d) => d.id)
  const mapped = driverIdsFor(['corn']).filter((id) => served.includes(id))
  if (served.join() !== mapped.join()) fail(`corn drivers are not in mapping order: ${served.join(', ')} vs ${mapped.join(', ')}`)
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
  drivers: DRIVERS_CORN,
  driverNotes: driverNotes(['corn'], DRIVERS_CORN.map((d) => d.id)),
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
/**
 * The live forecast origin the strategy reads (decision 1 of data/scratch/stage9/facts.md): the forecast
 * cell of a delivery month is h = monthsAhead(origin month, delivery month), counted from the forecast's
 * ORIGIN (target month = origin month + h), never from the as-of month. The fixture's live origin is the
 * outlook's (OUTLOOK_CORN.origin), which sits in the as-of month here, so every h equals the month's lead:
 * the rule moved, no number did.
 */
const FORECAST_ORIGIN_MONTH = OUTLOOK_CORN.origin.slice(0, 7)
const forecastH = (month: string): number => monthsAhead(FORECAST_ORIGIN_MONTH, month)
/** Window-score inputs per signal and forward month; the forecast tilt is served only where its horizon passes the gate. */
const CAL_INPUT: Record<SignalKey, (number | null)[]> = {
  value: [0.6, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.3, 0.25, 0.2, 0.2],
  seasonal: [0.3, 0.45, 0.6, 0.5, 0.2, -0.1, -0.4, -0.6, -0.7, -0.5, -0.2, 0.1],
  forecast: [0.4, 0.45, 0.5, 0.5, 0.45, 0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.1],
  carry: [-0.3, -0.3, -0.35, -0.35, -0.3, -0.25, -0.2, -0.15, -0.1, -0.1, -0.05, -0.05],
  cot: Array<null>(12).fill(null),
}
const CAL_SCORES: Record<SignalKey, (number | null)[]> = { ...CAL_INPUT, forecast: CAL_INPUT.forecast.map((v, i) => (CORN_PASSED_H.includes(forecastH(MONTHS12[i])) ? v : null)) }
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
/**
 * The forecast chip of a delivery month at its origin-based h (decisions 1 and 2): where the cell passes
 * the gate, the model's tilt; elsewhere NO tilt — never a failed recommendation — in the engine's wording
 * (server/procurement/strategy/skillGate.ts forecastSignal): 'No forecast tilt: futures wins at h<N>', the
 * futures-implied value, stance absent, not modeled.
 */
const forecastChip = (h: number, stance: EvidenceChip['stance']): EvidenceChip => {
  const i = h - 1
  const gate = gateAt('corn', h)
  if (gate === 'passed') return { kind: 'forecast', label: `Ensemble h${h} vs futures`, value: `P50 $${CORN_P50[i]}/t vs strip $${ZC_STRIP[i]}/t (${skillText('corn', h)})`, asOf: ASOF, stance, modeled: true, source: 'proc_forecast_runs #12' }
  return { kind: 'forecast', label: `No forecast tilt: ${gate === 'failed' ? 'futures wins' : 'untested'} at h${h}`, value: 'Futures-implied (model not promoted)', asOf: ASOF, stance: 'absent', modeled: false, source: `proc_forecast_runs #12 · gate at h${h}: ${skillText('corn', h)}` }
}
const BT_PERIOD = { from: '2018-06', to: '2026-10' }
/** Months of the backtest period: the monthly saving vector the permutation shifts. */
const BT_MONTHS = monthsAhead(BT_PERIOD.from, BT_PERIOD.to) + 1
/** Facts §4: circular shifts k ∈ [12, n − 12], every one of the n − 23 distinct shifts (the blueprint's 200 and the old 480 are impossible). */
const N_SHIFTS = BT_MONTHS - 23
/** p = (1 + #{null ≥ real}) / (1 + N): five shifted signals did at least as well as the real one. */
const PERM_P = (1 + 5) / (1 + N_SHIFTS)
const bt = (strategy: StrategyBacktestResult['strategy'], achieved: number, saving: number, lo: number, hi: number, pBeat: number | null, worst: number | null, cfar: number | null, turnover: number | null, perm: StrategyBacktestResult['permutation']): StrategyBacktestResult => ({
  commodity: 'corn',
  strategy,
  periodFrom: BT_PERIOD.from,
  periodTo: BT_PERIOD.to,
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
  period: BT_PERIOD,
  nYears: r1(BT_MONTHS / 12),
  results: [
    bt('ratable', 19_640, 0, 0, 0, null, 0, 2_310, 1, null),
    bt('budget_lock', 19_920, -280, -610, 50, 0.41, -1_140, 1_880, 0.6, null),
    bt('ladder_time', 19_410, 230, -90, 550, 0.62, -820, 2_050, 1.4, null),
    bt('ladder_model', 19_180, 460, 110, 810, 0.71, -760, 2_120, 1.9, { pValue: PERM_P, nullMean: 40, null95: 410, nShifts: N_SHIFTS }),
    bt('perfect_foresight', 17_950, 1_690, 1_420, 1_960, 1, 0, 1_640, 2.6, null),
  ],
  permutationP: PERM_P,
  regimeRobust: true,
  options: null,
}
/**
 * Decision 2: a recommendation without a forecast tilt is validated by its line's STRATEGY backtest —
 * passed when the ladder_model saving vs ratable has a 95 % CI lower bound above 0 and a permutation p
 * below 0.10, failed when a backtest exists without that, untested without one.
 */
function strategyBacktestStatus(b: StrategyView['backtest']): ValidationStatus {
  const m = b?.results.find((r) => r.strategy === 'ladder_model')
  if (!b || !m) return 'untested'
  return m.savingPhpPerT.ciLo > 0 && m.permutation != null && m.permutation.pValue < 0.1 ? 'passed' : 'failed'
}
/** A recommendation's validation (decision 2): the forecast gate at its h where the tilt is allowed, else the strategy backtest's status. */
const recValidation = (h: number): ValidationStatus => (gateAt('corn', h) === 'passed' ? 'passed' : strategyBacktestStatus(BACKTEST))
/**
 * Options program Stage 4: the layer month's lock / call / collar comparison, priced as the engine prices it
 * (Black-76 on the ZCH27 forward, σ 0.25, r 4 %, T to the standard option's last trading day; the budget leg
 * 2 % over the forward; the collar capped at the forward + 5 % with its zero-cost put). The value percentile
 * (27th) is under the restrict 80th: the rule locks, and the card says so beside the alternatives.
 */
const LAYER_HEDGE: RecommendationHedge = (() => {
  const F = cornUsdT(ZC_QUOTE[LOCK.month])
  const K = r2(F * 1.02)
  const expiry = optionExpiry('ZC', LOCK.month) ?? fail('ZCH27 lists no option')
  const T = (Date.parse(expiry.lastTrade) - Date.parse(ASOF)) / (365 * 86_400_000)
  const sigma = 0.25
  const r = 0.04
  const Kc = Math.max(K, F * 1.05)
  const Kp = zeroCostPutStrike(F, Kc, sigma, T, r) ?? fail('no zero-cost put')
  const pricing: StructurePricing = { forwardUsdT: F, callStrikeUsdT: K, callPremiumUsdT: black76Call(F, K, sigma, T, r), collarCallStrikeUsdT: Kc, collarCallPremiumUsdT: black76Call(F, Kc, sigma, T, r), putStrikeUsdT: Kp, putPremiumUsdT: black76Put(F, Kp, sigma, T, r), sigma, T }
  const outlook = { centerUsdT: F, sigmaLog: sigma * Math.sqrt(T), source: 'futures' as const }
  const candidates = evaluateStructures(pricing, outlook, { lock: true, call: true, collar: true })
  const choice = chooseHedgeStructure(candidates, { rule: 'layer', valuePct: 27, restrictPct: POLICY.hardRules.valuePctRestrict, maxPremiumPct: 5, forwardUsdT: F, budgetUsdT: K, outlook })
  return { pick: choice.pick, why: choice.why, contract: 'ZCH27', optionExpiry: expiry.lastTrade, unit: UNIVERSE.corn.unitLabel, forwardUsdT: F, budgetUsdT: K, outlook, candidates, legs: [], premiumUsdTotal: null, premiumPhpTotal: null, premiumPhpPerT: null, usdPhp: BUDGET_FX, modeled: true }
})()
/** The forecast horizon of the layer month (origin-based, decision 1). */
const LOCK_H = forecastH(LOCK.month)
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
  validation: recValidation(LOCK_H),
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
  hedge: LAYER_HEDGE,
  text: `Layer in ${LOCK.tonnes.toLocaleString('en-US')} t of ${shortMonth(LOCK.month)} corn as a CFR basis contract (fix the ZCH27 leg in three tranches) between 11-Nov and 15-Dec: value and seasonal signals agree, the ensemble is validated at h${LOCK_H}, and March sits ${pct1(MAR.band!.targetPct - MAR.pct.priceProtected!)} points below target. Carry contradicts.`,
  modeled: true,
}
/** The forecast horizon of the wait month (origin-based, decision 1). */
const WAIT_H = forecastH(SEP.month)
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
  validation: recValidation(WAIT_H),
  evidence: [
    { kind: 'seasonal', label: 'Jul → Oct harvest low', value: '−6.2 % mean, 69 % of years (16 y)', asOf: ASOF, stance: 'supports', modeled: false, source: 'ZC continuous 2010–2026' },
    { kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (cover may go to the maximum)', asOf: ASOF, stance: 'contradicts', modeled: true, source: 'contract_bars ZC front, CPIAUCSL' },
    forecastChip(WAIT_H, 'absent'),
    { kind: 'cot', label: 'Managed-money net position', value: 'Delayed to Mon 16-Nov', asOf: '2026-10-21', stance: 'absent', modeled: false, source: 'CFTC COT (disaggregated)' },
  ],
  counterArgument: 'At the 27th percentile the value trigger says cover may go to the maximum; waiting for the harvest low has failed in 5 of 16 years, most recently 2020/21 when Chinese buying removed the dip.',
  agreementScore: 0.5,
  // Decision 10's order (… liquidity → margin → value_restrict → release_blackout): liquidity and margin are not judged (before = after).
  clips: [
    { rule: 'liquidity', before: 15_000, after: 15_000, reason: 'not judged: no margin facility recorded' },
    { rule: 'margin', before: 15_000, after: 15_000, reason: 'not judged: no margin facility recorded' },
    { rule: 'release_blackout', before: 15_000, after: 0, reason: 'WASDE-677 due 01:00 PHT Wed 11-Nov: no new positions until the release' },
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
  text: `Wait on ${shortMonth(SEP.month)}: cover sits at the band minimum, the harvest-low window favours later buying, and the WASDE-677 release blackout clips the 15 kt the model proposed to zero. Re-assess after WASDE-677 (11-Nov) and the COT (16-Nov).`,
  hedge: null,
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
const CFAR: StrategyView['cfar'] = {
  horizonMonths: HORIZON.corn! + 1,
  before: CFAR_LINE.corn ?? fail('corn has no simulated cost'),
  after: CFAR_CORN_AFTER,
  budgetPhp: mcBudget('corn'),
  method: `Correlated lognormal Monte Carlo (shared/procurement/rng.ts mulberry32 + Cholesky, ${FACTORS.length} factors), the futures curve as the expected path; open tonnes × landed cost per served ladder month vs open tonnes × budget`,
  nPaths: N_PATHS,
  seed: SEED,
  earningsAtRisk: { quarterlyMtmSwing95Php: EAR95_PHP, derivativeNotionalUsd: DERIV_NOTIONAL_USD, note: '95 % quarterly MTM swing (two-sided) of the non-hedge-accounted derivative book (ZC and ZM futures, the ZW call at its Black-76 delta) from the same paths' },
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
  // Decision 3: ONE status for every window of the root — the instrument walk-forward of ZC.out (live in this fixture: the calendar scores the seasonal row).
  windows: [
    { entryMonth: '2027-07', exitMonth: '2027-10', meanPct: -6.2, winRate: 0.69, years: 16, oos: 'passed' },
    { entryMonth: '2027-02', exitMonth: '2027-04', meanPct: 4.1, winRate: 0.63, years: 16, oos: 'passed' },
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
  plan: hedgePlan(
    [
      {
        line: 'corn',
        cells: CORN_LADDER.cells,
        hedges: HEDGE_INPUTS,
        run: { id: 14, asOf: '2026-11-06' },
        recs: [REC_LAYER, REC_WAIT].map((r): PlanRec & { window: { from: string; to: string } } => ({ id: r.id, deliveryMonth: r.deliveryMonth, action: r.action, instrument: r.instrument, tonnes: r.sizeT, text: r.text, hedge: r.hedge, requiredTier: r.requiredTier, approvalId: r.approvalId, window: r.window })),
        windowOf: (r) => r.window,
        submittable: (r) => r.tonnes > 0 && r.instrument !== 'none',
        approvals: new Map(),
        ladderOf: (r) => (r.instrument === 'call' || r.instrument === 'collar' ? 'derivative' : 'physical'),
        // The corn approvals still open, as the server reads them (views.ts planPending): the 60,000 t April contract awaiting its approver.
        pending: APPROVALS.filter((a) => a.line === 'corn' && (a.state === 'submitted' || a.state === 'escalated' || a.state === 'approved')).flatMap((a) => {
          const c = a.subjectType === 'contract' ? CONTRACTS.find((x) => x.id === a.subjectId) : undefined
          const h = a.subjectType === 'hedge' ? HEDGE_INPUTS.find((x) => x.id === a.subjectId) : undefined
          const months = c ? [{ month: c.deliveryMonth, tonnes: c.quantityT }] : h && h.instrument !== 'fx_forward' ? h.linkedMonths.map((m) => ({ month: m.month, tonnes: m.share * h.lots * lotTonnes(h.root) })) : []
          return months.length ? [{ approval: { id: a.id, state: a.state, ladder: a.ladder, requiredTier: a.requiredTier, decidedBy: a.decidedBy }, title: a.title, layer: c ? ('physical' as const) : h?.instrument === 'futures' ? ('futures' as const) : ('options' as const), months }] : []
        }),
        cfar: CFAR,
        optionMarks: new Map(),
      },
    ],
    ASOF,
    POLICY,
    { today: ASOF, warnDays: 10, usdPhp: BUDGET_FX },
  ),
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
  price: { label: 'Price vs budget', modeled: false, note: null },
  basis: { label: 'Basis vs budget', modeled: true, note: 'Gulf basis modeled' },
  freight: { label: 'Freight vs budget', modeled: true, note: 'Proxy route freight' },
  fx: { label: 'FX vs budget rate', modeled: false, note: 'Peso weaker than the FY2026 budget rate' },
  volume: { label: 'Volume and other landed legs', modeled: true, note: 'Tonnes vs budget at the actual cost, plus the landed legs outside price, basis, freight and FX (duty, VAT, port charges)' },
  other: { label: 'Other', modeled: true, note: null },
}
const PPV_LEGS: BridgeLeg[] = PPV_COMPONENTS.map((key) => ({ key, ...PPV_LEG_META[key], phpT: ppvOfComponent(key) }))
/** The report's window: the first 12 cells of every ladder from the as-of month (server/procurement/report.ts REPORT_WINDOW_MONTHS). */
const REPORT_WINDOW = 12
const REPORT_DECISIONS = 3
const COCKPIT_LINES: ProcCommodityId[] = (['corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[]).flatMap((asset) => commoditiesForAsset(asset))
/** One ladder per line with a requirement in the window, cockpit order (malt last), its first 12 cells (every served cell here) and the breach count over them. */
const REPORT_LADDERS: LadderView[] = COCKPIT_LINES.flatMap((line) => {
  const l = LADDERS.find((x) => x.commodity === line)
  const cells = l?.cells.slice(0, REPORT_WINDOW) ?? []
  return l && cells.some((c) => c.r50 > 0) ? [{ ...l, cells, summary: { ...l.summary, breaches: cells.filter((c) => c.breaches.length > 0).length } }] : []
})
/** The report's window as delivery months (server/procurement/report.ts: the 12 months from the as-of month). */
const inReportWindow = (month: string): boolean => SUMMARY_WINDOW.includes(month)
const WINDOW_CELLS = REPORT_LADDERS.flatMap((l) => l.cells)
const USD_CELLS = WINDOW_CELLS.filter((c) => c.openUsdExposure != null)
/** Landed vs budget: the P50-weighted mean of (landed − budget) ÷ budget over the report lines whose Overview line carries both for the next month. */
const LANDED_LINES = OVERVIEW_ROWS.flatMap((r) => r.lines).filter((l) => REPORT_LADDERS.some((x) => x.commodity === l.line) && l.p50T != null && l.budgetPhpT != null && l.landed?.value != null)
const LANDED_VS_BUDGET_PCT = LANDED_LINES.length ? sum(LANDED_LINES.map((l) => (l.p50T! * 100 * (l.landed!.value! - l.budgetPhpT!)) / l.budgetPhpT!)) / sum(LANDED_LINES.map((l) => l.p50T!)) : null
/** A line's scorecard cell at h through its price run (priceRunLine: feed wheat → milling wheat, molasses → sugar): null without a run, an empty cell (n 0) where the run holds no score at h. */
const reportSkill = (line: ProcCommodityId, h: number): SkillCell | null => {
  const run = priceRunLine(line)
  if (!SKILL[run]) return null
  return SKILL[run]![h] ? skillCell(run, h) : { line: run, target: 'price_usd', h, value: null, ciLow: null, ciHigh: null, dmP: null, n: 0 }
}
/** Skill vs futures: the h3 cell of the line with the largest 12-month P50 among the lines with scored origins; its n is the cell's. */
const SKILL_LINE = REPORT_LADDERS.map((l) => l.commodity)
  .filter((line) => (reportSkill(line, 3)?.n ?? 0) > 0)
  .reduce<ProcCommodityId | null>((best, line) => (best == null || ANNUAL[line]! > ANNUAL[best]! ? line : best), null)
const SKILL_H3 = SKILL_LINE == null ? null : reportSkill(SKILL_LINE, 3)
/** The decision order: notional PHP descending (unpriced last), then the delivery month, then the id. */
const byNotional = (a: RecommendationView, b: RecommendationView): number => {
  const unpriced = (a.notionalPhp == null ? 1 : 0) - (b.notionalPhp == null ? 1 : 0)
  if (unpriced !== 0) return unpriced
  return (a.notionalPhp != null && b.notionalPhp != null ? b.notionalPhp - a.notionalPhp : 0) || a.deliveryMonth.localeCompare(b.deliveryMonth) || a.id - b.id
}
const COMMITTEE_TIERS: readonly Persona[] = ['cfo', 'risk_committee']
/** 'the CFO or the Risk Committee' */
const COMMITTEE_WORDS = COMMITTEE_TIERS.map((p) => `the ${PERSONA_LABEL[p]}`).join(' or ')
const isCommitteeCard = (r: RecommendationView): boolean => (r.action === 'buy_now' || r.action === 'layer') && r.sizeT > 0 && COMMITTEE_TIERS.includes(r.requiredTier)
/**
 * The decision rule: each line's earliest committee card of the window by notional, three at most, filled from the Overview's next actions
 * of the window (never a card twice), read-only; with how many are committee cards and how many fill.
 */
function reportDecisions(cards: readonly RecommendationView[], fill: readonly RecommendationView[]): { cards: RecommendationView[]; committee: number; filled: number } {
  const earliest = new Map<ProcCommodityId, RecommendationView>()
  for (const c of cards.filter((x) => isCommitteeCard(x) && inReportWindow(x.deliveryMonth))) {
    const e = earliest.get(c.line)
    if (e == null || c.deliveryMonth < e.deliveryMonth || (c.deliveryMonth === e.deliveryMonth && c.id < e.id)) earliest.set(c.line, c)
  }
  const chosen = [...earliest.values()].sort(byNotional).slice(0, REPORT_DECISIONS)
  const taken = new Set(chosen.map((c) => c.id))
  const extra: RecommendationView[] = []
  for (const c of fill.filter((x) => inReportWindow(x.deliveryMonth))) {
    if (taken.has(c.id)) continue
    taken.add(c.id)
    extra.push(c)
  }
  const added = extra.sort(byNotional).slice(0, REPORT_DECISIONS - chosen.length)
  return { cards: [...chosen, ...added].map((c) => ({ ...c, allowedActions: [], blockedReason: null })), committee: chosen.length, filled: added.length }
}
/** What the decisions shown are, for the Governance sentence (server/procurement/report.ts decisionsShown). */
function decisionsShown(committee: number, filled: number): string {
  if (committee === 0 && filled === 0) return `no decision is shown (no strategy card in the window needs ${COMMITTEE_WORDS} and the Overview's next actions add none)`
  if (filled === 0) return committee === 1 ? `the decision shown is the card that needs ${COMMITTEE_WORDS}` : `the decisions shown are the cards that need ${COMMITTEE_WORDS}`
  const next = filled === 1 ? "the Overview's next action" : "the Overview's next actions"
  if (committee === 0) return `no strategy card in the window needs ${COMMITTEE_WORDS}, so ${filled === 1 ? `the decision shown is ${next}` : `the ${filled} decisions shown are ${next}`}`
  return `${committee} of the decisions shown need${committee === 1 ? 's' : ''} ${COMMITTEE_WORDS}, the other ${filled} ${filled === 1 ? 'is' : 'are'} ${next}`
}
/** The cards of each line's latest run (only corn has one in this fixture) and the Overview's next actions that name a card. */
const RUN_CARDS = STRATEGY_CORN.recommendations
const NEXT_ACTION_CARDS = Object.values(NEXT_ACTION).flatMap((n) => RUN_CARDS.filter((r) => r.id === n?.recommendationId))
const REPORT_PICK = reportDecisions(RUN_CARDS, NEXT_ACTION_CARDS)
const REPORT_DECISION_CARDS = REPORT_PICK.cards
/**
 * The group window sum the report's requirement opens (server/procurement/views.ts sumDerivation, scope group): every line with a
 * requirement model, here one input per line (its 12-month P50, the Overview's figure, so the inputs sum to the value), the line
 * without rows named. The Overview's own derivation ids stay this fixture's req_<line>_12m.
 */
const GROUP_LINES = COCKPIT_LINES.filter((line) => ANNUAL[line] != null)
const GROUP_ABSENT = COCKPIT_LINES.filter((line) => ANNUAL[line] == null)
const REQ_RESOLVED = src('proc_requirements, resolved actual > plan > modeled per business unit and month (requirements.ts resolveRequirements)', null, ASOF)
const REQ_GROUP: Derivation = {
  id: `sum:group:${SUMMARY_WINDOW[0]}:${SUMMARY_WINDOW[SUMMARY_WINDOW.length - 1]}`,
  label: `All procurement lines · 12-month requirement (${shortMonth(SUMMARY_WINDOW[0])} – ${shortMonth(SUMMARY_WINDOW[SUMMARY_WINDOW.length - 1])})`,
  value: OVERVIEW.totals.requirementT,
  unit: 't',
  low: sum(OVERVIEW_ROWS.map((r) => r.requirement12m.p10)),
  high: sum(OVERVIEW_ROWS.map((r) => r.requirement12m.p90)),
  formula: `Σ P50 of ${GROUP_LINES.map((l) => PROC_COMMODITIES[l].label).join(' + ')} over ${shortMonth(SUMMARY_WINDOW[0])}…${shortMonth(SUMMARY_WINDOW[SUMMARY_WINDOW.length - 1])}, one input per line (its 12-month P50, the Overview's) = ${OVERVIEW.totals.requirementT.toLocaleString('en-US')} t; P10 and P90 summed the same way${GROUP_ABSENT.length ? `; no requirement rows for ${GROUP_ABSENT.map((l) => PROC_COMMODITIES[l].label).join(', ')}` : ''}`,
  inputs: GROUP_LINES.map((line) => ({ anchorId: `req_${line}_12m`, label: `${PROC_COMMODITIES[line].label} · 12-month P50`, value: ANNUAL[line]!, unit: 't', source: REQ_RESOLVED, tier: 'C' })),
  sources: [REQ_RESOLVED, ...REQ_CORN.sources],
  confidence: 'C',
  askSmc: REQ_CORN.askSmc,
  askSmcQuestion: REQ_CORN.askSmcQuestion,
  override: null,
  scalePrior: null,
  horizonBand: null,
}
/** The derivations of the figures on the report this fixture serves: the group sum, the corn line's (the Overview's id) and the budget rate. */
const REPORT_DERIVATIONS: Derivation[] = [REQ_GROUP, REQ_CORN, FX_BUDGET]
const WASDE_676 = src('USDA WASDE-676', 'https://www.usda.gov/oce/commodity/wasde', '2026-10-09')
const dedupeSources = (refs: SourceRef[]): SourceRef[] => refs.filter((s, i) => refs.findIndex((x) => x.name === s.name && x.url === s.url && x.date === s.date) === i)
/** A whole number in a sentence with the typographic minus. */
const signedInt = (x: number): string => `${x < 0 ? '−' : ''}${Math.abs(Math.round(x)).toLocaleString('en-US')}`
const LADDER_MODEL = BACKTEST!.results.find((r) => r.strategy === 'ladder_model') ?? fail('the corn backtest has no ladder_model result')
/** The horizon the served CFaR block states (the corn ladder's months): the one figure the sentence may quote. */
const MC_HORIZON = CFAR?.horizonMonths ?? fail('the strategy view serves no CFaR block')
/** The no-break space the report holds a methodology figure to its unit and comparator with (server/procurement/report.ts). */
const NB = String.fromCharCode(0xa0)
/** A DOA limit as the report prints it (server/procurement/report.ts pesoLimit): '₱320 M', '₱1.6 B', every peso where the compact form would round. */
const pesoLimit = (x: number): string => {
  for (const [scale, unit] of [
    [1e9, 'B'],
    [1e6, 'M'],
  ] as const) {
    const v = x / scale
    if (Math.abs(x) >= scale && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6) return `₱${Number(v.toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 })}${NB}${unit}`
  }
  return `₱${Math.round(x).toLocaleString('en-US')}`
}
const doaChain = (ladder: ApprovalLadder): string =>
  POLICY.doa.chains[ladder]
    .map((p) => {
      const limit = doaLimitPhp(POLICY.doa, ladder, p)
      return `${PERSONA_LABEL[p]} (${limit == null ? 'unlimited' : `≤${NB}${pesoLimit(limit)}`})`
    })
    .join(' → ')
/** The report's seven methodology sentences (server/procurement/report.ts): rules and this fixture's parameters, never a claim that a forecast passes. */
const REPORT_METHODOLOGY: string[] = [
  `Window: the ${REPORT_WINDOW} delivery months ${shortMonth(SUMMARY_WINDOW[0])} – ${shortMonth(SUMMARY_WINDOW[SUMMARY_WINDOW.length - 1])} from the as-of month; a month's price-protected tonnes are the stock on hand, fixed-price physical (a basis contract once its futures are fixed) and delta-adjusted derivatives, read against its P50 requirement on the coverage ladder of policy v${POLICY_VERSION}.`,
  'Requirements and the Modeled rule: each month resolves actual > plan > modeled per business unit; a figure built from a model or an assumption (requirements, landed costs, budgets off the forward strip, cost at risk, the PPV split) carries Modeled until a client or actual figure replaces it, and a figure the stores cannot support is left blank with its reason, never filled.',
  // THIS fixture's Monte Carlo (simulate(): driftless log-levels on open tonnes × landedPhpT), not the mark job's reference curve
  // (jobs.ts: the budget USD/t known at the mark, else the landed strip): every cell is centred on its landed cost, the budget only the comparison base.
  `Cost at risk: the group mark of ${ASOF} simulates ${N_PATHS.toLocaleString('en-US')} correlated lognormal paths (seed ${SEED}) over ${MC_HORIZON} months centred on each month's landed cost (corn's off the futures strip, a modeled one for the other lines), the budget only the comparison base; CFaR95 is the 95th-percentile cost less the expected cost, earnings-at-risk the 95 % quarterly MTM swing of the derivative book that is not hedge-accounted, from the same paths, and P(over budget) needs a budget for every requirement month of the horizon.`,
  `Forecasts: a model may move a decision only where its rRMSE against the futures strip is below 1, the Diebold–Mariano/HLN p is below 0.10 and at least ${MIN_SCORED_ORIGINS} origins are scored (expanding-window backtest); elsewhere the futures strip stands.`,
  // A saving worded as the saving it is, its sign kept; what a negative one means is said once, as a rule, when one is shown (report.ts).
  `Timing: the decision backtest of the policy ladder with the signal tilt against buying ratably (${shortMonth(BACKTEST!.period.from)} – ${shortMonth(BACKTEST!.period.to)}) puts the ladder's saving${LADDER_MODEL.savingPhpPerT.mean < 0 ? ' (a negative saving means the ladder cost more than buying ratably)' : ''} at ${signedInt(LADDER_MODEL.savingPhpPerT.mean)}${NB}PHP/t for Yellow corn (95 % CI ${signedInt(LADDER_MODEL.savingPhpPerT.ciLo)} to ${signedInt(LADDER_MODEL.savingPhpPerT.ciHi)}, permutation p ${r2(LADDER_MODEL.permutation!.pValue)}); ${strategyBacktestStatus(BACKTEST) === 'passed' ? 'the saving is significant for Yellow corn' : "no line's saving clears zero with a permutation p below 0.1"}.`,
  `Governance: physical purchases route ${doaChain('physical')}, derivatives ${doaChain('derivative')}, and a policy breach goes to the ${PERSONA_LABEL[POLICY.doa.breachRoutesTo]} whatever its size; ${decisionsShown(REPORT_PICK.committee, REPORT_PICK.filled)}, and the report is read-only (personas are asserted, never authenticated).`,
  "Landed vs budget and PPV: the landed cost (COGS view) of the next delivery month at each line's budget origin against that month's budget, weighted by the line's 12-month P50; the PPV counts the contracts delivered in the fiscal year against their month's budget, split price → basis → freight → FX → volume.",
]
const REPORT: CommitteeReportView = {
  ...STAMP,
  asOf: ASOF,
  // The Monthly plan compacted for paper, as report.ts serves it (the fixture's one strategy run is corn's).
  plan: reportPlan(STRATEGY_CORN.plan),
  // The latest WASDE public at the as-of: WASDE-676 (09-Oct); WASDE-677 lands 10-Nov 17:00Z.
  period: 'November 2026 · WASDE-676 cycle',
  preparedBy: PERSONA,
  fx: FX_TILE,
  sixNumbers: {
    requirement12mT: { value: OVERVIEW.totals.requirementT, state: SUMMARY_WINDOW.some((m) => Object.values(CELLS).some((cells) => cells!.some((c) => c.month === m && c.source === 'modeled'))) ? 'modeled' : 'client', derivationId: `sum:group:${SUMMARY_WINDOW[0]}:${SUMMARY_WINDOW[SUMMARY_WINDOW.length - 1]}` },
    priceProtectedPct: (100 * sum(WINDOW_CELLS.map((c) => c.priceProtectedT))) / sum(WINDOW_CELLS.map((c) => c.r50)),
    landedVsBudgetPct: LANDED_VS_BUDGET_PCT,
    ppvYtdPhp: OVERVIEW.totals.ppvYtdPhp,
    cfar95Php: OVERVIEW.totals.cfar95Php,
    skillVsFutures: SKILL_H3 ? { value: SKILL_H3.value, scoredOrigins: SKILL_H3.n, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: SKILL_H3.n < MIN_SCORED_ORIGINS } : { value: null, scoredOrigins: 0, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: true },
  },
  decisions: REPORT_DECISION_CARDS,
  ladders: REPORT_LADDERS,
  // The PPV empty state: no legs and a 0 total while the PPV YTD is null (this fixture's hand-written matrix prices it).
  ppvBridge: OVERVIEW.totals.ppvYtdPhp == null ? { legs: [], totalPhp: 0 } : { legs: PPV_LEGS, totalPhp: PPV_TOTAL },
  exposure: {
    openT: sum(WINDOW_CELLS.map((c) => Math.max(0, c.r50 - c.priceProtectedT))),
    openPhp: sum(USD_CELLS.map((c) => c.openUsdExposure!)) * SPOT,
    cfar95Php: CFAR_GROUP.cfar95Php,
    pOverBudget: CFAR_GROUP.pOverBudget,
    fxOpenUsd: USD_CELLS.length ? sum(USD_CELLS.map((c) => c.openUsdExposure! - c.fxHedgedUsd)) : null,
    earningsAtRiskPhp: EAR95_PHP,
  },
  scorecard: REPORT_LADDERS.map((l) => ({ line: l.commodity, asset: l.asset, h3: reportSkill(l.commodity, 3), h6: reportSkill(l.commodity, 6), h12: reportSkill(l.commodity, 12) })),
  derivations: REPORT_DERIVATIONS,
  sources: dedupeSources([...REPORT_DERIVATIONS.flatMap((d) => d.sources), BSP, WASDE_676]),
  methodology: REPORT_METHODOLOGY,
  provenance: prov(
    'server/procurement/report.ts committee report (DEMO)',
    true,
    [
      'Demo book: a fictional book, never a statement about the client positions',
      `Landed vs budget: the P50-weighted mean of (landed − budget) ÷ budget for delivery ${MONTHS12[0]} over ${LANDED_LINES.map((l) => l.label).join(', ')}, each weighted by its 12-month P50`,
      `Decisions: ${REPORT_PICK.committee} card${REPORT_PICK.committee === 1 ? '' : 's'} needing ${COMMITTEE_WORDS} (the earliest delivery month per line in the window, ranked by notional)${REPORT_PICK.filled ? `, plus ${REPORT_PICK.filled} of the Overview's next actions` : ''}${REPORT_DECISION_CARDS.length < REPORT_DECISIONS ? '; no other card qualifies' : ''}`,
      ...REPORT_LADDERS.filter((l) => !SKILL[priceRunLine(l.commodity)]).map((l) => `Scorecard: ${PROC_COMMODITIES[l.commodity].label}${priceRunLine(l.commodity) !== l.commodity ? ` reads the ${PROC_COMMODITIES[priceRunLine(l.commodity)].short} price run` : ''}: no forecast backtest in this fixture`),
    ].join(' · '),
  ),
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
console.log(`approvals: ${APPROVALS.map((a) => `${a.id}:${a.state}:${a.requiredTier}:${a.allowedActions.join('/') || '-'}`).join(' ')}; option mark ${r2(OPTION_MARK)}¢ delta ${r3(DEMO_OPTION_DELTA)}; gates ${JSON.stringify(CORN_BUCKETS)}`)
