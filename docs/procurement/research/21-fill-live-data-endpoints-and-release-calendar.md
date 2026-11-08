# fill:Live data endpoints and release calendar

## Title
Gap Fill #7: Live data endpoints and release calendar for the demo week (WASDE, Yahoo contracts, FAS PSD codes, PSA OpenSTAT tables, CFTC COT codes). Probed 2026-11-07 19:07 to 19:13 UTC

## Summary
I tested every endpoint live with GET requests on 2026-11-07, 19:07 to 19:13 UTC (Sunday 2026-11-08 in Manila). Four of the five items pass. One passes with caveats: the FAS ESR codes and the PSA latest periods are still unverified.

1. WASDE. The November 2026 report is out on Tuesday 2026-11-10 at 12:00 ET, the same time as NASS Crop Production. That is 17:00 UTC, or 01:00 Wednesday 11 Nov in Manila. If the CFO meeting is during Manila business hours on Mon–Tue 9–10 Nov, the November WASDE will not exist yet. The live "does this window still hold" check can only run from the morning of Wed 11 Nov in Manila. Before that, run it on WASDE-676 (October, released 2026-10-09) and say so on screen.
2. WASDE files. The direct files follow the pattern https://www.usda.gov/oce/commodity/wasde/wasde{MMYY}.{xml|txt|pdf|xls}. wasde1026.xml returns 200 (3.57 MB). wasde1126.xml currently returns a 302 to /please_wait/apology.htm, and wasde1126.txt returns HTTP 200 with a 'This file is not yet available' page. So 'not released' does NOT show up as a 404. A naive fetcher will ingest HTML on demo day.
3. Consolidated CSV. The pattern https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv returns 200 for 2026-07, -08, -09 and -10. It returns 404 for 2026-06 (a v2 revision month) and for 2026-11 (not yet posted; USDA posts it the day after release). Each file holds ONE report only (5,054 rows, all 'October 2026'). That contradicts CommodityFutures DATA_SOURCES.md section 3a, which says each file holds the full history since 2010. The ESMIS fallback works (release-files/796099/wasde1026.xml returns 200), but the numeric folder ID changes every release, so it has to be scraped.
4. usda.gov blocks non-browser user agents: WebFetch got 403 on every usda.gov page, while curl with a Chrome UA got 200. The Paloma fetcher must send a browser UA.
5. Yahoo. All six listed-month symbols resolve as instrumentType FUTURE. Last prices on 2026-11-06: ZCZ26.CBT 441.50 c/bu, ZCH27.CBT 455.25 c/bu, ZMF27.CBT USD 319.70/short ton, KEH27.CBT 639.75 c/bu, ZWH27.CBT 602.75 c/bu, SBH27.NYB 18.25 c/lb. Bonus checks: ZMH27.CBT 321.20 and ZC=F 441.50 (equal to ZCZ26).
6. FAS PSD. Codes verified from the authoritative bulk file psd_alldata.csv (file date 2026-10-29): Corn 0440000, Wheat 0410000, Meal Soybean 0813100, Barley 0430000, Sugar Centrifugal 0612000, Oil Palm 4243000. Extras: Rice Milled 0422110, Soybeans 2222000, Coffee Green 0711100, NFDM 0224200. Philippines is Country_Code 'RP'. Both PSD APIs need a key: api.fas.usda.gov returns API_KEY_MISSING (api.data.gov key), and apps.fas.usda.gov/OpenData returns 'Bad API Key' (API_KEY header). The bulk zips need no key and are the best demo source.
7. PSA OpenSTAT. Exact table IDs found: swine inventory DB/2E/LP/INV/NEW/0032E4FINS0.px; chicken inventory (broiler, layer, native, gamefowl) 0042E4FINC2.px; layer flock 0142E4FINC3.px; livestock and poultry farmgate prices DB/2M/NFG/0032M4AFN10/11/12.px; cereals farmgate prices including yellow corn (Commodity=3) 0032M4AFN01.px. The inventory and livestock-farmgate tables were updated 2026-11-06 and the cereals table 2026-10-30. The exact latest period could not be read, because PxWeb data queries need POST. My inference (medium confidence) is inventory as of 01 Oct 2026 (Q3 cycle) and farmgate prices through Sep 2026.
8. CFTC. All five codes match on dataset 72hh-3qpy, latest report_date 2026-11-03: 002602 CORN CBOT, 001602 WHEAT-SRW CBOT, 001612 WHEAT-HRW CBOT, 026603 SOYBEAN MEAL CBOT, 080732 SUGAR NO. 11 ICE. Wed 11 Nov is Veterans Day, so the next COT release moves from Fri 13 Nov to Mon 16 Nov (CFTC schedule '16*').
9. CommodityFutures defects found: its NASS ASB calendar URL (calendar.ics) now returns 404; its ESR adapter uses the old OpenData host and API_KEY header; its WASDE backfill assumption (full history per file) is wrong.

