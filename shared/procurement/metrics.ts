// Forecast scoring metrics: the browser-safe TypeScript mirror of ml/procurement/metrics.py —
// point errors, scaled errors, skill, direction (Pesaran–Timmermann), quantile and interval
// scores, PIT calibration, Newey–West, Diebold–Mariano with the Harvey–Leybourne–Newbold
// correction and a moving-block bootstrap. PURE: no Node or DOM APIs. The conventions the
// Python side copies:
//   - the error is e = y − f (actual minus forecast; positive = under-forecast);
//   - ratios are fractions (mape 0.0457, not 4.57; the UI formats them with fmtPct);
//   - a vector function returns null (never NaN) when its vectors differ in length, hold fewer
//     than 3 points or contain a non-finite value; mape throws on an actual ≤ 0 after that check;
//     the in-sample history of mase/rmsse follows the same rule — null on ANY non-finite entry,
//     whether or not an m-step difference touches it (never a pairwise drop);
//   - theilU2 is the textbook Theil U2: errors scaled by the benchmark forecast, which is the
//     lagged actual when the benchmark is the naive forecast; rrmse is the plain RMSE ratio;
//   - directionalAccuracy and pesaranTimmermann share the PT (1992) indicator "move > 0": a zero
//     move counts as "not up", so a flat month is a hit against a down call and a miss against an
//     up call, and dir_acc and pt_p never contradict each other;
//   - quantile rows are keyed by the tau as a string ('0.05' … '0.95', shared/procurement/forecast.ts);
//   - neweyWestVariance is the long-run variance of the series (1/n autocovariances, Bartlett
//     weights 1 − j/(lag + 1)); dieboldMarianoHln divides it by n itself;
//   - the Student-t tail is the regularized incomplete beta (Numerical Recipes betacf).
import { normCdf } from './black76.js'
import { mulberry32, quantile } from './rng.js'

type Vec = readonly number[]

/** Common length of the vectors, or null when they differ, are shorter than 3 or hold a non-finite value. */
function checked(...xs: Vec[]): number | null {
  const n = xs[0].length
  if (n < 3) return null
  for (const x of xs) {
    if (x.length !== n) return null
    for (const v of x) if (!Number.isFinite(v)) return null
  }
  return n
}

function sum(x: Vec): number {
  let s = 0
  for (const v of x) s += v
  return s
}

const mean = (x: Vec): number => sum(x) / x.length

/** Errors y − f, or null when the pair fails the vector checks. */
function errors(y: Vec, f: Vec): number[] | null {
  return checked(y, f) == null ? null : y.map((v, i) => v - f[i])
}

const absSum = (x: Vec): number => sum(x.map((v) => Math.abs(v)))

const rootMeanSquare = (x: Vec): number => Math.sqrt(mean(x.map((v) => v * v)))

// ---------------------------------------------------------------------------
// Point metrics
// ---------------------------------------------------------------------------

/** Mean error Σ(y − f)/n: positive when the forecast runs low. */
export function me(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  return e == null ? null : mean(e)
}

/** Percentage bias Σ(y − f)/Σ|y| as a fraction; null when the actuals sum to zero. */
export function pctBias(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  if (e == null) return null
  const scale = absSum(y)
  return scale > 0 ? sum(e) / scale : null
}

/** Tracking signal Σ(y − f)/MAE (cumulative error over the mean absolute deviation); null when MAE is zero. */
export function trackingSignal(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  if (e == null) return null
  const mad = absSum(e) / e.length
  return mad > 0 ? sum(e) / mad : null
}

export function mae(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  return e == null ? null : absSum(e) / e.length
}

export function rmse(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  return e == null ? null : rootMeanSquare(e)
}

/** Mean absolute percentage error as a fraction. Throws when an actual is ≤ 0 (the metric is undefined there). */
export function mape(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  if (e == null) return null
  if (y.some((v) => v <= 0)) throw new Error('mape: every actual must be positive')
  return mean(e.map((v, i) => Math.abs(v) / y[i]))
}

