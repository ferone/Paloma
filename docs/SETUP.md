# Real Assets Dashboard: installation and operation guide

This guide is for the fund's operator. The dashboard runs **entirely on one Windows machine**: a local server plus a browser tab. The server only listens on this computer (`127.0.0.1`); it is not reachable from the network.

---

## 1. Requirements

| Component | Version | Notes |
|---|---|---|
| Windows | 10 or 11, 64-bit | |
| Node.js | **22** | Install with [nvm-windows](https://github.com/coreybutler/nvm-windows/releases): `nvm install 22` then `nvm use 22`. |
| Python | 3.11 or newer (3.13 recommended) | [python.org](https://www.python.org/downloads/). Tick "Add python.exe to PATH". Needed only for the machine-learning section and the procurement price forecasts. |
| NVIDIA GPU | Optional | Speeds up part of ML training. Everything works on the CPU without one. |
| Disk | About 2 GB | Code, dependencies, the market-data database and models. |

---

## 2. Install

Open **PowerShell** in the folder that holds the dashboard (the folder containing `package.json`).

```powershell
# 1. JavaScript dependencies
npm ci

# 2. Machine-learning environment (a private Python environment inside ml\.venv,
#    picked up automatically by the dashboard)
py -3 -m venv ml\.venv
ml\.venv\Scripts\python -m pip install --upgrade pip
ml\.venv\Scripts\python -m pip install -r ml\requirements.txt

# 3. Optional, NVIDIA GPU only: replace the CPU build of PyTorch with a CUDA build
ml\.venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cu128 --force-reinstall
```

Check the ML environment with `npm run ml:test`, which should end with "passed".

**Procurement forecasting environment (procurement module only).** The procurement price
forecasts run their own Python pipeline in lite mode (statsmodels, xgboost, pandas, numpy, scipy). Step 2's
`ml\.venv` does not include statsmodels, so the procurement forecasts need this environment, or
`PROC_PYTHON` pointing at a Python that has `ml\procurement\requirements.txt` installed. The dashboard uses
the first interpreter it finds: `PROC_PYTHON`, then `ml\.venv-proc`, then the machine-learning environment
above. That interpreter must import the whole stack, or the forecast is not run and the job says why; the
next one is not tried.

```powershell
# A separate environment, so the machine-learning section stays untouched (about 0.4 GB installed)
npm run proc:venv

# Check it: the procurement Python tests (about 4 minutes)
npm run proc:pytest
```

- `npm run proc:venv` builds `ml\.venv-proc` with the machine-learning interpreter (`ML_PYTHON`, else
  step 2's `ml\.venv`, else Python on the PATH) and installs `ml\procurement\requirements.txt` into it.
  `npm run proc:venv -- dry-run=yes` prints the two commands without running them.
- To use another interpreter, set `PROC_PYTHON` in `.env` to its full path. Do not point `ML_PYTHON` at the
  procurement environment: that moves the machine-learning section too.

> **After changing Node versions** (e.g. upgrading Node), run `npm rebuild better-sqlite3` once.

---

## 3. First start

1. Double-click **`Start Real Assets Dashboard.cmd`**, or run `npm start` in PowerShell.
   - The first start builds the dashboard, which takes about 30 seconds. Later starts are immediate.
   - Your browser opens **http://localhost:3100**.
   - **Keep that window open** while you use the dashboard; closing it stops the server.
2. Go to **Settings** and set up the **admin PIN** the first time you change anything. The PIN protects API keys and settings from anyone else using this computer.
   - It is stored only as a salted hash. If you forget it, run `npm run admin:reset-pin` and choose a new one; saved keys are kept.
3. In **Settings → API keys**, add the keys and press **Test first**, then **Save**. Keys are encrypted on this machine, and the browser only ever shows the last four characters.

| Key | Needed for | Where to get it | Cost |
|---|---|---|---|
| **Databento** | Futures history (spreads, butterflies, seasonality, open interest) | databento.com → Portal → API keys | Pay per download. Every pull is estimated for free first and capped (Settings → Data spend guard). |
| **OpenRouter** | AI Analyst briefs and the on-page assistant | openrouter.ai → Keys | Pay per use. A monthly cap is set in Settings → Assistant. |
| FRED (optional) | Macro series | fred.stlouisfed.org → API key | Free |
| CFTC (optional) | Commitments of Traders positioning; raises the rate limit | publicreporting.cftc.gov → Developer settings → create an App Token. Leave "Callback Prefix" empty and copy the **App Token**, not the secret. | Free |
| USDA NASS Quick Stats (optional, procurement) | US grain stocks and prices for the procurement data; without it that one source is skipped | quickstats.nass.usda.gov/api → request a key (by e-mail) | Free |

---

## 4. Market data

**Option A: start from the delivered database (recommended).** Copy the delivered `data\gold.db` into the `data\` folder *before* the first start. It already contains:
- the full futures history: gold, silver, copper, platinum and palladium from 2010, bitcoin from 2017, and the micro contracts;
- open-interest history;
- the macro, COT and ETF history;
- the trained models.

Keys saved on another machine do not travel: they are encrypted with that machine's key file. Enter your own keys in Settings.

**Option B: download it yourself.** In **Data Center → Databento**, press **Estimate** (free), then backfill:
- **History:** about $8 for prices and about $7 for open interest across all products, at the time of writing.
- **Yahoo, FRED and CFTC data:** free. They load with **Data Center → Jobs → Run**.

**Keeping data current:** the **daily scheduler** is on by default.
- It runs on weekdays at 22:30 UTC, after the CME close: prices, macro and COT, the Databento incremental pull, the quant engine, ML scoring and the NAV snapshot.
- With the procurement module on, the same run also refreshes the procurement data and, after the ML scoring, scores the procurement forecasts, makes the month's live forecast, runs the daily mark and the strategy (the full order is in [procurement/README.md](procurement/README.md) §6).
- A schedule saved before the procurement jobs existed keeps its own list. Under **Data Center → Jobs → Daily schedule**, tick `procurement.data.refresh`, `procurement.score`, `procurement.forecast`, `procurement.mark` and `procurement.strategy`, in that order: each tick goes to the end of the list, and the list runs in its saved order (untick and tick again to move a job to the end).
- The Databento part is capped at $1 per day.
- Change or disable it in **Settings → Daily refresh**. It runs only while the dashboard server is running.

**Procurement data (procurement module).** The module reads its own public sources, all free: IMF prices through FRED, USDA freight, WASDE, FAS PSD, NASS and the GAIN reports, the BSP and ECB peso rates, NOAA ENSO, the PSA and the SRA sugar bulletin. The scheduler refreshes them each night (`procurement.data.refresh`); to load them by hand:

```powershell
npm run proc:data                                 # every source that is due
npm run proc:data -- source=wasde backfill=yes    # once: the WASDE history from 2010
```

- Each source keeps its own cadence; `force=yes` ignores it. Every source and how to check it: [procurement/DATA_SOURCES.md](procurement/DATA_SOURCES.md).
- The procurement price forecasts also need at least 96 months of futures history for a line (corn, wheat and soybean meal come from the Databento history).

### A demo database for the procurement module

The procurement demo runs on its own database, `data\demo.db`, with a fictional book. The real `data\gold.db` is never seeded. In PowerShell, set `DB_PATH` once; it holds for that window only, and every command below then uses the demo database:

```powershell
$env:DB_PATH = "data\demo.db"

# 1. Market history from the real database (free, local; without confirm=yes it is a dry run)
npm run data:copy-from -- from=data/gold.db confirm=yes

# 2. The public procurement data, then the fictional book
npm run proc:data
npm run proc:seed-demo

# 3. Forecasts and recommendations (needs the procurement forecasting environment, section 2)
npm run proc:backtest
npm run proc:backtest -- kind=strategy
npm run proc:forecast
npm run proc:strategy

# 4. The dashboard on the demo database
npm start
```

- Close the window, or run `Remove-Item Env:DB_PATH`, to go back to the real database. Without `DB_PATH` every procurement command uses `data\gold.db`, except the seed, its undo and the copy, which refuse it.
- The forecast backtests take about two minutes per line (corn, milling wheat and soybean meal); the decision backtest and the strategy take seconds.
- The seed (`npm run proc:seed-demo`) and its undo (`npm run proc:clear-demo`) refuse `gold.db` and an unset `DB_PATH`; there is no override. The clear keeps the audit trail.
- The copy never brings the Databento spend ledger, the settings or the saved keys, and refuses the real database as its target. The demo database then holds Databento history, so save a schedule for it without `marketdata.databento.incremental` (**Data Center → Jobs → Daily schedule**), or the nightly run would pay for days the real database already pulls.
- `npm start` serves port 3100 like the dashboard itself: stop the dashboard first. For a procurement-only demo, add `$env:MODULES = "procurement"` before it.
- What the demo book holds and the walk-through: [procurement/README.md](procurement/README.md) §7.

---

## 5. Daily use

| Area | What it does |
|---|---|
| Overview | NAV, allocation, markets strip, top opportunities, macro regime, ML signal |
| Portfolio | Ledger (manual entry or CSV import), holdings with FIFO lots, performance and risk, physical vault |
| Investor report | Printable factsheet (Ctrl+P → Save as PDF) |
| Markets | Prices, term structure, ETFs, technicals, comparison, liquidity |
| Quant Lab | Scanner (QT rank, tiers, verdicts), spreads and flies, seasonality, relative value, backtests |
| Macro & AI | Macro dashboard, positioning, correlations, AI Analyst (reports saved per asset with date and model) |
| Intelligence | 20-day direction models per asset, with walk-forward validation. A model is used only if it passes every check. |
| Procurement › Overview | Per input: requirement, cover against policy, landed cost against budget, PPV, cost at risk and the next action |
| Procurement › Requirements | Tonnes by business unit and month, where they come from, and the client's own figures |
| Procurement › Price outlook | The price fan against the futures curve, with its scored track record |
| Procurement › Strategy | When and how to buy or hedge, landed cost by origin, and the backtest behind the rules |
| Procurement › Book | Contracts, hedges, coverage and marks, approvals, the audit trail and the policy |
| Procurement › Committee report | The month's printable report for the CFO and the Risk Committee (**Download PDF**) |
| Data Center | Downloads (CSV/JSON), Databento, job status |

- **The assistant** is available on every page through the "Ask" button or **Ctrl+J**. It knows what is on screen and explains the platform's terms and rules.
- **Training a model:** Intelligence → **Train**. It takes about 5–12 minutes per asset on the full history since 2001. **Settings → ML compute** chooses Auto (recommended), GPU or CPU.
- **Modules:** **Settings → Modules** switches the Fund and the Procurement modules on or off (admin PIN); both run by default. A module switched off keeps its data. See [procurement/MODULES.md](procurement/MODULES.md).
- **Procurement:** what each page shows, the chips and the daily jobs are in [procurement/README.md](procurement/README.md); the ideas behind the figures in [procurement/CONCEPTS.md](procurement/CONCEPTS.md). The persona picker in the top bar is a demo role, not a login.

---

## 6. Start automatically with Windows (optional)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1          # install
powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1 -Remove  # remove
```

- The server then starts at logon, without opening a browser. Open **http://localhost:3100** when you need it; the log is in `data\server.log`.
- Don't also double-click the start file while the startup task is running: both use port 3100.

---

## 7. Backup and restore

Back up these **two files together**, ideally daily:

| File | Contains |
|---|---|
| `data\gold.db` (plus `gold.db-wal` if present) | Ledger, prices, reports, models, encrypted keys, settings |
| `data\secret.key` | The machine key that decrypts the saved API keys |

- **Best practice:** stop the server (close its window) before copying, so the database is consistent.
- **If `secret.key` is lost:** everything except the saved API keys is fine. Settings shows "Re-enter key", and you enter the keys again.
- **Restore:** stop the server, put both files back in `data\`, and start again.

---

## 8. Updating to a new version

1. Stop the server.
2. Replace the program files, keeping your `data\` folder (or `git pull`).
3. Run `npm ci`.
4. If `ml\requirements.txt` changed, run `ml\.venv\Scripts\python -m pip install -r ml\requirements.txt`.
5. Start again. The dashboard rebuilds itself when the source changed, and database migrations apply automatically.

An open browser tab reloads itself once if it was showing the old version.

---

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| Page does not load | The server window must be open. Use **http://localhost:3100**, or 5173 in developer mode. |
| "Port 3100 already in use" | Another copy is running (perhaps the startup task). Close it, or start on another port: in PowerShell `$env:PORT = 3300; npm start` (3200 is taken on this machine by the online demo's gate). |
| A key test fails | Re-paste the key without spaces, and check the provider account has credit. |
| Intelligence says Python is unavailable | Install step 2. Or point to an interpreter with `setx ML_PYTHON "C:\path\to\python.exe"`, then restart. |
| GPU not detected (Settings → ML compute) | Install the CUDA build of PyTorch (step 2.3) and update the NVIDIA driver. Auto mode falls back to the CPU anyway. |
| Errors mentioning `better-sqlite3` after a Node change | `npm rebuild better-sqlite3` |
| Forgot the admin PIN | `npm run admin:reset-pin` |
| "Integration not configured" | Add the key in Settings → API keys. It takes effect immediately, with no restart. |
| "Commodity Procurement is switched off" on the procurement pages | Switch it on in **Settings → Modules** (admin PIN), or set `MODULES` in `.env` and restart; a choice saved in Settings wins over `.env`. |
| The procurement forecast answers "*line*: not forecast — … store a calibrated backtest" | A live forecast needs a calibrated backtest of its line. Run `npm run proc:backtest -- line=corn` (the line it names), then `npm run proc:forecast` before the month ends: a month's forecast is never made late. Or `npm run proc:forecast -- line=corn uncalibrated=yes` stores that month's forecast with the models' own bands, for good. |
| "No Python interpreter found for the procurement pipeline", or "cannot import the lite forecasting stack" | Run `npm run proc:venv`, or set `PROC_PYTHON` in `.env` to a Python 3 that has `ml\procurement\requirements.txt` installed. |
| An AI reading or a window check fails with "OpenRouter HTTP 402: Insufficient credits" | The OpenRouter account has run out of credits: add credits at openrouter.ai/settings/credits. The dashboard's own monthly cap (**Settings → Assistant**) is a separate limit. |
| "Refusing to seed …: set DB_PATH=data/demo.db" | The demo seed never writes the real database. Run `$env:DB_PATH = "data\demo.db"` first (section 4). |
| Python stops with code 0xC0000374, or tests or a backtest crash, while Task Manager shows free RAM | Windows has run out of commit memory (RAM plus the page file), not of RAM. Before a heavy run, check the free commit in kilobytes with `(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory`; close other heavy programs (another project's dev server once held 13.5 GB) or enlarge the page file. Do not run the test suite, a build and the browser tests at the same time. |

---

## 10. Security notes

- **Local only:** the server listens only on this computer. The browser reaches it at `localhost`.
- **Keys:** encrypted at rest (AES-256-GCM) with `data\secret.key`. Changing keys, models, budgets and fund settings requires the admin PIN, and so do the procurement policy, budgets, plan volumes and landed-cost parameters.
- **Data leaving this machine:** only the requests to Databento, OpenRouter, FRED, CFTC and Yahoo. The AI features send a compact summary of the page you are viewing, never keys.
- **Procurement module:** its data refresh also downloads public files from USDA, the BSP, the ECB (through Frankfurter), NOAA, the PSA and the SRA, and sends them nothing about the book. Its personas are demo roles chosen in the browser, not logins: anyone at this computer can pick any of them.
- **AI and model output:** advisory only. It never places trades.

---

## 11. Running on Ubuntu (Linux)

The program is the same on Linux; only the setup commands differ.

1. **Tools:** `sudo apt install -y git build-essential python3 python3-venv python3-pip` (the build tools compile the SQLite driver). Node 22 through nvm: install nvm from https://github.com/nvm-sh/nvm, then `nvm install 22 && nvm use 22`.
2. **Code:** clone the repository, then `npm ci` inside it.
3. **Data:** put `gold.db` and `secret.key` in `data/` (and `demo.db` for the procurement demo); copy your `.env`. Keys saved in Settings decrypt only with the same `secret.key`. Then `chmod 600 .env data/secret.key`.
4. **Python:** `python3 -m venv ml/.venv && ml/.venv/bin/pip install -r ml/requirements.txt` for the metals ML (pip installs the CPU build of torch unless you pick a CUDA wheel), and `npm run proc:venv` for the procurement forecasting stack. `ML_PYTHON` and `PROC_PYTHON` in `.env` override the interpreters.
5. **Browser tests:** `npx playwright install --with-deps chromium`.
6. **Check:** `npm run typecheck && npm test`, then `npm run dev` and open http://127.0.0.1:5173.
7. **Differences from Windows:** `key=value` arguments still work (flags work too on Linux). The PowerShell helpers (Section 6's autostart, `scripts/demo/register-gate-task.ps1`) are Windows-only: use a systemd user service or cron instead. The commit-memory row in Troubleshooting is Windows-specific. `npm run data:import-cf` reads the sibling CommodityFutures checkout: set `CF_DATA_DIR` to its `data` folder.
8. **Copying a running database:** take a consistent copy with SQLite's backup (for example `sqlite3 data/gold.db ".backup data/gold-copy.db"`) or stop the server first; a bare file copy of a live database can miss the `-wal` file's pages.
