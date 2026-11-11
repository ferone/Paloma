# Commodity Procurement — data sources (Stage 7)

Where every external number of the procurement module comes from, when it becomes usable, how
it is refreshed and how to check it. Written for a CFO's analyst and for a developer. The source
of truth is the code: the catalog `shared/procurement/series.ts`, the adapters in
`server/procurement/data/*.ts`, the store `server/procurement/data/repo.ts` and migration
`server/db/migrations/085_procurement_data.sql`. Where this page and a module header disagree,
the header wins.

Every source here is public and free. None needs a key except USDA NASS Quick Stats (optional).
Nothing on this page spends Databento quota.

## 1. How the data layer works

**Two stores.**

| Store | What it holds | Key |
|---|---|---|
| `macro_series` | Dated scalar series: one value per series and date (prices, freight, FX, inventories, ENSO, the derived basis). The procurement catalog names them; the table is shared with the Macro pages. | (series id, date) |
| `proc_releases` | Publications that are revised: WASDE, FAS PSD, NASS. One value per series, effective date AND vintage, so a revision never overwrites what an earlier publication said. | (source, series key, effective date, vintage) |
| `proc_documents` | Fetched PDFs with their extracted text (GAIN reports, the SRA bulletin). | document key, with the file's SHA-256 |
| `proc_release_calendar` | Scheduled publications (WASDE, Crop Production, COT, ENSO, Pink Sheet, FAO index). | (source, report, release instant) |

**The leakage contract.** A value may be used by a forecast or a backtest only from the moment it
was public. Each store carries that moment:

- a series value dated `d` is usable from `d + publicationLagDays` (the catalog's lag per series,
  `availableAt()` in `shared/procurement/series.ts`);
- a release value is usable from its `pub_timestamp`, an instant in UTC. `readReleases(key, { availableAt })`
  answers, per effective date, the latest vintage published on or before that instant. A bare
  date as the cut means the START of that day, so a 17:00 UTC release is not visible on its own
  release date.

**One network door.** Every request goes through `procFetch` (`server/procurement/data/http.ts`):

- `OFFLINE=1` → no request is made; the source reports `skipped (offline)`.
- Redirects are followed by hand. A redirect to USDA's apology page, a "not yet available" body,
  an HTML page where a file was expected, and a 404 of a release file all mean **not released**,
  never data.
- Requests to one host are spaced (usda.gov 1 s, psa.gov.ph 1 s, bsp.gov.ph 2 s).
- Each host is sent the client name it accepts. usda.gov refuses anything but a browser string.
  FRED and BSP refuse a claimed browser that is not one, so they get the plain client name
  (`PLAIN_UA_HOSTS`). Keys travel only in query strings and are masked in every error message.

**Nothing is invented.** A parser that cannot trust a file throws and nothing of that file is
stored. A withheld or blank value is skipped and counted, never stored as zero. A missing source
is an explicit state on the page that needs it.

## 2. Refreshing

One job, `procurement.data.refresh`, runs every source in a fixed order. It is in the default
schedule after `macro.refresh` (22:30 UTC on weekdays) and can be started from Data Center → Jobs
or from the command line. It skips itself when the module is switched off.

```bash
npm run proc:data                                   # every source that is due
npm run proc:data -- source=fred,agtransport        # only these
npm run proc:data -- source=wasde backfill=yes      # the WASDE history from 2010-04 (≈ 80 s the first time)
npm run proc:data -- force=yes                      # ignore the cadence
npm run proc:data -- source=fred since=2024-01-01   # start an incremental source at a date
npx tsx server/procurement/cli.ts status            # one row per source: last attempt, age, rows stored
npx tsx server/procurement/cli.ts calendar days=30  # the upcoming releases
```

Set `DB_PATH` to choose the database (`DB_PATH=data/demo.db npm run proc:data`); every command
prints the database it reads or writes first. The command line is strict: an unknown key, an
empty `source=`, an unknown source id or a flag value other than `yes`, `no`, `true`, `false`, `1` or `0` is
refused before anything runs, so a misspelt `sources=` never refreshes everything. It exits with code 1 when a
selected source failed. Unlike a run started from Data Center → Jobs, a command-line run writes
no job record, so the Data Center's "Last refresh" column keeps naming the last job run.

