// Exposure, mark-to-market and purchase-price variance of the Commodity Procurement book: per
// line, the open tonnes after the coverage ladder, the MTM of the derivative book and of the
// fixed-price contracts, the realised hedge P&L of the fiscal year, the PPV of the delivered
// contracts against the budget with a sequential attribution, and the margin stress. Every price
// is READ through prices.ts, fx.ts and landedCost.ts; a missing one is null with a note naming the
// fix, never 0. Decisions a reader must know:
// - Sign register: every MTM here is P&L, gain positive — a long future gains when the mark rises,
//   a fixed purchase gains when the market rises ((current − fixed) × tonnes). The page view
//   (shared/procurement-views.ts MtmRow) flips hedges into its adverse-positive register itself.
// - Options are marked on the premium basis: entry = the premium, value = the Black-76 price on the
//   contract month's settle (σ = the policy's vol multiplier × the module's default annual vol of
//   the line's factor, T = months to the contract month ÷ 12, r = OPTION_RATE; no implied vols are
//   loaded) when deltaSource is 'black76', else the linear-delta approximation (mark − trade price)
//   × delta, labelled 'approximate (linear delta)'. Both are modeled.
// - FX legs are marked at the USD/PHP spot, never through a contract settle: a forward or NDF at
//   (spot − contracted rate) × notional × side; an FX option by its delta on the reference rate it
//   was struck against (h.price): (spot − price) × notional × delta × side — the first-order
//   premium-basis mark and the only one possible, because the hub records neither a call/put flag
//   nor a premium unit for an FX option — labelled approximate and modeled. Its realised P&L
//   carries the same delta.
// - A line's figure is null, with the note, whenever any counted leg cannot be priced: a partial
//   sum would read as the book's MTM. A line with nothing to mark is null without a note.
// - Fiscal year = calendar year of the as-of (the budgets are keyed FY-01…FY-12). Realised P&L
//   counts the hedges closed or expired in it on or before the as-of: an expired commodity option
//   with no close price expired worthless (the premium lost, or kept when written) and is valued
//   at 0, noted and modeled; an expired future, swap or FX leg needs its close price. The PPV
//   counts the contracts delivered in the fiscal year.
// - A fixed contract is marked at its own origin, month and legs: the landed cost at its price
//   against the landed cost at the strip, so the difference isolates the price. Only futures-priced
//   lines have a market leg (malt is priced by its own contracts, SRA lines by allocation); a
//   peso-priced or domestic (PH) contract has no USD market leg. The FX lock is the ladder's business.
// - The PPV of a domestic (PH) contract puts the contract's own PHP/t into the domestic leg in
//   place of the farmgate / millsite series (premium 0; inland 0 under DAP, the params' trucking
//   otherwise) and reads it as VAT-exclusive like the series it replaces: the route adds 12 % VAT
//   unless the line is exempt (corn is, sugar is not — creditable for a VAT-registered unit).
// - Budgets are read as of the as-of date (coverage.ts budgetAsOf: set on or before it, newest
//   fiscal year then version), so a budget set after a backtest's or a past-dated mark's as-of is
//   unseen, as a later stock count is.
// - ppvAttribution is pure: the budget factors are replaced by the actual ones in the frozen order
//   price → basis → freight → fx → volume over (price + basis + freight) × fx × tonnes; what the
//   realised landed total holds beyond the four factors (duty, VAT, port charges) is a residual
//   booked to `volume`. Unobservable actual factors are booked at budget — the freight inside a
//   CFR/CIF price, the basis inside a fixed price, both of a domestic purchase, the FX of a
//   peso-priced contract — so their effect is 0 and the difference lands in `price`. A budget row
//   without components (PUT /budgets) is one all-in figure: the split then compares the actual's
//   effective landed USD/t with budgetUsdT in `price` (basis and freight 0) and books the FX move
//   on that all-in cost to `fx`; the note says so.
import type { Provenance } from '../../shared/api.js'
import {
  HEDGE_ROOT_SPECS,
  PROC_COMMODITIES,
  monthOf,
  monthsAhead,
  type BudgetRow,
  type BusinessUnitId,
  type Contract,
  type ContractStatus,
  type CoverageLadder,
  type CoverageResponse,
  type ExposureView,
  type Fixation,
  type FxQuote,
  type Hedge,
  type HedgeRoot,
  type HedgeStatus,
  type Incoterm,
  type LandedCostInput,
  type LandedCostResult,
  type PriceSnapshot,
  type ProcCommodityId,
  type ProcPolicy,
} from '../../shared/procurement.js'
import { black76Call, black76Put } from '../../shared/procurement/black76.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import { usdPerTonne } from '../../shared/universe.js'
import { budgetAsOf, coverageFor } from './coverage.js'
import { FX_FIX, dateOf, fxQuoteFor, fxRate } from './fx.js'
import { BUDGET_ORIGINS, resolveLandedInput, type ResolvedLanded } from './landedCost.js'
import { contractSymbol, frontPrice, priceSnapshot, rootOf, settleFor, type PricePoint } from './prices.js'
import { currentPolicy, ensureProcurement, listContracts, listFixations, listHedges } from './repo.js'
import { DEFAULT_VOLS_ANNUAL, factorOfLine, marginStress } from './risk.js'