## Key numbers
- November 2026 WASDE release: 2026-11-10 12:00 ET (17:00 UTC; 2026-11-11 01:00 PHT) [high] https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report ; https://agsist.com/usda-calendar as of 2026-11-07
- NASS Crop Production release: 2026-11-10 12:00 ET; next 2026-12-10 [high] https://esmis.nal.usda.gov/publication/crop-production as of 2026-11-07
- Latest WASDE: WASDE-676, released 2026-10-09 12:00 ET [high] https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-10.csv as of 2026-11-07
- US corn 2026/27 ending stocks (Oct WASDE): 1849 million bu [high] oce-wasde-report-data-2026-10.csv; wasde1026.txt as of 2026-10-09
- US corn 2026/27 season-average farm price (Oct WASDE): 4.70 USD/bu [medium] https://www.usda.gov/oce/commodity/wasde/wasde1026.txt as of 2026-10-09
- Rows per consolidated WASDE CSV: 5054 (single report only) [high] oce-wasde-report-data-2026-10.csv and -2026-08.csv as of 2026-11-07
- ZCZ26.CBT last: 441.50 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZCZ26.CBT as of 2026-11-06T19:19:56Z
- ZCH27.CBT last: 455.25 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZCH27.CBT as of 2026-11-06T19:19:56Z
- ZMF27.CBT last: 319.70 USD/short ton [high] https://query1.finance.yahoo.com/v8/finance/chart/ZMF27.CBT as of 2026-11-06T19:19:55Z
- KEH27.CBT last: 639.75 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/KEH27.CBT as of 2026-11-06T19:19:59Z
- ZWH27.CBT last: 602.75 US cents/bu [high] https://query1.finance.yahoo.com/v8/finance/chart/ZWH27.CBT as of 2026-11-06T19:19:55Z
- SBH27.NYB last: 18.25 US cents/lb [high] https://query1.finance.yahoo.com/v8/finance/chart/SBH27.NYB as of 2026-11-06T17:59:59Z
- PSD codes: Corn 0440000; Wheat 0410000; Meal Soybean 0813100; Barley 0430000; Sugar Centrifugal 0612000; Oil Palm 4243000; Rice Milled 0422110; Soybeans 2222000; Coffee Green 0711100; NFDM 0224200; Philippines = RP [high] https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip (psd_alldata.csv dated 2026-10-29) as of 2026-11-07
- Philippines corn imports MY2026/27 (PSD): 3000 (TY 3200); consumption 10900; feed 6600; production 7850 1000 MT [high] psd_alldata.csv vintage 2026-10 as of 2026-10
- Philippines wheat imports MY2026/27 (PSD): 7100; consumption 7200; feed 3150 1000 MT [high] psd_alldata.csv vintage 2026-10 as of 2026-10
- Philippines soybean meal imports MY2026/27 (PSD): 3850; consumption 3870 1000 MT [high] psd_alldata.csv vintage 2026-10 as of 2026-10
- Philippines palm oil imports MY2026/27 (PSD): 1300; consumption 1410 1000 MT [high] psd_alldata.csv vintage 2026-10 as of 2026-10
- Philippines sugar MY2026 (PSD): production 1930; imports 321; ending stocks 704 1000 MT [high] psd_alldata.csv vintage 2026-05 as of 2026-05
- CFTC latest report_date for 002602/001602/001612/026603/080732: 2026-11-03 [high] https://publicreporting.cftc.gov/resource/72hh-3qpy.json as of 2026-11-07
- Next COT release: Mon 2026-11-16 (holiday-delayed) [high] https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm as of 2026-11-07
- PSA swine/chicken inventory tables last updated: 2026-11-06T10:58:25 (latest period inferred 01 Oct 2026) [medium] https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW as of 2026-11-07
- PSA cereals farmgate (yellow corn) last updated: 2026-10-30T10:06:08 (latest month inferred Sep 2026) [medium] https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG as of 2026-11-07

## Recommendations
- Demo framing: the November WASDE goes live at 01:00 PHT on Wed 11 Nov. If the CFO meeting is on Mon or Tue, run the 'does this window still hold' check on WASDE-676 (October) and show the pre-registered trigger, e.g. 'if US corn 2026/27 ending stocks come in below X million bu, the March-27 buy window is re-scored'. Schedule an automatic re-run at 01:05 PHT on 11 Nov, so a follow-up email can show the live update.
- WASDE fetcher chain: (1) usda.gov/oce/commodity/wasde/wasde1126.xml, polled from 11:59:30 ET, with a Chrome User-Agent. (2) If that fails, scrape esmis.nal.usda.gov/publication/world-agricultural-supply-and-demand-estimates for the new release-files/{ID}/wasde1126*.xml, allowing a v2 suffix. (3) Next day, fetch oce-wasde-report-data-2026-11.csv. Treat a 302 to apology.htm, the 'not yet available' body, a non-XML/CSV content type, or a 404 as NOT RELEASED. Never parse an HTML body.
- Build WASDE vintage history by iterating every month's CSV (tolerating 404 months such as 2026-06) or the per-release XML. Do not assume a single full-history file. Correct CommodityFutures DATA_SOURCES.md §3a and the backfill in lib/data/usda-wasde.ts when porting.
- Requirements forecast: use the PSD bulk zips (no key; psd_grains_pulses_csv.zip plus psd_oilseeds_csv.zip, or psd_alldata_csv.zip for sugar, palm oil and coffee), filtered to Country_Code=RP. Store the Calendar_Year-Month vintage so forecast-revision error can be tracked. Register for an api.fas.usda.gov key in parallel for the 90-day build.
- PSA drivers: add a server-side PxWeb client that POSTs json-stat2 queries to 0032E4FINS0 (swine, Classification 0, Geo 608), 0042E4FINC2 (Animal Type 1 broiler, 2 layer), 0032M4AFN12 (Type 3 hog, 4 broiler) and 0032M4AFN01 (Commodity 3 yellow corn, Geo 000000000). Normalize the two different national geocodes.
- Yahoo: use the listed-month symbols (.CBT for ZC/ZW/KE/ZM, .NYB for SB) for the forward-curve strip. Convert units explicitly (USX to USD; SBM is USD per short ton). Cache a timestamped last-good snapshot for demo day and label it with a stale/as-of chip.
- CFTC: add 002602, 001602, 001612, 026603 and 080732 to the existing Paloma server/macro/cot.ts disaggregated config. Expect the next release on Mon 16 Nov, not Fri 13 Nov.
- Fix or replace the dead NASS ASB calendar URL (calendar.ics returns 404) used by CommodityFutures lib/data/usda-asb.ts. Until it is fixed, hard-code the 2026–27 WASDE and Crop Production dates in a release-calendar table.

