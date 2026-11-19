import {
  BUCKET_KEYS,
  HEDGE_ROOT_SPECS,
  ORIGIN_LABEL,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  TERMINAL_STATES,
  addMonths,
  bandFor,
  isPersona,
  type Actor,
  type ApprovalLadder,
  type ApprovalSubject,
  type AuditVerifyResponse,
  type BucketKey,
  type ContractStatus,
  type CoverageStatus,
  type DoaPolicy,
  type FigureState,
  type HardRules,
  type HedgeInstrument,
  type HedgeRoot,
  type HedgeStatus,
  type Inventory,
  type Persona,
  type PolicyBand,
  type PolicyInstrument,
  type ProcAction,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcState,
  type RequirementSource,
} from '@shared/procurement'
import { deskItemOf } from '../deskQueue'
import { coverageTone, type ApprovalRow, type BookView, type ContractRow, type CoverageCell, type HedgeRow, type MtmRow, type SupplierRow } from '@shared/procurement-views'
import { MONTH_CODES } from '@shared/universe'
import type { WaterfallChartLeg } from '../../../charts'
import { monthLabel } from '../../../charts'
import { fmtDate, fmtKt, fmtNum, fmtPct, fmtPerTonne, fmtPhpCompact, fmtQuote, fmtUsdCompact } from '../../../design/format'
import type { ChipTone } from '../../../ui'
import type { RuleSpec } from '../../settings/procurement-policy'
import type { BookTab } from '../tabs'

// PURE helpers of the Book page (no React, no DOM): status → chip-tone maps, the hedge wording
// (symbol, price in the root's own unit, size), the approval filter, the concentration
// arithmetic, the audit-chain chip, the ladder status line, the month drill-down lookup, the
// MTM variance-split legs and the lines the server left unmarked. Three decisions: the supplier
// shares are the server's and the origin shares are computed here from the contract rows (the
// server serves no per-origin share yet), over the server's statuses and twelve-month window but
// as a second implementation — so the suppliers panel names where each number comes from; the
// "open" approval filter is every non-terminal state (the hub's TERMINAL_STATES), so a draft
// awaiting submission and an approved item awaiting execution both count as open work; and the
// seed-command state is scoped per tab (the registers for Positions and Approvals, the ladders
// for Coverage & MTM, never for Audit & policy), so served coverage is never hidden behind it.

export const SEED_COMMAND = 'DB_PATH=data/demo.db npm run proc:seed-demo'

/** Derivation id the BFF serves for the budget FX rate (views.ts FX_BUDGET_ID): the one figure on the policy panel with a drawer. */
export const FX_BUDGET_DERIVATION_ID = 'fx_budget_rate'

export const CONTRACT_STATUS_TONE: Record<ContractStatus, ChipTone> = {
  draft: 'neutral',
  submitted: 'moderate',
  approved: 'strong',
  open: 'strong',
  shipped: 'brand',
  delivered: 'neutral',
  cancelled: 'avoid',
}

export const HEDGE_STATUS_TONE: Record<HedgeStatus, ChipTone> = {
  draft: 'neutral',
  submitted: 'moderate',
  approved: 'strong',
  open: 'strong',
  closed: 'neutral',
  expired: 'neutral',
  cancelled: 'avoid',
}

export const APPROVAL_STATE_TONE: Record<ProcState, ChipTone> = {
  draft: 'neutral',
  submitted: 'moderate',
  escalated: 'watch',
  approved: 'strong',
  rejected: 'avoid',
  withdrawn: 'neutral',
  executed: 'neutral',
  superseded: 'neutral',
}

export const INSTRUMENT_LABEL: Record<HedgeInstrument, string> = {
  futures: 'Futures',
  option_call: 'Call option',
  option_put: 'Put option',
  swap: 'Swap',
  fx_forward: 'FX forward',
  fx_ndf: 'FX NDF',
  fx_option: 'FX option',
}

