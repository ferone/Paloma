# web:forecasting-method

## Title
12-month commodity price and requirements forecasting with full error tracking: benchmarks, methods, metrics, backtest protocol and a CFO forecast scorecard for the SMC procurement module (research as of 2026-11-08)

## Summary
1. The baseline to beat is the futures curve, not a clever model. IMF WP/11/254 (Reichsfeld & Roache, 2011) found that out of sample, futures forecasts at horizons up to 2 years are hard to beat. Bowman & Husain (IMF WP/04/41) found futures-based models beat judgment and history-only models, and the gap was largest at long horizons. Chinn & Coibion (J. Futures Markets 2014) put corn, soybean and wheat futures RMSE at about 0.91-0.97 of a random walk, with wheat the weakest. Univariate ARIMA did worse than no-change (relative RMSE about 1.2-1.65), and the predictive content of futures has been falling since the early 2000s. So every price model must report skill vs BOTH no-change and the futures curve.
2. USDA's own WASDE "Reliability" tables (WASDE-676, 9 Oct 2026) cover quantities only, with no price row. Evidence on price accuracy comes from Hoffman et al. 2015: a combination of WASDE and futures forecasts cut corn price RMSE by 12-16% (seen as a summary only). Wang & Zhang (arXiv 2601.06371, revised Sep 2026; preprint) claim zero-shot foundation models beat USDA's futures-based season-average price forecasts for 3 of 4 commodities. The WASDE table's plain-language format ("2 in 3 chance within RMSE, 9 in 10 within the 90% band, years above/below final") is a ready template for a CFO.
3. Foundation models: on fev-bench (100 tasks, NeurIPS 2026 version) Chronos-2 has 47.3% skill over Seasonal Naive on probabilistic error (SQL) and a 91.4% win rate. TiRex scores 42.6%, TimesFM-2.5 42.2%, Toto-1.0 40.8%, Moirai-2.0 39.3%, and the statistical ensemble only 20.7%. fev-bench has NO commodity domain, so treat this as a prior, not proof. Covariates matter: Chronos-2 scores 47.0% with covariates vs 40.9% without.
4. Licensing decides which models we can ship. Chronos-2 is Apache-2.0 with covariates and runs on CPU or GPU, so it is the only zero-shot model we can drop in. TimesFM-3 (Aug 2026) weights are non-commercial; commercial use is allowed only via Google Cloud. Moirai-2 is CC-BY-NC. TiRex 1.x needs an NXAI commercial licence. toto-ts and uni2ts also pin numpy 1.26 and torch 2.7, which clashes with Paloma's numpy 2.2.3.
5. Recommended stack, pinned against PyPI on 2026-11-08 and compatible with Paloma/ml (numpy 2.2.3, pandas 2.2.3):
   - statsforecast 2.1.1: naive/seasonal naive, AutoETS/ARIMA(X)/Theta/MSTL.
   - mlforecast 1.1.0 + LightGBM 4.7.0 / XGBoost: direct multi-horizon models with lags and point-in-time fundamentals.
   - chronos-forecasting 2.3.2.
   - utilsforecast 0.2.17 and scoringrules 0.11.0 for metrics.
   - MAPIE 1.6.0 (TimeSeriesRegressor with method 'enbpi' or 'aci') for conformal intervals.
   - Optional: neuralforecast 3.3.0, which needs torch>=2.9.1.
   - Hard constraint: statsforecast and mlforecast require pandas<3, so do NOT upgrade to pandas 3.1.
6. Evaluation: monthly rolling origins over expanding windows, h=1..12. Point metrics are ME, MAE, RMSE, MAPE (prices only), MASE/RMSSE and Theil's U. Directional hit rate is tested with Pesaran-Timmermann. For quantiles and intervals: pinball/CRPS, 80/90% coverage and Winkler score. Pairwise tests are Diebold-Mariano with HAC lag h-1 and the Harvey-Leybourne-Newbold correction; Giacomini-White needs a FIXED rolling window. Skill scores carry paired-bootstrap confidence intervals. Forecast value added (FVA) is shown as a stairstep: naive, then futures, then statistical, then ML/foundation model, then ensemble, then analyst override, then committee.
7. Honest power caveat: 12-month-ahead monthly origins overlap heavily. About 15 years of origins gives only about 15 independent 12-month outcomes, so rankings must be shown with confidence intervals and rank-stability statistics, never as a single leaderboard.
8. Clean out-of-sample for foundation models: score them only on origins after their release dates (Chronos-2: 20 Oct 2025), because their pretraining corpora may include public commodity series. fev-bench itself reports leakage for some models.
9. Demand is price-dependent in the Philippines. FAS Manila reports feed millers switch between corn and feed wheat on relative price: feed wheat imports rose 37.2% in Jul-Dec 2025, and Energy Supply treats wheat as 95% corn-equivalent. So forecast an 'energy-grain pool' (production plan x technical coefficient), then split it by relative landed price.
10. Philippine demand forecasts get revised a lot, which justifies tracking forecasts by vintage. FAS Manila raised its MY2025/26 corn feed use estimate from 6.00 to 6.55 MMT (+9.2%) and imports from 2.25 to 2.765 MMT (+22.9%) between the March and September 2026 reports. MY2026/27 corn consumption went from 10.25 MMT (Mar) to 10.92 MMT (Sep).
11. Shocks to model as regimes or scenarios:
    - ASF: hog herd 12.70M (Jan 2019) -> 8.79M (Jan 2026) -> 8.93M (Jul 2026). The first commercial ASF vaccine (AVAC) was approved on 2 Sep 2026.
    - Poultry boom: broilers 79.8M (+16.5% y/y), layers 59.0M (+12.3%).
    - Moderate-to-strong El Nino in 2026/27.
    - Peso: down 18.9% vs AUD (Australia supplies 99% of feed wheat); PHP/USD 62.73 on 17 Sep 2026.
12. Overrides: industry evidence (Gilliland/SAS 2015, citing Fildes & Goodwin and Morlidge) found:
    - 75% of statistical forecasts were adjusted by hand, and small adjustments added nothing.
    - 52% of forecasts in 8 companies failed to beat naive.
    - At one food manufacturer, overrides made forecasts worse 60% of the time.
    So each override must be logged with a reason and scored for FVA.