## Gaps
- ESR (weekly export sales) commodity codes NOT verified: both FAS APIs require a key and the public esrquery page returns 404.
- PSA latest data period NOT verified: PxWeb v1 data retrieval needs a POST and the task was GET-only. 01 Oct 2026 for inventory and Sep 2026 for farmgate prices are inferred from 'updated' timestamps (medium confidence).
- The api.fas.usda.gov header name (X-Api-Key vs api_key query) comes only from a third-party wrapper doc (agrobr.dev), not from an FAS primary doc.
- The WASDE historical landing page (usda.gov/oce/commodity-markets/wasde/historical-wasde-report-data) returned 403 even with a browser UA, so I could not check whether a separate full-history download exists.
- The FAS weekly Export Sales release date in the Veterans Day week (normally Thu 12 Nov 08:30 ET) is not verified.
- The November WASDE number (677) is inferred from the sequence, not verified.
- Malt (HS 1107) import volumes, the main brewing input, are not in PSD; PSD barley for the Philippines is only 30 kt of feed use.
- The September 2026 corn ending-stocks figure (1,567 million bu) came from a small-model reading of the TXT file and was not cross-checked against the -09 CSV.
- The web search budget ran out midway, so some calendar facts (ESR holiday shift, PSA release schedule) could not be triangulated with a second source.
- The Yahoo chart API is unofficial, and its availability on the demo day cannot be guaranteed.

## Reusable
- [port-pattern] WASDE consolidated-CSV adapter (parseCsv to parseWasde to wasdeReleases). The URL pattern still works, but it needs a per-month iteration fix: each file is a single report. — C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts (URL at line 135): Port to Paloma server/ as a commodity-procurement data adapter. Keep the browser UA and the latest-few-months targeting. Change the history backfill to fetch every YYYY-MM file and tolerate 404 gaps. Add the apology.htm / placeholder detection.
- [copy-code] CFTC disaggregated COT client already wired to dataset 72hh-3qpy — C:\Development Projects\Paloma\server\macro\cot.ts: Add the codes 002602, 001602, 001612, 026603 and 080732 next to the existing 088691 and 084691 entries. The holiday-delayed release dates come from the CFTC schedule page.
- [port-pattern] FAS ESR adapter (parseEsrSeries / esrReleases / fetchEsrFundamental) — C:\Development Projects\CommodityFutures\lib\data\fas-esr.ts: Reuse the parsing and look-ahead logic. Switch the base URL to api.fas.usda.gov once the key and header are confirmed. Do not hard-code ESR codes until they are verified with a key.
- [port-pattern] PSD bulk CSV reader pattern (zip in memory, filter Country_Code=RP and the commodity codes, keep Calendar_Year-Month as the vintage) — https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip (also psd_grains_pulses_csv.zip, psd_oilseeds_csv.zip): A Python ml/ job or Node unzip stream builds a psd_balances table keyed by (commodity_code, country_code, market_year, attribute, vintage). It needs no API key.
- [port-pattern] PSA PxWeb json-stat2 query templates for the requirements-forecast drivers — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW/0032E4FINS0.px ; .../0042E4FINC2.px ; https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN12.px ; .../0032M4AFN01.px: POST {query:[{code:'Classification',selection:{filter:'item',values:['0']}},{code:'Geolocation',selection:{filter:'item',values:['608']}}],response:{format:'json-stat2'}} for swine. Use Animal Type 1/2 for broiler/layer, Type 3/4 for hog/broiler prices, and Commodity 3 with Geolocation 000000000 for yellow corn.
- [copy-code] Yahoo listed-month futures symbol convention and unit map — https://query1.finance.yahoo.com/v8/finance/chart/{ROOT}{MONTH}{YY}.{CBT|NYB}: Generate the forward strip (ZC/ZW/KE/ZM on .CBT, SB on .NYB) with the CME month codes F, H, K, N, U, Z. Convert USX to USD/t: corn ×39.368/100, wheat ×36.744/100, SBM USD/st ×1.10231, sugar c/lb ×22.046.

## Report
# Gap Fill #7: Live endpoints and release calendar for the SMC demo week

**Method.** Read-only GET probes, run 2026-11-07 between 19:07:32Z and 19:12:49Z, from the user's Windows machine using Git Bash curl and Python urllib. I read the zip and CSV files into memory only; nothing was written to disk. I avoided POST requests: the PSA PxWeb data query needs POST, so I read metadata only. The search budget ran out partway through, so a few calendar facts rest on a single primary source (noted where it applies).

---

## 0. Pass/fail table

