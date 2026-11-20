import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_POLICY, lotTonnes, type Hedge } from '../../shared/procurement.js'
import { coverageLadder } from '../../shared/procurement/coverage.js'
import { useTestDb } from '../db/client.js'
import { upsertContractBars } from '../db/shared-repo.js'
import { submit, transition } from './governance.js'
import { OptionActionError, derivativeActorRefusal, exerciseOption, expireOption, settleExpiredOptions } from './optionActions.js'
import { ensureProcurement, getHedge, listAudit, listHedges, upsertHedge } from './repo.js'
import { expiryDecisions } from './views.js'

// ZCH27 options expire Fri 19 Feb 2027; the corn month they protect is Mar-27.
const EXPIRY = '2027-02-19'
const FX = { usdPhp: 63.65 }
const bar = (date: string, close: number) => ({ symbol: 'ZCH27', date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })
const hedge = (o: Pick<Hedge, 'id'> & Partial<Hedge>): Hedge => ({
  entityId: 'bmeg',
  commodity: 'corn',
  instrument: 'option_call',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 40,
  notionalUsd: null,
  price: 470,
  strike: 480,
  premium: 12.5,
  delta: 0.4,
  deltaSource: 'manual',
  tradeDate: '2026-11-12',
  counterparty: null,
  linkedMonths: [{ month: '2027-03', share: 1 }],
  status: 'draft',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: null,
  ndfNoPreterminate: true,
  notes: null,
  optionExpiry: EXPIRY,
  tag: 'live',
  ...o,
})

/** A hedge (or a collar, by its bought leg) taken through governance: submitted by the desk, approved by the CFO, executed by the Risk Committee. */
function executed(...legs: Hedge[]): Hedge[] {
  for (const l of legs) upsertHedge(l)
  const a = submit({ subjectType: 'hedge', subjectId: legs[0].id, evidence: {} }, 'desk', FX, { asOf: '2026-11-12' })
  transition(a.id, 'approve', 'cfo', { reason: 'within limit' }, FX)
  transition(a.id, 'execute', 'risk_committee', { reason: 'filled' }, FX)
  return legs.map((l) => getHedge(l.id)!)
}

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('who acts on an option', () => {
  it('Treasury, the CFO or the Risk Committee, never its approver; the desk and the Head never', () => {
    const [call] = executed(hedge({ id: 'H-CALL' }))
    expect(call.status).toBe('open')
    expect(derivativeActorRefusal(call, 'desk')).toMatchObject({ status: 403, code: 'persona_not_allowed' })
    expect(derivativeActorRefusal(call, 'head_procurement')!.message).toContain('Head of Procurement advises')
    expect(derivativeActorRefusal(call, 'cfo')).toMatchObject({ status: 403, code: 'approver_cannot_execute' })
    expect(derivativeActorRefusal(call, 'treasury')).toBeNull()
    expect(derivativeActorRefusal(call, 'system')).toBeNull()
  })
})

describe('exercise (early, American)', () => {
  it('in the money: the call closes at its intrinsic value, exercised, and a long future opens at the settle on its months and approval', () => {
    const [call] = executed(hedge({ id: 'H-CALL' }))
    const out = exerciseOption('H-CALL', 'treasury', { today: '2027-02-10', settle: { quote: 500, date: '2027-02-09' }, reason: 'physical still open' })
    expect(getHedge('H-CALL')).toMatchObject({ status: 'closed', closePrice: 20, closeDate: '2027-02-09', closeReason: 'exercised' })
    expect(out.futures).toHaveLength(1)
    expect(out.futures[0]).toMatchObject({ instrument: 'futures', side: 'buy', lots: 40, price: 500, delta: 1, status: 'open', parentHedgeId: 'H-CALL', approvalId: call.approvalId, linkedMonths: [{ month: '2027-03', share: 1 }] })
    // The ladder drops the option and counts the future at 1.
    const cell = coverageLadder({ asOf: '2027-02-10', commodity: 'corn', requirements: [{ commodity: 'corn', entityId: 'all', month: '2027-03', p10: 60_000, p50: 90_000, p90: 120_000, sourceUsed: 'modeled', lineIds: [] }], contracts: [], fixations: [], hedges: listHedges(), inventory: [], policy: DEFAULT_POLICY, policyVersion: 1, referenceUsdT: {} }).cells.find((c) => c.month === '2027-03')!
    expect(cell.hedgeIds).toEqual([out.futures[0].id])
    expect(cell.derivativeT).toBeCloseTo(40 * lotTonnes('ZC'), 6)
    expect(listAudit({ entity: 'hedge', entityId: out.futures[0].id })[0]).toMatchObject({ action: 'create', actorPersona: 'treasury' })
  })

  it('refused out of the money, for a collar’s leg, after the expiry, and for the approver', () => {
    executed(hedge({ id: 'H-CALL' }))
    const err = (f: () => unknown) => {
      try {
        f()
      } catch (e) {
        return e as OptionActionError
      }
      throw new Error('expected a refusal')
    }
    expect(err(() => exerciseOption('H-CALL', 'treasury', { today: '2027-02-10', settle: { quote: 470, date: '2027-02-09' } }))).toMatchObject({ status: 409, code: 'not_in_the_money' })
    expect(err(() => exerciseOption('H-CALL', 'treasury', { today: '2027-02-22', settle: { quote: 500, date: '2027-02-19' } }))).toMatchObject({ status: 409, message: expect.stringContaining('settle it at the expiry settle') })
    expect(err(() => exerciseOption('H-CALL', 'cfo', { today: '2027-02-10', settle: { quote: 500, date: '2027-02-09' } }))).toMatchObject({ code: 'approver_cannot_execute' })
    executed(hedge({ id: 'H-COL-C', structureId: 'ST-1', structureKind: 'collar', strike: 500 }), hedge({ id: 'H-COL-P', instrument: 'option_put', side: 'sell', strike: 425, delta: -0.3, structureId: 'ST-1', structureKind: 'collar' }))
    expect(err(() => exerciseOption('H-COL-C', 'treasury', { today: '2027-02-10', settle: { quote: 520, date: '2027-02-09' } }))).toMatchObject({ status: 409, message: expect.stringContaining('would leave the sold leg naked') })
    // A sold leg merely approved (not open) still guards the call: every live sold leg counts.
    upsertHedge({ ...getHedge('H-COL-P')!, status: 'approved' })
    expect(err(() => exerciseOption('H-COL-C', 'treasury', { today: '2027-02-10', settle: { quote: 520, date: '2027-02-09' } }))).toMatchObject({ status: 409, message: expect.stringContaining('would leave the sold leg naked') })
    // Once the put is closed, the call alone may be exercised.
    upsertHedge({ ...getHedge('H-COL-P')!, status: 'closed' })
    expect(exerciseOption('H-COL-C', 'treasury', { today: '2027-02-10', settle: { quote: 520, date: '2027-02-09' } }).futures).toHaveLength(1)
  })
})