/** Symmetric MAPE 2|y − f|/(|y| + |f|) averaged, as a fraction in [0, 2]; a 0/0 term counts as 0. */
export function smape(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  if (e == null) return null
  return mean(
    e.map((v, i) => {
      const d = Math.abs(y[i]) + Math.abs(f[i])
      return d > 0 ? (2 * Math.abs(v)) / d : 0
    }),
  )
}

/** Weighted absolute percentage error Σ|y − f|/Σ|y| as a fraction; null when the actuals sum to zero. */
export function wape(y: Vec, f: Vec): number | null {
  const e = errors(y, f)
  if (e == null) return null
  const scale = absSum(y)
  return scale > 0 ? absSum(e) / scale : null
}

// ---------------------------------------------------------------------------
// Scaled and relative metrics
// ---------------------------------------------------------------------------

/**
 * Scale of the seasonal-naive in-sample forecast: the mean absolute (or root mean squared)
 * m-step difference of the training series. Null when the series is too short or flat, or
 * holds a non-finite value anywhere (even at an index no m-step difference touches).
 */
function naiveScale(insample: Vec, m: number, squared: boolean): number | null {
  if (!Number.isInteger(m) || m < 1 || insample.length <= m) return null
  if (insample.some((v) => !Number.isFinite(v))) return null
  let s = 0
  for (let t = m; t < insample.length; t++) {
    const d = insample[t] - insample[t - m]
    s += squared ? d * d : Math.abs(d)
  }
  const v = s / (insample.length - m)
  if (!(v > 0)) return null
  return squared ? Math.sqrt(v) : v
}

/** Mean absolute scaled error: MAE over the mean absolute m-step in-sample difference (m = 1 naive, 12 seasonal). */
export function mase(y: Vec, f: Vec, insample: Vec, m: number): number | null {
  const a = mae(y, f)
  const scale = naiveScale(insample, m, false)
  return a == null || scale == null ? null : a / scale
}

/** Root mean squared scaled error: RMSE over the RMS m-step in-sample difference. */
export function rmsse(y: Vec, f: Vec, insample: Vec, m: number): number | null {
  const r = rmse(y, f)
  const scale = naiveScale(insample, m, true)
  return r == null || scale == null ? null : r / scale
}

/**
 * Theil's U2 (Theil 1966; Hyndman & Koehler 2006): sqrt(Σ((f − y)/fBench)²) / sqrt(Σ((fBench − y)/fBench)²),
 * every error scaled by the benchmark forecast. With the naive benchmark fBench_t = y_{t−1} this
 * is the textbook statistic — the RMS relative error of the forecast over that of the no-change
 * forecast, U2 < 1 beating it — and the (y, f, fBench) signature keeps any other benchmark
 * usable. `rrmse` is the plain RMSE ratio. Null when a benchmark value is 0 or the benchmark is exact.
 */
export function theilU2(y: Vec, f: Vec, fBench: Vec): number | null {
  if (checked(y, f, fBench) == null || fBench.some((v) => v === 0)) return null
  const num = sum(y.map((v, i) => ((f[i] - v) / fBench[i]) ** 2))
  const den = sum(y.map((v, i) => ((fBench[i] - v) / fBench[i]) ** 2))
  return den > 0 ? Math.sqrt(num / den) : null
}

/** Relative RMSE: rmse(y, f) / rmse(y, fBench); null when the benchmark is exact. */
export function rrmse(y: Vec, f: Vec, fBench: Vec): number | null {
  if (checked(y, f, fBench) == null) return null
  const num = rmse(y, f)
  const den = rmse(y, fBench)
  return num == null || den == null || den <= 0 ? null : num / den
}

/** Skill score 1 − err/errBench of two non-negative error figures; null when the benchmark error is 0. */
export function skill(errModel: number, errBench: number): number | null {
  if (!Number.isFinite(errModel) || !Number.isFinite(errBench) || errModel < 0 || errBench <= 0) return null
  return 1 - errModel / errBench
}

