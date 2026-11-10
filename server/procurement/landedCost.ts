// DB-resolving landed-cost service of the Commodity Procurement module: builds the pure module's
// LandedCostInput from the stored prices (prices.ts), the one FX resolver (fx.ts), the policy's
// default basis, the sourced reference rows (tariffs, freight routes, landed params), the series
// catalog's domestic prices and the book (supplier contracts), then calls
// shared/procurement/landedCost.ts — never re-implementing a formula. Every price- or FX-dependent
// figure carries its source; a missing one is a data state (null, named in `missing`, a note
// naming the fix), never 0. Decisions a reader must know:
// - The quota bucket of a quota line (corn, sugar) is 'in' unless the query says 'out': an 'na'
//   query (the contract schema's default) is coerced, never passed on, because an 'na' query
//   matches no quota row and would silently drop the duty. A futures line with no settle at all is
//   the empty state (input null, missing ['prices']); a malt line without an open or approved
//   contract is a legs-only figure (price null). A contract with a locked FX rate (PHP per unit
//   of its currency, as the book and governance read it) is priced at the lock, kind 'locked', so
//   every surface shows one peso cost for it; for a USD contract the lock then converts every USD
//   leg (the pure module has one rate), which is exact for the CFR/CIF contracts the lock is
//   written on. Origin PH is the domestic route: corn at the PSA farmgate (PHP/kg × 1000) less the
//   modeled drying / aflatoxin discount, sugar at the SRA millsite composite plus the modeled
//   refining premium; a stored point that is not positive is no quote (reported, never priced);
//   molasses has no price series in the catalog (missing 'millsite', never priced off the sugar
//   composite); ethanol has no reference price (input null).
// - Budgets "from the strip" are built at one named origin per line (BUDGET_ORIGINS: the room's
//   reference import routes, corn at US Gulf rather than the domestic leg) with the per-month
//   forward FX, never for a month before the as-of month (nothing backdated: those months are
//   reported, not written), and a line is skipped whenever any built month's price chain is
//   incomplete: a budget is never a legs-only figure. The audit row names what each month was
//   priced off. What-if overrides are shape- and sign-checked (a bad body is a ZodError, the
//   router's 400) and never persisted; an override that fills a resolution gap retires that gap's
//   note so the provenance agrees with the result. An alternative origin that cannot be priced
//   because a stored row is wrong degrades to missing ['error'] with the message in the note; the
//   quoted origin itself still throws. Nothing here persists except budgetsFromStrip (audited).
// - A query may carry its own `price` (a contract's, at its incoterm basis): the import route then
//   skips the strip and the supplier-contract read and prices that figure through the same legs
//   (an AUD price still crosses through the AUD leg). It is not an observation (priceAsOf null) and
//   belongs to the quoted origin alone: the alternatives are priced without it. The domestic route
//   has no contract price and ignores it, saying so.
import { z } from 'zod'
import {
  CURRENCIES,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  QUOTA_BUCKETS,
  QUOTA_LINES,
  TARIFF_REGIMES,
  WATERFALL_KEYS,
  commoditySchema,
  isPersona,
  isoDateSchema,
  monthOf,
  monthRange,
  monthsAhead,
  MONTH_RE,
  type Actor,
  type BudgetRow,
  type BusinessUnit,
  type BusinessUnitId,
  type Contract,
  type FreightRoute,
  type FxQuote,
  type Incoterm,
  type LandedCostInput,
  type LandedCostResponse,
  type LandedCostResult,
  type LandedParams,
  type ProcCommodityId,
  type QuotaBucket,
  type WaterfallKey,
  type landedCostQuoteSchema,
} from '../../shared/procurement.js'
import { fobFromFutures, freightUsdT, landedCost, tariffApplied, tariffFor } from '../../shared/procurement/landedCost.js'
import { procSeries } from '../../shared/procurement/series.js'
import { UNIVERSE } from '../../shared/universe.js'
import { FX_FIX, dateOf, fxQuoteFor, type FxKind } from './fx.js'
import { contractSymbol, coveringMonth, deliverySettle, freightProxy, macroLatest, rootOf, type Observation } from './prices.js'
import { auditProc, currentPolicy, ensureProcurement, landedParamsFor, latestBudgetVersion, listContracts, listEntities, listFreightRoutes, listTariffs, upsertBudgets, withTransaction } from './repo.js'

/** Origins each line is quoted from, the first one first on every surface ('PH' is the domestic route). */
export const DEFAULT_ORIGINS: Record<ProcCommodityId, readonly string[]> = {
  corn: ['PH', 'BR', 'AR', 'MM', 'VN', 'US'],
  milling_wheat: ['US', 'AU', 'CA'],
  feed_wheat: ['AU', 'US'],
  soymeal: ['US', 'AR'],
  malt: ['AU', 'EU'],
  sugar: ['PH', 'TH'],
  molasses: ['PH'],
  ethanol: [],
}

/**
 * The origin a line's budget is built at: the room's reference import route for the strip-priced
 * lines (corn at US Gulf, the research anchor of the basis and freight figures; HRW ex PNW;
 * Australian feed wheat and malt), the domestic SRA price for the regulated lines, none for ethanol.
 */
