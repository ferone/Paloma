// The hand-written INPUTS of the SMC demo, shared by the fixture generator
// (scripts/procurement/gen-fixture.ts) and the demo seed (server/procurement/seed-demo.ts) so the
// page fixture and the demo database never diverge: the 2026-11-06 snapshot prices, the
// requirement model (annual tonnes per line, the seasonal-index coefficient, the scale prior, the
// horizon band and the business-unit split, plus the one client plan rule), the suppliers, the
// stock on hand, the contracts with their fixations and the hedges. Everything derived — ladders,
// landed cost, marks, approvals, audit rows, alerts — is computed by the engines on each side; the
// regime flags, forecast tables and PPV matrix are page-only and stay in the generator.
// Decisions a reader must know:
// - A fictional book dated at the snapshot (DEMO_AS_OF), never a statement about the client's
//   positions; every row is tagged DEMO.
// - The settles are the generator's: the ZC listed months, ZWH27 and ZMN27. KEH27 (the mark of the
//   KE hedge) and SBH27 (the sugar world reference) are read by the seed only — the fixture serves
//   no KE strip and no sugar price, so its bytes do not move.
// - DEMO_KE_HEDGE is booked by the seed and left out of the generator's list on purpose: the frozen
//   fixture's milling-wheat ladder, MTM and earnings-at-risk would all move with it.
// - Contract and hedge statuses are the END states of the demo's governance history. The seed writes
//   the governed subjects as drafts and replays the approvals through governance.ts, which moves
//   them here; the `approvalId` values are the fixture's view links (the database assigns its own).
// - The requirement model is one constant driver per (line, business unit) — annual tonnes × the
//   unit's share — under the line's seasonal index; the annual figures are the research anchors of
//   the fixture, not coefficient products (none of them is one), so the derivation names them as
//   analyst estimates (tier C) with the scale prior beside them.
// - Known divergences between the frozen fixture and the seeded database (the inputs agree, the
//   engines differ; a fixture regeneration is a follow-up, never a seed-side patch):
//   · approvals: the fixture serves seven, the database six — governance.submit() cannot create a
//     draft-state approval, so the USD/PHP forward (DEMO-HG-0004) has no approval row in the
//     database (approvalId null, 6 in the fixture) and the supplier award is #6, not #7;
//   · peso notionals: the fixture rounds the budget rate to 63.65 (DEMO-APR-0001 ₱903,830,000),
//     the database uses the strip's exact 1M–12M mean 63.6507 (₱903,803,886);
//   · requirement cells: the generator rounds to whole tonnes and scales annual/12 × index, the
//     seed keeps floats and normalises the index by its own sum (flour_season sums to 11.998,
//     malt_season to 12.003), so a cell can differ by a few tonnes;
//   · fixation ids: 'DEMO-FX-000n' in the fixture, assigned by the database in the seed;
//   · approval evidence: the database carries engine figures (DEMO-APR-0001 `coverage`, the pure
//     ladder's April cell; DEMO-APR-0002 `fill`, the hedge's price) and the fixture's narrative
//     figures under a `narrative` key, where the fixture states `coverageAprPct` and `zmn27` bare.
import {
  DEFAULT_HORIZON_BAND,
  DEFAULT_POLICY,
  QUOTA_LINES,
  type BusinessUnitId,
  type Contract,
  type ContractStatus,
  type Currency,
  type Fixation,
  type Hedge,
  type HedgeRoot,
  type HorizonBand,
  type Incoterm,
  type Inventory,
  type Origin,
  type ProcCommodityId,
  type QuotaBucket,
  type ScalePrior,
  type Supplier,
} from '../procurement.js'
import { MONTH_CODES } from '../universe.js'
import { normCdf } from './black76.js'
import { optionExpiry } from './optionExpiry.js'

/** The snapshot date every price and stock count is dated at (the BSP tick and the CME settles of 2026-11-06). */
export const DEMO_AS_OF = '2026-11-06'

