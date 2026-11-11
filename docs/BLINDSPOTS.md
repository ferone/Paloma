# Blind spots and improvement points — living list

One line per item. Append when a shortcut is taken; strike through (with date and commit) when resolved.
Source: `ComProcMaster.md §7` (2026-11-08), merged from the research sweep, the C/D/E blueprints and
both judgements. Owners: the stage of `ComProdTODO.md` that touches the area.

## Volumes and demand
- Every SMC volume is Modeled from public anchors (feed 2.1–3.3 Mt commercial plus captive; corn 0.76–1.49 Mt; SBM 0.40–0.83; milling wheat 0.45–0.75; malt 85–115 kt; sugar 35–100 kt; molasses/ethanol unknown). The ranges are a scale prior, not demand uncertainty; the CFO override exists because the room knows the numbers.
- No inventory or receipt data from SMC: days of cover, PPV actual and supplier OTIF/demurrage are modeled from contracts until stock and shipment records are imported (CSV first; ERP unknown). Shipments/receipts (vessel, SPSIC number, 60-day ship window, received tonnes, invoice) are a follow-up table.
- Domestic corn is the majority of SMC's corn but has only sparse public prices (BAI mirror, PSA quarterly farmgate); local basis, quality discounts and harvest-timing behaviour are modeled; the import share is editable.
- Feed-energy pool rule (ME 0.948/0.974, hurdle 1.5 %), inclusion rates, FCRs and the LP nutrient matrix are generic until B-MEG shares formulation sheets.

## Prices, benchmarks and markets
- Milling wheat is shown on CBOT ZW with a KE strip and a modeled HRW–SRW basis; KE is not an asset; the real SMMI grist and class mix are unknown. Australian feed wheat has no free price history; contract currency assumed USD with AUD as a driver; no backtested entry windows.
- Malt has no public benchmark: PBARLUSDM is US No. 2 feed barley (Minneapolis, regime break 2012-06), never a malt price; the cost build-up (barley + malting premium + 1.25–1.3 t/t + margin) and 5–6.5 kg/hL are modeled; "best window" is an empty state.
- Sugar is SRA-regulated (ICE No. 11 is a world reference only; SRA weekly data has a gap 15-Feb → 4-Oct-2026); the Ginebra exposure is mostly bought-in ethanol with no free series. Milk powder (GDT Insight $999/yr), ASX/Euronext products and IFEU white sugar are explicit empty states.
- Corn origin mix (BR, AR, MM, VN, US) and the ATIGA corn rate are unverified; SMC's MAV allocation is unknown (5 % in / 15 % out, 35/50 from 2029; MAV 500 kt is a national 2026-only total, the demo horizon is 2027).

## Landed cost and FX
- Freight to Manila is modeled from the Gulf/PNW → Japan proxy plus a premium (Brazil/Argentina/Australia from Japan/Thailand/Indonesia proxies, low confidence); FOB basis values are modeled placeholders until SMC's CFR quotes; arrastre, discharge rate and demurrage are user inputs; PPA tariffs are sourced but dated.
- FX: Yahoo PHP=X is unofficial and indicative; BSP is the booking rate (day99 scrape fragile; pesodollar.xlsx parser deferred); the 63.65 budget rate is a modeled 12-month forward-strip average of website quotes; AUD/PHP depends on Yahoo AUDPHP=X; group FX netting against treasury's book is labelled, not modeled.
- VAT: SBM exemption contested (RMC 55-2014); creditability depends on each BU's output; port charges beyond PPA wharfage/dues are estimates.

## Forecasting and statistics
- Contract-level history starts 2010-06 (origins from 2018-06, ~8 independent 12-month outcomes); ZM empty until the paid pull; SB from 2018-12 (zero origins at 96 months → empty scorecard); Chronos-2's clean window (after 2025-10-20) is too short to score. Everything below 24 scored origins reads "track record building"; most horizons will read "futures benchmark wins" — that is the point, not a defect.
- Ratable/time-weighted benchmarks need daily marks from day one of the build; the decision track record is empty on demo day and must say so, never be backdated. PSD publication timestamps are approximated (±3 days) when the calendar lacks the month.
- Value-trigger percentiles use CPI deflation (lag 15 d); the StoneX 4-year rule is a practitioner convention.

## Risk
- CFaR95 is a lognormal correlated Monte Carlo with the curve as drift (no jumps, no mean reversion — 2012 drought, 2022 Black Sea); correlations from short Yahoo histories are shrunk toward defaults; option values use realized vol (no listed implied vols); margin stress uses a modeled initial-margin table; earnings-at-risk covers the derivative book's MTM, not reported P&L in full.

