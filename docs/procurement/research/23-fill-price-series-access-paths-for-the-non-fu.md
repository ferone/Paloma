# fill:Price-series access paths for the non-fu

## Title
GAP FILL #5: Where to get price history for the non-futures procurement commodities (malt/barley, Australian feed wheat, PH sugar, milk powder), plus the week-1 decision on real series, Modeled proxies and empty states

## Summary
The IMF barley conflict is a definition problem. The numbers themselves are fine. IMF/FRED PBARLUSDM is US No. 2 feed barley, delivered Minneapolis (USDA), and has been since June 2012. Before that it was Canadian No. 1 Western spot at Winnipeg. The World Bank Pink Sheet (May 2026, p.3) uses the same quote word for word. FRED's latest value is 125.11 USD/t for Sep-2026 (series updated 2026-10-22, history from 1992-01). That level is believable for US domestic feed barley. It is wrong as a malting-barley or malt price, which is where the 'implausible' flag came from. The Pink Sheet barley row has shown '…' every period since about 2021-22. The USDA AMS Minneapolis Daily Grain Report of 2026-11-06 has no barley rows at all. So the IMF series rests on a thin quote. Use it only as a low-weight feature, labelled 'US feed barley, Minneapolis'.
SRA Philippine sugar is a real, free series, and the 'garbled' read was a WebFetch binary artefact. The files are Google-Sheets PDF exports with a text layer, and a PDF text extractor reads them cleanly. There are three usable layers. (a) Weekly millsite composite raw sugar, PHP per LKg (50-kg bag): latest 2,599.08 for the week of 11 Oct 2026, CY2026-27. (b) Weekly Metro Manila wholesale and retail for raw, washed and refined sugar: refined wholesale average 3,348.13 PHP per 50-kg bag on 23 Oct 2026. (c) Monthly millsite history in 5-year PDF blocks back to about CY2009-10. One gap: I found no weekly file covering 15 Feb to Sep 2026.
Australian feed wheat has no free history-grade series I could confirm. The Grainbrokers WA daily grid (free HTML, about 4-6 Nov 2026) gives Kwinana FED1 326, ASW9 355, APW1 376, BAR1 330 (presumably A$/t). ABARES weekly gives APW 419 and ASW 408 A$/t FOB Port Adelaide for the week of 28 Oct 2026; that figure comes from a search snippet only. ASX WM/WK/UB futures still exist, but ASX's own Dec-2025 review confirms falling volume and open interest and an opaque settlement-price method. Databento does not carry ASX 24.
Malting barley and malt: Euronext's live commodities menu (Nov 2026) has no malting barley contract, and I found no free public malt price index.
Milk powder: the public GDT pages are rendered by JavaScript. Full history since 2008 costs US$99/month or US$999/year (GDT Insight Market Pack, CSV/XLSX). SGX-NZX WMP/SMP futures exist (SGX-only since 29 Nov 2021), but I could not verify end-of-day access, and Databento has no SGX or NZX.
Databento covers GLBX.MDP3 (from 2010-06-06; ZC, ZW, KE, ZM, ZS and Class III milk DC confirmed on the catalog page), IFUS.IMPACT (SB, already wired in Paloma) and IFEU.IMPACT (ICE Europe; London white sugar is a likely target but its raw_symbol format is unverified). NFDM (GNF) and CME palm oil (CPO) were not on the returned catalog page, so they are unverified.
Week-1 recommendation. Real series: the CBOT/KC grains, soybean meal, ICE No.11 sugar, SRA PH domestic sugar, monthly US feed barley and monthly Pink Sheet palm oil. Modeled proxies with the visible chip: malt (feed barley + malting premium + conversion margin) and Australian feed wheat (a spot reference only). Explicit empty state: milk powder (unless GDT Insight is bought), any futures-based entry window for ASX or Euronext products, and any malt 'best entry window' ranking.

