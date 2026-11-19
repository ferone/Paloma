// Black-76 (Black 1976) option prices on a forward, for the procurement hedge surfaces: what a
// call struck at budget costs per tonne ("cap at budget") and the put strike that pays for it
// (zero-cost collar). PURE: no Node or DOM APIs. Two decisions a reader must know:
//   - normCdf is Abramowitz–Stegun 7.1.26 (|error| < 7.5e-8) evaluated on |x| and reflected, so
//     N(x) + N(−x) = 1 to machine precision and put–call parity holds to 1e-10;
//   - the formula is homogeneous of degree one in (F, K): priced in USD/t it yields premiums in
//     USD/t, so `tonneFactor` and `pointValue` only size lots (tonnes per lot = pointValue /
//     tonneFactor, the hub's lotTonnes) and never enter the premium itself.
// Degenerate inputs never produce NaN: T ≤ 0 is the undiscounted intrinsic value (the option has
// expired), σ ≤ 0 or a zero strike the discounted intrinsic value. A non-finite input, a
// non-positive forward or a negative strike is never a price and throws RangeError from every
// pricing function, as does capAtBudget on a bad unit or a PROVIDED usdPhp that is not a positive
// finite number (null/undefined = no rate available → premiumPhpTotal null).
// capAtBudget returns CapAtBudgetResult { callStrike, callPremiumUsdT, collarPutStrike,
// collarPremiumUsdT, premiumUsdTotal, premiumPhpTotal, lots, premiumUsdPerLot, modeled: true }:
// the two collar fields are null when the budget sits below the forward (no put can pay for the
// call, so no zero-cost collar exists), the peso total without an FX rate; lots = tonnes ÷ tonnes
// per lot, unrounded (rounding is a desk decision), and premiumUsdPerLot = premium × tonnes per lot.

const AS_COEF = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429] as const
const AS_P = 0.3275911

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 on |x|, reflected for x < 0; |error| < 7.5e-8). */
export function normCdf(x: number): number {
  if (Number.isNaN(x)) throw new RangeError('normCdf: x is NaN')
  const z = Math.abs(x) / Math.SQRT2
  const t = 1 / (1 + AS_P * z)
  const poly = t * (AS_COEF[0] + t * (AS_COEF[1] + t * (AS_COEF[2] + t * (AS_COEF[3] + t * AS_COEF[4]))))
  const upper = 1 - 0.5 * poly * Math.exp(-z * z)
  return x < 0 ? 1 - upper : upper
}

function assertFinite(fn: string, ...xs: number[]): void {
  for (const x of xs) if (!Number.isFinite(x)) throw new RangeError(`${fn}: every input must be a finite number`)
}

/** A forward must be positive and a strike non-negative: neither a negative forward nor a negative strike is a price. */
function assertPrices(fn: string, F: number, K: number): void {
  if (F <= 0) throw new RangeError(`${fn}: the forward must be positive`)
  if (K < 0) throw new RangeError(`${fn}: the strike must not be negative`)
}

/** d1 and d2 of the lognormal forward, or null when there is no distribution (no time, no vol, a zero strike). */
function d12(F: number, K: number, sigma: number, T: number): [number, number] | null {
  if (T <= 0 || sigma <= 0 || K <= 0) return null
  const sT = sigma * Math.sqrt(T)
  const d1 = (Math.log(F / K) + 0.5 * sT * sT) / sT
  return [d1, d1 - sT]
}

const discount = (r: number, T: number): number => Math.exp(-r * Math.max(T, 0))

/** Call on a forward: e^{−rT}[F·N(d1) − K·N(d2)]; the (discounted) intrinsic value when degenerate. Throws on F ≤ 0 or K < 0. */
export function black76Call(F: number, K: number, sigma: number, T: number, r: number): number {
  assertFinite('black76Call', F, K, sigma, T, r)
  assertPrices('black76Call', F, K)
  const d = d12(F, K, sigma, T)
  const disc = discount(r, T)
  return d == null ? disc * Math.max(F - K, 0) : disc * (F * normCdf(d[0]) - K * normCdf(d[1]))
}

