"""The ensemble of facts.md section 4: the median of the non-benchmark point forecasts and the Vincentized
quantiles (the mean of each tau across the members).

Equal weights, no learned combination (the blueprint's inverse-MAE weights are not part of the frozen
decisions). Members are the statistical and ML methods present at an origin (ets, theta, arimax, lgbm,
whichever ran): benchmarks, the ensemble itself and the judgment steps are never members and are
skipped if passed. A member contributes its point when finite and each tau it holds with a finite
value; the per-tau means are made non-decreasing in tau by a running maximum, a no-op whenever the
members are themselves monotone (the mean of monotone rows is monotone). The caller decides what a
member's row is at an origin (after a failed fit, the counted no-change fill). Every member left out
is recorded, never silent (facts.md section 1: a skip is counted in the warnings): `missing_point`
names the members without a finite point (not in the median), `missing_quantiles` those without all
seven taus finite (left out of the mean of each tau they lack), and summarize() turns them into the
RESULT warning sentences. PURE.
"""
from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from procurement.data import BENCHMARK_METHODS, FORECAST_METHOD_IDS, QUANTILE_KEYS

NOT_MEMBERS: frozenset[str] = frozenset(BENCHMARK_METHODS) | {"ensemble", "override", "committee"}


@dataclass(frozen=True)
class EnsembleForecast:
    """The ensemble at one (origin, horizon): None / {} when no member contributed.

    `members` contributed a finite point or at least one finite quantile; `missing_point` /
    `missing_quantiles` are the members passed (benchmarks aside) whose point was missing or
    non-finite / that lacked one or more of the seven taus (absent, None or non-finite)."""

    point: float | None
    quantiles: dict[str, float]
    members: tuple[str, ...]
    missing_point: tuple[str, ...] = ()
    missing_quantiles: tuple[str, ...] = ()


def _finite(v: object) -> bool:
    return isinstance(v, (int, float, np.integer, np.floating)) and not isinstance(v, bool) and math.isfinite(float(v))


def vincentize(rows: Sequence[Mapping[str, float | None]]) -> dict[str, float]:
    """The mean of each tau (QUANTILE_KEYS) across the rows holding a finite value for it, non-decreasing in tau."""
    out: dict[str, float] = {}
    running = -math.inf
    for k in QUANTILE_KEYS:
        vals = [float(r[k]) for r in rows if k in r and _finite(r[k])]  # type: ignore[arg-type]
        if not vals:
            continue
        running = max(running, float(np.mean(vals)))
        out[k] = running
    return out


def ensemble(members: Mapping[str, tuple[float | None, Mapping[str, float | None]]]) -> EnsembleForecast:
    """Median point and Vincentized quantiles over the members {method: (point, quantiles)}; benchmarks are skipped."""
    used = [m for m in members if m not in NOT_MEMBERS]
    points = [float(members[m][0]) for m in used if _finite(members[m][0])]  # type: ignore[arg-type]
    rows = [members[m][1] for m in used]
    contributing = tuple(m for m in used if _finite(members[m][0]) or any(_finite(v) for v in members[m][1].values()))
    return EnsembleForecast(
        point=float(np.median(points)) if points else None,
        quantiles=vincentize(rows),
        members=contributing,
        missing_point=tuple(m for m in used if not _finite(members[m][0])),
        missing_quantiles=tuple(m for m in used if not all(k in members[m][1] and _finite(members[m][1][k]) for k in QUANTILE_KEYS)),
    )


def _method_order(m: str) -> tuple[int, str]:
    return (FORECAST_METHOD_IDS.index(m) if m in FORECAST_METHOD_IDS else len(FORECAST_METHOD_IDS), m)


def summarize(forecasts: Iterable[EnsembleForecast]) -> list[str]:
    """RESULT warning sentences over a run's ensemble forecasts: per member, the points where it was left out of the
    median (no finite point) or out of some taus' means (fewer than seven finite quantiles), and the points where
    the ensemble itself has no point or not all seven quantiles. [] when every member gave everything."""
    total = 0
    no_point: dict[str, int] = {}
    no_quantiles: dict[str, int] = {}
    empty_point = 0
    short_row = 0
    for f in forecasts:
        total += 1
        for m in f.missing_point:
            no_point[m] = no_point.get(m, 0) + 1
        for m in f.missing_quantiles:
            no_quantiles[m] = no_quantiles.get(m, 0) + 1
        empty_point += f.point is None
        short_row += any(k not in f.quantiles for k in QUANTILE_KEYS)
    out: list[str] = []
    for m in sorted(set(no_point) | set(no_quantiles), key=_method_order):
        if no_point.get(m):
            out.append(f"ensemble: {m} had no finite point at {no_point[m]} of {total} points (left out of the median)")
        if no_quantiles.get(m):
            out.append(f"ensemble: {m} lacked one or more of the seven quantiles at {no_quantiles[m]} of {total} points (left out of the mean of each tau it lacked)")
    if empty_point:
        out.append(f"ensemble: {empty_point} of {total} points have no point (no member had a finite one)")
    if short_row:
        out.append(f"ensemble: {short_row} of {total} points miss one or more of the seven quantiles (no member held them)")
    return out
