// The Monthly plan tab's reading of the served HedgePlanView (options program Stage 5). PURE: rows in,
// figures and sentences out; the tab only lays them out. Decisions: (1) a row's bar is scaled to the
// month's P50 requirement and its segments are the server's layers in the ladder's order (stock,
// physical, futures, calls, collars, other), then the bought-but-unpriced tonnes, then the open rest —
// nothing is recomputed; above P50 the bar is scaled to the protected total so it never overflows;
// (2) "this month" groups the to-dos by who moves them next, in the order a decision travels (submit,
// approve, execute); (3) a cost figure is the picked structure's, in USD/t of the futures leg, next to
// the budget's futures leg — never a landed peso cost it is not.
import { PROC_COMMODITIES } from '@shared/procurement'
import { STRUCTURE_LABEL, type StructureKind, type StructureMetrics } from '@shared/procurement/hedgeStructure'
import { RECOMMENDATION_ACTION_LABEL } from '@shared/procurement/strategy'
import type { HedgePlanRow, HedgePlanToDo, HedgePlanView, PlanAction, PlanLayerKind, PlanLayers, PlanStep, RecommendationHedge } from '@shared/procurement-views'
import { PALETTE } from '../../../design/tokens'
import { fmtKt } from '../../../design/format'
import { monthLabel } from '../../../charts/procurement-util'

export type SegmentKey = Exclude<keyof PlanLayers, 'netShortT'>

/** The layers drawn, in the ladder's order, with the coverage ladder's colours (the same layer reads the same on both pages). */
export const PLAN_SEGMENTS: readonly { key: SegmentKey; label: string; color: string; hatched?: boolean }[] = [
  { key: 'inventoryT', label: 'Stock on hand', color: PALETTE.series[5] },
  { key: 'physicalT', label: 'Physical, price fixed', color: PALETTE.series[1] },
  { key: 'futuresT', label: 'Futures', color: PALETTE.series[2] },
  { key: 'callsT', label: 'Calls (delta)', color: PALETTE.series[0] },
  { key: 'collarsT', label: 'Collars (delta)', color: PALETTE.series[4] },
  { key: 'otherT', label: 'Other derivatives (delta)', color: PALETTE.faint },
  { key: 'priceOpenT', label: 'Bought, price open', color: PALETTE.series[3], hatched: true },
  { key: 'openT', label: 'Open', color: PALETTE.border },
]

export interface Segment {
  key: SegmentKey
  label: string
  color: string
  hatched: boolean
  tonnes: number
  /** Share of the bar, 0..1. */
  share: number
}

/** A row's bar: the non-zero layers over max(P50, everything drawn), in the ladder's order. PURE. */
export function planSegments(row: Pick<HedgePlanRow, 'layers' | 'requirementT'>): Segment[] {
  const l = row.layers
  const drawn = PLAN_SEGMENTS.map((s) => ({ ...s, tonnes: Math.max(0, l[s.key]) }))
  const total = Math.max(row.requirementT, drawn.reduce((s, x) => s + x.tonnes, 0))
  if (!(total > 0)) return []
  return drawn.filter((x) => x.tonnes > 0).map((x) => ({ key: x.key, label: x.label, color: x.color, hatched: x.hatched === true, tonnes: x.tonnes, share: x.tonnes / total }))
}

/** The bar's text equivalent (aria-label, title): every non-zero layer with its tonnes. PURE. */
export function segmentsText(row: Pick<HedgePlanRow, 'layers' | 'requirementT' | 'month'>): string {
  const parts = planSegments(row).map((s) => `${s.label} ${fmtKt(s.tonnes)}`)
  const short = row.layers.netShortT > 0 ? [`net short futures ${fmtKt(row.layers.netShortT)} (protects nothing)`] : []
  return `${monthLabel(row.month)}: requirement ${fmtKt(row.requirementT)}${parts.length || short.length ? ` — ${[...parts, ...short].join(', ')}` : ''}`
}

export const LAYER_KIND_LABEL: Record<PlanLayerKind, string> = { physical: 'Physical', futures: 'Futures hedge', options: 'Options' }

/** The action's short name: 'Layer in 12.0 kt · Physical', 'Layer in 12.0 kt · Zero-cost collar'. PURE. */
export function actionText(a: Pick<PlanAction, 'action' | 'tonnes' | 'layer' | 'hedge'>): string {
  const what = RECOMMENDATION_ACTION_LABEL[a.action]
  if (!(a.tonnes > 0)) return what
  const how = a.layer === 'options' && a.hedge ? STRUCTURE_LABEL[a.hedge.pick] : a.layer ? LAYER_KIND_LABEL[a.layer] : null
  return `${what} ${fmtKt(a.tonnes)}${how ? ` · ${how}` : ''}`
}

/** The picked structure's metrics in a hedge block. PURE. */
export function pickedOf(h: Pick<RecommendationHedge, 'pick' | 'candidates'>): StructureMetrics | null {
  return h.candidates.find((c) => c.kind === h.pick) ?? null
}

const STEP_ORDER: readonly PlanStep[] = ['submit', 'approve', 'execute']

export interface ToDoGroup {
  /** Who moves it next ('Desk submits', 'Treasury, CFO or Risk Committee approves …'). */
  label: string
  step: PlanStep
  items: HedgePlanToDo[]
}

/** This month's to-dos grouped by who moves them next, in the order a decision travels; each group by line and delivery month. PURE. */
export function toDoGroups(items: readonly HedgePlanToDo[]): ToDoGroup[] {
  const groups = new Map<string, ToDoGroup>()
  for (const x of items) {
    const g = groups.get(x.next.label) ?? { label: x.next.label, step: x.next.step, items: [] }
    g.items.push(x)
    groups.set(x.next.label, g)
  }
  const rank = (s: PlanStep) => {
    const i = STEP_ORDER.indexOf(s)
    return i < 0 ? STEP_ORDER.length : i
  }
  return [...groups.values()]
    .map((g) => ({ ...g, items: [...g.items].sort((a, b) => a.line.localeCompare(b.line) || a.month.localeCompare(b.month)) }))
    .sort((a, b) => rank(a.step) - rank(b.step) || a.label.localeCompare(b.label))
}

/** A to-do as one line: a card's 'Corn · Mar ’27: Layer in 12.0 kt · Physical', an open approval's 'Corn · Apr ’27: approval #1, Corn 60,000 t US …'. PURE. */
export function toDoText(x: HedgePlanToDo): string {
  const head = `${PROC_COMMODITIES[x.line].short} · ${monthLabel(x.month)}: `
  if (x.action == null) return `${head}approval #${x.approvalId}, ${x.title ?? `${fmtKt(x.tonnes)}`}`
  const how = x.layer ? ` · ${LAYER_KIND_LABEL[x.layer]}` : ''
  return `${head}${RECOMMENDATION_ACTION_LABEL[x.action]} ${fmtKt(x.tonnes)}${how}`
}

/** The tab's headline: 'This month (Nov 2026): 3 things to do'. PURE. */
export function thisMonthTitle(plan: Pick<HedgePlanView, 'month' | 'thisMonth'>): string {
  const n = plan.thisMonth.items.length
  const [y, m] = plan.month.split('-')
  const name = new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  return `This month (${name} ${y}): ${n === 0 ? 'nothing to do' : `${n} thing${n === 1 ? '' : 's'} to do`}`
}

/** Whether a structure's row is the pick. */
export const isPick = (h: Pick<RecommendationHedge, 'pick'>, k: StructureKind) => h.pick === k
