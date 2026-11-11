"""The lite ML model of the forecast tournament: `lgbm` = xgboost reg:quantileerror, the documented LightGBM
fallback (facts.md section 2.1). Direct multi-horizon: one model per horizon h = 1 .. HORIZONS, each
predicting the seven quantiles (QUANTILES as ONE vector of quantile_alpha) of the h-month log change
log y(t + h) - log y(t) from the features known at the end of month t.

Features of month t (every one known at the end of month t; nothing later is read):
  r1 r2 r3 r6 r12   log y(t) - log y(t - k) for k in LAGS (momentum)
  vol3 vol12        standard deviation of the monthly log changes over the last 3 / 12 months
  dev12             log y(t) minus the mean log y of the last 12 months
  month             calendar month of t (1..12): with one model per horizon it fixes the target month
  <name>, <name>_d1 for every covariate present: its as-of value at the end of month t
                    (Covariates.panel: available_at <= month t's last day 23:59:59Z) and the change since
                    the as-of value at the end of month t - 1. A covariate not yet visible is NaN, which
                    xgboost routes natively (nothing is filled in).
  <name>_lr1, _lr12 instead, for the PRICE-LIKE covariates (dxy_broad, wti, usdbrl): their 1- and 12-month
                    log changes, never their level (a tree on a random-walk level against a random-walk
                    price is the classic spurious regression).
Rows start at MAX_LAG (the first month with every own lag). THE PURGE (facts.md section 4): a direct
h-step model trained at origin month i pairs the features of month t with the label y(t + h), so it uses
only t <= i - h - the label must be observed at the origin (data.observed_at_origin(t + h, i)). The
one-step model's last feature month is i - 1, so the h-step frame drops h - 1 more feature months:
purged_months() reads that number off the frames themselves, never from h.
Shrinking to no change when the features carry nothing (measured: data/scratch/stage8/py-pipeline, the
probe_lgbm_* logs - without these four rules the 12-month quantile trees lost 10-35 % RMSE to the
no-change forecast on a random walk, scrambled or not):
  1. Labels are centred on their training median and the median is NOT added back: the model assumes no
     drift (a price is a martingale until a feature says otherwise) instead of extrapolating the window's.
  2. The intercept is xgboost's own vector of the seven label quantiles (one per tau), so a model without
     a split forecasts no change with the unconditional spread of the window.
  3. Boosting rounds (at most MAX_ROUNDS) are chosen by early stopping on an inner holdout - the last
     HOLDOUT_SHARE of the frame's feature months, at least MIN_HOLDOUT, the fit part purged again so no fit
     label reaches the holdout (holdout_split) - then the FEWEST rounds whose holdout pinball loss is
     within PARSIMONY_TOL of the best (a one-standard-error-style parsimony rule); the model is refit on
     every row with that many rounds.
  4. A leaf holds at least MIN_CHILD_WEIGHT x sqrt(h) rows (min_child_weight(h), MCW_POWER 0.5):
     overlapping h-month labels carry less than a row's information each, so a leaf needs more rows at
     longer horizons. The square root keeps a split possible at every horizon of both windows from the
     first origin on (a 96-month window holds 84 - h .. 96 - h rows, at least 72, against 2 x 10 sqrt(12) =
     69.3 for the two leaves of the 12-step model). The linear
     rule 10 h forbade every split in the fixed window from h = 5 (96 - h < 20 h) and in the expanding window
     until about 21 h + 11 months of history, so lgbm answered the no-change point there, uncounted
     (verifier finding; measured in data/scratch/stage8/fix-py-pipeline/probe_mcw.log and probe_scrambles4.log:
     on the scrambled target of test_protocol the sqrt rule's skill vs no change stays within -0.067 .. +0.007,
     on four other scrambles within -0.113 .. +0.002, at most +0.038 on the builder's (py-pipeline/
     probe_mcw_sqrt.log) - never on the leakage side above +0.05; on the real corn export lgbm sits at -0.022
     overall, no longer the uncounted no-change point).
No-change accounting (facts.md section 1: a no-change answer is counted). Every forecast reports, per
horizon, in PathForecast.info:
  no_change_h  the horizons whose point IS the no-change point: the predicted median log change is exactly 0
               (a model without any split - an intercept-only fit on centred labels - or a leaf whose rows
               balance around no change);
  no_split_h   the horizons whose fitted booster has no split at all (no leaf could hold min_child_weight(h)
               rows on each side): an intercept-only model;
  one_round_h  the horizons whose early stopping kept ONE boosting round (no round beat the intercept on the
               purged holdout - in a 96-month fixed window the holdout's fit part is too short to split at
               h >= 9): such a point stays within one tree shrunk by the learning rate of no change.
QuantileGbm counts them per horizon (no_change_at, no_split_at, one_round_at, over `forecasts` paths) and
the backtest words them in the warnings and carries no_change_h into MethodRun.no_change.
Windows: 'expanding' trains on every row t >= MAX_LAG; 'fixed' on the rows t >= window_start(i, 'fixed')
(the last FIXED_WINDOW_MONTHS months as feature months; their lag features may reach before it).
Refit: the caller refits every --refit origins; in between the models of the last refit predict from the
current origin's features (fitted on rows t <= refit origin - h, so still nothing unobserved). The 12
models of a refit train in parallel threads (xgboost releases the GIL), one thread each, and are collected
by horizon, so the result never depends on completion order. Deterministic: no row or column subsampling,
the seed fixed. The forecast at origin i: q = y(i) exp(sorted predicted log changes) (sorted per row, so
the quantiles never cross); the point is the 0.5 quantile.
Training uses xgboost's NATIVE API (xgb.train on QuantileDMatrix, Booster.inplace_predict), never the
XGBRegressor wrapper: the wrapper refuses to run without scikit-learn, which is not part of the lite stack.
Measured identical to the wrapper (same rounds, quantiles equal to the bit: py-pipeline/probe-native-vs-wrapper.log).
"""
from __future__ import annotations

