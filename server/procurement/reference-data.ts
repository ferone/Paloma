// Sourced reference rows of the Commodity Procurement module, inserted once (INSERT OR IGNORE,
// tag 'live') by ensureReferenceData() in ./repo.ts: Philippine tariff rates by heading × regime ×
// quota bucket × validity window, freight routes to the discharge ports, per-line landed-cost
// parameters, the 2026-11-06 USD/PHP forward strip and dated policy events. Two decisions a
// reader must know: (1) every row carries its source and a confidence; the URLs are the
// institutions' landing pages (Official Gazette, Tariff Commission, USDA GAIN portal, BSP,
// USDA OCE), never a guessed deep link, and a row we could not verify says so in its note with
// confidence 'low'; (2) the landed-params rows share the bulk-grain base (the corn row) and
// state only what differs per line, so a port charge is never silently zero for one grain and
// 150 for another. The release calendar belongs to migration 085 (Stage 7) and is not here.
import { DEFAULT_POLICY, type FreightRoute, type LandedParams, type ProcCommodityId, type SourceConfidence, type TariffRate } from '../../shared/procurement.js'

export type PolicyEventKind = 'tariff_change' | 'quota' | 'regulation' | 'release' | 'fx_rule'

/** A dated policy event (tariff reversion, quota allocation, regulation, release, FX rule): proc_policy_events. */
export interface PolicyEvent {
  id: string
  kind: PolicyEventKind
  commodity: ProcCommodityId | null
  title: string
  /** ISO date, or an ISO datetime for a release (the alerts engine counts down to it). */
  effectiveFrom: string
  effectiveTo: string | null
  /** Free JSON: the rates, the quota tonnage, the rules; a `note` key carries the caveat. */
  value: Record<string, unknown>
  source: string
  sourceUrl: string | null
  confidence: SourceConfidence
  alertDaysBefore: number
}

/** One tenor of an indicative USD/PHP forward strip: proc_fx_forwards. */
export interface FxForwardRow {
  asOf: string
  pair: string
  tenorMonths: number
  mid: number
  bid: number | null
  ask: number | null
  source: string
  indicative: boolean
}

const GAIN = 'https://gain.fas.usda.gov/'
const TARIFF_COMMISSION = 'https://tariffcommission.gov.ph/'
const GAZETTE = 'https://www.officialgazette.gov.ph/'

// ---------------------------------------------------------------------------
// Tariffs (proc_tariff_rates)
// ---------------------------------------------------------------------------

const tariff = (
  id: string,
  commodity: ProcCommodityId,
  hsCode: string,
  regime: TariffRate['regime'],
  quotaBucket: TariffRate['quotaBucket'],
  ratePct: number,
  validFrom: string,
  validTo: string | null,
  source: string,
  sourceUrl: string | null,
  confidence: SourceConfidence,
  note?: string,
): TariffRate => ({ id, commodity, hsCode, regime, quotaBucket, ratePct, validFrom, validTo, source, sourceUrl, confidence, ...(note ? { note } : {}) })

const EO62 = 'USDA GAIN RP2026-0007 (Grain and Feed Annual, Philippines) Table 8; EO 62 tariff schedule 2024–2028'
const AANZFTA_PH = 'AANZFTA Philippine tariff schedule (in force for the Philippines since 2010-01-01)'
const ATIGA_PH = 'ATIGA Philippine tariff schedule (in force since 2010-05-17)'
const AANZFTA_CORN_NOTE = 'beats MFN only after the 2029 reversion'

