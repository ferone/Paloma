# Product modules — what each owns and how to switch them (Stage 11)

The dashboard ships two product modules: the **Real Assets Fund** and **Commodity Procurement**. One
install can run either or both. This page says what each module owns, what the two share, how the
enabled set is chosen, and what switching a module off hides and keeps. The code is
`shared/modules.ts` (the two specs), `server/lib/modules.ts` (the resolution and the API gate),
`src/store/modules-context.tsx` (the client's copy), `src/app/ModuleGate.tsx` and `src/app/nav.ts`.
Where this page and a module header disagree, the header wins.

## 1. What each module owns

| | Real Assets Fund (`fund`) | Commodity Procurement (`procurement`) |
|---|---|---|
| Sidebar group | **Fund**: Portfolio (`/portfolio`), Investor report (`/investor`) | **Procurement**: Overview (`/procurement`), Requirements, Price outlook, Strategy, Book, Committee report (`/procurement/report`) |
| Asset classes | `precious`, `industrial`, `crypto` | `grain`, `soft` |
| Assets | gold, silver, platinum, palladium, copper, bitcoin | corn, wheat, soybean meal, sugar, barley |
| API | `/api/portfolio/*` | `/api/procurement/*` |
| Jobs of its own | `portfolio.nav` | `procurement.data.refresh`, `procurement.mark`, `procurement.forecast`, `procurement.score`, `procurement.strategy`, `procurement.backtest` |
| Settings panel | Fund configuration (shown whatever the modules) | Procurement policy (hidden while the module is off) |

Every asset in `shared/universe.ts` names its module (`AssetSpec.module`), and `moduleOfAsset` reads it
there. The ML validation gate counts its Bonferroni family per module (`mlTestCount` in `shared/ml.ts`:
six fund markets, four procurement markets), never across modules.

**Shared by both:** the landing page Overview (`/`), Markets, Quant Lab, Macro & AI, Intelligence, the
Data Center and Settings, with their APIs (`/api/overview`, `/api/markets`, `/api/quant`, `/api/macro`,
`/api/ai`, `/api/ml`, `/api/marketdata`, `/api/jobs`, `/api/settings`). They show the assets of the
enabled modules only (section 4).

## 2. How the enabled set is chosen

The server resolves the set on every read, so a change applies to the next request without a restart
(`enabledModules`):

1. the settings key `modules.enabled`, saved from **Settings → Modules** (admin PIN);
2. else the environment variable `MODULES`, a comma list (`MODULES=procurement` or
   `MODULES=fund,procurement`);
3. else both modules (`DEFAULT_MODULES`).

- **The saved choice wins.** Once Settings → Modules has saved a choice in a database, `MODULES` no
  longer applies to it. The choice lives in that database's `settings` table, so `data/gold.db` and
  `data/demo.db` each keep their own.
- **`.env` is read once.** The server loads `.env` at start, so a `MODULES` edited there takes effect
  after a restart; a choice saved in Settings takes effect at once.
- **Unknown ids are dropped.** `parseModules` drops ids it does not know and collapses duplicates; a list
  left empty means both. `MODULES=fund,procurment` therefore runs the fund alone, and `MODULES=xyz` runs
  both.
- **One module always stays on.** Settings → Modules disables the last checked box ("At least one module
  stays on"), and the API refuses an empty list with 400 "At least one module must stay enabled".
- **Over the API:** `PUT /api/settings/general` with `{ "modules": ["procurement"] }` behind the admin PIN
  (401 `admin_required` without it; the browser opens the PIN dialog and replays the request).
  `GET /api/settings/general` answers the current set.
- **What the client sees:** `GET /api/status` carries `modules: { enabled, source }`, where `source` is
  `settings`, `env` or `default`. The browser keeps the last answer (`localStorage` key `gid.modules`)
  so the shell does not flicker before the first status arrives; a first visit assumes both.

## 3. The 403 `module_disabled`

`requireModule(id)` sits in front of a module's router (`server/routes/index.ts`). While the module is
off, every request under its prefix that reaches the gate answers:

```
HTTP 403
{ "status": "module_disabled", "module": "procurement",
  "message": "Commodity Procurement is switched off in Settings → Modules" }
```

- `/api/procurement/*` is gated on `procurement`, `/api/portfolio/*` on `fund`.
- For procurement the module gate runs before the admin PIN (`server/routes/index.ts`): a configuration
  write while the module is off (for example `PUT /api/procurement/policy`) answers 403 `module_disabled`,
  never 401 `admin_required`. The fund's one configuration write, `PUT /api/portfolio/settings`, checks the
  PIN first: 401 `admin_required` without it, then 403 `module_disabled`.
- The client recognises the body with `isModuleDisabled` (`shared/api.ts`) and shows the switched-off
  state instead of an error.

## 4. What switching a module off hides

**In the browser**

| Surface | While the module is off |
|---|---|
| Sidebar | `navFor` drops the module's entries and any group left empty. With the fund off, the **Fund** group keeps one entry, the shared Overview (`/`), under its old label. |
| The module's pages | Their routes stay registered, so a bookmark still resolves: `ModuleGate` shows "*Module* is switched off", "Its pages, assets and nightly jobs are hidden while it is off; the data is kept", and a link to Settings → Modules. Nothing behind it fetches. |
| Asset picker (top bar) | Lists only the enabled modules' assets, grouped by class. A stored asset whose module is off gives way to the first enabled asset; the stored choice is kept for when the module returns. |
| Ticker strip (top bar) | The enabled modules' assets, and the ratios whose two legs are both enabled. |
| Landing page (`/`) | Titled "Overview" with both modules, "Fund overview" with the fund alone, "Procurement overview" with procurement alone. The fund panel shows only with the fund on; the market strip, the opportunities and the ML panel keep the enabled modules' assets; the procurement panel ("Cover against policy, next 12 months") renders, and fetches, only while procurement is on. |
| Shared pages that pick an asset | Markets comparison and liquidity, the Quant Lab's term structure, COT positioning and the Intelligence signals list the enabled modules' assets only. |
| Settings | The Procurement policy panel is hidden while procurement is off. |
| Persona picker (top bar) | Shown only on `/procurement` pages, and only while procurement is on. |

**On the server**

| Surface | While the module is off |
|---|---|
| The module's API | 403 `module_disabled` (section 3). |
| Landing-page market strip (`GET /api/overview`) | The enabled modules' assets plus the macro references; the USD/PHP tick only while procurement is on. |
| AI analyst and assistant | The procurement blocks answer nothing while procurement is off (`server/procurement/ai-blocks.ts`). |

**Jobs.** The registry lists every job whatever the modules, and the schedule keeps its list. What a job
does when a module is off:

| Job | Behaviour |
|---|---|
| The six `procurement.*` jobs | Return at once with "skipped: Commodity Procurement is switched off in Settings → Modules". |
| `ml.train`, `ml.infer` | Train and score the modelled assets of the enabled modules only (`activeMlAssets`). |
| `marketdata.databento.incremental` | Extends only the roots of the enabled modules' assets, plus the auto-pull list (`databento.autoRoots`, Settings → Data spend guard). A switched-off module spends nothing unless one of its roots is on that list. |
| `marketdata.yahoo`, `macro.refresh`, `quant.recompute`, `portfolio.nav` | No module check: they run as before. Yahoo and FRED are free; `portfolio.nav` with the fund off rebuilds the NAV from whatever ledger the database holds. |

## 5. What switching a module off keeps

Everything stored. Switching a module off deletes nothing: no table is cleared, no row is removed, and
switching the module back on shows the same data. Market history keeps arriving for every asset through
`marketdata.yahoo`; the module's own jobs resume on the next scheduled run.

## 6. Per-customer installs

- **A procurement-only install:** `MODULES=procurement` in the install's `.env` before anyone saves a
  choice, or Settings → Modules on the first run.
- **The demo database:** `data/demo.db` holds no saved choice (read 2026-11-12 UTC), so it follows `MODULES`
  or runs both. One demo can show both modules; a procurement-only demo starts the server with
  `MODULES=procurement` (section 7 of [README.md](README.md)).
- **Check it:**
  1. `GET /api/status` → `modules.enabled` and `modules.source`.
  2. The sidebar shows the expected groups.
  3. A direct URL of the other module (`/procurement` or `/portfolio`) shows the switched-off state.
  4. `GET /api/procurement/views/overview` (or `GET /api/portfolio/holdings` for the fund) answers 403
     `module_disabled` when that module is off.

See also: [README.md](README.md) (the procurement module), [../SETUP.md](../SETUP.md) (installation),
[GOVERNANCE.md](GOVERNANCE.md) (the admin PIN and the personas).
