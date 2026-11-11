"""metrics.py: the conventions of the shared/procurement/metrics.ts header, the hand cases of
metrics.test.ts through the Python side, the Python-only additions (Giacomini-White, the per-row
forms, the vectorised bootstrap) and the parity fixture's freshness."""
from __future__ import annotations

import math
import re

import numpy as np
import pytest
from scipy import stats

import gen_fixtures
from procurement import metrics as M

Y = [100, 110, 120]
F = [105, 105, 125]


def pop_sd(x: list[float]) -> float:
    a = np.asarray(x, dtype=float)
    return float(np.sqrt(np.mean((a - a.mean()) ** 2)))


# ---------------------------------------------------------------------------
# Point metrics
# ---------------------------------------------------------------------------


def test_hand_case_errors_are_y_minus_f_and_ratios_are_fractions():
    assert M.me(Y, F) == pytest.approx(-5 / 3, abs=1e-12)
    assert M.mae(Y, F) == 5
    assert M.rmse(Y, F) == 5
    assert M.mape(Y, F) == pytest.approx(0.045707, abs=1e-6)
    assert M.wape(Y, F) == pytest.approx(15 / 330, abs=1e-12)
    assert M.smape(Y, F) == pytest.approx(0.045369, abs=1e-6)
    assert M.pct_bias(Y, F) == pytest.approx(-5 / 330, abs=1e-12)
    assert M.tracking_signal(Y, F) == pytest.approx(-1, abs=1e-12)


def test_mape_raises_on_a_non_positive_actual_only_after_the_vector_checks():
    with pytest.raises(ValueError, match="positive"):
        M.mape([100, 0, 120], F)
    with pytest.raises(ValueError, match="positive"):
        M.mape([100, -1, 120], F)
    assert M.mape([1, math.nan, 3], [1, 2, 3]) is None  # the vector check wins: no raise
    assert M.mape([0, 1], [1, 2]) is None  # fewer than three points: None before the positivity check
    assert M.wape([0, 0, 0], [1, 2, 3]) is None
    assert M.pct_bias([0, 0, 0], [1, 2, 3]) is None
    assert M.tracking_signal([1, 2, 3], [1, 2, 3]) is None
    assert M.smape([0, 0, 0], [0, 0, 0]) == 0


# ---------------------------------------------------------------------------
# Scaled and relative
# ---------------------------------------------------------------------------


def test_mase_and_rmsse_scale_by_the_seasonal_naive_in_sample_error():
    insample = [10, 20, 30, 12, 22, 32, 14, 24, 34]
    y, f = [16, 26, 36], [15, 25, 38]
    assert M.mase(y, f, insample, 3) == pytest.approx(4 / 3 / 2, abs=1e-12)
    assert M.rmsse(y, f, insample, 3) == pytest.approx(math.sqrt(2) / 2, abs=1e-12)
    assert M.mase(y, f, insample, 9) is None
    assert M.mase(y, f, insample, 0) is None
    assert M.mase(y, f, insample, 1.5) is None
    assert M.mase(y, f, [5, 5, 5, 5], 1) is None
    # Null on ANY non-finite in-sample entry, even one no m-step difference touches.
    assert M.mase(y, f, [1, math.nan, 5, 4], 3) is None
    assert M.rmsse(y, f, [1, 2, math.inf, 4], 3) is None
    assert M.mase(y, f, [1, 2, 5, 4], 3) == pytest.approx(4 / 3 / 3, abs=1e-12)


def test_theil_u2_is_textbook_and_rrmse_the_plain_ratio():
    bench = [95, 100, 110]
    assert M.rrmse(Y, F, bench) == pytest.approx(5 / math.sqrt(75), abs=1e-12)
    assert M.theil_u2(Y, F, bench) == pytest.approx(0.590567, abs=1e-6)
    assert M.rrmse(Y, F, Y) is None
    assert M.theil_u2(Y, F, Y) is None
    assert M.theil_u2(Y, F, [0, 100, 110]) is None
    assert M.theil_u2([0, 110, 120], F, bench) == pytest.approx(1.097351, abs=1e-6)
    y_prev, y, f = [100, 110, 120], [110, 120, 130], [112, 118, 133]
    assert M.theil_u2(y, f, y_prev) == pytest.approx(0.231892, abs=1e-6)
    assert M.theil_u2(y, y_prev, y_prev) == pytest.approx(1, abs=1e-12)