| Source id | Cadence | Network | What a run does |
|---|---|---|---|
| `fred` | 24 h | yes | Nine FRED series, incremental from the latest stored date. |
| `agtransport` | 24 h | yes | Three USDA agtransport datasets, seven series. |
| `bsp` | 24 h | yes | The BSP daily peso rate, the trailing 13 months. |
| `frankfurter` | 24 h | yes | The ECB reference cross USD/PHP, incremental. |
| `noaa` | 168 h | yes | The ENSO indices ONI and RONI, whole history. |
| `psa` | 168 h | yes | Seven PSA OpenSTAT tables. |
| `sra` | 168 h | yes | The SRA millsite bulletin (PDF). |
| `wasde` | 24 h | yes | The previous and the current month's WASDE file. |
| `psd` | 168 h | yes | The FAS PSD bulk files for grains and oilseeds. |
| `nass` | 168 h | yes | NASS Quick Stats levels (needs the key). |
| `gain` | 168 h | yes | The Philippine GAIN reports (PDF text). |
| `derived` | 24 h | no | The Gulf basis, recomputed from stored legs. Runs offline too. |

**Cadence.** A source whose last run ended `ok` less than its cadence ago is skipped unless
`force=yes`. The cadence is read with a margin of a tenth of it, at most two hours, so a daily
source is due again after 22 hours and a weekly one after 166 hours: the scheduled job, which
starts at about the same minute each weekday, always finds a daily source due. A source whose
last run was partial, failed, or skipped by its adapter (the NASS key missing, not released yet)
is due at once. Naming a source does not bypass the cadence; `force=yes` does, and so does
`backfill=yes` for WASDE.

**Options.**

| Option | Effect |
|---|---|
| `force=yes` | Ignores the cadence. FRED re-reads from 1990, Frankfurter from 1999 (about 28 requests), the WASDE backfill re-reads stored files; agtransport, BSP, NOAA, PSA, SRA, PSD and NASS read the same as usual. GAIN re-downloads its reports (about 5.6 MB) only when it is named: `source=gain force=yes`. |
| `backfill=yes` | WASDE only: the history from April 2010 instead of the last two months. Not held back by the cadence; the backfill skips the files it already stores. |
| `since=YYYY-MM-DD` | Starts FRED (`cosd`), agtransport and Frankfurter at that date and the WASDE backfill at that month. It must be a calendar date no later than today's UTC date (in Manila, UTC+8, that is yesterday's date until 08:00); a later date is refused before anything runs, with exit code 1 or a 400 from `POST /api/procurement/data/refresh`. |

`OFFLINE=1` skips every network source before its adapter is called; `derived` still runs.

**States.** Each source ends in one of four:

| State | Meaning | Counts as fresh |
|---|---|---|
| `ok` | The adapter wrote what the publisher serves. | yes |
| `partial` | Some of it failed: one series of several, a file the site refused today, the SRA bulletin not reachable. | no — it is due again on the next run |
| `failed` | The source threw. The other sources still run. | no |
| `skipped` | Offline, fresh within its cadence, the NASS key missing, or not released yet. | no change |

The job fails only when every selected source failed. Its summary reads
`procurement data: A ok, B partial, C failed, D skipped — ` followed by one short part per source.
The last attempt of each source (time, state, a summary of at most 500 characters, last
successful time) is kept in settings under `procurement.data.lastRun.<id>` and shown by
`GET /api/procurement/data/status` (with the NASS and GAIN notices on their sources) and the
`status` command. A skip by the cadence or by `OFFLINE=1` is not an attempt: it leaves that
record as it is (a source with no record gets a first, `skipped` one), so a partial source is
still retried after an offline night, and the Drivers tab keeps quoting the run that left a
series empty.

## 3. Source by source

Lag = days after the stored date stamp before the value may be used (`SERIES_LAG_DAYS` in the
catalog). A monthly value is stamped on the first of its month, so its lag holds the month itself
plus the publisher's delay: a value stamped the 1st is never usable before its month has ended.
The figures respect what the first live pull observed (October's IMF and PSA prices were not out
41 days after their stamp).

### 3.1 FRED — IMF commodity prices, freight and grain PPIs, Gulf diesel (`fred`)

| | |
|---|---|
| Endpoint | `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<id>&cosd=<from>` (no key); the keyed JSON API `https://api.stlouisfed.org/fred/series/observations` when `FRED_API_KEY` is set |
| Adapter | `data/fredSeries.ts`, through the macro domain's `fetchFredSeries` |
| Stored as | `macro_series`, source `fred` |
| Check | `GET /api/procurement/data/series/PMAIZMTUSDM` |

