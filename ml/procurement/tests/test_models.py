"""models_stats.py and models_ml.py: each lite model answers a sorted, positive 12-step path, is seeded where
it draws, reads nothing after its origin, and does what its docstring says (theta's bands are its own
prediction intervals; arimax's regressors are the as-of rows at the previous month-ends, held after h = 1, and
a failed refit leaves the last fit in force whole; lgbm's frames are purged, every horizon can split from the
first origin, and a no-change answer is counted)."""
from __future__ import annotations

import math

import numpy as np
import pytest

from procurement import backtest as B
from procurement import data as D
from procurement import models_ml as M
from procurement import models_stats as S


@pytest.fixture(scope="module")
def folder(synth_dir):
    return D.load_folder(synth_dir)


@pytest.fixture(scope="module")
def log_y(folder):
    return np.log(np.asarray(folder.target.y, dtype=float))


@pytest.fixture(scope="module")
def panel(folder):
    months = list(folder.target.months)
    frame = folder.covariates.panel([D.month_add(months[0], -1)] + months)
    return frame.to_numpy(dtype=float), list(frame.columns)


@pytest.fixture(scope="module")
def features(folder, log_y, panel):
    P, names = panel
    return M.build_features(log_y, folder.target.months, P, names)


def assert_path(pf: S.PathForecast) -> None:
    assert pf.point.shape == (12,) and pf.quantiles.shape == (12, 7)
    assert np.all(np.isfinite(pf.point)) and np.all(pf.point > 0)
    assert np.all(np.isfinite(pf.quantiles)) and np.all(pf.quantiles > 0)
    assert np.all(np.diff(pf.quantiles, axis=1) >= 0)


# ---------------------------------------------------------------------------
# Shared plumbing
# ---------------------------------------------------------------------------


def test_path_from_log_back_transforms_sorts_and_refuses_non_finite():
    mean = np.log([100.0, 110.0])
    q = np.log(np.array([[90, 95, 98, 100, 102, 105, 110], [120, 99, 104, 110, 116, 121, 100.0]]))
    pf = S.path_from_log(mean, q)
    assert pf.point == pytest.approx([100.0, 110.0], rel=1e-15)
    assert pf.quantiles[1].tolist() == pytest.approx(sorted([120, 99, 104, 110, 116, 121, 100.0]), rel=1e-15)
    with pytest.raises(S.FitError):
        S.path_from_log([np.nan, 1.0], q)
    with pytest.raises(S.FitError):
        S.path_from_log(mean, q[:, :6])
    with pytest.raises(S.FitError):
        S.path_from_log([1000.0, 1.0], q)  # exp overflows


# ---------------------------------------------------------------------------
# ets
# ---------------------------------------------------------------------------


def test_ets_is_seeded_sorted_and_centred_on_its_forecast(log_y):
    a = S.ets_forecast(log_y[:120], seed=(7, 119, 0))
    b = S.ets_forecast(log_y[:120], seed=(7, 119, 0))
    c = S.ets_forecast(log_y[:120], seed=(7, 119, 1))
    assert_path(a)
    assert np.array_equal(a.point, b.point) and np.array_equal(a.quantiles, b.quantiles)
    assert np.array_equal(a.point, c.point) and not np.array_equal(a.quantiles, c.quantiles)  # only the simulation draws
    assert np.all(a.quantiles[:, 2] <= a.point) and np.all(a.point <= a.quantiles[:, 4])
    assert set(a.info["params"]) == {"smoothing_level", "smoothing_trend", "smoothing_seasonal", "damping_trend"}
    widths = a.quantiles[:, 6] / a.quantiles[:, 0]
    assert widths[-1] > widths[0]  # the band widens with the horizon


def test_ets_refuses_a_short_or_broken_window(log_y):
    with pytest.raises(S.FitError, match="needs"):
        S.ets_forecast(log_y[:20])
    broken = log_y[:120].copy()
    broken[50] = np.nan
    with pytest.raises(S.FitError, match="non-finite"):
        S.ets_forecast(broken)


