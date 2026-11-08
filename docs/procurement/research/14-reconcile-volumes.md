# reconcile:volumes

## Reconciled table
### Yellow corn (feed + ~30 kt brewing grits). Driver: SMF feed 3.0 Mt x 58% grain x 65% corn share
- central: 1,160,000 (low 800,000, high 1,650,000); spend: 383 (range 232-611). Central landed ~US$330/t blended. Import parity: CBOT Dec26 447.75 c/bu (=$176/t, 30-Oct-2026) + ~$50 US Gulf FOB basis (Pink Sheet Oct-2026 Gulf $226.5 implies it) + ~$55-65 freight to Manila (shock-elevated, Brent ~$125) + 5% in-quota/15% out-quota duty + ~$12 port = $310-345. Domestic: PSA wholesale P24.5-25.5/kg (~$412-428/t) is a trade-channel price; mill-delivered is assumed lower. Estimate at ~59.4 PHP/USD. USD m
- benchmark: CBOT ZC (front + Mar/May/Jul/Sep/Dec strip) + US Gulf / Brazil Paranagua / Argentina Up-River FOB basis + Panamax/Supramax freight to Manila/Batangas + TRQ duty (5% in-quota, MAV 216,940 t; 15% out-quota to 2028; reverts to 35%/50% on 1-Jan-2029, EO 62) + port. Domestic leg: PSA farmgate/wholesale yellow corn, modeled as import parity minus a discount.
- monthly profile: Consumption roughly flat at ~1/12 per month (+/-8%). Feed demand rises ~10% in Sep-Dec ahead of holiday broiler/pork demand and dips in Q2. Purchase timing is driven by domestic harvests: dry-season crop Mar-Apr and the main wet-season crop Aug-Oct (wet-season quality and drying problems). Imports fill the lean months Jun-Jul and Nov-Jan, and import arrivals peak in Q3-Q4 (USDA GAIN). Feed mills hold about 2-3 months of cover. El Nino 2026/27 (PAGASA, Sep-2026) cut the domestic crop forecast to 8.05 Mt and raised imports to 2.9 Mt, which shifts the mix toward imports. All of this is modeled.
- confidence: low
- rationale: Modeled. The three estimates were 0.94, 1.18 and 1.50 Mt. They differ on (a) total feed tonnage (2.6 vs 3.1 vs 3.1 Mt) and (b) the corn/feed-wheat split (60/40, 65/35, 80/20). All three agree that corn + feed wheat is ~58-59% of the ration. Reconciled feed total: 3.0 Mt (range 2.4-3.6), built as follows. Revenue path: ANH external ~1.3-1.4 Mt + internal broiler/breeder ~1.0-1.15 Mt + internal/contract hog ~0.1-0.2 Mt = 2.4-2.75 Mt. The bottom-up set hog feed to zero on the strength of the P784M hog-farm impairment, but Monterey pork still sells and contract growers still consume feed, so zero was rejected. Materials-envelope path: 3.4-4.3 Mt. Last published figure: 3.15 Mt (Feed Strategy, 2020/22). The implied ~19% national share is consistent with 'largest feed miller'. Split: the national MY26/27 feed balance is ~65/35 (feed corn 5.80 / feed wheat 3.15 Mt, USDA GAIN RP2026-0007), and feed wheat priced +$6-20/t over corn favours corn. The financial angle's 47% corn / 12% wheat was rejected as too corn-heavy for an integrator that imports wheat. The firm number is the corn + feed wheat complex of ~1.74 Mt (range 1.32-2.20); the split is the variable the platform optimizes.