export const POLICY_INSTRUMENT_LABEL: Record<PolicyInstrument, string> = {
  physical_fixed: 'fixed physical',
  physical_basis: 'basis physical',
  futures: 'futures',
  swap: 'swap',
  call: 'call',
  collar: 'collar',
}

export const LADDER_SHORT: Record<ApprovalLadder, string> = { physical: 'Physical', derivative: 'Derivative & FX' }

export const SUBJECT_LABEL: Record<ApprovalSubject, string> = {
  contract: 'Contract',
  hedge: 'Hedge',
  budget: 'Budget',
  supplier_award: 'Supplier award',
  policy_exception: 'Policy exception',
}

/** Button wording of the governance actions on the approvals queue (an item is submitted for approval, not sent to a committee). */
export const APPROVAL_ACTION_LABEL: Record<ProcAction, string> = {
  submit: 'Submit',
  approve: 'Approve',
  reject: 'Reject',
  escalate: 'Escalate',
  withdraw: 'Withdraw',
  execute: 'Execute',
  supersede: 'Supersede',
}

const COVERAGE_CHIP: Record<ReturnType<typeof coverageTone>, ChipTone> = { pos: 'strong', neg: 'avoid', watch: 'watch', muted: 'neutral' }

/** Chip tone of a ladder month's status (the views contract's tone, mapped onto the chip palette). */
export const coverageChipTone = (status: CoverageStatus): ChipTone => COVERAGE_CHIP[coverageTone(status)]

/** A requirement's resolved source as a figure state: plan rows are client figures, actuals are actual, anything else is modeled. */
export function figureStateOfSource(source: RequirementSource | null): FigureState {
  return source === 'plan' ? 'client' : source === 'actual' ? 'actual' : 'modeled'
}

/** The origin's name when it is one of the hub's codes, else the code as stored. */
export const originName = (code: string): string => (ORIGIN_LABEL as Record<string, string>)[code] ?? code

/** Signed compact dollars for a P&L figure: +$52.5K / −$103.1K / $0. */
export function fmtUsdCompactSigned(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `${n > 0 ? '+' : ''}${fmtUsdCompact(n)}`
}

/** 'ZCH27' for a commodity root; the FX leg has no listed cycle, so it reads 'USD/PHP May ’27'. */
export function contractSymbol(root: HedgeRoot, month: string): string {
  const m = Number(month.slice(5, 7))
  if (HEDGE_ROOT_SPECS[root].kind === 'fx') return `USD/PHP ${monthLabel(month)}`
  if (!(m >= 1 && m <= 12)) return `${root} ${monthLabel(month)}`
  return `${root}${MONTH_CODES[m - 1]}${month.slice(2, 4)}`
}

/** A hedge price in the root's own unit: cents for CBOT grains and ICE sugar, dollars per short ton for meal, pesos per dollar (3 decimals, '₱/$') for the FX leg; an em dash without a unit when missing. */
export function fmtHedgePrice(v: number | null | undefined, root: HedgeRoot): string {
  const spec = HEDGE_ROOT_SPECS[root]
  if (spec.kind !== 'fx') return fmtQuote(v, spec.unitLabel)
  return v == null || !Number.isFinite(v) ? '—' : `${fmtNum(v, 3)} ${spec.unitLabel}`
}

/** Title of the "via …" chip: only the group's own treasury route carries the "desk never trades derivatives" explanation. */
export const EXECUTED_VIA_TITLE: Record<HedgeRow['executedVia'], string> = {
  SMC: 'Executed through group treasury: the desk never trades derivatives itself',
  bank: 'Executed with a bank counterparty on treasury’s instruction',
  broker: 'Executed through a broker on treasury’s instruction',
}

/** '150 lots · 19.1 kt' for a commodity leg, 'notional $10.0M' for an FX leg (no tonnes). */
export function hedgeSizeText(h: Pick<HedgeRow, 'lots' | 'tonnes' | 'notionalUsd' | 'root'>): string {
  if (HEDGE_ROOT_SPECS[h.root].kind === 'fx') return `notional ${fmtUsdCompact(h.notionalUsd)}`
  return `${fmtNum(h.lots, 0)} lots · ${fmtKt(h.tonnes)}`
}

