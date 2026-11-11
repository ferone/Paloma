// BFF of the Commodity Procurement pages (contract.md §3.4c, Stage 6 part 1): composes the Stage 5
// services into the view shapes of shared/procurement-views.ts — overviewView (the CFO cockpit),
// requirementsView (the plan matrix), bookView (positions, coverage, MTM, approvals, audit, policy)
// and derivationView (the drawer) — and owns the two row mappers the domain router already serves
// under /policy and /approvals (policyView, approvalRow), moved here so the Book reads the same
// sentences without re-wrapping those paths. Decisions a reader must know:
// - One ladder pass per view: coverageFor({ asOf }) once, handed to exposureView as the mark job
//   does, so the overview status, the book ladders and the MTM never disagree. "Next N months" is
//   the hub's: the first N cells from the as-of month (the requirements matrix spans the as-of
//   month and 23 more; the 12-month figures are the as-of month and 11 more, the window
//   requirements.ts nationalShare compares).
// - A figure that cannot be priced is null with its reason in provenance.note, never 0: a line's
//   budget is the stored row of the month after the as-of month known at the as-of (budgetFor), its
//   landed cost the BUDGET_ORIGINS route for that same month off the one FX resolver's spot, served
//   as the COGS figure (effectiveCostPhpT, what a budget row carries) and only when the price chain
//   is complete (landedCost.ts complete()). An MTM row needs both; a line missing either is left
//   out and named.
// - A requirement cell's state follows its resolved source: 'actual' for an actual row, 'client'
//   for a plan row (an admin plan or a CFO override: the client's figure either way, the chip flip
//   the contract names), 'modeled' for a modeled row (its stamp, if any, read through figureState).
//   Its derivationId is the modeled row's anchor, so the drawer opens on the modeled figure a plan
//   replaced, stamp and all. A line's overview state is the hub's weakest-source rule over its 12
//   resolved months (requirements.ts resolveRequirements: any modeled month keeps the figure
//   Modeled, none leaves it the client's, all actual is Actual), except that a CFO override in
//   force on any of its months flips it to 'client' — the override is the one client hand on the
//   figure and the chip follows it; an asset row applies the same rule over its lines. A window
//   holding fewer than 12 stored months is served as the stored sum and named in the note (the
//   national-share panel annualises instead). The 12-month figures (a line's, an asset's) anchor a
//   window-sum derivation of their own (sumDerivation: Σ of the resolved months with one input per
//   line and month), so the drawer opens on the number that was clicked, never on one business
//   unit's month; the national-share panel keeps the first modeled cell as its anchor because the
//   scale prior lives there.
// - Policy status of a line (ProcOverviewLine's rule): over the next 12 cells a breach beats a
//   binding cap beats in band — a capped cell is read through its breaches (below_min under its
//   lowered floor, above_max over the cap or the P10 cap) — unlike the cell precedence
//   shared/procurement/coverage.ts applies and the six-month hub strip (coverageSummaryAll) keeps.
// - A pinned as-of pins the stores it can: the stock counts (listInventory asOfMax), the group
//   mark (the latest on or before it, else null totals with a note) and the budgets; the open
//   alerts are the live set the latest mark raised, and the note says so. The group PPV YTD is
//   withheld (null, the lines named) when any line with delivered contracts could not be priced: a
//   partial sum would read as the group's variance.
// - The FX tile names the BSP tick only when the resolver's label says BSP (the demo's dated
//   snapshot included, labelled 'snapshot:BSP …'); another spot source leaves bspRate null and
//   travels in the label. 'fx_budget_rate' is derived here from the stored strip (derivationView),
//   so the Modeled budget rate opens a drawer like every other modeled figure.
// - Alert routes follow the contract's IA (path tabs under /procurement/book), the regime strip
//   reads ENSO from macro_series (ENSO_ONI / ENSO_RONI) and the policy events in force on the
//   as-of or starting within 120 days; nothing is invented where a feed has not run (Stage 7).
// - Book rows: a contract's USD value is its fixed price, or the fixed futures leg plus basis with
//   the unfixed share at the stored settle (null without one); hedge marks sit on the premium basis
//   for options (exposure.ts commodityHedgeMtm) and at the spot for FX legs; a closed or expired
//   leg marks at its close (0 for an option that expired worthless) and its realised P&L is
//   converted at the as-of spot, not the close-date rate — one FX tick on every surface, the book
//   note says so; the MTM split's basis is the policy default on both sides, so its basis effect
//   is 0 until a fixed basis is observed (noted); a supplier's contract count is the book its
//   volume share counts (approved, open, shipped, delivered); supplier OTIF is null (no delivery
//   record exists); the basis monitor serves the KE–ZW and Gulf corn series only when the stores
//   hold both legs, else [] with the job that fills them.
import { basename } from 'node:path'
import type { Provenance } from '../../shared/api.js'
import {
  BUSINESS_UNITS,
  HEDGE_ROOT_SPECS,
  ORIGINS,
  PERSONAS,
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  addMonths,
  commoditiesForAsset,
  doaLimitPhp,
  figureState,
  isFxHedge,
  isProcCommodity,
  lotTonnes,
  monthOf,
  monthRange,
  usdEquivalent,
  type AlertKind,
  type Approval,
  type ApprovalLadder,
  type ApprovalSubject,
  type BudgetRow,
  type Coefficient,
  type Contract,
  type CoverageCell,
  type ConfidenceTier,
  type CoverageStatus,
  type Currency,
  type Derivation,
  type DerivationInput,
  type FigureState,
  type Fixation,
  type FxQuote,
  type Hedge,
  type LandedCostResult,
  type Origin,
  type Persona,
  type ProcAction,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcPolicyVersion,
  type RequirementLine,
  type ResolvedRequirement,
  type SourceRef,
} from '../../shared/procurement.js'
import type {
  ApprovalRow,
  BasisSeries,
  BookView,
  CoefficientView,
  ContractRow,
  DoaLimitView,
  FxTile,
  HedgeRow,
  LadderView,
  LandedSnapshot,
  MtmRow,
  NationalShareRow,
  OverrideLogRow,
  PolicyView,
  ProcAlert,
  ProcOverview,
  ProcOverviewLine,
  ProcOverviewRow,
  RegimeFlag,
  RegimeStrip,
  RequirementCell,
  RequirementsView,
  SeasonalityPrior,
  SupplierRow,
} from '../../shared/procurement-views.js'
import { landedCost } from '../../shared/procurement/landedCost.js'
import { procSeries } from '../../shared/procurement/series.js'
import { MONTH_CODES, usdPerTonne, type AssetId } from '../../shared/universe.js'
import { dbPath } from '../db/client.js'
import { readDailyBars } from '../db/repo.js'
import { readMacro } from '../db/shared-repo.js'
import { coverageFor } from './coverage.js'
import { driversView } from './data/drivers.js'
import { commodityHedgeMtm, expiredWorthless, exposureView, fiscalYearOf, fxLegMtmPhp, ppvAttribution, realisedPnlUsd, type PpvComponents } from './exposure.js'
import { FX_FIX, budgetRate, dateOf, fxForward, fxQuoteFor, fxRate, governanceFx } from './fx.js'
import { actionsFor, type GovernanceFx } from './governance.js'
import { BUDGET_ORIGINS, complete, resolveLandedInput } from './landedCost.js'
import { macroLatest, settleFor } from './prices.js'
import type { PolicyEvent } from './reference-data.js'
import * as repo from './repo.js'
import { EMPTY_REQUIREMENTS_NOTE, coefficientDerivation, derivationDetail, nationalShare, overrideAllowed, resolveByEntity, resolveRequirements } from './requirements.js'

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Months the requirements matrix spans and the 12-month figures sum, from the as-of month (hub convention: the first N cells). */
export const REQUIREMENT_MONTHS = 24
export const SUMMARY_MONTHS = 12
/** Policy events starting within this many days ahead of the as-of join the regime strip. */
export const REGIME_LOOKAHEAD_DAYS = 120
/** What the pages read until the strategy engine lands (Stage 9). */
export const NEXT_ACTION_NOTE = 'Strategy arrives in Stage 9: no next action is served yet'
export const SCORECARD_NOTE = 'Track record building: no forecast origin scored yet (Stage 7)'
const ENSO_MISSING = 'no ENSO series stored — run npm run proc:data (Stage 7)'
const SEED_FIX = 'run DB_PATH=data/demo.db npm run proc:seed-demo'
const FX_BUDGET_ID = 'fx_budget_rate'
const ALERTS_NOTE = 'Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of'
const BASIS_SPLIT_NOTE = 'MTM variance split: basis at the policy default on both sides, so the basis effect is 0 until a fixed basis is observed'
const REALISED_FX_NOTE = 'Realised hedge P&L (closed and expired legs) is converted at the as-of spot, not the close-date rate'

export interface ViewOptions {
  /** ISO date (a datetime is truncated); today (UTC) when omitted. */
  asOf?: string
  persona: Persona
}

