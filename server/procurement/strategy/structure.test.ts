import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY } from '../../../shared/procurement.js'
import { optionOverlay, type PricedOverlay } from './options.js'
import { compareStructures, hedgeBlock, outlookOf, structureWanted } from './structure.js'
import { cardOptionHedges } from './service.js'
import { lotTonnes } from '../../../shared/procurement.js'

const AS_OF = '2026-11-12'
const overlay = (strikeUsdT: number): PricedOverlay => {
  const o = optionOverlay({
    commodity: 'corn',
    deliveryMonth: '2027-03',
    asOf: AS_OF,
    root: 'ZC',
    contract: { month: '2027-03', symbol: 'ZCH27', lastTrade: '2027-02-19' },
    settle: { price: 461.25, asOf: '2026-11-11', source: 'databento' },
    strike: { ok: true, strikeUsdT, contractPriceUsdT: strikeUsdT + 50, basisUsdT: 50, basisNote: 'test', origin: 'US', policyVersion: 1, budgetId: 'B', budgetSetAt: '2026-11-10T17:03:17Z' },
    sigma: { sigma: 0.25, base: 0.25, multiplier: 1, source: 'default', label: 'test vol', fallbacks: [] },
    rate: { r: 0.04, source: 'default', asOf: null, label: 'test rate', fallback: null },
    tonnes: 0,
    usdPhp: 63.65,
  })
  if (!o.priced) throw new Error(o.reason)
  return o
}
const NO_TILT = { allowed: false, p50UsdT: null, futuresUsdT: null, sigmaUsdT: null }

describe('structureWanted: which months compare a lock, a call and a collar', () => {
  const base = { line: 'corn' as const, lead: 4, rule: 'layer', tonnes: 12_000, policy: DEFAULT_POLICY, bucket: 'M3-4' as const }
  it('a protecting rule with tonnes, lead ≥ 3, a futures-priced line, a band allowing options', () => {
    expect(structureWanted(base)).toEqual({ ok: true, allowed: { lock: true, call: true, collar: true } })
    expect(structureWanted({ ...base, rule: 'covered' })).toMatchObject({ ok: false })
    expect(structureWanted({ ...base, tonnes: 0 })).toMatchObject({ ok: false })
    expect(structureWanted({ ...base, lead: 2 })).toMatchObject({ ok: false, reason: expect.stringContaining('bought physical at a fixed price') })
    expect(structureWanted({ ...base, line: 'malt' })).toMatchObject({ ok: false, reason: expect.stringContaining('no listed future') })
  })
})

describe('outlookOf', () => {
  it('risk-neutral on the forward without a promoted fan; the fan relative to its futures point applied to the forward', () => {
    const o = overlay(190)
    expect(outlookOf(o, NO_TILT)).toEqual({ centerUsdT: o.forward.usdT, sigmaLog: o.sigma.sigma * Math.sqrt(o.years), source: 'futures' })
    const fan = outlookOf(o, { allowed: true, p50UsdT: 190, futuresUsdT: 200, sigmaUsdT: 19 })
    expect(fan.source).toBe('model')
    expect(fan.centerUsdT).toBeCloseTo(o.forward.usdT * 0.95, 9)
    expect(fan.sigmaLog).toBeCloseTo(0.1, 9)
  })
})

