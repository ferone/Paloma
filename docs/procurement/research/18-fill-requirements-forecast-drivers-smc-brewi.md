# fill:Requirements-forecast drivers: SMC brewi

## Title
Gap Fill #8: Requirements-forecast drivers for SMC (beer/brewing seasonality, malt and adjunct coefficients, PH feed ration and FCR coefficients, PSA demand-driver series, Ginebra alcohol and molasses sizing)

## Summary
1. Beer volume conflict, resolved in favour of about 16 mhL domestic SMB volume (2023), not 19.5 mhL. SMB's own SEC 17-A for FY2023 says the seven PH breweries have about 23 mhL/yr capacity at about 70% utilisation, which gives about 16.1 mhL. Note it says 23, not the 24 mhL in our table. An excise cross-check confirms this. In 2023, consolidated cost-of-sales "Taxes and licenses" was PHP 68,047M and the statutory beer excise was PHP 41/L, so domestic volume can be at most 16.6 mhL. The GAIN RP2022-0060 figure of 1,953 ML (19.5 mhL) would need about PHP 80bn of excise in 2023 (or PHP 76bn at the 2022 rate against PHP 63.1bn booked), so it cannot be right. It came from "trade interviews by FAS Manila" (Nov 2022) and ranks below the filing.
2. Backtestable public volume series: divide 17-Q/17-A "Taxes and licenses" by the statutory excise per litre (PHP 39 in 2022, 41 in 2023, 43 in 2024, then +6%/yr, so about 45.58 in 2025 and 48.31 in 2026). This is the cleanest quarterly volume proxy. I did not pull the 17-Qs or any 2019-2023 quarters.
3. Quarterly seasonality from SMB revenue (2024-2025). Q1 averages 0.955, Q2 0.985, Q3 0.935 and Q4 1.126 (Q4 is 27.5-28.8% of the year). This matches the 17-A wording: summer and Christmas peaks, with a slowdown in Q3 when the rainy season hits. Revenue is distorted by price increases and international mix.
4. Malt coefficient: about 6 kg/hL is a ceiling, not 15-17 kg/hL. The 15-17 figure is the all-malt benchmark. Malt imports (2021 GAIN: $44M, roughly 88-98 kt, which loosely supports the 104-113 kt WITS figure carried from earlier research) divided by about 17.2 mhL national beer gives at most about 5.5-6.5 kg/hL. That implies roughly 35-45% malt by extract. The remaining extract comes from corn grits, tapioca starch, rice and sugar, all named in the 17-A, and possibly from high-gravity brewing. This is the number-one interview question.
5. Feed: sourced figures are corn inclusion by species (GAIN RP2025-0017: broiler 50-60%, layer 40-50%, swine 20-40%, aqua 30-35%), feed-wheat value relative to corn (ME 94.8% for poultry and 97.4% for swine, CP 132%), and hog FCR (2.0 or less for improved breeds vs about 3.0 conventional; RP2026-0022). SBM, copra meal and cassava shares, and broiler and layer FCRs, are not in GAIN and are labelled as estimates.
6. PSA: the OpenSTAT site returned 403, so I have no table IDs. PSA production is published quarterly, so the requirements model has to run quarterly or use monthly proxies: NMIS weekly cold-storage stocks, BAI weekly corn and SBM prices, UBRA weekly day-old-chick prices, and PSA monthly farmgate prices. The Nov-Dec stock build-up is sourced. The Holy Week dip is not.
7. Ginebra San Miguel (GSMI): 51M cases in 2025 (verified), with H2 about 56% of the year. The molasses estimate of about 0.5-0.8 Mt molasses-equivalent rests on three assumptions I could not verify: litres per case, average ABV, and the 240-260 L/t yield. Distileria Bago supplies about 45% of the alcohol, so more than half of the exposure is to bought-in ethanol prices, not to molasses directly.

