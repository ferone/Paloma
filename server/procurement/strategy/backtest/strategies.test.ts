import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, horizonBandPct, monthRange } from '../../../../shared/procurement.js'
import { mulberry32 } from '../../../../shared/procurement/rng.js'
import { coverageGapAt } from '../coverage.js'
import {
  DECISIONS_PER_DELIVERY,
  budgetLock,
  deliverySchedule,
  ladder,
  ladderCell,
  ladderGap,
  ladderOptions,
  ladderTimeDecide,
  ladderTimeTonnes,
  outcomeOf,
  perfectForesight,
  ratable,
  type DecideFn,
  type PriceGrid,
} from './strategies.js'

const H = DECISIONS_PER_DELIVERY
/** A grid of `n` decision months from `from`, every cell `landed(i, h)` and every month's cost `cost(i)`. */
function grid(from: string, n: number, landed: (i: number, h: number) => number | null, cost: (i: number) => number | null = () => 0): PriceGrid {
  const months = monthRange(from, n)
  return { months, landed: months.map((_, i) => Array.from({ length: H }, (_, k) => landed(i, k + 1))), costPhpT: months.map((_, i) => cost(i)) }
}
const flat = (n: number, level = 20_000, cost = 0): PriceGrid => grid('2015-01', n, () => level, () => cost)
const demand100k = (): number => 100_000

/** A seeded random walk of landed costs: level(t) × a small contango in h. */
function randomWalk(n: number, seed: number): PriceGrid {
  const r = mulberry32(seed)
  const level: number[] = []
  let p = 20_000
  for (let i = 0; i < n; i++) {
    p *= 1 + (r() - 0.5) * 0.1
    level.push(p)
  }
  return grid('2015-01', n, (i, h) => level[i] * (1 + 0.003 * h), (i) => 150 + (i % 7))
}

describe('deliverySchedule', () => {
  it('spans every delivery month whose 12 decision months the grid holds, each with its cells', () => {
    const g = flat(30)
    const s = deliverySchedule(g, demand100k)
    // 30 decision months 2015-01 … 2017-06: D from 2016-01 (its first decision 2015-01) to 2017-07 (its last 2017-06).
    expect(s.candidates).toBe(19)
    expect(s.dropped).toEqual([])
    expect(s.deliveries.map((d) => d.month)).toEqual(monthRange('2016-01', 19))
    const d = s.deliveries[0]
    expect(d.at).toEqual(Array.from({ length: H }, (_, k) => 11 - k)) // h = 1 → 2015-12 (index 11), h = 12 → 2015-01 (index 0)
    expect(d.unit.every((u) => u === 20_000)).toBe(true)
    expect(deliverySchedule(flat(11), demand100k)).toEqual({ deliveries: [], dropped: [], candidates: 0 })
  })

  it('keeps the longest run of complete months (a later run wins a tie) and names every dropped month', () => {
    // One unpriced cell: decision 2016-06 (index 17), h3 → delivery 2016-09 only.
    const g = grid('2015-01', 40, (i, h) => (i === 17 && h === 3 ? null : 20_000))
    const s = deliverySchedule(g, demand100k)
    // Candidates 2016-01 … 2018-05 (29): 2016-01 … 2016-08 (8) | 2016-09 dropped | 2016-10 … 2018-05 (20).
    expect(s.deliveries.map((d) => d.month)).toEqual(monthRange('2016-10', 20))
    expect(s.dropped[0]).toEqual({ month: '2016-01', reason: 'outside the longest run of consecutive complete delivery months (2016-10 → 2018-05)' })
    expect(s.dropped.find((x) => x.month === '2016-09')).toEqual({ month: '2016-09', reason: 'no landed cost of 2016-09 at the end of 2016-06 (h3)' })
    // A missing demand is dropped with its reason; two equal runs (2016-01 … 2016-12 and 2017-02 … 2018-01): the later one is kept.
    const tie = deliverySchedule(flat(36), (m) => (m === '2017-01' ? null : 100_000))
    expect(tie.deliveries.map((d) => d.month)).toEqual(monthRange('2017-02', 12))
    expect(tie.dropped.find((x) => x.month === '2017-01')?.reason).toBe('no demand for 2017-01 in the demand path')
    const noFx = deliverySchedule(grid('2015-01', 30, () => 20_000, (i) => (i === 0 ? null : 0)), demand100k)
    expect(noFx.dropped[0]).toEqual({ month: '2016-01', reason: 'no transaction cost at the end of 2015-01 (no USD/PHP spot)' })
  })

  it('refuses a malformed grid (a caller bug, never a data state)', () => {
    expect(() => deliverySchedule({ months: ['2015-01', '2015-03'], landed: [Array(12).fill(1), Array(12).fill(1)], costPhpT: [0, 0] }, demand100k)).toThrow(/consecutive/)
    expect(() => deliverySchedule({ months: ['2015-01'], landed: [[1, 2]], costPhpT: [0] }, demand100k)).toThrow(/cells/)
    expect(() => deliverySchedule({ months: ['2015-01'], landed: [Array(12).fill(1)], costPhpT: [] }, demand100k)).toThrow(/costs/)
  })
})

