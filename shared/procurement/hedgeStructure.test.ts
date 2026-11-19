import { describe, expect, it } from 'vitest'
import { black76Call, black76Put, zeroCostPutStrike } from './black76'
import { chooseHedgeStructure, evaluateStructures, stage9Choice, type Outlook, type StructureChoiceContext, type StructurePricing } from './hedgeStructure'

// Corn May-27 in USD/t: forward 179, budget leg 185, σ 0.25, 0.45 y to the option's expiry, r = 0 (fair, undiscounted premiums).
const F = 179
const K = 185
const SIGMA = 0.25
const T = 0.45
const Kp = zeroCostPutStrike(F, K, SIGMA, T, 0)!
// The collar capped at the same 185 here (its own cap may sit higher: options.ts collarOf).
const pricing: StructurePricing = { forwardUsdT: F, callStrikeUsdT: K, callPremiumUsdT: black76Call(F, K, SIGMA, T, 0), collarCallStrikeUsdT: K, collarCallPremiumUsdT: black76Call(F, K, SIGMA, T, 0), putStrikeUsdT: Kp, putPremiumUsdT: black76Put(F, Kp, SIGMA, T, 0), sigma: SIGMA, T }
const riskNeutral: Outlook = { centerUsdT: F, sigmaLog: SIGMA * Math.sqrt(T), source: 'futures' }
const ALL = { lock: true, call: true, collar: true }

describe('evaluateStructures: lock, call and collar on one footing', () => {
  it('under the risk-neutral outlook all three cost the same on average (fair premiums add nothing): they differ in risk and cash', () => {
    const [lock, call, collar] = evaluateStructures(pricing, riskNeutral, ALL)
    expect(lock.expectedUsdT).toBeCloseTo(F, 9)
    expect(call.expectedUsdT).toBeCloseTo(F, 6)
    expect(collar.expectedUsdT).toBeCloseTo(F, 6)
    // …and differ where it matters: the worst case, the floor, the cash now.
    expect(lock).toMatchObject({ worstUsdT: F, bestUsdT: F, premiumUsdT: 0, margined: false })
    expect(call.worstUsdT).toBeCloseTo(K + pricing.callPremiumUsdT, 9)
    expect(call).toMatchObject({ bestUsdT: null, margined: false })
    expect(collar.premiumUsdT).toBeCloseTo(0, 5)
    expect(collar.worstUsdT).toBeCloseTo(K, 5)
    expect(collar.bestUsdT).toBeCloseTo(Kp, 5)
    expect(collar.margined).toBe(true)
  })

  it('scenarios ±1σ: the lock never moves, the call caps a rise and keeps a fall, the collar holds between its strikes', () => {
    const [lock, call, collar] = evaluateStructures(pricing, riskNeutral, ALL)
    const up = F * Math.exp(SIGMA * Math.sqrt(T))
    const down = F * Math.exp(-SIGMA * Math.sqrt(T))
    expect(lock.scenarios).toEqual({ downUsdT: F, flatUsdT: F, upUsdT: F })
    expect(call.scenarios.upUsdT).toBeCloseTo(Math.min(up, K) + pricing.callPremiumUsdT, 9)
    expect(call.scenarios.downUsdT).toBeCloseTo(down + pricing.callPremiumUsdT, 9)
    expect(collar.scenarios.upUsdT).toBeCloseTo(Math.min(up, K) + pricing.callPremiumUsdT - pricing.putPremiumUsdT!, 9)
    expect(collar.scenarios.downUsdT).toBeCloseTo(Math.max(down, Kp) + pricing.callPremiumUsdT - pricing.putPremiumUsdT!, 9)
  })

  it('P90 maps the outlook quantile through each payoff; a model outlook below the forward favours keeping the downside', () => {
    const falling: Outlook = { centerUsdT: 165, sigmaLog: 0.12, source: 'model' }
    const [lock, call, collar] = evaluateStructures(pricing, falling, ALL)
    expect(call.expectedUsdT).toBeLessThan(lock.expectedUsdT)
    expect(call.p90UsdT).toBeLessThanOrEqual(call.worstUsdT + 1e-9)
    expect(collar.p90UsdT).toBeLessThanOrEqual(collar.worstUsdT + 1e-9)
  })

  it('no collar when the budget sits below the forward; a band that forbids a structure makes it unavailable, said', () => {
    const noCollar = evaluateStructures({ ...pricing, callStrikeUsdT: 170, collarCallStrikeUsdT: null, collarCallPremiumUsdT: null, putStrikeUsdT: null, putPremiumUsdT: null }, riskNeutral, ALL)
    expect(noCollar[2]).toMatchObject({ available: false, unavailable: expect.stringContaining('no zero-cost collar') })
    const banned = evaluateStructures(pricing, riskNeutral, { lock: true, call: false, collar: true })
    expect(banned[1]).toMatchObject({ available: false, unavailable: 'the band does not allow a call (cap)' })
  })
})

