import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertMacro } from '../db/shared-repo.js'
import { DEFAULT_POLICY, addMonths, lotTonnes, monthRange, type Hedge, type ProcCommodityId } from '../../shared/procurement.js'
import { choleskyShrunk, mulberry32 } from '../../shared/procurement/rng.js'
import { usdPerTonne } from '../../shared/universe.js'
import {
  DEFAULT_CORR,
  DEFAULT_VOLS_ANNUAL,
  MAX_PATHS,
  RISK_FACTORS,
  defaultFactors,
  estimateFactors,
  factorOfLine,
  marginStress,
  simulateCost,
  type FactorEstimate,
  type RiskFactor,
  type RiskInput,
  type RiskLine,
  type RiskMonth,
} from './risk.js'

const AS_OF = '2026-11-08'
const AS_OF_MONTH = AS_OF.slice(0, 7)
const USDPHP = 63.143
const CORN_REF = 340 // landed USD/t

function line(commodity: ProcCommodityId, o: Partial<Omit<RiskMonth, 'month'>> & { months?: number } = {}): RiskLine {
  const { months = 12, openT = 10_000, coveredT = 0, referenceUsdT = CORN_REF, basisUsdT = 0, fxLocked = false, ...rest } = o
  return { commodity, months: monthRange(AS_OF_MONTH, months).map((month) => ({ month, openT, coveredT, referenceUsdT, basisUsdT, fxLocked, ...rest })) }
}

function input(o: Partial<RiskInput> = {}): RiskInput {
  return { asOf: AS_OF, horizonMonths: 12, lines: [line('corn')], hedges: [], fx: { usdPhp: USDPHP }, budgetPhp: null, paths: 4000, seed: 7, ...o }
}

function factors(vols: Partial<Record<RiskFactor, number>>): FactorEstimate {
  const f = defaultFactors()
  return { ...f, vols: { ...f.vols, ...vols } }
}
const ZERO_VOLS = factors(Object.fromEntries(RISK_FACTORS.map((f) => [f, 0])) as Record<RiskFactor, number>)
/** Corn risk only: every other factor still. */
const CORN_ONLY = (sigma: number) => factors({ ...ZERO_VOLS.vols, corn: sigma })
/** FX risk only. */
const FX_ONLY = factors({ ...ZERO_VOLS.vols, usdphp: DEFAULT_VOLS_ANNUAL.usdphp })

const sens = (r: ReturnType<typeof simulateCost>, label: string): number => r.sensitivities.find((s) => s.label === label)!.cfar95Php

function hedge(o: Partial<Hedge> & Pick<Hedge, 'id' | 'root' | 'lots' | 'price'>): Hedge {
  return {
    entityId: null,
    commodity: 'corn',
    instrument: 'futures',
    contractMonth: '2027-03',
    side: 'buy',
    notionalUsd: null,
    strike: null,
    premium: null,
    delta: 1,
    deltaSource: 'linear',
    tradeDate: '2026-11-06',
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
    tag: 'DEMO',
    ...o,
  }
}

/** The cost every path carries when nothing moves: Σ (open + covered) × reference × spot. */
const deterministicCost = (lines: RiskLine[]): number => lines.reduce((s, l) => s + l.months.reduce((t, m) => t + (m.openT + m.coveredT) * (m.referenceUsdT ?? 0) * USDPHP, 0), 0)

/** Five-day 99 % stress move of `deltaLots` of a root at `quote` (the engine's formula). */
const stressOf = (root: 'ZC' | 'ZW' | 'ZM', asset: 'corn' | 'wheat' | 'soymeal', deltaLots: number, quote: number): number => deltaLots * lotTonnes(root) * usdPerTonne(asset, quote)! * (DEFAULT_VOLS_ANNUAL[asset] / Math.sqrt(252)) * 2.33 * Math.sqrt(5)

describe('defaults', () => {
  it('carries the task vols and a symmetric, unit-diagonal, positive-definite correlation matrix in factor order', () => {
    expect(RISK_FACTORS).toEqual(['corn', 'wheat', 'soymeal', 'sugar', 'barley', 'basis', 'usdphp', 'audphp'])
    expect(DEFAULT_VOLS_ANNUAL).toEqual({ corn: 0.25, wheat: 0.28, soymeal: 0.28, sugar: 0.3, barley: 0.18, basis: 0.08, usdphp: 0.07, audphp: 0.09 })
    const at = (a: RiskFactor, b: RiskFactor) => DEFAULT_CORR[RISK_FACTORS.indexOf(a)][RISK_FACTORS.indexOf(b)]
    expect(DEFAULT_CORR).toHaveLength(8)
    for (let i = 0; i < 8; i++) {
      expect(DEFAULT_CORR[i][i]).toBe(1)
      for (let j = 0; j < 8; j++) expect(DEFAULT_CORR[i][j]).toBe(DEFAULT_CORR[j][i])
    }
    expect(at('corn', 'wheat')).toBe(0.6)
    expect(at('corn', 'soymeal')).toBe(0.45)
    expect(at('wheat', 'soymeal')).toBe(0.35)
    expect(at('sugar', 'corn')).toBe(0.2)
    expect(at('barley', 'wheat')).toBe(0.5)
    expect(at('usdphp', 'corn')).toBe(-0.1)
    expect(at('audphp', 'usdphp')).toBe(0.6)
    for (const f of RISK_FACTORS) if (f !== 'basis') expect(at('basis', f)).toBe(0)
    expect(choleskyShrunk(DEFAULT_CORR).shrinkage).toBe(0)
  })

  it('maps every requirement line to its price factor', () => {
    expect(factorOfLine('feed_wheat')).toBe('wheat')
    expect(factorOfLine('milling_wheat')).toBe('wheat')
    expect(factorOfLine('malt')).toBe('barley')
    expect(factorOfLine('molasses')).toBe('sugar')
    expect(factorOfLine('ethanol')).toBe('sugar')
  })
})

