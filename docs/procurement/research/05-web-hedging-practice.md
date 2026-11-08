# web:hedging-practice

## Title
Commodity procurement and price-risk management best practice for a large food, beverage and feed group (SMC comparables): a policy and KPI framework you can encode

## Summary
1. SMC already has the basic machinery in place. SMC parent runs commodity hedging on behalf of the food group (SMFB) to "optimize purchasing synergies" and manage inventory of shared materials. It uses futures, swaps and options on soybean meal and wheat (plus fuel oil, crude, coal and aluminium), and buys commodity forwards priced either by direct agreement with suppliers or off a price index. At 31 Dec 2024 and 2023 SMFB had NO outstanding wheat or soybean-meal options, and its commodity options are not designated as accounting hedges, so they would hit P&L directly. This suggests coverage today is mostly physical forward buying. Our pitch is therefore discipline, measurement and decision support, not "start hedging".
2. FX is already large-scale at SMC. At 30 Sep 2025 it held US$1.531bn of currency forwards (deliverable and NDF) and US$311m of currency options. Designated cash-flow hedges use a 1:1 hedge ratio and are tested with cumulative dollar-offset and hypothetical-derivative methods. The module should present FX and commodity coverage side by side.
3. No public company publishes a full min/max ladder by horizon. The most structured public example is ADM's XBRL disclosure: corn hedged 3-30%, soybeans 7-100% of anticipated purchases, over 12 months. Other benchmarks: Inghams holds 3-9 months forward cover; a practitioner rule is to hedge 50-60% rather than 80% to leave room for forecast error; one oil and gas policy splits authority as risk committee up to 40% and 12 months, board up to 50% and 24 months. My proposed default ladder is built from these. It is a parameter set to tune with SMC, not an industry standard.
4. The most important rule to encode: never let price cover exceed the P10 (low-case) volume forecast at any horizon. This stops over-hedging, which is the typical failure. In the Philippines, Cebu Pacific lost about PHP 2.3bn (2014) and PHP 2.93bn (2015) on fuel hedges when prices fell.
5. Philippine basis has concrete, encodable inputs. Corn tariff is 5% in-quota and 15% out-quota (EO 62, to 2028). The corn import quota (MAV) went from about 217-220k t to 500k t under EO 129 (26 Oct 2026). Feed wheat carries 7% duty and milling wheat 0%. Imported feed wheat cost US$12-48/t more than imported corn in Aug-Dec 2024. Feed wheat's energy value relative to corn is 94.8% for poultry and 97.4% for swine, which gives a direct corn-vs-feed-wheat switching rule. Wheat imports come about 43% from the US and 44% from Australia.
6. FX rules (BSP Circular 1212 of 11 Apr 2025, FAQ June 2026): forwards, NDFs, swaps, cross-currency swaps and FX options are allowed for hedging real exposures. NDFs with residents settle in PHP and cannot be pre-terminated before the fixing date. Rolling hedges is allowed, but the roll schedule cannot be fixed on the deal date. Hedges may not exceed the underlying exposure. Supporting documents are due on or before settlement; for corporates the trade-document threshold is US$1m per underlying.
7. Freight matters: US Gulf to Japan averaged US$50.83/t in 2025 and about US$76/t by late Sep 2026, versus about US$28-31/t from the PNW. That is roughly 20-30% of FOB grain value, so landed cost must include freight, which can be managed with FFAs.
8. Honest backtesting is the CFO selling point. University of Illinois AgMAS studies found almost no grain marketing advisory programs beat a 24-month average-price benchmark once risk is counted, and past winners did not persist. The platform should compare every recommendation against ratable buying, budget-lock and the futures-curve forecast, out-of-sample, with confidence intervals. It should also show forecast value added (FVA) per step versus a naive forecast. The CommodityFutures permutation and regime gates (lib/validation/qtGates.ts, regimes.ts) can be reused for this.
9. The KPI set to encode: coverage % (volume-secured vs price-protected, delta-adjusted), purchase price variance (PPV) vs budget, achieved cost vs a time-weighted market benchmark, cash-flow-at-risk (CFaR95) and probability of beating budget, hedge effectiveness, forecast accuracy (WAPE, bias, MASE, P10-P90 interval coverage, FVA), supplier OTIF/quality/demurrage, days of cover and working capital. SMFB baseline: about 109 days of total inventory and about 77 days of materials (my estimate from FY2024 accounts).
10. Caveat: the web-search budget ran out partway through. Harvest calendars, FFA market structure, Metallgesellschaft, IFRS 9 risk-component paragraphs and exchange margin levels come from domain knowledge and are flagged as unverified in this session.

