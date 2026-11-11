"""The lite statistical models of the forecast tournament (facts.md section 2.1): ets, theta and arimax.

Every model works on log y (prices are positive and their errors scale with the level) and answers a
PathForecast: the point and the seven quantiles (QUANTILES) of h = 1 .. HORIZONS in USD/t, the
quantiles sorted per row so they never cross. A model that cannot produce a finite, positive path
raises FitError; the backtest fills that origin with the no-change forecast and counts it.
  ets     statsmodels ExponentialSmoothing on log y: damped additive trend, additive seasonal of
          period 12, initial states estimated. The point is exp of its log forecast (the median of
          the predictive distribution); the quantiles come from ETS_SIMULATIONS simulated paths of the
          state space form with normal errors (HoltWintersResults.simulate, error 'add'), drawn from a
          seeded np.random.RandomState: a simulation never reads the wall clock or a global RNG.
  theta   statsmodels ThetaModel(period 12) on log y, deseasonalised additively when its own ACF test
          finds seasonality. Its predictive distribution is normal in log space: prediction_intervals()
          returns forecast -/+ z(1 - alpha/2) sigma_h. The seven taus come from a normal fit of our own
          to that statement: sigma_h is read off the 80 % interval the model reports
          (sigma_h = (upper - lower) / (2 z(0.9))) and each tau is forecast + z(tau) sigma_h. The 5-95 %
          and 10-90 % pairs are therefore exactly the model's own 90 % and 80 % intervals.
  arimax  statsmodels SARIMAX(1,1,1)(0,1,1,12) on log y, a regression with seasonal ARIMA errors whose
          exogenous drivers are the as-of covariates of facts.md section 3. The regressor of month t is
          the covariate row as of the END OF MONTH t - 1 (the previous month's close), so the h = 1
          regressor at origin i is the row as of the origin itself, and the regressors of months i + 2 ..
          i + h - unknown at the origin - are HELD at that last as-of value (a documented
          simplification: the drivers are not forecast). Each driver is standardised with the mean and
          standard deviation of the fit's own training rows. A driver enters a fit only when it is
          visible at the forecast row, varies over the training rows and is missing at most
          ARIMAX_MAX_TRIM leading months of the window (the fit then starts where every chosen driver is
          visible; a driver that starts later is left out and reported). The model is REFIT (maximum
          likelihood, L-BFGS, ARIMAX_MAXITER iterations) when the caller says so - every --refit origins
          - and in between the last fitted parameters are applied to the current window without
          re-estimation (MLEResults.apply(refit=False): the Kalman filter runs on the new data with the
          old parameters), so each origin still conditions on every month up to it. The quantiles are
          normal in log space from the model's own forecast standard error. A refit is ATOMIC: the
          drivers, their scaling (training mean and standard deviation) and the fitted parameters are
          computed into locals and replace the model's state together, only once the refit has produced a
          finite path; a refit that fails anywhere (the fit, the forecast, the back-transform) raises
          FitError and leaves the last successful fit in force, whole, for the origins after it (counted
          in `failed_refits`; with no successful fit yet the next origin refits).
Recursive models: each fits on y up to the origin month only and forecasts h steps ahead; no label beyond
the origin is ever read. PURE apart from the libraries' numerics: no I/O, no wall clock.
"""
from __future__ import annotations

import math
import warnings
from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np
from scipy import stats

from procurement.data import HORIZONS, QUANTILES

ETS_SIMULATIONS = 500
THETA_INTERVAL_ALPHA = 0.2  # the 80 % interval the theta model reports, read back as its normal sigma
ARIMAX_ORDER = (1, 1, 1)
ARIMAX_SEASONAL_ORDER = (0, 1, 1, 12)
ARIMAX_MAXITER = 200
ARIMAX_MAX_TRIM = 12
SEASONAL_PERIOD = 12

Z_TAUS: np.ndarray = stats.norm.ppf(np.asarray(QUANTILES, dtype=float))  # (7,) standard normal quantiles of the taus


