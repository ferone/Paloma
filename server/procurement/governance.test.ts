// Governance scenarios through the functions (HTTP-free): persona header, the physical and
// derivative DOA ladders, escalation, maker-checker, policy-breach routing, side-effects on the
// book, notional sourcing and the hash chain. Every scenario starts from a fresh in-memory DB.
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { DEFAULT_POLICY, PERSONAS, lotTonnes, type Contract, type Hedge, type RequirementLine } from '../../shared/procurement.js'
import { useTestDb } from '../db/client.js'
import { upsertContractBars } from '../db/shared-repo.js'
import { GovernanceError, actionsFor, allowedActionsFor, blockedReasonFor, contextFor, escalatedTier, notionalFor, personaOf, personaResponse, policyBreach, submit, transition, type GovernanceFx } from './governance.js'
import { appendPolicy, createApproval, currentPolicy, demoCounts, ensureProcurement, getApproval, getContract, getHedge, listApprovals, listAudit, upsertContract, upsertHedge, upsertPriceSnapshots, upsertRequirements, verifyChain } from './repo.js'

const AS_OF = '2026-11-10'
const FX: GovernanceFx = { usdPhp: 63.65, audPhp: 41.5, source: 'test strip', asOf: '2026-11-06' }
const NO_REASON = { reason: null }
/** 60 kt at this fixed price is exactly the room's US$14.2 M figure (the demo's own anchor is a basis contract: see the DEMO-APR-0001 test). */
const PRICE_142M = 14_200_000 / 60_000

const requirement = (month: string, p50: number, o: Partial<RequirementLine> = {}): RequirementLine => ({
  id: `R-${month}-${o.entityId ?? 'bmeg'}`,
  entityId: 'bmeg',
  commodity: 'corn',
  month,
  scenario: 'base',
  source: 'modeled',
  p10: p50 * 0.7,
  p50,
  p90: p50 * 1.2,
  derivation: null,
  modelId: null,
  asOf: '2026-11-06',
  tag: 'live',
  ...o,
})

const contract = (id: string, o: Partial<Contract> = {}): Contract => ({
  id,
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: 'New Orleans',
  dischargePort: 'Mariveles',
  incoterm: 'CFR',
  quantityT: 60_000,
  tolerancePct: 0.05,
  shipmentStart: '2027-02-10',
  shipmentEnd: '2027-02-28',
  deliveryMonth: '2027-03',
  priceType: 'fixed',
  currency: 'USD',
  fixedPrice: PRICE_142M,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'in',
  status: 'draft',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'live',
  createdAt: '2026-11-09T02:00:00Z',
  updatedAt: '2026-11-09T02:00:00Z',
  ...o,
})

const hedge = (id: string, o: Partial<Hedge> = {}): Hedge => ({
  id,
  entityId: 'bmeg',
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 150,
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: '2026-11-09',
  counterparty: 'SMC Treasury',
  linkedMonths: [
    { month: '2027-02', share: 0.5 },
    { month: '2027-03', share: 0.5 },
  ],
  status: 'draft',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: true,
  ndfNoPreterminate: true,
  notes: null,
  tag: 'live',
  ...o,
})