## Key numbers
- Chronos-2 fev-bench probabilistic skill vs Seasonal Naive (SQL): 47.3 % skill (win rate 91.4%) [high] https://arxiv.org/html/2509.26468v5 as of 2026-11-04 (v5)
- Statistical ensemble (SCUM) fev-bench SQL skill: 20.7 % skill (win rate 45.5%) [high] https://arxiv.org/html/2509.26468v5 as of 2026-11-04
- TiRex / TimesFM-2.5 / Toto-1.0 / Moirai-2.0 fev-bench SQL skill: 42.6 / 42.2 / 40.8 / 39.3 % skill [high] https://arxiv.org/html/2509.26468v5 as of 2026-11-04
- Chronos-2 skill with vs without covariates (42 covariate tasks): 47.0 vs 40.9 % skill [high] https://arxiv.org/html/2509.26468v5 as of 2026-11-04
- Grain futures RMSE relative to random walk, ~3-month horizon (corn/soy/wheat), 1990-2012: 0.93 / 0.96 / 0.95 ratio (~0.91-0.97 across reported cells) [medium] https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf as of 2014
- Out-of-sample ARIMA RMSE relative to random walk, grains: 1.26-1.65 ratio (>1 = worse than no-change) [medium] https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf as of 2014
- WASDE+futures composite RMSE reduction for corn price: 12-16 % [medium] https://agris.fao.org/search/es/records/65df274463b8185d9cab2932 (Hoffman et al. 2015) as of 2015
- WASDE-676 2026/27 US season-average farm prices corn / wheat / soybeans / SBM: 4.70 $/bu / 6.30 $/bu / 12.00 $/bu / 340 $/short ton [high] https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf as of 2026-10-09
- WASDE U.S. corn production October projection RMSE / 90% CI: 2.7 / 4.6 % [high] https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf as of 2026-10-09
- Philippines corn total consumption MY2026/27 (FAS Manila): 10.92 MMT (10.25 in Mar-2026 report) [high] https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf as of 2026-09-23
- Philippines corn feed & residual MY2025/26 revision: 6.00 -> 6.55 (+9.2%) MMT [high] GAIN RP2026-0030 as of 2026-09-23
- Philippines corn imports MY2025/26 revision: 2.25 -> 2.765 (+22.9%) MMT [high] GAIN RP2026-0030 as of 2026-09-23
- Philippines wheat imports MY2026/27 / MY2025/26: 7.10 / 7.73 MMT [high] GAIN RP2026-0030 as of 2026-09-23
- Feed wheat imports MY2025/26 (99% Australia) / milling wheat (77% US): 4.09 / 3.449 MMT [high] GAIN RP2026-0030 as of 2026-09-23
- Philippine hog inventory: 12.70M (Jan 2019) -> 8.79M (Jan 2026) -> 8.93M (Jul 2026) head [high] GAIN RP2026-0007 and RP2026-0030 as of 2026-09-23
- Broiler / layer inventory Jul 2026: 79.8M (+16.5% y/y) / 59.0M (+12.3%) birds [high] GAIN RP2026-0030 as of 2026-09-23
- Peso depreciation mid-2025 to 2026 peak vs AUD / USD: 18.9 / 8.5 % [high] GAIN RP2026-0030 as of 2026-09-17 (PHP/USD 62.73)
- Tariffs: milling wheat / feed wheat / corn in-quota / out-quota: 0 / 7 / 5 / 15 % [high] GAIN RP2026-0007 (EO 62, 2024) as of 2026-03-30
- Feed wheat import growth Jul-Dec 2025 y/y (substitution evidence): 37.2 % [high] GAIN RP2026-0007 as of 2026-03-30
- Share of statistical forecasts manually adjusted (Fildes & Goodwin): 75 % [high] https://www.sas.com/content/dam/SAS/en_us/doc/whitepaper1/forecast-value-added-analysis-106186.pdf as of 2015 (citing 2007 study)
- Forecasts failing to beat naive (Morlidge, 8 companies, 300k forecasts): 52 % [high] SAS FVA white paper 2015 as of 2014 study
- Malt per hL beer (generic): 15-17 kg/hL [medium] https://www.beer-brewing.com/beer_brewing/beer_brewing_barley_malts/types_barley_malts.htm
- Wheat flour extraction rate (generic): 72-76 % [medium] https://asbe.org/?p=12568
- SBM inclusion broiler / layer: 25-30 / 20-25 % of diet [medium] https://avinews.com/ph/philippine-soybean-meal-imports-to-rise-3-1-in-2025-26 as of 2025-04-11

## Recommendations
- Treat the futures-implied landed cost (strip + basis + freight + FX) as the main benchmark, alongside no-change (prices), seasonal naive (demand) and WASDE (US prices only). Only promote a model to the CFO view if it beats the futures benchmark with a Diebold-Mariano/HLN p<0.10 at that horizon. Otherwise show the futures forecast with a calibrated fan.
- For the 1-week demo, build a three-family ensemble: statsforecast (AutoETS/AutoTheta/ARIMAX) + mlforecast-LightGBM (direct h=1..12, quantile objective, point-in-time WASDE stocks-to-use, COT, ENSO, FX features) + Chronos-2 zero-shot with covariates. Combine by median/quantile averaging and calibrate with rolling conformal (MAPIE TimeSeriesRegressor 'aci').
- Pin a separate ml/forecast/requirements.txt to Paloma's numpy==2.2.3 and pandas==2.2.3. Do NOT move to pandas 3.x, because statsforecast and mlforecast require pandas<3. Add statsforecast==2.1.1, mlforecast==1.1.0, utilsforecast==0.2.17, lightgbm==4.7.0, statsmodels==0.15.0, mapie==1.6.0, scoringrules==0.11.0, chronos-forecasting==2.3.2 and fev==0.10.0. Keep neuralforecast, Toto and Moirai out of the main environment.
- Exclude TimesFM-3 self-hosted weights (non-commercial), Moirai-2 (CC-BY-NC) and TiRex 1.x (NXAI commercial licence) from anything shipped to a customer. Record the licence per model in the model registry.
- Implement the metric spec as a single Python scoring module plus a TypeScript mirror for UI recomputation: ME, MAE, RMSE, MAPE (prices only), WAPE, MASE/RMSSE, Theil U2, rRMSE vs futures, skill score with bootstrap CI, directional hit rate + Pesaran-Timmermann, pinball/CRPS, 80/90% coverage, Winkler, PIT, DM+HLN, GW (rolling window), FVA stairstep and procurement-value-added in PHP.
- Make every live forecast immutable (model, version, origin, horizon, quantiles, input hash) and auto-score it when actuals arrive. That way the track record keeps growing after the demo and the scorecard shows 'n origins scored'.
- Fix the look-ahead in CommodityFutures/lib/data/usda-wasde.ts: it stamps pubTimestamp as ReportDate T00:00Z, but WASDE releases at 12:00 ET. Start archiving our own vintages of PSA/FAS/BAI data now, because those sources revise without keeping a vintage history.
- Model feed grains as a corn-equivalent energy pool (wheat = 0.95 corn-eq) with a relative-landed-price share model for corn vs feed wheat. Forecasting corn alone will produce large spurious errors when millers switch.
- Add explicit regime/scenario overlays for 2027: ASF vaccine-driven hog repopulation (AVAC approved 2 Sep 2026), continued poultry growth, El Nino 2026/27 and peso/AUD weakness. Report error conditional on regime.
- Score foundation models separately on origins after their release date (Chronos-2: 20 Oct 2025) to avoid pretraining leakage. Badge earlier backtest results as 'possible pretraining overlap'.
- For the CFO, lead with the WASDE-style plain-language reliability sentence and the Fed-SEP-style history-based fan, plus the FVA stairstep and realised-cost-vs-ratable-buying panel. Show 'track record building' rather than a skill number while fewer than 24 origins are scored.
- Ask SMC for the actual grist ratios (malt/adjunct per hL by brand), feed formulation matrices by species and phase, flour extraction by mill, monthly production plans and historical consumption. The generic coefficients here are placeholders.