### Feed wheat (B-MEG / internal feed)
- central: 610,000 (low 250,000, high 950,000); spend: 189 (range 73-323). Central ~US$310/t landed: Australian ASW/feed FOB ~$240-255 (estimate) + ~$30-35 freight + 7% duty (EO 62, to 2028) + ~$12 port. Cross-check: corn parity +$6/t (Jul-2026 spread). USD m
- benchmark: No liquid futures exist for Australian feed wheat; ASX wheat is thin. Model it as corn parity +/- the corn/feed-wheat spread, i.e. delivered-energy-equivalent least-cost switching. Use CBOT ZW (SRW) as the directional hedge proxy, add Euronext EBM for Black Sea origin, then freight from Australia (Kwinana/Newcastle) and the 7% duty.
- monthly profile: Consumption follows the same curve as feed. Purchasing is lumpy and spread-triggered: Australian new crop (harvest Oct-Dec) ships Dec-Mar at its seasonal cheapest. Inclusion swung up when wheat was cheaper (Feb-Aug 2025; PH feed-wheat imports +37% y/y in Jul-Dec 2025) and back down when it was $6-20/t dearer (Sep-Dec 2025, Jul-2026). Modeled.
- confidence: low
- rationale: Modeled. Same driver as corn: 1.74 Mt grain x 35%. The three estimates were 0.62, 0.60 and 0.37 Mt. Two converged near 0.6 Mt; the financial angle's 12% inclusion was the outlier, so 0.61 Mt was kept. The range is deliberately wide (5-26% inclusion) because the line swings with the corn/wheat spread. In the demo, show corn and feed wheat as one complex with a switching rule rather than two independent forecasts. SMC hedges wheat centrally with futures, swaps and options (SMFB 17-A FY2024 pp.94, 101).