export const BUDGET_ORIGINS: Record<ProcCommodityId, string | null> = {
  corn: 'US',
  milling_wheat: 'US',
  feed_wheat: 'AU',
  soymeal: 'US',
  malt: 'AU',
  sugar: 'PH',
  molasses: 'PH',
  ethanol: null,
}

/** Drying / aflatoxin discount off the PSA farmgate price of domestic yellow corn, PHP/t (Modeled). */
export const DEFAULT_DOMESTIC_DISCOUNT_PHP_T = -800
export const DOMESTIC_DISCOUNT_NOTE = 'drying / aflatoxin discount'
/** Refining premium over the SRA millsite composite for refined sugar, PHP/t (Modeled). */
export const DEFAULT_REFINING_PREMIUM_PHP_T = 10_000

/** The freight route a line ships on when an origin has several (else the origin's only route). */
const DEFAULT_ROUTES: Partial<Record<ProcCommodityId, Record<string, string>>> = {
  corn: { US: 'us_gulf' },
  soymeal: { US: 'us_gulf' },
  feed_wheat: { US: 'us_gulf', AU: 'australia_kwinana' },
  milling_wheat: { US: 'us_pnw', AU: 'australia_kwinana' },
  malt: { AU: 'australia_east' },
}

const FARMGATE_SERIES = 'PH_CORN_FARMGATE_YELLOW'
const MILLSITE_SERIES = 'PH_SUGAR_MILLSITE_COMPOSITE'
const BUNKER_SERIES = 'BUNKER_VLSFO'
/** What refreshes the domestic price points and the freight proxies (named in the gaps' notes). */
export const DATA_FIX = 'run npm run proc:data'
/** What stores the settles a futures line prices off (named in the gaps' notes). */
export const SETTLES_FIX = 'run npm run data:yahoo or the CommodityFutures import first'

/** Waterfall keys fed by a landed-params row (all modeled when the row is). */
const PARAM_KEYS: readonly WaterfallKey[] = ['insurance', 'wharfage', 'handling', 'port_dues', 'brokerage', 'sra_fee', 'shrink', 'demurrage', 'inland', 'finance']
/** The price basis a contract's incoterm prices at: DAP is priced as CIF, EXW as FOB. */
export const PRICE_BASIS_OF_INCOTERM: Record<Incoterm, 'fob' | 'cfr' | 'cif'> = { FOB: 'fob', CFR: 'cfr', CIF: 'cif', DAP: 'cif', EXW: 'fob' }

/** A price a query supplies itself (a contract's), at its incoterm basis. */
export type GivenPrice = NonNullable<LandedCostInput['price']>

const positive = z.number().positive()
const nonNegative = z.number().nonnegative()

/**
 * What-if overrides a quote may carry: the resolved input's fields except the line and the route
 * (query parameters, never overridden). Unknown keys are dropped; a wrong shape or a wrong sign
 * (the pure module's own rules: a non-positive rate, a negative price, freight or millsite price)
 * is a ZodError.
 */
const overridesSchema = z
  .object({
    price: z.object({ basis: z.enum(['fob', 'cfr', 'cif']), value: nonNegative, currency: z.enum(['USD', 'AUD']) }).nullable(),
    freightUsdT: nonNegative.nullable(),
    insurancePct: z.number(),
    fx: z.object({ currency: z.enum(CURRENCIES), toPhp: positive, usdPhp: positive, kind: z.enum(['spot', 'forward', 'budget', 'locked']), asOf: z.string().nullable(), source: z.string() }),
    tariff: z.object({ ratePct: z.number(), regime: z.enum(TARIFF_REGIMES), quotaBucket: z.enum(QUOTA_BUCKETS), source: z.string(), validTo: z.string().nullable() }).nullable(),
    portDuesUsdT: z.number(),
    wharfagePhpT: z.number(),
    handlingPhpT: z.number().nullable(),
    brokeragePhpT: z.number(),
    sraFeePhpT: z.number(),
    shrinkPct: z.number(),
    inlandPhpT: z.number(),
    financeDays: z.number(),
    financeRate: z.number(),
    vat: z.object({ exempt: z.boolean(), creditable: z.boolean(), note: z.string().optional() }),
    demurrageExpPhpT: z.number(),
    domestic: z.object({ millsitePhpT: nonNegative, premiumPhpT: z.number(), inlandPhpT: z.number(), vatExempt: z.boolean() }).nullable(),
    modeledKeys: z.array(z.enum(WATERFALL_KEYS)),
  })
  .partial()
export type LandedOverrides = z.output<typeof overridesSchema>

const today = (): string => new Date().toISOString().slice(0, 10)
const fmt = (x: number, dp = 2): string => String(+x.toFixed(dp))
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label

