# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Real Assets Dashboard** (repo folder: Paloma; formerly Gold Investment Dashboard) is a fund-grade platform for a real-assets fund: precious metals (gold, silver, platinum, palladium), industrial metals (copper), digital assets (bitcoin) and, for the procurement module, grains and softs (corn, wheat, soybean meal, sugar; barley as a monthly cash series). It is a React 19 + Vite 7 SPA (`src/`), an Express 5 API (`server/`) with a local SQLite database, and types shared by both (`shared/`). It ships two **switchable product modules** (`shared/modules.ts`): the Real Assets Fund and Commodity Procurement (grains and softs bought for a food and beverage group; master plan in `ComProcMaster.md`, task list in `ComProdTODO.md`, docs under `docs/procurement/`).
- **Modules.** Every `AssetSpec` carries `module`; the enabled set resolves settings `modules.enabled` (Settings → Modules, admin PIN) → env `MODULES` → both, on every read (`server/lib/modules.ts`). Module-owned routers sit behind `requireModule(id)` (403 `module_disabled`); module-owned client sections wrap their element in `<ModuleGate module>`; `navFor`, `useModules().assets`, the asset picker, the ticker strip and the overview strip filter to enabled modules. Markets, Quant Lab, Macro, Intelligence and the Data Center are shared.
- **Assets are symmetric; adding one is a data change.** Every asset-specific module is parameterized by `AssetId` and reads instruments, units (`priceUnit`, `unitLabel`, `displayDecimals`), futures (`exchange`, `pointValue`, `activeMonths`), ETFs, miners, trading session and chart colour (`colorVar`) from `UNIVERSE` in `shared/universe.ts`. Never hardcode a root, a symbol list or a contract multiplier (`pointValue` is the only dollar multiplier); handle assets without futures, ETFs or miners with an explicit empty state. Artifacts use `asset`/`byAsset` keys; `upgradeArtifact` (shared/artifacts.ts) still reads the old `metal`/`byMetal` keys for one release.
- **Quant engine.** Much of the quantitative engine is ported from the sibling repo `C:\Development Projects\CommodityFutures` (pure-TS modules in `lib/engine`, `lib/seasonality`, `lib/validation`, `lib/opportunities`, `lib/simulation`, `lib/data`, `lib/ai`; the Python ML is in `scripts/ml`).
- **Design direction:** `.impeccable.md` (Design Context). Read it before any UI work.

## Commands

```bash
npm run dev          # Vite (5173) + API (3001, tsx watch), concurrently
npm run build        # tsc -b (client + vite config + server) && vite build
npm run typecheck    # tsc -b only
npm run lint         # eslint
npm test             # vitest run (all *.test.ts[x] in src/, server/, shared/)
npx vitest run server/db/repo.test.ts     # single test file
npx vitest run -t "FIFO"                  # tests matching a name
npm run e2e          # Playwright end-to-end (own API 3901 + Vite 5901, throwaway data/e2e.db seeded from free Yahoo closes)
npm run proc:fixture # regenerate src/features/procurement/__fixtures__/smc-demo.json from the shared engines (deterministic; hand-written inputs live in scripts/procurement/gen-fixture.ts)
npm run e2e:ui       # same, in the Playwright UI
npm run e2e:visual   # headless captures of the 13 procurement routes (desktop + Pixel 7, dark; light and A4 print for two) on a COPY of data/demo.db (data/e2e-visual.db, API 3902 + Vite 5902, paid keys blank); PNGs to data/visual/
npm run proc:test    # vitest over the procurement server, shared, client and chart tests
npm run db:migrate   # apply pending SQLite migrations (the server also does this on boot)
```