| # | Check | Endpoint (GET) | Result | Evidence / timestamp (UTC) |
|---|---|---|---|---|
| 1a | Nov-2026 WASDE date and time | https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report | **PASS**: Tue 2026-11-10, 12:00 ET | Page lists 2026 dates (Jan 12, Feb 10, Mar 10, Apr 9, May 12, Jun 11, Jul 10, Aug 12, Sep 11, Oct 9, **Nov 10**, Dec 10), all at 12:00 ET. Agrees with https://agsist.com/usda-calendar and with the ESMIS Crop Production 'upcoming' list. Fetched 2026-11-07 |
| 1b | NASS Crop Production date | https://esmis.nal.usda.gov/publication/crop-production | **PASS**: Nov 10, 2026 12:00 PM; next Dec 10, 2026 12:00 PM | Latest release Oct 09 2026: /sites/default/release-files/796123/crop1026.txt returns 200 text/plain, 185,848 B (19:10:15Z) |
| 1c | WASDE direct file (Oct) | https://www.usda.gov/oce/commodity/wasde/wasde1026.xml | **PASS** | 200 application/xml, 3,569,419 B; `<Report Name="wasde">`, `Report_Month="October 2026"`. The .pdf also returns 200 (939,374 B) |
| 1d | WASDE direct file (Nov, before release) | https://www.usda.gov/oce/commodity/wasde/wasde1126.xml | **EXPECTED-NOT-YET**: **302 to https://www.usda.gov/please_wait/apology.htm** | 19:10:15Z. wasde1126.txt returns a 200 placeholder page saying 'This file is not yet available. Please check back after the scheduled release date/time.' |
| 1e | Consolidated CSV | https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-10.csv | **PASS (browser UA required)** | 200 text/csv. -07: 976,608 B; -08: 987,981 B; -09: 200; -10: about 1.9 MB. **-06: 404** and **-11: 404** (not yet posted). 19:07:32Z and 19:10:15Z |
| 1f | ESMIS WASDE fallback | https://esmis.nal.usda.gov/sites/default/release-files/796099/wasde1026.xml | **PASS** | 200 application/xml, 3,569,419 B. The folder ID (796099) is per-release and unpredictable |
| 1g | WASDE historical landing page | https://www.usda.gov/oce/commodity-markets/wasde/historical-wasde-report-data | **FAIL (403 even with a Chrome UA)** | 19:12:49Z. Use the direct CSV pattern instead |
| 2 | Yahoo listed-month symbols | https://query1.finance.yahoo.com/v8/finance/chart/{SYM}?interval=1d&range=5d | **PASS 6/6** | Raw JSON fetched via Python, about 19:11Z (prices in section 2) |
| 3a | FAS PSD codes | https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip | **PASS** | 200, 10,458,148 B; inner psd_alldata.csv dated 2026-10-29 15:00:32, 202 MB uncompressed |
| 3b | FAS PSD API without key | https://api.fas.usda.gov/api/psd/commodities and https://apps.fas.usda.gov/OpenData/api/psd/commodities | **KEY REQUIRED** | `{"error":{"code":"API_KEY_MISSING",...}}` and `"Bad API Key"` (403) |
| 3c | FAS ESR commodity codes | https://apps.fas.usda.gov/OpenData/api/esr/commodities | **NOT VERIFIED** | Returns 'Bad API Key'; the old ESR query page https://apps.fas.usda.gov/esrquery/esrq.aspx returns 404 |
| 4 | PSA OpenSTAT table IDs | https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/... | **PASS (IDs)** / **PARTIAL (latest period inferred)** | Metadata GET returns 200 application/json (section 4) |
| 5 | CFTC codes | https://publicreporting.cftc.gov/resource/72hh-3qpy.json?$where=cftc_contract_market_code in(...) | **PASS 5/5** | Latest report_date 2026-11-03 for all five |
| 5b | COT release in demo week | https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm | **INFO** | Nov 2026 releases: '06 16* 20 30*'. The asterisk means delayed by a federal holiday (Veterans Day, Wed 11 Nov) |
| x | NASS ASB calendar used by CommodityFutures | https://www.nass.usda.gov/Publications/Calendar/calendar.ics | **FAIL 404** | 19:07Z. Breaks `lib/data/usda-asb.ts` (it degrades gracefully) |

---

## 1. WASDE / Crop Production: date, machine-readable paths, fallback chain

