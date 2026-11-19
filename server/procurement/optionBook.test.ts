import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertContractBars } from '../db/shared-repo.js'
import { DEFAULT_POLICY, type Hedge } from '../../shared/procurement.js'
import { black76Call } from '../../shared/procurement/black76.js'
import { runMark } from './jobs.js'
import { collarLegs, optionFieldsAtBooking } from './optionBook.js'
import { impliedVolOfQuote, optionMarketFor, priceOption, refreshOptionDeltas } from './optionPricer.js'
import { ensureProcurement, getHedge, upsertHedge } from './repo.js'

const AS_OF = '2026-11-10'

const option = (o: Pick<Hedge, 'id'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'option_call',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 20,
  notionalUsd: null,
  price: 455,
  strike: 470,
  premium: 12,
  delta: 0.9,
  deltaSource: 'manual',
  tradeDate: '2026-10-15',
  counterparty: null,
  linkedMonths: [{ month: '2027-03', share: 1 }],
  status: 'open',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: null,
  ndfNoPreterminate: true,
  notes: null,
  tag: 'live',
  ...o,
})

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('the option fields of a hedge (migration 088)', () => {
  it('round-trip through the store, null when not given', () => {
    const plain = upsertHedge(option({ id: 'H0' }))
    expect(plain).toMatchObject({ structureId: null, structureKind: null, optionExpiry: null, quoteSource: null, impliedVol: null, parentHedgeId: null, closeReason: null })
    const full = upsertHedge(option({ id: 'H1', structureId: 'ST-1', structureKind: 'collar', optionExpiry: '2027-02-19', quoteSource: 'broker', quoteAt: '2026-10-15', impliedVol: 0.23 }))
    expect(full).toMatchObject({ structureId: 'ST-1', structureKind: 'collar', optionExpiry: '2027-02-19', quoteSource: 'broker', quoteAt: '2026-10-15', impliedVol: 0.23 })
    const fut = upsertHedge(option({ id: 'H2', instrument: 'futures', strike: null, premium: null, delta: 1, parentHedgeId: 'H1' }))
    upsertHedge({ ...full, status: 'closed', closePrice: 0, closeDate: '2027-02-19', closeReason: 'exercised' })
    expect(getHedge('H1')?.closeReason).toBe('exercised')
    expect(fut.parentHedgeId).toBe('H1')
  })
})

describe('refreshOptionDeltas: the daily mark reprices every live option delta on the marks chain', () => {
  it('stores the Black-76 delta at the settle (never over a manual delta); a leg without a settle is left and named', () => {
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-11-06', open: null, high: null, low: null, close: 480, volume: null, openInterest: null, source: 'yahoo' }])
    upsertHedge(option({ id: 'C1', deltaSource: 'black76' }))
    upsertHedge(option({ id: 'P1', instrument: 'option_put', side: 'sell', strike: 430, delta: -0.1, deltaSource: 'black76', structureId: 'ST-1', structureKind: 'collar' }))
    upsertHedge(option({ id: 'K1', deltaSource: 'black76', contractMonth: '2027-05', linkedMonths: [{ month: '2027-05', share: 1 }] }))
    upsertHedge(option({ id: 'D1', status: 'draft' }))
    upsertHedge(option({ id: 'M1' })) // a manual delta stays the desk's
    const r = refreshOptionDeltas(AS_OF, DEFAULT_POLICY)
    expect(r.refreshed).toBe(2)
    expect(getHedge('M1')).toMatchObject({ delta: 0.9, deltaSource: 'manual' })
    expect(r.skipped).toEqual(['K1: no ZCK27 settle on or before 2026-11-10'])
    const m = optionMarketFor({ root: 'ZC', contractMonth: '2027-03', commodity: 'corn', asOf: AS_OF, policy: DEFAULT_POLICY })
    if (!m.ok) throw new Error(m.reason)
    expect(getHedge('C1')).toMatchObject({ deltaSource: 'black76' })
    expect(getHedge('C1')!.delta).toBeCloseTo(priceOption('call', 480, 470, m.market).delta, 12)
    expect(getHedge('P1')!.delta).toBeCloseTo(priceOption('put', 480, 430, m.market).delta, 12)
    expect(getHedge('P1')!.delta).toBeLessThan(0)
    expect(getHedge('D1')).toMatchObject({ delta: 0.9, deltaSource: 'manual' }) // a draft is not on the ladder
  })

  it('a mark replayed at a past as-of never rewrites a stored delta', async () => {
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-11-06', open: null, high: null, low: null, close: 480, volume: null, openInterest: null, source: 'yahoo' }])
    upsertHedge(option({ id: 'C1' }))
    await runMark(undefined, { asOf: AS_OF })
    expect(getHedge('C1')).toMatchObject({ delta: 0.9, deltaSource: 'manual' })
  })
})

describe('booking', () => {
  it('solves a broker premium back to the vol that produced it', () => {
    const T = (Date.parse('2027-02-19') - Date.parse('2026-11-02')) / 86_400_000 / 365
    const premium = black76Call(455, 470, 0.27, T, 0.04)
    const q = impliedVolOfQuote({ root: 'ZC', contractMonth: '2027-03', kind: 'call', premium, forward: 455, strike: 470, tradeDate: '2026-11-02' })
    expect(q.ok && q.impliedVol).toBeCloseTo(0.27, 6)
    expect(impliedVolOfQuote({ root: 'ZC', contractMonth: '2027-03', kind: 'call', premium, forward: 455, strike: 470, tradeDate: '2027-02-22' })).toMatchObject({ ok: false, reason: expect.stringContaining('expired on 2027-02-19') })
  })

  it('leaves a future alone and keeps a desk-entered manual delta', () => {
    expect(optionFieldsAtBooking({ ...option({ id: 'x', instrument: 'futures', strike: null, premium: null }), quoteSource: null })).toEqual({ ok: true, fields: {} })
    const manual = optionFieldsAtBooking({ ...option({ id: 'x' }), quoteSource: null })
    expect(manual.ok && manual.fields).toEqual({ optionExpiry: '2027-02-19', quoteSource: null, quoteAt: null, impliedVol: null })
  })

  it('a collar: the call bought, the put sold, same contract and lots; a leg on an unlisted month refuses the whole collar', () => {
    const c = { entityId: null, commodity: 'corn' as const, root: 'ZC' as const, contractMonth: '2027-03', lots: 20, price: 455, callStrike: 480, callPremium: 10, putStrike: 420, putPremium: 8, tradeDate: '2026-11-02', counterparty: null, linkedMonths: [{ month: '2027-03', share: 1 }], executedVia: 'SMC' as const, quoteSource: 'model' as const, notes: null }
    const legs = collarLegs(c)
    expect(legs.ok).toBe(true)
    if (!legs.ok) return
    expect(legs.legs.map((l) => [l.instrument, l.side, l.strike, l.lots, l.structureKind, l.optionExpiry])).toEqual([
      ['option_call', 'buy', 480, 20, 'collar', '2027-02-19'],
      ['option_put', 'sell', 420, 20, 'collar', '2027-02-19'],
    ])
    expect(collarLegs({ ...c, contractMonth: '2027-04' })).toMatchObject({ ok: false, reason: expect.stringContaining('call leg: no listed standard option') })
  })
})
