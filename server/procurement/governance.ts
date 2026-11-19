// Governance of the Commodity Procurement module: the client-asserted persona (X-Persona), the
// approvals state machine over the hub's TRANSITIONS, the two delegation-of-authority ladders
// (physical vs derivative, in pesos with the USD equivalent beside them), maker-checker, policy-
// breach routing and the side-effects on the book, every step audited on the hash chain inside
// the SAME transaction as the mutation. Nothing here re-encodes the table: checkTransition,
// allowedActions, requiredTier, doaLimitPhp and ladderForSubject come from shared/procurement.ts.
// Decisions a reader must know:
// - `withinLimit` is the persona's limit on the ladder covering the notional AND the persona
//   ranking at or above the approval's requiredTier: a policy breach routes to the Risk Committee
//   "regardless of size", so a CFO whose limit covers the pesos still gets doa_exceeded.
// - Escalation raises requiredTier to the tier above the ACTING persona in the ladder's chain and
//   never below the current tier (the head escalating a CFO-tier item leaves it at the CFO); a
//   policy breach always lands on breachRoutesTo.
// - A policy breach is simulated through the pure coverage ladder on the subject's months only:
//   the ladder is built without and with the subject counted as approved, and a p10_cap, above_max
//   or hedge_ceiling breach that stands afterwards AND that the subject made worse is reported
//   (buying into a month already over its maximum is still a breach; a sell hedge never trips the
//   ceiling). A month the ladder cannot judge (no base requirement, no policy band, or already
//   past) is reported as `unjudged`, never as a clean pass: the approval then routes on size alone
//   and its evidence says so (`policyUnjudged`). FX legs carry no tonnes, so only the BSP rule
//   applies to them: an FX leg at or above the documentation threshold without its documents is a
//   breach; a policy_exception is a breach by construction; budgets and supplier awards never are.
// - Prices are READ from the local tables (contract_bars, prices_daily, proc_price_snapshots); a
//   missing settle or FX rate is a 422 no_reference_price naming the fix, never 0. Every peso
//   figure carries its FX source (`fxSource`) and its price source into the approval's evidence.
//   A malformed business as-of is a ZodError (400) before anything is read: '2026-13-01' would
//   otherwise sort after every real settle date and pick a future one.
// - The subject must agree with the approval before a side-effect (a contract cancelled by hand
//   cannot be executed): the whole transition then rolls back as 409 invalid_transition. Execute
//   keeps the hedge's own `executedVia` (SMC by the schema default; a bank or broker fill the desk
//   recorded is never overwritten).
// - The approval and its audit rows carry the subject's tag. The demo seed passes `tag: 'DEMO'`
//   for the evidence-sized subjects (budget, policy exception) that have no row of their own; a
//   DEMO subject always wins over a 'live' option.
// - The sibling services (prices.ts, fx.ts, requirements.ts) are not imported: the stored settle
//   and the base-scenario requirements this module needs are resolved here in a few lines.
import { z } from 'zod'
import {
  ADVISORS,
  DEFAULT_PERSONA,
  HEDGE_ROOT_SPECS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_ACTIONS,
  PROC_STATES,
  TERMINAL_STATES,
  TRANSITIONS,
  allowedActions,
  canAdvise,
  checkTransition,
  commoditySchema,
  doaLimitPhp,
  isFxHedge,
  isPersona,
  isoDateSchema,
  ladderForSubject,
  lotTonnes,
  monthEnd,
  monthsAhead,
  requiredTier,
  usdEquivalent,
  type Advice,
  type AdviceStance,
  type Approval,
  type ApprovalLadder,
  type ApprovalSubject,
  type Contract,
  type CoverageBreach,
  type CoverageCell,
  type Currency,
  type DoaPolicy,
  type Hedge,
  type HedgeRoot,
  type Persona,
  type PersonaResponse,
  type ProcAction,
  type ProcCommodityId,
  type ProcErrorCode,
  type ProcPolicy,
  type ProcPolicyVersion,
  type ProcState,
  type RequirementLine,
  type RequirementSource,
  type ResolvedRequirement,
  type TransitionContext,
  type TransitionErrorCode,
  type approvalCreateSchema,
  type transitionSchema,
} from '../../shared/procurement.js'
import { coverageLadder, type CoverageInputs } from '../../shared/procurement/coverage.js'
import { UNIVERSE } from '../../shared/universe.js'
import { readDailyBars } from '../db/repo.js'
import { readContractBars } from '../db/shared-repo.js'
import { canonicalSymbol } from '../marketdata/contracts.js'
import {
  auditProc,
  createApproval,
  currentPolicy,
  ensureProcurement,
  getApproval,
  getContract,
  getHedge,
  getSupplier,
  insertAdvice,
  latestSnapshot,
  listApprovals,
  listContracts,
  listFixations,
  listHedges,
  listInventory,
  listRequirements,
  policyVersion,
  updateApproval,
  upsertContract,
  upsertHedge,
  withTransaction,
  type ApprovalPatch,
  type ProcTag,
} from './repo.js'

export type ApprovalCreateInput = z.output<typeof approvalCreateSchema>
export type TransitionBody = z.output<typeof transitionSchema>

/**
 * A governance refusal with the HTTP status and the hub's error code; `body()` is the JSON a
 * router answers with (`{ error, message, ...extra }`, the keys of the hub's ProcErrorBody).
 */
export class GovernanceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 422,
    readonly code: ProcErrorCode | 'not_found',
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'GovernanceError'
  }
  body(): Record<string, unknown> {
    return { error: this.code, message: this.message, ...this.extra }
  }
}

/** The FX tick every peso figure is converted at (fx.ts governanceFx: the budget rate with the AUD cross on the same USD leg); its source labels travel into the evidence. */
export interface GovernanceFx {
  /** Pesos per US dollar; null = no rate stored (a USD-priced subject then cannot be sized: 422). */
  usdPhp: number | null
  /** Pesos per Australian dollar for AUD-priced contracts (the FX resolver's cross); null = unknown. */
  audPhp?: number | null
  source?: string | null
  /** The AUD leg's own label (both legs of the cross named); the USD label stands in when absent. */
  audSource?: string | null
  /** The tick's own date (a label); the business as-of travels separately. */
  asOf?: string | null
}

