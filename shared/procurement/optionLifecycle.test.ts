import { describe, expect, it } from 'vitest'
import { businessDaysBetween, expiryOutcome, expiryWatch, type ExpiryInput, type ExpiryLeg } from './optionLifecycle'

// ZCH27 options expire Fri 19 Feb 2027; ZC: USD 50 per ¢/bu per lot.
const EXPIRY = '2027-02-19'
const CALL: ExpiryLeg = { id: 'C', kind: 'call', side: 'buy', strike: 480, premium: 12.5, lots: 40 }
const PUT: ExpiryLeg = { id: 'P', kind: 'put', side: 'sell', strike: 425, premium: 12.5, lots: 40 }
const input = (o: Partial<ExpiryInput> = {}): ExpiryInput => ({
  legs: [CALL],
  expiry: EXPIRY,
  today: '2027-02-10',
  warnDays: 10,
  settle: { quote: 500, date: '2027-02-09' },
  valueQuote: { C: 21, P: 0.4 },
  pointValue: 50,
  usdPhp: 60,
  openT: 0,
  unit: '¢/bu',
  ...o,
})

describe('businessDaysBetween (CME calendar)', () => {
  it('counts trading days, Presidents Day 2027 (15 Feb) skipped; 0 on the day, negative after', () => {
    expect(businessDaysBetween('2027-02-10', EXPIRY)).toBe(6) // 11, 12, 16, 17, 18, 19
    expect(businessDaysBetween(EXPIRY, EXPIRY)).toBe(0)
    expect(businessDaysBetween('2027-02-22', EXPIRY)).toBe(-1)
  })
})

describe('expiryWatch: lapse, sell, exercise or assignment', () => {
  it('outside the warn window: hold, the state said, the decision’s opening named', () => {
    const w = expiryWatch(input({ today: '2026-12-01' }))
    expect(w).toMatchObject({ window: 'far', action: 'hold', moneyness: 'in' })
    expect(w.why).toContain('decision opens 10 business days before expiry')
  })

  it('in the money with its months priced: sell, at its value, intrinsic and time value apart in pesos', () => {
    const w = expiryWatch(input())
    expect(w).toMatchObject({ window: 'watch', action: 'sell', moneyness: 'in' })
    expect(w.intrinsicPhp).toBeCloseTo(20 * 50 * 40 * 60, 6)
    expect(w.valuePhp).toBeCloseTo(21 * 50 * 40 * 60, 6)
    expect(w.timeValuePhp).toBeCloseTo(1 * 50 * 40 * 60, 6)
    expect(w.why).toMatch(/^expires 2027-02-19; the 480\.00 call is in the money by ₱2,400,000 at the 2027-02-09 settle 500\.00 ¢\/bu, and the months it protects are priced/)
    expect(w.why).not.toMatch(/days? left/)
  })

  it('in the money with tonnes still open: exercise at expiry or sell and buy the physical, the time value named', () => {
    expect(expiryWatch(input({ openT: 12_000 }))).toMatchObject({ action: 'exercise_or_sell', why: expect.stringContaining('12,000 t of its months still open') })
  })

  it('out of the money: lapse, with the time value a sale would fetch', () => {
    const w = expiryWatch(input({ settle: { quote: 470, date: '2027-02-09' }, valueQuote: { C: 0.8 } }))
    expect(w).toMatchObject({ action: 'lapse', moneyness: 'out' })
    expect(w.why).toContain('time value left (₱96,000)')
  })

  it('a collar is one event: above the cap the call, between both lapse, below the floor the sold put is assigned', () => {
    const legs = [CALL, PUT]
    expect(expiryWatch(input({ legs, openT: 5_000 }))).toMatchObject({ moneyness: 'above_cap', action: 'exercise_or_sell', why: expect.stringContaining('(the put lapses)') })
    expect(expiryWatch(input({ legs, settle: { quote: 450, date: '2027-02-09' } }))).toMatchObject({ moneyness: 'between', action: 'lapse', why: expect.stringContaining('(both legs)') })
    const below = expiryWatch(input({ legs, settle: { quote: 410, date: '2027-02-09' }, valueQuote: { C: 0.1, P: 15.5 } }))
    expect(below).toMatchObject({ moneyness: 'below_floor', action: 'assigned' })
    expect(below.why).toContain('a long futures position at 425.00 ¢/bu')
    // the structure's net value: the bought call less the sold put
    expect(below.valuePhp).toBeCloseTo((0.1 - 15.5) * 50 * 40 * 60, 6)
  })

  it('on the day "due", after it "past"; no settle, no decision', () => {
    expect(expiryWatch(input({ today: EXPIRY })).window).toBe('due')
    // Past: the exchange's outcome at the EXPIRY-DAY settle, whatever the future did since; without that settle, said.
    expect(expiryWatch(input({ today: '2027-02-22', settle: { quote: 470, date: EXPIRY } }))).toMatchObject({ window: 'past', action: 'settle', moneyness: 'out', why: 'expired on 2027-02-19; at the 2027-02-19 settle 470.00 ¢/bu, the 480.00 call lapsed: record it with Settle at expiry' })
    expect(expiryWatch(input({ today: '2027-02-22', legs: [CALL, PUT], settle: { quote: 410, date: EXPIRY } })).why).toContain('the 480.00 call lapsed, the 425.00 put was assigned (long futures at the settle)')
    expect(expiryWatch(input({ today: '2027-02-22', settle: { quote: 530, date: '2027-02-22' } }))).toMatchObject({ action: 'settle', moneyness: null, why: expect.stringContaining('no settle is stored for the expiry day') })
    expect(expiryWatch(input({ settle: null }))).toMatchObject({ action: 'hold', moneyness: null, why: expect.stringContaining('no settle stored') })
  })
})

describe('expiryOutcome: the exchange at expiry', () => {
  it('a bought call in the money is exercised into long futures at the settle; the day’s P&L is unchanged', () => {
    const [c] = expiryOutcome([CALL], 500)
    expect(c).toEqual({ id: 'C', outcome: 'exercised', closeQuote: 20, future: { side: 'buy', lots: 40, price: 500 } })
    // realised (close − premium) + the new future at its entry (0) = the option's value at expiry less its premium
    const realised = (c.closeQuote - CALL.premium!) * 50 * 40
    const futureMtm = (500 - c.future!.price) * 50 * 40
    expect(realised + futureMtm).toBeCloseTo((Math.max(500 - 480, 0) - CALL.premium!) * 50 * 40, 9)
  })

  it('a collar below its floor: the sold put assigned (long futures), the call lapsed; between, both lapse', () => {
    expect(expiryOutcome([CALL, PUT], 410)).toEqual([
      { id: 'C', outcome: 'lapsed', closeQuote: 0, future: null },
      { id: 'P', outcome: 'assigned', closeQuote: 15, future: { side: 'buy', lots: 40, price: 410 } },
    ])
    expect(expiryOutcome([CALL, PUT], 450).map((x) => x.outcome)).toEqual(['lapsed', 'lapsed'])
  })
})
