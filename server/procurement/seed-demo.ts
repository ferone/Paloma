// Demo dataset of the Commodity Procurement module, for a demo database ONLY:
//   DB_PATH=data/demo.db npm run proc:seed-demo     (the fund demo's database too: one demo shows both modules)
//   DB_PATH=data/demo.db npm run proc:clear-demo
// The inputs are shared/procurement/demo-book.ts (one source with the page fixture). Every row is
// tagged DEMO, ids are deterministic and the seed is re-runnable: a second run upserts the same rows,
// skips every governance step, budget and decision already recorded and yields identical counts in
// every proc_ table, the audit log included. Decisions a reader must know:
// - The as-of defaults to today (UTC) while the prices and stock counts stay dated at the snapshot
//   (DEMO_AS_OF, 2026-11-06): every reader takes the latest observation on or before the as-of, so a
//   later as-of still prices off the snapshot, and the budgets this seed writes (set_at = now) are
//   visible to its own mark and decisions — repo budgetFor reads "set on or before the as-of", so a
//   seed pinned to a past date would hide them. Nothing is backdated: the requirement months are the
//   fixed demo window (the snapshot month plus the policy horizon), a decision is recorded once per
//   (line, target month, action) whatever as-of an earlier run used, and one whose target month is
//   already past is skipped, never recorded late. Only the marks and alerts follow the day.
// - Never over a live row. The repo refuses a DEMO write on the reference tables and the
//   requirements, but on the last-writer tables (price snapshots, stock counts) and the id-keyed book
//   and models a DEMO write would re-tag a live row and a clear would then delete it, so the seed
//   checks every key it is about to write (liveRowClashes) and refuses, naming the rows, before
//   anything is written.
// - Prices go to proc_price_snapshots only — the listed months, one front per root under the root's
//   own symbol (the nearest listed month, labelled as the stand-in), USDPHP and the AUD driver AUDUSD
//   (fx.ts crosses it with the USD/PHP leg of each surface) — never to contract_bars or prices_daily,
//   so a real store always wins (prices.ts reads the snapshot last) and nothing impersonates a market
//   feed; the USD/PHP forward strip is the stored reference strip, not seeded. Governance sizes at
//   fx.ts governanceFx, the tick the router sizes with too: the budget rate (12M forward-strip
//   average, 63.65, Modeled) and the AUD cross on that same USD leg, each leg labelled with its own
//   source. DEMO-APR-0001 — the 60 kt corn basis contract on ZCK27 450 + $59.5/t — sizes at
//   US$14,199,441 ≈ US$14.2 M and ≈ ₱903.8 M, the room's figure, and routes to the CFO.
// - Governed subjects (the corn 60 kt, the AU wheat cargo, the SBM cargo, the ZM futures) are written as
//   drafts and moved by governance.submit()/transition() with instants derived from the clock (one
//   minute apart, the 'seed' row first), so the audit chain of a fresh database is reproducible; the
//   policy exception and the supplier award are evidence-sized subjects. On a re-run a subject whose
//   approval exists keeps its stored status and approval id, and a step applies only from the state
//   it expects. The database assigns the approval ids (AUTOINCREMENT): DEMO-APR-0001 is #1 on a fresh
//   database only — after proc:clear-demo the sequence continues, so the report and the CLI map the
//   labels to the ids and a reader resolves an approval by its subject (DEMO-CT-0011), never by a
//   hard-coded id.
// - Evidence and signals hold engine figures or narrative, never one dressed as the other: the April
//   cover in DEMO-APR-0001's evidence is the pure ladder's cell over the demo book, the ZM hedge's
//   fill is the book's price, and the figures the page fixture's recommendation narrative states
//   (value percentiles, seasonal means, carry, a landed ratio: Stage 9's strategy signals, not an
//   output of this build) sit under one `narrative` key flagged modeled with their source.
// - The hedge-share rule is asserted before anything is written: the pure ladder over the shared book
//   and the model's requirements must show a derivative share ≤ 20 % of the next 12 months' P50 (the
//   disclosed ceiling) for milling wheat, feed wheat and soybean meal — a doctored book throws.
// - Everything but the mark is one transaction (ensureProcurement() runs before it, repo.ts header),
//   so a failed seed leaves nothing behind; the mark (runMark, asynchronous) follows and writes the
//   first proc_marks / proc_marks_group rows and the alerts under tag DEMO.
// - Budgets come from budgetsFromStrip(2027) on the first run only (a re-run would append a version);
//   a line whose price chain is incomplete (no freight proxy before npm run proc:data) is skipped and
//   reported, never invented, and its audit row carries the wall clock (the service's own stamp).
// - A decision is recorded only when at least one of its three pre-registered benchmarks resolves
//   (decisions.ts preRegisteredBenchmarks, nothing written): the log is append-only, so a
//   recommendation recorded with every benchmark null could never be scored. On a fresh demo
//   database the lines whose chain is incomplete (the freight proxies npm run proc:data stores, the
//   landed-params handling input) are reported under `unresolved` and recorded by the next run once
//   the chain exists. The FY2027 budgets are built on the first run only (seedBudgets returns early
//   once any FY2027 DEMO budget exists), so a line skipped then stays unbudgeted until the demo book
//   is cleared and seeded again.
// - clearDemo() is repo.deleteDemoRows(): every DEMO row goes, the audit rows stay (append-only) and
//   are reported as kept, the AI window checks stay (a spend ledger; their card link turns NULL), live
//   rows and the stored strip are untouched.
// - The CLI refuses the real database: a resolved path whose basename is gold.db, or DB_PATH unset.
import { basename } from 'node:path'
import { dbPath } from '../db/client.js'
import type { JobContext } from '../jobs/registry.js'
import {
  PROC_COMMODITY_IDS,
  isoDateSchema,
  monthOf,
  monthRange,
  type AdviceStance,
  type ApprovalSubject,
  type Coefficient,
  type Contract,
  type CoverageLadder,
  type Fixation,
  type Hedge,
  type HedgeRoot,
  type Inventory,
  type Persona,
  type ProcAction,
  type ProcCommodityId,
  type ProcState,
  type RequirementLine,
  type ResolvedRequirement,
} from '../../shared/procurement.js'
import { coverageLadder } from '../../shared/procurement/coverage.js'
import { DEMO_AS_OF, DEMO_CONTRACTS, DEMO_FIXATIONS, DEMO_FX, DEMO_HEDGES, DEMO_INVENTORY, DEMO_KE_HEDGE, DEMO_OPTIONS_HEDGES, DEMO_PLAN, DEMO_REQUIREMENT_MODELS, DEMO_SETTLES, DEMO_SUPPLIERS, type DemoRequirementModel } from '../../shared/procurement/demo-book.js'
import { DEFAULT_HORIZON_MONTHS } from './coverage.js'
import { preRegisteredBenchmarks, recordDecision, type DecisionBody, type PreRegistered } from './decisions.js'
import { governanceFx } from './fx.js'
import { advise, submit, transition } from './governance.js'
import { runMark } from './jobs.js'
import { DEFAULT_ORIGINS, budgetsFromStrip, type BudgetsFromStrip } from './landedCost.js'
import { contractSymbol, settleFor } from './prices.js'
import {
  ProcInvariantError,
  addFixation,
  auditProc,
  currentPolicy,
  deleteDemoRows,
  demoCounts,
  ensureProcurement,
  getConsumptionModel,
  getContract,
  getHedge,
  getSupplier,
  landedParamsFor,
  listAdvice,
  listApprovals,
  listAudit,
  listBudgets,
  listCoefficients,
  listDecisions,
  listFixations,
  listInventory,
  listPriceSnapshots,
  upsertConsumptionModel,
  upsertContract,
  upsertHedge,
  upsertInventory,
  upsertLandedParams,
  upsertPriceSnapshots,
  upsertRequirements,
  upsertSupplier,
  withTransaction,
  type ConsumptionModelSpec,
} from './repo.js'
import { evaluateConsumptionModel, modeledRowsFor } from './requirements.js'