export function linkedMonthsText(months: { month: string; share: number }[]): string {
  return months.length ? months.map((l) => `${monthLabel(l.month)} ${fmtPct(l.share, 0)}`).join(', ') : '—'
}

export function windowText(w: { from: string | null; to: string | null }): string {
  if (!w.from && !w.to) return '—'
  return `${fmtDate(w.from)} → ${fmtDate(w.to)}`
}

export const isOpenState = (s: ProcState): boolean => !TERMINAL_STATES.includes(s)

export type ApprovalFilter = 'mine' | 'open' | 'closed' | 'all'
export const APPROVAL_FILTERS: readonly { value: ApprovalFilter; label: string }[] = [
  { value: 'mine', label: 'Needs me' },
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]

/** The rows under a filter; 'mine' = what waits on the persona (deskQueue.ts: a decision open to it, or advice asked of it). */
export function filterApprovals(rows: ApprovalRow[], filter: ApprovalFilter, persona?: Persona): ApprovalRow[] {
  if (filter === 'all') return rows
  if (filter === 'mine') return persona ? rows.filter((r) => deskItemOf(r, persona) != null) : []
  return rows.filter((r) => isOpenState(r.state) === (filter === 'open'))
}

/** The approval row as the BFF serves it: the shared row plus every refused action's sentence (server ApprovalResponseRow; optional here until the shared contract carries it). */
export type ServedApprovalRow = ApprovalRow & { blocked?: Partial<Record<ProcAction, string>> }

const DECISION_STATES: ReadonlySet<ProcState> = new Set(['submitted', 'escalated'])

/**
 * The sentence shown beside the row's actions: for a terminal state (executed, rejected, withdrawn,
 * superseded) "No further action: <state>" — the chain has ended for every persona, and the server's
 * headline there is only its invalid_transition sentence for the first refused action ("Approve is
 * not available from executed"), which would read as a refusal under the action the desk just took;
 * else the server's headline when the persona can do nothing, else — for an item awaiting a decision
 * that an approver of its ladder may not approve — the server's reason for refusing the approval (the
 * Head of Procurement sees "Exceeds the … limit — requires CFO" next to Reject and Escalate).
 * `onLadderChain` is whether the persona sits on the ladder's DOA chain at all (canEverApprove): the
 * desk never reads "cannot approve" under the Withdraw button of an item it submitted. Null when
 * nothing needs saying.
 */
export function actionNote(row: Pick<ServedApprovalRow, 'state' | 'allowedActions' | 'blockedReason' | 'blocked'>, onLadderChain: boolean): string | null {
  if (!isOpenState(row.state)) return `No further action: ${row.state}`
  if (row.blockedReason) return row.blockedReason
  if (onLadderChain && DECISION_STATES.has(row.state) && !row.allowedActions.includes('approve')) return row.blocked?.approve ?? null
  return null
}

/** Whether the persona is on the DOA chain of the ladder (the personas who could ever approve on it). */
export function canEverApprove(chains: Pick<DoaPolicy, 'chains'>['chains'], ladder: ApprovalLadder, persona: Persona): boolean {
  return (chains[ladder] ?? []).includes(persona)
}

/** The contract statuses that count as volume on the suppliers panel (the server's VOLUME_CONTRACT). */
const VOLUME_STATUSES: ReadonlySet<ContractStatus> = new Set(['approved', 'open', 'shipped', 'delivered'])
const SHARE_MONTHS = 12

