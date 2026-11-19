# Commodity Procurement module — how it works and how to use it

Status on 2026-11-13 (Manila): Stages 0–10 are built, and so is Stage 11's committee report. Stage 11's end-to-end
and visual runs and these documents are being finished; Stage 12, the demo rehearsal, follows
(`ComProdTODO.md`). The ideas behind every figure are in [CONCEPTS.md](CONCEPTS.md); this page says what
the module does and how to run it.

## 1. What it is

A switchable module of the Real Assets Dashboard for a food and beverage group that buys corn, wheat
(milling and feed), soybean meal, sugar (with molasses and bought-in ethanol as sub-lines) and barley
malt. For each input it answers, in one place: how many tonnes are needed month by month over the next
12 to 24 months, how much is already covered, what the market is likely to do (with a tracked error
record), when and how to buy or hedge the uncovered part, what it costs landed at the mill in pesos, and
who approved it. It reuses the dashboard's markets, quant engine, macro, ML and AI layers.

- **Every figure is traceable**: source, date, derivation. A modeled figure carries a **Modeled** chip;
  on the five working pages it opens its derivation (the committee report prints them instead), and the
  client can replace it with its own number.
- **Every forecast earns its place** against the futures curve, with a stored track record.
- **Every recommendation** is sized against the policy ladder, clipped by the policy's hard rules and
  shown with the decision backtest of its line where one exists.
- **Governance is enforced on the server**: personas, the delegation of authority, maker-checker and a
  hash-chained audit log. The persona is labelled honestly as a demo persona.
- **Nothing is invented**: a figure the stores cannot support is left blank with its reason.

## 2. Switching it on

Settings → Modules (admin PIN), or `MODULES=fund,procurement` (or `MODULES=procurement`) in `.env`; both
modules run by default, and a choice saved in Settings wins over `.env`. While the module is off its pages
show a "switched off" state, its assets leave the pickers, its six jobs skip themselves and
`/api/procurement/*` answers 403 `module_disabled`; the data is kept. Details: [MODULES.md](MODULES.md).

## 3. The six pages

| Page | Route | Question it answers | Tabs |
|---|---|---|---|
| Overview | `/procurement` | For each input: requirement, cover against policy, landed cost against budget, PPV, cost at risk, the next action | — |
| Requirements | `/procurement/requirements` | How many tonnes, by business unit and month; where the numbers come from; how well demand was forecast | Plan · Drivers |
| Price outlook | `/procurement/outlook` | What the price is likely to do and how reliable that view has been (fan, scorecard, FVA, hedgehog) | Outlook · Scorecard |
| Strategy | `/procurement/strategy` | When and how to buy or hedge the uncovered part; landed cost by origin; the backtest behind the rules | Windows & actions · Monthly plan · Landed cost · Evidence |
| Book | `/procurement/book` | Contracts, hedges, suppliers, coverage and marks, approvals, the audit trail and the policy | Positions · Coverage & MTM · Approvals · Audit & policy |
| Committee report | `/procurement/report` | The month's position for the CFO and the Risk Committee, ready to print | — |

