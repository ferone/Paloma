## code:paloma-shell — Paloma (Real Assets Dashboard): how to add a switchable "Commodity Procurement" module

I mapped the repo read-only (branch main, HEAD 4fcbd62). No files were changed.

What matters most for building the Procurement module:
1. Adding a section takes four steps: create src/features/<x>/routes.tsx, spread it in src/app/router.tsx, add a NAV group in src/app/nav.ts, and mount server/<domain>/router.ts in server/routes/index.ts. Pages use lazy() + page() (ErrorBoundary + Suspense); multi-page sections use a Layout with PageHeader + RouteTabs + <Outlet/>. Query keys are arrays prefixed with the domain name. One axios instance (src/api/client.ts, baseURL /api, 15 s timeout) carries the admin-PIN interceptor.
2. There is NO feature-flag, module-enable or tenant concept anywhere. Searches for featureflag, tenant, enabledModules, import.meta.env and VITE_* found nothing. NAV, the routes and mountRoutes are all static. The module switch has to be built: a `modules` key in the existing `settings` key/value table, admin-guarded writes, a client provider that filters NAV and routes, and a server-side requireModule guard. A build-time VITE_MODULES list would serve per-customer builds.
3. Do NOT add grains to UNIVERSE/AssetId. Every asset in UNIVERSE is automatically pulled into five places:
   - Quant engine: structures are built for every asset.
   - Databento: DATABENTO_ROOTS covers every asset, but on a single dataset, GLBX.MDP3. ICE sugar (SB) lives on IFUS.IMPACT.
   - ML: ML_TEST_COUNT = ASSETS.length. Going from 6 to 11 assets would tighten the metals' Bonferroni alpha from 0.00833 to 0.00455 and silently change their pass/fail.
   - Ticker, AssetPicker, overview strip, portfolio instruments, COT/macro refresh.
   - AI prompts that call the platform "a real-assets fund".
   TypeScript would also break on Exchange (no CBOT/ICE), PriceUnit (no bushel or short ton; grains quote in cents), three Record<AssetClass> maps, three Record<PriceUnit> maps and TradingSession (globex|24x7 only). Recommendation: a separate procurement commodity registry (shared/procurement/*) that reuses the FuturesProduct shape and the pure quant modules. Bonus: server/quant/universe/contracts.ts already has expiry rules for ZC/ZW/ZS/ZM/SB/KC/CC/CT/LE/HE, and rawSymbolFor supports IFUS.IMPACT (live-verified 2026-07-02).
4. Reusable as they are: prices_daily (generic symbol/date/source store), the artifacts JSON store, the job registry + job_runs + scheduler (a new job shows up in Data Center → Jobs automatically), runPipeline for Python, the OpenRouter chat()/extractJson/SourcePolicy citation pipeline, the Provenance/Modeled chip, the SVG chart library and the Investor print layout.
5. AI reports cannot simply take a new kind. ai_reports has CHECK(kind IN 4 values), and `metal` is NOT NULL and validated with isAssetId. Use a new proc_ai_analyses table that reuses the same normalize/sourcing pipeline. The assistant also needs three changes: a 'procurement' case in serverBlocks, wider scope in ASSISTANT_RULES, and new glossary entries and starter questions.
6. The ML pipeline forecasts one thing only: binary 20-trading-day up/down. H=20 is hardcoded in ml/features.py and ML_HORIZON in shared/ml.ts, gated by AUC and permutation tests. Monthly multi-method price forecasts with error tracking need a new Python entrypoint and new tables. The Python runner (server/ml/python.ts) can be reused.
7. Migrations 001–074 are taken, reserved per domain up to 079. Suggest reserving 080–089 for procurement.
8. Mismatch to fix for the CFO report: .impeccable.md says the Investor view defaults to light, but no code does that. index.html defaults to dark, and only the @media print CSS forces light tokens.

### Key numbers
- Feature sections wired in router.tsx: 9 features [high] src/app/router.tsx
- Assets in UNIVERSE: 6 assets (gold, silver, platinum, palladium, copper, btc) [high] shared/universe.ts
- ML Bonferroni-adjusted alpha today: 0.00833 p-value threshold (0.05/6) [high] shared/ml.ts ML_ALPHA_ADJUSTED = ML_GATE.pValue / ASSETS.length
- ML adjusted alpha if 5 grains added to AssetId: 0.00455 p-value threshold (0.05/11) [high] derived from shared/ml.ts
- ML horizon: 20 trading days (binary up/down) [high] shared/ml.ts ML_HORIZON; ml/features.py H = 20
- Applied migrations: 16 files, 001-074 (072 unused) migrations [high] server/db/migrations/
- Suggested procurement migration range: 080-089 range [medium] server/db/migrate.ts reserved ranges end at 070-079
- Admin token idle timeout: 30 minutes [high] server/lib/admin.ts TOKEN_IDLE_MS
- Admin PIN lockout: 5 failures / 5 min [high] server/lib/admin.ts MAX_FAILS, FAIL_WINDOW_MS
- API rate limit: 600 requests per minute on /api [high] server/middleware/rate-limiter.ts
- Axios default timeout: 15000 ms [high] src/api/client.ts
- TanStack staleTime default: 30000 ms [high] src/store/query-client.ts
- Default scheduler time: 22:30 UTC weekdays [high] server/jobs/scheduler.ts DEFAULT_SCHEDULE
- Ports: Vite 5173 / API 3001 / prod 3100 / e2e API 3901 / e2e web 5901 [high] package.json, vite.config.ts, scripts/start.mjs, playwright.config.ts
- Glossary entries (assistant knowledge): 29 entries [medium] shared/glossary.ts
- ML feature catalogue size: 31 features [medium] shared/ml.ts FEATURES
- Assistant page summary cap: 3800 chars [high] src/features/assistant/summaries.ts SUMMARY_MAX_CHARS

### Recommendations
- Build procurement as its own domain: shared/procurement*.ts, server/procurement/* mounted at /api/procurement, src/features/procurement/* with routes.tsx + Layout (PageHeader + RouteTabs + Outlet), page() lazy wrappers, query keys ['procurement', ...].
- Introduce a real module switch (none exists): settings key 'modules' + shared/modules.ts + GET /api/modules (open) / PUT guarded by requireAdmin in server/routes/index.ts + requireModule('procurement') middleware + NavItem.module filter in AppShell + a Settings 'Modules' panel; optional VITE_MODULES for per-customer builds.
- Do NOT extend AssetId/UNIVERSE with grains: it changes ML_TEST_COUNT (metals' Bonferroni alpha 0.00833 -> 0.00455), auto-adds grains to quant scanner, Databento pulls, ticker, AssetPicker, portfolio instruments and AI 'fund' prompts, and breaks Record<AssetClass>/Record<PriceUnit>/Record<Exchange> maps. Create a separate procurement commodity registry reusing the FuturesProduct shape.
- Reuse server/quant/universe/contracts.ts contractExpiry (ZC/ZW/ZS/ZM/SB/KC/CC/CT/LE/HE already implemented) and rawSymbolFor (GLBX + IFUS.IMPACT) for grain/sugar contract calendars; store grain prices in prices_daily (source yahoo/databento) — the table is symbol-generic.
- Store AI procurement analyses in a new proc_ai_analyses table (ai_reports has a kind CHECK of 4 values and a NOT NULL AssetId 'metal'), reusing chat()/extractJson()/SourcePolicy/normalize and the Claim{sourced} model; add a 'procurement' case to assistant serverBlocks, widen ASSISTANT_RULES scope, add glossary entries and starters; include new AI spend in assistant budget monthSpendUsd().
- Add a new Python entrypoint (ml/procurement_forecast.py) for monthly multi-method price and requirement forecasts with rolling-origin backtests and MAE/RMSE/MAPE/sMAPE/MASE/bias/pinball/coverage; run it via existing server/ml/python.ts runPipeline as job 'procurement.forecast'; persist runs, points and actuals for live forecast-vs-actual error tracking.
- Register procurement jobs via an idempotent registerProcurementJobs() called from the router (pattern of server/macro/jobs.ts); add new tables to server/marketdata/freshness.ts DATASETS and src/features/data/labels.ts so Data Center shows freshness.
- Model the CFO/Committee report on src/features/investor/InvestorReportPage.tsx (masthead, KeyFigure grid, 1.6fr/1fr body, window.print(), @media print light tokens) and actually force light theme on that route (currently not implemented anywhere despite .impeccable.md).
- Add procurement formatters to src/design/format.ts (fmtPhp, fmtTonnes, fmtCentsBu, fmtPerTonne) and commodity chart colours as new CSS vars in :root/.dark/@theme inline/@media print — never --asset-* or raw hex.
- Testing: jsdom page tests with vi.mock('../../api/client'), useTestDb repo tests, HTTP tests with mountRoutes on port 0; add every procurement route to e2e/smoke.spec.ts ROUTES; seed demo data only into a separate DB_PATH like seed-demo.ts.

### Gaps
- Did not open every line of large files (e.g. src/ui/DataTable.tsx body, server/portfolio/*, server/quant/run/*); props/exports were taken from signatures and greps.
- Did not verify whether ml/requirements.txt includes statsmodels/scikit-learn quantile tools needed for ETS/ARIMA forecasting.
- Did not inspect the sibling repo C:\Development Projects\CommodityFutures in this task (out of scope); claims about its USDA adapters come from the task brief only.
- The Databento marketdata client's ability to pull IFUS.IMPACT (ICE sugar) end-to-end is NOT implemented in server/marketdata (only rawSymbolFor knows the format); not tested live.
- Yahoo symbols for grains (ZC=F, ZW=F, KE=F, ZM=F, SB=F) and PHP FX (PHP=X) were not fetched/verified in this session.
- CBOT grain trading-hour specifics and exact Yahoo exchange suffixes (.CBT, .NYB) are from general knowledge, not verified against exchange documentation here.
- Assistant settings key name in server/ai/assistant/budget.ts and full glossary count were not read in detail (count via grep of "id: '").

---

## web:pro-platforms — Capability matrix: professional commodity procurement, CTRM, price-intelligence and hedging platforms, and what an 'AAA' procurement module must show a CFO (for the San Miguel Corporation pitch)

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

### Key numbers
- Vesper forecast accuracy (1-MAPE) by horizon: 97% (1m), 94% (3m), 91% (6m), 88% (9m), 85% (12m) % (1-MAPE) [medium] https://vespertool.com/blog/how-highly-accurate-commodity-forecasts-are-built-inside-vespers-methodology/
- Vesper price series coverage: 20,000+ series, 21 markets, 5,000+ users [medium] https://vespertool.com/commodities/platform/
- Expana price data coverage: 900+ commodities, 40,000+ price series [medium] https://www.expanamarkets.com/solutions/roles/procurement-sourcing/
- Expana forecast count: 1,700+ forecast series (1,700 (Feb 2026) to 2,600+ (after Aug 2026 Expana IQ additions, secondary source)) [medium] https://docs.expanamarkets.com/reports/global-commodities-price-change-report-feb-2026/access-1700-forecasts
- GEP should-cost index library: 75,000+ price indices [medium] https://www.gep.com/software/gep-quantum-intelligence/supply-chain/should-cost-modeling
- Helios AI forecast coverage: 400+ agricultural products, up to 12 months [medium] https://www.fooddive.com/press-release/20250714-helios-ai-launches-granular-price-forecasting-for-400-agricultural-product-1/
- Kpler grains coverage at launch: ~90% of seaborne trade, 17+ food/feed commodities [medium] https://www.kpler.com/blog/kpler-expands-offering-into-agricultural-commodities
- AgFlow tracked demand: 755 Mmt/yr grains, oilseeds, vegoils (since 2013) [medium] https://agflow.com/?p=47014
- Hedgebook starting price: GBP 200 + VAT (USD 250) per month [high] https://info.hedgebookpro.com/hedgebook-estimator-tool
- Comcore starting price: EUR 10,000 per year [low] https://www.softwareadvice.com/ctrm/comcore-profile/
- Molecule ETRM/CTRM annual cost: USD 150,000-250,000 per year [low] https://www.oilpriceapi.com/blog/etrm-software-features-costs-use-cases
- Amphora per-user cost: ~USD 1,000 per user per month (third-party, not vendor-confirmed) [low] https://www.rfp.wiki/specialty-industries/energy-utilities-software/energy-trading-and-risk-management-software/amphora/molecule
- Barchart cmdtyView Pro price: USD 219 per month (Lite 129 / Pro 219 / Labs 499) [low] https://www.findmymoat.com/tools/barchart-cmdtyview
- Chatham suggested hedge ratio under forecast uncertainty: 50-60% % of exposure (vs 80% conventional) [medium] https://www.chathamfinancial.com/insights/7-ways-to-maximize-fx-and-commodity-hedging-impact-while-minimizing-costs
- Mondelez commodity hedge ratio (derivatives notional / annualised COGS): 11.54% [medium] https://www.eurofinance.com/news/consumer-giants-ramp-up-commodity-hedging-to-prepare-for-inflation-in-2023
- Direct materials share of COGS (complex manufacturers): 50-70% [medium] https://www.jaggaer.com/press-release/jaggaer-completes-acquisition-of-ivoflow
- Gro Intelligence capital raised before shutdown: USD 117-125M [high] https://www.semafor.com/article/06/04/2024/kenyan-ai-data-gro-intelligence-startup-shuts-down
- Kyriba claimed exposure forecast accuracy improvement: +20% [low] https://www.kyriba.com/?p=9434
- SAP IBP forecast accuracy gain (CP case): >25% [low] https://sapinsider.org/articles/elevating-consumer-products-forecast-accuracy-with-sap-ibp/
- BESTMIX nutrient-variation formulation saving: 0.20-0.40 USD per MT feed [low] https://www.slideshare.net/slideshow/adifo-fine-tuning-between-feed-formulationqc-and-production/17708860
- Eka sugar producer implementation time: 8 weeks live; consolidated risk view in 4 months [low] https://www.casestudies.com/company/eka/case-study/large-sugar-producer-powers-growth-with-ekas-cloud-platform
- Gen10 CommOS commodities supported: 100+ [medium] https://gen10.net/gen10-and-its-commos-demo-report

### Recommendations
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

### Gaps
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

---

## code:paloma-pipelines — Paloma data, quant, macro and ML pipelines: what it takes to add grains and softs and do 12-month procurement forecasting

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

### Key numbers
- Databento total spend to date: 14.588 USD [high] data/gold.db databento_pulls (read-only query)
- Databento pulls recorded: 858 pulls [high] data/gold.db databento_pulls
- Full-history ohlcv-1d cost per existing root: 0.26-3.16 USD per root (PA 0.26 to GC 3.16 (includes re-pulls)) [high] databento_pulls grouped by root/schema
- Estimated ohlcv-1d backfill cost for ZC,ZW,KE,ZS,ZM,ZL (2010-2026): 6-20 USD (1-3 USD per root) [low] Extrapolated from metals spend; confirm with npm run data:estimate
- quant:recompute duration: 80.3 seconds at 145 instruments (31.6 s (78 instr) to 110 s (137 instr)) [high] quant_runs table
- ml:train duration per asset: 4.7-12.0 minutes [high] ml_runs ids 25-31
- Full ML train+infer for 6 assets: 48 minutes wall [high] data/ml-full-gpu.time
- ML horizon (hardcoded): 20 trading days [high] shared/ml.ts ML_HORIZON; ml/features.py H
- Bonferroni alpha after adding 7 commodities: 0.0038 p threshold (0.0083 today (6 assets) -> 0.05/13) [high] shared/ml.ts ML_TEST_COUNT = ASSETS.length
- Latest gold ML run: failed, AUC 0.5782 [high] ml_runs id 31
- Default Databento budget per pull: 1 USD [high] server/lib/env.ts databentoBudget; CLAUDE.md
- FRED barley global price: 125.105 USD/mt [high] https://fred.stlouisfed.org/series/PBARLUSDM
- FRED soybean meal global price: 488.27 USD/mt [high] https://fred.stlouisfed.org/series/PSMEAUSDM
- US Gulf Coast ULSD diesel: 4.525 USD/gal [high] https://fred.stlouisfed.org/series/DDFUELUSGULF
- Grain pointValue (ZC/ZW/KE/ZS): 50 USD per 1 cent/bu [high] CommodityFutures lib/universe/specs.ts
- ZM pointValue: 100 USD per 1 USD/short ton [high] CommodityFutures lib/universe/specs.ts
- SB pointValue: 1120 USD per 1 cent/lb [high] CommodityFutures lib/universe/specs.ts
- ZL pointValue: 600 USD per 1 cent/lb [medium] 60,000 lb contract (not verified in session)

### Recommendations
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

### Gaps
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

---

## code:cf-inventory — CommodityFutures (CF) reuse inventory for the Paloma "Commodity Procurement" module

What can be reused from C:\Development Projects\CommodityFutures (CF) in Paloma's new procurement module. I read the files, compared them with Paloma by name and checked a few by eye. Nothing was modified.

1. CF covers 22 roots and 671 instruments (store asOf 2026-07-30). The food-relevant ones are corn ZC, SRW wheat ZW and soybeans ZS (CBOT, GLBX.MDP3, history from 2010-06-07, with outright, calendar, butterfly and seasonal-spread series), plus the ICE softs sugar SB, coffee KC, cocoa CC and cotton CT on IFUS.IMPACT (history floor 2018-12-23, out/cal/fly only).
2. Soybean meal ZM is only a leg of the hog crush spread (data/legmaps/ZM.c.0.json). It has no ZM.out instrument and no seasonal series. KE (HRW wheat), ZL, ZO, ZR, OJ, palm oil, malting barley, milk powder and rice are absent. Wheat coverage is SRW only.
3. ICE pulls are proven. In commit 187de53 (2026-07-02) the key was entitled, the raw symbol format was confirmed as "CT  FMU0026!", and IFUS turned out to have no continuous symbology, so series are stitched from individual contracts. SB.out holds 1,877 bars (2018-12-24 to 2026-07-29). There are zero softs seasonal series and no softs per-contract OHLCV or open interest.
4. The cached data is 3+ months stale: the last bar is 2026-07-30 against today 2026-11-08. The incremental backfill script (~$0.001/day) can catch it up, but I could not verify that the Databento key still works.
5. Paloma already contains ported copies of CF's engine, seasonality, validation, simulation and opportunities code under server/quant (about 60 of CF's 99 non-test lib files have a same-named copy). Paloma still lacks:
   - every USDA, FAS and derived-ratio data adapter (NASS, the ASB release calendar, AMS, WASDE, FAS export sales, the standardize helpers, derived ratios);
   - datasets.ts, rollmap.ts and gaps.ts;
   - the analytics/* technicals;
   - the broker layer;
   - the file-store and lock primitives.
   Paloma's universe (shared/universe.ts) is metals and crypto only. Its contracts.ts does keep the ZC/ZW/ZS/ZM and CT/CC/KC/SB expiry rules and the IFUS raw-symbol branch.
6. The USDA adapters have pure, unit-tested parsers that are cheap to port: parseNassMonthly, parseWasde/parseCsv, parseEsrSeries, parseCotReport, parseAsbCalendar, parseMarsSeries. Port the parsers and keep their raw output levels. Do not carry over the bounded [-1,1] normalisers.
7. Confirmed leak in the code: standardizeLevels and normalizeNassYoY scale every value by the mean and standard deviation of the whole sample. Release timing is gated correctly, but each value is still scaled using later data. The procurement module must use expanding-window scaling instead.
8. Neither repo has forecast-error tooling: no MAE/MAPE/sMAPE/MASE/pinball/interval coverage/Diebold-Mariano, no error tracked by forecast horizon, and no naive or seasonal-naive baselines. What is reusable:
   - the expanding walk-forward with a purge;
   - the label-permutation gate (Paloma's version adds a multiple-testing-adjusted alpha);
   - the per-trade P&L metrics;
   - the frozen regime shock windows.
   The error-tracking layer itself is new build scope.
9. The AI layer worth reusing is CF's SignalAnalysis schema (stance, looksLikeBuy, alignsWithFundamentals, risks, confidence) and its ai-analyst skill pattern, together with decision.ts:assembleDecision (a pure six-lens conviction/trap score already ported to Paloma). Run it on Paloma's more mature server/ai, which already drops any cited URL not on an allow-list. Together these are the backbone for an "AI alignment check of a purchase window".
10. The IB broker code never placed a live order: the gateway login is blocked with "ssodh failed" and the first paper order (step E9) is still open. Its safety patterns are worth copying (port-pattern). The IB integration itself has low relevance to SMC hedging.
11. CF's no-synthetic-data rule conflicts with the request for a "simulated forecast for the year". Keep simulated demand and volume figures as a separate artifact class that always carries the "Modeled" chip and is never written into price or fundamentals stores.

### Key numbers
- CF instruments in store: 671 instruments (607 seasonal) [high] C:\Development Projects\CommodityFutures\data\store.json (instruments.length); FableMasterTodo.md
- CF store data asOf (staleness vs 2026-11-08): 2026-07-30 date (~101 days stale) [high] data/store.json asOf; data/instruments/ZC.out.json last bar
- Root commodities in SPECS: 22 roots [high] lib/universe/specs.ts
- ZC.out history: 4171 bars (2010-06-07 to 2026-07-30) [high] data/instruments/ZC.out.json
- SB.out (ICE sugar) history: 1877 bars (2018-12-24 to 2026-07-29) [high] data/instruments/SB.out.json
- ICE IFUS.IMPACT licensed history floor: 2018-12-23 date [high] scripts/probe-ice.ts run, FableMasterTodo.md D5a; lib/universe/seasonal.ts PRODUCTS
- Softs seasonal spreads in store: 0 instruments [high] ls data/instruments | grep (SB|KC|CC|CT).seas
- OOS-passed instruments: 137 of 671 [medium] FableMasterTodo.md 'FINAL PIPELINE COMPLETE' (documented, not recomputed)
- ML label-permutation gate p-value: 0.024 p (realAUC 0.65 vs perm95 0.54, N_PERM=40) [medium] FableMasterTodo.md (documented, not recomputed); scripts/ml/pipeline.py
- QT gate ablation on full universe: OU -$83/trade; carry -$31/trade [medium] FableMasterTodo.md (documented, not recomputed)
- Daily incremental Databento cost: ~0.001 USD/day [medium] DATA_SOURCES.md; scripts/backfill-incremental.ts
- Full per-contract OHLCV+OI re-pull estimate: ~3.75 USD [medium] DATA_SOURCES.md §1a
- AI artifacts on disk: 21 briefs + 315 analysis files [high] data/research, data/analysis; ZC brief asOf 2026-07-31 generatedBy ai-analyst skill
- Stored fundamental releases in store index: 1090 rows [high] data/store.json funds
- CF data folder size: 334 MB [high] du -sh data
- Leg maps: 59 files (incl. ZM.c.0 only for ZM) [high] data/legmaps
- CF lib non-test LOC: 11351 LOC [high] wc -l lib/**/*.ts (non-test)
- CF lib files with same-named port in Paloma server/: ~60 of 99 [medium] basename match CF lib vs Paloma/server

### Recommendations
- Do not port CF's Databento fetchers. Use Paloma's server/marketdata/databento client and budget guard (assertWithinBudget, clampRange), and add GLBX roots ZC, ZW, ZS, ZM (plus KE and ZL if wanted) and IFUS roots SB, KC, CC to shared/universe.ts. Paloma's contracts.ts already has their contractExpiry rules and the IFUS rawSymbolFor branch.
- Pull ZM outright and calendar series (it currently exists only as a crush leg) and run a credit-guarded incremental catch-up from 2026-07-30 to today before the demo. Verify the Databento key first with a free estimate.
- Port the pure USDA parsers into server/procurement/data/usda: parseNassMonthly, parseWasde/parseCsv, parseEsrSeries, parseAsbCalendar, parseMarsSeries/DataMart, plus ratioSeries. Keep raw levels (ending stocks, stocks-to-use, export commitments) and drop the bounded [-1,1] normalisers.
- Fix the full-sample normalisation leak (standardizeLevels, normalizeNassYoY): use expanding-window statistics or standardize inside each training fold. Add look-ahead invariant tests in the CF style.
- Harden the WASDE fetch: the {YYYY-MM} consolidated CSV URL 404'd in July 2026. Add a fallback (USDA ESMIS/PSD) and cache the last good file in SQLite.
- Build the forecast-error ledger as new code: forecast vintages × horizon (1–12 months) × method, with MAE/RMSE/MAPE/WAPE, MASE vs naive and seasonal-naive, pinball loss and interval coverage, Diebold-Mariano, and bias. Reuse CF's purged expanding walk-forward, regimes.ts shock windows, and Paloma's permutation gate with adjusted alpha.
- Use the ported seasonality (monthlyReturns, findSeasonalWindows, seasonalWindowStats, walkForwardSeasonal), carry.ts and ou.ts to rank purchase windows on outright delivery-month contracts. Require OOS plus regime survival before calling a window good.
- Implement the AI purchase-window alignment check on Paloma server/ai (citation allow-list) with a ProcurementWindowCheck schema modelled on CF SignalAnalysis (stance, looksLikeGoodEntry, alignsWithFundamentals, risks, confidence, sourced drivers). Wire it into the ported decision.ts assembleDecision as the AiLens.
- Keep all simulated SMC requirements, volumes and scenario forecasts in a separate modeled-artifact table, always chip-labelled 'Modeled' and never written into price or fundamental stores (CF no-synthetic-data rule plus Paloma design rule).
- Reuse the md2pdf.ts and generate-guide.ts content-model pattern (Playwright is already in Paloma) for the CFO pack and the per-feature user guide. Add the docx dependency only if a Word export is required.
- Use Paloma's ML stack (XGBoost/logit nested selection, GPU, adjusted alpha) rather than CF's sklearn pipeline. From CF take only the engine-feature export idea, the resumable checkpoints and the 7-day auto-retrain rule. Add new demand-forecast and quantile price models.
- Treat the CF IB broker as reference-only for the demo. If a hedge-ticket workflow is built later, copy its safety patterns: paper/live assertion, confirm literal, idempotency journal, single-flight lock, and no auto-confirm of broker replies.

### Gaps
- Did not recompute the OOS, ML-gate or QT-ablation numbers; they are quoted from FableMasterTodo.md (2026-07-04).
- Could not verify that the Databento API key is still valid or entitled (no network calls made, read-only), so the cost of the catch-up from 2026-07-30 is unverified.
- Did not read FableMasterPlan.md (1,216 lines) or README.md (757 lines) in full; skimmed via MasterPlanV2, MasterTodoV2, FableMasterTodo and CLAUDE.md.
- The Paloma port comparison is basename plus LOC matching with a few spot checks; I did not diff file contents line by line, so small behavioural divergences in ported files are possible (e.g. Paloma walkForward.ts is 134 LOC vs CF 112, regimes.ts 226 vs 174, so they were extended).
- Did not open every app/ page or component; listed them by name and LOC only.
- Did not verify whether the COT_MARKETS substrings (e.g. 'WHEAT-SRW', 'SUGAR NO. 11') match live CFTC market names; CF itself marks them as needing live verification.
- Did not verify the FAS ESR commodity codes for corn, wheat and soybean meal; CF marks them unconfirmed.
- Whether WASDE endpoints work today is unknown (failed in the 2026-07 run).
- No license file in CF; I assumed same-author private reuse is fine.
- Did not inspect the CF tests/e2e folder or the clientportal.gw contents.

---

## web:hedging-practice — Commodity procurement and price-risk management best practice for a large food, beverage and feed group (SMC comparables): a policy and KPI framework you can encode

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

### Key numbers
- SMFB outstanding wheat/SBM options at year-end: none (2024 and 2023) [high] https://www.smfb.com.ph/files/reports/SMFB2024AnnualReport.pdf
- SMC currency forwards notional outstanding: 1531 US$ million [high] https://www.sanmiguel.com.ph/storage/files/reports/SMC-SEC-FORM-17-Q%20(3rd%20Quarter%202025)%20(11.14.2025)-FINAL.pdf
- SMC currency options notional outstanding: 311 US$ million [high] SMC 17-Q 3Q2025
- SMC designated hedge ratio: 1:1 (cumulative dollar-offset + hypothetical derivative test) [high] SMC 17-Q 3Q2025
- SMFB inventories (materials and supplies): 47.6 bn total (33.6 bn materials) PHP [high] SMFB AR2024 Note 9
- SMFB days of inventory (derived): ~109 total; ~77 materials days [medium] Derived from SMFB AR2024 (inventory / cost of inventories used 158.8bn x 365)
- ADM hedged % of anticipated corn purchases (future 12m): 3-30 % (historical 12-33%) [high] https://www.sec.gov/Archives/edgar/data/7084/000000708424000054/R53.htm
- Inghams forward cover on feed ingredients: 3-9 months [medium] https://www.graincentral.com/news/inghams-earnings-volume-drop-in-tough-fy25/
- PH corn tariff in-quota / out-quota: 5% / 15% (EO 62, to 2028) [high] USDA GAIN RP2025-0017
- PH corn MAV: 500,000 t (from 216,940-220,000 t) [medium] https://www.gmanetwork.com/news/money/economy/1007367/marcos-raises-corn-import-quota-to-500-000-mt-amid-farmer-concerns/story/
- PH feed wheat / milling wheat tariff: 7% / 0% [high] USDA GAIN RP2025-0017
- Imported feed wheat premium over imported corn: 12.22-48.41 US$/t [high] USDA GAIN RP2025-0017
- Feed wheat ME relative to corn: 94.8% poultry; 97.4% swine [medium] USDA GAIN RP2025-0017 (industry contacts)
- PH wheat import origin shares: Australia 44%, US 43%, Canada 9% [high] USDA GAIN RP2025-0017
- White sugar premium (#5-#11): ~95-120 US$/t (refiner break-even 105-115) [medium] https://www.czapp.com/analyst-insights/sugar-futures-and-market-data-8th-december-2025/
- US Gulf-Japan grain freight: 50.83 (2025 avg); ~76 (late Sep 2026) US$/t [medium] USDA AMS GTR via https://www.agmanager.info/sites/default/files/pdf/Allen_Transportation_03-30-26.pdf
- BSP corporate trade-document threshold for FX derivatives: 1.0 US$ million per underlying [high] https://www.bsp.gov.ph/Lists/Download%20Section/Attachments/152/faqfxregcoveringfxderivatives.pdf
- Cebu Pacific fuel hedging losses: ~2.3bn (2014); 2.93bn (2015) PHP [medium] https://business.inquirer.net/?p=209034
- Kraft/Mondelez CFTC wheat settlement: 16 US$ million [high] https://www.cfodive.com/news/kraft-heinz-blasts-commissioners-comments-after-16m-settlement/561217/
- Pilgrim's feed purchases / 10% sensitivity: 3,357 / 335.7 US$ million [medium] https://www.sec.gov/Archives/edgar/data/802481/000080248126000011/ppc-20251228.htm
- AB InBev corn / wheat hedge notional: 203 / 47 US$ million [medium] https://www.sec.gov/Archives/edgar/data/1668717/000119312525052976/d899194d20f.htm

### Recommendations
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

### Gaps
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

---

## estimate:est-bottomup (estimate)

BOTTOM-UP, labelled 'Modeled' (an estimate for the CFO demo, not SMC disclosure). For each business unit: (1) take a disclosed physical anchor (brewery capacity x utilisation; Ginebra cases; ANH feed revenue plus broiler slaughter numbers; flour mill tpd plus the BOI base flour volume); (2) multiply by technical coefficients (FCR, feed inclusion, flour extraction, ABV, molasses-to-ethanol yield); (3) calibrate against hard national ceilings from UN Comtrade/WITS 2023-24 import tonnage (malt, hops, SBM, corn, ethanol, SMP) and USDA FAS GAIN Manila supply/use balances. National ceilings x an ass

- Yellow corn (feed + brewing grits): 940,000 (Modeled) (600,000–1,350,000) [low]
- Feed wheat: 600,000 (Modeled) (300,000–900,000) [low]
- Soybean meal: 560,000 (Modeled) (420,000–750,000) [medium]
- Milling wheat (San Miguel Mills, Mabini + Tabangao, Batangas): 780,000 (Modeled) (620,000–950,000) [medium]
- Barley malt (brewing, SMB Philippines): 98,000 (Modeled) (85,000–113,000) [medium]
- Brewing adjuncts total (memo: corn grits, tapioca/starch, rice, sugar/syrup): 97,000 (Modeled) (80,000–113,000) [low]
- Hops (pellets + extract): 355 (320 pellets + 34 extract) (Modeled) (300–390) [medium]
- Sugar (domestic raw/refined; beer adjunct, spirits, dairy/ice cream, meats, NAB): 55,000 (Modeled) (35,000–85,000) [low]
- Molasses / ethanol (Ginebra San Miguel spirits): Molasses about 285,000 t (domestic, distilled at DBI Bago) PLUS imported fine alcohol about 70 million LITRES (about 55,000 t) (Modeled) (Molasses 80,000 t + 50M L alcohol–Molasses 540,000 t + 98M L alcohol) [low]
- Palm oil (RBD olein/stearin; margarine, frying, processed foods): 25,000 (Modeled) (12,000–45,000) [low]
- Rice (brewing adjunct): 15,000 (Modeled) (8,000–30,000) [low]
- Coffee beans: 500 (Modeled; direct green-bean buying is near zero) (0–2,000) [low]
- Milk powder (SMP/WMP) and anhydrous milk fat: 12,000 (Modeled) (6,000–25,000) [low]

---

## web:ph-market — Philippine import and procurement landscape for SMC food commodities (corn, wheat, SBM, malt and hops, sugar and molasses, plus palm oil, rice, coffee and milk powder): volumes, prices, tariffs, logistics, seasonality, quality rules, suppliers, FX and a landed-cost template (as of 2026-11-08)

- I took the main numbers straight from USDA FAS GAIN PDFs: Grain & Feed Annual RP2026-0007 (30 Mar 2026), Grain & Feed Update RP2026-0030 (23 Sep 2026), Oilseeds Annual RP2025-0022 (8 Apr 2025), Sugar Annual RP2026-0013 (29 Apr 2026), Poultry Annual RP2026-0029 (17 Sep 2026) and DC14 report RP2026-0003 (5 Feb 2026), plus the USDA AMS Grain Transportation Report of 15 Oct 2026.
- **Corn.** FAS Post put imports at 1.59 MMT in MY24/25, 2.77 MMT in MY25/26 (up 74%) and forecasts 2.90 MMT in MY26/27. Production falls to 8.05 MMT under a moderate-to-strong El Nino. Feed use is 6.57 MMT. Ending stocks are only about 12 days of use.
- **Corn quota and tariff.** EO 129 (26 Oct 2026) raised the 2026 corn quota (MAV) from about 220,000 t to 500,000 t because of a projected yellow-corn deficit of 1.422 MMT for March–December 2026. Duty under EO 62 is 5% in-quota and 15% out-of-quota until 31 Dec 2028, then reverts to 35%/50% from 1 Jan 2029.
- **Wheat.** Imports were 6.35 MMT in MY24/25, 7.73 MMT in MY25/26 and are forecast at 7.10 MMT in MY26/27. Feed wheat was 53% of MY25/26 imports (4.09 MMT, 99% Australian). Milling wheat was 3.45 MMT, 77% US.
- **Wheat tariff and substitution.** Milling wheat pays 0% and feed wheat 7% to 2028. The feed-wheat vs corn spread swung from USD -82 to +20/t within one marketing year. That spread is the single most valuable switching signal for a feed buyer.
- **Soybean meal.** Calendar-year imports were 3.32 MMT (2022), 2.87 MMT (2023) and 3.16 MMT (2024): US 83%, Argentina 15%. Tariff on HS 2304 is 0% to 2028. The USDA October 2026 circular lifts the MY26/27 import forecast to 3.85 MMT. BAI wholesale US SBM was PHP 30.25/kg on 8 May 2026, up 16.8% year on year.
- **Sugar.** Raw production is 1.95 MMT in MY25/26 and 1.93 MMT (FAS) in MY26/27; SRA projects only 1.662 MMT for CY2026-27, the lowest in over 20 years. Refined imports are allowed only through SRA Sugar Orders: ASEAN 5%, non-ASEAN 50% in-quota / 65% out-of-quota, plus a PHP 3/LKg (50 kg bag) SRA clearance fee.
- **Molasses (key for Ginebra).** Molasses imports were frozen until March 2026. Since then Molasses Order 2 allows imports only at a 3:1 ratio of local purchases to imports. Potable-alcohol producers may use imported molasses; fuel ethanol may not.
- **Malt and hops.** There is no domestic barley or hops. Malt duty is 1% MFN and 0% for ASEAN/AANZFTA (Australia). Malt imports were about USD 44M in 2021, mostly Australia and China. Historical volume averaged roughly 80 kt/yr (2009-19, peak about 150 kt in 2018). I could not get current tonnage.
- **Freight.** In Sep–Oct 2026, US Gulf to Japan was USD 76.25/t and PNW to Japan USD 37.50/t. Brazil to Thailand was USD 54.50, River Plate to Indonesia USD 56.90 and Vancouver to Vietnam USD 37.00. Sep-2026 Gulf rates were 34% above a year earlier. No public Philippines-specific route assessment exists; Japan/China/Indonesia rates are the proxies.
- **FX shock.** The peso hit a record 64.17 per USD on 27 Oct 2026, against a low of 56.75 in July 2025. It weakened about 19% against the AUD (the feed-wheat currency). The central bank hiked 50 bp to 5.5% and inflation was 7.2% in September 2026.
- **Seasonality.** Local corn has a dry-season harvest peaking April–May and a wet-season harvest June/Aug–October, when aflatoxin and quality risk peak. Typhoons run June–December. Feed millers carry 2–3 months of raw materials; flour mills carry less than a week of wheat.
- **Import rules.** DA Department Circular 14 (14 Nov 2025) replaces AC 6 (2022). An SPS import clearance (SPSIC) is needed before shipping, filed through InterCommerce; feed and plant products must ship within 60 days, and grounds for suspending clearances are wider. Corn and wheat clearances must state feed vs food use, and importers file quarterly supply/use reports (MC 39, 2020).
- **Landed cost.** Feed ingredients and raw farm goods are generally VAT-exempt (NIRC s.109). Malt, refined sugar and refined palm oil bear 12% VAT. The template below goes from FOB to DDP mill gate (VAT, duty and buyer's costs to the mill included), with component ranges per commodity.

### Key numbers
- PH corn imports MY2025/26 (Post): 2,765 kt [high] USDA GAIN RP2026-0030
- PH corn imports MY2026/27 forecast (Post): 2,900 kt (USDA official 2,400) [high] USDA GAIN RP2026-0030
- PH corn production MY2026/27 forecast: 8,050 kt [high] USDA GAIN RP2026-0030
- PH corn feed use MY2026/27: 6,570 kt [high] USDA GAIN RP2026-0030
- Corn MAV 2026 after EO 129: 500,000 t (from ~216,940-220,000) [high] ThePoultrySite / Context.ph reporting EO 129
- Yellow corn deficit Mar-Dec 2026: 1.422 MMT [medium] Press coverage of EO 129 (Context.ph, Tribune)
- Corn tariff in-quota / out-quota (EO 62): 5% / 15% ad valorem (reverts 35%/50% on 2029-01-01) [high] USDA GAIN RP2026-0007
- PH wheat imports MY2025/26 (Post): 7,730 kt [high] USDA GAIN RP2026-0030
- Feed wheat imports MY2025/26: 4,090 kt (99% Australia) [high] USDA GAIN RP2026-0030
- Milling wheat imports MY2025/26: 3,449 kt (US 77%, Canada 14%, Australia 8%) [high] USDA GAIN RP2026-0030
- Feed wheat minus corn import unit value spread: -82 to +20 USD/t [high] USDA GAIN RP2026-0030
- US milling wheat import unit value Jan-Jul 2026: 246-269 USD/t [high] USDA GAIN RP2026-0030 (TDM)
- Wheat tariff milling / feed: 0% / 7% ad valorem [high] USDA GAIN RP2026-0007
- SBM imports CY2024 (TDM): 3,155,609 t (US 83%, Argentina 15%) [high] USDA GAIN RP2025-0022
- SBM imports MY2026/27 USDA forecast: 3,850 kt (raised from 3,650) [medium] USDA Oilseeds: World Markets and Trade circular (via search snippet)
- BAI wholesale US SBM price: 30.25 PHP/kg (+16.8% y/y from 25.9) [medium] Philstar 2026-05-26 citing BAI
- BAI wholesale yellow corn price: 24.75 PHP/kg (19.75 in Jul-2025) [medium] baboyph.com mirror of BAI weekly series
- PSA corn farmgate (all corn, SA) Q2-2026: 18.50 PHP/kg [medium] PSA corn production and farmgate price release (via search snippet)
- Raw sugar production MY2025/26 (Post): 1,950 kt [high] USDA GAIN RP2026-0013
- SRA raw sugar projection CY2026-27: 1.662 MMT [medium] BusinessMirror / Manila Times citing SRA
- Refined sugar imports MY2026/27 forecast: 300 (321 raw value) kt [high] USDA GAIN RP2026-0013
- Sugar tariff ASEAN / non-ASEAN: 5% / 50% in-quota, 65% out ad valorem [high] USDA GAIN RP2026-0013
- Malt tariff MFN / ASEAN-FTA: 1% / 0% ad valorem [medium] USDA GAIN RP2022-0060
- Malt import value 2021: 44 USD million [high] USDA GAIN RP2022-0060
- Historical malt import volume avg 2009-19: ~80 kt/yr (60-150) [medium] AEGIC study via ResearchGate
- Freight US Gulf to Japan (Panamax proxy for PH): 76.25 USD/t [high] USDA AMS GTR 2026-10-15 / USGC
- Freight PNW to Japan: 37.50 USD/t [high] USDA AMS GTR 2026-10-15
- Freight River Plate to Indonesia (proxy Arg to PH): 56.90 USD/t [high] USDA AMS GTR 2026-10-15
- Freight Brazil to Thailand (proxy Brazil to PH): 54.50 USD/t [high] USDA AMS GTR 2026-10-15
- USD/PHP record close: 64.17 PHP per USD [high] Rappler
- USD/PHP Jul-2025 low: 56.75 PHP per USD [high] USDA GAIN RP2026-0030 (BSP)
- PHP/AUD depreciation Jul-2025 to May-2026: 18.9 % [high] USDA GAIN RP2026-0030
- Rice imports MY2026/27 forecast: 5,200 kt milled [high] USDA GAIN RP2026-0030
- Palm oil imports 2026 forecast: 1,100 kt [medium] USDA GAIN RP2025-0022
- SMP imports 2026 forecast: 175 kt [medium] GAIN Dairy Annual via Dairy Global
- Coffee imports MY2025/26: 378 kt [medium] USDA via Manila Bulletin/BusinessWorld
- Commercial feed tonnage 2023: ~12.2 MMT [medium] USDA GAIN RP2025-0022 (industry interviews)
- Corn ending stocks MY2026/27 (days of use): 364 kt (~12 days) kt [high] USDA GAIN RP2026-0030

### Recommendations
- Use the FAS Post PSD numbers above as the seed 'national balance' layer. Store USDA official and Post as separate vintages so the error-tracking module can score USDA vs Post revisions (corn MY25/26 imports went from 1.95 to 2.25 to 2.765 MMT in six months).
- Build a feed-wheat vs corn landed-spread monitor in PHP/t, after duty (7% vs 5%/15%) and FX (AUD vs USD), with an energy/protein-adjusted switch threshold. GAIN shows it flipped about five times in MY25/26 and drives several hundred kt of reallocation.
- Model corn duty as a function of quota status (MAV licence holder 5% vs out-quota 15%), origin (ASEAN rate to verify) and date (EO 62 sunset 31-Dec-2028, after which 35%/50% applies). Add an EO 129 MAV-Plus event flag and alerts for MAV guideline issuance.
- Express every price on one basis (PHP/t DDP mill) using the landed-cost template. Convert futures to USD/t with exact constants (corn 0.393679, wheat/soy 0.367437, SBM x1.10231, sugar x22.0462). Show FOB, CFR, CIF, duty, VAT, port, inland and finance as a waterfall with a 'Modeled' chip on estimated components.
- Treat FX as a first-class risk factor. The peso moved 56.75 to 64.17 in 15 months and fell 19% vs the AUD, so feed-wheat cost moved more on FX than on futures. Add a USD/PHP and AUD/PHP hedge-ratio panel next to commodity coverage.
- Encode a seasonality calendar: local corn dry-season harvest peak Apr-May, wet-season Jun-Oct with aflatoxin risk, typhoons Jun-Dec, sugar milling Oct-May. Add an El Nino 2026-27 risk overlay to push forward-cover recommendations for Q1-Q2 2027.
- For sugar and molasses (Ginebra), add a regulatory-allocation tracker: SRA Sugar Orders, Molasses Order 3:1 ratio, the PHP 3/LKg clearance fee and millsite price series. Import feasibility is policy-gated, not just price-gated.
- Freight: ingest the USDA AMS GTR weekly ocean table (free) and use Japan/China/Indonesia/Thailand routes as PH proxies with a calibrated differential. Flag Australia-PH and Black Sea-PH as estimate-only until broker quotes or Baltic route data are licensed.
- Ask SMC in the interview for: annual tonnage by commodity and BU; current port mix (Subic/Batangas/Mindanao); vessel and parcel sizes; MAV licence use; malt supplier contracts and pricing basis; hedge policy and authority limits. These are the largest gaps in public data.
- Before the CFO demo, verify the open legal points with a customs broker or tax adviser: ATIGA corn and palm oil rates, VAT treatment of malt, refined sugar, milk powder and coffee, the current aflatoxin ML in PNS/BAFS 194:2022, and the DC 14 SPSIC suspension grounds.

### Gaps
- The web search budget ran out partway through. No further searches were possible, so several items below stayed unverified.
- Could not retrieve the April 2026 GAIN Oilseeds and Products Annual. SBM MY2025/26-2026/27 Post tables come from the April 2025 annual plus a USDA October 2026 circular snippet (3.85 MMT). The PSD marketing-year labelling for SBM (Jan start) is ambiguous.
- No public Philippines-specific ocean freight assessment found. Gulf/PNW/ECSA-to-PH rates are proxies from Japan/China/Thailand/Indonesia routes. Australia-PH and Black Sea-PH figures are low-confidence estimates.
- No current (2024-2026) malt import tonnage found; only 2021 value (USD 44M) and 2009-19 volumes. The SMB malt demand estimate (120-250 kt) is low confidence and conflicts with historical import tonnage. Hops are probably bought as extract (unverified).
- PSA yellow-corn-specific national farmgate price for 2026 not retrieved; only the all-corn seasonally adjusted figure (PHP 18.50/kg Q2-2026) and a regional figure. BAI series came via a third-party mirror.
- SRA millsite prices for CY2025-26 read from a garbled extraction (about PHP 2,200-2,400/LKg). No Sugar Order No. 1 for CY2026-27 found.
- ATIGA (ASEAN) preferential rates for corn and palm oil not verified. Tariff and VAT status of coffee and milk powder not verified.
- VAT exemption scope is cited from NIRC s.109 knowledge plus secondary sources; the BIR raw-sugar interpretation has shifted. Malt and refined sugar VAT treatment is medium confidence.
- Aflatoxin limit: 50 ppb for feed corn (BAI AO 12) is from a garbled USDA summary. The PNS/BAFS 194:2022 table values were not extracted.
- Port costs (wharfage, arrastre, stevedoring), demurrage rates, discharge rates, inland trucking and storage tariffs are estimates; no current PPA/SBMA tariff schedule was retrieved. Mabini terminal not verified.
- Trader and maltster names (Cargill, Bunge, ADM, LDC, COFCO, Viterra/Bunge, Boortmalt, Malteurop, United Malt, Wilmar, Interflour) come from industry knowledge, not verified PH-specific sources. Corporate events (Bunge-Viterra 2025, United Malt-InVivo 2023) are stated from memory.
- The latest GAIN Coffee Annual (MY2026/27) and the full Dairy Annual tables were not retrieved.
- Official BSP daily series not pulled; FX points come from GAIN (citing BSP), Rappler and Trading Economics. FRED coverage of PHP is unverified.

---

## estimate:est-topdown (estimate)

TOP-DOWN ESTIMATE. Every figure here is Modeled for a CFO demo and must carry the 'Modeled' chip. None of it is SMC-confirmed data.

1) NATIONAL BASE (USDA FAS Manila PSD, Grain & Feed Annual RP2026-0007, 2026-03-30; Oilseeds Annual RP2025-0022, 2025-04-08), forecast year MY2026/27:
- Corn: production 8.28 Mt, imports 2.0 Mt, feed and residual use 5.80 Mt, food/seed/industrial (FSI) 4.45 Mt.
- Wheat: imports 7.0 Mt, feed and residual 3.15 Mt, FSI (milling) 3.90 Mt. In MY24/25 milling imports were 3.28 Mt and feed wheat 2.84 Mt.
- Soybean meal (SBM): consumption 3.40 Mt and imports 3.35 Mt (MY2

- Yellow corn (feed; mostly domestic, part imported): 1,180,000 (850,000–1,550,000) [low]
- Feed wheat: 620,000 (350,000–950,000) [low]
- Soybean meal (SBM): 710,000 (570,000–900,000) [medium]
- Milling wheat (San Miguel Mills flour): 850,000 (600,000–1,100,000) [low]
- Barley malt (San Miguel Brewery, Philippines): 160,000 (100,000–230,000) [low]
- Sugar (domestic refined/raw; beer adjunct, dairy, ice cream, coffee mixes, processed meats): 70,000 (40,000–120,000) [low]
- Hops (pellets/CO2 extract, pellet-equivalent): 300 (120–650) [low]
- Palm oil (refined olein/stearin; spreads/margarine, cooking oil, frying, creamer, pet food): 45,000 (25,000–75,000) [low]
- Rice (milled/broken; ready meals, possible brewing adjunct): 15,000 (3,000–40,000) [low]
- Coffee (green-bean equivalent; bought as soluble and/or green robusta): 5,000 (2,000–9,000) [low]
- Milk powders & dairy solids (SMP/WMP/fat-filled, whey, AMF/butter): 28,000 (15,000–45,000) [low]
- Molasses (for GSMI's Distileria Bago distillery): 230,000 (100,000–400,000) [low]
- Ethyl alcohol purchased (GSMI, absolute-alcohol basis): 58,000 (35,000–85,000) [low]

---

## estimate:est-financial (estimate)

ANGLE: financial statements (SMFB and SMC SEC filings) plus physical and trade anchors, converted to tonnes using landed prices. Every result is an ESTIMATE for the demo and must carry the "Modeled" chip. No row is high confidence.

STEP 1 - Peso spend pools taken directly from the filings (SMFB SEC 17-A FY2025, Note 9 Inventories plus the segment note):
- "Cost of inventories used" recognized in cost of sales: P162,354m in 2025, P158,845m in 2024 and P158,027m in 2023.
- 2025 split by segment: Food P129,615m, Beer+NAB P15,040m, Spirits P17,710m.
- 2024 split by segment: Food P125,049m, Beer P

- Yellow corn (feed + brewing grits): 1,500,000 (1,000,000–2,000,000) [medium]
- Soybean meal: 710,000 (480,000–980,000) [medium]
- Feed wheat: 370,000 (120,000–780,000) [low]
- Milling wheat (San Miguel Mills): 520,000 (420,000–650,000) [medium]
- Barley malt: 118,000 (of which ~100,000 imported into PH) (95,000–150,000) [medium]
- Sugar (refined/raw; beer adjunct, spirits sweeteners, coffee mix, ice cream, NAB, meats): 60,000 (35,000–100,000) [low]
- Molasses (plus purchased ethanol) for GSMI: 257,000 t molasses + ~67m L purchased 96% ethanol (120,000–400,000) [low]
- Coffee (bought as coffee mix; beans only embedded): 25,000 t coffee mix (~8,000 t green-bean equivalent) (15,000–35,000) [low]
- Milk powder (SMP/WMP) and anhydrous milk fat: 15,000 (8,000–25,000) [low]
- Palm oil / palm kernel oil (margarine, creamer, frying, ice cream fat): 25,000 (12,000–45,000) [low]
- Rice (brewing adjunct, broken rice): 20,000 (8,000–40,000) [low]
- Hops (pellets/extract): 900 (400–1,600) [low]

---

## web:smc-profile — San Miguel Corporation / SMFB as a buyer of agricultural commodities: profile for the CFO pitch (as of 8 Nov 2026)

SMFB (88.76% owned by SMC) made ₱419.1bn revenue and ₱46.3bn net income in FY2025. It runs three procurement-heavy segments. Beer is San Miguel Brewery (SMB): 7 PH breweries, about 24M hL/yr capacity, about 70% utilisation, plus 5 overseas breweries with about 4.6M hL. Spirits is Ginebra San Miguel (GSMI): a record 51M cases in 2025. Food (₱196.3bn) covers B-MEG feeds, Magnolia poultry/dairy, Monterey, Purefoods and San Miguel Mills flour.
- **Inputs and suppliers.** The FY2025 17-A names wheat, malted barley, adjuncts and molasses as the crop exposures. It names soybean meal (SBM) and wheat as the hedged commodities. Annex E lists the suppliers: ADM, Bunge, LDC, Viterra, CHS, CJ, Agrocorp and Toyota Tsusho (SBM/wheat/corn); Boortmalt, Malteurop and GDH (malt); Fonterra (milk powder); Wilmar (oils and sugar); Raizen, ED&F Man and United Molasses (alcohol and molasses).
- **Cost structure.** Inventories used were ₱162.4bn, about 54% of the ₱298.7bn cost of sales (COGS) and about 83% of COGS excluding excise. Materials and supplies (₱29.4bn) cover about 66 days of materials used. 60% of procurement spend is local, so about 40% is imported (2025 Sustainability Report).
- **Hedging is thin and mostly not hedge-accounted.** They use commodity futures, swaps and options for SBM and wheat. Zero bought or sold options were outstanding at YE2024 and YE2025. The 1H-2026 17-Q says derivatives are executed "through SMC". Embedded FX forwards grew from US$78M at YE2025 to US$138M at June 2026, with fair value of -₱369M and a 1H-2026 mark-to-market loss of ₱315M. None of it is designated under PFRS 9 hedge accounting.
- **No commodity sensitivity is disclosed.** The FX sensitivity shown (₱1/US$ = ±₱4M pre-tax, ±₱165M equity) covers only monetary balances. My estimate of the real exposure on imported cost of goods is about ₱1bn+ per ₱1/US$, and that gap is the pitch's main hook. The peso went from ₱58.79 (Dec 2025) to a record ₱64.17 (27 Oct 2026).
- **Procurement is split across divisions.** The 2024 annual report says each of Food, Beer and Spirits has its own Procurement Group. Derivatives run through the parent. The CFO, Monica Ang-Mercado, is also Treasurer and Chief Risk Officer (CRO appointed 2025). SMFB says it "invests in digital procurement platforms and data-driven systems to enhance forecasting accuracy". That is an open door for this platform.
- **2026 is a stress year.** The US-Israel-Iran war drove fuel and freight spikes, Middle East beer exports fell 29%, and imported malt and hops cost more because of FX. The peso hit 31+ record lows. 9M-2026 net income was ₱30.6bn (-9%) on revenue of ₱309.6bn (+2%). Food is still growing: 9M sales ₱151.4bn (+6%) and 1H Animal Nutrition and Health (ANH) revenue +26% on hog repopulation. Feed costs were "favorable" while meat and dairy inputs rose.
- **Market backdrop.** National demand: about 7.0-7.4 MMT wheat imports (US supplies about 82% of milling wheat, Australia about 51% of total), about 2.0 MMT corn imports (Brazil 42% in Jul-Dec 2025), about 3.2-3.4 MMT SBM imports (about 83% US). The swing between feed wheat and corn (feed wheat was US$6.46-19.97/t dearer than corn from Sep-Dec 2025) is exactly the substitution problem the platform should optimise. Tariffs: milling wheat 0%, feed wheat 7%, corn 5%/15% in/out-quota until 2028, reverting to 35%/50% in 2029.
- **People to know.** SMC group CFO is Bryan U. Villanueva (since 1 Feb 2025; Wharton; ex-Standard Chartered). SMFB CFO/Treasurer/CRO is Monica L. Ang-Mercado. SMFB President and CEO is John Paul L. Ang. The COO for Food is Emmanuel B. Macalalag.
- **Volumes are mostly not disclosed.** Market shares for feeds, poultry and flour were not found. All tonnages in this report are labelled estimates (modeled).

### Key numbers
- SMFB consolidated revenue FY2025: 419,060 PHP million [high] SMFB 17-A FY2025 MD&A / 17-C press release 2026-03-10
- SMFB net income FY2025: 46,280 PHP million [high] SMFB 17-A FY2025
- Food segment revenue / operating income / net income FY2025: 196,280 / 17,315 / 11,594 PHP million [high] SMFB 17-A FY2025; SMC FY25 analysts briefing 2026-03-16
- Beer & NAB revenue / net income FY2025: 155,437 / 26,494 PHP million [high] SMFB 17-A FY2025
- Spirits (GSMI) revenue / net income FY2025: 67,354 / 8,677 PHP million [high] SMFB 17-A FY2025
- Cost of inventories used in COGS: 162,354 PHP million [high] SMFB 17-A Note 9/23
- Total cost of sales (incl. excise 103,021): 298,700 PHP million [high] SMFB 17-A Note 23
- Inventories used as share of COGS: 54 (83 ex-excise) % [high] Derived from SMFB 17-A Note 23
- Materials & supplies inventory: 29,447 PHP million [high] SMFB 17-A Note 9
- Materials inventory days (vs materials consumed): 66 days (53 (total inventory vs total COGS) to 81 (vs ex-excise COGS)) [medium] Derived from SMFB 17-A
- Local share of procurement budget: 60 % [high] SMFB 2025 Sustainability Report p.8
- Imported inputs estimate: ~1.1 USD billion/yr (0.9-1.3) [low] Estimate: 40% x PHP162bn / 58.79
- FX sensitivity disclosed (PHP1 change in USD rate): ±4 pre-tax; ±165 equity PHP million [high] SMFB 17-A Note 33
- Embedded currency forwards notional: 138 USD million (78 (YE2025) to 138 (Jun-2026)) [high] SMFB 17-Q 1H2026
- Derivative MTM losses: -315 PHP million [high] SMFB 17-Q 1H2026; 17-A FY2025
- Outstanding wheat/SBM commodity options: 0 contracts [high] SMFB 17-A Note 33
- SMB PH brewing capacity / utilisation: 24 / 70 million hL per year / % [high] SMFB 17-A FY2025 p.8
- SMB estimated beer output: ~16.8 million hL (15-18) [medium] Estimate from capacity x utilisation
- Estimated malt requirement: ~110-160 thousand t/yr [low] Estimate (10-14 kg grist/hL, 60-70% malt)
- GSMI volume: 51 million cases [high] GSMI AR 2025
- Beer market share (9 brands): 92.4 % [medium] smfb.com.ph corporate profile
- SMMI flour sales volume ITH base: 388,447 t [high] SMFB 17-A FY2025 Note on BOI
- Estimated SMFI feed tonnage (commercial + internal): ~1.6-2.4 million t/yr [low] Estimate from ANH revenue ~PHP41bn and integration
- Golden Bay Grain Terminal storage: 150,000 t [medium] Philstar 2013-11-14
- SMFB total materials used: 6,071,397 t [high] SMFB 2025 Sustainability Report p.20
- SMFB 9M2026 revenue / net income: 309.6 / 30.6 PHP billion [high] PSE 17-C 2026-11-04
- ANH (feeds) revenue 1H2026: 25,879 (+26%) PHP million [high] SMFB 17-Q 1H2026
- USD/PHP record low: 64.17 PHP per USD [high] Rappler 2026-10-27
- PH wheat imports: 7.4 (MY25/26) / 7.0F (MY26/27) million t [high] USDA GAIN RP2026-0007
- PH corn imports: 1.95 (MY25/26) / 2.0F (MY26/27) million t [medium] USDA GAIN RP2026-0007
- PH SBM imports: 3.2-3.4 million t [medium] USDA oilseeds circular Dec 2025; Malaya Sep 2025
- Feed wheat premium over corn: 6.46-19.97 USD/t [high] USDA GAIN RP2026-0007
- Tariffs (milling wheat / feed wheat / corn in-out quota): 0% / 7% / 5%-15% ad valorem [high] EO 62 (2024); USDA GAIN
- SMC ownership of SMFB: 88.76 % [high] SMFB 17-A

### Recommendations
- Open the CFO pitch with their own words: SMFB's 2025 Sustainability Report says it 'invests in digital procurement platforms and data-driven systems to enhance forecasting accuracy'. Position the module as that system.
- Make the hook the FX/commodity exposure that is not disclosed. The disclosed FX sensitivity is ±PHP4M pre-tax per PHP1, but the estimated economic exposure is about PHP1bn+ per PHP1 on about US$1.1bn of imports. Show a landed-cost-in-PHP waterfall: futures + basis + freight + tariff + FX.
- Choose the 5 demo commodities from the disclosures: soybean meal and wheat (milling + feed; the hedged commodities), yellow corn (feeds, with the feed wheat vs corn vs cassava swap), barley malt (beer, priced off Euronext/MATIF malting barley + FX), and one of skimmed milk powder (GDT/Fonterra) or molasses/sugar (GSMI). Palm oil (Wilmar) is optional.
- Build the demo around a group-wide control tower. Procurement is split across Food, Beer and Spirits, but derivatives run 'through SMC', so offer a consolidated position, coverage and hedge view with per-division drill-down.
- Add a hedge-policy and PFRS 9 readiness view. All commodity and embedded FX derivatives are currently non-designated with P&L mark-to-market noise (-PHP315M in 1H2026). Include hedge-ratio bands, effectiveness tests and documentation templates.
- Use USDA GAIN Philippines tables (wheat/corn/SBM imports, origin shares, tariff schedules) plus PSA hog/poultry data as the 'Philippine demand context' panel. All of it is public and can be cited.
- Seed the supplier master with the Annex E list (ADM, Bunge, LDC, Viterra, CHS, CJ, Agrocorp, Toyota Tsusho, Boortmalt, Malteurop, GDH, Fonterra, Wilmar, Raizen, ED&F Man, United Molasses) and show supplier-concentration analytics.
- Label every SMC volume in the simulated 12-month forecast as Modeled. Calibrate it to: beer about 16.8M hL, GSMI 51M cases, flour about 0.4-0.45 Mt, feeds about 1.6-2.4 Mt, malt about 110-160 kt, SBM about 0.35-0.5 Mt, corn + feed wheat about 0.9-1.3 Mt. Show ranges, not point values.
- Include a policy-and-event calendar: EO 62 reversion on 2029-01-01, quarterly rice tariff resets, sugar import ban to Dec 2026, ASF vaccine roll-out, Middle East freight shock, BSP rate moves.
- Before the interview, verify with the target or analysts: feed-mill capacities, current Golden Bay Grain Terminal capacity, Lucanin malt terminal status, who leads procurement per division, and whether All Asian Countertrade is an SMC affiliate.

### Gaps
- Market shares for B-MEG feeds, Magnolia chicken, Purefoods processed meats and SMMI flour were not found. The 92.4% beer share is undated.
- No tonnage disclosure for grain or malt purchases was found. All tonnages in the report are estimates with low-to-medium confidence.
- The 17-A gives no commodity price sensitivity (for example, a 10% move). Commodity derivative positions in 2026 are not quantified beyond the embedded FX forwards.
- The SMC parent 17-A for FY2025 could not be fetched (over 10 MB), so group-level procurement and hedging text at SMC was not reviewed.
- The Golden Bay Grain Terminal 150,000 t capacity is a 2013 figure. Feed-mill and flour-mill capacities are not disclosed. Lucanin malt terminal completion is a target (April 2026); commissioning is mentioned in the March 2026 briefing but not confirmed.
- Names of procurement and supply-chain heads were not found. Public priorities or statements from SMC CFO Bryan Villanueva were not found.
- The WebSearch budget ran out mid-task. Avian influenza 2025-26, El Niño/La Niña outlook, ocean freight indices and October 2026 CPI were not researched or verified. 'Inflation 7.8%' appears only as a Context.ph sidebar headline.
- SBM import forecasts conflict across sources (3.2-3.4 Mt for MY25/26; 3.26 vs 3.85 Mt for MY26/27).
- Whether All Asian Countertrade (listed as a supplier to all three segments) is an SMC affiliate was not verified.
- Process note: I created one intermediate text file outside the project, at C:\Users\Ferone\.claude\projects\C--Development-Projects-Paloma\76308754-58c3-4d44-a7ef-28ea99d8f624\tool-results\smfb.txt (pdftotext output of the SMFB 17-A), which broke the read-only instruction. No project files were touched. The PDFs in that folder were saved automatically by WebFetch.

---

## web:forecasting-method — 12-month commodity price and requirements forecasting with full error tracking: benchmarks, methods, metrics, backtest protocol and a CFO forecast scorecard for the SMC procurement module (research as of 2026-11-08)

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

### Key numbers
- Chronos-2 fev-bench probabilistic skill vs Seasonal Naive (SQL): 47.3 % skill (win rate 91.4%) [high] https://arxiv.org/html/2509.26468v5
- Statistical ensemble (SCUM) fev-bench SQL skill: 20.7 % skill (win rate 45.5%) [high] https://arxiv.org/html/2509.26468v5
- TiRex / TimesFM-2.5 / Toto-1.0 / Moirai-2.0 fev-bench SQL skill: 42.6 / 42.2 / 40.8 / 39.3 % skill [high] https://arxiv.org/html/2509.26468v5
- Chronos-2 skill with vs without covariates (42 covariate tasks): 47.0 vs 40.9 % skill [high] https://arxiv.org/html/2509.26468v5
- Grain futures RMSE relative to random walk, ~3-month horizon (corn/soy/wheat), 1990-2012: 0.93 / 0.96 / 0.95 ratio (~0.91-0.97 across reported cells) [medium] https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf
- Out-of-sample ARIMA RMSE relative to random walk, grains: 1.26-1.65 ratio (>1 = worse than no-change) [medium] https://users.ssc.wisc.edu/~mchinn/chinn_coibion_JFM2014.pdf
- WASDE+futures composite RMSE reduction for corn price: 12-16 % [medium] https://agris.fao.org/search/es/records/65df274463b8185d9cab2932 (Hoffman et al. 2015)
- WASDE-676 2026/27 US season-average farm prices corn / wheat / soybeans / SBM: 4.70 $/bu / 6.30 $/bu / 12.00 $/bu / 340 $/short ton [high] https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf
- WASDE U.S. corn production October projection RMSE / 90% CI: 2.7 / 4.6 % [high] https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf
- Philippines corn total consumption MY2026/27 (FAS Manila): 10.92 MMT (10.25 in Mar-2026 report) [high] https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf
- Philippines corn feed & residual MY2025/26 revision: 6.00 -> 6.55 (+9.2%) MMT [high] GAIN RP2026-0030
- Philippines corn imports MY2025/26 revision: 2.25 -> 2.765 (+22.9%) MMT [high] GAIN RP2026-0030
- Philippines wheat imports MY2026/27 / MY2025/26: 7.10 / 7.73 MMT [high] GAIN RP2026-0030
- Feed wheat imports MY2025/26 (99% Australia) / milling wheat (77% US): 4.09 / 3.449 MMT [high] GAIN RP2026-0030
- Philippine hog inventory: 12.70M (Jan 2019) -> 8.79M (Jan 2026) -> 8.93M (Jul 2026) head [high] GAIN RP2026-0007 and RP2026-0030
- Broiler / layer inventory Jul 2026: 79.8M (+16.5% y/y) / 59.0M (+12.3%) birds [high] GAIN RP2026-0030
- Peso depreciation mid-2025 to 2026 peak vs AUD / USD: 18.9 / 8.5 % [high] GAIN RP2026-0030
- Tariffs: milling wheat / feed wheat / corn in-quota / out-quota: 0 / 7 / 5 / 15 % [high] GAIN RP2026-0007 (EO 62, 2024)
- Feed wheat import growth Jul-Dec 2025 y/y (substitution evidence): 37.2 % [high] GAIN RP2026-0007
- Share of statistical forecasts manually adjusted (Fildes & Goodwin): 75 % [high] https://www.sas.com/content/dam/SAS/en_us/doc/whitepaper1/forecast-value-added-analysis-106186.pdf
- Forecasts failing to beat naive (Morlidge, 8 companies, 300k forecasts): 52 % [high] SAS FVA white paper 2015
- Malt per hL beer (generic): 15-17 kg/hL [medium] https://www.beer-brewing.com/beer_brewing/beer_brewing_barley_malts/types_barley_malts.htm
- Wheat flour extraction rate (generic): 72-76 % [medium] https://asbe.org/?p=12568
- SBM inclusion broiler / layer: 25-30 / 20-25 % of diet [medium] https://avinews.com/ph/philippine-soybean-meal-imports-to-rise-3-1-in-2025-26

### Recommendations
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

### Gaps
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

---

## web:oss-reuse — Open-source reuse map for the SMC Commodity Procurement module: forecasting, optimization, quant, data access, procurement data models, reporting, workflow and charts (license-checked and version-checked, 2026-11-08)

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

### Key numbers
- Nixtla statsforecast version: 2.1.1 [high] https://pypi.org/project/statsforecast/
- statsforecast GitHub stars: 4968 stars [high] https://github.com/Nixtla/statsforecast
- Chronos-2 parameters: 119,477,664 params [high] https://huggingface.co/amazon/chronos-2
- TimesFM 2.5 parameters (Apache-2.0): 231,289,280 params [high] https://huggingface.co/google/timesfm-2.5-200m-pytorch
- TimesFM 3.0 parameters (non-commercial weights): 330,710,976 params [high] https://huggingface.co/google/timesfm-3.0-pytorch
- TiRex-2 parameters (HF tag Apache-2.0): 82,501,744 params [high] https://huggingface.co/NX-AI/TiRex-2
- NXAI Community License revenue threshold: 100,000,000 EUR consolidated annual revenue [high] https://raw.githubusercontent.com/NX-AI/tirex/main/LICENSE
- Moirai 2.0 small parameters (CC-BY-NC-4.0): 11,387,208 params [high] https://huggingface.co/Salesforce/moirai-2.0-R-small
- QuantLib Python version: 1.44 [high] https://pypi.org/project/QuantLib/
- highspy version: 1.15.1 [high] https://pypi.org/project/highspy/
- PuLP version (CBC no longer bundled): 4.2.0 [high] https://pypi.org/project/pulp/
- chronos-forecasting version: 2.3.2 [high] https://pypi.org/project/chronos-forecasting/
- neuralforecast version (needs torch>=2.9.1): 3.3.0 [high] https://pypi.org/project/neuralforecast/
- MAPIE version: 1.6.0 [high] https://pypi.org/project/mapie/
- xstate version: 5.33.3 [high] https://registry.npmjs.org/xstate/latest
- frePPLe GitHub stars (Community Edition MIT): 777 stars [high] https://github.com/frePPLe/frepple
- Odoo GitHub stars (LGPL-3): 55623 stars [high] https://github.com/odoo/odoo
- ERPNext GitHub stars (GPL-3): 41057 stars [high] https://github.com/frappe/erpnext
- IMF maize price (FRED PMAIZMTUSDM): 236.92 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PMAIZMTUSDM
- IMF wheat price (FRED PWHEAMTUSDM): 246.85 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PWHEAMTUSDM
- IMF soybean meal price (FRED PSMEAUSDM): 488.27 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PSMEAUSDM
- IMF barley price (FRED PBARLUSDM): 125.11 USD/t [medium] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PBARLUSDM
- IMF sugar price (FRED PSUGAISAUSDM): 17.94 US cents/lb [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PSUGAISAUSDM
- IMF palm oil price (FRED PPOILUSDM): 1133.13 USD/t [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PPOILUSDM
- Deep-sea freight PPI (FRED PCU483111483111): 534.796 index [high] https://fred.stlouisfed.org/graph/fredgraph.csv?id=PCU483111483111
- USD/PHP (Yahoo PHP=X): 63.03 PHP per USD [medium] https://query1.finance.yahoo.com/v8/finance/chart/PHP=X

### Recommendations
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

### Gaps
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

---

## web:data-sources — Free / low-cost data source catalogue for a Philippines-focused grain & food-commodity procurement module (verified 2026-11-08)

Most of the week-1 data stack is free, already partly built in Paloma or CommodityFutures, and was checked live on 2026-11-08. The main findings:

1. CFTC COT (Socrata dataset 72hh-3qpy). I pulled the exact contract codes from the 2026-11-03 report: corn 002602, SRW wheat 001602, HRW (KC) wheat 001612, soybeans 005602, soybean meal 026603, soybean oil 007601, Sugar No.11 080732, plus 12 others. CME palm oil (037021), coffee (083731) and NFDM (052642) are among them. Paloma's server/macro/cot.ts already selects markets by exact code, so these drop straight in.
2. FRED has no bilateral USD/PHP series, daily or monthly. DEXPHUS returns 404; FRED only has annual Penn World Table series and BIS effective-rate indices. Three alternatives:
   - BSP day99 HTML table: the official rate for booking. Nov-2026 month-to-date average is 63.449; there is no download.
   - Frankfurter (ECB reference rate): 63.017 on 2026-11-06.
   - Yahoo PHP=X: history from 2003-12.
3. Monthly prices for barley, rice and palm oil (which have no usable US futures) come from FRED's copy of the IMF series. Verified series run to Sep-2026 (updated Oct-22): PMAIZMTUSDM 236.9, PWHEAMTUSDM 246.9, PSMEAUSDM 488.3, PBARLUSDM 125.1 (suspiciously low), PSUGAISAUSDM 17.94 c/lb, PPOILUSDM 1,133, PRICENPQUSDM 466.5 $/t. The World Bank Pink Sheet monthly XLSX (CC-BY) is the second source; it was updated 2026-11-03 and the next update is 2026-12-02.
4. Ocean freight comes from USDA's agtransport Socrata portal, no PDF scraping needed. Dataset kuwq-7w23 has monthly Gulf→Japan $76/t and PNW→Japan $38/t for Oct-2026. 8uye-ieij is a weekly index of truck, rail, barge, Gulf-vessel and Pacific-vessel costs (updated 2026-11-08). 4v3x-mj86 has daily bunker fuel prices.
5. Databento covers CBOT grains and CME palm oil (CPO) on GLBX.MDP3 from 2010-06-06. It does not list Euronext, Bursa Malaysia, Dalian or Zhengzhou. ICE US softs (IFUS.IMPACT) start only on 2018-12-23 and need a $199/month subscription or $10/GB usage. For week 1, use Yahoo SB=F and KC=F, which go back to 2000.
6. Yahoo continuous futures are reachable and have long history: ZC=F 2000-07-17, ZW=F 2000-07-17, KE=F 2000-09-21, ZS=F 2000-09-15, ZM=F 2000-05-15, ZL=F 2000-03, ZO=F/ZR=F 1999-09-14, SB=F 2000-03-01, KC=F/CC=F/CT=F 2000-01-03, BDRY 2018-03-22. The API is unofficial and comes with no redistribution licence.
7. Weather (ENSO): a very strong El Niño is under way. NOAA's ONI for Aug-Oct 2026 is +2.46; CPC now uses the relative index RONI, which is +1.97. CPC issued an El Niño Advisory on 2026-10-08, and PAGASA reported a "Very Strong El Niño" on 2026-11-04. This is the single most important input for the requirements forecast and for Philippine corn and sugar output.
8. Philippine domestic data: the PSA OpenSTAT PxWeb API works without a key. Usable tables include yellow corn farmgate prices (0032M4AFN01.px, 2010-2026), rice and corn stocks (0032E4ECNV0.px, 1980-2026), palay and corn production (0012E4EVCP0.px, 1987-2026) and cereal wholesale prices (0052M4AWB01.px).
9. USDA FAS: the Open Data API (PSD, ESR and GATS trade data) uses a free key sent in an API_KEY header; endpoint paths were confirmed from the Swagger spec. GAIN report PDFs download directly through apps.fas.usda.gov/newgainapi (the Sept-2026 Philippines Grain & Feed Update RP2026-0030 came through, 23 pages).
10. Barley/malt, EU malting barley, Australian barley cash, molasses and hops have no free machine-readable price feed. These need proxies or a paid Platts/Argus/AgriCensus subscription, and should be shown as a "Modeled" or empty state in week 1.

### Key numbers
- CFTC code Corn (CBOT): 002602 [high] https://publicreporting.cftc.gov/resource/72hh-3qpy.json (report 2026-11-03)
- CFTC code Wheat SRW (CBOT): 001602 [high] CFTC Socrata 72hh-3qpy
- CFTC code Wheat HRW / KC (CBOT): 001612 [high] CFTC Socrata 72hh-3qpy
- CFTC code Soybeans: 005602 [high] CFTC Socrata 72hh-3qpy
- CFTC code Soybean Meal: 026603 [high] CFTC Socrata 72hh-3qpy
- CFTC code Soybean Oil: 007601 [high] CFTC Socrata 72hh-3qpy
- CFTC code Sugar No.11 (ICE US): 080732 [high] CFTC Socrata 72hh-3qpy
- CFTC code CME USD Malaysian Crude Palm Oil: 037021 [high] CFTC Socrata 72hh-3qpy
- CFTC code Coffee C: 083731 [high] CFTC Socrata 72hh-3qpy
- CFTC code Non Fat Dry Milk: 052642 [high] CFTC Socrata 72hh-3qpy
- Gulf to Japan bulk grain ocean freight: 76 USD/t [high] https://agtransport.usda.gov/resource/kuwq-7w23.json
- PNW to Japan bulk grain ocean freight: 38 USD/t [high] https://agtransport.usda.gov/resource/kuwq-7w23.json
- USD/PHP BSP monthly average (Nov-2026 MTD): 63.449 PHP per USD [high] https://www.bsp.gov.ph/statistics/external/day99_data.aspx
- USD/PHP ECB reference (Frankfurter): 63.017 PHP per USD [high] https://api.frankfurter.dev/v1/latest?from=USD&to=PHP
- NOAA ONI ASO 2026: +2.46 degC anomaly [high] https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt
- NOAA RONI ASO 2026: +1.97 degC relative anomaly [high] https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt
- Databento GLBX.MDP3 history start: 2010-06-06 [high] https://databento.com/catalog/cme/GLBX.MDP3/futures/ZC
- Databento IFUS.IMPACT history start: 2018-12-23 [high] https://databento.com/blog/introducing-ice-futures-us
- Databento new-account free credit: 125 USD (expires 6 months) [high] https://databento.com/pricing
- Databento Standard plan: 199 USD/month [high] https://databento.com/pricing
- Databento IFUS usage-based rate: 10 USD/GB [medium] https://databento.com/blog/introducing-ice-futures-us
- Databento daily incremental ohlcv-1d pull cost (CF experience): ~0.001 USD/day [medium] C:\Development Projects\CommodityFutures\DATA_SOURCES.md
- Yahoo ZC=F first trade date: 2000-07-17 [high] https://query1.finance.yahoo.com/v8/finance/chart/ZC=F
- Yahoo PHP=X first date: 2003-12-01 [high] https://query1.finance.yahoo.com/v8/finance/chart/PHP=X
- Yahoo BDRY first trade date: 2018-03-22 [high] https://query1.finance.yahoo.com/v8/finance/chart/BDRY
- IMF corn price (PMAIZMTUSDM): 236.92 USD/t [high] https://fred.stlouisfed.org/series/PMAIZMTUSDM
- IMF wheat price (PWHEAMTUSDM): 246.85 USD/t [high] https://fred.stlouisfed.org/series/PWHEAMTUSDM
- IMF soybean meal (PSMEAUSDM): 488.27 USD/t [high] https://fred.stlouisfed.org/series/PSMEAUSDM
- IMF barley (PBARLUSDM) - suspect level: 125.11 USD/t [low] https://fred.stlouisfed.org/series/PBARLUSDM
- IMF palm oil (PPOILUSDM): 1133.13 USD/t [high] https://fred.stlouisfed.org/series/PPOILUSDM
- FAO Food Price Index: 133.9 points [high] https://www.fao.org/worldfoodsituation/foodpricesindex/en/
- World Bank CMO grain price change forecast: +14% (2026), +9% (2027) [medium] https://millermagazine.com/blog/world-bank-forecasts-sharp-rise-in-grain-prices-through-2027-7100
- World Bank CMO corn forecast: 223 (2026) / 235 (2027) USD/t [medium] press coverage of CMO Oct-2026
- US Gulf ULSD diesel (DDFUELUSGULF): 4.525 USD/gal [high] https://fred.stlouisfed.org/series/DDFUELUSGULF
- NASS QuickStats per-call record limit: 50000 records [high] https://quickstats.nass.usda.gov/api

### Recommendations
- Build the week-1 data layer from the 12 sources in §16. All are free or cost cents, and most plug into existing Paloma adapters (cot.ts, fred.ts, databento ingest, yahoo-finance.service.ts) by adding symbols, codes and series ids rather than new code.
- Add the CFTC codes to the commodity spec table: 002602, 001602, 001612, 005602, 026603, 007601, 080732, 037021, 083731, 052642. Paloma's cot.ts already queries by exact code.
- Extend the Databento GLBX roots to ZC, ZW, KE, ZS, ZM, ZL, ZO, ZR and CPO for 2010→ per-contract bars and open interest, keeping the free get_cost guard. Defer IFUS (sugar, coffee) to P2: history only starts 2018-12-23 and it needs the $199/month plan. Use Yahoo SB=F and KC=F in week 1 with an 'indicative' label.
- Treat FX as BSP-first: scrape day99_data.aspx daily as the booking rate, with Frankfurter (ECB) and Yahoo PHP=X as labelled fallbacks. Do not look for a FRED USD/PHP series; none exists.
- Model landed cost to Manila as FOB (futures + basis) + ocean freight (agtransport kuwq-7w23 Gulf/PNW→Japan, plus a modelled Manila differential with the 'Modeled' chip) + bunker (4v3x-mj86) + tariff + FX (BSP) + port and handling.
- Put El Niño front and centre in the CFO demo. ONI is +2.46 and RONI +1.97 for Aug-Oct 2026, CPC expects strong-to-very-strong through JFM 2027, and PAGASA reports 'Very Strong'. Tie it to Philippine corn, sugar and rice supply cuts (GAIN Sep/Oct-2026) and higher import needs.
- Use the PSA OpenSTAT PxWeb API (no key) for the domestic side: yellow corn farmgate (0032M4AFN01.px, Commodity=3), corn stocks (0032E4ECNV0.px), production (0012E4EVCP0.px), and hog/poultry inventory under 2E/LP as feed-demand drivers in the requirements forecast. Request one year per call.
- Use World Bank CMO and IMF/Pink Sheet series as external consensus and benchmark lines in the Forecast Lab, so every in-house model's error is measured against a public forecast.
- For barley/malt, hops, molasses and EU or Australian barley cash, show an explicit empty or 'Modeled' state in week 1. Budget for a paid feed (S&P Platts, Argus, AgriCensus, or SMC's own supplier quotes) in the 90-day roadmap, and offer to load SMC's historical purchase prices as the best barley series.
- Use the GAIN newgainapi download pattern to build an AI research corpus of Manila Grain & Feed, Sugar, Oilseeds and Livestock reports. Add pdf-parse or pdfjs-dist to the server, since no PDF library is installed in either repo today.
- Fetch usda.gov, fas.usda.gov and ams.usda.gov server-side with a browser User-Agent, as CF usda-wasde.ts does. Cache everything in SQLite with source, as_of and fetched_at so the UI can show provenance and freshness.
- Write docs/procurement/DATA_SOURCES.md mirroring CommodityFutures' DATA_SOURCES.md: per-source auth, cadence, publication-date gating so backtests don't see data early, and the ToS caveats (Yahoo unofficial, NASS notice, CC-BY attribution, Databento redistribution).

### Gaps
- The shared WebSearch budget (200 calls per session) ran out partway through. I did not work around it; remaining checks used WebFetch on known primary URLs only.
- PSD and ESR commodity and country codes are not verified because there was no FAS API key. The codes given (corn 0440000, wheat 0410000, barley 0430000, SBM 0813100, sugar 0612000, palm oil 4243000, milled rice 0422110, Philippines=RP) are commonly cited but medium confidence; confirm via /api/psd/commodities and /api/psd/countries. The 1,000 requests/hour quota is third-party sourced.
- I could not read the figures in GAIN RP2026-0030 (Philippines Grain & Feed Update, Sept-2026). The PDF downloaded but there is no PDF text tool (no pypdf, poppler, pdf-parse or pdfjs). Corn import (~2.3 MMT), production (~8.05-8.10 MMT) and wheat import (~7 MMT) figures come from press coverage only.
- 2026 WASDE release dates were not verified (Nov-2026 likely about the 10th; ERS wheat files next update 2026-11-12). No official WASDE JSON endpoint was found; CSV only.
- MARS/MyMarketNews: the docs pages timed out, and grain cash-bid report slug ids were not identified.
- FAO FPMA API endpoints are not publicly documented and the dashboard is JavaScript-only. AMIS Market Monitor cadence and downloads were not verified (JavaScript-rendered site).
- DA Bantay Presyo and da.gov.ph price monitoring returned ECONNRESET, so formats and coverage are unverified.
- Euronext EBM settlement and EOD access terms and Bursa FCPO free data were not verified (page did not render, or 403). Euronext and Bursa are not on Databento.
- Barley/malt: I found no free machine-readable price source for Australian barley cash (CGX publishes nothing public), EU malting barley FOB Creil, or malt. Platts and Argus are paid. The IMF PBARLUSDM level (125 $/t) looks implausible and its methodology was not checked.
- Whether the World Bank Pink Sheet still quotes barley is unconfirmed (no PDF text extraction). The exact CC-BY version is not stated on the landing page.
- Molasses prices: there is no free PH DOE or SRA molasses price feed; only the SRA bioethanol reference price was found. SRA file formats (view_file links) were not opened.
- IFEU.IMPACT product list (London white sugar, robusta, London cocoa) and history start were not confirmed. Databento's per-GB rate for GLBX ohlcv-1d was not published on the pricing page; the cost estimates are based on CommodityFutures' experience.
- GDT historical data needs the paid GDT Insight subscription; free results pages showed 'information currently unavailable' at fetch time.
- Frankfurter historical range endpoint not tested. BSP has no download or API, only HTML tables to scrape.
- IGC GOI sub-index page URL returned 404; GOI history and the IGC freight index appear to be subscriber-only.
- Yahoo metadata quirks: an SB=F timestamp was mis-converted to 2027, and CT=F is labelled NYM though cotton trades on ICE US. Price levels were taken as returned and not cross-checked against exchange settlements.

---

## reconcile:volumes (reconciliation)

- Yellow corn (feed + ~30 kt brewing grits). Driver: SMF feed 3.0 Mt x 58% grain x 65% corn share: 1,160,000 (800,000–1,650,000), spend 383 (range 232-611). Central landed ~US$330/t blended. Import parity: CBOT Dec26 447.75 c/bu (=$176/t, 30-Oct-2026) + ~$50 US Gulf FOB basis (Pink Sheet Oct-2026 Gulf $226.5 implies it) + ~$55-65 freight to Manila (shock-elevated, Brent ~$125) + 5% in-quota/15% out-quota duty + ~$12 port = $310-345. Domestic: PSA wholesale P24.5-25.5/kg (~$412-428/t) is a trade-channel price; mill-delivered is assumed lower. Estimate at ~59.4 PHP/USD. USD m, benchmark CBOT ZC (front + Mar/May/Jul/Sep/Dec strip) + US Gulf / Brazil Paranagua / Argentina Up-River FOB basis + Panamax/Supramax freight to Manila/Batangas + TRQ duty (5% in-quota, MAV 216,940 t; 15% out-quota to 2028; reverts to 35%/50% on 1-Jan-2029, EO 62) + port. Domestic leg: PSA farmgate/wholesale yellow corn, modeled as import parity minus a discount. [low]
- Feed wheat (B-MEG / internal feed): 610,000 (250,000–950,000), spend 189 (range 73-323). Central ~US$310/t landed: Australian ASW/feed FOB ~$240-255 (estimate) + ~$30-35 freight + 7% duty (EO 62, to 2028) + ~$12 port. Cross-check: corn parity +$6/t (Jul-2026 spread). USD m, benchmark No liquid futures exist for Australian feed wheat; ASX wheat is thin. Model it as corn parity +/- the corn/feed-wheat spread, i.e. delivered-energy-equivalent least-cost switching. Use CBOT ZW (SRW) as the directional hedge proxy, add Euronext EBM for Black Sea origin, then freight from Australia (Kwinana/Newcastle) and the 7% duty. [low]
- Soybean meal (SBM): 680,000 (500,000–900,000), spend 299 (range 200-459). Central ~US$440/t CFR+port: CBOT ZM ~$318-321/short ton (=~$353/t, 30-Oct-2026) + ~$20-30 US Gulf/PNW meal basis + ~$50-60 freight + an assumed ~1% duty (the PH SBM tariff was not verified) + ~$12 port. The top-down $495 was rejected: it stacks freight onto a CIF Rotterdam price. The bottom-up $504 was rejected: it is the 2024 WITS unit value, from a different price vintage. USD m, benchmark CBOT ZM + US Gulf/PNW CFR Manila meal basis (observable, since the Philippines is the #1 market for US SBM) or Argentine Up-River FOB premium + freight. Hedge with ZM futures and options; SMC's policy is reported as up to 20% of requirements via forwards, caps and collars (SMC prospectus, Jul-2026, as cited by the financial angle). [medium]
- Milling wheat (San Miguel Mills, Mabini + Tabangao, Batangas): 700,000 (520,000–950,000), spend 249 (range 166-380). Central ~US$355/t CFR: US HRW/DNS/SW mix (Pink Sheet HRW Gulf $317 in Oct-2026; PNW origin usually) + ~$35-45 freight + 0% duty + ~$10 port. Estimate. USD m, benchmark KC HRW (KE) and MGEX/MIAX HRS spring wheat (MWE) for protein classes, CBOT ZW for SRW/SW, + PNW export FOB basis + freight to Batangas; 0% duty to 2028. Australian APW for noodle flour (cash only). [low]
- Barley malt (San Miguel Brewery, Philippine operations only): 100,000 (85,000–115,000), spend 64 (range 51-81). ~US$640/t CIF (WITS HS110710 2023-24 average unit value $644; 2024 alone $623). USD m, benchmark No liquid futures. Model as Australian malting-barley cash price (GrainCorp/Viterra port bids) + malting margin + freight, with Euronext malting barley (thin) or CBOT ZW / Euronext EBM as a correlation proxy. In practice this is a contract and indexed-pricing line (Boortmalt, Malteurop, COFCO Malt, GDH Supertime), bought in bulk through the Bataan malt terminal (commissioned 2024-25). [medium]
- Sugar (domestic raw/refined: beer adjunct syrup, NAB, GSMI flavoured spirits, ice cream/dairy, processed meats): 60,000 (35,000–100,000), spend 59 (range 32-110). Central ~US$975/t domestic refined: SRA raw millsite ~P2,205-2,400 per 50 kg (=P44-48/kg, ~$740-810/t; Manila Bulletin 24-Jul-2026, context.ph 8-Oct-2026 as cited by the bottom-up angle) + a ~P10-20/kg refined premium. Estimate. USD m, benchmark SRA weekly millsite composite raw price + refined premium (domestic and policy-driven). ICE Sugar No.11 (SB) is shown only as the world reference. The demo should show the domestic-vs-world gap (~$740-810 vs ~$420-460/t) as basis risk that makes futures hedging ineffective. [low]
- Molasses + purchased fine alcohol (Ginebra San Miguel; own distillation at Distileria Bago Inc.): Molasses 255,000 t + purchased alcohol ~70 million L at 96% (~52,000 t). Total pure alcohol requirement ~132 ML AA. (Molasses 100,000 t + ~50 ML alcohol–Molasses 450,000 t + ~98 ML alcohol), spend 98 (range 55-165): molasses ~$43m at ~$170/t ex-mill (estimate) + alcohol ~$55m at ~$0.80/L (WITS 2024 Brazil + Australia unit value $0.81/L) USD m, benchmark No futures for either. Molasses: SRA molasses/millsite prices, statistically linked to the domestic raw-sugar price. Purchased alcohol: Brazil hydrous/anhydrous ethanol (CEPEA/B3) and Platts Asia ethanol assessments + freight; ICE No.11 is a weak correlation proxy. Manage through long-term contracts (GSMI uses them) and molasses storage. [low]
- Palm oil / palm kernel oil (RBD olein/stearin: margarine/spreads, frying, creamer, ice-cream fat, feed fat): 30,000 (12,000–70,000), spend 39 (range 14-98). ~US$1,300/t landed: Pink Sheet Oct-2026 $1,120 + ~$40 freight + 15% duty + ~$15 port. Lower if bought domestically refined from Wilmar. USD m, benchmark Bursa Malaysia FCPO (liquid; MYR-denominated, so it adds MYR FX) + freight + 15% duty. Note: FCPO is not in the CommodityFutures Databento universe (GLBX.MDP3 + IFUS.IMPACT only) and would need a new data feed. [low]
- Milk powders and dairy solids (SMP/WMP, AMF/butter; Magnolia butter, cheese, ice cream, flour mixes): 15,000 (8,000–30,000), spend 50 (range 23-114). ~US$3,300/t blended (SMP 2024 PH import unit value $2,793/t, WITS; AMF ~$6,000+, estimate). 2026 GDT prices not verified. USD m, benchmark Global Dairy Trade (GDT) SMP/WMP/AMF auction indices; SGX-NZX WMP/SMP futures for a hedge overlay. In practice Fonterra term contracts with GDT-indexed pricing. [low]
- Coffee (bought mainly as finished 3-in-1 mixes from the JDE JV; direct green beans are minimal): ~500 t direct green beans (range 0-2,000). Memo: ~25 kt of purchased coffee mix, ~5-8 kt green-bean equivalent embedded. (0–2,000), spend ~3 direct. Memo: ~60 (40-130) of JDE finished-mix purchases, whose robusta exposure passes through. USD m, benchmark ICE Robusta (RC, ICE Europe) as the pass-through index in the JDE supply contract. Note: CommodityFutures only carries ICE US KC (arabica, IFUS.IMPACT), not robusta. [low]
- Rice (broken; brewing adjunct, ready meals): 15,000 (5,000–40,000), spend 9 (range 3-28). ~US$600/t landed: Thai/Viet 5% broken (Pink Sheet Thai 5% $489, Oct-2026) + freight + 15-35% price-indexed tariff (from Jan-2026, EO 105). USD m, benchmark Thai 5% / Vietnam 5% broken FOB (cash assessments). CBOT rough rice (ZR) is a poor proxy and is not recommended. [low]
- Tapioca / cassava starch (beer adjunct; memo line, from the bottom-up angle only): 30,000 (15,000–45,000), spend 15 (range 7-27). ~US$500/t (estimate). USD m, benchmark Thai tapioca starch FOB (TTSA cash quotes); no futures. [low]
- Hops (pellets + CO2 extract): 350 (300–400), spend 3.3 (range 2.6-4.4). Pellets ~US$8,490/t, extract ~$21,700/t (WITS 2024 unit values). USD m, benchmark Fixed-price multi-year forward contracts (BarthHaas/Hopsteiner market reports); no futures. [medium]
- Other feed ingredients (memo: copra meal, rice bran, own wheat pollard, DDGS, fishmeal/MBM, cassava, premix minerals): ~550,000 (400,000–700,000), spend ~165 (range 100-250). ~US$300/t blended (estimate). USD m, benchmark Copra meal: domestic/PCA prices. DDGS: US FOB (cash, linked to ZC). Fishmeal: Peru FOB. Pollard is an internal transfer from San Miguel Mills. [low]

### Recommended demo set
- 1. Yellow corn: the largest volume (~1.16 Mt, ~US$380m modeled). CBOT ZC is liquid and is already an outright in CommodityFutures (lib/universe/registry.ts lines 217-218, with CORN_STOCKS/CORN_WASDE_STOCKS fundamentals). It carries the richest Philippine-specific story: domestic harvest vs import parity, the TRQ (MAV 216,940 t), the 2029 tariff cliff (35%/50%), and the El Nino 2026/27 crop cut. That makes it the flagship for purchase-window and landed-cost analytics.
- 2. Soybean meal: ~0.68 Mt and ~US$300m, the second-largest spend. SMC's parent already hedges SBM for the group (SMFB 17-A FY2024 pp.94, 101), so the module plugs straight into an existing desk. CBOT ZM is liquid, and its spec and contract-roll logic already exist (lib/universe/specs.ts line 109; it is used as a leg of HE.crush, registry.ts line 260). An outright instrument still has to be added. The Philippines is the #1 market for US SBM.
- 3. Wheat complex, shown as two requirement lines (milling ~0.70 Mt for San Miguel Mills, feed ~0.61 Mt for B-MEG) on one futures complex: ~1.3 Mt and ~US$440m combined, the largest complex. SMC already hedges wheat. CBOT ZW is wired (registry.ts lines 219-220); KC HRW (KE) and MGEX spring wheat (MWE) still need adding. The feed-wheat vs corn least-cost switch (+/-$6-20/t spread) is the best showcase of the optimizer.
- 4. Barley malt: ~100 kt and ~US$64m for the beer franchise (San Miguel Brewery). It has no futures, so it shows the platform can handle exchange-less inputs: an Australian malting-barley proxy, an indexed contract, and timing of bulk vessels through the Bataan terminal. A hard national import ceiling (WITS/Comtrade) gives the volume a defensible anchor.
- 5. Sugar, with molasses/fine alcohol as a linked sub-line: ~60 kt sugar + ~255 kt molasses + ~70 ML alcohol, ~US$155m combined. It touches all three SMFB segments (Beer/NAB, GSMI Spirits, Food). ICE SB is already wired on IFUS.IMPACT (registry.ts lines 407-409). The demo point: the domestic SRA price runs ~$750-800/t against world No.11 at ~$420-460/t, so the CFO sees basis risk and why some lines are managed by contract and storage, not hedged.
- 6. (Optional, if time allows) Palm oil: liquid Bursa FCPO futures make it a clean hedge illustration, but volume is small (~30 kt, ~US$39m) and FCPO is not in the current Databento universe. Show it only as a 'next commodity' tile with an explicit empty state for data.

### Disagreements
Approach: reconciled at the driver level (feed tonnage, ration shares, flour basis, beer volume, alcohol split), then derived each line. Spend was recomputed on ONE price convention (Oct/Nov-2026 forward-indicative, landed Manila = futures/FOB + basis + freight + tariff + port, at ~59.4 PHP/USD), not averaged across the three angles' price vintages: Pink Sheet Oct-2026, WITS 2024 unit values, CBOT 30-Oct-2026.

1) Total SMF feed tonnage (2.6 vs 3.1 vs 3.1 Mt): this drives corn, SBM and feed wheat. Chose 3.0 Mt (range 2.4-3.6).
- The bottom-up's 2.5-2.6 Mt zeroed internal hog feed on the strength of the P784M hog-farm impairment. Monterey pork still sells and contract growers still consume B-MEG feed, so ~0.1-0.2 Mt was restored.
- The financial angle's materials-envelope path (3.4-4.3 Mt) probably double counts internal transfers, so it was used only as an upper bound.
- The 3.15 Mt published figure is dated (2020/22).
- Minor: the top-down cites ANH revenue of P39.4bn for 2024, while the 17-A extracts from two angles show P41,445M. The 17-A figure is trusted.

2) Corn/feed-wheat split (60/40, 65/35, 80/20): all three agree combined grain is ~58-59% of the ration. Used the national MY26/27 feed balance of ~65/35 (USDA GAIN RP2026-0007), given that feed wheat is currently priced +$6-20/t over corn. The financial angle's 47% corn / 12% wheat was rejected as inconsistent with national feed-wheat use (~20% of feed). The combined complex (~1.74 Mt) is the firm number.

3) Milling wheat (0.85 / 0.78 / 0.52 Mt): the financial revenue path implies no expansion volume above the 2020 BOI pre-expansion flour floor (388,447 t flour = ~518 kt wheat). It also relies on an unverified flour price and on 'Others' revenue being all flour, so it was down-weighted.
- Capacity facts verified this session: 1,660 tpd (Inquirer, Jul-2014, https://business.inquirer.net/175158/smc-boosts-flour-mills); a +1,200 tpd expansion (just-food, 2017, https://www.just-food.com/news/san-miguel-corp-plans-food-business-investment); Mabini capacity installed 2019 (https://sanmiguelfoods.com/businesses/domestic-operations); all accessed 2026-11-08.
- The 2014 article calls 1,660 tpd 'flour' capacity, but the BOI base fits a wheat basis better. That ambiguity alone moves the central between ~0.7 and ~0.85 Mt. Central 0.70 Mt, low confidence.

4) Malt (160 / 98 / 118 kt): resolved by the hard national import ceiling (WITS 2023 112.9 kt, 2024 103.9 kt; OEC 2022 US$68M) plus no domestic malting (AgFlow).
- The top-down's 11 kg/hL assumption is incompatible with the trade data, so its 160 kt central and 230 kt high were rejected.
- The financial angle's extra 15-21 kt is SMBIL (offshore, out of scope).
- Central 100 kt, with high = the national total.

5) Hops (300 / 355 / 900 t): 900 included SMBIL; used the national-import-based ~350 t.

6) Coffee (5,000 t green vs 500 t vs 25 kt of mix): the 17-A says coffee mixes are imported finished from the JDE JV, so the top-down's direct green-bean buying was rejected.

7) Dairy (28 / 12 / 15 kt): the top-down's COGS-share judgment included the coffee business; used ~15 kt.

8) Palm (45 / 25 / 25 kt): leaned low (30 kt), since SMC is not evidently a bulk cooking-oil seller.

9) SBM landed price ($495 / $504 / $415): the top-down stacked freight onto a CIF Rotterdam price, and the bottom-up used 2024 unit values. Used CBOT-based ~$440.

