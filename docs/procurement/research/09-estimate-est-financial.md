# estimate:est-financial

## Method
ANGLE: financial statements (SMFB and SMC SEC filings) plus physical and trade anchors, converted to tonnes using landed prices. Every result is an ESTIMATE for the demo and must carry the "Modeled" chip. No row is high confidence.

STEP 1 - Peso spend pools taken directly from the filings (SMFB SEC 17-A FY2025, Note 9 Inventories plus the segment note):
- "Cost of inventories used" recognized in cost of sales: P162,354m in 2025, P158,845m in 2024 and P158,027m in 2023.
- 2025 split by segment: Food P129,615m, Beer+NAB P15,040m, Spirits P17,710m.
- 2024 split by segment: Food P125,049m, Beer P16,204m, Spirits P17,603m.
- Food cost of sales: P152,492m (2025) and P146,390m (2024). The rest of the 2024 Food line is labor P2,746m and others P18,595m, which include tolling fees of P7,237m in 2024 and P7,122m in 2025.
- Excise tax: Beer P72,103m and Spirits P29,987m (2025).
- 2024 Food revenue mix: Protein P70,213m, Animal Nutrition and Health (ANH) P41,445m, Prepared and Packaged (P&P) P57,395m, Others (flour etc.) P16,963m as a residual.
- 2025 growth: Protein +8%, ANH +4%, P&P +7%. Total Food revenue P196,280m.
- Physical anchor: total materials used were 6,071,397 MT in 2025 (5,985,417 MT in 2024). Of these, 5,684,107 MT were renewable, described as "primarily agricultural commodities, glass bottles, plastic crates and pallets."
- At an assumed 2025 average FX of about PHP 57.6/USD (estimate; the only verified points are 58.805 at YE2025 and 60.748 at 31 Mar 2026), the pools are: Food ~US$2.25bn, Beer ~US$0.26bn, Spirits ~US$0.31bn, total ~US$2.82bn.

STEP 2 - Master assumption: SMFI (B-MEG) compound feed tonnage. Every grain row depends on it.
- Path A (revenue): ANH 2025 is about P43.1bn. Assume ~92% of it is feed and a delivered price of ~P32-36k/t (about P1,600-1,800 per 50 kg bag; estimate). That gives ~1.1-1.25 Mt of COMMERCIAL feed. The 17-A states that feed supplied to the Protein business is excluded from ANH revenue, so internal feed is added separately:
  - Poultry: Protein ~P75.8bn x ~80% poultry / ~P150 per kg dressed gives ~400 kt dressed, or ~560 kt live weight. At a feed conversion ratio (FCR) of 1.6 plus breeder feed, that is ~1.0 Mt.
  - Hogs: ~P15bn / ~P220 per kg gives ~70 kt carcass. At FCR 2.8 that is ~0.25 Mt.
  - Path A total: about 2.4 Mt.
- Path B (materials envelope): 5.68 Mt renewable minus ~0.3-0.6 Mt glass, crates and pallets, minus ~1.3 Mt non-feed agricultural inputs (milling wheat 0.5, malt 0.12, adjuncts 0.1, molasses ~0.25, meat/dairy/sugar/oils ~0.3). The residual is about 3.4-4.3 Mt. This may include some double counting of internal transfers.
- Documented anchors: 3.15 Mt in 2020 (Feed Strategy estimate) and a 14% national share around 2015. Since then the P30bn programme for 7 new mills (announced 2021) and the 2025 ANH recovery have added capacity.
- Closure test: a central of 3.1 Mt makes commodities about 55% of Food inventories-used. A central of 2.4 Mt would leave too little of the pool explained.
- CENTRAL 3.1 Mt (range 2.4-3.9 Mt).
- Implied national share: total Philippine compound feed is about 16-17 Mt (USDA MY25/26: feed corn 6.55 Mt + feed wheat 3.4 Mt + soybean meal (SBM) ~3.3 Mt, divided by ~0.8 because these major ingredients are ~80% of rations). SMC's share is therefore about 19% (range 14-23%). This is consistent with "largest feed miller in PH".
- Ration assumed (estimate): corn 47% (range 42-52), SBM 23% (20-25), feed wheat 12% (5-20, depends on the corn-wheat spread), other 18% (copra meal, rice bran, own wheat pollard, fishmeal, DDGS, minerals).
- The low and high values for corn, SBM and feed wheat are derived from the feed-tonnage range, not set independently.

