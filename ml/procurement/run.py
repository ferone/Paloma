"""The procurement forecasting CLI (data/scratch/stage8/facts.md section 4; lite mode only):

  python ml/procurement/run.py version
  python ml/procurement/run.py backtest --data-dir <dir> [--methods naive,snaive,futures,wasde,ets,theta,arimax,lgbm,ensemble]
                                        [--refit 12] [--bootstrap 1000] [--budget-sec 1800] [--seed 7] [--max-origins N]
  python ml/procurement/run.py forecast --data-dir <dir> --origin YYYY-MM-DD [--methods ...] [--calibration <backtest json>] [--seed 7]
  python ml/procurement/run.py score --data-dir <dir>

stdout follows ml/pipeline.py: `PROGRESS <0..1> <message>` lines, then exactly one `RESULT <absolute path>` naming
the JSON written (<dir>/backtest_price_usd.json, forecast_price_usd.json or score_price_usd.json, replaced
atomically); `version` prints one JSON line {python, numpy, pandas, scipy, statsmodels, xgboost, mode: 'lite'} and
no RESULT. A failure exits non-zero - 2 for a contract breach (an unreadable hand-off folder, a wrong --origin, an
unknown method), 1 for anything else - with the reason as the LAST line on stderr and no RESULT line.
The RESULT is ForecastResultFile of shared/procurement/forecast.ts (camelCase keys, quantile keys as strings, no
NaN: allow_nan is off). A folder below MIN_TRAIN_MONTHS answers a RESULT with no points and the warning
'needs 96 months of history; N available' (never an error). `backtest` also writes the conformal streams of the
expanding window beside its RESULT (<dir>/backtest_price_usd.aci.json, CALIBRATION_FILE): the RESULT schema is
strict, so they cannot live inside it. The two files are TIED: the RESULT's params.calibrationSha256 is the
sha256 of the sidecar's exact bytes (null when the backtest had no run), the sidecar names its RESULT file
(resultFile), and the RESULT is written FIRST, the sidecar second (or a stale one removed), the RESULT line last.
A backtest that dies between the two writes leaves a sidecar whose bytes do not match the new RESULT's hash.
`forecast --calibration <path>` takes the backtest RESULT (and reads the sidecar beside it) or the sidecar itself
(and reads the RESULT it names beside it), and continues those streams at the live origin only when the hash
matches; otherwise - or without --calibration - the live bands are the models' own and a 'calibration: ...'
warning says why (exit 0). The forecast's params.calibrationSha256 names the state it continued (null: none).
`score` reads only manifest.json, live.csv and actuals.csv.
The only wall-clock value in a RESULT is runtimeSec (the sidecar holds none, so its hash repeats across runs);
every random draw is seeded from --seed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import platform
import sys
import time
import traceback
from collections.abc import Sequence
from pathlib import Path
from typing import Any

ML_DIR = Path(__file__).resolve().parents[1]
if not sys.path or sys.path[0] != str(ML_DIR):
    sys.path.insert(0, str(ML_DIR))

from procurement import data as D  # noqa: E402
from procurement.backtest import (  # noqa: E402
    CALIBRATION_KIND,
    DEFAULT_BOOTSTRAP,
    DEFAULT_BUDGET_SEC,
    DEFAULT_REFIT,
    DEFAULT_SEED,
    LITE_METHODS,
    calibration_state,
    point_records,
    resolve_methods,
    round_runs,
    run_backtest,
    run_forecast,
)
from procurement.score import run_arrays, score_backtest, score_live, truth_of  # noqa: E402

RESULT_FILES: dict[str, str] = {"backtest": "backtest_price_usd.json", "forecast": "forecast_price_usd.json", "score": "score_price_usd.json"}
CALIBRATION_FILE = "backtest_price_usd.aci.json"


class CliError(Exception):
    """A contract breach the CLI reports with exit 2 (the message is the reason)."""


def progress(frac: float, msg: str) -> None:
    """One `PROGRESS <0..1> <message>` line on stdout (the fraction clamped to 0..1), flushed."""
    print(f"PROGRESS {min(1.0, max(0.0, frac)):.3f} {msg}", flush=True)


def lib_versions() -> dict[str, str | None]:
    """The versions of the lite stack (None for a library that does not import)."""
    out: dict[str, str | None] = {"python": platform.python_version()}
    for name in ("numpy", "pandas", "scipy", "statsmodels", "xgboost"):
        try:
            out[name] = str(__import__(name).__version__)
        except Exception:
            out[name] = None
    return out


def _env() -> dict[str, Any]:
    return {"interpreter": sys.executable, "mode": "lite", "versions": lib_versions()}


def _params(methods: Sequence[str], refit: int, bootstrap: int, budget: float, seed: int, **extra: Any) -> dict[str, Any]:
    return {
        "horizons": D.HORIZONS,
        "minTrainMonths": D.MIN_TRAIN_MONTHS,
        "fixedWindowMonths": D.FIXED_WINDOW_MONTHS,
        "methods": list(methods),
        "refitEvery": int(refit),
        "bootstrapDraws": int(bootstrap),
        "budgetSec": float(budget),
        "seed": int(seed),
        "lite": True,
        **extra,
    }


def _data_through(manifest: dict[str, Any], warnings: list[str]) -> str | None:
    dt = manifest.get("dataThrough")
    if dt is None or D.is_date(dt):
        return dt
    warnings.append(f"manifest.json: dataThrough {dt!r} is not a date YYYY-MM-DD; the RESULT says null")
    return None


def _document(kind: str, manifest: dict[str, Any], params: dict[str, Any], data_through: str | None, t0: float, warnings: list[str], **parts: Any) -> dict[str, Any]:
    doc: dict[str, Any] = {
        "kind": kind,
        "commodity": manifest["commodity"],
        "target": D.TARGET,
        "params": params,
        "env": _env(),
        "dataThrough": data_through,
        "manifest": manifest,
        "points": parts.get("points", []),
        "scores": parts.get("scores", []),
        "tests": parts.get("tests", []),
        "fva": parts.get("fva", []),
        "runtimeSec": round(max(0.0, time.perf_counter() - t0), 3),
        "warnings": list(warnings),
    }
    if "liveScores" in parts:
        doc["liveScores"] = parts["liveScores"]
    return doc


def json_bytes(doc: Any) -> bytes:
    """The exact bytes write_json writes: compact UTF-8 JSON (NaN or infinity refused), one trailing newline."""
    return (json.dumps(doc, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode("utf-8")


def write_bytes(path: Path, data: bytes) -> Path:
    """Write bytes atomically (a temporary beside the file, then replace)."""
    path = path.resolve()
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()
    return path


def write_json(path: Path, doc: Any) -> Path:
    """Write JSON atomically (json_bytes, then write_bytes); NaN or infinity is refused, never written."""
    return write_bytes(path, json_bytes(doc))


def _folder(path: str) -> Path:
    p = Path(path)
    if not p.is_dir():
        raise CliError(f"--data-dir {path}: not a folder")
    return p


def _method_list(value: str | None) -> list[str] | None:
    if value is None:
        return None
    items = [m.strip() for m in value.split(",") if m.strip()]
    if not items:
        raise CliError("--methods: give at least one method id")
    return items


def _check_methods(methods: list[str] | None) -> list[str]:
    try:
        resolved, _ = resolve_methods(methods)
    except ValueError as err:
        raise CliError(f"--methods: {err}") from None
    return resolved


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------


def cmd_version(_: argparse.Namespace) -> int:
    print(json.dumps({**lib_versions(), "mode": "lite"}), flush=True)
    return 0


def cmd_backtest(a: argparse.Namespace) -> int:
    t0 = time.perf_counter()
    folder_path = _folder(a.data_dir)
    methods = _method_list(a.methods)
    resolved = _check_methods(methods)
    progress(0.0, f"loading {folder_path}")
    folder = D.load_folder(folder_path)
    warnings: list[str] = ([folder.history_warning] if folder.history_warning else []) + list(folder.warnings)
    data_through = _data_through(folder.manifest, warnings)
    progress(0.02, f"{folder.commodity}: {len(folder.target)} months, {len(folder.origins)} candidate origins")
    outcome = run_backtest(
        folder,
        methods,
        refit=a.refit,
        budget_sec=a.budget_sec,
        seed=a.seed,
        max_origins=a.max_origins,
        progress=progress,
        clock=time.perf_counter,
        start=t0,
    )
    warnings += outcome.warnings
    parts: dict[str, Any] = {}
    cal_bytes: bytes | None = None
    if outcome.runs:
        round_runs(outcome)
        parts["points"] = point_records(outcome, folder.target.months)
        progress(0.9, "scores, tests and FVA")
        truth = truth_of(folder.target.y, folder.target.months, outcome.origins, outcome.windows)
        arrays = {k: run_arrays(k[0], k[1], r.point, r.quantiles) for k, r in outcome.runs.items()}
        scored = score_backtest(arrays, truth, folder.regimes, draws=a.bootstrap, seed=a.seed)
        parts.update(scores=scored.scores, tests=scored.tests, fva=scored.fva)
        cal = calibration_state(outcome, folder)
        if cal is not None:
            cal_bytes = json_bytes({**cal, "resultFile": RESULT_FILES["backtest"]})
    sha = None if cal_bytes is None else hashlib.sha256(cal_bytes).hexdigest()
    params = _params(resolved, a.refit, a.bootstrap, a.budget_sec, a.seed, maxOrigins=a.max_origins, calibrationSha256=sha)
    doc = _document("backtest", folder.manifest, params, data_through, t0, warnings, **parts)
    progress(0.98, "writing the RESULT")
    out = write_json(folder_path / RESULT_FILES["backtest"], doc)  # 1. the RESULT, naming the sidecar's hash
    side = folder_path / CALIBRATION_FILE
    if cal_bytes is not None:
        write_bytes(side, cal_bytes)  # 2. its conformal state, the exact bytes hashed
    elif side.exists():
        side.unlink()  # a stale state from an earlier run must never calibrate a later forecast
    print(f"RESULT {out}", flush=True)
    return 0


def _read_calibration(path: str | None) -> tuple[dict[str, Any] | None, list[str], str | None]:
    """(the conformal state, warnings, its sha256) named by --calibration: the backtest RESULT (the sidecar is read beside
    it) or the sidecar itself (the RESULT it names is read beside it). The state is used only when the sidecar's sha256
    equals the RESULT's params.calibrationSha256; otherwise (None, [the reason], None) and the bands are the models' own."""
    if path is None:
        return None, [], None
    own = " - the live bands are the models' own"
    p = Path(path)

    def load(f: Path) -> tuple[bytes, Any]:
        data = f.read_bytes()
        return data, json.loads(data.decode("utf-8"))

    try:
        data, doc = load(p)
    except FileNotFoundError:
        return None, [f"calibration: no backtest RESULT or conformal state at {path} (a backtest writes {RESULT_FILES['backtest']} and {CALIBRATION_FILE}){own}"], None
    except (OSError, ValueError) as err:
        return None, [f"calibration: {path} could not be read ({type(err).__name__}){own}"], None
    if isinstance(doc, dict) and doc.get("kind") == CALIBRATION_KIND:  # the sidecar itself: check it against its RESULT
        side_bytes, state = data, doc
        result_path = p.with_name(Path(str(doc.get("resultFile") or "")).name or RESULT_FILES["backtest"])  # a bare name, beside it
        try:
            _, result = load(result_path)
        except (OSError, ValueError) as err:
            return None, [f"calibration: the conformal state {p.name} has no readable backtest RESULT beside it ({result_path.name}: {type(err).__name__}){own}"], None
    elif isinstance(doc, dict) and doc.get("kind") == "backtest":  # the RESULT: read the sidecar beside it
        result, result_path = doc, p
        side = p.with_name(CALIBRATION_FILE)
        try:
            side_bytes, state = load(side)
        except FileNotFoundError:
            return None, [f"calibration: no conformal state beside {p.name} (a backtest writes {CALIBRATION_FILE}){own}"], None
        except (OSError, ValueError) as err:
            return None, [f"calibration: {side.name} could not be read ({type(err).__name__}){own}"], None
    else:
        return None, [f"calibration: {path} is neither a backtest RESULT nor its conformal state{own}"], None
    params = result.get("params") if isinstance(result, dict) else None
    expected = params.get("calibrationSha256") if isinstance(params, dict) else None
    actual = hashlib.sha256(side_bytes).hexdigest()
    if not expected:
        return None, [f"calibration: the backtest RESULT {result_path.name} names no conformal state (no run, or written before the sidecar was tied to it){own}"], None
    if expected != actual:
        return None, [
            f"calibration: the conformal state beside {result_path.name} was not written with it (its sha256 {actual[:12]}, the RESULT names "
            f"{str(expected)[:12]}: a later or interrupted backtest){own}"
        ], None
    if not isinstance(state, dict) or state.get("kind") != CALIBRATION_KIND:
        return None, [f"calibration: {CALIBRATION_FILE} beside {result_path.name} is not a conformal state file{own}"], None
    return state, [], actual


def cmd_forecast(a: argparse.Namespace) -> int:
    t0 = time.perf_counter()
    folder_path = _folder(a.data_dir)
    methods = _method_list(a.methods)
    resolved = _check_methods(methods)
    progress(0.0, f"loading {folder_path}")
    folder = D.load_folder(folder_path)
    warnings: list[str] = ([folder.history_warning] if folder.history_warning else []) + list(folder.warnings)
    data_through = _data_through(folder.manifest, warnings)
    parts: dict[str, Any] = {}
    cal_sha: str | None = None
    if folder.origins:
        if a.origin != folder.live_origin:
            raise CliError(f"--origin {a.origin} is not the live origin {folder.live_origin} (the month-end of the last target month, {folder.target.last_month})")
        state, cal_warnings, cal_sha = _read_calibration(a.calibration)
        warnings += cal_warnings
        outcome = run_forecast(folder, methods, seed=a.seed, calibration=state, progress=progress)
        if cal_warnings:  # the reason the given path holds no state is said already
            outcome.warnings[:] = [w for w in outcome.warnings if not w.startswith("calibration: none given")]
        if not outcome.calibrators:
            cal_sha = None  # no stream continued: the state was refused (another commodity, a late origin, malformed) or matched no method
        warnings += outcome.warnings
        round_runs(outcome)
        parts["points"] = point_records(outcome, folder.target.months, window_label="live")
    params = _params(resolved, DEFAULT_REFIT, DEFAULT_BOOTSTRAP, DEFAULT_BUDGET_SEC, a.seed, origin=a.origin, calibration=a.calibration, calibrationSha256=cal_sha)
    doc = _document("forecast", folder.manifest, params, data_through, t0, warnings, **parts)
    progress(0.98, "writing the RESULT")
    out = write_json(folder_path / RESULT_FILES["forecast"], doc)
    print(f"RESULT {out}", flush=True)
    return 0


def cmd_score(a: argparse.Namespace) -> int:
    t0 = time.perf_counter()
    folder_path = _folder(a.data_dir)
    progress(0.0, f"loading {folder_path}")
    manifest = D.load_manifest(folder_path / D.MANIFEST_FILE)
    if manifest["commodity"] not in D.PROC_COMMODITY_IDS:
        raise CliError(f"manifest.json: commodity {manifest['commodity']!r} is not a ProcCommodityId")
    if manifest["target"] != D.TARGET:
        raise CliError(f"manifest.json: target {manifest['target']!r} - only {D.TARGET!r} is scored")
    live, actuals = D.load_score_inputs(folder_path)
    warnings: list[str] = []
    data_through = _data_through(manifest, warnings)
    progress(0.3, f"{len(live)} live vintage(s), {len(actuals)} actual(s)")
    live_scores, score_warnings = score_live(live, actuals)
    warnings += score_warnings
    methods = [m for m in D.FORECAST_METHOD_IDS if any(r.method == m for r in live)]
    params = _params(methods, DEFAULT_REFIT, DEFAULT_BOOTSTRAP, DEFAULT_BUDGET_SEC, DEFAULT_SEED)
    doc = _document("score", manifest, params, data_through, t0, warnings, liveScores=live_scores)
    progress(0.98, "writing the RESULT")
    out = write_json(folder_path / RESULT_FILES["score"], doc)
    print(f"RESULT {out}", flush=True)
    return 0


# ---------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------


def _positive_int(value: str) -> int:
    try:
        v = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{value!r} is not an integer") from None
    if v < 1:
        raise argparse.ArgumentTypeError(f"{v} must be at least 1")
    return v


def _non_negative_int(value: str) -> int:
    try:
        v = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{value!r} is not an integer") from None
    if v < 0:
        raise argparse.ArgumentTypeError(f"{v} must be 0 or more")
    return v


def _seconds(value: str) -> float:
    try:
        v = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{value!r} is not a number of seconds") from None
    if not math.isfinite(v) or v < 0:
        raise argparse.ArgumentTypeError(f"{value!r} must be a finite number of seconds, 0 or more")
    return v


def _origin(value: str) -> str:
    if not D.is_month_end(value):
        raise argparse.ArgumentTypeError(f"{value!r} is not an origin (the last calendar day of a month, YYYY-MM-DD)")
    return value


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="run.py", description="Procurement price forecasting pipeline (lite mode: statsmodels + xgboost).")
    sub = ap.add_subparsers(dest="command", required=True)
    sub.add_parser("version", help="print the library versions as one JSON line")
    methods_help = f"comma-separated method ids (default: {','.join(LITE_METHODS)}); naive and futures are always run"
    bt = sub.add_parser("backtest", help="rolling-origin backtest of every method, both windows, scored")
    bt.add_argument("--data-dir", required=True, help="the hand-off folder of one line (facts.md section 3)")
    bt.add_argument("--methods", default=None, help=methods_help)
    bt.add_argument("--refit", type=_positive_int, default=DEFAULT_REFIT, help="origins between refits of arimax and lgbm (ets and theta refit at every origin)")
    bt.add_argument("--bootstrap", type=_non_negative_int, default=DEFAULT_BOOTSTRAP, help="moving-block bootstrap draws of the CIs (0: no CI)")
    bt.add_argument("--budget-sec", type=_seconds, default=DEFAULT_BUDGET_SEC, help="time budget: passes not started once it is exceeded are skipped, with a warning")
    bt.add_argument("--seed", type=_non_negative_int, default=DEFAULT_SEED)
    bt.add_argument("--max-origins", type=_non_negative_int, default=None, help="forecast only the first N backtest origins (a quick run)")
    fc = sub.add_parser("forecast", help="the live forecast (window 'live') from the last month of the target series")
    fc.add_argument("--data-dir", required=True)
    fc.add_argument("--origin", type=_origin, required=True, help="the live origin: the month-end of the last target month")
    fc.add_argument("--methods", default=None, help=methods_help)
    fc.add_argument("--calibration", default=None, help=f"the backtest RESULT (or its {CALIBRATION_FILE}) whose conformal streams the live bands continue")
    fc.add_argument("--seed", type=_non_negative_int, default=DEFAULT_SEED)
    sc = sub.add_parser("score", help="score the live vintages of live.csv against actuals.csv")
    sc.add_argument("--data-dir", required=True)
    return ap


COMMANDS = {"version": cmd_version, "backtest": cmd_backtest, "forecast": cmd_forecast, "score": cmd_score}


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")  # cp1252 consoles on Windows
    args = parser().parse_args(argv)
    try:
        return COMMANDS[args.command](args)
    except (CliError, D.DataError) as err:
        print(f"run.py {args.command}: {err}", file=sys.stderr, flush=True)
        return 2
    except Exception as err:  # the reason is the last stderr line; the traceback above it
        traceback.print_exc(file=sys.stderr)
        print(f"run.py {args.command}: {type(err).__name__}: {err}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