class FitError(RuntimeError):
    """A model could not produce a finite, positive forecast path at an origin (the backtest fills it with the no-change forecast and counts it)."""


@dataclass(frozen=True)
class PathForecast:
    """A forecast path from one origin: point (HORIZONS,) and quantiles (HORIZONS, 7) in USD/t, each quantile row non-decreasing."""

    point: np.ndarray
    quantiles: np.ndarray
    info: dict = field(default_factory=dict)


def path_from_log(mean_log: Sequence[float], q_log: np.ndarray, info: dict | None = None) -> PathForecast:
    """Back-transform a log-scale path (mean (H,), quantiles (H, 7)) to USD/t, sorting each quantile row; FitError on a non-finite value."""
    mean = np.asarray(mean_log, dtype=float).reshape(-1)
    q = np.asarray(q_log, dtype=float)
    if q.ndim != 2 or q.shape != (mean.size, len(QUANTILES)):
        raise FitError(f"quantile matrix of shape {q.shape}, expected ({mean.size}, {len(QUANTILES)})")
    if not (np.all(np.isfinite(mean)) and np.all(np.isfinite(q))):
        raise FitError("the model returned a non-finite forecast")
    with np.errstate(over="raise"):
        try:
            point = np.exp(mean)
            quantiles = np.exp(np.sort(q, axis=1))
        except FloatingPointError:
            raise FitError("the forecast overflows when back-transformed from log") from None
    if not (np.all(np.isfinite(point)) and np.all(point > 0) and np.all(np.isfinite(quantiles)) and np.all(quantiles > 0)):
        raise FitError("the back-transformed forecast is not finite and positive")
    return PathForecast(point, quantiles, dict(info or {}))


def _log_series(log_y: Sequence[float], min_len: int) -> np.ndarray:
    y = np.asarray(log_y, dtype=float).reshape(-1)
    if y.size < min_len:
        raise FitError(f"{y.size} months of history, the model needs {min_len}")
    if not np.all(np.isfinite(y)):
        raise FitError("the training window holds a non-finite value")
    return y


def _random_state(seed: int | Sequence[int]) -> np.random.RandomState:
    """A RandomState from an explicit seed or seed tuple (SeedSequence: never Python's salted hash, never the clock)."""
    entropy = [int(seed)] if isinstance(seed, (int, np.integer)) else [int(s) for s in seed]
    return np.random.RandomState(np.random.SeedSequence([abs(s) for s in entropy]).generate_state(4))


# ---------------------------------------------------------------------------
# ets
# ---------------------------------------------------------------------------


def ets_forecast(log_y: Sequence[float], horizons: int = HORIZONS, seed: int | Sequence[int] = 0, n_sims: int = ETS_SIMULATIONS) -> PathForecast:
    """ExponentialSmoothing (damped additive trend, additive seasonal 12) on log y; quantiles from n_sims seeded simulated paths."""
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    y = _log_series(log_y, 2 * SEASONAL_PERIOD + 2)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            res = ExponentialSmoothing(
                y, trend="add", damped_trend=True, seasonal="add", seasonal_periods=SEASONAL_PERIOD, initialization_method="estimated"
            ).fit()
            mean = np.asarray(res.forecast(horizons), dtype=float)
            sims = np.asarray(res.simulate(horizons, repetitions=n_sims, error="add", random_state=_random_state(seed)), dtype=float).reshape(horizons, n_sims)
    except FitError:
        raise
    except Exception as err:  # statsmodels raises ValueError / LinAlgError on a degenerate window
        raise FitError(f"ExponentialSmoothing: {type(err).__name__}: {err}") from None
    q_log = np.quantile(sims, np.asarray(QUANTILES), axis=1).T
    params = {k: float(res.params[k]) for k in ("smoothing_level", "smoothing_trend", "smoothing_seasonal", "damping_trend")}
    return path_from_log(mean, q_log, {"params": params})


# ---------------------------------------------------------------------------
# theta
# ---------------------------------------------------------------------------


