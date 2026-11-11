"""Forecast scoring metrics: the Python side of shared/procurement/metrics.ts.

The TypeScript file is the browser-safe mirror; this module is what the backtest and the live
scoring run. The parity fixture shared/procurement/__fixtures__/metrics_parity.json (written by
ml/procurement/tests/gen_fixtures.py) pins every function below that has a TS twin to the TS
value within 1e-9 (relative above 1). The conventions, copied verbatim from the metrics.ts header:
  - the error is e = y - f (actual minus forecast; positive = under-forecast);
  - ratios are fractions (mape 0.0457, not 4.57; the UI formats them);
  - a vector function returns None (never NaN) when its vectors differ in length, hold fewer
    than 3 points or contain a non-finite value; mape raises ValueError on an actual <= 0 after
    that check; the in-sample history of mase/rmsse follows the same rule - None on ANY
    non-finite entry, whether or not an m-step difference touches it (never a pairwise drop);
  - theil_u2 is the textbook Theil U2: errors scaled by the benchmark forecast, which is the
    lagged actual when the benchmark is the naive forecast; rrmse is the plain RMSE ratio;
  - directional_accuracy and pesaran_timmermann share the PT (1992) indicator "move > 0": a zero
    move counts as "not up", so a flat month is a hit against a down call and a miss against an
    up call, and dir_acc and pt_p never contradict each other;
  - quantile rows are keyed by the tau as a string ('0.05' ... '0.95'). An absent quantile is an
    ABSENT KEY (the TS `undefined`: skipped, a partial row); a key that is not a tau in (0, 1) or a
    value that is not a finite number - None included, as JSON null is in TS - makes the row
    malformed (None);
  - newey_west_variance is the long-run variance of the series (1/n autocovariances, Bartlett
    weights 1 - j/(lag + 1)); diebold_mariano_hln divides it by n itself;
  - the Student-t tail is the regularized incomplete beta I_{df/(df+t^2)}(df/2, 1/2)
    (scipy.special.betainc here, the Numerical Recipes betacf in TS).
Two Python-side decisions a reader must know:
  - pesaran_timmermann's normal CDF is the Abramowitz-Stegun 7.1.26 approximation of
    shared/procurement/black76.ts (normCdf, |error| < 7.5e-8), NOT scipy's exact CDF, so pt_p
    agrees with TS to 1e-9 instead of 7.5e-8;
  - block_bootstrap_ci draws with numpy's PCG64 (default_rng(seed mod 2**32)) where TS draws with
    mulberry32: the same moving-block scheme and the same linear-interpolation percentile, a
    different stream, so the parity fixture compares the CI ends within 2 % of the estimate.
Python-only (no TS twin): giacomini_white (the conditional predictive ability test behind the
backtest's `gw` rows and `gw_p_futures`; anti-conservative at h > 1, about twice its nominal size -
see its docstring), pinball_loss / pit_value (the per-row forms the live
scoring needs: the vector forms are None under 3 points), block_bootstrap_indices and
block_bootstrap_ci_vec (the vectorised bootstrap the backtest uses), norm_cdf and
student_t_two_sided_p. PURE: numpy and scipy only, no I/O.
"""
from __future__ import annotations

import math
import re
from collections.abc import Callable, Mapping, Sequence
from typing import Any, NamedTuple

import numpy as np
from scipy import special, stats

# Metric ids of the scorecard: FORECAST_METRICS of shared/procurement.ts, in its order.
METRIC_IDS: tuple[str, ...] = (
    "me", "pct_bias", "tracking_signal", "mae", "rmse", "mape", "smape", "wape", "mase", "rmsse",
    "theil_u2", "rrmse_futures", "skill_naive", "skill_futures", "dir_acc", "pt_p", "pinball", "crps",
    "cov80", "cov90", "winkler80", "winkler90", "pit_ks", "dm_p_naive", "dm_p_futures", "gw_p_futures",
    "fva", "pva_php",
)


class PtResult(NamedTuple):
    """Pesaran-Timmermann statistic and its one-sided p (the alternative is predictive dependence)."""

    stat: float
    p: float


class DmResult(NamedTuple):
    """Diebold-Mariano statistic, its HLN-corrected value, the two-sided Student-t p and the sample size."""

    dm: float
    dm_star: float
    p: float
    n: int


class BootstrapCi(NamedTuple):
    """Moving-block bootstrap percentile interval (2.5 / 97.5) and the statistic on the series itself."""

    lo: float
    hi: float
    estimate: float


