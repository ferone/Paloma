"""benchmarks.py: the four benchmarks of facts.md section 2.6, the counted no-change fills, and the
empirical quantiles drawn from each benchmark's own PAST h-step log errors only."""
from __future__ import annotations

import math
import shutil

import numpy as np
import pytest

from procurement import data as D
from procurement.benchmarks import MIN_PAST_ERRORS, Benchmarks, empirical_quantiles, summarize


@pytest.fixture(scope="module")
def folder(synth_dir):
    return D.load_folder(synth_dir)


@pytest.fixture(scope="module")
def bench(folder):
    return Benchmarks(folder)


def test_naive_and_snaive_points(folder, bench):
    y = folder.target.y
    for origin in (folder.origins[0], folder.origins[40], folder.origins[-1]):
        i = folder.origin_index(origin)
        for h in range(1, 13):
            assert bench.point("naive", origin, h) == (float(y[i]), False, None)
            assert bench.point("snaive", origin, h) == (float(y[i + h - 12]), False, None)  # 12 months before the target month
    # snaive reaches the same calendar month of the last observed year beyond h = 12 is not used here: h <= 12 only
    with pytest.raises(ValueError):
        bench.point("naive", folder.origins[0], 13)
    with pytest.raises(ValueError):
        bench.point("ets", folder.origins[0], 1)


def test_futures_reads_the_strip_and_fills_a_missing_close_with_no_change(folder, bench):
    y = folder.target.y
    gaps = [k for k, p in folder.strip.items() if p.implied is None]
    assert gaps
    for (origin, h), p in folder.strip.items():
        i = folder.origin_index(origin)
        value, filled, _ = bench.point("futures", origin, h)
        if p.implied is None:
            assert filled and value == float(y[i])
        else:
            assert not filled and value == p.implied
    with pytest.raises(KeyError):
        bench.point("futures", 50, 1)  # not a candidate origin: no strip row, no forecast


def test_wasde_reads_its_price_with_the_basis_and_fills_an_omitted_pair(folder, bench):
    y = folder.target.y
    omitted = [o for o in folder.origins if not any(k[0] == o for k in folder.wasde)]
    assert omitted
    for origin in folder.origins[:6] + folder.origins[60:62]:
        i = folder.origin_index(origin)
        for h in range(1, 13):
            value, filled, basis = bench.point("wasde", origin, h)
            w = folder.wasde.get((origin, D.month_add(D.month_of(origin), h)))
            if w is None:
                assert origin in omitted and filled and value == float(y[i]) and basis is None
            else:
                assert not filled and value == w.value and basis == w.basis


def test_the_fills_are_counted(folder, bench):
    forecasts = [bench.forecast(m, o, h) for m in D.BENCHMARK_METHODS for o in folder.origins for h in range(1, 13)]
    lines = summarize(forecasts)
    total = len(folder.origins) * 12
    n_strip_gaps = sum(1 for p in folder.strip.values() if p.implied is None)
    n_wasde_fills = sum(1 for o in folder.origins for h in range(1, 13) if (o, D.month_add(D.month_of(o), h)) not in folder.wasde)
    assert f"futures: {n_strip_gaps} of {total} points filled with the no-change forecast (no bar of the covering contract on or before the origin)" in lines
    assert f"wasde: {n_wasde_fills} of {total} points filled with the no-change forecast (no WASDE farm-price vintage visible at the origin)" in lines
    assert not any(line.startswith(("naive:", "snaive:")) for line in lines)
    assert any(line.startswith("futures:") and "took their quantiles from the no-change forecast" in line for line in lines)
    assert any(line.startswith("wasde: ") and "on basis range_midpoint" in line for line in lines)


def test_empirical_quantiles_are_the_point_times_exp_of_error_quantiles():
    errors = [-0.1, -0.05, 0.0, 0.02, 0.08]
    q = empirical_quantiles(200.0, errors)
    assert list(q) == list(D.QUANTILE_KEYS)
    for k, tau in zip(D.QUANTILE_KEYS, D.QUANTILES):
        assert q[k] == pytest.approx(200 * math.exp(float(np.quantile(errors, tau))), rel=1e-15)
    assert all(a <= b for a, b in zip(list(q.values()), list(q.values())[1:]))
    with pytest.raises(ValueError):
        empirical_quantiles(200.0, [])
    with pytest.raises(ValueError):
        empirical_quantiles(0.0, errors)


