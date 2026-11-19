import { describe, expect, it } from 'vitest'
import { ANALYST_LIMITS, summaryDigest } from '@shared/analyst'
import { DRIVER_POINTS_MAX, driverIdsFor, driverNotes, driverOf } from '@shared/procurement/drivers'
import { procSeries } from '@shared/procurement/series'
import { TIER_LABEL, type CoverageCell, type Derivation, type ProcCommodityId } from '@shared/procurement'
import type { BookView, CommitteeReportView, FanView, LadderView, LeaderboardRow, OutlookView, ProcOverview, RecommendationView, RequirementsView, SkillCell, SkillGrid, StrategyView } from '@shared/procurement-views'
import type { AssetId } from '@shared/universe'
import { monthLabel } from '../../charts/procurement-util'
import { fmtKt, fmtNum, fmtPct, fmtPerTonne } from '../../design/format'
// The report view's source as text (vite's ?raw), never imported as code: the client copy of its note
// heads is checked against the server's without pulling server modules into the client's graph.
import reportViewSource from '../../../server/procurement/report.ts?raw'
import fixture from '../procurement/__fixtures__/smc-demo.json'
import { BOOK_TABS, OUTLOOK_TABS, STRATEGY_TABS } from '../procurement/tabs'
import { resolveContext, type RegistryEntry } from './context'
import { SUMMARY_MAX_CHARS } from './summaries'
import {
  COMMITTEE_LABEL,
  COMMITTEE_SUMMARY_MAX_BYTES,
  DERIVATION_RESERVE_BYTES,
  LAYOUT_RESERVE_BYTES,
  NO_GROUP_MARK,
  PAGE_SUMMARY_MAX_BYTES,
  PPV_EMPTY_SENTENCE,
  bookSummary,
  committeeSixNumbers,
  committeeSummary,
  derivationLabel,
  derivationSummary,
  exposureFigures,
  isDemoReport,
  outlookSummary,
  procurementOverviewSummary,
  REPORT_NOTE_HEADS,
  reportNoteHead,
  reportNotes,
  reportNotesUnder,
  reportReasonHeads,
  reportWindow,
  requirementsSummary,
  scorecardReason,
  sharedRunOf,
  skillContext,
  skillVerdict,
  strategySummary,
  undated,
  type SummaryScope,
} from './summaries-procurement'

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

/**
 * The resolved context AiAnalyst digests: a layout entry whose wrapper is exactly the reserve, then the page entry, then
 * — while a derivation drawer is open — the drawer's entry, registered after the page (the registry orders pages by seq).
 */
function resolvedWith(scope: SummaryScope, page: { label: string; summary: string }, drawer?: { label: string; summary: string }): string {
  const wrapper = utf8('[Commodity Procurement]\n') + utf8('\n\n') + utf8(`[${page.label}]\n`)
  const layout: RegistryEntry = { id: 'layout', layer: 'layout', seq: 1, label: 'Commodity Procurement', summary: 'x'.repeat(LAYOUT_RESERVE_BYTES[scope] - wrapper) }
  const entry: RegistryEntry = { id: 'page', layer: 'page', seq: 2, label: page.label, summary: page.summary }
  const open: RegistryEntry[] = drawer ? [{ id: 'drawer', layer: 'page', seq: 3, label: drawer.label, summary: drawer.summary }] : []
  return resolveContext([layout, entry, ...open], { label: '', summary: '' }).summary
}

/** A derivation at the drawer's worst case: thirteen inputs each from its own source, a long formula, an override, the scale prior, the horizon band and the Ask SMC question. */
const bigDerivation: Derivation = {
  id: 'fx_budget_rate',
  label: 'Budget USD/PHP (12-month forward-strip average) — a long label as the server could write it for a derived figure',
  value: 63.6507,
  unit: '₱/$',
  low: 63.171,
  high: 64.111,
  formula: `Mean of the 1M…12M USD/PHP forward mids of the 2026-11-06 strip (${Array.from({ length: 40 }, (_, i) => (63.171 + i / 100).toFixed(3)).join(', ')}) = 63.6507; a tenor the strip lacks is interpolated`,
  inputs: Array.from({ length: 13 }, (_, i) => ({ anchorId: `fx_fwd_m${i}`, label: `${i}M forward mid of the indicative strip`, value: 63.17 + i / 10, unit: '₱/$', tier: 'C' as const, source: { name: `FXEmpire indicative mids, tenor ${i} (indicative, not a dealer quote)`, url: null, date: '2026-11-06' } })),
  sources: [{ name: 'BSP weighted average (USDPHP_BSP)', url: null, date: '2026-11-11' }],
  confidence: 'B',
  askSmc: true,
  askSmcQuestion: 'Which forward points does group treasury book the budget at, and on which day of the month?',
  override: { value: 63.5, at: '2026-11-10T08:00:00Z', note: 'Treasury books the budget at the October strip average', persona: 'cfo' },
  scalePrior: { low: 60, high: 66, unit: '₱/$', note: 'the range of the year’s spot' },
  horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 },
}

