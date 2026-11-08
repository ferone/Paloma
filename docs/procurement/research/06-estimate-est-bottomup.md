# estimate:est-bottomup

## Method
BOTTOM-UP, labelled 'Modeled' (an estimate for the CFO demo, not SMC disclosure). For each business unit: (1) take a disclosed physical anchor (brewery capacity x utilisation; Ginebra cases; ANH feed revenue plus broiler slaughter numbers; flour mill tpd plus the BOI base flour volume); (2) multiply by technical coefficients (FCR, feed inclusion, flour extraction, ABV, molasses-to-ethanol yield); (3) calibrate against hard national ceilings from UN Comtrade/WITS 2023-24 import tonnage (malt, hops, SBM, corn, ethanol, SMP) and USDA FAS GAIN Manila supply/use balances. National ceilings x an assumed SMC share give an independent second estimate; where the two differ, the central value sits between them. Prices: one convention, 2024 CIF unit values from WITS (import value / import kg) wherever available. Where no unit value exists (wheat, sugar, palm, rice, molasses), the price is an explicit estimate and is flagged. FX is assumed at about PHP 58/USD (not verified for Nov 2026). Scope: SMC Philippine operations only. SMBIL's offshore breweries (4.6M hL capacity in HK, China, Vietnam, Thailand, Indonesia) buy locally and are excluded. Petron is excluded. Final check: the commodity sum is compared with SMFB's disclosed total materials use of 5,985,417 t (2024).