/** Skill of a set of error ratios: 1 − geometric mean of the ratios clipped to [0.01, 100]. */
export function aggregateSkill(ratios: Vec): number | null {
  if (checked(ratios) == null) return null
  return 1 - Math.exp(mean(ratios.map((r) => Math.log(Math.min(100, Math.max(0.01, r))))))
}

// ---------------------------------------------------------------------------
// Direction
// ---------------------------------------------------------------------------

/**
 * Share of months where the forecast called the direction of the move from `yPrev` correctly,
 * on the Pesaran–Timmermann (1992) indicator "move > 0": a zero move is "not up", the same
 * convention `pesaranTimmermann` tests, so the two never disagree on a flat month.
 */
export function directionalAccuracy(yPrev: Vec, y: Vec, f: Vec): number | null {
  const n = checked(yPrev, y, f)
  if (n == null) return null
  let hits = 0
  for (let i = 0; i < n; i++) if ((y[i] - yPrev[i] > 0) === (f[i] - yPrev[i] > 0)) hits++
  return hits / n
}

/**
 * Pesaran–Timmermann (1992) test of directional independence with the normal approximation:
 * stat = (P − P*)/sqrt(var(P) − var(P*)) where P is the hit rate and P* the hit rate expected
 * under independence; `p` is the one-sided tail (the alternative is predictive dependence).
 * Null when the variance is not positive (every move in one direction).
 */
export function pesaranTimmermann(yPrev: Vec, y: Vec, f: Vec): { stat: number; p: number } | null {
  const n = checked(yPrev, y, f)
  if (n == null) return null
  let hits = 0
  let upY = 0
  let upF = 0
  for (let i = 0; i < n; i++) {
    const a = y[i] - yPrev[i] > 0
    const b = f[i] - yPrev[i] > 0
    if (a === b) hits++
    if (a) upY++
    if (b) upF++
  }
  const P = hits / n
  const py = upY / n
  const pf = upF / n
  const pStar = py * pf + (1 - py) * (1 - pf)
  const varP = (pStar * (1 - pStar)) / n
  const varPStar = ((2 * py - 1) ** 2 * pf * (1 - pf)) / n + ((2 * pf - 1) ** 2 * py * (1 - py)) / n + (4 * py * pf * (1 - py) * (1 - pf)) / (n * n)
  const v = varP - varPStar
  if (!(v > 0)) return null
  const stat = (P - pStar) / Math.sqrt(v)
  return { stat, p: 1 - normCdf(stat) }
}

// ---------------------------------------------------------------------------
// Quantile and interval scores
// ---------------------------------------------------------------------------

function pinballLoss(y: number, q: number, tau: number): number {
  const u = y - q
  return u >= 0 ? tau * u : (tau - 1) * u
}

/** Mean pinball (quantile) loss of the `tau`-quantile forecasts `q`; null unless 0 < tau < 1. */
export function pinball(y: Vec, q: Vec, tau: number): number | null {
  if (checked(y, q) == null || !(tau > 0 && tau < 1)) return null
  return mean(y.map((v, i) => pinballLoss(v, q[i], tau)))
}

/**
 * (tau, value) pairs of a quantile row sorted by tau. Undefined entries are skipped (a partial
 * row); a key that is not a tau in (0, 1) or a non-finite value makes the row malformed (null).
 */
function quantilePairs(quantiles: Record<string, number | undefined>): [number, number][] | null {
  const pairs: [number, number][] = []
  for (const key of Object.keys(quantiles)) {
    const q = quantiles[key]
    if (q === undefined) continue
    const tau = Number(key)
    if (!(tau > 0 && tau < 1) || !Number.isFinite(q)) return null
    pairs.push([tau, q])
  }
  return pairs.sort((a, b) => a[0] - b[0])
}