/** Fresh DB with corn requirements of 90 kt / month (P10 63 kt) for 2027-01..06 — a 60 kt purchase fits, a 70 kt one breaches. */
function useScenario(p50 = 90_000) {
  const db = useTestDb()
  ensureProcurement()
  upsertRequirements(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'].map((m) => requirement(m, p50)))
  return db
}

const failure = (fn: () => unknown): GovernanceError => {
  try {
    fn()
  } catch (err) {
    if (err instanceof GovernanceError) return err
    throw err
  }
  throw new Error('expected a GovernanceError')
}

describe('personaOf', () => {
  const req = (value?: string) => ({ get: (name: string) => (name.toLowerCase() === 'x-persona' ? value : undefined) })

  it('defaults to the desk, accepts every persona and refuses anything else with the allowed list', () => {
    expect(personaOf(req())).toBe('desk')
    expect(personaOf(req(''))).toBe('desk')
    expect(personaOf(req(' treasury '))).toBe('treasury')
    for (const p of PERSONAS) expect(personaOf(req(p))).toBe(p)
    const err = failure(() => personaOf(req('ceo')))
    expect(err).toMatchObject({ status: 400, code: 'invalid_persona', extra: { allowed: PERSONAS } })
    expect(err.body()).toMatchObject({ error: 'invalid_persona', allowed: [...PERSONAS] })
    expect(err.message).toMatch(/desk, head_procurement, treasury, cfo, risk_committee/)
  })
})

describe('physical ladder: desk → head doa_exceeded → escalate → cfo approve → desk execute', () => {
  it('sizes a 60 kt corn contract at US$14.2 M, routes it to the CFO and links the contract', () => {
    useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: { forecastRunId: 7 }, note: 'ratable tranche' }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ state: 'submitted', ladder: 'physical', commodity: 'corn', requiredTier: 'cfo', makerPersona: 'desk', policyVersion: 1, policyBreach: false, volumeT: 60_000, windowStart: '2027-02-10', windowEnd: '2027-02-28', tag: 'live' })
    expect(a.notionalUsd).toBeCloseTo(14_200_000, 2)
    expect(a.notionalPhp).toBeCloseTo(903_830_000, 0)
    expect(a.evidence).toMatchObject({ forecastRunId: 7, requestedBy: 'desk', note: 'ratable tranche', policyBreachReasons: [], policyUnjudged: [] })
    expect(a.evidence.notional).toMatchObject({ priceSource: 'fixed price 236.67 USD/t CFR', fxSource: 'USD/PHP 63.65 (test strip 2026-11-06)', asOf: AS_OF })
    expect(getContract('C1')).toMatchObject({ status: 'submitted', approvalId: a.id })
    const audit = listAudit({ entity: 'approval', entityId: String(a.id) }).map((r) => r.action)
    expect(audit).toEqual(['submit', 'create'])
    expect(listAudit({ entity: 'contract', entityId: 'C1' })[0]).toMatchObject({ action: 'submit', before: { status: 'draft', approvalId: null }, after: { status: 'submitted', approvalId: a.id } })
  })

  it('refuses the Head of Procurement above the ₱320 M limit, lets them escalate (tier stays CFO) and the CFO approve', () => {
    useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })

    const err = failure(() => transition(a.id, 'approve', 'head_procurement', NO_REASON, FX))
    expect(err).toMatchObject({ status: 403, code: 'doa_exceeded', extra: { requiredTier: 'cfo', limitPhp: 320_000_000, ladder: 'physical' } })
    expect(err.extra.limitUsd).toBeCloseTo(320_000_000 / 63.65, 6)
    expect(err.message).toBe('Exceeds the Head of Procurement physical limit of ₱320 M (≈ US$5.0 M) — requires CFO')
    expect(blockedReasonFor(a, 'head_procurement', 'approve', FX)).toBe(err.message)
    expect(allowedActionsFor(a, 'head_procurement')).toEqual(['reject', 'escalate'])
    expect(allowedActionsFor(a, 'head_procurement', FX)).toEqual(['reject', 'escalate']) // the brief's three-argument call
    expect(allowedActionsFor(a, 'cfo')).toEqual(['approve', 'reject', 'escalate'])
    expect(allowedActionsFor(a, 'desk')).toEqual(['withdraw'])
    expect(actionsFor(a, 'head_procurement', FX)).toEqual({
      allowed: ['reject', 'escalate'],
      blocked: { submit: 'Submit is not available from submitted', approve: err.message, withdraw: 'Only the desk can withdraw', execute: 'Execute is not available from submitted', supersede: 'Supersede is not available from submitted' },
    })
    expect(blockedReasonFor(a, 'treasury', 'approve', FX)).toBe('Treasury cannot approve a physical purchase')
    expect(getContract('C1')?.status).toBe('submitted')

    const escalated = transition(a.id, 'escalate', 'head_procurement', { reason: 'above my authority', actorNote: 'demo persona' }, FX)
    expect(escalated).toMatchObject({ state: 'escalated', requiredTier: 'cfo', decidedBy: null })
    expect(failure(() => transition(a.id, 'approve', 'head_procurement', NO_REASON, FX))).toMatchObject({ code: 'persona_not_allowed', status: 403, message: 'Escalated — requires CFO' })
    expect(blockedReasonFor(escalated, 'head_procurement', 'approve', FX)).toBe('Escalated — requires CFO') // the escalation blocks, not the ladder: the head holds physical authority
    expect(blockedReasonFor(escalated, 'head_procurement', 'escalate', FX)).toBe('Escalated — requires CFO')
    expect(blockedReasonFor(escalated, 'treasury', 'approve', FX)).toBe('Treasury cannot approve a physical purchase')
    expect(blockedReasonFor(escalated, 'desk', 'approve', FX)).toBe('Desk (buyer) cannot approve a physical purchase')

    const approved = transition(a.id, 'approve', 'cfo', { reason: 'within limit' }, FX)
    expect(approved).toMatchObject({ state: 'approved', decidedBy: 'cfo', decisionNote: 'within limit', requiredTier: 'cfo' })
    expect(getContract('C1')).toMatchObject({ status: 'approved', approvalId: a.id })

    expect(failure(() => transition(a.id, 'execute', 'treasury', NO_REASON, FX))).toMatchObject({ code: 'persona_not_allowed' })
    const executed = transition(a.id, 'execute', 'desk', NO_REASON, FX)
    expect(executed.state).toBe('executed')
    expect(getContract('C1')).toMatchObject({ status: 'open', approvalId: a.id })

    const terminal = failure(() => transition(a.id, 'approve', 'cfo', NO_REASON, FX))
    expect(terminal).toMatchObject({ status: 409, code: 'invalid_transition', extra: { from: 'executed', action: 'approve' } })
    expect(blockedReasonFor(executed, 'cfo', 'approve', FX)).toBe('Approve is not available from executed')
    expect(allowedActionsFor(executed, 'cfo')).toEqual([])

    const trail = listAudit({ entity: 'approval', entityId: String(a.id) }).reverse()
    expect(trail.map((r) => r.action)).toEqual(['create', 'submit', 'escalate', 'approve', 'execute'])
    expect(trail[2]).toMatchObject({ actorPersona: 'head_procurement', actorNote: 'demo persona', reason: 'above my authority', before: { state: 'submitted' }, after: { state: 'escalated' }, context: { sideEffect: null } })
    expect(trail[3]).toMatchObject({ actorPersona: 'cfo', reason: 'within limit', before: { state: 'escalated' }, after: { state: 'approved', decidedBy: 'cfo' }, context: { sideEffect: { subjectType: 'contract', subjectId: 'C1', from: 'submitted', to: 'approved' } } })
    expect(verifyChain()).toMatchObject({ ok: true, rows: 8 })
  })

  it('escalation never lowers the required tier, stops at the last persona and keeps a breach with the committee', () => {
    const doa = DEFAULT_POLICY.doa
    expect(escalatedTier({ ladder: 'physical', requiredTier: 'head_procurement', policyBreach: false }, 'head_procurement', doa)).toBe('cfo')
    expect(escalatedTier({ ladder: 'physical', requiredTier: 'cfo', policyBreach: false }, 'head_procurement', doa)).toBe('cfo')
    expect(escalatedTier({ ladder: 'physical', requiredTier: 'cfo', policyBreach: false }, 'cfo', doa)).toBe('risk_committee')
    expect(escalatedTier({ ladder: 'derivative', requiredTier: 'treasury', policyBreach: false }, 'treasury', doa)).toBe('cfo')
    expect(escalatedTier({ ladder: 'derivative', requiredTier: 'risk_committee', policyBreach: false }, 'cfo', doa)).toBe('risk_committee')
    expect(escalatedTier({ ladder: 'physical', requiredTier: 'risk_committee', policyBreach: true }, 'head_procurement', doa)).toBe('risk_committee')
  })
})

