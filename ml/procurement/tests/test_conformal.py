"""conformal.py (adaptive conformal inference on the 0.1/0.9 and 0.05/0.95 pairs, facts.md section 4)
and ensemble.py (median point, Vincentized quantiles)."""
from __future__ import annotations

import json
import math

import numpy as np
import pytest

from procurement import conformal as C
from procurement import data as D
from procurement import ensemble as E
from procurement.conformal import ACI_GAMMA, ACI_MIN_SCORES, AciCalibrator, aci_adjust_stream, conformal_radius, conformity_score
from procurement.ensemble import NOT_MEMBERS, ensemble, vincentize

Z = dict(zip(D.QUANTILE_KEYS, (-1.6448536269514722, -1.2815515655446004, -0.6744897501960817, 0.0, 0.6744897501960817, 1.2815515655446004, 1.6448536269514722)))


def lognormal_row(point: float, sigma: float) -> dict[str, float]:
    return {k: point * math.exp(sigma * z) for k, z in Z.items()}


def iid_prices(n: int, sigma: float, seed: int) -> np.ndarray:
    return 100 * np.exp(sigma * np.random.default_rng(seed).normal(size=n))


def run_stream(y: np.ndarray, h: int, sigma_model: float) -> tuple[list[dict[str, float]], AciCalibrator, list[int]]:
    origins = list(range(0, len(y) - h))
    rows = [lognormal_row(100.0, sigma_model) for _ in origins]
    adjusted, cal = aci_adjust_stream(origins, rows, y, h)
    return adjusted, cal, origins


# ---------------------------------------------------------------------------
# Building blocks
# ---------------------------------------------------------------------------


def test_the_conformity_score_and_radius():
    assert conformity_score(90, 110, 100) == pytest.approx(max(math.log(0.9), math.log(100 / 110)), abs=1e-15)
    assert conformity_score(90, 110, 121) == pytest.approx(math.log(1.1), abs=1e-15)  # outside: positive
    assert conformity_score(0, 110, 100) is None and conformity_score(90, 110, -1) is None and conformity_score(None, 1, 1) is None  # type: ignore[arg-type]
    scores = [0.1, -0.2, 0.3, 0.0, -0.1]
    assert conformal_radius(scores, 0.2) == 0.3  # ceil(6 * 0.8) = 5th smallest
    assert conformal_radius(scores, 0.5) == 0.0  # ceil(3) = 3rd
    assert conformal_radius(scores, -0.4) == 0.3 and conformal_radius(scores, 1.4) == -0.2  # clamped, never infinite
    with pytest.raises(ValueError):
        conformal_radius([], 0.2)


# ---------------------------------------------------------------------------
# Coverage: py-pipeline's criterion (0.8 +- 0.05 after 60 origins), at h = 1 and h = 12
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("h", [1, 12])
@pytest.mark.parametrize(("sigma_model", "label"), [(0.05, "too narrow"), (0.18, "too wide")])
def test_aci_converges_to_the_target_coverage(h, sigma_model, label):
    y = iid_prices(460, 0.1, seed=2026 + h)
    adjusted, cal, origins = run_stream(y, h, sigma_model)
    raw_cov = np.mean([lognormal_row(100.0, sigma_model)["0.1"] <= y[i + h] <= lognormal_row(100.0, sigma_model)["0.9"] for i in origins])
    assert abs(raw_cov - 0.8) > 0.15, label  # the base band really is miscalibrated
    cov80 = cal.coverage(0.8, since_origin=60)
    cov90 = cal.coverage(0.9, since_origin=60)
    assert cov80 is not None and abs(cov80 - 0.8) <= 0.05, (label, cov80)
    assert cov90 is not None and abs(cov90 - 0.9) <= 0.05, (label, cov90)
    # recomputed from the issued rows themselves, over the outcomes the stream has seen (target <= last origin)
    hits = [adjusted[k]["0.1"] <= y[i + h] <= adjusted[k]["0.9"] for k, i in enumerate(origins) if i >= 60 and i + h <= origins[-1]]
    assert np.mean(hits) == pytest.approx(cov80, abs=1e-12)


# ---------------------------------------------------------------------------
# Leakage, ordering, shape
# ---------------------------------------------------------------------------


