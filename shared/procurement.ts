// Commodity Procurement domain contracts, shared by the server (../../shared/procurement.js),
// the Python export layer and the client (@shared/procurement). This file is the frozen
// contract of ComProcMaster.md §3.4c: the commodity vocabulary (requirement lines), business
// units, units and lot sizes, governance (personas, transitions, delegation of authority), the
// policy with its defaults, the requirement / book / landed-cost / coverage / risk / decision
// types, the forecast method and metric registries, the zod schemas of every request body and
// the API response shapes of the domain endpoints. Pure formulas live in shared/procurement/*.ts;
// the page view models in shared/procurement-views.ts. Nobody redefines an id declared here.
//
// Every modeled figure carries a `Derivation` (formula, anchored inputs, sources, tier A/B/C) so
// the UI can show where a number comes from and the client can replace it (`override`).
import { z } from 'zod'
import type { Provenance } from './api.js'
import { UNIVERSE, futuresProduct, assetOfRoot, type AssetId } from './universe.js'

// ---------------------------------------------------------------------------
// Commodities: the requirement lines a food and beverage group buys. A line maps to the
// exchange asset (shared/universe.ts) used for prices and hedges; several lines can share
// one asset (milling and feed wheat on ZW) and some assets are a world reference only.
// ---------------------------------------------------------------------------

export const PROC_COMMODITY_IDS = ['corn', 'feed_wheat', 'milling_wheat', 'soymeal', 'malt', 'sugar', 'molasses', 'ethanol'] as const
export type ProcCommodityId = (typeof PROC_COMMODITY_IDS)[number]

/**
 * How the line is priced. `futures`: exchange future + basis. `contract`: supplier contract
 * price (malt). `regulated`: domestic regulated market (SRA sugar, molasses), the exchange is
 * a world reference only. `none`: no free reference price at all (bought-in ethanol).
 */
export type PriceBasis = 'futures' | 'contract' | 'regulated' | 'none'
export const PRICE_BASIS_LABEL: Record<PriceBasis, string> = {
  futures: 'Futures + basis',
  contract: 'Contract price',
  regulated: 'Regulated (SRA)',
  none: 'No reference price',
}

export interface ProcCommoditySpec {
  id: ProcCommodityId
  label: string
  short: string
  /** Hedge / benchmark asset in the universe (prices, curve, COT, ML). */
  asset: AssetId
  /** A liquid listed future exists for the line (derivative cover is possible). */
  hedgeable: boolean
  priceBasis: PriceBasis
  /** Philippine tariff heading (AHTN). */
  hsCode: string
  /** Import VAT exempt by default (NIRC s.109); overridable per landed-cost params row. */
  defaultVatExempt: boolean
  vatNote?: string
  /** Part of the feed-energy pool (corn-equivalent substitution with feed wheat). */
  feedEnergyPool: boolean
  /** Sub-line of another line (molasses and ethanol under sugar). */
  subLineOf?: ProcCommodityId
  /** Why the asset is only a proxy, shown as a chip wherever the asset's price is used. */
  hedgeNote?: string
}

export const PROC_COMMODITIES: Record<ProcCommodityId, ProcCommoditySpec> = {
  corn: { id: 'corn', label: 'Yellow corn', short: 'Corn', asset: 'corn', hedgeable: true, priceBasis: 'futures', hsCode: '1005.90', defaultVatExempt: true, feedEnergyPool: true },
  feed_wheat: {
    id: 'feed_wheat',
    label: 'Feed wheat',
    short: 'Feed wheat',
    asset: 'wheat',
    hedgeable: true,
    priceBasis: 'futures',
    hsCode: '1001.99.99',
    defaultVatExempt: true,
    feedEnergyPool: true,
    hedgeNote: 'CBOT ZW is a directional proxy; Australian feed wheat has no liquid futures',
  },
  milling_wheat: {
    id: 'milling_wheat',
    label: 'Milling wheat',
    short: 'Milling wheat',
    asset: 'wheat',
    hedgeable: true,
    priceBasis: 'futures',
    hsCode: '1001.99.19',
    defaultVatExempt: true,
    feedEnergyPool: false,
    hedgeNote: 'Priced off CBOT SRW (ZW) with a KC HRW (KE) strip and a modeled HRW–SRW basis',
  },
  soymeal: {
    id: 'soymeal',
    label: 'Soybean meal',
    short: 'SBM',
    asset: 'soymeal',
    hedgeable: true,
    priceBasis: 'futures',
    hsCode: '2304.00',
    defaultVatExempt: true,
    vatNote: 'Exempt under NIRC s.109(1)(B); contested by RMC 55-2014 (FDA certificate) — escalate to SMC tax',
    feedEnergyPool: false,
  },
  malt: {
    id: 'malt',
    label: 'Barley malt',
    short: 'Malt',
    asset: 'barley',
    hedgeable: false,
    priceBasis: 'contract',
    hsCode: '1107.10',
    defaultVatExempt: false,
    feedEnergyPool: false,
    hedgeNote: 'No listed futures; the barley series is US feed barley (IMF via FRED), never a malt price',
  },
  sugar: {
    id: 'sugar',
    label: 'Sugar (domestic, SRA-regulated)',
    short: 'Sugar',
    asset: 'sugar',
    hedgeable: false,
    priceBasis: 'regulated',
    hsCode: '1701',
    defaultVatExempt: false,
    vatNote: 'Refined sugar 12%; raw cane sugar exempt (original state)',
    feedEnergyPool: false,
    hedgeNote: 'ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
  },
  molasses: {
    id: 'molasses',
    label: 'Molasses (Ginebra)',
    short: 'Molasses',
    asset: 'sugar',
    hedgeable: false,
    priceBasis: 'regulated',
    hsCode: '1703',
    defaultVatExempt: true,
    feedEnergyPool: false,
    subLineOf: 'sugar',
    hedgeNote: 'Sub-line of sugar; no free price series',
  },
  ethanol: {
    id: 'ethanol',
    label: 'Ethanol (bought-in, Ginebra)',
    short: 'Ethanol',
    asset: 'sugar',
    hedgeable: false,
    priceBasis: 'none',
    hsCode: '2207.10',
    defaultVatExempt: false,
    vatNote: 'Ethyl alcohol: 12% VAT; the spirits excise applies downstream, not to the input',
    feedEnergyPool: false,
    subLineOf: 'sugar',
    hedgeNote: 'No free price series and no listed reference: explicit empty state',
  },
}

/** Requirement lines per asset, in display order (milling before feed wheat; sugar before its sub-lines). */
const ASSET_LINES: Partial<Record<AssetId, ProcCommodityId[]>> = {
  corn: ['corn'],
  wheat: ['milling_wheat', 'feed_wheat'],
  soymeal: ['soymeal'],
  sugar: ['sugar', 'molasses', 'ethanol'],
  barley: ['malt'],
}

/** The requirement lines priced off an asset; a fund asset has none. */
export function commoditiesForAsset(asset: AssetId): ProcCommodityId[] {
  return [...(ASSET_LINES[asset] ?? [])]
}

export function isProcCommodity(x: unknown): x is ProcCommodityId {
  return typeof x === 'string' && (PROC_COMMODITY_IDS as readonly string[]).includes(x)
}

/** Assets that own at least one requirement line, in universe order. */
export const PROC_ASSETS: readonly AssetId[] = (Object.keys(ASSET_LINES) as AssetId[]).filter((a) => (ASSET_LINES[a] ?? []).length > 0)

export function isProcAsset(a: AssetId): boolean {
  return (ASSET_LINES[a] ?? []).length > 0
}

// ---------------------------------------------------------------------------
// Business units (the group's buying entities)
// ---------------------------------------------------------------------------

export const BUSINESS_UNIT_IDS = ['smb', 'bmeg', 'magnolia', 'monterey', 'purefoods', 'smmi', 'gsmi'] as const
export type BusinessUnitId = (typeof BUSINESS_UNIT_IDS)[number]

export interface BusinessUnit {
  id: BusinessUnitId
  label: string
  short: string
  segment: 'beer' | 'spirits' | 'food'
  /** Import VAT is creditable against VAT-able output; false when the output is VAT-exempt (finished feeds). */
  vatCreditable: boolean
  /** Lines the unit buys (requirement model and demo seed). */
  buys: ProcCommodityId[]
  note: string | null
}

export const BUSINESS_UNITS: BusinessUnit[] = [
  { id: 'smb', label: 'San Miguel Brewery', short: 'SMB', segment: 'beer', vatCreditable: true, buys: ['malt', 'corn', 'sugar'], note: null },
  {
    id: 'bmeg',
    label: 'B-MEG Feeds',
    short: 'B-MEG',
    segment: 'food',
    vatCreditable: false,
    buys: ['corn', 'feed_wheat', 'soymeal'],
    note: 'Finished feeds are VAT-exempt output (s.109(1)(B)), so import VAT is a real cost',
  },
  { id: 'magnolia', label: 'Magnolia (poultry, dairy)', short: 'Magnolia', segment: 'food', vatCreditable: true, buys: ['corn', 'feed_wheat', 'soymeal'], note: 'Captive feed through B-MEG' },
  { id: 'monterey', label: 'Monterey (hogs)', short: 'Monterey', segment: 'food', vatCreditable: true, buys: ['corn', 'feed_wheat', 'soymeal'], note: 'Captive feed through B-MEG' },
  { id: 'purefoods', label: 'Purefoods (processed meats)', short: 'Purefoods', segment: 'food', vatCreditable: true, buys: ['sugar'], note: null },
  { id: 'smmi', label: 'San Miguel Mills (flour)', short: 'SMMI', segment: 'food', vatCreditable: true, buys: ['milling_wheat'], note: null },
  { id: 'gsmi', label: 'Ginebra San Miguel (spirits)', short: 'GSMI', segment: 'spirits', vatCreditable: true, buys: ['molasses', 'ethanol', 'sugar'], note: null },
]

export const BUSINESS_UNIT_LABEL: Record<BusinessUnitId, string> = Object.fromEntries(BUSINESS_UNITS.map((b) => [b.id, b.label])) as Record<BusinessUnitId, string>

export function businessUnit(id: BusinessUnitId): BusinessUnit {
  return BUSINESS_UNITS.find((b) => b.id === id)!
}

// ---------------------------------------------------------------------------
// Units, months, lots
// ---------------------------------------------------------------------------

/** Delivery / requirement month: YYYY-MM. */
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isMonth(x: unknown): x is string {
  return typeof x === 'string' && MONTH_RE.test(x)
}

