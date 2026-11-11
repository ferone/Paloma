"""The rolling-origin backtest and the live forecast of facts.md sections 2.5 - 2.7 and 4 (lite mode).

THE PROTOCOL (run_backtest):
  - Origins. One set for every method and window: the candidate origins scored at h = 1 (every candidate
    origin but the live one, DataFolder.origins_for(1)), ascending; --max-origins N keeps the FIRST N (a
    quick run whose every origin is scored at every horizon; said in the warnings). Every method forecasts
    h = 1 .. 12 at every one of them, so a P50 path is whole (the hedgehog) even where its later months are
    not observed yet; only observed pairs are scored (score.py).
  - Windows. 'expanding' trains on every month <= the origin, 'fixed' on the last FIXED_WINDOW_MONTHS
    (data.window_start). The benchmarks' empirical quantiles use the same window (min_index).
  - Order and budget. The benchmarks run first and always (naive and futures are run even when --methods
    omits them: every relative metric needs them, and the warnings say so). Then the models in the fixed
    order ets, theta, arimax, lgbm, then the ensemble, each as one pass per window (expanding, fixed). The
    budget is checked before every pass, i.e. after the previous one: once the elapsed time exceeds
    --budget-sec the remaining passes are skipped, never started, and one warning names them. A skipped
    method has no points and no scores in that window.
  - Fills. A model that cannot forecast an origin (FitError or any other exception) is filled with the
    no-change forecast of that origin and window - the naive benchmark's point and quantiles - and counted
    per method and window in the warnings with the first reason (the fev-bench rule). The benchmarks' own
    fills (a futures cell without a close, a WASDE pair without a vintage) are counted by
    benchmarks.summarize(). A model whose OWN answer is the no-change point is not a fill but is counted
    too: the runner names those horizons in PathForecast.info['no_change_h'] (lgbm: a zero predicted
    median log change - an intercept-only model or a leaf balanced around no change), the cells are marked
    in MethodRun.no_change and the runner's notes() word them (lgbm also counts its split-less and
    one-round fits, models_ml).
  - Refits. ets and theta re-estimate at EVERY origin (a fit costs about 0.1 s); arimax and lgbm re-estimate
    at the origins whose position in the origin list is a multiple of --refit and carry their parameters /
    trees in between (models_stats.Arimax, models_ml.QuantileGbm). A refit that fails is a counted fill at
    its origin and leaves the last successful fit in force, whole (arimax: parameters, drivers and their
    scaling together; counted in its notes), until the next scheduled refit (with no successful fit yet,
    the next origin refits).
  - Conformal. Every method's 0.1/0.9 and 0.05/0.95 pairs pass through adaptive conformal inference, one
    stream per (method, horizon, window) over the ascending origins (conformal.AciCalibrator: a residual
    enters only once its target month is observed at the origin); the reported quantiles are the adjusted
    ones, the 0.25/0.5/0.75 the model's own.
  - Ensemble. At each origin and horizon: the median of the member points and the Vincentized quantiles of
    the members' REPORTED (adjusted) rows (ensemble.ensemble), members = the models that ran in that window;
    then its own conformal stream. A member's no-change answer at a point - a fill after a failed fit, or
    its own no-change point (MethodRun.no_change) - stays in that point's median and quantile means (the
    members are the models that ran) and is counted: one warning per window names how many ensemble points
    include one, per member and kind (_ensemble_notes).
  - Calibration hand-over. The expanding-window streams' states (AciCalibrator.state(), keyed by month index
    from the first target month) are returned so run.py can write them beside the RESULT for
    `forecast --calibration` (the RESULT schema is strict: they cannot live inside it; run.py ties the
    two files together with the sidecar's sha256 in the RESULT's params, CALIBRATION_VERSION 2).
THE LIVE FORECAST (run_forecast): the same methods at the live origin (the month-end of the last target
month), trained on the expanding window, window 'live'; each conformal stream continues from the
backtest's state when one is given, else the bands are the models' own (said in the warnings).
Every random draw is seeded from (--seed, origin index, window): two runs give the same bytes.
"""
from __future__ import annotations

import math
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np

from procurement.benchmarks import BenchmarkForecast, Benchmarks
from procurement.benchmarks import summarize as summarize_benchmarks
from procurement.conformal import AciCalibrator
from procurement.conformal import summarize as summarize_aci
from procurement.data import (
    BENCHMARK_METHODS,
    FORECAST_METHOD_IDS,
    HORIZONS,
    QUANTILE_KEYS,
    WINDOWS,
    DataFolder,
    month_add,
    month_end,
    months_between,
    window_start,
)
from procurement.ensemble import EnsembleForecast, ensemble
from procurement.ensemble import summarize as summarize_ensemble
from procurement import models_ml
from procurement.models_ml import Features, QuantileGbm, build_features
from procurement.models_stats import Arimax, FitError, PathForecast, ets_forecast, theta_forecast