describe('compareStructures and the hedge block', () => {
  it('picks with the chooser (today: a call on a top-up at a restrictive value) and builds the card block for what the card finally is', () => {
    const o = overlay(190)
    const c = compareStructures(o, { rule: 'wait_topup', valuePct: 0.9, policy: DEFAULT_POLICY, forecast: NO_TILT, allowed: { lock: true, call: true, collar: true } })
    expect(c.choice.pick).toBe('call')
    expect(c.candidates.map((x) => x.kind)).toEqual(['lock', 'call', 'collar'])
    const block = hedgeBlock(c, { instrument: 'call', tonnes: 12_700, fallbackNote: null }, 63.65)
    expect(block).toMatchObject({ pick: 'call', contract: 'ZCH27', optionExpiry: '2027-02-19', unit: '¢/bu', usdPhp: 63.65, modeled: true })
    expect(block.legs).toHaveLength(1)
    expect(block.premiumUsdTotal).toBeCloseTo(o.premium.usdT * 12_700, 6)
    expect(block.premiumPhpTotal).toBeCloseTo(o.premium.usdT * 12_700 * 63.65, 3)
    // recommend() fell back to the lead rule: the block says the card is a lock, and why.
    const fell = hedgeBlock(c, { instrument: 'cfr_basis_fix_futures', tonnes: 12_000, fallbackNote: 'no call: one lot does not fit within the band max' }, 63.65)
    expect(fell).toMatchObject({ pick: 'lock', legs: [], premiumUsdTotal: null, premiumPhpPerT: null })
    expect(fell.why).toContain('the card is a lock: no call: one lot does not fit')
  })

  it('a collar card carries both legs, the put sold; a chooser naming an unavailable structure is a lock, said', () => {
    const o = overlay(190)
    const c = compareStructures(o, { rule: 'layer', valuePct: 0.5, policy: DEFAULT_POLICY, forecast: NO_TILT, allowed: { lock: true, call: true, collar: true } })
    const block = hedgeBlock({ ...c, choice: { pick: 'collar', why: 'test' } }, { instrument: 'collar', tonnes: 12_700, fallbackNote: null }, 63.65)
    expect(block.legs.map((l) => [l.kind, l.side])).toEqual([
      ['call', 'buy'],
      ['put', 'sell'],
    ])
    expect(Math.abs(block.premiumPhpPerT!)).toBeLessThan(0.1) // zero-cost
    // A budget leg under the forward: the collar is capped 5 % above the forward, so it is never a lock in disguise.
    const low = overlay(170)
    expect(low.collar!.callStrike.usdT).toBeCloseTo(low.forward.usdT * 1.05, 9)
    expect(low.collar!.putStrike.usdT).toBeLessThan(low.forward.usdT)
    const banned = compareStructures(low, { rule: 'layer', valuePct: 0.5, policy: DEFAULT_POLICY, forecast: NO_TILT, allowed: { lock: true, call: true, collar: false } })
    expect(banned.candidates[2]).toMatchObject({ kind: 'collar', available: false })
    const forced = compareStructures(low, { rule: 'layer', valuePct: 0.5, policy: DEFAULT_POLICY, forecast: NO_TILT, allowed: { lock: true, call: true, collar: false } })
    expect(hedgeBlock({ ...forced, choice: { pick: 'lock', why: 'x' } }, { instrument: 'cfr_basis_fix_futures', tonnes: 1, fallbackNote: null }, 63.65).pick).toBe('lock')
  })

  it('a collar card enters the CFaR after side as its two legs (Stage 7): whole lots of its tonnes, the put sold, one structure, approved', () => {
    const o = overlay(190)
    const c = compareStructures(o, { rule: 'layer', valuePct: 0.5, policy: DEFAULT_POLICY, forecast: NO_TILT, allowed: { lock: true, call: true, collar: true } })
    const block = hedgeBlock({ ...c, choice: { pick: 'collar', why: 'test' } }, { instrument: 'collar', tonnes: 12_700, fallbackNote: null }, 63.65)
    const legs = cardOptionHedges('corn', '2027-03', 12_700, block, { root: 'ZC', contractMonth: '2027-03', priceQuote: 461.25 })
    expect(legs.map((h) => [h.instrument, h.side, h.lots, h.status, h.structureKind])).toEqual([
      ['option_call', 'buy', Math.round(12_700 / lotTonnes('ZC')), 'approved', 'collar'],
      ['option_put', 'sell', Math.round(12_700 / lotTonnes('ZC')), 'approved', 'collar'],
    ])
    expect(legs[1].strike).toBeCloseTo(block.legs[1].strikeQuote, 9)
    expect(legs.every((h) => h.linkedMonths[0].month === '2027-03' && h.structureId === legs[0].structureId)).toBe(true)
    expect(cardOptionHedges('corn', '2027-03', 10, block, { root: 'ZC', contractMonth: '2027-03', priceQuote: 461.25 })).toEqual([])
  })
})
