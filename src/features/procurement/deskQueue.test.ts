import { describe, expect, it } from 'vitest'
import type { ApprovalRow, PlanExpiry } from '@shared/procurement-views'
import { deskExpiries, deskItemOf, deskItems } from './deskQueue'
import { filterApprovals } from './pages/book-helpers'

const row = (id: number, o: Partial<ApprovalRow>): ApprovalRow =>
  ({
    id,
    subjectType: 'hedge',
    subjectId: `H${id}`,
    line: 'corn',
    asset: 'corn',
    ladder: 'derivative',
    title: `item ${id}`,
    notionalPhp: 1,
    notionalUsd: null,
    volumeT: null,
    window: { from: null, to: null },
    state: 'submitted',
    requiredTier: 'treasury',
    makerPersona: 'desk',
    decidedBy: null,
    decisionNote: null,
    policyVersion: 1,
    policyBreach: false,
    evidence: {},
    createdAt: '',
    updatedAt: '',
    allowedActions: [],
    blockedReason: null,
    tag: 'live',
    ...o,
  }) as ApprovalRow

describe('deskQueue: what waits on a persona', () => {
  it('a decision open to the persona waits on it; withdraw and supersede alone never do', () => {
    expect(deskItemOf(row(1, { allowedActions: ['approve', 'reject', 'escalate'] }), 'treasury')).toMatchObject({ kind: 'decide', actions: ['approve', 'reject', 'escalate'] })
    expect(deskItemOf(row(2, { state: 'approved', allowedActions: ['execute', 'supersede'] }), 'cfo')).toMatchObject({ kind: 'execute', actions: ['execute'] })
    expect(deskItemOf(row(3, { state: 'draft', allowedActions: ['submit', 'withdraw'] }), 'desk')).toMatchObject({ kind: 'submit' })
    expect(deskItemOf(row(4, { allowedActions: ['withdraw'] }), 'desk')).toBeNull()
    expect(deskItemOf(row(5, { state: 'approved', allowedActions: ['supersede'] }), 'treasury')).toBeNull()
  })

  it('advice asked of the Head waits until it has given it', () => {
    expect(deskItemOf(row(6, { canAdvise: true, advice: [] }), 'head_procurement')).toMatchObject({ kind: 'advise' })
    const given = { id: 1, approvalId: 6, persona: 'head_procurement' as const, stance: 'support' as const, note: 'ok', createdAt: '', tag: 'live' as const }
    expect(deskItemOf(row(6, { canAdvise: true, advice: [given] }), 'head_procurement')).toBeNull()
  })

  it('lists the oldest request first, and the Approvals filter "Needs me" shows the same rows', () => {
    const rows = [row(9, { allowedActions: ['approve'] }), row(3, { allowedActions: ['approve'] }), row(5, { state: 'executed' })]
    expect(deskItems(rows, 'treasury').map((i) => i.row.id)).toEqual([3, 9])
    expect(filterApprovals(rows, 'mine', 'treasury').map((r) => r.id)).toEqual([9, 3])
    expect(filterApprovals(rows, 'mine')).toEqual([])
  })
})

describe('deskQueue: the expiry decisions', () => {
  const exp = (hedgeId: string, window: PlanExpiry['watch']['window'], who: PlanExpiry['next']['who']): PlanExpiry => ({ hedgeId, watch: { window }, next: { step: 'execute', who, label: '' } }) as unknown as PlanExpiry

  it('waits on a derivative signatory that did not approve it, inside its window, in the server order', () => {
    const list = [exp('A', 'past', ['treasury', 'cfo', 'risk_committee']), exp('B', 'watch', ['treasury', 'risk_committee']), exp('C', 'far', ['treasury'])]
    expect(deskExpiries(list, 'treasury').map((e) => e.hedgeId)).toEqual(['A', 'B'])
    expect(deskExpiries(list, 'cfo').map((e) => e.hedgeId)).toEqual(['A'])
    expect(deskExpiries(list, 'head_procurement')).toEqual([])
    expect(deskExpiries(list, 'desk')).toEqual([])
    expect(deskExpiries(undefined, 'treasury')).toEqual([])
  })
})