### Soybean meal (SBM)
- central: 680,000 (low 500,000, high 900,000); spend: 299 (range 200-459). Central ~US$440/t CFR+port: CBOT ZM ~$318-321/short ton (=~$353/t, 30-Oct-2026) + ~$20-30 US Gulf/PNW meal basis + ~$50-60 freight + an assumed ~1% duty (the PH SBM tariff was not verified) + ~$12 port. The top-down $495 was rejected: it stacks freight onto a CIF Rotterdam price. The bottom-up $504 was rejected: it is the 2024 WITS unit value, from a different price vintage. USD m
- benchmark: CBOT ZM + US Gulf/PNW CFR Manila meal basis (observable, since the Philippines is the #1 market for US SBM) or Argentine Up-River FOB premium + freight. Hedge with ZM futures and options; SMC's policy is reported as up to 20% of requirements via forwards, caps and collars (SMC prospectus, Jul-2026, as cited by the financial angle).
- monthly profile: Consumption is flat and follows the feed curve (Q4 +10%). Pricing seasonality: the South American harvest/crush (Apr-Jul) usually pressures Argentine meal, making May-Aug shipments cheaper; the US new-crop crush runs Oct-Dec. Typical buying covers 2-3 months forward. Modeled.
- confidence: medium
- rationale: Modeled. The three estimates were 0.71, 0.56 and 0.71 Mt. The bottom-up was lower only because its feed total was 2.6 Mt. Applying the agreed ~22-23% inclusion to the reconciled 3.0 Mt gives 0.66-0.69 Mt, ~20% of national SBM imports (3.25-3.35 Mt for MY25/26). The bottom-up's national-ratio method (0.365 t SBM per t of feed grain x 1.74 Mt) gives 0.64 Mt, which agrees. Medium confidence because a hard national import ceiling exists (WITS 2024: 3.154 Mt) and SBM is explicitly named as hedged in the 17-A. An unreconciled USDA figure of 3.85 Mt for MY26/27 would move the share, not SMC's tonnage.

### Milling wheat (San Miguel Mills, Mabini + Tabangao, Batangas)
- central: 700,000 (low 520,000, high 950,000); spend: 249 (range 166-380). Central ~US$355/t CFR: US HRW/DNS/SW mix (Pink Sheet HRW Gulf $317 in Oct-2026; PNW origin usually) + ~$35-45 freight + 0% duty + ~$10 port. Estimate. USD m
- benchmark: KC HRW (KE) and MGEX/MIAX HRS spring wheat (MWE) for protein classes, CBOT ZW for SRW/SW, + PNW export FOB basis + freight to Batangas; 0% duty to 2028. Australian APW for noodle flour (cash only).
- monthly profile: Consumption is fairly flat. Flour demand bumps in Sep-Dec (holiday baking) and at school opening (Jun-Aug: bread and noodles). Purchases are monthly cargoes; flour millers hold under one week of flour and ~1-2 months of wheat because humidity limits storage, and flour users order a quarter ahead (USDA GAIN). Origin timing: US HRW harvest Jun-Jul, DNS Aug-Sep. Modeled.
- confidence: low
- rationale: Modeled. The three estimates were 0.85, 0.78 and 0.52 Mt. Anchors: the BOI ITH base of 388,447 t flour sales (amended Aug-2020) is a pre-expansion FLOOR, ~518 kt wheat at 75% extraction. Actual total sales should therefore be the base plus the incremental volume from the Mabini expansion (+1,200 tpd: just-food Jan-2017; Mabini capacity installed 2019 per sanmiguelfoods.com; pre-expansion 1,660 tpd per Inquirer Jul-2014). The financial angle's 0.52 Mt implies zero expansion volume. It came from 'Others' revenue / P38-42k per t of flour, but Others is not all flour and the flour price is unverified; at a more realistic ~P32-36k/t the same route gives ~0.55-0.6 Mt, so it was down-weighted. Capacity route: 2,860 tpd x 330 days x 75-90% utilisation = 0.71-0.85 Mt if capacity is wheat-basis, or ~0.82-0.95 Mt if flour-basis at 65-75% utilisation. Central 0.70 Mt sits between the revenue and capacity paths; the low end allows for URC's new 3,500 tpd Sariaya mill (Dec-2024) taking share. The decisive unknown, to ask SMC, is whether the published tpd figures are wheat- or flour-basis.

### Barley malt (San Miguel Brewery, Philippine operations only)
- central: 100,000 (low 85,000, high 115,000); spend: 64 (range 51-81). ~US$640/t CIF (WITS HS110710 2023-24 average unit value $644; 2024 alone $623). USD m
- benchmark: No liquid futures. Model as Australian malting-barley cash price (GrainCorp/Viterra port bids) + malting margin + freight, with Euronext malting barley (thin) or CBOT ZW / Euronext EBM as a correlation proxy. In practice this is a contract and indexed-pricing line (Boortmalt, Malteurop, COFCO Malt, GDH Supertime), bought in bulk through the Bataan malt terminal (commissioned 2024-25).
- monthly profile: Beer sales peak in the dry season (Mar-May) and the holidays (Nov-Dec, with a Dec-Jan spike) and are weakest in the rainy months Jul-Sep. Brewing leads sales by ~4-6 weeks, so malt usage peaks Feb-Apr and Oct-Nov. Purchasing: Australian barley harvest Nov-Dec, new-crop malt contracts priced Jan-Mar, and lumpy bulk-vessel arrivals roughly quarterly. A large bulk purchase was made at end-2024 (SMB 2025 information statement). Modeled.
- confidence: medium
- rationale: Modeled. The three estimates were 160, 98 and 118 kt (the 118 included ~15-21 kt bought abroad by SMBIL). This is the most resolvable disagreement. National malt imports are a hard ceiling: 112.9 kt (2023) and 103.9 kt (2024) per WITS/Comtrade, and US$68M in 2022 per OEC (https://oec.world/profile/bilateral-product/malt/reporter/phl, accessed 2026-11-08). The Philippines has little or no domestic malting (AgFlow, https://agflow.com/agricultural-markets-news/the-philippines-malted-barley-demand-growing-fast). The top-down's 160 kt central and 230 kt high are therefore impossible for PH operations and were rejected; its 11 kg/hL assumption contradicts the trade data. With ~90% share of ~108 kt the central is ~98-100 kt, which implies ~6-6.5 kg malt/hL on 15-16 mhL. That points to a high-adjunct grist, consistent with the corn grits, tapioca, rice and sugar suppliers in Annex E. The top-down's wet-spent-grain reading (100-115 kt) also agrees. Note: Australia's 2025 malt exports to PH were only US$31.2M (Comtrade via Trading Economics, https://tradingeconomics.com/australia/exports/philippines/milling-products-malt-starches-inlin-wheat-glute), down from ~US$48M in 2023. That suggests either drawdown of the end-2024 bulk stock or an origin shift; PH 2025 import tonnage was not verified.

### Sugar (domestic raw/refined: beer adjunct syrup, NAB, GSMI flavoured spirits, ice cream/dairy, processed meats)
- central: 60,000 (low 35,000, high 100,000); spend: 59 (range 32-110). Central ~US$975/t domestic refined: SRA raw millsite ~P2,205-2,400 per 50 kg (=P44-48/kg, ~$740-810/t; Manila Bulletin 24-Jul-2026, context.ph 8-Oct-2026 as cited by the bottom-up angle) + a ~P10-20/kg refined premium. Estimate. USD m
- benchmark: SRA weekly millsite composite raw price + refined premium (domestic and policy-driven). ICE Sugar No.11 (SB) is shown only as the world reference. The demo should show the domestic-vs-world gap (~$740-810 vs ~$420-460/t) as basis risk that makes futures hedging ineffective.
- monthly profile: The PH milling season runs Sep/Oct-May (crop year Sep-Aug); off-season Jun-Aug is tight and prices firm, so buy forward in Dec-Mar mill peak. Consumption peaks Mar-May (beer, NAB, ice cream) and in Nov-Dec. The SRA reserved all 2026-27 output for domestic use, and imports are allowed only under SRA orders. Modeled.
- confidence: low
- rationale: Modeled. The three estimates were 70, 55 and 60 kt, all built bottom-up by end use; none has an SMC disclosure. Central 60 kt is the median. Coffee-mix sugar is excluded because the mixes are bought finished from the JDE JV (SMFB 17-A p.7); the top-down counted 5-8 kt for it. Two angles priced off the domestic SRA price and the top-down used a ~$1,000 estimate; the world raw price was rejected as the price basis.

### Molasses + purchased fine alcohol (Ginebra San Miguel; own distillation at Distileria Bago Inc.)
- central: Molasses 255,000 t + purchased alcohol ~70 million L at 96% (~52,000 t). Total pure alcohol requirement ~132 ML AA. (low Molasses 100,000 t + ~50 ML alcohol, high Molasses 450,000 t + ~98 ML alcohol); spend: 98 (range 55-165): molasses ~$43m at ~$170/t ex-mill (estimate) + alcohol ~$55m at ~$0.80/L (WITS 2024 Brazil + Australia unit value $0.81/L) USD m
- benchmark: No futures for either. Molasses: SRA molasses/millsite prices, statistically linked to the domestic raw-sugar price. Purchased alcohol: Brazil hydrous/anhydrous ethanol (CEPEA/B3) and Platts Asia ethanol assessments + freight; ICE No.11 is a weak correlation proxy. Manage through long-term contracts (GSMI uses them) and molasses storage.
- monthly profile: Molasses is available only during the milling season (Oct-May), so it must be bought and stored for off-season distillation. Spirits demand peaks Nov-Dec and Mar-May. Imported alcohol arrives in a few large parcels per year. Bioethanol (E10) blenders compete for molasses. Modeled.
- confidence: low
- rationale: Modeled. All three agree on the total alcohol requirement (128-135 ML AA, from 51M cases in 2025 x ~8-8.4 L per case x ~30-33% ABV). They differ only on the own-distill vs buy split (45/55, 50/50, 50/50). Kept 50/50 and ~250 L AA per t of molasses: molasses 255 kt (the estimates were 230, 285 and 257). The range is wide because the case size (unverified, 6-9 L), the ABV mix and the split are all unknown. Volume is material but there is no futures hedge; this is a contract and storage-timing line.

### Palm oil / palm kernel oil (RBD olein/stearin: margarine/spreads, frying, creamer, ice-cream fat, feed fat)
- central: 30,000 (low 12,000, high 70,000); spend: 39 (range 14-98). ~US$1,300/t landed: Pink Sheet Oct-2026 $1,120 + ~$40 freight + 15% duty + ~$15 port. Lower if bought domestically refined from Wilmar. USD m
- benchmark: Bursa Malaysia FCPO (liquid; MYR-denominated, so it adds MYR FX) + freight + 15% duty. Note: FCPO is not in the CommodityFutures Databento universe (GLBX.MDP3 + IFUS.IMPACT only) and would need a new data feed.
- monthly profile: Consumption is flat. Malaysian/Indonesian output peaks Aug-Oct (seasonal price softness) and is lowest Jan-Mar (firmer prices), so lean purchases toward Q3-Q4. Coconut oil is a parallel exposure (Pink Sheet $2,029/t in Oct-2026). Modeled.
- confidence: low
- rationale: Modeled. The three estimates were 45, 25 and 25 kt, all unsupported share assumptions. Central 30 kt leans to the two lower estimates because they exclude generic cooking oil, which SMC does not obviously sell at scale. Wilmar Edible Oils is a listed supplier.

### Milk powders and dairy solids (SMP/WMP, AMF/butter; Magnolia butter, cheese, ice cream, flour mixes)
- central: 15,000 (low 8,000, high 30,000); spend: 50 (range 23-114). ~US$3,300/t blended (SMP 2024 PH import unit value $2,793/t, WITS; AMF ~$6,000+, estimate). 2026 GDT prices not verified. USD m
- benchmark: Global Dairy Trade (GDT) SMP/WMP/AMF auction indices; SGX-NZX WMP/SMP futures for a hedge overlay. In practice Fonterra term contracts with GDT-indexed pricing.
- monthly profile: NZ season Aug-May (GDT prices often soften at the spring peak, Oct-Dec). Usage is flat with an ice-cream peak Mar-May. Modeled.
- confidence: low
- rationale: Modeled. The three estimates were 28, 12 and 15 kt. The top-down's 28 kt came from a COGS-share judgment on the whole P18bn Magnolia/Coffee business, which includes coffee mixes bought finished. The other two used ~4-8% of national SMP imports (172.8 kt in 2024) plus AMF. Central 15 kt. This is a single-supplier contract line (Fonterra), not a futures-timing line.

### Coffee (bought mainly as finished 3-in-1 mixes from the JDE JV; direct green beans are minimal)
- central: ~500 t direct green beans (range 0-2,000). Memo: ~25 kt of purchased coffee mix, ~5-8 kt green-bean equivalent embedded. (low 0, high 2,000); spend: ~3 direct. Memo: ~60 (40-130) of JDE finished-mix purchases, whose robusta exposure passes through. USD m
- benchmark: ICE Robusta (RC, ICE Europe) as the pass-through index in the JDE supply contract. Note: CommodityFutures only carries ICE US KC (arabica, IFUS.IMPACT), not robusta.
- monthly profile: Flat; hot-coffee demand is slightly higher in the rainy/cool months Jun-Jan. Contract repricing would be quarterly or semi-annual (assumption).
- confidence: low
- rationale: Modeled. The estimates were 5,000 t green, 500 t direct, and 25 kt of mix (~8 kt embedded). Resolved in favour of the bottom-up and financial angles, because the SMFB 17-A says San Miguel Super Coffeemix 'imports, packages, markets, and distributes coffee mixes' with JDE as supplier. The top-down assumed SMC buys green or soluble coffee itself; that was rejected. Coffee belongs in contract and index-clause management, not on the hedge desk.

### Rice (broken; brewing adjunct, ready meals)
- central: 15,000 (low 5,000, high 40,000); spend: 9 (range 3-28). ~US$600/t landed: Thai/Viet 5% broken (Pink Sheet Thai 5% $489, Oct-2026) + freight + 15-35% price-indexed tariff (from Jan-2026, EO 105). USD m
- benchmark: Thai 5% / Vietnam 5% broken FOB (cash assessments). CBOT rough rice (ZR) is a poor proxy and is not recommended.
- monthly profile: Follows the beer adjunct curve (usage peaks Feb-Apr and Oct-Nov). Domestic brokens are cheapest after the Oct-Nov main harvest. Modeled.
- confidence: low
- rationale: Modeled. The three estimates were 15, 15 and 20 kt, all ~10-25% of a ~100 kt adjunct pool. Ricor Mills is a listed beer-adjunct supplier. Placeholder line.

### Tapioca / cassava starch (beer adjunct; memo line, from the bottom-up angle only)
- central: 30,000 (low 15,000, high 45,000); spend: 15 (range 7-27). ~US$500/t (estimate). USD m
- benchmark: Thai tapioca starch FOB (TTSA cash quotes); no futures.
- monthly profile: Follows the beer adjunct curve; the Thai cassava harvest peaks Nov-Apr.
- confidence: low
- rationale: Modeled. Only the bottom-up quantified it (~30% of a ~97 kt adjunct pool; suppliers Eiamheng Tapioca, PT Sahabat Sentra Asia, PT Sinar Unigrain per SMFB 17-A Annex E). Kept as a memo line so the adjunct pool closes.

### Hops (pellets + CO2 extract)
- central: 350 (low 300, high 400); spend: 3.3 (range 2.6-4.4). Pellets ~US$8,490/t, extract ~$21,700/t (WITS 2024 unit values). USD m
- benchmark: Fixed-price multi-year forward contracts (BarthHaas/Hopsteiner market reports); no futures.
- monthly profile: Annual contracting; harvest Aug-Sep; usage follows the brewing curve.
- confidence: medium
- rationale: Modeled. The three estimates were 300, 355 and 900 t. The financial angle's 900 t included SMBIL's offshore breweries (out of scope) and used high g/hL. Used the national-import ceiling: 353 t pellets + 38 t extract (WITS 2024) x ~90% share. The risk here is supplier concentration (Germany ~80%), not price. Mention only.

### Other feed ingredients (memo: copra meal, rice bran, own wheat pollard, DDGS, fishmeal/MBM, cassava, premix minerals)
- central: ~550,000 (low 400,000, high 700,000); spend: ~165 (range 100-250). ~US$300/t blended (estimate). USD m
- benchmark: Copra meal: domestic/PCA prices. DDGS: US FOB (cash, linked to ZC). Fishmeal: Peru FOB. Pollard is an internal transfer from San Miguel Mills.
- monthly profile: Follows the feed curve. Copra meal availability follows the coconut harvest (peaks Mar-Jun).
- confidence: low
- rationale: Modeled. This is the residual ~18% of the reconciled 3.0 Mt ration. All three angles carried it implicitly (0.55-0.6 Mt). It is listed so that corn, SBM and feed wheat close to total feed. Not a demo line.

## Recommended demo set
- 1. Yellow corn: the largest volume (~1.16 Mt, ~US$380m modeled). CBOT ZC is liquid and is already an outright in CommodityFutures (lib/universe/registry.ts lines 217-218, with CORN_STOCKS/CORN_WASDE_STOCKS fundamentals). It carries the richest Philippine-specific story: domestic harvest vs import parity, the TRQ (MAV 216,940 t), the 2029 tariff cliff (35%/50%), and the El Nino 2026/27 crop cut. That makes it the flagship for purchase-window and landed-cost analytics.
- 2. Soybean meal: ~0.68 Mt and ~US$300m, the second-largest spend. SMC's parent already hedges SBM for the group (SMFB 17-A FY2024 pp.94, 101), so the module plugs straight into an existing desk. CBOT ZM is liquid, and its spec and contract-roll logic already exist (lib/universe/specs.ts line 109; it is used as a leg of HE.crush, registry.ts line 260). An outright instrument still has to be added. The Philippines is the #1 market for US SBM.
- 3. Wheat complex, shown as two requirement lines (milling ~0.70 Mt for San Miguel Mills, feed ~0.61 Mt for B-MEG) on one futures complex: ~1.3 Mt and ~US$440m combined, the largest complex. SMC already hedges wheat. CBOT ZW is wired (registry.ts lines 219-220); KC HRW (KE) and MGEX spring wheat (MWE) still need adding. The feed-wheat vs corn least-cost switch (+/-$6-20/t spread) is the best showcase of the optimizer.
- 4. Barley malt: ~100 kt and ~US$64m for the beer franchise (San Miguel Brewery). It has no futures, so it shows the platform can handle exchange-less inputs: an Australian malting-barley proxy, an indexed contract, and timing of bulk vessels through the Bataan terminal. A hard national import ceiling (WITS/Comtrade) gives the volume a defensible anchor.
- 5. Sugar, with molasses/fine alcohol as a linked sub-line: ~60 kt sugar + ~255 kt molasses + ~70 ML alcohol, ~US$155m combined. It touches all three SMFB segments (Beer/NAB, GSMI Spirits, Food). ICE SB is already wired on IFUS.IMPACT (registry.ts lines 407-409). The demo point: the domestic SRA price runs ~$750-800/t against world No.11 at ~$420-460/t, so the CFO sees basis risk and why some lines are managed by contract and storage, not hedged.
- 6. (Optional, if time allows) Palm oil: liquid Bursa FCPO futures make it a clean hedge illustration, but volume is small (~30 kt, ~US$39m) and FCPO is not in the current Databento universe. Show it only as a 'next commodity' tile with an explicit empty state for data.

## Disagreements
Approach: reconciled at the driver level (feed tonnage, ration shares, flour basis, beer volume, alcohol split), then derived each line. Spend was recomputed on ONE price convention (Oct/Nov-2026 forward-indicative, landed Manila = futures/FOB + basis + freight + tariff + port, at ~59.4 PHP/USD), not averaged across the three angles' price vintages: Pink Sheet Oct-2026, WITS 2024 unit values, CBOT 30-Oct-2026.

1) Total SMF feed tonnage (2.6 vs 3.1 vs 3.1 Mt): this drives corn, SBM and feed wheat. Chose 3.0 Mt (range 2.4-3.6).
- The bottom-up's 2.5-2.6 Mt zeroed internal hog feed on the strength of the P784M hog-farm impairment. Monterey pork still sells and contract growers still consume B-MEG feed, so ~0.1-0.2 Mt was restored.
- The financial angle's materials-envelope path (3.4-4.3 Mt) probably double counts internal transfers, so it was used only as an upper bound.
- The 3.15 Mt published figure is dated (2020/22).
- Minor: the top-down cites ANH revenue of P39.4bn for 2024, while the 17-A extracts from two angles show P41,445M. The 17-A figure is trusted.

2) Corn/feed-wheat split (60/40, 65/35, 80/20): all three agree combined grain is ~58-59% of the ration. Used the national MY26/27 feed balance of ~65/35 (USDA GAIN RP2026-0007), given that feed wheat is currently priced +$6-20/t over corn. The financial angle's 47% corn / 12% wheat was rejected as inconsistent with national feed-wheat use (~20% of feed). The combined complex (~1.74 Mt) is the firm number.