MODEL_METHODS: tuple[str, ...] = ("ets", "theta", "arimax", "lgbm")
ENSEMBLE = "ensemble"
LITE_METHODS: tuple[str, ...] = BENCHMARK_METHODS + MODEL_METHODS + (ENSEMBLE,)
REFERENCE_BENCHMARKS: tuple[str, ...] = ("naive", "futures")
NOT_LITE: dict[str, str] = {
    "chronos": "Chronos-2 is not run in lite mode (facts.md section 2.1)",
    "override": "an analyst override is not a forecasting method of the pipeline",
    "committee": "a committee view is not a forecasting method of the pipeline",
}
DEFAULT_REFIT = 12
DEFAULT_BOOTSTRAP = 1000
DEFAULT_BUDGET_SEC = 1800.0
DEFAULT_SEED = 7
WINDOW_CODES: dict[str, int] = {"expanding": 0, "fixed": 1, "live": 2}
CALIBRATION_KIND = "aci-state"
CALIBRATION_VERSION = 2  # 2: the sidecar names its RESULT file (resultFile) and the RESULT carries the sidecar's sha256


# ---------------------------------------------------------------------------
# Inputs shared by the passes
# ---------------------------------------------------------------------------


class Context:
    """What every pass reads from a loaded folder: the target, its log, the benchmarks and the as-of covariate panel."""

    def __init__(self, folder: DataFolder) -> None:
        self.folder = folder
        self.months: tuple[str, ...] = folder.target.months
        self.y = np.asarray(folder.target.y, dtype=float)
        self.n = self.y.size
        with np.errstate(invalid="ignore", divide="ignore"):
            self.log_y = np.log(self.y)
        self.bench = Benchmarks(folder)
        self.cov_names: tuple[str, ...] = folder.covariates.names
        # Row k = the as-of covariate row at the end of month k - 1 (row 0: the month before the first;
        # row n: the end of the last month, i.e. the live origin). Both arimax and lgbm read it.
        first = self.months[0] if self.months else None
        if first is None:
            self.panel = np.empty((1, len(self.cov_names)))
        else:
            frame = folder.covariates.panel([month_add(first, -1)] + list(self.months), self.cov_names)
            self.panel = frame.to_numpy(dtype=float)
        self._features: Features | None = None

    @property
    def features(self) -> Features:
        if self._features is None:
            self._features = build_features(self.log_y, self.months, self.panel, self.cov_names)
        return self._features

    def origin_label(self, i: int) -> str:
        return month_end(self.months[i])

    def target_month(self, i: int, h: int) -> str:
        return month_add(self.months[i], h)


class Runner(Protocol):
    """One model in one window: forecast(i, ws, refit) -> PathForecast (raises on failure); notes() -> warning sentences."""

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast: ...

    def notes(self) -> list[str]: ...


RunnerFactory = Callable[[Context, str, int], Runner]


class _EtsRunner:
    def __init__(self, ctx: Context, window: str, seed: int) -> None:
        self.ctx, self.code, self.seed = ctx, WINDOW_CODES[window], seed

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast:
        return ets_forecast(self.ctx.log_y[ws : i + 1], seed=(self.seed, i, self.code))

    def notes(self) -> list[str]:
        return []


class _ThetaRunner:
    def __init__(self, ctx: Context, window: str, seed: int) -> None:
        self.ctx = ctx

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast:
        return theta_forecast(self.ctx.log_y[ws : i + 1])

    def notes(self) -> list[str]:
        return []