/** Share of the next twelve months' contracted tonnes per origin, largest first — computed from the contract rows on the page (the server's statuses and window, a second implementation until the BFF serves a per-origin share). */
export function originShares(contracts: Pick<ContractRow, 'origin' | 'status' | 'volumeT' | 'deliveryMonth'>[], asOf: string): { origin: string; share: number }[] {
  const from = asOf.slice(0, 7)
  const to = addMonths(from, SHARE_MONTHS - 1)
  const window = contracts.filter((c) => VOLUME_STATUSES.has(c.status) && c.deliveryMonth >= from && c.deliveryMonth <= to)
  const total = window.reduce((s, c) => s + c.volumeT, 0)
  if (!(total > 0)) return []
  const byOrigin = new Map<string, number>()
  for (const c of window) byOrigin.set(c.origin, (byOrigin.get(c.origin) ?? 0) + c.volumeT)
  return [...byOrigin.entries()].map(([origin, t]) => ({ origin, share: t / total })).sort((a, b) => b.share - a.share)
}

export interface Concentration {
  topSupplier: { name: string; share: number } | null
  topOrigin: { origin: string; share: number } | null
  /** The top origin's share exceeds the hard rule originMaxShare. */
  originBreach: boolean
}

export function concentration(suppliers: Pick<SupplierRow, 'name' | 'volumeShare12m'>[], origins: { origin: string; share: number }[], originMaxShare: number): Concentration {
  let topSupplier: Concentration['topSupplier'] = null
  for (const s of suppliers) if (s.volumeShare12m != null && (topSupplier == null || s.volumeShare12m > topSupplier.share)) topSupplier = { name: s.name, share: s.volumeShare12m }
  const topOrigin = origins[0] ?? null
  return { topSupplier, topOrigin, originBreach: topOrigin != null && topOrigin.share > originMaxShare }
}

/** The audit-chain chip: verified with the head's last six hex digits, broken at a row, or not verified at all. */
export function chainChip(verify: AuditVerifyResponse | null): { tone: ChipTone; text: string } {
  if (!verify) return { tone: 'neutral', text: 'Not verified' }
  if (verify.ok) return { tone: 'strong', text: verify.head ? `Chain verified · head …${verify.head.slice(-6)}` : 'Chain verified · empty' }
  return { tone: 'avoid', text: verify.brokenAt != null ? `Chain broken at #${verify.brokenAt}` : 'Chain broken' }
}

export function ladderStatusCounts(cells: Pick<CoverageCell, 'status'>[]): { below: number; above: number; capped: number } {
  let below = 0
  let above = 0
  let capped = 0
  for (const c of cells) {
    if (c.status === 'below_min') below++
    else if (c.status === 'above_max') above++
    else if (c.status === 'capped') capped++
  }
  return { below, above, capped }
}

const plural = (n: number, word: string) => `${fmtNum(n, 0)} ${word}${n === 1 ? '' : 's'}`

/** Text, never colour alone: '2 months below min · 0 above max · 1 capped at P10'. */
export function ladderStatusLine(cells: Pick<CoverageCell, 'status'>[]): string {
  const { below, above, capped } = ladderStatusCounts(cells)
  return `${plural(below, 'month')} below min · ${fmtNum(above, 0)} above max · ${fmtNum(capped, 0)} capped at P10`
}

/** A ladder is modeled when any month's P50 came from the model (a null source is modeled too, as figureStateOfSource reads it); all plan and actual months make it a client / actual figure. */
export function ladderModeled(cells: Pick<CoverageCell, 'sourceUsed'>[]): boolean {
  return cells.some((c) => figureStateOfSource(c.sourceUsed) === 'modeled')
}

/** The server's '·'-joined provenance note as distinct sentences (empty when there is none). */
export function provenanceNotes(note: string | null | undefined): string[] {
  const parts = (note ?? '')
    .split(' · ')
    .map((s) => s.trim())
    .filter(Boolean)
  return [...new Set(parts)]
}

export interface UnmarkedLine {
  line: ProcCommodityId
  /** Why the server served no MTM row: its own sentence when it wrote one, else what the ladder shows. */
  reason: string
}

/**
 * Ladder lines without an MTM row. The server withholds a mark with a note '<Line> MTM not
 * served: <why>' (views.ts mtmRow) and skips a ladder with no requirement at all without one, so
 * the reason is the served sentence, 'no requirement to mark', or a pointer to the server notes.
 */