export const TARIFF_ROWS: TariffRate[] = [
  // Corn: EO 62 window, the 2029 reversion, AANZFTA (worse than MFN until 2029) and the unverified ATIGA sensitive-list rate
  tariff('corn_mfn_in_eo62', 'corn', '1005.90', 'MFN', 'in', 5, '2024-07-01', '2028-12-31', EO62, GAIN, 'high'),
  tariff('corn_mfn_out_eo62', 'corn', '1005.90', 'MFN', 'out', 15, '2024-07-01', '2028-12-31', EO62, GAIN, 'high'),
  tariff('corn_mfn_in_2029', 'corn', '1005.90', 'MFN', 'in', 35, '2029-01-01', null, EO62, GAIN, 'high', 'reversion: the EO 62 schedule ends 2028-12-31'),
  tariff('corn_mfn_out_2029', 'corn', '1005.90', 'MFN', 'out', 50, '2029-01-01', null, EO62, GAIN, 'high', 'reversion: the EO 62 schedule ends 2028-12-31'),
  tariff('corn_aanzfta_in', 'corn', '1005.90', 'AANZFTA', 'in', 28, '2010-01-01', null, AANZFTA_PH, TARIFF_COMMISSION, 'medium', AANZFTA_CORN_NOTE),
  tariff('corn_aanzfta_out', 'corn', '1005.90', 'AANZFTA', 'out', 40, '2010-01-01', null, AANZFTA_PH, TARIFF_COMMISSION, 'medium', AANZFTA_CORN_NOTE),
  tariff('corn_atiga', 'corn', '1005.90', 'ATIGA', 'na', 5, '2010-05-17', null, `${ATIGA_PH}, corn on the ASEAN sensitive list`, TARIFF_COMMISSION, 'low', 'unverified; ASEAN sensitive list — confirm with a broker'),
  // Wheat
  tariff('milling_wheat_mfn', 'milling_wheat', '1001.99.19', 'MFN', 'na', 0, '2024-07-01', '2028-12-31', EO62, GAIN, 'high'),
  tariff('feed_wheat_mfn', 'feed_wheat', '1001.99.99', 'MFN', 'na', 7, '2024-07-01', '2028-12-31', EO62, GAIN, 'high'),
  tariff('feed_wheat_aanzfta', 'feed_wheat', '1001.99.99', 'AANZFTA', 'na', 0, '2010-01-01', null, `${AANZFTA_PH}, Annex 1`, TARIFF_COMMISSION, 'medium'),
  // Soybean meal
  tariff('soymeal_mfn', 'soymeal', '2304.00', 'MFN', 'na', 0, '2024-07-01', '2028-12-31', 'USDA GAIN RP2025-0022 (Oilseeds and Products Annual, Philippines)', GAIN, 'high'),
  tariff('soymeal_aanzfta', 'soymeal', '2304.00', 'AANZFTA', 'na', 0, '2010-01-01', null, AANZFTA_PH, TARIFF_COMMISSION, 'medium'),
  // Malt
  tariff('malt_mfn', 'malt', '1107.10', 'MFN', 'na', 1, '2022-01-01', null, 'USDA GAIN RP2022-0060 (Philippines malt and barley)', GAIN, 'medium', 'predates EO 62'),
  tariff('malt_atiga', 'malt', '1107.10', 'ATIGA', 'na', 0, '2010-05-17', null, ATIGA_PH, TARIFF_COMMISSION, 'medium'),
  tariff('malt_aanzfta', 'malt', '1107.10', 'AANZFTA', 'na', 0, '2010-01-01', null, AANZFTA_PH, TARIFF_COMMISSION, 'medium'),
  // Sugar and molasses
  // Sugar: the EO 62 schedule ends 2028-12-31 like the grain rows above (and the eo62_sugar policy event); the post-2028 rate is not sourced, so no MFN row applies from 2029
  tariff('sugar_mfn_in', 'sugar', '1701', 'MFN', 'in', 50, '2024-07-01', '2028-12-31', 'USDA GAIN RP2025-0043 (Sugar Annual, Philippines); EO 62 schedule to 2028', GAIN, 'high', 'post-2028 rate not sourced'),
  tariff('sugar_mfn_out', 'sugar', '1701', 'MFN', 'out', 65, '2024-07-01', '2028-12-31', 'USDA GAIN RP2025-0043 (Sugar Annual, Philippines); EO 62 schedule to 2028', GAIN, 'high', 'post-2028 rate not sourced'),
  tariff('sugar_atiga', 'sugar', '1701', 'ATIGA', 'na', 5, '2010-05-17', null, `${ATIGA_PH}; USDA GAIN RP2025-0043`, TARIFF_COMMISSION, 'high', 'one 2021 article says 0 %'),
  tariff('molasses_mfn', 'molasses', '1703', 'MFN', 'na', 5, '2024-07-01', null, 'Philippine MFN schedule, heading 1703', TARIFF_COMMISSION, 'low', 'not verified this session'),
]