export interface LandedQuery {
  commodity: ProcCommodityId
  /** ISO-3166 alpha-2 (case-insensitive); 'PH' is the domestic route. */
  origin: string
  /** Delivery month, YYYY-MM. */
  month: string
  /** 'in' or 'out' for the quota lines (corn, sugar; anything else is read as 'in'), ignored for the others. */
  quotaBucket?: QuotaBucket
  fxKind?: FxKind
  /** ISO date; today when omitted. */
  asOf?: string
  /** Business unit (VAT credit); the first unit that buys the line when omitted. */
  entityId?: BusinessUnitId
  /** The query's own price at its incoterm basis (a contract's): the import route skips the strip and the contract read (header). */
  price?: GivenPrice
  /** What-if overrides of the resolved input (see overridesSchema), never persisted. */
  overrides?: Record<string, unknown>
}

export interface ResolvedLanded {
  input: LandedCostInput | null
  /** Inputs the stores could not supply ('prices', 'fx', 'params', 'price', 'basis', 'freight', 'tariff', 'handling', 'farmgate', 'millsite', 'fx:AUD', 'reference_price', 'route'). */
  missing: string[]
  /** Each gap with the note that names its fix (`missing` is their keys). */
  gaps: { key: string; note: string }[]
  /** Where every price-dependent figure came from, in resolution order (the sources reached, even on an empty state). */
  sources: string[]
  /** The source line of the price itself (settle, contract, farmgate or millsite); null when none was found. */
  priceSource: string | null
  /** The date the price itself was observed (the settle or the domestic point); null for a contract or caller-supplied price, which is not an observation, or when none was found. */
  priceAsOf: string | null
  /** The oldest observation date among the inputs; null on an empty state (nothing is included) or when no dated input was used. */
  asOf: string | null
  /** Why something is missing or stood in, and what fixes it (the gaps' notes and the remarks, in resolution order). */
  notes: string[]
}

/** Collects what a resolution found and could not find. */
class Resolution {
  private readonly entries: { key: string | null; text: string }[] = []
  readonly sources: string[] = []
  readonly modeled = new Set<WaterfallKey>()
  private priceLine: string | null = null
  private priceDate: string | null = null
  private oldest: string | null = null

  /** A gap: an input the stores could not supply, with the note naming the fix. */
  miss(key: string, note: string): void {
    this.entries.push({ key, text: note })
  }
  /** A note that is not a gap (a stand-in, a coerced parameter, an alternative that failed). */
  remark(text: string): void {
    this.entries.push({ key: null, text })
  }
  source(s: string, asOf?: string | null): void {
    this.sources.push(s)
    if (asOf && (this.oldest == null || asOf < this.oldest)) this.oldest = asOf
  }
  /** The source line of the price itself (one per resolution) and, for an observed price, its date. */
  price(s: string, asOf?: string | null): void {
    this.priceLine = s
    this.priceDate = asOf ?? null
    this.source(s, asOf)
  }
  done(input: LandedCostInput | null): ResolvedLanded {
    const gaps = this.entries.flatMap((e) => (e.key == null ? [] : [{ key: e.key, note: e.text }]))
    return {
      input,
      missing: [...new Set(gaps.map((g) => g.key))],
      gaps,
      sources: this.sources,
      priceSource: this.priceLine,
      priceAsOf: this.priceDate,
      asOf: input ? this.oldest : null,
      notes: this.entries.map((e) => e.text),
    }
  }
}

function entityFor(commodity: ProcCommodityId, entityId?: BusinessUnitId): BusinessUnit {
  const entities = listEntities()
  const byId = entityId ? entities.find((e) => e.id === entityId) : undefined
  return byId ?? entities.find((e) => e.buys.includes(commodity)) ?? entities[0]
}

/** The latest open or approved fixed-price contract of a line from an origin (newest by creation, then id). */
function latestContract(commodity: ProcCommodityId, origin: string): Contract | null {
  const rows = listContracts({ commodity, status: ['open', 'approved'] }).filter((c) => c.origin.toUpperCase() === origin && c.priceType === 'fixed' && c.fixedPrice != null)
  rows.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
  return rows[0] ?? null
}

function routeFor(commodity: ProcCommodityId, origin: string): FreightRoute | null {
  const routes = listFreightRoutes().filter((r) => r.origin.toUpperCase() === origin)
  const preferred = DEFAULT_ROUTES[commodity]?.[origin]
  return routes.find((r) => r.id === preferred) ?? routes[0] ?? null
}

/** Bunker move since the freight proxy was observed (VLSFO on the as-of less VLSFO on the proxy date); null unless both are stored. */
function bunkerDelta(proxyAsOf: string, asOf: string): number | null {
  const now = macroLatest(BUNKER_SERIES, asOf)
  const then = macroLatest(BUNKER_SERIES, proxyAsOf)
  return now && then ? now.value - then.value : null
}

function seriesLabel(id: string): string {
  const s = procSeries(id)
  return s ? `${s.label} (${id}, ${s.unit})` : id
}

const fxLine = (fx: FxQuote): string => `FX ${fmt(fx.usdPhp, 4)} PHP/USD ${fx.kind} (${fx.source})`