import math
import os
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import numpy as np

from procurement.data import HORIZONS, QUANTILES, observed_at_origin
from procurement.models_stats import FitError, PathForecast

LAGS: tuple[int, ...] = (1, 2, 3, 6, 12)
MAX_LAG = 12
MIN_TRAIN_ROWS = 24
MAX_ROUNDS = 300
EARLY_STOPPING_ROUNDS = 25
HOLDOUT_SHARE = 0.25
MIN_HOLDOUT = 12
MIN_FIT_ROWS = 24
PARSIMONY_TOL = 0.01
MIN_CHILD_WEIGHT = 10.0
MCW_POWER = 0.5
# Native xgboost parameters (xgb.train). The scikit-learn wrapper (XGBRegressor) is never used: it refuses to
# run without scikit-learn, which is not part of the lite stack (facts.md section 1, requirements.txt).
XGB_PARAMS: dict = {
    "max_depth": 3,
    "learning_rate": 0.05,
    "tree_method": "hist",
    "nthread": 1,
    "verbosity": 0,
}


OWN_FEATURES: tuple[str, ...] = tuple(f"r{k}" for k in LAGS) + ("vol3", "vol12", "dev12", "month")
PRICE_LIKE_COVARIATES: frozenset[str] = frozenset({"dxy_broad", "wti", "usdbrl"})
CENTER_LABELS = True


def min_child_weight(h: int) -> float:
    """Rows a leaf of the h-step model must hold: MIN_CHILD_WEIGHT x h ** MCW_POWER (rule 4 of the module doc: 10 sqrt(h))."""
    return float(MIN_CHILD_WEIGHT * h**MCW_POWER)


def has_split(booster: object) -> bool:
    """Whether a fitted Booster holds at least one split (a tree dump that is not a lone leaf '0:leaf=...')."""
    return any(not str(t).lstrip().startswith("0:leaf") for t in booster.get_dump())  # type: ignore[attr-defined]


@dataclass(frozen=True)
class Features:
    """The feature row of every month (row t = what is known at the end of month t) and the log target."""

    matrix: np.ndarray  # (n, F)
    names: tuple[str, ...]
    log_y: np.ndarray  # (n,)


@dataclass(frozen=True)
class TrainingFrame:
    """One horizon's training frame at an origin: feature rows, labels and the feature months they come from."""

    X: np.ndarray
    y: np.ndarray
    rows: np.ndarray  # feature month indices t
    label_months: np.ndarray  # t + h


