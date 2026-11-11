import { describe, expect, it } from 'vitest'
import {
  aggregateSkill,
  blockBootstrapCi,
  coverage,
  crpsFromQuantiles,
  dieboldMarianoHln,
  directionalAccuracy,
  mae,
  mape,
  mase,
  me,
  neweyWestVariance,
  pctBias,
  pesaranTimmermann,
  pinball,
  pitKs,
  rmse,
  rmsse,
  rrmse,
  skill,
  smape,
  theilU2,
  trackingSignal,
  wape,
  winkler,
} from './metrics'
import parityFixture from './__fixtures__/metrics_parity.json'

// The spec's hand case. Its quoted figures (mae 6.667, rmse 7.638, me 0, mape 5.26 %, wape
// 6.06 %) do not follow from these inputs — every absolute error is exactly 5, and no error
// vector on these actuals reproduces all five — so by decision the test stays pinned to the
// recomputed figures of the stated vectors (mae = rmse = 5, me −1.667, mape 4.57 %, wape
// 4.55 %); the spec is to be amended to them before S8-5 writes the parity fixture.
const Y = [100, 110, 120]
const F = [105, 105, 125]

const popSd = (x: number[]): number => {
  const m = x.reduce((s, v) => s + v, 0) / x.length
  return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / x.length)
}

describe('point metrics', () => {
  it('computes the hand case (errors y − f = [−5, 5, −5]; ratios are fractions)', () => {
    expect(me(Y, F)).toBeCloseTo(-5 / 3, 12)
    expect(mae(Y, F)).toBe(5)
    expect(rmse(Y, F)).toBe(5)
    expect(mape(Y, F)).toBeCloseTo(0.045707, 6)
    expect(wape(Y, F)).toBeCloseTo(15 / 330, 12)
    expect(smape(Y, F)).toBeCloseTo(0.045369, 6)
    expect(pctBias(Y, F)).toBeCloseTo(-5 / 330, 12)
    expect(trackingSignal(Y, F)).toBeCloseTo(-1, 12)
  })

  it('mape throws on a non-positive actual; the zero-scale cases are null', () => {
    expect(() => mape([100, 0, 120], F)).toThrow(/positive/)
    expect(() => mape([100, -1, 120], F)).toThrow(/positive/)
    expect(wape([0, 0, 0], [1, 2, 3])).toBeNull()
    expect(pctBias([0, 0, 0], [1, 2, 3])).toBeNull()
    expect(trackingSignal([1, 2, 3], [1, 2, 3])).toBeNull()
    expect(smape([0, 0, 0], [0, 0, 0])).toBe(0)
  })
})