def test_skill_and_aggregate_skill_clip_to_the_band():
    assert M.skill(0.8, 1) == pytest.approx(0.2, abs=1e-12)
    assert M.skill(1, 0) is None
    assert M.skill(-1, 1) is None
    assert M.skill(math.nan, 1) is None
    assert M.skill(None, 1) is None  # type: ignore[arg-type]
    assert M.aggregate_skill([0.8, 0.8, 0.8]) == pytest.approx(0.2, abs=1e-12)
    assert M.aggregate_skill([0.5, 2, 1]) == pytest.approx(0, abs=1e-12)
    assert M.aggregate_skill([0, 0.01, 0.005]) == pytest.approx(0.99, abs=1e-12)
    assert M.aggregate_skill([1000, 1000, 1000]) == pytest.approx(-99, abs=1e-9)


# ---------------------------------------------------------------------------
# Direction
# ---------------------------------------------------------------------------


def test_direction_uses_the_pt_move_above_zero_indicator():
    assert M.directional_accuracy([100] * 4, [110, 90, 105, 95], [105, 95, 99, 101]) == 0.5
    y_prev, y = [100, 100, 100], [100, 101, 99]
    assert M.directional_accuracy(y_prev, y, [99, 101, 99]) == 1  # flat month vs a down call: a hit
    assert M.directional_accuracy(y_prev, y, [101, 101, 99]) == pytest.approx(2 / 3, abs=1e-12)  # vs an up call: a miss
    pt = M.pesaran_timmermann(y_prev, y, [99, 101, 99])
    assert pt is not None
    assert pt.stat == pytest.approx(2.12132, abs=1e-5)
    assert pt.p == pytest.approx(0.0169, abs=1e-3)


def test_pesaran_timmermann_pins_and_one_way_moves():
    prev = [100.0] * 20
    y = [v + ((1 + i) if i % 2 == 0 else -(1 + i)) for i, v in enumerate(prev)]
    perfect = M.pesaran_timmermann(prev, y, y)
    assert perfect is not None and perfect.stat == pytest.approx(4.5883, abs=1e-3) and perfect.p < 1e-4
    wrong = M.pesaran_timmermann(prev, y, [200 - v for v in y])
    assert wrong is not None and wrong.stat == pytest.approx(-perfect.stat, abs=1e-9) and wrong.p > 0.99
    assert M.pesaran_timmermann(prev, [v + 1 for v in prev], [v + 2 for v in prev]) is None


def test_norm_cdf_is_the_abramowitz_stegun_approximation():
    xs = np.linspace(-6, 6, 241)
    exact = stats.norm.cdf(xs)
    approx = np.array([M.norm_cdf(float(x)) for x in xs])
    assert np.max(np.abs(approx - exact)) < 7.5e-8
    assert np.max(np.abs(approx - exact)) > 1e-10  # the approximation, not the exact CDF (parity with black76.ts)
    for x in xs[xs != 0]:
        assert M.norm_cdf(float(x)) + M.norm_cdf(float(-x)) == pytest.approx(1, abs=1e-15)
    # At exactly 0 the polynomial's coefficients sum to 0.999999999, so N(0) = 0.5000000005 on both
    # sides (black76.ts reflects only for x < 0, as this mirror does).
    assert M.norm_cdf(0.0) == pytest.approx(0.5000000005, abs=1e-15)
    with pytest.raises(ValueError):
        M.norm_cdf(math.nan)


# ---------------------------------------------------------------------------
# Quantile and interval scores
# ---------------------------------------------------------------------------

ROW = {"0.05": 80, "0.1": 85, "0.25": 92, "0.5": 100, "0.75": 108, "0.9": 115, "0.95": 120}