describe('the five strategies on the schedule', () => {
  it('ratable equals the landed cost on a flat path (exactly), plus the cost when there is one', () => {
    const s = deliverySchedule(flat(30), demand100k).deliveries
    const r = ratable(s)
    expect(r.achieved.every((a) => a === 20_000)).toBe(true)
    expect(r.bought.every((row) => row.every((t) => t === 100_000 / 12))).toBe(true)
    // Mean cover over the 12 decisions: (1 + 2 + … + 12) / 12 / 12.
    expect(r.coverage[0]).toBeCloseTo(78 / 144, 12)
    const withCost = ratable(deliverySchedule(flat(30, 20_000, 175.5), demand100k).deliveries)
    expect(withCost.achieved.every((a) => Math.abs(a - 20_175.5) < 1e-9)).toBe(true)
  })

  it('budget_lock buys each delivery month in the December before its calendar year', () => {
    const g = randomWalk(40, 3)
    const s = deliverySchedule(g, demand100k).deliveries
    const b = budgetLock(s)
    s.forEach((d, j) => {
      const h = Number(d.month.slice(5, 7))
      expect(b.bought[j][h - 1]).toBe(100_000)
      expect(g.months[d.at[h - 1]]).toBe(`${Number(d.month.slice(0, 4)) - 1}-12`)
      expect(b.achieved[j]).toBeCloseTo(d.unit[h - 1], 9)
      expect(b.coverage[j]).toBeCloseTo(h / 12, 12)
    })
  })

  it('perfect foresight is never beaten, per delivery month, by any strategy or any purchase plan', () => {
    const g = randomWalk(60, 11)
    const s = deliverySchedule(g, (m) => 80_000 + 1_000 * Number(m.slice(5, 7))).deliveries
    const pf = perfectForesight(s)
    const r = mulberry32(5)
    const randomPlan = outcomeOf(
      'ladder_model',
      s,
      s.map((d) => {
        const w = Array.from({ length: H }, () => r())
        const tot = w.reduce((a, b) => a + b, 0)
        return w.map((x) => (x / tot) * d.demandT)
      }),
    )
    const others = [ratable(s), budgetLock(s), ladder('ladder_time', s, ladderTimeDecide(DEFAULT_POLICY, 'corn')), randomPlan]
    for (const o of others) s.forEach((d, j) => expect(pf.achieved[j], `${o.strategy} ${d.month}`).toBeLessThanOrEqual(o.achieved[j] + 1e-9))
    // Every plan buys exactly the demand (turnover 1).
    for (const o of [pf, ...others]) s.forEach((d, j) => expect(o.bought[j].reduce((a, b) => a + b, 0)).toBeCloseTo(d.demandT, 6))
    // Ties go to the earliest decision.
    const tied = perfectForesight(deliverySchedule(flat(30), demand100k).deliveries)
    expect(tied.bought[0][H - 1]).toBe(100_000)
  })

  it('ladder_time tops each month up to its bucket’s reachable target and completes it at h1', () => {
    const s = deliverySchedule(flat(30), demand100k).deliveries
    const lt = ladder('ladder_time', s, ladderTimeDecide(DEFAULT_POLICY, 'corn'))
    const row = lt.bought[0]
    const cum = (h: number): number => row.slice(h - 1).reduce((a, b) => a + b, 0)
    // Futures ladder targets: M10-12 30 %, M7-9 45 %, M5-6 65 %, M3-4 85 %, M0-2 100 % capped by P10 (93.6… % at h2).
    expect(cum(12)).toBeCloseTo(30_000, 6)
    expect(row[10] + row[9]).toBe(0) // h11, h10: still at 30 %
    expect(cum(9)).toBeCloseTo(45_000, 6)
    expect(cum(6)).toBeCloseTo(65_000, 6)
    expect(cum(4)).toBeCloseTo(85_000, 6)
    expect(cum(2)).toBeCloseTo(100_000 * (1 - horizonBandPct(2)), 6)
    expect(cum(1)).toBeCloseTo(100_000, 6)
    // Feed wheat's pool overrides: nothing in M10-12 (target 0), 70 % in M0-2.
    const fw = ladder('ladder_time', s, ladderTimeDecide(DEFAULT_POLICY, 'feed_wheat')).bought[0]
    expect(fw[11] + fw[10] + fw[9]).toBe(0)
    expect(fw.slice(1).reduce((a, b) => a + b, 0)).toBeCloseTo(70_000, 6)
  })

  it('a ladder never buys below 0 or above what is open, whatever the decision says', () => {
    const s = deliverySchedule(flat(30), demand100k).deliveries
    const wild: DecideFn = (_d, h) => (h % 2 === 0 ? -5_000 : 1e9)
    const o = ladder('ladder_model', s, wild)
    expect(o.bought[0].every((t) => t >= 0)).toBe(true)
    expect(o.bought[0].reduce((a, b) => a + b, 0)).toBeCloseTo(100_000, 6)
    expect(() => ladder('ladder_model', s, () => Number.NaN)).toThrow(/NaN/)
  })
})