3) Milling wheat (0.85 / 0.78 / 0.52 Mt): the financial revenue path implies no expansion volume above the 2020 BOI pre-expansion flour floor (388,447 t flour = ~518 kt wheat). It also relies on an unverified flour price and on 'Others' revenue being all flour, so it was down-weighted.
- Capacity facts verified this session: 1,660 tpd (Inquirer, Jul-2014, https://business.inquirer.net/175158/smc-boosts-flour-mills); a +1,200 tpd expansion (just-food, 2017, https://www.just-food.com/news/san-miguel-corp-plans-food-business-investment); Mabini capacity installed 2019 (https://sanmiguelfoods.com/businesses/domestic-operations); all accessed 2026-11-08.
- The 2014 article calls 1,660 tpd 'flour' capacity, but the BOI base fits a wheat basis better. That ambiguity alone moves the central between ~0.7 and ~0.85 Mt. Central 0.70 Mt, low confidence.

4) Malt (160 / 98 / 118 kt): resolved by the hard national import ceiling (WITS 2023 112.9 kt, 2024 103.9 kt; OEC 2022 US$68M) plus no domestic malting (AgFlow).
- The top-down's 11 kg/hL assumption is incompatible with the trade data, so its 160 kt central and 230 kt high were rejected.
- The financial angle's extra 15-21 kt is SMBIL (offshore, out of scope).
- Central 100 kt, with high = the national total.

