# Commodity Procurement — data model and formulas (Stage 5)

What the procurement tables hold, how a figure is resolved, and the formulas the server applies,
in the order the code applies them. Written for a CFO's analyst and for a developer. The source
of truth is the code: migrations `server/db/migrations/080_*.sql` … `084_*.sql`, the repository
`server/procurement/repo.ts`, the pure engines in `shared/procurement/*.ts` and the services in
`server/procurement/*.ts`. Where this page and a module header disagree, the header wins.

Vocabulary: a **line** is one of the eight requirement lines (`corn`, `feed_wheat`,
`milling_wheat`, `soymeal`, `malt`, `sugar`, `molasses`, `ethanol`); a **business unit** is one
of the seven buying entities; a **month** is `YYYY-MM`; the **as-of** is the business date a
figure is computed for (`YYYY-MM-DD`, a real calendar date). Every peso figure carries the FX tick
it was converted at and the tick's source.

## 1. Tables (migrations 080–084)

Every table is prefixed `proc_`. Mutable tables carry `tag` (`'live'` or `'DEMO'`). Foreign keys
point at `proc_commodities` and `proc_entities` instead of CHECK lists, so adding a line is a row,
not a schema change. JSON columns are listed beside each table; the shape named is the TypeScript
type in `shared/procurement.ts`.

### 080 — core

| Table | One line | JSON columns |
|---|---|---|
| `proc_commodities` | The eight requirement lines, in display order; descriptive columns filled at boot from `PROC_COMMODITIES`. | — |
| `proc_entities` | The seven business units with the VAT-credit flag. | `buys` (`ProcCommodityId[]`) |
| `proc_coefficients` | Technical coefficients of the volume model (value, low/high, tier A/B/C, "ask SMC" flag); seeded once from `DEFAULT_COEFFICIENTS`, then editable, never re-seeded over. | `profile` (seasonal index `number[]`), `applies_to` (`{entityId?, commodity?}[]`) |
| `proc_consumption_models` | How a business unit's monthly requirement for a line is derived (driver, coefficient ids, seasonal profile, loss, scale prior, horizon band). | `spec` |
| `proc_requirements` | One row per (entity, line, month, scenario, source) with P10/P50/P90 (`p10 ≤ p50 ≤ p90` enforced); `source` is `modeled`, `plan` or `actual`. | `derivation` (`Derivation`, modeled rows only) |
| `proc_budgets` | Budget USD/t and PHP/t per line and month, keyed by fiscal year and version. | `components` (the `LandedCostResult` the budget was built from) |
| `proc_policy_versions` | The policy, append-only, `version` AUTOINCREMENT. | `policy` (`ProcPolicy`) |
| `proc_suppliers` | Suppliers with origins, lines and accreditation. | `origins`, `commodities` |

### 081 — book

| Table | One line | JSON columns |
|---|---|---|
| `proc_contracts` | Physical purchase contracts: origin, incoterm, quantity, delivery month, price type (`fixed`, `basis`, `index`, `tbf`), currency (`USD` default, `AUD`, `PHP`), the futures leg of a basis contract, an optional locked FX rate (PHP per unit of the contract currency), the quota bucket (`in`/`out`/`na`), status and the approval it is linked to. | — |
| `proc_fixations` | Price fixations of a basis or to-be-fixed contract (tonnes at a futures price). The table assigns the id (INTEGER); the hub's `Fixation.id` is a string, bridged by the repository. | — |
| `proc_inventory` | Stock on hand per entity, line, count date and location, with an average cost; one row per (entity, line, date, location). | — |
| `proc_hedges` | Derivative and FX legs on the frozen roots `ZC`, `ZW`, `KE`, `ZM`, `SB`, `USDPHP`: instrument, lots or USD notional, price, strike and premium, delta and its source, the delivery months the leg protects, status, how it was executed (`SMC` by default) and whether it is hedge-accounted (never, by default). | `linked_months` (`{month, share}[]`, shares sum to 1) |
| `proc_marks` | The daily mark per line written by `procurement.mark`; one row per (as-of, line). | `prices` (`PriceSnapshot`), `coverage` (`CoverageLadder`), `exposure` (one `ExposureView.byCommodity` entry), `risk` (one `CfarResult.byCommodity` entry) |
| `proc_marks_group` | One row per as-of: the group cost-at-risk result and the group totals. | `risk` (`CfarResult`), `totals` |