| Series id | What | Unit | Frequency | Lag | History stored |
|---|---|---|---|---|---|
| `PMAIZMTUSDM` | IMF maize, US No. 2 yellow, FOB Gulf | USD/t | monthly | 60 | 1992-01 → |
| `PWHEAMTUSDM` | IMF wheat, US No. 1 HRW, FOB Gulf | USD/t | monthly | 60 | 1992-01 → |
| `PSMEAUSDM` | IMF soybean meal | USD/t | monthly | 60 | 1992-01 → |
| `PSUGAISAUSDM` | IMF sugar, ISA daily price | ¢/lb | monthly | 60 | 1992-01 → |
| `PPOILUSDM` | IMF palm oil | USD/t | monthly | 60 | 1992-01 → |
| `PRICENPQUSDM` | IMF rice, Thai 5 % | USD/t | monthly | 60 | 2010-05 → |
| `PCU483111483111` | PPI deep-sea freight | index | monthly | 50 | 1990-01 → |
| `DDFUELUSGULF` | US Gulf No. 2 diesel | USD/gal | daily | 10 | 2006-06-14 → |
| `WPU012` | PPI grains | index | monthly | 50 | 1990-01 → |

A series that answers zero observations is an error, never a fresh source: FRED sometimes
answers an outage notice with status 200. `PBARLUSDM` (US feed barley) is owned by the Macro
catalog and is never written here. Terms: FRED data is free to use with attribution to the
original source (IMF, BLS, EIA); the series page is the citation.

### 3.2 USDA agtransport — ocean freight and bunker (`agtransport`)

| | |
|---|---|
| Endpoint | Socrata: `https://agtransport.usda.gov/resource/<dataset>.json?$order=<date field> DESC&$limit=5000` (paged with `$offset`) |
| Adapter | `data/freight.ts` |
| Stored as | `macro_series`, source `agtransport` |
| Check | `GET /api/procurement/data/series/FRT_GULF_JAPAN` |

| Series id | Dataset · field | Unit | Frequency | Lag | History stored |
|---|---|---|---|---|---|
| `FRT_GULF_JAPAN` | `kuwq-7w23` · `gulf_to_japan` | USD/t | monthly | 45 | 1996-01 → |
| `FRT_PNW_JAPAN` | `kuwq-7w23` · `pnw_to_japan` | USD/t | monthly | 45 | 1996-01 → |
| `FRT_IDX_GULF_VESSEL` | `8uye-ieij` · `gulf_vessel` | index | weekly | 7 | 2002-08-28 → |
| `FRT_IDX_PACIFIC_VESSEL` | `8uye-ieij` · `pacific_vessel` | index | weekly | 7 | 2002-08-28 → |
| `FRT_IDX_BARGE` | `8uye-ieij` · `barge` | index | weekly | 7 | 2002-08-28 → |
| `BUNKER_VLSFO` | `4v3x-mj86` · `vlsfo_fuel_oil_imo_2020_grade_0_5` | USD/t | daily | 10 | 2019-10-07 → |
| `BUNKER_MGO` | `4v3x-mj86` · `marine_gas_oil` | USD/t | daily | 10 | 2019-01-29 → |

This adapter only ingests. Freight to Manila is priced by the landed-cost module from
`proc_freight_routes` (the Japan proxy × a distance factor + a parcel premium), flagged Modeled.
USDA data is public domain.

### 3.3 BSP — the daily peso-dollar rate (`bsp`)

| | |
|---|---|
| Endpoint | `https://www.bsp.gov.ph/statistics/external/day99_data.aspx` (an HTML export of the BSP worksheet) |
| Adapter | `data/fx.ts` (`parseBspDay99`, `refreshBsp`) |
| Stored as | `macro_series` id `USDPHP_BSP`, source `bsp`, ₱ per US$, daily, lag 1 (public at the end of its own day) |
| History | The page shows the trailing 13 months only; history accumulates from the first run |
| Check | `GET /api/procurement/data/series/USDPHP_BSP` |

This is the booking rate. The FX resolver (`server/procurement/fx.ts`) prefers it over Yahoo
`PHP=X` (indicative) and the ECB cross, and the source label travels with every converted
figure. The parser reads the day column by its `Date` label and refuses a page it cannot read
with fewer than 20 rates (a layout alarm), a rate on an impossible day, or a non-numeric cell.

