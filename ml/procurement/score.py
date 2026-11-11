"""Scoring of the forecast tournament (facts.md section 4): the backtest's score rows, tests and forecast
value added (score_backtest), and the live vintages' scores of the `score` command (score_live).

Score rows, per method x window (expanding, fixed):
  - a HORIZON row per h = 1..12 (bucket = horizon_bucket_of(h)) over the origins scored at h, and a BUCKET
    row per bucket h1, h1-3, h4-6, h7-12, all (horizon null) over the (origin, h) pairs of the bucket's
    horizons, pooled in (origin, horizon) order;
  - metrics SCORE_METRICS (facts.md section 4, in that order; tracking_signal, fva and pva_php are not
    score rows), plus gw_p_futures on the FIXED window's horizon rows only. Conventions of metrics.py:
    e = y - f, ratios as fractions, None (JSON null) where a metric cannot be computed, with its n.
      mase / rmsse   m = 12, in-sample = the training window of the FIRST backtest origin (both windows:
                     window_start(i0, window) .. i0)
      theil_u2       textbook U2 against the no-change forecast (f_bench = the origin month's value)
      rrmse_futures  RMSE(method) / RMSE(futures) with the moving-block bootstrap CI (block = h on a
                     horizon row, BUCKET_BLOCK = 12 on a bucket row, --bootstrap draws, --seed), paired:
                     one index matrix resamples both error columns
      skill_naive    1 - RMSE(method) / RMSE(naive), its CI the same way
      skill_futures  1 - rrmse_futures; its CI is (1 - hi, 1 - lo) of rrmse_futures' CI, which is exactly
                     the percentile CI of the statistic 1 - ratio on the same draws
      dir_acc, pt_p  the PT "move > 0" indicator against the origin month's value
      pinball        the mean over the seven taus of the mean pinball loss; crps the mean of the per-row
                     CRPS; cov80 / cov90 the share inside 0.1-0.9 / 0.05-0.95; winkler80 / winkler90;
                     pit_ks - all over the rows that hold the seven quantiles (n = those rows)
      dm_p_naive /   DM/HLN p (squared loss). Horizon row: the horizon's differential, Newey-West lag
      dm_p_futures   h - 1. Bucket row: the per-origin MEAN differential across the bucket's horizons,
                     over the origins scored at every horizon of the bucket (scored at its largest), lag =
                     the largest horizon - 1, n = those origins (dm_on_differential)
      gw_p_futures   Giacomini-White p on the fixed window's horizon differential, ordered by origin
  - regime rows: mae per method, window expanding, bucket 'all', regime el_nino | la_nina | neutral (the
    regime of the ORIGIN, regimes.csv), pooled over every horizon.
  `benchmark` names the comparator of a relative metric (METRIC_BENCHMARK), else null.
Tests rows (the stored key has no window): dm_hln method vs futures and vs naive per horizon on the
EXPANDING window (statistic = the HLN-corrected dm*, loss 'se'); pt per (method, horizon) with methodB =
'naive' on the expanding window; gw method vs futures per horizon on the FIXED window (loss 'se'). A
method is never tested against itself. The RESULT schema requires a loss on every test row and PT has
none: pt rows carry PT_LOSS ('se') as a placeholder.
FVA (expanding window): for h1-3, h4-6, h7-12 the pooled MAE of naive -> futures -> stat (the lowest-MAE
of ets / theta / arimax in that bucket) -> ml (lgbm) -> ensemble, deltaVsPrev = value - previous step's
(null when either is null); override and committee are omitted (no overrides exist).
PURE: numpy and metrics.py over arrays; no I/O.
"""
from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from procurement import metrics as MX
from procurement.data import (
    FORECAST_METHOD_IDS,
    HORIZON_BUCKETS,
    HORIZONS,
    QUANTILE_KEYS,
    QUANTILES,
    WINDOWS,
    LiveRow,
    bucket_horizons,
    horizon_bucket_of,
    month_end,
    window_start,
)