10) Molasses/alcohol: the total pure-alcohol requirement agrees (~128-135 ML AA); only the own-distill vs buy split differs. Kept 50/50.

11) National statistics that conflict:
- MY26/27 corn crop: 8.28 Mt (Mar-2026 GAIN) vs 8.05 Mt (Sep-2026 GAIN, El Nino).
- Feed corn: 5.80 Mt (MY26/27) vs 6.55 Mt (MY25/26, as cited by the financial angle).
- SBM imports: 3.26 vs 3.85 Mt.
Used the most recent GAIN figures for context. These conflicts change SMC's share, not its modeled tonnage.

12) FX: the angles assumed 57.6-59.5; used ~59.4. Only 58.805 (29-Dec-2025) and 60.748 (31-Mar-2026) are verified.

---

## critic:completeness (critique)

Not ready to sign off as is. The code-side research is strong and specific: the CF reuse inventory, the Paloma shell and pipelines maps, the module-switch design and the forecasting method spec all give file paths, function names and costs. The SMC-facing numbers, which are what a CFO will test first, are weak. Four problems stand out.

1. Volumes conflict across reports. The reconciled table uses roughly 1.5 to 2x the calibration ranges in the smc-profile report: feed 3.0 vs 1.6-2.4 Mt, SBM 0.68 vs 0.35-0.5 Mt, corn plus feed wheat 1.74 vs 0.9-1.3 Mt, flour-implied ~0.52 vs 0.40-0.45 Mt. No disclosed SMC anchor resolves it. The only hard ceilings are national trade totals.
2. Several reconciled-table inputs are stale or contradicted by sibling reports:
   - FX at 59.4 PHP/USD, against 63.0-64.2 today.
   - Corn MAV at 216,940 t; EO 129 raised it to 500 kt on 26-Oct-2026.
   - An assumed 1% SBM duty, where ph-market says 0%.
   - Gulf-Manila freight of $55-65/t, below the $76/t Gulf-Japan proxy.
   - A 'feed wheat dearer' split rationale that ignores Apr-Jun 2026, when feed wheat was $25-82/t cheaper.
