"""Writes shared/procurement/__fixtures__/metrics_parity.json: seeded cases with every metric of
ml/procurement/metrics.py, read by the parity case of shared/procurement/metrics.test.ts.

    python ml/procurement/tests/gen_fixtures.py            # (re)write the fixture
    python ml/procurement/tests/gen_fixtures.py --check    # exit 1 when the file on disk is stale

The fixture is deterministic (numpy default_rng(SEED), no wall clock). Layout:
  { generator, seed, tolerance, bootstrapTolerance, functions, cases: [ { id, vectors, calls } ] }
A call is { fn, args, expected } with `fn` the TS export name; an argument '@name' refers to
case.vectors[name]; the strings 'NaN', 'Infinity' and '-Infinity' stand for the non-finite numbers
JSON cannot hold (inputs only: every expected number is finite). `expected` is a number, null, an
object of numbers (PtResult {stat, p}; DmResult {dm, dmStar, p, n}; BootstrapCi {lo, hi, estimate})
or {throws: true}. blockBootstrapCi calls add `statistic` (mean | rmse | rmseRatio | null | nan) and,
for rmseRatio, `statisticArgs` {e1, e2}: the bootstrapped values are then the indices 0..n-1 and the
statistic is rmse(e1[idx]) / rmse(e2[idx]). Tolerances: every number within 1e-9, relative above 1
(|TS - Python| <= 1e-9 * max(1, |Python|), the metrics.py header's rule: a price-scale value such as a
Newey-West variance of 3e6 differs in its last bits; measured worst gap on this fixture 5.8e-11
absolute, 2.5e-14 relative), and for the bootstrap CI ends 2 % of |estimate| (the two sides draw with
different generators). In a quantile row an absent quantile is an absent key on both sides; a null
value is malformed on both sides (TS null fails Number.isFinite, Python None the same check).
--check (and the pytest freshness case) compares structure exactly and numbers within 1e-12
relative, so another numpy / scipy build does not fail it on last-bit differences.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

ML_DIR = Path(__file__).resolve().parents[2]
REPO = ML_DIR.parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from procurement import metrics as M  # noqa: E402

FIXTURE_PATH = REPO / "shared" / "procurement" / "__fixtures__" / "metrics_parity.json"
SEED = 20261111
TOLERANCE = 1e-9
BOOTSTRAP_TOLERANCE = 0.02
BOOTSTRAP_DRAWS = 50_000
BOOTSTRAP_SEED = 7
TAUS = ("0.05", "0.1", "0.25", "0.5", "0.75", "0.9", "0.95")
Z = (-1.6448536269514722, -1.2815515655446004, -0.6744897501960817, 0.0, 0.6744897501960817, 1.2815515655446004, 1.6448536269514722)

# TS export name -> the Python function (every export of shared/procurement/metrics.ts).
FUNCTIONS: dict[str, Callable[..., Any]] = {
    "me": M.me,
    "pctBias": M.pct_bias,
    "trackingSignal": M.tracking_signal,
    "mae": M.mae,
    "rmse": M.rmse,
    "mape": M.mape,
    "smape": M.smape,
    "wape": M.wape,
    "mase": M.mase,
    "rmsse": M.rmsse,
    "theilU2": M.theil_u2,
    "rrmse": M.rrmse,
    "skill": M.skill,
    "aggregateSkill": M.aggregate_skill,
    "directionalAccuracy": M.directional_accuracy,
    "pesaranTimmermann": M.pesaran_timmermann,
    "pinball": M.pinball,
    "crpsFromQuantiles": M.crps_from_quantiles,
    "coverage": M.coverage,
    "winkler": M.winkler,
    "pitKs": M.pit_ks,
    "neweyWestVariance": M.newey_west_variance,
    "dieboldMarianoHln": M.diebold_mariano_hln,
    "blockBootstrapCi": M.block_bootstrap_ci,
}


# ---------------------------------------------------------------------------
# Encoding
# ---------------------------------------------------------------------------


def enc(v: Any) -> Any:
    """JSON-safe input: non-finite floats become the marker strings, numpy scalars become Python numbers."""
    if isinstance(v, dict):
        return {str(k): enc(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, np.ndarray)):
        return [enc(x) for x in v]
    if isinstance(v, (bool, np.bool_)):
        return bool(v)
    if isinstance(v, (int, np.integer)):
        return int(v)
    if isinstance(v, (float, np.floating)):
        f = float(v)
        if math.isnan(f):
            return "NaN"
        if math.isinf(f):
            return "Infinity" if f > 0 else "-Infinity"
        return f
    return v


def dec(v: Any, vectors: dict[str, Any]) -> Any:
    """Inverse of enc plus the '@name' vector references (the TS test decodes the same way)."""
    if isinstance(v, str):
        if v.startswith("@"):
            return dec(vectors[v[1:]], vectors)
        if v == "NaN":
            return math.nan
        if v == "Infinity":
            return math.inf
        if v == "-Infinity":
            return -math.inf
        return v
    if isinstance(v, list):
        return [dec(x, vectors) for x in v]
    if isinstance(v, dict):
        return {k: dec(x, vectors) for k, x in v.items()}
    return v


def num(x: float) -> float:
    f = float(x)
    if not math.isfinite(f):
        raise ValueError(f"expected values must be finite, got {f}")
    return f


def encode_result(r: Any) -> Any:
    if r is None:
        return None
    if isinstance(r, M.PtResult):
        return {"stat": num(r.stat), "p": num(r.p)}
    if isinstance(r, M.DmResult):
        return {"dm": num(r.dm), "dmStar": num(r.dm_star), "p": num(r.p), "n": int(r.n)}
    if isinstance(r, M.BootstrapCi):
        return {"lo": num(r.lo), "hi": num(r.hi), "estimate": num(r.estimate)}
    if isinstance(r, (int, float, np.integer, np.floating)) and not isinstance(r, bool):
        return num(r)
    raise TypeError(f"unexpected result {r!r}")


def _rms(x: np.ndarray) -> float:
    return math.sqrt(float(np.mean(x * x)))


def make_statistic(name: str, stat_args: dict[str, Any] | None) -> Callable[[np.ndarray], float | None]:
    if name == "mean":
        return lambda s: float(np.mean(s))
    if name == "rmse":
        return lambda s: _rms(np.asarray(s, dtype=float))
    if name == "rmseRatio":
        assert stat_args is not None
        e1 = np.asarray(stat_args["e1"], dtype=float)
        e2 = np.asarray(stat_args["e2"], dtype=float)

        def ratio(s: np.ndarray) -> float | None:
            idx = np.asarray(s).astype(int)
            den = _rms(e2[idx])
            return _rms(e1[idx]) / den if den > 0 else None

        return ratio
    if name == "null":
        return lambda s: None
    if name == "nan":
        return lambda s: math.nan
    raise ValueError(f"unknown statistic {name}")


def evaluate(call: dict[str, Any], vectors: dict[str, Any]) -> Any:
    fn = FUNCTIONS[call["fn"]]
    args = dec(call["args"], vectors)
    if call["fn"] == "blockBootstrapCi":
        args = [*args, make_statistic(call["statistic"], dec(call.get("statisticArgs"), vectors))]
    try:
        return encode_result(fn(*args))
    except ValueError as err:
        if call["fn"] == "mape" and "positive" in str(err):
            return {"throws": True}
        raise


class Case:
    def __init__(self, cid: str, **vectors: Any) -> None:
        self.id = cid
        self.vectors = {k: enc(v) for k, v in vectors.items()}
        self.calls: list[dict[str, Any]] = []

    def add(self, fn: str, *args: Any, **extra: Any) -> None:
        assert fn in FUNCTIONS, fn
        call: dict[str, Any] = {"fn": fn, "args": enc(list(args))}
        for k, v in extra.items():
            call[k] = enc(v)
        call["expected"] = evaluate(call, self.vectors)
        self.calls.append(call)

    def to_json(self) -> dict[str, Any]:
        return {"id": self.id, "vectors": self.vectors, "calls": self.calls}


def r4(x: Any) -> list[float]:
    return [round(float(v), 4) for v in np.asarray(x, dtype=float)]


# ---------------------------------------------------------------------------
# Cases
# ---------------------------------------------------------------------------


def hand_cases() -> list[Case]:
    """The hand cases of metrics.test.ts, through the Python side."""
    out: list[Case] = []
    c = Case("hand-point", y=[100, 110, 120], f=[105, 105, 125], bench=[95, 100, 110], y0=[0, 110, 120], ypos=[100, 0, 120], yneg=[100, -1, 120])
    for fn in ("me", "pctBias", "trackingSignal", "mae", "rmse", "mape", "smape", "wape"):
        c.add(fn, "@y", "@f")
    c.add("mape", "@ypos", "@f")
    c.add("mape", "@yneg", "@f")
    c.add("wape", [0, 0, 0], [1, 2, 3])
    c.add("pctBias", [0, 0, 0], [1, 2, 3])
    c.add("trackingSignal", [1, 2, 3], [1, 2, 3])
    c.add("smape", [0, 0, 0], [0, 0, 0])
    c.add("rrmse", "@y", "@f", "@bench")
    c.add("theilU2", "@y", "@f", "@bench")
    c.add("rrmse", "@y", "@f", "@y")
    c.add("theilU2", "@y", "@f", "@y")
    c.add("theilU2", "@y", "@f", [0, 100, 110])
    c.add("theilU2", "@y0", "@f", "@bench")
    c.add("theilU2", [110, 120, 130], [112, 118, 133], [100, 110, 120])
    c.add("theilU2", [110, 120, 130], [100, 110, 120], [100, 110, 120])
    out.append(c)

    c = Case("hand-scaled", insample=[10, 20, 30, 12, 22, 32, 14, 24, 34], y=[16, 26, 36], f=[15, 25, 38])
    c.add("mase", "@y", "@f", "@insample", 3)
    c.add("rmsse", "@y", "@f", "@insample", 3)
    c.add("mase", "@y", "@f", "@insample", 9)
    c.add("mase", "@y", "@f", "@insample", 0)
    c.add("mase", "@y", "@f", "@insample", 1.5)
    c.add("mase", "@y", "@f", [5, 5, 5, 5], 1)
    c.add("mase", "@y", "@f", [1, math.nan, 3, 4], 1)
    c.add("mase", "@y", "@f", [1, math.nan, 5, 4], 3)
    c.add("rmsse", "@y", "@f", [1, math.nan, 5, 4], 3)
    c.add("rmsse", "@y", "@f", [1, 2, math.inf, 4], 3)
    c.add("mase", "@y", "@f", [1, 2, 5, 4], 3)
    for a, b in ((0.8, 1), (1, 0), (-1, 1), (math.nan, 1), (0, 1), (2.5, 2)):
        c.add("skill", a, b)
    for ratios in ([0.8, 0.8, 0.8], [0.5, 2, 1], [0, 0.01, 0.005], [1000, 1000, 1000], [-3, 0.5, 7]):
        c.add("aggregateSkill", ratios)
    out.append(c)

    c = Case("hand-direction")
    c.add("directionalAccuracy", [100, 100, 100, 100], [110, 90, 105, 95], [105, 95, 99, 101])
    c.add("directionalAccuracy", [100, 100, 100], [110, 90, 105], [110, 90, 105])
    c.add("directionalAccuracy", [100, 100, 100], [100, 101, 99], [99, 101, 99])
    c.add("directionalAccuracy", [100, 100, 100], [100, 101, 99], [101, 101, 99])
    c.add("pesaranTimmermann", [100, 100, 100], [100, 101, 99], [99, 101, 99])
    prev = [100.0] * 20
    y = [v + ((1 + i) if i % 2 == 0 else -(1 + i)) for i, v in enumerate(prev)]
    c.vectors.update({"prev20": enc(prev), "y20": enc(y), "wrong20": enc([200 - v for v in y])})
    c.add("pesaranTimmermann", "@prev20", "@y20", "@y20")
    c.add("pesaranTimmermann", "@prev20", "@y20", "@wrong20")
    c.add("pesaranTimmermann", "@prev20", [v + 1 for v in prev], [v + 2 for v in prev])
    out.append(c)

    quantiles = dict(zip(TAUS, (80, 85, 92, 100, 108, 115, 120)))
    c = Case("hand-quantile", row=quantiles)
    c.add("pinball", [100, 100, 100], [80, 80, 80], 0.05)
    c.add("pinball", [100, 100, 100], [108, 108, 108], 0.75)
    c.add("pinball", [100, 100, 100], [80, 80, 80], 0)
    c.add("pinball", [100, 100, 100], [80, 80, 80], 1)
    c.add("crpsFromQuantiles", 100, "@row")
    c.add("crpsFromQuantiles", 100, {"0.5": 90})
    c.add("crpsFromQuantiles", 100, {"0.5": 100, "0.95": 120})
    c.add("crpsFromQuantiles", 100, {})
    c.add("crpsFromQuantiles", 100, {"q10": 85})
    c.add("crpsFromQuantiles", 100, {"1": 85})
    c.add("crpsFromQuantiles", 100, {"0": 85})
    c.add("crpsFromQuantiles", 100, {"0.5": math.nan})
    c.add("crpsFromQuantiles", 100, {"0.50": 97, "0.9": 110})
    c.add("crpsFromQuantiles", 100, {"0.5": 100, "0.95": 120, "0.1": None})  # JSON null: malformed on both sides
    c.add("crpsFromQuantiles", math.nan, "@row")
    c.add("coverage", [100, 110, 120], [95, 112, 100], [105, 118, 115])
    c.add("winkler", [100, 110, 120], [95, 112, 100], [105, 118, 115], 0.1)
    c.add("winkler", [100, 110, 120], [95, 112, 100], [105, 118, 115], 0)
    c.add("winkler", [100, 110, 120], [95, 112, 100], [105, 118, 115], 1)
    c.add("winkler", [100, 110, 120], [112, 100, 125], [105, 90, 121], 0.2)
    c.add("coverage", [100, 110, 120], [105, 118, 115], [95, 112, 100])
    row3 = {"0.05": 5, "0.5": 50, "0.95": 95}
    calibrated = [100 * ((i + 0.5) / 10) for i in range(10)]
    c.add("pitKs", calibrated, [row3] * 10)
    c.add("pitKs", [0, 200, 50], [row3] * 3)
    grid = {"0.1": 10, "0.5": 50, "0.9": 90}
    c.add("pitKs", [30, 50, 70], [grid] * 3)
    c.add("pitKs", [30, 50, 70], [grid] * 2)
    c.add("pitKs", [30, 50, 70], [grid, grid, {"0.5": 50}])
    crossed = {"0.1": 60, "0.5": 40, "0.9": 90}
    c.add("pitKs", [30, 50, 70, 45], [crossed, crossed, crossed, {"0.9": 90, "0.1": 10, "0.5": 50}])
    c.add("pitKs", [10, 50, 90], [grid] * 3)
    c.add("pitKs", [30, 50, 70], [grid, grid, {"0.1": 10, "0.5": None, "0.9": 90}])
    out.append(c)

    c = Case("hand-tests", d5=[1, 2, 3, 4, 5], zero5=[0, 0, 0, 0, 0])
    c.add("neweyWestVariance", "@d5", 0)
    c.add("neweyWestVariance", "@d5", 1)
    c.add("neweyWestVariance", "@d5", 4)
    c.add("neweyWestVariance", "@d5", 9)
    c.add("neweyWestVariance", "@d5", -1)
    c.add("neweyWestVariance", "@d5", 1.5)
    c.add("neweyWestVariance", [3, 3, 3], 0)
    c.add("dieboldMarianoHln", "@d5", "@zero5", 1, "se")
    c.add("dieboldMarianoHln", "@d5", "@zero5", 1, "ae")
    c.add("dieboldMarianoHln", "@zero5", "@d5", 1, "ae")
    c.add("dieboldMarianoHln", "@d5", "@d5", 1, "se")
    c.add("dieboldMarianoHln", "@d5", [-1, -2, -3, -4, -5], 1, "ae")
    for h in (5, 6, 0, 1.5, 2, 3):
        c.add("dieboldMarianoHln", "@d5", "@zero5", h, "se")
    for t, z in ((2.228, [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]), (1.5, [-2, -1, 0, 1, 2]), (0.0, [-1, 0, 1])):
        za = np.asarray(z, dtype=float)
        pop_sd = math.sqrt(float(np.mean((za - za.mean()) ** 2)))
        m = t * pop_sd / math.sqrt(len(z) - 1)
        c.add("dieboldMarianoHln", [10 + m + v for v in z], [10.0] * len(z), 1, "ae")
    out.append(c)

    values = [i + 5 * math.sin(i) for i in range(30)]
    c = Case("hand-bootstrap", values=values)
    c.add("blockBootstrapCi", "@values", 31, 100, 1, statistic="mean")
    c.add("blockBootstrapCi", "@values", 0, 100, 1, statistic="mean")
    c.add("blockBootstrapCi", "@values", 4, 0, 1, statistic="mean")
    c.add("blockBootstrapCi", "@values", 4, 100, 1.5, statistic="mean")
    c.add("blockBootstrapCi", "@values", 4, 100, 1, statistic="null")
    c.add("blockBootstrapCi", "@values", 4, 100, 1, statistic="nan")
    c.add("blockBootstrapCi", "@values", 30, 50, 1, statistic="mean")
    c.add("blockBootstrapCi", "@values", 4, BOOTSTRAP_DRAWS, BOOTSTRAP_SEED, statistic="mean")
    c.add("blockBootstrapCi", [1, 2], 1, 10, 1, statistic="mean")
    c.add("blockBootstrapCi", [1, math.nan, 3], 1, 10, 1, statistic="mean")
    out.append(c)
    return out


def discipline_cases() -> list[Case]:
    """Null discipline: fewer than three points, mismatched lengths, non-finite values."""
    c = Case("null-short", two=[1, 2], four=[1, 2, 3, 4], row={"0.1": 1, "0.9": 3})
    for fn in ("me", "pctBias", "trackingSignal", "mae", "rmse", "mape", "smape", "wape"):
        c.add(fn, "@two", "@two")
    c.add("mase", "@two", "@two", "@four", 1)
    c.add("rmsse", "@two", "@two", "@four", 1)
    c.add("theilU2", "@two", "@two", "@two")
    c.add("rrmse", "@two", "@two", "@two")
    c.add("aggregateSkill", "@two")
    c.add("directionalAccuracy", "@two", "@two", "@two")
    c.add("pesaranTimmermann", "@two", "@two", "@two")
    c.add("pinball", "@two", "@two", 0.5)
    c.add("coverage", "@two", "@two", "@two")
    c.add("winkler", "@two", "@two", "@two", 0.1)
    c.add("pitKs", "@two", ["@row", "@row"])
    c.add("neweyWestVariance", "@two", 0)
    c.add("dieboldMarianoHln", "@two", "@two", 1, "se")
    c.add("blockBootstrapCi", "@two", 1, 10, 1, statistic="mean")
    d = Case("null-mismatch-nonfinite", three=[1, 2, 3], four=[1, 2, 3, 4], nan=[1, math.nan, 3], inf=[1, math.inf, 3], ninf=[1, -math.inf, 3], row={"0.1": 1, "0.9": 3})
    d.add("mae", "@three", "@four")
    d.add("rrmse", "@three", "@three", "@four")
    d.add("coverage", "@three", "@three", "@four")
    d.add("dieboldMarianoHln", "@three", "@four", 1, "ae")
    d.add("pitKs", "@three", ["@row", "@row"])
    d.add("mae", "@nan", "@three")
    d.add("rmse", "@three", "@inf")
    d.add("mape", "@nan", "@three")
    d.add("mape", "@three", "@ninf")
    d.add("neweyWestVariance", "@nan", 0)
    d.add("aggregateSkill", "@nan")
    d.add("theilU2", "@three", "@three", "@inf")
    d.add("winkler", "@three", "@ninf", "@three", 0.1)
    d.add("pitKs", "@nan", ["@row", "@row", "@row"])
    d.add("blockBootstrapCi", "@nan", 1, 10, 1, statistic="mean")
    return [c, d]


def random_case(rng: np.random.Generator, n: int) -> Case:
    """A price-like case of length n: a forecast, the no-change benchmark, quantile rows (one crossed, one partial), an in-sample history."""
    path = 200 * np.exp(np.cumsum(rng.normal(0, 0.045, n + 1)))
    y_prev = np.round(path[:-1], 4)
    y = np.round(path[1:], 4)
    if n >= 5:
        y[2] = y_prev[2]  # a flat month: the "move > 0" convention
    f = np.round(y * np.exp(rng.normal(0, 0.05, n)), 4)
    if n >= 5:
        f[3] = y_prev[3]  # a flat call
    insample = np.round(180 * np.exp(np.cumsum(rng.normal(0, 0.04, n + 24))), 4)
    sig = 0.03 + 0.07 * rng.random(n)
    rows: list[dict[str, float]] = []
    cols: dict[str, list[float]] = {t: [] for t in TAUS}
    for i in range(n):
        vals = [round(float(f[i] * math.exp(sig[i] * z)), 4) for z in Z]
        for t, v in zip(TAUS, vals):
            cols[t].append(v)
        rows.append(dict(zip(TAUS, vals)))
    if n >= 12:
        rows[0]["0.25"], rows[0]["0.5"] = rows[0]["0.5"], rows[0]["0.25"]  # a crossed row
        del rows[1]["0.25"]  # a partial row (absent key)
    e1 = y - f
    e2 = y - y_prev
    ratios = np.round(np.abs(e1) / (np.abs(e2) + 1), 6)
    if n >= 5:
        ratios[0] = 0.0
        ratios[-1] = 250.0
    c = Case(
        f"random-{n}",
        y=r4(y), f=r4(f), yPrev=r4(y_prev), insample=r4(insample), rows=rows,
        lo80=cols["0.1"], hi80=cols["0.9"], lo90=cols["0.05"], hi90=cols["0.95"],
        e1=list(np.round(e1, 4)), e2=list(np.round(e2, 4)), d=list(np.round(e1 ** 2 - e2 ** 2, 6)),
        ratios=list(ratios), idx=list(range(n)),
        **{f"q{t}": cols[t] for t in TAUS},
    )
    for fn in ("me", "pctBias", "trackingSignal", "mae", "rmse", "mape", "smape", "wape"):
        c.add(fn, "@y", "@f")
    for m in (1, 12):
        c.add("mase", "@y", "@f", "@insample", m)
        c.add("rmsse", "@y", "@f", "@insample", m)
    c.add("theilU2", "@y", "@f", "@yPrev")
    c.add("rrmse", "@y", "@f", "@yPrev")
    rm_f = M.rmse(y, f)
    rm_b = M.rmse(y, y_prev)
    c.add("skill", rm_f, rm_b)
    c.add("aggregateSkill", "@ratios")
    c.add("directionalAccuracy", "@yPrev", "@y", "@f")
    c.add("pesaranTimmermann", "@yPrev", "@y", "@f")
    for t in TAUS:
        c.add("pinball", "@y", f"@q{t}", float(t))
    for i in range(min(n, 4)):
        c.add("crpsFromQuantiles", float(y[i]), rows[i])
    c.add("coverage", "@y", "@lo80", "@hi80")
    c.add("coverage", "@y", "@lo90", "@hi90")
    c.add("winkler", "@y", "@lo80", "@hi80", 0.2)
    c.add("winkler", "@y", "@lo90", "@hi90", 0.1)
    c.add("pitKs", "@y", "@rows")
    for lag in (0, 1, 2, 5, 11):
        c.add("neweyWestVariance", "@d", lag)
    for h in (1, 2, 3, 6, 12):
        for loss in ("se", "ae"):
            c.add("dieboldMarianoHln", "@e1", "@e2", h, loss)
    # Bootstrap calls: (statistic, block length) per sample size. The two generators differ, so the CI
    # ends carry Monte Carlo noise ~ the CI width / sqrt(draws); BOOTSTRAP_DRAWS keeps the realised gap
    # far inside the 2 % band (measured on 2026-11-11 with a tsx probe: worst gap 0.64 % of |estimate|
    # at 50 000 draws, the hand case; 0.31 % among these; every other number agrees within 5.8e-11).
    for statistic, block in BOOTSTRAP_PLAN.get(n, ()):
        extra: dict[str, Any] = {"statistic": statistic}
        values = "@y"
        if statistic == "rmseRatio":
            values = "@idx"
            extra["statisticArgs"] = {"e1": "@e1", "e2": "@e2"}
        elif statistic == "rmse":
            values = "@e1"
        c.add("blockBootstrapCi", values, block, BOOTSTRAP_DRAWS, BOOTSTRAP_SEED, **extra)
    return c


BOOTSTRAP_PLAN: dict[int, tuple[tuple[str, int], ...]] = {
    36: (("mean", 3),),
    60: (("mean", 1), ("rmseRatio", 3)),
    96: (("mean", 6), ("rmseRatio", 1), ("rmse", 3)),
    120: (("mean", 3), ("rmseRatio", 6), ("rmseRatio", 1)),
}


def build_fixture() -> dict[str, Any]:
    rng = np.random.default_rng(SEED)
    cases = hand_cases() + discipline_cases() + [random_case(rng, n) for n in (3, 5, 12, 24, 36, 60, 96, 120)]
    covered = sorted({call["fn"] for case in cases for call in case.calls})
    missing = sorted(set(FUNCTIONS) - set(covered))
    if missing:
        raise AssertionError(f"functions without a parity call: {missing}")
    return {
        "generator": "ml/procurement/tests/gen_fixtures.py",
        "seed": SEED,
        "tolerance": TOLERANCE,
        "bootstrapTolerance": BOOTSTRAP_TOLERANCE,
        "functions": sorted(FUNCTIONS),
        "cases": [case.to_json() for case in cases],
    }


def render(fixture: dict[str, Any]) -> str:
    """The file text: the header keys on one line each, then one compact line per case."""
    head = {k: v for k, v in fixture.items() if k != "cases"}
    lines = ["{"]
    for k, v in head.items():
        lines.append(f"  {json.dumps(k)}: {json.dumps(v, allow_nan=False)},")
    lines.append('  "cases": [')
    body = [json.dumps(case, allow_nan=False, separators=(",", ":")) for case in fixture["cases"]]
    lines.append(",\n".join("    " + b for b in body))
    lines.append("  ]")
    lines.append("}")
    return "\n".join(lines) + "\n"


FRESHNESS_RTOL = 1e-12


def first_difference(a: Any, b: Any, path: str = "$") -> str | None:
    """Where two fixtures differ (structure exactly, numbers within FRESHNESS_RTOL relative), or None when they agree."""
    if isinstance(a, bool) or isinstance(b, bool):
        return None if a is b else f"{path}: {a!r} vs {b!r}"
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return None if abs(a - b) <= FRESHNESS_RTOL * max(1.0, abs(a), abs(b)) else f"{path}: {a!r} vs {b!r}"
    if isinstance(a, dict) and isinstance(b, dict):
        if list(a) != list(b):
            return f"{path}: keys {list(a)} vs {list(b)}"
        for k in a:
            d = first_difference(a[k], b[k], f"{path}.{k}")
            if d:
                return d
        return None
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return f"{path}: length {len(a)} vs {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            d = first_difference(x, y, f"{path}[{i}]")
            if d:
                return d
        return None
    return None if a == b else f"{path}: {a!r} vs {b!r}"


def stale_reason(path: Path = FIXTURE_PATH) -> str | None:
    """Why the fixture on disk is stale against a fresh build, or None when it is current."""
    if not path.is_file():
        return f"{path} is missing"
    return first_difference(json.loads(path.read_text(encoding="utf-8")), json.loads(render(build_fixture())))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="exit 1 when the fixture on disk differs from a fresh build")
    ap.add_argument("--out", default=str(FIXTURE_PATH), help="output path (default: the shared fixture)")
    args = ap.parse_args(argv)
    out = Path(args.out)
    if args.check:
        reason = stale_reason(out)
        if reason:
            print(f"stale: {reason} (run python ml/procurement/tests/gen_fixtures.py)", file=sys.stderr)
            return 1
        print(f"up to date: {out}")
        return 0
    text = render(build_fixture())
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {out} ({len(text)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