describe('scaled and relative metrics', () => {
  // Seasonal (m = 3) in-sample series whose every 3-step difference is 2.
  const insample = [10, 20, 30, 12, 22, 32, 14, 24, 34]
  const y = [16, 26, 36]
  const f = [15, 25, 38]

  it('scales MAE and RMSE by the seasonal-naive in-sample error', () => {
    expect(mase(y, f, insample, 3)).toBeCloseTo(4 / 3 / 2, 12)
    expect(rmsse(y, f, insample, 3)).toBeCloseTo(Math.sqrt(2) / 2, 12)
    expect(mase(y, f, insample, 9)).toBeNull() // no m-step difference left
    expect(mase(y, f, insample, 0)).toBeNull()
    expect(mase(y, f, [5, 5, 5, 5], 1)).toBeNull() // flat history: no scale
    expect(mase(y, f, [1, NaN, 3, 4], 1)).toBeNull()
  })

  it('is null on ANY non-finite in-sample entry, even one no m-step difference touches', () => {
    // With m = 3 only insample[3] − insample[0] is formed; the NaN at index 1 must still null the scale.
    expect(mase(y, f, [1, NaN, 5, 4], 3)).toBeNull()
    expect(rmsse(y, f, [1, NaN, 5, 4], 3)).toBeNull()
    expect(rmsse(y, f, [1, 2, Infinity, 4], 3)).toBeNull()
    expect(mase(y, f, [1, 2, 5, 4], 3)).toBeCloseTo(4 / 3 / 3, 12) // the finite history still scales
  })

  it('distinguishes the textbook Theil U2 (errors over the benchmark forecast) from the plain RMSE ratio', () => {
    const bench = [95, 100, 110]
    expect(rrmse(Y, F, bench)).toBeCloseTo(5 / Math.sqrt(75), 12)
    // sqrt(Σ((f − y)/bench)²) / sqrt(Σ((bench − y)/bench)²) = sqrt(0.0073362 / 0.0210345)
    expect(theilU2(Y, F, bench)).toBeCloseTo(0.590567, 6)
    expect(rrmse(Y, F, Y)).toBeNull()
    expect(theilU2(Y, F, Y)).toBeNull()
    expect(theilU2(Y, F, [0, 100, 110])).toBeNull() // a benchmark value of 0: nothing to scale by
    expect(theilU2([0, 110, 120], F, bench)).toBeCloseTo(1.097351, 6) // a zero actual is fine
  })

  it('with the naive benchmark y_{t−1} it is Theil (1966) / Hyndman & Koehler (2006) U2 exactly', () => {
    const yPrev = [100, 110, 120]
    const y = [110, 120, 130]
    const f = [112, 118, 133]
    const num = y.reduce((s, v, i) => s + ((f[i] - v) / yPrev[i]) ** 2, 0)
    const den = y.reduce((s, v, i) => s + ((v - yPrev[i]) / yPrev[i]) ** 2, 0)
    expect(theilU2(y, f, yPrev)).toBeCloseTo(Math.sqrt(num / den), 12)
    expect(theilU2(y, f, yPrev)).toBeCloseTo(0.231892, 6)
    expect(theilU2(y, yPrev, yPrev)).toBeCloseTo(1, 12) // the naive forecast scores 1 against itself
  })

  it('turns error ratios into skill, clipping the aggregate to [0.01, 100]', () => {
    expect(skill(0.8, 1)).toBeCloseTo(0.2, 12)
    expect(skill(1, 0)).toBeNull()
    expect(skill(-1, 1)).toBeNull()
    expect(skill(NaN, 1)).toBeNull()
    expect(aggregateSkill([0.8, 0.8, 0.8])).toBeCloseTo(0.2, 12)
    expect(aggregateSkill([0.5, 2, 1])).toBeCloseTo(0, 12)
    expect(aggregateSkill([0, 0.01, 0.005])).toBeCloseTo(0.99, 12)
    expect(aggregateSkill([1000, 1000, 1000])).toBeCloseTo(-99, 9)
  })
})

describe('direction', () => {
  it('scores the share of correct directions from the previous actual', () => {
    expect(directionalAccuracy([100, 100, 100, 100], [110, 90, 105, 95], [105, 95, 99, 101])).toBe(0.5)
    expect(directionalAccuracy([100, 100, 100], [110, 90, 105], [110, 90, 105])).toBe(1)
  })

  it('scores a zero move on the PT "move > 0" indicator, so dir_acc and pt_p agree on a flat month', () => {
    // Month 1 is flat (100 → 100) and the forecast called down: "not up" on both sides, a hit.
    const yPrev = [100, 100, 100]
    const y = [100, 101, 99]
    expect(directionalAccuracy(yPrev, y, [99, 101, 99])).toBe(1)
    const pt = pesaranTimmermann(yPrev, y, [99, 101, 99])!
    expect(pt.stat).toBeCloseTo(2.12132, 5) // 3 of 3 hits: (1 − 5/9) / sqrt(20/243 − 28/729)
    expect(pt.p).toBeCloseTo(0.0169, 3)
    // The same flat month against an up call is a miss.
    expect(directionalAccuracy(yPrev, y, [101, 101, 99])).toBeCloseTo(2 / 3, 12)
  })

  it('Pesaran–Timmermann: a perfect direction call is overwhelmingly significant, one-way moves are untestable', () => {
    const yPrev = Array.from({ length: 20 }, () => 100)
    const y = yPrev.map((v, i) => v + (i % 2 === 0 ? 1 + i : -(1 + i)))
    const perfect = pesaranTimmermann(yPrev, y, y)
    expect(perfect).not.toBeNull()
    expect(perfect!.stat).toBeCloseTo(4.5883, 3)
    expect(perfect!.p).toBeLessThan(1e-4)
    const wrong = pesaranTimmermann(yPrev, y, y.map((v) => 200 - v))
    expect(wrong!.stat).toBeCloseTo(-perfect!.stat, 9)
    expect(wrong!.p).toBeGreaterThan(0.99)
    expect(pesaranTimmermann(yPrev, yPrev.map((v) => v + 1), yPrev.map((v) => v + 2))).toBeNull()
  })
})