3. Management and governance capabilities are designed on paper only:
   - Approvals, maker-checker, delegation-of-authority (DOA) limits, segregation of duties and an audit log are all recommended.
   - Paloma is single-user with one admin PIN.
   - A read-only check found no users, roles, audit or approvals tables in server/db/migrations.
   - No report sizes how multi-role governance can be demoed in that architecture.
4. Week-1 feasibility rests on unverified items:
   - Databento key validity and the 101-day CF data gap.
   - WASDE CSV, which returned 404 in July.
   - Yahoo listed-month grain symbols.
   - The ICE/IFUS entitlement versus a $199/month plan.
   - Python forecasting dependencies: ml/requirements.txt pins scikit-learn 1.6.1 but contains no statsmodels, statsforecast or lightgbm.
   - No report gives a day-by-day build/descope plan with what is cut if a dependency fails.

Also unverified: the SMC-level hedge policy, including the 'up to 20% via forwards/caps/collars (SMC prospectus Jul-2026)' claim, which comes from an angle not included in these digests, and the parent 17-A, which was never read. Several SMC financial directions are internally inconsistent; for example, 1H-2026 net income is cited as -4% beside a headline URL saying 'climb 4%'. Close the 8 gaps below before the master plan fixes demo figures. Show volumes as ranges with the 'Modeled' chip, and lead with the methodology rather than point values.