describe('derivative ladder', () => {
  it('a hedge is sized in USD/t, refused to the Head, approved by Treasury within ₱320 M and executed by another signatory (four-eyes)', () => {
    useScenario()
    upsertHedge(hedge('H1'))
    const a = submit({ subjectType: 'hedge', subjectId: 'H1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    const tonnes = 150 * lotTonnes('ZC')
    expect(a).toMatchObject({ ladder: 'derivative', requiredTier: 'treasury', state: 'submitted', policyBreach: false, windowStart: '2027-02-01', windowEnd: '2027-03-31' })
    expect(a.volumeT).toBeCloseTo(tonnes, 6)
    expect(a.notionalUsd).toBeCloseTo(150 * 5000 * 4.5525, 2)
    expect(a.notionalPhp).toBeCloseTo(150 * 5000 * 4.5525 * 63.65, 0)
    expect(getHedge('H1')).toMatchObject({ status: 'submitted', approvalId: a.id })

    const head = failure(() => transition(a.id, 'approve', 'head_procurement', NO_REASON, FX))
    expect(head).toMatchObject({ status: 403, code: 'persona_not_allowed', extra: { persona: 'head_procurement', ladder: 'derivative' } })
    expect(head.message).toBe('Head of Procurement cannot approve a derivative or FX hedge')
    expect(allowedActionsFor(a, 'head_procurement')).toEqual([])
    expect(allowedActionsFor(a, 'treasury')).toEqual(['approve', 'reject', 'escalate'])

    expect(transition(a.id, 'approve', 'treasury', { reason: 'ok' }, FX)).toMatchObject({ state: 'approved', decidedBy: 'treasury' })
    expect(getHedge('H1')?.status).toBe('approved')
    expect(failure(() => transition(a.id, 'execute', 'desk', NO_REASON, FX))).toMatchObject({ code: 'persona_not_allowed' })
    // The approver never executes its own approval: Treasury approved, so the CFO or the Risk Committee executes.
    const own = failure(() => transition(a.id, 'execute', 'treasury', NO_REASON, FX))
    expect(own).toMatchObject({ status: 403, code: 'approver_cannot_execute' })
    expect(own.message).toBe('Approved by Treasury: another derivative signatory (Treasury, CFO or Risk Committee) executes')
    const approved = getApproval(a.id)!
    expect(allowedActionsFor(approved, 'treasury')).toEqual(['supersede'])
    expect(allowedActionsFor(approved, 'cfo')).toEqual(['execute', 'supersede'])
    expect(allowedActionsFor(approved, 'risk_committee')).toEqual(['execute'])
    expect(allowedActionsFor(approved, 'head_procurement')).toEqual([])
    expect(transition(a.id, 'execute', 'cfo', NO_REASON, FX).state).toBe('executed')
    expect(getHedge('H1')).toMatchObject({ status: 'open', executedVia: 'SMC', approvalId: a.id })
  })

  it('execute keeps the fill channel the desk recorded: a bank or broker fill is never overwritten with SMC', () => {
    useScenario()
    upsertHedge(hedge('H2', { executedVia: 'bank' }))
    const a = submit({ subjectType: 'hedge', subjectId: 'H2', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    transition(a.id, 'approve', 'cfo', NO_REASON, FX)
    transition(a.id, 'execute', 'treasury', NO_REASON, FX)
    expect(getHedge('H2')).toMatchObject({ status: 'open', executedVia: 'bank', approvalId: a.id })
    expect(listAudit({ entity: 'hedge', entityId: 'H2' })[0]).toMatchObject({ action: 'execute', before: { status: 'approved', approvalId: a.id }, after: { status: 'open', approvalId: a.id }, context: { approvalId: a.id, executedVia: 'bank' } })
  })

  it('a linked month with share 0 is neither in the window nor judged', () => {
    useScenario()
    upsertHedge(
      hedge('H3', {
        linkedMonths: [
          { month: '2027-02', share: 1 },
          { month: '2027-09', share: 0 },
        ],
      }),
    )
    expect(notionalFor('hedge', 'H3', FX, {}, AS_OF)).toMatchObject({ windowStart: '2027-02-01', windowEnd: '2027-02-28' })
    // 2027-09 has no requirement: it would surface as an unjudged month if the breach check still looked at it
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'H3' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: [] })
  })

  it('Treasury has no physical authority and the Head no derivative authority (limit 0 reads as none)', () => {
    useScenario()
    const physical = createApproval({ subjectType: 'budget', subjectId: 'B1', commodity: 'corn', ladder: 'physical', notionalPhp: 1, notionalUsd: null, volumeT: null, windowStart: null, windowEnd: null, state: 'submitted', requiredTier: 'head_procurement', makerPersona: 'desk', decidedBy: null, decisionNote: null, policyVersion: 1, policyBreach: false, evidence: {}, tag: 'live' })
    expect(contextFor(physical, 'treasury', DEFAULT_POLICY.doa)).toEqual({ ladder: 'physical', isMaker: false, isApprover: false, withinLimit: false })
    expect(contextFor(physical, 'head_procurement', DEFAULT_POLICY.doa)).toEqual({ ladder: 'physical', isMaker: false, isApprover: false, withinLimit: true })
    expect(contextFor({ ...physical, ladder: 'derivative' }, 'head_procurement', DEFAULT_POLICY.doa).withinLimit).toBe(false)
    expect(contextFor({ ...physical, requiredTier: 'cfo' }, 'head_procurement', DEFAULT_POLICY.doa).withinLimit).toBe(false)
    expect(contextFor({ ...physical, requiredTier: 'cfo', notionalPhp: 5e9 }, 'risk_committee', DEFAULT_POLICY.doa).withinLimit).toBe(true)
    expect(blockedReasonFor({ ...physical, ladder: 'derivative', requiredTier: 'treasury' }, 'head_procurement', 'approve', FX)).toBe('Head of Procurement cannot approve a derivative or FX hedge')
  })
})

describe('maker-checker', () => {
  it('the maker cannot approve their own item, and only the desk may submit', () => {
    useScenario()
    const seeded = createApproval({ subjectType: 'contract', subjectId: 'C9', commodity: 'corn', ladder: 'physical', notionalPhp: 100_000_000, notionalUsd: null, volumeT: null, windowStart: null, windowEnd: null, state: 'submitted', requiredTier: 'head_procurement', makerPersona: 'cfo', decidedBy: null, decisionNote: null, policyVersion: 1, policyBreach: false, evidence: {}, tag: 'live' })
    const err = failure(() => transition(seeded.id, 'approve', 'cfo', NO_REASON, FX))
    expect(err).toMatchObject({ status: 403, code: 'maker_checker' })
    expect(err.message).toBe('Approver must differ from the maker')
    expect(blockedReasonFor(seeded, 'cfo', 'reject', FX)).toBe('Approver must differ from the maker')
    expect(allowedActionsFor(seeded, 'cfo')).toEqual(['escalate'])
    expect(allowedActionsFor(seeded, 'head_procurement')).toEqual(['approve', 'reject', 'escalate'])

    upsertContract(contract('C2'))
    const cfo = failure(() => submit({ subjectType: 'contract', subjectId: 'C2', evidence: {} }, 'cfo', FX, { asOf: AS_OF }))
    expect(cfo).toMatchObject({ status: 403, code: 'persona_not_allowed' })
    expect(getContract('C2')).toMatchObject({ status: 'draft', approvalId: null })
    expect(listApprovals()).toHaveLength(1)
    expect(listAudit({ entity: 'approval', entityId: '2' })).toEqual([])
  })
})

describe('policy breach', () => {
  it('a purchase that pushes a month above its effective maximum routes to the Risk Committee regardless of size', () => {
    useScenario(30_000)
    upsertContract(contract('C1', { quantityT: 25_000, fixedPrice: 200 })) // US$5.0 M = ₱318 M: within the Head's limit
    const { breach, reasons } = policyBreach({ subjectType: 'contract', subjectId: 'C1' }, currentPolicy(), AS_OF)
    expect(breach).toBe(true)
    expect(reasons).toEqual([expect.stringMatching(/^p10_cap in 2027-03: price-protected 83\.3 % of P50 vs P10 cap 70 %$/), expect.stringMatching(/^above_max in 2027-03: price-protected 83\.3 % of P50 vs effective max 70 %$/)])

    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ requiredTier: 'risk_committee', policyBreach: true })
    expect(a.notionalPhp).toBeLessThan(320_000_000)
    expect(a.evidence.policyBreachReasons).toEqual(reasons)

    const head = failure(() => transition(a.id, 'approve', 'head_procurement', NO_REASON, FX))
    expect(head).toMatchObject({ status: 403, code: 'doa_exceeded', extra: { requiredTier: 'risk_committee', limitPhp: 320_000_000 } })
    expect(head.message).toBe('Policy breach — requires Risk Committee')
    expect(failure(() => transition(a.id, 'approve', 'cfo', NO_REASON, FX))).toMatchObject({ code: 'doa_exceeded' })
    expect(transition(a.id, 'escalate', 'cfo', NO_REASON, FX).requiredTier).toBe('risk_committee')
    expect(transition(a.id, 'approve', 'risk_committee', { reason: 'exception granted' }, FX)).toMatchObject({ state: 'approved', decidedBy: 'risk_committee' })
    expect(getContract('C1')?.status).toBe('approved')
  })

  it('a purchase into a month already over its maximum is still a breach; one that fits is not', () => {
    useScenario(30_000)
    upsertContract(contract('C0', { quantityT: 25_000, fixedPrice: 200, status: 'open' }))
    upsertContract(contract('C1', { quantityT: 1_000, fixedPrice: 200 }))
    expect(policyBreach({ subjectType: 'contract', subjectId: 'C1' }, currentPolicy(), AS_OF).reasons).toEqual([expect.stringMatching(/^p10_cap in 2027-03/), expect.stringMatching(/^above_max in 2027-03/)])
    upsertContract(contract('C2', { quantityT: 1_000, fixedPrice: 200, deliveryMonth: '2027-05' }))
    expect(policyBreach({ subjectType: 'contract', subjectId: 'C2' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: [] })
    upsertContract(contract('C3', { quantityT: 1_000, fixedPrice: 200, deliveryMonth: '2026-10' })) // before the as-of month: no cell to judge
    expect(policyBreach({ subjectType: 'contract', subjectId: 'C3' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: ['coverage not judged in 2026-10: the month is before the as-of month 2026-11'] })
  })

  it('a month the ladder cannot judge is reported as unjudged, never as a clean pass, and the approval then routes on size alone', () => {
    useTestDb()
    ensureProcurement()
    upsertHedge(hedge('BIG', { lots: 5_000, linkedMonths: [{ month: '2027-03', share: 1 }] })) // ≈ 635 kt, far over any ceiling — but no requirement to measure it against
    const big = policyBreach({ subjectType: 'hedge', subjectId: 'BIG' }, currentPolicy(), AS_OF)
    expect(big).toEqual({ breach: false, reasons: [], unjudged: ["coverage not judged in 2027-03: no base requirement for corn (seed or plan the month's requirement)"] })
    const a = submit({ subjectType: 'hedge', subjectId: 'BIG', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ policyBreach: false, requiredTier: 'risk_committee' }) // ₱7.2 B: above every limit, the last tier of the chain — size, not a breach
    expect(a.evidence).toMatchObject({ policyBreachReasons: [], policyUnjudged: big.unjudged })

    upsertRequirements([requirement('2029-01', 90_000)])
    upsertContract(contract('FAR', { quantityT: 70_000, deliveryMonth: '2029-01' })) // 26 months ahead: no policy band, but the P10 cap still judges
    const far = policyBreach({ subjectType: 'contract', subjectId: 'FAR' }, currentPolicy(), AS_OF)
    expect(far.breach).toBe(true)
    expect(far.reasons).toEqual([expect.stringMatching(/^p10_cap in 2029-01: price-protected 77\.8 % of P50 vs P10 cap 70 %$/)])
    expect(far.unjudged).toEqual(['above_max not judged in 2029-01: no policy band 26 months ahead'])
  })

  it('a malformed business as-of is a ZodError (400), never a plain error, and writes nothing', () => {
    useScenario()
    upsertContract(contract('C1'))
    expect(() => submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: '2026-13-01' })).toThrow(ZodError)
    expect(() => policyBreach({ subjectType: 'contract', subjectId: 'C1' }, currentPolicy(), '2026-13-01')).toThrow(ZodError)
    expect(() => notionalFor('contract', 'C1', FX, {}, '2026-1-10')).toThrow(ZodError)
    expect(listApprovals()).toEqual([])
    expect(listAudit()).toEqual([])
    expect(getContract('C1')).toMatchObject({ status: 'draft', approvalId: null })
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: '2026-11-10T08:00:00Z' }) // a datetime is read as its date
    expect(a.evidence.notional).toMatchObject({ asOf: AS_OF })
  })

  it('an FX hedge at or above the BSP documentation threshold without documents is a breach; a sell hedge never trips the ceiling', () => {
    useScenario()
    upsertHedge(hedge('FX1', { instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 2_000_000, price: 63.4, docThresholdMet: null, linkedMonths: [{ month: '2027-03', share: 1 }] }))
    const undocumented = policyBreach({ subjectType: 'hedge', subjectId: 'FX1' }, currentPolicy(), AS_OF)
    expect(undocumented.breach).toBe(true)
    expect(undocumented.reasons).toEqual([expect.stringMatching(/^fx_doc_threshold: US\$2\.0 M at or above the US\$1\.0 M BSP documentation threshold/)])
    expect(undocumented.unjudged).toEqual([])
    const a = submit({ subjectType: 'hedge', subjectId: 'FX1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ ladder: 'derivative', requiredTier: 'risk_committee', policyBreach: true, notionalUsd: 2_000_000, notionalPhp: 2_000_000 * 63.65, volumeT: null })

    upsertHedge(hedge('FX2', { instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 2_000_000, price: 63.4, docThresholdMet: true, linkedMonths: [{ month: '2027-03', share: 1 }] }))
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'FX2' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: [] })
    upsertHedge(hedge('FX3', { instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 500_000, price: 63.4, linkedMonths: [{ month: '2027-09', share: 1 }] })) // no requirement in Sep: an FX leg has no coverage to judge, so nothing is unjudged
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'FX3' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: [] })
    expect(notionalFor('hedge', 'FX3', FX, {}, AS_OF)).toMatchObject({ notionalUsd: 500_000, priceSource: 'FX leg notional US$500,000' })

    upsertHedge(hedge('H9', { lots: 400, status: 'open' })) // 400 × 127 t × 0.5 = 25.4 kt per month: 28 % > the 25 % corn ceiling
    upsertHedge(hedge('H10', { lots: 10, side: 'sell' }))
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'H10' }, currentPolicy(), AS_OF)).toEqual({ breach: false, reasons: [], unjudged: [] })
    upsertHedge(hedge('H11', { lots: 10 }))
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'H11' }, currentPolicy(), AS_OF).reasons).toEqual([expect.stringMatching(/^hedge_ceiling in 2027-02: derivatives .* vs the 25 % ceiling \(proposal\)$/), expect.stringMatching(/^hedge_ceiling in 2027-03/)])
  })
})

