"""Loaders of the forecast hand-off folder (data/scratch/stage8/facts.md section 3) and the origin protocol.

The TS export layer (server/procurement/forecast/export.ts) writes one folder per requirement line;
Python never opens a database. This module reads exactly these files and refuses anything else:
  target_price_usd.csv  ds,y,contract,n_bars             one row per target month, ascending, contiguous
  strip.csv             origin,horizon,target_month,contract,settle_date,implied
  wasde_price.csv       origin,target_month,market_year,value,vintage,available_at,basis
  covariates.csv        name,ds,available_at,value         long form, vintage-aware
  regimes.csv           origin,regime
  manifest.json         InputManifest + { commodity, target, unit, root, horizons, minTrainMonths,
                        fixedWindowMonths, dataThrough, firstMonth, lastMonth, months, origins, gaps, notes }
  live.csv, actuals.csv the `score` inputs (load_score_inputs)
Dates: a month is 'YYYY-MM-01'; an origin is the month's last calendar day 'YYYY-MM-DD'; an instant is
'YYYY-MM-DDTHH:MM:SSZ' (whole seconds, nothing else). Numbers are plain decimals - the exponent form
JS String() gives a tiny or huge number ('1e-7') is read too, nothing else is (no 'nan', 'Infinity',
hex, spaces or thousands separators); an EMPTY cell is an absent value.
Decisions a reader must know:
  - Strict contract. A header that differs from the contract (an unknown, missing or reordered
    column), a malformed cell, an unknown covariate name / WASDE basis / regime / method, or a
    manifest that disagrees with the target file raises DataError naming the file, the line and
    the cell. The CLI turns it into a non-zero exit with the reason on stderr.
  - Gaps are refused, never interpolated. In a series of MIN_TRAIN_MONTHS (96) months or more, a
    month inside it that is missing, has an empty y or fewer than MIN_TARGET_BARS (5) bars, or a
    non-empty manifest `gaps`, raises DataError naming every such month (facts section 2.4).
  - Except below 96 months (facts section 3: 'never an error'). A series of fewer than 96 rows has no
    origin whatever its gaps, so a gap ROW (empty y, empty n_bars or fewer than 5 bars) is kept, not
    refused: it stays in the TargetSeries with y = NaN (its month in TargetSeries.gaps), the manifest's
    `gaps` may list it, and DataFolder.warnings names the gap months with the gap and valued counts.
    The short-history warning's N counts every row, gap rows included (the manifest's `months`): the
    real ICE sugar export (95 rows, 32 of them gaps) reads 'needs 96 months of history; 95 available'.
    A MISSING row is still refused there: the file holds one row per month, contiguous, and a gap is
    a row with an empty y.
  - Leakage guards at the door. A strip settle_date after its origin, a WASDE row whose
    available_at is after the origin instant, or a covariate public before its own date stamp is
    refused: it would put a value in a forecast before it existed.
  - The origin instant is the origin day at 23:59:59Z (origin_instant). A covariate value is usable
    at an origin when available_at <= that instant; the as-of value of a name is the visible row
    with the greatest ds, ties broken by the greatest available_at (the newest revision of the
    latest observation visible at the cut) - never the row published last, which may revise an
    older period.
  - Origins (facts section 2.5) are a function of the target months only, so every method sees the
    identical set: candidate origins are the month-ends of the 96th month onward (the last one is
    the live origin); origin i is scored at horizon h when month i + h is observed. The ONE
    leakage boundary helper is observed_at_origin(target_index, origin_index): a target month is
    known at an origin when it is the origin month or earlier.
  - A target series shorter than MIN_TRAIN_MONTHS is not an error: no origins, and the RESULT
    carries short_history_warning(n) ('needs 96 months of history; N available', N = the rows of the
    target file, gap rows included).
  - Completeness: every candidate origin needs its twelve strip rows and a regime row (rows for
    other origins are read and ignored); a WASDE pair may be omitted (no visible vintage).
  - Warnings, not refusals (DataFolder.warnings, for the RESULT): the gap rows of a series below 96
    months (first, with the counts), a manifest `gaps` list that differs from those rows (the file is
    read as it stands), a manifest originCount that differs from the counts computed here (the
    computed ones are used), a strip contract symbol that differs from the target file's for the same
    month, covariate rows with an empty value (dropped, counted). Unknown manifest keys are kept
    untouched.
PURE apart from reading the folder: no network, no database, no wall clock.
"""
from __future__ import annotations

import calendar
import csv
import json
import math
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

# ---------------------------------------------------------------------------
# Protocol constants (shared/procurement/forecast.ts and shared/procurement.ts; facts.md section 2)
# ---------------------------------------------------------------------------

HORIZONS = 12
MIN_TRAIN_MONTHS = 96
FIXED_WINDOW_MONTHS = 96
MIN_SCORED_ORIGINS = 24
MIN_TARGET_BARS = 5
QUANTILES: tuple[float, ...] = (0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95)
QUANTILE_KEYS: tuple[str, ...] = ("0.05", "0.1", "0.25", "0.5", "0.75", "0.9", "0.95")
FORECAST_METHOD_IDS: tuple[str, ...] = ("naive", "snaive", "futures", "wasde", "ets", "theta", "arimax", "lgbm", "chronos", "ensemble", "override", "committee")
BENCHMARK_METHODS: tuple[str, ...] = ("naive", "snaive", "futures", "wasde")
PROC_COMMODITY_IDS: tuple[str, ...] = ("corn", "feed_wheat", "milling_wheat", "soymeal", "malt", "sugar", "molasses", "ethanol")
HORIZON_BUCKETS: tuple[str, ...] = ("h1", "h1-3", "h4-6", "h7-12", "all")
TARGET = "price_usd"
UNIT = "USD/t"