describe('quantile and interval scores', () => {
  const quantiles = { '0.05': 80, '0.1': 85, '0.25': 92, '0.5': 100, '0.75': 108, '0.9': 115, '0.95': 120 }

  it('pinball loss and the quantile CRPS: CRPS = 2 × the mean pinball over the 7 quantiles', () => {
    expect(pinball([100, 100, 100], [80, 80, 80], 0.05)).toBeCloseTo(1, 12)
    expect(pinball([100, 100, 100], [108, 108, 108], 0.75)).toBeCloseTo(2, 12)
    expect(pinball([100, 100, 100], [80, 80, 80], 0)).toBeNull()
    expect(pinball([100, 100, 100], [80, 80, 80], 1)).toBeNull()
    const losses = Object.entries(quantiles).map(([tau, q]) => pinball([100, 100, 100], [q, q, q], Number(tau))!)
    const meanPinball = losses.reduce((s, v) => s + v, 0) / losses.length
    expect(crpsFromQuantiles(100, quantiles)).toBeCloseTo(2 * meanPinball, 12)
    expect(crpsFromQuantiles(100, quantiles)).toBeCloseTo(18 / 7, 12)
    expect(crpsFromQuantiles(100, { '0.5': 90 })).toBe(10) // a lone median scores its absolute error
  })

  it('accepts a partial quantile row (undefined skipped) and rejects malformed keys', () => {
    const partial: Partial<Record<'0.05' | '0.5' | '0.95', number>> = { '0.5': 100, '0.95': 120 }
    expect(crpsFromQuantiles(100, partial)).toBeCloseTo(1, 12) // (2/2) × (0 + 0.05 × 20)
    expect(crpsFromQuantiles(100, {})).toBeNull()
    expect(crpsFromQuantiles(100, { q10: 85 })).toBeNull()
    expect(crpsFromQuantiles(100, { '1': 85 })).toBeNull()
    expect(crpsFromQuantiles(100, { '0.5': NaN })).toBeNull()
    expect(crpsFromQuantiles(NaN, quantiles)).toBeNull()
  })

  it('coverage and Winkler on a 3-point fixture', () => {
    const y = [100, 110, 120]
    const lo = [95, 112, 100]
    const hi = [105, 118, 115]
    expect(coverage(y, lo, hi)).toBeCloseTo(1 / 3, 12)
    expect(winkler(y, lo, hi, 0.1)).toBeCloseTo(57, 12) // widths 10, 6, 15 plus 20 × (2 + 5)
    expect(winkler(y, lo, hi, 0)).toBeNull()
    expect(winkler(y, lo, hi, 1)).toBeNull()
    expect(coverage(y, hi, lo)).toBe(0)
  })

  it('PIT Kolmogorov distance: ~0 for a calibrated grid, large when the actuals leave the grid', () => {
    const row = { '0.05': 5, '0.5': 50, '0.95': 95 }
    const calibrated = Array.from({ length: 10 }, (_, i) => 100 * ((i + 0.5) / 10))
    expect(pitKs(calibrated, calibrated.map(() => row))).toBeCloseTo(0.05, 12)
    expect(pitKs([0, 200, 50], [row, row, row])).toBeCloseTo(1 / 3, 12)
    const grid = { '0.1': 10, '0.5': 50, '0.9': 90 }
    expect(pitKs([30, 50, 70], [grid, grid, grid])).toBeCloseTo(0.3, 12)
    expect(pitKs([30, 50, 70], [grid, grid])).toBeNull()
    expect(pitKs([30, 50, 70], [grid, grid, { '0.5': 50 }])).toBeNull()
  })
})