/** Put on a forward: e^{−rT}[K·N(−d2) − F·N(−d1)]; the (discounted) intrinsic value when degenerate. Throws on F ≤ 0 or K < 0. */
export function black76Put(F: number, K: number, sigma: number, T: number, r: number): number {
  assertFinite('black76Put', F, K, sigma, T, r)
  assertPrices('black76Put', F, K)
  const d = d12(F, K, sigma, T)
  const disc = discount(r, T)
  return d == null ? disc * Math.max(K - F, 0) : disc * (K * normCdf(-d[1]) - F * normCdf(-d[0]))
}

export type OptionKind = 'call' | 'put'

/** Black-76 price of a call or a put (the dispatch the book and the strategy share). */
export function black76Price(kind: OptionKind, F: number, K: number, sigma: number, T: number, r: number): number {
  return kind === 'call' ? black76Call(F, K, sigma, T, r) : black76Put(F, K, sigma, T, r)
}

/**
 * Black-76 delta of a call on a forward, ∂C/∂F = e^{−rT}·N(d1). Where black76Call prices the
 * intrinsic value (T ≤ 0, σ ≤ 0 or a zero strike) the delta is that payoff's slope: e^{−r·max(T, 0)}
 * when F > K, 0 when F < K and half of it at F = K (the mean of the two one-sided slopes). Throws
 * RangeError, as the pricing functions do, on a non-finite input, a non-positive forward or a
 * negative strike.
 */
export function black76CallDelta(F: number, K: number, sigma: number, T: number, r: number): number {
  for (const x of [F, K, sigma, T, r]) if (!Number.isFinite(x)) throw new RangeError('black76CallDelta: every input must be a finite number')
  if (F <= 0) throw new RangeError('black76CallDelta: the forward must be positive')
  if (K < 0) throw new RangeError('black76CallDelta: the strike must not be negative')
  const disc = Math.exp(-r * Math.max(T, 0))
  const d = d12(F, K, sigma, T)
  if (d == null) return disc * (F > K ? 1 : F < K ? 0 : 0.5)
  return disc * normCdf(d[0])
}

/** Delta of a call (in [0, e^{−rT}]) or a put (call delta − e^{−rT}, in [−e^{−rT}, 0]) by put–call parity. */
export function black76Delta(kind: OptionKind, F: number, K: number, sigma: number, T: number, r: number): number {
  const call = black76CallDelta(F, K, sigma, T, r)
  return kind === 'call' ? call : call - Math.exp(-r * Math.max(T, 0))
}

/** Bracket of the implied-vol search (annualised): a grain or soft never trades outside it. */
export const IMPLIED_VOL_BRACKET = [0.005, 3] as const

/**
 * The σ at which Black-76 returns `premium` (a broker's quote), by bisection on IMPLIED_VOL_BRACKET
 * to 1e-8: the price is increasing in σ, so the root is unique. Null when no σ in the bracket
 * reaches the premium — at or below the discounted intrinsic value (no time value to explain), above
 * the price at the bracket's top, or with no time left (T ≤ 0). Throws as black76Price does on a
 * non-finite input, a non-positive forward or a negative strike, and on a negative premium.
 */
export function impliedVol(kind: OptionKind, premium: number, F: number, K: number, T: number, r: number): number | null {
  assertFinite('impliedVol', premium, F, K, T, r)
  assertPrices('impliedVol', F, K)
  if (premium < 0) throw new RangeError('impliedVol: the premium must not be negative')
  if (T <= 0 || K <= 0) return null
  let lo: number = IMPLIED_VOL_BRACKET[0]
  let hi: number = IMPLIED_VOL_BRACKET[1]
  const f = (s: number): number => black76Price(kind, F, K, s, T, r) - premium
  if (f(lo) >= 0 || f(hi) < 0) return null
  for (let i = 0; i < 200 && hi - lo > 1e-8; i++) {
    const mid = 0.5 * (lo + hi)
    if (f(mid) < 0) lo = mid
    else hi = mid
  }
  return 0.5 * (lo + hi)
}

/** Net premium of a collar for a buyer: long call at `Kcall` minus short put at `Kput`. */
export function collarCost(F: number, Kcall: number, Kput: number, sigma: number, T: number, r: number): number {
  return black76Call(F, Kcall, sigma, T, r) - black76Put(F, Kput, sigma, T, r)
}

/**
 * Put strike at which the collar costs nothing, by bisection on [0.3F, Kcall] to a 1e-7 bracket
 * (|collarCost| < 1e-6 follows because the put's strike sensitivity is at most 1). Null when the
 * problem is degenerate or the put cannot pay for the call: by parity collarCost(Kcall) =
 * e^{−rT}(F − Kcall), so a root exists only when the call strike is at or above the forward.
 */