STEP 3 - Non-feed inputs, each from its own anchor:
- Flour: BOI ITH base of 388,447 MT flour sales. The Others revenue cross-check is ~P16-17bn x 85-90% flour / ~P38-42k/t, giving 340-400 kt flour. Dividing by 0.75 extraction gives milling wheat.
- Beer volume: excise P72,103m / P45.58 per L gives ~15.8m hL. This overstates beer because the segment line also includes NAB sugar tax and international operations. Capacity of 24m hL x 70% utilisation gives 16.8m hL including NAB. Working band: ~15-16m hL. Q3-2024 volume of ~50.6m cases (x ~7.7 L) is consistent.
- Malt intensity: Philippine malt imports were US$74m in 2023 (65% from Australia). At ~US$650-670/t that is ~110-114 kt nationally. SMB at ~90% share gives ~100 kt, or ~6.4 kg/hL. SMBIL buys abroad on top of this.
- Spirits: GSMI sold 51m cases in 2025 (verified). Case size and blended ABV are assumptions.
- Coffee: SMFB "imports, packages, markets, and distributes coffee mixes", and JDE is the listed supplier. Coffee is therefore bought as a finished mix, not as beans.

STEP 4 - Prices: forward indicative at Nov-2026 prices applied to CY2025 volumes. Landed cost is FOB plus basis and freight (estimated) plus tariff:
- CBOT settles on 30 Oct 2026: corn Dec26 447.75 c/bu (= US$176/t), SRW wheat Dec26 603.5 c/bu (= US$222/t), soymeal ~US$318-321 per short ton (= ~US$353/t).
- Tariffs (verified, EO 62, through 2028): corn 5% in-quota (MAV 216,940 t) and 15% out-of-quota; feed wheat 7%; milling wheat 0%.
- Feed wheat traded ~US$6/t above corn in Jul-2026 (it was US$6-20/t above in Sep-Dec 2025).
- Local corn: PSA wholesale P24.53-25.45/kg (May-Jun 2026); farmgate P13.89/kg (2024 average).
- Sugar is SRA-controlled and bought domestically, so it is priced from the domestic raw sugar price (P2,205 per 50 kg) plus a refined premium. ICE No.11 is not used.
- Forward FX is assumed at ~PHP 59.5/USD (estimate).

STEP 5 - Closure test. Total central spend is ~US$1.47bn (~P87bn), about 52% of the 2025 inventories-used pool (~US$2.82bn):
- Food: grain, oilseed, dairy, oil and coffee rows total ~US$1.25bn, or ~55% of US$2.25bn. The residual of ~US$1.0bn is imported beef, pork and MDM for processed meats; other feed ingredients (~0.56 Mt x ~US$300/t, about US$170m); premix and vet medicines; cans and films; breeder stock; pet food; and purchased finished goods (SPAM, traded meats).
- Beer: malt, hops, rice, corn grits and sugar total ~US$120m, or ~46% of ~US$261m. The residual is cans, new bottles, crowns, labels and starch adjuncts.
- Spirits: molasses, ethanol and sugar total ~US$112m, or ~36% of ~US$307m. The residual is glass, caps, labels, flavourings and purchased brandy or spirits.
- The comparison mixes price vintages (2025 actuals against Nov-2026 forward prices), so it is a plausibility check, not a reconciliation.

## Table
### Yellow corn (feed + brewing grits)
- annual: 1,500,000 (low 1,000,000, high 2,000,000)
- price: 330 blended (import parity ~280-330; local mill-delivered ~300-380); spend: 495 (range 290-760) USD m
- origins: Local Luzon (Isabela, Cagayan) and Mindanao for most volume; imports from Myanmar, Argentina (~27-28% each), US (18% in MY25/26), Brazil, Vietnam
- confidence: medium
- derivation: Feed 3.1 Mt (central, Step 2) x 47% corn = 1.46 Mt, plus ~0.03 Mt corn grits for beer (Cagayan Corn Products is a listed supplier) = ~1.5 Mt. Low is 2.4 Mt x 42%, high is 3.9 Mt x 52%. That is ~22% of PH feed and residual corn (6.55 Mt, MY25/26, USDA GAIN Sep-2026). Import parity: CBOT Dec26 447.75 c/bu = US$176/t, plus est. basis and freight of US$70-100 = CIF US$250-275, plus 5%/15% tariff and ~US$12-15 port = ~US$280-330. Local: PSA wholesale P24.5-25.5/kg (US$412-428/t at 59.5) is a trade-channel price; mill-delivered is assumed lower. Spend 1.5 Mt x 330 = US$495m.