5) Hops (300 / 355 / 900 t): 900 included SMBIL; used the national-import-based ~350 t.

6) Coffee (5,000 t green vs 500 t vs 25 kt of mix): the 17-A says coffee mixes are imported finished from the JDE JV, so the top-down's direct green-bean buying was rejected.

7) Dairy (28 / 12 / 15 kt): the top-down's COGS-share judgment included the coffee business; used ~15 kt.

8) Palm (45 / 25 / 25 kt): leaned low (30 kt), since SMC is not evidently a bulk cooking-oil seller.

9) SBM landed price ($495 / $504 / $415): the top-down stacked freight onto a CIF Rotterdam price, and the bottom-up used 2024 unit values. Used CBOT-based ~$440.

10) Molasses/alcohol: the total pure-alcohol requirement agrees (~128-135 ML AA); only the own-distill vs buy split differs. Kept 50/50.

11) National statistics that conflict:
- MY26/27 corn crop: 8.28 Mt (Mar-2026 GAIN) vs 8.05 Mt (Sep-2026 GAIN, El Nino).
- Feed corn: 5.80 Mt (MY26/27) vs 6.55 Mt (MY25/26, as cited by the financial angle).
- SBM imports: 3.26 vs 3.85 Mt.
Used the most recent GAIN figures for context. These conflicts change SMC's share, not its modeled tonnage.

