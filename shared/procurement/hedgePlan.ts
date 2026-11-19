// The Monthly plan (options program Stage 5): for every line of an asset, one row per delivery month —
// what is priced and how (stock, physical, futures, calls, collars), what is bought but still unpriced,
// what is open, the month's action from the latest strategy run, who moves it next and what it costs —
// and "this month": the actions to take now across those months. PURE: server/procurement/views.ts
// reads the stores and hands the ladder, the book and the cards in (the fixture generator builds the
// same plan from its hand-written book); nothing here reads a store or the clock.
// Decisions a reader must know:
// - The layers are the coverage ladder's own figures split by instrument, never a parallel count: the
//   physical layer is the cell's priced tonnes less stock and its derivative cover; the derivative
//   layers walk the cell's hedge ids with the ladder's share, side and delta. They sum to the cell's
//   price-protected tonnes. A net-short derivative book protects nothing (the ladder clamps it at 0):
//   its layers are then 0 and the short is said (netShortT).
// - Options count at their delta cover, as the ladder counts them; each booked option also lists its
//   notional tonnes, cap, floor and expiry (the expiry watch reads them).
// - Who acts is the transition table's, from the approval's state and ladder (persona-free): an
//   approval waits on its tier and above; a derivative executes by Treasury, the CFO or the Risk
//   Committee other than the approver; the Head of Procurement advises on a derivative.
// - Two time axes: rows are DELIVERY months; "this month" is the calendar month of the as-of — the
//   actions whose window has opened by its end, and every approval waiting on a decision or an execution.
import {
  ADVISORS,
  HEDGE_ROOT_SPECS,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  TRANSITIONS,
  bandFor,
  isFxHedge,
  lotTonnes,
  monthEnd,
  type Approval,
  type ApprovalLadder,
  type CoverageCell,
  type Hedge,
  type Persona,
  type ProcAction,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcState,
} from '../procurement.js'
import type { CfarView, HedgePlanLine, HedgePlanRow, HedgePlanToDo, HedgePlanView, PlanAction, PlanExpiry, PlanLayerKind, PlanLayers, PlanNextStep, PlanOption } from '../procurement-views.js'
import { EXPIRY_ACTION_LABEL, expiryWatch, type ExpiryLeg } from './optionLifecycle'
import { UNIVERSE } from '../universe.js'
import { MIN_STRUCTURE_LEAD } from './hedgeStructure'
import { optionExpiry } from './optionExpiry'
import type { Recommendation, StrategyInstrument } from './strategy'

/** What the plan reads of a stored recommendation (the server's StoredRecommendation is one). */
export type PlanRec = Pick<Recommendation, 'id' | 'deliveryMonth' | 'action' | 'instrument' | 'tonnes' | 'text' | 'hedge'> & { requiredTier: Persona; approvalId: number | null }

/** The months a plan shows (the strategy's twelve). */
export const PLAN_MONTHS = 12

/** The personas the transition table lets take `action` from `state` on a ladder, in its order (junior first). */
const personasFor = (state: ProcState, action: ProcAction, ladder: ApprovalLadder): Persona[] => [
  ...new Set(TRANSITIONS[state].filter((t) => t.action === action && (t.ladders == null || t.ladders.includes(ladder))).flatMap((t) => t.personas)),
]
/** Whether the table forbids the approver to take the step (the four-eyes rule on a derivative's execute). */
const notApprover = (state: ProcState, action: ProcAction, ladder: ApprovalLadder): boolean => TRANSITIONS[state].some((t) => t.action === action && (t.ladders == null || t.ladders.includes(ladder)) && t.requiresNotApprover === true)

const names = (ps: readonly Persona[]): string => {
  const l = ps.map((p) => PERSONA_LABEL[p].replace(' (buyer)', ''))
  return l.length <= 1 ? (l[0] ?? 'nobody') : `${l.slice(0, -1).join(', ')} or ${l[l.length - 1]}`
}
const fromTier = (list: readonly Persona[], tier: Persona): Persona[] => {
  const i = list.indexOf(tier)
  return i < 0 ? [...list] : list.slice(i)
}