## Table
### Yellow corn (feed + brewing grits)
- annual: 940,000 (Modeled) (low 600,000, high 1,350,000)
- price: 275 (2024 PH import CIF unit value, WITS HS100590: $527.7M / 1.922 Mt); spend: ~259 (range 165-370) USD m
- origins: Domestic yellow corn (Cagayan Valley, Isabela, Mindanao) plus imports from Myanmar 29.5%, Argentina 23.9%, Brazil 15.1%, Vietnam 13.1%, Pakistan 7.9% (PH 2024 import mix, WITS). Named SMFB suppliers: Bunge, LDC, Agrocorp, Viterra.
- confidence: low
- derivation: STEP A: total SMF feed volume. (A1) External commercial feed: ANH revenue P41,445M in 2024 (SMFB 17-A FY2024, Apr 15 2025). The 17-A states that feed supplied to the Protein business is NOT included in ANH revenue or volume. Divided by an assumed P30,000-34,000/t average ex-mill realisation (assumption, not verified), that gives 1.22-1.38 Mt; plus about 5% for 2025 ('stronger feeds performance', SMC FY2025 press coverage), so about 1.36 Mt central. (A2) Internal broiler and breeder feed: about 350M broilers slaughtered (WATTPoultry survey of SMFB's 2022 annual report, WATTAgNet 2023), grown to an assumed 370M; x 1.75 kg liveweight x FCR 1.65 x 1.08 breeder overhead (all assumptions) = about 1.15 Mt (range 0.91-1.46). Internal hog feed is taken as about 0, because SMFB booked a P784M impairment for discontinued hog farm operations (17-A FY2024). Total feed is about 2.5 Mt from A1+A2. Secondary cross-check: 3.15 Mt feed from 41 mills in 2020 (Feed Strategy). Central blend 2.6 Mt (range 2.1-3.2). STEP B: grain share of 58% (range 55-62%) is an inclusion ASSUMPTION; no source was fetched. That gives 1.51 Mt corn + feed wheat. STEP C: corn/wheat split of 60/40 is an assumption calibrated to the national feed balance (USDA GAIN Manila RP2026-0007, Mar 2026: feed and residual corn 5.75 Mt in MY24/25 and 5.80 Mt forecast for MY26/27; feed wheat 2.9 Mt in MY24/25 and 3.15 Mt in MY26/27, which is about 65:35). The split is tilted toward wheat because an integrator imports more wheat. GAIN notes that in MY26/27 feed wheat is less competitive than corn (+$6-20/t in Sep-Dec 2025), which favours corn. Result: 1.51 x 0.60 = 0.91 Mt feed corn, plus about 30 kt brewing corn grits (about 30% of an assumed 97 kt beer adjunct total; see the adjunct row) = 0.94 Mt. Cassava substitution under the SMF cassava programme would lower this.

### Feed wheat
- annual: 600,000 (Modeled) (low 300,000, high 900,000)
- price: ~285 (ESTIMATE: corn UV $275 + $6-20/t premium, GAIN Mar 2026; the WITS wheat query failed); spend: ~171 (range 85-260) USD m
- origins: Australia, Black Sea/Russia, Canada, US, Argentina (typical PH feed-wheat origins; per-origin split not verified). Suppliers per SMFB Annex E: Bunge, LDC, Agrocorp, Viterra, ADM, CHS.
- confidence: low
- derivation: Same feed engine as the corn row: 2.6 Mt feed x 58% grain x 40% wheat share = 0.60 Mt. The range covers wheat shares of 25-50% and the feed-volume range 2.1-3.2 Mt. Corn and feed wheat are substitutes (least-cost formulation; GAIN says enzymes allow real-time swaps), so the combined corn + feed wheat volume (about 1.5 Mt, range 1.16-1.98 Mt) is more certain than either line alone. SMC buys wheat and SBM derivatives for the group: 'The Group uses commodity futures, swaps and options to manage... soybean meal and wheat' (SMFB 17-A FY2024 p.94). No options were outstanding at 31 Dec 2024 (p.101). SMC's share of national feed wheat (2.9-3.15 Mt) is about 19%.

### Soybean meal
- annual: 560,000 (Modeled) (low 420,000, high 750,000)
- price: 504 (2024 PH import CIF unit value, WITS HS230400: $1.589B / 3.154 Mt). 2025-26 spot is lower, about $400-450 (estimate, not verified).; spend: ~282 at the 2024 unit value (about 240 at $430; range 210-380) USD m
- origins: USA 83% of volume (2.617 Mt), Argentina 15% (0.465 Mt), Brazil 1.4% (PH 2024, WITS). The Philippines has been the #1 market for US SBM for 9 years running (USSEC/USDA).
- confidence: medium
- derivation: Method 1, national ratio: PH SBM imports 3.154 Mt (2024, WITS) divided by national feed grain of 8.65 Mt (feed corn 5.75 + feed wheat 2.90, GAIN MY24/25) = 0.365 t SBM per t of feed grain. Applied to SMF grain of 1.51 Mt: 0.55 Mt. Method 2, inclusion: an assumed 20-24% SBM across the broiler, layer, hog and aqua mix x 2.6 Mt feed = 0.52-0.62 Mt. Central 0.56 Mt, about 17-18% of national imports. National imports are forecast at 3.25-3.35 Mt for MY25/26-26/27 (BusinessWorld Apr 2026; one outlier forecast of 3.85 Mt, GMA). SBM is named with wheat as a hedged commodity in the 17-A.

### Milling wheat (San Miguel Mills, Mabini + Tabangao, Batangas)
- annual: 780,000 (Modeled) (low 620,000, high 950,000)
- price: ~300 CFR Manila (ESTIMATE, US HRW/DNS/SW + Australian APW blend; WITS HS1001 query failed); spend: ~234 (range 180-300) USD m
- origins: USA (HRW, DNS, SW for pan de sal and noodles), Australia, Canada. ADM is a listed wheat supplier (Annex E).
- confidence: medium
- derivation: Anchor: BOI ITH base figure amended (Aug 7 2020) to a sales volume of 388,447 t of flour, which is the pre-expansion baseline (SMFB 17-A FY2024 p.105). At an assumed 75-78% extraction that is about 500-518 kt of wheat. Cross-check: 1,660 tpd capacity in 2014 (Inquirer/Philstar Jul 2014) x 330 days x about 0.9 = about 493 kt. This matches, so the 1,660 tpd figure is probably on a wheat basis (inference). Expansion: +1,200 tpd (just-food Jan 5 2017; Mabini mill, commercial operation started Dec 2019 per the BOI ITH start date). The basis, wheat or flour, is not stated. Total about 2,860 tpd x 330 days x 75-90% utilisation = 0.71-0.85 Mt wheat, central 0.78 Mt. The low end allows for share loss to URC's new 3,500 tpd Sariaya mill (Dec 2024). Share of national milling (FSI) wheat of 3.6 Mt MY24/25 and 3.9 Mt forecast MY26/27 (GAIN) is about 20%. Bran and pollard (about 22-25% of wheat, about 180 kt) can go to SMF feed mills (internal hedge).

### Barley malt (brewing, SMB Philippines)
- annual: 98,000 (Modeled) (low 85,000, high 113,000)
- price: 644 (2023-24 average PH import CIF unit value, HS110710: $139.5M / 216.8 kt; 2024 alone $623/t); spend: ~63 (range 53-75) USD m
- origins: Australia (57 kt in 2024, 76 kt in 2023), China (26 kt in 2024), France (19-21 kt), Belgium, Denmark (WITS). Named SMB suppliers: Boortmalt Asia Pacific, COFCO Malt (Dalian), GDH Supertime Guangzhou, Malteurop. The Lucanin/Bataan bulk malt terminal was built in 2024.
- confidence: medium
- derivation: Hard ceiling: national malt imports of 112.94 kt (2023) and 103.85 kt (2024) (WITS/Comtrade HS110710). There are no Philippine maltings (assumption). 2024 is distorted by a 'bulk purchase of malt towards the end of 2024' (SMB 2025 information statement), so the 2023-24 average of 108.4 kt is used. SMB's share is an ASSUMPTION of 85-95% (central 90%; competitors are Asia Brewery/AB InBev partner brands and craft), giving 98 kt. Bottom-up check: domestic beer output = 23M hL capacity x about 70% utilisation in 2024 = about 16.1M hL (SMFB 17-A FY2024 p.8). The implied 6.1 kg malt/hL is far below the about 15-17 kg/hL of an all-malt lager; that norm is an engineering rule of thumb I could not source. The gap points to a high-adjunct grist, consistent with the Beer & NAB supplier list that names corn grits, tapioca, rice, sugar and starch suppliers. Volume cross-check: 232.2M consolidated beer cases in 2023, including international (SMB management report, May 28 2024). At an UNVERIFIED 7.68 L/case (24 x 320 mL) that is about 17.8M hL consolidated, or about 15M hL domestic after excluding SMBIL.

### Brewing adjuncts total (memo: corn grits, tapioca/starch, rice, sugar/syrup)
- annual: 97,000 (Modeled) (low 80,000, high 113,000)
- price: ~450-600 blended (estimate); spend: ~50 (memo only; the corn, rice and sugar parts are already counted in their own rows; tapioca/starch about 29 kt is extra) USD m
- origins: Domestic: Cagayan Corn Products, Limketkai, Southern Mindanao Commodities, Ricor Mills. Thailand/Indonesia/China: Eiamheng Tapioca, PT Sahabat Sentra Asia, PT Sinar Unigrain (SMFB 17-A Annex E).
- confidence: low
- derivation: 16.1M hL x an assumed 5-7 kg adjunct extract-equivalent per hL. That fills the gap between the implied 6.1 kg/hL malt and an assumed total grist of about 11-13 kg/hL for a mix of Pale Pilsen, Light and Red Horse (strong). The split is an assumption: corn grits 30%, tapioca/starch 30%, rice 15%, sugar/syrup 25%.

### Hops (pellets + extract)
- annual: 355 (320 pellets + 34 extract) (Modeled) (low 300, high 390)
- price: 8,490 pellets (2024 UV: $3.0M / 353 t); about 21,700 extract ($0.817M / 37.7 t); spend: ~3.4 (range 3.0-3.8) USD m
- origins: Germany 80% (283 t), USA 19% (pellets); extract from the USA (95%) (WITS 2024). No hop-cone imports in 2023.
- confidence: medium
- derivation: National 2024 imports: HS121020 353.2 t + HS130213 37.7 t (WITS). SMB share assumed at 85-95% (central 90%), giving about 320 t pellets + 34 t extract. Implied about 20 g pellets/hL on 16.1M hL, plausible for low-IBU mass lagers. Too small to hedge; it is a contract and supplier-concentration (Germany) risk.

### Sugar (domestic raw/refined; beer adjunct, spirits, dairy/ice cream, meats, NAB)
- annual: 55,000 (Modeled) (low 35,000, high 85,000)
- price: ~1,100 blended (raw millsite P2,205-2,400/50 kg = P44-48/kg, about $760-830/t, SRA via Manila Bulletin Jul 24 2026 and context.ph Oct 8 2026; refined wholesale about P74/kg, about $1,280/t, year of that quote unclear); spend: ~60 (range 35-100) USD m
- origins: Domestic sugar is protected by SRA import orders (Wilmar Sugar, Hawaiian-Philippine Co., BISCOM in Annex E, Spirits segment). World ICE No.11 is only an imperfect proxy because domestic prices are policy-driven. SRA reserved all 2026-27 output for domestic use (context.ph Oct 2026).
- confidence: low
- derivation: Beer: about 25% of the 97 kt adjunct total = about 24 kt (assumption). Spirits sweeteners and flavourings (GSMI flavoured gins, Vino Kulafu): an assumed 10-25 kt. Magnolia ice cream, spreads and dairy, Purefoods processed meats, and NAB (5.9M cases in 2023, SMB report): an assumed 10-25 kt. San Mig Coffee mixes are imported finished from the JDE JV, so their sugar is not bought directly. Every coefficient here is an assumption; no SMC sugar disclosure was found.

### Molasses / ethanol (Ginebra San Miguel spirits)
- annual: Molasses about 285,000 t (domestic, distilled at DBI Bago) PLUS imported fine alcohol about 70 million LITRES (about 55,000 t) (Modeled) (low Molasses 80,000 t + 50M L alcohol, high Molasses 540,000 t + 98M L alcohol)
- price: Imported alcohol $0.81/L (2024 Brazil + Australia UV: $79.6M / 97.9M L, WITS HS220710). Molasses about $150-200/t (ESTIMATE, not verified).; spend: ~107 (alcohol about 57 + molasses about 50; range 70-170) USD m
- origins: Domestic molasses: Negros Occidental via Distileria Bago Inc. (own). Imported alcohol: Raizen (Brazil), Shoalhaven Starches (Australia), Heindrich Trading; molasses traders ED&F Man and United Molasses (Annex E). Molasses imports were about 0 in 2024 (1.1 t, WITS).
- confidence: low
- derivation: GSMI volume: 51.0M cases in 2025 (GSMI AR 2025) and 50.6M in 2024 (Inquirer). The case size is UNVERIFIED; 6-9 L is used, central 8 L. The volume-weighted ABV of 28-38% (central 33%; gin about 40%, Vino Kulafu much lower) is an assumption. Pure alcohol = 51M x 8 x 0.33 = 134.6M L (range 86-174M L), or about 140M L of 96% fine alcohol (89-182M L). Imported share: national HS220710 imports were 191.2M L in 2024, but that figure includes fuel-grade ethanol for E10 blending. GSMI is bounded by the origins of its named suppliers, Brazil 49.0M L + Australia 48.9M L = 97.9M L, so 50-98M L is assumed (central 70M L). The remaining 70M L is distilled at DBI at 245 L/t molasses (UPLB JESAM paper; its unit is printed as 'ML Mg-1', a likely typo), giving 286 kt molasses. The 17-A notes the competition from bioethanol for molasses and the multi-continent alcohol sourcing.

### Palm oil (RBD olein/stearin; margarine, frying, processed foods)
- annual: 25,000 (Modeled) (low 12,000, high 45,000)
- price: ~1,050 CIF (ESTIMATE, not verified); spend: ~26 (range 12-50) USD m
- origins: Indonesia, Malaysia. Domestic coconut oil is a substitute.
- confidence: low
- derivation: Magnolia/Star/Dari Creme margarine and butter blends, Purefoods processed meats and RTE products, and foodservice frying. No disclosure was found. Assumed at about 2-4% of an estimated Prepared & Packaged Food volume consistent with P57.4B revenue in 2024. Pure assumption, for completeness only.

### Rice (brewing adjunct)
- annual: 15,000 (Modeled) (low 8,000, high 30,000)
- price: ~550 landed (ESTIMATE: Vietnam 5% broken plus the 15-35% price-indexed tariff introduced Jan 2026, GAIN); spend: ~8 (range 4-17) USD m
- origins: Domestic brokens (Ricor Mills, Annex E), Vietnam, Thailand
- confidence: low
- derivation: About 15% of the 97 kt brewing adjunct total (assumption). SMC is not a material table-rice buyer in this scope.

### Coffee beans
- annual: 500 (Modeled; direct green-bean buying is near zero) (low 0, high 2,000)
- price: ~5,000-7,000 (estimate); spend: ~3 direct (most coffee cost is embedded in finished mixes bought from the JDE JV) USD m
- origins: Via JDE (Singapore). PH robusta/Vietnam is possible.
- confidence: low
- derivation: San Miguel Super Coffeemix Co. (70:30 with JDE) 'imports, packages, markets, and distributes coffee mixes' (SMFB 17-A p.7), so SMC does not roast or extract at scale. Coffee price risk passes through the JDE contract. It belongs in a pass-through index clause, not on a hedge desk.

### Milk powder (SMP/WMP) and anhydrous milk fat
- annual: 12,000 (Modeled) (low 6,000, high 25,000)
- price: 2,793 SMP (2024 PH import UV, HS040210: $482.6M / 172.8 kt); AMF about 6,000+ (estimate); spend: ~40 (range 18-80) USD m
- origins: New Zealand (Fonterra is the named SMP/AMF supplier), USA, EU
- confidence: low
- derivation: Magnolia butter, cheese, ice cream and margarine plus processed foods. National SMP imports are 172.8 kt (2024), mostly bought by Nestle, Alaska and Wyeth. SMC share assumed at about 4-8% (6-14 kt SMP) plus AMF. Pure assumption; no SMC disclosure was found.

## Notes
ALL FIGURES ARE 'MODELED': estimates for a demo, not SMC data. They should carry the 'Modeled' chip in the UI.

TOTAL (central): about 3.4 Mt of agricultural commodities and about US$1.25B/yr, of which feed inputs (corn + feed wheat + SBM) are about 2.1 Mt and about $710M; milling wheat about 0.78 Mt and about $234M; brewing (malt, hops, adjuncts) about 0.2 Mt and about $115M including the adjunct parts; spirits alcohol about $107M.

SANITY CHECK: SMFB disclosed total materials use of 5,985,417 t (2024; renewable 5,594,325 t = 'primarily agricultural commodities, glass bottles, used plastic pallets and crates'). Our commodity sum plus the non-grain feed ingredients (about 0.55 Mt: copra meal, rice bran, pollard, fishmeal, DDGS, cassava, minerals) plus tapioca, imported meats and the ethanol mass comes to about 4.0 Mt. That leaves about 2 Mt for glass, crates and packaging, which is plausible. So the order of magnitude holds.

HEDGING FACT FOR THE PITCH: SMC (the parent) already executes commodity futures, swaps and options on behalf of the group for SBM and wheat, to 'optimize purchasing synergies' (SMFB 17-A FY2024 pp.94, 101). There were no open options at 31 Dec 2024. Group-wide procurement is therefore already centralised at SMC, which is a natural buyer for this module.

KEY TRAPS AVOIDED: (1) The USDA GAIN PSD tables came out column-scrambled in pdftotext. Only figures that tie to the narrative prose were used (corn production 8.28 Mt, consumption 10.25 Mt, imports 2.0 Mt, feed 5.80 Mt for MY26/27; wheat consumption 7.05 Mt for MY26/27; feed/FSI wheat split 2.9/3.6 Mt for MY24/25 read from the value block). (2) The 232.2M beer cases are FY2023 and CONSOLIDATED including international, so they are used only as a cross-check. (3) ANH feed revenue excludes internal feed, so feed is built as external + internal. (4) Internal hog feed is set to about 0 because of the discontinued hog farms.

COULD NOT VERIFY (the session web-search budget ran out mid-task, so these gaps stay open): FY2025 segment physical volumes (the SMC FY2025 17-A, filed Apr 16 2026, exceeded the 10 MB fetch limit); the GSMI case definition (litres/case) and DBI distillery capacity; current San Miguel Mills tpd, and whether capacity is on a wheat or flour basis; actual feed inclusion rates and the corn/wheat split at SMF; SMF 2024-25 feed tonnage (the latest hard figure is 3.15 Mt in 2020, secondary source); current broiler slaughter (latest 350M, 2022); SMB's share of national malt and hop imports; kg malt/hL; the 2024 PH wheat import unit value (the WITS query errored); 2026 CFR Manila prices for SBM, wheat, palm and molasses; PHP/USD in Nov 2026 (about 58 assumed); palm oil, rice, coffee and dairy volumes (no disclosure; pure assumptions).

NEXT STEPS TO HARDEN (for the 90-day plan): pull the SMC/SMFB FY2025 17-A via pdftotext (sections on raw materials, sustainability materials and segment volumes); ask SMC procurement for actual annual tonnage by commodity, which replaces this table immediately; use PSA/BOC import microdata by consignee if accessible; check Drinks International 'Millionaires' for Ginebra 9-litre cases.

DEMO SEASONALITY CUES: corn imports peak in Q3-Q4 (wet-season local harvest quality issues; GAIN). Feed-wheat substitution is price-triggered (+/-$6-20/t vs corn). The corn TRQ MAV is 216,940 t at 5% in-quota / 15% out-quota, and wheat tariffs are fixed through 2028 (GAIN). Raw sugar millsite prices are about P2,205-2,400/50 kg. For forecasting, the hog repopulation path (12.7M head in Jan 2019 vs 8.79M in Jan 2026, GAIN) is the main swing factor in feed demand.

## Sources
- SMFB SEC Form 17-A FY2024 (PSE disclosure no.1288-2025): brewery capacity 23M hL @ about 70%; ANH revenue P41,445M; internal feed excluded; hedging of SBM/wheat; BOI base 388,447 t flour; Annex E supplier list; total materials 5,985,417 t — https://pdswordpressbucket.s3.ap-southeast-1.amazonaws.com/wp-content/uploads/2025/07/Disclosure-No.-1288-2025-Annual-Report-SEC-Form-17-A.pdf (2025-04-15)
- San Miguel Brewery Inc. 2025 Definitive Information Statement: 232.2M beer cases (2023, consolidated), NAB 5.9M cases; bulk malt purchase end-2024; Lucanin malt terminal — https://www.sanmiguelbrewery.com.ph/storage/disclosure/San_Miguel_Brewery_Inc._2025_Definitive_Information_Statement.pdf (2025 (management report dated 2024-05-28))
- USDA FAS GAIN Philippines Grain and Feed Annual RP2026-0007 (corn/wheat balances, feed-wheat substitution, tariffs) — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf (2026-03)
- USDA FAS GAIN Philippines Grain and Feed Update (Sep 2026) — https://www.fas.usda.gov/data/gain/2026/09/philippines-grain-and-feed-update (2026-09)
- WITS/Comtrade: Philippines imports of malt not roasted HS110710, 2023 (112,941 t; $74.9M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2023/tradeflow/Imports/partner/ALL/product/110710 (2023 data)
- WITS/Comtrade: Philippines imports of malt HS110710, 2024 (103,848 t; $64.7M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/110710 (2024 data)
- WITS/Comtrade: Philippines imports of soybean meal HS230400, 2024 (3.154 Mt; $1.589B) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/230400 (2024 data)
- WITS/Comtrade: Philippines imports of maize HS100590, 2024 (1.922 Mt; $527.7M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/100590 (2024 data)
- WITS/Comtrade: Philippines imports of hop pellets HS121020, 2024 (353 t; $3.0M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/121020 (2024 data)
- WITS/Comtrade: Philippines imports of hop extract HS130213, 2024 (37.7 t) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/130213 (2024 data)
- WITS/Comtrade: Philippines imports of undenatured ethyl alcohol HS220710, 2024 (191.2M L; $164.5M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/220710 (2024 data)
- WITS/Comtrade: Philippines imports of molasses HS170390, 2024 (1.1 t) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/170390 (2024 data)
- WITS/Comtrade: Philippines imports of skim milk powder HS040210, 2024 (172.8 kt; $482.6M) — https://wits.worldbank.org/trade/comtrade/en/country/PHL/year/2024/tradeflow/Imports/partner/ALL/product/040210 (2024 data)
- Feed Strategy: San Miguel to expand, build feed mills (3.15 Mt feed in 2020, 41 mills) — https://www.feedstrategy.com/animal-feed-manufacturing/animal-feed-manufacturers/article/15442238/san-miguel-to-expand-build-feed-mills-in-the-philippines (2021)
- WATTAgNet: San Miguel Foods expanding poultry business (about 350M broilers slaughtered, 2022 report) — https://www.wattagnet.com/broilers-turkeys/processing-slaughter/article/15540915/san-miguel-foods-expanding-poultry-business (2023)
- Magnolia Chicken: poultry plants (40+ plants, 10,000-50,000 birds/day each) — https://magnoliachicken.com/poultry-plants (accessed 2026-11)
- Inquirer: SMC boosts flour mills (1,660 tpd + 1,800 tpd plan) — https://business.inquirer.net/175158/smc-boosts-flour-mills (2014-07)
- just-food: San Miguel Corp plans food business investment (+1,200 tpd flour) — https://www.just-food.com/news/san-miguel-corp-plans-food-business-investment (2017-01-05)
- Philstar: San Miguel to invest P6 billion in 2 projects (Mabini P3.7B, Q1 2019 start) — https://www.philstar.com/business/2018/08/20/1844054/san-miguel-invest-p6-billion-2-projects/amp/ (2018-08-20)
- Manila Bulletin: URC raises flour milling capacity (2,180 to about 3,500 tpd) — https://mb.com.ph/2024/12/4/urc-raises-flour-milling-capacity-by-60 (2024-12-04)
- GSMI Annual Report 2025 (51M cases record) — https://www.ginebrasanmiguel.com/wp-content/uploads/2026/05/GSMI-AR-2025-0513A-2.pdf (2026-05)
- Inquirer Plus: GSMI 2024 volume 50.6M cases — https://plus.inquirer.net/?p=250885 (2025)
- UPLB JESAM paper: bioethanol from molasses, about 245 L per tonne — https://ovcre.uplb.edu.ph/journals-uplb/index.php/JESAM/article/download/339/315 (n.d.)
- Manila Bulletin: PH keeps US sugar quota (millsite raw sugar about P2,239/50 kg, Jun 2026) — https://mb.com.ph/2026/07/24/philippines-keeps-us-sugar-quota-climbs-to-second-largest (2026-07-24)
- context.ph: SRA reserves all 2026-27 sugar output for domestic use (raw sugar P2,205/50 kg) — https://context.ph/2026/10/08/sra-all-2026-2027-sugar-output-reserved-for-domestic-use-amid-peoduction-drop/ (2026-10-08)
- BusinessWorld: Soybean meal imports expected to rise (3.25 Mt prior MY) — https://www.bworldonline.com/agribusiness/2026/04/20/743968/soybean-meal-imports-expected-to-rise-due-to-higher-demand-for-feed/ (2026-04-20)
- SMC FY2025 press release: core net income P79.6B; SMFB revenue P419.1B — https://www.sanmiguel.com.ph/storage/files/reports/Press%20Release%20SMC%20core%20net%20income%20rises%2052%20to%20P79.6%20billion%20in%202025.pdf (2026-03-16)
- SMC SEC Form 17-A FY2025 (exceeded the fetch size limit, NOT read) — https://www.sanmiguel.com.ph/storage/files/reports/SMC%20-%20SEC%20Form%2017-A%20asof%2031%20December%202025%20as%20filed%20via%20eFAST%20on%2016%20April%202026.pdf (2026-04-16)
