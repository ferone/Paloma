# code:paloma-pipelines

## Title
Paloma data, quant, macro and ML pipelines: what it takes to add grains and softs and do 12-month procurement forecasting

## Summary
Paloma's pipelines are built around its universe file. Every domain (Databento roots, Yahoo symbols, quant registry, seasonals, COT markets, ML assets, macro driver sets) reads from shared/universe.ts. So adding ZC/ZW/KE/ZS/ZM/ZL is mostly a data change, but it has compile-time side effects (listed below). SB (ICE US) is NOT supported today.
- Databento: one dataset constant, DATABENTO_DATASET = 'GLBX.MDP3' (shared/marketdata.ts:16). It is hardcoded in all four client calls (server/marketdata/databento/client.ts). The history floor is one global value (2010-06-06). parseRawSymbol (server/marketdata/contracts.ts:42) only matches CME 1-digit symbols, so ICE raw symbols like 'SB  FMH0027!' would be dropped as spreads. CommodityFutures already has the port: lib/universe/datasets.ts groupByDataset, plus rawSymbolFor with the ICE branch verified 2026-07-02.
- Expiry rules: server/quant/universe/contracts.ts contractExpiry already covers ZC/ZW/ZS/ZM and SB, but NOT KE or ZL. Without them, rolls fall back to 'the 20th of the prior month' and contract rows get null last_trade/first_notice.
- Cost: real Databento spend so far is $14.59 over 858 pulls. Full-history ohlcv-1d cost $0.26 to $3.16 per root (GC $3.16, HG $1.75, SI $1.64). My estimate is about $1 to $3 per grain root, or $10 to $20 for all seven (medium-low confidence). Run the free `npm run data:estimate` before any paid pull.
- Quant engine: per root it builds .out, .cal.0-1, .cal.1-2 and .fly.0-1-2, plus all-pairs roll-clean seasonal spreads. It scores z, OU half-life, carry, a structural gate, walk-forward OOS, verdicts and qtRank, and runs a point-in-time simulation. Seasonal windows already carry a side ('long'/'short'), so a buyer's purchase-window calendar is findSeasonalWindows on <root>.out filtered to side==='long'. The fundamentals hook exists, but buildAsOf passes [] so it does nothing today.
- ML: one 20-day direction model per asset (xgboost or torch logit, picked by nested selection), plus an XGB regressor on y_ret. Validation is a purged expanding walk-forward by year with a circular-shift permutation gate and a Bonferroni correction (ML_TEST_COUNT = ASSETS.length). The horizon is hardcoded twice: ML_HORIZON=20 in shared/ml.ts and H=20 in ml/features.py. Fold metrics: AUC, hit, Brier, RMSE, IC. There is no MAE, MAPE or pinball loss. Current state: gold run #31 (2026-11-07) FAILED, AUC 0.578.
- Macro: there is a FRED catalog (server/macro/catalog.ts FRED_SERIES), but no Philippine peso series exists on FRED (DEXPHUS is a 404). Verified FRED series: PBARLUSDM (barley, monthly $/mt, Sep 2026 = 125.1), PSMEAUSDM (soymeal, monthly, Sep 2026 = 488.3) and DDFUELUSGULF (Gulf ULSD diesel, daily, 2026-11-03 = $4.525/gal). The COT market list is derived from UNIVERSE[a].cot (data only). Scorecard stances are written from an investor's view (tailwind = price up), so they need flipping for a buyer.
- Jobs: the registry is in memory (registerJob). The schedule lives in the settings key 'scheduler' (default 22:30 UTC on weekdays). Runs are recorded in job_runs. OFFLINE=1 or SCHEDULER=0 disables the scheduler. There is no module on/off mechanism anywhere: no feature flags in settings, nav or router.
- Performance: quant:recompute takes 31 s at 78 instruments and 80 s at 145 (CLAUDE.md's '~35 s' is out of date). Seven more roots will push it past 2 to 3 minutes. ml:train takes 5 to 12 minutes per asset (48 minutes for 6 assets plus infer).
Recommendation: build procurement as its own switchable domain (server/procurement, shared/procurement.ts, a 'procurement:*' artifact family, migrations 080+). Reuse the marketdata, quant/seasonality, validation and macro primitives. Don't add the grains to ASSETS until the class-wide side effects (Bonferroni, driver sets, regimes, portfolio, colours) are handled, or add an `assetClass: 'agri'` with an explicit module guard.

## Key numbers
- Databento total spend to date: 14.588 USD [high] data/gold.db databento_pulls (read-only query) as of 2026-11-08
- Databento pulls recorded: 858 pulls [high] data/gold.db databento_pulls as of 2026-11-08
- Full-history ohlcv-1d cost per existing root: 0.26-3.16 USD per root (PA 0.26 to GC 3.16 (includes re-pulls)) [high] databento_pulls grouped by root/schema as of 2026-11-08
- Estimated ohlcv-1d backfill cost for ZC,ZW,KE,ZS,ZM,ZL (2010-2026): 6-20 USD (1-3 USD per root) [low] Extrapolated from metals spend; confirm with npm run data:estimate as of 2026-11-08
- quant:recompute duration: 80.3 seconds at 145 instruments (31.6 s (78 instr) to 110 s (137 instr)) [high] quant_runs table as of 2026-10-03
- ml:train duration per asset: 4.7-12.0 minutes [high] ml_runs ids 25-31 as of 2026-11-07
- Full ML train+infer for 6 assets: 48 minutes wall [high] data/ml-full-gpu.time as of 2026-10-03
- ML horizon (hardcoded): 20 trading days [high] shared/ml.ts ML_HORIZON; ml/features.py H
- Bonferroni alpha after adding 7 commodities: 0.0038 p threshold (0.0083 today (6 assets) -> 0.05/13) [high] shared/ml.ts ML_TEST_COUNT = ASSETS.length
- Latest gold ML run: failed, AUC 0.5782 [high] ml_runs id 31 as of 2026-11-07
- Default Databento budget per pull: 1 USD [high] server/lib/env.ts databentoBudget; CLAUDE.md
- FRED barley global price: 125.105 USD/mt [high] https://fred.stlouisfed.org/series/PBARLUSDM as of 2026-09
- FRED soybean meal global price: 488.27 USD/mt [high] https://fred.stlouisfed.org/series/PSMEAUSDM as of 2026-09
- US Gulf Coast ULSD diesel: 4.525 USD/gal [high] https://fred.stlouisfed.org/series/DDFUELUSGULF as of 2026-11-03
- Grain pointValue (ZC/ZW/KE/ZS): 50 USD per 1 cent/bu [high] CommodityFutures lib/universe/specs.ts
- ZM pointValue: 100 USD per 1 USD/short ton [high] CommodityFutures lib/universe/specs.ts
- SB pointValue: 1120 USD per 1 cent/lb [high] CommodityFutures lib/universe/specs.ts
- ZL pointValue: 600 USD per 1 cent/lb [medium] 60,000 lb contract (not verified in session)

## Recommendations
- Build procurement as its own domain that can be switched on and off: server/procurement/router.ts mounted in server/routes/index.ts behind a new setting such as settings key 'modules.procurement' (none exists today), shared/procurement.ts, src/features/procurement/routes.tsx plus a conditional nav entry, migrations in a new reserved range (080-089), and artifacts 'procurement:*' added to shared/artifacts.ts ARTIFACTS.
- Do not add the grains to shared/universe.ts ASSETS without handling the class-wide side effects. ML_TEST_COUNT tightens Bonferroni for the metals, DRIVER_SETS/REGIMES_BY_CLASS/ASSET_CLASS_LABEL need an 'agri' entry, the UNIT_WORD/SIZE_UNIT records must widen, portfolio/ML/macro loops iterate every asset, and CSS colour vars are needed. Alternative: a separate PROCUREMENT_UNIVERSE that reuses FuturesProduct and feeds DATABENTO_ROOTS and the quant registry through explicit concat functions.
- Before the demo, add KE and ZL to the ZC/ZW/ZS/ZM case in server/quant/universe/contracts.ts contractExpiry. Without it rolls fall back to the 20th of the prior month and contract rows get null expiries.
- Add CBOT ('.CBT') to Exchange/YAHOO_SUFFIX and verify the Yahoo suffix with one live quote (e.g. ZCZ26.CBT) before relying on listed-month curves.
- Run the free estimate first: npm run data:estimate -- roots=ZC,ZW,KE,ZS,ZM,ZL start=2010-06-06 schemas=ohlcv-1d. Then backfill ohlcv-1d only with windowMonths=12 and maxCost at about 1.2x the estimate. Leave statistics/open interest to the daily incremental (~90 s per month server-side).
- For sugar this week, use Yahoo SB=F or IMF monthly sugar and defer the IFUS.IMPACT ingest. That ingest needs FuturesProduct.dataset, a dataset parameter on DatabentoClient methods, a per-dataset history floor, and an ICE raw-symbol parser (port CommodityFutures lib/universe/datasets.ts groupByDataset and rawSymbolFor's IFUS branch).
- Use proxies for barley malt, palm oil and rice, which have no liquid CME futures: IMF monthly series on FRED. PBARLUSDM is verified; confirm the IMF ids for maize, wheat, sugar and palm oil before coding them. Label anything derived from them as Modeled.
- Get USD/PHP from Yahoo PHP=X (daily) or BSP. FRED has no daily or monthly PHP series (DEXPHUS returns 404). Add DDFUELUSGULF (verified) for inland freight and fuel.
- Build buyer purchase windows on top of findSeasonalWindows/seasonalWindowStats. Keep side==='long' on <root>.out and add an entry-discount objective (entry price vs average price over the coverage period). Validate it out of sample with the walkForwardSeasonal pattern, and show monthSummary (100 - pctPositive, median) as the buying calendar heat strip.
- Multi-horizon ML: make H a parameter in exportFeatures, matrixToCsv file names, ml/features.py H, purged_split, MIN_SHIFT (>= max(252, 2H)) and model_path. Add XGBoost reg:quantileerror q10/q50/q90. Add MAE, MAPE, pinball loss, interval coverage and MASE against random-walk and forward-curve baselines. Persist every forecast vintage in a new forecast_evals table so error is tracked live.
- Gate procurement forecasts on skill versus the forward curve and on interval calibration, not the 20-day AUC gate. Count assets x horizons in the multiple-testing family.
- Write a procurement driver set and regime reusing scorecard.ts DriverRule/buildRegime, but with a buyer-oriented stance (tailwind = cheaper to buy). Plug USDA/WASDE releases into the existing FundamentalRelease/buildAsOf funds hook, which today receives [].
- Plan compute for nightly runs: quant:recompute will grow from ~80 s to roughly 2-4 min with 6-7 more roots. Multi-horizon ML across 7 commodities is likely several hours, so schedule it as an overnight job (registerJob plus an entry in the saved scheduler job list) and keep ml.infer daily.
- Fill databento_pulls.job_run_id by passing the job_runs id from registry.runJob into IngestDeps.jobRunId, so the procurement cost audit trail is complete.

## Gaps
- Did not run data:estimate (it needs DATABENTO_API_KEY and a network call; read-only task), so grain backfill costs are extrapolated, not quoted. CBOT grain parent symbols include many calendar-spread instruments, which could raise cost.
- Exact IFUS.IMPACT history start not verified. Databento says 'over 6 years' as of 2025-06-18, implying about 2019.
- Yahoo month-contract suffixes for CBOT (.CBT) and ICE US (.NYB) not verified live.
- ZL contract specs (60,000 lb, pointValue 600, months F H K N Q U V Z) and KE specs (assumed identical to ZW) not verified against CME in this session.
- CFTC contract market codes for corn, wheat (SRW, HRW), soybeans, soymeal, soy oil and sugar No.11 not looked up. They must be confirmed on CFTC before adding cot specs.
- IMF/FRED ids for maize, wheat, sugar, palm oil, rice and coffee, and the PPI series (WPU012, PCU311119311119), not fetched. Only PBARLUSDM, PSMEAUSDM and DDFUELUSGULF were verified.
- Yahoo PHP=X and the BSP daily table were not tested as data feeds.
- Did not read run/analyze.ts beyond line ~630 (analyzeSeasonal), simulation/engine.ts internals, engine/verdict.ts details, the quant router empty-state logic in full, or the frontend pages that render seasonality, so UI reuse effort is unsized.
- Did not inspect the CommodityFutures USDA NASS/WASDE/AMS/FAS adapters in depth (only listed lib/data). Their reusability is assumed from file names.
- Whether Databento GLBX grain prices arrive in cents (display units) is assumed from CommodityFutures conventions, not checked against a fixture in Paloma.

## Reusable
- [copy-code] Cost-guarded Databento ingest (free estimate, budget cap, resumable windows, split-on-failure, pull ledger) — C:\Development Projects\Paloma\server\marketdata\databento\ingest.ts, cost.ts, client.ts, parse.ts; server\marketdata\jobs.ts: Add grain roots to the universe (or a procurement universe feeding DATABENTO_ROOTS). For ICE, add a dataset parameter to the DatabentoClient methods and a per-dataset floor in clampRange.
- [copy-code] Contract expiry calendar incl. ZC/ZW/ZS/ZM and ICE softs (SB, KC, CC, CT) plus the IFUS raw-symbol builder — C:\Development Projects\Paloma\server\quant\universe\contracts.ts (contractExpiry, rawSymbolFor): Add KE and ZL to the grain case. Use rawSymbolFor's IFUS branch to write an ICE parser for parse.ts.
- [copy-code] Roll-before-delivery continuous legs and term-structure curve view — C:\Development Projects\Paloma\server\quant\data\continuous.ts, stitch.ts; server\quant\run\compute.ts curvePoints/curveRegime: Build per-commodity c0..cN and forward curves for hedge-tenor choice and landed-cost forward pricing.
- [port-pattern] Seasonal window scanner, envelope, monthly-return matrix (purchase-window and buying-calendar basis) — C:\Development Projects\Paloma\server\quant\seasonality\findWindows.ts, windowStats.ts, monthlyReturns.ts, envelope.ts, util.ts: Keep side==='long' windows on outrights. Add an entry-discount objective using the same annotate/byYear helpers.
- [port-pattern] Walk-forward OOS validation and performance metrics — C:\Development Projects\Paloma\server\quant\validation\walkForward.ts, metrics.ts, regimes.ts, costModel.ts: Wrap purchase-window strategies and hedge rules to report OOS win rate, average savings and drawdown versus a 'buy evenly' benchmark.
- [port-pattern] Purged expanding walk-forward ML pipeline with nested family selection, circular-shift permutation gate, calibration and residual-quantile bands — C:\Development Projects\Paloma\ml\pipeline.py, models.py, features.py, device.py; server\ml\features.ts, data.ts, python.ts, service.ts: Parameterize H (21-252 trading days), add quantile targets and MAE/MAPE/pinball/coverage metrics, and store results per horizon.
- [port-pattern] Transparent driver scorecard and regime label — C:\Development Projects\Paloma\server\macro\scorecard.ts (DriverRule, buildScorecard, buildRegime, cotStance): Create an agri/procurement driver set (USD/PHP, diesel, crude, ENSO, COT MM) with buyer-oriented stances.
- [copy-code] FRED and CFTC COT adapters — C:\Development Projects\Paloma\server\macro\fred.ts, cot.ts, catalog.ts, service.ts refreshFred/refreshCot: Append FRED ids (PBARLUSDM, PSMEAUSDM, DDFUELUSGULF, IMF grain prices) and cot specs for the grain markets.
- [copy-code] Job registry and daily scheduler with job_runs audit — C:\Development Projects\Paloma\server\jobs\registry.ts, scheduler.ts, router.ts: registerJob('procurement.usda' | 'procurement.forecast' | 'procurement.recompute') from the procurement domain, and add the names to the saved schedule.
- [port-pattern] Artifact publish/read convention — C:\Development Projects\Paloma\shared\artifacts.ts; server\db\repo.ts writeArtifact/readArtifact: Add procurement:plan and procurement:forecasts Lite types keyed by asset, for the overview and AI context.
- [copy-code] Multi-dataset grouping and ICE dataset range lookup — C:\Development Projects\CommodityFutures\lib\universe\datasets.ts (groupByDataset); lib\data\databento.ts getDatasetRange(dataset): Port into Paloma's marketdata client so GLBX and IFUS roots are estimated and fetched per dataset.
- [copy-code] Grain/softs contract specs and crush-spread definitions — C:\Development Projects\CommodityFutures\lib\universe\specs.ts, registry.ts (hog crush 8 HE:3 ZC:1 ZM, cattle crush): Copy the specs into FuturesProduct entries, and the crush legs as feed-margin instruments for B-MEG/Monterey/Magnolia.

## Report
# How Paloma's data, quant, macro and ML pipelines work, and what to change for grains and softs procurement

Repo: `C:\Development Projects\Paloma`. Everything below comes from reading the code; it is read-only research and no files were changed. DB facts come from read-only SELECTs on `data/gold.db` on 2026-11-08.

## 1. How a futures root gets price history

### 1.1 Everything is generated from the universe file
- `shared/universe.ts` is the single source of truth. `UNIVERSE: Record<AssetId, AssetSpec>` holds the assets, and each `AssetSpec.futures: FuturesProduct[]` entry has root, name, exchange, yahoo, contractSize, pointValue, tickSize, activeMonths, seasonalMonths? and cashSettled.
- `futuresRoots()` feeds `DATABENTO_ROOTS` (`shared/marketdata.ts:9`), so a new root automatically appears in the CLI, the zod schemas, the incremental job and the quant registry.
- `Exchange = 'COMEX'|'NYMEX'|'CME'` and `YAHOO_SUFFIX` (`shared/universe.ts:24-25`) build the Yahoo month-contract symbol (`yahooContractSymbol`, e.g. `GCZ26.CMX`).

### 1.2 Databento backfill flow
**CLI** (`server/marketdata/cli.ts`). Arguments are `key=value` because npm swallows `--flags` on Windows.
- `npm run data:estimate -- roots=ZC,ZW start=2010-06-06 [end=] [schemas=ohlcv-1d,statistics]`: FREE, uses `metadata.get_cost`.
- `npm run data:backfill -- roots=ZC schemas=ohlcv-1d start=2010-06-06 windowMonths=12 maxCost=3 confirm=yes`: PAID. Without `confirm=yes` it only runs the estimate.
- `npm run data:incremental [maxCost=1]`: daily top-up.
- `npm run data:freshness`: coverage table.
- Unknown roots are rejected through `isDatabentoRoot`.

**Request parameters** (`server/marketdata/jobs.ts`, `backfillSchema`):
- `roots` must be in `DATABENTO_ROOTS`.
- `start` defaults to `DATABENTO_HISTORY_START = '2010-06-06'`.
- `end` is exclusive.
- `schemas` is `['ohlcv-1d','statistics']`.
- `maxCost` is optional.
- `windowMonths` is 1–24. Databento bills by data, not requests, so 12 is fine for ohlcv. Keep statistics at 1 month: it takes about 90 s per month server-side.

**Free estimate** (`server/marketdata/databento/cost.ts`):
- `estimate()` makes one `getCost` per (root, schema) for symbols `<root>.FUT` with `stype_in=parent`, run in parallel.
- `clampRange()` limits the window to `DATABENTO_HISTORY_START` and the dataset's available end.

**Budget cap** (same file):
- `costLimit(budget, maxCost)` uses an explicit `maxCost` if given (it may raise or lower the limit), otherwise `env.databentoBudget`. That is the settings key `databento.budget`, falling back to env `DATABENTO_BUDGET`, default $1 (`server/lib/env.ts`).
- `assertWithinBudget()` throws `OverBudgetError`.

**Ingest** (`server/marketdata/databento/ingest.ts`, `ingestDatabento`):
1. `getDatasetRange` is called, then the whole-request estimate is checked against the cap.
2. `monthlyWindows()` splits the range on Saturdays, so Sunday-evening bars stay with their Monday.
3. Each (root, window, schema) is skipped if `pullCovers()` shows an earlier pull already covered it, so resuming never pays twice.
4. Otherwise the window is re-estimated (free). It is refused if the running total would exceed the limit, then downloaded with `getRange`.
5. A failing large window is split in half recursively, down to about 35 days.
6. 422 `symbology_invalid` responses (product not yet listed) are skipped.
7. `applyChunk` writes the data and `recordDatabentoPull()` logs the pull.
8. After each root, `refreshFrontMonth(root, start-7d)` rebuilds `<root>.c.0` in `prices_daily`.

**Decoding** (`server/marketdata/databento/parse.ts`):
- Prices are fixed-point 1e-9 strings and timestamps are nanosecond strings (handled with BigInt).
- `decodeOhlcv` keeps outrights only, using `parseRawSymbol`.
- `foldWeekendBars` folds Sunday bars into Monday.
- `decodeOpenInterest` uses statistics `stat_type 9`, keyed to the session date in `ts_ref`.
- `decodeSymbology` is the fallback mapping through `symbology.resolve`.

**Tables:**
- `databento_pulls` (migration `031_marketdata_ingest.sql`): `id, job_run_id, root, schema, start, end, estimated_cost, records, rows_written, created_at`, indexed on (root, schema, end). `job_run_id` is never filled from the job runner: `IngestDeps.jobRunId` exists but `runJob` does not pass the id.
- `contracts` (030): `symbol PK (e.g. GCZ26), root, year, month, last_trade, first_notice`.
- `contract_bars` (030): `symbol, date, open, high, low, close NOT NULL, volume, open_interest, source`, with PK (symbol, date). Yahoo rows never overwrite Databento rows (`upsertYahooContractBars`).
- `prices_daily` (001): PK (symbol, date, source).

**Spend to date** (`databento_pulls`): $14.588 over 858 pulls. Per root (ohlcv / statistics):

| Root | ohlcv-1d | statistics |
|---|---|---|
| GC | $3.16 | $1.01 |
| HG | $1.75 | $1.85 |
| SI | $1.64 | $0.85 |
| PL | $0.46 | $0.29 |
| MGC | $0.55 | $0.38 |
| PA | $0.26 | $0.19 |
| SIL | $0.35 | $0.18 |
| BTC | $0.23 | $0.43 |

GC/SI/HG were pulled more than once, so these totals overstate a single full-history pull.

### 1.3 Continuous series and rolls (two separate implementations)
1. **Marketdata front month** (`server/marketdata/continuous.ts`):
   - `pickFronts` picks the highest open interest (volume when OI is missing) among contracts whose `firstNotice ?? lastTrade` is still ahead.
   - The front never rolls back to an earlier month.
   - Prices are unadjusted. The output is written as `<root>.c.0` (source `databento`).
2. **Quant legs** (`server/quant/data/continuous.ts`):
   - `prepareContracts` keeps active months only.
   - `rollDateFor`: physically settled contracts roll 3 CME business days before first notice (that is, before First Position Day). Cash-settled contracts roll `CASH_ROLL_BDAYS=5` business days before last trade. If the product is unknown, it falls back to the 20th of the prior month.
   - `buildContinuousLegs(…, 2)` builds c0/c1/c2 through `stitch.ts`.
   - `combineSeries` and `ratioSeries` build combinations only on dates where every leg has data.
   - Expiry dates come from `contractExpiry(product, month, year)` in `server/quant/universe/contracts.ts`, which is the single calendar the marketdata side also imports.

### 1.4 Yahoo daily path (`npm run data:yahoo`)
- `server/marketdata/yahoo.ts` `ingestYahoo` reads symbols from `yahooHistorySymbols()`. That covers every `futures[].yahoo`, `spot`, `displaySpot`, basis spot and rate, ETFs and miners, `MACRO_SYMBOLS` (DX-Y.NYB, ^TNX, ^VIX, SPY, TIP) and `^IRX`.
- It also pulls the listed months for the next 24 months (`listedContractMonths`) into `contract_bars` with source `yahoo`.
- To add a symbol, add it to the universe. There is no other registry.
- Separately, `server/ml/data.ts` `ML_SYMBOLS` and `server/macro/service.ts` `macroYahooSymbols()` fetch their own Yahoo inputs.

### 1.5 Adding ZC, ZW, KE, ZS, ZM, ZL (all on CBOT, dataset GLBX.MDP3), file by file

**`shared/universe.ts`**
- Add `CBOT` to `Exchange` and `YAHOO_SUFFIX` (`.CBT`; the suffix string still needs checking).
- Widen `PriceUnit` to include bushels and short tons; ZL and SB are quoted in ¢/lb.
- Widen `AssetClass` with a new class such as `'agri'`.
- Add the `AssetId`/`ASSETS`/`UNIVERSE` entries.
- Contract specs, from CommodityFutures `lib/universe/specs.ts`:

| Root | Quote | Contract size | pointValue | Tick | Active months |
|---|---|---|---|---|---|
| ZC | ¢/bu | 5,000 bu | 50 | 0.25 | H K N U Z |
| ZW | ¢/bu | 5,000 bu | 50 | 0.25 | H K N U Z |
| KE | ¢/bu | 5,000 bu | 50 | 0.25 | H K N U Z |
| ZS | ¢/bu | 5,000 bu | 50 | 0.25 | F H K N Q U X |
| ZM | $/short ton | 100 short tons | 100 | 0.1 | F H K N Q U V Z |
| ZL | ¢/lb | 60,000 lb | 600 (not verified) | — | F H K N Q U V Z (not verified) |

  KE is assumed to match ZW. Yahoo continuous symbols: `ZC=F ZW=F KE=F ZS=F ZM=F ZL=F`.

**`server/quant/universe/contracts.ts`**
- Add `KE` and `ZL` to the `case "ZC"/"ZW"/"ZS"/"ZM"` branch of `contractExpiry`: last trade is the business day before the 15th, first notice is the last business day of the prior month.

**Code that breaks at compile time once the types are widened (fix list):**
- `server/quant/universe/specs.ts` `SIZE_UNIT`. `GLOBEX_HOURS` is hardcoded for metals; CBOT hours include a 7:45–8:30 CT break.
- `server/macro/catalog.ts` `UNIT_WORD`
- `src/features/markets/components/RatioPanel.tsx` `UNIT_WORD`
- `shared/universe.ts` `ASSET_CLASS_LABEL`
- `server/macro/scorecard.ts` `DRIVER_SETS: Record<AssetClass, DriverSet>`
- `server/quant/validation/regimes.ts` `REGIMES_BY_CLASS`
- CSS `--asset-<id>` colours (`src/design/tokens.ts`, chart themes)

**Changes in behaviour:**
- `ML_TEST_COUNT = ASSETS.length`: going from 6 to 13 assets moves the Bonferroni alpha from 0.0083 to 0.0038, which can flip existing metal passes.
- `server/ml/service.ts` `inferAll` loops over every asset.
- `publishMacroArtifact` loops over every asset.
- Portfolio `universeInstruments`.
- `seasonal_drift` feature `classes` (it only applies to precious and industrial).
- `RELATIVE_VALUE_PAIRS`: the soy crush (ZS vs ZM+ZL) and corn/wheat would be new pairs. The CommodityFutures registry has hog crush (8 HE : 3 ZC : 1 ZM) and cattle crush.

**`server/quant/run/compute.ts`**
- `QUANT_SOURCE` text says COMEX.
- `structureCost` uses `SPECS[root].tickValue`. That is fine once the specs exist.

**Unit trap:** grains are quoted in cents. Databento prices arrive in exchange display units (for example ZC around 425.25 ¢/bu), and `pointValue` absorbs the unit. Never multiply by 100.

**Commands:**
1. `npm run data:estimate -- roots=ZC,ZW,KE,ZS,ZM,ZL start=2010-06-06 schemas=ohlcv-1d` (free)
2. `npm run data:backfill -- roots=… schemas=ohlcv-1d windowMonths=12 maxCost=<est×1.2> confirm=yes`
3. Leave statistics/open interest to the incremental job.
4. `npm run data:yahoo`
5. `npm run quant:recompute`

### 1.6 SB (ICE US, IFUS.IMPACT): NOT supported today
- `DATABENTO_DATASET` is one constant, used in `client.ts` `getCost`, `getDatasetRange`, `getRange` and `resolveInstrumentIds`.
- `estimate()` returns `dataset: DATABENTO_DATASET`.
- `clampRange` uses the GLBX floor of 2010-06-06. IFUS history starts around 2019: Databento announced it on 2025-06-18 with "over 6 years" of history. Confirm the exact start with `metadata.get_dataset_range`.
- `parseRawSymbol`/`outrightRegex` reject ICE raw symbols (`"SB  FMH0027!"`).
- Paloma's own quant `rawSymbolFor` already has the verified IFUS branch (`server/quant/universe/contracts.ts:370`), but ingest does not use it.
- `pairs.ts` and `registry.ts` stamp `dataset: GLBX` on every instrument.

What SB needs:
1. A per-root dataset field (e.g. `FuturesProduct.dataset`).
2. `DatabentoClient` methods that take a dataset parameter.
3. A per-dataset history floor.
4. An ICE outright parser in `contracts.ts`/`parse.ts`.
5. `ICEUS` in `Exchange` with Yahoo suffix `.NYB` (not verified). The Yahoo front is `SB=F`.
6. Porting CommodityFutures `lib/universe/datasets.ts` (`groupByDataset`) and its `getDatasetRange(dataset)` (`lib/data/databento.ts`).

ICE holidays are not modelled: `weekdaysOnly`, `ICE_CAVEAT`. For the CFO demo, use Yahoo `SB=F` or the IMF monthly sugar series and build the IFUS path later.

## 2. What the quant engine computes, and how seasonal windows become purchase windows

**Pipeline:** `server/quant/run/compute.ts` `computeQuant(MarketInput)` is pure. The IO and the persist step are `service.ts` `computeAndPersist`; it runs in a worker thread (`worker.ts`/`worker-boot.mjs`), and `npm run quant:recompute` calls it.

**Instruments per root** (`universe/registry.ts` `structures`):

| Id | Formula |
|---|---|
| `X.out` | c0 |
| `X.cal.0-1` | c0 − c1 |
| `X.cal.1-2` | c1 − c2 |
| `X.fly.0-1-2` | c0 − 2c1 + c2 |

- Pairs (`pairs.ts`): `<id>.ratio` and a `<id>.spread` dollar spread.
- Roll-clean seasonal pair spreads (`universe/seasonal.ts`): `allPairsSeasonalSpecs`, every ordered pair of seasonal months, with `backYearOffset` for pairs that cross the year end. Assembled by `data/seasonalSpread.ts` `assembleMetalSeasonal`.
- Cash-and-carry `basis` (`data/basis.ts`, `run/basis.ts`), for cash-settled roots only.

**Per instrument** (`run/analyze.ts` `analyzeContinuous`):
- Signal: `scoreAsOf` z-score, score and tier (`engine/score.ts`, `zscore.ts`).
- OU fit and tradability: `engine/ou.ts`, with half-life bounds from `QT_CONFIG`.
- Carry and curve: `carryRead`, `carryLensFor`.
- Structural-move gate: `regimeFilter.ts`, 60-day band, 2.5σ.
- OOS validation:
  - seasonal-window walk-forward for outrights and calendars (`validation/walkForward.ts` `walkForwardSeasonal`; passes with at least 3 OOS years, net win rate ≥ 0.6, avg > 0, |t| ≥ 1.5);
  - z-fade walk-forward for flies, ratios and inter spreads (`flyWalkForward.ts`);
  - regime robustness (`regimes.ts`).
- Costs: `structureCost`, $5 per contract plus one tick.
- Decisions: `decideVerdict` (conservative/aggressive), `assembleDecision` (lenses: statistical, seasonal, fundamental, volatility, ML, news).
- Trade plan and half-Kelly: `opportunities/tradePlan.ts`.
- Ranking: `buildQtOpportunity` gives `qtRank`.
- Simulation: `simulation/engine.ts` `runSimulation` is a point-in-time replay (stride 21 bars, 10-year lookback), with gate ablation (`validation/qtGates.ts`).

**Persistence** (migration `020_quant.sql`):
- `quant_runs`
- `quant_instruments` (`detail` = InstrumentDetail JSON, `seasonality` = SeasonalityDetail JSON)
- `quant_reports`, with names `opportunities`, `relative-value:<key>`, `curve:<root>`, `backtest:<asset>:<mode>`, `gates:<asset>`
- The artifact `quant:snapshot`.

**API** (`/api/quant`): `/snapshot`, `/opportunities`, `/instruments`, `/instrument/:id`, `/seasonality/:id`, `/relative-value`, `/backtest`, `/gates`, `POST /recompute`, `/curve/:root`.

**How seasonal windows are represented:**
- `seasonality/windowStats.ts` `seasonalWindowStats(series, entryDoy, exitDoy, {side, pointValue, originDoy})` returns `SeasonalWindowStats`: `entryDoy, exitDoy, side, years, winRate, avgPnl, medianPnl, stdPnl, best, worst, avgMae, avgMfe, profitFactor, tStat, perYear[{year, entryDate, exitDate, pnl, mae, mfe}]`. Same-year windows only.
- `findWindows.ts` `findSeasonalWindows` scans day-of-year entries (step 5) against durations of 15/20/30/45/60 days for both sides, filters by win rate and number of years, and ranks by winRate·|t|.
- `analyze.ts` `priorWindows()` runs it on prior seasons only (look-ahead safe), with minWinRate 0.7 and top 12. `helpers.ts` `windowView` turns each result into `SeasonalWindowView` (shared/quant.ts:178), adding `entryLabel`, `exitLabel` and `active`.
- `seasonalityDetail()` builds:
  - the envelope (p10/25/50/75/90 plus mean by day of year), `rebasePct` for outrights and ratios;
  - per-year paths;
  - the monthly matrix (`monthlyReturns.ts`: cells plus per-month `pctPositive/median/avg/best/worst`);
  - the windows and the OOS result.
- Other reusable helpers: `convergenceWindows.ts` (band-crossing guard), `heatmap.ts` `winPnlHeatmap`, `expiryAxis.ts`, `exclude.ts` `excludeSeasonYears`.

**Reuse for the buyer side:**
- Purchase windows: call `findSeasonalWindows` on `<root>.out` (or a landed-cost series) and keep `side==='long'` only. For a buyer, a better objective is "price at entry versus the average price over a coverage period". That means a new stat function, e.g. `entryDiscountStats`, built on the same `annotate`/`byYear` utilities in `seasonality/util.ts`, then OOS-validated with the `walkForwardSeasonal` pattern.
- Buying calendar: `monthSummary` already gives, per calendar month, the share of years the price fell (`100 − pctPositive`) and the median return. That is a "cheapest months to buy" heat strip.
- Fundamentals hook: `FundamentalRelease` (types/index.ts), `engine/fundamentals.ts` `fundFactor`, and `features/buildAsOf` are wired, but `analyze.ts` calls `buildAsOf(asOf, prices, [])`. The `funds` argument is where USDA/WASDE releases would plug in, as CommodityFutures did.

## 3. ML

**Contracts:** `shared/ml.ts`
- `ML_HORIZON=20` trading days.
- `ML_GATE`: p 0.05 Bonferroni-adjusted, AUC 0.55, hit 0.52, minTestYears 3, minTrainYears 5, recent 2 years with AUC ≥ 0.5.
- `ML_TEST_COUNT=ASSETS.length`.
- `FEATURES` catalogue: momentum 5/20/60/120, rv20/60, volvol, MA distance, RSI, pair z, DXY, 10y, VIX, SPY, ETF volume z, day-of-year sin/cos, `seasonal_drift`, FRED real yield/breakeven/broad dollar/GVZ, COT MM z, OI z/chg/divergence, curve spread z, fly z, carry slope. Filtered per asset by `featuresFor`.

**Feature build** (TypeScript): `server/ml/features.ts` `buildFeatureMatrix`
- Look-ahead rules: FRED lagged one day, COT used strictly after publication, OI strictly from d+1.
- Labels: `yRet = lp[i+H] − lp[i]`, `yUp = yRet > 0`.
- `server/ml/data.ts` `loadFeatureMatrix` / `exportFeatures` write `data/ml/features_<asset>.csv` and `.meta.json`. `ensureYahooHistory` pulls history from 2000.

**Python** (`ml/pipeline.py`, with `features.py` H=20, `models.py`, `device.py`):
- Families: `gb` (XGBoost hist, 150 rounds) and `logit` (torch L2, C=0.1), chosen by nested selection (`select_family`, inner 3 years).
- Regressor: `make_reg`, XGB on `y_ret`.
- Validation: purged (last H rows) expanding walk-forward by calendar year (`fold_plan`, `purged_split`).
- Permutation test: circular shifts of at least 252 rows (`MIN_SHIFT`); `default_n_perm` gives at least 4/alpha_adj.
- `gate()`, calibration bins, Wilson band (`p_band`), permutation importance.
- `residualQuantiles` q10/q90 give the `lower`/`upper` move band.
- Commands: `train|infer|version --asset --data-dir --n-tests --n-perm --device --fast`. Output is `PROGRESS` lines and `RESULT <path>` (`server/ml/python.ts` `runPipeline`). The model is saved to `data/ml/model_<asset>.joblib`.

**Storage and API:**
- Tables `ml_runs` and `ml_predictions` (050, CHECKs relaxed in 070). `ml_predictions` already has `horizon_days, p_up, p_up_low/high, expected_move, lower, upper`.
- The artifact is `ml:predictions` (`server/ml/repo.ts` `publishArtifact`).
- Jobs `ml.train` (params `{metal}`) and `ml.infer` (retrains when the model is more than 7 days old: `MAX_MODEL_AGE_DAYS`).
- API `/api/ml/{status,predictions,runs,runs/:id,train,infer}`.
- CLI: `npm run ml:export|ml:train [asset]|ml:infer|ml:test`.
- Python deps: numpy 2.2.3, pandas 2.2.3, scikit-learn 1.6.1, xgboost 3.1.3, torch ≥ 2.5.

**What 1–12-month horizons, quantiles and per-horizon error metrics need:**
1. Thread H through the code: `buildFeatureMatrix({horizon})` already accepts it, but `exportFeatures` does not pass it. Then `matrixToCsv` file naming (`features_<asset>_h<H>.csv`), the hardcoded `features.py H`, `purged_split(h=H)`, `MIN_SHIFT` (needs to be ≥ max(252, 2H)), `model_path`, and the `PyTrainResult.horizon` ingest. Horizons in trading days: 21, 42, 63, 126, 189, 252.
2. Targets: `y_ret` exists. Add quantile targets with XGBoost `reg:quantileerror` (supported in xgboost ≥ 2.0) for q10/q50/q90, or use conformal intervals from walk-forward residuals.
3. Metrics: a fold currently has `auc, hit, brier, baseRate, baselineAuc, baselineHit, rmse, ic`. Add MAE, MAPE/sMAPE, pinball loss per quantile, interval coverage (and Winkler score), directional hit at horizon, and skill against the random-walk and seasonal-naive baselines (Theil's U / MASE). Store them per (asset, horizon).
4. Overlapping labels: at 252-day horizons a calendar-year test fold is almost entirely overlap. The purge must be H rows. With 5 training years, each test year only has about 1 year of independent samples; it will be untested or weak, so state that honestly.
5. Gating for buyers: the AUC gate fits short-horizon direction. Procurement should gate on skill versus the forward curve (the futures price is itself the market's forecast) and on interval calibration.
6. Bonferroni: the family size must count assets × horizons, or the gate is too lenient.

**Runtimes (from DB and logs):** `ml_runs` gold 6.5 min, silver 9.3, platinum 7.8, palladium 4.7, copper 12.0, btc 5.5. Full 6-asset train plus infer took 48 min wall (`data/ml-full-gpu.time`, RTX 5080, trees on CPU). At 6 horizons × 7 commodities, expect several hours per full retrain; it has to be a scheduled overnight job.

## 4. Macro

**FRED:**
- `server/macro/catalog.ts` `FRED_SERIES: MacroSeriesMeta[]` currently has: DFII10, T10YIE, DGS10, DGS2, DTWEXBGS, DFF, CPIAUCSL, M2SL, VIXCLS, BAMLH0A0HYM2, GVZCLS, INDPRO.
- `DERIVED_SERIES`: CPI_YOY, M2_YOY, CURVE_2S10S, pair ratios, DXY, INDPRO_YOY, QQQ.
- `SERIES_CLASSES` restricts a series to certain classes.
- `fred.ts` `fetchFredSeries` uses the JSON API with a key, or the keyless `fredgraph.csv`.
- `service.ts` `refreshFred` fetches `FRED_SERIES.filter(seriesActive)` from 2000 into `macro_series`; derived series are built in the `derived` array.

**How to add a series:** append to `FRED_SERIES`, optionally tag it in `SERIES_CLASSES`, and add derived builders in `refreshFred`.

**Candidate series:**
- Verified 2026-11-08:
  - PBARLUSDM: barley, $/mt monthly, Sep-2026 = 125.105.
  - PSMEAUSDM: soybean meal, $/mt monthly, Sep-2026 = 488.27.
  - DDFUELUSGULF: Gulf ULSD, $/gal daily, 2026-11-03 = 4.525.
- Not verified, confirm before use: IMF monthly prices on FRED for maize, wheat, soybeans, sugar, palm oil, rice and coffee (e.g. PMAIZMTUSDM, PWHEAMTUSDM, PSUGAISAUSDM, PPOILUSDM); PPI grain and feed series (WPU012, PCU311119311119).
- **Philippine peso:** `DEXPHUS` returns 404, and so do `CCUSSP02PHM650N` and `CCUSMA02PHM618N`. FRED has only annual PHP series (XRNCUSPHA618NRUG). Use Yahoo `PHP=X` (daily) or the Bangko Sentral daily table (bsp.gov.ph `day99_data`); both unverified as feeds.

**COT:**
- Market keys come from the universe: `COT_MARKETS` (`shared/marketdata.ts:26`) and `cotMarkets()` (`service.ts:92`).
- `cot.ts` `COT_FAMILIES` (disagg `72hh-3qpy`, tff `gpe5-46if`) selects by exact CFTC contract code.
- Tables: `cot_reports`, `cot_positions` (073).
- Adding corn, wheat, soy and sugar means adding `cot: {report:'disagg', code, market}` to each AssetSpec. Codes must be looked up on CFTC; commonly cited ones like corn 002602 and soybeans 005602 were not verified here.

**Scorecard and regime:**
- `scorecard.ts` `THRESHOLDS` and `DriverRule {id, seriesId, label, rule(), evaluate()}` sets per class (`DRIVER_SETS`).
- `buildRegime` reads real yields, the dollar (±1.5% over 3 months) and risk (VIX ≥ 22 or HY z ≥ 1).
- `cotStance`: 85th / 15th percentile.
- Stances are written for a long investor ("tailwind" = price up).
- A procurement macro regime can reuse the DriverRule/stance machinery, but needs:
  - an `agri` driver set: USD/PHP, broad dollar, Gulf diesel, crude, freight (the Baltic indices are not on FRED), La Niña/ENSO, COT managed money;
  - a buyer stance (tailwind = cheaper to buy);
  - an `agri` entry in `REGIMES_BY_CLASS`.

## 5. Jobs scheduler (`server/jobs`)
- `registry.ts`: `registerJob(name, description, fn(ctx, params))` stores jobs in an in-memory map. `runJob` allows one run per name (`JobBusyError`) and writes a `job_runs` row through `db/repo.ts` `startJob`. `ctx.progress` and `ctx.log` are kept in live status, and the logs go into `detail` JSON.
- Jobs are registered when each domain's router is imported: `marketdata/jobs.ts` `registerMarketdataJobs`, `macro/jobs.ts`, `ml/router.ts`, `quant/router.ts` (`quant.recompute`), `portfolio/service.ts`.
- `scheduler.ts`:
  - `DEFAULT_SCHEDULE` = enabled, 22:30 UTC, skip weekends, jobs `marketdata.yahoo → marketdata.databento.incremental → macro.refresh → quant.recompute → ml.infer → portfolio.nav`.
  - Config is in settings key `scheduler`; the last run is in `scheduler.lastRun`.
  - `tick` runs every 60 s and executes jobs sequentially (polls every 2 s, 6 h timeout). Unknown names are skipped and reported in `unknownJobs`.
  - `schedulerAllowed` returns false when `OFFLINE=1` or `SCHEDULER=0`.
- API:
  - `GET /api/jobs`, `POST /api/jobs/:name/run` (body = params)
  - `GET/PUT /api/marketdata/schedule` (PUT is admin-gated in `routes/index.ts`)
  - `POST /api/marketdata/schedule/run`
  - `GET /api/marketdata/jobs/runs`
- **Registering a USDA refresh:** in `server/procurement/jobs.ts`, call `registerJob('procurement.usda', …)` from a `registerProcurementJobs()` that the domain router invokes. Mount the router in `server/routes/index.ts`, add the name to the saved schedule, and add a freshness `DATASETS` entry in `marketdata/freshness.ts`. The registry has no notion of modules, so a disabled module should simply not register its jobs or mount its router.

## 6. Artifact conventions
- `shared/artifacts.ts` `ARTIFACTS` = `portfolio:summary`, `quant:snapshot`, `ml:predictions`, `macro:dashboard`. Each has a small Lite type (`QuantOpportunityLite`, `MlPredictionLite {instrumentId, asset, horizonDays, pUp?, pConverge?, expectedMove?, validationStatus, asOf}`, `MacroDashboardLite`, plus `byAsset` on the macro artifact).
- Writers use `writeArtifact(name, data)`, which upserts the `artifacts` table (001). Readers use `readArtifact(name)`, which passes the payload through `upgradeArtifact` (a one-release shim that renames `metal`→`asset` and `byMetal`→`byAsset`).
- Server readers: `overview/router.ts`, `ai/context.ts`, `ai/service.ts`, `ai/assistant/*`, `quant/service.ts` (reads ML), `marketdata/router.ts` (`/export/artifact/:name`, `/artifacts`, research pack).
- Pages never read artifacts directly. They call domain APIs (`/api/overview` aggregates the four) through axios plus TanStack Query.
- New procurement artifacts (e.g. `procurement:plan`, `procurement:forecasts`) should be added to `ARTIFACTS` with Lite types and `asset` keys.

## 7. Existing forecast-evaluation and metrics code
- `server/quant/validation/metrics.ts`: `performance(pnls)` returns trades, wins, winRate, totalPnl, avgPnl, stdPnl, per-trade Sharpe, profitFactor (capped at 999), tStat, maxDrawdown. Also `equityCurve` and `maxDrawdown`.
- `validation/walkForward.ts` `walkForwardSeasonal` gives OOS trades and status. Also `flyWalkForward.ts`, `regimes.ts` `regimeRobustness`, `qtGates.ts` `ablateGates`, `capacity.ts`, `costModel.ts` `netPnl`.
- `ml/pipeline.py`:
  - `walk_forward` fold metrics: `auc` (`safe_auc`), `hit`, `brier` (`brier_score_loss`), `baselineAuc`/`Hit`, `rmse` (`mean_squared_error`), `ic` (`spearman`).
  - `summarize`, `recent_auc`, `calibration_bins`, `wilson`, `permutation_p`, `gate`.
  - `models.py` `batched_auc`.
- **Missing:** MAE, MAPE, pinball loss, interval coverage, CRPS, MASE/Theil's U, Diebold–Mariano, and any storage of per-forecast error history (forecast vintage against realized value). This is a new `forecast_evals` table and module.

## 8. Performance facts for sizing the week

| Item | Figure | Source |
|---|---|---|
| quant:recompute | 31.6 s at 78 instruments; 42 s at 105; 65–110 s at 137; 80.3 s at 145 | `quant_runs`. CLAUDE.md's ~35 s is out of date. |
| Projection with 6–7 more roots | 2–4 min | Estimate, roughly linear growth plus the all-pairs seasonal blow-up. ZM/ZL have 8 seasonal months, so 56 ordered pairs each. |
| ml:train per asset | 4.7–12 min | `ml_runs` 25–31 |
| Full 6-asset train + infer | 48 min | `data/ml-full-gpu.time` |
| Databento spend | $14.59 total over 858 pulls | `databento_pulls`. Per-root full-history ohlcv $0.26–$3.16 (re-pulls inflate GC/HG/SI). |
| Statistics schema | ~90 s per month server-side | CLAUDE.md. Avoid backfilling it. |
| Module system | None | Nav (`src/app/nav.ts`), router and settings (`shared/settings.ts` `GeneralSettings` holds only databentoBudget and mlDevice) have no module flags. |


## Sources
- FRED: Global price of Barley (PBARLUSDM) — https://fred.stlouisfed.org/series/PBARLUSDM (2026-11-08)
- FRED: Global price of Soybean Meal (PSMEAUSDM) — https://fred.stlouisfed.org/series/PSMEAUSDM (2026-10-22)
- FRED: Ultra-Low-Sulfur No. 2 Diesel, U.S. Gulf Coast (DDFUELUSGULF) — https://fred.stlouisfed.org/series/DDFUELUSGULF (2026-11-03)
- FRED: DEXPHUS (returns 404, series does not exist) — https://fred.stlouisfed.org/series/DEXPHUS (2026-11-08)
- FRED: Exchange Rate for Philippines (annual, XRNCUSPHA618NRUG) — https://fred.stlouisfed.org/series/XRNCUSPHA618NRUG
- BSP daily Philippine peso per US dollar rate — https://www.bsp.gov.ph/statistics/external/day99_data.aspx
- Databento: Introducing ICE Futures US — https://databento.com/blog/introducing-ice-futures-us (2025-06-18)
- Databento IFUS.IMPACT dataset docs — https://databento.com/docs/datasets/ifus-impact
- Paloma CLAUDE.md (data operations, ML, scheduler) — file:///C:/Development%20Projects/Paloma/CLAUDE.md (2026-11-08)
- Paloma data/gold.db (databento_pulls, quant_runs, ml_runs; read-only query) — file:///C:/Development%20Projects/Paloma/data/gold.db (2026-11-08)