/** Options of a governed write: the business as-of (settle lookup, breach simulation), the audit timestamp and the tag (the demo seed pins all three). */
export interface GovernanceOptions {
  asOf?: string
  at?: string
  /** Tag of the approval and its audit rows: the subject's tag by default ('live' for a budget or policy exception); a DEMO subject always wins over 'live'. */
  tag?: ProcTag
}

/** What an approval is sized on: pesos, the USD equivalent, tonnes, the ladder and where the price and the FX came from. */
export interface Notional {
  notionalPhp: number
  notionalUsd: number | null
  volumeT: number | null
  commodity: ProcCommodityId
  ladder: ApprovalLadder
  windowStart: string | null
  windowEnd: string | null
  /** 'fixed price 236.67 USD/t CFR', 'ZCH27 settle 2026-11-09 (yahoo) → 181.09 USD/t + basis 50 USD/t', 'evidence notionalUsd 2000000'. */
  priceSource: string
  /** 'USD/PHP 63.65 (BSP 2026-11-06)', 'USD/PHP 58.2 locked on the contract'; null when no conversion was needed. */
  fxSource: string | null
}

/** The subject an approval is about, as the request names it. */
export interface SubjectRef {
  subjectType: ApprovalSubject
  subjectId: string
  evidence?: Record<string, unknown>
}

/** A loaded subject: a book row, or an evidence-sized id with the commodity and the figures the evidence names. */
export type GovernanceSubject =
  | { type: 'contract'; id: string; commodity: ProcCommodityId; tag: ProcTag; row: Contract }
  | { type: 'hedge'; id: string; commodity: ProcCommodityId; tag: ProcTag; row: Hedge }
  | { type: 'budget' | 'supplier_award' | 'policy_exception'; id: string; commodity: ProcCommodityId; tag: ProcTag; sizing: EvidenceSizing; evidence: Record<string, unknown> }

export interface PolicyBreach {
  breach: boolean
  /** Each reason leads with the rule id ('above_max in 2027-03: …', 'fx_doc_threshold: …'). */
  reasons: string[]
  /** Months the coverage rules could not judge ('coverage not judged in 2027-03: no base requirement for corn …'): never a breach, never a clean pass; the UI chips "Policy check not judged". */
  unjudged: string[]
}

/** What the evidence of a budget, supplier award or policy exception must carry to size and route it (ZodError → 400; the window's dates are calendar dates, the hub's isoDateSchema). */
export const evidenceSizingSchema = z
  .object({
    commodity: commoditySchema,
    notionalPhp: z.number().min(0).optional(),
    notionalUsd: z.number().min(0).optional(),
    volumeT: z.number().min(0).nullable().optional(),
    windowStart: isoDateSchema.nullable().optional(),
    windowEnd: isoDateSchema.nullable().optional(),
  })
  .refine((e) => e.notionalPhp != null || e.notionalUsd != null, { message: 'evidence.notionalPhp or evidence.notionalUsd is required' })
  .refine((e) => e.windowStart == null || e.windowEnd == null || e.windowStart <= e.windowEnd, { message: 'evidence.windowStart must not be after evidence.windowEnd' })
export type EvidenceSizing = z.output<typeof evidenceSizingSchema>

const SOURCE_RANK: Record<RequirementSource, number> = { modeled: 0, plan: 1, actual: 2 }
/** Routing breaches, in the order they are reported; below_min is a coverage gap, never a reason to escalate a purchase. */
const ROUTING_BREACHES: readonly CoverageBreach[] = ['p10_cap', 'above_max', 'hedge_ceiling']
const SUBJECT_PHRASE: Record<ApprovalLadder, string> = { physical: 'a physical purchase', derivative: 'a derivative or FX hedge' }
/** Statuses shared by contracts and hedges: where each action moves the subject, and the statuses it may be in beforehand. */
type SubjectStatus = 'draft' | 'submitted' | 'approved' | 'open' | 'cancelled'
const SUBJECT_MOVE: Partial<Record<ProcAction, { from: SubjectStatus[]; to: SubjectStatus }>> = {
  submit: { from: ['draft'], to: 'submitted' },
  approve: { from: ['submitted'], to: 'approved' },
  reject: { from: ['submitted'], to: 'draft' },
  withdraw: { from: ['draft', 'submitted'], to: 'draft' },
  execute: { from: ['approved'], to: 'open' },
  supersede: { from: ['approved'], to: 'cancelled' },
}

const today = (): string => new Date().toISOString().slice(0, 10)
const dateOf = (s: string): string => s.slice(0, 10)
/** The business as-of of a governed read or write: the date part of what was passed, validated as a calendar date (ZodError). */
const businessDate = (s: string): string => isoDateSchema.parse(dateOf(s))
const notFound = (kind: string, id: string): GovernanceError => new GovernanceError(404, 'not_found', `${kind} ${id} not found`)
const noPrice = (message: string): GovernanceError => new GovernanceError(422, 'no_reference_price', message)
const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const trim1 = (x: number): string => Number(x.toFixed(1)).toString()
const pct = (x: number | null): string => (x == null ? '—' : `${trim1(x)} %`)

/** ₱320 M / ₱1.6 B for the sentences the UI shows (the server has no formatter of its own). */
function pesos(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1e9) return `₱${trim1(n / 1e9)} B`
  if (abs >= 1e6) return `₱${trim1(n / 1e6)} M`
  return `₱${Math.round(n).toLocaleString('en-US')}`
}

function dollars(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1e9) return `US$${(n / 1e9).toFixed(1)} B`
  if (abs >= 1e6) return `US$${(n / 1e6).toFixed(1)} M`
  return `US$${Math.round(n).toLocaleString('en-US')}`
}

// ---------------------------------------------------------------------------
// Persona
// ---------------------------------------------------------------------------

/** The persona asserted in the X-Persona header (never authenticated): missing or empty → desk; unknown → 400 invalid_persona with the allowed list. */
export function personaOf(req: { get(name: string): string | undefined }): Persona {
  const raw = (req.get('x-persona') ?? '').trim()
  if (raw === '') return DEFAULT_PERSONA
  if (isPersona(raw)) return raw
  throw new GovernanceError(400, 'invalid_persona', `invalid X-Persona ${JSON.stringify(raw)}; allowed: ${PERSONAS.join(', ')}`, { allowed: PERSONAS })
}