class _ArimaxRunner:
    def __init__(self, ctx: Context, window: str, seed: int) -> None:
        self.window = window
        self.model = Arimax(ctx.log_y, ctx.panel, ctx.cov_names)

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast:
        return self.model.forecast(i, ws, refit)

    def notes(self) -> list[str]:
        m = self.model
        out: list[str] = []
        if m.failed_refits:
            out.append(
                f"arimax {self.window}: {m.failed_refits} refit(s) failed (each one's origin is a counted no-change fill); "
                f"until the next refit the origins after it applied the last successful fit whole - its parameters, drivers "
                f"and their scaling - or refit again when there was none"
            )
        if m.not_converged:
            out.append(f"arimax {self.window}: {m.not_converged} of {m.fits} fits did not converge within the iteration limit (their parameters were kept)")
        if m.dropped:
            listed = ", ".join(f"{name} at {k}" for name, k in sorted(m.dropped.items()))
            out.append(f"arimax {self.window}: drivers left out of {m.fits} refit(s) - {listed} (not visible over the window, not visible at the origin, or constant)")
        if m.no_exog_fits:
            out.append(f"arimax {self.window}: {m.no_exog_fits} of {m.fits} refit(s) had no usable driver (a plain seasonal ARIMA)")
        if m.late_starts:
            out.append(
                f"arimax {self.window}: {m.late_starts} of {m.fits + m.applies} origin(s) fit on a window starting up to {m.max_late} month(s) "
                f"after the window's first month (the months before every chosen driver is visible are left out)"
            )
        return out


def _per_h(counts: Mapping[int, int]) -> str:
    return ", ".join(f"h{h} at {counts[h]}" for h in sorted(counts) if counts[h])


class _GbmRunner:
    def __init__(self, ctx: Context, window: str, seed: int) -> None:
        self.window = window
        self.model = QuantileGbm(ctx.features, seed)

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast:
        return self.model.forecast(i, ws, refit)

    def notes(self) -> list[str]:
        """The no-change accounting of models_ml (facts.md section 1): split-less fits, exact no-change points, one-round fits."""
        m = self.model
        out: list[str] = []
        if not m.forecasts:
            return out
        of = f"of {m.forecasts} origin(s)"
        if any(m.no_split_at.values()):
            out.append(
                f"lgbm {self.window}: the model has no split at {_per_h(m.no_split_at)} {of} (no split leaves min_child_weight(h) = "
                f"{models_ml.MIN_CHILD_WEIGHT:g} x h^{models_ml.MCW_POWER:g} rows on each side, or none gains): an intercept-only fit, "
                f"the no-change point with the window's unconditional spread"
            )
        exact = sum(m.no_change_at.values())
        if exact:
            out.append(
                f"lgbm {self.window}: {exact} of {m.forecasts * m.horizons} points are exactly the no-change point "
                f"({_per_h(m.no_change_at)} {of}): the predicted median log change is zero"
            )
        if any(m.one_round_at.values()):
            out.append(
                f"lgbm {self.window}: the early stopping kept one boosting round at {_per_h(m.one_round_at)} {of}: no round beat the "
                f"intercept on the purged holdout, so those points stay within one tree shrunk by {models_ml.XGB_PARAMS['learning_rate']:g} of the no-change point"
            )
        return out


DEFAULT_RUNNERS: dict[str, RunnerFactory] = {
    "ets": _EtsRunner,
    "theta": _ThetaRunner,
    "arimax": _ArimaxRunner,
    "lgbm": _GbmRunner,
}


# ---------------------------------------------------------------------------
# Records
# ---------------------------------------------------------------------------


@dataclass
class MethodRun:
    """One method in one window at every backtest origin: the point (O, H), the raw and the reported quantile rows, the fills
    (`filled`: the naive forecast after a failed fit) and the cells whose own answer is the no-change point (`no_change`)."""

    method: str
    window: str
    origins: list[int]
    point: np.ndarray
    raw: list[list[dict[str, float]]]
    quantiles: list[list[dict[str, float]]] = field(default_factory=list)
    filled: np.ndarray | None = None
    reasons: list[str] = field(default_factory=list)
    no_change: np.ndarray | None = None


@dataclass
class BacktestOutcome:
    """What run_backtest() answers: the runs by (method, window), the origins, the warnings and the conformal streams."""

    runs: dict[tuple[str, str], MethodRun]
    origins: list[int]
    methods: list[str]
    windows: tuple[str, ...]
    warnings: list[str]
    calibrators: dict[tuple[str, int, str], AciCalibrator]
    skipped: list[tuple[str, str]]


def resolve_methods(requested: Sequence[str] | None) -> tuple[list[str], list[str]]:
    """The methods a run computes (FORECAST_METHOD_IDS order) and the warnings: naive and futures are always added.

    ValueError for an unknown id or one lite mode does not run."""
    req = list(LITE_METHODS if requested is None else requested)
    bad = [m for m in req if m not in FORECAST_METHOD_IDS]
    if bad:
        raise ValueError(f"unknown method(s) {', '.join(bad)} (known: {', '.join(LITE_METHODS)})")
    not_lite = [m for m in req if m in NOT_LITE]
    if not_lite:
        raise ValueError("; ".join(f"{m}: {NOT_LITE[m]}" for m in not_lite))
    added = [m for m in REFERENCE_BENCHMARKS if m not in req]
    chosen = set(req) | set(REFERENCE_BENCHMARKS)
    warnings = [f"methods: {', '.join(added)} added - every relative metric and the FVA are measured against them"] if added else []
    return [m for m in FORECAST_METHOD_IDS if m in chosen], warnings