TARGET_FILE = "target_price_usd.csv"
STRIP_FILE = "strip.csv"
WASDE_FILE = "wasde_price.csv"
COVARIATES_FILE = "covariates.csv"
REGIMES_FILE = "regimes.csv"
MANIFEST_FILE = "manifest.json"
LIVE_FILE = "live.csv"
ACTUALS_FILE = "actuals.csv"

HEADERS: dict[str, tuple[str, ...]] = {
    TARGET_FILE: ("ds", "y", "contract", "n_bars"),
    STRIP_FILE: ("origin", "horizon", "target_month", "contract", "settle_date", "implied"),
    WASDE_FILE: ("origin", "target_month", "market_year", "value", "vintage", "available_at", "basis"),
    COVARIATES_FILE: ("name", "ds", "available_at", "value"),
    REGIMES_FILE: ("origin", "regime"),
    LIVE_FILE: ("live_id", "method", "origin", "horizon", "target_month", "point") + tuple(f"q{k}" for k in QUANTILE_KEYS),
    ACTUALS_FILE: ("target_month", "actual"),
}

COVARIATE_NAMES: tuple[str, ...] = ("wasde_stu_us", "wasde_stu_world", "enso_oni", "curve_slope_c2c1", "rv60", "cot_mm_net_oi", "dxy_broad", "wti", "usdbrl")
WASDE_BASES: tuple[str, ...] = ("point", "range_midpoint", "prior_year", "prior_year_range_midpoint")
REGIME_LABELS: tuple[str, ...] = ("el_nino", "la_nina", "neutral", "unknown")

MANIFEST_KEYS: dict[str, tuple[type, ...]] = {
    "targetSource": (str,),
    "firstOrigin": (str, type(None)),
    "originCount": (dict,),
    "series": (list,),
    "releases": (list,),
    "modeled": (list,),
    "cleanWindowFrom": (dict,),
    "commodity": (str,),
    "target": (str,),
    "unit": (str,),
    "root": (str, type(None)),
    "horizons": (int,),
    "minTrainMonths": (int,),
    "fixedWindowMonths": (int,),
    "dataThrough": (str, type(None)),
    "firstMonth": (str, type(None)),
    "lastMonth": (str, type(None)),
    "months": (int,),
    "origins": (list,),
    "gaps": (list,),
    "notes": (list,),
}


class DataError(ValueError):
    """The hand-off folder breaks the contract of facts.md section 3 (the message names file, line and cell)."""


def horizon_bucket_of(h: int) -> str | None:
    """The scorecard bucket of a horizon (forecast.ts horizonBucketOf): h1-3, h4-6, h7-12; None outside 1..12."""
    if isinstance(h, bool) or not isinstance(h, (int, np.integer)) or h < 1:
        return None
    if h <= 3:
        return "h1-3"
    if h <= 6:
        return "h4-6"
    if h <= 12:
        return "h7-12"
    return None


def bucket_horizons(bucket: str) -> tuple[int, ...]:
    """The horizons pooled by a bucket row: h1 -> (1,), h1-3 -> (1, 2, 3), ..., all -> 1..12."""
    table = {"h1": (1,), "h1-3": (1, 2, 3), "h4-6": (4, 5, 6), "h7-12": tuple(range(7, 13)), "all": tuple(range(1, HORIZONS + 1))}
    if bucket not in table:
        raise ValueError(f"unknown horizon bucket {bucket!r}")
    return table[bucket]


def short_history_warning(n_months: int) -> str:
    """The RESULT warning of a target series below MIN_TRAIN_MONTHS (facts.md section 3)."""
    return f"needs {MIN_TRAIN_MONTHS} months of history; {n_months} available"


# ---------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------