## Key numbers
- SMB PH brewery capacity: 23 million hL/yr [high] SMB SEC 17-A FY2023 p.5 as of 2023-12-31
- SMB PH utilization: ~70% % [high] SMB SEC 17-A FY2023 p.5 as of 2023
- SMB domestic beer volume (excise-bounded): 16.0 million hL (14.5-16.6) [medium] Estimate: 17-A taxes&licenses PHP68,047M / PHP41/L, cross-checked with capacity x utilization as of 2023
- GAIN SMB beer volume (rejected): 1,953 million L [low] USDA GAIN RP2022-0060 (trade interviews) as of 2022-11-02
- Beer excise rate: 41 (2023), 43 (2024), ~45.58 (2025), ~48.31 (2026) PHP/L [high] RA 11467 as summarized in SMB 17-A p.15 as of 2024-04
- SMB volume growth (alcoholic+malt, consolidated): 3.44% (2023); 9.86% (2022) % YoY [high] SMB 17-A FY2023 KPI table as of 2023
- Beer quarterly seasonality index Q1/Q2/Q3/Q4: 0.955 / 0.985 / 0.935 / 1.126 index (mean=1) [medium] Estimate from SMB revenue 2024-2025 (SMFB releases) as of 2025
- SMB revenue FY2024 / FY2025: 153.4 / 155.4 PHP bn [high] SMFB FY24 17-C; MB 10 Mar 2026 as of 2025
- PH malt imports 2021 (value): 44 USD million (~88-98 kt est.) [high] USDA GAIN RP2022-0060 as of 2021
- Brewing malt intensity ceiling: 5.8 kg/hL (5.0-6.5) [medium] Estimate: malt imports / ~17.2 mhL national beer as of 2023
- Corn inclusion broiler/layer/swine/aqua: 50-60 / 40-50 / 20-40 / 30-35 % of feed [high] USDA GAIN RP2025-0017 Table 10 as of 2025-03-28
- Feed wheat ME relative to corn (poultry/swine) and CP: 94.8 / 97.4; CP 132 % of corn [medium] USDA GAIN RP2025-0017 Table 11 as of 2025-03-28
- Hog FCR improved vs conventional: <=2.0 vs ~3.0 kg feed / kg gain [medium] USDA GAIN RP2026-0022 p.7 as of 2026-09-10
- Broiler FCR (PH): 1.7 kg feed / kg LW (1.55-1.80) [low] Estimate (not in GAIN)
- Liveweight to RTC conversion (chicken): 75% % [high] USDA GAIN RP2025-0039 Fig 1 note as of 2025-09-16
- PH corn feed & residual: 7.60 (24/25) / 7.75 (25/26f) MMT [high] USDA GAIN RP2025-0017 Table 8 as of 2025-03-28
- PH wheat feed & residual: 3.40 MMT [high] USDA GAIN RP2025-0017 Table 13 as of 2025-03-28
- PSA swine production H1-2026: 841 thousand MT (LW) [high] USDA GAIN RP2026-0022 citing PSA as of 2026-H1
- Chicken production 2025e / 2026f: 1.69 / 1.81 MMT RTC [medium] USDA GAIN RP2025-0039 as of 2025-09-16
- GSMI volume 2025: 51 million cases [high] GSMI 2025 Annual Report as of 2025
- GSMI H1-2025 volume: 22.2 million cases (H2 ~56% of year) [medium] Malaya Sep 2025 as of 2025-H1
- GSMI absolute alcohol requirement: 150 million L AA (129-171) [low] Estimate: 8.4 L/case x 30-40% ABV x 51M (unverified links)
- Molasses-equivalent for GSMI: 0.6 Mt/yr (0.5-0.7 (DBI own ~0.22-0.32)) [low] Estimate at 240-260 L AA/t molasses
- Distileria Bago share of alcohol: ~45% % [low] GSMI 17-A (older filing) as of 2010

## Recommendations
- Replace beer base volume with 16.0 +/- 0.8 mhL domestic SMB (2023) sourced to SMB 17-A (23 mhL x ~70%) and excise bound; drop the 19.5 mhL GAIN number and change capacity in the table from 24 to 23 mhL unless a 2024/25 17-A is found.
- Build the backtestable driver series as excise-implied volume: SMB/SMFB 17-Q 'Taxes and licenses' / statutory PHP/L (39,41,43,45.58,48.31) per quarter 2019-2026; same method for GSMI proof-litres (PHP/proof-L specific rate). Store raw filing values plus derived volume with provenance.
- Use quarterly as the native frequency of the requirements model (PSA production is quarterly); disaggregate to months only with labeled proxies (NMIS weekly cold-storage, BAI weekly corn/SBM, UBRA DOC, PSA monthly farmgate) and keep the 'Modeled' chip on monthly splits.
- Set malt coefficient to 5.0-6.5 kg/hL (ceiling) with adjunct extract 6-9 kg/hL; delete the 15-17 kg/hL figure (all-malt benchmark). Make it the #1 SMC interview question.
- Feed requirement model = heads/birds placed x days x intake (or production LW x FCR) x inclusion %; only corn inclusion and hog FCR are sourced; tag SBM/copra/cassava shares and broiler/layer FCR as estimates until B-MEG data arrives; calibrate on SMC tonnage, not national PS&D (species bottom-up explains only ~4.3 of 7.6 MMT feed corn).
- Model GSMI exposure as two legs: molasses (DBI ~45%) and bought-in ethanol (~55%), hedged via raw sugar #11 proxy; show the case-definition/ABV/yield assumptions explicitly as editable parameters.
- Add seasonality priors: beer Q4 1.13 / Q3 0.94; GSMI H2 ~56%; meat cold-storage build Oct-Dec; leave Holy Week effect as an unverified toggle.
- Error tracking: backtest requirements forecasts against excise-implied quarterly volume (beer, spirits) and PSA quarterly production (hog, chicken) using MAPE/WAPE and bias, with the naive seasonal (same quarter last year x growth) as benchmark.

