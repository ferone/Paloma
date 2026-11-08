# fill:Landed-cost parameters to Philippine dis

## Title
GAP FILL #4: Landed-cost parameters for Philippine discharge ports (FX and forward points, tariffs, VAT, freight, port charges), as of 2026-11-08

## Summary
The reconciled landed-cost table in the plan (not found in this repo) has four stale inputs. All four can now be replaced with sourced values, and most remaining gaps have a calibrated estimate.

FX: 59.4 is stale. It equals the BSP March 2026 monthly average (59.4069). BSP Table 12 (updated 2026-10-30) gives a Jan-Oct 2026 average of 60.8469, an October average of 63.0996 and an October end-of-period rate of 63.852. The BSP daily weighted-average series (pesodollar.xlsx) prints 63.143 for 6 Nov 2026 (63.488 on 5 Nov; peak 64.061 on 29 Oct). The 'record 64.17' is a PDS/BAP close from 27 Oct, not a BSP figure. Indicative forwards from FXEmpire (6 Nov 2026, spot 63.108): 1M 63.171, 3M 63.351, 6M 63.611, 1Y 64.111. Points are +0.063 / +0.243 / +0.503 / +1.003 PHP per USD, about 1.6% annual carry. A 12-month forward strip gives a budget rate of about 63.65 (Modeled). No official BAP/PDEx forward curve was found.

Tariffs (EO 62 of 2024, through 2028):
- SBM 2304: 0% MFN. The '1%' figure in one report is soybeans 1201.90, not meal.
- Corn 1005.90: 5% in-quota and 15% out-of-quota. These revert to 35%/50% on 1 Jan 2029.
- Wheat: milling 0%, feed 7% MFN. AANZFTA feed wheat is 0%, so the feed-wheat duty depends on origin (7 points).
- Malt 1107: 1% MFN and 0% ASEAN/AANZFTA (medium confidence; source predates EO 62).
- Sugar 1701: 50% in-quota and 65% out-of-quota MFN, 5% ATIGA. AANZFTA excludes sugar. The SRA clearance fee is PhP3/LKG, about PhP60/t.
- EO 129 (signed 26 Oct 2026) raises the corn MAV to 500,000 t 'for 2026' only, as a 'temporary, time-bound' measure. No 2027 extension was found.

VAT: 12% applies to customs value plus duty plus other charges (NIRC s.107). Corn and wheat grain are exempt under s.109(1)(A) (original state) and/or s.109(1)(B) (feed). SBM is exempt under (B), but RMC 55-2014 makes this contested (FDA certification needed if the item can be used as food). Malt and refined sugar pay 12%. RMC 112-2021 still requires an ATRIG for feed ingredients.

Freight: agtransport kuwq-7w23 / ehs5-yac3 (updated 2026-11-05) gives October 2026 Gulf-Japan at $76.00/t and PNW-Japan at $38.00/t. The hedging-practice figure of $28-31 PNW-Japan is correct for 2025 to February 2026 (2025 average $28.10), but it is stale. The reconciled $55-65 Gulf-Manila is anchored to 2025 levels (2025 Gulf-Japan average $50.83). Manila is farther than Japan from the Gulf and PNW and takes smaller parcels, so Manila should carry a premium over the Japan proxy, not a discount. VLSFO was $893.50/t on 4 Nov 2026 and the BDI was 2805 on 6 Nov.

Ports (PPA): import bulk wharfage is P36.65/MT, or half (P18.325) at anchorage or at PPA-registered private ports. Storage is free for 5 days, then P7.50 per revenue ton per day. Port dues are $0.081/GT per call; dockage is $0.039/GT/day at a government berth and $0.020/GT/day at a private port or anchorage. No public source was found for arrastre/stevedoring for bulk grain, discharge rates, or demurrage. These should be user inputs with an explicit empty state.

## Key numbers
- USD/PHP BSP daily weighted average (latest): 63.143 PHP per USD [high] https://www.bsp.gov.ph/statistics/external/pesodollar.xlsx as of 2026-11-06
- USD/PHP BSP RERB reference rate: 62.950 PHP per USD [medium] https://taxcalculator.com.ph/exchange-rates (citing BSP RERB; bulletin not opened) as of 2026-11-06
- USD/PHP PDS close: 63.055 PHP per USD [medium] https://tribune.net.ph/2026/11/06/psei-ends-lower-peso-slips-back-p63-per-dollar as of 2026-11-06
- USD/PHP 2026 YTD average (Jan-Oct): 60.8469 PHP per USD [high] https://www.bsp.gov.ph/statistics/external/Table%2012.pdf as of 2026-10-30
- USD/PHP October 2026 monthly average: 63.0996 PHP per USD [high] BSP Table 12 as of 2026-10-31
- USD/PHP March 2026 average (origin of stale 59.4): 59.4069 PHP per USD [high] BSP Table 12 as of 2026-03-31
- USD/PHP 1M forward mid: 63.171 PHP per USD (points +0.063 (Investing.com 0.065/0.072)) [medium] https://www.fxempire.com/currencies/usd-php/forward-rates as of 2026-11-06
- USD/PHP 3M forward mid: 63.351 PHP per USD (points +0.243 (Investing.com 0.23/0.24)) [medium] FXEmpire / Investing.com as of 2026-11-06
- USD/PHP 6M forward mid: 63.611 PHP per USD (points +0.503 (Investing.com 0.45/0.48)) [medium] FXEmpire / Investing.com as of 2026-11-06
- USD/PHP 12M forward mid: 64.111 PHP per USD (points +1.003 (Investing.com 0.92/0.98)) [medium] FXEmpire / Investing.com as of 2026-11-06
- Suggested budget FX (12M forward strip average): 63.65 PHP per USD [medium] Computed from FXEmpire mids (Modeled) as of 2026-11-06
- SBM HS 2304 MFN tariff: 0 % [high] USDA GAIN RP2025-0022 (EO 62, until 2028) as of 2025-04-08
- Corn 1005.90 in-quota / out-of-quota MFN: 5 / 15 % (reverts to 35/50 on 2029-01-01) [high] USDA GAIN RP2026-0007 Table 8 as of 2026-03-30
- Corn MAV 2026 under EO 129: 500000 MT (baseline 216,940 (USDA) / 220,000 (press)) [high] https://www.pna.gov.ph/article/pbbm-raises-corn-import-quota-to-500k-mt-amid-projected-supply-deficit as of 2026-10-26
- Milling wheat 1001.99.19 MFN: 0 % [high] USDA GAIN RP2026-0007 as of 2026-03-30
- Feed wheat 1001.99.99 MFN (AANZFTA 0%): 7 % [high] USDA GAIN RP2026-0007; AANZFTA PH schedule as of 2026-03-30
- Malt 1107 MFN (ASEAN/AANZFTA 0%): 1 % [medium] USDA GAIN RP2022-0060 as of 2022-11-02
- Sugar 1701 MFN in-quota / out-of-quota; ATIGA: 50 / 65; 5 % [high] USDA GAIN RP2025-0043 as of 2025-11-26
- SRA sugar import clearance fee: 3 PHP per LKG (about PHP60/t) [high] USDA GAIN RP2025-0043 (SRA SO6) as of 2025-01-02
- VAT on importation: 12 % of (customs value + duty + other charges) [high] NIRC s.107(A) as amended (RA 10963)
- Gulf-Japan grain freight: 76.00 USD/t (2025 avg 50.83; 2026 Jan-Oct avg 66.69) [high] https://agtransport.usda.gov/resource/kuwq-7w23.json as of 2026-10
- PNW-Japan grain freight: 38.00 USD/t (2025 avg 28.10; 2026 Jan-Oct avg 34.88) [high] https://agtransport.usda.gov/resource/kuwq-7w23.json as of 2026-10
- Gulf-Manila freight (modeled): 82-90 USD/t [low] Modeled from the Gulf-Japan proxy plus distance and small-parcel premium as of 2026-11
- PNW-Manila freight (modeled): 48-55 USD/t [low] Modeled from the PNW-Japan proxy as of 2026-11
- Brazil (Santos)-Shanghai soybean freight: 39.00 USD/t (39.00-42.75 across ports) [medium] https://agtransport.usda.gov/resource/j6ns-hzra.json as of 2025Q3
- VLSFO bunker (20-port): 893.50 USD/t [high] https://agtransport.usda.gov/resource/4v3x-mj86.json (Ship & Bunker) as of 2026-11-04
- Baltic Dry Index: 2805 index points [high] https://www.hellenicshippingnews.com/baltic-dry-index-climbs-to-2805-up-65-points/ as of 2026-11-06
- PPA wharfage, foreign import bulk: 36.65 PHP per MT (18.325 at anchorage or PPA-registered private port) [high] https://ppa.com.ph/content/charges-cargoes
- PPA port dues / dockage, foreign vessel: 0.081 per GT per call / 0.039 (govt) or 0.020 (private/anchor) per GT per day USD [high] https://ppa.com.ph/content/charges-vessel
- PPA storage, imported cargo: 7.50 after 5 free days PHP per revenue ton per day [high] https://ppa.com.ph/content/charges-storage
- Arrastre/stevedoring, bulk grain (estimate): 150-350 PHP/t [low] Estimate; PPA MC 008-2024 is a scanned image, not extracted
- Discharge rate, grain (estimate): 2500-5000 t per WWD SHINC [low] Industry-practice estimate
- Demurrage, Supramax/Panamax (estimate): 15000-22000 USD/day [low] Estimate tied to BDI 2805

