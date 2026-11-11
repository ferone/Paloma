// Catalog of the external series the procurement module ingests (server/procurement/data/*,
// Stage 7) with the publication lag that gates every covariate: a value dated `date` is
// usable from `availableAt(spec, date)` on, never earlier (the leakage contract of the
// forecasting pipeline). PURE: no Node or DOM APIs. Series owned by the macro catalog
// (shared/universe.ts, macro domain) are referenced, not redefined (PROC_REFERENCED_SERIES).

export const PROC_SOURCES = ['fred', 'agtransport', 'bsp', 'frankfurter', 'psa', 'noaa', 'sra', 'derived', 'yahoo'] as const
export type ProcSource = (typeof PROC_SOURCES)[number]

export type SeriesFrequency = 'daily' | 'weekly' | 'monthly' | 'quarterly'

export type ProcFetchSpec =
  | { kind: 'fred'; fredId: string }
  | { kind: 'socrata'; dataset: string; orderBy: string; valueField: string; dateField: string }
  | { kind: 'pxweb'; table: string; query: Record<string, string[]>; valueKey?: string }
  | { kind: 'noaa'; file: 'oni' | 'roni' }
  | { kind: 'bsp' }
  | { kind: 'frankfurter' }
  | { kind: 'sra' }
  | { kind: 'derived'; of: string[] }

export interface ProcSeriesSpec {
  id: string
  label: string
  source: ProcSource
  frequency: SeriesFrequency
  unit: string
  description: string
  url: string
  /** Days after the observation date before the value is published (leakage gate). */
  publicationLagDays: number
  confidence: 'high' | 'medium' | 'low'
  /** ISO date of a known regime break (shown as a chip; models may split on it). */
  regimeBreak?: string
  /** Served as an explicit empty state until the adapter lands (descope rung 1). */
  emptyUntilAdapter?: boolean
  fetch: ProcFetchSpec
}

const FRED = 'https://fred.stlouisfed.org/series/'
const AGT = 'https://agtransport.usda.gov/'
const PSA = 'https://openstat.psa.gov.ph/'

const fred = (id: string, label: string, unit: string, description: string, lag: number, confidence: ProcSeriesSpec['confidence'] = 'high', extra: Partial<ProcSeriesSpec> = {}): ProcSeriesSpec => ({
  id,
  label,
  source: 'fred',
  frequency: 'monthly',
  unit,
  description,
  url: `${FRED}${id}`,
  publicationLagDays: lag,
  confidence,
  fetch: { kind: 'fred', fredId: id },
  ...extra,
})

const socrata = (id: string, label: string, dataset: string, valueField: string, dateField: string, frequency: SeriesFrequency, unit: string, description: string, lag: number): ProcSeriesSpec => ({
  id,
  label,
  source: 'agtransport',
  frequency,
  unit,
  description,
  url: `${AGT}d/${dataset}`,
  publicationLagDays: lag,
  confidence: 'high',
  fetch: { kind: 'socrata', dataset, orderBy: dateField, valueField, dateField },
})

const pxweb = (id: string, label: string, table: string, query: Record<string, string[]>, frequency: SeriesFrequency, unit: string, description: string, lag: number): ProcSeriesSpec => ({
  id,
  label,
  source: 'psa',
  frequency,
  unit,
  description,
  url: `${PSA}PXWeb/pxweb/en/${table}`,
  publicationLagDays: lag,
  confidence: 'medium',
  fetch: { kind: 'pxweb', table, query },
})

