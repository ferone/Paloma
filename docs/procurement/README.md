# Commodity Procurement module — how it works and how to use it

Status: skeleton (Stage 0). Each section is completed by the stage that builds the feature
(`ComProdTODO.md`); until then it states what will be there.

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

## 7. Demo dataset

`DB_PATH=data/demo.db npm run proc:seed-demo` (never the real database; the seed refuses `gold.db`).
Every demo row carries `tag='DEMO'` and the Demo-book chip; prices come from stored history or a dated
snapshot table, never invented. Run the server with the same `DB_PATH` and, for a procurement-only demo,
`MODULES=procurement`. The 20–30 minute walk-through is in `DEMO.md` (Stage 11).

## 8. Limits

Single user on localhost; the persona is a client-asserted header; no ERP connector (CSV import first);
hedge accounting is a documentation pack. See `GOVERNANCE.md` and `../BLINDSPOTS.md`.

## Documents in this folder

`CONCEPTS.md` · `DATA_MODEL.md` · `GOVERNANCE.md` · `DATA_SOURCES.md` · `FORECASTING.md` · `STRATEGY.md` ·
`LICENSES.md` · `MODULES.md` · `DEMO.md` (written by their owning stages) · `design/` (raw blueprints and
judgements) · `research/` (research reports). Plan: `../../ComProcMaster.md`; tasks: `../../ComProdTODO.md`.