/** The params-driven fields of the input (identical on both routes). */
function baseInput(commodity: ProcCommodityId, params: LandedParams, entity: BusinessUnit, fx: FxQuote, modeled: Set<WaterfallKey>): Omit<LandedCostInput, 'route' | 'price' | 'freightUsdT' | 'tariff' | 'domestic'> {
  return {
    commodity,
    insurancePct: params.insurancePct,
    fx,
    portDuesUsdT: params.portDuesUsdT,
    wharfagePhpT: params.wharfagePhpT,
    handlingPhpT: params.handlingPhpT,
    brokeragePhpT: params.brokeragePhpT,
    sraFeePhpT: params.sraFeePhpT,
    shrinkPct: params.shrinkPct,
    inlandPhpT: params.inlandPhpT,
    financeDays: params.financeDays,
    financeRate: params.financeRate,
    vat: { exempt: params.vatExempt, creditable: entity.vatCreditable, ...(params.vatNote ? { note: params.vatNote } : {}) },
    demurrageExpPhpT: params.demurrageExpPhpT,
    modeledKeys: [...modeled],
  }
}

/** The latest point of a domestic price series as a price: null (reported under `key`) when none is stored or the stored point is not positive. */
function domesticPoint(seriesId: string, key: string, what: string, asOf: string, r: Resolution): Observation | null {
  const p = macroLatest(seriesId, asOf)
  if (!p) {
    r.miss(key, `no ${what} point (${seriesId}) on or before ${asOf} — ${DATA_FIX}`)
    return null
  }
  if (!(p.value > 0)) {
    r.miss(key, `${what} point ${p.value} on ${p.date} (${seriesId}) is not a price: a non-positive point is no quote — ${DATA_FIX}`)
    return null
  }
  return p
}

/** The domestic price build-up of a PH-origin line; null (reported) when its series has no usable point. */
function domesticLeg(commodity: ProcCommodityId, asOf: string, params: LandedParams, r: Resolution): LandedCostInput['domestic'] {
  const leg = (millsitePhpT: number, premiumPhpT: number): LandedCostInput['domestic'] => ({ millsitePhpT, premiumPhpT, inlandPhpT: params.inlandPhpT, vatExempt: params.vatExempt })
  if (commodity === 'corn') {
    const p = domesticPoint(FARMGATE_SERIES, 'farmgate', 'PSA farmgate', asOf, r)
    if (!p) return null
    r.price(`farmgate ${p.value} PHP/kg × 1000 (${seriesLabel(FARMGATE_SERIES)}, ${p.date})`, p.date)
    r.source(`premium ${DEFAULT_DOMESTIC_DISCOUNT_PHP_T} PHP/t (modeled: ${DOMESTIC_DISCOUNT_NOTE})`)
    r.modeled.add('premium')
    return leg(p.value * 1000, DEFAULT_DOMESTIC_DISCOUNT_PHP_T)
  }
  if (commodity === 'sugar') {
    const p = domesticPoint(MILLSITE_SERIES, 'millsite', 'SRA millsite', asOf, r)
    if (!p) return null
    r.price(`millsite ${p.value} PHP/t (${seriesLabel(MILLSITE_SERIES)}, ${p.date})`, p.date)
    r.source(`premium ${DEFAULT_REFINING_PREMIUM_PHP_T} PHP/t (modeled: refining premium over the millsite composite)`)
    r.modeled.add('premium')
    return leg(p.value, DEFAULT_REFINING_PREMIUM_PHP_T)
  }
  r.miss('millsite', `${label(commodity)}: no domestic price series in the catalog (SRA Molasses Order 2 sets a 3:1 local-to-import ratio, not a price)`)
  return null
}

/** The bucket a tariff is looked up with: 'in' unless a quota line's query says 'out'; 'na' for every other line. */
function quotaBucketFor(commodity: ProcCommodityId, given: QuotaBucket | undefined): QuotaBucket {
  if (!QUOTA_LINES.includes(commodity)) return 'na'
  return given === 'out' ? 'out' : 'in'
}

/**
 * Build the pure module's input for a line, origin and delivery month from the stores. Null
 * input: the line has no reference price (ethanol), no landed params, no USD/PHP rate, no settle
 * at all (a futures line), or no domestic route (a non-domestic line from PH); `missing` names
 * the gap. A null field on a non-null input (price, freight, tariff, handling, domestic) is a
 * data state the pure module reports and prices around.
 */