## Recommendations
- Replace FX 59.4 in the reconciled table. Use 63.143 (BSP daily weighted average, 6 Nov 2026) as the spot actual and about 63.65 (12-month forward-strip average) as the Modeled budget rate. Store the series type (BSP weighted avg / RERB / PDS close) with every FX value, because they differ by up to 0.5 on the same day.
- Ingest BSP pesodollar.xlsx daily (sheet 'daily', newest year block first) as the canonical USD/PHP actuals. Treat FXEmpire/Investing.com forward points as indicative and show a 'Modeled/Indicative' chip. Seek a bank NDF feed (or a Bloomberg/LSEG licence) for production.
- Model customs duty as f(HS line, origin, quota bucket, date), not per commodity. Feed wheat is 7% MFN but 0% from Australia (AANZFTA). Corn is 5% in-quota and 15% out-of-quota, reverting to 35%/50% on 1 Jan 2029. Sugar is 50%/65% MFN or 5% ASEAN, with AANZFTA excluded. Add the SRA PhP60/t clearance fee for sugar.
- Treat the EO 129 500 kt corn MAV as 2026-only. Default 2027 to the 216,940 t baseline and add a policy-event flag that the AI briefing monitors (MAV guidelines due about late Nov 2026).
- Carry import VAT as its own waterfall line with a per-business-unit creditable/non-creditable flag. It is a cash-timing item for VAT-able brewers and meat processors, but a real cost for VAT-exempt feed operations. Escalate the VAT status of SBM to SMC tax (RMC 55-2014 versus the BIR ruling on s.109(1)(B)).
- Rebuild freight as Japan proxy (agtransport ehs5-yac3/kuwq-7w23, monthly) × route distance factor + small-parcel premium + bunker adjustment (4v3x-mj86). Never apply a discount to Manila versus Japan. Make the coefficients editable and calibrate them against SMC's actual fixtures within 30 days.
- Make arrastre/stevedoring, discharge rate, laytime and demurrage required contract inputs with an explicit empty state rather than invented defaults. Track realized versus assumed demurrage per vessel as a procurement KPI.
- Default wharfage to the half rate (P18.325/MT) for private jetties or anchorage and the full rate (P36.65/MT) for government berths. Check whether SMC units are BOI-registered, since that could exempt them from port charges.
- Add a data-staleness guard. Each landed-cost parameter should carry an as-of date and a warning once it is older than N days. The four stale values found here (59.4 FX, $55-65 Gulf-Manila, SBM 1%, PNW $28-31) all came from 2025-vintage inputs.