def test_pinball_and_crps_from_quantiles():
    assert M.pinball([100] * 3, [80] * 3, 0.05) == pytest.approx(1, abs=1e-12)
    assert M.pinball([100] * 3, [108] * 3, 0.75) == pytest.approx(2, abs=1e-12)
    assert M.pinball([100] * 3, [80] * 3, 0) is None
    assert M.pinball([100] * 3, [80] * 3, 1) is None
    assert M.crps_from_quantiles(100, ROW) == pytest.approx(18 / 7, abs=1e-12)
    losses = [M.pinball([100] * 3, [q] * 3, float(t)) for t, q in ROW.items()]
    assert M.crps_from_quantiles(100, ROW) == pytest.approx(2 * sum(losses) / len(losses), abs=1e-12)  # type: ignore[arg-type]
    assert M.crps_from_quantiles(100, {"0.5": 90}) == 10
    assert M.pinball_loss(100, 95, 0.9) == pytest.approx(4.5, abs=1e-12)
    assert M.pinball_loss(100, 105, 0.9) == pytest.approx(0.5, abs=1e-12)
    assert M.pinball_loss(100, 105, 1) is None


def test_quantile_rows_read_an_absent_key_as_partial_and_none_as_malformed():
    # An absent key is an absent quantile (TS undefined): a partial row.
    assert M.crps_from_quantiles(100, {"0.5": 100, "0.95": 120}) == pytest.approx(1, abs=1e-12)
    # None is JSON null, which TS refuses (Number.isFinite(null) is false): the row is malformed.
    assert M.crps_from_quantiles(100, {"0.5": 100, "0.95": 120, "0.1": None}) is None  # type: ignore[dict-item]
    assert M.pit_value(50, {"0.1": 10, "0.5": None, "0.9": 90}) is None  # type: ignore[dict-item]
    assert M.pit_ks([30, 50, 70], [{"0.1": 10, "0.9": 90}] * 2 + [{"0.1": 10, "0.9": None}]) is None  # type: ignore[list-item]
    assert M.crps_from_quantiles(100, {}) is None
    assert M.crps_from_quantiles(100, {"q10": 85}) is None
    assert M.crps_from_quantiles(100, {"1": 85}) is None
    assert M.crps_from_quantiles(100, {"0": 85}) is None
    assert M.crps_from_quantiles(100, {"0.5": math.nan}) is None
    assert M.crps_from_quantiles(math.nan, ROW) is None
    assert M.crps_from_quantiles(100, {"0.50": 97, "0.9": 110}) == pytest.approx((2 / 2) * (0.5 * 3 + 0.1 * 10), abs=1e-12)


def test_coverage_winkler_and_pit():
    y, lo, hi = [100, 110, 120], [95, 112, 100], [105, 118, 115]
    assert M.coverage(y, lo, hi) == pytest.approx(1 / 3, abs=1e-12)
    assert M.winkler(y, lo, hi, 0.1) == pytest.approx(57, abs=1e-12)
    assert M.winkler(y, lo, hi, 0) is None
    assert M.coverage(y, hi, lo) == 0
    row = {"0.05": 5, "0.5": 50, "0.95": 95}
    calibrated = [100 * ((i + 0.5) / 10) for i in range(10)]
    assert M.pit_ks(calibrated, [row] * 10) == pytest.approx(0.05, abs=1e-12)
    assert M.pit_ks([0, 200, 50], [row] * 3) == pytest.approx(1 / 3, abs=1e-12)
    grid = {"0.1": 10, "0.5": 50, "0.9": 90}
    assert M.pit_ks([30, 50, 70], [grid] * 3) == pytest.approx(0.3, abs=1e-12)
    assert M.pit_ks([30, 50, 70], [grid] * 2) is None
    assert M.pit_ks([30, 50, 70], [grid, grid, {"0.5": 50}]) is None
    # The per-row PIT the live scoring uses.
    assert M.pit_value(30, grid) == pytest.approx(0.3, abs=1e-12)
    assert M.pit_value(5, grid) == 0
    assert M.pit_value(95, grid) == 1
    assert M.pit_value(50, {"0.5": 50}) is None


# ---------------------------------------------------------------------------
# Newey-West, Diebold-Mariano, Giacomini-White
# ---------------------------------------------------------------------------


def test_newey_west_variance():
    d = [1, 2, 3, 4, 5]
    assert M.newey_west_variance(d, 0) == pytest.approx(2, abs=1e-12)
    assert M.newey_west_variance(d, 1) == pytest.approx(2.8, abs=1e-12)
    assert M.newey_west_variance(d, -1) is None
    assert M.newey_west_variance(d, 1.5) is None
    assert M.newey_west_variance([3, 3, 3], 0) == 0