/** True for a real calendar date in ISO shape: ISO_DATE_RE alone lets '2026-13-01' and '2026-02-30' through. */
export function isCalendarDate(d: string): boolean {
  if (!ISO_DATE_RE.test(d)) return false
  const t = Date.parse(`${d}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d
}

/** The month of an ISO date ('2026-11-08' → '2026-11'). */
export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7)
}

/** Whole months from `asOfMonth` to `month` (negative when `month` is earlier). */
export function monthsAhead(asOfMonth: string, month: string): number {
  const [ay, am] = asOfMonth.slice(0, 7).split('-').map(Number)
  const [y, m] = month.slice(0, 7).split('-').map(Number)
  return (y - ay) * 12 + (m - am)
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.slice(0, 7).split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  const yy = Math.floor(t / 12)
  const mm = (t % 12) + 1
  return `${yy}-${String(mm).padStart(2, '0')}`
}

/** Last calendar day of a month as an ISO date ('2027-02' → '2027-02-28'). */
export function monthEnd(month: string): string {
  const [y, m] = month.slice(0, 7).split('-').map(Number)
  return `${month.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** Months from `from` (inclusive) for `count` months. */
export function monthRange(from: string, count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addMonths(from, i))
}

/**
 * Roots the book may hedge with. The commodity roots are universe futures (ZC, ZW, ZM, SB)
 * plus KC HRW wheat (KE), which is deliberately NOT a universe product (it would read as a
 * sizing mirror of ZW); USDPHP is the FX leg (forwards, NDFs, options on a USD notional).
 */
export const HEDGE_ROOTS = ['ZC', 'ZW', 'KE', 'ZM', 'SB', 'USDPHP'] as const
export type HedgeRoot = (typeof HEDGE_ROOTS)[number]

export interface HedgeRootSpec {
  root: HedgeRoot
  label: string
  kind: 'commodity' | 'fx'
  /** Asset whose tonne factor and unit the root inherits (null for FX). */
  asset: AssetId | null
  /** Units of the underlying per lot (bu, st, lb); 1 USD for the FX leg. */
  contractSize: number
  /** Dollars per 1.00 move in the quoted unit (universe `pointValue`); 1 for the FX leg (per USD notional). */
  pointValue: number
  /** Listed contract months (1–12) of a commodity root (the universe product's cycle; KE declares its own); empty for the FX leg, whose forwards have no listed cycle. */
  activeMonths: number[]
  unitLabel: string
  yahoo: string | null
  note: string | null
}

const universeRoot = (root: 'ZC' | 'ZW' | 'ZM' | 'SB', label: string, note: string | null): HedgeRootSpec => {
  const f = futuresProduct(root)!
  const asset = assetOfRoot(root)!
  return { root, label, kind: 'commodity', asset, contractSize: f.contractSize, pointValue: f.pointValue, activeMonths: [...f.activeMonths], unitLabel: UNIVERSE[asset].unitLabel, yahoo: f.yahoo, note }
}

export const HEDGE_ROOT_SPECS: Record<HedgeRoot, HedgeRootSpec> = {
  ZC: universeRoot('ZC', 'CBOT Corn', null),
  ZW: universeRoot('ZW', 'CBOT SRW Wheat', null),
  KE: { root: 'KE', label: 'KC HRW Wheat', kind: 'commodity', asset: 'wheat', contractSize: 5000, pointValue: 50, activeMonths: [3, 5, 7, 9, 12], unitLabel: '¢/bu', yahoo: 'KE=F', note: 'History-only symbol in the universe; sized like ZW (5,000 bu)' },
  ZM: universeRoot('ZM', 'CBOT Soybean Meal', null),
  SB: universeRoot('SB', 'ICE Sugar No. 11', 'World reference only for SRA-regulated sugar'),
  USDPHP: { root: 'USDPHP', label: 'USD/PHP', kind: 'fx', asset: null, contractSize: 1, pointValue: 1, activeMonths: [], unitLabel: '₱/$', yahoo: 'PHP=X', note: 'FX leg: notional in USD; executed through group treasury' },
}

export function isHedgeRoot(x: unknown): x is HedgeRoot {
  return typeof x === 'string' && (HEDGE_ROOTS as readonly string[]).includes(x)
}

/**
 * Metric tonnes per lot of a commodity root: ZC 127.0, ZW/KE 136.08, ZM 90.72, SB 50.80. The
 * universe `tonneFactor` converts a QUOTE to USD/t (¢/bu × 0.393683 for corn), so for a
 * cents-quoted product tonnes per unit = 1 / (tonneFactor × 100). Throws for the FX leg and
 * unknown roots: a lot size is never a data state.
 */
export function lotTonnes(root: string): number {
  if (!isHedgeRoot(root)) throw new Error(`Unknown hedge root ${root}`)
  const spec = HEDGE_ROOT_SPECS[root]
  if (spec.kind !== 'commodity' || spec.asset == null) throw new Error(`${root} is an FX leg: no tonnes per lot`)
  const factor = UNIVERSE[spec.asset].tonneFactor
  if (factor == null) throw new Error(`${spec.asset} has no tonne factor`)
  return spec.contractSize / (factor * (spec.unitLabel.startsWith('¢') ? 100 : 1))
}

/** Coverage horizon buckets (months ahead of the as-of month). */
export const HORIZON_BUCKETS = [
  { key: 'M0-2', from: 0, to: 2 },
  { key: 'M3-4', from: 3, to: 4 },
  { key: 'M5-6', from: 5, to: 6 },
  { key: 'M7-9', from: 7, to: 9 },
  { key: 'M10-12', from: 10, to: 12 },
  { key: 'M13-18', from: 13, to: 18 },
  { key: 'M19-24', from: 19, to: 24 },
] as const
export type BucketKey = (typeof HORIZON_BUCKETS)[number]['key']
export const BUCKET_KEYS: readonly BucketKey[] = HORIZON_BUCKETS.map((b) => b.key)

/** Bucket of a months-ahead distance; null before the as-of month or beyond 24 months. */
export function bucketFor(ahead: number): BucketKey | null {
  if (!Number.isFinite(ahead)) return null
  const b = HORIZON_BUCKETS.find((x) => ahead >= x.from && ahead <= x.to)
  return b ? b.key : null
}

// ---------------------------------------------------------------------------
// Governance: personas, approval states, transitions, delegation of authority
// ---------------------------------------------------------------------------

/**
 * Demo personas (client-asserted `X-Persona` header, never authenticated). Treasury approves
 * and executes derivatives and FX, because the group hedges "through SMC" treasury; the desk
 * executes physical purchases.
 */
export const PERSONAS = ['desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee'] as const
export type Persona = (typeof PERSONAS)[number]
export const PERSONA_LABEL: Record<Persona, string> = {
  desk: 'Desk (buyer)',
  head_procurement: 'Head of Procurement',
  treasury: 'Treasury',
  cfo: 'CFO',
  risk_committee: 'Risk Committee',
}
export const PERSONA_SHORT: Record<Persona, string> = { desk: 'Desk', head_procurement: 'Head', treasury: 'Treasury', cfo: 'CFO', risk_committee: 'Risk Cttee' }
export const DEFAULT_PERSONA: Persona = 'desk'

export function isPersona(x: unknown): x is Persona {
  return typeof x === 'string' && (PERSONAS as readonly string[]).includes(x)
}

/** Who wrote an audit row: a persona, the admin PIN holder or a job. */
export type Actor = Persona | 'admin' | 'system'

export const PROC_STATES = ['draft', 'submitted', 'escalated', 'approved', 'rejected', 'withdrawn', 'executed', 'superseded'] as const
export type ProcState = (typeof PROC_STATES)[number]
export const PROC_ACTIONS = ['submit', 'approve', 'reject', 'escalate', 'withdraw', 'execute', 'supersede'] as const
export type ProcAction = (typeof PROC_ACTIONS)[number]
export const TERMINAL_STATES: readonly ProcState[] = ['rejected', 'withdrawn', 'executed', 'superseded']

export const APPROVAL_SUBJECTS = ['contract', 'hedge', 'budget', 'supplier_award', 'policy_exception'] as const
export type ApprovalSubject = (typeof APPROVAL_SUBJECTS)[number]

/** Two delegation-of-authority ladders: physical purchases vs derivatives and FX. */
export type ApprovalLadder = 'physical' | 'derivative'
export const LADDER_LABEL: Record<ApprovalLadder, string> = { physical: 'Physical procurement authority', derivative: 'Derivative and FX authority' }

export function ladderForSubject(subject: ApprovalSubject): ApprovalLadder {
  return subject === 'hedge' ? 'derivative' : 'physical'
}

export interface Transition {
  action: ProcAction
  to: ProcState
  personas: Persona[]
  /** Ladders the transition applies to (both when omitted). */
  ladders?: ApprovalLadder[]
  /** The persona's limit on the subject's ladder must cover the notional (else `doa_exceeded`). */
  requiresWithinLimit?: boolean
  /** Maker-checker: the actor must differ from the maker. */
  requiresNotMaker?: boolean
  /** Four-eyes on execution: the actor must differ from the persona that approved (decidedBy). */
  requiresNotApprover?: boolean
}

export const TRANSITIONS: Record<ProcState, Transition[]> = {
  draft: [
    { action: 'submit', to: 'submitted', personas: ['desk'] },
    { action: 'withdraw', to: 'withdrawn', personas: ['desk'] },
  ],
  submitted: [
    { action: 'approve', to: 'approved', personas: ['head_procurement', 'cfo', 'risk_committee'], ladders: ['physical'], requiresWithinLimit: true, requiresNotMaker: true },
    { action: 'approve', to: 'approved', personas: ['treasury', 'cfo', 'risk_committee'], ladders: ['derivative'], requiresWithinLimit: true, requiresNotMaker: true },
    { action: 'reject', to: 'rejected', personas: ['head_procurement', 'cfo', 'risk_committee'], ladders: ['physical'], requiresNotMaker: true },
    { action: 'reject', to: 'rejected', personas: ['treasury', 'cfo', 'risk_committee'], ladders: ['derivative'], requiresNotMaker: true },
    { action: 'escalate', to: 'escalated', personas: ['head_procurement', 'cfo'], ladders: ['physical'] },
    { action: 'escalate', to: 'escalated', personas: ['treasury', 'cfo'], ladders: ['derivative'] },
    { action: 'withdraw', to: 'withdrawn', personas: ['desk'] },
  ],
  escalated: [
    { action: 'approve', to: 'approved', personas: ['cfo', 'risk_committee'], requiresWithinLimit: true, requiresNotMaker: true },
    { action: 'reject', to: 'rejected', personas: ['cfo', 'risk_committee'], requiresNotMaker: true },
    { action: 'escalate', to: 'escalated', personas: ['cfo'] },
    { action: 'withdraw', to: 'withdrawn', personas: ['desk'] },
  ],
  approved: [
    { action: 'execute', to: 'executed', personas: ['desk'], ladders: ['physical'] },
    // A derivative is executed by Treasury, the CFO or the Risk Committee, never by the persona that approved it.
    { action: 'execute', to: 'executed', personas: ['treasury', 'cfo', 'risk_committee'], ladders: ['derivative'], requiresNotApprover: true },
    { action: 'supersede', to: 'superseded', personas: ['head_procurement', 'cfo'], ladders: ['physical'] },
    { action: 'supersede', to: 'superseded', personas: ['treasury', 'cfo'], ladders: ['derivative'] },
  ],
  rejected: [],
  withdrawn: [],
  executed: [],
  superseded: [],
}

/**
 * Delegation of authority, PHP-denominated (the group reports in pesos; the USD equivalent is
 * shown beside it). A limit of 0 is "no authority on this ladder", null is unlimited. Illustrative
 * values, flagged as a proposal in the UI until calibrated with the client.
 */
export interface DoaPolicy {
  currency: 'PHP'
  physicalPhp: Record<Persona, number | null>
  derivativePhp: Record<Persona, number | null>
  /** Approval order per ladder (the lowest tier whose limit covers the notional decides). */
  chains: Record<ApprovalLadder, Persona[]>
  /** A policy breach always routes here regardless of size. */
  breachRoutesTo: Persona
  note: string
}

export const DEFAULT_DOA: DoaPolicy = {
  currency: 'PHP',
  physicalPhp: { desk: 0, head_procurement: 320_000_000, treasury: 0, cfo: 1_600_000_000, risk_committee: null },
  derivativePhp: { desk: 0, head_procurement: 0, treasury: 320_000_000, cfo: 1_600_000_000, risk_committee: null },
  chains: { physical: ['head_procurement', 'cfo', 'risk_committee'], derivative: ['treasury', 'cfo', 'risk_committee'] },
  breachRoutesTo: 'risk_committee',
  note: 'Illustrative limits (≈ $5 M and $25 M at the 63.65 budget rate); calibrate with the client. Derivatives and FX are executed through group treasury.',
}

export function doaLimitPhp(doa: DoaPolicy, ladder: ApprovalLadder, persona: Persona): number | null {
  return (ladder === 'physical' ? doa.physicalPhp : doa.derivativePhp)[persona]
}

/** USD equivalent of a peso amount at the given USD/PHP rate (null when the rate is unknown). */
export function usdEquivalent(php: number | null, usdPhp: number | null): number | null {
  return php == null || usdPhp == null || usdPhp <= 0 ? null : php / usdPhp
}

/**
 * Lowest tier in the ladder's chain whose limit is unlimited or covers the notional; a policy
 * breach routes to `breachRoutesTo`; a notional above every limit lands on the last tier.
 */
export function requiredTier(notionalPhp: number, ladder: ApprovalLadder, policyBreach: boolean, doa: DoaPolicy = DEFAULT_DOA): Persona {
  if (policyBreach) return doa.breachRoutesTo
  const chain = doa.chains[ladder]
  for (const p of chain) {
    const limit = doaLimitPhp(doa, ladder, p)
    if (limit === null || (limit > 0 && limit >= notionalPhp)) return p
  }
  return chain[chain.length - 1]
}

export interface TransitionContext {
  ladder: ApprovalLadder
  /** The acting persona made the item (maker-checker). */
  isMaker: boolean
  /** The acting persona's limit on the ladder covers the notional (or the item is not sized). */
  withinLimit: boolean
  /** The acting persona approved the item (four-eyes on execution); false when omitted. */
  isApprover?: boolean
}

/** Transitions a persona may perform from a state, given the subject's ladder and the maker/limit facts. */
export function allowedActions(state: ProcState, persona: Persona, ctx: TransitionContext): Transition[] {
  return TRANSITIONS[state].filter(
    (t) =>
      t.personas.includes(persona) &&
      (!t.ladders || t.ladders.includes(ctx.ladder)) &&
      (!t.requiresNotMaker || !ctx.isMaker) &&
      (!t.requiresNotApprover || !ctx.isApprover) &&
      (!t.requiresWithinLimit || ctx.withinLimit),
  )
}

/** Error codes of the procurement API (besides zod 400s, 401 admin_required and 403 module_disabled). */
export const PROC_ERROR_CODES = ['invalid_transition', 'persona_not_allowed', 'maker_checker', 'approver_cannot_execute', 'doa_exceeded', 'invalid_persona', 'no_reference_price'] as const
export type ProcErrorCode = (typeof PROC_ERROR_CODES)[number]
export type TransitionErrorCode = Extract<ProcErrorCode, 'invalid_transition' | 'persona_not_allowed' | 'maker_checker' | 'approver_cannot_execute' | 'doa_exceeded'>

/** Why a transition is refused: the first failing rule, in the order the server reports them. */
export function checkTransition(state: ProcState, action: ProcAction, persona: Persona, ctx: TransitionContext): { ok: true; transition: Transition } | { ok: false; error: TransitionErrorCode } {
  const candidates = TRANSITIONS[state].filter((t) => t.action === action && (!t.ladders || t.ladders.includes(ctx.ladder)))
  if (candidates.length === 0) return { ok: false, error: 'invalid_transition' }
  const forPersona = candidates.filter((t) => t.personas.includes(persona))
  if (forPersona.length === 0) return { ok: false, error: 'persona_not_allowed' }
  const t = forPersona[0]
  if (t.requiresNotMaker && ctx.isMaker) return { ok: false, error: 'maker_checker' }
  if (t.requiresNotApprover && ctx.isApprover) return { ok: false, error: 'approver_cannot_execute' }
  if (t.requiresWithinLimit && !ctx.withinLimit) return { ok: false, error: 'doa_exceeded' }
  return { ok: true, transition: t }
}

// ---------------------------------------------------------------------------
// Policy (coverage ladder, hard rules, substitution, FX rules, DOA, pricing parameters)
// ---------------------------------------------------------------------------

export const POLICY_INSTRUMENTS = ['physical_fixed', 'physical_basis', 'futures', 'swap', 'call', 'collar'] as const
export type PolicyInstrument = (typeof POLICY_INSTRUMENTS)[number]

export interface PolicyBand {
  bucket: BucketKey
  /** % of the P50 requirement that must be price-protected (min / target / max). */
  minPct: number
  targetPct: number
  maxPct: number
  approver: Persona
  allowedInstruments: PolicyInstrument[]
  /** Set on a per-line override (e.g. the feed-wheat pool rule); generic bands leave it unset. */
  commodity?: ProcCommodityId
  note?: string
}

export interface HardRules {
  /** Price-protected cover may never exceed the P10 (low-case) volume. Never overridable. */
  capAtP10: true
  /** Top up to the band minimum within this many business days of month end (ratable). */
  timeTriggerBizDays: number
  /** Inflation-adjusted price percentile (4-year lookback) at or below which cover may go to the maximum. */
  valuePctBuy: number
  /** Percentile at or above which cover holds the minimum and prefers calls / collars. */
  valuePctRestrict: number
  /** Share of cover bought programmatically (ratable); the rest is discretionary. */
  programmaticShare: number
  /** Maximum share of a delivery bucket from one origin. */
  originMaxShare: number
  /** Margin stress of the derivative book as a share of the facility. */
  marginStressMaxOfFacility: number
  /** Maximum probability of the 12-month cost exceeding budget. */
  budgetAtRiskMax: number
  /** Optional cap on CFaR95 as a share of 12-month spend. */
  cfar95MaxPctOfSpend: number | null
}

/** Feed-energy pool switch between corn and feed wheat (metabolisable-energy ratios, decision hurdle). */
export interface SubstitutionRule {
  from: 'corn'
  to: 'feed_wheat'
  meRatio: { poultry: number; swine: number }
  /** Relative landed-price advantage needed before switching. */
  hurdlePct: number
  /** Steepness of the logistic share rule for the pool split. */
  k: number
}

/** BSP rules the FX hedge book is checked against. */
export interface FxRules {
  ndfNoPreTerminate: true
  rollPeriodNotPredetermined: true
  /** Supporting documents required at or above this notional (USD). */
  docThresholdUsd: number
  hedgeLeUnderlying: true
}

export interface CarryParams {
  /** Weighted average cost of capital, annual. */
  waccPct: number
  storagePhpPerTMonth: number
  shrinkPctPerMonth: number
  insurancePctPerMonth: number
}

export interface OptionsParams {
  /** Multiplier on realised vol (no listed implied vols are loaded). */
  volMultiplier: number
  realizedVolWindowDays: number
  note: string
  /**
   * Options program: the most a cap may cost, as % of the forward — a call dearer than this gives way to
   * a collar (whose put pays for it) or a lock. Optional: a policy version stored before it reads the
   * default (optionsPolicy).
   */
  maxPremiumPct?: number
  /** Options program: business days before an option's expiry that its exercise / sell / lapse card is raised. */
  expiryWarnDays?: number
  /**
   * Options program: the zero-cost collar's cap sits at least this % above the forward (or at the budget's
   * futures leg when that is higher). A cap at a forward-level budget would make the collar a lock: its
   * put would land on the same strike.
   */
  collarCapPct?: number
}

/** The options block with the program's defaults filled in (a policy version stored before them lacks the two). */
export const OPTIONS_DEFAULTS = { maxPremiumPct: 5, expiryWarnDays: 10, collarCapPct: 5 } as const
export function optionsPolicy(p: Pick<ProcPolicy, 'options'>): Required<OptionsParams> {
  return {
    ...p.options,
    maxPremiumPct: p.options.maxPremiumPct ?? OPTIONS_DEFAULTS.maxPremiumPct,
    expiryWarnDays: p.options.expiryWarnDays ?? OPTIONS_DEFAULTS.expiryWarnDays,
    collarCapPct: p.options.collarCapPct ?? OPTIONS_DEFAULTS.collarCapPct,
  }
}

export interface MarginSpec {
  initialUsdPerLot: number
  asOf: string
  source: string
  modeled: true
}

export interface BasisDefault {
  usdT: number
  note: string
}

export interface HedgeCeiling {
  pct: number
  basis: 'disclosed' | 'proposal'
  source: string
  /** The disclosed ceiling counts physical forward purchases too; the engine measures the derivative share. */
  includesPhysicalForwards: boolean
}

export interface ProcPolicy {
  /** Coverage bands per price basis; a band with `commodity` set overrides the generic band for that line. */
  ladder: Record<PriceBasis, PolicyBand[]>
  hardRules: HardRules
  substitution: SubstitutionRule
  fx: FxRules
  doa: DoaPolicy
  carry: CarryParams
  options: OptionsParams
  /** Modeled initial margins per hedge root (margin stress). */
  margins: Partial<Record<HedgeRoot, MarginSpec>>
  /** Modeled FOB basis over the future per line and origin, USD/t, until the client supplies CFR quotes. */
  defaultBasis: Partial<Record<ProcCommodityId, Record<string, BasisDefault>>>
  /** "Hedge ceiling (disclosed)" per line; the disclosed figure includes physical forwards. */
  hedgeCeilingPct: Partial<Record<ProcCommodityId, HedgeCeiling>>
  note: string
}

export interface ProcPolicyVersion {
  version: number
  policy: ProcPolicy
  setBy: string
  setAt: string
  note: string | null
}

const ALL_INSTRUMENTS: PolicyInstrument[] = ['physical_fixed', 'physical_basis', 'futures', 'swap', 'call', 'collar']
const PHYSICAL_ONLY: PolicyInstrument[] = ['physical_fixed', 'physical_basis']
const band = (bucket: BucketKey, minPct: number, targetPct: number, maxPct: number, approver: Persona, allowedInstruments: PolicyInstrument[], extra: Partial<PolicyBand> = {}): PolicyBand => ({
  bucket,
  minPct,
  targetPct,
  maxPct,
  approver,
  allowedInstruments,
  ...extra,
})

const FUTURES_LADDER: PolicyBand[] = [
  band('M0-2', 90, 100, 105, 'desk', ALL_INSTRUMENTS),
  band('M3-4', 70, 85, 100, 'desk', ALL_INSTRUMENTS),
  band('M5-6', 50, 65, 85, 'head_procurement', ALL_INSTRUMENTS),
  band('M7-9', 30, 45, 70, 'head_procurement', ALL_INSTRUMENTS),
  band('M10-12', 15, 30, 55, 'cfo', ALL_INSTRUMENTS),
  band('M13-18', 0, 15, 40, 'risk_committee', ALL_INSTRUMENTS),
  band('M19-24', 0, 0, 25, 'risk_committee', ['call', 'collar'], { note: 'Options and collars only beyond 18 months' }),
]

const POOL_NOTE = 'Pool rule: feed wheat is the swing energy grain — cover follows the corn-equivalent pool and the relative landed price'
const FEED_WHEAT_OVERRIDES: PolicyBand[] = [
  band('M0-2', 50, 70, 100, 'desk', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M3-4', 30, 50, 90, 'desk', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M5-6', 15, 30, 70, 'head_procurement', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M7-9', 0, 15, 50, 'head_procurement', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M10-12', 0, 0, 40, 'cfo', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M13-18', 0, 0, 25, 'risk_committee', ALL_INSTRUMENTS, { commodity: 'feed_wheat', note: POOL_NOTE }),
  band('M19-24', 0, 0, 0, 'risk_committee', ['call', 'collar'], { commodity: 'feed_wheat', note: POOL_NOTE }),
]

const CROP_YEAR_NOTE = 'Crop-year maltster contracts: fix 80–100 % of the crop year by Q1'
const CONTRACT_LADDER: PolicyBand[] = [
  band('M0-2', 100, 100, 100, 'desk', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M3-4', 80, 100, 100, 'desk', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M5-6', 80, 100, 100, 'head_procurement', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M7-9', 60, 90, 100, 'head_procurement', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M10-12', 60, 90, 100, 'cfo', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M13-18', 0, 30, 60, 'risk_committee', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
  band('M19-24', 0, 30, 60, 'risk_committee', ['physical_fixed'], { note: CROP_YEAR_NOTE }),
]

const SRA_NOTE = 'SRA allocation: physical only, no derivative cover'
const REGULATED_LADDER: PolicyBand[] = BUCKET_KEYS.map((k, i) => band(k, 0, 0, 100, i < 2 ? 'desk' : i < 4 ? 'head_procurement' : 'cfo', PHYSICAL_ONLY, { note: SRA_NOTE }))

const NONE_NOTE = 'No reference price: volume cover only (bought-in contracts)'
const NONE_LADDER: PolicyBand[] = BUCKET_KEYS.map((k, i) => band(k, 0, 0, 100, i < 2 ? 'desk' : i < 4 ? 'head_procurement' : 'cfo', ['physical_fixed'], { note: NONE_NOTE }))

const SMFB_HEDGE_SOURCE = 'SMC preliminary prospectus, 2026-07-06, p. 94: "SMFB generally hedges up to 20% of its wheat and soybean meal requirements" (forward purchases, caps and collars)'

export const DEFAULT_POLICY: ProcPolicy = {
  ladder: {
    futures: [...FUTURES_LADDER, ...FEED_WHEAT_OVERRIDES],
    contract: CONTRACT_LADDER,
    regulated: REGULATED_LADDER,
    none: NONE_LADDER,
  },
  hardRules: {
    capAtP10: true,
    timeTriggerBizDays: 10,
    valuePctBuy: 30,
    valuePctRestrict: 80,
    programmaticShare: 0.6,
    originMaxShare: 0.6,
    marginStressMaxOfFacility: 0.5,
    budgetAtRiskMax: 0.2,
    cfar95MaxPctOfSpend: null,
  },
  substitution: { from: 'corn', to: 'feed_wheat', meRatio: { poultry: 0.948, swine: 0.974 }, hurdlePct: 0.015, k: 25 },
  fx: { ndfNoPreTerminate: true, rollPeriodNotPredetermined: true, docThresholdUsd: 1_000_000, hedgeLeUnderlying: true },
  doa: DEFAULT_DOA,
  carry: { waccPct: 0.09, storagePhpPerTMonth: 150, shrinkPctPerMonth: 0.002, insurancePctPerMonth: 0.0005 },
  options: { volMultiplier: 1.0, realizedVolWindowDays: 60, note: 'Realised-vol proxy; no listed implied vols are loaded' },
  margins: {
    ZC: { initialUsdPerLot: 1650, asOf: '2026-11-08', source: 'Approximate CME maintenance margin; refresh from the CME margin tables', modeled: true },
    ZW: { initialUsdPerLot: 2200, asOf: '2026-11-08', source: 'Approximate CME maintenance margin; refresh from the CME margin tables', modeled: true },
    KE: { initialUsdPerLot: 2300, asOf: '2026-11-08', source: 'Approximate CME maintenance margin; refresh from the CME margin tables', modeled: true },
    ZM: { initialUsdPerLot: 2000, asOf: '2026-11-08', source: 'Approximate CME maintenance margin; refresh from the CME margin tables', modeled: true },
    SB: { initialUsdPerLot: 1400, asOf: '2026-11-08', source: 'Approximate ICE US margin; refresh from the ICE margin tables', modeled: true },
  },
  defaultBasis: {
    corn: { US: { usdT: 50, note: 'US Gulf FOB basis over CBOT, Oct-2026 research estimate' }, BR: { usdT: 45, note: 'Paranaguá FOB over CBOT, modeled' }, AR: { usdT: 40, note: 'Up-River FOB over CBOT, modeled' } },
    milling_wheat: { US: { usdT: 85, note: 'PNW HRW premium over CBOT SRW, modeled' }, AU: { usdT: 70, note: 'Australian milling wheat over CBOT, modeled' }, CA: { usdT: 90, note: 'CWRS premium over CBOT, modeled' } },
    feed_wheat: { AU: { usdT: 25, note: 'Australian feed wheat over CBOT, modeled' }, US: { usdT: 40, note: 'US SRW feed quality over CBOT, modeled' } },
    soymeal: { US: { usdT: 25, note: 'US Gulf FOB basis over CBOT, modeled' }, AR: { usdT: 15, note: 'Up-River FOB over CBOT, modeled' } },
  },
  hedgeCeilingPct: {
    milling_wheat: { pct: 20, basis: 'disclosed', source: SMFB_HEDGE_SOURCE, includesPhysicalForwards: true },
    feed_wheat: { pct: 20, basis: 'disclosed', source: SMFB_HEDGE_SOURCE, includesPhysicalForwards: true },
    soymeal: { pct: 20, basis: 'disclosed', source: SMFB_HEDGE_SOURCE, includesPhysicalForwards: true },
    corn: { pct: 25, basis: 'proposal', source: 'Not disclosed by SMFB; proposal to calibrate with group treasury', includesPhysicalForwards: false },
  },
  note: 'Default bands are a proposal synthesised from ADM, Inghams, TVE and practitioner guidance; calibrate with the client treasury.',
}

/** The band of a line in a bucket: the line's override when one exists, else the generic band of its price basis. */
export function bandFor(policy: ProcPolicy, commodity: ProcCommodityId, bucket: BucketKey): PolicyBand | null {
  const bands = policy.ladder[PROC_COMMODITIES[commodity].priceBasis] ?? []
  return bands.find((b) => b.bucket === bucket && b.commodity === commodity) ?? bands.find((b) => b.bucket === bucket && b.commodity == null) ?? null
}

// ---------------------------------------------------------------------------
// Derivations, confidence tiers, requirements, coefficients
// ---------------------------------------------------------------------------

/** A: disclosed or verified · B: derived from disclosed anchors · C: analyst estimate. */
export type ConfidenceTier = 'A' | 'B' | 'C'
export const TIER_LABEL: Record<ConfidenceTier, string> = { A: 'Disclosed or verified', B: 'Derived from disclosed anchors', C: 'Analyst estimate' }
/** Confidence of a sourced data row (tariff, freight route, series). */
export type SourceConfidence = 'high' | 'medium' | 'low'

export interface SourceRef {
  name: string
  url: string | null
  date: string | null
  note?: string
}

export interface DerivationInput {
  /** Stable anchor id (e.g. `feed_total_mt`); overrides and coefficient edits target it. */
  anchorId: string
  label: string
  value: number | string
  unit: string
  source: SourceRef
  tier: ConfidenceTier
  /** The coefficient this input reads, when it is one. */
  coefficientId?: string
}

export interface DerivationOverride {
  value: number
  at: string
  note: string | null
  persona: Persona
}

/**
 * Scale prior of a modeled volume: the annual low/high our ignorance of the client's scale
 * spans (shown in the drawer and the national-share panel). It is NOT demand uncertainty.
 */
export interface ScalePrior {
  low: number
  high: number
  unit: string
  note: string
}

/**
 * Horizon-shaped forecast band that defines P10/P90 around P50: ±h1Pct one month out, widening
 * linearly to ±h12Pct at 12 months and ±h24Pct at 24 (clamped beyond). Modeled, editable per line.
 */
export interface HorizonBand {
  h1Pct: number
  h12Pct: number
  h24Pct: number
}
export const DEFAULT_HORIZON_BAND: HorizonBand = { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 }

export function horizonBandPct(h: number, b: HorizonBand = DEFAULT_HORIZON_BAND): number {
  if (!Number.isFinite(h) || h <= 1) return b.h1Pct
  if (h >= 24) return b.h24Pct
  if (h <= 12) return b.h1Pct + ((h - 1) / 11) * (b.h12Pct - b.h1Pct)
  return b.h12Pct + ((h - 12) / 12) * (b.h24Pct - b.h12Pct)
}

/** P10/P50/P90 of a requirement `h` months ahead from its P50 and the horizon band. */
export function requirementBand(p50: number, h: number, b: HorizonBand = DEFAULT_HORIZON_BAND): { p10: number; p50: number; p90: number } {
  const pct = horizonBandPct(h, b)
  return { p10: p50 * (1 - pct), p50, p90: p50 * (1 + pct) }
}

export interface Derivation {
  id: string
  label: string
  value: number
  unit: string
  low: number | null
  high: number | null
  formula: string
  inputs: DerivationInput[]
  sources: SourceRef[]
  confidence: ConfidenceTier
  askSmc: boolean
  askSmcQuestion: string | null
  override: DerivationOverride | null
  scalePrior: ScalePrior | null
  horizonBand: HorizonBand | null
}

export type FigureState = 'modeled' | 'client' | 'actual'
export const FIGURE_STATE_LABEL: Record<FigureState, string> = { modeled: 'Modeled', client: 'Client figure', actual: 'Actual' }

/** Modeled until the client overrides it; `actual` when an observed figure replaced it. PURE. */
export function figureState(d: Pick<Derivation, 'override'>, actual = false): FigureState {
  return actual ? 'actual' : d.override ? 'client' : 'modeled'
}

export type RequirementSource = 'modeled' | 'plan' | 'actual'

export interface RequirementLine {
  id: string
  entityId: BusinessUnitId
  commodity: ProcCommodityId
  month: string
  scenario: string
  source: RequirementSource
  p10: number
  p50: number
  p90: number
  /** Stored derivation JSON (`id` is served by GET /derivations/:id); null for plan/actual rows. */
  derivation: Derivation | null
  modelId: string | null
  asOf: string
  tag: 'live' | 'DEMO'
}

/** One month of requirement after resolution (actual > plan > modeled). */
export interface ResolvedRequirement {
  commodity: ProcCommodityId
  entityId: BusinessUnitId | 'all'
  month: string
  p10: number
  p50: number
  p90: number
  sourceUsed: RequirementSource
  lineIds: string[]
}

export interface Coefficient {
  id: string
  label: string
  value: number
  unit: string
  low: number | null
  high: number | null
  /** Seasonal index profile (quarterly or monthly) for index coefficients; `value` is then 1. */
  profile: number[] | null
  tier: ConfidenceTier
  askSmc: boolean
  askSmcQuestion: string | null
  source: string | null
  sourceUrl: string | null
  asOf: string | null
  appliesTo: { entityId?: BusinessUnitId; commodity?: ProcCommodityId }[]
}

const coef = (
  id: string,
  label: string,
  value: number,
  unit: string,
  tier: ConfidenceTier,
  o: Partial<Pick<Coefficient, 'low' | 'high' | 'profile' | 'askSmc' | 'askSmcQuestion' | 'source' | 'sourceUrl' | 'asOf' | 'appliesTo'>> = {},
): Coefficient => ({
  id,
  label,
  value,
  unit,
  low: o.low ?? null,
  high: o.high ?? null,
  profile: o.profile ?? null,
  tier,
  askSmc: o.askSmc ?? false,
  askSmcQuestion: o.askSmcQuestion ?? null,
  source: o.source ?? null,
  sourceUrl: o.sourceUrl ?? null,
  asOf: o.asOf ?? null,
  appliesTo: o.appliesTo ?? [],
})

const GAIN_FEED = 'USDA GAIN RP2025-0017 (Grain and Feed Annual, Philippines) Table 10'

/** Technical coefficients of the volume model, seeded once and editable (never overwritten by a re-seed). */
export const DEFAULT_COEFFICIENTS: Coefficient[] = [
  coef('beer_volume_mhl', 'Beer volume', 16.0, 'mhL', 'C', { low: 14.5, high: 16.6, source: 'SMB 17-A FY2023: 23 mhL × ~70 % (excise-bounded)', appliesTo: [{ entityId: 'smb' }] }),
  coef('malt_kg_per_hl', 'Malt per hectolitre', 5.8, 'kg/hL', 'C', { low: 5.0, high: 6.5, askSmc: true, askSmcQuestion: 'Ceiling from national malt imports over ~17.2 mhL — what is the actual grist?', appliesTo: [{ entityId: 'smb', commodity: 'malt' }] }),
  coef('malt_barley_ratio', 'Barley per tonne of malt', 1.28, 't/t', 'B', { low: 1.25, high: 1.3, source: 'Malting yield 77–80 %', appliesTo: [{ commodity: 'malt' }] }),
  coef('beer_season_q', 'Beer seasonality (quarterly index)', 1, 'index', 'C', { profile: [0.955, 0.985, 0.935, 1.126], source: 'Excise-implied quarterly beer volumes', appliesTo: [{ entityId: 'smb' }] }),
  coef('feed_total_mt', 'Total feed produced (commercial plus captive)', 2.7, 'Mt', 'C', { low: 2.1, high: 3.3, askSmc: true, askSmcQuestion: 'Commercial and captive feed tonnage by mill', appliesTo: [{ entityId: 'bmeg' }] }),
  coef('corn_share_feed', 'Corn share of feed', 0.4, 'share', 'C', { low: 0.36, high: 0.45, source: GAIN_FEED, appliesTo: [{ commodity: 'corn' }] }),
  coef('feed_wheat_share_feed', 'Feed wheat share of feed', 0.15, 'share', 'C', { low: 0.08, high: 0.22, source: GAIN_FEED, appliesTo: [{ commodity: 'feed_wheat' }] }),
  coef('sbm_incl_feed', 'Soybean meal inclusion', 0.22, 'share', 'C', { low: 0.19, high: 0.25, source: GAIN_FEED, appliesTo: [{ commodity: 'soymeal' }] }),
  coef('corn_incl_broiler', 'Corn inclusion, broiler', 0.55, 'share', 'A', { low: 0.5, high: 0.6, source: GAIN_FEED, appliesTo: [{ commodity: 'corn' }] }),
  coef('corn_incl_layer', 'Corn inclusion, layer', 0.45, 'share', 'A', { source: GAIN_FEED, appliesTo: [{ commodity: 'corn' }] }),
  coef('corn_incl_swine', 'Corn inclusion, swine', 0.3, 'share', 'A', { source: GAIN_FEED, appliesTo: [{ commodity: 'corn' }] }),
  coef('corn_import_share', 'Imported share of corn', 0.3, 'share', 'C', { low: 0.2, high: 0.45, askSmc: true, askSmcQuestion: 'Share of corn bought from domestic harvests vs imports', appliesTo: [{ commodity: 'corn' }] }),
  coef('me_ratio_wheat_poultry', 'ME ratio wheat / corn, poultry', 0.948, 'ratio', 'A', { source: 'Metabolisable energy tables (poultry)', appliesTo: [{ commodity: 'feed_wheat' }] }),
  coef('me_ratio_wheat_swine', 'ME ratio wheat / corn, swine', 0.974, 'ratio', 'A', { source: 'Metabolisable energy tables (swine)', appliesTo: [{ commodity: 'feed_wheat' }] }),
  coef('hog_fcr', 'Hog feed conversion ratio', 2.5, 'kg/kg', 'A', { low: 2.0, high: 3.0, source: GAIN_FEED, appliesTo: [{ entityId: 'monterey' }] }),
  coef('broiler_fcr', 'Broiler feed conversion ratio', 1.7, 'kg/kg', 'C', { low: 1.55, high: 1.8, appliesTo: [{ entityId: 'magnolia' }] }),
  coef('flour_extraction', 'Flour extraction rate', 0.75, 'share', 'C', { low: 0.72, high: 0.76, appliesTo: [{ entityId: 'smmi', commodity: 'milling_wheat' }] }),
  coef('wheat_flour_base_t', 'Flour base volume', 388_447, 't', 'A', { askSmc: true, askSmcQuestion: 'BOI ITH base (basis year unstated) — current flour output?', source: 'BOI income-tax-holiday registration', appliesTo: [{ entityId: 'smmi' }] }),
  coef('gsmi_cases_m', 'Ginebra volume', 51, 'M cases', 'A', { source: 'GSMI annual report', appliesTo: [{ entityId: 'gsmi' }] }),
  coef('gsmi_h2_share', 'Ginebra second-half share', 0.56, 'share', 'C', { appliesTo: [{ entityId: 'gsmi' }] }),
  coef('molasses_l_aa_per_t', 'Absolute alcohol per tonne of molasses', 250, 'L/t', 'C', { low: 240, high: 260, askSmc: true, askSmcQuestion: 'Distillery yield per tonne of molasses', appliesTo: [{ entityId: 'gsmi', commodity: 'molasses' }] }),
  coef('dbi_own_share', 'Own-distilled share of alcohol', 0.45, 'share', 'C', { askSmc: true, askSmcQuestion: 'Share of alcohol distilled in-house vs bought in', appliesTo: [{ entityId: 'gsmi', commodity: 'ethanol' }] }),
  coef('feed_season', 'Feed seasonality (monthly index)', 1, 'index', 'C', { profile: [0.97, 0.95, 0.96, 0.95, 0.95, 0.97, 1.0, 1.02, 1.05, 1.06, 1.07, 1.05], source: 'Sep–Dec +10 %, Q2 dip', appliesTo: [{ entityId: 'bmeg' }] }),
  coef('malt_season', 'Malt seasonality (beer index led by one month)', 1, 'index', 'C', { profile: [0.955, 0.955, 0.985, 0.985, 0.985, 0.935, 0.935, 0.935, 1.126, 1.126, 1.126, 0.955], appliesTo: [{ commodity: 'malt' }] }),
  coef('sugar_season', 'Sugar seasonality (monthly index)', 1, 'index', 'C', { profile: [0.95, 0.97, 1.06, 1.08, 1.05, 0.97, 0.95, 0.95, 0.97, 1.0, 1.03, 1.02], source: 'Peaks Mar–May and Nov–Dec', appliesTo: [{ commodity: 'sugar' }] }),
  coef('flour_season', 'Flour seasonality (monthly index)', 1, 'index', 'C', { profile: [0.976, 0.976, 0.976, 0.976, 0.976, 1.006, 1.006, 1.006, 1.025, 1.025, 1.025, 1.025], source: 'Sep–Dec +5 %, Jun–Aug +3 %', appliesTo: [{ commodity: 'milling_wheat' }] }),
]

// ---------------------------------------------------------------------------
// Book: contracts, fixations, inventory, hedges, suppliers; budgets
// ---------------------------------------------------------------------------

export const INCOTERMS = ['FOB', 'CFR', 'CIF', 'DAP', 'EXW'] as const
export type Incoterm = (typeof INCOTERMS)[number]
export const PRICE_TYPES = ['fixed', 'basis', 'index', 'tbf'] as const
export type PriceType = (typeof PRICE_TYPES)[number]
export const CONTRACT_STATUSES = ['draft', 'submitted', 'approved', 'open', 'shipped', 'delivered', 'cancelled'] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]
export const HEDGE_INSTRUMENTS = ['futures', 'option_call', 'option_put', 'swap', 'fx_forward', 'fx_ndf', 'fx_option'] as const
export type HedgeInstrument = (typeof HEDGE_INSTRUMENTS)[number]
export const HEDGE_STATUSES = ['draft', 'submitted', 'approved', 'open', 'closed', 'expired', 'cancelled'] as const
export type HedgeStatus = (typeof HEDGE_STATUSES)[number]
export const CURRENCIES = ['USD', 'AUD', 'PHP'] as const
export type Currency = (typeof CURRENCIES)[number]
export const QUOTA_BUCKETS = ['in', 'out', 'na'] as const
export type QuotaBucket = (typeof QUOTA_BUCKETS)[number]

/** Lines whose MFN tariff depends on the quota bucket (in-quota / out-quota): a contract must state it. */
export const QUOTA_LINES: readonly ProcCommodityId[] = ['corn', 'sugar']

/** Origins the landed-cost and book surfaces know (ISO-3166 alpha-2; `PH` is the domestic route). */
export const ORIGINS = ['US', 'BR', 'AR', 'MM', 'VN', 'AU', 'CA', 'EU', 'TH', 'PH'] as const
export type Origin = (typeof ORIGINS)[number]
export const ORIGIN_LABEL: Record<Origin, string> = {
  US: 'United States',
  BR: 'Brazil',
  AR: 'Argentina',
  MM: 'Myanmar',
  VN: 'Vietnam',
  AU: 'Australia',
  CA: 'Canada',
  EU: 'European Union',
  TH: 'Thailand',
  PH: 'Philippines (domestic)',
}

export interface Contract {
  id: string
  entityId: BusinessUnitId
  commodity: ProcCommodityId
  supplierId: string | null
  origin: string
  loadPort: string | null
  dischargePort: string | null
  incoterm: Incoterm
  quantityT: number
  tolerancePct: number
  shipmentStart: string
  shipmentEnd: string
  deliveryMonth: string
  priceType: PriceType
  currency: Currency
  fixedPrice: number | null
  basis: number | null
  futuresRoot: HedgeRoot | null
  futuresMonth: string | null
  indexRef: string | null
  /** PHP per unit of the contract currency when the FX leg is locked (as the migration and governance read it); null = open FX exposure. */
  fxRateLocked: number | null
  quotaBucket: QuotaBucket
  status: ContractStatus
  approvalId: number | null
  vessel: string | null
  notes: string | null
  tag: 'live' | 'DEMO'
  createdAt: string
  updatedAt: string
}

export interface Fixation {
  id: string
  contractId: string
  fixedAt: string
  tonnes: number
  futuresPrice: number
  note: string | null
}

/** Stock on hand: the first layer of the coverage ladder (allocated to the nearest months). */
export interface Inventory {
  id: string
  entityId: BusinessUnitId
  commodity: ProcCommodityId
  asOf: string
  location: string
  tonnes: number
  avgCostPhpT: number | null
  source: string
  tag: 'live' | 'DEMO'
}

export const STRUCTURE_KINDS = ['collar'] as const
export type StructureKind = (typeof STRUCTURE_KINDS)[number]
export const QUOTE_SOURCES = ['model', 'broker'] as const
export type QuoteSource = (typeof QUOTE_SOURCES)[number]
/** Why a hedge left the book (088 close_reason). */
export const HEDGE_CLOSE_REASONS = ['sold', 'exercised', 'assigned', 'lapsed', 'unwound'] as const
export type HedgeCloseReason = (typeof HEDGE_CLOSE_REASONS)[number]

export interface Hedge {
  id: string
  entityId: BusinessUnitId | null
  commodity: ProcCommodityId
  instrument: HedgeInstrument
  root: HedgeRoot
  contractMonth: string
  side: 'buy' | 'sell'
  lots: number
  /** USD notional of an FX leg. */
  notionalUsd: number | null
  price: number
  strike: number | null
  premium: number | null
  delta: number
  deltaSource: 'linear' | 'black76' | 'manual'
  tradeDate: string
  counterparty: string | null
  /** Delivery months the hedge protects (shares sum to 1). */
  linkedMonths: { month: string; share: number }[]
  status: HedgeStatus
  closePrice: number | null
  closeDate: string | null
  approvalId: number | null
  /** Executed through group treasury (derivatives are never traded by the desk). */
  executedVia: 'SMC' | 'bank' | 'broker'
  /** Nothing is hedge-accounted (PFRS 9); MTM goes through P&L. */
  hedgeAccounted: boolean
  docThresholdMet: boolean | null
  ndfNoPreterminate: boolean
  notes: string | null
  // Options program (migration 088). Optional on input so older builders stay valid; the store reads them back as null.
  /** Legs of one structure share an id (a collar's bought call and sold put). */
  structureId?: string | null
  structureKind?: StructureKind | null
  /** The option's last trading day as booked (optionExpiry.ts at trade, or the broker's confirmation). */
  optionExpiry?: string | null
  /** Where the premium came from: the model (Black-76 on the realised-vol chain) or a broker's quote. */
  quoteSource?: QuoteSource | null
  quoteAt?: string | null
  /** Solved from a broker's premium at trade; prices every later mark of the hedge. */
  impliedVol?: number | null
  /** The option a future came from when the option was exercised. */
  parentHedgeId?: string | null
  closeReason?: HedgeCloseReason | null
  tag: 'live' | 'DEMO'
}

/** An FX leg (a forward, NDF or option on a USD notional): it carries no tonnes and never goes through lotTonnes. */
export function isFxHedge(h: Pick<Hedge, 'instrument' | 'root'>): boolean {
  return h.instrument.startsWith('fx_') || h.root === 'USDPHP'
}

export interface Supplier {
  id: string
  name: string
  kind: 'trader' | 'maltster' | 'sugar' | 'dairy' | 'alcohol' | 'domestic' | 'other'
  country: string | null
  origins: string[]
  commodities: ProcCommodityId[]
  accredited: boolean
  notes: string | null
  sourceNote: string | null
  tag: 'live' | 'DEMO'
}

export interface BudgetRow {
  id: string
  fiscalYear: number
  version: number
  commodity: ProcCommodityId
  month: string
  budgetUsdT: number
  budgetPhpT: number
  fxAssumption: number
  components: LandedCostResult | null
  setAt: string
  setBy: string
  tag: 'live' | 'DEMO'
}

// ---------------------------------------------------------------------------
// Landed cost (types; the formula is shared/procurement/landedCost.ts)
// ---------------------------------------------------------------------------

export const TARIFF_REGIMES = ['MFN', 'ATIGA', 'AANZFTA', 'RCEP'] as const
export type TariffRegime = (typeof TARIFF_REGIMES)[number]

export interface TariffRate {
  id: string
  commodity: ProcCommodityId
  hsCode: string
  regime: TariffRegime
  quotaBucket: QuotaBucket
  ratePct: number
  validFrom: string
  validTo: string | null
  source: string
  sourceUrl: string | null
  confidence: SourceConfidence
  note?: string
}

/** Freight to the Philippine discharge port: proxy route × distance factor + parcel premium, or a fixed estimate. */
export interface FreightRoute {
  id: string
  origin: string
  originLabel: string
  dischargePort: string
  /** Series id of the proxy route (e.g. FRT_GULF_JAPAN); null for a fixed estimate. */
  proxySeries: string | null
  /** ≥ 1: Manila is never priced below the proxy destination. */
  distanceFactor: number
  parcelPremiumUsdT: number
  /** Sensitivity of the rate to the bunker price (USD/t freight per USD/t VLSFO), modeled. */
  bunkerBeta: number | null
  fixedUsdT: number | null
  lowUsdT: number | null
  highUsdT: number | null
  vesselClass: string
  asOf: string
  confidence: SourceConfidence
  note: string | null
}

export interface LandedParams {
  id: string
  commodity: ProcCommodityId
  origin: string | null
  insurancePct: number
  wharfagePhpT: number
  handlingPhpT: number | null
  portDuesUsdT: number
  brokeragePhpT: number
  sraFeePhpT: number
  shrinkPct: number
  inlandPhpT: number
  financeDays: number
  financeRate: number
  vatExempt: boolean
  vatNote: string | null
  demurrageExpPhpT: number
  dischargeRateTDay: number | null
  demurrageUsdDay: number | null
  asOf: string
  source: string
  modeled: boolean
}

/** One FX tick with its source label, used identically by every surface. */
export interface FxQuote {
  currency: Currency
  /** Pesos per unit of `currency`. */
  toPhp: number
  /** Pesos per US dollar (the cross for AUD-priced contracts). */
  usdPhp: number
  kind: 'spot' | 'forward' | 'budget' | 'locked'
  asOf: string | null
  source: string
}

export interface TariffApplied {
  ratePct: number
  regime: TariffRegime
  quotaBucket: QuotaBucket
  source: string
  validTo: string | null
}

export interface LandedCostInput {
  commodity: ProcCommodityId
  route: 'import' | 'domestic'
  price: { basis: 'fob' | 'cfr' | 'cif'; value: number; currency: 'USD' | 'AUD' } | null
  freightUsdT: number | null
  insurancePct: number
  fx: FxQuote
  tariff: TariffApplied | null
  portDuesUsdT: number
  wharfagePhpT: number
  handlingPhpT: number | null
  brokeragePhpT: number
  sraFeePhpT: number
  shrinkPct: number
  inlandPhpT: number
  financeDays: number
  financeRate: number
  vat: { exempt: boolean; creditable: boolean; note?: string }
  demurrageExpPhpT: number
  /** Domestic route (sugar, molasses, domestic corn): millsite / farmgate price build-up. */
  domestic: { millsitePhpT: number; premiumPhpT: number; inlandPhpT: number; vatExempt: boolean } | null
  /** Waterfall keys whose inputs are modeled (rendered hatched). */
  modeledKeys: WaterfallKey[]
}

export const WATERFALL_KEYS = [
  'contract_price',
  'fx_cross',
  'freight',
  'insurance',
  'fx',
  'duty',
  'sra_fee',
  'wharfage',
  'handling',
  'port_dues',
  'brokerage',
  'vat',
  'shrink',
  'demurrage',
  'inland',
  'finance',
  'millsite',
  'premium',
] as const
export type WaterfallKey = (typeof WATERFALL_KEYS)[number]

export interface WaterfallStep {
  key: WaterfallKey
  label: string
  phpT: number
  usdT: number
  modeled: boolean
  note: string | null
}

export interface LandedCostResult {
  commodity: ProcCommodityId
  route: 'import' | 'domestic'
  steps: WaterfallStep[]
  fobUsdT: number | null
  cifUsdT: number | null
  dutiablePhpT: number | null
  dutyPhpT: number
  vatPhpT: number
  /** Delivered to the mill, cash view (VAT included). */
  ddpMillPhpT: number
  ddpMillUsdT: number
  /** COGS view: VAT removed when the business unit can credit it. */
  effectiveCostPhpT: number
  missing: string[]
  fx: FxQuote
  tariffApplied: TariffApplied | null
  modeled: boolean
}

// ---------------------------------------------------------------------------
// Coverage (types; the ladder arithmetic is shared/procurement/coverage.ts)
// ---------------------------------------------------------------------------

/**
 * Cell status. `capped`: the P10 cap sits below the band minimum, so the hard cap wins and the
 * minimum is lowered to it (precedence: capped > below_min > above_max > in_band).
 */
export const COVERAGE_STATUSES = ['capped', 'below_min', 'above_max', 'in_band', 'no_band', 'no_requirement'] as const
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number]
export const COVERAGE_BREACHES = ['p10_cap', 'hedge_ceiling', 'above_max', 'below_min'] as const
export type CoverageBreach = (typeof COVERAGE_BREACHES)[number]

export interface CoverageCell {
  month: string
  monthsAhead: number
  bucket: BucketKey | null
  r10: number
  r50: number
  r90: number
  sourceUsed: RequirementSource | null
  /** Stock on hand allocated to the month (first layer). */
  inventoryT: number
  volumeSecuredT: number
  priceProtectedT: number
  basisFixedT: number
  derivativeT: number
  fxHedgedUsd: number
  openUsdExposure: number | null
  pct: {
    inventory: number | null
    volumeSecured: number | null
    priceProtected: number | null
    basisFixed: number | null
    fxCovered: number | null
    derivative: number | null
  }
  band: { minPct: number; targetPct: number; maxPct: number; approver: Persona } | null
  p10CapPct: number | null
  /** min(band.max, p10Cap) and min(band.min, effectiveMax): the corridor actually enforced. */
  effectiveMinPct: number | null
  effectiveMaxPct: number | null
  status: CoverageStatus
  breaches: CoverageBreach[]
  contractIds: string[]
  hedgeIds: string[]
  inventoryIds: string[]
}

export interface CoverageLadder {
  commodity: ProcCommodityId
  asOf: string
  policyVersion: number
  cells: CoverageCell[]
  summary: {
    next3mPriceProtectedPct: number | null
    next12mPriceProtectedPct: number | null
    next12mVolumeSecuredPct: number | null
    derivativeSharePct: number | null
    /** Stock on hand over the average daily P50 requirement of the next 3 months. */
    daysOfCover: number | null
    breaches: number
  }
}

/** The feed-energy pool in corn-equivalent tonnes (corn + feed wheat × species-weighted ME ratio). */
export interface PoolCoverage {
  asOf: string
  lines: ProcCommodityId[]
  cells: { month: string; cornEquivalentReqT: number; cornEquivalentCoveredT: number; pct: number | null; byLine: Record<string, { reqT: number; coveredT: number }> }[]
}

// ---------------------------------------------------------------------------
// Risk (types; the engine is server/procurement/risk.ts over shared/procurement/rng.ts)
// ---------------------------------------------------------------------------

export interface CfarResult {
  asOf: string
  horizonMonths: number
  paths: number
  seed: number
  currency: 'PHP'
  expectedCostPhp: number
  p05Php: number
  p50Php: number
  p95Php: number
  cfar95Php: number
  cfar95Pct: number
  budgetPhp: number | null
  /** Probability that the horizon cost exceeds budget. */
  budgetAtRisk: number | null
  byCommodity: { commodity: ProcCommodityId; expectedPhp: number; cfar95Php: number; openTonnes: number }[]
  /** 95 % quarterly MTM swing of the (non-hedge-accounted) derivative book, from the same paths. */
  earningsAtRisk: { quarterlyMtmSwing95Php: number; derivativeNotionalUsd: number; note: string } | null
  sensitivities: { label: string; cfar95Php: number }[]
  inputs: { vols: Record<string, number>; corr: number[][]; factors: string[]; source: 'estimated' | 'default' | 'mixed'; windowMonths: number }
  modeled: true
  note: string
}

// ---------------------------------------------------------------------------
// Decisions, alerts, audit, approvals
// ---------------------------------------------------------------------------

export const DECISION_ACTIONS = ['buy_physical', 'fix_price', 'hedge_futures', 'buy_call', 'collar', 'wait', 'reduce'] as const
export type DecisionAction = (typeof DECISION_ACTIONS)[number]

/**
 * The scored outcome of a decision. PHP/t figures (realisedPhpT and every vs*) are the COGS view
 * (effectiveCostPhpT: VAT removed when the unit can credit it); the USD/t figure (realisedUsdT) is
 * the DDP-mill cash view (ddpMillUsdT, VAT included), so the pair does not tie through the FX.
 * vs* = realised − benchmark, adverse-positive, null when the benchmark was never set.
 */
export interface DecisionOutcome {
  decisionId: string
  /** Realised landed cost, COGS view (effectiveCostPhpT). */
  realisedPhpT: number
  /** Realised landed cost, DDP-mill cash view (ddpMillUsdT). */
  realisedUsdT: number
  vsRatablePhpT: number | null
  vsBudgetPhpT: number | null
  vsCurvePhpT: number | null
  scoredAt: string
  method: string
  note: string | null
}

/**
 * A frozen recommendation or override with its pre-registered benchmarks (append-only). PHP/t
 * figures (referencePhpT, the benchmarks) are the COGS view (effectiveCostPhpT, the view
 * budgetPhpT carries); USD/t figures (referenceUsdT) are the DDP-mill cash view (ddpMillUsdT, as
 * budgetUsdT).
 */
export interface Decision {
  id: string
  asOf: string
  commodity: ProcCommodityId
  entityId: BusinessUnitId | null
  kind: 'recommendation' | 'override' | 'committee'
  targetMonth: string
  action: DecisionAction
  tonnes: number
  rationale: string
  signals: Record<string, unknown>
  /** Reference landed cost of the target month at the as-of, DDP-mill cash view. */
  referenceUsdT: number | null
  /** Reference landed cost of the target month at the as-of, COGS view. */
  referencePhpT: number | null
  /** Pre-registered at record time, COGS view: ratable mean over the window, the budget lock, the curve. */
  benchmarks: { ratablePhpT: number | null; budgetLockPhpT: number | null; futuresCurvePhpT: number | null }
  forecastRunId: number | null
  policyVersion: number | null
  approvalId: number | null
  overrideOf: string | null
  reasonCode: string | null
  tag: 'live' | 'DEMO'
  createdAt: string
  outcome: DecisionOutcome | null
}

export const ALERT_KINDS = [
  'coverage_below_min',
  'coverage_above_max',
  'coverage_capped',
  'p10_cap_breach',
  'hedge_ceiling',
  'time_trigger',
  'value_trigger_buy',
  'value_trigger_restrict',
  'budget_at_risk',
  'origin_concentration',
  'policy_event',
  'data_stale',
  'fx_doc_threshold',
] as const
export type AlertKind = (typeof ALERT_KINDS)[number]
export type AlertSeverity = 'info' | 'watch' | 'breach'

export interface Alert {
  id: number
  kind: AlertKind
  severity: AlertSeverity
  commodity: ProcCommodityId | null
  month: string | null
  dedupeKey: string
  message: string
  payload: Record<string, unknown>
  raisedAt: string
  resolvedAt: string | null
  acknowledgedBy: Actor | null
  acknowledgedAt: string | null
}

export interface ProcAuditEntry {
  id: number
  entity: string
  entityId: string
  action: ProcAction | 'create' | 'update' | 'override' | 'revert' | 'policy_update' | 'seed' | 'advise'
  actorPersona: Actor
  actorNote: string | null
  reason: string | null
  before: unknown
  after: unknown
  context: unknown
  at: string
  prevHash: string | null
  rowHash: string
}

export interface Approval {
  id: number
  subjectType: ApprovalSubject
  subjectId: string
  commodity: ProcCommodityId
  ladder: ApprovalLadder
  notionalPhp: number
  notionalUsd: number | null
  volumeT: number | null
  windowStart: string | null
  windowEnd: string | null
  state: ProcState
  requiredTier: Persona
  makerPersona: Persona
  decidedBy: Persona | null
  decisionNote: string | null
  policyVersion: number
  policyBreach: boolean
  /** Evidence snapshot: forecast run id, AI report hash, prices as-of. */
  evidence: Record<string, unknown>
  tag: 'live' | 'DEMO'
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Forecast registries (run/point/score types live in shared/procurement/forecast.ts)
// ---------------------------------------------------------------------------

export const FORECAST_METHOD_IDS = ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee'] as const
export type ForecastMethodId = (typeof FORECAST_METHOD_IDS)[number]
export type ForecastFamily = 'benchmark' | 'statistical' | 'ml' | 'foundation' | 'ensemble' | 'judgment'

export interface ForecastMethodSpec {
  id: ForecastMethodId
  label: string
  family: ForecastFamily
  /** Licence of the implementation (product rule: permissive licences only). */
  licence: string
  allowedInProduct: true
  /** Weights release date: forecasts for origins before it are not clean (foundation models). */
  releaseDate: string | null
  /** Available in lite mode (statsmodels + xgboost on the metals interpreter). */
  lite: boolean
}

export const FORECAST_METHODS: Record<ForecastMethodId, ForecastMethodSpec> = {
  naive: { id: 'naive', label: 'No change', family: 'benchmark', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
  snaive: { id: 'snaive', label: 'Seasonal naive', family: 'benchmark', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
  futures: { id: 'futures', label: 'Futures-implied strip', family: 'benchmark', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
  wasde: { id: 'wasde', label: 'WASDE season-average price', family: 'benchmark', licence: 'n/a (USDA public domain)', allowedInProduct: true, releaseDate: null, lite: true },
  ets: { id: 'ets', label: 'AutoETS', family: 'statistical', licence: 'Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite)', allowedInProduct: true, releaseDate: null, lite: true },
  theta: { id: 'theta', label: 'AutoTheta', family: 'statistical', licence: 'Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite)', allowedInProduct: true, releaseDate: null, lite: true },
  arimax: { id: 'arimax', label: 'AutoARIMA with exogenous drivers', family: 'statistical', licence: 'Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite)', allowedInProduct: true, releaseDate: null, lite: true },
  lgbm: { id: 'lgbm', label: 'LightGBM direct quantile', family: 'ml', licence: 'MIT (LightGBM) / Apache-2.0 (xgboost fallback)', allowedInProduct: true, releaseDate: null, lite: true },
  chronos: { id: 'chronos', label: 'Chronos-2 zero-shot', family: 'foundation', licence: 'Apache-2.0', allowedInProduct: true, releaseDate: '2025-10-20', lite: false },
  ensemble: { id: 'ensemble', label: 'Ensemble (median, Vincentized quantiles)', family: 'ensemble', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
  override: { id: 'override', label: 'Analyst override', family: 'judgment', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
  committee: { id: 'committee', label: 'Committee view', family: 'judgment', licence: 'n/a', allowedInProduct: true, releaseDate: null, lite: true },
}

export const BENCHMARK_METHODS: readonly ForecastMethodId[] = ['naive', 'snaive', 'futures', 'wasde']

/** Models excluded by licence (never run, never imported). */
export const EXCLUDED_METHODS: { id: string; reason: string }[] = [
  { id: 'timesfm-3', reason: 'Weights licence not permissive for product use' },
  { id: 'moirai-2', reason: 'Licence excludes commercial product use' },
  { id: 'tirex', reason: 'Non-commercial licence' },
]

export function isForecastMethod(x: unknown): x is ForecastMethodId {
  return typeof x === 'string' && (FORECAST_METHOD_IDS as readonly string[]).includes(x)
}

export function isAllowedMethod(id: string): boolean {
  return isForecastMethod(id) && FORECAST_METHODS[id].allowedInProduct
}

/**
 * Metric ids of the scorecard (TS mirror in shared/procurement/metrics.ts; Python in
 * ml/procurement/metrics.py). Conventions both sides follow: `theil_u2` is the textbook Theil U2
 * (errors scaled by the benchmark forecast, i.e. the lagged actual under the naive benchmark);
 * `dir_acc` and `pt_p` share the Pesaran–Timmermann "move > 0" indicator (a zero move is "not up");
 * `mase`/`rmsse` are null on any non-finite in-sample value; `rrmse_futures` = rmse(method) / rmse(futures).
 */
export const FORECAST_METRICS = [
  'me',
  'pct_bias',
  'tracking_signal',
  'mae',
  'rmse',
  'mape',
  'smape',
  'wape',
  'mase',
  'rmsse',
  'theil_u2',
  'rrmse_futures',
  'skill_naive',
  'skill_futures',
  'dir_acc',
  'pt_p',
  'pinball',
  'crps',
  'cov80',
  'cov90',
  'winkler80',
  'winkler90',
  'pit_ks',
  'dm_p_naive',
  'dm_p_futures',
  'gw_p_futures',
  'fva',
  'pva_php',
] as const
export type MetricId = (typeof FORECAST_METRICS)[number]

/** Below this many scored origins the scorecard reads "Track record building: n of 24 origins scored". */
export const MIN_SCORED_ORIGINS = 24

// ---------------------------------------------------------------------------
// Zod schemas (request bodies). Every write endpoint validates with one of these.
// ---------------------------------------------------------------------------

export const personaSchema = z.enum(PERSONAS)
export const commoditySchema = z.enum(PROC_COMMODITY_IDS)
export const businessUnitSchema = z.enum(BUSINESS_UNIT_IDS)
export const monthSchema = z.string().regex(MONTH_RE, 'month must be YYYY-MM')
/** An ISO date that is also a real calendar date ('2026-13-01' and '2026-02-30' are refused). */
export const isoDateSchema = z.string().regex(ISO_DATE_RE, 'date must be YYYY-MM-DD').refine(isCalendarDate, { message: 'date must be a calendar date' })
export const hedgeRootSchema = z.enum(HEDGE_ROOTS)
export const tagSchema = z.enum(['live', 'DEMO'])

export const requirementPlanSchema = z.object({
  entries: z
    .array(
      z
        .object({
          entityId: businessUnitSchema,
          commodity: commoditySchema,
          month: monthSchema,
          p50: z.number().positive(),
          p10: z.number().positive().optional(),
          p90: z.number().positive().optional(),
          note: z.string().max(500).optional(),
        })
        .refine((e) => (e.p10 == null || e.p10 <= e.p50) && (e.p90 == null || e.p90 >= e.p50), { message: 'p10 ≤ p50 ≤ p90' }),
    )
    .min(1)
    .max(2000),
  scenario: z.string().min(1).max(40).default('base'),
})

export const tierSchema = z.enum(['A', 'B', 'C'])

export const coefficientPatchSchema = z.object({
  value: z.number(),
  low: z.number().nullable().optional(),
  high: z.number().nullable().optional(),
  profile: z.array(z.number()).nullable().optional(),
  tier: tierSchema.optional(),
  askSmc: z.boolean().optional(),
  source: z.string().max(300).nullable().optional(),
  sourceUrl: z.url().nullable().optional(),
  asOf: isoDateSchema.nullable().optional(),
})

const pctSchema = z.number().min(0).max(120)
const policyBandSchema = z
  .object({
    bucket: z.enum(BUCKET_KEYS as [BucketKey, ...BucketKey[]]),
    minPct: pctSchema,
    targetPct: pctSchema,
    maxPct: pctSchema,
    approver: personaSchema,
    allowedInstruments: z.array(z.enum(POLICY_INSTRUMENTS)),
    commodity: commoditySchema.optional(),
    note: z.string().max(300).optional(),
  })
  .refine((b) => b.minPct <= b.targetPct && b.targetPct <= b.maxPct, { message: 'minPct ≤ targetPct ≤ maxPct' })

/** Generic bands (no commodity) must cover the seven buckets exactly once; overrides may cover any subset once per line. */
const ladderSchema = z.array(policyBandSchema).superRefine((bands, ctx) => {
  const generic = bands.filter((b) => b.commodity == null).map((b) => b.bucket)
  for (const k of BUCKET_KEYS) {
    const n = generic.filter((g) => g === k).length
    if (n !== 1) ctx.addIssue({ code: 'custom', message: `bucket ${k} must appear exactly once among the generic bands (found ${n})` })
  }
  const seen = new Set<string>()
  for (const b of bands) {
    if (b.commodity == null) continue
    const key = `${b.commodity}:${b.bucket}`
    if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `duplicate override ${key}` })
    seen.add(key)
  }
})

const limitSchema = z.number().min(0).nullable()
const personaLimits = z.object({ desk: limitSchema, head_procurement: limitSchema, treasury: limitSchema, cfo: limitSchema, risk_committee: limitSchema })

export const doaSchema = z.object({
  currency: z.literal('PHP'),
  physicalPhp: personaLimits,
  derivativePhp: personaLimits,
  chains: z.object({ physical: z.array(personaSchema).min(1), derivative: z.array(personaSchema).min(1) }),
  breachRoutesTo: personaSchema,
  note: z.string().max(500),
})

export const policyInputSchema = z.object({
  ladder: z.object({ futures: ladderSchema, contract: ladderSchema, regulated: ladderSchema, none: ladderSchema }),
  hardRules: z.object({
    capAtP10: z.literal(true),
    timeTriggerBizDays: z.number().int().min(1).max(30),
    valuePctBuy: z.number().min(0).max(100),
    valuePctRestrict: z.number().min(0).max(100),
    programmaticShare: z.number().min(0).max(1),
    originMaxShare: z.number().min(0).max(1),
    marginStressMaxOfFacility: z.number().min(0).max(1),
    budgetAtRiskMax: z.number().min(0).max(1),
    cfar95MaxPctOfSpend: z.number().min(0).max(1).nullable(),
  }),
  substitution: z.object({
    from: z.literal('corn'),
    to: z.literal('feed_wheat'),
    meRatio: z.object({ poultry: z.number().positive(), swine: z.number().positive() }),
    hurdlePct: z.number().min(0).max(0.5),
    k: z.number().positive(),
  }),
  fx: z.object({ ndfNoPreTerminate: z.literal(true), rollPeriodNotPredetermined: z.literal(true), docThresholdUsd: z.number().min(0), hedgeLeUnderlying: z.literal(true) }),
  doa: doaSchema,
  carry: z.object({ waccPct: z.number().min(0).max(1), storagePhpPerTMonth: z.number().min(0), shrinkPctPerMonth: z.number().min(0).max(0.1), insurancePctPerMonth: z.number().min(0).max(0.1) }),
  options: z.object({
    volMultiplier: z.number().positive().max(5),
    realizedVolWindowDays: z.number().int().min(10).max(500),
    note: z.string().max(300),
    maxPremiumPct: z.number().min(0).max(50).optional(),
    expiryWarnDays: z.number().int().min(1).max(60).optional(),
    collarCapPct: z.number().min(0).max(50).optional(),
  }),
  margins: z.partialRecord(hedgeRootSchema, z.object({ initialUsdPerLot: z.number().min(0), asOf: isoDateSchema, source: z.string().max(300), modeled: z.literal(true) })),
  defaultBasis: z.partialRecord(commoditySchema, z.record(z.string(), z.object({ usdT: z.number(), note: z.string().max(300) }))),
  hedgeCeilingPct: z.partialRecord(
    commoditySchema,
    z.object({ pct: z.number().min(0).max(100), basis: z.enum(['disclosed', 'proposal']), source: z.string().max(500), includesPhysicalForwards: z.boolean() }),
  ),
  note: z.string().max(500),
})

export const policyPutSchema = z.object({ policy: policyInputSchema, note: z.string().max(300).optional() })

export const budgetPutSchema = z.object({
  fiscalYear: z.number().int().min(2020).max(2040),
  version: z.number().int().positive().optional(),
  rows: z
    .array(
      z.object({
        commodity: commoditySchema,
        month: monthSchema,
        budgetUsdT: z.number().positive(),
        budgetPhpT: z.number().positive(),
        fxAssumption: z.number().positive(),
        components: z.unknown().optional(),
      }),
    )
    .min(1),
})

export const budgetFromStripSchema = z.object({
  fiscalYear: z.number().int().min(2020).max(2040),
  fxAssumption: z.number().positive().optional(),
  commodities: z.array(commoditySchema).optional(),
})

export const supplierInputSchema = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(['trader', 'maltster', 'sugar', 'dairy', 'alcohol', 'domestic', 'other']),
  country: z.string().length(2).nullable().default(null),
  origins: z.array(z.string().length(2)).default([]),
  commodities: z.array(commoditySchema).min(1),
  accredited: z.boolean().default(false),
  notes: z.string().max(1000).nullable().default(null),
  sourceNote: z.string().max(300).nullable().default(null),
})

export const contractInputSchema = z
  .object({
    entityId: businessUnitSchema,
    commodity: commoditySchema,
    supplierId: z.string().nullable().default(null),
    origin: z.string().length(2),
    loadPort: z.string().max(80).nullable().default(null),
    dischargePort: z.string().max(80).nullable().default(null),
    incoterm: z.enum(INCOTERMS),
    quantityT: z.number().positive(),
    tolerancePct: z.number().min(0).max(0.2).default(0.05),
    shipmentStart: isoDateSchema,
    shipmentEnd: isoDateSchema,
    deliveryMonth: monthSchema,
    priceType: z.enum(PRICE_TYPES),
    currency: z.enum(CURRENCIES).default('USD'),
    fixedPrice: z.number().positive().nullable().default(null),
    basis: z.number().nullable().default(null),
    futuresRoot: hedgeRootSchema.nullable().default(null),
    futuresMonth: monthSchema.nullable().default(null),
    indexRef: z.string().max(80).nullable().default(null),
    fxRateLocked: z.number().positive().nullable().default(null),
    quotaBucket: z.enum(QUOTA_BUCKETS).default('na'),
    vessel: z.string().max(80).nullable().default(null),
    notes: z.string().max(1000).nullable().default(null),
  })
  .refine((c) => c.priceType !== 'fixed' || (c.fixedPrice != null && c.fixedPrice > 0), { message: 'a fixed-price contract needs fixedPrice > 0' })
  .refine((c) => c.priceType !== 'basis' || (c.basis != null && c.futuresRoot != null && c.futuresMonth != null), { message: 'a basis contract needs basis, futuresRoot and futuresMonth' })
  .refine((c) => c.shipmentStart <= c.shipmentEnd, { message: 'shipmentStart ≤ shipmentEnd' })
  .refine((c) => c.deliveryMonth >= c.shipmentStart.slice(0, 7), { message: 'deliveryMonth on or after the shipment start month' })
  .refine((c) => !QUOTA_LINES.includes(c.commodity) || c.origin === 'PH' || c.quotaBucket !== 'na', { message: 'imported corn and sugar contracts must state the quota bucket (in or out)' })

export const fixationInputSchema = z.object({
  fixedAt: isoDateSchema,
  tonnes: z.number().positive(),
  futuresPrice: z.number().positive(),
  note: z.string().max(300).nullable().default(null),
})

export const inventoryInputSchema = z.object({
  entityId: businessUnitSchema,
  commodity: commoditySchema,
  asOf: isoDateSchema,
  location: z.string().min(1).max(80),
  tonnes: z.number().min(0),
  avgCostPhpT: z.number().positive().nullable().default(null),
  source: z.string().max(120).default('manual'),
})

const SHARE_EPS = 1e-6
export const hedgeInputSchema = z
  .object({
    entityId: businessUnitSchema.nullable().default(null),
    commodity: commoditySchema,
    instrument: z.enum(HEDGE_INSTRUMENTS),
    root: hedgeRootSchema,
    contractMonth: monthSchema,
    side: z.enum(['buy', 'sell']),
    lots: z.number().positive(),
    notionalUsd: z.number().positive().nullable().default(null),
    price: z.number().positive(),
    strike: z.number().positive().nullable().default(null),
    premium: z.number().min(0).nullable().default(null),
    delta: z.number().min(-1).max(1).default(1),
    deltaSource: z.enum(['linear', 'black76', 'manual']).default('linear'),
    tradeDate: isoDateSchema,
    counterparty: z.string().max(120).nullable().default(null),
    linkedMonths: z.array(z.object({ month: monthSchema, share: z.number().min(0).max(1) })).min(1),
    executedVia: z.enum(['SMC', 'bank', 'broker']).default('SMC'),
    docThresholdMet: z.boolean().nullable().default(null),
    ndfNoPreterminate: z.boolean().default(true),
    notes: z.string().max(1000).nullable().default(null),
    /** 'broker' = the premium is a broker's quote: its implied vol is solved at booking and prices every later mark. */
    quoteSource: z.enum(QUOTE_SOURCES).nullable().default(null),
  })
  .refine((h) => Math.abs(h.linkedMonths.reduce((s, m) => s + m.share, 0) - 1) <= SHARE_EPS, { message: 'linkedMonths shares must sum to 1' })
  .refine((h) => !h.instrument.startsWith('option') || (h.strike != null && h.premium != null), { message: 'an option needs strike and premium' })
  .refine((h) => !(h.instrument === 'option_call' || h.instrument === 'option_put') || h.side === 'buy', { message: 'a written option is booked only as a collar leg (POST /hedges/collar): the group buys calls, and sells a put only to pay for its call' })
  .refine((h) => h.quoteSource !== 'broker' || (h.instrument.startsWith('option') && (h.premium ?? 0) > 0), { message: 'a broker quote is an option premium above 0' })
  .refine((h) => !h.instrument.startsWith('fx_') || (h.notionalUsd != null && h.root === 'USDPHP'), { message: 'an FX hedge needs notionalUsd and root USDPHP' })
  .refine((h) => h.instrument.startsWith('fx_') || h.root !== 'USDPHP', { message: 'a commodity hedge cannot use the USDPHP root' })

/**
 * POST /hedges/collar: a bought call (the cap) and a sold put (the floor) on the same contract, lots
 * and linked months, booked as two legs sharing one structure id in one transaction. Premiums are
 * per unit of the root's quote; the net premium (call − put) may be ≥ 0 (a cost) or < 0 (a credit).
 */
export const collarInputSchema = z
  .object({
    entityId: businessUnitSchema.nullable().default(null),
    commodity: commoditySchema,
    root: hedgeRootSchema,
    contractMonth: monthSchema,
    lots: z.number().positive(),
    /** The futures price at trade. */
    price: z.number().positive(),
    callStrike: z.number().positive(),
    callPremium: z.number().min(0),
    putStrike: z.number().positive(),
    putPremium: z.number().min(0),
    tradeDate: isoDateSchema,
    counterparty: z.string().max(120).nullable().default(null),
    linkedMonths: z.array(z.object({ month: monthSchema, share: z.number().min(0).max(1) })).min(1),
    executedVia: z.enum(['SMC', 'bank', 'broker']).default('SMC'),
    quoteSource: z.enum(QUOTE_SOURCES).default('model'),
    notes: z.string().max(1000).nullable().default(null),
  })
  .refine((c) => c.root !== 'USDPHP', { message: 'a collar is written on a commodity future' })
  .refine((c) => c.putStrike < c.callStrike, { message: 'the put strike (floor) must sit below the call strike (cap)' })
  .refine((c) => Math.abs(c.linkedMonths.reduce((s, m) => s + m.share, 0) - 1) <= SHARE_EPS, { message: 'linkedMonths shares must sum to 1' })
export type CollarInput = z.output<typeof collarInputSchema>

/** The stance of advice on an approval (088 proc_advice). */
export const ADVICE_STANCES = ['support', 'oppose', 'note'] as const
export type AdviceStance = (typeof ADVICE_STANCES)[number]

/** Advice a persona without authority on the ladder gives on an approval; it never moves the approval. */
export interface Advice {
  id: number
  approvalId: number
  persona: Persona
  stance: AdviceStance
  note: string
  createdAt: string
  tag: 'live' | 'DEMO'
}

/** Who may advise on which ladder: the Head of Procurement (the Procurement Director) on derivatives, where it holds no authority. */
export const ADVISORS: Record<ApprovalLadder, readonly Persona[]> = { physical: [], derivative: ['head_procurement'] }
/** States an approval takes advice in: while a decision is still open. */
export const ADVICE_STATES: readonly ProcState[] = ['submitted', 'escalated']

/** May the persona advise on an approval on this ladder in this state? */
export function canAdvise(persona: Persona, ladder: ApprovalLadder, state: ProcState): boolean {
  return ADVISORS[ladder].includes(persona) && ADVICE_STATES.includes(state)
}

/** POST /approvals/:id/advice (persona from the header). */
export const adviceSchema = z.object({
  stance: z.enum(ADVICE_STANCES),
  note: z.string().trim().min(1).max(1000),
})

export const approvalCreateSchema = z.object({
  subjectType: z.enum(APPROVAL_SUBJECTS),
  subjectId: z.string().min(1),
  evidence: z.record(z.string(), z.unknown()).default({}),
  note: z.string().max(1000).optional(),
})

/** POST /approvals/from-recommendation: the desk accepts a Strategy recommendation (draft + submit in one step; persona from the header). */
export const approvalFromRecommendationSchema = z.object({
  recommendationId: z.number().int().positive(),
  note: z.string().max(1000).nullable().default(null),
})

export const transitionSchema = z.object({
  reason: z.string().max(1000).nullable().default(null),
  actorNote: z.string().max(120).optional(),
})

export const decisionInputSchema = z.object({
  commodity: commoditySchema,
  entityId: businessUnitSchema.nullable().default(null),
  kind: z.enum(['recommendation', 'override', 'committee']),
  targetMonth: monthSchema,
  action: z.enum(DECISION_ACTIONS),
  tonnes: z.number().min(0),
  rationale: z.string().max(2000),
  signals: z.record(z.string(), z.unknown()).default({}),
  overrideOf: z.string().nullable().default(null),
  reasonCode: z.string().max(40).nullable().default(null),
})

export const landedParamsPutSchema = z.object({
  commodity: commoditySchema,
  origin: z.string().length(2).nullable().default(null),
  insurancePct: z.number().min(0).max(0.05),
  wharfagePhpT: z.number().min(0),
  handlingPhpT: z.number().min(0).nullable(),
  portDuesUsdT: z.number().min(0),
  brokeragePhpT: z.number().min(0),
  sraFeePhpT: z.number().min(0),
  shrinkPct: z.number().min(0).max(0.1),
  inlandPhpT: z.number().min(0),
  financeDays: z.number().int().min(0).max(365),
  financeRate: z.number().min(0).max(0.5),
  vatExempt: z.boolean(),
  vatNote: z.string().max(300).nullable().default(null),
  demurrageExpPhpT: z.number().min(0),
  dischargeRateTDay: z.number().positive().nullable().default(null),
  demurrageUsdDay: z.number().min(0).nullable().default(null),
  source: z.string().max(300),
  modeled: z.boolean().default(true),
})

export const tariffPutSchema = z.object({
  commodity: commoditySchema,
  hsCode: z.string().min(4).max(12),
  regime: z.enum(TARIFF_REGIMES),
  quotaBucket: z.enum(QUOTA_BUCKETS),
  ratePct: z.number().min(0).max(100),
  validFrom: isoDateSchema,
  validTo: isoDateSchema.nullable().default(null),
  source: z.string().max(300),
  sourceUrl: z.url().nullable().default(null),
  confidence: z.enum(['high', 'medium', 'low']),
  note: z.string().max(300).optional(),
})

export const freightRoutePutSchema = z.object({
  origin: z.string().min(2).max(40),
  originLabel: z.string().max(80),
  dischargePort: z.string().max(80),
  proxySeries: z.string().max(60).nullable().default(null),
  distanceFactor: z.number().min(1).max(3),
  parcelPremiumUsdT: z.number().min(0),
  bunkerBeta: z.number().min(0).nullable().default(null),
  fixedUsdT: z.number().min(0).nullable().default(null),
  lowUsdT: z.number().min(0).nullable().default(null),
  highUsdT: z.number().min(0).nullable().default(null),
  vesselClass: z.string().max(40),
  confidence: z.enum(['high', 'medium', 'low']),
  note: z.string().max(300).nullable().default(null),
})

export const landedCostQuoteSchema = z.object({
  commodity: commoditySchema,
  origin: z.string().length(2),
  month: monthSchema,
  quotaBucket: z.enum(QUOTA_BUCKETS).optional(),
  fxKind: z.enum(['spot', 'forward', 'budget']).optional(),
  asOf: isoDateSchema.optional(),
  entityId: businessUnitSchema.optional(),
  /** What-if overrides of the resolved input (never persisted). */
  overrides: z.record(z.string(), z.unknown()).optional(),
})

/** CFO override of a modeled figure (persona-stamped, audited, no PIN). */
export const overrideSchema = z.object({
  kind: z.enum(['requirement', 'coefficient']),
  /** Derivation anchor id (requirement) or coefficient id. */
  target: z.string().min(1).max(120),
  value: z.number(),
  note: z.string().max(500).nullable().default(null),
})

// ---------------------------------------------------------------------------
// API response types of the domain endpoints (every GET carries `provenance`)
// ---------------------------------------------------------------------------

export interface ProcMeta {
  commodities: ProcCommoditySpec[]
  businessUnits: BusinessUnit[]
  buckets: typeof HORIZON_BUCKETS
  personas: { id: Persona; label: string; physicalLimitPhp: number | null; derivativeLimitPhp: number | null }[]
  policyVersion: number
  authenticated: false
  demo: { seeded: boolean; db: string }
  provenance: Provenance
}

export interface PersonaResponse {
  persona: Persona
  authenticated: false
  note: string
  limitsPhp: { physical: number | null; derivative: number | null }
  actions: Record<ProcState, ProcAction[]>
}

export interface RequirementsResponse {
  rows: RequirementLine[]
  resolved: ResolvedRequirement[]
  coefficients: Coefficient[]
  provenance: Provenance
}

export interface CoverageResponse {
  ladders: CoverageLadder[]
  pool: PoolCoverage | null
  policyVersion: number
  provenance: Provenance
}

export interface LandedCostResponse {
  result: LandedCostResult | null
  inputs: LandedCostInput | null
  alternatives: { origin: string; ddpMillPhpT: number | null; effectiveCostPhpT: number | null; missing: string[] }[]
  provenance: Provenance
}

export interface PriceSnapshot {
  root: HedgeRoot | null
  months: { month: string; settle: number | null; source: string | null; asOf: string | null }[]
  front: { price: number; asOf: string; source: string } | null
  fx: { usdPhp: number | null; audPhp: number | null; asOf: string | null; source: string }
  /** The caveat shown beside the prices (a proxy root, a cash-only series, no reference price); null when there is none. */
  note: string | null
}

export interface ExposureView {
  asOf: string
  byCommodity: {
    commodity: ProcCommodityId
    openTonnesByMonth: { month: string; openT: number; r50: number }[]
    hedgeMtmUsd: number | null
    hedgeMtmPhp: number | null
    contractMtmUsd: number | null
    realisedYtdUsd: number | null
    ppvVsBudgetPhp: number | null
    ppvSplit: { price: number; basis: number; freight: number; fx: number; volume: number } | null
    marginStressUsd: number | null
  }[]
  prices: PriceSnapshot[]
  provenance: Provenance
}

export interface AuditVerifyResponse {
  ok: boolean
  rows: number
  brokenAt: number | null
  head: string | null
}

export interface DecisionBacktest {
  commodity: ProcCommodityId | 'all'
  n: number
  scored: number
  meanVsRatablePhpT: number | null
  meanVsBudgetPhpT: number | null
  meanVsCurvePhpT: number | null
  pBeatRatable: number | null
  ci95: [number, number] | null
  worstYear: string | null
  provenance: Provenance
}

/** Error bodies the procurement API answers with (besides zod 400s and 401 admin_required). */
export type ProcErrorBody =
  | { error: 'doa_exceeded'; requiredTier: Persona; limitPhp: number | null; limitUsd: number | null; ladder: ApprovalLadder }
  | { error: 'maker_checker' }
  | { error: 'approver_cannot_execute'; message?: string }
  | { error: 'invalid_transition'; from: ProcState; action: ProcAction | 'advise' }
  | { error: 'persona_not_allowed' }
  | { error: 'invalid_persona'; allowed: readonly Persona[] }
  | { error: 'no_reference_price'; message: string }
  | { status: 'module_disabled'; module: 'procurement'; message?: string }
