# code:cf-inventory

## Title
CommodityFutures (CF) reuse inventory for the Paloma "Commodity Procurement" module

## Summary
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

## Key numbers
- CF instruments in store: 671 instruments (607 seasonal) [high] C:\Development Projects\CommodityFutures\data\store.json (instruments.length); FableMasterTodo.md as of 2026-07-30
- CF store data asOf (staleness vs 2026-11-08): 2026-07-30 date (~101 days stale) [high] data/store.json asOf; data/instruments/ZC.out.json last bar as of 2026-11-08
- Root commodities in SPECS: 22 roots [high] lib/universe/specs.ts as of 2026-07-05
- ZC.out history: 4171 bars (2010-06-07 to 2026-07-30) [high] data/instruments/ZC.out.json as of 2026-07-30
- SB.out (ICE sugar) history: 1877 bars (2018-12-24 to 2026-07-29) [high] data/instruments/SB.out.json as of 2026-07-29
- ICE IFUS.IMPACT licensed history floor: 2018-12-23 date [high] scripts/probe-ice.ts run, FableMasterTodo.md D5a; lib/universe/seasonal.ts PRODUCTS as of 2026-07-02
- Softs seasonal spreads in store: 0 instruments [high] ls data/instruments | grep (SB|KC|CC|CT).seas as of 2026-07-30
- OOS-passed instruments: 137 of 671 [medium] FableMasterTodo.md 'FINAL PIPELINE COMPLETE' (documented, not recomputed) as of 2026-07-04
- ML label-permutation gate p-value: 0.024 p (realAUC 0.65 vs perm95 0.54, N_PERM=40) [medium] FableMasterTodo.md (documented, not recomputed); scripts/ml/pipeline.py as of 2026-07-04
- QT gate ablation on full universe: OU -$83/trade; carry -$31/trade [medium] FableMasterTodo.md (documented, not recomputed) as of 2026-07-04
- Daily incremental Databento cost: ~0.001 USD/day [medium] DATA_SOURCES.md; scripts/backfill-incremental.ts as of 2026-06-22
- Full per-contract OHLCV+OI re-pull estimate: ~3.75 USD [medium] DATA_SOURCES.md §1a as of 2026-06-24
- AI artifacts on disk: 21 briefs + 315 analysis files [high] data/research, data/analysis; ZC brief asOf 2026-07-31 generatedBy ai-analyst skill as of 2026-07-31
- Stored fundamental releases in store index: 1090 rows [high] data/store.json funds as of 2026-07-30
- CF data folder size: 334 MB [high] du -sh data as of 2026-11-08
- Leg maps: 59 files (incl. ZM.c.0 only for ZM) [high] data/legmaps as of 2026-07-30
- CF lib non-test LOC: 11351 LOC [high] wc -l lib/**/*.ts (non-test) as of 2026-11-08
- CF lib files with same-named port in Paloma server/: ~60 of 99 [medium] basename match CF lib vs Paloma/server as of 2026-11-08

## Recommendations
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

## Gaps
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