const TAG = 'DEMO'
/** The budget year the seed builds from the strip. */
const FISCAL_YEAR = 2027
/** The lines the disclosed hedge ceiling covers and the ceiling itself (SMC preliminary prospectus, 2026-07-06, p. 94: "up to 20 % of its wheat and soybean meal requirements"). */
const HEDGE_SHARE_LINES: readonly ProcCommodityId[] = ['milling_wheat', 'feed_wheat', 'soymeal']
const HEDGE_SHARE_MAX_PCT = 20
/** The fixed requirement window: the snapshot month plus the policy horizon (25 months), whatever the as-of. */
export const DEMO_MONTHS: readonly string[] = monthRange(monthOf(DEMO_AS_OF), DEFAULT_HORIZON_MONTHS + 1)
const CLOCK_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
/** Where the narrative figures of the evidence and signals come from (header). */
const NARRATIVE_SOURCE = "DEMO seed: the page fixture's recommendation narrative, not an engine output of this build (Stage 9 strategy signals)"

const noop: JobContext = { progress() {}, log() {}, runId: null }
const today = (): string => new Date().toISOString().slice(0, 10)
/** The i-th instant of a run: the clock plus i minutes. */
const instant = (clock: string, i: number): string => new Date(Date.parse(clock) + i * 60_000).toISOString()

export interface SeedOptions {
  /** Business as-of of the seed (budgets, governance, decisions, the mark); today (UTC) when omitted. */
  asOf?: string
  /** ISO instant the audit rows are stamped from (`${asOf}T00:00:00Z` when omitted): a fixed one makes the chain reproducible. */
  clock?: string
}

export interface SeedReport {
  asOf: string
  clock: string
  /** How the ZC strip resolves at the as-of: the seeded snapshot, or a stored settle a real feed wrote. */
  prices: { snapshots: number; stripSource: 'snapshot' | 'stored' | 'none'; label: string | null }
  requirements: { models: number; modeled: number; plan: number }
  book: { suppliers: number; inventory: number; contracts: number; fixations: number; hedges: number }
  /** Approval id per label (the database assigns them), the governance steps applied and those already recorded. */
  governance: { approvals: Record<string, number>; applied: string[]; skipped: string[] }
  /** Budget rows written by this run (0 when the fiscal year was already seeded) and the lines or months the strip could not price. */
  budgets: { written: number; existing: number; skipped: BudgetsFromStrip['skipped'] }
  /** DEMO per-origin landed-cost parameter rows written (the modeled arrastre charge the live base rows leave as a required input). */
  landedParams: number
  /** Decision ids recorded by this run, the ones skipped (already recorded, target month past) and the ones no benchmark resolves for yet (header). */
  decisions: { recorded: string[]; skipped: string[]; unresolved: string[] }
  /** runMark's one-line summary. */
  mark: string
  /** DEMO rows per proc_ table (repo demoCounts), the audit log included. */
  counts: Record<string, number>
}

/** The book inputs the hedge-share rule and the live-row check are judged on (the shared book by default). */
export interface DemoBookInputs {
  contracts: Contract[]
  fixations: Fixation[]
  hedges: Hedge[]
  inventory: Inventory[]
}