describe('notionalFor', () => {
  it('a basis contract is priced off the stored settle, then the snapshot, else 422 no_reference_price naming the fix', () => {
    useScenario()
    upsertContract(contract('B1', { priceType: 'basis', fixedPrice: null, basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03', quantityT: 35_000 }))
    const missing = failure(() => notionalFor('contract', 'B1', FX, {}, AS_OF))
    expect(missing).toMatchObject({ status: 422, code: 'no_reference_price' })
    expect(missing.message).toMatch(/no settle for ZC 2027-03 on or before 2026-11-10: run npm run data:yahoo/)
    expect(failure(() => submit({ subjectType: 'contract', subjectId: 'B1', evidence: {} }, 'desk', FX, { asOf: AS_OF })).code).toBe('no_reference_price')
    expect(getContract('B1')).toMatchObject({ status: 'draft', approvalId: null })
    expect(listApprovals()).toEqual([])

    upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCH27', price: 455.25, source: 'CME settle (demo snapshot)' }])
    const fromSnapshot = notionalFor('contract', 'B1', FX, {}, AS_OF)
    const usdT = 455.25 * 0.393683 + 50
    expect(fromSnapshot.notionalUsd).toBeCloseTo(35_000 * usdT, 4)
    expect(fromSnapshot.notionalPhp).toBeCloseTo(35_000 * usdT * 63.65, 2)
    expect(fromSnapshot.priceSource).toBe('ZCH27 snapshot 2026-11-06 (CME settle (demo snapshot)) → 179.22 USD/t + basis 50 USD/t')
    expect(fromSnapshot).toMatchObject({ ladder: 'physical', commodity: 'corn', volumeT: 35_000, windowStart: '2027-02-10', windowEnd: '2027-02-28' })

    upsertContractBars([{ symbol: 'ZCH27', date: '2026-11-09', open: null, high: null, low: null, close: 460, volume: null, openInterest: null, source: 'yahoo' }])
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-11-11', open: null, high: null, low: null, close: 470, volume: null, openInterest: null, source: 'yahoo' }])
    const fromBars = notionalFor('contract', 'B1', FX, {}, AS_OF)
    expect(fromBars.priceSource).toMatch(/^ZCH27 settle 2026-11-09 \(yahoo\) → 181\.09 USD\/t \+ basis 50 USD\/t$/)
    expect(fromBars.notionalUsd).toBeCloseTo(35_000 * (460 * 0.393683 + 50), 4)
  })

  it('the demo anchor DEMO-APR-0001 through submit(): 60 kt on ZCK27 450 + $59.5/t prices at US$14,199,441 and routes to the CFO', () => {
    useScenario()
    upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCK27', price: 450, source: 'CME settle (demo snapshot)' }])
    upsertContract(contract('DEMO-CT-0011', { incoterm: 'FOB', priceType: 'basis', fixedPrice: null, basis: 59.5, futuresRoot: 'ZC', futuresMonth: '2027-05', deliveryMonth: '2027-04', shipmentStart: '2027-03-15', shipmentEnd: '2027-04-10' }))
    const a = submit({ subjectType: 'contract', subjectId: 'DEMO-CT-0011', evidence: { zck27: 450 } }, 'desk', FX, { asOf: '2026-11-06' })
    expect(a).toMatchObject({ requiredTier: 'cfo', ladder: 'physical', policyBreach: false, volumeT: 60_000, windowStart: '2027-03-15', windowEnd: '2027-04-10' })
    expect(a.notionalUsd).toBeCloseTo(14_199_441, 0) // 60,000 × (450 × 0.393683 + 59.5): the fixture's hand-written 14,200,000 is US$559 away
    expect(a.notionalPhp).toBeGreaterThan(320_000_000)
    expect(a.evidence.notional).toMatchObject({ priceSource: 'ZCK27 snapshot 2026-11-06 (CME settle (demo snapshot)) → 177.16 USD/t + basis 59.5 USD/t' })
  })

  it('currencies: a locked FX rate, pesos, an AUD cross and a missing rate', () => {
    useScenario()
    upsertContract(contract('L1', { fixedPrice: 230, fxRateLocked: 58.2 }))
    expect(notionalFor('contract', 'L1', FX)).toMatchObject({ notionalUsd: 60_000 * 230, notionalPhp: 60_000 * 230 * 58.2, fxSource: 'USD/PHP 58.2 locked on the contract' })
    upsertContract(contract('P1', { origin: 'PH', currency: 'PHP', fixedPrice: 15_000, quotaBucket: 'na' }))
    expect(notionalFor('contract', 'P1', FX)).toMatchObject({ notionalPhp: 60_000 * 15_000, notionalUsd: (60_000 * 15_000) / 63.65, fxSource: null })
    expect(notionalFor('contract', 'P1', { usdPhp: null })).toMatchObject({ notionalPhp: 60_000 * 15_000, notionalUsd: null })
    upsertContract(contract('A1', { commodity: 'feed_wheat', origin: 'AU', currency: 'AUD', fixedPrice: 400, quotaBucket: 'na' }))
    const aud = notionalFor('contract', 'A1', FX)
    expect(aud.notionalPhp).toBeCloseTo(60_000 * 400 * 41.5, 4)
    expect(aud.notionalUsd).toBeCloseTo((60_000 * 400 * 41.5) / 63.65, 4)
    expect(aud.fxSource).toBe('AUD/PHP 41.5 (test strip 2026-11-06); USD/PHP 63.65 (test strip 2026-11-06)')
    expect(failure(() => notionalFor('contract', 'A1', { usdPhp: 63.65 })).message).toMatch(/AUDPHP=X/)
    upsertContract(contract('A2', { commodity: 'feed_wheat', origin: 'AU', currency: 'AUD', fixedPrice: 400, fxRateLocked: 41.2, quotaBucket: 'na' }))
    const audLocked = notionalFor('contract', 'A2', { usdPhp: null }) // AUD locked in pesos: no cross and no tick needed
    expect(audLocked.notionalPhp).toBeCloseTo(60_000 * 400 * 41.2, 4)
    expect(audLocked).toMatchObject({ notionalUsd: null, fxSource: 'AUD/PHP 41.2 locked on the contract', priceSource: 'fixed price 400.00 AUD/t CFR' })
    expect(notionalFor('contract', 'A2', FX).notionalUsd).toBeCloseTo((60_000 * 400 * 41.2) / 63.65, 4)
    upsertContract(contract('U1'))
    expect(notionalFor('contract', 'L1', { usdPhp: null }).notionalPhp).toBeCloseTo(60_000 * 230 * 58.2, 4) // the locked rate needs no tick
    expect(failure(() => notionalFor('contract', 'U1', { usdPhp: null }))).toMatchObject({ status: 422, code: 'no_reference_price' })
    expect(failure(() => notionalFor('contract', 'U1', { usdPhp: null })).message).toMatch(/run npm run data:yahoo \(PHP=X\)/)
    expect(failure(() => notionalFor('contract', 'nope', FX))).toMatchObject({ status: 404, code: 'not_found' })
    expect(failure(() => notionalFor('hedge', 'nope', FX))).toMatchObject({ status: 404, code: 'not_found' })
  })

  it('budgets, supplier awards and policy exceptions are sized from the evidence body', () => {
    useScenario()
    const budget = notionalFor('budget', 'FY2027', FX, { commodity: 'soymeal', notionalUsd: 2_000_000, volumeT: 5_000, windowStart: '2027-01-01', windowEnd: '2027-12-31' })
    expect(budget).toMatchObject({ ladder: 'physical', commodity: 'soymeal', notionalUsd: 2_000_000, volumeT: 5_000, windowStart: '2027-01-01', windowEnd: '2027-12-31', priceSource: 'evidence notionalUsd US$2.0 M', fxSource: 'USD/PHP 63.65 (test strip 2026-11-06)' })
    expect(budget.notionalPhp).toBeCloseTo(127_300_000, 4)
    expect(notionalFor('policy_exception', 'PE1', FX, { commodity: 'malt', notionalPhp: 5_000_000 })).toMatchObject({ notionalPhp: 5_000_000, notionalUsd: 5_000_000 / 63.65, fxSource: null, priceSource: 'evidence notionalPhp ₱5 M' })
    expect(() => notionalFor('supplier_award', 'S1', FX, { commodity: 'corn' })).toThrow(ZodError)
    expect(() => notionalFor('supplier_award', 'S1', FX, { notionalPhp: 1 })).toThrow(ZodError)
    expect(() => notionalFor('budget', 'FYX', FX, { commodity: 'corn', notionalPhp: 5, windowStart: 'soon', windowEnd: 'later' })).toThrow(ZodError) // the window is stored as dates
    expect(() => notionalFor('budget', 'FYX', FX, { commodity: 'corn', notionalPhp: 5, windowStart: '2027-02-01', windowEnd: '2027-01-31' })).toThrow(ZodError)
    expect(notionalFor('budget', 'FYX', FX, { commodity: 'corn', notionalPhp: 5, windowStart: '2027-01-01', windowEnd: null })).toMatchObject({ windowStart: '2027-01-01', windowEnd: null })
    const a = submit({ subjectType: 'budget', subjectId: 'FY2027', evidence: { commodity: 'soymeal', notionalUsd: 2_000_000 } }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ state: 'submitted', requiredTier: 'head_procurement', policyBreach: false, commodity: 'soymeal' })
    expect(a.notionalPhp).toBeCloseTo(127_300_000, 4)
    expect(transition(a.id, 'approve', 'head_procurement', { reason: 'ok' }, FX)).toMatchObject({ state: 'approved', decidedBy: 'head_procurement' })
    expect(listAudit({ entity: 'approval', entityId: String(a.id) })[0].context).toMatchObject({ sideEffect: null })
  })
})

describe('withdraw, reject, supersede and the open-approval guard', () => {
  it('withdraw and reject return the contract to draft (approval id kept) and a second submission then works', () => {
    useScenario()
    upsertContract(contract('C1'))
    const first = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    const dup = failure(() => submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF }))
    expect(dup).toMatchObject({ status: 409, code: 'invalid_transition', extra: { from: 'submitted', action: 'submit' } })
    expect(transition(first.id, 'withdraw', 'desk', { reason: 'wrong tonnage' }, FX).state).toBe('withdrawn')
    expect(getContract('C1')).toMatchObject({ status: 'draft', approvalId: first.id })

    const second = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(second.id).toBe(first.id + 1)
    expect(getContract('C1')).toMatchObject({ status: 'submitted', approvalId: second.id })
    expect(transition(second.id, 'reject', 'cfo', { reason: 'too early' }, FX)).toMatchObject({ state: 'rejected', decidedBy: 'cfo', decisionNote: 'too early' })
    expect(getContract('C1')).toMatchObject({ status: 'draft', approvalId: second.id })
    expect(failure(() => transition(second.id, 'withdraw', 'desk', NO_REASON, FX))).toMatchObject({ code: 'invalid_transition', extra: { from: 'rejected' } })
  })

  it('supersede cancels an approved contract, and a subject changed by hand blocks the side-effect without a partial write', () => {
    useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    transition(a.id, 'approve', 'cfo', NO_REASON, FX)
    upsertContract({ ...getContract('C1')!, status: 'cancelled' })
    const blocked = failure(() => transition(a.id, 'execute', 'desk', NO_REASON, FX))
    expect(blocked).toMatchObject({ status: 409, code: 'invalid_transition', extra: { from: 'cancelled', action: 'execute' } })
    expect(listApprovals()[0].state).toBe('approved')
    expect(listAudit({ entity: 'approval', entityId: String(a.id) }).map((r) => r.action)).toEqual(['approve', 'submit', 'create'])
    upsertContract({ ...getContract('C1')!, status: 'approved' })
    expect(transition(a.id, 'supersede', 'cfo', { reason: 'replaced by C2' }, FX).state).toBe('superseded')
    expect(getContract('C1')?.status).toBe('cancelled')
    expect(failure(() => transition(99, 'approve', 'cfo', NO_REASON, FX))).toMatchObject({ status: 404, code: 'not_found' })
  })
})

