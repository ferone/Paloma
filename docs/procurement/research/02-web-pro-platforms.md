# web:pro-platforms

## Title
Capability matrix: professional commodity procurement, CTRM, price-intelligence and hedging platforms, and what an 'AAA' procurement module must show a CFO (for the San Miguel Corporation pitch)

## Summary
I covered 40+ vendors in six groups: CTRM, procurement suites, price intelligence, treasury and hedging advisers, demand planning, and feed formulation. Unless a date is given, figures come from vendor pages read on 2026-11-08. Nearly all accuracy and pricing figures are vendor-reported or third-party estimates, and I found no independent audit of any forecast accuracy claim.
1. One object separates a buyer's platform from a trader's CTRM: net exposure by month. It is forecast consumption minus (fixed physical contracts + unpriced contracts + hedges). ION TriplePoint ("raw material forecasts into ingredient exposure buckets" via ERP plus cost models), Molecule ("expected burn vs prepurchases and hedges"), the Eka Procurement Analysis app ("demand forecasts, spend, coverage, and hedges") and StoneX Know-Risk ("physical purchases, financial positions … budgetary reports") all build on it. This should be the centre of the demo, shown as a coverage ladder.
2. Every serious CTRM offers deal capture, pricing formulas and basis, position, mark-to-market (MTM) and P&L, VaR, logistics, inventory and ERP integration. These are table stakes, and none of them mention AI in their public material. ION's agriculture/CPG page does not mention AI at all. Gen10 only links an unexplained "NaNi" page.
3. AI and ML forecasting has moved to price-intelligence vendors. Vesper publishes accuracy as 1−MAPE by horizon (97% at 1 month, 94% at 3, 91% at 6, 88% at 9, 85% at 12, over 4,000+ series and two years; 5 May 2026). It shows an accuracy panel per series with a horizon toggle and a band that widens with horizon. Expana covers 40,000+ series and 900+ commodities, offers 1,700–2,600+ forecasts up to 3 years out, has AI cost models, and is IOSCO-assured. Helios offers 400+ products, 12-month forecasts plus climate risk, claims "5× more accurate", and works with Walmart. ChAI has Insight plus Protect (price-risk insurance) and names AB InBev and GoodMills as clients, but publishes no accuracy figures. Gro Intelligence shut down in June 2024 after raising $117–125M, which is a warning against black-box data plays.
4. The 2025–26 trend: data and forecasts are being pushed into AI tools. Expana IQ Connect uses MCP, Vesper ships a Commodity Copilot and Commodity Agent, and Helios Horizon is a multi-agent system. Jaggaer's acquisition of Ivoflow (closed 11 Sep 2026) adds AI that breaks a supplier's price increase into raw material, FX and labour drivers checked against market indices. That is a "should-cost check", a strong differentiator for a buyer.
5. Treasury and broker platforms (CIH, StoneX, Chatham, Kyriba, Hedgebook) frame what the CFO sees: net exposure, margin use, market coverage, P&L, hedge effectiveness, budget rate, layered hedging (Chatham suggests hedging 50–60% rather than 80% because of forecast error), cost-at-risk distributions and IFRS 9 hedge accounting. IFRS 9 dropped the 80–125% effectiveness test in favour of an "economic relationship".
6. Feed formulation tools (Adifo BESTMIX, Format/Datacor Brill, Feedsoft) link least-cost formulation to purchasing. They offer market-price import, price forecasts, multiblend purchase decisions, and claimed savings of 20–40 US cents/MT and up to 1% of raw material cost. B-MEG and Magnolia feed demand comes from these formulas, so turning feed tonnage into ingredient requirements is something SMC will recognise.
7. Public pricing is scarce. Hedgebook starts at GBP 200 / USD 250 per month (vendor). The rest are third-party estimates: Comcore from EUR 10k/yr, Molecule USD 150–250k/yr, Amphora about USD 1,000/user/month, cmdtyView Pro about USD 219/month. Enterprise CTRM and procurement suites are quote-only.
8. For a 1-week demo, build the ingredient coverage ladder versus policy bands, landed cost in PHP versus budget with purchase price variance (PPV), a forecast leaderboard with the Vesper-style accuracy panel, an AI "purchase window" brief with evidence, scenario and cost-at-risk, an approval workflow with limits, and a CFO one-pager. All modelled figures carry a "Modeled" chip.
9. Reuse: Paloma already has the quant validation layer (server/quant/validation: walkForward, metrics, qtGates, regimes) and CFTC COT (server/macro/cot.ts). It has no USDA adapters; a grep for wasde/nass/usda-ams/fas-esr/quickstats found nothing outside node_modules. Those adapters should be ported from CommodityFutures/lib/data.

## Key numbers
- Vesper forecast accuracy (1-MAPE) by horizon: 97% (1m), 94% (3m), 91% (6m), 88% (9m), 85% (12m) % (1-MAPE) [medium] https://vespertool.com/blog/how-highly-accurate-commodity-forecasts-are-built-inside-vespers-methodology/ as of 2026-05-05
- Vesper price series coverage: 20,000+ series, 21 markets, 5,000+ users [medium] https://vespertool.com/commodities/platform/ as of accessed 2026-11-08
- Expana price data coverage: 900+ commodities, 40,000+ price series [medium] https://www.expanamarkets.com/solutions/roles/procurement-sourcing/ as of accessed 2026-11-08
- Expana forecast count: 1,700+ forecast series (1,700 (Feb 2026) to 2,600+ (after Aug 2026 Expana IQ additions, secondary source)) [medium] https://docs.expanamarkets.com/reports/global-commodities-price-change-report-feb-2026/access-1700-forecasts as of 2026-02
- GEP should-cost index library: 75,000+ price indices [medium] https://www.gep.com/software/gep-quantum-intelligence/supply-chain/should-cost-modeling as of accessed 2026-11-08
- Helios AI forecast coverage: 400+ agricultural products, up to 12 months [medium] https://www.fooddive.com/press-release/20250714-helios-ai-launches-granular-price-forecasting-for-400-agricultural-product-1/ as of 2025-07-14
- Kpler grains coverage at launch: ~90% of seaborne trade, 17+ food/feed commodities [medium] https://www.kpler.com/blog/kpler-expands-offering-into-agricultural-commodities as of 2022-09-21
- AgFlow tracked demand: 755 Mmt/yr grains, oilseeds, vegoils (since 2013) [medium] https://agflow.com/?p=47014 as of accessed 2026-11-08
- Hedgebook starting price: GBP 200 + VAT (USD 250) per month [high] https://info.hedgebookpro.com/hedgebook-estimator-tool as of accessed 2026-11-08
- Comcore starting price: EUR 10,000 per year [low] https://www.softwareadvice.com/ctrm/comcore-profile/ as of accessed 2026-11-08
- Molecule ETRM/CTRM annual cost: USD 150,000-250,000 per year [low] https://www.oilpriceapi.com/blog/etrm-software-features-costs-use-cases as of accessed 2026-11-08
- Amphora per-user cost: ~USD 1,000 per user per month (third-party, not vendor-confirmed) [low] https://www.rfp.wiki/specialty-industries/energy-utilities-software/energy-trading-and-risk-management-software/amphora/molecule
- Barchart cmdtyView Pro price: USD 219 per month (Lite 129 / Pro 219 / Labs 499) [low] https://www.findmymoat.com/tools/barchart-cmdtyview
- Chatham suggested hedge ratio under forecast uncertainty: 50-60% % of exposure (vs 80% conventional) [medium] https://www.chathamfinancial.com/insights/7-ways-to-maximize-fx-and-commodity-hedging-impact-while-minimizing-costs
- Mondelez commodity hedge ratio (derivatives notional / annualised COGS): 11.54% [medium] https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023 as of 2023-01
- Direct materials share of COGS (complex manufacturers): 50-70% [medium] https://www.jaggaer.com/press-release/jaggaer-completes-acquisition-of-ivoflow as of 2026-09
- Gro Intelligence capital raised before shutdown: USD 117-125M [high] https://www.semafor.com/article/06/04/2024/kenyan-ai-data-gro-intelligence-startup-shuts-down as of 2024-06-04
- Kyriba claimed exposure forecast accuracy improvement: +20% [low] https://www.kyriba.com/?p=9434
- SAP IBP forecast accuracy gain (CP case): >25% [low] https://sapinsider.org/articles/elevating-consumer-products-forecast-accuracy-with-sap-ibp/
- BESTMIX nutrient-variation formulation saving: 0.20-0.40 USD per MT feed [low] https://www.slideshare.net/slideshow/adifo-fine-tuning-between-feed-formulationqc-and-production/17708860
- Eka sugar producer implementation time: 8 weeks live; consolidated risk view in 4 months [low] https://www.casestudies.com/company/eka/case-study/large-sugar-producer-powers-growth-with-ekas-cloud-platform
- Gen10 CommOS commodities supported: 100+ [medium] https://gen10.net/gen10-and-its-commos-demo-report as of 2024-05-07

