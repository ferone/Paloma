// The price-protection structure of a month (options program Stage 4): which months compare a futures
// lock, a cap-at-budget call and a zero-cost collar, the pricing and outlook they are compared on, and
// the card's hedge block. The strategy run (service.ts) calls it after the action rule has sized a
// month; recommend() stays PURE and receives only the structure picked and the priced overlay.
// Decisions a reader must know:
// - A month is compared when the action rule wants price protection on it — buy, layer or a wait's
//   top-up to the minimum, with tonnes — at a lead of three months or more (nearer months are bought
//   physical at a fixed price), on a futures-priced line, under a band that allows a call or a collar.
// - The options are priced by optionOverlayFor (the budget's futures leg as the cap; the zero-cost
//   collar's put beside it), on the same σ, r and option expiry the book's marks use.
// - The outlook is the forecast cell's promoted fan where the tilt is allowed — its P50 RELATIVE to the
//   futures point applied to the covering contract's forward (the fan and the forward need not share a
//   contract), its log-spread from the 10–90 band — else the futures price itself at the option
//   market's σ√T (risk-neutral: the three then cost the same on average, said).
// - chooseHedgeStructure (shared/procurement/hedgeStructure.ts) picks; recommend() may still fall back
//   to the lead rule (not one lot fits the band max, for instance): the hedge block always says what
//   the card finally is, and why.
import { PROC_COMMODITIES, bandFor, optionsPolicy, type BucketKey, type ProcCommodityId, type ProcPolicy } from '../../../shared/procurement.js'
import { chooseHedgeStructure, evaluateStructures, type Outlook, type StructureChoice, type StructureKind, type StructureMetrics, type StructurePricing } from '../../../shared/procurement/hedgeStructure.js'
import type { HedgeLeg, RecommendationHedge, StrategyInstrument } from '../../../shared/procurement/strategy.js'
import type { PricedOverlay } from './options.js'
import { futuresPriced } from './recommend.js'
import type { ForecastSignal } from './skillGate.js'

/** The action-rule branches that want price protection on the month's tonnes. */
const PROTECTING_RULES = new Set(['buy', 'layer', 'wait_topup'])
/** Nearer months are bought physical at a fixed price (the lead rule): no structure is compared. */
export const MIN_STRUCTURE_LEAD = 3

/** Whether the month compares structures (header), and the reason when it does not. PURE. */
export function structureWanted(input: { line: ProcCommodityId; lead: number; rule: string; tonnes: number; policy: ProcPolicy; bucket: BucketKey | null }): { ok: true; allowed: Record<StructureKind, boolean> } | { ok: false; reason: string } {
  if (!PROTECTING_RULES.has(input.rule) || !(input.tonnes > 0)) return { ok: false, reason: 'no price protection wanted this month' }
  if (input.lead < MIN_STRUCTURE_LEAD) return { ok: false, reason: `lead ${input.lead} < ${MIN_STRUCTURE_LEAD}: bought physical at a fixed price` }
  if (!futuresPriced(input.line)) return { ok: false, reason: `${PROC_COMMODITIES[input.line].short} has no listed future to write an option on` }
  const band = input.bucket ? bandFor(input.policy, input.line, input.bucket) : null
  const allowed = band?.allowedInstruments ?? []
  const call = allowed.includes('call')
  const collar = allowed.includes('collar')
  if (!call && !collar) return { ok: false, reason: `the ${input.bucket ?? 'month'} band allows no call or collar` }
  return { ok: true, allowed: { lock: true, call, collar } }
}

/** The structures' pricing from a priced overlay (USD/t). PURE. */
export function pricingOf(o: PricedOverlay): StructurePricing {
  return {
    forwardUsdT: o.forward.usdT,
    callStrikeUsdT: o.strike.strikeUsdT,
    callPremiumUsdT: o.premium.usdT,
    collarCallStrikeUsdT: o.collar?.callStrike.usdT ?? null,
    collarCallPremiumUsdT: o.collar?.callPremium.usdT ?? null,
    putStrikeUsdT: o.collar?.putStrike.usdT ?? null,
    putPremiumUsdT: o.collar?.putPremium.usdT ?? null,
    sigma: o.sigma.sigma,
    T: o.years,
  }
}

/** The outlook the structures are compared under (header). PURE. */
export function outlookOf(o: PricedOverlay, forecast: Pick<ForecastSignal, 'allowed' | 'p50UsdT' | 'futuresUsdT' | 'sigmaUsdT'>): Outlook {
  const F = o.forward.usdT
  const { p50UsdT: p50, futuresUsdT: fut, sigmaUsdT: sd } = forecast
  if (forecast.allowed && p50 != null && fut != null && sd != null && p50 > 0 && fut > 0 && sd > 0) {
    return { centerUsdT: F * (p50 / fut), sigmaLog: sd / p50, source: 'model' }
  }
  return { centerUsdT: F, sigmaLog: o.sigma.sigma * Math.sqrt(Math.max(o.years, 0)), source: 'futures' }
}