def test_diebold_mariano_hln_h1_and_sign():
    e1, e2 = [1, 2, 3, 4, 5], [0] * 5
    se = M.diebold_mariano_hln(e1, e2, 1, "se")
    assert se is not None
    d = [v * v for v in e1]
    assert se.n == 5
    assert se.dm == pytest.approx(np.mean(d) / pop_sd(d) * math.sqrt(5), abs=1e-12)
    assert se.dm_star == pytest.approx(se.dm * math.sqrt(4 / 5), abs=1e-12)
    ae = M.diebold_mariano_hln(e1, e2, 1, "ae")
    assert ae is not None and ae.dm == pytest.approx(3 / pop_sd(e1) * math.sqrt(5), abs=1e-12)
    back = M.diebold_mariano_hln(e2, e1, 1, "ae")
    assert back is not None and back.dm == pytest.approx(-ae.dm, abs=1e-12)


def test_diebold_mariano_student_t_pins():
    def pin(t: float, z: list[float]) -> M.DmResult:
        m = t * pop_sd(z) / math.sqrt(len(z) - 1)
        r = M.diebold_mariano_hln([10 + m + v for v in z], [10.0] * len(z), 1, "ae")
        assert r is not None
        return r

    t10 = pin(2.228, list(range(-5, 6)))
    assert t10.n == 11 and t10.dm_star == pytest.approx(2.228, abs=1e-9) and t10.p == pytest.approx(0.050012, abs=1e-5)
    t4 = pin(1.5, [-2, -1, 0, 1, 2])
    assert t4.p == pytest.approx(0.208, abs=1e-4)
    assert pin(0, [-1, 0, 1]).p == pytest.approx(1, abs=1e-12)
    for t, df in ((0.3, 5), (2.5, 30), (8.0, 100), (1.0, 2)):
        assert M.student_t_two_sided_p(t, df) == pytest.approx(2 * stats.t.sf(t, df), abs=1e-12)


def test_diebold_mariano_nulls():
    e = [1, 2, 3, 4, 5]
    assert M.diebold_mariano_hln(e, e, 1, "se") is None
    assert M.diebold_mariano_hln(e, [-v for v in e], 1, "ae") is None
    assert M.diebold_mariano_hln(e, [0] * 5, 5, "se") is None  # HLN factor 0
    assert M.diebold_mariano_hln(e, [0] * 5, 6, "se") is None
    assert M.diebold_mariano_hln(e, [0] * 5, 0, "se") is None
    assert M.diebold_mariano_hln(e, [0] * 5, 1.5, "se") is None
    assert M.diebold_mariano_hln(e, [0] * 5, 2, "se") is not None


def test_giacomini_white_size_and_power():
    rng = np.random.default_rng(20261111)
    # Size: an i.i.d. zero-mean differential rejects at about the nominal 5 %.
    rejections = 0
    reps = 300
    for _ in range(reps):
        r = M.giacomini_white(rng.normal(size=200), 1)
        assert r is not None and 0 <= r.p <= 1 and r.n == 199
        rejections += r.p < 0.05
    assert 0.02 <= rejections / reps <= 0.10
    # Power on an unconditional difference.
    shifted = M.giacomini_white(0.6 + rng.normal(size=200), 1)
    assert shifted is not None and shifted.p < 1e-6
    # A differential with mean zero but predictable from its own lag: DM sees nothing, GW does.
    d = np.zeros(400)
    eps = rng.normal(size=400)
    for t in range(1, 400):
        d[t] = 0.6 * d[t - 1] + eps[t]
    d = d - d.mean()
    gw = M.giacomini_white(d, 1)
    dm = M.diebold_mariano_hln(d + 10, np.full(400, 10.0), 1, "ae")
    assert gw is not None and gw.p < 1e-6
    assert dm is not None and dm.p > 0.5