/** CRPS approximated from K quantiles: (2/K) Σ pinball(y, q_k, τ_k); a lone median (K = 1) gives |y − q|. */
export function crpsFromQuantiles(y: number, quantiles: Record<string, number | undefined>): number | null {
  const pairs = quantilePairs(quantiles)
  if (pairs == null || pairs.length === 0 || !Number.isFinite(y)) return null
  return (2 / pairs.length) * sum(pairs.map(([tau, q]) => pinballLoss(y, q, tau)))
}

/** Share of actuals inside [lo, hi]. */
export function coverage(y: Vec, lo: Vec, hi: Vec): number | null {
  const n = checked(y, lo, hi)
  if (n == null) return null
  let inside = 0
  for (let i = 0; i < n; i++) if (y[i] >= lo[i] && y[i] <= hi[i]) inside++
  return inside / n
}

/** Winkler score of a central (1 − alpha) interval: width plus 2/alpha times the miss distance, averaged. */
export function winkler(y: Vec, lo: Vec, hi: Vec, alpha: number): number | null {
  const n = checked(y, lo, hi)
  if (n == null || !(alpha > 0 && alpha < 1)) return null
  let s = 0
  for (let i = 0; i < n; i++) {
    s += hi[i] - lo[i]
    if (y[i] < lo[i]) s += (2 / alpha) * (lo[i] - y[i])
    else if (y[i] > hi[i]) s += (2 / alpha) * (y[i] - hi[i])
  }
  return s / n
}

/** PIT of `y` under a quantile row: linear interpolation across the grid, 0 below the lowest quantile, 1 above the highest. */
function pit(y: number, pairs: [number, number][]): number {
  const last = pairs.length - 1
  if (y < pairs[0][1]) return 0
  if (y > pairs[last][1]) return 1
  let k = 0
  while (k < last - 1 && y > pairs[k + 1][1]) k++
  const [t0, q0] = pairs[k]
  const [t1, q1] = pairs[k + 1]
  const u = q1 > q0 ? t0 + ((t1 - t0) * (y - q0)) / (q1 - q0) : t1
  return Math.min(1, Math.max(0, u))
}

/**
 * Kolmogorov distance of the probability-integral-transform values from the uniform: 0 for a
 * perfectly calibrated set of quantile forecasts, towards 1 when the actuals pile up in one
 * tail. One quantile row per actual, each with at least two quantiles.
 */
export function pitKs(y: Vec, quantileRows: Record<string, number | undefined>[]): number | null {
  const n = checked(y)
  if (n == null || quantileRows.length !== n) return null
  const pits: number[] = []
  for (let i = 0; i < n; i++) {
    const pairs = quantilePairs(quantileRows[i])
    if (pairs == null || pairs.length < 2) return null
    pits.push(pit(y[i], pairs))
  }
  pits.sort((a, b) => a - b)
  let d = 0
  for (let i = 0; i < n; i++) d = Math.max(d, (i + 1) / n - pits[i], pits[i] - i / n)
  return d
}

// ---------------------------------------------------------------------------
// Forecast comparison tests
// ---------------------------------------------------------------------------

/** Long-run variance of `d` with the Bartlett kernel: γ0 + 2 Σ_{j≤lag} (1 − j/(lag + 1)) γj, autocovariances over n. */
export function neweyWestVariance(d: Vec, lag: number): number | null {
  const n = checked(d)
  if (n == null || !Number.isInteger(lag) || lag < 0) return null
  const m = mean(d)
  const c = d.map((v) => v - m)
  const gamma = (j: number): number => {
    let s = 0
    for (let t = j; t < n; t++) s += c[t] * c[t - j]
    return s / n
  }
  let v = gamma(0)
  for (let j = 1; j <= Math.min(lag, n - 1); j++) v += 2 * (1 - j / (lag + 1)) * gamma(j)
  return v
}

/** log Γ(x) for x ≥ 0.5 (Lanczos, g = 7, nine coefficients; relative error ~1e-15). */
function lgamma(x: number): number {
  const g = 7
  const coef = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  const z = x - 1
  let a = coef[0]
  const t = z + g + 0.5
  for (let i = 1; i < coef.length; i++) a += coef[i] / (z + i)
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a)
}