describe('simulateCost', () => {
  it('is deterministic: the same seed yields byte-identical JSON, another seed a close expected cost', () => {
    const a = simulateCost(input())
    const b = simulateCost(input())
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(a.seed).toBe(7)
    expect(a.paths).toBe(4000)
    expect(a.horizonMonths).toBe(12)
    expect(a.currency).toBe('PHP')
    expect(a.modeled).toBe(true)
    expect(a.empty).toBe(false)
    expect(a.inputs.factors).toEqual([...RISK_FACTORS])
    expect(a.inputs.source).toBe('default')
    const c = simulateCost(input({ seed: 8 }))
    expect(c.cfar95Php).not.toBe(a.cfar95Php)
    expect(Math.abs(c.expectedCostPhp / a.expectedCostPhp - 1)).toBeLessThan(0.02)
    expect(Math.abs(c.cfar95Php / a.cfar95Php - 1)).toBeLessThan(0.15)
  })

  it('collapses to the deterministic forward cost with zero vols: CFaR 0, every quantile the expected cost', () => {
    const lines = [line('corn', { openT: 8_000, coveredT: 2_000 }), line('soymeal', { referenceUsdT: 420, openT: 3_000 })]
    const r = simulateCost(input({ lines, factors: ZERO_VOLS }))
    const expected = deterministicCost(lines)
    expect(r.expectedCostPhp / expected).toBeCloseTo(1, 9)
    expect(r.p05Php / expected).toBeCloseTo(1, 9)
    expect(r.p50Php / expected).toBeCloseTo(1, 9)
    expect(r.p95Php / expected).toBeCloseTo(1, 9)
    expect(Math.abs(r.cfar95Php)).toBeLessThan(1e-6 * expected)
    expect(Math.abs(r.cfar95Pct)).toBeLessThan(1e-12)
    for (const s of r.sensitivities) expect(Math.abs(s.cfar95Php)).toBeLessThan(1e-6 * expected)
    expect(r.byCommodity.map((b) => b.commodity)).toEqual(['corn', 'soymeal'])
    expect(r.byCommodity[0].expectedPhp / deterministicCost([lines[0]])).toBeCloseTo(1, 9)
    expect(r.byCommodity[0].openTonnes).toBe(8_000 * 12)
    expect(r.byCommodity[1].openTonnes).toBe(3_000 * 12)
  })

  it('roughly doubles CFaR95 when the vol doubles', () => {
    const lo = simulateCost(input({ factors: CORN_ONLY(0.25) }))
    const hi = simulateCost(input({ factors: CORN_ONLY(0.5) }))
    const ratio = hi.cfar95Php / lo.cfar95Php
    expect(ratio).toBeGreaterThan(1.5)
    expect(ratio).toBeLessThan(2.5)
    expect(lo.cfar95Php).toBeGreaterThan(0)
    expect(lo.cfar95Pct).toBeCloseTo(lo.cfar95Php / lo.expectedCostPhp, 12)
  })

  it('reduces CFaR95 with covered tonnes, and the no-cover sensitivity restores the uncovered figure', () => {
    const open = simulateCost(input({ lines: [line('corn', { openT: 10_000 })] }))
    const half = simulateCost(input({ lines: [line('corn', { openT: 5_000, coveredT: 5_000 })] }))
    expect(half.cfar95Php).toBeLessThan(open.cfar95Php)
    expect(half.cfar95Php / open.cfar95Php).toBeCloseTo(0.5, 6)
    expect(sens(half, 'No cover')).toBe(open.cfar95Php)
    expect(sens(open, 'No cover')).toBe(open.cfar95Php)
    // Covered tonnes cost their locked price on every path.
    const locked = simulateCost(input({ lines: [line('corn', { openT: 0, coveredT: 5_000, coveredPhpT: 20_000 })], factors: ZERO_VOLS }))
    expect(locked.expectedCostPhp).toBeCloseTo(5_000 * 20_000 * 12, 3)
    expect(locked.cfar95Php).toBe(0)
  })

  it('carries a covered leg whose FX is still open at its USD cost × the simulated FX, so the usdphp factor and the FX sensitivities reach it', () => {
    // The default (PHP-locked) covered leg has no FX risk at all.
    const pesoLocked = simulateCost(input({ lines: [line('corn', { openT: 0, coveredT: 10_000, coveredUsdT: CORN_REF })], factors: FX_ONLY }))
    expect(pesoLocked.cfar95Php).toBe(0)
    expect(sens(pesoLocked, 'FX +10 %')).toBe(0)
    // A USD contract without a locked rate carries exactly the FX risk of the same tonnes bought open with a still price.
    const fxOpen = simulateCost(input({ lines: [line('corn', { openT: 0, coveredT: 10_000, coveredUsdT: CORN_REF, coveredFxLocked: false })], factors: FX_ONLY }))
    const openTonnes = simulateCost(input({ lines: [line('corn', { openT: 10_000 })], factors: FX_ONLY }))
    expect(fxOpen.cfar95Php).toBeGreaterThan(0)
    expect(fxOpen.cfar95Php).toBe(openTonnes.cfar95Php)
    expect(fxOpen.expectedCostPhp).toBe(openTonnes.expectedCostPhp)
    expect(sens(fxOpen, 'FX +10 %')).toBe(sens(openTonnes, 'FX +10 %'))
    expect(sens(fxOpen, 'FX +10 %')).toBeGreaterThan(fxOpen.cfar95Php)
    expect(sens(fxOpen, 'FX −10 %')).toBeLessThan(fxOpen.cfar95Php)
    // No price shock on the covered leg even with its FX open; the cost chains: coveredUsdT ← coveredPhpT / spot ← reference.
    expect(simulateCost(input({ lines: [line('corn', { openT: 0, coveredT: 10_000, coveredUsdT: CORN_REF, coveredFxLocked: false })], factors: CORN_ONLY(0.25) })).cfar95Php).toBe(0)
    const fromPhp = simulateCost(input({ lines: [line('corn', { months: 1, openT: 0, coveredT: 1_000, coveredPhpT: 21_000, coveredFxLocked: false })], factors: ZERO_VOLS }))
    expect(fromPhp.expectedCostPhp).toBeCloseTo(1_000 * 21_000, 3)
    const fromRef = simulateCost(input({ lines: [line('corn', { months: 1, openT: 0, coveredT: 1_000, coveredFxLocked: false })], factors: ZERO_VOLS }))
    expect(fromRef.expectedCostPhp).toBeCloseTo(1_000 * CORN_REF * USDPHP, 3)
    const fromUsd = simulateCost(input({ lines: [line('corn', { months: 1, openT: 0, coveredT: 1_000, coveredUsdT: 300 })], factors: ZERO_VOLS }))
    expect(fromUsd.expectedCostPhp).toBeCloseTo(1_000 * 300 * USDPHP, 3)
  })

  it('leaves months with a locked FX leg immune to the FX sensitivities and to FX vol', () => {
    const unlocked = simulateCost(input({ lines: [line('corn', { fxLocked: false })] }))
    const locked = simulateCost(input({ lines: [line('corn', { fxLocked: true })] }))
    expect(sens(locked, 'FX +10 %')).toBe(locked.cfar95Php)
    expect(sens(locked, 'FX −10 %')).toBe(locked.cfar95Php)
    expect(sens(unlocked, 'FX +10 %')).toBeGreaterThan(unlocked.cfar95Php)
    expect(sens(unlocked, 'FX −10 %')).toBeLessThan(unlocked.cfar95Php)
    expect(locked.cfar95Php).toBeLessThan(unlocked.cfar95Php)
    // Strong form: the locked line at the DEFAULT FX vol equals the unlocked line with the FX vol switched off (same draws, same Cholesky factor).
    const noFxVol = simulateCost(input({ lines: [line('corn', { fxLocked: false })], factors: factors({ usdphp: 0 }) }))
    expect(locked.cfar95Php).toBe(noFxVol.cfar95Php)
    expect(locked.expectedCostPhp).toBe(noFxVol.expectedCostPhp)
  })

  it('reports earnings-at-risk only with a counted derivative book, linear in lots', () => {
    expect(simulateCost(input()).earningsAtRisk).toBeNull()
    const draft = hedge({ id: 'H0', root: 'ZC', lots: 10, price: 455, status: 'draft' })
    expect(simulateCost(input({ hedges: [draft] })).earningsAtRisk).toBeNull()
    const one = simulateCost(input({ hedges: [hedge({ id: 'H1', root: 'ZC', lots: 10, price: 455 })] }))
    const two = simulateCost(input({ hedges: [hedge({ id: 'H1', root: 'ZC', lots: 20, price: 455 })] }))
    expect(one.earningsAtRisk).not.toBeNull()
    expect(one.earningsAtRisk!.quarterlyMtmSwing95Php).toBeGreaterThan(0)
    expect(one.earningsAtRisk!.derivativeNotionalUsd).toBeCloseTo(10 * lotTonnes('ZC') * usdPerTonne('corn', 455)!, 6)
    expect(two.earningsAtRisk!.quarterlyMtmSwing95Php / one.earningsAtRisk!.quarterlyMtmSwing95Php).toBeCloseTo(2, 9)
    expect(two.earningsAtRisk!.derivativeNotionalUsd).toBeCloseTo(2 * one.earningsAtRisk!.derivativeNotionalUsd, 6)
    // The book does not change the cost distribution itself.
    expect(one.cfar95Php).toBe(simulateCost(input()).cfar95Php)
    // An FX leg adds its notional and moves with the peso factor.
    const fxLeg = hedge({ id: 'FX1', root: 'USDPHP', instrument: 'fx_forward', lots: 1, price: 63.5, notionalUsd: 5_000_000, commodity: 'corn' })
    const withFx = simulateCost(input({ hedges: [hedge({ id: 'H1', root: 'ZC', lots: 10, price: 455 }), fxLeg] }))
    expect(withFx.earningsAtRisk!.derivativeNotionalUsd).toBeCloseTo(one.earningsAtRisk!.derivativeNotionalUsd + 5_000_000, 6)
    expect(withFx.earningsAtRisk!.quarterlyMtmSwing95Php).not.toBe(one.earningsAtRisk!.quarterlyMtmSwing95Php)
    const stillFx = simulateCost(input({ hedges: [fxLeg], factors: factors({ usdphp: 0 }) }))
    expect(stillFx.earningsAtRisk!.quarterlyMtmSwing95Php).toBe(0)
  })

  it('anchors the earnings-at-risk at the given marks, falling back to the trade price and saying so', () => {
    const at400 = hedge({ id: 'H1', root: 'ZC', lots: 10, price: 400 })
    const at480 = hedge({ id: 'H1', root: 'ZC', lots: 10, price: 480 })
    const marks = { ZC: 455 }
    const a = simulateCost(input({ hedges: [at400], marks }))
    const b = simulateCost(input({ hedges: [at480], marks }))
    expect(a.earningsAtRisk!.quarterlyMtmSwing95Php).toBe(b.earningsAtRisk!.quarterlyMtmSwing95Php)
    expect(a.earningsAtRisk!.derivativeNotionalUsd).toBeCloseTo(10 * lotTonnes('ZC') * usdPerTonne('corn', 455)!, 6)
    expect(a.earningsAtRisk!.note).toContain("today's marks (ZC)")
    expect(a.earningsAtRisk!.note).not.toContain('trade price')
    // Without a mark the number scales with the historical entry price, and the note names the fallback.
    const c = simulateCost(input({ hedges: [at400] }))
    const d = simulateCost(input({ hedges: [at480] }))
    expect(d.earningsAtRisk!.quarterlyMtmSwing95Php / c.earningsAtRisk!.quarterlyMtmSwing95Php).toBeCloseTo(1.2, 9)
    expect(c.earningsAtRisk!.note).toContain('trade prices of the ZC hedges (no mark given)')
    // A mark for one root only: the other root is named as the fallback; marks.USDPHP is never read.
    const mixed = simulateCost(input({ hedges: [at400, hedge({ id: 'H2', root: 'ZM', lots: 5, price: 310, commodity: 'soymeal' })], marks: { ZC: 455, USDPHP: 1 } }))
    expect(mixed.earningsAtRisk!.note).toContain("today's marks (ZC) and the trade prices of the ZM hedges (no mark given)")
    expect(() => simulateCost(input({ hedges: [at400], marks: { ZC: 0 } }))).toThrow(/marks\.ZC/)
    expect(() => simulateCost(input({ hedges: [at400], marks: { ZC: Number.NaN } }))).toThrow(/marks\.ZC/)
  })

  it('leaves hedge-accounted hedges out of the earnings-at-risk (OCI, not P&L) while the margin stress still counts them', () => {
    const plain = hedge({ id: 'H1', root: 'ZC', lots: 10, price: 455 })
    const designated = hedge({ id: 'H2', root: 'ZC', lots: 10, price: 455, hedgeAccounted: true })
    expect(simulateCost(input({ hedges: [designated] })).earningsAtRisk).toBeNull()
    const alone = simulateCost(input({ hedges: [plain] }))
    const both = simulateCost(input({ hedges: [plain, designated] }))
    expect(both.earningsAtRisk!.quarterlyMtmSwing95Php).toBe(alone.earningsAtRisk!.quarterlyMtmSwing95Php)
    expect(both.earningsAtRisk!.derivativeNotionalUsd).toBe(alone.earningsAtRisk!.derivativeNotionalUsd)
    expect(both.earningsAtRisk!.note).toContain('1 hedge-accounted (designated) hedge(s) excluded')
    expect(alone.earningsAtRisk!.note).not.toContain('designated')
    expect(marginStress([plain, designated], DEFAULT_POLICY, { usdPhp: USDPHP }).byRoot[0].lots).toBe(20)
  })

  it('answers budget-at-risk only with a budget, as a share of paths in [0, 1]', () => {
    expect(simulateCost(input()).budgetAtRisk).toBeNull()
    const base = simulateCost(input())
    const atExpected = simulateCost(input({ budgetPhp: base.expectedCostPhp }))
    expect(atExpected.budgetPhp).toBe(base.expectedCostPhp)
    expect(atExpected.budgetAtRisk).toBeGreaterThan(0.3)
    expect(atExpected.budgetAtRisk).toBeLessThan(0.6)
    expect(simulateCost(input({ budgetPhp: base.p95Php * 3 })).budgetAtRisk).toBe(0)
    expect(simulateCost(input({ budgetPhp: 1 })).budgetAtRisk).toBe(1)
    expect(simulateCost(input({ budgetPhp: base.p95Php })).budgetAtRisk).toBeCloseTo(0.05, 2)
  })

  it('leaves out tonnes without a price and names the fix, never pricing them at 0', () => {
    const corn = line('corn', { months: 3 })
    corn.months[1].referenceUsdT = null
    const malt = line('malt', { months: 2, referenceUsdT: null, openT: 500 })
    const ethanol = line('ethanol', { months: 1, referenceUsdT: null, openT: 100 })
    const empty = line('sugar', { months: 1, referenceUsdT: null, openT: 0, coveredT: 0 })
    const r = simulateCost(input({ lines: [corn, malt, ethanol, empty], factors: ZERO_VOLS }))
    expect(r.expectedCostPhp / (2 * 10_000 * CORN_REF * USDPHP)).toBeCloseTo(1, 9)
    expect(r.missing.map((g) => `${g.commodity} ${g.month}`)).toEqual(['corn 2026-12', 'malt 2026-11', 'malt 2026-12', 'ethanol 2026-11'])
    expect(r.missing[0].note).toContain('(10000 t left out): run npm run data:yahoo')
    expect(r.missing[1].note).toContain('macro:refresh')
    expect(r.missing[3].note).toContain('empty state')
    expect(r.note).toContain('Excluded 4 line-month(s)')
    expect(r.note).toContain('corn 2026-12')
    expect(r.empty).toBe(false)
    expect(r.byCommodity.map((b) => [b.commodity, b.openTonnes])).toEqual([
      ['corn', 20_000],
      ['malt', 0],
      ['ethanol', 0],
      ['sugar', 0],
    ])
    // Covered tonnes with a locked cost survive a missing reference; open tonnes of the same month do not, and only they are reported.
    const lockedOnly = line('corn', { months: 1, referenceUsdT: null, openT: 0, coveredT: 1_000, coveredPhpT: 21_000 })
    expect(simulateCost(input({ lines: [lockedOnly], factors: ZERO_VOLS })).expectedCostPhp).toBeCloseTo(21_000_000, 3)
    const split = simulateCost(input({ lines: [line('corn', { months: 1, referenceUsdT: null, openT: 5_000, coveredT: 2_000, coveredPhpT: 21_000 })], factors: ZERO_VOLS }))
    expect(split.expectedCostPhp).toBeCloseTo(2_000 * 21_000, 3)
    expect(split.missing).toHaveLength(1)
    expect(split.missing[0].note).toContain('(5000 t left out)')
    expect(split.byCommodity[0].openTonnes).toBe(0)
  })

  it('keeps a covered month without a reference at its locked cost inside the "No cover" sensitivity', () => {
    const months = monthRange(AS_OF_MONTH, 4).map((month): RiskMonth => ({ month, openT: 0, coveredT: 1_000, referenceUsdT: null, basisUsdT: 50, fxLocked: false, coveredPhpT: 21_000 }))
    const basisOnly = factors({ ...ZERO_VOLS.vols, basis: 0.3 })
    const r = simulateCost(input({ lines: [{ commodity: 'corn', months }], factors: basisOnly }))
    expect(r.cfar95Php).toBe(0)
    expect(sens(r, 'No cover')).toBe(0)
    expect(r.missing).toEqual([])
    expect(r.expectedCostPhp).toBeCloseTo(4 * 1_000 * 21_000, 3)
    // With a reference the covered tonnes ARE re-priced at market by that sensitivity.
    const priced = simulateCost(input({ lines: [line('corn', { months: 4, openT: 0, coveredT: 1_000, coveredPhpT: 21_000 })], factors: CORN_ONLY(0.25) }))
    expect(priced.cfar95Php).toBe(0)
    expect(sens(priced, 'No cover')).toBeGreaterThan(0)
  })

  it('rejects basis and fixed legs above the reference instead of inverting the price shock', () => {
    expect(() => simulateCost(input({ lines: [line('corn', { basisUsdT: 50, fixedUsdT: 300 })] }))).toThrow(/corn 2026-11: basis \+ fixed legs \(350\) exceed the reference \(340\)/)
    expect(() => simulateCost(input({ lines: [line('corn', { basisUsdT: 341 })] }))).toThrow(/exceed the reference/)
    // Exactly the reference is allowed: no price-linked part, no price risk.
    const flat = simulateCost(input({ lines: [line('corn', { basisUsdT: 40, fixedUsdT: 300 })], factors: CORN_ONLY(0.25) }))
    expect(flat.cfar95Php).toBe(0)
    // Adding open exposure never lowers the group CFaR.
    const one = simulateCost(input({ lines: [line('corn')], factors: CORN_ONLY(0.25) }))
    const two = simulateCost(input({ lines: [line('corn'), line('corn', { basisUsdT: 50, fixedUsdT: 100 })], factors: CORN_ONLY(0.25) }))
    expect(two.cfar95Php).toBeGreaterThan(one.cfar95Php)
  })

  it('clamps paths and the horizon and ignores months outside it', () => {
    const short = input({ lines: [line('corn', { months: 2 })], horizonMonths: 1 })
    expect(simulateCost({ ...short, paths: 80_000 }).paths).toBe(MAX_PATHS)
    expect(simulateCost({ ...short, paths: 10 }).paths).toBe(100)
    expect(simulateCost(input({ horizonMonths: 30 })).horizonMonths).toBe(24)
    const past = line('corn', { months: 1 })
    past.months[0].month = addMonths(AS_OF_MONTH, -1)
    const beyond = line('corn', { months: 1 })
    beyond.months[0].month = addMonths(AS_OF_MONTH, 13)
    const r = simulateCost(input({ lines: [past, beyond, line('corn', { months: 13 })], factors: ZERO_VOLS }))
    expect(r.byCommodity[0].openTonnes).toBe(13 * 10_000)
    expect(r.expectedCostPhp / (13 * 10_000 * CORN_REF * USDPHP)).toBeCloseTo(1, 9)
  })

  it('applies the basis additively around its level and keeps the fixed legs still', () => {
    // With only basis vol, a line without basis has no risk; one with basis has some.
    const basisOnly = factors({ ...ZERO_VOLS.vols, basis: 0.3 })
    expect(simulateCost(input({ lines: [line('corn', { basisUsdT: 0 })], factors: basisOnly })).cfar95Php).toBe(0)
    expect(simulateCost(input({ lines: [line('corn', { basisUsdT: 50 })], factors: basisOnly })).cfar95Php).toBeGreaterThan(0)
    // Naming the fixed legs removes them from the price shock.
    const all = simulateCost(input({ lines: [line('corn')], factors: CORN_ONLY(0.25) }))
    const fixed = simulateCost(input({ lines: [line('corn', { fixedUsdT: 100 })], factors: CORN_ONLY(0.25) }))
    expect(Math.abs(fixed.expectedCostPhp / all.expectedCostPhp - 1)).toBeLessThan(0.01)
    expect(fixed.cfar95Php / all.cfar95Php).toBeCloseTo((CORN_REF - 100) / CORN_REF, 6)
  })

  it('rejects a bad as-of date, a malformed month, a non-positive FX rate and non-finite tonnes', () => {
    expect(() => simulateCost(input({ asOf: '2026-11-08T00:00:00Z' }))).toThrow(/asOf/)
    expect(() => simulateCost(input({ asOf: '2026-13-08' }))).toThrow(/asOf/)
    expect(() => simulateCost(input({ fx: { usdPhp: 0 } }))).toThrow(/usdPhp/)
    const bad = line('corn', { months: 1 })
    bad.months[0].openT = Number.NaN
    expect(() => simulateCost(input({ lines: [bad] }))).toThrow(/openT/)
    const malformed = line('corn', { months: 1 })
    malformed.months[0].month = '2027-03-01'
    expect(() => simulateCost(input({ lines: [malformed] }))).toThrow(/month/)
  })

  it('rejects non-finite scalars, reports the seed as mulberry32 takes it and throws on a corrupt lots row', () => {
    expect(() => simulateCost(input({ horizonMonths: Number.NaN }))).toThrow(/horizonMonths/)
    expect(() => simulateCost(input({ horizonMonths: Number.POSITIVE_INFINITY }))).toThrow(/horizonMonths/)
    expect(() => simulateCost(input({ paths: Number.NaN }))).toThrow(/paths/)
    expect(() => simulateCost(input({ seed: Number.NaN }))).toThrow(/seed/)
    const fractional = simulateCost(input({ seed: 1.5 }))
    expect(fractional.seed).toBe(1)
    expect(JSON.stringify(fractional)).toBe(JSON.stringify(simulateCost(input({ seed: 1 }))))
    expect(simulateCost(input({ seed: -1 })).seed).toBe(4294967295)
    const nanLots = hedge({ id: 'H1', root: 'ZC', lots: Number.NaN, price: 455 })
    expect(() => simulateCost(input({ hedges: [nanLots] }))).toThrow(/hedge H1 lots/)
    expect(() => simulateCost(input({ hedges: [hedge({ id: 'H1', root: 'ZC', lots: -3, price: 455 })] }))).toThrow(/hedge H1 lots/)
    expect(() => marginStress([nanLots], DEFAULT_POLICY, { usdPhp: USDPHP })).toThrow(/hedge H1 lots/)
    // A row outside the counted statuses is never validated, a zero-lot row carries nothing.
    expect(simulateCost(input({ hedges: [{ ...nanLots, status: 'draft' }] })).earningsAtRisk).toBeNull()
    expect(simulateCost(input({ hedges: [hedge({ id: 'H1', root: 'ZC', lots: 0, price: 455 })] })).earningsAtRisk).toBeNull()
  })

  it('reports an empty book as an explicit empty state, with the derivative book still marked', () => {
    const nothing = simulateCost(input({ lines: [] }))
    expect(nothing.empty).toBe(true)
    expect(nothing.note.startsWith('Nothing to simulate: no priced open or covered tonnes inside the horizon. ')).toBe(true)
    expect(nothing.expectedCostPhp).toBe(0)
    expect(nothing.cfar95Php).toBe(0)
    expect(nothing.cfar95Pct).toBe(0)
    expect(nothing.byCommodity).toEqual([])
    expect(nothing.earningsAtRisk).toBeNull()
    // Every month left out for want of a price is the same empty state, with the gaps named.
    const unpriced = simulateCost(input({ lines: [line('corn', { months: 2, referenceUsdT: null })] }))
    expect(unpriced.empty).toBe(true)
    expect(unpriced.note).toContain('Nothing to simulate')
    expect(unpriced.note).toContain('Excluded 2 line-month(s)')
    expect(unpriced.byCommodity).toEqual([{ commodity: 'corn', expectedPhp: 0, cfar95Php: 0, openTonnes: 0 }])
    // Hedges still run their earnings-at-risk on the same paths.
    const booked = simulateCost(input({ lines: [], hedges: [hedge({ id: 'H1', root: 'ZC', lots: 10, price: 455 })] }))
    expect(booked.empty).toBe(true)
    expect(booked.earningsAtRisk!.quarterlyMtmSwing95Php).toBeGreaterThan(0)
    expect(booked.note).toContain("(the derivative book's earnings-at-risk still runs)")
    expect(simulateCost(input()).note.startsWith('Modeled:')).toBe(true)
  })

  it('runs 10,000 paths × 24 months × 8 lines with a derivative book within the 10 s budget (≈0.5 s here), sensitivities included', () => {
    const lines: RiskLine[] = [
      line('corn', { months: 25, openT: 60_000, coveredT: 20_000, basisUsdT: 50 }),
      line('feed_wheat', { months: 25, openT: 20_000, referenceUsdT: 300, basisUsdT: 25 }),
      line('milling_wheat', { months: 25, openT: 30_000, referenceUsdT: 330, basisUsdT: 85, fxLocked: true }),
      line('soymeal', { months: 25, openT: 40_000, referenceUsdT: 420, basisUsdT: 25 }),
      line('malt', { months: 25, openT: 5_000, referenceUsdT: 650 }),
      line('sugar', { months: 25, openT: 15_000, referenceUsdT: 900 }),
      line('molasses', { months: 25, openT: 8_000, referenceUsdT: 250 }),
      line('ethanol', { months: 25, openT: 2_000, referenceUsdT: null }),
    ]
    const hedges = [
      hedge({ id: 'H1', root: 'ZC', lots: 200, price: 455 }),
      hedge({ id: 'H2', root: 'ZW', lots: 50, price: 560, side: 'sell', commodity: 'feed_wheat' }),
      hedge({ id: 'H3', root: 'ZM', lots: 100, price: 310, commodity: 'soymeal' }),
      hedge({ id: 'H4', root: 'USDPHP', instrument: 'fx_forward', lots: 1, price: 63.5, notionalUsd: 20_000_000 }),
    ]
    const t0 = performance.now()
    const r = simulateCost(input({ lines, hedges, horizonMonths: 24, paths: 10_000, budgetPhp: 1e11, marks: { ZC: 455, ZW: 560, ZM: 310 } }))
    const ms = performance.now() - t0
    expect(ms).toBeLessThan(10_000)
    expect(r.paths).toBe(10_000)
    expect(r.horizonMonths).toBe(24)
    expect(r.byCommodity).toHaveLength(8)
    expect(r.missing).toHaveLength(25)
    expect(r.earningsAtRisk).not.toBeNull()
    expect(r.sensitivities).toHaveLength(5)
    expect(r.cfar95Php).toBeGreaterThan(0)
    expect(sens(r, 'Vols × 1.5')).toBeGreaterThan(r.cfar95Php)
    expect(sens(r, 'Factors independent (corr → identity)')).toBeLessThan(r.cfar95Php)
    expect(sens(r, 'No cover')).toBeGreaterThan(r.cfar95Php)
  })
})