### 1.1 Date and time
- **WASDE (November 2026):** Tuesday **2026-11-10, 12:00 ET**. Source: the USDA WASDE page (https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report, fetched 2026-11-07). Cross-checked with https://agsist.com/usda-calendar ('Next WASDE Nov 10', 12:00 ET / 11:00 CT) and https://www.readgeo.net/guides/wasde-report-dates.
- **NASS Crop Production:** same time, **2026-11-10 12:00 ET**. ESMIS lists 'Nov 10, 2026 (12:00 PM)' and 'Dec 10, 2026 (12:00 PM)' (https://esmis.nal.usda.gov/publication/crop-production).
- **Time zones:** 12:00 EST equals **17:00 UTC**, which is **01:00 PHT on Wednesday 11 Nov**. If the CFO session is during Manila business hours on Mon 9 or Tue 10 Nov, the November WASDE has **not** been published yet. The live 'does this purchase window still hold' check can only run on WASDE-676 (October). The first chance to re-run it on November data is **Wed 11 Nov, morning Manila time**. Recommended demo framing: 'This re-runs automatically at 01:00 Manila time on Wednesday. Here is what it said on the October report, and here is the alert it will raise if November moves US corn ending stocks by more than X.'
- **Previous report:** WASDE-676, released **2026-10-09 12:00**. This comes from the consolidated CSV's `WasdeNumber`, `ReleaseDate` and `ReleaseTime` columns (`"676"`, `"2026-10-09"`, `"12:00:00.0000000"`), and it matches ESMIS ('Oct 09 2026'). One WebFetch summary of the TXT header gave '12 October' and another '8 October'. Those small-model readings are wrong; the CSV and ESMIS agree on Oct 9.
- **Data point for the demo baseline (from WASDE-676):** US corn 2026/27 ending stocks **1,849 million bu** (August: 1,653; September per the TXT summary: 1,567). Season-average farm price **$4.70/bu** (September: $4.80). Source: wasde1026.txt and oce-wasde-report-data-2026-10.csv / -08.csv.

### 1.2 Machine-readable paths (verified 2026-11-07)
| Purpose | URL pattern | Status |
|---|---|---|
| Direct, same minute as release | `https://www.usda.gov/oce/commodity/wasde/wasde{MM}{YY}.xml` (also `.txt`, `.pdf`, `.xls`), e.g. `wasde1126.xml` | Oct file: 200. Nov file: **302 to /please_wait/apology.htm** until 12:00 ET on 10 Nov |
| Fallback 1 (ESMIS / NAL) | `https://esmis.nal.usda.gov/sites/default/release-files/{ID}/wasde{MMYY}.xml`. The ID must be scraped from `https://esmis.nal.usda.gov/publication/world-agricultural-supply-and-demand-estimates` | Oct ID 796099: 200. Revision months use a `v2` suffix (e.g. `wasde0626v2.xml`, `wasde0526v2.xml`) |
| Fallback 2 (tidy long CSV, posted the day after release) | `https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv` | 2026-07/08/09/10: 200. 2026-06: 404. 2026-11: 404 (expected until about 11 Nov) |

**CSV schema (verified):** `WasdeNumber, ReportDate, ReportTitle, Attribute, ReliabilityProjection, Commodity, Region, MarketYear, ProjEstFlag, AnnualQuarterFlag, Value, Unit, ReleaseDate, ReleaseTime, ForecastYear, ForecastMonth`.

**Critical correction for reuse:** each monthly CSV holds **only that month's report**. The -10 file has 5,054 rows, all `October 2026 / 2026-10-09`, and the -08 file has 5,054 rows, all `August 2026`. `C:\Development Projects\CommodityFutures\DATA_SOURCES.md` section 3a says 'each monthly file holds the FULL 2010→ history', which is false as of 2026-11-07. The vintage history has to be built by fetching every month (with v2 months and 404 gaps such as 2026-06) or by parsing the per-release XML from ESMIS. Fixing this removes the July-2026 '404' mystery: the adapter looked for a single full-history file that does not exist for some months.

**Release-detection rule for the Paloma fetcher:** treat any of the following as 'not yet released': (a) an HTTP 3xx whose Location contains `apology.htm`; (b) a body containing 'This file is not yet available'; (c) a content type other than `application/xml` or `text/csv`; (d) a 404 on the CSV. Poll from 11:59:30 ET. Use a **Chrome user agent**: WebFetch was blocked with 403 on usda.gov, while curl and urllib with a Chrome UA got 200.

### 1.3 Other calendar items in the demo week (secondary)
- **CFTC COT:** the 2026 schedule lists November releases as '06 **16\*** 20 30\*', where '\* = delayed release date due to a federal holiday' (https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm, fetched 2026-11-07 19:12Z). Data as of Tue 10 Nov therefore publishes **Mon 16 Nov**, not Fri 13 Nov.
- **FAS weekly Export Sales** normally comes out Thursday 08:30 ET; the week of 12 Nov may shift because of Veterans Day. **Not verified.**
- **NASS ASB calendar .ics** (`https://www.nass.usda.gov/Publications/Calendar/calendar.ics`) returns **404**, and `reports_by_date.php` returns a 301. CommodityFutures `lib/data/usda-asb.ts` line 98 points at the dead URL.

---

## 2. Yahoo listed-month futures symbols (all resolve)

Raw `meta` from `https://query1.finance.yahoo.com/v8/finance/chart/{SYM}?interval=1d&range=5d` (Python urllib, UA 'Mozilla/5.0', about 2026-11-07 19:11Z):

| Symbol | Resolves | Last (regularMarketPrice) | Unit (currency field) | regularMarketTime (UTC) | Daily closes 2–6 Nov |
|---|---|---|---|---|---|
| ZCZ26.CBT (Corn Dec-26) | YES, FUTURE, CBT | **441.50** | USX = US cents/bu | 2026-11-06T19:19:56Z (13:19:56 CT) | 448.25, 442.50, 444.25, 440.00, 441.50 |
| ZCH27.CBT (Corn Mar-27) | YES | **455.25** | USX c/bu | 2026-11-06T19:19:56Z | 462.00, 456.25, 458.25, 454.50, 455.25 |
| ZMF27.CBT (SBM Jan-27) | YES | **319.70** | **USD per short ton** (currency reported as USD, not USX) | 2026-11-06T19:19:55Z | 320.0, 317.8, 318.5, 317.7, 319.7 |
| KEH27.CBT (KC HRW wheat Mar-27) | YES | **639.75** | USX c/bu | 2026-11-06T19:19:59Z | 655.00, 644.50, 639.75, 643.00, 639.75 |
| ZWH27.CBT (Chicago SRW wheat Mar-27) | YES | **602.75** | USX c/bu | 2026-11-06T19:19:55Z | 619.50, 610.75, 609.50, 609.75, 602.75 |
| SBH27.NYB (Sugar No. 11 Mar-27) | YES, FUTURE, NYB | **18.25** | USX c/lb | 2026-11-06T17:59:59Z (12:59:59 ET) | 19.06, 18.33, 18.47, 18.56, 18.24 (the last bar shows 18.24 against a meta price of 18.25, a settle/last mismatch) |
| ZMH27.CBT (bonus) | YES | 321.20 | USD/st | 2026-11-06T19:19:55Z | 319.50, 321.20 |
| ZC=F (continuous, bonus) | YES | 441.50 | USX | 2026-11-06T19:19:56Z | equals ZCZ26, confirming the front month is Dec-26 |

Notes:
- **Month codes** follow CME: F=Jan, H=Mar, K=May, N=Jul, U=Sep, Z=Dec. The suffix is `.CBT` for CBOT and KC wheat (Yahoo files KE under CBT) and `.NYB` for ICE US softs.
- **Unit handling:** grains are quoted in cents (USX), so divide by 100 to get USD/bu. For USD/t, multiply by 39.368 for corn and 36.744 for wheat. SBM is already in USD per short ton; multiply by 1.10231 for USD/t. Sugar is in cents/lb; multiply by 22.046 for USD/t.
- **Implied demo-baseline figures** (computed, not sourced): ZCH27 455.25 c/bu ≈ **USD 179.2/t**. ZMF27 319.7 USD/st ≈ **USD 352.4/t**. KEH27 639.75 c/bu ≈ **USD 235.1/t**. SBH27 18.25 c/lb ≈ **USD 402.3/t**.
- **Risk:** this API is unofficial and unauthenticated, and it is subject to crumb, rate-limit and 429 changes. On demo day, keep a cached last-good snapshot with its timestamp and show a stale chip. Databento remains the production source.

---

## 3. FAS PSD codes and the Philippines country code

### 3.1 Verified codes (from `psd_alldata.csv`, zip entry dated 2026-10-29 15:00:32)
| Commodity_Description (verbatim) | Commodity_Code |
|---|---|
| Corn | **0440000** |
| Wheat | **0410000** |
| Meal, Soybean | **0813100** |
| Barley | **0430000** |
| Sugar, Centrifugal | **0612000** |
| Oil, Palm | **4243000** |
| Rice, Milled | 0422110 |
| Oilseed, Soybean | 2222000 |
| Coffee, Green | 0711100 |
| Dairy, Milk, Nonfat Dry | 0224200 |

**Country:** `Country_Code = RP`, `Country_Name = Philippines`. PSD codes are not ISO codes.

**CSV columns:** `Commodity_Code, Commodity_Description, Country_Code, Country_Name, Market_Year, Calendar_Year, Month, Attribute_ID, Attribute_Description, Unit_ID, Unit_Description, Value`. Here `Calendar_Year`-`Month` is the vintage, which is useful for forecast-revision tracking.

### 3.2 Access paths
- **No key needed (recommended for the demo):** `https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip` (10.46 MB), `.../psd_grains_pulses_csv.zip` (2.87 MB), and `.../psd_oilseeds_csv.zip` (3.84 MB). All returned 200 application/x-zip-compressed. Sugar and coffee are in other per-group zips or in alldata.
- **New gateway, key required:** `https://api.fas.usda.gov/api/psd/...` returns `{"error":{"code":"API_KEY_MISSING","message":"No api_key was supplied. Get one at https://api.fas.usda.gov:443"}}`. A third-party wrapper documents the `X-Api-Key` header with an api.data.gov key (https://agrobr.dev/docs/en/sources/usda/). That header name is unverified.
- **Legacy OpenData API, key required:** Swagger at `https://apps.fas.usda.gov/OpenData/swagger/docs/v1` documents the paths `/api/psd/commodity/{commodityCode}/country/{countryCode}/year/{marketYear}`, `/api/psd/commodity/{commodityCode}/world/year/{marketYear}`, `/api/psd/commodity/{commodityCode}/dataReleaseDates`, `/api/psd/commodities`, `/api/psd/countries`, and `/api/esr/...`. Security definition: `API_KEY` in the header. An unauthenticated GET returns 403 `"Bad API Key"`.
- **PSDOnlineDataServices** (`https://apps.fas.usda.gov/PSDOnlineDataServices/swagger/docs/v1`) offers `/api/CommodityData/GetCommodityDataByYear`, `/api/LookupData/GetCommodities`, and others, also with the `API_KEY` header. It returns 403 without a key.

### 3.3 Philippines balance (PSD, 1000 MT, latest vintage). This is the demand anchor for the requirements forecast
| Commodity | MY (PSD `Market_Year`) | Production | Imports | Dom. consumption | Feed use | Ending stocks | Vintage |
|---|---|---|---|---|---|---|---|
| Corn | 2026 (=2026/27) | 7,850 | 3,000 (TY 3,200) | 10,900 | 6,600 | 334 | 2026-10 |
| Corn | 2025 (=2025/26) | 8,198 | 2,765 (TY 3,500) | 10,850 | 6,550 | 384 | 2026-10 |
| Wheat | 2026 | 0 | 7,100 | 7,200 | 3,150 | 980 | 2026-10 |
| Wheat | 2025 | 0 | 7,800 | 7,400 | 3,500 | 1,100 | 2026-10 |
| Soybean meal | 2026 | 54 | 3,850 | 3,870 | n/a | 290 | 2026-10 |
| Barley | 2026 | 0 | 30 | 30 (all feed) | 30 | 0 | 2026-10 |
| Palm oil | 2026 | 125 | 1,300 | 1,410 | n/a | 56 | 2026-10 |
| Sugar (centrifugal) | 2026 | 1,930 | 321 | n/a in the extracted attributes | n/a | 704 | **2026-05** (semi-annual cadence) |

Caveats:
- PSD barley (30 kt) does **not** cover **malt** imports, which matter most for SMB brewing. Malt is a separate HS 1107 trade flow outside PSD grains. Treat it as a gap.
- Refresh cadence differs by commodity: corn, wheat, SBM, palm oil and barley carry a 2026-10 vintage; sugar 2026-05; coffee and NFDM 2026-07.

### 3.4 ESR (weekly export sales) codes: not verified
The ESR endpoints require a key, and the public ESR query page returns 404. Do not hard-code ESR codes for the demo. In `C:\Development Projects\CommodityFutures\lib\data\fas-esr.ts`, `FAS_ESR_BASE = https://apps.fas.usda.gov/OpenData/api/esr` sends the header `API_KEY`. That host is still alive (it returns 'Bad API Key', not 404), but FAS is moving to `api.fas.usda.gov`. `lib/universe/registry.ts` line 142 already says the ESR codes are unconfirmed.

---

## 4. PSA OpenSTAT (PxWeb v1). Exact table IDs
Base: `https://openstat.psa.gov.ph/PXWeb/api/v1/en/`. GET on a folder lists its children; GET on a `.px` file returns the variable metadata (200 application/json). **Data retrieval requires a POST with a JSON query** (`{"query":[...],"response":{"format":"json-stat2"}}`). Per the read-only rule, I did not make one.

### 4.1 Folder tree (verified)
- `DB/2E` = Agriculture Production: `CS` Crops, `LP` Livestock and Poultry, `FS` Fisheries, `AFC` Census, `ES` ASPBI
- `DB/2E/LP` contains `INV` Inventory, `PDN` Production, `SLA` Slaughtered and Dressed
- `DB/2E/LP/INV` contains `NEW` and `OLD` series
- `DB/2M` = Prices: `NFG` Farmgate Prices (New Series), `FG` (Old), `DP` Dealers', `NRP` Retail (2012-based), `PI` Price Indices, `WS` Wholesale, and others

### 4.2 Tables the requirements forecast needs
| Need | Path / table ID | Title (verbatim) | Dimensions and key codes | Updated (PSA metadata) |
|---|---|---|---|---|
| **Swine inventory (quarterly)** | `DB/2E/LP/INV/NEW/0032E4FINS0.px` | Swine: Inventory by Classification, Province, and Quarter, 2010-2026 | Classification 0 TOTAL, 1 Smallhold, 2 Semi-Commercial, 3 Commercial. Geolocation **608 = PHILIPPINES**. Year code 16 = 2026. Period 0='01 Jan', 1='01 Apr', 2='01 Jul', 3='01 Oct' | 2026-11-06T10:58:25 |
| **Chicken inventory (broiler/layer)** | `DB/2E/LP/INV/NEW/0042E4FINC2.px` | Chicken: Inventory by Type, Classification, Province, and Quarter, 2010-2026 | Animal Type 0 CHICKEN, **1 BROILER**, **2 LAYER**, 3 NATIVE/IMPROVED, 4 GAMEFOWL. Classification 0 to 3. Geo 608. Same periods | 2026-11-06T10:58:25 |
| Layer flock | `DB/2E/LP/INV/NEW/0142E4FINC3.px` | Chicken Laying Flock: Inventory by Chicken Type, Province, and Quarter, 2010-2026 | n/a | 2026-11-06T13:02:15 |
| Livestock inventory (all) | `DB/2E/LP/INV/NEW/0022E4FINL5.px` | Livestock: Inventory by Animal Type, Classification, Province, and Quarter, 2010-2026 | n/a | 2026-11-06T10:58:25 |
| Annual 1 Jan inventory (long history) | `DB/2E/LP/INV/NEW/0012E4FILP0.px` | Livestock and Poultry: Inventory by Animal Type, as of 01 January 1950-2026 | n/a | 2026-06-16 |
| Livestock and poultry production (quarterly) | `DB/2E/LP/PDN/0012E4FLPO0.px`; poultry `0042E4FPPE0.px`; chicken by type `0052E4FPCT0.px`; livestock `0032E4FPLS0.px`; seasonally adjusted `0212E4FPSA0.px` | e.g. 'Volume of Production of Livestock, Poultry, and Other Animals by Sector, Animal Type, and Quarter, Philippines: 1997-2026' | n/a | 2026-11-06T11:09:20 |
| **Hog and broiler farmgate prices (monthly)** | `DB/2M/NFG/0032M4AFN12.px` (Average, 2025-2026); `0032M4AFN11.px` (Establishment, 2010-2026); `0032M4AFN10.px` (Household, 2010-2026) | Livestock and Poultry (Average): Farmgate Prices by Commodity, Province, Region, Monthly, 2025 - 2026 | Type **3 = Hog for Slaughter**, **4 = Broiler Chicken**, 7 Layer Chicken, 10 Chicken egg, Layer. Geo 608. Year 0=2025, 1=2026. Month 0 to 11, plus 12 = Annual | 2026-11-06T10:50:35/36 |
| **Yellow corn farmgate price (monthly)** | `DB/2M/NFG/0032M4AFN01.px` | Cereals: Farmgate Prices by Geolocation, Commodity, Year and Period | Commodity **3 = 'Corngrain [Maize] Yellow, matured'**, 2 = White matured, 0/1 = Palay. Geolocation **000000000 = PHILIPPINES** (note: not 608). Year 0 to 16 = 2010 to 2026. Period 0 to 11, plus 12 = Annual | 2026-10-30T10:06:08 |
| Seasonally adjusted cereal farmgate (quarterly) | `DB/2M/NFG/0162M4ESAP0.px` | n/a | n/a | 2026-08-05 |
| Major crops farmgate (regional) | `DB/2M/NFG/0142M4EFGP0.px` | Major Crops: Farmgate Prices, by Region, Monthly, 2010-2026 | n/a | 2026-11-06 |
| Corn production (local supply) | `DB/2E/CS/0012E4EVCP0.px` | Palay and Corn: Volume of Production ... 1987-2026 | n/a | 2026-10-29 |
| **Corn stocks inventory (monthly)** | `DB/2E/CS/0032E4ECNV0.px` (by sector), `0042E4ECNV1.px` (by region) | Rice and Corn: Monthly Total Stocks Inventory by Sector | n/a | 2026-11-05 |

**Latest period (INFERRED, medium confidence):** inventory tables most likely hold the **01 Oct 2026** observation, based on the 6 Nov update during the Q3 release cycle. The livestock farmgate tables most likely run through **Sep 2026**. Yellow corn farmgate most likely runs through **Sep 2026** (updated 30 Oct). Confirming any of these needs one POST, e.g. `{"query":[{"code":"Commodity","selection":{"filter":"item","values":["3"]}},{"code":"Geolocation","selection":{"filter":"item","values":["000000000"]}},{"code":"Year","selection":{"filter":"top","values":["1"]}}],"response":{"format":"json-stat2"}}`.

**Integration gotcha:** the national Geolocation code differs between tables: `608` in the LP and AFN12 tables, `000000000` in the AFN01 cereals table. The PSA HTML pxweb page (`/PXWeb/pxweb/en/DB/DB__2E__LP__INV__NEW/...`) returned 403 to WebFetch, so use the API.

---

## 5. CFTC COT codes (dataset 72hh-3qpy). All confirmed
GET `https://publicreporting.cftc.gov/resource/72hh-3qpy.json?$select=cftc_contract_market_code,market_and_exchange_names,report_date_as_yyyy_mm_dd&$where=cftc_contract_market_code in('002602','001602','001612','026603','080732')&$order=report_date_as_yyyy_mm_dd DESC&$limit=10` (fetched 2026-11-07):

| Code | market_and_exchange_names (verbatim) | Latest report_date |
|---|---|---|
| 002602 | CORN - CHICAGO BOARD OF TRADE | 2026-11-03 |
| 001602 | WHEAT-SRW - CHICAGO BOARD OF TRADE | 2026-11-03 |
| 001612 | WHEAT-HRW - CHICAGO BOARD OF TRADE | 2026-11-03 |
| 026603 | SOYBEAN MEAL - CHICAGO BOARD OF TRADE | 2026-11-03 |
| 080732 | SUGAR NO. 11 - ICE FUTURES U.S. | 2026-11-03 |

The prior rows are dated 2026-10-27 for all five. Paloma already queries this dataset in `C:\Development Projects\Paloma\server\macro\cot.ts` (lines 8 and 69-70, currently COMEX gold 088691 and silver 084691), so adding these five codes is a configuration change. Next releases: **Mon 2026-11-16** (holiday-delayed), then Fri 20 Nov and Mon 30 Nov\*.

---

## 6. Demo-week timeline (Manila time, PHT = UTC+8)
| Date (PHT) | Event | Data state |
|---|---|---|
| Sun 8 Nov | Now | Futures last settled Fri 6 Nov. COT as of 3 Nov. WASDE-676 (Oct). PSD vintage 2026-10. PSA Q3 tables updated 6 Nov |
| Mon 9 / Tue 10 Nov daytime | Likely interview window | Pre-WASDE. Show the 'window check' on WASDE-676 plus a pre-registered 'what would change my mind' threshold |
| **Wed 11 Nov 01:00** | **WASDE-677 (expected number) + Crop Production** (12:00 ET Tue 10 Nov) | wasde1126.xml goes live. The CSV (`oce-wasde-report-data-2026-11.csv`) is expected about 11–12 Nov |
| Wed 11 Nov | US Veterans Day | COT and possibly ESR delayed |
| Tue 17 Nov ~04:30 | COT (data as of 10 Nov) | Released Mon 16 Nov 15:30 ET |

The WASDE number 677 is an inference from the sequence; it was not verified.

## Sources
- USDA WASDE Report page (2026 release dates, file links) — https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report (2026-11-07)
- WASDE Oct-2026 XML (direct) — https://www.usda.gov/oce/commodity/wasde/wasde1026.xml (2026-10-09)
- WASDE Oct-2026 TXT (direct) — https://www.usda.gov/oce/commodity/wasde/wasde1026.txt (2026-10-09)
- WASDE Nov-2026 XML (pre-release, 302 to apology.htm) — https://www.usda.gov/oce/commodity/wasde/wasde1126.xml (2026-11-07)
- Consolidated WASDE CSV Oct-2026 — https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-2026-10.csv (2026-10-10)
- ESMIS WASDE publication page — https://esmis.nal.usda.gov/publication/world-agricultural-supply-and-demand-estimates (2026-11-07)
- ESMIS WASDE Oct-2026 XML fallback — https://esmis.nal.usda.gov/sites/default/release-files/796099/wasde1026.xml (2026-10-09)
- ESMIS Crop Production publication page — https://esmis.nal.usda.gov/publication/crop-production (2026-11-07)
- AgSist USDA calendar 2026 — https://agsist.com/usda-calendar (2026-11-07)
- GEO WASDE report dates 2026-2027 — https://www.readgeo.net/guides/wasde-report-dates (2026)
- Yahoo chart API ZCZ26.CBT — https://query1.finance.yahoo.com/v8/finance/chart/ZCZ26.CBT?interval=1d&range=5d (2026-11-07)
- Yahoo chart API SBH27.NYB — https://query1.finance.yahoo.com/v8/finance/chart/SBH27.NYB?interval=1d&range=5d (2026-11-07)
- FAS PSD Online bulk download (all data) — https://apps.fas.usda.gov/psdonline/downloads/psd_alldata_csv.zip (2026-10-29)
- FAS OpenData Swagger spec — https://apps.fas.usda.gov/OpenData/swagger/docs/v1 (2026-11-07)
- FAS PSDOnlineDataServices Swagger spec — https://apps.fas.usda.gov/PSDOnlineDataServices/swagger/docs/v1 (2026-11-07)
- FAS API gateway (key required) — https://api.fas.usda.gov/api/psd/commodities (2026-11-07)
- agrobr USDA PSD wrapper docs (third-party; codes and X-Api-Key) — https://agrobr.dev/docs/en/sources/usda/ (2026)
- PSA OpenSTAT PxWeb API - Livestock Inventory New Series — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW (2026-11-07)
- PSA OpenSTAT - Swine inventory table metadata — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW/0032E4FINS0.px (2026-11-06)
- PSA OpenSTAT - Chicken inventory table metadata — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/INV/NEW/0042E4FINC2.px (2026-11-06)
- PSA OpenSTAT - Farmgate Prices New Series folder — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG (2026-11-07)
- PSA OpenSTAT - Livestock & Poultry farmgate (Average) metadata — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN12.px (2026-11-06)
- PSA OpenSTAT - Cereals farmgate metadata (yellow corn) — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px (2026-10-30)
- PSA OpenSTAT - Livestock production folder — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/LP/PDN (2026-11-06)
- PSA OpenSTAT - Crops folder (corn production, stocks) — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/CS (2026-11-07)
- CFTC Socrata disaggregated COT 72hh-3qpy — https://publicreporting.cftc.gov/resource/72hh-3qpy.json (2026-11-07)
- CFTC COT release schedule 2026 — https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm (2026-11-07)
- NASS ASB calendar .ics (now 404) — https://www.nass.usda.gov/Publications/Calendar/calendar.ics (2026-11-07)