def build_features(log_y: Sequence[float], months: Sequence[str], panel: np.ndarray, cov_names: Sequence[str]) -> Features:
    """Features of every month. `panel` is (n + 1, k): row t + 1 is the as-of covariate row at the end of month t (row 0: the month before the first)."""
    ly = np.asarray(log_y, dtype=float).reshape(-1)
    n = ly.size
    p = np.asarray(panel, dtype=float)
    if p.shape != (n + 1, len(cov_names)):
        raise ValueError(f"panel of shape {p.shape}, expected ({n + 1}, {len(cov_names)})")
    cols: list[np.ndarray] = []
    for k in LAGS:
        c = np.full(n, np.nan)
        c[k:] = ly[k:] - ly[:-k]
        cols.append(c)
    d = np.full(n, np.nan)
    d[1:] = np.diff(ly)
    for w in (3, 12):
        c = np.full(n, np.nan)
        for t in range(w, n):
            c[t] = float(np.std(d[t - w + 1 : t + 1]))
        cols.append(c)
    dev = np.full(n, np.nan)
    for t in range(11, n):
        dev[t] = ly[t] - float(np.mean(ly[t - 11 : t + 1]))
    cols.append(dev)
    cols.append(np.array([float(int(m[5:7])) for m in months]))
    names = list(OWN_FEATURES)
    for j, name in enumerate(cov_names):
        level = p[1:, j]
        if name in PRICE_LIKE_COVARIATES:
            with np.errstate(invalid="ignore", divide="ignore"):
                lv = np.log(np.where(p[:, j] > 0, p[:, j], np.nan))  # rows -1 .. n-1
            lr1 = lv[1:] - lv[:-1]
            lr12 = np.full(n, np.nan)
            lr12[11:] = lv[12:] - lv[:-12]
            cols += [lr1, lr12]
            names += [f"{name}_lr1", f"{name}_lr12"]
        else:
            cols += [level, level - p[:-1, j]]
            names += [name, f"{name}_d1"]
    return Features(np.column_stack(cols) if cols else np.empty((n, 0)), tuple(names), ly)


def training_rows(i: int, h: int, ws: int) -> np.ndarray:
    """Feature months t of the h-step frame at origin i, window start ws: MAX_LAG <= t, ws <= t, and the label month t + h observed at i."""
    return np.array([t for t in range(max(ws, MAX_LAG), i + 1) if observed_at_origin(t + h, i)], dtype=int)


def training_frame(features: Features, i: int, h: int, ws: int) -> TrainingFrame:
    """The h-step training frame at origin i: X = features of months t, y = log y(t + h) - log y(t)."""
    rows = training_rows(i, h, ws)
    ly = features.log_y
    return TrainingFrame(features.matrix[rows], ly[rows + h] - ly[rows], rows, rows + h)


def purged_months(features: Features, i: int, h: int, ws: int) -> int:
    """How many feature months the h-step frame drops against the one-step model, read off the frames: (last one-step feature month) - (last h-step feature month); = h - 1."""
    one = training_frame(features, i, 1, ws).rows
    hs = training_frame(features, i, h, ws).rows
    if one.size == 0 or hs.size == 0:
        raise FitError(f"no training row at origin index {i}")
    return int(one.max() - hs.max())


def holdout_split(rows: np.ndarray, h: int) -> tuple[np.ndarray, np.ndarray]:
    """The inner validation split of an h-step frame (boolean masks over its rows): the holdout is the last
    max(MIN_HOLDOUT, ceil(HOLDOUT_SHARE x rows)) feature months; the fit part keeps only rows whose label month
    t + h is at or before the first holdout feature month (the purge again: no fit label overlaps the holdout)."""
    t = np.asarray(rows, dtype=int)
    if t.size == 0:
        return np.zeros(0, dtype=bool), np.zeros(0, dtype=bool)
    v = min(t.size, max(MIN_HOLDOUT, int(math.ceil(HOLDOUT_SHARE * t.size))))
    first = int(t[t.size - v])
    hold = t >= first
    fit = t + h <= first
    return fit, hold


def xgb_params(h: int, seed: int) -> dict:
    """The native parameters of the h-step model: the seven taus as ONE quantile_alpha vector, min_child_weight(h), the seed."""
    return {
        "objective": "reg:quantileerror",
        "quantile_alpha": np.asarray(QUANTILES, dtype=float),
        "min_child_weight": min_child_weight(h),
        "seed": int(seed),
        **XGB_PARAMS,
    }


def _fit_one(frame: TrainingFrame, h: int, seed: int) -> tuple[object, int]:
    """(the fitted Booster, its boosting rounds): rounds chosen by early stopping on the purged inner holdout (then the
    parsimony rule), then a refit on every row with that many rounds. Native xgb.train on QuantileDMatrix, the holdout
    binned with the training cuts (ref): what XGBRegressor does, without its scikit-learn dependency. A frame whose
    holdout split leaves fewer than MIN_FIT_ROWS fit rows trains MAX_ROUNDS rounds without early stopping."""
    import xgboost as xgb

    params = xgb_params(h, seed)
    fit, hold = holdout_split(frame.rows, h)
    rounds = MAX_ROUNDS
    if int(fit.sum()) >= MIN_FIT_ROWS and int(hold.sum()) > 0:
        d_fit = xgb.QuantileDMatrix(frame.X[fit], frame.y[fit])
        d_hold = xgb.QuantileDMatrix(frame.X[hold], frame.y[hold], ref=d_fit)
        history: dict = {}
        probe = xgb.train(
            {**params, "eval_metric": "quantile"},
            d_fit,
            num_boost_round=MAX_ROUNDS,
            evals=[(d_hold, "holdout")],
            early_stopping_rounds=EARLY_STOPPING_ROUNDS,
            evals_result=history,
            verbose_eval=False,
        )
        curve = np.asarray(history["holdout"]["quantile"], dtype=float)
        best = float(np.min(curve[: int(probe.best_iteration) + 1]))
        rounds = int(np.flatnonzero(curve <= best * (1 + PARSIMONY_TOL))[0]) + 1
    booster = xgb.train(params, xgb.QuantileDMatrix(frame.X, frame.y), num_boost_round=max(1, rounds))
    return booster, rounds


