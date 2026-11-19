import { describe, expect, it } from 'vitest'
import { black76Call, black76CallDelta, black76Delta, black76Put, capAtBudget, collarCost, impliedVol, normCdf, zeroCostPutStrike } from './black76'
import { HEDGE_ROOT_SPECS, lotTonnes } from '../procurement'
import { UNIVERSE } from '../universe'

// Pinned references (scipy, 2026-11-10): F = 4.70, K = 5.00, σ = 0.25, T = 0.5, r = 0.04.
const F = 4.7
const K = 5
const SIGMA = 0.25
const T = 0.5
const R = 0.04

describe('normCdf', () => {
  it('matches the pinned values within the Abramowitz–Stegun error bound', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 8)
    expect(Math.abs(normCdf(0.5) - 0.6914624613)).toBeLessThan(1e-7)
    expect(Math.abs(normCdf(-1.96) - 0.0249978951)).toBeLessThan(1e-7)
    expect(Math.abs(normCdf(1.96) - 0.9750021049)).toBeLessThan(1e-7)
    expect(normCdf(Infinity)).toBe(1)
    expect(normCdf(-Infinity)).toBe(0)
  })

  it('is exactly symmetric, so N(x) + N(−x) = 1, and refuses NaN', () => {
    for (const x of [0.1, 0.7, 1.3, 2.5, 4]) expect(Math.abs(normCdf(x) + normCdf(-x) - 1)).toBeLessThan(1e-15)
    expect(() => normCdf(NaN)).toThrow(/NaN/)
  })
})

describe('Black-76', () => {
  it('prices the reference call and put', () => {
    expect(black76Call(F, K, SIGMA, T, R)).toBeCloseTo(0.208044, 5)
    expect(black76Put(F, K, SIGMA, T, R)).toBeCloseTo(0.502104, 5)
  })

  it('satisfies put–call parity to 1e-10', () => {
    const cases: [number, number, number, number, number][] = [
      [F, K, SIGMA, T, R],
      [250, 265, 0.28, 0.5, 0.04],
      [250, 180, 0.35, 2, 0.01],
      [250, 400, 0.2, 0.1, -0.005],
    ]
    for (const [f, k, s, t, r] of cases) {
      expect(Math.abs(black76Call(f, k, s, t, r) - black76Put(f, k, s, t, r) - Math.exp(-r * t) * (f - k))).toBeLessThan(1e-10)
    }
  })

  it('collapses to the intrinsic value as T → 0 and when there is no volatility', () => {
    expect(black76Call(5.2, 5, SIGMA, 0, R)).toBeCloseTo(0.2, 12) // undiscounted: it has expired
    expect(black76Put(5.2, 5, SIGMA, 0, R)).toBe(0)
    expect(black76Put(4.8, 5, SIGMA, -1, R)).toBeCloseTo(0.2, 12)
    expect(black76Call(5.2, 5, SIGMA, 1e-12, R)).toBeCloseTo(0.2, 6)
    expect(black76Put(5.2, 5, SIGMA, 1e-12, R)).toBeCloseTo(0, 6)
    expect(black76Call(5.2, 5, 0, T, R)).toBeCloseTo(0.2 * Math.exp(-R * T), 12)
    expect(black76Call(5, 5, 0, T, R)).toBe(0)
    // A zero strike is legal: the call is the discounted forward, the put worthless.
    expect(black76Call(F, 0, SIGMA, T, R)).toBeCloseTo(F * Math.exp(-R * T), 12)
    expect(black76Put(F, 0, SIGMA, T, R)).toBe(0)
  })

  it('throws on non-finite inputs instead of returning NaN', () => {
    expect(() => black76Call(F, K, NaN, T, R)).toThrow(/finite/)
    expect(() => black76Put(F, K, SIGMA, Infinity, R)).toThrow(/finite/)
  })

  it('refuses a non-positive forward and a negative strike: neither is a price', () => {
    expect(() => black76Put(-1, 5, SIGMA, T, R)).toThrow(RangeError)
    expect(() => black76Put(-1, 5, SIGMA, T, R)).toThrow(/forward/)
    expect(() => black76Call(0, K, SIGMA, T, R)).toThrow(/forward/)
    expect(() => black76Call(F, -1, SIGMA, T, R)).toThrow(/strike/)
    expect(() => black76Put(F, -0.01, SIGMA, T, R)).toThrow(/strike/)
    expect(() => collarCost(-1, K, 4, SIGMA, T, R)).toThrow(/forward/)
    expect(() => zeroCostPutStrike(-1, K, SIGMA, T, R)).toThrow(/forward/)
    expect(() => zeroCostPutStrike(F, -1, SIGMA, T, R)).toThrow(/strike/)
    // Degenerate time and volatility still price (the intrinsic), the refusal is on prices only.
    expect(() => black76Put(F, K, SIGMA, 0, R)).not.toThrow()
    expect(() => black76Call(F, K, 0, T, R)).not.toThrow()
  })
})

