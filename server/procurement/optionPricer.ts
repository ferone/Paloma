// One option pricer for the procurement module: the strategy's overlay, the book's marks, the
// delta that feeds the coverage ladder and (later) the expiry watch all read σ, r and T from here,
// so a call priced on a recommendation marks at its own premium on the day it is booked.
// Decisions a reader must know:
// - σ: a broker's implied vol when the hedge stores one (solved from the quoted premium at trade,
//   shared/procurement/black76.ts impliedVol), else the strategy's chain (strategy/options.ts
//   sigmaChain): the realised vol of the option's own contract over policy.options
//   .realizedVolWindowDays sessions → the line's factor vol from estimateFactors when the caller
//   passes one (the marks do not: a whole-book estimateFactors run per mark is not worth it, so
//   their second rung is the default) → DEFAULT_VOLS_ANNUAL; × policy.options.volMultiplier on
//   every chain rung (a broker's implied vol is a market price and is never scaled).
// - r: the last ^IRX close on or before the as-of ÷ 100, else OPTION_RATE (strategy/options.ts
//   rateFromIrx).
// - T: (the standard option's last trading day − the as-of) ÷ 365 (shared/procurement/optionExpiry
//   .ts). On and after that day T ≤ 0 and Black-76 returns the intrinsic value, which is what an
//   option exercised or abandoned at expiry is worth.
// - No listed option for the root and month (the FX leg, a serial month, an unknown root) → no
//   market, with the reason: the caller says so and never invents a T.
// Every figure is modeled (Black-76 on a realised-vol proxy, European pricing of an American
// option: on a future the early-exercise premium of a call is small and is ignored).
import { HEDGE_ROOT_SPECS, isCalendarDate, type HedgeRoot, type ProcCommodityId, type ProcPolicy } from '../../shared/procurement.js'
import { black76Delta, black76Price, type OptionKind } from '../../shared/procurement/black76.js'
import { optionExpiry, type OptionExpiry } from '../../shared/procurement/optionExpiry.js'
import { TBILL_13W } from '../../shared/universe.js'
import { readRootContractBars } from './forecast/targets.js'
import { contractSymbol, dailyLatest } from './prices.js'
import type { FactorEstimate } from './risk.js'
import { rateFromIrx, realisedVol, sigmaChain, yearsToExpiry, type RateQuote, type SigmaQuote } from './strategy/options.js'

export interface OptionMarket {
  root: HedgeRoot
  contractMonth: string
  symbol: string
  asOf: string
  /** Annualised σ priced at. */
  sigma: number
  sigmaSource: SigmaQuote['source'] | 'implied'
  sigmaLabel: string
  r: number
  rate: RateQuote
  expiry: OptionExpiry
  /** Years to the option's last trading day (≤ 0 once it has passed). */
  T: number
  modeled: true
}

export type OptionMarketResult = { ok: true; market: OptionMarket } | { ok: false; reason: string }

export interface OptionMarketQuery {
  root: HedgeRoot
  contractMonth: string
  commodity: ProcCommodityId
  asOf: string
  policy: ProcPolicy
  /** The hedge's stored implied vol (a broker's quote); null/undefined → the σ chain. */
  impliedVol?: number | null
  /** estimateFactors at the as-of when the caller already has it (the strategy's run); null → the chain skips that rung. */
  factors?: FactorEstimate | null
}

/** σ, r and T of a standard option at an as-of (header), or why there is none. Reads the contract's bars and ^IRX. */
export function optionMarketFor(q: OptionMarketQuery): OptionMarketResult {
  if (!isCalendarDate(q.asOf)) throw new Error(`optionMarketFor: asOf must be YYYY-MM-DD (got ${q.asOf})`)
  const symbol = HEDGE_ROOT_SPECS[q.root].kind === 'commodity' ? contractSymbol(q.root, q.contractMonth) : q.root
  const expiry = optionExpiry(q.root, q.contractMonth)
  if (expiry == null) return { ok: false, reason: `no listed standard option on ${symbol} (no exchange expiry for ${q.root} ${q.contractMonth})` }
  const irx = dailyLatest(TBILL_13W, q.asOf)
  const rate = rateFromIrx(irx ? [{ date: irx.date, close: irx.value }] : [], q.asOf)
  const T = yearsToExpiry(q.asOf, expiry.lastTrade)
  const base = { root: q.root, contractMonth: q.contractMonth, symbol, asOf: q.asOf, r: rate.r, rate, expiry, T, modeled: true as const }
  if (q.impliedVol != null && Number.isFinite(q.impliedVol) && q.impliedVol > 0) {
    return { ok: true, market: { ...base, sigma: q.impliedVol, sigmaSource: 'implied', sigmaLabel: `implied vol ${+q.impliedVol.toFixed(4)} from the broker's quoted premium` } }
  }
  const realised = realisedVol(readRootContractBars(q.root, q.asOf, { symbols: [symbol] }), q.policy.options.realizedVolWindowDays, q.asOf)
  const sigma = sigmaChain({ commodity: q.commodity, symbol, realised, factors: q.factors ?? null, multiplier: q.policy.options.volMultiplier })
  return { ok: true, market: { ...base, sigma: sigma.sigma, sigmaSource: sigma.source, sigmaLabel: `${sigma.label} × ${sigma.multiplier}` } }
}

export interface OptionPrice {
  /** Black-76 premium in the forward's unit. */
  premium: number
  delta: number
  intrinsic: number
  timeValue: number
}

/** Black-76 premium, delta, intrinsic and time value of a call or put at forward F and strike K (same unit) on a market. PURE. */
export function priceOption(kind: OptionKind, F: number, K: number, m: Pick<OptionMarket, 'sigma' | 'r' | 'T'>): OptionPrice {
  const premium = black76Price(kind, F, K, m.sigma, m.T, m.r)
  const intrinsic = Math.max(kind === 'call' ? F - K : K - F, 0)
  return { premium, delta: black76Delta(kind, F, K, m.sigma, m.T, m.r), intrinsic, timeValue: Math.max(premium - intrinsic * Math.exp(-m.r * Math.max(m.T, 0)), 0) }
}

/** A memo of option markets for one pass over a book (one bars read per contract, not per hedge). */
export type OptionMarketCache = Map<string, OptionMarketResult>

/** optionMarketFor through a cache keyed by root, month, as-of and implied vol. */
export function cachedOptionMarket(cache: OptionMarketCache, q: OptionMarketQuery): OptionMarketResult {
  const key = `${q.root}:${q.contractMonth}:${q.asOf}:${q.impliedVol ?? ''}`
  let hit = cache.get(key)
  if (!hit) {
    hit = optionMarketFor(q)
    cache.set(key, hit)
  }
  return hit
}