/** Continuously compounded rate of the Black-76 option marks (assumption; no curve is loaded). */
export const OPTION_RATE = 0.04
export const LINEAR_DELTA_NOTE = 'approximate (linear delta)'
export const STORED_DELTA_NOTE = 'approximate (stored manual delta)'
/** The note on an expired commodity option valued without a close price (header). */
export const EXPIRED_WORTHLESS_NOTE = 'has no close price: valued at 0 (expired worthless)'
const COUNTED_HEDGE = new Set<HedgeStatus>(['approved', 'open'])
const REALISED_HEDGE = new Set<HedgeStatus>(['closed', 'expired'])
const MARKED_CONTRACT = new Set<ContractStatus>(['approved', 'open', 'shipped'])
const EXCHANGE_INSTRUMENTS = new Set<Hedge['instrument']>(['futures', 'option_call', 'option_put'])
const PRICE_BASIS_OF_INCOTERM: Record<Incoterm, 'fob' | 'cfr' | 'cif'> = { FOB: 'fob', CFR: 'cfr', CIF: 'cif', DAP: 'cif', EXW: 'fob' }
const SETTLE_FIX = 'run npm run data:yahoo or seed a dated proc_price_snapshots row'
const BUDGET_FIX = 'run POST /api/procurement/budgets/from-strip or PUT /api/procurement/budgets'

export type LineExposure = ExposureView['byCommodity'][number]
export type PpvSplit = NonNullable<LineExposure['ppvSplit']>

export interface ExposureScope {
  commodity?: ProcCommodityId
  entityId?: BusinessUnitId
  /** A coverageFor result already computed for this as-of and scope (the mark job's): its ladders are used as given instead of laddering again. */
  coverage?: CoverageResponse
}

const sideSign = (h: Hedge): number => (h.side === 'buy' ? 1 : -1)
const isOption = (h: Hedge): boolean => h.instrument.startsWith('option')
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
/** The delta an FX leg's mark and realised P&L carry: an FX option's stored delta, 1 for a forward or NDF (header). */
const fxLegDelta = (h: Hedge): number => (h.instrument === 'fx_option' ? h.delta : 1)

/** FX legs (forwards, NDFs, options on a USD notional) are marked at the spot, never through a contract settle. */
export function isFxLeg(h: Hedge): boolean {
  return HEDGE_ROOT_SPECS[h.root].kind === 'fx' || h.instrument.startsWith('fx_')
}

/** An expired commodity option with no close price expired worthless: it is valued at a close of 0 (header). */
export function expiredWorthless(h: Hedge): boolean {
  return h.status === 'expired' && isOption(h) && h.closePrice == null
}

/** Fiscal year of a date: the calendar year (budgets are keyed FY-01…FY-12). */
export function fiscalYearOf(date: string): number {
  return Number(date.slice(0, 4))
}

// ---------------------------------------------------------------------------
// Hedge marks (pure)
// ---------------------------------------------------------------------------

export interface HedgeMtm {
  mtmUsd: number | null
  method: 'futures' | 'black76' | 'linear_delta'
  note: string | null
}

/** Annualised vol of an option mark: the policy multiplier on the module's default vol of the line's factor (realised-vol proxy). */
export function optionSigma(h: Hedge, policy: ProcPolicy): number {
  return policy.options.volMultiplier * DEFAULT_VOLS_ANNUAL[factorOfLine(h.commodity)]
}

/** Years to the contract month (0 once it has arrived: the option is marked at its intrinsic value). */
export function optionYears(asOfMonth: string, contractMonth: string): number {
  return Math.max(0, monthsAhead(asOfMonth, contractMonth)) / 12
}

/**
 * MTM of a commodity hedge at a mark in the root's quote unit, USD, gain positive: futures and
 * swaps (mark − price) × pointValue × lots × side; options on the premium basis — Black-76 value
 * at the mark less the premium when deltaSource is 'black76', else (mark − price) × delta
 * (approximate, the note saying whether the delta is linear or a stored manual one). An option
 * without strike or premium cannot be marked.
 */
export function commodityHedgeMtm(h: Hedge, mark: number, policy: ProcPolicy, asOfMonth: string): HedgeMtm {
  const scale = HEDGE_ROOT_SPECS[h.root].pointValue * h.lots * sideSign(h)
  if (!isOption(h)) return { mtmUsd: (mark - h.price) * scale, method: 'futures', note: null }
  if (h.strike == null || h.premium == null) return { mtmUsd: null, method: h.deltaSource === 'black76' ? 'black76' : 'linear_delta', note: `${h.id}: option without strike or premium` }
  if (h.deltaSource === 'black76') {
    const price = h.instrument === 'option_call' ? black76Call : black76Put
    const value = price(mark, h.strike, optionSigma(h, policy), optionYears(asOfMonth, h.contractMonth), OPTION_RATE)
    return { mtmUsd: (value - h.premium) * scale, method: 'black76', note: null }
  }
  return { mtmUsd: (mark - h.price) * h.delta * scale, method: 'linear_delta', note: h.deltaSource === 'manual' ? STORED_DELTA_NOTE : LINEAR_DELTA_NOTE }
}

