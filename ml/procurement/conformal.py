"""Adaptive conformal inference on the forecast bands (Gibbs & Candes 2021), one stream per (method, horizon, window).

facts.md section 4: ACI widens or narrows the 0.1/0.9 pair (target coverage 0.8) and the 0.05/0.95
pair (0.9) using ONLY residuals whose target month was observed before the origin; gamma 0.01; the
reported quantiles are the adjusted ones; the 0.25/0.75 pair (and the median) stay as the model gave them.
The mechanics, decided here because the models deliver seven taus and no score distribution:
  - Score. The log-space CQR conformity score of an outcome y against the RAW pair the model issued
    at its origin: s = max(log lo - log y, log y - log hi), negative inside the band. Prices are
    positive and drift in level, so a band measured in log space keeps its meaning over the years.
  - Radius. Q = the ceil((n + 1)(1 - alpha_t))-th smallest of the n revealed scores, clamped to the
    smallest / largest when alpha_t leaves (0, 1): never an infinite band (the RESULT holds finite
    numbers only). The issued pair is [lo * exp(-Q), hi * exp(Q)]: Q > 0 widens, Q < 0 narrows.
  - Feedback. alpha <- alpha + gamma (alpha* - err), err = 1 when the outcome fell outside the ISSUED
    pair. Delayed: the outcome of an origin t arrives at the first origin i with t + h <= i
    (observed_at_origin), and only then does it update alpha and join the scores. AciCalibrator.adjust
    reveals before it issues and refuses to run backwards, so no residual of an unobserved target
    month can reach a band.
  - Warm-up. Below ACI_MIN_SCORES revealed scores the raw pair is issued unchanged, and such a band
    does not move alpha: only a band the calibrator sized teaches it (a miss of the model's own raw
    band says nothing about the radius, and letting it drive alpha below 0 makes ACI over-cover for
    hundreds of origins while it repays the debt). Measured (a scratch probe, 20 seeds x h 1/3/6/12 x
    raw bands from 3x too narrow to 1.8x too wide, i.i.d. log-normal outcomes, origins >= 60): mean
    coverage 0.799-0.806 (target 0.8) and 0.898-0.899 (0.9), every stream within +-0.030.
  - Non-crossing, inside out. The inner quantiles present (0.25 / 0.5 / 0.75) stay as the model gave
    them; the 0.1 never rises above the lowest of them nor the 0.9 below the highest, then the 0.05
    never above anything settled inside it (the inner quantiles and the adjusted 0.1 / 0.9), the 0.95
    never below. For a full seven-tau row that is exactly 0.1 <= 0.25, 0.9 >= 0.75, 0.05 <= 0.1,
    0.95 >= 0.9. A pair with nothing settled inside it (a row without any inner quantile) narrows at
    most to its own geometric midpoint sqrt(lo * hi), which the scaling exp(-Q) / exp(Q) leaves in
    place, so no issued row is ever inverted, partial rows included. Consequence: when the model's
    own 0.25/0.75 band already covers more than 80 % (an inner band ~2x too wide), the outer bands
    cannot narrow below it and stay conservative (coverage ~0.95 in the probe) - the inner pair is
    the model's by facts.md section 4.
  - A pair with one bound missing, or a non-positive or non-finite bound, cannot be scored in log
    space: it is issued as given and counted in `skipped` (one per pair and origin; a row holding
    neither bound of a pair is not counted; summarize() words the counts for the RESULT warnings).
Deterministic (no random draw). State round-trips through state() / from_state() so a backtest's
calibration can carry into the live forecast.
"""
from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from procurement.data import QUANTILE_KEYS, observed_at_origin

ACI_GAMMA = 0.01
ACI_MIN_SCORES = 10
# (target coverage, lower tau key, upper tau key)
ACI_PAIRS: tuple[tuple[float, str, str], ...] = ((0.8, "0.1", "0.9"), (0.9, "0.05", "0.95"))
ACI_LEVELS: tuple[float, ...] = tuple(p[0] for p in ACI_PAIRS)
_INNER_KEYS = ("0.25", "0.5", "0.75")  # never adjusted


def _ok(*xs: Any) -> bool:
    return all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x > 0 for x in xs)


def conformity_score(lo: float, hi: float, y: float) -> float | None:
    """Log-space CQR score max(log lo - log y, log y - log hi); None when an input is non-positive or non-finite."""
    try:
        lo, hi, y = float(lo), float(hi), float(y)
    except (TypeError, ValueError):
        return None
    if not _ok(lo, hi, y):
        return None
    ly = math.log(y)
    return max(math.log(lo) - ly, ly - math.log(hi))


def conformal_radius(scores: Sequence[float], alpha: float) -> float:
    """The ceil((n + 1)(1 - alpha))-th smallest score, the rank clamped to 1..n (finite whatever alpha is)."""
    if not scores:
        raise ValueError("conformal_radius needs at least one score")
    s = sorted(scores)
    n = len(s)
    k = math.ceil((n + 1) * (1 - alpha))
    return float(s[min(max(k, 1), n) - 1])


