# Commodity Procurement — price forecasting (Stage 8)

Every procurement line with a listed future gets a monthly price forecast, and every forecast has to earn
its place against one benchmark: the futures curve. A rolling-origin backtest scores each method at
every horizon from 1 to 12 months over the whole contract history. A method may shape the fan, and later
a recommendation, only where it beats the futures curve with statistical evidence. Each month's live
forecast is stored once and never changed, then scored against what the month turned out to be.

On the first real histories (section 13) no model beats the futures curve at any horizon. The fan
therefore shows the futures-implied price with bands built from its own past errors, and the page says
so. That is a finding, not a fault: the curve aggregates what the whole market knows, and a buyer who
tilts on a model that cannot beat it pays for the privilege.

## 1. How it fits together

```
contract_bars, proc_releases, macro_series, cot_*        (SQLite, the only store)
        │  TypeScript writes the hand-off; Python never opens the database
        ▼
data/procurement/<database>/<line>/   target · strip · WASDE price · covariates · regimes · manifest
        │  ml/procurement/run.py  backtest | forecast | score  (PROGRESS lines, then one RESULT path)
        ▼
RESULT JSON  ──►  storeResult (one transaction, schema-checked)  ──►  proc_forecast_* tables
        │
        ▼
/api/procurement/forecast/*  ·  /views/outlook  ·  the procurement:forecasts artifact  ·  the Outlook page
```

- **Export** (`server/procurement/forecast/export.ts`, `targets.ts`, `strip.ts`, `covariates.ts`) writes
  the folder atomically before every command, so Python always reads the store as of today.
- **Pipeline** (`ml/procurement/`): `data.py` loads and checks the folder, `benchmarks.py`,
  `models_stats.py`, `models_ml.py`, `ensemble.py` and `conformal.py` forecast, `backtest.py` and
  `score.py` score, `metrics.py` holds every formula, and `run.py` is the command line.
- **Store** (`server/procurement/forecast/repo.ts`, migration `086_procurement_forecast.sql`): runs,
  points, scores, tests, FVA, live vintages (append-only), actuals and live scores.
- **Orchestration** (`server/procurement/forecast/service.ts`): the backtest, the monthly live
  forecast and the scoring of each line, each one export → run.py → store → artifact.

## 2. Targets

- **What is forecast.** `price_usd`: for a delivery month M, the mean of the daily closes dated inside
  M of the contract that covers M, in USD per tonne. The covering contract is the first active month on
  or after M whose contract still trades in M (`tradingCoverMonth`): CBOT grains keep their own month,
  while an ICE No. 11 sugar month moves to the next contract because sugar stops trading the month before
  delivery. The futures strip uses the same rule, so a target and its benchmark always name one contract.
- **A month needs 5 closes** (`MIN_TARGET_BARS`). The blueprint's 10 would delete about a third of the
  months: a contract trades only 9–10 sessions in its own expiry month. A month below the floor inside the
  series is listed as a gap, and the loader refuses a gapped series (naming the months) rather than
  interpolate. A month that has not ended is never a target.
- **Lines.** Corn (ZC), milling wheat (ZW; feed wheat reads the same run), soybean meal (ZM) and sugar
  (SB; molasses and ethanol read it). Malt has no listed future: a cost build-up and the crop-year
  contracting rule price it, so it has no run and no fan.
- **Landed PHP/t** is not a second tournament. The page's landed fan is the USD/t fan pushed through the
  landed-cost formula at the line's budget origin, with the stored legs and the budget USD/PHP rate. FX
  uncertainty belongs to CFaR, and the chart says so.
- **Demand** is not forecast here. A demand forecast can only be scored against actual offtake the
  business records, and the demo holds none, so the Requirements scorecard stays "track record building".

## 3. Origins and windows

- An **origin** is the last day of a month whose target is complete. The first origin is the 96th month
  of the series (`MIN_TRAIN_MONTHS`); at horizon h an origin is scored only once month origin + h is
  observed.
- Two windows on identical origin sets: **expanding** (every month up to the origin) and **fixed** (the
  last 96 months). Every method is forecast at every origin of a horizon; a failed fit is filled with the
  no-change forecast and counted in the warnings.
- On the demo database corn, milling wheat and soybean meal have 197 contiguous months from June 2010:
  102 candidate origins, of which 101 are backtested (the newest is the live origin), scored 101 times at
  h = 1 down to 90 at h = 12. Sugar's ICE history starts in December 2018: 95 months, one short of the
  floor, so it answers "needs 96 months of contract history; 95 available" until November 2026 completes.