# ---------------------------------------------------------------------------
# theta
# ---------------------------------------------------------------------------


def test_theta_bands_are_its_own_prediction_intervals(log_y):
    from statsmodels.tsa.forecasting.theta import ThetaModel

    window = log_y[:150]
    pf = S.theta_forecast(window)
    assert_path(pf)
    res = ThetaModel(window, period=12, method="additive").fit()
    fc = np.asarray(res.forecast(12))
    pi80 = res.prediction_intervals(12, alpha=0.2)
    pi90 = res.prediction_intervals(12, alpha=0.1)
    assert pf.point == pytest.approx(np.exp(fc), rel=1e-12)
    assert pf.quantiles[:, 3] == pytest.approx(np.exp(fc), rel=1e-12)  # the median is the forecast
    assert pf.quantiles[:, 1] == pytest.approx(np.exp(np.asarray(pi80["lower"])), rel=1e-9)
    assert pf.quantiles[:, 5] == pytest.approx(np.exp(np.asarray(pi80["upper"])), rel=1e-9)
    assert pf.quantiles[:, 0] == pytest.approx(np.exp(np.asarray(pi90["lower"])), rel=1e-9)
    assert pf.quantiles[:, 6] == pytest.approx(np.exp(np.asarray(pi90["upper"])), rel=1e-9)


# ---------------------------------------------------------------------------
# arimax
# ---------------------------------------------------------------------------


def test_arimax_reads_no_covariate_row_and_no_price_after_the_origin(log_y, panel):
    P, names = panel
    i = 150
    base = S.Arimax(log_y, P, names).forecast(i, 0, True)
    assert_path(base)
    assert base.info["exog"] and base.info["refit"] is True
    later = P.copy()
    later[i + 2 :] = 999.0  # as-of rows at month-ends after the origin
    y_later = log_y.copy()
    y_later[i + 1 :] += 3.0
    same = S.Arimax(y_later, later, names).forecast(i, 0, True)
    assert np.array_equal(same.point, base.point) and np.array_equal(same.quantiles, base.quantiles)
    origin_row = P.copy()
    k = names.index("wasde_stu_us")
    origin_row[i + 1, k] += 0.05  # the as-of row AT the origin is the h = 1 regressor, held after
    moved = S.Arimax(log_y, origin_row, names).forecast(i, 0, True)
    assert not np.allclose(moved.point, base.point)


def test_arimax_carries_its_parameters_between_refits(log_y, panel):
    P, names = panel
    model = S.Arimax(log_y, P, names)
    first = model.forecast(150, 0, True)
    params = np.asarray(model._res.params).copy()
    second = model.forecast(151, 0, False)
    third = model.forecast(152, 0, False)
    assert model.fits == 1 and model.applies == 2
    assert np.array_equal(np.asarray(model._res.params), params)
    assert second.info["refit"] is False and third.info["exog"] == first.info["exog"]
    refit = S.Arimax(log_y, P, names).forecast(151, 0, True)
    assert not np.array_equal(refit.point, second.point)  # re-estimated parameters differ
    assert np.allclose(refit.point, second.point, rtol=0.05)


def test_arimax_trims_a_driver_that_starts_late_or_leaves_it_out(log_y, panel):
    P, names = panel
    P = P.copy()
    a, b, c = names.index("wasde_stu_us"), names.index("enso_oni"), names.index("rv60")
    P[:6, a] = np.nan  # visible from month 6 on: the fit starts there
    P[:60, b] = np.nan  # 60 leading months missing: more than ARIMAX_MAX_TRIM, left out
    P[:, c] = 0.25  # constant over the window: left out
    model = S.Arimax(log_y, P, names)
    pf = model.forecast(150, 0, True)
    assert names[a] in pf.info["exog"] and names[b] not in pf.info["exog"] and names[c] not in pf.info["exog"]
    assert pf.info["start"] == 6
    assert model.dropped == {names[b]: 1, names[c]: 1}
    assert model.late_starts == 1 and model.max_late == 6  # counted, for the warnings