export function resolveLandedInput(q: LandedQuery): ResolvedLanded {
  const commodity = q.commodity
  const spec = PROC_COMMODITIES[commodity]
  if (!MONTH_RE.test(q.month)) throw new Error(`month must be YYYY-MM (got ${q.month})`)
  const origin = q.origin.toUpperCase()
  const asOf = dateOf(q.asOf ?? today())
  const r = new Resolution()
  if (spec.priceBasis === 'none') {
    r.miss('reference_price', `${spec.label}: bought-in ethanol has no free reference price`)
    return r.done(null)
  }
  const params = landedParamsFor(commodity, origin)
  if (!params) {
    r.miss('params', `no landed-cost parameters for ${commodity}:${origin} or ${commodity}:* — PUT /api/procurement/landed-params`)
    return r.done(null)
  }
  r.source(`params ${params.id} (${params.source}${params.modeled ? ', modeled' : ''})`)
  if (params.modeled) for (const k of PARAM_KEYS) r.modeled.add(k)
  const entity = entityFor(commodity, q.entityId)
  const fxKind = q.fxKind ?? 'spot'
  const tenor = monthsAhead(monthOf(asOf), q.month)
  const fx = fxQuoteFor(fxKind, asOf, tenor, 'USD')
  if (!fx) {
    r.miss('fx', `no USD/PHP rate stored on or before ${asOf} — ${FX_FIX}`)
    return r.done(null)
  }
  if (fxKind !== 'spot' && fx.kind === 'spot' && (fxKind === 'budget' || tenor >= 1)) r.remark(`USD/PHP ${fxKind} rate not stored on or before ${asOf}: the spot rate stands in (${fx.source})`)

  if (origin === 'PH') {
    if (spec.priceBasis !== 'regulated' && commodity !== 'corn') {
      r.miss('route', `${spec.label} has no domestic route`)
      return r.done(null)
    }
    if (q.price) r.remark(`the given price (${q.price.value} ${q.price.currency}/t ${q.price.basis.toUpperCase()}) is ignored on the domestic route: it prices its own leg`)
    const domestic = domesticLeg(commodity, asOf, params, r)
    recordFx(fx, r)
    return r.done({ ...baseInput(commodity, params, entity, fx, r.modeled), route: 'domestic', price: null, freightUsdT: null, tariff: null, domestic })
  }

  const priced = importPrice(q, spec.priceBasis, origin, asOf, fx, fxKind, tenor, r)
  recordFx(priced.empty ? fx : priced.fx, r)
  if (priced.empty) return r.done(null)
  if (params.handlingPhpT == null) r.miss('handling', `handling (arrastre / stevedoring) is a required input of ${params.id}: set handlingPhpT on the landed params row`)
  const price = priced.price
  const needsFreight = price == null || price.basis === 'fob'
  const freight = needsFreight ? importFreight(commodity, origin, asOf, r) : null
  const quotaBucket = quotaBucketFor(commodity, q.quotaBucket)
  const coerced = q.quotaBucket != null && q.quotaBucket !== quotaBucket && quotaBucket !== 'na'
  if (coerced) r.remark(`quota bucket '${q.quotaBucket}' is not a bucket of imported ${label(commodity).toLowerCase()}: priced in-quota (pass quotaBucket 'out' for the out-quota rate)`)
  const row = tariffFor(listTariffs(commodity), { commodity, origin, quotaBucket, date: q.month })
  if (row) {
    const bucketNote = q.quotaBucket == null ? ' (default bucket)' : coerced ? ` (${q.quotaBucket} read as in)` : ''
    r.source(`tariff ${row.id} ${row.ratePct}% ${row.regime}${row.quotaBucket === 'na' ? '' : ` ${row.quotaBucket}-quota${bucketNote}`} (${row.source}${row.confidence === 'high' ? '' : `, ${row.confidence} confidence`})`)
  } else r.miss('tariff', `no tariff row for ${commodity} from ${origin} (${quotaBucket}) valid in ${q.month} — PUT /api/procurement/tariffs`)
  return r.done({ ...baseInput(commodity, params, entity, priced.fx, r.modeled), route: 'import', price, freightUsdT: freight, tariff: row ? tariffApplied(row) : null, domestic: null })
}

/** Record the FX quote the input is priced with (the lock, the AUD cross or the USD rate) and flag a budget rate as modeled. */
function recordFx(fx: FxQuote, r: Resolution): void {
  r.source(fxLine(fx), fx.asOf)
  if (fx.kind === 'budget') r.modeled.add('fx')
}

type ImportPrice = { empty: true } | { empty: false; price: LandedCostInput['price']; fx: FxQuote }

/** The contract price of an import: the query's own price, else the supplier contract, else the delivery month's settle plus the policy basis; `empty` is the no-settle empty state. */
function importPrice(q: LandedQuery, basis: 'futures' | 'contract' | 'regulated', origin: string, asOf: string, fx: FxQuote, fxKind: FxKind, tenor: number, r: Resolution): ImportPrice {
  if (q.price) {
    r.price(`given price ${q.price.value} ${q.price.currency}/t ${q.price.basis.toUpperCase()} (the query's own, not an observation)`)
    return { empty: false, price: q.price, fx: q.price.currency === 'AUD' ? audQuote(asOf, fx, fxKind, tenor, r) : fx }
  }
  if (basis === 'contract') return contractPrice(q.commodity, origin, asOf, fx, fxKind, tenor, r)
  const commodity = q.commodity
  const root = rootOf(commodity)
  if (root == null) {
    r.miss('prices', `${label(commodity)} has no listed future`)
    return { empty: true }
  }
  const s = deliverySettle(root, q.month, asOf)
  if (!s) {
    r.miss('prices', `No stored settlements for ${root} — ${SETTLES_FIX}`)
    return { empty: true }
  }
  const asset = PROC_COMMODITIES[commodity].asset
  const covering = contractSymbol(root, coveringMonth(root, q.month))
  r.price(`${root} ${s.symbol} settle ${s.price} ${UNIVERSE[asset].unitLabel} (${s.source}${s.covering ? '' : `, nearest later listed month after ${covering}`}, ${s.asOf})`, s.asOf)
  if (!s.covering) r.remark(`${covering} has no stored settle on or before ${asOf}; ${q.month} is priced off ${s.symbol}, the nearest later listed month`)
  const def = currentPolicy().policy.defaultBasis[commodity]?.[origin]
  if (!def) {
    r.miss('basis', `no default FOB basis for ${commodity} from ${origin} in the policy (defaultBasis) — the strip alone is not a price`)
    return { empty: false, price: null, fx }
  }
  r.source(`basis ${origin} ${def.usdT >= 0 ? '+' : ''}${def.usdT} USD/t (modeled: ${def.note})`)
  r.modeled.add('contract_price')
  return { empty: false, price: { basis: 'fob', value: fobFromFutures(asset, s.price, def.usdT), currency: 'USD' }, fx }
}

