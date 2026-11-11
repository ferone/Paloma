"""run.py end to end, as the server spawns it: the three commands as subprocesses on a synthetic folder (with
--max-origins to stay fast), the stdout protocol of ml/pipeline.py, and every RESULT validated field by field
against facts.md section 4 - camelCase keys, quantile keys as strings, every metric id in FORECAST_METRICS and
every method id in FORECAST_METHOD_IDS read from the TS source itself; the under-96-months folder answers no
points and the warning; a contract breach exits 2 with the reason as the last stderr line; the conformal sidecar
is tied to its RESULT (written after it, named by its sha256) and a sidecar not written with the RESULT is refused;
two runs give the same bytes."""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

import synth
from procurement import data as D
from procurement import metrics as MX
from procurement import run as R

RUN = Path(__file__).resolve().parents[1] / "run.py"
TOP_KEYS = {"kind", "commodity", "target", "params", "env", "dataThrough", "manifest", "points", "scores", "tests", "fva", "runtimeSec", "warnings"}
POINT_KEYS = {"method", "origin", "horizon", "targetMonth", "point", "quantiles", "window", "clean"}
SCORE_KEYS = {"method", "window", "horizon", "bucket", "metric", "value", "ciLo", "ciHi", "n", "benchmark", "regime"}
TEST_KEYS = {"methodA", "methodB", "horizon", "test", "statistic", "pValue", "n", "loss"}
FVA_KEYS = {"bucket", "step", "metric", "value", "deltaVsPrev", "n"}
LIVE_SCORE_KEYS = {"liveId", "actual", "error", "absErr", "pctErr", "pinball", "crps", "in80", "in90", "pit"}
PARAM_KEYS = {"horizons", "minTrainMonths", "fixedWindowMonths", "methods", "refitEvery", "bootstrapDraws", "budgetSec", "seed", "lite"}
SECTION4_METRICS = (
    "me", "pct_bias", "mae", "rmse", "mape", "smape", "wape", "mase", "rmsse", "theil_u2", "rrmse_futures", "skill_naive",
    "skill_futures", "dir_acc", "pt_p", "pinball", "crps", "cov80", "cov90", "winkler80", "winkler90", "pit_ks", "dm_p_naive", "dm_p_futures",
)
MAX_ORIGINS = 14


def ts_list(repo_root: Path, name: str) -> tuple[str, ...]:
    src = (repo_root / "shared" / "procurement.ts").read_text(encoding="utf-8")
    m = re.search(rf"export const {name} = \[([^\]]+)\]", src)
    assert m is not None, name
    return tuple(re.findall(r"'([^']+)'", m.group(1)))


def cli(*args: str) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"}
    return subprocess.run([sys.executable, str(RUN), *args], capture_output=True, text=True, encoding="utf-8", env=env, timeout=900)


def protocol(proc: subprocess.CompletedProcess[str]) -> tuple[list[float], list[str]]:
    """(the PROGRESS fractions, the RESULT paths); every stdout line must be one of the two."""
    fracs: list[float] = []
    results: list[str] = []
    for line in proc.stdout.splitlines():
        if not line.strip():
            continue
        pm = re.match(r"^PROGRESS ([\d.]+) (.+)$", line)
        rm = re.match(r"^RESULT (.+)$", line)
        assert pm or rm, f"a stdout line outside the protocol: {line!r}"
        if pm:
            fracs.append(float(pm.group(1)))
        else:
            results.append(rm.group(1))  # type: ignore[union-attr]
    return fracs, results


def finite_or_none(v: Any) -> bool:
    return v is None or (isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v))


@pytest.fixture(scope="module")
def run_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("run") / "corn"
    synth.write_synth(folder)
    return folder