def test_arimax_without_drivers_is_a_plain_seasonal_arima(log_y):
    model = S.Arimax(log_y, None, [])
    pf = model.forecast(150, 0, True)
    assert_path(pf)
    assert pf.info["exog"] == [] and model.no_exog_fits == 1


def test_a_failed_arimax_refit_leaves_the_last_fit_in_force_whole(folder, log_y, panel, monkeypatch):
    """Verifier finding: a refit used to overwrite the drivers' scaling before SARIMAX.fit, so after a failed refit the
    old parameters were applied to regressors standardised with the failed refit's mean and std, uncounted. Now the
    refit commits drivers, scaling and parameters together only on success: the next origin's forecast is BITWISE
    the forecast of a model that never attempted the failed refit."""
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    P, names = panel
    clean = S.Arimax(log_y, P, names)
    clean.forecast(150, 0, True)
    ref = clean.forecast(163, 0, False)
    model = S.Arimax(log_y, P, names)
    model.forecast(150, 0, True)
    params = np.asarray(model._res.params).copy()
    state = (list(model._cols), model._mean.copy(), model._std.copy(), dict(model.dropped), model.no_exog_fits)

    def boom(self, *args, **kwargs):
        raise np.linalg.LinAlgError("planted refit failure")

    with monkeypatch.context() as mp:
        mp.setattr(SARIMAX, "fit", boom)
        with pytest.raises(S.FitError, match="planted refit failure"):
            model.forecast(162, 0, True)  # a refit whose drivers' scaling differs from the 150 fit's
    after = model.forecast(163, 0, False)
    assert np.array_equal(after.point, ref.point) and np.array_equal(after.quantiles, ref.quantiles)
    assert np.array_equal(np.asarray(model._res.params), params)
    assert model._cols == state[0] and np.array_equal(model._mean, state[1]) and np.array_equal(model._std, state[2])
    assert model.dropped == state[3] == clean.dropped and model.no_exog_fits == state[4]  # the failed refit counted nothing
    assert (model.fits, model.applies, model.failed_refits) == (1, 1, 1)
    runner = B._ArimaxRunner(B.Context(folder), "fixed", 7)
    runner.model.failed_refits = 1
    assert runner.notes()[0].startswith("arimax fixed: 1 refit(s) failed (each one's origin is a counted no-change fill)")


# ---------------------------------------------------------------------------
# lgbm
# ---------------------------------------------------------------------------


def test_features_never_read_the_future(folder, log_y, panel, features):
    P, names = panel
    for t in (20, 100, 200):
        y2 = log_y.copy()
        y2[t + 1 :] += 1.0
        P2 = P.copy()
        P2[t + 2 :] += 7.0  # rows after the as-of row at the end of month t
        f2 = M.build_features(y2, folder.target.months, P2, names)
        assert np.array_equal(f2.matrix[t], features.matrix[t], equal_nan=True)
    assert "dxy_broad" not in features.names and "dxy_broad_lr1" in features.names and "wti_lr12" in features.names
    assert "wasde_stu_us" in features.names and "wasde_stu_us_d1" in features.names


def test_the_inner_holdout_is_purged(features):
    for h in (1, 6, 12):
        rows = M.training_rows(150, h, 0)
        fit, hold = M.holdout_split(rows, h)
        first = int(rows[hold][0])
        assert hold.sum() == max(M.MIN_HOLDOUT, math.ceil(M.HOLDOUT_SHARE * rows.size)) and np.all(rows[hold] >= first)
        assert np.all(rows[fit] + h <= first)  # no fit label reaches the holdout
        assert not np.any(fit & hold)