/** Who moves an action next, from its approval (null = not submitted yet). PURE. */
export function nextStepOf(a: { state: ProcState | null; ladder: ApprovalLadder; requiredTier: Persona; decidedBy: Persona | null }, submittable: boolean): PlanNextStep {
  const advises = ADVISORS[a.ladder].length ? ` (${names(ADVISORS[a.ladder])} advises)` : ''
  switch (a.state) {
    case null:
    case 'draft':
      return submittable || a.state === 'draft' ? { step: 'submit', who: ['desk'], label: 'Desk submits' } : { step: 'none', who: [], label: 'Nothing to submit' }
    case 'submitted': {
      const who = fromTier(personasFor('submitted', 'approve', a.ladder), a.requiredTier)
      return { step: 'approve', who, label: `${names(who)} approves${advises}` }
    }
    case 'escalated': {
      const who = fromTier(personasFor('escalated', 'approve', a.ladder), a.requiredTier)
      return { step: 'approve', who, label: `${names(who)} decides (escalated)${advises}` }
    }
    case 'approved': {
      const fourEyes = notApprover('approved', 'execute', a.ladder) && a.decidedBy != null
      const who = personasFor('approved', 'execute', a.ladder).filter((p) => !fourEyes || p !== a.decidedBy)
      return { step: 'execute', who, label: `${names(who)} executes${fourEyes ? ` (not the ${PERSONA_LABEL[a.decidedBy!]}, who approved)` : ''}` }
    }
    case 'executed':
      return { step: 'done', who: [], label: 'Executed' }
    default:
      return { step: 'closed', who: [], label: `Closed (${a.state}): the next run proposes again` }
  }
}

/** The layer an action grows: a CFR basis contract is physical (bought on basis, then priced as its futures are fixed); only a futures hedge grows the futures layer. */
const LAYER_OF: Record<StrategyInstrument, PlanLayerKind | null> = {
  physical_fixed: 'physical',
  cfr_basis_fix_futures: 'physical',
  futures: 'futures',
  call: 'options',
  collar: 'options',
  none: null,
}

function linkedShare(h: Hedge, month: string): number {
  let s = 0
  for (const l of h.linkedMonths) if (l.month === month) s += Number.isFinite(l.share) ? l.share : 0
  return s
}

/** A hedge's delta cover in a month, as the ladder counts it (coverage.ts). */
const coverOf = (h: Hedge, month: string): number => (h.side === 'buy' ? 1 : -1) * h.lots * lotTonnes(h.root) * h.delta * linkedShare(h, month)

/** The month's layers from its ladder cell and the counted hedges it names (header). PURE. */
export function planLayers(cell: CoverageCell, hedgeById: ReadonlyMap<string, Hedge>): PlanLayers {
  let futuresT = 0
  let callsT = 0
  let collarsT = 0
  let otherT = 0
  for (const id of cell.hedgeIds) {
    const h = hedgeById.get(id)
    if (h == null || isFxHedge(h)) continue
    const t = coverOf(h, cell.month)
    if (h.instrument === 'futures') futuresT += t
    else if (h.structureKind === 'collar') collarsT += t
    else if (h.instrument === 'option_call' && h.side === 'buy') callsT += t
    else otherT += t
  }
  const derivative = Math.max(0, cell.derivativeT)
  const physicalT = Math.max(0, cell.priceProtectedT - cell.inventoryT - derivative)
  const short = cell.derivativeT < 0
  return {
    inventoryT: cell.inventoryT,
    physicalT,
    futuresT: short ? 0 : futuresT,
    callsT: short ? 0 : callsT,
    collarsT: short ? 0 : collarsT,
    otherT: short ? 0 : otherT,
    priceOpenT: Math.max(0, cell.volumeSecuredT - cell.inventoryT - physicalT),
    openT: Math.max(0, cell.r50 - cell.priceProtectedT),
    netShortT: short ? -cell.derivativeT : 0,
  }
}

const unitOf = (h: Hedge): string => {
  const asset = HEDGE_ROOT_SPECS[h.root]?.asset
  return asset ? UNIVERSE[asset].unitLabel : ''
}

