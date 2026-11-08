# web:oss-reuse

## Title
Open-source reuse map for the SMC Commodity Procurement module: forecasting, optimization, quant, data access, procurement data models, reporting, workflow and charts (license-checked and version-checked, 2026-11-08)

## Summary
1. The most valuable code for the 1-week demo is already on disk. CommodityFutures/lib/data has tested TypeScript adapters for USDA WASDE, NASS, AMS, FAS export sales, CFTC COT and Databento, all with look-ahead gates. Paloma already carries the ported quant engine under server/quant/ (seasonality/findWindows.ts, engine/forecast.ts, volatility.ts, calibrate.ts) and has COT in server/macro/cot.ts. Only the four USDA adapters need porting. Most web packages for the same feeds are 0-star repos first published 2026-10-28/29.
2. I found no usable open-source CTRM or hedge-accounting codebase. The closest is risktools (GPL-3, 43 stars, oil-focused). We have to build the hedge book, coverage ladder and landed-cost layer ourselves. The ERP projects give us schemas to copy the design of: Odoo stock.landed.cost split methods (equal / by_quantity / by_current_cost_price / by_weight / by_volume) and ERPNext Landed Cost Voucher (distribute by Qty | Amount | Manual) plus Blanket Order. Both are GPL-family code, so we reuse the design only, never the code.
3. Forecasting core for week 1 is Nixtla statsforecast 2.1.1, utilsforecast 0.2.17 and mlforecast 1.1.0 (Apache-2.0). They give rolling-origin cross-validation, a single evaluate() call and conformal intervals. They install cleanly next to Paloma's pins (numpy 2.2.3, pandas 2.2.3, scikit-learn 1.6.1, xgboost 3.1.3, Python 3.13). Add Chronos-2 (amazon/chronos-2, 119.5M params, Apache-2.0; package chronos-forecasting 2.3.2, torch>=2.2) as a zero-shot foundation-model challenger, plus MAPIE 1.6.0 and scoringrules 0.11.0 for intervals and CRPS/pinball error tracking.
4. Foundation-model licenses are a minefield for a group of SMC's size. TimesFM 3.0 weights are non-commercial (only TimesFM 2.5, 231M params, is Apache). Moirai 2.0 weights are CC-BY-NC-4.0. The tirex-ts package carries the NXAI Community License, which requires a commercial license above EUR 100M consolidated revenue, and SMC is far above that. TiRex-2 weights themselves are tagged Apache-2.0. Toto 2.0 is Apache, but toto-ts 0.2.0 hard-pins numpy 1.26.4, torch 2.7.0 and scikit-learn 1.5.0, so it needs its own venv.
5. Optimization (least-cost feed formulation and corn / feed-wheat / soybean-meal substitution): highspy 1.15.1 (MIT, cp313 Windows wheel) and PuLP 4.2.0 (MIT; CBC is no longer bundled, install pulp[cbc] or use HiGHS) on the Python side. YALPS 0.6.4 (MIT) or highs-js 1.15.4 (MIT, WASM) can solve in-browser what-ifs. glpk.js is GPL-3, avoid it. The only open feed-formulation package found, plend 0.1.4, dates from 2020 and is stale, so we write our own about 150-line LP.
6. Options on futures (caps, collars): QuantLib 1.44 (BSD-3, abi3 Windows wheel, released 2026-10-13) with Black-76 via BlackCalculator. Avoid FinancePy (GPL-3, numpy>=2.3.5), vectorbt (Commons Clause, not open source; needs pandas>=3.0.3) and nautilus_trader (LGPL-3 Rust trading engine, overkill).
7. Reports and workflow at zero new dependencies: reuse CommodityFutures/scripts/md2pdf.ts (Playwright page.pdf; Playwright is already a Paloma devDependency) and generate-guide.ts (docx 9.x, MIT). For approvals use a small typed transition table in week 1 and xstate 5.33.3 (MIT) for the 90-day delegation-of-authority (DOA) matrix. Charts are already in Paloma: lightweight-charts (5.1, 5.2.1 available) and recharts (3.7, 3.10.1 available). Observable Plot (ISC) is the only addition worth considering, for fan charts.
8. Free, keyless data feeds confirmed working on 2026-11-07: FRED fredgraph.csv for the IMF monthly commodity series (maize, wheat, soybean meal, barley, sugar, palm oil, coffee, rice; latest observation 2026-09), FRED deep-sea freight PPI PCU483111483111 (534.8 for 2026-09), the World Bank Pink Sheet xlsx (HTTP 200, but the URL hash rotates monthly) and Yahoo PHP=X (USD/PHP 63.03). FRED's PHP series returned HTML, so they are unverified. The USDA AMS Grain Transportation Report returned 403.
9. frePPLe Community Edition is now MIT-licensed (dual-licensed with a commercial edition), 777 stars, active 2026-11-06. It is the only open supply-planning engine with a permissive license, and is a 90-day candidate for purchase and inventory planning logic. Odoo is LGPL-3. ERPNext, Dolibarr and Tryton are GPL-3; metasfresh and iDempiere GPL-2; OpenBoxes EPL-1.0. Apache OFBiz is Apache-2.0, so its data model is the safest one to copy structurally.
10. The web-search budget ran out mid-task. metasfresh's agricultural procurement module, Tryton mirrors, FAO FPMA/AMIS API access and Feedipedia licensing were not verified on the web.