class QuantileGbm:
    """One direct quantile model per horizon (see the module doc); one instance per window."""

    def __init__(self, features: Features, seed: int, horizons: int = HORIZONS, workers: int | None = None) -> None:
        self.features = features
        self.seed = int(seed)
        self.horizons = int(horizons)
        self.workers = max(1, min(self.horizons, workers if workers is not None else (os.cpu_count() or 1)))
        self._models: dict[int, object] = {}
        self.rounds: dict[int, int] = {}
        self.split: dict[int, bool] = {}  # h -> the booster in force has at least one split
        self.fits = 0
        self.last_refit: int | None = None
        self.forecasts = 0  # paths answered
        self.no_change_at: dict[int, int] = {}  # h -> paths whose point is exactly the no-change point
        self.no_split_at: dict[int, int] = {}  # h -> paths answered by a booster without any split
        self.one_round_at: dict[int, int] = {}  # h -> paths answered by a booster that kept one boosting round

    def frame(self, i: int, h: int, ws: int) -> TrainingFrame:
        return training_frame(self.features, i, h, ws)

    def fit(self, i: int, ws: int) -> None:
        """Fit the HORIZONS models at origin i (window start ws), in parallel threads, collected by horizon."""
        frames = {h: self.frame(i, h, ws) for h in range(1, self.horizons + 1)}
        for h, fr in frames.items():
            if fr.rows.size < MIN_TRAIN_ROWS:
                raise FitError(f"h{h}: {fr.rows.size} training rows at origin index {i}, at least {MIN_TRAIN_ROWS} needed")
            if not observed_at_origin(int(fr.label_months.max()), i):  # structural guard: training_rows only yields observed labels
                raise AssertionError("an unobserved label reached the training frame")
        centred = {h: (TrainingFrame(fr.X, fr.y - float(np.median(fr.y)), fr.rows, fr.label_months) if CENTER_LABELS else fr) for h, fr in frames.items()}
        try:
            with ThreadPoolExecutor(max_workers=self.workers) as pool:
                futures = {h: pool.submit(_fit_one, fr, h, self.seed + h) for h, fr in centred.items()}
                fitted = {h: futures[h].result() for h in sorted(futures)}
        except FitError:
            raise
        except Exception as err:
            raise FitError(f"xgboost: {type(err).__name__}: {err}") from None
        self._models = {h: m for h, (m, _) in fitted.items()}
        self.rounds = {h: r for h, (_, r) in fitted.items()}
        self.split = {h: has_split(m) for h, (m, _) in fitted.items()}
        self.fits += len(fitted)
        self.last_refit = i

    def forecast(self, i: int, ws: int, refit: bool) -> PathForecast:
        """The path from origin i: refit first when asked (or when nothing is fitted yet), then predict from month i's
        features. info carries the no-change accounting of the module doc (no_change_h, no_split_h, one_round_h)."""
        if refit or not self._models:
            self.fit(i, ws)
        x = self.features.matrix[i : i + 1]
        base = float(self.features.log_y[i])
        q = np.empty((self.horizons, len(QUANTILES)))
        try:
            for h in range(1, self.horizons + 1):
                q[h - 1] = np.sort(np.asarray(self._models[h].inplace_predict(x), dtype=float).reshape(-1))  # type: ignore[attr-defined]
        except Exception as err:
            raise FitError(f"xgboost predict: {type(err).__name__}: {err}") from None
        if not np.all(np.isfinite(q)):
            raise FitError("xgboost returned a non-finite quantile")
        quantiles = np.exp(base + q)
        mid = QUANTILES.index(0.5)
        hs = range(1, self.horizons + 1)
        no_change = [h for h in hs if q[h - 1, mid] == 0.0]
        no_split = [h for h in hs if not self.split.get(h, True)]
        one_round = [h for h in hs if self.rounds.get(h) == 1]
        self.forecasts += 1
        for counter, flagged in ((self.no_change_at, no_change), (self.no_split_at, no_split), (self.one_round_at, one_round)):
            for h in flagged:
                counter[h] = counter.get(h, 0) + 1
        info = {"refit_origin": self.last_refit, "no_change_h": no_change, "no_split_h": no_split, "one_round_h": one_round}
        return PathForecast(quantiles[:, mid].copy(), quantiles, info)