/** The contract's locked FX rate as the quote (PHP per unit of its currency, as the book and governance read it); null when the FX is open or the contract is peso-priced. */
function lockedQuote(c: Contract, usd: FxQuote): FxQuote | null {
  const lock = c.fxRateLocked
  if (c.currency === 'PHP' || lock == null || !(lock > 0)) return null
  const own = c.currency === 'USD'
  return { currency: c.currency, toPhp: lock, usdPhp: own ? lock : usd.usdPhp, kind: 'locked', asOf: own ? null : usd.asOf, source: `${c.currency}/PHP ${fmt(lock, 4)} locked on contract ${c.id}${own ? '' : ` · USD leg ${usd.source}`}` }
}

/** A contract-priced line (malt): the latest open or approved supplier contract, at its locked FX rate when it has one, else crossed through the AUD leg when it is AUD-denominated. */
function contractPrice(commodity: ProcCommodityId, origin: string, asOf: string, fx: FxQuote, fxKind: FxKind, tenor: number, r: Resolution): ImportPrice {
  const c = latestContract(commodity, origin)
  if (!c) {
    r.miss('price', `no open or approved ${label(commodity)} contract from ${origin} — enter the supplier contract`)
    return { empty: false, price: null, fx }
  }
  const currency = c.currency === 'AUD' ? 'AUD' : 'USD'
  const value = c.currency === 'PHP' ? c.fixedPrice! / fx.usdPhp : c.fixedPrice!
  const incotermNote = c.incoterm === 'DAP' ? ', DAP priced as CIF' : c.incoterm === 'EXW' ? ', EXW priced as FOB' : ''
  r.price(`contract ${c.id} ${c.fixedPrice} ${c.currency}/t ${c.incoterm} (${c.status}${c.currency === 'PHP' ? `, converted at ${fmt(fx.usdPhp, 4)}` : ''}${incotermNote})`)
  const price: LandedCostInput['price'] = { basis: PRICE_BASIS_OF_INCOTERM[c.incoterm], value, currency }
  const locked = lockedQuote(c, fx)
  if (locked) return { empty: false, price, fx: locked }
  return { empty: false, price, fx: currency === 'AUD' ? audQuote(asOf, fx, fxKind, tenor, r) : fx }
}

/** The AUD/PHP cross an AUD price is converted at; the USD quote (reported under 'fx:AUD') when no cross is stored. */
function audQuote(asOf: string, usd: FxQuote, fxKind: FxKind, tenor: number, r: Resolution): FxQuote {
  const aud = fxQuoteFor(fxKind, asOf, tenor, 'AUD')
  if (!aud) {
    r.miss('fx:AUD', `no AUD/PHP cross stored on or before ${asOf} (Yahoo AUDPHP=X or AUDUSD=X) — run npm run data:yahoo, or lock the FX rate on the contract`)
    return usd
  }
  r.source(`AUD ${fmt(aud.toPhp, 4)} PHP/AUD (${aud.source})`, aud.asOf)
  return aud
}

/** Ocean freight to the discharge port via the pure estimate; null (reported) without a route or a quote. */
function importFreight(commodity: ProcCommodityId, origin: string, asOf: string, r: Resolution): number | null {
  const route = routeFor(commodity, origin)
  if (!route) {
    r.miss('freight', `no freight route from ${origin} — PUT /api/procurement/freight-routes`)
    return null
  }
  const proxy = route.proxySeries ? freightProxy(route.proxySeries, asOf) : null
  if (route.proxySeries && !proxy) r.remark(`freight proxy ${route.proxySeries} has no point on or before ${asOf} — ${DATA_FIX} (AgTransport)`)
  const delta = route.bunkerBeta != null && proxy ? bunkerDelta(proxy.asOf, asOf) : null
  const est = freightUsdT(route, proxy?.value ?? null, delta)
  if (est.value == null) {
    r.miss('freight', `route ${route.id}: ${est.note}`)
    return null
  }
  if (est.modeled) r.modeled.add('freight')
  r.source(`freight ${route.id} ${est.note} = ${fmt(est.value)} USD/t${est.modeled ? ' (modeled)' : ''}`, proxy?.asOf ?? null)
  return est.value
}

