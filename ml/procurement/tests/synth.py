"""Synthetic forecast hand-off folder (data/scratch/stage8/facts.md section 3, byte for byte).

    python ml/procurement/tests/synth.py <folder> [--months N] [--seed S] [--profile default|random_walk] [--end YYYY-MM]

Writes the six files the backtest and forecast read - target_price_usd.csv, strip.csv,
wasde_price.csv, covariates.csv, regimes.csv, manifest.json - plus the `score` inputs live.csv and
actuals.csv, so one folder serves all three commands. STANDALONE (stdlib + numpy, no procurement
import) so the TS tests can spawn it by path; deterministic (numpy default_rng(seed), a fixed
calendar ending at --end, no wall clock): the same arguments give the same bytes.

The world (profile 'default'; month index t, the series ends at --end, 2026-10 by default):
  x_t      = 0.13 + 0.85 (x_{t-1} - 0.13) + 0.008 eta_t       US stocks-to-use, published in month t's WASDE
  u_t      = 0.85 u_{t-1} + 0.035 eps_t                         AR(1) shock
  log y_t  = log 180 + 0.0015 t + 0.06 sin(2 pi (m_t - 1)/12 + 1) + u_t - 3 (x_{t-1} - 0.13)
so month t+1's price responds to the stocks-to-use published in month t: the PLANTED covariate is
wasde_stu_us (one row per vintage, available at its release instant), which carries real h = 1
information. Profile 'random_walk' is a martingale in its own history - log y_t = log y_{t-1} +
-3 (x_{t-1} - 0.13) + 0.035 eps_t with x i.i.d. N(0.13, 0.012^2) - no seasonality, no drift, no
autocorrelation: nothing in the price's past beats the no-change forecast, while the covariate published
at t still moves month t+1. It is the profile for a scrambled-target leakage test (under a circular shift
the default profile keeps its seasonality and AR structure, which a seasonal model rightly exploits).
The other covariates (wasde_stu_world, enso_oni, curve_slope_c2c1, rv60, cot_mm_net_oi, dxy_broad, wti)
are independent noise with their contract timing. The latent path runs 24 months past the series so
the strip and the WASDE season averages of the last origins have a future to look at.
Planted features (constants below, the tests rely on them):
  - STRIP_GAP: at every STRIP_GAP_STEP-th candidate origin (offset STRIP_GAP_OFFSET) the h = 11 and
    h = 12 contracts have no bar on or before the origin - implied and settle_date are empty (the futures
    benchmark's counted no-change fill); the first such origin is scored at both horizons.
  - WASDE_OMITTED_ORIGINS: the first two candidate origins see no farm-price vintage, so all their
    wasde_price pairs are omitted (the wasde benchmark's counted fill).
  - Vintages 481 ... 587 (2010-04 ... 2019-04) publish the new-crop farm price as a range: their newest
    marketing year is written with basis range_midpoint; a target marketing year beyond the newest one
    visible is the newest visible one with basis prior_year / prior_year_range_midpoint.
  - n_bars is the month's weekday count, 10 in a month whose covering contract expires in it (an
    active month): never below MIN_TARGET_BARS, so the folder has no gap.
"""
from __future__ import annotations

import argparse
import calendar
import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np