/** The seed's book: the shared contracts, fixations and stock on hand, the shared hedges plus the KE hedge. */
export const DEMO_BOOK: DemoBookInputs = { contracts: DEMO_CONTRACTS, fixations: DEMO_FIXATIONS, hedges: [...DEMO_HEDGES, DEMO_KE_HEDGE, ...DEMO_OPTIONS_HEDGES], inventory: DEMO_INVENTORY }

/**
 * Why the CLI must not run against `path`: the real database (basename gold.db) or no DB_PATH at all
 * (the default resolves to it); null when the path is a demo database named by DB_PATH.
 */
export function seedRefusal(path: string, dbPathEnv: string | undefined): string | null {
  const unset = dbPathEnv == null || dbPathEnv.trim() === ''
  return unset || basename(path).toLowerCase() === 'gold.db' ? `Refusing to seed ${path}: set DB_PATH=data/demo.db (the real database is never seeded)` : null
}

// ---------------------------------------------------------------------------
// Requirement model and the pure ladder over the book
// ---------------------------------------------------------------------------

/** One constant-driver model per (line, business unit): the unit's share of the annual tonnes under the line's seasonal index (header). */
function modelSpec(m: DemoRequirementModel, share: number): ConsumptionModelSpec {
  const prior = m.scalePrior
  return {
    driver: { kind: 'constant', annualT: m.annualT * share, unit: 't', seasonalityCoefficientId: m.seasonCoefficientId },
    coefficientIds: [],
    scalePrior: { low: prior.low * share, high: prior.high * share, unit: prior.unit, note: share < 1 ? `${prior.note} · ${Math.round(share * 100)} % of the line` : prior.note },
    horizonBand: m.horizonBand,
    lossPct: 0,
    note: 'MODELED from public anchors (DEMO seed): replace with the client plan or actuals',
  }
}

const modelId = (bu: string, line: ProcCommodityId): string => `DEMO-CM-${bu}-${line}`

/** The modeled base-scenario requirements of a line per business unit over the demo window, as the pure ladder reads them (no database). */
function modeledRequirements(line: ProcCommodityId, asOf: string, coefficients: Coefficient[]): ResolvedRequirement[] {
  const model = DEMO_REQUIREMENT_MODELS.find((m) => m.commodity === line)
  if (!model) return []
  return model.shares.flatMap(({ bu, share }) =>
    evaluateConsumptionModel(modelSpec(model, share), coefficients, [...DEMO_MONTHS], asOf).rows.map((r) => ({ commodity: line, entityId: bu, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90, sourceUsed: 'modeled' as const, lineIds: [] })),
  )
}

/**
 * The pure coverage ladder of a line over a book (statuses as the book states them: a submitted
 * subject is not yet cover) and the model's requirements as of `asOf`, under the current policy —
 * what the hedge-share rule and DEMO-APR-0001's evidence are judged on, with no database row read
 * but the policy and the coefficients.
 */
export function demoLadder(line: ProcCommodityId, asOf: string, book: DemoBookInputs = DEMO_BOOK, coefficients: Coefficient[] = listCoefficients()): CoverageLadder {
  const date = isoDateSchema.parse(asOf)
  const policy = currentPolicy()
  return coverageLadder({
    asOf: date,
    commodity: line,
    requirements: modeledRequirements(line, date, coefficients),
    contracts: book.contracts.filter((c) => c.commodity === line),
    fixations: book.fixations,
    hedges: book.hedges.filter((h) => h.commodity === line),
    inventory: book.inventory.filter((i) => i.commodity === line),
    policy: policy.policy,
    policyVersion: policy.version,
    referenceUsdT: {},
    horizonMonths: DEFAULT_HORIZON_MONTHS,
  })
}

/** Derivative share of the next 12 months' P50 per ceiling line (the pure ladder's summary; null without a requirement), over the given book as of `asOf`. */
export function derivativeShares(asOf: string, book: DemoBookInputs = DEMO_BOOK, coefficients: Coefficient[] = listCoefficients()): Partial<Record<ProcCommodityId, number | null>> {
  return Object.fromEntries(HEDGE_SHARE_LINES.map((line) => [line, demoLadder(line, asOf, book, coefficients).summary.derivativeSharePct]))
}

/** Throw when the book's derivative share exceeds the disclosed 20 % ceiling on any wheat line or soybean meal (header). */
export function assertHedgeShare(asOf: string, book: DemoBookInputs = DEMO_BOOK, coefficients?: Coefficient[]): void {
  const shares = derivativeShares(asOf, book, coefficients)
  const over = HEDGE_SHARE_LINES.filter((line) => (shares[line] ?? 0) > HEDGE_SHARE_MAX_PCT)
  if (over.length > 0) {
    throw new Error(`demo book breaches the disclosed hedge ceiling: derivative share ${over.map((l) => `${l} ${(shares[l] ?? 0).toFixed(1)} %`).join(', ')} above ${HEDGE_SHARE_MAX_PCT} % of the next 12 months' P50 (SMC prospectus 2026-07-06 p. 94)`)
  }
}

// ---------------------------------------------------------------------------
// Prices and the live-row check
// ---------------------------------------------------------------------------

type SnapshotRow = Parameters<typeof upsertPriceSnapshots>[0][number]

