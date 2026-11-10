// Decision log of the Commodity Procurement module: records a recommendation, override or
// committee view with its benchmarks PRE-REGISTERED at record time (the only honest way to score
// a recommendation later), scores every decision once its target month has ended and reads the
// track record back as a backtest. Every figure is the landed cost of the line's reference route
// (landedCost.ts BUDGET_ORIGINS, the route the budgets are built at) at the decision's business
// unit, resolved through resolveLandedInput and the pure formula — never re-implemented here.
// Decisions a reader must know:
// - Views. Every PHP/t figure (the benchmarks, referencePhpT, realisedPhpT) is the COGS view
//   (effectiveCostPhpT: VAT removed when the unit can credit it), the figure budgetPhpT carries;
//   every USD/t figure (referenceUsdT, realisedUsdT) is the DDP-mill cash view (ddpMillUsdT, VAT
//   included), the figure budgetUsdT carries. On a VAT-able line at a VAT-creditable unit the pair
//   does not tie through the FX (usdT × usdPhp is the cash view, not phpT); VIEWS_NOTE travels
//   with the sources and the outcome note says so where it happens.
// - Benchmarks. ratablePhpT is the mean landed cost over every month from the as-of month to the
//   target month inclusive, each at its forward USD/PHP (a 1/n-per-month programme priced off the
//   curve); it is set only when EVERY month prices, because a mean over the months that happened to
//   price is a different benchmark from the one registered. futuresCurvePhpT is the target month's
//   landed cost at the as-of (the same resolution supplies referencePhpT / referenceUsdT);
//   budgetLockPhpT is the newest budget row of the month, built at the line's default buyer, so a
//   decision at a unit whose VAT credit differs is told the lock is on another VAT basis. A
//   benchmark whose price chain is incomplete, or whose stored inputs make the formula throw, is
//   null — never 0, never a legs-only figure — with the fix named in signals.benchmarkSources.notes;
//   that reserved key carries every price and FX source.
// - Refusals, all before any write: a target month before the as-of month, an as-of that is not a
//   calendar date (the hub's isoDateSchema is a bare regex and the as-of becomes part of the id),
//   a business unit that does not buy the line, and an override whose parent carries the other
//   tag (an override and its parent are one record set; the repo refuses to clear a demo set a
//   live row points into).
// - Scoring. The realised cost is the reference route's landed cost at the LAST day of the target
//   month with the spot USD/PHP of that day, written only when the price observation (the settle a
//   futures line prices off, the domestic point of a PH line) and the spot FX were BOTH observed
//   inside the target month: a store that stopped at the record date would otherwise realise the
//   recommendation off the quote it was recorded on and score a beat on a self-quote. A
//   contract-priced line (malt) has no price observation (the contract is the price) and a
//   contract's locked FX rate is not a quote, so only a spot leg is gated. vs* = realised −
//   benchmark, adverse-positive, null when the benchmark was null. A month that cannot be priced,
//   or whose observations are not yet inside it, is skipped with the reason and retried on the
//   next run; an outcome is written once (the repo's `scored` filter) and is not audited: it is
//   derived, reproducible from the stored prices by its method id, and the recommendation it
//   scores is already on the chain.
// - Backtest. pBeatRatable is the share of scored decisions with vsRatable < 0; the 95 % interval
//   is the shared moving-block bootstrap of the mean vsRatable (blockLen 3, 1,000 draws, seed 7),
//   null below three values and collapsed to the estimate at exactly three (one block); worstYear
//   is the target-month year with the highest mean vsRatable. Below 24 scored decisions the note
//   reads "track record building" and splits the unscored decisions into those still awaiting
//   their month, those past but not yet priced and those that never score; nothing is backdated.
import type { z } from 'zod'
import type { Provenance } from '../../shared/api.js'
import {
  PROC_COMMODITIES,
  commoditySchema,
  isoDateSchema,
  monthOf,
  monthRange,
  monthsAhead,
  type Actor,
  type BusinessUnit,
  type BusinessUnitId,
  type Decision,
  type DecisionBacktest,
  type FxQuote,
  type LandedCostResult,
  type ProcCommodityId,
  type decisionInputSchema,
} from '../../shared/procurement.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import { blockBootstrapCi } from '../../shared/procurement/metrics.js'
import { FX_FIX, type FxKind } from './fx.js'
import { BUDGET_ORIGINS, resolveLandedInput } from './landedCost.js'
import { deliverySettle, macroLatest, rootOf } from './prices.js'
import { ProcNotFoundError, auditProc, budgetFor, currentPolicy, ensureProcurement, getDecision, insertDecision, listDecisions, listEntities, upsertDecisionOutcome, withTransaction, type ProcTag } from './repo.js'

