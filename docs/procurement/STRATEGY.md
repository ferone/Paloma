# Commodity Procurement — strategy (Stage 9)

For every requirement line and each of the next twelve delivery months, the strategy engine answers one question: buy now,
layer in, wait, or hold at the minimum, and how much. It sizes the answer against the coverage policy, says which evidence
supports it and which contradicts it, clips it to the policy's hard rules, and states how much the same rules would have saved
against buying ratably over the history. One click sends a recommendation to the approval chain as a draft contract or option.

**The honest reading today.** On the first real histories (section 13) no forecast beats the futures curve at any horizon, and
no seasonal window passes its out-of-sample test. Both components are switched off, with their reasons on the screen. What
remains is value (where today's price sits in four years of real prices), carry (what the futures spread pays against the cost
of storing), managed-money positioning, and above all the coverage gap against the policy ladder. The engine is, today, mostly
a disciplined coverage ladder that leans on a few well-understood signals — and it says so on every card.

## 1. How it fits together

```
coverage ladder (book + requirements)    signals per line and month (server/procurement/strategy/*.ts)
        │                                 value · seasonal · forecast · carry · COT · coverage · substitution
        └────────────── recommend() ◄─────┘   (a PURE core: score, action, instrument, size, tranches, confidence)
                            │
                       policyClip()           max → P10 cap → min → authority → liquidity → margin → value → release blackout
                            │
        proc_strategy_runs / proc_recommendations (one run per line, insert-only)
                            │
   Strategy page · Overview next action (procurement:strategy artifact) · value-trigger alerts
                            │  Send to committee
   draft contract or option → governance.submit → recordDecision (benchmarks pre-registered) → the recommendation's link
```

The same `recommend()` core runs inside the decision backtest, month by month on point-in-time inputs (section 9), so the
strategy that is backtested is the strategy that is recommended.

## 2. Signals and weights

Each signal scores a component in −1…+1, or is gated with the reason. S = Σ weight × component over the components that are not
gated (|S| ≤ 4). The calendar total is S ÷ Σ weight over the same components (−1…+1); with every component gated it is empty,
never zero.

| Signal | Weight | +1 | −1 | Gated when |
|---|---|---|---|---|
| Value | 1 | the current settle at or below the 30th percentile of the last 48 months in real terms | at or above the 80th | the settle is more than 10 days old; under 48 months of history; a proxy (malt) or a regulated line |
| Seasonal | 1 | a buy-before window is open or opens within 30 days | a defer-until window is open | the instrument's walk-forward test did not pass |
| Forecast | 1 | the tilt of a model that beats the futures curve at that horizon (−1…+1) | | no model beats futures at the horizon ("futures wins at h5: …") or there is no forecast |
| Carry | 0.5 | the futures spread pays more than storing (build stock) | it pays less (buy deferred paper) | within 10 % of the physical carry, a flat or trending curve: scored 0 |
| COT | 0.5 | managed money crowded short (3-year percentile ≤ 0.2) | crowded long (≥ 0.8) | no report published by the as-of |

- **Value** ranks the latest settle of the contract covering the as-of month among the monthly means of the 48 complete months
  before it, all deflated with US CPI usable 50 days after its stamp. The thresholds are the versioned policy's
  (`hardRules.valuePctBuy` / `valuePctRestrict`, editable and audited). Malt has no futures: its value chip reads US feed barley
  (IMF via FRED) as a proxy and is shown, never scored.
- **Seasonal** reads the quant engine's windows for the contract and counts them only when the instrument's walk-forward test
  passed; the side of a window (buy before, defer until) comes from the window, never from the sign of its mean move.
- **Forecast** reads the promotion gate of the horizon cell, counting the horizon from the live forecast's origin month (the
  forecast's own definition: March 2027 from the October 2026 origin is h5). It never sizes anything off the fan's bands.