/** The snapshot rows (header): every listed month of DEMO_SETTLES, a front per root, USDPHP and AUDUSD, all dated DEMO_AS_OF. */
export function snapshotRows(): SnapshotRow[] {
  const rows: SnapshotRow[] = []
  for (const [root, months] of Object.entries(DEMO_SETTLES) as [HedgeRoot, Record<string, number>][]) {
    const exchange = root === 'SB' ? 'ICE' : 'CME'
    const listed = Object.entries(months).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    for (const [month, price] of listed) rows.push({ asOf: DEMO_AS_OF, symbol: contractSymbol(root, month), price, source: `${exchange} settle`, note: `DEMO seed: ${root} ${month} settle of ${DEMO_AS_OF}`, tag: TAG })
    const [frontMonth, front] = listed[0]
    rows.push({ asOf: DEMO_AS_OF, symbol: root, price: front, source: `${exchange} settle (nearest listed month)`, note: `DEMO seed: ${contractSymbol(root, frontMonth)} stands in for the continuous front`, tag: TAG })
  }
  rows.push({ asOf: DEMO_AS_OF, symbol: 'USDPHP', price: DEMO_FX.usdPhp, source: 'BSP weighted average', note: `DEMO seed: BSP reference rate of ${DEMO_AS_OF}`, tag: TAG })
  rows.push({ asOf: DEMO_AS_OF, symbol: 'AUDUSD', price: DEMO_FX.audUsd, source: 'Yahoo AUDUSD=X', note: `DEMO seed: AUD/USD close of ${DEMO_AS_OF}, the AUD driver fx.ts crosses with the USD/PHP leg of each surface`, tag: TAG })
  return rows
}

/**
 * The keys the seed is about to write that a LIVE row already holds, named `<table> <key>`: the
 * price snapshots and stock counts (natural keys the last writer owns), the suppliers, contracts,
 * hedges and consumption models (id-keyed). Empty when the seed may run.
 */
export function liveRowClashes(book: DemoBookInputs = DEMO_BOOK, rows: SnapshotRow[] = snapshotRows()): string[] {
  const clashes: string[] = []
  const liveSnapshots = new Set(listPriceSnapshots({ asOf: DEMO_AS_OF, tag: 'live' }).map((s) => `${s.asOf}/${s.symbol}`))
  for (const r of rows) if (liveSnapshots.has(`${r.asOf}/${r.symbol}`)) clashes.push(`proc_price_snapshots ${r.asOf}/${r.symbol}`)
  const liveStock = listInventory({ tag: 'live' })
  for (const i of book.inventory) {
    if (liveStock.some((l) => l.entityId === i.entityId && l.commodity === i.commodity && l.asOf === i.asOf && l.location === i.location)) clashes.push(`proc_inventory ${i.entityId}/${i.commodity}/${i.asOf}/${i.location}`)
  }
  for (const s of DEMO_SUPPLIERS) if (getSupplier(s.id)?.tag === 'live') clashes.push(`proc_suppliers ${s.id}`)
  for (const c of book.contracts) if (getContract(c.id)?.tag === 'live') clashes.push(`proc_contracts ${c.id}`)
  for (const h of book.hedges) if (getHedge(h.id)?.tag === 'live') clashes.push(`proc_hedges ${h.id}`)
  for (const m of DEMO_REQUIREMENT_MODELS) for (const { bu } of m.shares) if (getConsumptionModel(modelId(bu, m.commodity))?.tag === 'live') clashes.push(`proc_consumption_models ${modelId(bu, m.commodity)}`)
  return clashes
}

// ---------------------------------------------------------------------------
// Governance history and decisions
// ---------------------------------------------------------------------------

/** What the evidence builders read: the as-of and the coefficients the pure ladder needs. */
interface SeedContext {
  asOf: string
  coefficients: Coefficient[]
}

interface HistoryStep {
  action: ProcAction
  persona: Persona
  /** The approval state the step applies from; any other state means it was already applied (or never can be) and it is skipped. */
  from: ProcState
  reason: string | null
  actorNote?: string
}

interface History {
  label: string
  subjectType: ApprovalSubject
  subjectId: string
  /** The evidence body of the submission: inputs and engine figures, narrative under `narrative` (header). */
  evidence: (ctx: SeedContext) => Record<string, unknown>
  note?: string
  /** Advice recorded while the approval is open (options program Stage 3: the Head of Procurement on a derivative), before the steps. */
  advice?: { persona: Persona; stance: AdviceStance; note: string }[]
  steps: HistoryStep[]
}

/** Narrative figures under one key, flagged modeled with their source (header). */
const narrative = (figures: Record<string, unknown>): { narrative: Record<string, unknown> } => ({ narrative: { ...figures, modeled: true, source: NARRATIVE_SOURCE } })

function hedgeOf(id: string): Hedge {
  const h = DEMO_BOOK.hedges.find((x) => x.id === id)
  if (!h) throw new Error(`demo book has no hedge ${id}`)
  return h
}

/** The corn ladder's cell for a month before the governed contract counts (it is submitted in the book, not cover): the evidence of DEMO-APR-0001. */
function cornCoverage(month: string, ctx: SeedContext): Record<string, unknown> {
  const cell = demoLadder('corn', ctx.asOf, DEMO_BOOK, ctx.coefficients).cells.find((c) => c.month === month)
  if (!cell) throw new Error(`the corn ladder as of ${ctx.asOf} has no ${month} cell`)
  return { month, volumeSecuredPct: cell.pct.volumeSecured, priceProtectedPct: cell.pct.priceProtected, effectiveMinPct: cell.effectiveMinPct, effectiveMaxPct: cell.effectiveMaxPct, status: cell.status, source: `pure coverage ladder over the demo book and the modeled requirements as of ${ctx.asOf}, before this contract` }
}

const ZM_HEDGE = hedgeOf('DEMO-HG-0002')