describe('Newey–West and Diebold–Mariano', () => {
  it('reduces to the population variance at lag 0 and applies Bartlett weights beyond', () => {
    const d = [1, 2, 3, 4, 5]
    expect(neweyWestVariance(d, 0)).toBeCloseTo(2, 12)
    expect(neweyWestVariance(d, 1)).toBeCloseTo(2.8, 12) // γ1 = 0.8, weight 1/2
    expect(neweyWestVariance(d, -1)).toBeNull()
    expect(neweyWestVariance(d, 1.5)).toBeNull()
    expect(neweyWestVariance([3, 3, 3], 0)).toBe(0)
  })

  it('h = 1: DM = mean / population sd × √n, then the HLN shrink by √((n − 1)/n)', () => {
    const e1 = [1, 2, 3, 4, 5]
    const e2 = [0, 0, 0, 0, 0]
    const se = dieboldMarianoHln(e1, e2, 1, 'se')!
    const d = e1.map((v) => v * v)
    const dbar = d.reduce((s, v) => s + v, 0) / d.length
    expect(se.n).toBe(5)
    expect(se.dm).toBeCloseTo((dbar / popSd(d)) * Math.sqrt(5), 12)
    expect(se.dmStar).toBeCloseTo(se.dm * Math.sqrt(4 / 5), 12)
    expect(se.p).toBeGreaterThan(0)
    expect(se.p).toBeLessThan(1)
    const ae = dieboldMarianoHln(e1, e2, 1, 'ae')!
    expect(ae.dm).toBeCloseTo((3 / popSd(e1)) * Math.sqrt(5), 12)
    // Sign: a negative statistic favours the first forecast.
    expect(dieboldMarianoHln(e2, e1, 1, 'ae')!.dm).toBeCloseTo(-ae.dm, 12)
  })

  it('pins the Student-t tail: t = 2.228 on 10 df → p 0.0500, t = 1.5 on 4 df → 0.208', () => {
    // With h = 1, dm* = d̄ √(n − 1) / σ_pop, so d = m + z with m = t σ_pop / √(n − 1) hits t exactly;
    // e1 = 10 + d and e2 = 10 under absolute loss reproduce d as the loss differential.
    const pin = (t: number, z: number[]) => {
      const m = (t * popSd(z)) / Math.sqrt(z.length - 1)
      return dieboldMarianoHln(
        z.map((v) => 10 + m + v),
        z.map(() => 10),
        1,
        'ae',
      )!
    }
    const t10 = pin(2.228, [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5])
    expect(t10.n).toBe(11)
    expect(t10.dmStar).toBeCloseTo(2.228, 9)
    expect(t10.p).toBeCloseTo(0.050012, 5)
    const t4 = pin(1.5, [-2, -1, 0, 1, 2])
    expect(t4.dmStar).toBeCloseTo(1.5, 9)
    expect(t4.p).toBeCloseTo(0.208, 4)
    expect(pin(0, [-1, 0, 1]).p).toBeCloseTo(1, 12)
  })

  it('is null without a variance, for a horizon beyond the sample and for a bad horizon', () => {
    const e = [1, 2, 3, 4, 5]
    expect(dieboldMarianoHln(e, e, 1, 'se')).toBeNull()
    expect(dieboldMarianoHln(e, e.map((v) => -v), 1, 'ae')).toBeNull() // identical absolute losses
    expect(dieboldMarianoHln(e, [0, 0, 0, 0, 0], 5, 'se')).toBeNull() // HLN factor 0
    expect(dieboldMarianoHln(e, [0, 0, 0, 0, 0], 6, 'se')).toBeNull()
    expect(dieboldMarianoHln(e, [0, 0, 0, 0, 0], 0, 'se')).toBeNull()
    expect(dieboldMarianoHln(e, [0, 0, 0, 0, 0], 1.5, 'se')).toBeNull()
    expect(dieboldMarianoHln(e, [0, 0, 0, 0, 0], 2, 'se')).not.toBeNull()
  })
})

describe('block bootstrap', () => {
  const values = Array.from({ length: 30 }, (_, i) => i + 5 * Math.sin(i))
  const meanOf = (xs: number[]): number => xs.reduce((s, v) => s + v, 0) / xs.length

  it('is deterministic for a seed and brackets the estimate', () => {
    const a = blockBootstrapCi(values, 4, 300, 20261108, meanOf)
    const b = blockBootstrapCi(values, 4, 300, 20261108, meanOf)
    expect(a).not.toBeNull()
    expect(b).toEqual(a)
    expect(a!.estimate).toBeCloseTo(meanOf(values), 12)
    expect(a!.lo).toBeLessThan(a!.estimate)
    expect(a!.hi).toBeGreaterThan(a!.estimate)
    expect(blockBootstrapCi(values, 4, 300, 7, meanOf)).not.toEqual(a)
  })

  it('is null for an impossible block, a bad replicate count or a statistic that fails on the series', () => {
    expect(blockBootstrapCi(values, 31, 100, 1, meanOf)).toBeNull()
    expect(blockBootstrapCi(values, 0, 100, 1, meanOf)).toBeNull()
    expect(blockBootstrapCi(values, 4, 0, 1, meanOf)).toBeNull()
    expect(blockBootstrapCi(values, 4, 100, 1.5, meanOf)).toBeNull()
    expect(blockBootstrapCi(values, 4, 100, 1, () => null)).toBeNull()
    expect(blockBootstrapCi(values, 4, 100, 1, () => NaN)).toBeNull()
    const full = blockBootstrapCi(values, 30, 50, 1, meanOf)! // one block = the whole series
    expect(full.lo).toBeCloseTo(full.estimate, 12)
    expect(full.hi).toBeCloseTo(full.estimate, 12)
  })
})