// ---------------------------------------------------------------------------
// Subjects and notionals
// ---------------------------------------------------------------------------

/** Load the subject of an approval: a book row (404 when missing) or, for the evidence-sized subjects, the validated evidence (ZodError when it lacks the commodity or a notional). */
export function loadSubject(ref: SubjectRef): GovernanceSubject {
  const { subjectType, subjectId } = ref
  if (subjectType === 'contract') {
    const row = getContract(subjectId)
    if (!row) throw notFound('contract', subjectId)
    return { type: 'contract', id: subjectId, commodity: row.commodity, tag: row.tag, row }
  }
  if (subjectType === 'hedge') {
    const row = getHedge(subjectId)
    if (!row) throw notFound('hedge', subjectId)
    return { type: 'hedge', id: subjectId, commodity: row.commodity, tag: row.tag, row }
  }
  const evidence = ref.evidence ?? {}
  const sizing = evidenceSizingSchema.parse(evidence)
  let tag: ProcTag = 'live'
  if (subjectType === 'supplier_award') {
    const supplier = getSupplier(subjectId)
    if (!supplier) throw notFound('supplier', subjectId)
    tag = supplier.tag
  }
  return { type: subjectType, id: subjectId, commodity: sizing.commodity, tag, sizing, evidence }
}

const hasRate = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0

function usdPhpOf(fx: GovernanceFx): number {
  if (hasRate(fx.usdPhp)) return fx.usdPhp
  throw noPrice('no USD/PHP rate to size the peso notional: run npm run data:yahoo (PHP=X) or seed the FX strip')
}

const tickLabel = (pair: string, rate: number, fx: GovernanceFx, source: string | null | undefined = fx.source): string => `${pair} ${rate} (${source ?? 'source not stated'}${fx.asOf ? ` ${dateOf(fx.asOf)}` : ''})`

/** Pesos and the USD equivalent of an amount in a currency: PHP as is, a locked contract rate first, else the FX tick (AUD through its cross). */
function toPesos(amount: number, currency: Currency, locked: number | null, fx: GovernanceFx): { php: number; usd: number | null; fxSource: string | null } {
  if (currency === 'PHP') return { php: amount, usd: usdEquivalent(amount, fx.usdPhp), fxSource: null }
  if (hasRate(locked)) return { php: amount * locked, usd: currency === 'USD' ? amount : usdEquivalent(amount * locked, fx.usdPhp), fxSource: `${currency}/PHP ${locked} locked on the contract` }
  if (currency === 'USD') {
    const rate = usdPhpOf(fx)
    return { php: amount * rate, usd: amount, fxSource: tickLabel('USD/PHP', rate, fx) }
  }
  if (!hasRate(fx.audPhp)) throw noPrice('no AUD/PHP cross to size an AUD-priced contract: pass fx.audPhp (AUDPHP=X, run npm run data:yahoo) or lock the FX rate on the contract')
  const php = amount * fx.audPhp
  const usdLabel = hasRate(fx.usdPhp) ? `; ${tickLabel('USD/PHP', fx.usdPhp, fx)}` : ''
  return { php, usd: usdEquivalent(php, fx.usdPhp), fxSource: `${tickLabel('AUD/PHP', fx.audPhp, fx, fx.audSource ?? fx.source)}${usdLabel}` }
}

interface PricePoint {
  price: number
  source: string
  asOf: string
}

/** Stored settle of a contract month on or before `asOf`: contract_bars → (KE only) the Yahoo listed month in prices_daily → the dated snapshot; null when none. */
function storedSettle(root: HedgeRoot, month: string, asOf: string): PricePoint | null {
  const [year, m] = month.split('-').map(Number)
  const symbol = canonicalSymbol(root, m, year)
  const bar = readContractBars(symbol)
    .filter((b) => b.date <= asOf && b.close > 0)
    .pop()
  if (bar) return { price: bar.close, source: `${symbol} settle ${bar.date} (${bar.source})`, asOf: bar.date }
  if (root === 'KE') {
    const daily = readDailyBars(`${symbol}.CBT`, { source: 'yahoo' })
      .filter((b) => b.date <= asOf && b.close > 0)
      .pop()
    if (daily) return { price: daily.close, source: `${symbol}.CBT close ${daily.date} (${daily.source})`, asOf: daily.date }
  }
  const snap = latestSnapshot(symbol, asOf)
  return snap ? { price: snap.price, source: `${symbol} snapshot ${snap.asOf} (${snap.source})`, asOf: snap.asOf } : null
}

/** USD per tonne of a quote in the root's native unit: the universe tonneFactor already converts cents (¢/bu × 0.393683 for corn). */
function usdPerTonne(root: HedgeRoot, quote: number): number {
  const spec = HEDGE_ROOT_SPECS[root]
  const factor = spec.asset ? UNIVERSE[spec.asset].tonneFactor : null
  if (factor == null) throw noPrice(`${root} has no tonne factor: a quote cannot be converted to USD/t`)
  return quote * factor
}

/** Price per tonne of a contract in its currency: the fixed price, else the stored settle of its futures leg converted to USD/t plus the basis. */
function contractUnitPrice(c: Contract, asOf: string): { price: number; currency: Currency; source: string } {
  if (c.fixedPrice != null && c.fixedPrice > 0) return { price: c.fixedPrice, currency: c.currency, source: `fixed price ${c.fixedPrice.toFixed(2)} ${c.currency}/t ${c.incoterm}` }
  if (c.futuresRoot && c.futuresMonth) {
    const settle = storedSettle(c.futuresRoot, c.futuresMonth, asOf)
    if (!settle) throw noPrice(`no settle for ${c.futuresRoot} ${c.futuresMonth} on or before ${asOf}: run npm run data:yahoo or seed a dated proc_price_snapshots row`)
    const basis = c.basis ?? 0
    const usdT = usdPerTonne(c.futuresRoot, settle.price)
    return { price: usdT + basis, currency: 'USD', source: `${settle.source} → ${usdT.toFixed(2)} USD/t + basis ${basis} USD/t` }
  }
  throw noPrice(`contract ${c.id} (${c.priceType}) has neither a fixed price nor a futures leg to price it`)
}