### 3.4 ECB reference cross — USD/PHP (`frankfurter`)

| | |
|---|---|
| Endpoint | `https://api.frankfurter.dev/v1/<from>..<to>?base=USD&symbols=PHP`, at most 365 days per request |
| Adapter | `data/fx.ts` (`refreshFrankfurter`) |
| Stored as | `macro_series` id `USDPHP_ECB`, source `frankfurter`, daily, lag 1, from 1999-01-04 |

The third FX fallback and the long history. The run summary counts points written; a range that
starts on a holiday repeats the previous business day, so the stored count is slightly lower.

### 3.5 NOAA — ENSO (`noaa`)

| | |
|---|---|
| Endpoint | `https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt` and `RONI.ascii.txt` |
| Adapter | `data/enso.ts` (`parseOniAscii`, `ensoState`) |
| Stored as | `macro_series` ids `ENSO_ONI`, `ENSO_RONI`, source `noaa`, °C, from 1950 |

A three-month season is stored on the first of its centre month (`ASO 2026` → `2026-09-01`). The
lag is 70 days from that date: about 60 days until the season's last month closes and about 10
days until NOAA posts it. `ASO 2026` is usable from 2026-11-10 and never inside its own window.
Phases: ONI ≥ 0.5 El Niño (≥ 1.5 strong), ≤ −0.5 La Niña (≤ −1.5 strong), else neutral.

### 3.6 PSA OpenSTAT — farmgate prices and animal inventories (`psa`)

| | |
|---|---|
| Endpoint | PxWeb: POST to `https://openstat.psa.gov.ph/PXWeb/api/v1/en/<table>` with the pinned selection and `response: { format: 'json-stat' }` |
| Adapter | `data/psa.ts`, client and parser in `data/pxweb.ts` |
| Stored as | `macro_series`, source `psa` |
| Check | `GET /api/procurement/data/series/PH_CORN_FARMGATE_YELLOW` |

| Series id | Table | Unit | Frequency | Lag | History stored |
|---|---|---|---|---|---|
| `PH_CORN_FARMGATE_YELLOW` | `DB/2M/NFG/0032M4AFN01.px` (Commodity 3) | PHP/kg | monthly | 80 | 2010-01 → |
| `PH_SWINE_INV_TOTAL` | `DB/2E/LP/INV/NEW/0032E4FINS0.px` (Classification 0) | heads | quarterly | 45 | 2010-01 → |
| `PH_SWINE_INV_COMMERCIAL` | same table (Classification 3) | heads | quarterly | 45 | 2010-01 → |
| `PH_BROILER_INV` | `DB/2E/LP/INV/NEW/0042E4FINC2.px` (Animal Type 1) | heads | quarterly | 45 | 2010-01 → |
| `PH_LAYER_INV` | same table (Animal Type 2) | heads | quarterly | 45 | 2010-01 → |
| `PH_HOG_FARMGATE` | `DB/2M/NFG/0032M4AFN12.px` (Type 3) | PHP/kg | monthly | 80 | 2025-01 → |
| `PH_BROILER_FARMGATE` | same table (Type 4) | PHP/kg | monthly | 80 | 2025-01 → |

The format asked for is JSON-stat 1.x on purpose: PSA's `json-stat2` answer declares the full
cube and serves a single value. The parser checks the value count against the cube and refuses
that answer.