@pytest.fixture(scope="module")
def backtest(run_dir: Path) -> tuple[subprocess.CompletedProcess[str], dict[str, Any]]:
    proc = cli("backtest", "--data-dir", str(run_dir), "--max-origins", str(MAX_ORIGINS), "--bootstrap", "40")
    assert proc.returncode == 0, proc.stderr[-2000:]
    _, results = protocol(proc)
    return proc, json.loads(Path(results[-1]).read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# version
# ---------------------------------------------------------------------------


def test_version_prints_one_json_line_and_no_result():
    proc = cli("version")
    assert proc.returncode == 0, proc.stderr
    lines = [l for l in proc.stdout.splitlines() if l.strip()]
    assert len(lines) == 1
    v = json.loads(lines[0])
    assert set(v) == {"python", "numpy", "pandas", "scipy", "statsmodels", "xgboost", "mode"} and v["mode"] == "lite"
    assert all(isinstance(v[k], str) and v[k] for k in v)


# ---------------------------------------------------------------------------
# backtest
# ---------------------------------------------------------------------------


def test_backtest_follows_the_stdout_protocol(run_dir, backtest):
    proc, _ = backtest
    fracs, results = protocol(proc)
    assert fracs and all(0 <= f <= 1 for f in fracs) and fracs == sorted(fracs)
    assert len(results) == 1 and proc.stdout.strip().splitlines()[-1] == f"RESULT {results[0]}"
    path = Path(results[0])
    assert path.is_absolute() and path == (run_dir / "backtest_price_usd.json").resolve()
    raw = (run_dir / "backtest_price_usd.aci.json").read_bytes()
    side = json.loads(raw.decode("utf-8"))
    assert side["kind"] == "aci-state" and side["version"] == 2 and side["window"] == "expanding" and side["firstMonth"] == "2006-11-01"
    assert side["resultFile"] == "backtest_price_usd.json"
    assert set(side["streams"]) == {"naive", "snaive", "futures", "wasde", "ets", "theta", "arimax", "lgbm", "ensemble"}
    assert set(side["streams"]["ets"]) == {str(h) for h in range(1, 13)}
    _, doc = backtest
    assert doc["params"]["calibrationSha256"] == hashlib.sha256(raw).hexdigest()  # the RESULT names the sidecar's exact bytes


def test_backtest_result_top_level(run_dir, backtest, repo_root):
    _, doc = backtest
    manifest = json.loads((run_dir / "manifest.json").read_text(encoding="utf-8"))
    assert set(doc) == TOP_KEYS  # no liveScores on a backtest
    assert doc["kind"] == "backtest" and doc["commodity"] == "corn" and doc["target"] == "price_usd"
    assert doc["manifest"] == manifest and doc["dataThrough"] == manifest["dataThrough"]
    p = doc["params"]
    assert PARAM_KEYS <= set(p) and set(p) - PARAM_KEYS == {"maxOrigins", "calibrationSha256"}
    assert re.fullmatch(r"[0-9a-f]{64}", p["calibrationSha256"])
    assert (p["horizons"], p["minTrainMonths"], p["fixedWindowMonths"]) == (12, 96, 96)
    assert (p["refitEvery"], p["bootstrapDraws"], p["budgetSec"], p["seed"], p["lite"], p["maxOrigins"]) == (12, 40, 1800, 7, True, MAX_ORIGINS)
    assert p["methods"] == ["naive", "snaive", "futures", "wasde", "ets", "theta", "arimax", "lgbm", "ensemble"]
    assert set(p["methods"]) <= set(ts_list(repo_root, "FORECAST_METHOD_IDS"))
    env = doc["env"]
    assert set(env) == {"interpreter", "mode", "versions"} and env["mode"] == "lite" and Path(env["interpreter"]).name.lower().startswith("python")
    assert set(env["versions"]) == {"python", "numpy", "pandas", "scipy", "statsmodels", "xgboost"}
    assert isinstance(doc["runtimeSec"], float) and 0 <= doc["runtimeSec"] < 900
    assert all(isinstance(w, str) for w in doc["warnings"])
    assert doc["warnings"][0].startswith(f"--max-origins {MAX_ORIGINS}: the first {MAX_ORIGINS} of 144 backtest origins")
    assert "expanding window: futures: 2 of 168 points filled with the no-change forecast (no bar of the covering contract on or before the origin)" in doc["warnings"]


def test_backtest_points_field_by_field(run_dir, backtest, repo_root):
    _, doc = backtest
    methods = set(ts_list(repo_root, "FORECAST_METHOD_IDS"))
    folder = D.load_folder(run_dir)
    expected_origins = folder.origins_for(1)[:MAX_ORIGINS]
    seen: set[tuple] = set()
    by_run: dict[tuple[str, str], set[tuple[str, int]]] = {}
    for pt in doc["points"]:
        assert set(pt) == POINT_KEYS
        assert pt["method"] in methods and pt["method"] in doc["params"]["methods"]
        assert pt["window"] in ("expanding", "fixed") and pt["clean"] is True
        assert D.is_month_end(pt["origin"]) and pt["origin"] in expected_origins
        assert isinstance(pt["horizon"], int) and 1 <= pt["horizon"] <= 12
        assert pt["targetMonth"] == D.month_add(D.month_of(pt["origin"]), pt["horizon"])
        assert isinstance(pt["point"], float) and math.isfinite(pt["point"]) and pt["point"] > 0
        q = pt["quantiles"]
        assert list(q) == [k for k in D.QUANTILE_KEYS if k in q] and len(q) == 7  # string keys, in tau order, all seven
        vals = list(q.values())
        assert all(isinstance(v, float) and math.isfinite(v) and v > 0 for v in vals) and vals == sorted(vals)
        key = (pt["method"], pt["window"], pt["horizon"], pt["origin"])
        assert key not in seen
        seen.add(key)
        by_run.setdefault((pt["method"], pt["window"]), set()).add((pt["origin"], pt["horizon"]))
    assert len(by_run) == 18  # 9 methods x 2 windows
    full = {(o, h) for o in expected_origins for h in range(1, 13)}
    assert all(s == full for s in by_run.values())  # identical origin sets, every horizon at every origin


def test_backtest_scores_field_by_field(backtest, repo_root):
    _, doc = backtest
    metrics = set(ts_list(repo_root, "FORECAST_METRICS"))
    methods = set(ts_list(repo_root, "FORECAST_METHOD_IDS"))
    assert set(SECTION4_METRICS) | {"gw_p_futures"} <= metrics and set(MX.METRIC_IDS) == metrics
    keys: set[tuple] = set()
    grid: dict[tuple, set[str]] = {}
    for s in doc["scores"]:
        assert set(s) == SCORE_KEYS
        assert s["metric"] in metrics and s["method"] in methods and s["window"] in ("expanding", "fixed")
        assert all(finite_or_none(s[k]) for k in ("value", "ciLo", "ciHi"))
        assert isinstance(s["n"], int) and s["n"] >= 0
        assert s["benchmark"] is None or s["benchmark"] in methods
        if s["horizon"] is not None:
            assert isinstance(s["horizon"], int) and 1 <= s["horizon"] <= 12 and s["bucket"] == D.horizon_bucket_of(s["horizon"])
        else:
            assert s["bucket"] in D.HORIZON_BUCKETS
        if s["regime"] is not None:
            assert s["regime"] in ("el_nino", "la_nina", "neutral") and (s["window"], s["bucket"], s["metric"], s["horizon"]) == ("expanding", "all", "mae", None)
        if s["ciLo"] is not None or s["ciHi"] is not None:
            assert s["metric"] in ("rrmse_futures", "skill_naive", "skill_futures") and s["ciLo"] <= s["ciHi"]
        if s["metric"] == "gw_p_futures":
            assert s["window"] == "fixed" and s["horizon"] is not None
        key = (s["method"], s["window"], s["metric"], s["bucket"], s["horizon"], s["regime"])
        assert key not in keys
        keys.add(key)
        if s["regime"] is None:
            grid.setdefault((s["method"], s["window"], s["horizon"], s["bucket"]), set()).add(s["metric"])
    for (method, window, horizon, bucket), ms in grid.items():
        expected = set(SECTION4_METRICS) | ({"gw_p_futures"} if window == "fixed" and horizon is not None else set())
        assert ms == expected, (method, window, horizon, bucket)
    assert len(grid) == 9 * 2 * (12 + 5)
    rr = {(s["method"], s["horizon"]): s for s in doc["scores"] if s["metric"] == "rrmse_futures" and s["window"] == "expanding" and s["regime"] is None}
    assert rr[("futures", 1)]["value"] == 1.0 and rr[("ets", 1)]["benchmark"] == "futures" and rr[("ets", 1)]["n"] == MAX_ORIGINS
    assert rr[("ets", 1)]["ciLo"] is not None and rr[("ets", None)]["n"] == MAX_ORIGINS * 12


def test_backtest_tests_and_fva_field_by_field(backtest, repo_root):
    _, doc = backtest
    methods = set(ts_list(repo_root, "FORECAST_METHOD_IDS"))
    seen: set[tuple] = set()
    for t in doc["tests"]:
        assert set(t) == TEST_KEYS
        assert t["methodA"] in methods and t["methodB"] in methods and t["methodA"] != t["methodB"]
        assert t["test"] in ("dm_hln", "gw", "pt") and t["loss"] in ("se", "ae", "pinball")
        assert isinstance(t["horizon"], int) and 1 <= t["horizon"] <= 12 and isinstance(t["n"], int) and t["n"] >= 0
        assert finite_or_none(t["statistic"]) and finite_or_none(t["pValue"])
        key = (t["methodA"], t["methodB"], t["horizon"], t["test"], t["loss"])
        assert key not in seen
        seen.add(key)
    kinds = {(t["test"], t["methodB"]) for t in doc["tests"]}
    assert kinds == {("dm_hln", "futures"), ("dm_hln", "naive"), ("pt", "naive"), ("gw", "futures")}
    assert len(doc["tests"]) == 12 * (8 + 8 + 8 + 8)  # 9 methods, never against themselves
    assert [(f["bucket"], f["step"]) for f in doc["fva"]] == [(b, s) for b in ("h1-3", "h4-6", "h7-12") for s in ("naive", "futures", "stat", "ml", "ensemble")]
    for f in doc["fva"]:
        assert set(f) == FVA_KEYS and f["metric"] == "mae" and finite_or_none(f["value"]) and finite_or_none(f["deltaVsPrev"]) and f["n"] > 0


# ---------------------------------------------------------------------------
# forecast and score
# ---------------------------------------------------------------------------


def test_forecast_answers_live_points_from_the_live_origin(run_dir, backtest):
    proc = cli("forecast", "--data-dir", str(run_dir), "--origin", "2026-10-31", "--calibration", str(run_dir / "backtest_price_usd.json"))
    assert proc.returncode == 0, proc.stderr[-2000:]
    _, results = protocol(proc)
    assert len(results) == 1 and Path(results[0]) == (run_dir / "forecast_price_usd.json").resolve()
    doc = json.loads(Path(results[0]).read_text(encoding="utf-8"))
    assert set(doc) == TOP_KEYS and doc["kind"] == "forecast"
    assert doc["scores"] == [] and doc["tests"] == [] and doc["fva"] == []
    assert {(p["method"], p["horizon"]) for p in doc["points"]} == {(m, h) for m in doc["params"]["methods"] for h in range(1, 13)}
    for p in doc["points"]:
        assert set(p) == POINT_KEYS and p["window"] == "live" and p["origin"] == "2026-10-31" and p["clean"] is True
        assert p["point"] is not None and p["point"] > 0 and len(p["quantiles"]) == 7
    assert not any(w.startswith("calibration:") for w in doc["warnings"])  # the backtest's streams were continued
    assert doc["params"]["calibrationSha256"] == backtest[1]["params"]["calibrationSha256"]  # and the forecast names them


def _forecast_in_process(folder: Path, *extra: str) -> dict[str, Any]:
    args = R.parser().parse_args(["forecast", "--data-dir", str(folder), "--origin", "2026-10-31", "--methods", "naive,ets", *extra])
    assert R.cmd_forecast(args) == 0
    return json.loads((folder / "forecast_price_usd.json").read_text(encoding="utf-8"))


def _bands(doc: dict[str, Any]) -> dict[tuple[str, int], tuple[float, dict[str, float]]]:
    return {(p["method"], p["horizon"]): (p["point"], p["quantiles"]) for p in doc["points"]}


def test_a_sidecar_not_written_with_its_result_is_refused(run_dir, backtest, tmp_path, monkeypatch):
    """Verifier finding: the sidecar was written BEFORE the RESULT and carried no stamp of it, so a backtest that died
    between the two writes left a new state beside the previous RESULT, undetectably. Now the RESULT goes first and
    names the sidecar's sha256; a backtest that dies before its sidecar leaves the OLD sidecar beside the NEW RESULT,
    and --calibration refuses it (given the RESULT or the sidecar itself): the live bands are the models' own."""
    folder = shutil.copytree(run_dir, tmp_path / "tied")
    side = folder / R.CALIBRATION_FILE
    good = hashlib.sha256(side.read_bytes()).hexdigest()
    accepted = _forecast_in_process(folder, "--calibration", str(side))  # the sidecar itself, checked against its RESULT
    assert not any(w.startswith("calibration:") for w in accepted["warnings"]) and accepted["params"]["calibrationSha256"] == good
    own = _forecast_in_process(folder)  # no --calibration: the models' own bands
    assert own["params"]["calibrationSha256"] is None and _bands(own) != _bands(accepted)
    real_write = R.write_bytes

    def dies_before_the_sidecar(path: Path, data: bytes) -> Path:
        if Path(path).name == R.CALIBRATION_FILE:
            raise OSError("planted: the process died between the RESULT and its sidecar")
        return real_write(path, data)

    monkeypatch.setattr(R, "write_bytes", dies_before_the_sidecar)
    args = R.parser().parse_args(["backtest", "--data-dir", str(folder), "--methods", "naive,ets", "--max-origins", "3", "--bootstrap", "0"])
    with pytest.raises(OSError, match="planted"):
        R.cmd_backtest(args)
    monkeypatch.setattr(R, "write_bytes", real_write)
    new = json.loads((folder / "backtest_price_usd.json").read_text(encoding="utf-8"))
    assert new["params"]["maxOrigins"] == 3 and new["params"]["calibrationSha256"] != good  # the new RESULT, the old sidecar
    assert hashlib.sha256(side.read_bytes()).hexdigest() == good
    for given in (folder / "backtest_price_usd.json", side):
        refused = _forecast_in_process(folder, "--calibration", str(given))
        cal = [w for w in refused["warnings"] if w.startswith("calibration:")]
        assert len(cal) == 1 and cal[0].startswith("calibration: the conformal state beside backtest_price_usd.json was not written with it")
        assert refused["params"]["calibrationSha256"] is None and _bands(refused) == _bands(own)


def test_forecast_refuses_an_origin_that_is_not_the_live_one(run_dir):
    proc = cli("forecast", "--data-dir", str(run_dir), "--origin", "2026-09-30")
    assert proc.returncode == 2 and "RESULT" not in proc.stdout
    assert proc.stderr.strip().splitlines()[-1] == "run.py forecast: --origin 2026-09-30 is not the live origin 2026-10-31 (the month-end of the last target month, 2026-10-01)"


def test_score_answers_one_live_score_per_vintage_with_an_actual(run_dir):
    proc = cli("score", "--data-dir", str(run_dir))
    assert proc.returncode == 0, proc.stderr[-2000:]
    _, results = protocol(proc)
    doc = json.loads(Path(results[0]).read_text(encoding="utf-8"))
    assert set(doc) == TOP_KEYS | {"liveScores"} and doc["kind"] == "score" and doc["points"] == []
    live, actuals = D.load_score_inputs(run_dir)
    scorable = [r for r in live if r.target_month in actuals]
    assert len(doc["liveScores"]) == len(scorable) == 36 and "score: 36 of 72 live vintage(s) have no actual yet (not scored)" in doc["warnings"]
    by_id = {s["liveId"]: s for s in doc["liveScores"]}
    for r in scorable:
        s = by_id[r.live_id]
        a = actuals[r.target_month]
        assert set(s) == LIVE_SCORE_KEYS and set(s["pinball"]) == set(D.QUANTILE_KEYS)
        assert s["actual"] == a and s["error"] == pytest.approx(a - r.point, abs=1e-9) and s["absErr"] == pytest.approx(abs(a - r.point), abs=1e-9)
        assert s["pctErr"] == pytest.approx((a - r.point) / a, rel=1e-12)
        assert s["pinball"]["0.9"] == pytest.approx(MX.pinball_loss(a, r.quantiles["0.9"], 0.9), rel=1e-12)
        assert s["crps"] == pytest.approx(MX.crps_from_quantiles(a, r.quantiles), rel=1e-12)
        assert s["in80"] == (r.quantiles["0.1"] <= a <= r.quantiles["0.9"]) and s["in90"] == (r.quantiles["0.05"] <= a <= r.quantiles["0.95"])
        assert s["pit"] == pytest.approx(MX.pit_value(a, r.quantiles), rel=1e-12)


# ---------------------------------------------------------------------------
# The short folder, a contract breach, determinism
# ---------------------------------------------------------------------------


def test_under_96_months_every_command_answers_no_points_and_the_warning(make_synth):
    from test_data import blank_rows

    plain = make_synth(months=95, name="short")
    gapped = make_synth(months=95, name="sugar-shape")
    blank_rows(gapped)  # the real ICE sugar shape: 32 of 95 rows are gaps, the last one too
    for folder, extra in ((plain, 0), (gapped, 1)):
        for args in (("backtest", "--data-dir", str(folder)), ("forecast", "--data-dir", str(folder), "--origin", "2026-10-31")):
            proc = cli(*args)
            assert proc.returncode == 0, proc.stderr[-2000:]
            _, results = protocol(proc)
            doc = json.loads(Path(results[0]).read_text(encoding="utf-8"))
            assert doc["points"] == [] and doc["scores"] == [] and doc["tests"] == [] and doc["fva"] == []
            assert doc["warnings"][0] == "needs 96 months of history; 95 available"
            assert len(doc["warnings"]) == 1 + extra
            assert doc["params"]["calibrationSha256"] is None
            if extra:
                assert doc["warnings"][1].startswith("target_price_usd.csv: 32 gap month(s) in a series of 95 months (63 with a value)")
        assert not (folder / "backtest_price_usd.aci.json").exists()


def test_a_contract_breach_exits_2_with_the_reason_as_the_last_stderr_line(synth_dir, tmp_path):
    broken = shutil.copytree(synth_dir, tmp_path / "broken")
    path = broken / "strip.csv"
    path.write_text("\n".join(l for l in path.read_text(encoding="utf-8").split("\n") if not l.startswith("2020-01-31,7,")), encoding="utf-8", newline="\n")
    proc = cli("backtest", "--data-dir", str(broken), "--max-origins", "2")
    assert proc.returncode == 2 and "RESULT" not in proc.stdout
    last = proc.stderr.strip().splitlines()[-1]
    assert last.startswith("run.py backtest: strip.csv: 1 (origin, horizon) row(s) missing") and "2020-01-31 h7" in last
    assert not (broken / "backtest_price_usd.json").exists()
    proc = cli("backtest", "--data-dir", str(synth_dir), "--methods", "ets,chronos")
    assert proc.returncode == 2 and proc.stderr.strip().splitlines()[-1].startswith("run.py backtest: --methods: chronos: Chronos-2 is not run in lite mode")


def test_the_cli_runs_without_scikit_learn(synth_dir, tmp_path):
    """The lite stack has no scikit-learn (facts.md section 1, requirements.txt), and xgboost's XGBRegressor refuses to run
    without it. With scikit-learn made unimportable BEFORE anything loads (in a fresh process: xgboost decides at its
    first import), a backtest of every method must run and fill nothing."""
    folder = shutil.copytree(synth_dir, tmp_path / "no-sklearn")
    code = "import runpy, sys\nsys.modules['sklearn'] = None\nsys.argv = sys.argv[1:]\nrunpy.run_path(sys.argv[0], run_name='__main__')\n"
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    args = [str(RUN), "backtest", "--data-dir", str(folder), "--max-origins", "2", "--bootstrap", "0"]
    proc = subprocess.run([sys.executable, "-c", code, *args], capture_output=True, text=True, encoding="utf-8", env=env, timeout=900)
    assert proc.returncode == 0, proc.stderr[-2000:]
    doc = json.loads((folder / "backtest_price_usd.json").read_text(encoding="utf-8"))
    assert {p["method"] for p in doc["points"]} == {"naive", "snaive", "futures", "wasde", "ets", "theta", "arimax", "lgbm", "ensemble"}
    assert not [w for w in doc["warnings"] if "the fit failed" in w]


def test_two_runs_give_the_same_bytes(synth_dir, tmp_path):
    docs = []
    sides = []
    for name in ("a", "b"):
        folder = shutil.copytree(synth_dir, tmp_path / name)
        proc = cli("backtest", "--data-dir", str(folder), "--max-origins", "3", "--bootstrap", "25")
        assert proc.returncode == 0, proc.stderr[-2000:]
        doc = json.loads((folder / "backtest_price_usd.json").read_text(encoding="utf-8"))
        doc.pop("runtimeSec")
        docs.append(json.dumps(doc, sort_keys=False))
        sides.append((folder / "backtest_price_usd.aci.json").read_bytes())
        assert doc["params"]["calibrationSha256"] == hashlib.sha256(sides[-1]).hexdigest()
    assert docs[0] == docs[1] and sides[0] == sides[1]  # the sidecar holds no wall clock, so its hash repeats too