## 4. Methods

Lite mode is the only mode built (`env.mode` is always `lite`); the method ids keep their contract names.

| Id | What it is | Lite implementation |
|---|---|---|
| `naive` | no change: the origin month's value | own code |
| `snaive` | the value 12 months before the target month | own code |
| `futures` | the last close on or before the origin of the contract covering the target month | own code |
| `wasde` | USDA's season-average farm price for the target month's marketing year, from the latest vintage public at the origin | own code |
| `ets` | exponential smoothing, damped additive trend, additive seasonality, on log prices | statsmodels ETS, simulated quantiles |
| `theta` | the Theta method | statsmodels ThetaModel with its own intervals |
| `arimax` | SARIMAX(1,1,1)(0,1,1,12) with the as-of covariates as standardised drivers | statsmodels SARIMAX, refit every 12 origins |
| `lgbm` | direct quantile models, one per horizon | xgboost `reg:quantileerror` (the documented LightGBM fallback) |
| `ensemble` | the median of the non-benchmark points, Vincentized quantiles | own code |

Chronos-2, LightGBM, statsforecast and MAPIE are not installed and never imported (see
[LICENSES.md](LICENSES.md)); the page and the view say "lite mode" wherever a method is named.

The **WASDE benchmark** reads only vintages with a publication stamp on or before the origin's last
second. Vintages from April 2010 to April 2019 publish the new-crop price as a range only: the midpoint
is used and flagged `range_midpoint`. A marketing year not yet in any visible vintage takes the latest
year visible, flagged `prior_year`. The backtest's warnings count each basis.

## 5. Leakage contracts

- **Python never opens the database.** It reads only the hand-off folder, where every covariate value
  carries the instant it became public (`available_at`): a series value its stamp plus the catalog's
  publication lag (measured from the stored stamp, so a monthly value stamped on the 1st is never usable
  before its month ends), a WASDE or PSD value its release timestamp, a COT value its release, a
  price-derived value the end of its day.
- **Purge.** A direct h-step model trained at origin month i pairs features at month t with the label
  y(t + h), so it may use only t ≤ i − h: the pipeline drops h − 1 more feature months than a one-step
  model would, and a test pins the count per horizon. The recursive models (ETS, Theta, SARIMAX) are fit
  on y up to month i only.
- **Bands.** Benchmark quantiles come from the benchmark's own past h-step log errors observed before
  the origin; with fewer than 24 of them the no-change forecast's past errors stand in, counted in the
  warnings. Conformal adjustments use only residuals whose target month was observed before the origin.