/** The booked option positions the month counts, a collar's two legs as one entry. PURE. */
export function planOptions(cell: CoverageCell, hedgeById: ReadonlyMap<string, Hedge>): PlanOption[] {
  const legs = cell.hedgeIds.map((id) => hedgeById.get(id)).filter((h): h is Hedge => h != null && (h.instrument === 'option_call' || h.instrument === 'option_put'))
  const out: PlanOption[] = []
  const seen = new Set<string>()
  for (const h of legs) {
    if (seen.has(h.id)) continue
    const group = h.structureId ? legs.filter((x) => x.structureId === h.structureId) : [h]
    for (const g of group) seen.add(g.id)
    const bought = group.find((g) => g.side === 'buy') ?? h
    const put = group.find((g) => g.instrument === 'option_put' && g.side === 'sell') ?? null
    const share = linkedShare(bought, cell.month)
    out.push({
      hedgeId: bought.id,
      structureId: bought.structureId ?? null,
      kind: bought.structureKind === 'collar' ? 'collar' : bought.instrument === 'option_put' ? 'put' : 'call',
      root: bought.root,
      contractMonth: bought.contractMonth,
      status: bought.status,
      lots: bought.lots,
      notionalT: bought.lots * lotTonnes(bought.root) * share,
      coverT: group.reduce((s, g) => s + coverOf(g, cell.month), 0),
      capQuote: bought.instrument === 'option_call' ? bought.strike : null,
      floorQuote: put?.strike ?? (bought.instrument === 'option_put' ? bought.strike : null),
      unit: unitOf(bought),
      // A row booked before the expiry was stamped (migration 088) reads the exchange calendar, as a booking would.
      expiry: bought.optionExpiry ?? optionExpiry(bought.root, bought.contractMonth)?.lastTrade ?? null,
      watch: null,
    })
  }
  return out
}

/** Why a month with tonnes compared no structure (the reasons structure.ts structureWanted gives, the run's own last). PURE. */
export function noHedgeReason(line: ProcCommodityId, cell: Pick<CoverageCell, 'monthsAhead' | 'bucket'>, policy: ProcPolicy): string {
  if (cell.monthsAhead < MIN_STRUCTURE_LEAD) return `within ${MIN_STRUCTURE_LEAD - 1} months of delivery: bought physical at a fixed price, no option compared`
  if (PROC_COMMODITIES[line].priceBasis !== 'futures') return `${PROC_COMMODITIES[line].short} has no listed future to write an option on`
  const allowed = cell.bucket ? (bandFor(policy, line, cell.bucket)?.allowedInstruments ?? []) : []
  if (!allowed.includes('call') && !allowed.includes('collar')) return `the ${cell.bucket ?? 'month'} band allows no call or collar`
  return 'no comparison stored with this run (run before the options program, or no option could be priced): re-run the strategy'
}

export interface PlanLineInput<R extends PlanRec = PlanRec> {
  line: ProcCommodityId
  /** The ladder's cells from the as-of month on. */
  cells: readonly CoverageCell[]
  /** The line's hedges (the cells name the counted ones). */
  hedges: readonly Hedge[]
  run: { id: number; asOf: string } | null
  recs: readonly R[]
  /** Each card's window (views.ts cardWindow) and whether the seam can draft it (nothingToSubmit is null). */
  windowOf: (rec: R) => { from: string; to: string }
  submittable: (rec: R) => boolean
  approvals: ReadonlyMap<number, Pick<Approval, 'state' | 'ladder' | 'requiredTier' | 'decidedBy'>>
  ladderOf: (rec: R) => ApprovalLadder
  /** The line's open approvals (submitted, escalated, approved) with their subject's delivery months. */
  pending: readonly PlanPendingInput[]
  cfar: CfarView | null
  /** Per option leg id: its contract's settle today, its modeled value now (quote unit) and who approved it. */
  optionMarks: ReadonlyMap<string, OptionMark>
}

export interface OptionMark {
  settle: { quote: number; date: string } | null
  valueQuote: number | null
  decidedBy: Persona | null
}