def theta_forecast(log_y: Sequence[float], horizons: int = HORIZONS) -> PathForecast:
    """ThetaModel(period 12) on log y; the seven taus from the normal its 80 % prediction interval states (see the module doc)."""
    from statsmodels.tsa.forecasting.theta import ThetaModel

    y = _log_series(log_y, 2 * SEASONAL_PERIOD + 2)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            res = ThetaModel(y, period=SEASONAL_PERIOD, method="additive").fit()
            mean = np.asarray(res.forecast(horizons), dtype=float)
            pi = res.prediction_intervals(horizons, alpha=THETA_INTERVAL_ALPHA)
    except Exception as err:
        raise FitError(f"ThetaModel: {type(err).__name__}: {err}") from None
    lower = np.asarray(pi["lower"], dtype=float)
    upper = np.asarray(pi["upper"], dtype=float)
    sigma = (upper - lower) / (2 * stats.norm.ppf(1 - THETA_INTERVAL_ALPHA / 2))
    if not np.all(np.isfinite(sigma)) or np.any(sigma < 0):
        raise FitError("ThetaModel: the prediction interval is not finite")
    q_log = mean[:, None] + Z_TAUS[None, :] * sigma[:, None]
    return path_from_log(mean, q_log, {"params": {k: float(v) for k, v in res.params.items()}, "deseasonalized": bool(res.model.deseasonalize)})


# ---------------------------------------------------------------------------
# arimax
# ---------------------------------------------------------------------------