## Reusable
- [copy-code] Contract expiry rules (grains, softs) + ICE raw-symbol builder + decade-safe CME pull window — C:\Development Projects\CommodityFutures\lib\universe\contracts.ts (403 LOC); already in C:\Development Projects\Paloma\server\quant\universe\contracts.ts (398 LOC) (none declared (private, same author)): Already ported. Extend Paloma shared/universe.ts with ZC/ZW/ZS/ZM/KE and SB/KC/CC roots and call contractExpiry/rawSymbolFor from the procurement contract calendar.
- [copy-code] Contract specs + commodity descriptions for grains and softs — C:\Development Projects\CommodityFutures\lib\universe\specs.ts (388 LOC) (none declared (private, same author)): Copy the ZC/ZW/ZS/ZM/SB/KC/CC/CT entries and DESCRIPTIONS into Paloma shared/universe.ts product rows, plus bu↔mt conversion constants.
- [copy-code] Roll maps (instrument_id → real contract per date) — C:\Development Projects\CommodityFutures\lib\universe\rollmap.ts (119 LOC) + lib\data\databento.ts resolveSymbols/decodeSymbologyResolve (none declared (private, same author)): Port into server/procurement or server/marketdata so every hedge or purchase window names the actual delivery-month contract; store segments in SQLite.
- [copy-code] Multi-dataset grouping seam (GLBX vs IFUS) — C:\Development Projects\CommodityFutures\lib\universe\datasets.ts (48 LOC) (none declared (private, same author)): Copy groupByDataset into Paloma ingest so CBOT and ICE pulls are estimated and fetched per dataset against one budget.
- [port-pattern] ICE probe + softs specific-contract backfill runbook — C:\Development Projects\CommodityFutures\scripts\probe-ice.ts (127), scripts\backfill-softs.ts (225); stitcher already in Paloma server\quant\data\stitch.ts (none declared (private, same author)): Re-implement as a Paloma job on DatabentoClient: free estimate, then per-contract cache, then stitchContinuous, then SQLite bars.
- [copy-code] USDA NASS QuickStats parser/fetcher — C:\Development Projects\CommodityFutures\lib\data\usda-nass.ts (194 LOC; parseNassMonthly, fetchNassRecords) (none declared (private, same author)): Port the parse/fetch for Grain Stocks and Crop Progress series and keep raw levels; drop normalizeNassYoY (full-sample leak). Key USDA_NASS_API_KEY.
- [copy-code] WASDE consolidated CSV parser — C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts (185 LOC; parseCsv, parseWasde, fetchWasdeFundamental) (none declared (private, same author)): Port parseCsv/parseWasde and extend WasdeSelect to multiple attributes (Production, Exports, Ending Stocks, Total Use → stocks-to-use) and world regions; add URL fallback and caching.
- [copy-code] FAS Export Sales parser — C:\Development Projects\CommodityFutures\lib\data\fas-esr.ts (107 LOC) (none declared (private, same author)): Port parseEsrSeries/fetchEsrFundamental, confirm commodity codes, and include country-level rows (Philippines as a buyer of US wheat and SBM).
- [copy-code] NASS ASB release-calendar (.ics) parser — C:\Development Projects\CommodityFutures\lib\data\usda-asb.ts (113 LOC) (none declared (private, same author)): Copy for an event calendar (WASDE, Grain Stocks, Prospective Plantings dates) and for exact publication-time gating.
- [copy-code] Derived ratio series (hog-corn, cattle-corn) — C:\Development Projects\CommodityFutures\lib\data\derived-ratios.ts (46 LOC) (none declared (private, same author)): Copy for feed-margin indicators (hog:corn, broiler feed cost index) on the procurement dashboard.
- [port-pattern] Publication-order composite of fundamentals — C:\Development Projects\CommodityFutures\lib\data\standardize.ts (105 LOC; compositeFundamentals) (none declared (private, same author)): Reuse the publication-order blending logic. Replace standardizeLevels with an expanding-window version first (confirmed look-ahead in scaling).
- [copy-code] Seasonality + purchase-window analytics — Paloma\server\quant\seasonality\{monthlyReturns,findWindows,windowStats,perYear,envelope}.ts (ported from CF lib/seasonality) (none declared (private, same author)): Run on delivery-month outright series to rank buying windows; validate via walkForwardSeasonal plus regimeRobustness.
- [copy-code] Carry / term-structure read and OU reversion timing — Paloma\server\quant\engine\carry.ts (131), ou.ts (128) (ported) (none declared (private, same author)): Contango vs backwardation picks prompt vs deferred cover and the carrying cost; expectedReversionDays gives a timing hint.
- [port-pattern] Six-lens decision/conviction/trap assembler — Paloma\server\quant\engine\decision.ts (212) (ported from CF) (none declared (private, same author)): Re-target the lenses to procurement (price forecast, seasonality, fundamentals, volatility, ML, AI) to output buy-now / layer / wait with conviction and a trap flag.
- [port-pattern] Validation metrics, walk-forward, regime windows, simulation replay — Paloma\server\quant\validation\{metrics,walkForward,regimes,costModel,qtGates}.ts + simulation\engine.ts (ported) (none declared (private, same author)): Base for backtesting procurement policies (AI-timed vs ratable vs budget) and for regime-split error reporting; add new forecast-error metrics.
- [copy-code] Research-gap detector (self-healing analysis) — C:\Development Projects\CommodityFutures\lib\opportunities\gaps.ts (102 LOC) (none declared (private, same author)): Copy to flag stale prices, fundamentals, ML or AI per commodity on the procurement screen (explicit gaps, no placeholders).
- [port-pattern] SignalAnalysis / ResearchBrief AI schemas + ai-analyst skill — C:\Development Projects\CommodityFutures\lib\ai\types.ts (55), .claude\skills\ai-analyst\SKILL.md (138), scripts\ai-regen.ts (112) (none declared (private, same author)): Model a ProcurementWindowCheck schema on SignalAnalysis and run it through Paloma server/ai (sourcing allow-list); port the skill as a procurement-analyst skill for dev deep runs.
- [copy-code] Markdown→PDF and screenshot-driven guide generator — C:\Development Projects\CommodityFutures\scripts\md2pdf.ts (140), generate-guide.ts (170), guide-content.ts (624) (none declared (private, same author)): Copy md2pdf for the CFO pack and docs; port the Section/Shot content model with data-guide anchors for the per-feature illustrated user guide.
- [copy-code] Atomic file writes + PID locks — C:\Development Projects\CommodityFutures\lib\persistence\locks.ts (107 LOC) (none declared (private, same author)): Copy for ML artifact and report-file writes from Paloma jobs (Windows EPERM retry included).
- [copy-code] Technical analytics (RSI, ATR, ADX, MACD, opinion, pivots) — C:\Development Projects\CommodityFutures\lib\analytics\{technicals 361, opinion 283, cheatsheet 324, contract 286, studies 61}.ts (none declared (private, same author)): Optional context panel per contract; pure functions copy directly.
- [reference-only] IB Client Portal safety patterns — C:\Development Projects\CommodityFutures\lib\broker\{ib-config,ib-orders,placements}.ts (none declared (private, same author)): Reference only for a future hedge-ticket flow (paper assertion, confirm literal, idempotency journal); never live-verified.
- [port-pattern] Honest caveats list — C:\Development Projects\CommodityFutures\scripts\_notes.ts (STORE_NOTES) (none declared (private, same author)): Template for a procurement Caveats panel (proxy assumptions, ICE floor, roll artifacts, modeled-data disclosures).

## Report
# CommodityFutures (CF) → Paloma Commodity Procurement: reuse inventory

Scope: read-only inventory of `C:\Development Projects\CommodityFutures` (Next.js 16.2.9, React 19.2.4, zod ^3.24, postgres ^3.4.9, docx ^9.7.1, undici ^7). Last commit **3263be3, 2026-07-05**. 143 commits. LOC counts come from `wc -l`. CF has no LICENSE file; it is private and by the same author.

Paloma comparison target: `C:\Development Projects\Paloma` (Express 5.2.1, better-sqlite3 12.11, zod ^4.6.5, Playwright, no docx dependency).