/** The demo's approvals in submission order: the corn 60 kt first (DEMO-APR-0001, awaiting the CFO), then one executed, one escalated, one approved, one rejected and one withdrawn. */
const HISTORY: History[] = [
  { label: 'DEMO-APR-0001', subjectType: 'contract', subjectId: 'DEMO-CT-0011', evidence: (ctx) => ({ pricesAsOf: DEMO_AS_OF, zck27: DEMO_SETTLES.ZC?.['2027-05'] ?? null, coverage: cornCoverage('2027-04', ctx) }), steps: [] },
  {
    label: 'DEMO-APR-0002',
    subjectType: 'hedge',
    subjectId: ZM_HEDGE.id,
    evidence: () => ({ pricesAsOf: DEMO_AS_OF, zmn27: DEMO_SETTLES.ZM?.[ZM_HEDGE.contractMonth] ?? null, fill: ZM_HEDGE.price }),
    steps: [
      { action: 'approve', persona: 'cfo', from: 'submitted', reason: 'Delta cover for Apr–May SBM' },
      { action: 'execute', persona: 'treasury', from: 'approved', reason: `Executed through SMC treasury at ${ZM_HEDGE.price.toFixed(2)}`, actorNote: 'SMC treasury desk' },
    ],
  },
  { label: 'DEMO-APR-0003', subjectType: 'contract', subjectId: 'DEMO-CT-0013', evidence: () => ({ pricesAsOf: DEMO_AS_OF, audusd: DEMO_FX.audUsd }), steps: [{ action: 'escalate', persona: 'head_procurement', from: 'submitted', reason: 'Escalated: AUD-priced contract, FX cross not yet hedged' }] },
  { label: 'DEMO-APR-0004', subjectType: 'contract', subjectId: 'DEMO-CT-0017', evidence: () => ({ pricesAsOf: DEMO_AS_OF }), steps: [{ action: 'approve', persona: 'head_procurement', from: 'submitted', reason: 'Within authority; fills the March minimum' }] },
  {
    label: 'DEMO-APR-0005',
    subjectType: 'policy_exception',
    subjectId: 'origin-share-2026-12',
    evidence: () => ({ commodity: 'corn', notionalUsd: 2_200_000, volumeT: 35_000, windowStart: '2026-12-01', windowEnd: '2026-12-31', rule: 'originMaxShare', ...narrative({ share: 0.68 }) }),
    note: 'Exception: US share of the Dec-2026 bucket above 60 %',
    steps: [{ action: 'reject', persona: 'risk_committee', from: 'submitted', reason: 'Rejected: split the parcel with a South American origin' }],
  },
  {
    label: 'DEMO-APR-0006',
    subjectType: 'supplier_award',
    subjectId: 'S-06',
    evidence: () => ({ commodity: 'malt', notionalUsd: 62_000_000, volumeT: 100_000, windowStart: '2026-12-01', windowEnd: '2027-11-30', tender: 'MALT-2627' }),
    note: 'Malt crop-year award 2026/27, 100,000 t, Maltster A (EU)',
    steps: [{ action: 'withdraw', persona: 'desk', from: 'submitted', reason: 'Withdrawn: re-tendered in two lots' }],
  },
  // Options program Stage 8: a collar advised, approved by the CFO and executed by Treasury; a call advised and waiting.
  {
    label: 'DEMO-APR-0007',
    subjectType: 'hedge',
    subjectId: 'DEMO-HG-0006',
    evidence: () => ({ pricesAsOf: DEMO_AS_OF, zck27: DEMO_SETTLES.ZC?.['2027-05'] ?? null, structure: 'zero-cost collar: buy the 480 call, sell the 425 put, 40 lots' }),
    advice: [{ persona: 'head_procurement', stance: 'support', note: 'May corn is half fixed: the collar caps the open half without paying a premium' }],
    steps: [
      { action: 'approve', persona: 'cfo', from: 'submitted', reason: 'Zero-cost collar within the derivative limit' },
      { action: 'execute', persona: 'treasury', from: 'approved', reason: 'Both legs filled through SMC treasury', actorNote: 'SMC treasury desk' },
    ],
  },
  {
    label: 'DEMO-APR-0008',
    subjectType: 'hedge',
    subjectId: 'DEMO-HG-0008',
    evidence: () => ({ pricesAsOf: DEMO_AS_OF, zcn27: DEMO_SETTLES.ZC?.['2027-07'] ?? null, structure: 'bought call 470, 30 lots' }),
    advice: [{ persona: 'head_procurement', stance: 'note', note: 'Prefer a collar if the premium stays above 4 % of the forward' }],
    steps: [],
  },
]

/** Subjects the history moves: written as drafts on the first run, kept as governance left them afterwards. */
const GOVERNED_SUBJECTS = HISTORY.filter((h) => h.subjectType === 'contract' || h.subjectType === 'hedge').map((h) => h.subjectId)
/** The governed subjects and, for a structure, every leg sharing its id (a collar's sold put moves with its bought call). */
const GOVERNED = new Set([...GOVERNED_SUBJECTS, ...DEMO_OPTIONS_HEDGES.filter((h) => h.structureId != null && DEMO_OPTIONS_HEDGES.some((g) => GOVERNED_SUBJECTS.includes(g.id) && g.structureId === h.structureId)).map((h) => h.id)])