- **Tests:** component tests opt into jsdom with a `// @vitest-environment jsdom` docblock; everything else runs under node. Server repository tests call `useTestDb()` (`server/db/client.ts`), which swaps the process-wide connection for an in-memory DB with all migrations applied.
- **Environment:** copy `.env.example` to `.env`. Integrations are optional and every feature must degrade to an explicit "not configured" state. The integrations are:
  - Databento: `DATABENTO_API_KEY`, `DATABENTO_BUDGET`
  - OpenRouter: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`
  - FRED: `FRED_API_KEY`
  - CFTC (optional): `CFTC_APP_TOKEN`

  Keys are read only through `server/lib/env.ts` getters (order: key saved in Settings → `.env` → empty), so a key changed in Settings applies without a restart. Saved keys are AES-GCM encrypted in the `secrets` table (`server/lib/secrets.ts`) with the machine key `data/secret.key`. The client only sees booleans (`GET /api/status`) and `••••last4` (`GET /api/settings/secrets`).
- **Admin PIN:** configuration writes (`/api/settings/*`, `PUT /api/ai/settings`, `/api/marketdata/schedule`, `/api/portfolio/settings`) go through `requireAdmin` (`server/lib/admin.ts`, guards registered in `server/routes/index.ts`). The axios interceptor in `src/api/admin.ts` turns a 401 `admin_required` into the `<AdminGate>` PIN dialog and replays the request. New config-write endpoints must be guarded the same way.
- **Local-only:** the API binds `HOST` (default `127.0.0.1`); the Vite proxy targets `127.0.0.1`. CORS admits localhost origins only.
- **Local data:** `data/` (SQLite DB, downloads, ML models) is gitignored.
- **Node version:** 22 (`.nvmrc`; `engines` in package.json). After switching Node, run `npm rebuild better-sqlite3` (native module).

### Data operations
```bash
npm run data:estimate -- roots=GC,SI start=2010-06-06      # FREE Databento cost estimate
npm run data:backfill -- roots=GC,SI schemas=ohlcv-1d start=2010-06-06 windowMonths=12 maxCost=3 confirm=yes   # PAID
npm run data:yahoo          # Yahoo daily history (universe fronts/spots/ETFs/miners, DXY/10Y/VIX/SPY, listed futures months)
npm run data:import-cf -- cf="C:/Development Projects/CommodityFutures/data" roots=ZC,ZW,ZS,SB confirm=yes   # FREE: the sibling repo's Databento store (dry run without confirm; $0 ledger rows, source cf-import)
npm run macro:refresh       # FRED (keyless CSV unless FRED_API_KEY) + CFTC COT
npm run quant:recompute     # quant engine over contract_bars (~35 s)
npm run ml:train            # whole-history walk-forward + nested family selection + 480-shift permutation gate (~7 min/asset, see ML below); ml:infer for daily scoring
npm run ml:test             # pytest ml/ (CUDA equivalence tests skip without a GPU)
DB_PATH=data/demo.db npm run portfolio:seed-demo   # demo ledger in a SEPARATE db; never seed the real one
DB_PATH=data/demo.db npm run proc:seed-demo        # the procurement demo book (tag DEMO; refuses gold.db and an unset DB_PATH, no override); proc:clear-demo removes it (audit rows and AI window checks stay)
npm run proc:venv                                  # one-off: ml/.venv-proc with the lite forecasting stack (statsmodels + xgboost); PROC_PYTHON overrides the interpreter
npm run proc:data -- source=wasde backfill=yes     # FREE procurement public data (FRED/IMF, agtransport, BSP/ECB FX, NOAA, PSA, SRA, WASDE/PSD/NASS, GAIN); cadence-gated per source, force=yes to ignore it, DB_PATH picks the database
DB_PATH=data/demo.db npm run proc:backtest -- line=corn   # procurement price backtest (lite, ~2 min/line); proc:forecast stores the monthly live vintage (append-only), proc:score scores the vintages due; npm run proc:pytest for the Python tests (~4 min)
DB_PATH=data/demo.db npm run proc:backtest -- kind=strategy   # the strategy's decision backtest (~8 s/line), THEN npm run proc:strategy (up to twelve recommendations per line; a month without a requirement is skipped with its reason); proc:strategy -- backtest=yes runs both in that order
DB_PATH=data/demo.db npm run data:copy-from -- from=data/gold.db confirm=yes   # FREE: market data of another local db into DB_PATH (dry run without confirm; never the spend ledger; refuses gold.db as the target)
```
- **Databento:**
  - Arguments are `key=value`, because npm swallows `--flags` on Windows.
  - Every pull is estimated for free first and capped by `DATABENTO_BUDGET` (default $1) unless `maxCost` is given. On top of that, a **cumulative ceiling** (`databento.ceilingUsd`, env `DATABENTO_CEILING`, default $100 — set it to the free quota left on the account) is checked against the ledger right before every download and can never be overridden per pull. The nightly incremental job only extends roots that already hold Databento history (or are on the `databento.autoRoots` allow-list): a new asset is never pulled from scratch by accident. Roots carry their dataset (`GLBX.MDP3` from 2010-06-06; ICE sugar on `IFUS.IMPACT` from 2018-12-23) and are clamped to it.
  - Backfilling is idempotent (upserts), but re-pulling history is paid again, so check `databento_pulls` before re-running.
  - Use `windowMonths=12` for ohlcv-1d history. The `statistics` schema (open interest) is slow server-side (~90 s per month), so pull it only incrementally.
- **ML** (`ml/`, `server/ml/`):
  - Trains on the whole Yahoo history (from 2000 where it exists). Core features (price, cross-asset, calendar) set the span; late feeds (ETF volume, FRED, COT, open interest, curve) are optional and may be NaN (`isOptionalFor` in `shared/ml.ts`).
  - Families: XGBoost hist trees and a torch L2 logistic (median imputation + missing indicators). `ml/models.py` fits each training window once for a matrix of label vectors; the permutation test batches all shifts in one call.
  - `ML_DEVICE=auto|cuda|cpu` (settings `ml.device` wins, then env; `--device` on the CLI). `auto` benchmarks one fold per family; on the RTX 5080 it picks the GPU for the logistic family and the CPU (16 threads) for trees, because small XGBoost fits are launch-bound and serialize on the GPU. Training wall time is dominated by the CPU tree fits.
  - `ML_WORKERS` caps the tree threads. Python deps include `xgboost` and `torch` (`ml/requirements.txt`).
- **Procurement data layer** (`server/procurement/data/`, `docs/procurement/DATA_SOURCES.md`):
  - Every request goes through `procFetch` (`http.ts`): `OfflineError` under `OFFLINE=1` at call time, per-host spacing, the User-Agent each host accepts (usda.gov needs a browser string; FRED and BSP refuse a claimed browser — `PLAIN_UA_HOSTS`), `NotReleasedError` for an apology redirect, a placeholder body, HTML in place of a file or a 404 of a release file. Tests inject `fetchImpl`; nothing reaches the network in a test.
  - Dated series go to `macro_series` under the catalog ids of `shared/procurement/series.ts` (each with `publicationLagDays`); revised publications (WASDE, PSD, NASS) go to `proc_releases`, one value per series, effective date and vintage, with `pub_timestamp` (WASDE = release date 17:00Z). `readReleases(key, { availableAt })` is the leakage-safe read: never use a value before it was public.
  - `procurement.data.refresh` runs twelve sources in order, each isolated, each `ok | partial | failed | skipped`; only `ok` counts as fresh. A parser that cannot trust a file throws and stores nothing of it.
  - A demo database filled with `data:copy-from` holds Databento history: keep a saved schedule without `marketdata.databento.incremental` on it (as `data/demo.db` has), or its nightly job pays for days the real database already pulls.
- **Procurement forecasting** (`server/procurement/forecast/`, `ml/procurement/`, `docs/procurement/FORECASTING.md`):
  - TypeScript writes the hand-off folder `data/procurement/<db file name>/<line>/`; Python never opens the database, and `storeResult` validates and stores a RESULT in one transaction.
  - `proc_forecast_live` is append-only at the database level (the first vintage of a key stays; UPDATE/DELETE abort). A live forecast is never late or backdated, `force=yes` included, and without a calibrated backtest it is refused (state `uncalibrated`: nothing stored, the month left open): run backtests BEFORE the month's live forecast, or pass `uncalibrated=yes` (job param `uncalibrated: true`) to store that origin with the models' own bands for good.
  - Lite mode only (statsmodels + xgboost). On the development machine the libraries sit in the user site-packages: never start Python with `-I` or `-s`.
- **Scheduler** (Data Center → Jobs, Settings) is on by default for installs that never saved a schedule (22:30 UTC weekdays, after the CME close); a saved "off" is respected, and `OFFLINE=1` or `SCHEDULER=0` disables it (use these for throwaway servers so they never start paid pulls).
- **Agents running shell commands:** never embed markdown or backticks in inline `node -e` / heredoc scripts. Bash executes backtick spans as commands; this once re-ran a paid backfill. Edit docs with file-editing tools.

## Architecture

### Layout
```
shared/          types + universe used by BOTH sides (client imports via @shared/*, server via relative ../../shared/x.js)
server/
  index.ts       boots express, opens DB (runs migrations), mountRoutes()
  routes/index.ts   the ONLY place routers are mounted (legacy Yahoo proxies + one router per domain)
  lib/env.ts     typed config; integrationStatus()
  db/            client.ts (better-sqlite3, WAL), migrate.ts, migrations/NNN_*.sql, repo.ts (settings, artifacts, prices_daily, job_runs)
  <domain>/      portfolio · quant · marketdata · macro · ai · ml · procurement — each exports `router` from router.ts
                 procurement = book, governance, coverage, landed cost, risk, views (BFF), report, data/ (public sources),
                 forecast/ (Python hand-off), strategy/ (engine, decision backtest), ai/ (window check), ai-blocks.ts
                 ai = reports + assistant (chat, SSE) + analyst (page readings: GET/POST /api/ai/analyst/read, table ai_analyses, one shared monthly cap)
  services/      yahoo-finance.service.ts (live quotes/history)
  data/          static curated datasets (gold-only modeled WGC splits, universe-derived liquidity instruments, market events), NOT the marketdata domain
src/
  app/           router.tsx (composes feature routes), nav.ts (IA), AppShell, TopBar, theme.tsx, page.tsx (lazy wrapper)
  design/        tokens.ts (PALETTE of CSS vars, TIER, signColor, cssVar()), format.ts (all number/date formatting)
  ui/            primitives: Panel, Stat, Chip, DataTable, PageHeader, Segmented, RouteTabs, Explainer/HelpTip, EmptyState/NotConfiguredState, Field/Input/Select, Skeleton/ErrorNote
  features/<domain>/  routes.tsx + pages/components/hooks for: overview, portfolio, markets, quant, macro, intelligence, data, investor, settings, procurement
                      (procurement docs: docs/procurement/README, CONCEPTS, MODULES, DEMO, DATA_MODEL, GOVERNANCE, DATA_SOURCES, FORECASTING, STRATEGY, OPTIONS, LICENSES)
  hooks/         useQuote, useAutoRefresh (shared by TopBar/Overview; session-aware per asset: Globex hours or 24x7)
```

### Conventions that span files
- **AI on a page:** a page publishes what it shows with `useAssistantContext(build, deps)` (or `<AssistantContextSource>` inside render props; PURE builders in `src/features/assistant/summaries*.ts`, no wall-clock text and no request date, so the digest stays stable across a UTC midnight: a request-dated page says "as of today" and the server's "on or before <as-of>" sentences pass through `undated`, while the prompt states the date). The assistant (Ctrl+J) and the `<AiAnalyst />` panel ("What the data says", mounted once per section after `<Outlet />`, never on Data Center/Settings or `/macro/analyst`) both read that registry. Trusted server blocks for a new section: `registerBlockProvider(section, fn)` from `server/ai/analyst/providers.ts` at the domain router's import. Readings are cached per (route, asset, summary digest, server as-of) and cost ≈ $0.025 (about 6,000 tokens in; page summaries up to 8 KB, blocks up to 2,400 characters); e2e runs with the OpenRouter key blanked so it can never bill. An Anthropic model is sent no `reasoning` setting (OpenRouter would turn it into extended thinking with a 1,024-token floor and cut the reply); other models keep a 40 % thinking cap. Every billed AI call stores its cost in a table that `monthSpendUsd` (`server/ai/assistant/budget.ts`) sums — `ai_chat_messages`, `ai_reports`, `ai_analyses`, `proc_window_checks` — so a new billed AI feature adds its table there or escapes the monthly cap. The procurement window check (`/api/procurement/strategy/recommendations/:id/window-check`) is advisory: it never changes a recommendation and never enters a page summary.
- **Adding a server domain:** create `server/<domain>/router.ts`, then mount it in `server/routes/index.ts`. Server-internal relative imports must end in `.js` (ESM), even for `.ts` files.
- **Adding a client section:** create `src/features/<x>/routes.tsx` exporting `routes: RouteObject[]`, then spread it in `src/app/router.tsx` and add a nav entry in `src/app/nav.ts`. Pages are `lazy()` and wrapped with `page()`.
- **Migrations:** numbered SQL files applied once, in order, inside a transaction. Ranges are reserved per domain: 001–009 core, 010 portfolio, 020 quant, 030 marketdata, 040 macro/ai, 050 ml, 060 markets, 070 multi-asset, 080–089 procurement, 090–099 procurement (2) (the options program from 088 on). Never edit an applied migration; add a new one.
- **Data flow on the client:** axios `src/api/client.ts` (baseURL `/api`, proxied by Vite to 3001) → TanStack Query hooks inside the feature. Query keys are feature-local arrays, prefixed with the domain name.
- **Unconfigured integrations:** responses for a missing integration are `NotConfigured` (`shared/api.ts`); render them with `NotConfiguredState` / `isNotConfigured`. Any figure that is estimated carries `Provenance.modeled = true` and shows a "Modeled" chip.
- **Styling:**
  - Tailwind reads class candidates from `src/` only (`@import "tailwindcss" source("..")` in `src/styles/index.css`); a class string anywhere else (shared, server, docs) is never generated. Typecheck and vitest do not compile the stylesheet — run `npm run build` (or watch the dev log for `Internal server error`) before calling a UI change done.
  - Colours come from OKLCH CSS variables in `src/styles/index.css`, which define light (`:root`) and dark (`.dark`, the default) themes.
  - Each asset has a chart colour `--asset-<id>` (light, dark and print values; `ASSET_COLOR` in `src/design/tokens.ts`, `useChartTheme().asset` for canvas/recharts). `--metal-gold`/`--metal-silver`, `PALETTE.gold`/`.silver` and `METAL_COLOR` are deprecated aliases.
  - Use the semantic utilities (`bg-surface`, `text-muted`, `text-pos-text`, `border-border`, `chip-*` classes). Never use raw hex values or Tailwind's gray palette in new code.
  - Numbers use the `.num` class (tabular mono); small-caps labels use `.label`; headlines use `.display` (Fraunces serif).
  - SVG charts pass `PALETTE.*` via `style`, because attributes don't resolve `var()`. Canvas charts (lightweight-charts) resolve colours with `cssVar()` and must re-resolve when the theme changes.
- **Formatting:** all number and date formatting goes through `src/design/format.ts` (em dash for missing values, typographic minus).
- **Commits:** never add Claude or co-author attribution lines (the user's global rule).