def _row(values: np.ndarray) -> dict[str, float]:
    return {k: float(v) for k, v in zip(QUANTILE_KEYS, values) if math.isfinite(float(v))}


def _check_path(pf: PathForecast, horizons: int) -> PathForecast:
    point = np.asarray(pf.point, dtype=float).reshape(-1)
    q = np.asarray(pf.quantiles, dtype=float)
    if point.shape != (horizons,) or q.shape != (horizons, len(QUANTILE_KEYS)):
        raise FitError(f"a path of shape {point.shape} / {q.shape}, expected ({horizons},) / ({horizons}, {len(QUANTILE_KEYS)})")
    if not (np.all(np.isfinite(point)) and np.all(point > 0) and np.all(np.isfinite(q)) and np.all(q > 0)):
        raise FitError("a path with a non-finite or non-positive value")
    if np.any(np.diff(q, axis=1) < 0):
        raise FitError("crossing quantiles")
    return pf


def _first_reason(reasons: Sequence[str]) -> str:
    return reasons[0] if reasons else "no reason recorded"


def _ws(i: int, window: str) -> int:
    """The first month a window trains on at origin i ('live' trains on the expanding window)."""
    return window_start(i, "expanding" if window == "live" else window)


# ---------------------------------------------------------------------------
# Passes
# ---------------------------------------------------------------------------


def _benchmark_run(ctx: Context, method: str, window: str, origins: Sequence[int], forecasts: list[BenchmarkForecast]) -> MethodRun:
    O = len(origins)
    point = np.full((O, HORIZONS), np.nan)
    filled = np.zeros((O, HORIZONS), dtype=bool)
    raw: list[list[dict[str, float]]] = []
    for pos, i in enumerate(origins):
        ws = _ws(i, window)
        rows = []
        for h in range(1, HORIZONS + 1):
            bf = ctx.bench.forecast(method, i, h, min_index=ws)
            forecasts.append(bf)
            point[pos, h - 1] = bf.point
            filled[pos, h - 1] = bf.filled
            rows.append({k: float(v) for k, v in bf.quantiles.items()})
        raw.append(rows)
    return MethodRun(method, window, list(origins), point, raw, filled=filled)


def _model_run(ctx: Context, method: str, window: str, origins: Sequence[int], factory: RunnerFactory, seed: int, refit: int, naive: MethodRun) -> tuple[MethodRun, list[str]]:
    O = len(origins)
    point = np.full((O, HORIZONS), np.nan)
    filled = np.zeros((O, HORIZONS), dtype=bool)
    no_change = np.zeros((O, HORIZONS), dtype=bool)
    raw: list[list[dict[str, float]]] = []
    reasons: list[str] = []
    runner = factory(ctx, window, seed)
    for pos, i in enumerate(origins):
        ws = _ws(i, window)
        try:
            pf = _check_path(runner.forecast(i, ws, pos % refit == 0), HORIZONS)
            point[pos] = pf.point
            raw.append([_row(pf.quantiles[h]) for h in range(HORIZONS)])
            for h in (pf.info or {}).get("no_change_h", ()):
                if 1 <= int(h) <= HORIZONS:
                    no_change[pos, int(h) - 1] = True
        except Exception as err:  # the fev-bench rule: fill with the no-change forecast and count it
            reasons.append(f"{type(err).__name__}: {err}")
            point[pos] = naive.point[pos]
            raw.append([dict(r) for r in naive.raw[pos]])
            filled[pos] = True
    notes = runner.notes()
    return MethodRun(method, window, list(origins), point, raw, filled=filled, reasons=reasons, no_change=no_change), notes


def _ensemble_run(ctx: Context, window: str, origins: Sequence[int], members: Mapping[str, MethodRun], naive: MethodRun, collected: list[EnsembleForecast]) -> MethodRun:
    O = len(origins)
    point = np.full((O, HORIZONS), np.nan)
    filled = np.zeros((O, HORIZONS), dtype=bool)
    raw: list[list[dict[str, float]]] = []
    reasons: list[str] = []
    for pos in range(O):
        rows = []
        for h in range(HORIZONS):
            ef = ensemble({m: (float(r.point[pos, h]), r.quantiles[pos][h]) for m, r in members.items()})
            collected.append(ef)
            if ef.point is None:
                reasons.append("no member had a finite point")
                point[pos, h] = naive.point[pos, h]
                rows.append(dict(naive.raw[pos][h]))
                filled[pos, h] = True
            else:
                point[pos, h] = ef.point
                rows.append(dict(ef.quantiles))
        raw.append(rows)
    return MethodRun(ENSEMBLE, window, list(origins), point, raw, filled=filled, reasons=reasons)