### Soybean meal
- annual: 710,000 (low 480,000, high 980,000)
- price: 415 CIF Manila (est.); spend: 295 (range 182-451) USD m
- origins: USA (~80% of PH SBM imports), Argentina, Brazil; via Bunge, LDC, Viterra, Agrocorp (listed suppliers)
- confidence: medium
- derivation: 3.1 Mt x 23% = 0.71 Mt. Low is 2.4 x 20%, high is 3.9 x 25%. That is ~22% of PH SBM imports (3.25-3.34 Mt MY25/26; a later USDA figure is 3.85 Mt for MY26/27, unreconciled). CBOT ~US$320 per short ton = US$353/t, plus est. freight and basis of US$45-70 = ~US$400-420. The SBM tariff was not verified. SMFB hedges up to 20% of wheat and SBM requirements (SMC prospectus Jul-2026), and had no open options at YE2024/25.

### Feed wheat
- annual: 370,000 (low 120,000, high 780,000)
- price: 295 delivered (corn parity +~US$6/t, +7% tariff); spend: 109 (range 33-250) USD m
- origins: Australia (~51% of PH wheat in Jul-Dec 2025, dominant in feed wheat), Canada, Black Sea; ADM, Viterra, Bunge
- confidence: low
- derivation: 3.1 Mt x 12% = 0.37 Mt. Low is 2.4 x 5%, high is 3.9 x 20%. Inclusion swings with the wheat-corn spread: PH feed wheat imports rose 37% y/y in Jul-Dec 2025 when wheat was cheap, then corn regained its advantage in Jul-2026. That is ~11% of PH feed wheat use (3.15-3.4 Mt). Price: Australian feed wheat CIF ~US$270-285 plus 7% tariff (verified) = ~US$290-300. SMFB's 2024 MD&A names corn, SBM and feed wheat as its 'major raw materials'.

### Milling wheat (San Miguel Mills)
- annual: 520,000 (low 420,000, high 650,000)
- price: 325 CIF (0% tariff); spend: 169 (range 126-231) USD m
- origins: USA (leading milling-wheat supplier), Canada, Australia; ADM Asia-Pacific (listed)
- confidence: medium
- derivation: Flour anchors: the BOI ITH base of 388,447 MT flour sales (set Aug-2020), and Others revenue (~P17.0bn in 2024, ~P16bn in 2025) x 85-90% flour / P38-42k/t = 340-400 kt flour. Others also contains GFS foodservice and Vietnam, so it overstates flour. Dividing by 0.75 extraction gives ~0.45-0.53 Mt wheat; the high case allows for the 2014 capacity-doubling programme (+1,800 t/d). That is ~15% of PH milling wheat imports (3.28-3.34 Mt). Price: SRW Dec26 US$222/t plus a milling-grade premium (HRW/DNS/APW) of US$40-80 plus est. freight of US$35-50 = ~US$300-350. Bran and pollard go back into feed.

### Barley malt
- annual: 118,000 (of which ~100,000 imported into PH) (low 95,000, high 150,000)
- price: 640 CIF (range 600-690); spend: 76 (range 57-104) USD m
- origins: Australia (65% of PH malt imports 2023), France (19%), China (10%), Belgium; Boortmalt, Malteurop, COFCO Malt, GDH Supertime
- confidence: medium
- derivation: Domestic beer volume is ~15-16m hL: excise P72,103m / P45.58 per L = 15.8m hL (upper bound, since the line includes NAB and international), and 24m hL capacity x 70% = 16.8m hL including NAB. PH malt imports were US$74m in 2023 (trendeconomy) / ~US$650-670/t = ~110-114 kt nationally. SMB at ~90% share (est.) gives ~100 kt, or ~6.4 kg/hL, which implies a high adjunct share (corn grits, tapioca, rice, sugar and starch suppliers are listed). Add SMBIL (~2.5-3.0m hL est.) x 6-7 kg = 15-21 kt bought abroad. Price: Asia malt import unit value ~US$668/t in 2024 (IndexBox). The Bataan and Lucanin malt terminals are owned. The 2025 17-A flags malt and hops cost and FX pressure from the 2026 Middle East war.