// ---------------------------------------------------------------------------
// Freight routes (proc_freight_routes)
// ---------------------------------------------------------------------------

const ROUTES_AS_OF = '2026-11-08'
const route = (id: string, origin: string, originLabel: string, dischargePort: string, vesselClass: string, confidence: SourceConfidence, note: string | null, o: Partial<FreightRoute> = {}): FreightRoute => ({
  id,
  origin,
  originLabel,
  dischargePort,
  proxySeries: null,
  distanceFactor: 1,
  parcelPremiumUsdT: 0,
  bunkerBeta: null,
  fixedUsdT: null,
  lowUsdT: null,
  highUsdT: null,
  vesselClass,
  asOf: ROUTES_AS_OF,
  confidence,
  note,
  ...o,
})

/** Every modeled freight estimate is low confidence until a CFR Manila quote replaces it; the two Atlantic proxies carry a bunker beta. */
export const FREIGHT_ROUTES: FreightRoute[] = [
  // The two proxy routes carry a fixed estimate too (the research range's midpoint): the pure engine uses it only
  // while the proxy series is empty (before the first npm run proc:data), labelled 'fixed estimate', Modeled.
  route('us_gulf', 'US', 'US Gulf', 'Batangas', 'Panamax', 'low', '82–90 at Gulf–Japan 76: proxy route × distance factor + parcel premium (Modeled); 86 fixed estimate while the proxy series is empty', { proxySeries: 'FRT_GULF_JAPAN', distanceFactor: 1.1, parcelPremiumUsdT: 4, bunkerBeta: 0.05, fixedUsdT: 86, lowUsdT: 82, highUsdT: 90 }),
  route('us_pnw', 'US', 'US Pacific Northwest', 'Batangas', 'Panamax', 'low', '48–55 at PNW–Japan: proxy route × distance factor + parcel premium (Modeled); 52 fixed estimate while the proxy series is empty', { proxySeries: 'FRT_PNW_JAPAN', distanceFactor: 1.3, parcelPremiumUsdT: 3, bunkerBeta: 0.05, fixedUsdT: 52, lowUsdT: 48, highUsdT: 55 }),
  route('brazil_santos', 'BR', 'Brazil (Santos / Paranaguá)', 'Batangas', 'Panamax', 'low', 'Brazil–Shanghai 2025Q3 39–42 scaled ×1.4 (Modeled)', { fixedUsdT: 60, lowUsdT: 55, highUsdT: 65 }),
  route('argentina_upriver', 'AR', 'Argentina (Up-River / Rosario)', 'Batangas', 'Panamax', 'low', 'Fixed estimate (Modeled)', { fixedUsdT: 66, lowUsdT: 60, highUsdT: 72 }),
  route('myanmar_yangon', 'MM', 'Myanmar (Yangon)', 'Batangas', 'Supramax', 'low', 'Regional parcel, fixed estimate (Modeled)', { fixedUsdT: 38 }),
  route('vietnam_hcm', 'VN', 'Vietnam (Ho Chi Minh)', 'Batangas', 'Supramax', 'low', 'Regional parcel, fixed estimate (Modeled)', { fixedUsdT: 36 }),
  route('australia_kwinana', 'AU', 'Australia west (Kwinana)', 'Batangas', 'Supramax', 'low', 'Fixed estimate (Modeled)', { fixedUsdT: 27, lowUsdT: 22, highUsdT: 32 }),
  route('australia_east', 'AU', 'Australia east (Newcastle / Geelong)', 'Batangas', 'Supramax', 'low', 'Fixed estimate (Modeled)', { fixedUsdT: 30 }),
  route('eu_malt', 'EU', 'EU malt (Antwerp)', 'Bataan', 'Container', 'low', 'Containerised malt, fixed estimate (Modeled)', { fixedUsdT: 55, lowUsdT: 30, highUsdT: 80 }),
  route('thailand', 'TH', 'Thailand (sugar)', 'Manila', 'Supramax', 'low', 'Fixed estimate (Modeled)', { fixedUsdT: 25, lowUsdT: 15, highUsdT: 35 }),
  route('ph_domestic', 'PH', 'Philippines (domestic)', 'mill gate', 'Truck', 'high', 'domestic route: farmgate + trucking, no ocean freight', { fixedUsdT: 0 }),
]

