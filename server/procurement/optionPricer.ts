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
import { black76Delta, black76Price, impliedVol, type OptionKind } from '../../shared/procurement/black76.js'
import { optionExpiry, type OptionExpiry } from '../../shared/procurement/optionExpiry.js'
import { TBILL_13W } from '../../shared/universe.js'
import { readRootContractBars } from './forecast/targets.js'
import { contractSymbol, dailyLatest, settleFor } from './prices.js'
import { listHedges, setHedgeDelta } from './repo.js'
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

// ---------------------------------------------------------------------------
// Booking: the option's expiry and a broker quote's implied vol
// ---------------------------------------------------------------------------

export interface QuoteAtTrade {
  root: HedgeRoot
  contractMonth: string
  kind: OptionKind
  /** The quoted premium and the futures price at trade, in the root's quote unit. */
  premium: number
  forward: number
  strike: number
  tradeDate: string
}

export type QuoteVolResult = { ok: true; impliedVol: number; optionExpiry: string; T: number; r: number } | { ok: false; reason: string }

/**
 * The implied vol of a broker's premium at trade: Black-76 inverted (black76.ts impliedVol) at the
 * futures price at trade, T to the standard option's last trading day and the ^IRX rate on the
 * trade date. Not ok, with the reason, when the root lists no option for the month, the option had
 * expired by the trade date, or no σ explains the premium (at or below intrinsic, absurdly high).
 */
export function impliedVolOfQuote(q: QuoteAtTrade): QuoteVolResult {
  const expiry = optionExpiry(q.root, q.contractMonth)
  if (expiry == null) return { ok: false, reason: `no listed standard option for ${q.root} ${q.contractMonth}` }
  const T = yearsToExpiry(q.tradeDate, expiry.lastTrade)
  if (!(T > 0)) return { ok: false, reason: `the ${q.root} ${q.contractMonth} option expired on ${expiry.lastTrade}, before the trade date ${q.tradeDate}` }
  const irx = dailyLatest(TBILL_13W, q.tradeDate)
  const r = rateFromIrx(irx ? [{ date: irx.date, close: irx.value }] : [], q.tradeDate).r
  const vol = impliedVol(q.kind, q.premium, q.forward, q.strike, T, r)
  if (vol == null) return { ok: false, reason: `no volatility explains a ${q.kind} premium of ${q.premium} at futures ${q.forward}, strike ${q.strike} (at or below its intrinsic value, or above any plausible price)` }
  return { ok: true, impliedVol: vol, optionExpiry: expiry.lastTrade, T, r }
}

// ---------------------------------------------------------------------------
// The daily delta refresh
// ---------------------------------------------------------------------------

export interface DeltaRefresh {
  refreshed: number
  /** Options that could not be repriced, with why (no settle, no listed option). */
  skipped: string[]
}

/**
 * Reprice the delta of every approved or open commodity option at the as-of (a manual delta, entered
 * by the desk, excepted) and store it with delta_source 'black76', so the coverage ladder counts each option at its live delta (a call
 * drifting into the money protects more tonnes, one drifting out protects fewer). The daily mark
 * calls it on its live run only — a mark replayed at a past as-of never rewrites a stored delta.
 * A delta is market data, not a decision: the change is not audited. Returns the count and the
 * options left as they were, with why.
 */
export function refreshOptionDeltas(asOf: string, policy: ProcPolicy): DeltaRefresh {
  const cache: OptionMarketCache = new Map()
  const skipped: string[] = []
  let refreshed = 0
  for (const h of listHedges({ status: ['approved', 'open'] })) {
    if (h.instrument !== 'option_call' && h.instrument !== 'option_put') continue
    // A delta the desk entered by hand (deltaSource 'manual') is the desk's: never repriced over.
    if (h.strike == null || h.deltaSource === 'manual') continue
    const settle = settleFor(h.root, h.contractMonth, asOf)
    if (!settle) {
      skipped.push(`${h.id}: no ${contractSymbol(h.root, h.contractMonth)} settle on or before ${asOf}`)
      continue
    }
    const m = cachedOptionMarket(cache, { root: h.root, contractMonth: h.contractMonth, commodity: h.commodity, asOf, policy, impliedVol: h.impliedVol })
    if (!m.ok) {
      skipped.push(`${h.id}: ${m.reason}`)
      continue
    }
    const delta = priceOption(h.instrument === 'option_call' ? 'call' : 'put', settle.price, h.strike, m.market).delta
    setHedgeDelta(h.id, delta)
    refreshed++
  }
  return { refreshed, skipped }
}