describe('null discipline', () => {
  const two = [1, 2]
  const row = { '0.1': 1, '0.9': 3 }

  it('returns null, never NaN, for fewer than three points', () => {
    const calls: (() => unknown)[] = [
      () => me(two, two),
      () => pctBias(two, two),
      () => trackingSignal(two, two),
      () => mae(two, two),
      () => rmse(two, two),
      () => mape(two, two),
      () => smape(two, two),
      () => wape(two, two),
      () => mase(two, two, [1, 2, 3, 4], 1),
      () => rmsse(two, two, [1, 2, 3, 4], 1),
      () => theilU2(two, two, two),
      () => rrmse(two, two, two),
      () => aggregateSkill(two),
      () => directionalAccuracy(two, two, two),
      () => pesaranTimmermann(two, two, two),
      () => pinball(two, two, 0.5),
      () => coverage(two, two, two),
      () => winkler(two, two, two, 0.1),
      () => pitKs(two, [row, row]),
      () => neweyWestVariance(two, 0),
      () => dieboldMarianoHln(two, two, 1, 'se'),
      () => blockBootstrapCi(two, 1, 10, 1, (xs) => xs[0]),
    ]
    for (const call of calls) expect(call()).toBeNull()
  })

  it('returns null for mismatched lengths and non-finite values', () => {
    const three = [1, 2, 3]
    const four = [1, 2, 3, 4]
    const nan = [1, NaN, 3]
    expect(mae(three, four)).toBeNull()
    expect(rrmse(three, three, four)).toBeNull()
    expect(coverage(three, three, four)).toBeNull()
    expect(dieboldMarianoHln(three, four, 1, 'ae')).toBeNull()
    expect(pitKs(three, [row, row])).toBeNull()
    expect(mae(nan, three)).toBeNull()
    expect(rmse(three, [1, Infinity, 3])).toBeNull()
    expect(() => mape(nan, three)).not.toThrow()
    expect(mape(nan, three)).toBeNull()
    expect(neweyWestVariance(nan, 0)).toBeNull()
    expect(aggregateSkill(nan)).toBeNull()
    expect(blockBootstrapCi(nan, 1, 10, 1, (xs) => xs[0])).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Parity with ml/procurement/metrics.py
// ---------------------------------------------------------------------------
// __fixtures__/metrics_parity.json is written by ml/procurement/tests/gen_fixtures.py (its pytest
// case fails when the file is stale). Each call names an export of this module, its arguments
// ('@name' = a vector of the case; 'NaN' / 'Infinity' / '-Infinity' = the numbers JSON cannot hold)
// and the Python result: a number (equal within 1e-9, relative above 1: |TS − Python| ≤
// 1e-9 × max(1, |Python|), the metrics.py header's rule — a price-scale value such as a Newey–West
// variance of 3e6 differs in its last bits), null, an object of numbers or { throws: true }.
// The bootstrap draws with numpy's PCG64 in Python and mulberry32 here, so its CI ends must agree
// within 2 % of |estimate| (the estimate itself within 1e-9, relative above 1).

interface ParityCall {
  fn: string
  args: unknown[]
  statistic?: string
  statisticArgs?: Record<string, unknown>
  expected: unknown
}

interface ParityCase {
  id: string
  vectors: Record<string, unknown>
  calls: ParityCall[]
}

const parity = parityFixture as unknown as { tolerance: number; bootstrapTolerance: number; functions: string[]; cases: ParityCase[] }

type AnyFn = (...args: never[]) => unknown

const PARITY_FNS: Record<string, AnyFn> = {
  aggregateSkill,
  blockBootstrapCi,
  coverage,
  crpsFromQuantiles,
  dieboldMarianoHln,
  directionalAccuracy,
  mae,
  mape,
  mase,
  me,
  neweyWestVariance,
  pctBias,
  pesaranTimmermann,
  pinball,
  pitKs,
  rmse,
  rmsse,
  rrmse,
  skill,
  smape,
  theilU2,
  trackingSignal,
  wape,
  winkler,
}

/** Undo the fixture encoding: '@name' → the case's vector, the marker strings → the non-finite numbers. */
function decodeParity(v: unknown, vectors: Record<string, unknown>): unknown {
  if (typeof v === 'string') {
    if (v.startsWith('@')) return decodeParity(vectors[v.slice(1)], vectors)
    if (v === 'NaN') return NaN
    if (v === 'Infinity') return Infinity
    if (v === '-Infinity') return -Infinity
    return v
  }
  if (Array.isArray(v)) return v.map((x) => decodeParity(x, vectors))
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decodeParity(x, vectors)]))
  return v
}

const rmsOf = (x: number[]): number => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)

