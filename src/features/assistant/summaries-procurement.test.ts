import { describe, expect, it } from 'vitest'
import { ANALYST_LIMITS, summaryDigest } from '@shared/analyst'
import { DRIVER_POINTS_MAX, driverIdsFor, driverNotes, driverOf } from '@shared/procurement/drivers'
import { procSeries } from '@shared/procurement/series'
import type { BookView, ProcOverview, RequirementsView } from '@shared/procurement-views'
import { fmtKt, fmtNum, fmtPct } from '../../design/format'
import fixture from '../procurement/__fixtures__/smc-demo.json'
import { BOOK_TABS } from '../procurement/tabs'
import { resolveContext, type RegistryEntry } from './context'
import { SUMMARY_MAX_CHARS } from './summaries'
import { LAYOUT_RESERVE_BYTES, PAGE_SUMMARY_MAX_BYTES, bookSummary, procurementOverviewSummary, requirementsSummary, type SummaryScope } from './summaries-procurement'

// The three builders over the generated page fixture (what a page receives from the BFF): the
// contract's prefixes, the figures as the page formats them, digest stability, 'n/a' on a
// null-heavy view, the budgets of the unbounded sets (caveats, alerts, flags) and the byte
// budget the analyst's cache depends on, composed with the layout layer the way AiAnalyst does.

const overview = fixture['/views/overview'] as unknown as ProcOverview
const requirements = fixture['/views/requirements?asset=corn'] as unknown as RequirementsView
const book = fixture['/views/book'] as unknown as BookView

const utf8 = (s: string) => new TextEncoder().encode(s).length
const noClock = (s: string) => expect(s).not.toMatch(/\bago\b|minutes? ago|hours? ago|just now/)
const noHoles = (s: string) => expect(s).not.toMatch(/NaN|undefined|\bnull\b/)
const lineStarting = (s: string, prefix: string) => s.split('\n').find((l) => l.startsWith(prefix))

const EMPTY_NOTE = 'No requirements yet: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes'
/** A live-sized caveat note: 30 sentences, ≈ 3 KB, joined the way the BFF joins them. */
const LONG_NOTE = Array.from({ length: 30 }, (_, i) => `Caveat ${i + 1}: a live caveat sentence of the kind the BFF writes about a missing budget row or an unpriced leg`).join(' · ')

/** The resolved context AiAnalyst digests: a layout entry whose wrapper is exactly the reserve, then the page entry. */
function resolvedWith(scope: SummaryScope, page: { label: string; summary: string }): string {
  const wrapper = utf8('[Commodity Procurement]\n') + utf8('\n\n') + utf8(`[${page.label}]\n`)
  const layout: RegistryEntry = { id: 'layout', layer: 'layout', seq: 1, label: 'Commodity Procurement', summary: 'x'.repeat(LAYOUT_RESERVE_BYTES[scope] - wrapper) }
  const entry: RegistryEntry = { id: 'page', layer: 'page', seq: 2, label: page.label, summary: page.summary }
  return resolveContext([layout, entry], { label: '', summary: '' }).summary
}

