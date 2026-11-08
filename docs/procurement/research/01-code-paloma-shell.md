# code:paloma-shell

## Title
Paloma (Real Assets Dashboard): how to add a switchable "Commodity Procurement" module

## Summary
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

## Key numbers
- Feature sections wired in router.tsx: 9 features [high] src/app/router.tsx as of 2026-11-08
- Assets in UNIVERSE: 6 assets (gold, silver, platinum, palladium, copper, btc) [high] shared/universe.ts as of 2026-11-08
- ML Bonferroni-adjusted alpha today: 0.00833 p-value threshold (0.05/6) [high] shared/ml.ts ML_ALPHA_ADJUSTED = ML_GATE.pValue / ASSETS.length as of 2026-11-08
- ML adjusted alpha if 5 grains added to AssetId: 0.00455 p-value threshold (0.05/11) [high] derived from shared/ml.ts as of 2026-11-08
- ML horizon: 20 trading days (binary up/down) [high] shared/ml.ts ML_HORIZON; ml/features.py H = 20
- Applied migrations: 16 files, 001-074 (072 unused) migrations [high] server/db/migrations/ as of 2026-11-08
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

## Recommendations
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

## Gaps
- Did not open every line of large files (e.g. src/ui/DataTable.tsx body, server/portfolio/*, server/quant/run/*); props/exports were taken from signatures and greps.
- Did not verify whether ml/requirements.txt includes statsmodels/scikit-learn quantile tools needed for ETS/ARIMA forecasting.
- Did not inspect the sibling repo C:\Development Projects\CommodityFutures in this task (out of scope); claims about its USDA adapters come from the task brief only.
- The Databento marketdata client's ability to pull IFUS.IMPACT (ICE sugar) end-to-end is NOT implemented in server/marketdata (only rawSymbolFor knows the format); not tested live.
- Yahoo symbols for grains (ZC=F, ZW=F, KE=F, ZM=F, SB=F) and PHP FX (PHP=X) were not fetched/verified in this session.
- CBOT grain trading-hour specifics and exact Yahoo exchange suffixes (.CBT, .NYB) are from general knowledge, not verified against exchange documentation here.
- Assistant settings key name in server/ai/assistant/budget.ts and full glossary count were not read in detail (count via grep of "id: '").

## Reusable
- [copy-code] Feature route + layout pattern (lazy pages, page() wrapper, RouteTabs) — C:\Development Projects\Paloma\src\features\data\routes.tsx; src\features\data\DataLayout.tsx; src\app\page.tsx: Copy into src/features/procurement/routes.tsx + ProcurementLayout.tsx; spread in src/app/router.tsx; add NAV group in src/app/nav.ts
- [port-pattern] Settings key/value store + admin-guarded PUT with zod — C:\Development Projects\Paloma\server\db\repo.ts (getSetting/setSetting); server\settings\router.ts (/general): Store 'modules' and procurement config (budgets, FX assumptions) as JSON settings; guard writes with requireAdmin registered in server/routes/index.ts
- [copy-code] Background job registry + scheduler + job_runs — C:\Development Projects\Paloma\server\jobs\registry.ts; server\jobs\scheduler.ts; server\macro\jobs.ts: registerProcurementJobs() with procurement.usda / procurement.fx / procurement.forecast / procurement.ai; appears automatically in Data Center → Jobs
- [port-pattern] AI citation pipeline (OpenRouter chat, JSON extraction, URL allow-list, Claim.sourced) — C:\Development Projects\Paloma\server\ai\openrouter.ts; server\ai\sourcing.ts; server\ai\context.ts; shared\ai.ts: Build procurement ContextBlocks (forecasts, USDA, curve, coverage) with source URLs; reuse chat/extractJson/SourcePolicy; persist in a new proc_ai_analyses table
- [copy-code] Contract expiry rules for ZC/ZW/ZS/ZM/SB/KC/CC/CT/LE/HE and IFUS raw symbol builder — C:\Development Projects\Paloma\server\quant\universe\contracts.ts (contractExpiry, rawSymbolFor): Import directly for procurement contract calendars, first-notice warnings and Databento symbol construction
- [copy-code] Python pipeline runner with progress + RESULT protocol and device selection — C:\Development Projects\Paloma\server\ml\python.ts (runPipeline, resolvePython, mlDeviceMode): Run a new ml/procurement_forecast.py entrypoint emitting progress lines and 'RESULT <path>'
- [copy-code] SVG chart library (TimeSeriesChart with bands, ForwardCurveChart, histograms) — C:\Development Projects\Paloma\src\charts\index.ts: Fan charts for forecast P10/P50/P90 via TBand; forward/landed-cost curves via ForwardCurveChart; colours via PALETTE
- [port-pattern] Print-to-PDF factsheet layout — C:\Development Projects\Paloma\src\features\investor\InvestorReportPage.tsx; src\styles\index.css (@media print): Template for the Procurement Committee / CFO report; add a light-theme force on mount
- [copy-code] Component test harness with mocked axios client — C:\Development Projects\Paloma\src\features\data\pages\pages.test.tsx: Copy the vi.mock('../../../api/client') + wrap() QueryClient/MemoryRouter helper for each procurement page
- [copy-code] In-memory test DB with all migrations — C:\Development Projects\Paloma\server\db\client.ts (useTestDb): Call in procurement repo tests after adding 080_* migrations

## Report
# Paloma repo map for a switchable "Commodity Procurement" module

Scope: read-only inspection of `C:\Development Projects\Paloma` (branch `main`, HEAD `4fcbd62`, 2026-11-08). All paths below are absolute under `C:\Development Projects\Paloma\` unless noted. These are code facts; no web sources were needed for this repo map.

---

## 1. How a feature is wired today

**Client composition**
- `src/main.tsx` → `src/App.tsx`. Provider order: `QueryClientProvider` (from `src/store/query-client.ts`), then `ThemeProvider` (`src/app/theme.tsx`), then `SettingsProvider` (`src/store/settings-context.tsx`, which holds `autoRefresh` and the focused `asset`), then `RouterProvider`.
- QueryClient defaults: `staleTime: 30_000`, `retry: 2`, `refetchOnWindowFocus: false`.
- `src/app/router.tsx` is a static array of spread feature routes under one `AppShell`:
```tsx
const children: RouteObject[] = [ ...overviewRoutes, ...portfolioRoutes, ...marketsRoutes, ...quantRoutes,
  ...macroRoutes, ...intelligenceRoutes, ...dataRoutes, ...investorRoutes, ...settingsRoutes, { path: '*', element: <EmptyState .../> } ]
export const router = createBrowserRouter([{ element: <AppShell />, children }])
```
- Feature `routes.tsx` shape. This is `src/features/data/routes.tsx`; portfolio, markets, quant, macro and intelligence are identical:
```tsx
const JobsPage = lazy(() => import('./pages/JobsPage'))
export const routes: RouteObject[] = [{ path: 'data', element: <DataLayout />, children: [
  { index: true, element: page(<DatasetsPage />) }, { path: 'jobs', element: page(<JobsPage />) } ] }]
```
  Single-page features: `investor/routes.tsx`, `settings/routes.tsx` and `overview/routes.tsx` (`{ index: true }`).
- `src/app/page.tsx`: `page(node)` = `<ErrorBoundary><Suspense fallback={<PanelSkeleton rows={6}/>}>{node}</Suspense></ErrorBoundary>`. Pages are `export default function XPage()`.
- Layout pattern, e.g. `src/features/portfolio/PortfolioLayout.tsx`: `<PageHeader eyebrow title description/>` + `<RouteTabs items={[{to:'/portfolio',label:'Holdings',end:true},…]}/>` + `<Outlet/>`. Tabs are routes, so they deep-link.

**Navigation**
- `src/app/nav.ts` exports `NAV: NavGroup[]`. Each group has `{label, items:[{to,label,icon(react-icons/ri),end?}]}`. The groups are Fund (Overview, Portfolio, Investor report), Research (Markets, Quant Lab, Macro & AI, Intelligence) and System (Data Center, Settings).
- `AppShell.tsx` renders `NAV.map(...)` with no filtering.
- `src/features/assistant/starters.ts` `sectionLabel()` also reads `NAV`, so a new group automatically names the assistant context.

**Server**
- `server/index.ts`: cors (localhost only), `express.json({limit:'5mb'})`, `/api` rate limiter (600 req/min, `server/middleware/rate-limiter.ts`), `mountRoutes(app)`, optional static `dist/` when `SERVE_CLIENT=1`, `getDb()` (runs migrations), `startScheduler()`.
- `server/routes/index.ts` is the only mount point. It registers `app.put('/api/ai/settings', requireAdmin)` and similar guards BEFORE the domain routers, then calls `app.use('/api/<domain>', router)`, plus `/api/status` and `/api/health`.
- Domain routers register their jobs as import side effects, e.g. `server/macro/router.ts` calls `registerMacroJobs()`.
- Server imports must end in `.js` (ESM).

**TanStack Query conventions.** Keys are arrays prefixed with the domain name, often as a key object:
- `src/features/data/api.ts`: `dataKeys = { jobs: ['marketdata','jobs'], runs: ['marketdata','runs'], status: ['status'] … }`
- `src/features/settings/api.ts`: `settingsKeys = { secrets:['settings','secrets'], general:['settings','general'], admin:['settings','admin'] }`
- `portfolio/api.ts`: `[KEY,'summary']` with `KEY='portfolio'`, and every mutation invalidates `['portfolio']`.
- AI keys: `['macro','ai','reports',asset]`.
- Polling uses functional `refetchInterval` while a job or report is running (2–3 s, otherwise 15–30 s).

**HTTP client.** `src/api/client.ts`: `axios.create({ baseURL: '/api', timeout: 15_000 })`, then `installAdminInterceptors(api)`. Slow calls pass `{timeout: 60_000|180_000}`. Vite proxies `/api` to `127.0.0.1:${API_PORT||3001}` (`vite.config.ts`). The alias `@shared` points to `./shared`.

**Admin gate (`src/api/admin.ts`, `src/app/AdminGate.tsx`, `server/lib/admin.ts`)**
- The request interceptor adds `X-Admin-Token` from `sessionStorage['gid.adminToken']`.
- On a 401 with body `{error:'admin_required', pinSet}`, the interceptor calls `requestAdminToken()`, which shows the `<AdminGate>` PIN dialog (mounted in `AppShell`), then replays the request once (`_adminRetried`).
- Server side:
  - `requireAdmin` checks `tokenValid(req.get('x-admin-token'))`.
  - Tokens live in memory with a 30-minute idle timeout (`TOKEN_IDLE_MS`).
  - The PIN is a scrypt hash in settings key `admin.pinHash`.
  - 5 failures in 5 minutes triggers a lockout.
  - Endpoints: `POST /api/admin/pin|unlock|lock`, `GET /api/admin/status`.
  - `npm run admin:reset-pin` (`scripts/reset-pin.ts`) deletes the hash.

**Error and empty states**
- `ErrorNote({error,onRetry})`, `PanelSkeleton({rows})`, `EmptyState({title,children,action,compact})`.
- `NotConfiguredState({info})` with `isNotConfigured(x)` (from `src/ui/EmptyState.tsx`) for `{status:'not_configured', missing:[ENV], message}` (`shared/api.ts` `NotConfigured`).
- The typical page body: `q.isLoading ? <PanelSkeleton/> : q.error ? <ErrorNote error onRetry={()=>q.refetch()}/> : …`.
- Quant wraps this logic in `QuantQuery<T>` (`src/features/quant/components/QuantQuery.tsx`).
- `errorMessage(err)` in `src/features/data/api.ts` extracts `{message|error}` from an axios error.

---

## 2. Settings storage, admin flow, feature flags

**Storage**
- `server/db/migrations/001_core.sql`: `settings(key TEXT PK, value TEXT JSON)`.
- `server/db/repo.ts`: `getSetting<T>(key, fallback)` (JSON.parse) and `setSetting(key, value)` (upsert).
- Keys in use: `ai.model`, `ai.online`, `databento.budget`, `ml.device`, `fund`, `portfolio.settings`, `scheduler`, `scheduler.lastRun`, `admin.pinHash`, `ml.yahooFullHistory.<symbol>`, plus the assistant settings (`server/ai/assistant/budget.ts`).
- `server/lib/env.ts` reads numeric settings directly (`numberSetting('databento.budget', …)`).
- API keys: `secrets` table (`074_secrets.sql`), AES-256-GCM with `data/secret.key`. `SECRET_NAMES = ['DATABENTO_API_KEY','OPENROUTER_API_KEY','FRED_API_KEY','CFTC_APP_TOKEN']` (`server/lib/secrets.ts`). Read order: Settings, then `.env`, then empty (`env.*` getters). Adding a key (e.g. USDA NASS, or an FX provider) means:
  - extending `SECRET_NAMES`;
  - adding a `META` entry and a `currentValue` case in `server/settings/router.ts`;
  - adding a probe in `server/settings/probes.ts`;
  - adding an `env` getter;
  - adding the integration boolean to `IntegrationStatus` (`shared/api.ts`).

**Types.** `shared/settings.ts` holds `SecretView`, `SecretsResponse`, `SecretTestResult`, `AdminStatus`, `AdminUnlockResponse` and `GeneralSettings {databentoBudget; mlDevice}`.

**API**
- `server/settings/router.ts`:
  - `GET /api/settings/secrets`
  - `PUT|DELETE /secrets/:name` (requireAdmin)
  - `POST /secrets/:name/test`
  - `GET /general`; `PUT /general` (requireAdmin, zod `generalSchema`)
  - `adminRouter`
- Client: `src/features/settings/api.ts` provides `useGeneralSettings`, `useSaveGeneral`, `useSecrets`, `useAdminStatus` and `useLock`. `SettingsPage.tsx` is a `PageHeader` plus a 2-column grid of Panels (`ApiKeysPanel`, `ModelPicker`, `BudgetPanel`, `AssistantSettingsPanel`, `SchedulerPanel`, `MlDevicePanel`, `TickerSettingsPanel`, `AdminPanel`, `StoragePanel`).
- Browser-only preferences: `localStorage` keys `gid.theme`, `gid.asset`, ticker config.

**Feature flags / modules / tenants: none exist.**
- Searching for `featureflag|feature_flag|tenant|enabledModules|modules.enabled|VITE_*|import.meta.env` across src, server, shared, scripts and docs returns nothing.
- `NAV`, `router.tsx` children and `mountRoutes` are unconditional.
- Single-user, local-only. `HOST=127.0.0.1` by default; the admin PIN is the only access control.

**Suggested switch, built from existing patterns:**
1. `shared/modules.ts`: `type ModuleId = 'procurement' | …`, `MODULES` metadata, `ModulesConfig {enabled: ModuleId[]}`.
2. Server:
   - `getSetting('modules', DEFAULTS)` merged with a build/env default (`MODULES=procurement`);
   - `GET /api/modules` (open);
   - `PUT /api/modules` guarded in `server/routes/index.ts` with `requireAdmin`;
   - `requireModule('procurement')` middleware in front of `app.use('/api/procurement', …)` that returns 404 `{error:'module_disabled'}`;
   - jobs skip themselves when the module is disabled. The scheduler already tolerates unknown or unregistered names.
3. Client:
   - `useModules()` query (key `['modules']`);
   - `NavItem.module?: ModuleId`, filtered in `AppShell`;
   - routes stay statically spread, but the procurement Layout renders an `EmptyState("Module not enabled")` when off, so deep links fail honestly;
   - a Settings "Modules" panel (admin PIN).
4. Optional per-customer build: `VITE_MODULES` read via `import.meta.env` to tree-shake the lazy imports.

---

## 3. UNIVERSE / AssetId: can grains join, or do they need a separate universe?

**The model** (`shared/universe.ts`):
- `AssetId = 'gold'|'silver'|'platinum'|'palladium'|'copper'|'btc'`; `ASSETS` array.
- `AssetClass = 'precious'|'industrial'|'crypto'`.
- `PriceUnit = 'oz'|'lb'|'BTC'`; `TradingSession = 'globex'|'24x7'`.
- `Exchange = 'COMEX'|'NYMEX'|'CME'` with `YAHOO_SUFFIX: Record<Exchange,string>`.
- `FuturesProduct {root,name,exchange,yahoo,contractSize,pointValue,tickSize,activeMonths,seasonalMonths?,cashSettled}`.
- `AssetSpec {id,label,short,assetClass,spot,displaySpot?,priceUnit,unitLabel,displayDecimals,session,futures[],etfs[],miners?,benchmarkEtf,physical,cot,basis?,colorVar}`.
- Helpers: `futuresRoots()`, `assetOfSymbol()`, `yahooContractSymbol()`, `RELATIVE_VALUE_PAIRS`.

**Everything that iterates `ASSETS`** and would automatically pick up grains (non-test files):
- shared: `ml.ts`, `marketdata.ts`, `overview.ts`, `portfolio.ts`, `glossary.ts`
- server/ai: `context.ts`, `assistant/prompt.ts`
- server/data: `liquidity-instruments.ts`
- server/macro: `catalog.ts`, `service.ts`
- server/marketdata: `yahoo.ts`
- server/markets: `router.ts`
- server/ml: `cli.ts`, `data.ts`, `repo.ts`, `router.ts`, `service.ts`
- server/portfolio: `csv.ts`, `service.ts`, `views.ts`
- server/quant: `router.ts`, `run/compute.ts`, `service.ts`, `universe/registry.ts`, `universe/seasonal.ts`, `universe/specs.ts`
- src/app: `AssetPicker.tsx`, `tickerConfig.ts`
- src/design: `tokens.ts`
- src/features/intelligence: `pages/SignalPage.tsx`
- src/features/investor: `InvestorReportPage.tsx`
- src/features/macro: `lib.ts`, `pages/DashboardPage.tsx`, `pages/PositioningPage.tsx`
- src/features/markets: `charts/chartTheme.ts`, `lib/symbols.ts`, `pages/ComparisonPage.tsx`, `pages/LiquidityPage.tsx`
- src/features/portfolio: `components/ImportWizard.tsx`, `components/LongRunPanel.tsx`, `components/TransactionForm.tsx`, `components/useChartColors.ts`, `scenario/ScenarioPage.tsx`
- src/features/quant: `pages/CurvePage.tsx`
- src/hooks: `useAutoRefresh.ts`

**Hard compile breaks if the union types grow:**
- `Record<AssetClass,…>`: `ASSET_CLASS_LABEL` (shared/universe.ts:10), `DRIVER_SETS` (server/macro/scorecard.ts:315), `REGIMES_BY_CLASS` (server/quant/validation/regimes.ts:127). Also `CLASS_ORDER` in `src/app/AssetPicker.tsx:8`.
- `Record<PriceUnit,…>`: `UNIT_WORD` in `src/features/markets/components/RatioPanel.tsx:12` and `server/macro/catalog.ts:138`; `SIZE_UNIT` in `server/quant/universe/specs.ts:30`.
- `Record<Exchange,string>`: `YAHOO_SUFFIX`. CBOT `.CBT` and ICE `.NYB` are missing.
- CSS: each asset needs `--asset-<id>` in `:root`, `.dark`, `@theme inline` (`--color-asset-*`) and `@media print` in `src/styles/index.css`.

**Semantic side effects (the decisive argument against extending AssetId):**
- **ML gate changes for the metals.** `ML_TEST_COUNT = ASSETS.length` gives `ML_ALPHA_ADJUSTED = 0.05/6 = 0.00833` today; with 11 assets it would be `0.05/11 = 0.00455`. Existing gold/silver PASS verdicts could flip, and `server/ml/service.ts` would train every grain with `--n-tests` (about 7 min per asset per CLAUDE.md).
- **Quant engine:** `server/quant/universe/registry.ts:84` builds calendar/butterfly/seasonal structures for every `UNIVERSE[asset].futures`, which adds run time (`quant:recompute` is about 35 s today) and puts grains into the fund's scanner.
- **Databento:** `DATABENTO_ROOTS = futuresRoots()` with a single `DATABENTO_DATASET = 'GLBX.MDP3'` (`shared/marketdata.ts`). CBOT grains (ZC, ZW, KE, ZM, ZS, ZL) are on GLBX. ICE sugar #11 (SB) and coffee (KC) are on `IFUS.IMPACT`, which the marketdata client does not call. Paid incremental pulls would grow.
- **Sessions:** `TradingSession` assumes the Globex metals week; CBOT grain hours (overnight + day session with a break) differ. `useAutoRefresh.isSessionOpen` would be wrong.
- **Units:** grains quote in US cents/bu (ZC/ZW/KE/ZS), $/short ton (ZM) and cents/lb (SB). `PriceUnit`, `unitLabel`, `fmtOz` and the `pointValue` semantics (dollars per 1.00 price point, i.e. per 1 cent for ZC = $50) all need care.
- **Fund-wide surfaces:** `AssetPicker`, ticker (`tickerConfig.ts`), overview strip (`shared/overview.ts assetTicks`), portfolio instrument seeding (`server/portfolio/repo.ts universeInstruments`), macro COT refresh (`COT_MARKETS`), Investor masthead `CLASSES`, and the AI system prompts. `server/ai/prompts.ts systemPrompt` says "senior real-assets analyst of a fund"; `assistant/prompt.ts UNIVERSE_LINE`/`ASSISTANT_RULES` restrict scope to "this fund".
- **Existing escape hatch:** `server/quant/testing/fakeAssets.ts` passes specs as parameters to pure builders, so the pure quant code can already run on non-universe specs.

**Verdict.** Use a separate procurement registry, e.g. `shared/procurement/commodities.ts`, with `ProcCommodityId = 'corn'|'wheat_srw'|'wheat_hrw'|'soymeal'|'sugar'|…`.
- Reuse the `FuturesProduct` shape, extended: `exchange` widened to `'CBOT'|'ICE'`, `quoteUnit:'c/bu'|'$/st'|'c/lb'`, `tonsPerContract`, `databentoDataset`.
- Add procurement-only fields: Philippine landed-cost parameters (freight route, tariff, FX `PHP=X`), basis, consuming business units.
- Reuse directly:
  - `server/quant/universe/contracts.ts` `contractExpiry()`, which already has ZC/ZW/ZS/ZM, SB, KC, CC, CT and LE/HE/GF rules;
  - `rawSymbolFor()` with IFUS.IMPACT support (comment: "VERIFIED live 2026-07-02");
  - `prices_daily` (symbol-generic) via the Yahoo service, for `ZC=F`, `ZW=F`, `KE=F`, `ZM=F`, `SB=F`.
- Tag each commodity with `module:'procurement'` so the fund universe stays untouched.

---

## 4. UI primitives (`src/ui/index.ts`)

| Primitive | Props |
|---|---|
| `Panel` | `title?, eyebrow?, actions?, provenance?: ProvenanceProps, density?: 'comfortable'|'dense', className?, bodyClassName?, as?`; `Panel.Divider`. "Panels never nest visually." |
| `Provenance` | `source, asOf?, modeled?, note?`. Renders "Source · data through 30 Sep 2026" and a **Modeled** chip when `modeled`. |
| `Stat` | `label, value, delta?, deltaValue? (sign colour), hint?, size?: 'sm'|'md'|'lg'|'hero' (hero = Fraunces display), align?` |
| `Chip` | `tone?: 'strong'|'moderate'|'watch'|'avoid'|'neutral'|'modeled'|'brand', title?`. Always carries text. |
| `PageHeader` | `eyebrow?, title, description?, actions?` (serif h1). |
| `Segmented<T>` | `value, options: T[] | {value,label}[], onChange, size?, ariaLabel` (required). |
| `RouteTabs` | `items: {to,label,end?}[]` |
| `DataTable<T>` | `columns: Column<T>[] {key, header, cell(row), sortValue?, numeric?, className?}, rows, rowKey, empty?, initialSort?, onRowClick?, dense?, footer?, caption?` |
| `Explainer` | `title? ('How to read this'), ask?, children`. Native `<details>` plus an "Ask about this" button that opens the assistant. |
| `HelpTip` | `term, ask?, children` (tooltip plus assistant link). |
| `EmptyState` / `NotConfiguredState` / `isNotConfigured` | see §1 |
| `Field` / `Input` / `Select` / `Textarea` | `Field {label, hint?, error?, className?}`. Inputs are styled natives; `type=number` gets `.num`. |
| `Skeleton` / `PanelSkeleton` / `ErrorNote` | see §1 |
| `Button` | `variant?: 'primary'|'secondary'|'ghost'|'danger', size?: 'sm'|'md'` |
| `ErrorBoundary` | `fallback?` |

Other reusable components:
- `src/features/portfolio/components/Drawer.tsx`: focus-trapped side panel, useful for approval and PO forms.
- `AllocationBar`, `MonthlyHeatmap`.
- `src/features/quant/components/chips.tsx`: `TierChip`, `ActionChip`, `OosChip`.
- `WhyVerdict` / `FactorMeter`.
- `TradeTicket`.

**Charts, three libraries:**
- **Custom SVG** (`src/charts/index.ts`, ported from CommodityFutures, colours via `PALETTE` in `style`):
  - `TimeSeriesChart {dates, series: TSeries[{key,label,values,color,width?,dash?,quiet?,fillToZero?}], bands?: TBand[{upper,lower,color,opacity}], refLines?, height?, yFormat, tooltipExtra?, ariaLabel, maxPoints?, yDomain?}`. Bands make this the natural fan chart for forecast intervals.
  - `ForwardCurveChart {curves: CurveSeries[{key,label,color,dash?,nodes:[{days,label,price,active?}]}], yFormat?, height?}`. Fits forward-curve and landed-cost curves.
  - `OutcomeHistogram {bins,format,unit}`, `EquityCurve {points:{date,model,passive,drawdown}}`, `SeasonalPattern`/`BandCrossingChart`, `PerYearOverlay`, `SeasonalReturnsHeatmap`, `SpreadChart`, `RegimeGateChart`, `WindowStatsTable`.
  - Frame helpers: `ChartLegend`, `ChartTooltip`, `ChartEmpty`, `useChartWidth`.
- **Print-safe SVG:** `src/features/investor/NavChart.tsx` (rebased fund vs benchmark).
- **recharts 3.7:** `portfolio/components/TimeChart.tsx`, macro `PairChart`, Correlations, Positioning, markets RatioPanel/Comparison/Curve/Liquidity, `LongRunPanel`. Style comes from `markets/charts/recharts.ts rechartsStyle()` and `useChartTheme()`.
- **lightweight-charts 5.1 (canvas):** `markets/charts/PriceChart.tsx`, `IndicatorChart.tsx`, `lwc.ts baseChartOptions`. Colours resolve through `chartTheme.ts toRgba()` and `useChartTheme()`, which re-resolves on theme change.

---

## 5. Investor report as the template for a Procurement Committee / CFO report

`src/features/investor/InvestorReportPage.tsx` (265 lines), route `/investor`:

**Data.** Five `useQuery` calls:
- `['portfolio','summary']`, `['portfolio','performance',DEFAULT_BENCHMARK]`, `['portfolio','risk']`, `['portfolio','holdings']`;
- `['ai','reports','portfolio_commentary','latest']`: lists `/ai/reports?kind=portfolio_commentary&limit=10`, takes the latest succeeded report, then GETs `/ai/reports/:id`.

**Layout**
- `<article className="mx-auto max-w-[920px] print:max-w-none">`.
- A `no-print` bar with "Download PDF" → `window.print()`.
- Masthead: `border-b-2 border-foreground`, `.label` eyebrow, `display text-[2.5rem] font-light` title, as-of and inception dates on the right.
- Key figures: 4-column grid of `KeyFigure` (serif or sign-coloured `.num`).
- Two-column body `md:grid-cols-[1.6fr_1fr] print:grid-cols-[1.6fr_1fr]`:
  - left: AI commentary (headline, paragraph, bullets, plus the footnote "Drafted with AI assistance (model) … reviewed by the manager"), `NavChart`, monthly-returns table;
  - right: `FactTable` sections (Allocation, Largest positions, risk facts).
- Empty state when `summary.empty`.

**PDF path.** The browser prints. `src/styles/index.css` `@media print` forces the light token set (including `--asset-*` and `--series-*`), sets `@page {margin:14mm}` and hides `.no-print` (sidebar, TopBar). `AppShell` main has `print:p-0`. There is no server-side PDF.

**Light-theme default: not implemented.**
- `.impeccable.md` says "the Investor view defaults to light", but nothing calls `setTheme` per route.
- `index.html` sets `class="dark"` and only removes it when `localStorage['gid.theme']==='light'`.
- Only print output is light.
- A CFO report page should call `useTheme().setTheme('light')` on mount (and restore on unmount) or wrap itself in a light-scoped container.

**Template.** For `/procurement/committee`: copy the masthead + KeyFigure + two-column structure.
- Key figures: budget vs committed cost (PHP/USD), coverage %, avg cost vs budget, savings vs benchmark.
- Left column: AI committee memo with citations, coverage-ladder chart, decisions table.
- Right column: FactTables (positions/hedges, supplier exposure, risk limits, forecast accuracy).
- Footnote with Modeled/AI provenance.

---

## 6. Data Center: jobs, job_runs, scheduler

**Registry** (`server/jobs/registry.ts`):
- `registerJob(name, description, fn: (ctx:{progress(f,msg?),log(msg)}, params?) => Promise<string|void>)`.
- `runJob(name, params)` starts the job in the background, one run per name (`JobBusyError`), and records it in `job_runs` via `startJob()` (`server/db/repo.ts`). Logs go to `detail.logs`. `listJobs()` and `jobStatus()` expose state.
- `job_runs(id, name, state CHECK running|succeeded|failed, started_at, finished_at, message, detail)` (`001_core.sql`).

**Existing registrations:**
- `server/marketdata/jobs.ts`: `marketdata.yahoo`, `marketdata.databento.incremental`, `marketdata.databento.backfill`.
- `server/macro/jobs.ts`: `macro.fred`, `macro.cot`, `macro.refresh`.
- `server/ml/router.ts`: `ml.train`, `ml.infer`.
- `server/quant/router.ts`: `quant.recompute`.
- `server/portfolio/service.ts`: `portfolio.nav`.

**API**
- `server/jobs/router.ts`: `GET /api/jobs`; `POST /api/jobs/:name/run` (body = params; 202/404/409).
- `GET /api/marketdata/jobs/runs?limit&name`.
- `GET|PUT /api/marketdata/schedule` (PUT admin-guarded).

**Scheduler** (`server/jobs/scheduler.ts`):
- `DEFAULT_SCHEDULE = {enabled:true, timeUtc:'22:30', skipWeekends:true, jobs:['marketdata.yahoo','marketdata.databento.incremental','macro.refresh','quant.recompute','ml.infer','portfolio.nav']}`, stored in settings `scheduler`.
- Runs sequentially and skips unknown names ("skipped (not registered)").
- Ticks every 60 s; `OFFLINE=1` or `SCHEDULER=0` disables it.

**UI.** `src/features/data/pages/JobsPage.tsx`:
- `JobsTable` lists every registered job with a "Run now" button automatically.
- `LAUNCHED_ELSEWHERE` maps parameterised or paid jobs to their own screen.
- "Recent runs" reads `job_runs`; `ScheduleForm` toggles the job list.
- Datasets tab: `server/marketdata/freshness.ts DATASETS[]` (`{table,dateCol,symbolCol,sourceCol,maxAgeDays,jobs()}`) plus `src/features/data/labels.ts DATASET_LABEL`. New procurement tables (USDA, forecasts, FX) should be added to both to appear with freshness and stale flags.

**Adding a job type:**
1. Create `server/procurement/jobs.ts` with an idempotent `registerProcurementJobs()` that registers `procurement.usda`, `procurement.fx`, `procurement.forecast`, `procurement.ai` (names must match `/^[\w.:-]+$/`).
2. Call it at the top of `server/procurement/router.ts`.
3. Mount the router; the job appears in Data Center → Jobs automatically.
4. Optionally add it to the schedule list (the user saves the schedule; `DEFAULT_SCHEDULE` only applies to installs that never saved one).
5. Inside `fn`, return early with a message when the module is disabled.

---

## 7. AI domain: adding a procurement analysis with citations and AI/Modeled provenance

**Pieces**
- `server/ai/openrouter.ts`: `chat(messages, {apiKey, model, maxTokens, fetchImpl, retries, backoffMs, onError}) → {text, citations, tokens, costUsd, finishReason}`, plus `extractJson<T>()` and `reasoningBudget()`.
- `server/ai/context.ts`: `ContextBlock {name, present, asOf, text, urls[]}`. Builders `macroBlock`, `cotBlock`, `quantBlock`, `mlBlock`, `portfolioBlock` each state their data date and say "not available" explicitly.
- `server/ai/prompts.ts`: `systemPrompt(online)` carries the sourcing rules (cite only web results or context URLs; never fabricate); `shapeFor(kind)` gives the JSON schema per kind; `buildMessages()`.
- `server/ai/sourcing.ts`: `SourcePolicy(citations, contextUrls)` allow-list, `isValidUrl`, `normalizeUrl`, `normalizeReport(kind, raw, policy)`. Unverifiable URLs are dropped and counted (`droppedSources`); claims without a surviving source get `sourced:false` (`unsourcedCount`).
- `server/ai/service.ts`: `startReport(req)` inserts a running row, returns the id, and later completes or fails it. `parseRequest` validates kind and `isAssetId(metal)`.
- `server/ai/repo.ts`: `insertRunning`, `completeReport`, `failReport`, `getReport`, `listReports`, `failOrphans`.
- `server/ai/settings.ts`: `ai.model` (default `env.openrouterModel = 'anthropic/claude-sonnet-4.6'`), `ai.online` (`:online` web search).
- Router: `/api/ai/status|settings|models|reports`. POST returns 202 when started, or a `NOT_CONFIGURED` body when `OPENROUTER_API_KEY` is missing.
- Shared types (`shared/ai.ts`): `SourceRef`, `Claim {text,sources,sourced}`, `Driver`, the `ReportBody` union, and `AiReport` (with `context[]`, `droppedSources`, `unsourcedCount`, `costUsd`, `asOf`).
- Client: `src/features/macro/ai/ReportReader.tsx` renders claims with source links or a "Unsourced" `watch` chip; `ReportHistory`, `ModelPicker`.

**Why a new `kind` is not enough**
- `041_ai_reports.sql` has `kind CHECK IN ('macro_brief','trade_brief','portfolio_commentary','ask')` and `metal TEXT NOT NULL`, indexed by `(kind, metal, created_at)`.
- `parseRequest` rejects non-AssetId values.
- Extending it would need a table-rebuild migration (the 070 pattern) and widening `metal`.

**Cleaner approach**
- New table `proc_ai_analyses(id, kind CHECK('purchase_window','committee_memo','supplier_risk','ask'), commodity, horizon, request, response, sources, context, model, status, as_of, tokens, cost_usd, dropped_sources, unsourced_count, created_at)`.
- Reuse `chat`, `extractJson`, `SourcePolicy`, `isValidUrl` and the `Claim` shape verbatim.
- New context builders:
  - `procForecastBlock` (all methods with error metrics and data dates);
  - `procCurveBlock` (forward curve, carry);
  - `procUsdaBlock` (WASDE/NASS/FAS with source URLs, which become allowed citations);
  - `procCotBlock` (reuse `cotBlock` logic with grain CFTC codes);
  - `procCoverageBlock` (requirements vs hedges);
  - `procLandedCostBlock`.
- Prompt: a new system prompt for a "group commodity-procurement analyst", with JSON shape `{verdict:'buy_now|scale_in|wait', windowStart, windowEnd, alignment:[Driver], risks:[Claim], invalidation, confidence}`.
- Provenance: every AI output shows `Chip tone="modeled"` (or a new tone `ai`, which would need a `.chip-ai` class) plus the footnote "AI-drafted (model), data as of …".

**Assistant integration**
- `server/ai/assistant/context.ts serverBlocks()` switches on the first path segment; add `case 'procurement': return [procurement blocks]`.
- Widen the scope in `ASSISTANT_RULES` (`server/ai/assistant/prompt.ts`), which currently declines anything outside "this fund".
- Add glossary entries (`shared/glossary.ts`, 29 `GlossaryEntry {id, term, aliases, title?, short, body, more?}`): landed cost, coverage ratio, MAPE/MASE, basis, CFR/FOB, WASDE.
- Add starter questions (`src/features/assistant/starters.ts startersFor`) and page summaries (`summaries.ts`, ≤3,800 chars) via `useAssistantContext(build, deps)`.
- Assistant budget: `server/ai/assistant/budget.ts` (monthly cap summed from `ai_chat_messages` + `ai_reports`). New AI tables should be added to `monthSpendUsd()` or they escape the cap.

---

## 8. ML domain

**Contract** (`shared/ml.ts`, 458 lines):
- `ML_HORIZON = 20` (trading days); `ML_GATE {pValue .05, auc .55, hit .52, minTestYears 3, minTrainYears 5, recentYears 2, recentMinAuc .5}`.
- `ML_TEST_COUNT = ASSETS.length`; `ML_ALPHA_ADJUSTED`.
- `FEATURES: FeatureSpec[]` (31 features: momentum/vol/trend/cross-asset/macro/positioning/curve/seasonal/flows, each with `source`, `optional`, `optionalFor`, `classes`, `onlyFor`, `needsPair`). Helpers `featuresFor(asset)`, `isOptionalFor()`, `mlInstrumentFor(asset) = '<front root>.out'`.
- Types: `MlRunSummary`, `MlRunDetail`, `MlPrediction`, `MlGate`, `MlPermutation`, `MlCompute`, `MlDeviceMode`.

**Server**
- `server/ml/data.ts`: `ML_SYMBOLS` from `UNIVERSE`, `HISTORY_FROM='2000-01-01'`; `refreshYahooInputs`; `exportFeatures(asset)` writes `data/ml/features_<asset>.csv`.
- `server/ml/features.ts`: pure feature builders `rollingZ`, `asOf`, `rsi`, `seasonalDrift`, `cotSeries`, `oiFeatures`, `buildFeatureMatrix`, `matrixToCsv`.
- `server/ml/python.ts`: `resolvePython()` (ml/.venv), `runPipeline(args, onProgress, {device})` parses the `RESULT <path>` line and progress lines; `mlDeviceMode()`.
- `server/ml/service.ts`: `trainMetal`, `trainAll`, `inferAll`, `MAX_MODEL_AGE_DAYS = 7`.
- `server/ml/repo.ts`: `ml_runs` / `ml_predictions` (050, rebuilt in 070 without the gold/silver CHECK); `publishArtifact()` writes `ml:predictions`.
- `server/ml/router.ts`: `/api/ml/status|predictions|runs|runs/:id|train|infer`.

**Python** (`ml/pipeline.py`):
- CLI `train|infer|version --metal/--asset <path-safe id> --data-dir --n-perm --n-tests --device --fast`, writing `train_<id>.json`.
- `H = 20` lives in `ml/features.py` (not a CLI arg).
- Families: XGBoost hist trees + torch L2 logistic (`ml/models.py`).
- Purged walk-forward by calendar year, 252-row circular-shift permutation test, Bonferroni gate, calibration bins, Wilson bands.
- Tests: `ml/test_pipeline.py` (`npm run ml:test`).

**Gap vs procurement needs.** The pipeline is a *directional classifier* (P(up) over 20 days). Procurement needs *monthly price-level forecasts* (12-month horizon, quantiles) and *requirement (volume) forecasts*, each compared across methods with error tracking.

**Recommended addition (reuse the plumbing, new model code):**
- `ml/procurement_forecast.py` with an entrypoint like `forecast --commodity corn --horizon-months 12 --methods naive,snaive,ets,arima,xgb_quantile,curve_implied`. Method set:
  - naive / seasonal-naive / drift baselines;
  - statsmodels ETS/ARIMA (check that `statsmodels` is in `ml/requirements.txt`; not verified);
  - XGBoost quantile regression on monthly features (USDA stocks-to-use, COT, curve carry, DXY, PHP FX);
  - futures-curve-implied forecast (the forward price as forecast);
  - optional ensemble.
- Rolling-origin backtest producing per-method, per-horizon MAE, RMSE, MAPE, sMAPE, MASE (vs seasonal naive), bias, pinball loss and interval coverage (P10–P90 hit rate).
- Reuse `runPipeline()` and `mlDeviceMode()`; register `procurement.forecast` as a job.
- New tables:
  - `proc_forecast_runs(id, commodity, kind 'price'|'requirement', method, horizon_months, trained_at, data_through, params, metrics_json, status)`;
  - `proc_forecast_points(run_id, target_month, p10, p50, p90)`;
  - `proc_forecast_actuals(commodity, month, actual)`, so live errors are scored as actuals land (forecast-vs-actual tracking, not just backtest).
- Keep the binary 20-day ML untouched. If a grain directional signal is ever wanted, run it with its own `--n-tests` family size so the metals' α is unaffected.

---

## 9. Testing conventions

- **Vitest 4** (config in `vite.config.ts`):
  - `environment: 'node'`, `globals: true`;
  - include `src/**/*.test.{ts,tsx}`, `server/**/*.test.ts`, `shared/**/*.test.ts`;
  - `setupFiles: ['./vitest.setup.ts']` (jest-dom + `asyncUtilTimeout: 10_000`);
  - `testTimeout: 30_000`.
- **Component tests** start with `// @vitest-environment jsdom`. Mocking pattern (`src/features/data/pages/pages.test.tsx`):
```ts
const get = vi.fn(); const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a) => get(...a), post: (...a) => post(...a), put: vi.fn() } }))
function wrap(node) { const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>) }
```
  Fixtures are typed against `@shared/*` (e.g. `src/features/markets/__fixtures__/*.json`).
- **Server tests:**
  - `useTestDb()` (`server/db/client.ts`) swaps in an in-memory DB with all migrations applied;
  - HTTP-level tests build `express()` + `mountRoutes(app)` on port 0 and call `fetch` (`server/settings/settings.test.ts`);
  - test hooks: `__resetAdminForTests()`, `__setKeyForTests()`, `__setAssistantDeps()`;
  - OpenRouter is tested by injecting `fetchImpl` (`server/ai/openrouter.test.ts`, `service.test.ts`);
  - pure modules are tested directly (`server/quant/**`, `server/ml/features.test.ts`);
  - migration test: `server/db/migrate.test.ts`.
- **E2E** (`playwright.config.ts`):
  - ports API 3901, web 5901; `workers: 1`; projects desktop (1366×860) and phone (Pixel 7, `@mobile` grep).
  - `e2e/start-api.mjs` deletes and recreates `data/e2e.db`, seeds via `server/portfolio/seed-demo.ts` (online, free Yahoo), then runs the API with `SCHEDULER=0 OFFLINE=1`.
  - `e2e/smoke.spec.ts`: `ROUTES[]` checks that each page shows `main h1`, has no console errors and no horizontal overflow. **New procurement routes must be added here.**
  - `e2e/flows.spec.ts`: ledger subscription, masked keys + PIN prompt, Ctrl+J assistant streaming.
- Procurement demo data should follow `seed-demo.ts`: a separate `DB_PATH`, never the real DB, with a `--clear` option.

---

## 10. Design tokens and conventions

**`src/design/format.ts` API:** `fmtNum(n,d=2)`, `fmtSigned`, `fmtUsd(n,d=2)`, `fmtUsdSigned`, `fmtUsdCompact`, `fmtCompact`, `fmtPct(fraction,d)`, `fmtPctSigned`, `fmtRatio`, `fmtOz`, `fmtDate(iso)`, `fmtDateTime`, `fmtAge`. All use an em dash for missing values and a typographic minus. **There is no PHP-currency, tonnage, cents/bu or $/t formatter**; procurement needs `fmtPhp`, `fmtTonnes`, `fmtCentsBu` and `fmtPerTonne`.

**`src/design/tokens.ts`:**
- `PALETTE` (brand, foreground, muted, faint, border, surface, surface2, pos, neg, modeled, `series[6]`, deprecated gold/silver);
- `ASSET_COLOR` derived from `UNIVERSE[].colorVar`;
- `cssVar(name)`;
- `TIER` (STRONG/MODERATE/WATCH/AVOID → fill/text/chip);
- `VALIDATION_CHIP` (passed→chip-strong, failed→chip-avoid, untested→chip-neutral);
- `signColor(v)`;
- `CHART_INITIAL_SIZE`.

**CSS** (`src/styles/index.css`, OKLCH, light `:root`, `.dark` default):
- Colour tokens: `--background`, `--surface(-2,-3)`, `--border(-strong)`, `--foreground`, `--muted`, `--faint`, `--brand(-soft,-strong)`, `--pos(-text)`, `--neg(-text)`, `--modeled(-text)`, `--tier-{strong,moderate,watch,avoid}(-text)`, `--series-1..6`, `--asset-{gold,silver,platinum,palladium,copper,bitcoin}`.
- Fonts: `--font-display` (Fraunces), `--font-sans` (Geist), `--font-mono` (Geist Mono); `--text-2xs`; `--shadow-panel`.
- Component classes: `.num` (mono tabular, slashed zero), `.label` (2xs uppercase tracking 0.08em, muted), `.display` (Fraunces).
- Chip classes: `.chip-strong|moderate|watch|avoid|neutral|modeled|brand`.
- Utilities: `bg-surface`, `text-muted`, `text-pos-text`, `border-border`, `no-print`.
- Rules from CLAUDE.md:
  - never raw hex or Tailwind grays;
  - SVG uses `style={{stroke: PALETTE.x}}`;
  - canvas uses `cssVar()` / `useChartTheme()`.
- **For procurement commodities:** use `--series-*` or new `--commodity-<id>` vars defined in `:root`, `.dark`, `@theme inline` and `@media print`, not `--asset-*`.

**Typical page composition** (Data Center Jobs page):
```tsx
export default function JobsPage() {
  const runs = useJobRuns(40)
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-4">
        <Panel title="Registered jobs" eyebrow="All domains" density="dense" provenance={{ source: 'In-process job registry', note: 'one run per job at a time' }}>
          <JobsTable />
        </Panel>
        <Panel title="Recent runs" density="dense" provenance={{ source: 'job_runs table', note: 'latest 40' }}>
          {runs.isLoading ? <PanelSkeleton rows={5} /> : runs.error ? <ErrorNote error={runs.error} onRetry={() => runs.refetch()} />
            : <DataTable dense columns={runColumns} rows={runs.data!} rowKey={(r) => String(r.id)} caption="Recent job runs" empty="No job has run yet." />}
        </Panel>
      </div>
      …
    </div>)
}
```
- Editorial pages (Overview, Investor) use `PageHeader` + comfortable Panels + `Stat size="hero"`; terminal pages (Quant, Data) use `density="dense"` and `DataTable dense`.
- Every Panel carries `provenance` ("Source · data through"), and modeled figures add `modeled: true`.

---

## Proposed procurement module skeleton (fits the conventions)

- `shared/procurement.ts` (types) and `shared/procurement/commodities.ts` (registry).
- `server/procurement/{router.ts, jobs.ts, repo.ts, service.ts, landed-cost.ts, usda/*.ts, forecast.ts, ai.ts}`, mounted as `/api/procurement` behind `requireModule('procurement')`. Config writes are guarded with `requireAdmin` in `server/routes/index.ts`.
- Migrations `080_procurement.sql`… covering:
  - requirements plan;
  - business units;
  - suppliers, contracts, purchase orders and approvals;
  - hedges;
  - budgets;
  - forecast runs, points and actuals;
  - AI analyses;
  - an audit log (copy the `pf_audit_log` pattern from 010).
- `src/features/procurement/{routes.tsx, ProcurementLayout.tsx, api.ts (keys ['procurement',…]), pages/*}` with a NAV group "Procurement" tagged `module:'procurement'`. Candidate pages:
  - Cockpit, Requirements, Market & Forecasts, Forecast accuracy, Purchase windows, Coverage & hedges, Landed cost, Suppliers & contracts, Approvals, Committee report (print, light).
- Tests: a jsdom page test per page with mocked `api`, `useTestDb` repo tests, smoke routes added to `e2e/smoke.spec.ts`.

## Sources
- Paloma CLAUDE.md (project conventions) — file:///C:/Development%20Projects/Paloma/CLAUDE.md (2026-11-08)
- Paloma .impeccable.md (design context) — file:///C:/Development%20Projects/Paloma/.impeccable.md (2026-11-08)
- shared/universe.ts (AssetId, UNIVERSE, FuturesProduct) — file:///C:/Development%20Projects/Paloma/shared/universe.ts (2026-11-08)
- shared/ml.ts (ML_HORIZON, ML_GATE, ML_TEST_COUNT, FEATURES) — file:///C:/Development%20Projects/Paloma/shared/ml.ts (2026-11-08)
- server/routes/index.ts (mountRoutes, admin guards) — file:///C:/Development%20Projects/Paloma/server/routes/index.ts (2026-11-08)
- server/settings/router.ts and server/lib/admin.ts (settings + PIN) — file:///C:/Development%20Projects/Paloma/server/settings/router.ts (2026-11-08)
- server/jobs/registry.ts and scheduler.ts — file:///C:/Development%20Projects/Paloma/server/jobs/scheduler.ts (2026-11-08)
- server/ai/service.ts, prompts.ts, sourcing.ts, context.ts — file:///C:/Development%20Projects/Paloma/server/ai/service.ts (2026-11-08)
- server/db/migrations/041_ai_reports.sql (kind CHECK) — file:///C:/Development%20Projects/Paloma/server/db/migrations/041_ai_reports.sql (2026-11-08)
- server/quant/universe/contracts.ts (grain/softs expiry rules, IFUS raw symbols) — file:///C:/Development%20Projects/Paloma/server/quant/universe/contracts.ts (2026-11-08)
- src/features/investor/InvestorReportPage.tsx (factsheet template) — file:///C:/Development%20Projects/Paloma/src/features/investor/InvestorReportPage.tsx (2026-11-08)
- src/features/data/pages/JobsPage.tsx (Data Center jobs UI) — file:///C:/Development%20Projects/Paloma/src/features/data/pages/JobsPage.tsx (2026-11-08)
- playwright.config.ts and e2e/start-api.mjs — file:///C:/Development%20Projects/Paloma/playwright.config.ts (2026-11-08)