function contractNotional(c: Contract, fx: GovernanceFx, asOf: string): Notional {
  const unit = contractUnitPrice(c, asOf)
  const { php, usd, fxSource } = toPesos(c.quantityT * unit.price, unit.currency, c.fxRateLocked, fx)
  return { notionalPhp: php, notionalUsd: usd, volumeT: c.quantityT, commodity: c.commodity, ladder: 'physical', windowStart: c.shipmentStart, windowEnd: c.shipmentEnd, priceSource: unit.source, fxSource }
}

/** The delivery months a hedge protects with a positive share, sorted: its window AND the months the breach check judges. */
const protectedMonths = (h: Hedge): string[] => [...new Set(h.linkedMonths.filter((l) => l.share > 0).map((l) => l.month))].sort()

/** A hedge's notional: the underlying (lots × pointValue × price) for commodity legs, the USD notional for FX legs; tonnes from lotTonnes; the window spans the protected months. */
function hedgeNotional(h: Hedge, fx: GovernanceFx): Notional {
  const spec = HEDGE_ROOT_SPECS[h.root]
  const months = protectedMonths(h)
  const window = { windowStart: months.length ? `${months[0]}-01` : null, windowEnd: months.length ? monthEnd(months[months.length - 1]) : null }
  const rate = usdPhpOf(fx)
  const fxSource = tickLabel('USD/PHP', rate, fx)
  if (isFxHedge(h)) {
    if (!hasRate(h.notionalUsd)) throw noPrice(`FX hedge ${h.id} carries no notionalUsd`)
    return { notionalPhp: h.notionalUsd * rate, notionalUsd: h.notionalUsd, volumeT: null, commodity: h.commodity, ladder: 'derivative', ...window, priceSource: `FX leg notional ${dollars(h.notionalUsd)}`, fxSource }
  }
  const usd = h.lots * spec.pointValue * h.price
  return {
    notionalPhp: usd * rate,
    notionalUsd: usd,
    volumeT: h.lots * lotTonnes(h.root),
    commodity: h.commodity,
    ladder: 'derivative',
    ...window,
    priceSource: `${h.lots} lots × ${spec.pointValue} USD per 1.00 ${spec.unitLabel} × ${h.price} (underlying notional)`,
    fxSource,
  }
}

/** Budget, supplier award and policy exception are sized from the evidence body: notionalPhp as is, else notionalUsd at the FX tick. */
function evidenceNotional(s: Extract<GovernanceSubject, { sizing: EvidenceSizing }>, fx: GovernanceFx): Notional {
  const { sizing } = s
  const base = { volumeT: sizing.volumeT ?? null, commodity: s.commodity, ladder: ladderForSubject(s.type), windowStart: sizing.windowStart ?? null, windowEnd: sizing.windowEnd ?? null }
  if (sizing.notionalPhp != null) return { ...base, notionalPhp: sizing.notionalPhp, notionalUsd: usdEquivalent(sizing.notionalPhp, fx.usdPhp), priceSource: `evidence notionalPhp ${pesos(sizing.notionalPhp)}`, fxSource: null }
  const usd = sizing.notionalUsd as number
  const rate = usdPhpOf(fx)
  return { ...base, notionalPhp: usd * rate, notionalUsd: usd, priceSource: `evidence notionalUsd ${dollars(usd)}`, fxSource: tickLabel('USD/PHP', rate, fx) }
}

function notionalOf(s: GovernanceSubject, fx: GovernanceFx, asOf: string): Notional {
  if (s.type === 'contract') return contractNotional(s.row, fx, asOf)
  if (s.type === 'hedge') return hedgeNotional(s.row, fx)
  return evidenceNotional(s, fx)
}

/**
 * Size an approval subject in pesos. Contract: quantity × fixed price (USD, AUD via fx.audPhp,
 * PHP as is, a locked contract rate first), or a basis / to-be-fixed contract off the stored
 * settle of its futures leg + basis (422 no_reference_price when nothing is stored on or before
 * `asOf`). Hedge: lots × pointValue × price for commodity legs, notionalUsd for FX legs. Budget,
 * supplier award and policy exception: the evidence's notionalPhp or notionalUsd and commodity.
 * A malformed `asOf` is a ZodError.
 */
export function notionalFor(subjectType: ApprovalSubject, subjectId: string, fx: GovernanceFx, evidence: Record<string, unknown> = {}, asOf: string = today()): Notional {
  const date = businessDate(asOf)
  return notionalOf(loadSubject({ subjectType, subjectId, evidence }), fx, date)
}

// ---------------------------------------------------------------------------
// Policy breach (simulated through the pure coverage ladder)
// ---------------------------------------------------------------------------

/** Base-scenario requirement per entity and month with the strongest source (actual > plan > modeled); the ladder sums the entity rows itself. */
function baseRequirements(commodity: ProcCommodityId, from: string, to: string): ResolvedRequirement[] {
  const best = new Map<string, RequirementLine>()
  for (const r of listRequirements({ commodity, scenario: 'base', from, to })) {
    const key = `${r.entityId}|${r.month}`
    const cur = best.get(key)
    if (!cur || SOURCE_RANK[r.source] > SOURCE_RANK[cur.source]) best.set(key, r)
  }
  return [...best.values()].map((r) => ({ commodity, entityId: r.entityId, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90, sourceUsed: r.source, lineIds: [r.id] }))
}

type BookSubject = Extract<GovernanceSubject, { row: Contract | Hedge }>

function subjectMonths(s: BookSubject): string[] {
  return s.type === 'contract' ? [s.row.deliveryMonth] : protectedMonths(s.row)
}

/** The tonnes the rule judges: price-protected cover for the P10 cap and the band maximum, derivative cover for the hedge ceiling. */
const measureOf = (rule: CoverageBreach, cell: CoverageCell): number => (rule === 'hedge_ceiling' ? cell.derivativeT : cell.priceProtectedT)