describe('procurement page summaries (pure)', () => {
  it('overview: MODELED and DEMO PERSONA prefixes first, then one row per asset with the cockpit figures as the page formats them', () => {
    const s = procurementOverviewSummary(overview)
    const rows = s.summary.split('\n')
    expect(s.label).toBe('Procurement overview')
    expect(rows[0]).toBe('MODELED volumes (client override where flipped): an overridden figure reads CLIENT FIGURE.')
    expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(rows[2]).toBe('Procurement overview as of 2026-11-06 (cover: price-protected % of P50, 3m / 12m); demo book data/demo.db (fictional).')
    expect(rows[3]).toBe('Notes: DEMO personas are asserted, never authenticated')
    // A single-line asset is one merged row like the page's: cover and landed cost follow the policy status.
    expect(s.summary).toContain('- Corn: requirement 12m P50 1,080.0 kt (P10–P90 903.7 kt – 1,201.9 kt) MODELED; policy below minimum; cover 80% / 49%, 3 breaches, landed ₱21,968 /t vs budget ₱21,400 /t (+2.7%, US, 9 MODELED legs); PPV YTD −₱238M; CFaR95 ₱3.3B; next: Layer 12,000 t for Mar-2027')
    expect(s.summary).toContain('- Wheat: requirement 12m P50 1,020.0 kt (P10–P90 904.8 kt – 1,135.0 kt) MODELED; policy in band; PPV YTD −₱94M')
    expect(s.summary).toContain('Lines: Milling wheat P50 620.0 kt MODELED, in band, cover 93% / 93%, landed ₱23,900 /t vs budget ₱23,300 /t (+2.6%, AU, 3 MODELED legs); Feed wheat P50 400.0 kt MODELED, in band, cover 81% / 81%')
    expect(s.summary).toContain('Ethanol (bought-in, Ginebra): Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes.')
    expect(s.summary).toContain('- Barley: requirement 12m P50 100.0 kt (P10–P90 88.7 kt – 111.4 kt) MODELED; policy capped at P10; cover 97% / 97%, 1 breach, landed ₱41,500 /t vs budget ₱40,800 /t (+1.7%, EU, 3 MODELED legs); PPV YTD −₱28M; CFaR95 ₱207.2K; next: Crop-year contract fixed 97 %; cap at P10 (95 %) binds near months.')
    expect(s.summary).toContain('Totals: requirement 3,160.0 kt; 12-month spend ₱73B; PPV YTD −₱412M (adverse-positive); CFaR95 ₱3.3B; earnings at risk ₱101.7M (derivative book).')
    expect(s.summary).toContain('FX: BSP 63.143 (2026-11-06); budget rate 63.65 MODELED; 12M forward 64.111; BSP weighted average (USDPHP_BSP); budget = 12M forward strip (Modeled).')
    expect(s.summary).toContain('Regime: ENSO El Niño · very strong (ONI 2.46, RONI 1.97, as of 2026-10-31, NOAA CPC ONI / RONI, ASO 2026); flags: EO 129 — Corn MAV 500 kt at the 5 % in-quota rate, 2026 only; EO 62 cliff — Reduced rice and corn tariff schedule ends 2029-01-01; +2 more flags.')
    expect(s.summary).toContain('Alerts: 8 open (5 breach, 2 watch, 1 info): Corn Jan-2027: price-protected 51.5 % vs minimum 90 %; Corn Apr-2027: price-protected 14 % vs minimum 50 %')
    expect(s.summary).toMatch(/; \+4 more alerts\.$/)
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('overview: an unseeded database names the seed command and carries no Totals line', () => {
    const s = procurementOverviewSummary({
      ...overview,
      rows: [],
      totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null },
      alerts: [],
      demo: { db: 'data/gold.db', seeded: false },
      provenance: { source: 'proc_requirements', asOf: null, modeled: false, note: EMPTY_NOTE },
    })
    expect(s.summary.split('\n')[0]).toBe('Volumes: client or actual figures only (no modeled requirement on this page).')
    expect(s.summary).toContain('database data/gold.db not seeded')
    expect(s.summary).toContain('No requirement rows: No requirements yet: run DB_PATH=data/demo.db npm run proc:seed-demo')
    expect(s.summary).not.toContain('- Corn')
    expect(s.summary).not.toContain('Totals:')
    expect(s.summary).not.toMatch(/requirement 0\.0 kt|P50 0\.0 kt/)
    expect(s.summary).toContain('Alerts: none open.')
  })

  it("overview: an asset without a requirement model never prints the BFF's zero sum as a figure, and the Totals requirement reads n/a", () => {
    const corn = overview.rows[0]
    const bare = { ...corn, lines: [{ ...corn.lines[0], p50T: null, derivationId: null, coverage: null, budgetPhpT: null, landed: null, policyStatus: 'no_requirement' as const, emptyReason: null }], requirement12m: { p10: 0, p50: 0, p90: 0, derivationId: null, state: 'modeled' as const }, policyStatus: 'no_requirement' as const, ppvYtdPhp: null, cfar95Php: null, nextAction: null }
    const s = procurementOverviewSummary({ ...overview, rows: [bare, ...overview.rows.slice(1)], totals: { ...overview.totals, requirementT: overview.totals.requirementT - corn.requirement12m.p50 } }).summary
    expect(s).toContain('- Corn: requirement 12m: no requirement model; policy no requirement; PPV YTD n/a; CFaR95 n/a. Yellow corn: no requirement model.')
    expect(s).not.toContain('P50 0.0 kt')
    expect(s).toContain('Totals: requirement 2,080.0 kt')
    // No line on the page carries a figure: the page's total is an em dash, the summary says n/a and the MODELED prefix is not raised by modeled zeros.
    const none = procurementOverviewSummary({ ...overview, rows: [bare], totals: { ...overview.totals, requirementT: 0 } }).summary
    expect(none).toContain('Totals: requirement n/a; 12-month spend ₱73B')
    expect(none.split('\n')[0]).toBe('Volumes: client or actual figures only (no modeled requirement on this page).')
    noHoles(none)
  })

  it('requirements: 12-month totals per business unit computed from the cells, national share, priors, coefficients, overrides and the scorecard state', () => {
    const s = requirementsSummary(requirements)
    const span = new Set(requirements.months.slice(0, 12))
    const p50 = (bu: string) => requirements.cells.filter((c) => c.bu === bu && span.has(c.month)).reduce((a, c) => a + c.p50, 0)
    const clientCells = requirements.cells.filter((c) => c.state === 'client')
    expect(s.label).toBe('Requirements — Corn')
    expect(s.summary.split('\n')[0].startsWith('MODELED requirements (client plan where flipped)')).toBe(true)
    expect(s.summary).toContain('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(s.summary).toContain('lines Corn; 12 months 2026-12 → 2027-11 of 12 served.')
    expect(s.summary).toContain(`B-MEG ${fmtKt(p50('bmeg'))} (75%)`)
    expect(s.summary).toContain(`Magnolia ${fmtKt(p50('magnolia'))} (25%)`)
    expect(clientCells.length).toBeGreaterThan(0)
    for (const c of clientCells) expect(s.summary).toContain(`${c.bu === 'bmeg' ? 'B-MEG' : 'Magnolia'} ${c.month}`)
    expect(s.summary).toContain('National share: Corn SMC central 1,080.0 kt MODELED of 9,400.0 kt national (PH corn supply 2025/26: production 8.4 Mt + imports 1.0 Mt (USDA PSD); USDA FAS PSD Online, corn, Philippines, 2025/26, 2026-10-09) = 11.5%; scale prior 760.0 kt – 1,490.0 kt (Feed 2.1–3.3 Mt × corn share 36–45 %)')
    expect(s.summary).toContain('Hog restocking after the ASF vaccine (quarterly) [tier C, disabled, unverified] Q1–Q4 0.970/0.990/1.010/1.030 (DA ASF vaccine rollout memo, 2026-09-02)')
    expect(s.summary).toContain('Total feed produced (commercial plus captive) 2.70 Mt [range 2.10 Mt – 3.30 Mt] tier C (Ask SMC: Commercial and captive feed tonnage by mill)')
    expect(s.summary).toContain('Imported share of corn 0.350 share [range 0.200 share – 0.450 share] tier C CLIENT FIGURE (Ask SMC: Share of corn bought from domestic harvests vs imports)')
    expect(s.summary).toContain('Feed seasonality (monthly index) 12-point index tier C')
    expect(s.summary).toContain('Drivers: PH swine inventory, total 10,120,000 heads (2026-07-01), quarterly')
    expect(s.summary).toContain('PH yellow corn farmgate 17.20 PHP/kg (2026-09-01), monthly')
    // two of the corn line's six series are served: the Drivers line ends with the view's own sentence for the other four
    expect(lineStarting(s.summary, 'Drivers: ')).toMatch(/monthly; not shown: Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; ENSO ONI — run npm run proc:data \(Data Center → Jobs → procurement\.data\.refresh\)\.$/)
    expect(s.summary).toContain('Demand scorecard: track record building — 0 quarters scored, no WAPE, bias or MASE yet.')
    expect(s.summary).toContain('Overrides: 1 — Imported share of corn 0.300 share → 0.350 share by CFO on 2026-11-04 (Imports will carry 35 % with the El Niño harvest), FVA not scored.')
    expect(s.summary).toContain('Override: not allowed — Only the CFO or the Head of Procurement may override a modeled figure.')
    noClock(s.summary)
    noHoles(s.summary)
  })

  describe('requirements: the driver sentences of a BFF-shaped view', () => {
    const FIX = 'run npm run proc:data (Data Center → Jobs → procurement.data.refresh)'
    const SCORE = 'Track record building: no forecast origin scored yet'
    const ANNUALISED = 'Yellow corn: Annualised from 9 of 12 months (798,300 t × 12/9; seasonality not corrected): extend the requirement horizon to 2027-07 for an exact share'
    const MILLING = 'Milling wheat: no driver series — flour demand has no free monthly series'
    const ETHANOL = 'Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series'
    const CORN_IDS = driverIdsFor(['corn'])
    /** A panel as the BFF serves it: the catalog wording and the latest 120 points (Oct 2016 → Sep 2026), eight-digit values — the longest figure a stored series prints. */
    const panel = (id: string) => driverOf(procSeries(id)!, Array.from({ length: DRIVER_POINTS_MAX }, (_, i) => ({ date: `${2016 + Math.floor((i + 9) / 12)}-${String(((i + 9) % 12) + 1).padStart(2, '0')}-01`, value: 78_695_523 + i })))
    /** The view with its note joined the way the BFF joins it: the requirement caveats first, the driver sentences last. */
    const bff = (v: RequirementsView, caveats: string[]): RequirementsView => ({ ...v, provenance: { ...v.provenance, note: [...caveats, ...v.driverNotes].join(' · ') } })
    const count = (s: string, part: string) => s.split(part).length - 1

    it('nothing loaded: "none served" carries the sentence with the fix, and a second sentence is no longer lost to the caveat budget', () => {
      const notLoaded = driverNotes(['corn'], [])
      const s = requirementsSummary(bff({ ...requirements, drivers: [], driverNotes: notLoaded }, [SCORE])).summary
      expect(lineStarting(s, 'Drivers: ')).toBe(`Drivers: none served — Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — ${FIX}.`)
      // the sentence is read once: the Notes line keeps the requirement caveats only
      expect(lineStarting(s, 'Notes: ')).toBe(`Notes: ${SCORE}`)
      expect(count(s, 'Not loaded yet')).toBe(1)
      // the wheat view's two sentences (the second one used to become "+1 more caveat"), behind caveats that fill the Notes budget
      const wheat = driverNotes(['milling_wheat', 'feed_wheat'], [])
      expect(wheat).toHaveLength(2)
      const w = requirementsSummary(bff({ ...requirements, drivers: [], driverNotes: wheat }, [SCORE, ANNUALISED, ANNUALISED.replace('Yellow corn', 'Feed wheat')])).summary
      expect(lineStarting(w, 'Drivers: ')).toBe(`Drivers: none served — Not loaded yet: PH swine inventory, total; PH broiler inventory; PH layer inventory; PH yellow corn farmgate — ${FIX}; ${MILLING}.`)
      expect(lineStarting(w, 'Notes: ')).toBe(`Notes: ${SCORE} · ${ANNUALISED} · +1 more caveat`)
      expect(count(w, MILLING)).toBe(1)
      // only driver sentences in the note: no Notes line at all
      expect(lineStarting(requirementsSummary(bff({ ...requirements, drivers: [], driverNotes: wheat }, [])).summary, 'Notes: ')).toBeUndefined()
    })

    it('a refresh that ran and stored nothing reads as that run, beside the panels that are served', () => {
      const served = CORN_IDS.filter((id) => id !== 'ENSO_ONI')
      const ran = driverNotes(['corn'], served, undefined, [{ ids: ['ENSO_ONI'], at: '2026-11-10T22:30:12Z', summary: 'failed — HTTP 503 from the NOAA CPC index file · error: ENSO_ONI: no answer' }])
      const s = requirementsSummary(bff({ ...requirements, drivers: served.map(panel), driverNotes: ran }, [SCORE])).summary
      const line = lineStarting(s, 'Drivers: ')!
      expect(line.startsWith('Drivers: PH swine inventory, total 78,695,642 heads (2026-09-01), quarterly; PH swine inventory, commercial 78,695,642 heads (2026-09-01), quarterly; ')).toBe(true)
      expect(line.endsWith('PH yellow corn farmgate 78,695,642 PHP/kg (2026-09-01), monthly; not shown: Refresh ran, nothing stored: ENSO ONI (last run 2026-11-10: failed — HTTP 503 from the NOAA CPC index file; error: ENSO_ONI: no answer).')).toBe(true)
      expect(s).not.toContain('proc:data')
      expect(lineStarting(s, 'Notes: ')).toBe(`Notes: ${SCORE}`)
      noHoles(s)
      noClock(s)
    })

    it('a live-sized view — six panels of 120 points, then more sentences than any one commodity can be served — stays whole within the page budget', () => {
      const six = requirementsSummary(bff({ ...requirements, drivers: CORN_IDS.map(panel), driverNotes: [] }, [SCORE, ANNUALISED])).summary
      expect(lineStarting(six, 'Drivers: ')).toMatch(/^Drivers: PH swine inventory, total 78,695,642 heads \(2026-09-01\), quarterly; .*; ENSO ONI 78,695,642 °C \(2026-09-01\), monthly\.$/)
      expect(six).not.toContain('not shown')
      expect(six).not.toContain('[truncated]')
      expect(utf8(six)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset)
      // an upper bound no single commodity reaches (a served series is never named): six panels and three sentences, one quoting a run at its 120-character budget
      const three = [
        ...driverNotes(['soymeal'], CORN_IDS, undefined, [{ ids: ['PH_HOG_FARMGATE', 'PH_BROILER_FARMGATE'], at: '2026-11-10T22:30:41Z', summary: `failed — ${'PSA OpenSTAT did not answer; '.repeat(8)}` }]),
        ...driverNotes(['milling_wheat', 'ethanol'], []),
      ]
      expect(three.slice(1)).toEqual([MILLING, ETHANOL])
      expect(three[0]).toMatch(/^Refresh ran, nothing stored: PH hog farmgate; PH broiler farmgate \(last run 2026-11-10: failed — PSA OpenSTAT did not answer; .*…\)$/)
      const s = requirementsSummary(bff({ ...requirements, drivers: CORN_IDS.map(panel), driverNotes: three }, [SCORE, ANNUALISED])).summary
      expect(s).not.toContain('[truncated]')
      expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset)
      expect(lineStarting(s, 'Drivers: ')!.endsWith(`monthly; not shown: ${three.join('; ')}.`)).toBe(true)
      for (const sentence of three) expect(count(s, sentence)).toBe(1)
      expect(lineStarting(s, 'Notes: ')).toBe(`Notes: ${SCORE} · ${ANNUALISED}`)
      // the lines after it survive
      expect(s).toContain('Demand scorecard: track record building')
      expect(s).toContain('Override: not allowed')
    })

    it('quotes the longest set a commodity can be served whole, budgets anything longer to whole sentences plus a count, and names them once when the view has no cells', () => {
      // corn, nothing charted: two sources ran and stored nothing (each quoted at the 120-character budget) and two series are stored only after a pinned as-of
      const said = 'did not answer; '.repeat(12)
      const longest = driverNotes(['corn'], [], { ids: ['PH_LAYER_INV', 'PH_CORN_FARMGATE_YELLOW'], asOf: '2026-08-15' }, [
        { ids: ['PH_SWINE_INV_TOTAL', 'PH_SWINE_INV_COMMERCIAL', 'PH_BROILER_INV'], at: '2026-11-10T22:30:41Z', summary: `failed — PSA OpenSTAT ${said}` },
        { ids: ['ENSO_ONI'], at: '2026-11-10T22:30:12Z', summary: `failed — NOAA CPC ${said}` },
      ])
      expect(longest).toHaveLength(3)
      expect(longest.join('; ')).toHaveLength(547)
      const l = requirementsSummary(bff({ ...requirements, drivers: [], driverNotes: longest }, [SCORE, ANNUALISED])).summary
      expect(lineStarting(l, 'Drivers: ')).toBe(`Drivers: none served — ${longest.join('; ')}.`)
      expect(l).not.toContain('[truncated]')
      expect(utf8(l)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset)
      expect(l).toContain('Override: not allowed')
      // more than any view of this build carries: whole sentences while they fit, then the count
      const many = Array.from({ length: 6 }, (_, i) => `Refresh ran, nothing stored: series ${i} (last run 2026-11-10: ${'y'.repeat(110)})`)
      const s = requirementsSummary(bff({ ...requirements, drivers: [], driverNotes: many }, [SCORE])).summary
      expect(lineStarting(s, 'Drivers: ')).toBe(`Drivers: none served — ${many[0]}; ${many[1]}; ${many[2]}; +3 more notes.`)
      expect(s).toContain('Override: not allowed')
      // no cells: the whole note is printed in the empty line — without the driver sentences, which stay in the Drivers line
      const bare = requirementsSummary(bff({ ...requirements, cells: [], drivers: [], driverNotes: driverNotes(['corn'], []) }, [EMPTY_NOTE, SCORE])).summary
      expect(bare).toContain(`No requirement cells: ${EMPTY_NOTE} · ${SCORE}.`)
      expect(count(bare, 'Not loaded yet')).toBe(1)
      expect(lineStarting(bare, 'Drivers: ')).toMatch(/^Drivers: none served — Not loaded yet: /)
    })

    it('an older payload without the field, or with junk in it, reads as before', () => {
      const older: Record<string, unknown> = { ...requirements }
      delete older.driverNotes
      const s = requirementsSummary(older as unknown as RequirementsView).summary
      expect(lineStarting(s, 'Drivers: ')).toMatch(/^Drivers: PH swine inventory, total 10,120,000 heads \(2026-07-01\), quarterly; PH yellow corn farmgate 17\.20 PHP\/kg \(2026-09-01\), monthly\.$/)
      expect(lineStarting(requirementsSummary({ ...older, drivers: [] } as unknown as RequirementsView).summary, 'Drivers: ')).toBe('Drivers: none served.')
      expect(lineStarting(requirementsSummary({ ...requirements, drivers: [], driverNotes: ['', 7, null] } as unknown as RequirementsView).summary, 'Drivers: ')).toBe('Drivers: none served.')
      noHoles(s)
    })
  })

  it('book: the common block on every tab (counts, cover per line, MTM net with its sign convention, approvals by state, chain) and the tab label', () => {
    for (const t of BOOK_TABS) {
      const s = bookSummary(book, t.tab)
      const rows = s.summary.split('\n')
      expect(s.label).toBe(`Book — ${t.label}`)
      expect(rows[0]).toBe('MODELED marks and landed costs (snapshot prices) on a DEMO book (data/demo.db): fictional, never a statement about the client positions.')
      expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
      expect(rows[2]).toBe(`Book as of 2026-11-06; tab on screen: ${t.label}.`)
      expect(rows[3]).toBe('Notes: Fictional book, never a statement about the client positions')
      expect(s.summary).toContain('Positions: 21 contracts (')
      expect(s.summary).toContain('for 645.8 kt, ₱11.4B; ')
      expect(s.summary).toMatch(/5 hedges \((4 open, 1 draft|1 draft, 4 open)\), none hedge-accounted \(PFRS 9: MTM through P&L\), all via SMC \(group treasury\); 7 suppliers; stock on hand 229,914 t over 6 counts\./)
      expect(s.summary).toContain('Coverage (price-protected % of P50, next 3m / 12m): Corn 80% / 49% (2 below minimum, 1 capped at P10 of 11 months); Milling wheat 93% / 93% (2 months in corridor)')
      expect(s.summary).toContain('Malt 97% / 97% (2 capped at P10 of 2 months)')
      expect(s.summary).toContain('MTM, adverse-positive (cost above budget; a hedge result is the register P&L sign-flipped, beside the physical variance it offsets): Corn net +₱218.8M (physical +₱224.7M, hedges realised −₱12.4M, open MTM +₱6.5M); Milling wheat net +₱31.1M (physical +₱28.8M, hedges realised ₱0, open MTM +₱2.3M); Feed wheat net +₱15M (all physical)')
      expect(s.summary).toContain('SBM net +₱35.8M (physical +₱36M, hedges realised +₱3.1M, open MTM −₱3.3M)')
      expect(s.summary).toContain('Approvals: 7 (')
      expect(s.summary).toContain('1 submitted')
      expect(s.summary).toContain('1 escalated')
      expect(s.summary).toContain('audit 7 rows, chain verified over 7 rows.')
      noClock(s.summary)
      noHoles(s.summary)
    }
  })

  it('book: each tab adds its own detail; an unknown tab keeps its name and falls back to the positions detail', () => {
    const positions = bookSummary(book, 'positions').summary
    expect(positions).toContain('Contracts by line: Corn 12 × 444.0 kt (₱6.8B); Milling wheat 2 × 73.0 kt (₱1.4B)')
    expect(positions).toContain('Largest open contracts: DEMO-CT-0004 Corn 62.0 kt US CFR, ZCK27 + $48/t CFR, fixed 100 % at 452.5 ¢/bu, 2027-03, approved; DEMO-CT-0011 Corn 60.0 kt US FOB, ZCK27 + $59.5/t FOB, fixed 100 % at 450 ¢/bu, 2027-04, submitted')
    expect(positions).not.toContain('DEMO-CT-0002')
    expect(positions).toContain('Hedges (MTM in P&L sign, gain positive; the physical variance each offsets is in the MTM line): DEMO-HG-0001 Corn futures ZCH27 buy 150 lots at 455.25 ¢/bu, 19.1 kt delta-adjusted, MTM −₱6.5M, open')
    expect(positions).toContain('Suppliers (top by 12-month share): Gulf Grain Trading (US) 41%, 7 contracts, OTIF 94%; Río Paraná Cereales (AR) 20%, 3 contracts, OTIF 88%')
    expect(positions).toContain('Stock on hand: Corn 90,000 t at avg ₱20,940 /t')
    expect(positions).not.toContain('Feed-energy pool')

    const coverage = bookSummary(book, 'coverage').summary
    expect(coverage).toContain('Cover detail: Corn volume secured 12m 48%, derivatives 2%, 30 days of cover; Milling wheat volume secured 12m 93%, derivatives 0%, 43 days of cover')
    expect(coverage).toMatch(/Breach months: Corn 20\d\d-\d\d \d+% vs corridor \d+–\d+% \[below minimum\]/)
    expect(coverage).toContain('Malt 2026-12 99% vs corridor 95–95% [P10 cap, above maximum]')
    expect(coverage).toContain('Feed-energy pool (corn-equivalent: Corn + Feed wheat): 2026-11 93% (121.6 kt of 130.5 kt), 2026-12 90%')
    expect(coverage).toContain('Physical variance split (adverse-positive; price / basis / freight / FX / volume): Corn +₱139.3M / +₱18M / +₱27M / +₱33.7M / +₱6.7M; Milling wheat +₱17.9M / +₱2.3M / +₱3.5M / +₱4.3M / +₱864K')
    expect(coverage).toContain('Basis: Gulf corn basis (IMF FOB − CBOT front): local $215.6 /t vs reference $171.4 /t, spread $44.2 /t (2026-11), MODELED; HRW – SRW wheat spread (KE − ZW front): local 591.30¢ vs reference 546.50¢, spread 44.80¢ (2026-11).')
    expect(coverage).not.toContain('Largest open contracts')

    const approvals = bookSummary(book, 'approvals').summary
    expect(approvals).toContain('Approval rows (actions as Desk (buyer)): #1 Corn 60,000 t US Gulf FOB, ZCK27 + $59.5/t, Apr-2027 — submitted, physical, ₱903.8M ($14.2M), 60.0 kt, requires CFO, maker Desk (buyer); actions: withdraw')
    expect(approvals).toContain('#2 SBM ZMN27 futures, buy 150 lots (13,608 t), Apr–May 2027 — executed, derivative, ₱286.4M ($4.5M), 13.6 kt, requires Treasury, maker Desk (buyer), decided by Treasury; actions: none (executed: no further transitions)')
    expect(approvals).toContain('POLICY BREACH')

    const governance = bookSummary(book, 'governance').summary
    expect(governance).toContain('Audit (last 6 of 7): ')
    expect(governance).toContain('Policy v1 (set 2026-11-01 by system: v1 seeded from DEFAULT_POLICY (proposal; calibrate with the client treasury)); USD equivalents at 63.650 (Budget rate (12M forward strip, Modeled)).')
    expect(governance).toContain('Hedge ceilings: Milling wheat 20% (disclosed, incl. physical forwards), Feed wheat 20% (disclosed, incl. physical forwards), SBM 20% (disclosed, incl. physical forwards), Corn 25% (proposal).')
    expect(governance).toContain('Hard rules: cap at P10 (never overridable); time trigger 10 business days; value trigger buy ≤ 30th / restrict ≥ 80th percentile; programmatic share 60%; origin max 60%; budget-at-risk max 20%.')

    const unknown = bookSummary(book, 'ledger')
    expect(unknown.label).toBe('Book — ledger')
    expect(unknown.summary).toContain('Largest open contracts')
  })

  it('book: the DOA line keeps every rung of both ladders, zero and unlimited in the policy panel words', () => {
    const governance = bookSummary(book, 'governance').summary
    expect(governance).toContain('DOA physical: Desk (buyer) ₱0 (no authority), Head of Procurement ₱320M (≈ $5M), Treasury ₱0 (no authority), CFO ₱1.6B (≈ $25.1M), Risk Committee unlimited (policy-bound); derivative: Desk (buyer) ₱0 (no authority), Head of Procurement ₱0 (no authority), Treasury ₱320M (≈ $5M), CFO ₱1.6B (≈ $25.1M), Risk Committee unlimited (policy-bound).')
    const ladder = lineStarting(governance, 'Policy v1')!
    for (const l of book.policy.limits) expect(ladder.split(`${l.ladder === 'physical' ? 'DOA physical' : 'derivative'}: `)[1]).toContain(l.persona === 'desk' ? 'Desk (buyer)' : l.persona === 'cfo' ? 'CFO' : l.persona === 'treasury' ? 'Treasury' : l.persona === 'head_procurement' ? 'Head of Procurement' : 'Risk Committee')
  })

  it("book: who executed the hedges comes from the rows' executedVia, never a fixed treasury clause", () => {
    expect(bookSummary(book, 'positions').summary).toContain('all via SMC (group treasury); 7 suppliers')
    const mixed = bookSummary({ ...book, hedges: book.hedges.map((h, i) => ({ ...h, executedVia: (['SMC', 'SMC', 'bank', 'broker', 'SMC'] as const)[i] })) }, 'positions').summary
    expect(mixed).toContain('none hedge-accounted (PFRS 9: MTM through P&L), 3 via SMC (group treasury), 1 via bank, 1 via broker; 7 suppliers')
    expect(mixed).not.toContain('executed through group treasury')
    const bank = bookSummary({ ...book, hedges: book.hedges.map((h) => ({ ...h, executedVia: 'bank' as const })) }, 'positions').summary
    expect(bank).toContain('all via bank; 7 suppliers')
    expect(bookSummary({ ...book, hedges: [] }, 'positions').summary).toContain('₱11.4B; no hedges; 7 suppliers')
  })

  it('figures take the same format call the page makes, so the canonical number check sees one value', () => {
    const o = procurementOverviewSummary(overview).summary
    const c = overview.rows[0].lines[0].coverage!
    const pct0 = (v: number | null) => fmtPct(v == null ? null : v / 100, 0)
    // Coverage levels: the page's coverageText / pctText path (fmtPct over the fraction, 0 dp).
    expect(o).toContain(`cover ${pct0(c.next3mPriceProtectedPct)} / ${pct0(c.next12mPriceProtectedPct)}`)
    expect(o).not.toContain('79.8%')
    // The same rounding path matters: 56.5 / 100 × 100 lands below 56.5 in floating point, so the page prints 56% where fmtNum(56.5, 0) would print 57.
    const half = procurementOverviewSummary({ ...overview, rows: [{ ...overview.rows[0], lines: [{ ...overview.rows[0].lines[0], coverage: { ...c, next3mPriceProtectedPct: 56.5 } }] }] }).summary
    expect(half).toContain(`cover ${fmtPct(56.5 / 100, 0)} / `)
    expect(fmtPct(56.5 / 100, 0)).toBe('56%')
    expect(`${fmtNum(56.5, 0)}%`).toBe('57%')
    // Tonnage the page shows in kt keeps fmtKt's decimals; the national share keeps the panel's 1 dp.
    expect(o).toContain(`P50 ${fmtKt(overview.rows[0].requirement12m.p50)} `)
    const r = requirementsSummary(requirements).summary
    expect(r).toContain(`= ${fmtPct(requirements.nationalShare[0].sharePct / 100, 1)}`)
    expect(r).toContain(`Q1–Q4 ${requirements.priors[1].quarters!.map((x) => fmtNum(x, 3)).join('/')}`)
    // Book: pool corn-equivalent, hedge tonnes and approval volumes in kt (book-tabs fmtKt), supplier share and OTIF at 0 dp, hard rules at 0 dp, the policy FX rate at 3 dp.
    const coverage = bookSummary(book, 'coverage').summary
    const pool = book.pool!.cells[0]
    expect(coverage).toContain(`${pool.month} ${pct0(pool.pct)} (${fmtKt(pool.cornEquivalentCoveredT)} of ${fmtKt(pool.cornEquivalentReqT)})`)
    const positions = bookSummary(book, 'positions').summary
    expect(positions).toContain(`${fmtKt(book.hedges[0].tonnes)} delta-adjusted`)
    expect(positions).toContain(`${book.suppliers[0].name} ${fmtPct(book.suppliers[0].volumeShare12m, 0)}, 7 contracts, OTIF ${fmtPct(book.suppliers[0].otif, 0)}`)
    expect(bookSummary(book, 'approvals').summary).toContain(`($14.2M), ${fmtKt(book.approvals[0].volumeT)}, requires CFO`)
    const governance = bookSummary(book, 'governance').summary
    expect(governance).toContain(`programmatic share ${fmtPct(book.policy.policy.hardRules.programmaticShare, 0)}`)
    expect(governance).toContain(`USD equivalents at ${fmtNum(book.policy.fxRate, 3)} `)
  })

  it('book: an unseeded database names the seed command instead of zero positions', () => {
    const s = bookSummary(
      { ...book, contracts: [], hedges: [], inventory: [], suppliers: [], ladders: [], pool: null, mtm: [], basis: [], approvals: [], audit: { rows: [], verify: null }, demo: { db: 'data/gold.db', seeded: false }, provenance: { source: 'proc_contracts', asOf: null, modeled: false, note: 'Fictional book, never a statement about the client positions' } },
      'positions',
    )
    const rows = s.summary.split('\n')
    expect(rows[0]).toBe('DEMO book (data/gold.db, not seeded): fictional, never a statement about the client positions.')
    expect(rows[3]).toBe('No book rows: run DB_PATH=data/demo.db npm run proc:seed-demo (Fictional book, never a statement about the client positions).')
    expect(rows).toHaveLength(4)
    expect(s.summary).not.toContain('Positions:')
  })

  it('digests are stable for equal input (no wall-clock text)', () => {
    expect(summaryDigest(procurementOverviewSummary(structuredClone(overview)).summary)).toBe(summaryDigest(procurementOverviewSummary(overview).summary))
    expect(summaryDigest(requirementsSummary(structuredClone(requirements)).summary)).toBe(summaryDigest(requirementsSummary(requirements).summary))
    expect(summaryDigest(bookSummary(structuredClone(book), 'coverage').summary)).toBe(summaryDigest(bookSummary(book, 'coverage').summary))
    expect(summaryDigest(bookSummary(book, 'coverage').summary)).not.toBe(summaryDigest(bookSummary(book, 'approvals').summary))
  })

  it('a null-heavy view reads n/a, never NaN, undefined or null', () => {
    const row = overview.rows[0]
    const bareOverview = procurementOverviewSummary({
      ...overview,
      rows: [{ ...row, lines: [{ ...row.lines[0], p50T: null, derivationId: null, coverage: null, budgetPhpT: null, landed: null }], requirement12m: { p10: 0, p50: 0, p90: 0, derivationId: null, state: 'modeled' }, ppvYtdPhp: null, cfar95Php: null, nextAction: null }],
      totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null },
      fx: { ...overview.fx, bspRate: null, bspDate: null, budgetRate: null, budgetDerivationId: null, forward12m: null },
      regime: { enso: { ...overview.regime.enso, oni: null, roni: null, asOf: null }, flags: [] },
      alerts: [],
    }).summary
    expect(bareOverview).toContain('PPV YTD n/a; CFaR95 n/a. Yellow corn: no requirement model.')
    expect(bareOverview).toContain('Totals: requirement n/a; 12-month spend n/a; PPV YTD n/a (adverse-positive); CFaR95 n/a; earnings at risk n/a (derivative book).')
    expect(bareOverview).toContain('FX: BSP n/a (n/a); budget rate n/a MODELED; 12M forward n/a')
    expect(bareOverview).toContain('Regime: ENSO El Niño · very strong (ONI n/a, RONI n/a, as of n/a')
    expect(bareOverview).toContain('flags: none.')
    noHoles(bareOverview)

    const bareRequirements = requirementsSummary({
      ...requirements,
      cells: [],
      priors: [{ ...requirements.priors[0], quarters: null, months: null, halves: null, source: { name: 'analyst', url: null, date: null } }],
      drivers: [{ ...requirements.drivers[0], points: [] }],
      coefficients: [{ ...requirements.coefficients[0], range: null, askSmcQuestion: null }],
      scorecard: [{ line: 'corn', horizonQ: 1, wape: null, bias: null, maseVsSeasonalNaive: null, coverage80: null, nOrigins: 0 }],
      scoredQuarters: 1,
      overrides: [{ ...requirements.overrides[0], note: null, fvaPp: null }],
      nationalShare: [{ ...requirements.nationalShare[0], scalePrior: null, derivationId: null, nationalSource: { name: 'USDA', url: null, date: null } }],
      override: { allowed: true, blockedReason: null },
      provenance: { source: 'proc_requirements', asOf: null, modeled: true },
    }).summary
    expect(bareRequirements).toContain('No requirement cells: run DB_PATH=data/demo.db npm run proc:seed-demo.')
    expect(bareRequirements).toContain('Corn Q1 WAPE n/a, bias n/a, MASE vs seasonal naive n/a, coverage80 n/a, n 0')
    expect(bareRequirements).toContain('no profile (analyst)')
    expect(bareRequirements).toContain('no points')
    expect(bareRequirements).toContain('Override: allowed for Desk (buyer).')
    noHoles(bareRequirements)

    const ladder = book.ladders[0]
    const bareBook = bookSummary(
      {
        ...book,
        contracts: [{ ...book.contracts[0], valueUsd: null, valuePhp: null, supplier: null, supplierId: null }],
        hedges: [{ ...book.hedges[0], tonnes: null, notionalUsd: null, mark: null, mtmUsd: null, mtmPhp: null }],
        inventory: [{ ...book.inventory[0], avgCostPhpT: null }],
        suppliers: [{ ...book.suppliers[0], volumeShare12m: null, otif: null }],
        ladders: [{ ...ladder, cells: [], summary: { next3mPriceProtectedPct: null, next12mPriceProtectedPct: null, next12mVolumeSecuredPct: null, derivativeSharePct: null, daysOfCover: null, breaches: 0 } }],
        pool: null,
        mtm: [{ ...book.mtm[0], varianceSplit: null }],
        basis: [{ ...book.basis[0], dates: [], local: [], reference: [] }],
        approvals: [{ ...book.approvals[0], notionalUsd: null, volumeT: null, decidedBy: null, blockedReason: null }],
        audit: { rows: [], verify: null },
        policy: { ...book.policy, fxRate: null, limits: [], note: null },
        provenance: { source: 'book', asOf: null, modeled: false },
      },
      'coverage',
    ).summary
    expect(bareBook.startsWith('DEMO book (data/demo.db): fictional')).toBe(true)
    expect(bareBook).toContain('1 contract (1 shipped) for 35.0 kt, n/a (1 unpriced)')
    expect(bareBook).toContain('Corn n/a / n/a (0 months in corridor)')
    expect(bareBook).toContain('Cover detail: Corn volume secured 12m n/a, derivatives n/a, n/a days of cover.')
    expect(bareBook).toContain('audit 0 rows, chain not verified')
    expect(bareBook).toContain('Feed-energy pool: not served.')
    expect(bareBook).toContain('Corn no split')
    expect(bareBook).toContain('local n/a vs reference n/a, spread n/a (n/a)')
    expect(bookSummary({ ...book, audit: { rows: book.audit.rows, verify: { ok: false, rows: 7, brokenAt: 4, head: null } } }, 'governance').summary).toContain('chain BROKEN at row 4 (7 rows)')
    expect(bookSummary({ ...book, policy: { ...book.policy, fxRate: null, limits: [] } }, 'governance').summary).toContain('USD equivalents at n/a (Budget rate (12M forward strip, Modeled)). DOA physical: none; derivative: none.')
    noHoles(bareBook)
  })

  it('a live-sized caveat note is budgeted to whole caveats plus a count, so the figures after it survive on every page and tab', () => {
    expect(utf8(LONG_NOTE)).toBeGreaterThan(2500)
    const o = procurementOverviewSummary({ ...overview, provenance: { ...overview.provenance, note: LONG_NOTE } }).summary
    const notes = lineStarting(o, 'Notes: ')!
    expect(notes).toMatch(/^Notes: Caveat 1: .* · Caveat 2: .* · \+28 more caveats$/)
    expect(notes.length).toBeLessThan(360)
    expect(o).not.toContain('[truncated]')
    for (const prefix of ['- Corn: ', '- Barley: ', 'Totals: requirement 3,160.0 kt', 'FX: BSP 63.143', 'Regime: ENSO', 'Alerts: 8 open']) expect(o).toContain(prefix)
    expect(o).toMatch(/; \+4 more alerts\.$/)

    const longBook = { ...book, provenance: { ...book.provenance, note: LONG_NOTE } }
    const detail: Record<string, string> = { positions: 'Largest open contracts: DEMO-CT-0004', coverage: 'Feed-energy pool (corn-equivalent: Corn + Feed wheat): 2026-11 93%', approvals: 'Approval rows (actions as Desk (buyer)): #1 Corn 60,000 t', governance: 'Hard rules: cap at P10 (never overridable)' }
    const sizes = new Set<number>()
    for (const t of BOOK_TABS) {
      const s = bookSummary(longBook, t.tab).summary
      expect(s).not.toContain('[truncated]')
      expect(lineStarting(s, 'Notes: ')).toMatch(/ · \+28 more caveats$/)
      expect(s).toContain(detail[t.tab])
      expect(s).toContain('audit 7 rows, chain verified over 7 rows.')
      sizes.add(utf8(s))
    }
    expect(sizes.size).toBe(BOOK_TABS.length)

    const r = requirementsSummary({ ...requirements, provenance: { ...requirements.provenance, note: LONG_NOTE } }).summary
    expect(lineStarting(r, 'Notes: ')).toMatch(/ · \+28 more caveats$/)
    expect(r).toContain('Override: not allowed')
    expect(r).not.toContain('[truncated]')

    // One caveat longer than the whole budget is cut, never dropped; a single short caveat is whole.
    const one = procurementOverviewSummary({ ...overview, provenance: { ...overview.provenance, note: 'y'.repeat(900) } }).summary
    expect(lineStarting(one, 'Notes: ')).toMatch(/^Notes: y{299}…$/)
    expect(lineStarting(procurementOverviewSummary(overview).summary, 'Notes: ')).toBe('Notes: DEMO personas are asserted, never authenticated')
  })

  it('composed with a layout layer that fills its reserve, every summary digests within the analyst cap, so the client and server digests agree', () => {
    expect(PAGE_SUMMARY_MAX_BYTES.group).toBe(ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.group)
    expect(PAGE_SUMMARY_MAX_BYTES.asset).toBe(ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.asset)
    // A byte cap bounds characters too: the summaries.ts character clip can never be the binding one.
    expect(PAGE_SUMMARY_MAX_BYTES.group).toBeLessThanOrEqual(SUMMARY_MAX_CHARS)
    const pages: [SummaryScope, { label: string; summary: string }][] = [
      ['group', procurementOverviewSummary(overview)],
      ['asset', requirementsSummary(requirements)],
      ...BOOK_TABS.map((t): [SummaryScope, { label: string; summary: string }] => ['group', bookSummary(book, t.tab)]),
      ['group', bookSummary({ ...book, approvals: Array.from({ length: 60 }, (_, i) => ({ ...book.approvals[0], id: i + 1, title: `${book.approvals[0].title} ₱₱₱ ${'−'.repeat(40)}` })) }, 'approvals')],
    ]
    for (const [scope, page] of pages) {
      expect(utf8(page.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES[scope])
      expect(utf8(resolvedWith(scope, page))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
    }
  })

  // 64 bytes: the seed's five hedge rows leave the Positions tab 84 B under the group budget in this worst case.
  const HEADROOM = 64
  it('worst-case live inputs (3 KB note, eight long alerts, six long flags) keep at least 64 bytes of headroom under the page budget', () => {
    const alerts = Array.from({ length: 8 }, (_, i) => ({ ...overview.alerts[0], id: i + 1, text: `Corn ${2027 + i}-01: price-protected ${10 + i} % vs minimum 90 % after the latest mark, with a long tail of detail`.padEnd(125, '.') }))
    const flags = Array.from({ length: 6 }, (_, i) => ({ ...overview.regime.flags[0], id: `f${i}`, label: `Flag ${i}`, detail: 'A regime flag detail sentence that runs on for a while to test the budget' }))
    const o = procurementOverviewSummary({ ...overview, alerts, regime: { ...overview.regime, flags }, provenance: { ...overview.provenance, note: LONG_NOTE } }).summary
    expect(o).not.toContain('[truncated]')
    expect(utf8(o)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.group - HEADROOM)
    expect(o).toMatch(/; \+6 more alerts\.$/)
    expect(lineStarting(o, 'Regime: ')).toMatch(/; \+5 more flags\.$/)
    for (const t of BOOK_TABS) {
      const s = bookSummary({ ...book, provenance: { ...book.provenance, note: LONG_NOTE } }, t.tab).summary
      expect(s).not.toContain('[truncated]')
      expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.group - HEADROOM)
    }
  })

  it('an oversized view is cut on a character boundary within its reserved byte budget, with the prefixes kept', () => {
    const big = bookSummary({ ...book, approvals: Array.from({ length: 60 }, (_, i) => ({ ...book.approvals[0], id: i + 1, title: `${book.approvals[0].title} ₱₱₱ ${'−'.repeat(40)}` })) }, 'approvals')
    expect(utf8(big.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.group)
    expect(utf8(big.summary)).toBeGreaterThan(PAGE_SUMMARY_MAX_BYTES.group - 4)
    expect(big.summary.endsWith('…[truncated]')).toBe(true)
    expect(big.summary).not.toContain('�')
    expect(big.summary.split('\n')[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
  })
})