export { getDecision, listDecisions } from './repo.js'

/** Method id on every outcome and benchmark source: the landed-cost formula version the figures come from. */
export const OUTCOME_METHOD = 'landedCost@v1'
/** The moving-block bootstrap of the backtest interval (shared/procurement/metrics.ts blockBootstrapCi). */
export const BOOTSTRAP = { blockLen: 3, draws: 1000, seed: 7 } as const
/** Scored decisions below which the backtest reads as a track record still building (the scorecard's threshold). */
export const MIN_SCORED_DECISIONS = 24
export const EMPTY_TRACK_RECORD_NOTE = 'The decision track record starts on the first recorded recommendation — nothing is backdated'
/** The convention every PHP/t and USD/t figure of a decision follows, stored beside the sources so a reader of the row sees it. */
export const VIEWS_NOTE = 'phpT figures are the COGS view (effectiveCostPhpT: VAT removed when the unit can credit it, as budgetPhpT); usdT figures are the DDP-mill cash view (ddpMillUsdT: VAT included, as budgetUsdT) — on a VAT-able line at a VAT-creditable unit usdT × usdPhp is the cash view, not phpT'

/** A decision refused before any write (routers: 400): see the header's refusals. */
export class DecisionInputError extends Error {}

export type DecisionBody = z.output<typeof decisionInputSchema>

export interface RecordDecisionOptions {
  /** ISO calendar date the decision is taken on (today when omitted); the benchmarks are priced at it. A datetime or an impossible date is a ZodError. */
  asOf?: string
  forecastRunId?: number | null
  approvalId?: number | null
  /** The row's and its audit row's tag ('live' when omitted; the demo seed passes 'DEMO'). An override must carry its parent's tag. */
  tag?: ProcTag
  /** created_at and the audit instant (now when omitted; the demo seed passes a fixed one so its chain is reproducible). */
  at?: string
}

/** One month's landed cost as the benchmarks record it, with where and when its price and FX were observed (VIEWS_NOTE for phpT vs usdT). */
export interface PricedMonthSource {
  month: string
  /** COGS view (effectiveCostPhpT). */
  phpT: number
  /** DDP-mill cash view in USD (ddpMillUsdT), the pair budgets carry. */
  usdT: number
  usdPhp: number
  priceSource: string | null
  /** Date the price itself was observed (the settle or the domestic point); null for a contract price, which is not an observation. */
  priceAsOf: string | null
  fxSource: string
  fxKind: FxQuote['kind']
  /** Date of the FX observation; null for a contract's locked rate. */
  fxAsOf: string | null
  /** Oldest observation among the inputs. */
  asOf: string | null
  /** Legs the stores could not supply (the figure is still a landed cost; a legs-only figure is never recorded). */
  missing: string[]
}