The first five share one frame: a header with the commodity switch, the section tabs, the derivation
drawer, "Terms on this page" (the glossary entries the page uses) and the AI analyst ("What the data
says"). Requirements, Price outlook and Strategy are read per commodity; the Overview, the Book and the
report span every commodity. The persona picker sits in the top bar on every `/procurement` page.

**The committee report** is one printable page outside that frame (no tabs, no commodity switch, no
drawer), still behind the module gate. It is read-only and holds no paid action of its own beyond the AI
panel's on-screen Read button.

- **Masthead**: the period (the as-of month and the latest WASDE vintage public at the as-of, for example
  "November 2026 · WASDE-677 cycle"), the as-of (a UTC date), the delivery window (the twelve months from
  the as-of month), who prepared it ("demo persona, not authenticated"), the BSP rate and the budget rate
  (Modeled), and the Demo book chip when the book is the demo's.
- **Six numbers**: the 12-month P50 requirement (its derivation printed at the end), the price-protected
  share, landed cost against budget (weighted by P50 over the lines that hold both figures for the next
  delivery month), the PPV year to date, the cost at risk of the stored group mark, and the forecast
  skill against futures (the ensemble's rRMSE at three months for the largest line with scored origins).
  A missing figure shows "—" with its reason; the other sentences sit under "Notes on the figures".
- **Decisions for the committee**: up to three cards that need the CFO or the Risk Committee (per line the
  earliest delivery month in the window, ranked by notional), filled from the Overview's next actions
  when fewer qualify. Read-only: no action button, no chat link, no window check; validation, saving and
  worst case as the strategy run stored them.
- **Coverage against policy** (one ladder per line with a requirement in the window, twelve months each),
  the **PPV bridge** (or its empty state), **exposure and cost at risk**, and the **forecast scorecard**
  (h3, h6 and h12 per line, with the gate).
- **The AI reading** prints only when a fresh reading is stored; every button and state message stays on
  screen.
- **Sources and methodology** start a new page: the data sources, the derivations of the figures, and
  seven methodology sentences built from the parameters the stores record. A footer states what is
  modeled and what is demo.
- **Download PDF** prints the page. While the report is open the screen shows the light theme without
  changing the saved choice, and the top bar's theme switch stands down until you leave.
- Server `GET /api/procurement/views/report` (`server/procurement/report.ts`); page
  `src/features/procurement/pages/CommitteeReportPage.tsx`.

## 4. Reading the chips

| Chip | Meaning | Where |
|---|---|---|
| Modeled · Client figure · Actual | Where a figure comes from: public anchors, the client's number, or an observed figure ([CONCEPTS.md](CONCEPTS.md) §13) | Every page |
| Validated · Not validated · Untested | A forecast horizon's promotion gate, or a recommendation's validation: the gate where a model tilts it, else its line's decision backtest (CONCEPTS §8–§9) | Price outlook, Strategy, report |
| No forecast tilt: futures wins at h*N* | No model passed the gate at that horizon, so the forecast moves nothing; never a failed recommendation | Strategy |
| Track record building: *n* of 24 origins scored | Too few scored forecasts to quote a skill figure; demand reads *n* of 8 quarters | Price outlook, Requirements, report |
| Capped at P10 · Below min · Above max · In band · No band · No requirement | The policy status of a month or a line against the effective corridor (CONCEPTS §2, §4) | Overview, Book, Strategy |
| Demo persona · not authenticated | The persona is a role the browser asserts, not a signed-in user | Top bar |
| Chain verified | Every audit hash recomputed and every link matched (CONCEPTS §12) | Book |
| Stale · data changed | An AI reading (or, "… since", a window check) written before the page's data last changed | AI panel, Strategy cards |
| Demo book | The book is the fictional demo book, never a statement about the client's positions | Overview, Book, report, the landing page's procurement panel |

Each term is also in the in-app glossary: every page lists its own under "Terms on this page", and the
assistant (Ctrl+J) explains them.

## 5. Entering the client's real numbers

| What | Where | Who |
|---|---|---|
| A modeled requirement or coefficient | Click the figure → derivation drawer → "Use this as the client figure"; "Revert to modeled" undoes it | CFO or Head of Procurement persona; stamped with the persona and audited, no PIN |
| Plan volumes | Settings → Procurement policy → Plan volumes (line, business unit, month, P50; P10 and P90 follow the line's horizon band), or `PUT /api/procurement/requirements/plan` | Admin PIN |
| Budgets | Settings → Procurement policy → Budgets from the strip (a fiscal year, built at each line's budget origin, Modeled), or the client's own through `PUT /api/procurement/budgets` | Admin PIN |
| Limits, hedge ceilings, hard rules | Settings → Procurement policy; each save appends a policy version (the P10 cap cannot be edited). The bands are edited through `PUT /api/procurement/policy` | Admin PIN |
| Landed-cost parameters, tariffs, freight routes | `PUT /api/procurement/landed-params`, `/tariffs`, `/freight-routes` | Admin PIN |
| Contracts, fixations, hedges, stock counts, suppliers | The API only: `POST /api/procurement/contracts`, `/contracts/:id/fixations`, `/hedges`, `/inventory`, `/suppliers` (contracts and hedges start as drafts and go through the approval chain) | Persona header, audited |

An override writes a plan row for the month and leaves the modeled figure visible underneath; the chip
flips to Client figure. A month with an actual refuses an override. Pages recompute on their next read;
the stored figures — cost at risk, the strategy cards — follow at the next `procurement.mark` and
`procurement.strategy`.

## 6. Daily operation

**The six jobs** (Data Center → Jobs). Each skips itself while the module is off, and none of them reaches
the network under `OFFLINE=1`.

| Job | One run | In the default schedule |
|---|---|---|
| `procurement.data.refresh` | The twelve public sources: IMF prices and PPIs through FRED, USDA ocean freight and bunker, the BSP and ECB peso rates, NOAA ENSO, PSA farmgate prices and animal inventories, the SRA sugar bulletin, WASDE, FAS PSD, NASS (optional key), the Philippine GAIN reports and the derived Gulf basis. Each on its own cadence, each isolated from the others' failures, none spending Databento quota ([DATA_SOURCES.md](DATA_SOURCES.md)). | Yes, after `macro.refresh` |
| `procurement.score` | The actuals of every completed month, then the live forecasts whose month has ended. | Yes |
| `procurement.forecast` | The month's live forecast: one vintage per line and month-end origin, never late and never backdated. A line without a calibrated backtest is refused unless `uncalibrated` is set ([FORECASTING.md](FORECASTING.md) §9–§10). | Yes |
| `procurement.mark` | The coverage ladders, the exposure on them, one group Monte Carlo (cost at risk, earnings at risk), a `proc_marks` row per line and a `proc_marks_group` row, the scoring of the decisions whose month has ended, then the alerts. Prices come from the local tables only ([DATA_MODEL.md](DATA_MODEL.md) §5.8). | Yes |
| `procurement.strategy` | Up to twelve recommendations per line, clipped by policy, with the cost at risk before and after and the value alerts ([STRATEGY.md](STRATEGY.md)). | Yes |
| `procurement.backtest` | The forecast backtest (about two minutes per line), the decision backtest, or both: Data Center → Jobs offers the kind beside Run now. | No: run on demand |

- **The default schedule** runs on weekdays at 22:30 UTC (06:30 the next morning in Manila), in this
  order: `marketdata.yahoo`, `marketdata.databento.incremental`, `macro.refresh`,
  `procurement.data.refresh`, `quant.recompute`, `ml.infer`, `procurement.score`, `procurement.forecast`,
  `procurement.mark`, `procurement.strategy`, `portfolio.nav`. Scoring comes before the month's forecast
  (score writes the actuals, and the two share the hand-off folders); the forecast and the mark come before
  the strategy, whose cards read the live forecast and stand on the same day's settles as the mark.
- **A saved schedule keeps its own list.** Only an install that never saved a schedule runs the default.
  A saved list runs in its saved order, and a job ticked under Data Center → Jobs → Daily schedule goes to
  the end of it (untick and tick again to move one there). So tick the four daily jobs in the order above:
  `procurement.score`, `procurement.forecast`, `procurement.mark`, then `procurement.strategy`.
  `data/demo.db`'s saved schedule holds `procurement.data.refresh` but not those four (read 2026-11-12
  UTC).
- The scheduler never runs with `OFFLINE=1` or `SCHEDULER=0`; the forecast jobs exclude each other, and a
  lock file keeps a command and a job off the same line folder.

**From the command line.** Each command prints the database it uses first. `DB_PATH` chooses it; without
it every command below uses `data/gold.db`.

| Command | What it does |
|---|---|
| `npm run proc:data` | The data refresh (`source=wasde backfill=yes` once for the WASDE history from 2010; `force=yes` ignores the cadence) |
| `npm run proc:backtest -- line=corn` | The forecast backtest of a line (about two minutes) |
| `npm run proc:backtest -- kind=strategy` | The decision backtest of every line with a landed path |
| `npm run proc:forecast` | The month's live forecast (`uncalibrated=yes` stores the models' own bands for good) |
| `npm run proc:score` | The actuals, then the vintages due |
| `npm run proc:strategy` | The strategy (`backtest=yes` runs the decision backtest first) |

On a new database run the forecast backtests before the month's live forecast, and the decision backtest
before the strategy: validation, confidence and the expected saving read it.

- **Python.** The forecast jobs run `ml/procurement/run.py` in lite mode. The interpreter is `PROC_PYTHON`,
  else `ml/.venv-proc` (`npm run proc:venv` creates it), else the metals pipeline's. The first one found
  must import the lite stack (statsmodels, xgboost, pandas, numpy, scipy), or the pipeline is not run and
  the job says why; the next one is not tried. The metals pipeline's `ml/requirements.txt` has no
  statsmodels. `npm run proc:pytest` runs the Python tests.
- **The Data Center** exports `proc_releases`, `proc_documents`, `proc_release_calendar`,
  `proc_forecast_live`, `proc_forecast_scores`, `proc_recommendations`, `proc_strategy_backtests` and
  `proc_marks`, and shows the freshness of those tables, each with the job that writes it. The AI window
  checks (`proc_window_checks`, written on demand from a strategy card, never by a job) are neither
  exported nor listed there.
- **The AI layer.** The AI analyst and the assistant read each procurement page from trusted server blocks
  (`server/procurement/ai-blocks.ts`): the same views the page shows, dated by their data, and nothing
  while the module is off. A strategy card offers **Is this window aligned?**, an advisory check that states
  its strongest case against, is stored and reused while the card and its data are unchanged, and never
  changes the card ([STRATEGY.md](STRATEGY.md) §14). A page reading costs about $0.02 and a window check a
  few cents, both under the monthly AI cap (Settings → Assistant). Every AI feature needs an OpenRouter key
  with credits: an account without credits answers "OpenRouter HTTP 402: Insufficient credits", and the
  attempt is stored as failed, as the demo database's readings of 2026-11-11 and window checks of
  2026-11-12 (UTC) were.

## 7. Demo dataset

**Seed.** `DB_PATH=data/demo.db npm run proc:seed-demo` writes the fictional book of
`shared/procurement/demo-book.ts`: requirements, contracts and fixations, hedges, stock counts, suppliers,
the FY2027 budgets from the strip, approvals moved through the governance service, decisions with their
pre-registered benchmarks, then a first mark.

- The seed refuses `gold.db` and an unset `DB_PATH` (exit 1); there is no override. `DB_PATH` may come
  from the shell or from `.env`.
- Every row carries `tag='DEMO'` and the pages show the Demo book chip. Prices come from stored history or
  the dated snapshot table (`proc_price_snapshots`, dated 2026-11-06): never invented, never written into
  the market-data tables.
- Seeding twice yields identical counts (the audit rows stay and are reported).
- A fresh demo database prices only what its snapshots cover. A decision whose three benchmarks all fail
  to resolve, and a FY2027 budget line whose chain is incomplete (the freight proxies `npm run proc:data`
  stores, the handling input of the landed-cost parameters), are reported as `unresolved` and `skipped`,
  never invented. The next seed run records the decisions once the chain exists. Run `npm run proc:data`
  before the first seed to have the full decision log from the start.
- The seed builds the FY2027 budgets only while no demo budget of that year is stored, so a line skipped
  beside lines that were written stays without a budget. Once its chain exists, clear the demo book and
  seed again (the clear deletes the demo budgets with the rest of the book). Settings → Procurement
  policy → Budgets from the strip writes a new version tagged live instead, for every line it can price:
  a clear never removes it, and it replaces the demo version in every month it covers.
- The database assigns the approval ids: DEMO-APR-0001 is #1 on a fresh database only. After a clear and a
  new seed, resolve an approval by its subject (DEMO-CT-0011); the seed prints the label → id map.

**Clear.** `DB_PATH=data/demo.db npm run proc:clear-demo` deletes by tag (with the same refusal as the
seed). It keeps the audit chain and the AI window checks (a spend ledger the monthly AI cap sums), and
refuses while a live row still references a demo row.

**Market history.** `DB_PATH=data/demo.db npm run data:copy-from -- from=data/gold.db confirm=yes` copies
the futures contracts and their daily bars, the daily prices, the macro series and the CFTC positioning
from the real database into the demo one (a dry run without `confirm=yes`). It is a local copy: no
Databento pull, and the spend ledger, settings, keys and every book table are never copied. The command
refuses the real database as its target. A database filled this way holds Databento history, so keep its
saved schedule without `marketdata.databento.incremental` (Data Center → Jobs → Daily schedule), or the
nightly job would pay for days the real database already pulls; `data/demo.db` has such a schedule saved.

**A full demo database**, in order: copy the market history, `npm run proc:data`, seed, the forecast
backtests (`npm run proc:backtest`), the decision backtest (`npm run proc:backtest -- kind=strategy`), the
month's live forecast (`npm run proc:forecast`, before the month ends), then `npm run proc:strategy`. Run
each with `DB_PATH=data/demo.db`, then start the server with the same `DB_PATH` (with `MODULES=procurement`
for a procurement-only demo).

**What the demo holds.** As seeded, the demo book holds 21 contracts, 5 hedges, 6 stock counts, 7
suppliers and 6 approvals, all tagged DEMO. `data/demo.db` also holds Databento history for corn, wheat and
soybean meal from June 2010 and for ICE sugar from December 2018 (read 2026-11-12 UTC).

- The 20–30 minute walk-through: [DEMO.md](DEMO.md). The online demo over a password-protected tunnel has
  its own runbook: [../DEMO.md](../DEMO.md).
- The approval flow over the API, step by step: [GOVERNANCE.md](GOVERNANCE.md) §11.
- The options program (lock, call or collar each month; the Monthly plan; exercise, sell or lapse at expiry; who approves and executes): [OPTIONS.md](OPTIONS.md).
- **Visual check** (Stage 11, S11-2). `npm run e2e:visual` copies `data/demo.db` to `data/e2e-visual.db`
  (it refuses any other target and never writes `demo.db`) and deletes the copy's saved keys, starts its
  own API on the copy (port 3902, `OFFLINE=1`, `SCHEDULER=0`, both paid keys blank) and Vite (port 5902),
  and writes PNGs to `data/visual/`: the 13 procurement routes at desktop and Pixel 7 sizes in the dark
  theme, the Overview and the committee report in the light theme too, and the report as an A4 print (a
  PNG and a PDF). Each capture also checks the theme its file name says, that the document does not scroll
  sideways (desktop and Pixel 7), that every `role="img"` element and every svg with a role has an accessible
  name, and that no `/api` call failed, no error note shows and no console error was logged; the stair is also
  measured on a 360 and a 320 px phone.

## 8. Limits

- **Single user on localhost.** The persona is a header the browser asserts; nobody is authenticated, and
  maker-checker compares persona labels, not people ([GOVERNANCE.md](GOVERNANCE.md) §10).
- **No ERP connector and no CSV import.** Contracts, hedges and stock counts enter through the API or the
  demo seed.
- **Hedge accounting** is not modeled: nothing is designated, and the mark-to-market goes through profit
  and loss.
- **Volumes are modeled** until the client's figures replace them; so are freight, the FOB basis and most
  port charges.
- **Lines without a market price.** Malt has no listed future (no forecast, no decision backtest; its value
  reading is a proxy, never scored); sugar and molasses are SRA-regulated (the world price is a reference
  only, and no signal acts on it); ethanol has no reference price.
- **The first results.** No model beats the futures curve at any horizon on the first histories, so no
  forecast tilts a decision ([FORECASTING.md](FORECASTING.md) §13); no timing rule beats ratable buying with
  significance ([STRATEGY.md](STRATEGY.md) §13).
- **Not built:** the feed least-cost formulation (it needs the client's formulation sheets); the liquidity
  and margin clips (no margin facility is recorded).
- **The AI features** need an OpenRouter key with credits and stay within the monthly cap.

The living list of known gaps: [../BLINDSPOTS.md](../BLINDSPOTS.md).

## Documents in this folder

| Document | What it covers |
|---|---|
| [CONCEPTS.md](CONCEPTS.md) | The ideas in plain words, each with the rule the engine applies |
| [MODULES.md](MODULES.md) | The two product modules and how to switch them |
| [DATA_MODEL.md](DATA_MODEL.md) | The tables, the tag rule and the formulas |
| [GOVERNANCE.md](GOVERNANCE.md) | Personas, delegation of authority, maker-checker, the audit chain |
| [DATA_SOURCES.md](DATA_SOURCES.md) | Every public source, its cadence and how to check it |
| [FORECASTING.md](FORECASTING.md) | The price forecasts, the promotion gate, the first results |
| [STRATEGY.md](STRATEGY.md) | The strategy engine, the decision backtest, the first results |
| [LICENSES.md](LICENSES.md) | The licences of the libraries and the data |
| [DEMO.md](DEMO.md) | The demo walk-through |

Also here: `design/` (the blueprints and their reviews) and `research/` (the research reports). Plan:
[../../ComProcMaster.md](../../ComProcMaster.md); tasks: [../../ComProdTODO.md](../../ComProdTODO.md).
