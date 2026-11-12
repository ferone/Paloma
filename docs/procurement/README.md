# Commodity Procurement module — how it works and how to use it

Status: Stages 0–9 built (through the Strategy page, 2026-11-12); Stages 10–12 add the AI blocks, the
glossary and the scheduler, the committee report and the demo rehearsal. Each section is completed by
the stage that builds the feature (`ComProdTODO.md`); until then it states what will be there.

## 1. What it is

A switchable module of the Real Assets Dashboard for a food and beverage group that buys corn, wheat
(milling and feed), soybean meal, sugar (with molasses and bought-in ethanol as sub-lines) and barley
malt. For each input it answers, in one place: how many tonnes are needed month by month for the next
12–24 months, how much is already covered, what the market is likely to do (with a tracked error
record), when and how to buy or hedge the uncovered part, what it costs landed at the mill in pesos,
and who approved it. It reuses the dashboard's markets, quant engine, macro, ML and AI layers.

Every figure is traceable (source · date · derivation). Every modeled number carries a **Modeled** chip
and opens its derivation; the client can replace it with its own figure. Every forecast carries its
track record and is gated against the futures curve. Every recommendation is backtested without
look-ahead and clipped by policy. Governance is enforced on the server (personas, delegation of
authority, maker-checker, hash-chained audit log) and labelled honestly as a demo persona.

## 2. Switching it on

Settings → Modules (admin PIN) or `MODULES=fund,procurement` in `.env`; default both. See `MODULES.md`
(Stage 11). When off, its pages, assets and nightly jobs are hidden and `/api/procurement/*` answers
403 `module_disabled`; data is kept.

## 3. The six pages

| Page | Question it answers | Built in |
|---|---|---|
| Overview | For each input: requirement, cover vs policy, landed vs budget, PPV, cost at risk, next action | Stage 6 |
| Requirements | How many tonnes, by business unit and month, where the numbers come from, how well demand was forecast | Stage 6 |
| Price outlook | What the price is likely to do and how reliable that view has been (fan, scorecard, FVA, hedgehog) | Stage 8 |
| Strategy | When and how to buy or hedge the uncovered part; landed cost by origin; the backtest behind the rules | Stage 9 |
| Book | Contracts, hedges, suppliers, coverage ladder, marks, approvals, audit trail, policy | Stage 6 |
| Committee report | Print-first summary: six numbers, three decisions, sources and methodology | Stage 11 |

## 4. Reading the chips

Modeled · Client figure · Actual — validation passed / failed / untested — Track record building —
Demo persona · not authenticated — Chain verified — Stale · data changed — Demo book. Definitions in
`CONCEPTS.md` and the in-app glossary (Stage 10).

## 5. Entering the client's real numbers

Click any modeled figure → derivation drawer → "Use this as the client figure" (Head of Procurement,
Treasury or CFO persona). Requirements, coverage, budgets and cost at risk recompute; the chip flips to
Client figure; the override is audited and reversible (Stage 6).

## 6. Daily operation

Jobs (Data Center → Jobs): `procurement.data.refresh`, `procurement.mark`, `procurement.forecast`
(monthly gate), `procurement.score`, `procurement.strategy`; `procurement.backtest` on demand. All skip
themselves when the module is off and never reach the network under `OFFLINE=1`. Freshness and exports
for every `proc_` table appear in the Data Center (Stages 7–10).

Stage 5 note: `procurement.mark` exists (`server/procurement/jobs.ts`). One run is one pass over every
line — the coverage ladders, the exposure view on them, one group Monte Carlo (cost-at-risk and
earnings-at-risk), a `proc_marks` row per line and a `proc_marks_group` row written in one transaction,
then the scoring of the decisions whose target month has ended and the alerts pass. It reads prices only
from the local tables (nothing is pulled), never touches a forecast table, writes `tag='DEMO'` when the
whole book is demo, and answers "skipped: Commodity Procurement is switched off in Settings → Modules"
when the module is off. The other jobs arrived with Stages 7–9; since Stage 10 the mark is in the default
schedule, after the data refresh, the forecast scoring and the month's forecast and before the strategy (an
install that saved its own schedule keeps its list and ticks the jobs under Data Center → Jobs → Daily
schedule). Formulas: `DATA_MODEL.md`.

Stage 7 note: `procurement.data.refresh` exists and is in the default schedule right after
`macro.refresh` (an install that saved its own schedule adds it under Data Center → Jobs → Daily schedule). One run walks
twelve public sources — IMF prices and PPIs through FRED, USDA ocean freight and bunker, the BSP and ECB
peso rates, NOAA ENSO, PSA farmgate prices and animal inventories, the SRA sugar bulletin, WASDE, FAS PSD,
NASS (optional key), the Philippine GAIN reports and the derived Gulf basis — each on its own cadence,
each isolated from the others' failures, none spending Databento quota. From the command line:
`npm run proc:data` (`source=wasde backfill=yes` once for the WASDE history from 2010,
`force=yes` to ignore the cadence, `DB_PATH=…` to choose the database). Every source, its endpoint, its
publication lag and how to check it: `DATA_SOURCES.md`.

