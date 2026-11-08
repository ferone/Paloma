# web:data-sources

## Title
Free / low-cost data source catalogue for a Philippines-focused grain & food-commodity procurement module (verified 2026-11-08)

## Summary
Most of the week-1 data stack is free, already partly built in Paloma or CommodityFutures, and was checked live on 2026-11-08. The main findings:

1. CFTC COT (Socrata dataset 72hh-3qpy). I pulled the exact contract codes from the 2026-11-03 report: corn 002602, SRW wheat 001602, HRW (KC) wheat 001612, soybeans 005602, soybean meal 026603, soybean oil 007601, Sugar No.11 080732, plus 12 others. CME palm oil (037021), coffee (083731) and NFDM (052642) are among them. Paloma's server/macro/cot.ts already selects markets by exact code, so these drop straight in.
2. FRED has no bilateral USD/PHP series, daily or monthly. DEXPHUS returns 404; FRED only has annual Penn World Table series and BIS effective-rate indices. Three alternatives:
   - BSP day99 HTML table: the official rate for booking. Nov-2026 month-to-date average is 63.449; there is no download.
   - Frankfurter (ECB reference rate): 63.017 on 2026-11-06.
   - Yahoo PHP=X: history from 2003-12.
3. Monthly prices for barley, rice and palm oil (which have no usable US futures) come from FRED's copy of the IMF series. Verified series run to Sep-2026 (updated Oct-22): PMAIZMTUSDM 236.9, PWHEAMTUSDM 246.9, PSMEAUSDM 488.3, PBARLUSDM 125.1 (suspiciously low), PSUGAISAUSDM 17.94 c/lb, PPOILUSDM 1,133, PRICENPQUSDM 466.5 $/t. The World Bank Pink Sheet monthly XLSX (CC-BY) is the second source; it was updated 2026-11-03 and the next update is 2026-12-02.
4. Ocean freight comes from USDA's agtransport Socrata portal, no PDF scraping needed. Dataset kuwq-7w23 has monthly Gulf→Japan $76/t and PNW→Japan $38/t for Oct-2026. 8uye-ieij is a weekly index of truck, rail, barge, Gulf-vessel and Pacific-vessel costs (updated 2026-11-08). 4v3x-mj86 has daily bunker fuel prices.
5. Databento covers CBOT grains and CME palm oil (CPO) on GLBX.MDP3 from 2010-06-06. It does not list Euronext, Bursa Malaysia, Dalian or Zhengzhou. ICE US softs (IFUS.IMPACT) start only on 2018-12-23 and need a $199/month subscription or $10/GB usage. For week 1, use Yahoo SB=F and KC=F, which go back to 2000.
6. Yahoo continuous futures are reachable and have long history: ZC=F 2000-07-17, ZW=F 2000-07-17, KE=F 2000-09-21, ZS=F 2000-09-15, ZM=F 2000-05-15, ZL=F 2000-03, ZO=F/ZR=F 1999-09-14, SB=F 2000-03-01, KC=F/CC=F/CT=F 2000-01-03, BDRY 2018-03-22. The API is unofficial and comes with no redistribution licence.
7. Weather (ENSO): a very strong El Niño is under way. NOAA's ONI for Aug-Oct 2026 is +2.46; CPC now uses the relative index RONI, which is +1.97. CPC issued an El Niño Advisory on 2026-10-08, and PAGASA reported a "Very Strong El Niño" on 2026-11-04. This is the single most important input for the requirements forecast and for Philippine corn and sugar output.
8. Philippine domestic data: the PSA OpenSTAT PxWeb API works without a key. Usable tables include yellow corn farmgate prices (0032M4AFN01.px, 2010-2026), rice and corn stocks (0032E4ECNV0.px, 1980-2026), palay and corn production (0012E4EVCP0.px, 1987-2026) and cereal wholesale prices (0052M4AWB01.px).
9. USDA FAS: the Open Data API (PSD, ESR and GATS trade data) uses a free key sent in an API_KEY header; endpoint paths were confirmed from the Swagger spec. GAIN report PDFs download directly through apps.fas.usda.gov/newgainapi (the Sept-2026 Philippines Grain & Feed Update RP2026-0030 came through, 23 pages).
10. Barley/malt, EU malting barley, Australian barley cash, molasses and hops have no free machine-readable price feed. These need proxies or a paid Platts/Argus/AgriCensus subscription, and should be shown as a "Modeled" or empty state in week 1.

## Key numbers
- CFTC code Corn (CBOT): 002602 [high] https://publicreporting.cftc.gov/resource/72hh-3qpy.json (report 2026-11-03) as of 2026-11-03
- CFTC code Wheat SRW (CBOT): 001602 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Wheat HRW / KC (CBOT): 001612 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Soybeans: 005602 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Soybean Meal: 026603 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Soybean Oil: 007601 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Sugar No.11 (ICE US): 080732 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code CME USD Malaysian Crude Palm Oil: 037021 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Coffee C: 083731 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- CFTC code Non Fat Dry Milk: 052642 [high] CFTC Socrata 72hh-3qpy as of 2026-11-03
- Gulf to Japan bulk grain ocean freight: 76 USD/t [high] https://agtransport.usda.gov/resource/kuwq-7w23.json as of 2026-10
- PNW to Japan bulk grain ocean freight: 38 USD/t [high] https://agtransport.usda.gov/resource/kuwq-7w23.json as of 2026-10
- USD/PHP BSP monthly average (Nov-2026 MTD): 63.449 PHP per USD [high] https://www.bsp.gov.ph/statistics/external/day99_data.aspx as of 2026-11-06
- USD/PHP ECB reference (Frankfurter): 63.017 PHP per USD [high] https://api.frankfurter.dev/v1/latest?from=USD&to=PHP as of 2026-11-06
- NOAA ONI ASO 2026: +2.46 degC anomaly [high] https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt as of 2026-10
- NOAA RONI ASO 2026: +1.97 degC relative anomaly [high] https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt as of 2026-10
- Databento GLBX.MDP3 history start: 2010-06-06 [high] https://databento.com/catalog/cme/GLBX.MDP3/futures/ZC as of 2026-11-08
- Databento IFUS.IMPACT history start: 2018-12-23 [high] https://databento.com/blog/introducing-ice-futures-us as of 2025-06-18
- Databento new-account free credit: 125 USD (expires 6 months) [high] https://databento.com/pricing as of 2026-11-08
- Databento Standard plan: 199 USD/month [high] https://databento.com/pricing as of 2026-11-08
- Databento IFUS usage-based rate: 10 USD/GB [medium] https://databento.com/blog/introducing-ice-futures-us as of 2025-06-18
- Databento daily incremental ohlcv-1d pull cost (CF experience): ~0.001 USD/day [medium] C:\Development Projects\CommodityFutures\DATA_SOURCES.md as of 2026
- Yahoo ZC=F first trade date: 2000-07-17 [high] https://query1.finance.yahoo.com/v8/finance/chart/ZC=F as of 2026-11-08
- Yahoo PHP=X first date: 2003-12-01 [high] https://query1.finance.yahoo.com/v8/finance/chart/PHP=X as of 2026-11-08
- Yahoo BDRY first trade date: 2018-03-22 [high] https://query1.finance.yahoo.com/v8/finance/chart/BDRY as of 2026-11-08
- IMF corn price (PMAIZMTUSDM): 236.92 USD/t [high] https://fred.stlouisfed.org/series/PMAIZMTUSDM as of 2026-09
- IMF wheat price (PWHEAMTUSDM): 246.85 USD/t [high] https://fred.stlouisfed.org/series/PWHEAMTUSDM as of 2026-09
- IMF soybean meal (PSMEAUSDM): 488.27 USD/t [high] https://fred.stlouisfed.org/series/PSMEAUSDM as of 2026-09
- IMF barley (PBARLUSDM) - suspect level: 125.11 USD/t [low] https://fred.stlouisfed.org/series/PBARLUSDM as of 2026-09
- IMF palm oil (PPOILUSDM): 1133.13 USD/t [high] https://fred.stlouisfed.org/series/PPOILUSDM as of 2026-09
- FAO Food Price Index: 133.9 points [high] https://www.fao.org/worldfoodsituation/foodpricesindex/en/ as of 2026-10 (released 2026-11-06)
- World Bank CMO grain price change forecast: +14% (2026), +9% (2027) [medium] https://millermagazine.com/blog/world-bank-forecasts-sharp-rise-in-grain-prices-through-2027-7100 as of 2026-10
- World Bank CMO corn forecast: 223 (2026) / 235 (2027) USD/t [medium] press coverage of CMO Oct-2026 as of 2026-10
- US Gulf ULSD diesel (DDFUELUSGULF): 4.525 USD/gal [high] https://fred.stlouisfed.org/series/DDFUELUSGULF as of 2026-11-03
- NASS QuickStats per-call record limit: 50000 records [high] https://quickstats.nass.usda.gov/api as of 2026-11-08