## Governance and accounting
- Demo-grade: the persona is a client-asserted header, nobody is authenticated, maker-checker compares labels, DOA limits are illustrative and SMC's real committee structure is unknown; the audit hash chain makes tampering detectable, not impossible; audit rows survive `clearDemo`. A pilot needs SSO/OIDC, server-side roles, TLS, backups and WORM audit export. Hedge accounting (PFRS 9) is a documentation pack plus an informal 80–125 % dollar-offset alert, not an accounting engine.
- The SMFB 20 % ceiling is SMFB-only and includes physical forward purchases; corn's 25 % is a flagged proposal.

## Demo and data providers
- Release timing: November WASDE lands 01:00 PHT Wed 11-Nov (the window check runs on WASDE-676 before that and says so); COT release shifts to Mon 16-Nov; usda.gov needs a browser UA and may 403 intermittently; the NASS calendar URL is dead (hard-coded 2026–27 dates). SMC facts are dated: the 3Q-2026 17-Q (~14-Nov) and officer changes can move figures during interview week.
- Yahoo is unofficial (last-good snapshot with as-of chip for demo day); NASS requires the "not endorsed" notice; Databento redistribution rules; SRA/PSA terms unread; World Bank/FAO are CC-BY (not ingested in week 1).
- Paid-data accounting: the ledger counts only Paloma's pulls; if the same key funded CommodityFutures the real remaining quota is lower — read the portal before the ZM pull. OpenRouter spend is shared (chats, reports, page readings ≈ $0.02, window checks ≈ $0.04) under one cap ($10); cached readings are free.

## Platform and runtime
- Python: statsforecast/mlforecast/LightGBM/MAPIE/Chronos wheels on Python 3.13 Windows are unverified (numba / numpy 2.4 drift); lite mode on the global interpreter is the fallback; `PROC_PYTHON`, never `ML_PYTHON`.
- Nightly runtime grows (quant:recompute 2–4 min with agri roots, procurement jobs +2–5 min, monthly forecast +3–5 min, ML training +7 min per asset); the decision backtest is never scheduled.
- Per-module Bonferroni family (fund 6, procurement 4) is enforced in code; the $100 Databento ceiling and the nightly paid-pull gate are enforced in code but the portal balance is the truth.
- UI edges: two "Overview" labels when both modules are on; the ₱ glyph may fall back outside Geist Mono; CSS hatch patterns may not print with backgrounds off (SVG patterns preferred); the committee report forces light without persisting the theme.
- CommodityFutures code fixed when porting: full-sample normalisation leak (`standardizeLevels`, `normalizeNassYoY`), WASDE one-report-per-CSV, dead NASS ASB calendar URL, WASDE release-time stamp (T00:00Z).
- SAP/ERP integration and SMC's identity provider are unknown (CSV import first).

## AI analyst (page readings, Stage 3)
- The quant snapshot block names each verdict but not its blockers (OU gate, carry veto, structural move), so a reading can say "every verdict is AVOID" without saying why; the first live read on the corn scanner flagged exactly this in its caveats. Add the blockers to the snapshot artifact (or a per-instrument block) before the procurement blocks are written.
- Readings are keyed by the page summary digest; pages with live quotes (Overview, Markets) change the digest on every refresh, so their readings show as "Stale · data changed" within minutes. Expected with the manual trigger; a tolerance on quote fields would reduce it.
- Number validation is canonical-value matching: a compact figure ("$1.2M") and a model rounding ("≈ 3%" for 2.9%) are flagged as not on page by design; a figure the page shows in a different unit than the server block is also flagged.
- Only the pages that publish a context get a reading; Ledger, Vault, Scenario, Calibration and Features still publish none (the panel shows "Waiting for the page's data…" there).
- e2e: the /investor smoke test (phone project, sometimes desktop too) times out at 45 s in the full run once the ledger flow has added a transaction — the fund recompute in OFFLINE mode is slow on the throwaway DB; it passes alone every time. Seen in every full run since Stage 2; not caused by the analyst panel. Fix later by seeding the e2e DB with a computed NAV history or by raising that one test's budget.