def _ensemble_notes(label: str, members: Mapping[str, MethodRun]) -> list[str]:
    """One warning when ensemble points include a member's no-change answer in their median and Vincentized quantiles: a
    fill after a failed fit (MethodRun.filled) or the member's own no-change point (MethodRun.no_change); [] otherwise."""
    if not members:
        return []
    shape = next(iter(members.values())).point.shape
    hit = np.zeros(shape, dtype=bool)
    parts: list[str] = []
    for m in sorted(members, key=FORECAST_METHOD_IDS.index):
        r = members[m]
        fill = np.zeros(shape, dtype=bool) if r.filled is None else np.asarray(r.filled, dtype=bool)
        own = np.zeros(shape, dtype=bool) if r.no_change is None else np.asarray(r.no_change, dtype=bool) & ~fill
        if fill.any():
            parts.append(f"{m}'s fill after a failed fit at {int(fill.sum())}")
        if own.any():
            parts.append(f"{m}'s own no-change point at {int(own.sum())}")
        hit |= fill | own
    if not hit.any():
        return []
    return [
        f"ensemble {label}: {int(hit.sum())} of {hit.size} points include a member's no-change forecast in the median and the "
        f"Vincentized quantiles ({'; '.join(parts)})"
    ]


def _calibrate(run: MethodRun, y: np.ndarray, calibrators: dict[tuple[str, int, str], AciCalibrator]) -> None:
    """One conformal stream per horizon over the ascending origins; fills run.quantiles with the adjusted rows."""
    adjusted: list[list[dict[str, float]]] = [[{} for _ in range(HORIZONS)] for _ in run.origins]
    for h in range(1, HORIZONS + 1):
        cal = AciCalibrator(h)
        for pos, i in enumerate(run.origins):
            adjusted[pos][h - 1] = cal.adjust(i, run.raw[pos][h - 1], y)
        calibrators[(run.method, h, run.window)] = cal
    run.quantiles = adjusted


# ---------------------------------------------------------------------------
# The backtest
# ---------------------------------------------------------------------------

Progress = Callable[[float, str], None]


def _noop(frac: float, msg: str) -> None:
    return None


def backtest_origins(folder: DataFolder, max_origins: int | None = None) -> tuple[list[int], list[str]]:
    """The month indices of the backtest origins (every candidate origin scored at h = 1, ascending) and the --max-origins warning."""
    all_origins = [folder.origin_index(o) for o in folder.origins_for(1)]
    if max_origins is not None and 0 <= max_origins < len(all_origins):
        kept = all_origins[:max_origins]
        note = (
            f"--max-origins {max_origins}: the first {len(kept)} of {len(all_origins)} backtest origins were forecast "
            f"({month_end(folder.target.months[kept[0]]) if kept else '-'} .. {month_end(folder.target.months[kept[-1]]) if kept else '-'}); "
            f"every score covers those origins only"
        )
        return kept, [note]
    return all_origins, []