SCORE_METRICS: tuple[str, ...] = (
    "me", "pct_bias", "mae", "rmse", "mape", "smape", "wape", "mase", "rmsse", "theil_u2", "rrmse_futures",
    "skill_naive", "skill_futures", "dir_acc", "pt_p", "pinball", "crps", "cov80", "cov90", "winkler80",
    "winkler90", "pit_ks", "dm_p_naive", "dm_p_futures",
)
GW_METRIC = "gw_p_futures"
METRIC_BENCHMARK: dict[str, str] = {
    "theil_u2": "naive",
    "rrmse_futures": "futures",
    "skill_naive": "naive",
    "skill_futures": "futures",
    "dm_p_naive": "naive",
    "dm_p_futures": "futures",
    "gw_p_futures": "futures",
}
REGIMES_SCORED: tuple[str, ...] = ("el_nino", "la_nina", "neutral")
MASE_SEASON = 12
BUCKET_BLOCK = 12
FVA_BUCKETS: tuple[str, ...] = ("h1-3", "h4-6", "h7-12")
STAT_MEMBERS: tuple[str, ...] = ("ets", "theta", "arimax")
ML_MEMBER = "lgbm"
PT_LOSS = "se"
_TAU = np.asarray(QUANTILES, dtype=float)
_K10, _K90, _K05, _K95 = (QUANTILE_KEYS.index(k) for k in ("0.1", "0.9", "0.05", "0.95"))


def _f(x: Any) -> float | None:
    """A finite float or None (a JSON number or null)."""
    if x is None:
        return None
    v = float(x)
    return v if math.isfinite(v) else None


# ---------------------------------------------------------------------------
# Diebold-Mariano on a ready-made loss differential (the bucket rows)
# ---------------------------------------------------------------------------


def dm_on_differential(d: Sequence[float], h: int) -> MX.DmResult | None:
    """DM/HLN on a loss differential d, exactly diebold_mariano_hln's arithmetic after it forms d: Newey-West lag h - 1,
    HLN factor with h, two-sided Student-t p with n - 1 df. None below 3 points, for a non-finite d, h outside 1..n,
    no variance, or an HLN factor <= 0. dm_on_differential(e1**2 - e2**2, h) == diebold_mariano_hln(e1, e2, h, 'se')."""
    arr = np.asarray(d, dtype=float).reshape(-1)
    n = arr.size
    if n < 3 or not bool(np.all(np.isfinite(arr))) or not isinstance(h, (int, np.integer)) or isinstance(h, bool) or h < 1 or h > n:
        return None
    h = int(h)
    dbar = float(np.mean(arr))
    v = MX.newey_west_variance(arr, h - 1)
    if v is None or v <= 0 or v <= 1e-24 * dbar * dbar:
        return None
    hln = (n + 1 - 2 * h + (h * (h - 1)) / n) / n
    if hln <= 0:
        return None
    dm = dbar / math.sqrt(v / n)
    dm_star = dm * math.sqrt(hln)
    return MX.DmResult(dm, dm_star, MX.student_t_two_sided_p(dm_star, n - 1), n)


# ---------------------------------------------------------------------------
# Arrays of a run
# ---------------------------------------------------------------------------


@dataclass
class RunArrays:
    """One method in one window as arrays over (origin position, horizon): point (O, H), quantiles (O, H, 7) with NaN where absent."""

    method: str
    window: str
    point: np.ndarray
    q: np.ndarray


def run_arrays(method: str, window: str, point: np.ndarray, rows: Sequence[Sequence[Mapping[str, float]]]) -> RunArrays:
    """A run's reported rows as arrays: point (O, H) and quantiles (O, H, 7), NaN where a tau is absent."""
    O = len(rows)
    q = np.full((O, HORIZONS, len(QUANTILE_KEYS)), np.nan)
    for pos in range(O):
        for h in range(HORIZONS):
            r = rows[pos][h]
            for k, key in enumerate(QUANTILE_KEYS):
                if key in r:
                    q[pos, h, k] = r[key]
    return RunArrays(method, window, np.asarray(point, dtype=float), q)


@dataclass
class Truth:
    """The actuals of the backtest origins: y at the target (O, H; NaN where not observed), the origin values (O,), the origin months."""

    y_target: np.ndarray
    y_origin: np.ndarray
    origins: list[int]
    labels: list[str]
    insample: dict[str, np.ndarray]