/** Where the pre-registered benchmarks came from, stored under signals.benchmarkSources (a reserved key). */
export interface BenchmarkSources {
  method: typeof OUTCOME_METHOD
  views: typeof VIEWS_NOTE
  /** The reference route (BUDGET_ORIGINS); null for a line without a reference price. */
  origin: string | null
  /** The target month at the as-of: referencePhpT/UsdT and futuresCurvePhpT. */
  reference: PricedMonthSource | null
  /** The ratable window (as-of month to target month) and the months that priced. */
  ratable: { months: string[]; priced: PricedMonthSource[] }
  budget: { id: string; fiscalYear: number; version: number; setBy: string; tag: ProcTag } | null
  /** Why a benchmark is null, naming the fix, the gaps of the priced legs and a budget lock on another VAT basis. */
  notes: string[]
}

export interface ScoreResult {
  scored: number
  skipped: { id: string; reason: string }[]
}

/** Scope of a backtest; an unknown commodity, a datetime, a month or an impossible date as a bound is a ZodError. */
export interface BacktestQuery {
  commodity?: ProcCommodityId | 'all'
  /** As-of bounds of the decisions (ISO dates, inclusive), not their target months. */
  from?: string
  to?: string
  /** Decisions of one tag only (the router defaults it from the DB's mode); both when omitted. */
  tag?: ProcTag
  /** The date the note classifies the unscored decisions at (today when omitted): a target month on or after its month is still awaiting. */
  asOf?: string
}

const today = (): string => new Date().toISOString().slice(0, 10)
const nowIso = (): string => new Date().toISOString()
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length
const diff = (realised: number, benchmark: number | null): number | null => (benchmark == null ? null : realised - benchmark)

/** The hub's isoDateSchema is a bare regex: an as-of must also be a calendar date (it becomes part of the id and of the stored row). */
const calendarDateSchema = isoDateSchema.refine(
  (d) => {
    const t = Date.parse(`${d}T00:00:00Z`)
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d
  },
  { message: 'date must be a calendar date' },
)

/** Last day of a month, ISO ('2027-02' → '2027-02-28'). */
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** The price chain is complete (landedCost.ts keeps this rule private): the figure is a landed cost, not a legs-only one. */
const complete = (res: LandedCostResult): boolean => (res.route === 'domestic' ? !res.missing.includes('domestic') : res.cifUsdT != null)

/** The domestic price series the resolver reads for a PH-origin line (landedCost.ts keeps the ids private; mirrored for the observation-date gate). */
const DOMESTIC_SERIES: Partial<Record<ProcCommodityId, { id: string; what: string }>> = {
  corn: { id: 'PH_CORN_FARMGATE_YELLOW', what: 'PSA farmgate point' },
  sugar: { id: 'PH_SUGAR_MILLSITE_COMPOSITE', what: 'SRA millsite point' },
}
const SETTLES_FIX = 'run npm run data:yahoo or the CommodityFutures import first'
const DATA_FIX = 'run npm run proc:data'

/** When and what the price itself was observed as, with the fix when it is too old. */
interface PriceObservation {
  asOf: string
  what: string
  fix: string
}

/**
 * The price observation behind a month, mirroring the resolver's read: the settle a futures line
 * prices off (its covering contract or the nearest later one, the same point deliverySettle gives
 * the resolver), the domestic point of a PH line; null for a contract-priced line (the contract is
 * the price, not an observation) or when nothing is stored (the resolution is then incomplete).
 */
function priceObservedAt(commodity: ProcCommodityId, origin: string, month: string, asOf: string): PriceObservation | null {
  if (origin === 'PH') {
    const series = DOMESTIC_SERIES[commodity]
    const p = series ? macroLatest(series.id, asOf) : null
    return series && p ? { asOf: p.date, what: `${series.what} (${series.id})`, fix: DATA_FIX } : null
  }
  if (PROC_COMMODITIES[commodity].priceBasis !== 'futures') return null
  const root = rootOf(commodity)
  const s = root ? deliverySettle(root, month, asOf) : null
  return root && s ? { asOf: s.asOf, what: `${root} settle`, fix: SETTLES_FIX } : null
}

type PricedMonth = { ok: true; source: PricedMonthSource; observation: PriceObservation | null; gapNotes: string[] } | { ok: false; month: string; note: string }