- **Tests** (`npm run proc:pytest`): a scrambled-target gate (skill vs naive at most +0.05, and at least
  −0.15 so only a broken model trips the floor; the lite ETS form overfits a pure random walk by up to
  −0.09), vintage invariance (a later vintage never changes an earlier origin's forecast), identical
  origin sets across methods, and two runs producing the same bytes.

## 6. Metrics, and the TypeScript mirror

The error is e = y − f (positive: the forecast ran low). Ratios are fractions. A metric with fewer than
three points, or with a non-finite input, is null with its n. Score rows exist per method × window ×
horizon and per bucket (h1, h1–3, h4–6, h7–12, all) with errors pooled over the bucket's horizons.

- Point: ME, % bias, MAE, RMSE, MAPE, sMAPE, WAPE, MASE (seasonal m = 12, in-sample = the first
  origin's training window), RMSSE, Theil's U2 (the textbook form), rRMSE vs futures and skill vs naive
  and vs futures (1 − RMSE ratio), each ratio with a moving-block bootstrap interval (block max(h, 1)
  for a horizon row, 12 for a bucket row).
- Direction: hit rate and the Pesaran–Timmermann test, both on the "move above zero" indicator.
- Distribution: pinball loss over the seven quantiles, CRPS, coverage of the 80 % and 90 % bands,
  Winkler scores and a PIT uniformity test.
- Comparisons: Diebold–Mariano with the Harvey–Leybourne–Newbold correction (squared loss, Newey–West
  lag h − 1; on a bucket row the per-origin mean loss differential over the bucket's horizons, lag = the
  largest horizon − 1) against futures and against no-change, and Giacomini–White on the fixed window.

`shared/procurement/metrics.ts` implements the same formulas for the server and the page;
`ml/procurement/metrics.py` matches it within 1e-9 on a generated parity fixture
(`shared/procurement/__fixtures__/metrics_parity.json`, checked by `metrics.test.ts`).

## 7. The promotion gate

A method **passes** at horizon h only when all three hold (`validationStatus`):

1. rRMSE vs futures below 1;
2. Diebold–Mariano/HLN p below 0.10 against futures;
3. at least 24 scored origins (`MIN_SCORED_ORIGINS`).

The fan shows, at each horizon, the passed method with the lowest rRMSE, else the futures benchmark with
its own bands. A bucket's status is the gate of that bucket's lowest-rRMSE model on its pooled row, so
"failed" never means no model passed: a runner-up may pass while the best-ranked one fails its test.
The page says "futures wins" only for the headline bucket (h1–3) and only when no non-benchmark row of
its leaderboard passes. Reliability is read at h = 6. Below 24 scored origins every skill figure is
withheld (the count is shown) and the line reads "track record building".

## 8. Forecast value added

Per bucket (h1–3, h4–6, h7–12), the MAE of each step of the chain naive → futures → statistical (the
best of ETS, Theta and SARIMAX by MAE in that bucket) → machine learning → ensemble, with the change
against the previous step. A step that adds error shows as a rise: the stairstep says where the
forecasting effort pays and where it does not. Override and committee steps are omitted: no analyst
override exists yet.

## 9. Conformal bands and calibration

Adaptive conformal inference runs per method and horizon (γ = 0.01, targets 80 % and 90 %) and widens or
narrows the 10–90 and 5–95 pairs; the 25–75 pair stays as the model gave it. The backtest writes its
conformal state beside the RESULT (`backtest_price_usd.aci.json`, its SHA-256 stored on the run). A live
forecast continues those streams only when the file on disk still hashes to the stored value. Otherwise
(no stored backtest, a backtest without conformal state, or a sidecar whose hash differs) the live
forecast is refused with state `uncalibrated` (Stage 10): nothing is stored, the month stays open, and the
message names both ways out — store a calibrated backtest (`npm run proc:backtest -- line=<line>`) and
forecast before the as-of's month ends, or pass `uncalibrated=yes` (`npm run proc:forecast -- line=<line>
uncalibrated=yes`; job param `uncalibrated: true`), which uses the models' own bands for that origin for
good and says so in the run's warnings. A line without an origin, or still waiting for settles, gets that
answer first.

## 10. Live forecasts: one vintage per month, never changed

- **The monthly gate.** The origin due on a day is the last day of the previous month. If that origin is
  already forecast the answer is "already forecast for <origin>"; if the store does not yet hold the
  month's last sessions it is "waiting for settles through <origin>" and nothing is stored. A month the
  job missed is skipped for good: an origin is never forecast late or backdated, `force=yes` included,
  and the gate never moves back.
- **Immutability.** `proc_forecast_live` is append-only at the database level: an update or a delete
  aborts, and a second insert of a stored (line, target, method, origin, horizon) is dropped by a
  trigger, so the first vintage is the one that stays, whatever the SQL verb. A forced re-run stores a
  new run whose vintages are all ignored.
- **Provenance per vintage.** `modelVersion` is `<method>@lite(<library versions>)#<12 hex of the run
  parameters>` and `inputHash` is the SHA-256 of the six hand-off files, taken before Python starts.
- **Scoring.** `computeActuals` (the only writer of `proc_forecast_actuals`) stores each completed month's
  target, with its source `contract_bars:<symbol>`; then each vintage whose month has an actual and no
  score goes to `run.py score`: error, absolute and percentage error, pinball per quantile, CRPS, whether
  the 80 % and 90 % bands held, and the PIT. A line with nothing due spawns nothing.

## 11. Running it

```
DB_PATH=data/demo.db npm run proc:backtest -- line=corn                 # about 2 minutes per line
DB_PATH=data/demo.db npm run proc:forecast -- line=corn,milling_wheat   # the monthly live forecast
DB_PATH=data/demo.db npm run proc:score                                 # actuals, then the vintages due
npm run proc:pytest                                                     # the Python tests (lite)
```

- Arguments are `key=value` (npm swallows `--flags` on Windows). `line=` takes a comma list
  (`commodity=` is the same key); without it the commands run corn, milling wheat and soybean meal. The
  jobs (`procurement.backtest`, `procurement.forecast`, `procurement.score`; Data Center → Jobs, or
  `POST /api/procurement/forecast/run`) run every price line, sugar included. `DB_PATH` defaults to the
  real database: set it for the demo.
- **Budgets.** A backtest's `budgetSec` defaults to 1,800 s (job maximum 86,400); the process is
  stopped after twice the budget plus 600 s. A forecast has 15 minutes and scoring 10.
- **One command per line folder.** The three jobs exclude each other inside a server, and a lock file
  (`.forecast.lock`) keeps a command and a job, or two commands, out of the same folder across
  processes. A busy folder answers with the holder's process id and the lock file; a lock left by a
  process that died is cleared on its own. At boot a server fails the forecast runs still marked running
  that a job started (that job died with the previous server) and leaves a command-line run alone until
  it has been running for 73 hours.
- **Python.** The interpreter is `PROC_PYTHON`, else `ml/.venv-proc` (`npm run proc:venv` creates it and
  installs `ml/procurement/requirements.txt`, about 0.4 GB), else the metals pipeline's interpreter. The
  server checks the interpreter before every run. On the development machine the libraries live in the
  user site-packages, so Python must not be started with `-I` or `-s` there.
- **Files.** The hand-off and RESULT files live under `data/procurement/<database file name>/<line>/`
  (gitignored), so two databases never read each other's files.

## 12. Reading the Outlook page

- **Outlook tab.** The fan: six observed months, then the 10–90 % and 25–75 % bands and the median for 12
  months, from the method shown at each horizon; the futures strip beside it; on the landed PHP/t unit,
  the budget line. Under the fan: how often the realised price fell inside the 80 % band in the backtest
  (outcomes counted per origin and horizon), the reliability sentence at h = 6, and the regime at the
  origin (ENSO, the WASDE stocks-to-use tercile, the next WASDE and COT releases).
- **Scorecard tab.** The skill heatmap per horizon (rRMSE and CRPS skill, against futures and against
  no-change; a cell under 24 origins shows its count only; a hatched cell marked "ns" is one the DM test
  does not tell apart from the benchmark at p ≤ 0.10, and "nt" one it was not run on), the h1–3 leaderboard sorted by rRMSE vs futures with its bootstrap interval, DM p and n,
  the FVA stairstep and the hedgehog (the latest 60 backtest vintages and every live vintage against the
  realised path).
- **Why the fan's median is not the futures price.** A benchmark's quantiles are its point times
  exp(the empirical quantile of its own past log errors at that horizon), so the median carries the
  curve's historical median error. Where the curve has run above the outcome, as corn's has at long
  horizons, the median sits under the strip: about 4 % under at 12 months (184 against 192 USD/t for
  October 2027 in the first live vintage). The strip is drawn beside the fan.
- **How to read "futures wins".** No model has earned the right to move a decision at that horizon. The
  value of the module is not a better point forecast: it is knowing, with evidence, which horizons carry
  real information beyond the curve, how wide the honest uncertainty is, and a stored record of every
  forecast that anyone can score.

## 13. What the first real backtests found (2026-11-12, demo database)

Lite mode, expanding window, h1–3 leaderboard (rRMSE vs futures with its 95 % bootstrap interval, DM/HLN p
against futures, 99 origins):

| Line | Best model | rRMSE vs futures | DM p | Gate | Runtime |
|---|---|---|---|---|---|
| Corn | Theta | 1.30 [1.19, 1.50] | < 0.001 | failed at h1–h12 | 110 s |
| Milling wheat | lgbm (xgboost) | 1.12 [0.99, 1.21] | 0.15 | failed at h1–h12 | 113 s |
| Soybean meal | lgbm (xgboost) | 1.31 [1.19, 1.44] | < 0.001 | failed at h1–h12 | 114 s |
| Sugar | — | — | — | needs 96 months; 95 available (Python not started) | 2 s |

The runtime is the whole command (export, Python, store); Python's own share was 93–98 s. Against a
1,800 s budget per line, the lite tournament leaves ample room.

- **Corn.** Every model is significantly worse than the curve at h1–3 (the ensemble 1.32, no-change
  1.44, the WASDE price 2.11). The backtest's warnings disclose the borrowed benchmark bands (354 of
  1,212 points per window), the WASDE basis (253 prior-year points, 36 prior-year range midpoints and
  108 range midpoints), the SARIMAX windows trimmed by up to 3 months until every driver is visible,
  and xgboost keeping a single boosting round at many origins (nothing beat the intercept on the
  purged holdout).
- **Milling wheat.** Closer to the curve but still behind it: no-change 1.11, xgboost 1.12, the
  ensemble 1.14, with DM p between 0.07 and 0.15, so most are not even significantly worse. The WASDE
  price is 1.98.
- **Soybean meal.** No-change 1.30, xgboost 1.31, the ensemble 1.33, all significantly worse than the
  curve; the WASDE price 1.44. SARIMAX ranks last at 2.64 [1.46, 4.03]: it holds its drivers at their
  last as-of value over the horizon (a documented simplification; the drivers are not forecast), and at
  the November 2018 to January 2019 origins the US stocks-to-use driver had just jumped to about two
  standard deviations above its history. Held flat for a year, it carried the h5–h8 forecasts to about
  twice the curve (around 710–770 USD/t against 350). The gate ranks it last and the ensemble's median
  absorbs it, so no decision is touched. It is left as is: a guard chosen after seeing this result
  (clipping a held driver to its training range, say) would have to be judged on origins after it, not
  on this backtest.
- **Sugar.** The ICE contract history on the demo database is 95 complete months; the line answers
  "needs 96 months" until November 2026 completes, then builds a track record from zero.

**The bands are calibrated on average, not at every moment.** At h = 6 the futures benchmark's 90 % band
held 89.6 % of corn's outcomes and its 80 % band 83.3 % (961 of 1,146 outcomes over all horizons, 84 %).
Year by year the picture is uneven: the 2020 bands were narrow (about −19 % / +15 % for corn) and the
2020–21 rally broke through 9 of 12; adaptive conformal inference then widened them (the upper 95 % bound
reached +108 % to +124 % for origins in 2021–2022), and from 2021 on corn's 90 % band held all 64
outcomes. Two things compound there: the empirical error quantiles absorb the rally, and the conformal
radius, built from scores measured against the narrow 2020 bands, adds width on top while γ = 0.01
gives it back slowly over monthly origins (the bound is +53 % in 2026). The empirical bands alone would
have been narrower (corn's half-width about 30–35 % instead of 43–84 % since 2021) but under-covered
the shock years: over the 67 origins from late 2020 with at least 24 past errors of their own, their
90 % band held 52 wheat outcomes and 56 soybean meal outcomes, against 56 and 61 with the conformal step. Neither choice is better everywhere, so the method stays
as specified for this first backtest. Read today's outer bands as conservative; a faster-adapting
variant (a γ suited to monthly origins, or an aggregation over γ) is a follow-up to be judged on origins
after the change.

**The first live vintages (origin 2026-10-31).** `proc:forecast` stored one vintage per line, 108 rows
each (nine methods × 12 horizons), in 34 s for the three lines; a second run answered "already forecast for
2026-10-31" for each and stored nothing; sugar answered "needs 96 months of contract history; 95
available — no live forecast". `proc:score` stored 197 months of actuals per line and found no vintage
due: the first one is scored once November 2026 has ended and its closes are stored. The fan, the
scorecard, the overview's forecast skill and the `procurement:forecasts` artifact were read back on the
demo server and agree on the run, the scored origins (96 at h = 6), the gate and the method shown at
every horizon, the reliability RMSE and the median path.

## 14. Deviations from the blueprint

- Lite mode only: no statsforecast, LightGBM, MAPIE or Chronos-2 code path.
- `price_usd` is the only target run; the landed PHP/t fan is derived from it; no demand target.
- A target month needs 5 closes, not 10 (section 2).
- The USD/t fan carries no budget line: the stored budgets are landed costs, never back-solved to a
  contract price. The budget line is on the landed PHP/t fan.
- The skill grids cover every line with a run (the heatmap's rows are the assets), not one asset.
- The feed least-cost LP (`feed_lp.py` in the blueprint) was not built: Stage 9 descoped it
  (`STRATEGY.md` §5), so no such file exists.
- The Outlook view's `runId` is the backtest whose scorecard the page can show: null for a line with no
  run, a history the pipeline refuses (fewer than 96 months, a gap) or malt. The forecast API's
  `backtestRunId` names the latest succeeded backtest whatever it holds, so for sugar today the view
  answers null while the API names the no-origin run.