/**
 * MTM of an FX leg in pesos at the USD/PHP spot, gain positive: (spot − contracted rate) ×
 * notional × side for a forward or NDF; an FX option by its delta on its reference rate (header,
 * approximate). Null without a notional.
 */
export function fxLegMtmPhp(h: Hedge, spot: number): number | null {
  if (h.notionalUsd == null) return null
  return (spot - h.price) * h.notionalUsd * sideSign(h) * fxLegDelta(h)
}

/**
 * Realised P&L of a closed or expired hedge in USD, gain positive: commodity legs (close − entry)
 * × pointValue × lots × side with the premium as the entry of an option; FX legs (close − rate) ×
 * notional × side (× the delta of an FX option) in pesos, converted at the close rate. An expired
 * commodity option without a close price closed at 0 (expired worthless). Null without a close
 * price otherwise, or without a notional.
 */
export function realisedPnlUsd(h: Hedge): number | null {
  const close = h.closePrice ?? (expiredWorthless(h) ? 0 : null)
  if (close == null) return null
  if (isFxLeg(h)) return h.notionalUsd == null || close <= 0 ? null : ((close - h.price) * h.notionalUsd * sideSign(h) * fxLegDelta(h)) / close
  const entry = isOption(h) ? h.premium : h.price
  return entry == null ? null : (close - entry) * HEDGE_ROOT_SPECS[h.root].pointValue * h.lots * sideSign(h)
}

// ---------------------------------------------------------------------------
// Purchase-price variance attribution (pure)
// ---------------------------------------------------------------------------

export interface PpvComponents {
  /** Futures-implied (or contract) FOB price before the basis, USD/t. */
  priceUsdT: number
  basisUsdT: number
  freightUsdT: number
  /** Pesos per dollar. */
  usdPhp: number
  volumeT: number
  /** The landed PHP/t actually paid or budgeted; when given, what the four factors do not explain is a residual booked to `volume`. */
  landedPhpT?: number | null
}

export interface PpvAttribution {
  /** actual tonnes × actual landed − budget tonnes × budget landed (positive = cost above budget). */
  totalPhp: number
  split: PpvSplit
  /** The part of `split.volume` the four factors and the volume step did not explain (0 without landed totals). */
  residualPhp: number
}

const PPV_FACTORS = ['priceUsdT', 'basisUsdT', 'freightUsdT', 'usdPhp', 'volumeT'] as const
const corePhpT = (c: PpvComponents): number => (c.priceUsdT + c.basisUsdT + c.freightUsdT) * c.usdPhp
const landedOf = (c: PpvComponents): number => c.landedPhpT ?? corePhpT(c)

/** A side's factors, and its landed total when given, must be finite numbers: a NaN here is a bug, not a data state. */
function requireFiniteComponents(name: string, c: PpvComponents): void {
  for (const k of PPV_FACTORS) if (!Number.isFinite(c[k])) throw new Error(`ppvAttribution: ${name}.${k} must be a finite number (got ${c[k]})`)
  if (c.landedPhpT != null && !Number.isFinite(c.landedPhpT)) throw new Error(`ppvAttribution: ${name}.landedPhpT must be a finite number (got ${c.landedPhpT})`)
}

/**
 * Sequential attribution of a purchase-price variance, frozen order price → basis → freight → fx →
 * volume: each effect is the change of (price + basis + freight) × fx × budget tonnes when that one
 * factor moves from budget to actual, the others standing where the earlier steps left them; the
 * volume effect is the tonnes difference at the actual per-tonne cost. The effects telescope to
 * the total exactly; a residual exists only when a side carries `landedPhpT` (legs outside the four
 * factors) and is booked to `volume`. A non-finite factor or landed total throws.
 */
export function ppvAttribution(budget: PpvComponents, actual: PpvComponents): PpvAttribution {
  requireFiniteComponents('budget', budget)
  requireFiniteComponents('actual', actual)
  let cur: PpvComponents = { ...budget }
  const effect = (next: Partial<PpvComponents>): number => {
    const before = corePhpT(cur)
    cur = { ...cur, ...next }
    return (corePhpT(cur) - before) * budget.volumeT
  }
  const price = effect({ priceUsdT: actual.priceUsdT })
  const basis = effect({ basisUsdT: actual.basisUsdT })
  const freight = effect({ freightUsdT: actual.freightUsdT })
  const fx = effect({ usdPhp: actual.usdPhp })
  const volume = (actual.volumeT - budget.volumeT) * corePhpT(actual)
  const totalPhp = actual.volumeT * landedOf(actual) - budget.volumeT * landedOf(budget)
  const residualPhp = totalPhp - (price + basis + freight + fx + volume)
  return { totalPhp, split: { price, basis, freight, fx, volume: volume + residualPhp }, residualPhp }
}

// ---------------------------------------------------------------------------
// Fixed-contract MTM and realised PPV (read the stores)
// ---------------------------------------------------------------------------