export function unmarkedLines(view: Pick<BookView, 'ladders' | 'mtm' | 'provenance'>): UnmarkedLine[] {
  const marked = new Set(view.mtm.map((m) => m.line))
  const notes = provenanceNotes(view.provenance.note)
  return view.ladders
    .filter((l) => !marked.has(l.commodity))
    .map((l) => {
      const prefix = `${PROC_COMMODITIES[l.commodity].label} MTM not served: `
      const served = notes.find((n) => n.startsWith(prefix))
      const reason = served ? served.slice(prefix.length) : l.cells.some((c) => c.r50 > 0) ? 'see the server notes at the top of the page' : 'no requirement to mark'
      return { line: l.commodity, reason }
    })
}

/** The MTM footer's first cell: the total covers only the marked lines. */
export const markedTotalLabel = (n: number): string => `Total of the ${plural(n, 'marked line')}`

export interface LinkedRows {
  contracts: ContractRow[]
  hedges: HedgeRow[]
  inventory: Inventory[]
}

/** The book rows a ladder month links to (the engine keeps the ids on the cell). */
export function linkedRows(cell: Pick<CoverageCell, 'contractIds' | 'hedgeIds' | 'inventoryIds'>, view: Pick<BookView, 'contracts' | 'hedges' | 'inventory'>): LinkedRows {
  const pick = <T extends { id: string }>(ids: string[], rows: T[]): T[] => ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is T => r != null)
  return { contracts: pick(cell.contractIds, view.contracts), hedges: pick(cell.hedgeIds, view.hedges), inventory: pick(cell.inventoryIds, view.inventory) }
}

const SPLIT_KEYS = [
  ['price', 'Price'],
  ['basis', 'Basis'],
  ['freight', 'Freight'],
  ['fx', 'FX vs budget'],
  ['volume', 'Volume'],
] as const

/** The variance split as waterfall legs (adverse-positive, every leg modeled: the split is attributed from factor shares). */
export function varianceLegs(row: Pick<MtmRow, 'varianceSplit'>): WaterfallChartLeg[] {
  const s = row.varianceSplit
  if (!s) return []
  return SPLIT_KEYS.map(([key, label]) => ({ key, label, phpT: s[key], modeled: true, note: key === 'basis' && s.basis === 0 ? '0 until a fixed basis is observed (policy default on both sides)' : null }))
}

/**
 * The total the split waterfall draws: the stored physical variance, or the legs' own sum when
 * the two differ by less than one peso (a sub-peso gap is rounding, not a missing leg — the chart
 * would otherwise name a "₱0 off" difference).
 */
export function splitTotal(row: Pick<MtmRow, 'physicalVariancePhp' | 'varianceSplit'>): number {
  const legSum = varianceLegs(row).reduce((s, l) => s + l.phpT, 0)
  return row.varianceSplit && Math.abs(legSum - row.physicalVariancePhp) < 1 ? legSum : row.physicalVariancePhp
}

export interface MtmTotals {
  physicalBudgetPhp: number
  physicalCurrentPhp: number
  physicalVariancePhp: number
  hedgeRealisedPhp: number
  hedgeMtmPhp: number
  netPhp: number
}

export function mtmTotals(rows: MtmRow[]): MtmTotals {
  const t: MtmTotals = { physicalBudgetPhp: 0, physicalCurrentPhp: 0, physicalVariancePhp: 0, hedgeRealisedPhp: 0, hedgeMtmPhp: 0, netPhp: 0 }
  for (const r of rows) {
    t.physicalBudgetPhp += r.physicalBudgetPhp
    t.physicalCurrentPhp += r.physicalCurrentPhp
    t.physicalVariancePhp += r.physicalVariancePhp
    t.hedgeRealisedPhp += r.hedgeRealisedPhp
    t.hedgeMtmPhp += r.hedgeMtmPhp
    t.netPhp += r.netPhp
  }
  return t
}