/** The six recommendations of the demo, recorded at the as-of with their benchmarks pre-registered off the snapshot; the book's references stay top-level, the narrative figures under `narrative`. */
const DECISIONS: DecisionBody[] = [
  {
    commodity: 'corn',
    entityId: 'bmeg',
    kind: 'recommendation',
    targetMonth: '2027-03',
    action: 'buy_physical',
    tonnes: 12_000,
    rationale: 'Layer 12,000 t of Mar-2027 corn as a CFR basis contract in three tranches: the value signal (27th inflation-adjusted percentile) and the Nov→Mar seasonal agree, the ensemble is validated at h4 and March sits below target; carry contradicts',
    signals: narrative({ valuePercentile: 27, seasonalMeanPct: 4.1, carryUsdT: 3.4, recommendationId: 101 }),
    overrideOf: null,
    reasonCode: null,
  },
  {
    commodity: 'corn',
    entityId: 'bmeg',
    kind: 'recommendation',
    targetMonth: '2027-09',
    action: 'wait',
    tonnes: 0,
    rationale: 'Wait on Sep-2027: cover sits at the band minimum and the harvest-low window favours later buying; the release blackout and ZCU27 liquidity clip the proposed 15 kt to zero',
    signals: narrative({ seasonalMeanPct: -6.2, clips: ['release_blackout', 'liquidity'], recommendationId: 102 }),
    overrideOf: null,
    reasonCode: null,
  },
  {
    commodity: 'soymeal',
    entityId: 'bmeg',
    kind: 'recommendation',
    targetMonth: '2027-04',
    action: 'hedge_futures',
    tonnes: 13_608,
    rationale: 'ZMN27 futures, 150 lots (13,608 t): delta cover for Apr–May soybean meal, executed through SMC treasury',
    signals: { hedgeId: ZM_HEDGE.id, ...narrative({ valuePercentile: 83 }) },
    overrideOf: null,
    reasonCode: null,
  },
  {
    commodity: 'milling_wheat',
    entityId: 'smmi',
    kind: 'recommendation',
    targetMonth: '2027-03',
    action: 'buy_call',
    tonnes: 13_608,
    rationale: 'ZWH27 600 call, 100 lots at 22.5¢: the price percentile is 83rd (restrict), so March holds the minimum with options rather than fixed cover',
    signals: { hedgeId: 'DEMO-HG-0003', ...narrative({ valuePercentile: 83 }) },
    overrideOf: null,
    reasonCode: null,
  },
  {
    commodity: 'feed_wheat',
    entityId: 'bmeg',
    kind: 'recommendation',
    targetMonth: '2027-01',
    action: 'buy_physical',
    tonnes: 20_000,
    rationale: 'Pool rule: Australian feed wheat lands below corn-equivalent parity (landed ratio 0.84 vs the 0.948 poultry / 0.974 swine ME thresholds); Jan-2027 CFR Geelong',
    signals: { contractId: 'DEMO-CT-0015', ...narrative({ landedRatio: 0.84 }) },
    overrideOf: null,
    reasonCode: null,
  },
  {
    commodity: 'malt',
    entityId: 'smb',
    kind: 'recommendation',
    targetMonth: '2027-01',
    action: 'buy_physical',
    tonnes: 7_900,
    rationale: 'Crop-year call-off: Jan-2027 CIF Manila at the maltster contract price (fix 80–100 % of the crop year by Q1)',
    signals: { contractId: 'DEMO-CT-0019' },
    overrideOf: null,
    reasonCode: null,
  },
]

const decisionLabel = (d: DecisionBody): string => `${d.commodity} ${d.action} ${d.targetMonth}`

const CURVE_NOTE = 'futuresCurvePhpT not set: '
/** What the price chain lacks: the target month's own gap note (one month states every gap of the window), else every note. */
const chainGap = (pre: PreRegistered): string => pre.sources.notes.find((n) => n.startsWith(CURVE_NOTE))?.slice(CURVE_NOTE.length) ?? pre.sources.notes.join(' · ')

// ---------------------------------------------------------------------------
// The seed
// ---------------------------------------------------------------------------

/** Write the consumption models, their modeled rows over the demo window and the client plan rows; returns the counts. */
function seedRequirements(asOf: string, coefficients: Coefficient[]): SeedReport['requirements'] {
  const modeled: RequirementLine[] = []
  let models = 0
  for (const m of DEMO_REQUIREMENT_MODELS) {
    for (const { bu, share } of m.shares) {
      const model = upsertConsumptionModel({ id: modelId(bu, m.commodity), entityId: bu, commodity: m.commodity, spec: modelSpec(m, share), tag: TAG })
      models++
      modeled.push(...modeledRowsFor(model, coefficients, [...DEMO_MONTHS], asOf, { tag: TAG }))
    }
  }
  const plan: RequirementLine[] = modeled
    .filter((r) => r.commodity === DEMO_PLAN.commodity && r.month === DEMO_PLAN.month)
    .map((r) => ({ ...r, id: `DEMO-PLAN-${r.commodity}-${r.entityId}-${r.month}`, source: 'plan', p10: r.p50 * DEMO_PLAN.p10Share, derivation: null, modelId: null }))
  upsertRequirements([...modeled, ...plan])
  return { models, modeled: modeled.length, plan: plan.length }
}

/** Write the suppliers, the stock on hand, the contracts with their fixations and the hedges (governed subjects per the header). */
function seedBook(): SeedReport['book'] {
  for (const s of DEMO_SUPPLIERS) upsertSupplier(s)
  for (const i of DEMO_BOOK.inventory) upsertInventory(i)
  let fixations = 0
  for (const c of DEMO_BOOK.contracts) {
    const existing = getContract(c.id)
    const settled = existing != null && existing.approvalId != null
    upsertContract({ ...c, status: settled ? existing.status : GOVERNED.has(c.id) ? 'draft' : c.status, approvalId: settled ? existing.approvalId : null })
    for (const f of DEMO_BOOK.fixations.filter((x) => x.contractId === c.id)) {
      if (listFixations(c.id).length === 0) addFixation({ contractId: f.contractId, fixedAt: f.fixedAt, tonnes: f.tonnes, futuresPrice: f.futuresPrice, note: f.note, tag: TAG })
      fixations++
    }
  }
  for (const h of DEMO_BOOK.hedges) {
    const existing = getHedge(h.id)
    const settled = existing != null && existing.approvalId != null
    upsertHedge({ ...h, status: settled ? existing.status : GOVERNED.has(h.id) ? 'draft' : h.status, approvalId: settled ? existing.approvalId : null })
  }
  return { suppliers: DEMO_SUPPLIERS.length, inventory: DEMO_BOOK.inventory.length, contracts: DEMO_BOOK.contracts.length, fixations, hedges: DEMO_BOOK.hedges.length }
}