/** The price chain of a waterfall is complete (the landed-cost service's own rule). */
function complete(r: LandedCostResult): boolean {
  return r.route === 'domestic' ? !r.missing.includes('domestic') : r.cifUsdT != null
}

/** Why a fixed contract has no USD market leg to mark against; null when it has one. */
function noMarketLeg(c: Contract): string | null {
  if (PROC_COMMODITIES[c.commodity].priceBasis !== 'futures') return `${label(c.commodity)} has no market leg (${PROC_COMMODITIES[c.commodity].priceBasis === 'contract' ? 'priced by its own contracts' : 'no free reference price'})`
  if (c.origin.toUpperCase() === 'PH') return 'domestic route: no USD market leg'
  if (c.currency === 'PHP') return 'peso-priced: no USD market leg'
  if (c.fixedPrice == null) return 'no fixed price'
  return null
}

/** The landed-cost input of a contract's origin, month and legs, with the FX quote of its currency (the AUD cross for an AUD price). */
function contractLandedInput(c: Contract, asOf: string): { input: LandedCostInput | null; note: string | null } {
  const r = resolveLandedInput({ commodity: c.commodity, origin: c.origin, month: c.deliveryMonth, quotaBucket: c.quotaBucket, asOf, entityId: c.entityId })
  if (!r.input) return { input: null, note: r.notes[0] ?? 'no landed-cost input' }
  if (c.currency !== 'AUD') return { input: r.input, note: null }
  const aud = fxQuoteFor('spot', asOf, undefined, 'AUD')
  return aud ? { input: { ...r.input, fx: aud }, note: null } : { input: null, note: `no AUD/PHP cross stored on or before ${asOf} (Yahoo AUDPHP=X or AUDUSD=X) — run npm run data:yahoo` }
}

/**
 * MTM of a fixed-price contract with a market leg (noMarketLeg returned null), USD, gain positive:
 * (landed USD/t at the strip − landed USD/t at the fixed price) × tonnes, both at the contract's
 * origin, month and legs; null with why when either chain is incomplete.
 */
function contractMtm(c: Contract, asOf: string): { mtmUsd: number | null; note: string | null } {
  const { input, note } = contractLandedInput(c, asOf)
  if (!input) return { mtmUsd: null, note: `${c.id}: ${note}` }
  const current = landedCost(input)
  if (!complete(current)) return { mtmUsd: null, note: `${c.id}: market leg incomplete (missing ${current.missing.join(', ')})` }
  const fixed = landedCost({ ...input, price: { basis: PRICE_BASIS_OF_INCOTERM[c.incoterm], value: c.fixedPrice as number, currency: c.currency === 'AUD' ? 'AUD' : 'USD' } })
  if (!complete(fixed)) return { mtmUsd: null, note: `${c.id}: fixed leg incomplete (missing ${fixed.missing.join(', ')})` }
  return { mtmUsd: (current.ddpMillUsdT - fixed.ddpMillUsdT) * c.quantityT, note: null }
}

function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/**
 * The FX a delivered contract settled at: its locked rate (kind 'locked'), else the spot of its
 * currency at the end of the delivery month (capped at the as-of); a peso-priced contract takes the
 * budget's assumption so no FX effect is invented for it. Null when no rate is stored.
 */
function realisedFx(c: Contract, asOf: string, budgetFx: number): FxQuote | null {
  if (c.currency === 'PHP') return { currency: 'PHP', toPhp: 1, usdPhp: budgetFx, kind: 'budget', asOf: null, source: `budget FX assumption ${budgetFx} PHP/USD (peso-priced contract)` }
  const date = [monthEnd(c.deliveryMonth), asOf].sort()[0]
  const spot = fxQuoteFor('spot', date, undefined, c.currency)
  if (c.fxRateLocked == null || !(c.fxRateLocked > 0)) return spot
  const usdPhp = c.currency === 'USD' ? c.fxRateLocked : spot?.usdPhp
  return usdPhp == null ? null : { currency: c.currency, toPhp: c.fxRateLocked, usdPhp, kind: 'locked', asOf: null, source: `${c.currency}/PHP ${c.fxRateLocked} locked on contract ${c.id}` }
}

/** Tonnes-weighted futures quote of a basis contract: its fixations, the unfixed remainder at the stored settle of its futures leg. */
function basisContractQuote(c: Contract, fixations: Fixation[], asOf: string): { quote: number; note: null } | { quote: null; note: string } {
  const root = c.futuresRoot as HedgeRoot
  const own = fixations.filter((f) => f.contractId === c.id)
  const fixedT = own.reduce((s, f) => s + f.tonnes, 0)
  const fixedValue = own.reduce((s, f) => s + f.tonnes * f.futuresPrice, 0)
  const unfixedT = Math.max(0, c.quantityT - fixedT)
  if (unfixedT <= 0) return { quote: fixedValue / fixedT, note: null }
  const settle = settleFor(root, c.futuresMonth as string, asOf)
  if (!settle) return { quote: null, note: `${unfixedT} t unfixed and no settle for ${contractSymbol(root, c.futuresMonth as string)} on or before ${asOf} — ${SETTLE_FIX}` }
  return { quote: (fixedValue + unfixedT * settle.price) / (fixedT + unfixedT), note: null }
}

