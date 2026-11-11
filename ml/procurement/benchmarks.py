"""Benchmarks of the forecast tournament (facts.md section 2.6) and their empirical quantiles.

  naive    the origin month's value y(i)
  snaive   the value 12 months before the target month, y(i + h - 12) (h <= 12; beyond, the same
           calendar month of the last observed year)
  futures  strip.csv: the last close on or before the origin of the contract covering the target month
  wasde    wasde_price.csv: the season-average farm price of the target month's marketing year from the
           latest vintage visible at the origin, with its basis (point | range_midpoint | prior_year |
           prior_year_range_midpoint)
A benchmark without a value at an (origin, horizon) - no bar of the covering contract on or before the
origin, no WASDE vintage visible, no year of history for snaive - is FILLED with the no-change forecast
and flagged (`filled`): the fev-bench rule, counted by summarize() into the RESULT warnings.

Quantiles: every benchmark reports the seven taus as point * exp(Q_tau(e)), Q_tau the empirical
quantile (linear interpolation) of its OWN past h-step log errors e = log y(t + h) - log point(t, h)
over origins t >= min_index whose target month is observed at the origin (observed_at_origin(t + h, i),
i.e. t <= i - h). naive and snaive have a forecast at every month of the history, so their samples run
over the whole window; futures and wasde exist only at the candidate origins (strip.csv and
wasde_price.csv start there) and filled points never enter their sample. Below MIN_PAST_ERRORS own
errors a benchmark borrows the no-change forecast's past h-step log errors at the same origin (its
`quantile_source` says 'naive'; counted by summarize()). A filled point is the no-change forecast, so it
uses the no-change errors too. PURE over a loaded DataFolder.
"""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np

from procurement.data import (
    BENCHMARK_METHODS,
    HORIZONS,
    QUANTILE_KEYS,
    QUANTILES,
    DataFolder,
    month_add,
    month_end,
    month_of,
    observed_at_origin,
)

MIN_PAST_ERRORS = 24
MIN_THIN_ERRORS = 3

FILL_REASONS = {
    "snaive": "fewer than 12 months of history before the target month",
    "futures": "no bar of the covering contract on or before the origin",
    "wasde": "no WASDE farm-price vintage visible at the origin",
}


@dataclass(frozen=True)
class BenchmarkForecast:
    """One benchmark forecast at (origin, horizon) with its seven quantiles and how they were made."""

    method: str
    origin: str
    horizon: int
    target_month: str
    point: float
    quantiles: dict[str, float]
    filled: bool
    basis: str | None
    quantile_source: str  # 'own' | 'naive' | 'own_thin' | 'naive_thin' | 'none'
    n_errors: int


def empirical_quantiles(point: float, log_errors: Sequence[float], taus: Sequence[float] = QUANTILES) -> dict[str, float]:
    """point * exp(Q_tau(log_errors)) for each tau (keys '0.05' ... '0.95'); monotone in tau by construction."""
    e = np.asarray(log_errors, dtype=float)
    e = e[np.isfinite(e)]
    if e.size == 0 or not (math.isfinite(point) and point > 0):
        raise ValueError("empirical_quantiles needs a positive point and at least one finite error")
    qs = np.quantile(e, list(taus))
    keys = [QUANTILE_KEYS[QUANTILES.index(t)] if t in QUANTILES else str(t) for t in taus]
    return {k: float(point * math.exp(float(v))) for k, v in zip(keys, qs)}