const today = (): string => new Date().toISOString().slice(0, 10)
const stamp = (persona: Persona) => ({ persona, authenticated: false as const })
/** A provenance whose source list is deduplicated (the composed services name some tables twice). */
const provenance = (source: string, asOf: string | null, extra: Partial<Provenance> = {}): Provenance => ({ source: [...new Set(source.split(' · '))].join(' · '), asOf, ...extra })
/** The newest date among dated values (date parts); null when none. */
const latestDate = (dates: readonly (string | null | undefined)[]): string | null => dates.reduce<string | null>((m, d) => (d && (!m || d.slice(0, 10) > m) ? d.slice(0, 10) : m), null)
/** A number in a sentence without a locale dependency (titles and formulas are byte-stable): integer part grouped, at most `d` decimals, no trailing zeros, typographic minus. */
function num(x: number, d = 4): string {
  const [int, frac = ''] = Math.abs(Number(x.toFixed(d))).toString().split('.')
  return `${x < 0 ? '−' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac ? `.${frac}` : ''}`
}
/** Thousands-grouped integer (rounded). */
const grp = (x: number): string => num(Math.round(x), 0)
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const assetOf = (c: ProcCommodityId): AssetId => PROC_COMMODITIES[c].asset
const isOrigin = (x: string | null): x is Origin => x != null && (ORIGINS as readonly string[]).includes(x)
const utcMs = (date: string): number => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
const plusDays = (date: string, days: number): string => new Date(utcMs(date) + days * 86_400_000).toISOString().slice(0, 10)
const seededDemo = (): boolean => Object.entries(repo.demoCounts()).some(([table, n]) => table !== 'proc_audit_log' && n > 0)
const demoStamp = () => ({ db: basename(dbPath()), seeded: seededDemo() })

// ---------------------------------------------------------------------------
// Approval rows (E's ApprovalRow over the hub's Approval) and the policy view — served by the
// router under /approvals and /policy and reused by the Book
// ---------------------------------------------------------------------------