/** Shape-check a what-if body (ZodError on a bad value; unknown keys dropped); the keys it carries. */
function parseOverrides(raw: Record<string, unknown> | undefined): { overrides: LandedOverrides; keys: string[] } {
  const parsed = overridesSchema.parse(raw ?? {})
  const overrides: LandedOverrides = { ...parsed }
  for (const k of Object.keys(overrides) as (keyof LandedOverrides)[]) if (overrides[k] === undefined) delete overrides[k]
  return { overrides, keys: Object.keys(overrides) }
}

/** Shallow what-if merge over the resolved input (the overrides carry no undefined values). */
function applyOverrides(input: LandedCostInput, overrides: LandedOverrides): LandedCostInput {
  return { ...input, ...overrides }
}

/** The resolution gaps a what-if body fills when it carries a value (an fx override fills the AUD cross only when it is an AUD quote). */
function filledGaps(o: LandedOverrides): string[] {
  const filled: string[] = []
  if (o.handlingPhpT != null) filled.push('handling')
  if (o.freightUsdT != null) filled.push('freight')
  if (o.price != null) filled.push('price', 'basis')
  if (o.tariff != null) filled.push('tariff')
  if (o.domestic != null) filled.push('farmgate', 'millsite')
  if (o.fx?.currency === 'AUD') filled.push('fx:AUD')
  return filled
}

/** The price chain is complete: the result is a landed cost, not a legs-only figure (the rule every reference, benchmark and budget applies). */
export function complete(res: LandedCostResult): boolean {
  return res.route === 'domestic' ? !res.missing.includes('domestic') : res.cifUsdT != null
}

type Alternative = LandedCostResponse['alternatives'][number]