function describeBreach(rule: CoverageBreach, cell: CoverageCell, commodity: ProcCommodityId, policy: ProcPolicy): string {
  switch (rule) {
    case 'p10_cap':
      return `p10_cap in ${cell.month}: price-protected ${pct(cell.pct.priceProtected)} of P50 vs P10 cap ${pct(cell.p10CapPct)}`
    case 'above_max':
      return `above_max in ${cell.month}: price-protected ${pct(cell.pct.priceProtected)} of P50 vs effective max ${pct(cell.effectiveMaxPct)}`
    case 'hedge_ceiling': {
      const ceiling = policy.hedgeCeilingPct[commodity]
      return `hedge_ceiling in ${cell.month}: derivatives ${pct(cell.pct.derivative)} of P50 vs the ${ceiling?.pct ?? '—'} % ceiling (${ceiling?.basis ?? 'policy'})`
    }
    case 'below_min':
      return `below_min in ${cell.month}: price-protected ${pct(cell.pct.priceProtected)} of P50 vs effective min ${pct(cell.effectiveMinPct)}`
  }
}

type Judgement = Pick<PolicyBreach, 'reasons' | 'unjudged'>

/**
 * The routing breaches standing in the subject's months once it counts as approved, kept only
 * where the subject raised the measure, and the months the ladder could not judge: a month before
 * the as-of month, one with no base requirement (every percentage is null there, so even the
 * hedge ceiling stays silent) or one beyond the policy bands (above_max alone is unjudged).
 */
function coverageReasons(s: BookSubject, policy: ProcPolicyVersion, asOf: string): Judgement {
  const commodity = s.commodity
  const asOfMonth = asOf.slice(0, 7)
  const reasons: string[] = []
  const unjudged: string[] = []
  const ahead: string[] = []
  for (const month of subjectMonths(s)) {
    if (monthsAhead(asOfMonth, month) >= 0) ahead.push(month)
    else unjudged.push(`coverage not judged in ${month}: the month is before the as-of month ${asOfMonth}`)
  }
  if (ahead.length === 0) return { reasons, unjudged }
  const base: Omit<CoverageInputs, 'contracts' | 'hedges'> = {
    asOf,
    commodity,
    requirements: baseRequirements(commodity, asOfMonth, ahead[ahead.length - 1]),
    fixations: listFixations(),
    inventory: listInventory({ commodity }),
    policy: policy.policy,
    policyVersion: policy.version,
    referenceUsdT: {},
    horizonMonths: monthsAhead(asOfMonth, ahead[ahead.length - 1]),
  }
  // A structure (a collar) is judged with every leg, as the ladder will count it once approved.
  const legs = s.type === 'hedge' ? structureLegs(s.row) : []
  const legIds = new Set(legs.map((l) => l.id))
  const contracts = listContracts({ commodity }).filter((c) => c.id !== s.id)
  const hedges = listHedges({ commodity }).filter((h) => h.id !== s.id && !legIds.has(h.id))
  const before = coverageLadder({ ...base, contracts, hedges })
  const after = coverageLadder({
    ...base,
    contracts: s.type === 'contract' ? [...contracts, { ...s.row, status: 'approved' }] : contracts,
    hedges: s.type === 'hedge' ? [...hedges, ...legs.map((l) => ({ ...l, status: 'approved' as const }))] : hedges,
  })
  for (const month of ahead) {
    const cell = after.cells.find((c) => c.month === month)
    const was = before.cells.find((c) => c.month === month)
    if (!cell) continue
    if (cell.status === 'no_requirement') {
      unjudged.push(`coverage not judged in ${month}: no base requirement for ${commodity} (seed or plan the month's requirement)`)
      continue
    }
    if (cell.band == null) unjudged.push(`above_max not judged in ${month}: no policy band ${cell.monthsAhead} months ahead`)
    for (const rule of ROUTING_BREACHES) {
      if (cell.breaches.includes(rule) && measureOf(rule, cell) > (was ? measureOf(rule, was) : 0) + 1e-9) reasons.push(describeBreach(rule, cell, commodity, policy.policy))
    }
  }
  return { reasons, unjudged }
}

/** BSP rule: an FX leg at or above the documentation threshold needs its supporting documents. */
function fxDocReasons(h: Hedge, policy: ProcPolicy): string[] {
  if (h.notionalUsd == null || h.notionalUsd < policy.fx.docThresholdUsd || h.docThresholdMet === true) return []
  return [`fx_doc_threshold: ${dollars(h.notionalUsd)} at or above the ${dollars(policy.fx.docThresholdUsd)} BSP documentation threshold without the supporting documents (docThresholdMet)`]
}

/**
 * Would approving the subject breach policy? Contracts and commodity hedges are simulated through
 * the pure coverage ladder on their own months (p10_cap, above_max, hedge_ceiling standing
 * afterwards that the subject made worse; a month the ladder cannot judge is listed in
 * `unjudged` with breach false); an FX leg carries no tonnes and is judged on the BSP rule only
 * (at or above the documentation threshold without documents breaches); a policy_exception is a
 * breach by construction; budgets and supplier awards never are. Cheap: one line, the subject's
 * months only. A malformed `asOf` is a ZodError.
 */