### Gaps
- Hard anchors for SMC feed, SBM and flour tonnage (volume table is not defensible to a CFO): The reconciled central volumes (feed 3.0 Mt, corn 1.16 Mt, feed wheat 0.61 Mt, SBM 0.68 Mt, milling wheat 0.70 Mt) are 1.5-2x the smc-profile calibration ranges, and every row except malt and SBM is low confidence. The simulated 12-month forecast, the spend (~US$1.2bn summed) and every PHP-at-risk figure scale with these numbers. The CFO knows the real figures, so a 2x error destroys credibility in the first minute.
- Governance and management in a single-user Paloma: how to demo approvals, DOA limits, roles and the audit trail: The user asked explicitly for management capabilities. Three reports recommend maker-checker, a DOA threshold matrix, segregation of duties between desk, risk and treasury, and an immutable decision log. Paloma's only access control is one admin PIN (server/lib/admin.ts). A read-only grep of server/db/migrations found no users, roles, audit or approvals tables. Without a concrete design, the governance part of the demo is vapourware.
- SMC-level hedging and procurement governance: parent 17-A FY2025, 2026 17-Qs, and the unverified 'up to 20%' policy: The pitch's main hook is the gap between the undisclosed commodity/FX exposure and SMC's 'discipline' story. Several key claims are unverified: the 'SMC prospectus, Jul-2026: up to 20% of requirements via forwards, caps and collars' figure, the commodity derivative notionals at SMC level in 2026, whether wheat/SBM futures are hedge-accounted at the parent, and the current FX book (US$1.531bn of forwards was a 3Q2025 figure). The smc-profile also says 1H-2026 net income was -4%, yet cites a BusinessWorld URL whose headline says earnings 'climb 4%'. The CFO will notice a wrong sign on his own numbers.
- Landed-cost parameters to Philippine discharge ports, with current FX and NDF forward points: The landed-cost waterfall in PHP/t is the core CFO view, but most of its components are estimates that disagree. The reconciled table uses 59.4 PHP/USD while the reports show 63.0-64.17. Its Gulf-Manila corn freight ($55-65) is below the Gulf-Japan proxy ($76). The SBM duty is 'assumed 1%' in one report and 0% in another. Port, wharfage, arrastre, demurrage and VAT treatment are 'estimates' everywhere. There is no PHP forward curve, so a budget rate and an FX hedge panel cannot be built.
- Price-series access paths for the non-futures commodities (malt, Australian feed wheat, PH sugar, milk powder): Three of the 5-6 demo commodities (barley malt, feed wheat, domestic sugar) have no liquid futures, and the platform's 'best entry window' logic needs a price history for each. The reports conflict on IMF barley PBARLUSDM: the pipelines report treats it as verified, while data-sources flags $125/t as implausible. The SRA millsite series was read from 'garbled' text. ASX wheat, GDT and SGX dairy, and Euronext malting barley access are all unverified. Without a series, the window ranking for these lines is an empty state, which may be acceptable if it is designed for deliberately.
- Week-1 build feasibility in Paloma: Python deps, UI building blocks, data catch-up, and a descope ladder: The demo must exist in about 5 working days, and no report sizes the UI work or gives a cut list. ml/requirements.txt pins scikit-learn 1.6.1 but has no statsmodels, statsforecast, mlforecast, lightgbm, mapie or chronos (verified by grep), so the forecast leaderboard needs a new environment install. The pipelines report says frontend seasonality page reuse is 'unsized'. The CF cached data is 101 days stale, and Databento key validity is unknown.
- Live data endpoints and release calendar for the demo week (WASDE, Yahoo contract symbols, FAS PSD codes, PSA tables): Several W1 data claims are unverified. The WASDE consolidated CSV URL returned 404 in Jul-2026. The Yahoo listed-month suffixes (.CBT, .NYB) were never tested. FAS PSD and ESR commodity codes are 'commonly cited' only. The PSA OpenSTAT livestock table IDs for hog and poultry inventory, the drivers of the requirements forecast, were not given. The November WASDE likely falls inside the interview week. That is either a live-demo opportunity for the AI 'does this window still hold' check, or a failure point.
- Requirements-forecast drivers: SMC brewing and feed seasonality plus PH-specific technical coefficients: The user wants a 'necessities forecasting' model with error tracking, yet the monthly profiles in the reconciled table are all hand-written 'Modeled' hints. The malt coefficient spans 6-6.5 kg/hL (table) to 15-17 kg/hL (forecasting report). Beer volume is 16.8 mhL (24 x 70%) vs ~19.5 mhL implied by 2.1bn L x 93% (ph-market). There are no PH ration matrices or FCRs. Without public driver series and coefficients, the requirements model cannot be backtested, so its 'error tracking' would be fiction.