These series, ENSO and the SRA composite feed the Drivers tab of the Requirements page. A panel
shows what is stored up to the as-of, by stored date. A series that is not shown is named in one
sentence: not loaded yet (with the command), a refresh that ran and stored nothing (with that
run's own summary and no command — the SRA case today), or no point on or before a pinned as-of.
Milling wheat, malt and ethanol have no free driver series and say why.

### 3.7 SRA — domestic sugar millsite price (`sra`)

| | |
|---|---|
| Endpoint | The homepage `https://www.sra.gov.ph/` names the current bulletin under `/view_file/millsite_prices/<token>`; the bulletin is a PDF with a text layer |
| Adapter | `data/sra.ts` |
| Stored as | `macro_series` id `PH_SUGAR_MILLSITE_COMPOSITE`, source `sra`, PHP/t (the composite PHP/LKg × 20), weekly, lag 10; the bulletin text in `proc_documents` |

A soft source: any failure except offline is reported as `sra: not loaded — <reason>` and
nothing is written, series and document together. The site sits behind a firewall that refused
automated clients on 2026-11-11, so the series is empty today and the pages show the stated
empty state: domestic sugar is managed by contract and storage, ICE No. 11 is the world
reference. A slashed numeric date in the bulletin is refused rather than read month-first.

### 3.8 USDA WASDE — world supply and demand (`wasde`)

| | |
|---|---|
| Endpoint | Monthly files `https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-<YYYY-MM>.csv` (from 2021-01), two zip archives for 2010-04 → 2020-12, the release-day file `https://www.usda.gov/oce/commodity/wasde/wasde<MMYY>.xml` |
| Adapter | `data/wasde.ts` |
| Stored as | `proc_releases`, source `wasde`, report `WASDE` |
| Check | `GET /api/procurement/data/releases/wasde/latest` |

- **Series key** `WASDE:<commodity>:<region>:<attribute>`, labels as published: US tables `Corn`,
  `Wheat`, `Meal, Soybean`, `Oilseed, Soybean`; world tables `Corn`, `Wheat`, `Soybean Meal`.
  Attributes are the balance-sheet lines (Beginning Stocks, Production, Imports, the uses,
  Exports, Ending Stocks, Avg. Farm Price) plus a derived `StocksToUse` ratio.
- **Vintage** = the WASDE number (`677`). **Effective date** = the start of the marketing year
  the value is about (corn and soybeans 1 September, wheat 1 June, soybean meal 1 October). One
  report carries three marketing years of every line.
- **Publication stamp** = the release date at 17:00 UTC (12:00 in Washington in winter; later
  than the true moment in summer, never earlier).
- **History**: 197 vintages, 481 (April 2010) → 677 (November 2026). Three months have no report:
  October 2013, January 2019 and October 2025 (US government shutdowns).
- The daily run re-reads the previous and the current month. Before a verified release instant
  it reports `not released yet (next …)` and asks nothing more; on the release day it probes the
  XML file. A re-issue that replaces the original file (`-V2`, as in May and June 2026) is read;
  a re-issue posted beside a surviving original is not looked for.
- From April 2010 to April 2019 the new-crop season-average farm price was published as a range.
  It is stored as `Avg. Farm Price - High` and `- Low`; no midpoint is stored.

Unit conversion happens where the number is used: corn and wheat are million bushels and $/bu,
soybean meal is thousand short tons and $/short ton, world tables are million tonnes.

### 3.9 USDA FAS PSD — country balances (`psd`)

| | |
|---|---|
| Endpoint | Bulk zips `https://apps.fas.usda.gov/psdonline/downloads/psd_grains_pulses_csv.zip` and `psd_oilseeds_csv.zip` (no key). `psd_alldata_csv.zip` (10 MB, the only file with sugar) is not read by the refresh, so PSD sugar is absent |
| Adapter | `data/psd.ts` |
| Stored as | `proc_releases`, source `psd`, report `PSD` |
| Check | `GET /api/procurement/data/releases/psd/corn?country=RP` |

- Commodities kept: corn `0440000`, wheat `0410000`, soybean meal `0813100`, barley `0430000`,
  sugar `0612000`. Countries: Philippines `RP` and United States `US` (PSD codes).
- **Series key** `PSD:<commodity code>:<country>:<attribute>`; **effective date** = 1 January of
  the market year; **vintage** = `YYYY-MM`, the month PSD last set the value.
- **Publication stamp** = the verified WASDE release instant of that month when the calendar
  holds one, else the 13th at 00:00 UTC. The fallback can be up to two days early when a WASDE
  slips past the 12th (November 2025 was released on the 14th).
- `psdBalance(code, country, asOf)` answers the balance per market year as it was known at a date.

### 3.10 USDA NASS Quick Stats — US stocks and a malting-barley price (`nass`)

| | |
|---|---|
| Endpoint | `https://quickstats.nass.usda.gov/api/api_GET/` |
| Auth | `USDA_NASS_API_KEY` — a free key by e-mail. Save it in Settings → API keys or `.env`. Without it the source reads `skipped (NASS key missing)` |
| Adapter | `data/nass.ts` |
| Stored as | `proc_releases`, source `nass`, report `NASS Quick Stats` |

Series `NASS:CORN_STOCKS`, `NASS:WHEAT_STOCKS`, `NASS:SOYBEANS_STOCKS` (bushels, raw levels) and
the optional `NASS:BARLEY_PRICE_MALTING` ($/bu). Each load date is its own vintage. The stamp is
NASS's `load_time` read as US Eastern plus five hours, as UTC. Annual and weekly records are
skipped and counted. A required series that answers nothing usable is a failure. The wheat and
soybean descriptors have not been verified against the live API (no key was available).

Terms: the notice "This product uses the NASS API but is not endorsed or certified by NASS."
accompanies the data in the run summary and in `GET /api/procurement/data/status`.

### 3.11 USDA FAS GAIN — Philippine attaché reports (`gain`)

| | |
|---|---|
| Endpoint | `https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=<file name>` |
| Adapter | `data/gain.ts` |
| Stored as | `proc_documents`, source `gain`, key `gain:<report number>`, with the extracted text, the page count and the SHA-256 of the file |
| Check | `GET /api/procurement/data/documents?source=gain` |

| Report | Number | Cover date |
|---|---|---|
| Grain and Feed Annual | RP2026-0007 | 2026-03-30 |
| Grain and Feed Update | RP2026-0030 | 2026-09-23 |
| Oilseeds and Products Annual | RP2025-0022 | 2025-04-08 |
| Sugar Annual | RP2026-0013 | 2026-04-29 |
| Sugar Semi-annual | RP2025-0043 | 2025-11-26 |
| Livestock and Products Annual | RP2026-0022 | 2026-09-10 |
| Poultry and Products Annual | RP2026-0029 | 2026-09-17 |

Every file name answered a live request with its PDF on 2026-11-11 (0.5–1.1 MB, 13–30 pages).
The October 2026 Sugar Semi-annual is not listed: its report number is not known, and a guessed
number would be an invented key. To add a report, add one row to `GAIN_REPORTS` in `data/gain.ts`.

A published report does not change, so a stored report is not downloaded again unless forced.
Every listed name is flagged verified. A verified file the endpoint does not serve is an error:
the source reads partial, or failed when nothing is stored, and that one file is asked for again
on every run until the row is fixed. A name that never answered would be listed unverified and
tolerated as not found. The stored excerpt starts at the report's own "Report Highlights"
abstract. The text is context for the AI analyst, which cites the report number and the URL;
figures are listed only from the excerpt served, with their unit, magnitude and rate as the
report prints them. GAIN reports are public domain.

### 3.12 Derived — Gulf basis (`derived`)

`BASIS_GULF_CORN` = `PMAIZMTUSDM` − the monthly average of the CBOT corn front in USD/t.
`BASIS_GULF_WHEAT` = `PWHEAMTUSDM` − the monthly average of the CBOT SRW wheat front in USD/t
(an HRW cash price against SRW futures: a modeled proxy, said on the series). Monthly, lag 60 (never usable
before its IMF leg), from 2000-07. Only months both legs cover are stored; nothing is interpolated. The front comes
from `prices_daily` (`ZC=F`, `ZW=F` from `npm run data:yahoo`), so the series is empty until
that has run on the database.

### 3.13 Series read but not ingested here

`PBARLUSDM` (US No. 2 feed barley, IMF via FRED — never a malt price), `USDPHP` (Yahoo `PHP=X`),
`CPIAUCSL`, `DCOILWTICO`, `DEXBZUS` belong to the Macro catalog and are refreshed by
`npm run macro:refresh` and `npm run data:yahoo`.

## 4. The release calendar

`proc_release_calendar` is seeded on every database with the schedule known at build time and is
editable. A row is **verified** (the publisher's own schedule) or **tentative** (a pattern-derived
placeholder that says so wherever it is shown).

| Publisher · report | Verified rows | Tentative rows |
|---|---|---|
| USDA · WASDE | 2026-11-10 17:00 UTC (WASDE-677), 2026-12-10 17:00 UTC (WASDE-678) | Twelve 2027 placeholders at 17:00 UTC |
| USDA · Crop Production | The same two instants | — |
| CFTC · COT | 2026-11-16 20:30 UTC (the Veterans Day shift), then Fridays 20:30 UTC through 2026-12-18 | The two holiday-week Mondays |
| NOAA · ENSO diagnostic discussion | 2026-11-12 and 2026-12-10, 15:00 UTC | — |
| World Bank · Pink Sheet, FAO · Food Price Index | — | Dates only; the time of day is unverified |

To replace placeholders with a published schedule: `PUT /api/procurement/data/calendar` with the
verified rows first, then `DELETE /api/procurement/data/calendar` for the placeholders of that
window (both need the admin PIN). Both writes are recorded in the procurement audit log (entity `release_calendar`,
id `<source>:<report>`, actor admin): a PUT with the rows before and after it, a DELETE with the
rows it removed and its filter. A placeholder is not seeded again while a verified row of the
same report sits in its window.

A release is in **blackout** from 24 hours before a verified instant until it happens. A
tentative row never triggers a blackout.

## 5. What the first live pulls found (2026-11-11)

The gate ran every adapter against the publishers on the demo database. Four defects surfaced
that no fixture could show, and each now has a test:

| Finding | Effect before the fix | Fix |
|---|---|---|
| The wait between two requests to one host was a timer that did not hold the process open | A command-line pull ended with exit code 0 after three WASDE files, without an error | An ordinary timer |
| FRED never answers a client that claims to be a browser; BSP answers it 403 | All nine FRED series timed out; no BSP rate | The plain client name for those two hosts |
| PSA's `json-stat2` output serves one value for a whole table | All seven PSA series refused by the value-count check | JSON-stat 1.x |
| The BSP page is a spreadsheet export whose rows open with an empty cell | Zero rates parsed; the layout alarm fired and nothing was written | The day column is found by its label |

Result of the corrected run: WASDE 197 vintages and 42,389 rows; PSD 6,939 rows; FRED 9 of 9
series; agtransport 7 of 7; BSP 251 daily rates (6 November 2026: 63.143); the ECB cross from
1999; ENSO from 1950; PSA 7 of 7; the Gulf basis from 2000-07. SRA was not reachable. NASS had
no key.

## 6. Differences from the sibling repository's adapters

The parsers were ported from `CommodityFutures`. These defects were not carried over:

| Sibling behaviour | Here |
|---|---|
| A monthly WASDE file was treated as the full history | One file is one report; history comes from the archives and the monthly files |
| WASDE values were stamped at 00:00 UTC on the release date, 17 hours before the release | 17:00 UTC |
| The NASS release calendar URL (`calendar.ics`) is dead | A stored calendar with verified and tentative rows |
| NASS `load_time` was read as UTC, 4–5 hours early | Read as US Eastern, plus five hours |
| NASS month from a substring match (`MARKETING YEAR` read as March) | Whole-word month, monthly and point-in-time records only |
| Indicators normalised over the full sample (a look-ahead) | Raw levels are stored; scaling belongs to the forecast loader, on data available at the origin |

## 7. Stale figures that must not be reused

These appeared in earlier notes or in the sibling repository and are wrong for 2026:

| Stale figure | Use instead |
|---|---|
| USD/PHP 59.4 | The stored BSP rate (63.143 on 6 November 2026) |
| Corn minimum access volume 216,940 t for 2026 | 500,000 t for 2026 only (EO 129, 26 October 2026) |
| Soybean meal duty 1 % | 0 % |
| Freight to Manila below the Japan rate | Never below the Japan proxy: the proxy × a distance factor + a parcel premium |
| PNW → Japan freight USD 28–31/t | The stored `FRT_PNW_JAPAN` (USD 38/t for October 2026) |

## 8. Checking a source by hand

```bash
npx tsx server/procurement/cli.ts status                                  # every source at a glance
curl -s localhost:3001/api/procurement/data/status                        # the same over HTTP
curl -s localhost:3001/api/procurement/data/releases/wasde/latest         # the latest WASDE with the change vs the prior one
curl -s "localhost:3001/api/procurement/data/calendar"                    # 7 days back, 60 days ahead
curl -s "localhost:3001/api/procurement/data/series/USDPHP_BSP?from=2026-11-01"
npm run data:freshness                                                    # Data Center table: proc_releases per source, the series per source
```

Data Center → Data freshness lists `proc_releases` per source by publication date and the
procurement series under `macro_series` per source, each with the last successful
`procurement.data.refresh` run. The tolerance before a source is flagged stale follows its
publisher's rhythm: 7 days for daily sources, 14 for USDA agtransport (posted in weekly batches),
30 for SRA, 45 for WASDE and PSD, 105 for PSA, 110 for ENSO, 120 for NASS. On the Download page
the From and To dates of `proc_releases` bound the publication date, and the series filter is an
exact series key.