class GwResult(NamedTuple):
    """Giacomini-White Wald statistic, its chi-square p (2 degrees of freedom) and the sample size."""

    stat: float
    p: float
    n: int


# ---------------------------------------------------------------------------
# Vector checks
# ---------------------------------------------------------------------------


def _is_int(x: Any) -> bool:
    """JS Number.isInteger: an integral finite number (a bool is not a number here)."""
    if isinstance(x, bool):
        return False
    if isinstance(x, (int, np.integer)):
        return True
    if isinstance(x, (float, np.floating)):
        return math.isfinite(x) and float(x).is_integer()
    return False


def _finite_num(x: Any) -> bool:
    """JS Number.isFinite: a finite number (None, strings and bools are not)."""
    if isinstance(x, bool) or not isinstance(x, (int, float, np.integer, np.floating)):
        return False
    return math.isfinite(x)


def _vec(x: Any) -> np.ndarray | None:
    """A 1-D float64 copy of `x`, or None when it is not a vector of numbers (None entries become NaN)."""
    if x is None or isinstance(x, (str, bytes, Mapping)):
        return None
    try:
        a = np.array(x, dtype=float)
    except (TypeError, ValueError):
        return None
    return a if a.ndim == 1 else None


def _arrays(*xs: Any) -> list[np.ndarray] | None:
    """The vectors as float arrays, or None when they differ in length, are shorter than 3 or hold a non-finite value."""
    out: list[np.ndarray] = []
    for x in xs:
        a = _vec(x)
        if a is None:
            return None
        out.append(a)
    n = len(out[0])
    if n < 3:
        return None
    for a in out:
        if len(a) != n or not bool(np.all(np.isfinite(a))):
            return None
    return out