### Contradictions
- USD/PHP: the reconciled table converts at an 'estimate ~59.4 PHP/USD', and smc-profile sizes imports at 58.79 (Dec-2025). The current rate is 63.03 (Yahoo PHP=X, 7-Nov), 63.017 (ECB, 6-Nov) or 63.449 (BSP Nov MTD), with a record 64.17 on 27-Oct-2026. PHP spend is understated by ~6-8%.
- Corn MAV: the reconciled-table benchmark says 'MAV 216,940 t'. ph-market and hedging-practice report EO 129 (26-Oct-2026) raising the 2026 MAV to 500,000 t.
- SBM duty: the reconciled table says 'assumed ~1% duty (PH SBM tariff not verified)'. ph-market says HS 2304 is 0% to 2028.
- PH corn imports: smc-profile gives 1.95 Mt (MY25/26) and 2.0 Mt F (MY26/27), citing GAIN RP2026-0007 (Mar). ph-market gives 2.765 and 2.90 Mt (RP2026-0030, Sep; USDA official 2.40). data-sources cites press coverage of '~2.3 MMT'. The reconciled table uses 2.9 Mt. These are different vintages, and the master plan must label which one is used.
- PH wheat imports: smc-profile gives 7.4 (MY25/26) and 7.0F (MY26/27) from RP2026-0007. ph-market and forecasting give 7.73 and 7.10 from RP2026-0030.
- Milling wheat US share: smc-profile says 82% (Jul-Dec 2025); ph-market says 77% for MY25/26. Total wheat origin is Australia 51% per smc-profile vs Australia 44% / US 43% per hedging-practice, which cites the older RP2025-0017.
- Feed wheat vs corn spread: the table rationale and smc-profile say feed wheat was $6-20/t dearer, so corn is favoured. hedging-practice says $12-48/t dearer (Aug-Dec 2024). ph-market says the spread ranged from -82 to +20, with Apr-Jun 2026 $25-82/t CHEAPER. The table's 65/35 split ignores the cheap-wheat period.
- Source of the 8.05 Mt corn crop forecast: the reconciled table attributes it to 'PAGASA, Sep-2026'. ph-market attributes it to USDA FAS Post (GAIN RP2026-0030). ENSO strength also differs: 'moderate-to-strong' in the table and GAIN vs 'Very Strong' (ONI +2.46, PAGASA 4-Nov-2026) in data-sources.
- Corn freight: the reconciled table uses ~$55-65/t US Gulf to Manila, while the only public proxy, Gulf-Japan, is $76/t (GTR / agtransport Oct-2026). PNW-Japan is $37.5-38 per ph-market and data-sources but 'about US$28-31/t' per hedging-practice.
- Malt volume: smc-profile estimates 110-160 kt and ph-market 120-250 kt, but the reconciled table gives 100 kt (WITS 103.9-112.9 kt national imports). ph-market says no current tonnage was found (historical ~80 kt). On coefficients, forecasting gives 15-17 kg/hL generic malt vs the table's implied ~6-6.5 kg/hL.
- Beer output: smc-profile says ~16.8 mhL (24 mhL x 70%). The table uses 15-16 mhL. ph-market implies ~19.5 mhL (2.1bn L x 93% SMB share), and forecasting uses 1.95bn L.
- Feed, SBM and flour volumes: smc-profile calibration ranges are feeds 1.6-2.4 Mt, SBM 0.35-0.5 Mt, corn + feed wheat 0.9-1.3 Mt and flour 0.40-0.45 Mt. The reconciled table gives feed 3.0 Mt, SBM 0.68 Mt, corn + feed wheat 1.74 Mt and milling wheat 0.70 Mt (~0.52 Mt flour).
- National feed balance: the reconciled table cites MY26/27 feed corn 5.80 / feed wheat 3.15 Mt (RP2026-0007). ph-market gives corn feed and residual of 6.57 Mt for MY26/27 (RP2026-0030).
- Hog feed: the table says a bottom-up angle set hog feed to zero because of the P784M hog-farm impairment. smc-profile reports 1H-2026 ANH revenue +26% 'on hog repopulation'.
- SMFB 1H-2026 net income: smc-profile reports PHP 22.1bn (-4%) but cites BusinessWorld 6-Aug-2026, whose URL slug reads 'smfb-first-half-earnings-climb-4-to-p22-1b'.
- Materials inventory days: smc-profile gives ~66 days (FY2025, materials PHP29.4bn). hedging-practice gives ~77 days (FY2024, materials PHP33.6bn). The years differ, but both are presented as the current SMFB baseline.
- Sugar import regime: smc-profile lists a 'sugar import ban to Dec 2026' as a calendar event. ph-market says the DA pause ran only until the end of milling (May/Jun 2026), and that MY26/27 refined imports are forecast at 300 kt via SRA Sugar Orders.
- Malt terminal: the reconciled table says the Bataan malt terminal was 'commissioned 2024-25'. smc-profile says Lucanin malt terminal completion was targeted for April 2026, and commissioning is unconfirmed.
- ICE softs on Databento: cf-inventory says the IFUS key was entitled and pulls were proven (2026-07-02, SB.out 1,877 bars). data-sources says IFUS needs the $199/month Standard plan or $10/GB. paloma-pipelines says Paloma's client cannot pull IFUS at all. So the access cost and status for sugar is unresolved.
- IMF barley PBARLUSDM at $125.1/t: paloma-pipelines lists it as a 'verified' high-confidence series. data-sources flags the level as 'suspiciously low', with low confidence and the methodology unchecked.
- SBM imports: the reconciled table uses 3.25-3.35 Mt (MY25/26) and mentions an 'unreconciled' 3.85 Mt. ph-market cites the USDA Oct-2026 circular raising MY26/27 from 3.65 to 3.85 Mt. smc-profile gives 3.2-3.4 Mt, while also noting 3.26 vs 3.85 for MY26/27.
- USDA adapters to port: oss-reuse says only four (WASDE, NASS, AMS, FAS-ESR). cf-inventory lists more: the ASB release calendar, the standardize helpers and the derived-ratios/ratioSeries modules. cf-inventory also flags a full-sample normalisation leak in standardizeLevels/normalizeNassYoY, and forecasting-method flags a WASDE pubTimestamp look-ahead (T00:00Z vs a 12:00 ET release). oss-reuse calls the adapters look-ahead-gated and safe to port.

