# fill:Week-1 build feasibility in Paloma: Pyth

## Title
Gap fill #6: Can the procurement demo be built in Paloma in week 1? Python, UI parts, data catch-up, day plan and cut list

## Summary
Week 1 is feasible. It is less risky than the gap statement assumes, because three of the four claimed blockers are partly wrong on this machine.
(1) PYTHON: there is no ml/.venv and no pyvenv.cfg. ml/run.mjs therefore uses `python` on PATH, which is C:\Python313\python.exe (3.13.3). That interpreter already has statsmodels 0.14.6, scikit-learn 1.6.1, xgboost 3.1.3, scipy 1.15.0, pandas 2.2.3, PuLP 2.9.0, transformers 4.57.3 and torch 2.11.0.dev+cu128. CUDA works on an NVIDIA RTX 5080 (16 GB, driver 621.01). An ETS/ARIMA/Theta + seasonal-naive + XGBoost leaderboard with conformal-style intervals can run with zero installs. Only statsforecast, mlforecast, lightgbm, mapie and chronos-forecasting are missing. Two caveats: numpy 2.4.4 is installed although 2.2.3 is pinned, and a second Python 3.10 is also on PATH.
(2) KEYS (presence only): Paloma .env has DATABENTO_API_KEY and OPENROUTER_API_KEY set. FRED_API_KEY is empty in .env but stored encrypted in the `secrets` table, along with CFTC_APP_TOKEN. CommodityFutures .env.local holds the same Databento key (verified equal without printing it) plus USDA_NASS_API_KEY and USDA_AMS_API_KEY. It has no FAS_API_KEY, so the ESR export-sales feed cannot run until one is added. The Databento key last worked on 2026-10-08: 858 pulls in total, about $14.59 spent. DATABENTO_BUDGET is $1 per pull, so new backfills need the Settings override `databento.budget`.
(3) DATA FRESHNESS: CommodityFutures caches end on 2026-07-31; the ZC (corn) last bar is 2026-07-28, about 100 days old. Paloma's own data is 31 days old (last pull and max contract_bars.date are 2026-10-08) and covers metals and bitcoin only, no grains. CommodityFutures cached contract files: ZC 83, ZW 83, ZS 116, sugar (SB) 36 in data/.bars-cache-softs, and ZM, KE and ZL 0. Soybean meal, a key feed input, has nothing cached anywhere.
(4) UI: SeasonalityPage takes NO symbol prop. It reads the asset from useQuantContext() and the closed AssetId union (metals + btc), and the server serves only instruments in the latest quant run. There is a cheaper route than widening AssetId, which touches 14 `Record<AssetId>` sites in 10 files. The pure server function seasonalityDetail() (server/quant/run/analyze.ts:224) and continuous.ts (opts.product) take explicit products, and the Databento ingest is root-generic (DatabentoRoot = string). So the procurement module can keep its own commodity registry and reuse the exported src/charts components (SeasonalPattern, PerYearOverlay, WindowStatsTable, SeasonalReturnsHeatmap).
(5) CHART BLOCKS: about 80% exist. Fan chart: TimeSeriesChart bands. Heat strip: SeasonalReturnsHeatmap / MonthlyHeatmap. Leaderboard: DataTable. Tiles: Stat. Modeled chip: Chip tone 'modeled' and Provenance.modeled. Missing: a waterfall and a coverage-ladder-vs-policy-bands chart. Both are new SVG on src/charts/util.ts, about 0.5 day each.
(6) COMMODITYFUTURES ADAPTERS: confirmed paths and line counts (LOC) — usda-wasde 185, usda-nass 194, fas-esr 107, usda-ams 175, usda-asb 113, md2pdf 140. Tests exist only for ams, asb and nass. They are network-free, but they were not run this session (read-only).
Cut order if things fail: sugar goes first (ICE IFUS needs a different symbology path). Next, ZM falls back to Yahoo ZM=F. Next, WASDE becomes AI commentary on cached data plus an explicit empty state. Last, the Python leaderboard falls back to a TS seasonal-naive/ETS baseline.