def truth_of(y: np.ndarray, months: Sequence[str], origins: Sequence[int], windows: Sequence[str]) -> Truth:
    """The actuals the backtest is scored on: y at origin + h (NaN once beyond the series), the origin values, and each
    window's in-sample history of the FIRST origin (the mase / rmsse scale)."""
    y = np.asarray(y, dtype=float)
    n = y.size
    O = len(origins)
    yt = np.full((O, HORIZONS), np.nan)
    for pos, i in enumerate(origins):
        for h in range(1, HORIZONS + 1):
            if i + h <= n - 1:
                yt[pos, h - 1] = y[i + h]
    i0 = origins[0] if origins else 0
    insample = {w: np.asarray(y[window_start(i0, w) : i0 + 1], dtype=float) for w in windows}
    return Truth(yt, np.asarray([y[i] for i in origins], dtype=float), list(origins), [month_end(months[i]) for i in origins], insample)


# ---------------------------------------------------------------------------
# Metric blocks
# ---------------------------------------------------------------------------

Pairs = tuple[np.ndarray, np.ndarray]  # (origin positions, horizon indices 0..H-1)


def _pairs_horizon(truth: Truth, h: int) -> Pairs:
    pos = np.flatnonzero(np.isfinite(truth.y_target[:, h - 1]))
    return pos, np.full(pos.size, h - 1, dtype=int)


def _pairs_bucket(truth: Truth, hs: Sequence[int]) -> Pairs:
    P: list[int] = []
    H: list[int] = []
    for pos in range(truth.y_target.shape[0]):
        for h in hs:
            if math.isfinite(truth.y_target[pos, h - 1]):
                P.append(pos)
                H.append(h - 1)
    return np.asarray(P, dtype=int), np.asarray(H, dtype=int)