export const PROC_SERIES: ProcSeriesSpec[] = [
  // IMF primary commodity prices via FRED (monthly, ~25 days after month end)
  fred('PMAIZMTUSDM', 'IMF maize, US No. 2 yellow, FOB Gulf', 'USD/t', 'Global price of corn, US Gulf FOB (IMF primary commodity prices)', 25),
  fred('PWHEAMTUSDM', 'IMF wheat, US No. 1 HRW, FOB Gulf', 'USD/t', 'Global price of wheat, US Gulf FOB hard red winter (IMF)', 25),
  fred('PSMEAUSDM', 'IMF soybean meal', 'USD/t', 'Global price of soybean meal, CBOT first-forward basis (no Gulf basis)', 25, 'medium'),
  fred('PSUGAISAUSDM', 'IMF sugar, ISA daily price', '¢/lb', 'Global price of sugar, No. 11 world (IMF)', 25),
  fred('PPOILUSDM', 'IMF palm oil', 'USD/t', 'Global price of palm oil, Malaysia (IMF)', 25),
  fred('PRICENPQUSDM', 'IMF rice, Thai 5 %', 'USD/t', 'Global price of rice, Thailand 5 % broken (IMF)', 25),
  fred('PCU483111483111', 'PPI deep-sea freight', 'index', 'Producer price index, deep sea freight transportation (BLS)', 45),
  fred('DDFUELUSGULF', 'US Gulf diesel', 'USD/gal', 'No. 2 diesel, US Gulf Coast spot (EIA)', 1, 'high', { frequency: 'daily' }),
  fred('WPU012', 'PPI grains', 'index', 'Producer price index, grains (BLS); optional driver', 45, 'medium'),
  // USDA agtransport (Socrata): ocean freight and bunker. Field names verified against the
  // datasets' Socrata metadata (/api/views/<id>.json) on 2026-11-11: every date column is a
  // calendar_date ('1996-01-01T00:00:00.000'), every value arrives as a numeric string, and the
  // VLSFO column is absent from rows before the IMO 2020 grade existed (server/procurement/data/
  // __fixtures__/socrata/<id>.json holds the $limit=1 answers; series.test.ts pins the names).
  socrata('FRT_GULF_JAPAN', 'Ocean freight, US Gulf → Japan', 'kuwq-7w23', 'gulf_to_japan', 'yearmonth', 'monthly', 'USD/t', 'Grain ocean freight rate, US Gulf to Japan (USDA AMS)', 7),
  socrata('FRT_PNW_JAPAN', 'Ocean freight, PNW → Japan', 'kuwq-7w23', 'pnw_to_japan', 'yearmonth', 'monthly', 'USD/t', 'Grain ocean freight rate, Pacific Northwest to Japan (USDA AMS)', 7),
  socrata('FRT_IDX_GULF_VESSEL', 'Gulf vessel rate index', '8uye-ieij', 'gulf_vessel', 'date', 'weekly', 'index', 'Weekly grain vessel rate index, Gulf (USDA AMS)', 3),
  socrata('FRT_IDX_PACIFIC_VESSEL', 'Pacific vessel rate index', '8uye-ieij', 'pacific_vessel', 'date', 'weekly', 'index', 'Weekly grain vessel rate index, Pacific (USDA AMS)', 3),
  socrata('FRT_IDX_BARGE', 'Barge rate index', '8uye-ieij', 'barge', 'date', 'weekly', 'index', 'Weekly barge rate index, Illinois River (USDA AMS)', 3),
  socrata('BUNKER_VLSFO', 'Bunker VLSFO', '4v3x-mj86', 'vlsfo_fuel_oil_imo_2020_grade_0_5', 'day', 'daily', 'USD/t', 'Very-low-sulphur fuel oil bunker price (USDA AMS)', 1),
  socrata('BUNKER_MGO', 'Bunker MGO', '4v3x-mj86', 'marine_gas_oil', 'day', 'daily', 'USD/t', 'Marine gasoil bunker price (USDA AMS)', 1),
  // FX
  {
    id: 'USDPHP_BSP',
    label: 'USD/PHP, BSP daily',
    source: 'bsp',
    frequency: 'daily',
    unit: '₱/$',
    description: 'Bangko Sentral ng Pilipinas daily weighted-average peso-dollar rate (the booking rate)',
    url: 'https://www.bsp.gov.ph/SitePages/Statistics/ExchangeRate.aspx',
    publicationLagDays: 0,
    confidence: 'high',
    emptyUntilAdapter: true,
    fetch: { kind: 'bsp' },
  },
  {
    id: 'USDPHP_ECB',
    label: 'USD/PHP, ECB reference',
    source: 'frankfurter',
    frequency: 'daily',
    unit: '₱/$',
    description: 'ECB euro reference rates crossed to USD/PHP (Frankfurter API)',
    url: 'https://www.frankfurter.app/',
    publicationLagDays: 0,
    confidence: 'medium',
    fetch: { kind: 'frankfurter' },
  },
  // PSA OpenSTAT (PxWeb)
  pxweb('PH_CORN_FARMGATE_YELLOW', 'PH yellow corn farmgate', 'DB/2M/NFG/0032M4AFN01.px', { Commodity: ['3'], Geolocation: ['000000000'] }, 'monthly', 'PHP/kg', 'Farmgate price of yellow corn, Philippines (PSA)', 35),
  pxweb('PH_SWINE_INV_TOTAL', 'PH swine inventory, total', 'DB/2E/LP/INV/NEW/0032E4FINS0.px', { Classification: ['0'], Geolocation: ['608'] }, 'quarterly', 'heads', 'Swine inventory, all farms (PSA)', 45),
  pxweb('PH_SWINE_INV_COMMERCIAL', 'PH swine inventory, commercial', 'DB/2E/LP/INV/NEW/0032E4FINS0.px', { Classification: ['3'], Geolocation: ['608'] }, 'quarterly', 'heads', 'Swine inventory, commercial farms (PSA)', 45),
  pxweb('PH_BROILER_INV', 'PH broiler inventory', 'DB/2E/LP/INV/NEW/0042E4FINC2.px', { 'Animal Type': ['1'], Classification: ['0'], Geolocation: ['608'] }, 'quarterly', 'heads', 'Broiler chicken inventory (PSA)', 45),
  pxweb('PH_LAYER_INV', 'PH layer inventory', 'DB/2E/LP/INV/NEW/0042E4FINC2.px', { 'Animal Type': ['2'], Classification: ['0'], Geolocation: ['608'] }, 'quarterly', 'heads', 'Layer chicken inventory (PSA)', 45),
  pxweb('PH_HOG_FARMGATE', 'PH hog farmgate', 'DB/2M/NFG/0032M4AFN12.px', { Type: ['3'], Geolocation: ['608'] }, 'monthly', 'PHP/kg', 'Farmgate price of hogs upgraded, liveweight (PSA)', 35),
  pxweb('PH_BROILER_FARMGATE', 'PH broiler farmgate', 'DB/2M/NFG/0032M4AFN12.px', { Type: ['4'], Geolocation: ['608'] }, 'monthly', 'PHP/kg', 'Farmgate price of broiler chicken, liveweight (PSA)', 35),
  // NOAA ENSO. A three-month season is stored on the FIRST of its CENTRE month ('ASO 2026' →
  // 2026-09-01), so the lag is measured from there: ~60 days until the season's last month closes
  // (CPC can only compute the Aug–Oct mean once October is over) plus ~10 days of posting (ASO 2026
  // appeared in early November). 70 days → ASO 2026 is usable from 2026-11-10, never inside its
  // own window; the forecast layer's covariate gate reads this same availableAt().
  {
    id: 'ENSO_ONI',
    label: 'ENSO ONI',
    source: 'noaa',
    frequency: 'monthly',
    unit: '°C',
    description: 'Oceanic Niño Index, 3-month running mean (NOAA CPC)',
    url: 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt',
    publicationLagDays: 70,
    confidence: 'high',
    fetch: { kind: 'noaa', file: 'oni' },
  },
  {
    id: 'ENSO_RONI',
    label: 'ENSO relative ONI',
    source: 'noaa',
    frequency: 'monthly',
    unit: '°C',
    description: 'Relative Oceanic Niño Index (NOAA CPC)',
    url: 'https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt',
    publicationLagDays: 70,
    confidence: 'high',
    fetch: { kind: 'noaa', file: 'roni' },
  },
  // SRA (descope rung 1: empty state until the PDF adapter lands)
  {
    id: 'PH_SUGAR_MILLSITE_COMPOSITE',
    label: 'PH sugar millsite composite',
    source: 'sra',
    frequency: 'weekly',
    unit: 'PHP/t',
    description: 'Sugar Regulatory Administration weekly millsite composite price (PHP/LKg × 20)',
    url: 'https://sra.gov.ph/',
    publicationLagDays: 7,
    confidence: 'low',
    emptyUntilAdapter: true,
    fetch: { kind: 'sra' },
  },
  // Derived
  {
    id: 'BASIS_GULF_CORN',
    label: 'Gulf corn basis',
    source: 'derived',
    frequency: 'monthly',
    unit: 'USD/t',
    description: 'IMF US Gulf FOB maize minus the monthly average CBOT corn front settle in USD/t',
    url: `${FRED}PMAIZMTUSDM`,
    publicationLagDays: 25,
    confidence: 'medium',
    fetch: { kind: 'derived', of: ['PMAIZMTUSDM', 'ZC.c.0'] },
  },
  {
    id: 'BASIS_GULF_WHEAT',
    label: 'Gulf wheat basis (HRW FOB − SRW futures)',
    source: 'derived',
    frequency: 'monthly',
    unit: 'USD/t',
    description: 'IMF US Gulf FOB HRW wheat minus the monthly average CBOT SRW front settle in USD/t (a modeled proxy basis)',
    url: `${FRED}PWHEAMTUSDM`,
    publicationLagDays: 25,
    confidence: 'medium',
    fetch: { kind: 'derived', of: ['PWHEAMTUSDM', 'ZW.c.0'] },
  },
]

/** Series owned by the macro catalog (shared/universe.ts, macro domain) that the module reads but never ingests. */
export const PROC_REFERENCED_SERIES: readonly string[] = ['PBARLUSDM', 'USDPHP', 'CPIAUCSL', 'DCOILWTICO', 'DEXBZUS']

export function procSeries(id: string): ProcSeriesSpec | undefined {
  return PROC_SERIES.find((s) => s.id === id)
}

export function isProcSource(x: unknown): x is ProcSource {
  return typeof x === 'string' && (PROC_SOURCES as readonly string[]).includes(x)
}

/** ISO date from which a value observed on `date` may be used: date + publicationLagDays. */
export function availableAt(spec: Pick<ProcSeriesSpec, 'publicationLagDays'>, date: string): string {
  const t = new Date(`${date.slice(0, 10)}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + spec.publicationLagDays)
  return t.toISOString().slice(0, 10)
}
