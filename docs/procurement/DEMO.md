# Commodity Procurement — the committee demo (Stage 11)

A 20–30 minute walk-through of the module for a CFO and the people who buy, hedge and approve with them. It runs in
seven beats on the demo database `data/demo.db`. Each beat lists the clicks on the real pages ([click]) and the
lines to say ([say]). A [say] line states only what the demo database shows. How to run the online demo (the tunnel,
the password, what a remote guest may do) is a separate runbook: [docs/DEMO.md](../DEMO.md).

## How to read the figures on this page

Every figure below was read on 13 November 2026 (Manila time), in one of three ways:

- **Stored**: a row of `data/demo.db`, opened read-only; the table is named beside the figure.
- **View-computed**: the committee report's figures, computed by the report's own code (`reportView`,
  `server/procurement/report.ts`) on a backup copy of the demo database at 2026-11-12 19:30 UTC, as-of 2026-11-12.
- **On screen**: a sentence a page builds from stored rows, read off the captures of the visual run in
  `data/visual/` (`npm run e2e:visual` on a copy of the demo database, 13 November). The Outlook's reliability
  and coverage sentences are of this kind.

The passages revised after the Stage 12 rehearsal were read again on 13 November, on screen and in the stores, on a
fresh backup copy of the demo database served by the current code. The walk of beat 5, the optional forward and the
optional Send were played on that copy, never on `data/demo.db`.

Each figure is also marked **demo** (it rests on the fictional demo book of contracts, hedges and stock),
**modeled** (an estimate with a derivation) or neither (a stored public price or release). A figure this page does
not quote (the per-line landed costs, for one) is read off the screen.

The views date everything by the UTC date, so in Manila the as-of moves at 08:00. The figures hold while the as-of
month is November 2026 and nothing is refreshed: a data refresh, a new strategy run or a new month moves them. When
the screen and this page disagree, the screen is right: say what it shows.