def test_giacomini_white_multi_step_and_nulls():
    rng = np.random.default_rng(7)
    eps = rng.normal(size=303)
    d = eps[3:] + eps[2:-1] + eps[1:-2]  # an MA(2) differential, as overlapping h = 3 forecasts give
    r = M.giacomini_white(d, 3)
    assert r is not None and r.n == len(d) - 3 and math.isfinite(r.stat) and 0 <= r.p <= 1
    assert M.giacomini_white([1.0] * 50, 1) is None  # constant: singular
    assert M.giacomini_white([0.0] * 50, 2) is None
    assert M.giacomini_white([1, 2, 3], 1) is None  # fewer than three usable points
    assert M.giacomini_white([1, 2, math.nan, 4, 5, 6], 1) is None
    assert M.giacomini_white(list(rng.normal(size=20)), 0) is None


def gw_reference(d: list[float], h: int) -> tuple[float, float, int]:
    """The GW statistic written out with plain loops (no numpy linear algebra), independently of metrics.py: Z_t =
    (d_t, d_{t-h} d_t) for t = h .. n-1, Omega = Z'Z/n at h = 1 and, beyond, the demeaned Gamma_0 plus
    sum_{j=1}^{h-1} (1 - j/h)(Gamma_j + Gamma_j'); stat = n Zbar' Omega^-1 Zbar, and the chi2(2) tail is exp(-stat/2)."""
    rows = [(d[t], d[t - h] * d[t]) for t in range(h, len(d))]
    n = len(rows)
    zbar = [sum(r[k] for r in rows) / n for k in (0, 1)]
    if h == 1:
        om = [[sum(r[a] * r[b] for r in rows) / n for b in (0, 1)] for a in (0, 1)]
    else:
        zc = [(r[0] - zbar[0], r[1] - zbar[1]) for r in rows]
        om = [[sum(c[a] * c[b] for c in zc) / n for b in (0, 1)] for a in (0, 1)]
        for j in range(1, h):
            w = 1 - j / h
            for a in (0, 1):
                for b in (0, 1):
                    om[a][b] += w * (sum(zc[t][a] * zc[t - j][b] + zc[t][b] * zc[t - j][a] for t in range(j, n)) / n)
    det = om[0][0] * om[1][1] - om[0][1] * om[1][0]
    inv = [[om[1][1] / det, -om[0][1] / det], [-om[1][0] / det, om[0][0] / det]]
    stat = n * sum(zbar[a] * inv[a][b] * zbar[b] for a in (0, 1) for b in (0, 1))
    return stat, math.exp(-stat / 2), n


def overlapping_differential(rng: np.random.Generator, n: int, h: int, shift: float = 0.0) -> list[float]:
    """Squared-loss differential of two overlapping h-step forecasts (each error a sum of h shocks), unit scale."""
    ea, eb = rng.normal(size=n + 2 * h), rng.normal(size=n + 2 * h)
    a = np.array([ea[s + 1 : s + h + 1].sum() for s in range(n)])
    b = np.array([eb[s + 1 : s + h + 1].sum() for s in range(n)])
    return [float(v) for v in (a * a - b * b) / h + shift]


@pytest.mark.parametrize("h", [1, 3, 12])
def test_giacomini_white_equals_the_written_out_statistic(h):
    # Pins the instrument (d_{t-h}, the latest differential observed at the origin) and the HAC weights (1 - j/h).
    rng = np.random.default_rng(20261111 + h)
    for shift in (0.0, 0.35):
        d = overlapping_differential(rng, 150, h, shift)
        r = M.giacomini_white(d, h)
        stat, p, n = gw_reference(d, h)
        assert r is not None and r.n == n == 150 - h
        assert r.stat == pytest.approx(stat, rel=1e-12, abs=1e-12)
        assert r.p == pytest.approx(p, rel=1e-10, abs=1e-12)


def test_giacomini_white_does_not_depend_on_the_units_of_d():
    # The Wald statistic is scale-free; before the standardization a price-scale differential made the
    # conditioning check refuse (None) from |d| of about 1e3 at h = 12.
    rng = np.random.default_rng(7)
    for h in (1, 6, 12):
        d = np.asarray(overlapping_differential(rng, 90, h, 0.2))
        base = M.giacomini_white(d, h)
        assert base is not None
        for c in (1e-3, 1.0, 1e3, 1e6):
            r = M.giacomini_white(d * c, h)
            assert r is not None, (h, c)
            assert r.stat == pytest.approx(base.stat, rel=1e-9) and r.p == pytest.approx(base.p, rel=1e-9, abs=1e-15) and r.n == base.n
    # A constant differential is still singular at any scale, and an all-zero one has nothing to test.
    for c in (1e-3, 1.0, 1e6):
        assert M.giacomini_white([c] * 50, 1) is None and M.giacomini_white([c] * 50, 4) is None
    assert M.giacomini_white([0.0] * 50, 1) is None