## Shared contract and pure engines (Stage 4)
- Delegation of authority is PHP-denominated and illustrative (head ₱320 M / CFO ₱1.6 B ≈ $5 M / $25 M at the 63.65 budget rate; treasury holds the derivative ladder with no physical authority); the initial-margin table in `DEFAULT_POLICY.margins` is approximate (refresh from the CME/ICE margin pages); the default FOB basis table per origin is modeled until the client supplies CFR quotes.
- Ethanol has no reference price (`priceBasis 'none'`): its ladder is volume-only (0/0/100) and every price surface shows an empty state. Molasses rides the SRA sugar reference. `regimesForOrigin` never returns RCEP (AU/NZ → AANZFTA, ASEAN → ATIGA, else MFN); fixed-estimate freight routes ignore the bunker beta (proxy routes only).
- An incomplete landed-cost chain (price, freight or the AUD cross missing) yields a legs-only `ddpMillPhpT` with the ad-valorem legs at 0 and `missing` filled; the UI must render `missing` beside the figure, never present it as a landed cost. The pure `tariffFor` returns no row for an `na` query on a quota line: the server quote path must resolve the bucket for corn and sugar before asking.
- Coverage: once any stock count exists for a line, delivered contracts stop counting (inventory is the truth for arrived grain) — a server that pre-filters zero counts would flip the rule; owned stock does not count as basis-fixed; AUD-priced contracts stay in the USD exposure until the FX resolver converts them; the as-of day is not range-checked; days of cover and the next-3-month cover inflate when the requirement model omits the as-of month.
- Forecast metrics: the blueprint's hand case was self-inconsistent and the Black-76 reference (0.2046) was wrong — both pinned to recomputed values (call 0.208044); the Python mirror (Stage 8) must copy the frozen conventions (textbook Theil U2, PT "move > 0" indicator, null on any non-finite history). No Black-76 delta is exported yet; `capAtBudget` lots are unrounded.
- The page fixture is generated from the engines, so it is internally consistent but not real: the demo book is fictional, ATIGA origins are typed-in tariff rows (at the 5 % tie the engine prefers MFN, so the "ATIGA (unverified)" flag only appears once real rows exist), `BuyWindow.oos` is hand-written, and the layer recommendation validates on its h4 cell while the h4–6 bucket fails (a bucket-vs-cell rule to settle in Stage 9). The curve-priced corn open book sits ≈ 2.7 % above the ₱21,400 budget, so the demo's pOverBudget ≈ 0.56 is a consequence of the inputs, not noise — the committee narrative must say so.

## Server domain (Stage 5)
- Fixation ids are table-assigned: `proc_fixations.id` is an INTEGER AUTOINCREMENT while the hub's `Fixation.id` is a string; the repository casts on read and the seed cannot choose a fixation id, so a fixture that names fixations by id and the demo DB can only agree by insertion order.
- No release calendar until Stage 7 (migration 085): `proc_policy_events` carries the WASDE-677 row by hand, and nothing blacks out a window around a release; the data-stale alert judges the stored settles only.
- The two value triggers (`value_trigger_buy`, `value_trigger_restrict`) are Stage 9's: the alerts engine never raises or resolves them, and the policy's `valuePctBuy` / `valuePctRestrict` are stored but unused.
- `POST /approvals/from-recommendation` answers 501 until Stage 9 (no recommendations exist to accept); the desk submits approvals on a draft contract or hedge.
- `job_run_id` on `proc_marks` / `proc_marks_group` is the job registry's run id only when the mark runs through the registry; a direct call (the seed's first mark, a CLI, a test) stores null, so not every mark can be traced to a run.
- `PriceSnapshot` fallbacks: a delivery month without its own contract prices off its covering contract or the nearest LATER listed month that has a settle, flagged `nearest:<symbol>` in the strip; a settle can come from `contract_bars`, the KE Yahoo listed-month rows or the dated snapshot (`snapshot:<source>`) — three sources of different quality behind one number, told apart only by the label. Nothing is interpolated.
- Fiscal year = calendar year of the as-of (budgets keyed FY-01…FY-12); realised hedge P&L and the PPV count from 1 January, which is wrong for a client with a different fiscal year.
- PPV falls back to an all-in mode when the budget row has no components (`PUT /budgets`): price absorbs everything but the FX move, basis and freight read 0; the sequential attribution only works on budgets built from the strip.
- Option marks use a realised-vol proxy (the policy's vol multiplier × the default annual vol of the line's factor) at a flat 4 % rate; no implied vols are loaded, so an option's MTM and delta are modeled even when the futures leg is observed.
- Swaps are excluded from the margin stress (treated as OTC beside FX forwards); a cleared swap would carry margin the figure does not show.
- A group sum that cannot be completed is reported as null, never partial: one unpriceable leg (a missing settle, no AUD cross, an option without strike or premium) blanks the line's hedge MTM, contract MTM or margin stress, and the group totals of the mark follow; the note names the leg, but the surface shows a dash where most of the book is priced.
- AUD-priced contracts stay in the USD exposure of the coverage ladder until the FX resolver converts them (the ladder sees them as unlocked USD tonnes); their notional, MTM and PPV cross through `AUDPHP=X` (else `AUDUSD=X` × USD/PHP), so they go empty when Yahoo has no AUD history.
- The demo seed's snapshot prices are dated 2026-11-06 (listed months and the 63.143 BSP tick) and the FX forward strip too: every demo landed cost, notional and mark is as of that day, and a mark run later reads the same snapshot until `npm run data:yahoo` stores newer settles; the demo DB never pulls Databento.
- Demo pricing inputs (2026-11-11): the live base landed-params rows keep the arrastre charge as a required input, so the demo seed writes DEMO per-origin rows with a modeled 420 PHP/t charge (hatched on every waterfall); the two proxy freight routes carry a fixed estimate (86 / 52 USD/t) that is used only while the agtransport proxy series is empty (before the first `npm run proc:data`). Both are Modeled and disappear with the demo / the first real feed.
- The demo snapshot prices only the months observed on 2026-11-06 (corn for every FY2027 month; wheat and soybean meal to their nearest listed months), so wheat and soybean-meal budgets, benchmarks and the group budget-at-risk stay empty on a fresh demo DB until `npm run data:yahoo` stores real settles there (free; Stage 12 rehearsal step). The fictional book covers few months, so the first mark raises ~57 alerts (44 breaches, mostly below-minimum cells on lines without cover) — a demo-book tuning item for Stage 12, not an engine defect.
- `GET /api/procurement/overview` is the domain overview (router-declared shape); the page's `ProcOverview` arrives with the Stage 6 BFF (`/views/overview`).