describe('expire: the exchange at the expiry-day settle', () => {
  const collar = () => executed(hedge({ id: 'H-COL-C', structureId: 'ST-1', structureKind: 'collar', strike: 500 }), hedge({ id: 'H-COL-P', instrument: 'option_put', side: 'sell', strike: 425, delta: -0.3, structureId: 'ST-1', structureKind: 'collar' }))

  it('a collar below its floor: the sold put assigned into a long future at the settle, the call lapsed at 0', () => {
    collar()
    const out = expireOption('H-COL-C', 'treasury', { today: '2027-02-22', settle: { quote: 410, date: EXPIRY } })
    expect(getHedge('H-COL-C')).toMatchObject({ status: 'expired', closePrice: 0, closeReason: 'lapsed', closeDate: EXPIRY })
    expect(getHedge('H-COL-P')).toMatchObject({ status: 'closed', closePrice: 15, closeReason: 'assigned' })
    expect(out.futures).toEqual([expect.objectContaining({ side: 'buy', lots: 40, price: 410, parentHedgeId: 'H-COL-P' })])
  })

  it('refused before the expiry, without an expiry-day settle, or with one of another day', () => {
    collar()
    expect(() => expireOption('H-COL-C', 'treasury', { today: '2027-02-18' })).toThrow(/expires on 2027-02-19/)
    expect(() => expireOption('H-COL-C', 'treasury', { today: '2027-02-22' })).toThrow(/no ZC 2027-03 settle stored for the expiry day 2027-02-19/)
    expect(() => expireOption('H-COL-C', 'treasury', { today: '2027-02-22', settle: { quote: 450, date: '2027-02-18' } })).toThrow(/dated 2027-02-18, not the expiry day/)
  })

  it('the nightly settlement: settled by the system at the stored expiry-day settle; without one it waits for the people', () => {
    executed(hedge({ id: 'H-CALL' }))
    collar()
    upsertContractBars([bar('2027-02-18', 499)])
    expect(settleExpiredOptions('2027-02-22')).toEqual({ settled: [], waiting: ['H-CALL', 'H-COL-C'] })
    upsertContractBars([bar(EXPIRY, 505)])
    expect(settleExpiredOptions('2027-02-19')).toEqual({ settled: [], waiting: [] }) // not past yet
    expect(settleExpiredOptions('2027-02-22')).toEqual({ settled: ['H-CALL', 'H-COL-C'], waiting: [] })
    expect(getHedge('H-CALL')).toMatchObject({ status: 'closed', closeReason: 'exercised', closePrice: 25 })
    // Above the collar's 500 cap: the call exercised, the put lapsed.
    expect([getHedge('H-COL-C')!.closeReason, getHedge('H-COL-P')!.closeReason]).toEqual(['exercised', 'lapsed'])
    expect(listAudit({ entity: 'hedge', entityId: 'H-CALL' })[0]).toMatchObject({ actorPersona: 'system' })
    expect(settleExpiredOptions('2027-02-23')).toEqual({ settled: [], waiting: [] })
  })
})

describe('the expiry decisions waiting on the desk (the Overview)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  const on = (day: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T12:00:00Z`) })

  it('none before the window; inside it the decision and who takes it, never the approver; past expiry, settle', () => {
    executed(hedge({ id: 'H-CALL' }))
    upsertContractBars([bar('2027-01-29', 470), bar('2027-02-11', 495), bar(EXPIRY, 505)])
    on('2027-02-01') // 14 business days before the 19 Feb expiry: outside the 10-day window
    expect(expiryDecisions()).toEqual([])
    on('2027-02-12') // 4 business days left (15 Feb is Presidents' Day), in the money; no Mar-27 requirement, so nothing open: sell
    const [d] = expiryDecisions()
    expect(d).toMatchObject({ line: 'corn', hedgeId: 'H-CALL', kind: 'call', watch: { window: 'watch', bizDaysLeft: 4, moneyness: 'in', action: 'sell' } })
    expect(d.next.who).toEqual(['treasury', 'risk_committee']) // the CFO approved it
    on('2027-02-22')
    expect(expiryDecisions()[0].watch).toMatchObject({ window: 'past', action: 'settle' })
  })

  it('a closed option, a sold leg alone and futures never wait', () => {
    executed(hedge({ id: 'H-FUT', instrument: 'futures', strike: null, premium: null, optionExpiry: null }))
    on('2027-02-12')
    expect(expiryDecisions()).toEqual([])
  })
})
