# Commodity Procurement — licences

The product rule: only permissive licences ship. A library or model under a copyleft, non-commercial or
custom licence is never imported, even behind a flag. The table records what the procurement module
actually runs, what the blueprint planned but this build does not run, and what was excluded.

Licences of the installed packages were read from their own metadata on the development machine
(2026-11-12: `pip show` for Python, each package's `package.json` for npm), not from memory.

## 1. What the forecasting pipeline runs (lite mode, the only mode built)

`ml/procurement/requirements.txt` pins these on Python 3.13:

| Package | Version | Licence | Used for |
|---|---|---|---|
| numpy | 2.4.4 | BSD-3-Clause (bundled parts 0BSD, MIT, Zlib, CC0-1.0) | arrays, the bootstrap |
| pandas | 2.2.3 | BSD-3-Clause | the hand-off loaders and as-of frames |
| scipy | 1.15.0 | BSD-3-Clause | distributions and test statistics |
| statsmodels | 0.14.6 | BSD-3-Clause | ETS, Theta, SARIMAX (`ets`, `theta`, `arimax`) |
| xgboost | 3.1.3 | Apache-2.0 | direct quantile models (`lgbm`, the documented LightGBM fallback) |
| pytest | 8.3.4 | MIT | `npm run proc:pytest` only (never at run time) |

The benchmarks (`naive`, `snaive`, `futures`, `wasde`), the ensemble and the adaptive conformal bands
are this repository's own code. The WASDE season-average price is USDA data (public domain).

## 2. JavaScript libraries the procurement data layer uses

| Package | Version | Licence | Used for |
|---|---|---|---|
| fflate | 0.8.3 | MIT | unzipping the USDA FAS PSD files (`server/procurement/data/zip.ts`) |
| pdfjs-dist | 6.5.438 | Apache-2.0 | reading report PDFs (`server/procurement/data/pdf.ts`) |
| lightweight-charts | 5.1.0 | Apache-2.0 | candlestick price charts of the shared Markets pages |
| recharts | 3.7.0 | MIT | charts of the shared Markets and Macro pages |

The procurement charts themselves (the fan, the skill heatmap, the FVA stairstep, the hedgehog, the
waterfall, the coverage ladder) are this repository's own SVG components in `src/charts/`.

lightweight-charts asks for its attribution notice and a link to tradingview.com on a page users can
reach. The chart option `attributionLogo` (default `true`, never turned off in `src/`) draws the link on
each chart, which its README says satisfies the link requirement; the notice text itself is not shown
anywhere in the app yet (recorded in `docs/BLINDSPOTS.md`).

## 3. Planned in the blueprint, not installed and not run

Listed (commented out) in `ml/procurement/requirements.txt` for the record, all but highspy. No code path imports them;
turning them on would be a new, tested piece of work, not a switch.

| Package | Licence (as planned) | Why it is not run |
|---|---|---|
| statsforecast, mlforecast, utilsforecast, coreforecast | Apache-2.0 | they pull numba, unverified on numpy 2.4 / Python 3.13 / Windows |
| lightgbm | MIT | xgboost's quantile objective covers the `lgbm` id |
| mapie | BSD-3-Clause | the adaptive conformal bands are implemented directly |
| scoringrules | Apache-2.0 | CRPS and pinball are implemented directly, mirrored in TypeScript |
| torch (CPU), chronos-forecasting and the amazon/chronos-2 weights | BSD-style (torch), Apache-2.0 (Chronos) | about 0.5 GB of weights; Chronos-2 was released on 2025-10-20, so its clean scoring window is too short to rank |
| highspy | MIT | the feed least-cost LP was descoped in Stage 9 (`STRATEGY.md` §5); not listed in `requirements.txt` |

## 4. Excluded at the design review

Recorded in `EXCLUDED_METHODS` (`shared/procurement.ts`) and the data-and-forecast blueprint. The reasons
are as recorded at that review; re-check each licence before any production use, because model licences
change between releases.

| Model or library | Reason recorded |
|---|---|
| TimesFM-3 | weights licence not permissive for product use |
| Moirai-2 | licence excludes commercial product use |
| TiRex | non-commercial licence |
| FinancePy, vectorbt, glpk.js, permetrics | copyleft or non-commercial terms |

ERP systems such as Odoo and ERPNext informed the design of the purchasing records only; no code from
them is used.

## 5. Data

The terms of each data source are given in [DATA_SOURCES.md](DATA_SOURCES.md) (USDA and NOAA data are
public domain; FRED is free to use with attribution). The open questions are tracked in
`docs/BLINDSPOTS.md`: Yahoo Finance is an unofficial feed (the demo keeps a dated last-good snapshot),
USDA NASS requires its "not endorsed" notice, Databento data carries redistribution limits, and the PSA
and SRA terms have not been reviewed. Nothing in this repository redistributes vendor data: the SQLite
databases under `data/` are local and gitignored.