## Recommendations
- Make the per-commodity coverage ladder the hero view of the demo: monthly net exposure = forecast need minus (fixed physical + unpriced physical + hedges), inside min/max policy bands. This is the object every buyer-side platform (Eka, TriplePoint, Molecule, CIH, StoneX Know-Risk) uses, and no public vendor material shows it well.
- Show forecast accuracy the way Vesper does, then go further. Give 1−MAPE, WAPE, bias and P10–P90 interval coverage per method, per horizon (1/3/6/12m) and per regime (normal vs shock years, reusing server/quant/validation/regimes.ts and atypicalYears.ts). Never show a single headline accuracy number.
- Put everything in PHP/MT landed cost (futures + basis/premium + freight + tariff + port + FX) against budget, with PPV YTD. CFOs think in budget variance, not cents per bushel.
- Backtest purchasing strategies: layered/DCA vs signal-timed vs budget-lock over 5–10 years. Report realised average cost against the period average and against budget ('procurement alpha'). Use Chatham-style layering (50–60% coverage bands) as the baseline policy.
- AI briefs must show their evidence. Each claim in a purchase-window brief gets a dated evidence chip (WASDE stocks-to-use, COT, crop progress, curve carry, freight, FX) plus a dissent paragraph and a model-agreement score. Label everything Modeled.
- Include a simple approvals and limits workflow (maker–checker, thresholds by amount and tenor, audit trail) and a printable CFO one-pager. Governance is table stakes for a holding-company CFO.
- Position the module as a decision layer on top of SAP (SAP CM/TRM, Ariba, IBP), not as a replacement CTRM. Start with CSV import, keep an SAP connector on the 90-day roadmap, and ask SMC at the interview which systems they run.
- Port the USDA NASS, WASDE, AMS, ASB and FAS-ESR adapters and derived-ratios (crush) from CommodityFutures/lib/data into Paloma. A grep found none in Paloma.
- Add a should-cost check of supplier offers (Ivoflow-style decomposition into index, basis, freight, FX and margin) as a 90-day differentiator for physical cargo purchases.
- For B-MEG and Magnolia, derive feed ingredient demand from formula × tonnage, and show substitution levers (corn↔feed wheat↔cassava; SBM↔other meals) with walk-away prices.
- Roadmap an MCP or agent interface so SMC staff can query the module from their own AI assistants. Expana IQ Connect and Vesper Commodity Agent set this expectation in 2025–26.
- Avoid black-box claims. Gro Intelligence shut down in 2024 after raising $117–125M. Being transparent about data lineage and model limits is a selling point with a CFO.

## Gaps
- Most vendor pages had no publication date; they are cited as accessed 2026-11-08. Dated sources are marked where available.
- No independent audit or third-party benchmark found for any forecast accuracy claim (Vesper, Helios '5×', Kpler 99%, Smart Cube 90%+). All are vendor-reported.
- ChAI publishes no accuracy figures or forecast horizons on its homepage.
- Public pricing found only for Hedgebook. Comcore, Molecule, Amphora and cmdtyView figures are third-party estimates. Pricing for ION (Openlink/TriplePoint/Allegro/Aspect/RightAngle), Eka/Quoreka, Gen10, Agiboo, Brady, iRely, Enuit, Fendahl, SAP, Coupa, GEP, Jaggaer, Ivalua, Zycus, Vesper, Expana, Kpler, LSEG, Bloomberg, DTN, o9, Kinaxis, Blue Yonder, BESTMIX, Brill and Feedsoft was not found.
- Allegro, Aspect and RightAngle agriculture/procurement features were not detailed on the ION page. Their capabilities are unverified.
- Eka's current product set (rebranded under Quoreka) and any AI agents are unverified. Procurement Analysis app details come from a 2016 press release. The '2025–26 Eka AI agents' search hits refer to a different company (EKA Solutions, freight TMS).
- Gen10's 'NaNi' AI feature was not examined.
- Kyriba cash-flow-at-risk (CFaR) calculation not confirmed. Chatham's cost-at-risk methodology is only partly described publicly.
- Zycus commodity/index pricing features not found.
- Bloomberg agriculture/weather-specific functions for corporate hedgers not confirmed. Bloomberg seat price is not sourced here.
- BESTMIX shadow-price/sensitivity output not verified in documentation.
- No vendor screenshot of a coverage ladder was retrieved. The pattern is inferred from text descriptions (Eka, Molecule, TriplePoint, CIH, StoneX, Chatham).
- StoneX Plus and Know-Risk dashboard specifics (widgets, KPIs) not documented publicly. 'CIH Bridge' was not found as a product name.
- Whether SMC runs SAP S/4HANA, Ariba or IBP, and whether it reports hedges under PFRS 9 hedge accounting, was not checked in this task.
- Did not research open-source CTRM or procurement code (assumed covered by a sibling task).