/** The FX tick of the snapshot: BSP weighted-average USD/PHP and the Yahoo AUD/USD cross. */
export const DEMO_FX = { usdPhp: 63.143, audUsd: 0.655 } as const

/**
 * Settles per root and listed month on DEMO_AS_OF, in the root's quote unit (¢/bu, $/st, ¢/lb). ZC,
 * ZW and ZM are the generator's; KE and SB are read by the seed only (header).
 */
export const DEMO_SETTLES: Partial<Record<HedgeRoot, Record<string, number>>> = {
  ZC: { '2026-12': 434.25, '2027-03': 441.5, '2027-05': 450, '2027-07': 457.75, '2027-09': 454.5, '2027-12': 462 },
  ZW: { '2027-03': 552 },
  ZM: { '2027-07': 300 },
  KE: { '2027-03': 598.25 },
  SB: { '2027-03': 18.25 },
}

/** Canonical contract code of a root's month ('ZCH27'), the spelling the fixation notes and the fixture's price details use. */
export function contractCode(root: HedgeRoot, month: string): string {
  return `${root}${MONTH_CODES[Number(month.slice(5, 7)) - 1]}${month.slice(2, 4)}`
}

// ── Requirement model ────────────────────────────────────────────────────────

export interface DemoRequirementModel {
  commodity: ProcCommodityId
  /** Annual central tonnes of the line (the research anchor). */
  annualT: number
  /** The seasonal-index coefficient (DEFAULT_COEFFICIENTS) that shapes the months. */
  seasonCoefficientId: string
  scalePrior: ScalePrior
  horizonBand: HorizonBand
  /** Business-unit split of the line (shares sum to 1). */
  shares: { bu: BusinessUnitId; share: number }[]
}

/** The seven modeled lines, in the generator's order; ethanol has no model (explicit empty state). */
export const DEMO_REQUIREMENT_MODELS: DemoRequirementModel[] = [
  {
    commodity: 'corn',
    annualT: 1_080_000,
    seasonCoefficientId: 'feed_season',
    scalePrior: { low: 760_000, high: 1_490_000, unit: 't', note: 'Feed 2.1–3.3 Mt × corn share 36–45 %' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [
      { bu: 'bmeg', share: 0.75 },
      { bu: 'magnolia', share: 0.25 },
    ],
  },
  {
    commodity: 'milling_wheat',
    annualT: 620_000,
    seasonCoefficientId: 'flour_season',
    scalePrior: { low: 520_000, high: 700_000, unit: 't', note: 'BOI flour base ÷ extraction 0.72–0.76 × growth 1.0–1.3' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'smmi', share: 1 }],
  },
  {
    commodity: 'feed_wheat',
    annualT: 400_000,
    seasonCoefficientId: 'feed_season',
    scalePrior: { low: 300_000, high: 480_000, unit: 't', note: 'Feed 2.1–3.3 Mt × feed-wheat share 8–22 % (pool swing)' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'bmeg', share: 1 }],
  },
  {
    commodity: 'soymeal',
    annualT: 590_000,
    seasonCoefficientId: 'feed_season',
    scalePrior: { low: 500_000, high: 690_000, unit: 't', note: 'Feed 2.1–3.3 Mt × SBM inclusion 19–25 %' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'bmeg', share: 1 }],
  },
  {
    commodity: 'malt',
    annualT: 100_000,
    seasonCoefficientId: 'malt_season',
    scalePrior: { low: 85_000, high: 113_000, unit: 't', note: 'Beer 14.5–17.2 mhL × 5.0–6.5 kg/hL; WITS national malt imports 103.9–112.9 kt' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'smb', share: 1 }],
  },
  {
    commodity: 'sugar',
    annualT: 60_000,
    seasonCoefficientId: 'sugar_season',
    scalePrior: { low: 48_000, high: 75_000, unit: 't', note: 'Brewery, processed meats and spirits sweetener volumes' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'smb', share: 1 }],
  },
  {
    commodity: 'molasses',
    annualT: 310_000,
    seasonCoefficientId: 'sugar_season',
    scalePrior: { low: 250_000, high: 380_000, unit: 't', note: 'Ginebra absolute alcohol × own-distilled share ÷ 240–260 L/t' },
    horizonBand: DEFAULT_HORIZON_BAND,
    shares: [{ bu: 'gsmi', share: 1 }],
  },
]