describe('policy versions', () => {
  it('approvals keep the policy version they were judged against; a raised limit only routes new items', () => {
    useScenario()
    upsertContract(contract('C1'))
    const old = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(old).toMatchObject({ policyVersion: 1, requiredTier: 'cfo' })

    const raised = appendPolicy({ ...DEFAULT_POLICY, doa: { ...DEFAULT_POLICY.doa, physicalPhp: { ...DEFAULT_POLICY.doa.physicalPhp, head_procurement: 2_000_000_000 } } }, 'admin', 'raise the head limit')
    expect(raised.version).toBe(2)
    upsertContract(contract('C2'))
    const fresh = submit({ subjectType: 'contract', subjectId: 'C2', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(fresh).toMatchObject({ policyVersion: 2, requiredTier: 'head_procurement' })
    expect(allowedActionsFor(fresh, 'head_procurement')).toEqual(['approve', 'reject', 'escalate'])

    const stale = failure(() => transition(old.id, 'approve', 'head_procurement', NO_REASON, FX))
    expect(stale).toMatchObject({ code: 'doa_exceeded', extra: { requiredTier: 'cfo', limitPhp: 320_000_000 } })
    expect(allowedActionsFor(old, 'head_procurement')).toEqual(['reject', 'escalate'])
    expect(blockedReasonFor(old, 'head_procurement', 'approve', FX)).toMatch(/^Exceeds the Head of Procurement physical limit of ₱320 M/)
    expect(transition(fresh.id, 'approve', 'head_procurement', { reason: 'within the raised limit' }, FX)).toMatchObject({ state: 'approved', decidedBy: 'head_procurement', policyVersion: 2 })
  })
})

describe('tags', () => {
  it('an evidence-sized subject takes the tag option (the demo seed), and a DEMO subject always wins over live', () => {
    useScenario()
    const exception = submit(
      { subjectType: 'policy_exception', subjectId: 'origin-share-2026-12', evidence: { commodity: 'corn', notionalUsd: 2_200_000, volumeT: 35_000, windowStart: '2026-12-01', windowEnd: '2026-12-31', rule: 'originMaxShare', share: 0.68 } },
      'desk',
      FX,
      { asOf: '2026-11-06', at: '2026-10-28T05:00:00Z', tag: 'DEMO' },
    )
    expect(exception).toMatchObject({ tag: 'DEMO', state: 'submitted', requiredTier: 'risk_committee', policyBreach: true, windowStart: '2026-12-01', windowEnd: '2026-12-31' })
    expect(exception.evidence.policyBreachReasons).toEqual(['policy_exception: origin-share-2026-12 (originMaxShare) asks to deviate from policy'])
    expect(demoCounts()).toMatchObject({ proc_approvals: 1, proc_audit_log: 2 })

    const live = submit({ subjectType: 'budget', subjectId: 'FY2027', evidence: { commodity: 'soymeal', notionalUsd: 1 } }, 'desk', FX, { asOf: AS_OF })
    expect(live.tag).toBe('live')
    upsertContract(contract('D1', { tag: 'DEMO' }))
    expect(submit({ subjectType: 'contract', subjectId: 'D1', evidence: {} }, 'desk', FX, { asOf: AS_OF, tag: 'live' }).tag).toBe('DEMO')
    expect(demoCounts()).toMatchObject({ proc_approvals: 2, proc_audit_log: 5 }) // + create, the contract's own submit row and the approval's submit row
    expect(listApprovals({ tag: 'live' }).map((x) => x.subjectId)).toEqual(['FY2027'])
  })
})

describe('sentences, provenance formatting, windows and signatures', () => {
  it('an escalated derivative item blames the escalation for its own ladder and the ladder for everyone else', () => {
    useScenario()
    upsertHedge(hedge('H1'))
    const a = submit({ subjectType: 'hedge', subjectId: 'H1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    const escalated = transition(a.id, 'escalate', 'treasury', NO_REASON, FX)
    expect(escalated).toMatchObject({ state: 'escalated', requiredTier: 'cfo' })
    expect(blockedReasonFor(escalated, 'treasury', 'approve', FX)).toBe('Escalated — requires CFO')
    expect(blockedReasonFor(escalated, 'treasury', 'reject', FX)).toBe('Escalated — requires CFO')
    expect(blockedReasonFor(escalated, 'head_procurement', 'approve', FX)).toBe('Head of Procurement cannot approve a derivative or FX hedge')
    expect(blockedReasonFor(escalated, 'cfo', 'approve', FX)).toBeNull()
    expect(failure(() => transition(a.id, 'approve', 'treasury', NO_REASON, FX)).message).toBe('Escalated — requires CFO')
  })

  it('provenance strings are written for people: fixed prices at two decimals, dollar figures through the US$ formatter', () => {
    useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    expect(listAudit({ entity: 'approval', entityId: String(a.id) }).find((r) => r.action === 'create')?.context).toMatchObject({ priceSource: 'fixed price 236.67 USD/t CFR' })
    upsertHedge(hedge('FX1', { instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 2_000_000, price: 63.4, docThresholdMet: null, linkedMonths: [{ month: '2027-03', share: 1 }] }))
    expect(policyBreach({ subjectType: 'hedge', subjectId: 'FX1' }, currentPolicy(), AS_OF).reasons).toEqual(['fx_doc_threshold: US$2.0 M at or above the US$1.0 M BSP documentation threshold without the supporting documents (docThresholdMet)'])
    expect(notionalFor('hedge', 'FX1', FX, {}, AS_OF).priceSource).toBe('FX leg notional US$2.0 M')
    expect(notionalFor('budget', 'B', FX, { commodity: 'corn', notionalUsd: 750_000 }).priceSource).toBe('evidence notionalUsd US$750,000')
  })

  it('the window of an evidence-sized subject is stored as ISO dates in order, or the submission is refused before anything is written', () => {
    useScenario()
    const a = submit({ subjectType: 'budget', subjectId: 'FY2027', evidence: { commodity: 'corn', notionalUsd: 1_000_000, windowStart: '2027-01-01', windowEnd: '2027-12-31' } }, 'desk', FX, { asOf: AS_OF })
    expect(a).toMatchObject({ windowStart: '2027-01-01', windowEnd: '2027-12-31' })
    expect(() => submit({ subjectType: 'budget', subjectId: 'FY2028', evidence: { commodity: 'corn', notionalUsd: 1, windowStart: '2028-12-31', windowEnd: '2028-01-01' } }, 'desk', FX, { asOf: AS_OF })).toThrow(ZodError)
    expect(() => submit({ subjectType: 'budget', subjectId: 'FY2028', evidence: { commodity: 'corn', notionalUsd: 1, windowStart: '2028-13-01' } }, 'desk', FX, { asOf: AS_OF })).toThrow(ZodError)
    expect(listApprovals().map((x) => x.subjectId)).toEqual(['FY2027'])
  })

  it("allowedActionsFor accepts the FX tick for the brief's signature without changing the verdict; the USD equivalent appears only when a rate is given", () => {
    useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF })
    for (const p of PERSONAS) expect(allowedActionsFor(a, p, FX)).toEqual(allowedActionsFor(a, p))
    expect(blockedReasonFor(a, 'head_procurement', 'approve')).toBe('Exceeds the Head of Procurement physical limit of ₱320 M — requires CFO')
    expect(blockedReasonFor(a, 'head_procurement', 'approve', { usdPhp: null })).toBe('Exceeds the Head of Procurement physical limit of ₱320 M — requires CFO')
  })
})

describe('persona response', () => {
  it('reports the limits per ladder and the actions per state for a within-limit, non-maker context', () => {
    const treasury = personaResponse('treasury', DEFAULT_POLICY)
    expect(treasury).toMatchObject({ persona: 'treasury', authenticated: false, limitsPhp: { physical: 0, derivative: 320_000_000 } })
    expect(treasury.note).toMatch(/not authenticated/)
    expect(treasury.actions).toEqual({ draft: [], submitted: ['approve', 'reject', 'escalate'], escalated: [], approved: ['execute', 'supersede'], rejected: [], withdrawn: [], executed: [], superseded: [] })
    expect(personaResponse('cfo', DEFAULT_POLICY).actions.approved).toEqual(['execute', 'supersede'])
    expect(personaResponse('desk', DEFAULT_POLICY).actions).toMatchObject({ draft: ['submit', 'withdraw'], submitted: ['withdraw'], escalated: ['withdraw'], approved: ['execute'] })
    expect(personaResponse('risk_committee', DEFAULT_POLICY)).toMatchObject({ limitsPhp: { physical: null, derivative: null }, actions: { submitted: ['approve', 'reject'], escalated: ['approve', 'reject'], approved: ['execute'] } })
  })
})

describe('audit chain', () => {
  it('verifies after a full flow, rejects edits at the database and detects a forged row', () => {
    const db = useScenario()
    upsertContract(contract('C1'))
    const a = submit({ subjectType: 'contract', subjectId: 'C1', evidence: {} }, 'desk', FX, { asOf: AS_OF, at: '2026-11-10T01:00:00Z' })
    transition(a.id, 'approve', 'cfo', { reason: 'ok' }, FX, { at: '2026-11-10T02:00:00Z' })
    transition(a.id, 'execute', 'desk', NO_REASON, FX, { at: '2026-11-10T03:00:00Z' })
    const rows = listAudit({ limit: 20 })
    expect(rows.map((r) => r.at)).toEqual(['2026-11-10T03:00:00Z', '2026-11-10T03:00:00Z', '2026-11-10T02:00:00Z', '2026-11-10T02:00:00Z', '2026-11-10T01:00:00Z', '2026-11-10T01:00:00Z', '2026-11-10T01:00:00Z'])
    expect(verifyChain()).toMatchObject({ ok: true, rows: 7, brokenAt: null })
    expect(() => db.prepare(`UPDATE proc_audit_log SET reason = 'edited' WHERE id = 1`).run()).toThrow(/append-only/)
    expect(() => db.prepare(`DELETE FROM proc_audit_log WHERE id = 1`).run()).toThrow(/append-only/)
    const head = rows[0].rowHash
    db.prepare(`INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, at, prev_hash, row_hash) VALUES ('approval', '1', 'approve', 'cfo', '2026-11-11T00:00:00Z', ?, 'forged')`).run(head)
    expect(verifyChain()).toMatchObject({ ok: false, rows: 8, brokenAt: 8 })
  })
})
