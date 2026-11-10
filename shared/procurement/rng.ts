// Seeded pseudo-random numbers for reproducible Monte Carlo and bootstrap draws (mulberry32 +
// Box–Muller), a Cholesky factor for correlated draws and a quantile helper. Browser-safe, no
// Node APIs. Do not import server/quant/testing/fixture.ts here (test-only by its own header).

/** mulberry32: a 32-bit seeded generator of uniforms in [0, 1). Same seed, same sequence, everywhere. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One standard normal draw (Box–Muller) from a uniform generator. */
export function gaussian(r: () => number): number {
  const u = Math.max(1e-12, r())
  const v = r()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * Lower-triangular Cholesky factor L of a symmetric positive-definite matrix (L·Lᵀ = A).
 * Throws when a pivot is not positive (the matrix is not positive definite).
 */
export function cholesky(a: number[][]): number[][] {
  const n = a.length
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) {
    if (a[i].length !== n) throw new Error('correlation matrix is not square')
    for (let j = 0; j <= i; j++) {
      let s = a[i][j]
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]
      if (i === j) {
        if (s <= 1e-12) throw new Error('correlation matrix is not positive definite')
        L[i][i] = Math.sqrt(s)
      } else {
        L[i][j] = s / L[j][j]
      }
    }
  }
  return L
}

/** Shrink a correlation matrix toward the identity: (1 − λ)·C + λ·I. */
export function shrinkToIdentity(corr: number[][], lambda: number): number[][] {
  return corr.map((row, i) => row.map((v, j) => (i === j ? 1 : (1 - lambda) * v)))
}

/**
 * Cholesky factor with shrink-and-retry: an estimated correlation matrix that is not positive
 * definite is pulled toward the identity in `step` increments (up to `tries` times) before
 * giving up. Returns the factor and the shrinkage actually applied.
 */
export function choleskyShrunk(corr: number[][], step = 0.05, tries = 5): { L: number[][]; shrinkage: number } {
  let lambda = 0
  for (let i = 0; i <= tries; i++) {
    try {
      return { L: cholesky(lambda === 0 ? corr : shrinkToIdentity(corr, lambda)), shrinkage: lambda }
    } catch {
      lambda = Math.min(1, lambda + step)
    }
  }
  throw new Error(`correlation matrix is not positive definite after shrinking by ${lambda.toFixed(2)}`)
}

/** Correlated standard normals: L · z for independent z. */
export function correlatedNormals(L: number[][], r: () => number): number[] {
  const n = L.length
  const z = Array.from({ length: n }, () => gaussian(r))
  const out = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = 0; k <= i; k++) s += L[i][k] * z[k]
    out[i] = s
  }
  return out
}

/** Quantile of an ASCENDING sorted sample with linear interpolation (q in [0, 1]). */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length
  if (n === 0) return NaN
  if (n === 1) return sorted[0]
  const pos = Math.min(Math.max(q, 0), 1) * (n - 1)
  const lo = Math.floor(pos)
  const hi = Math.min(lo + 1, n - 1)
  const w = pos - lo
  return sorted[lo] * (1 - w) + sorted[hi] * w
}