/** A basis series' y-axis formatter from its unit. */
export function basisFormatter(unit: string): (v: number) => string {
  if (/^USD\s*\/\s*t$/i.test(unit)) return (v) => fmtPerTonne(v, 'USD')
  if (/^PHP\s*\/\s*t$/i.test(unit)) return (v) => fmtPerTonne(v, 'PHP')
  if (unit.startsWith('¢')) return (v) => fmtQuote(v, unit)
  return (v) => `${fmtNum(v, 2)} ${unit}`
}

/** Basis series are monthly ('YYYY-MM'); the date axis wants a calendar date, so each month reads as its first day. */
export function basisDates(dates: string[]): string[] {
  return dates.map((d) => (d.length === 7 ? `${d}-01` : d))
}

export function hasDemoRows(view: Pick<BookView, 'demo' | 'contracts' | 'hedges' | 'suppliers' | 'approvals'>): boolean {
  return view.demo.seeded || [...view.contracts, ...view.hedges, ...view.suppliers, ...view.approvals].some((r) => r.tag === 'DEMO')
}

/** No contracts, hedges or approvals at all: the registers have nothing to show. */
export function isBookEmpty(view: Pick<BookView, 'contracts' | 'hedges' | 'approvals'>): boolean {
  return view.contracts.length === 0 && view.hedges.length === 0 && view.approvals.length === 0
}

/**
 * Whether the tab shows the seed command instead of its panels: Positions and Approvals when
 * the registers are empty; Coverage & MTM only when there is no ladder either (plan volumes
 * and stock counts make a ladder before any contract exists, and a coverage alert may route
 * here); Audit & policy never (there is always a policy and an audit trail).
 */
export function showsSeedState(view: Pick<BookView, 'contracts' | 'hedges' | 'approvals' | 'ladders'>, tab: BookTab): boolean {
  if (tab === 'governance' || !isBookEmpty(view)) return false
  return tab !== 'coverage' || view.ladders.length === 0
}

/** The approval evidence snapshot as label/value rows (nested values as JSON). */
export function evidenceEntries(evidence: Record<string, unknown>): { key: string; value: string }[] {
  return Object.entries(evidence).map(([key, v]) => ({
    key,
    value: typeof v === 'string' ? v : typeof v === 'number' ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : v == null ? '—' : JSON.stringify(v),
  }))
}

/** A delegation-of-authority limit as text: 0 is no authority on the ladder, null is unlimited (policy-bound). */
export function limitText(limitPhp: number | null, limitUsd: number | null): string {
  if (limitPhp === 0) return 'No authority'
  if (limitPhp == null) return 'Unlimited (policy-bound)'
  return `${fmtPhpCompact(limitPhp)}${limitUsd != null ? ` (≈ ${fmtUsdCompact(limitUsd)})` : ''}`
}

export function bandRows(policy: ProcPolicy, line: ProcCommodityId): { bucket: BucketKey; band: PolicyBand | null }[] {
  return BUCKET_KEYS.map((bucket) => ({ bucket, band: bandFor(policy, line, bucket) }))
}

/** A hard rule's value in its own words: fractions as percentages, the time trigger in business days, the value triggers as percentiles. */
export function ruleText(rules: HardRules, spec: RuleSpec): string {
  const v = rules[spec.key]
  if (spec.fraction) return fmtPct(v, 0)
  if (spec.key === 'timeTriggerBizDays') return `${fmtNum(v, 0)} business days`
  return `P${fmtNum(v, 0)}`
}

/** Who wrote an audit row: the persona's label, the admin PIN holder or a job. */
export function actorLabel(actor: Actor): string {
  if (isPersona(actor)) return PERSONA_LABEL[actor]
  return actor === 'admin' ? 'Admin (PIN)' : 'System (job)'
}

export const hashPrefix = (hash: string | null): string => (hash ? hash.slice(0, 8) : '—')

/** Distinct audit entity kinds, in first-seen order. */
export function auditEntities(rows: { entity: string }[]): string[] {
  return [...new Set(rows.map((r) => r.entity))]
}