// ---------------------------------------------------------------------------
// estimateFactors (reads prices_daily / macro_series)
// ---------------------------------------------------------------------------

const FIRST_MONTH = '2023-01'
const LEVEL_MONTHS = monthRange(FIRST_MONTH, 46) // 2023-01 … 2026-10: every complete month before the as-of month

/** Month-end closes of a seeded pseudo-random walk (annual vol ≈ `sigma`) over `count` months from `firstMonth`. */
function walkCloses(seed: number, sigma: number, firstMonth: string, count: number, start = 450): { month: string; close: number }[] {
  const r = mulberry32(seed)
  let level = start
  return monthRange(firstMonth, count).map((month) => {
    level *= Math.exp((sigma / Math.sqrt(12)) * (r() * 2 - 1) * Math.sqrt(3))
    return { month, close: level }
  })
}
const closes = (seed: number, sigma: number, start = 450) => walkCloses(seed, sigma, FIRST_MONTH, LEVEL_MONTHS.length, start)

function seedDaily(symbol: string, source: 'yahoo' | 'fred' | 'databento', series: { month: string; close: number }[]): void {
  upsertDailyBars(series.map((p) => ({ symbol, date: `${p.month}-28`, close: p.close, source })))
}

/** Sample annualised vol of the monthly log changes in the last `window` months before the as-of month, as the engine defines them. */
function sampleVol(series: { month: string; close: number }[], window: number): number {
  const byMonth = new Map(series.map((p) => [p.month, p.close]))
  const r = monthRange(addMonths(AS_OF_MONTH, -window), window)
    .filter((m) => byMonth.has(m) && byMonth.has(addMonths(m, -1)))
    .map((m) => Math.log(byMonth.get(m)! / byMonth.get(addMonths(m, -1))!))
  const mean = r.reduce((s, x) => s + x, 0) / r.length
  return Math.sqrt((r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1)) * 12)
}