def _ratio_stat(em: np.ndarray, eb: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.sqrt(np.mean(em * em, axis=1)) / np.sqrt(np.mean(eb * eb, axis=1))


def _skill_stat(em: np.ndarray, eb: np.ndarray) -> np.ndarray:
    return 1.0 - _ratio_stat(em, eb)


def _ci(em: np.ndarray, eb: np.ndarray, block: int, draws: int, seed: int, stat: Callable[..., np.ndarray]) -> tuple[float | None, float | None]:
    if draws < 1 or em.size < 3 or block > em.size:
        return None, None
    ci = MX.block_bootstrap_ci_vec([em, eb], block, draws, seed, stat)
    return (None, None) if ci is None else (_f(ci.lo), _f(ci.hi))


def _quantile_metrics(y: np.ndarray, q: np.ndarray) -> dict[str, tuple[float | None, int]]:
    """pinball, crps, cov80, cov90, winkler80, winkler90, pit_ks over the rows holding the seven quantiles."""
    full = np.all(np.isfinite(q), axis=1)
    yy, qq = y[full], q[full]
    n = int(yy.size)
    out: dict[str, tuple[float | None, int]] = {}
    pins = [MX.pinball(yy, qq[:, k], float(t)) for k, t in enumerate(_TAU)]
    out["pinball"] = (None if n < 3 or any(p is None for p in pins) else float(np.mean(pins)), n)  # type: ignore[arg-type]
    rows = [dict(zip(QUANTILE_KEYS, map(float, r))) for r in qq]
    crps = [MX.crps_from_quantiles(float(a), r) for a, r in zip(yy, rows)]
    out["crps"] = (None if n < 3 or any(c is None for c in crps) else float(np.mean(crps)), n)  # type: ignore[arg-type]
    out["cov80"] = (_f(MX.coverage(yy, qq[:, _K10], qq[:, _K90])), n)
    out["cov90"] = (_f(MX.coverage(yy, qq[:, _K05], qq[:, _K95])), n)
    out["winkler80"] = (_f(MX.winkler(yy, qq[:, _K10], qq[:, _K90], 0.2)), n)
    out["winkler90"] = (_f(MX.winkler(yy, qq[:, _K05], qq[:, _K95], 0.1)), n)
    out["pit_ks"] = (_f(MX.pit_ks(yy, rows)) if n >= 3 else None, n)
    return out


def _metric_block(
    y: np.ndarray,
    f: np.ndarray,
    y_prev: np.ndarray,
    f_naive: np.ndarray,
    f_fut: np.ndarray,
    q: np.ndarray,
    insample: np.ndarray,
    block: int,
    draws: int,
    seed: int,
) -> dict[str, tuple[float | None, int, float | None, float | None]]:
    """Every SCORE_METRICS value but the DM p's: {metric: (value, n, ciLo, ciHi)}."""
    n = int(y.size)
    out: dict[str, tuple[float | None, int, float | None, float | None]] = {}

    def put(metric: str, value: Any, count: int = n, lo: float | None = None, hi: float | None = None) -> None:
        out[metric] = (_f(value), int(count), lo, hi)

    put("me", MX.me(y, f))
    put("pct_bias", MX.pct_bias(y, f))
    put("mae", MX.mae(y, f))
    rm = MX.rmse(y, f)
    put("rmse", rm)
    try:
        put("mape", MX.mape(y, f))
    except ValueError:
        put("mape", None)
    put("smape", MX.smape(y, f))
    put("wape", MX.wape(y, f))
    put("mase", MX.mase(y, f, insample, MASE_SEASON))
    put("rmsse", MX.rmsse(y, f, insample, MASE_SEASON))
    put("theil_u2", MX.theil_u2(y, f, y_prev))
    em, en, ef = y - f, y - f_naive, y - f_fut
    rr = MX.rrmse(y, f, f_fut)
    lo, hi = _ci(em, ef, block, draws, seed, _ratio_stat) if rr is not None else (None, None)
    put("rrmse_futures", rr, n, lo, hi)
    rn = MX.rmse(y, f_naive)
    sn = MX.skill(rm, rn) if rm is not None and rn is not None else None
    slo, shi = _ci(em, en, block, draws, seed, _skill_stat) if sn is not None else (None, None)
    put("skill_naive", sn, n, slo, shi)
    put("skill_futures", None if rr is None else 1.0 - rr, n, None if hi is None else 1.0 - hi, None if lo is None else 1.0 - lo)
    put("dir_acc", MX.directional_accuracy(y_prev, y, f))
    pt = MX.pesaran_timmermann(y_prev, y, f)
    put("pt_p", None if pt is None else pt.p)
    for metric, (value, count) in _quantile_metrics(y, q).items():
        put(metric, value, count)
    return out


def _row(method: str, window: str, horizon: int | None, bucket: str, metric: str, value: float | None, n: int, lo: float | None = None, hi: float | None = None, regime: str | None = None) -> dict[str, Any]:
    return {
        "method": method,
        "window": window,
        "horizon": horizon,
        "bucket": bucket,
        "metric": metric,
        "value": _f(value),
        "ciLo": _f(lo),
        "ciHi": _f(hi),
        "n": int(n),
        "benchmark": METRIC_BENCHMARK.get(metric) if regime is None else None,
        "regime": regime,
    }


# ---------------------------------------------------------------------------
# The backtest's scores, tests and FVA
# ---------------------------------------------------------------------------


@dataclass
class Scored:
    scores: list[dict[str, Any]]
    tests: list[dict[str, Any]]
    fva: list[dict[str, Any]]


def _order(key: tuple[str, str]) -> tuple[int, int]:
    return FORECAST_METHOD_IDS.index(key[0]), WINDOWS.index(key[1])


def score_backtest(
    runs: Mapping[tuple[str, str], RunArrays],
    truth: Truth,
    regimes: Mapping[str, str],
    *,
    draws: int,
    seed: int,
) -> Scored:
    """The score rows, tests and FVA of facts.md section 4 for the runs {(method, window): RunArrays} on the same origins."""
    scores: list[dict[str, Any]] = []
    tests: list[dict[str, Any]] = []
    for method, window in sorted(runs, key=_order):
        r = runs[(method, window)]
        naive = runs.get(("naive", window))
        fut = runs.get(("futures", window))
        if naive is None or fut is None:
            raise ValueError(f"score_backtest: the {window} window lacks the naive or futures run every relative metric needs")
        # Horizon rows.
        for h in range(1, HORIZONS + 1):
            pos, hix = _pairs_horizon(truth, h)
            y = truth.y_target[pos, hix]
            block = _metric_block(y, r.point[pos, hix], truth.y_origin[pos], naive.point[pos, hix], fut.point[pos, hix], r.q[pos, hix], truth.insample[window], max(h, 1), draws, seed)
            bucket = horizon_bucket_of(h) or "all"
            for metric in SCORE_METRICS[:-2]:
                v, n, lo, hi = block[metric]
                scores.append(_row(method, window, h, bucket, metric, v, n, lo, hi))
            em = y - r.point[pos, hix]
            for metric, other in (("dm_p_naive", naive), ("dm_p_futures", fut)):
                dm = MX.diebold_mariano_hln(em, y - other.point[pos, hix], h, "se")
                scores.append(_row(method, window, h, bucket, metric, None if dm is None else dm.p, pos.size))
            if window == "fixed":
                d = em * em - (y - fut.point[pos, hix]) ** 2
                gw = MX.giacomini_white(d, h)
                scores.append(_row(method, window, h, bucket, GW_METRIC, None if gw is None else gw.p, gw.n if gw is not None else max(0, pos.size - h)))
        # Bucket rows.
        for b in HORIZON_BUCKETS:
            hs = bucket_horizons(b)
            pos, hix = _pairs_bucket(truth, hs)
            y = truth.y_target[pos, hix]
            block = _metric_block(y, r.point[pos, hix], truth.y_origin[pos], naive.point[pos, hix], fut.point[pos, hix], r.q[pos, hix], truth.insample[window], BUCKET_BLOCK, draws, seed)
            for metric in SCORE_METRICS[:-2]:
                v, n, lo, hi = block[metric]
                scores.append(_row(method, window, None, b, metric, v, n, lo, hi))
            full = np.flatnonzero(np.isfinite(truth.y_target[:, max(hs) - 1]))
            for metric, other in (("dm_p_naive", naive), ("dm_p_futures", fut)):
                if full.size:
                    cols = np.asarray(hs) - 1
                    yy = truth.y_target[np.ix_(full, cols)]
                    d = np.mean((yy - r.point[np.ix_(full, cols)]) ** 2 - (yy - other.point[np.ix_(full, cols)]) ** 2, axis=1)
                    dm = dm_on_differential(d, max(hs))
                else:
                    dm = None
                scores.append(_row(method, window, None, b, metric, None if dm is None else dm.p, int(full.size)))
        # Regime rows (expanding window).
        if window == "expanding":
            pos, hix = _pairs_bucket(truth, bucket_horizons("all"))
            labels = np.asarray([regimes.get(truth.labels[p], "unknown") for p in pos], dtype=object)
            for regime in REGIMES_SCORED:
                sel = labels == regime
                y = truth.y_target[pos[sel], hix[sel]]
                scores.append(_row(method, window, None, "all", "mae", MX.mae(y, r.point[pos[sel], hix[sel]]), int(sel.sum()), regime=regime))
    # Tests.
    for method in [m for m in FORECAST_METHOD_IDS if (m, "expanding") in runs or (m, "fixed") in runs]:
        for h in range(1, HORIZONS + 1):
            pos, hix = _pairs_horizon(truth, h)
            y = truth.y_target[pos, hix]
            exp = runs.get((method, "expanding"))
            if exp is not None:
                em = y - exp.point[pos, hix]
                for other in ("futures", "naive"):
                    if other == method:
                        continue
                    dm = MX.diebold_mariano_hln(em, y - runs[(other, "expanding")].point[pos, hix], h, "se")
                    tests.append(_test(method, other, h, "dm_hln", None if dm is None else dm.dm_star, None if dm is None else dm.p, dm.n if dm is not None else pos.size))
                if method != "naive":
                    pt = MX.pesaran_timmermann(truth.y_origin[pos], y, exp.point[pos, hix])
                    tests.append(_test(method, "naive", h, "pt", None if pt is None else pt.stat, None if pt is None else pt.p, pos.size, PT_LOSS))
            fix = runs.get((method, "fixed"))
            if fix is not None and method != "futures":
                d = (y - fix.point[pos, hix]) ** 2 - (y - runs[("futures", "fixed")].point[pos, hix]) ** 2
                gw = MX.giacomini_white(d, h)
                tests.append(_test(method, "futures", h, "gw", None if gw is None else gw.stat, None if gw is None else gw.p, gw.n if gw is not None else max(0, pos.size - h)))
    return Scored(scores, tests, fva_rows(scores))


def _test(a: str, b: str, h: int, test: str, stat: float | None, p: float | None, n: int, loss: str = "se") -> dict[str, Any]:
    return {"methodA": a, "methodB": b, "horizon": int(h), "test": test, "statistic": _f(stat), "pValue": _f(p), "n": int(n), "loss": loss}


def fva_rows(scores: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The FVA stairstep from the expanding window's bucket 'mae' rows (see the module doc); [] without an expanding run."""
    mae = {(s["method"], s["bucket"]): s for s in scores if s["window"] == "expanding" and s["horizon"] is None and s["regime"] is None and s["metric"] == "mae"}
    if not mae:
        return []
    out: list[dict[str, Any]] = []
    for b in FVA_BUCKETS:
        stat = [m for m in STAT_MEMBERS if (m, b) in mae and mae[(m, b)]["value"] is not None]
        best = min(stat, key=lambda m: (mae[(m, b)]["value"], STAT_MEMBERS.index(m))) if stat else None
        steps = (("naive", "naive"), ("futures", "futures"), ("stat", best), ("ml", ML_MEMBER), ("ensemble", "ensemble"))
        prev: float | None = None
        for k, (step, method) in enumerate(steps):
            row = mae.get((method, b)) if method else None
            value = None if row is None else row["value"]
            n = 0 if row is None else int(row["n"])
            delta = None if k == 0 or value is None or prev is None else value - prev
            out.append({"bucket": b, "step": step, "metric": "mae", "value": _f(value), "deltaVsPrev": _f(delta), "n": n})
            prev = value
    return out


# ---------------------------------------------------------------------------
# Live vintages (the `score` command)
# ---------------------------------------------------------------------------


def score_live(live: Sequence[LiveRow], actuals: Mapping[str, float]) -> tuple[list[dict[str, Any]], list[str]]:
    """One LiveScore per live vintage whose target month has an actual (shared/procurement/forecast.ts LiveScore), and the warnings."""
    out: list[dict[str, Any]] = []
    no_actual = 0
    no_point = 0
    for r in live:
        a = actuals.get(r.target_month)
        if a is None:
            no_actual += 1
            continue
        if r.point is None:
            no_point += 1
            continue
        e = float(a) - float(r.point)
        q = {k: float(v) for k, v in r.quantiles.items()}
        pinball = {k: v for k, v in ((k, MX.pinball_loss(float(a), q[k], float(k))) for k in QUANTILE_KEYS if k in q) if v is not None}
        crps = MX.crps_from_quantiles(float(a), q) if q else None
        in80 = (q["0.1"] <= a <= q["0.9"]) if "0.1" in q and "0.9" in q else None
        in90 = (q["0.05"] <= a <= q["0.95"]) if "0.05" in q and "0.95" in q else None
        out.append(
            {
                "liveId": int(r.live_id),
                "actual": float(a),
                "error": e,
                "absErr": abs(e),
                "pctErr": _f(e / a) if a else None,
                "pinball": {k: float(v) for k, v in pinball.items()},
                "crps": _f(crps),
                "in80": in80,
                "in90": in90,
                "pit": _f(MX.pit_value(float(a), q)) if q else None,
            }
        )
    warnings: list[str] = []
    if no_actual:
        warnings.append(f"score: {no_actual} of {len(live)} live vintage(s) have no actual yet (not scored)")
    if no_point:
        warnings.append(f"score: {no_point} of {len(live)} live vintage(s) carry no point (not scored)")
    return out, warnings
