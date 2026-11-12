# Commodity Procurement — concepts (Stage 11)

The ideas a CFO or a buyer needs to read the module. Each section says the idea in plain words, then
the rule the engine applies, with its parameters. The app carries the same terms in its glossary,
`shared/glossary.ts` (34 procurement entries): each page lists its own under "Terms on this page", and
the assistant reads them. This page and the glossary must say the same thing; each section names its
glossary entries, and section 15 maps every entry to the page that covers it. The code wins over both.

Demo figures quoted here are stored rows of `data/demo.db`, read on 2026-11-12 at 20:35 UTC, with the
date of the row where it has one. A figure computed on read (the as-of moves every day) is not quoted, and
a count the demo walk-through changes is given as seeded.

## 1. Requirements: P10, P50, P90 and where they come from

**In plain words.** A requirement is how many tonnes of an input a business unit needs in a month. Nobody
knows it exactly, so the module carries three figures: **P50**, the central case; **P10**, a low case;
**P90**, a high case. Purchases are sized on P50; the cap on price protection is set on P10 (section 4).

**The rule.**

- One row per business unit, line, month, scenario and source (`proc_requirements`); the table enforces
  `p10 ≤ p50 ≤ p90`.
- Three sources, strongest first: `actual` (observed offtake), `plan` (the client's plan volume, or an
  override of a modeled figure), `modeled` (built from public anchors). For each business unit and month
  the strongest stored source wins.
- Summed over business units, a month carries the **weakest** source in the sum, so a figure that is
  partly modeled never reads Actual.
- A modeled P50 = the driver's annual tonnes × the product of the coefficients × (1 − loss) × the month's
  share of the seasonal profile.
- P10 and P90 come from the horizon band around P50 (`DEFAULT_HORIZON_BAND`, editable per line): ±5 % for
  the as-of month and the next, widening linearly to ±20 % at 12 months and ±30 % at 24. For example, a
  modeled P50 of 100,000 t twelve months out has a P10 of 80,000 t and a P90 of 120,000 t. A plan
  volume entered without its own P10 and P90 takes the same band.