### Sugar (refined/raw; beer adjunct, spirits sweeteners, coffee mix, ice cream, NAB, meats)
- annual: 60,000 (low 35,000, high 100,000)
- price: 950 domestic refined (raw ~740); spend: 57 (range 26-109) USD m
- origins: Domestic (Negros, Mindanao mills); Wilmar Sugar, Hawaiian-Philippine Co., BISCOM
- confidence: low
- derivation: Bottom-up by use, all estimated: beer adjunct syrup 15-30 kt, GSMI flavourings and sweeteners 5-15 kt, NAB 5-15 kt, Magnolia ice cream and dairy 5-15 kt, Purefoods sauces and cures 5-10 kt, coffee mixes (sugar mostly embedded in the purchased JDE mix). Price: SRA raw sugar at millsite P2,205 per 50 kg = P44.1/kg = ~US$741/t at 59.5, plus a ~P10-20/kg refined premium = US$925-1,090. Imports are SRA-controlled, with no imports until Jun-2026 and the 2026-27 crop reserved for domestic use. The suppliers (Wilmar Sugar, HPCo, BISCOM) are domestic, so ICE No.11 (~19-21 c/lb = ~US$420-460/t) is not the right price basis.

### Molasses (plus purchased ethanol) for GSMI
- annual: 257,000 t molasses + ~67m L purchased 96% ethanol (low 120,000, high 400,000)
- price: molasses ~180/t; ethanol ~0.80/L; spend: 100 (molasses ~46 + ethanol ~54; range 55-160) USD m
- origins: Molasses: domestic (Negros), ED&F Man, United Molasses; ethanol: Brazil (Raizen), Australia (Shoalhaven Starches)
- confidence: low
- derivation: GSMI sold 51m cases in 2025 (verified). Assumed ~8.4 L per case (12 x 700 mL) and ~30% blended ABV gives ~128m L pure alcohol (range 89-161m L at 7-9 L and 25-35% ABV). The split between own distillation (Distileria Bago Inc., Bago City) and purchased alcohol (Raizen, Shoalhaven, Heindrich) is unknown; 50/50 is assumed. Own share: 64m L / ~250 L per t molasses = ~257 kt molasses. Purchased: ~64m L pure alcohol = ~67m L at 96%. The 17-A cites molasses tightness from bioethanol demand and 'multi-continent sourcing'. Spirits excise is not used to back out volume because it mixes ad valorem and specific tax.

### Coffee (bought as coffee mix; beans only embedded)
- annual: 25,000 t coffee mix (~8,000 t green-bean equivalent) (low 15,000, high 35,000)
- price: ~3,000/t mix; spend: 75 (range 40-130) USD m
- origins: JDE (Singapore entity); underlying robusta from Vietnam/Indonesia (unverified)
- confidence: low
- derivation: The 17-A says SMFB 'imports, packages, markets, and distributes coffee mixes', and Jacobs Douwe Egberts is the listed supplier. Estimate: San Mig coffee revenue ~P9bn (est. share of P&P P61bn) / ~P300/kg net = ~30 kt, cost ~50%. Green-bean equivalent assumes 3-in-1 mixes with ~10-15% soluble coffee at ~2.5 kg green per kg soluble. Not a futures-driven procurement item for SMC; supplier contract management is the more relevant tool.

### Milk powder (SMP/WMP) and anhydrous milk fat
- annual: 15,000 (low 8,000, high 25,000)
- price: 3,200 (est.; 2026 GDT not verified); spend: 48 (range 21-100) USD m
- origins: New Zealand (Fonterra), Australia
- confidence: low
- derivation: Fonterra is the listed SMP and AMF supplier for Magnolia butter, cheese, margarine, ice cream and flour mixes. The volume is a bottom-up estimate, unverified. The 2025 17-A says higher imported dairy prices raised Food cost of sales. The 2024 sustainability section cites long-term agreements for wheat, SBM and dairy.