describe('collar', () => {
  it('finds the put strike that makes the collar free, within 1e-6', () => {
    const kput = zeroCostPutStrike(F, K, SIGMA, T, R)
    expect(kput).not.toBeNull()
    expect(kput!).toBeLessThan(F)
    expect(kput!).toBeGreaterThan(0.3 * F)
    expect(Math.abs(collarCost(F, K, kput!, SIGMA, T, R))).toBeLessThan(1e-6)
    expect(collarCost(F, K, K, SIGMA, T, R)).toBeCloseTo(Math.exp(-R * T) * (F - K), 12)
  })

  it('returns null when no put can pay for the call or there is nothing to finance', () => {
    expect(zeroCostPutStrike(F, 4.5, SIGMA, T, R)).toBeNull() // call strike below the forward
    expect(zeroCostPutStrike(F, K, SIGMA, 0, R)).toBeNull()
    expect(zeroCostPutStrike(F, K, 0, T, R)).toBeNull()
    expect(zeroCostPutStrike(F, 0.2 * F, SIGMA, T, R)).toBeNull()
  })
})

describe('capAtBudget', () => {
  const base = { forwardUsdT: 250, budgetUsdT: 265, sigma: 0.28, T: 0.5, r: 0.04, tonnes: 60_000, tonneFactor: UNIVERSE.corn.tonneFactor!, pointValue: HEDGE_ROOT_SPECS.ZC.pointValue }

  it('prices the call at budget, the zero-cost collar and the totals; lots follow the hub lot size', () => {
    const res = capAtBudget({ ...base, usdPhp: 63.65 })
    expect(res.callStrike).toBe(265)
    expect(res.callPremiumUsdT).toBeCloseTo(black76Call(250, 265, 0.28, 0.5, 0.04), 12)
    expect(res.callPremiumUsdT).toBeGreaterThan(0)
    expect(res.premiumUsdTotal).toBeCloseTo(res.callPremiumUsdT * 60_000, 6)
    expect(res.premiumPhpTotal).toBeCloseTo(res.premiumUsdTotal * 63.65, 4)
    expect(res.collarPutStrike).toBeCloseTo(zeroCostPutStrike(250, 265, 0.28, 0.5, 0.04)!, 9)
    expect(res.collarPutStrike!).toBeLessThan(250)
    expect(Math.abs(res.collarPremiumUsdT!)).toBeLessThan(1e-6)
    expect(res.lots).toBeCloseTo(60_000 / lotTonnes('ZC'), 9)
    expect(res.lots).toBeCloseTo(60_000 / 127.0, 1) // ≈ 127 t per ZC lot
    expect(res.premiumUsdPerLot * res.lots).toBeCloseTo(res.premiumUsdTotal, 6)
    expect(res.modeled).toBe(true)
  })

  it('leaves the peso total null without an FX rate and the collar null when the budget sits below the forward', () => {
    const noFx = capAtBudget(base)
    expect(noFx.premiumPhpTotal).toBeNull()
    expect(capAtBudget({ ...base, usdPhp: null }).premiumPhpTotal).toBeNull()
    const over = capAtBudget({ ...base, budgetUsdT: 230, usdPhp: 63.65 })
    expect(over.collarPutStrike).toBeNull()
    expect(over.collarPremiumUsdT).toBeNull()
    expect(over.callPremiumUsdT).toBeGreaterThan(20) // deep in the money: at least the discounted intrinsic
  })

  it('throws on invalid units or non-finite inputs: a lot size is never a data state', () => {
    expect(() => capAtBudget({ ...base, tonneFactor: 0 })).toThrow(/tonneFactor/)
    expect(() => capAtBudget({ ...base, pointValue: -50 })).toThrow(/pointValue/)
    expect(() => capAtBudget({ ...base, sigma: NaN })).toThrow(/finite/)
    expect(() => capAtBudget({ ...base, forwardUsdT: 0 })).toThrow(/positive/)
    expect(() => capAtBudget({ ...base, tonnes: -1 })).toThrow(/tonnes/)
  })

  it('throws on a PROVIDED usdPhp that is not a positive finite number; only a missing rate nulls the peso total', () => {
    expect(() => capAtBudget({ ...base, usdPhp: -1 })).toThrow(RangeError)
    expect(() => capAtBudget({ ...base, usdPhp: -1 })).toThrow(/usdPhp/)
    expect(() => capAtBudget({ ...base, usdPhp: 0 })).toThrow(/usdPhp/)
    expect(() => capAtBudget({ ...base, usdPhp: NaN })).toThrow(/usdPhp/)
    expect(() => capAtBudget({ ...base, usdPhp: Infinity })).toThrow(/usdPhp/)
    expect(capAtBudget({ ...base, usdPhp: undefined }).premiumPhpTotal).toBeNull()
    expect(capAtBudget({ ...base, usdPhp: null }).premiumPhpTotal).toBeNull()
  })
})

