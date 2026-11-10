// PURE landed-cost waterfall of the Commodity Procurement module (FOB → CFR → CIF → pesos → duty →
// port charges → VAT → shrink → demurrage → inland → finance, or the domestic millsite / farmgate
// build-up), identical on the server and the client; no Node or DOM APIs. Two decisions a reader
// must know:
// - Every step is a pesos-per-tonne increment. `contract_price` carries the price converted to
//   pesos; `fx_cross` (AUD contracts only) and `fx` carry 0 and record the rates in their notes.
//   The total is computed on the formula's own path and `stepsSumCheck` compares the two, which is
//   the invariant the UI and the server rely on. An incomplete price chain (price, freight or the
//   AUD cross missing) has no customs value, so the ad-valorem legs (insurance, duty, VAT, shrink,
//   finance) are 0 with the note 'base incomplete (missing …)', `cifUsdT` / `dutiablePhpT` are null
//   and `ddpMillPhpT` is a legs-only figure: the known price and freight legs plus the fixed charges.
// - Null inputs are data states, reported in `missing` (price, freight, tariff, handling, fx:AUD,
//   domestic); a non-finite number, a negative price, freight or millsite price, or a non-positive
//   USD/PHP rate is a bug and throws.
// The VAT base follows NIRC s.107: customs value (CIF in pesos) + duty + the charges paid before
// release (brokerage, wharfage, handling, port dues, SRA fee). Shrink, demurrage, inland and
// finance sit outside it. The result keeps full precision; the UI formats.
import { usdPerTonne, type AssetId } from '../universe.js'
import {
  ISO_DATE_RE,
  MONTH_RE,
  type FreightRoute,
  type FxQuote,
  type LandedCostInput,
  type LandedCostResult,
  type ProcCommodityId,
  type QuotaBucket,
  type TariffApplied,
  type TariffRate,
  type TariffRegime,
  type WaterfallKey,
  type WaterfallStep,
} from '../procurement.js'

/** Philippine VAT (NIRC s.106/107). */
export const VAT_RATE = 0.12