def run_backtest(
    folder: DataFolder,
    methods: Sequence[str] | None = None,
    *,
    windows: Sequence[str] = WINDOWS,
    refit: int = DEFAULT_REFIT,
    budget_sec: float = DEFAULT_BUDGET_SEC,
    seed: int = DEFAULT_SEED,
    max_origins: int | None = None,
    runners: Mapping[str, RunnerFactory] | None = None,
    clock: Callable[[], float] = time.perf_counter,
    progress: Progress = _noop,
    start: float | None = None,
) -> BacktestOutcome:
    """Run the protocol of the module doc over a loaded folder (scoring is score.score_backtest's job)."""
    t0 = clock() if start is None else start
    if refit < 1:
        raise ValueError("refit must be a positive number of origins")
    if any(w not in WINDOWS for w in windows):
        raise ValueError(f"windows must be among {', '.join(WINDOWS)}")
    windows = tuple(w for w in WINDOWS if w in windows)
    chosen, warnings = resolve_methods(methods)
    factories = dict(DEFAULT_RUNNERS)
    factories.update(runners or {})
    runs: dict[tuple[str, str], MethodRun] = {}
    calibrators: dict[tuple[str, int, str], AciCalibrator] = {}
    origins, origin_notes = backtest_origins(folder, max_origins)
    warnings += origin_notes
    outcome = BacktestOutcome(runs, origins, chosen, windows, warnings, calibrators, [])
    if folder.history_warning or not origins:
        if not folder.history_warning and not folder.origins_for(1):
            warnings.append(
                f"no backtest origin yet: the series has {len(folder.target)} months, and the first candidate origin is scored at h = 1 once the month after it is observed"
            )
        return outcome
    ctx = Context(folder)
    progress(0.04, f"{len(origins)} origins x {len(windows)} window(s); benchmarks")

    # 1. Benchmarks, always first.
    bench_forecasts: dict[str, list[BenchmarkForecast]] = {w: [] for w in windows}
    for window in windows:
        for m in chosen:
            if m in BENCHMARK_METHODS:
                runs[(m, window)] = _benchmark_run(ctx, m, window, origins, bench_forecasts[window])
    for window in windows:
        warnings += [f"{window} window: {line}" for line in summarize_benchmarks(bench_forecasts[window])]

    # 2. Models in the fixed order, one pass per window, the budget checked before each pass.
    passes = [(m, w) for m in MODEL_METHODS + (ENSEMBLE,) if m in chosen for w in windows]
    done = 0
    last_pass = "the benchmarks"
    collected: dict[str, list[EnsembleForecast]] = {w: [] for w in windows}
    for method, window in passes:
        elapsed = clock() - t0
        if elapsed > budget_sec:
            outcome.skipped = passes[done:]
            listed = ", ".join(f"{m} ({w})" for m, w in outcome.skipped)
            warnings.append(f"budget: {elapsed:.0f} s elapsed after {last_pass}, over --budget-sec {budget_sec:g}; skipped: {listed}")
            break
        progress(0.05 + 0.8 * done / max(1, len(passes)), f"{method} ({window})")
        naive = runs[("naive", window)]
        if method == ENSEMBLE:
            members = {m: runs[(m, window)] for m in MODEL_METHODS if (m, window) in runs}
            for r in members.values():
                if not r.quantiles:
                    _calibrate(r, ctx.y, calibrators)
            if not members:
                warnings.append(f"ensemble {window}: no member ran (ets, theta, arimax, lgbm): not computed")
            else:
                runs[(ENSEMBLE, window)] = _ensemble_run(ctx, window, origins, members, naive, collected[window])
                warnings += _ensemble_notes(window, members)
        else:
            run, notes = _model_run(ctx, method, window, origins, factories[method], seed, refit, naive)
            runs[(method, window)] = run
            warnings += notes
            if run.reasons:
                warnings.append(
                    f"{method} {window}: {len(run.reasons)} of {len(origins)} origins filled with the no-change forecast "
                    f"(the fit failed; first: {_first_reason(run.reasons)})"
                )
        done += 1
        last_pass = f"{method} ({window})"

    # 3. Conformal streams for every run not yet calibrated (benchmarks, models without an ensemble, the ensemble).
    progress(0.86, "conformal bands")
    for key in sorted(runs, key=lambda k: (FORECAST_METHOD_IDS.index(k[0]), WINDOWS.index(k[1]))):
        if not runs[key].quantiles:
            _calibrate(runs[key], ctx.y, calibrators)
    for window in windows:
        if collected[window]:
            warnings += [f"{window} window: {line}" for line in summarize_ensemble(collected[window])]
        fills = [r for (m, w), r in runs.items() if m == ENSEMBLE and w == window and r.reasons]
        for r in fills:
            warnings.append(f"ensemble {window}: {len(r.reasons)} point(s) filled with the no-change forecast (no member had a finite point)")
    warnings += summarize_aci(calibrators)
    return outcome


# ---------------------------------------------------------------------------
# Points of the RESULT
# ---------------------------------------------------------------------------


def _r6(x: float) -> float:
    return round(float(x), 6)