/** The bootstrap statistics the fixture names (gen_fixtures.py make_statistic). */
function parityStatistic(name: string | undefined, args: Record<string, unknown> | undefined): (sample: number[]) => number | null {
  switch (name) {
    case 'mean':
      return (s) => s.reduce((a, v) => a + v, 0) / s.length
    case 'rmse':
      return rmsOf
    case 'rmseRatio': {
      const e1 = args?.e1 as number[]
      const e2 = args?.e2 as number[]
      return (s) => {
        const den = rmsOf(s.map((i) => e2[i]))
        return den > 0 ? rmsOf(s.map((i) => e1[i])) / den : null
      }
    }
    case 'null':
      return () => null
    case 'nan':
      return () => NaN
    default:
      throw new Error(`unknown parity statistic ${String(name)}`)
  }
}

/** |TS − Python| ≤ tol × max(1, |Python|): absolute up to 1, relative above. */
function expectParityNumber(actual: unknown, expected: number, tol: number, label: string): void {
  expect(typeof actual, label).toBe('number')
  const a = actual as number
  expect(Math.abs(a - expected), `${label}: TS ${a} vs Python ${expected}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(expected)))
}

describe('parity with ml/procurement/metrics.py (__fixtures__/metrics_parity.json)', () => {
  it('covers every export of metrics.ts', () => {
    const exportsHere = Object.keys(PARITY_FNS).sort()
    expect([...parity.functions].sort()).toEqual(exportsHere)
    expect([...new Set(parity.cases.flatMap((c) => c.calls.map((k) => k.fn)))].sort()).toEqual(exportsHere)
  })

  for (const c of parity.cases) {
    it(`agrees with Python on case ${c.id} (${c.calls.length} calls)`, () => {
      c.calls.forEach((call, i) => {
        const label = `${c.id}#${i} ${call.fn}`
        const fn = PARITY_FNS[call.fn] as unknown as (...args: unknown[]) => unknown
        const args = decodeParity(call.args, c.vectors) as unknown[]
        if (call.fn === 'blockBootstrapCi') args.push(parityStatistic(call.statistic, decodeParity(call.statisticArgs, c.vectors) as Record<string, unknown> | undefined))
        const expected = call.expected
        if (expected !== null && typeof expected === 'object' && 'throws' in expected) {
          expect(() => fn(...args), label).toThrow(/positive/)
          return
        }
        const actual = fn(...args)
        if (expected === null) {
          expect(actual, label).toBeNull()
          return
        }
        if (typeof expected === 'number') {
          expectParityNumber(actual, expected, parity.tolerance, label)
          return
        }
        const exp = expected as Record<string, number>
        expect(actual, label).not.toBeNull()
        const act = actual as Record<string, number>
        expect(Object.keys(act).sort(), label).toEqual(Object.keys(exp).sort())
        if (call.fn === 'blockBootstrapCi') {
          expectParityNumber(act.estimate, exp.estimate, parity.tolerance, `${label} estimate`)
          const band = parity.bootstrapTolerance * Math.abs(exp.estimate)
          expect(Math.abs(act.lo - exp.lo), `${label} lo: TS ${act.lo} vs Python ${exp.lo}`).toBeLessThanOrEqual(band)
          expect(Math.abs(act.hi - exp.hi), `${label} hi: TS ${act.hi} vs Python ${exp.hi}`).toBeLessThanOrEqual(band)
        } else {
          for (const k of Object.keys(exp)) expectParityNumber(act[k], exp[k], parity.tolerance, `${label} ${k}`)
        }
      })
    })
  }
})