// ---------------------------------------------------------------------------
// Landed-cost parameters (proc_landed_params)
// ---------------------------------------------------------------------------

const PARAMS_AS_OF = '2026-11-08'
const PARAMS_SOURCE = 'PPA tariff pages (wharfage, port dues, storage) + research estimates'

/** The bulk-grain base: PPA half-rate wharfage at a private berth, arrastre NULL (a required input), 45 days of import finance at 6.5 %. */
const GRAIN_BASE: Omit<LandedParams, 'id' | 'commodity' | 'origin' | 'vatExempt' | 'vatNote'> = {
  insurancePct: 0.001,
  wharfagePhpT: 18.325,
  handlingPhpT: null,
  portDuesUsdT: 0.2,
  brokeragePhpT: 150,
  sraFeePhpT: 0,
  shrinkPct: 0.0075,
  inlandPhpT: 400,
  financeDays: 45,
  financeRate: 0.065,
  demurrageExpPhpT: 60,
  dischargeRateTDay: null,
  demurrageUsdDay: null,
  asOf: PARAMS_AS_OF,
  source: PARAMS_SOURCE,
  modeled: true,
}

const params = (commodity: ProcCommodityId, origin: string | null, vatExempt: boolean, vatNote: string | null, o: Partial<LandedParams> = {}): LandedParams => ({
  ...GRAIN_BASE,
  id: `${commodity}:${origin ?? '*'}`,
  commodity,
  origin,
  vatExempt,
  vatNote,
  ...o,
})

export const LANDED_PARAMS: LandedParams[] = [
  params('corn', null, true, 'Exempt: NIRC s.109(1)(A) agricultural products in their original state / (B) feed ingredients'),
  params('corn', 'PH', true, 'Exempt: NIRC s.109(1)(A) agricultural products in their original state', {
    insurancePct: 0,
    wharfagePhpT: 0,
    handlingPhpT: 0,
    portDuesUsdT: 0,
    brokeragePhpT: 0,
    inlandPhpT: 350,
    demurrageExpPhpT: 0,
    source: 'Domestic route: PSA farmgate + drying / aflatoxin discount, trucking only (research estimate)',
  }),
  params('feed_wheat', null, true, 'Exempt: NIRC s.109(1)(B) feed ingredients', { shrinkPct: 0.005 }),
  params('milling_wheat', null, true, 'Exempt: NIRC s.109(1)(A) agricultural products in their original state', { shrinkPct: 0.005 }),
  params('soymeal', null, true, 'Exempt under NIRC s.109(1)(B); contested by RMC 55-2014 (FDA certificate) — escalate to SMC tax', { shrinkPct: 0.004 }),
  params('malt', null, false, 'Malt is processed: 12 % VAT', { shrinkPct: 0.002, inlandPhpT: 600 }),
  params('sugar', null, false, 'Refined sugar 12 %; raw cane sugar exempt (original state)', { sraFeePhpT: 60, shrinkPct: 0.002 }),
  params('molasses', null, true, 'Exempt: NIRC s.109(1)(A) (original state)'),
  params('ethanol', null, false, 'Ethyl alcohol: 12 % VAT; the spirits excise applies downstream, not to the input'),
]

// ---------------------------------------------------------------------------
// FX forwards (proc_fx_forwards): the 2026-11-06 indicative USD/PHP strip
// ---------------------------------------------------------------------------