Stage 8 note: `procurement.backtest`, `procurement.forecast` (monthly gate) and `procurement.score` exist.
They exclude each other, and a lock file keeps a command and a job off the same line at once. From the
command line: `npm run proc:backtest -- line=corn` (about two minutes per line), `npm run proc:forecast`
(one vintage per line and month, never late and never backdated: a second run answers "already forecast")
and `npm run proc:score` (the actuals, then the vintages due); `DB_PATH=…` chooses the database as above.
They run Python (`ml/procurement/run.py`, lite mode; interpreter `PROC_PYTHON`, else `ml/.venv-proc` from
`npm run proc:venv`, else the metals pipeline's) and are in the default schedule since Stage 10 (score, then the month's forecast; a saved schedule keeps its own list, and a line without a calibrated backtest is not forecast unless `uncalibrated=yes`). On the first
real histories the futures curve wins at every horizon, and the Price outlook says so: its fan is the
futures-implied one with bands from its own past errors. Methods, the promotion gate, the leakage rules,
the first results and how to read the scorecard: `FORECASTING.md`; licences: `LICENSES.md`.

Stage 9 note: `procurement.strategy` exists (daily-safe; Run now runs every line), and `procurement.backtest`
takes `kind` forecast, strategy or both. From the command line, run the decision backtest first, then the
strategy: `npm run proc:backtest -- kind=strategy`, then `npm run proc:strategy` (or `npm run proc:strategy --
backtest=yes`, which runs both in that order); the Data Center's Run now starts the backtest's default
kind, the price forecasts. Each line gets up to twelve monthly recommendations (a month without a requirement is skipped and says so) sized against the policy ladder,
clipped by its hard rules, with the evidence for and against and the approver the delegation names; Send
to committee turns one into a draft contract or option, submits it and records the decision, in one
transaction. On the first real histories no timing rule beats buying ratably with significance, and every
card says so. Signals, rules, the seam, the decision backtest and the first results: `STRATEGY.md`.

Stage 10 note: the AI Analyst and the assistant read every procurement page from trusted server blocks
(`server/procurement/ai-blocks.ts`: the same views the page shows, dated by their data, nothing when the
module is off), and the assistant's glossary carries the module's 34 terms — each page lists its own under
"Terms on this page", and a word with a fund sense (carry, basis) is explained in the procurement sense on
these pages. A strategy card offers **Is this window aligned?**, an advisory AI check that states its
strongest case against, is stored and reused while the card and its data are unchanged, shares the monthly
AI cap and never changes the card (`STRATEGY.md` §14). The default schedule now runs the forecast scoring,
the month's live forecast, the mark and the strategy after the data and quant jobs; a live forecast without
a calibrated backtest is refused unless `uncalibrated=yes`; the Data Center's Run offers the backtest's kind
(price forecasts, decision backtest or both) and exports the live forecasts, scores, recommendations,
decision backtests and marks.

## 7. Demo dataset

`DB_PATH=data/demo.db npm run proc:seed-demo` (never the real database; the seed refuses `gold.db`,
and without `DB_PATH` it exits 1). Every demo row carries `tag='DEMO'` and the Demo-book chip; prices
come from stored history or a dated snapshot table (`proc_price_snapshots`, dated 2026-11-06), never
invented and never written into the market-data tables. Seeding twice yields identical counts (the audit
rows stay and are reported); `clearDemo` deletes by tag, keeps the audit chain and the AI window checks (a spend ledger) and refuses while a live
row still references a demo row. Run the server with the same `DB_PATH` and, for a procurement-only demo,
`MODULES=procurement`. The 20–30 minute walk-through is in `DEMO.md` (Stage 11). A fresh demo database
prices only what its snapshots cover: a decision whose three benchmarks all fail to resolve, and a
FY2027 budget line whose chain is incomplete (the freight proxies `npm run proc:data` stores, the
handling input of the landed-cost parameters), are reported — `unresolved` and `skipped` — never
invented, and the next seed run records them once the chain exists; run `npm run proc:data` before the
first seed to have the full decision log from the start.

Market history for the demo database (Stage 7): `DB_PATH=data/demo.db npm run data:copy-from -- from=data/gold.db confirm=yes`
copies the futures contracts and their daily bars, the daily prices, the macro series and the CFTC
positioning from the real database into the demo one (a dry run without `confirm=yes`). It is a local
copy: no Databento pull, and the spend ledger, settings, keys and every book table are never copied. The
command refuses the real database as its target. A database filled this way holds Databento history, so
save a schedule without `marketdata.databento.incremental` on it (Data Center → Jobs → Daily schedule) or the nightly job
would pay for days the real database already pulls; `data/demo.db` has such a schedule saved.

Stage 5 note: the services, the governance and the mark job are built and tested on an in-memory
database; the seed script itself is Stage 5's S5-10 and is not in `package.json` yet — until it lands the
command above is the contract's name, not a runnable one. The demo book (DEMO-APR-0001: 60 kt of corn,
≈ US$14.2 M, routed to the CFO) and the three-minute approval walk-through are described in
`GOVERNANCE.md`.

## 8. Limits

Single user on localhost; the persona is a client-asserted header; no ERP connector (CSV import first);
hedge accounting is a documentation pack. See `GOVERNANCE.md` and `../BLINDSPOTS.md`.

## Documents in this folder

`CONCEPTS.md` · `DATA_MODEL.md` · `GOVERNANCE.md` · `DATA_SOURCES.md` · `FORECASTING.md` · `STRATEGY.md` ·
`LICENSES.md` · `MODULES.md` · `DEMO.md` (written by their owning stages) · `design/` (raw blueprints and
judgements) · `research/` (research reports). Plan: `../../ComProcMaster.md`; tasks: `../../ComProdTODO.md`.
