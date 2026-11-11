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