The walk itself moves some of them. Every figure here is read before beat 5. Once the CFO approves DEMO-CT-0011,
its 60,000 t (fixed at 450 ¢/bu) count as cover in April 2027: the price-protected share rises and the open tonnes
fall on the Overview, the Book and the committee report, and the approvals count changes. The stored cost at risk,
earnings at risk, cards and scorecard do not move until the next mark or strategy run. Neither do the open alerts,
which only a mark raises or resolves: after the walk the Overview still counts 57, the April 2027 corn breach among
them ("Yellow corn 2027-04: price-protected 14.0 % of P50 is below the 50.0 % minimum of the M5-6 band — 30,750 t to
fix"), while the Book's corn tile, Breach months, drops from 5 to 4.

## 1. Before the room

- **Where it runs.** The demo stack of [docs/DEMO.md](../DEMO.md): Vite on `http://127.0.0.1:5180` for a local
  room (what a guest sees, without the password) and the API on port 3010 over `data/demo.db` with `SCHEDULER=0`,
  so nothing refreshes by itself. Both modules are on: the sidebar shows the fund and the procurement groups.
- **No code edits during the meeting.** The stack runs this working tree: a saved server file restarts the API
  (`tsx watch`), and for a few seconds the pages show their error states.
- **Persona.** Start as **Desk (buyer)**, the default, in the top bar's Demo persona picker.
- **AI credits.** On 2026-11-13 the OpenRouter account answered HTTP 402 "Insufficient credits": every page
  reading, chat and window check fails until the account is topped up (`ComProdTODO.md` S12-3). With credits, read
  the pages once before the meeting as Desk (buyer). A reading is keyed to the page's data and to the persona in its
  summary, so a cached one is shown again without a new call only while both are unchanged: after the walk of beat 5
  the Overview, Book and report readings show "Stale · data changed". Beat 7 therefore uses the corn Price outlook,
  which the walk does not touch. Without credits, beats 4 and 7 take their second branch. A new day alone no longer
  stales a reading (since 15 November the summaries say "as of today", and the prompt states the date; checked with
  the clock moved 1, 3, 7 and 11 days, corn and wheat); new data do, and so does the Outlook's release calendar: its
  regime line gains a blackout flag 24 hours before a release and names the next one after it, so the Outlook reading
  goes stale at least weekly (the COT of 16 November 20:30 UTC, then 20 November; the WASDE of 10 December 17:00
  UTC). Read the Outlook again on the morning of the meeting. A COT refresh (`macro:refresh -- cot`) stales nothing
  by itself, since the cache key takes the newest data date only (BLINDSPOTS): after one, press Regenerate on the
  Outlook, Strategy and Evidence readings, whose server context carries the COT block (the Outlook and Evidence
  readings of 15 November quote the positions of 3 November).
- **Fallback deck.** `npm run e2e:visual` (Stage 11, S11-2) copies the demo database to `data/e2e-visual.db`,
  serves the copy with the scheduler off and both paid keys blank, and writes PNGs of the 13 procurement routes,
  desktop and Pixel 7, to `data/visual/`, with the report as an A4 print too. Run it the day before, after the last
  change to the demo database or the code, and keep that folder open. The PNGs there now (13 November, about 13:05)
  predate the Stage 12 changes to the pages (the Regime eyebrow, the report's exposure row and print, Breach months,
  the approvals that stay in view), so shoot them again before the meeting.
- **The approval flow spends an approval** (beat 5). Section 4 says how to walk it twice.
- **Theme.** Any. The committee report shows itself in the light theme and gives your theme back when you leave it.

## 2. Who is in the room

| In the room | Persona in the app | What they will test | Where to show it |
|---|---|---|---|
| CFO | CFO | The six numbers, cost at risk, the approvals between ₱320 M and ₱1.6 B | Overview, Committee report, Book › Approvals |
| Head of Procurement | Head of Procurement | The tonnes, the cover against policy, the cards, the ₱320 M physical limit | Requirements, Strategy, Book › Coverage & MTM |
| Treasury | Treasury | The FX tile, the derivative ladder (₱320 M), hedges executed through group treasury, earnings at risk | Overview › USD/PHP, Book › Positions › Hedges, approval #2 |
| Risk | Risk Committee | Policy breaches (always the Risk Committee's), the P10 cap, the audit chain, the limits of the cost-at-risk model | Book › Audit & policy, the report's Sources and methodology |

The limits are illustrative: `DEFAULT_DOA.note` in `shared/procurement.ts` says "calibrate with the client". The
persona is asserted by the browser (the `X-Persona` header) and never authenticated. Say so before anyone asks.

## 3. The storyline

| Beat | Page | Minutes |
|---|---|---|
| 1 | Overview (`/procurement`) | 3 |
| 2 | Requirements, corn (`/procurement/requirements`) | 4 |
| 3 | Price outlook, corn (`/procurement/outlook`) | 4 |
| 4 | Strategy, corn, and the AI window check (`/procurement/strategy`) | 5 |
| 5 | Book: coverage, approvals, the audit chain (`/procurement/book`) | 6 |
| 6 | Committee report (`/procurement/report`) | 4 |
| 7 | AI analyst (any page) | 2 |

### Beat 1 — Overview

- [click] Sidebar → Procurement → **Overview**. Persona: Desk (buyer).
- [say] "One row per strategic input for the next twelve months: the requirement, the price-protected cover, the
  policy status, budget against landed cost, the PPV, the cost at risk and the next action. The requirement figures
  open their derivation, and so does the budget rate on the USD/PHP tile." The budget-to-landed and cost-at-risk
  cells open nothing: do not click them.
- [say] "The chips say what this is: Volumes modeled, and Demo book — fictional, never a statement about your
  positions. The market prices it is marked at are stored history."
- [say] "The group needs 3,160.0 kt over November 2026 to October 2027, at P50, modeled. The cost at risk is ₱12.1B:
  the 95th percentile of the twelve-month cost less its expected value, from the group mark of 11 November. PPV year
  to date is a dash: no contract has been delivered this fiscal year." The mark's 10,000 correlated paths and its
  seed, 20261108, are not on this page: the committee report's Sources and methodology name them, and Strategy ›
  Evidence names them for corn's before-and-after (beat 4).
- [click] Corn's **Requirement 12 m** figure → the derivation drawer.
- [say] "The sum of the twelve months across the business units, one input per month, with its sources and the
  scale prior: 0.76 to 1.49 Mt a year for corn. The prior is our uncertainty about your scale, not about demand, and
  it never widens the monthly band."
- [click] The **USD/PHP** tile.
- [say] "The BSP booking rate is 63.040 on 11 November. The budget rate, 63.65, is the average of the one- to
  twelve-month forward mids of 6 November: modeled. The 12-month forward is 64.111, and the peso is 0.96 % stronger
  than the budget rate."
- [click] **ENSO and policy flags**.
- [say] "NOAA's ONI is +2.46 for August to October 2026. The chip reads El Niño · very strong, on NOAA CPC's
  thresholds: 1.5 is strong, 2.0 very strong."
- [click] **Open alerts**.
- [say] "57 open alerts, 44 of them breaches, mostly months below the policy minimum on lines the fictional book
  barely covers. A real book changes the count, not the rules."
  If Risk opens the breach list: "Barley malt 2026-11: price-protected 95.0 % of P50 exceeds the P10 cap of 95.0 %
  (8,912 t low case)" is 8,914 t against a P10 of 8,912 t, 2 t over. The stored texts round both shares to one
  decimal; the next mark rewrites them as "95.02 % of P50 (8,914 t) exceeds the P10 cap of 95.00 % (8,912 t low
  case) by 2 t".
- [say] Read the corn **Next action** aloud: "Layer in 1,485 t of Nov-26 corn (M+0) at a fixed price (physical) in 1
  tranche over 7 days; confidence medium; expected saving vs ratable −PHP 82/t (CI −225…+17, n=138); worst case
  −PHP 486/t." Then: "Beat 4 opens it."

Figures: requirement — view-computed, modeled; CFaR — stored (`proc_marks_group` as-of 2026-11-11:
₱12,108,355,627, 10,000 paths, seed 20261108), modeled, demo; BSP — stored (`macro_series` `USDPHP_BSP`
2026-11-11); budget rate — modeled (mean of the 1M–12M mids in `proc_fx_forwards` 2026-11-06, source "FXEmpire
indicative mids"); 12M forward — stored; spot against budget — (63.04 − 63.6507) ÷ 63.6507; ONI — stored
(`macro_series` `ENSO_ONI` 2026-09-01, the ASO season), the chip's words from `ensoPhase` in
`server/procurement/views.ts`; alerts — stored (`proc_alerts`: 57 open, 44 breach, 9 watch, 4 info), demo; the
malt P10 alert — stored (`p10_cap_breach:malt:2026-11`, payload `priceProtectedT` 8,914, `r10` 8,911.9), its new
wording from `pctApart` in `server/procurement/alerts.ts`, read after one alerts pass on the Stage 12 copy; which
Overview figures open a drawer — the buttons of the page (the requirement cells and the budget rate); next action —
stored (artifact `procurement:strategy`, 2026-11-12 02:02 UTC), demo.

### Beat 2 — Requirements, corn

- [click] Commodity in focus: **Corn**. **Requirements** → Plan.
- [say] "Twelve months of corn by business unit: 1,080.0 kt at P50, built from public anchors, and every cell
  says how. The two July 2027 cells read Client figure: that is the demo book's one client plan, a B-MEG
  feed-mill turnaround, as fictional as the rest of the book. No figure of yours is in here yet."
- [click] A month cell of a business unit → its derivation drawer (a row total has none: it is a sum of anchors).
- [say] "One business unit, one month: the formula, the inputs and coefficients, their sources and confidence tier,
  and the horizon band that sets P10 and P90."
- [say] "As CFO or Head of Procurement you can type your own figure here: Use this as the client figure. It is
  audited and reversible, and the pages that read it follow." Click it only if the room offers a figure: it writes
  a plan row and an audit row to the demo database.
- [click] **Drivers** → Technical coefficients.
- [say] "Eight coefficients apply to corn. Two are marked Ask SMC: the imported share of corn (0.30) and total
  feed produced (2.7 Mt). Across all lines there are 26, and six are marked Ask SMC: those six are our questions
  for your team." The other four show on the Drivers page of wheat (the flour base), sugar (the own-distilled
  share of alcohol, alcohol per tonne of molasses) and barley (malt per hectolitre).
- [say] On the Demand forecast scorecard: "Track record building: no demand forecast is stored, because demand
  forecasting is not built, and no actual offtake is recorded, so there is nothing to score yet."

Figures: corn 1,080.0 kt — view-computed (`sum:line:corn:2026-11:2027-10`), modeled; the scale prior (beat 1) —
`shared/procurement/demo-book.ts` (760,000–1,490,000 t); the Client figure cells — stored (`proc_requirements`,
the two `plan` rows of corn for 2027-07: B-MEG 67,500 t, Magnolia 22,500 t; `DEMO_PLAN` in `demo-book.ts`), demo;
the coefficients — stored (`proc_coefficients`, 26 rows, 6 with `ask_smc = 1`; with corn in focus the page shows
the 8 that apply to corn, 2 of them `ask_smc`, by `appliesToLines` in `server/procurement/views.ts`), modeled; the
scorecard — `proc_requirements` holds no `actual` row.

### Beat 3 — Price outlook, corn

- [click] **Price outlook** → Outlook, Corn in focus.
- [say] "The fan is the futures-implied price with bands built from the curve's own past errors, because no model
  beats the futures strip at any horizon. To move a decision a model needs an RMSE below the curve's, a
  Diebold–Mariano p below 0.10 and at least 24 scored origins."
- [say] On the strip under the tabs: "Origin October 2026, data through 30 October, October's last settle. Run #1 is
  the backtest, May 2018 to September 2026, that every score on this page comes from; the line under each panel
  names this month's live forecast, 'live vintage 2026-10 (run #5)'. A live vintage is stored once and can never be
  changed or backdated; this one is scored once November has ended and its closes are stored."
  If asked how many forecasts it holds: the Data Center's Live forecast vintages row counts 324, that is 108 a line
  for corn, milling wheat and soybean meal, the leaderboard's nine methods by twelve horizons. No page shows a live
  score yet, because none exists.
- [click] The fan's **USD/t** unit: the fan opens in Landed PHP/t.
- [say] "The median sits under the strip at long horizons because the bands carry the curve's own historical error:
  for October 2027 the median is 184 USD/t against a strip price of 192."
- [say] On the line under the fan: "In the backtest the 80 % band held 961 of 1,146 outcomes, 84 %, where a
  calibrated band holds 80 %."
- [click] The **Reliability** panel below the fan.
- [say] Read its sentence: "At six months the futures-implied strip's 90 % band is ±$104.6 a tonne over 96 scored
  targets, with an RMSE of $33; one December outcome in eight ended above it and none below."
- [click] Down to **Regime**. Its eyebrow reads "Market state as of 13 Nov 2026 · after the Oct ’26 forecast origin"
  (the date is the as-of, so it follows the day). [say] "This is the market as it stands, not as the forecast found
  it: El Niño, very strong; US stocks-to-use in the middle tercile; WASDE-677 out on 10 November, after the origin.
  The table under it is the backtest's own record: the ensemble's error by the ENSO phase at each origin, $18.8 a
  tonne from El Niño origins against $35.1 from La Niña and $27.0 from neutral ones."
- [click] **Scorecard** → Method leaderboard, then Forecast value added.
- [say] "Over one to three months every model is worse than the curve: Theta 1.30, the ensemble 1.32, no-change 1.44.
  Above 1 means a larger error than futures."
- [say] On the Licences line under the table: "The models run in lite mode; the run label reads ensemble@lite.
  Gradient-boosted quantiles is xgboost's quantile model, and ETS, Theta and ARIMA with drivers are statsmodels
  fits. The line names LightGBM and statsforecast only as the full mode's libraries, which are not installed."
- [say] "The value-added stairstep shows where the effort pays. From no-change to futures the mean absolute error
  falls from 15.99 to 10.37 USD/t; the statistical, machine-learning and ensemble steps add it back (15.10, 16.13,
  15.05)."
- [say] "'Futures wins' is a finding, not a fault: no model has earned the right to move a decision. What you get
  is which horizons carry information beyond the curve, how wide the honest uncertainty is, and a stored record of
  every forecast that anyone can score."

Figures: the live vintages — stored (`proc_forecast_live`: 108 rows each for corn, milling wheat and soybean meal,
`proc_forecast_runs` #5, #6 and #7, nine methods by twelve horizons, one origin, 2026-10-31, written 2026-11-11; the
origin is a Saturday, so its last settle is 30 October; the Data Center counts the 324 rows;
`proc_forecast_live_scores` 0 rows); the strip's run #1 — the corn backtest (`proc_forecast_runs` #1, 2018-05 →
2026-09, expanding window); the fan's unit — `defaultFanUnit`
in `src/features/procurement/pages/outlook-helpers.ts`; October 2027 — stored (corn `futures` at h = 12, point
191.92, median 184.41 USD/t); the 80 % band — on screen (`realisedCoverage80`: cov80 × n of the method shown at
each horizon, summed over h = 1–12, from `proc_forecast_scores`); reliability — on screen (`outlookReliability`
in `server/procurement/views.ts`: corn `futures` at h = 6, RMSE 32.97 over n 96 in `proc_forecast_scores`, the
band and the December counts from `proc_forecast_points`); leaderboard — stored, the h1–3 bucket,
`rrmse_futures`, expanding window (theta 1.301, ensemble 1.318, naive 1.438), its row names from `METHOD_LABEL`
in `outlook-helpers.ts` and its licences from `FORECAST_METHODS` in `shared/procurement.ts`; lite mode —
`ml/procurement/requirements.txt` (the full mode's libraries commented out); stairstep — stored
(`proc_forecast_fva`, corn, h1–3, MAE); regime — on screen (`regimeEyebrow` and `REGIME_ERROR_NOTE` in
`outlook-helpers.ts`; the view reads ENSO, stocks-to-use and the release calendar at the as-of, the error by phase
from `errorByRegime`: El Niño 18.84 USD/t over 330 scores, La Niña 35.10 over 339, neutral 27.02 over 477).

### Beat 4 — Strategy, corn, and the AI window check

- [click] **Strategy** → Windows & actions, Corn in focus (or the Open link of the corn next action on the Overview).
- [say] "Purchase windows over the next twelve months. Value: the ZCZ26 settle of 11 November, 176.47 USD/t, sits
  at the 27th percentile of the last 48 months in real terms, a buy signal (+1). Carry: the curve pays less than
  storing, so deferred paper or basis rather than stock (−1). Positioning: 0. The seasonal and forecast rows are
  gated, each with its reason. The month's total is +0.25."
- [say] On **Recommended actions**: "Layer in 1,485 t of November corn at a fixed price, physical, confidence medium;
  its approver is the Head of Procurement. Eleven of the twelve months layer in, from 1.5 kt for November to 36.7 kt
  for January; January and October (28.6 kt) need the CFO. April is inside policy once the 60,000 t awaiting
  approval count as cover."
- [say] On the **Not validated** chip: "That is the honest result. The cards come from the policy ladder with the
  signal tilt, the rule the decision backtest replays month by month, and that backtest finds no significant saving
  against buying ratably: p 0.91. No timing rule here beats ratable buying with significance; Evidence shows the
  whole record." The signal tilt is the calendar's weighted score; the card's "No forecast tilt" is one of its
  signals, the forecast, gated.
- **Is this window aligned?** on the featured card. Two branches:
  - **With credits.** [click] the button. [say] "The AI analyst judges this one card against the data on the page:
    a verdict, the stance it would take, the evidence with each figure checked against the data, and, required, the
    strongest case against its own stance. It is advisory: it never changes the card." One check costs a few cents
    under the shared monthly cap.
  - **Without credits** (the state on 13 November). The button shows its estimated cost. Do not press it: a press
    answers "The check failed: OpenRouter HTTP 402: Insufficient credits. Add more using
    https://openrouter.ai/settings/credits", and stores one more failed attempt, with nothing billed (two are stored
    for this card, of 12 November 16:55 UTC; a stored failure never shows on load, only right after a press). [say] "The AI layer is advisory and out of credit today. The card and its numbers
    stand without it."
- [click, optional, best left out] As Desk: **Send to committee** on the featured card → Note (optional) → Confirm.
  [say] Read the status line ("Send to committee: approval #… (Corn 1,485 t US FOB, $226.47/t fixed, Nov-2026) —
  submitted, requires Head of Procurement. …"), then: "One transaction drafted the contract, submitted it to the
  approval chain and recorded the decision with its three benchmarks pre-registered." Two things show once the room
  opens Book › Approvals, so say them or leave the Send out: the new row is sized at the drafted FOB price, ₱21.4M
  ($336.3K), where the card sized the landed cost, ₱33.4M ($524.5K at 63.65); and the drafted contract ships over the
  whole delivery month, 01 Nov 2026 → 30 Nov 2026, a window that opened before today (the card's reads 12 Nov 2026
  → 19 Nov 2026), with no supplier named. No card has been sent on the demo database so far. This one writes for
  good: a contract (drafted and submitted), an approval, a decision and their audit rows.
- [click] **Landed cost** → FX rate: Spot, Forward, Budget, Locked.
  [say] "The build-up from CFR Manila to the mill, for December delivery. The 'FX vs budget' leg is the landed cost at
  the rate picked less the same legs at the 63.65 budget rate: −₱206 a tonne at spot. Hatched legs are modeled: for
  corn from the US Gulf, the price leg (its FOB basis), freight, insurance and the port, inland and finance charges.
  Duty, VAT and the FX leg are not."
  Treasury's question, prepared: why does Forward land exactly on the budget line, ₱22,309, while Budget, whose FX
  leg is ₱0, reads ₱22,470? [say] "The budget line is December's budget row, and each budget row was built at its own
  month's forward: December's at 63.171. 63.65 is the average of the twelve forwards, the rate the leg compares
  with. So the −0.2 % against budget on the Overview and in the report is spot, 63.040, against December's forward,
  not against 63.65."
- [click] **Evidence**.
  [say] "Five strategies buy the same modeled demand from June 2015 to November 2026: ratable buying, budget lock, the
  policy ladder on time triggers, the ladder with the signal tilt, and perfect foresight. The ladder with the signal
  tilt is the rule behind the cards: it lost 82 PHP/t against ratable (95 % interval −225 to +17, permutation p 0.91)
  and carried more cost at risk, ₱7,101 a tonne against ₱6,806. The plain ladder saved 19 PHP/t (−75 to +120), not
  significant either, with a cost at risk of ₱6,696, a little under ratable's. The signal tilt has not earned its
  place; the ladder's case is discipline and risk, not timing. Perfect foresight would have saved 1,576 PHP/t: what
  timing could be worth, and no rule here captures it. With the recommended cover, corn's cost at risk falls from
  ₱4.2 B to ₱3.6 B over twelve months, and the chance of exceeding budget from 44 % to 43 %."

Figures, stored and demo unless marked: the calendar — `proc_strategy_runs` #5 `summary.calendar` (value +1, carry
−1, positioning 0, total 0.25 in every month; the strip's run #5 is this strategy run, not the forecast run #5 of
beat 3); the settle and its percentile — the open `value_trigger_buy` alert of 2026-11-12; the cards —
`proc_recommendations` of run #5 (11 layers, 143,709 t in all, a total no page prints; card #1 required tier
`head_procurement`, January and October `cfo`; the folded line "1 month inside policy · … tonnes awaiting approval
counted as cover in Apr ’27"); the rule behind the cards — `recommend()` in `server/procurement/strategy/recommend.ts`,
which the decision backtest replays as `ladder_model` (`server/procurement/strategy/backtest/engine.ts`);
the backtest — `proc_strategy_backtests`, corn `ladder_model` (mean −82.39, interval −224.82 to +16.61, permutation
p 0.906 over 126 shifts, CFaR95 7,101.3 PHP/t), `ladder_time` (mean +19.30, interval −75.35 to +119.79, CFaR95
6,695.7), `ratable` (CFaR95 6,805.6) and `perfect_foresight` (+1,576.14); cost at risk — run #5 `summary.cfar`
(₱4,220,187,738 → ₱3,579,697,845; P(over budget) 0.4351 → 0.4304), modeled; the landed cost — on screen, December
from the US (landed ₱22,265 at spot 63.040, ₱22,309 at the 1M forward 63.171, ₱22,470 at the budget rate 63.6507,
₱22,234 at the locked 62.95; FX vs budget −₱206, −₱161, ₱0 and −₱236, each the total at the rate picked less the
total at 63.6507, `landedView` in `server/procurement/views.ts`); the budget line — `proc_budgets` corn 2026-12
(`fx_assumption` 63.171, ₱22,308.75; every line's December row is at 63.171, and `budgetsFromStrip` in
`server/procurement/landedCost.ts` prices each month at its own forward); the Send — played on the Stage 12 copy
(approval notional ₱21,406,225 = 1,485 t × 226.47 USD/t FOB × 63.6507; the drafted contract `FOB`, ship window
2026-11-01 → 2026-11-30, `supplier_id` empty); the failed checks — `proc_window_checks` rows 1 and 2; the modeled
legs — the `modeled` flags of the corn budget row of 2026-12 (`proc_budgets.components`, US Gulf: every leg but
`fx`, `duty` and `vat`).

### Beat 4b — Options: the Monthly plan, an expiry, four eyes

Background: [OPTIONS.md](OPTIONS.md).

1. **The Monthly plan.** [click] Strategy → **Monthly plan**, corn.
   - [say] "This month, grouped by who acts:
     - the desk submits the month's layers;
     - the CFO or the Risk Committee decide the 60,000 t April contract;
     - Treasury, the CFO or the Risk Committee decide the July call, which the Head of Procurement has advised on;
     - one option needs a decision at its expiry."
   - [say] "Each delivery month shows how it is priced, layer by layer: physical, futures, calls and collars at their delta, then what is still open."
2. **The Expiry watch.** The decision is judged against the real date, so the December call (expiry 20 November 2026) reads differently over the demo's life.
   - **Up to 20 November:** [say] "The December call expires on 20 November and is in the money: let it exercise into futures, or sell it, with its value split into intrinsic and time value."
   - **From 21 November:** it reads "expired; no settle is stored for the expiry day: record the exchange's outcome with Settle at expiry", with a breach alert. demo.db's prices stop at 11 November and the demo's nightly mark is off. [say] "The exchange has decided; the book still has to record it. That is the signatories' job, at the expiry-day price."
   - **In both cases:** [say] "The collar on May corn sits between its floor and cap: hold."
3. **Lock, call or collar.** [click] open a month's comparison. [say] "Prices are cheap against history, so the rule locks. A call or a collar would protect the same tonnes at the costs shown."
4. **Four eyes on the trade.**
   - [click] Persona → **Treasury**, then Book → Positions: "Exercise" and "Sell" on the December call.
   - [click] Persona → **CFO**, the collar: "You approved it: another signatory acts."
   - Do not press **Exercise** on the live demo: it closes the call and opens a futures position.
5. **The evidence.** [click] Strategy → **Evidence**. [say] "The backtest replays the options rule on ten years and splits the result. Against a futures lock of the same tranches, the options themselves changed the cost by a few tens of pesos a tonne, significant on no line. The larger gap against the ladder comes from leaving basis, freight and FX open until the physical purchase. One history, mostly the 2020–22 episode: the rule stays a policy choice, with this evidence beside it."

### Beat 5 — Book: coverage, approvals, the audit chain

- [click] **Book** → Positions.
  [say] "The demo book: 21 physical contracts, 5 hedges and 7 suppliers, every row tagged DEMO."
- [click] **Coverage & MTM**.
  [say] "Cover per month against the policy corridor. The corridor is capped at the P10 requirement: price-protected
  cover may never exceed the low-case volume."
- [click] **Approvals**: "3 open · 6 in total" before the walk (a card sent in beat 4 or the forward adds a row). The
  flow runs on row #1, DEMO-APR-0001: corn 60,000 t from the US,
  delivery April 2027, a basis contract on ZCK27 (DEMO-CT-0011), ₱903.8M ≈ US$14.2M at the 63.65 budget rate,
  submitted, requires CFO.

| Step | Persona | What the screen shows | What it writes |
|---|---|---|---|
| 1. Desk submits | Desk (buyer) | The desk submitted #1 when the book was seeded: audit rows #2–#4 of 10 November (create, the contract's submit, the approval's submit). As the maker it may only Withdraw. | Nothing |
| 2. Head blocked | Head of Procurement | Reject and Escalate, and beside them "Exceeds the Head of Procurement physical limit of ₱320 M (≈ US$5.0 M) — requires CFO". | Nothing; Escalate (optional) adds one audit row |
| 3. Treasury | Treasury | No action: "Treasury cannot approve a physical purchase". Treasury's ladder is the derivative one: row #2 is closed, so Open hides it. [click] All: row #2, the soybean-meal futures hedge DEMO-HG-0002 (₱283.1M), reads executed: the CFO approved it ("Delta cover for Apr–May SBM") and Treasury executed it, never the same signatory (four-eyes on execution). [click] Open again. | Nothing |
| 4. CFO approves | CFO | Approve → Reason → Confirm: "Approve recorded for #1 as CFO — the row stays in view with its new state until the filter changes; …"; the state reads approved. | Two audit rows (the contract, the approval) |
| 5. Executed | Desk (buyer) | Execute → Reason → Confirm: "Execute recorded for #1 as Desk (buyer) — …". The row stays in view under Open, reading executed with "no longer open" beneath it and "No further action: executed" in its actions cell, until the filter changes or you leave the tab; the eyebrow reads 2 open · 6 in total, and the contract opens. | Two audit rows |
| 6. Chain verified | any | **Audit & policy** → Audit trail: "Chain verified · head …" | Nothing: the server recomputes the chain on every read |

- [say] At step 2: "The limit is on the server. The head cannot approve this from the API either."
- [say] At step 4: "The desk made the item, so the desk could never approve it. Maker-checker is enforced on the
  server, not in the browser."
- [say] At step 6: "Every row hashes the one before it, and two database triggers refuse any update or delete. That
  makes tampering detectable, not impossible: a pilot exports the chain to write-once storage."
- Optional, for a Treasury in the room, prepared before the meeting: the desk submits the draft FX forward
  DEMO-HG-0004 (buy US$10,000,000 at 63.611, May 2027) through the API, because the Book has no submit button for a
  draft subject:

  ```
  curl -s -X POST http://127.0.0.1:3010/api/procurement/approvals -H 'Content-Type: application/json' -d '{"subjectType":"hedge","subjectId":"DEMO-HG-0004"}'
  ```

  It goes on the derivative ladder. At the 63.65 budget rate it is about ₱636.5 M (derived: US$10 M × 63.65), above
  Treasury's ₱320 M, so it needs the CFO. In the room: the Head of Procurement has no button (no derivative authority); Treasury reads
  "Exceeds the Treasury derivative limit of ₱320 M (≈ US$5.0 M) — requires CFO"; the CFO approves; Treasury
  executes (the CFO, having approved, cannot: "Approved by CFO: another derivative signatory … executes"). `e2e/procurement.spec.ts` runs this flow on the e2e database.

Figures, all stored and demo: `proc_approvals` (6 rows; #1 `submitted`, `required_tier` `cfo`, notional
₱903,803,886 and US$14,199,441; #2 `executed`, decided by `cfo`, ₱283,086,340); `proc_audit_log` (34 rows on
13 November; the walk adds 4, or 5 with the escalation, and more for a card sent in beat 4 or the forward);
DEMO-HG-0004 (`proc_hedges`: `draft`, `notional_usd` 10,000,000, `doc_threshold_met` 1). The sentences are
`sentenceFor` in `server/procurement/governance.ts`; the transitions are `TRANSITIONS` in `shared/procurement.ts`;
the status lines, the filter and the row kept in view are `ApprovalsTab` in
`src/features/procurement/pages/book-tabs.tsx`. The walk and the forward were played on the Stage 12 copy: audit rows
34 → 36 → 38 for #1, the chain verified after each step.

### Beat 6 — The committee report

- [click] **Committee report** in the sidebar, or "Committee report →" on the Overview.
- [say] "This is the page the committee gets. It is read-only, it shows itself in the light theme for print, and
  Download PDF prints it."
- [say] On the masthead: "Commodity Procurement · November 2026 · WASDE-677 cycle. Prepared by Desk (buyer), a demo
  persona, not authenticated. BSP 63.040, budget rate 63.65, modeled. The Demo book chip is on the page." The
  preparer is the persona in the top bar when the page opens; after beat 5 that is the desk.
- [say] On the **Six numbers**. The table holds the values before the walk: after it the price-protected share reads
  28.0 %; the others stay.

| Label on screen | Value | Class | What to say |
|---|---|---|---|
| 12-month requirement | 3,160.0 kt | view-computed, modeled | P50, November 2026 to October 2027 |
| Price-protected | 26.1% | view-computed, demo | Stock, fixed-price contracts and hedges against that P50, every line |
| Landed cost vs budget | −0.2% | view-computed, modeled | December delivery, P50-weighted over corn, milling wheat, feed wheat and soybean meal; sugar, molasses and malt have no budget |
| PPV year to date | — | — | "No contract delivered in FY2026 up to 2026-11 — the PPV bridge starts with the first delivery." |
| Cost at risk (CFaR95) | ₱12.1B | stored, modeled, demo | The group mark of 11 November |
| Forecast skill vs futures | 1.22 | view-computed from a stored score | Corn's ensemble at three months, 99 origins: futures wins |

- [say] On **Decisions for the committee**: "The cards that need the CFO or the Risk Committee, the earliest in the
  window for each line, ranked by notional: soybean meal, layer 44,657 t for January 2027 (about ₱1.40 B); milling
  wheat, 47,226 t for January 2027 (about ₱1.15 B); corn, 36,745 t for January 2027 (about ₱0.81 B). Each needs the
  CFO and each reads Not validated. They are read-only here: a card is acted on from the Strategy page or Book ›
  Approvals." The malt card (#52) is unpriced and left out, and the page says so.
- [say] On **Coverage against policy**: seven ladders of twelve months; ethanol has no requirement in the window.
- [say] On **Exposure and cost at risk**: "2,334.5 kt open. ₱58.9B is the USD still to pay over the window, before FX
  hedges, at the BSP rate: the dollar-priced tonnes not fixed in pesos plus the tonnes still to buy, at each month's
  reference price. $933.5M of those dollars are not covered by FX hedges. Cost at risk ₱12.1B, earnings at risk of
  the derivative book ₱130.1M. The chance of exceeding budget is not computed: sugar, molasses and malt have no
  budget, and the mark refuses a partial one." Those are the values before the walk. After it the open volume reads
  2,274.5 kt (DEMO-CT-0011's 60 kt now count as cover) and nothing else moves: a purchase priced in dollars is still
  dollars to pay, so the ₱58.9B stays; the USD not covered moves only with an FX hedge ($923.5M once the optional
  forward of beat 5, US$10 M, is executed); and the cost at risk and earnings at risk wait for the next mark.
- [say] On the **Forecast scorecard**: "Corn 1.22, 1.13 and 1.08 at three, six and twelve months; milling wheat
  1.04, 1.04 and 1.00, and feed wheat reads the same run; soybean meal 1.21, 1.14 and 1.16. Sugar needs 96 months of
  contract history and has 95; malt has no listed future."
- [click] **Download PDF** → the browser's print dialog → Save as PDF. Each decision card starts its own sheet and
  prints every evidence row (the screen's "+N more" stays on screen), and Sources and methodology start on a new
  page: 13 A4 pages without an AI reading. The report asks for A4 itself, so the page count holds whatever paper the
  dialog starts on (a dialog left on Letter scales the same A4 sheets).
  A fresh stored AI reading of the report prints with its advisory line; without one the paper has no AI section. A
  reading made before the walk is stale after it, so this print has none unless the report is read again.

Figures: the six numbers, the decisions (#39, #27 and #3; notional ₱1,404,979,379, ₱1,152,299,741 and ₱812,705,977,
the cards' own sizing), the ladders, the exposure and the scorecard — view-computed (the report view on the backup
copy of 2026-11-12 19:30 UTC); CFaR and earnings at risk — stored (`proc_marks_group` 2026-11-11); the scorecard
values — stored (`proc_forecast_scores`, `ensemble`, `rrmse_futures`, expanding window). The exposure row's
definition — `openUsdExposure` in `shared/procurement/coverage.ts` ((contracted tonnes − tonnes fixed in pesos + the
unsecured P50 tonnes) × the month's reference USD/t), summed and multiplied by the BSP rate in
`server/procurement/report.ts`; the values after the walk (2,274.5 kt, price-protected 28.0 %) and after the forward
($923.5M) — on screen on the Stage 12 copy; the print — `page.pdf` A4 with the page's own 14 mm margins on that copy
(the three decisions open pages 3, 4 and 5, the third running onto page 6, with 7, 7 and 8 evidence rows; Sources
and methodology from page 10).

### Beat 7 — The AI analyst

- [click] **Price outlook**, Corn in focus, persona Desk (buyer) → the **What the data says** panel at the foot of
  the page; Ctrl+J opens the assistant. The walk does not touch this page, so a reading made before the meeting is
  still fresh here. The top bar makes room for the assistant: at 1440 px its quotes strip folds away while the panel
  is open, and at 1280 px the asset picker and icons also drop to a second line of the bar; both come back when it
  closes.
- **With credits.** If no reading is shown, [click] "Read this page ≈ $… with …". [say] "A plain-English reading of
  the figures on this page. Every figure it cites is checked against the page and the server's own data, and a
  figure that is not there is flagged. It is cached until the data change: a reload shows it without a new call." A
  reading marked "Stale · data changed" was made on other data or under another persona: say so. A page reading
  costs about two US cents; the readings, the chat, the AI reports and the window checks share one monthly cap ($10
  by default).
- **Without credits.** The panel offers Read this page with its estimated cost. Do not press it: a press answers
  "OpenRouter HTTP 402: Insufficient credits. Add more using https://openrouter.ai/settings/credits" with a Retry
  button, and stores a failed attempt, nothing billed (a stored failure never shows on load). The demo database holds two such attempts of 11 November, about
  16:00 UTC (Book; Requirements › Drivers), and no successful reading.
  [say] "The AI reads the figures you have just seen, dated by their data, and is advisory. It is out of credit
  today, and nothing on these pages depends on it."

Figures, stored: `ai_analyses` (2 rows, both `failed`, OpenRouter HTTP 402), `proc_window_checks` (2 rows, both
`failed`); the cap — `DEFAULT_CAP_USD` in `server/ai/assistant/budget.ts`.

## 4. Walking the flow twice

- The flow writes to the demo database for good: #1 ends executed, its contract opens and the audit trail gains its
  rows. A card sent in beat 4 adds a contract (drafted and submitted), an approval and a decision; the forward, once
  submitted, adds an approval, and once executed the hedge is open.
- For a second walk use row #3, the milling wheat cargo DEMO-CT-0013 (25,000 t from Australia, CFR, A$445/t,
  ₱463.8M, requires CFO). It is already escalated: as Head of Procurement the row reads "Escalated — requires CFO";
  the CFO approves and the desk executes.
- After that, rebuild the demo book. This is lighter than the fresh database of `ComProdTODO.md` S12-1, and it
  has not been rehearsed: the clear deletes only the DEMO-tagged rows, so the market history, the public data and
  the forecast record stay. In order:

  ```
  DB_PATH=data/demo.db npm run proc:clear-demo
  DB_PATH=data/demo.db npm run proc:seed-demo
  ```

  The seed builds the FY2027 budgets from the strip itself, for the lines it can price. The December figures (the
  Overview's budget column, the report's landed cost against budget) also need FY2026: build fiscal year 2026 in
  Settings → Procurement policy → Budgets from the strip (admin PIN). Either way only the four futures lines get
  budgets (corn, milling wheat, feed wheat, soybean meal): malt ("no open or approved Barley malt contract from AU":
  malt is budgeted from Australia, while the demo book's two malt contracts come from the EU), sugar (no SRA millsite
  point) and molasses (no domestic price series) are skipped with the reason, and ethanol is bought in. The Overview's
  notes and the report's Notes on the figures print the same malt sentence for the landed cost.
  The Settings form writes rows tagged live, which a later clear keeps; the FY2026 rows on the demo database now
  came from a one-off script at the Stage 9 gate, tagged DEMO. Then the mark (Data Center → Jobs →
  `procurement.mark`), and the decision backtest with the strategy:

  ```
  DB_PATH=data/demo.db npm run proc:strategy -- backtest=yes
  ```

  Approval ids continue after a clear: find DEMO-APR-0001 by its row ("Corn 60,000 t"), never by #1. The audit rows
  and the window checks survive a clear.

## 5. Dated claims

From the release calendar (`proc_release_calendar`) and the stores, as of 13 November 2026. Manila is UTC + 8.

| Manila | UTC | What | What it changes |
|---|---|---|---|
| Wed 11-Nov 01:00 (past) | Tue 10-Nov 17:00 | WASDE-677 and Crop Production | Already stored (`proc_releases`, vintage 677): the report's period reads "WASDE-677 cycle" |
| Tue 17-Nov 04:30 | Mon 16-Nov 20:30 | COT, positions of 10 November (moved from Friday 13 November by Veterans Day) | The demo database holds the report of 3 November (published 6 November). `DB_PATH=data/demo.db npm run macro:refresh -- cot` stores the next one; the cards' positioning moves only with a new strategy run |
| Sat 21-Nov 04:30 | Fri 20-Nov 20:30 | COT, positions of 17 November | As above |
| from Sun 22-Nov | — | Corn's value signal goes stale | A strategy run from that day gates it (section 7) unless newer bars are stored |
| Tue 1-Dec | — | The as-of month becomes December | The window becomes December 2026 to November 2027 and every figure here moves; November cards are past. The first live vintage can be scored once November's closes are stored (`DB_PATH=data/demo.db npm run proc:score`). The December vintage (origin 30 November) must be forecast within December, after the 30 November settles are stored, or that month is skipped for good |
| Fri 11-Dec 01:00 | Thu 10-Dec 17:00 | WASDE-678 and Crop Production | `DB_PATH=data/demo.db npm run proc:data -- source=wasde` stores vintage 678. The 24 hours before a verified release are a blackout: tranches proposed then start after it |
| — | — | SMC's 3Q-2026 17-Q | Not in the release calendar, which tracks no SEC or PSE source. Check it by hand before the meeting: no figure on these pages comes from it |

## 6. Questions the experts may ask

- **Which figures are modeled?** Every client volume: each line's requirement is built from public anchors and
  26 coefficients, six of them flagged Ask SMC (ethanol, bought in, has none); the two Client figure cells of corn
  in July 2027 are the demo book's fictional plan. Also the FOB basis per origin, freight (a Japan proxy × a distance
  factor + a parcel premium), the port and inland charges, the 63.65 budget rate, the budgets built from the strip,
  the cost at risk and earnings at risk, the option marks, the PPV split, the policy bands (a proposal) and the
  approval limits (illustrative). Each carries the Modeled chip. A derivation drawer opens from the requirement
  figures and from the budget rate on the Overview's USD/PHP tile; the cost at risk's 10,000 paths and seed are named
  in the report's Sources and methodology (and, for corn's before-and-after, on Strategy › Evidence). Sourced: the
  CBOT and ICE settles, the BSP rate, the forward mids (indicative), WASDE, PSD, COT, ENSO, PSA, the GAIN reports and
  the IMF series through FRED.
- **What does "futures wins" mean?** No model's error is significantly smaller than the futures curve's at that
  horizon. The gate needs an RMSE ratio against futures below 1, a Diebold–Mariano/HLN p below 0.10 and at least
  24 scored origins. On the demo database every horizon of corn, milling wheat and soybean meal fails it: corn's
  ensemble has 1.22 times the curve's RMSE at three months over 99 origins. So the fan is the curve's own, and no
  forecast tilts a recommendation.
- **Why does every card of the four futures lines read Not validated?** With no forecast tilt allowed, a card is
  validated by its line's decision backtest, which passes only with a saving against ratable whose 95 % interval
  sits above zero and a permutation p below 0.10. Corn −82 PHP/t [−225, +17], p 0.91; milling wheat −196
  [−400, +11], p 0.93; feed wheat −19 [−435, +348], p 0.83; soybean meal +48 [−153, +229], p 0.83. Malt, sugar and
  molasses read Untested: none has a decision backtest (malt has no listed future; sugar and molasses are
  SRA-regulated, ICE No. 11 being only a world reference for sugar and molasses having no free price series). The
  cards still come from that rule, the policy ladder with the signal tilt; the confidence is medium or low.
- **What is the demo book?** A fictional book written by `npm run proc:seed-demo`, every row tagged DEMO: 21
  contracts, 5 hedges, 6 stock counts, 7 suppliers, 6 approvals and 5 recorded decisions. It is never a statement
  about your positions. The market prices it is marked at are stored history, with a dated 6 November snapshot where
  no history exists.
- **What is not built?** Authentication (the persona is a header), roles bound to identities, an ERP connector and
  stock or receipt imports, a hedge-accounting engine (PFRS 9 is a documentation pack), the feed least-cost LP,
  collar and bare-futures proposals, the liquidity and margin clips (no facility size is recorded), demand
  forecasting, the full forecasting mode (Chronos-2, statsforecast, LightGBM, MAPIE; the lite mode stands in, beat
  3), a write-once export of the audit chain and a reader for PSD sugar. Built but empty on the demo database: the
  SRA bulletin (its site refused automated clients) and NASS (no key). No decision has been scored yet
  (`proc_decision_outcomes` is empty) and no forecast override exists.
- **Can we put in our own numbers?** Yes, as CFO or Head of Procurement, from a requirement month or a coefficient:
  Use this as the client figure. It is audited and reversible, and a plan or actual row wins over a modeled one. The
  pages that read the requirement follow at once; the stored cost at risk follows at the next mark.
- **Why are P(cost > budget) and the PPV blank?** Sugar, molasses and malt have no budget, so the group mark holds no
  group budget (the stored mark of 11 November counts 80 of its 91 requirement line-months, seven lines over
  thirteen months, without one: only corn's 2027 budgets existed then; corn's November–December 2026 budgets and
  the other three futures lines' were set after it), and no contract was delivered in FY2026. A blank is a stated reason, never a zero.
- **Is the forecast record backfilled?** No. The scorecard is a rolling-origin backtest with leakage rules. The live
  record starts with the vintages stored on 11 November for the October origin (the screen's "origin Oct ’26",
  stored as 2026-10-31, data through 30 October); the table refuses any update or delete, and nothing is backdated.
- **Can the AI or a model change a recommendation?** A model only through the promotion gate, and none passes. The
  AI never: the window check and the readings are advisory and stored beside the cards.
- **Who can approve what?** Physical purchases: Head of Procurement to ₱320 M, CFO to ₱1.6 B, then the Risk
  Committee. Derivatives and FX: Treasury to ₱320 M, CFO to ₱1.6 B, then the Risk Committee. A policy breach goes to
  the Risk Committee whatever its size. The approver must differ from the maker. All checked on the server.

## 7. Fallbacks

- **OpenRouter out of credit or down.** The AI panels say so (the failure with a Retry button, or the not-configured
  state without a key) and the demo continues. Do not press Retry or Regenerate in the room.
- **The stack is down or a page will not load.** Restart the stack (`docs/DEMO.md`: `-Restart`) and present from
  the `data/visual/` PNGs of `npm run e2e:visual` meanwhile. The procurement pages read only the database: an outage
  of a market feed does not change a figure while you present.
- **A stale value signal.** The cards on screen are the stored run of 12 November and do not change until the
  strategy runs again. A run on or after 22 November without newer bars gates corn's value signal: the stored ZCZ26
  settle is dated 11 November, and a settle more than 10 days old is a stale store (`VALUE_STALE_DAYS`). The chip then
  names the age and the fix, the calendar loses its +1, and the cards rest on carry, positioning and the coverage
  gap. Say exactly that, or refresh first with a free local copy of the market data, then a new run (it renumbers
  the cards):

  ```
  DB_PATH=data/demo.db npm run data:copy-from -- from=data/gold.db confirm=yes
  DB_PATH=data/demo.db npm run proc:strategy
  ```

- **The figures moved.** A refresh, a new run or a new month changes them: read the screen, not this page.

## 8. The online demo

The password-protected tunnel, the demo stack it serves, what a remote guest can and cannot do, and how to end it:
[docs/DEMO.md](../DEMO.md).