# ---------------------------------------------------------------------------
# Moving-block bootstrap
# ---------------------------------------------------------------------------

VALUES = [i + 5 * math.sin(i) for i in range(30)]


def mean_of(x: np.ndarray) -> float:
    return float(np.mean(x))


def test_block_bootstrap_is_deterministic_and_brackets_the_estimate():
    a = M.block_bootstrap_ci(VALUES, 4, 300, 20261108, mean_of)
    b = M.block_bootstrap_ci(VALUES, 4, 300, 20261108, mean_of)
    assert a is not None and a == b
    assert a.estimate == pytest.approx(np.mean(VALUES), abs=1e-12)
    assert a.lo < a.estimate < a.hi
    assert M.block_bootstrap_ci(VALUES, 4, 300, 7, mean_of) != a


def test_block_bootstrap_nulls_and_the_one_block_case():
    assert M.block_bootstrap_ci(VALUES, 31, 100, 1, mean_of) is None
    assert M.block_bootstrap_ci(VALUES, 0, 100, 1, mean_of) is None
    assert M.block_bootstrap_ci(VALUES, 4, 0, 1, mean_of) is None
    assert M.block_bootstrap_ci(VALUES, 4, 100, 1.5, mean_of) is None  # type: ignore[arg-type]
    assert M.block_bootstrap_ci(VALUES, 4, 100, 1, lambda s: None) is None
    assert M.block_bootstrap_ci(VALUES, 4, 100, 1, lambda s: math.nan) is None
    full = M.block_bootstrap_ci(VALUES, 30, 50, 1, mean_of)
    assert full is not None and full.lo == pytest.approx(full.estimate, abs=1e-12) and full.hi == pytest.approx(full.estimate, abs=1e-12)
    with pytest.raises(ValueError):
        M.block_bootstrap_indices(30, 31, 10, 1)


def test_block_bootstrap_indices_are_moving_blocks():
    idx = M.block_bootstrap_indices(20, 4, 50, 3)
    assert idx.shape == (50, 20)
    for row in idx:
        for k in range(0, 20, 4):
            block = row[k : k + 4]
            assert list(block) == list(range(block[0], block[0] + len(block)))
            assert 0 <= block[0] <= 16
    assert M.block_bootstrap_indices(20, 4, 50, 3).tolist() == idx.tolist()
    assert M.block_bootstrap_indices(20, 4, 50, -3).shape == (50, 20)  # a negative seed is taken mod 2**32, as mulberry32 does


def test_vectorised_bootstrap_equals_the_scalar_one():
    scalar = M.block_bootstrap_ci(VALUES, 3, 500, 11, mean_of)
    vec = M.block_bootstrap_ci_vec([VALUES], 3, 500, 11, lambda a: a.mean(axis=1))
    assert scalar is not None and vec is not None
    assert vec.lo == pytest.approx(scalar.lo, abs=1e-12) and vec.hi == pytest.approx(scalar.hi, abs=1e-12) and vec.estimate == pytest.approx(scalar.estimate, abs=1e-12)
    # Paired: an RMSE ratio over the same resampled origins.
    rng = np.random.default_rng(5)
    e1, e2 = rng.normal(0, 1.0, 120), rng.normal(0, 1.3, 120)
    ci = M.block_bootstrap_ci_vec([e1, e2], 3, 1000, 7, lambda a, b: np.sqrt((a * a).mean(axis=1)) / np.sqrt((b * b).mean(axis=1)))
    assert ci is not None and ci.lo < ci.estimate < ci.hi
    assert ci.estimate == pytest.approx(M.rrmse(np.zeros(120), -e1, -e2), abs=1e-12)  # type: ignore[arg-type]
    assert M.block_bootstrap_ci_vec([e1, e2[:-1]], 3, 100, 7, lambda a, b: a.mean(axis=1)) is None