## Key numbers
- IMF/FRED Global price of Barley (PBARLUSDM), US No.2 feed delivered Minneapolis: 125.11 USD/t (110.44 (Mar-2025) to 125.11 (Sep-2026), last 24 months) [high] https://fred.stlouisfed.org/data/PBARLUSDM as of 2026-09 (FRED updated 2026-10-22)
- PBARLUSDM history start: 1992-01-01 [high] https://fred.stlouisfed.org/data/PBARLUSDM
- SRA weekly millsite composite raw sugar (PH average), week of 11 Oct 2026: 2,599.08 PHP per LKg (50-kg bag) [high] https://www.sra.gov.ph/view_file/millsite_prices/6bcEA0Vfovg3mED as of 2026-10-11
- SRA monthly composite millsite average CY2024-25: 2,679.27 PHP per 50-kg bag [high] https://www.sra.gov.ph/view_file/historical_statistics/A9v3IKVLu6KoraT as of CY2024-25 (Sep-2024 to Aug-2025)
- SRA Metro Manila wholesale refined sugar (average): 3,348.13 PHP per 50-kg bag [high] https://www.sra.gov.ph/view_file/metro_manila_prices/oQXycKYQTPhYCNS as of 2026-10-23
- SRA Metro Manila retail refined sugar, supermarket average: 87.32 PHP/kg [high] https://www.sra.gov.ph/view_file/metro_manila_prices/oQXycKYQTPhYCNS as of 2026-10-23
- Grainbrokers Kwinana FED1 feed wheat bid: 326 A$/t (units not stated on page; assumed) [medium] https://www.grainbrokers.com.au/grain-prices/wa/ as of ~2026-11-04 to 2026-11-06
- Grainbrokers Kwinana BAR1 feed barley bid: 330 A$/t (assumed) [medium] https://www.grainbrokers.com.au/grain-prices/wa/ as of ~2026-11-04 to 2026-11-06
- ABARES APW / ASW wheat FOB Port Adelaide: 419 / 408 A$/t [low] https://www.agriculture.gov.au/abares/data/weekly-commodity-price-update as of week of 2026-10-28 (published 2026-11-05)
- World Bank Pink Sheet barley: not available ('…') in every period 2023 to Apr-2026 [high] https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf as of 2026-05-04 edition
- Pink Sheet palm oil (Malaysia crude): 1,148 USD/mt [high] https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf as of Apr-2026
- Pink Sheet sugar world (ISA): 0.32 USD/kg [high] https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf as of Apr-2026
- GDT Insight Market Pack (full event history since 2008, CSV/XLSX): 99 / 999 USD per month / per year [high] https://www.globaldairytrade.info/en/gdt-insight/ as of 2026-11-08
- Databento GLBX.MDP3 coverage start: 2010-06-06 [high] https://databento.com/catalog/cme/GLBX.MDP3
- SGX-only trading of NZX dairy derivatives since: 2021-11-29 [high] https://www.nzx.com/markets/nzx-dairy-derivatives

## Recommendations
- Resolve the PBARLUSDM conflict in the docs: it is US No.2 feed barley delivered Minneapolis since Jun-2012 (Canadian No.1 Western at Winnipeg before that). Ingest it through the existing server/macro/fred.ts fetchFredSeries('PBARLUSDM') with the label 'US feed barley, Minneapolis', mark the 2012-06 regime break, and never present it as a malt or malting-barley price.
- Build an SRA scraper: fetch the sra.gov.ph homepage, extract the current /view_file/millsite_prices/<token> and /view_file/metro_manila_prices/<token> links (tokens change on every upload), download the PDF, and extract text with pdf-parse or pdfplumber (there is a text layer, so no OCR). Convert PHP/LKg x20 to PHP/t, then to USD with PHP=X. Store 'Terminated' months as missing values.
- Backfill SRA monthly history from the historical_statistics blocks (2009-14 to 2020-25 PDFs), then layer the weekly files on top. Flag and try to fill the 15-Feb to 4-Oct-2026 weekly gap; the final CY2025-26 bulletin is still to be located.
- Classify demo lines in the commodity registry with a priceSource field: real (ZC, ZM, ZW/KE, SB, SRA sugar, Pink Sheet palm oil), modeled (Australian feed wheat, malt), or empty (WMP/SMP). Drive the 'Modeled' chip and the empty-state copy from this field.
- Australian feed wheat: build a Modeled proxy from CBOT ZW or KC KE continuous plus a regressed APW/ASW basis, anchored to the Grainbrokers Kwinana FED1 or ABARES weekly APW/ASW spot. Do not run backtested entry windows on it until a licensed history exists (ASX DSP data or Platts).
- Malt: show a transparent cost build-up (feed barley base + malting premium + conversion ~1.25-1.3 t barley per t malt + processing margin) with editable assumptions. Use an explicit empty state for 'best entry window', because there is no public malting barley or malt benchmark and Euronext does not list malting barley.
- Milk powder: show an explicit empty state in week 1 and propose the GDT Insight Market Pack (US$999/year, CSV/XLSX of every event since 2008) in the 90-day roadmap. Do not scrape the JavaScript-rendered GDT pages without reading the Terms of use.
- Run a Databento symbology.resolve probe (pattern: Paloma scripts/probe-ice.ts) for GNF (NFDM), GDK (Class IV) and CPO (USD Malaysian crude palm oil) on GLBX.MDP3, and for London white sugar and UK feed wheat on IFEU.IMPACT, before promising them. contracts.ts rawSymbolFor already fails fast for unverified IFEU symbols.
- Use the CommodityFutures NASS adapter (lib/data/usda-nass.ts, scripts/discover-funds.mjs) to discover the barley malting-type 'price received' short_desc. If it exists, it is a free monthly US malting-barley series and a better malt base than PBARLUSDM.
- Add the World Bank Pink Sheet monthly XLSX (CMO historical data) as a source for palm oil, maize, SBM, wheat and sugar cross-checks. Its licence is reported as CC BY 4.0 but should be verified on the World Bank site.