/** What the expiry decisions are judged with: today, the policy's warn days, the PHP rate. */
export interface PlanClock {
  today: string
  warnDays: number
  usdPhp: number | null
}

export interface PlanPendingInput {
  approval: Pick<Approval, 'id' | 'state' | 'ladder' | 'requiredTier' | 'decidedBy'>
  title: string
  layer: PlanLayerKind
  months: readonly { month: string; tonnes: number }[]
}

function planAction<R extends PlanRec>(rec: R, cell: CoverageCell, i: PlanLineInput<R>, monthEndDay: string, policy: ProcPolicy): PlanAction {
  const a = rec.approvalId != null ? (i.approvals.get(rec.approvalId) ?? null) : null
  const ladder = a?.ladder ?? i.ladderOf(rec)
  const requiredTier = a?.requiredTier ?? rec.requiredTier
  const submittable = i.submittable(rec)
  const next = nextStepOf({ state: a?.state ?? null, ladder, requiredTier, decidedBy: a?.decidedBy ?? null }, submittable)
  const window = i.windowOf(rec)
  const hedge = rec.hedge ?? null
  return {
    recommendationId: rec.id,
    action: rec.action,
    instrument: rec.instrument,
    layer: LAYER_OF[rec.instrument],
    tonnes: rec.tonnes,
    window,
    dueNow: next.step === 'approve' || next.step === 'execute' || (next.step === 'submit' && window.from <= monthEndDay),
    text: rec.text,
    approvalId: rec.approvalId,
    state: a?.state ?? null,
    ladder,
    requiredTier,
    next,
    hedge,
    noHedgeReason: hedge == null && submittable ? noHedgeReason(i.line, cell, policy) : null,
  }
}

/** One line's plan. PURE. */
export function hedgePlanLine<R extends PlanRec>(i: PlanLineInput<R>, asOf: string, policy: ProcPolicy, clock: PlanClock | null = null): HedgePlanLine & { expiries: PlanExpiry[] } {
  const hedgeById = new Map(i.hedges.map((h) => [h.id, h]))
  const recByMonth = new Map(i.recs.map((r) => [r.deliveryMonth, r]))
  const monthEndDay = monthEnd(asOf.slice(0, 7))
  const rows: HedgePlanRow[] = i.cells.slice(0, PLAN_MONTHS).map((cell) => {
    const rec = recByMonth.get(cell.month)
    return {
      month: cell.month,
      monthsAhead: cell.monthsAhead,
      bucket: cell.bucket,
      requirementT: cell.r50,
      priceProtectedT: cell.priceProtectedT,
      pricedPct: cell.pct.priceProtected,
      band: cell.band ? { minPct: cell.band.minPct, targetPct: cell.band.targetPct, maxPct: cell.band.maxPct } : null,
      layers: planLayers(cell, hedgeById),
      options: planOptions(cell, hedgeById),
      pending: i.pending
        .filter((p) => p.approval.id !== rec?.approvalId)
        .flatMap((p) => {
          const tonnes = p.months.filter((m) => m.month === cell.month).reduce((s, m) => s + m.tonnes, 0)
          if (!p.months.some((m) => m.month === cell.month)) return []
          const a = p.approval
          return [{ approvalId: a.id, state: a.state, title: p.title, layer: p.layer, tonnes, next: nextStepOf({ state: a.state, ladder: a.ladder, requiredTier: a.requiredTier, decidedBy: a.decidedBy }, true) }]
        }),
      unwind: unwindOf(cell, hedgeById),
      action: rec ? planAction(rec, cell, i, monthEndDay, policy) : null,
    }
  })
  const expiries = clock ? lineExpiries(i, rows, hedgeById, clock) : []
  for (const r of rows) for (const o of r.options) o.watch = expiries.find((e) => e.hedgeId === o.hedgeId)?.watch ?? null
  const notes: string[] = []
  if (i.run == null) notes.push(`No strategy run yet for ${PROC_COMMODITIES[i.line].label}: the rows show the book only`)
  return {
    line: i.line,
    runId: i.run?.id ?? null,
    runAsOf: i.run?.asOf ?? null,
    rows,
    cfar: i.cfar ? { beforeCfar95Php: i.cfar.before.cfar95Php, afterCfar95Php: i.cfar.after?.cfar95Php ?? null, linear: true } : null,
    notes,
    expiries,
  }
}