# ---------------------------------------------------------------------------
# Null discipline
# ---------------------------------------------------------------------------


def test_every_vector_function_is_none_below_three_points_and_on_bad_vectors():
    two = [1, 2]
    row = {"0.1": 1, "0.9": 3}
    calls = [
        lambda: M.me(two, two), lambda: M.pct_bias(two, two), lambda: M.tracking_signal(two, two),
        lambda: M.mae(two, two), lambda: M.rmse(two, two), lambda: M.mape(two, two), lambda: M.smape(two, two),
        lambda: M.wape(two, two), lambda: M.mase(two, two, [1, 2, 3, 4], 1), lambda: M.rmsse(two, two, [1, 2, 3, 4], 1),
        lambda: M.theil_u2(two, two, two), lambda: M.rrmse(two, two, two), lambda: M.aggregate_skill(two),
        lambda: M.directional_accuracy(two, two, two), lambda: M.pesaran_timmermann(two, two, two),
        lambda: M.pinball(two, two, 0.5), lambda: M.coverage(two, two, two), lambda: M.winkler(two, two, two, 0.1),
        lambda: M.pit_ks(two, [row, row]), lambda: M.newey_west_variance(two, 0), lambda: M.diebold_mariano_hln(two, two, 1, "se"),
        lambda: M.block_bootstrap_ci(two, 1, 10, 1, mean_of), lambda: M.giacomini_white(two, 1),
    ]
    for call in calls:
        assert call() is None
    three, four, nan = [1, 2, 3], [1, 2, 3, 4], [1, math.nan, 3]
    assert M.mae(three, four) is None
    assert M.rrmse(three, three, four) is None
    assert M.coverage(three, three, four) is None
    assert M.diebold_mariano_hln(three, four, 1, "ae") is None
    assert M.mae(nan, three) is None
    assert M.rmse(three, [1, math.inf, 3]) is None
    assert M.newey_west_variance(nan, 0) is None
    assert M.aggregate_skill(nan) is None
    assert M.mae([1, None, 3], three) is None  # type: ignore[list-item]
    assert M.mae("abc", three) is None  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# The parity fixture and the metric ids
# ---------------------------------------------------------------------------


def test_the_parity_fixture_on_disk_is_current():
    """shared/procurement/__fixtures__/metrics_parity.json equals a fresh build (rerun gen_fixtures.py after a metrics change)."""
    assert gen_fixtures.stale_reason() is None, f"{gen_fixtures.stale_reason()} - run python ml/procurement/tests/gen_fixtures.py"


def test_the_freshness_check_sees_a_changed_value_but_not_a_last_bit():
    a = {"cases": [{"expected": 0.123456789, "args": ["@y", 1]}]}
    assert gen_fixtures.first_difference(a, {"cases": [{"expected": 0.123456789 * (1 + 1e-15), "args": ["@y", 1]}]}) is None
    assert gen_fixtures.first_difference(a, {"cases": [{"expected": 0.1234568, "args": ["@y", 1]}]}) == "$.cases[0].expected: 0.123456789 vs 0.1234568"
    assert gen_fixtures.first_difference(a, {"cases": [{"expected": None, "args": ["@y", 1]}]}) is not None
    assert gen_fixtures.first_difference(a, {"cases": [{"expected": 0.123456789, "args": ["@f", 1]}]}) is not None


def test_the_fixture_covers_every_ts_export(repo_root):
    src = (repo_root / "shared" / "procurement" / "metrics.ts").read_text(encoding="utf-8")
    exported = sorted(re.findall(r"^export function (\w+)", src, flags=re.M))
    assert exported == sorted(gen_fixtures.FUNCTIONS)


def test_metric_ids_mirror_forecast_metrics(repo_root):
    src = (repo_root / "shared" / "procurement.ts").read_text(encoding="utf-8")
    block = re.search(r"export const FORECAST_METRICS = \[(.*?)\] as const", src, flags=re.S)
    assert block is not None
    assert tuple(re.findall(r"'([a-z0-9_]+)'", block.group(1))) == M.METRIC_IDS