/** The reference route's landed cost of a month, or why it cannot be priced (the resolver's gaps with their fixes, or the stored row that made the formula throw). */
function priceMonth(commodity: ProcCommodityId, origin: string, month: string, fxKind: FxKind, asOf: string, entityId: BusinessUnitId | undefined): PricedMonth {
  try {
    const r = resolveLandedInput({ commodity, origin, month, fxKind, asOf, entityId })
    const res = r.input ? landedCost(r.input) : null
    const gapNotes = r.gaps.map((g) => g.note)
    if (!res || !complete(res)) {
      const gaps = [...new Set([...r.missing, ...(res?.missing ?? [])])]
      return { ok: false, month, note: `${origin} ${month}: missing ${gaps.join(', ')}${gapNotes.length ? ` — ${gapNotes.join(' · ')}` : ''}` }
    }
    const observation = priceObservedAt(commodity, origin, month, asOf)
    const source: PricedMonthSource = {
      month,
      phpT: res.effectiveCostPhpT,
      usdT: res.ddpMillUsdT,
      usdPhp: res.fx.usdPhp,
      priceSource: r.priceSource,
      priceAsOf: observation?.asOf ?? null,
      fxSource: res.fx.source,
      fxKind: res.fx.kind,
      fxAsOf: res.fx.asOf,
      asOf: r.asOf,
      missing: res.missing,
    }
    return { ok: true, source, observation, gapNotes }
  } catch (err) {
    return { ok: false, month, note: `${origin} ${month}: not priced: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/** The business unit a decision is priced at; refused when it does not buy the line. */
function buyerOf(commodity: ProcCommodityId, entityId: BusinessUnitId): BusinessUnit {
  const e = listEntities().find((x) => x.id === entityId)
  if (!e || !e.buys.includes(commodity)) throw new DecisionInputError(`${entityId} does not buy ${label(commodity)}: a decision is priced at a unit that buys the line`)
  return e
}

/** The unit the budgets are built at (landedCost.ts prices without an entity at the first unit that buys the line). */
function defaultBuyer(commodity: ProcCommodityId): BusinessUnit | null {
  const entities = listEntities()
  return entities.find((e) => e.buys.includes(commodity)) ?? entities[0] ?? null
}

const vatBasis = (e: BusinessUnit): string => `${e.short}, import VAT ${e.vatCreditable ? 'creditable and removed from the COGS view' : 'not creditable and a cost'}`

interface PreRegistered {
  benchmarks: Decision['benchmarks']
  reference: PricedMonthSource | null
  sources: BenchmarkSources
}

/** The three benchmarks at the as-of, each null with the fix named when its inputs are missing. */
function preRegister(commodity: ProcCommodityId, origin: string | null, asOf: string, targetMonth: string, entity: BusinessUnit | null): PreRegistered {
  const notes: string[] = []
  const budget = budgetFor(commodity, targetMonth)
  if (!budget) notes.push(`budgetLockPhpT not set: no budget row for ${label(commodity)} ${targetMonth} — POST /api/procurement/budgets/from-strip or PUT /api/procurement/budgets`)
  const builtAt = budget && entity ? defaultBuyer(commodity) : null
  if (builtAt && entity && builtAt.vatCreditable !== entity.vatCreditable) {
    notes.push(`budgetLockPhpT is on another VAT basis: budgets are built at the line's default buyer (${vatBasis(builtAt)}) while the benchmarks and the realised cost are priced at ${vatBasis(entity)} — vsBudgetPhpT carries that VAT difference wherever the line is VAT-able`)
  }
  const sources: BenchmarkSources = {
    method: OUTCOME_METHOD,
    views: VIEWS_NOTE,
    origin,
    reference: null,
    ratable: { months: [], priced: [] },
    budget: budget ? { id: budget.id, fiscalYear: budget.fiscalYear, version: budget.version, setBy: budget.setBy, tag: budget.tag } : null,
    notes,
  }
  const budgetLockPhpT = budget?.budgetPhpT ?? null
  if (origin == null) {
    notes.push(`ratablePhpT and futuresCurvePhpT not set: ${label(commodity)} has no reference price (bought-in)`)
    return { benchmarks: { ratablePhpT: null, budgetLockPhpT, futuresCurvePhpT: null }, reference: null, sources }
  }
  const months = monthRange(monthOf(asOf), monthsAhead(monthOf(asOf), targetMonth) + 1)
  const priced = months.map((m) => priceMonth(commodity, origin, m, 'forward', asOf, entity?.id))
  const ok = priced.filter((p): p is Extract<PricedMonth, { ok: true }> => p.ok)
  const failed = priced.flatMap((p) => (p.ok ? [] : [p.note]))
  const last = priced[priced.length - 1]
  const reference = last.ok ? last.source : null
  sources.reference = reference
  sources.ratable = { months, priced: ok.map((p) => p.source) }
  if (failed.length) notes.push(`ratablePhpT not set: ${failed.length} of ${months.length} months in the window could not be priced — ${failed.join(' · ')}`)
  if (!last.ok) notes.push(`futuresCurvePhpT not set: ${last.note}`)
  for (const gap of new Set(ok.flatMap((p) => p.gapNotes))) notes.push(gap)
  return { benchmarks: { ratablePhpT: failed.length ? null : mean(ok.map((p) => p.source.phpT)), budgetLockPhpT, futuresCurvePhpT: reference?.phpT ?? null }, reference, sources }
}

/** `DEC-<asOf>-<commodity>-<seq>`: the next sequence under the day's prefix (ids sort; the tag is not part of it, the id is the primary key). */
function nextId(asOf: string, commodity: ProcCommodityId): string {
  const prefix = `DEC-${asOf}-${commodity}-`
  const seq = listDecisions({ commodity, from: asOf, to: asOf }).reduce((max, d) => (d.id.startsWith(prefix) ? Math.max(max, Number(d.id.slice(prefix.length)) || 0) : max), 0) + 1
  return `${prefix}${String(seq).padStart(3, '0')}`
}

/** The decision an override refers to; refused when unknown or carrying the other tag. */
function parentOf(overrideOf: string | null, tag: ProcTag): Decision | null {
  if (overrideOf == null) return null
  const parent = getDecision(overrideOf)
  if (!parent) throw new ProcNotFoundError(`decision ${overrideOf} not found`)
  if (parent.tag !== tag) throw new DecisionInputError(`a ${tag} decision cannot override the ${parent.tag} decision ${parent.id}: an override carries its parent's tag`)
  return parent
}

/**
 * Record a decision (append-only: a second record of the same body is a new id, nothing is ever
 * updated) with its benchmarks pre-registered at the as-of: ratablePhpT, budgetLockPhpT and
 * futuresCurvePhpT (see the header), the reference landed cost in both views and the policy
 * version in force. The sources of every price- and FX-dependent figure go under
 * signals.benchmarkSources; the audit row (entity 'decision', action 'create') carries the same.
 * Refuses, before any write, a target month before the as-of month, a business unit that does
 * not buy the line and an override whose parent carries the other tag (DecisionInputError), a
 * malformed or impossible as-of (ZodError) and an unknown overrideOf (ProcNotFoundError).
 */
export function recordDecision(body: DecisionBody, actor: Actor, opts: RecordDecisionOptions = {}): Decision {
  const asOf = calendarDateSchema.parse(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  if (body.targetMonth < asOfMonth) throw new DecisionInputError(`target month ${body.targetMonth} is before the as-of month ${asOfMonth}: a benchmark cannot be pre-registered for a month already past`)
  ensureProcurement()
  const tag = opts.tag ?? 'live'
  parentOf(body.overrideOf, tag)
  const entity = body.entityId == null ? null : buyerOf(body.commodity, body.entityId)
  const origin = BUDGET_ORIGINS[body.commodity]
  const pre = preRegister(body.commodity, origin, asOf, body.targetMonth, entity)
  const policyVersion = currentPolicy().version
  const at = opts.at ?? nowIso()
  return withTransaction(() => {
    const id = nextId(asOf, body.commodity)
    const row: Decision = {
      id,
      asOf,
      commodity: body.commodity,
      entityId: body.entityId,
      kind: body.kind,
      targetMonth: body.targetMonth,
      action: body.action,
      tonnes: body.tonnes,
      rationale: body.rationale,
      signals: { ...body.signals, benchmarkSources: pre.sources },
      referenceUsdT: pre.reference?.usdT ?? null,
      referencePhpT: pre.reference?.phpT ?? null,
      benchmarks: pre.benchmarks,
      forecastRunId: opts.forecastRunId ?? null,
      policyVersion,
      approvalId: opts.approvalId ?? null,
      overrideOf: body.overrideOf,
      reasonCode: body.reasonCode,
      tag,
      createdAt: at,
      outcome: null,
    }
    const saved = insertDecision(row)
    auditProc({
      entity: 'decision',
      entityId: id,
      action: 'create',
      actorPersona: actor,
      after: { id, kind: body.kind, action: body.action, targetMonth: body.targetMonth, tonnes: body.tonnes, benchmarks: pre.benchmarks, referencePhpT: row.referencePhpT, referenceUsdT: row.referenceUsdT, policyVersion, sources: pre.sources },
      context: { asOf, origin, entityId: body.entityId, forecastRunId: row.forecastRunId, approvalId: row.approvalId, overrideOf: body.overrideOf, reasonCode: body.reasonCode },
      tag,
      at,
    })
    return saved
  })
}

/** The outcome note: the realised price and FX sources, a locked rate, any snapshot or nearest-month stand-in, the missing legs, the two views where they differ and the benchmarks that were never set. */
function outcomeNote(p: PricedMonthSource, b: Decision['benchmarks'], end: string): string {
  const parts = [`realised off ${p.priceSource ?? 'no price line'} · FX ${+p.usdPhp.toFixed(4)} PHP/USD ${p.fxKind} (${p.fxSource})`]
  if (p.fxKind === 'locked') parts.push("the contract locks its FX rate: the month's spot is not used")
  const snapshots = [p.priceSource, p.fxSource].filter((s): s is string => s != null && s.includes('snapshot:'))
  if (snapshots.length) parts.push(`priced off a dated snapshot, not the market-data store: ${snapshots.join(' · ')}`)
  if (p.priceSource?.includes('nearest later')) parts.push(`the delivery month's covering contract has no settle on or before ${end}; the nearest later listed month stands in`)
  if (p.missing.length) parts.push(`landed legs missing: ${p.missing.join(', ')}`)
  if (Math.abs(p.usdT * p.usdPhp - p.phpT) > 1e-6) parts.push('realisedUsdT is the DDP-mill cash view (VAT included) and realisedPhpT the COGS view (VAT credited): the pair does not tie through the FX')
  const unset = (['ratablePhpT', 'budgetLockPhpT', 'futuresCurvePhpT'] as const).filter((k) => b[k] == null)
  if (unset.length) parts.push(`no pre-registered ${unset.join(', ')}: the matching vs figure is null`)
  return parts.join(' · ')
}

/** Why the realised cost cannot be written yet: the price observation or the spot FX is older than the target month (a contract price and a locked rate are not observations). */
function staleObservation(p: Extract<PricedMonth, { ok: true }>, month: string): string | null {
  const start = `${month}-01`
  const o = p.observation
  if (o && o.asOf < start) return `no ${o.what} observed inside ${month} (latest ${o.asOf}) — ${o.fix}`
  const s = p.source
  if (s.fxKind !== 'locked' && (s.fxAsOf == null || s.fxAsOf < start)) return `no USD/PHP spot observed inside ${month} (${s.fxAsOf == null ? 'undated quote' : `latest ${s.fxAsOf}`}) — ${FX_FIX}`
  return null
}

/** Score one unscored decision; the reason it was not scored, or null once its outcome is written. */
function scoreOne(dec: Decision, asOf: string, asOfMonth: string): string | null {
  if (dec.targetMonth >= asOfMonth) return `target month ${dec.targetMonth} has not ended as of ${asOf}`
  const origin = BUDGET_ORIGINS[dec.commodity]
  if (origin == null) return `${label(dec.commodity)}: no reference price (bought-in) — nothing to score`
  const end = monthEnd(dec.targetMonth)
  const p = priceMonth(dec.commodity, origin, dec.targetMonth, 'spot', end, dec.entityId ?? undefined)
  if (!p.ok) return `realised cost at ${end}: ${p.note}`
  const stale = staleObservation(p, dec.targetMonth)
  if (stale) return `realised cost at ${end}: ${stale}`
  const b = dec.benchmarks
  const realised = p.source.phpT
  upsertDecisionOutcome({
    decisionId: dec.id,
    realisedPhpT: realised,
    realisedUsdT: p.source.usdT,
    vsRatablePhpT: diff(realised, b.ratablePhpT),
    vsBudgetPhpT: diff(realised, b.budgetLockPhpT),
    vsCurvePhpT: diff(realised, b.futuresCurvePhpT),
    scoredAt: nowIso(),
    method: OUTCOME_METHOD,
    note: outcomeNote(p.source, b, end),
  })
  return null
}

/**
 * Score every unscored decision whose target month ended before the as-of month: the realised
 * landed cost at the target month's last day with that day's spot FX, written only once the
 * price observation and the spot FX are both dated inside the month; vs* = realised − benchmark
 * (null where the benchmark was null), method 'landedCost@v1', the note naming the price and FX
 * sources and any locked rate, snapshot or nearest-month stand-in. A decision not yet due, without
 * a reference price, whose month cannot be priced yet or whose observations are still older than
 * the month is reported in `skipped` with the reason (and retried on the next run); an already
 * scored decision is never touched. A malformed or impossible as-of is a ZodError.
 */
export function scoreDecisions(asOf: string = today()): ScoreResult {
  const d = calendarDateSchema.parse(asOf)
  ensureProcurement()
  const asOfMonth = monthOf(d)
  const skipped: ScoreResult['skipped'] = []
  let scored = 0
  for (const dec of listDecisions({ scored: false })) {
    const reason = scoreOne(dec, d, asOfMonth)
    if (reason == null) scored++
    else skipped.push({ id: dec.id, reason })
  }
  return { scored, skipped }
}

/** The target-month year with the highest mean vsRatable (adverse-positive); null without values. */
function worstYear(rows: { year: string; v: number }[]): string | null {
  const byYear = new Map<string, number[]>()
  for (const r of rows) byYear.set(r.year, [...(byYear.get(r.year) ?? []), r.v])
  let worst: { year: string; mean: number } | null = null
  for (const [year, vs] of byYear) {
    const m = mean(vs)
    if (!worst || m > worst.mean) worst = { year, mean: m }
  }
  return worst?.year ?? null
}

/** The note: track record building, the unscored decisions split by why (awaiting, past but not priced, never scored), the scored ones without a ratable and the one-block interval. */
function backtestNote(rows: Decision[], scored: number, withRatable: number, asOfMonth: string): string | null {
  if (rows.length === 0) return EMPTY_TRACK_RECORD_NOTE
  const parts: string[] = []
  if (scored < MIN_SCORED_DECISIONS) parts.push(`Track record building: ${scored} of ${MIN_SCORED_DECISIONS} decisions scored`)
  const unscored = rows.filter((d) => d.outcome == null)
  const never = unscored.filter((d) => BUDGET_ORIGINS[d.commodity] == null).length
  const awaiting = unscored.filter((d) => BUDGET_ORIGINS[d.commodity] != null && d.targetMonth >= asOfMonth).length
  const pending = unscored.length - never - awaiting
  if (awaiting) parts.push(`${awaiting} awaiting the end of their target month`)
  if (pending) parts.push(`${pending} past months not yet priced (retried on the next mark)`)
  if (never) parts.push(`${never} without a reference price (never scored)`)
  if (withRatable < scored) parts.push(`${scored - withRatable} scored without a pre-registered ratable benchmark (left out of pBeatRatable and the interval)`)
  if (withRatable === BOOTSTRAP.blockLen) parts.push('the interval collapses to the estimate at three decisions (one bootstrap block)')
  return parts.length ? parts.join(' · ') : null
}

/**
 * The track record over the scored outcomes of the decisions in scope (a commodity or 'all', an
 * as-of window, one tag or both): the mean vs ratable / budget / curve over the outcomes that
 * carry each figure, pBeatRatable (share with vsRatable < 0), the seeded block-bootstrap 95 %
 * interval of the mean vsRatable and the worst target-month year. `n` counts every decision in
 * scope, `scored` those with an outcome. The empty state carries the track-record note; below 24
 * scored decisions the note reads "track record building" and says why the rest are unscored
 * (judged at `asOf`, today when omitted).
 */
export function decisionBacktest(q: BacktestQuery = {}): DecisionBacktest {
  const commodity = q.commodity == null || q.commodity === 'all' ? 'all' : commoditySchema.parse(q.commodity)
  const from = q.from == null ? undefined : calendarDateSchema.parse(q.from)
  const to = q.to == null ? undefined : calendarDateSchema.parse(q.to)
  const asOf = calendarDateSchema.parse(q.asOf ?? today())
  const rows = listDecisions({ commodity: commodity === 'all' ? undefined : commodity, from, to, tag: q.tag })
  const outcomes = rows.flatMap((d) => (d.outcome ? [{ year: d.targetMonth.slice(0, 4), scoredAt: d.outcome.scoredAt, o: d.outcome }] : []))
  const ratable = outcomes.flatMap((x) => (x.o.vsRatablePhpT == null ? [] : [{ year: x.year, v: x.o.vsRatablePhpT }]))
  const budget = outcomes.flatMap((x) => (x.o.vsBudgetPhpT == null ? [] : [x.o.vsBudgetPhpT]))
  const curve = outcomes.flatMap((x) => (x.o.vsCurvePhpT == null ? [] : [x.o.vsCurvePhpT]))
  const vs = ratable.map((r) => r.v)
  const ci = blockBootstrapCi(vs, BOOTSTRAP.blockLen, BOOTSTRAP.draws, BOOTSTRAP.seed, (sample) => (sample.length ? mean(sample) : null))
  const latest = outcomes.reduce<string | null>((max, x) => (max == null || x.scoredAt > max ? x.scoredAt : max), null)
  const note = backtestNote(rows, outcomes.length, vs.length, monthOf(asOf))
  const provenance: Provenance = {
    source: `proc_decisions · proc_decision_outcomes (${OUTCOME_METHOD}) · block bootstrap (blockLen ${BOOTSTRAP.blockLen}, ${BOOTSTRAP.draws} draws, seed ${BOOTSTRAP.seed})`,
    asOf: latest == null ? null : latest.slice(0, 10),
    modeled: outcomes.length > 0,
    ...(note ? { note } : {}),
  }
  return {
    commodity,
    n: rows.length,
    scored: outcomes.length,
    meanVsRatablePhpT: vs.length ? mean(vs) : null,
    meanVsBudgetPhpT: budget.length ? mean(budget) : null,
    meanVsCurvePhpT: curve.length ? mean(curve) : null,
    pBeatRatable: vs.length ? vs.filter((v) => v < 0).length / vs.length : null,
    ci95: ci ? [ci.lo, ci.hi] : null,
    worstYear: worstYear(ratable),
    provenance,
  }
}