## Gaps
- The WebSearch session budget (200 calls shared across agents) ran out mid-task. These were therefore NOT verified: the live GIFT-Eval leaderboard, Bank of England fan-chart methodology text, Nixtla docs for AutoTBATS in statsforecast 2.1.1, the TimesFM-2.5 licence text, the arch package MCS API, DepEd school-calendar changes, avian influenza in the Philippines in 2026, and monthly San Miguel Brewery volume seasonality.
- Diebold-Mariano (1995), Harvey-Leybourne-Newbold (1997), Giacomini-White (2006), Hyndman-Koehler (2006), Gneiting-Raftery (2007), M4/M5 and EnbPI/ACI papers are cited from canonical knowledge. They were not fetched this session (Diebold PDF returned 403).
- Chinn & Coibion table cells were garbled by text extraction. The 3-month relative RMSEs (0.93/0.96/0.95) and ARIMA ratios are medium confidence; 6- and 12-month cells could not be reliably attributed.
- Hoffman et al. (2015) results were seen only via a search summary, not the full text.
- Wang & Zhang (arXiv 2601.06371) is a preprint and its 'improvement' metric is undefined on the abstract page. The other two commodities it covers were not identified.
- fev-bench and GIFT-Eval contain no commodity-price domain. How well foundation models transfer to monthly grain prices is unproven. Vendor claims for TimesFM-3, Toto 2.0, Timestral, t0 and TabPFN-TS-3 are unverified.
- The USDA WASDE reliability tables contain no price rows. No USDA-published season-average price accuracy table was found.
- The PSA swine situation report (monthly farmgate prices) returned 403, so Christmas and Holy Week effects are quantified only by news anecdotes.
- Technical coefficients (malt kg/hL, corn and SBM inclusion, extraction) are generic international values, not SMC or Philippine-commercial values. The corn-inclusion range of 50-65% is the author's estimate.
- The SMC-specific volumes, grist and formulation sheets, and historical consumption needed to calibrate demand models are not public.

## Reusable
- [port-pattern] Purged walk-forward split, nested model selection and permutation gate (Python) — C:\Development Projects\Paloma\ml\pipeline.py (proprietary (own repo)): Port purged_split/walk_forward to multi-horizon (h=1..12) monthly origins. Purge h-1 overlapping labels. Swap the AUC statistic for CRPS or rRMSE vs futures. Keep inner-window model selection.
- [port-pattern] Leakage tests on synthetic data (scrambled labels, purge counts) — C:\Development Projects\Paloma\ml\test_pipeline.py: Clone the tests for the forecast backtester: scrambled-target test must give skill ≈ 0; purge count must equal h-1.
- [copy-code] Validation status vocabulary + familywise alpha correction — C:\Development Projects\Paloma\shared\ml.ts: Reuse ValidationStatus ('passed'|'failed'|'untested') and the ML_GATE/Bonferroni idea for DM tests across commodities × horizons.
- [copy-code] Vintage-preserving WASDE adapter — C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts: Use parseWasde/fetchWasdeFundamental for point-in-time stocks-to-use features. Change pubTimestamp to the 12:00 ET release time.
- [copy-code] Exogenous data adapters (CFTC COT, NASS, AMS, FAS export sales, Databento curves, contract stitching) — C:\Development Projects\CommodityFutures\lib\data\ (cftc-cot.ts, usda-nass.ts, usda-ams.ts, fas-esr.ts, databento.ts, stitch.ts): Feed the mlforecast/Chronos-2 covariate frames. Use unadjusted contract settles for the futures-implied benchmark.
- [port-pattern] Regime classification for conditional error — C:\Development Projects\CommodityFutures\lib\validation\regimes.ts: Tag each origin with a regime (ENSO, stocks-to-use tercile, ASF state) and report metrics by regime in the scorecard.
- [port-pattern] Gated forecast multiplier (unvalidated model = neutral) — C:\Development Projects\Paloma\server\quant\engine\forecast.ts: Apply the same gate to procurement timing signals: no influence unless the forecast passed its backtest gate.
- [copy-code] fev-bench skill score / win rate / SQL formulas and the fev evaluation library — https://arxiv.org/html/2509.26468v5 ; pip fev==0.10.0 (Apache-2.0): Use the exact Eq.2-4 definitions (geometric-mean clipped ratio, paired bootstrap B=1000, fill failures with the baseline) for the leaderboard.
- [copy-code] Chronos-2 zero-shot forecaster with covariates — https://huggingface.co/amazon/chronos-2 ; pip chronos-forecasting==2.3.2 (Apache-2.0): Chronos2Pipeline.from_pretrained('amazon/chronos-2').predict_df(context_df, future_df=..., prediction_length=12, quantile_levels=[0.05..0.95]).
- [copy-code] Nixtla statsforecast/mlforecast/utilsforecast stack — https://pypi.org/project/statsforecast/ (2.1.1), mlforecast 1.1.0, utilsforecast 0.2.17 (Apache-2.0): cross_validation(h=12, step_size=1, n_windows=N) for rolling origins. utilsforecast.losses for mae/rmse/mase/rmsse/quantile_loss/scaled_crps.
- [copy-code] MAPIE time-series conformal intervals — https://mapie.readthedocs.io/en/stable/api/ (mapie==1.6.0) (BSD-3-Clause): TimeSeriesRegressor(method='aci' or 'enbpi', cv=BlockBootstrap(...)) wrapped around LightGBM per horizon.
- [reference-only] WASDE reliability-table format and Fed SEP forecast-uncertainty box — https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf (p.35-37); https://www.federalreserve.gov/monetarypolicy/files/fomcprojtabl20250618.pdf: Copy the presentation pattern: RMSE, 90% band, avg/min/max miss, years above/below final; history-based 70-90% fan; 'uncertainty vs normal' and risk-balance flags.
- [port-pattern] FVA stairstep analysis method — https://www.sas.com/content/dam/SAS/en_us/doc/whitepaper1/forecast-value-added-analysis-106186.pdf: Stairstep table Naive→Futures→Stat→ML→Ensemble→Override→Committee with Δerror per step. Log overrides with reason codes.

## Report
# Forecasting and error-tracking research for the Commodity Procurement module

Scope: 12-month-ahead PRICE forecasts (yellow corn, milling/feed wheat, soybean meal, barley malt, sugar; landed in PHP) and REQUIREMENTS forecasts (Brewery, B-MEG feeds, Magnolia poultry, Monterey hogs, Purefoods, San Miguel Mills) for San Miguel Corporation (SMC).

Research date: 2026-11-08. WebSearch budget ran out partway through, so some items are cited from canonical references without being re-fetched. They are flagged.

---

## 1. Benchmarks: what a 12-month commodity price forecast must beat