export function zeroCostPutStrike(F: number, Kcall: number, sigma: number, T: number, r: number): number | null {
  assertFinite('zeroCostPutStrike', F, Kcall, sigma, T, r)
  assertPrices('zeroCostPutStrike', F, Kcall)
  if (d12(F, Kcall, sigma, T) == null) return null
  let lo = 0.3 * F
  let hi = Kcall
  if (hi <= lo) return null
  const g = (k: number): number => collarCost(F, Kcall, k, sigma, T, r)
  let gLo = g(lo)
  const gHi = g(hi)
  if (gLo === 0) return lo
  if (gHi === 0) return hi
  if (Math.sign(gLo) === Math.sign(gHi)) return null
  for (let i = 0; i < 200 && hi - lo > 1e-7; i++) {
    const mid = 0.5 * (lo + hi)
    const gm = g(mid)
    if (gm === 0) return mid
    if (Math.sign(gm) === Math.sign(gLo)) {
      lo = mid
      gLo = gm
    } else {
      hi = mid
    }
  }
  return 0.5 * (lo + hi)
}

export interface CapAtBudgetInput {
  forwardUsdT: number
  budgetUsdT: number
  /** Annualised lognormal volatility (realised-vol proxy × the policy multiplier). */
  sigma: number
  /** Years to expiry. */
  T: number
  /** Continuously compounded discount rate. */
  r: number
  tonnes: number
  /** Universe `tonneFactor` of the hedge root's asset (quote unit → USD/t). */
  tonneFactor: number
  /** Dollars per 1.00 move in the quoted unit (universe `pointValue`). */
  pointValue: number
  /** Pesos per dollar; the peso total is null without it (null/undefined). A provided rate must be positive and finite. */
  usdPhp?: number | null
}

export interface CapAtBudgetResult {
  /** The call is struck at the budget price. */
  callStrike: number
  callPremiumUsdT: number
  /** Put strike that finances the call (zero-cost collar); null when the budget sits below the forward. */
  collarPutStrike: number | null
  /** Residual collar cost at that strike (≈ 0 by construction); null with the strike. */
  collarPremiumUsdT: number | null
  premiumUsdTotal: number
  premiumPhpTotal: number | null
  /** Lots the tonnage represents (tonnes ÷ tonnes per lot), unrounded: rounding is a desk decision. */
  lots: number
  premiumUsdPerLot: number
  modeled: true
}

/** Cost of capping a line at budget with a call, and the zero-cost collar alternative. Throws on invalid units or a bad provided FX rate. */
export function capAtBudget(input: CapAtBudgetInput): CapAtBudgetResult {
  const { forwardUsdT: F, budgetUsdT: K, sigma, T, r, tonnes, tonneFactor, pointValue, usdPhp } = input
  assertFinite('capAtBudget', F, K, sigma, T, r, tonnes, tonneFactor, pointValue)
  if (F <= 0 || K <= 0) throw new RangeError('capAtBudget: forward and budget must be positive')
  if (tonnes < 0) throw new RangeError('capAtBudget: tonnes must not be negative')
  if (tonneFactor <= 0 || pointValue <= 0) throw new RangeError('capAtBudget: tonneFactor and pointValue must be positive')
  if (usdPhp != null && !(Number.isFinite(usdPhp) && usdPhp > 0)) throw new RangeError('capAtBudget: usdPhp must be a positive finite number when provided')
  const callPremiumUsdT = black76Call(F, K, sigma, T, r)
  const collarPutStrike = zeroCostPutStrike(F, K, sigma, T, r)
  const tonnesPerLot = pointValue / tonneFactor
  const premiumUsdTotal = callPremiumUsdT * tonnes
  return {
    callStrike: K,
    callPremiumUsdT,
    collarPutStrike,
    collarPremiumUsdT: collarPutStrike == null ? null : collarCost(F, K, collarPutStrike, sigma, T, r),
    premiumUsdTotal,
    premiumPhpTotal: usdPhp == null ? null : premiumUsdTotal * usdPhp,
    lots: tonnes / tonnesPerLot,
    premiumUsdPerLot: callPremiumUsdT * tonnesPerLot,
    modeled: true,
  }
}