/** The one client plan of the demo: the B-MEG group feed-mill turnaround — every corn business unit, low case 25 % of P50, so the month's cell resolves to `plan` and the P10 cap binds. */
export const DEMO_PLAN = { commodity: 'corn' as const, month: '2027-07', p10Share: 0.25, note: 'Client plan: B-MEG feed-mill turnaround (low case 25 % of P50)' }

// ── Suppliers, stock on hand ─────────────────────────────────────────────────

/** A supplier with the two page-only performance figures the supplier table shows. */
export type DemoSupplier = Supplier & { volumeShare12m: number; otif: number }

export const DEMO_SUPPLIERS: DemoSupplier[] = [
  { id: 'S-01', name: 'Gulf Grain Trading (US)', kind: 'trader', country: 'US', origins: ['US'], commodities: ['corn', 'milling_wheat', 'soymeal'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.41, otif: 0.94 },
  { id: 'S-02', name: 'Paranaguá Export SA (BR)', kind: 'trader', country: 'BR', origins: ['BR'], commodities: ['corn'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.12, otif: 0.9 },
  { id: 'S-03', name: 'Río Paraná Cereales (AR)', kind: 'trader', country: 'AR', origins: ['AR'], commodities: ['corn', 'soymeal'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.2, otif: 0.88 },
  { id: 'S-04', name: 'Southern Cross Grains (AU)', kind: 'trader', country: 'AU', origins: ['AU'], commodities: ['milling_wheat', 'feed_wheat'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.13, otif: 0.96 },
  { id: 'S-05', name: 'Isabela Corn Cooperative (PH)', kind: 'domestic', country: 'PH', origins: ['PH'], commodities: ['corn'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.01, otif: 0.8 },
  { id: 'S-06', name: 'Maltster A (EU)', kind: 'maltster', country: 'BE', origins: ['EU'], commodities: ['malt'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.08, otif: 0.98 },
  { id: 'S-07', name: 'Victoria Sugar Mill (PH)', kind: 'sugar', country: 'PH', origins: ['PH'], commodities: ['sugar', 'molasses'], accredited: true, notes: null, sourceNote: 'DEMO seed (fictional)', tag: 'DEMO', volumeShare12m: 0.02, otif: 0.92 },
]

const inv = (n: number, entityId: BusinessUnitId, commodity: ProcCommodityId, location: string, tonnes: number, avgCostPhpT: number): Inventory => ({ id: `DEMO-INV-${String(n).padStart(4, '0')}`, entityId, commodity, asOf: DEMO_AS_OF, location, tonnes, avgCostPhpT, source: 'DEMO seed', tag: 'DEMO' })

/** Stock on hand sized so every as-of month sits inside its corridor; malt holds exactly its Nov-2026 P10 (8,914 t), the cap the crop-year rule collides with. */
export const DEMO_INVENTORY: Inventory[] = [
  inv(1, 'bmeg', 'corn', 'Mariveles silo', 60_000, 20_850),
  inv(2, 'bmeg', 'corn', 'Cebu flat store', 30_000, 21_120),
  inv(3, 'smmi', 'milling_wheat', 'Mabini silo', 50_000, 23_400),
  inv(4, 'bmeg', 'soymeal', 'Mariveles warehouse', 48_000, 27_900),
  inv(5, 'bmeg', 'feed_wheat', 'Mariveles flat store', 33_000, 16_950),
  inv(6, 'smb', 'malt', 'Manila malt store', 8_914, 41_200),
]

// ── Contracts and fixations ──────────────────────────────────────────────────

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
export const DEMO_CONTRACTS: Contract[] = BOOK.map((b) => b.contract)
export const DEMO_FIXATIONS: Fixation[] = BOOK.flatMap((b) => (b.fixation ? [b.fixation] : []))

// ── Hedges ───────────────────────────────────────────────────────────────────

/** Black-76 inputs of the milling-wheat call: ZWH27 at the snapshot, 60-day realised vol × the policy multiplier, 105 days to the 2027-02-19 expiry, 4 % rate. */
export const DEMO_OPTION = { F: DEMO_SETTLES.ZW!['2027-03'], K: 600, sigma: 0.27 * DEFAULT_POLICY.options.volMultiplier, T: 105 / 365, r: 0.04 }

/** Discounted Black-76 call delta: e^(−rT) N(d1). */
function callDelta(F: number, K: number, sigma: number, T: number, r: number): number {
  const sT = sigma * Math.sqrt(T)
  return Math.exp(-r * T) * normCdf((Math.log(F / K) + 0.5 * sT * sT) / sT)
}
/** The call's delta at the snapshot (deltaSource 'black76'), the figure the hedge row carries. */
export const DEMO_OPTION_DELTA = callDelta(DEMO_OPTION.F, DEMO_OPTION.K, DEMO_OPTION.sigma, DEMO_OPTION.T, DEMO_OPTION.r)

const HEDGE_BASE = { counterparty: 'SMC Treasury', closePrice: null, closeDate: null, executedVia: 'SMC' as const, hedgeAccounted: false, docThresholdMet: null, ndfNoPreterminate: true, notes: null, tag: 'DEMO' as const }

/** The hedges the fixture serves: ZC and ZM futures, the ZW call, the draft USD/PHP forward (executed through group treasury, nothing hedge-accounted). */
export const DEMO_HEDGES: Hedge[] = [
  { ...HEDGE_BASE, id: 'DEMO-HG-0001', entityId: 'bmeg', commodity: 'corn', instrument: 'futures', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: 150, notionalUsd: null, price: 455.25, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: '2026-10-21', linkedMonths: [{ month: '2027-02', share: 1 }], status: 'open', approvalId: null },
  { ...HEDGE_BASE, id: 'DEMO-HG-0002', entityId: 'bmeg', commodity: 'soymeal', instrument: 'futures', root: 'ZM', contractMonth: '2027-07', side: 'buy', lots: 150, notionalUsd: null, price: 296.5, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: '2026-11-03', linkedMonths: [{ month: '2027-04', share: 0.5 }, { month: '2027-05', share: 0.5 }], status: 'open', approvalId: 2 },
  { ...HEDGE_BASE, id: 'DEMO-HG-0003', entityId: 'smmi', commodity: 'milling_wheat', instrument: 'option_call', root: 'ZW', contractMonth: '2027-03', side: 'buy', lots: 100, notionalUsd: null, price: 560, strike: 600, premium: 22.5, delta: DEMO_OPTION_DELTA, deltaSource: 'black76', tradeDate: '2026-09-15', linkedMonths: [{ month: '2027-03', share: 1 }], status: 'open', approvalId: null },
  { ...HEDGE_BASE, id: 'DEMO-HG-0004', entityId: 'bmeg', commodity: 'corn', instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2027-05', side: 'buy', lots: 1, notionalUsd: 10_000_000, price: 63.611, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: DEMO_AS_OF, linkedMonths: [{ month: '2027-05', share: 1 }], status: 'draft', approvalId: 6, docThresholdMet: true },
]

/** The KC HRW strip hedge of milling wheat the seed books beside the ZW call (header: seed only, the fixture predates the KE strip). */
export const DEMO_KE_HEDGE: Hedge = { ...HEDGE_BASE, id: 'DEMO-HG-0005', entityId: 'smmi', commodity: 'milling_wheat', instrument: 'futures', root: 'KE', contractMonth: '2027-03', side: 'buy', lots: 40, notionalUsd: null, price: 596.5, strike: null, premium: null, delta: 1, deltaSource: 'linear', tradeDate: '2026-10-28', linkedMonths: [{ month: '2027-03', share: 1 }], status: 'open', approvalId: null }

/** An option's last trading day, as a booking stamps it (optionExpiry.ts). */
const expiryOf = (root: HedgeRoot, month: string): string | null => optionExpiry(root, month)?.lastTrade ?? null

/**
 * Options program Stage 8 (seed only, like the KE hedge: the fixture predates them):
 * - a corn zero-cost collar on ZCK27 for May-27, 40 lots — the 480 call bought, the 425 put sold (DEMO-ST-0001), advised by
 *   the Head of Procurement, approved by the CFO, executed by Treasury;
 * - a corn call on ZCN27 for Jul-27, 30 lots at 470, submitted and advised, waiting for a derivative signatory;
 * - a corn call on ZCZ26 for Dec-26, 30 lots at 430, its expiry 20 Nov 2026: the Expiry watch's live case (its settle is the demo's).
 * Deltas are the desk's Black-76 figures at the trade (deltaSource 'black76'; the live mark reprices them).
 */
export const DEMO_OPTIONS_HEDGES: Hedge[] = [
  { ...HEDGE_BASE, id: 'DEMO-HG-0006', entityId: 'bmeg', commodity: 'corn', instrument: 'option_call', root: 'ZC', contractMonth: '2027-05', side: 'buy', lots: 40, notionalUsd: null, price: 450, strike: 480, premium: 11.5, delta: 0.33, deltaSource: 'black76', tradeDate: '2026-11-04', linkedMonths: [{ month: '2027-05', share: 1 }], status: 'open', approvalId: null, structureId: 'DEMO-ST-0001', structureKind: 'collar', optionExpiry: expiryOf('ZC', '2027-05'), quoteSource: 'model' },
  { ...HEDGE_BASE, id: 'DEMO-HG-0007', entityId: 'bmeg', commodity: 'corn', instrument: 'option_put', root: 'ZC', contractMonth: '2027-05', side: 'sell', lots: 40, notionalUsd: null, price: 450, strike: 425, premium: 11.5, delta: -0.27, deltaSource: 'black76', tradeDate: '2026-11-04', linkedMonths: [{ month: '2027-05', share: 1 }], status: 'open', approvalId: null, structureId: 'DEMO-ST-0001', structureKind: 'collar', optionExpiry: expiryOf('ZC', '2027-05'), quoteSource: 'model' },
  { ...HEDGE_BASE, id: 'DEMO-HG-0008', entityId: 'bmeg', commodity: 'corn', instrument: 'option_call', root: 'ZC', contractMonth: '2027-07', side: 'buy', lots: 30, notionalUsd: null, price: 457.75, strike: 470, premium: 16.25, delta: 0.42, deltaSource: 'black76', tradeDate: DEMO_AS_OF, linkedMonths: [{ month: '2027-07', share: 1 }], status: 'open', approvalId: null, optionExpiry: expiryOf('ZC', '2027-07'), quoteSource: 'model' },
  { ...HEDGE_BASE, id: 'DEMO-HG-0009', entityId: 'bmeg', commodity: 'corn', instrument: 'option_call', root: 'ZC', contractMonth: '2026-12', side: 'buy', lots: 30, notionalUsd: null, price: 418, strike: 430, premium: 9.5, delta: 0.55, deltaSource: 'black76', tradeDate: '2026-09-02', linkedMonths: [{ month: '2026-12', share: 1 }], status: 'open', approvalId: null, optionExpiry: expiryOf('ZC', '2026-12'), quoteSource: 'model' },
]