### 082 — landed-cost reference data

| Table | One line | JSON columns |
|---|---|---|
| `proc_tariff_rates` | Philippine tariff rates by line × regime (`MFN`, `ATIGA`, `AANZFTA`, `RCEP`) × quota bucket × validity window, each with its source and a confidence. | — |
| `proc_freight_routes` | Freight to the discharge port per origin: a proxy series × distance factor + parcel premium (+ bunker beta), or a fixed estimate, with low/high. | — |
| `proc_landed_params` | Per-line (and per-origin) port, VAT, shrink, inland and finance parameters; `handling_php_t`, `discharge_rate_t_day` and `demurrage_usd_day` are NULL when they are required inputs. | — |
| `proc_fx_forwards` | Indicative USD/PHP forward mids per as-of and tenor. | — |
| `proc_policy_events` | Dated tariff changes, quotas, regulations, releases and FX rules that raise alerts ahead of their effective date. | `value` |

### 083 — governance

| Table | One line | JSON columns |
|---|---|---|
| `proc_approvals` | One approval per governed subject (contract, hedge, budget, supplier award, policy exception): ladder, notional in pesos (USD beside), state, required tier, maker, decider, the policy version it was judged against and the breach flag. | `evidence` (notional with its price and FX sources, breach reasons, unjudged months, caller evidence) |
| `proc_audit_log` | Append-only, hash-chained log of every governed write. Two `BEFORE UPDATE` / `BEFORE DELETE` triggers abort at the database level. | `before`, `after`, `context` (canonical JSON, see `GOVERNANCE.md`) |

### 084 — decisions, alerts, snapshots

| Table | One line | JSON columns |
|---|---|---|
| `proc_decisions` | Frozen recommendations, overrides and committee views with their benchmarks pre-registered at record time; append-only by convention. | `signals`, `benchmarks` (`{ratablePhpT, budgetLockPhpT, futuresCurvePhpT}`) |
| `proc_decision_outcomes` | The scored outcome of a decision once its target month has ended (one row per decision, never rewritten). | — |
| `proc_alerts` | Alert rows; a partial unique index keeps one OPEN row per `dedupe_key`. | `payload` |
| `proc_price_snapshots` | Dated observed prices (listed months, FX) kept apart from the market-data store: the last fallback of the price reader, labelled `snapshot:<source>`, never written into `contract_bars` or `prices_daily`. | — |

Migrations 085 (external data vintages), 086 (forecasts) and 087 (strategy) belong to Stages 7–9
and are not described here.

## 2. The tag rule

- Every mutable `proc_` table carries `tag`. `proc_commodities`, `proc_entities`,
  `proc_coefficients`, `proc_policy_versions` and `proc_decision_outcomes` have none (outcomes
  are counted through their decisions; the demo seed writes policy v1 only).
- The demo seed writes `tag = 'DEMO'` on every row it creates. `clearDemo` deletes by tag and
  keeps the audit rows (the triggers would abort anyway) and the AI window checks
  (`proc_window_checks`: a spend ledger the monthly AI cap sums; their card link turns NULL); the
  sourced reference rows are re-ensured afterwards, so a clear never leaves the reference tables empty.
- A DEMO write never replaces a live row on the sourced reference tables (tariffs, freight routes,
  landed params, FX forwards, policy events) or on `proc_requirements`: the repository refuses it
  with a `ProcInvariantError` and the live row is untouched. A live write over a DEMO row promotes
  it. On the other natural-key tables (budgets, inventory, marks, group marks, price snapshots)
  and on the id-keyed book, the last writer owns the row and its tag, so the seed and the mark job
  must never write a DEMO row on a key that live data holds: the seed checks every key it is about
  to write (`liveRowClashes`) and refuses, naming the rows, before anything is written.
- `clearDemo` refuses when a live row references a DEMO row (a live fixation of a DEMO contract,
  a live contract of a DEMO supplier, a live requirement on a DEMO consumption model) and names
  them, so a clear never aborts half-way.
- An approval and its audit rows carry the subject's tag; a mark carries the book's tag (DEMO
  when requirements, contracts, hedges and stock are entirely DEMO) or the tag the job was given;
  an open alert keeps the tag of its first raise until its condition clears or the demo is cleared.