class Benchmarks:
    """Benchmark points for every month index and horizon of a folder, and their leakage-safe quantiles."""

    def __init__(self, folder: DataFolder) -> None:
        self.folder = folder
        target = folder.target
        self._n = n = len(target)
        self._y = np.asarray(target.y, dtype=float)
        self._months = target.months
        width = HORIZONS + 1
        nan = np.full((n, width), np.nan)
        self._points: dict[str, np.ndarray] = {m: nan.copy() for m in BENCHMARK_METHODS}
        self._filled: dict[str, np.ndarray] = {m: np.zeros((n, width), dtype=bool) for m in BENCHMARK_METHODS}
        self._basis: dict[tuple[int, int], str] = {}
        candidates = {month_end(target.months[i]): i for i in range(n)}
        for t in range(n):
            for h in range(1, width):
                self._points["naive"][t, h] = self._y[t]
                lag = 12 * math.ceil(h / 12)
                if t + h - lag >= 0:
                    self._points["snaive"][t, h] = self._y[t + h - lag]
                else:
                    self._points["snaive"][t, h] = self._y[t]
                    self._filled["snaive"][t, h] = True
        for (origin, h), p in folder.strip.items():
            t = candidates.get(origin)
            if t is None or h >= width:
                continue
            if p.implied is not None:
                self._points["futures"][t, h] = p.implied
            else:
                self._points["futures"][t, h] = self._y[t]
                self._filled["futures"][t, h] = True
        for origin in folder.origins:
            t = candidates[origin]
            for h in range(1, width):
                w = folder.wasde.get((origin, month_add(month_of(origin), h)))
                if w is not None:
                    self._points["wasde"][t, h] = w.value
                    self._basis[(t, h)] = w.basis
                else:
                    self._points["wasde"][t, h] = self._y[t]
                    self._filled["wasde"][t, h] = True
        # Own h-step log errors where the target month lies inside the series (non-filled points only).
        self._errors: dict[str, np.ndarray] = {}
        log_y = np.log(self._y)
        for m in BENCHMARK_METHODS:
            e = np.full((n, width), np.nan)
            pts = self._points[m]
            for h in range(1, width):
                if n - h <= 0:
                    continue
                p = pts[: n - h, h]
                ok = np.isfinite(p) & (p > 0) & ~self._filled[m][: n - h, h]
                col = np.full(n - h, np.nan)
                col[ok] = log_y[h:][ok] - np.log(p[ok])
                e[: n - h, h] = col
            self._errors[m] = e

    # -- points -----------------------------------------------------------------

    def _index(self, origin: str | int) -> int:
        if isinstance(origin, (int, np.integer)) and not isinstance(origin, bool):
            i = int(origin)
            if not 0 <= i < self._n:
                raise IndexError(f"month index {i} outside the series (0..{self._n - 1})")
            return i
        return self.folder.target.index_of(origin)

    def point(self, method: str, origin: str | int, h: int) -> tuple[float, bool, str | None]:
        """(point, filled, basis) of a benchmark at an origin (a month-end date or a month index) and horizon 1..12.

        futures and wasde exist at the candidate origins only (KeyError elsewhere)."""
        if method not in BENCHMARK_METHODS:
            raise ValueError(f"{method!r} is not a benchmark ({', '.join(BENCHMARK_METHODS)})")
        if not 1 <= h <= HORIZONS:
            raise ValueError(f"horizon {h} outside 1..{HORIZONS}")
        i = self._index(origin)
        v = self._points[method][i, h]
        if not math.isfinite(v):
            raise KeyError(f"{method}: no forecast at {self._months[i]} (not a candidate origin)")
        return float(v), bool(self._filled[method][i, h]), self._basis.get((i, h)) if method == "wasde" else None

    def past_log_errors(self, method: str, origin: str | int, h: int, min_index: int = 0) -> np.ndarray:
        """The benchmark's own h-step log errors of origins t in [min_index, i - h]: only targets observed at origin i."""
        i = self._index(origin)
        ts = [t for t in range(max(0, min_index), i + 1) if observed_at_origin(t + h, i)]
        if not ts:
            return np.array([], dtype=float)
        col = self._errors[method][ts, h]
        return col[np.isfinite(col)]

    def forecast(self, method: str, origin: str | int, h: int, min_index: int = 0, min_errors: int = MIN_PAST_ERRORS) -> BenchmarkForecast:
        """The benchmark forecast at (origin, h) with its seven quantiles from past errors only (see the module doc)."""
        i = self._index(origin)
        point, filled, basis = self.point(method, i, h)
        naive = self.past_log_errors("naive", i, h, min_index)
        if method == "naive":
            choices = [("own", naive, min_errors), ("own_thin", naive, MIN_THIN_ERRORS)]
        else:
            # A filled point IS the no-change forecast: it takes the no-change errors.
            own = np.array([], dtype=float) if filled else self.past_log_errors(method, i, h, min_index)
            choices = [("own", own, min_errors), ("naive", naive, min_errors), ("own_thin", own, MIN_THIN_ERRORS), ("naive_thin", naive, MIN_THIN_ERRORS)]
        source, errors = "none", np.array([], dtype=float)
        for name, errs, floor in choices:
            if errs.size >= floor:
                source, errors = name, errs
                break
        quantiles = empirical_quantiles(point, errors) if errors.size else {}
        return BenchmarkForecast(
            method=method,
            origin=month_end(self._months[i]),
            horizon=h,
            target_month=month_add(self._months[i], h),
            point=point,
            quantiles=quantiles,
            filled=filled,
            basis=basis,
            quantile_source=source,
            n_errors=int(errors.size),
        )


def summarize(forecasts: Iterable[BenchmarkForecast]) -> list[str]:
    """Warning sentences for the RESULT: the no-change fills per benchmark, the borrowed or missing quantiles, the WASDE bases used."""
    total: dict[str, int] = {}
    filled: dict[str, int] = {}
    borrowed: dict[str, int] = {}
    thin: dict[str, int] = {}
    bases: dict[str, int] = {}
    for f in forecasts:
        total[f.method] = total.get(f.method, 0) + 1
        if f.filled:
            filled[f.method] = filled.get(f.method, 0) + 1
        elif f.quantile_source in ("naive", "naive_thin"):
            borrowed[f.method] = borrowed.get(f.method, 0) + 1
        if f.quantile_source in ("own_thin", "naive_thin", "none"):
            thin[f.method] = thin.get(f.method, 0) + 1
        if f.method == "wasde" and f.basis and f.basis != "point":
            bases[f.basis] = bases.get(f.basis, 0) + 1
    out: list[str] = []
    for m in BENCHMARK_METHODS:
        if filled.get(m):
            out.append(f"{m}: {filled[m]} of {total[m]} points filled with the no-change forecast ({FILL_REASONS.get(m, 'no value')})")
        if borrowed.get(m):
            out.append(f"{m}: {borrowed[m]} of {total[m]} points took their quantiles from the no-change forecast's past errors (fewer than {MIN_PAST_ERRORS} own past errors)")
        if thin.get(m):
            out.append(f"{m}: {thin[m]} of {total[m]} points have quantiles from fewer than {MIN_PAST_ERRORS} past errors or none")
    if bases:
        out.append("wasde: " + ", ".join(f"{n} points on basis {b}" for b, n in sorted(bases.items())))
    return out