/** The action whose refusal headlines `blockedReason` when the persona can do nothing: the decision, then the execution, then the rest in table order. */
const HEADLINE_ORDER: readonly ProcAction[] = ['approve', 'execute', 'submit', 'escalate', 'reject', 'withdraw', 'supersede']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CURRENCY_SIGN: Record<Currency, string> = { USD: '$', AUD: 'A$', PHP: '₱' }
const SUBJECT_LABEL: Record<ApprovalSubject, string> = { contract: 'Contract', hedge: 'Hedge', budget: 'Budget', supplier_award: 'Supplier award', policy_exception: 'Policy exception' }
const LADDERS: readonly ApprovalLadder[] = ['physical', 'derivative']
/** 'Mar-2027' */
const monthLabel = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]}-${month.slice(0, 4)}`
/** 'ZCH27' */
const symbolOf = (root: string, month: string): string => `${root}${MONTH_CODES[Number(month.slice(5, 7)) - 1]}${month.slice(2, 4)}`
/** 'futures' · 'call' · 'put' · 'swap' · 'forward' · 'ndf' · 'option' */
const instrumentLabel = (instrument: Hedge['instrument']): string => instrument.replace(/^(fx|option)_/, '').replace(/_/g, ' ')
const isOption = (h: Hedge): boolean => h.instrument.startsWith('option')

/** The contract's price in one phrase: 'ZCH27 + $50/t' (basis), '$420/t fixed', '<index>-linked', 'to be fixed'. */
function priceLine(c: Contract): string {
  if (c.priceType === 'fixed' && c.fixedPrice != null) return `${CURRENCY_SIGN[c.currency]}${num(c.fixedPrice)}/t fixed`
  if (c.priceType === 'basis' && c.futuresRoot && c.futuresMonth) return `${symbolOf(c.futuresRoot, c.futuresMonth)} ${(c.basis ?? 0) < 0 ? '−' : '+'} $${num(Math.abs(c.basis ?? 0))}/t`
  if (c.priceType === 'index') return `${c.indexRef ?? 'index'}-linked`
  return 'to be fixed'
}

/** E's ApprovalRow.title from the stored subject ('Corn 60,000 t US CFR, ZCH27 + $50/t, Mar-2027'); a subject that is not in the book reads as its key. */
function titleFor(a: Approval): string {
  const short = PROC_COMMODITIES[a.commodity].short
  if (a.subjectType === 'contract') {
    const c = repo.getContract(a.subjectId)
    if (c) return `${short} ${grp(c.quantityT)} t ${c.origin} ${c.incoterm}, ${priceLine(c)}, ${monthLabel(c.deliveryMonth)}`
  } else if (a.subjectType === 'hedge') {
    const h = repo.getHedge(a.subjectId)
    if (h && isFxHedge(h)) return `USD/PHP ${instrumentLabel(h.instrument)}, ${h.side} ${h.notionalUsd != null ? `$${grp(h.notionalUsd)}` : `${h.lots} lots`} at ${num(h.price)}, ${monthLabel(h.contractMonth)}`
    if (h) return `${short} ${symbolOf(h.root, h.contractMonth)} ${instrumentLabel(h.instrument)}, ${h.side} ${h.lots} lots, ${monthLabel(h.contractMonth)}`
  }
  return `${SUBJECT_LABEL[a.subjectType]} ${a.subjectId} (${short})`
}

/** An approval as the client reads it: the hub's row, E's ApprovalRow fields and, per persona, the allowed actions, every refusal sentence and the one headline the row shows when nothing is allowed. */
export type ApprovalResponseRow = Approval & ApprovalRow & { blocked: Partial<Record<ProcAction, string>> }

export function approvalRow(a: Approval, persona: Persona, fx: GovernanceFx): ApprovalResponseRow {
  const { allowed, blocked } = actionsFor(a, persona, fx)
  const blockedReason = allowed.length ? null : (HEADLINE_ORDER.map((x) => blocked[x]).find((s) => s != null) ?? null)
  return { ...a, line: a.commodity, asset: assetOf(a.commodity), title: titleFor(a), window: { from: a.windowStart, to: a.windowEnd }, allowedActions: allowed, blocked, blockedReason }
}

/** E's PolicyView with the domain provenance (`fxRate` is null in the one state no USD/PHP rate is stored at all). */
export type PolicyResponse = PolicyView & { provenance: Provenance }

/** A policy version as the client reads it: the budget rate its USD equivalents use (fx.ts budgetRate, Modeled) and the DOA limits of both ladders per persona. */
export function policyView(v: ProcPolicyVersion, asOf: string = today()): PolicyResponse {
  const day = dateOf(asOf)
  const budget = budgetRate(day)
  const fxRate = budget?.usdPhp ?? null
  const limits: DoaLimitView[] = LADDERS.flatMap((ladder) =>
    PERSONAS.map((persona) => {
      const limitPhp = doaLimitPhp(v.policy.doa, ladder, persona)
      return { ladder, persona, limitPhp, limitUsd: usdEquivalent(limitPhp, fxRate) }
    }),
  )
  return {
    version: v.version,
    setAt: v.setAt,
    setBy: v.setBy,
    note: v.note,
    fxRate,
    fxSource: budget?.source ?? `no USD/PHP rate stored on or before ${day} — ${FX_FIX}`,
    limits,
    policy: v.policy,
    provenance: provenance('proc_policy_versions · proc_fx_forwards', v.setAt.slice(0, 10), { modeled: true, note: v.policy.note }),
  }
}

// ---------------------------------------------------------------------------
// Derivations: the stored ones (requirements.ts) plus the budget FX rate derived from the strip
// ---------------------------------------------------------------------------

/** The budget USD/PHP as a derivation of the stored strip (header): the mean of the 1M…12M mids; null without a strip on or before the as-of. */
export function fxBudgetDerivation(asOf: string = today()): Derivation | null {
  const d = dateOf(asOf)
  const rows = repo.listFxForwards(d)
  const budget = budgetRate(d)
  if (rows.length === 0 || !budget || budget.kind !== 'budget') return null
  const tenors = Array.from({ length: 12 }, (_, i) => fxForward(i + 1, d)).filter((f): f is NonNullable<typeof f> => f != null)
  const strip: SourceRef = { name: `${rows[0].source}${rows[0].indicative ? ' (indicative)' : ''}`, url: null, date: rows[0].asOf }
  const spot = fxRate(d)
  const inputs: DerivationInput[] = [
    ...(spot ? [{ anchorId: 'usdphp_spot', label: 'USD/PHP spot', value: spot.usdPhp, unit: '₱/$', source: { name: spot.source, url: null, date: spot.asOf }, tier: 'A' as const }] : []),
    ...tenors.map((f, i): DerivationInput => ({ anchorId: `fx_fwd_m${String(i + 1).padStart(2, '0')}`, label: `${i + 1}M forward`, value: f.mid, unit: '₱/$', source: strip, tier: f.indicative ? 'C' : 'B' })),
  ]
  const mids = tenors.map((f) => f.mid)
  return {
    id: FX_BUDGET_ID,
    label: 'Budget USD/PHP (12-month forward-strip average)',
    value: budget.usdPhp,
    unit: '₱/$',
    low: mids.length ? Math.min(...mids) : null,
    high: mids.length ? Math.max(...mids) : null,
    formula: `Mean of the 1M…12M USD/PHP forward mids of the ${rows[0].asOf} strip (${mids.map((m) => num(m, 3)).join(', ')}) = ${num(budget.usdPhp, 4)}; a tenor the strip lacks is interpolated between its neighbours`,
    inputs,
    sources: [strip],
    confidence: 'B',
    askSmc: false,
    askSmcQuestion: null,
    override: null,
    scalePrior: null,
    horizonBand: null,
  }
}

/** GET /derivations/:id: a stored requirement or coefficient derivation (requirements.ts derivationDetail), the budget FX rate derived from the strip, or a window sum (sumDerivation); null when nothing matches. */
export function derivationView(id: string, asOf: string = today()): Derivation | null {
  if (id === FX_BUDGET_ID) return fxBudgetDerivation(asOf)
  if (id.startsWith(SUM_PREFIX)) return sumDerivation(id, asOf)
  return derivationDetail(id)
}

// ---------------------------------------------------------------------------
// Window sums: the 12-month figures of the Overview open a derivation of their own
// ---------------------------------------------------------------------------

const SUM_PREFIX = 'sum:'
const SUM_RE = /^sum:(line|asset):([a-z_]+):(\d{4}-\d{2}):(\d{4}-\d{2})$/
const TIER_RANK: Record<ConfidenceTier, number> = { A: 0, B: 1, C: 2 }
const weakestTier = (tiers: readonly ConfidenceTier[]): ConfidenceTier => tiers.reduce<ConfidenceTier>((w, t) => (TIER_RANK[t] > TIER_RANK[w] ? t : w), 'A')

/** The drawer id of a window sum: one line (`sum:line:corn:2026-11:2027-10`) or an asset's lines together (`sum:asset:wheat:…`). */
export function sumDerivationId(scope: 'line' | 'asset', id: ProcCommodityId | AssetId, from: string, to: string): string {
  return `${SUM_PREFIX}${scope}:${id}:${from}:${to}`
}

/**
 * The derivation behind a window sum (header): Σ P50 of the resolved months (entity 'all',
 * actual > plan > modeled per business unit and month) over the lines in scope, with one input
 * per line and month carrying its resolved source and the weakest confidence of the modeled rows
 * behind it. It is a derived figure — no override form (the drawer's footer says so; the inputs'
 * own anchors take the client figures) — so `override` is null and the state the page shows is the
 * line's weakest-source rule, not this derivation's. Null for an unknown scope, a reversed window
 * or a window with no resolved month.
 */
export function sumDerivation(id: string, asOf: string = today()): Derivation | null {
  const m = SUM_RE.exec(id)
  if (!m) return null
  const [, scope, key, from, to] = m
  if (from > to) return null
  const lines: ProcCommodityId[] = scope === 'line' ? (isProcCommodity(key) ? [key] : []) : (PROC_ASSETS as readonly string[]).includes(key) ? commoditiesForAsset(key as AssetId) : []
  if (lines.length === 0) return null
  const resolved = lines.flatMap((line) => resolveRequirements({ commodity: line, entityId: 'all', from, to }).map((r) => ({ line, ...r })))
  if (resolved.length === 0) return null
  const modeled = lines.flatMap((line) => repo.listRequirements({ commodity: line, scenario: 'base', source: 'modeled', from, to })).sort(byMonthEntity)
  const tierOf = (line: ProcCommodityId, month: string): ConfidenceTier => {
    const tiers = modeled.filter((r) => r.commodity === line && r.month === month && r.derivation).map((r) => r.derivation!.confidence)
    return tiers.length ? weakestTier(tiers) : 'B'
  }
  const inputs: DerivationInput[] = resolved.map((r) => ({
    anchorId: `${r.line}:${r.month}`,
    label: `${lines.length > 1 ? `${label(r.line)} · ` : ''}${monthLabel(r.month)}`,
    value: r.p50,
    unit: 't',
    source: { name: `proc_requirements · ${r.sourceUsed} (${r.lineIds.length} business-unit row${r.lineIds.length === 1 ? '' : 's'})`, url: null, date: asOf },
    tier: r.sourceUsed === 'modeled' ? tierOf(r.line, r.month) : 'A',
  }))
  const sum = (k: 'p10' | 'p50' | 'p90'): number => resolved.reduce((s, r) => s + r[k], 0)
  const counts = (['actual', 'plan', 'modeled'] as const).map((s) => [s, resolved.filter((r) => r.sourceUsed === s).length] as const).filter(([, n]) => n > 0)
  const expected = lines.length * ((Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1)
  const names = lines.map(label).join(' + ')
  const seen = new Set<string>()
  const sources: SourceRef[] = [
    { name: 'proc_requirements, resolved actual > plan > modeled per business unit and month (requirements.ts resolveRequirements)', url: null, date: asOf },
    ...modeled.flatMap((r) => r.derivation?.sources ?? []).filter((s) => (seen.has(`${s.name}|${s.url}`) ? false : (seen.add(`${s.name}|${s.url}`), true))).slice(0, 6),
  ]
  const ask = modeled.find((r) => r.derivation?.askSmc)?.derivation ?? null
  return {
    id,
    label: `${names} · ${expected / lines.length}-month requirement (${monthLabel(from)} – ${monthLabel(to)})`,
    value: sum('p50'),
    unit: 't',
    low: sum('p10'),
    high: sum('p90'),
    formula: `Σ P50 of ${names} over ${monthLabel(from)}…${monthLabel(to)} across the business units (${counts.map(([s, n]) => `${n} ${s}`).join(', ')} month rows${resolved.length < expected ? `; ${resolved.length} of ${expected} stored` : ''}) = ${grp(sum('p50'))} t; P10 and P90 summed the same way`,
    inputs,
    sources,
    confidence: weakestTier(inputs.map((i) => i.tier)),
    askSmc: ask != null,
    askSmcQuestion: ask?.askSmcQuestion ?? null,
    override: null,
    scalePrior: lines.length === 1 ? linePrior(modeled) : null,
    horizonBand: lines.length === 1 ? (modeled[0]?.derivation?.horizonBand ?? null) : null,
  }
}

// ---------------------------------------------------------------------------
// Per-line figures shared by the Overview and the Book
// ---------------------------------------------------------------------------

interface LineFigures {
  /** The month after the as-of month: the delivery month the budget and the landed cost are quoted for. */
  month: string
  budget: BudgetRow | null
  landed: LandedSnapshot | null
  /** The landed waterfall behind `landed` (the MTM attribution reads its legs); null when unpriced. */
  result: LandedCostResult | null
  /** Why the budget or the landed cost is missing, naming the fix. */
  notes: string[]
}

/** The budget row of the next month known at the as-of and the landed cost at the line's budget origin for that month (header); nulls with their reasons. */
function lineFigures(line: ProcCommodityId, asOf: string, asOfMonth: string): LineFigures {
  const spec = PROC_COMMODITIES[line]
  const month = addMonths(asOfMonth, 1)
  const budget = repo.budgetFor(line, month, asOf)
  const notes: string[] = []
  if (!budget && spec.priceBasis !== 'none') notes.push(`${spec.label}: no budget row for ${month} set on or before ${asOf} — POST /api/procurement/budgets/from-strip`)
  const origin = BUDGET_ORIGINS[line]
  if (!origin) return { month, budget, landed: null, result: null, notes }
  const r = resolveLandedInput({ commodity: line, origin, month, asOf, fxKind: 'spot' })
  const result = r.input ? landedCost(r.input) : null
  if (result && complete(result)) {
    return { month, budget, landed: { value: result.effectiveCostPhpT, origin: isOrigin(origin) ? origin : null, asOf: r.asOf, modeledLegs: result.steps.filter((s) => s.modeled).map((s) => s.key) }, result, notes }
  }
  const gaps = [...new Set([...r.missing, ...(result?.missing ?? [])])]
  notes.push(`${spec.label} ${origin} ${month}: landed cost missing ${gaps.join(', ')}${r.notes.length ? ` — ${r.notes[0]}` : ''}`)
  return { month, budget, landed: null, result: null, notes }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/**
 * Line status over a set of cells (ProcOverviewLine's rule, header): a breach beats a binding cap
 * beats in band, so a capped cell is read through its breaches — below_min under its lowered
 * floor, above_max over the cap (or the P10 cap), capped when it breaches nothing. The domain
 * /overview strip (coverage.ts coverageSummaryAll) keeps the hub's cell precedence (capped first)
 * over six months, so the two surfaces can differ by design.
 */
const LINE_RANK: Record<CoverageStatus, number> = { below_min: 5, above_max: 5, capped: 4, in_band: 2, no_band: 1, no_requirement: 0 }
export function lineStatus(cells: readonly Pick<CoverageCell, 'status' | 'breaches'>[]): CoverageStatus {
  return cells.reduce<CoverageStatus>((worst, c) => {
    const s: CoverageStatus = c.status !== 'capped' ? c.status : c.breaches.includes('below_min') ? 'below_min' : c.breaches.includes('above_max') || c.breaches.includes('p10_cap') ? 'above_max' : 'capped'
    return LINE_RANK[s] > LINE_RANK[worst] ? s : worst
  }, 'no_requirement')
}

/** The status of an asset: the worst of its lines under the same rule. */
const worstLineStatus = (statuses: readonly CoverageStatus[]): CoverageStatus => statuses.reduce<CoverageStatus>((w, s) => (LINE_RANK[s] > LINE_RANK[w] ? s : w), 'no_requirement')

/** ENSO phase from the Oceanic Niño Index (NOAA CPC thresholds: ±0.5 weak, 1.0 moderate, 1.5 strong, 2.0 very strong). */
export function ensoPhase(oni: number | null): string {
  if (oni == null) return ENSO_MISSING
  const a = Math.abs(oni)
  if (a < 0.5) return 'Neutral'
  const strength = a >= 2 ? 'very strong' : a >= 1.5 ? 'strong' : a >= 1 ? 'moderate' : 'weak'
  return `${oni > 0 ? 'El Niño' : 'La Niña'} · ${strength}`
}

/** The client route an alert opens: the contract's IA (path tabs under /procurement/book), the asset in focus as `?asset=`. */
export function alertRoute(kind: AlertKind, commodity: ProcCommodityId | null): string {
  const asset = commodity ? `?asset=${assetOf(commodity)}` : ''
  switch (kind) {
    case 'coverage_below_min':
    case 'coverage_above_max':
    case 'coverage_capped':
    case 'p10_cap_breach':
    case 'hedge_ceiling':
    case 'time_trigger':
    case 'budget_at_risk':
      return `/procurement/book/coverage${asset}`
    case 'origin_concentration':
    case 'fx_doc_threshold':
      return `/procurement/book${asset}`
    case 'value_trigger_buy':
    case 'value_trigger_restrict':
      return `/procurement/strategy${asset}`
    case 'policy_event':
      return commodity ? `/procurement/book/coverage${asset}` : '/procurement'
    case 'data_stale':
      return '/data'
  }
}

/** The FX tile (header): the one resolver's spot named as BSP only when its label says so, the budget rate and the 12M forward off the strip. */
function fxTile(asOf: string): { tile: FxTile; notes: string[] } {
  const spot = fxRate(asOf)
  const budget = budgetRate(asOf)
  const fwd = fxForward(12, asOf)
  const bsp = spot != null && /BSP/i.test(spot.source)
  const notes: string[] = []
  if (!spot) notes.push(`no USD/PHP spot stored on or before ${asOf} — ${FX_FIX}`)
  if (!budget || budget.kind !== 'budget') notes.push(`no USD/PHP forward strip on or before ${asOf}: no budget rate (store one in proc_fx_forwards)`)
  const budgetRateValue = budget?.kind === 'budget' ? budget.usdPhp : null
  return {
    tile: {
      bspRate: bsp ? spot.usdPhp : null,
      bspDate: bsp ? spot.asOf : null,
      bspSeries: 'weighted_avg',
      budgetRate: budgetRateValue,
      budgetDerivationId: budgetRateValue == null ? null : FX_BUDGET_ID,
      forward12m: fwd?.mid ?? null,
      source: `${spot ? spot.source : 'no USD/PHP spot stored'}; budget = ${budget?.kind === 'budget' ? '12M forward-strip average (Modeled)' : 'no strip stored'}`,
    },
    notes,
  }
}

/** A policy event's label and detail: the title split on its first ': ' (else the title and the value's note or the source). */
function regimeFlag(e: PolicyEvent): RegimeFlag {
  const i = e.title.indexOf(': ')
  const note = typeof e.value.note === 'string' ? e.value.note : null
  return { id: e.id, label: i > 0 ? e.title.slice(0, i) : e.title, detail: i > 0 ? e.title.slice(i + 2) : (note ?? e.source), asOf: e.effectiveFrom.slice(0, 10), url: e.sourceUrl }
}

/** The regime strip (header): ENSO from macro_series and the policy events in force on the as-of or starting within REGIME_LOOKAHEAD_DAYS; a release is a point event. */
function regimeStrip(asOf: string): RegimeStrip {
  const oni = macroLatest('ENSO_ONI', asOf)
  const roni = macroLatest('ENSO_RONI', asOf)
  const horizon = plusDays(asOf, REGIME_LOOKAHEAD_DAYS)
  const flags = repo
    .listPolicyEvents()
    .filter((e) => {
      const from = e.effectiveFrom.slice(0, 10)
      const to = (e.effectiveTo ?? (e.kind === 'release' ? e.effectiveFrom : null))?.slice(0, 10) ?? null
      return from <= horizon && (to == null || to >= asOf)
    })
    .map(regimeFlag)
  return {
    enso: { oni: oni?.value ?? null, roni: roni?.value ?? null, phase: ensoPhase(oni?.value ?? null), asOf: oni?.date ?? null, source: oni ? `NOAA CPC ONI${roni ? ' / RONI' : ''} (macro_series, ${oni.source})` : 'macro_series ENSO_ONI / ENSO_RONI' },
    flags,
  }
}

/** The resolved 12-month requirement of a line: the sums, the window-sum derivation id (the line's drawer anchor: the figure clicked is the figure shown), the sources behind the state and the state itself. */
interface LineRequirement {
  /** Resolved months (entity 'all'); empty for a line without requirement rows. */
  months: number
  p10: number
  p50: number
  p90: number
  derivationId: string | null
  /** A CFO override is in force on one of the window's modeled rows. */
  stamped: boolean
  /** Some resolved month (any business unit) is still the model's. */
  modeledMonths: boolean
  /** Every resolved month is an actual. */
  actual: boolean
  state: FigureState
  /** The window holds fewer than SUMMARY_MONTHS stored months (header); null otherwise. */
  note: string | null
}

const byMonthEntity = (a: RequirementLine, b: RequirementLine): number => a.month.localeCompare(b.month) || a.entityId.localeCompare(b.entityId)

/** The hub's weakest-source rule over resolved sources, the override stamp first (header). */
function sourcesState(s: { stamped: boolean; modeledMonths: boolean; actual: boolean }): FigureState {
  return s.stamped ? 'client' : s.actual ? 'actual' : s.modeledMonths ? 'modeled' : 'client'
}

function lineRequirement(line: ProcCommodityId, from: string, to: string): LineRequirement {
  const rows = repo.listRequirements({ commodity: line, scenario: 'base', from, to })
  const resolved = resolveRequirements({ commodity: line, entityId: 'all', from, to })
  const modeled = rows.filter((r) => r.source === 'modeled' && r.derivation != null).sort(byMonthEntity)
  const sum = (k: 'p10' | 'p50' | 'p90'): number => resolved.reduce((s, r) => s + r[k], 0)
  const sources = {
    stamped: modeled.some((r) => r.derivation?.override != null),
    modeledMonths: resolved.some((r) => r.sourceUsed === 'modeled'),
    actual: resolved.length > 0 && resolved.every((r) => r.sourceUsed === 'actual'),
  }
  const months = resolved.length
  return {
    months,
    p10: sum('p10'),
    p50: sum('p50'),
    p90: sum('p90'),
    derivationId: months > 0 ? sumDerivationId('line', line, from, to) : null,
    ...sources,
    state: months === 0 ? 'modeled' : sourcesState(sources),
    note: months > 0 && months < SUMMARY_MONTHS ? `${label(line)}: the 12-month figure is Σ of ${months} of ${SUMMARY_MONTHS} stored months — extend the requirement horizon (the national-share panel annualises)` : null,
  }
}

/** Why a line has no figure: the bought-in line's explicit empty state, or the missing requirement rows. */
function emptyReasonOf(line: ProcCommodityId, req: LineRequirement): string | null {
  if (PROC_COMMODITIES[line].priceBasis === 'none') return 'Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes'
  return req.months === 0 ? `No requirements for ${label(line)}: ${SEED_FIX} or enter plan volumes` : null
}

/** The asset's cost-at-risk from the latest group mark: the sum of its simulated lines; null when none was simulated. */
function cfarOfAsset(group: repo.GroupMarkRow | null, lines: readonly ProcCommodityId[]): number | null {
  const slices = (group?.risk.byCommodity ?? []).filter((b) => lines.includes(b.commodity) && (b.openTonnes > 0 || b.expectedPhp > 0))
  return slices.length ? slices.reduce((s, b) => s + b.cfar95Php, 0) : null
}

/** Delivered contracts of the fiscal year up to the as-of month: the lines whose PPV the exposure view must price. */
function hasDeliveries(line: ProcCommodityId, asOf: string, asOfMonth: string): boolean {
  return repo.listContracts({ commodity: line, status: ['delivered'] }).some((c) => fiscalYearOf(c.deliveryMonth) === fiscalYearOf(asOf) && c.deliveryMonth <= asOfMonth)
}

/** The group mark the view reads (header): the latest on or before the as-of; null with the reason when none is. */
function groupMarkAsOf(asOf: string): { mark: repo.GroupMarkRow | null; note: string | null } {
  const marks = repo.listGroupMarks()
  const onOrBefore = marks.filter((m) => m.asOf <= asOf)
  const mark = onOrBefore.length ? onOrBefore[onOrBefore.length - 1] : null
  if (mark) return { mark, note: null }
  const later = marks.length ? ` (the earliest mark is ${marks[0].asOf})` : ''
  return { mark: null, note: `No group mark on or before ${asOf}${later}: cost-at-risk and spend appear after procurement.mark runs (Data Center → Jobs)` }
}

/**
 * GET /views/overview (header): one row per procurement asset with its lines, the 12-month
 * requirement, the coverage summary and policy status off one ladder pass, budget vs landed for
 * the next month, the PPV and cost-at-risk, the FX tile, the regime strip, the open alerts and the
 * demo stamp. An empty database (no requirement row at all) answers rows [] and names the seed.
 */
export function overviewView(opts: ViewOptions): ProcOverview {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const to = addMonths(asOfMonth, SUMMARY_MONTHS - 1)
  const seeded = repo.listRequirements().length > 0
  const notes: string[] = [NEXT_ACTION_NOTE]
  const fx = fxTile(asOf)
  notes.push(...fx.notes)
  const { mark: group, note: markNote } = groupMarkAsOf(asOf)
  if (markNote) notes.push(markNote)
  const alerts: ProcAlert[] = repo.openAlerts().map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, commodity: a.commodity, month: a.month, text: a.message, route: alertRoute(a.kind, a.commodity), asOf: a.raisedAt.slice(0, 10) }))
  if (alerts.length) notes.push(ALERTS_NOTE)
  const base = { asOf, fx: fx.tile, regime: regimeStrip(asOf), alerts, demo: demoStamp(), ...stamp(opts.persona) }
  if (!seeded) {
    return {
      ...base,
      rows: [],
      totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null },
      provenance: provenance('proc_requirements', null, { modeled: false, note: [EMPTY_REQUIREMENTS_NOTE, ...notes].join(' · ') }),
    }
  }
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  if (exposure.provenance.note) notes.push(exposure.provenance.note)
  const ladders = new Map(coverage.ladders.map((l) => [l.commodity, l]))
  const exposures = new Map(exposure.byCommodity.map((x) => [x.commodity, x]))
  /** Lines with delivered contracts the exposure view could not price: the group PPV is withheld while any exists (header). */
  const unpricedLines: ProcCommodityId[] = []
  const rows: ProcOverviewRow[] = PROC_ASSETS.map((asset) => {
    const lineIds = commoditiesForAsset(asset)
    const requirements = new Map(lineIds.map((line) => [line, lineRequirement(line, asOfMonth, to)]))
    const lines: ProcOverviewLine[] = lineIds.map((line) => {
      const spec = PROC_COMMODITIES[line]
      const req = requirements.get(line)!
      const ladder = ladders.get(line) ?? null
      const figures = lineFigures(line, asOf, asOfMonth)
      notes.push(...figures.notes)
      if (req.note) notes.push(req.note)
      const has = req.months > 0
      return {
        line,
        label: spec.label,
        priceBasis: spec.priceBasis,
        p50T: has ? req.p50 : null,
        derivationId: req.derivationId,
        state: req.state,
        coverage: has && ladder ? ladder.summary : null,
        policyStatus: has && ladder ? lineStatus(ladder.cells.slice(0, SUMMARY_MONTHS)) : 'no_requirement',
        budgetPhpT: figures.budget?.budgetPhpT ?? null,
        landed: figures.landed,
        emptyReason: emptyReasonOf(line, req),
      }
    })
    const reqs = [...requirements.values()].filter((r) => r.months > 0)
    const ppvLines = lineIds.map((line) => ({ line, ppv: exposures.get(line)?.ppvVsBudgetPhp ?? null }))
    const unpriced = ppvLines.filter((x) => x.ppv == null && hasDeliveries(x.line, asOf, asOfMonth)).map((x) => x.line)
    unpricedLines.push(...unpriced)
    const priced = ppvLines.filter((x) => x.ppv != null)
    return {
      asset,
      lines,
      requirement12m: {
        p10: reqs.reduce((s, r) => s + r.p10, 0),
        p50: reqs.reduce((s, r) => s + r.p50, 0),
        p90: reqs.reduce((s, r) => s + r.p90, 0),
        derivationId: reqs.length === 0 ? null : reqs.length === 1 ? reqs[0].derivationId : sumDerivationId('asset', asset, asOfMonth, to),
        state: reqs.length === 0 ? 'modeled' : sourcesState({ stamped: reqs.some((r) => r.stamped), modeledMonths: reqs.some((r) => r.modeledMonths), actual: reqs.every((r) => r.actual) }),
      },
      policyStatus: worstLineStatus(lines.map((l) => l.policyStatus)),
      ppvYtdPhp: unpriced.length > 0 || priced.length === 0 ? null : priced.reduce((s, x) => s + (x.ppv ?? 0), 0),
      cfar95Php: cfarOfAsset(group, lineIds),
      nextAction: null,
    }
  })
  const ppv = rows.filter((r) => r.ppvYtdPhp != null)
  if (unpricedLines.length) notes.push(`PPV YTD withheld: ${unpricedLines.map(label).join(', ')} ${unpricedLines.length === 1 ? 'has' : 'have'} delivered contracts that could not be priced (see the exposure note)`)
  return {
    ...base,
    rows,
    totals: {
      requirementT: rows.reduce((s, r) => s + r.requirement12m.p50, 0),
      spendPhp: group?.risk.expectedCostPhp ?? null,
      ppvYtdPhp: unpricedLines.length === 0 && ppv.length ? ppv.reduce((s, r) => s + (r.ppvYtdPhp ?? 0), 0) : null,
      cfar95Php: group?.risk.cfar95Php ?? null,
      earningsAtRiskPhp: group?.risk.earningsAtRisk?.quarterlyMtmSwing95Php ?? null,
    },
    provenance: provenance(`proc_requirements · ${coverage.provenance.source} · proc_budgets · landedCost@v1 · ${exposure.provenance.source} · proc_marks_group${group ? ` (${group.asOf})` : ''} · proc_alerts · proc_policy_events`, asOf, {
      modeled: true,
      note: [...new Set(notes)].join(' · '),
    }),
  }
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

const entityOrder = (id: string): number => BUSINESS_UNITS.findIndex((b) => b.id === id)

/** A coefficient applies to the asset's lines when an appliesTo entry names one of them, or names (without a commodity) a unit whose consumption model builds one of them. */
function appliesToLines(c: Coefficient, lines: readonly ProcCommodityId[], modelled: ReadonlySet<string>): boolean {
  return c.appliesTo.some((a) => (a.commodity != null ? lines.includes(a.commodity) : a.entityId != null && modelled.has(a.entityId)))
}

/** The business units whose stored consumption models build one of the lines. */
const modellingUnits = (lines: readonly ProcCommodityId[]): Set<string> => new Set(lines.flatMap((line) => repo.listConsumptionModels({ commodity: line }).map((m) => m.entityId)))

const coefficientSource = (c: Coefficient): SourceRef => ({ name: c.source ?? `Analyst estimate (${c.label})`, url: c.sourceUrl ?? null, date: c.asOf ?? null })

function coefficientView(c: Coefficient): CoefficientView {
  return {
    id: c.id,
    label: c.label,
    value: c.value,
    unit: c.unit,
    range: c.low != null && c.high != null ? [c.low, c.high] : null,
    profile: c.profile,
    tier: c.tier,
    source: coefficientSource(c),
    askSmc: c.askSmc,
    askSmcQuestion: c.askSmcQuestion,
    state: figureState(coefficientDerivation(c)),
  }
}

/** The seasonal profiles of the lines (header): those a consumption model of the lines names (enabled) plus the profile coefficients that apply to them (not enabled). */
function priors(lines: readonly ProcCommodityId[], coefficients: Coefficient[], modelled: ReadonlySet<string>): SeasonalityPrior[] {
  const used = new Set(lines.flatMap((line) => repo.listConsumptionModels({ commodity: line }).flatMap((m) => (m.spec.driver.seasonalityCoefficientId ? [m.spec.driver.seasonalityCoefficientId] : []))))
  return coefficients
    .filter((c) => c.profile != null && (used.has(c.id) || appliesToLines(c, lines, modelled)))
    .map((c) => {
      const p = c.profile ?? []
      return {
        id: c.id,
        label: c.label,
        quarters: p.length === 4 ? ([p[0], p[1], p[2], p[3]] as [number, number, number, number]) : null,
        months: p.length === 12 ? [...p] : null,
        halves: null,
        source: coefficientSource(c),
        tier: c.tier,
        enabled: used.has(c.id),
        unverified: c.tier !== 'A',
      }
    })
}

/** The override log of the lines (header): the audit rows of requirement anchors of the lines and of the coefficients in view, newest first, minus the overrides a later revert undid (a revert row names it in context.overrideAuditId, as requirements.ts reads the trail). */
function overrideLog(lines: readonly ProcCommodityId[], coefficientIds: ReadonlySet<string>): OverrideLogRow[] {
  const anchorLine = (anchorId: string): ProcCommodityId | null => {
    const parts = anchorId.split(':')
    return parts[0] === 'req' && parts.length === 4 && (PROC_COMMODITY_IDS as readonly string[]).includes(parts[1]) ? (parts[1] as ProcCommodityId) : null
  }
  const inScope = (e: ProcAuditEntry): boolean => {
    const line = anchorLine(e.entityId)
    return line != null ? lines.includes(line) : coefficientIds.has(e.entityId)
  }
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
  const trail = repo.listAudit({ entity: 'override', limit: 500 })
  const undone = new Set(trail.flatMap((e) => (e.action === 'revert' ? [(e.context as { overrideAuditId?: unknown } | null)?.overrideAuditId] : [])))
  return trail
    .filter((e) => e.action === 'override' && !undone.has(e.id) && inScope(e))
    .flatMap((e): OverrideLogRow[] => {
      const ctx = (e.context ?? {}) as { kind?: unknown; label?: unknown; unit?: unknown }
      const kind = ctx.kind === 'coefficient' ? 'coefficient' : 'requirement'
      const before = kind === 'coefficient' ? num((e.before as { value?: unknown } | null)?.value) : num((e.before as { p50?: unknown } | null)?.p50)
      const after = kind === 'coefficient' ? num((e.after as { value?: unknown } | null)?.value) : num((e.after as { p50?: unknown } | null)?.p50)
      if (before == null || after == null) return []
      return [{ id: e.id, kind, anchorId: e.entityId, label: typeof ctx.label === 'string' ? ctx.label : e.entityId, before, after, unit: typeof ctx.unit === 'string' ? ctx.unit : kind === 'requirement' ? 't' : '', persona: e.actorPersona as Persona, note: e.reason, at: e.at, fvaPp: null }]
    })
}

/** The line's scale prior: the sum of its modeled rows' priors over the business units (each model carries its unit's share); the first prior's note without the share suffix. */
function linePrior(rows: RequirementLine[]): NationalShareRow['scalePrior'] {
  const month = rows[0]?.month
  const priorsOfMonth = rows.filter((r) => r.month === month && r.source === 'modeled').map((r) => r.derivation?.scalePrior ?? null)
  const present = priorsOfMonth.filter((p): p is NonNullable<typeof p> => p != null)
  if (present.length === 0) return null
  return { low: present.reduce((s, p) => s + p.low, 0), high: present.reduce((s, p) => s + p.high, 0), unit: present[0].unit, note: present[0].note.replace(/\s·\s\d+ % of the line$/, '') }
}

function nationalShareRows(lines: readonly ProcCommodityId[], asOf: string): { rows: NationalShareRow[]; notes: string[] } {
  const rows: NationalShareRow[] = []
  const notes: string[] = []
  for (const line of lines) {
    const n = nationalShare(line, asOf)
    if (!n) continue
    const modeled = repo.listRequirements({ commodity: line, scenario: 'base', source: 'modeled', from: n.months.from, to: n.months.to }).sort(byMonthEntity)
    rows.push({
      line,
      smcCentralT: n.smcCentralT,
      scalePrior: linePrior(modeled),
      derivationId: modeled[0]?.derivation?.id ?? null,
      nationalT: n.nationalT,
      nationalLabel: n.nationalLabel,
      nationalSource: n.nationalSource,
      sharePct: n.sharePct,
      note: n.annualised ? n.provenance.note : null,
    })
    if (n.annualised && n.provenance.note) notes.push(`${label(line)}: ${n.provenance.note}`)
  }
  return { rows, notes }
}

/** A cell's state (header): its resolved source — an actual, the client's plan, or the model (whose row may carry a stamp). */
function cellState(sourceUsed: ResolvedRequirement['sourceUsed'], modeled: RequirementLine | undefined): FigureState {
  if (sourceUsed === 'actual') return 'actual'
  if (sourceUsed === 'plan') return 'client'
  return modeled?.derivation ? figureState(modeled.derivation) : 'modeled'
}

/**
 * GET /views/requirements?asset (header): the resolved cells per (line, business unit, month) over
 * the as-of month and the next 23, the seasonal priors, the coefficients in view, the override log,
 * the national-share sanity check and whether the persona may override. The driver series are the
 * stored catalog series mapped to the lines (data/drivers.ts: points on or before the as-of by
 * their stored date, only series that hold one); driverNotes names what is not loaded with the
 * fix, what a refresh that ran left empty (with that run, without the fix), what is stored only
 * after the as-of and each line that has no free series, and the same sentences close
 * provenance.note (last, after the requirement caveats). The demand scorecard is an explicit empty
 * state until Stage 7.
 */
export function requirementsView(asset: AssetId, opts: ViewOptions): RequirementsView {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const months = monthRange(asOfMonth, REQUIREMENT_MONTHS)
  const to = months[months.length - 1]
  const lines = commoditiesForAsset(asset)
  const cells: RequirementCell[] = []
  const stored: RequirementLine[] = []
  for (const line of lines) {
    const rows = repo.listRequirements({ commodity: line, scenario: 'base', from: asOfMonth, to })
    stored.push(...rows)
    const modeled = new Map(rows.filter((r) => r.source === 'modeled').map((r) => [`${r.entityId}|${r.month}`, r]))
    for (const r of resolveByEntity({ commodity: line, from: asOfMonth, to })) {
      if (r.entityId === 'all') continue
      const m = modeled.get(`${r.entityId}|${r.month}`)
      cells.push({ line, bu: r.entityId, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90, source: r.sourceUsed, state: cellState(r.sourceUsed, m), derivationId: m?.derivation?.id ?? null })
    }
  }
  cells.sort((a, b) => a.month.localeCompare(b.month) || lines.indexOf(a.line) - lines.indexOf(b.line) || entityOrder(a.bu) - entityOrder(b.bu))
  const coefficients = repo.listCoefficients()
  const modelled = modellingUnits(lines)
  const inView = coefficients.filter((c) => appliesToLines(c, lines, modelled))
  const share = nationalShareRows(lines, asOf)
  const served = driversView(lines, asOf)
  const notes = [SCORECARD_NOTE, ...share.notes, ...served.driverNotes]
  if (stored.length === 0) notes.unshift(EMPTY_REQUIREMENTS_NOTE)
  return {
    ...stamp(opts.persona),
    asset,
    lines,
    asOf,
    months,
    cells,
    priors: priors(lines, coefficients, modelled),
    drivers: served.drivers,
    driverNotes: served.driverNotes,
    coefficients: inView.map(coefficientView),
    scorecard: [],
    scoredQuarters: 0,
    overrides: overrideLog(lines, new Set(inView.map((c) => c.id))),
    nationalShare: share.rows,
    override: overrideAllowed(opts.persona),
    provenance: provenance('proc_requirements · proc_coefficients · proc_consumption_models · proc_audit_log (overrides)', latestDate(stored.map((r) => r.asOf)) ?? asOf, {
      modeled: cells.some((c) => c.source === 'modeled'),
      note: notes.join(' · '),
    }),
  }
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

/** The FX ticks the book is valued at: the spot (commodity legs, open FX) and the AUD cross. */
interface BookFx {
  spot: FxQuote | null
  aud: FxQuote | null
}

/** The quote unit of a root for the price detail ('¢/bu', '$/st'). */
const unitOf = (root: Hedge['root']): string => HEDGE_ROOT_SPECS[root].unitLabel

/** USD per tonne of a futures quote in the root's unit (the universe tonne factor); null for the FX leg. */
function rootUsdT(root: Hedge['root'], quote: number): number | null {
  const asset = HEDGE_ROOT_SPECS[root].asset
  return asset == null ? null : usdPerTonne(asset, quote)
}

/** 'ZCH27 + $50/t CFR, fixed 100 % at 455.25 ¢/bu' · '$262/t CFR fixed' · 'to be fixed'. */
function contractPriceDetail(c: Contract, own: Fixation[]): string {
  if (c.priceType === 'fixed' && c.fixedPrice != null) return `${CURRENCY_SIGN[c.currency]}${num(c.fixedPrice)}/t ${c.incoterm} fixed`
  if (c.priceType === 'basis' && c.futuresRoot && c.futuresMonth) {
    const fixedT = own.reduce((s, f) => s + f.tonnes, 0)
    const pct = Math.round((100 * Math.min(fixedT, c.quantityT)) / c.quantityT)
    const at = own.length ? ` at ${num(own[0].futuresPrice)} ${unitOf(c.futuresRoot)}` : ''
    return `${symbolOf(c.futuresRoot, c.futuresMonth)} ${(c.basis ?? 0) < 0 ? '−' : '+'} $${num(Math.abs(c.basis ?? 0))}/t ${c.incoterm}, fixed ${pct} %${at}`
  }
  if (c.priceType === 'index') return `${c.indexRef ?? 'index'}-linked, ${c.incoterm}`
  return `to be fixed, ${c.incoterm}`
}

/** A contract's USD value (header): the fixed price in its currency, or the fixed futures leg plus basis with the unfixed share at the stored settle; null when a leg cannot be priced. */
function contractValueUsd(c: Contract, own: Fixation[], asOf: string, fx: BookFx): number | null {
  if (c.priceType === 'fixed') {
    if (c.fixedPrice == null) return null
    if (c.currency === 'USD') return c.fixedPrice * c.quantityT
    if (c.currency === 'AUD') return fx.aud ? (c.fixedPrice * fx.aud.toPhp * c.quantityT) / fx.aud.usdPhp : null
    return fx.spot ? (c.fixedPrice * c.quantityT) / fx.spot.usdPhp : null
  }
  if (c.priceType !== 'basis' || c.futuresRoot == null || c.futuresMonth == null) return null
  const basis = c.basis ?? 0
  const fixedT = own.reduce((s, f) => s + f.tonnes, 0)
  let value = 0
  for (const f of own) {
    const usdT = rootUsdT(c.futuresRoot, f.futuresPrice)
    if (usdT == null) return null
    value += (usdT + basis) * f.tonnes
  }
  const unfixedT = Math.max(0, c.quantityT - fixedT)
  if (unfixedT > 0) {
    const settle = settleFor(c.futuresRoot, c.futuresMonth, asOf)
    const usdT = settle ? rootUsdT(c.futuresRoot, settle.price) : null
    if (usdT == null) return null
    value += (usdT + basis) * unfixedT
  }
  return value
}

/** Pesos of the contract's value: PHP-priced as is, a locked rate first, else the spot. */
function contractValuePhp(c: Contract, valueUsd: number | null, fx: BookFx): number | null {
  if (c.currency === 'PHP') return c.fixedPrice == null ? null : c.fixedPrice * c.quantityT
  if (c.fxRateLocked != null && c.fxRateLocked > 0) {
    if (c.currency === 'USD') return valueUsd == null ? null : valueUsd * c.fxRateLocked
    return c.fixedPrice == null ? null : c.fixedPrice * c.fxRateLocked * c.quantityT
  }
  return valueUsd == null || !fx.spot ? null : valueUsd * fx.spot.usdPhp
}

function contractRow(c: Contract, fixations: Fixation[], suppliers: Map<string, string>, asOf: string, fx: BookFx): ContractRow {
  const own = fixations.filter((f) => f.contractId === c.id)
  const fixedT = c.priceType === 'fixed' ? c.quantityT : Math.min(c.quantityT, own.reduce((s, f) => s + f.tonnes, 0))
  const valueUsd = contractValueUsd(c, own, asOf, fx)
  return {
    id: c.id,
    entityId: c.entityId,
    asset: assetOf(c.commodity),
    line: c.commodity,
    supplierId: c.supplierId,
    supplier: c.supplierId ? (suppliers.get(c.supplierId) ?? null) : null,
    origin: c.origin,
    incoterm: c.incoterm,
    priceType: c.priceType,
    currency: c.currency,
    priceDetail: contractPriceDetail(c, own),
    volumeT: c.quantityT,
    shipFrom: c.shipmentStart,
    shipTo: c.shipmentEnd,
    deliveryMonth: c.deliveryMonth,
    status: c.status,
    fixedPct: c.quantityT > 0 ? fixedT / c.quantityT : 0,
    valueUsd,
    valuePhp: contractValuePhp(c, valueUsd, fx),
    fxRateLocked: c.fxRateLocked,
    quotaBucket: c.quotaBucket,
    approvalId: c.approvalId,
    vessel: c.vessel,
    tag: c.tag,
  }
}

/** 'ZCH27 buy 150 lots at 455.25 ¢/bu' · 'ZWH27 600 call, premium 22.5 ¢/bu (ZWH27 560 at trade)' · 'USD/PHP forward, buy $10,000,000 at 63.611, May-2027'. */
function hedgePriceDetail(h: Hedge): string {
  if (isFxHedge(h)) return `USD/PHP ${instrumentLabel(h.instrument)}, ${h.side} ${h.notionalUsd != null ? `$${grp(h.notionalUsd)}` : `${h.lots} lots`} at ${num(h.price)}, ${monthLabel(h.contractMonth)}`
  const code = symbolOf(h.root, h.contractMonth)
  if (isOption(h)) return `${code} ${h.strike == null ? '—' : num(h.strike)} ${h.instrument === 'option_call' ? 'call' : 'put'}, premium ${h.premium == null ? '—' : num(h.premium)} ${unitOf(h.root)} (${code} ${num(h.price)} at trade)`
  return `${code} ${h.side} ${h.lots} lots at ${num(h.price)} ${unitOf(h.root)}`
}

const REALISED_HEDGE = new Set<Hedge['status']>(['closed', 'expired'])

/** A hedge's mark on one basis with the entry (header): the settle for futures, the premium-basis value for options, the spot for FX legs; a closed or expired leg marks at its close (0 for an option that expired worthless, as exposure.ts values it) with its realised P&L converted at the as-of spot. */
function hedgeRow(h: Hedge, ctx: { asOf: string; asOfMonth: string; fx: BookFx; policy: ProcPolicyVersion['policy'] }): HedgeRow {
  const spec = HEDGE_ROOT_SPECS[h.root]
  const fxLeg = isFxHedge(h)
  const entry = isOption(h) ? (h.premium ?? h.price) : h.price
  const spot = ctx.fx.spot?.usdPhp ?? null
  let mark: number | null = null
  let mtmUsd: number | null = null
  let mtmPhp: number | null = null
  if (REALISED_HEDGE.has(h.status)) {
    mark = h.closePrice ?? (expiredWorthless(h) ? 0 : null)
    mtmUsd = realisedPnlUsd(h)
    mtmPhp = mtmUsd != null && spot != null ? mtmUsd * spot : null
  } else if (fxLeg) {
    if (spot != null) {
      mark = spot
      mtmPhp = fxLegMtmPhp(h, spot)
      mtmUsd = mtmPhp == null ? null : mtmPhp / spot
    }
  } else {
    const settle = settleFor(h.root, h.contractMonth, ctx.asOf)
    if (settle) {
      const m = commodityHedgeMtm(h, settle.price, ctx.policy, ctx.asOfMonth)
      mtmUsd = m.mtmUsd
      const scale = spec.pointValue * h.lots * (h.side === 'buy' ? 1 : -1)
      mark = isOption(h) ? (m.mtmUsd == null ? null : entry + m.mtmUsd / scale) : settle.price
      mtmPhp = mtmUsd != null && spot != null ? mtmUsd * spot : null
    }
  }
  return {
    id: h.id,
    entityId: h.entityId,
    asset: spec.asset,
    line: h.commodity,
    instrument: h.instrument,
    root: h.root,
    contractMonth: h.contractMonth,
    side: h.side,
    lots: h.lots,
    tonnes: fxLeg ? null : h.lots * lotTonnes(h.root) * h.delta,
    notionalUsd: h.notionalUsd,
    strike: h.strike,
    entry,
    mark,
    premium: isOption(h) ? h.premium : null,
    mtmUsd,
    mtmPhp,
    delta: h.delta,
    deltaSource: h.deltaSource,
    priceDetail: hedgePriceDetail(h),
    linkedMonths: h.linkedMonths,
    status: h.status,
    executedVia: h.executedVia,
    hedgeAccounted: h.hedgeAccounted,
    approvalId: h.approvalId,
    tag: h.tag,
  }
}

const VOLUME_CONTRACT = new Set<Contract['status']>(['approved', 'open', 'shipped', 'delivered'])

/** Suppliers with the count of their contracts in the book (approved, open, shipped, delivered — drafts, submissions and cancellations excluded) and their share of the book's tonnes delivering in the 12 months from the as-of month; OTIF null: no delivery record exists. */
function supplierRows(contracts: Contract[], asOfMonth: string): SupplierRow[] {
  const to = addMonths(asOfMonth, SUMMARY_MONTHS - 1)
  const book = contracts.filter((c) => VOLUME_CONTRACT.has(c.status))
  const window = book.filter((c) => c.deliveryMonth >= asOfMonth && c.deliveryMonth <= to)
  const totalT = window.reduce((s, c) => s + c.quantityT, 0)
  return repo.listSuppliers().map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    commodities: s.commodities,
    origins: s.origins,
    volumeShare12m: totalT > 0 ? window.filter((c) => c.supplierId === s.id).reduce((t, c) => t + c.quantityT, 0) / totalT : null,
    contracts: book.filter((c) => c.supplierId === s.id).length,
    otif: null,
    accredited: s.accredited,
    sourceNote: s.sourceNote,
    tag: s.tag,
  }))
}

/** The price, basis, freight and FX factors of a landed figure for ppvAttribution: an all-in figure when the waterfall has no FOB (the domestic route) or no components. */
function ppvFactors(fob: number | null, freight: number | null, basis: number, usdPhp: number, volumeT: number, landedPhpT: number): PpvComponents {
  if (fob == null) return { priceUsdT: landedPhpT / usdPhp, basisUsdT: 0, freightUsdT: 0, usdPhp, volumeT, landedPhpT }
  return { priceUsdT: fob - basis, basisUsdT: basis, freightUsdT: freight ?? 0, usdPhp, volumeT, landedPhpT }
}

/** The MTM row of a line's open book (header, MtmRow): null with the reason when the budget, the landed cost, the spot or a hedge figure the line needs is missing; a closed or expired hedge without a close date withholds the row (its fiscal year is unknown, exposure.ts says so). */
function mtmRow(ladder: LadderView, figures: LineFigures, exposure: ReturnType<typeof exposureView>['byCommodity'][number] | undefined, spot: FxQuote | null, policy: ProcPolicyVersion['policy'], asOf: string): { row: MtmRow | null; note: string | null } {
  const line = ladder.commodity
  const fail = (why: string): { row: null; note: string } => ({ row: null, note: `${label(line)} MTM not served: ${why}` })
  const covered = ladder.cells.reduce((s, c) => s + Math.max(0, c.priceProtectedT - c.inventoryT), 0)
  if (!figures.budget) return fail(`no budget row for ${figures.month}`)
  const landedValue = figures.landed?.value ?? null
  if (landedValue == null || !figures.result) return fail(`no landed cost for ${figures.month}`)
  if (!spot) return fail(`no USD/PHP spot on or before ${asOf} — ${FX_FIX}`)
  const counted = repo.listHedges({ commodity: line, status: ['approved', 'open'] })
  const hedgeMtm = exposure?.hedgeMtmPhp ?? null
  if (counted.length > 0 && hedgeMtm == null) return fail('an open hedge cannot be marked (exposure note)')
  const realised = repo.listHedges({ commodity: line, status: ['closed', 'expired'] }).filter((h) => h.closeDate == null || (h.closeDate <= asOf && fiscalYearOf(h.closeDate) === fiscalYearOf(asOf)))
  const realisedUsd = exposure?.realisedYtdUsd ?? null
  if (realised.length > 0 && realisedUsd == null) return fail('a closed or expired hedge cannot be valued (exposure note)')
  const budget = figures.budget
  const result = figures.result
  const physicalBudgetPhp = covered * budget.budgetPhpT
  const physicalCurrentPhp = covered * landedValue
  const physicalVariancePhp = physicalCurrentPhp - physicalBudgetPhp
  const origin = BUDGET_ORIGINS[line]
  const basis = (origin && policy.defaultBasis[line]?.[origin]?.usdT) || 0
  const comp = budget.components
  const freightOf = (r: LandedCostResult): number | null => r.steps.find((s) => s.key === 'freight')?.usdT ?? null
  const varianceSplit =
    comp && covered > 0
      ? ppvAttribution(ppvFactors(comp.fobUsdT, freightOf(comp), basis, budget.fxAssumption, covered, budget.budgetPhpT), ppvFactors(result.fobUsdT, freightOf(result), basis, result.fx.usdPhp, covered, landedValue)).split
      : { price: physicalVariancePhp, basis: 0, freight: 0, fx: 0, volume: 0 }
  const hedgeRealisedPhp = realisedUsd == null ? 0 : -realisedUsd * spot.usdPhp
  const hedgeMtmPhp = hedgeMtm == null ? 0 : -hedgeMtm
  return {
    row: { line, asset: ladder.asset, physicalBudgetPhp, physicalCurrentPhp, physicalVariancePhp, hedgeRealisedPhp, hedgeMtmPhp, netPhp: physicalVariancePhp + hedgeRealisedPhp + hedgeMtmPhp, varianceSplit, asOf },
    note: comp ? null : `${label(line)}: budget ${budget.id} has no components — the variance is one price effect`,
  }
}

/** Monthly averages of dated points over `months` (null for a month without a point). */
function monthlyAverages(points: { date: string; value: number }[], months: readonly string[]): (number | null)[] {
  const sums = new Map<string, { s: number; n: number }>()
  for (const p of points) {
    if (!(p.value > 0)) continue
    const m = p.date.slice(0, 7)
    const cur = sums.get(m) ?? { s: 0, n: 0 }
    sums.set(m, { s: cur.s + p.value, n: cur.n + 1 })
  }
  return months.map((m) => {
    const x = sums.get(m)
    return x ? x.s / x.n : null
  })
}

const HRW_SRW = 'HRW_SRW_SPREAD'
const GULF_CORN = 'BASIS_GULF_CORN'

/** The basis monitor (header): the KE–ZW spread and the Gulf corn basis over the last 12 months when the stores hold both legs; [] with the job that fills them otherwise. */
function basisSeries(asOf: string, asOfMonth: string): { series: BasisSeries[]; notes: string[] } {
  const months = monthRange(addMonths(asOfMonth, 1 - SUMMARY_MONTHS), SUMMARY_MONTHS)
  const from = `${months[0]}-01`
  const bars = (symbol: string) => readDailyBars(symbol, { source: 'yahoo', from }).filter((b) => b.date <= asOf).map((b) => ({ date: b.date, value: b.close }))
  const series: BasisSeries[] = []
  const notes: string[] = []
  const ke = bars('KE=F')
  const zw = bars('ZW=F')
  if (ke.length && zw.length) {
    series.push({ id: HRW_SRW, label: 'HRW – SRW wheat spread (KE − ZW front)', dates: months, local: monthlyAverages(ke, months), reference: monthlyAverages(zw, months), unit: '¢/bu', localLabel: 'KC HRW wheat front (KE=F)', referenceLabel: 'CBOT SRW wheat front (ZW=F)', sources: [{ name: 'Yahoo KE=F, ZW=F daily closes, monthly averages', url: null, date: latestDate([...ke, ...zw].map((p) => p.date)) }], note: 'Spread in ¢/bu; monthly averages of the continuous fronts', modeled: false })
  } else notes.push('KE–ZW basis: no Yahoo KE=F / ZW=F history stored — run npm run data:yahoo')
  const gulf = readMacro('PMAIZMTUSDM', from).filter((p) => p.date <= asOf)
  const zc = bars('ZC=F')
  if (gulf.length && zc.length) {
    const spec = procSeries('PMAIZMTUSDM')
    const reference = monthlyAverages(zc, months).map((v) => (v == null ? null : usdPerTonne('corn', v)))
    series.push({ id: GULF_CORN, label: 'Gulf corn basis (IMF FOB − CBOT front)', dates: months, local: monthlyAverages(gulf, months), reference, unit: 'USD/t', localLabel: spec?.label ?? 'IMF US Gulf FOB maize (monthly)', referenceLabel: 'CBOT corn front, monthly average (USD/t)', sources: [{ name: 'FRED PMAIZMTUSDM', url: spec?.url ?? null, date: latestDate(gulf.map((p) => p.date)) }, { name: 'Yahoo ZC=F daily closes, monthly averages', url: null, date: latestDate(zc.map((p) => p.date)) }], note: 'Modeled proxy basis: the Gulf FOB is a monthly IMF average, not a daily quote', modeled: true })
  } else notes.push('Gulf corn basis: no IMF PMAIZMTUSDM or Yahoo ZC=F history stored — run npm run macro:refresh and npm run data:yahoo')
  return { series, notes }
}

/** E's BookView with the approval and policy blocks as the router serves them under /approvals and /policy (every refusal sentence under `blocked`, the policy's provenance). */
export type BookViewResponse = Omit<BookView, 'approvals' | 'policy'> & { approvals: ApprovalResponseRow[]; policy: PolicyResponse }

/**
 * GET /views/book (header): the contracts, hedges, stock and suppliers as rows, every line's ladder
 * off one pass with the pool view, the adverse-positive MTM of the lines that can be priced, the
 * basis monitor, the approvals with the persona's actions, the audit log with its chain
 * verification and the policy view.
 */
export function bookView(opts: ViewOptions): BookViewResponse {
  repo.ensureProcurement()
  const asOf = dateOf(opts.asOf ?? today())
  const asOfMonth = monthOf(asOf)
  const policy = repo.currentPolicy()
  const fx: BookFx = { spot: fxRate(asOf), aud: fxQuoteFor('spot', asOf, undefined, 'AUD') }
  const notes: string[] = []
  if (!fx.spot) notes.push(`no USD/PHP spot stored on or before ${asOf} — ${FX_FIX}`)
  const contracts = repo.listContracts()
  const fixations = repo.listFixations()
  const hedges = repo.listHedges()
  const suppliers = new Map(repo.listSuppliers().map((s) => [s.id, s.name]))
  const coverage = coverageFor({ asOf })
  const exposure = exposureView(asOf, { coverage })
  if (coverage.provenance.note) notes.push(coverage.provenance.note)
  if (exposure.provenance.note) notes.push(exposure.provenance.note)
  const exposures = new Map(exposure.byCommodity.map((x) => [x.commodity, x]))
  const ladders: LadderView[] = coverage.ladders.map((l) => ({ ...l, asset: assetOf(l.commodity) }))
  const mtm: MtmRow[] = []
  for (const ladder of ladders) {
    if (!ladder.cells.some((c) => c.r50 > 0)) continue
    const r = mtmRow(ladder, lineFigures(ladder.commodity, asOf, asOfMonth), exposures.get(ladder.commodity), fx.spot, policy.policy, asOf)
    if (r.row) mtm.push(r.row)
    if (r.note) notes.push(r.note)
  }
  if (mtm.length) notes.push(BASIS_SPLIT_NOTE)
  if (hedges.some((h) => REALISED_HEDGE.has(h.status))) notes.push(REALISED_FX_NOTE)
  const basis = basisSeries(asOf, asOfMonth)
  notes.push(...basis.notes)
  const gfx = governanceFx(asOf)
  const approvals = repo.listApprovals().map((a) => approvalRow(a, opts.persona, gfx))
  const audit = repo.listAudit({ limit: 500 })
  const seeded = seededDemo()
  if (contracts.length === 0 && hedges.length === 0) notes.unshift(`No book yet: ${SEED_FIX} or enter contracts and hedges`)
  return {
    ...stamp(opts.persona),
    asOf,
    demo: { db: basename(dbPath()), seeded },
    contracts: contracts.map((c) => contractRow(c, fixations, suppliers, asOf, fx)),
    hedges: hedges.map((h) => hedgeRow(h, { asOf, asOfMonth, fx, policy: policy.policy })),
    inventory: repo.listInventory({ asOfMax: asOf }),
    suppliers: supplierRows(contracts, asOfMonth),
    ladders,
    pool: coverage.pool,
    mtm,
    basis: basis.series,
    approvals,
    audit: { rows: audit, verify: repo.verifyChain() },
    policy: policyView(policy, asOf),
    provenance: provenance(`proc_contracts · proc_fixations · proc_hedges · proc_inventory · proc_suppliers · ${coverage.provenance.source} · ${exposure.provenance.source} · proc_approvals · proc_audit_log · proc_policy_versions`, asOf, {
      modeled: true,
      note: [...(seeded ? ['Demo book: a fictional book, never a statement about the client positions'] : []), ...new Set(notes)].join(' · '),
    }),
  }
}