describe('simulateCost: options at their payoff (options program Stage 7)', () => {
  // Mar-27 corn, 12,700 t (100 lots), the reference all price-linked and equal to the ZC mark: the month's cost is the market's.
  const Q = 450
  const REF = usdPerTonne('corn', Q)!
  const T = 100 * lotTonnes('ZC')
  const one = (coveredT: number, openT: number): RiskLine => ({ commodity: 'corn', months: [{ month: '2027-03', openT, coveredT, referenceUsdT: REF, basisUsdT: 0, fxLocked: true }] })
  const call = (o: Partial<Hedge> = {}) => hedge({ id: 'H-CALL', root: 'ZC', lots: 100, price: Q, instrument: 'option_call', strike: 470, premium: 15, delta: 0.4, deltaSource: 'black76', ...o })
  const base = { lines: [one(0.4 * T, 0.6 * T)], marks: { ZC: Q }, factors: CORN_ONLY(0.3), paths: 6000 }

  it('a bought call caps the month at strike + premium on every path, where the ladder’s delta counted a 40 % lock', () => {
    const capped = simulateCost(input({ ...base, hedges: [call()] }))
    const capPhp = T * usdPerTonne('corn', 470 + 15)! * USDPHP
    expect(capped.p95Php).toBeLessThanOrEqual(capPhp * (1 + 1e-9))
    expect(capped.note).toContain('1 option leg-month at their payoff on each path')
    // The linear reading of the same book (40 % locked at today's price, 60 % open) has no cap: its tail runs above it.
    const linear = simulateCost(input({ ...base, hedges: [] }))
    expect(linear.p95Php).toBeGreaterThan(capPhp)
    // The option is not free: on the average path the call costs about its premium (fair σ ≠ simulated σ, so roughly).
    expect(capped.expectedCostPhp).toBeGreaterThan(linear.expectedCostPhp * 0.97)
  })

  it('the leg is priced off its own contract’s settle (optionForwardQuote), not the root’s front mark', () => {
    const capPhp = T * usdPerTonne('corn', 470 + 15)! * USDPHP
    // A front mark 40 ¢ under the option's own contract: with the contract's own price the cap holds on every path.
    const own = simulateCost(input({ ...base, marks: { ZC: Q - 40 }, optionForwardQuote: () => Q, hedges: [call()] }))
    expect(own.p95Php).toBeLessThanOrEqual(capPhp * (1 + 1e-9))
    // Read off the front mark instead, the payoff starts 40 ¢ low and the cap leaks.
    const front = simulateCost(input({ ...base, marks: { ZC: Q - 40 }, hedges: [call()] }))
    expect(front.p95Php).toBeGreaterThan(own.p95Php)
  })

  it('a collar’s sold put costs its payoff below the floor: the month never falls under floor + net premium', () => {
    const collar = [call({ id: 'H-C', strike: 480, premium: 10, structureId: 'ST', structureKind: 'collar' }), call({ id: 'H-P', instrument: 'option_put', side: 'sell', strike: 420, premium: 10, delta: -0.35, structureId: 'ST', structureKind: 'collar' })]
    const r = simulateCost(input({ ...base, lines: [one(0.75 * T, 0.25 * T)], hedges: collar }))
    expect(r.p05Php).toBeGreaterThanOrEqual(T * usdPerTonne('corn', 420)! * USDPHP * (1 - 1e-9))
    expect(r.p95Php).toBeLessThanOrEqual(T * usdPerTonne('corn', 480)! * USDPHP * (1 + 1e-9))
  })

  it('"no cover" buys every tonne at market without the options; a month outside the horizon or without a price is left alone', () => {
    const r = simulateCost(input({ ...base, hedges: [call()] }))
    const none = simulateCost(input({ ...base, hedges: [] }))
    expect(sens(r, 'No cover')).toBeCloseTo(sens(none, 'No cover'), 6)
    const unpriced = simulateCost(input({ ...base, lines: [{ commodity: 'corn', months: [{ month: '2027-03', openT: 0.6 * T, coveredT: 0.4 * T, referenceUsdT: null, basisUsdT: 0, fxLocked: true }] }], hedges: [call()] }))
    expect(unpriced.note).not.toContain('option leg-month')
  })
})