## Gaps
- The web-search budget (shared across the session) ran out partway through, so the later items rely only on direct fetches of known URLs.
- IMF table1b/table3 PDFs returned 404 when fetched. The IMF barley footnote (Canadian to US Minneapolis switch in Jun-2012) is confirmed through search snippets plus the identical World Bank Pink Sheet description, not from the IMF PDF directly. The IMF PCPS technical documentation does not state grade or location.
- SRA weekly millsite data for 15-Feb-2026 to 4-Oct-2026 (the end of CY2025-26) was not located. SRA ToS/licence text was not read.
- The ABARES weekly commodity price update pages timed out 4 times. The APW/ASW figures (A$419/408, week of 28 Oct 2026) come from a search snippet. XLSX availability, history start and licence are unverified.
- Grainbrokers: units are not stated on the page (A$/t assumed), reuse terms were not read, and no history is visible.
- AEGIC, GIWA, Viterra, GrainCorp and CBH port-bid pages were not located (no search budget).
- ASX 24 EOD settlement price access and cost were not verified. No 2025-26 volume or open-interest figures were obtained beyond ASX's qualitative 'declining' finding.
- Euronext: malting barley is absent from the current commodities menu, but no formal delisting notice was found. Euronext EOD settlement access is unverified.
- No public malt price index was found. AHDB Corn Returns, ABARES malting barley and Rabobank remain unverified leads. The AHDB URLs tried returned 404.
- Latest GDT event number, index change and WMP/SMP prices were not obtained, because the public pages are JavaScript-rendered. The GDT Terms of use were not read.
- SGX WMP/SMP futures contract codes and EOD settlement access were not verified (the SGX page did not render).
- Databento: NFDM (GNF), Class IV (GDK) and CME palm oil (CPO) were not shown on the returned GLBX catalog page and are unverified. IFEU.IMPACT product list (London white sugar, UK feed wheat) is unverified.
- USDA NASS malting-barley 'price received' short_desc was not verified (needs an API key and a discovery run).
- The Pink Sheet edition read is May 2026 (values to Apr-2026). Later editions (to Nov 2026) surely exist but were not fetched.
- USDA AMS international dairy (Oceania SMP/WMP) reports returned 403 and are unverified as a free dairy proxy.

## Reusable
- [copy-code] FRED fetcher/parsers (fetchFredSeries, parseFredCsv, parseFredJson) for PBARLUSDM and other IMF commodity series — C:\Development Projects\Paloma\server\macro\fred.ts (internal): Call fetchFredSeries('PBARLUSDM', {from}) and register the series in server/macro/catalog.ts with the label 'US No.2 feed barley, Minneapolis (IMF)' and a regime-break note at 2012-06.
- [port-pattern] Databento raw-symbol builder with fail-fast for unverified datasets (IFUS verified for SB; IFEU throws) — C:\Development Projects\Paloma\server\quant\universe\contracts.ts (lines 346-381) (internal): Add ag roots to the registry, and probe IFEU (white sugar, UK feed wheat) and GLBX GNF/CPO with the probe-ice pattern before adding branches.
- [port-pattern] USDA NASS Quick Stats adapter and short_desc discovery script — C:\Development Projects\CommodityFutures\lib\data\usda-nass.ts; C:\Development Projects\CommodityFutures\scripts\discover-funds.mjs (internal): Port into Paloma server to pull the monthly barley price received (malting/feed) as a free malt-base series. Discover the exact short_desc first.
- [reference-only] SRA PDF URL pattern and historical block token list (millsite and Metro Manila, 2009-2025) — https://www.sra.gov.ph/historicalStatistics/index and /view_file/{millsite_prices|metro_manila_prices|historical_statistics}/<token> (PH government publication (attribution; ToS unverified)): Scraper: parse the homepage for current tokens, download the PDF, extract text with pdf-parse, regex the rows (PERIOD | A | B | Composite | Molasses), and convert PHP/LKg x20 to PHP/t.
- [reference-only] World Bank Pink Sheet monthly series descriptions and values (palm oil, maize, SBM, wheat, sugar; barley discontinued) — https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf (CC BY 4.0 (reported, verify)): Use the companion monthly XLSX (CMO historical data) as a cross-check and benchmark source for the real-series lines.

## Report
# GAP FILL #5: Price-series access for the non-futures commodities

Research date: 2026-11-08. Read-only. The web-search budget ran out partway through; everything after that point was gathered with direct fetches of known URLs. Confidence levels are stated per item.

---

## 1. IMF barley (PBARLUSDM): what the quote is, and whether the World Bank still publishes barley

### Verdict
The conflict between the two earlier reports comes from what the series measures. The data itself is consistent.
- **PBARLUSDM = "Barley (U.S.) feed, no. 2, 20 days To-Arrive, delivered Minneapolis."** This is the World Bank Pink Sheet "Description of Price Series", p.3, May 4 2026 edition, read directly (https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf).
- The IMF footnote, seen in search snippets of the IMF monthly tables, says the same: "Canadian No. 1 Western Barley, spot price (Winnipeg Commodity Exchange) through May 2012; from June 2012 U.S. No. 2 feed barley, Minneapolis delivery spot price (USDA) (Datastream)." Sources: https://www.imf.org/-/media/files/research/commodityprices/monthly/table1b.pdf and table3.pdf. Both URLs returned 404 when fetched today, so this rests on the snippets and the Pink Sheet match. Medium-high confidence.
- **There is a regime break in June 2012.** Any backtest that spans 2012 has to treat it as a structural break or start in 2012-06.
- Third-party mirrors such as YCharts ("Canada Barley Spot Price") and Cbonds still describe the series as Canadian No.1 Western. That description is out of date.