describe('black76Delta and impliedVol (the book and the strategy share them)', () => {
  it('put delta = call delta − e^{−rT} (parity), both bounded', () => {
    const c = black76Delta('call', F, K, SIGMA, T, 0.04)
    const p = black76Delta('put', F, K, SIGMA, T, 0.04)
    expect(c).toBeCloseTo(black76CallDelta(F, K, SIGMA, T, 0.04), 15)
    expect(c).toBeCloseTo(0.388945446, 6)
    expect(c - p).toBeCloseTo(Math.exp(-0.04 * T), 12)
    expect(p).toBeLessThan(0)
    expect(black76Delta('put', 110, 100, 0.2, 0, 0.04)).toBe(0) // expired out of the money
    expect(black76Delta('put', 90, 100, 0.2, 0, 0.04)).toBe(-1) // expired in the money
  })

  it('round-trips the pinned scipy prices back to σ = 0.25 (call and put)', () => {
    expect(impliedVol('call', 0.208044, F, K, T, 0.04)).toBeCloseTo(SIGMA, 5)
    expect(impliedVol('put', 0.502104, F, K, T, 0.04)).toBeCloseTo(SIGMA, 5)
    for (const s of [0.08, 0.2, 0.45, 1.2]) {
      expect(impliedVol('call', black76Call(441.5, 480, s, 0.3, 0.041), 441.5, 480, 0.3, 0.041)).toBeCloseTo(s, 7)
      expect(impliedVol('put', black76Put(441.5, 420, s, 0.3, 0.041), 441.5, 420, 0.3, 0.041)).toBeCloseTo(s, 7)
    }
  })

  it('null when no σ explains the premium: at or below intrinsic, above the bracket, no time left; throws on a negative premium', () => {
    expect(impliedVol('call', 0.0, F, K, T, 0.04)).toBeNull()
    expect(impliedVol('put', 0.29, F, K, T, 0.04)).toBeNull() // below the discounted intrinsic 0.2941
    expect(impliedVol('call', 4.69, F, K, T, 0.04)).toBeNull()
    expect(impliedVol('call', 0.2, F, K, 0, 0.04)).toBeNull()
    expect(() => impliedVol('call', -1, F, K, T, 0.04)).toThrow(RangeError)
  })
})