/** Continued fraction of the incomplete beta function (Numerical Recipes betacf, modified Lentz). */
function betacf(a: number, b: number, x: number): number {
  const maxIt = 300
  const eps = 1e-15
  const fpmin = 1e-300
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < fpmin) d = fpmin
  d = 1 / d
  let h = d
  for (let m = 1; m <= maxIt; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < fpmin) d = fpmin
    c = 1 + aa / c
    if (Math.abs(c) < fpmin) c = fpmin
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < fpmin) d = fpmin
    c = 1 + aa / c
    if (Math.abs(c) < fpmin) c = fpmin
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < eps) break
  }
  return h
}

/** Regularized incomplete beta I_x(a, b). */
function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b
}

/** Two-sided Student-t tail P(|T_df| ≥ |t|) = I_{df/(df + t²)}(df/2, 1/2). */
function studentTwoSidedP(t: number, df: number): number {
  return regularizedIncompleteBeta(df / 2, 0.5, df / (df + t * t))
}

/**
 * Diebold–Mariano test of equal accuracy on the loss differential d = L(e1) − L(e2) (squared or
 * absolute errors), with the Newey–West variance at lag h − 1 and the Harvey–Leybourne–Newbold
 * small-sample correction dm* = dm·sqrt((n + 1 − 2h + h(h − 1)/n)/n); `p` is two-sided from the
 * Student-t with n − 1 degrees of freedom. Negative dm favours the first forecast. Null when the
 * differential has no variance (identical losses) or h is too long for the sample.
 */
export function dieboldMarianoHln(e1: Vec, e2: Vec, h: number, loss: 'se' | 'ae'): { dm: number; dmStar: number; p: number; n: number } | null {
  const n = checked(e1, e2)
  if (n == null || !Number.isInteger(h) || h < 1 || h > n) return null
  const L = loss === 'se' ? (e: number): number => e * e : Math.abs
  const d = e1.map((v, i) => L(v) - L(e2[i]))
  const dbar = mean(d)
  const v = neweyWestVariance(d, h - 1)
  if (v == null || v <= 0 || v <= 1e-24 * dbar * dbar) return null
  const hln = (n + 1 - 2 * h + (h * (h - 1)) / n) / n
  if (hln <= 0) return null
  const dm = dbar / Math.sqrt(v / n)
  const dmStar = dm * Math.sqrt(hln)
  return { dm, dmStar, p: studentTwoSidedP(dmStar, n - 1), n }
}

/**
 * Moving-block bootstrap percentile interval (2.5 / 97.5) of a statistic over a dependent
 * series: `b` resamples of ceil(n/blockLen) blocks of consecutive values, drawn with mulberry32
 * so the same seed gives the same interval everywhere. Resamples on which the statistic is
 * null are dropped; null when none survives or the statistic is null on the series itself.
 */
export function blockBootstrapCi(values: Vec, blockLen: number, b: number, seed: number, statistic: (sample: number[]) => number | null): { lo: number; hi: number; estimate: number } | null {
  const n = checked(values)
  if (n == null || !Number.isInteger(blockLen) || blockLen < 1 || blockLen > n || !Number.isInteger(b) || b < 1 || !Number.isInteger(seed)) return null
  const estimate = statistic([...values])
  if (estimate == null || !Number.isFinite(estimate)) return null
  const r = mulberry32(seed)
  const blocks = Math.ceil(n / blockLen)
  const starts = n - blockLen + 1
  const reps: number[] = []
  for (let i = 0; i < b; i++) {
    const sample: number[] = []
    for (let k = 0; k < blocks; k++) {
      const s = Math.floor(r() * starts)
      for (let j = 0; j < blockLen && sample.length < n; j++) sample.push(values[s + j])
    }
    const v = statistic(sample)
    if (v != null && Number.isFinite(v)) reps.push(v)
  }
  if (reps.length === 0) return null
  reps.sort((a, c) => a - c)
  return { lo: quantile(reps, 0.025), hi: quantile(reps, 0.975), estimate }
}