### Is $115-125/t plausible?
Yes, for US domestic feed barley. 125 USD/t is about $2.72 per 48-lb bushel. For comparison, the same-day Minneapolis #2 yellow corn bid was $3.865/bu, about $152/t (AMS report 3046, 2026-11-06). Feed barley trading below corn per tonne is unusual but possible in a thin local market.

It is **not** a malting-barley, malt or export-barley benchmark. The Grainbrokers WA BAR1 feed barley bid was A$330/t, roughly US$215/t (estimate, FX not verified). The "$125/t is implausible" flag is correct only if someone uses this series as a malt proxy.

### Data access

| Item | Value |
|---|---|
| URL | https://fred.stlouisfed.org/series/PBARLUSDM; CSV at https://fred.stlouisfed.org/graph/fredgraph.csv?id=PBARLUSDM; table at https://fred.stlouisfed.org/data/PBARLUSDM |
| Format | CSV/JSON (FRED API) |
| History start | 1992-01-01 |
| Cadence | Monthly (also PBARLUSDQ quarterly and PBARLUSDA annual) |
| Licence | IMF data via FRED. IMF primary commodity prices are generally free to reuse with attribution; I did not read the exact ToS text. |
| Latest | **Sep-2026 = 125.11 USD/t.** Aug-2026 124.17, Jul 121.90, Jun 121.09, May 124.97, Apr 121.64. FRED last updated 2026-10-22. |
| Recent range | 110.44 (Mar-2025) to 125.11 (Sep-2026) over the last 24 months |