DEFAULT_MONTHS = 240
DEFAULT_SEED = 7
DEFAULT_END = "2026-10"
PROFILES = ("default", "random_walk")
DEFAULT_PROFILE = "default"
COMMODITY = "corn"
ROOT = "ZC"
ACTIVE_MONTHS = (3, 5, 7, 9, 12)
MONTH_CODES = "FGHJKMNQUVXZ"
MY_START_MONTH = 9  # corn marketing year begins September 1 (server/procurement/data/wasde.ts)
HORIZONS = 12
MIN_TRAIN_MONTHS = 96
FIXED_WINDOW_MONTHS = 96
EXTRA_MONTHS = 24
QUANTILE_KEYS = ("0.05", "0.1", "0.25", "0.5", "0.75", "0.9", "0.95")
Z = (-1.6448536269514722, -1.2815515655446004, -0.6744897501960817, 0.0, 0.6744897501960817, 1.2815515655446004, 1.6448536269514722)
WASDE_PUB_TIME = "T17:00:00Z"
WASDE_FIRST_RANGE_VINTAGE = 481  # WASDE-481 = April 2010
WASDE_LAST_RANGE_VINTAGE = 587  # WASDE-587 = April 2019
ONI_LAG_DAYS = 70
MACRO_DAILY_LAG_DAYS = 2
STRIP_GAP_STEP = 13
STRIP_GAP_OFFSET = 5
STRIP_GAP_HORIZONS = (11, 12)
WASDE_OMITTED_ORIGINS = 2
FARM_PRICE_DISCOUNT = 0.93
LIVE_ORIGIN_OFFSETS = (-13, -7, -1)  # positions among the candidate origins of the live vintages to score
LIVE_METHODS = ("naive", "futures")

HEADERS = {
    "target_price_usd.csv": "ds,y,contract,n_bars",
    "strip.csv": "origin,horizon,target_month,contract,settle_date,implied",
    "wasde_price.csv": "origin,target_month,market_year,value,vintage,available_at,basis",
    "covariates.csv": "name,ds,available_at,value",
    "regimes.csv": "origin,regime",
    "live.csv": "live_id,method,origin,horizon,target_month,point," + ",".join(f"q{k}" for k in QUANTILE_KEYS),
    "actuals.csv": "target_month,actual",
}


# ---------------------------------------------------------------------------
# Calendar and formatting
# ---------------------------------------------------------------------------


def month_add(month: str, n: int) -> str:
    y, m = int(month[:4]), int(month[5:7])
    k = y * 12 + (m - 1) + n
    return f"{k // 12:04d}-{k % 12 + 1:02d}-01"


def month_end(month: str) -> str:
    y, m = int(month[:4]), int(month[5:7])
    return f"{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"


def last_weekday(day: str) -> str:
    d = date.fromisoformat(day)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.isoformat()


def weekdays_in_month(month: str) -> int:
    y, m = int(month[:4]), int(month[5:7])
    return sum(1 for d in range(1, calendar.monthrange(y, m)[1] + 1) if date(y, m, d).weekday() < 5)