const FX_AS_OF = '2026-11-06'
const FX_SOURCE = 'FXEmpire indicative mids'
const FX_MIDS: [number, number][] = [
  [1, 63.171],
  [2, 63.261],
  [3, 63.351],
  [4, 63.435],
  [5, 63.531],
  [6, 63.611],
  [7, 63.699],
  [8, 63.787],
  [9, 63.866],
  [10, 63.95],
  [11, 64.035],
  [12, 64.111],
  [24, 65.031],
]

/** 1M…12M and 24M mids; the 1M–12M average (63.65) is the budget rate every surface shows. */
export const FX_FORWARDS: FxForwardRow[] = FX_MIDS.map(([tenorMonths, mid]) => ({ asOf: FX_AS_OF, pair: 'USDPHP', tenorMonths, mid, bid: null, ask: null, source: FX_SOURCE, indicative: true }))

// ---------------------------------------------------------------------------
// Policy events (proc_policy_events)
// ---------------------------------------------------------------------------

export const POLICY_EVENTS: PolicyEvent[] = [
  {
    id: 'eo62_corn_reversion',
    kind: 'tariff_change',
    commodity: 'corn',
    title: 'EO 62 corn tariff reverts to 35 % in-quota / 50 % out-quota',
    effectiveFrom: '2029-01-01',
    effectiveTo: null,
    value: { in: 35, out: 50, note: 'The EO 62 reduced schedule ends 2028-12-31; contracts delivering from 2029 pay the reverted rate' },
    source: 'USDA GAIN RP2026-0007 Table 8; EO 62',
    sourceUrl: GAZETTE,
    confidence: 'high',
    alertDaysBefore: 180,
  },
  {
    id: 'eo129_mav_2026',
    kind: 'quota',
    commodity: 'corn',
    title: 'EO 129: corn minimum access volume raised to 500,000 t for 2026',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-12-31',
    value: { mavT: 500_000, baselineT: 216_940, note: 'MAV guidelines due ~late Nov 2026; 2027 reverts to 216,940 t unless a new EO' },
    source: 'Philippine News Agency, 2026-10-27 (EO 129)',
    sourceUrl: 'https://www.pna.gov.ph/',
    confidence: 'high',
    alertDaysBefore: 30,
  },
  {
    id: 'eo62_sugar',
    kind: 'tariff_change',
    commodity: 'sugar',
    title: 'Sugar MFN 50 % in-quota / 65 % out-quota under the EO 62 schedule to 2028',
    effectiveFrom: '2024-07-01',
    effectiveTo: '2028-12-31',
    value: { in: 50, out: 65 },
    source: 'USDA GAIN RP2025-0043 (Sugar Annual, Philippines); EO 62 tariff schedule 2024–2028',
    sourceUrl: GAIN,
    confidence: 'high',
    alertDaysBefore: 60,
  },
  {
    id: 'bsp_circular_1212',
    kind: 'fx_rule',
    commodity: null,
    title: 'BSP Circular 1212: FX hedging rules (no NDF pre-termination, roll period not predetermined, documents at or above US$1 M, hedge ≤ underlying)',
    effectiveFrom: '2025-04-11',
    effectiveTo: null,
    value: { ...DEFAULT_POLICY.fx },
    source: 'BSP Circular No. 1212 (2025-04-11), as summarised in ProcPolicy.fx',
    sourceUrl: 'https://www.bsp.gov.ph/',
    confidence: 'medium',
    alertDaysBefore: 0,
  },
  {
    id: 'wasde_release_2026_11',
    kind: 'release',
    commodity: null,
    title: 'WASDE-677 release',
    effectiveFrom: '2026-11-10T17:00:00Z',
    effectiveTo: null,
    value: { report: 'WASDE-677', note: 'WASDE-676 stays current until 01:00 PHT Wed 11-Nov' },
    source: 'USDA OCE WASDE release schedule',
    sourceUrl: 'https://www.usda.gov/oce/commodity/wasde',
    confidence: 'high',
    alertDaysBefore: 1,
  },
]