## Key numbers
- Nixtla statsforecast version: 2.1.1 [high] https://pypi.org/project/statsforecast/ as of 2026-07-16 release; checked 2026-11-07
- statsforecast GitHub stars: 4968 stars [high] https://github.com/Nixtla/statsforecast as of 2026-11-07
- Chronos-2 parameters: 119,477,664 params [high] https://huggingface.co/amazon/chronos-2 as of 2026-11-07
- TimesFM 2.5 parameters (Apache-2.0): 231,289,280 params [high] https://huggingface.co/google/timesfm-2.5-200m-pytorch as of 2026-11-07
- TimesFM 3.0 parameters (non-commercial weights): 330,710,976 params [high] https://huggingface.co/google/timesfm-3.0-pytorch as of 2026-11-07
- TiRex-2 parameters (HF tag Apache-2.0): 82,501,744 params [high] https://huggingface.co/NX-AI/TiRex-2 as of 2026-11-07
- NXAI Community License revenue threshold: 100,000,000 EUR consolidated annual revenue [high] https://raw.githubusercontent.com/NX-AI/tirex/main/LICENSE as of 2026-11-07
- Moirai 2.0 small parameters (CC-BY-NC-4.0): 11,387,208 params [high] https://huggingface.co/Salesforce/moirai-2.0-R-small as of 2026-11-07
- QuantLib Python version: 1.44 [high] https://pypi.org/project/QuantLib/ as of 2026-10-13
- highspy version: 1.15.1 [high] https://pypi.org/project/highspy/ as of 2026-07-02
- PuLP version (CBC no longer bundled): 4.2.0 [high] https://pypi.org/project/pulp/ as of 2026-10-22
- chronos-forecasting version: 2.3.2 [high] https://pypi.org/project/chronos-forecasting/ as of 2026-09-08
- neuralforecast version (needs torch>=2.9.1): 3.3.0 [high] https://pypi.org/project/neuralforecast/ as of 2026-10-07
- MAPIE version: 1.6.0 [high] https://pypi.org/project/mapie/ as of 2026-10-19
- xstate version: 5.33.3 [high] https://registry.npmjs.org/xstate/latest as of 2026-11-07
- frePPLe GitHub stars (Community Edition MIT): 777 stars [high] https://github.com/frePPLe/frepple as of 2026-11-07
- Odoo GitHub stars (LGPL-3): 55623 stars [high] https://github.com/odoo/odoo as of 2026-11-07
- ERPNext GitHub stars (GPL-3): 41057 stars [high] https://github.com/frappe/erpnext as of 2026-11-07
- IMF maize price (FRED PMAIZMTUSDM): 236.92 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PMAIZMTUSDM as of 2026-09 observation, fetched 2026-11-07
- IMF wheat price (FRED PWHEAMTUSDM): 246.85 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PWHEAMTUSDM as of 2026-09
- IMF soybean meal price (FRED PSMEAUSDM): 488.27 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PSMEAUSDM as of 2026-09
- IMF barley price (FRED PBARLUSDM): 125.11 USD/t [medium] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PBARLUSDM as of 2026-09
- IMF sugar price (FRED PSUGAISAUSDM): 17.94 US cents/lb [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PSUGAISAUSDM as of 2026-09
- IMF palm oil price (FRED PPOILUSDM): 1133.13 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PPOILUSDM as of 2026-09
- Deep-sea freight PPI (FRED PCU483111483111): 534.796 index [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PCU483111483111 as of 2026-09
- USD/PHP (Yahoo PHP=X): 63.03 PHP per USD [medium] https://query1.finance.yahoo.com/v8/finance/chart/PHP=X as of ~2026-11-06

## Recommendations
- Week 1: port the four USDA adapters from C:\Development Projects\CommodityFutures\lib\data (usda-wasde.ts, usda-nass.ts, usda-ams.ts, fas-esr.ts) into a new server/procurement/data/ folder, keeping their look-ahead gates. COT is already in Paloma server/macro/cot.ts.
- Week 1: reuse Paloma server/quant/seasonality/findWindows.ts and windowStats.ts to produce per-commodity 'buy windows' with out-of-sample hit rates, instead of writing new seasonality code.
- Week 1: add statsforecast==2.1.1, utilsforecast==0.2.17, mlforecast==1.1.0, mapie==1.6.0, scoringrules==0.11.0, chronos-forecasting==2.3.2, highspy==1.15.1 and QuantLib==1.44 to the existing ml env. None of them conflict with numpy 2.2.3 / pandas 2.2.3 / sklearn 1.6.1 / xgboost 3.1.3 / Py3.13 according to PyPI metadata. Run pip check.
- Build the error leaderboard on StatsForecast.cross_validation (rolling origin) plus utilsforecast.evaluate. Always include the futures curve and SeasonalNaive as baselines. Report MASE, bias / tracking signal, pinball, CRPS, coverage and 'cost of forecast error in PHP'.
- Use Chronos-2 (Apache-2.0) as the only foundation model in the demo. Do NOT use TimesFM 3.0 weights, Moirai 2.0, or the tirex-ts package: non-commercial licenses or the EUR 100M revenue clause.
- Write an in-house highspy least-cost feed LP (~150 lines) whose shadow prices give the corn / feed wheat / SBM break-even substitution prices. Label outputs 'Modeled'. Optionally mirror it in-browser with YALPS (MIT) for live what-ifs. Avoid glpk.js (GPL-3).
- Model purchase contracts, blanket orders, receipts and the landed-cost voucher on the Odoo/ERPNext/OFBiz designs (split by quantity/value/weight/manual). Port the design only, never the code, because Odoo is LGPL-3 and ERPNext GPL-3. OFBiz (Apache-2.0) is safe to mirror closely.
- Week-1 approvals: a typed transition table with a DOA threshold matrix and an audit table in SQLite. Move to xstate 5 in the 90-day plan.
- Generate the CFO pack with CommodityFutures scripts/md2pdf.ts (Playwright page.pdf) and the docx pattern in generate-guide.ts. No new dependencies are needed.
- Use keyless feeds for landed cost on day 1: FRED fredgraph.csv (PMAIZMTUSDM, PWHEAMTUSDM, PSMEAUSDM, PBARLUSDM, PSUGAISAUSDM, PPOILUSDM, PCOFFOTMUSDM, PRICENPQUSDM, PCU483111483111), the World Bank Pink Sheet xlsx (scrape the current link) and Yahoo PHP=X.
- 90 days: build a FAS PSD adapter (Philippine import balances), add the hierarchicalforecast BU→group reconciliation, run a TSFM bake-off in a separate torch>=2.10 env, build the Pyomo/OR-Tools stochastic coverage optimizer, and build the in-house hedge book with IFRS 9 relationships.
- Get a legal sign-off on every model-weight license before the SMC pilot, and keep a LICENSES.md listing each dependency with its license and fit (copy / pattern / reference).

## Gaps
- The web-search budget (shared across the session) ran out mid-task. The metasfresh agri-procurement/contract module, YALPS documentation, Tryton GitHub mirrors, IGC freight index access, FAO FPMA/AMIS API access and Feedipedia/NRC nutrient-table licensing were NOT web-verified.
- No open-source CTRM, hedge-accounting (IFRS 9 / ASC 815), landed-cost/Incoterms or Philippine tariff library was found. All of these must be built in-house.
- The GitHub REST API rate-limited (unauthenticated) after about 75 lookups, and gh CLI is not installed. Stars for pmorissette/bt and kernc/backtesting.py, and the GitHub repo for plend (deanm1975/plend returned 404), were not retrieved.
- FRED USD/PHP series (CCUSMA02PHM618N, EXPHUS, DEXPHUS) returned HTML instead of CSV, so FX coverage on FRED is unverified. Only Yahoo PHP=X (63.03) was confirmed. The BSP reference rate was not checked.
- The USDA AMS Grain Transportation Report page returned HTTP 403 and the FAO FPMA tool returned 301. Their data access was not confirmed.
- The World Bank Pink Sheet xlsx URL embeds a rotating monthly hash. HEAD returned 200 on 2026-11-07, but the link will change.
- Python compatibility comes from PyPI requires_dist metadata only. Nothing was installed or executed (read-only task), so numba/numpy-2.2 interactions and the timesfm 3.0.2 package loading the 2.5 checkpoint are unverified.
- Chronos-Bolt parameter sizes (~48M small / ~205M base) are from memory of the model cards, not re-verified.
- The claim that Prophet is in 'maintenance mode' comes from a secondary blog. PyPI shows prophet 1.5.0 released 2026-10-05, so the claim is low-confidence.
- The TiRex-2 weights are tagged Apache-2.0 on Hugging Face, but the official loader (tirex-ts) is under the NXAI Community License. Whether the weights can be used without the package needs legal review.
- Kats dependency compatibility with numpy 2.x was not checked. The ERPNext Supplier Scorecard and Odoo purchase_requisition schemas were described from knowledge, not fetched.

## Reusable
- [copy-code] USDA WASDE / NASS / AMS / FAS-ESR TypeScript adapters with look-ahead gating — C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts, usda-nass.ts, usda-ams.ts, fas-esr.ts (own code): Copy into Paloma server/procurement/data/, keep tests (*.test.ts), and swap the engine's bounded-index normalization for raw levels where the procurement UI needs tonnes or USD.
- [copy-code] Seasonal buy-window finder and window stats (already ported quant engine) — C:\Development Projects\Paloma\server\quant\seasonality\findWindows.ts, windowStats.ts, perYear.ts, heatmap.ts (own code): Call with outright front-month or landed-cost series instead of spreads. Present the cheapest day-of-year bands with walk-forward out-of-sample hit rate as 'purchase windows'.
- [copy-code] Markdown to PDF (Playwright) and DOCX report generators — C:\Development Projects\CommodityFutures\scripts\md2pdf.ts, scripts\generate-guide.ts (own code; docx MIT; Playwright Apache-2.0): Move into Paloma server/procurement/reports/. Render the CFO pack and committee memo from Markdown templates. Playwright ^1.63 is already a devDependency; add docx ^9.15.
- [copy-code] Nixtla statsforecast / utilsforecast / mlforecast rolling-origin CV and evaluate() — https://github.com/Nixtla/statsforecast ; https://github.com/Nixtla/utilsforecast ; https://github.com/Nixtla/mlforecast (Apache-2.0): New ml/procurement/forecast.py. Long-format df (unique_id=commodity|BU, ds, y), StatsForecast(models=[SeasonalNaive, AutoETS, AutoARIMA, AutoTheta, MSTL]).cross_validation(h=12, step_size=1, n_windows=24), then utilsforecast.evaluation.evaluate with mase/rmsse/quantile_loss/scaled_crps. Write results to SQLite via the existing server/ml/python.ts bridge.
- [copy-code] Chronos-2 zero-shot quantile forecaster — https://huggingface.co/amazon/chronos-2 ; https://github.com/amazon-science/chronos-forecasting (Apache-2.0): pip install chronos-forecasting==2.3.2. Load Chronos2Pipeline on CPU/CUDA (existing ml/device.py), forecast 12-month quantiles with WASDE/FX covariates, and add it as a model row in the leaderboard.
- [copy-code] Conformal prediction intervals and proper scoring rules — https://github.com/scikit-learn-contrib/MAPIE ; https://pypi.org/project/scoringrules/ (BSD-3 / Apache-2.0): Wrap the xgboost driver model with MAPIE time-series conformal (EnbPI/ACI). Score with scoringrules CRPS and interval score per backtest window.
- [copy-code] Group-to-BU forecast reconciliation — https://github.com/Nixtla/hierarchicalforecast (Apache-2.0): Build an S matrix Group > BU (Brewery, Feeds, Poultry, Hogs, Mills) > plant > commodity and reconcile with MinTrace(ols/wls_struct).
- [copy-code] LP solvers for least-cost feed formulation and allocation — https://github.com/ERGO-Code/HiGHS (highspy) ; https://github.com/IanManske/YALPS ; https://github.com/lovasoa/highs-js (MIT): Python: highspy model with ingredient inclusion variables, nutrient constraints and a landed-cost objective; read the duals for break-even prices. TS: the same model in YALPS for in-browser sliders.
- [copy-code] Black-76 options-on-futures pricing — https://github.com/lballabio/QuantLib (pip QuantLib==1.44) (BSD-3): ql.blackFormula / ql.BlackCalculator(payoff, forward, stdDev, discount) for caps, collars and implied vol from settlements. Expose via a small Python CLI called from Express.
- [port-pattern] Landed-cost allocation design (split methods) and Landed Cost Voucher / Blanket Order schemas — https://raw.githubusercontent.com/odoo/odoo/18.0/addons/stock_landed_costs/models/stock_landed_cost.py ; https://github.com/frappe/erpnext/tree/develop/erpnext/stock/doctype/landed_cost_voucher ; https://github.com/frappe/erpnext/tree/develop/erpnext/manufacturing/doctype/blanket_order (LGPL-3 (Odoo) / GPL-3 (ERPNext). Port the design only, no code.): Re-implement in TS/SQLite: landed_cost(id, receipt_ids, state) + landed_cost_line(cost_type freight/insurance/tariff/port/inland, amount, currency, split_method equal|qty|value|weight|manual) + allocation rows (former_cost, additional, final). Blanket order: supplier, from/to, currency, items with committed qty and drawn qty.
- [port-pattern] Procurement entity model (Agreement, AgreementItem, SupplierProduct, Shipment, ShipmentReceipt) — https://github.com/apache/ofbiz-framework (Apache-2.0): Mirror the entity definitions into SQLite migrations for supplier contracts and deliveries. The Apache-2.0 license permits close copying with attribution.
- [port-pattern] Approval workflow state machine — https://github.com/statelyai/xstate (MIT): Week 1: a typed transition table (Draft→Submitted→BU→Treasury→CFO→Executed/Rejected) with a DOA threshold map. 90 days: an xstate v5 machine with parallel approvals, escalation timers and the visualizer for docs.
- [copy-code] Keyless public price and freight series — https://fred.stlouisfed.org/graph/fredgraph.csv?id=PMAIZMTUSDM (also PWHEAMTUSDM, PSMEAUSDM, PBARLUSDM, PSUGAISAUSDM, PPOILUSDM, PCOFFOTMUSDM, PRICENPQUSDM, PCU483111483111) (public data (IMF/BLS via FRED); check FRED terms for redistribution): A tiny TS fetcher (no API key) feeding the monthly landed-cost history and freight proxy. Cache in SQLite with the source and as-of date for the 'Real data or explicit empty state' rule.
- [reference-only] Supply planning engine (forecast netting, inventory buffers, purchase planning) — https://github.com/frePPLe/frepple (MIT (Community Edition; Enterprise is commercial)): 90 days: evaluate as a side service, or study its netting and replenishment logic for the requirements-to-purchase-plan step.

## Report
# Open-source reuse map for the Commodity Procurement module
As of 2026-11-08. Star counts, licenses and last-push dates come from the GitHub REST API (queried 2026-11-07/08). Versions and dependency pins come from the PyPI JSON API and the npm registry (queried the same day). Licenses flagged as copyleft were checked against the raw LICENSE/COPYING files, because GitHub's API reports "NOASSERTION" for several of them.

Legend for reuse fit:
- **copy-code**: vendor or install as a dependency.
- **port-pattern**: copy the schema or algorithm design, not the code. This is mandatory for any GPL, LGPL or AGPL source.
- **reference-only**: read it, don't integrate it.

---

## 0. Baseline: what we already own (highest value, zero license risk)

| Asset | Path | What it gives the procurement module | Fit |
|---|---|---|---|
| USDA WASDE adapter | `C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts` (185 lines; `parseWasde`, `wasdeReleases`, `fetchWasdeFundamental`, `WASDE_CSV_URL`) | Monthly balance sheets (ending stocks, stocks-to-use) for corn, wheat and soy since 2010, with release-date look-ahead gating | port into `server/procurement/data/` |
| USDA NASS Quick Stats | `...\lib\data\usda-nass.ts` (`fetchNassRecords`, `normalizeNassYoY`) | Crop progress/condition, hogs and pigs, broiler hatchery; gated by load_time | port |
| USDA AMS MARS | `...\lib\data\usda-ams.ts` (`fetchMarsReport`, `parseMarsSeries`) | Cash prices and cutouts; any MARS slug | port |
| FAS Export Sales (ESR) | `...\lib\data\fas-esr.ts` (`fetchEsrFundamental`, 8-day lag gate) | Weekly US export commitments by destination. Can filter Philippines purchases of US wheat and soybean meal | port |
| CFTC COT | `...\lib\data\cftc-cot.ts`; Paloma already has `server\macro\cot.ts` | Managed-money positioning overlay | already in Paloma |
| Databento CME | `...\lib\data\databento.ts` (`fetchDailyOhlcv`, `estimateCost`) | ZC, ZW, KE, ZM, ZL, SB, KC, LE, HE daily bars | check Paloma `server/quant/data/bars.ts` first |
| Seasonal and purchase windows | Paloma `server\quant\seasonality\findWindows.ts`, `windowStats.ts`, `convergenceWindows.ts`, `perYear.ts`, `heatmap.ts` | "Best entry window" detection by day-of-year with walk-forward out-of-sample stats. Reframe from "trade" to "buy-window" | reuse in place |
| Engine math | Paloma `server\quant\engine\{forecast,volatility,calibrate,ou,regimeFilter}.ts` | Vol and regime filters for timing of hedge layers | reuse |
| ML pipeline | Paloma `ml\pipeline.py` (`purged_split`, `fold_plan`, permutation gate), `server\ml\python.ts` bridge (PROGRESS line streaming) | Pattern for running the new forecasting jobs from Express | extend with a new `ml/procurement/` entry point |
| Report generation | `C:\Development Projects\CommodityFutures\scripts\md2pdf.ts` (Markdown to HTML to Playwright `page.pdf`), `scripts\generate-guide.ts` (docx `Document/Packer`) | CFO pack as PDF and DOCX, no new deps (Playwright ^1.63 is already in Paloma devDependencies) | copy-code |
| AI | Paloma `server\ai\{openrouter,prompts,sourcing,context}.ts` | "AI checks the data against the proposed purchase window" can reuse the sourcing and citation pattern | reuse |

Implication: the only genuinely missing pieces are (a) requirement and price forecasting with error tracking, (b) LP optimization, (c) options pricing, (d) the procurement and hedge-book data model, (e) landed cost, and (f) approval workflow. Everything below targets those gaps.

---

## 1. CTRM, hedge book and hedge accounting

| Project | URL | License | Lang | Stars / activity | Verdict |
|---|---|---|---|---|---|
| risktools (Python port of the R RTL package) | https://github.com/bbcho/risktools-dev | **GPL-3.0 (flag)** | Python/notebooks | 43 stars, pushed 2026-08-30 | reference-only. Oil-focused swap and spread pricing. GPL means we can't link it into a closed product. |
| btobin0/Python-Hedging-Trading | https://github.com/btobin0/Python-Hedging-Trading | MIT | Python | ~2 stars | ignore (toy) |
| Molecule CME STP adapter (open-sourced by a commercial CTRM vendor) | https://molecule.io/platform/technology.html | n/a | — | — | reference-only. Pattern for pulling CME cleared trades (FIXML to JSON) later. |
| Commercial reference (not OSS) | ION Hedge Accounting https://iongroup.com/products/commodities/hedge-accounting ; Derivative Path https://derivativepath.com/products/hedge-accounting | proprietary | — | — | Feature checklist: effectiveness testing, IFRS 9 / ASC 815 documentation |

**Finding:** I found no maintained, permissively licensed open-source CTRM or hedge-accounting codebase (web search 2026-11-07; a ComTech white paper https://issuu.com/ctrmcenter/docs/is-now-the-time-for-open-source-in- discusses the gap). Build a small hedge-book schema ourselves:
- `hedge_trade`: instrument, contract month, lots, price, side, type future/option/swap, linked exposure
- `exposure`: commodity, BU, month, tonnes, priced/unpriced
- `coverage_policy`: min/max % covered per horizon bucket
- `hedge_relationship`: for IFRS 9 designation; dollar-offset or regression effectiveness can be computed in TS

---

## 2. Procurement and purchasing ERPs (data models for contracts, deliveries and landed cost)

| Project | URL | License (verified) | Lang | Stars / push | What to take | Fit |
|---|---|---|---|---|---|---|
| Odoo (purchase, purchase_requisition, stock_landed_costs) | https://github.com/odoo/odoo | **LGPL-3 (flag)**. LICENSE says "published under the GNU LESSER GENERAL PUBLIC LICENSE, Version 3" | Python | 55,623 / 2026-11-07 | `stock.landed.cost` → `stock.landed.cost.lines` (product, price_unit, `split_method`) → `stock.valuation.adjustment.lines` (quantity, weight, volume, former_cost, additional_landed_cost, final_cost). SPLIT_METHOD = equal, by_quantity, by_current_cost_price, by_weight, by_volume (source: https://raw.githubusercontent.com/odoo/odoo/18.0/addons/stock_landed_costs/models/stock_landed_cost.py). purchase_requisition supplies the blanket-order and tender pattern. | port-pattern |
| ERPNext (Buying, Stock) | https://github.com/frappe/erpnext | **GPL-3.0 (flag)** | Python | 41,057 / 2026-11-07 | Document chain Material Request → RFQ → Supplier Quotation → Purchase Order → Purchase Receipt → Purchase Invoice. **Landed Cost Voucher** fields: purchase_receipts, items, taxes, `distribute_charges_based_on` = Qty \| Amount \| Distribute Manually, vendor_invoices (doctype JSON fetched 2026-11-07). **Blanket Order**: blanket_order_type Selling/Purchasing, supplier, from_date/to_date, status Draft/Submitted/Closed/Cancelled, currency, conversion_rate, items. Supplier Scorecard pattern. Docs: https://docs.frappe.io/erpnext/user/manual/en/landed-cost-voucher | port-pattern |
| Apache OFBiz | https://github.com/apache/ofbiz-framework | **Apache-2.0** | Java | 1,149 / 2026-11-07 | Agreement / AgreementItem / SupplierProduct / Shipment / ShipmentReceipt entity model (Silverston "Data Model Resource Book" lineage). The safest model to copy structurally into SQLite. | port-pattern (copying is allowed) |
| metasfresh | https://github.com/metasfresh/metasfresh | **GPL-2 (flag)** (LICENSE.md) | Java | 2,464 / 2026-11-07 | Originated in agri-food; has contract (flatrate) terms and raw-material procurement. **Not web-verified** (search budget exhausted). | reference-only |
| iDempiere | https://github.com/idempiere/idempiere | **GPL-2 (flag)** | Java | 675 / 2026-11-06 | C_Order / M_InOut / C_LandedCost / C_LandedCostAllocation tables | reference-only |
| Dolibarr | https://github.com/Dolibarr/dolibarr | **GPL-3.0 (flag)** | PHP | 7,840 / 2026-11-07 | Supplier orders and invoices | reference-only |
| Tryton (trytond-purchase) | https://pypi.org/project/trytond-purchase/ ; hg.tryton.org | **GPL-3 (flag)** | Python | canonical repo on Mercurial; no GitHub stars found | Purchase = party + lines; clean model | reference-only |

What GPL, LGPL and AGPL imply here: copying code or linking the module into a product we sell to SMC would oblige release of the combined source under GPL. LGPL relaxes this for dynamic linking of an unmodified library, but Odoo is an application, not a library. Reimplementing the data model (field lists, state machines, allocation formulas) is fine, because schemas and algorithms aren't copyrightable as such. Treat every GPL row as port-pattern or reference-only.

**Landed-cost, Incoterms and tariff libraries:** none found (gap). Recommended in-house TS module `landedCost.ts`:
- Inputs: CBOT/MATIF/ICE futures + FOB basis, + ocean freight, + insurance (CIF), + PH tariff (by HS code and MFN/AFTA/RCEP rate), + VAT, + port and handling, + inland, × USD/PHP.
- Allocation methods mirror Odoo/ERPNext (by quantity, value, weight).
- Outputs: PHP/t and USD/bu-equivalent.

---

## 3. Demand and supply planning

| Project | URL | License | Stars / push | Fit |
|---|---|---|---|---|
| frePPLe Community Edition | https://github.com/frePPLe/frepple | **MIT** (COPYING: "dual licensing … free of charge under the MIT License"; Enterprise is commercial) | 777 / 2026-11-06; C++ core + Django + Vue | 90-day: reference for purchase planning, inventory buffers and the forecast-netting model. Could run as a side service. README confirms time-series demand forecasting plus constraint-based planning. |
| OpenBoxes | https://github.com/openboxes/openboxes | **EPL-1.0 (weak copyleft, flag)** | 922 / 2026-11-06; Groovy/Grails | reference-only: stock-movement and replenishment UX |
| Nixtla hierarchicalforecast | https://github.com/Nixtla/hierarchicalforecast | Apache-2.0 | 766 / 2026-11-05; 1.5.3 (2026-09-24) | copy-code. Reconciles requirement forecasts across the tree: Group → BU (Brewery, B-MEG feeds, Magnolia poultry, Monterey hogs, Mills) → plant → commodity. Methods: BottomUp, MinTrace, ERM. |

---

## 4. Least-cost feed formulation and LP solvers (corn / feed wheat / SBM substitution)

| Library | URL | License | Version / date | Notes | Fit |
|---|---|---|---|---|---|
| HiGHS (highspy) | https://github.com/ERGO-Code/HiGHS | MIT | highspy 1.15.1 (2026-07-02); cp313 win wheel ✔ | Best open LP/MIP solver; 1,911 stars | copy-code (Python) |
| PuLP | https://github.com/coin-or/pulp | MIT (LICENSE verified) | 4.2.0 (2026-10-22), needs Py>=3.12 | **CBC is no longer bundled.** Use `pip install pulp[cbc]` or `HiGHS_CMD`/highspy | copy-code |
| Pyomo | https://github.com/Pyomo/pyomo | BSD-3 | 6.10.1 (2026-06-04) | 90-day: multi-period stochastic procurement and hedge model | copy-code |
| OR-Tools | https://github.com/google/or-tools | Apache-2.0 | 9.15 (2026-01-14); 14,343 stars | Alternative; requires numpy>=2.0.2 ✔ | optional |
| YALPS (TS) | https://github.com/IanManske/YALPS | MIT | npm yalps 0.6.4; 104 stars, pushed 2026-03-02 | Pure-TS LP, rewrite of javascript-lp-solver. Good for instant browser-side feed what-ifs. | copy-code (TS) |
| highs-js (WASM) | https://github.com/lovasoa/highs-js | MIT | npm highs 1.15.4; 91 stars, pushed 2026-10-16 | HiGHS in Node/browser, takes CPLEX-LP text | copy-code (TS) |
| javascript-lp-solver | https://github.com/JWally/jsLPSolver | Unlicense | 1.0.3; 464 stars | Older, works | optional |
| glpk.js | https://github.com/jvail/glpk.js | **GPL-3.0 (flag)** | 5.0.0 | Avoid in product | reference-only |
| plend | https://pypi.org/project/plend/0.1.4 | unstated | 0.1.4 (2020-06-29) | Only open least-cost formulation package found; poultry presets; stale | reference-only |

Recommended week-1 implementation: a ~150-line `ml/procurement/feed_lp.py` (highspy):
- Variables: inclusion % of yellow corn, feed wheat, SBM 46/48%, copra meal, rice bran, DDGS, limestone, DCP, L-lysine, DL-methionine.
- Constraints: ME kcal/kg, CP, digestible Lys/Met+Cys, Ca, avP, fibre, and max inclusion of feed wheat.
- Objective: landed PHP/t.
- Shadow prices give the **break-even substitution price**, e.g. "feed wheat enters broiler grower above X PHP/t below corn".

Nutrient matrices would come from NRC / Feedipedia / Brazilian Tables. Licensing of those tables was not verified (gap). Mark outputs as **Modeled** per `.impeccable.md`.

---

## 5. Time-series forecasting and evaluation

Versions and pins from PyPI (2026-11-07). Compatibility is judged against Paloma's `ml/requirements.txt`: Python 3.13, numpy 2.2.3, pandas 2.2.3, scikit-learn 1.6.1, xgboost 3.1.3, torch>=2.5.

| Library | URL | License | Stars (push) | Version (date) | Key pins | Compatible with Paloma env? | Use |
|---|---|---|---|---|---|---|---|
| statsforecast | https://github.com/Nixtla/statsforecast | Apache-2.0 | 4,968 (2026-11-04) | 2.1.1 (2026-07-16) | pandas<3, numpy>=1.21.6 | ✔ cp313 win wheel | AutoETS, AutoARIMA, AutoTheta, MSTL, Croston/IMAPA/TSB (intermittent demand), SeasonalNaive; `cross_validation()` rolling origin; ConformalIntervals |
| utilsforecast | https://github.com/Nixtla/utilsforecast | Apache-2.0 | 109 (2026-11-06) | 0.2.17 (2026-10-05) | numpy, pandas | ✔ | `evaluate()` with losses: mae, mape, smape, rmse, mase, rmsse, quantile_loss, scaled_crps, coverage; plotting |
| mlforecast | https://github.com/Nixtla/mlforecast | Apache-2.0 | 1,303 (2026-11-06) | 1.1.0 (2026-07-10) | pandas<3, sklearn | ✔ (use existing xgboost 3.1.3 / add lightgbm) | Gradient boosting with lags and exogenous WASDE/COT/FX; conformal |
| hierarchicalforecast | https://github.com/Nixtla/hierarchicalforecast | Apache-2.0 | 766 | 1.5.3 (2026-09-24) | pandas>=2.1, sklearn>=1.2 | ✔ | BU → group reconciliation |
| neuralforecast | https://github.com/Nixtla/neuralforecast | Apache-2.0 | 4,310 | 3.3.0 (2026-10-07) | **torch>=2.9.1, pytorch-lightning>=2.6.6** | needs torch bump | NHITS, TFT, PatchTST (90-day) |
| darts | https://github.com/unit8co/darts | Apache-2.0 | 9,578 | 0.48.1 (2026-10-16) | sklearn>=1.6.0, pandas>=2.2, numba | ✔ | `historical_forecasts()` backtests, many models in one API |
| sktime | https://github.com/sktime/sktime | BSD-3 | 10,091 | 1.2.0 (2026-09-22) | numpy<2.6, sklearn<1.10 | ✔ | Broad toolkit; heavier |
| skforecast | https://github.com/skforecast/skforecast | BSD-3 | 1,545 | 0.26.0 (2026-10-08) | sklearn>=1.6, pandas<3, numba>=0.59 | ✔ | `backtesting_forecaster` with refit/fixed origin; very readable for docs |
| MAPIE | https://github.com/scikit-learn-contrib/MAPIE | BSD-3 | 1,672 | 1.6.0 (2026-10-19) | sklearn>=1.4 | ✔ | Conformal intervals for any sklearn/xgboost regressor (time-series EnbPI/ACI) |
| scoringrules | https://pypi.org/project/scoringrules/ | Apache-2.0 | — | 0.11.0 (2026-06-06) | numpy>=2.0, Py>=3.12 | ✔ | CRPS, energy score, interval/Winkler score for probabilistic forecasts |
| properscoring | https://github.com/properscoring/properscoring | Apache-2.0 | 188, **archived** | 0.1 (2015) | — | — | use scoringrules instead |
| permetrics | https://pypi.org/project/permetrics/ | **GPL-3 (flag)** | — | 2.1.0 | — | — | avoid |
| Prophet | https://github.com/facebook/prophet (now meta/prophet) | MIT | 20,475 (2026-11-05) | 1.5.0 (2026-10-05) | — | ✔ | Baseline only. A secondary source says "maintenance mode", but PyPI shows a 2026-10 release, so that claim is low-confidence. |
| GluonTS | https://github.com/awslabs/gluonts | Apache-2.0 | 5,259 (2026-10-13) | 0.17.0 (2026-07-31) | pandas<3 | ✔ | Evaluation utilities, DeepAR |
| AutoGluon-TimeSeries | https://github.com/autogluon/autogluon | Apache-2.0 | 10,818 | 1.6.3 (2026-09-18) | **torch>=2.10, pandas<2.4, Py<3.14** | separate env | One-call ensemble incl. Chronos-2 (90-day benchmark) |
| pytimetk | https://github.com/business-science/pytimetk | MIT | 968 | 2.5.3 | polars>=1.2 | ✔ | Feature engineering helpers (optional) |
| Kats | https://github.com/facebookresearch/Kats | MIT | 6,515 | — | — | not checked | reference-only |
| Merlion | https://github.com/salesforce/Merlion | BSD-3 | 4,488, **archived** 2026-03 | — | — | — | skip |

### Foundation models (zero-shot)
Hugging Face API, 2026-11-07.

| Model | Weights license | Params | Package / pins | Verdict for SMC (consolidated revenue far above EUR 100M) |
|---|---|---|---|---|
| **Chronos-2** `amazon/chronos-2` | **Apache-2.0** | 119.5M (`autogluon/chronos-2-small` 27.9M) | chronos-forecasting 2.3.2 (Apache, torch>=2.2,<3; pandas<4) | ✔ **Week-1 challenger.** 21 quantiles, past and future covariates, context 8,192 / horizon 1,024 (https://arxiv.org/abs/2510.15821; beri.net 2026-10-06) |
| Chronos-Bolt small/base | Apache-2.0 | ~48M / ~205M (sizes from model cards, not re-verified) | same package | ✔ fast CPU fallback |
| **TimesFM 2.5** `google/timesfm-2.5-200m-pytorch` | **Apache-2.0** | 231.3M | `timesfm` 3.0.2 (code Apache; README: "model weights up to version 2.5 remain Apache-2.0") | ✔ 90-day bake-off. Check that package 3.0.2 still loads 2.5 (README says 2.5 code lives in `src/timesfm`). |
| TimesFM 3.0 | **timesfm-non-commercial-license-v1.0 (flag)** | 330.7M | same | ✘ no production use (README license notice) |
| Moirai 2.0 | **CC-BY-NC-4.0 (flag)** | 11.4M (small) | uni2ts 2.0.0 pins numpy~=1.26, torch<2.5 | ✘ |
| TiRex (v1) / `tirex-ts` 1.4.2 package | **NXAI Community License (flag)**: §2 requires a commercial license if consolidated revenue > EUR 100M and incorporated in a commercial product | 35M | torch | ✘ for SMC |
| TiRex-2 `NX-AI/TiRex-2` | HF tag Apache-2.0 | 82.5M | loader is `tirex-ts` (NXAI licence) | ⚠ legal review before use; weights OK, package not |
| Toto 2.0 (Datadog) | Apache-2.0 | 4M / 22M / 313M / 1B | toto-ts 0.2.0 **hard-pins numpy==1.26.4, torch==2.7.0, sklearn==1.5.0, gluonts==0.16.2** | ⚠ separate venv only |
| Lag-Llama | Apache-2.0 | small | repo last push 2025-06-06 | stale; skip |
| IBM Granite TTM-r2 | Apache-2.0 | 0.8M | granite-tsfm | optional ultra-light baseline |
| TimeGPT (Nixtla) | SDK Apache, **model is a paid API** | — | nixtla 0.7.x | optional; data leaves premises |

### Error-analysis design (what the "all kinds of error tracking" screen needs)
- **Methods leaderboard per commodity and horizon.** Score SeasonalNaive, AutoETS, AutoARIMA, Theta, MSTL, mlforecast-XGB with exogenous drivers, Chronos-2, and the futures curve as forecast (the market-implied price is the baseline any model must beat).
- **Metrics:**
  - MAE, RMSE, MAPE, sMAPE, MASE/RMSSE (scale-free across commodities)
  - Bias / tracking signal (cumulative error ÷ MAD)
  - Pinball loss at P10/P50/P90, CRPS (scoringrules), interval coverage and Winkler score
  - Directional accuracy
  - For procurement specifically: **"cost of forecast error" in PHP**, i.e. realized landed cost vs the cost had we bought at the forecast's recommended window
- **Protocol:** rolling-origin (expanding window) via `StatsForecast.cross_validation(h, step_size, n_windows)`, and the same for mlforecast. Reuse Paloma's purged split (`ml/pipeline.py::purged_split`) and the permutation gate to stop overfit "alpha".
- **Diebold-Mariano test** for "is model A really better than B": about 30 lines with scipy, no library needed.

---

## 6. Commodity and quant libraries

| Library | URL | License | Stars / version | Fit |
|---|---|---|---|---|
| **QuantLib** (Python wheels) | https://github.com/lballabio/QuantLib | **BSD-3** (LICENSE.TXT: "Redistribution and use … permitted"; PyPI BSD-3-Clause) | 7,743; QuantLib 1.44 (2026-10-13), abi3 win wheel ✔ | copy-code. `ql.BlackCalculator` / `blackFormula` for **Black-76** calls, puts and collars on ZC/ZW/ZM/SB futures; implied vol from settlement premia. American options on futures via BaroneAdesiWhaley/BjerksundStensland. |
| FinancePy | https://github.com/domokane/FinancePy | **GPL-3 (flag)** | 3,217; 1.1.2 needs **numpy>=2.3.5,<2.4**, numba 0.62 | ✘ license plus numpy conflict |
| Riskfolio-Lib | https://github.com/dcajasn/Riskfolio-Lib | BSD-3 | 4,593; 7.4.1 (2026-11-04) needs **scikit-learn>=1.7.0** | 90-day (sklearn bump): CVaR/CDaR sizing of the hedge portfolio |
| vectorbt | https://github.com/polakowo/vectorbt | **Apache-2.0 + Commons Clause (flag; not OSI open source; forbids selling a product whose value derives from it)** | 9,732; 1.2.0 needs **pandas>=3.0.3, numpy>=2.4.6** | ✘ |
| nautilus_trader | https://github.com/nautechsystems/nautilus_trader | **LGPL-3 (flag)** | 31,337; Rust/Python | reference-only (execution engine; overkill for procurement) |
| quantstats | https://github.com/ranaroussi/quantstats | Apache-2.0 | 7,811 | optional tear-sheet metrics for hedge P&L |
| gs-quant | https://github.com/goldmansachs/gs-quant | Apache-2.0 | 13,949 | reference-only (needs GS Marquee access) |
| Qlib | https://github.com/microsoft/qlib | MIT | 50,100 | reference-only (equity-centric) |

---

## 7. Data-access libraries

| Source | Library | License | Status | Recommendation |
|---|---|---|---|---|
| USDA WASDE | xippios-usda-wasde 0.1.1 (https://github.com/xippios/sdk-usda-wasde) | Apache-2.0 | 0 stars, created 2026-10-29, Py>=3.12; parses ESMIS XML | reference-only. Our `usda-wasde.ts` (OCE CSV) is tested. Port the XML parser idea only if we need the current month before the CSV updates. |
| USDA FAS PSD | xippios-usda-psd 0.3.0 (Apache-2.0); usda-fas-sdk 0.2.0 (MIT, 2026-05-10) | permissive | new, unproven | **Gap in our code:** PSD (world balance sheets incl. Philippines corn/wheat/SBM imports) isn't in CommodityFutures. Write a ~100-line TS adapter on the FAS OpenData PSD API (same base as `FAS_ESR_BASE`), using these packages as reference. |
| USDA NASS | xippios-usda-nass 0.2.0, nasspython 1.0.0 (2020), R rnassqs | Apache/MIT | — | use our `usda-nass.ts` |
| CFTC COT | cot_reports 0.1.3 (MIT, last release 2023-12-29) | MIT | stale | use Paloma `server/macro/cot.ts` |
| FRED | fredapi 0.5.2 (Apache, 2024-05-05) | Apache | stale but fine | Not needed: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<SERIES>` works **without a key** (verified 2026-11-07) |
| IMF / World Bank monthly prices via FRED | — | public | verified | PMAIZMTUSDM 236.9 USD/t, PWHEAMTUSDM 246.9, PSMEAUSDM 488.3, PBARLUSDM 125.1, PSUGAISAUSDM 17.94 USc/lb, PPOILUSDM 1,133.1, PCOFFOTMUSDM 330.1 USc/lb, PRICENPQUSDM 466.5. All for 2026-09. |
| World Bank Pink Sheet | direct xlsx; wbgapi 1.0.14 (MIT) for WDI | MIT | xlsx HEAD 200 on 2026-11-07 | URL contains a monthly hash (`…-0050012025/related/CMO-Historical-Data-Monthly.xlsx`). Scrape the landing page for the current link. |
| yfinance | https://github.com/ranaroussi/yfinance | Apache-2.0 | 25,854; 1.8.0 (2026-11-03) | Paloma already uses `yahoo-finance2` (npm), so no need |
| USD/PHP | Yahoo `PHP=X` | — | 63.03 (chart API, ~2026-11-06) | ✔ working. BSP reference rate is authoritative but not verified. FRED PHP series (CCUSMA02PHM618N/EXPHUS/DEXPHUS) returned HTML, so unverified. |
| Ocean freight proxy | FRED PCU483111483111 (Deep Sea Freight PPI) | public | 534.796 for 2026-09 | ✔ free proxy. USDA AMS Grain Transportation Report (Gulf/PNW → Asia rates) returned 403 to fetch (unverified). Baltic indices are paid. IGC GOFI not checked. |
| FAO FPMA / AMIS | — | — | FPMA tool URL returned 301 | not verified (gap) |
| findatapy | https://github.com/cuemacro/findatapy | Apache-2.0 | 2,143 | optional |

---

## 8. Report generation (Node)

| Library | License | npm version | Fit |
|---|---|---|---|
| Playwright `page.pdf` (already in Paloma devDeps) + CommodityFutures `scripts/md2pdf.ts` | Apache-2.0 | ^1.63 | **copy-code. Week-1 CFO PDF**, house print CSS |
| docx (dolanmiu/docx) | MIT | 9.15.3 (5,990 stars) | copy-code: editable committee memos (pattern in `scripts/generate-guide.ts`) |
| pdfmake | MIT (LICENSE verified) | 0.3.13 | alternative server PDF |
| @react-pdf/renderer | MIT | 4.9.0 (16,851 stars) | alternative for React-defined report templates |
| pdfkit | MIT | 0.20.2 | low-level |
| exceljs | MIT | 4.4.0 (last push 2025-01) | XLSX export of the purchase plan (finance teams want Excel) |
| xlsx (SheetJS on npm) | Apache-2.0 | 0.18.5 (stale on npm; vendor moved to own CDN) | avoid the npm copy |

---

## 9. Approval workflow / state machines (TS)

| Library | License | Version | Fit |
|---|---|---|---|
| Hand-rolled typed transition table | — | — | **Week 1:** `Draft → Submitted → BU-Approved → Treasury-Approved → CFO-Approved → Executed / Rejected`, with a DOA threshold map (tonnes × PHP value). About 80 lines plus zod; persists to SQLite with an audit trail. |
| xstate | MIT | 5.33.3 (30,422 stars) | 90-day: parallel approvals, timeouts and escalation, visualizer for docs |
| @xstate/store | MIT | 4.3.0 | lightweight alternative |
| robot3 | BSD-2 | 1.4.0 (29 KB) | minimal FSM alternative |

---

## 10. Charts (TS)

Paloma already ships lightweight-charts ^5.1.0 (Apache-2.0; 5.2.1 available; 17,803 stars) and recharts ^3.7.0 (MIT; 3.10.1 available; 27,690 stars). Keep them:
- lightweight-charts: futures curves, purchase-window markers, hedge entries
- recharts: coverage ladders, forecast fan charts, error leaderboards

Optional additions:
- @observablehq/plot 0.6.19 (ISC): quick small-multiple error heatmaps
- d3 7.9.2 (ISC): substitution-frontier plots
- visx 4.0 (MIT; last push 2026-06): optional
- echarts 6.1.0 (Apache-2.0): 60 MB unpacked and stylistically off-brand, avoid

---

## 11. Recommended Python environment matrix

**Env A, core** (extends `ml/requirements.txt` with no changes to existing pins):

| Package | Pin | Why it fits |
|---|---|---|
| numpy / pandas / scikit-learn / xgboost / torch | 2.2.3 / 2.2.3 / 1.6.1 / 3.1.3 / >=2.5 | existing |
| statsforecast | 2.1.1 | pandas<3 ✔ |
| utilsforecast | 0.2.17 | ✔ |
| mlforecast | 1.1.0 | pandas<3 ✔ |
| hierarchicalforecast | 1.5.3 | sklearn>=1.2 ✔ |
| mapie | 1.6.0 | sklearn>=1.4 ✔ |
| scoringrules | 0.11.0 | numpy>=2.0, Py>=3.12 ✔ |
| chronos-forecasting | 2.3.2 | torch>=2.2,<3; pandas<4 ✔ |
| skforecast (optional) | 0.26.0 | sklearn>=1.6 ✔, numba>=0.59 |
| darts (optional) | 0.48.1 | sklearn>=1.6.0 ✔ |
| highspy | 1.15.1 | cp313 win ✔ |
| pulp | 4.2.0 (+`[cbc]` optional) | Py>=3.12 ✔ |
| QuantLib | 1.44 | abi3 win ✔ |

Run `pip check` after install. Numba-based packages need numba>=0.61 for numpy 2.2 / Py3.13; this was not executed.

**Env B, deep/TSFM** (90-day, separate venv):
- torch>=2.10, neuralforecast 3.3.0 (torch>=2.9.1, lightning>=2.6.6)
- autogluon.timeseries 1.6.3 (pandas<2.4, Py<3.14)
- timesfm 3.0.2 loading **only** the 2.5 checkpoint
- riskfolio-lib 7.4.1 (sklearn>=1.7)

**Env C, Toto only:** toto-ts 0.2.0 with its hard pins (numpy 1.26.4, torch 2.7.0, sklearn 1.5.0, gluonts 0.16.2, Py 3.10–3.12).

**Never in product:** financepy, vectorbt, permetrics, tirex-ts, TimesFM 3.0 weights, Moirai 2.0 weights, glpk.js.

---

## 12. Top 10 for the 1-week CFO demo (ranked by value ÷ effort)

1. **CommodityFutures USDA adapters** (WASDE, NASS, AMS, FAS ESR): port to `server/procurement/data/` with the existing look-ahead gates. Feeds "does the data support this purchase window" and the AI brief.
2. **Paloma `server/quant/seasonality/findWindows.ts` + engine vol/regime**: reframe as "buy windows" per commodity (cheapest historical day-of-year bands with out-of-sample hit rate).
3. **statsforecast 2.1.1 + utilsforecast 0.2.17**: baseline price and requirement forecasts, rolling-origin CV and the error leaderboard in about one day.
4. **Chronos-2 (Apache, 120M)**: foundation-model challenger with quantiles and covariates. Runs on CPU for monthly series.
5. **mlforecast 1.1.0 + existing xgboost 3.1.3 + MAPIE 1.6.0**: driver-based model (stocks-to-use, COT, USD/PHP, freight PPI) with conformal bands. Shows "AI + ML", not just stats.
6. **highspy 1.15.1 (or YALPS 0.6.4 in-browser)**: least-cost feed LP giving corn↔feed-wheat↔SBM break-even prices. A strong B-MEG talking point.
7. **QuantLib 1.44 Black-76**: price caps and collars to show hedge alternatives vs. buying physical forward.
8. **Odoo / ERPNext / OFBiz data-model patterns** (port-pattern only): purchase contract, blanket order, receipt, landed-cost voucher with split methods, plus a hand-rolled typed approval FSM with a DOA matrix.
9. **CommodityFutures `md2pdf.ts` + `generate-guide.ts`**: one-click CFO pack (PDF + DOCX) with no new deps.
10. **Keyless data feeds**: FRED fredgraph.csv (IMF commodity prices, freight PPI), World Bank Pink Sheet xlsx and Yahoo PHP=X. Gives landed cost in PHP for all candidate commodities on day 1.

## 13. Top 10 for the 90-day roadmap

1. **hierarchicalforecast**: group-wide requirement forecasting reconciled across BU, plant and commodity, with MinTrace.
2. **Forecast-evaluation service**: scoringrules (CRPS, interval score), tracking signal, Diebold-Mariano and cost-of-error in PHP. Persisted per run in SQLite for an audit trail.
3. **TSFM bake-off in Env B**: Chronos-2, TimesFM 2.5 and Toto 2.0 (Env C), with AutoGluon-TimeSeries as the ensemble reference. Promote only models passing the permutation gate.
4. **neuralforecast 3.3.0** (NHITS/TFT) for long-horizon requirement drivers (herd/flock sizes, beer volumes).
5. **Pyomo or OR-Tools multi-period stochastic procurement model**: choose monthly physical, futures and options mix under budget, storage and coverage-policy constraints (CVaR objective). Riskfolio-Lib for portfolio-style CVaR checks.
6. **FAS PSD adapter (new) + AMS Grain Transportation freight + BSP USD/PHP**: close the data gaps for Philippine import balance and real ocean freight.
7. **frePPLe CE (MIT)**: evaluate as a planning back end (inventory buffers, supply netting), or copy its netting logic.
8. **xstate 5**: full DOA workflow with escalation and parallel sign-offs; generate workflow diagrams for the docs.
9. **Hedge book + IFRS 9 hedge-relationship module** (built in-house; no OSS exists): exposure ↔ hedge linking, dollar-offset/regression effectiveness, MTM from Databento settles.
10. **Supplier management** (ERPNext Supplier Scorecard pattern, port-pattern) plus **exceljs** export and **@react-pdf/renderer** board-pack templates.

---

## 14. Explicit blind spots

- No OSS CTRM, hedge-accounting, landed-cost/Incoterms or Philippine tariff library exists. These are build-it items.
- Licenses of nutrient tables (Feedipedia/NRC) and of the AMS GTR and FAO data were not verified.
- The web-search budget ran out mid-task, so metasfresh agri-procurement, YALPS docs, Tryton mirrors and FAO AMIS API access are unverified.
- GitHub's API rate-limited after about 75 calls, so stars for bt and backtesting.py were not retrieved.
- Python compatibility comes from PyPI metadata only. Nothing was installed or run (read-only task).

## Sources
- Nixtla statsforecast (GitHub) — https://github.com/Nixtla/statsforecast (2026-11-07)
- statsforecast on PyPI — https://pypi.org/project/statsforecast/ (2026-07-16)
- Nixtla utilsforecast — https://github.com/Nixtla/utilsforecast (2026-11-07)
- Nixtla mlforecast — https://github.com/Nixtla/mlforecast (2026-11-07)
- Nixtla neuralforecast on PyPI — https://pypi.org/project/neuralforecast/ (2026-10-07)
- Nixtla hierarchicalforecast — https://github.com/Nixtla/hierarchicalforecast (2026-11-07)
- Darts — https://github.com/unit8co/darts (2026-11-07)
- sktime — https://github.com/sktime/sktime (2026-11-07)
- skforecast — https://github.com/skforecast/skforecast (2026-11-07)
- MAPIE — https://github.com/scikit-learn-contrib/MAPIE (2026-11-07)
- scoringrules on PyPI — https://pypi.org/project/scoringrules/ (2026-06-06)
- Prophet (meta/prophet) — https://github.com/facebook/prophet (2026-11-07)
- GluonTS — https://github.com/awslabs/gluonts (2026-11-07)
- Salesforce Merlion (archived) — https://github.com/salesforce/Merlion (2026-03-11)
- AutoGluon — https://github.com/autogluon/autogluon (2026-11-07)
- Chronos-2 model card — https://huggingface.co/amazon/chronos-2 (2026-06-05)
- Chronos-2 paper (arXiv 2510.15821) — https://arxiv.org/html/2510.15821v1 (2025-10)
- chronos-forecasting repo — https://github.com/amazon-science/chronos-forecasting (2026-10-05)
- TimesFM repo (license notice on 3.0 weights) — https://github.com/google-research/timesfm (2026-09-29)
- timesfm on PyPI — https://pypi.org/project/timesfm/ (2026-09-09)
- TimesFM 2.5 model card — https://huggingface.co/google/timesfm-2.5-200m-pytorch (2025-10-02)
- TimesFM 3.0 model card — https://huggingface.co/google/timesfm-3.0-pytorch (2026-08-24)
- Moirai 2.0 small model card — https://huggingface.co/Salesforce/moirai-2.0-R-small (2026-01-29)
- TiRex NXAI Community License — https://raw.githubusercontent.com/NX-AI/tirex/main/LICENSE (2026-11-07)
- TiRex-2 model card — https://huggingface.co/NX-AI/TiRex-2 (2026-10-07)
- Datadog Toto — https://github.com/DataDog/toto (2026-11-02)
- toto-ts on PyPI — https://pypi.org/project/toto-ts/ (2026-02-26)
- Beri, 'Chronos-2 Is the Self-Host Pick in TimesFM vs Chronos vs Moirai' — https://www.beri.net/article/timesfm-vs-chronos-vs-moirai-time-series-foundation-model-licence-bigquery-sagemaker-cost-2026 (2026-10-06)
- Odoo stock_landed_costs model source — https://raw.githubusercontent.com/odoo/odoo/18.0/addons/stock_landed_costs/models/stock_landed_cost.py (2026-11-07)
- Odoo LICENSE (LGPL-3) — https://github.com/odoo/odoo/blob/master/LICENSE (2026-11-07)
- ERPNext Landed Cost Voucher docs — https://docs.frappe.io/erpnext/user/manual/en/landed-cost-voucher (2026-11-07)
- ERPNext Landed Cost Voucher doctype JSON — https://github.com/frappe/erpnext/blob/develop/erpnext/stock/doctype/landed_cost_voucher/landed_cost_voucher.json (2026-11-07)
- ERPNext Blanket Order doctype JSON — https://github.com/frappe/erpnext/blob/develop/erpnext/manufacturing/doctype/blanket_order/blanket_order.json (2026-11-07)
- Apache OFBiz framework — https://github.com/apache/ofbiz-framework (2026-11-07)
- metasfresh (GPL-2) — https://github.com/metasfresh/metasfresh (2026-11-07)
- iDempiere (GPL-2) — https://github.com/idempiere/idempiere (2026-11-06)
- Dolibarr — https://github.com/Dolibarr/dolibarr (2026-11-07)
- trytond-purchase on PyPI — https://pypi.org/project/trytond-purchase/ (n/a)
- frePPLe (COPYING: MIT dual licensing) — https://github.com/frePPLe/frepple (2026-11-06)
- OpenBoxes (EPL-1.0) — https://github.com/openboxes/openboxes (2026-11-06)
- HiGHS — https://github.com/ERGO-Code/HiGHS (2026-11-07)
- PuLP on PyPI (CBC no longer bundled) — https://pypi.org/project/pulp/ (2026-10-22)
- Pyomo — https://github.com/Pyomo/pyomo (2026-11-05)
- Google OR-Tools — https://github.com/google/or-tools (2026-11-07)
- YALPS — https://github.com/IanManske/YALPS (2026-03-02)
- highs-js — https://github.com/lovasoa/highs-js (2026-10-16)
- glpk.js (GPL-3) — https://github.com/jvail/glpk.js (2025-12-24)
- plend least-cost formulation — https://pypi.org/project/plend/0.1.4 (2020-06-29)
- QuantLib — https://github.com/lballabio/QuantLib (2026-11-06)
- QuantLib on PyPI — https://pypi.org/project/QuantLib/ (2026-10-13)
- FinancePy (GPL-3) — https://github.com/domokane/FinancePy (2026-11-06)
- Riskfolio-Lib — https://github.com/dcajasn/Riskfolio-Lib (2026-11-04)
- vectorbt LICENSE (Commons Clause) — https://github.com/polakowo/vectorbt/blob/master/LICENSE.md (2026-11-07)
- nautilus_trader (LGPL-3) — https://github.com/nautechsystems/nautilus_trader (2026-11-07)
- risktools-dev (GPL-3) — https://github.com/bbcho/risktools-dev (2026-08-30)
- ComTech: Is now the time for open source CTRM? — https://issuu.com/ctrmcenter/docs/is-now-the-time-for-open-source-in- (n/a)
- ION Hedge Accounting — https://iongroup.com/products/commodities/hedge-accounting (n/a)
- xippios sdk-usda-wasde — https://github.com/xippios/sdk-usda-wasde (2026-10-29)
- xippios sdk-usda-psd — https://github.com/xippios/sdk-usda-psd (2026-10-29)
- usda-fas-sdk on PyPI — https://pypi.org/project/usda-fas-sdk/ (2026-05-10)
- cot_reports — https://github.com/NDelventhal/cot_reports (2024-04-06)
- fredapi — https://github.com/mortada/fredapi (2026-01-28)
- yfinance — https://github.com/ranaroussi/yfinance (2026-11-05)
- FRED IMF maize price CSV — https://fred.stlouisfed.org/graph/fredgraph.csv?id=PMAIZMTUSDM (2026-11-07)
- FRED Deep Sea Freight PPI CSV — https://fred.stlouisfed.org/graph/fredgraph.csv?id=PCU483111483111 (2026-11-07)
- World Bank CMO Pink Sheet monthly xlsx — https://thedocs.worldbank.org/en/doc/18675f1d1639c7a34d463f59263ba0a2-0050012025/related/CMO-Historical-Data-Monthly.xlsx (2026-11-07)
- Yahoo Finance chart API PHP=X — https://query1.finance.yahoo.com/v8/finance/chart/PHP=X?range=5d&interval=1d (2026-11-07)
- xstate — https://github.com/statelyai/xstate (2026-11-07)
- TradingView lightweight-charts — https://github.com/tradingview/lightweight-charts (2026-11-06)
- Recharts — https://github.com/recharts/recharts (2026-11-07)
- Observable Plot — https://github.com/observablehq/plot (2026-11-05)
- docx (dolanmiu) — https://github.com/dolanmiu/docx (2026-11-06)
- pdfmake — https://github.com/bpampuch/pdfmake (2026-11-07)
- react-pdf — https://github.com/diegomura/react-pdf (2026-11-03)
- exceljs — https://github.com/exceljs/exceljs (2025-01-21)