## Gaps
- Web search budget for the session was exhausted mid-task; could not run further searches for GSMI case definition, SMB 2024/2025 17-A capacity, or 17-Q quarterly data.
- PSA OpenSTAT (openstat.psa.gov.ph) returned HTTP 403; no PSA table IDs were obtained or verified; monthly broiler/hog slaughter series identifiers remain unknown.
- fas.usda.gov direct PDF links returned 403; GAIN reports were read via apps.fas.usda.gov/newgainapi links instead.
- SMB/SMFB quarterly revenue or volume for 2019-2023 not retrieved; quarterly index uses 2024-2025 only and is revenue-based (price/mix contaminated).
- Conflicting 9M-2025 SMB revenue (PHP110.7bn vs 108.3bn) unresolved; Metrobank 'Q1 PHP38.3bn +29%' and 'H1-2025 domestic volume +9%' claims unverified and excluded.
- SMB 24 mhL capacity figure in the reconciled table (from prior context) not verified; 17-A FY2023 states 23 mhL.
- WITS malt import volumes (103.9-112.9 kt) carried from prior context, not re-verified; only 2021 value ($44M) verified.
- No public statement of SMB malt/adjunct ratio, original gravity, or per-brand recipe.
- PH broiler and layer FCR, and SBM/copra/cassava inclusion rates not found in GAIN or official sources; given as estimates.
- GAIN RP2026-0022 swine inventory split (79% smallholder + 24% commercial) internally inconsistent; not checked against PSA.
- Holy Week/Lenten demand dip not sourced.
- GSMI case definition (L/case), average ABV, current Distileria Bago share and capacity, and molasses yield not verified; GSMI 2021 17-A (8.9 MB) could not be parsed.
- Distinction between SMB domestic 'Taxes and licenses' components (beer excise vs sweetened-beverage excise vs property/business taxes) not disclosed; excise-implied volume is a bound, not exact.

## Reusable
- [port-pattern] Excise-implied volume method (beer and spirits) as a public, backtestable driver series — SMB 17-A FY2023 Note 21 + p.15 excise schedule: https://www.sanmiguelbrewery.com.ph/storage/disclosure/San_Miguel_Brewery_Inc_SEC_17-A_for_the_year_ended_31_December_2023.pdf (public filings): For each SMB/SMFB 17-Q/17-A, record 'Taxes and licenses' (cost of sales) and divide by statutory PHP/L (2022 39, 2023 41, 2024 43, then x1.06/yr); store as an upper-bound volume series with provenance; same for GSMI using the per-proof-litre specific rate. Implement as a server/ ingestion job + SQLite table requirements_driver_series(entity, period, raw_value_php, rate, implied_volume, method, source_url).
- [copy-code] Quarterly beer seasonality index (2024-2025 revenue-derived) — This report, Q1c table: Seed seasonal factors Q1 0.955, Q2 0.985, Q3 0.935, Q4 1.126 as priors with a 'Modeled' chip; replace with excise-implied volume shares once 17-Qs are ingested.
- [port-pattern] Coefficient registry schema with three-tier provenance (verified/estimate/carried) — This report, Q2b and Q3 tables: Create shared/ type Coefficient {id, commodity, consumer (SMB/B-MEG/Monterey/Magnolia/GSMI), value, low, high, unit, tier: 'verified'|'estimate'|'carried', sourceUrl, asOf, askSmc: boolean}; seed with corn inclusion (GAIN Table 10), feed-wheat relative value (Table 11), hog FCR, 75% LW->RTC, malt 5.0-6.5 kg/hL, GSMI 8.4 L/case etc.; UI surfaces askSmc items as an interview checklist.
- [reference-only] GAIN PDF retrieval route that works when fas.usda.gov returns 403 — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=<Report Name>_Manila_Philippines_<RPyyyy-nnnn> (US Government public domain): Use this endpoint in the data adapter (CommodityFutures FAS adapter or new server/ ingestion) to fetch Philippine GAIN annuals (Grain & Feed, Poultry, Livestock, Sugar) for coefficient refresh.

## Report
# Gap Fill #8: Requirements-forecast drivers for SMC

**Scope.** These are the driver series and technical coefficients needed to turn the "necessities forecast" from hand-written "Modeled" monthly hints into a model that can be backtested. Research date: 2026-11-08. Web only, read-only.

**How each number is labelled.**
- **[V]**: verified by me in a primary source (URL and date given).
- **[E]**: my own estimate, with the method shown.
- **[C]**: carried over from earlier workflow context and not re-verified by me.

---

## Q1. San Miguel Brewery (SMB) volume, seasonality and the beer-volume conflict