## Gaps
- No official BAP/PDEx or BSP-published USD/PHP forward or NDF curve was found. The forward points are indicative website quotes (FXEmpire, Investing.com) from 6 Nov 2026.
- I could not open the BSP RERB bulletin itself. The 62.95 reference rate for 6 Nov comes from a secondary site, and why it differs from the BSP daily series (63.143) is unexplained.
- EO 62 Annex A was not retrieved (lawphil shows the body only). The malt 1% MFN comes from USDA 2019/2022 briefs that predate EO 62, combined with USDA's statement that EO 62 left agricultural rates unchanged except rice.
- ATIGA rates for corn, feed wheat and SBM were not verified; the Tariff Commission finder (finder.tariffcommission.gov.ph/search-by-code) needs interactive use. The ASEAN sugar rate conflicts: 5% per USDA versus 0% per a 2021 article.
- The AANZFTA PH schedule text extraction is column-misaligned. The corn (28%/40%) and malt (0%) readings are medium confidence.
- The EO 129 text itself (Official Gazette) was not fetched, and the MAV implementing guidelines were not yet published. No source states an explicit 31 Dec 2026 end date; '2026' comes from press and PNA wording.
- No BIR ruling specific to corn, wheat or malt imports was found. The VAT treatment for those is my reading of s.109(1)(A)/(B). The SBM ruling found has no number or date. RMC 55-2014 (elibrary) returned 403 and its content came from summaries.
- No public Supramax/Panamax freight assessments to Manila, Batangas or Subic were found. The USDA AMS GTR (403), Baltic Exchange (challenge page) and IGC (404) were not reachable, and the web-search budget ran out. All Philippine route freight figures are Modeled estimates (low confidence). The Brazil-China series stops at 2025Q3. Argentina and Australia have no data.
- PPA cargo-handling (arrastre/stevedoring) tariffs were not extracted. MC 008-2024 and MC 007-2024 are scanned images, saved (not OCR'd) at C:\Users\Ferone\.claude\projects\C--Development-Projects-Paloma\76308754-58c3-4d44-a7ef-28ea99d8f624\tool-results\webfetch-1794078509550-gpjbdt.pdf and ...\webfetch-1794078511640-3hy4c6.pdf. The PPA tier zips were not opened.
- The PPA web tariff pages show no administrative-order number or effective date for foreign-cargo rates. Batangas (ATI, 403) and Subic (SBMA, expired TLS certificate) terminal tariffs were not reached.
- Philippine grain discharge rates, laytime terms and demurrage levels were not found publicly; the figures given are industry-practice estimates. The Baltic Supramax/Panamax TCE values for Nov 2026 were not obtained (only the BDI).
- The agtransport bunker series (4v3x-mj86) has no port column. It is described as a 20-port Ship & Bunker series, so Singapore-specific bunker prices were not isolated.
- The 'reconciled table' and the 'hedging-practice' report were not found in C:\Development Projects\Paloma or the session scratchpad. The PNW $28-31 diagnosis is inferred by matching values to the agtransport series.

## Reusable
- [port-pattern] USD/PHP daily actuals loader (BSP official workbook) — https://www.bsp.gov.ph/statistics/external/pesodollar.xlsx (Public government data): Download the file. The 'daily' sheet (xl/worksheets/sheet3.xml) holds year blocks with the newest first: a year row, then a header row 'Day, Jan..Dec', then rows 1-31. '..' means no trading day. Parse with openpyxl or pandas (or plain zip + regex, as done here) into (date, rate) rows. The 'monthly' sheet gives the monthly average and EOP. Schedule it daily in server/ with an as-of stamp.
- [reference-only] BSP Table 12 monthly average/EOP and YTD average PDF — https://www.bsp.gov.ph/statistics/external/Table%2012.pdf (Public government data): Use it as a cross-check of the xlsx monthly sheet. The YTD average (60.8469) is published directly.
- [copy-code] Gulf/PNW-to-Japan grain freight monthly series (freight proxy) — https://agtransport.usda.gov/resource/ehs5-yac3.json (also kuwq-7w23 with export-inspection shares) (US Government public domain): Socrata SODA API, no key needed for low volume. Use ?$order=date DESC (ehs5-yac3) or yearmonth DESC (kuwq-7w23). Fields: gulf_to_japan, pnw_to_japan, gulf_pnw_spread in $/t; updated monthly. Feed the freight model as japan_proxy × route factor + premium.
- [copy-code] Daily bunker fuel prices (VLSFO, MGO, IFO380), 20-port Ship & Bunker series — https://agtransport.usda.gov/resource/4v3x-mj86.json (US Government (attribution Ship & Bunker)): SODA API ?$order=day DESC. Use it as a bunker-adjustment regressor for freight forecasts and as an AI-brief driver.
- [copy-code] Brazil port-to-Shanghai/Hamburg quarterly soybean freight — https://agtransport.usda.gov/resource/j6ns-hzra.json (US Government public domain): SODA API filtered by destination='China (Shanghai)'. Use it as a Brazil-origin freight proxy, scaled to Manila. Note the 1-2 quarter publication lag.
- [reference-only] agtransport dataset catalog (discover other freight and port datasets) — https://agtransport.usda.gov/api/catalog/v1?search_context=agtransport.usda.gov&q=ocean&limit=50 (US Government public domain): Query the catalog for dataset ids, e.g. Grain Vessel Loading Activity vh5k-mnyv and Waterborne Agricultural Trade 3rri-qd4m (port-level exports by destination country, which could show US grain flows to the Philippines).
- [port-pattern] PPA port tariff tables (wharfage, port dues, dockage, storage) as seed parameters — https://ppa.com.ph/content/charges-cargoes ; https://ppa.com.ph/content/charges-vessel ; https://ppa.com.ph/content/charges-storage (Public government information): Seed a port_charges parameter table: import bulk wharfage P36.65/MT (×0.5 at private port or anchorage), port dues $0.081/GT per call, dockage $0.039 or $0.020/GT per day, 5 free storage days then P7.50 per RT per day. Store source URL and as-of date per row.
- [port-pattern] Tariff parameter schema keyed by HS line × origin × quota bucket × date — USDA GAIN RP2026-0007 Table 8 (corn) and wheat table; RP2025-0022 (SBM); RP2025-0043 (sugar); RP2022-0060 (malt); AANZFTA PH Annex 1 (n/a (schema pattern)): Create shared/ types and a SQLite table tariff_rates(hs_code, regime[MFN|ATIGA|AANZFTA|RCEP], quota_bucket[in|out|na], rate_pct, valid_from, valid_to, source_url, confidence). Load the rows from this report. Include the corn 2029 reversion to 35/50 as a future-dated row.
- [reference-only] USD/PHP indicative forward curve (1W-2Y mids and points) — https://www.fxempire.com/currencies/usd-php/forward-rates ; https://www.investing.com/currencies/usd-php-forward-rates (Third-party website; check terms): Use for the demo only, as a manually refreshed snapshot labeled 'Indicative'. Compute the budget rate as the average of the 1M-12M mids. Replace with a licensed bank or terminal NDF feed in production; scraping may violate site terms.

## Report
# GAP FILL #4: Landed-cost parameters to Philippine discharge ports

Research date: 2026-11-08 (Sunday). This was a read-only web pass. The WebSearch budget ran out partway through, so the later items rely on direct fetches of primary sources: BSP files, USDA FAS GAIN PDFs, PPA pages, the agtransport Socrata API and the DFAT/MFAT AANZFTA schedule.

---

## 0. Corrections to the current reconciled table (fix in one pass)

| Item in reconciled table / reports | Status | Replace with | Source |
|---|---|---|---|
| FX 59.4 PHP/USD | **Stale.** This is exactly the BSP **March 2026 monthly average (59.4069)** | Spot 63.143 (BSP daily weighted average, 6 Nov 2026). Budget rate ≈ **63.65** (12-month forward-strip average, Modeled) | BSP Table 12 / pesodollar.xlsx; FXEmpire forwards 6 Nov 2026 |
| Gulf-Manila corn freight $55-65/t | **Stale** (matches 2025 levels: Gulf-Japan averaged $50.83 in 2025) | Gulf-Japan proxy **$76.00 (Oct 2026)** plus a Manila premium. Modeled $82-90/t, low confidence | agtransport ehs5-yac3 / kuwq-7w23 |
| SBM duty "assumed 1%" | **Wrong line.** 1% is soybeans HS 1201.90.00 | **0% MFN for HS 2304 until 2028** | USDA GAIN RP2025-0022 (8 Apr 2025) |
| PNW-Japan $28-31 (hedging-practice) vs $37.5-38 (others) | Both are right **for their dates**. $28-31 is the 2025 to Feb 2026 range; Sep-Oct 2026 is $37.31-38.00 | Use **$38.00 (Oct 2026)** | agtransport kuwq-7w23 |
| Port/wharfage "estimate" | Partly resolved | PPA wharfage P36.65/MT import bulk (P18.325 at private port or anchorage) | ppa.com.ph/content/charges-cargoes |

---

## 1. FX: USD/PHP spot, 2026 averages and forward points

### 1.1 Three different "rates" (do not blend them)
| Series | What it is | Latest value | Date | Source |
|---|---|---|---|---|
| **BSP daily Peso per USD (weighted average)** | BSP official daily series (in the "daily" sheet of pesodollar.xlsx) | **63.143** | 6 Nov 2026 | https://www.bsp.gov.ph/statistics/external/pesodollar.xlsx (fetched 2026-11-08) |
| BSP Reference Exchange Rate Bulletin (RERB) "reference rate" | Separate RERB figure | 62.950 (I could not open the bulletin itself) | 6 Nov 2026 | https://taxcalculator.com.ph/exchange-rates (cites BSP RERB; accessed 2026-11-08) |
| BAP/PDS closing rate | Market close on the PDS platform | 63.055 (5 Nov close: 62.97) | 6 Nov 2026 | https://tribune.net.ph/2026/11/06/psei-ends-lower-peso-slips-back-p63-per-dollar |

BSP daily series, last days (pesodollar.xlsx): 27 Oct 63.859 · 28 Oct 63.991 · **29 Oct 64.061 (series high)** · 30 Oct 63.852 · 3 Nov 63.672 · 4 Nov 63.491 · 5 Nov 63.488 · 6 Nov 63.143.

The press "record low P64.17 on 27 Oct 2026" (Manila Times, 7 Nov 2026, https://www.manilatimes.net/2026/11/07/regions/bsp-says-forex-market-stable-amid-peso-slump/2464272) is a **PDS close**. The BSP weighted-average series never printed above 64.061.

On the same day the BSP daily figure and the PDS close differ by up to about 0.5 (e.g. BSP 5 Nov 63.488 vs PDS 5 Nov close 62.97). This suggests the BSP figure for day T may reflect earlier-session trading. **Unverified.** Recommendation: use the BSP daily xlsx as the canonical "actual" series, and store the source and series type with every FX value.

### 1.2 Monthly averages and YTD (BSP Table 12, file dated 2026-10-30)
Source: https://www.bsp.gov.ph/statistics/external/Table%2012.pdf

| 2026 | Monthly avg | End of period |
|---|---|---|
| Jan | 59.1622 | 58.8880 |
| Feb | 58.2803 | 57.5540 |
| **Mar** | **59.4069** (= the stale "59.4") | 60.7400 |
| Apr | 60.2913 | 61.5060 |
| May | 61.4410 | 61.6540 |
| Jun | 61.2513 | 61.2290 |
| Jul | 61.5963 | 61.4320 |
| Aug | 61.3281 | 61.7640 |
| Sep | 62.6125 | 62.4850 |
| Oct | **63.0996** | **63.8520** |
| **2026 YTD avg (Jan-Oct)** | **60.8469** | |
| YTD % appreciation (+) / depreciation (-) | **-5.49%** | |

Comparison: the 2025 annual average was 57.5051 and the 2025 end-of-year rate was 58.805. The peso has lost about 7.4% from end-2025 to end-October 2026.

### 1.3 Forward points and outrights (indicative, NDF-derived; **units are PHP per USD, not pips**)
**FXEmpire, 21:58 UTC 6 Nov 2026, spot 63.108** (https://www.fxempire.com/currencies/usd-php/forward-rates):

| Tenor | Bid | Ask | Mid | Points |
|---|---|---|---|---|
| 1W | 63.023 | 63.209 | 63.116 | +0.008 |
| 1M | 63.088 | 63.254 | **63.171** | **+0.063** |
| 2M | 63.167 | 63.355 | 63.261 | +0.153 |
| 3M | 63.255 | 63.447 | **63.351** | **+0.243** |
| 4M | 63.341 | 63.529 | 63.435 | +0.327 |
| 5M | 63.430 | 63.632 | 63.531 | +0.423 |
| 6M | 63.503 | 63.719 | **63.611** | **+0.503** |
| 7M | 63.589 | 63.809 | 63.699 | +0.591 |
| 8M | 63.675 | 63.899 | 63.787 | +0.679 |
| 9M | 63.752 | 63.980 | 63.866 | +0.758 |
| 10M | 63.833 | 64.066 | 63.950 | +0.842 |
| 11M | 63.916 | 64.153 | 64.035 | +0.927 |
| 1Y | 63.991 | 64.231 | **64.111** | **+1.003** |
| 2Y | 64.713 | 65.349 | 65.031 | +1.923 |

Cross-check from **Investing.com, 6 Nov 2026** (https://www.investing.com/currencies/usd-php-forward-rates), points bid/ask: 1M 0.065/0.072 · 3M 0.230/0.240 · 6M 0.450/0.480 · 1Y 0.920/0.980. The two sources agree to within about 0.05 at 6M-1Y.

Derived values (Modeled):
- Implied annual carry is about 1.0/63.1 ≈ **1.6% p.a.** (PHP rates above USD).
- **12-month forward-strip average (1M-12M mids) = 63.65.** This is the suggested budget rate.
- Context: one-month implied volatility has been cited above 10% (secondary source, undated in my results). DBS raised its end-2026 forecast to 62.7 in June 2026. A UA&P economist sees 66 in 2027 (BusinessMirror, 5 Nov 2026, https://businessmirror.com.ph/2026/11/05/ofws-exporters-seen-to-gain-from-weak-peso/).

**Not found:** an official BAP/PDEx or BSP-published forward or NDF curve. BSP has a draft circular on NDF and swap transactions (https://www.bsp.gov.ph/Regulations/Issuances%20of%20Policy%20Exposure%20Drafts/Proposed-Circular-on-Non-Deliverable-Forward-and-Swap-Transactions.pdf), but it contains no quotes. A Cbonds 1Y-forward index exists (https://cbonds.fr/indexes/216153/), but its last visible point was 27 Aug 2026 (62.557).

---

## 2. Tariffs (MFN, ASEAN/ATIGA, AANZFTA) and the corn MAV

### 2.1 Table
| Commodity | AHTN | MFN 2026 | Valid to | ATIGA (ASEAN) | AANZFTA (AU/NZ) | Source / date | Confidence |
|---|---|---|---|---|---|---|---|
| Soybean meal | 2304.00 | **0%** | 2028 (EO 62) | 0% (expected) | 0% (base 3%, 0% since 2011) | USDA GAIN RP2025-0022 Oilseeds Annual, 8 Apr 2025, p. "Under EO No. 62, 2024, soybean oilcake… (HS 2304) is subject to a 0 percent tariff until 2028"; DFAT/MFAT AANZFTA Annex PH | High (MFN); Med (AANZ) |
| Soybeans (not meal) | 1201.90.00 | 1% | 2028 | n/a | n/a | RP2025-0022 | High. **This is where the "1%" came from** |
| Corn, food grade, in-quota | 1005.90.91.100 | **5%** | 31 Dec 2028 | not verified | 28% (worse than MFN, so not used) | USDA GAIN RP2026-0007 Grain & Feed Annual, 30 Mar 2026, Table 8 (source: BOC) | High |
| Corn, food grade, out-of-quota | 1005.90.91.200 | **15%** | 2028 | not verified | 40% (not used) | same | High |
| Corn, other/feed, in-quota | 1005.90.99.100 | **5%** | 2028 | not verified | | same | High |
| Corn, other/feed, out-of-quota | 1005.90.99.200 | **15%** | 2028 | not verified | | same | High |
| Corn from 1 Jan 2029 | | **reverts to 35% in-quota / 50% out-of-quota** | | | | RP2026-0007 Table 8 note (a) | High |
| Milling wheat | 1001.99.19 | **0%** | 2028 | 0% | 0% | RP2026-0007 p.25 ("Under EO No. 62 (2024)… milling wheat… 0 percent, … feed wheat… 7 percent, both through 2028") | High |
| Feed wheat | 1001.99.99 | **7%** | 2028 | not verified | **0%** (old AHTN 1001.90.99, base 1%, 0% since 2011) | RP2026-0007; AANZFTA PH schedule | High (MFN); Med (AANZ mapping to AHTN 2022) |
| Malt | 1107.10 (unroasted) / 1107.20 (roasted) | **1%** | (EO 62 is said to leave agricultural rates unchanged except rice) | **0%** | **0%** (base 20%/3%, 0% from 2019/2020) | USDA GAIN RP2022-0060 Brewing Ingredients brief, 2 Nov 2022 (table: Barley 1003 7%, **Malt 1107 1%**, Hops 1210 1%, Yeast 2102.20 3%, Beer 2203 15%; ASEAN/ASEAN-FTA 0%); 2019 brief same | Medium (the source predates EO 62; Annex A not retrieved) |
| Sugar (raw/refined), in-quota | 1701.xx | **50%** | unchanged since 2016 | **5%** (EO 892) | **Excluded ("U")** | USDA GAIN RP2025-0043 Sugar Semi-annual, 26 Nov 2025; AANZFTA PH schedule | High (MFN/ASEAN). One 2021 article claims ASEAN is 0%, which conflicts with USDA; I used USDA |
| Sugar, out-of-quota | 1701.xx | **65%** | | | | same | High |
| Sugar: SRA clearance fee | | **PhP3 per LKG** (50-kg bag), about **PhP60/t** | from 2 Jan 2025 (SO6) | | | RP2025-0043 | High |

Note that the table in the 2022 brief misaligns by one row when extracted as text. The pairing above uses descriptions and codes in their listed order, and it is consistent with the 2019 brief line "1107 · Malt · 1% · 0%".

URLs:
- RP2026-0007: https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf
- RP2025-0022: https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Oilseeds+and+Products+Annual_Manila_Philippines_RP2025-0022.pdf
- RP2025-0043: https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Sugar+Semi-annual_Manila_Philippines_RP2025-0043.pdf
- RP2022-0060: https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Brewing+Ingredients+and+Beer+Market+Brief_Manila_Philippines_RP2022-0060.pdf
- AANZFTA Annex 1, Philippines: https://www.mfat.govt.nz/assets/Trade-agreements/AANZFTA/AANZFTA_Annex-5_Philippines-Goods-Schedule.pdf
- EO 62 (2024) body, without Annex A: https://lawphil.net/executive/execord/eo2024/eo_62_2024.html. Effective 30 days after publication. Annex A rates are "subject to periodic review". No operative expiry; the 2028 horizon comes from the recitals and USDA.

**Design implication:** duty must be a function of **(HS line, origin, in-quota or out-of-quota allocation, date)**, not a single number per commodity. Australian feed wheat pays 0% while US or Black Sea feed wheat pays 7%, worth roughly $17-18/t at a $250/t CIF price. Sugar duty also depends on SRA import-program allocation and origin.

### 2.2 Corn MAV and EO 129
- The baseline MAV for corn is **216,940 MT** (USDA RP2026-0007). The press rounds it to **220,000 MT**.
- **EO 129**, signed **26 Oct 2026** and published about 27 Oct, raises the MAV to **500,000 MT "for 2026"**, adding 280,000 MT at the 5% in-quota rate.
- The DA calls it a "calibrated contingency measure", "temporary" and "time-bound". The cited reason is a projected 1.422 Mt yellow-corn deficit for March-December 2026. Imports are limited to the lean season.
- The MAV Management Committee must issue guidelines within 30 days of effectivity, i.e. about **late November 2026**. These had not been published as of 8 Nov.
- **No 2027 extension was found.** For 2027 planning, assume the MAV reverts to 216,940 t unless a new EO is issued.
- The legal basis is RA 8178: presidential MAV adjustments are deemed approved if Congress takes no action within 15 days.
- Sources: PNA, 27 Oct 2026, https://www.pna.gov.ph/article/pbbm-raises-corn-import-quota-to-500k-mt-amid-projected-supply-deficit; BusinessWorld, 28 Oct 2026, https://bworldonline.com/economy/2026/10/28/789987/corn-mav-expansion-designed-to-ensure-feed-makers-have-access-to-raw-materials-da-says/; Inquirer, https://newsinfo.inquirer.net/2331013/marcos-raises-corn-import-quota-to-500000-mt (403 on fetch; content from the search summary).
- Practical point: in-quota allocation goes through MAV certificates. Whether SMC/B-MEG holds an allocation determines whether its marginal corn pays 5% or 15%. This is a 10-point swing, about $25-30/t.

---

## 3. VAT on imported SBM, corn, feed wheat, malt and refined sugar

**Base (NIRC s.107(A), as amended):** VAT = **12%** × (value used by BOC for duty, i.e. CIF in PHP, + customs duties + excise, if any + "other charges" before release). Where duty is specific, the base is landed cost plus excise. Text: https://lawphil.net/statutes/repacts/ra2017/ra_10963_2017.html (TRAIN, s.107 amended). Earlier text: https://lawphil.net/statutes/repacts/ra1997/ra_8424_1997.html

**Exemptions (s.109(1), as amended by RA 9337/10963):**
- (A) "Sale or importation of agricultural and marine food products in their original state…". "Polished and/or husked rice, **corn grits, raw cane sugar** and molasses, ordinary salt and copra shall be considered in their original state."
- (B) "Sale or importation of fertilizers; seeds…; fish, prawn, **livestock and poultry feeds, including ingredients**, whether locally produced or imported, used in the manufacture of finished feeds", except specialty feeds.
- **RMC 55-2014:** an ingredient that "may also be used for the production of food for human consumption" is VAT-able unless the importer shows it is unfit for human consumption, as certified by FDA. Source: https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/10/78657 (403 on fetch; content from the search summary); https://taxacctgcenter.ph/vat-exemption-livestock-poultry-feeds-philippines/
- **RMC 112-2021 (10 Nov 2021):** an ATRIG (Authority to Release Imported Goods) **is still required for "feed and feed ingredients"**, even when they are exempt. Source: https://www.grantthornton.com.ph/insights/articles-and-updates1/tax-notes/clarifying-the-list-of-imported-articles-that-no-longer-require-atrig-from-the-bir-prior-to-release-from-boc/

| Commodity | Likely treatment (my reading, not a ruling) | Basis | Confidence |
|---|---|---|---|
| Yellow corn (grain) | **Exempt** | s.109(1)(A) original state; also (B) when used as a feed ingredient | Medium |
| Feed wheat | **Exempt** | s.109(1)(A) original state; (B) feed ingredient. RMC 55-2014 creates an FDA-certificate risk only if exemption is claimed under (B) | Medium |
| Milling wheat | Exempt | (A) original state | Medium |
| SBM | **Exempt but contested** | (B) feed ingredient. An undated BIR ruling (digest) holds SBM import exempt "pursuant to Section 109(1)(B)". RMC 55-2014 may require FDA certification because soy meal can be food-grade | Medium-low. **Escalate to SMC tax** |
| Malt (1107) | **12% VAT** | Processed (germinated and kilned). Not original state and not a feed | Medium |
| Refined sugar | **12% VAT** | s.109(1)(A) names only *raw* cane sugar as original state | Medium-high |
| Raw sugar | Exempt | (A) | Medium-high |

**Blind spot to model:** for a VAT-registered importer making VAT-able sales (beer, processed meats), import VAT on malt or refined sugar is **creditable input VAT**. It is then a working-capital and cash-timing item, not a cost. For a VAT-exempt output (finished feeds sold by B-MEG are exempt under (B)), input VAT is **not creditable** and becomes a real cost. The waterfall should carry VAT as its own line with a per-business-unit `creditable: boolean` flag.

---

## 4. Ocean freight

### 4.1 agtransport kuwq-7w23 (and its parent dataset ehs5-yac3)
- Dataset: "Comparing Vessel Rate Spreads to Exports by Port Region", source O'Neil Commodity Consulting, published on agtransport.usda.gov.
- Units: $/metric ton. Updated monthly; **rowsUpdatedAt 2026-11-05 17:16 UTC**.
- Endpoints: https://agtransport.usda.gov/resource/kuwq-7w23.json?$order=yearmonth%20DESC&$limit=24 and https://agtransport.usda.gov/resource/ehs5-yac3.json?$order=:id%20DESC
- Fields: yearmonth, gulf_to_japan, pnw_to_japan, gulf_pnw_spread, plus inspections shares.

| Month | Gulf-Japan | PNW-Japan | Spread |
|---|---|---|---|
| 2026-10 | **76.00** | **38.00** | 38.00 |
| 2026-09 | 76.38 | 37.31 | 39.07 |
| 2026-08 | 72.94 | 36.75 | 36.19 |
| 2026-07 | 68.95 | 35.95 | 33.00 |
| 2026-06 | 71.19 | 36.75 | 34.44 |
| 2026-05 | 70.81 | 37.00 | 33.81 |
| 2026-04 | 65.80 | 35.00 | 30.80 |
| 2026-03 | 60.44 | 33.75 | 26.69 |
| 2026-02 | 54.19 | 30.50 | 23.69 |
| 2026-01 | 50.15 | 27.80 | 22.35 |
| 2025-12 | 55.75 | 29.08 | 26.67 |
| 2025-11 | 56.50 | 29.15 | 27.35 |
| 2025-10 | 56.80 | 29.65 | 27.15 |
| 2025-09 | 57.13 | 29.63 | 27.50 |
| 2025-08 | 54.19 | 28.81 | 25.38 |
| 2025-07 | 51.75 | 28.80 | 22.95 |
| 2025-06 | 46.88 | 27.00 | 19.88 |
| 2025-01 | 45.55 | 26.15 | 19.40 |
| 2024-11 | 49.50 | 29.25 | 20.25 |

Averages computed from the series: **2025 Gulf $50.83, PNW $28.10. 2026 Jan-Oct Gulf $66.69, PNW $34.88.**

**Why hedging-practice says PNW-Japan $28-31 when the others say $37.5-38.** Every PNW-Japan monthly value from Jul 2025 to Feb 2026 falls between $28.80 and $30.50, and the 2025 average is $28.10. Values reached $37.31 in Sep 2026 and $38.00 in Oct 2026. hedging-practice used **9 to 12-month-old data**, probably training-memory or a late-2025 GTR. The others used the September/October 2026 prints. The same staleness explains the reconciled Gulf-Manila $55-65: it matches the 2025 Gulf-Japan level ($46-57), not the current $76.

Freight drivers (documented):
- Bunker **VLSFO $893.50/t, MGO $1,490.50/t on 4 Nov 2026**; IFO380 $822.50 on 20 Oct 2026. Source: Ship & Bunker 20-port series via https://agtransport.usda.gov/resource/4v3x-mj86.json (updated 2026-11-05).
- **BDI 2,805 on 6 Nov 2026** (Hellenic Shipping News, https://www.hellenicshippingnews.com/baltic-dry-index-climbs-to-2805-up-65-points/).
- Q3 2026 Panamax grain tonne-miles were weak while Supramax was stronger, on Argentine flows (IFCHOR GALBRAITHS via HSN, 4 Nov 2026).

### 4.2 Philippine routes: what exists publicly
- **No public Supramax/Panamax assessment to Manila, Batangas or Subic was found.** The Baltic Exchange page returned a challenge page. The USDA AMS GTR PDF and page returned 403. I could not reach IGC freight pages (404). The US Wheat price report page shows no freight table.
- **Brazil to China (Shanghai), soybeans, USDA dataset j6ns-hzra.** Latest quarter is **2025Q3**: Santos $39.00, Paranaguá $40.50, Rio Grande $39.50, Santarém $41.95, São Luís $42.40, Barcarena $42.75/t. This is **stale**; the dataset was last updated 2026-01-29. At that time Gulf-Japan was about $52-57.

### 4.3 Calibrated Japan-to-Philippines differential (MODELED, low confidence; show a "Modeled" chip)
Reasoning (no source found; approximate standard sea distances):
- US Gulf (SW Pass) to Yokohama via Panama is about 9,100 nm; to Manila or Batangas via Panama about 10,500-10,700 nm (+15-17%).
- PNW (Columbia River) to Yokohama is about 4,300 nm; to Manila about 5,900-6,000 nm (+35-40%).
- Philippine receivers take **smaller parcels** (Supramax 40-55 kt, or Panamax split across two ports), discharge more slowly and often use multi-port rotations. That adds a further premium.
- So **Manila should be priced at a premium to the Japan proxy, never a discount.**

| Route (to Manila / Batangas / Subic) | Proxy | Modeled $/t (Oct-Nov 2026 market) | Confidence |
|---|---|---|---|
| US Gulf, Panamax 55-60 kt | Gulf-Japan $76 × about 1.08-1.12 + $2-5 small-lot | **$82-90** | Low |
| PNW, Panamax/Supramax | PNW-Japan $38 × about 1.25-1.35 + $2-4 | **$48-55** | Low |
| Brazil (Santos/Paranaguá), Panamax | Brazil-Shanghai 2025Q3 $39-42 scaled by Gulf-Japan (76/54 ≈ 1.4) | **$55-65** | Low |
| Argentina (Up-River), Supramax/Panamax part-cargo + top-off | Brazil + $3-8 (draft limits, longer haul) | **$60-72** | Low |
| Australia (Kwinana / Port Adelaide / East Coast), Handy/Supramax | Short haul (about 3,000-3,800 nm) | **$22-32** | Low |

Recommendation: build freight as `japan_proxy(route_origin, month) × distance_factor + small_parcel_premium + bunker_adjustment`, with every coefficient user-editable. Calibrate it against SMC's actual fixtures in the first 30 days.

---

## 5. Port charges, discharge rates and demurrage

### 5.1 PPA port tariff (government ports; also the basis for private ports)
Source pages: https://ppa.com.ph/content/charges-cargoes · /charges-vessel · /charges-storage · /exemption-port-charges (fetched 2026-11-08). **The pages state no effective date or administrative order**; the only date shown is "Jan. 01 2009", and it sits under the domestic tables.

| Charge | Rate | Notes |
|---|---|---|
| **Wharfage, foreign import, "Cargoes in Sack/Bags/Bulk…"** | **P36.65 per MT** | Grain falls here |
| Wharfage at anchor (no government wharf) or at an **officially registered private port** | **one-half, i.e. P18.325 per MT** | Likely the relevant rate for SMC/B-MEG/feed-miller private jetties and lighterage. Needs confirmation per site |
| Wharfage, foreign transhipment bulk | US$0.833/MT | |
| Port dues, foreign vessel | **US$0.081/GT per call** | Applies at private and government ports |
| Dockage, government berth | US$0.039/GT per day | |
| Dockage, PPA-registered private port or anchorage | US$0.020/GT per day | |
| Storage, imported cargo | **5 free calendar days (120 h)**, then **P7.50 per revenue ton per day** | The PPA Board may escalate charges for congested ports |
| Exemptions | BOI-registered firms' cargo is exempt from port charges "until otherwise revoked"; special laws | Check SMC units' BOI registrations; this could zero out wharfage |

Worked example (Modeled): a 30,000 t Supramax (about 25,000 GT) discharging over 8 days at a private port. Port dues are $2,025; dockage is 25,000 × 0.020 × 8 = $4,000; total ≈ $0.20/t. Wharfage adds P18.33/t ($0.29/t). **Port charges are small (under $1/t). Stevedoring, discharge speed and demurrage dominate.**

### 5.2 Arrastre and stevedoring (cargo handling): NOT extracted
- PPA links: Tier 1/2/3 PTMRF cargo-handling zips (e.g. https://ppa.com.ph/sites/default/files/ppa_document/Tier1_01162024_091024_T1.zip); Luzon non-PTMRF cluster (https://ppa.com.ph/sites/default/files/ppa_document/Luzon_Cluster_as_of_06102025_rv051426.zip).
- PPA MC 008-2024 (revised cargo-handling tariffs at Manila South Harbor and MICT, 8 Jul 2024) and MC 007-2024 (16% adjustment for ICTSI and ATI, 27 Jun 2024) are **scanned images**. They need OCR, which I could not do in read-only mode. The saved copies are listed in Gaps.
- ATI (Manila South Harbor and Batangas) returned 403. The SBMA (Subic) site has an expired TLS certificate.
- Estimate for a parameter default (**low confidence**): grain discharge via grabs and hoppers at a private or terminal berth is about **PHP 150-350/t all-in** (stevedoring plus arrastre plus bagging if any). Leave it as a required user input and show an explicit empty state until SMC provides actuals.

### 5.3 Discharge rates and demurrage: NOT found in public sources
Industry-practice estimates for charter-party defaults, all low confidence and to be marked Modeled or Required input:
- **Discharge rate:** 2,500-5,000 t per weather working day SHINC for geared Supramax at Batangas/Subic/Manila private berths. Panamax at anchorage with floating cranes or lighterage: 3,000-6,000 t/day.
- **Demurrage:** tracks time-charter levels. With BDI at 2,805 (6 Nov 2026), Supramax/Panamax demurrage of **$15,000-22,000/day** is plausible, with despatch at half demurrage. Example: 5 extra days on a 50 kt cargo costs about $2/t.
- **Recommendation:** the platform should not invent these values. Model `laytime_days = qty / discharge_rate + turn_time`, `demurrage = max(0, actual - laytime) × rate`, take the inputs per contract, and track realized versus assumed values as a KPI.

---

## 6. Suggested landed-cost waterfall (PHP/t), structure only

1. FOB (futures + basis) in USD
2. + Ocean freight (route proxy × factor; Modeled chip)
3. + Insurance (about 0.1-0.2% of CIF; estimate)
4. = CIF USD → × FX (spot / locked forward / budget 63.65)
5. + Customs duty = CIF_PHP × rate(HS, origin, quota bucket, date)
6. + SRA clearance fee (sugar only, PhP60/t)
7. + PPA wharfage (P36.65 or P18.325) + port dues/dockage (USD/GT, converted)
8. + Arrastre/stevedoring (input) + storage beyond 5 free days (P7.50 per RT per day)
9. + Demurrage expectation (input-driven)
10. + Brokerage, BOC and BPI/SPS fees (input; small)
11. + Import VAT 12% × (CIF_PHP + duty + other charges), shown separately as creditable or non-creditable
12. = Landed cost ex-port, then + inland trucking to plant (input)

## Sources
- BSP Table 12: Philippine Peso per US Dollar Exchange Rate (monthly avg and EOP 2022-2026) — https://www.bsp.gov.ph/statistics/external/Table%2012.pdf (2026-10-30)
- BSP daily Peso per US Dollar rate workbook (annual/monthly/daily sheets) — https://www.bsp.gov.ph/statistics/external/pesodollar.xlsx (2026-11-06)
- taxcalculator.com.ph BSP exchange rates (weighted avg 63.1430; RERB 62.95) — https://taxcalculator.com.ph/exchange-rates (2026-11-06)
- Tribune: PSEI ends lower, peso slips back P63 per dollar — https://tribune.net.ph/2026/11/06/psei-ends-lower-peso-slips-back-p63-per-dollar (2026-11-06)
- Manila Times: BSP says forex market stable amid peso slump (record P64.17 on Oct 27) — https://www.manilatimes.net/2026/11/07/regions/bsp-says-forex-market-stable-amid-peso-slump/2464272 (2026-11-07)
- FXEmpire USD/PHP forward rates — https://www.fxempire.com/currencies/usd-php/forward-rates (2026-11-06)
- Investing.com USD PHP forward rates — https://www.investing.com/currencies/usd-php-forward-rates (2026-11-06)
- BusinessMirror: OFWs, exporters seen to gain from weak peso (P66 view, NDF mention) — https://businessmirror.com.ph/2026/11/05/ofws-exporters-seen-to-gain-from-weak-peso/ (2026-11-05)
- USDA FAS GAIN RP2026-0007 Philippines Grain and Feed Annual — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf (2026-03-30)
- USDA FAS GAIN RP2025-0022 Philippines Oilseeds and Products Annual — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Oilseeds+and+Products+Annual_Manila_Philippines_RP2025-0022.pdf (2025-04-08)
- USDA FAS GAIN RP2025-0043 Philippines Sugar Semi-annual — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Sugar+Semi-annual_Manila_Philippines_RP2025-0043.pdf (2025-11-26)
- USDA FAS GAIN RP2022-0060 Brewing Ingredients and Beer Market Brief (malt tariff) — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Brewing+Ingredients+and+Beer+Market+Brief_Manila_Philippines_RP2022-0060.pdf (2022-11-02)
- Executive Order No. 62 (2024), LawPhil — https://lawphil.net/executive/execord/eo2024/eo_62_2024.html (2024-06-20)
- USDA FAS: Philippines issued EO 62 modifying import duty rates — https://www.fas.usda.gov/data/philippines-philippines-issued-eo-62-modifying-import-duty-rates (2024)
- AANZFTA Annex 1 Schedule of Tariff Commitments, Philippines (MFAT) — https://www.mfat.govt.nz/assets/Trade-agreements/AANZFTA/AANZFTA_Annex-5_Philippines-Goods-Schedule.pdf (2009)
- DFAT AANZFTA fact sheets (sugar excluded from PH commitments) — https://www.dfat.gov.au/sites/default/files/fact_sheets.pdf
- PNA: PBBM raises corn import quota to 500K MT amid projected supply deficit (EO 129) — https://www.pna.gov.ph/article/pbbm-raises-corn-import-quota-to-500k-mt-amid-projected-supply-deficit (2026-10-27)
- BusinessWorld: Corn MAV expansion designed to ensure feed makers have access to raw materials — https://bworldonline.com/economy/2026/10/28/789987/corn-mav-expansion-designed-to-ensure-feed-makers-have-access-to-raw-materials-da-says/ (2026-10-28)
- Inquirer: Marcos raises corn import quota to 500,000 MT — https://newsinfo.inquirer.net/2331013/marcos-raises-corn-import-quota-to-500000-mt (2026-10-27)
- Tariff Commission Tariff Finder (MFN, ATIGA, AANZFTA, RCEP schedules) — https://finder.tariffcommission.gov.ph/
- RA 10963 (TRAIN), s.107 VAT on importation — https://lawphil.net/statutes/repacts/ra2017/ra_10963_2017.html (2017-12-19)
- RA 8424 NIRC (s.107, s.109 text) — https://lawphil.net/statutes/repacts/ra1997/ra_8424_1997.html (1997)
- BIR RMC 55-2014 (feeds/ingredients VAT exemption; FDA certification) — https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/10/78657 (2014)
- Tax and Accounting Center: VAT exemption of livestock and poultry feeds — https://taxacctgcenter.ph/vat-exemption-livestock-poultry-feeds-philippines/
- Grant Thornton PH: RMC 112-2021 ATRIG list (feed ingredients still require ATRIG) — https://www.grantthornton.com.ph/insights/articles-and-updates1/tax-notes/clarifying-the-list-of-imported-articles-that-no-longer-require-atrig-from-the-bir-prior-to-release-from-boc/ (2021-11-10)
- BIR Law and Legislative Rulings Digest (SBM import exempt under s.109(1)(B)) — https://weeklytaxupdates.getresponsesite.com/bir-law-legislative-rulings-digest
- USDA agtransport kuwq-7w23 Comparing Vessel Rate Spreads to Exports by Port Region — https://agtransport.usda.gov/resource/kuwq-7w23.json?$order=yearmonth%20DESC&$limit=24 (2026-11-05)
- USDA agtransport ehs5-yac3 Vessel Rates (Gulf/PNW to Japan) — https://agtransport.usda.gov/resource/ehs5-yac3.json (2026-11-05)
- USDA agtransport j6ns-hzra Quarterly ocean freight Brazil to China/Germany — https://agtransport.usda.gov/resource/j6ns-hzra.json (2026-01-29)
- USDA agtransport 4v3x-mj86 Daily Bunker Fuel Prices (Ship & Bunker) — https://agtransport.usda.gov/resource/4v3x-mj86.json (2026-11-05)
- Hellenic Shipping News: Baltic Dry Index climbs to 2805 — https://www.hellenicshippingnews.com/baltic-dry-index-climbs-to-2805-up-65-points/ (2026-11-06)
- Hellenic Shipping News: Panamax vessels lose out in Q3 as shifting grain trade boosts smaller bulk carriers — https://www.hellenicshippingnews.com/panamax-vessels-lose-out-in-q3-as-shifting-grain-trade-boosts-smaller-bulk-carriers/ (2026-11-04)
- PPA Port Tariff: Charges on Cargoes (wharfage) — https://ppa.com.ph/content/charges-cargoes
- PPA Port Tariff: Charges on Vessels (port dues, dockage) — https://ppa.com.ph/content/charges-vessel
- PPA Port Tariff: Charges on Storage — https://ppa.com.ph/content/charges-storage
- PPA Exemption from port charges — https://ppa.com.ph/content/exemption-port-charges
- PPA MC 008-2024 revised cargo handling tariffs Manila South Harbor/MICT (scanned) — https://ppa.com.ph/sites/default/files/ebulletin/H000_MC_008_2024_07082024_1.pdf (2024-07-08)
- PPA MC 007-2024 16% cargo handling tariff adjustment ICTSI/ATI (scanned) — https://ppa.com.ph/sites/default/files/ebulletin/PPA_MC_007_2024_06272024.pdf (2024-06-27)