describe('estimateFactors', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('returns the defaults on an empty store', () => {
    const f = estimateFactors(AS_OF)
    expect(f.source).toBe('default')
    expect(f.n).toBe(0)
    expect(f.estimated).toEqual([])
    expect(f.series).toEqual({})
    expect(f.vols).toEqual(DEFAULT_VOLS_ANNUAL)
    expect(f.corr).toEqual(DEFAULT_CORR)
    expect(f.windowMonths).toBe(36)
    expect(f.pdShrinkage).toBe(0)
    expect(() => estimateFactors('2026-11')).toThrow(/asOf/)
  })

  it('estimates one factor once it has 24 monthly points (mixed), shrunk half-way toward the default below 60', () => {
    const corn = closes(1, 0.4)
    seedDaily('ZC=F', 'yahoo', corn)
    const f = estimateFactors(AS_OF)
    expect(f.source).toBe('mixed')
    expect(f.estimated).toEqual(['corn'])
    expect(f.series).toEqual({ corn: 'ZC=F (yahoo)' })
    expect(f.n).toBe(36)
    expect(f.vols.corn).toBeCloseTo(0.5 * sampleVol(corn, 36) + 0.5 * DEFAULT_VOLS_ANNUAL.corn, 10)
    expect(f.vols.wheat).toBe(DEFAULT_VOLS_ANNUAL.wheat)
    expect(f.corr).toEqual(DEFAULT_CORR)
    // A series too short for the gate keeps its default and is not counted.
    seedDaily('ZW=F', 'yahoo', closes(2, 0.3).slice(-20))
    const g = estimateFactors(AS_OF)
    expect(g.estimated).toEqual(['corn'])
    expect(g.vols.wheat).toBe(DEFAULT_VOLS_ANNUAL.wheat)
    // The window is honoured.
    const h = estimateFactors(AS_OF, 44)
    expect(h.n).toBe(44)
    expect(h.windowMonths).toBe(44)
    expect(h.vols.corn).toBeCloseTo(0.5 * sampleVol(corn, 44) + 0.5 * DEFAULT_VOLS_ANNUAL.corn, 10)
  })

  it('falls back to the Databento continuous front when the Yahoo front is missing or too short, Yahoo first otherwise', () => {
    const corn = closes(1, 0.4)
    seedDaily('ZC.c.0', 'databento', corn)
    const f = estimateFactors(AS_OF)
    expect(f.source).toBe('mixed')
    expect(f.estimated).toEqual(['corn'])
    expect(f.series).toEqual({ corn: 'ZC.c.0 (databento)' })
    expect(f.vols.corn).toBeCloseTo(0.5 * sampleVol(corn, 36) + 0.5 * DEFAULT_VOLS_ANNUAL.corn, 10)
    // A Yahoo front below the gate does not block the fallback.
    seedDaily('ZC=F', 'yahoo', closes(2, 0.3).slice(-10))
    expect(estimateFactors(AS_OF).series).toEqual({ corn: 'ZC.c.0 (databento)' })
    // A full Yahoo front wins, as in prices.ts.
    const yahoo = closes(3, 0.2)
    seedDaily('ZC=F', 'yahoo', yahoo)
    const g = estimateFactors(AS_OF)
    expect(g.series).toEqual({ corn: 'ZC=F (yahoo)' })
    expect(g.vols.corn).toBeCloseTo(0.5 * sampleVol(yahoo, 36) + 0.5 * DEFAULT_VOLS_ANNUAL.corn, 10)
    // The series feeding the estimate is named in the simulation note.
    expect(simulateCost(input({ factors: g })).note).toContain('corn from ZC=F (yahoo)')
  })

  it('shrinks only a quarter of the way once 60 observations exist', () => {
    const long = walkCloses(8, 0.4, '2021-01', 70) // 2021-01 … 2026-10
    seedDaily('ZC=F', 'yahoo', long)
    const f = estimateFactors(AS_OF, 72)
    expect(f.n).toBe(69)
    expect(f.estimated).toEqual(['corn'])
    expect(f.vols.corn).toBeCloseTo(0.75 * sampleVol(long, 72) + 0.25 * DEFAULT_VOLS_ANNUAL.corn, 10)
  })

  it('estimates every factor with a series (estimated), uses the barley cash series from macro_series and shrinks sample correlations', () => {
    const corn = closes(1, 0.4)
    seedDaily('ZC=F', 'yahoo', corn)
    seedDaily('ZW=F', 'yahoo', corn) // identical path: sample correlation 1 → 0.5 × 1 + 0.5 × 0.6
    seedDaily('ZM=F', 'yahoo', closes(3, 0.3, 310))
    seedDaily('SB=F', 'yahoo', closes(4, 0.35, 18))
    seedDaily('PHP=X', 'yahoo', closes(5, 0.06, 58))
    seedDaily('AUDPHP=X', 'yahoo', closes(6, 0.1, 38))
    upsertMacro(closes(7, 0.2, 230).map((p) => ({ seriesId: 'PBARLUSDM', date: `${p.month}-01`, value: p.close, source: 'fred' })))
    const f = estimateFactors(AS_OF)
    expect(f.source).toBe('estimated')
    expect(f.estimated).toEqual(['corn', 'wheat', 'soymeal', 'sugar', 'barley', 'usdphp', 'audphp'])
    expect(f.series.barley).toBe('PBARLUSDM (macro_series)')
    expect(f.series.usdphp).toBe('PHP=X (yahoo)')
    expect(f.n).toBe(36)
    const at = (a: RiskFactor, b: RiskFactor) => f.corr[RISK_FACTORS.indexOf(a)][RISK_FACTORS.indexOf(b)]
    expect(at('corn', 'wheat')).toBeCloseTo(0.8, 10)
    expect(at('wheat', 'corn')).toBeCloseTo(0.8, 10)
    expect(at('basis', 'corn')).toBe(0)
    expect(f.vols.basis).toBe(DEFAULT_VOLS_ANNUAL.basis)
    expect(f.vols.barley).not.toBe(DEFAULT_VOLS_ANNUAL.barley)
    expect(choleskyShrunk(f.corr).shrinkage).toBe(0)
    // The estimate feeds the simulation and is echoed in its inputs.
    const r = simulateCost(input({ factors: f }))
    expect(r.inputs.source).toBe('estimated')
    expect(r.inputs.vols.corn).toBe(f.vols.corn)
    expect(r.inputs.corr).toEqual(f.corr)
    expect(r.note).toContain('estimated vols and correlations')
  })
})

