"""data.py and synth.py: the hand-off contract of facts.md section 3 read strictly (headers, gaps, the
leakage guards at the door, the manifest cross-checks), the vintage-aware as-of rule, the origin
protocol of section 2.5, the score inputs, the synthetic folder itself and the constants' drift
against the TS source."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

import synth
from procurement import data as D

# The header lines of facts.md section 3, written out here independently of data.HEADERS.
CONTRACT_HEADERS = {
    "target_price_usd.csv": "ds,y,contract,n_bars",
    "strip.csv": "origin,horizon,target_month,contract,settle_date,implied",
    "wasde_price.csv": "origin,target_month,market_year,value,vintage,available_at,basis",
    "covariates.csv": "name,ds,available_at,value",
    "regimes.csv": "origin,regime",
    "live.csv": "live_id,method,origin,horizon,target_month,point,q0.05,q0.1,q0.25,q0.5,q0.75,q0.9,q0.95",
    "actuals.csv": "target_month,actual",
}


def copy_folder(src: Path, dst: Path) -> Path:
    shutil.copytree(src, dst)
    return dst


def edit(folder: Path, name: str, fn) -> None:
    path = folder / name
    lines = path.read_text(encoding="utf-8").split("\n")
    path.write_text("\n".join(fn(lines)), encoding="utf-8", newline="\n")


def set_manifest(folder: Path, **changes) -> None:
    path = folder / "manifest.json"
    m = json.loads(path.read_text(encoding="utf-8"))
    m.update(changes)
    path.write_text(json.dumps(m, indent=2) + "\n", encoding="utf-8", newline="\n")


# ---------------------------------------------------------------------------
# The synthetic folder
# ---------------------------------------------------------------------------


def test_the_synthetic_folder_follows_the_contract(synth_dir):
    for name, header in CONTRACT_HEADERS.items():
        text = (synth_dir / name).read_bytes().decode("utf-8")
        assert text.split("\n", 1)[0] == header, name
        assert "\r" not in text and text.endswith("\n")
        assert ",".join(D.HEADERS[name]) == header
    f = D.load_folder(synth_dir)
    assert len(f.target) == 240 and f.target.first_month == "2006-11-01" and f.target.last_month == "2026-10-01"
    assert len(f.origins) == 240 - 95 and f.origins[0] == "2014-10-31" and f.live_origin == "2026-10-31" == f.origins[-1]
    assert len(f.strip) == len(f.origins) * 12
    assert set(f.regimes) == set(f.origins)
    assert f.warnings == []
    assert f.commodity == "corn" and f.history_warning is None
    assert min(f.target.n_bars) >= D.MIN_TARGET_BARS
    assert set(f.covariates.names) == set(D.COVARIATE_NAMES) - {"usdbrl"}


def test_numbers_are_plain_decimals_and_only_the_strip_has_empty_cells(synth_dir):
    for name in CONTRACT_HEADERS:
        for line in (synth_dir / name).read_text(encoding="utf-8").splitlines()[1:]:
            for cell in line.split(","):
                if re.match(r"^-?\d", cell) and not re.match(r"^\d{4}[-/]\d{2}", cell):  # not a date or a marketing year
                    assert re.match(r"^-?\d+(\.\d+)?$", cell), (name, cell)
    for name in ("target_price_usd.csv", "wasde_price.csv", "covariates.csv", "regimes.csv"):
        for line in (synth_dir / name).read_text(encoding="utf-8").splitlines()[1:]:
            assert "" not in line.split(","), (name, line)


def test_synth_plants_the_fill_cases(synth_dir):
    f = D.load_folder(synth_dir)
    empties = [(p.origin, p.horizon) for p in f.strip.values() if p.implied is None]
    assert empties and all(h in synth.STRIP_GAP_HORIZONS for _, h in empties)
    assert all(f.strip[k].settle_date is None for k in empties)
    first_gap = min(empties)
    assert first_gap[0] in f.origins_for(12)  # scored: the fill reaches the scores
    with_wasde = {o for o, _ in f.wasde}
    assert [o for o in f.origins if o not in with_wasde] == f.origins[: synth.WASDE_OMITTED_ORIGINS]
    bases = {p.basis for p in f.wasde.values()}
    assert bases == set(D.WASDE_BASES)
    for p in f.wasde.values():
        assert p.available_at <= D.origin_instant(p.origin)
        if p.basis.endswith("range_midpoint"):
            assert 481 <= int(p.vintage) <= 587


def test_synth_is_deterministic_and_the_seed_matters(tmp_path):
    a = synth.write_synth(tmp_path / "a", months=120, seed=3)
    b = synth.write_synth(tmp_path / "b", months=120, seed=3)
    c = synth.write_synth(tmp_path / "c", months=120, seed=4)
    assert a["files"] == b["files"] == sorted(list(CONTRACT_HEADERS) + ["manifest.json"])
    for name in a["files"]:
        assert (tmp_path / "a" / name).read_bytes() == (tmp_path / "b" / name).read_bytes(), name
    assert (tmp_path / "a" / "target_price_usd.csv").read_bytes() != (tmp_path / "c" / "target_price_usd.csv").read_bytes()


def test_synth_planted_covariate_leads_the_price(tmp_path):
    # default profile: the level of month t+1 responds to the stocks-to-use visible at month t's end
    folder = tmp_path / "default"
    synth.write_synth(folder, months=240, seed=11)
    f = D.load_folder(folder)
    stu = f.covariates.panel(f.target.months, ["wasde_stu_us"])["wasde_stu_us"].to_numpy()
    dly = np.diff(np.log(f.target.y))
    assert np.corrcoef(np.diff(stu)[:-1], dly[1:])[0, 1] < -0.3
    # random_walk profile: the change of month t+1 responds to the stocks-to-use visible at month t's end ...
    rw = tmp_path / "rw"
    synth.write_synth(rw, months=240, seed=11, profile="random_walk")
    g = D.load_folder(rw)
    stu = g.covariates.panel(g.target.months, ["wasde_stu_us"])["wasde_stu_us"].to_numpy()
    dly = np.diff(np.log(g.target.y))
    assert np.corrcoef(stu[:-1], dly)[0, 1] < -0.5
    # ... and the price's own past predicts nothing: no autocorrelation, no seasonality in the changes
    for lag in (1, 2, 12):
        assert abs(np.corrcoef(dly[:-lag], dly[lag:])[0, 1]) < 0.15, lag
    by_month = [dly[k::12].mean() for k in range(12)]
    assert max(by_month) - min(by_month) < 4 * 0.05 / np.sqrt(20)


def test_synth_cli_writes_a_loadable_folder(tmp_path):
    out = tmp_path / "cli"
    script = Path(synth.__file__)
    r = subprocess.run([sys.executable, str(script), str(out), "--months", "100", "--seed", "3"], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    summary = json.loads(r.stdout)
    assert summary["months"] == 100 and summary["seed"] == 3
    f = D.load_folder(out)
    assert len(f.origins) == 5


# ---------------------------------------------------------------------------
# Strict reading: headers and gaps
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("header", "words"),
    [
        ("ds,y,contract,n_bars,extra", "unknown column(s) extra"),
        ("ds,y,contract", "missing column(s) n_bars"),
        ("y,ds,contract,n_bars", "another order"),
    ],
)
def test_a_header_that_is_not_the_contracts_is_refused(synth_dir, tmp_path, header, words):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "target_price_usd.csv", lambda ls: [header] + ls[1:])
    with pytest.raises(D.DataError, match=re.escape(words)):
        D.load_folder(folder)


def test_a_missing_month_is_a_gap_named_by_month(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "target_price_usd.csv", lambda ls: [l for l in ls if not l.startswith(("2012-03-01", "2012-04-01"))])
    with pytest.raises(D.DataError) as err:
        D.load_target(folder / "target_price_usd.csv")
    msg = str(err.value)
    assert "2 gap month(s)" in msg and "2012-03-01 (no row)" in msg and "2012-04-01 (no row)" in msg and "never interpolated" in msg


def test_an_empty_y_or_too_few_bars_is_a_gap(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")

    def damage(ls):
        out = []
        for l in ls:
            cells = l.split(",")
            if cells[0] == "2015-06-01":
                cells[1] = ""
            if cells[0] == "2018-02-01":
                cells[3] = "4"
            out.append(",".join(cells))
        return out

    edit(folder, "target_price_usd.csv", damage)
    with pytest.raises(D.DataError) as err:
        D.load_target(folder / "target_price_usd.csv")
    assert "2015-06-01 (empty y)" in str(err.value) and "2018-02-01 (4 bars < 5)" in str(err.value)


def test_five_bars_is_enough(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "target_price_usd.csv", lambda ls: [re.sub(r",\d+$", ",5", l) if l.startswith("2018-02-01") else l for l in ls])
    assert D.load_target(folder / "target_price_usd.csv").n_bars[D.months_between("2006-11-01", "2018-02-01")] == 5


def test_manifest_gaps_are_refused(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    set_manifest(folder, gaps=["2013-05-01"])
    with pytest.raises(D.DataError, match="2013-05-01"):
        D.load_folder(folder)


@pytest.mark.parametrize(
    ("cell", "words"),
    [("1.2.3", "plain decimal"), ("nan", "plain decimal"), ("Infinity", "plain decimal"), ("0x10", "plain decimal"), (" 180", "plain decimal"), ("-5", "positive"), ("0", "positive"), ("1,5", "cells")],
)
def test_a_malformed_number_is_refused(synth_dir, tmp_path, cell, words):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "target_price_usd.csv", lambda ls: [l if not l.startswith("2010-01-01") else f"2010-01-01,{cell},ZCH10,20" for l in ls])
    with pytest.raises(D.DataError, match=words):
        D.load_target(folder / "target_price_usd.csv")


def test_the_js_exponent_form_of_a_number_is_read(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "covariates.csv", lambda ls: [l for l in ls if l] + ["curve_slope_c2c1,2026-11-30,2026-11-30T23:59:59Z,1e-7", ""])
    cov, _ = D.load_covariates(folder / "covariates.csv")
    assert cov.asof("2026-11-30")["curve_slope_c2c1"] == 1e-7


# ---------------------------------------------------------------------------
# Leakage guards and vocabularies
# ---------------------------------------------------------------------------


def test_a_strip_close_after_its_origin_is_refused(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "strip.csv", lambda ls: [ls[0], ls[1].replace(",2014-10-31,", ",2014-11-03,")] + ls[2:])
    with pytest.raises(D.DataError, match="after the origin"):
        D.load_strip(folder / "strip.csv")


def test_a_wasde_vintage_after_the_origin_instant_is_refused_and_the_instant_itself_is_not(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    first = (folder / "wasde_price.csv").read_text(encoding="utf-8").splitlines()[1].split(",")
    origin = first[0]

    def at(stamp):
        def fn(ls):
            cells = ls[1].split(",")
            cells[5] = stamp
            return [ls[0], ",".join(cells)] + ls[2:]

        return fn

    edit(folder, "wasde_price.csv", at(f"{origin}T23:59:59Z"))
    assert D.load_wasde_price(folder / "wasde_price.csv")[(origin, first[1])].available_at == f"{origin}T23:59:59Z"
    nxt = D.month_add(D.month_of(origin), 1)
    edit(folder, "wasde_price.csv", at(f"{nxt}T00:00:00Z"))
    with pytest.raises(D.DataError, match="could not see"):
        D.load_wasde_price(folder / "wasde_price.csv")


def test_a_covariate_public_before_its_own_date_is_refused(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "covariates.csv", lambda ls: ls + ["rv60,2020-05-31,2020-05-30T23:59:59Z,0.2", ""])
    with pytest.raises(D.DataError, match="before the value's own date"):
        D.load_covariates(folder / "covariates.csv")


@pytest.mark.parametrize(
    ("name", "line", "words"),
    [
        ("covariates.csv", "basis_gulf,2020-05-31,2020-05-31T23:59:59Z,0.2", "unknown covariate"),
        ("covariates.csv", "rv60,2020-05-31,2020-05-31T23:59:59.000Z,0.2", "not an instant"),
        ("regimes.csv", "2026-11-30,el_nino_strong", "is not one of"),
        ("strip.csv", "2026-11-30,1,2027-01-01,ZCH27,2026-11-30,200", r"is not origin month \+ 1"),
        ("strip.csv", "2026-11-29,1,2026-12-01,ZCZ26,2026-11-27,200", "not an origin"),
        ("wasde_price.csv", "2026-11-30,2026-12-01,2026/27,180,676,2026-11-10T17:00:00Z,midpoint", "is not one of"),
        ("wasde_price.csv", "2026-11-30,2026-12-01,2026-27,180,676,2026-11-10T17:00:00Z,point", "marketing year"),
    ],
)
def test_vocabularies_and_shapes_are_enforced(synth_dir, tmp_path, name, line, words):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, name, lambda ls: [l for l in ls if l] + [line, ""])
    loader = {"covariates.csv": D.load_covariates, "regimes.csv": D.load_regimes, "strip.csv": D.load_strip, "wasde_price.csv": D.load_wasde_price}[name]
    with pytest.raises(D.DataError, match=words):
        loader(folder / name)


def test_an_empty_covariate_value_is_dropped_and_counted(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "covariates.csv", lambda ls: [l for l in ls if l] + ["rv60,2026-11-30,2026-11-30T23:59:59Z,", ""])
    cov, warnings = D.load_covariates(folder / "covariates.csv")
    assert warnings == ["covariates.csv: 1 row(s) of rv60 with an empty value dropped"]


# ---------------------------------------------------------------------------
# Manifest cross-checks and completeness
# ---------------------------------------------------------------------------


def test_the_manifest_must_agree_with_the_target(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    m = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    set_manifest(folder, origins=m["origins"][1:], firstOrigin=m["origins"][1])
    with pytest.raises(D.DataError, match=r"origins \(144\) disagree.*first difference at position 0: 2014-11-30 vs 2014-10-31"):
        D.load_folder(folder)
    for change, words in (
        ({"months": 239}, "months is 239"),
        ({"commodity": "wheat"}, "not a ProcCommodityId"),
        ({"horizons": 6}, "the protocol fixes 12"),
        ({"target": "price_php"}, "only 'price_usd'"),
    ):
        f2 = copy_folder(synth_dir, tmp_path / f"f-{next(iter(change))}")
        set_manifest(f2, **change)
        with pytest.raises(D.DataError, match=re.escape(words) if "(" not in words else words):
            D.load_folder(f2)
    f3 = copy_folder(synth_dir, tmp_path / "f3")
    m3 = json.loads((f3 / "manifest.json").read_text(encoding="utf-8"))
    del m3["notes"]
    (f3 / "manifest.json").write_text(json.dumps(m3), encoding="utf-8")
    with pytest.raises(D.DataError, match="missing key 'notes'"):
        D.load_folder(f3)


def test_an_origin_count_disagreement_is_a_warning_not_a_refusal(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    m = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    m["originCount"]["1"] += 1
    set_manifest(folder, originCount=m["originCount"])
    f = D.load_folder(folder)
    assert len(f.warnings) == 1 and "originCount" in f.warnings[0]


def test_every_candidate_origin_needs_its_twelve_strip_rows_and_a_regime(synth_dir, tmp_path):
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "strip.csv", lambda ls: [l for l in ls if not l.startswith("2020-01-31,7,")])
    with pytest.raises(D.DataError, match="2020-01-31 h7"):
        D.load_folder(folder)
    f2 = copy_folder(synth_dir, tmp_path / "f2")
    edit(f2, "regimes.csv", lambda ls: [l for l in ls if not l.startswith("2019-06-30,")])
    with pytest.raises(D.DataError, match="2019-06-30"):
        D.load_folder(f2)


def test_a_short_history_has_no_origins_and_says_so(make_synth):
    for months in (95, 0):
        folder = make_synth(months=months)
        f = D.load_folder(folder)
        assert f.origins == [] and len(f.strip) == 0 and len(f.wasde) == 0 and f.regimes == {}
        assert f.history_warning == f"needs 96 months of history; {months} available" == D.short_history_warning(months)
    f96 = D.load_folder(make_synth(months=96))
    assert f96.origins == [D.month_end(f96.target.last_month)] and f96.history_warning is None


SB_DELIVERY_MONTHS = ("03", "05", "07", "10")


def blank_rows(folder: Path, months: set[str] | None = None) -> list[str]:
    """Empty y and 0 bars on the given rows (default: every March, May, July and October - the ICE sugar shape of
    the real export, where the covering SB contract stopped trading the month before) and list them in the manifest."""
    gaps: list[str] = []

    def fn(ls):
        out = []
        for line in ls:
            cells = line.split(",")
            if len(cells) == 4 and D.is_month(cells[0]) and (cells[0] in months if months is not None else cells[0][5:7] in SB_DELIVERY_MONTHS):
                cells[1], cells[3] = "", "0"
                gaps.append(cells[0])
            out.append(",".join(cells))
        return out

    edit(folder, "target_price_usd.csv", fn)
    set_manifest(folder, gaps=gaps)
    return gaps


def test_a_short_history_with_gap_rows_is_the_needs_96_months_state_not_an_error(make_synth):
    # The real ICE sugar export: 95 rows from 2018-12 to 2026-10, 32 of them gap rows (the last row too).
    folder = make_synth(months=95)
    gaps = blank_rows(folder)
    assert len(gaps) == 32 and gaps[0] == "2019-03-01" and gaps[-1] == "2026-10-01"
    f = D.load_folder(folder)
    assert f.origins == [] and f.origins_for(1) == [] and f.origins_for(12) == []
    assert f.history_warning == "needs 96 months of history; 95 available"  # N = the rows, gap rows included
    assert len(f.target) == 95 == f.manifest["months"] and f.target.first_month == "2018-12-01" and f.target.last_month == "2026-10-01"
    assert f.target.gaps == tuple(gaps)
    idx = [D.months_between(f.target.first_month, g) for g in gaps]
    assert np.isnan(f.target.y[idx]).all() and np.isfinite(np.delete(f.target.y, idx)).all()
    assert all(f.target.n_bars[i] == 0 for i in idx) and f.target.index_of("2026-10-31") == 94
    assert len(f.warnings) == 1
    w = f.warnings[0]
    assert w.startswith("target_price_usd.csv: 32 gap month(s) in a series of 95 months (63 with a value) - empty y, 0 bars < 5: 2019-03-01, 2019-05-01, ")
    assert ", 2026-07-01, 2026-10-01. Kept as gaps, never interpolated" in w and "from 96 months on a gap is refused" in w
    t = D.load_target(folder / "target_price_usd.csv")
    assert t.gaps == f.target.gaps and len(t) == 95


def test_a_gap_row_below_the_bar_floor_keeps_no_value_and_says_why(make_synth):
    folder = make_synth(months=60)
    first = D.month_add("2026-10-01", -59)
    edit(folder, "target_price_usd.csv", lambda ls: [re.sub(r",\d+$", ",4", l) if l.startswith("2023-06-01,") else l for l in ls])
    set_manifest(folder, gaps=["2023-06-01"])
    f = D.load_folder(folder)
    i = D.months_between(first, "2023-06-01")
    assert f.target.gaps == ("2023-06-01",) and np.isnan(f.target.y[i]) and f.target.n_bars[i] == 4  # a y below the floor is not a target
    assert "(59 with a value) - 4 bars < 5: 2023-06-01." in f.warnings[0] and f.history_warning == "needs 96 months of history; 60 available"


def test_manifest_gaps_alone_on_a_short_series_are_a_warning(make_synth):
    folder = make_synth(months=95)
    set_manifest(folder, gaps=["2019-03-01"])
    f = D.load_folder(folder)
    assert f.origins == [] and f.target.gaps == () and f.history_warning == "needs 96 months of history; 95 available"
    assert f.warnings == ["manifest.json: gaps lists 1 month(s) (2019-03-01) where target_price_usd.csv holds 0 gap row(s) (none); the target file is read as it stands"]


def test_from_96_rows_a_gap_is_refused_again(make_synth):
    # 96 rows: the series has an origin, so a gap row or a listed gap is refused (facts.md section 2.4).
    rows = make_synth(months=96, name="rows-96")
    blank_rows(rows, {"2019-03-01"})
    with pytest.raises(D.DataError, match=r"1 gap month\(s\): 2019-03-01 \(empty y, 0 bars < 5\)\. A gap is refused"):
        D.load_folder(rows)
    with pytest.raises(D.DataError, match="1 gap month"):
        D.load_target(rows / "target_price_usd.csv")
    listed = make_synth(months=96, name="listed-96")
    set_manifest(listed, gaps=["2019-03-01"])
    with pytest.raises(D.DataError, match=r"the export lists 1 gap month\(s\): 2019-03-01"):
        D.load_folder(listed)


def test_a_missing_row_is_refused_in_a_short_series_too(make_synth):
    folder = make_synth(months=95)
    edit(folder, "target_price_usd.csv", lambda ls: [l for l in ls if not l.startswith("2020-06-01,")])
    with pytest.raises(D.DataError, match=r"no row for 1 month\(s\) inside the series: 2020-06-01\. The file holds one row per month"):
        D.load_folder(folder)


# ---------------------------------------------------------------------------
# As-of covariates
# ---------------------------------------------------------------------------


def test_the_origin_instant_is_inclusive_to_the_second():
    cov = D.Covariates([("rv60", "2020-03-31", "2020-03-31T23:59:59Z", 1.0), ("wti", "2020-03-31", "2020-04-01T00:00:00Z", 2.0)])
    assert D.origin_instant("2020-03-31") == "2020-03-31T23:59:59Z"
    assert cov.asof("2020-03-31") == {"rv60": 1.0, "wti": None}
    assert cov.asof("2020-04-30") == {"rv60": 1.0, "wti": 2.0}


def test_asof_takes_the_latest_observation_not_the_latest_publication():
    cov = D.Covariates(
        [
            ("enso_oni", "2020-01-01", "2020-03-01T00:00:00Z", 1.0),
            ("enso_oni", "2020-02-01", "2020-03-05T00:00:00Z", 2.0),
            ("enso_oni", "2020-01-01", "2020-03-10T00:00:00Z", 3.0),  # a revision of the OLDER month, published last
            ("enso_oni", "2020-02-01", "2020-03-20T00:00:00Z", 2.5),  # a revision of the latest month
        ]
    )
    assert cov.asof("2020-02-29") == {"enso_oni": None}
    assert cov.asof("2020-03-04")["enso_oni"] == 1.0
    assert cov.asof("2020-03-07")["enso_oni"] == 2.0
    assert cov.asof("2020-03-12")["enso_oni"] == 2.0  # not 3.0
    assert cov.asof("2020-03-31")["enso_oni"] == 2.5
    frame = cov.asof_frame(["2020-03-31", "2020-03-04", "2020-02-29"])
    assert list(frame.index) == ["2020-03-31", "2020-03-04", "2020-02-29"]
    assert frame["enso_oni"].tolist()[:2] == [2.5, 1.0] and np.isnan(frame["enso_oni"].iloc[2])


def test_a_late_revision_of_an_early_period_changes_nothing_before_it_is_public(synth_dir):
    f = D.load_folder(synth_dir)
    before = f.covariates.asof_frame(f.origins)
    rows = [tuple(r) for r in f.covariates.frame().itertuples(index=False)]
    late = "2021-06-15T17:00:00Z"
    rows.append(("wasde_stu_us", "2010-01-08", late, 9.99))
    after = D.Covariates(rows).asof_frame(f.origins)
    early = [o for o in f.origins if D.origin_instant(o) < late]
    assert early and before.loc[early].equals(after.loc[early])
    assert before.equals(after)  # and later too: it never beats a newer observation


def test_the_point_in_time_panel_is_the_asof_row_at_each_month_end(synth_dir):
    f = D.load_folder(synth_dir)
    months = list(f.target.months[100:110])
    panel = f.covariates.panel(months)
    ref = f.covariates.asof_frame([D.month_end(m) for m in months])
    assert list(panel.index) == months
    assert np.array_equal(panel.to_numpy(), ref.to_numpy(), equal_nan=True)
    vis = f.covariates.visible(D.month_end(months[0]))
    assert (vis["available_at"] <= D.origin_instant(D.month_end(months[0]))).all()


# ---------------------------------------------------------------------------
# Origins and calendar
# ---------------------------------------------------------------------------


def test_origins_follow_section_2_5():
    months = [D.month_add("2010-06-01", k) for k in range(120)]
    cands = D.candidate_origins(months)
    assert len(cands) == 25 and cands[0] == D.month_end(months[95]) == "2018-05-31" and cands[-1] == D.month_end(months[-1])
    assert D.candidate_origins(months[:95]) == []
    assert D.candidate_origins(months[:96]) == ["2018-05-31"]
    for h in (1, 6, 12):
        scored = D.scored_origins(months, h)
        assert scored == cands[: len(cands) - h] and D.origin_counts(months)[h] == len(scored)
    assert D.origin_counts(months[:50]) == {h: 0 for h in range(1, 13)}


def test_the_leakage_boundary_and_the_windows():
    assert D.observed_at_origin(100, 100) and D.observed_at_origin(88, 100) and not D.observed_at_origin(101, 100)
    assert D.window_start(150, "expanding") == 0 and D.window_start(150, "fixed") == 55 and D.window_start(50, "fixed") == 0
    with pytest.raises(ValueError):
        D.window_start(1, "rolling")


def test_calendar_helpers():
    assert D.month_add("2026-11-01", 2) == "2027-01-01" and D.month_add("2026-01-01", -1) == "2025-12-01"
    assert D.month_end("2024-02-01") == "2024-02-29" and D.month_end("2026-02-01") == "2026-02-28"
    assert D.is_month_end("2026-10-31") and not D.is_month_end("2026-10-30")
    assert D.months_between("2025-11-01", "2026-10-01") == 11
    assert D.is_instant("2026-11-10T17:00:00Z") and not D.is_instant("2026-11-10T17:00:00.000Z") and not D.is_instant("2026-02-30T00:00:00Z")
    assert D.horizon_bucket_of(1) == "h1-3" and D.horizon_bucket_of(6) == "h4-6" and D.horizon_bucket_of(12) == "h7-12" and D.horizon_bucket_of(13) is None
    assert D.bucket_horizons("all") == tuple(range(1, 13)) and D.bucket_horizons("h1") == (1,)


def test_the_target_series_view(synth_dir):
    f = D.load_folder(synth_dir)
    s = f.target.series()
    assert s.index.freqstr == "MS" and len(s) == 240 and s.iloc[0] == f.target.y[0]
    assert f.target.index_of("2026-10-31") == 239 and f.target.value("2006-11-01") == f.target.y[0]
    with pytest.raises(D.DataError):
        f.target.index_of("2026-11-30")
    with pytest.raises(ValueError):
        f.target.y[0] = 1.0  # read-only


# ---------------------------------------------------------------------------
# Score inputs
# ---------------------------------------------------------------------------


def test_the_score_inputs_load(synth_dir, tmp_path):
    live, actuals = D.load_score_inputs(synth_dir)
    assert len(live) == 72 and {r.method for r in live} == {"naive", "futures"}
    assert all(set(r.quantiles) == set(D.QUANTILE_KEYS) for r in live)
    assert all(r.target_month == D.month_add(D.month_of(r.origin), r.horizon) for r in live)
    assert actuals and all(m <= "2026-10-01" for m in actuals)
    folder = copy_folder(synth_dir, tmp_path / "f")
    edit(folder, "live.csv", lambda ls: [ls[0], re.sub(r"^(\d+),naive,", r"\1,prophet,", ls[1])] + ls[2:])
    with pytest.raises(D.DataError, match="unknown method 'prophet'"):
        D.load_live(folder / "live.csv")
    f2 = copy_folder(synth_dir, tmp_path / "f2")
    edit(f2, "live.csv", lambda ls: [ls[0], ",".join(ls[1].split(",")[:6] + [""] + ls[1].split(",")[7:])] + ls[2:])
    first = D.load_live(f2 / "live.csv")[0]
    assert "0.05" not in first.quantiles and len(first.quantiles) == 6


# ---------------------------------------------------------------------------
# Drift against the TS source
# ---------------------------------------------------------------------------


def test_protocol_constants_match_the_ts_contract(repo_root):
    fc = (repo_root / "shared" / "procurement" / "forecast.ts").read_text(encoding="utf-8")
    pr = (repo_root / "shared" / "procurement.ts").read_text(encoding="utf-8")

    def const(src: str, name: str) -> str:
        m = re.search(rf"export const {name}\b[^=]*= (.+)", src)
        assert m is not None, name
        return m.group(1).strip()

    assert int(const(fc, "HORIZONS")) == D.HORIZONS
    assert int(const(fc, "MIN_TRAIN_MONTHS")) == D.MIN_TRAIN_MONTHS
    assert int(const(fc, "FIXED_WINDOW_MONTHS")) == D.FIXED_WINDOW_MONTHS
    assert int(const(pr, "MIN_SCORED_ORIGINS")) == D.MIN_SCORED_ORIGINS
    quantiles = re.search(r"export const QUANTILES = \[([^\]]+)\]", fc)
    assert quantiles is not None and tuple(float(x) for x in quantiles.group(1).split(",")) == D.QUANTILES
    keys = re.search(r"export type QuantileKey = (.+)", fc)
    assert keys is not None and tuple(re.findall(r"'([\d.]+)'", keys.group(1))) == D.QUANTILE_KEYS
    buckets = re.search(r"HORIZON_BUCKET_IDS[^=]*= \[([^\]]+)\]", fc)
    assert buckets is not None and tuple(re.findall(r"'([^']+)'", buckets.group(1))) == D.HORIZON_BUCKETS
    methods = re.search(r"FORECAST_METHOD_IDS = \[([^\]]+)\]", pr)
    assert methods is not None and tuple(re.findall(r"'([^']+)'", methods.group(1))) == D.FORECAST_METHOD_IDS
    bench = re.search(r"BENCHMARK_METHODS[^=]*= \[([^\]]+)\]", pr)
    assert bench is not None and tuple(re.findall(r"'([^']+)'", bench.group(1))) == D.BENCHMARK_METHODS
    commodities = re.search(r"PROC_COMMODITY_IDS = \[([^\]]+)\]", pr)
    assert commodities is not None and tuple(re.findall(r"'([^']+)'", commodities.group(1))) == D.PROC_COMMODITY_IDS
    bars = re.search(r"export const MIN_TARGET_BARS\b[^=]*= (\d+)", fc)
    if bars is not None:  # added to forecast.ts by the forecast-repo unit of this stage
        assert int(bars.group(1)) == D.MIN_TARGET_BARS