describe('chooseHedgeStructure', () => {
  const ctx = (o: Partial<StructureChoiceContext>): StructureChoiceContext => ({ rule: 'layer', valuePct: 50, restrictPct: 80, maxPremiumPct: 5, forwardUsdT: F, budgetUsdT: K, outlook: riskNeutral, ...o })
  const candidates = evaluateStructures(pricing, riskNeutral, ALL)

  it('the Stage 9 rule: a call only for a top-up at a restrictive value', () => {
    expect(stage9Choice(candidates, ctx({ rule: 'wait_topup', valuePct: 85 })).pick).toBe('call')
    expect(stage9Choice(candidates, ctx({ rule: 'wait_topup', valuePct: 60 })).pick).toBe('lock')
    expect(stage9Choice(candidates, ctx({ rule: 'layer', valuePct: 90 })).pick).toBe('lock')
  })

  it('value-driven: lock under the restrict percentile; at or above it a call within the premium limit, else a collar, else a lock', () => {
    const premiumPct = (candidates[1].premiumUsdT / F) * 100
    expect(chooseHedgeStructure(candidates, ctx({ valuePct: 50 })).pick).toBe('lock')
    expect(chooseHedgeStructure(candidates, ctx({ valuePct: null })).pick).toBe('lock')
    // Any rule branch: a buy or a layer at a dear price keeps the downside too.
    expect(chooseHedgeStructure(candidates, ctx({ rule: 'buy', valuePct: 85, maxPremiumPct: premiumPct + 0.1 }))).toMatchObject({ pick: 'call', why: expect.stringContaining('85th percentile') })
    const collar = chooseHedgeStructure(candidates, ctx({ valuePct: 80, maxPremiumPct: premiumPct - 0.1 }))
    expect(collar.pick).toBe('collar')
    expect(collar.why).toContain('a call would cost')
    const noCollar = evaluateStructures(pricing, riskNeutral, { lock: true, call: true, collar: false })
    expect(chooseHedgeStructure(noCollar, ctx({ valuePct: 95, maxPremiumPct: premiumPct - 0.1 })).pick).toBe('lock')
    const callBanned = evaluateStructures(pricing, riskNeutral, { lock: true, call: false, collar: true })
    expect(chooseHedgeStructure(callBanned, ctx({ valuePct: 95 })).pick).toBe('collar')
  })

  it('always returns an available structure with a reason', () => {
    for (const rule of ['buy', 'layer', 'wait_topup']) {
      for (const valuePct of [null, 5, 50, 85, 99]) {
        for (const allowed of [ALL, { lock: true, call: false, collar: false }, { lock: true, call: true, collar: false }]) {
          const c = chooseHedgeStructure(evaluateStructures(pricing, riskNeutral, allowed), ctx({ rule, valuePct }))
          expect(allowed[c.pick]).toBe(true)
          expect(c.why.length).toBeGreaterThan(0)
        }
      }
    }
  })
})