describe('procurement page summaries (pure)', () => {
  it('overview: MODELED and DEMO PERSONA prefixes first, then one row per asset with the cockpit figures as the page formats them', () => {
    const s = procurementOverviewSummary(overview)
    const rows = s.summary.split('\n')
    expect(s.label).toBe('Procurement overview')
    expect(rows[0]).toBe('MODELED volumes (client override where flipped): an overridden figure reads CLIENT FIGURE.')
    expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(rows[2]).toBe('Procurement overview as of today (cover: price-protected % of P50, 3m / 12m); demo book data/demo.db (fictional).')
    expect(rows[3]).toBe('Notes: DEMO personas are asserted, never authenticated')
    // A single-line asset is one merged row like the page's: cover and landed cost follow the policy status.
    expect(s.summary).toContain('- Corn: requirement 12m P50 1,080.0 kt (P10–P90 903.7 kt – 1,201.9 kt) MODELED; policy below minimum; cover 80% / 49%, 3 breaches, landed ₱21,968 /t vs budget ₱21,400 /t (+2.7%, US, 9 MODELED legs); PPV YTD −₱238M; CFaR95 ₱3.3B; next: Layer 12,000 t for Mar-2027')
    expect(s.summary).toContain('- Wheat: requirement 12m P50 1,020.0 kt (P10–P90 904.8 kt – 1,135.0 kt) MODELED; policy in band; PPV YTD −₱94M')
    expect(s.summary).toContain('Lines: Milling wheat P50 620.0 kt MODELED, in band, cover 93% / 93%, landed ₱23,900 /t vs budget ₱23,300 /t (+2.6%, AU, 3 MODELED legs); Feed wheat P50 400.0 kt MODELED, in band, cover 81% / 81%')
    expect(s.summary).toContain('Ethanol (bought-in, Ginebra): Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes.')
    // the next action as a brief (A3): the run's sentence up to its first ';', closed once
    expect(s.summary).toContain('- Barley: requirement 12m P50 100.0 kt (P10–P90 88.7 kt – 111.4 kt) MODELED; policy capped at P10; cover 97% / 97%, 1 breach, landed ₱41,500 /t vs budget ₱40,800 /t (+1.7%, EU, 3 MODELED legs); PPV YTD −₱28M; CFaR95 ₱207.2K; next: Crop-year contract fixed 97 %.')
    expect(s.summary).not.toContain('..')
    expect(s.summary).toContain('Totals: requirement 3,160.0 kt; 12-month spend ₱73B; PPV YTD −₱412M (adverse-positive); CFaR95 ₱3.3B; earnings at risk ₱101.7M (derivative book).')
    expect(s.summary).toContain('FX: BSP 63.143 (2026-11-06); budget rate 63.65 MODELED; 12M forward 64.111; BSP weighted average (USDPHP_BSP); budget = 12M forward strip (Modeled).')
    // the strip's four flags, whole
    expect(s.summary).toContain('Regime: ENSO El Niño · very strong (ONI 2.46, RONI 1.97, as of 2026-10-31, NOAA CPC ONI / RONI, ASO 2026); flags: EO 129 — Corn MAV 500 kt at the 5 % in-quota rate, 2026 only; EO 62 cliff — Reduced rice and corn tariff schedule ends 2029-01-01; ASF vaccine — Commercial rollout started 2026-09-02: hog restocking ahead; Peso record — USD/PHP 64.17 on 2026-10-27.')
    // A3: the open alerts above the regime, as the panel lists them — by severity, every one of this set whole
    const alerts = rows.findIndex((r) => r.startsWith('Alerts: '))
    expect(rows[alerts]).toBe('Alerts: 8 open in all — 5 breach (off policy), 2 watch, 1 info (watch and info are not breaches), as the panel lists them (most severe first; 5 of each before its "Show all"):')
    expect(rows[alerts + 1]).toBe(
      '- Breach (5): Corn Jan-2027: price-protected 51.5 % vs minimum 90 %; Corn Apr-2027: price-protected 14 % vs minimum 50 % — DEMO-APR-0001 (60 kt) awaits the CFO; Corn Jul-2027: price-protected 10 % vs minimum 25 % (P10 cap 25 % below the 30 % band minimum) (client plan: mill turnaround); Malt Dec-2026: price-protected 99.3 % above the P10 cap 95 %; Open book: probability of exceeding budget 56.8 % vs the 20 % limit (budgetAtRiskMax); corn drives it.',
    )
    expect(rows[alerts + 2]).toMatch(/^- Watch \(2\): Malt Nov-2026: the band asks 100 %, the P10 cap \(95 %\) wins — corridor 95–95 %; COT delayed to Mon 16-Nov/)
    expect(rows[alerts + 3]).toBe('- Info (1): EO 129: corn MAV 500 kt at 5 % in-quota applies to 2026 only — the 2027 allocation is pending.')
    expect(rows[alerts + 4].startsWith('Regime: ')).toBe(true)
    expect(rows.at(-1)!.startsWith('Regime: ')).toBe(true)
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('overview: a long live alert set is listed as the panel shows it — the first five of each severity whole, the rest named by kind and line with their months — and a line off its corridor on both sides says both spans (A3, A13)', () => {
    const at = (i: number, over: Partial<ProcOverview['alerts'][number]>): ProcOverview['alerts'][number] => ({ ...overview.alerts[0], id: 100 + i, ...over })
    const months = ['2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11']
    const below = months.map((m, i) => at(i, { kind: 'coverage_below_min', severity: 'breach', commodity: 'malt', month: m, text: `Barley malt ${m}: price-protected 0.0 % of P50 is below the 60.0 % minimum of the band — 5,629 t to fix` }))
    const sbm = ['2027-01', '2027-02', '2027-03'].map((m, i) => at(20 + i, { kind: 'coverage_below_min', severity: 'breach', commodity: 'soymeal', month: m, text: `Soybean meal ${m}: price-protected 0.0 % of P50 is below the minimum — 47,692 t to fix` }))
    const above = ['2026-11', '2026-12', '2027-01'].map((m, i) => at(30 + i, { kind: 'coverage_above_max', severity: 'watch', commodity: 'malt', month: m, text: `Barley malt ${m}: price-protected 99.3 % is above the 95.0 % maximum` }))
    const mark = 'Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of'
    const barley = overview.rows.find((r) => r.asset === 'barley')!
    const v: ProcOverview = { ...overview, alerts: [...below, ...sbm, ...above], rows: overview.rows.map((r) => (r === barley ? { ...r, policyStatus: 'above_max', lines: r.lines.map((l) => ({ ...l, policyStatus: 'above_max' as const })) } : r)), provenance: { ...overview.provenance, note: mark } }
    const s = procurementOverviewSummary(v).summary
    const rows = s.split('\n')
    expect(rows).toContain('Alerts: 16 open in all — 13 breach (off policy), 3 watch (watch and info are not breaches), as the panel lists them (most severe first; 5 of each before its "Show all"):')
    const breach = rows.find((r) => r.startsWith('- Breach (13): '))!
    // five whole, then the rest by kind and line with their month spans
    expect(breach.split('; ').filter((x) => x.includes('5,629 t to fix'))).toHaveLength(5)
    expect(breach).toMatch(/; \+8 more — below the minimum: Malt 5 \(Jul ’27 – Nov ’27\), SBM 3 \(Jan ’27 – Mar ’27\)\.$/)
    expect(rows.find((r) => r.startsWith('- Watch (3): '))).toContain('Barley malt 2026-11: price-protected 99.3 % is above the 95.0 % maximum')
    // A13: the malt row says both sides, in the alerts' months
    expect(s).toContain('- Barley: requirement 12m P50 100.0 kt (P10–P90 88.7 kt – 111.4 kt) MODELED; policy above maximum — above the maximum Nov ’26 – Jan ’27, below the minimum Feb ’27 – Nov ’27 (open alerts); cover 97% / 97%')
    // a line off its corridor on one side only keeps its one word
    expect(s).toContain('- Soybean meal: requirement 12m P50 590.0 kt (P10–P90 523.4 kt – 656.6 kt) MODELED; policy in band; ')
    // A16: the job that raised the alerts in words, never its id
    expect(lineStarting(s, 'Notes: ')).toBe('Notes: Alerts are the live open set the latest daily mark job raised, not filtered to the as-of')
    expect(s).not.toContain('procurement.mark')
    expect(s).not.toContain('[truncated]')
    expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.group)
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
    // N12: the seed remedy in the server's words — an empty database prints no operator command
    expect(s.summary).toContain('No requirement rows: No requirements yet: seed the demo book (an operator step, demo database only) or enter plan volumes')
    expect(s.summary).not.toMatch(/npm run|DB_PATH=/)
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
    expect(s.label).toBe('Requirements — Corn · Plan')
    expect(s.summary.split('\n')[0].startsWith('MODELED requirements (client plan where flipped)')).toBe(true)
    expect(s.summary).toContain('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(s.summary).toContain('lines Corn; 12 months 2026-12 → 2027-11 of 12 served; tab Plan.')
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
    // two of the corn line's six series are served: the Drivers line ends with the view's own sentence for the other four,
    // its remedy said as where the fix lives (A16), never the command and the job id
    expect(lineStarting(s.summary, 'Drivers: ')).toMatch(/monthly; not shown: Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; ENSO ONI — refresh the procurement data \(Data Center › Jobs\)\.$/)
    expect(s.summary).not.toMatch(/npm run|procurement\.data\.refresh/)
    expect(s.summary).toContain('Demand scorecard: track record building — 0 quarters scored, no WAPE, bias or MASE yet.')
    expect(s.summary).toContain('Overrides: 1 — Imported share of corn 0.300 share → 0.350 share by CFO on 2026-11-04 (Imports will carry 35 % with the El Niño harvest), FVA not scored.')
    expect(s.summary).toContain('Override: not allowed — Only the CFO or the Head of Procurement may override a modeled figure.')
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('requirements, Plan tab (A5): one line per business-unit row of the matrix with its twelve monthly P50s and the P10–P90 band at the first and last month, the All-units row; the Drivers tab keeps its content without the matrix', () => {
    const months = requirements.months.slice(0, 12)
    const kt1 = (v: number) => fmtNum(v / 1000, 1)
    const plan = requirementsSummary(requirements, 'plan').summary
    const head = lineStarting(plan, 'Plan matrix on screen ')!
    expect(head).toBe('Plan matrix on screen (P50 per business unit and month in kt; P10–P90 at the first and last month; 12 months 2026-12 → 2027-11):')
    for (const bu of ['bmeg', 'magnolia'] as const) {
      const label = bu === 'bmeg' ? 'B-MEG · Corn' : 'Magnolia · Corn'
      const row = lineStarting(plan, `- ${label} `)!
      const cells = months.map((m) => requirements.cells.find((c) => c.bu === bu && c.month === m && c.line === 'corn')!)
      // every month in the matrix's own order and figure, a client plan cell marked where it sits
      expect(row).toContain(`: ${cells.map((c, i) => `${['Dec ’26', 'Jan ’27', 'Feb ’27', 'Mar ’27', 'Apr ’27', 'May ’27', 'Jun ’27', 'Jul ’27', 'Aug ’27', 'Sep ’27', 'Oct ’27', 'Nov ’27'][i]} ${kt1(c.p50)}${c.state === 'client' ? ' CLIENT FIGURE' : ''}`).join(', ')}; `)
      expect(row).toContain(`P10–P90 Dec ’26 ${fmtKt(cells[0].p10)} – ${fmtKt(cells[0].p90)}, Nov ’27 ${fmtKt(cells[11].p10)} – ${fmtKt(cells[11].p90)}.`)
      expect(row).toContain(`MODELED, 12 months ${fmtKt(cells.reduce((s, c) => s + c.p50, 0))}: `)
    }
    expect(lineStarting(plan, '- All units, 12 months 1,080.0 kt: Dec ’26 ')).toBeDefined()
    expect(plan).toContain('Jul ’27 67.5 CLIENT FIGURE')
    // the Plan tab's panels come first, the Drivers tab's after them
    expect(plan.indexOf('Plan matrix on screen')).toBeLessThan(plan.indexOf('Override: '))
    expect(plan.indexOf('Override: ')).toBeLessThan(plan.indexOf('Drivers: '))
    const drivers = requirementsSummary(requirements, 'drivers')
    expect(drivers.label).toBe('Requirements — Corn · Drivers')
    expect(drivers.summary).toContain('; tab Drivers.')
    expect(drivers.summary).not.toContain('Plan matrix')
    for (const prefix of ['Seasonality priors: ', 'Coefficients: ', 'Drivers: ', 'Demand scorecard: ', 'Overrides: ', 'Override: ']) expect(lineStarting(drivers.summary, prefix)).toBeDefined()
    // the default tab is the Plan tab (the index route)
    expect(requirementsSummary(requirements).summary).toBe(plan)
    expect(summaryDigest(plan)).not.toBe(summaryDigest(drivers.summary))
    noHoles(plan)
  })

  describe('requirements: the driver sentences of a BFF-shaped view', () => {
    /** The view's remedy ('run npm run proc:data (Data Center → Jobs → procurement.data.refresh)') as the summary says it (A16). */
    const FIX = 'refresh the procurement data (Data Center › Jobs)'
    const SCORE = 'Track record building (demand): no demand forecast is stored yet to score against actual offtake'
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
      // N12: the seed command said in the server's words
      expect(bare).toContain(`No requirement cells: No requirements yet: seed the demo book (an operator step, demo database only) or enter plan volumes · ${SCORE}.`)
      expect(bare).not.toMatch(/npm run|DB_PATH=/)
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
      expect(rows[2]).toBe(`Book as of today; tab on screen: ${t.label}.`)
      expect(rows[3]).toBe('Notes: Fictional book, never a statement about the client positions')
      expect(s.summary).toContain('Positions: 21 contracts (')
      expect(s.summary).toContain('for 645.8 kt, ₱11.4B; ')
      expect(s.summary).toMatch(/5 hedges \((4 open, 1 draft|1 draft, 4 open)\), none hedge-accounted \(PFRS 9: MTM through P&L\), all via SMC \(group treasury\); 7 suppliers; stock on hand 229,914 t over 6 counts\./)
      expect(s.summary).toContain('Coverage (price-protected % of P50, next 3m / 12m): Corn 80% / 49% (2 below minimum, 1 capped at P10 of 11 months); Milling wheat 93% / 93% (2 months in corridor)')
      expect(s.summary).toContain('Malt 97% / 97% (2 capped at P10 of 2 months)')
      expect(s.summary).toContain('MTM against budget, cost sign (negative = cost below budget, favourable; a hedge gain lowers the cost and reads negative): Corn net +₱218.8M adverse (physical +₱224.7M adverse, hedges realised −₱12.4M (a gain), open hedge MTM +₱6.5M (a loss)); Milling wheat net +₱31.1M adverse (physical +₱28.8M adverse, hedges realised ₱0, open hedge MTM +₱2.3M (a loss)); Feed wheat net +₱15M adverse (all physical)')
      expect(s.summary).toContain('SBM net +₱35.8M adverse (physical +₱36M adverse, hedges realised +₱3.1M (a loss), open hedge MTM −₱3.3M (a gain))')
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
    expect(positions).toContain('Largest open contracts, price terms: DEMO-CT-0004 Corn 62.0 kt US CFR, ZCK27 + $48/t CFR, fixed 100 % at 452.5 ¢/bu, 2027-03, approved; DEMO-CT-0011 Corn 60.0 kt US FOB, ZCK27 + $59.5/t FOB, fixed 100 % at 450 ¢/bu, 2027-04, submitted')
    expect(positions).toContain('Stock on hand: Corn 90,000 t at avg ₱20,940 /t')
    expect(positions).not.toContain('Feed-energy pool')

    const coverage = bookSummary(book, 'coverage').summary
    // without the tab's screen (the page passes it): every line's months off the corridor, the MTM table, the pool
    expect(coverage).toContain('Lines, months off the corridor: Corn below minimum Jan ’27, Apr ’27, capped at P10 Jul ’27; Milling wheat in corridor;')
    expect(coverage).toContain('Malt capped at P10 Nov ’26 – Dec ’26')
    expect(coverage).toContain('MTM table (open book at budget vs the current landed cost): Corn budget ₱8.5B, current ₱8.7B; ')
    expect(coverage).toContain('Feed-energy pool (corn-equivalent: Corn + Feed wheat): 2026-11 93% (121.6 kt of 130.5 kt), 2026-12 90%')
    expect(coverage).toContain('Physical variance split (cost sign, negative = favourable; price / basis / freight / FX / volume): Corn +₱139.3M / +₱18M / +₱27M / +₱33.7M / +₱6.7M; Milling wheat +₱17.9M / +₱2.3M / +₱3.5M / +₱4.3M / +₱864K')
    expect(coverage).toContain('Basis: Gulf corn basis (IMF FOB − CBOT front): local $215.6 /t vs reference $171.4 /t, spread $44.2 /t (2026-11), MODELED; HRW – SRW wheat spread (KE − ZW front): local 591.30¢ vs reference 546.50¢, spread 44.80¢ (2026-11).')
    expect(coverage).not.toContain('Largest open contracts')
    expect(coverage).not.toContain('Coverage ladder on screen')

    const approvals = bookSummary(book, 'approvals').summary
    expect(approvals).toContain('Approvals on screen: filter Open, 4 of 7 rows (3 more under Closed), newest first; actions as Desk (buyer).')
    expect(approvals).toContain('- #1 Corn 60,000 t US Gulf FOB, ZCK27 + $59.5/t, Apr-2027 — submitted, physical, ₱903.8M ($14.2M), 60.0 kt, window 15 Mar 2027 → 10 Apr 2027, requires CFO, maker Desk (buyer); actions: Withdraw.')
    expect(approvals).not.toContain('#2 SBM')

    const governance = bookSummary(book, 'governance').summary
    // A2: the newest rows, highest id first, whatever order the view serves them in
    expect(governance).toContain('Audit (newest 7 of 7, newest first): #7 ')
    expect(lineStarting(governance, 'Audit (')!.indexOf('#7 ')).toBeLessThan(lineStarting(governance, 'Audit (')!.indexOf('#1 '))
    const many = { ...book, audit: { ...book.audit, rows: Array.from({ length: 34 }, (_, i) => ({ ...book.audit.rows[0], id: 34 - i })) } }
    expect(lineStarting(bookSummary(many, 'governance').summary, 'Audit (')).toMatch(/^Audit \(newest 8 of 34, newest first\): #34 .*; #27 [^#]*$/)
    expect(governance).toContain('Policy v1 (set 2026-11-01 by system: v1 seeded from DEFAULT_POLICY (proposal; calibrate with the client treasury)); USD equivalents at 63.650 (Budget rate (12M forward strip, Modeled)).')
    expect(governance).toContain('Hedge ceilings: Milling wheat 20% (disclosed, incl. physical forwards), Feed wheat 20% (disclosed, incl. physical forwards), SBM 20% (disclosed, incl. physical forwards), Corn 25% (proposal).')
    expect(governance).toContain('Hard rules: cap at P10 (never overridable); time trigger 10 business days; value trigger buy ≤ 30th / restrict ≥ 80th percentile; programmatic share 60%; origin max 60%; budget-at-risk max 20%.')

    const unknown = bookSummary(book, 'ledger')
    expect(unknown.label).toBe('Book — ledger')
    expect(unknown.summary).toContain('Largest open contracts')
  })

  it('book, Positions (A12): every contract compact — id, line, origin, tonnes, pricing, delivery month, status — and every hedge with its mark in the root’s quote, the mark said as the as-of settle', () => {
    const s = bookSummary(book, 'positions').summary
    const register = lineStarting(s, 'Contract register (id, line, origin, tonnes, pricing, delivery month, status; by shipment): ')!
    for (const c of book.contracts) expect(register).toContain(`${c.id} `)
    expect(register).toContain('DEMO-CT-0003 Corn AR 50.0 kt basis 85% fixed 2027-02 open')
    expect(register).toContain('DEMO-CT-0021 Corn BR 52.0 kt fixed 2026-12 shipped')
    expect(register).not.toContain('more contract')
    const hedges = lineStarting(s, 'Hedges (')!
    expect(hedges).toContain(`mark = the settle on or before the book's as-of (today), the spot for an FX leg, the close for a closed leg`)
    expect(hedges).toContain('DEMO-HG-0001 Corn futures ZCH27 buy 150 lots at 455.25 ¢/bu, 19.1 kt delta-adjusted, mark 441.50¢, MTM −₱6.5M, open')
    expect(hedges).toContain('DEMO-HG-0002 SBM futures ZMN27 buy 150 lots at 296.5 $/st, 13.6 kt delta-adjusted, mark $300.00, MTM +₱3.3M, open')
    expect(hedges).toContain('mark 14.43¢ (premium basis)')
    for (const h of book.hedges) expect(hedges).toContain(`${h.id} `)
    // an FX leg marks at the spot, in pesos per dollar
    const fx = bookSummary({ ...book, hedges: book.hedges.map((h) => (h.root === 'USDPHP' ? { ...h, mark: 63.143 } : h)) }, 'positions').summary
    expect(fx).toContain('notional $10M, mark 63.143 ₱/$')
    // G5: a served mark date is printed beside the mark, named for what it is — the settle, the spot or the close
    const dated = bookSummary(
      {
        ...book,
        hedges: book.hedges.map((h) =>
          h.id === 'DEMO-HG-0002' ? { ...h, mark: 333.9, markDate: '2026-11-11' } : h.root === 'USDPHP' ? { ...h, mark: 63.04, markDate: '2026-11-13' } : h.id === 'DEMO-HG-0001' ? { ...h, status: 'closed' as const, mark: 440, markDate: '2026-10-21' } : h,
        ),
      },
      'positions',
    ).summary
    expect(dated).toContain('DEMO-HG-0002 SBM futures ZMN27 buy 150 lots at 296.5 $/st, 13.6 kt delta-adjusted, mark $333.90 (settle 2026-11-11), MTM ')
    expect(dated).toContain('mark 63.040 ₱/$ (spot 2026-11-13)')
    expect(dated).toContain('mark 440.00¢ (close 2026-10-21)')
    expect(lineStarting(dated, 'Hedges (')).toContain(', each dated where the view dates it;')
    // an older server serves no date: nothing is added
    expect(hedges).not.toMatch(/\((settle|spot|close) \d{4}-\d{2}-\d{2}\)/)
    // every supplier, by share
    const suppliers = lineStarting(s, 'Suppliers (by 12-month share): ')!
    for (const x of book.suppliers) expect(suppliers).toContain(x.name)
    expect(suppliers.indexOf('Gulf Grain Trading')).toBeLessThan(suppliers.indexOf('Isabela Corn Cooperative'))
    // a register longer than its budget keeps whole contracts and counts the rest
    const big = bookSummary({ ...book, contracts: Array.from({ length: 80 }, (_, i) => ({ ...book.contracts[0], id: `DEMO-CT-${String(i).padStart(4, '0')}` })) }, 'positions').summary
    expect(lineStarting(big, 'Contract register ')).toMatch(/; \+\d+ more contracts\.$/)
    expect(big).not.toContain('[truncated]')
    noHoles(s)
  })

  it('book, Coverage & MTM (A6, A13): the line of the tab’s switch with its tiles, its ladder month by month against the corridor, the month drilled into with its linked rows; the other lines by their months off the corridor, both sides named', () => {
    const corn = book.ladders.find((l) => l.commodity === 'corn')!
    const s = bookSummary(book, 'coverage', { tab: 'coverage', line: 'corn', month: null }).summary
    expect(lineStarting(s, 'Coverage ladder on screen: Yellow corn — ')).toBe(
      `Coverage ladder on screen: Yellow corn — price-protected 3m 80%, 12m 49%; volume secured 12m 48%; derivative share 2%; 30 days of cover; breach months 3 (off policy, of ${corn.cells.length} months from Nov ’26; none over the P10 cap, the hard rule).`,
    )
    const months = lineStarting(s, 'Ladder by month (price-protected % of P50, corridor, status): ')!
    expect(months).toContain('Nov ’26 93% (90–95%) in band; ')
    expect(months).toContain('Jan ’27 52% (90–94%) below minimum; ')
    // a capped month under its floor says both: the status, then the breach the status does not say
    expect(months).toContain('Jul ’27 10% (25–25%) capped at P10 · below minimum; ')
    expect(months.split('; ')).toHaveLength(corn.cells.length)
    expect(s).toContain('No month drilled into (a month opens the contracts, hedges and stock counts linked to it).')
    expect(s).toContain('Other lines, months off the corridor: Milling wheat in corridor; ')
    expect(s).not.toContain('Other lines, months off the corridor: Corn')
    // a line switch: the asset's other line, its own tiles; the switch is named
    const feed = bookSummary(book, 'coverage', { tab: 'coverage', line: 'feed_wheat', month: null }).summary
    expect(lineStarting(feed, 'Coverage ladder on screen: ')).toMatch(/^Coverage ladder on screen: Feed wheat \(the tab's line switch: Milling wheat · Feed wheat\) — /)
    expect(feed).toContain('Other lines, months off the corridor: Corn below minimum')
    // a drilled month: its panel's figures and the rows linked to it
    const cell = corn.cells.find((c) => c.contractIds.length > 0)!
    const drilled = bookSummary(book, 'coverage', { tab: 'coverage', line: 'corn', month: cell.month }).summary
    const drill = lineStarting(drilled, 'Month drilled into on screen: ')!
    expect(drill.startsWith(`Month drilled into on screen: ${monthLabel(cell.month)}`)).toBe(true)
    for (const id of cell.contractIds) expect(drill).toContain(id)
    expect(drill).toContain(`P50 ${fmtNum(cell.r50, 0)} t `)
    expect(drill).toContain(`corridor ${fmtNum(cell.effectiveMinPct, 0)}–${fmtNum(cell.effectiveMaxPct, 0)}%`)
    // a breach the status does not say (the hedge ceiling, the P10 cap) follows it, as the ladder's hover prints it
    const ceiling = { ...corn, cells: corn.cells.map((c, i) => (i === 0 ? { ...c, breaches: ['hedge_ceiling' as const] } : c)) }
    const withCeiling = { ...book, ladders: book.ladders.map((l) => (l.commodity === 'corn' ? ceiling : l)) }
    expect(bookSummary(withCeiling, 'coverage', { tab: 'coverage', line: 'corn', month: null }).summary).toContain('Nov ’26 93% (90–95%) in band · hedge ceiling; ')
    expect(lineStarting(bookSummary(withCeiling, 'coverage', { tab: 'coverage', line: 'corn', month: corn.cells[0].month }).summary, 'Month drilled into on screen: ')).toContain(', in band · hedge ceiling, P50 ')
    // A13: a ladder above its corridor in some months and below its minimum in others says both spans
    const malt = book.ladders.find((l) => l.commodity === 'malt')!
    const mixedMalt = { ...malt, cells: [...malt.cells, { ...malt.cells[0], month: '2027-02', status: 'below_min' as const, breaches: ['below_min' as const], pct: { ...malt.cells[0].pct, priceProtected: 0 } }] }
    const mixed = bookSummary({ ...book, ladders: book.ladders.map((l) => (l.commodity === 'malt' ? mixedMalt : l)) }, 'positions').summary
    expect(mixed).toMatch(/Malt 97% \/ 97% \(2 capped at P10, 1 below minimum of 3 months; above the maximum [^;]+, below the minimum Feb ’27\)/)
    expect(bookSummary(book, 'positions').summary).toContain('Malt 97% / 97% (2 capped at P10 of 2 months)')
    // a line without a ladder says why
    expect(bookSummary(book, 'coverage', { tab: 'coverage', line: 'ethanol', month: null }).summary).toContain('Coverage ladder on screen: Ethanol (bought-in, Ginebra) — none served (no reference price: volume cover only).')
    noHoles(s)
    noHoles(drilled)
  })

  it('book, Approvals (A7): the filter on screen, each row with its decision note and window, a closed row closed with no action — never the server’s refusal — and a row kept in view after the persona acted', () => {
    const refused = { ...book, approvals: book.approvals.map((a) => (a.state === 'executed' ? { ...a, blockedReason: 'Approve is not available from executed' } : a)) }
    const all = bookSummary(refused, 'approvals', { tab: 'approvals', filter: 'all', kept: [] }).summary
    expect(all).toContain('Approvals on screen: filter All, 7 of 7 rows, newest first; actions as Desk (buyer).')
    expect(all).toContain('- #2 SBM ZMN27 futures, buy 150 lots (13,608 t), Apr–May 2027 — executed, derivative, ₱286.4M ($4.5M), 13.6 kt, window 01 Apr 2027 → 31 May 2027, requires Treasury, maker Desk (buyer), decided by CFO; CFO: "Delta cover for Apr–May SBM"; closed (executed), no action.')
    expect(all).toContain('closed (rejected), no action.')
    expect(all).toContain('closed (withdrawn), no action.')
    expect(all).not.toMatch(/not available from|no further transitions/)
    expect(all).toContain('POLICY BREACH')
    // newest first, as the table sorts
    const order = all.split('\n').filter((l) => /^- #\d+ /.test(l)).map((l) => Number(/^- #(\d+)/.exec(l)![1]))
    expect(order).toEqual([...order].sort((a, b) => b - a))
    const closed = bookSummary(refused, 'approvals', { tab: 'approvals', filter: 'closed', kept: [] }).summary
    expect(closed).toContain('Approvals on screen: filter Closed, 3 of 7 rows (4 more under Open), newest first;')
    expect(closed).not.toContain('- #1 ')
    // the row the persona just executed stays in view under Open, said as kept
    const kept = bookSummary(refused, 'approvals', { tab: 'approvals', filter: 'open', kept: [2] }).summary
    expect(kept).toContain('- #2 SBM ZMN27 futures, buy 150 lots (13,608 t), Apr–May 2027 — executed (kept in view after this session’s action), ')
    expect(kept).toContain('Approvals on screen: filter Open, 5 of 7 rows (2 more under Closed)')
    // the open actions the server computed, capitalised as the buttons
    const open = bookSummary(book, 'approvals', { tab: 'approvals', filter: 'open', kept: [] }).summary
    expect(open).toContain('— draft, ')
    expect(open).toContain('actions: Submit, Withdraw.')
    noHoles(all)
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
    expect(bookSummary(book, 'approvals').summary).toContain(`($14.2M), ${fmtKt(book.approvals[0].volumeT)}, window 15 Mar 2027 → 10 Apr 2027, requires CFO`)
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
    expect(rows[3]).toBe('No book rows: seed the demo book (an operator step, demo database only); Fictional book, never a statement about the client positions.')
    expect(s.summary).not.toMatch(/npm run|DB_PATH=/)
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
    expect(bareRequirements).toContain('No requirement cells: seed the demo book (an operator step, demo database only).')
    expect(bareRequirements).not.toMatch(/npm run|DB_PATH=/)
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
      { tab: 'coverage', line: 'corn', month: '2026-11' },
    ).summary
    expect(bareBook.startsWith('DEMO book (data/demo.db): fictional')).toBe(true)
    expect(bareBook).toContain('1 contract (1 shipped) for 35.0 kt, n/a (1 unpriced)')
    expect(bareBook).toContain('Corn n/a / n/a (0 months in corridor)')
    expect(bareBook).toContain('Coverage ladder on screen: Yellow corn — price-protected 3m n/a, 12m n/a; volume secured 12m n/a; derivative share n/a; n/a days of cover; breach months 0 (off policy, of 0 months; none over the P10 cap, the hard rule).')
    expect(bareBook).toContain('Month drilled into: 2026-11, not on this ladder.')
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
    // the Overview's notes carry per-line state the cockpit prints: a wider budget, still whole caveats and a count
    expect(notes).toMatch(/^Notes: Caveat 1: .* · Caveat 2: .* · Caveat 6: [^·]* · \+24 more caveats$/)
    expect(notes.length).toBeLessThan(760)
    expect(o).not.toContain('[truncated]')
    for (const prefix of ['- Corn: ', '- Barley: ', 'Totals: requirement 3,160.0 kt', 'FX: BSP 63.143', 'Regime: ENSO', 'Alerts: 8 open', '- Breach (5): ', '- Info (1): ']) expect(o).toContain(prefix)
    expect(o.split('\n').at(-1)).toMatch(/^Regime: ENSO/)

    const longBook = { ...book, provenance: { ...book.provenance, note: LONG_NOTE } }
    const detail: Record<string, string> = { positions: 'Largest open contracts, price terms: DEMO-CT-0004', coverage: 'Feed-energy pool (corn-equivalent: Corn + Feed wheat): 2026-11 93%', approvals: 'Approvals on screen: filter Open, 4 of 7 rows', governance: 'Hard rules: cap at P10 (never overridable)' }
    const sizes = new Set<number>()
    for (const t of BOOK_TABS) {
      const s = bookSummary(longBook, t.tab).summary
      expect(s).not.toContain('[truncated]')
      // Coverage & MTM, the longest tab, keeps the narrower caveat budget
      expect(lineStarting(s, 'Notes: ')).toMatch(t.tab === 'coverage' ? / · \+28 more caveats$/ : / · \+24 more caveats$/)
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
    expect(lineStarting(one, 'Notes: ')).toMatch(/^Notes: y{719}…$/)
    expect(lineStarting(procurementOverviewSummary(overview).summary, 'Notes: ')).toBe('Notes: DEMO personas are asserted, never authenticated')
  })

  it('composed with a layout layer that fills its reserve and an open derivation drawer that fills its own, every summary digests within the analyst cap, so the client and server digests agree', () => {
    // the cap the assistant and the analyst share; each in-layout page leaves the layout's reserve and the drawer's
    expect(ANALYST_LIMITS.maxSummaryBytes).toBe(8192)
    expect(PAGE_SUMMARY_MAX_BYTES.group).toBe(ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.group - DERIVATION_RESERVE_BYTES)
    expect(PAGE_SUMMARY_MAX_BYTES.asset).toBe(ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.asset - DERIVATION_RESERVE_BYTES)
    // the procurement summaries clip by bytes (clipBytes), never by summaries.ts's character clip, which is the fund pages'
    expect(PAGE_SUMMARY_MAX_BYTES.group).toBeGreaterThan(SUMMARY_MAX_CHARS)
    const pages: [SummaryScope, { label: string; summary: string }][] = [
      ['group', procurementOverviewSummary(overview)],
      ['asset', requirementsSummary(requirements)],
      ...BOOK_TABS.map((t): [SummaryScope, { label: string; summary: string }] => ['group', bookSummary(book, t.tab)]),
      ['group', bookSummary({ ...book, approvals: Array.from({ length: 60 }, (_, i) => ({ ...book.approvals[0], id: i + 1, title: `${book.approvals[0].title} ₱₱₱ ${'−'.repeat(40)}` })) }, 'approvals')],
    ]
    // the drawer's worst case: thirteen inputs from thirteen sources, a long formula and every optional block
    const drawer = derivationSummary(bigDerivation)
    expect(utf8(`[${drawer.label}]\n${drawer.summary}`) + 2).toBeLessThanOrEqual(DERIVATION_RESERVE_BYTES)
    for (const [scope, page] of pages) {
      expect(utf8(page.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES[scope])
      expect(utf8(resolvedWith(scope, page))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
      expect(utf8(resolvedWith(scope, page, drawer))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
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
    // the panel's first five whole, the rest named by kind and line with their month
    expect(lineStarting(o, '- Breach (8): ')).toMatch(/; \+3 more — below the minimum: Corn 3 \([A-Z][a-z]{2} ’\d\d\)\.$/)
    expect(lineStarting(o, 'Regime: ')).toMatch(/; \+1 more flag\.$/)
    // and a set too long for the room left: its counts, then each group's first alerts while they fit and every alert named
    const flood = Array.from({ length: 300 }, (_, i) => ({ ...alerts[i % alerts.length], id: 1000 + i, severity: (['breach', 'watch', 'info'] as const)[i % 3] }))
    const f = procurementOverviewSummary({ ...overview, alerts: flood, regime: { ...overview.regime, flags }, provenance: { ...overview.provenance, note: LONG_NOTE } }).summary
    expect(f).not.toContain('[truncated]')
    expect(utf8(f)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.group - HEADROOM)
    expect(f).toContain('Alerts: 300 open in all — 100 breach (off policy), 100 watch, 100 info (watch and info are not breaches)')
    expect(f.split('\n').at(-1)).toMatch(/^Regime: /)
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

// The Price outlook builder over the two fixture views (corn with a run, barley malt without a
// fan) and hand-made variants as layout checks — no run, fewer than 96 months (sugar, with its
// world-reference line), a run without a live fan, a missing landed fan, a null-heavy view and a
// live-sized one — then over server-shaped views (the describe below).
describe('price outlook summary (pure)', () => {
  const corn = fixture['/views/outlook?asset=corn'] as unknown as OutlookView
  const barley = fixture['/views/outlook?asset=barley'] as unknown as OutlookView
  const fan = corn.fans.landedPhpT!
  const usd = corn.fans.usdT!
  const php = (v: number | null) => fmtPerTonne(v, 'PHP')
  const dollars = (v: number | null) => fmtPerTonne(v, 'USD')
  /** The server's sentence (views.ts notComputed): no backticks, the run line as line=. */
  const NOT_COMPUTED = 'not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=corn'
  const UNTESTED = { h1: 'untested', 'h1-3': 'untested', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' } as const
  /** A line the server answers without a run: no fan, no scorecard rows, the server's sentence. */
  const noRun = (over: Partial<OutlookView> = {}): OutlookView => ({
    ...corn,
    runId: null,
    ensembleVersion: null,
    dataThrough: null,
    validation: 'untested',
    validationByBucket: UNTESTED,
    fans: { usdT: null, landedPhpT: null },
    skill: [],
    leaderboard: [],
    fva: [],
    hedgehog: { dates: [], realised: [], vintages: [] },
    reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
    regime: { ...corn.regime, errorByRegime: [] },
    scoredOrigins: 0,
    trackRecordBuilding: true,
    emptyReason: NOT_COMPUTED,
    provenance: { source: 'proc_forecast_runs: no backtest for corn', asOf: corn.asOf },
    ...over,
  })

  it('Outlook tab, landed unit: the MODELED lead, persona, run header, gate with its finding, the fan at h1/h3/h6/h12 in the page format, reliability, regime and the three best methods', () => {
    const s = outlookSummary(corn, 'landedPhpT', 'outlook')
    const rows = s.summary.split('\n')
    expect(s.label).toBe('Price outlook — Corn · Outlook')
    expect(rows[0]).toMatch(/^MODELED landed cost on screen: Landed PHP\/t pushes the USD\/t quantiles through the landed-cost formula/)
    expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(rows[2]).toBe('Price outlook for Corn: run line Yellow corn, CBOT Corn (ZC); origin 2026-11, data through 2026-11-06, as of today; run #12, ensemble ens-2026.11-r12; tab Outlook, unit landed PHP/t.')
    // the gate as the contract defines it (each bucket's lowest-rRMSE model, pooled), the board's pooled pass named, and how the fan is chosen
    expect(s.summary).toContain(
      "Promotion gate of each bucket's lowest-rRMSE model, pooled over its horizons (headline h1–3): Validated; by bucket: h1–3 Validated, h4–6 Not validated, h7–12 Not validated. Pooled over h1–3, Ensemble at rRMSE 0.93 vs futures (DM/HLN p 0.07, n 94) passed the gate. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate. The fan is chosen horizon by horizon, so a pooled pass alone puts no model on it; the run notes say what each horizon shows.",
    )
    expect(s.summary).not.toMatch(/futures wins|no model beat/i)
    // index 6 is h1 (six observed months first), 11 is h6, 17 is h12: every figure through the page's fmtPerTonne
    // A8: the last observed point said for what it is — the month's target, never a latest price
    expect(s.summary).toContain(
      `Fan, ${fan.unit}: last observed month 2026-11 ${php(fan.history[5])} (the month's mean of the covering contract's daily closes, the value the forecast is scored on — not a latest price); h1 2026-12 P10 ${php(fan.forecast.p10[6])} · P50 ${php(fan.forecast.p50[6])} · P90 ${php(fan.forecast.p90[6])}, futures ${php(fan.futuresStrip![6])};`,
    )
    expect(s.summary).toContain(`h6 2027-05 P10 ${php(fan.forecast.p10[11])} · P50 ${php(fan.forecast.p50[11])} · P90 ${php(fan.forecast.p90[11])}`)
    expect(s.summary).toContain(`h12 2027-11 P10 ${php(fan.forecast.p10[17])} · P50 ${php(fan.forecast.p50[17])} · P90 ${php(fan.forecast.p90[17])}, futures ${php(fan.futuresStrip![17])}. Budget ₱21,400 /t.`)
    expect(s.summary).toContain('The 80% band held 77 of 96 backtest outcomes (80%; a calibrated band holds 80%).')
    expect(s.summary).toContain('Reliability at h = 6 (USD/t backtest): At h = 6 the 90 % band is ±$21/t (RMSE $12.7/t); 2 of 8 years fell above it and 1 below. RMSE $12.7 /t; 90% band ±$21.0 /t; years above · below the band 2 · 1.')
    // the Regime panel's own words: the market state as of the as-of (the fixture's origin is the as-of month: no 'after the … origin')
    expect(s.summary).toContain('Market state as of today: ENSO El Niño · very strong (ONI +2.46, RONI +1.97, ASO 2026); US stocks-to-use high tercile; flags: WASDE-676 current until 01:00 PHT Wed 11-Nov; WASDE-677 pre-registered; COT delayed to Mon 16-Nov (CFTC backlog); MAE by ENSO regime: El Niño $8.9 /t (n 22), La Niña $7.4 /t (n 31), Neutral $7.1 /t (n 43).')
    expect(s.summary).not.toMatch(/Regime at the|state the forecast starts from/)
    // an origin before the as-of month is named as what the state comes after, in the panel's eyebrow
    expect(lineStarting(outlookSummary({ ...corn, origin: '2026-10' }, 'landedPhpT', 'outlook').summary, 'Market state as of ')).toMatch(/^Market state as of today · after the Oct ’26 forecast origin: ENSO El Niño · very strong /)
    // the three best rows scored over enough origins: chronos (n 12) is withheld on the page, so it is not quoted; the short
    // columns only on this tab (N14) — the full ones (A9) are the Scorecard tab's, where the leaderboard is on screen
    expect(rows.at(-1)).toBe(
      'Top methods (h1–3, by rRMSE vs futures; overlapping origins, read with the intervals): ensemble 0.93 [0.88, 0.98], DM p 0.07, cover80 80%, n 94; lgbm 0.95 [0.90, 1.00], DM p 0.11, cover80 78%, n 94; arimax 0.97 [0.92, 1.02], DM p 0.18, cover80 79%, n 94.',
    )
    expect(s.summary).not.toMatch(/CRPS skill|cover90|Winkler90|hit rate/)
    expect(outlookSummary(corn, 'landedPhpT', 'scorecard').summary).toMatch(/ensemble 0\.93 \[0\.88, 0\.98\], DM p 0\.07, CRPS skill \+0\.10, cover80 80%, cover90 90%, Winkler90 38\.2, hit rate 58% \(PT p 0\.03\), n 94/)
    expect(s.summary).not.toContain('chronos')
    expect(s.summary).not.toContain('Leaderboard (')
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('Scorecard tab, USD/t: the out-of-sample lead, a one-line fan headline, the skill row of the line in focus, the whole leaderboard by rRMSE, the value added and the hedgehog', () => {
    const s = outlookSummary(corn, 'usdT', 'scorecard')
    expect(s.label).toBe('Price outlook — Corn · Scorecard')
    // the Scorecard tab scores USD/t; the unit switch is the Outlook tab's
    expect(s.summary.split('\n')[0]).toBe('Out-of-sample scores of the covering contract in USD/t: rolling-origin backtest and immutable live vintages.')
    // the Outlook tab's panels are quoted compactly: the reliability figures without the sentence wording them, the regime without the release flags
    expect(s.summary).toContain('Reliability at h = 6 (USD/t backtest, Outlook tab): RMSE $12.7 /t; 90% band ±$21.0 /t; years above · below the band 2 · 1.')
    expect(s.summary).not.toContain(corn.reliability.sentence!)
    expect(lineStarting(s.summary, 'Market state as of today: ')).not.toContain('flags:')
    expect(s.summary).toContain(`Fan (Outlook tab), ${usd.unit}: P50 h1 ${dollars(usd.forecast.p50[6])} → h12 ${dollars(usd.forecast.p50[17])}; futures ${dollars(usd.futuresStrip![6])} → ${dollars(usd.futuresStrip![17])}; budget $178.0 /t.`)
    expect(s.summary).not.toContain('P10 ')
    expect(s.summary).toContain('Skill of the ensemble vs futures (rRMSE, DM p, n): h1 0.90 (0.03, 96), h2 0.92 (0.05, 95)')
    expect(s.summary).toContain('h12 1.04 (0.41, 85).')
    const board = lineStarting(s.summary, 'Leaderboard (')!
    expect(board.indexOf('ensemble 0.93')).toBeLessThan(board.indexOf('lgbm 0.95'))
    expect(board.indexOf('futures 1.00 [0.95, 1.05], DM p n/a')).toBeLessThan(board.indexOf('naive 1.08'))
    // the page's order: a row scored over fewer than 24 origins is its n only, after the scored rows
    expect(board).toMatch(/; naive 1\.08 [^;]*; chronos n 12 \(under 24 origins: withheld\)\.$/)
    expect(board).not.toContain('chronos 0.96')
    expect(s.summary).toContain('Forecast value added (MAE USD/t; delta vs the previous step): h1–3 naive 9.8 → futures 8.1 (−1.7) → stat 7.9 (−0.2) → ml 7.6 (−0.3) → ensemble 7.4 (−0.2).')
    // the hedgehog says what it holds, never "every vintage"
    expect(s.summary).toContain('Hedgehog: 3 vintages as P50 paths (the latest backtest vintages, at most 60, and every live vintage), 2026-01 → 2027-05; realised through 2026-11.')
    expect(s.summary).not.toContain('Top methods')
    noHoles(s.summary)
  })

  it('barley malt: no fan, the State line with the server sentence alone, no origin, no gate and no track record (a cost build-up prices it), no leaderboard', () => {
    const s = outlookSummary(barley, 'landedPhpT', 'outlook')
    const rows = s.summary.split('\n')
    expect(rows[0]).toBe('No price fan for Barley: the State line says why.')
    // no forecast origin is quoted for a line without a listed future (the fixture's run id is the payload's)
    expect(rows[2]).toBe('Price outlook for Barley: line Barley malt, no listed future (a cost build-up prices it); data through 2026-10-31, as of today; run #13; tab Outlook, unit landed PHP/t.')
    // the server's sentence stands alone: the line's own note is added only to the page's fallback
    expect(s.summary).toContain(`State: No price fan for Barley malt. ${barley.emptyReason}.`)
    expect(s.summary).not.toContain('No listed futures; the barley series')
    expect(s.summary).toContain('Promotion gate and track record: none. No forecast is run for Barley malt: Barley lists no future, so there is no promotion gate and no track record to score (a cost build-up prices the line).')
    expect(s.summary).not.toMatch(/Track record building|Untested|origin 20/)
    expect(s.summary).toContain('US stocks-to-use tercile not served (no WASDE table, or under three visible vintages)')
    expect(s.summary).not.toMatch(/Fan,|Top methods|Leaderboard/)
    const card = outlookSummary(barley, 'usdT', 'scorecard').summary
    expect(card).toContain('Skill vs futures: no grid served.')
    expect(card).not.toMatch(/Leaderboard|Forecast value added|Hedgehog/)
    noHoles(s.summary)
    noHoles(card)
  })

  it('a line without a run quotes the server sentence; fewer than 96 months on sugar adds the world-reference line (pointing to Requirements › Drivers); no emptyReason falls back to the page sentence naming the run line', () => {
    const s = outlookSummary(noRun(), 'landedPhpT', 'outlook').summary
    expect(s.split('\n')[0]).toBe('No price fan for Corn: the State line says why.')
    expect(s).toContain('; no run; tab Outlook')
    expect(s).toContain('data through n/a')
    // the server's sentence, its remedies said as where the fix lives (A16)
    expect(s).toContain('State: No price forecast for Corn yet. not computed — run the backtest from Data Center › Jobs or run the forecast backtest (Data Center › Jobs).')
    expect(s).not.toContain('`')
    expect(s).not.toMatch(/npm run|procurement\.backtest/)
    expect(s).toContain('Track record building: 0 of 24 origins scored at h = 6: no reliability figure yet; a skill figure is quoted only where its own count reaches 24.')
    expect(s).toContain('MAE by ENSO regime: not scored.')
    const sugar = outlookSummary(noRun({ asset: 'sugar', line: 'sugar', emptyReason: 'needs 96 months of contract history; 95 available' }), 'usdT', 'outlook').summary
    expect(sugar).toContain('run line Sugar (domestic, SRA-regulated), ICE Sugar No. 11 (SB)')
    expect(sugar).toContain('World reference only: ICE Sugar No. 11 — world reference; the domestic SRA millsite price is charted on Requirements › Drivers.')
    expect(sugar).not.toContain('Book ›')
    expect(sugar).toContain('State: No price forecast for Sugar yet. needs 96 months of contract history; 95 available.')
    const silent = outlookSummary(noRun({ emptyReason: null }), 'usdT', 'outlook').summary
    // the page's own sentence: the job in words, its command-line twin dropped
    expect(silent).toContain('State: No price forecast for Corn yet. No backtest is stored for this line: run it from Data Center › Jobs (the forecast backtest job).')
    expect(silent).not.toContain('command line')
    // a view without a run may carry no origin month: n/a, never an empty slot
    const bare = outlookSummary(noRun({ origin: '' }), 'usdT', 'outlook').summary
    expect(bare).toContain('; origin n/a, data through n/a, as of today; no run;')
    for (const x of [s, sugar, silent, bare]) noHoles(x)
  })

  it('A8: the latest settle of the contract covering the as-of month, in its quote and USD/t with its date, on every tab and unit; nothing said without it (an older server, null)', () => {
    const settle = { contract: 'ZCZ26', date: '2026-11-05', price: 448.25, unit: '¢/bu', usdT: 176.47 }
    const withSettle: OutlookView = { ...corn, latestSettle: settle }
    for (const t of OUTLOOK_TABS) {
      for (const unit of ['usdT', 'landedPhpT'] as const) {
        const s = outlookSummary(withSettle, unit, t.tab).summary
        // N6: said as not drawn on this page (the Strategy value chip quotes it), so a reading never places it on screen
        expect(lineStarting(s, 'Latest settle ')).toBe(
          'Latest settle (not drawn on this page; the Strategy value chip quotes it): ZCZ26 448.25 ¢/bu on 2026-11-05 = $176.5 /t, the contract covering the as-of month 2026-11.',
        )
        expect(s).not.toContain('[truncated]')
      }
    }
    // the fan's observed point is the month's target, quoted apart from the settle
    const fan = outlookSummary(withSettle, 'usdT', 'outlook').summary
    expect(lineStarting(fan, 'Fan, ')).toContain(`last observed month 2026-11 ${dollars(usd.history[5])} (the month's mean of the covering contract's daily closes, the value the forecast is scored on — not a latest price)`)
    // an older server (no field) and a server without a settle (null) say nothing
    const older: Record<string, unknown> = { ...corn }
    delete older.latestSettle
    expect(outlookSummary(older as unknown as OutlookView, 'usdT', 'outlook').summary).not.toContain('Latest settle')
    expect(outlookSummary({ ...corn, latestSettle: null }, 'usdT', 'outlook').summary).not.toContain('Latest settle')
    expect(outlookSummary({ ...corn, latestSettle: { ...settle, price: Number.NaN } }, 'usdT', 'outlook').summary).not.toContain('Latest settle')
  })

  it('A16: a p-value two decimals print as 0.00 reads "< 0.01" on the board, in the skill row and in a hit rate’s PT p; never a bare 0.00', () => {
    const tiny = { ...corn, leaderboard: corn.leaderboard.map((r) => ({ ...r, dmP: r.dmP == null ? null : 0.0004, ptP: 0.003 })), skill: corn.skill.map((g) => ({ ...g, cells: g.cells.map((c) => ({ ...c, dmP: 0.0009 })) })) }
    const card = outlookSummary(tiny, 'usdT', 'scorecard').summary
    expect(lineStarting(card, 'Leaderboard (')).toContain('DM p < 0.01')
    expect(lineStarting(card, 'Leaderboard (')).toContain('(PT p < 0.01)')
    expect(lineStarting(card, 'Skill of the ensemble')).toContain('(< 0.01, ')
    expect(card).not.toMatch(/p 0\.00\b|\(0\.00, /)
  })

  it('words the pipeline regime ids (el_nino, la_nina, neutral) the way the page does, and passes worded labels through', () => {
    const ids = { ...corn, regime: { ...corn.regime, errorByRegime: corn.regime.errorByRegime.map((r, i) => ({ ...r, regime: ['el_nino', 'la_nina', 'neutral'][i] })) } }
    expect(outlookSummary(ids, 'usdT', 'outlook').summary).toContain('MAE by ENSO regime: El Niño $8.9 /t (n 22), La Niña $7.4 /t (n 31), Neutral $7.1 /t (n 43).')
    expect(outlookSummary(corn, 'usdT', 'outlook').summary).toContain('MAE by ENSO regime: El Niño $8.9 /t (n 22), La Niña $7.4 /t (n 31), Neutral $7.1 /t (n 43).')
  })

  it('a run without a fan names both readings and keeps its scorecard; a reason in emptyReason beside a run keeps it too; a missing landed fan is named without a guessed cause; wheat names the line that shares its run', () => {
    const noLive = { ...corn, emptyReason: null, fans: { usdT: null, landedPhpT: null } }
    const s = outlookSummary(noLive, 'landedPhpT', 'outlook').summary
    expect(s).toContain(
      'State: No live fan yet. The backtest is stored (run #12), but no fan is served: no live vintage is stored yet, or the stored one holds none of the methods the fan shows (the run notes say which). The monthly forecast job writes one once a calibrated backtest is stored (without one it answers “not forecast” and names both ways out): Data Center › Jobs › the monthly forecast job, or run the monthly forecast (Data Center › Jobs).',
    )
    expect(s).toContain('Top methods (h1–3')
    expect(outlookSummary(noLive, 'usdT', 'scorecard').summary).toContain('Leaderboard (h1–3')
    // robustness: a reason sent in emptyReason beside a stored run is printed under the same title and keeps the run's scorecard; a reason beside a drawn fan is a note
    const reasonNoLive = { ...noLive, emptyReason: 'no live forecast yet — run npm run proc:forecast -- line=corn' }
    expect(outlookSummary(reasonNoLive, 'usdT', 'outlook').summary).toContain('State: No live fan yet. no live forecast yet — run the monthly forecast (Data Center › Jobs).')
    expect(outlookSummary(reasonNoLive, 'usdT', 'scorecard').summary).toContain('Leaderboard (h1–3')
    expect(outlookSummary({ ...corn, emptyReason: 'the strip is stale' }, 'usdT', 'outlook').summary).toContain('Server note: the strip is stale.')
    const usdOnly = outlookSummary({ ...corn, fans: { usdT: usd, landedPhpT: null } }, 'landedPhpT', 'outlook').summary
    expect(usdOnly.split('\n')[0]).toBe('Out-of-sample forecasts of the covering contract in USD/t: rolling-origin backtest scores and immutable live vintages.')
    expect(usdOnly).toContain(
      'Fan, landed PHP/t: not served. No landed PHP/t fan is served for this line: it needs a budget route the contract prices, the policy basis, the landed-cost legs and a budget USD/PHP rate, and the run notes say which is missing.',
    )
    const wheat = outlookSummary({ ...corn, asset: 'wheat', line: 'milling_wheat' }, 'usdT', 'outlook').summary
    expect(wheat).toContain('run line Milling wheat (also read by Feed wheat), CBOT SRW Wheat (ZW);')
  })

  it('digests are stable for equal input and change with the unit and the tab on screen', () => {
    const d = (v: OutlookView, unit: 'usdT' | 'landedPhpT', tab: string) => summaryDigest(outlookSummary(v, unit, tab).summary)
    expect(d(structuredClone(corn), 'landedPhpT', 'outlook')).toBe(d(corn, 'landedPhpT', 'outlook'))
    expect(d(corn, 'usdT', 'outlook')).not.toBe(d(corn, 'landedPhpT', 'outlook'))
    expect(d(corn, 'usdT', 'scorecard')).not.toBe(d(corn, 'usdT', 'outlook'))
    for (const t of OUTLOOK_TABS) noClock(outlookSummary(corn, 'usdT', t.tab).summary)
  })

  it('a null-heavy view reads n/a, never NaN, undefined or null', () => {
    const q = usd.forecast
    const holes = (xs: (number | null)[]) => xs.map(() => null)
    const bare: OutlookView = {
      ...corn,
      dataThrough: null,
      fans: { usdT: { ...usd, history: holes(usd.history), forecast: { ...q, p10: holes(q.p10), p90: holes(q.p90) }, futuresStrip: null, budget: null, realisedCoverage80: null }, landedPhpT: null },
      leaderboard: [{ ...corn.leaderboard[0], rrmseVsFutures: null, ci: null, dmP: null, coverage80: null, crpsSkill: null, coverage90: null, winkler90: null, hitRate: null, ptP: null }],
      fva: [{ bucket: 'h1-3', step: 'naive', metric: 'mae', value: null, deltaVsPrev: null, n: 0 }],
      reliability: { ...corn.reliability, sentence: null, rmse: null, yearsAbove: null },
      regime: { enso: '', stocksToUseTercile: null, flags: [], errorByRegime: [{ regime: 'El Niño', mae: null, n: 0 }] },
      skill: [{ benchmark: 'futures', metric: 'rrmse', cells: [{ line: 'corn', target: 'price_usd', h: 1, value: null, ciLow: null, ciHigh: null, dmP: null, n: 0 }] }],
      hedgehog: { dates: ['2026-01'], realised: [null], vintages: [{ origin: '2025-12', values: [null] }] },
    }
    for (const t of OUTLOOK_TABS) {
      const s = outlookSummary(bare, 'usdT', t.tab).summary
      noHoles(s)
      expect(s).toContain('data through n/a')
    }
    const outlook = outlookSummary(bare, 'usdT', 'outlook').summary
    // no history at all: h1 is still the month after the origin month, never the first served month
    expect(outlook).toContain('last observed month n/a; h1 2026-12 P10 n/a · P50 $173.0 /t · P90 n/a; h3 2027-02 ')
    // budgets are landed costs: the USD/t fan carries none, said without claiming nothing is stored
    expect(outlook).toContain('No budget line (budgets are landed costs, not contract prices). Realised coverage of the 80% band: not scored yet.')
    expect(outlook).toContain('RMSE n/a; 90% band ±$21.0 /t; years above · below the band n/a · 1.')
    expect(outlook).toContain('ENSO n/a; US stocks-to-use tercile not served (no WASDE table, or under three visible vintages); flags: none; MAE by ENSO regime: El Niño n/a (n 0).')
    expect(outlook).toContain('ensemble n/a, DM p n/a, cover80 n/a, n 94.')
    const card = outlookSummary(bare, 'usdT', 'scorecard').summary
    // a cell scored over no origin is its n only, as the heatmap shows it
    expect(card).toContain('Skill of the ensemble vs futures (rRMSE, DM p, n; under 24 origins, n only): h1 n 0.')
    expect(card).toContain('Forecast value added (MAE USD/t; delta vs the previous step): h1–3 not scored.')
    expect(card).toContain('Hedgehog: 1 vintage as P50 paths (the latest backtest vintages, at most 60, and every live vintage), 2026-01 → 2026-01; realised through n/a.')
    expect(card).toContain('; no budget line (budgets are landed costs, not contract prices).')
  })

  // 64 bytes of headroom, as the other pages keep under their worst case.
  const HEADROOM = 64
  it('a live-sized view (nine methods, fifteen value-added rows, four lines in the skill grid, a 3 KB note, six long flags, 61 vintages) stays whole within the asset budget, composed with the layout reserve, its notes taking the room the other lines leave', () => {
    const methods = ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'ensemble'] as const
    const family = { naive: 'naive', snaive: 'naive', futures: 'futures', wasde: 'naive', ets: 'stat', theta: 'stat', arimax: 'stat', lgbm: 'ml', ensemble: 'ensemble' } as const
    const leaderboard = methods.map((m, i) => ({ ...corn.leaderboard[0], method: m, family: family[m], rrmseVsFutures: 1.31 - i * 0.031, ci: [1.2 - i * 0.03, 1.4 - i * 0.03] as [number, number], dmP: 0.412 + i / 100 }))
    const fva = (['h1-3', 'h4-6', 'h7-12'] as const).flatMap((bucket) => (['naive', 'futures', 'stat', 'ml', 'ensemble'] as const).map((step, i) => ({ bucket, step, metric: 'mae' as const, value: 12.34 - i * 0.71, deltaVsPrev: i ? -0.71 : null, n: 101 })))
    const lines4 = ['corn', 'milling_wheat', 'soymeal', 'sugar'] as const
    const cells = lines4.flatMap((line) => Array.from({ length: 12 }, (_, i) => ({ line, target: 'price_usd' as const, h: i + 1, value: 1.123 + i / 100, ciLow: 1.01, ciHigh: 1.3, dmP: 0.456, n: 101 - i })))
    const flags = Array.from({ length: 6 }, (_, i) => `Flag ${i}: a long release-calendar sentence about the next WASDE and the COT schedule at the origin`)
    const vintages = Array.from({ length: 61 }, (_, i) => ({ origin: `2021-${String((i % 12) + 1).padStart(2, '0')}`, values: corn.hedgehog.realised.map(() => 180.5) }))
    const live: OutlookView = { ...corn, leaderboard, fva, skill: [{ benchmark: 'futures', metric: 'rrmse', cells }], regime: { ...corn.regime, flags }, hedgehog: { ...corn.hedgehog, vintages }, provenance: { ...corn.provenance, note: LONG_NOTE } }
    // the fixture's origin (the as-of month: the short heading) and the demo's (the month before: the market state's heading
    // names the origin it comes after, '· after the Oct ’26 forecast origin')
    for (const view of [live, { ...live, origin: '2026-10' }]) {
      for (const unit of ['usdT', 'landedPhpT'] as const) {
        for (const t of OUTLOOK_TABS) {
          const s = outlookSummary(view, unit, t.tab)
          expect(s.summary).not.toContain('[truncated]')
          expect(utf8(s.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - HEADROOM)
          expect(utf8(resolvedWith('asset', s))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
          // whole caveats while they fit, then the count of the rest (none left where all thirty fit: the Outlook tab's
          // short top methods, N14, leave the room): at least two kept on every tab and unit
          const notes = lineStarting(s.summary, 'Notes: ')!
          const parts = notes.replace(/^Notes: /, '').split(' · ')
          const folded = /^\+(\d+) more caveats?$/.exec(parts.at(-1) ?? '')
          const kept = folded ? parts.length - 1 : parts.length
          expect(kept + Number(folded?.[1] ?? 0), notes).toBe(30)
          expect(kept).toBeGreaterThanOrEqual(2)
          // the market state's heading as the panel's eyebrow words it for this origin
          const state = lineStarting(s.summary, 'Market state as of ')!
          expect(state.startsWith(view.origin === '2026-10' ? 'Market state as of today · after the Oct ’26 forecast origin: ENSO ' : 'Market state as of today: ENSO '), state).toBe(true)
          // the release flags are the Outlook tab's: budgeted there, left to it on the Scorecard
          if (t.tab === 'outlook') expect(state).toMatch(/\+\d more flags; MAE by ENSO regime: /)
          else expect(state).not.toContain('flags:')
        }
      }
    }
    const card = outlookSummary(live, 'usdT', 'scorecard').summary
    // a whole lite-mode leaderboard (nine methods) fits its budget: every row, best first, and the Chronos-2 sentence
    const board = lineStarting(card, 'Leaderboard (')!
    expect(board).toMatch(/^Leaderboard \(h1–3, .*\): ensemble 1\.06 .*; naive 1\.31 .*\. No Chronos-2 row \(not run\)\.$/)
    for (const m of methods) expect(board).toContain(`${m} `)
    expect(board).not.toContain('more methods')
    expect(card).toContain('h7–12 naive 12.3 → futures 11.6 (−0.7) → stat 10.9 (−0.7) → ml 10.2 (−0.7) → ensemble 9.5 (−0.7).')
    expect(card).toContain('; the grid also covers Milling wheat, SBM, Sugar.')
    expect(card).toContain('Hedgehog: 61 vintages as P50 paths')
  })
})

// The builder over views shaped as the server answers them, transcribed from
// server/procurement/views.test.ts (outlookView, Stage 8): the server's own sentences (views.ts
// OUTLOOK_* and its gate notes) and its shapes — 31 − h origins at h, the h1–3 board of ets,
// ensemble, futures and naive at n 28, the malt view without a run. A src test cannot import the
// server module (it opens the database client), so the sentences are copied verbatim.
describe('price outlook summary on server-shaped views', () => {
  const SRV = {
    lite: 'lite mode: statsmodels ETS / Theta / SARIMAX and xgboost quantile; Chronos-2 and LightGBM not run',
    shownEts: 'The fan shows a model where it passed the promotion gate — ets at h1, ets at h2, ets at h3 — and the futures-implied benchmark at every other horizon',
    h1Ensemble: 'h1: ensemble has the lowest rRMSE vs futures (0.85) but fails the gate (DM/HLN p 0.2, n 30); ets, which passed, is shown',
    h3Ensemble: 'h3: ensemble has the lowest rRMSE vs futures (0.85) but fails the gate (DM/HLN p 0.3, n 28); ets, which passed, is shown',
    futuresWins: 'No model beats the futures strip at any horizon (promotion gate: rRMSE vs futures < 1, DM/HLN p < 0.10, at least 24 scored origins): the fan is the futures-implied benchmark with its own bands',
    untested: 'The promotion gate is untested at every horizon (fewer than 24 scored origins or no evidence): the fan is the futures-implied benchmark with its own bands',
    failedThenUntested: 'No model passes the promotion gate at any horizon: futures wins at h1–h7; h8–h12 are untested (fewer than 24 scored origins or no evidence) — the fan is the futures-implied benchmark with its own bands',
    pooledEts: 'ets passes the promotion gate over h1–3 pooled (rRMSE vs futures 0.9, DM/HLN p 0.04, n 28) but at no single horizon, so the fan shows the futures benchmark at every horizon',
    usdBudget: 'USD/t fan: no budget line — the budget rows store a landed DDP-mill USD/t, not the contract price the fan is quoted in (the budget is on the landed PHP/t fan)',
    landed: 'landed PHP/t fan: the US route, FOB = the contract price + the policy basis 50 USD/t (US Gulf), the other legs as stored and FX at the budget rate 63.6507 PHP/USD (12M forward-strip average as of 2026-11-06); every leg is Modeled and the FX uncertainty lives in cost-at-risk, not in this fan',
    hedgehog: 'hedgehog: 29 backtest vintages (expanding window, origins 2024-04 → 2026-08) and 2 live vintages, origins 2026-09 → 2026-10, each the P50 path of the method the fan shows at each horizon; a live vintage replaces the backtest one of its origin',
    stu: 'stocks-to-use: US 0.18 in the vintage of 2026-08-12, the high tercile of 5 visible vintages',
    stuNone: 'stocks-to-use tercile: 0 visible vintages of WASDE:Corn:United States:StocksToUse at the start of 2026-11-11 (three are needed)',
    regime: "error by regime: the ensemble's MAE over every horizon by the ENSO phase at the origin (expanding window)",
    noLive: 'no live forecast yet — run npm run proc:forecast -- line=corn',
    noFan: 'the live vintage of origin 2026-10 holds neither the methods the fan shows (ets, futures) nor the futures benchmark: no fan',
    notComputed: 'not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=corn',
    attempt: 'the latest backtest attempt #3 (2026-11-10) failed: run.py backtest exited with 1: python crashed',
    short: 'needs 96 months of contract history; 95 available',
    malt: 'Malt has no fan: a cost build-up and the crop-year contracting rule apply (no listed future; the barley series is US feed barley, IMF via FRED, never a malt price)',
    sugar: 'Sugar: ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
    sugarLanded: 'landed PHP/t fan not built: the sugar budget origin is the domestic route (PH), which the contract price does not price — ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
    ensoNone: 'no ENSO series stored — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)',
  } as const
  const H12 = Array.from({ length: 12 }, (_, i) => i + 1)
  const ALL = (s: 'passed' | 'failed' | 'untested') => ({ h1: s, 'h1-3': s, 'h4-6': s, 'h7-12': s, all: s })
  /** The six observed months to the 2026-10 origin, then its twelve target months. */
  const MONTHS = Array.from({ length: 18 }, (_, i) => `${i < 8 ? '2026' : '2027'}-${String(((i + 4) % 12) + 1).padStart(2, '0')}`)
  const fanOf = (k: number, unit: string, budget: number | null): FanView => {
    const at = (off: number) => MONTHS.map((_, i) => (i < 6 ? null : (190 + i - 5 + off) * k))
    return { dates: MONTHS, history: MONTHS.map((_, i) => (i < 6 ? (180 + i) * k : null)), forecast: { p10: at(-8), p25: at(-4), p50: at(0.5), p75: at(4), p90: at(8) }, futuresStrip: at(-2), budget, unit, realisedCoverage80: { hit: 225, n: 294 } }
  }
  const STAT = 'Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite)'
  const lb = (method: LeaderboardRow['method'], family: LeaderboardRow['family'], rr: number, ci: [number, number] | null, dmP: number | null, n: number, licence = 'n/a'): LeaderboardRow => ({
    method,
    family,
    rrmseVsFutures: rr,
    ci,
    crpsSkill: method === 'futures' ? 0 : 1 - rr,
    coverage80: 0.78,
    coverage90: 0.88,
    winkler90: 41,
    hitRate: 0.56,
    ptP: 0.08,
    dmP,
    n,
    cleanWindow: true,
    licence,
  })
  /** The h1–3 board of views.test.ts: ets passes (0.9, p 0.04), the ensemble fails (0.92, p 0.25). */
  const board = (n = 28) => [lb('ets', 'stat', 0.9, [0.84, 0.97], 0.04, n, STAT), lb('ensemble', 'ensemble', 0.92, [0.88, 0.97], 0.25, n), lb('futures', 'futures', 1, null, null, n), lb('naive', 'naive', 1.05, [1, 1.1], 0.3, n)]
  const grids = (n?: number, line: ProcCommodityId = 'corn'): SkillGrid[] =>
    (['futures', 'naive'] as const).flatMap((benchmark) =>
      (['rrmse', 'crps_skill'] as const).map((metric) => ({ benchmark, metric, cells: H12.map((h) => ({ line, target: 'price_usd' as const, h, value: h <= 2 ? 0.95 : h === 3 ? 0.85 : 1.05, ciLow: null, ciHigh: null, dmP: h <= 2 ? 0.2 : h === 3 ? 0.3 : 0.5, n: n ?? 31 - h })) })),
    )
  const REGIME = { enso: 'El Niño · very strong (ONI +2.5, RONI +1.97, ASO 2026)', stocksToUseTercile: 'high' as const, flags: ['WASDE: WASDE-677 out 2026-11-10T17:00:00Z; next WASDE-678 2026-12-10T17:00:00Z', 'COT: no earlier release in the calendar; next COT (positions as of 10-Nov-2026) 2026-11-16T20:30:00Z'], errorByRegime: [{ regime: 'El Niño', mae: 9.1, n: 120 }, { regime: 'La Niña', mae: 7.2, n: 90 }, { regime: 'Neutral', mae: 6.5, n: 60 }] }
  const note = (...xs: string[]) => xs.join(' · ')
  /** views.test.ts 'a stored backtest and live vintage': ets promoted at h1–3, futures beyond; h1–3 passed, h4–6 failed, h7–12 untested; 25 origins at h6. */
  const ready = (over: Partial<OutlookView> = {}): OutlookView => ({
    persona: 'desk',
    authenticated: false,
    asset: 'corn',
    line: 'corn',
    asOf: '2026-11-11',
    origin: '2026-10',
    dataThrough: '2026-10-30',
    ensembleVersion: 'ensemble@lite#p7',
    runId: 7,
    validation: 'passed',
    validationByBucket: { h1: 'passed', 'h1-3': 'passed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' },
    fans: { usdT: fanOf(1, 'USD/t (ZC contract covering the month)', null), landedPhpT: fanOf(110, 'PHP/t landed (budget origin, legs as stored, FX at the budget rate) — Modeled', 21_055) },
    skill: grids(),
    leaderboard: board(),
    fva: [
      { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 9, deltaVsPrev: null, n: 87 },
      { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 8, deltaVsPrev: -1, n: 87 },
    ],
    hedgehog: { dates: MONTHS, realised: MONTHS.map((_, i) => (i < 6 ? 180 + i : null)), vintages: [{ origin: '2026-09', values: MONTHS.map(() => 185) }, { origin: '2026-10', values: MONTHS.map(() => 186) }] },
    reliability: { sentence: 'At h = 6 (Futures-implied strip) the 90 % band is ±$16/t over the 25 scored targets (RMSE $8/t); 1 of 2 years ended above it and 1 below (December outcomes)', rmse: 8, band90: 16, h: 6, yearsAbove: 1, yearsBelow: 1 },
    regime: REGIME,
    scoredOrigins: 25,
    requiredOrigins: 24,
    trackRecordBuilding: false,
    emptyReason: null,
    provenance: { source: 'proc_forecast_runs #7 (backtest 2024-04 → 2026-09, expanding window) · live vintage 2026-10 (run #9)', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.shownEts, SRV.h3Ensemble, SRV.usdBudget, SRV.landed, SRV.hedgehog, SRV.stu, SRV.regime) },
    ...over,
  })
  /** The verifier's disagreement: the ensemble's h1 and h1–3 rRMSE at 0.85 (p 0.25) — the bucket's lowest-rRMSE model fails while ets passes there and is shown at h1–h3. */
  const disagree = ready({
    validation: 'failed',
    validationByBucket: { h1: 'failed', 'h1-3': 'failed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' },
    leaderboard: [lb('ensemble', 'ensemble', 0.85, [0.8, 0.9], 0.25, 28), ...board().filter((r) => r.method !== 'ensemble')],
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.shownEts, SRV.h1Ensemble, SRV.h3Ensemble, SRV.usdBudget, SRV.landed, SRV.hedgehog) },
  })
  /** views.test.ts 'a headline bucket that passes pooled while no single horizon does': ets passes h1–3 pooled, the fan is futures at every horizon. */
  const mirror = ready({ provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.failedThenUntested, SRV.pooledEts, SRV.usdBudget, SRV.landed, SRV.hedgehog, SRV.stu, SRV.regime) } })
  /** views.test.ts 'track record building': every count 10. */
  const building = ready({
    validation: 'untested',
    validationByBucket: ALL('untested'),
    skill: grids(10),
    leaderboard: board(10),
    reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
    scoredOrigins: 10,
    trackRecordBuilding: true,
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.untested, SRV.usdBudget, SRV.hedgehog) },
  })
  /** views.test.ts 'futures wins at every horizon': every horizon and bucket failed, no row of the board passes. */
  const futuresWins = ready({
    validation: 'failed',
    validationByBucket: ALL('failed'),
    leaderboard: [lb('ensemble', 'ensemble', 0.92, [0.88, 0.97], 0.25, 30), lb('futures', 'futures', 1, null, null, 30), lb('naive', 'naive', 1.05, [1, 1.1], 0.3, 30), lb('ets', 'stat', 1.1, [1.02, 1.18], 0.4, 30, STAT)],
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.futuresWins, SRV.usdBudget, SRV.landed, SRV.hedgehog) },
  })
  /** views.test.ts 'no live vintage yet': both fans null, the reason in the note, no ENSO and no stocks-to-use vintage stored. */
  const noLive = ready({
    fans: { usdT: null, landedPhpT: null },
    ensembleVersion: null,
    regime: { ...REGIME, enso: SRV.ensoNone, stocksToUseTercile: null },
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: false, note: note(SRV.lite, SRV.shownEts, SRV.h3Ensemble, SRV.noLive, SRV.hedgehog, SRV.stuNone, SRV.regime) },
  })
  /** A live vintage that holds neither the methods the fan shows nor futures (views.ts outlookUsdFan): both fans null. */
  const noFan = ready({ fans: { usdT: null, landedPhpT: null }, provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: false, note: note(SRV.lite, SRV.shownEts, SRV.h3Ensemble, SRV.noFan, SRV.hedgehog, SRV.stu, SRV.regime) } })
  const empty = (over: Partial<OutlookView>): OutlookView =>
    ready({
      ensembleVersion: null,
      runId: null,
      validation: 'untested',
      validationByBucket: ALL('untested'),
      fans: { usdT: null, landedPhpT: null },
      skill: [],
      leaderboard: [],
      fva: [],
      hedgehog: { dates: [], realised: [], vintages: [] },
      reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
      regime: { ...REGIME, errorByRegime: [] },
      scoredOrigins: 0,
      trackRecordBuilding: true,
      ...over,
    })
  /** views.test.ts 'no run': not computed, with a failed attempt said. */
  const notComputed = empty({ emptyReason: SRV.notComputed, provenance: { source: 'proc_forecast_runs (no scored backtest of corn)', asOf: '2026-10-30', modeled: false, note: SRV.attempt } })
  /** views.test.ts 'malt': no run, no fan, the cross-asset grids of the lines that have one. */
  const malt = empty({ asset: 'barley', line: 'malt', dataThrough: null, skill: grids(), regime: { ...REGIME, stocksToUseTercile: null, flags: [], errorByRegime: [] }, emptyReason: SRV.malt, provenance: { source: 'proc_forecast_runs (no malt run: no listed future) · macro_series ENSO_ONI · proc_release_calendar', asOf: '2026-11-11', modeled: false } })
  /** views.test.ts 'sugar with a run': the ICE No. 11 USD/t fan, no landed fan by design. */
  const sugarRun = ready({
    asset: 'sugar',
    line: 'sugar',
    fans: { usdT: fanOf(1, 'USD/t (SB contract covering the month)', null), landedPhpT: null },
    regime: { ...REGIME, stocksToUseTercile: null, flags: [REGIME.flags[1]] },
    provenance: { source: 'proc_forecast_runs #8', asOf: '2026-10-30', modeled: false, note: note(SRV.lite, SRV.sugar, SRV.shownEts, SRV.h3Ensemble, SRV.usdBudget, SRV.sugarLanded, SRV.hedgehog) },
  })
  const gateLine = (s: string) => lineStarting(s, 'Promotion gate')!

  it('a passed headline bucket: the board pass named, the other buckets on their lowest-rRMSE model, h7–12 untested, and the run notes whole — what each horizon of the fan shows among them', () => {
    const s = outlookSummary(ready(), 'landedPhpT', 'outlook').summary
    expect(gateLine(s)).toBe(
      "Promotion gate of each bucket's lowest-rRMSE model, pooled over its horizons (headline h1–3): Validated; by bucket: h1–3 Validated, h4–6 Not validated, h7–12 Untested. Pooled over h1–3, Exponential smoothing (ETS) at rRMSE 0.90 vs futures (DM/HLN p 0.04, n 28) passed the gate. Pooled over h4–6, the bucket's lowest-rRMSE model did not pass the gate. h7–12 is untested (fewer than 24 scored origins or no test result). The fan is chosen horizon by horizon, so a pooled pass alone puts no model on it; the run notes say what each horizon shows.",
    )
    // the notes take the room the other lines leave, in the server's order: the gate notes first after the lite-mode one
    expect(lineStarting(s, 'Notes: ')).toMatch(new RegExp(`^Notes: ${[SRV.lite, SRV.shownEts, SRV.h3Ensemble].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' · ')}`))
    expect(s).toContain('Budget ₱21,055 /t.')
    expect(s.split('\n')[0]).toMatch(/^MODELED landed cost on screen: /)
    expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
    noHoles(s)
  })

  it('the disagreement — the bucket’s lowest-rRMSE model fails while a runner-up passes — never reads as futures winning or as no model passing', () => {
    for (const tab of ['outlook', 'scorecard']) {
      const s = outlookSummary(disagree, 'usdT', tab).summary
      expect(gateLine(s)).toContain(
        "(headline h1–3): Not validated; by bucket: h1–3 Not validated, h4–6 Not validated, h7–12 Untested. Pooled over h1–3, Exponential smoothing (ETS) at rRMSE 0.90 vs futures (DM/HLN p 0.04, n 28) passed the gate, while the bucket's lowest-rRMSE model did not.",
      )
      expect(s).not.toMatch(/futures wins|no model (beat|has passed|passed)/i)
      expect(lineStarting(s, 'Notes: ')).toContain(SRV.h1Ensemble)
    }
    // the board in the page's order: the ensemble's lower rRMSE first, ets beside it with the pass
    expect(lineStarting(outlookSummary(disagree, 'usdT', 'scorecard').summary, 'Leaderboard (')).toMatch(/: ensemble 0\.85 \[0\.80, 0\.90\], DM p 0\.25, [^;]*cover80 78%[^;]*, n 28; ets 0\.90 /)
  })

  it('the mirror — a pooled pass while the fan is futures at every horizon — names the pass, ties nothing to the fan, and carries the server’s pooled note', () => {
    for (const tab of ['outlook', 'scorecard']) {
      const s = outlookSummary(mirror, 'usdT', tab).summary
      expect(gateLine(s)).toContain('Pooled over h1–3, Exponential smoothing (ETS) at rRMSE 0.90 vs futures (DM/HLN p 0.04, n 28) passed the gate.')
      // how the fan is chosen is said where the fan is on screen
      if (tab === 'outlook') expect(gateLine(s)).toContain('a pooled pass alone puts no model on it')
      else expect(gateLine(s)).not.toContain('The fan is chosen')
      expect(s).not.toMatch(/a model beat the futures curve|the fan shows (a model|ets)/i)
      // the server's own sentences say the fan is futures everywhere: both kept in the notes
      const notes = lineStarting(s, 'Notes: ')!
      expect(notes).toContain(SRV.failedThenUntested)
      expect(notes).toContain(SRV.pooledEts)
    }
  })

  it('futures winning everywhere is the headline finding — only when no row of the board passes — and a finding, not a fault', () => {
    const s = outlookSummary(futuresWins, 'usdT', 'outlook').summary
    expect(gateLine(s)).toContain(
      "Pooled over h1–3, futures wins: no model on the leaderboard beat the futures curve with rRMSE below 1 and DM/HLN p below 0.10 over at least 24 scored origins — a finding, not a fault. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate.",
    )
    expect(lineStarting(s, 'Notes: ')).toContain(SRV.futuresWins)
  })

  it('track record building: every cell and row scored over 10 origins is its n only — no skill figure quoted — and the reliability line says only what is withheld', () => {
    const card = outlookSummary(building, 'usdT', 'scorecard').summary
    expect(card).toContain(`Skill of the ensemble vs futures (rRMSE, DM p, n; under 24 origins, n only): ${H12.map((h) => `h${h} n 10`).join(', ')}.`)
    expect(lineStarting(card, 'Leaderboard (')).toBe('Leaderboard (h1–3, by rRMSE vs futures; overlapping origins, read with the intervals): ets n 10 (under 24 origins: withheld); ensemble n 10 (under 24 origins: withheld); futures n 10 (under 24 origins: withheld); naive n 10 (under 24 origins: withheld). No Chronos-2 row (not run).')
    expect(card).not.toMatch(/0\.9\d? \(|DM p 0\./)
    expect(card).toContain('Track record building: 10 of 24 origins scored at h = 6: no reliability figure yet; a skill figure is quoted only where its own count reaches 24.')
    expect(gateLine(card)).toContain('Untested in every horizon bucket: fewer than 24 scored origins or no test result yet.')
    expect(outlookSummary(building, 'usdT', 'outlook').summary).toContain('Top methods (h1–3, by rRMSE vs futures; overlapping origins, read with the intervals): none scored over 24 origins yet.')
  })

  it('the ready view’s thin tail: h8–h12 (23 … 19 origins) are their n only, the scored horizons keep their figures', () => {
    const card = outlookSummary(ready(), 'usdT', 'scorecard').summary
    expect(card).toContain('Skill of the ensemble vs futures (rRMSE, DM p, n; under 24 origins, n only): h1 0.95 (0.20, 30), h2 0.95 (0.20, 29), h3 0.85 (0.30, 28), h4 1.05 (0.50, 27)')
    expect(card).toContain('h7 1.05 (0.50, 24), h8 n 23, h9 n 22, h10 n 21, h11 n 20, h12 n 19.')
  })

  it('no live vintage and a vintage the fan cannot use read the same page-owned state, and the server note that tells them apart is quoted', () => {
    // the server's notes as the summary says them: an operator remedy in words (A16)
    for (const [v, said] of [
      [noLive, 'no live forecast yet — run the monthly forecast (Data Center › Jobs)'],
      [noFan, SRV.noFan],
    ] as const) {
      const s = outlookSummary(v, 'usdT', 'outlook').summary
      expect(s).toContain('State: No live fan yet. The backtest is stored (run #7), but no fan is served: no live vintage is stored yet, or the stored one holds none of the methods the fan shows (the run notes say which).')
      expect(s).not.toContain('but no live vintage is')
      expect(lineStarting(s, 'Notes: ')).toContain(said)
      expect(s).toContain('Top methods (h1–3')
    }
    // no stocks-to-use vintage: both readings named, never "no WASDE table" alone
    expect(outlookSummary(noLive, 'usdT', 'outlook').summary).toContain('US stocks-to-use tercile not served (no WASDE table, or under three visible vintages)')
    // the ENSO state's own remedy in words, never the command
    expect(outlookSummary(noLive, 'usdT', 'outlook').summary).toContain('ENSO no ENSO series stored — refresh the procurement data (Data Center › Jobs);')
    expect(outlookSummary(noLive, 'usdT', 'outlook').summary).not.toMatch(/npm run|procurement\.data\.refresh/)
  })

  it('no run, malt and sugar: the server sentence as given, malt without origin, gate or track record, and sugar’s landed fan absent by design', () => {
    const none = outlookSummary(notComputed, 'usdT', 'outlook').summary
    expect(none).toContain('State: No price forecast for Corn yet. not computed — run the backtest from Data Center › Jobs or run the forecast backtest (Data Center › Jobs).')
    expect(none).toContain(`Notes: ${SRV.attempt}`)
    const m = outlookSummary(malt, 'landedPhpT', 'outlook').summary
    expect(m).toContain(`State: No price fan for Barley malt. ${SRV.malt}.`)
    // the server's sentence already carries the line's note: it is not repeated
    expect(m.match(/US feed barley/g)).toHaveLength(1)
    expect(m).toContain('line Barley malt, no listed future (a cost build-up prices it); data through n/a, as of today; no run;')
    expect(m).not.toMatch(/origin 2026|Track record building|Untested|run line|forecast origin|Regime at the/)
    expect(m).toContain('Promotion gate and track record: none. No forecast is run for Barley malt')
    expect(m).toContain('Market state as of today · no forecast is run for this line: ENSO ')
    const card = outlookSummary(malt, 'usdT', 'scorecard').summary
    expect(card).toContain('Skill of the ensemble vs futures (rRMSE, DM p, n): no cell for Malt; the grid also covers Corn.')
    // no fan is drawn: how the fan is chosen is not said
    expect(none).not.toContain('The fan is chosen')
    const sugar = outlookSummary(sugarRun, 'landedPhpT', 'outlook').summary
    expect(sugar).toContain('Fan, landed PHP/t: not served. Sugar is bought at the domestic regulated price, which the world contract does not price, so no landed PHP/t fan is built. The USD/t fan is the world-reference forecast.')
    expect(sugar).not.toContain('landed-cost legs and a budget USD/PHP rate')
    expect(sugar).toContain('World reference only: ICE Sugar No. 11 — world reference; the domestic SRA millsite price is charted on Requirements › Drivers.')
    expect(lineStarting(sugar, 'Notes: ')).toContain(SRV.sugarLanded)
    for (const x of [none, m, card, sugar]) noHoles(x)
  })

  it('the Scorecard tab quotes the landed fan from the Outlook tab, never as on screen', () => {
    const s = outlookSummary(ready(), 'landedPhpT', 'scorecard').summary
    expect(s.split('\n')[0]).toBe('MODELED landed PHP/t quoted from the Outlook tab (price uncertainty only; FX risk is measured in CFaR); the scores on screen are out of sample on contract settles in USD/t.')
    expect(s).not.toContain('landed cost on screen')
    expect(outlookSummary(ready(), 'landedPhpT', 'outlook').summary.split('\n')[0]).toMatch(/^MODELED landed cost on screen: /)
  })

  it('a live-sized board keeps the server’s gate notes on every tab and unit, so "the run notes say what each horizon shows" never points at a cut line', () => {
    const corn = fixture['/views/outlook?asset=corn'] as unknown as OutlookView
    const methods = ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'ensemble'] as const
    const family = { naive: 'naive', snaive: 'naive', futures: 'futures', wasde: 'judgment', ets: 'stat', theta: 'stat', arimax: 'stat', lgbm: 'ml', ensemble: 'ensemble' } as const
    const boardOf = (etsPasses: boolean) => methods.map((m, i) => ({ ...corn.leaderboard[0], method: m, family: family[m], rrmseVsFutures: m === 'ets' && etsPasses ? 0.9 : 1.31 - i * 0.031, ci: [1.2 - i * 0.03, 1.4 - i * 0.03] as [number, number], dmP: m === 'ets' && etsPasses ? 0.04 : 0.412 + i / 100 }))
    const fva = (['h1-3', 'h4-6', 'h7-12'] as const).flatMap((bucket) => (['naive', 'futures', 'stat', 'ml', 'ensemble'] as const).map((step, i) => ({ bucket, step, metric: 'mae' as const, value: 12.34 - i * 0.71, deltaVsPrev: i ? -0.71 : null, n: 101 })))
    const lines4 = ['corn', 'milling_wheat', 'soymeal', 'sugar'] as const
    const cells = lines4.flatMap((line) => Array.from({ length: 12 }, (_, i) => ({ line, target: 'price_usd' as const, h: i + 1, value: 1.123 + i / 100, ciLow: 1.01, ciHigh: 1.3, dmP: 0.456, n: 101 - i })))
    const flags = Array.from({ length: 6 }, (_, i) => `Flag ${i}: a long release-calendar sentence about the next WASDE and the COT schedule at the origin`)
    const vintages = Array.from({ length: 61 }, (_, i) => ({ origin: `2021-${String((i % 12) + 1).padStart(2, '0')}`, values: corn.hedgehog.realised.map(() => 180.5) }))
    const live = (over: Partial<OutlookView>): OutlookView => ({ ...corn, fva, skill: [{ benchmark: 'futures', metric: 'rrmse', cells }], regime: { ...corn.regime, flags }, hedgehog: { ...corn.hedgehog, vintages }, ...over })
    const cases: [OutlookView, string[]][] = [
      // the mirror: ets passes h1–3 pooled, the fan is futures everywhere — both server sentences must reach the reading
      [live({ leaderboard: boardOf(true), validation: 'passed', validationByBucket: { h1: 'passed', 'h1-3': 'passed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' }, provenance: { ...corn.provenance, note: note(SRV.lite, SRV.failedThenUntested, SRV.pooledEts, SRV.usdBudget, SRV.landed, SRV.hedgehog, SRV.stu, SRV.regime) } }), [SRV.failedThenUntested, SRV.pooledEts]],
      // futures wins everywhere: the longest gate line beside the server's futures-wins sentence
      [live({ leaderboard: boardOf(false), validation: 'failed', validationByBucket: ALL('failed'), provenance: { ...corn.provenance, note: note(SRV.lite, SRV.futuresWins, SRV.usdBudget, SRV.landed, SRV.hedgehog, SRV.stu, SRV.regime) } }), [SRV.futuresWins]],
      // ets shown at h1–h3 with the runner-up sentence
      [live({ leaderboard: boardOf(true), provenance: { ...corn.provenance, note: note(SRV.lite, SRV.shownEts, SRV.h1Ensemble, SRV.h3Ensemble, SRV.usdBudget, SRV.landed, SRV.hedgehog) } }), [SRV.shownEts, SRV.h1Ensemble]],
    ]
    for (const [v, keep] of cases) {
      for (const unit of ['usdT', 'landedPhpT'] as const) {
        for (const t of OUTLOOK_TABS) {
          const s = outlookSummary(v, unit, t.tab).summary
          expect(s).not.toContain('[truncated]')
          expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
          const notes = lineStarting(s, 'Notes: ')!
          for (const k of keep) expect(notes, `${unit} ${t.tab}: ${k.slice(0, 40)}`).toContain(k)
        }
      }
    }
  })

  it('every server-shaped view fits the asset budget less the headroom, uncut, on both tabs and units', () => {
    for (const v of [ready(), disagree, mirror, building, futuresWins, noLive, noFan, notComputed, malt, sugarRun]) {
      for (const unit of ['usdT', 'landedPhpT'] as const) {
        for (const t of OUTLOOK_TABS) {
          const s = outlookSummary(v, unit, t.tab).summary
          expect(s).not.toContain('[truncated]')
          expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
          noHoles(s)
          noClock(s)
        }
      }
    }
  })
})

// The Strategy builder (Stage 9) over the fixture's strategy view (a run whose forecast passes at
// h1–h4: a layer card and a wait card the release blackout clips) and hand-made variants shaped as
// the engine answers on the demo database — no run (decision 16), the gated forecast beside the
// strategy-backtest validation (decision 2), the substitution not judged and no budget (§5a,
// decision 14), the sugar lines without a decision backtest — plus digest stability, a null-heavy
// view and a live-sized one (twelve cards on screen, a 3 KB note) that must fit the asset budget uncut.
describe('strategy summary (pure)', () => {
  const strategy = fixture['/views/strategy?asset=corn'] as unknown as StrategyView
  const [layer, wait] = strategy.recommendations
  const noTilt = (hh: number) => ({ kind: 'forecast' as const, label: `No forecast tilt: futures wins at h${hh}`, value: 'Futures-implied (model not promoted)', asOf: '2026-10-31', stance: 'absent' as const, modeled: false, source: 'proc_forecast_scores backtest #3' })
  const failedBacktest: StrategyView['backtest'] = {
    ...strategy.backtest!,
    results: strategy.backtest!.results.map((r) => (r.strategy === 'ladder_model' ? { ...r, savingPhpPerT: { mean: 120, ciLo: -110, ciHi: 950 }, permutation: { pValue: 40 / 128, nullMean: 30, null95: 610, nShifts: 127 } } : r)),
    permutationP: 40 / 128,
    regimeRobust: false,
  }
  const demo: StrategyView = {
    ...strategy,
    asOf: '2026-11-12',
    runId: 7,
    calendar: {
      ...strategy.calendar,
      components: strategy.calendar.components.map((c) => (c.key === 'forecast' || c.key === 'seasonal' ? { ...c, gated: true, scores: c.scores.map(() => null), gateReason: c.key === 'forecast' ? 'futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins' : 'ZC instrument walk-forward (seasonal-window strategy) failed: winRate 64 %, avg $27.95, t = 0.13 — no window counts' } : c)),
    },
    recommendations: [{ ...layer, runId: 7, validation: 'failed', evidence: [...layer.evidence.filter((e) => e.kind !== 'forecast'), noTilt(5)] }, { ...wait, runId: 7, validation: 'failed', evidence: [noTilt(11)] }],
    backtest: failedBacktest,
  }
  /** recommend.ts's chips: the validation chip (kind 'forecast', its value the run's read) and decision 20's awaiting chip, after the coverage chip that counts the same tonnes. */
  const validationChip = (value: string) => ({ kind: 'forecast' as const, label: 'Strategy backtest (ladder_model vs ratable)', value, asOf: '2026-11-12', stance: 'neutral' as const, modeled: true, source: 'proc_strategy_backtests run #5 (2014-06 → 2026-10)' })
  const netted = { kind: 'coverage' as const, label: 'Mar ’27 price-protected', value: '85.2 % of P50 83,600 t (target 85 %, min 70 %, max 90.9 %, 60,000 t awaiting approval counted)', asOf: '2026-11-12', stance: 'neutral' as const, modeled: false, source: 'coverage ladder v1' }
  const awaiting = { kind: 'coverage' as const, label: 'Awaiting approval', value: '60,000 t (approval #12)', asOf: '2026-11-12', stance: 'neutral' as const, modeled: false, source: 'proc_contracts and proc_hedges in state submitted: counted as covered for this month (decision 20)' }
  const unfixed = { kind: 'coverage' as const, label: 'On basis, futures not fixed', value: '7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again', asOf: '2026-11-12', stance: 'neutral' as const, modeled: false, source: 'proc_contracts priced on basis or to be fixed, counted by the ladder, less their proc_fixations' }

  it('Windows & actions: the prefixes, the run, the window score with its gated signal, the attractiveness and every card with its validation and forecast lines as the page prints them, then the gap and the seasonal windows', () => {
    const s = strategySummary(strategy, 'windows')
    const rows = s.summary.split('\n')
    expect(s.label).toBe('Strategy — Corn · Windows & actions')
    expect(rows[0]).toBe("MODELED recommendations sized inside the policy; a card's validation is its line's strategy backtest unless a forecast tilt applies.")
    expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(rows[2]).toBe('Strategy for Corn: lines Yellow corn; as of 2026-11-06; run #14; policy v1; tab Windows & actions.')
    expect(s.summary).toContain('gated: Positioning (COT) — COT delayed to Mon 16-Nov (CFTC backlog).')
    // the calendar's total row, as WindowCalendar prints it (fmtSigned at 2 dp)
    expect(s.summary).toContain('Attractiveness by month: Dec ’26 +0.33, Jan ’27 +0.39, Feb ’27 +0.42, Mar ’27 +0.38, Apr ’27 +0.20, May ’27 +0.07, Jun ’27 −0.06, Jul ’27 −0.15, Aug ’27 −0.18, Sep ’27 −0.12, Oct ’27 −0.01, Nov ’27 +0.11.')
    expect(s.summary).toContain('Carry (Yellow corn): Curve carry +$3.4 /t vs physical carry $4.9 /t')
    expect(s.summary).toContain('Recommendations, Yellow corn (run #14): 2 cards on screen, 0 months inside policy (folded).')
    // the card's figures in the card's own formats (fmtKt, fmtPhpCompactSigned, the coverage at 1 and 0 dp)
    // A4: the line's nearest action month in full — its window, notional, worst case, agreement and evidence chips beside the card's lines
    const mar = lineStarting(s.summary, '- Mar ’27: ')!
    expect(mar).toMatch(/^- Mar ’27: Layer in 12\.0 kt \(8\.0 kt – 16\.0 kt\), CFR basis contract, fix futures, medium confidence; window 11 Nov 2026 → 15 Dec 2026; validation: Forecast gate passed at h4: the model tilt is applied; forecast: Ensemble h4 vs futures: P50 /)
    expect(mar).toContain(
      '; cover 71.8% → target 85%; notional ₱237.9M ($3.7M at 63.65); saving vs ratable +₱9.6M [−₱4.8M, +₱24M]; worst case −₱31.2M; agreement 80% (strong agreement); 3 tranches every 10 d, complete by 15 Dec 2026; requires Head of Procurement; actions: Send to committee; against: The curve carries $3.4/t to May',
    )
    expect(mar).toContain('; evidence (stance · label: value, as-of): contradicts · Mar → May spread: +$3.4/t (physical carry ≈ $4.9/t) (2026-11-06) MODELED; supports · ZC 4-year inflation-adjusted percentile: 27th (buy below the 30th) (2026-11-06) MODELED; ')
    // every later month as its one-line row: month, action and size, instrument, confidence, approver
    expect(s.summary).toContain('Later months (one-line rows on screen): Sep ’27 Wait, low confidence, approver Head of Procurement.')
    expect(lineStarting(s.summary, '- Sep ’27: ')).toBeUndefined()
    // every gap month in the table's figures: cover/the reachable target the table prints (the band's own where the P10 cap
    // holds it, as the table's 'band 100%' beneath), the reachable gap, the cap where it binds, the status off band
    const gap = lineStarting(s.summary, 'Coverage gap to the reachable target (Yellow corn, as booked; cover/target (band), gap, ')!
    expect(gap).toMatch(/: Nov ’26 93\.5%\/95% \(band 100%\) gap 1\.5 kt cap 95%; Dec ’26 /)
    expect(gap).toMatch(/; Jan ’27 51\.5%\/94% \(band 100%\) gap 36\.7 kt cap 94% below minimum; /)
    expect(gap).toMatch(/; Jul ’27 10\.0%\/25% \(band 45%\) gap 13\.5 kt cap 25% capped at P10; /)
    expect(gap).toMatch(/; Sep ’27 15\.9%\/30% gap 13\.4 kt\.$/)
    expect(gap).not.toMatch(/\/100% gap/)
    expect(s.summary).toContain('Seasonal windows (Index (1 Jan = 100), ZC continuous front; mean price move, its own sign): Jul ’27 → Oct ’27 −6.2 %, won 69% of 16; Feb ’27 → Apr ’27 +4.1 %, won 63% of 16; instrument walk-forward passed')
    expect(s.summary).not.toMatch(/buy before|defer until/i)
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('Landed cost and Evidence: each tab carries what it shows — the build-up leg by leg, the origin table and the substitution; the backtest per line and the cost at risk — and the cards as one line', () => {
    const l = strategySummary(strategy, 'landed-cost')
    expect(l.label).toBe('Strategy — Corn · Landed cost')
    expect(l.summary).toContain('Landed cost of Yellow corn from United States: ₱21,968 /t (15 legs, 9 MODELED); budget ₱21,400 /t. Priced at Spot USD/PHP 63.143 (BSP weighted average, 06 Nov 2026) · budget rate 63.650. FX to pesos ₱0 /t — 63.143 PHP/USD · spot · BSP weighted average · 2026-11-06.')
    // every leg of the waterfall in its order, MODELED where hatched; the duty note and the legs' sources under the chart
    expect(l.summary).toContain("Build-up (₱/t, the waterfall's legs in order, MODELED where hatched): Contract price (FOB) ₱14,132; Ocean freight ₱5,531 MODELED; Marine insurance 0.3% ₱59 MODELED; FX to pesos ₱0; Duty 5% MFN in-quota ₱986; ")
    expect(lineStarting(l.summary, 'Build-up ')!.split('; ')).toHaveLength(15)
    expect(l.summary).toContain('Duty MFN 5% in-quota — EO 62 corn schedule, in-quota 5 % (MAV 500 kt for 2026 under EO 129); Tariff Commission.')
    expect(l.summary).toContain('Leg sources: CBOT ZC settle 2026-11-06 + modeled Gulf basis · USDA AMS Grain Transportation Report: US Gulf → Japan grain freight · ')
    // the origin table row by row: the origin the waterfall shows first, then by landed cost, each with FOB, freight, duty, landed and the gap to the cheapest
    const origins = lineStarting(l.summary, 'Landed cost by origin (the table at the spot rate, cash view DDP mill; the origin shown first, then by landed cost): ')!
    expect(origins).toMatch(/: United States \(shown\): FOB \$[\d.]+, freight \$[\d.]+ MODELED, duty MFN 5% · in-quota, landed ₱21,968 \/t, \+₱3,668 vs cheapest/)
    expect(origins).toContain('; Philippines (domestic): FOB n/a, freight n/a, duty Domestic: no duty, landed ₱18,300 /t, cheapest — PSA yellow corn farmgate ')
    expect(origins).toContain('; Myanmar (unverified): FOB $235.0, freight $38.0 MODELED, duty ATIGA 5%, landed ₱19,377 /t, +₱1,077 vs cheapest — ATIGA corn rate unverified')
    expect(origins).not.toContain('more origin')
    expect(l.summary).toContain('Substitution (feed wheat ÷ corn landed): 0.832 at 2026-11-06: Feed wheat cheaper per unit of energy; switches poultry 0.933, swine 0.959; with corn at ₱20,640 /t feed wheat wins below ₱19,257 /t (poultry), ₱19,794 /t (swine). Least-cost ration LP not run:')
    expect(l.summary).not.toContain('Coverage gap to the reachable target')
    const e = strategySummary(strategy, 'evidence')
    // A10: every column of the backtest table per strategy (achieved ₱/t first, as the table), and the regime rows behind the chip
    expect(e.summary).toMatch(
      /Decision backtest of Yellow corn 2018-06 → 2026-10 \(8\.4 years, saving vs ratable \[95% CI\]\): Ratable \(buy evenly\) achieved ₱[\d,]+ \/t, saving ₱0 \/t \[₱0, ₱0\], P\(beat ratable\) n\/a, worst 12 m ₱0, CFaR95 ₱2,310 \/t, turnover 1\.0×; Budget lock \(fix at budget\) achieved ₱[\d,]+ \/t, saving −₱280 \/t \[−₱610, ₱50\], P\(beat ratable\) 41%, worst 12 m −₱1,140, CFaR95 ₱1,880 \/t, turnover 0\.6×;/,
    )
    expect(e.summary).toMatch(
      /Policy ladder \+ signal tilt achieved ₱[\d,]+ \/t, saving ₱460 \/t \[₱110, ₱810\], P\(beat ratable\) 71%, worst 12 m −₱760, CFaR95 ₱2,120 \/t, turnover 1\.9×; Perfect foresight \(ceiling\) achieved ₱[\d,]+ \/t, saving ₱1,690 \/t \[₱1,420, ₱1,960\], P\(beat ratable\) 100%, worst 12 m ₱0, CFaR95 ₱1,640 \/t, turnover 2\.6×; permutation p 0\.08 over 78 circular shifts; survives regimes; saving ex-regime \(Policy ladder \+ signal tilt\): El Niño 22 months, ₱414 \/t\./,
    )
    expect(e.summary).toMatch(/Cost at risk, 11 months \(MODELED, 2,000 paths, seed 20261108\): before expected ₱11\.1B, P95 ₱14\.4B, CFaR95 ₱3\.\dB, P\(cost > budget\) 56%; after the proposed actions expected ₱[\d.]+B, .*; budget ₱10\.7B\./)
    // the cards are the Windows & actions tab's: one line here, each line with its run, its cards and its nearest action month;
    // the window score and the carry are that tab's too
    for (const s of [l.summary, e.summary]) {
      expect(s).toContain('Recommendations (on the Windows & actions tab, not on this screen): Yellow corn (run #14) 2 cards, 0 months inside policy, nearest Mar ’27 Layer in 12.0 kt, CFR basis contract, fix futures, medium confidence, approver Head of Procurement.')
      expect(lineStarting(s, '- Mar ’27: ')).toBeUndefined()
      expect(s).not.toMatch(/Window score of|Attractiveness by month|Carry \(/)
      noClock(s)
      noHoles(s)
    }
    // Windows & actions keeps the cards in full beside the calendar
    const w = strategySummary(strategy, 'windows').summary
    expect(lineStarting(w, '- Mar ’27: ')).toBeDefined()
    expect(w).toContain('Recommendations, Yellow corn (run #14): 2 cards on screen')
    expect(w).not.toContain('not on this screen')
  })

  it('a calendar row that prints one score for consecutive months reads as a span (a flat row is one item, not twelve)', () => {
    const flat = { ...strategy, calendar: { ...strategy.calendar, total: strategy.calendar.total.map((_, i) => (i < 9 ? -0.25 : 0.1)) } }
    expect(strategySummary(flat, 'windows').summary).toContain('Attractiveness by month: Dec ’26 – Aug ’27 −0.25, Sep ’27 – Nov ’27 +0.10.')
  })

  it('the demo database’s run: the gated forecast and seasonal signals with their reasons, and each card’s strategy-backtest validation kept apart from its forecast line (decision 2)', () => {
    const s = strategySummary(demo, 'windows').summary
    expect(s).toContain('gated: Seasonal window — ZC instrument walk-forward (seasonal-window strategy) failed: win rate 64 %, avg $27.95, t = 0.13 — no window counts; Validated model tilt — futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins; Positioning (COT) — COT delayed')
    expect(lineStarting(s, '- Mar ’27: ')).toContain('validation: Strategy backtest: no significant saving vs ratable (p 0.31); forecast: No forecast tilt: futures wins at h5;')
    expect(s).toContain('Later months (one-line rows on screen): Sep ’27 Wait, low confidence, approver Head of Procurement.')
    // the regime rows that explain 'not regime-robust' (A10)
    expect(strategySummary(demo, 'evidence').summary).toContain('permutation p 0.31 over 127 circular shifts; not regime-robust; saving ex-regime (Policy ladder + signal tilt): El Niño 22 months, ₱414 /t.')
  })

  it('cards in recommend.ts’s shape: the validation the run read (verbatim, whichever kind-forecast chip comes first), the tonnes awaiting approval a month counts, the tranches and a release blackout holding them, each line under its own run', () => {
    const read = 'Strategy backtest: no significant saving vs ratable (CI −50…900, p 0.06)'
    const blackout = 'WASDE-678 is due 2026-11-13T17:00:00Z (verified, during or within 24 h of the as-of day): tranches start from 2026-11-14, after the release'
    const jan: RecommendationView = {
      ...layer,
      id: 301,
      runId: 7,
      deliveryMonth: '2027-01',
      validation: 'failed',
      evidence: [...layer.evidence.filter((e) => e.kind !== 'forecast'), noTilt(3), unfixed, validationChip(read)],
      tranches: { count: 1, cadenceDays: 7, completeBy: '2026-11-20' },
      clips: [
        { rule: 'liquidity', before: 12_000, after: 12_000, reason: 'not judged: no margin facility recorded (CFR basis contract, fix futures carries an exchange leg)' },
        { rule: 'release_blackout', before: 12_000, after: 12_000, reason: blackout },
      ],
    }
    // the validation chip ahead of the gated forecast chip: still no tilt, still the run's read
    const feb: RecommendationView = { ...jan, id: 302, deliveryMonth: '2027-02', evidence: [validationChip(read), noTilt(4)], clips: [], tranches: { count: 0, cadenceDays: 0, completeBy: '2026-11-12' } }
    // the next month counts 60,000 t awaiting approval: 0 t, folded
    const mar: RecommendationView = { ...jan, id: 303, deliveryMonth: '2027-03', action: 'wait', sizeT: 0, sizeRangeT: [0, 0], instrument: 'none', tranches: { count: 0, cadenceDays: 0, completeBy: '2026-11-12' }, clips: [], allowedActions: [], blockedReason: 'No tonnes to submit: the recommendation is to wait', evidence: [noTilt(5), netted, awaiting, validationChip(read)] }
    const v: StrategyView = { ...demo, recommendations: [jan, feb, mar] }
    const s = strategySummary(v, 'windows').summary
    const j = lineStarting(s, '- Jan ’27: ')!
    expect(j).toContain(`validation: ${read}; forecast: No forecast tilt: futures wins at h3;`)
    // the unfixed-basis chip, behind the card's three evidence rows on screen, is quoted beside the cover
    expect(j).toContain('; cover 71.8% → target 85%; on basis, futures not fixed: 7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again; ')
    expect(j).toContain('; 1 tranche, complete by 20 Nov 2026; ')
    expect(j).toContain(`; release blackout: ${blackout}; against: `)
    // a row that changes nothing is never 'clipped'
    expect(j).not.toContain('clipped:')
    expect(lineStarting(strategySummary({ ...v, recommendations: [feb] }, 'windows').summary, '- Feb ’27: ')).toContain(`validation: ${read}; forecast: No forecast tilt: futures wins at h4;`)
    expect(s).toContain('Recommendations, Yellow corn (run #7): 2 cards on screen, 1 month inside policy (folded).')
    expect(s).toContain('Inside policy: Mar ’27 Wait, awaiting approval: 60,000 t (approval #12).')
    // on screen, a month counting tonnes awaiting approval says so beside its cover
    const shown = strategySummary({ ...v, recommendations: [{ ...mar, allowedActions: ['withdraw'] }] }, 'windows').summary
    expect(lineStarting(shown, '- Mar ’27: ')).toContain('; cover 71.8% → target 85%, counting awaiting approval: 60,000 t (approval #12); ')
    // wheat: each line names its own run, in the head and over its cards
    const wheat: StrategyView = { ...v, asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [{ ...jan, line: 'milling_wheat' }, { ...jan, id: 402, runId: 8, line: 'feed_wheat' }] }
    // the Monthly plan of a two-line asset, every month compared with a long rule sentence, fits uncut: months beyond the room are counted
    const row = demo.plan.lines[0].rows.find((r) => r.action?.hedge != null)!
    const longWhy = `${row.action!.hedge!.why} `.repeat(4)
    const compared = demo.plan.lines[0].rows.map((r) => ({ ...r, action: { ...row.action!, hedge: { ...row.action!.hedge!, why: longWhy } } }))
    const twoLines = { ...demo.plan, lines: [{ ...demo.plan.lines[0], line: 'milling_wheat' as const, rows: compared }, { ...demo.plan.lines[0], line: 'feed_wheat' as const, rows: compared }] }
    const planned = strategySummary({ ...wheat, plan: twoLines }, 'plan').summary
    expect(planned).not.toContain('[truncated]')
    expect(utf8(planned)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
    expect(planned).toContain('Milling wheat plan (run #14): ')
    expect(planned).toContain('Feed wheat plan (run #14): ')
    const w = strategySummary(wheat, 'windows').summary
    expect(w).toContain('Strategy for Wheat: lines Milling wheat · Feed wheat; as of 2026-11-12; Milling wheat run #7 · Feed wheat run #8; policy v1;')
    expect(w).toContain('Recommendations, Milling wheat (run #7): 1 card on screen')
    expect(w).toContain('Recommendations, Feed wheat (run #8): 1 card on screen')
    noHoles(w)
    noClock(s)
  })

  it('A4 and A7: every later month’s brief names month, action, size, instrument, confidence and approver; a card whose approval has ended is closed with no action, never the server’s refusal', () => {
    const later = { ...layer, id: 801, deliveryMonth: '2027-04', sizeT: 23_600, instrument: 'cfr_basis_fix_futures' as const, confidence: 'low' as const, requiredTier: 'cfo' as const, approvalId: 14, state: 'submitted' as const }
    const s = strategySummary({ ...strategy, recommendations: [layer, later] }, 'windows').summary
    expect(lineStarting(s, 'Later months (one-line rows on screen): ')).toBe(
      `Later months (one-line rows on screen): Apr ’27 Layer in 23.6 kt, CFR basis contract, fix futures, low confidence, approver CFO, approval #14 submitted.`,
    )
    // the featured card's approval has been executed: closed, no action — never "Approve is not available from executed"
    const done = { ...layer, approvalId: 12, state: 'executed' as const, allowedActions: [], blockedReason: 'Approve is not available from executed' }
    const c = lineStarting(strategySummary({ ...strategy, recommendations: [done] }, 'windows').summary, '- Mar ’27: ')!
    expect(c).toContain('; executed (approval #12); closed (executed), no action; ')
    expect(c).not.toContain('not available from')
    // an open card without an action keeps the server's reason, its remedy in words
    const blocked = { ...layer, allowedActions: [], blockedReason: 'No reference settle to price a draft: run npm run data:yahoo' }
    expect(lineStarting(strategySummary({ ...strategy, recommendations: [blocked] }, 'windows').summary, '- Mar ’27: ')).toContain('; no action: No reference settle to price a draft: refresh the market prices (Data Center › Jobs); ')
  })

  it('no run, not judged, no budget and the lines without a decision backtest read as the page says them', () => {
    const noRun = { ...strategy, runId: null, recommendations: [], calendar: { months: [], components: [], total: [] }, cfar: null, backtest: null }
    const none = strategySummary(noRun, 'evidence').summary
    // every remedy said as where the fix lives (A16): no npm command, no job id
    expect(none).toContain('as of 2026-11-06; no strategy run yet (run the strategy job (Data Center › Jobs)); policy v1')
    expect(none).toContain('Recommendations: none. No strategy run yet: run the strategy job (Data Center › Jobs).')
    expect(strategySummary(noRun, 'windows').summary).toContain('Recommendations: none. No strategy run yet: run the strategy job (Data Center › Jobs).')
    expect(strategySummary(noRun, 'windows').summary).toContain('Window score: not scored for Yellow corn yet (the strategy job writes it: Data Center › Jobs).')
    expect(none).toContain('No decision backtest of Yellow corn yet: No strategy backtest is stored for Yellow corn: run the decision backtest (Data Center › Jobs: the forecast backtest job’s Decision backtest variant).')
    expect(none).toContain('Cost at risk: none. No strategy run yet: run the strategy job (Data Center › Jobs).')
    expect(none).not.toContain('`')
    expect(none).not.toMatch(/npm run|procurement\.(strategy|backtest)/)
    const notJudged = strategySummary({ ...strategy, substitution: { ...strategy.substitution!, current: { ratio: null, verdict: 'indifferent', asOf: null } }, landed: { ...strategy.landed!, budgetPhpT: null } }, 'landed-cost').summary
    expect(notJudged).toContain('Substitution (feed wheat ÷ corn landed): Not judged (no landed price pair at the as-of); switches poultry 0.933, swine 0.959.')
    expect(notJudged).not.toMatch(/Indifferent/)
    expect(notJudged).toContain('(15 legs, 9 MODELED); No budget for Yellow corn.')
    const noBudget = strategySummary({ ...strategy, cfar: { ...strategy.cfar!, budgetPhp: null, before: { ...strategy.cfar!.before, pOverBudget: null } } }, 'evidence').summary
    expect(noBudget).toMatch(/before expected ₱11\.1B, P95 ₱14\.4B, CFaR95 ₱3\.\dB, P\(cost > budget\) n\/a; .*; No budget for Yellow corn over the horizon\./)
    const sugar = strategySummary({ ...strategy, asset: 'sugar', line: 'sugar', lines: ['sugar', 'molasses', 'ethanol'], recommendations: [], backtest: null, substitution: null }, 'evidence').summary
    expect(sugar).toContain('Sugar (domestic, SRA-regulated): no decision backtest: No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only).')
    expect(sugar).toContain('Molasses (Ginebra): no decision backtest: No decision backtest: cash-only / regulated line (molasses: SRA-regulated, no free price series).')
    expect(sugar).toContain('Ethanol (bought-in, Ginebra): no decision backtest: No decision backtest: cash-only / regulated line (ethanol: bought-in, no reference price).')
    expect(strategySummary({ ...strategy, asset: 'soymeal', line: 'soymeal', lines: ['soymeal'] }, 'landed-cost').summary).not.toContain('Substitution')
  })

  it('digests are stable for equal input and change with the tab on screen; a null-heavy view reads n/a, never NaN, undefined or null', () => {
    for (const t of STRATEGY_TABS) expect(summaryDigest(strategySummary(strategy, t.tab).summary)).toBe(summaryDigest(strategySummary(structuredClone(strategy), t.tab).summary))
    expect(new Set(STRATEGY_TABS.map((t) => strategySummary(strategy, t.tab).summary)).size).toBe(STRATEGY_TABS.length)
    const holes: RecommendationView = { ...layer, expectedSavingVsRatablePhp: { value: null, ciLow: null, ciHigh: null }, worstCasePhp: null, evidence: [], allowedActions: [], blockedReason: null, state: null }
    const empty: StrategyView = { ...strategy, seasonal: null, carry: null, substitution: null, landed: null, backtest: null, cfar: null, coverageGap: [], recommendations: [holes], calendar: { ...strategy.calendar, total: strategy.calendar.total.map(() => null) } }
    for (const t of STRATEGY_TABS) {
      const s = strategySummary(empty, t.tab).summary
      noHoles(s)
      noClock(s)
    }
    expect(strategySummary(empty, 'windows').summary).toContain('saving vs ratable n/a')
    expect(strategySummary(empty, 'windows').summary).toContain('Attractiveness by month: Dec ’26 – Nov ’27 —.')
    expect(strategySummary(empty, 'landed-cost').summary).toContain('Landed cost: none for Yellow corn (no reference price).')
  })

  it('a live-sized run (twelve cards on screen with long sentences, a 3 KB note) fits the asset budget uncut on every tab: the cards take the room left, the rest are named', () => {
    const months = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']
    const long = 'A long engine sentence about the window, the gap and the clips, as the strategy job words it for a committee reader, with every figure named. '.repeat(3)
    const cards: RecommendationView[] = months.map((m, i) => ({ ...layer, id: 500 + i, runId: 7, deliveryMonth: m, text: long, counterArgument: long, evidence: [...layer.evidence, noTilt(i + 1)] }))
    const big: StrategyView = { ...demo, recommendations: cards, provenance: { ...demo.provenance, note: LONG_NOTE } }
    for (const t of STRATEGY_TABS) {
      const s = strategySummary(big, t.tab)
      expect(s.summary).not.toContain('[truncated]')
      expect(utf8(s.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
      expect(utf8(resolvedWith('asset', s))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
      expect(lineStarting(s.summary, 'Notes: ')).toMatch(/ · \+\d+ more caveats$/)
      noHoles(s.summary)
      if (t.tab === 'windows') {
        // the nearest month in full, every later month as its one-line row, what they share said once (G1)
        expect(lineStarting(s.summary, '- Nov ’26: Layer in 12.0 kt (8.0 kt – 16.0 kt), ')).toBeDefined()
        expect(lineStarting(s.summary, 'Later months ')).toBe(
          'Later months (one-line rows on screen; all Layer in; CFR basis contract, fix futures, medium confidence, approver Head of Procurement unless noted): Dec ’26 12.0 kt; Jan ’27 12.0 kt; Feb ’27 12.0 kt; Mar ’27 12.0 kt; Apr ’27 12.0 kt; May ’27 12.0 kt; Jun ’27 12.0 kt; Jul ’27 12.0 kt; Aug ’27 12.0 kt; Sep ’27 12.0 kt; Oct ’27 12.0 kt.',
        )
      } else if (t.tab === 'plan') {
        // the plan names each month's action itself, in the plan helpers' strings
        expect(s.summary).toContain('Monthly plan: rows are delivery months')
        expect(s.summary).toContain('Yellow corn plan (run #14): Nov ’26: ')
      } else {
        // the other tabs carry the cards as one line, the nearest month as its row
        expect(s.summary).toContain('Recommendations (on the Windows & actions tab, not on this screen): Yellow corn (run #7) 12 cards, 0 months inside policy, nearest Nov ’26 Layer in 12.0 kt, CFR basis contract, fix futures, medium confidence, approver Head of Procurement.')
      }
    }
    // a multi-line asset: the room never runs out before the second line is counted and its cards named
    const wheat: StrategyView = { ...big, asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [...cards.map((r) => ({ ...r, line: 'milling_wheat' as const })), ...cards.map((r) => ({ ...r, id: r.id + 100, runId: 8, line: 'feed_wheat' as const }))] }
    // the Monthly plan of a two-line asset, every month compared with a long rule sentence, fits uncut: months beyond the room are counted
    const row = demo.plan.lines[0].rows.find((r) => r.action?.hedge != null)!
    const longWhy = `${row.action!.hedge!.why} `.repeat(4)
    const compared = demo.plan.lines[0].rows.map((r) => ({ ...r, action: { ...row.action!, hedge: { ...row.action!.hedge!, why: longWhy } } }))
    const twoLines = { ...demo.plan, lines: [{ ...demo.plan.lines[0], line: 'milling_wheat' as const, rows: compared }, { ...demo.plan.lines[0], line: 'feed_wheat' as const, rows: compared }] }
    const planned = strategySummary({ ...wheat, plan: twoLines }, 'plan').summary
    expect(planned).not.toContain('[truncated]')
    expect(utf8(planned)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
    expect(planned).toContain('Milling wheat plan (run #14): ')
    expect(planned).toContain('Feed wheat plan (run #14): ')
    const w = strategySummary(wheat, 'windows').summary
    expect(w).not.toContain('[truncated]')
    expect(w).toContain('Recommendations, Milling wheat (run #7): 12 cards on screen, 0 months inside policy (folded).')
    expect(w).toContain('Recommendations, Feed wheat (run #8): 12 cards on screen, 0 months inside policy (folded).')
    // each line's nearest month in full, every later month listed
    expect(w.split('\n').filter((l) => l.startsWith('- Nov ’26: '))).toHaveLength(2)
    const later = w.split('\n').filter((l) => l.startsWith('Later months (one-line rows on screen; all Layer in; '))
    expect(later).toHaveLength(2)
    for (const l of later) for (const m of ['Dec ’26', 'Jan ’27', 'Feb ’27', 'Mar ’27', 'Apr ’27', 'May ’27', 'Jun ’27', 'Jul ’27', 'Aug ’27', 'Sep ’27', 'Oct ’27']) expect(l, m).toContain(`${m} 12.0 kt`)
  })

  it('G1: a two-line asset names every month of both lines — the attributes they share said once, unless noted — and never folds a month counting tonnes awaiting approval, even when the room runs short', () => {
    const months = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']
    const awaiting25 = { ...awaiting, value: '25,000 t (approval #3)' }
    const card = (line: 'milling_wheat' | 'feed_wheat', runId: number, m: string, i: number): RecommendationView => ({
      ...layer,
      id: 900 + runId * 100 + i,
      runId,
      line,
      deliveryMonth: m,
      sizeT: 2_000 + 1_000 * i,
      sizeRangeT: [1_000, 3_000 + 1_000 * i],
      // the wheat run's mix: the nearest months physical at a fixed price for the Head of Procurement, the rest on basis for the CFO
      instrument: i < 3 ? ('physical_fixed' as const) : ('cfr_basis_fix_futures' as const),
      requiredTier: i < 2 ? ('head_procurement' as const) : ('cfo' as const),
      confidence: 'low' as const,
      approvalId: null,
      state: null,
      evidence: line === 'milling_wheat' && m === '2027-04' ? [...layer.evidence, awaiting25] : layer.evidence,
    })
    // feed wheat: four months inside policy (Wait), the rest layered
    const feed = months.map((m, i) => (i < 2 || i > 9 ? { ...card('feed_wheat', 6, m, i), action: 'wait' as const, sizeT: 0, sizeRangeT: [0, 0] as [number, number], instrument: 'none' as const, allowedActions: [], tranches: { count: 0, cadenceDays: 0, completeBy: '2026-11-12' } } : card('feed_wheat', 6, m, i)))
    const v: StrategyView = { ...demo, asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [...months.map((m, i) => card('milling_wheat', 7, m, i)), ...feed] }
    const onScreen = (s: string, line: 'milling_wheat' | 'feed_wheat'): string[] => {
      const head = `Recommendations, ${line === 'milling_wheat' ? 'Milling wheat' : 'Feed wheat'} (run #`
      const rows = s.split('\n')
      const from = rows.findIndex((l) => l.startsWith(head))
      const to = rows.findIndex((l, k) => k > from && (l.startsWith('Recommendations, ') || l.startsWith('Coverage gap')))
      return rows.slice(from, to < 0 ? undefined : to)
    }
    for (const note of [demo.provenance.note, LONG_NOTE]) {
      const s = strategySummary({ ...v, provenance: { ...v.provenance, note } }, 'windows').summary
      expect(s).not.toContain('[truncated]')
      expect(utf8(s)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
      for (const line of ['milling_wheat', 'feed_wheat'] as const) {
        const block = onScreen(s, line).join('\n')
        // every month of the line is named: its featured card, a later-month row or the fold
        for (const m of months) expect(block, `${line} ${m}`).toContain(monthLabel(m))
      }
      // the shared attributes once, the months naming only where they differ
      const milling = onScreen(s, 'milling_wheat').find((l) => l.startsWith('Later months '))!
      expect(milling).toMatch(/^Later months \(one-line rows on screen; all Layer in; CFR basis contract, fix futures, low confidence, approver CFO unless noted\): Dec ’26 3\.0 kt \(Fixed-price physical, approver Head of Procurement\); Jan ’27 4\.0 kt \(Fixed-price physical\); Feb ’27 5\.0 kt; /)
      // the month whose card counts tonnes awaiting approval is always there, with the tonnes and the approval
      expect(milling).toContain('Apr ’27 7.0 kt, awaiting approval: 25,000 t (approval #3)')
      expect(onScreen(s, 'feed_wheat').find((l) => l.startsWith('Inside policy: '))).toBe('Inside policy: Nov ’26 Wait; Dec ’26 Wait; Sep ’27 Wait; Oct ’27 Wait.')
    }
    // squeezed: a gap table and gate reasons that leave the month lists little room — the queued month stays named in
    // full, every other month at least in the fold's count with its months
    const gate = `${'a gate reason the engine words with its figures, its run and the command that refreshes it; '.repeat(4)}`.slice(0, 300)
    const squeezed: StrategyView = {
      ...v,
      provenance: { ...v.provenance, note: LONG_NOTE },
      calendar: { ...v.calendar, components: v.calendar.components.map((c) => ({ ...c, gated: true, scores: c.scores.map(() => null), gateReason: gate })) },
      coverageGap: months.map((m, i) => ({ ...v.coverageGap[0], month: m, priceProtectedPct: 10 + i, targetPct: 85, maxPct: 100, p10CapPct: 60, effectiveMinPct: 50, effectiveMaxPct: 60, gapToTargetT: 20_000 + i * 1_000, gapToBandTargetT: 30_000 + i * 1_000, status: 'capped' as const })),
      recommendations: v.recommendations.map((r) => ({ ...r, text: `${r.text} ${'and a clause the engine adds for the committee reader, with its figures. '.repeat(4)}`, counterArgument: `${r.counterArgument} ${'a longer case against with its figures and dates. '.repeat(4)}` })),
    }
    const tight = strategySummary(squeezed, 'windows').summary
    expect(tight).not.toContain('[truncated]')
    expect(utf8(tight)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
    const tightMilling = onScreen(tight, 'milling_wheat').find((l) => l.startsWith('Later months '))!
    expect(tightMilling).toContain('Apr ’27 7.0 kt, awaiting approval: 25,000 t (approval #3)')
    // every later month either named whole or counted in the fold with its months: the two make the eleven on screen
    for (const line of ['milling_wheat', 'feed_wheat'] as const) {
      const rows = onScreen(tight, line)
      const shown = v.recommendations.filter((r) => r.line === line && r.sizeT > 0).slice(1)
      const later = rows.find((l) => l.startsWith('Later months '))!
      const named = shown.filter((r) => new RegExp(`(: |; )${monthLabel(r.deliveryMonth)} `).test(later)).length
      const folded = Number(/; \+(\d+) more months? \([^)]+\)\.$/.exec(later)?.[1] ?? 0)
      expect(named + folded, `squeezed ${line}: ${later}`).toBe(shown.length)
    }
  })

  it('worst-case live sets — twelve gap months off target, five windows, long gate reasons and twelve cards on each of two lines — stay within the budget uncut on every tab, a whole card kept for corn', () => {
    const months = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']
    const long = 'A long engine sentence about the window, the gap and the clips, as the strategy job words it for a committee reader, with every figure named. '.repeat(2)
    const gate = (label: string) => `${label}: ${'a gate reason the engine words with its figures, its run and the command that refreshes it; '.repeat(3)}`.slice(0, 150)
    const gap = months.map((m, i) => ({ ...strategy.coverageGap[0], month: m, priceProtectedPct: 10 + i, targetPct: 85, maxPct: 100, p10CapPct: 60, effectiveMinPct: 50, effectiveMaxPct: 60, gapToTargetT: 20_000 + i * 1_000, gapToBandTargetT: 30_000 + i * 1_000, status: (i % 2 ? 'below_min' : 'capped') as 'below_min' | 'capped' }))
    const calendar = { ...demo.calendar, months, components: demo.calendar.components.map((c) => ({ ...c, gated: true, scores: c.scores.map(() => null), gateReason: gate(c.label) })) }
    const windows = [
      { entryMonth: '2026-11', exitMonth: '2026-12', meanPct: 3.1, winRate: 0.81, years: 16, oos: 'failed' as const },
      { entryMonth: '2027-01', exitMonth: '2027-03', meanPct: -1.46, winRate: 0.44, years: 16, oos: 'failed' as const },
      { entryMonth: '2027-07', exitMonth: '2027-09', meanPct: 0.5, winRate: 0.56, years: 16, oos: 'failed' as const },
      { entryMonth: '2027-02', exitMonth: '2027-04', meanPct: 1.2, winRate: 0.63, years: 16, oos: 'failed' as const },
      { entryMonth: '2027-10', exitMonth: '2027-11', meanPct: -0.8, winRate: 0.5, years: 16, oos: 'failed' as const },
    ]
    const cards: RecommendationView[] = months.map((m, i) => ({ ...layer, id: 600 + i, runId: 7, deliveryMonth: m, text: long, counterArgument: long, evidence: [...layer.evidence, noTilt(i + 1)] }))
    const corn: StrategyView = { ...demo, calendar, coverageGap: gap, seasonal: { ...strategy.seasonal!, windows }, recommendations: cards, provenance: { ...demo.provenance, note: LONG_NOTE } }
    const wheat: StrategyView = { ...corn, asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [...cards.map((r) => ({ ...r, line: 'milling_wheat' as const })), ...cards.map((r) => ({ ...r, id: r.id + 100, runId: 8, line: 'feed_wheat' as const }))] }
    for (const v of [corn, wheat]) {
      for (const t of STRATEGY_TABS) {
        const s = strategySummary(v, t.tab)
        expect(s.summary, `${v.asset} ${t.tab}`).not.toContain('[truncated]')
        expect(utf8(s.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
        expect(utf8(resolvedWith('asset', s))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
        noHoles(s.summary)
      }
    }
    // corn on Windows & actions: a card quoted whole, every gap month the table lists, the seasonal line kept
    const w = strategySummary(corn, 'windows').summary
    expect(w.split('\n').filter((l) => l.startsWith('- ')).length).toBeGreaterThanOrEqual(1)
    expect(lineStarting(w, 'Coverage gap to the reachable target')).toMatch(/; Oct ’27 21\.0%\/60% \(band 85%\) gap 31\.0 kt cap 60% below minimum\.$/)
    expect(lineStarting(w, 'Window score of Yellow corn')).toMatch(/; \+\d+ more gated signals\.$/)
    expect(w).toContain('Seasonal windows (')
    // wheat: both lines counted and their cards named, the names shortened to fit
    const ww = strategySummary(wheat, 'windows').summary
    expect(ww).toContain('Recommendations, Milling wheat (run #7): 12 cards on screen')
    expect(ww).toContain('Recommendations, Feed wheat (run #8): 12 cards on screen')
    expect(ww.split('\n').filter((l) => /^Later months \(one-line rows on screen(; [^)]+)?\): /.test(l))).toHaveLength(2)
    // the longest card shapes recommend.ts writes: every card counting tonnes awaiting approval and basis futures to fix, its
    // tranches held by a release blackout; half the months folded, so the brief names grow too — still uncut on every tab
    const blackout = 'WASDE-678 is due 2026-11-13T17:00:00Z (verified, during or within 24 h of the as-of day): tranches start from 2026-11-14, after the release'
    const heavy = (rs: RecommendationView[]): RecommendationView[] =>
      rs.map((r, i) => ({
        ...r,
        evidence: [...r.evidence, awaiting, unfixed],
        ...(i % 2
          ? { action: 'wait' as const, sizeT: 0, instrument: 'none' as const, clips: [], allowedActions: [], tranches: { count: 0, cadenceDays: 0, completeBy: '2026-11-12' } }
          : { clips: [{ rule: 'release_blackout' as const, before: r.sizeT, after: r.sizeT, reason: blackout }], tranches: { count: 3, cadenceDays: 7, completeBy: '2026-12-05' } }),
      }))
    const heavyCorn: StrategyView = { ...corn, recommendations: heavy(cards) }
    const heavyWheat: StrategyView = { ...wheat, recommendations: heavy(wheat.recommendations) }
    for (const v of [heavyCorn, heavyWheat]) {
      for (const t of STRATEGY_TABS) {
        const s = strategySummary(v, t.tab)
        expect(s.summary, `heavy ${v.asset} ${t.tab}`).not.toContain('[truncated]')
        expect(utf8(s.summary)).toBeLessThanOrEqual(PAGE_SUMMARY_MAX_BYTES.asset - 64)
        expect(utf8(resolvedWith('asset', s))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
        noHoles(s.summary)
      }
    }
    // every line still counted and its months named, the folded ones with what they count
    const hw = strategySummary(heavyWheat, 'windows').summary
    expect(hw).toContain('Recommendations, Milling wheat (run #7): 6 cards on screen, 6 months inside policy (folded).')
    expect(hw).toContain('Recommendations, Feed wheat (run #8): 6 cards on screen, 6 months inside policy (folded).')
    expect(hw.split('\n').filter((l) => l.startsWith('Inside policy: '))).toHaveLength(2)
    const hc = strategySummary(heavyCorn, 'windows').summary
    expect(lineStarting(hc, 'Inside policy: ')).toMatch(/^Inside policy: Dec ’26 Wait, awaiting approval: 60,000 t \(approval #12\), basis futures to fix; /)
  })
})

// ---------------------------------------------------------------------------
// Committee report: a typed view in the demo database's shape (values from the Stage 11 scout of
// demo.db). The fixture's report key is regenerated by the report view's own unit and never read here.
// ---------------------------------------------------------------------------

const REPORT_MONTHS = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']
const DEMO_BOOK_SENTENCE = 'Demo book: a fictional book, never a statement about the client positions'
const LANDED_NOTE_TEXT = 'Landed vs budget weighs Yellow corn, Milling wheat, Feed wheat and Soybean meal; Barley malt, Sugar and Molasses have no budget for Dec-2026'

function reportCell(month: string, i: number, r50: number, protectedT: number): CoverageCell {
  const pct = r50 > 0 ? (100 * protectedT) / r50 : null
  const low = pct != null && pct < 50
  return {
    month,
    monthsAhead: i,
    bucket: i <= 2 ? 'M0-2' : i <= 4 ? 'M3-4' : i <= 6 ? 'M5-6' : i <= 9 ? 'M7-9' : 'M10-12',
    r10: r50 * 0.9,
    r50,
    r90: r50 * 1.1,
    sourceUsed: 'modeled',
    inventoryT: 0,
    volumeSecuredT: protectedT,
    priceProtectedT: protectedT,
    basisFixedT: 0,
    derivativeT: 0,
    fxHedgedUsd: 0,
    openUsdExposure: (r50 - protectedT) * 290,
    pct: { inventory: 0, volumeSecured: pct, priceProtected: pct, basisFixed: 0, fxCovered: 0, derivative: 0 },
    band: { minPct: 50, targetPct: 70, maxPct: 90, approver: 'head_procurement' },
    p10CapPct: 90,
    effectiveMinPct: 50,
    effectiveMaxPct: 90,
    status: low ? 'below_min' : 'in_band',
    breaches: low ? ['below_min'] : [],
    contractIds: [],
    hedgeIds: [],
    inventoryIds: [],
  }
}

function reportLadder(line: ProcCommodityId, asset: AssetId, annualT: number, protectedPct: number): LadderView {
  const r50 = annualT / 12
  const cells = REPORT_MONTHS.map((m, i) => reportCell(m, i, r50, (r50 * protectedPct) / 100))
  return {
    commodity: line,
    asset,
    asOf: '2026-11-12',
    policyVersion: 1,
    cells,
    summary: { next3mPriceProtectedPct: protectedPct, next12mPriceProtectedPct: protectedPct, next12mVolumeSecuredPct: protectedPct, derivativeSharePct: 0, daysOfCover: null, breaches: cells.filter((c) => c.breaches.length > 0).length },
  }
}

const skillAt = (line: ProcCommodityId, h: number, value: number | null, dmP: number | null, n: number, ci: [number, number] | null = null): SkillCell => ({ line, target: 'price_usd', h, value, ciLow: ci?.[0] ?? null, ciHigh: ci?.[1] ?? null, dmP, n })

function reportDecision(over: Partial<RecommendationView> & Pick<RecommendationView, 'id' | 'line' | 'asset'>): RecommendationView {
  return {
    hedge: null,
    runId: 5,
    action: 'layer',
    deliveryMonth: '2027-01',
    sizeT: 36_745,
    sizeRangeT: [29_396, 44_094],
    instrument: 'physical_fixed',
    window: { from: '2026-11-12', to: '2026-11-19' },
    tranches: { count: 3, cadenceDays: 5, completeBy: '2026-11-26' },
    confidence: 'medium',
    validation: 'failed',
    evidence: [{ kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (buy below the 30th)', asOf: '2026-11-11', stance: 'supports', modeled: false, source: 'contract_bars' }],
    counterArgument: 'The ladder-model decision backtest saved −₱82 /t against buying ratably (permutation p 0.91): the timing has not paid.',
    agreementScore: 0.6,
    clips: [],
    coverage: { current: 44.96, target: 70, min: 50, max: 90, p10Cap: 90 },
    expectedSavingVsRatablePhp: { value: -3_013_090, ciLow: -8_260_576, ciHigh: 608_335 },
    worstCasePhp: -17_858_070,
    notionalUsd: 12_768_000,
    notionalPhp: 812_700_000,
    fxRate: 63.650667,
    ladder: 'physical',
    requiredTier: 'cfo',
    approvalId: null,
    state: null,
    allowedActions: [],
    blockedReason: null,
    policyVersion: 1,
    text: 'Layer in 36,745 t of corn for January 2027 delivery: cover is below the policy minimum.',
    modeled: true,
    ...over,
  }
}

const groupSum: Derivation = {
  id: 'sum:group:2026-11:2027-10',
  label: 'Group requirement, Nov 2026 – Oct 2027 (P50)',
  value: 3_160_000,
  unit: 't',
  low: null,
  high: null,
  formula: 'Σ of the line sums',
  inputs: [],
  sources: [{ name: 'MODELED from public anchors (DEMO seed)', url: null, date: null }],
  confidence: 'C',
  askSmc: true,
  askSmcQuestion: 'Monthly intake by mill',
  override: null,
  scalePrior: null,
  horizonBand: null,
}

function committeeView(over: Partial<CommitteeReportView> = {}): CommitteeReportView {
  return {
    plan: { asOf: '2026-11-12', today: '2026-11-12', expiries: [], month: '2026-11', lines: [], thisMonth: { items: [], premiumPhp: null } },
    persona: 'desk',
    authenticated: false,
    asOf: '2026-11-12',
    period: 'November 2026 · WASDE-677 cycle',
    preparedBy: 'desk',
    fx: { bspRate: 63.04, bspDate: '2026-11-11', bspSeries: 'weighted_avg', budgetRate: 63.650667, budgetDerivationId: 'fx_budget_rate', forward12m: 64.111, source: 'BSP weighted average (USDPHP_BSP)' },
    sixNumbers: {
      requirement12mT: { value: 3_160_000, state: 'modeled', derivationId: 'sum:group:2026-11:2027-10' },
      priceProtectedPct: 26.12,
      landedVsBudgetPct: 2.65,
      ppvYtdPhp: null,
      cfar95Php: 12_108_355_626.51,
      skillVsFutures: { value: 1.215, scoredOrigins: 99, requiredOrigins: 24, trackRecordBuilding: false },
    },
    decisions: [
      reportDecision({ id: 3, line: 'corn', asset: 'corn' }),
      reportDecision({ id: 27, line: 'milling_wheat', asset: 'wheat', sizeT: 47_226, sizeRangeT: [37_781, 56_671], notionalPhp: 1_130_400_000, notionalUsd: 17_760_000, confidence: 'low' }),
      reportDecision({ id: 39, line: 'soymeal', asset: 'soymeal', sizeT: 44_657, sizeRangeT: [35_726, 53_588], notionalPhp: 1_406_100_000, notionalUsd: 22_090_000, confidence: 'low', expectedSavingVsRatablePhp: { value: 2_156_000, ciLow: -1_020_000, ciHigh: 5_330_000 } }),
    ],
    ladders: [
      reportLadder('corn', 'corn', 1_080_000, 44.96),
      reportLadder('milling_wheat', 'wheat', 620_000, 17.35),
      reportLadder('feed_wheat', 'wheat', 400_000, 20.75),
      reportLadder('soymeal', 'soymeal', 590_000, 20.44),
      reportLadder('malt', 'barley', 100_000, 24.71),
      reportLadder('sugar', 'sugar', 60_000, 6.67),
      reportLadder('molasses', 'sugar', 310_000, 0),
    ],
    ppvBridge: { legs: [], totalPhp: 0 },
    exposure: { openT: 2_334_550, openPhp: 58_864_000_000, cfar95Php: 12_108_355_626.51, pOverBudget: null, fxOpenUsd: 933_768_414, earningsAtRiskPhp: 130_075_570.91 },
    scorecard: [
      { line: 'corn', asset: 'corn', h3: skillAt('corn', 3, 1.215, 0.015, 99, [1.077, 1.466]), h6: skillAt('corn', 6, 1.132, 0.025, 96, [1.033, 1.334]), h12: skillAt('corn', 12, 1.082, 0.489, 90, [0.871, 1.29]) },
      { line: 'milling_wheat', asset: 'wheat', h3: skillAt('milling_wheat', 3, 1.043, 0.496, 99), h6: skillAt('milling_wheat', 6, 1.04, 0.474, 96), h12: skillAt('milling_wheat', 12, 1.003, 0.966, 90) },
      { line: 'feed_wheat', asset: 'wheat', h3: skillAt('feed_wheat', 3, 1.043, 0.496, 99), h6: skillAt('feed_wheat', 6, 1.04, 0.474, 96), h12: skillAt('feed_wheat', 12, 1.003, 0.966, 90) },
      { line: 'soymeal', asset: 'soymeal', h3: skillAt('soymeal', 3, 1.211, 0.009, 99), h6: skillAt('soymeal', 6, 1.142, 0.074, 96), h12: skillAt('soymeal', 12, 1.157, 0.253, 90) },
      { line: 'sugar', asset: 'sugar', h3: null, h6: null, h12: null },
      { line: 'malt', asset: 'barley', h3: null, h6: null, h12: null },
    ],
    derivations: [groupSum],
    sources: [
      { name: 'BSP weighted average (USDPHP_BSP)', url: null, date: '2026-11-11' },
      { name: 'USDA WASDE-677', url: 'https://www.usda.gov/oce/commodity/wasde', date: '2026-11-10' },
    ],
    methodology: [
      'Cost at risk: 10,000 correlated paths, seed 20261108, over the open tonnes of the group mark.',
      'A forecast model is promoted at a horizon only when its rRMSE against the futures strip is below 1 with a Diebold–Mariano (HLN) p below 0.10 over at least 24 scored origins.',
      'Every figure computed from modeled inputs is labelled Modeled.',
    ],
    provenance: { source: 'proc_requirements · proc_marks_group · proc_recommendations', asOf: '2026-11-12', modeled: true, note: [DEMO_BOOK_SENTENCE, LANDED_NOTE_TEXT].join(' · ') },
    ...over,
  }
}

/** The context AiAnalyst digests on the report: the page entry alone (the report has no layout layer). */
const reportResolved = (page: { label: string; summary: string }) => resolveContext([{ id: 'page', layer: 'page', seq: 1, label: page.label, summary: page.summary }], { label: '', summary: '' }).summary

describe('committee report summary (pure)', () => {
  it('opens with the MODELED and DEMO PERSONA prefixes, then the period, window, author and Demo-book state, the notes without the Demo-book sentence, the six numbers and the FX tile', () => {
    const s = committeeSummary(committeeView())
    const rows = s.summary.split('\n')
    expect(s.label).toBe(COMMITTEE_LABEL)
    expect(rows[0]).toMatch(/^MODELED: /)
    expect(rows[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(rows[2]).toBe('Committee report for November 2026 · WASDE-677 cycle: as of today; delivery window 2026-11 → 2027-10; prepared by Desk (buyer); DEMO book (fictional).')
    expect(rows[3]).toBe(`Notes: ${LANDED_NOTE_TEXT}`)
    expect(s.summary).not.toContain(DEMO_BOOK_SENTENCE)
    expect(lineStarting(s.summary, 'Six numbers: ')).toBe(
      `Six numbers: requirement 12m P50 3,160.0 kt MODELED; price-protected 26.1% of P50; landed vs budget +2.7% (Dec ’26 delivery, P50-weighted, adverse-positive); PPV YTD n/a (${PPV_EMPTY_SENTENCE}); CFaR95 ₱12.1B MODELED; skill vs futures 1.22 (ensemble rRMSE at h3, Yellow corn, 99 origins: futures wins).`,
    )
    expect(lineStarting(s.summary, 'FX: ')).toBe('FX: BSP 63.040 (2026-11-11); budget rate 63.65 MODELED; 12M forward 64.111; BSP weighted average (USDPHP_BSP).')
    noClock(s.summary)
    noHoles(s.summary)
  })

  it('names the three read-only decisions in their own figures, the cover per line, the PPV empty state, the exposure with the stored mark and why P(cost > budget) is missing, and the scorecard with the gate per cell', () => {
    const s = committeeSummary(committeeView()).summary
    expect(s).toContain('Decisions for the committee (3 cards, read-only, validation and savings as the strategy runs stored them):')
    expect(s).toContain(
      '- Yellow corn, Jan ’27 delivery: Layer in 36.7 kt (29.4 kt – 44.1 kt), Fixed-price physical, medium confidence, Not validated; notional ₱812.7M ($12.8M at 63.65); saving vs ratable −₱3M [−₱8.3M, +₱608.3K], worst case −₱17.9M; window 2026-11-12 → 2026-11-19; agreement 60% (mixed signals); requires CFO; against: ',
    )
    // the evidence rows the report prints under each card
    expect(s).toContain('; evidence: supports · ZC 4-year inflation-adjusted percentile: 27th (buy below the 30th)')
    expect(s).toContain('- Milling wheat, Jan ’27 delivery: Layer in 47.2 kt')
    expect(s).toContain('- Soybean meal, Jan ’27 delivery: Layer in 44.7 kt')
    // read-only: no action is named, no allowed action, no blocked reason
    expect(s).not.toMatch(/actions: |no action: |Send to committee|Approve/)
    expect(lineStarting(s, 'Coverage vs policy ')).toMatch(/^Coverage vs policy \(price-protected % of P50, next 3m \/ 12m; months off the corridor\): Corn 45% \/ 45% \(12 below minimum of 12\); Milling wheat 17% \/ 17%/)
    expect(lineStarting(s, 'Coverage vs policy ')).toContain('Molasses 0% / 0% (12 below minimum of 12)')
    // the reason is said once, in the six numbers
    expect(lineStarting(s, 'PPV bridge')).toBe('PPV bridge: no legs (see PPV YTD).')
    expect(s.split(PPV_EMPTY_SENTENCE)).toHaveLength(2)
    expect(lineStarting(s, 'Exposure ')).toBe(
      'Exposure over the twelve delivery months: open 2,334.6 kt, USD still to pay (before FX hedges, at the BSP rate) ₱58.9B; USD not covered by FX hedges $933.8M; CFaR95 ₱12.1B; earnings at risk ₱130.1M (derivative book); P(cost > budget) n/a (Not computed: some months with a requirement have no budget, and the group mark needs them all).',
    )
    const card = lineStarting(s, 'Forecast scorecard ')!
    expect(card).toContain('Corn futures wins: h3 1.22 (p 0.02, n 99), h6 1.13 (p 0.03, n 96), h12 1.08 (p 0.49, n 90); Milling wheat futures wins: h3 1.04 (p 0.50, n 99)')
    // feed wheat reads the milling-wheat run: its cells are named, not repeated
    expect(card).toContain('Feed wheat: the Milling wheat run’s cells')
    expect(card).toContain('Sugar: No scored forecast origin is stored for this line’s price run yet; the Price outlook page says why')
    // the page prints the no-forecast sentence whole; the summary says it in a clause
    expect(card).toContain('Malt: no listed future, so no forecast to score (a cost build-up prices the line)')
    // the reason's own full stop never doubles the line's
    expect(card).toMatch(/\(a cost build-up prices the line\)\.$/)
    expect(card).not.toMatch(/\+\d+ more line/)
    // a row whose cells disagree keeps the words per cell
    const mixed = committeeSummary(committeeView({ scorecard: [{ line: 'corn', asset: 'corn', h3: skillAt('corn', 3, 0.93, 0.07, 94), h6: skillAt('corn', 6, 0.97, 0.19, 91), h12: skillAt('corn', 12, 0.9, 0.2, 7) }] })).summary
    expect(lineStarting(mixed, 'Forecast scorecard ')).toContain('Corn: h3 0.93 (p 0.07, n 94, beats futures), h6 0.97 (p 0.19, n 91, not significant), h12 n 7 (under 24, withheld)')
    // the derivations the Sources page prints, named with their figure
    expect(s).toContain('Sources and methodology page: 1 derivation (Group requirement, Nov 2026 – Oct 2027 (P50) = 3,160,000 t), 2 data sources.')
    // the methodology takes the bytes left after the three whole cards: every statement whole at the demo's size
    expect(lineStarting(s, 'Methodology: ')).toBe(`Methodology: ${committeeView().methodology.join(' ')}`)
    // a p-value two decimals would print as 0.00 reads '< 0.01' (A16)
    const tiny = committeeSummary(committeeView({ scorecard: [{ line: 'corn', asset: 'corn', h3: skillAt('corn', 3, 1.215, 0.0004, 99), h6: null, h12: null }] })).summary
    expect(lineStarting(tiny, 'Forecast scorecard ')).toContain('h3 1.22 (p < 0.01, n 99')
    expect(tiny).not.toMatch(/p 0\.00\b/)
    noHoles(s)
  })

  it('a PPV bridge with legs: each leg in the page format, MODELED where it is, and the total (adverse-positive)', () => {
    const legs = [
      { key: 'price' as const, label: 'Futures price vs budget', phpT: -610_000_000, modeled: false, note: null },
      { key: 'basis' as const, label: 'Basis vs budget', phpT: 45_000_000, modeled: true, note: 'Gulf basis modeled' },
      { key: 'volume' as const, label: 'Volume vs plan', phpT: 153_000_000, modeled: true, note: null },
    ]
    const v = committeeView({ ppvBridge: { legs, totalPhp: -412_000_000 }, sixNumbers: { ...committeeView().sixNumbers, ppvYtdPhp: -412_000_000 } })
    const s = committeeSummary(v).summary
    expect(lineStarting(s, 'PPV bridge')).toBe('PPV bridge, year to date (adverse-positive): Futures price vs budget −₱610M; Basis vs budget +₱45M MODELED; Volume vs plan +₱153M MODELED; total −₱412M.')
    expect(lineStarting(s, 'Six numbers: ')).toContain('PPV YTD −₱412M (adverse-positive);')
  })

  it("says why each missing figure is missing: no group mark (the exposure block's CFaR never reads ₱0), a skill figure withheld while the track record builds, no line with both a landed cost and a budget, no requirement", () => {
    const base = committeeView()
    const bare = committeeView({
      sixNumbers: { requirement12mT: { value: 0, state: 'modeled', derivationId: null }, priceProtectedPct: null, landedVsBudgetPct: null, ppvYtdPhp: null, cfar95Php: null, skillVsFutures: { value: 1.08, scoredOrigins: 10, requiredOrigins: 24, trackRecordBuilding: true } },
      exposure: { ...base.exposure, openT: 0, openPhp: 0, cfar95Php: 0, earningsAtRiskPhp: null, pOverBudget: null, fxOpenUsd: null },
      decisions: [],
      ladders: [],
      scorecard: [],
      derivations: [],
      sources: [],
      methodology: [],
      provenance: { source: 'none', asOf: null, modeled: true, note: undefined },
    })
    const six = committeeSixNumbers(bare)
    expect(six.requirement).toEqual({ text: null, reason: 'No requirement in the twelve delivery months' })
    expect(six.landedVsBudget.reason).toBe('No line has both a landed cost and a budget for Dec ’26 delivery')
    expect(six.cfar95.reason).toBe(NO_GROUP_MARK)
    expect(six.skill).toEqual({ text: null, reason: 'Track record building: 10 of 24 origins scored' })
    const ex = exposureFigures(bare)
    expect(ex.cfar95).toEqual({ text: null, reason: NO_GROUP_MARK })
    expect(ex.earningsAtRisk.reason).toBe(NO_GROUP_MARK)
    expect(ex.pOverBudget.reason).toBe(NO_GROUP_MARK)
    expect(ex.openT.text).toBe('0.0 kt')
    const s = committeeSummary(bare).summary
    expect(s).not.toMatch(/CFaR95 ₱0|earnings at risk ₱0/)
    expect(s).toContain('CFaR95 n/a (No group risk mark is stored on or before the as-of')
    // a long reason is cut in the summary (the page prints it whole)
    const long = committeeView({ provenance: { source: 's', asOf: null, modeled: true, note: `P(over budget): not computed: ${'a reason sentence '.repeat(20)}` } })
    const whole = `Not computed: ${'a reason sentence '.repeat(20)}`.trim()
    expect(exposureFigures(long).pOverBudget.reason).toBe(whole)
    expect(lineStarting(committeeSummary(long).summary, 'Exposure ')).toContain(`P(cost > budget) n/a (${whole.slice(0, 139)}…).`)
    expect(s).toContain('skill vs futures n/a (Track record building: 10 of 24 origins scored)')
    expect(s).toContain('Decisions for the committee: none (no buy-now or layer card in the latest strategy runs).')
    expect(s).toContain('Coverage vs policy: no line has a requirement in the window.')
    expect(s).toContain('Forecast scorecard: no line has a forecast run.')
    expect(s).toContain('Methodology: none served.')
    expect(s.split('\n')[2]).toContain('book not tagged DEMO')
    noHoles(s)
    // a marked book without derivatives: earnings at risk is said to be absent from the mark, not invented
    expect(exposureFigures({ ...base, exposure: { ...base.exposure, earningsAtRiskPhp: null } }).earningsAtRisk.reason).toBe('Not in the stored group mark')
  })

  it('digests are stable for equal input (no wall-clock text) and change with the persona', () => {
    const a = committeeSummary(committeeView())
    const b = committeeSummary(committeeView())
    expect(summaryDigest(a.summary)).toBe(summaryDigest(b.summary))
    const cfo = committeeSummary(committeeView({ persona: 'cfo', preparedBy: 'cfo' }))
    expect(summaryDigest(cfo.summary)).not.toBe(summaryDigest(a.summary))
    expect(cfo.summary.split('\n')[1]).toBe('DEMO PERSONA: CFO, not authenticated.')
  })

  it('a worst-case live view (three long cards, eight ladders, eight scorecard rows, a 3 KB note, seven long statements) fits the budget uncut as the page entry alone; the cards and the methodology take the room left', () => {
    const base = committeeView()
    const longText = (i: number) => `Statement ${i + 1}: ${'the engine reads the stored figures and states its parameters exactly as the code applies them, '.repeat(3)}`
    const lines: [ProcCommodityId, AssetId][] = [
      ['corn', 'corn'],
      ['milling_wheat', 'wheat'],
      ['feed_wheat', 'wheat'],
      ['soymeal', 'soymeal'],
      ['malt', 'barley'],
      ['sugar', 'sugar'],
      ['molasses', 'sugar'],
      ['ethanol', 'sugar'],
    ]
    const v = committeeView({
      decisions: base.decisions.map((d) => ({ ...d, counterArgument: 'x'.repeat(400), text: 'y'.repeat(600) })),
      ladders: lines.map(([l, a]) => reportLadder(l, a, 500_000, 33)),
      // distinct cells per line, so no line reads as another line's run
      scorecard: lines.map(([l, a], i) => ({ line: l, asset: a, h3: skillAt(l, 3, 1.215 + i / 100, 0.015, 99), h6: skillAt(l, 6, 1.132 + i / 100, 0.025, 96), h12: skillAt(l, 12, 0.93 + i / 100, 0.07, 90) })),
      methodology: Array.from({ length: 7 }, (_, i) => longText(i)),
      sources: Array.from({ length: 40 }, (_, i) => ({ name: `Source ${i}`, url: null, date: '2026-11-11' })),
      provenance: { ...base.provenance, note: [DEMO_BOOK_SENTENCE, LONG_NOTE].join(' · ') },
    })
    const s = committeeSummary(v)
    expect(s.summary).not.toContain('[truncated]')
    expect(utf8(s.summary)).toBeLessThanOrEqual(COMMITTEE_SUMMARY_MAX_BYTES - 64)
    expect(COMMITTEE_SUMMARY_MAX_BYTES).toBe(ANALYST_LIMITS.maxSummaryBytes - utf8(`[${COMMITTEE_LABEL}]\n`))
    expect(utf8(reportResolved(s))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
    // every card is still named; the notes and the sets are budgeted to whole items and a count
    for (const name of ['Yellow corn, Jan ’27', 'Milling wheat, Jan ’27', 'Soybean meal, Jan ’27']) expect(s.summary).toContain(`- ${name}`)
    expect(lineStarting(s.summary, 'Notes: ')).toMatch(/\+\d+ more caveats$/)
    // every scorecard line quoted whole, or counted
    const board = lineStarting(s.summary, 'Forecast scorecard ')!
    if (!/\+\d+ more lines?\.$/.test(board)) for (const [l] of lines) expect(board).toContain(`${l === 'corn' ? 'Corn' : l === 'milling_wheat' ? 'Milling wheat' : l === 'feed_wheat' ? 'Feed wheat' : l === 'soymeal' ? 'SBM' : l === 'malt' ? 'Malt' : l === 'sugar' ? 'Sugar' : l === 'molasses' ? 'Molasses' : 'Ethanol'}`)
    // whole statements while they fit, then the count; at 8 KB the seven long statements may all fit
    expect(lineStarting(s.summary, 'Methodology: ')).toMatch(/(\+\d+ more on the page\.|on the page, not quoted here\.|Statement 7: [^+]*)$/)
    // the demo-sized view keeps every card whole
    const demo = committeeSummary(committeeView())
    expect(demo.summary).not.toContain('[truncated]')
    expect(utf8(demo.summary)).toBeLessThanOrEqual(COMMITTEE_SUMMARY_MAX_BYTES - 64)
    expect(demo.summary.match(/; against: /g)).toHaveLength(3)
  })
})

describe('committee report readings shared by the page and its summary (pure)', () => {
  it('reads the gate of an ensemble skill cell with the shared promotion gate, and withholds a figure under the origins it needs', () => {
    expect(skillVerdict(skillAt('corn', 3, 0.93, 0.07, 94))).toEqual({ status: 'passed', words: 'beats futures' })
    expect(skillVerdict(skillAt('corn', 3, 1.215, 0.015, 99))).toEqual({ status: 'failed', words: 'futures wins' })
    expect(skillVerdict(skillAt('corn', 6, 0.97, 0.19, 91))).toEqual({ status: 'failed', words: 'not significant' })
    expect(skillVerdict(skillAt('corn', 6, 0.97, null, 91))).toEqual({ status: 'untested', words: 'no DM/HLN p' })
    expect(skillVerdict(skillAt('malt', 3, 0.9, 0.01, 7))).toBeNull()
    expect(skillVerdict(skillAt('malt', 3, null, null, 7))).toBeNull()
    expect(skillVerdict(null)).toBeNull()
  })

  it("finds the skill figure's line by its h3 cell, and names 'futures wins' from the figure alone when no row carries it", () => {
    const v = committeeView()
    expect(skillContext(v)).toEqual({ line: 'corn', verdict: { status: 'failed', words: 'futures wins' }, words: 'futures wins' })
    expect(skillContext({ ...v, scorecard: [] })).toEqual({ line: null, verdict: null, words: 'futures wins' })
    expect(skillContext({ ...v, sixNumbers: { ...v.sixNumbers, skillVsFutures: { ...v.sixNumbers.skillVsFutures, value: 0.95 } }, scorecard: [] }).words).toBeNull()
  })

  it("gives each scorecard row without a figure its reason: no listed future, a track record building, nothing scored", () => {
    expect(scorecardReason({ line: 'malt', asset: 'barley', h3: null, h6: null, h12: null })).toMatch(/^No forecast is run for Barley malt: Barley lists no future/)
    expect(scorecardReason({ line: 'sugar', asset: 'sugar', h3: skillAt('sugar', 3, 1.1, 0.2, 10), h6: null, h12: null })).toBe('Track record building: 10 of 24 origins scored, so no skill figure is quoted yet')
    expect(scorecardReason({ line: 'sugar', asset: 'sugar', h3: null, h6: null, h12: null })).toBe('No scored forecast origin is stored for this line’s price run yet; the Price outlook page says why')
    expect(scorecardReason(committeeView().scorecard[0])).toBeNull()
    expect(sharedRunOf('feed_wheat')).toBe('milling_wheat')
    expect(sharedRunOf('corn')).toBeNull()
    expect(sharedRunOf('molasses')).toBe('sugar')
    // a line reading another line's run in the same state says so instead of repeating its reason
    const rows = committeeSummary(committeeView({ scorecard: [{ line: 'sugar', asset: 'sugar', h3: null, h6: null, h12: null }, { line: 'molasses', asset: 'sugar', h3: null, h6: null, h12: null }] })).summary
    expect(lineStarting(rows, 'Forecast scorecard ')).toMatch(/: Sugar: No scored forecast origin is stored for this line’s price run yet; the Price outlook page says why; Molasses: as the Sugar run\.$/)
  })

  it("files the view's headed note sentences under their head ('<head>: <reason>'), keeps an unknown head as a note, and never loses a sentence", () => {
    const note = [
      DEMO_BOOK_SENTENCE,
      'P(over budget): not computed: Barley malt, Sugar and Molasses have no budget for some requirement months of the 12-month horizon',
      'PPV YTD: no contract delivered in FY2026 up to 2026-11 — the PPV bridge starts with the first delivery',
      'Scorecard: Sugar (domestic, SRA-regulated): needs 96 months of contract history; 95 available',
      'Scorecard: Feed wheat reads the Milling wheat price run (backtest #2)',
      'Mark: an unknown head stays a note',
    ].join(' · ')
    const v = { provenance: { source: 's', asOf: null, note } }
    expect(reportNoteHead('P(over budget): x')).toBe('pOverBudget')
    expect(reportNoteHead('PPV YTD: x')).toBe('ppv')
    expect(reportNoteHead('Period: x')).toBe('period')
    expect(reportNoteHead('Mark: x')).toBeNull()
    expect(reportNoteHead('Landed vs budget weighs four lines')).toBeNull()
    expect(reportNotesUnder(v, 'pOverBudget')).toEqual(['not computed: Barley malt, Sugar and Molasses have no budget for some requirement months of the 12-month horizon'])
    expect(reportNotesUnder(v, 'scorecard')).toEqual(['Sugar (domestic, SRA-regulated): needs 96 months of contract history; 95 available', 'Feed wheat reads the Milling wheat price run (backtest #2)'])
    expect(reportNotesUnder(v, 'cfar')).toEqual([])
    // every sentence but the Demo-book one is a note, headed or not
    expect(reportNotes(v)).toHaveLength(5)
    expect(Object.values(REPORT_NOTE_HEADS)).toContain('P(over budget)')
  })

  it("quotes the view's own sentence as a missing figure's reason (a withheld PPV is not 'no delivery'), and not a second time among the notes", () => {
    const base = committeeView()
    const note = [
      DEMO_BOOK_SENTENCE,
      'PPV YTD: withheld — Yellow corn has delivered contracts this fiscal year that could not be priced',
      'P(over budget): not computed: Barley malt, Sugar and Molasses have no budget for some requirement months of the 12-month horizon',
      'Cost at risk: the group mark of 2026-11-11 carries no earnings-at-risk (no counted derivative)',
      'Landed vs budget: the P50-weighted mean over Yellow corn and Milling wheat',
    ].join(' · ')
    const v = committeeView({ provenance: { ...base.provenance, note }, exposure: { ...base.exposure, earningsAtRiskPhp: null } })
    expect(committeeSixNumbers(v).ppvYtd).toEqual({ text: null, reason: 'Withheld — Yellow corn has delivered contracts this fiscal year that could not be priced', reasonHead: 'ppv' })
    const ex = exposureFigures(v)
    expect(ex.pOverBudget.reason).toBe('Not computed: Barley malt, Sugar and Molasses have no budget for some requirement months of the 12-month horizon')
    expect(ex.earningsAtRisk.reason).toBe('The group mark of 2026-11-11 carries no earnings-at-risk (no counted derivative)')
    expect([...reportReasonHeads(v)].sort()).toEqual(['cfar', 'pOverBudget', 'ppv'])
    const s = committeeSummary(v).summary
    expect(lineStarting(s, 'Six numbers: ')).toContain('PPV YTD n/a (Withheld — Yellow corn has delivered contracts this fiscal year that could not be priced);')
    expect(s).not.toContain(PPV_EMPTY_SENTENCE)
    expect(lineStarting(s, 'Exposure ')).toContain('earnings at risk n/a (The group mark of 2026-11-11 carries no earnings-at-risk (no counted derivative))')
    // a sentence used as a reason is not quoted again; the landed one (a present figure) stays a note
    expect(lineStarting(s, 'Notes: ')).toBe('Notes: Landed vs budget: the P50-weighted mean over Yellow corn and Milling wheat')
    for (const part of ['withheld —', 'have no budget for some requirement months', 'carries no earnings-at-risk']) expect(s.toLowerCase().split(part.toLowerCase())).toHaveLength(2)
  })

  it('reads a view without any scored line as no origin rather than a building track record, and the USD still to pay without a BSP rate, or without a USD month, as missing for that reason', () => {
    const v = committeeView()
    const none = committeeView({ sixNumbers: { ...v.sixNumbers, skillVsFutures: { value: null, scoredOrigins: 0, requiredOrigins: 24, trackRecordBuilding: true } } })
    // the job said in words, as the report prints it, with the report's one arrow
    expect(committeeSixNumbers(none).skill).toEqual({ text: null, reason: 'No line has a scored forecast origin yet: the forecast backtest job stores them (Data Center › Jobs)' })
    expect(NO_GROUP_MARK).toBe('No group risk mark is stored on or before the as-of: the daily mark job writes it (Data Center › Jobs)')
    const building = committeeView({ sixNumbers: { ...v.sixNumbers, skillVsFutures: { value: 1.1, scoredOrigins: 12, requiredOrigins: 24, trackRecordBuilding: true } } })
    expect(committeeSixNumbers(building).skill.reason).toBe('Track record building: 12 of 24 origins scored')
    const noBsp = committeeView({ fx: { ...v.fx, bspRate: null, bspDate: null }, exposure: { ...v.exposure, openPhp: 0 } })
    expect(exposureFigures(noBsp).openPhp).toEqual({ text: null, reason: 'Not computed: no BSP rate is stored' })
    expect(committeeSummary(noBsp).summary).toContain('USD still to pay (before FX hedges, at the BSP rate) n/a (Not computed: no BSP rate is stored)')
    // a BSP rate but no month carrying a USD exposure (only peso-priced lines): the server's null, never 'no BSP rate'
    const pesoOnly = committeeView({ exposure: { ...v.exposure, openPhp: null as unknown as number, fxOpenUsd: null } })
    expect(exposureFigures(pesoOnly).openPhp).toEqual({ text: null, reason: 'No month in the window carries a priced USD exposure' })
    expect(committeeSummary(pesoOnly).summary).not.toContain('no BSP rate is stored')
  })

  it('reads the Demo book from the note, keeps the other notes whole and in order, and derives the window from the as-of', () => {
    const v = committeeView()
    expect(isDemoReport(v)).toBe(true)
    expect(reportNotes(v)).toEqual([LANDED_NOTE_TEXT])
    expect(isDemoReport({ provenance: { source: 's', asOf: null, note: LANDED_NOTE_TEXT } })).toBe(false)
    expect(isDemoReport({ provenance: { source: 's', asOf: null } })).toBe(false)
    expect(reportWindow('2026-11-12')).toEqual({ from: '2026-11', to: '2027-10', next: '2026-12' })
    expect(reportWindow('2026-12-31')).toEqual({ from: '2026-12', to: '2027-11', next: '2027-01' })
    expect(reportWindow('not a date')).toBeNull()
  })

  it("mirrors the report view's note heads exactly: server/procurement/report.ts, read as text, so a head added or renamed there fails here", () => {
    const block = /export const REPORT_NOTE_HEADS = \{([\s\S]*?)\} as const/.exec(reportViewSource)
    expect(block, 'REPORT_NOTE_HEADS in server/procurement/report.ts').not.toBeNull()
    const served = Object.fromEntries([...block![1].matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [m[1], m[2]]))
    expect(Object.keys(served).length).toBeGreaterThan(10)
    expect({ ...REPORT_NOTE_HEADS }).toEqual(served)
    expect(Object.keys(REPORT_NOTE_HEADS)).toEqual(Object.keys(served))
    // the head the server writes when no requirement is in the window: the page sets it beside the price-protected dash
    expect(reportNoteHead('Price protected: not computed — no requirement in the window Nov-2026 – Oct-2027')).toBe('priceProtected')
  })

  it("quotes only the first of a head's sentences as a missing figure's reason (the view writes its headline first); the details after it stay notes and none is lost", () => {
    const base = committeeView()
    // short enough for the notes line's budget (NOTE_CHARS), so every detail is quoted whole
    const details = [
      'Requirement: 84 rows outside the window',
      'Price protected: no P50 tonne to protect',
      'Landed vs budget: malt AU has no price',
      'PPV YTD: corn contract #12 has no price',
      'Cost at risk: the earliest mark is 2026-12-01',
      'P(over budget): every month or none',
      'Skill vs futures: backtest #4 failed',
    ]
    const note = [
      DEMO_BOOK_SENTENCE,
      'Requirement: no line has a requirement month in the window Nov-2026 – Oct-2027',
      details[0],
      'Price protected: not computed — no requirement in the window Nov-2026 – Oct-2027',
      details[1],
      'Landed vs budget: not computed — no line has a requirement in the window',
      details[2],
      'PPV YTD: withheld — Yellow corn has delivered contracts this fiscal year that could not be priced',
      details[3],
      'Cost at risk: No group mark on or before 2026-11-12: cost-at-risk and spend appear after procurement.mark runs',
      details[4],
      'P(over budget): not computed — no group mark on or before 2026-11-12',
      details[5],
      'Skill vs futures: no line has a scored backtest — run procurement.backtest',
      details[6],
    ].join(' · ')
    const v = committeeView({
      sixNumbers: { requirement12mT: { value: 0, state: 'modeled', derivationId: null }, priceProtectedPct: null, landedVsBudgetPct: null, ppvYtdPhp: null, cfar95Php: null, skillVsFutures: { value: null, scoredOrigins: 0, requiredOrigins: 24, trackRecordBuilding: true } },
      exposure: { ...base.exposure, cfar95Php: 0, earningsAtRiskPhp: null, pOverBudget: null },
      provenance: { ...base.provenance, note },
    })
    const six = committeeSixNumbers(v)
    expect(six.requirement).toEqual({ text: null, reason: 'No line has a requirement month in the window Nov-2026 – Oct-2027', reasonHead: 'requirement' })
    // the server's own sentence, never the page's rule ('No requirement in the twelve delivery months to protect')
    expect(six.priceProtected).toEqual({ text: null, reason: 'Not computed — no requirement in the window Nov-2026 – Oct-2027', reasonHead: 'priceProtected' })
    expect(six.landedVsBudget.reason).toBe('Not computed — no line has a requirement in the window')
    expect(six.ppvYtd.reason).toBe('Withheld — Yellow corn has delivered contracts this fiscal year that could not be priced')
    // the server's sentences, their job said in words (reportSentence: remedies.ts plainReportText)
    expect(six.cfar95.reason).toBe('No group mark on or before 2026-11-12: cost-at-risk and spend appear after the daily mark job runs')
    expect(six.skill.reason).toBe('No line has a scored backtest — run the forecast backtest job')
    const ex = exposureFigures(v)
    expect(ex.cfar95.reason).toBe(six.cfar95.reason)
    expect(ex.earningsAtRisk.reason).toBe(six.cfar95.reason)
    expect(ex.pOverBudget.reason).toBe('Not computed — no group mark on or before 2026-11-12')
    expect([...reportReasonHeads(v)].sort()).toEqual(['cfar', 'pOverBudget', 'ppv', 'priceProtected', 'requirement', 'skill', 'landed'].sort())
    // the summary: the details are its notes, whole and in order; no reason is quoted among them
    const s = committeeSummary(v).summary
    expect(lineStarting(s, 'Notes: ')).toBe(`Notes: ${details.join(' · ')}`)
    for (const d of details) expect(s.split(d), d).toHaveLength(2)
    expect(lineStarting(s, 'Six numbers: ')).toContain('price-protected n/a (Not computed — no requirement in the window Nov-2026 – Oct-2027) of P50')
    expect(lineStarting(s, 'Six numbers: ')).toContain('PPV YTD n/a (Withheld — Yellow corn has delivered contracts this fiscal year that could not be priced);')
    expect(lineStarting(s, 'Exposure ')).toContain('P(cost > budget) n/a (Not computed — no group mark on or before today).')
    noHoles(s)
  })
})

describe('derivation drawer summary (pure, A11)', () => {
  const req = fixture['/derivations/req_corn_12m'] as unknown as Derivation
  const fx = fixture['/derivations/fx_budget_rate'] as unknown as Derivation

  it('publishes the derivation the drawer shows: label, value and range, state, tier, formula, compact inputs and each source once, in the drawer’s own formats', () => {
    const s = derivationSummary(fx)
    expect(s.label).toBe(derivationLabel(fx))
    expect(s.label).toBe(`Derivation open — ${fx.label}`)
    const rows = s.summary.split('\n')
    // the label is the entry's own ('[Derivation open — …]'); the first line opens with the figure
    expect(rows[0]).toMatch(/^Derivation drawer open over the page — the figure the user opened \(the label above\): \d/)
    expect(rows[0]).toContain(`(${TIER_LABEL[fx.confidence]})`)
    expect(rows[0]).toContain(' MODELED')
    expect(lineStarting(s.summary, 'Formula: ')).toBe(`Formula: ${fx.formula.replace(/\s+/g, ' ').trim()}`)
    const inputs = lineStarting(s.summary, 'Inputs (value, tier): ')!
    for (const i of fx.inputs) expect(inputs).toContain(`${i.label} `)
    expect(inputs).toContain(` (${fx.inputs[0].tier})`)
    // a source shared by several inputs is listed once
    const sources = lineStarting(s.summary, 'Sources: ')!
    for (const src of [...fx.inputs.map((i) => i.source), ...fx.sources]) expect(sources.split(src.name).length - 1).toBeLessThanOrEqual(1)
    expect(summaryDigest(derivationSummary(structuredClone(fx)).summary)).toBe(summaryDigest(s.summary))
    noHoles(s.summary)
    noClock(s.summary)
  })

  it('says a client figure over the model, the scale prior, the horizon band and the Ask SMC question when the derivation carries them', () => {
    const s = derivationSummary(bigDerivation).summary
    expect(s).toContain('opened (the label above): 63.50 ₱/$ CLIENT FIGURE (range 63.17 ₱/$ – 64.11 ₱/$)')
    expect(s).toContain('Client figure entered 2026-11-10 by CFO (Treasury books the budget at the October strip average); modeled value 63.65 ₱/$.')
    expect(s).toContain('Scale prior: 60 ₱/$ – 66 ₱/$ a year (the range of the year’s spot)')
    expect(s).toContain('Forecast band (defines P10 / P90): ±5% at 1 month → ±20% at 12 → ±30% at 24.')
    expect(s).toContain('Ask SMC: Which forward points does group treasury book the budget at, and on which day of the month?.')
    noHoles(s)
    expect(derivationSummary(req).label).toBe(`Derivation open — ${req.label}`)
  })

  it('fits its reserve whatever it carries — inputs and sources budgeted to whole items and a count — so layout, page and drawer stay under the cap', () => {
    const huge: Derivation = { ...bigDerivation, inputs: [...bigDerivation.inputs, ...bigDerivation.inputs, ...bigDerivation.inputs], formula: 'x'.repeat(3000), label: 'L'.repeat(400) }
    const d = derivationSummary(huge)
    expect(utf8(`[${d.label}]\n${d.summary}`) + 2).toBeLessThanOrEqual(DERIVATION_RESERVE_BYTES)
    expect(lineStarting(d.summary, 'Inputs (value, tier): ')).toMatch(/; \+\d+ more inputs\.$/)
    expect(lineStarting(d.summary, 'Formula: ')!.length).toBeLessThan(500)
    expect(d.label.length).toBeLessThan(160)
    // the page budgets leave the reserve: the largest page summary, the layout and the drawer together digest under the cap
    const page = { label: 'Book — Coverage & MTM', summary: 'p'.repeat(PAGE_SUMMARY_MAX_BYTES.group) }
    expect(utf8(resolvedWith('group', page, d))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
    const asset = { label: 'Strategy — Corn · Landed cost', summary: 'p'.repeat(PAGE_SUMMARY_MAX_BYTES.asset) }
    expect(utf8(resolvedWith('asset', asset, d))).toBeLessThanOrEqual(ANALYST_LIMITS.maxSummaryBytes)
  })
})

// The analyst caches a reading per (route, asset, summary digest, server as-of): a summary that printed the request
// date changed its digest at every UTC midnight, and the next morning a reading whose data had not changed read
// "Stale · data changed" (15 Nov 2026: six of the seven pre-cached demo readings). The same view served a day later,
// its request date and the server's "on or before <as-of>" sentences moved and its data dates not, gives the same
// summary on every tab.
describe('request-dated summaries keep their digest across a UTC midnight (pure)', () => {
  const dayAfter = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  function servedNextDay<T extends { asOf: string }>(v: T): T {
    const to = dayAfter(v.asOf)
    expect(to.slice(0, 7), 'a month-end fixture would move its window as well').toBe(v.asOf.slice(0, 7))
    return { ...(JSON.parse(JSON.stringify(v).split(`on or before ${v.asOf}`).join(`on or before ${to}`)) as T), asOf: to }
  }
  const same = (today: { summary: string }, tomorrow: { summary: string }) => {
    expect(tomorrow.summary).toBe(today.summary)
    expect(summaryDigest(tomorrow.summary)).toBe(summaryDigest(today.summary))
  }

  it('undated says the request date as today and leaves every other date alone', () => {
    expect(undated('no budget row for 2026-12 set on or before 2026-11-15 — build it; data through 2026-11-15', '2026-11-15')).toBe('no budget row for 2026-12 set on or before today — build it; data through 2026-11-15')
    expect(undated('no settle on or before 2026-11-14', '2026-11-15')).toBe('no settle on or before 2026-11-14')
  })

  it('overview, requirements and book on every tab, the outlook on both tabs and units, the committee report', () => {
    same(procurementOverviewSummary(overview), procurementOverviewSummary(servedNextDay(overview)))
    for (const tab of ['plan', 'drivers']) same(requirementsSummary(requirements, tab), requirementsSummary(servedNextDay(requirements), tab))
    for (const t of BOOK_TABS) same(bookSummary(book, t.tab), bookSummary(servedNextDay(book), t.tab))
    const corn = fixture['/views/outlook?asset=corn'] as unknown as OutlookView
    const barley = fixture['/views/outlook?asset=barley'] as unknown as OutlookView
    for (const v of [corn, barley])
      for (const t of OUTLOOK_TABS) for (const unit of ['landedPhpT', 'usdT'] as const) same(outlookSummary(v, unit, t.tab), outlookSummary(servedNextDay(v), unit, t.tab))
    const base = committeeView()
    const report = committeeView({
      provenance: { ...base.provenance, note: `${base.provenance.note} · Landed vs budget: Molasses (Ginebra): no budget row for 2026-12 set on or before ${base.asOf} — build the budget in Settings` },
    })
    expect(committeeSummary(report).summary).toContain('no budget row for 2026-12 set on or before today')
    same(committeeSummary(report), committeeSummary(servedNextDay(report)))
  })

  it("the strategy page keeps its as-of: the run's date, which a new day does not move", () => {
    const strategy = fixture['/views/strategy?asset=corn'] as unknown as StrategyView
    expect(strategySummary(strategy, 'windows').summary).toContain(`; as of ${strategy.asOf}; `)
  })
})

// The cost sign (positive = cost above budget) is the opposite of a P&L sign, and the first live readings of the Book
// pages (15 Nov 2026) called a −₱20.3M net "adverse": the summary says each direction in words.
describe('MTM direction said in words (pure)', () => {
  it('a negative net reads favourable and a negative hedge result reads as a gain; the hedges line names its opposite sign', () => {
    expect(book.mtm[0].line).toBe('corn')
    const corn = { ...book.mtm[0], netPhp: -20_300_000, physicalVariancePhp: -17_400_000, hedgeRealisedPhp: 0, hedgeMtmPhp: -2_800_000 }
    const s = bookSummary({ ...book, mtm: [corn] }, 'coverage').summary
    expect(s).toContain('MTM against budget, cost sign (negative = cost below budget, favourable; a hedge gain lowers the cost and reads negative): Corn net −₱20.3M favourable (physical −₱17.4M favourable, hedges realised ₱0, open hedge MTM −₱2.8M (a gain)).')
    expect(bookSummary(book, 'positions').summary).toContain('MTM in P&L sign, gain positive, the opposite of the MTM line;')
  })
})