## Key numbers
- Python interpreter used by ml/run.mjs (no venv): 3.13.3 at C:\Python313\python.exe [high] python --version; ml/run.mjs resolvePython() as of 2026-11-08
- GPU: NVIDIA GeForce RTX 5080, 16303 MiB, torch 2.11.0.dev+cu128 cuda=True [high] nvidia-smi; torch.cuda probe as of 2026-11-08
- statsmodels installed (not pinned): 0.14.6 [high] pip list C:\Python313 as of 2026-11-08
- numpy drift: installed 2.4.4 vs pinned 2.2.3 [high] pip list vs ml/requirements.txt as of 2026-11-08
- Missing forecasting packages: statsforecast, mlforecast, lightgbm, mapie, chronos-forecasting, neuralforecast [high] pip list grep as of 2026-11-08
- CF cache staleness: 100 days (store.json 2026-07-31; ZC last bar 2026-07-28) [high] CommodityFutures/data/*.json mtimes, data/contracts/ZCZ26.json as of 2026-11-08
- Paloma futures data staleness: 31 days (last pull/max bar 2026-10-08; metals/BTC only) [high] data/gold.db databento_pulls, contract_bars as of 2026-11-08
- Databento lifetime estimated spend (Paloma): 14.59 USD over 858 pulls (ohlcv-1d 8.647, statistics 5.941) [high] data/gold.db databento_pulls as of 2026-10-08
- Per-pull Databento budget cap: 1 USD (DATABENTO_BUDGET / settings databento.budget) [high] Paloma .env; server/lib/env.ts
- Estimated cost to backfill ZC, ZW, ZM, KE: 4-8 USD (2-12) [low] Extrapolated from Paloma spend for 10 roots
- CF cached contract files for candidates: ZC 83, ZW 83, ZS 116, SB 36 (softs cache), ZM 0, KE 0, ZL 0 [high] ls CommodityFutures/data/contracts and data/.bars-cache-softs as of 2026-07-31
- Record<AssetId> sites to widen for Option A: 14 in 10 files [high] grep Paloma src/server/shared
- CF adapter LOC: wasde 185, nass 194, fas-esr 107, ams 175, asb 113, md2pdf 140 (+standardize 105) [high] wc -l
- Existing chart coverage of needed visuals: ~80% (missing waterfall, coverage ladder with bands) [medium] src/charts, src/ui, feature components inventory
- Last full GPU ML retrain duration (metals): 48m03s [high] Paloma data/ml-full-gpu.time

## Recommendations
- Do NOT create a new global Python env. Run the week-1 leaderboard on C:\Python313 with statsmodels (ETS/SARIMA/Theta) + xgboost quantile + seasonal-naive + ensemble and hand-rolled split-conformal intervals. Put optional extras (statsforecast, chronos-forecasting) in a separate ml/.venv-proc used via ML_PYTHON, so the metals pipeline is never disturbed.
- Use Option B: a procurement-owned commodity registry (shared/procurement/commodities.ts) that passes explicit FuturesProduct objects to ingestDatabento (root-generic) and continuous.ts, and calls the pure seasonalityDetail(). Do not widen the closed AssetId union (14 Record<AssetId> sites, plus grains leaking into fund Overview and ML retrain).
- D1 first action: probe the Databento key with CommodityFutures scripts/databento-check.mjs (same key), run a getCost preflight for ZC/ZW/ZM/KE, temporarily raise Settings databento.budget above $1, then backfill. Soybean meal has no cached data anywhere.
- Add a module on/off flag (settings key modules.procurement) filtering src/app/router.tsx children and src/app/nav.ts NAV, plus a server router guard. About 0.25 day.
- Reuse TimeSeriesChart bands (fan), SeasonalPattern windows (buy windows), SeasonalReturnsHeatmap (heat strip), DataTable (leaderboard), Stat + Chip tone 'modeled' (tiles), ForwardCurveChart, and intelligence/components/charts.tsx (error diagnostics). Budget 1-1.25 days for the two net-new SVG charts (waterfall, coverage ladder with policy bands) on src/charts/util.ts.
- Port usda-wasde.ts, usda-nass.ts, usda-asb.ts and standardize.ts (plus the 3 existing tests) into server/procurement/fundamentals. Re-check the zod 3 to zod 4 schema. Add USDA_NASS_API_KEY / USDA_AMS_API_KEY / FAS_API_KEY to SECRET_NAMES and the Settings router.
- Drop sugar from live ingestion in week 1 (ICE IFUS has no parent symbology). Show it from the CommodityFutures softs cache or Yahoo SB=F with a staleness chip.
- Reuse the CommodityFutures AI brief schema {stance, looksLikeBuy, alignsWithFundamentals, thesis, supporting, risks, confidence, newsRefs} as the 'does data align with the purchase window' verdict, and pre-generate briefs as an OpenRouter fallback.
- Verify the CFTC disaggregated codes for corn, SRW and HRW wheat, soybean meal and sugar against Socrata 72hh-3qpy before wiring COT.

## Gaps
- Current Databento key validity, account plan and IFUS (ICE) entitlement not verified; only last success on 2026-10-08 is known.
- CommodityFutures vitest tests for usda-nass/ams/asb were not executed (read-only rule; vitest writes cache). Standalone runnability is inferred from imports and config.
- No tests exist for usda-wasde.ts or fas-esr.ts; whether the current WASDE CSV URL pattern still resolves for 2026 releases is unverified.
- statsforecast/numba compatibility with numpy 2.4.4 on Python 3.13 not verified; Chronos weights download size and RTX 5080 (sm_120) inference not tested.
- CFTC contract market codes for grains/sugar are from memory, not verified.
- Databento backfill cost for new CBOT roots is an extrapolation (low confidence).
- Did not inspect server/ml/python.ts beyond the run.mjs comment saying it uses the same resolution order.
- Did not measure Python 3.10 interpreter packages (second interpreter on PATH).

## Reusable
- [copy-code] TimeSeriesChart with bands (fan/interval chart) — C:\Development Projects\Paloma\src\charts\TimeSeriesChart.tsx: Pass forecast as dashed TSeries and P10-P90 / P2.5-P97.5 as TBand[]; budget price as TRefLine
- [copy-code] SeasonalPattern with WindowSpan shading + PerYearOverlay + WindowStatsTable + SeasonalReturnsHeatmap — C:\Development Projects\Paloma\src\charts\index.ts: Compose a procurement seasonality page; copy the non-exported SeasonalityView from src/features/quant/pages/SeasonalityPage.tsx lines 88-140
- [port-pattern] seasonalityDetail() pure builder — C:\Development Projects\Paloma\server\quant\run\analyze.ts:224: Feed a ZC/ZW/ZM continuous series built via prepareContracts(..., product) from server/quant/data/continuous.ts; widen the metal field in a procurement DTO
- [copy-code] Databento ingest (root-generic, chunked, budget-gated) — C:\Development Projects\Paloma\server\marketdata\databento\ingest.ts and cost.ts: Call ingestDatabento with roots ZC/ZW/ZM/KE (GLBX parent symbology); preflight with estimate()/getCost
- [copy-code] DataTable, Stat, Chip(modeled), Panel+Provenance, EmptyState/NotConfiguredState — C:\Development Projects\Paloma\src\ui\index.ts: Leaderboard, KeyFigure tiles, Modeled chips, explicit empty states per .impeccable.md
- [port-pattern] ML diagnostics charts (ImportanceBars, ReliabilityDiagram, AucByYear, OosHistory, PermutationHistogram) — C:\Development Projects\Paloma\src\features\intelligence\components\charts.tsx: Forecast error tracking views (interval calibration, errors by year, feature importance)
- [copy-code] USDA adapters WASDE/NASS/ASB/AMS/FAS-ESR + standardize — C:\Development Projects\CommodityFutures\lib\data\: Copy into Paloma server/procurement/fundamentals with tests; adjust zod 3 to 4; add keys to SECRET_NAMES
- [copy-code] md2pdf Markdown-to-PDF (Playwright) — C:\Development Projects\CommodityFutures\scripts\md2pdf.ts: CFO/committee PDF export; switch import to @playwright/test chromium in Paloma
- [port-pattern] AI research brief schema and cached briefs — C:\Development Projects\CommodityFutures\data\analysis\ZC.out.json (keys: stance, looksLikeBuy, alignsWithFundamentals, thesis, supporting, risks, confidence, newsRefs): Shape of the OpenRouter 'purchase-window alignment' verdict; offline fallback content
- [reference-only] Cached grain/sugar contract history — C:\Development Projects\CommodityFutures\data\contracts (ZC/ZW/ZS) and data\.bars-cache-softs (SB): Offline fallback if Databento fails (stale to 2026-07-31)
- [port-pattern] Encrypted secrets store and key resolution — C:\Development Projects\Paloma\server\lib\secrets.ts, server\lib\env.ts: Add USDA_NASS_API_KEY, USDA_AMS_API_KEY, FAS_API_KEY to SECRET_NAMES

## Report
# Gap fill #6: can the demo be built in Paloma in week 1?

All facts below come from read-only inspection on 2026-11-08 of `C:\Development Projects\Paloma` (Paloma, "PA") and `C:\Development Projects\CommodityFutures` (CommodityFutures, "CF"). Nothing was installed, written or executed. The only commands run were listings, `pip list`, a `torch.cuda` probe, `nvidia-smi` and read-only SQLite opens of `data/gold.db`. External facts are marked [ext].

---

## 1. Chart and visual building blocks (Paloma)

There are three chart libraries:
- **Custom SVG** in `src/charts/*`, ported from CF. This is the house style: PALETTE CSS variables, ResizeObserver width and a hover tooltip.
- **recharts ^3.7.0**, used in macro/markets/portfolio pages.
- **lightweight-charts ^5.1.0**, used only for price candles in `src/features/markets/charts/`.

Shared pieces: `src/charts/frame.tsx` (`useChartWidth`, `ChartTooltip`, `ChartLegend`, `ChartEmpty`, `AXIS_TEXT`, `GRID`) and `src/charts/util.ts` (187 lines: `scale`, `extent`, `linePath`, `bandPath`, `ticks`, `divergingColor`, `winColor`, `niceDateTicks`, `nearestIndex`, `doyToLabel`, `downsampleIdx`).

| Need | Best existing component | File : export | Props (abridged) | Lib | Fit / work |
|---|---|---|---|---|---|
| **Fan / interval chart** (price or demand forecast P10–P90) | `TimeSeriesChart` | `src/charts/TimeSeriesChart.tsx` (176 lines) : `TimeSeriesChart`, `TSeries`, `TBand`, `TRefLine` | `dates: string[]`, `series: TSeries[]` ({key,label,values,color,width,dash,opacity,quiet,fillToZero}), `bands?: TBand[]` ({key,upper[],lower[],color,opacity}), `refLines?`, `height`, `yFormat`, `tooltipExtra?(i)`, `ariaLabel`, `maxPoints=700`, `yDomain?` | custom SVG | **Direct fit.** Use several `bands` (80% and 95%), a dashed forecast series and a `refLine` for budget price. 0 new chart code. |
| Fan, alternate | `SpreadChart` | `src/charts/SpreadChart.tsx` (83) : `SpreadChart`, `BandPoint` | `points: {date,value,mean,sd,z?}[]`, `window`, `color`, `yFormat`, `height`, `label` | SVG (wraps TimeSeriesChart) | Fixed ±1σ/±2σ bands only. Less flexible. |
| Fan, alternate | `SeasonalPattern` / `BandCrossingChart` | `src/charts/SeasonalPattern.tsx` (158) | `envelope: EnvelopeRow[]`, `current: DoyPath`, `monthTicks`, `originDoy`, `yFormat`, `color`, `windows: WindowSpan[]` ({entryDoy, exitDoy, side, label}), `height` | SVG | **Shades purchase windows on a day-of-year envelope.** Good fit for the "seasonal buy window" visual. |
| **Heat strip / calendar heatmap** | `SeasonalReturnsHeatmap` | `src/charts/SeasonalReturnsHeatmap.tsx` (85) : + `MonthlyCell`, `MonthlySummaryRow` | `cells`, `years: number[]`, `summary`, `basis: 'pct'|'abs'`, `unit?` | HTML table + diverging colour | Year × month grid. Reusable as a month × commodity "buy-attractiveness" or forecast-error strip if you feed different cells. |
| Heat strip, alternate | `MonthlyHeatmap` | `src/features/portfolio/components/MonthlyHeatmap.tsx` (93) | `rows: MonthlyReturnsRow[]` (from @shared/portfolio) | HTML + `color-mix` | Typed to portfolio returns. Copy the pattern rather than reuse it. |
| **Stacked bar (coverage ladder vs policy bands)** | `AllocationBar` (horizontal stacked div) | `src/features/portfolio/components/AllocationBar.tsx` (52) : `AllocationBar`, `AllocationItem` | `items: {key,label,value,weight,color}[]`, `caption` | CSS divs | One bar only, no time axis, no bands. **Gap.** |
| Stacked bar, alternate | recharts `<BarChart>/<Bar>` | `src/features/markets/pages/LiquidityPage.tsx:120`, `CurvePage.tsx:201` | recharts API; theme via `src/features/markets/charts/recharts.ts` `rechartsStyle(t)` and `chartTheme.ts` `useChartTheme()` | recharts | Stacked bars per month (hedged / fixed-price physical / open) + `ReferenceArea` min/max policy band is about 0.5 day. A custom SVG on `util.ts` (house style) is about 0.75 day. |
| **Waterfall** (landed-cost build-up: FOB, freight, insurance, tariff, FX, port, inland; or budget-variance bridge) | **None exists** (grep "waterfall" = 0 hits) | — | — | — | **Net new**, about 0.5 day in SVG on `util.ts` + `frame.tsx`. Alternative: recharts stacked `Bar` with transparent base. |
| **Leaderboard table** (forecast methods × MAPE/sMAPE/MASE/CRPS/bias/coverage) | `DataTable` | `src/ui/DataTable.tsx` (115) : `DataTable`, `Column` | `columns: Column<T>[]` ({key, header, cell, sortValue?, numeric?, className?}), `rows`, `rowKey`, `empty?`, `initialSort?`, `onRowClick?`, `dense?`, `footer?`, `caption?` | React | **Direct fit.** Sortable, dense, numbers right-aligned. Pattern already used in `SeasonalityPage` `EDGE_COLUMNS`. |
| Leaderboard, alternate | `WindowStatsTable` | `src/charts/WindowStatsTable.tsx` (65) | `windows: WindowRow[]`, `onSelect?`, `selected?` | React | Good for a "candidate purchase windows" list. |
| **KeyFigure tiles** | `Stat` | `src/ui/Stat.tsx` (34) | `label`, `value`, `delta?`, `deltaValue?` (signed colour), `hint?`, `size: sm|md|lg|hero`, `align`, `className` | React | Direct fit. Combine with `Chip` (`src/ui/Chip.tsx`, tones `strong|moderate|watch|avoid|neutral|modeled|brand`) for the required **"Modeled"** chip. |
| Container + provenance | `Panel`, `Provenance` | `src/ui/Panel.tsx` (71), `src/ui/Provenance.tsx` (32) | Panel: `title, eyebrow, actions, provenance: {source, asOf, modeled, note}, density`. Provenance: `{source, asOf, modeled, note}` | React | Satisfies the .impeccable.md "Real data or explicit empty state" rule: `EmptyState`, `NotConfiguredState`, `isNotConfigured` from `src/ui/EmptyState.tsx`. |
| Error and model diagnostics | `AucByYear`, `OosHistory`, `PermutationHistogram`, `ImportanceBars`, `ReliabilityDiagram` | `src/features/intelligence/components/charts.tsx` (253) | e.g. `ImportanceBars({items: MlImportance[]})`, `ReliabilityDiagram({bins})` | custom SVG | Reusable for **forecast-error tracking**: errors by year, feature importance, interval calibration (PIT/reliability). |
| Distribution | `OutcomeHistogram` | `src/charts/OutcomeHistogram.tsx` (75) | `bins: HistBin[]`, `height`, `format`, `unit` | SVG | Distribution of simulated landed cost or forecast residuals. |
| Curve | `ForwardCurveChart` | `src/charts/ForwardCurveChart.tsx` (95) | `curves: CurveSeries[]`, `yFormat`, `height` | SVG | Corn/wheat/meal futures strip for the "buy forward vs spot" decision. |
| Other | `EquityCurve`, `RegimeGateChart`, `PerYearOverlay`, `NavChart` (`src/features/investor/NavChart.tsx`), `PairChart` (recharts), `PriceChart`/`IndicatorChart` (lightweight-charts) | — | — | — | Backtest of procurement strategy vs. benchmark (`EquityCurve`), price candles. |

**Sizing.** About 80% of the visuals are covered. Net-new: (a) Waterfall, about 0.5 day; (b) Coverage ladder with policy bands, about 0.5–0.75 day; (c) possibly a "method vs actual" small-multiples, which can reuse TimeSeriesChart, about 0.25 day.

Module switching does **not** exist yet. Every route is a static spread in `src/app/router.tsx`, and nav is a static `NAV` array in `src/app/nav.ts`. The pattern for a new section is "one import + one spread + one nav entry" (comment in router.tsx). An on/off flag needs about 0.25 day: a `settings` row `modules.procurement` (the `settings` table already exists) filtered in `router.tsx` and `nav.ts`, plus a server guard.

## 2. Python environment

- `ml/requirements.txt` (full contents): `numpy==2.2.3`, `pandas==2.2.3`, `scikit-learn==1.6.1`, `scipy>=1.13`, `xgboost==3.1.3`, `torch>=2.5`. The header says Python >= 3.11, developed on 3.13; `ML_DEVICE=auto|cuda|cpu`.
- **No `ml/.venv`, no root `.venv`, no `pyvenv.cfg`** anywhere at depth ≤ 3.
- `ml/run.mjs` resolves the interpreter in this order: `ML_PYTHON`, then `ml/.venv/Scripts/python.exe`, then `python`/`python3` that can `import sklearn, pandas, joblib, xgboost, torch`. `server/ml/python.ts` uses the same order. On this machine that is **`C:\Python313\python.exe`, Python 3.13.3**. Also on PATH: `...\Python310\python.exe` and the WindowsApps stub.
- Installed (from `pip list` on that interpreter):

| Package | Version | Use |
|---|---|---|
| numpy | **2.4.4** (pinned 2.2.3: drift) | — |
| pandas | 2.2.3 | — |
| scikit-learn | 1.6.1 | quantile GBM, ridge, CV |
| scipy | 1.15.0 | — |
| **statsmodels** | **0.14.6** (not in requirements, but present) | ETS / Holt-Winters, SARIMAX, Theta, STL |
| xgboost | 3.1.3 | GBM, quantile objective |
| torch | 2.11.0.dev20260108+cu128 | **CUDA available = True, NVIDIA GeForce RTX 5080, 16,303 MiB** (`nvidia-smi`, driver 621.01) |
| transformers | 4.57.3 | prerequisite for Chronos |
| PuLP | 2.9.0 | LP/MIP for purchase-schedule optimization (budget/coverage constraints) |
| pyarrow 19.0.1, joblib 1.4.2, pytest 8.3.4, numpy-financial 1.0.0 | | |

- **Absent:** statsforecast, mlforecast, lightgbm, mapie, chronos-forecasting, neuralforecast, prophet, sktime, darts, pmdarima, arch, cvxpy, databento (Python).
- **Conclusion:** the task premise "needs a new environment install" is only partly true. A credible 5–6 method leaderboard runs today with zero installs: seasonal-naive, drift, ETS, SARIMA, Theta (statsmodels), XGBoost/GBM quantile, and an ensemble. Intervals can use split-conformal hand-rolled in about 40 lines of numpy, replacing MAPIE. Chronos-Bolt zero-shot on the RTX 5080 is a stretch goal: `pip install chronos-forecasting` into a separate venv, plus about 200 MB of weights from the HF Hub [ext, not verified this session].
- **Risks:** statsforecast pulls numba, and numba support for numpy 2.4 on Python 3.13 was **not verified**. Install into a separate `ml/.venv-proc` (pointed to by `ML_PYTHON`) so the global env used by the existing metals ML pipeline is never disturbed. The last full GPU ML retrain took 48m03s (`data/ml-full-gpu.time`). Do not let new assets trigger that pipeline during demo week.

## 3. Keys: presence only, no values printed

- **Paloma `.env`:** PORT SET · DATABENTO_API_KEY **SET** · OPENROUTER_API_KEY **SET** · OPENROUTER_MODEL SET (`anthropic/claude-sonnet-4.6`) · FRED_API_KEY **EMPTY** · DATABENTO_BUDGET SET (`1`). `.env.example` also lists HOST, DB_PATH, CFTC_APP_TOKEN.
- **Paloma `secrets` table** (`data/gold.db`, AES-256-GCM; schema name/iv/tag/ciphertext/last4/updated_at, `server/lib/secrets.ts`): rows for **FRED_API_KEY** and **CFTC_APP_TOKEN**, both updated 2026-10-03 17:12:15. `SECRET_NAMES` = DATABENTO, OPENROUTER, FRED, CFTC only. **USDA keys would need adding** to `SECRET_NAMES`, `server/lib/env.ts` and `server/settings/router.ts`.
- Lookup order (`server/lib/env.ts`): Settings (DB), then `.env`, then empty. So FRED is effectively configured (via DB) and OpenRouter/Databento come from `.env`.
- **CF `.env.local`:** DATABENTO_API_KEY SET (**same value as Paloma, compared for equality without printing**), USDA_NASS_API_KEY SET, USDA_AMS_API_KEY SET, IB_GATEWAY_HOST/PORT SET, DATABASE_URL(+UNPOOLED) SET. **FAS_API_KEY not set.** CF `.env.example` marks ESR as opt-in with a free key. WASDE needs no key (CSV `https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv`, overridable via `WASDE_CSV_URL`).
- **Databento key validity:** the key was **known-good as of 2026-10-08 22:37**. The last `databento_pulls` rows wrote data, with 858 pulls in total. Lifetime estimated spend: ohlcv-1d $8.647 over 352 pulls, statistics $5.941 over 506 pulls, about **$14.59**. Current validity is unverified. Probe it on D1 with CF `scripts/databento-check.mjs` or Paloma `server/marketdata/cli.ts`.
- **Budget gate:** `env.databentoBudget` is the Settings key `databento.budget`, else `DATABENTO_BUDGET=1`. `assertWithinBudget` in `server/marketdata/databento/cost.ts` rejects any single pull estimated above $1. Ingest is chunked into monthly windows (`monthlyWindows`), so most chunks fit. Still, run a `getCost` preflight and temporarily raise `databento.budget` in Settings.
- **Estimate (medium confidence):** backfilling ZC, ZW, ZM, KE ohlcv-1d + statistics over a history comparable to metals costs about $1–2 per root, about $4–8 total. This is extrapolated from $14.59 for 10 metals/BTC roots.

## 4. Seasonality pages and whether ZC.out / ZM.out can be shown

- `src/features/quant/pages/` contains Backtest (97 lines), Curve (84), Instrument (140), RelativeValue (179), Scanner (145), **Seasonality (140)** and Spreads (70).
- **`SeasonalityPage` takes no props.** It does `const { asset } = useQuantContext()`, then `UNIVERSE[asset].futures[0].root`, and defaults the id to `${root}.out`. A `?id=` search param is accepted only if it is in `choices` (that root's instruments plus ratio pairs). `useSeasonality(id)` calls `GET /quant/seasonality/:id` (`server/quant/router.ts:155`). That returns 404 unless the id exists in the latest quant run (`readSeasonalityDetail`, `server/quant/store.ts:89`).
- `AssetId` is a closed union in `shared/universe.ts:6` (`gold|silver|platinum|palladium|copper|btc`). The quant registry (`server/quant/universe/registry.ts`) is generated from `UNIVERSE`, and COT is wired from `UNIVERSE[x].cot` (`server/macro/cot.ts:298`). So **pointing the page at ZC.out is impossible today without code changes.**
- **Option A, widen AssetId** (add corn/wheat/soymeal): touches 14 `Record<AssetId,…>` sites in 10 files (`src/design/tokens.ts` ASSET_COLOR + colorVar CSS, `src/features/macro/lib.ts`, `chartTheme.ts`, `useChartColors.ts`, `server/macro/scorecard.ts`, `server/portfolio/engine/ledger.ts`, `server/portfolio/repo.ts`, `shared/ml.ts`, `shared/portfolio.ts`, `shared/universe.ts`). You get the quant engine, curve, scanner, COT and OOS for free. Downsides: grains appear in the precious-metals fund's Overview, ticker and ML retrain, which conflicts with a switchable module. About 1–1.5 days with tests.
- **Option B, recommended for week 1:** a procurement-owned registry such as `shared/procurement/commodities.ts` with its own `FuturesProduct` objects. The parts it reuses are already root-generic:
  - `DatabentoRoot = string` (`shared/marketdata.ts:11`), and `ingestDatabento` queries `${root}.FUT` with parent symbology on GLBX (`ingest.ts:122`).
  - `prepareContracts(…, product = futuresProduct(root))` and `rollDateFor(…, opts.product)` in `server/quant/data/continuous.ts` accept an explicit product.
  - `seasonalityDetail(args)` (`server/quant/run/analyze.ts:224`) is a pure function of `series`. Its only coupling is the `metal: AssetId` field; widen it to `string` in a procurement DTO.
  - The UI then composes `SeasonalPattern`, `PerYearOverlay`, `WindowStatsTable` and `SeasonalReturnsHeatmap` from `src/charts`. `SeasonalityView` inside SeasonalityPage is not exported; copy its 50 lines.
  - Effort about 0.75–1 day. Fully isolated behind the module flag.
- **Sugar (SB) caveat:** SB is ICE IFUS, not GLBX. The CF `scripts/backfill-softs.ts` header says IFUS has **no continuous/parent symbology (probed 2026-07-02)** and needs specific-contract assembly. Paloma's ingest cannot pull SB unchanged.

## 5. CommodityFutures adapters

| File | Path | LOC | Imports | Endpoint / key | Own test |
|---|---|---|---|---|---|
| usda-wasde.ts | `C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts` | 185 | `../types` (FundamentalRelease), `./standardize` | USDA OCE WASDE CSV, no key; `parseCsv`, `parseWasde(rows, WasdeSelect)`, `wasdeReleases`, `fetchWasdeFundamental` | **none** (referenced by `lib/data/external-funds.test.ts`, `scripts/backfill.ts`) |
| usda-nass.ts | `…\lib\data\usda-nass.ts` | 194 | `../types`, `./usda-asb` | `https://quickstats.nass.usda.gov/api`, USDA_NASS_API_KEY; `fetchNassRecords`, `parseNassMonthly`, `normalizeNassYoY`, `fetchNassFundamental` | `usda-nass.test.ts` (72) |
| fas-esr.ts | `…\lib\data\fas-esr.ts` | 107 | `../types`, `./standardize` | `https://apps.fas.usda.gov/OpenData/api/esr`, FAS_API_KEY (**missing**); `parseEsrSeries(rows, field, lagDays=8)`, `esrReleases`, `fetchEsrFundamental` | **none** |
| usda-ams.ts | `…\lib\data\usda-ams.ts` | 175 | `../types`, `./standardize` | `https://marsapi.ams.usda.gov/services/v1.2` (USDA_AMS_API_KEY) + `https://mpr.datamart.ams.usda.gov/services/v1.1`; `fetchMarsReport`, `parseMarsSeries`, `fetchAmsFundamental`, `fetchDatamartCutout` | `usda-ams.test.ts` (154), stubs `fetch` via `vi.stubGlobal`, so it runs offline |
| usda-asb.ts | `…\lib\data\usda-asb.ts` | 113 | none | NASS release calendar ICS `https://www.nass.usda.gov/Publications/Calendar/calendar.ics`; `parseAsbCalendar`, `asbPubTimestamp`, `ASB_REPORT_SUMMARY` | `usda-asb.test.ts` (50) |
| md2pdf.ts | `…\scripts\md2pdf.ts` | 140 | `playwright` (chromium), node fs/path | Markdown subset to branded PDF via `page.pdf` | none |
| standardize.ts (dependency) | `…\lib\data\standardize.ts` | 105 | — | `standardizeLevels`, `LeveledObs` | — |

- **Standalone vitest:** CF `vitest.config.ts` includes `lib/**/*.test.ts`, environment `jsdom`, setup `./vitest.setup.ts` (`@testing-library/jest-dom/vitest`). The three tests import only `vitest` and their adapter. Expected to run with `npx vitest run lib/data/usda-nass.test.ts lib/data/usda-ams.test.ts lib/data/usda-asb.test.ts` from the CF root (vitest ^4.1.9). **Not executed this session** because the rules are read-only and vitest writes a cache.
- **Porting to Paloma:**
  - Paloma vitest ^4.1.11 uses `environment: 'node'` and includes `server/**/*.test.ts`, so the tests run there unchanged (they need no DOM).
  - `FundamentalReleaseSchema` is **zod 3** in CF (`"zod": "^3.24.1"`) but **zod 4** in Paloma (`^4.6.5`). The simple `z.object` schema is compatible, but re-check it.
  - `md2pdf.ts` imports `playwright`. Paloma has `@playwright/test ^1.63.0`, so switch the import to `@playwright/test`'s `chromium` or add `playwright`.
  - Paloma already has `server/quant/types/index.ts:32` describing a USDA FundamentalRelease. The type slot already exists, and the registry comment says "fundamental factor is neutral by design (F = 0)".

## 6. Data catch-up status

| Source | Repo | As-of | Staleness on 2026-11-08 |
|---|---|---|---|
| CF `data/store.json`, `opportunities.json`, `ml.json`, `validation.json` | CF | 2026-07-31 | about 100 days |
| CF ZC contracts (`data/contracts/ZCZ26.json` last bar 2026-07-28) | CF | 2026-07-28 | 103 days |
| CF AI briefs `data/analysis/ZC.out.json` etc. (keys: instrumentId, stance, looksLikeBuy, alignsWithFundamentals, thesis, supporting, risks, confidence, newsRefs) | CF | asOf 2026-07-31 | about 100 days. **Schema reusable for the "AI: does data align with purchase window?" verdict.** |
| CF softs cache `data/.bars-cache-softs` (167 files, SB 36, latest SB-2027-07, mtime 2026-07-31) | CF | 2026-07-31 | about 100 days |
| Paloma `contract_bars` / `databento_pulls` | PA | 2026-10-08 | 31 days. Metals/BTC only (roots GC, MGC, SI, SIL, PL, PA, HG, MHG, BTC, MBT). |
| Paloma `cot_positions` | PA | — | markets GOLD, SILVER, PLATINUM, PALLADIUM, COPPER, BTC only |

CF contract coverage for candidate commodities: **ZC 83, ZW 83, ZS 116, LE 100, HE 133, GF 132, SB 36 (softs cache), ZM 0, KE 0, ZL 0, KC 0 (KC is in the softs cache family; not counted)**. `ZM` has contract rules in `lib/universe/contracts.ts:260` but is absent from `lib/universe/registry.ts` and has no data. Soybean meal, the largest feed input after corn, has **no** cached history anywhere. It needs a fresh Databento GLBX pull, or Yahoo `ZM=F` as a fallback.

CFTC disaggregated codes for new markets. These are **from memory and unverified**: CORN 002602, WHEAT-SRW 001602, WHEAT-HRW 001612, SOYBEAN MEAL 026603, SOYBEAN OIL 007601, SUGAR NO.11 080732. Verify each against Socrata dataset `72hh-3qpy` (the dataset `server/macro/cot.ts` already uses) before wiring.

## 7. Day-by-day plan (Mon 9 – Fri 13 Nov 2026)

**D1 (Mon): data and skeleton. Critical path.**
1. Databento probe with CF `scripts/databento-check.mjs` (same key). Then run `getCost` preflight for `ZC.FUT, ZW.FUT, ZM.FUT, KE.FUT` × {ohlcv-1d, statistics} from 2010 to today.
2. Raise Settings `databento.budget` and run backfills through `ingestDatabento`.
3. In parallel, catch up Paloma metals (31 days) with `incrementalRequests`.
4. Module flag: `settings.modules.procurement`, a filter in `router.tsx` / `nav.ts`, and a `src/features/procurement/routes.tsx` (lazy `page()` pattern as in `features/investor/routes.tsx`).
5. `shared/procurement/commodities.ts` registry (Option B), and SQLite migrations: `proc_requirements`, `proc_forecasts`, `proc_forecast_errors`, `proc_positions`, `proc_purchases`, `proc_approvals`, `proc_suppliers`.

**D2 (Tue): requirements and price forecasts.**
1. Simulated 12-month SMC requirement plan per commodity. Every figure is tagged **Modeled** (Chip tone `modeled`).
2. Python `ml/proc_forecast.py` on C:\Python313: seasonal-naive, drift, ETS, SARIMA, Theta (statsmodels), XGBoost quantile, mean ensemble. Rolling-origin backtest gives MAPE, sMAPE, MASE, bias, 80/95% coverage and pinball loss. Split-conformal intervals.
3. Write results to `proc_forecasts` / `proc_forecast_errors` through `ml/run.mjs --script`.

**D3 (Wed): windows, strategy and landed cost.**
1. Seasonality per commodity via `seasonalityDetail()`, plus seasonal windows and OOS from the existing engine.
2. Purchase-window scoring: seasonal edge + forecast-vs-forward-curve + COT positioning.
3. PuLP coverage optimizer (min expected cost s.t. monthly coverage within policy bands and a budget).
4. Landed cost: futures + basis + freight + insurance + PH tariff + PHP FX (FRED DEXPHUS-style FX or Yahoo `PHP=X`).
5. Port WASDE + NASS adapters into `server/procurement/fundamentals/` with their tests.

**D4 (Thu): UI.**
Pages: Overview (KeyFigure `Stat` tiles), Commodity detail (fan `TimeSeriesChart`, `SeasonalPattern` with buy windows, `ForwardCurveChart`), Forecast leaderboard (`DataTable` + `ReliabilityDiagram`/`AucByYear`-style error charts), Coverage ladder (**new**), Landed-cost waterfall (**new**), Approvals/Suppliers (`DataTable` + `Field`/`Input` forms, `Drawer` from portfolio).

**D5 (Fri): AI and polish.**
1. OpenRouter "alignment verdict" per purchase window, reusing the CF brief schema `{stance, looksLikeBuy, alignsWithFundamentals, thesis, supporting, risks, confidence}`.
2. CFO PDF via ported `md2pdf.ts`.
3. Docs, a guide page, Playwright smoke test and a demo script.
4. Buffer for whatever slipped.

## 8. Cut list (what goes first)

| # | Trigger | Cut / fallback | Demo impact |
|---|---|---|---|
| 1 | Any time pressure | **Drop sugar (SB)** from live data: IFUS needs the specific-contract path. Show SB from CF softs cache (to 2026-07-31) with a staleness chip, or Yahoo `SB=F`. | Low |
| 2 | Databento key invalid or over budget | ZC/ZW use CF `data/contracts` (to 2026-07-28) + Yahoo `ZC=F`/`ZW=F`/`ZM=F` front-month for the catch-up gap (Paloma already ingests Yahoo for `ml.yahooFullHistory.*`). Seasonal windows and curve reduce to front-month only. **ZM** becomes Yahoo-only. | Medium: label "Delayed / Yahoo" in Provenance |
| 3 | Databento OK but ZM/KE pull fails | Keep 3 commodities live (corn, wheat SRW, plus soybeans ZS from cache as a proxy); show ZM as an explicit empty state. | Medium |
| 4 | WASDE CSV URL changed / unreachable | Use NASS Quick Stats (key present) for stocks/production. Otherwise show the AI verdict on price/seasonal/COT only, with `NotConfiguredState` for fundamentals. | Low–medium |
| 5 | FAS ESR key missing (it is) | Cut export sales from week 1 (opt-in in CF anyway). | Low |
| 6 | statsforecast/Chronos install fails | Already avoided: plan uses statsmodels + xgboost (installed). Chronos becomes a "90-day roadmap" slide. | None |
| 7 | Python pipeline itself breaks | TS fallback in server: seasonal-naive + Holt-Winters (about 80 lines) + empirical-quantile intervals. Leaderboard shrinks to 2–3 methods. | Medium |
| 8 | UI time runs out | Cut order: waterfall becomes a `DataTable` cost breakdown; coverage ladder becomes `AllocationBar` per month; approvals become read-only seeded rows; PDF export becomes browser print. | Low–medium |
| 9 | OpenRouter fails | Use pre-generated briefs stored in DB (CF pattern `data/analysis/*.json`) marked with generation date. | Low |

## 9. Open points
- Live Databento validity, current cost, and IFUS entitlement are unverified.
- The CF vitest suite and the md2pdf port were not executed.
- numba/statsforecast compatibility with numpy 2.4.4 on Python 3.13 is unverified.
- CFTC codes are unverified.
- Whether the key's Databento plan covers CBOT history back to 2010 at the extrapolated cost is unverified.


## Sources
- Paloma ml/requirements.txt — file:///C:/Development%20Projects/Paloma/ml/requirements.txt (2026-11-08)
- Paloma ml/run.mjs interpreter resolution — file:///C:/Development%20Projects/Paloma/ml/run.mjs (2026-11-08)
- Paloma SeasonalityPage — file:///C:/Development%20Projects/Paloma/src/features/quant/pages/SeasonalityPage.tsx (2026-11-08)
- Paloma shared/universe.ts (AssetId union) — file:///C:/Development%20Projects/Paloma/shared/universe.ts (2026-11-08)
- Paloma quant registry (generated from UNIVERSE) — file:///C:/Development%20Projects/Paloma/server/quant/universe/registry.ts (2026-11-08)
- Paloma seasonalityDetail() — file:///C:/Development%20Projects/Paloma/server/quant/run/analyze.ts (2026-11-08)
- Paloma Databento ingest — file:///C:/Development%20Projects/Paloma/server/marketdata/databento/ingest.ts (2026-11-08)
- Paloma secrets store — file:///C:/Development%20Projects/Paloma/server/lib/secrets.ts (2026-11-08)
- Paloma env/key resolution — file:///C:/Development%20Projects/Paloma/server/lib/env.ts (2026-11-08)
- Paloma shared chart library index — file:///C:/Development%20Projects/Paloma/src/charts/index.ts (2026-11-08)
- Paloma UI kit index — file:///C:/Development%20Projects/Paloma/src/ui/index.ts (2026-11-08)
- Paloma router and nav — file:///C:/Development%20Projects/Paloma/src/app/router.tsx (2026-11-08)
- CF usda-wasde.ts — file:///C:/Development%20Projects/CommodityFutures/lib/data/usda-wasde.ts (2026-11-08)
- CF usda-nass.ts — file:///C:/Development%20Projects/CommodityFutures/lib/data/usda-nass.ts (2026-11-08)
- CF fas-esr.ts — file:///C:/Development%20Projects/CommodityFutures/lib/data/fas-esr.ts (2026-11-08)
- CF usda-ams.ts — file:///C:/Development%20Projects/CommodityFutures/lib/data/usda-ams.ts (2026-11-08)
- CF usda-asb.ts — file:///C:/Development%20Projects/CommodityFutures/lib/data/usda-asb.ts (2026-11-08)
- CF md2pdf.ts — file:///C:/Development%20Projects/CommodityFutures/scripts/md2pdf.ts (2026-11-08)
- CF backfill-softs.ts (IFUS has no continuous symbology) — file:///C:/Development%20Projects/CommodityFutures/scripts/backfill-softs.ts (2026-07-02)
- CF vitest.config.ts — file:///C:/Development%20Projects/CommodityFutures/vitest.config.ts (2026-11-08)
- USDA WASDE consolidated CSV (URL pattern used by adapter) — https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv
- USDA NASS Quick Stats API — https://quickstats.nass.usda.gov/api
- USDA FAS OpenData ESR API — https://apps.fas.usda.gov/OpenData/api/esr
- USDA AMS MARS API — https://marsapi.ams.usda.gov/services/v1.2
- CFTC Disaggregated COT Socrata dataset 72hh-3qpy — https://publicreporting.cftc.gov/resource/72hh-3qpy.json