// ---------------------------------------------------------------------------
// marginStress
// ---------------------------------------------------------------------------

describe('marginStress', () => {
  const book = [
    hedge({ id: 'H1', root: 'ZC', lots: 10, price: 455 }),
    hedge({ id: 'H2', root: 'ZC', lots: 2, price: 460, side: 'sell' }),
    hedge({ id: 'H3', root: 'ZW', lots: 4, price: 560, commodity: 'feed_wheat' }),
    hedge({ id: 'H4', root: 'USDPHP', instrument: 'fx_forward', lots: 1, price: 63.5, notionalUsd: 5_000_000 }),
    hedge({ id: 'H5', root: 'ZM', lots: 7, price: 310, status: 'closed', commodity: 'soymeal' }),
  ]

  it('nets futures lots per root, prices the five-day 99 % move at the default vol and excludes OTC legs', () => {
    const s = marginStress(book, DEFAULT_POLICY, { usdPhp: USDPHP })
    expect(s.byRoot.map((r) => r.root)).toEqual(['ZC', 'ZW'])
    const zc = s.byRoot[0]
    expect(zc.lots).toBe(8)
    expect(zc.deltaLots).toBe(8)
    expect(zc.initialUsd).toBe(8 * DEFAULT_POLICY.margins.ZC!.initialUsdPerLot)
    const avgPrice = (10 * 455 + 2 * 460) / 12
    expect(zc.stressUsd).toBeCloseTo(stressOf('ZC', 'corn', 8, avgPrice), 6)
    const zw = s.byRoot[1]
    expect(zw.lots).toBe(4)
    expect(zw.stressUsd).toBeCloseTo(stressOf('ZW', 'wheat', 4, 560), 6)
    expect(s.totalUsd).toBeCloseTo(zc.initialUsd! + zc.stressUsd + zw.initialUsd! + zw.stressUsd, 6)
    expect(s.totalPhp).toBeCloseTo(s.totalUsd * USDPHP, 6)
    expect(s.facilityShare).toBeNull()
    expect(s.breach).toBeNull()
    expect(s.modeled).toBe(true)
    expect(s.note).toContain('1 OTC leg(s) excluded (fx_forward)')
  })

  it('charges no margin on bought options, full margin on written ones, nets the stress by delta and treats swaps as OTC', () => {
    const call = hedge({ id: 'C1', root: 'ZW', instrument: 'option_call', lots: 100, price: 560, strike: 600, premium: 22.5, delta: 0.3, deltaSource: 'black76', commodity: 'milling_wheat' })
    const shortFuture = hedge({ id: 'F1', root: 'ZW', lots: 100, price: 560, side: 'sell', commodity: 'milling_wheat' })
    const paired = marginStress([call, shortFuture], DEFAULT_POLICY, { usdPhp: USDPHP }).byRoot[0]
    expect(paired.root).toBe('ZW')
    expect(paired.lots).toBe(100)
    expect(paired.initialUsd).toBe(100 * DEFAULT_POLICY.margins.ZW!.initialUsdPerLot)
    expect(paired.deltaLots).toBeCloseTo(70, 12)
    expect(paired.stressUsd).toBeCloseTo(stressOf('ZW', 'wheat', 70, 560), 6)
    const lone = marginStress([call], DEFAULT_POLICY, { usdPhp: USDPHP }).byRoot[0]
    expect(lone.lots).toBe(0)
    expect(lone.initialUsd).toBe(0)
    expect(lone.deltaLots).toBeCloseTo(30, 12)
    expect(lone.stressUsd).toBeCloseTo(stressOf('ZW', 'wheat', 30, 560), 6)
    // A written put is margined like a future and adds long delta exposure (its delta carries the Black-76 sign).
    const shortPut = hedge({ id: 'P1', root: 'ZC', instrument: 'option_put', lots: 5, price: 455, strike: 420, premium: 10, delta: -0.4, deltaSource: 'black76', side: 'sell' })
    const longFuture = hedge({ id: 'F2', root: 'ZC', lots: 10, price: 455 })
    const zc = marginStress([shortPut, longFuture], DEFAULT_POLICY, { usdPhp: USDPHP }).byRoot[0]
    expect(zc.lots).toBe(15)
    expect(zc.deltaLots).toBeCloseTo(12, 12)
    const swap = hedge({ id: 'S1', root: 'ZC', instrument: 'swap', lots: 20, price: 455 })
    const s = marginStress([longFuture, swap], DEFAULT_POLICY, { usdPhp: USDPHP })
    expect(s.byRoot[0].lots).toBe(10)
    expect(s.note).toContain('1 OTC leg(s) excluded (swap)')
    expect(s.note).toContain('bought options pay their premium')
  })

  it('uses given marks, a facility size and reports a root without a policy margin as unknown', () => {
    const s = marginStress(book, DEFAULT_POLICY, { usdPhp: USDPHP }, { facilityUsd: 100_000, priceByRoot: { ZC: 500 } })
    expect(s.byRoot[0].stressUsd).toBeCloseTo(stressOf('ZC', 'corn', 8, 500), 6)
    expect(s.facilityShare).toBeCloseTo(s.totalUsd / 100_000, 12)
    expect(s.breach).toBe(s.totalUsd / 100_000 > DEFAULT_POLICY.hardRules.marginStressMaxOfFacility)
    const noMargins = marginStress(book, { ...DEFAULT_POLICY, margins: {} }, { usdPhp: USDPHP })
    expect(noMargins.byRoot.every((r) => r.initialUsd === null)).toBe(true)
    expect(noMargins.totalUsd).toBeCloseTo(noMargins.byRoot.reduce((t, r) => t + r.stressUsd, 0), 6)
    expect(noMargins.note).toContain('Initial margin unknown for ZC, ZW')
    expect(marginStress([], DEFAULT_POLICY, { usdPhp: USDPHP }).totalUsd).toBe(0)
    expect(() => marginStress(book, DEFAULT_POLICY, { usdPhp: -1 })).toThrow(/usdPhp/)
  })
})