_MONTH_RE = re.compile(r"^\d{4}-\d{2}-01$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_INSTANT_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
_NUMBER_RE = re.compile(r"^-?\d+(\.\d+)?([eE][+-]?\d+)?$")
_INT_RE = re.compile(r"^\d+$")
_MARKET_YEAR_RE = re.compile(r"^\d{4}/\d{2}$")


def is_date(s: Any) -> bool:
    """A calendar date 'YYYY-MM-DD'."""
    if not isinstance(s, str) or not _DATE_RE.match(s):
        return False
    try:
        date.fromisoformat(s)
    except ValueError:
        return False
    return True


def is_month(s: Any) -> bool:
    """A month 'YYYY-MM-01'."""
    return isinstance(s, str) and bool(_MONTH_RE.match(s)) and is_date(s)


def is_instant(s: Any) -> bool:
    """An instant 'YYYY-MM-DDTHH:MM:SSZ' (UTC, whole seconds)."""
    if not isinstance(s, str) or not _INSTANT_RE.match(s):
        return False
    try:
        datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return False
    return True


def month_add(month: str, n: int) -> str:
    """The month n months after `month` ('YYYY-MM-01'; n may be negative)."""
    y, m = int(month[:4]), int(month[5:7])
    k = y * 12 + (m - 1) + int(n)
    return f"{k // 12:04d}-{k % 12 + 1:02d}-01"


def months_between(a: str, b: str) -> int:
    """Whole months from month a to month b (b - a)."""
    return (int(b[:4]) * 12 + int(b[5:7])) - (int(a[:4]) * 12 + int(a[5:7]))


def month_end(month: str) -> str:
    """The last calendar day of a month: '2026-02-01' -> '2026-02-28' (an origin)."""
    y, m = int(month[:4]), int(month[5:7])
    return f"{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"


def month_of(day: str) -> str:
    """The month of a date: '2026-10-31' -> '2026-10-01'."""
    return f"{day[:7]}-01"


def is_month_end(day: str) -> bool:
    """A date that is the last day of its month (the shape of an origin)."""
    return is_date(day) and month_end(month_of(day)) == day


def origin_instant(origin: str) -> str:
    """The instant at which an origin's information set closes: the origin day at 23:59:59Z."""
    return f"{origin}T23:59:59Z"


def observed_at_origin(target_index: int, origin_index: int) -> bool:
    """THE leakage boundary: a target month is known at an origin when it is the origin month or earlier (index t + h <= i)."""
    return target_index <= origin_index


WINDOWS: tuple[str, ...] = ("expanding", "fixed")


def window_start(origin_index: int, window: str) -> int:
    """First month index a window may use at an origin: 0 for 'expanding' (every month <= origin), origin - 95 for 'fixed' (the last FIXED_WINDOW_MONTHS)."""
    if window == "expanding":
        return 0
    if window == "fixed":
        return max(0, origin_index - FIXED_WINDOW_MONTHS + 1)
    raise ValueError(f"unknown window {window!r} ({', '.join(WINDOWS)})")


def candidate_origins(months: Sequence[str], min_train: int = MIN_TRAIN_MONTHS) -> list[str]:
    """Every candidate origin (facts.md section 2.5): the month-end of the min_train-th month onward, ascending; the last is the live origin."""
    if len(months) < min_train:
        return []
    return [month_end(m) for m in months[min_train - 1 :]]


def scored_origins(months: Sequence[str], h: int, min_train: int = MIN_TRAIN_MONTHS) -> list[str]:
    """The candidate origins scored at horizon h: origin month + h is observed (inside the series)."""
    n = len(months)
    return [month_end(months[i]) for i in range(min_train - 1, n) if i + h <= n - 1]


def origin_counts(months: Sequence[str], horizons: int = HORIZONS, min_train: int = MIN_TRAIN_MONTHS) -> dict[int, int]:
    """Scored origins per horizon (InputManifest.originCount)."""
    n = len(months)
    first = min_train - 1
    return {h: max(0, n - h - first) if n >= min_train else 0 for h in range(1, horizons + 1)}


# ---------------------------------------------------------------------------
# CSV reading
# ---------------------------------------------------------------------------


def _read_rows(path: Path, header: tuple[str, ...]) -> list[tuple[int, dict[str, str]]]:
    """(line number, {column: cell}) for every data row; DataError on a missing file, a header that is not the contract's, or a ragged row."""
    if not path.is_file():
        raise DataError(f"{path.name}: missing from {path.parent} (facts.md section 3 lists it)")
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.reader(fh)
        try:
            head = next(reader)
        except StopIteration:
            raise DataError(f"{path.name}: empty file (no header line)") from None
        if tuple(head) != header:
            unknown = [h for h in head if h not in header]
            missing = [h for h in header if h not in head]
            detail = []
            if unknown:
                detail.append(f"unknown column(s) {', '.join(unknown)}")
            if missing:
                detail.append(f"missing column(s) {', '.join(missing)}")
            if not detail:
                detail.append("same columns in another order or repeated")
            raise DataError(f"{path.name}: header '{','.join(head)}' is not the contract's '{','.join(header)}' ({'; '.join(detail)})")
        rows: list[tuple[int, dict[str, str]]] = []
        for cells in reader:
            lineno = reader.line_num
            if not cells or cells == [""]:
                continue
            if len(cells) != len(header):
                raise DataError(f"{path.name} line {lineno}: {len(cells)} cells where the header has {len(header)}")
            rows.append((lineno, dict(zip(header, cells))))
    return rows


def _where(path: Path, lineno: int, col: str) -> str:
    return f"{path.name} line {lineno} column {col}"


def _number(cell: str, where: str, *, positive: bool = False) -> float | None:
    """A plain decimal, None for an empty cell; DataError for anything else (non-finite included)."""
    if cell == "":
        return None
    if not _NUMBER_RE.match(cell):
        raise DataError(f"{where}: {cell!r} is not a plain decimal number")
    v = float(cell)
    if not math.isfinite(v):
        raise DataError(f"{where}: {cell!r} is not finite")
    if positive and not v > 0:
        raise DataError(f"{where}: {cell!r} must be positive (a price or ratio of prices)")
    return v


def _integer(cell: str, where: str, lo: int | None = None, hi: int | None = None) -> int:
    if not _INT_RE.match(cell):
        raise DataError(f"{where}: {cell!r} is not a non-negative integer")
    v = int(cell)
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        raise DataError(f"{where}: {v} is outside {lo}..{hi}")
    return v


def _month_cell(cell: str, where: str) -> str:
    if not is_month(cell):
        raise DataError(f"{where}: {cell!r} is not a month YYYY-MM-01")
    return cell


def _origin_cell(cell: str, where: str) -> str:
    if not is_month_end(cell):
        raise DataError(f"{where}: {cell!r} is not an origin (the last calendar day of a month, YYYY-MM-DD)")
    return cell


def _date_cell(cell: str, where: str) -> str:
    if not is_date(cell):
        raise DataError(f"{where}: {cell!r} is not a date YYYY-MM-DD")
    return cell


def _instant_cell(cell: str, where: str) -> str:
    if not is_instant(cell):
        raise DataError(f"{where}: {cell!r} is not an instant YYYY-MM-DDTHH:MM:SSZ")
    return cell


# ---------------------------------------------------------------------------
# Records
# ---------------------------------------------------------------------------


@dataclass(frozen=True, eq=False)
class TargetSeries:
    """The monthly target y(M) in USD/t: contiguous months, one per row of the target file.

    From MIN_TRAIN_MONTHS months on there is no gap (load_target refuses them). Below, a gap row stays:
    its y is NaN, its n_bars the file's count (0 when empty), its month listed in `gaps` - such a
    series has no origin, so nothing ever reads a gap's y."""

    months: tuple[str, ...]
    y: np.ndarray
    contracts: tuple[str, ...]
    n_bars: tuple[int, ...]
    gaps: tuple[str, ...] = ()

    def __len__(self) -> int:
        return len(self.months)

    @property
    def first_month(self) -> str | None:
        return self.months[0] if self.months else None

    @property
    def last_month(self) -> str | None:
        return self.months[-1] if self.months else None

    def index_of(self, day: str) -> int:
        """Index of the month of `day` ('YYYY-MM-01' or an origin date); DataError when outside the series."""
        m = month_of(day)
        if not self.months:
            raise DataError(f"{day}: the target series is empty")
        i = months_between(self.months[0], m)
        if i < 0 or i >= len(self.months):
            raise DataError(f"{day}: outside the target series {self.months[0]} .. {self.months[-1]}")
        return i

    def value(self, month: str) -> float:
        return float(self.y[self.index_of(month)])

    def series(self) -> pd.Series:
        """y as a pandas Series on a month-start DatetimeIndex (freq 'MS'), for statsmodels."""
        idx = pd.DatetimeIndex(pd.to_datetime(list(self.months)), freq="MS" if self.months else None)
        return pd.Series(np.array(self.y, dtype=float), index=idx, name="y")


@dataclass(frozen=True)
class StripPoint:
    """One strip.csv row: the last close on or before the origin of the contract covering the target month (implied None when it had no bar)."""

    origin: str
    horizon: int
    target_month: str
    contract: str
    settle_date: str | None
    implied: float | None


@dataclass(frozen=True)
class WasdePoint:
    """One wasde_price.csv row: the season-average farm price (USD/t) the WASDE benchmark uses at (origin, target month)."""

    origin: str
    target_month: str
    market_year: str
    value: float
    vintage: str
    available_at: str
    basis: str


@dataclass(frozen=True)
class LiveRow:
    """One live.csv row (an immutable live vintage to score); absent quantiles are absent keys."""

    live_id: int
    method: str
    origin: str
    horizon: int
    target_month: str
    point: float | None
    quantiles: dict[str, float]


class Covariates:
    """The long covariate table with the vintage-aware as-of lookup."""

    def __init__(self, rows: Iterable[tuple[str, str, str, float]] = ()) -> None:
        by_name: dict[str, list[tuple[str, str, float]]] = {}
        for name, ds, avail, value in rows:
            by_name.setdefault(name, []).append((avail, ds, float(value)))
        self._by_name: dict[str, list[tuple[str, str, float]]] = {n: sorted(v) for n, v in sorted(by_name.items())}

    @property
    def names(self) -> tuple[str, ...]:
        """The covariate names present (absent sources are simply missing)."""
        return tuple(self._by_name)

    def __len__(self) -> int:
        return sum(len(v) for v in self._by_name.values())

    def frame(self) -> pd.DataFrame:
        """Every row: name, ds, available_at, value (sorted by name, available_at, ds)."""
        recs = [(n, ds, a, v) for n, rows in self._by_name.items() for a, ds, v in rows]
        return pd.DataFrame(recs, columns=["name", "ds", "available_at", "value"])

    def visible(self, origin: str) -> pd.DataFrame:
        """The rows usable at an origin: available_at <= the origin instant."""
        cut = origin_instant(origin)
        f = self.frame()
        return f[f["available_at"] <= cut].reset_index(drop=True)

    def asof_frame(self, origins: Sequence[str], names: Sequence[str] | None = None) -> pd.DataFrame:
        """One row per origin (index = the origins as given), one column per name: the as-of value (NaN when nothing is visible).

        As-of = among rows with available_at <= origin_instant(origin), the greatest ds, ties broken by
        the greatest available_at."""
        cols = list(self.names if names is None else names)
        out = pd.DataFrame(np.nan, index=pd.Index(list(origins), name="origin"), columns=cols, dtype=float)
        if not len(origins):
            return out
        cuts = [origin_instant(o) for o in origins]
        order = sorted(range(len(cuts)), key=lambda k: cuts[k])
        for name in cols:
            rows = self._by_name.get(name)
            if not rows:
                continue
            values = np.full(len(cuts), np.nan)
            p = 0
            best: tuple[str, str] | None = None
            best_v = math.nan
            for k in order:
                cut = cuts[k]
                while p < len(rows) and rows[p][0] <= cut:
                    avail, ds, v = rows[p]
                    key = (ds, avail)
                    if best is None or key > best:
                        best, best_v = key, v
                    p += 1
                values[k] = best_v
            out[name] = values
        return out

    def asof(self, origin: str, names: Sequence[str] | None = None) -> dict[str, float | None]:
        """The as-of covariate row at one origin: {name: value or None}."""
        row = self.asof_frame([origin], names).iloc[0]
        return {k: (None if math.isnan(v) else float(v)) for k, v in row.items()}

    def panel(self, months: Sequence[str], names: Sequence[str] | None = None) -> pd.DataFrame:
        """Point-in-time panel: the as-of row at EACH month's own end (index = the months), so a training row never sees a later vintage."""
        f = self.asof_frame([month_end(m) for m in months], names)
        f.index = pd.Index(list(months), name="month")
        return f


@dataclass
class DataFolder:
    """A loaded and cross-checked hand-off folder."""

    path: Path
    manifest: dict[str, Any]
    target: TargetSeries
    strip: dict[tuple[str, int], StripPoint]
    wasde: dict[tuple[str, str], WasdePoint]
    covariates: Covariates
    regimes: dict[str, str]
    warnings: list[str] = field(default_factory=list)

    @property
    def commodity(self) -> str:
        return str(self.manifest["commodity"])

    @property
    def origins(self) -> list[str]:
        """Every candidate origin, ascending (identical for every method)."""
        return candidate_origins(self.target.months)

    def origins_for(self, h: int) -> list[str]:
        """The candidate origins scored at horizon h."""
        return scored_origins(self.target.months, h)

    @property
    def live_origin(self) -> str | None:
        """The month-end of the last target month (the only origin `forecast` accepts)."""
        return month_end(self.target.months[-1]) if len(self.target) else None

    def origin_index(self, origin: str) -> int:
        return self.target.index_of(origin)

    @property
    def history_warning(self) -> str | None:
        """short_history_warning when the series is below MIN_TRAIN_MONTHS, else None (N = the target file's rows, gap rows included)."""
        return short_history_warning(len(self.target)) if len(self.target) < MIN_TRAIN_MONTHS else None


# ---------------------------------------------------------------------------
# File loaders
# ---------------------------------------------------------------------------


def _load_target(path: Path) -> tuple[TargetSeries, list[tuple[str, str]]]:
    """(the series, its gap rows as (month, reason)) - load_target's work; load_folder also words the gap warning from the reasons."""
    rows = _read_rows(path, HEADERS[TARGET_FILE])
    months: list[str] = []
    ys: list[float] = []
    contracts: list[str] = []
    bars: list[int] = []
    gaps: list[tuple[str, str]] = []  # every gap month with its reason, missing rows included
    missing: list[str] = []
    prev: str | None = None
    for lineno, r in rows:
        ds = _month_cell(r["ds"], _where(path, lineno, "ds"))
        if prev is not None:
            if ds <= prev:
                raise DataError(f"{_where(path, lineno, 'ds')}: {ds} after {prev} - the months must ascend without repeats")
            m = month_add(prev, 1)
            while m < ds:
                gaps.append((m, "no row"))
                missing.append(m)
                m = month_add(m, 1)
        prev = ds
        y = _number(r["y"], _where(path, lineno, "y"), positive=True)
        nb = None if r["n_bars"] == "" else _integer(r["n_bars"], _where(path, lineno, "n_bars"))
        reasons = []
        if y is None:
            reasons.append("empty y")
        if nb is None:
            reasons.append("empty n_bars")
        elif nb < MIN_TARGET_BARS:
            reasons.append(f"{nb} bars < {MIN_TARGET_BARS}")
        if reasons:
            # A gap row: below the floor its y is not a target (NaN), whatever the cell holds.
            gaps.append((ds, ", ".join(reasons)))
            months.append(ds)
            ys.append(math.nan)
            contracts.append(r["contract"])
            bars.append(0 if nb is None else nb)
            continue
        if r["contract"] == "":
            raise DataError(f"{_where(path, lineno, 'contract')}: empty - every target month names its covering contract")
        months.append(ds)
        ys.append(float(y))  # type: ignore[arg-type]
        contracts.append(r["contract"])
        bars.append(int(nb))  # type: ignore[arg-type]
    span = len(months) + len(missing)  # calendar months from the first row to the last
    if gaps and span >= MIN_TRAIN_MONTHS:
        raise DataError(
            f"{path.name}: the target series has {len(gaps)} gap month(s): {'; '.join(f'{m} ({why})' for m, why in gaps)}. "
            f"A gap is refused, never interpolated (a month needs {MIN_TARGET_BARS} bars of its covering contract)."
        )
    if missing:
        raise DataError(
            f"{path.name}: no row for {len(missing)} month(s) inside the series: {', '.join(missing)}. The file holds one row per month "
            f"from its first to its last, contiguous (facts.md section 3); a gap is a row with an empty y, never a missing row."
        )
    y_arr = np.array(ys, dtype=float)
    y_arr.setflags(write=False)
    gap_months = tuple(m for m, _ in gaps)
    return TargetSeries(tuple(months), y_arr, tuple(contracts), tuple(bars), gap_months), gaps


def load_target(path: Path | str) -> TargetSeries:
    """target_price_usd.csv: ascending contiguous months with y > 0, a contract and n_bars >= MIN_TARGET_BARS.

    From MIN_TRAIN_MONTHS months on, DataError naming every gap month (a missing row, an empty y or
    n_bars, fewer than MIN_TARGET_BARS bars). Below, the series has no origin: gap rows are kept with
    y NaN and listed in TargetSeries.gaps (a missing row is still refused - the file is contiguous)."""
    return _load_target(Path(path))[0]


def _short_gap_warning(target: TargetSeries, gaps: Sequence[tuple[str, str]]) -> str:
    """The RESULT warning of a series below MIN_TRAIN_MONTHS that holds gap rows: the counts and the months, grouped by reason."""
    by_reason: dict[str, list[str]] = {}
    for month, why in gaps:
        by_reason.setdefault(why, []).append(month)
    listed = "; ".join(f"{why}: {', '.join(months)}" for why, months in by_reason.items())
    n = len(target)
    return (
        f"{TARGET_FILE}: {len(gaps)} gap month(s) in a series of {n} months ({n - len(gaps)} with a value) - {listed}. "
        f"Kept as gaps, never interpolated: the series is shorter than {MIN_TRAIN_MONTHS} months, so no origin uses them; "
        f"from {MIN_TRAIN_MONTHS} months on a gap is refused (a month needs {MIN_TARGET_BARS} bars of its covering contract)."
    )


def load_strip(path: Path | str) -> dict[tuple[str, int], StripPoint]:
    """strip.csv keyed by (origin, horizon); refuses a target month that is not origin month + h and a settle_date after the origin."""
    path = Path(path)
    out: dict[tuple[str, int], StripPoint] = {}
    for lineno, r in _read_rows(path, HEADERS[STRIP_FILE]):
        origin = _origin_cell(r["origin"], _where(path, lineno, "origin"))
        h = _integer(r["horizon"], _where(path, lineno, "horizon"), 1, HORIZONS)
        tm = _month_cell(r["target_month"], _where(path, lineno, "target_month"))
        if tm != month_add(month_of(origin), h):
            raise DataError(f"{_where(path, lineno, 'target_month')}: {tm} is not origin month + {h} ({month_add(month_of(origin), h)})")
        settle = None if r["settle_date"] == "" else _date_cell(r["settle_date"], _where(path, lineno, "settle_date"))
        implied = _number(r["implied"], _where(path, lineno, "implied"), positive=True)
        if settle is not None and settle > origin:
            raise DataError(f"{_where(path, lineno, 'settle_date')}: {settle} is after the origin {origin} (a close the origin could not see)")
        if implied is not None and settle is None:
            raise DataError(f"{_where(path, lineno, 'settle_date')}: empty while implied is {implied} (the close must carry its date)")
        if r["contract"] == "":
            raise DataError(f"{_where(path, lineno, 'contract')}: empty - every strip row names the covering contract")
        key = (origin, h)
        if key in out:
            raise DataError(f"{path.name} line {lineno}: a second row for origin {origin} horizon {h}")
        out[key] = StripPoint(origin, h, tm, r["contract"], settle, implied)
    return out


def load_wasde_price(path: Path | str) -> dict[tuple[str, str], WasdePoint]:
    """wasde_price.csv keyed by (origin, target_month); refuses a vintage published after the origin instant and an unknown basis."""
    path = Path(path)
    out: dict[tuple[str, str], WasdePoint] = {}
    for lineno, r in _read_rows(path, HEADERS[WASDE_FILE]):
        origin = _origin_cell(r["origin"], _where(path, lineno, "origin"))
        tm = _month_cell(r["target_month"], _where(path, lineno, "target_month"))
        k = months_between(month_of(origin), tm)
        if not 1 <= k <= HORIZONS:
            raise DataError(f"{_where(path, lineno, 'target_month')}: {tm} is {k} month(s) after the origin month (1..{HORIZONS} expected)")
        my = r["market_year"]
        if not _MARKET_YEAR_RE.match(my):
            raise DataError(f"{_where(path, lineno, 'market_year')}: {my!r} is not a marketing year like 2026/27")
        value = _number(r["value"], _where(path, lineno, "value"), positive=True)
        if value is None:
            raise DataError(f"{_where(path, lineno, 'value')}: empty - a pair without a visible vintage is omitted, never written empty")
        if r["vintage"] == "":
            raise DataError(f"{_where(path, lineno, 'vintage')}: empty")
        avail = _instant_cell(r["available_at"], _where(path, lineno, "available_at"))
        if avail > origin_instant(origin):
            raise DataError(f"{_where(path, lineno, 'available_at')}: {avail} is after the origin instant {origin_instant(origin)} (a vintage the origin could not see)")
        basis = r["basis"]
        if basis not in WASDE_BASES:
            raise DataError(f"{_where(path, lineno, 'basis')}: {basis!r} is not one of {', '.join(WASDE_BASES)}")
        key = (origin, tm)
        if key in out:
            raise DataError(f"{path.name} line {lineno}: a second row for origin {origin} target month {tm}")
        out[key] = WasdePoint(origin, tm, my, float(value), r["vintage"], avail, basis)
    return out


def load_covariates(path: Path | str) -> tuple[Covariates, list[str]]:
    """covariates.csv as Covariates plus warnings (rows with an empty value are dropped and counted). Refuses an unknown name and a value public before its own date."""
    path = Path(path)
    rows: list[tuple[str, str, str, float]] = []
    empty: dict[str, int] = {}
    seen: set[tuple[str, str, str]] = set()
    for lineno, r in _read_rows(path, HEADERS[COVARIATES_FILE]):
        name = r["name"]
        if name not in COVARIATE_NAMES:
            raise DataError(f"{_where(path, lineno, 'name')}: unknown covariate {name!r} (facts.md section 3 names {', '.join(COVARIATE_NAMES)})")
        ds = _date_cell(r["ds"], _where(path, lineno, "ds"))
        avail = _instant_cell(r["available_at"], _where(path, lineno, "available_at"))
        if avail < f"{ds}T00:00:00Z":
            raise DataError(f"{_where(path, lineno, 'available_at')}: {avail} is before the value's own date {ds}")
        key = (name, ds, avail)
        if key in seen:
            raise DataError(f"{path.name} line {lineno}: a second row for {name} {ds} available {avail}")
        seen.add(key)
        value = _number(r["value"], _where(path, lineno, "value"))
        if value is None:
            empty[name] = empty.get(name, 0) + 1
            continue
        rows.append((name, ds, avail, value))
    warnings = [f"covariates.csv: {n} row(s) of {name} with an empty value dropped" for name, n in sorted(empty.items())]
    return Covariates(rows), warnings


def load_regimes(path: Path | str) -> dict[str, str]:
    """regimes.csv: origin -> el_nino | la_nina | neutral | unknown."""
    path = Path(path)
    out: dict[str, str] = {}
    for lineno, r in _read_rows(path, HEADERS[REGIMES_FILE]):
        origin = _origin_cell(r["origin"], _where(path, lineno, "origin"))
        regime = r["regime"]
        if regime not in REGIME_LABELS:
            raise DataError(f"{_where(path, lineno, 'regime')}: {regime!r} is not one of {', '.join(REGIME_LABELS)}")
        if origin in out:
            raise DataError(f"{path.name} line {lineno}: a second row for origin {origin}")
        out[origin] = regime
    return out


def load_manifest(path: Path | str) -> dict[str, Any]:
    """manifest.json with every key of facts.md section 3 and the right JSON types (extra keys are kept)."""
    path = Path(path)
    if not path.is_file():
        raise DataError(f"{path.name}: missing from {path.parent} (facts.md section 3 lists it)")
    try:
        m = json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as err:
        raise DataError(f"{path.name}: not JSON ({err})") from None
    if not isinstance(m, dict):
        raise DataError(f"{path.name}: the top level must be an object")
    for key, types in MANIFEST_KEYS.items():
        if key not in m:
            raise DataError(f"{path.name}: missing key {key!r}")
        v = m[key]
        if isinstance(v, bool) or not isinstance(v, types):
            raise DataError(f"{path.name}: {key!r} is {type(v).__name__}, expected {' or '.join(t.__name__ for t in types)}")
    return m


def _check_manifest(m: dict[str, Any], target: TargetSeries) -> list[str]:
    """Cross-check the manifest against the protocol and the target file; DataError on a disagreement that would change a forecast."""
    name = MANIFEST_FILE
    if m["target"] != TARGET:
        raise DataError(f"{name}: target {m['target']!r} - only {TARGET!r} is forecast (facts.md section 2.2)")
    if m["unit"] != UNIT:
        raise DataError(f"{name}: unit {m['unit']!r}, expected {UNIT!r}")
    if m["commodity"] not in PROC_COMMODITY_IDS:
        raise DataError(f"{name}: commodity {m['commodity']!r} is not a ProcCommodityId ({', '.join(PROC_COMMODITY_IDS)})")
    for key, want in (("horizons", HORIZONS), ("minTrainMonths", MIN_TRAIN_MONTHS), ("fixedWindowMonths", FIXED_WINDOW_MONTHS)):
        if m[key] != want:
            raise DataError(f"{name}: {key} is {m[key]}, the protocol fixes {want}")
    short = len(target) < MIN_TRAIN_MONTHS  # no origin whatever the gaps: listed gaps are named, not refused
    if m["gaps"] and not short:
        raise DataError(f"{name}: the export lists {len(m['gaps'])} gap month(s): {', '.join(map(str, m['gaps']))}. A gap is refused, never interpolated.")
    if m["months"] != len(target):
        raise DataError(f"{name}: months is {m['months']} but {TARGET_FILE} holds {len(target)}")
    if m["firstMonth"] != target.first_month or m["lastMonth"] != target.last_month:
        raise DataError(f"{name}: firstMonth/lastMonth {m['firstMonth']} .. {m['lastMonth']} disagree with {TARGET_FILE} ({target.first_month} .. {target.last_month})")
    origins = candidate_origins(target.months)
    if list(m["origins"]) != origins:
        theirs = list(m["origins"])
        diff = next((k for k in range(max(len(theirs), len(origins))) if k >= len(theirs) or k >= len(origins) or theirs[k] != origins[k]), None)
        raise DataError(
            f"{name}: origins ({len(theirs)}) disagree with the candidate origins of facts.md section 2.5 computed from {TARGET_FILE} "
            f"({len(origins)}: the month-ends of month {MIN_TRAIN_MONTHS} onward); first difference at position {diff}: "
            f"{theirs[diff] if diff is not None and diff < len(theirs) else '-'} vs {origins[diff] if diff is not None and diff < len(origins) else '-'}"
        )
    if m["firstOrigin"] != (origins[0] if origins else None):
        raise DataError(f"{name}: firstOrigin {m['firstOrigin']} but the first candidate origin is {origins[0] if origins else None}")
    warnings: list[str] = []
    if short:
        listed = sorted(str(g) for g in m["gaps"])
        if listed != list(target.gaps):
            warnings.append(
                f"{name}: gaps lists {len(listed)} month(s) ({', '.join(listed) or 'none'}) where {TARGET_FILE} holds "
                f"{len(target.gaps)} gap row(s) ({', '.join(target.gaps) or 'none'}); the target file is read as it stands"
            )
    counts = origin_counts(target.months)
    theirs_counts = {str(k): v for k, v in m["originCount"].items()}
    if theirs_counts != {str(k): v for k, v in counts.items()}:
        warnings.append(f"manifest.originCount {theirs_counts} differs from the scored origins per horizon computed from the target {counts}; the computed counts are used")
    return warnings


def load_folder(folder: Path | str) -> DataFolder:
    """Load and cross-check a hand-off folder (the six files of facts.md section 3); DataError on any breach.

    A series below MIN_TRAIN_MONTHS loads with no origin whatever its gap rows; its warnings name them."""
    folder = Path(folder)
    if not folder.is_dir():
        raise DataError(f"{folder}: not a folder")
    manifest = load_manifest(folder / MANIFEST_FILE)
    target, gaps = _load_target(folder / TARGET_FILE)
    warnings = _check_manifest(manifest, target)
    if gaps:  # only a series below MIN_TRAIN_MONTHS gets here with gap rows
        warnings.insert(0, _short_gap_warning(target, gaps))
    strip = load_strip(folder / STRIP_FILE)
    wasde = load_wasde_price(folder / WASDE_FILE)
    covariates, cov_warnings = load_covariates(folder / COVARIATES_FILE)
    warnings += cov_warnings
    regimes = load_regimes(folder / REGIMES_FILE)
    origins = candidate_origins(target.months)
    missing_strip = [(o, h) for o in origins for h in range(1, HORIZONS + 1) if (o, h) not in strip]
    if missing_strip:
        shown = ", ".join(f"{o} h{h}" for o, h in missing_strip[:5])
        raise DataError(f"{STRIP_FILE}: {len(missing_strip)} (origin, horizon) row(s) missing for the candidate origins (every origin x h = 1..{HORIZONS} is required): {shown}{' ...' if len(missing_strip) > 5 else ''}")
    for o in origins:
        i = target.index_of(o)
        for h in range(1, HORIZONS + 1):
            p = strip[(o, h)]
            j = i + h
            if j < len(target) and p.contract != target.contracts[j]:
                warnings.append(f"{STRIP_FILE}: origin {o} h{h} names contract {p.contract} where {TARGET_FILE} has {target.contracts[j]} for {p.target_month}")
    missing_regimes = [o for o in origins if o not in regimes]
    if missing_regimes:
        raise DataError(f"{REGIMES_FILE}: {len(missing_regimes)} candidate origin(s) without a regime row: {', '.join(missing_regimes[:5])}{' ...' if len(missing_regimes) > 5 else ''}")
    return DataFolder(folder, manifest, target, strip, wasde, covariates, regimes, warnings)


def load_live(path: Path | str) -> list[LiveRow]:
    """live.csv: one row per live vintage to score (method a FORECAST_METHOD_IDS id, target month = origin month + horizon)."""
    path = Path(path)
    out: list[LiveRow] = []
    ids: set[int] = set()
    for lineno, r in _read_rows(path, HEADERS[LIVE_FILE]):
        live_id = _integer(r["live_id"], _where(path, lineno, "live_id"), 1)
        if live_id in ids:
            raise DataError(f"{_where(path, lineno, 'live_id')}: {live_id} repeated")
        ids.add(live_id)
        method = r["method"]
        if method not in FORECAST_METHOD_IDS:
            raise DataError(f"{_where(path, lineno, 'method')}: unknown method {method!r}")
        origin = _origin_cell(r["origin"], _where(path, lineno, "origin"))
        h = _integer(r["horizon"], _where(path, lineno, "horizon"), 1, HORIZONS)
        tm = _month_cell(r["target_month"], _where(path, lineno, "target_month"))
        if tm != month_add(month_of(origin), h):
            raise DataError(f"{_where(path, lineno, 'target_month')}: {tm} is not origin month + {h}")
        point = _number(r["point"], _where(path, lineno, "point"))
        q: dict[str, float] = {}
        for k in QUANTILE_KEYS:
            v = _number(r[f"q{k}"], _where(path, lineno, f"q{k}"))
            if v is not None:
                q[k] = v
        out.append(LiveRow(live_id, method, origin, h, tm, point, q))
    return out


def load_actuals(path: Path | str) -> dict[str, float]:
    """actuals.csv: target month -> actual (USD/t); an empty actual is absent."""
    path = Path(path)
    out: dict[str, float] = {}
    for lineno, r in _read_rows(path, HEADERS[ACTUALS_FILE]):
        tm = _month_cell(r["target_month"], _where(path, lineno, "target_month"))
        if tm in out:
            raise DataError(f"{path.name} line {lineno}: a second row for {tm}")
        v = _number(r["actual"], _where(path, lineno, "actual"), positive=True)
        if v is not None:
            out[tm] = v
    return out


def load_score_inputs(folder: Path | str) -> tuple[list[LiveRow], dict[str, float]]:
    """The two `score` inputs of a folder: (live rows, actuals by target month)."""
    folder = Path(folder)
    return load_live(folder / LIVE_FILE), load_actuals(folder / ACTUALS_FILE)


def quantile_row(values: Mapping[str, float] | Sequence[float]) -> dict[str, float]:
    """A quantile row keyed by QUANTILE_KEYS from a mapping (any order) or a sequence of seven values in tau order."""
    if isinstance(values, Mapping):
        return {k: float(values[k]) for k in QUANTILE_KEYS if k in values}
    vals = list(values)
    if len(vals) != len(QUANTILE_KEYS):
        raise ValueError(f"quantile_row: {len(vals)} values for {len(QUANTILE_KEYS)} taus")
    return {k: float(v) for k, v in zip(QUANTILE_KEYS, vals)}