/** Replay the governance history (header): submit where no approval stands, each step from the state it expects; instants from the clock, after the seed row; sized at fx.ts governanceFx. */
function seedGovernance(ctx: SeedContext, clock: string): SeedReport['governance'] {
  const fx = governanceFx(ctx.asOf)
  if (fx.usdPhp == null) throw new Error(`no USD/PHP rate on or before ${ctx.asOf}: the USDPHP snapshot was not written`)
  const out: SeedReport['governance'] = { approvals: {}, applied: [], skipped: [] }
  let tick = 1
  for (const h of HISTORY) {
    let a = listApprovals({ subjectType: h.subjectType, subjectId: h.subjectId, tag: TAG }).at(-1)
    if (a) out.skipped.push(`${h.label} submit`)
    else {
      a = submit({ subjectType: h.subjectType, subjectId: h.subjectId, evidence: h.evidence(ctx), note: h.note }, 'desk', fx, { asOf: ctx.asOf, at: instant(clock, tick++), tag: TAG })
      out.applied.push(`${h.label} submit`)
    }
    for (const adv of h.advice ?? []) {
      if (listAdvice({ approvalId: a.id }).some((x) => x.persona === adv.persona) || (a.state !== 'submitted' && a.state !== 'escalated')) {
        out.skipped.push(`${h.label} advise`)
        continue
      }
      advise(a.id, adv.persona, { stance: adv.stance, note: adv.note }, { at: instant(clock, tick++) })
      out.applied.push(`${h.label} advise`)
    }
    for (const s of h.steps) {
      if (a.state !== s.from) {
        out.skipped.push(`${h.label} ${s.action}`)
        continue
      }
      a = transition(a.id, s.action, s.persona, { reason: s.reason, ...(s.actorNote ? { actorNote: s.actorNote } : {}) }, fx, { at: instant(clock, tick++) })
      out.applied.push(`${h.label} ${s.action}`)
    }
    out.approvals[h.label] = a.id
  }
  return out
}

/** Modeled arrastre / stevedoring charge of the demo, PHP/t (a private-berth estimate; a live install enters its own). */
export const DEMO_HANDLING_PHP_T = 420

/**
 * The live base landed-params rows leave the arrastre charge NULL on purpose (a required input of a
 * live install, an explicit empty state). The demo cannot price a single import tonne without it, so
 * the seed writes one DEMO row per (line, import origin) that copies the line's base row and fills the
 * charge with a modeled 420 PHP/t — hatched as Modeled on every waterfall, cleared with the demo, never
 * touching the live rows (new ids, so the repo's tag rule admits them).
 */
function seedLandedParams(): number {
  let written = 0
  for (const line of PROC_COMMODITY_IDS) {
    for (const origin of DEFAULT_ORIGINS[line]) {
      if (origin === 'PH') continue
      const base = landedParamsFor(line, origin)
      if (!base || base.handlingPhpT != null) continue
      upsertLandedParams(
        {
          ...base,
          id: `${line}:${origin}`,
          origin,
          handlingPhpT: DEMO_HANDLING_PHP_T,
          source: `${base.source} · DEMO: arrastre / stevedoring ${DEMO_HANDLING_PHP_T} PHP/t (private-berth estimate; a required input in a live install)`,
          modeled: true,
        },
        TAG,
      )
      written++
    }
  }
  return written
}

/** The fiscal year's budgets from the strip, once: a re-run reports the rows already there. */
function seedBudgets(asOf: string): SeedReport['budgets'] {
  const existing = listBudgets({ fiscalYear: FISCAL_YEAR, tag: TAG }).length
  if (existing > 0) return { written: 0, existing, skipped: [] }
  const built = budgetsFromStrip(FISCAL_YEAR, { setBy: 'system', asOf, tag: TAG })
  return { written: built.rows.length, existing: 0, skipped: built.skipped }
}

/**
 * Record the recommendations not yet on the log — once per (line, target month, action), whatever
 * as-of a previous run used; a target month already past is skipped, never recorded late, and one
 * no benchmark resolves for is left for a later run (header).
 */
function seedDecisions(asOf: string, clock: string, approvals: Record<string, number>): SeedReport['decisions'] {
  const out: SeedReport['decisions'] = { recorded: [], skipped: [], unresolved: [] }
  const existing = listDecisions({ tag: TAG })
  let tick = 1 + HISTORY.reduce((n, h) => n + 1 + h.steps.length, 0) + existing.length
  for (const d of DECISIONS) {
    const label = decisionLabel(d)
    if (d.targetMonth < monthOf(asOf)) {
      out.skipped.push(`${label}: target month before the as-of month`)
      continue
    }
    if (existing.some((x) => x.commodity === d.commodity && x.targetMonth === d.targetMonth && x.action === d.action)) {
      out.skipped.push(`${label}: already recorded`)
      continue
    }
    const pre = preRegisteredBenchmarks(d, asOf)
    if (Object.values(pre.benchmarks).every((b) => b == null)) {
      out.unresolved.push(`${label}: no benchmark resolves at ${asOf} — complete the price chain (npm run proc:data, the landed-params inputs) and re-run the seed, which records it once: ${chainGap(pre)}`)
      continue
    }
    const approvalId = d.signals.hedgeId === ZM_HEDGE.id ? (approvals['DEMO-APR-0002'] ?? null) : null
    out.recorded.push(recordDecision(d, 'system', { asOf, tag: TAG, at: instant(clock, tick++), approvalId }).id)
  }
  return out
}