- The scale prior (the range of the client's annual scale) travels with the derivation and never widens
  the band: it measures what we do not know about the client's size, not demand uncertainty.
- The national share check divides the line's 12-month P50 by the country's balance (USDA PSD; World
  Bank WITS for malt); outside 10–25 % the line reads "Check scale".
- A demand forecast is scored only against actual offtake the business records, so the Requirements
  scorecard reads "Track record building" until 8 quarters are scored.

**Demo.** Every requirement row of the demo database is modeled except the seed's two plan rows: corn
for July 2027 at B-MEG (67,500 t) and Magnolia (22,500 t).

Glossary: `p10-cap`, `modeled-figure`, `national-share`, `track-record`. Code: `shared/procurement.ts`
(`requirementBand`, `horizonBandPct`), `server/procurement/requirements.ts`. More: `DATA_MODEL.md` §3.

## 2. The coverage ladder and the policy corridor

**In plain words.** For each delivery month the ladder stacks what already covers that month's P50 —
grain in stock, contracts, hedges — against the policy's corridor: the least, the target and the most the
policy wants covered at that distance. Near months should be almost fully covered; far months only in
part, because demand and prices are less certain there.

**The rule.**

- One cell per month from the as-of month to 24 months ahead (25 cells). The Overview, the Strategy page
  and the committee report read the first 12.
- Layers, in order: stock on hand (the latest count dated on or before the as-of, allocated to the
  nearest months), fixed physical, basis-fixed, derivatives at delta, then what is left open.
- Counted: contracts approved, open or shipped (delivered ones only while the line has no stock count)
  and hedges approved or open. A contract or hedge still awaiting approval is not counted.
- The corridor per horizon bucket, as a share of P50, for a line priced off a listed future
  (`DEFAULT_POLICY.ladder`, a proposal to calibrate with the client's treasury):

| Months ahead | Min | Target | Max | Named approver |
|---|---|---|---|---|
| 0–2 | 90 % | 100 % | 105 % | Desk |
| 3–4 | 70 % | 85 % | 100 % | Desk |
| 5–6 | 50 % | 65 % | 85 % | Head of Procurement |
| 7–9 | 30 % | 45 % | 70 % | Head of Procurement |
| 10–12 | 15 % | 30 % | 55 % | CFO |
| 13–18 | 0 % | 15 % | 40 % | Risk Committee |
| 19–24 | 0 % | 0 % | 25 %, calls and collars only | Risk Committee |

- Feed wheat has lower bands (it is the swing grain of the feed-energy pool with corn); malt follows the
  crop-year contracting ladder; SRA-regulated sugar and molasses carry 0–100 % with a 0 % target,
  physical only; ethanol, with no reference price, carries volume cover only. A band's named approver is
  information: an approval is routed by its peso notional (section 11).
- The corridor actually enforced is the **effective** one: effective max = min(band max, P10 ÷ P50);
  effective min = min(band min, effective max).
- Status, in this order: No requirement, No band, Capped at P10, Below min, Above max, In band. Below min
  and Above max are judged against the effective corridor, never the raw band.
- Breaches recorded per cell: the P10 cap (section 4), the hedge ceiling (the derivative share above the
  line's ceiling: 20 % disclosed for wheat and soybean meal, 25 % proposed for corn), above max, below min.
  Each raises an alert. A cell of the first three months still under its floor within 10 business days
  of the end of the as-of month raises a time trigger.

Glossary: `coverage-ladder`, `hedge-ceiling`. Code: `shared/procurement/coverage.ts` (`coverageLadder`,
`effectiveCorridor`, `cellStatus`), `server/procurement/coverage.ts`. More: `DATA_MODEL.md` §5.2,
`STRATEGY.md` §4.

## 3. Price-protected, volume-secured, basis-fixed

**In plain words.** Three questions about the same tonnes. **Volume secured**: is the grain ours, in
stock or under contract? **Price-protected**: is its cost locked, so the market no longer moves it?
**Basis-fixed**: is the premium over the futures price agreed? A basis contract secures the volume and
fixes the basis, but its cost still moves with the futures until they are fixed.

**The rule** (tonnes per cell, shown as a share of the month's P50):

- volume secured = stock + every counted contract;
- price-protected = stock + fixed tonnes + max(0, derivative tonnes). Fixed tonnes are a fixed-price
  contract in full, a basis or to-be-fixed contract through its fixations (capped at its quantity), and
  nothing of an index contract;
- basis-fixed = the quantity of every fixed-price or basis contract (stock does not count);
- derivative tonnes = ± lots × tonnes per lot × delta × the share linked to the month, buys positive,
  sells negative, so a call at delta 0.4 protects 40 % of its tonnes and sold legs never take the total
  below the physical layers. Tonnes per lot: ZC 127.01, ZW and KE 136.08, ZM 90.72, SB 50.80. FX hedges
  add no tonnes: they cover the open USD exposure instead.
- The Overview's "3 m · 12 m" figures are the price-protected tonnes of the first 3 and 12 months over
  their P50.
- Before sizing, the strategy engine nets out tonnes the ladder does not see yet — contracts and options
  awaiting approval, approved basis contracts whose futures are not fixed — so the same tonnes are never
  proposed twice.

Glossary: `price-protected`, `basis-procurement`. Code: `shared/procurement/coverage.ts`. More:
`DATA_MODEL.md` §5.2.

## 4. The P10 cap

**In plain words.** Demand may come in at the low case. Price protection above the low case is a
position the business may not need: a speculative hedge if volumes fall short. So the policy never
protects more than the P10 volume. It is the one hard rule the policy editor cannot change (the three
BSP rules on FX hedges are fixed too).

**The rule.**

- Hard rule `capAtP10` (`DEFAULT_POLICY.hardRules`, not editable): price-protected tonnes ≤ P10 tonnes.
- As a share of P50 the cap is P10 ÷ P50: for a modeled month 95 % in the as-of month and the next, 80 % at
  12 months and 70 % at 24.
- It lowers the corridor: effective max = min(band max, cap). For a modeled line the cap is 95 % in the
  as-of month and the next and about 93.6 % two months out, all under the 0–2 band's maximum of 105 %, so
  there the corridor tops out at the cap. When the cap falls below the band minimum, the floor drops to it
  and the month reads **Capped at P10**.
- A breach raises the `p10_cap_breach` alert, the strategy engine clips every proposal at the cap (a call
  is judged on the cover its delta adds), and an approval that would create or worsen a breach goes to the
  Risk Committee whatever its size.

Glossary: `p10-cap`. Code: `shared/procurement/coverage.ts` (`effectiveCorridor`),
`server/procurement/strategy/policy.ts` (the `p10cap` clip), `server/procurement/governance.ts`
(`policyBreach`). More: `GOVERNANCE.md` §7.

## 5. Landed cost and its legs

**In plain words.** What one tonne costs delivered to the mill, in pesos: the price paid to the seller,
plus everything between the port of loading and the mill gate. The module builds it step by step, so a
reader sees where the money goes and which steps are estimates.

**The rule** (import route; every step is pesos per tonne and the steps add up to the total exactly):

1. **Contract price**, FOB, CFR or CIF. A futures line's FOB price = the settle in USD/t + the FOB basis
   over the future; an AUD price crosses through pesos.
2. **Ocean freight** (FOB only): a proxy route × a distance factor + a parcel premium, never below the
   proxy.
3. **Marine insurance**.
4. **FX to pesos**: records the USD/PHP rate and its kind (spot, forward, budget or locked).
5. **Duty**: the line's tariff row for its quota bucket and clearing date, at the lowest rate of a regime
   the origin qualifies for (a tie goes to MFN). Corn and sugar are priced in-quota unless a quote asks
   for out-quota.
6. **SRA fee, wharfage, handling, port dues, brokerage**.
7. **Import VAT**: 12 % of the customs value + duty + the charges paid before release, unless the line is
   exempt (corn, wheat, soybean meal and molasses by default).
8. **Shrink, demurrage (expected), inland to the mill, finance.**

- Two totals: the **cash view** (VAT included) and the **cost of goods** (VAT removed where the business
  unit can credit it).
- A domestic purchase (origin PH): the farmgate or millsite price + a premium or discount, VAT unless
  exempt, and trucking.
- A chain missing its price or its freight is a legs-only figure: shown with what is missing, never as a
  landed cost, and never used for a budget.
- Modeled legs say so: proxy freight, the FOB basis per origin, most port and finance parameters, the
  domestic corn discount (−800 PHP/t), the refining premium (10,000 PHP/t) and the budget FX rate.
- The Overview's landed cost is priced at the line's budget origin, for the month after the as-of, at
  spot, cost of goods. On the Strategy page the steps are priced at the budget USD/PHP rate where one is stored, and an
  **FX vs budget** step adds the difference at the rate picked: spot, forward, budget or the contracts'
  locked rate.

Glossary: `landed-cost`, `mav-quota`, `sra-millsite`, `basis-procurement`. Code:
`shared/procurement/landedCost.ts`, `server/procurement/landedCost.ts`. More: `DATA_MODEL.md` §5.1.

## 6. Purchase-price variance (PPV)

**In plain words.** How much more, or less, the grain delivered so far this year cost than the budget
assumed for it. Positive means over budget.

**The rule.**

- Scope: the contracts delivered in the fiscal year (the calendar year of the as-of) up to the as-of
  month, each at its own price, origin and cost legs, cost-of-goods view, against the budget row known
  at the as-of.
- Sign: a cost above budget is positive (adverse); negative is favourable.
- The split runs in a fixed order — **price → basis → freight → FX → volume** — each factor moving from
  its budget value to the actual one with the earlier ones already moved, so the effects add up to the
  total exactly. Duty, VAT and port charges are not factors: what they explain lands in volume. A factor
  that cannot be observed (the freight inside a CFR price, the basis inside a fixed price) stays at
  budget, so its difference shows in price.
- The group PPV is withheld when a line with deliveries this fiscal year cannot be priced.
- The committee report's bridge is this split summed over the priced lines. Without a delivered contract
  it reads "No contract delivered in FY*year* up to *month* — the PPV bridge starts with the first
  delivery".
- The Book's variance split applies the same order to the open book (budget against today's landed
  cost). It is not the year-to-date PPV.

**Demo.** No demo contract is delivered (statuses approved, open, shipped and submitted only), so the PPV
is blank on the demo database.

Glossary: `ppv`. Code: `server/procurement/exposure.ts` (`ppvAttribution`). More: `DATA_MODEL.md` §5.4.

## 7. Cost at risk (CFaR95) and earnings at risk

**In plain words.** Cost at risk answers: in a bad year, one in twenty, how much more than expected could
the next twelve months of purchases cost? Earnings at risk answers another question: how far could the
hedges' mark-to-market swing in a quarter? That swing goes through profit and loss, because no hedge is
designated for hedge accounting.

**The rule.**

- A seeded Monte Carlo: eight factors (corn, wheat, soybean meal, sugar, barley, the FOB basis, USD/PHP,
  AUD/PHP), correlated monthly lognormal moves centred on each month's reference cost (its budget, else
  the landed futures strip); 10,000 paths by default (100 to 50,000), seed 20261108, a 12-month horizon
  (at most 24). The same seed always gives the same figures.
- Covered (price-protected) tonnes carry no price shock. The daily mark still moves them with the peso
  when the month's FX leg is open: any derivative cover in the month, or a foreign-currency contract
  without a locked rate. Open tonnes move with the market and the peso.
- **CFaR95** = the 95th-percentile cost − the expected cost, in pesos (no floor is applied).
- **P(cost > budget)** = the share of paths above the budget. It is not computed while any month of the
  horizon lacks a budget row: a partial budget against a full cost would overstate it.
- The lines' CFaR95s do not add up to the group's (diversification).
- **Earnings at risk** = the 95th percentile of the absolute three-month change in the mark-to-market of
  the approved and open hedges that are not hedge-accounted, from the same paths.
- The daily mark (`procurement.mark`) stores the group result (`proc_marks_group`); the Overview and the
  committee report read the latest mark on or before the as-of. On the Strategy page the engine runs
  twice on the same paths — the book as it stands, then with the recommended tonnes covered — so the
  difference is the risk the proposals remove.
- Limits: lognormal moves without jumps or mean reversion, volatilities from short histories shrunk
  toward priors, a basis factor never estimated. A drought or a war shock lies outside it.

**Demo.** The group mark of 2026-11-11 (10,000 paths, seed 20261108, 12 months) holds a CFaR95 of
₱12.1 B and earnings at risk of ₱130.1 M. P(cost > budget) is blank: the demo budgets cover corn, feed
wheat, milling wheat and soybean meal, not malt, sugar or molasses.

Glossary: `cfar`. Code: `server/procurement/risk.ts` (`simulateCost`), `server/procurement/jobs.ts`.
More: `DATA_MODEL.md` §5.5 and §5.8, `STRATEGY.md` §6.

## 8. The futures benchmark and the promotion gate

**In plain words.** The futures market already prices what traders expect. A forecasting model earns a
say only if it beats simply reading the futures curve. The module keeps score horizon by horizon, and a
model may move a decision only where it has beaten the curve with evidence.

**The rule.**

- **The benchmark**: for delivery month M, the last close on or before the forecast origin of the
  contract that covers M. Its bands come from its own past errors at that horizon (with fewer than 24
  of them, the no-change forecast's errors stand in).
- **The backtest**: rolling monthly origins from the 96th month of history, horizons 1 to 12, every
  method scored on the same origins.
- **The gate**: a method passes at a horizon only when all three hold — its rRMSE against futures is below
  1; the Diebold–Mariano test with the Harvey–Leybourne–Newbold correction gives p < 0.10 against futures;
  at least 24 origins are scored. Chips: Validated, Not validated, Untested.
- The fan shows, at each horizon, the passing method with the lowest rRMSE, else the futures-implied
  path. **Futures wins** means no model has earned that horizon: a finding, not a fault.
- Only a passed horizon can tilt a recommendation. A failed gate reads "No forecast tilt" on its own line
  and never fails a recommendation.
- Below 24 scored origins a skill figure is withheld: "Track record building: *n* of 24 origins scored".
- Live forecasts: one vintage per line and month-end origin, stored once and never changed
  (`proc_forecast_live` refuses an update or a delete), and scored once its month has ended. A line
  without a calibrated backtest is not forecast unless `uncalibrated=yes` is passed.

**Demo.** In the backtests of 2026-11-11, corn's ensemble has an rRMSE against futures of 1.215 at 3
months (99 origins), 1.132 at 6 (96) and 1.082 at 12 (90). No model passes at any horizon for corn,
milling wheat or soybean meal, so the futures strip stands. Sugar has 95 months of ICE history, one
short of 96, so it has no scored origin yet.

Glossary: `futures-benchmark`, `promotion-gate`, `diebold-mariano`, `track-record` (and, for reading the
Scorecard, `crps`, `fva`, `hedgehog`, `mase`). Code: `shared/procurement/forecast.ts`
(`validationStatus`), `ml/procurement/benchmarks.py`. More: `FORECASTING.md` §7, §9, §10 and §13.

## 9. The decision backtest and ratable buying

**In plain words.** Buying **ratably** means buying the same share every month, with no attempt at timing.
It needs no forecast and no judgement, so it is the bar every buying rule must clear. The decision
backtest replays the history and asks two questions: would the module's rules have bought cheaper than
ratable, and could the difference be luck?

**The rule.**

- Five strategies buy the same modeled demand over the same history:

| Strategy | What it does |
|---|---|
| Ratable (buy evenly) | A twelfth of each delivery month in each of the twelve months before it. |
| Budget lock (fix at budget) | Each December fixes the next calendar year. |
| Policy ladder, time triggers | Tops up to the band target. |
| Policy ladder + signal tilt | The same ladder plus the engine's own recommendation each month, without the forecast tilt. |
| Perfect foresight (ceiling) | The cheapest point of the strip: a bound no rule can beat. |

- The measure is the saving against ratable in pesos per tonne, with a 95 % interval from a 12-month
  moving-block bootstrap (1,000 draws, a fixed seed).
- The chance test shifts the signals against the prices by every circular shift of at least 12 months:
  p = (1 + shifts at least as good) ÷ (1 + shifts).
- A line's backtest **passes** with an interval above zero and p < 0.10. That result is the validation chip
  of every card no promoted forecast tilts.
- Costs: $5 commission and one tick of bid/ask per lot, plus a $3/t physical premium (modeled).
- Scope: corn, milling wheat, feed wheat and soybean meal. Sugar, molasses, ethanol and malt have none
  (regulated, cash-only or without a futures-priced landed cost). Under 24 delivery months nothing is
  stored, and the reason is said.
- A recorded decision carries its own ratable benchmark, fixed when it is recorded: the mean landed cost
  of the months from the as-of to the target month, each priced off the curve at its forward FX.

**Demo.** The stored runs (June 2015 to November 2026) give the policy ladder with its signal tilt a
saving against ratable of −82 PHP/t for corn (95 % interval −225 to +17, p 0.91), −196 for milling wheat
(−400 to +11, p 0.93), −19 for feed wheat (−435 to +348, p 0.83) and +48 for soybean meal (−153 to +229,
p 0.83). No rule beats ratable with significance, so every card of these four lines reads Not validated:
the honest result, not a fault. Malt, sugar and molasses cards read Untested.

Glossary: `ratable`, `decision-backtest`, `validation-chip`. Code:
`server/procurement/strategy/backtest/engine.ts` and `server/procurement/strategy/backtest/strategies.ts`.
More: `STRATEGY.md` §9 and §13.

## 10. The recommendation and its clips

**In plain words.** For each line and each of the next twelve delivery months the engine gives one of
four answers — buy now, layer in, wait, or hold the minimum — and a size in tonnes. Each card shows the
evidence for and against, and every place where the policy cut the size.

**The rule.**

- Five signals each score −1 to +1 for buying now, with a weight:

| Signal | Weight | Score | Gated when |
|---|---|---|---|
| Value | 1 | +1 when the latest settle is at or below the 30th percentile of the 48 months before it in inflation-adjusted terms; −1 at or above the 80th | the settle is more than 10 days old, under 48 months of history, a proxy (malt) or a regulated line |
| Seasonal | 1 | +1 when a buy-before window is open or opens within 30 days; −1 inside a defer-until window | the instrument's walk-forward test did not pass |
| Forecast | 1 | the tilt of a model that passed the promotion gate at that horizon, −1 to +1 | no model passed there, or there is no forecast |
| Carry | 0.5 | +1 when the futures spread pays more than storing (build stock); −1 when storing costs more (buy deferred paper); 0 within 10 % of the physical carry or on a flat or trending curve | no pair of contracts to compare (malt, molasses, ethanol), no USD/PHP rate for the storage leg, or a regulated line |
| Positioning (COT) | 0.5 | +1 when managed money is crowded short (3-year percentile ≤ 0.2); −1 when crowded long (≥ 0.8) | no report published by the as-of, or no COT market or free price series (malt, molasses, ethanol) |

- S = Σ weight × score over the signals that are not gated. A gated signal is left out, never counted
  as 0.
- The action, in this order, with cover, target, min and max as shares of the month's P50:
  1. **Hold minimum** when cover is at or above max, or value is expensive and cover is at or above
     target;
  2. **Buy now** when S ≥ 1: up to the reachable max;
  3. **Wait** when S ≤ −1: only a top-up to the minimum, if below it;
  4. **Layer in** when below target: the gap, in tranches;
  5. otherwise **Wait**: covered to target.
- The instrument follows the lead: within two months a fixed-price physical purchase; further out a CFR
  basis contract with its futures fixed later, or fixed-price physical when carry says building stock
  pays.
- Tranches: one per parcel (corn 30,000 t, wheat 25,000 t, soybean meal 10,000 t, the other lines
  5,000 t), at most ten, a week apart.
- **The clips**, in this order, each recorded with its before, after and reason: max → P10 cap → min →
  authority (names the tier that must approve; never shrinks the size) → liquidity → margin (not
  judged: no margin facility is recorded) → value restrict → release blackout (a verified WASDE release
  due within 24 hours holds the tranches until the day after it).
- **Confidence**: high needs three supporting evidence chips, an allowed forecast tilt and a backtest
  saving whose interval is above zero; medium needs two supporting chips and a live weighted signal on the
  action's side; low otherwise. **Agreement** is the share of live signal weight on the action's side;
  the **counter-argument** is the strongest signal against.
- SRA-regulated sugar and molasses never act on a world price: every signal is gated and their cards
  follow the coverage gap.
- **Send to committee** (desk persona) turns a card into a draft contract or call option, submits it to
  the approval chain and records the decision with its benchmarks, in one transaction.
- The AI window check ("Is this window aligned?") is advisory: it never changes a card.

Glossary: `action-rule`, `value-percentile`, `carry-procurement`, `cot-crowding`, `validation-chip`,
`window-check`. Code: `server/procurement/strategy/recommend.ts`, `server/procurement/strategy/policy.ts`
(`CLIP_ORDER`), `shared/procurement/strategy.ts` (`SIGNAL_WEIGHTS`, `VALUE_TRIGGER`). More: `STRATEGY.md`
§2–§4, §8 and §14.

## 11. The governance ladder and maker-checker

**In plain words.** Who may approve a purchase or a hedge depends on its size in pesos and on its kind. The
buyer drafts and submits; a manager approves within a limit; larger items go up the chain. The person who
made a request can never approve it.

**The rule.**

- Five personas: Desk (buyer), Head of Procurement, Treasury, CFO, Risk Committee. The persona is a demo
  role the browser sends in the `X-Persona` header; nobody is authenticated, and the top bar says "Demo
  persona · not authenticated".
- Two delegation-of-authority ladders in pesos (illustrative, to calibrate with the client):

| Persona | Physical (contracts, budgets, supplier awards, policy exceptions) | Derivative and FX |
|---|---|---|
| Desk (buyer) | none | none |
| Head of Procurement | ₱320 M | none |
| Treasury | none | ₱320 M |
| CFO | ₱1.6 B | ₱1.6 B |
| Risk Committee | unlimited | unlimited |

- An approval goes to the lowest tier in its ladder's chain whose limit covers the notional (physical:
  Head of Procurement → CFO → Risk Committee; derivative: Treasury → CFO → Risk Committee).
- A **policy breach** — beyond the P10 cap, the band maximum or the hedge ceiling, an FX leg of US$1 M or
  more without its documents, a policy exception — goes to the Risk Committee whatever its size.
- Within limit means two things at once: the persona's limit covers the notional, and the persona ranks at
  or above the required tier.
- **Maker-checker**: approving or rejecting needs a persona other than the maker stored at submission
  ("Approver must differ from the maker").
- The desk executes physical purchases; Treasury executes derivative and FX legs; no one else executes.
- An approval is judged against the policy version it was submitted under.

**Demo.** DEMO-APR-0001, the approval of contract DEMO-CT-0011 (60,000 t of corn), is sized at
₱903.8 M (US$14.2 M): above the Head of Procurement's ₱320 M, within the CFO's ₱1.6 B, so the CFO must
approve. The seed leaves it submitted; `GOVERNANCE.md` §11 walks it through the chain.

Glossary: `persona-doa`, `maker-checker`, `hedge-ceiling`. Code: `shared/procurement.ts` (`TRANSITIONS`,
`DEFAULT_DOA`, `requiredTier`), `server/procurement/governance.ts`. More: `GOVERNANCE.md` §2–§7.

## 12. The audit chain

**In plain words.** Every governed change is written to a log that cannot be edited quietly. Each entry
carries a fingerprint of the one before it, so changing any past entry breaks every fingerprint after it.

**The rule.**

- Every governed write — a submission, an approval, an override, a policy change — appends rows to
  `proc_audit_log`: who acted (the persona), what changed (before and after), why and when.
- Each row's hash = SHA-256 of the previous row's hash, a `|`, and the canonical JSON of the row's ten
  fields.
- The database refuses any update or delete of an audit row: two triggers abort with "proc_audit_log is
  append-only".
- `GET /api/procurement/audit/verify` recomputes every hash from the first row; the Book shows **Chain
  verified** when every link matches.
- Tampering is detectable, not impossible: whoever holds the file could rewrite the whole chain, so a
  pilot exports it to write-once storage.
- Audit rows survive clearing the demo book.

Glossary: `audit-chain`. Code: `server/procurement/repo.ts` (`hashRow`, `verifyChain`), migration
`083_procurement_governance.sql`. More: `GOVERNANCE.md` §9.

## 13. Modeled, Client figure, Actual

**In plain words.** The group's own volumes are not public, so most requirement figures are estimates
built from public information. Every figure says which kind it is, and the client can replace an
estimate with its own number.

**The rule.**

- **Modeled**: built from public anchors. It opens a derivation: the formula, the inputs, the dated
  sources and a confidence tier — A disclosed or verified, B derived from disclosed anchors, C analyst
  estimate — set by the weakest input.
- **Client figure**: the client's number — a plan volume, or an override entered by the CFO or the Head of
  Procurement in the derivation drawer ("Use this as the client figure"). An override is stamped with the
  persona, audited and reversible ("Revert to modeled").
- **Actual**: an observed figure; it replaces both. A month with an actual refuses an override.
- A month resolves actual over plan over modeled; a sum carries the weakest source in it.
- Freight, the FOB basis, port charges, the budget FX rate and cost at risk are Modeled too.
- A figure the stores cannot support is left blank with its reason, never filled.

Glossary: `modeled-figure`. Code: `shared/procurement.ts` (`FIGURE_STATE_LABEL`, `figureState`,
`TIER_LABEL`), `server/procurement/requirements.ts` (`OVERRIDE_PERSONAS`). More: `DATA_MODEL.md` §3 and §6.

## 14. The demo book

**In plain words.** A fictional book — contracts, hedges, stock and approvals — seeded so the module can be
shown without the client's data. It is never a statement about the client's positions.

**The rule.**

- `DB_PATH=data/demo.db npm run proc:seed-demo` writes every row with `tag = 'DEMO'`. The seed refuses
  `gold.db` and an unset `DB_PATH`; there is no override.
- Prices come from stored history or a dated snapshot table (`proc_price_snapshots`, dated 2026-11-06):
  never invented, never written into the market-data tables.
- Marks, alerts and recommendations about a book that holds only DEMO rows are tagged DEMO too. The
  Overview, the Book and the committee report show the **Demo book** chip.
- `npm run proc:clear-demo` deletes by tag. The audit rows stay (append-only), and so do the AI window
  checks (the monthly AI cap sums them).
- A live row is never overwritten by a demo one: the seed refuses and names the clash.

**Demo.** As seeded, the demo book holds 21 contracts, 5 hedges, 6 stock counts, 7 suppliers and 6
approvals, all tagged DEMO.

Glossary: `demo-book`. Code: `server/procurement/seed-demo.ts`, `shared/procurement/demo-book.ts`,
`server/procurement/alerts.ts` (`bookTag`). More: `DATA_MODEL.md` §2, [README.md](README.md) §7.

## 15. The glossary, entry by entry

Every procurement entry of `shared/glossary.ts`, with the section of this page or the document that
covers it.

| Glossary id | Term in the app | Here | Also |
|---|---|---|---|
| `coverage-ladder` | Coverage ladder | §2 | `DATA_MODEL.md` §5.2 |
| `price-protected` | Price-protected cover | §3 | `DATA_MODEL.md` §5.2 |
| `p10-cap` | P10 cap | §1, §4 | `GOVERNANCE.md` §7 |
| `landed-cost` | Landed cost | §5 | `DATA_MODEL.md` §5.1 |
| `ppv` | Purchase-price variance (PPV) | §6 | `DATA_MODEL.md` §5.4 |
| `cfar` | Cost at risk (CFaR95) | §7 | `DATA_MODEL.md` §5.5 |
| `basis-procurement` | Basis and basis contracts | §3, §5 | `STRATEGY.md` §4 |
| `carry-procurement` | Carry signal | §10 | `STRATEGY.md` §2 |
| `value-percentile` | Value percentile | §10 | `STRATEGY.md` §2 |
| `action-rule` | Action rule and window score | §10 | `STRATEGY.md` §3 |
| `ratable` | Ratable buying | §9 | `STRATEGY.md` §9 |
| `decision-backtest` | Decision backtest | §9 | `STRATEGY.md` §9 |
| `validation-chip` | Validation chip | §9, §10 | `STRATEGY.md` §3 |
| `window-check` | AI window check | §10 | `STRATEGY.md` §14 |
| `me-switch` | Feed-energy pool and ME switch | — | `STRATEGY.md` §5, `DATA_MODEL.md` §5.2 |
| `futures-benchmark` | Futures benchmark | §8 | `FORECASTING.md` §7 |
| `promotion-gate` | Promotion gate | §8 | `FORECASTING.md` §7 |
| `diebold-mariano` | Diebold–Mariano test (HLN) | §8 | `FORECASTING.md` §6 |
| `fva` | Forecast value added (FVA) | — | `FORECASTING.md` §8 |
| `mase` | MASE | — | `FORECASTING.md` §6 |
| `crps` | CRPS and band coverage | — | `FORECASTING.md` §6 |
| `hedgehog` | Hedgehog chart | — | `FORECASTING.md` §12 |
| `track-record` | Track record building | §1, §8 | `FORECASTING.md` §7 |
| `wasde-stocks-to-use` | WASDE stocks-to-use | — | `FORECASTING.md` §12, `DATA_SOURCES.md` |
| `cot-crowding` | COT crowding | §10 | `STRATEGY.md` §2 |
| `mav-quota` | Corn and sugar quotas (MAV) | §5 | `DATA_MODEL.md` §5.1 |
| `sra-millsite` | SRA millsite price | §5, §10 | `DATA_MODEL.md` §5.1 |
| `national-share` | National share check | §1 | — |
| `hedge-ceiling` | Hedge ceiling | §2, §11 | `STRATEGY.md` §4 |
| `persona-doa` | Personas and approval limits | §11 | `GOVERNANCE.md` §2–§3 |
| `maker-checker` | Maker-checker | §11 | `GOVERNANCE.md` §5 |
| `audit-chain` | Audit chain | §12 | `GOVERNANCE.md` §9 |
| `modeled-figure` | Modeled, Client figure, Actual | §13 | `DATA_MODEL.md` §6 |
| `demo-book` | Demo book | §14 | `DATA_MODEL.md` §2 |

A term changed in one place is changed in the other in the same commit. The glossary's figures are read
from the shared constants (`DEFAULT_POLICY`, `DEFAULT_DOA`, `SIGNAL_WEIGHTS`, `MIN_SCORED_ORIGINS` …), so
they move with the code; this page states them as numbers and must be corrected by hand.