12) FX: the angles assumed 57.6-59.5; used ~59.4. Only 58.805 (29-Dec-2025) and 60.748 (31-Mar-2026) are verified.

## Notes
STATUS: every figure is MODELED and needs the 'Modeled' chip. Nothing is SMC-confirmed and no row is high confidence. Medium is used only where a hard national trade ceiling exists (SBM, malt, hops).

RECONCILED TOTALS (central):
- Core 5 lines (corn, feed wheat, SBM, milling wheat, malt): ~3.25 Mt, ~US$1.18bn.
- All commodity rows incl. sugar, molasses/alcohol, palm, dairy, rice, direct coffee, hops and tapioca: ~US$1.46bn (~P87bn).
- Plus other feed ingredients (~0.55 Mt, ~US$165m): ~US$1.63bn.
- Plus JDE coffee-mix pass-through (~US$60m): ~US$1.69bn.

CLOSURE TEST 1 (spend): SMFB 'cost of inventories used' was P162,354m in 2025 (~US$2.82bn at ~57.6).
- Commodity rows are ~52% of it; ~58% incl. other feed ingredients; ~60% incl. JDE mixes. That is inside the expected 50-65% band.
- The residual is imported meats/MDM, packaging (cans, glass, crowns, labels), premix and veterinary inputs, breeder stock and traded finished goods.
- Caveat: this compares 2026 forward prices (Oct-2026 Pink Sheet levels are ~10-25% above 2025 averages) with a 2025 cost pool, so it is a plausibility check, not a reconciliation.