def test_no_residual_of_an_unobserved_target_month_reaches_a_band():
    h = 6
    y = iid_prices(200, 0.1, seed=9)
    clean, _, origins = run_stream(y, h, 0.06)
    for i in (20, 47, 120, 180):
        poisoned = y.copy()
        poisoned[i + 1 :] = 1e6  # every month after the origin
        rows = [lognormal_row(100.0, 0.06) for _ in origins[: i + 1]]
        adjusted, cal = aci_adjust_stream(origins[: i + 1], rows, poisoned, h)
        assert adjusted[-1] == clean[i]
        assert cal.revealed_through <= i


def test_the_stream_runs_forward_only():
    cal = AciCalibrator(3)
    y = iid_prices(20, 0.1, seed=1)
    cal.adjust(5, lognormal_row(100, 0.1), y)
    cal.adjust(5, lognormal_row(100, 0.1), y)
    with pytest.raises(ValueError, match="forward only"):
        cal.adjust(4, lognormal_row(100, 0.1), y)
    with pytest.raises(ValueError):
        AciCalibrator(0)


def test_inner_quantiles_stay_and_the_bands_never_cross():
    y = iid_prices(300, 0.1, seed=4)
    for sigma_model in (0.02, 0.06, 0.3):
        adjusted, _, origins = run_stream(y, 2, sigma_model)
        raw = lognormal_row(100.0, sigma_model)
        for row in adjusted:
            for k in ("0.25", "0.5", "0.75"):
                assert row[k] == raw[k]
            vals = [row[k] for k in D.QUANTILE_KEYS]
            assert all(math.isfinite(v) for v in vals)
            assert all(a <= b for a, b in zip(vals, vals[1:]))


def test_the_warm_up_issues_the_raw_band():
    y = iid_prices(100, 0.1, seed=5)
    adjusted, cal, origins = run_stream(y, 1, 0.05)
    raw = lognormal_row(100.0, 0.05)
    # at origin i, i outcomes are revealed (h = 1): the first ACI_MIN_SCORES origins see fewer scores
    for i in range(ACI_MIN_SCORES):
        assert adjusted[i] == raw
    assert adjusted[ACI_MIN_SCORES + 5] != raw
    assert cal.trace[0]["n_scores"][0.8] == 0 and cal.trace[ACI_MIN_SCORES]["n_scores"][0.8] == ACI_MIN_SCORES
    # the raw band of the warm-up missed often (it is 2x too narrow) but never moved alpha
    misses = sum(1 for i in range(ACI_MIN_SCORES) if not raw["0.1"] <= y[i + 1] <= raw["0.9"])
    assert misses >= 3
    assert cal.trace[ACI_MIN_SCORES]["alpha"] == {0.8: 1 - 0.8, 0.9: 1 - 0.9}
    assert cal.trace[ACI_MIN_SCORES + 3]["alpha"] != cal.trace[ACI_MIN_SCORES]["alpha"]


def test_an_inner_band_wider_than_the_target_keeps_the_outer_bands_conservative():
    # The model's own 0.25/0.75 band covers ~95 %: the outer bands may not narrow inside it (facts.md section 4).
    y = iid_prices(460, 0.1, seed=12)
    adjusted, cal, origins = run_stream(y, 1, 0.3)
    raw = lognormal_row(100.0, 0.3)
    assert all(row["0.1"] == raw["0.25"] and row["0.9"] == raw["0.75"] for row in adjusted[100:])
    cov80 = cal.coverage(0.8, since_origin=60)
    assert cov80 is not None and cov80 >= 0.9


@pytest.mark.parametrize(
    "keep",
    [("0.05", "0.1", "0.5", "0.9", "0.95"), ("0.05", "0.1", "0.9", "0.95"), ("0.1", "0.9"), ("0.05", "0.95")],
)
def test_a_row_without_the_inner_pair_is_never_inverted(keep):
    # Wide bands first (their outcomes land deep inside: a strongly negative radius), then narrow ones that the
    # same radius would turn inside out. The narrowing stops at the median when the row has one, else at the
    # pair's own geometric midpoint (100 here); no issued row crosses and the median stays the model's.
    y = iid_prices(160, 0.1, seed=13)
    rows = [{k: v for k, v in lognormal_row(100.0, 0.5 if i < 80 else 0.01).items() if k in keep} for i in range(150)]
    adjusted, _ = aci_adjust_stream(list(range(150)), rows, y, 1)
    for raw, row in zip(rows, adjusted):
        assert list(row) == [k for k in D.QUANTILE_KEYS if k in keep]
        vals = list(row.values())
        assert all(a <= b for a, b in zip(vals, vals[1:])), row
        if "0.5" in row:
            assert row["0.5"] == raw["0.5"]
    narrow = adjusted[85]  # just after the switch: the radius is still the wide bands'
    lo_key, hi_key = keep[0], keep[-1]
    assert narrow[lo_key] > rows[85][lo_key] and narrow[hi_key] < rows[85][hi_key]  # narrowed, really
    assert narrow[lo_key] == pytest.approx(100.0, rel=1e-12) and narrow[hi_key] == pytest.approx(100.0, rel=1e-12)  # down to the anchor