def point_records(outcome: BacktestOutcome, ctx_months: Sequence[str], window_label: str | None = None) -> list[dict[str, Any]]:
    """The RESULT points of a run (rounded to 1e-6 USD/t): FORECAST_METHOD_IDS order, then window, origin, horizon."""
    out: list[dict[str, Any]] = []
    for (method, window) in sorted(outcome.runs, key=lambda k: (FORECAST_METHOD_IDS.index(k[0]), WINDOWS.index(k[1]) if k[1] in WINDOWS else 9)):
        run = outcome.runs[(method, window)]
        for pos, i in enumerate(run.origins):
            origin = month_end(ctx_months[i])
            for h in range(1, HORIZONS + 1):
                q = run.quantiles[pos][h - 1] if run.quantiles else run.raw[pos][h - 1]
                out.append(
                    {
                        "method": method,
                        "origin": origin,
                        "horizon": h,
                        "targetMonth": month_add(ctx_months[i], h),
                        "point": _r6(run.point[pos, h - 1]),
                        "quantiles": {k: _r6(q[k]) for k in QUANTILE_KEYS if k in q},
                        "window": window_label or window,
                        "clean": True,
                    }
                )
    return out


def round_runs(outcome: BacktestOutcome) -> None:
    """Round every reported point and quantile to 1e-6 in place, so the scores are computed from exactly the stored numbers."""
    for run in outcome.runs.values():
        run.point = np.round(run.point, 6)
        rows = run.quantiles if run.quantiles else run.raw
        for pos in range(len(rows)):
            rows[pos] = [{k: _r6(v) for k, v in r.items()} for r in rows[pos]]


# ---------------------------------------------------------------------------
# Calibration hand-over
# ---------------------------------------------------------------------------


def calibration_state(outcome: BacktestOutcome, folder: DataFolder) -> dict[str, Any] | None:
    """The expanding-window conformal states for `forecast --calibration` (JSON-serializable), or None without an expanding run."""
    streams: dict[str, dict[str, Any]] = {}
    for (method, h, window), cal in sorted(outcome.calibrators.items(), key=lambda kv: (FORECAST_METHOD_IDS.index(kv[0][0]), kv[0][1])):
        if window == "expanding":
            streams.setdefault(method, {})[str(h)] = cal.state()
    if not streams:
        return None
    last = outcome.origins[-1]
    return {
        "kind": CALIBRATION_KIND,
        "version": CALIBRATION_VERSION,
        "commodity": folder.commodity,
        "target": "price_usd",
        "window": "expanding",
        "firstMonth": folder.target.first_month,
        "lastOrigin": month_end(folder.target.months[last]),
        "lastOriginIndex": last,
        "streams": streams,
    }


def _shift_state(state: Mapping[str, Any], delta: int) -> dict[str, Any]:
    """An AciCalibrator state re-keyed by `delta` months (the live folder starts `delta` months earlier than the backtest's)."""
    s = dict(state)
    s["hits"] = {lv: [[int(o) + delta, int(h)] for o, h in v] for lv, v in state["hits"].items()}
    s["pending"] = [dict(r, originIndex=int(r["originIndex"]) + delta, targetIndex=int(r["targetIndex"]) + delta) for r in state["pending"]]
    s["lastOrigin"] = None if state["lastOrigin"] is None else int(state["lastOrigin"]) + delta
    s["revealedThrough"] = int(state["revealedThrough"]) + delta if int(state["revealedThrough"]) >= 0 else -1
    return s


def calibrators_from_state(state: Mapping[str, Any] | None, folder: DataFolder) -> tuple[dict[tuple[str, int], AciCalibrator], list[str]]:
    """The streams {(method, h): calibrator} a live forecast continues, and the warnings; ({}, [reason]) when the state does not fit the folder."""
    if state is None:
        return {}, ["calibration: none given - the live bands are the models' own, without conformal adjustment"]
    if state.get("kind") != CALIBRATION_KIND or state.get("version") != CALIBRATION_VERSION:
        return {}, ["calibration: not a conformal state file of this pipeline - the live bands are the models' own"]
    if state.get("commodity") != folder.commodity:
        return {}, [f"calibration: the state is for {state.get('commodity')}, the folder for {folder.commodity} - not applied; the live bands are the models' own"]
    first = state.get("firstMonth")
    if not isinstance(first, str) or folder.target.first_month is None:
        return {}, ["calibration: the state names no first month - not applied; the live bands are the models' own"]
    delta = months_between(folder.target.first_month, first)
    last = int(state.get("lastOriginIndex", -1)) + delta
    live = len(folder.target) - 1
    if last >= live:
        return {}, [f"calibration: the backtest's last origin ({state.get('lastOrigin')}) is not before the live origin ({folder.live_origin}) - not applied; the live bands are the models' own"]
    out: dict[tuple[str, int], AciCalibrator] = {}
    try:
        for method, by_h in state["streams"].items():
            for h, s in by_h.items():
                out[(str(method), int(h))] = AciCalibrator.from_state(_shift_state(s, delta) if delta else s)
    except (KeyError, TypeError, ValueError) as err:
        return {}, [f"calibration: the state file is malformed ({type(err).__name__}: {err}) - the live bands are the models' own"]
    return out, []