def add_days(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def covering_contract(month: str) -> str:
    """The first active contract month on or after `month`, as a symbol ('2027-01-01' -> 'ZCH27')."""
    for k in range(12):
        m = month_add(month, k)
        if int(m[5:7]) in ACTIVE_MONTHS:
            return f"{ROOT}{MONTH_CODES[int(m[5:7]) - 1]}{m[2:4]}"
    raise AssertionError("no active month")


def marketing_year(month: str) -> int:
    """Start year of the marketing year holding `month` (September start)."""
    y, m = int(month[:4]), int(month[5:7])
    return y if m >= MY_START_MONTH else y - 1


def my_label(k: int) -> str:
    return f"{k}/{(k + 1) % 100:02d}"


def vintage_number(month: str) -> int:
    """WASDE number of the report released in `month` (481 = April 2010, one per month)."""
    return WASDE_FIRST_RANGE_VINTAGE + (int(month[:4]) * 12 + int(month[5:7])) - (2010 * 12 + 4)


def fmt(x: float) -> str:
    """A plain decimal (no exponent, no trailing zeros), as the TS export writes numbers."""
    s = np.format_float_positional(float(x), unique=True, trim="-")
    return "0" if s in ("-0", "-0.") else s


def write_csv(path: Path, header: str, rows: list[list[str]]) -> None:
    text = header + "\n" + "".join(",".join(r) + "\n" for r in rows)
    path.write_text(text, encoding="utf-8", newline="\n")


# ---------------------------------------------------------------------------
# The world
# ---------------------------------------------------------------------------


def simulate(months_ext: list[str], rng: np.random.Generator, profile: str) -> tuple[np.ndarray, np.ndarray]:
    """(y, x) over months_ext: the price in USD/t and the planted stocks-to-use, after a 60-month burn-in."""
    if profile not in PROFILES:
        raise ValueError(f"unknown profile {profile!r} ({', '.join(PROFILES)})")
    burn = 60
    n = len(months_ext) + burn
    xbar, beta, sigma = 0.13, -3.0, 0.035
    eta = rng.normal(size=n)
    eps = rng.normal(size=n)
    x = np.empty(n)
    u = np.empty(n)
    x[0], u[0] = xbar, 0.0
    if profile == "default":
        rho, sx, phi = 0.85, 0.008, 0.85
        for t in range(1, n):
            x[t] = xbar + rho * (x[t - 1] - xbar) + sx * eta[t]
            u[t] = phi * u[t - 1] + sigma * eps[t]
        x, u = x[burn:], u[burn:]
        cal = np.array([int(m[5:7]) for m in months_ext])
        t = np.arange(len(months_ext))
        x_lag = np.concatenate([[xbar], x[:-1]])
        log_y = math.log(180.0) + 0.0015 * t + 0.06 * np.sin(2 * math.pi * (cal - 1) / 12 + 1.0) + u + beta * (x_lag - xbar)
    else:
        # A martingale in its own history: the covariate is i.i.d., so the change of month t+1,
        # beta (x_t - xbar) + sigma eps, is independent of every past price.
        x = xbar + 0.012 * eta
        steps = np.concatenate([[0.0], beta * (x[:-1] - xbar) + sigma * eps[1:]])
        x, steps = x[burn:], steps[burn:]
        steps[0] = 0.0
        log_y = math.log(180.0) + np.cumsum(steps)
    return np.round(np.exp(log_y), 6), np.round(x, 6)


def ar1(rng: np.random.Generator, n: int, mean: float, phi: float, sigma: float) -> np.ndarray:
    e = rng.normal(size=n + 24)
    v = np.empty(n + 24)
    v[0] = 0.0
    for t in range(1, n + 24):
        v[t] = phi * v[t - 1] + sigma * e[t]
    return mean + v[24:]


# ---------------------------------------------------------------------------
# The folder
# ---------------------------------------------------------------------------


def season_mean(y_ext: np.ndarray, ext0: str, my: int) -> float:
    """Mean price over marketing year `my` (September to August) on the latent path; the nearest 12 months when it lies outside."""
    s = months_between_ext(ext0, f"{my}-{MY_START_MONTH:02d}-01")
    lo, hi = max(0, s), min(len(y_ext), s + 12)
    if hi <= lo:
        return float(np.mean(y_ext[:12])) if s < 0 else float(np.mean(y_ext[-12:]))
    return float(np.mean(y_ext[lo:hi]))


def write_synth(folder: Path | str, months: int = DEFAULT_MONTHS, seed: int = DEFAULT_SEED, profile: str = DEFAULT_PROFILE, end: str = DEFAULT_END) -> dict[str, Any]:
    """Write the folder and return a summary (paths, origins, the planted strip gaps and omitted WASDE origins)."""
    if months < 0:
        raise ValueError("months must be >= 0")
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    last = f"{end}-01"
    first = month_add(last, -(months - 1)) if months else last
    series_months = [month_add(first, k) for k in range(months)]
    ext = [month_add(first, k) for k in range(months + EXTRA_MONTHS)] if months else []
    y_ext, x_ext = simulate(ext, rng, profile) if months else (np.array([]), np.array([]))
    n = months

    # Independent covariates, drawn in a fixed order.
    oni = np.round(ar1(rng, max(n, 1), 0.0, 0.88, 0.28), 4)
    slope = np.round(ar1(rng, max(n, 1), 0.01, 0.6, 0.012), 6)
    rv = np.round(np.maximum(0.05, ar1(rng, max(n, 1), 0.22, 0.7, 0.03)), 6)
    stu_world = np.round(ar1(rng, max(n, 1), 0.3, 0.9, 0.01), 6)
    wasde_noise = rng.normal(size=(max(n, 1), 3))

    # --- target ---------------------------------------------------------------
    target_rows = []
    for k, m in enumerate(series_months):
        bars = 10 if int(m[5:7]) in ACTIVE_MONTHS else weekdays_in_month(m)
        target_rows.append([m, fmt(y_ext[k]), covering_contract(m), str(bars)])
    write_csv(folder / "target_price_usd.csv", HEADERS["target_price_usd.csv"], target_rows)

    first_origin_idx = MIN_TRAIN_MONTHS - 1
    origin_idx = list(range(first_origin_idx, n)) if n >= MIN_TRAIN_MONTHS else []
    origins = [month_end(series_months[i]) for i in origin_idx]

    # --- strip ----------------------------------------------------------------
    strip_noise = rng.normal(size=(len(origin_idx), HORIZONS))
    strip_rows = []
    strip_gaps: list[tuple[str, int]] = []
    strip_values: dict[tuple[str, int], float | None] = {}
    for pos, i in enumerate(origin_idx):
        o = origins[pos]
        settle = last_weekday(o)
        for h in range(1, HORIZONS + 1):
            tm = ext[i + h]
            gap = pos % STRIP_GAP_STEP == STRIP_GAP_OFFSET and h in STRIP_GAP_HORIZONS
            if gap:
                strip_gaps.append((o, h))
                strip_values[(o, h)] = None
                strip_rows.append([o, str(h), tm, covering_contract(tm), "", ""])
            else:
                v = round(float(y_ext[i + h] * math.exp(0.02 * math.sqrt(h) * strip_noise[pos, h - 1])), 6)
                strip_values[(o, h)] = v
                strip_rows.append([o, str(h), tm, covering_contract(tm), settle, fmt(v)])
    write_csv(folder / "strip.csv", HEADERS["strip.csv"], strip_rows)

    # --- WASDE vintages (one per series month) ----------------------------------
    vintages = []  # (release_date, number, {my: (value, is_range)})
    for k, m in enumerate(series_months):
        release = f"{m[:8]}{8 + k % 5:02d}"
        number = max(1, vintage_number(m))
        cur = marketing_year(m)
        carried = [cur - 1, cur] + ([cur + 1] if 5 <= int(m[5:7]) <= 8 else [])
        newest = max(carried)
        values: dict[int, tuple[float, bool]] = {}
        for j, my in enumerate(carried):
            spread = (0.02, 0.06, 0.10)[min(j, 2)]
            v = round(FARM_PRICE_DISCOUNT * season_mean(y_ext, ext[0], my) * math.exp(spread * wasde_noise[k, min(j, 2)]), 6)
            is_range = WASDE_FIRST_RANGE_VINTAGE <= number <= WASDE_LAST_RANGE_VINTAGE and my == newest
            values[my] = (v, is_range)
        vintages.append((release, number, values))

    wasde_rows = []
    omitted: list[str] = origins[:WASDE_OMITTED_ORIGINS]
    farm_from = series_months[first_origin_idx + WASDE_OMITTED_ORIGINS] if len(origin_idx) > WASDE_OMITTED_ORIGINS else None
    for pos, i in enumerate(origin_idx):
        o = origins[pos]
        if o in omitted or farm_from is None:
            continue
        visible = [v for v in vintages if v[0] <= o and v[0][:7] + "-01" >= farm_from]
        if not visible:
            continue
        release, number, values = visible[-1]
        newest = max(values)
        for h in range(1, HORIZONS + 1):
            tm = ext[i + h]
            my = marketing_year(tm)
            if my in values:
                v, is_range = values[my]
                basis = "range_midpoint" if is_range else "point"
                used = my
            else:
                v, is_range = values[newest]
                basis = "prior_year_range_midpoint" if is_range else "prior_year"
                used = newest
            wasde_rows.append([o, tm, my_label(used), fmt(v), str(number), release + WASDE_PUB_TIME, basis])
    write_csv(folder / "wasde_price.csv", HEADERS["wasde_price.csv"], wasde_rows)

    # --- covariates -----------------------------------------------------------------
    cov: list[tuple[str, str, str, str]] = []
    for k, (release, number, _) in enumerate(vintages):
        cov.append(("wasde_stu_us", release, release + WASDE_PUB_TIME, fmt(x_ext[k])))
        cov.append(("wasde_stu_world", release, release + WASDE_PUB_TIME, fmt(stu_world[k])))
    for k, m in enumerate(series_months):
        cov.append(("enso_oni", m, add_days(m, ONI_LAG_DAYS) + "T00:00:00Z", fmt(oni[k])))
        me = month_end(m)
        cov.append(("curve_slope_c2c1", me, me + "T23:59:59Z", fmt(slope[k])))
        cov.append(("rv60", me, me + "T23:59:59Z", fmt(rv[k])))
    if n:
        start = date.fromisoformat(series_months[0])
        stop = date.fromisoformat(month_end(series_months[-1]))
        tuesdays = [start + timedelta(days=d) for d in range((stop - start).days + 1) if (start + timedelta(days=d)).weekday() == 1]
        cot = np.round(0.35 * np.tanh(ar1(rng, len(tuesdays), 0.0, 0.9, 0.25)), 6)
        for d, v in zip(tuesdays, cot):
            cov.append(("cot_mm_net_oi", d.isoformat(), add_days(d.isoformat(), 3) + "T19:30:00Z", fmt(v)))
        wednesdays = [d + timedelta(days=1) for d in tuesdays if d + timedelta(days=1) <= stop]
        dxy = np.round(100 * np.exp(np.cumsum(rng.normal(0, 0.008, len(wednesdays)))), 4)
        wti = np.round(np.maximum(15.0, 70 * np.exp(np.cumsum(rng.normal(0, 0.03, len(wednesdays))))), 4)
        for d, a, b in zip(wednesdays, dxy, wti):
            avail = add_days(d.isoformat(), MACRO_DAILY_LAG_DAYS) + "T00:00:00Z"
            cov.append(("dxy_broad", d.isoformat(), avail, fmt(a)))
            cov.append(("wti", d.isoformat(), avail, fmt(b)))
    cov.sort()
    write_csv(folder / "covariates.csv", HEADERS["covariates.csv"], [list(r) for r in cov])

    # --- regimes: the ONI visible at each origin ----------------------------------------
    oni_rows = sorted((add_days(m, ONI_LAG_DAYS) + "T00:00:00Z", m, float(oni[k])) for k, m in enumerate(series_months))
    regime_rows = []
    for o in origins:
        cut = o + "T23:59:59Z"
        seen = [(ds, v) for avail, ds, v in oni_rows if avail <= cut]
        if not seen:
            regime = "unknown"
        else:
            v = max(seen)[1]
            regime = "el_nino" if v >= 0.5 else "la_nina" if v <= -0.5 else "neutral"
        regime_rows.append([o, regime])
    write_csv(folder / "regimes.csv", HEADERS["regimes.csv"], regime_rows)

    # --- score inputs: live vintages of the naive and futures benchmarks ----------------
    live_rows = []
    actual_months: set[str] = set()
    live_id = 0
    picks = sorted({p for p in (len(origins) + off for off in LIVE_ORIGIN_OFFSETS) if 0 <= p < len(origins)})
    for pos in picks:
        o, i = origins[pos], origin_idx[pos]
        for method in LIVE_METHODS:
            for h in range(1, HORIZONS + 1):
                point = float(y_ext[i]) if method == "naive" else strip_values[(o, h)]
                if point is None:
                    point = float(y_ext[i])
                spread = 0.04 * math.sqrt(h)
                q = [fmt(round(point * math.exp(spread * z), 6)) for z in Z]
                live_id += 1
                tm = ext[i + h]
                live_rows.append([str(live_id), method, o, str(h), tm, fmt(round(point, 6)), *q])
                if i + h <= n - 1:
                    actual_months.add(tm)
    write_csv(folder / "live.csv", HEADERS["live.csv"], live_rows)
    write_csv(folder / "actuals.csv", HEADERS["actuals.csv"], [[m, fmt(y_ext[series_months.index(m)])] for m in sorted(actual_months)])

    # --- manifest ---------------------------------------------------------------------------
    counts = {str(h): (max(0, n - h - first_origin_idx) if n >= MIN_TRAIN_MONTHS else 0) for h in range(1, HORIZONS + 1)}
    data_through = last_weekday(month_end(series_months[-1])) if n else None
    series_meta: list[dict[str, Any]] = []
    if n:
        weekly_last = max((r[1] for r in cov if r[0] == "dxy_broad"), default=None)
        series_meta.append({"id": "ENSO_ONI", "dataThrough": series_months[-1], "publicationLagDays": ONI_LAG_DAYS})
        if weekly_last is not None:
            series_meta.append({"id": "DTWEXBGS", "dataThrough": weekly_last, "publicationLagDays": MACRO_DAILY_LAG_DAYS})
            series_meta.append({"id": "DCOILWTICO", "dataThrough": weekly_last, "publicationLagDays": MACRO_DAILY_LAG_DAYS})
    manifest = {
        "targetSource": "contract_settles",
        "firstOrigin": origins[0] if origins else None,
        "originCount": counts,
        "series": series_meta,
        "releases": [{"report": "WASDE", "latestVintage": str(vintages[-1][1])}] if vintages else [],
        "modeled": [{"component": "every series", "derivation": f"synthetic: ml/procurement/tests/synth.py profile {profile}, seed {seed}"}],
        "cleanWindowFrom": {},
        "commodity": COMMODITY,
        "target": "price_usd",
        "unit": "USD/t",
        "root": ROOT,
        "horizons": HORIZONS,
        "minTrainMonths": MIN_TRAIN_MONTHS,
        "fixedWindowMonths": FIXED_WINDOW_MONTHS,
        "dataThrough": data_through,
        "firstMonth": series_months[0] if n else None,
        "lastMonth": series_months[-1] if n else None,
        "months": n,
        "origins": origins,
        "gaps": [],
        "notes": [
            f"synthetic data folder (ml/procurement/tests/synth.py, profile {profile}, seed {seed}, {n} months ending {end})",
            "planted covariate: wasde_stu_us (the price of month t+1 responds to the stocks-to-use published in month t)",
            f"strip gaps (empty implied): {len(strip_gaps)} cells at h = 11, 12; WASDE pairs omitted at the first {WASDE_OMITTED_ORIGINS} candidate origins",
        ],
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")

    return {
        "folder": str(folder),
        "months": n,
        "profile": profile,
        "seed": seed,
        "firstMonth": series_months[0] if n else None,
        "lastMonth": series_months[-1] if n else None,
        "origins": origins,
        "stripGaps": strip_gaps,
        "wasdeOmittedOrigins": [o for o in omitted],
        "liveRows": len(live_rows),
        "files": sorted(p.name for p in folder.iterdir() if p.is_file()),
    }


def months_between_ext(a: str, b: str) -> int:
    return (int(b[:4]) * 12 + int(b[5:7])) - (int(a[:4]) * 12 + int(a[5:7]))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Write a synthetic forecast hand-off folder (facts.md section 3).")
    ap.add_argument("folder", help="output folder (created; existing files of the contract are overwritten)")
    ap.add_argument("--months", type=int, default=DEFAULT_MONTHS, help=f"target months (default {DEFAULT_MONTHS}; below {MIN_TRAIN_MONTHS} there is no origin)")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED, help=f"random seed (default {DEFAULT_SEED})")
    ap.add_argument("--profile", choices=PROFILES, default="default", help="default: seasonal + AR(1) + drift; random_walk: no own predictability")
    ap.add_argument("--end", default=DEFAULT_END, help=f"last target month YYYY-MM (default {DEFAULT_END})")
    args = ap.parse_args(argv)
    summary = write_synth(args.folder, months=args.months, seed=args.seed, profile=args.profile, end=args.end)
    print(json.dumps({k: summary[k] for k in ("folder", "months", "profile", "seed", "firstMonth", "lastMonth", "files")}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