## Reusable
- [copy-code] Walk-forward validation, metrics, QT gates, regime and atypical-year splits for forecast error tracking — C:\Development Projects\Paloma\server\quant\validation\ (walkForward.ts, metrics.ts, qtGates.ts, regimes.ts, atypicalYears.ts, costModel.ts): Wrap these as the scoring engine for the procurement forecast leaderboard (MAPE/WAPE/bias per horizon and regime) and the strategy backtests.
- [copy-code] USDA NASS / WASDE / AMS / ASB / FAS-ESR data adapters and crush/derived ratios (missing in Paloma) — C:\Development Projects\CommodityFutures\lib\data\ (usda-nass.ts, usda-wasde.ts, usda-ams.ts, usda-asb.ts, fas-esr.ts, derived-ratios.ts, seasonal.ts): Port them into Paloma server/ (new procurement/data or macro) with SQLite migrations. Use them as evidence sources for the AI purchase-window brief (stocks-to-use, export sales, crop progress).
- [port-pattern] CFTC COT ingestion already in Paloma — C:\Development Projects\Paloma\server\macro\cot.ts, cot-repo.ts, server\db\migrations\073_cot_positions.sql: Extend the contract list to ZC, ZW, KE, ZM, SB (and MATIF if available) for positioning evidence chips.
- [copy-code] Curve basis and seasonal spread analytics — C:\Development Projects\Paloma\server\quant\data\basis.ts, seasonalSpread.ts, seasonal.ts, continuous.ts: Use them for carry/contango signals and seasonal percentile in the purchase-window heatmap.
- [port-pattern] Vesper-style accuracy-by-horizon panel (UI pattern) — https://vespertool.com/blog/how-highly-accurate-commodity-forecasts-are-built-inside-vespers-methodology/: Horizon toggle (1/3/6/12m) showing 1−MAPE, a hover tooltip comparing actual with the forecast made at time t−h, and a widening confidence band. Add bias and interval coverage plus a Modeled chip.
- [reference-only] Supplier price-increase decomposition and should-cost (Ivoflow/GEP pattern) — https://www.jaggaer.com/press-release/jaggaer-completes-acquisition-of-ivoflow ; https://www.gep.com/software/gep-quantum-intelligence/supply-chain/should-cost-modeling: Waterfall component: offer price split into futures, basis/premium, freight, duty, FX and implied margin, each linked to an index series.
- [port-pattern] Chatham layered-hedging and three-number hedge comparison (risk reduction / opportunity cost / transaction cost) — https://www.chathamfinancial.com/insights/7-ways-to-maximize-fx-and-commodity-hedging-impact-while-minimizing-costs: Default policy template: monthly layering to 50–60% at 12m with tighter bands for near months. Strategy-comparison table in the scenario view.
- [reference-only] OpenRouter AI client — C:\Development Projects\CommodityFutures\lib\ai\openrouter.ts (Paloma has server/ai/): Use Paloma's existing server/ai service and sourcing.ts for evidence-cited purchase-window briefs. Check feature parity with the CommodityFutures client.

## Report
# Capability matrix: commodity procurement, CTRM and price-intelligence platforms (research for the SMC Commodity Procurement module)

**Method and caveats.** I ran web research on 2026-11-08 and checked the Paloma and CommodityFutures repos read-only. Most vendor pages carry no publication date, so they are cited as "accessed 2026-11-08". **All accuracy claims, implementation times and savings below are vendor-reported unless stated otherwise.** I found no independent audit of any forecast accuracy figure. Pricing is public only for Hedgebook; the other prices are third-party estimates.

---

## 1. CTRM / ETRM family

CTRM systems are built for traders and processors. Their core objects are deals and positions, not consumption plans. The relevant modules for SMC are the "manufacturer/CPG" variants.