def test_quantiles_use_only_errors_observed_at_the_origin(folder, bench):
    origin = folder.origins[30]
    i = folder.origin_index(origin)
    log_y = np.log(folder.target.y)
    for h in (1, 6, 12):
        errs = bench.past_log_errors("naive", origin, h)
        # every origin t with t + h <= i, from the first month: the boundary t = i - h included, t = i - h + 1 not
        assert len(errs) == i - h + 1
        expected = np.array([log_y[t + h] - log_y[t] for t in range(0, i - h + 1)])
        assert np.allclose(errs, expected, rtol=0, atol=1e-15)
        f = bench.forecast("naive", origin, h)
        assert f.quantile_source == "own" and f.n_errors == i - h + 1
        assert f.quantiles == empirical_quantiles(f.point, expected)


def test_poisoning_every_later_month_changes_no_forecast_at_the_origin(synth_dir, tmp_path, folder, bench):
    origin = folder.origins[50]
    i = folder.origin_index(origin)
    poisoned = tmp_path / "poisoned"
    shutil.copytree(synth_dir, poisoned)
    path = poisoned / "target_price_usd.csv"
    lines = path.read_text(encoding="utf-8").splitlines()
    out = [lines[0]]
    for k, line in enumerate(lines[1:]):
        cells = line.split(",")
        if k > i:
            cells[1] = repr(float(cells[1]) * 3.7 + 11)
        out.append(",".join(cells))
    path.write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
    other = Benchmarks(D.load_folder(poisoned))
    assert not np.array_equal(other.folder.target.y, folder.target.y)
    for method in D.BENCHMARK_METHODS:
        for h in range(1, 13):
            for start in (0, D.window_start(i, "fixed")):
                assert other.forecast(method, origin, h, start) == bench.forecast(method, origin, h, start), (method, h, start)


def test_futures_borrows_the_no_change_errors_until_it_has_its_own(folder, bench):
    first = bench.forecast("futures", folder.origins[0], 1)
    assert first.quantile_source == "naive" and first.n_errors == folder.origin_index(folder.origins[0])
    late = bench.forecast("futures", folder.origins[-1], 1)
    assert late.quantile_source == "own" and late.n_errors >= MIN_PAST_ERRORS
    own = bench.past_log_errors("futures", folder.origins[-1], 1)
    assert late.n_errors == len(own) and late.quantiles == empirical_quantiles(late.point, own)
    # the strip's own errors never include a filled (no-change) point
    gap_origin, gap_h = next(k for k, p in folder.strip.items() if p.implied is None)
    gi = folder.origin_index(gap_origin)
    assert math.isnan(bench._errors["futures"][gi, gap_h])
    filled = bench.forecast("futures", gap_origin, gap_h)
    assert filled.filled and filled.quantile_source == "naive"


def test_the_fixed_window_restricts_the_error_sample(folder, bench):
    origin = folder.origins[-1]
    i = folder.origin_index(origin)
    start = D.window_start(i, "fixed")
    for h in (1, 12):
        f = bench.forecast("naive", origin, h, start)
        assert f.n_errors == (i - h) - start + 1 == D.FIXED_WINDOW_MONTHS - h
        assert f.point == bench.forecast("naive", origin, h).point


def test_every_forecast_has_seven_positive_monotone_quantiles(folder, bench):
    for method in D.BENCHMARK_METHODS:
        for origin in folder.origins[::17]:
            for h in range(1, 13):
                f = bench.forecast(method, origin, h)
                assert list(f.quantiles) == list(D.QUANTILE_KEYS)
                vals = list(f.quantiles.values())
                assert all(v > 0 and math.isfinite(v) for v in vals)
                assert all(a <= b for a, b in zip(vals, vals[1:]))
                assert f.target_month == D.month_add(D.month_of(origin), h) and f.origin == origin


def test_the_live_origin_has_every_benchmark(folder, bench):
    live = folder.live_origin
    for method in D.BENCHMARK_METHODS:
        for h in range(1, 13):
            f = bench.forecast(method, live, h)
            assert f.point > 0 and len(f.quantiles) == 7