## 3. Requirement resolution: actual > plan > modeled

- A modeled row's P50 is `driver.annualT × Π coefficient values × (1 − lossPct) × the month's
  share of the seasonal profile` (12 monthly weights, or 4 quarterly weights split evenly; no
  profile = 1/12). A coefficient written `/<id>` divides (absolute alcohol ÷ litres per tonne of
  molasses; flour base ÷ extraction). P10/P90 come from the horizon band alone: ±5 % one month
  out, widening linearly to ±20 % at 12 months and ±30 % at 24. The **scale prior** (annual
  low/high, e.g. corn 0.76–1.49 Mt) travels in the derivation and is never used to widen a band:
  it says how uncertain we are about the client's scale, not about demand.
- Per (line, entity, month, scenario) the strongest stored source wins: `actual` over `plan` over
  `modeled`. With entity `all` (the default) the entities are summed per (line, month) and
  `sourceUsed` is the **weakest** source in the sum, so a chip never reads "Actual" over a figure
  that is partly modeled. The pure coverage ladder applies the same rule when it combines rows.
- The as-of month is always part of a resolution over a horizon, so days of cover and the
  next-three-month figures are never computed against a missing first month.
- A CFO override of a requirement writes a `plan` row for the month and stamps the stored modeled
  row's `derivation.override`, so the figure resolves to the client's value while the modeled
  figure stays visible underneath; `figureState` reads `client`. A coefficient override patches
  the coefficient and re-evaluates every model that lists it over its stored months. Both are
  audited; a revert removes the override's plan row and the stamp. A month with an `actual` row
  refuses an override.
- Derivation anchors: a modeled requirement is served under `req:<line>:<entity>:<month>`; a
  coefficient under `coef:<id>`. The confidence tier of a derivation is the weakest input's.

## 4. Policy versioning

`proc_policy_versions` is append-only (`version` AUTOINCREMENT; the repository only ever inserts,
and the insert is audited as `policy_update`). `ensurePolicy()` seeds version 1 from
`DEFAULT_POLICY`; `PUT /api/procurement/policy` needs the admin PIN and appends version n+1.

Every approval stores `policy_version` (NOT NULL, foreign key) at submission, and every later
transition and every "why is this blocked" sentence is judged against **that** version. The
reasons: the delegation-of-authority ladder, the coverage bands and the hedge ceilings that
produced `requiredTier` and the breach flag are then reproducible months later, and a policy
change can never silently alter who may approve an item already in flight. Decisions carry the
version they were recommended under; a mark stores the version its ladders used.

## 5. Formulas, in implementation order

### 5.1 Landed cost (`shared/procurement/landedCost.ts`, resolved by `server/procurement/landedCost.ts`)

Import route. Every step is a pesos-per-tonne increment and the steps sum to the total within
1e-6 (`stepsSumCheck`, the invariant every surface relies on).

1. `contract_price`: the price at its basis (FOB, CFR or CIF). For a futures line the FOB price is
   `futures quote × tonne factor + FOB basis over the future` (corn: 441.5 ¢/bu × 0.393683 + 50
   = 223.81 USD/t off ZCH27 at the 2026-11-06 settle of the demo snapshot, the US Gulf basis of
   50 USD/t modeled in `ProcPolicy.defaultBasis`). A malt line prices off
   its own open or approved supplier contract. An AUD price crosses through pesos (`fx_cross`,
   `AUD/t × PHP per AUD ÷ PHP per USD`).
2. `freight` (FOB only): `proxy route value × distance factor + parcel premium (+ bunker beta ×
   bunker change)`, floored at the proxy value, else the route's fixed estimate (US Gulf–Batangas:
   76 × 1.10 + 4 = 87.6 USD/t off the Gulf–Japan proxy). CFR and CIF prices include it.
3. `insurance`: `(price + freight) × insurancePct` (0 when CIF).
4. `fx`: records the USD/PHP tick and its source (`spot`, `forward`, `budget` or `locked`); the
   leg itself is 0. Customs value in pesos = `CIF USD/t × USD/PHP`.
5. `duty`: `customs value × ratePct`. The tariff row is the one for the line, the quota bucket,
   the clearing date and a regime the origin qualifies for (AU/NZ → AANZFTA, ASEAN → ATIGA, else
   MFN); the lowest rate wins and a tie goes to MFN. Corn and sugar are quota lines: the quote path
   coerces an unstated bucket to `in`, because an `na` query matches no quota row and would drop
   the duty silently.
6. `sra_fee`, `wharfage`, `handling`, `port_dues` (USD × FX), `brokerage`: the charges paid before
   release. Handling is a required input: NULL in the params means `missing: ['handling']`, never 0.
7. `vat`: 12 % of the NIRC s.107 base = `customs value + duty + brokerage + wharfage + handling +
   port dues + SRA fee`, unless the line is VAT-exempt (corn, wheat, soybean meal, molasses by
   default; malt, refined sugar and ethanol are not).
8. `shrink`: `(customs value + duty) × shrinkPct`.
9. `demurrage` (expected, PHP/t), `inland` (trucking to the mill).
10. `finance`: `(customs value + duty + VAT) × financeRate × financeDays ÷ 360`.

Totals: `ddpMillPhpT` is the **cash view** (everything above, VAT included);
`effectiveCostPhpT` is the **COGS view** = cash view less the VAT when the business unit can
credit it (`vatCreditable`; B-MEG cannot, its finished feeds being VAT-exempt output). Budgets
carry `budgetUsdT` = the cash view in dollars and `budgetPhpT` = the COGS view, so the two never
tie through the FX on a VAT-able line at a VAT-creditable unit; the decisions log says so where it
happens.

Domestic route (origin `PH`): `(millsite or farmgate price + premium) × (1 + VAT unless exempt) +
inland`. Corn is the PSA farmgate price (PHP/kg × 1000) less a modeled drying/aflatoxin discount
of 800 PHP/t; sugar is the SRA millsite composite plus a modeled refining premium of 10,000 PHP/t;
molasses has no domestic series (`missing: ['millsite']`); ethanol has no reference price at all.

Incomplete chains: when the price, its AUD cross or the freight is missing there is no customs
value, so the ad-valorem legs (insurance, duty, VAT, shrink, finance) are 0 with the note "base
incomplete (missing …)", and `ddpMillPhpT` is a **legs-only figure** that the UI must show with
`missing`, never as a landed cost. A stored price that is not positive is "no quote". A budget is
never built from a legs-only figure.

FX: one resolver (`server/procurement/fx.ts`). Spot precedence BSP weighted average → Yahoo
`PHP=X` (indicative) → ECB reference cross → the dated snapshot; a forward is interpolated between
the tenors of the latest strip on or before the as-of; the budget rate is the mean of the 1M…12M
mids (63.65 on the 2026-11-06 strip, Modeled); without any stored rate every function answers
null, never an invented rate. AUD crosses the spot AUD leg (`AUDPHP=X`, else `AUDUSD=X` × USD/PHP,
else the dated `AUDUSD` snapshot × USD/PHP — the demo's AUD driver, labelled `snapshot:<source>`)
with the USD leg of the requested kind. Governance sizes approvals at `governanceFx`: the budget
rate with the AUD cross on that same USD leg, each leg labelled — the router and the demo seed use
the one function, so DEMO-APR-0001 is ₱903.8 M on every surface.

Budgets from the strip: one named import origin per line (`BUDGET_ORIGINS`, corn at US Gulf
rather than the domestic leg), each month at its forward FX, never for a month before the as-of
month and never when any month's price chain is incomplete.

### 5.2 Coverage (`shared/procurement/coverage.ts`, inputs built by `server/procurement/coverage.ts`)

One cell per month from the as-of month over the horizon (default 24 → 25 cells). Layers, in
order:

1. **Stock on hand** (`inventoryT`): the latest count per entity and location dated on or before
   the as-of date, allocated to the nearest months up to each month's P50, the remainder carried
   forward. A recount replaces, never adds. The pure ladder drops counts dated after the as-of
   date, so a backtest or a past-dated mark never sees a future count.
2. **Fixed physical** (`fixedT`): a `fixed` contract in full; a `basis` or `tbf` contract for its
   fixed tonnes (sum of its fixations, capped at the quantity); an `index` contract 0.
3. **Basis-fixed** (`basisFixedT`): the quantity of every `fixed` or `basis` contract (owned stock
   does not count here).
4. **Derivatives** (`derivativeT`): `± lots × tonnes per lot × delta × the share linked to the
   month`, buy positive, sell negative; tonnes per lot come from the universe tonne factor
   (ZC 127.0, ZW/KE 136.08, ZM 90.72, SB 50.80). FX legs carry no tonnes: they add to
   `fxHedgedUsd` instead.
5. **Open**: what is left.

Counted book: contracts `approved`, `open`, `shipped`, plus `delivered` only while the line has no
stock count known at the as-of date (once any count exists, even of zero tonnes, stock is the
truth for arrived grain and delivered contracts would double count it); hedges `approved` and
`open`.

Measures per cell, each as a % of the P50 requirement: `volumeSecured = inventory + contracts`,
`priceProtected = inventory + fixed + max(0, derivatives)`, `basisFixed`, `derivative`, and
`fxCovered = fxHedgedUsd ÷ openUsdExposure` where
`openUsdExposure = (contract tonnes − peso-fixed tonnes + max(0, P50 − volumeSecured)) ×
reference USD/t`. Peso-fixed tonnes are PHP-priced contracts or contracts with a locked FX rate;
an AUD contract stays in the USD exposure until the resolver converts it. The reference USD/t of
a month is the budget row known at the as-of, else the landed cost at the line's budget origin off
the strip at spot (only when its chain is complete), else null, and then `openUsdExposure` is
null, never 0.

The corridor actually enforced: `p10CapPct = P10 ÷ P50`, `effectiveMax = min(band.max,
p10CapPct)`, `effectiveMin = min(band.min, effectiveMax)`. The P10 cap is the hard rule
("price-protected cover may never exceed the low-case volume"); a demand collapse can therefore
never leave the desk with a minimum above its maximum. Status precedence, frozen:
`no_requirement` (no P50 or no cap) > `no_band` > `capped` (the cap sits below the band minimum,
so the floor was lowered) > `below_min` > `above_max` > `in_band`; `below_min` and `above_max` are
judged against the effective corridor, never the raw band. Breaches recorded per cell: `p10_cap`
(price-protected above the cap), `hedge_ceiling` (derivative % above the line's ceiling: 20 %
disclosed for wheat and soybean meal, a 25 % proposal for corn), `above_max`, `below_min`.

Summary: next-3-month and next-12-month price-protected %, next-12-month volume-secured %,
derivative share of the next 12 months, `daysOfCover = total stock ÷ (next-3-month P50 ÷ (3 ×
30.4375))`, and the count of cells with any breach.

Pool view: the feed-energy pool in corn-equivalent tonnes = corn 1 : 1 plus feed wheat × the
species-weighted metabolisable-energy ratio (poultry 0.948, swine 0.974; the species mix is a
modeled constant); "covered" is the ladder's price-protected tonnes. The switch rule prefers wheat
when `landed wheat ÷ landed corn < ME ratio − hurdle` (0.948 − 0.015 = 0.933 for poultry), and
only when both prices are finite and positive.

### 5.3 Exposure and mark-to-market: the sign register (`server/procurement/exposure.ts`)

| Figure | Where | Sign |
|---|---|---|
| `hedgeMtmUsd`, `contractMtmUsd`, `realisedYtdUsd` | `ExposureView` | P&L, gain positive: a long future gains when the mark rises; a fixed purchase gains when the market rises, `(current landed − fixed landed) × tonnes`. |
| `MtmRow.*Php`, `netPhp`, `varianceSplit` | `shared/procurement-views.ts` (Book page) | Cost above budget positive (adverse); the hedge figures are the P&L above with the sign flipped, so `netPhp` is additive. |
| PPV and its bridge legs | overview, committee report | Cost above budget positive (adverse). |
| `DecisionOutcome.vs*` | decisions | `realised − benchmark`, adverse positive; null when the benchmark was never set. |
| `cfar95Php` | risk | `P95 − expected cost` (no floor is applied). |
| `quarterlyMtmSwing95Php` | risk (earnings-at-risk) | 95th percentile of the absolute three-month MTM change, two-sided, ≥ 0. |

How the legs are marked: futures and swaps at `(mark − price) × point value × lots × side`;
options on the premium basis — the Black-76 value at the contract month's settle less the premium
when the stored delta source is `black76` (σ = the policy's vol multiplier × the module's default
annual vol of the line's factor; T = months to the contract month ÷ 12; r = 0.04, an assumption,
no curve is loaded; no implied vols exist), else the linear approximation `(mark − price) × delta`,
labelled approximate; FX forwards and NDFs at `(spot − contracted rate) × notional × side`; an FX
option at `(spot − reference rate) × notional × delta × side`. A line's figure is null, with the
note naming the fix, whenever any counted leg cannot be priced: a partial sum would read as the
book's MTM. The fiscal year is the calendar year of the as-of (budgets are keyed FY-01…FY-12);
realised P&L counts the hedges closed or expired in it, an expired commodity option without a
close price being worth 0.

Margin stress (`server/procurement/risk.ts marginStress`): margined lots per root = `|net
futures| + written option lots` (a bought option pays its premium and carries no margin; no SPAN
offsets) × the policy's modeled initial margin, plus a five-day 99 % adverse move
`σ_daily × 2.33 × √5` on the delta-weighted net notional. FX forwards and swaps are OTC and
excluded, named in the note; hedge-accounted legs are included, because the exchange calls margin
regardless of accounting.

### 5.4 Purchase-price variance: attribution order

PPV counts the contracts delivered in the fiscal year up to the as-of month, each at its own
price, origin and legs (COGS view, like the budget) against the budget row known at the as-of.
The split is sequential in the frozen order **price → basis → freight → fx → volume** over
`(price + basis + freight) × fx × budget tonnes`: each effect is the change when that one factor
moves from budget to actual with the earlier factors already moved; the volume effect is the
tonnes difference at the actual per-tonne cost. The effects telescope to the total exactly; what
the realised landed total holds beyond the four factors (duty, VAT, port charges) is a residual
booked to `volume`. Unobservable actual factors are booked at budget (the freight inside a CFR or
CIF price, the basis inside a fixed price, both for a domestic purchase, the FX of a peso-priced
contract), so their effect is 0 and the difference lands in `price`. A budget row without
components (written by `PUT /budgets`) is one all-in figure: the split then compares the actual's
effective landed USD/t with `budgetUsdT` in `price`, basis and freight 0, and books the FX move on
that all-in cost to `fx`; the note says so.

### 5.5 Cost-at-risk and earnings-at-risk (`server/procurement/risk.ts`)

Method. Eight factors in a fixed order: `corn`, `wheat`, `soymeal`, `sugar`, `barley`, `basis`,
`usdphp`, `audphp`. Default annual lognormal vols 0.25 / 0.28 / 0.28 / 0.30 / 0.18 / 0.08 /
0.07 / 0.09 (analyst priors) and a default correlation matrix; `estimateFactors` replaces them
with sample vols and correlations from the stored monthly series where ≥ 24 complete months exist
(the Yahoo front first, then the Databento continuous front, the IMF barley cash series, `PHP=X`
and `AUDPHP=X`), shrunk toward the defaults (λ = 0.5 below 60 observations, 0.25 beyond) and made
positive definite; the basis factor has no series and keeps its prior. Each factor is a monthly
random walk of log changes centred on the reference curve (`E[P_m] = reference USD/t of the
month`; the shock h months ahead has σ√(h/12), the as-of month none), correlated by Cholesky at
every step. Basis is additive and proportional to its level; FX multiplies the USD-priced open
tonnes whose FX leg is not locked. Covered tonnes carry no price shock: they cost their locked
peso price on every path, or `coveredUsdT × simulated FX` when their FX leg is still open. The
mark job does not name the fixed legs, so the whole landed reference moves with the price
(conservative, said in the group totals). 10,000 paths by default (100 to 50,000), seed 20261108,
horizon 12 months (at most 24), no `Math.random` anywhere: the same seed gives the same figures.

Outputs: expected cost, P05, P50, P95, `cfar95 = P95 − expected` and its share of the expected
cost; `budgetAtRisk` = the share of paths whose horizon cost exceeds the budget (the mark's budget
is `Σ budget PHP/t × P50` over the 13 cells of the 12-month horizon from the rows known at the
as-of, and null when any month lacks one — a partial budget against a full cost would inflate it);
per-line contributions from the same paths (their CFaR95s do not add up to the group's:
diversification); five sensitivities re-run on the same draws — vols × 1.5, factors independent,
FX +10 %, FX −10 %, no cover — so each differs from the base run by that one change.

Earnings-at-risk: the 95th percentile of the absolute MTM change over three months of the approved
and open hedges that are not hedge-accounted (the P&L number the CFO asks about, because nothing is
designated under PFRS 9), anchored at today's marks per root (a root without one falls back to its
trade price, named in the note), from the same paths.

Limits, stated on every result: lognormal with the curve as drift, no jumps and no mean reversion
(a 2012 drought or a 2022 Black Sea move is outside the model); option values on a realised-vol
proxy, no listed implied vols, a flat 4 % rate; margins from a modeled initial-margin table;
correlations from short Yahoo histories shrunk toward priors; the basis factor never estimated;
earnings-at-risk covers the derivative book's MTM, not reported P&L; group FX netting against
treasury's book is labelled, not modeled. A line-month without a reference price is left out and
listed in `missing`, never priced at 0; a book with nothing priced is an explicit empty state.

### 5.6 Decision benchmarks (`server/procurement/decisions.ts`)

A decision (recommendation, override or committee view) for a target month is recorded with three
benchmarks **pre-registered at record time**, all landed costs of the line's budget route at the
decision's business unit, COGS view:

- `ratablePhpT`: the mean over every month from the as-of month to the target month inclusive,
  each at its forward USD/PHP — what a 1/n-per-month programme priced off the curve would pay.
  Set only when every month prices; a mean over the months that happened to price would be a
  different benchmark from the one registered.
- `budgetLockPhpT`: the newest budget row of the target month set on or before the as-of (built at
  the line's default buyer; a decision at a unit whose VAT credit differs is told so).
- `futuresCurvePhpT`: the target month's landed cost at the as-of; the same resolution supplies
  `referencePhpT` (COGS) and `referenceUsdT` (cash).

A benchmark whose price chain is incomplete is null with the fix named in
`signals.benchmarkSources.notes`, never 0 and never a legs-only figure. Scoring happens at the
last day of the target month with that day's spot FX, and only once the price observation and the
spot FX were both observed inside the target month (a store that stopped at the record date would
otherwise score a beat on a self-quote); `vs* = realised − benchmark`. The backtest reports the
share of scored decisions that beat the ratable benchmark with a 95 % interval from a seeded
moving-block bootstrap (block 3, 1,000 draws, seed 7; null below three values), the worst
target-month year, and reads "track record building" below 24 scored decisions; nothing is
backdated.

### 5.7 Alerts (`server/procurement/alerts.ts`)

One pass over the current ladders, the book, the latest group mark, the prices and the policy
events; rows are keyed `<kind>:<line>:<month>` (or the id of the thing the row is about), one open
row per key, refreshed while the condition holds and resolved when it clears. The cell alerts
repeat the ladder's verdicts, never re-judge them, and every top-up target they name is the
**effective** minimum.

| Kind | Severity | Fires when |
|---|---|---|
| `coverage_capped` | info | The P10 cap sits below the band minimum (the corridor was lowered). |
| `coverage_below_min` | breach | Price-protected cover under the effective minimum; the shortfall in tonnes. |
| `coverage_above_max` | watch | Price-protected cover over the effective maximum. |
| `p10_cap_breach` | breach | Price-protected cover above the low-case volume (never overridable). |
| `hedge_ceiling` | breach | Derivative cover above the line's hedge ceiling. |
| `time_trigger` | watch | A cell of the M0-2 bucket (the as-of month and the two after it) under its effective floor, within `timeTriggerBizDays` business days (Mon–Fri, no holiday calendar) of the end of the as-of month. |
| `origin_concentration` | watch | One origin above `originMaxShare` of the approved and open tonnes of the next 12 months. |
| `budget_at_risk` | breach | The latest group mark's probability of exceeding budget above `budgetAtRiskMax`. |
| `fx_doc_threshold` | watch | An FX leg at or above the BSP documentation threshold without its documents. |
| `policy_event` | info | A policy event inside its alert window. |
| `data_stale` | watch | The settles a root's ladders price off, or the FX tick, are older than the staleness limit; the fix names what refreshes that root. |
| `value_trigger_buy`, `value_trigger_restrict` | watch | Raised by the strategy run, not by this pass (Stage 9, `server/procurement/strategy/service.ts`): a line's scored value at or below `valuePctBuy` (buy) or at or above `valuePctRestrict` (restrict), from the line's latest run only; the other open row of the two kinds for the line is resolved. Malt's cash proxy and an SRA-regulated line never raise one. |

### 5.8 The mark (`server/procurement/jobs.ts`, job `procurement.mark`)

One pass, in this order: the ladders of every line → the exposure view on those ladders → one
group simulation (open tonnes = `max(0, P50 − price-protected)`, covered tonnes = price-protected,
at the reference USD/t the ladder sized its FX exposure with, the policy's default basis at the
budget origin, the FX lock derived from the contracts) → one `proc_marks` row per line and one
`proc_marks_group` row, written in one transaction → scoring of the due decisions → the alerts
pass. It never touches a forecast table. Without a USD/PHP rate the line marks are still written
with `risk` null and the group row is skipped; the group totals never hold a partial sum.
`job_run_id` is the job registry's run id, null for a direct call.

## 6. Modeled versus sourced

Every figure that is estimated carries `modeled: true` (or a tier below A) and shows the Modeled
chip; the client can replace it. What is which, as of Stage 5:

| Figure | Status | Source or basis |
|---|---|---|
| Tariff rates (EO 62 schedule and its 2029 reversion, AANZFTA, ATIGA) | Sourced, confidence high/medium | USDA GAIN annuals, the EO 62 schedule, the Tariff Commission schedules; the corn ATIGA sensitive-list rate is `low` and unverified, the molasses MFN row `low`, the sugar MFN rate after 2028 not sourced. |
| Freight to Batangas/Bataan/Manila | Modeled, confidence low | Gulf–Japan and PNW–Japan proxies × distance factor + premium (bunker beta 0.05); fixed estimates for BR, AR, MM, VN, AU, EU malt, TH sugar; replace with CFR Manila quotes. |
| Landed parameters (wharfage, port dues, brokerage, shrink, inland, finance, demurrage) | Modeled | PPA tariff pages plus research estimates; handling, discharge rate and demurrage per day are required inputs (empty state until entered). |
| USD/PHP spot | Sourced | BSP when ingested; Yahoo `PHP=X` is indicative; ECB cross; the dated snapshot last (63.143 on 2026-11-06 in the demo). |
| USD/PHP forwards and the 63.65 budget rate | Indicative / Modeled | FXEmpire mids dated 2026-11-06 (1M–12M and 24M); the budget rate is their 1M–12M mean. |
| FOB basis over the future per origin | Modeled | Research estimates (`ProcPolicy.defaultBasis`) until the client's CFR quotes. |
| Domestic corn discount (−800 PHP/t), refining premium (10,000 PHP/t) | Modeled | Research estimates on the PSA farmgate and SRA millsite series. |
| Requirements and consumption models | Modeled (tier = weakest input) | Public anchors (GAIN tables, excise-implied beer volumes, BOI base); tier A/B/C per coefficient; `plan` and `actual` rows replace them. |
| Scale priors and horizon bands | Modeled | Annual low/high per line; ±5/20/30 % bands, editable per line. |
| Policy bands, hard rules, hedge ceilings | Proposal | Bands synthesised from ADM, Inghams, TVE and practitioner guidance; the 20 % ceiling for wheat and soybean meal is disclosed (prospectus, includes physical forwards), corn's 25 % is a proposal. |
| Delegation of authority | Illustrative | ₱320 M / ₱1.6 B, see `GOVERNANCE.md`. |
| Initial margins | Modeled | Approximate CME/ICE maintenance margins dated 2026-11-08. |
| Option marks | Modeled | Black-76 on a realised-vol proxy at a flat 4 %; no implied vols. |
| Risk factors | Default priors, estimated where ≥ 24 months of history exist | Vols and correlations shrunk toward the priors; the basis factor always a prior. |
| Price snapshots | Observed, dated | Listed-month settles and the FX tick on their date, labelled `snapshot:<source>`; never invented, never written into the market-data tables. |
| Policy events | Sourced | GAIN, the Official Gazette, PNA, the BSP circular, the USDA OCE schedule. |
| Species mix of the feed-energy pool | Modeled constant | Until the client supplies the poultry/swine split. |
