import { describe, expect, it } from 'vitest'
import { cholesky, choleskyShrunk, correlatedNormals, gaussian, mulberry32, quantile, shrinkToIdentity } from './rng'

describe('seeded rng', () => {
  it('is deterministic per seed and uniform in [0, 1)', () => {
    const a = mulberry32(20261108)
    const b = mulberry32(20261108)
    const xs = Array.from({ length: 1000 }, () => a())
    expect(Array.from({ length: 1000 }, () => b())).toEqual(xs)
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true)
    expect(xs.reduce((s, x) => s + x, 0) / xs.length).toBeGreaterThan(0.45)
    expect(xs.reduce((s, x) => s + x, 0) / xs.length).toBeLessThan(0.55)
    expect(mulberry32(1)()).not.toBe(mulberry32(2)())
  })

  it('draws standard normals with mean ≈ 0 and variance ≈ 1', () => {
    const r = mulberry32(7)
    const z = Array.from({ length: 20_000 }, () => gaussian(r))
    const mean = z.reduce((s, v) => s + v, 0) / z.length
    const v = z.reduce((s, x) => s + (x - mean) ** 2, 0) / z.length
    expect(Math.abs(mean)).toBeLessThan(0.03)
    expect(Math.abs(v - 1)).toBeLessThan(0.05)
  })
})

describe('cholesky', () => {
  it('factors a correlation matrix so that L·Lᵀ reproduces it', () => {
    const c = [
      [1, 0.6, 0.45],
      [0.6, 1, 0.35],
      [0.45, 0.35, 1],
    ]
    const L = cholesky(c)
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        let s = 0
        for (let k = 0; k < 3; k++) s += L[i][k] * L[j][k]
        expect(s).toBeCloseTo(c[i][j], 12)
      }
    expect(L[0][1]).toBe(0)
  })

  it('throws on a non-positive-definite matrix and recovers by shrinking toward the identity', () => {
    // Eigenvalues 1 − 2a = −0.15 (once) and 1 + a (twice): positive definite once shrunk by λ > 0.15 / 1.15.
    const a = 0.575
    const bad = [
      [1, a, a],
      [a, 1, -a],
      [a, -a, 1],
    ]
    expect(() => cholesky(bad)).toThrow(/positive definite/)
    const { L, shrinkage } = choleskyShrunk(bad)
    expect(shrinkage).toBeCloseTo(0.15, 9)
    expect(L).toHaveLength(3)
    expect(() => choleskyShrunk(bad, 0.05, 2)).toThrow(/after shrinking by 0.15/)
    const identity = shrinkToIdentity(bad, 1)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(Math.abs(identity[i][j] - (i === j ? 1 : 0))).toBe(0)
    expect(choleskyShrunk([[1]]).shrinkage).toBe(0)
  })

  it('produces correlated normals with the requested correlation', () => {
    const rho = 0.6
    const L = cholesky([
      [1, rho],
      [rho, 1],
    ])
    const r = mulberry32(42)
    let sxy = 0
    let sxx = 0
    let syy = 0
    const n = 20_000
    for (let i = 0; i < n; i++) {
      const [x, y] = correlatedNormals(L, r)
      sxy += x * y
      sxx += x * x
      syy += y * y
    }
    expect(sxy / Math.sqrt(sxx * syy)).toBeCloseTo(rho, 1)
  })
})

describe('quantile', () => {
  it('interpolates linearly on a sorted sample', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([1, 2, 3, 4], 0)).toBe(1)
    expect(quantile([1, 2, 3, 4], 1)).toBe(4)
    expect(quantile(new Float64Array([10, 20, 30]), 0.95)).toBeCloseTo(29, 9)
    expect(quantile([5], 0.3)).toBe(5)
    expect(Number.isNaN(quantile([], 0.5))).toBe(true)
  })
})