def _errors(y: Any, f: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    """(y, f, e = y - f), or None when the pair fails the vector checks."""
    arrs = _arrays(y, f)
    if arrs is None:
        return None
    ya, fa = arrs
    return ya, fa, ya - fa


def _rms(x: np.ndarray) -> float:
    return math.sqrt(float(np.mean(x * x)))


# ---------------------------------------------------------------------------
# Point metrics
# ---------------------------------------------------------------------------


def me(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Mean error sum(y - f)/n: positive when the forecast runs low."""
    r = _errors(y, f)
    return None if r is None else float(np.mean(r[2]))


def pct_bias(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Percentage bias sum(y - f)/sum|y| as a fraction; None when the actuals sum to zero."""
    r = _errors(y, f)
    if r is None:
        return None
    scale = float(np.sum(np.abs(r[0])))
    return float(np.sum(r[2])) / scale if scale > 0 else None


def tracking_signal(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Tracking signal sum(y - f)/MAE (cumulative error over the mean absolute deviation); None when MAE is zero."""
    r = _errors(y, f)
    if r is None:
        return None
    e = r[2]
    mad = float(np.sum(np.abs(e))) / len(e)
    return float(np.sum(e)) / mad if mad > 0 else None


def mae(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Mean absolute error."""
    r = _errors(y, f)
    return None if r is None else float(np.sum(np.abs(r[2]))) / len(r[2])


def rmse(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Root mean squared error."""
    r = _errors(y, f)
    return None if r is None else _rms(r[2])


def mape(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Mean absolute percentage error as a fraction. Raises ValueError when an actual is <= 0 (after the vector checks)."""
    r = _errors(y, f)
    if r is None:
        return None
    ya, _, e = r
    if bool(np.any(ya <= 0)):
        raise ValueError("mape: every actual must be positive")
    return float(np.mean(np.abs(e) / ya))


def smape(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Symmetric MAPE 2|y - f|/(|y| + |f|) averaged, as a fraction in [0, 2]; a 0/0 term counts as 0."""
    r = _errors(y, f)
    if r is None:
        return None
    ya, fa, e = r
    d = np.abs(ya) + np.abs(fa)
    terms = np.zeros_like(e)
    pos = d > 0
    terms[pos] = 2 * np.abs(e[pos]) / d[pos]
    return float(np.mean(terms))


def wape(y: Sequence[float], f: Sequence[float]) -> float | None:
    """Weighted absolute percentage error sum|y - f|/sum|y| as a fraction; None when the actuals sum to zero."""
    r = _errors(y, f)
    if r is None:
        return None
    scale = float(np.sum(np.abs(r[0])))
    return float(np.sum(np.abs(r[2]))) / scale if scale > 0 else None


# ---------------------------------------------------------------------------
# Scaled and relative metrics
# ---------------------------------------------------------------------------


def _naive_scale(insample: Any, m: Any, squared: bool) -> float | None:
    """Mean absolute (or root mean squared) m-step difference of the training series; None when too short, flat or non-finite anywhere."""
    if not _is_int(m) or m < 1:
        return None
    m = int(m)
    a = _vec(insample)
    if a is None or len(a) <= m:
        return None
    if not bool(np.all(np.isfinite(a))):
        return None
    d = a[m:] - a[:-m]
    s = float(np.sum(d * d)) if squared else float(np.sum(np.abs(d)))
    v = s / (len(a) - m)
    if not v > 0:
        return None
    return math.sqrt(v) if squared else v


def mase(y: Sequence[float], f: Sequence[float], insample: Sequence[float], m: int) -> float | None:
    """Mean absolute scaled error: MAE over the mean absolute m-step in-sample difference (m = 1 naive, 12 seasonal)."""
    a = mae(y, f)
    scale = _naive_scale(insample, m, False)
    return None if a is None or scale is None else a / scale


def rmsse(y: Sequence[float], f: Sequence[float], insample: Sequence[float], m: int) -> float | None:
    """Root mean squared scaled error: RMSE over the RMS m-step in-sample difference."""
    r = rmse(y, f)
    scale = _naive_scale(insample, m, True)
    return None if r is None or scale is None else r / scale


def theil_u2(y: Sequence[float], f: Sequence[float], f_bench: Sequence[float]) -> float | None:
    """Textbook Theil U2: sqrt(sum((f - y)/fb)^2) / sqrt(sum((fb - y)/fb)^2); None when a benchmark value is 0 or the benchmark is exact."""
    arrs = _arrays(y, f, f_bench)
    if arrs is None:
        return None
    ya, fa, fb = arrs
    if bool(np.any(fb == 0)):
        return None
    num = float(np.sum(((fa - ya) / fb) ** 2))
    den = float(np.sum(((fb - ya) / fb) ** 2))
    return math.sqrt(num / den) if den > 0 else None


def rrmse(y: Sequence[float], f: Sequence[float], f_bench: Sequence[float]) -> float | None:
    """Relative RMSE rmse(y, f)/rmse(y, f_bench); None when the benchmark is exact."""
    if _arrays(y, f, f_bench) is None:
        return None
    num = rmse(y, f)
    den = rmse(y, f_bench)
    return None if num is None or den is None or den <= 0 else num / den


def skill(err_model: float, err_bench: float) -> float | None:
    """Skill score 1 - err/err_bench of two non-negative error figures; None when the benchmark error is 0."""
    if not _finite_num(err_model) or not _finite_num(err_bench) or err_model < 0 or err_bench <= 0:
        return None
    return 1 - err_model / err_bench


def aggregate_skill(ratios: Sequence[float]) -> float | None:
    """Skill of a set of error ratios: 1 - geometric mean of the ratios clipped to [0.01, 100]."""
    arrs = _arrays(ratios)
    if arrs is None:
        return None
    return 1 - math.exp(float(np.mean(np.log(np.minimum(100.0, np.maximum(0.01, arrs[0]))))))


# ---------------------------------------------------------------------------
# Direction
# ---------------------------------------------------------------------------


def directional_accuracy(y_prev: Sequence[float], y: Sequence[float], f: Sequence[float]) -> float | None:
    """Share of months where the forecast called the direction of the move from y_prev correctly ("move > 0" indicator)."""
    arrs = _arrays(y_prev, y, f)
    if arrs is None:
        return None
    yp, ya, fa = arrs
    hits = int(np.sum((ya - yp > 0) == (fa - yp > 0)))
    return hits / len(ya)


_AS_COEF = (0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429)
_AS_P = 0.3275911


def norm_cdf(x: float) -> float:
    """Standard normal CDF, Abramowitz-Stegun 7.1.26 on |x| reflected for x < 0 (black76.ts normCdf; |error| < 7.5e-8)."""
    if math.isnan(x):
        raise ValueError("norm_cdf: x is NaN")
    z = abs(x) / math.sqrt(2)
    t = 1 / (1 + _AS_P * z)
    c0, c1, c2, c3, c4 = _AS_COEF
    poly = t * (c0 + t * (c1 + t * (c2 + t * (c3 + t * c4))))
    upper = 1 - 0.5 * poly * math.exp(-z * z)
    return 1 - upper if x < 0 else upper


def pesaran_timmermann(y_prev: Sequence[float], y: Sequence[float], f: Sequence[float]) -> PtResult | None:
    """Pesaran-Timmermann (1992) test of directional independence (normal approximation); p is the one-sided tail.

    None when the variance is not positive (every move in one direction)."""
    arrs = _arrays(y_prev, y, f)
    if arrs is None:
        return None
    yp, ya, fa = arrs
    n = len(ya)
    a = ya - yp > 0
    b = fa - yp > 0
    hits = int(np.sum(a == b))
    up_y = int(np.sum(a))
    up_f = int(np.sum(b))
    P = hits / n
    py = up_y / n
    pf = up_f / n
    p_star = py * pf + (1 - py) * (1 - pf)
    var_p = (p_star * (1 - p_star)) / n
    var_p_star = ((2 * py - 1) ** 2 * pf * (1 - pf)) / n + ((2 * pf - 1) ** 2 * py * (1 - py)) / n + (4 * py * pf * (1 - py) * (1 - pf)) / (n * n)
    v = var_p - var_p_star
    if not v > 0:
        return None
    stat = (P - p_star) / math.sqrt(v)
    return PtResult(stat, 1 - norm_cdf(stat))


# ---------------------------------------------------------------------------
# Quantile and interval scores
# ---------------------------------------------------------------------------


def pinball_loss(y: float, q: float, tau: float) -> float | None:
    """Pinball (quantile) loss of one tau-quantile forecast q for one actual y; None unless finite and 0 < tau < 1."""
    if not _finite_num(y) or not _finite_num(q) or not _finite_num(tau) or not 0 < tau < 1:
        return None
    u = y - q
    return tau * u if u >= 0 else (tau - 1) * u


def pinball(y: Sequence[float], q: Sequence[float], tau: float) -> float | None:
    """Mean pinball (quantile) loss of the tau-quantile forecasts q; None unless 0 < tau < 1."""
    arrs = _arrays(y, q)
    if arrs is None or not _finite_num(tau) or not 0 < tau < 1:
        return None
    ya, qa = arrs
    u = ya - qa
    return float(np.mean(np.where(u >= 0, tau * u, (tau - 1) * u)))


_DECIMAL = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")


def _parse_tau(key: Any) -> float | None:
    """The tau of a quantile-row key as JS Number(key) reads it for a decimal string; None for anything else."""
    if isinstance(key, bool):
        return None
    if isinstance(key, (int, float, np.integer, np.floating)):
        return float(key)
    if not isinstance(key, str):
        return None
    s = key.strip()
    if s == "":
        return 0.0  # Number('') is 0: never a tau
    if not _DECIMAL.match(s):
        return None
    return float(s)


def _quantile_pairs(quantiles: Mapping[Any, Any]) -> list[tuple[float, float]] | None:
    """(tau, value) pairs of a quantile row sorted by tau; a bad key or a value that is not a finite number (None too) makes it None."""
    if not isinstance(quantiles, Mapping):
        return None
    pairs: list[tuple[float, float]] = []
    for key, q in quantiles.items():
        tau = _parse_tau(key)
        if tau is None or not 0 < tau < 1 or not _finite_num(q):
            return None
        pairs.append((tau, float(q)))
    pairs.sort(key=lambda p: p[0])
    return pairs


def crps_from_quantiles(y: float, quantiles: Mapping[str, float]) -> float | None:
    """CRPS approximated from K quantiles: (2/K) sum pinball(y, q_k, tau_k); a lone median (K = 1) gives |y - q|."""
    pairs = _quantile_pairs(quantiles)
    if pairs is None or len(pairs) == 0 or not _finite_num(y):
        return None
    total = 0.0
    for tau, q in pairs:
        u = y - q
        total += tau * u if u >= 0 else (tau - 1) * u
    return (2 / len(pairs)) * total


def coverage(y: Sequence[float], lo: Sequence[float], hi: Sequence[float]) -> float | None:
    """Share of actuals inside [lo, hi]."""
    arrs = _arrays(y, lo, hi)
    if arrs is None:
        return None
    ya, la, ha = arrs
    return int(np.sum((ya >= la) & (ya <= ha))) / len(ya)


def winkler(y: Sequence[float], lo: Sequence[float], hi: Sequence[float], alpha: float) -> float | None:
    """Winkler score of a central (1 - alpha) interval: width plus 2/alpha times the miss distance, averaged."""
    arrs = _arrays(y, lo, hi)
    if arrs is None or not _finite_num(alpha) or not 0 < alpha < 1:
        return None
    ya, la, ha = arrs
    below = ya < la
    above = (~below) & (ya > ha)
    s = float(np.sum(ha - la)) + float(np.sum((2 / alpha) * (la[below] - ya[below]))) + float(np.sum((2 / alpha) * (ya[above] - ha[above])))
    return s / len(ya)


def _pit(y: float, pairs: list[tuple[float, float]]) -> float:
    """PIT of y under a quantile row: linear interpolation across the grid, 0 below the lowest quantile, 1 above the highest."""
    last = len(pairs) - 1
    if y < pairs[0][1]:
        return 0.0
    if y > pairs[last][1]:
        return 1.0
    k = 0
    while k < last - 1 and y > pairs[k + 1][1]:
        k += 1
    t0, q0 = pairs[k]
    t1, q1 = pairs[k + 1]
    u = t0 + (t1 - t0) * (y - q0) / (q1 - q0) if q1 > q0 else t1
    return min(1.0, max(0.0, u))


def pit_value(y: float, quantiles: Mapping[str, float]) -> float | None:
    """PIT of one actual under one quantile row (the per-row form of pit_ks); None for a malformed row, fewer than two quantiles or a non-finite y."""
    pairs = _quantile_pairs(quantiles)
    if pairs is None or len(pairs) < 2 or not _finite_num(y):
        return None
    return _pit(float(y), pairs)


def pit_ks(y: Sequence[float], quantile_rows: Sequence[Mapping[str, float]]) -> float | None:
    """Kolmogorov distance of the PIT values from the uniform; one quantile row per actual, each with at least two quantiles."""
    arrs = _arrays(y)
    if arrs is None or quantile_rows is None or len(quantile_rows) != len(arrs[0]):
        return None
    ya = arrs[0]
    n = len(ya)
    pits: list[float] = []
    for i in range(n):
        pairs = _quantile_pairs(quantile_rows[i])
        if pairs is None or len(pairs) < 2:
            return None
        pits.append(_pit(float(ya[i]), pairs))
    pits.sort()
    d = 0.0
    for i in range(n):
        d = max(d, (i + 1) / n - pits[i], pits[i] - i / n)
    return d


# ---------------------------------------------------------------------------
# Forecast comparison tests
# ---------------------------------------------------------------------------


def newey_west_variance(d: Sequence[float], lag: int) -> float | None:
    """Long-run variance of d with the Bartlett kernel: g0 + 2 sum_{j<=lag} (1 - j/(lag + 1)) gj, autocovariances over n."""
    arrs = _arrays(d)
    if arrs is None or not _is_int(lag) or lag < 0:
        return None
    lag = int(lag)
    da = arrs[0]
    n = len(da)
    c = da - float(np.mean(da))

    def gamma(j: int) -> float:
        return float(np.dot(c[j:], c[: n - j])) / n

    v = gamma(0)
    for j in range(1, min(lag, n - 1) + 1):
        v += 2 * (1 - j / (lag + 1)) * gamma(j)
    return v


def student_t_two_sided_p(t: float, df: float) -> float:
    """Two-sided Student-t tail P(|T_df| >= |t|) = I_{df/(df + t^2)}(df/2, 1/2)."""
    x = df / (df + t * t)
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    return float(special.betainc(df / 2, 0.5, x))


def diebold_mariano_hln(e1: Sequence[float], e2: Sequence[float], h: int, loss: str) -> DmResult | None:
    """Diebold-Mariano test of equal accuracy on d = L(e1) - L(e2) ('se' squared, otherwise absolute errors).

    Newey-West variance at lag h - 1, the Harvey-Leybourne-Newbold correction
    dm* = dm * sqrt((n + 1 - 2h + h(h - 1)/n)/n), p two-sided from the Student-t with n - 1 degrees of
    freedom. Negative dm favours the first forecast. None when the differential has no variance
    (identical losses) or h is too long for the sample."""
    arrs = _arrays(e1, e2)
    if arrs is None or not _is_int(h) or h < 1:
        return None
    h = int(h)
    a1, a2 = arrs
    n = len(a1)
    if h > n:
        return None
    d = a1 * a1 - a2 * a2 if loss == "se" else np.abs(a1) - np.abs(a2)
    dbar = float(np.mean(d))
    v = newey_west_variance(d, h - 1)
    if v is None or v <= 0 or v <= 1e-24 * dbar * dbar:
        return None
    hln = (n + 1 - 2 * h + (h * (h - 1)) / n) / n
    if hln <= 0:
        return None
    dm = dbar / math.sqrt(v / n)
    dm_star = dm * math.sqrt(hln)
    return DmResult(dm, dm_star, student_t_two_sided_p(dm_star, n - 1), n)


def giacomini_white(d: Sequence[float], h: int = 1) -> GwResult | None:
    """Giacomini-White (2006) conditional predictive ability test on a loss differential d ordered by consecutive origins.

    The test function is h_t = (1, d_{t-h}): the loss differential of the forecast made h origins
    earlier, the latest one whose target month is observed at origin t (for h = 1 the usual
    (1, d_{t-1})). Z_t = h_t * d_t; stat = n * Zbar' Omega^-1 Zbar ~ chi2(2) under equal conditional
    accuracy. Omega is Z'Z/n for h = 1 (the paper's one-step form, n * R^2 of 1 on Z) and the
    demeaned Newey-West estimator with Bartlett weights 1 - j/h up to lag h - 1 beyond (Giacomini's
    reference code, CPAtest.m). d is divided by its standard deviation first (its largest |value|
    when that is 0): the statistic does not depend on the units of d, and so the conditioning check
    (cond(Omega) > 1e12 -> None) flags only a truly singular Omega, never a large price scale.
    None below 3 usable points, for a non-finite d, a bad h, or a singular Omega (a constant d).

    Size at h > 1: ANTI-CONSERVATIVE, and not only in small samples. Bartlett weights at the fixed
    lag h - 1 capture about two thirds of the long-run variance of an overlapping-forecast
    differential (an equal-weight MA(h - 1): 0.70 at h = 3, 0.68 at h = 6, 0.67 at h = 12), so the
    over-rejection does not vanish as n grows. Measured (data/scratch/stage8/verify-py-core,
    probe_gw_kernel.py and probe_gw_multistep.py: 500 replications of an exact null, squared-loss
    differentials of overlapping h-step errors, Monte Carlo error about +-0.013), the rejection rate
    at a nominal 5 %: h = 1 0.03-0.06 (nominal); h = 3 0.07-0.11; h = 6 0.09-0.12; h = 12 0.10-0.12
    at n = 300 and 0.17 at n = 90 (the real backtest's size); a Gaussian MA(h - 1) null gave 0.11-0.34,
    and the truncated kernel is no cure (0.23 at h = 12, n = 90). Read gw_p_futures at h > 1 as
    roughly twice its nominal size. The promotion gate never reads it (rRMSE and DM/HLN vs futures,
    facts 2.7) and the Outlook view shows dm_p and pt_p, not gw_p."""
    arrs = _arrays(d)
    if arrs is None or not _is_int(h) or h < 1:
        return None
    h = int(h)
    da = arrs[0]
    if len(da) - h < 3:
        return None
    scale = float(np.std(da))
    if not scale > 0:
        scale = float(np.max(np.abs(da)))
        if not scale > 0:
            return None  # d is 0 throughout: no differential to test
    da = da / scale
    dt = da[h:]
    z = np.column_stack([dt, da[:-h] * dt])
    n = len(z)
    zbar = z.mean(axis=0)
    if h == 1:
        omega = z.T @ z / n
    else:
        zc = z - zbar
        omega = zc.T @ zc / n
        for j in range(1, min(h - 1, n - 1) + 1):
            g = zc[j:].T @ zc[:-j] / n
            omega = omega + (1 - j / h) * (g + g.T)
    try:
        np.linalg.cholesky(omega)
        if np.linalg.cond(omega) > 1e12:
            return None
        stat = float(n * zbar @ np.linalg.solve(omega, zbar))
    except np.linalg.LinAlgError:
        return None
    if not math.isfinite(stat) or stat < 0:
        return None
    return GwResult(stat, float(stats.chi2.sf(stat, 2)), n)


# ---------------------------------------------------------------------------
# Moving-block bootstrap
# ---------------------------------------------------------------------------


def _quantile_sorted(sorted_values: Sequence[float], q: float) -> float:
    """Quantile of an ASCENDING sorted sample with linear interpolation (rng.ts quantile)."""
    n = len(sorted_values)
    if n == 0:
        return math.nan
    if n == 1:
        return float(sorted_values[0])
    pos = min(max(q, 0.0), 1.0) * (n - 1)
    lo = math.floor(pos)
    hi = min(lo + 1, n - 1)
    w = pos - lo
    return float(sorted_values[lo]) * (1 - w) + float(sorted_values[hi]) * w


def _bootstrap_params_ok(n: int, block_len: Any, b: Any, seed: Any) -> bool:
    return _is_int(block_len) and 1 <= block_len <= n and _is_int(b) and b >= 1 and _is_int(seed)


def block_bootstrap_indices(n: int, block_len: int, b: int, seed: int) -> np.ndarray:
    """Index matrix (b, n) of moving-block resamples: ceil(n/block_len) blocks of consecutive indices per row, starts uniform on [0, n - block_len], truncated to n.

    Seeded with numpy default_rng(seed mod 2**32). Raises ValueError for parameters block_bootstrap_ci would refuse."""
    if not _is_int(n) or n < 1 or not _bootstrap_params_ok(int(n), block_len, b, seed):
        raise ValueError(f"block_bootstrap_indices: bad parameters n={n!r} block_len={block_len!r} b={b!r} seed={seed!r}")
    n, block_len, b = int(n), int(block_len), int(b)
    rng = np.random.default_rng(int(seed) % 2**32)
    blocks = -(-n // block_len)
    starts = rng.integers(0, n - block_len + 1, size=(b, blocks))
    idx = (starts[:, :, None] + np.arange(block_len)[None, None, :]).reshape(b, blocks * block_len)
    return idx[:, :n]


def block_bootstrap_ci(
    values: Sequence[float],
    block_len: int,
    b: int,
    seed: int,
    statistic: Callable[[np.ndarray], float | None],
) -> BootstrapCi | None:
    """Moving-block bootstrap percentile interval (2.5 / 97.5) of a statistic over a dependent series.

    `b` resamples of ceil(n/block_len) blocks of consecutive values (block_bootstrap_indices).
    Resamples on which the statistic is None or non-finite are dropped; None when none survives,
    when the statistic is None on the series itself, or for a bad block length, count or seed."""
    arrs = _arrays(values)
    if arrs is None:
        return None
    va = arrs[0]
    n = len(va)
    if not _bootstrap_params_ok(n, block_len, b, seed):
        return None
    estimate = statistic(va.copy())
    if estimate is None or not _finite_num(estimate):
        return None
    reps: list[float] = []
    for row in block_bootstrap_indices(n, block_len, b, seed):
        v = statistic(va[row])
        if v is not None and _finite_num(v):
            reps.append(float(v))
    if not reps:
        return None
    reps.sort()
    return BootstrapCi(_quantile_sorted(reps, 0.025), _quantile_sorted(reps, 0.975), float(estimate))


def block_bootstrap_ci_vec(
    columns: Sequence[Sequence[float]],
    block_len: int,
    b: int,
    seed: int,
    statistic: Callable[..., np.ndarray],
) -> BootstrapCi | None:
    """Vectorised, paired form of block_bootstrap_ci: the same index matrix resamples every column together.

    `statistic(*cols)` receives each column as a 2-D array (rows = resamples) and returns one value per
    row (NaN or inf drops the row); the estimate is the statistic on the columns as one row. With a
    single column and a statistic that agrees with the scalar one, the interval equals
    block_bootstrap_ci exactly (same indices). None under the same conditions."""
    if len(columns) == 0:
        return None
    arrs = _arrays(*columns)
    if arrs is None:
        return None
    n = len(arrs[0])
    if not _bootstrap_params_ok(n, block_len, b, seed):
        return None
    est = np.asarray(statistic(*[a[None, :] for a in arrs]), dtype=float).reshape(-1)
    if est.size != 1 or not math.isfinite(float(est[0])):
        return None
    idx = block_bootstrap_indices(n, block_len, b, seed)
    reps = np.asarray(statistic(*[a[idx] for a in arrs]), dtype=float).reshape(-1)
    reps = np.sort(reps[np.isfinite(reps)])
    if reps.size == 0:
        return None
    return BootstrapCi(_quantile_sorted(reps, 0.025), _quantile_sorted(reps, 0.975), float(est[0]))