## Recommendations
- Build the week-1 data layer from the 12 sources in §16. All are free or cost cents, and most plug into existing Paloma adapters (cot.ts, fred.ts, databento ingest, yahoo-finance.service.ts) by adding symbols, codes and series ids rather than new code.
- Add the CFTC codes to the commodity spec table: 002602, 001602, 001612, 005602, 026603, 007601, 080732, 037021, 083731, 052642. Paloma's cot.ts already queries by exact code.
- Extend the Databento GLBX roots to ZC, ZW, KE, ZS, ZM, ZL, ZO, ZR and CPO for 2010→ per-contract bars and open interest, keeping the free get_cost guard. Defer IFUS (sugar, coffee) to P2: history only starts 2018-12-23 and it needs the $199/month plan. Use Yahoo SB=F and KC=F in week 1 with an 'indicative' label.
- Treat FX as BSP-first: scrape day99_data.aspx daily as the booking rate, with Frankfurter (ECB) and Yahoo PHP=X as labelled fallbacks. Do not look for a FRED USD/PHP series; none exists.
- Model landed cost to Manila as FOB (futures + basis) + ocean freight (agtransport kuwq-7w23 Gulf/PNW→Japan, plus a modelled Manila differential with the 'Modeled' chip) + bunker (4v3x-mj86) + tariff + FX (BSP) + port and handling.
- Put El Niño front and centre in the CFO demo. ONI is +2.46 and RONI +1.97 for Aug-Oct 2026, CPC expects strong-to-very-strong through JFM 2027, and PAGASA reports 'Very Strong'. Tie it to Philippine corn, sugar and rice supply cuts (GAIN Sep/Oct-2026) and higher import needs.
- Use the PSA OpenSTAT PxWeb API (no key) for the domestic side: yellow corn farmgate (0032M4AFN01.px, Commodity=3), corn stocks (0032E4ECNV0.px), production (0012E4EVCP0.px), and hog/poultry inventory under 2E/LP as feed-demand drivers in the requirements forecast. Request one year per call.
- Use World Bank CMO and IMF/Pink Sheet series as external consensus and benchmark lines in the Forecast Lab, so every in-house model's error is measured against a public forecast.
- For barley/malt, hops, molasses and EU or Australian barley cash, show an explicit empty or 'Modeled' state in week 1. Budget for a paid feed (S&P Platts, Argus, AgriCensus, or SMC's own supplier quotes) in the 90-day roadmap, and offer to load SMC's historical purchase prices as the best barley series.
- Use the GAIN newgainapi download pattern to build an AI research corpus of Manila Grain & Feed, Sugar, Oilseeds and Livestock reports. Add pdf-parse or pdfjs-dist to the server, since no PDF library is installed in either repo today.
- Fetch usda.gov, fas.usda.gov and ams.usda.gov server-side with a browser User-Agent, as CF usda-wasde.ts does. Cache everything in SQLite with source, as_of and fetched_at so the UI can show provenance and freshness.
- Write docs/procurement/DATA_SOURCES.md mirroring CommodityFutures' DATA_SOURCES.md: per-source auth, cadence, publication-date gating so backtests don't see data early, and the ToS caveats (Yahoo unofficial, NASS notice, CC-BY attribution, Databento redistribution).

## Gaps
- The shared WebSearch budget (200 calls per session) ran out partway through. I did not work around it; remaining checks used WebFetch on known primary URLs only.
- PSD and ESR commodity and country codes are not verified because there was no FAS API key. The codes given (corn 0440000, wheat 0410000, barley 0430000, SBM 0813100, sugar 0612000, palm oil 4243000, milled rice 0422110, Philippines=RP) are commonly cited but medium confidence; confirm via /api/psd/commodities and /api/psd/countries. The 1,000 requests/hour quota is third-party sourced.
- I could not read the figures in GAIN RP2026-0030 (Philippines Grain & Feed Update, Sept-2026). The PDF downloaded but there is no PDF text tool (no pypdf, poppler, pdf-parse or pdfjs). Corn import (~2.3 MMT), production (~8.05-8.10 MMT) and wheat import (~7 MMT) figures come from press coverage only.
- 2026 WASDE release dates were not verified (Nov-2026 likely about the 10th; ERS wheat files next update 2026-11-12). No official WASDE JSON endpoint was found; CSV only.
- MARS/MyMarketNews: the docs pages timed out, and grain cash-bid report slug ids were not identified.
- FAO FPMA API endpoints are not publicly documented and the dashboard is JavaScript-only. AMIS Market Monitor cadence and downloads were not verified (JavaScript-rendered site).
- DA Bantay Presyo and da.gov.ph price monitoring returned ECONNRESET, so formats and coverage are unverified.
- Euronext EBM settlement and EOD access terms and Bursa FCPO free data were not verified (page did not render, or 403). Euronext and Bursa are not on Databento.
- Barley/malt: I found no free machine-readable price source for Australian barley cash (CGX publishes nothing public), EU malting barley FOB Creil, or malt. Platts and Argus are paid. The IMF PBARLUSDM level (125 $/t) looks implausible and its methodology was not checked.
- Whether the World Bank Pink Sheet still quotes barley is unconfirmed (no PDF text extraction). The exact CC-BY version is not stated on the landing page.
- Molasses prices: there is no free PH DOE or SRA molasses price feed; only the SRA bioethanol reference price was found. SRA file formats (view_file links) were not opened.
- IFEU.IMPACT product list (London white sugar, robusta, London cocoa) and history start were not confirmed. Databento's per-GB rate for GLBX ohlcv-1d was not published on the pricing page; the cost estimates are based on CommodityFutures' experience.
- GDT historical data needs the paid GDT Insight subscription; free results pages showed 'information currently unavailable' at fetch time.
- Frankfurter historical range endpoint not tested. BSP has no download or API, only HTML tables to scrape.
- IGC GOI sub-index page URL returned 404; GOI history and the IGC freight index appear to be subscriber-only.
- Yahoo metadata quirks: an SB=F timestamp was mis-converted to 2027, and CT=F is labelled NYM though cotton trades on ICE US. Price levels were taken as returned and not cross-checked against exchange settlements.

## Reusable
- [copy-code] CFTC COT fetch by exact contract code (add grain/soft codes) — C:\Development Projects\Paloma\server\macro\cot.ts: Add specs with cot.code = 002602/001602/001612/005602/026603/007601/080732/037021/083731/052642; no code change needed.
- [copy-code] FRED client for IMF commodity + diesel + PPI series — C:\Development Projects\Paloma\server\macro\fred.ts: Register PMAIZMTUSDM, PWHEAMTUSDM, PSMEAUSDM, PBARLUSDM, PSUGAISAUSDM, PPOILUSDM, PRICENPQUSDM, DDFUELUSGULF, PCU483111483111, WPU012 in the macro catalog.
- [copy-code] Databento GLBX ingest with cost guard — C:\Development Projects\Paloma\server\marketdata\databento\ (client.ts, ingest.ts, parse.ts): Add roots ZC, ZW, KE, ZS, ZM, ZL, ZO, ZR, CPO; reuse contract_bars plus open interest (statistics stat_type 9).
- [port-pattern] WASDE consolidated CSV parser (browser UA, long format) — C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts: Port into server/procurement/data/wasde.ts; keep publication-date gating (pubTimestamp).
- [port-pattern] NASS QuickStats adapter + ASB release-calendar parser — C:\Development Projects\CommodityFutures\lib\data\usda-nass.ts, usda-asb.ts: Port for US stocks and crop-progress drivers; reuse the calendar.ics parser for the event-risk calendar.
- [port-pattern] FAS ESR adapter (same base and key as PSD/GATS) — C:\Development Projects\CommodityFutures\lib\data\fas-esr.ts: Generalise FAS_ESR_BASE to https://apps.fas.usda.gov/OpenData and add /api/psd/commodity/{c}/country/{cc}/year/{MY} for Philippines balance sheets; send the API_KEY header.
- [reference-only] ICE IFUS entitlement/cost probe script — C:\Development Projects\CommodityFutures\scripts\probe-ice.ts: Run before any paid Sugar No.11 / Coffee pull in P2.
- [copy-code] agtransport Socrata SoQL queries for freight — https://agtransport.usda.gov/resource/kuwq-7w23.json?$order=yearmonth DESC ; /resource/8uye-ieij.json ; /resource/4v3x-mj86.json: Small fetcher writing monthly Gulf/PNW→Japan $/t, weekly vessel indices and daily bunker into SQLite; feeds the landed-cost freight leg.
- [port-pattern] PSA OpenSTAT PxWeb POST query pattern — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px (Commodity code 3 = yellow corn), 2E/CS/0032E4ECNV0.px, 2E/CS/0012E4EVCP0.px: POST {query:[{code:'Commodity',selection:{filter:'item',values:['3']}},{code:'Geolocation',...},{code:'Year',...}],response:{format:'json-stat2'}}; request one year per call.
- [port-pattern] Data-provenance documentation template — C:\Development Projects\CommodityFutures\DATA_SOURCES.md: Clone its structure for docs/procurement/DATA_SOURCES.md (auth, cadence, publication-date gating, verify script, cost guard).
- [port-pattern] GAIN report download URL pattern — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName={Report Name}_Manila_Philippines_RP{YYYY}-{NNNN}.pdf: Pull Manila GAIN PDFs into an AI research corpus; needs pdf-parse or pdfjs-dist added to the server.
- [copy-code] FAO Food Price Index CSV — https://www.fao.org/media/docs/worldfoodsituationlibraries/wfs-library/food_price_indices_data.csv?sfvrsn=523ebd2a_85&download=true (CC-BY (FAO)): Monthly context tile; CC-BY attribution.

## Report
# Data source catalogue: Philippines grain & food procurement module

Research date: 2026-11-08 (Sunday). "Verified" means I fetched the source live today. WebSearch hit its shared session budget partway through. After that I only used WebFetch on known primary URLs and did not work around the limit.

Legend: **W1** = must-have for the week-1 CFO demo · **P2** = 90-day roadmap · **GAP** = no free machine-readable source.

---

## 0. What already exists (reuse map)

| Asset | Path | Reuse |
|---|---|---|
| CFTC COT, selects markets by exact `cftc_contract_market_code` | `C:\Development Projects\Paloma\server\macro\cot.ts` (+ `cot-repo.ts`) | Add the grain/soft codes from §5. No code change needed. |
| FRED client | `C:\Development Projects\Paloma\server\macro\fred.ts` (`https://api.stlouisfed.org/fred/series/observations`) | Add the IMF commodity series, diesel and PPI series from §6. |
| Databento HTTP client and ingest (GLBX.MDP3, cost-guarded) | `C:\Development Projects\Paloma\server\marketdata\databento\client.ts`, `ingest.ts`, migrations `030/031` | Extend roots to ZC, ZW, KE, ZS, ZM, ZL, ZO, ZR, CPO. |
| Yahoo (`yahoo-finance2`) | `C:\Development Projects\Paloma\server\services\yahoo-finance.service.ts`, `server\marketdata\yahoo.ts` | Use for softs, PHP=X and BDRY. |
| NASS QuickStats adapter + ASB release calendar | `C:\Development Projects\CommodityFutures\lib\data\usda-nass.ts`, `usda-asb.ts` | Port the code. Its timestamps follow publication date, so backtests don't see data early. |
| WASDE CSV parser | `C:\Development Projects\CommodityFutures\lib\data\usda-wasde.ts` | Port the code. It already handles the usda.gov browser-UA/403 problem. |
| FAS ESR adapter | `C:\Development Projects\CommodityFutures\lib\data\fas-esr.ts` (`https://apps.fas.usda.gov/OpenData/api/esr`) | Port it and add PSD and GATS endpoints on the same base and key. |
| AMS MARS v1.2 + MPR DataMart | `C:\Development Projects\CommodityFutures\lib\data\usda-ams.ts` | Use for P2 grain bids. Slugs still need to be found. |
| Databento ICE probe and softs dataset ids | `C:\Development Projects\CommodityFutures\scripts\probe-ice.ts`, `lib\universe\datasets.ts` (`IFUS = "IFUS.IMPACT"`) | Run this check before any paid IFUS pull. |
| Data-provenance doc pattern | `C:\Development Projects\CommodityFutures\DATA_SOURCES.md` | Copy its structure for a `docs/procurement/DATA_SOURCES.md`. |

---

## 1. USDA FAS: PSD, ESR, GATS (Open Data API) and GAIN

**FAS Open Data API, W1 (PSD), P2 (ESR, GATS)**
- Base: `https://apps.fas.usda.gov/OpenData`. Auth is a free key from api.data.gov, sent as the `API_KEY` HTTP header. Source: Swagger spec at https://apps.fas.usda.gov/opendata/swagger/docs/v1, fetched 2026-11-08.
- PSD endpoints:
  - `/api/psd/commodity/{commodityCode}/country/{countryCode}/year/{marketYear}`
  - `/api/psd/commodity/{code}/country/all/year/{MY}`
  - `/api/psd/commodity/{code}/world/year/{MY}`
  - `/api/psd/commodity/{code}/dataReleaseDates`
  - Lookup lists: `/api/psd/commodities`, `/api/psd/countries`, `/api/psd/commodityAttributes`, `/api/psd/unitsOfMeasure`
- ESR endpoints:
  - `/api/esr/exports/commodityCode/{c}/countryCode/{cc}/marketYear/{MY}`
  - `/api/esr/exports/commodityCode/{c}/allCountries/marketYear/{MY}`
  - Lookup lists: `/api/esr/commodities`, `/api/esr/countries`, `/api/esr/datareleasedates`
- GATS endpoints: `/api/gats/censusExports/partnerCode/{p}/year/{y}/month/{m}` (US exports to the Philippines by HS code, monthly) and `/api/gats/UNTradeImports/reporterCode/{r}/year/{y}` (UN Comtrade imports, annual).
- Cadence: PSD updates monthly with WASDE (~10th–12th). ESR is weekly, published Thursday 8:30 ET for the week ending the prior Thursday. GATS is monthly (Census).
- History: PSD goes back to 1960/61 for most grains. ESR covers about 1990 onward.
- Format: JSON.
- Rate limit: 1,000 requests/hour, per a third-party source (https://pypi.org/project/xippios-usda-psd/), not confirmed by FAS.
- Commodity and country codes are **unverified**: I had no key to call the lookup endpoints. Commonly cited PSD codes are corn 0440000, wheat 0410000, barley 0430000, soybean meal 0813100, centrifugal sugar 0612000, palm oil 4243000, milled rice 0422110, with Philippines = "RP". Confirm at runtime from `/api/psd/commodities` and `/api/psd/countries`.
- Feeds:
  - *Market Intelligence → Philippines balance sheet* (corn and wheat imports, feed use, ending stocks).
  - *Requirement forecast* as an external anchor.
  - *US export competition* (ESR sales to the Philippines; the Philippines is a top US wheat buyer).
- Alternative: bulk CSV ZIPs from PSD Online (apps.fas.usda.gov/psdonline). The downloads page is a JavaScript app, so I could not read the file names.

**GAIN reports, W1 (as AI research context)**
- Download pattern (works, no key): `https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf`. The 688.8 KB, 23-page PDF was retrieved 2026-11-08.
- Search UI: gain.fas.usda.gov. Landing pages under `www.fas.usda.gov/data/gain/...` return HTTP 403 to non-browser clients.
- Relevant Manila reports in 2026:
  - Grain & Feed Annual RP2026-0007 (Mar-2026)
  - Grain & Feed Update RP2026-0030 (2026-09-23)
  - Sugar Semi-annual (Oct-2026)
  - Oilseeds & Products Annual (Apr-2026)
  - Livestock & Products Annual RP2026-0022 (Sep-2026)
  - Food Processing Ingredients Annual RP2026-0010 (Apr-2026)
  - FAIRS (Apr-2026)
  - Retail Foods (Oct-2026)
- Sep-2026 update headline (from the FAS summary page as shown in search results): MY2026/27 corn production cut on lower yields, corn imports up sharply on feed demand, wheat imports steady (milling demand offsets a shift to corn in feed), peso weakness raising import costs, rice output cut on a moderate-to-strong El Niño. Source: https://www.fas.usda.gov/data/gain/2026/09/philippines-grain-and-feed-update.
- Press coverage cites MY2026/27 corn imports of about 2.3 MMT, production of about 8.05–8.10 MMT, and wheat imports of about 7 MMT. These are **unverified**: I could not extract text from the PDF because no PDF library is installed.
- Format: PDF, ~monthly per country. Feeds the *AI Research Brief* (retrieval over GAIN text) and *policy and tariff watch*.

## 2. USDA NASS QuickStats, P2 (W1 only if reusing the CF adapter)
- `https://quickstats.nass.usda.gov/api/api_GET/`, plus `get_param_values/` and `get_counts/`. Source: https://quickstats.nass.usda.gov/api, fetched 2026-11-08.
- Free key by email. Maximum 50,000 records per call ("exceeds limit = 50000"). Output is JSON, XML or CSV.
- ToS: apps must display a notice that they use the NASS API but are not endorsed by NASS.
- Cadence follows each report: Crop Progress weekly, Grain Stocks quarterly, Crop Production monthly. History goes back to the 1860s for some series.
- Feeds the *US supply-side drivers* in the price model (stocks, yields, crop condition). The release calendar is at `https://www.nass.usda.gov/Publications/Calendar/calendar.ics` and is already parsed in CF `usda-asb.ts`.

## 3. USDA AMS: Market News (MARS) and Grain Transportation Report

**MARS / MyMarketNews API, P2**
- `https://marsapi.ams.usda.gov/services/v1.2/reports/{slugId}`, HTTP Basic auth with the key as username (per CF `usda-ams.ts`).
- The official authentication page says every request needs a key (https://mymarketnews.ams.usda.gov/mymarketnews-api/authentication). It timed out on fetch today.
- CF found that the key-scoped listing excludes the LM_ livestock family; those come from the keyless MPR DataMart at `https://mpr.datamart.ams.usda.gov/services/v1.1/reports/{id}`.
- Grain cash-bid report slugs were **not identified**.
- Feeds the *US basis and cash bids* panel and the *FOB Gulf/PNW* leg of landed cost.

**Ocean freight, barge, rail via agtransport.usda.gov (Socrata), W1**
- Base: `https://agtransport.usda.gov/resource/{id}.json`. No key needed; an optional Socrata app token raises limits. Format is JSON or CSV with SoQL queries.
- Datasets:
  - **`kuwq-7w23`** "Comparing Vessel Rate Spreads to Exports by Port Region". Monthly. Columns: `gulf_to_japan`, `pnw_to_japan`, `gulf_pnw_spread`, plus inspection shares. Rows updated 2026-11-05. Latest: **Oct-2026 Gulf→Japan 76 $/t, PNW→Japan 38 $/t** (Sep 76.38 / 37.31; Aug 72.94 / 36.75). Fetched 2026-11-08 from `/resource/kuwq-7w23.json?$order=yearmonth DESC`.
  - **`8uye-ieij`** "Grain Transportation Cost Indicators". Weekly, indexed to 2017 = 100. Columns: Truck, `shuttle_train`, Barge, `Gulf_Vessel`, `Pacific_Vessel`. Rows updated 2026-11-08.
  - **`4v3x-mj86`** Daily Bunker Fuel Prices: VLSFO, MGO, IFO180 and IFO380 averaged over 20 ports. Updated 2026-11-05.
  - `deqi-uken` Downbound Grain Barge Rates (weekly) and `svms-9yya` (one-month-forward barge).
  - `sruw-w49i` Grain Inspections.
  - `x88w-atzp` Weekly On-Highway Diesel.
  - `dtp5-fwp8` Container Ocean Freight Rates (Drewry sample).
- The underlying vessel rates come from O'Neil Commodity Consulting, as credited in the GTR PDFs.
- The Gulf/PNW→Japan rate is the closest free proxy for US→Manila Panamax/Supramax freight. Model Manila as Japan plus a modelled differential and show the "Modeled" chip.
- GTR PDF: published weekly on Thursday at `https://www.ams.usda.gov/sites/default/files/media/GTRMMDDYYYY.pdf`, e.g. GTR04232026.pdf. The ams.usda.gov pages return HTTP 403 to non-browser clients.
- Feeds the *Landed-cost waterfall (freight leg)*, a freight-risk tile, and the timing signal (PNW vs Gulf origin choice).

## 4. WASDE and ERS

**WASDE, W1**
- Consolidated historical CSV: `https://www.usda.gov/sites/default/files/documents/oce-wasde-report-data-{YYYY-MM}.csv`. Each file contains the full 2010→ history in long format (`ReportDate, Commodity, Attribute, Region, MarketYear, Value`). Source: CF `DATA_SOURCES.md` §3a and search result https://www.usda.gov/node/42884, which lists Jan–Jul/Aug 2026 CSVs.
- Text report: `https://www.usda.gov/oce/commodity/wasde/wasde{MMYY}.txt` (e.g. wasde0926.txt).
- **No official JSON** was found. The CSV files do not include later revisions; USDA points to PSD for revised history.
- usda.gov returns HTTP 403 to default user agents; CF uses a browser UA.
- Cadence: monthly, around the 9th–12th. The Nov-2026 date is not verified; ERS wheat files are next updated 2026-11-12, which implies WASDE on or just before that.
- Feeds the *Market Intelligence world balance sheet*, the *stocks-to-use price driver*, and an event-risk calendar ("WASDE in 3 days, consider deferring the buy").

**ERS Feed Grains Database, P2**
- Yearbook tables in XLSX. ERS discontinued the custom query and CSV in May 2025 and later partly restored machine-readable CSVs; status is mixed. Updated in line with WASDE (e.g. 2026-03-11). Source: https://www.ers.usda.gov/data-products/feed-grains-database.
- DataLumos keeps an archived CSV mirror (feed-grains-yearbook-all-years.csv, 16.1 MB, 2026-03-25).

**ERS Wheat Data, P2**
- "Wheat Data-All Years" (XLSX or ZIP, some series back to 1886) and "Wheat By-Class Quarterly". Last updated 2026-10-13, next 2026-11-12, monthly. Source: https://www.ers.usda.gov/data-products/wheat-data, fetched 2026-11-08.
- Feeds the HRW / SRW / HRS class spreads that matter for milling-wheat sourcing (SMC's San Miguel Mills / flour business).

## 5. CFTC Commitments of Traders, W1

- Socrata endpoint: `https://publicreporting.cftc.gov/resource/72hh-3qpy.json` (Disaggregated, futures only). An optional `CFTC_APP_TOKEN` raises limits.
- Released Fridays 15:30 ET for the Tuesday position date. History from 2006 in this dataset; the legacy report goes back much further.
- Codes below were pulled live for report date 2026-11-03 on 2026-11-08:

| Market | `cftc_contract_market_code` |
|---|---|
| CORN – CBOT | **002602** |
| WHEAT-SRW – CBOT | **001602** |
| WHEAT-HRW (KC) – CBOT | **001612** |
| WHEAT-HRSpring – MIAX Futures (ex-MGEX) | 001626 |
| SOYBEANS – CBOT | **005602** |
| SOYBEAN MEAL – CBOT | **026603** |
| SOYBEAN OIL – CBOT | **007601** |
| SUGAR NO. 11 – ICE US | **080732** |
| COFFEE C – ICE US | 083731 |
| COCOA – ICE US | 073732 |
| COTTON NO. 2 – ICE US | 033661 |
| CANOLA – ICE US | 135731 |
| ROUGH RICE – CBOT | 039601 |
| USD Malaysian Crude Palm Oil Calendar – CME | 037021 |
| NON FAT DRY MILK – CME | 052642 |
| MILK Class III – CME | 052641 |
| DRY WHEY – CME | 052645 |
| LEAN HOGS – CME | 054642 |
| LIVE CATTLE – CME | 057642 |

- Oats did not appear in the 2026-11-03 rows.
- Feeds a *positioning overlay* (managed-money net % of open interest, 3-year percentile) in the AI "is the window aligned?" check and in crowding risk. Paloma's `cot.ts` only accepts codes matching `^[0-9A-Z]+$`; all of the above qualify.

## 6. FRED (Federal Reserve Bank of St. Louis), W1

- `https://api.stlouisfed.org/fred/series/observations?series_id=…&api_key=…&file_type=json`. Free key, already wired in Paloma.
- **USD/PHP: none.** `DEXPHUS` returns 404 and `CCUSMA02PHM618N` returns 404. A FRED search for "Philippines exchange rate" (2026-11-08) found only annual series (`FXRATEPHA618NUPN` 1950–2010, `XRNCUSPHA618NRUG` 1950–2023) and BIS effective-rate indices (`NBPHBIS`, `RBPHBIS`, monthly, Jan-1994 to Jul-2026). Use §8 for FX.
- IMF commodity prices via FRED (monthly, USD; last updated 2026-10-22; Sep-2026 values verified):

| Series | Sep-2026 value |
|---|---|
| `PMAIZMTUSDM` corn | 236.92 $/t |
| `PWHEAMTUSDM` wheat | 246.85 $/t |
| `PSMEAUSDM` soybean meal | 488.27 $/t |
| `PBARLUSDM` barley | **125.11 $/t** |
| `PSUGAISAUSDM` sugar No.11 | 17.94 c/lb |
| `PPOILUSDM` palm oil | 1,133.13 $/t |
| `PRICENPQUSDM` rice (Thai) | 466.45 $/t |

  The barley figure looks far below any traded feed or malting barley price. Treat it as a stale or methodology-limited series, never as a malting-barley benchmark. Not verified: `PCOFFOTMUSDM`, `PSOYBUSDM`, `PROIL`, `PFOODINDEXM`.
- Cost drivers:
  - `DDFUELUSGULF` US Gulf Coast ULSD, daily: 4.525 $/gal on 2026-11-03.
  - `PCU483111483111` PPI Deep Sea Freight, monthly: 534.796 for Sep-2026; next release 2026-11-13.
  - `WPU012` PPI Grains, monthly: 203.861 for Sep-2026.
- Shipping indices: FRED has **no Baltic Dry Index**. Use BDRY (§7) or the agtransport vessel indices (§3).
- Feeds price history for the non-futures commodities (barley, rice, palm), the *Forecast Lab* baseline series and the landed-cost drivers.

## 7. Yahoo Finance (unofficial), W1 with a ToS caveat

- Endpoint: `https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=max&interval=1d`. No key. Unofficial, with no licence for redistribution or commercial display.
- Paloma already uses `yahoo-finance2`. First trade dates verified 2026-11-08:

| Ticker | First trade date | Unit / exchange | Last price |
|---|---|---|---|
| ZC=F | 2000-07-17 | USc/bu, CBOT | 441.5 |
| ZW=F | 2000-07-17 | USc | 591.25 |
| KE=F | 2000-09-21 | USc | 632.5 |
| ZS=F | 2000-09-15 | USc | 1193.75 |
| ZM=F | 2000-05-15 | USD/short ton | 319.2 |
| ZL=F | 2000-03-13 | USc/lb | 62.26 |
| ZO=F | 1999-09-14 | USc | 334.0 |
| ZR=F | 1999-09-14 | USD/cwt | 18.255 |
| SB=F | 2000-03-01 | USc/lb, ICE | 18.25 |
| KC=F | 2000-01-03 | USc/lb | 280.15 |
| CC=F | 2000-01-03 | USD/t | 5119 |
| CT=F | 2000-01-03 | USc/lb | 78.54 |
| PHP=X | 2003-12-01 | | 63.03 |
| BDRY | 2018-03-22 | NYSE Arca | 13.24 |

- Yahoo labels CT=F with exchange "NYM", which is a metadata quirk; cotton trades on ICE US.
- These are continuous front-month series with unadjusted roll gaps. Never use them for P&L-grade backtests; use Databento per-contract data for that.
- Feeds W1 charts and the forecast baseline for softs and FX. It is the fallback when Databento is unavailable.

## 8. FX: BSP, ECB and Frankfurter, W1

- **BSP** daily PHP per USD: https://www.bsp.gov.ph/statistics/external/day99_data.aspx is an HTML table covering 13 months (Nov-25 to Nov-26), with no download. Updated 2026-11-06; Nov-2026 month-to-date average **63.449**. The monthly-average table is tab12_pus_data.aspx. This is the rate SMC treasury books at, so scrape it daily.
- **Frankfurter** (ECB reference rates): `https://api.frankfurter.dev/v1/latest?from=USD&to=PHP` returned **63.017 on 2026-11-06**. No key. History runs from 1999 through the `/v1/{start}..{end}` range endpoint, though I did not test the range call. This is the ECB rate, not the BSP rate; label it accordingly.
- **Yahoo PHP=X**: intraday, from 2003.
- Feeds the *Landed cost in PHP*, a *FX hedge* tile, and budget-rate versus spot variance on the CFO page.

## 9. Databento (paid, usage-based)

- Datasets listed at https://databento.com/docs/venues-and-datasets (2026-11-08): GLBX.MDP3 (CME/CBOT/NYMEX/COMEX), IFUS.IMPACT (ICE Futures US), IFEU.IMPACT (ICE Europe Commodities), NDEX.IMPACT (ICE Endex), XEUR.EOBI (Eurex), XEEE.EOBI (EEX), and others. **Not available: Euronext (MATIF milling wheat, rapeseed, corn), Bursa Malaysia, SGX, Dalian, Zhengzhou, B3.**
- **GLBX.MDP3** history from 2010-06-06 (https://databento.com/catalog/cme/GLBX.MDP3/futures/ZC). ZC, ZW, KE, ZS, ZM, ZL, ZO, ZR and **CPO** (USD Malaysian Crude Palm Oil Calendar, also from 2010-06-06) are all on Globex. Schemas include ohlcv-1d and statistics (open interest, stat_type 9). Sample prices 2026-11-02: ZCZ6 447.75, ZCH7 461.50, ZCK7 470.00. **W1**: the existing Paloma ingest only needs new roots.
- **IFUS.IMPACT** (Sugar No.11, coffee, cocoa, cotton, canola) history starts **2018-12-23** (launch post 2025-06-18: https://databento.com/blog/introducing-ice-futures-us; SB catalog page). Usage-based from $10/GB, or included in subscriptions from $199/month. ICE's own subscriber fees, e.g. $140/ID/month for "AGS & Financials", may apply for live data. **P2.**
- **IFEU.IMPACT**: products not confirmed. Check the catalog for London white sugar (W), robusta (RC) and London cocoa (C). **P2.**
- Pricing (https://databento.com/pricing, fetched 2026-11-08):
  - $125 free credit for new accounts, expiring after 6 months.
  - Standard plan $199/month: no licence fees, 16+ years of L0 history (OHLCV counts as L0).
  - Plus $1,750/month; Unlimited $4,500/month.
  - Historical data billed per GB uncompressed; CSV and JSON at no extra cost.
  - Redistribution is per publisher; most datasets allow it after 24 hours.
- Actual CF experience: incremental daily ohlcv-1d about **$0.001/day**; full per-contract OHLCV + open interest re-pull about **$3.75** (CF `DATA_SOURCES.md` §1, §1a). Grains ohlcv-1d for 9 roots × 16 years should be a few dollars. This is an **estimate (medium confidence)**; always run the free `metadata.get_cost` first.

## 10. World Bank, IMF, FAO, AMIS, IGC (international benchmarks)

**World Bank Pink Sheet, W1**
- Monthly XLSX: `https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx`
- Annual XLSX: `…/CMO-Historical-Data-Annual.xlsx`
- PDF: `…/CMO-Pink-Sheet-November-2026.pdf`
- Last updated 2026-11-03; next 2026-12-02, so roughly the 2nd business day of each month. Source: https://www.worldbank.org/en/research/commodity-markets, fetched 2026-11-08.
- Licence links to CC-BY (version not confirmed on the page).
- Monthly from 1960 for maize, wheat (HRW/SRW), rice, soybean meal, palm oil and sugar. I could not confirm whether barley is still quoted because PDF text extraction is unavailable here.
- Note: the folder hash in the URL changes each year (2025 used `18675f1d…-0050012025`). Scrape the landing page for the current href rather than hard-coding it.

**World Bank Commodity Markets Outlook (Oct-2026), W1 (as a forecast benchmark)**
- PDF: https://openknowledge.worldbank.org/bitstreams/b89c473c-d071-4aa4-9f4d-174281aaf0be/download. Next edition Apr-2027.
- Press coverage (Miller Magazine, UkrAgroConsult, Manila Bulletin 2026-10-29): grains +14% in 2026 and +9% in 2027; corn $223/t (2026) and $235/t (2027); soybean meal $430 → $471/t; food prices +10.3% and +7.2%; overall commodities +23% in 2026 and −7% in 2027. **Medium confidence**, press-sourced.
- Feeds the *Forecast Lab*, where it serves as an external consensus line for error comparison.

**IMF PCPS, W1 via FRED**
- data.imf.org dataset IMF.RES:PCPS; also on DBnomics (IMF/PCPS). Monthly; Excel database Sep-2026 edition.

**FAO Food Price Index, W1 (context tile)**
- Released 2026-11-06 for October: FFPI **133.9**; cereals 116.8, vegetable oils 199.2, meat 125.5, dairy 117.8, sugar 121.3 (+28.8% y/y). Next release 2026-12-04.
- CSV (nominal, monthly from 1990): `https://www.fao.org/media/docs/worldfoodsituationlibraries/wfs-library/food_price_indices_data.csv?sfvrsn=523ebd2a_85&download=true`. XLSX: `ffpi-data-2026-11.xlsx`. Fetched 2026-11-08.

**FAO FPMA tool and GIEWS, P2**
- Dashboard at https://fpma.fao.org/giews/fpmat4/ (JavaScript-only). Listed as a Digital Public Good with an "API, data portal" and CC-BY-4.0 licence. Coverage: 2,700+ domestic series in 130 countries; domestic data from 2000, international from 1996.
- **API endpoints not found publicly.** A community repo (github.com/tezamo/FPMA) withholds its code.
- GIEWS Philippines country brief: https://www.fao.org/giews/countrybrief/country.jsp?code=PHL.

**AMIS Market Monitor, P2, not verified**
- Monthly report on wheat, maize, rice and soybeans (amis-outlook.org). The site is JavaScript-rendered; I could not confirm cadence or downloads.

**IGC, P2**
- The free homepage shows daily "Market at a glance" prices: wheat, maize, barley, soybeans and rice over the last 10 days. As of 05-11-2026: Rouen wheat 259, US HRW Gulf 291, US SRW Gulf 261 (US$/t).
- The 2026/27 world total-grains production estimate is 2,427 Mt.
- GMR581 was published 2026-10-15.
- The GOI sub-index page URL returned 404. GOI history and the IGC freight index are subscriber-only. HTML only, no API.

## 11. Philippine domestic sources

**PSA OpenSTAT (PxWeb API), W1**
- Base: `https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/…`. Use GET for metadata and POST a JSON query with `"response":{"format":"csv"}` or json-stat. No key. The site root returns HTTP 403 to non-browser clients, but the API path responded.
- Verified tables (2026-11-08):
  - `2M/NFG/0032M4AFN01.px` Cereals farmgate prices by geolocation. Commodity code **3 = "Corn grain (maize) Yellow, matured"**, 2 = white. Years 2010–2026, monthly plus annual. Updated 2026-10-30.
  - `2M/NFG/0032M4AFN10/11/12.px` Livestock and poultry farmgate prices (hogs, broilers), monthly 2010–2026. Updated 2026-11-06. Relevant to Monterey and Magnolia margins.
  - `2M/NFG/0142M4EFGP0.px` Major crops farmgate prices by region, monthly 2010–2026 (includes sugarcane).
  - `2M/NWSNEW/0052M4AWB01.px` Cereals wholesale selling prices. Updated 2026-11-06.
  - `2E/CS/0032E4ECNV0.px` Rice and corn monthly stocks by sector (household, commercial, NFA), **1980–2026**. Updated 2026-11-05.
  - `2E/CS/0012E4EVCP0.px` Palay and corn production by quarter and province, 1987–2026. Updated 2026-10-29.
  - `2E/CS/0022E4EAHC0.px` Area harvested.
  - `2E/LP` (INV, PDN, SLA) Livestock and poultry inventory, production and slaughter.
  - `2M/DP/0062M4AFER1.px` Dealers' fertilizer prices.
- Known quirk: PxWeb pivots multi-value dimensions into columns, so request one year at a time (per a community project, github.com/TurtlesonFire/health-dashboard PR #3).
- Feeds the *domestic corn vs import-parity spread* (local corn competes with imported corn and feed wheat), the *Requirement Forecast* (hog and poultry inventory drives feed demand), and a harvest-season window (Philippine corn harvest).

**DA Bantay Presyo and daily price index, P2, not verified**
- bantaypresyo.da.gov.ph and da.gov.ph/price-monitoring both returned ECONNRESET. Known to publish NCR retail price PDFs and HTML for rice, corn grits, sugar, pork and chicken. Expect PDF scraping.

**SRA (Sugar Regulatory Administration), W1 (manual) / P2 (scraper)**
- https://www.sra.gov.ph/ publishes:
  - Sugar Supply & Demand Situation (2026-10-18)
  - Weekly Comparative Production (2026-10-18)
  - Sugar Statistics (2026-10-11)
  - Metro Manila Prices (2026-10-23)
  - Millsite Prices (2026-10-11)
  - **Bioethanol Reference Price** (first half of Oct-2026)
  - Molasses Order No. 2-A (import allocation, no prices)
- Files come through `view_file` links (likely PDF). Crop year labelled "2026-2027" (Sep–Aug by convention; not defined on the page).
- Feeds the *Sugar module*: domestic vs world No.11 parity, import-allocation risk, and El Niño cane impact. The Oct-2026 GAIN sugar semi-annual cut raw sugar output citing red-striped soft scale insect, El Niño and input costs.

**Molasses and ethanol (PH DOE / SRA): GAP**
- No free molasses price feed found. The SRA bioethanol reference price is the only official proxy. Relevant to Ginebra San Miguel (molasses/alcohol inputs).

## 12. Climate: ENSO and PAGASA, W1

- **NOAA CPC ONI**: `https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt`, fixed-width text from 1950. **ASO 2026 = +2.46** (JAS 2.16, JJA 1.80).
- **RONI**, relative ONI: `https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt`. **ASO 2026 = +1.97**. CPC's discussion now uses RONI for event thresholds; ≥ +2.5 counts as "historic". Plot both and label which is which.
- CPC ENSO discussion of 2026-10-08: El Niño Advisory, Niño-3.4 at +2.1 °C, >83% chance of a strong-to-very-strong El Niño through JFM 2027. Next issue **2026-11-12**. Source: https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml.
- **IRI** (2026-10-19): El Niño 100% for OND 2026 through MAM 2027, 92% AMJ, 60% MJJ, neutral most likely by JJA 2027. "We are no longer providing forecast data", so there is no download; scrape the HTML. Source: https://iri.columbia.edu/our-expertise/climate/forecasts/enso/current/.
- **PAGASA** (2026-11-04): "Very Strong El Niño" present, persisting into the first half of 2027 and peaking around end-2026. HTML and images only. Source: https://www.pagasa.dost.gov.ph/climate/el-nino-la-nina/monitoring.
- Feeds a *Risk Radar (El Niño flag)*, *domestic supply shock* scenarios (lower Philippine corn, rice and sugar output means more imports), and *Southern Hemisphere crop risk* (Australian wheat and barley, Brazil sugar).

## 13. Freight proxies

- **BDRY ETF** (Breakwave Dry Bulk Shipping, holds Capesize/Panamax/Supramax FFAs). Yahoo, from 2018-03-22, last 13.24. **W1** as a daily dry-bulk proxy.
- **USDA agtransport vessel indices** (§3). **W1.**
- **Freightos FBX**: container-only global and lane indices; redirects to freightos.com/enterprise/terminal; paid terminal. Not relevant to bulk grain, only to bagged and containerised inputs (malt, hops, milk powder). **P2.**
- **Baltic Exchange** (BDI, Panamax/Supramax routes P3A etc.): **paid** licence; no free API. **GAP.**
- **Bunker prices**: agtransport `4v3x-mj86` (daily). **W1.**

## 14. Non-US exchanges

- **Euronext** (MATIF Milling Wheat EBM, also corn and rapeseed): the product page https://live.euronext.com/en/product/commodities-futures/ebm-dpar did not render prices for the fetcher. Vendor codes: Bloomberg `CAA <Comdty>`, LSEG `0#BL2:`. EOD access and terms not verified; delayed web quotes only. Not on Databento. **P2.**
- **Bursa Malaysia FCPO**: bursamalaysia.com returned 403. **Use CME CPO on Databento GLBX (from 2010; CFTC 037021) instead.** **W1** via CPO.

## 15. Barley and malt, hops, milk powder, coffee

- **Barley and malt (San Miguel Brewery)**: **no liquid futures and no free cash feed.**
  - Clear Grain Exchange (cleargrain.com.au, formerly cgx.com.au) is an online exchange with free registration and short trading windows. It mentions market-data APIs for account holders but publishes no public price history.
  - Grain Central (graincentral.com) returned 403.
  - AEGIC: not fetched.
  - EU malting barley FOB Creil, Platts, Argus and AgriCensus: **paid**.
  - Proxies: IMF `PBARLUSDM` (questionable level), feed wheat (ZW/KE) and Euronext EBM as grain-complex correlates, and AUD/USD.
  - **Modeled chip mandatory.**
- **Hops**: BarthHaas Report 2024/2025 (gated PDF via form). 2024 world hop area 55,715 ha, production 113,528 t, beer output 1,875 mhl. Annual. **P2 / reference only.**
- **Milk powder (dairy, Magnolia)**:
  - GDT events are fortnightly on Tuesdays at 12:00 UTC: Event 415 on 2026-11-03, 416 on 2026-11-17, 417 on 2026-12-01, with GDT Pulse in between through Jan-2027 (https://www.globaldairytrade.info/en/gdt-events/calendar/).
  - Results pages are free to view and may be reproduced with credit. History needs the paid "GDT Insight".
  - Alternatives: CME NFDM (COT 052642) and the FAO dairy sub-index. **P2.**
- **Coffee**: ICE KC via Yahoo KC=F (2000→) for **W1**; Databento IFUS from 2018-12 in **P2**. COT 083731.

---

## 16. Week-1 must-have subset

| # | Source | Access | Module feature |
|---|---|---|---|
| 1 | Databento GLBX.MDP3 ohlcv-1d + statistics: ZC, ZW, KE, ZS, ZM, ZL, CPO (existing ingest) | key, ~$ cents | Price history, futures curve, entry-window backtest |
| 2 | Yahoo SB=F, KC=F, PHP=X, BDRY (plus grain fallbacks) | none (unofficial) | Softs prices, FX, freight proxy |
| 3 | CFTC 72hh-3qpy with the codes in §5 | none | Positioning overlay in the AI alignment check |
| 4 | FRED: IMF monthly set + DDFUELUSGULF + PCU483111483111 + WPU012 | free key (existing) | Barley, rice, palm history; cost drivers |
| 5 | BSP day99 (scrape) + Frankfurter | none | PHP landed cost, budget-rate variance |
| 6 | World Bank Pink Sheet XLSX + CMO Oct-2026 | none, CC-BY | Benchmark prices; consensus forecast line in Forecast Lab |
| 7 | agtransport kuwq-7w23, 8uye-ieij, 4v3x-mj86 | none | Freight leg of landed cost |
| 8 | NOAA ONI/RONI + CPC discussion + PAGASA | none | El Niño risk flag; scenario shocks |
| 9 | PSA OpenSTAT tables in §11 | none | Domestic corn farmgate vs import parity; hog/poultry inventory drives requirements |
| 10 | FAS PSD API (Philippines + world) and WASDE CSV | free key / none | Balance sheets; stocks-to-use driver; release-event calendar |
| 11 | GAIN PDFs (Manila) | none | AI research brief context |
| 12 | FAO FFPI CSV | none | Context tile |

Deferred: Databento IFUS/IFEU, MARS grain bids, NASS deep integration, ERS yearbooks, FPMA, AMIS, DA Bantay Presyo scraper, GDT history, BarthHaas, Euronext, Baltic, Platts/Argus.

## 17. Access problems and terms of use per source

- **403 to non-browser clients**: www.usda.gov (WASDE pages), www.fas.usda.gov, www.ams.usda.gov, openstat.psa.gov.ph root, bursamalaysia.com, graincentral.com. These worked: apps.fas.usda.gov/newgainapi, apps.fas.usda.gov/opendata swagger, agtransport Socrata, publicreporting.cftc.gov, PSA PxWeb API path, FRED, CPC, World Bank thedocs, FAO media. Use a browser UA and server-side fetches, as CF `usda-wasde.ts` already does.
- **Yahoo**: unofficial endpoint, no licence. Fine for internal analysis; for a CFO-facing commercial product, label it "indicative" or replace it with Databento.
- **Databento**: redistribution follows each publisher's terms; ICE (IFUS) may add exchange fees for live data. Keep the free cost-estimate guard.
- **NASS**: must show the "not endorsed by NASS" notice.
- **World Bank and FAO**: CC-BY attribution. **GDT**: credit required. **BarthHaas**: gated download, so treat it as reference only.
- **ECB/Frankfurter vs BSP**: show the source on every FX number. SMC books at BSP rates.
- **PSA**: no explicit API ToS found. Cite PSA OpenSTAT.

## Sources
- CFTC Disaggregated COT Socrata dataset 72hh-3qpy (live query) — https://publicreporting.cftc.gov/resource/72hh-3qpy.json (2026-11-03)
- FAS Open Data Swagger (PSD/ESR/GATS endpoints) — https://apps.fas.usda.gov/opendata/swagger/docs/v1 (2026-11-08)
- GAIN download endpoint – Grain and Feed Update Manila RP2026-0030 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf (2026-09-23)
- Philippines: Grain and Feed Update (FAS) — https://www.fas.usda.gov/data/gain/2026/09/philippines-grain-and-feed-update (2026-09-23)
- Philippines: Sugar Semi-annual (FAS) — https://www.fas.usda.gov/data/gain/2026/10/philippines-sugar-semi-annual (2026-10)
- NASS Quick Stats API — https://quickstats.nass.usda.gov/api (2026-11-08)
- MyMarketNews API authentication — https://mymarketnews.ams.usda.gov/mymarketnews-api/authentication (2026)
- agtransport – Comparing Vessel Rate Spreads (kuwq-7w23) metadata — https://agtransport.usda.gov/api/views/kuwq-7w23.json (2026-11-05)
- agtransport – Grain Transportation Cost Indicators (8uye-ieij) — https://agtransport.usda.gov/api/views/8uye-ieij.json (2026-11-08)
- agtransport – Daily Bunker Fuel Prices (4v3x-mj86) — https://agtransport.usda.gov/api/views/4v3x-mj86.json (2026-11-05)
- USDA Historical WASDE Report Data page — https://www.usda.gov/node/42884 (2026-07-10)
- ERS Wheat Data — https://www.ers.usda.gov/data-products/wheat-data (2026-10-13)
- ERS Feed Grains Database — https://www.ers.usda.gov/data-products/feed-grains-database (2026)
- FRED search – Philippines exchange rate (no bilateral monthly/daily) — https://fred.stlouisfed.org/searchresults/?st=Philippines%20exchange%20rate (2026-11-08)
- FRED PBARLUSDM Global price of Barley — https://fred.stlouisfed.org/series/PBARLUSDM (2026-10-22)
- FRED PSMEAUSDM Global price of Soybean Meal — https://fred.stlouisfed.org/series/PSMEAUSDM (2026-10-22)
- FRED PMAIZMTUSDM Global price of Corn — https://fred.stlouisfed.org/series/PMAIZMTUSDM (2026-10-22)
- FRED PWHEAMTUSDM Global price of Wheat — https://fred.stlouisfed.org/series/PWHEAMTUSDM (2026-10-22)
- FRED PPOILUSDM Global price of Palm Oil — https://fred.stlouisfed.org/series/PPOILUSDM (2026-10-22)
- FRED PRICENPQUSDM Global price of Rice, Thailand — https://fred.stlouisfed.org/series/PRICENPQUSDM (2026-10-22)
- FRED PSUGAISAUSDM Global price of Sugar No.11 — https://fred.stlouisfed.org/series/PSUGAISAUSDM (2026-10-22)
- FRED DDFUELUSGULF ULSD US Gulf Coast — https://fred.stlouisfed.org/series/DDFUELUSGULF (2026-11-04)
- FRED PCU483111483111 PPI Deep Sea Freight — https://fred.stlouisfed.org/series/PCU483111483111 (2026-10-15)
- FRED WPU012 PPI Grains — https://fred.stlouisfed.org/series/WPU012 (2026-10-16)
- Yahoo chart API ZC=F (history depth check) — https://query1.finance.yahoo.com/v8/finance/chart/ZC=F?range=max&interval=3mo (2026-11-08)
- Yahoo chart API PHP=X — https://query1.finance.yahoo.com/v8/finance/chart/PHP=X?range=max&interval=3mo (2026-11-08)
- Yahoo chart API BDRY — https://query1.finance.yahoo.com/v8/finance/chart/BDRY?range=max&interval=3mo (2026-11-08)
- BSP Daily Philippine Peso per US Dollar Rate — https://www.bsp.gov.ph/statistics/external/day99_data.aspx (2026-11-06)
- Frankfurter (ECB) USD/PHP — https://api.frankfurter.dev/v1/latest?from=USD&to=PHP (2026-11-06)
- Databento venues and datasets — https://databento.com/docs/venues-and-datasets (2026-11-08)
- Databento pricing — https://databento.com/pricing (2026-11-08)
- Databento – Introducing ICE Futures US — https://databento.com/blog/introducing-ice-futures-us (2025-06-18)
- Databento catalog GLBX.MDP3 ZC — https://databento.com/catalog/cme/GLBX.MDP3/futures/ZC (2026-11-02)
- Databento catalog GLBX.MDP3 CPO (USD Malaysian CPO Calendar) — https://databento.com/catalog/cme/GLBX.MDP3/futures/CPO (2026-11-08)
- Databento catalog IFUS.IMPACT SB — https://databento.com/catalog/ifus/IFUS.IMPACT/futures/SB (2026-11-08)
- World Bank Commodity Markets (Pink Sheet links) — https://www.worldbank.org/en/research/commodity-markets (2026-11-03)
- World Bank CMO-Historical-Data-Monthly.xlsx — https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx (2026-11-03)
- World Bank Commodity Markets Outlook October 2026 — https://openknowledge.worldbank.org/bitstreams/b89c473c-d071-4aa4-9f4d-174281aaf0be/download (2026-10)
- Miller Magazine – World Bank forecasts sharp rise in grain prices through 2027 — https://millermagazine.com/blog/world-bank-forecasts-sharp-rise-in-grain-prices-through-2027-7100 (2026-10)
- Manila Bulletin – World Bank forecasts 23% commodity price surge in 2026 — https://mb.com.ph/2026/10/29/world-bank-forecasts-23-commodity-price-surge-in-2026-warns-of-oil-food-shocks-in-2027 (2026-10-29)
- IMF Primary Commodity Prices — https://www.imf.org/en/Research/Commodity-Prices (2026-09)
- FAO Food Price Index — https://www.fao.org/worldfoodsituation/foodpricesindex/en/ (2026-11-06)
- FPMA Tool DPG profile — https://www.digitalpublicgoods.net/r/food-price-monitoring-and-analysis-fpma-tool (2024-12)
- GIEWS Country Brief Philippines — https://www.fao.org/giews/countrybrief/country.jsp?code=PHL (2026-01)
- IGC homepage (Market at a glance, GMR581) — https://www.igc.int/en/default.aspx (2026-11-05)
- PSA OpenSTAT PxWeb API root — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB (2026-11-08)
- PSA Cereals farmgate prices table 0032M4AFN01 — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2M/NFG/0032M4AFN01.px (2026-10-30)
- PSA Rice and Corn monthly stocks 0032E4ECNV0 — https://openstat.psa.gov.ph/PXWeb/api/v1/en/DB/2E/CS/0032E4ECNV0.px (2026-11-05)
- Sugar Regulatory Administration homepage — https://www.sra.gov.ph/ (2026-11-08)
- NOAA CPC ONI ascii — https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt (2026-11)
- NOAA CPC RONI ascii — https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt (2026-11)
- CPC ENSO Diagnostic Discussion — https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml (2026-10-08)
- IRI ENSO Forecast — https://iri.columbia.edu/our-expertise/climate/forecasts/enso/current/ (2026-10-19)
- PAGASA El Niño/La Niña monitoring — https://www.pagasa.dost.gov.ph/climate/el-nino-la-nina/monitoring (2026-11-04)
- GDT Events calendar — https://www.globaldairytrade.info/en/gdt-events/calendar/ (2026-11-08)
- BarthHaas Report — https://www.barthhaas.com/resources/barthhaas-report (2025)
- Clear Grain Exchange — https://www.cleargrain.com.au/ (2026-11-08)
- Euronext Milling Wheat EBM product page — https://live.euronext.com/en/product/commodities-futures/ebm-dpar (2026-11-08)
- CommodityFutures DATA_SOURCES.md (local) — file:///C:/Development%20Projects/CommodityFutures/DATA_SOURCES.md (2026)