- **Carry**: physical carry per month = price × WACC ÷ 12 + storage + price × (shrink + insurance), with the policy's 9 %,
  ₱150/t, 0.2 % and 0.05 %, over the months the spread spans.

## 3. The action, the instrument, the size

In this order, with current, target, min and max as shares of the month's P50 requirement:

1. **Hold minimum** (`restrict`) when cover is at or above the band's max, or when value is expensive (≥ the restrict threshold)
   and cover is at or above target.
2. **Buy now** when S ≥ 1 and there is room to the band's reachable max: tonnes = the gap to max × P50.
3. **Wait** when S ≤ −1: tonnes = the top-up to the band minimum when cover is below it, else nothing.
4. **Layer** when there is a gap to target: tonnes = the gap to target × P50, in tranches.
5. Otherwise **wait** with no tonnes: covered to target.

A size below one tonne is nothing to execute: a buy or a layer that small becomes "covered to target", and the card says so.

The **instrument** follows the delivery lead (months from today): within two months a fixed-price physical purchase; further out
a CFR basis contract with futures fixed later, or a fixed-price purchase when carry says building stock pays. Each candidate must
be allowed by the month's band and feasible for the line (a basis contract or a call needs a futures-priced line: never the
SRA-regulated sugar lines or malt); a band that allows none of them gives a wait with no tonnes, said. From a lead of three
months, every buy, layer or wait top-up on a futures-priced line whose band allows a call or a collar compares three ways to
protect the price (section 7a): a futures lock, a call capped at budget and a zero-cost collar. The ladder counts an option at its
delta, so a call or a collar is sized at the tonnes divided by its (net) delta, in whole lots within the band's max (calls already
held for the month count at their full notional against that room), and the card shows both the option's tonnes and the cover
they add. An option card buys no grain: the physical tonnes are bought later on basis.
**Tranches**: one per parcel (corn 30,000 t, wheat 25,000 t, soybean meal 10,000 t, sugar, molasses, ethanol and malt 5,000 t), at
most ten, a week apart, starting on the day after a WASDE release when the as-of falls in its blackout.

**Regulated lines never act on a world price.** For SRA-regulated sugar and molasses, ICE No. 11 is a world reference only: all
five components (value, seasonal, forecast, carry, positioning) are shown as gated with that reason, no value alert is raised, and
the cards follow the coverage gap.

**Confidence** is high only when three or more chips support the action, a forecast tilt is allowed and the decision backtest's
saving has an interval above zero — which no card can meet while every forecast horizon fails. Medium needs two supporting chips
AND at least one live weighted signal pointing the same way (the coverage chip supports every layer by construction, so a layer
that every live signal leans against reads low). Low otherwise. The **agreement score** is the share of the live signal weight
pointing the action's way, and the **counter-argument** is the strongest contradicting signal, or, without one, what the engine
cannot see (a failed backtest, gated signals).

**Validation** is not the forecast's. When a model drives the tilt, it is that horizon's forecast gate; otherwise it is the
line's own decision backtest: passed when the model ladder's saving against ratable has a 95 % interval above zero and a
permutation p below 0.10, failed when the backtest exists without that, untested without one. A failed forecast gate reads "no
forecast tilt" on its own chip and never as a failed recommendation.

## 4. Policy clips and the ladder

The clips apply in this order, each recorded with its before, after and reason:

| Rule | What it does |
|---|---|
| max | never above the band's max |
| P10 cap | never price-protect more than the P10 requirement allows (`capAtP10`) |
| min | top up to the band minimum |
| authority | names the tier that must approve (the delegation of authority); never shrinks the tonnes |
| liquidity, margin | not judged: the margin-stress rule needs a margin facility size, and none is recorded |
| value restrict | never buy now above target when value is expensive |
| release blackout | tranches start after a verified WASDE release within 24 hours |