## UI shell and first pages (Stage 6)
- The jsdom fixture (`src/features/procurement/__fixtures__/smc-demo.json`) shares the seed's inputs (demo-book.ts: the five hedges incl. the KE strip, the horizon-band P10–P90) but keeps page-only inputs of its own: seven approvals with their own titles against the seed's six, `req_<line>_12m` drawer ids against the server's `sum:line:…` / `req:<line>:<bu>:<month>` anchors. The e2e spec pins the live seed; the jsdom suite pins the fixture.
- The 12-month P10–P90 on the cockpit is the horizon band summed month by month (P10s added, P90s added), which treats the months as perfectly correlated; the true band of a 12-month sum is tighter. The drawer says how it was summed.
- The fictional book raises 57 open alerts (44 breaches) on the demo DB: the cockpit folds every severity group after five rows and the Book keeps the full list, but the demo book itself wants tuning (Stage 12) so that most months sit inside the corridor and the breaches that remain are the story.
- The cockpit's server note is long on the demo because seven lines have no budget row for the next month: the 2026-11-06 snapshot prices only corn's months, so `POST /budgets/from-strip` can build FY2027 budgets for corn alone. Rehearsal step: `npm run data:yahoo` on the demo DB, then budgets from the strip for every line.
- The first `GET /api/ml/status` after boot still takes 10–20 s to answer (a cold import of torch and xgboost); it no longer blocks other requests (server/ml/python.ts), but the Settings ML panel shows its loading state that long on a cold machine.
- The alerts panel is not filtered to the commodity in focus (the cockpit is group-wide by design); opening an alert puts its commodity in focus for the Book.
- The fund Overview's procurement slot composes the whole `/views/overview` on every fund Overview load (one ladder pass, one exposure pass); fine for the demo book, worth a lighter summary endpoint on a large live book.
- `src/features/portfolio/pages.test.tsx` ("renders performance, risk and attribution") can overrun its timeout under full-suite CPU load (17.8 s observed once in a 1,509-test run; passes alone) — an untouched fund-module test, noted so a red full run is read correctly.
- The Settings policy e2e appends a policy version to the throwaway e2e database on every run, so it runs last in `e2e/procurement.spec.ts`; a retried CFO-approval step is guarded by the row's state.
- No visual-regression captures yet (desktop + phone PNGs arrive with `e2e:visual` in Stage 11); the Stage 6 gate reviewed headless screenshots by hand.