# ---------------------------------------------------------------------------
# The live forecast
# ---------------------------------------------------------------------------


def run_forecast(
    folder: DataFolder,
    methods: Sequence[str] | None = None,
    *,
    seed: int = DEFAULT_SEED,
    calibration: Mapping[str, Any] | None = None,
    runners: Mapping[str, RunnerFactory] | None = None,
    progress: Progress = _noop,
) -> BacktestOutcome:
    """The live forecast at folder.live_origin (expanding window, window 'live'); a folder below MIN_TRAIN_MONTHS answers no run."""
    chosen, warnings = resolve_methods(methods)
    runs: dict[tuple[str, str], MethodRun] = {}
    calibrators: dict[tuple[str, int, str], AciCalibrator] = {}
    outcome = BacktestOutcome(runs, [], chosen, ("live",), warnings, calibrators, [])
    if folder.history_warning or not folder.origins:
        return outcome
    factories = dict(DEFAULT_RUNNERS)
    factories.update(runners or {})
    ctx = Context(folder)
    i = len(folder.target) - 1
    origins = [i]
    outcome.origins = origins
    window = "live"
    bench_forecasts: list[BenchmarkForecast] = []
    progress(0.1, "benchmarks")
    for m in chosen:
        if m in BENCHMARK_METHODS:
            runs[(m, window)] = _live_benchmark(ctx, m, i, bench_forecasts)
    warnings += summarize_benchmarks(bench_forecasts)
    naive = runs[("naive", window)]
    for k, m in enumerate(mm for mm in MODEL_METHODS if mm in chosen):
        progress(0.2 + 0.6 * k / len(MODEL_METHODS), m)
        run, notes = _model_run(ctx, m, "live", origins, factories[m], seed, 1, naive)
        runs[(m, window)] = run
        warnings += notes
        if run.reasons:
            warnings.append(f"{m} live: filled with the no-change forecast (the fit failed: {_first_reason(run.reasons)})")
    streams, cal_warnings = calibrators_from_state(calibration, folder)
    warnings += cal_warnings

    def adjust(run: MethodRun) -> None:
        rows = []
        for h in range(1, HORIZONS + 1):
            cal = streams.get((run.method, h))
            raw = run.raw[0][h - 1]
            if cal is None:
                rows.append(dict(raw))
                continue
            try:
                rows.append(cal.adjust(i, raw, ctx.y))
                calibrators[(run.method, h, window)] = cal
            except ValueError as err:
                warnings.append(f"calibration: {run.method} h{h} not applied ({err})")
                rows.append(dict(raw))
        run.quantiles = [rows]

    for key in [k for k in runs if k[0] in MODEL_METHODS or k[0] in BENCHMARK_METHODS]:
        adjust(runs[key])
    if ENSEMBLE in chosen:
        members = {m: runs[(m, window)] for m in MODEL_METHODS if (m, window) in runs}
        if members:
            collected: list[EnsembleForecast] = []
            ens = _ensemble_run(ctx, window, origins, members, naive, collected)
            runs[(ENSEMBLE, window)] = ens
            adjust(ens)
            warnings += summarize_ensemble(collected)
            warnings += _ensemble_notes(window, members)
            if ens.reasons:
                warnings.append(f"ensemble live: {len(ens.reasons)} point(s) filled with the no-change forecast (no member had a finite point)")
        else:
            warnings.append("ensemble live: no member ran (ets, theta, arimax, lgbm): not computed")
    if streams:
        missing = sorted({m for m, _ in runs if not any((m, h) in streams for h in range(1, HORIZONS + 1))}, key=FORECAST_METHOD_IDS.index)
        if missing:
            warnings.append(f"calibration: no backtest stream for {', '.join(missing)} - their live bands are the models' own")
    warnings += summarize_aci(calibrators)
    return outcome


def _live_benchmark(ctx: Context, method: str, i: int, collected: list[BenchmarkForecast]) -> MethodRun:
    point = np.full((1, HORIZONS), np.nan)
    filled = np.zeros((1, HORIZONS), dtype=bool)
    rows = []
    for h in range(1, HORIZONS + 1):
        bf = ctx.bench.forecast(method, i, h)
        collected.append(bf)
        point[0, h - 1] = bf.point
        filled[0, h - 1] = bf.filled
        rows.append({k: float(v) for k, v in bf.quantiles.items()})
    return MethodRun(method, "live", [i], point, [rows], filled=filled)