/** A delivered contract's price per tonne at its incoterm basis. */
interface ContractUnit {
  usdT: number
  /** The same in pesos at the settlement FX. */
  phpT: number
  /** The basis of a basis contract, USD/t; null for a fixed price (its basis is unobservable). */
  basisUsdT: number | null
}

/** A delivered contract's price per tonne (the basis of a basis contract separately), or why it cannot be priced. */
function contractUnit(c: Contract, fixations: Fixation[], asOf: string, fx: FxQuote): { unit: ContractUnit; note: null } | { unit: null; note: string } {
  if (c.priceType === 'basis') {
    if (c.futuresRoot == null || c.futuresMonth == null || c.basis == null) return { unit: null, note: 'basis contract without a futures leg' }
    const q = basisContractQuote(c, fixations, asOf)
    if (q.quote == null) return { unit: null, note: q.note }
    const asset = HEDGE_ROOT_SPECS[c.futuresRoot].asset
    const futuresUsdT = asset == null ? null : usdPerTonne(asset, q.quote)
    if (futuresUsdT == null) return { unit: null, note: `${c.futuresRoot} has no tonne factor` }
    const usdT = futuresUsdT + c.basis
    return { unit: { usdT, phpT: usdT * fx.usdPhp, basisUsdT: c.basis }, note: null }
  }
  if (c.priceType !== 'fixed' || c.fixedPrice == null) return { unit: null, note: `${c.priceType} contract without a fixed price` }
  const phpT = c.fixedPrice * fx.toPhp
  return { unit: { usdT: c.currency === 'USD' ? c.fixedPrice : phpT / fx.usdPhp, phpT, basisUsdT: null }, note: null }
}

/**
 * The budget's factors for a contract's tonnes. With components (a budget from the strip): FOB
 * less the policy's default basis at the budget origin, the waterfall's freight, the FX
 * assumption, the budget PHP/t. Without them (a hand-entered row) the budget is one all-in
 * figure: budgetUsdT as the price, basis and freight 0 — `allIn` (header).
 */
function budgetComponents(b: BudgetRow, commodity: ProcCommodityId, policy: ProcPolicy, volumeT: number): { budget: PpvComponents; allIn: boolean } {
  const comp = b.components
  if (!comp) return { budget: { priceUsdT: b.budgetUsdT, basisUsdT: 0, freightUsdT: 0, usdPhp: b.fxAssumption, volumeT, landedPhpT: b.budgetPhpT }, allIn: true }
  const fob = comp.fobUsdT ?? comp.steps.find((s) => s.key === 'contract_price')?.usdT ?? b.budgetUsdT
  const origin = BUDGET_ORIGINS[commodity]
  const basis = (origin && policy.defaultBasis[commodity]?.[origin]?.usdT) || 0
  return { budget: { priceUsdT: fob - basis, basisUsdT: basis, freightUsdT: comp.steps.find((s) => s.key === 'freight')?.usdT ?? 0, usdPhp: b.fxAssumption, volumeT, landedPhpT: b.budgetPhpT }, allIn: false }
}

/**
 * The realised landed cost of a delivered contract at its settlement FX: on the import route its
 * price at its incoterm basis; on the domestic route its PHP/t in the domestic leg in place of
 * the farmgate / millsite series (premium 0, inland 0 under DAP; header).
 */
function realisedLanded(c: Contract, input: LandedCostInput, fx: FxQuote, unit: ContractUnit): LandedCostResult {
  if (input.route === 'domestic') {
    const domestic = { millsitePhpT: unit.phpT, premiumPhpT: 0, inlandPhpT: c.incoterm === 'DAP' ? 0 : input.inlandPhpT, vatExempt: input.vat.exempt }
    return landedCost({ ...input, fx, domestic, modeledKeys: input.modeledKeys.filter((k) => k !== 'millsite' && k !== 'premium') })
  }
  return landedCost({ ...input, fx, price: { basis: PRICE_BASIS_OF_INCOTERM[c.incoterm], value: unit.usdT, currency: 'USD' } })
}

/**
 * The actual's factors (header): against an all-in budget the effective landed USD/t as the price
 * with basis and freight 0; else the contract's price at its basis with the unobservable factors
 * (the freight inside a CFR/CIF or domestic price, the basis of a fixed price) at budget.
 */
function actualComponents(c: Contract, res: LandedCostResult, fx: FxQuote, unit: ContractUnit, budget: PpvComponents, allIn: boolean): PpvComponents {
  const volumeT = c.quantityT
  const landedPhpT = res.effectiveCostPhpT
  if (allIn) return { priceUsdT: landedPhpT / fx.usdPhp, basisUsdT: 0, freightUsdT: 0, usdPhp: fx.usdPhp, volumeT, landedPhpT }
  const freightIncluded = res.route === 'domestic' || PRICE_BASIS_OF_INCOTERM[c.incoterm] !== 'fob'
  const freightUsdT = freightIncluded ? budget.freightUsdT : (res.steps.find((s) => s.key === 'freight')?.usdT ?? 0)
  const basisUsdT = unit.basisUsdT ?? budget.basisUsdT
  return { priceUsdT: unit.usdT - (freightIncluded ? budget.freightUsdT : 0) - basisUsdT, basisUsdT, freightUsdT, usdPhp: fx.usdPhp, volumeT, landedPhpT }
}