def test_gbm_quantiles_are_sorted_the_point_is_the_median_and_runs_repeat(features):
    a = M.QuantileGbm(features, seed=7).forecast(150, 0, True)
    b = M.QuantileGbm(features, seed=7).forecast(150, 0, True)
    assert_path(a)
    assert np.array_equal(a.point, a.quantiles[:, 3])
    assert np.array_equal(a.point, b.point) and np.array_equal(a.quantiles, b.quantiles)


def test_gbm_forecast_ignores_every_month_after_its_origin(folder, log_y, panel, features):
    P, names = panel
    i = 140
    base = M.QuantileGbm(features, seed=7).forecast(i, 0, True)
    y2 = log_y.copy()
    y2[i + 1 :] *= 1.3
    poisoned = M.build_features(y2, folder.target.months, P, names)
    again = M.QuantileGbm(poisoned, seed=7).forecast(i, 0, True)
    assert np.array_equal(base.point, again.point) and np.array_equal(base.quantiles, again.quantiles)


def test_gbm_can_split_at_every_horizon_from_the_first_origin(features):
    """Verifier finding: min_child_weight = 10 h forbade every split in the 96-month fixed window from h = 5 and in the
    expanding window at long horizons, so lgbm answered the no-change point there. Under 10 sqrt(h) both leaves of a
    split fit at every horizon of both windows from the first origin on, and the boosters do split."""
    assert [M.min_child_weight(h) for h in (1, 4, 9)] == [10.0, 20.0, 30.0]
    assert M.min_child_weight(12) == pytest.approx(10 * math.sqrt(12), rel=1e-15)
    for i in (95, 150, 238):
        for window in D.WINDOWS:
            ws = D.window_start(i, window)
            for h in range(1, 13):
                assert M.training_rows(i, h, ws).size >= 2 * M.min_child_weight(h), (i, window, h)
    for i, window in ((95, "expanding"), (150, "fixed")):
        gbm = M.QuantileGbm(features, seed=7)
        pf = gbm.forecast(i, D.window_start(i, window), True)
        assert gbm.split == {h: True for h in range(1, 13)} and pf.info["no_split_h"] == []
        assert gbm.no_split_at == {} and gbm.forecasts == 1


def test_gbm_counts_its_no_change_answers(folder, features, monkeypatch):
    """facts.md section 1: a no-change answer is counted. With leaves that can never hold enough rows (a planted huge
    min_child_weight) every booster is intercept-only: each point is exactly the no-change point and info and the
    counters say so at every horizon; the runner's notes word it."""
    monkeypatch.setattr(M, "MIN_CHILD_WEIGHT", 1e6)
    gbm = M.QuantileGbm(features, seed=7)
    for k, i in enumerate((150, 151)):
        pf = gbm.forecast(i, 0, k == 0)
        assert_path(pf)
        y_i = math.exp(features.log_y[i])
        assert pf.point == pytest.approx(np.full(12, y_i), rel=1e-14, abs=0)  # exp(log y + 0): a zero predicted median log change
        assert pf.info["no_change_h"] == pf.info["no_split_h"] == list(range(1, 13))
        assert pf.quantiles[0, 0] < y_i < pf.quantiles[0, 6]  # the window's unconditional spread around it
    assert gbm.split == {h: False for h in range(1, 13)} and gbm.forecasts == 2
    assert gbm.no_change_at == gbm.no_split_at == {h: 2 for h in range(1, 13)}
    runner = B._GbmRunner(B.Context(folder), "fixed", 7)
    runner.model = gbm
    notes = runner.notes()
    assert notes[0].startswith("lgbm fixed: the model has no split at h1 at 2, h2 at 2") and "min_child_weight(h) = 1e+06 x h^0.5" in notes[0]
    assert notes[1].startswith("lgbm fixed: 24 of 24 points are exactly the no-change point (h1 at 2, ")