| Benchmark | Evidence | Implication for us |
|---|---|---|
| **No-change / random walk** (spot, or front-month settle) | Chinn & Coibion, "The Predictive Content of Commodity Futures", *J. Futures Markets* 34(7):607-636, 2014 ([PDF](https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf)). Tested 1990-2012 on 3/6/12-month horizons. Futures RMSE relative to a no-drift random walk (first column, 3-month) is about **0.93 corn, 0.96 soybeans, 0.95 wheat**. Out-of-sample **ARIMA relative RMSE is about 1.26-1.65 for grains, i.e. worse than no-change**. Agricultural and energy futures do "much better" than metals on unbiasedness. Predictive content shows a **broad decline since the early 2000s**. | Always show the no-change model. Plain univariate ARIMA on prices is a known loser at 12 months. Note: the table cells were garbled by pdftotext, so horizon-specific values are medium/low confidence; the qualitative findings are high confidence. |
| **Futures curve as the forecast** | Reichsfeld & Roache, IMF WP/11/254 (Nov 2011) ([IMF](https://www.imf.org/en/publications/wp/issues/2016/12/31/do-commodity-futures-help-forecast-spot-prices-25325)). Covers 10 commodities up to 2 years ahead. In-sample tests reject efficiency, but **out of sample the futures forecast is "hard to beat"**. Its performance does not depend on curve slope or on bull vs bear markets. Bowman & Husain, IMF WP/04/41 (Mar 2004) ([IMF](https://www.imf.org/en/publications/wp/issues/2016/12/30/forecasting-commodity-prices-futures-versus-judgment-17205)). Covers 15 commodities. Futures-based error-correction models **beat judgment and history-only models, with the largest gains at longer horizons**. | The futures strip (CBOT ZC/ZW/KE/ZM, ICE SB, Euronext malting barley proxy) plus basis, freight and FX is the "market-implied landed cost". It is the primary benchmark, and every model's skill is reported against it. |
| **Oil counter-example** | Alquist & Kilian, *J. Applied Econometrics* 25(4), 2010 ([CEPR DP](https://repec.cepr.org/repec/cpr/ceprdp/DP8388.pdf)). Oil futures are **less accurate than no-change in MSPE terms and more biased**, mainly because of basis variability. | We cannot assume futures beat no-change for every commodity. Test both per commodity and horizon (relevant to sugar, palm oil and the freight legs). |
| **USDA/WASDE** | WASDE-676 (9 Oct 2026) ([PDF](https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf)). 2026/27 U.S. season-average farm price: corn **$4.70/bu**, wheat **$6.30/bu**, soybeans **$12.00/bu**, SBM **$340/short ton**. Its "Reliability of October Projections" tables (1981/82-2025/26) cover production, exports, use and stocks, and **contain no price row** (verified by text extraction). Example: U.S. corn production RMSE 2.7%, 90% CI 4.6%. Price accuracy studies: Hoffman et al. 2015, *Agricultural Economics* ([record](https://agris.fao.org/search/es/records/65df274463b8185d9cab2932)). Over 1980/81-2012/13, WASDE corn price projections had lower RMSE than futures-adjusted forecasts in 9 of 16 forecast months (4 significant), and **a composite cut RMSE by 12-16%** (seen only as a summary). Wang & Zhang, arXiv [2601.06371](https://arxiv.org/abs/2601.06371) (v3, 22 Sep 2026, preprint). 17 methods on USDA ERS monthly prices 1997-2025: zero-shot foundation models beat USDA's futures-based season-average price forecast on 3 of 4 commodities, e.g. Time-MoE "54.9% improvement on wheat, 18.5% on corn" for 2017-2024. The "improvement" metric is undefined on the abstract page. | Add **"WASDE/ERS projection"** as a third benchmark for U.S. prices. Also add a **WASDE+futures+model combination**, because combination is the documented winner. |
| **World Bank / IMF evaluations** | World Bank *Commodity Markets Outlook*, Apr 2023 Special Focus: futures-based forecasts "often lead to large forecast errors" for industrial commodities. Apr 2024: "no one-approach-beats-all"; macro-econometric models do better at long horizons. The underlying WP (Arroyo-Marioli, Khadan, Ohnsorge, Yamazaki) uses **Diebold-Mariano** and **Pesaran-Timmermann** tests ([OKR](https://openknowledge.worldbank.org/entities/publication/83224f19-670d-447a-81d5-5b326219caba/full)). | Adopt the same test pair (DM for accuracy, PT for direction). Expect method rankings to change with horizon. |

**Net design rule:** benchmarks are B0 = no-change, B1 = seasonal naive (for demand), B2 = futures-implied (plus basis, freight, FX for landed cost), B3 = WASDE/ERS (U.S. prices only). No model is promoted to the CFO view unless it beats B2 with statistical support.

---

## 2. Methods and current evidence

### 2.1 Recent public benchmark evidence

fev-bench (Shchur et al., arXiv [2509.26468](https://arxiv.org/html/2509.26468v5), v5 4 Nov 2026, NeurIPS 2026 E&D track):
- 100 tasks, 46 with covariates.
- 7 domains: energy, nature, cloud, mobility, economics, health, retail. **There is no commodities domain.**
- Skill = 1 − geometric mean of clipped error ratios vs Seasonal Naive; paired-bootstrap confidence intervals (B=1000).

| Model (fev-bench full) | SQL win rate | SQL skill | MASE skill | Licence of weights |
|---|---|---|---|---|
| Chronos-2 (Amazon, 120M, Oct 2025) | 91.4% | **47.3%** | 35.5% | Apache-2.0 ([HF](https://huggingface.co/amazon/chronos-2)) |
| TiRex (NXAI) | 83.3% | 42.6% | 30.0% | NXAI Community License; commercial licence required ([HF](https://huggingface.co/NX-AI/TiRex/tree/main)) |
| TimesFM-2.5 (Google) | 79.6% | 42.2% | 30.2% | Apache-2.0 (not re-verified this session) |
| Toto-1.0 (Datadog) | 72.4% | 40.8% | 28.2% | Apache-2.0 |
| Moirai-2.0 (Salesforce) | 67.4% | 39.3% | 27.2% | CC-BY-NC-4.0 (research only) |
| Chronos-Bolt | 67.0% | 38.9% | 26.5% | Apache-2.0 |
| Statistical ensemble (AutoETS/ARIMA/Theta "SCUM") | 45.5% | 20.7% | 16.4% | n/a |
| Seasonal Naive | 19.6% | 0 | 0 | n/a |

Additional findings:
- **Covariates matter**: on 42 dynamic-covariate tasks, Chronos-2 scores 47.0% with covariates vs 40.9% without. Multivariate gains are small (55.0% vs 54.4%).
- Newer entries:
  - **TimesFM-3** (330M, released 31 Aug 2026; multivariate; past and future covariates) claims the top rank on GIFT-Eval and fev-bench. Its weights are under `timesfm-non-commercial-license-v1.0`; commercial use is allowed "through authorized Google Cloud services" such as BigQuery ML ([GitHub](https://github.com/google-research/timesfm)).
  - **Toto 2.0** claims #1 on GIFT-Eval ([Datadog](https://www.datadoghq.com/blog/ai/toto-2/)).
  - Vendor claims for Timestral, t0 and TabPFN-TS-3 are not independently verified.
- **Commodity-specific evidence is thin.** Wang & Zhang (above) is the only recent agricultural price study found, and it is a preprint. **Ranking transfer to monthly grain prices is unproven.** Treat TSFMs as strong candidates that must earn their place in our own backtest.

### 2.2 Method list and recommendation

| Tier | Method | Library (pinned, PyPI 2026-11-08) | Use for | Priority for 1-week demo |
|---|---|---|---|---|
| B | Naive, Seasonal Naive, Random Walk with drift, Historic Average, WindowAverage | `statsforecast==2.1.1` | All benchmarks | Must |
| B | Futures-implied price (strip interpolation by delivery month + basis + freight + FX) | custom TS (reuse Databento curve code) | Price benchmark B2 | Must |
| 1 | AutoETS, AutoTheta / DynamicOptimizedTheta, MSTL, AutoARIMA with exogenous `X_df` (ARIMAX/SARIMAX) | `statsforecast==2.1.1`; `statsmodels==0.15.0` for interpretable SARIMAX coefficients | Demand (seasonal), price ARIMAX with stocks-to-use, ENSO ONI, DXY/PHP, curve slope | Must |
| 1 | TBATS / AutoTBATS | statsforecast (TBATS availability in 2.1.1 not re-verified) | Multiple seasonality in weekly demand | Later |
| 1 | Prophet | `prophet==1.5.0` | Only as a recognisable baseline for stakeholders; independent benchmarks generally rank it below ETS/Theta (not re-verified) | Optional |
| 2 | LightGBM/XGBoost, **direct strategy** (one model per h=1..12), lags 1-24, rolling mean/std, month dummies, exogenous point-in-time fundamentals, **quantile objective** (P05..P95) | `mlforecast==1.1.0`, `lightgbm==4.7.0`, `xgboost` (Paloma pins 3.1.3; latest 3.4.1) | Price and demand with drivers; pooled across commodities (global model) | Must (price), Should (demand) |
| 3 | N-BEATS, N-HiTS, TFT, DeepAR | `neuralforecast==3.3.0` (needs `torch>=2.9.1`, ray, lightning) | Only pooled across 20+ series; monthly data is small, and TFT was beaten by TSFMs on fev-bench | Research |
| 4 | **Chronos-2** zero-shot with past and known-future covariates; Chronos-Bolt as CPU fallback | `chronos-forecasting==2.3.2` (torch<3, transformers<6, numpy<3) | Price and demand quantiles; context ≤8192, horizon ≤1024 | Must |
| 4 | TimesFM-2.5 (Apache) zero-shot | `timesfm==3.0.2` package (2.5 checkpoint) | Second TSFM for the ensemble | Should |
| 4 | TimesFM-3 / Moirai-2 / TiRex / Toto | — | **Research only** (licences; toto-ts pins `torch==2.7.0, numpy==1.26.4`; uni2ts pins `numpy~=1.26`). Use a separate venv if needed | No |
| E | **Ensembles**: median or trimmed mean of the top-k by trailing skill; quantile averaging (Vincentization); simple inverse-error weights only once there are ≥36 origins | custom on utilsforecast output | Default production forecast | Must |
| U | Conformal intervals: split/rolling conformal on backtest residuals per horizon; `TimeSeriesRegressor(method="enbpi" or "aci")` with `BlockBootstrap` | `mapie==1.6.0` ([API](https://mapie.readthedocs.io/en/stable/api/)); mlforecast `PredictionIntervals` | Calibrate the fan; ACI adapts after regime shifts | Must |
| R | Regime and scenario overlays: ENSO state, stocks-to-use tercile, ASF/HPAI shock, peso shock, freight spike. Report conditional error by regime | reuse `CommodityFutures/lib/validation/regimes.ts` pattern | Scenario fan, stress cases | Should |
| H | Hierarchical reconciliation (Group > BU > plant > commodity), MinT | `hierarchicalforecast==1.5.3` | Requirements roll-up | Later |

**Environment pin (new `ml/forecast/requirements.txt`, Python 3.13):**
- Keep Paloma's numpy==2.2.3, pandas==2.2.3 (**statsforecast and mlforecast require pandas<3.0**), scikit-learn==1.6.1, scipy>=1.13.
- Add: statsforecast==2.1.1 (needs statsmodels>=0.14.5, coreforecast>=0.0.17), mlforecast==1.1.0, utilsforecast==0.2.17, coreforecast==0.0.20, lightgbm==4.7.0, statsmodels==0.15.0, mapie==1.6.0, scoringrules==0.11.0 (Python>=3.12, numpy>=2), chronos-forecasting==2.3.2, fev==0.10.0 (evaluation harness, Apache).
- Optional: neuralforecast==3.3.0 (forces torch>=2.9.1).
- Alternative one-stop option: `autogluon.timeseries==1.6.3`. It bundles Chronos-2, stats models and a WeightedEnsemble with backtesting, but pins pandas<2.4, numpy<2.6, torch>=2.10,<2.14, statsforecast<2.1.2 and Python<3.14. It is compatible if torch is 2.10-2.13.

**Features (all point-in-time):**
- WASDE stocks-to-use by report date. The OCE CSV keeps every vintage per ReportDate; reuse `C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts`.
- CFTC COT managed-money net.
- Curve slope and carry.
- NOAA ONI (ENSO).
- PHP/USD, PHP/AUD.
- Freight (Baltic Panamax / Supramax).
- Brazil and Argentina crop progress.
- USDA FAS export sales.
- Month-of-year.

---

## 3. Evaluation specification

### 3.1 Backtest protocol (rolling origin)

1. **Target definitions** (fix before testing):
   - Price: monthly average settle of the contract covering delivery month t+h, in USD/t, AND landed PHP/t.
   - Demand: tonnes consumed per BU per month.
2. **Origins**: month-end, monthly. Expanding window with a minimum of 10 years of training for statistical/ML models. Also run a **fixed-length rolling window (e.g. 120 months)** variant, which Giacomini-White requires.
3. **Horizons**: h = 1..12 months. All metrics are reported *per horizon* and pooled over h∈{1-3, 4-6, 7-12}.
4. **Information set**: at origin t, only data with `pubTimestamp ≤ t`.
   - WASDE: use the report-date value. Note `usda-wasde.ts` sets `pubTimestamp = ReportDate T00:00Z`, while WASDE releases at 12:00 ET. That is a same-day look-ahead for daily models and harmless for monthly ones; fix it to 16:00Z or 17:00Z.
   - PSA and FAS series get revised and are not vintage-stored, so archive our own snapshots from now on.
   - Futures: use unadjusted settles of the specific contract, never back-adjusted continuous prices for level targets.
5. **Hyperparameters and model selection** happen inside each training window (nested), as `Paloma/ml/pipeline.py` already does with `purged_split`/`walk_forward`. Purge training rows whose label windows overlap the test period (h-step labels overlap by h−1 months).
6. **Foundation-model clean window**: TSFM pretraining corpora may contain public commodity series (fev-bench reports leakage for some models). Report TSFM skill separately for origins **after the model release date** (Chronos-2: 20 Oct 2025) and badge earlier results "possible pretraining overlap".
7. **Statistical power**: 15 years of monthly origins gives about 180 origins but only about 15 non-overlapping 12-month outcomes. Use HAC variances, moving-block bootstrap (block ≥ h) for skill confidence intervals, and never publish a skill number without its CI.
8. **Ranking stability**:
   - Kendall's τ of method ranks across sub-periods (e.g. 2010-14, 2015-19, 2020-26) and across commodities.
   - Share of origins where each method is in the top-3.
   - Optionally the Model Confidence Set (Hansen-Lunde-Nason 2011; `arch` package, not re-verified).
9. **Freeze and log**: every live forecast is stored immutably as (model_id, version, origin, horizon, quantiles, inputs hash). It is scored automatically once actuals arrive. This turns the backtest into a live track record.

### 3.2 Metric spec (e = y − ŷ; per series, per horizon h; n origins)

| Metric | Formula | Notes |
|---|---|---|
| Bias (ME) | mean(e) ; also % bias = Σe/Σy | Sign convention: positive = under-forecast. Show tracking signal = Σe / MAE |
| MAE | mean(\|e\|) | Optimal for the median |
| RMSE | √mean(e²) | Optimal for the mean; used in the DM test with squared loss |
| MAPE | 100·mean(\|e/y\|) | Prices only (strictly positive, far from 0). **Never for demand series with zeros or new SKUs**; it penalises over-forecasts more ([FPP3](https://otexts.com/fpp3/accuracy.html)) |
| sMAPE | 100·mean(2\|e\|/(\|y\|+\|ŷ\|)) | Report only for comparability; Hyndman & Koehler advise against it |
| WAPE | Σ\|e\|/Σ\|y\| | Volume-weighted, robust for demand portfolios |
| MASE | mean(\|e\|) / [ (1/(T−m)) Σ_{t=m+1..T} \|y_t − y_{t−m}\| ] (in-sample) | m=12 for demand, m=1 for prices. <1 beats in-sample (seasonal) naive |
| RMSSE | √( mean(e²) / [ (1/(T−m)) Σ (y_t − y_{t−m})² ] ) | M5 metric |
| Theil's U2 / relative RMSE | RMSE_model / RMSE_benchmark | Report vs no-change (U2) AND vs futures (rRMSE_fut) |
| Skill score | 1 − Err_model/Err_bench ; aggregated across series as 1 − exp(mean log clip(ratio, 0.01, 100)) | Same construction as fev-bench; bootstrap CI |
| Directional accuracy | mean(1[sign(ŷ_{t+h} − y_t) = sign(y_{t+h} − y_t)]) | Pesaran-Timmermann test (as Chinn & Coibion and the World Bank use) |
| Pinball (quantile) loss | ρ_q(y,ŷ_q) = max{q(y−ŷ_q), (q−1)(y−ŷ_q)} | q ∈ {0.05,0.1,…,0.95} |
| CRPS | ∫₀¹ 2ρ_q dq ≈ (2/K)Σ_k ρ_{q_k}(y,ŷ_{q_k}) | Exact for samples via `scoringrules.crps_ensemble`; scaled version = SQL (fev-bench Eq. 2) |
| Coverage | mean(1[l ≤ y ≤ u]) for 80% and 90% intervals | Target ±5 pp; show width alongside |
| Winkler / interval score | (u−l) + (2/α)(l−y)·1[y<l] + (2/α)(y−u)·1[y>u] ([FPP3](https://otexts.com/fpp3/distaccuracy.html)) | Penalises narrow-but-wrong intervals |
| PIT calibration | Histogram of F̂(y) | Flat = calibrated |
| Diebold-Mariano | d_t = L(e₁t) − L(e₂t); DM = d̄ / √(LRV̂/n), LRV via Newey-West with h−1 lags; HLN: DM* = DM·√[(n+1−2h+h(h−1)/n)/n] vs t_{n−1} | Diebold & Mariano (1995, JBES); Harvey, Leybourne & Newbold (1997, IJF). Tests *forecasts*, not models (canonical refs, not re-fetched) |
| Giacomini-White | Conditional predictive ability test of E[d_{t+h} \| info_t]=0 via regression of d on instruments (1, d_t) | Giacomini & White (2006, Econometrica). Valid with **rolling fixed-size** estimation windows, so we run the rolling-window variant for it |
| FVA | FVA_step = Err(previous step) − Err(step), in MAPE or MAE pp; stairstep: Naive → Futures → Stat → ML/TSFM → Ensemble → Analyst override → Committee final | Gilliland (SAS 2015) |
| Procurement value added (money) | Realised landed cost of plan-guided purchases vs (a) ratable 1/12 monthly buying, (b) budget price, (c) a "perfect-hindsight" bound | Translates forecast skill into PHP for the CFO. Accuracy ≠ value |

**Pitfalls to enforce in code:**
- MAPE/sMAPE explode near zero (demand for new or seasonal SKUs).
- Look-ahead from revised data (WASDE finals, PSA revisions), back-adjusted continuous futures, or full-sample scaling.
- Leakage from label overlap without purging.
- Selecting the method on the test period.
- Same-day release-time leakage.
- TSFM pretraining overlap.
- Survivorship bias (dropping commodities that "didn't work").
- Comparing skill on different origin sets (all methods must share identical origins; fill failures with the benchmark, as fev-bench does).

---

## 4. Requirements (demand) forecasting for SMC in the Philippines

### 4.1 Structure

Requirement_c,m = Σ_BU Σ_product Plan_{BU,product,m} × Coef_{product,c} × (1 + loss_c), then a statistical or ML forecast of the *plans* themselves. Track error separately for (a) the volume plan, (b) the coefficient (yield/formulation drift) and (c) substitution.

**Technical coefficients (all generic estimates, to be replaced by SMC's grist and formulation sheets):**

| Item | Generic value | Confidence | Source |
|---|---|---|---|
| Malt per hL beer | 15-17 kg/hL (all-malt); adjunct lagers lower | medium (generic) | [beer-brewing.com](https://www.beer-brewing.com/beer_brewing/beer_brewing_barley_malts/types_barley_malts.htm) |
| SBM inclusion | broiler 25-30%, layer 20-25%, overall 5-30% | medium | AviNews citing USDA FAS, Apr 2025 ([link](https://avinews.com/ph/philippine-soybean-meal-imports-to-rise-3-1-in-2025-26)) |
| Hog grower ration (backyard) | ~30% corn, 10% SBM, 36% rice bran, 15% copra meal | low (smallholder, not commercial) | [baboy blog](https://baboy-250.pages.dev/blog/best-feed-mix-backyard-pigs-philippines) |
| Corn in commercial broiler/hog feed | ~50-65% | low (author estimate, not sourced this session) | — |
| Wheat flour extraction | 72-76% (hard wheat straight grade ~75-76%) | medium (generic) | [ASBE](https://asbe.org/?p=12568) |
| Wheat energy equivalence | wheat = 95% corn-equivalent | high | FAS Manila RP2026-0007 Table 2 |

### 4.2 Market context and substitution

All figures from FAS Manila GAIN reports: [RP2026-0007, 30 Mar 2026](https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf) and [RP2026-0030, 23 Sep 2026](https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf).

**Corn**
- MY2026/27 production 8.05 MMT (Sep), down from 8.28 in March.
- MY2026/27 total consumption 10.92 MMT (Sep), up from 10.25 in March.
- MY2025/26 feed & residual revised from 6.00 to **6.55 MMT** (+9.2%); MY2025/26 imports revised from 2.25 to **2.765 MMT** (+22.9%).

**Wheat**
- MY2026/27 imports 7.10 MMT; consumption 7.15 MMT. MY2025/26 imports 7.73 MMT.
- MY2025/26 milling wheat 3.449 MMT (77% U.S.); feed wheat 4.09 MMT (**99% Australia**).

**Substitution**
- Feed millers substitute feed wheat for corn when it is cheaper.
- Feed wheat imports rose 37.2% y/y in Jul-Dec 2025 while feed wheat was cheaper than corn (Feb-Aug 2025), then turned when feed wheat was USD 6.46-19.97/t dearer (Sep-Dec 2025).
- **Model consequence:** forecast an *energy-grain pool* in corn-equivalent tonnes, then split corn vs feed wheat with a relative-landed-price logistic share model. Forecasting corn alone will show large spurious errors.

**Tariffs (EO 62, 2024, through 2028)**
- Milling wheat 0%, feed wheat 7%.
- Corn 5% in-quota, 15% out-quota.

**Inventory behaviour**
- Feed millers hold about 2-3 months of raw materials.
- Flour users order at least a quarter ahead; food manufacturers hold 2-3 months of flour.
- Humidity limits long storage. This caps the physical "buy early" lever, so forward and futures coverage matters more.

### 4.3 Seasonality calendar (exogenous dummies or holiday regressors)

- **Christmas/New Year**: pork, ham and lechon demand peaks in December (DA, Manila Bulletin, Dec 2025). SMC guided to a holiday-season Q4 earnings lift (Manila Bulletin, 19 Nov 2025).
- **Holy Week**: retail pork prices typically fall in March (Philstar, Jan 2025).
- **Dry/hot season (Mar-May)**: beer peak. This is industry folklore; monthly SMB volume data was not found, so it is unverified.
- **Fiestas**: regional.
- **School calendar**: DepEd's return to a June opening was not verified this session.
- **Typhoon season (Jun-Nov)**: logistics and demand disruption. SMC cited typhoons in its 9M-2025 results.
- **MY timing**: corn and rice MY starts July; corn TY starts October; wheat TY starts July.

### 4.4 Shocks and regimes (model as intervention variables plus scenario overlays)

- **ASF**:
  - Hog herd 12.70M (Jan 2019) → 8.79M (Jan 2026) → 8.93M (Jul 2026).
  - Affected barangays 76 (Mar 2025) → 6 (Mar 2026).
  - **First commercial ASF vaccine (AVAC, reported 90% efficacy) approved 2 Sep 2026.** This is a likely regime break toward hog repopulation and higher feed demand in 2027.
- **Poultry boom**: broilers 79.8M (+16.5% y/y), layers 59.0M (+12.3%) as of Jul 2026.
- **El Niño 2026/27**: moderate to strong. Affects local corn yield, hence import need.
- **Peso**: from mid-2025 to the 2026 peaks, down 8.5% vs USD and **18.9% vs AUD**. PHP/USD 62.73 on 17 Sep 2026.
- **Avian influenza**: no 2026 data verified.

### 4.5 Judgmental overrides

Every override is stored with author, reason code (e.g. "ASF repopulation", "new plant", "promo"), size and direction. FVA is computed per author and per reason.

Evidence that overrides often hurt (Gilliland, SAS white paper, 2015, [PDF](https://www.sas.com/content/dam/SAS/en_us/doc/whitepaper1/forecast-value-added-analysis-106186.pdf)):
- Fildes & Goodwin (*Foresight*, 2007): 60,000 forecasts at 4 companies; about **75% were manually adjusted**. Small adjustments added nothing; large, especially downward, adjustments helped.
- Morlidge (*Foresight*, 2014): 300,000+ forecasts at 8 companies; **52% failed to beat naive**.
- A food manufacturer found overrides **worse 60% of the time**.

UI rule: overrides smaller than X% are discouraged; large overrides require a reason code.

---

## 5. Presenting forecast error honestly to a CFO

**Exemplars**

- **USDA WASDE reliability tables** (WASDE-676, p.35-37). Plain-language template: "chances are 2 out of 3 that the forecast will not differ from the final by more than the RMSE (e.g. world wheat production 1.6%), 9 out of 10 within the 90% interval (2.8%)". The 90% band ≈ 1.7×RMSE. The table also gives average, smallest and largest miss, and the **count of years below/above final**, a simple bias read. Copy this format per commodity and horizon.
- **Federal Reserve SEP "Forecast Uncertainty" box** (June 2025 SEP, [PDF](https://www.federalreserve.gov/monetarypolicy/files/fomcprojtabl20250618.pdf)):
  - The 70% bands come from the average historical errors of a range of forecasters over the **past 20 years**.
  - Fan charts are symmetric around the median unless risks are judged tilted.
  - Participants separately say whether uncertainty is above, below or similar to historical, and whether risks are weighted up or down.
  - Dispersion across forecasters is "much smaller than the average forecast errors" (overconfidence warning).
  - Adopt: **history-based bands + a judgment "uncertainty vs normal" flag + risk-balance flag.**
- **Bank of England fan charts** (probability bands with skew; not re-fetched).
- **IBF/Gartner practice** (FVA stairstep, bias and tracking signal, accuracy by segment; Gartner sources not accessed).

**Forecast scorecard UI spec (fits `.impeccable.md`: terminal-grade density, "Modeled" chip, provenance line, explicit empty states)**

1. **Header strip**: commodity, target (USD/t CBOT or landed PHP/t), forecast origin, data-through date, model ensemble version, validation status chip (passed / failed / untested), "Modeled" chip.
2. **Fan chart**: history plus P10/P25/P50/P75/P90 for 12 months. Overlay the futures strip (dashed) and the budget price (thin rule). The legend states **realised coverage** ("80% band contained 77% of outcomes, n=96 origins").
3. **Skill heatmap** (commodity × horizon h1..h12), with a toggle for benchmark (no-change / futures / WASDE) and metric (rRMSE, CRPS skill). Diverging neutral-to-pos/neg colour; cells show value and CI; hatching where the DM p-value > 0.10.
4. **Track-record ("hedgehog") chart**: every past vintage's P50 path vs realised. Exposes systematic bias and lag.
5. **Bias gauge and tracking signal** per horizon. Years above/below final, as in WASDE.
6. **Method leaderboard table**: method, rRMSE vs futures [95% CI], CRPS skill, coverage 80/90, Winkler, directional hit rate (PT p), DM p vs futures (HLN), rank-stability τ, "TSFM clean-window" badge.
7. **FVA stairstep**: Naive → Futures → Stat → ML/TSFM → Ensemble → Override → Committee, with ΔMAPE per step in green or red.
8. **Plain-English reliability sentence** auto-generated from the backtest ("2 in 3 chance the Mar-27 corn landed cost lands within ±PHP x/t of P50").
9. **Procurement value panel**: realised landed cost vs ratable and vs budget (PHP and %), cumulative.
10. **Regime panel**: current ENSO, stocks-to-use tercile, ASF/HPAI flags, conditional error by regime.
11. **Empty state**: when fewer than 24 scored origins exist, show "Track record building: n of 24 origins scored" rather than any skill number.

---

## Reuse map (local code)

| Asset | Fit | Notes |
|---|---|---|
| `C:\Development Projects\Paloma\ml\pipeline.py` (`purged_split`, `walk_forward`, `permutation_gate`) | port-pattern | Nested selection plus purge logic carries over directly; change the target from a 20-day direction AUC to multi-horizon quantile loss |
| `C:\Development Projects\Paloma\ml\test_pipeline.py` | port-pattern | Synthetic-data leakage tests (scrambled-label test) |
| `C:\Development Projects\Paloma\shared\ml.ts` (`ValidationStatus`, `ML_GATE`, familywise α) | copy-code | Same status vocabulary and multiple-testing correction for the forecast gate |
| `C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts` (`parseWasde`, `fetchWasdeFundamental`) | copy-code | Vintage-preserving WASDE features. Fix the release-time timestamp |
| `C:\Development Projects\CommodityFutures\lib\data\cftc-cot.ts`, `usda-nass.ts`, `usda-ams.ts`, `fas-esr.ts`, `databento.ts`, `stitch.ts` | copy-code | Exogenous drivers and curve data |
| `C:\Development Projects\CommodityFutures\lib\validation\regimes.ts` | port-pattern | Regime overlay and conditional-error reporting |
| `C:\Development Projects\CommodityFutures\lib\seasonality\*` | port-pattern | Seasonal windows for entry timing |
| `C:\Development Projects\CommodityFutures\lib\validation\metrics.ts`, `walkForward.ts` | reference-only | These are trade-P&L metrics and seasonal-trade walk-forward, NOT forecast-error metrics |
| `C:\Development Projects\CommodityFutures\lib\engine\forecast.ts` / `C:\Development Projects\Paloma\server\quant\engine\forecast.ts` | port-pattern | "Gated multiplier": an unvalidated model is neutral. Reuse the gating idea for the procurement signal |


## Sources
- Reichsfeld & Roache, Do Commodity Futures Help Forecast Spot Prices? IMF WP/11/254 — https://www.imf.org/en/publications/wp/issues/2016/12/31/do-commodity-futures-help-forecast-spot-prices-25325 (2011-11)
- Bowman & Husain, Forecasting Commodity Prices: Futures Versus Judgment, IMF WP/04/41 — https://www.imf.org/en/publications/wp/issues/2016/12/30/forecasting-commodity-prices-futures-versus-judgment-17205 (2004-03)
- Chinn & Coibion, The Predictive Content of Commodity Futures, J. Futures Markets 34(7) — https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf (2014)
- Alquist & Kilian, What do we learn from the price of crude oil futures? (CEPR DP) — https://repec.cepr.org/repec/cpr/ceprdp/DP8388.pdf (2010)
- Hoffman et al., Forecast performance of WASDE price projections for U.S. corn (Agricultural Economics) — https://agris.fao.org/search/es/records/65df274463b8185d9cab2932 (2015)
- Wang & Zhang, The Promise of Time-Series Foundation Models for Agricultural Forecasting (arXiv 2601.06371 v3) — https://arxiv.org/abs/2601.06371 (2026-09-22)
- World Bank, forecasting approaches for commodity prices (Commodity Markets Outlook special focus / WP) — https://openknowledge.worldbank.org/entities/publication/83224f19-670d-447a-81d5-5b326219caba/full (2023-2024)
- USDA WASDE-676 (incl. Reliability of October Projections) — https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf (2026-10-09)
- fev-bench: A Realistic Benchmark for Time Series Forecasting (v5) — https://arxiv.org/html/2509.26468v5 (2026-11-04)
- amazon/chronos-2 model card — https://huggingface.co/amazon/chronos-2 (2025-10-20 (release))
- google-research/timesfm README (TimesFM 3.0, weights licence) — https://github.com/google-research/timesfm (2026-09)
- Google Research blog: TimesFM-3 — https://research.google/blog/timesfm-3-a-zero-shot-foundation-model-for-multivariate-forecasting/ (2026-08-31)
- Datadog: Toto 2.0 — https://www.datadoghq.com/blog/ai/toto-2/ (2026)
- Moirai 2.0 paper — https://arxiv.org/pdf/2511.11698 (2025-11)
- NX-AI/TiRex Hugging Face repo (licence) — https://huggingface.co/NX-AI/TiRex/tree/main (2025-2026)
- MAPIE API reference (TimeSeriesRegressor enbpi/aci, BlockBootstrap) — https://mapie.readthedocs.io/en/stable/api/ (accessed 2026-11-08)
- Hyndman & Athanasopoulos, FPP3: Evaluating point forecast accuracy — https://otexts.com/fpp3/accuracy.html (accessed 2026-11-08)
- FPP3: Evaluating distributional forecast accuracy (pinball, Winkler, CRPS, skill) — https://otexts.com/fpp3/distaccuracy.html (accessed 2026-11-08)
- USDA FAS GAIN Philippines Grain and Feed Annual RP2026-0007 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf (2026-03-30)
- USDA FAS GAIN Philippines Grain and Feed Update RP2026-0030 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf (2026-09-23)
- Federal Reserve SEP June 2025 (Forecast Uncertainty box) — https://www.federalreserve.gov/monetarypolicy/files/fomcprojtabl20250618.pdf (2025-06-18)
- Gilliland, Forecast Value Added Analysis: Step-by-Step (SAS white paper) — https://www.sas.com/content/dam/SAS/en_us/doc/whitepaper1/forecast-value-added-analysis-106186.pdf (2015-03)
- AviNews: Philippine soybean meal imports to rise 3.1% in 2025-26 (SBM inclusion rates) — https://avinews.com/ph/philippine-soybean-meal-imports-to-rise-3-1-in-2025-26 (2025-04-11)
- Types of barley malts (15-17 kg malt per hL) — https://www.beer-brewing.com/beer_brewing/beer_brewing_barley_malts/types_barley_malts.htm (n.d.)
- American Society of Baking: Extraction Rate — https://asbe.org/?p=12568 (n.d.)
- Manila Bulletin: Liempo price capped as DA seeks to curb holiday inflation — https://mb.com.ph/2025/12/05/price-of-liempo-capped-at-370kilo-as-da-seeks-to-curb-holiday-inflation (2025-12-05)
- Manila Bulletin: SMC sees even faster earnings growth in Q4 — https://mb.com.ph/2025/11/19/smc-sees-even-faster-earnings-growth-in-q4 (2025-11-19)
- PyPI package metadata (statsforecast 2.1.1, mlforecast 1.1.0, neuralforecast 3.3.0, chronos-forecasting 2.3.2, timesfm 3.0.2, toto-ts 0.2.0, uni2ts 2.0.0, autogluon.timeseries 1.6.3, mapie 1.6.0, scoringrules 0.11.0, fev 0.10.0) — https://pypi.org/project/statsforecast/ (queried 2026-11-08)