/** Another default origin's totals (null while its price chain is incomplete), without the query's own price or overrides; a stored row that makes it throw degrades to missing ['error'] with the message. */
function alternative(q: LandedQuery, origin: string): { alt: Alternative; error: string | null } {
  try {
    const r = resolveLandedInput({ ...q, origin, price: undefined, overrides: undefined })
    if (!r.input) return { alt: { origin, ddpMillPhpT: null, effectiveCostPhpT: null, missing: r.missing }, error: null }
    const res = landedCost(r.input)
    const ok = complete(res)
    return { alt: { origin, ddpMillPhpT: ok ? res.ddpMillPhpT : null, effectiveCostPhpT: ok ? res.effectiveCostPhpT : null, missing: [...new Set([...r.missing, ...res.missing])] }, error: null }
  } catch (err) {
    return { alt: { origin, ddpMillPhpT: null, effectiveCostPhpT: null, missing: ['error'] }, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * The landed-cost waterfall of a line from an origin for a delivery month, the resolved inputs
 * (with any what-if overrides applied, never persisted), the other default origins' totals (null
 * while their price chain is incomplete) and a provenance joining every source; `modeled` when
 * any step is. An empty state (input null) carries the reason in the note. A malformed override
 * body throws a ZodError before anything is resolved; an override that fills a gap retires that
 * gap's note.
 */
export function landedCostResponse(q: LandedQuery): LandedCostResponse {
  const { overrides, keys } = parseOverrides(q.overrides)
  const r = resolveLandedInput(q)
  const origin = q.origin.toUpperCase()
  const input = r.input ? applyOverrides(r.input, overrides) : null
  const result = input ? landedCost(input) : null
  const filled = input ? filledGaps(overrides).filter((k) => r.missing.includes(k)) : []
  const retired = new Set(r.gaps.filter((g) => filled.includes(g.key)).map((g) => g.note))
  const notes = r.notes.filter((n) => !retired.has(n))
  if (keys.length) notes.push(input ? `what-if: ${keys.join(', ')} overridden (not persisted)${filled.length ? `; fills ${filled.join(', ')}` : ''}` : 'what-if overrides ignored: nothing to override on an empty state')
  const alternatives = DEFAULT_ORIGINS[q.commodity].filter((o) => o !== origin).map((o) => alternative(q, o))
  for (const a of alternatives) if (a.error) notes.push(`alternative ${a.alt.origin} not priced: ${a.error}`)
  return {
    result,
    inputs: input,
    alternatives: alternatives.map((a) => a.alt),
    provenance: {
      source: ['landedCost@v1', ...r.sources].join(' · '),
      asOf: r.asOf,
      modeled: result?.modeled ?? false,
      ...(notes.length ? { note: notes.join(' · ') } : {}),
    },
  }
}

/** POST /landed-cost/quote: the response for a validated body (what-if overrides applied, never persisted). */
export function quoteLandedCost(body: z.output<typeof landedCostQuoteSchema>): LandedCostResponse {
  return landedCostResponse(body)
}

/** Options of budgetsFromStrip (a bad value is a ZodError, the router's 400). */
export const budgetsFromStripOptionsSchema = z.object({
  /** A fixed USD/PHP for every month instead of the per-month forward. */
  fxAssumption: positive.optional(),
  commodities: z.array(commoditySchema).optional(),
  setBy: z.string().min(1).max(120),
  asOf: isoDateSchema.optional(),
  tag: z.enum(['live', 'DEMO']).optional(),
})
export type BudgetsFromStripOptions = z.input<typeof budgetsFromStripOptionsSchema>
const fiscalYearSchema = z.number().int().min(2000).max(2100)

export interface BudgetsFromStrip {
  rows: BudgetRow[]
  /**
   * Months not written, per line, with the reason: a whole line (no reference price, a month's
   * price chain incomplete) or only its months before the as-of month, in which case the line's
   * later months are in `rows` as well.
   */
  skipped: { commodity: ProcCommodityId; months: string[]; reason: string }[]
}

const actorOf = (setBy: string): { actorPersona: Actor; actorNote: string | null } => (setBy === 'admin' || setBy === 'system' || isPersona(setBy) ? { actorPersona: setBy, actorNote: null } : { actorPersona: 'admin', actorNote: setBy })

const assumptionQuote = (usdPhp: number): FxQuote => ({ currency: 'USD', toPhp: usdPhp, usdPhp, kind: 'budget', asOf: null, source: `budget FX assumption ${fmt(usdPhp, 4)} PHP/USD (given)` })

/**
 * Build the fiscal year's budget per line and month at the line's BUDGET_ORIGINS route: budget
 * USD/t = DDP mill, budget PHP/t = the effective (COGS) cost, the FX assumption = the month's
 * forward (or the given fixed rate), the components = the waterfall. Months before the as-of
 * month are never built (reported in `skipped`, nothing backdated); a line is skipped, with the
 * reason, when any built month's price chain is incomplete. The rows go in as the next version
 * of the fiscal year (nothing is written, and no version is used up, when nothing is built) and
 * are audited as entity 'budget' with what every month was priced off.
 */
export function budgetsFromStrip(fiscalYear: number, opts: BudgetsFromStripOptions): BudgetsFromStrip {
  const fy = fiscalYearSchema.parse(fiscalYear)
  const o = budgetsFromStripOptionsSchema.parse(opts)
  ensureProcurement()
  const asOf = dateOf(o.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const version = latestBudgetVersion(fy) + 1
  const setAt = new Date().toISOString()
  const tag = o.tag ?? 'live'
  const fxPatch: LandedOverrides = o.fxAssumption != null ? { fx: assumptionQuote(o.fxAssumption) } : {}
  const rows: BudgetRow[] = []
  const skipped: BudgetsFromStrip['skipped'] = []
  const priced: Partial<Record<ProcCommodityId, Record<string, string | null>>> = {}
  for (const commodity of o.commodities ?? PROC_COMMODITY_IDS) {
    const origin = BUDGET_ORIGINS[commodity]
    const months = monthRange(`${fy}-01`, 12)
    if (origin == null) {
      skipped.push({ commodity, months, reason: `${label(commodity)}: no reference price (bought-in)` })
      continue
    }
    const past = months.filter((m) => m < asOfMonth)
    if (past.length) skipped.push({ commodity, months: past, reason: `before the as-of month ${asOfMonth}: a budget is never backdated` })
    const open = months.filter((m) => m >= asOfMonth)
    if (!open.length) continue
    const lineRows: BudgetRow[] = []
    const linePriced: Record<string, string | null> = {}
    let reason: string | null = null
    for (const month of open) {
      const r = resolveLandedInput({ commodity, origin, month, fxKind: 'forward', asOf })
      const res = r.input ? landedCost(applyOverrides(r.input, fxPatch)) : null
      if (!res || !complete(res)) {
        const gaps = [...new Set([...r.missing, ...(res?.missing ?? [])])]
        const notes = r.gaps.map((g) => g.note)
        reason = `${origin} ${month}: missing ${gaps.join(', ')}${notes.length ? ` — ${notes.join(' · ')}` : ''}`
        break
      }
      linePriced[month] = r.priceSource
      lineRows.push({ id: `B-${fy}-v${version}-${commodity}-${month}`, fiscalYear: fy, version, commodity, month, budgetUsdT: res.ddpMillUsdT, budgetPhpT: res.effectiveCostPhpT, fxAssumption: res.fx.usdPhp, components: res, setAt, setBy: o.setBy, tag })
    }
    if (reason) skipped.push({ commodity, months: open, reason })
    else {
      rows.push(...lineRows)
      priced[commodity] = linePriced
    }
  }
  if (rows.length) {
    withTransaction(() => {
      upsertBudgets(rows)
      auditProc({
        entity: 'budget',
        entityId: `${fy}:v${version}`,
        action: 'create',
        ...actorOf(o.setBy),
        after: { version, rows: rows.length, commodities: [...new Set(rows.map((x) => x.commodity))], skipped, priced },
        context: { asOf, fxAssumption: o.fxAssumption ?? null, origins: BUDGET_ORIGINS },
        tag,
      })
    })
  }
  return { rows, skipped }
}