@dataclass
class _Record:
    origin_index: int
    target_index: int
    raw: dict[float, tuple[float, float] | None]
    issued: dict[float, tuple[float, float] | None]
    warm: dict[float, bool]


class AciCalibrator:
    """One ACI stream (a method at a horizon in one window): adjust() each origin in ascending order."""

    def __init__(self, horizon: int, gamma: float = ACI_GAMMA, min_scores: int = ACI_MIN_SCORES) -> None:
        if not isinstance(horizon, int) or horizon < 1:
            raise ValueError(f"horizon must be a positive integer, got {horizon!r}")
        self.horizon = horizon
        self.gamma = float(gamma)
        self.min_scores = int(min_scores)
        self.alpha: dict[float, float] = {lv: 1 - lv for lv in ACI_LEVELS}
        self.scores: dict[float, list[float]] = {lv: [] for lv in ACI_LEVELS}
        self.hits: dict[float, list[tuple[int, int]]] = {lv: [] for lv in ACI_LEVELS}
        self.pending: list[_Record] = []
        self.last_origin: int | None = None
        self.revealed_through = -1
        self.skipped = 0
        self.trace: list[dict[str, Any]] = []

    # -- feedback ---------------------------------------------------------------

    def reveal(self, origin_index: int, y: Sequence[float]) -> int:
        """Enter every pending outcome observed at `origin_index` (target month <= origin month); returns how many."""
        keep: list[_Record] = []
        count = 0
        for rec in self.pending:
            if not observed_at_origin(rec.target_index, origin_index):
                keep.append(rec)
                continue
            yv = float(y[rec.target_index])
            for lv in ACI_LEVELS:
                raw = rec.raw[lv]
                if raw is not None:
                    s = conformity_score(raw[0], raw[1], yv)
                    if s is not None:
                        self.scores[lv].append(s)
                issued = rec.issued[lv]
                if issued is not None and math.isfinite(yv):
                    err = 0 if issued[0] <= yv <= issued[1] else 1
                    self.hits[lv].append((rec.origin_index, 1 - err))
                    if rec.warm[lv]:  # only a band the calibrator sized teaches alpha
                        self.alpha[lv] += self.gamma * ((1 - lv) - err)
            self.revealed_through = max(self.revealed_through, rec.target_index)
            count += 1
        self.pending = keep
        return count

    # -- issue ------------------------------------------------------------------

    def adjust(self, origin_index: int, quantiles: Mapping[str, float], y: Sequence[float]) -> dict[str, float]:
        """The adjusted quantile row at an origin. Reveals the outcomes observed at the origin first (reading y only at
        target months <= origin month), then widens / narrows the two outer pairs and registers the row as pending."""
        origin_index = int(origin_index)
        if self.last_origin is not None and origin_index < self.last_origin:
            raise ValueError(f"ACI stream runs forward only: origin {origin_index} after {self.last_origin}")
        self.last_origin = origin_index
        self.reveal(origin_index, y)
        if self.revealed_through > origin_index:  # structural guard: never true when reveal() is the only door
            raise AssertionError("a residual of an unobserved target month reached the calibrator")
        out = {k: float(v) for k, v in quantiles.items() if v is not None}
        raw: dict[float, tuple[float, float] | None] = {}
        warm: dict[float, bool] = {}
        radius: dict[float, float] = {}
        for lv, klo, khi in ACI_PAIRS:
            lo, hi = out.get(klo), out.get(khi)
            warm[lv] = False
            if lo is None or hi is None or not _ok(lo, hi):
                raw[lv] = None
                if lo is not None or hi is not None:
                    self.skipped += 1
                continue
            raw[lv] = (lo, hi)
            if len(self.scores[lv]) < self.min_scores:
                continue  # warm-up: the raw pair as given
            warm[lv] = True
            q = conformal_radius(self.scores[lv], self.alpha[lv])
            radius[lv] = q
            out[klo] = lo * math.exp(-q)
            out[khi] = hi * math.exp(q)
        # Non-crossing, inside out: each outer pair is bounded by everything settled inside it (the untouched
        # inner quantiles present, then the 0.1 / 0.9 pair); a pair with nothing inside it by its own geometric
        # midpoint (raw and adjusted pairs share it: exp(-Q) * exp(Q) = 1).
        settled = [out[k] for k in _INNER_KEYS if k in out and math.isfinite(out[k])]
        for lv, klo, khi in ACI_PAIRS:
            lo_cap = min(settled) if settled else None
            hi_cap = max(settled) if settled else None
            pair = raw[lv]
            if not settled and pair is not None:
                lo_cap = hi_cap = math.sqrt(pair[0] * pair[1])
            if klo in out and lo_cap is not None:
                out[klo] = min(out[klo], lo_cap)
            if khi in out and hi_cap is not None:
                out[khi] = max(out[khi], hi_cap)
            settled += [out[k] for k in (klo, khi) if k in out and math.isfinite(out[k])]
        issued: dict[float, tuple[float, float] | None] = {}
        for lv, klo, khi in ACI_PAIRS:
            lo, hi = out.get(klo), out.get(khi)
            issued[lv] = (lo, hi) if lo is not None and hi is not None and math.isfinite(lo) and math.isfinite(hi) else None
        self.pending.append(_Record(origin_index, origin_index + self.horizon, raw, issued, warm))
        self.trace.append(
            {
                "origin_index": origin_index,
                "alpha": dict(self.alpha),
                "radius": radius,
                "n_scores": {lv: len(self.scores[lv]) for lv in ACI_LEVELS},
            }
        )
        return {k: out[k] for k in QUANTILE_KEYS if k in out} | {k: v for k, v in out.items() if k not in QUANTILE_KEYS}

    # -- diagnostics ------------------------------------------------------------

    def coverage(self, level: float, since_origin: int | None = None) -> float | None:
        """Share of revealed outcomes inside the ISSUED pair of `level` (0.8 or 0.9), optionally from origins >= since_origin."""
        hits = [h for o, h in self.hits[level] if since_origin is None or o >= since_origin]
        return sum(hits) / len(hits) if hits else None

    def state(self) -> dict[str, Any]:
        """JSON-serializable state (levels as strings '0.8' / '0.9'); from_state() restores it."""
        return {
            "horizon": self.horizon,
            "gamma": self.gamma,
            "minScores": self.min_scores,
            "alpha": {str(lv): a for lv, a in self.alpha.items()},
            "scores": {str(lv): list(s) for lv, s in self.scores.items()},
            "hits": {str(lv): [list(x) for x in h] for lv, h in self.hits.items()},
            "pending": [
                {
                    "originIndex": r.origin_index,
                    "targetIndex": r.target_index,
                    "raw": {str(lv): (list(p) if p else None) for lv, p in r.raw.items()},
                    "issued": {str(lv): (list(p) if p else None) for lv, p in r.issued.items()},
                    "warm": {str(lv): w for lv, w in r.warm.items()},
                }
                for r in self.pending
            ],
            "lastOrigin": self.last_origin,
            "revealedThrough": self.revealed_through,
            "skipped": self.skipped,
        }

    @classmethod
    def from_state(cls, state: Mapping[str, Any]) -> AciCalibrator:
        cal = cls(int(state["horizon"]), float(state["gamma"]), int(state["minScores"]))
        cal.alpha = {float(k): float(v) for k, v in state["alpha"].items()}
        cal.scores = {float(k): [float(x) for x in v] for k, v in state["scores"].items()}
        cal.hits = {float(k): [(int(o), int(h)) for o, h in v] for k, v in state["hits"].items()}

        def pair(p: Any) -> tuple[float, float] | None:
            return (float(p[0]), float(p[1])) if p else None

        cal.pending = [
            _Record(
                int(r["originIndex"]),
                int(r["targetIndex"]),
                {float(k): pair(v) for k, v in r["raw"].items()},
                {float(k): pair(v) for k, v in r["issued"].items()},
                {float(k): bool(v) for k, v in r["warm"].items()},
            )
            for r in state["pending"]
        ]
        cal.last_origin = state["lastOrigin"]
        cal.revealed_through = int(state["revealedThrough"])
        cal.skipped = int(state["skipped"])
        return cal