/** Who decides at an option's expiry: Treasury, the CFO or the Risk Committee, never the persona that approved it. PURE. */
export function expiryStepOf(decidedBy: Persona | null): PlanNextStep {
  const exec = nextStepOf({ state: 'approved', ladder: 'derivative', requiredTier: 'treasury', decidedBy }, true)
  return { step: 'execute', who: exec.who, label: `${names(exec.who)} decides at expiry${decidedBy && exec.who.length < 3 ? ` (not the ${PERSONA_LABEL[decidedBy]}, who approved)` : ''}` }
}

/**
 * Each OPEN option of the line (a collar as one) with its expiry decision (optionLifecycle.ts): the tonnes still open in
 * the months it protects are their requirement less stock, physical and futures (options left out). An approved option
 * not yet executed is not a position, and gets none. PURE.
 */
function lineExpiries<R extends PlanRec>(i: PlanLineInput<R>, rows: readonly HedgePlanRow[], hedgeById: ReadonlyMap<string, Hedge>, clock: PlanClock): PlanExpiry[] {
  const seen = new Map<string, { o: PlanOption; months: string[] }>()
  for (const r of rows) for (const o of r.options) {
    const hit = seen.get(o.hedgeId)
    if (hit) hit.months.push(r.month)
    else seen.set(o.hedgeId, { o, months: [r.month] })
  }
  const out: PlanExpiry[] = []
  for (const { o, months } of seen.values()) {
    const bought = hedgeById.get(o.hedgeId)
    if (bought == null || bought.status !== 'open' || o.expiry == null) continue
    const group = bought.structureId ? i.hedges.filter((h) => h.structureId === bought.structureId && h.status === 'open') : [bought]
    const legs: ExpiryLeg[] = group.filter((h) => h.strike != null).map((h) => ({ id: h.id, kind: h.instrument === 'option_put' ? 'put' : 'call', side: h.side, strike: h.strike!, premium: h.premium, lots: h.lots }))
    const mark = i.optionMarks.get(bought.id)
    const openT = rows.filter((r) => months.includes(r.month)).reduce((s, r) => s + Math.max(0, r.requirementT - r.layers.inventoryT - r.layers.physicalT - Math.max(0, r.layers.futuresT)), 0)
    const watch = expiryWatch({
      legs,
      expiry: o.expiry,
      today: clock.today,
      warnDays: clock.warnDays,
      settle: mark?.settle ?? null,
      valueQuote: Object.fromEntries(legs.map((l) => [l.id, i.optionMarks.get(l.id)?.valueQuote ?? null])),
      pointValue: HEDGE_ROOT_SPECS[bought.root].pointValue,
      usdPhp: clock.usdPhp,
      openT,
      unit: o.unit,
    })
    out.push({ line: i.line, hedgeId: o.hedgeId, structureId: o.structureId, kind: o.kind, root: o.root, contractMonth: o.contractMonth, lots: o.lots, capQuote: o.capQuote, floorQuote: o.floorQuote, unit: o.unit, months, watch, next: expiryStepOf(mark?.decidedBy ?? null) })
  }
  return out
}

/** The month's unwind prompt: stock and physical already price it to the band target while derivatives still sit on it. PURE. */
function unwindOf(cell: CoverageCell, hedgeById: ReadonlyMap<string, Hedge>): HedgePlanRow['unwind'] {
  if (cell.band == null || !(cell.r50 > 0)) return null
  const physical = cell.priceProtectedT - Math.max(0, cell.derivativeT)
  const ids = cell.hedgeIds.filter((id) => {
    const h = hedgeById.get(id)
    return h != null && !isFxHedge(h) && h.side === 'buy'
  })
  if (ids.length === 0 || physical < (cell.band.targetPct / 100) * cell.r50) return null
  const pctNow = Math.round((100 * physical) / cell.r50)
  return { hedgeIds: ids, why: `stock and physical price ${pctNow}% of ${cell.month} (target ${cell.band.targetPct}%): ${ids.join(', ')} protect${ids.length === 1 ? 's' : ''} tonnes already priced — unwind (sell) ${ids.length === 1 ? 'it' : 'them'}` }
}