class Arimax:
    """SARIMAX(1,1,1)(0,1,1,12) on log y with the lag-1 as-of covariates as exog (see the module doc); one instance per window.

    `log_y` is the whole target series by month index (only months <= the origin are read); `exog` the
    (n + 1, k) covariate panel whose row t is the as-of row at the END of month t - 1 (row n: at the end of
    the last month, the live origin's forecast row); `names` its column names."""

    def __init__(self, log_y: Sequence[float], exog: np.ndarray | None, names: Sequence[str]) -> None:
        self.log_y = np.asarray(log_y, dtype=float)
        n = self.log_y.size
        x = np.empty((n + 1, 0)) if exog is None else np.asarray(exog, dtype=float)
        if x.ndim != 2 or x.shape[0] != n + 1 or x.shape[1] != len(names):
            raise ValueError(f"exog of shape {x.shape}, expected ({n + 1}, {len(names)})")
        self.exog = x
        self.names = tuple(names)
        self._res = None  # results of the last successful refit
        self._cols: list[int] = []  # its drivers ...
        self._mean = np.empty(0)  # ... and their scaling, always replaced together with _res
        self._std = np.empty(0)
        self.fits = 0
        self.not_converged = 0
        self.applies = 0
        self.failed_refits = 0  # refits that raised FitError (the previous fit stays in force)
        self.dropped: dict[str, int] = {}  # driver -> successful refits that left it out
        self.no_exog_fits = 0
        self.late_starts = 0  # forecasts whose fit window starts after the window start (a driver not yet visible)
        self.max_late = 0  # the most months left out that way

    def _first_visible(self, col: int, start: int, stop: int) -> int | None:
        """First index in [start, stop] from which column `col` is finite through stop; None when it is not finite at stop."""
        v = self.exog[start : stop + 1, col]
        if not math.isfinite(v[-1]):
            return None
        bad = np.flatnonzero(~np.isfinite(v))
        return start if bad.size == 0 else start + int(bad[-1]) + 1

    def _choose(self, i: int, ws: int) -> tuple[list[int], int, list[str]]:
        """The drivers of a refit at origin i (window start ws), the first month of the fit and the drivers left out (PURE:
        the caller counts them once the refit succeeds)."""
        cols: list[int] = []
        left_out: list[str] = []
        start = ws
        for c, name in enumerate(self.names):
            first = self._first_visible(c, ws, i + 1)  # must be visible at the forecast row i + 1 too
            ok = first is not None and first - ws <= ARIMAX_MAX_TRIM and first <= i
            if ok:
                train = self.exog[first : i + 1, c]
                ok = train.size >= 2 and float(np.std(train)) > 0
            if ok:
                cols.append(c)
                start = max(start, int(first))  # type: ignore[arg-type]
            else:
                left_out.append(name)
        flat = [c for c in cols if not float(np.std(self.exog[start : i + 1, c])) > 0]  # constant once trimmed to the common start
        for c in flat:
            cols.remove(c)
            left_out.append(self.names[c])
        return cols, start, left_out

    def _design(self, start: int, stop: int, cols: Sequence[int], mean: np.ndarray, std: np.ndarray) -> np.ndarray | None:
        """The standardised regressors of months start .. stop for the drivers `cols` with their scaling (None without a driver)."""
        if not cols:
            return None
        return (self.exog[start : stop + 1][:, list(cols)] - mean) / std

    def forecast(self, i: int, ws: int, refit: bool, horizons: int = HORIZONS) -> PathForecast:
        """The path from origin i (window start ws); `refit` re-estimates, else the last parameters are applied to the window.
        A refit commits its drivers, scaling and parameters only when the whole path succeeds (see the module doc)."""
        from statsmodels.tsa.statespace.sarimax import SARIMAX

        if i + 1 > self.exog.shape[0] - 1 or i >= self.log_y.size:
            raise FitError(f"origin index {i} outside the series")
        refitting = bool(refit or self._res is None)
        left_out: list[str] = []
        converged = True
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")  # convergence is read from mle_retvals and counted instead
                if refitting:
                    cols, start, left_out = self._choose(i, ws)
                    if cols:
                        train = self.exog[start : i + 1][:, cols]
                        mean, std = train.mean(axis=0), train.std(axis=0)
                    else:
                        mean, std = np.empty(0), np.empty(0)
                    y = _log_series(self.log_y[start : i + 1], 2 * SEASONAL_PERIOD + 2)
                    model = SARIMAX(y, exog=self._design(start, i, cols, mean, std), order=ARIMAX_ORDER, seasonal_order=ARIMAX_SEASONAL_ORDER)
                    res = model.fit(disp=False, maxiter=ARIMAX_MAXITER)
                    converged = bool((res.mle_retvals or {}).get("converged", True))
                else:
                    cols, mean, std = self._cols, self._mean, self._std
                    start = ws
                    for c in cols:
                        first = self._first_visible(c, ws, i + 1)
                        if first is None:
                            raise FitError(f"driver {self.names[c]} is not visible at origin index {i}")
                        start = max(start, first)
                    y = _log_series(self.log_y[start : i + 1], 2 * SEASONAL_PERIOD + 2)
                    res = self._res.apply(y, exog=self._design(start, i, cols, mean, std), refit=False)  # type: ignore[union-attr]
                future = self._design(i + 1, i + 1, cols, mean, std)
                fc = res.get_forecast(horizons, exog=None if future is None else np.repeat(future, horizons, axis=0))
                mean_log = np.asarray(fc.predicted_mean, dtype=float)
                se = np.asarray(fc.se_mean, dtype=float)
            if not np.all(np.isfinite(se)) or np.any(se < 0):
                raise FitError("SARIMAX: the forecast standard error is not finite")
            q_log = mean_log[:, None] + Z_TAUS[None, :] * se[:, None]
            path = path_from_log(mean_log, q_log, {"exog": [self.names[c] for c in cols], "start": int(start), "refit": refitting})
        except FitError:
            self.failed_refits += refitting
            raise
        except Exception as err:
            self.failed_refits += refitting
            raise FitError(f"SARIMAX: {type(err).__name__}: {err}") from None
        if refitting:  # commit the refit whole: drivers, scaling and parameters together
            self._cols, self._mean, self._std, self._res = list(cols), mean, std, res
            self.fits += 1
            self.not_converged += not converged
            self.no_exog_fits += not cols
            for name in left_out:
                self.dropped[name] = self.dropped.get(name, 0) + 1
        else:
            self.applies += 1
        if start > ws:
            self.late_starts += 1
            self.max_late = max(self.max_late, int(start - ws))
        return path