def test_a_full_skewed_row_is_bounded_by_its_own_inner_pair_not_the_midpoint():
    # 0.05 ... 0.95 = 50, 60, 99, 100, 101, 105, 110: the 0.1/0.9 midpoint sqrt(60 * 105) = 79.4 sits below the 0.25.
    skewed = dict(zip(D.QUANTILE_KEYS, (50.0, 60.0, 99.0, 100.0, 101.0, 105.0, 110.0)))
    y = iid_prices(160, 0.1, seed=14)
    rows = [lognormal_row(100.0, 0.8) for _ in range(80)] + [dict(skewed) for _ in range(70)]
    adjusted, _ = aci_adjust_stream(list(range(150)), rows, y, 1)
    capped = [row for row in adjusted[80:] if row["0.1"] == 99.0]
    assert capped and all(row["0.9"] >= 101.0 for row in capped)  # held at the model's 0.25 / 0.75
    for row in adjusted[80:]:
        assert [row[k] for k in ("0.25", "0.5", "0.75")] == [99.0, 100.0, 101.0]
        vals = [row[k] for k in D.QUANTILE_KEYS]
        assert all(a <= b for a, b in zip(vals, vals[1:]))


def test_the_skipped_bands_are_worded_for_the_warnings():
    y = iid_prices(40, 0.1, seed=8)
    bad = AciCalibrator(1)
    for i in range(30):
        bad.adjust(i, lognormal_row(100.0, 0.1) | {"0.05": -3.0}, y)
    lone = AciCalibrator(3)
    for i in range(5):
        lone.adjust(i, {k: v for k, v in lognormal_row(100.0, 0.1).items() if k != "0.9"}, y)  # 0.1 without its 0.9
    good = AciCalibrator(2)
    good.adjust(0, lognormal_row(100.0, 0.1), y)
    lines = C.summarize({("ets", 1, "expanding"): bad, ("ets", 3, "expanding"): lone, ("theta", 2, "fixed"): good})
    assert lines == [
        "ets expanding: 35 band(s) (80 % or 90 %) issued without conformal adjustment at h 1, 3 - a bound missing, non-positive or non-finite, so the band is the model's own"
    ]
    assert C.summarize({("theta", 2, "fixed"): good}) == []


def test_a_runaway_alpha_still_gives_finite_bands():
    y = iid_prices(150, 0.3, seed=6)
    origins = list(range(149))
    rows = [lognormal_row(100.0, 0.001) for _ in origins]
    adjusted, cal = aci_adjust_stream(origins, rows, y, 1, gamma=0.5)
    assert min(cal.alpha.values()) < 0  # alpha left (0, 1)
    assert all(math.isfinite(v) for row in adjusted for v in row.values())


def test_an_unscorable_pair_is_issued_as_given_and_counted():
    cal = AciCalibrator(1)
    y = iid_prices(40, 0.1, seed=8)
    row = lognormal_row(100.0, 0.1) | {"0.05": -3.0}
    out = None
    for i in range(30):
        out = cal.adjust(i, row, y)
    assert out is not None and out["0.05"] == -3.0 and cal.skipped == 30
    assert len(cal.scores[0.9]) == 0 and len(cal.scores[0.8]) == 29


def test_the_state_round_trips_and_continues_identically():
    h = 3
    y = iid_prices(260, 0.1, seed=10)
    origins = list(range(250))
    rows = [lognormal_row(100.0, 0.07) for _ in origins]
    a = AciCalibrator(h)
    for i in origins[:120]:
        a.adjust(i, rows[i], y)
    b = AciCalibrator.from_state(json.loads(json.dumps(a.state())))
    assert b.state() == a.state()
    for i in origins[120:]:
        assert a.adjust(i, rows[i], y) == b.adjust(i, rows[i], y)
    assert a.alpha == b.alpha and a.coverage(0.8) == b.coverage(0.8)
    assert ACI_GAMMA == 0.01


# ---------------------------------------------------------------------------
# Ensemble
# ---------------------------------------------------------------------------