### Palm oil / palm kernel oil (margarine, creamer, frying, ice cream fat)
- annual: 25,000 (low 12,000, high 45,000)
- price: 1,050 (est.; current price not verified); spend: 26 (range 11-56) USD m
- origins: Indonesia, Malaysia (via Wilmar)
- confidence: low
- derivation: Bottom-up estimate for Magnolia margarine and fats, ice cream and RTE frying. Wilmar Edible Oils Philippines appears in the 2025 supplier annex. Tonnage is not disclosed anywhere.

### Rice (brewing adjunct, broken rice)
- annual: 20,000 (low 8,000, high 40,000)
- price: 520 (est.); spend: 10 (range 4-24) USD m
- origins: Domestic/Vietnam/Thailand
- confidence: low
- derivation: Ricor Mills is a listed beer adjunct supplier alongside corn grits, tapioca and sugar. Assumed rice is 10-25% of adjunct extract on ~15.5m hL. Rice import tariff is quarterly price-indexed at 15-35% from Jan-2026 (GAIN).

### Hops (pellets/extract)
- annual: 900 (low 400, high 1,600)
- price: 10,000 (est.); spend: 9 (range 3-22) USD m
- origins: USA, Germany, Czechia (unverified)
- confidence: low
- derivation: ~18-19m hL group beer (domestic plus SMBIL) x 0.03-0.08 kg/hL pellet-equivalent (low-bitterness adjunct lagers, typical for the style; assumed). Malt and Hops suppliers are listed but hop tonnage is not disclosed.

## Notes
THE KEY CAVEAT: all volumes and spend figures are ESTIMATES ('Modeled') built for a demo. SMC/SMFB do not disclose commodity tonnages or spend.

WHAT THE FILINGS ACTUALLY DISCLOSE:
- Inventories-used by segment.
- Total materials tonnage: 6.07 Mt in 2025, of which 5.68 Mt renewable.
- Supplier lists (Annex E).
- Commodity risk text that is only qualitative:
  - SMC hedges on behalf of the group with futures, swaps and options, mainly SBM and wheat.
  - The 2026 prospectus says SMFB 'generally hedges up to 20% of its wheat and soybean meal requirements' using forwards, caps and collars.
  - There were no outstanding wheat or SBM options at YE2024 or YE2025.
  - Embedded FX forwards had a notional of US$128m at YE2024.
- There is NO quantitative commodity sensitivity table in the SMFB 17-A, so the 'commodity price risk sensitivity' route in the task could not be used.

SINGLE BIGGEST UNCERTAINTY: SMFI total feed tonnage, central 3.1 Mt and range 2.4-3.9 Mt.
- The revenue path gives ~2.4 Mt; the materials-envelope path gives ~3.4-4.3 Mt.
- The last published figure is 3.15 Mt (2020, Feed Strategy estimate).
- Corn, SBM and feed wheat all scale with it.
- The implied national share is ~19%, against 14% around 2015. The rise is justified by the 2021 P30bn programme for 7 new mills, but not verified.

WHAT SMC's CFO/PROCUREMENT COULD CONFIRM IN THE INTERVIEW: actual feed tonnage, ration shares, local vs imported corn split, malt kg/hL, GSMI case definition and ABV, and the own-distilled vs purchased alcohol split. These are good discovery questions and fit the platform's 'Real data or explicit empty state' principle.

PRICE VINTAGE:
- Volumes are a CY2025 run-rate; prices are Nov-2026 forward-indicative.
- CBOT settles 30 Oct 2026: corn 447.75 c, wheat 603.5 c, soymeal ~US$318-321 per short ton.
- Freight and basis are my estimates. The CIF levels in USDA GAIN Figs 14 and 15 are charts and could not be extracted; only the feed-wheat-vs-corn spread was.
- FX: the 2025 average of ~57.6 and the forward rate of 59.5 are estimates. Only 58.805 (29 Dec 2025) and 60.748 (31 Mar 2026) are verified. A weaker peso raises the peso-equivalent spend.

2026 CONTEXT RELEVANT TO THE PITCH (all from filings or GAIN):
- The 28 Feb 2026 US-Israel strike on Iran and temporary Hormuz closure lifted freight, fuel and FX costs. SMC responded by expanding hedge cover, building stockpiles and shifting some grain sourcing to domestic suppliers.
- PH headline inflation hit 7.2% in Apr-2026.
- A moderate-to-strong El Nino (PAGASA advisory, Sep-2026) cut the MY26/27 corn crop forecast to 8.05 Mt and raised imports to 2.9 Mt.
- The DA proposes raising the corn MAV to 500 kt.
- Beer excise rose to P45.58/L in 2025.

