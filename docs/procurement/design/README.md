# Design appendices — Commodity Procurement module

Raw outputs of the design and research agents that produced `ComProcMaster.md` (2026-11-08). They are
kept verbatim as the detailed specification behind `ComProdTODO.md`.

**Read with the master plan open.** The five blueprints were written in parallel and collide on
commodity ids, migration numbers, table names, job names and file paths. The two judgements list the
collisions; `ComProcMaster.md §3.4c` (the frozen shared contract) resolves them. Where a blueprint and
§3.4c disagree, §3.4c wins; `ComProdTODO.md` marks every such point with ⟂.

| File | What it is |
|---|---|
| `blueprint-AB-modules-universe-ai-analyst.md` | Blueprint A (module system, universe extension to corn/wheat/soymeal/sugar/barley, paid-pull gate, CommodityFutures importer, Yahoo symbols, page audit) and Blueprint B (AI Analyst primitive). |
| `blueprint-C-domain-governance.md` | Blueprint C: procurement domain data model, landed cost, coverage, risk, governance (personas, DOA, maker-checker, hash-chained audit), decisions/alerts, API, demo seed. Migration numbers 080–086 in the raw text; final numbering in §3.4c. |
| `blueprint-D-data-forecast-strategy.md` | Blueprint D: publication-gated data adapters (WASDE, PSD, agtransport, FRED IMF, BSP/ECB, PSA, NOAA, SRA, GAIN), Python forecasting pipeline and metric spec, strategy engine, decision backtest, AI window check. Its 082–084 migrations become 085–087 in §3.4c. |
| `blueprint-E-ui.md` | Blueprint E: view contracts, charts (CoverageLadder, Waterfall), derivation drawer and CFO override, six pages, committee report, e2e and visual pass, docs. Its own line ids are replaced by `ProcCommodityId`. |
| `judgement-skeptic.md` | Adversarial review: collisions, missing pieces (inventory, domestic corn, Treasury persona, pool coverage, FX resolver, VAT base…) and priorities. |
| `judgement-reviewer.md` | Integration review: the 13-stage build order, gates and the 10-rung descope ladder adopted in `ComProcMaster.md §5`. |

`../research/` holds the 23 research reports (SMC profile, Philippine market, hedging practice, data
sources, forecasting method, platform benchmarks, CommodityFutures inventory, volume reconciliation,
landed-cost parameters, governance, live endpoints) and `00-digest.md`. Figures in them carry their
date; several were corrected during the design (see "stale values never to reuse" in
`DATA_SOURCES.md` once written): FX 59.4 → 63.143 spot / 63.65 budget; MAV 216,940 → 500 kt for 2026 only;
SBM duty 1 % → 0 %; Gulf–Manila freight below the Japan proxy → proxy + premium.