### Source fragility
- The **World Bank Pink Sheet barley row is "…" (not available)** for every annual, quarterly and monthly column in the May 2026 edition, which runs from 2023 through Apr-2026. Earlier search snippets show the last values appearing around the 2021-22 editions.
- The **USDA AMS Minneapolis Daily Grain Report** (https://www.ams.usda.gov/mnreports/ams_3046.pdf, 2026-11-06) contains corn, soybeans, spring wheat and oats, and **no barley rows**.
- The IMF series therefore rests on a thin or possibly carried-forward quote. Treat it as a low-weight feature, not as the price we procure against.

### Reuse in the Paloma repo
`C:\Development Projects\Paloma\server\macro\fred.ts` already has `fetchFredSeries(id, opts)` (line 99), `parseFredCsv` (line 21) and `parseFredJson` (line 38). PBARLUSDM can be ingested with no new adapter. Add it to `server\macro\catalog.ts`.

The same path covers other IMF commodity series on FRED (sugar, palm oil, wheat, maize). I did not open their FRED pages individually.

### A better US malting-barley lead (unverified)
USDA NASS Quick Stats "Agricultural Prices" carries monthly barley prices received, and is believed to split All, Feed and Malting types. The exact `short_desc` (for example "BARLEY, MALTING TYPE - PRICE RECEIVED, MEASURED IN $ / BU") was not verified. The reusable adapter is `C:\Development Projects\CommodityFutures\lib\data\usda-nass.ts`, and the `short_desc` can be discovered with `C:\Development Projects\CommodityFutures\scripts\discover-funds.mjs`. That repo's `DATA_SOURCES.md` documents `USDA_NASS_API_KEY`.

---

## 2. SRA: weekly millsite composite and wholesale/retail prices (sra.gov.ph)

### Format and URL pattern (verified)
- **The files are PDFs**, not HTML. They are Google-Sheets exports of "*.xlsx" workbooks: one A4 page with a real text layer plus an embedded image.
- WebFetch's summariser could not decompress the FlateDecode streams, which explains the earlier "garbled" read. Reading the saved PDF directly returned clean text. A Node or Python PDF text extractor (pdf-parse, pdfplumber) will work, and OCR is not needed.
- URL pattern: `https://www.sra.gov.ph/view_file/<category>/<15-char opaque token>`
  - `millsite_prices`: weekly millsite raw sugar and molasses
  - `metro_manila_prices`: weekly Metro Manila wholesale and retail
  - `sugar_supply_demand`, `weekly_comparative_production`, `sugar_statistics`, `bioethanol_reference_price`
  - `historical_statistics`: multi-year monthly blocks
- **The tokens are opaque and change with every new upload.** Ingestion must scrape the SRA homepage "Sugar Situation" panel for the current link rather than hardcode a token.
- Current links on the homepage, as of 2026-11-08:
  - Millsite Prices, 11 Oct 2026: `/view_file/millsite_prices/6bcEA0Vfovg3mED`
  - Metro Manila Prices, 23 Oct 2026: `/view_file/metro_manila_prices/oQXycKYQTPhYCNS`
  - Sugar Supply & Demand, 18 Oct 2026: `/view_file/sugar_supply_demand/oMoTFkxa7MqzEiL`
- Historical index page: https://www.sra.gov.ph/historicalStatistics/index

### 2a. Weekly millsite prices, "Philippine Average", Pesos/LKg (LKg = 50-kg bag)
- **Columns:** PERIOD | "A" US Quota | "B" Domestic | Composite Price | Molasses (PHP/MT) | Molasses Negros average (PHP/MT).
- The weekly composite is the result of the Negros bidding, normally held Wednesday or Thursday (USDA FAS GAIN Sugar Semi-annual RP2025-0043).
- **Composite currently equals "B" Domestic** because there has been no "A" US-quota allocation since CY2021-22. If an "A" allocation returns, the two columns will diverge. Model Composite as the procurement-relevant price and keep B as its own field.
- **CY2026-27** (file dated 11 Oct 2026, https://www.sra.gov.ph/view_file/millsite_prices/6bcEA0Vfovg3mED):
  - Week of 4 Oct 2026: 2,553.52
  - **Week of 11 Oct 2026: 2,599.08** (latest)
  - October 2026 month to date: 2,576.30
  - Molasses: 18,400 PHP/MT
- **CY2025-26** (file dated 15 Feb 2026, https://www.sra.gov.ph/view_file/millsite_prices/VfohKw9e5OD7amq). Weekly values:
  - Oct-2025: 5th 2,262.52; 12th 2,343.24; 19th 2,389.67; 26th 2,405.37
  - Nov-2025: 2nd 2,419.13; 9th 2,401.98; 16th 2,399.58; 23rd 2,363.45; 30th 2,237.56
  - Dec-2025: 7th 2,151.18; 14th 2,166.79; 21st 2,174.58; 28th 2,200.00
  - Jan-2026: 4th 2,184.85; 11th 2,216.79; 18th 2,288.62; 25th 2,370.21
  - Feb-2026: 1st 2,399.64; 8th 2,411.07; 15th 2,417.74
  - Monthly averages: Oct-25 2,350.20; Nov-25 2,364.34; Dec-25 2,173.14; Jan-26 2,265.12; Feb-26 (partial) 2,409.48
- **Gap:** I did not find a weekly file covering 15 Feb 2026 to 4 Oct 2026, the end of CY2025-26. The historical-statistics blocks stop at CY2024-25. The final CY2025-26 bulletin may exist under an older token that I could not locate without search.

### 2b. Monthly millsite history (historical_statistics, PDF)
- Block "2020-2025": https://www.sra.gov.ph/view_file/historical_statistics/A9v3IKVLu6KoraT
  - Covers crop years 2020-21 to 2024-25, in PHP per 50-kg bag.
  - Contains the "A" Export, "B" Domestic and Composite columns plus molasses.
- Earlier blocks reach back to about 2009. For example, the "2009-2014" block is `/view_file/historical_statistics/YVau5mgbTbNZvIz`. Full list on the index page.
- Annual composite averages:
  - CY2020-21: 1,550.22
  - CY2021-22: 2,041.87
  - CY2022-23: 3,177.48 (August marked "Terminated")
  - CY2023-24: 2,577.87 (June to August "Terminated")
  - CY2024-25: 2,679.27
- CY2024-25 monthly: Sep-24 2,756.44; Oct 2,801.25; Nov 2,653.33; Dec 2,486.63; Jan-25 2,753.82; Feb 2,910.05; Mar 2,760.37; Apr 2,626.54; May 2,709.29; Jun 2,680.98; Jul 2,550.00; Aug 2,462.50.
- **"Terminated" months** are off-season with no milling. The time series must treat them as missing values, not zeros.
- Cross-check: USDA FAS lists a 2025 composite of 2,682 PHP per 50-kg bag (LKg), consistent with the SRA CY2024-25 average of 2,679.27.

### 2c. Metro Manila wholesale and retail (weekly PDF, "SRA Price Monitoring Report")
- **Wholesale** prices are per 50-kg bag, for raw, washed and refined sugar. Each has average, prevailing, high and low.
- **Retail** prices are per kg, split into wet market and grocery/supermarket.
- Latest, **23 Oct 2026:**
  - Wholesale average: raw 2,851.88; washed 3,112.50; refined 3,348.13
  - Refined prevailing: 3,500.00
  - Retail refined average: wet market 81.46/kg; supermarket 87.32/kg
- Monthly Metro Manila history comes in 5-year blocks back to 2010. "2020-2025" block: `/view_file/historical_statistics/Y3ipbwP4KCKhODn`.

### Units and licence
- Units: 1 LKg = 50 kg, so PHP/LKg × 20 = PHP/t. Convert to USD with BSP or Yahoo PHP=X, which Paloma already has.
- Licence: Philippine government open data. I found no explicit reuse terms on the pages. Attribute "SRA Sugar Production Bulletin / Regulation Department". I did not read the formal ToS.

---

## 3. Australian feed wheat and ASW cash proxy

| Source | URL | Format | History | Cadence | Free? | Latest (date) | Confidence |
|---|---|---|---|---|---|---|---|
| Grainbrokers WA daily grid | https://www.grainbrokers.com.au/grain-prices/wa/ | HTML table | None visible (current season "25-26" only) | Daily, prior close | Free to view; reuse terms not read | Kwinana: APW1 376, ASW9 355, **FED1 (feed wheat) 326**, BAR1 330. Albany: APW1 373, ASW9 353, FED1 322, BAR1 326. Presumably A$/t; units not stated. Page market report dated 4 Nov 2026. | Medium |
| ABARES Weekly commodity price update | https://www.agriculture.gov.au/abares/data/weekly-commodity-price-update (and /australian-agricultural-prices) | HTML; XLSX probable but unverified | Unverified | Weekly (Thursday) | Government data, likely CC BY 4.0 (unverified) | APW A$419/t and ASW A$408/t FOB Port Adelaide, week of 28 Oct 2026 (published 5 Nov 2026). Prior week APW 429.84, ASW 419.86. | Medium-low: search snippet only, page timed out 4 times |
| Grain Central Daily Market Wire | https://graincentral.com/markets/daily-market-wire-6-november-2026 | HTML | Archive by date | Daily | 403 to fetcher; likely partly paywalled | Snippet: western local wheat $365, barley $324 FIS Albany (6 Nov 2026) | Low |
| ASX 24 grain futures | ASX vendor codes: https://www.asx.com.au/markets/trade-our-derivatives-market/overview/grain-derivatives/grain-futures-and-options-vendor-codes | Exchange data | Long, but EOD access unverified | Daily DSP | ASX market data is licensed. Barchart and TradingView show delayed quotes, not a reusable feed. | Not obtained | See below |
| S&P Global Platts Kwinana FOB / Commodity3 | https://www.commodity3.com/physical/wheataustralia/wheat-wheat-australian | Paid | n/a | Daily | Paid | Not obtained | n/a |
| Viterra / GrainCorp / CBH port bids | Not located; search budget exhausted | n/a | n/a | n/a | Unverified | n/a | n/a |
| AEGIC / GIWA price reports | Not located; search budget exhausted | n/a | n/a | n/a | Unverified | n/a | n/a |

**ASX contracts (still listed):**
- WM: Eastern Australia Wheat. Pricing point is QLD track (Brisbane), with NSW and VIC tracks also named.
- WK: WA Wheat.
- UB: Eastern Australia Feed Barley.
- Sources: ASX24 contract specifications v12 (updated 30/09/2026), https://www.asx.com.au/content/dam/asx/participants/derivatives-market/ird/asx24-contract-specifications.pdf, and the ASX agricultural trading-hours page.

**ASX liquidity:** ASX's own "Grains Futures Market Review – 2025" (Notice 1648.25.12, 12 Dec 2025, read directly at https://asxonline.com/content/dam/asxonline/public/notices/2025/december/asx-gsx-grains-report-december-2025.pdf) found:
- "several years of declining volumes, liquidity, and open interest"
- wider bid-ask spreads and limited depth
- higher costs than global peers
- calls for more transparency in the **Daily Settlement Price methodology**
- a delivery structure that underserves WA

ASX is "assessing prioritisation" of the recommendations, which are incentive programs, contract-size and fee review, and DSP transparency. No delisting was announced. TradingView pages show WA wheat open interest at or near 0. **Databento does not carry ASX 24.**

**Verdict:** no free, history-grade Australian feed wheat series was confirmed for week 1. Use the Grainbrokers or ABARES spot as a *reference point* with a **Modeled** proxy history built as:
- CBOT ZW or KC KE continuous (Databento)
- plus a fixed or regressed APW/ASW-to-CBOT basis, with the assumptions shown on screen.

---

## 4. Malting barley and malt

- **Euronext:** the live.euronext.com commodities menu (fetched today from the EBM-DPAR product page) lists milling wheat, corn, rapeseed, durum wheat, dairy, salmon and container freight. **There is no malting barley contract.** I did not locate a formal delisting notice; euronext.com/en/markets/commodities returned 404. Euronext EOD settlement access is not verified; the page showed "Loading…" placeholders. **Databento does not carry Euronext/MATIF.**
- **ASX UB** (Eastern Australia Feed Barley) is the only listed barley futures contract found. It is illiquid (see §3) and it is feed barley, not malting barley.
- **Public malt price index:** none found.
  - AHDB Corn Returns (GB ex-farm feed and malting barley, weekly) is a known lead. Both URLs I guessed returned 404, so it is unverified.
  - ABARES Agricultural Commodities quarterly tables may carry Australian malting barley prices. Unverified.
  - Rabobank material is paywalled. Unverified.
  - USDA NASS malting-barley prices received: see §1, unverified `short_desc`.
- **Verdict: malt = Modeled proxy.** Price = feed barley base (PBARLUSDM, labelled US feed Minneapolis, or Grainbrokers BAR1 as an Australian spot reference) + malting premium + malt conversion margin (yield of roughly 1.25-1.3 t barley per t malt, plus processing cost). This is an **estimate with low confidence.** Keep every parameter visible, editable and labelled with the "Modeled" chip. Do not rank "best entry windows" for malt off this proxy. Use an explicit empty state for window ranking and show only the cost build-up.

---

## 5. Milk powder (WMP/SMP)

- **GDT (Global Dairy Trade):**
  - Public results pages (https://www.globaldairytrade.info/en/product-results/, /whole-milk-powder/, /gdt-events/gdt-price-index) are rendered by JavaScript and returned "Information currently unavailable" to the fetcher.
  - The pages say: "All information published on this page may be reproduced provided the user acknowledges Global Dairy Trade as the source."
  - Scraping would need a headless browser or an undocumented JSON endpoint. Neither is verified, and scraping may conflict with the Terms of use, which I did not read.
- **GDT Insight** (https://www.globaldairytrade.info/en/gdt-insight/):
  - Market Pack: US$99/month or US$999/year. Excel/CSV downloads of final data for all GDT events since 2008, updated 15-20 minutes after each event. Event cadence is twice monthly.
  - Analyst Pack: US$199/month or US$1,999/year.
  - Trader Pack: US$599/month or US$5,999/year.
  - **This is the cheapest compliant path to a real WMP/SMP history.**
  - Latest GDT event number, index change and WMP/SMP prices: **not obtained** (dynamic pages, no search budget).
- **SGX-NZX dairy derivatives:** WMP futures and options, SMP futures plus a Global SMP option, AMF, Butter (BTR) and NZ Milk Price (MKP).
  - NZX delisted these from its own market in Nov 2021. They have traded **exclusively on SGX since 29 Nov 2021** (https://www.nzx.com/markets/nzx-dairy-derivatives).
  - The futures settle against GDT event prices. EOD settlement access and cost are unverified; the SGX product page did not render.
  - **Databento does not carry SGX or NZX.**
- **CME dairy via Databento GLBX.MDP3:**
  - Class III Milk (DC) is confirmed on the Databento catalog page.
  - NFDM (GNF), Class IV (GDK), butter and dry whey were not shown in the returned page content. Unverified, though they trade on CME Globex.
  - Caveat: DC is a US cheese-milk benchmark. Even GNF is a US nonfat dry milk price, not Oceania WMP landed in Manila. They are acceptable as a labelled **Modeled** directional proxy, not as the procured price.
- **Euronext dairy** (butter, SMP, whey; listed on its commodities menu): an EU SMP proxy, but EOD access is unverified and Databento does not carry it.
- **Verdict:** explicit empty state for WMP/SMP until GDT Insight (US$999/year) is bought or SGX EOD is licensed. Optional: a Modeled US-NFDM (GNF) proxy once a Databento symbology probe confirms GNF.

---

## 6. Databento coverage relevant to this gap (verified)

Source: https://databento.com/docs/venues-and-datasets and https://databento.com/catalog/cme/GLBX.MDP3, fetched 2026-11-08.

| Dataset | Code | Relevance | Status |
|---|---|---|---|
| CME Globex MDP 3.0 | GLBX.MDP3 (from 2010-06-06; schemas include ohlcv-1d, statistics, definition) | ZC, ZW, KE, ZM, ZS, ZO, ZR confirmed; **Class III Milk DC confirmed**; GNF and CPO (USD Malaysian crude palm oil calendar) not on the returned page | Partly verified |
| ICE Futures US | IFUS.IMPACT | Sugar No.11 (SB). Raw symbol "SB  FMV0026!" was VERIFIED live 2026-07-02 per `C:\Development Projects\Paloma\server\quant\universe\contracts.ts:373-377` | Verified (in repo) |
| ICE Europe Commodities | IFEU.IMPACT | London white sugar No.5 is the likely target; UK feed wheat likely listed (unverified). `rawSymbolFor` deliberately throws for IFEU (`contracts.ts:379-381`); run the probe pattern in `scripts/probe-ice.ts` first | Raw-symbol format unverified |
| Euronext, SGX, NZX, ASX 24, Bursa Malaysia | none | MATIF wheat/corn, SGX WMP, ASX wheat/barley, Bursa FCPO | **Not offered** |

Pricing: usage-based pay-as-you-go history, or Standard $199/month; $125 free credit for new users.

Paloma's universe (`shared/universe.ts`, `server/quant/universe/registry.ts`) currently has no ag roots. ZC, ZW, ZM and SB appear only in the expiry rules of `contracts.ts`, so adding ag roots is new registry work.

---

## 7. Week-1 conclusion: what each line gets

| Commodity line | Week-1 treatment | Series used | Notes |
|---|---|---|---|
| Yellow corn | **Real** | Databento GLBX ZC + FRED/IMF maize + Pink Sheet maize FOB Gulf (Apr-2026 = 214.0 $/t) | Futures-based windows OK |
| Soybean meal | **Real** | Databento GLBX ZM + Pink Sheet SBM 48% FOB Rotterdam (Apr-2026 = 415 $/t) | |
| Milling wheat | **Real** | Databento ZW/KE + Pink Sheet HRW (Apr-2026 = 282.0 $/t) and SRW (246.5) | |
| Raw sugar (world) | **Real** | Databento IFUS SB (already wired) + Pink Sheet ISA world (Apr-2026 = 0.32 $/kg) | |
| **PH domestic sugar** (what SMC actually pays) | **Real** | SRA weekly millsite composite + weekly Metro Manila wholesale refined + monthly history to about 2009 (PDF scrape) | Flag the Feb-Sep 2026 weekly gap; show "Terminated" months as missing; the windows can use seasonality (milling season Sep/Oct-May) plus the ICE SB spread |
| Palm oil (if chosen) | **Real (monthly)** | Pink Sheet palm oil, Malaysia crude (Apr-2026 = 1,148 $/mt); CME CPO unverified | Daily would need Bursa (not on Databento) |
| Feed barley (US) | **Real but labelled** | FRED PBARLUSDM (Sep-2026 = 125.11 $/t) | Label "US No.2 feed, Minneapolis". Low weight. Not a malt price. |
| **Australian feed wheat** | **Modeled** | CBOT ZW/KC basis-adjusted proxy, anchored to Grainbrokers FED1 (A$326 Kwinana) or ABARES APW/ASW spot | Show the assumptions; no backtested windows |
| **Barley malt** | **Modeled cost build-up + empty state for window ranking** | Feed barley base + malting premium + conversion margin | No free malting barley or malt index found; Euronext malting barley not listed |
| **Milk powder (WMP/SMP)** | **Explicit empty state** (or buy GDT Insight at US$999/year) | Optional Modeled US NFDM (GNF) if a Databento probe confirms it | GDT public pages are dynamic; SGX not on Databento |

Design note, consistent with `.impeccable.md` ("Real data or an explicit empty state"): the empty states should explain why each one exists. Suggested copy:
- "No exchange-traded or free public price history for WMP. Source: GDT Insight (paid). Activate to enable window ranking."
- "Malt has no public benchmark. The cost shown is Modeled from the feed barley base, a malting premium and a conversion margin."


## Sources
- FRED: Global price of Barley (PBARLUSDM) table data — https://fred.stlouisfed.org/data/PBARLUSDM (2026-10-22)
- World Bank CMO Pink Sheet May 2026 (incl. Description of Price Series) — https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Pink-Sheet-May-2026.pdf (2026-05-04)
- IMF Primary Commodity Prices Table 1b (barley footnote, via search snippet; 404 on fetch) — https://www.imf.org/-/media/files/research/commodityprices/monthly/table1b.pdf
- IMF PCPS technical documentation — https://www.imf.org/-/media/files/research/commodityprices/monthly/pcps-technical-documentation.pdf.md
- USDA AMS Minneapolis Daily Grain Report (report 3046) — https://www.ams.usda.gov/mnreports/ams_3046.pdf (2026-11-06)
- SRA homepage (Sugar Situation links) — https://www.sra.gov.ph/ (2026-11-08)
- SRA Weekly Millsite Prices CY2026-27 — https://www.sra.gov.ph/view_file/millsite_prices/6bcEA0Vfovg3mED (2026-10-11)
- SRA Weekly Millsite Prices CY2025-26 — https://www.sra.gov.ph/view_file/millsite_prices/VfohKw9e5OD7amq (2026-02-15)
- SRA Metro Manila Prices (wholesale/retail) CY2026-27 — https://www.sra.gov.ph/view_file/metro_manila_prices/oQXycKYQTPhYCNS (2026-10-23)
- SRA Historical Statistics index — https://www.sra.gov.ph/historicalStatistics/index (2026-11-08)
- SRA Monthly Average Millsite Prices 2020-2025 block — https://www.sra.gov.ph/view_file/historical_statistics/A9v3IKVLu6KoraT
- USDA FAS GAIN Sugar Semi-annual Philippines RP2025-0043 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Sugar+Semi-annual_Manila_Philippines_RP2025-0043.pdf (2025)
- ASX Grains Futures Market Review 2025 (GSX key findings) — https://asxonline.com/content/dam/asxonline/public/notices/2025/december/asx-gsx-grains-report-december-2025.pdf (2025-12-09)
- ASX Notice 1648.25.12 — https://asxonline.com/public/notices/2025/december/1648.25.12.html (2025-12-12)
- ASX24 contract specifications v12 — https://www.asx.com.au/content/dam/asx/participants/derivatives-market/ird/asx24-contract-specifications.pdf (2026-09-30)
- ASX grain futures and options vendor codes — https://www.asx.com.au/markets/trade-our-derivatives-market/overview/grain-derivatives/grain-futures-and-options-vendor-codes
- Grainbrokers WA daily grain prices — https://www.grainbrokers.com.au/grain-prices/wa/ (2026-11-04)
- ABARES Weekly commodity price update (snippet only) — https://www.agriculture.gov.au/abares/data/weekly-commodity-price-update (2026-11-05)
- Euronext Milling Wheat product page (commodities menu) — https://live.euronext.com/en/product/commodities-futures/EBM-DPAR (2026-11-08)
- GDT Insight subscription packs — https://www.globaldairytrade.info/en/gdt-insight/ (2026-11-08)
- GDT product results (JS-rendered) — https://www.globaldairytrade.info/en/product-results/ (2026-11-08)
- NZX Dairy Derivatives (SGX-NZX) — https://www.nzx.com/markets/nzx-dairy-derivatives (2026-11-08)
- Databento venues and datasets — https://databento.com/docs/venues-and-datasets (2026-11-08)
- Databento GLBX.MDP3 catalog — https://databento.com/catalog/cme/GLBX.MDP3 (2026-11-08)
