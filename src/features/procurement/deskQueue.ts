// What waits on a persona (options program Stage 3): the approvals it can move and the derivative
// proposals it is asked to advise on. One rule for the Approvals tab's "Needs me" filter, the
// Overview's "Waiting on you" panel and the assistant's reading of either. PURE: rows in, items out;
// the actions are the server's (allowedActions is computed for the X-Persona header), never re-derived.
import type { ProcAction } from '@shared/procurement'
import type { ApprovalRow, PlanExpiry } from '@shared/procurement-views'

/** Actions that are a decision someone is waiting for; withdraw and supersede are housekeeping, never a to-do. */
const DECISIONS: readonly ProcAction[] = ['submit', 'approve', 'reject', 'escalate', 'execute']

export type DeskItemKind = 'decide' | 'execute' | 'advise' | 'submit'

export interface DeskItem {
  row: ApprovalRow
  kind: DeskItemKind
  /** The decision actions open to the persona, in the server's order. */
  actions: ProcAction[]
}

/** The row waits on the persona: it may decide on it now, or it is asked to advise and has not yet. */
export function deskItemOf(row: ApprovalRow, persona: ApprovalRow['makerPersona']): DeskItem | null {
  const actions = row.allowedActions.filter((a) => DECISIONS.includes(a))
  if (actions.length) {
    const kind: DeskItemKind = actions.includes('execute') ? 'execute' : actions.includes('submit') ? 'submit' : 'decide'
    return { row, kind, actions }
  }
  if (row.canAdvise && !(row.advice ?? []).some((a) => a.persona === persona)) return { row, kind: 'advise', actions: [] }
  return null
}

/** Every row that waits on the persona, the oldest request first (the queue's fairness order). */
export function deskItems(rows: readonly ApprovalRow[], persona: ApprovalRow['makerPersona']): DeskItem[] {
  return rows
    .map((r) => deskItemOf(r, persona))
    .filter((x): x is DeskItem => x != null)
    .sort((a, b) => a.row.id - b.row.id)
}

/**
 * The expiry decisions that wait on the persona: an option in its window (or past expiry and still open) whose decision
 * the persona may take — Treasury, the CFO or the Risk Committee, never the one who approved it. The server's order
 * (nearest expiry first) is kept.
 */
export function deskExpiries(expiries: readonly PlanExpiry[] | undefined, persona: ApprovalRow['makerPersona']): PlanExpiry[] {
  return (expiries ?? []).filter((e) => e.watch.window !== 'far' && e.next.who.includes(persona))
}

export const DESK_KIND_LABEL: Record<DeskItemKind, string> = {
  decide: 'Decide',
  execute: 'Execute',
  advise: 'Advise',
  submit: 'Submit',
}