/**
 * Seed the demo dataset (header): the models and requirements, the book, the snapshot prices, the
 * governance history, the FY2027 budgets and the decisions in one transaction, then the first mark.
 * Re-runnable; a malformed as-of or clock is a ZodError / Error, a doctored book or a live row on a
 * seeded key a thrown refusal, all before anything is written.
 */
export async function seedDemo(opts: SeedOptions = {}): Promise<SeedReport> {
  const asOf = isoDateSchema.parse(opts.asOf ?? today())
  const clock = opts.clock ?? `${asOf}T00:00:00Z`
  if (!CLOCK_RE.test(clock) || !Number.isFinite(Date.parse(clock))) throw new Error(`clock must be an ISO instant like 2026-11-08T01:00:00Z (got ${clock})`)
  ensureProcurement()
  const ctx: SeedContext = { asOf, coefficients: listCoefficients() }
  assertHedgeShare(asOf, DEMO_BOOK, ctx.coefficients)
  const rows = snapshotRows()
  const clashes = liveRowClashes(DEMO_BOOK, rows)
  if (clashes.length > 0) throw new ProcInvariantError(`refusing to seed: ${clashes.map((c) => `${c} is a live row`).join('; ')}; a DEMO write may not replace it (nothing was written)`)
  const seeded = withTransaction(() => {
    const requirements = seedRequirements(asOf, ctx.coefficients)
    const snapshots = upsertPriceSnapshots(rows)
    const book = seedBook()
    if (listAudit({ entity: 'seed', entityId: TAG, limit: 1 }).length === 0) {
      auditProc({
        entity: 'seed',
        entityId: TAG,
        action: 'seed',
        actorPersona: 'system',
        actorNote: 'proc:seed-demo',
        after: { models: requirements.models, contracts: book.contracts, fixations: book.fixations, inventory: book.inventory, hedges: book.hedges, approvals: HISTORY.length, decisions: DECISIONS.length },
        context: { asOf, snapshotAsOf: DEMO_AS_OF },
        tag: TAG,
        at: instant(clock, 0),
      })
    }
    const governance = seedGovernance(ctx, clock)
    const landedParams = seedLandedParams()
    const budgets = seedBudgets(asOf)
    const decisions = seedDecisions(asOf, clock, governance.approvals)
    return { requirements, snapshots, book, governance, landedParams, budgets, decisions }
  })
  const mark = await runMark(noop, { asOf, tag: TAG })
  const zc = settleFor('ZC', '2027-03', asOf)
  return {
    asOf,
    clock,
    prices: { snapshots: seeded.snapshots, stripSource: zc == null ? 'none' : zc.source.startsWith('snapshot:') ? 'snapshot' : 'stored', label: zc?.source ?? null },
    requirements: seeded.requirements,
    book: seeded.book,
    governance: seeded.governance,
    landedParams: seeded.landedParams,
    budgets: seeded.budgets,
    decisions: seeded.decisions,
    mark,
    counts: demoCounts(),
  }
}

/** Remove every DEMO row (repo deleteDemoRows): the audit rows stay and are reported as `proc_audit_log_kept`, the AI window checks stay (a spend ledger; their card link turns NULL); live rows and the stored strip are untouched. */
export function clearDemo(): Record<string, number> {
  return deleteDemoRows()
}

// CLI
const isMain = process.argv[1] != null && /seed-demo\.(ts|js)$/.test(process.argv[1])
if (isMain) {
  const refusal = seedRefusal(dbPath(), process.env.DB_PATH)
  if (refusal) {
    console.error(refusal)
    process.exit(1)
  }
  const clear = process.argv.includes('--clear')
  ;(async () => {
    if (clear) {
      const r = clearDemo()
      console.table(r)
      console.log(`Cleared the DEMO rows of ${dbPath()}; proc_audit_log rows kept: ${r.proc_audit_log_kept} (append-only)`)
      return
    }
    const r = await seedDemo()
    console.log(`Seeded ${dbPath()} as of ${r.asOf} (clock ${r.clock}); ZC strip: ${r.prices.stripSource}${r.prices.label ? ` (${r.prices.label})` : ''}`)
    console.table(r.counts)
    console.log(`approvals (ids assigned by the database; resolve by subject, not by id): ${Object.entries(r.governance.approvals).map(([label, id]) => `${label} → #${id}`).join(', ')}; steps applied ${r.governance.applied.length}, already recorded ${r.governance.skipped.length}`)
    console.log(`budgets FY${FISCAL_YEAR}: ${r.budgets.written} rows written, ${r.budgets.existing} already there${r.budgets.skipped.length ? `; skipped: ${r.budgets.skipped.map((s) => `${s.commodity} (${s.reason})`).join(' · ')}` : ''}`)
    console.log(`decisions: ${r.decisions.recorded.length} recorded, ${r.decisions.skipped.length} skipped, ${r.decisions.unresolved.length} unresolved${r.decisions.unresolved.length ? ' (no benchmark resolves yet: complete the price chain, e.g. npm run proc:data, then re-run the seed)' : ''}`)
    for (const u of r.decisions.unresolved) console.log(`  - ${u}`)
    console.log(`mark: ${r.mark}`)
  })().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