/**
 * Why a priced contract's legs could not be resolved: the resolver's own gap, except its no-settle
 * empty state, which is the resolver's limitation (it prices the strip before the legs), not the
 * figure's — a caller-supplied price is a pending landedCost.ts change, so no ingest is prescribed.
 */
function legsNote(c: Contract, r: ResolvedLanded): string {
  if (!r.missing.includes('prices')) return r.notes[0] ?? 'no landed-cost input'
  return `landed-cost legs unresolved: the resolver needs a stored ${rootOf(c.commodity) ?? c.commodity} settle even for a ${c.priceType} price (a caller-supplied price is a pending landedCost.ts change); a stored settle or a dated proc_price_snapshots row unblocks it`
}

/**
 * Realised purchase-price variance of a delivered contract against its month's budget as known at
 * the as-of: the landed cost (COGS view, as the budget) at the contract's price, origin, legs and
 * settlement FX, split by ppvAttribution. Null with why when the month has no budget or the
 * contract cannot be priced; `allIn` when the budget row has no components.
 */
function contractPpv(c: Contract, fixations: Fixation[], asOf: string, policy: ProcPolicy): { ppv: PpvAttribution | null; allIn: boolean; note: string | null } {
  const b = budgetAsOf(c.commodity, c.deliveryMonth, asOf)
  if (!b) return { ppv: null, allIn: false, note: `${c.id}: no budget row for ${c.commodity} ${c.deliveryMonth} set on or before ${asOf} — ${BUDGET_FIX}` }
  const { budget, allIn } = budgetComponents(b, c.commodity, policy, c.quantityT)
  const fail = (note: string): { ppv: null; allIn: boolean; note: string } => ({ ppv: null, allIn, note: `${c.id}: ${note}` })
  const fx = realisedFx(c, asOf, b.fxAssumption)
  if (!fx) return fail(`no ${c.currency}/PHP rate stored for ${c.deliveryMonth} — ${FX_FIX}`)
  const unit = contractUnit(c, fixations, asOf, fx)
  if (!unit.unit) return fail(unit.note)
  const r = resolveLandedInput({ commodity: c.commodity, origin: c.origin, month: c.deliveryMonth, quotaBucket: c.quotaBucket, asOf, entityId: c.entityId })
  if (!r.input) return fail(legsNote(c, r))
  const res = realisedLanded(c, r.input, fx, unit.unit)
  if (!complete(res)) return fail(`realised landed cost incomplete (missing ${res.missing.join(', ')})`)
  return { ppv: ppvAttribution(budget, actualComponents(c, res, fx, unit.unit, budget, allIn)), allIn, note: null }
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

interface ViewContext {
  asOf: string
  asOfMonth: string
  fiscalYear: number
  spot: FxQuote | null
  policy: ProcPolicy
  entityId?: BusinessUnitId
  fixations: Fixation[]
  settles: Map<string, PricePoint | null>
  notes: string[]
  /** Latest observation date behind any figure (provenance.asOf). */
  latest: string | null
  modeled: boolean
}

/** Memoised settle of a root's contract month on or before the as-of. */
function settleOf(ctx: ViewContext, root: HedgeRoot, month: string): PricePoint | null {
  const key = `${root}:${month}`
  if (!ctx.settles.has(key)) ctx.settles.set(key, settleFor(root, month, ctx.asOf))
  return ctx.settles.get(key) ?? null
}

function touch(ctx: ViewContext, asOf: string | null): void {
  if (asOf && (ctx.latest == null || asOf > ctx.latest)) ctx.latest = asOf
}

/** Hedges of a line; under an entity scope only those booked to the unit. */
function scopedHedges(line: ProcCommodityId, ctx: ViewContext): Hedge[] {
  const hedges = listHedges({ commodity: line })
  return ctx.entityId ? hedges.filter((h) => h.entityId === ctx.entityId) : hedges
}

/** Σ MTM of the counted commodity legs; null (noted) when any has no settle or cannot be marked. */
function commodityMtmUsd(line: ProcCommodityId, legs: Hedge[], ctx: ViewContext): number | null {
  if (legs.length === 0) return null
  let total = 0
  let ok = true
  for (const h of legs) {
    const settle = settleOf(ctx, h.root, h.contractMonth)
    if (!settle) {
      ctx.notes.push(`${line}: ${h.id} ${contractSymbol(h.root, h.contractMonth)} has no settle on or before ${ctx.asOf} — ${SETTLE_FIX}`)
      ok = false
      continue
    }
    touch(ctx, settle.asOf)
    const m = commodityHedgeMtm(h, settle.price, ctx.policy, ctx.asOfMonth)
    if (m.method !== 'futures') ctx.modeled = true
    if (m.note) ctx.notes.push(`${line}: ${h.id} ${m.note}`)
    if (m.mtmUsd == null) ok = false
    else total += m.mtmUsd
  }
  return ok ? total : null
}

/** The peso MTM of the book: the commodity legs at the spot plus the FX legs (an FX option by its delta, noted and modeled); null (noted) without a spot or with an unmarked leg. */
function hedgeMtmPhpOf(line: ProcCommodityId, mtmUsd: number | null, legs: Hedge[], fxLegs: Hedge[], ctx: ViewContext): number | null {
  if (legs.length === 0 && fxLegs.length === 0) return null
  if (!ctx.spot) {
    ctx.notes.push(`${line}: no USD/PHP rate stored on or before ${ctx.asOf} — ${FX_FIX}`)
    return null
  }
  if (legs.length > 0 && mtmUsd == null) return null
  let php = (mtmUsd ?? 0) * ctx.spot.usdPhp
  for (const h of fxLegs) {
    const m = fxLegMtmPhp(h, ctx.spot.usdPhp)
    if (m == null) {
      ctx.notes.push(`${line}: FX leg ${h.id} carries no notionalUsd`)
      return null
    }
    if (h.instrument === 'fx_option') {
      ctx.notes.push(`${line}: ${h.id} ${LINEAR_DELTA_NOTE}`)
      ctx.modeled = true
    }
    php += m
  }
  return php
}

/** Σ MTM of the fixed-price contracts approved, open or shipped; null (noted) when any cannot be marked — a structural reason (no market leg) is noted once per line with the contracts it covers. */
function contractMtmUsdOf(line: ProcCommodityId, contracts: Contract[], ctx: ViewContext): number | null {
  const fixed = contracts.filter((c) => c.priceType === 'fixed' && MARKED_CONTRACT.has(c.status))
  if (fixed.length === 0) return null
  const structural = new Map<string, string[]>()
  let total = 0
  let ok = true
  for (const c of fixed) {
    const why = noMarketLeg(c)
    if (why) {
      structural.set(why, [...(structural.get(why) ?? []), c.id])
      ok = false
      continue
    }
    const m = contractMtm(c, ctx.asOf)
    if (m.mtmUsd == null) {
      ctx.notes.push(`${line}: ${m.note}`)
      ok = false
    } else total += m.mtmUsd
  }
  for (const [why, ids] of structural) ctx.notes.push(`${line}: ${ids.join(', ')}: ${why}`)
  if (ok) ctx.modeled = true
  return ok ? total : null
}

/**
 * Σ realised P&L of the hedges closed or expired in the fiscal year on or before the as-of; null
 * (noted) when none, or one cannot be valued, or one has no close date (its year is unknown). An
 * expired commodity option without a close price is valued at 0 (noted, modeled).
 */
function realisedYtdUsdOf(line: ProcCommodityId, hedges: Hedge[], ctx: ViewContext): number | null {
  const done = hedges.filter((h) => REALISED_HEDGE.has(h.status))
  const undated = done.filter((h) => h.closeDate == null)
  const inYear = done.filter((h) => h.closeDate != null && h.closeDate <= ctx.asOf && fiscalYearOf(h.closeDate) === ctx.fiscalYear)
  if (inYear.length === 0 && undated.length === 0) return null
  let total = 0
  let ok = undated.length === 0
  for (const h of undated) ctx.notes.push(`${line}: ${h.status} hedge ${h.id} has no close date (its fiscal year is unknown)`)
  for (const h of inYear) {
    const pnl = realisedPnlUsd(h)
    if (pnl == null) {
      ctx.notes.push(`${line}: ${h.status} hedge ${h.id} has no close price${isFxLeg(h) && h.notionalUsd == null ? ' or notional' : ''}`)
      ok = false
      continue
    }
    if (expiredWorthless(h)) {
      ctx.notes.push(`${line}: expired ${h.instrument} ${h.id} ${EXPIRED_WORTHLESS_NOTE}`)
      ctx.modeled = true
    }
    total += pnl
  }
  return ok ? total : null
}

/** PPV of the contracts delivered in the fiscal year up to the as-of month, summed with its split; nulls (noted) when none or one cannot be priced; an all-in budget month is noted. */
function ppvOf(line: ProcCommodityId, contracts: Contract[], ctx: ViewContext): Pick<LineExposure, 'ppvVsBudgetPhp' | 'ppvSplit'> {
  const delivered = contracts.filter((c) => c.status === 'delivered' && fiscalYearOf(c.deliveryMonth) === ctx.fiscalYear && c.deliveryMonth <= ctx.asOfMonth)
  if (delivered.length === 0) return { ppvVsBudgetPhp: null, ppvSplit: null }
  const split: PpvSplit = { price: 0, basis: 0, freight: 0, fx: 0, volume: 0 }
  const allInMonths = new Set<string>()
  let total = 0
  let ok = true
  for (const c of delivered) {
    const r = contractPpv(c, ctx.fixations, ctx.asOf, ctx.policy)
    if (!r.ppv) {
      ctx.notes.push(`${line}: ${r.note}`)
      ok = false
      continue
    }
    if (r.allIn) allInMonths.add(c.deliveryMonth)
    total += r.ppv.totalPhp
    for (const k of Object.keys(split) as (keyof PpvSplit)[]) split[k] += r.ppv.split[k]
  }
  if (!ok) return { ppvVsBudgetPhp: null, ppvSplit: null }
  ctx.modeled = true
  if (allInMonths.size) ctx.notes.push(`${line}: PPV split against the all-in budget of ${[...allInMonths].sort().join(', ')} (no components: the price effect carries the whole landed difference, basis and freight 0 — POST /api/procurement/budgets/from-strip builds component budgets)`)
  return { ppvVsBudgetPhp: total, ppvSplit: split }
}

/** Margin stress of the line's exchange-traded book (risk.ts) at the stored fronts — at the trade price, noted, for a root without one; null without such hedges or (noted) without a spot. */
function marginStressUsdOf(line: ProcCommodityId, counted: Hedge[], ctx: ViewContext): number | null {
  const exchange = counted.filter((h) => EXCHANGE_INSTRUMENTS.has(h.instrument) && !isFxLeg(h))
  if (exchange.length === 0) return null
  if (!ctx.spot) {
    ctx.notes.push(`${line}: margin stress needs a USD/PHP rate — ${FX_FIX}`)
    return null
  }
  const priceByRoot: Partial<Record<HedgeRoot, number>> = {}
  for (const root of new Set(exchange.map((h) => h.root))) {
    const front = frontPrice(root, ctx.asOf)
    if (front) priceByRoot[root] = front.price
    else ctx.notes.push(`${line}: margin stress at the trade price — no front for ${root} on or before ${ctx.asOf} (${SETTLE_FIX})`)
  }
  ctx.modeled = true
  return marginStress(counted, ctx.policy, { usdPhp: ctx.spot.usdPhp }, Object.keys(priceByRoot).length ? { priceByRoot } : {}).totalUsd
}

function lineExposure(ladder: CoverageLadder, ctx: ViewContext): LineExposure {
  const line = ladder.commodity
  const hedges = scopedHedges(line, ctx)
  const contracts = listContracts({ commodity: line, entityId: ctx.entityId })
  const counted = hedges.filter((h) => COUNTED_HEDGE.has(h.status))
  const legs = counted.filter((h) => !isFxLeg(h))
  const fxLegs = counted.filter(isFxLeg)
  const hedgeMtmUsd = commodityMtmUsd(line, legs, ctx)
  return {
    commodity: line,
    openTonnesByMonth: ladder.cells.map((c) => ({ month: c.month, openT: Math.max(0, c.r50 - c.priceProtectedT), r50: c.r50 })),
    hedgeMtmUsd,
    hedgeMtmPhp: hedgeMtmPhpOf(line, hedgeMtmUsd, legs, fxLegs, ctx),
    contractMtmUsd: contractMtmUsdOf(line, contracts, ctx),
    realisedYtdUsd: realisedYtdUsdOf(line, hedges, ctx),
    ...ppvOf(line, contracts, ctx),
    marginStressUsd: marginStressUsdOf(line, counted, ctx),
  }
}

/**
 * GET /exposure: per line in scope the open tonnes by month (P50 less price-protected, floored at
 * 0), the hedge MTM in USD (commodity legs) and pesos (plus the FX legs at the spot), the fixed-
 * contract MTM, the realised hedge P&L of the fiscal year, the PPV of the delivered contracts with
 * its split and the margin stress; one PriceSnapshot per line; a provenance whose note lists every
 * price the stores lack. The ladders come from `scope.coverage` when the caller has them (the mark
 * job), else from coverageFor. Throws on an as-of that is not a date, or a coverage of another one.
 */
export function exposureView(asOf: string, scope: ExposureScope = {}): ExposureView {
  ensureProcurement()
  const d = dateOf(asOf)
  const coverage = scope.coverage ?? coverageFor({ asOf: d, commodity: scope.commodity, entityId: scope.entityId })
  for (const l of coverage.ladders) if (l.asOf !== d) throw new Error(`exposureView: the given coverage is as of ${l.asOf}, not ${d}`)
  const spot = fxRate(d)
  const ctx: ViewContext = { asOf: d, asOfMonth: monthOf(d), fiscalYear: fiscalYearOf(d), spot, policy: currentPolicy().policy, entityId: scope.entityId, fixations: listFixations(), settles: new Map(), notes: [], latest: spot?.asOf ?? null, modeled: false }
  const byCommodity = coverage.ladders.map((ladder) => lineExposure(ladder, ctx))
  const prices: PriceSnapshot[] = coverage.ladders.map((l) => {
    const { note, ...snapshot } = priceSnapshot(l.commodity, d)
    if (note) ctx.notes.push(`${l.commodity}: ${note}`)
    touch(ctx, snapshot.front?.asOf ?? null)
    return snapshot
  })
  const provenance: Provenance = {
    source: `proc_hedges · proc_contracts · proc_fixations · proc_budgets · contract_bars · prices_daily · proc_price_snapshots · ${spot ? spot.source : 'no USD/PHP rate'}`,
    asOf: ctx.latest,
    modeled: ctx.modeled,
    ...(ctx.notes.length ? { note: ctx.notes.join(' · ') } : {}),
  }
  return { asOf: d, byCommodity, prices, provenance }
}
