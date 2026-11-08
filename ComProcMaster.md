# Commodity Procurement module (working title "ComProc") — master plan

> Status: v2, approved 2026-11-08. Living document: the 23-agent research sweep, architecture blueprints
> A/B, domain blueprints C/D/E and two judgements (skeptic + reviewer) are folded in. The task-level list
> is `ComProdTODO.md`; the raw blueprints and judgements are in `docs/procurement/design/` (pre-reconciliation —
> where they conflict with §3.4c, §3.4c wins) and the research reports in `docs/procurement/research/`.
> Provenance: research run `wf_5ec8f4a7-a7e`, design runs `wf_b83bb045-062` (A + B) and `wf_d544fed4-c54`
> (C + D + E + judgements), journals under
> `C:\Users\Ferone\.claude\projects\C--Development-Projects-Paloma\76308754-58c3-4d44-a7ef-28ea99d8f624\subagents\workflows\`.

## 1. Context

Fernando interviews this week with San Miguel Corporation (SMC, Philippines). The objective is a
high-trust role next to the group CFO overseeing group transactions, with commodity procurement
(grains and food inputs for beer, spirits, feeds, poultry, hogs, processed meats, flour) as the
proving ground — not only energy. The demo must impress the CFO *and* SMC's own commodity experts.

We extend the existing **Real Assets Dashboard** (repo `Paloma`) with a new, switchable module,
**Commodity Procurement**, reusing the quant engine, data plumbing, ML and AI layers already in
Paloma, plus the grain/softs specs, USDA adapters and research patterns in the sibling repo
`C:\Development Projects\CommodityFutures` (CF).

### Decisions already taken by the user (this session)
- Quality over calendar: "focus on making the platform right; it's about the tokens". 4–5 food
  commodities must be included.
- Demo data: SMC volumes are **modeled from public sources** (national statistics × SMC market share ×
  technical coefficients), every modeled number shows its derivation and sources, and all of it is
  overridable in Settings so real figures can replace it later.
- Databento: run the **free estimate first**; pulls are auto-approved while the cumulative new spend
  for this module stays under a **hard ceiling of $100 total** (the user's remaining free quota is
  ~$1xx; "never over 100 USD"). Daily caps can be raised (the $1/day default is too tight for grains);
  spend is tracked in `databento_pulls` and shown in Data Center before and after every pull.
- **AI Analyst in both modules before the interview**: a plain-English "what the data actually says"
  panel on every page where it adds value, citing only the numbers on that page.
- Keep the product **clean and simple**: the module's job is to surface the best strategy and the best
  opportunities, not to show everything. Keep the Real Assets design language (`.impeccable.md`).
- Documentation for every complexity as it is built; a "how it works / how to use it" summary; and a
  living list of blind spots and improvement points.

## 2. Refined product brief (the "better prompt")

> **Commodity Procurement for a food & beverage group** — a decision-support module that tells the
> CFO and the procurement desk, for each strategic input (corn, wheat, soybean meal, sugar, barley
> malt), *how much we need month by month for the next 12–24 months, how much of it is already
> covered, what the market is likely to do (with an honest, tracked error record), when and how to
> buy or hedge the uncovered part, what it will cost landed at the mill in pesos, and who approved
> it.* Every number is traceable (source · date · derivation), every forecast carries its track
> record, every recommendation is backtested without look-ahead, and an AI Analyst explains the data
> in plain English without inventing anything. Built on the fund-grade Real Assets Dashboard, it
> switches on per customer and reuses the same markets, quant, macro, ML and AI machinery.

What it proves to an expert in the room: real futures history (CBOT/ICE), curve and seasonality
read the way a grain desk reads it, basis and landed-cost realism for the Philippines, coverage
ladders and hedge books the way a CTRM shows them, forecast scorecards that admit when the futures
curve beats the model, and governance (policy bands, approval limits, audit trail).

## 3. Architecture (decisions)

> Blueprints A (modules/universe/data) and B (AI Analyst) were produced by two read-only architect
> agents (run `wf_b83bb045-062`; full task lists with every file in
> `C:\Users\Ferone\.claude\projects\C--Development-Projects-Paloma\76308754-58c3-4d44-a7ef-28ea99d8f624\subagents\workflows\wf_b83bb045-062\journal.jsonl`).
> They become the first sections of `ComProdTODO.md`. The decisions below are final unless the user objects.

### 3.1 Module system ("editions") — Blueprint A
- `shared/modules.ts`: `ModuleId = 'fund' | 'procurement'`, `MODULES` (label, description, nav groups,
  asset classes), `moduleOfAsset`, `assetsOf(enabled)`, `FUND_ASSETS`.
- Server `server/lib/modules.ts`: enabled set = settings `modules.enabled` (written through the existing
  admin-guarded `PUT /api/settings/general`) → env `MODULES` → default **both**. `requireModule(id)` →
  403 `{ status: 'module_disabled', module, message }` (mounted on `/api/portfolio` for `fund`; the
  procurement router for `procurement`). `GET /api/status` gains `modules: { enabled, source }`.
- Client: routes stay statically registered; module-owned sections wrap their element in
  `<ModuleGate module>` (renders `ModuleDisabledState` with a link to Settings → Modules) — no router
  rebuild, deep links keep working. `navFor(enabled)` filters the sidebar; `useModules()` reads
  `['status']` with a localStorage fallback so the sidebar never flickers; `AssetPicker`/`TickerStrip`
  show only assets of enabled modules; the asset in focus is clamped to an enabled asset.
- Overview rule: panels are tagged `fund` / `procurement` / shared; shared panels filter rows to enabled
  assets (the strip adds USD/PHP when procurement is on); the title becomes "Fund overview" /
  "Procurement overview" when only one module is on. Settings gets a "Modules" panel (admin PIN).

### 3.2 Universe extension (grains + softs become first-class assets) — Blueprint A
- New `AssetClass`es `grain` ("Grains & oilseeds") and `soft` ("Softs"); new `AssetId`s and specs:
  - `corn` — CBOT ZC, 5,000 bu, **¢/bu**, pointValue 50, months H K N U Z, Yahoo `ZC=F`, ETF `CORN`
    (Teucrium, futures-based), COT `002602` CORN, tonneFactor 0.393683.
  - `wheat` — CBOT ZW (SRW), ¢/bu, pointValue 50, H K N U Z, `ZW=F`, ETF `WEAT`, COT `001602`,
    tonneFactor 0.367437. **KE (KC HRW) is NOT a second product of wheat** (`MIRROR_ROOTS` would hide it
    as a sizing mirror); it stays a history-only Yahoo symbol now and a separate `wheat_hrw` asset later.
  - `soymeal` — CBOT ZM, 100 short tons, **$/st**, pointValue 100, F H K N Q U V Z, `ZM=F`, no ETF
    (SOYB tracks beans), COT `026603`, tonneFactor 1.10231.
  - `sugar` — ICE SB (No. 11), 112,000 lb, **¢/lb**, pointValue 1,120, H K N V, `SB=F`, dataset
    `IFUS.IMPACT`, ETF `CANE`, COT `080732`, tonneFactor 22.0462; Yahoo listed months not mirrored by
    default (`yahooMonths: false`; `.NYB` verified to resolve, one flag to enable).
  - `barley` — **cash-only, real data**: spot `PBARLUSDM` (**IMF: US No. 2 feed barley delivered
    Minneapolis**, USD/t, monthly, FRED 1992→2026-09, regime break 2012-06), `spotSource: 'fred'`, no
    futures/ETF/COT; excluded from ML and the quant universe automatically; every page says "monthly US feed
    barley cash series (IMF via FRED) — no listed futures; not a malt price". The procurement domain layers
    the **malt cost build-up** (feed barley + malting premium + 1.25–1.3 t barley/t malt + margin) with a
    Modeled chip and editable assumptions, and shows an explicit empty state for a malt "best window".
- Quote units stay native (Yahoo and Databento both quote CBOT in cents); `fmtQuote(v, unitLabel)`
  in `src/design/format.ts` renders `455.75¢` vs `$302.4`; `usdPerTonne(asset, price)` and
  `pairScale(pair)` convert for procurement and for the new relative-value pairs **WC wheat/corn**
  (feed substitution) and **MC soymeal/corn** (protein vs energy, USD/t basis).
- Spec additions: `AssetSpec.module`, `spotSource`, `tonneFactor`, `etfBacking: 'physical'|'futures'`,
  `benchmarkEtf: string | null`; `FuturesProduct.dataset` (`GLBX.MDP3` | `IFUS.IMPACT`) and
  `yahooMonths`; `Exchange` += CBOT (`.CBT`) / ICE (`.NYB`); `PriceUnit` += `bu | st | t`.
- Cascade (the compiler enumerates the rest): colours `--asset-corn|wheat|sugar|soymeal|barley`
  (OKLCH hues 125/165/195/290/330 — no amber, which would read as gold), `SIZE_UNIT`, `CLASS_ORDER`,
  `DRIVER_SETS` (GRAIN: broad dollar, WTI `DCOILWTICO`, real yield, VIX, HY spread, pair drivers, COT;
  SOFT: + BRL `DEXBZUS`), `SERIES_CLASSES`, `REGIMES_BY_CLASS` (2012 US drought, 2020 ethanol collapse,
  2022 Black Sea; sugar: 2020 ethanol parity, 2021 Brazil frost, 2023 India export curbs), portfolio
  limited to `FUND_ASSETS`, ETF logic never "modeled" for futures-based funds, macro catalog gains
  `DCOILWTICO`, `DEXBZUS`, `PBARLUSDM`, derived `USDPHP` (Yahoo `PHP=X`).
- ML: `ML_ASSETS` (assets with futures and a daily spot) and `mlTestCount(module)` so the fund's
  Bonferroni family stays 6 and procurement's is 4; prompts become module-aware ("senior commodity
  procurement analyst… landed cost per tonne in USD and PHP").

### 3.3 Data pipeline gates (paid-pull safety) — Blueprint A
- Three guards: (1) the nightly incremental job plans only roots of enabled-module assets that already
  have stored Databento history (or are on the `databento.autoRoots` allow-list) — a new root is never
  pulled "from today−30 d" by accident; (2) `ingestDatabento.pull()` checks ledger spend + run spend +
  next cost ≤ `databento.ceilingUsd` (**default $100**, env `DATABENTO_CEILING`) right before
  `timeseries.get_range` and the Data Center backfill pre-flight refuses with 402 `over_ceiling`;
  (3) per-dataset history floors (`GLBX.MDP3` 2010-06-06, `IFUS.IMPACT` 2018-12-23) via
  `DATASET_INFO`/`historyStartOf(root)`.
- Per-root dataset plumbing in `shared/marketdata.ts`, `databento/{client,cost,ingest,parse}.ts`; ICE
  raw-symbol parsing (`SB  FMH0027!` → `SBH27`, verified format from CF); a free `symbology.resolve`
  probe decides whether `SB.FUT` parent symbology works on IFUS before any paid sugar pull.
- Migration **033** adds `source`/`note` to `databento_pulls` so the CF import is recorded as $0
  coverage rows (`pullCovers()` then skips those windows forever). Data Center shows "Spent $X of $100".
  Numbering check (verified in `server/db/migrate.ts`): the runner applies every `.sql` file missing from
  `_migrations` in sorted order, so 033 and 044 landing after 074 is fine on existing DBs; on a fresh DB they
  run at their sort position, so 033/044 may only touch tables that exist by then (`databento_pulls` from
  030/031, nothing from 07x) — a `migrate.test.ts` case covers the fresh-DB order.
- History, in this order:
  1. **Import what CommodityFutures already paid for** (no Databento spend): `scripts/import-cf-history.ts`
     (`npm run data:import-cf`) loads CF `data/contracts/<SYMBOL>.json` for **ZC, ZW, ZS** (2010-06-06 →
     2026-07-28, OHLCV + open interest, symbols already in Paloma's `ZCH26` format) and
     `data/.bars-cache-softs/SB-YYYY-MM.json` for **SB** (ICE floor 2018-12-23 → 2026-07-29) into
     `contracts` (via `contractRow`/`contractExpiry` — `server/quant/universe/contracts.ts` already has
     the ZC/ZW/ZS/ZM and SB rules) and `contract_bars` (source `databento`, provenance note "from the
     CommodityFutures Databento store"), OI via `updateOpenInterest`, then `refreshFrontMonth(root)`.
     Idempotent upserts, dry-run mode, fixture tests.
  2. Free Yahoo daily (`data:yahoo`): ZC=F, ZW=F, KE=F, ZS=F, ZM=F, ZL=F, SB=F, PHP=X (USD/PHP), plus
     Teucrium CORN/WEAT/SOYB/CANE if we keep ETF strips for agri.
  3. Paid Databento, after the free estimate, inside the **$100 total hard ceiling** (Paloma's ledger
     shows $14.59 spent for all metals' full history, so this is small): gap-fill 2026-07-29 → today for
     ZC/ZW/ZS/SB, full history for **ZM** (soybean meal; CF only holds a continuous ZM leg map) and
     optionally **KE** (KC HRW wheat); `ohlcv-1d` with `windowMonths=12`; `statistics` (OI) only
     incrementally. Raise the nightly incremental cap for this install via Settings → Data spend guard.

### 3.4 Procurement domain (`server/procurement/`, `src/features/procurement/`, `shared/procurement.ts`)
Migration range **080–089** (exact numbering, tables, ids, jobs and file owners are frozen in §3.4c).
Server domain `server/procurement/` (Blueprint C: repo, requirements, prices, fx, landed cost, coverage,
exposure, risk, governance, decisions, alerts, seed; Blueprint D: `data/`, `forecast/`, `strategy/`,
`ai/`; BFF `views.ts` for the UI), pure formulas shared with the client in `shared/procurement/*`,
Python forecasting in `ml/procurement/` (own venv). Services: requirements & coverage ladder,
exposure/MTM, landed cost, CFaR/EaR Monte Carlo, purchase windows (seasonality from the quant engine +
carry + validated forecast tilt + COT + coverage gap + value trigger, clipped by policy), decision
backtest, forecasting runner + scorecards, governance workflow, alerts, committee report.

Pages (nav group "Procurement", kept to 6 entries, tabs inside):
1. **Overview** — CFO cockpit: coverage vs policy bands, cost vs budget / PPV, open exposure & VaR,
   next actions, forecast skill, AI Analyst.
2. **Requirements** — 12–24 month needs per commodity and business unit (modeled, derivation drawer),
   scenario sliders, demand-forecast track record.
3. **Price outlook** — multi-method forecasts with fan charts, horizon-wise scorecard (MAE, MAPE,
   sMAPE, MASE, bias, pinball/CRPS, coverage, DM test vs naive and vs the futures curve), FVA.
4. **Strategy** — buy windows & calendar, recommended structure (physical / futures / options),
   decision backtest (rule applied since 2010 with no look-ahead), landed cost calculator.
5. **Book** — contracts, hedges, suppliers, coverage ladder, MTM, basis, approvals & audit trail.
6. **Committee report** — print-first (template: `src/features/investor/InvestorReportPage.tsx`).

### 3.4b UI decisions — Blueprint E (run `wf_d544fed4-c54`; full task list in its journal)
- IA: nav group **Procurement** (between Fund and Research) with six entries → `/procurement` (Overview),
  `/procurement/requirements[/drivers]`, `/procurement/outlook[/scorecard]`,
  `/procurement/strategy[/landed-cost|/evidence]`, `/procurement/book[/coverage|/approvals|/governance]`,
  `/procurement/report` (outside the layout so it prints clean). `ProcurementLayout` mounts
  `<AiAnalyst density="dense">` after `<Outlet/>` plus the `DerivationDrawer`.
- Build target first: `shared/procurement-views.ts` (typed view contracts: `ProcOverview`,
  `RequirementsView`, `OutlookView`, `StrategyView`, `BookView`, `CommitteeReportView`, `Derivation`,
  personas, states; endpoint list under `/api/procurement/*`) + `src/features/procurement/__fixtures__/
  smc-demo.json`, so every page is jsdom-testable before the server domain exists.
- Commodity in focus = `useSettings().asset` (clamped to a procurement asset; `<CommoditySwitch>` in page
  headers); the view endpoints take `?asset=` and expand it with `commoditiesForAsset(asset)` to the
  requirement lines of §3.4c (`wheat` → `milling_wheat` + `feed_wheat`; `sugar` → `sugar` + `molasses` +
  `ethanol`; `barley` → `malt`). E's own `RequirementLineId` is replaced by `ProcCommodityId`.
- Two new generic SVG charts in `src/charts`: **CoverageLadder** (monthly stacked fixed-physical / hedged /
  options-delta / open inside the Min–Max corridor whose top is capped at P10/P50, P50 line, P10–P90 band,
  text breach markers; `coverageStatus()` PURE) and **Waterfall** (legs additive in PHP/t at the selected
  FX — spot / budget 63.65 / locked; "FX vs budget" is the variance leg; modeled legs hatched; legs
  clickable to their derivation; also used for PPV bridges). Feature-local: SkillHeatmap (DM hatching),
  FvaStairstep, WindowCalendar, RangeBars (CFaR before/after), RecommendationCard (3 dated evidence chips +
  counter-argument + agreement score + Approve/Send to committee).
- Every modeled SMC number renders through `<ModeledFigure>` → `DerivationDrawer` (`Drawer` promoted to
  `src/ui`): formula, inputs with anchor ids, sources with URL/date, tier A/B/C, "Ask SMC", and a CFO
  override form (chip flips Modeled → Client figure; everything recomputes). Hedge P&L is never shown
  without the physical cost it offsets. Per-commodity honest states: barley (no futures strip, no window
  ranking, malt cost build-up), sugar (SRA domestic vs ICE No. 11 basis), soymeal (no ETF).
- Governance UI: `PersonaPicker` in the TopBar on `/procurement/*` ("Demo persona · not authenticated"
  chip; `X-Persona` header via `src/api/persona.ts`); the server computes `allowedActions`/`blockedReason`;
  the UI renders 403 `doa_exceeded`/`maker_checker` and 409 `invalid_transition`; audit timeline shows the
  hash-chain verification; policy edits go through the existing AdminGate PIN.
- Committee report: InvestorReport template, forces the light theme on mount, six numbers + three
  decisions, ladders per asset, PPV bridge, exposure/CFaR, scorecard summary, printable AI reading, a
  `break-before-page` "Sources and methodology" page listing every derivation; browser print to PDF.
- Formatters added to `src/design/format.ts`: `fmtPhp`, `fmtPhpSigned`, `fmtPhpCompact`, `fmtTonnes`,
  `fmtKt`, `fmtPerTonne`, `fmtPctPoints`. Glossary gains ~24 procurement entries (`pages: ['/procurement']`).
- Docs: `docs/procurement/{README,CONCEPTS,FORECASTING,DATA_SOURCES,GOVERNANCE,MODULES,DEMO}.md`,
  `docs/BLINDSPOTS.md`, README/CLAUDE/SETUP updates; DEMO.md = 7-beat, 20–30 min CFO storyline with
  sources and dates, the SMC question checklist and the live-feed fallbacks.
- Tests: `npm run proc:test` (charts, drawer, pages with fixtures, summaries), e2e `procurement.spec.ts`
  (six pages, derivation drawer, persona approval flow, admin-PIN policy edit, print preview, AI Analyst
  not-configured, barley empty states) and `visual.spec.ts` (13 routes × desktop + phone PNGs).

### 3.4c Frozen shared contract — reconciliation of Blueprints C (domain/governance), D (data/forecast/strategy) and E (UI) after the two judgements
The three blueprints were written in parallel and collide on ids, migration numbers, tables, jobs and
file paths. The skeptic's verdict ("as three parallel blueprints it does not survive the codebase; corn
would fail in the room") is accepted; the resolutions below are final. `ComProdTODO.md` tasks import
from this table and never redefine.

| Topic | Decision |
|---|---|
| Requirement lines (`ProcCommodityId`, `shared/procurement.ts`) | C's vocabulary, 8 lines: `corn`, `feed_wheat`, `milling_wheat`, `soymeal`, `malt`, `sugar`, `molasses`, `ethanol` (Ginebra bought-in alcohol: explicit empty state, no free price). Line → hedge asset: corn→corn, feed/milling wheat→wheat, soymeal→soymeal, malt→barley (cash proxy only), sugar/molasses/ethanol→sugar (world reference only). Stored in a `proc_commodities` reference table + FKs (no CHECK lists to rewrite). D's `PROC_COMMODITIES` (5 asset ids) and E's `RequirementLineId` are deleted; E's views use `ProcCommodityId` plus the `asset` in focus via `commoditiesForAsset(asset)`; D's `commodityFromRoute` is dropped (E's routes carry tabs, not commodities — the asset travels as `?asset=`). |
| Migrations 080–089 | **080** core (proc_commodities, entities, coefficients, consumption models, requirements, budgets, policy_versions, suppliers) · **081** book (contracts, fixations, hedges with roots ZC/ZW/KE/ZM/SB/USDPHP, **proc_inventory** on-hand stock per entity/commodity/location with avg cost) · **082** landed cost (tariffs incl. an ATIGA corn row flagged `low`/unverified, freight routes for US Gulf/PNW, BR, AR, MM/VN, AU, EU malt, TH sugar, landed params, fx_forwards, policy_events) · **083** governance (approvals, hash-chained `proc_audit_log` + the repo's first BEFORE UPDATE/DELETE triggers) · **084** decisions, decision_outcomes, alerts, marks, marks_group, **proc_price_snapshots** · **085** data (D: `proc_releases`, `proc_release_calendar`, `proc_documents` — the single vintage store with the `availableAt` leakage contract; C's `psd_balances`/`wasde_vintages` become typed read helpers over `proc_releases`) · **086** forecast (D's schema: runs, points, scores, tests, live + append-only triggers, actuals, live_scores, overrides, fva) · **087** strategy (D: strategy_runs, recommendations, strategy_backtests, lp_runs, window_checks; no `proc_cfar` — risk rows live in marks_group) · 088–089 spare. `migrate.ts` range comment: "080–089 procurement". |
| Policy store | Only `proc_policy_versions` (append-only; approvals reference the exact version; `ensurePolicy()` seeds v1 from `DEFAULT_POLICY`; `PUT /policy` is admin-PIN). D's settings keys (`procurement.policy.ladder`, `proc.doaPolicy`, `procurement.carry`, `procurement.options.volMultiplier`, `procurement.substitution`, `procurement.freightModel`, `procurement.basis.*`) become fields of `ProcPolicy` (carry, options, substitution, margins, default basis) or rows of `proc_freight_routes`. Ladder keyed by `priceBasis` with optional per-commodity overrides (`PolicyBand.commodity`): malt = crop-year contracting rule (fix 80–100 % by Q1), sugar/molasses = SRA-allocation physical-only, feed wheat = pool rule. Policy-engine invariant: `effectiveMax = min(band.max, p10CapPct)`, `effectiveMin = min(band.min, effectiveMax)`; status precedence `capped` > `below_min` > `above_max` > `in_band` (test: a P10 collapse never yields min > max). |
| Requirement bands | Every derivation separates the **scale prior** (annual low/high, e.g. corn 0.76–1.49 Mt — shown in the drawer and the national-share panel) from the **horizon-shaped forecast band** that defines P10/P90 (±5 % at h=1 widening to ±20 % at h=12 and ±30 % at h=24; Modeled, editable per line). The P10 cap uses the horizon band, never the scale prior (fixes the skeptic's "flat P10/P50 = 0.70 ladder paradox"). |
| CFO override | `POST /api/procurement/overrides { kind: 'requirement'\|'coefficient', target, value, note }` — persona-stamped (no PIN), audited, writes `source='plan'` rows or coefficient patches; the chip flips Modeled → "Client figure"; requirements, coverage, budgets and CFaR recompute. Bulk/config paths stay admin-PIN (`PUT /requirements/plan`, `PUT /coefficients/:id`). |
| Personas / DOA | `desk · head_procurement · treasury · cfo · risk_committee` (Treasury added: derivative hedges are "executed through SMC", so Treasury approves/executes hedges and FX). Two DOA ladders in `ProcPolicy.doa`: physical and derivative, PHP-denominated with the USD equivalent shown; limits illustrative and flagged. Server returns `allowedActions` / `blockedReason` per `X-Persona`; every persona-dependent response carries `authenticated: false`; the chip "Demo persona · not authenticated" (tone `watch`) renders only under `/procurement`. |
| Landed cost | One pure formula `shared/procurement/landedCost.ts`; VAT base per NIRC s.107 (customs value + duty + other charges), per-BU `vatCreditable` → **COGS view** (effective cost) and **cash view** (DDP). One freight model = `proc_freight_routes` rows (proxy series × distance factor + parcel premium + bunker beta; D's settings model deleted; corn Gulf reference 76 × 1.10 + 4 = 87.6 USD/t, Modeled). One FX resolver `server/procurement/fx.ts` (`USDPHP_BSP` when ingested → Yahoo `PHP=X` → ECB/Frankfurter; the source label travels with the value; budget rate = 12M forward-strip average from `proc_fx_forwards` = 63.65, Modeled) used by seed, tile, strip, landed cost, marks and backtest paths — one FX tick on every surface. Contract currency default USD; AUD allowed as a currency and tracked as a driver (`AUDUSD=X`). Corn gets a **domestic leg** (origin `PH`, route `domestic`: PSA farmgate + drying/aflatoxin discount, harvest windows Apr–May / Aug–Oct, editable import share) beside import origins US/BR/AR/MM/VN. Milling wheat: ZW strip plus a **KE strip** (Yahoo `KEH27.CBT`-style months) and an HRW–SRW basis chip; basis shown in ¢/bu and USD/t. Test: every waterfall total = stored strip + legs within 1e-6. |
| Coverage | Layers in order: inventory on hand (`proc_inventory`, days-of-cover KPI) → fixed physical → basis-fixed → derivatives (delta-adjusted) → open; measures volume-secured, price-protected, basis-fixed, FX-covered; **pool view** for the feed-energy pool (corn-equivalent = corn + Σ species share × ME ratio × feed wheat) with per-line drill-down. Futures ladder and price fans only for traded lines (corn, soymeal, wheat complex, SB as world reference); malt: no fan, cost build-up + crop-year rule; sugar/molasses: SRA rule with ICE No. 11 reference; ethanol: empty state. |
| Risk | One engine `server/procurement/risk.ts` (C: `shared/procurement/rng.ts` mulberry32 + Cholesky, seed 20261108, 10k paths, correlated lognormal, curve as drift) — D's `strategy/cfar.ts` is deleted and `strategy/service.ts` calls `simulateCost`. Adds **earnings-at-risk of the derivative book** (95 % quarterly MTM swing of the non-designated hedges — the P&L number the CFO asks about because nothing is hedge-accounted) from the same paths. Margin-stress input: modeled CME initial margin per root in `ProcPolicy.margins`. Group FX netting is labelled "treasury's book (US$1,244 M forwards / US$2,178 M options at 30-Jun-2026)", not modeled. |
| Data adapters | D's `server/procurement/data/*` (http, csv, zip via fflate, wasde, psd, freight/agtransport, fredSeries, fx, enso, sra, gain, nass, pxweb, derived, refresh, calendar, router) are the only adapters. C's task 9 files (its own psd.ts / wasde.ts / agtransport.ts / hand-rolled zlib zip.ts and `procurement.refresh`) are dropped; C's `prices.ts` stays read-only over `contract_bars`/`prices_daily`/`macro_series`. |
| Forecast persistence | D's `server/procurement/forecast/repo.ts` owns all writes (createRun/insertPoints/insertScores/insertTests/insertFva/insertLive/upsertActual). **One actuals writer**: D's `forecast/actuals.ts computeActuals`, called by `procurement.score`; C's `liveActualsRefresh` is dropped and `procurement.mark` never touches forecast tables. C's `forecasts.ts` shrinks to read models (scorecard, latestForecast). Method ids are D's (`naive, snaive, futures, wasde, ets, theta, arimax, lgbm, chronos, ensemble, override, committee`), validated against C's `FORECAST_METHODS` licence registry (`chronos` Apache-2.0 allowed; `timesfm-3`, `moirai-2`, `tirex` excluded). Python never writes SQLite (`RESULT <json path>` protocol). |
| Jobs — one `server/procurement/jobs.ts` | Six names: `procurement.data.refresh` (all adapters, per-source cadence), `procurement.mark` (price snapshot, coverage, exposure, CFaR/EaR, decision scoring, live actuals, alerts), `procurement.forecast` (monthly gate), `procurement.score`, `procurement.strategy`, `procurement.backtest` (on demand, never scheduled). `DEFAULT_SCHEDULE.jobs` = marketdata.yahoo, marketdata.databento.incremental, macro.refresh, **procurement.data.refresh**, quant.recompute, ml.infer, **procurement.score, procurement.forecast, procurement.mark, procurement.strategy**, portfolio.nav. All self-skip when the module is off ("skipped: Commodity Procurement is switched off"); all network goes through `procFetch` (throws `OfflineError` under `OFFLINE=1`; browser UA; `NotReleasedError` on 302→apology / placeholder bodies). |
| API | `app.use('/api/procurement', requireModule('procurement'))` first (403 `module_disabled` beats 401), then `requireAdmin` pre-registrations for config writes (policy, budgets, from-strip, coefficients, landed-params, tariffs, freight-routes, requirements/plan), then the router. Sub-routers `/data`, `/forecast`, `/strategy` (D); C's domain endpoints (meta, persona, requirements, coefficients, budgets, policy, suppliers, contracts, fixations, hedges, inventory, coverage, landed-cost (+quote), fx, exposure, risk, marks, decisions (+backtest), approvals (+transitions), audit (+verify), alerts, calendar, policy-events, overview). **BFF `server/procurement/views.ts`** composes C + D into E's `shared/procurement-views.ts` shapes: `GET /views/overview`, `/views/requirements?asset`, `/views/outlook?asset`, `/views/strategy?asset`, `/views/book`, `/views/report`, `GET /derivations/:id`, `POST /overrides`. E's hooks call only `src/features/procurement/api.ts` (one query-key registry, `procKeys.*`). |
| AI | One `server/procurement/ai-blocks.ts` (C's overview blocks requirements-coverage / book-exposure / landed-cost / scorecard / policy-status + D's prices-curve / WASDE / PSD / COT / seasonality / freight-FX / recommendation / GAIN blocks), scoped by `commoditiesForAsset(asset)` and the route's second segment; `PROC_ALLOWED_URLS`; ≤ 1,300 chars each; registered through B's `registerBlockProvider('procurement', …)`. D's `windowCheck.ts` ("Is this window aligned?" — stance, thesis, cited evidence, **dissent paragraph**, watch list) stored in `proc_window_checks`, counted in `monthSpendUsd` (fourth subquery); `DEFAULT_CAP_USD` $5 → $10. Glossary entries owned by E's task 7 (C/D lists merged, `pages: ['/procurement']`). Page summaries prefix `MODELED` / `DEMO PERSONA`. |
| Python | `ml/.venv-proc` resolved by **`PROC_PYTHON`** → `ml/.venv-proc/Scripts/python.exe` → metals interpreter in `lite` mode (statsmodels ETS/Theta/SARIMAX + xgboost `reg:quantileerror` + split conformal; statsforecast/mlforecast/MAPIE/Chronos import-guarded). `ML_PYTHON` is never touched (it would redirect the metals pipeline). `server/ml/python.ts` gains `spawnPipeline()` (extracted, no behaviour change). Scripts: `proc:venv`, `proc:pytest` (pytest via `ml/procurement/run.mjs`), `proc:test` (vitest `server/procurement shared/procurement src/features/procurement src/charts`), `proc:data`, `proc:forecast`, `proc:backtest`, `proc:score`, `proc:strategy`, `proc:seed-demo`, `proc:clear-demo`. |
| Demo data | `DB_PATH=data/demo.db` (one demo DB for both modules); every proc row `tag='DEMO'`; Demo-book chip on every book surface ("fictional book, never a statement about SMC's positions"); snapshot prices (2026-11-06 listed months, BSP 63.143) go to `proc_price_snapshots`, never into `contract_bars`/`prices_daily`; the seed refuses `gold.db`; deterministic ids; seeding twice yields identical counts (audit rows stay, reported). `DEMO-APR-0001` = corn 60 kt / US$14.2 M routed to CFO (C's test and E's e2e aligned). Demo server: `MODULES=procurement DB_PATH=data/demo.db`, scheduler ON so marks build a short, real ratable track record — nothing backdated. |
| Blueprint A amendments | `EXTRA_HISTORY_SYMBOLS` += `AUDPHP=X`, `AUDUSD=X`; KE stays a Yahoo history symbol and its `.CBT` listed months may be stored for the KE strip; SB `yahooMonths:false` stands (the sugar snapshot lives in `proc_price_snapshots`). |
| Docs — one owner each, UPPERCASE | Stage 0 creates `docs/procurement/README.md` and `docs/BLINDSPOTS.md`. C: `DATA_MODEL.md`, `GOVERNANCE.md`. D: `DATA_SOURCES.md`, `FORECASTING.md`, `STRATEGY.md`, `LICENSES.md`. E: `CONCEPTS.md`, `MODULES.md`, `DEMO.md`. Everyone else appends; nobody "modifies" a file another stage creates. |
| Numbers that must match the room on every surface | SMFB "generally hedges up to 20 % of its wheat and soybean meal requirements" with forward purchases, caps and collars (prospectus 6-Jul-2026 p. 94 — includes physical forwards, so the chip reads "hedge ceiling (disclosed)", not "derivative ceiling"); no outstanding wheat/SBM options at YE2024/YE2025 (framed as visibility); 1H-2026 NI −4 %, 9M −9 %; FX book as of 30-Jun-2026; beer 23 mhL × ~70 %; EO 129 MAV 500 kt for 2026 only; EO 62 cliff 1-Jan-2029; ME 0.948/0.974; volumes as ranges + national-share panel; WASDE-676 current until 01:00 PHT Wed 11-Nov (WASDE-677 pre-registered trigger); COT delayed to Mon 16-Nov; SMC 3Q-2026 17-Q refresh (~14-Nov) as a DEMO.md step. |

### 3.5 Forecasting pipeline — Blueprint D (final)
- **Targets.** Price per commodity-month = monthly average of daily settles of the contract covering the
  delivery month (first active month ≥ delivery), USD/t via `tonneFactor`; landed PHP/t adds basis,
  freight, duty, port, VAT and FX (modeled legs flagged). History floor 2010-06 (ZC/ZW/ZS from the CF
  import, ZM paid, SB 2018-12) → `MIN_TRAIN_MONTHS = 96` (expanding; fixed 96-month variant for GW),
  origins from 2018-06 (~100 at h=1, ~8 independent 12-month outcomes — stated on the scorecard). Barley:
  PBARLUSDM monthly from 2012-06 as a labelled proxy, no fan. Domestic sugar: empty until ≥ 36 months of
  SRA millsite exist. Demand: quarterly drivers (PSA inventories, excise-implied beer) disaggregated with
  the seasonal profile; feed grains as one corn-equivalent pool split by a logistic relative-landed-price share.
- **Benchmarks and gate.** B0 no-change, B1 seasonal naive, B2 futures-implied strip (+ basis/freight/FX
  for landed), B3 WASDE season-average price. Methods: statsforecast AutoETS/AutoTheta/AutoARIMA(X) (lite:
  statsmodels), LightGBM direct quantile (fallback xgboost), Chronos-2 zero-shot (clean window after
  2025-10-20 → "track record building"), ensemble (median + Vincentized quantiles), ACI conformal bands.
  A method may tilt a recommendation at horizon h only if rRMSE vs B2 < 1 **and** DM/HLN p < 0.10 **and**
  ≥ 24 scored origins → `passed`; otherwise the futures-implied fan is shown with `untested`/`failed`.
- **Leakage controls as data contracts.** Every covariate row carries `available_at` (series: date +
  `publicationLagDays`; releases: `pub_timestamp` = release 12:00 ET stored 17:00Z; COT: `publishedAt`);
  the loader takes the latest value with `available_at ≤ origin` (vintage-aware for WASDE/PSD); training
  purged h−1; CPI deflator lag 15 d. Tests: purge == h−1 per horizon, scrambled-target skill ≈ 0 ± 0.05,
  vintage-insertion invariance, identical origin sets across methods.
- **Metrics.** Python `ml/procurement/metrics.py` + TS mirror `shared/procurement/metrics.ts` with a
  parity fixture (1e-9): ME, %bias, tracking signal, MAE, RMSE, MAPE (prices only), sMAPE, WAPE, MASE,
  RMSSE, Theil U2, rRMSE vs futures, skill + block-bootstrap CI, directional + Pesaran–Timmermann, pinball,
  CRPS, 80/90 coverage, Winkler, PIT-KS, DM/HLN, GW, FVA stairstep (naive → futures → stat → ML → ensemble →
  override → committee), PVA in PHP. Live forecasts are immutable vintages (triggers), auto-scored when
  actuals arrive; the "hedgehog" view shows every vintage's path vs actuals.
- **Runtime.** ≈ 10–15 min per (commodity, target) backtest under `--budget-sec 1800` (benchmarks always
  first; overrun skips methods with a warning); live forecast < 1 min; `npm run proc:backtest --
  commodity=corn target=price_usd`. Venv ≈ 2 GB (CPU torch); Chronos-2 weights (~0.5 GB) pre-downloaded.

### 3.6 AI Analyst (both modules) — Blueprint B: one primitive on the assistant's page-context registry
Final choices: one-shot JSON via the existing `chat()` (no SSE); a quiet **"Read this page ≈ $0.02"**
button with a free cache lookup on mount (no auto-run — live-quote pages would bill every refresh);
cache freshness keyed by (route, asset, summary digest, server asOf) and model-agnostic so a fallback
switch never re-bills; failed generations stored with their cost; the shared monthly AI cap covers it
(`monthSpendUsd` += `ai_analyses`); number validation marks any figure not on the page/context as
"not on page" and the sentence "Unsupported"; one mount per section after `<Outlet />` (Markets, Quant,
Macro except `/macro/analyst`, Intelligence, Portfolio) plus Overview and Investor report (`no-print`
by default; a `printable` variant for internal committee material only); e2e blanks
`OPENROUTER_API_KEY` so tests can never bill. Pages without a published summary (Overview, Ledger,
Vault, Scenario, Prices, Technicals, Comparison, Liquidity, Spreads, quant Curve, Backtest,
Positioning, Correlations, Calibration, Features, Runs, Investor) gain PURE summary builders in
`src/features/assistant/summaries.ts`. A block-provider registry lets `server/procurement/ai-blocks.ts`
register trusted `/procurement/*` blocks at boot.
- Pages already publish what they render as a compact `PageContextValue { label, summary }` via
  `useAssistantContext(build, deps)` (`src/features/assistant/context.ts`, summaries in
  `summaries.ts`); the server adds trusted `serverBlocks(route, asset)` (`server/ai/assistant/context.ts`)
  and fences the client summary as untrusted (`pageBlock`/`sanitize`), with glossary retrieval and a
  monthly budget (`budget.ts`: cap, 80 % fallback model, `monthSpendUsd`). The AI Analyst reuses all of it.
- Server: `server/ai/analyst/*` → `POST /api/ai/analyst/read { route, asset, page }` → trusted blocks
  (switch extended with a provider registry for `/procurement/*`) + fenced page summary + glossary →
  fixed JSON `{ headline, reading[{ text, numbers[] }], caveats[], watch[], confidence }` with the
  sourcing rules of `server/ai/prompts.ts` (no web; cite only on-screen/context numbers; count
  unsupported sentences) → new table `ai_analyses` (migration 044) keyed by
  hash(route, asset, model, summaryDigest, serverAsOf) so a revisit never re-bills; cost counted in
  `monthSpendUsd`; `NotConfigured` without a key; capped/fallback states as the assistant.
- Client: `<AiAnalyst />` (one panel per page, consistent position) reading the registry's current
  context and the asset in focus; states: not configured, capped, idle/auto, loading, result (headline,
  readings with cited-number chips, caveats, watch list, footer model · as of · cost · Regenerate).
  Pages without a published summary gain one. Placed on Overview, Portfolio, Markets, Quant Lab,
  Macro, Intelligence and every procurement page (blueprint B lists exact files).

### 3.7 Reuse map — CommodityFutures → Paloma (confirmed so far; the research sweep adds detail)
- Data already paid for: per-contract Databento bars for ZC/ZW/ZS (with OI) and SB (ICE) → importer.
- Contract specs & descriptions for grains/softs: `lib/universe/specs.ts` → `UNIVERSE` entries.
- Dataset seam GLBX vs IFUS: `lib/universe/datasets.ts` → per-root `dataset`.
- USDA adapters (pure parsers + fetchers): `lib/data/usda-wasde.ts` (OCE consolidated CSV, ending stocks),
  `usda-nass.ts` (Quick Stats → YoY index, publication-gated), `usda-asb.ts` (release calendar),
  `fas-esr.ts`, `cftc-cot.ts`, `standardize.ts` (composite fundamentals) → `server/procurement/data/*`
  or the macro domain's `macro_series` (source `usda`).
- AI research patterns (sourced briefs, "ai-analyst" sourcing rules already ported to `server/ai/sourcing.ts`).
- Guides/report generation (`scripts/generate-guide.ts`, `md2pdf.ts`, `docx`) → committee report export later.
- Honest-caveat rules: no synthetic market data, credit safety, look-ahead gating by publication date.

### 3.8 Documentation (as we build)
`docs/procurement/` — README (how it works, how to use it), concepts (coverage, basis, carry, PPV,
landed cost), forecasting methods & metrics guide, data sources, module switching, demo script,
glossary; `docs/BLINDSPOTS.md` (living); update README/CLAUDE.md/SETUP.md; `ComProcMaster.md`,
`ComProdTODO.md` at repo root.

## 4. Research findings (23-agent sweep `wf_5ec8f4a7-a7e`, 2026-11-08; full reports rendered in
`C:\Users\Ferone\AppData\Local\Temp\claude\af58c608a13ef2e9\76308754-58c3-4d44-a7ef-28ea99d8f624\scratchpad\research\*.md`;
durable copy: the journal above. These become `docs/procurement/RESEARCH.md` after approval.)

### 4.1 Commodity set and modeled SMC volumes (all Modeled; ranges, not points)
| Line | Central | Low–High | Benchmark | Confidence |
|---|---|---|---|---|
| Yellow corn (feed + brewing grits) | 1.08 Mt | 0.76–1.49 | CBOT ZC + Gulf/Brazil/Argentina basis + freight + TRQ duty | low |
| Feed wheat (B-MEG; one energy pool with corn) | 0.40 Mt | 0.17–0.73 | corn parity ± spread; CBOT ZW directional proxy; 0 % AANZFTA duty | low |
| Soybean meal | 0.59 Mt | 0.40–0.83 | CBOT ZM + Gulf/Argentina CFR Manila basis | low-medium |
| Milling wheat (San Miguel Mills) | 0.62 Mt | 0.45–0.75 | KC HRW (KE) / CBOT ZW + PNW basis; 0 % duty | medium-low |
| Barley malt (San Miguel Brewery) | 100 kt | 85–115 | no liquid futures; US feed barley (IMF) low-weight; annual maltster contracts | medium |
| Sugar (domestic, SRA-regulated) + molasses/alcohol sub-line | 60 kt (+ ~0.6 Mt molasses-eq) | 35–100 | SRA millsite weekly (real); ICE SB No. 11 as world reference | low |
Drivers behind them: total feed 2.7 Mt (2.1–3.3) commercial **plus captive** (the 17-A excludes captive feed
from ANH volumes — show both bases); beer ≈ 16 mhL (23 mhL × 70 %, excise-bounded), malt 5–6.5 kg/hL
ceiling (not the 15–17 all-malt figure); GSMI 51 M cases; national-share sanity 13–19 % of USDA totals.
The platform shows the derivation, a national-share panel and a CFO override that recomputes everything.

### 4.2 SMC facts that carry the pitch (primary filings, cite page)
SMFB FY2025: revenue ₱419bn, inventories used ₱162bn (54 % of COGS, ≈ 83 % ex-excise), ≈ 40 % imported
(≈ US$1.1bn/yr); hedges SBM and wheat **through SMC** with futures, swaps and options, **no outstanding
options at YE2024/YE2025**, nothing hedge-accounted (MTM ₱−315M in 1H-2026); "**SMFB generally hedges up to
20 % of its wheat and soybean meal requirements**" (SMC preliminary prospectus 6-Jul-2026, p. 94); disclosed
FX sensitivity ±₱4M per ₱1 vs an economic ≈ ₱1bn+ per ₱1 on imports; peso 58.8 → 64.06 (BSP, 29-Oct-2026);
SMFB 1H-2026 NI −4 %, 9M −9 %; divisional Procurement Groups; "invests in digital procurement platforms and
data-driven systems to enhance forecasting accuracy" (2025 Sustainability Report). People: SMC CFO Bryan U.
Villanueva; SVP Head of Corporate Procurement Susan Y. Yu; Deputy CFO/Treasurer Joseph N. Pineda; SMFB
CFO/Treasurer/CRO Monica L. Ang-Mercado. Assets: Golden Bay Grain Terminal (150 kt), Bataan/Lucanin malt
terminals, ~15 feed mills (~900 t/h rated). Pitch line: discipline, measurement and decision support on top of
the existing central desk — never "SMC doesn't hedge".

### 4.3 Philippine market and landed-cost facts (USDA GAIN/PSD, BSP, PPA, agtransport)
MY26/27 (Post): corn imports 2.9–3.0 Mt (production 7.85–8.05 Mt, El Niño), wheat 7.1 Mt (feed 3.15 Mt, 99 %
Australia; milling 77 % US), SBM 3.85 Mt (83 % US). Tariffs (EO 62 to 2028): corn 5 % in-quota / 15 % out
(35/50 % from 1-Jan-2029; MAV 216,940 t raised to 500 kt **for 2026** by EO 129, 26-Oct-2026), milling wheat 0 %,
feed wheat 7 % MFN / 0 % AANZFTA, SBM 0 %, malt 1 %/0 %, sugar 50/65 % MFN / 5 % ATIGA + SRA ₱3/LKg. VAT 12 % on
malt, refined sugar, palm oil; grains/SBM exempt (SBM contested). Freight Oct-2026: Gulf→Japan $76/t, PNW→Japan
$38/t (Manila = proxy + modeled premium: Gulf 82–90, PNW 48–55); VLSFO $894/t; BDI 2,805. FX: BSP daily 63.143
(6-Nov), YTD avg 60.85, indicative forwards 1M 63.17 / 3M 63.35 / 6M 63.61 / 12M 64.11 → budget rate ≈ 63.65
(Modeled/Indicative). PPA wharfage ₱36.65/t (½ at private ports), storage free 5 days then ₱7.50/RT/day;
arrastre, discharge rate, demurrage = user inputs with empty states. Seasonality: PH corn harvests Apr–May and
Aug–Oct (aflatoxin), typhoons Jun–Dec, sugar milling Oct–May, beer Q4 index 1.13 / Q3 0.94, GSMI H2 ≈ 56 %.
Feed-wheat vs corn import spread swung −82 … +20 $/t within one year; ME ratio 0.948 poultry / 0.974 swine.

### 4.4 Data sources — week-1 decisions (verified live on 2026-11-07/08)
Real series: Yahoo ZC=F/ZW=F/KE=F/ZS=F/ZM=F/ZL=F/SB=F (history from 2000) and listed months `ZCZ26.CBT`,
`SBH27.NYB` (verified); CommodityFutures per-contract history import (free); Databento ZM full history (+KE)
≈ $3–6; CFTC COT codes 002602 corn, 001602 SRW, 001612 HRW, 026603 SBM, 080732 sugar (verified); FRED IMF
monthly PMAIZMTUSDM/PWHEAMTUSDM/PSMEAUSDM/PSUGAISAUSDM/PPOILUSDM and **PBARLUSDM = US No. 2 feed barley,
Minneapolis (regime break 2012-06; low-weight; never a malt price)**, freight PPI, diesel; agtransport Socrata
`kuwq-7w23`/`ehs5-yac3` (Gulf/PNW→Japan monthly), `8uye-ieij`, `4v3x-mj86` (bunker); USD/PHP = BSP
`pesodollar.xlsx` daily (canonical) + Yahoo PHP=X + Frankfurter ECB; WASDE: **Nov report Tue 10-Nov-2026 12:00
ET (01:00 PHT Wed)**, per-month CSV holds ONE report (CF's "full history per file" is wrong), XML
`wasde{MMYY}.xml`, placeholder/302-apology detection, browser UA; FAS PSD bulk zip (no key; codes 0440000 corn,
0410000 wheat, 0813100 SBM, 0430000 barley, 0612000 sugar, 4243000 palm; country RP); PSA OpenSTAT PxWeb POST
(0032M4AFN01 yellow corn farmgate Commodity=3; 0032E4FINS0 swine; 0042E4FINC2 chicken; 0032M4AFN12 farmgate);
SRA PDFs (text layer; scrape homepage tokens; millsite 2,599 ₱/LKg week of 11-Oct-2026 → ×20 = ₱/t); NASS
(key in CF `.env.local`; dead `calendar.ics`); GAIN PDFs for AI context (needs a PDF text library).
Modeled proxies (chip): Australian feed wheat (ZW/KE + regressed basis), malt (feed barley + malting premium +
1.25–1.3 t barley/t malt + margin). Explicit empty states: malt "best window", milk powder (GDT Insight $999/yr),
ASX/Euronext products, IFEU white sugar, ESR export sales (no key).

### 4.5 Hedging policy & KPI framework to encode (defaults to calibrate with SMC)
Coverage ladder (% of P50 requirement; min/target/max; approver): M0–2 90/100/105 Desk · M3–4 70/85/100 Desk ·
M5–6 50/65/85 Head of Procurement · M7–9 30/45/70 Head · M10–12 15/30/55 CFO · M13–18 0/15/40 Risk Committee ·
M19–24 0/0/25 Board/RC (options only). Hard rules: price-protected cover ≤ P10 volume (never overridable);
month-end time trigger to Min within 10 business days (ratable); value trigger (inflation-adjusted 4-year
percentile: ≤30th may go to Max, ≥80th hold Min and prefer calls/collars); programmatic 60 % / discretionary
40 % layers attributed separately; origin ≤ 60 % per bucket; margin stress ≤ 50 % of facility; SMFB's 20 %
derivative ceiling for wheat/SBM as an editable policy parameter; BSP FX rules (hedge ≤ documented
underlying, NDF no pre-termination, roll not pre-fixed, docs > US$1M). Three coverage measures: volume-secured,
price-protected (delta-adjusted), basis-fixed, plus FX-covered. KPIs: coverage vs band, PPV vs budget, cost vs
time-weighted market benchmark, hedge P&L next to the physical cost it offsets, CFaR95 and P(cost > budget),
hedge effectiveness (dollar-offset), forecast accuracy and FVA, supplier OTIF/demurrage, days of cover.
Governance (demo-grade, honestly labelled): persona switcher (Desk / Head of Procurement / CFO / Risk
Committee; "Demo persona · not authenticated" chip), typed transition table, DOA matrix in settings (admin
PIN), maker-checker, `proc_audit_log` with BEFORE UPDATE/DELETE abort triggers and a hash chain, evidence
snapshots (forecast run id, AI report hash, prices as-of) in every approval.

### 4.6 Forecasting methods & metric spec
Benchmarks: no-change, seasonal naive, **futures-implied landed cost** (strip + basis + freight + FX),
WASDE/ERS for US prices — a model is promoted only if it beats the futures benchmark (DM/HLN p < 0.10) at that
horizon. Methods: statsforecast AutoETS/AutoTheta/AutoARIMA(X) (exogenous stocks-to-use, ENSO, FX, curve
slope), mlforecast LightGBM direct h=1..12 with quantile objective, Chronos-2 zero-shot with covariates
(Apache-2.0; scored separately after 2025-10-20), ensemble (median/quantile averaging), MAPIE ACI conformal
intervals. Protocol: monthly rolling origins, expanding window ≥ 10 y (+ fixed 120-month variant for GW) —
**superseded by §3.5: 96-month windows, because contract-level history starts 2010-06** — purge h−1
overlaps (port `ml/pipeline.py`), ≈ 8–15 independent 12-month outcomes → always CIs (block bootstrap). Metrics: ME/bias, MAE, RMSE, MAPE (prices only), WAPE, MASE/RMSSE, Theil U2, rRMSE vs futures,
skill + CI, directional + Pesaran-Timmermann, pinball/CRPS, 80/90 % coverage, Winkler, PIT, DM+HLN, GW, FVA
stairstep (naive → futures → stat → ML/TSFM → ensemble → override → committee), procurement value added in PHP.
Demand: requirement = plan × technical coefficients with an energy-grain pool and a relative-landed-price split;
quarterly native frequency (PSA); backtest against excise-implied beer/spirits volume and PSA production.
Environment: separate `ml/.venv-proc` (statsforecast 2.1.1, mlforecast 1.1.0, utilsforecast 0.2.17,
lightgbm 4.7.0, statsmodels 0.15.0, mapie 1.6.0, scoringrules 0.11.0, chronos-forecasting 2.3.2, highspy 1.15.1,
QuantLib 1.44; numpy 2.2.3 / pandas 2.2.3 pinned — never pandas 3). Excluded for licence: TimesFM-3 weights,
Moirai-2, tirex-ts; GPL/AGPL ERP code is design-reference only. Fallback: the global Python 3.13 already has
statsmodels 0.14.6 + xgboost + torch CUDA (RTX 5080), so an ETS/SARIMA/Theta/XGB leaderboard runs with zero installs.

### 4.7 What professional platforms taught us
Table stakes: coverage/net exposure by month, cost vs budget + PPV, landed-cost build-up, hedge MTM/P&L, VaR/CFaR
with stress, policy limits + approvals + audit, supplier/contract register, board export. Differentiators we
build: forecast tournament with transparent horizon- and regime-split error (Vesper shows only 1−MAPE), evidence-
cited AI purchase-window brief with a dissent paragraph, strategy backtest vs ratable/budget-lock ("procurement
alpha" with CIs), should-cost decomposition of supplier offers, group-wide netting across BUs, feed-formula-
driven demand with substitution levers. Vocabulary the room expects: coverage/hedge ratio, layering, policy
corridor, budget rate, PPV, basis, carry, PTBF, net exposure, MTM, CFaR, hedge effectiveness, stocks-to-use,
COT, FCR, 1−MAPE/WAPE/bias/coverage. Position the module as a decision layer on top of SAP (CSV import first).

### 4.8 CommodityFutures reuse map (beyond §3.7)
Copy: `lib/universe/specs.ts` grain/soft rows + descriptions; `datasets.ts`; `rollmap.ts`; pure parsers
`parseNassMonthly`, `parseWasde/parseCsv`, `parseEsrSeries`, `parseAsbCalendar`, `parseMarsSeries`;
`derived-ratios.ts`; `gaps.ts`; `scripts/md2pdf.ts`, `generate-guide.ts`; `lib/persistence/locks.ts`;
AI `SignalAnalysis` schema. Port-pattern: `standardize.ts` (fix the full-sample normalisation leak with
expanding-window scaling), `probe-ice.ts`/`backfill-softs.ts` as a Paloma job, IB safety patterns
(reference only). Already in Paloma: engine, seasonality (`findWindows`, `windowStats`), validation
(`walkForward`, `qtGates`, `regimes`), simulation, `decision.ts`, `contracts.ts` expiry rules incl. SB/ICE.

## 5. Staging (reviewer's order; one stage at a time, each ends with its test gate, its docs and a commit)
Rules: never two stages in flight; **commit per completed task inside a stage** (every A–E task lists its
own tests; the user's rule is test → works → commit) — the stage gate is the integration checkpoint, not
the only commit point; a task's documentation (`docs/procurement/*`, BLINDSPOTS additions) lands with its
code; every paid or external action prints its estimate first; the demo DB is always `data/demo.db` and the
real DB is never seeded. **First demoable checkpoint = end of Stage 6** (Overview, Requirements and Book on
the seeded demo DB, governance flow, AI Analyst); Stages 7–9 add the outlook and strategy depth; if the week
runs out, the descope ladder below says what goes first.

| # | Stage | Gate (must be green before the commit) |
|---|---|---|
| 0 | Materialise `ComProcMaster.md` (this plan), `ComProdTODO.md` (every A–E task re-keyed to §3.4c, with files, tests, risks), `docs/procurement/README.md` skeleton, `docs/BLINDSPOTS.md` (§7). | `npm run typecheck && npm test` green (no code change). |
| 1 | **Blueprint A tasks 1–3**: `shared/modules.ts` + `server/lib/modules.ts` + `requireModule` + Settings → Modules + `ModuleGate`/`navFor`/`useModules`; universe extension (grain/soft classes, five agri assets, `fmtQuote`, `usdPerTonne`, WC/MC pairs, colours, regimes, drivers, per-module ML family) with `AUDPHP=X`/`AUDUSD=X`; paid-pull gate (migration 033, `databento.ceilingUsd` $100, history/allow-list gate, IFUS plumbing, ICE symbol parsing). | typecheck; vitest universe/modules/ingest/scorecard/regimes/ml; e2e smoke; `PUT /api/settings/general` toggles modules and `/api/portfolio` answers 403 `module_disabled`. |
| 2 | **A tasks 4–7 + data**: CF importer dry-run then `confirm=yes` (ZC/ZW/ZS/SB, $0 ledger rows); `data:yahoo` (fronts, KE=F, PHP=X, AUDPHP=X, `.CBT` months); read the Databento portal balance, free estimate, then ZM `ohlcv-1d` backfill (≤ $5, under the ceiling); `quant:recompute`; `macro:refresh` (COT codes, PBARLUSDM, DCOILWTICO, DEXBZUS, USDPHP); `ml:train` for the four agri assets with futures (corn, wheat, soymeal, sugar; ≈ 7 min each, free, device auto) so Intelligence shows real scores — if skipped for time, Intelligence shows its "not trained" empty state for agri; agri/barley page audit (Markets, Quant Lab, Macro, Intelligence). | vitest marketdata/quant/macro; `data:freshness` shows ZC/ZW/ZM/SB 2010-06-06 → today and spend ≈ $20 of $100; `/api/quant/instruments?asset=corn` lists `ZC.*`; jsdom page tests with asset barley; e2e. |
| 3 | **Blueprint B whole**: migration 044 `ai_analyses`, block-provider registry hooked into `serverBlocks`, prompt, numbers/normalize, repo, service, router, budget (`DEFAULT_CAP_USD` $10 + test), `<AiAnalyst>` panel + placements + PURE summaries, e2e blanks `OPENROUTER_API_KEY`. | vitest shared/analyst server/ai/analyst src/features/assistant; e2e analyst.spec (NotConfigured, zero OpenRouter calls); manual second read = cache hit. |
| 4 | **Procurement shared contracts** (C1 + D1 + E1 merged per §3.4c): `shared/procurement.ts`, `shared/procurement/{landedCost,coverage,rng,metrics,black76,series,forecast,strategy}.ts`, `shared/procurement-views.ts`, `src/features/procurement/__fixtures__/smc-demo.json` skeleton. | `npx vitest run shared/procurement` (lotTonnes, tariffFor, waterfall sums, coverage fixtures incl. `capped` precedence, metrics hand cases, Black-76, rng determinism); typecheck. |
| 5 | **C core server**: migrations 080–084, repo + ensure functions, requirements (resolution actual > plan > modeled, horizon bands, derivations), `prices.ts`, `fx.ts` resolver, landed cost + sourced reference data, coverage (inventory layer, pool view) / exposure / MTM / PPV, `risk.ts` (CFaR + EaR), governance (five personas, two DOA ladders, maker-checker, hash chain, `verifyChain`, `allowedActions`/`blockedReason`), decisions + alerts, router behind `requireModule` + admin pre-registrations, `X-Persona`, `POST /overrides`, `procurement.mark`, `seed-demo`. | `npx vitest run server/procurement` (trigger test, repo, landedCost, coverage, exposure, risk determinism < 2 s, governance 403/409 paths, router 403-before-401, seed idempotent twice); `DB_PATH=data/demo.db npm run proc:seed-demo` twice → unchanged counts. |
| 6 | **E shell + first pages + `views.ts`** (`/views/overview`, `/views/requirements`, `/views/book`, `/derivations/:id`, `/overrides`): `CoverageLadder` + `Waterfall` in `src/charts`, `Drawer` → `src/ui`, `fmtPhp`/`fmtKt`/`fmtPerTonne`, `ModeledFigure` + `DerivationDrawer` + override form, `PersonaPicker`, nav group + routes + `ModuleGate`, `ProcurementLayout` + `<AiAnalyst density="dense"/>`, Overview / Requirements / Book pages, Demo-book chip, the fund Overview's procurement slot. | `npm run proc:test` (jsdom charts role=img + no hex, drawer focus trap, pages on fixtures, module on/off); e2e procurement.spec subset (overview, requirements, book, drawer, persona flow Desk → Head blocked → CFO approves, chain verified, admin-PIN policy edit). |
| 7 | **D data layer** (tasks 4–8 core): `PROC_SERIES`, migration 085, `http.ts`, `csv.ts`, fflate zip, FRED IMF set + agtransport freight + derived basis, WASDE per-month vintages (17:00Z, release detection), PSD bulk (grains + oilseeds), hard-coded 2026–27 release calendar, `procurement.data.refresh` with per-source cadence, freshness/labels/export union, `/data` router. | `npx vitest run server/procurement/data` (parsers on fixtures, `availableAt` leakage contract, 302→apology = not released); manual `proc:data -- source=wasde backfill=yes` and `source=psd` on the demo DB; freshness lists `proc_releases` with lastJob `procurement.data.%`. |
| 8 | **D forecasting** (tasks 3, 9–11) **+ E Price outlook**: `PROC_PYTHON` resolver + lite mode, `ml/.venv-proc`, migration 086, export layer (covering-contract targets, covariates with `available_at`, futures strip, WASDE price, actuals), Python pipeline (benchmarks, stats, ML quantile, conformal, protocol with purge h−1 and 96-month windows, metrics, scoring, FVA), orchestration + scorecard API + artifact `procurement:forecasts`, `OutlookPage` (fan, SkillHeatmap, FvaStairstep, hedgehog, barley/sugar empty states). | `npm run proc:pytest` (lite on the metals interpreter: metrics, leakage ±0.05, purge counts; full on the venv); `npx vitest run server/procurement/forecast`; one corn backtest end to end producing a leaderboard with origin counts and DM p-values; e2e outlook routes. |
| 9 | **D strategy** (tasks 12–13) **+ E Strategy page + the recommend → decide → approve seam**: migration 087, seasonal priors from the quant engine (buyer transform), CPI-deflated value percentile, carry read vs physical carry, skill gate, COT crowding, coverage gap vs C's ladder, `meSwitch` (+ feed LP), `recommend` + `policyClip` (max, P10 cap, min top-up, DOA, margin, release blackout), decision backtest (ratable / budget-lock / ladder-time / ladder+model / perfect foresight; block bootstrap; circular-shift permutation; PH regimes), Black-76 overlays, `procurement.strategy` + artifact, `StrategyPage` (`RecommendationCard` with evidence chips + dissent, Submit → `recordDecision` + approval), landed-cost tab with FX selector, `WindowCalendar`/`RangeBars`. | `npx vitest run server/procurement/strategy` (determinism, ratable = landed cost on a flat path, perfect foresight dominates, planted-signal permutation p < 0.05, untested → tilt 0, clipping order); backtest < 90 s per commodity; e2e strategy routes + submit flow. |
| 10 | **AI + jobs consolidation**: single `ai-blocks.ts`, `windowCheck.ts` + fourth `monthSpendUsd` subquery, E glossary entries + PURE summaries (`MODELED`/`DEMO PERSONA`), single `jobs.ts` with the six names + final `DEFAULT_SCHEDULE`, labels/exports/freshness final pass. | vitest ai-blocks / ai / assistant / jobs / freshness / src/features/assistant; `GET /api/jobs` lists six procurement jobs; scheduler test green. |
| 11 | **E Committee report + QA + docs**: report (non-persisting light theme, `break-before-page` "Sources and methodology" listing every derivation, printable AI reading, Demo-book statement); e2e full 13 routes + print preview + persona flow + AI not-configured + visual (desktop + Pixel 7); docs by owner (§3.4c); CLAUDE.md / README / SETUP / `.env.example`. | `npm run typecheck && npm run lint && npm test && npm run e2e && npm run e2e:visual`; every command named in CLAUDE.md exists in package.json. |
| 12 | **Demo rehearsal** on `MODULES=procurement DB_PATH=data/demo.db`: both seeds applied, Data Center jobs run, WASDE November handled as "not released yet" before Wed 11-Nov 01:00 PHT, Databento spend verified against the portal, AI readings pre-cached for the seven beats, fallback PNGs captured, the 20–30 min storyline walked twice. | Fix list only, no new features; final commit and tag. |

**Descope ladder** (apply top-down only if tokens or time run short; every rung leaves an explicit empty state):
1. SRA PDF scraper (+ pdfjs-dist), GAIN corpus, PSA PxWeb, NOAA ENSO, NASS, BSP/Frankfurter FX → empty states or dated hard-coded figures with sources in the AI blocks.
2. Chronos-2 and the full venv → lite mode on the metals interpreter; FORECASTING.md states the leaderboard subset.
3. Feed LP (scipy/highspy) → the pure `meSwitch` rule (0.948 poultry / 0.974 swine) with break-even prices.
4. Window-check AI → the Strategy page keeps B's `AiAnalyst` reading over the procurement blocks (prices & curve, WASDE, PSD, COT, seasonality, coverage, recommendation), which still answers "does the data align with the proposed purchase window?" in plain English — only the dedicated JSON stance/dissent check is cut, never the requirement.
5. Circular-shift permutation test and regime split → block-bootstrap CIs on the saving vs ratable only.
6. Domestic sugar/molasses pricing (SRA) → empty states; ICE No. 11 reference and the malt build-up stay.
7. C's decisions log / outcome scoring and the time/value alert triggers → keep `coverage_below_min` and `p10_cap_breach`.
8. Black-76 overlays → stored deltas labelled "approximate (linear delta)".
9. `WindowCalendar`, `RangeBars`, `FvaStairstep` → DataTable fallbacks; visual pass desktop only; no printable AI reading.
10. Paid ZM pull → Yahoo `ZM=F` front-month averages labelled "continuous, roll gaps"; last resort, a TS seasonal-naive + futures-benchmark leaderboard with empirical-quantile bands.

## 6. Verification (end to end, after Stage 11; the per-stage gates are in §5)
1. **Static + unit:** `npm run typecheck && npm run lint && npm test` green, including the new suites
   `shared/procurement`, `server/procurement/{,data,forecast,strategy,ai}`, `server/jobs` (schedule order),
   `server/ai/assistant` (fourth `monthSpendUsd` subquery), `src/features/procurement`, `src/charts`;
   `npm run proc:pytest` green in lite mode on the metals interpreter and in full mode on the venv;
   `npm run ml:test` still green (metals pipeline untouched).
2. **Migrations on a file DB:** `npm run db:migrate` lists 080–087; `.schema proc_audit_log` and
   `proc_forecast_live` show the append-only triggers; `UPDATE proc_audit_log …` fails with "append-only".
3. **Data (real, free):** `npm run data:import-cf` dry-run then confirm → `contract_bars` ZC/ZW/ZS/SB
   2010-06-06 → 2026-07; `data:yahoo` fills to today (+ PHP=X, AUDPHP=X, KE, listed months);
   `data:estimate` for ZM prints the cost first, the backfill lands under the $100 ceiling and Data Center
   shows "Spent $X of $100" matching `databento_pulls`; `proc:data -- source=wasde backfill=yes` iterates
   ~200 monthly files and `SELECT COUNT(DISTINCT vintage) FROM proc_releases WHERE source='wasde'` ≈ 190;
   `GET /api/procurement/data/releases/wasde/latest` shows US corn 2026/27 ending stocks 1,849 and
   stocks-to-use; `/data/calendar` shows WASDE 2026-11-10T17:00:00Z; before that moment the job reports
   "not released yet (next …)", after it the AI block's WASDE as-of flips and the window check regenerates once.
4. **Demo DB:** `DB_PATH=data/demo.db npm run proc:seed-demo` twice → identical counts (audit rows reported);
   `npm run proc:seed-demo` without `DB_PATH` exits 1 with the gold.db refusal; `GET /api/procurement/meta`
   → 8 lines, 7 business units, `authenticated:false`; `/requirements?asset=corn` rows carry
   `derivation.anchors` and `provenance.modeled:true`; `/coverage?asset=corn` cells carry band, `p10CapPct`,
   `policyVersion 1` and the inventory layer; `/landed-cost?commodity=corn&origin=US&month=2027-03` steps sum
   to `ddpMillPhpT` within 1e-6, duty label "Duty 5 % MFN in-quota", VAT exempt, freight step Modeled, the FX
   source label present; `/risk?seed=7` twice → identical JSON; `/approvals` → the demo approvals;
   `POST /approvals/<pending>/approve` with `X-Persona: head_procurement` → 403 `doa_exceeded` naming the
   tier, with `cfo` → 200; `/audit/verify` → `{ ok: true }`; `PUT /policy` → 401 without the PIN, new version
   + audit row with it; `PUT /api/settings/general {modules:['fund']}` → `/api/procurement/*` 403
   `module_disabled` and every `procurement.*` job returns "skipped".
5. **Forecasts and strategy:** `npm run proc:backtest -- commodity=corn target=price_usd` finishes under
   1,800 s; `/forecast/corn/scorecard` has `futures` at rRMSE 1.0 by definition, CIs on every row,
   `validation` per horizon (`untested` below 24 origins), Chronos rows badged clean-window; `proc:forecast`
   inserts live rows once and reports "already forecast" on re-run; `proc:score` scores a completed month;
   `proc:strategy` → `/strategy/corn` returns 12 recommendations with action, tonnes, tranches, confidence,
   validation, dated evidence chips and clips; `/strategy/corn/backtest` → five strategies with
   perfect_foresight ≤ all others, CIs, permutation p for ladder_model, regime rows; soymeal/barley/sugar show
   their explicit empty states until data exists.
6. **AI:** with a key, `POST /api/ai/analyst/read` for `/procurement/book` returns the trusted block names;
   the second call is a cache hit (no OpenRouter traffic in DevTools); `POST /strategy/window-check/:id` returns
   a thesis, cited evidence with `onData` chips and a dissent paragraph; `/api/ai/assistant/usage` equals the
   sum over `ai_chat_messages + ai_reports + ai_analyses + proc_window_checks`. e2e blanks the key → every AI
   panel renders `NotConfiguredState`.
7. **Browser:** `npm run e2e` (OFFLINE=1, SCHEDULER=0; no network, no Python spawn) and `npm run e2e:visual`
   green; headless screenshots of all 13 procurement routes at desktop and Pixel 7 reviewed against
   `.impeccable.md` (no hex, `.num` on numbers, Modeled/Demo chips present, print preview of the report clean).
8. **Rehearsal (Stage 12):** the seven-beat storyline on `MODULES=procurement DB_PATH=data/demo.db` with the
   scheduler on, AI readings pre-cached, fallback PNGs captured, Databento spend reconciled with the portal.

## 7. Blind spots / open points (living list → `docs/BLINDSPOTS.md`; merged from research, C/D/E and both judges)
**Volumes and demand**
- Every SMC volume is Modeled from public anchors (feed 2.1–3.3 Mt commercial plus captive; corn 0.76–1.49 Mt;
  SBM 0.40–0.83; milling wheat 0.45–0.75; malt 85–115 kt; sugar 35–100 kt; molasses/ethanol unknown). The
  ranges are a scale prior, not demand uncertainty; the CFO override exists because the room knows the numbers.
- No inventory or receipt data from SMC: days of cover, PPV actual and supplier OTIF/demurrage are modeled from
  contracts until stock and shipment records are imported (CSV first; ERP unknown). Shipments/receipts
  (vessel, SPSIC number, 60-day ship window, received tonnes, invoice) are a follow-up table.
- Domestic corn is the majority of SMC's corn but has only sparse public prices (BAI mirror, PSA quarterly
  farmgate); local basis, quality discounts and harvest-timing behaviour are modeled; the import share is editable.
- Feed-energy pool rule (ME 0.948/0.974, hurdle 1.5 %), inclusion rates, FCRs and the LP nutrient matrix are
  generic until B-MEG shares formulation sheets.
**Prices, benchmarks and markets**
- Milling wheat is shown on CBOT ZW with a KE strip and a modeled HRW–SRW basis; KE is not an asset; the real
  SMMI grist and class mix are unknown. Australian feed wheat has no free price history; contract currency
  assumed USD with AUD as a driver; no backtested entry windows.
- Malt has no public benchmark: PBARLUSDM is US No. 2 feed barley (Minneapolis, regime break 2012-06), never a
  malt price; the cost build-up (barley + malting premium + 1.25–1.3 t/t + margin) and 5–6.5 kg/hL are modeled;
  "best window" is an empty state. Sugar is SRA-regulated (ICE No. 11 is a world reference; SRA weekly data has a
  gap 15-Feb → 4-Oct-2026); the Ginebra exposure is mostly bought-in ethanol with no free series. Milk powder
  (GDT Insight $999/yr), ASX/Euronext products and IFEU white sugar are explicit empty states.
- Corn origin mix (BR, AR, MM, VN, US) and the ATIGA corn rate are unverified; SMC's MAV allocation is unknown
  (5 % in / 15 % out, 35/50 from 2029; MAV 500 kt is a national 2026-only total, demo horizon is 2027).
**Landed cost and FX**
- Freight to Manila is modeled from the Gulf/PNW → Japan proxy plus a premium (Brazil/Argentina/Australia from
  Japan/Thailand/Indonesia proxies, low confidence); FOB basis values are modeled placeholders until SMC's CFR
  quotes; arrastre, discharge rate and demurrage are user inputs; PPA tariffs are sourced but dated.
- FX: Yahoo PHP=X is unofficial and indicative; BSP is the booking rate (day99 scrape fragile; pesodollar.xlsx
  parser deferred); the 63.65 budget rate is a modeled 12-month forward-strip average of website quotes; AUD/PHP
  depends on Yahoo AUDPHP=X; group FX netting against treasury's book is labelled, not modeled.
- VAT: SBM exemption contested (RMC 55-2014); creditability depends on each BU's output; port charges beyond PPA
  wharfage/dues are estimates.
**Forecasting and statistics**
- Contract-level history starts 2010-06 (origins from 2018-06, ~8 independent 12-month outcomes); ZM empty until
  the paid pull; SB from 2018-12 (zero origins at 96 months → empty scorecard); Chronos-2's clean window (after
  2025-10-20) is too short to score. Everything below 24 scored origins reads "track record building"; most
  horizons will read "futures benchmark wins" — that is the point, not a defect.
- Ratable/time-weighted benchmarks need daily marks from day one of the build; the decision track record is
  empty on demo day and must say so, never be backdated. PSD publication timestamps are approximated (±3 days)
  when the calendar lacks the month.
- Value-trigger percentiles use CPI deflation (lag 15 d); the StoneX 4-year rule is a practitioner convention.
**Risk**
- CFaR95 is a lognormal correlated Monte Carlo with the curve as drift (no jumps, no mean reversion — 2012
  drought, 2022 Black Sea); correlations from short Yahoo histories are shrunk toward defaults; option values use
  realized vol (no listed implied vols); margin stress uses a modeled initial-margin table; earnings-at-risk covers
  the derivative book's MTM, not reported P&L in full.
**Governance and accounting**
- Demo-grade: the persona is a client-asserted header, nobody is authenticated, maker-checker compares labels,
  DOA limits are illustrative and SMC's real committee structure is unknown; the audit hash chain makes tampering
  detectable, not impossible; audit rows survive `clearDemo`. A pilot needs SSO/OIDC, server-side roles, TLS,
  backups and WORM audit export. Hedge accounting (PFRS 9) is a documentation pack plus an informal 80–125 %
  dollar-offset alert, not an accounting engine.
- The SMFB 20 % ceiling is SMFB-only and includes physical forward purchases; corn's 25 % is a flagged proposal.
**Demo and data providers**
- Release timing: November WASDE lands 01:00 PHT Wed 11-Nov (the window check runs on WASDE-676 before that and
  says so); COT release shifts to Mon 16-Nov; usda.gov needs a browser UA and may 403 intermittently; the NASS
  calendar URL is dead (hard-coded 2026–27 dates). SMC facts are dated: the 3Q-2026 17-Q (~14-Nov) and officer
  changes can move figures during interview week.
- Yahoo is unofficial (last-good snapshot with as-of chip for demo day); NASS requires the "not endorsed" notice;
  Databento redistribution rules; SRA/PSA terms unread; World Bank/FAO are CC-BY (not ingested in week 1).
- Paid-data accounting: the ledger counts only Paloma's pulls; if the same key funded CommodityFutures the real
  remaining quota is lower — read the portal before the ZM pull. OpenRouter spend is shared (chats, reports, page
  readings ≈ $0.02, window checks ≈ $0.04) under one cap ($10); cached readings are free.
**Platform and runtime**
- Python: statsforecast/mlforecast/LightGBM/MAPIE/Chronos wheels on Python 3.13 Windows are unverified (numba /
  numpy 2.4 drift); lite mode on the global interpreter is the fallback; `PROC_PYTHON`, never `ML_PYTHON`.
- Nightly runtime grows (quant:recompute 2–4 min with agri roots, procurement jobs +2–5 min, monthly forecast
  +3–5 min, ML training +7 min per asset); the decision backtest is never scheduled.
- Per-module Bonferroni family (fund 6, procurement 4) is enforced in code; the $100 Databento ceiling and the
  nightly paid-pull gate are enforced in code but the portal balance is the truth.
- UI edges: two "Overview" labels when both modules are on; the ₱ glyph may fall back outside Geist Mono; CSS
  hatch patterns may not print with backgrounds off (SVG patterns preferred); the committee report forces light
  without persisting the theme.
- CommodityFutures code fixed when porting: full-sample normalisation leak (`standardizeLevels`,
  `normalizeNassYoY`), WASDE one-report-per-CSV, dead NASS ASB calendar URL, WASDE release-time stamp (T00:00Z).
- SAP/ERP integration and SMC's identity provider are unknown (CSV import first).