CLOSURE TEST 2 (tonnes): feed 3.0 + milling wheat 0.70 + malt 0.10 + adjuncts ~0.10 + sugar 0.06 + molasses 0.255 + alcohol 0.05 + palm 0.03 + dairy 0.015 + meat raw materials ~0.2-0.3 = ~4.5-4.6 Mt.
- Against 5.68 Mt renewable materials (2025, GRI 301-1), that leaves ~1.1 Mt for glass bottles, crates and pallets. Plausible but unverified.
- There is minor double counting of pollard (mill to feed).

DATA READINESS IN CommodityFutures (read-only grep, 2026-11-08):
- C:\Development Projects\CommodityFutures\lib\universe\registry.ts has outrights/calendars for ZC (217-218), ZW (219-220), ZS (221-222), HE, LE, GF; ZM only as the HE.crush leg 'ZM.c.0' (246-260); and on IFUS: CT, CC, KC (arabica, 404-406) and SB (407-409).
- C:\Development Projects\CommodityFutures\lib\universe\specs.ts has the ZM spec (line 109).
- C:\Development Projects\CommodityFutures\lib\universe\datasets.ts only defines GLBX.MDP3 and IFUS.IMPACT.
- Missing for this module: KE (KC HRW), MWE (spring wheat), a ZM outright, ZL, robusta RC (ICE Europe), Bursa FCPO, GDT/SGX dairy, Euronext EBM/malting barley, and Australian cash prices.
- Week-1 demo can run on ZC, ZM, ZW and SB plus the existing USDA WASDE/stocks fundamentals. Everything else should show an explicit empty state.