export interface ComparedStructures {
  overlay: PricedOverlay
  outlook: Outlook
  candidates: StructureMetrics[]
  choice: StructureChoice
}

/** Compare the three structures on a priced overlay and pick one (chooseHedgeStructure). PURE. */
export function compareStructures(o: PricedOverlay, ctx: { rule: string; valuePct: number | null; policy: ProcPolicy; forecast: Pick<ForecastSignal, 'allowed' | 'p50UsdT' | 'futuresUsdT' | 'sigmaUsdT'>; allowed: Record<StructureKind, boolean> }): ComparedStructures {
  const outlook = outlookOf(o, ctx.forecast)
  const candidates = evaluateStructures(pricingOf(o), outlook, ctx.allowed)
  const choice = chooseHedgeStructure(candidates, {
    rule: ctx.rule,
    valuePct: ctx.valuePct == null ? null : ctx.valuePct * 100,
    restrictPct: ctx.policy.hardRules.valuePctRestrict,
    maxPremiumPct: optionsPolicy(ctx.policy).maxPremiumPct,
    forwardUsdT: o.forward.usdT,
    budgetUsdT: o.strike.strikeUsdT,
    outlook,
  })
  // A chooser must name an available structure; anything else is a lock, said.
  const picked = candidates.find((c) => c.kind === choice.pick)
  return { overlay: o, outlook, candidates, choice: picked?.available ? choice : { pick: 'lock', why: `${choice.why} — but the ${choice.pick} is not available here (${picked?.unavailable ?? 'unknown structure'}): lock` } }
}

const STRUCTURE_OF: Partial<Record<StrategyInstrument, StructureKind>> = { call: 'call', collar: 'collar' }

/** The card's hedge block: what the card finally is (an option recommend() may have fallen back from), its legs and premium for the card's tonnes. PURE. */
export function hedgeBlock(c: ComparedStructures, final: { instrument: StrategyInstrument; tonnes: number; fallbackNote: string | null }, usdPhp: number | null): RecommendationHedge {
  const o = c.overlay
  const kind: StructureKind = STRUCTURE_OF[final.instrument] ?? 'lock'
  const why = kind === c.choice.pick ? c.choice.why : `${c.choice.why}; the card is a ${kind === 'lock' ? 'lock' : kind}${final.fallbackNote ? `: ${final.fallbackNote}` : ''}`
  const call: HedgeLeg = { kind: 'call', side: 'buy', strikeQuote: o.strike.quote, strikeUsdT: o.strike.strikeUsdT, premiumQuote: o.premium.quote, premiumUsdT: o.premium.usdT, delta: o.delta }
  const legs: HedgeLeg[] =
    kind === 'call'
      ? [call]
      : kind === 'collar' && o.collar
        ? [
            { kind: 'call', side: 'buy', strikeQuote: o.collar.callStrike.quote, strikeUsdT: o.collar.callStrike.usdT, premiumQuote: o.collar.callPremium.quote, premiumUsdT: o.collar.callPremium.usdT, delta: o.collar.callDelta },
            { kind: 'put', side: 'sell', strikeQuote: o.collar.putStrike.quote, strikeUsdT: o.collar.putStrike.usdT, premiumQuote: o.collar.putPremium.quote, premiumUsdT: o.collar.putPremium.usdT, delta: o.collar.putDelta },
          ]
        : []
  const netUsdT = legs.reduce((s, l) => s + (l.side === 'buy' ? l.premiumUsdT : -l.premiumUsdT), 0)
  const premiumUsdTotal = legs.length && final.tonnes > 0 ? netUsdT * final.tonnes : null
  return {
    pick: kind,
    why,
    contract: o.contract.symbol,
    optionExpiry: o.contract.lastTrade,
    unit: o.unit,
    forwardUsdT: o.forward.usdT,
    budgetUsdT: o.strike.strikeUsdT,
    outlook: c.outlook,
    candidates: c.candidates,
    legs,
    premiumUsdTotal,
    premiumPhpTotal: premiumUsdTotal != null && usdPhp != null ? premiumUsdTotal * usdPhp : null,
    premiumPhpPerT: legs.length && usdPhp != null ? netUsdT * usdPhp : null,
    usdPhp,
    modeled: true,
  }
}