TOTAL SPEND:
- Central total across the 12 rows is ~US$1.47bn per year (~P87bn), about 52% of the 2025 inventories-used pool (P162.4bn).
- The top 5 by spend (corn, SBM, milling wheat, feed wheat, molasses/ethanol) are ~80% of it.
- Recommended demo focus: yellow corn, soybean meal, wheat (milling + feed), barley malt, and sugar/molasses as a fifth. Coffee and milk powder are bought as finished or semi-finished inputs from single suppliers (JDE, Fonterra) and suit contract management better than futures timing.

COULD NOT VERIFY OR NOT COMPLETED:
- The web search budget ran out mid-task, so the following were not done:
  - Peer-ratio benchmarking (raw-material share of cost of sales for brewers, feed millers and flour millers).
  - Current SMFI feed tonnage and market share.
  - SMMI flour capacity in tonnes per day (only the 2014 '+1,800 t/d doubling programme' is known).
  - Distileria Bago capacity, GSMI case size and ABV.
  - PH malt import tonnage for 2024 (value only, 2022-23).
  - Current palm oil, robusta, SMP/GDT prices, the PH SBM tariff, and the SRA refined sugar bulletin.
- The SMC consolidated 17-A (FY2025, filed 16 Apr 2026) and the GSMI annual report PDF (over 10 MB) were not parsed.
- Conflicting USDA SBM figures (3.26 vs 3.85 Mt for MY26/27) were not reconciled.
- The renewable-materials tonnage may double count internal transfers and includes glass, crates and pallets of unknown tonnage.

FILES READ (read-only extraction, no project files touched; temp PDF caches only): SMFB 17-A FY2024 and FY2025, SMC preferred-share prospectus (6 Jul 2026), USDA GAIN RP2026-0007 (Mar-2026) and RP2026-0030 (Sep-2026).