Fit ratings: **copy-code** (lift with little change), **port-pattern** (re-implement the design on Paloma's stack), **reference-only**.

Caveat on the numbers: OOS counts, ML gate and ablation results below are **as documented** in `FableMasterTodo.md` (2026-07-04). I did not recompute them.

---

## 1. UNIVERSE

### Files
- `lib/universe/specs.ts` (388 LOC): `SPECS`, `getSpec()`, `DESCRIPTIONS`, `getDescription()`. Static exchange metadata.
- `lib/universe/registry.ts` (418): `REGISTRY: Instrument[]`, `getInstrument`, `allSymbols`. It also defines the fundamentals matrix (`FundamentalRef` constants).
- `lib/universe/seasonal.ts` (191): `PRODUCTS: ProductDef[]` (dataset, `dataStart`, `seasonal`, `maxSeasonalGapMonths`), `consecutiveSeasonalSpecs`, `allPairsSeasonalSpecs`, `SEASONAL_SPECS`, `isYearCrossingSeasonal`.
- `lib/universe/datasets.ts` (48): `GLBX = "GLBX.MDP3"`, `IFUS = "IFUS.IMPACT"`, `groupByDataset()`.
- `lib/universe/contracts.ts` (403):
  - `monthCode`, `codeToMonth`, `contractSymbol`, `rawToContractSymbol`;
  - `contractPullWindow` (decade-safe ~10-month window);
  - `contractExpiry(product, month, year)` → `{lastTrade, firstNotice, cashSettled, note}`;
  - `rawSymbolFor(p, month, year)`;
  - `expandContracts`.
- `lib/universe/rollmap.ts` (119): `buildLegSegments`, `mergeLegSegments`, `resolveLegAt`, `resolveContracts`, `directionSign`. This is what names the real contract behind a continuous leg.

### Roots in SPECS (22)

| Group | Root | Exchange / dataset | Size | Unit | Tick / $tick | $/pt | Listed months |
|---|---|---|---|---|---|---|---|
| Meats | LE | CME / GLBX | 40,000 lb | ¢/lb | 0.025 / $10 | 400 | G J M Q V Z, cash-settled |
| | GF | CME | 50,000 lb | ¢/lb | 0.025 / $12.5 | 500 | F H J K Q U V X, cash-settled |
| | HE | CME | 40,000 lb | ¢/lb | 0.025 / $10 | 400 | G J K M N Q V Z, cash-settled |
| **Grains** | **ZC** | CBOT / GLBX | 5,000 bu | ¢/bu | 0.25 / $12.5 | 50 | H K N U Z, physical |
| | **ZW** (SRW) | CBOT | 5,000 bu | ¢/bu | 0.25 / $12.5 | 50 | H K N U Z |
| | **ZS** | CBOT | 5,000 bu | ¢/bu | 0.25 / $12.5 | 50 | F H K N Q U X |
| | **ZM** | CBOT | 100 short tons | $/st | 0.1 / $10 | 100 | F H K N Q U V Z |
| Metals | GC SI HG PL | COMEX/NYMEX / GLBX | | | | | |
| Energy | CL NG HO RB | NYMEX / GLBX | | | | | |
| Crypto | BTC MBT ETH | CME / GLBX | | | | | |
| **Softs** | **CT** | ICE US / IFUS | 50,000 lb | ¢/lb | 0.01 / $5 | 500 | H K N V Z |
| | **CC** | ICE US | 10 mt | $/mt | 1 / $10 | 10 | H K N U Z |
| | **KC** | ICE US | 37,500 lb | ¢/lb | 0.05 / $18.75 | 375 | H K N U Z |
| | **SB** | ICE US | 112,000 lb | ¢/lb | 0.01 / $11.2 | 1120 | H K N V |

**Not present anywhere in CF:** KE (KC HRW wheat, important for Philippine milling-wheat pricing), ZL (soy oil), ZO (oats), ZR (rough rice), OJ, palm oil (Bursa FCPO), malting barley, milk powder (SGX/NZX WMP/SMP), robusta (ICE London), white sugar No.5 (ICE London).

**ZM caveat:**
- ZM is in `SPECS`, `contractExpiry` and `COT_MARKETS`.
- It is **not** in `PRODUCTS`, so it gets no seasonal specs and no outright, calendar or butterfly instrument in `REGISTRY`.
- It exists only as the `ZM.c.0` leg of `HE.crush` / `HE.crush.stag`, plus `data/legmaps/ZM.c.0.json`.
- There is no `data/instruments/ZM.*` file and no ZM per-contract file under `data/contracts/`.
- Adding it means one `PRODUCTS` entry plus `outright("ZM",…,100)` and `calendar(...)` in the registry, then a credit-guarded pull.

### Instrument types (REGISTRY)
- `outright` (`<P>.out` = `.c.0`) and `calendar` (`<P>.cal.0-1`).
- `butterfly` (`<P>.fly.0-1-2`, weights +1 −2 +1).
- `crush`:
  - `LE.crush`: 2 LE − 1 GF − 1 ZC, weights $-absorbed (800 / −500 / −50).
  - `HE.crush`: 8 HE − 3 ZC − 1 ZM (3200 / −150 / −100).
  - The `.stag` variants use the `.c.2` deferred output leg.
- `inter`: `HE.LE.inter`, `LE.GF.inter`.
- `seasonal`: `<P>.seas.<F>-<B>`, roll-clean specific-contract spreads, including year-crossing pairs with `backYearOffset:1`.

The store has **671 instruments**, of which **607 are seasonal**.
- Grains (ZC, ZW, ZS) have out/cal/fly series plus 15 ZC, 12 ZW and 30+ ZS seasonal spreads.
- Softs have out/cal/fly only (12 instruments).

**Fundamentals wiring for grains (registry):**
- NASS quarterly stocks: `CORN, GRAIN - STOCKS, MEASURED IN BU`, `WHEAT - STOCKS, MEASURED IN BU`, `SOYBEANS - STOCKS, MEASURED IN BU`.
- WASDE US ending stocks (Corn/Wheat/Soybeans, `signConvention −1`).
- Softs, metals, energy and crypto are price-only by design.
- Derived ratios: cattle-corn (`LE.c.0/ZC.c.0`), hog-corn, corn-feeder. The hog-corn ratio maps directly onto Monterey/B-MEG economics.

### Was the Databento ICE (IFUS) pull proven? Yes, with limits
- `scripts/probe-ice.ts` (127 LOC) is a 5-step stop-gate: entitlement, licensed floor, symbology, free estimate, ≤$1 mini-pull.
  - 2026-07-02 result: **entitled**, floor **2018-12-23**, **continuous stype not supported**.
  - Recorded in `FableMasterTodo.md` D5a and `PRODUCTS`.
- `rawSymbolFor` IFUS branch was verified live 2026-07-02. Format: root padded to 4 + `FM` + month code + 4-digit zero-padded 2-digit year + `!`, e.g. `"CT  FMU0026!"`.
- `scripts/backfill-softs.ts` (225 LOC):
  - free per-year estimates against `--budget` (default $10);
  - per-contract cache in `data/.bars-cache-softs/` (present on disk);
  - `stitchContinuous` / `stitchSegments` → out/cal/fly instruments plus leg maps.
- Commits:
  - `187de53` (2026-07-02) "ICE specific-contract assembly path — verified raw symbology + roll-by-expiry stitcher + backfill (Phase D5b)";
  - `632e441` drops zero-close and UNDEF-sentinel bars;
  - `3247d83` restricts backfill-contracts to GLBX only.
- Data on disk:

| Instrument | Bars | First | Last |
|---|---|---|---|
| SB.out | 1,877 | 2018-12-24 | 2026-07-29 |
| KC.out | 1,705 | 2018-12-24 | 2026-07-29 |
| CC.out | 1,523 | 2018-12-24 | 2026-07-29 |
| CT.out | 1,710 | 2018-12-24 | 2026-07-29 |
| ZC.out | 4,171 | 2010-06-07 | 2026-07-30 |
| ZW.out | 4,096 | 2010-06-07 | 2026-07-30 |
| ZS.out | 4,154 | 2010-06-07 | 2026-07-30 |

- Limits:
  - **0 softs seasonal spreads** (`backfill-seasonal` has a GLBX-only guard).
  - No softs per-contract OHLCV/OI (`data/contracts` covers only BTC CL ETH GC GF HE HG HO LE MBT NG PL RB SI ZC ZS ZW; 83 ZC files).
  - ICE expiry uses rules without the ICE holiday calendar.
  - Softs OOS folds are short (since 2019).

**Staleness:** `data/store.json` asOf **2026-07-30**, against today 2026-11-08. About 3.3 months of incremental bars are missing. The data folder is 334 MB.

---

## 2. DATA ADAPTERS (`lib/data`, 14 test files)

All fetchers use the global `fetch` and read keys through `opts.apiKey ?? process.env.X`. Parsers are pure.

| File (LOC) | Key exports (signature) | Pure? | Env | Tests | Gotchas |
|---|---|---|---|---|---|
| `databento.ts` (326) | `estimateCost(symbols, start, end, opts)→USD` (free `metadata.get_cost`); `getDatasetRange(dataset)`; `fetchDailyOhlcv(symbols,start,end,{dataset,stypeIn,schema,timeoutMs})→DailyBar[]` (JSON-lines `timeseries.get_range`, ohlcv-1d); `decodeOhlcv1d`; `resolveSymbols`/`decodeSymbologyResolve` (instrument_id→raw_symbol); `distinctInstrumentIds`, `assertSingleContract` (decade-collision guard); `buildSpread`; `fetchOpenInterest` + `decodeStatOpenInterest` | decoders pure | `DATABENTO_API_KEY` | 12 | Open interest is `statistics` schema stat_type 9, value in `quantity`, session date in `ts_ref` (ohlcv-1d has volume only). CME raw symbols use a 1-digit year that recycles every 10 years. Licensed end lags real time; clamp it. |
| `combo.ts` (57) | `calendarComboSymbol`, `flyComboSymbol`, `fetchComboLiquidity(symbol,start,end,opts)` | mixed | same | – | 2-leg calendar combos carry native volume; butterfly combos and combo OI do not (probe ≈ $0.0008). |
| `stitch.ts` (82) | `stitchContinuous(contracts, rank)`, `stitchSegments` | pure | – | 6 | Rolls the day after last trade; never fabricates a missing bar. **Already ported to Paloma** (`server/quant/data/stitch.ts`). |
| `combine.ts` (38) | `combineLegs(legs: WeightedLeg[])→SeriesPoint[]` | pure | – | 2 (+crush 3, inter 4) | Crush weights absorb $/pt. ZM trap: $/ton quote, never ×100 twice. Ported. |
| `seasonal.ts` (53) | `assembleSeasonalSpread(spec, years, barsFor)` | pure | – | 5 | Year-crossing spreads pull the back leg from Y+1. Ported. |
| `settle.ts` (36) | `priorSettleReady(nowIso, readyHourCt=8)`, `centralOffsetHours` | pure | – | 5 | CT timezone gating for the daily job. |
| `usda-nass.ts` (194) | `parseNassValue`, `parseNassMonthly(records)→NassObservation[]` (raw levels plus `load_time` pubTimestamp); `normalizeNassYoY(obs, report, sign)`; `fetchNassRecords({shortDesc, aggLevel, years})`; `fetchNassFundamental(q, report, sign, asb?)` | parse pure | `USDA_NASS_API_KEY` | 5 | Using `load_time` as publication time means all history loaded in 2012 shows `pubTimestamp 2012-01-01`; the store has CORN stocks back to **1927** stamped 2012. YoY z-score uses full-sample statistics. |
| `usda-asb.ts` (113) | `parseAsbCalendar(ics)` (RFC-5545), `asbPubTimestamp(events, summaryMatch, loadIso, windowDays=3)`, `fetchAsbCalendar(url)`, `ASB_REPORT_SUMMARY`, `ASB_ICS_URL` | parse pure | `ASB_ICS_URL` | 4 | Only refines a timestamp, never moves it earlier; the network fetch is allowed to fail. |
| `usda-ams.ts` (175) | `parseMarsSeries`, `parseAmsValue/Date`, `normalizeAmsLevel`, `fetchMarsReport`, `fetchAmsFundamental`, `fetchDatamartCutout(q, now)` | parse pure | `USDA_AMS_API_KEY` (legacy) | 9 | The keyed marsapi has **no `LM_` reports** (verified 2026-06); use the public MPR DataMart (reports 2453 beef / 2498 pork, no key). |
| `usda-wasde.ts` (185) | `parseCsv`, `parseWasde(rows,{commodity,attribute,region})→LeveledObs[]` (raw levels, latest market year per report date), `wasdeReleases`, `fetchWasdeFundamental(sel, report, sign, url, now)` | parse pure | `WASDE_CSV_URL` | (external-funds 9) | URL pattern `oce-wasde-report-data-{YYYY-MM}.csv` is fragile: it **404'd / timed out in the 2026-07 run** (FableMasterTodo "RESUME HERE"). The old oce.usda.gov host is dead. Publication time is set to the report date at 00:00. |
| `fas-esr.ts` (107) | `parseEsrSeries(rows, valueField, lagDays=8)`, `esrReleases`, `fetchEsrFundamental(commodityCode, marketYears, report, opts)` | parse pure | `FAS_API_KEY` | (external-funds) | Wired but **not blended into any score**; commodity codes unconfirmed. Endpoint `https://apps.fas.usda.gov/OpenData/api/esr/exports/commodityCode/{c}/allCountries/marketYear/{y}`. |
| `cftc-cot.ts` (248) | `parseCotSeries`, `cotReleases`, `fetchCotFundamental`, `parseCotReport(rows)→CotReport` (all trader categories), `fetchCotReport(market)`, `COT_MARKETS` (ZC "CORN", ZW "WHEAT-SRW", ZS "SOYBEANS", ZM "SOYBEAN MEAL", SB "SUGAR NO. 11", KC "COFFEE C", CC, CT …) | parse pure | `CFTC_APP_TOKEN`, `CFTC_COT_DATASET` (72hh-3qpy) | 4 | Display-only. Market substrings need live verification. Paloma already has a richer `server/macro/cot.ts` (312 LOC). |
| `standardize.ts` (105) | `standardizeLevels(obs, report, sign)`, `compositeFundamentals(streams, report, weights?)` (blends in publication order) | pure | – | 7 | **Confirmed leak:** full-sample mean/std, see §10. |
| `derived-ratios.ts` (46) | `ratioSeries(num, den, …)` | pure | – | 4 | Hog-corn and cattle-corn ratios are directly relevant to SMC's feed margin. |

`.env.example` documents only DATABENTO, NASS, AMS and the IB keys. It omits `OPENROUTER_API_KEY`, `FAS_API_KEY`, `CFTC_APP_TOKEN`, `DATABASE_URL`, `WASDE_CSV_URL` and `ASB_ICS_URL` (documentation gap).

Script-side helpers: `scripts/_util.ts` (98, `fetchWindow` with 1-month chunks, 30 s abort, backoff, skip-on-fail), `backfill.ts` (568), `backfill-incremental.ts` (215, ~$0.001/day), `backfill-contracts.ts` (123, full re-pull ≈ $3.75), `refresh-funds.ts` (175), `daily.ts` (211), and the `*-check.mjs` probes.

**Recommendation:** port the pure parsers (NASS, WASDE, ESR, ASB, Mars/DataMart, ratio) into a new `server/procurement/data/usda/*` on top of Paloma's own Databento client and budget guard (`server/marketdata/databento/{client,cost,ingest,parse}.ts`: `OverBudgetError`, `assertWithinBudget`, `clampRange`) and Paloma's `server/macro/cot.ts`. Do **not** port CF `estimateCost` / `fetchDailyOhlcv`.

---

## 3. ENGINES (v3 / EngineQT / EngineMR) and what Paloma already ported

- **v3 (default):**
  - `scoreAsOf(pairId, AsOfView, Config)` = rolling z (`zscore.ts`) → climatology season factor (`climatology.ts`, per-instrument `seasonalDriftScale`) → fundamentals factor (`fundamentals.ts`, kFund 0.789) → `convergence.ts` → `tiers.ts` (STRONG ≥70 / MODERATE ≥45 / WATCH ≥25 / AVOID override) → gated ML `forecast.ts`.
  - Decision layer: `verdict.ts` (250) BUY/AVOID, conservative vs aggressive.
  - `decision.ts` (212) `assembleDecision`: six-lens conviction and trap detection.
- **EngineQT:**
  - `ou.ts` (128): `ouFit` AR(1) → halfLife/sigmaEq, `ouTradability`, `adaptiveLookback`, `expectedReversionDays`.
  - `carry.ts` (131): `deriveCurve` c0/c1/c2 from stored structures, `carryRead` with slope/regime/percentile/`trending`.
  - `qtScanner.ts` (178), `portfolio.ts` (177, correlation-capped vol-target book).
  - `qtGates.ts` (84): ablation of the gates.
- **EngineMR:**
  - `butterfly.ts` (57), `regimeFilter.ts` (63);
  - expiry-week axis (`seasonality/expiryAxis.ts`), convergence-band windows (`convergenceWindows.ts`);
  - `atypicalYears.ts`, KPI horizons.
  - These are plug-ins toggled in `profiles.ts` (180).
- **What is unique to CF:** registry-driven multi-complex universe; profile-not-fork engine selection; the honest ablation as a deliverable. Documented result: the OU gate costs −$83/trade and the carry veto −$31/trade on the 671-instrument universe; they were kept, not tuned away.

**Port status.** I matched files by name and spot-checked by LOC; the LOC is identical for engine/*, seasonality/*, opportunities/{build,portfolio,qtScanner,tradePlan}.

| Status | CF files |
|---|---|
| Ported to `Paloma/server/quant/` | all of `engine/*` (19 files incl. ou, carry, decision, verdict, profiles); `features/buildAsOf.ts`; all of `seasonality/*` (13); `validation/*` (walkForward 134, flyWalkForward 139, regimes 226, metrics, costModel, capacity, qtGates, atypicalYears, syntheticLiquidity); `simulation/{engine 308, types}`; `opportunities/{build, portfolio, qtScanner, tradePlan}`; `data/{stitch, combine, seasonal}`; `universe/{contracts 398, specs 78 (reshaped), registry 103 (metals-only), seasonal 122}` |
| **Missing in Paloma** | `data/{databento, combo, settle, usda-nass, usda-asb, usda-ams, usda-wasde, fas-esr, cftc-cot, standardize, derived-ratios}`; `universe/{datasets, rollmap}`; `opportunities/gaps.ts`; `analytics/{contract 286, technicals 361, opinion 283, cheatsheet 324, studies 61}`; `broker/*` (8 files, ~1,070 LOC); `core/refresh.ts`; `persistence/{fileStore, locks, pgStore, signalStore}` |

Paloma `server/quant/universe/contracts.ts` still has `contractExpiry` cases for ZC/ZW/ZS/ZM and CT/CC/KC/SB plus the IFUS `rawSymbolFor` branch (line 372). Paloma's `shared/universe.ts` roots are GC MGC SI SIL PL PA HG MHG BTC MBT only, so grains and softs must be added to the shared universe.

**Procurement relevance:** spread mean-reversion is secondary for a buyer. Directly useful pieces:
- `carry.ts` (contango or backwardation decides whether to buy deferred or prompt and the cost of carrying cover);
- `seasonality/monthlyReturns.ts`, `findWindows.ts`, `windowStats.ts` (purchase-month seasonality on outrights);
- `walkForwardSeasonal` (OOS-validated buying windows);
- `ou.ts` (expected reversion days for timing);
- `volatility.ts`;
- `decision.ts` (lens triangulation reused for "buy now / wait / layer").

---

## 4. AI LAYER

- `lib/ai/openrouter.ts` (83): `chat(messages, {model, temperature 0.2, maxTokens 1200})→string|null` (never throws), `extractJson<T>`, `hasOpenRouter`, default model `anthropic/claude-sonnet-4.6` (override `OPENROUTER_MODEL`).
- `lib/ai/types.ts` (55): `ResearchBrief {product, name, asOf, summary, outlook, drivers[{title, detail, sentiment, date, sources[]}], sources[], generatedBy}`, and **`SignalAnalysis {instrumentId, stance buy|avoid, looksLikeBuy, alignsWithFundamentals, thesis, supporting[], risks[], confidence, newsRefs[]}`**.
- **Primary author: the `.claude/skills/ai-analyst/SKILL.md` skill (138 lines).**
  - Phase 1 runs one Claude sub-agent per commodity with WebSearch/WebFetch, 3–6 sources (WASDE, Crop Progress, Export Sales, …), and writes `data/research/<P>.json` and `data/analysis/<id>.json`.
  - Phase 2 is a synthesis agent that writes `_summary.json` (top ideas and top traps).
  - Rules: every claim carries a fetched URL; "defensible both ways"; confidence is calibrated (`high` only when quant, fundamentals and validation agree); at least one risk per analysis; self-healing via `research-one.ts`.
- `scripts/ai-regen.ts` (112): headless OpenRouter fallback with the same output shapes. Its system prompt says "never fabricate a fake URL" but it does **not verify URLs**.
- `scripts/ai-trade.ts` (86): writes `TradeBrief` → `data/trades/<id>.json` for buy-stance ideas.
- `scripts/research-one.ts` (144): runs export-features → ml → validate → analyze `--only <id>` for free. Paid steps are opt-in (`--prices --budget`). The id is regex-guarded before `execSync`.
- `scripts/load-research.ts` (70): upserts into JSONB `artifacts` rows.
- `app/research/page.tsx` renders `ResearchBriefCard`.
- **Cost controls:** key-gated no-op; deliberately one call per product and per instrument; max_tokens 1100–1500. No token or $ budget enforcement in CF.
- Output on disk (2026-07-31): 21 briefs, 315 analysis files. The ZC brief cites the July 10 WASDE (carry-out 2.02 bn bu old crop / 1.79 bn new crop, 183 bpa).

**Paloma is already ahead here.**
- `server/ai/sourcing.ts` (228): URL allow-list = provider-returned citations ∪ app-injected data URLs; `sourced:false` flags.
- `prompts.ts`, `openrouter.ts` (312: streaming, citations, reasoning budget), `repo.ts`/`service.ts` (SQLite-persisted reports), `settings.ts`, `assistant/budget.ts`.

**Reuse plan for an "AI alignment check of a purchase window":**
- Build on Paloma `server/ai`.
- Add a new report kind with a `ProcurementWindowCheck` schema modelled on `SignalAnalysis`: `stance: buy_now|layer|wait`, `looksLikeGoodEntry`, `alignsWithFundamentals`, `risks[]`, `confidence`, sourced `drivers`.
- Inject a live context block: WASDE stocks-to-use, COT managed money, carry, seasonality window stats, price-forecast fan, FX, freight.
- Feed the result into `assembleDecision`'s `AiLens` (already ported) as the advisory sixth lens.
- Port the ai-analyst skill as a procurement-analyst skill for dev-time deep runs.

---

## 5. ML

**CF `scripts/ml`**
- `features.py` (117), `pipeline.py` (529), `run.mjs` (57; interpreter resolution `ML_PYTHON` → venv → PATH), `requirements.txt` (numpy, pandas, scikit-learn).
- Features: `z, mom5, mom20, vol20, doy_sin, doy_cos` plus engine features exported by `scripts/export-features.ts` (`seasonFactor, fundFactor, climDist, fundIndex, daysSinceFund`). N=60, H=20 business days.
- Labels: `y_conv`, i.e. did the spread move toward its mean over H with |z|>0.5 (NaN near the mean); `y_move` = forward H-day change.
- Model: sklearn `GradientBoostingClassifier`, pooled across all non-seasonal instruments, with `CalibratedClassifierCV(method="sigmoid", cv=3)` (Platt scaling) and a per-instrument `GradientBoostingRegressor`.
- Validation: yearly walk-forward with `purged_train` (drops the last H rows before the test year, after López de Prado).
- Metrics: AUC, Brier, hit rate, RMSE.
- Permutation gate: `N_PERM=40`, p<0.05, parallel with joblib and a sequential fallback. Documented result: **p=0.024, realAUC 0.65 vs perm95 0.54**.
- Train/infer split: `--infer` loads `data/ml-model[-engine].joblib` and auto-retrains if the bundle is missing, features changed, or it is more than 7 days old. Resumable checkpoints in `data/.ml-ckpt-<engine>/` (stage-1 plus per-instrument regressors).
- No GPU handling.

**Paloma `ml/` is the more advanced port**
- `pipeline.py` (1,023), `models.py` (325), `device.py` (162), `features.py` (139), `calibrate_null.py` (84), `test_pipeline.py` (539).
- Per asset; nested family selection between XGBoost histogram trees and torch-Newton L2 logistic regression; baseline models.
- `N_PERM_MIN=100` with `adjusted_alpha(n_tests)` (multiple-testing correction); permutation shifts.
- CUDA/CPU auto micro-benchmark; calibration bins.
- TS side: `server/ml/{features 459, curve, repo, service, python, router}`.

**Verdict:** use Paloma's ML stack. From CF take only:
- the export-engine-features-to-Python idea (no re-implementation drift);
- the checkpoint/resume pattern;
- the auto-retrain staleness rule.

Neither stack has demand / requirement forecasting (e.g. ETS, SARIMA, Prophet, LightGBM on volume) or quantile price forecasts. That is new scope.

---

## 6. VALIDATION / SIMULATION code reusable for forecast error tracking

Reusable:
- `lib/validation/metrics.ts` (68): `performance(pnls)→{trades, winRate, totalPnl, avgPnl, stdPnl, sharpe, profitFactor, tStat, maxDrawdown}`, `equityCurve`, `maxDrawdown`. Per-trade P&L, not forecast error.
- `lib/validation/walkForward.ts` (112): the honest protocol of choosing the window on prior years only and applying it unchanged. `passed` requires ≥3 OOS trades, net win rate ≥0.6, avg>0 and |t|≥1.5. `costModel.ts` (25) `DEFAULT_COST {commission 5, bidAsk 20, slippage 10}`.
- `lib/validation/regimes.ts` (174): frozen shock windows (ASF, COVID, Drought-2012, Ukraine-2022 for grain; softs: Cotton-2011, Coffee-2014, Brazil-Frost-2021, Cocoa-2024); `regimeRobustness`. Use it to report error with and without shock years.
- `lib/simulation/engine.ts` (289) `runSimulation`: monthly point-in-time replay where OOS is recomputed on prior years. This is the template for backtesting a procurement policy (e.g. "AI-timed buying vs. ratable monthly buying vs. budget price").
- `lib/validation/qtGates.ts` `ablateGates`: helps / hurts / neutral / insufficient. The pattern transfers to "did each strategy rule help?".
- Seasonality: `windowStats.ts` (MAE/MFE per year), `findWindows.ts` (grid scan; it is a data-mining scan, so OOS confirmation is mandatory), `monthlyReturns.ts`.
- ML side: `pipeline.py` AUC, Brier, hit rate, RMSE per fold. Paloma adds calibration bins and an IC.

**Missing in both repos (build scope):**
- MAE, RMSE and MAPE/sMAPE/WAPE per horizon (1–12 months);
- MASE against naive and seasonal-naive baselines;
- pinball / quantile loss and prediction-interval coverage;
- CRPS;
- Diebold-Mariano method comparison;
- forecast-vintage storage (what was forecast at time t for t+h);
- realized-vs-forecast bias tracking;
- error decomposition by regime;
- for procurement specifically, a realized purchase price vs. benchmark (e.g. monthly average or budget) "procurement alpha" metric.

---

## 7. GUIDES / REPORTS generation

- `scripts/generate-guide.ts` (170): Playwright captures the live app element by element (`[data-guide=…]` anchors, opens `<details>`), then builds both a PDF (`page.pdf`) and a DOCX (`docx` ImageRun/Paragraph) from a single content model.
- `scripts/guide-content.ts` (624): typed `Section{heading, level, body[], shots[]}`, `Shot{file, url, selector, openDetails, caption}`. Content explains each chart three ways (what / logic / how built).
- `scripts/md2pdf.ts` (140): dependency-free Markdown subset → HTML → Playwright PDF with branded print CSS.
- `scripts/generate-ib-guide.ts` (292): one-off beginner trade walkthrough PDF.
- `components/ui/explainerContent.ts` (143): explainer copy held as structured data so the guide reuses it.
- Output: `docs/PLATFORM_GUIDE.pdf` (22 MB) / `.docx` (29 MB), gitignored; `docs/IB_CP_GATEWAY_RUNBOOK.md`, `TOP_TRADE_GUIDE.md`, `TOP_TRADE_HE_FLY.md`.

**Fit:** md2pdf and the content-model plus screenshot pattern can be copied almost as-is; Paloma already has Playwright. A CFO report export needs the `docx` dependency added to Paloma. Better: render a server-side "CFO pack" HTML route and print it with Playwright. The same pipeline can produce the per-feature user guide the user asked for.

---

## 8. BROKER (`lib/broker`, IB Client Portal)

Files: `ib-config.ts` (70), `ib-client.ts` (148), `ib-schemas.ts` (210), `ib-contracts.ts` (92), `ib-orders.ts` (174), `ib-manual.ts` (240), `placements.ts` (84), `conid-cache.ts` (52). 77 tests. Fixtures in `__fixtures__/`, several of them `__provisional`.

| File | What it does |
|---|---|
| `ib-config.ts` | `readBrokerEnv`, `assertPaperAccount` (D-prefix accounts only, no fallback to the first account), `isLoopbackHost` |
| `ib-client.ts` | DI fetch; self-signed TLS allowed on loopback only via an undici dispatcher; typed errors |
| `ib-schemas.ts` | Zod v3 `.passthrough()` schemas |
| `ib-contracts.ts` | `resolveConids` |
| `ib-orders.ts` | Pure `ticketToOrderIntent`, `buildConidex` (prefix 28812380), `roundToTick`, `buildLimitOrderPayload`, `classifyPlaceReply`; `BENIGN_REPLY_MESSAGE_IDS` is empty, so every confirmation is surfaced |
| `ib-manual.ts` | Manual TWS execution plans |
| `placements.ts` | Idempotency journal plus a 2-minute place lock |

Routes: `app/api/broker/{status, resolve, preview, place, orders, positions}`. Local-only guard (`BROKER_ENABLED`, `IB_EXEC_ENABLED`, `confirmed:true`).

**State:** never executed end to end. E0 is blocked by a server-side `ssodh failed` at the gateway; the E9 first paper order is open (FableMasterTodo 2026-07-02/04).

**Relevance:** low for the CFO demo. SMC's hedges would go through FCMs or banks on CBOT/ICE, or through supplier fixed-price contracts. Take the safety patterns for any future "hedge ticket" workflow: paper/live assertion, an explicit confirm literal, an idempotency key, a single-flight lock, and every broker reply surfaced to the user. Rating: port-pattern / reference-only.

---

## 9. PERSISTENCE & COUPLING (adaptation to Express + SQLite + shared/)

- `lib/persistence/signalStore.ts` (148): `SignalStore` interface (`writeSnapshot`, `mergeInstruments`, `mergeValidation`, `writeLegMaps`, `readLegMap`).
- `fileStore.ts` (199): JSON split store, `data/store.json` plus `data/instruments/<id>.json`.
- `pgStore.ts` (339): `postgres` driver; imports `server-only` (Next-specific). Migrations `001_init` / `002_contracts` / `003_open_interest.sql`.
- `store.ts` (57): `getStore()` with a Proxy fallback from pg to file on error.
- `locks.ts` (107): `writeFileAtomic` (temp+rename, Windows EPERM retry), `acquirePidLock`, `isPidAlive`. These are useful in Paloma for ML artifact writes.
- **Next coupling:**
  - `app/_lib/load.ts` (1,811 LOC) is the server composition layer (`buildInstrumentView`, `scoreUniverseAsOf`, `loadVerdicts`, `buildContractView`, `buildFuturesPrices`, `buildSpreadsMatrix`). It mixes `next/*`, `@/` aliases and engine `fileFor` artifact naming.
  - Route handlers in `app/api/*` (refresh, research, annotations, broker) spawn detached workers (`app/api/_lib/workers.ts`).
  - Server components render pure SVG charts in `components/charts/*` (~30 files, e.g. `SeasonalPattern`, `ForwardCurveChart`, `WinHeatmap`, `EquityCurve`, `PayoffChart`). These are React and portable to the Vite SPA as client components.
- **Adaptation needs:**
  - Replace JSON/pg artifacts with SQLite tables, following Paloma `server/db/client.ts` and the `server/ml/repo.ts` pattern.
  - Put types in `shared/procurement.ts`.
  - Express router per domain (`server/procurement/router.ts`).
  - Jobs through `server/jobs/registry.ts`.
  - **Zod v3 → v4** pass for any ported schema (`z.record` now needs key and value schemas; error-API changes).
  - Remove `server-only` and `next/*` imports.
  - Convert eslint-boundaries layer rules if Paloma enforces layering.
- CF's `lib/types/index.ts` (417) has already been adapted into Paloma's `server/quant/types/index.ts` (397).

---

## 10. CF's honest caveats & lessons the procurement module should inherit

1. **No synthetic data.** Missing data shows an explicit empty state (AGENTS.md hard rule). Combined with Paloma's "Modeled" chip, the user's "simulated forecast for the year" and the SMC volume estimates must live in a **separate modeled-artifact class** (e.g. `procurement_scenarios` / `requirement_forecasts` tables with `basis: 'modeled'`), chip-labelled everywhere and never written into price or fundamentals tables.
2. **Credit safety.** Dry-run by default, free `metadata.get_cost` first, abort over `--budget`, incremental daily pulls (~$0.001/day). The npm-eats-`--confirm` gotcha on Windows means calling tsx directly.
3. **Look-ahead is structural.** `buildAsOf(t)` truncates prices to ≤t and gates fundamentals on `pubTimestamp`, never the reference period. Every analytic has a look-ahead invariant test (appending future rows must not change a past result). Live signals use prior years only; in-sample charts are labelled.
4. **Confirmed leak to fix, not inherit.**
   - `standardizeLevels` (`lib/data/standardize.ts:28-45`) and `normalizeNassYoY` (`lib/data/usda-nass.ts:109-146`) compute mean and std over the **entire** series. A value published at t is scaled with future observations.
   - This is harmless for display. It is a leak for any backtested forecast or error tracking.
   - Fix: use expanding-window (as-of) statistics or keep raw levels (stocks-to-use, YoY %) and let models standardize inside each training fold.
5. **NASS `load_time` proxy.** All pre-2012 history carries `pubTimestamp 2012-01-01`. That is conservative but collapses the history; prefer ASB `.ics` refinement or published WASDE/Grain Stocks dates.
6. **Roll artifacts.** Continuous `c0−c1` splices contracts. Seasonality and validation must use roll-clean specific-contract series. For procurement, price the actual delivery-month contract that matches the shipment month, not the front month.
7. **Decade-safe CME symbols** (`contractPullWindow` + `assertSingleContract`). ICE raw format verified. ICE holidays are not modelled; this is surfaced as a caveat.
8. **Quote-unit traps.** ZM is $/st and CC is $/mt while the others are ¢. `pointValue` absorbs the unit; never ×100 twice. Procurement adds bu↔metric-tonne conversion: corn 39.368 bu/t, wheat and soybeans 36.744 bu/t, meal short-ton vs metric tonne.
9. **Normalize, never argmax to P&L.** With about 12 years of data, tuning to P&L leaks selection. The ablation is the deliverable even when it is unflattering: the OU gate flipped from +$13 to −$83/trade on the full universe and the result was recorded, not tuned away.
10. **Data-mining honesty.** `findSeasonalWindows` scans about 1,400 windows per series, so some pass by chance. Rank by robustness and require OOS plus regime survival.
11. **Fundamental sign conventions** are documented assumptions, not validated. Fundamentals act only as a contradiction filter.
12. **Operational lessons.** Atomic writes plus PID locks (Phase A1). Resumable ML checkpoints after a laptop power-off. The eslint-boundaries guard was silently dead for months (v6 migration). Background logs buffer, so verify through the store. External endpoints (WASDE, ASB, CFTC) fail gracefully into empty states.

---

## Reuse priority for the one-week CFO demo
1. Bars for ZC, ZW, ZS (plus a new ZM pull, and SB/KC/CC already on disk): use Paloma's Databento client with CF's `rawSymbolFor` / `contractExpiry` already present in Paloma. Catch up the ~3-month gap.
2. Port the WASDE, NASS, ESR and ASB parsers, raw levels only, and fix the normalisation leak.
3. Purchase-window analytics from the ported `seasonality/*`, `carry.ts`, `walkForwardSeasonal`, `regimes.ts`.
4. AI alignment check on Paloma `server/ai` with a `SignalAnalysis`-style schema and the `assembleDecision` lens.
5. New forecast-error ledger (vintages × horizons × methods) and demand-forecast models, labelled Modeled.
6. CFO pack PDF via the md2pdf / generate-guide pattern.

## Sources
- CF DATA_SOURCES.md — provenance, access & daily refresh (Databento, NASS, ASB, AMS DataMart, WASDE, FAS ESR, CFTC COT) — file:///C:/Development%20Projects/CommodityFutures/DATA_SOURCES.md (2026-07-05)
- CF CLAUDE.md — architecture & module map — file:///C:/Development%20Projects/CommodityFutures/CLAUDE.md (2026-07-05)
- CF FableMasterTodo.md — Definitive Push checklist incl. ICE probe, final pipeline numbers, IB status — file:///C:/Development%20Projects/CommodityFutures/FableMasterTodo.md (2026-07-04)
- CF commit 187de53 — ICE specific-contract assembly path (Phase D5b) — file:///C:/Development%20Projects/CommodityFutures/.git (2026-07-02)
- Databento Historical API host used by CF (metadata.get_cost, timeseries.get_range, symbology.resolve) — https://hist.databento.com (2026-07-02)
- USDA WASDE consolidated CSV pattern used by CF — https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv (2026-07)
- USDA NASS ASB release calendar (.ics) — https://www.nass.usda.gov/Publications/Calendar/calendar.ics (2026-06-25)
- USDA AMS MPR DataMart (public LMR cutouts) — https://mpr.datamart.ams.usda.gov/services/v1.1/reports (2026-06)
- USDA FAS OpenData ESR API — https://apps.fas.usda.gov/OpenData/api/esr (2026-06)
- CFTC Socrata disaggregated COT dataset 72hh-3qpy — https://publicreporting.cftc.gov/resource/72hh-3qpy.json (2026-06)
- OpenRouter chat completions endpoint (CF lib/ai/openrouter.ts) — https://openrouter.ai/api/v1/chat/completions (2026-07)
- Paloma server/ai/sourcing.ts — citation allow-list rules ported from CF ai-analyst — file:///C:/Development%20Projects/Paloma/server/ai/sourcing.ts (2026-11-08)