/**
 * The committee report's plan (options program Stage 5): the same to-dos, and per line only the months that carry an
 * action with tonnes, an open approval or a booked option, each comparison trimmed to the structure picked — a paper
 * page, not the Strategy tab. PURE.
 */
export function reportPlan(plan: HedgePlanView): HedgePlanView {
  return {
    ...plan,
    lines: plan.lines.map((l) => ({
      ...l,
      rows: l.rows
        .filter((r) => (r.action != null && r.action.tonnes > 0) || r.pending.length > 0 || r.options.length > 0)
        .map((r) => (r.action?.hedge ? { ...r, action: { ...r.action, hedge: { ...r.action.hedge, candidates: r.action.hedge.candidates.filter((c) => c.kind === r.action!.hedge!.pick) } } } : r)),
    })),
  }
}

/** The steps that are a to-do this month (header). */
const TODO_STEPS = new Set<PlanNextStep['step']>(['submit', 'approve', 'execute'])

/** The asset's plan: its lines and this month's to-dos across them. PURE. */
export function hedgePlan<R extends PlanRec>(inputs: readonly PlanLineInput<R>[], asOf: string, policy: ProcPolicy, clock: PlanClock | null = null): HedgePlanView {
  const built = inputs.map((i) => hedgePlanLine(i, asOf, policy, clock))
  const expiries = built.flatMap((l) => l.expiries).sort((a, b) => a.watch.expiry.localeCompare(b.watch.expiry) || a.hedgeId.localeCompare(b.hedgeId))
  const lines: HedgePlanLine[] = built.map((l) => ({ line: l.line, runId: l.runId, runAsOf: l.runAsOf, rows: l.rows, cfar: l.cfar, notes: l.notes }))
  const items: HedgePlanToDo[] = []
  for (const l of lines) {
    const listed = new Set<number>()
    for (const r of l.rows) {
      const a = r.action
      if (a == null || !a.dueNow || !TODO_STEPS.has(a.next.step)) continue
      if (a.approvalId != null) listed.add(a.approvalId)
      items.push({ line: l.line, month: r.month, recommendationId: a.recommendationId, approvalId: a.approvalId, title: null, layer: a.layer, action: a.action, tonnes: a.tonnes, next: a.next, premiumPhp: a.layer === 'options' ? (a.hedge?.premiumPhpTotal ?? null) : null })
    }
    // An open approval no card links waits on someone too: once, at its first delivery month.
    for (const r of l.rows) {
      for (const p of r.pending) {
        if (listed.has(p.approvalId) || !TODO_STEPS.has(p.next.step)) continue
        listed.add(p.approvalId)
        items.push({ line: l.line, month: r.month, recommendationId: null, approvalId: p.approvalId, title: p.title, layer: p.layer, action: null, tonnes: p.tonnes, next: p.next, premiumPhp: null })
      }
    }
  }
  // An option whose decision window is open waits on the derivative signatories (Stage 6).
  for (const e of expiries) {
    if (e.watch.window === 'far' || e.watch.action === 'hold') continue
    items.push({ line: e.line, month: e.months[0], recommendationId: null, approvalId: null, title: `${e.kind} ${e.hedgeId} ${e.contractMonth}, expires ${e.watch.expiry}: ${EXPIRY_ACTION_LABEL[e.watch.action].toLowerCase()}`, layer: 'options', action: null, tonnes: e.lots * lotTonnes(e.root), next: e.next, premiumPhp: null })
  }
  const premiums = items.map((x) => x.premiumPhp).filter((x): x is number => x != null)
  return { asOf, today: clock?.today ?? asOf, expiries, month: asOf.slice(0, 7), lines, thisMonth: { items, premiumPhp: premiums.length ? premiums.reduce((s, x) => s + x, 0) : null } }
}