### 1a. What the primary filing says [V]
Source: SMB SEC Form 17-A for FY2023, filed Apr 2024 (https://www.sanmiguelbrewery.com.ph/storage/disclosure/San_Miguel_Brewery_Inc_SEC_17-A_for_the_year_ended_31_December_2023.pdf).

- **Capacity.** The seven PH breweries (Valenzuela, Sta. Rosa, San Fernando, Mandaue, Bacolod, Davao and Tagoloan) have "an aggregate production capacity of approximately 23 million hectoliters per year and overall utilization rate of approximately 70% in 2023" (p.5).
  - Implied production is about **16.1 mhL**.
  - The reconciled table uses **24 mhL**. That is tier [C]; it may come from a later filing after the Bacolod expansion, but I did not verify it. Use 23 mhL × 70% for 2023 until a 2024/2025 17-A says otherwise.
- **International capacity.** About 4.4 mhL/yr (as of Dec 2022).
- **Volume growth KPI.** Alcoholic plus malt-based beverages, consolidated domestic and international: **+3.44% in 2023** and **+9.86% in 2022** (Annex E, KPI table).
- **Seasonality (17-A text).** Sales are higher "during the Christmas season" and in "the summer season which typically slow down in the third quarter as a result of rainy weather".
- **Returnable glass.** More than 95% of SMB sales are in returnable glass bottles. This is useful for packaging, but it is not a grain driver.

### 1b. Excise cross-check, which settles the 16.8 vs 19.5 mhL conflict [V inputs, E arithmetic]
- **Statutory rate.** Under RA 11467 the beer excise is PHP 35/L (2020), 37 (2021), **39 (2022)**, **41 (2023)**, 43 (2024), then +6%/yr: about **45.58 (2025)** and **48.31 (2026)** (17-A, p.15).
- **2023.** Consolidated cost of sales "Taxes and licenses" was **PHP 68,047M** (Note 21). International cost of sales in total was PHP 8,443M.
  - Upper bound on domestic volume: 68,047 / 41 = **1,660 ML = 16.6 mhL**, if every peso were domestic beer excise.
  - Domestic taxes and licenses is at least 68,047 − 8,443 = 59,604M. That gives about **14.5 mhL**, before removing real-property, business and sweetened-beverage taxes.
  - **Domestic SMB 2023 volume is therefore about 14.5-16.6 mhL, central about 15.5-16.1 mhL.** This agrees with capacity × utilisation.
- **2022.** Taxes and licenses was PHP 63,117M at PHP 39/L, so domestic volume was **16.2 mhL or less**.
- **GAIN figure.** GAIN RP2022-0060 (2 Nov 2022) says beer is "2.1 billion liters" and SMB is 93%, or **1,953 ML (19.5 mhL)**. Its own source line is "trade interviews conducted by FAS Manila". At PHP 39-41/L, 19.5 mhL would need PHP 76-80bn of excise, against PHP 63.1-68.0bn of total taxes and licenses booked. **It is inconsistent with the audited accounts. Rank it below the filing.** (URL: https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Brewing%20Ingredients%20and%20Beer%20Market%20Brief_Manila_Philippines_RP2022-0060)
  - The same brief also has a typo: imports of "4.8 billion liters" should be 4.8 million. Do not reuse it.
- **Recommended base [E].** Domestic SMB beer of **16.0 ± 0.8 mhL (2023)**, carried forward with the volume KPIs. National beer is about 16.0 / 0.93 = **about 17.2 mhL**. The 93% share is from GAIN and Asia Brewery/Heineken have about 6%; this is a rough share only.

### 1c. Quarterly index from SMB consolidated revenue [V inputs, E derivation]
Sources:
- Q1-2024 PHP 37.4bn: just-drinks / Inquirer, May 2024 (https://business.inquirer.net/457989/smfb-earnings-flat-as-beer-sales-fall).
- H1-2024 PHP 75.1bn: context.ph, 12 Aug 2024 (https://context.ph/2024/08/12/smc-reports-strong-first-half-with-15-revenue-growth/).
- 9M-2024 PHP 111.2bn: context.ph, 6 Nov 2024 (https://context.ph/2024/11/06/smfb-income-grows-11-in-first-nine-months/).
- FY-2024 PHP 153.4bn, of which domestic PHP 137.6bn: SMFB FY24 17-C, 5 Mar 2025 (https://www.smfb.com.ph/files/reports/SMFB_SEC_Form_17-C_(05Mar25_FY24_Press_Release_(Final).pdf).
- Q1-2025 PHP 36.3bn; H1-2025 PHP 74.6bn (−1%); 9M-2025 PHP 110.7bn; FY-2025 PHP 155.4bn: MB, 10 Nov 2025 and 10 Mar 2026 (https://mb.com.ph/2025/11/10/smfb-revenue-climbs-4-as-pricing-demand-offset-disruptions; https://mb.com.ph/2026/03/10/san-miguel-food-unit-profit-rises-13-in-2025-on-record-food-sales-higher-international-beer-volumes).
- Q1-2026 PHP 36.8bn.

| Quarter | 2024 PHP bn | Share | Index (×4) | 2025 PHP bn | Share | Index | 2-yr avg index |
|---|---|---|---|---|---|---|---|
| Q1 | 37.4 | 24.4% | 0.975 | 36.3 | 23.4% | 0.934 | **0.955** |
| Q2 | 37.7 | 24.6% | 0.983 | 38.3 | 24.6% | 0.986 | **0.985** |
| Q3 | 36.1 | 23.5% | 0.941 | 36.1 | 23.2% | 0.929 | **0.935** |
| Q4 | 42.2 | 27.5% | 1.100 | 44.7 | 28.8% | 1.151 | **1.126** |

Caveats:
1. Revenue mixes in price rises (Mar 2023, Oct 2021) and the January excise steps. Q1-2023 also had a trade build-up ahead of a price increase, so Q1-2023 is distorted (Inquirer, May 2024).
2. Consolidated revenue includes about 10% international.
3. A second outlet gives 9M-2025 as PHP 108.3bn. Using it moves PHP 2.4bn from Q3 to Q4.
4. A Metrobank note claiming "Q1 PHP 38.3bn, +29%" is excluded. It contradicts SMFB's −3% and looks like a different scope or year.
5. "H1-2025 domestic volume +9%" is unverified, because it conflicts with −1% revenue.

Monthly split inside each quarter is still a hint. Summer peaks in Mar-May and Christmas in Nov-Dec, but there is no public monthly series.

**Better series to backtest (recommended, not yet pulled).** Use SMB/SMFB 17-Q quarterly "taxes and licenses" divided by the statutory PHP/L excise to get **excise-implied quarterly volume**. Do the same for each year from 2019 to 2026. This strips price effects. 2019-2023 quarterly data and all 17-Qs are gaps.

---

## Q2. SMB grist, adjunct ratio and malt kg/hL

### 2a. What SMB discloses [V] (17-A FY2023, p.8 and Annex B)
- "The main raw materials for brewing beer include malted barley, hops, water and yeast. Adjuncts can also be used in conjunction with malted barley."
- Malt and hops come from Australia, Europe, North America and China. Adjuncts are "**corn and sugar, which are sourced domestically, and tapioca starch** which is sourced domestically and from Thailand and Vietnam".
- Annex B top suppliers:
  - **Malt:** Boortmalt Asia Pacific, COFCO Malt (Dalian), GDH Supertime Guangzhou Malting, Malteurop (Australia/France), PT Agromas Gemilang, Taiwan Hon Chuan.
  - **Corn grits, tapioca, rice, sugar and starch:** Cagayan Corn Products, Eiamheng Tapioca Starch, Lucky Grains Ricemill, Ricor Mills, Limketkai, Southern Mindanao Commodities, SCG International, TPK Advance Starch, and others.
  - **So the grist includes corn grits, tapioca starch, rice and sugar.**
- **Contract structure.** "Terms with key raw material suppliers provide for a supply period of approximately one year to five years with a pre-determined fixed and formula-based price… spot purchases are made in the open market." This is directly relevant to the procurement module: formula pricing means the exposure looks like a futures position.
- **Logistics.** Malt arrives in bulk vessel lots. A Dec-2022 bulk malt shipment raised inventories by PHP 2.5bn. The Bataan Malt Terminal (Mariveles, leased land) is in use, and a new **Lucanin malt terminal** was budgeted at PHP 4.2bn, with completion expected Apr 2025 (Note 20c).
- **No public statement gives the malt share for Pale Pilsen or Red Horse.** San Miguel Premium All-Malt is sold as a separate SKU, which implies the mainstream brands are not all-malt.

### 2b. Coefficient
- **Malt imports.** GAIN RP2022-0060 [V]: "In 2021, the Philippines imported close to **$44 million** worth of malt primarily from Australia and China." At about $450-500/t that is **about 88-98 kt** [E]. This roughly supports the WITS figure of 103.9-112.9 kt [C], which I did not re-verify.
- **Malt tariff.** MFN 1%, ASEAN/FTA 0% (same brief).
- **Ceiling on brewing malt use [E].** About 95-110 kt divided by about 17.2 mhL national beer gives **≤5.5-6.4 kg/hL**. HS 1107 also covers non-brewing uses (malt extract, bakery, SMB's malt-based non-alcoholic drinks), so true brewing malt per hL is lower. Treat it as a ceiling.
- **Interpretation [E].** An all-malt 11-12°P lager needs about 15-17 kg malt/hL. The "15-17 kg/hL" in the forecasting report [C] is that all-malt benchmark and is **wrong for SMB**. About 6 kg/hL implies roughly **35-45% malt by extract**, with about 55-65% coming from corn grits, tapioca, rice and sugar, and/or high-gravity brewing with dilution.
  - Red Horse (high ABV) probably uses more sugar or syrup extract.
- **Model parameters [E].**
  - malt_kg_per_hL = 5.0-6.5 (central 5.8).
  - adjunct_extract_kg_per_hL = 6-9 (corn-grits equivalent).
  - Sugar and tapioca shares unknown.
  - At 16 mhL this gives about **80-105 kt malt/yr** and about **100-145 kt adjunct/yr** for SMB domestic.

---

## Q3. PH feed rations, FCR and inclusion coefficients

### 3a. Sourced [V]
**USDA GAIN RP2025-0017 Grain & Feed Annual (28 Mar 2025)** (https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2025-0017):

- **Corn share of feed (Table 10, "FAS interview"):** broiler **50-60%**, layer **40-50%**, swine **20-40%** (depending on cereal by-products), aquaculture **30-35%**, pet **20-25%**, dairy **15-20%**, cattle **15-20%**.
- **Value of alternatives relative to corn (Table 11):**

| Ingredient | ME, poultry | ME, swine | Crude protein |
|---|---|---|---|
| Wheat | 94.8 | 97.4 | 132 |
| Broken rice | 93.9 | 91.9 | 88 |

- **Other formulation notes:**
  - Rice bran is about **5%** of formulations, depending on the milling season.
  - Wheat milling yields about **75% flour / 25% pollard**; pollard substitutes for rice bran.
  - "Industry contacts… do not anticipate the composition of feed ingredients to significantly change in MY 2025/26."
- **Feed use (PS&D):**
  - Corn feed & residual: 7.40 / 7.60 / **7.75 MMT** (MY23/24, 24/25, 25/26).
  - Wheat feed & residual: 3.45 / 3.40 / **3.40 MMT**.
  - Energy supply: 10.83 → **10.98 MMT corn-equivalent**.
  - Corn production 8.15 → 8.20 MMT; imports 1.63 → 1.75 MMT.
  - Yellow corn is 72% of PH corn, and 74% of yellow corn goes to feed.
- **Stock practice:**
  - Feedmills hold about **2 weeks** of corn at the plant and **3-4 months** at supplier warehouses.
  - Moisture spec is **13% or less** (aflatoxin).
  - Millers hold **2-3 months** of milling wheat; flour users order **at least a quarter ahead**.
- **Tariffs:**
  - Corn: in-quota 5% / out-quota 15%, MAV 216,940 t.
  - Feed wheat: 7%. Milling wheat: 0%.
  - All under EO 62 until 2028.

**USDA GAIN RP2026-0022 Livestock & Products Annual (10 Sep 2026)** (https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Livestock%20and%20Products%20Annual_Manila_Philippines_RP2026-0022):

- **Hog FCR:** "**2 kilograms (kg) of feed or less per 1 kg** of body weight gained" for improved genetics, against "roughly **3 kg**" for conventional and native breeds.
- **Growth:** market weight **100-120 kg in about 4 months**; litters ">20 piglets per sow".
- **Pork production:**
  - PSA swine production H1-2026 **841 TMT** against 795 TMT in H1-2025 (+5.6%).
  - Pork 1.02 MMT CWE (2026e) → 1.06 MMT (2027f).
  - Swine inventory **8.9M head** (1 Jul 2026), against the DA target of 13M.
  - **Source inconsistency:** the text says "smallholder 79%… commercial 24%", which sums to more than 100%. Do not reuse it until checked against PSA.
- **Climate risk:** El Niño risk into H1-2027 lowers FCR efficiency and corn availability.

**USDA GAIN RP2025-0039 Poultry Annual (16 Sep 2025)** (https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Poultry+and+Products+Annual_Manila_Philippines_RP2025-0039.pdf):

- **Conversion factor:** PSA liveweight is converted to RTC at **75%**.
- **Chicken production:** 1.56 MMT RTC (2024), **1.69 (2025e)**, **1.81 (2026f)**.
- **Chicken inventory (1 Jul 2025):** commercial 54%, smallhold 43%, semi-commercial 3%.
- **Feed-cost driver (BAI weekly wholesale, PHP/kg, H1 average 2024 vs 2025):**

| Ingredient | H1 2024 | H1 2025 |
|---|---|---|
| Yellow corn | 20.5 | 19.3 |
| SBM (US) | 33.6 | 25.8 |
| SBM (Argentina) | 33.2 | 27.1 |

- **Other:** eggs 783 kt (2024, PSA via RP2025-0017). Bird weights are trending to more than 2 kg.

### 3b. Not found in GAIN, so estimates [E] (standard tropical corn-SBM practice; must be confirmed with B-MEG)

| Species | Corn | SBM | Feed wheat / pollard / rice bran | Copra meal | FCR (kg feed/kg) |
|---|---|---|---|---|---|
| Broiler | 50-60% [V] | 25-32% | 0-10% / 0-5% | 0-3% | 1.55-1.80 per kg liveweight |
| Layer | 40-50% [V] | 18-24% | 5-15% | 2-5% | 2.0-2.3 per kg egg (~110-120 g/hen/day) |
| Swine (grow-finish) | 20-40% [V] | 15-22% | 10-30% (feed wheat substitutes) | 3-8% | ≤2.0 improved / ~3.0 conventional [V]; whole-herd incl. sows 2.6-3.2 [E] |

Cassava/tapioca chips: limited and opportunistic (0-10% in swine) [E].

### 3c. Top-down sanity check [E]
- **Broilers:** 1.69 MMT RTC ÷ 0.75 = 2.25 MMT liveweight; × 1.7 FCR gives **about 3.8 MMT feed**, of which about 2.1 MMT is corn.
- **Hogs:** about 1.66 MMT liveweight production (2025, PSA basis); × 2.9 gives **about 4.8 MMT feed**, of which about 1.4 MMT is corn.
- **Layers:** 0.78 MMT eggs × 2.1 gives **about 1.65 MMT feed**, of which about 0.75 MMT is corn.
- **Gap:** these three species explain only about 4.3 MMT of the 7.6 MMT corn plus 3.4 MMT wheat in feed & residual. The gap is aquaculture, pets, ducks, backyard self-mix and "residual". **The species-based model will under-explain national demand. Calibrate on SMC's own feed tonnage, not national PS&D.**

---

## Q4. PSA demand-driver series and seasonality

- **Access.** I **could not obtain PSA OpenSTAT table IDs**: openstat.psa.gov.ph returned HTTP 403 to the fetcher. Do not hard-code IDs until someone checks them manually in a browser.
- **What the GAIN reports cite** (all PSA unless noted):
  - Quarterly Swine and Chicken Situation Reports and volume-of-production tables, all liveweight. GAIN charts H1/H2 only.
  - Inventory as of 1 Jan and 1 Jul.
  - **Monthly farmgate prices** (hog for slaughter, broiler).
  - Monthly retail meat prices.
  - Quarterly cattle/carabao slaughter (H1 shown).
- **Key implication.** PSA production is **quarterly**, so the requirements model's native frequency is quarterly. For monthly granularity, use proxies:

| Proxy | Frequency | Source |
|---|---|---|
| Frozen pork/chicken stocks in cold storage | Weekly | NMIS (RP2026-0022 Fig 8; RP2025-0039 Fig 7) |
| Corn and SBM wholesale prices | Weekly | BAI (RP2025-0039 Fig 2) |
| Day-old-chick prices | Weekly | UBRA (RP2025-0039 Fig 3) |
| Active ASF barangays | Weekly/monthly | BAI (RP2026-0022 Fig 2) |
| Hog and broiler farmgate prices | Monthly | PSA |

- **Seasonality, sourced [V]:**
  - "A typical buildup of stocks is expected ahead of the **November-December holiday season**" (pork, RP2026-0022 p.13; chicken, RP2025-0039 p.10).
  - Pork processors keep "approximately **six months**' worth of inventory in cold storage".
  - ASF flare-ups peaked Aug-Dec 2024 (BAI chart). These are supply shocks for hog feed demand.
  - Hog farmgate prices dip in July and Nov in 2024/2025 (PSA chart).
- **Seasonality, unverified:**
  - Holy Week / Lenten dip in meat and beer: no source found.
  - Christmas uplift in processed meats (Purefoods ham): only implied by the cold-storage build-up.

---

## Q5. Ginebra San Miguel (GSMI): alcohol and molasses requirement

### Verified [V]
- **Volume:** **51M cases** in 2025, a record and the 12th consecutive year of growth (GSMI 2025 AR, https://www.ginebrasanmiguel.com/wp-content/uploads/2026/05/GSMI-AR-2025-0513A-2.pdf, May 2026). 2024 was 50.6M.
- **Half-year split:** H1-2025 was **22.2M cases**, so H2 was about **28.8M (about 56%)**, a usable seasonality datum (Malaya, Sep 2025, https://malaya.com.ph/business/corporate/ginebra-sales-increase-10-to-p25b-in-h1).
- **Net sales:** PHP 53.6bn (2023), **62.5bn (2024)**, 67.4bn (2025). H1-2026 was flat at PHP 32.3bn (https://www.ginebrasanmiguel.com/financial-highlights).
- **Alcohol sourcing:**
  - Distileria Bago, Inc. (Bago City, Negros Occidental) converts sugarcane molasses into alcohol and supplied **about 45%** of the alcohol requirement in an older 17-A. The rest is bought on the domestic and foreign open markets (https://www.ginebrasanmiguel.com/wp-content/uploads/2022/11/GSMI-SEC-Form-17-A-for-the-year-ended-Dec-31-2010.pdf).
  - Molasses comes from the Philippines (Negros), Thailand, Indonesia and India (2021 17-A).
- **Alcohol cost:** molasses is about **70% of alcohol cost** for a PH distiller (SunStar Bacolod, 21 Jan 2019, https://www.pressreader.com/philippines/sun-star-bacolod/20190121/281547997078508).
- **Spirits excise:** 22% ad valorem plus PHP 66 per proof-litre (2024), +6%/yr (SMB 17-A p.15). The excise base is the proof-litre, so **GSMI's 17-A excise line ÷ the specific rate gives an alternative public series for proof-litres**, which I have not pulled.

### Sizing chain [E], low confidence on each link
- Litres per case: **8.4 L** (12×700 mL or 24×350 mL; GSMI case definition **not verified**; alternative 9 L).
- Portfolio-average ABV: **30-40%** (gin about 40%, flavoured/GSM Blue variants lower; mix not verified).
- Absolute alcohol: 51M × 8.4 × 0.30-0.40 = **129-171 ML AA** (central about 150).
- Molasses yield: **240-260 L AA per tonne** (a blog comment only, https://www.sugarprocesstech.com/?p=1663; depends on molasses total reducing sugars, TRS), which is **about 3.8-4.2 kg molasses per L AA**.
- Molasses-equivalent demand: **about 0.5-0.7 Mt/yr** (central about 0.6 Mt).
  - DBI's own distillation (about 45%) is **about 0.22-0.32 Mt molasses**.
  - The remaining about 55% is **bought-in ethanol**, so that exposure is to ethanol prices. There is no liquid futures market for it; Brazil/Asia ethanol and raw sugar #11 are proxies.

---

## Coefficients to ask SMC in the interview (priority order)
1. SMB malt kg/hL and adjunct mix (grits, tapioca, rice, sugar) by brand, plus original gravity and dilution practice.
2. Actual domestic hL by quarter. 2024-2026 hL would let us validate the excise-implied series.
3. B-MEG feed tonnage by species and its formulation bands: corn, SBM, feed wheat, copra, DDGS.
4. Monterey and Magnolia whole-herd FCR, contract-grower share, and heads and birds placed per month.
5. GSMI case definition, average ABV, proof-litres, DBI share of alcohol, and molasses TRS/yield.
6. San Miguel Mills grind (milling wheat t/yr) and its pollard sales to B-MEG.
7. Contract terms: tenor 1-5 yrs, fixed vs formula pricing, and which index (CBOT, MATIF, ICE).
8. Cover policy (months forward) and the actual stocks at feedmills, terminals and cold storage.

## Blind spots
- PSA monthly IDs.
- SMB 17-Qs for 2019-2023.
- The 2024/2025 SMB 17-A capacity figure.
- WITS malt volumes.
- Broiler and layer FCR in PH sources.
- Holy Week effect.
- GSMI case definition.

## Sources
- San Miguel Brewery Inc. SEC Form 17-A for FY2023 (capacity, utilization, raw materials, Annex B suppliers, seasonality, excise, Note 21 cost of sales) — https://www.sanmiguelbrewery.com.ph/storage/disclosure/San_Miguel_Brewery_Inc_SEC_17-A_for_the_year_ended_31_December_2023.pdf (2024-04-12)
- USDA GAIN RP2022-0060 Brewing Ingredients and Beer Market Brief, Philippines — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Brewing%20Ingredients%20and%20Beer%20Market%20Brief_Manila_Philippines_RP2022-0060 (2022-11-02)
- USDA GAIN RP2025-0017 Grain and Feed Annual, Philippines — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2025-0017 (2025-03-28)
- USDA GAIN RP2025-0039 Poultry and Products Annual, Philippines — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Poultry+and+Products+Annual_Manila_Philippines_RP2025-0039.pdf (2025-09-16)
- USDA GAIN RP2026-0022 Livestock and Products Annual, Philippines — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Livestock%20and%20Products%20Annual_Manila_Philippines_RP2026-0022 (2026-09-10)
- SMFB SEC Form 17-C FY2024 press release (SMB sales PHP153.4bn, domestic PHP137.6bn) — https://www.smfb.com.ph/files/reports/SMFB_SEC_Form_17-C_(05Mar25_FY24_Press_Release_(Final).pdf (2025-03-05)
- Inquirer: SMFB earnings flat as beer sales fall (Q1 2024 beer revenue PHP37.4bn, -3%) — https://business.inquirer.net/457989/smfb-earnings-flat-as-beer-sales-fall (2024-05)
- context.ph: SMC strong first half 2024 (SMB H1 PHP75.1bn) — https://context.ph/2024/08/12/smc-reports-strong-first-half-with-15-revenue-growth/ (2024-08-12)
- context.ph: SMFB income grows 11% in first nine months 2024 (SMB 9M PHP111.2bn) — https://context.ph/2024/11/06/smfb-income-grows-11-in-first-nine-months/ (2024-11-06)
- Manila Bulletin: SMFB revenue climbs 4% (9M 2025) — https://mb.com.ph/2025/11/10/smfb-revenue-climbs-4-as-pricing-demand-offset-disruptions (2025-11-10)
- Manila Bulletin: San Miguel food unit profit rises 13% in 2025 (SMB FY2025 PHP155.4bn) — https://mb.com.ph/2026/03/10/san-miguel-food-unit-profit-rises-13-in-2025-on-record-food-sales-higher-international-beer-volumes (2026-03-10)
- GSMI 2025 Annual Report (51 million cases) — https://www.ginebrasanmiguel.com/wp-content/uploads/2026/05/GSMI-AR-2025-0513A-2.pdf (2026-05)
- Malaya: Ginebra sales increase 10% to P25B in H1 (22.2M cases) — https://malaya.com.ph/business/corporate/ginebra-sales-increase-10-to-p25b-in-h1 (2025-09)
- GSMI financial highlights (net sales 2023-2026) — https://www.ginebrasanmiguel.com/financial-highlights (2026)
- GSMI SEC Form 17-A FY2010 (Distileria Bago ~45% of alcohol) — https://www.ginebrasanmiguel.com/wp-content/uploads/2022/11/GSMI-SEC-Form-17-A-for-the-year-ended-Dec-31-2010.pdf (2011)
- GSMI 2021 Annual Report SEC Form 17-A (molasses sources) — https://www.ginebrasanmiguel.com/wp-content/uploads/2022/05/GSMI-2021-Annual-Report-SEC-Form-17-A.pdf (2022-05)
- SunStar Bacolod: Higher demand for molasses challenges beverage firms (molasses ~70% of alcohol cost) — https://www.pressreader.com/philippines/sun-star-bacolod/20190121/281547997078508 (2019-01-21)
- SugarProcessTech: Calculating yield of ethanol from sucrose (molasses 240-260 L/t comment) — https://www.sugarprocesstech.com/?p=1663