## Key numbers
- SMFB outstanding wheat/SBM options at year-end: none (2024 and 2023) [high] https://www.smfb.com.ph/files/reports/SMFB2024AnnualReport.pdf as of 2024-12-31
- SMC currency forwards notional outstanding: 1531 US$ million [high] https://www.sanmiguel.com.ph/storage/files/reports/SMC-SEC-FORM-17-Q%20(3rd%20Quarter%202025)%20(11.14.2025)-FINAL.pdf as of 2025-09-30
- SMC currency options notional outstanding: 311 US$ million [high] SMC 17-Q 3Q2025 as of 2025-09-30
- SMC designated hedge ratio: 1:1 (cumulative dollar-offset + hypothetical derivative test) [high] SMC 17-Q 3Q2025 as of 2025-09-30
- SMFB inventories (materials and supplies): 47.6 bn total (33.6 bn materials) PHP [high] SMFB AR2024 Note 9 as of 2024-12-31
- SMFB days of inventory (derived): ~109 total; ~77 materials days [medium] Derived from SMFB AR2024 (inventory / cost of inventories used 158.8bn x 365) as of 2024
- ADM hedged % of anticipated corn purchases (future 12m): 3-30 % (historical 12-33%) [high] https://www.sec.gov/Archives/edgar/data/7084/000000708424000054/R53.htm as of 2024-09-30
- Inghams forward cover on feed ingredients: 3-9 months [medium] https://www.graincentral.com/news/inghams-earnings-volume-drop-in-tough-fy25/ as of FY2025
- PH corn tariff in-quota / out-quota: 5% / 15% (EO 62, to 2028) [high] USDA GAIN RP2025-0017 as of 2025-03-28
- PH corn MAV: 500,000 t (from 216,940-220,000 t) [medium] https://www.gmanetwork.com/news/money/economy/1007367/marcos-raises-corn-import-quota-to-500-000-mt-amid-farmer-concerns/story/ as of 2026-10-26
- PH feed wheat / milling wheat tariff: 7% / 0% [high] USDA GAIN RP2025-0017 as of 2025-03-28
- Imported feed wheat premium over imported corn: 12.22-48.41 US$/t [high] USDA GAIN RP2025-0017 as of Aug-Dec 2024
- Feed wheat ME relative to corn: 94.8% poultry; 97.4% swine [medium] USDA GAIN RP2025-0017 (industry contacts) as of 2025-03
- PH wheat import origin shares: Australia 44%, US 43%, Canada 9% [high] USDA GAIN RP2025-0017 as of Jul-Dec 2024
- White sugar premium (#5-#11): ~95-120 US$/t (refiner break-even 105-115) [medium] https://www.czapp.com/analyst-insights/sugar-futures-and-market-data-8th-december-2025/ as of 2025
- US Gulf-Japan grain freight: 50.83 (2025 avg); ~76 (late Sep 2026) US$/t [medium] USDA AMS GTR via https://www.agmanager.info/sites/default/files/pdf/Allen_Transportation_03-30-26.pdf as of 2026-09-24
- BSP corporate trade-document threshold for FX derivatives: 1.0 US$ million per underlying [high] https://www.bsp.gov.ph/Lists/Download%20Section/Attachments/152/faqfxregcoveringfxderivatives.pdf as of 2026-06
- Cebu Pacific fuel hedging losses: ~2.3bn (2014); 2.93bn (2015) PHP [medium] https://business.inquirer.net/?p=209034 as of 2015
- Kraft/Mondelez CFTC wheat settlement: 16 US$ million [high] https://www.cfodive.com/news/kraft-heinz-blasts-commissioners-comments-after-16m-settlement/561217/ as of 2019-2022
- Pilgrim's feed purchases / 10% sensitivity: 3,357 / 335.7 US$ million [medium] https://www.sec.gov/Archives/edgar/data/802481/000080248126000011/ppc-20251228.htm as of FY2025
- AB InBev corn / wheat hedge notional: 203 / 47 US$ million [medium] https://www.sec.gov/Archives/edgar/data/1668717/000119312525052976/d899194d20f.htm as of 2024-12-31

## Recommendations
- Position the module as discipline, measurement and decision support layered on SMC's existing central hedging desk. Do not imply SMC doesn't hedge: SMC parent already trades SBM/wheat futures, swaps and options and holds US$1.5bn of FX forwards.
- Encode the coverage ladder (M0-M2 through M19-M24 with Min/Target/Max and approver role) as editable policy data in shared/ types. Tie it to the Real Assets 'Modeled' chip, and label the default bands as a proposal to calibrate with SMC treasury.
- Make 'price-protected coverage <= P10 volume forecast' a hard, non-overridable rule. It is the main guard against the over-hedging failures seen at Cebu Pacific and PAL.
- Report three separate coverage measures: volume-secured, price-protected (delta-adjusted) and basis-fixed. Report FX coverage next to them.
- Treat corn and feed wheat as one feed-energy pool, using the ME-ratio switch rule (0.948 poultry / 0.974 swine) and current PH duties (corn 5/15%, feed wheat 7%, MAV 500k t).
- Build landed cost as a waterfall (futures + FOB premium + freight + insurance + port + duty + VAT + inland + FX) per origin. Show CFR Manila by origin as a switch dashboard.
- Implement CFaR95 and P(cost > budget) with a correlated Monte Carlo of price, basis and FX. Use it to argue hedge ratios in risk-appetite terms for the CFO.
- Every recommendation must carry a pre-registered benchmark (ratable/TWAP and futures-curve forecast) and be scored out-of-sample with bootstrap CIs and Diebold-Mariano / permutation tests. Reuse CommodityFutures lib/validation/qtGates.ts (ablateGates) and regimes.ts (regimeRobustness).
- Add an FVA stairstep report (naive -> statistical -> ML -> AI/analyst override) for both volume and price forecasts, so you can show honestly which layer adds value.
- Encode the BSP FX rules as validation: hedge <= documented underlying, no NDF pre-termination, roll period not fixed on the deal date, document checklist above US$1m.
- Model malt (annual maltster contracts, barley + energy conversion) and PH sugar (SRA-regulated, import-parity gap vs ICE #11/#5) as physical-contract commodities with shadow indices, not futures-hedged commodities.
- Ship governance features in the demo: authority matrix, approval workflow, immutable decision log (forecast version + signal snapshot + approver), and segregation of duties between desk, risk and treasury roles.
- Before the CFO meeting, ask SMC (or flag as unknowns): current coverage horizon, whether they budget at a fixed price, which commodities SMC parent hedges centrally vs BU-level buying, silo capacity, and whether they apply PFRS 9 hedge accounting to commodities.

## Gaps
- Web-search budget for the session ran out mid-research. Harvest calendars (US/Brazil/Argentina/Australia/PH), FFA market structure (SGX/EEX), the Metallgesellschaft 1993 case, IFRS 9 risk-component paragraphs (B6.3.8+), PFRS 9 adoption date and current CME/ICE margin levels are stated from domain knowledge [K] and were not re-verified.
- No public company discloses a full min/max coverage ladder by horizon. The proposed bands are a synthesis (ADM, Inghams, TVE, practitioner guidance) and must be calibrated with SMC.
- Could not read SMC's full FY2025 17-A (file over 10 MB). SMC-level commodity derivative notionals for wheat/SBM come only from SMFB AR2024 and the 3Q2025 17-Q.
- Heineken, Nestlé, Carlsberg, Asahi, Kirin, Tyson, Hormel, URC, Pilmico, Monde Nissin, Century Pacific, CP Foods, Japfa, New Hope and Thai Union hedge-horizon percentages could not be found or verified. Third-party SWOT-site figures (e.g. 'Asahi hedges 70%') were deliberately excluded.
- The Fifth Third 75/40/25 layered example is from a search snippet; the page returned 404 on fetch.
- Freight figures come via secondary summaries of USDA AMS GTR (the direct GTR fetch returned 403). No Philippines-specific per-tonne freight series or FFA prices were found; these need Baltic Exchange/broker data.
- Cargill's 8-step risk checklist page returned 403 and was not read.
- The 2026 USDA GAIN Philippines Grain and Feed Annual was not read in full; the 2025 Annual (28 Mar 2025) and secondary coverage of the June 2026 update were used.
- The outcome of the FEF petition to cut the out-quota corn tariff to 5% (Tariff Commission hearing 5 Aug 2026) is unknown.
- SMFB days-of-inventory figures are my derivation from FY2024 accounts, not company-reported KPIs.
- The Pilgrim's feed mix split (45.9/33.7/4.6) comes from a secondary summary, not checked against the filing text.

## Reusable
- [port-pattern] Seasonal spread/product definitions (seasonal priors for purchase windows) — C:\Development Projects\CommodityFutures\lib\universe\seasonal.ts (PRODUCTS, SEASONAL_SPECS, consecutiveSeasonalSpecs): Port the seasonal profile computation to produce a month-of-year price prior per commodity, used as one input to purchase-window scoring.
- [port-pattern] Curve/carry read (contango vs backwardation, used for the carry-vs-storage test) — C:\Development Projects\CommodityFutures\lib\engine\carry.ts (deriveCurve, carryRead, carryLensFor): Feed the calendar spread into the storage-economics rule: buy deferred on paper if the spread is below physical carry cost, otherwise build stock.
- [port-pattern] Permutation/ablation gate for signal honesty — C:\Development Projects\CommodityFutures\lib\validation\qtGates.ts (ablateGates, GateDecision): Apply it to purchase-window recommendations to test whether timing beats randomly shuffled windows. Show the p-value in the backtest panel.
- [port-pattern] Regime robustness windows — C:\Development Projects\CommodityFutures\lib\validation\regimes.ts (REGIME_WINDOWS, regimeRobustness): Report procurement strategy performance by regime (e.g. 2020-22 inflation, 2023-25 decline) so the CFO sees it is not one lucky period.
- [port-pattern] Simulation engine — C:\Development Projects\CommodityFutures\lib\simulation\engine.ts (runSimulation): Adapt it to simulate procurement strategies (ratable, budget-lock, ladder, ladder plus model) on identical demand paths.
- [port-pattern] StoneX value matrix (inflation-adjusted 4-year percentile; buy at or below the 50th, avoid the 80th-100th) and zero-cost collar budget cap — https://www.stonex.com/en-us/insights/a-framework-to-master-commodity-purchasing-in-volatile-environments/: Implement as the value-trigger signal and the budget-cap mode in the policy engine.
- [reference-only] ADM min/max hedged-% disclosure structure (XBRL) — https://www.sec.gov/Archives/edgar/data/7084/000000708424000054/R53.htm: Use it as the shape of the policy table (commodity, term, min %, max %, historical vs future), which is exactly what the ladder should store and report.
- [reference-only] BSP FX derivatives FAQ (rules on instruments, NDF settlement, roll-overs, documents) — https://www.bsp.gov.ph/Lists/Download%20Section/Attachments/152/faqfxregcoveringfxderivatives.pdf: Encode as validation rules in the FX hedge-entry workflow.
- [port-pattern] KYOS cash-flow-at-risk worked examples (Monte Carlo, 95% worst case) — https://www.kyos.com/wp-content/uploads/2024/09/CCA-Insights-Oct-2024-alu-corn-coffee.pdf: Replicate the CFaR method in ml/ (numpy Monte Carlo with a correlation matrix across price, basis and FX).
- [port-pattern] Forecast Value Added stairstep method — https://lokad.com/forecast-value-added ; https://forecasters.org/wp-content/uploads/FVA_A-Reality-Check_Foresight29.pdf: Build a table of metric by process step vs naive for volume and price forecasts.
- [reference-only] USDA GAIN PH tariff, substitution and origin data — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2025-0017: Seed duty tables, the feed-wheat/corn ME ratios and origin shares in the landed-cost and substitution modules; refresh from each new GAIN report.

## Report
# Commodity procurement and price-risk management: best practice and an encodable policy and KPI framework
Research date: 2026-11-08. Scope: large food, beverage and feed group (San Miguel Corporation) buying grains and food inputs. Tags: **[V]** = verified this session from a primary or reputable source; **[S]** = secondary or search-snippet only; **[K]** = domain knowledge, not re-verified (the web-search budget ran out); **[E]** = my estimate.

---

## 0. What SMC already does (baseline for the pitch)

| Fact | Value | Source |
|---|---|---|
| Who hedges | SMC parent enters commodity derivatives "on behalf of the Group" (SMFB) "to reduce cost by optimizing purchasing synergies within the SMC Group … and managing inventory levels of common materials" [V] | SMFB Annual Report 2024, Note 33, p.88 (https://www.smfb.com.ph/files/reports/SMFB2024AnnualReport.pdf) |
| Instruments, food side | Commodity futures, swaps and options on soybean meal and wheat [V] | same |
| Open options at year-end | "As of December 31, 2024 and 2023, the Group has no outstanding bought and sold options covering its wheat and soybean meal requirements" [V] | same, p.96 |
| Accounting | Freestanding commodity options are not designated as accounting hedges, so fair-value changes go straight to P&L [V] | same |
| Livestock grain | "If necessary, the Group enters into forward contracts to secure the supply of raw materials at a reasonable price" [V] | same, p.93 |
| Group-wide instruments (SMC 3Q25) | Commodity swaps, futures and options on fuel oil, crude, coal, aluminium, soybean meal and wheat. Commodity forwards priced "through direct agreement with suppliers or by reference to a relevant commodity price index" [V] | SMC SEC 17-Q 3Q2025 (https://www.sanmiguel.com.ph/storage/files/reports/SMC-SEC-FORM-17-Q%20(3rd%20Quarter%202025)%20(11.14.2025)-FINAL.pdf) |
| FX hedges outstanding, 30 Sep 2025 | Currency forwards US$1,531m (deliverable and non-deliverable); currency options US$311m; fuel-oil swaps 33.9m bbl to 2027 [V] | same, p.43 |
| Hedge accounting method | Hedge ratio 1:1; effectiveness tested with "cumulative dollar-offset and hypothetical derivative method"; ineffectiveness from credit risk and timing [V] | same |
| Inventory | 3Q25 inventories up PHP13.7bn, partly "higher materials and supplies, mostly wheat" [V] | same |
| SMFB inventory, FY2024 | Inventories PHP47.6bn (materials and supplies PHP33.6bn); cost of inventories used PHP158.8bn [V]. That is about 109 days total and about 77 days of materials [E] | SMFB AR2024, Note 9 |
| Commodity tailwind 2024 | Feeds operating income +26% on lower corn and soybean meal costs; flour operating income 1.8x on the wheat price correction [V] | SMFB AR2024 |
| USD/PHP, 31 Dec 2024 | 57.845 [V] | SMFB AR2024 |

**What this means for the pitch:** SMC has the treasury plumbing (central desk, ISDA lines, FX book). What a platform can add is (a) a written, measurable coverage policy by horizon, (b) basis and landed-cost visibility, (c) forecast-driven purchase windows with honest backtests, and (d) committee-grade reporting. Avoid any message that implies SMC "doesn't hedge".

---

## 1. Hedging policy design: rolling coverage ladders

### 1.1 What comparables disclose
- **ADM** (only public min/max by commodity, XBRL R53, 9M to 30 Sep 2024) [V], as % of anticipated purchases over a 12-month term: corn historical 12–33%, future 3–30%; soybeans historical 76–100%, future 7–100%; natural gas 39–70% and 29–43%. https://www.sec.gov/Archives/edgar/data/7084/000000708424000054/R53.htm. Wide bands are normal; policies set ranges, not single points.
- **Inghams** (Australian poultry, about 1.2 Mt grain a year): holds "forward cover of 3–9 months" on key feed ingredients, consistent across FY21–FY25 [S]. https://www.graincentral.com/news/inghams-earnings-volume-drop-in-tough-fy25/
- **Pilgrim's Pride** FY2025 10-K: forward purchase agreements at set prices plus futures and options "from time to time". Feed purchases US$3,357m; a 10% rise adds US$335.7m to cost of sales [S]. Feed mix about 45.9% corn, 33.7% SBM, 4.6% wheat [S, secondary]. https://www.sec.gov/Archives/edgar/data/802481/000080248126000011/ppc-20251228.htm
- **AB InBev**: "uses both fixed price purchasing contracts and commodity derivatives". Notional hedges at 31 Dec 2024: aluminium US$1,841m, corn US$203m, wheat US$47m, sugar US$73m, rice US$46m. FY2025: corn US$197m, wheat US$43m [S]. https://www.sec.gov/Archives/edgar/data/1668717/000119312525052976/d899194d20f.htm
- **Heineken**: commodity contracts only "to meet expected usage" (own-use). Fixed prices in supplier contracts of varying duration; derivatives for aluminium and gas, and "to a certain extent" corn and sugar [S]. https://financialfilings.com/filings/heineken-nv/annual-report/2026/19424866/
- **Policy authority tiers** (TVE oil and gas policy, example): risk committee up to 40% of forecast and 12 months; board up to 50% and 24 months; swap caps step down to 60% in year 2 and 50% in year 3 [S]. https://uploads-ssl.webflow.com/631b1b5140f68ad05f6927f5/632e02723275df3a293286b8_TVE-Updated-Hedging-Policy-_August-2020.pdf
- **Layered example** (bank guidance): 75% year 1 / 40% year 2 / 25% year 3 [S, page now 404]. **Practitioner rule**: hedge 50–60% rather than 80% to absorb forecast error [S].
- **Company-level hedge intensity**: Nestlé derivatives covered about 2.2% of goods sold (2020); Mondelez about 11.5% (notional / annualised COGS) [S]. https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023. Large FMCG firms mostly hedge physically, not financially.

### 1.2 Definitions to encode
- **Forecast requirement R(h)**: P50 tonnes needed in delivery month h, from the needs-forecast module, with P10 and P90.
- **Volume-secured %** = (contracted physical tonnes, whatever the price status) / R_P50(h).
- **Price-protected (coverage) %** = [fixed-price physical + flat-price-fixed HTA/basis-priced physical + net long futures/swap tonnes + Σ(option delta × tonnes)] / R_P50(h). Report a **cap-protected %** too (calls and collars count 100% against the cap, delta-weighted against the expected value).
- **Basis-fixed %** = tonnes with basis/premium fixed / R_P50(h).
- Report all three. A purchase can be volume-secured but price-open (basis contract), or price-protected but volume-open (futures without physical).

### 1.3 Proposed default ladder [E, a parameter set to tune with SMC]
Percent of P50 requirement, liquid-futures commodities (corn, SBM, milling wheat):

| Bucket (delivery month) | Min | Target | Max | Who may move inside band |
|---|---|---|---|---|
| M0–M2 (in transit / nominated) | 90 | 100 | 105 | Desk |
| M3–M4 | 70 | 85 | 100 | Desk |
| M5–M6 | 50 | 65 | 85 | Head of Procurement |
| M7–M9 | 30 | 45 | 70 | Head of Procurement |
| M10–M12 | 15 | 30 | 55 | CFO |
| M13–M18 | 0 | 15 | 40 | Risk Committee |
| M19–M24 | 0 | 0 | 25 | Board/RC only, options or collars only |

Hard rules:
1. **Volume-uncertainty cap:** Max(h) ≤ R_P10(h)/R_P50(h) × 100%. Never price-protect more than the low-case need.
2. **Time trigger:** at each month-end, any bucket below Min is topped up to Min with an approved method within N=10 business days (ratable execution).
3. **Value trigger** (StoneX value matrix [V], https://www.stonex.com/en-us/insights/a-framework-to-master-commodity-purchasing-in-volatile-environments/, 7 May 2024): compute the price percentile versus an inflation-adjusted 4-year history. At ≤30th percentile and model agreement, the desk may go to Max. At ≥80th percentile, hold at Min and prefer calls or collars over fixed price.
4. **Budget-cap mode:** after the annual budget is set, buy a call or zero-cost collar on 30–50% of next-FY volume at strike ≈ budget price. StoneX example: KC wheat at $6.00, buy $7.00 call / sell $5.00 put, zero cost.
5. **Budget hedge vs opportunistic layering:** split each bucket's Target into a **programmatic layer** (about 60%, ratable, rules-only) and a **discretionary layer** (about 40%, model or window driven, inside Min–Max). Attribute performance to each layer separately.

Commodity overrides:
- **Barley malt:** no liquid futures. Coverage comes from annual or crop-year maltster contracts. Target 80–100% of crop-year volume fixed by Q1 after the Australian and European harvest; track barley futures/cash as a shadow index.
- **Sugar (PH):** the domestic market is regulated by SRA, so it is physical-only and basis-dominated. Use ICE #11/#5 only as import-parity signals.
- **Feed wheat:** managed jointly with corn as one feed-energy pool (see §3).

---

## 2. Instruments

| Instrument | Consumer use | Cash and margin | Accounting / notes |
|---|---|---|---|
| Exchange futures (CBOT corn, wheat, SBM; KC/MGEX wheat; ICE #11/#5; Matif wheat) | Fix flat price ahead of physical; roll | Initial margin plus daily variation margin. Price spikes cause cash outflows exactly when physical is getting dearer. Size a liquidity buffer [K] | Hedge-accounting eligible (component hedge) [K] |
| Long calls | Ceiling with downside participation | Premium paid upfront; no margin calls | Time value can be excluded and deferred under IFRS 9 [K] |
| Call spread | Cheaper ceiling, capped protection | Lower premium | Protection stops above the short strike |
| Collar / fence (buy call, sell put) | Zero-cost price band, the "min/max pricing" in §1 | Short put carries margin; losses if prices crash | Fits budget-cap mode [V StoneX] |
| OTC swaps (bank, Asian-average) | Fix average price in USD/t; can match Platts/Asian indices | No exchange margin but needs ISDA/CSA and credit lines; SMC already uses these [V] | Cash-flow hedge common |
| Physical fixed-price forward (supplier) | Price and volume together | No margin; supplier credit and performance risk; may be "own-use" (not a derivative) [V Heineken] | Embedded FX forwards may need separating: SMFB had US$128m embedded currency forwards [V] |
| Basis contract (premium fixed, futures open) | Secure origin, freight and quality early; price later | Futures leg fixed later via exchange of futures for physical (EFP) | Lets the desk separate basis and flat-price decisions |
| HTA / futures-fixed (flat open on basis) | Fix futures early, basis later | As futures | |
| Min/max-price contracts | Supplier-embedded call or collar | Premium in price | Treat as embedded options |
| Index-priced forward | "Price-to-be-fixed" vs index [V SMC] | None until fixing | |

**Encodable liquidity check** [E]: Margin stress = Σ_k (net futures lots_k × contract size_k × σ_daily,k × z × √T_days). Use z=2.33, T=5 days. Compare it with an approved margin facility, and set a limit that stress ≤ 50% of the facility. Pull actual initial-margin levels from CME/ICE; I did not verify current figures.

---

## 3. Basis risk

**Definition to encode:** Basis_t = local landed cost (PHP/t at plant) − reference futures (nearby or matched month), converted at spot USD/PHP. Decompose: FOB premium + ocean freight + insurance + port/handling + duty + VAT + inland freight + FX translation.

**Measurement:**
- Minimum-variance hedge ratio h* = ρ(ΔS, ΔF) × σ_ΔS / σ_ΔF, from rolling 3-year weekly changes.
- Hedge effectiveness R² of ΔS on ΔF.
- Basis percentile band (P10/P50/P90) by origin and calendar month.
- Basis-at-risk: P95 of basis change over the hedge horizon.

**Philippine specifics:**
- **Corn vs CBOT:** local yellow corn is 72% of local corn output (Jul–Dec 2024) [V]. 74% of local yellow corn goes to feed [V]. Imports are taxed at 5% in-quota / 15% out-quota under EO 62 until 2028 (previously 35%/50%) [V]. MAV was 216,940 t [V], raised to 500,000 t by EO 129 on 26 Oct 2026, citing a 1.42 Mt yellow-corn deficit for Mar–Dec 2026 [S]. A Foundation for Economic Freedom (FEF) petition to cut the out-quota rate to 5% was heard 5 Aug 2026; outcome unknown [S]. Local corn basis is therefore set by import parity (CBOT + premium + freight + duty) when local supply is short, and by local harvest gluts when it is not. Model both regimes. Sources: USDA GAIN RP2025-0017, 28 Mar 2025 (https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2025-0017); https://www.gmanetwork.com/news/money/economy/1007367/marcos-raises-corn-import-quota-to-500-000-mt-amid-farmer-concerns/story/; https://fef.org.ph/wp-content/uploads/2026/04/FEF-Statement-on-Corn-Out-Quota-Tariff.pdf
- **Feed wheat vs corn (substitution basis):** imported feed wheat was US$12.22–48.41/t above imported corn in Aug–Dec 2024 [V]. Its metabolisable energy relative to corn is 94.8% (poultry) and 97.4% (swine) [V]. Duty: feed wheat 7%, milling wheat 0% [V]. In MY2025/26 feed wheat "lost its price advantage over corn in several months" and formulations shifted to corn (GAIN update RP2026-0017, June 2026) [S]. Corn is 50–60% of broiler feed, 40–50% layer, 20–40% swine, 30–35% aqua [V].
  - **Encodable switch rule:** prefer feed wheat when landed_wheat_PHP/t ÷ landed_corn_PHP/t < ME_ratio(species) − hurdle, with hurdle ≈ 1–2% for handling and colour penalties [E].
  - Hedge feed wheat with CBOT corn or Matif/CBOT wheat, choosing whichever has the higher R² historically.
- **Milling wheat:** wheat imports by origin, Jul–Dec 2024: Australia 44%, US 43%, Canada 9% [V]. US HRW/HRS/SW price against KC/MGEX/CBOT; Australian APW against CBOT or ASX plus an Australian basis. Track the US-vs-Australia spread as a switch signal.
- **Malt vs barley:** malt price ≈ barley cost + energy-heavy conversion (kilning) + margin [S]. Malting premiums compressed in 2025 (UK) [S]; Boortmalt's 2025 Irish base price was €209/t [S]. Basis is maltster capacity plus energy, so the module should model malt = α + β·barley + γ·gas/energy and track the residual. https://crispmalt.com/news/why-does-the-malt-price-change-each-year ; https://www.fwi.co.uk/business/markets-and-trends/crop-prices/malting-barley-premium-erodes-with-prices-under-pressure
- **Refined sugar vs ICE:** the white premium (#5 − #11) was about US$120/t in early 2025, about US$95 in Nov 2025 and about US$99 in Dec 2025. Re-export refiners need about US$105–115/t to break even [S, Czarnikow]. https://www.czapp.com/analyst-insights/sugar-futures-and-market-data-8th-december-2025/ . The PH domestic price is regulated by SRA, so the basis to ICE can blow out and should be tracked as an import-parity gap.

---

## 4. FX, freight and storage

### 4.1 FX for PHP importers (BSP)
- **Allowed instruments** (FX Manual as amended by Circular 1212, 11 Apr 2025): FX forwards (deliverable and NDF), FX swaps, cross-currency swaps, FX options, and others allowed under MORB §613 [V]. BSP FAQ June 2026: https://www.bsp.gov.ph/Lists/Download%20Section/Attachments/152/faqfxregcoveringfxderivatives.pdf
- NDFs with residents **settle in PHP**. **NDFs cannot be pre-terminated before the fixing date** (MORB §622) [V].
- **Rolling** hedges shorter than the exposure is allowed, but the roll schedule "is not pre-determined on deal date" (FX Manual §93, Reasonability and Frequency Test) [V].
- Cancelling or rebooking a non-deliverable contract is allowed only on a "change in original financial terms" of the underlying (amount, tenor, schedule) [V].
- Hedge plus spot purchases may **not exceed the actual underlying exposure**; speculation is prohibited [S, ACCRALAW 28 May 2025: https://accralaw.com/2025/05/28/bsp-issues-new-rules-on-peso-fx-derivatives-hedging-encouraged-speculation-restricted/].
- **Documents** are due on or before settlement. For trade transactions, supporting documents are required only above US$1.0m per underlying for corporates [V]. FX options: an Application to Purchase (ATP) is needed only if exercised [V].
- **Natural hedges** [K]: SMC has some USD inflows (Petron exports, SMB international) and USD debt. Net them at group level, which matches SMC's centralised treasury.
- **Encode:** an FX coverage ladder mirroring the commodity ladder; a "documented underlying" check per hedge (PO, LC, contract ID); a no-pre-termination flag on NDFs; and landed cost shown both at hedged and at spot FX.

### 4.2 Freight
- USDA Grain Transportation Report data [S]: US Gulf to Japan averaged US$50.83/t in 2025 (−11% y/y), PNW to Japan US$28.09. Q1 2026: Gulf to Japan US$54.93, PNW to Japan US$30.68. By 24 Sep 2026 Gulf to Japan was US$76.00 and Panamax P7 (US Gulf to Qingdao) US$75.95/t. Atlantic Panamax hit its highest level since 2022 in May 2026 [S]. https://www.agmanager.info/sites/default/files/pdf/Allen_Transportation_03-30-26.pdf ; https://www.ams.usda.gov/sites/default/files/media/GTR10012026.pdf (403 on fetch)
- With corn FOB around US$200–230/t, freight is about 15–30% of CFR value [E]. That is material and origin-dependent: PNW/Australia/Black Sea are shorter-haul than Gulf/Brazil/Argentina to Manila.
- **FFAs** [K]: cash-settled Panamax/Supramax route or timecharter-basket contracts, cleared via SGX/EEX. A buyer of CFR cargo is already hedged by the seller; FOB buyers can hedge freight with FFAs. Encode as an optional instrument with a freight coverage %.

### 4.3 Storage economics
- **Carry test** [K/E]: monthly cost to hold = P × WACC/12 + storage fee + shrink/quality loss + insurance + handling. Compare it with the futures calendar spread (F_{t+1} − F_t). If the spread is below the carry cost, buy deferred on paper rather than holding physical. If spot is below deferred minus carry, a cash-and-carry stock build pays.
- **Strategic stock cost** = days held × daily carry; value = avoided price spike or stock-out × probability. Flag it explicitly as an insurance premium.
- SMFB's about 77 days of materials [E] and the 3Q25 wheat inventory build [V] give a starting point. Owned silos turn the storage fee into fixed cost, so the marginal carry is mostly capital plus shrink.

---

## 5. Procurement strategies

- **Tenders vs long-term agreements** [K]: spot tenders to 4–8 accredited origin traders (Cargill, Bunge, ADM, Louis Dreyfus, Viterra, COFCO, Olam, local traders) for corn, SBM and feed wheat. Frame or annual agreements for malt, sugar and specialty milling wheat. SMC has supplier accreditation inside the Procurement Groups of each business [V SMFB AR2024]. Combine an annual frame volume (40–60% [E]) with monthly or quarterly price fixing and a tender for the rest.
- **Origin diversification:** wheat from US and Australia at 43% and 44% [V]. Brazil was briefly a top origin in MY23/24, then dropped [V]. SBM: Argentina (Up-River) and US [S, Inghams uses the same]. Encode an origin-concentration limit (e.g. no origin above 60% of a 12-month bucket [E]) and a switch dashboard of CFR Manila by origin.
- **Seasonal windows** [K, unverified this session]: US corn harvest Sep–Nov; Brazil safrinha Jun–Aug, exports peak Aug–Jan; Argentine soy harvest Apr–Jun with meal exports heavy Q2–Q3; Australian wheat and barley Nov–Jan; Black Sea wheat Jul–Aug. PH local corn has a wet-season harvest around Aug–Oct and a dry-season harvest around Feb–Apr. StoneX's 15-year seasonal shows grain rallying into planting and growing, falling into harvest, then rebounding [V]. **Encode:** a seasonal prior per commodity and month (reuse `lib/universe/seasonal.ts`), and "purchase window" = intersection of seasonal-low prior, value-matrix percentile ≤ 40, and model signal.
- **Purchase-window discipline:** windows are proposed monthly, approved by the committee, and executed ratably inside the window (e.g. 5–10 tranches). Each window carries a pre-registered benchmark so success is measured later (see §8).
- **Budget price setting** [E/K]: budget = forward curve at budget date for each delivery month × (1 − already-covered %) + covered prices, plus basis P50, freight forward and FX forward. Publish P10/P90 budget scenarios and the share already locked.

---

## 6. KPIs and formulas to encode

| KPI | Formula | Target / use |
|---|---|---|
| Coverage % by bucket | §1.2 (price-protected, volume-secured, basis-fixed) | Inside Min–Max; breaches alert |
| PPV vs budget | (Actual landed USD or PHP/t − budget/standard) × tonnes; split into price, basis, freight, FX and volume/mix effects | Monthly, by commodity and BU |
| Cost vs market benchmark | Achieved landed cost − benchmark. Benchmark = time-weighted average of the landed-cost-equivalent forward for that delivery month over a fixed lookback (e.g. 12 months before delivery), like AgMAS's 24-month benchmark | Shows whether timing added value |
| Hedge P&L attribution | Derivative realised + MTM, shown next to the physical cost it offsets. Never shown alone | Prevents "hedge loss" headlines |
| CFaR95 | P95(total open cost over 12m) − E(total cost), Monte Carlo of correlated price, basis and FX (KYOS method [S]: https://www.kyos.com/wp-content/uploads/2024/09/CCA-Insights-Oct-2024-alu-corn-coffee.pdf) | Risk appetite, e.g. CFaR95 ≤ x% of EBITDA |
| Budget-at-risk | P(total cost > budget) | e.g. ≤ 20% |
| Margin liquidity usage | Stress margin / facility | ≤ 50% |
| Hedge effectiveness | Cumulative dollar-offset = −ΔFV_hedge / ΔFV_hypothetical (SMC's method [V]); regression R² | 80–125% as an informal alert only (IFRS 9 has no bright line) |
| Volume forecast accuracy | WAPE, bias (Σ(F−A)/ΣA), tracking signal, MASE vs seasonal naive, P10–P90 hit rate (target 80%), pinball loss | Per commodity, BU and horizon |
| Price forecast skill | MASE vs random walk **and vs futures-implied** forecast; directional hit rate; Diebold-Mariano p-value; CRPS | Must beat the futures curve to justify discretionary timing |
| Forecast value added (FVA) | Metric(step) − Metric(naive); stairstep report: naive → statistical → ML → AI/analyst override | Negative FVA steps are waste [S] (https://lokad.com/forecast-value-added) |
| Supplier OTIF / quality / demurrage | On-time-in-full %; rejection %; demurrage US$ and days | Supplier scorecard |
| Days of cover / DIO / working capital | Stock tonnes ÷ forward daily use; inventory ÷ COGS × 365 | Baseline about 109 days total [E] |
| Origin concentration | Max origin share per bucket | ≤ 60% [E] |

---

## 7. Governance

- **Structure** [V for SMC; K for best practice]: the board owns the risk framework, assisted by the Audit Committee (SMFB AR). Best practice adds a **Commodity Risk Committee** (CFO chair; Treasurer, Head of Procurement, BU COOs, Risk, Controller) meeting monthly and ad hoc on limit breaches.
- **Authority matrix:** see the ladder table in §1.3. Also:
  - per-trade size limit (desk ≤ 1 month of need);
  - new instrument types and tenors over 18 months need RC plus board approval;
  - out-of-band positions need RC approval with a written rationale and an expiry date.
  - TVE precedent: RC 40%/12m, board 50%/24m [S].
- **Segregation of duties** [K]:
  - front office (buyers/traders) executes;
  - middle office (risk) runs independent valuation, limit monitoring and model validation;
  - back office (treasury ops) handles confirmations, settlement and margin;
  - accounting handles hedge documentation.
  - No one both executes and confirms.
- **Audit trail:** each decision record stores the forecast version, signal snapshot, policy band, approver, timestamp and execution fills. The record is immutable.
- **Policy documents:** Commodity Risk Management Policy (board, annual); Limits Schedule; Procedures Manual; Hedge Accounting Designation Memos; Counterparty and Credit Policy; Model Risk Policy (for the ML and AI components).
- **PFRS 9 / IFRS 9:** PFRS 9 is the Philippine adoption of IFRS 9 [K]. Hedge accounting requires an economic relationship, credit risk that does not dominate, and a hedge ratio consistent with actual risk management, with rebalancing allowed [S, ACCA: https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/strategic-business-reporting/technical-articles/ifrs9-pt2.html]. Commodity risk components (e.g. the CBOT component of a CFR corn price) can be designated if separately identifiable and reliably measurable [K]. SMFB's undesignated options show the P&L-volatility cost of skipping designation [V].
- **Typical failures to guard against:**
  - **Over-hedging / falling prices:** Cebu Pacific fuel-hedge losses of about PHP2.3bn (2014) and PHP2.93bn (2015) [S] (https://business.inquirer.net/?p=209034). PAL hedging losses in FY2008/09 [S].
  - **Speculation drift / market conduct:** Kraft and Mondelez bought about 3,000 Dec-2011 wheat futures (about US$90m) without matching need. CFTC settlement US$16m [S] (https://www.cfodive.com/news/kraft-heinz-blasts-commissioners-comments-after-16m-settlement/561217/).
  - **Liquidity / margin calls:** Metallgesellschaft 1993, a stack-and-roll hedge forced out by margin calls [K].
  - **Basis blow-outs:** PH tariff/MAV changes, SRA sugar regime, freight spikes [V/S above].
  - **Forecast error:** volume falls such as ASF in hogs [V GAIN] leave fixed-price cover above need. Rule 1 in §1.3 addresses this.

---

## 8. Forecast-driven procurement in practice and honest backtesting

**Recommendation pipeline (encodable):**
1. Needs forecast (P10/P50/P90 by BU, commodity and month).
2. Coverage gap = Target(h) − Coverage(h).
3. Signals: value percentile, seasonal prior, carry/curve shape (reuse `lib/engine/carry.ts` `carryRead`), COT positioning, WASDE/crop condition, price-model forecast vs futures, basis percentile, FX forward.
4. Policy engine clips actions to Min–Max, authority and liquidity limits.
5. Output: "Buy X t of M+5 corn via CFR basis now, fix futures in tranches over 3 weeks; confidence; expected saving vs ratable ± CI; worst case".
6. Approval workflow and audit log.

**Backtest design:**
- Point-in-time data, using vintages of WASDE and forecasts.
- Walk-forward retraining; transaction costs, basis and FX included.
- Strategies compared on identical demand:
  - (a) ratable/DCA monthly buying;
  - (b) budget-lock at budget date;
  - (c) policy ladder with time triggers only;
  - (d) ladder plus model windows;
  - (e) perfect-foresight upper bound, for context.
- Metrics: mean and distribution of achieved cost vs benchmark; CFaR; P(beat ratable); worst year; turnover.
- Significance: block bootstrap CIs, a Diebold-Mariano test for price forecasts vs the futures curve, a permutation test on signal timing (reuse `lib/validation/qtGates.ts` `ablateGates`), and regime robustness (reuse `lib/validation/regimes.ts` `regimeRobustness`).

**Honesty evidence for the CFO:** the University of Illinois AgMAS program found only one corn advisory program beat the 24-month benchmark once price and risk were counted (1995–98 crops), and found "little evidence" that past winners can be picked [S] (https://ageconsearch.umn.edu/record/14770/files/agm0306.pdf ; https://farmdoc.illinois.edu/marketing/reports-agmas). Present the module's value as risk reduction and discipline first, timing alpha second. Show timing alpha only with CIs and a "Modeled" chip.

---

## 9. Proposed encodable policy schema (for shared/ types)
```
PolicyBand { commodity, bucketFromM, bucketToM, minPct, targetPct, maxPct, approverRole, allowedInstruments[], maxTenorM }
HardRules { capAtP10: true, timeTriggerBizDays: 10, valuePctBuy: 30, valuePctRestrict: 80, programmaticShare: 0.6, originMaxShare: 0.6, marginStressMaxOfFacility: 0.5, cfar95MaxPctEbitda: x, budgetAtRiskMax: 0.2 }
SubstitutionRule { from: 'corn', to: 'feed_wheat', meRatio: { poultry: 0.948, swine: 0.974 }, hurdlePct: 0.015 }
FxRules { ndfNoPreTerminate: true, rollPeriodNotPredetermined: true, docThresholdUsd: 1_000_000, hedge<=underlying: true }
```


## Sources
- SMFB 2024 Annual Report (Note 33 financial risk; Note 9 inventories) — https://www.smfb.com.ph/files/reports/SMFB2024AnnualReport.pdf (2025)
- SMC SEC Form 17-Q 3Q2025 — https://www.sanmiguel.com.ph/storage/files/reports/SMC-SEC-FORM-17-Q%20(3rd%20Quarter%202025)%20(11.14.2025)-FINAL.pdf (2025-11-14)
- SMC SEC Form 17-A FY2025 (not fully read; over 10 MB) — https://www.sanmiguel.com.ph/storage/files/reports/SMC%20-%20SEC%20Form%2017-A%20asof%2031%20December%202025%20as%20filed%20via%20eFAST%20on%2016%20April%202026.pdf (2026-04-16)
- ADM XBRL R53: min/max % hedged by commodity — https://www.sec.gov/Archives/edgar/data/7084/000000708424000054/R53.htm (2024-09-30)
- StoneX: A Framework to Master Commodity Purchasing in Volatile Environments — https://www.stonex.com/en-us/insights/a-framework-to-master-commodity-purchasing-in-volatile-environments/ (2024-05-07)
- USDA FAS GAIN Philippines Grain and Feed Annual RP2025-0017 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2025-0017 (2025-03-28)
- Nutrinews: Philippine corn supply tightens (GAIN update RP2026-0017) — https://nutrinews.com/en/philippine-corn-supply-tightens-as-feed-demand-grows/ (2026-06-29)
- GMA: Marcos raises corn import quota to 500,000 MT — https://www.gmanetwork.com/news/money/economy/1007367/marcos-raises-corn-import-quota-to-500-000-mt-amid-farmer-concerns/story/ (2026-10)
- FEF Statement on Corn Out-Quota Tariff — https://fef.org.ph/wp-content/uploads/2026/04/FEF-Statement-on-Corn-Out-Quota-Tariff.pdf (2026-04)
- BSP FAQs on FX derivatives regulations — https://www.bsp.gov.ph/Lists/Download%20Section/Attachments/152/faqfxregcoveringfxderivatives.pdf (2026-06)
- BSP Circular 1212 — https://www.bsp.gov.ph/Regulations/Issuances/2025/1212.pdf (2025-04-11)
- ACCRALAW: BSP issues new rules on peso FX derivatives — https://accralaw.com/2025/05/28/bsp-issues-new-rules-on-peso-fx-derivatives-hedging-encouraged-speculation-restricted/ (2025-05-28)
- Grain Central: Inghams earnings FY25 (3-9 month forward cover) — https://www.graincentral.com/news/inghams-earnings-volume-drop-in-tough-fy25/ (2025)
- Pilgrim's Pride FY2025 10-K — https://www.sec.gov/Archives/edgar/data/802481/000080248126000011/ppc-20251228.htm (2026-02)
- AB InBev Form 20-F FY2024 — https://www.sec.gov/Archives/edgar/data/1668717/000119312525052976/d899194d20f.htm (2025-03)
- Heineken Annual Report 2025 (financial risk notes) — https://financialfilings.com/filings/heineken-nv/annual-report/2026/19424866/ (2026-02)
- TVE Hedging & Risk Management Policy (authority tiers) — https://uploads-ssl.webflow.com/631b1b5140f68ad05f6927f5/632e02723275df3a293286b8_TVE-Updated-Hedging-Policy-_August-2020.pdf (2020-08)
- EuroFinance: consumer giants ramp up commodity hedging — https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023 (2022)
- Czarnikow Insight Focus: sugar futures and market data — https://www.czapp.com/analyst-insights/sugar-futures-and-market-data-8th-december-2025/ (2025-12-08)
- Crisp Malt: why does the malt price change each year — https://crispmalt.com/news/why-does-the-malt-price-change-each-year (n/a)
- Farmers Weekly: malting barley premium erodes — https://www.fwi.co.uk/business/markets-and-trends/crop-prices/malting-barley-premium-erodes-with-prices-under-pressure (2025)
- K-State Allen Transportation report (USDA GTR freight data) — https://www.agmanager.info/sites/default/files/pdf/Allen_Transportation_03-30-26.pdf (2026-03-30)
- USDA AMS Grain Transportation Report — https://www.ams.usda.gov/sites/default/files/media/GTR10012026.pdf (2026-10-01)
- KYOS CCA Insights (cash-flow-at-risk examples) — https://www.kyos.com/wp-content/uploads/2024/09/CCA-Insights-Oct-2024-alu-corn-coffee.pdf (2024-10)
- Lokad: Forecast Value Added — https://lokad.com/forecast-value-added (n/a)
- Gilliland: FVA, A Reality Check (Foresight 29) — https://forecasters.org/wp-content/uploads/FVA_A-Reality-Check_Foresight29.pdf (2013)
- AgMAS: advisory program performance vs benchmarks — https://ageconsearch.umn.edu/record/14770/files/agm0306.pdf (2003)
- farmdoc AgMAS reports index — https://farmdoc.illinois.edu/marketing/reports-agmas (n/a)
- Inquirer: Cebu Pacific 2015 income (hedging loss P2.93bn) — https://business.inquirer.net/?p=209034 (2016)
- CFO Dive: Kraft Heinz/Mondelez $16m CFTC wheat settlement — https://www.cfodive.com/news/kraft-heinz-blasts-commissioners-comments-after-16m-settlement/561217/ (2019)
- ACCA: IFRS 9 Financial Instruments part 2 (hedge accounting) — https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/strategic-business-reporting/technical-articles/ifrs9-pt2.html (n/a)