def test_the_ensemble_is_the_median_point_and_the_mean_of_each_tau():
    rows = {m: lognormal_row(p, s) for m, p, s in (("ets", 100, 0.1), ("theta", 110, 0.05), ("arimax", 90, 0.2), ("lgbm", 130, 0.1))}
    members = {m: (float(r["0.5"]), r) for m, r in rows.items()}
    e = ensemble(members)
    assert e.point == pytest.approx(105, abs=1e-12)  # median of 90, 100, 110, 130
    assert e.members == ("ets", "theta", "arimax", "lgbm")
    for k in D.QUANTILE_KEYS:
        assert e.quantiles[k] == pytest.approx(np.mean([r[k] for r in rows.values()]), abs=1e-12)
    three = ensemble({m: members[m] for m in ("ets", "theta", "arimax")})
    assert three.point == 100


def test_benchmarks_are_never_members_and_missing_values_are_skipped():
    base = lognormal_row(100, 0.1)
    e = ensemble({"naive": (500.0, lognormal_row(500, 0.1)), "futures": (400.0, base), "ets": (100.0, base), "theta": (None, base), "ensemble": (1.0, base)})
    assert e.point == 100 and e.members == ("ets", "theta")
    assert e.quantiles == pytest.approx(base)
    assert NOT_MEMBERS >= set(D.BENCHMARK_METHODS)
    none = ensemble({"naive": (1.0, base)})
    assert none.point is None and none.quantiles == {} and none.members == ()
    assert e.missing_point == ("theta",) and e.missing_quantiles == () and none.missing_point == ()


def test_every_member_left_out_is_recorded_and_worded():
    base = lognormal_row(100, 0.1)
    partial = {k: v for k, v in base.items() if k != "0.95"} | {"0.05": math.nan}
    full = ensemble({"ets": (100.0, base), "theta": (101.0, base)})
    holes = ensemble({"ets": (100.0, base), "theta": (None, base), "arimax": (math.inf, partial), "lgbm": (99.0, {})})
    assert full.missing_point == () and full.missing_quantiles == ()
    assert holes.members == ("ets", "theta", "arimax", "lgbm") and holes.point == pytest.approx(99.5)
    assert holes.missing_point == ("theta", "arimax") and holes.missing_quantiles == ("arimax", "lgbm")
    nothing = ensemble({"ets": (None, {}), "futures": (100.0, base)})
    assert nothing.point is None and nothing.quantiles == {} and nothing.members == () and nothing.missing_point == ("ets",)
    lines = E.summarize([full, holes, holes, nothing])
    assert lines == [
        "ensemble: ets had no finite point at 1 of 4 points (left out of the median)",
        "ensemble: ets lacked one or more of the seven quantiles at 1 of 4 points (left out of the mean of each tau it lacked)",
        "ensemble: theta had no finite point at 2 of 4 points (left out of the median)",
        "ensemble: arimax had no finite point at 2 of 4 points (left out of the median)",
        "ensemble: arimax lacked one or more of the seven quantiles at 2 of 4 points (left out of the mean of each tau it lacked)",
        "ensemble: lgbm lacked one or more of the seven quantiles at 2 of 4 points (left out of the mean of each tau it lacked)",
        "ensemble: 1 of 4 points have no point (no member had a finite one)",
        "ensemble: 1 of 4 points miss one or more of the seven quantiles (no member held them)",
    ]
    assert E.summarize([full, full]) == []


def test_vincentized_quantiles_never_cross():
    rows = [{"0.05": 90, "0.1": 95, "0.5": 100, "0.9": 105, "0.95": 110}, {"0.05": 80, "0.1": 85, "0.25": 120, "0.5": 125, "0.9": 130}]
    v = vincentize(rows)
    vals = [v[k] for k in D.QUANTILE_KEYS if k in v]
    assert all(a <= b for a, b in zip(vals, vals[1:]))
    # Means: 0.05 85, 0.1 90, 0.25 120 (row 2 only), 0.5 112.5, 0.9 117.5, 0.95 110 (row 1 only); no row holds
    # 0.75. The lone 0.25 sits above the later means, so the running maximum lifts 0.5, 0.9 and 0.95 to 120.
    assert v == {"0.05": 85, "0.1": 90, "0.25": 120, "0.5": 120, "0.9": 120, "0.95": 120}
    monotone = [{"0.1": 90, "0.5": 100, "0.9": 110}, {"0.1": 80, "0.5": 104, "0.9": 130}]
    assert vincentize(monotone) == {"0.1": 85, "0.5": 102, "0.9": 120}  # monotone members: the plain means
    assert vincentize([]) == {}