def summarize(calibrators: Mapping[tuple[str, int, str], AciCalibrator]) -> list[str]:
    """RESULT warning sentences from the streams {(method, horizon, window): calibrator}: per method and window, the
    bands issued WITHOUT conformal adjustment because a bound was missing, non-positive or non-finite (`skipped`,
    one per 80 % or 90 % pair and origin) and the horizons where it happened. [] when every band could be adjusted."""
    counts: dict[tuple[str, str], dict[int, int]] = {}
    for (method, h, window), cal in calibrators.items():
        if cal.skipped:
            per_h = counts.setdefault((str(method), str(window)), {})
            per_h[int(h)] = per_h.get(int(h), 0) + int(cal.skipped)
    out: list[str] = []
    for method, window in sorted(counts):
        per_h = counts[(method, window)]
        hs = ", ".join(str(h) for h in sorted(per_h))
        out.append(
            f"{method} {window}: {sum(per_h.values())} band(s) (80 % or 90 %) issued without conformal adjustment at h {hs} "
            f"- a bound missing, non-positive or non-finite, so the band is the model's own"
        )
    return out


def aci_adjust_stream(
    origin_indices: Sequence[int],
    quantile_rows: Sequence[Mapping[str, float]],
    y: Sequence[float],
    horizon: int,
    gamma: float = ACI_GAMMA,
    min_scores: int = ACI_MIN_SCORES,
) -> tuple[list[dict[str, float]], AciCalibrator]:
    """Run one stream over ascending origins: (adjusted rows in input order, the calibrator with its coverage and state).

    `y` is the whole target series by month index; at origin i only months <= i are read."""
    if len(origin_indices) != len(quantile_rows):
        raise ValueError("one quantile row per origin")
    cal = AciCalibrator(horizon, gamma, min_scores)
    return [cal.adjust(i, q, y) for i, q in zip(origin_indices, quantile_rows)], cal