The default ladder (`DEFAULT_POLICY`, a proposal synthesised from ADM, Inghams, TVE and practitioner guidance, to calibrate with
the client's treasury) for lines with a listed future:

| Months ahead | Min | Target | Max | Approver |
|---|---|---|---|---|
| 0–2 | 90 % | 100 % | 105 % | desk |
| 3–4 | 70 % | 85 % | 100 % | desk |
| 5–6 | 50 % | 65 % | 85 % | head of procurement |
| 7–9 | 30 % | 45 % | 70 % | head of procurement |
| 10–12 | 15 % | 30 % | 55 % | CFO |
| 13–18 | 0 % | 15 % | 40 % | risk committee |
| 19–24 | 0 % | 0 % | 25 % (options and collars only) | risk committee |

Feed wheat has lower bands (it shares an energy pool with corn); contract lines (malt) follow the crop-year contracting rule;
SRA-regulated sugar and molasses carry a 0–100 % physical-only band. The hedge ceiling the SMC prospectus discloses for wheat and
soybean meal (up to 20 % of requirements, physical forwards included) is judged on a proposed call exactly as the approval chain
judges the drafted option: a call above it keeps its size, and the card names the risk committee as the approver, as governance
will.

**Tonnes the ladder does not see yet.** The ladder counts a contract only once it is approved, and a basis contract only through
its futures fixations. So before sizing, the engine nets out of each month two kinds of contracted tonnes, each with its own
chip: the line's contracts and options still awaiting approval ("Awaiting approval: 60,000 t (approval #12)"), and approved CFR
basis contracts whose futures are not fixed yet ("On basis, futures not fixed": fix their futures, do not buy the volume again).
A run the day after a submission never recommends the same tonnes twice.

## 5. Substitution and the feed LP

The corn / feed-wheat switch compares the landed price ratio with the metabolisable-energy ratio per species (poultry 0.948,
swine 0.974) less a 1.5 % hurdle, and shifts the energy pool's share with a logistic rule. The least-cost feed LP is descoped
for Stage 9 (the master plan's rung 3): it needs the client's formulation sheets, so the page shows the switch rule with its
break-even price and states that the LP was not run.

## 6. Cost at risk before and after

The cost-at-risk engine of the daily mark (`docs/procurement/DATA_MODEL.md`) runs twice on the same seed and paths: on the book as
it stands, and with the recommended tonnes added as covered in their months. It uses its own factor volatilities and the landed
reference curve as the mean path (each month's budget USD/t where one is known, else the landed cost off the futures strip);
nothing is sized off the forecast fan's bands, which are conservative after the 2020–21 rally (`FORECASTING.md` §13).

## 7. Capping at budget with a call (Black-76)

The call is struck at the futures price the budget assumed: the budget row's stored contract-price leg less the FOB basis that leg
included — never a price back-solved from the landed budget. Volatility = the realised volatility of the covering contract over
the policy's window (60 sessions) times the policy multiplier, falling back to the risk engine's factor volatilities and then
the defaults, each fallback named; the rate = the latest 13-week T-bill yield. The page shows the premium per tonne and in
total, the lots, the delta, and the zero-cost collar's put strike as information. No budget, no contract-price leg or no
readable basis: no overlay, and the card says why.

## 7a. Lock, call or collar (options program)

The three structures are priced on the same tonnes, σ, rate and option expiry (`shared/procurement/hedgeStructure.ts`):

| Structure | Premium now | Worst case | Best case |
|---|---|---|---|
| Lock (fix futures): a CFR basis contract, its futures fixed with the supplier | none | the forward | the forward |
| Call capped at budget | the call's premium | budget leg + premium | no floor: a fall is passed on |
| Zero-cost collar | about zero (the sold put is margined) | its cap | its floor (the put strike) |

The collar's cap is the budget leg or the forward + `options.collarCapPct` (5 %), whichever is higher; its put is the strike that
makes the pair cost nothing. Each structure also carries its expected and P90 cost under the outlook (the promoted forecast fan
where the tilt is allowed, else risk-neutral on the forward, where all three cost the same on average by construction) and its
cost if prices fall 1σ, stay flat or rise 1σ by expiry.

**The rule (value-driven, decided 2026-11-19):**
1. Value under the restrict percentile (80th), or unknown: **lock** — the price is not dear, so take the most predictable cost.
2. At or above it: a **call** when its premium is within `options.maxPremiumPct` (5 %) of the forward — the cap is bought and a
   fall is kept.
3. Else a **zero-cost collar** when the band allows one — the rise is capped for no premium, a fall is kept down to the floor.
4. Else **lock**.

Option cards are marked untested and never high confidence.

**In the decision backtest (Stage 7): `ladder_options`.**
- **What it replays:** ladder_model's tonnes, but a tranche the rule protects with an option is bought physical at the last cell, with the call or collar on the covering contract.
- **Option terms:** at the money (the backtest has no budget leg), priced with Black-76 on the live pricer's σ and r at that month-end. Premium is paid at the decision; the payoff is received at the last close.
- **Compared with:** ladder_model, month by month, with a block-bootstrap interval. Against ratable a fairly priced option saves nothing on average by construction, so that is not the test.
- **First run on the demo history (2015–2026; dear prices were mostly the 2020–22 run-up), split against a control.** The control is the same tranches locked on futures at the decision, physical bought at the same last cell.

  | Line | vs the ladder's locks | Deferring the physical (basis, freight, FX open) | The options themselves |
  |---|---|---|---|
  | Corn | −168 PHP/t | −143 | −25 (CI −73 … 5) |
  | Feed wheat | −32 | −21 | −11 (CI −46 … 15) |
  | Milling wheat | −228 | −198 | −30 (CI −117 … 36) |
  | Soybean meal | −81 | −93 | +12 (CI −38 … 70) |

  The options' own effect is small and significant on no line. Most of the gap is the deferral. It is one price history, mostly one episode.
- **Cards:** option cards stay untested; the rule is the policy's choice, and this evidence is shown beside it on the Evidence tab.

**Cost at risk (Stage 7)** prices every option at its payoff on each path (risk.ts): a call caps the month at strike + premium, a collar holds it between floor and cap.

## 8. From a recommendation to an approval

**Send to committee** (desk persona) runs one transaction:

1. refuse, before writing anything: a recommendation already linked (409); one from an older run than the line's latest, or whose
   delivery month has already passed (409, stale); one with nothing to submit — no instrument or under one tonne (422; a wait's
   top-up to the policy minimum is submitted); an SRA-regulated line, which is never bought through the world-price contract
   (422); and a draft that cannot be priced — no reference settle, even from the dated snapshots, or no USD/PHP rate (422);
2. create a draft contract (fixed price = the reference settle plus the FOB basis; or a CFR basis contract on the covering
   futures month) or a draft call option, with the defaults the recommendation does not carry (the first business unit that
   buys the line, the line's budget origin, the delivery month as the shipment window, US dollars);
3. submit it to the approval chain, which sizes the notional at today's price and FX and names the tier the delegation of
   authority requires;
4. record the decision with its benchmarks pre-registered (ratable, futures curve, budget lock) so it is scored later without
   hindsight;
5. link the recommendation to the approval and the decision — the only change a stored recommendation ever takes.

Any failure rolls all of it back; a second click is refused and creates nothing. Everything created carries the book's tag, so
clearing the demo book removes it whole. A card names the approver from the engine's own sizing — the month's budget, or without
one the landed cost at the budget origin, a delivered cost — at the governance FX rate. The approval chain sizes the drafted
contract or option price (FOB or CFR, without the duties and handling of a delivered cost) and judges any policy breach, so its
tier, which can be lower than the card's, is the authoritative one; once linked, the card shows the approval's tier and state.

## 9. The decision backtest

Five strategies buy the same modeled demand over the same history: ratable (a twelfth of each delivery month in each of the
twelve months before it), budget lock (each December fixes the next calendar year), the time ladder (top up to the band target at
month end), the model ladder (the time ladder plus the engine's own `recommend()` on what was known each month), and perfect
foresight (the cheapest point of the strip, a bound no strategy can beat).

- **Prices**: the futures strip at each month (bars on or before it only), the basis, freight and spot FX of the time, every other
  cost leg frozen at today's values. Only the saving against ratable is reported, so the frozen legs largely cancel; they are
  listed as modeled.
- **Period**: decisions start when four years of history exist for the value signal; a delivery month counts when its twelve
  decision months are priced and its demand is known, and the period is the longest run of such consecutive months. Too short a
  period stores no result and says why.
- **Point-in-time signals**, through the same pure cores the live run calls: value on the last settle of the month, ranked
  among the 48 months before it with CPI as published; seasonal from the walk-forward fold of the time (counting only when the
  walk-forward on the seasons before it passed); carry from the covering contract against the next one (the trend filter of the
  live reading is not applied: a stated limitation); positioning from the reports published by then. The forecast component is
  switched off throughout: re-testing the forecast gate on every prefix of the history would pass some cells by chance.
- **Costs**: $5 commission and one tick of bid/ask per lot, plus a $3/t physical premium, at the month's FX (modeled).
- **Statistics**, on the monthly saving against ratable weighted by tonnage: a 12-month moving-block bootstrap (1,000 draws, a
  fixed seed); a permutation test over every distinct circular shift of the model ladder's signals of at least twelve months
  (only n − 23 exist: 126 for corn, wheat and soybean meal), p = (1 + shifts at least as good) ÷ (1 + shifts), a shift that
  changes nothing counting against the signal; the share of rolling 12-month windows that beat ratable and the worst one; the
  saving outside each regime window (the 2012 US drought, COVID 2020, the Black Sea war 2022, ASF in the Philippines, the 2026 peso
  move, El Niño 2026–27) and whether it survives; and the uplift of each live signal (the saving with it removed).
- **Scope**: corn, milling wheat, feed wheat (the ZW strip landed at its own Australian origin) and soybean meal, one run each.
  Sugar, molasses, ethanol and malt have no decision backtest: regulated, cash-only or without a futures-priced landed cost, and
  the page says which. A newer attempt that could not produce a result never hides the last backtest that did; its reason is
  shown beside it.

## 10. Running it

```
DB_PATH=data/demo.db npm run proc:strategy                 # every line: up to twelve recommendations (a month without a requirement is skipped with its reason)
DB_PATH=data/demo.db npm run proc:backtest -- kind=strategy  # the decision backtest of every line with a landed path
```

The jobs (Data Center → Jobs) are `procurement.strategy` (daily-safe; Run now runs every line) and `procurement.backtest` with
`kind` forecast, strategy or both; the strategy backtest and the forecast jobs exclude each other. Since Stage 10 the Data Center's
Run offers the kind beside Run now (Price forecasts, Decision backtest, or Both, forecasts first); the decision backtest also runs from
the command line (above, or `npm run proc:strategy -- backtest=yes`, which runs it first and then the strategy) or with
`POST /api/jobs/procurement.backtest/run` and the body `{"kind":"strategy"}`. A run dated in the future is refused. Run the decision
backtest before the strategy, so confidence, validation and the expected saving have a backtest to read.

## 11. Reading the Strategy page

- **Windows & actions**: the signal calendar (gated rows say why), the seasonal pattern, the recommendation cards (action,
  tonnes, instrument, tranches, the evidence for and against, the clips, the approver, Send to committee), and the coverage gap
  per month.
- **Monthly plan** (options program): "this month" — the actions whose window has opened and the approvals waiting on a
  decision or an execution, grouped by who moves each next (the desk submits; the approver's tier and above decide; Treasury,
  the CFO or the Risk Committee execute an option, never the one who approved; the Head of Procurement advises), with the month's
  option premium — then, per line, one row per delivery month: the P50 need, how it is priced by layer (stock, physical with a
  fixed price, futures, calls and collars at their delta as the ladder counts them, bought on basis with the price still open,
  open), the month's action, who acts next, the premium and the picked structure's cost if prices fall, stay flat or rise, then
  the options booked (cap, floor, expiry) and each compared month's lock / call / collar table (section 7a). Rows are delivery
  months; "this month" is the as-of's calendar month. Built by `shared/procurement/hedgePlan.ts` from the ladder, the book and
  the latest run's cards; the layers sum to the ladder's price-protected tonnes.
- **Landed cost**: the cost waterfall at the chosen FX (spot, forward, budget or locked) with the "FX vs budget" leg, the cost by
  origin with the duty basis, and the corn / feed-wheat switch.
- **Evidence**: the decision backtest per strategy with its interval, the permutation p and its number of shifts, the regime
  windows, and cost at risk before and after the recommendations.

## 12. Deviations from the blueprint

- No `purchase` approval subject exists: a recommendation becomes a draft contract or option first.
- The permutation test enumerates every distinct shift instead of drawing 200 (only 126 exist on the futures lines).
- The forecast component is switched off inside the decision backtest.
- The feed LP is descoped; the liquidity and margin clips are not judged without a facility size.
- Malt's value is a proxy shown, never scored; seasonal and forecast are gated rather than scored 0 when their tests fail.

## 13. What the first run found (2026-11-12, demo database)

**The decision backtest** (`npm run proc:backtest -- kind=strategy`, about 7–8 s per line, 30 s in all): June 2015 to November
2026, 138 delivery months, 126 circular shifts per line. Saving against ratable in PHP per tonne, with the 95 % interval:

| Line | Policy ladder + signal tilt | Permutation p | Time ladder | Budget lock | Perfect foresight |
|---|---|---|---|---|---|
| Corn | −82 [−225, +17] | 0.91 | +19 [−75, +120] | −56 [−446, +350] | +1,576 [+1,125, +2,144] |
| Milling wheat | −196 [−400, +11] | 0.93 | −35 [−146, +88] | +371 [−25, +732] | +2,026 [+1,544, +2,578] |
| Feed wheat | −19 [−435, +348] | 0.83 | +93 [−228, +445] | +194 [−209, +559] | +1,552 [+1,186, +2,052] |
| Soybean meal | +48 [−153, +229] | 0.83 | +65 [−35, +172] | −196 [−781, +305] | +2,257 [+1,972, +2,603] |

No timing rule beats buying ratably with significance: every interval spans zero and every permutation p is above 0.8, so the
validation of every card of these four lines reads "failed" — the honest result, not a fault (malt, sugar and molasses have no
decision backtest, so theirs read "untested"). Perfect foresight shows what timing could be worth (₱1,500–2,300 per tonne) and
that no rule here captures it. The time ladder sits within noise of ratable, with a smaller worst
12 months than budget lock for corn, milling wheat and soybean meal (not for feed wheat); budget lock's spread is the widest. The
policy ladder's case is discipline and risk, not timing.

**The strategy** (`npm run proc:strategy`, 84 recommendations over eight lines in 6 s):

- Corn: value at the 27th percentile (+1), carry −1 (the curve pays less than storage: deferred paper or basis), positioning 0;
  S = 0.5, the calendar total +0.25. Eleven months layer in 143,709 t at medium confidence; the value "buy" alert is raised.
- Milling wheat (268,551 t), soybean meal (260,890 t, managed money crowded long: −1) and feed wheat (68,417 t) layer to their
  targets at low confidence: no live signal points the action's way.
- Malt layers 64,750 t on its contract ladder but offers no submission until a supplier contract gives it a reference price.
- Sugar and molasses propose nothing: every component is gated and their regulated ladder targets no cover; ethanol has no
  requirement in the horizon.
- Cost at risk with the recommended cover against the book as it stands (95 % CFaR over twelve months): corn ₱4.2 B → ₱3.6 B,
  milling wheat ₱3.6 B → ₱2.2 B, feed wheat ₱2.1 B → ₱1.8 B, soybean meal ₱5.0 B → ₱3.0 B; the chance that corn's cost exceeds
  budget moves from 44 % to 43 %.

## 14. The AI window check (Stage 10)

**Is this window aligned?** on a strategy card asks the AI analyst to judge that one proposal against the
data the page shows. It is advisory: it never changes the card's action, tonnes, confidence, validation,
clips, sizing or approval; it is not a lens of the decision engine (the recommendations are insert-only and
the decision backtest can never contain a language model); and the page's AI summary never includes it, so
the page reading's cache is untouched.

- **What it reads.** The eight trusted blocks of the Strategy page for the card's commodity, in order —
  Recommendations, Requirements & coverage, Prices & curve, Seasonality & windows, Landed cost (the line in
  focus only: a feed wheat or molasses card is told it has no landed cost of its own), Cost at risk, WASDE
  balance, COT positioning — each with its data date or NOT AVAILABLE; the glossary entries the card's words
  call for, with the procurement core; and the card itself in full as PROPOSED WINDOW (line, month and lead,
  the book — DEMO or live —, action, tonnes and tranches, instrument, confidence, validation, agreement and
  window score, coverage, expected saving and worst case, the card's text, chips and policy rows, and its own
  counter-argument).
- **What it answers** (JSON, prompt version 1): a verdict (aligned, partly aligned, not aligned), the stance it
  would take (buy now, layer in, wait), a thesis, up to five supporting points each citing a block and an
  exact figure, up to three risks, **the strongest case against its own stance** (required), up to three
  things to watch, and a confidence. The server marks each point *in the data* when every number it cites
  appears in the blocks or the proposal (dates and month labels are figures of their own, a hyphen is never
  a minus, a minus before a currency stays with the amount), counts an off-data thesis or dissent in the
  footnote, and computes whether the stance agrees with the card. A reply with an invalid verdict, stance or
  confidence, or an empty thesis or dissent, is stored as a failed attempt.
- **Which cards.** Buy-now, layer and wait cards of the line's latest succeeded strategy run, made on the book
  as it now stands, whose delivery month has not passed — never an SRA-regulated line (sugar, molasses: "the
  SRA regime sets this line's cover, not the market"). Any other card says why instead of offering the button.
- **Stored once, reused while nothing changed.** The cache key holds the prompt version, the line, the month and
  action, a digest of the judged text, the book's tag, the newest data date and a digest of the eight block
  texts — so a check goes stale whenever the data shown change, dated or not, and is shown dimmed with
  Regenerate and its cost. The model is not in the key.
- **Cost and the cap.** One check is about 4–5k prompt tokens (estimated as 7,000 + 900 completion), a few cents.
  It shares the monthly AI cap with the assistant, the AI reports and the page readings (`monthSpendUsd` sums the
  four tables); from 80 % of the cap the fallback model answers, and at 100 % the card shows the cap message in
  place of every paid button (the POST would answer 402 without a call). A failed attempt is stored and billed
  like a successful one. A demo clear keeps the checks: they are the spend record (their card link turns NULL).
- **Endpoints.** `GET /api/procurement/strategy/recommendations/:id/window-check` never bills (fresh, or stale
  with the latest check, the estimate and the model; ineligible with the reason; NotConfigured without an
  OpenRouter key); `POST …/window-check {force?}` answers the stored fresh check unless `force`, else runs one
  check. No admin PIN, like a page reading; the online demo gate lets a remote guest run one the same way.