describe('the synthetic ladder cell', () => {
  it('bands P10 at the decision’s own horizon and enforces the live corridor', () => {
    const c = ladderCell(DEFAULT_POLICY, 'corn', '2020-06', 12, 100_000, 10_000)
    expect(c).toMatchObject({ month: '2020-06', monthsAhead: 12, bucket: 'M10-12', r50: 100_000, sourceUsed: 'modeled', band: { minPct: 15, targetPct: 30, maxPct: 55 }, effectiveMinPct: 15, effectiveMaxPct: 55, status: 'below_min' })
    expect(c.r10).toBeCloseTo(80_000, 9) // 20 % band at h12
    expect(c.p10CapPct).toBeCloseTo(80, 9)
    const near = ladderCell(DEFAULT_POLICY, 'corn', '2020-06', 1, 100_000, 0)
    expect(near.bucket).toBe('M0-2')
    expect(near.effectiveMaxPct).toBeCloseTo(95, 9) // min(band max 105, P10 cap 95)
    expect(near.effectiveMinPct).toBe(90)
    // The gap the action rule reads: the reachable target is the P10-capped band target.
    const g = coverageGapAt(near, 50_000)
    expect(g.target).toBeCloseTo(0.95, 12)
    expect(g.gapToTargetT).toBeCloseTo(45_000, 6)
  })

  it('ladder_time leaves a sliver below the materiality floor unbought, as recommend() does', () => {
    const { gap } = ladderGap(DEFAULT_POLICY, 'corn', { month: '2020-06', demandT: 100_000 }, 12, 30_000 - 0.5)
    expect(gap.gapToTargetT).toBeCloseTo(0.5, 9)
    expect(ladderTimeTonnes(gap)).toBe(0)
    expect(ladderTimeTonnes(ladderGap(DEFAULT_POLICY, 'corn', { month: '2020-06', demandT: 100_000 }, 12, 29_000).gap)).toBeCloseTo(1_000, 6)
    expect(ladderTimeTonnes(ladderGap(DEFAULT_POLICY, 'corn', { month: '2020-06', demandT: 100_000 }, 12, 60_000).gap)).toBe(0)
  })
})

describe('ladderOptions (options program Stage 7)', () => {
  // A market rising 1 % a month: landed PHP/t = 60 × futures USD/t + 2,000, spot 60 throughout.
  const n = 30
  const fut = (i: number) => 300 * 1.01 ** i
  const g: PriceGrid = { ...grid('2015-01', n, (i) => 60 * fut(i) + 2_000, () => 50), futuresUsdT: monthRange('2015-01', n).map((_, i) => Array.from({ length: H }, () => fut(i))), usdPhp: monthRange('2015-01', n).map(() => 60) }
  const D = deliverySchedule(g, demand100k).deliveries
  const model = ladder('ladder_model', D, ladderTimeDecide(DEFAULT_POLICY, 'corn'))

  it('with every tranche locked it is ladder_model exactly: the same tonnes, cost and cover', () => {
    const o = ladderOptions(model, D, g, () => ({ kind: 'lock' }))
    expect(o).toMatchObject({ strategy: 'ladder_options', bought: model.bought, coverage: model.coverage, calls: 0, collars: 0, optionedMonths: 0 })
    expect(o.achieved).toEqual(model.achieved)
  })

  it('a call bought at the money: the tranche costs the h = 1 cell less the payoff plus the premium, so a rise above the strike is capped', () => {
    const premium = 6
    const o = ladderOptions(model, D, g, (d, h) => (h >= 6 ? { kind: 'call', strikeUsdT: fut(d.at[h - 1]), premiumUsdT: premium } : { kind: 'lock' }))
    expect(o.calls).toBeGreaterThan(0)
    for (const [j, d] of D.entries()) {
      let expected = 0
      for (let h = H; h >= 1; h--) {
        const t = model.bought[j][h - 1]
        if (!(t > 0)) continue
        if (h < 6) expected += t * d.unit[h - 1]
        else {
          const S = fut(d.at[0])
          const K = fut(d.at[h - 1])
          expected += t * (d.unit[0] - Math.max(S - K, 0) * 60 + premium * 60)
        }
      }
      expect(o.achieved[j]).toBeCloseTo(expected / d.demandT, 6)
      // In a rising market the capped tranche costs at most what the lock at its decision did, plus the premium.
      expect(o.achieved[j]).toBeLessThanOrEqual(model.achieved[j] + premium * 60 + 1e-6)
    }
  })

  it('a collar pays its cap and owes its floor; the grid without futures closes is refused (a caller bug)', () => {
    const o = ladderOptions(model, D, g, (d, h) => (h >= 6 ? { kind: 'collar', capUsdT: fut(d.at[h - 1]) * 1.05, floorUsdT: fut(d.at[h - 1]) * 0.95, netPremiumUsdT: 0 } : { kind: 'lock' }))
    expect(o.collars).toBeGreaterThan(0)
    expect(() => ladderOptions(model, D, grid('2015-01', n, () => 20_000), () => ({ kind: 'lock' }))).toThrow(/no futures closes/)
  })
})