---

## fill:Governance and management in a single-us — Gap fill #2: Governance in single-user Paloma, with a week-1 design for approvals, DOA limits, personas and an append-only decision log

Paloma has no users, roles or approver identity. The repo-wide greps found no users, roles, approvals or actor tables. The only 'role' hits are chat-message roles (user/assistant) and quant 'audit identity' comments. The only access control is a single admin PIN (server/lib/admin.ts). A request carries at most an opaque random token in the X-Admin-Token header. The server keeps it in an in-memory Map of token to last-used time: no name, no role, 30-minute idle expiry, and every token dies on restart.
Most domain writes are not PIN-gated at all, including portfolio transactions, accounts, physical items and imports. requireAdmin guards only config writes: /api/ai/settings, /api/marketdata/schedule, /api/portfolio/settings, /api/settings/secrets/*, /api/settings/general and assistant settings.
The server binds 127.0.0.1 (server/lib/env.ts:33) and CORS accepts only local origins (server/index.ts:16). Any role model added in this deployment is therefore cosmetic by construction.
There is a strong reusable pattern. pf_audit_log (server/db/migrations/010_portfolio.sql:102) holds entity, entity_id, action, before/after JSON and a timestamp. It is written inside the same db.transaction as every ledger change (server/portfolio/repo.ts:101 audit()). No code ever runs UPDATE or DELETE on it, and it is readable at GET /api/portfolio/audit, though no UI uses that today. Its governance gap: no actor column and no tamper protection.
Other append-only tables (never updated or deleted) are databento_pulls and ai_chat_messages. job_runs, ai_reports and ml_runs are updated in place; ai_reports rows can be deleted; quant_reports is wiped on every run. There is no CREATE TRIGGER anywhere in the repo.
Demo seeding (server/portfolio/seed-demo.ts) keeps demo rows apart by tagging notes 'DEMO', not by database. DB_PATH (default data/gold.db, server/db/client.ts:11) is the only way to get a physically separate demo database.
No module on/off mechanism exists. nav.ts and router.tsx are static lists, and routes/index.ts mounts every router unconditionally.
Recommended week-1 design:
- a client-side persona switcher (Desk / Head of Procurement / CFO / Risk Committee) stored in sessionStorage 'gid.persona' and sent as an X-Persona header;
- migration 080_procurement_governance.sql with proc_approvals and proc_audit_log (adding actor_persona, prev_hash and BEFORE UPDATE/DELETE abort triggers);
- a typed transition table in shared/procurement.ts with maker-checker (approver must not be the maker) and a DOA amount matrix;
- the DOA policy stored under settings key 'proc.doaPolicy', with its PUT guarded by requireAdmin via the routes/index.ts pre-registration pattern;
- a modules.procurement settings flag that gates nav and route mounting.
All of this is demo-grade: no authentication. A pilot needs SSO/OIDC, server-side role mapping, persistent sessions, a network binding beyond localhost with TLS, and backups.

### Key numbers
- Migrations in Paloma: 16 files, highest is 074_secrets.sql; 080-089 unused [high] C:\Development Projects\Paloma\server\db\migrations (directory listing); server/db/migrate.ts range comment
- Tables with a user, actor or role column: 0 (the only 'role' column is ai_chat_messages.role user/assistant) [high] server/db/migrations/*.sql grep; 043_ai_chat.sql:7
- Admin token idle timeout: 30 minutes [high] server/lib/admin.ts TOKEN_IDLE_MS
- PIN lockout: 5 failures in 5 min lock unlocking for 5 min [high] server/lib/admin.ts MAX_FAILS / FAIL_WINDOW_MS
- Server bind address: 127.0.0.1 (HOST env overrides) [high] server/lib/env.ts:33
- Routes guarded by requireAdmin: 8 config endpoints (3 pre-registered in routes/index.ts plus secrets PUT/DELETE/test-candidate, general PUT, assistant settings PUT); 0 portfolio data writes [high] server/routes/index.ts:30-32; server/settings/router.ts:81,90,105,129; server/ai/assistant/router.ts:78
- CREATE TRIGGER statements in repo: 0 [high] grep of server/db/migrations
- Illustrative DOA limits (demo defaults): Desk 0; Head of Procurement $5M; CFO $25M; Risk Committee unlimited USD per decision [low] Proposal (estimate, not SMC policy)

### Recommendations
- Frame governance honestly in the demo. A persistent 'Demo persona, not authenticated' chip, like the Modeled chip, beats implying real access control on a localhost app.
- Add migration 080_procurement_governance.sql with proc_approvals and proc_audit_log (actor_persona, reason, before/after/context JSON, prev_hash/row_hash), plus BEFORE UPDATE/DELETE RAISE(ABORT) triggers. These would be the first triggers in the repo. Update the range comment in server/db/migrate.ts.
- Put the typed TRANSITIONS table, Persona enum, DoaPolicy and ProcAuditEntry in shared/procurement.ts. Enforce transitions, DOA routing and maker-checker (approver must not be the maker) in server/procurement/governance.ts inside one db.transaction, never only in the UI.
- Store the DOA matrix as settings key 'proc.doaPolicy' via getSetting/setSetting. Guard PUT /api/proc/policy by pre-registering requireAdmin in server/routes/index.ts, so the existing AdminGate PIN dialog appears with no new UI code. Audit every policy change.
- Send the persona as an X-Persona header through an Axios interceptor installed next to installAdminInterceptors in src/api/client.ts. Store it as sessionStorage 'gid.persona' and mount PersonaPicker beside AssetPicker in src/app/TopBar.tsx.
- Introduce a 'modules.procurement' flag (settings plus GET/PUT /api/settings/modules, PUT behind requireAdmin). It should gate nav.ts, router.tsx and the /api/proc mount, because no module mechanism exists today.
- Run the SMC demo on DB_PATH=data/smc-demo.db and also tag seeded rows source='DEMO'. clear-demo must recreate the DB file, since the audit table will refuse DELETE.
- Snapshot evidence into each approval: forecast/ML run id and metrics, ai_reports id, prompt_hash, model and response hash, plus price as-of. The source tables are mutable or deletable (ai_reports DELETE, quant_reports wiped, ml_runs updated).
- Quick win: expose the existing GET /api/portfolio/audit in a UI timeline. Its components can be reused for the procurement audit trail.
- For a pilot, plan OIDC/SSO against SMC's IdP, server-side role mapping per business unit, persistent sessions, hosting with TLS beyond localhost, an off-box audit hash export and backups. Port CommodityFutures' never-auto-confirm pattern (lib/broker/ib-orders.ts isBenignReply) for any approved hedge that turns into an order.

### Gaps
- SMC's actual delegation-of-authority limits, approval tiers and committee structure are unknown. The DOA amounts are illustrative estimates (low confidence) to be replaced after the interview.
- SMC's identity provider (Azure AD/Entra, Okta, Google, or other) and ERP (SAP or other) are unverified. Pilot SSO and PO integration are therefore described generically.
- I did not confirm that ai_chat_messages has no retention pruning. A grep found no non-test DELETE, prune or retention code, but I did not trace every job.
- I did not inspect every portfolio router write handler in full. The finding that portfolio data writes are not PIN-gated rests on routes/index.ts registering requireAdmin only for PUT /api/portfolio/settings, plus the router.post/put/delete lines carrying no requireAdmin.
- I have not tested whether SQLite triggers and the migration runner work together (e.g. BEGIN...END inside db.exec within a transaction). better-sqlite3 exec should handle it, but this needs a unit test.
- No external web sources were consulted for this gap. All facts come from local repository files as of 2026-11-08.
- CommodityFutures was only grepped for approval and role concepts (none found besides the broker confirm-screen pattern). Its pg persistence layer was not analysed for audit columns beyond file names.

---

## fill:Week-1 build feasibility in Paloma: Pyth — Gap fill #6: Can the procurement demo be built in Paloma in week 1? Python, UI parts, data catch-up, day plan and cut list

Week 1 is feasible. It is less risky than the gap statement assumes, because three of the four claimed blockers are partly wrong on this machine.
(1) PYTHON: there is no ml/.venv and no pyvenv.cfg. ml/run.mjs therefore uses `python` on PATH, which is C:\Python313\python.exe (3.13.3). That interpreter already has statsmodels 0.14.6, scikit-learn 1.6.1, xgboost 3.1.3, scipy 1.15.0, pandas 2.2.3, PuLP 2.9.0, transformers 4.57.3 and torch 2.11.0.dev+cu128. CUDA works on an NVIDIA RTX 5080 (16 GB, driver 621.01). An ETS/ARIMA/Theta + seasonal-naive + XGBoost leaderboard with conformal-style intervals can run with zero installs. Only statsforecast, mlforecast, lightgbm, mapie and chronos-forecasting are missing. Two caveats: numpy 2.4.4 is installed although 2.2.3 is pinned, and a second Python 3.10 is also on PATH.
(2) KEYS (presence only): Paloma .env has DATABENTO_API_KEY and OPENROUTER_API_KEY set. FRED_API_KEY is empty in .env but stored encrypted in the `secrets` table, along with CFTC_APP_TOKEN. CommodityFutures .env.local holds the same Databento key (verified equal without printing it) plus USDA_NASS_API_KEY and USDA_AMS_API_KEY. It has no FAS_API_KEY, so the ESR export-sales feed cannot run until one is added. The Databento key last worked on 2026-10-08: 858 pulls in total, about $14.59 spent. DATABENTO_BUDGET is $1 per pull, so new backfills need the Settings override `databento.budget`.
(3) DATA FRESHNESS: CommodityFutures caches end on 2026-07-31; the ZC (corn) last bar is 2026-07-28, about 100 days old. Paloma's own data is 31 days old (last pull and max contract_bars.date are 2026-10-08) and covers metals and bitcoin only, no grains. CommodityFutures cached contract files: ZC 83, ZW 83, ZS 116, sugar (SB) 36 in data/.bars-cache-softs, and ZM, KE and ZL 0. Soybean meal, a key feed input, has nothing cached anywhere.
(4) UI: SeasonalityPage takes NO symbol prop. It reads the asset from useQuantContext() and the closed AssetId union (metals + btc), and the server serves only instruments in the latest quant run. There is a cheaper route than widening AssetId, which touches 14 `Record<AssetId>` sites in 10 files. The pure server function seasonalityDetail() (server/quant/run/analyze.ts:224) and continuous.ts (opts.product) take explicit products, and the Databento ingest is root-generic (DatabentoRoot = string). So the procurement module can keep its own commodity registry and reuse the exported src/charts components (SeasonalPattern, PerYearOverlay, WindowStatsTable, SeasonalReturnsHeatmap).
(5) CHART BLOCKS: about 80% exist. Fan chart: TimeSeriesChart bands. Heat strip: SeasonalReturnsHeatmap / MonthlyHeatmap. Leaderboard: DataTable. Tiles: Stat. Modeled chip: Chip tone 'modeled' and Provenance.modeled. Missing: a waterfall and a coverage-ladder-vs-policy-bands chart. Both are new SVG on src/charts/util.ts, about 0.5 day each.
(6) COMMODITYFUTURES ADAPTERS: confirmed paths and line counts (LOC) — usda-wasde 185, usda-nass 194, fas-esr 107, usda-ams 175, usda-asb 113, md2pdf 140. Tests exist only for ams, asb and nass. They are network-free, but they were not run this session (read-only).
Cut order if things fail: sugar goes first (ICE IFUS needs a different symbology path). Next, ZM falls back to Yahoo ZM=F. Next, WASDE becomes AI commentary on cached data plus an explicit empty state. Last, the Python leaderboard falls back to a TS seasonal-naive/ETS baseline.

### Key numbers
- Python interpreter used by ml/run.mjs (no venv): 3.13.3 at C:\Python313\python.exe [high] python --version; ml/run.mjs resolvePython()
- GPU: NVIDIA GeForce RTX 5080, 16303 MiB, torch 2.11.0.dev+cu128 cuda=True [high] nvidia-smi; torch.cuda probe
- statsmodels installed (not pinned): 0.14.6 [high] pip list C:\Python313
- numpy drift: installed 2.4.4 vs pinned 2.2.3 [high] pip list vs ml/requirements.txt
- Missing forecasting packages: statsforecast, mlforecast, lightgbm, mapie, chronos-forecasting, neuralforecast [high] pip list grep
- CF cache staleness: 100 days (store.json 2026-07-31; ZC last bar 2026-07-28) [high] CommodityFutures/data/*.json mtimes, data/contracts/ZCZ26.json
- Paloma futures data staleness: 31 days (last pull/max bar 2026-10-08; metals/BTC only) [high] data/gold.db databento_pulls, contract_bars
- Databento lifetime estimated spend (Paloma): 14.59 USD over 858 pulls (ohlcv-1d 8.647, statistics 5.941) [high] data/gold.db databento_pulls
- Per-pull Databento budget cap: 1 USD (DATABENTO_BUDGET / settings databento.budget) [high] Paloma .env; server/lib/env.ts
- Estimated cost to backfill ZC, ZW, ZM, KE: 4-8 USD (2-12) [low] Extrapolated from Paloma spend for 10 roots
- CF cached contract files for candidates: ZC 83, ZW 83, ZS 116, SB 36 (softs cache), ZM 0, KE 0, ZL 0 [high] ls CommodityFutures/data/contracts and data/.bars-cache-softs
- Record<AssetId> sites to widen for Option A: 14 in 10 files [high] grep Paloma src/server/shared
- CF adapter LOC: wasde 185, nass 194, fas-esr 107, ams 175, asb 113, md2pdf 140 (+standardize 105) [high] wc -l
- Existing chart coverage of needed visuals: ~80% (missing waterfall, coverage ladder with bands) [medium] src/charts, src/ui, feature components inventory
- Last full GPU ML retrain duration (metals): 48m03s [high] Paloma data/ml-full-gpu.time

### Recommendations
- Do NOT create a new global Python env. Run the week-1 leaderboard on C:\Python313 with statsmodels (ETS/SARIMA/Theta) + xgboost quantile + seasonal-naive + ensemble and hand-rolled split-conformal intervals. Put optional extras (statsforecast, chronos-forecasting) in a separate ml/.venv-proc used via ML_PYTHON, so the metals pipeline is never disturbed.
- Use Option B: a procurement-owned commodity registry (shared/procurement/commodities.ts) that passes explicit FuturesProduct objects to ingestDatabento (root-generic) and continuous.ts, and calls the pure seasonalityDetail(). Do not widen the closed AssetId union (14 Record<AssetId> sites, plus grains leaking into fund Overview and ML retrain).
- D1 first action: probe the Databento key with CommodityFutures scripts/databento-check.mjs (same key), run a getCost preflight for ZC/ZW/ZM/KE, temporarily raise Settings databento.budget above $1, then backfill. Soybean meal has no cached data anywhere.
- Add a module on/off flag (settings key modules.procurement) filtering src/app/router.tsx children and src/app/nav.ts NAV, plus a server router guard. About 0.25 day.
- Reuse TimeSeriesChart bands (fan), SeasonalPattern windows (buy windows), SeasonalReturnsHeatmap (heat strip), DataTable (leaderboard), Stat + Chip tone 'modeled' (tiles), ForwardCurveChart, and intelligence/components/charts.tsx (error diagnostics). Budget 1-1.25 days for the two net-new SVG charts (waterfall, coverage ladder with policy bands) on src/charts/util.ts.
- Port usda-wasde.ts, usda-nass.ts, usda-asb.ts and standardize.ts (plus the 3 existing tests) into server/procurement/fundamentals. Re-check the zod 3 to zod 4 schema. Add USDA_NASS_API_KEY / USDA_AMS_API_KEY / FAS_API_KEY to SECRET_NAMES and the Settings router.
- Drop sugar from live ingestion in week 1 (ICE IFUS has no parent symbology). Show it from the CommodityFutures softs cache or Yahoo SB=F with a staleness chip.
- Reuse the CommodityFutures AI brief schema {stance, looksLikeBuy, alignsWithFundamentals, thesis, supporting, risks, confidence, newsRefs} as the 'does data align with the purchase window' verdict, and pre-generate briefs as an OpenRouter fallback.
- Verify the CFTC disaggregated codes for corn, SRW and HRW wheat, soybean meal and sugar against Socrata 72hh-3qpy before wiring COT.

### Gaps
- Current Databento key validity, account plan and IFUS (ICE) entitlement not verified; only last success on 2026-10-08 is known.
- CommodityFutures vitest tests for usda-nass/ams/asb were not executed (read-only rule; vitest writes cache). Standalone runnability is inferred from imports and config.
- No tests exist for usda-wasde.ts or fas-esr.ts; whether the current WASDE CSV URL pattern still resolves for 2026 releases is unverified.
- statsforecast/numba compatibility with numpy 2.4.4 on Python 3.13 not verified; Chronos weights download size and RTX 5080 (sm_120) inference not tested.
- CFTC contract market codes for grains/sugar are from memory, not verified.
- Databento backfill cost for new CBOT roots is an extrapolation (low confidence).
- Did not inspect server/ml/python.ts beyond the run.mjs comment saying it uses the same resolution order.
- Did not measure Python 3.10 interpreter packages (second interpreter on PATH).

---

## fill:Requirements-forecast drivers: SMC brewi — Gap Fill #8: Requirements-forecast drivers for SMC (beer/brewing seasonality, malt and adjunct coefficients, PH feed ration and FCR coefficients, PSA demand-driver series, Ginebra alcohol and molasses sizing)

1. Beer volume conflict, resolved in favour of about 16 mhL domestic SMB volume (2023), not 19.5 mhL. SMB's own SEC 17-A for FY2023 says the seven PH breweries have about 23 mhL/yr capacity at about 70% utilisation, which gives about 16.1 mhL. Note it says 23, not the 24 mhL in our table. An excise cross-check confirms this. In 2023, consolidated cost-of-sales "Taxes and licenses" was PHP 68,047M and the statutory beer excise was PHP 41/L, so domestic volume can be at most 16.6 mhL. The GAIN RP2022-0060 figure of 1,953 ML (19.5 mhL) would need about PHP 80bn of excise in 2023 (or PHP 76bn at the 2022 rate against PHP 63.1bn booked), so it cannot be right. It came from "trade interviews by FAS Manila" (Nov 2022) and ranks below the filing.
2. Backtestable public volume series: divide 17-Q/17-A "Taxes and licenses" by the statutory excise per litre (PHP 39 in 2022, 41 in 2023, 43 in 2024, then +6%/yr, so about 45.58 in 2025 and 48.31 in 2026). This is the cleanest quarterly volume proxy. I did not pull the 17-Qs or any 2019-2023 quarters.
3. Quarterly seasonality from SMB revenue (2024-2025). Q1 averages 0.955, Q2 0.985, Q3 0.935 and Q4 1.126 (Q4 is 27.5-28.8% of the year). This matches the 17-A wording: summer and Christmas peaks, with a slowdown in Q3 when the rainy season hits. Revenue is distorted by price increases and international mix.
4. Malt coefficient: about 6 kg/hL is a ceiling, not 15-17 kg/hL. The 15-17 figure is the all-malt benchmark. Malt imports (2021 GAIN: $44M, roughly 88-98 kt, which loosely supports the 104-113 kt WITS figure carried from earlier research) divided by about 17.2 mhL national beer gives at most about 5.5-6.5 kg/hL. That implies roughly 35-45% malt by extract. The remaining extract comes from corn grits, tapioca starch, rice and sugar, all named in the 17-A, and possibly from high-gravity brewing. This is the number-one interview question.
5. Feed: sourced figures are corn inclusion by species (GAIN RP2025-0017: broiler 50-60%, layer 40-50%, swine 20-40%, aqua 30-35%), feed-wheat value relative to corn (ME 94.8% for poultry and 97.4% for swine, CP 132%), and hog FCR (2.0 or less for improved breeds vs about 3.0 conventional; RP2026-0022). SBM, copra meal and cassava shares, and broiler and layer FCRs, are not in GAIN and are labelled as estimates.
6. PSA: the OpenSTAT site returned 403, so I have no table IDs. PSA production is published quarterly, so the requirements model has to run quarterly or use monthly proxies: NMIS weekly cold-storage stocks, BAI weekly corn and SBM prices, UBRA weekly day-old-chick prices, and PSA monthly farmgate prices. The Nov-Dec stock build-up is sourced. The Holy Week dip is not.
7. Ginebra San Miguel (GSMI): 51M cases in 2025 (verified), with H2 about 56% of the year. The molasses estimate of about 0.5-0.8 Mt molasses-equivalent rests on three assumptions I could not verify: litres per case, average ABV, and the 240-260 L/t yield. Distileria Bago supplies about 45% of the alcohol, so more than half of the exposure is to bought-in ethanol prices, not to molasses directly.

### Key numbers
- SMB PH brewery capacity: 23 million hL/yr [high] SMB SEC 17-A FY2023 p.5
- SMB PH utilization: ~70% % [high] SMB SEC 17-A FY2023 p.5
- SMB domestic beer volume (excise-bounded): 16.0 million hL (14.5-16.6) [medium] Estimate: 17-A taxes&licenses PHP68,047M / PHP41/L, cross-checked with capacity x utilization
- GAIN SMB beer volume (rejected): 1,953 million L [low] USDA GAIN RP2022-0060 (trade interviews)
- Beer excise rate: 41 (2023), 43 (2024), ~45.58 (2025), ~48.31 (2026) PHP/L [high] RA 11467 as summarized in SMB 17-A p.15
- SMB volume growth (alcoholic+malt, consolidated): 3.44% (2023); 9.86% (2022) % YoY [high] SMB 17-A FY2023 KPI table
- Beer quarterly seasonality index Q1/Q2/Q3/Q4: 0.955 / 0.985 / 0.935 / 1.126 index (mean=1) [medium] Estimate from SMB revenue 2024-2025 (SMFB releases)
- SMB revenue FY2024 / FY2025: 153.4 / 155.4 PHP bn [high] SMFB FY24 17-C; MB 10 Mar 2026
- PH malt imports 2021 (value): 44 USD million (~88-98 kt est.) [high] USDA GAIN RP2022-0060
- Brewing malt intensity ceiling: 5.8 kg/hL (5.0-6.5) [medium] Estimate: malt imports / ~17.2 mhL national beer
- Corn inclusion broiler/layer/swine/aqua: 50-60 / 40-50 / 20-40 / 30-35 % of feed [high] USDA GAIN RP2025-0017 Table 10
- Feed wheat ME relative to corn (poultry/swine) and CP: 94.8 / 97.4; CP 132 % of corn [medium] USDA GAIN RP2025-0017 Table 11
- Hog FCR improved vs conventional: <=2.0 vs ~3.0 kg feed / kg gain [medium] USDA GAIN RP2026-0022 p.7
- Broiler FCR (PH): 1.7 kg feed / kg LW (1.55-1.80) [low] Estimate (not in GAIN)
- Liveweight to RTC conversion (chicken): 75% % [high] USDA GAIN RP2025-0039 Fig 1 note
- PH corn feed & residual: 7.60 (24/25) / 7.75 (25/26f) MMT [high] USDA GAIN RP2025-0017 Table 8
- PH wheat feed & residual: 3.40 MMT [high] USDA GAIN RP2025-0017 Table 13
- PSA swine production H1-2026: 841 thousand MT (LW) [high] USDA GAIN RP2026-0022 citing PSA
- Chicken production 2025e / 2026f: 1.69 / 1.81 MMT RTC [medium] USDA GAIN RP2025-0039
- GSMI volume 2025: 51 million cases [high] GSMI 2025 Annual Report
- GSMI H1-2025 volume: 22.2 million cases (H2 ~56% of year) [medium] Malaya Sep 2025
- GSMI absolute alcohol requirement: 150 million L AA (129-171) [low] Estimate: 8.4 L/case x 30-40% ABV x 51M (unverified links)
- Molasses-equivalent for GSMI: 0.6 Mt/yr (0.5-0.7 (DBI own ~0.22-0.32)) [low] Estimate at 240-260 L AA/t molasses
- Distileria Bago share of alcohol: ~45% % [low] GSMI 17-A (older filing)

### Recommendations
- Replace beer base volume with 16.0 +/- 0.8 mhL domestic SMB (2023) sourced to SMB 17-A (23 mhL x ~70%) and excise bound; drop the 19.5 mhL GAIN number and change capacity in the table from 24 to 23 mhL unless a 2024/25 17-A is found.
- Build the backtestable driver series as excise-implied volume: SMB/SMFB 17-Q 'Taxes and licenses' / statutory PHP/L (39,41,43,45.58,48.31) per quarter 2019-2026; same method for GSMI proof-litres (PHP/proof-L specific rate). Store raw filing values plus derived volume with provenance.
- Use quarterly as the native frequency of the requirements model (PSA production is quarterly); disaggregate to months only with labeled proxies (NMIS weekly cold-storage, BAI weekly corn/SBM, UBRA DOC, PSA monthly farmgate) and keep the 'Modeled' chip on monthly splits.
- Set malt coefficient to 5.0-6.5 kg/hL (ceiling) with adjunct extract 6-9 kg/hL; delete the 15-17 kg/hL figure (all-malt benchmark). Make it the #1 SMC interview question.
- Feed requirement model = heads/birds placed x days x intake (or production LW x FCR) x inclusion %; only corn inclusion and hog FCR are sourced; tag SBM/copra/cassava shares and broiler/layer FCR as estimates until B-MEG data arrives; calibrate on SMC tonnage, not national PS&D (species bottom-up explains only ~4.3 of 7.6 MMT feed corn).
- Model GSMI exposure as two legs: molasses (DBI ~45%) and bought-in ethanol (~55%), hedged via raw sugar #11 proxy; show the case-definition/ABV/yield assumptions explicitly as editable parameters.
- Add seasonality priors: beer Q4 1.13 / Q3 0.94; GSMI H2 ~56%; meat cold-storage build Oct-Dec; leave Holy Week effect as an unverified toggle.
- Error tracking: backtest requirements forecasts against excise-implied quarterly volume (beer, spirits) and PSA quarterly production (hog, chicken) using MAPE/WAPE and bias, with the naive seasonal (same quarter last year x growth) as benchmark.

### Gaps
- Web search budget for the session was exhausted mid-task; could not run further searches for GSMI case definition, SMB 2024/2025 17-A capacity, or 17-Q quarterly data.
- PSA OpenSTAT (openstat.psa.gov.ph) returned HTTP 403; no PSA table IDs were obtained or verified; monthly broiler/hog slaughter series identifiers remain unknown.
- fas.usda.gov direct PDF links returned 403; GAIN reports were read via apps.fas.usda.gov/newgainapi links instead.
- SMB/SMFB quarterly revenue or volume for 2019-2023 not retrieved; quarterly index uses 2024-2025 only and is revenue-based (price/mix contaminated).
- Conflicting 9M-2025 SMB revenue (PHP110.7bn vs 108.3bn) unresolved; Metrobank 'Q1 PHP38.3bn +29%' and 'H1-2025 domestic volume +9%' claims unverified and excluded.
- SMB 24 mhL capacity figure in the reconciled table (from prior context) not verified; 17-A FY2023 states 23 mhL.
- WITS malt import volumes (103.9-112.9 kt) carried from prior context, not re-verified; only 2021 value ($44M) verified.
- No public statement of SMB malt/adjunct ratio, original gravity, or per-brand recipe.
- PH broiler and layer FCR, and SBM/copra/cassava inclusion rates not found in GAIN or official sources; given as estimates.
- GAIN RP2026-0022 swine inventory split (79% smallholder + 24% commercial) internally inconsistent; not checked against PSA.
- Holy Week/Lenten demand dip not sourced.
- GSMI case definition (L/case), average ABV, current Distileria Bago share and capacity, and molasses yield not verified; GSMI 2021 17-A (8.9 MB) could not be parsed.
- Distinction between SMB domestic 'Taxes and licenses' components (beer excise vs sweetened-beverage excise vs property/business taxes) not disclosed; excise-implied volume is a bound, not exact.

---

## fill:Hard anchors for SMC feed, SBM and flour — GAP FILL #1: Hard anchors for San Miguel Foods feed, soybean meal, feed wheat, corn and flour (milling wheat) tonnage

Main finding: the 2025 SMFB 17-A (CR02717-2026) says "Feeds supplied to the Protein business are not included in the revenue or volume sold of the Animal Nutrition and Health business." Any segment-reported feed volume or revenue therefore covers commercial feed only. The WATT/Feed Strategy 3.15 Mt (2020, 41 mills including toll mills) is probably total production. The procurement module needs total grain bought, i.e. commercial plus captive (feed for SMFI's own Magnolia broilers and Monterey hogs). Showing both bases per row probably explains much of the 1.5-2x gap against the smc-profile calibration ranges.

What could and could not be verified:
- No newer WATT/Feed Strategy tonnage for SMC was retrievable. WATT pages returned 403 and the session web-search budget ran out. The only figure is 3.15 Mt (2020 data, 41 mills, world rank about 38). Whether it includes captive feed was not verified.
- There is no per-mill capacity table in any SMFB 17-A, annual report or sustainability report for 2023-2025.
- Hard capacity anchors found: "close to 900 MT per hour rated capacity" (sanmiguel.com.ph, undated, read 2026). The new Mabini feed mill is "120 tons per hour" (SMFB 2023 Annual Report). Echague is 500 kt/yr and the 5 mills built 2018-2020 total about 1.5 Mt/yr (BusinessMirror 2021-06-03). Bataan is about 20,000 bags of 50 kg a day, about 0.3 Mt/yr (AFAB 2018). The 2025 17-A lists about 15 company-owned feed mill sites, and BOI/AFAB registrations name Bulacan, Davao, Davao Tower 2 (2025-140), Cebu, Bataan, CDO, Echague and Mabini.
- SMFB total materials: 6,071,397 t (2025) and 5,985,417 t (2024). Renewable was 5,684,107 t, non-renewable 387,290 t, recycled 141,961 t. The report gives NO breakdown by material type or segment. "Renewable" includes agricultural commodities, glass bottles, crates and pallets, so the figure only works as a ceiling.
- Flour: the 2,860 tpd (1,660 + 1,200) figure was NOT found in any source. The industry convention is wheat-in: PAFMIL reports "Industry Wheat Milling Capacity" of 16,890 MT/day across 21 mills in 2017, with 51.3% utilisation. SMMI's cluster (CHAMPFLOUR, 4 companies) had 5,350 tpd. The hardest SMMI volume anchor is the BOI income-tax-holiday (ITH) base figure of "sales volume of 388,447 metric tons" (amended 2020-08-07). It is a pre-expansion historical figure, and its basis (flour only, or flour plus bran/pollard) is not stated.
- No company-level flour market shares exist in PAFMIL or USDA GAIN 2024-2026. SMC's own filings say SMMI has "the largest market share" (2017 17-A). The 2025 17-A names Pilmico, URC and Philippine Foremost as main competitors, plus RFM, GMC, Atlantic Grains and Mabuhay Interflour regionally. Wellington is not named.

Revised volumes, all Modeled and low-to-medium confidence, for a 12-month 2026-27 view:
| Row | Low | Central | High |
|---|---|---|---|
| Total feed (commercial + captive) | 2.1 Mt | 2.7 Mt | 3.3 Mt |
| Corn | 0.76 | 1.08 | 1.49 |
| Feed wheat | 0.17 | 0.40 | 0.73 |
| Soybean meal | 0.40 | 0.59 | 0.83 |
| Milling wheat | 0.45 | 0.62 | 0.75 |

The new centrals sum to about 2.69 Mt across corn, feed wheat, SBM and milling wheat, versus 3.15 Mt before. That is about 15% lower, with feed wheat cut the most. Each central is roughly 13-19% of the national totals in USDA GAIN RP2026-0007 and RP2025-0022 (consistency check, not proof).

Also relevant to the CFO: the Group hedges with "commodity futures, swaps and options" on soybean meal and wheat, but held no outstanding wheat or SBM options at end-2024 or end-2025.

### Key numbers
- SMC feed tonnage (WATT/Feed Strategy, latest found): 3.15 Mt/yr [medium] https://www.feedstrategy.com/animal-health-veterinary/african-swine-fever/article/15442418/philippines-government-invests-in-2-feed-mills (via search summary; 403)
- B-MEG rated feed mill capacity: close to 900 t/hour [medium] https://www.sanmiguel.com.ph/sustainability/kalikasan/circular-economy/from-byproduct-to-benefit/
- Mabini, Batangas feed mill capacity: 120 t/hour [high] https://www.smfb.com.ph/files/reports/SMFB2023AnnualReport.pdf
- Echague, Isabela feed mill capacity (pre-expansion): 500,000 t/yr [medium] https://businessmirror.com.ph/2021/06/03/san-miguel-unit-to-spend-%E2%82%A730-billion-for-new-feed-mills/
- Capacity of 5 feed mills built 2018-2020: ~1,500,000 t/yr [medium] https://businessmirror.com.ph/2021/06/03/san-miguel-unit-to-spend-%E2%82%A730-billion-for-new-feed-mills/
- Feed mill network (2021): 37 (14 owned + 23 third-party) mills [medium] https://businessmirror.com.ph/2021/06/03/san-miguel-unit-to-spend-%E2%82%A730-billion-for-new-feed-mills/
- SMFB total materials used: 6,071,397 t [high] SMFB 2025 Sustainability Report p.19-20 (Annex H, SEC 17-A CR02717-2026)
- SMFB renewable / non-renewable materials: 5,684,107 / 387,290 t [high] SMFB 2025 Sustainability Report (Annex H, 17-A CR02717-2026)
- SMFB total materials used: 5,985,417 t [high] https://www.smfb.com.ph/files/reports/SMFB_2024_Sustainability_Report.pdf
- SMMI BOI ITH base figure (sales volume): 388,447 t (basis unstated: flour, possibly incl. bran/pollard) [high] https://www.smfb.com.ph/files/reports/SMFB_Annual_Report_SEC_Form_17-A_for_the_year_2024_04.15_.25_final_.pdf (Note 35)
- Philippine industry wheat milling capacity: 16,890 t wheat/day (5.067 Mt/yr at 300 d) [high] https://www.iaom.org/wp-content/uploads/01pafmsea18.pdf
- CHAMPFLOUR cluster capacity (SMMI + 3 others): 5,350 t wheat/day [high] https://www.iaom.org/wp-content/uploads/01pafmsea18.pdf
- Flour industry capacity utilisation: 51.3 % [high] https://www.iaom.org/wp-content/uploads/01pafmsea18.pdf
- SMMI 2014 expansion programme: 1,800 t/day (basis unstated) [high] https://www.smfb.com.ph/article/smc-to-expand-milling-operations
- PH milling wheat (FSI) consumption: 3.80 Mt [high] USDA FAS GAIN Grain and Feed Annual RP2026-0007
- PH feed wheat consumption: 3.10 Mt [high] USDA FAS GAIN RP2026-0007
- PH corn feed and residual use: 5.75-5.80 Mt [high] USDA FAS GAIN RP2026-0007
- PH SBM consumption: 3.40 Mt [high] USDA FAS GAIN Oilseeds and Products Annual RP2025-0022
- ANH revenue (external, excludes captive): 39.4 PHP bn [high] https://www.smfb.com.ph/files/reports/SMFB2024AnnualReport.pdf
- ANH revenue H1-2026: 25.879 (+26% y/y) PHP bn [high] SMFB SEC 17-Q CR06239-2026
- MODELED total SMC feed, commercial + captive: 2.7 Mt/yr (2.1-3.3) [low] Derived: 900 tph capacity, ANH revenue ÷ assumed P28-34/kg, captive poultry model, materials ceiling
- MODELED corn: 1.08 Mt/yr (0.76-1.49) [low] Derived: 36/40/45% of total feed
- MODELED feed wheat: 0.40 Mt/yr (0.17-0.73) [low] Derived: 8/15/22% of feed; GAIN RP2026-0007 notes feed wheat lost its price advantage over corn Sep-Dec 2025
- MODELED soybean meal: 0.59 Mt/yr (0.40-0.83) [low] Derived: 19/22/25% inclusion; ≈17% of national 3.40 Mt
- MODELED milling wheat (SMMI): 0.62 Mt/yr (0.45-0.75) [low] Derived: BOI base 388,447 t plus reported growth; ≈16% of 3.8 Mt FSI

### Recommendations
- Split every feed-derived row into 'commercial (reported basis)' and 'total incl. captive (procurement basis)'. Quote the 17-A sentence 'Feeds supplied to the Protein business are not included in the revenue or volume sold of the Animal Nutrition and Health business' in the methodology tooltip.
- Replace the old centrals (feed 3.0 / corn 1.16 / feed wheat 0.61 / SBM 0.68 / milling wheat 0.70 Mt) with 2.7 / 1.08 / 0.40 / 0.59 / 0.62 Mt. Keep low/high bands and the Modeled chip, and scale the spend and PHP-at-risk figures for these rows by about 0.85 (feed wheat by about 0.65).
- If the demo keeps 3.0 Mt feed, frame it as a 'high-central 2026 hog-repopulation case' tied to the +26% H1-2026 ANH revenue, not as SMC's actual volume.
- Add a 'national share' sanity panel: SMC central ÷ USDA GAIN national (corn feed 5.8 Mt, feed wheat 3.1 Mt, SBM 3.4 Mt, milling wheat 3.8 Mt), so the CFO sees 13-19% shares at a glance and can correct them live.
- Turn the volume table into a CFO input form in the demo: 'Enter your actual FY2025 tonnage'. All forecasts and PHP-at-risk figures recompute from it, so a wrong prior does not damage credibility.
- Do not cite 2,860 tpd. Cite the PAFMIL wheat-in convention (16,890 tpd industry, 51.3% utilisation, 2017) and the BOI ITH base of 388,447 t instead.
- Use the hedging disclosure as the pitch hook: SMFB hedges SBM and wheat with futures, swaps and options, yet held no outstanding wheat or SBM options at end-2024 or end-2025. The module's coverage-ratio and hedge-window tools fill exactly that gap.
- Re-run the WATT/Feed Strategy 2024 and 2025 Top Feed Companies lookup once the web-search budget refills (or ask the user to raise CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION). Check the methodology note for whether captive feed is included.

### Gaps
- WATT/Feed Strategy Top Feed Companies 2023, 2024 and 2025 entries for San Miguel Foods not retrieved (HTTP 403; session web-search budget of 200 calls exhausted). Only the 3.15 Mt (2020) figure is confirmed, and only via search summaries.
- Whether WATT's 3.15 Mt includes captive (internal Protein) feed is not verified.
- No per-mill tph or t/yr capacity table exists in SMFB 17-A, annual report or sustainability report 2023-2025, or in BOI certificate text. Only Mabini 120 tph, Echague 500 kt, Bataan ~0.3 Mt, the 2018-20 mills ~1.5 Mt and the group ~900 tph were found.
- The AFAB Bataan page returned 403; its figures came from the search summary.
- The SMFB Sustainability Report gives no breakdown of the 6,071,397 t (2025) by material type or by segment.
- The 2,860 tpd (1,660 + 1,200 Mabini) flour capacity was not found in any source, so its basis could not be verified. The wheat-in reading is inferred from PAFMIL industry convention.
- Whether the BOI base figure of 388,447 t is flour-only or includes bran/pollard, and which historical year it reflects, is not stated (inferred as pre-expansion, about 2013-2015).
- No company-level flour market shares were found in PAFMIL or USDA GAIN 2024-2026; Wellington is not named in the 2024-2025 SMFB competitor lists.
- USDA FAS Food Processing Ingredients Annual 2026 (RP2026-0010), which lists SMMI in a table, could not be fetched (403).
- Average commercial feed price (P28-34/kg), feed share of ANH revenue (~90%), poultry share of Protein revenue (~85%), dressed price, FCR and diet inclusion rates (corn 36-45%, feed wheat 8-22%, SBM 19-25%) are analyst assumptions, not sourced.
- The exact download URLs for the FY2025 17-A (CR02717-2026), the 2025 SR, the 17-Qs and the USDA GAIN RP2026-0007 PDF were not captured; the cached local copies are listed under reusable.

---

## fill:SMC-level hedging and procurement govern — GAP FILL #3: SMC/SMFB hedging and procurement governance. Primary-source check of the 'up to 20%' claim, commodity and FX derivative notionals, hedge accounting, the SMFB 1H/9M-2026 earnings direction, and CFOs (as of 2026-11-08)

1. The 'up to 20%' claim is real but scoped wrong. It comes from SMC's PRELIMINARY prospectus for the Series 2-V/2-W/2-X preferred shares (file dated 2026-07-06), printed page 94, in the risk factors for SMFB (the food and beverage arm), not in a group-wide policy. Exact words: "SMFB generally hedges up to 20% of its wheat and soybean meal requirements." The instruments named in that sentence are "forward purchases, caps, and collars for wheat and soybean meal". The pitch should say: "SMFB generally hedges up to 20% of its wheat and SBM requirements (SMC preliminary prospectus, 6-Jul-2026, p.94)". It should not say "SMC hedges up to 20% of requirements".
2. The strongest hook. SMFB's FY2025 17-A (PDF p.200, notes p.105) says: "As of December 31, 2025 and 2024, the Group has no outstanding bought and sold options covering its wheat and soybean meal requirements." SMFB's 2Q-2026 17-Q gives no figure at all for commodity options outstanding at 30-Jun-2026. Wheat and SBM futures, swaps and forwards are never given a notional, either at SMC or at SMFB. Call them 'undisclosed', not 'zero'.
3. Trades are executed centrally. SMC's 17-Q (2Q-2026, p.38) says "The Parent Company enters into commodity derivative transactions on behalf of its subsidiaries to reduce cost by optimizing purchasing synergies within the Group and managing inventory levels of common materials." SMFB says it hedges "through SMC" (futures, swaps, options). The instruments listed cover fuel oil, crude oil, coal, aluminum, soybean meal and wheat.
4. Commodity derivatives get no hedge accounting at either level. SMC's cash-flow-hedge table (2Q-2026, p.52) holds only FX non-deliverable call spreads (US$1,715M), interest-rate options (US$1,275M) and JPY swaps/options (JPY61,600M), all on borrowings. Commodity derivatives are 'freestanding': marked to market straight through the income statement. The only commodity position SMC quantifies is fuel-oil swaps: 61.0M bbl at 30-Jun-2026, down from 116.5M bbl at 31-Dec-2025.
5. SMC's FX book at 30-Jun-2026 (latest filed, US$ millions):
   - currency forwards US$1,244, after US$1,800 at 31-Mar-2026 and US$1,322 at 31-Dec-2025;
   - currency options US$2,178, after US$2,390 and US$1,003;
   - embedded forwards US$187;
   - interest-rate swaps US$375.
   The US$1,531M figure in the profile is the 30-Sep-2025 forwards number and is stale. The book has moved from forwards toward options: options were US$311M in Sep-2025 and US$2,178M in Jun-2026.
6. SMC's 1H-2026 consolidated net income was P37,674M, down 44% from P66,767M. Net income attributable to the parent was P11,092M, down 73%. The 17-Q blames a net FX loss plus the one-off 2025 revaluation gain of P21,933M. Commodity hedges are not hedge-accounted, so any wheat/SBM hedge would hit the income statement directly.
7. The SMFB 1H-2026 sign: the profile's -4% is CORRECT. SMFB's 17-Q (CR06239-2026, PDF p.50-51): "consolidated net income amounted to P22,052 million, reflecting a 4% decline". Income from operations was also -4% (P28,811M vs P30,041M). The BusinessWorld 6-Aug-2026 headline "SMFB first-half earnings climb 4% to P22.1B" has the sign wrong; Inquirer, Tribune, Manila Bulletin and GMA all report a decline. Keep the -4% and swap the citation to the 17-Q. For 9M-2026, BusinessWorld (4-Nov-2026), Philstar and Inquirer all report SMFB net income -9% to P30.6B.
8. People. Bryan U. Villanueva has been SVP and CFO of SMC since 1-Feb-2025 and a director since 10-Jun-2025 (prospectus PDF p.278; latest primary source dated 6-Jul-2026). Joseph N. Pineda is SVP, Deputy CFO and Treasurer. Susan Y. Yu is SVP and Head of Corporate Procurement (p.280): a likely sponsor or gatekeeper for the pitch. At SMFB, Monica L. Ang-Mercado is Treasurer, CFO and Chief Risk Officer, and John Paul L. Ang is President and CEO (17-C of 3-Jun-2026).
9. Not done: SMC's 3Q-2026 17-Q is not yet filed; by last year's pattern (14-Nov-2025) it should land around 14-Nov-2026, possibly during interview week. The SAP S/4HANA / Ariba / IBP check and the search for public CFO statements could not be run because the session's web-search budget was used up. SMC's FY2025 17-A is over 10 MB and was not fetched; its 31-Dec-2025 figures come from the comparative columns in the 2Q-2026 17-Q.

### Key numbers
- SMFB stated hedge ceiling, wheat and SBM: up to 20% of wheat and soybean meal requirements (SMFB only) % of requirements [high] SMC Preliminary Prospectus, Series 2-V/W/X Preferred Shares, printed p.94: https://www.sanmiguel.com.ph/storage/files/reports/Annex_A-2_San_Miguel_Corporation_-_Prospectus_-_Series2-V,_Series_2-W,_Series_2-X_Preferred_Shares_(2026-07-06).pdf
- SMFB wheat/SBM options outstanding: none (nil) at 31-Dec-2025 and 31-Dec-2024 notional [high] SMFB SEC 17-A FY2025 (CR02717-2026), PDF p.200 / notes p.105
- SMC fuel-oil swap notional: 61.0 million barrels (116.5 (Dec-25) → 91.8 (Mar-26) → 61.0 (Jun-26)) [high] SMC 17-Q 2Q-2026 (CR06190-2026) PDF p.54-55
- SMC currency forwards notional: 1,244 US$ million (1,322 (Dec-25), 1,800 (Mar-26); 1,531 was the Sep-25 figure) [high] SMC 17-Q 2Q-2026 PDF p.54; 3Q-2025 17-Q PDF p.57
- SMC currency options notional: 2,178 US$ million (1,003 (Dec-25), 2,390 (Mar-26), 311 (Sep-25)) [high] SMC 17-Q 2Q-2026 PDF p.54
- SMC FX non-deliverable call spreads (cash-flow hedge): 1,715 US$ million (1,015 at Dec-25) [medium] SMC 17-Q 2Q-2026 PDF p.52
- SMC interest-rate options (cash-flow hedge): 1,275 US$ million [medium] SMC 17-Q 2Q-2026 PDF p.52
- SMC embedded currency forwards: 187 US$ million [high] SMC 17-Q 2Q-2026 PDF p.55
- SMC MTM gain (loss) on freestanding and embedded derivatives: 2,239 (1H-2026) vs (2,853) (1H-2025) PHP million [high] SMC 17-Q 2Q-2026 PDF p.55
- SMC consolidated net income 1H-2026: 37,674 (-44% vs 66,767) PHP million [high] SMC 17-Q 2Q-2026 PDF p.64-65
- SMC net income attributable to parent 1H-2026: 11,092 (-73% vs 40,780) PHP million [high] SMC 17-Q 2Q-2026 PDF p.64
- SMC net FX loss 1H-2026: ~16.5 PHP billion [medium] investing.com earnings-call transcript (secondary): https://www.investing.com/news/transcripts/earnings-call-transcript-san-miguel-posts-h1-2026-core-profit-jump-shares-slip-93CH-4862401
- SMFB net income 1H-2026: 22,052 (-4% vs 22,964) PHP million [high] SMFB 17-Q 2Q-2026 (CR06239-2026) PDF p.50-51
- SMFB income from operations 1H-2026: 28,811 (-4% vs 30,041) PHP million [high] SMFB 17-Q 2Q-2026 line 2094 / segment table line 559
- SMFB net income 9M-2026: 30.6 (-9%) PHP billion [medium] BusinessWorld 2026-11-04; Philstar 2026-11-06; Inquirer
- SMFB implied 3Q-2026 net income: ~8.5 (≈-20% YoY) PHP billion [low] Derived: 30.6 − 22.05; 3Q-2025 ≈ 30.6/0.91 − 22.96
- SMC CFO: Bryan U. Villanueva, SVP–CFO since 2025-02-01, director since 2025-06-10 [high] SMC Preliminary Prospectus PDF p.278
- SMFB CFO/CRO: Monica L. Ang-Mercado (Treasurer, CFO and Chief Risk Officer) [high] SMFB SEC 17-C, 3-Jun-2026 (organizational meeting)

### Recommendations
- Rewrite the pitch claim as: 'SMFB generally hedges up to 20% of its wheat and soybean meal requirements (SMC preliminary preferred-share prospectus, 6-Jul-2026, p.94)'. Do not attribute it to SMC group-wide or to all requirements.
- Lead the CFO hook with the contrast between that ceiling and the SMFB FY2025 17-A line 'no outstanding bought and sold options covering its wheat and soybean meal requirements' (31-Dec-2024 and 31-Dec-2025, p.200). Frame it as visibility/governance ('undisclosed'), not 'unhedged', because physical 1-5 year formula-priced supply contracts may provide economic cover.
- Fix smc-profile: keep SMFB 1H-2026 net income at -4% (P22,052M vs P22,964M) but replace the BusinessWorld 6-Aug-2026 citation (wrong-sign headline) with SMFB 17-Q CR06239-2026 p.50-51, plus Tribune or Inquirer. Add 9M-2026 -9% to P30.6bn (BusinessWorld 4-Nov-2026).
- Update the FX book to 30-Jun-2026: forwards US$1,244M, options US$2,178M, cash-flow-hedge call spreads US$1,715M, embedded forwards US$187M. Drop the stale Sep-2025 US$1,531M figure and note the shift from forwards toward options.
- Check the SMC 3Q-2026 17-Q on or after about 14-Nov-2026 (it may land during interview week). Pull the 30-Sep-2026 forwards, options and fuel-oil notionals and any wheat/SBM line, and refresh the demo numbers.
- Build into the module: (a) a group coverage dashboard (physical forwards + derivatives vs 12-month requirement by commodity and business unit); (b) an IFRS 9 hedge-documentation pack, since commodity hedges are currently not hedge-accounted and MTM hits P&L; (c) policy-limit engine with configurable min/max cover bands, e.g. 0-20% derivative ceiling for wheat/SBM matching the stated SMFB policy; (d) segregation-of-duties approvals, because SMFB's CFO is also its CRO.
- Map stakeholders: Bryan U. Villanueva (SMC CFO, ex-Goldman/UBS/StanChart, so lead with risk/return and capital language); Susan Y. Yu (SVP, Head of Corporate Procurement, likely operational sponsor); Joseph N. Pineda (Deputy CFO/Treasurer, owns the FX book); Monica L. Ang-Mercado (SMFB CFO/CRO); the Food-division Business Procurement Group.
- Keep the module ERP-agnostic (CSV/API ingestion of POs, contracts, inventory, hedges) until SMC's ERP stack is confirmed. Ask directly in the meeting.
- Optionally download the SMC FY2025 17-A in page ranges or via the PSE Edge viewer (disclosure 1337-2026 / 1338-2026) to confirm whether the parent annual report quantifies any wheat/SBM position. The 17-Q comparatives suggest it does not.

### Gaps
- SMC 3Q-2026 17-Q (30-Sep-2026) not yet filed/found as of 2026-11-08; expected ~14-Nov-2026 based on the 14-Nov-2025 filing date of the 3Q-2025 17-Q.
- SMC FY2025 17-A not fetched (over 10 MB at both sanmiguel.com.ph and the PDS mirror). 31-Dec-2025 figures were taken from the 2Q-2026 17-Q comparative columns. The 17-A notes may hold more (e.g. a commodity options sentence at parent level) that was not seen.
- The final (non-preliminary) July-2026 preferred-share prospectus was not located; the 'up to 20%' wording was checked only in the preliminary version dated 2026-07-06. Older prospectuses carry similar wording (search snippets only).
- Wheat/SBM futures, swaps and forwards notionals are not disclosed at SMC or SMFB in any document checked. Whether they are nil or merely immaterial/undisclosed cannot be determined. Physical own-use supply-contract volumes are not disclosed.
- Whether SMFB had freestanding commodity options outstanding at 30-Jun-2026: the 17-Q is silent; nil/immaterial is inferred from the fair-value balance matching the embedded forwards (medium confidence).
- BusinessWorld 6-Aug-2026 article body returned HTTP 403; the wrong-sign reading rests on the headline plus a search-engine summary, checked against the 17-Q.
- SMFB 9M-2026 figures (-9%, P30.6bn) are press-only; the SMFB 3Q-2026 17-Q was not obtained. Derived 2Q/3Q quarterly figures are arithmetic estimates.
- SMC FX loss of ~P16.5bn in 1H-2026 and core NI P54.2bn (+48%) come from a secondary earnings-call transcript; the 17-Q text confirms an FX loss but the amount was not extracted.
- Public statements by Bryan U. Villanueva or Monica L. Ang-Mercado on procurement, commodities or digital transformation were NOT searched: the session's web-search budget (200 calls shared across agents) ran out.
- SAP S/4HANA / Ariba / IBP usage at SMC NOT verified, for the same reason; no mention found in the downloaded filings.
- Villanueva's CFO status is confirmed only to 6-Jul-2026 (prospectus); no later officer-change check was possible.

---

## fill:Live data endpoints and release calendar — Gap Fill #7: Live data endpoints and release calendar for the demo week (WASDE, Yahoo contracts, FAS PSD codes, PSA OpenSTAT tables, CFTC COT codes). Probed 2026-11-07 19:07 to 19:13 UTC

I tested every endpoint live with GET requests on 2026-11-07, 19:07 to 19:13 UTC (Sunday 2026-11-08 in Manila). Four of the five items pass. One passes with caveats: the FAS ESR codes and the PSA latest periods are still unverified.

1. WASDE. The November 2026 report is out on Tuesday 2026-11-10 at 12:00 ET, the same time as NASS Crop Production. That is 17:00 UTC, or 01:00 Wednesday 11 Nov in Manila. If the CFO meeting is during Manila business hours on Mon–Tue 9–10 Nov, the November WASDE will not exist yet. The live "does this window still hold" check can only run from the morning of Wed 11 Nov in Manila. Before that, run it on WASDE-676 (October, released 2026-10-09) and say so on screen.
2. WASDE files. The direct files follow the pattern https://www.usda.gov/oce/commodity/wasde/wasde{MMYY}.{xml|txt|pdf|xls}. wasde1026.xml returns 200 (3.57 MB). wasde1126.xml currently returns a 302 to /please_wait/apology.htm, and wasde1126.txt returns HTTP 200 with a 'This file is not yet available' page. So 'not released' does NOT show up as a 404. A naive fetcher will ingest HTML on demo day.
3. Consolidated CSV. The pattern https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv returns 200 for 2026-07, -08, -09 and -10. It returns 404 for 2026-06 (a v2 revision month) and for 2026-11 (not yet posted; USDA posts it the day after release). Each file holds ONE report only (5,054 rows, all 'October 2026'). That contradicts CommodityFutures DATA_SOURCES.md section 3a, which says each file holds the full history since 2010. The ESMIS fallback works (release-files/796099/wasde1026.xml returns 200), but the numeric folder ID changes every release, so it has to be scraped.
4. usda.gov blocks non-browser user agents: WebFetch got 403 on every usda.gov page, while curl with a Chrome UA got 200. The Paloma fetcher must send a browser UA.
5. Yahoo. All six listed-month symbols resolve as instrumentType FUTURE. Last prices on 2026-11-06: ZCZ26.CBT 441.50 c/bu, ZCH27.CBT 455.25 c/bu, ZMF27.CBT USD 319.70/short ton, KEH27.CBT 639.75 c/bu, ZWH27.CBT 602.75 c/bu, SBH27.NYB 18.25 c/lb. Bonus checks: ZMH27.CBT 321.20 and ZC=F 441.50 (equal to ZCZ26).
6. FAS PSD. Codes verified from the authoritative bulk file psd_alldata.csv (file date 2026-10-29): Corn 0440000, Wheat 0410000, Meal Soybean 0813100, Barley 0430000, Sugar Centrifugal 0612000, Oil Palm 4243000. Extras: Rice Milled 0422110, Soybeans 2222000, Coffee Green 0711100, NFDM 0224200. Philippines is Country_Code 'RP'. Both PSD APIs need a key: api.fas.usda.gov returns API_KEY_MISSING (api.data.gov key), and apps.fas.usda.gov/OpenData returns 'Bad API Key' (API_KEY header). The bulk zips need no key and are the best demo source.
7. PSA OpenSTAT. Exact table IDs found: swine inventory DB/2E/LP/INV/NEW/0032E4FINS0.px; chicken inventory (broiler, layer, native, gamefowl) 0042E4FINC2.px; layer flock 0142E4FINC3.px; livestock and poultry farmgate prices DB/2M/NFG/0032M4AFN10/11/12.px; cereals farmgate prices including yellow corn (Commodity=3) 0032M4AFN01.px. The inventory and livestock-farmgate tables were updated 2026-11-06 and the cereals table 2026-10-30. The exact latest period could not be read, because PxWeb data queries need POST. My inference (medium confidence) is inventory as of 01 Oct 2026 (Q3 cycle) and farmgate prices through Sep 2026.
8. CFTC. All five codes match on dataset 72hh-3qpy, latest report_date 2026-11-03: 002602 CORN CBOT, 001602 WHEAT-SRW CBOT, 001612 WHEAT-HRW CBOT, 026603 SOYBEAN MEAL CBOT, 080732 SUGAR NO. 11 ICE. Wed 11 Nov is Veterans Day, so the next COT release moves from Fri 13 Nov to Mon 16 Nov (CFTC schedule '16*').
9. CommodityFutures defects found: its NASS ASB calendar URL (calendar.ics) now returns 404; its ESR adapter uses the old OpenData host and API_KEY header; its WASDE backfill assumption (full history per file) is wrong.

### Key numbers
- November 2026 WASDE release: 2026-11-10 12:00 ET (17:00 UTC; 2026-11-11 01:00 PHT) [high] https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report ; https://agsist.com/usda-calendar
- NASS Crop Production release: 2026-11-10 12:00 ET; next 2026-12-10 [high] https://esmis.nal.usda.gov/publication/crop-production
- Latest WASDE: WASDE-676, released 2026-10-09 12:00 ET [high] https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-10.csv
- US corn 2026/27 ending stocks (Oct WASDE): 1849 million bu [high] oce-wasde-report-data-2026-10.csv; wasde1026.txt
- US corn 2026/27 season-average farm price (Oct WASDE): 4.70 USD/bu [medium] https://www.usda.gov/oce/commodity/wasde/wasde1026.txt
- Rows per consolidated WASDE CSV: 5054 (single report only) [high] oce-wasde-report-data-2026-10.csv and -2026-08.csv
- ZCZ26.CBT last: 441.50 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZCZ26.CBT
- ZCH27.CBT last: 455.25 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZCH27.CBT
- ZMF27.CBT last: 319.70 USD/short ton [high] https://query1.finance.yahoo.com/v8/finance/chart/ZMF27.CBT
- KEH27.CBT last: 639.75 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/KEH27.CBT
- ZWH27.CBT last: 602.75 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZWH27.CBT
- SBH27.NYB last: 18.25 US cents/lb [high] https://query1.finance.yahoo.com/v8/finance/chart/SBH27.NYB
- PSD codes: Corn 0440000; Wheat 0410000; Meal Soybean 0813100; Barley 0430000; Sugar Centrifugal 0612000; Oil Palm 4243000; Rice Milled 0422110; Soybeans 2222000; Coffee Green 0711100; NFDM 0224200; Philippines = RP [high] https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip (psd_alldata.csv dated 2026-10-29)
- Philippines corn imports MY2026/27 (PSD): 3000 (TY 3200); consumption 10900; feed 6600; production 7850 1000 MT [high] psd_alldata.csv vintage 2026-10
- Philippines wheat imports MY2026/27 (PSD): 7100; consumption 7200; feed 3150 1000 MT [high] psd_alldata.csv vintage 2026-10
- Philippines soybean meal imports MY2026/27 (PSD): 3850; consumption 3870 1000 MT [high] psd_alldata.csv vintage 2026-10
- Philippines palm oil imports MY2026/27 (PSD): 1300; consumption 1410 1000 MT [high] psd_alldata.csv vintage 2026-10
- Philippines sugar MY2026 (PSD): production 1930; imports 321; ending stocks 704 1000 MT [high] psd_alldata.csv vintage 2026-05
- CFTC latest report_date for 002602/001602/001612/026603/080732: 2026-11-03 [high] https://publicreporting.cftc.gov/resource/72hh-3qpy.json
- Next COT release: Mon 2026-11-16 (holiday-delayed) [high] https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm
- PSA swine/chicken inventory tables last updated: 2026-11-06T10:58:25 (latest period inferred 01 Oct 2026) [medium] https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW
- PSA cereals farmgate (yellow corn) last updated: 2026-10-30T10:06:08 (latest month inferred Sep 2026) [medium] https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG

### Recommendations
- Demo framing: the November WASDE goes live at 01:00 PHT on Wed 11 Nov. If the CFO meeting is on Mon or Tue, run the 'does this window still hold' check on WASDE-676 (October) and show the pre-registered trigger, e.g. 'if US corn 2026/27 ending stocks come in below X million bu, the March-27 buy window is re-scored'. Schedule an automatic re-run at 01:05 PHT on 11 Nov, so a follow-up email can show the live update.
- WASDE fetcher chain: (1) usda.gov/oce/commodity/wasde/wasde1126.xml, polled from 11:59:30 ET, with a Chrome User-Agent. (2) If that fails, scrape esmis.nal.usda.gov/publication/world-agricultural-supply-and-demand-estimates for the new release-files/{ID}/wasde1126*.xml, allowing a v2 suffix. (3) Next day, fetch oce-wasde-report-data-2026-11.csv. Treat a 302 to apology.htm, the 'not yet available' body, a non-XML/CSV content type, or a 404 as NOT RELEASED. Never parse an HTML body.
- Build WASDE vintage history by iterating every month's CSV (tolerating 404 months such as 2026-06) or the per-release XML. Do not assume a single full-history file. Correct CommodityFutures DATA_SOURCES.md §3a and the backfill in lib/data/usda-wasde.ts when porting.
- Requirements forecast: use the PSD bulk zips (no key; psd_grains_pulses_csv.zip plus psd_oilseeds_csv.zip, or psd_alldata_csv.zip for sugar, palm oil and coffee), filtered to Country_Code=RP. Store the Calendar_Year-Month vintage so forecast-revision error can be tracked. Register for an api.fas.usda.gov key in parallel for the 90-day build.
- PSA drivers: add a server-side PxWeb client that POSTs json-stat2 queries to 0032E4FINS0 (swine, Classification 0, Geo 608), 0042E4FINC2 (Animal Type 1 broiler, 2 layer), 0032M4AFN12 (Type 3 hog, 4 broiler) and 0032M4AFN01 (Commodity 3 yellow corn, Geo 000000000). Normalize the two different national geocodes.
- Yahoo: use the listed-month symbols (.CBT for ZC/ZW/KE/ZM, .NYB for SB) for the forward-curve strip. Convert units explicitly (USX to USD; SBM is USD per short ton). Cache a timestamped last-good snapshot for demo day and label it with a stale/as-of chip.
- CFTC: add 002602, 001602, 001612, 026603 and 080732 to the existing Paloma server/macro/cot.ts disaggregated config. Expect the next release on Mon 16 Nov, not Fri 13 Nov.
- Fix or replace the dead NASS ASB calendar URL (calendar.ics returns 404) used by CommodityFutures lib/data/usda-asb.ts. Until it is fixed, hard-code the 2026–27 WASDE and Crop Production dates in a release-calendar table.

### Gaps
- ESR (weekly export sales) commodity codes NOT verified: both FAS APIs require a key and the public esrquery page returns 404.
- PSA latest data period NOT verified: PxWeb v1 data retrieval needs a POST and the task was GET-only. 01 Oct 2026 for inventory and Sep 2026 for farmgate prices are inferred from 'updated' timestamps (medium confidence).
- The api.fas.usda.gov header name (X-Api-Key vs api_key query) comes only from a third-party wrapper doc (agrobr.dev), not from an FAS primary doc.
- The WASDE historical landing page (usda.gov/oce/commodity-markets/wasde/historical-wasde-report-data) returned 403 even with a browser UA, so I could not check whether a separate full-history download exists.
- The FAS weekly Export Sales release date in the Veterans Day week (normally Thu 12 Nov 08:30 ET) is not verified.
- The November WASDE number (677) is inferred from the sequence, not verified.
- Malt (HS 1107) import volumes, the main brewing input, are not in PSD; PSD barley for the Philippines is only 30 kt of feed use.
- The September 2026 corn ending-stocks figure (1,567 million bu) came from a small-model reading of the TXT file and was not cross-checked against the -09 CSV.
- The web search budget ran out midway, so some calendar facts (ESR holiday shift, PSA release schedule) could not be triangulated with a second source.
- The Yahoo chart API is unofficial, and its availability on the demo day cannot be guaranteed.