KEY DISCOVERY QUESTIONS FOR THE SMC INTERVIEW (each replaces a modeled row immediately):
- Actual SMF feed tonnage and ration (corn / feed wheat / SBM shares).
- Domestic vs imported corn split.
- Whether San Miguel Mills' tpd figures are wheat- or flour-basis, and current utilisation.
- Malt kg/hL and the adjunct mix.
- GSMI case definition, ABV mix and own-distill vs purchased alcohol split.
- Hedge-ratio policy: the 'up to 20%' figure for wheat and SBM, which is cited only by the financial angle from the Jul-2026 prospectus and was not re-verified.

NOT VERIFIED THIS SESSION:
- PH 2025 malt import tonnage.
- Current San Miguel Mills capacity.
- PH SBM tariff (~1% assumed).
- 2026 GDT, FCPO and robusta spot levels beyond the Pink Sheet values quoted by the angles.
- Molasses and malt CFR prices.
- RA 11467 spirits excise rate.
- The claim that Beer is SMFB's largest income contributor (not used as a fact above).

SOURCES ADDED IN THIS RECONCILE PASS (accessed 2026-11-08):
- https://business.inquirer.net/175158/smc-boosts-flour-mills
- https://world-grain.com/articles/4419-san-miguel-to-double-flour-milling-capacity
- https://www.just-food.com/news/san-miguel-corp-plans-food-business-investment
- https://sanmiguelfoods.com/businesses/domestic-operations
- https://oec.world/profile/bilateral-product/malt/reporter/phl
- https://agflow.com/agricultural-markets-news/the-philippines-malted-barley-demand-growing-fast
- https://tradingeconomics.com/australia/exports/philippines/milling-products-malt-starches-inlin-wheat-glute

All other citations are inherited from the three estimates (USDA GAIN RP2026-0007 / RP2026-0030 / RP2025-0022, SMFB 17-A FY2024/FY2025, WITS/Comtrade, World Bank Pink Sheet Nov-2026, CBOT settles 30-Oct-2026).