export function policyBreach(ref: SubjectRef, policy: ProcPolicyVersion, asOf: string = today()): PolicyBreach {
  const date = businessDate(asOf)
  const subject = loadSubject(ref)
  if (subject.type === 'policy_exception') {
    const rule = typeof subject.evidence.rule === 'string' ? ` (${subject.evidence.rule})` : ''
    return { breach: true, reasons: [`policy_exception: ${subject.id}${rule} asks to deviate from policy`], unjudged: [] }
  }
  if (subject.type !== 'contract' && subject.type !== 'hedge') return { breach: false, reasons: [], unjudged: [] }
  const judged: Judgement = subject.type === 'hedge' && isFxHedge(subject.row) ? { reasons: fxDocReasons(subject.row, policy.policy), unjudged: [] } : coverageReasons(subject, policy, date)
  return { breach: judged.reasons.length > 0, ...judged }
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

/** The persona sits at or above the required tier: by position in the ladder's chain, else by the hub's PERSONAS order. */
function rankOk(chain: readonly Persona[], persona: Persona, required: Persona): boolean {
  const ip = chain.indexOf(persona)
  const ir = chain.indexOf(required)
  return ip >= 0 && ir >= 0 ? ip >= ir : PERSONAS.indexOf(persona) >= PERSONAS.indexOf(required)
}

type Judged = Pick<Approval, 'ladder' | 'notionalPhp' | 'requiredTier' | 'makerPersona'>

/** The persona's limit on the approval's ladder covers the notional (null = unlimited; 0 = no authority). */
function limitCovers(a: Judged, persona: Persona, doa: DoaPolicy): boolean {
  const limit = doaLimitPhp(doa, a.ladder, persona)
  return limit === null || (limit > 0 && limit >= a.notionalPhp)
}

/** The hub's TransitionContext of a persona on an approval: maker-checker and `withinLimit` (limit covers the notional AND the persona ranks at or above requiredTier). */
export function contextFor(a: Judged & Partial<Pick<Approval, 'state' | 'decidedBy'>>, persona: Persona, doa: DoaPolicy): TransitionContext {
  return { ladder: a.ladder, isMaker: persona === a.makerPersona, isApprover: a.state === 'approved' && a.decidedBy === persona, withinLimit: limitCovers(a, persona, doa) && rankOk(doa.chains[a.ladder], persona, a.requiredTier) }
}

/** Escalation: the tier above the acting persona in the ladder's chain, never below the current tier; a breach always goes to breachRoutesTo. */
export function escalatedTier(a: Pick<Approval, 'ladder' | 'requiredTier' | 'policyBreach'>, persona: Persona, doa: DoaPolicy): Persona {
  if (a.policyBreach) return doa.breachRoutesTo
  const chain = doa.chains[a.ladder]
  const i = chain.indexOf(persona)
  const above = i < 0 ? chain[0] : chain[Math.min(i + 1, chain.length - 1)]
  return rankOk(chain, a.requiredTier, above) ? a.requiredTier : above
}

/** The policy the approval was judged against (its stored version), falling back to the current one. */
const policyFor = (a: Pick<Approval, 'policyVersion'>): ProcPolicy => policyVersion(a.policyVersion)?.policy ?? currentPolicy().policy

/** The persona performs the action on this ladder from 'submitted': the ladder is theirs, and only an escalation took the action away. */
const holdsAction = (persona: Persona, action: ProcAction, ladder: ApprovalLadder): boolean => TRANSITIONS.submitted.some((t) => t.action === action && (!t.ladders || t.ladders.includes(ladder)) && t.personas.includes(persona))

/** The human sentence behind a refused transition: the error message and the UI's blockedReason. */
function sentenceFor(code: TransitionErrorCode, a: Approval, persona: Persona, action: ProcAction, doa: DoaPolicy, fx?: GovernanceFx): string {
  switch (code) {
    case 'invalid_transition':
      return `${capitalize(action)} is not available from ${a.state}`
    case 'persona_not_allowed': {
      if (a.state === 'escalated' && holdsAction(persona, action, a.ladder)) return `Escalated — requires ${PERSONA_LABEL[a.requiredTier]}`
      const personas = new Set(TRANSITIONS[a.state].filter((t) => t.action === action && (!t.ladders || t.ladders.includes(a.ladder))).flatMap((t) => t.personas))
      return personas.size === 1 && personas.has('desk') ? `Only the desk can ${action}` : `${PERSONA_LABEL[persona]} cannot ${action} ${SUBJECT_PHRASE[a.ladder]}`
    }
    case 'maker_checker':
      return 'Approver must differ from the maker'
    case 'approver_cannot_execute':
      return `Approved by ${PERSONA_LABEL[persona]}: another derivative signatory (Treasury, CFO or Risk Committee) executes`
    case 'doa_exceeded': {
      if (a.policyBreach) return `Policy breach — requires ${PERSONA_LABEL[a.requiredTier]}`
      if (limitCovers(a, persona, doa)) return `Requires ${PERSONA_LABEL[a.requiredTier]}`
      const limit = doaLimitPhp(doa, a.ladder, persona) ?? 0
      const usd = usdEquivalent(limit, fx?.usdPhp ?? null)
      return `Exceeds the ${PERSONA_LABEL[persona]} ${a.ladder} limit of ${pesos(limit)}${usd == null ? '' : ` (≈ ${dollars(usd)})`} — requires ${PERSONA_LABEL[a.requiredTier]}`
    }
  }
}

function transitionError(code: TransitionErrorCode, a: Approval, persona: Persona, action: ProcAction, doa: DoaPolicy, fx: GovernanceFx): GovernanceError {
  const message = sentenceFor(code, a, persona, action, doa, fx)
  switch (code) {
    case 'invalid_transition':
      return new GovernanceError(409, code, message, { from: a.state, action })
    case 'persona_not_allowed':
      return new GovernanceError(403, code, message, { persona, ladder: a.ladder })
    case 'maker_checker':
    case 'approver_cannot_execute':
      return new GovernanceError(403, code, message)
    case 'doa_exceeded': {
      const limitPhp = doaLimitPhp(doa, a.ladder, persona)
      return new GovernanceError(403, code, message, { requiredTier: a.requiredTier, limitPhp, limitUsd: usdEquivalent(limitPhp, fx.usdPhp), ladder: a.ladder })
    }
  }
}

interface SideEffect {
  subjectType: ApprovalSubject
  subjectId: string
  from: string
  to: string
}

/** The hedge and every other leg of its structure (a collar's call and put), the subject first; the hedge alone when it has no structure. */
export function structureLegs(h: Hedge): Hedge[] {
  if (h.structureId == null) return [h]
  return [h, ...listHedges().filter((x) => x.structureId === h.structureId && x.id !== h.id)]
}

/** The subject's status must agree with the approval before it moves (a contract cancelled by hand cannot be executed). */
function expectSubjectStatus(a: Approval, action: ProcAction, status: string, allowed: readonly string[]): void {
  if (!allowed.includes(status)) throw new GovernanceError(409, 'invalid_transition', `${a.subjectType} ${a.subjectId} is ${status}; ${action} expects ${allowed.join(' or ')}`, { from: status, action })
}

/** Move the subject with the approval (one repo write, audited as the subject's own entity): submit/approve link approval_id, execute opens it (a hedge keeps its own executedVia), reject/withdraw return it to draft, supersede cancels it. */
function applySideEffect(a: Approval, action: ProcAction, persona: Persona, reason: string | null, at: string | undefined): SideEffect | null {
  const move = SUBJECT_MOVE[action]
  if (!move) return null
  const linked = action === 'submit' || action === 'approve'
  if (a.subjectType === 'contract') {
    const c = getContract(a.subjectId)
    if (!c) throw notFound('contract', a.subjectId)
    expectSubjectStatus(a, action, c.status, move.from)
    const approvalId = linked ? a.id : c.approvalId
    upsertContract({ ...c, status: move.to, approvalId })
    auditProc({ entity: 'contract', entityId: c.id, action, actorPersona: persona, reason, before: { status: c.status, approvalId: c.approvalId }, after: { status: move.to, approvalId }, context: { approvalId: a.id }, tag: c.tag, at })
    return { subjectType: 'contract', subjectId: c.id, from: c.status, to: move.to }
  }
  if (a.subjectType === 'hedge') {
    const h = getHedge(a.subjectId)
    if (!h) throw notFound('hedge', a.subjectId)
    // Every leg of a structure moves with the approval, or none does: each leg's status is checked before any is written.
    const legs = structureLegs(h)
    for (const leg of legs) expectSubjectStatus(a, action, leg.status, move.from)
    for (const leg of legs) {
      const approvalId = linked ? a.id : leg.approvalId
      upsertHedge({ ...leg, status: move.to, approvalId })
      auditProc({ entity: 'hedge', entityId: leg.id, action, actorPersona: persona, reason, before: { status: leg.status, approvalId: leg.approvalId }, after: { status: move.to, approvalId }, context: { approvalId: a.id, executedVia: leg.executedVia, ...(leg.structureId ? { structureId: leg.structureId } : {}) }, tag: leg.tag, at })
    }
    return { subjectType: 'hedge', subjectId: h.id, from: h.status, to: move.to }
  }
  return null
}

const snapshot = (a: Approval) => ({ state: a.state, requiredTier: a.requiredTier, decidedBy: a.decidedBy, decisionNote: a.decisionNote })

/** Run one transition inside the caller's transaction: check, move the subject, patch the approval, audit. */
function applyTransition(a: Approval, action: ProcAction, persona: Persona, body: TransitionBody, fx: GovernanceFx, policy: ProcPolicy, at: string | undefined): Approval {
  const check = checkTransition(a.state, action, persona, contextFor(a, persona, policy.doa))
  if (!check.ok) throw transitionError(check.error, a, persona, action, policy.doa, fx)
  const patch: ApprovalPatch = { state: check.transition.to }
  if (action === 'approve' || action === 'reject') {
    patch.decidedBy = persona
    patch.decisionNote = body.reason
  } else if (body.reason != null && (action === 'withdraw' || action === 'supersede')) {
    patch.decisionNote = body.reason
  }
  if (action === 'escalate') patch.requiredTier = escalatedTier(a, persona, policy.doa)
  const sideEffect = applySideEffect(a, action, persona, body.reason, at)
  const after = updateApproval(a.id, patch)
  auditProc({
    entity: 'approval',
    entityId: String(a.id),
    action,
    actorPersona: persona,
    actorNote: body.actorNote ?? null,
    reason: body.reason,
    before: snapshot(a),
    after: snapshot(after),
    context: { subjectType: a.subjectType, subjectId: a.subjectId, ladder: a.ladder, limitPhp: doaLimitPhp(policy.doa, a.ladder, persona), sideEffect },
    tag: a.tag,
    at,
  })
  return after
}

/**
 * Create an approval for a draft subject and submit it in one transaction: the maker is the
 * persona, requiredTier comes from the notional, the ladder and a simulated policy breach under
 * the current policy version; the evidence is merged with the notional, its price and FX sources
 * and the breach reasons; 'create' and 'submit' are audited and the subject moves to 'submitted'
 * with its approval_id. Only the desk may submit (hub TRANSITIONS.draft); a subject that is not
 * a draft, or that already has an open approval, is a 409; a malformed `opts.asOf` is a ZodError.
 * The approval carries the subject's tag, or `opts.tag` for a budget or policy exception.
 */
export function submit(input: ApprovalCreateInput, persona: Persona, fx: GovernanceFx, opts: GovernanceOptions = {}): Approval {
  ensureProcurement()
  const asOf = businessDate(opts.asOf ?? today())
  const ladder = ladderForSubject(input.subjectType)
  const probe = checkTransition('draft', 'submit', persona, { ladder, isMaker: true, withinLimit: true })
  if (!probe.ok) throw new GovernanceError(403, 'persona_not_allowed', `Only the desk can submit (X-Persona ${persona})`, { persona, ladder })
  const evidence = input.evidence ?? {}
  return withTransaction(() => {
    const subject = loadSubject({ subjectType: input.subjectType, subjectId: input.subjectId, evidence })
    if ((subject.type === 'contract' || subject.type === 'hedge') && subject.row.status !== 'draft') {
      throw new GovernanceError(409, 'invalid_transition', `${subject.type} ${subject.id} is ${subject.row.status}, not draft`, { from: subject.row.status, action: 'submit' })
    }
    // A structure (a collar) is governed as one unit through its bought leg: the sold leg is never a subject of its own.
    if (subject.type === 'hedge' && subject.row.structureId != null && subject.row.side === 'sell') {
      const lead = structureLegs(subject.row).find((l) => l.side === 'buy')
      throw new GovernanceError(409, 'invalid_transition', `hedge ${subject.id} is the sold leg of ${subject.row.structureKind ?? 'structure'} ${subject.row.structureId}: submit the structure by its bought leg${lead ? ` ${lead.id}` : ''}`, { from: subject.row.status, action: 'submit' })
    }
    const open = listApprovals({ subjectType: input.subjectType, subjectId: input.subjectId }).find((x) => !TERMINAL_STATES.includes(x.state))
    if (open) throw new GovernanceError(409, 'invalid_transition', `approval #${open.id} (${open.state}) is already open for ${input.subjectType} ${input.subjectId}`, { from: open.state, action: 'submit' })
    const n = notionalOf(subject, fx, asOf)
    const current = currentPolicy()
    const breach = policyBreach({ subjectType: input.subjectType, subjectId: input.subjectId, evidence }, current, asOf)
    const tier = requiredTier(n.notionalPhp, n.ladder, breach.breach, current.policy.doa)
    const tag: ProcTag = subject.tag === 'DEMO' ? 'DEMO' : (opts.tag ?? subject.tag)
    const draft = createApproval({
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      commodity: n.commodity,
      ladder: n.ladder,
      notionalPhp: n.notionalPhp,
      notionalUsd: n.notionalUsd,
      volumeT: n.volumeT,
      windowStart: n.windowStart,
      windowEnd: n.windowEnd,
      state: 'draft',
      requiredTier: tier,
      makerPersona: persona,
      decidedBy: null,
      decisionNote: null,
      policyVersion: current.version,
      policyBreach: breach.breach,
      evidence: {
        ...evidence,
        ...(input.note ? { note: input.note } : {}),
        notional: { notionalPhp: n.notionalPhp, notionalUsd: n.notionalUsd, volumeT: n.volumeT, priceSource: n.priceSource, fxSource: n.fxSource, asOf },
        policyBreachReasons: breach.reasons,
        policyUnjudged: breach.unjudged,
        requestedBy: persona,
      },
      tag,
      createdAt: opts.at,
    })
    auditProc({
      entity: 'approval',
      entityId: String(draft.id),
      action: 'create',
      actorPersona: persona,
      reason: input.note ?? null,
      before: null,
      after: { state: 'draft', notionalPhp: n.notionalPhp, requiredTier: tier, policyVersion: current.version, policyBreach: breach.breach },
      context: { subjectType: input.subjectType, subjectId: input.subjectId, priceSource: n.priceSource, fxSource: n.fxSource },
      tag: draft.tag,
      at: opts.at,
    })
    return applyTransition(draft, 'submit', persona, { reason: input.note ?? null }, fx, current.policy, opts.at)
  })
}

/**
 * Apply an action to an approval as a persona: the hub's checkTransition decides (409
 * invalid_transition, 403 persona_not_allowed / maker_checker / doa_exceeded with the limit and
 * its USD equivalent), then the subject's status, the approval and the audit rows change in one
 * transaction. approve/reject record decidedBy and the reason; escalate raises requiredTier.
 */
export function transition(id: number, action: ProcAction, persona: Persona, body: TransitionBody, fx: GovernanceFx, opts: Pick<GovernanceOptions, 'at'> = {}): Approval {
  ensureProcurement()
  return withTransaction(() => {
    const a = getApproval(id)
    if (!a) throw notFound('approval', String(id))
    return applyTransition(a, action, persona, body, fx, policyFor(a), opts.at)
  })
}

/**
 * The persona's verdict on every action of the approval, over the context transition() uses: the
 * allowed actions in PROC_ACTIONS order and, for each other action, the sentence the UI shows
 * (with the USD equivalent of a limit when `fx` carries a rate). A UI hint: the server re-checks.
 */
export function actionsFor(a: Approval, persona: Persona, fx?: GovernanceFx): { allowed: ProcAction[]; blocked: Partial<Record<ProcAction, string>> } {
  const doa = policyFor(a).doa
  const ctx = contextFor(a, persona, doa)
  const allowed: ProcAction[] = []
  const blocked: Partial<Record<ProcAction, string>> = {}
  for (const action of PROC_ACTIONS) {
    const check = checkTransition(a.state, action, persona, ctx)
    if (check.ok) allowed.push(action)
    else blocked[action] = sentenceFor(check.error, a, persona, action, doa, fx)
  }
  return { allowed, blocked }
}

/** Actions the persona may perform on the approval now (`fx` only shapes the sentences of actionsFor; accepted here so the brief's three-argument call compiles). */
export function allowedActionsFor(a: Approval, persona: Persona, fx?: GovernanceFx): ProcAction[] {
  return actionsFor(a, persona, fx).allowed
}

/** Why the persona cannot perform the action on the approval, as the sentence the UI shows; null when allowed. */
export function blockedReasonFor(a: Approval, persona: Persona, action: ProcAction, fx?: GovernanceFx): string | null {
  return actionsFor(a, persona, fx).blocked[action] ?? null
}

/**
 * Advice on an approval (POST /approvals/:id/advice): a persona without authority on the ladder — the
 * Head of Procurement on a derivative — records a stance and a note while the decision is open. The
 * approval never moves; the advice is stored and mirrored in the audit log. 404 without the approval;
 * 403 persona_not_allowed for a persona that may not advise on the ladder; 409 invalid_transition once
 * the decision is closed (approved, rejected, executed…).
 */
export function advise(id: number, persona: Persona, body: { stance: AdviceStance; note: string }, opts: Pick<GovernanceOptions, 'at'> = {}): Advice {
  ensureProcurement()
  const a = getApproval(id)
  if (!a) throw notFound('approval', String(id))
  if (!ADVISORS[a.ladder].includes(persona)) {
    throw new GovernanceError(403, 'persona_not_allowed', `${PERSONA_LABEL[persona]} does not advise on ${SUBJECT_PHRASE[a.ladder]}${ADVISORS[a.ladder].length ? ` (advice comes from ${ADVISORS[a.ladder].map((p) => PERSONA_LABEL[p]).join(', ')})` : ''}`, { persona, ladder: a.ladder })
  }
  if (!canAdvise(persona, a.ladder, a.state)) throw new GovernanceError(409, 'invalid_transition', `Advice is taken while the decision is open (submitted or escalated); approval #${a.id} is ${a.state}`, { from: a.state, action: 'advise' })
  return insertAdvice({ approvalId: a.id, persona, stance: body.stance, note: body.note, tag: a.tag }, opts.at)
}

/** GET /persona: the asserted persona, its limits per ladder and the actions it could take per state (within limit, not the maker, either ladder); never authenticated. */
export function personaResponse(persona: Persona, policy: ProcPolicy): PersonaResponse {
  const ladders: ApprovalLadder[] = ['physical', 'derivative']
  const actions = Object.fromEntries(
    PROC_STATES.map((state) => {
      const acts = ladders.flatMap((ladder) => allowedActions(state, persona, { ladder, isMaker: false, withinLimit: true }).map((t) => t.action))
      return [state, PROC_ACTIONS.filter((x) => acts.includes(x))]
    }),
  ) as Record<ProcState, ProcAction[]>
  return {
    persona,
    authenticated: false,
    note: `Demo persona asserted by the X-Persona header, not authenticated. ${policy.doa.note}`,
    limitsPhp: { physical: doaLimitPhp(policy.doa, 'physical', persona), derivative: doaLimitPhp(policy.doa, 'derivative', persona) },
    actions,
  }
}