| Vendor | Core objects (verified mentions) | Data provided | AI/ML marketed | CFO/risk views | Integration | Pricing |
|---|---|---|---|---|---|---|
| **ION Openlink** | Multi-commodity contract and risk; ag features configurable by region with central reporting | Market data via integration | None on ag/CPG page | Aggregated positions across plants; coverage and spend reporting; what-if | ERP | Quote-only |
| **ION TriplePoint** | Breaks raw-material forecasts into **ingredient exposure buckets** via ERP plus cost models; ingredient-level risk; FX analytics; formulas and recipes | — | None stated | Granular risk by ingredient, sensitivity, "what-if", coverage and spend reports | ERP-integrated | Quote-only. [ION Ag & CPG](https://iongroup.com/industries/commodities/agriculture-and-cpg/) |
| **ION Allegro / Aspect / RightAngle** | Listed on the ION page with no ag detail. A 2019 Allegro ag release (CxC) added risk, P&L valuation and production-to-inventory ([AgriTech Tomorrow, 17 Jan 2019](https://www.agritechtomorrow.com/news/2019/01/17/allegro-introduces-new-version-of-agriculture-ctrm-software/11208)) | — | — | — | — | Not found |
| **ION AgTech** | SaaS grain and oilseed merchandising, trading and risk | — | — | — | — | [ION AgTech](https://iongroup.com/products/commodities/agtech) |
| **Eka (now under the Quoreka brand)** | Procurement Analysis app: "captures, analyzes and manages **demand forecasts, spend, coverage, and hedges**", with scenario analysis on market price, supplier cost and demand (2016 release). Commodity Planning & Procurement module. Food offering lists procurement, contracts, pricing, workflow, logistics, derivatives, P&L, VaR, sampling, hedge accounting, inventory | Pulls from ETRM, CTRM, ERP, CRM and spreadsheets | "Predictive analytics" (generic). Quoreka site lists "AI Solutions" without specifics | Position and MTM, procurement and risk apps (US dairy case), consolidated risk portfolio (sugar producer live in 8 weeks) | ERP | Quote-only. [CTRMCenter release](https://www.ctrmcenter.com/news/vendor-news/eka-software-solutions-announces-new-commodity-procurement-analysis-app-manufacturers/), [Quoreka CPP](https://quoreka.com/news/eka-launches-commodity-planning-and-procurement-solution-for-manufacturers), [sugar case](https://www.casestudies.com/company/eka/case-study/large-sugar-producer-powers-growth-with-ekas-cloud-platform), [quoreka.com](https://quoreka.com/) |
| **Gen10 CommOS** | Buy, sell, ship, store, hedge, finance, insure, trace; vessel tracking; operational risk; 100+ commodities; Baronie (cocoa) left Excel | Vessel tracking integration | NaNi linked but not described | Not described | Third-party communication, accounting integration | Quote. [Gen10 demo report, 7 May 2024](https://gen10.net/gen10-and-its-commos-demo-report), [Baronie](https://gen10.net/case-studies/baronie-go-live-with-gen10s-commos/) |
| **Agiboo Agiblocks** | Ags and softs (cocoa, coffee, sugar, cotton, grains); modular; blending and processing "procurement to consumer"; MTM and P&L in any currency; certifications. Acquired by Cultura Technologies in March 2024 | — | — | MTM, P&L | On-prem, cloud or SaaS | Subscription, quote. [Agiboo](https://www.agiboo.com/blending-processing-in-agiblocks-streamlining-entire-operations-from-procurement-to-consumer/), [product sheet](https://www.agiboo.com/wp-content/uploads/2022/11/Agiblocks-Product-Sheet.pdf) |
| **Comcore (ComFin)** | Physical and paper trade capture; freight cost calculation; credit risk | — | — | VaR | ERP and accounting | From **EUR 10,000/yr** (third-party). [Software Advice](https://www.softwareadvice.com/ctrm/comcore-profile/) |
| **Brady Igloo** | Cloud CTRM for ags and softs exchange trading; real-time position, P&L and risk | — | — | Position, P&L | — | [Brady](https://www.bradytechnologies.com/igloo-etrm/financial-ags-and-softs-trading-software/) |
| **iRely i21** | Grain inventory, grain bank, **Daily Position Report (DPR)** updated by scale tickets and feed orders; futures and delta-equivalent options hedges; MTM; target pricing; feed recipes and mixes | Settlement price upload | — | Live DPR, MTM | Barchart partner | Quote. [SourceForge](https://sourceforge.net/software/product/iRely-i21/) |
| **Amphora Symphony** | Multi-commodity CTRM (ag specialisation not confirmed) | — | — | — | — | About **USD 1,000/user/month** (third-party, unverified). [rfp.wiki](https://www.rfp.wiki/specialty-industries/energy-utilities-software/energy-trading-and-risk-management-software/amphora/molecule) |
| **Enuit ENTRADE** | ETRM/CTRM leaning to energy; ENTRADE Unite links to ERP | — | — | — | ERP | Quote |
| **Fendahl Fusion CTRM** | Modular front-to-back; ag/softs, cotton, coffee; "ag and CPG" features | — | — | Real-time analytics | API, Excel | Quote. [CME vendor page](https://www.cmegroup.com/solutions/market-tech-and-data-services/technology-vendor-services/fendahl.html) |
| **Molecule** | For **consumers (airlines, CPGs, manufacturers)**: compare "forward short positions (expected burn) to prepurchases and hedges"; forecasts vs hedge coverage, giving net exposure | CME and ICE trades flow in automatically | — | VaR (Monte Carlo, Delta-Gamma), component VaR, VaR backtesting, position and P&L YTD/QTD/MTD | API | Fixed fee; **USD 150–250k/yr** (third-party). [Molecule risk](https://molecule.io/solutions/risk-managers-and-middle-office.html), [fixed fee](https://molecule.io/blog/fixed-fee-etrm-ctrm-pricing) |
| **SAP Commodity Management / TRM (S/4HANA)** | Risk objects updated by SD, MM, TM and FI/CO postings; physical exposure from pricing conditions on contracts and orders; Commodity Hedge Cockpit; hedge plans, effectiveness, IFRS 9 postings; Commodity Pricing Engine (fixed, fixed-day, average quotations) | — | — | VaR (var/covar, historical), MTM | Native SAP | Licence. [EPAM](https://www.epam.com/insights/blogs/from-barrels-to-biofuels-modernizing-commodity-risk-reporting-with-sap-commodity-management-part-2-the-sap-cm-and-acm-advantage), [SAP features](https://www.sap.com/uk/products/scm/commodity-management/features.html) |

**Takeaway.** Table stakes for CTRM are physical contracts with formula and basis pricing, logistics and inventory, futures and options hedges, position, MTM, P&L, VaR, and ERP links. None of these vendors publicly market forecast accuracy or AI purchase timing. That gap is SMC's opening. San Miguel almost certainly runs SAP (unverified; worth asking), so the module must be framed as a decision layer on top of SAP, not a replacement CTRM.

---

## 2. Procurement suites (direct materials, index-linked pricing)

| Suite | Commodity / raw-material capability | AI / analytics | Notes |
|---|---|---|---|
| **SAP Ariba** | Index-based commodity pricing in direct materials sourcing; "commodity content inputs from suppliers"; commodity price escalation management (SC-5090); formula pricing (Matrix, Multiplier) in Contract Compliance | — | [SAP Ariba direct sourcing](https://www.sap.com/greece/products/spend-management/ariba-direct-material-sourcing-solution-for-automotive-and-industrial-manufacturing.html), [formula pricing](https://learning.sap.com/courses/contract-compliance-release/configuring-pricing-terms_ed2eb7e9-e6bf-458f-9c30-dfdcb3059fef) |
| **Coupa** | RFx, tiered and expressive bidding, spot buys. A competitor claims no native index-linked pricing | Spend analytics | [Metalshub comparison (competitor-authored)](https://www.metals-hub.com/en/blog/coupa-vs-metalshub/) |
| **GEP SMART / NEXXE / Quantum** | Should-cost models with **every cost element linked to a live market index**; **75,000+ indices**; market-index-based forecasting | Predictive analytics | [GEP should-cost](https://www.gep.com/software/gep-quantum-intelligence/supply-chain/should-cost-modeling) |
| **Jaggaer + Ivoflow** | AI splits a **supplier price-increase request into drivers (raw materials, FX, labour)** and checks each against indices to estimate the justified increase. Jaggaer says direct materials are 50–70% of COGS | AI price intelligence (deal closed 11 Sep 2026) | [Jaggaer PR](https://www.jaggaer.com/press-release/jaggaer-completes-acquisition-of-ivoflow), [the-sourcecode](https://www.the-sourcecode.com/business-tech/jaggaer-acquires-ivoflow-supplier-price-intelligence) |
| **Ivalua** | BOM and total-cost breakdown, should-cost, RFx (Directworks acquired 2017) | — | [Ivalua direct sourcing](https://www.ivalua.com/solutions/process/direct-spend-management/direct-materials-sourcing/) |
| **Zycus** | Not found beyond a glossary entry (direct-materials budget) | — | Gap |

**Takeaway.** Suites treat commodities as a contract-pricing problem: index plus formula, escalation, should-cost. They do not manage timing or hedging. Two patterns are worth copying: index-linked should-cost (GEP) and price-increase decomposition (Ivoflow). For SMC, the second becomes "is this supplier's corn or SBM offer fair versus CBOT + basis + freight + FX?"

---

## 3. Price intelligence and forecasting for buyers

*Accuracy figures in this table are vendor-reported.*

| Vendor | Data | Forecasts / AI | Buyer features | Pricing |
|---|---|---|---|---|
| **Vesper** | 20,000+ series, 21 markets (dairy, grains, oils, sugar, cocoa…); supply and demand, trade flows; US grain county-level pricing via Barchart | 12-month AI forecasts. **1−MAPE by horizon: 97% (1m), 94% (3m), 91% (6m), 88% (9m), 85% (12m)** over 4,000+ series and two years. US Butter 94/83/77% shown as a weaker example. Four input layers: price patterns, fundamentals, technicals (MACD, RSI, Bollinger) and macro (DXY, energy, freight). Data-only curve kept separate from analyst views. Updates 24/7 | Dashboards, alerts, "Know When to Buy" buying windows, benchmarking supplier quotes, Vesper AI, Commodity Copilot, **Commodity Agent** (into the user's own AI tools), REST API, Excel add-in, iOS/Android. 5,000+ users; Nestlé, Danone, Cargill | Modular quote; free trial. [methodology, 5 May 2026](https://vespertool.com/blog/how-highly-accurate-commodity-forecasts-are-built-inside-vespers-methodology/), [platform](https://vespertool.com/commodities/platform/) |
| **Expana (Mintec + AgriBriefing)** | 900+ commodities, 40,000+ series, 200-year archives; IOSCO-assured benchmark prices (sixth review Jan 2026) | 1,700+ forecasts (Feb 2026), reportedly 2,600+ after 500+ Expana IQ forecasts (Aug 2026); up to **3-year** horizon; macro, fundamental and technical layers; hedging recommendations since 2021 (Kairos) | Cost models linking inputs to SKUs (Brakes: 700+ models), price alerts, negotiation packs, **Expana IQ** AI, **IQ Connect via MCP**, Data Direct API into ERP and BI | Quote. [procurement page](https://www.expanamarkets.com/solutions/roles/procurement-sourcing/), [forecasts](https://docs.expanamarkets.com/reports/global-commodities-price-change-report-feb-2026/access-1700-forecasts) |
| **ChAI** | Metals, energy, plastics, ag | Forecasts and forward scenarios; cost-driver view; no accuracy published | **ChAI Protect** price-risk insurance. AB InBev, Mondelez, GoodMills | Quote. [chaipredict.com](https://chaipredict.com/), [FoodNavigator 9 Oct 2025](https://www.foodnavigator.com/Article/2025/10/09/ai-protects-commodities-without-hedging/) |
| **Helios AI** | 400+ ag products (Jul 2025); about 75 commodities and 2,500 series | 12-month forecasts plus climate risk; Helios Horizon multi-agent; claims "up to 5× more accurate than benchmarks" | Walmart partnership (Feb 2025); $4.7M seed (Sep 2025) | [Food Dive 14 Jul 2025](https://www.fooddive.com/press-release/20250714-helios-ai-launches-granular-price-forecasting-for-400-agricultural-product-1/), [AgTechNavigator 29 Sep 2025](https://www.agtechnavigator.com/Article/2025/09/29/helios-ai-agentic-feature-is-like-working-with-a-team-of-bloomberg-analysts) |
| **Kpler (grains)** | Seaborne flows for 17+ food and feed commodities (wheat, corn, barley, soybeans, SBM), about 90% coverage at 2022 launch; vessel-level; predictive flows; forward balances | Predictive flows (claims 99% backtested vs customs) | Origin, destination, buyer | Quote. [Kpler 21 Sep 2022](https://www.kpler.com/blog/kpler-expands-offering-into-agricultural-commodities), [grain page](https://www.kpler.com/solutions/fundamental-intelligence/grain-oilseeds) |
| **AgFlow** | 755 Mmt/yr of grains, oilseeds and veg-oil lineups since 2013, from port agents and inspectors | — | Trade-flow and FOB price discovery | [AgFlow](https://agflow.com/?p=47014) |
| **DTN ProphetX** | Futures, cash and basis, news, weather | — | Desktop terminal for agribusiness | Quote (iOS app about USD 24.87/mo on a DTN list). [DTN](https://dtn.com/agriculture/agribusiness/prophetx), [fees](https://iqhelp.dtn.com/core-service-fees/) |
| **Barchart cmdtyView** | Futures, cash bids, grain indices | — | Charts, Excel | Third-party: Lite USD 129, Pro USD 219, Labs USD 499 per month (unverified). [findmymoat](https://www.findmymoat.com/tools/barchart-cmdtyview) |
| **LSEG Workspace (ag)** | Supply and demand balances (production, consumption, stocks, trade) for grains, oilseeds, softs, dairy, livestock, updated at least daily; weather dashboards; vessel tracking | Lanworth remote-sensing crop forecasts | Research, Point Connect feed | Quote. [LSEG ag](https://lseg.com/en/data-analytics/products/workspace/commodities/agriculture) |
| **Bloomberg** | GLCO commodity hub, CPFC consensus forecasts, CMCX indices (BCOM), COT, SRTE shipping routes, AHOY trade flows | Consensus forecasts | Corporate commodities solution | About USD 30k+/seat/yr is common knowledge, unverified here. [JHU guide](https://guides.library.jhu.edu/bloomberg/special_topics), [SJU guide](https://guides.sju.edu/bloomberg/commodities) |
| **Gro Intelligence (defunct)** | Was a global ag data and forecast platform | — | **Shut June 2024** after failing to raise; 60% layoffs in March 2024; raised $117–125M | [Semafor 4 Jun 2024](https://www.semafor.com/article/06/04/2024/kenyan-ai-data-gro-intelligence-startup-shuts-down), [TechCabal](https://techcabal.com/2024/06/02/kenya-data-analytics-gro-intelligence-shuts-down/) |

**Takeaway.** A buyer-grade platform now has to show forecast accuracy transparently, per series and per horizon, and must not quote a single headline number. Vesper itself says a number without a horizon is uninformative. A DEV Community piece warns that "90%+" claims can fall to 50–60% in disruptions ([dev.to](https://dev.to/obscuriea/predictive-pricing-intelligence-for-commodity-driven-businesses-5023)). Showing **regime-split accuracy** (normal versus shock years) is therefore a credible differentiator, and Paloma's server/quant/validation/regimes.ts and atypicalYears.ts already support it.

---

## 4. Treasury, hedging-advisory and broker platforms (the CFO lens)

| Provider | What the client sees | Method signals |
|---|---|---|
| **CIH (Commodity & Ingredient Hedging)** | Platform with **net exposure, margin use, market coverage**, P&L, **hedge effectiveness**, real-time analytics; services include risk assessment, hedge design, hedge policy development, internal reporting, profit margin management, OTC. 1,000+ entities incl. food, feed, livestock | Margin-management philosophy for food, feed and livestock. [CIH brokerage](https://www.cihedging.com/services/brokerage), [about](https://www.cihedging.com/about-us) |
| **StoneX** (Know-Risk, StoneX Plus, StoneX Hedge) | Know-Risk: "comprehensive insight into their commodity portfolio", physical purchases plus financial positions, **budgetary reports**, hypothetical scenarios, daily refresh. StoneX Plus gives access to Expana benchmarks | Broker-integrated. [StoneX IR](https://ir.stonex.com/node/18596), [commercial](https://stonex.com/en-us/business/solutions/commercial-clients/) |
| **Chatham Financial** | For each candidate hedge: risk reduction, opportunity cost and transaction cost layered on the unhedged position; budget-rate objectives (cap, fix, lock); policy drafting | **Layered hedging** (add monthly or quarterly over 12–18 months); hedge **50–60% instead of 80%** to allow for forecast error; 30% intra-year swings are "the norm"; cost distribution with 2-sigma stress. [7 ways](https://www.chathamfinancial.com/insights/7-ways-to-maximize-fx-and-commodity-hedging-impact-while-minimizing-costs), [corporates](https://chathamfinancial.com/solutions/commodity-risk/corporates) |
| **Kyriba** | Commodity position keeping (spot, forward, swap), swaps split into forward strips for hedge designation, partial-term hedging, forward-curve modelling, automated valuations and hedge accounting to the GL, BI dashboards; forecast vs actual vs prior forecast; claims +20% exposure-forecast accuracy | Cash-flow-at-risk (CFaR) **not confirmed**. [fact sheet](https://www.kyriba.com/es/resources/fact-sheets/kyriba-commodities-risk-management/), [launch](https://financialit.net/news/risk-management/kyriba-expands-risk-portfolio-launches-commodities-risk) |
| **Hedgebook** | Hedge valuation and accounting SaaS; unlimited users on Standard | **From GBP 200 + VAT (USD 250) per month** (vendor). [estimator](https://info.hedgebookpro.com/hedgebook-estimator-tool) |
| **Ever.Ag** | Vault: risk positions aggregated with farm cost and income; Feed Foundations feed-procurement advisory (local basis plus CME futures); brokerage; insurance (DRP, LGM, LRP); AI expansion across livestock | [Vault](https://ever.ag/dairy/financial-services/vault/), [Feed Foundations](https://ever.ag/livestock-animal-protein/risk-management-for-livestock/livestock-feed-foundations) |

Accounting context: IFRS 9 removed IAS 39's 80–125% bright line. It requires an economic relationship and a hedge ratio consistent with risk management, allows **rebalancing without de-designation**, and allows hedging a commodity **benchmark component** ([BDO](https://bdo.co.uk/en-gb/insights/business-edge/business-edge-2017/ifrs-9-explained-hedge-effectiveness-thresholds)). SMC reports under PFRS, the Philippine adoption of IFRS. That is an inference I have not checked against the SMC annual report.

---

## 5. Demand and supply planning

| Vendor | Relevance | Evidence |
|---|---|---|
| **o9** | Multi-level material planning, MRP, Tier 2–3 supplier mapping for raw-material shortages, purchasing scenarios and supplier allocation. **No evidence it forecasts commodity prices** | [o9 supplier risk](https://o9solutions.com/solutions/supplier-collaboration-risk-management-solution), [ERP Research](https://erpresearch.com/erp-add-ons/demand-planning/o9-solutions) |
| **Kinaxis Maestro** | Concurrent planning: a demand change recalculates supply, inventory and capacity | [rfp.wiki](https://www.rfp.wiki/supply-chain-logistics-transportation/supply-chain-planning-solutions/blue-yonder/kinaxis-maestro) |
| **Blue Yonder** | ML demand planning; gains need tuning | Same source |
| **SAP IBP** | Demand sensing; one CP case reports **>25% forecast-accuracy gain** (vendor-adjacent) | [SAPinsider](https://sapinsider.org/articles/elevating-consumer-products-forecast-accuracy-with-sap-ibp/) |

**Takeaway.** Planning suites produce the volume forecast but ignore price and hedging. Requirement forecasting in the SMC module should therefore be framed as input from IBP or the plant plan, with the module's own statistical baseline as a fallback, and with its own error tracking (MAPE, bias, WAPE).

---

## 6. Feed-industry formulation software

| Vendor | Purchasing link |
|---|---|
| **Adifo BESTMIX** | Market-price import, **price forecasts, price hedging** features, multiblend for purchase decisions, fast re-optimisation on cost changes; cost data passed to the MILAS ERP. Claims nutrient-variation-aware formulation saves **20–40 US cents/MT**. [BESTMIX feed](https://www.bestmix.com/en/industries/feed), [AllAboutFeed](https://allaboutfeed.net/the-industry/top-tips/margin-protection-strategies-for-a-competitive-animal-nutrition-market) |
| **Format Solutions / Brill (Datacor)** | Multiblend solves a group of formulas together; compares one ingredient across suppliers; plans future purchasing and price scenarios; global, regional and plant data hierarchy; ERP and purchasing integration. Up to **1%** raw-material saving (study figure). [Datacor formulation](https://datacor.com/products/formulation), [acquisition](https://www.petfoodindustry.com/home/article/15442787/datacor-acquires-format-solutions) |
| **Feedsoft** | Cloud formulation, four subscription plans including a free one; multiblending. [WATTAgNet](https://www.wattagnet.com/directories/290-agriculture-products/listing/4837-feedsoft-cloud-formulation-software) |

**Takeaway.** Feed demand for corn, SBM, feed wheat and DDGS comes from **formula × production tonnage**. Formulation's shadow prices (how much an ingredient can cost before it leaves the formula) are a feed buyer's natural "walk-away price". Showing ingredient substitution (corn ↔ feed wheat ↔ cassava; SBM ↔ other meals) as a lever in the procurement view would stand out. BESTMIX's documentation of shadow-price output was **not verified**.

---

## 7. Cross-family capability matrix

● = core, ◐ = partial, ○ = absent or not marketed

| Capability | CTRM | Proc. suites | Price intel | Treasury/broker | Planning | Feed SW | **SMC module (target)** |
|---|---|---|---|---|---|---|---|
| Physical contracts, formula/basis pricing | ● | ◐ | ○ | ◐ | ○ | ○ | ◐ (light register) |
| Shipments and logistics, freight | ● | ○ | ◐ (Kpler, AgFlow) | ○ | ◐ | ○ | ◐ (landed-cost model) |
| Inventory, days of cover | ● | ○ | ○ | ◐ | ● | ◐ | ● |
| Hedges (futures, options, swaps) | ● | ○ | ○ | ● | ○ | ◐ | ● (simulated) |
| Net exposure / coverage by month | ◐ (TriplePoint, Molecule, Eka) | ○ | ○ | ● | ○ | ○ | **●●** (hero) |
| MTM / P&L | ● | ○ | ○ | ● | ○ | ○ | ● |
| VaR / cost-at-risk / stress | ● | ○ | ○ | ● | ○ | ○ | ● |
| Budget, PPV, cost vs budget | ◐ | ◐ | ○ | ◐ (StoneX budgetary reports) | ○ | ○ | ● |
| Approvals, limits, policy | ◐ | ● (workflow) | ○ | ◐ (policy design) | ○ | ○ | ● |
| Supplier management, should-cost | ○ | ● | ◐ (benchmark quotes) | ○ | ◐ | ◐ | ◐ |
| Documents, quality | ● | ● | ○ | ○ | ○ | ● (nutrients) | ◐ |
| Price forecasts with published accuracy | ○ | ○ | ● | ○ | ○ | ◐ | **●●** (multi-model leaderboard) |
| Requirement (volume) forecasts | ◐ (Eka) | ○ | ○ | ○ | ● | ◐ | ● |
| AI narrative and NLP | ○ | ◐ | ● | ○ | ◐ | ○ | ● (evidence-cited) |
| Data into the client's AI tools (MCP or agents) | ○ | ○ | ● (Expana, Vesper) | ○ | ○ | ○ | ◐ (roadmap) |
| ERP / SAP integration | ● | ● | ● (API) | ◐ | ● | ● | ◐ (CSV first, SAP later) |

---

## 8. Conclusions

### (a) Table stakes vs differentiators

**Table stakes** (a CFO or CPO will expect these and notice if they are missing):
1. Per-commodity **coverage / net exposure by month**: forecast need minus fixed physical, unpriced physical and hedges.
2. **Cost vs budget** and **PPV**, plus the budget rate per commodity in PHP/MT.
3. Landed-cost build-up: futures + basis/premium + ocean freight + insurance + tariff/duties + port/handling, converted at USD/PHP.
4. Position, **MTM and P&L** of hedges and fixed contracts.
5. **Risk**: VaR or cost-at-risk with stress scenarios (2-sigma moves, a 2012-style drought, freight spike, PHP depreciation).
6. **Hedge policy with limits**: min/max coverage bands by tenor, approval thresholds, audit trail.
7. Supplier and contract register.
8. Export to the board pack.

**Differentiators** (rare in public vendor material, so this is where SMC can be wowed):
1. **Forecast tournament with transparent error tracking**: several methods, including seasonal naive, ARIMA/ETS, gradient boosting, futures-curve-implied and analyst/AI. Show MAPE, WAPE, bias, hit rate and coverage of prediction intervals per horizon and per regime, beating the Vesper panel.
2. **AI purchase-window brief**: aligns the proposed buy window with fundamentals (WASDE stocks-to-use, crop progress, COT positioning, seasonality, curve carry, freight, FX). Each claim cites a data point and the chance it is wrong.
3. **Strategy backtest**: layered/DCA versus a signal-timed versus a budget-lock strategy over the past 5–10 years. Report the realised average cost against the period average and against budget. This is "procurement alpha".
4. **Should-cost check of supplier offers**, in the Ivoflow pattern.
5. **Group-wide netting**: one exposure view across Brewery, B-MEG feeds, Magnolia, Monterey and Mills.
6. **Feed-formula-driven demand and substitution levers**.

### (b) Prioritised features for a 1-week CFO demo

Scope: 5 commodities (yellow corn, milling wheat, feed wheat, SBM, barley/malt; sugar optional as the sixth), SMC volumes simulated (Modeled chip), real market data where Paloma already has it (Databento futures, FRED FX, CFTC COT).

1. **Group procurement cockpit (hero)**. One row per commodity: 12-month requirement (MT), % covered (fixed + hedged), policy band status, budget vs current landed cost (PHP/MT), PPV YTD, cost-at-risk (95%), next recommended action.
2. **Coverage ladder per commodity**: stacked monthly bars (fixed physical / hedged futures / open), overlaid with min/max policy bands and the forecast need with its P10–P90 band.
3. **Landed-cost waterfall**: CBOT/MATIF futures → basis or premium → freight (Panamax/Supramax) → tariff → port and inland → PHP, each step sourced, compared against budget.
4. **Forecast lab**: price and requirement forecasts from 3–5 methods plus a leaderboard (MAPE/WAPE/bias by horizon 1/3/6/12m) and a Vesper-style accuracy panel with hover showing actual vs forecast made at the time.
5. **Purchase-window recommender**: a calendar heatmap of entry attractiveness by week or month. It combines percentile versus seasonal history, curve carry, ML signal and AI fundamentals alignment, and gives a suggested layered schedule (e.g. "buy 15% of Q2 needs this week").
6. **AI brief "Is this window aligned?"**: an OpenRouter narrative with evidence chips (WASDE, COT, crop progress, weather) and a dissent paragraph.
7. **Scenario and stress**: price ±2σ, PHP ±10%, freight +30%, plus the impact on COGS and EBITDA in PHP.
8. **Approvals**: a buy proposal goes through rules check (limits, coverage band) and an approval chain (Category manager → Head of Procurement → CFO above threshold), with an audit trail.
9. **CFO one-pager / committee pack**: printable, with the six numbers and three decisions requested.

### (c) 90-day roadmap items

- **Data**: port the USDA NASS, WASDE, AMS and FAS-ESR adapters from CommodityFutures (Paloma has none). Add freight indices (Baltic Panamax/Supramax), PH-specific data (PSA prices, BPI/DA import permits, tariff schedule), weather (ERA5/NOAA) for US, Brazil, Argentina and Black Sea, and palm and sugar sources.
- **Requirements**: CSV/SAP connector for volumes, inventory and POs. Feed formula × tonnage for B-MEG and Magnolia. Brewing malt and adjunct ratios. Integration with IBP or the S&OP plan.
- **Contracts**: formula/basis contract register with unpriced exposure, rolling and pricing deadlines, supplier scorecards, should-cost check.
- **Hedge book**: futures, options and swaps register, MTM, IFRS 9 / PFRS 9 hedge documentation and effectiveness, broker statement reconciliation.
- **Risk**: historical and Monte Carlo cost-at-risk, CFaR on the 12-month plan, limit monitoring and breach alerts.
- **ML governance**: walk-forward backtests, permutation gate and regime split (reuse server/quant/validation), forecast versioning, drift alerts, model cards.
- **Workflow and roles**: RBAC by business unit, maker-checker, policy-as-code (coverage bands per tenor), committee minutes.
- **AI**: MCP or agent interface into the client's Copilot or Claude, the Expana/Vesper pattern; daily brief; anomaly alerts on price, basis, freight and FX moves.
- **Module switch**: feature flag per customer (Paloma settings), isolated DB schema, docs.

### (d) UI/dashboard patterns worth imitating

1. **Accuracy-by-horizon panel**: a toggle between 1/3/6/12-month accuracy for one series, hover over history to see actual versus the forecast made at that date, and a confidence band that widens with horizon and signals "mixed inputs" when it widens fast. Pair it with the "Modeled" chip. (Vesper methodology.)
2. **Coverage ladder with policy corridor**: monthly stacked bars of covered volume by instrument type inside a shaded min–max hedge-ratio band, with the forecast-need line and its uncertainty. A traffic light flags months outside the band. (The concept is described by Eka, Molecule, TriplePoint, CIH and Chatham. I found no vendor screenshot.)
3. **Cost waterfall from market to plant**: decompose the landed or supplier price into index, basis, freight, duty, FX and margin. Each bar is clickable to its source and flagged when it deviates from should-cost. (Ivoflow decomposition plus GEP index-linked should-cost.)
4. **Scenario fan / cost-at-risk distribution**: a histogram or fan of 12-month COGS outcomes before and after the proposed hedge, with P50/P95 and the budget line. It shows risk reduction against opportunity cost, which is Chatham's three-number comparison.
5. **Decision card with evidence and dissent**: an AI recommendation as a card. It shows the action, size and window, three supporting evidence chips with dates, one counter-argument, the model agreement score and an "Approve / Send to committee" button.

### (e) CFO/CPO vocabulary

- **Coverage / hedge ratio**: % of forecast need priced (fixed physical + hedges). Mondelez defines its hedge ratio as derivatives notional ÷ annualised COGS: 11.54% in one quarter ([Eurofinance, Jan 2023](https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023)).
- **Layering / laddering**: adding cover in tranches over time (Chatham).
- **Policy corridor / bands**: min and max coverage per tenor.
- **Budget rate / standard cost**: price locked into the plan.
- **PPV**: (actual − standard) × quantity ([Simfoni](https://simfoni.com/glossary/purchase-price-variance-ppv/)). Also cost-vs-budget and favourable/unfavourable variance.
- **Basis**: local cash minus futures. Also **premium/FOB/CFR/CIF**.
- **Carry / contango / backwardation**, **spread**, **roll**.
- **Fixed vs unpriced (to-be-fixed) contracts**, **price-to-be-fixed (PTBF)**, **pricing window**, **average-price contracts**.
- **Net exposure / open position**, **MTM**, **realised vs unrealised P&L**.
- **VaR, cost-at-risk, CFaR, stress test**, **2-sigma move**.
- **Hedge effectiveness, economic relationship, rebalancing, hedge designation, cash-flow hedge reserve** (IFRS 9).
- **Landed cost, should-cost, index-linked pricing, escalation clause**.
- **Days of cover, safety stock**.
- **Stocks-to-use, WASDE, COT positioning, crush margin, feed conversion**.
- **Forecast KPIs**: **MAPE / 1−MAPE, WAPE, bias, interval coverage, hit rate**.
- **Procurement alpha / savings vs market average**, **opportunity cost of hedging**.

---

## Reuse map (repo check, read-only)

- Paloma already holds the quant validation stack at C:\Development Projects\Paloma\server\quant\validation (walkForward.ts, metrics.ts, qtGates.ts, regimes.ts, atypicalYears.ts, costModel.ts). The filenames match CommodityFutures/lib/validation. Paloma also has seasonality, curve basis (server/quant/data/basis.ts, seasonalSpread.ts), ML (server/ml) and CFTC COT (server/macro/cot.ts, migration 073_cot_positions.sql).
- **Not in Paloma:** the USDA and FAS adapters. A grep found nothing. Port them from C:\Development Projects\CommodityFutures\lib\data: usda-nass.ts, usda-wasde.ts, usda-ams.ts, usda-asb.ts, fas-esr.ts, derived-ratios.ts (crush), cftc-cot.ts (compare with the Paloma version). Also lib/ai/openrouter.ts for parity.

## Sources
- ION Agriculture and CPG (Openlink, TriplePoint) — https://iongroup.com/industries/commodities/agriculture-and-cpg/
- Eka Procurement Analysis app release (CTRMCenter) — https://www.ctrmcenter.com/news/vendor-news/eka-software-solutions-announces-new-commodity-procurement-analysis-app-manufacturers/
- Eka Commodity Planning & Procurement (Quoreka) — https://quoreka.com/news/eka-launches-commodity-planning-and-procurement-solution-for-manufacturers
- Quoreka homepage — https://quoreka.com/ (accessed 2026-11-08)
- Eka large sugar producer case study — https://www.casestudies.com/company/eka/case-study/large-sugar-producer-powers-growth-with-ekas-cloud-platform
- Gen10 CommOS demo report — https://gen10.net/gen10-and-its-commos-demo-report (2024-05-07)
- Agiboo blending & processing — https://www.agiboo.com/blending-processing-in-agiblocks-streamlining-entire-operations-from-procurement-to-consumer/
- Comcore profile (Software Advice) — https://www.softwareadvice.com/ctrm/comcore-profile/
- Brady Igloo ags & softs — https://www.bradytechnologies.com/igloo-etrm/financial-ags-and-softs-trading-software/
- iRely i21 (SourceForge) — https://sourceforge.net/software/product/iRely-i21/
- Fendahl (CME vendor page) — https://www.cmegroup.com/solutions/market-tech-and-data-services/technology-vendor-services/fendahl.html
- Molecule risk managers & middle office — https://molecule.io/solutions/risk-managers-and-middle-office.html
- Molecule fixed-fee pricing — https://molecule.io/blog/fixed-fee-etrm-ctrm-pricing
- EPAM: SAP CM and ACM commodity risk reporting — https://www.epam.com/insights/blogs/from-barrels-to-biofuels-modernizing-commodity-risk-reporting-with-sap-commodity-management-part-2-the-sap-cm-and-acm-advantage
- SAP Commodity Management features — https://www.sap.com/uk/products/scm/commodity-management/features.html
- SAP Ariba direct material sourcing — https://www.sap.com/greece/products/spend-management/ariba-direct-material-sourcing-solution-for-automotive-and-industrial-manufacturing.html
- GEP should-cost modeling — https://www.gep.com/software/gep-quantum-intelligence/supply-chain/should-cost-modeling
- Jaggaer completes Ivoflow acquisition — https://www.jaggaer.com/press-release/jaggaer-completes-acquisition-of-ivoflow (2026-09)
- Ivalua direct materials sourcing — https://www.ivalua.com/solutions/process/direct-spend-management/direct-materials-sourcing/
- Metalshub: Coupa vs Metalshub — https://www.metals-hub.com/en/blog/coupa-vs-metalshub/
- Vesper forecasting methodology — https://vespertool.com/blog/how-highly-accurate-commodity-forecasts-are-built-inside-vespers-methodology/ (2026-05-05)
- Vesper platform — https://vespertool.com/commodities/platform/
- Expana procurement & sourcing — https://www.expanamarkets.com/solutions/roles/procurement-sourcing/
- Expana 1,700+ forecasts — https://docs.expanamarkets.com/reports/global-commodities-price-change-report-feb-2026/access-1700-forecasts (2026-02)
- ChAI homepage — https://chaipredict.com/
- FoodNavigator on ChAI — https://www.foodnavigator.com/Article/2025/10/09/ai-protects-commodities-without-hedging/ (2025-10-09)
- Helios AI 400+ product forecasting — https://www.fooddive.com/press-release/20250714-helios-ai-launches-granular-price-forecasting-for-400-agricultural-product-1/ (2025-07-14)
- Helios AI agentic feature — https://www.agtechnavigator.com/Article/2025/09/29/helios-ai-agentic-feature-is-like-working-with-a-team-of-bloomberg-analysts (2025-09-29)
- Kpler expands into agricultural commodities — https://www.kpler.com/blog/kpler-expands-offering-into-agricultural-commodities (2022-09-21)
- Kpler grain & oilseeds — https://www.kpler.com/solutions/fundamental-intelligence/grain-oilseeds
- AgFlow supply & demand — https://agflow.com/?p=47014
- DTN ProphetX — https://dtn.com/agriculture/agribusiness/prophetx
- Barchart cmdtyView (findmymoat) — https://www.findmymoat.com/tools/barchart-cmdtyview
- LSEG Workspace agriculture — https://lseg.com/en/data-analytics/products/workspace/commodities/agriculture
- Semafor: Gro Intelligence shuts down — https://www.semafor.com/article/06/04/2024/kenyan-ai-data-gro-intelligence-startup-shuts-down (2024-06-04)
- TechCabal: Gro Intelligence shuts down — https://techcabal.com/2024/06/02/kenya-data-analytics-gro-intelligence-shuts-down/ (2024-06-02)
- CIH brokerage and platform — https://www.cihedging.com/services/brokerage
- StoneX Know-Risk press release — https://ir.stonex.com/node/18596
- StoneX commercial clients — https://stonex.com/en-us/business/solutions/commercial-clients/
- Chatham: 7 ways to maximize FX and commodity hedging — https://www.chathamfinancial.com/insights/7-ways-to-maximize-fx-and-commodity-hedging-impact-while-minimizing-costs
- Chatham commodity risk for corporates — https://chathamfinancial.com/solutions/commodity-risk/corporates
- Kyriba commodities risk fact sheet — https://www.kyriba.com/es/resources/fact-sheets/kyriba-commodities-risk-management/
- Kyriba launches commodities risk — https://financialit.net/news/risk-management/kyriba-expands-risk-portfolio-launches-commodities-risk
- Hedgebook estimator — https://info.hedgebookpro.com/hedgebook-estimator-tool
- Ever.Ag Vault — https://ever.ag/dairy/financial-services/vault/
- Ever.Ag Feed Foundations — https://ever.ag/livestock-animal-protein/risk-management-for-livestock/livestock-feed-foundations
- o9 supplier collaboration & risk — https://o9solutions.com/solutions/supplier-collaboration-risk-management-solution
- SAPinsider: SAP IBP forecast accuracy — https://sapinsider.org/articles/elevating-consumer-products-forecast-accuracy-with-sap-ibp/
- BESTMIX feed — https://www.bestmix.com/en/industries/feed
- Datacor formulation (Brill) — https://datacor.com/products/formulation
- Feedsoft (WATTAgNet) — https://www.wattagnet.com/directories/290-agriculture-products/listing/4837-feedsoft-cloud-formulation-software
- BDO: IFRS 9 hedge effectiveness thresholds — https://bdo.co.uk/en-gb/insights/business-edge/business-edge-2017/ifrs-9-explained-hedge-effectiveness-thresholds
- Eurofinance: consumer giants ramp up commodity hedging — https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023 (2023-01)
- Simfoni: Purchase Price Variance — https://simfoni.com/glossary/purchase-price-variance-ppv/
- DEV Community: predictive pricing intelligence caveats — https://dev.to/obscuriea/predictive-pricing-intelligence-for-commodity-driven-businesses-5023