## Sources
- SMFB Annual Report SEC Form 17-A for the year 2025 (cost of inventories used P162,354m; segment split; materials used 6,071,397 MT; beer excise P45.58/L; 24m hL capacity, 70% utilisation; supplier annex) — https://www.smfb.com.ph/files/reports/SMFB_Annual_Report_SEC_Form_17-A_for_the_year_2025_04.15_.26_final_.pdf (2026-04-15)
- SMFB Annual Report SEC Form 17-A for the year 2024 (cost of sales table by segment; Food revenue split; BOI ITH flour base 388,447 MT; commodity risk note; supplier Annex E; tolling fees) — https://www.smfb.com.ph/files/reports/SMFB_Annual_Report_SEC_Form_17-A_for_the_year_2024_04.15_.25_final_.pdf (2025-04-15)
- SMFB disclosures - list of SEC Form 17-A filings — https://www.smfb.com.ph/disclosures/l/annual-reports--sec-form-17-a- (2026-04-16)
- San Miguel Corporation Prospectus, Series 2-V/2-W/2-X Preferred Shares (SMFB hedges up to 20% of wheat and SBM; Middle East war mitigation; FX 58.805 / 60.748; inflation 7.2% Apr-2026) — https://www.sanmiguel.com.ph/storage/files/reports/Annex_A-2_San_Miguel_Corporation_-_Prospectus_-_Series2-V,_Series_2-W,_Series_2-X_Preferred_Shares_(2026-07-06).pdf (2026-07-06)
- SMC SEC Form 17-A as of 31 December 2025 (not parsed) — https://www.sanmiguel.com.ph/storage/files/reports/SMC%20-%20SEC%20Form%2017-A%20asof%2031%20December%202025%20as%20filed%20via%20eFAST%20on%2016%20April%202026.pdf (2026-04-16)
- USDA FAS GAIN Philippines Grain and Feed Annual RP2026-0007 (wheat imports by type, milling vs feed; tariffs; corn MAV 216,940 t) — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Annual_Manila_Philippines_RP2026-0007.pdf (2026-03-30)
- USDA FAS GAIN Philippines Grain and Feed Update RP2026-0030 (corn feed use 6.55 Mt; imports 2.765/2.9 Mt; wheat balance; feed wheat ~US$6/t over corn Jul-2026; El Nino) — https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain+and+Feed+Update_Manila_Philippines_RP2026-0030.pdf (2026-09-23)
- Feed Strategy - San Miguel to expand, build feed mills in the Philippines (3.15 Mt, 2020) — https://www.feedstrategy.com/animal-feed-manufacturing/animal-feed-manufacturers/article/15442238/san-miguel-to-expand-build-feed-mills-in-the-philippines (2021)
- BusinessMirror - San Miguel unit to spend P30 billion for new feed mills — https://businessmirror.com.ph/2021/06/03/san-miguel-unit-to-spend-%E2%82%A730-billion-for-new-feed-mills/ (2021-06-03)
- eFeedLink - San Miguel Pure Foods spreads its wings in Southeast Asia (14% of PH feed output) — https://www.efeedlink.com/contents/02-05-2015/c02db275-c1c7-4ccb-a426-3c08831c04b1-e491.html (2015-02-05)
- GSMI 2025 Annual Report (record 51 million cases) — https://www.ginebrasanmiguel.com/wp-content/uploads/2026/05/GSMI-AR-2025-0513A-2.pdf (2026-05-13)
- Manila Bulletin - San Miguel's liquor arm Q1 2026 / GSMI results — https://mb.com.ph/2026/05/28/san-miguels-liquor-arm-defies-inflation-with-23-billion-profit (2026-05-28)
- TrendEconomy - Philippines imports HS 1107 malt (US$74m 2023; Australia 65%) — https://trendeconomy.com/data/h2/Philippines/1107 (2024)
- IndexBox - Asia malt market (2024 average import price ~US$668/t) — https://www.indexbox.io/blog/malt-asia-market-overview-2024-1/ (2025)
- USDA AMS Illinois Grain Bids (CBOT settlements 30 Oct 2026) — https://www.ams.usda.gov/mnreports/ams_3192.pdf (2026-10-30)
- Ukragroconsult - Wheat, corn and soybean futures fall in Chicago — https://ukragroconsult.com/en/news/wheat-corn-and-soybean-futures-fall-in-chicago-on-monday/ (2026-10-26)
- BusinessWorld - Soybean meal imports expected to rise due to higher demand for feed — https://www.bworldonline.com/agribusiness/2026/04/20/743968/soybean-meal-imports-expected-to-rise-due-to-higher-demand-for-feed/ (2026-04-20)
- GMA News - PH soybean meal imports expected to rise by 10% (USDA) — https://www.gmanetwork.com/news/money/economy/1005879/ph-soybean-meal-imports-expected-to-rise-by-10-usda/story/ (2026)
- Manila Bulletin - Rice/corn wholesale prices June 2026 (yellow corn P25.45/kg) — https://mb.com.ph/2026/07/09/rice-wholesale-prices-edge-down-in-june-but-annual-pressures-linger (2026-07-09)
- PSA - 2024 Corn Situation Report (yellow corn farmgate P13.89/kg) — https://rssocar.psa.gov.ph/system/files/attachment-dir/Special%20Release%20No.%2015%20-%202024%20Corn%20Situation%20Report.pdf (2025)
- Context.ph - SRA: All 2026-2027 sugar output reserved for domestic use — https://context.ph/2026/10/08/sra-all-2026-2027-sugar-output-reserved-for-domestic-use-amid-peoduction-drop/ (2026-10-08)
- Inquirer - DA, SRA: No new sugar imports until June 2026 — https://newsinfo.inquirer.net/2125488/da-sra-assure-stakeholders-no-new-sugar-imports-until-june-2026 (2025)
- Daily Tribune - SMB aims to sustain beer dominance (Q3 2024 volume +1.9m cases) — https://tribune.net.ph/2024/11/05/smb-aims-to-sustain-beer-dominance (2024-11-05)
- Philstar - San Miguel expands flour milling capacity (doubling programme, +1,800 t/d) — https://www.philstar.com/business/2014/07/23/1349163/san-miguel-expands-flour-milling-capacity-ahead-asean-integration?nomobile=1 (2014-07-23)
- BusinessWorld - SMFB profit climbs 13% to P46.3B (FY2025) — https://www.bworldonline.com/?p=735425 (2026-03-10)