/** A required numeric input: null is a data state elsewhere, but a NaN here is a bug. */
function requireFinite(name: string, value: number): number {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a finite number (got ${value})`)
  return value
}

/** An amount that cannot be negative (a price, a freight rate, a millsite price): a sign error is a bug. */
function requireNonNegative(name: string, value: number): number {
  if (requireFinite(name, value) < 0) throw new Error(`${name} must not be negative (got ${value})`)
  return value
}

/** A nullable numeric input: null is a data state the caller reports; a NaN (or a bad sign) throws. */
function optional(name: string, value: number | null | undefined, check = requireFinite): number | null {
  return value == null ? null : check(name, value)
}

/** '5%', '0.1%', '7.5%': a rate for a step label, trimmed of float noise. */
function pct(ratePct: number): string {
  return `${+ratePct.toFixed(4)}%`
}

// ---------------------------------------------------------------------------
// FOB from the futures strip
// ---------------------------------------------------------------------------

/**
 * FOB price in USD/t from a futures quote in the asset's own unit plus the FOB basis over the
 * future (USD/t). Only meaningful for lines priced `futures`; throws when the asset has no tonne
 * factor (a quote that cannot be converted is never a data state).
 */
export function fobFromFutures(asset: AssetId, priceNative: number, basisUsdT: number): number {
  requireFinite('priceNative', priceNative)
  requireFinite('basisUsdT', basisUsdT)
  const usd = usdPerTonne(asset, priceNative)
  if (usd == null) throw new Error(`${asset} has no tonne factor: a futures quote cannot be converted to USD/t`)
  return usd + basisUsdT
}

// ---------------------------------------------------------------------------
// Tariffs
// ---------------------------------------------------------------------------

/** ASEAN member states (ISO-3166 alpha-2): origins that qualify for ATIGA preferential rates. */
export const ASEAN = ['BN', 'KH', 'ID', 'LA', 'MY', 'MM', 'PH', 'SG', 'TH', 'VN'] as const

/**
 * Tariff regimes an origin qualifies for, preferential first: AANZFTA for Australia and New
 * Zealand, ATIGA for ASEAN members, MFN for everyone. The ISO code is read case-insensitively
 * (the hub's contract schema does not upper-case origins). PH qualifies for ATIGA like any
 * member, but the domestic route never asks. RCEP is not modelled: no PH schedule row beats
 * ATIGA or AANZFTA for these lines.
 */
export function regimesForOrigin(origin: string): TariffRegime[] {
  const o = origin.toUpperCase()
  if (o === 'AU' || o === 'NZ') return ['AANZFTA', 'MFN']
  if ((ASEAN as readonly string[]).includes(o)) return ['ATIGA', 'MFN']
  return ['MFN']
}

export interface TariffQuery {
  commodity: ProcCommodityId
  origin: string
  quotaBucket: QuotaBucket
  /** The day the shipment clears customs: an ISO date (YYYY-MM-DD) or a month (YYYY-MM, resolved on its first day). */
  date: string
}

/**
 * The tariff row that applies: same commodity, the query's quota bucket (or a bucket-less `na`
 * row), valid on `date` (inclusive on both ends) and a regime the origin qualifies for. The lowest
 * rate wins, so a preferential row is picked only when it beats MFN; a tie goes to MFN (no
 * certificate of origin needed). Null when no row applies — the caller reports `tariff` missing.
 * A query with bucket `na` matches only bucket-less rows, never a quota row, so a quota line
 * (`QUOTA_LINES`: corn, sugar under MFN) needs an explicit bucket: the hub's contract schema makes
 * corn and sugar contracts state theirs, and a landed-cost quote must resolve one before asking.
 * `date` is YYYY-MM-DD or YYYY-MM (its first day); any other shape is a bug and throws, because a
 * malformed string would compare lexicographically and match every open-ended row.
 */
export function tariffFor(rows: readonly TariffRate[], q: TariffQuery): TariffRate | null {
  const date = MONTH_RE.test(q.date) ? `${q.date}-01` : q.date
  if (!ISO_DATE_RE.test(date)) throw new Error(`tariffFor: date must be YYYY-MM-DD or YYYY-MM (got ${q.date})`)
  const regimes = regimesForOrigin(q.origin)
  let best: TariffRate | null = null
  for (const r of rows) {
    if (r.commodity !== q.commodity || !Number.isFinite(r.ratePct)) continue
    if (r.quotaBucket !== q.quotaBucket && r.quotaBucket !== 'na') continue
    if (r.validFrom > date || (r.validTo != null && date > r.validTo)) continue
    if (!regimes.includes(r.regime)) continue
    if (best == null || r.ratePct < best.ratePct || (r.ratePct === best.ratePct && r.regime === 'MFN' && best.regime !== 'MFN')) best = r
  }
  return best
}

/** The applied-tariff record a landed-cost input carries, from the row `tariffFor` picked. */
export function tariffApplied(row: TariffRate): TariffApplied {
  return { ratePct: row.ratePct, regime: row.regime, quotaBucket: row.quotaBucket, source: row.source, validTo: row.validTo }
}

// ---------------------------------------------------------------------------
// Freight
// ---------------------------------------------------------------------------

export interface FreightEstimate {
  value: number | null
  modeled: boolean
  note: string
}

/**
 * Freight to the discharge port, USD/t: proxy route value × distance factor + parcel premium,
 * plus bunkerBeta × bunkerDelta when the route has a beta and a delta is given, floored at the
 * proxy value (the estimate is never below the proxy: a bunker fall cannot push it under, and the
 * note ends in '· floored at the proxy' when it tried to); the route's fixed estimate when the
 * proxy is not available (null or ≤ 0: a non-positive rate is no quote); null when neither
 * exists. Every estimate is modeled. A distance factor below 1 throws: Manila is never priced at
 * a discount to the proxy destination.
 */
export function freightUsdT(route: FreightRoute, proxyValue: number | null, bunkerDeltaUsdT?: number | null): FreightEstimate {
  if (!(route.distanceFactor >= 1)) throw new Error(`freight route ${route.id}: distanceFactor ${route.distanceFactor} is below 1 (never below the proxy)`)
  const proxy = optional('proxyValue', proxyValue)
  if (route.proxySeries != null && proxy != null && proxy > 0) {
    const premium = requireFinite('parcelPremiumUsdT', route.parcelPremiumUsdT)
    let value = proxy * route.distanceFactor + premium
    let note = `${route.proxySeries} ${proxy} × ${route.distanceFactor} + ${premium}`
    const beta = optional('bunkerBeta', route.bunkerBeta)
    const delta = optional('bunkerDeltaUsdT', bunkerDeltaUsdT)
    if (beta != null && delta != null) {
      value += beta * delta
      note += ` + ${beta} × bunker Δ ${delta}`
    }
    if (value < proxy) {
      value = proxy
      note += ' · floored at the proxy'
    }
    return { value, modeled: true, note }
  }
  const fixed = optional('fixedUsdT', route.fixedUsdT)
  if (fixed != null) return { value: fixed, modeled: true, note: 'fixed estimate' }
  return { value: null, modeled: false, note: 'no freight proxy' }
}

// ---------------------------------------------------------------------------
// The waterfall
// ---------------------------------------------------------------------------

type MakeStep = (key: WaterfallKey, label: string, phpT: number, note?: string | null) => WaterfallStep

const stepper =
  (usdPhp: number, modeledKeys: readonly WaterfallKey[]): MakeStep =>
  (key, label, phpT, note = null) => ({ key, label, phpT, usdT: phpT / usdPhp, modeled: modeledKeys.includes(key), note })

function vatLabel(prefix: string, exempt: boolean, creditable: boolean): string {
  return `${prefix} ${pct(VAT_RATE * 100)} (${exempt ? 'exempt' : creditable ? 'creditable' : 'not creditable'})`
}

/** 'Duty 5% MFN in-quota', 'Duty 0% AANZFTA' (no bucket for a bucket-less row). */
function dutyLabel(t: TariffApplied): string {
  const bucket = t.quotaBucket === 'in' ? ' in-quota' : t.quotaBucket === 'out' ? ' out-quota' : ''
  return `Duty ${pct(t.ratePct)} ${t.regime}${bucket}`
}

function fxNote(fx: FxQuote): string {
  return `${+fx.usdPhp.toFixed(4)} PHP/USD · ${fx.kind} · ${fx.source}${fx.asOf ? ` · ${fx.asOf}` : ''}`
}

const IMPORT_NUMERICS = ['insurancePct', 'portDuesUsdT', 'wharfagePhpT', 'brokeragePhpT', 'sraFeePhpT', 'shrinkPct', 'inlandPhpT', 'financeDays', 'financeRate', 'demurrageExpPhpT'] as const satisfies readonly (keyof LandedCostInput)[]

function importRoute(i: LandedCostInput, usdPhp: number): LandedCostResult {
  for (const k of IMPORT_NUMERICS) requireFinite(k, i[k])
  const missing: string[] = []
  const mk = stepper(usdPhp, i.modeledKeys)

  // Contract price in USD/t at its basis; an AUD price crosses through pesos (fx.toPhp / fx.usdPhp).
  const price = i.price
  let priceUsd: number | null = null
  let crossNote: string | null = null
  if (price == null) missing.push('price')
  else {
    const value = requireNonNegative('price.value', price.value)
    if (price.currency === 'USD') priceUsd = value
    else if (i.fx.currency === price.currency) {
      const toPhp = requireFinite('fx.toPhp', i.fx.toPhp)
      if (toPhp <= 0) throw new Error(`fx.toPhp must be positive (got ${toPhp})`)
      priceUsd = (value * toPhp) / usdPhp
      crossNote = `${value} ${price.currency}/t × ${toPhp} PHP/${price.currency} ÷ ${usdPhp} PHP/USD`
    } else missing.push(`fx:${price.currency}`)
  }
  const basis = price?.basis ?? null
  const basisLabel = basis ? basis.toUpperCase() : null

  // Freight is an input only for a FOB price (or while the price is unknown); CFR and CIF include it.
  const freightInput = optional('freightUsdT', i.freightUsdT, requireNonNegative)
  const needsFreight = basis == null || basis === 'fob'
  const freightUsd = needsFreight ? freightInput : null
  if (needsFreight && freightUsd == null) missing.push('freight')

  // The USD chain on the known legs: price → CFR → CIF. An incomplete chain (the price, its cross
  // or the freight missing) has no customs value, so the ad-valorem legs are 0 and the total is a
  // legs-only figure; `missing` holds exactly the base gaps here, and the note names them. A step
  // that is 0 for a structural reason (CIF-included insurance, exempt VAT, no tariff row) keeps its
  // own note; the base note explains the zeros the base would otherwise have produced.
  const complete = priceUsd != null && (!needsFreight || freightUsd != null)
  const baseNote = complete ? null : `base incomplete (missing ${missing.join(', ')})`
  const knownUsd = (priceUsd ?? 0) + (freightUsd ?? 0)
  const insuranceUsd = complete && basis !== 'cif' ? knownUsd * i.insurancePct : 0
  const cifUsd = knownUsd + insuranceUsd
  // The customs value in pesos when the chain is complete; the known legs in pesos otherwise.
  const basePhp = cifUsd * usdPhp

  const ratePct = i.tariff != null ? requireFinite('tariff.ratePct', i.tariff.ratePct) : null
  if (ratePct == null) missing.push('tariff')
  const dutyPhp = complete && ratePct != null ? (basePhp * ratePct) / 100 : 0
  const handling = optional('handlingPhpT', i.handlingPhpT)
  if (handling == null) missing.push('handling')
  const handlingPhp = handling ?? 0
  const portDuesPhp = i.portDuesUsdT * usdPhp
  const portPhp = i.wharfagePhpT + handlingPhp + portDuesPhp + i.sraFeePhpT
  // NIRC s.107: VAT on the customs value, the duty and the charges paid before release.
  const vatBasePhp = basePhp + dutyPhp + i.brokeragePhpT + portPhp
  const vatPhp = complete && !i.vat.exempt ? VAT_RATE * vatBasePhp : 0
  const shrinkPhp = complete ? (basePhp + dutyPhp) * i.shrinkPct : 0
  const financePhp = complete ? ((basePhp + dutyPhp + vatPhp) * i.financeRate * i.financeDays) / 360 : 0
  const landedExPortPhp = basePhp + dutyPhp + vatPhp + portPhp + i.brokeragePhpT + shrinkPhp + i.demurrageExpPhpT
  const ddpMillPhpT = landedExPortPhp + i.inlandPhpT + financePhp

  const priceNote = price == null ? 'missing' : priceUsd == null ? `no ${price.currency}/PHP quote (missing)` : `${price.value} ${price.currency}/t ${basisLabel}`
  const freightNote = !needsFreight ? `included in the ${basisLabel} price` : freightUsd == null ? 'missing' : null
  const steps: WaterfallStep[] = [mk('contract_price', `Contract price (${basisLabel ?? 'missing'})`, (priceUsd ?? 0) * usdPhp, priceNote)]
  if (price != null && price.currency !== 'USD') steps.push(mk('fx_cross', `${price.currency} → USD cross`, 0, crossNote ?? `no ${price.currency}/PHP quote (missing)`))
  steps.push(
    mk('freight', 'Ocean freight', (freightUsd ?? 0) * usdPhp, freightNote),
    mk('insurance', `Marine insurance ${pct(i.insurancePct * 100)}`, insuranceUsd * usdPhp, basis === 'cif' ? 'included in the CIF price' : baseNote),
    mk('fx', 'FX to pesos', 0, fxNote(i.fx)),
    mk('duty', i.tariff ? dutyLabel(i.tariff) : 'Duty', dutyPhp, i.tariff ? (baseNote ?? i.tariff.source) : 'no tariff row (missing)'),
    mk('sra_fee', 'SRA fee', i.sraFeePhpT),
    mk('wharfage', 'Wharfage', i.wharfagePhpT),
    mk('handling', 'Handling', handlingPhp, handling == null ? 'missing' : null),
    mk('port_dues', 'Port dues', portDuesPhp),
    mk('brokerage', 'Brokerage', i.brokeragePhpT),
    mk('vat', vatLabel('Import VAT', i.vat.exempt, i.vat.creditable), vatPhp, (i.vat.exempt ? null : baseNote) ?? i.vat.note ?? null),
    mk('shrink', `Shrink ${pct(i.shrinkPct * 100)}`, shrinkPhp, baseNote),
    mk('demurrage', 'Demurrage (expected)', i.demurrageExpPhpT),
    mk('inland', 'Inland to mill', i.inlandPhpT),
    mk('finance', `Finance ${i.financeDays} d at ${pct(i.financeRate * 100)}`, financePhp, baseNote),
  )

  return {
    commodity: i.commodity,
    route: 'import',
    steps,
    fobUsdT: basis === 'fob' ? priceUsd : null,
    cifUsdT: complete ? cifUsd : null,
    dutiablePhpT: complete ? basePhp : null,
    dutyPhpT: dutyPhp,
    vatPhpT: vatPhp,
    ddpMillPhpT,
    ddpMillUsdT: ddpMillPhpT / usdPhp,
    effectiveCostPhpT: ddpMillPhpT - (i.vat.creditable ? vatPhp : 0),
    missing,
    fx: i.fx,
    tariffApplied: i.tariff,
    modeled: steps.some((s) => s.modeled) || missing.length > 0,
  }
}

/**
 * Domestic route: SRA millsite sugar / molasses, or PH corn at farmgate with its drying and
 * aflatoxin discount as a negative premium. No freight, duty or import VAT; domestic VAT (12 %)
 * unless the line is exempt, on the millsite price plus the premium, inland outside the base.
 */
function domesticRoute(i: LandedCostInput, usdPhp: number): LandedCostResult {
  const missing: string[] = []
  const mk = stepper(usdPhp, i.modeledKeys)
  const d = i.domestic
  if (d == null) missing.push('domestic')
  const millsite = d ? requireNonNegative('domestic.millsitePhpT', d.millsitePhpT) : 0
  const premium = d ? requireFinite('domestic.premiumPhpT', d.premiumPhpT) : 0
  const inland = d ? requireFinite('domestic.inlandPhpT', d.inlandPhpT) : 0
  const exempt = d ? d.vatExempt : i.vat.exempt
  const vatRate = exempt ? 0 : VAT_RATE
  const vatPhp = vatRate * (millsite + premium)
  const ddpMillPhpT = (millsite + premium) * (1 + vatRate) + inland

  const steps: WaterfallStep[] = [
    mk('millsite', i.commodity === 'corn' ? 'Farmgate price' : 'Millsite price', millsite, d ? null : 'missing'),
    mk('premium', 'Quality premium / discount', premium),
    mk('vat', vatLabel('VAT', exempt, i.vat.creditable), vatPhp, i.vat.note ?? null),
    mk('inland', 'Inland to mill', inland),
  ]

  return {
    commodity: i.commodity,
    route: 'domestic',
    steps,
    fobUsdT: null,
    cifUsdT: null,
    dutiablePhpT: null,
    dutyPhpT: 0,
    vatPhpT: vatPhp,
    ddpMillPhpT,
    ddpMillUsdT: ddpMillPhpT / usdPhp,
    effectiveCostPhpT: ddpMillPhpT - (i.vat.creditable ? vatPhp : 0),
    missing,
    fx: i.fx,
    tariffApplied: null,
    modeled: steps.some((s) => s.modeled) || missing.length > 0,
  }
}

/**
 * The landed cost of one tonne delivered to the mill, as a waterfall of pesos increments plus the
 * totals: `ddpMillPhpT` is the cash view (VAT included) and `effectiveCostPhpT` the COGS view
 * (VAT removed when the business unit can credit it). `missing` lists the null inputs; while the
 * price chain is incomplete the total is a legs-only figure (see the header) that the UI must
 * present with `missing`, never as a landed cost. `modeled` is true when any step is modeled or
 * anything is missing.
 */
export function landedCost(i: LandedCostInput): LandedCostResult {
  const usdPhp = requireFinite('fx.usdPhp', i.fx.usdPhp)
  if (usdPhp <= 0) throw new Error(`fx.usdPhp must be positive (got ${usdPhp})`)
  return i.route === 'domestic' ? domesticRoute(i, usdPhp) : importRoute(i, usdPhp)
}

/** Sum of the steps' pesos increments (the UI's running total). */
export function waterfallTotal(steps: readonly Pick<WaterfallStep, 'phpT'>[]): number {
  return steps.reduce((s, x) => s + x.phpT, 0)
}

/** The waterfall invariant: the steps sum to `ddpMillPhpT` within `tol` pesos per tonne. */
export function stepsSumCheck(result: Pick<LandedCostResult, 'steps' | 'ddpMillPhpT'>, tol = 1e-6): boolean {
  return Math.abs(waterfallTotal(result.steps) - result.ddpMillPhpT) <= tol
}
