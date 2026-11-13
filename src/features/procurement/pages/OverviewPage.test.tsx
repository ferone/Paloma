// @vitest-environment jsdom
// The procurement Overview (CFO cockpit) over the demo fixture served by a mocked api: the table
// (one row per asset, sub-rows for a multi-line asset, modeled figures with their chips, the
// caveats as visible text, distinct link names), the FX, regime and alerts panels with their
// provenance, the demo strip and the assistant summary; then the honest states — the skeleton
// while a request is paused offline, a 403 module_disabled arriving on a plain Error, not
// configured, an unseeded database, a commodity without requirement rows and a missing budget
// rate. The pure helpers are tested at the bottom.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcCommodityId, WaterfallKey } from '@shared/procurement'
import type { ProcOverview, ProcOverviewRow } from '@shared/procurement-views'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationProvider } from '../components/derivation-context'
import OverviewPage from './OverviewPage'
import * as h from './overview-helpers'

vi.mock('../../assistant/summaries-procurement', () => ({
  procurementOverviewSummary: (v: ProcOverview) => ({ label: 'Procurement overview', summary: `MODELED stub · ${v.rows.length} rows` }),
}))

const get = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const base = fixture['/views/overview'] as unknown as ProcOverview
/** Stage 9 decision 16: the next-action cell of an asset the BFF answers `nextAction: null` for (no strategy run stored) names the job and the command. */
const NO_RUN = 'No strategy run yet: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy'
/** What GET /views/overview answers; a test swaps it for another view, a refusal or an unconfigured body. */
let serve: () => Promise<{ data: unknown }> = async () => ({ data: base })
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const registry = createRegistry()
  render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantCtx.Provider value={{ isOpen: false, open() {}, close() {}, toggle() {}, registry }}>
          <MemoryRouter initialEntries={['/procurement']}>
            <DerivationProvider>
              <OverviewPage />
            </DerivationProvider>
          </MemoryRouter>
        </AssistantCtx.Provider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return registry
}

const cockpit = () => screen.findByRole('table', { name: /Procurement cockpit/ })
const bodyRows = (table: HTMLElement) => Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr'))
const footerCells = (table: HTMLElement) => within(table.querySelector('tfoot tr')!).getAllByRole('cell')
const panelOf = (heading: string) => screen.getByRole('heading', { name: heading }).closest('section')!
/** A panel's provenance line as it reads: its parts (source · data through … · note) are sibling spans, joined here by a space. */
const provenance = (panel: HTMLElement) => Array.from(panel.querySelector('footer > p')!.children, (s) => s.textContent).join(' ')
const line = (id: ProcCommodityId) => base.rows.flatMap((r) => r.lines).find((l) => l.line === id)!

/** The 403 a switched-off module answers, as the hooks' consumers see it: a plain Error carrying the response body (no axios brand). */
const moduleOff = () =>
  Object.assign(new Error('Request failed with status code 403'), {
    response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' } },
  })

/** A row as the BFF serves it for a database without that commodity's requirement rows: lines without a figure and a zero sum typed as modeled. */
function unseeded(row: ProcOverviewRow): ProcOverviewRow {
  return {
    ...row,
    lines: row.lines.map((l) => ({
      ...l,
      p50T: null,
      derivationId: null,
      coverage: null,
      policyStatus: 'no_requirement',
      budgetPhpT: null,
      landed: null,
      emptyReason: `No requirements for ${l.label}: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes`,
    })),
    requirement12m: { p10: 0, p50: 0, p90: 0, derivationId: null, state: 'modeled' },
    policyStatus: 'no_requirement',
    ppvYtdPhp: null,
    cfar95Php: null,
    nextAction: null,
  }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  serve = async () => ({ data: base })
  get.mockReset()
  get.mockImplementation(async (path: string) => {
    if (path === '/procurement/views/overview') return serve()
    throw new Error(`No fixture for ${path}`)
  })
})

afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
})

describe('OverviewPage · cockpit', () => {
  it('renders one row per asset with its lines as sub-rows, the modeled figures with their chips, the totals row, the demo strip and the assistant summary', async () => {
    const registry = renderPage()
    const table = await cockpit()
    expect(screen.getByRole('heading', { name: 'Procurement overview' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/overview')
    const rows = bodyRows(table)
    expect(rows).toHaveLength(10)
    const first = rows.map((r) => within(r).getAllByRole('cell')[0])
    expect(first[0]).toHaveTextContent(/^CornYellow cornFutures \+ basis/)
    expect(first[1]).toHaveTextContent('Wheat2 requirement lines')
    expect(first[2]).toHaveTextContent(/^Milling wheat/)
    expect(first[3]).toHaveTextContent(/^Feed wheat/)
    expect(first[4]).toHaveTextContent(/^Soybean mealFutures \+ basis$/)
    expect(first[5]).toHaveTextContent('Sugar3 requirement lines')
    expect(first[8]).toHaveTextContent(/^Ethanol \(bought-in, Ginebra\)No reference price/)
    expect(first[9]).toHaveTextContent(/^BarleyBarley maltContract price/)
    // corn: the requirement figure opens its derivation, the band reads under it, the landed cost carries the Modeled chip
    const corn = rows[0]
    expect(within(corn).getByRole('button', { name: '1,080.0 kt' })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(within(corn).getByText('P10–P90 903.7 kt – 1,201.9 kt')).toBeInTheDocument() // the horizon band, never the 760 kt – 1.49 Mt scale prior
    expect(within(corn).getAllByText('Modeled')).toHaveLength(2)
    expect(within(corn).getByText('80% · 49%')).toBeInTheDocument()
    expect(within(corn).getByText('30 days of stock')).toBeInTheDocument()
    expect(within(corn).getByText('Below min')).toBeInTheDocument()
    expect(within(corn).getByText('₱21,400 /t → ₱21,968 /t')).toBeInTheDocument()
    expect(within(corn).getByText('+2.7%')).toBeInTheDocument()
    expect(within(corn).getByText('−₱238M')).toBeInTheDocument()
    expect(within(corn).getByText('₱3.3B')).toBeInTheDocument()
    // wheat: the aggregate has no single derivation, so it is plain text with the chip; its lines open theirs
    const wheat = rows[1]
    expect(within(wheat).getByText('1,020.0 kt')).toBeInTheDocument()
    expect(within(wheat).queryByRole('button')).toBeNull()
    expect(within(rows[2]).getByRole('button', { name: '620.0 kt' })).toBeInTheDocument()
    expect(within(rows[2]).getByText('In band')).toBeInTheDocument()
    expect(within(rows[9]).getByText('Capped at P10')).toBeInTheDocument()
    // the totals row and the group note in the contract's words
    const footer = footerCells(table)
    expect(footer[0]).toHaveTextContent('3,160.0 kt')
    expect(footer[2]).toHaveTextContent('−₱412M')
    expect(footer[3]).toHaveTextContent('₱3.3B')
    expect(footer[4]).toHaveTextContent('Expected 12-month spend ₱73B · earnings at risk ₱101.7M (95% quarterly MTM swing of the non-designated hedges)')
    // the strip: the demo chip supplies the words "Demo book", the sentence does not repeat them
    expect(screen.getByText('Volumes modeled')).toBeInTheDocument()
    const chip = screen.getByText('Demo book')
    expect(chip.parentElement).toHaveTextContent(/^Demo bookfictional, never a statement about the client’s positions$/)
    expect(screen.getByRole('link', { name: 'Committee report →' })).toHaveAttribute('href', '/procurement/report')
    expect(registry.getSnapshot().map((e) => e.label)).toEqual(['Procurement overview'])
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('shows every caveat as visible text beside the figure it qualifies, once, with the modeled-leg list in the title of the visible count', async () => {
    renderPage()
    const table = await cockpit()
    const rows = bodyRows(table)
    // price basis and proxy notes under the line labels
    // sugar and molasses: the basis hint without its reference clause (each line's own note names what prices it), never the ICE sentence twice
    expect(screen.getAllByText(/^SRA-regulated: physical cover only · /)).toHaveLength(2)
    expect(screen.queryByText(/ICE No\. 11 is the world reference, never the price paid/)).toBeNull()
    expect(within(rows[3]).getByText('CBOT ZW is a directional proxy; Australian feed wheat has no liquid futures')).toBeInTheDocument()
    expect(within(rows[2]).getByText(/Priced off CBOT SRW \(ZW\) with a KC HRW \(KE\) strip/)).toBeInTheDocument()
    // the binding cap and the crop-year rule on the merged barley row
    expect(within(rows[9]).getByText(/^The P10 cap sits below the band minimum, so the hard cap wins and the floor is lowered to it · Contract coverage \(crop-year maltster contracts\)/)).toBeInTheDocument()
    // the bought-in line's empty state is said once, never doubled by its basis or hedge note
    expect(screen.getAllByText(/Bought-in alcohol: no free price series/)).toHaveLength(1)
    expect(screen.queryByText(/No reference price: volume cover only/)).toBeNull()
    // corn and soymeal carry no caveat
    expect(within(rows[0]).getAllByRole('cell')[0]).toHaveTextContent(/^CornYellow cornFutures \+ basis$/)
    // the modeled legs: a visible count, the full list on hover
    const legs = within(rows[0]).getByText('9 modeled legs')
    expect(legs).toHaveAttribute('title', 'Modeled legs: freight, insurance, handling, port dues, brokerage, shrink, demurrage, inland, finance')
    expect(screen.getAllByText('3 modeled legs')).toHaveLength(6)
    // the hover titles stay as a second reading of the same caveat
    expect(within(rows[9]).getByText('Capped at P10')).toHaveAttribute('title', expect.stringContaining('The P10 cap sits below the band minimum'))
    expect(within(rows[3]).getByText('Futures + basis')).toHaveAttribute('title', 'CBOT ZW is a directional proxy; Australian feed wheat has no liquid futures')
  })

  it('folds a severity group behind "Show all" after five alerts so a book with dozens of breaches keeps the cockpit short', async () => {
    const breach = base.alerts.find((a) => a.severity === 'breach')!
    const many = Array.from({ length: 12 }, (_, i) => ({ ...breach, id: 100 + i, text: `Corn ${2027 + i}-01: price-protected ${10 + i} % vs minimum 90 %` }))
    serve = async () => ({ data: { ...base, alerts: [...many, ...base.alerts.filter((a) => a.severity !== 'breach')] } })
    renderPage()
    await cockpit()
    expect(screen.getAllByRole('link', { name: /^Open: Corn 20\d\d-01/ })).toHaveLength(5)
    const more = screen.getByRole('button', { name: 'Show all 12 breach alerts' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Open: Corn 20\d\d-01/ })).toHaveLength(12))
    expect(screen.getByRole('button', { name: 'Show the first 5' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('button', { name: /^Show all \d+ (watch|info) alerts$/ })).toBeNull() // the smaller groups never fold
  })

  it('names every link by the item it opens: alerts, regime sources and the next action', async () => {
    // the sugar row loses its next action, so the no-run sentence (decision 16) renders beside a linked and a text-only next action;
    // barley's run proposes nothing: the BFF sends a sentence for it (never null, which reads as no run), shown as text alone
    const insidePolicy = 'Inside policy: no purchase proposed (strategy run of 2026-11-12)'
    serve = async () => ({ data: { ...base, rows: base.rows.map((r) => (r.asset === 'sugar' ? { ...r, nextAction: null } : r.asset === 'barley' ? { ...r, nextAction: { text: insidePolicy, recommendationId: null } } : r)) } })
    renderPage()
    const table = await cockpit()
    const alerts = screen.getAllByRole('link', { name: /^Open: / })
    expect(alerts).toHaveLength(8)
    expect(new Set(alerts.map((a) => a.getAttribute('aria-label'))).size).toBe(8)
    expect(alerts.every((a) => a.textContent === 'Open →')).toBe(true)
    expect(screen.getByRole('link', { name: 'Open: Corn Jan-2027: price-protected 51.5 % vs minimum 90 %' })).toHaveAttribute('href', '/procurement/book?asset=corn')
    expect(screen.getAllByRole('link', { name: / source$/ })).toHaveLength(4)
    expect(screen.getByRole('link', { name: 'EO 129 source' })).toHaveAttribute('href', 'https://www.officialgazette.gov.ph/')
    expect(screen.getByRole('link', { name: 'Open Layer 12,000 t for Mar-2027 in 3 tranches after WASDE-677 (cover 71.8 % → 85 % target)' })).toHaveAttribute('href', '/procurement/strategy#rec-101')
    // a next action without a recommendation is text alone; a row without one names the job and the command that fill it
    expect(screen.getByText('Hold: milling wheat Apr-2027 purchase awaits the escalation decision').closest('a')).toBeNull()
    expect(within(bodyRows(table)[5]).getByText(NO_RUN)).toBeInTheDocument()
    expect(screen.getAllByText(NO_RUN)).toHaveLength(1)
    expect(screen.getByText(insidePolicy).closest('a')).toBeNull()
    for (const name of ['Open', 'Open →', 'source']) expect(screen.queryByRole('link', { name })).toBeNull()
  })
})

describe('OverviewPage · panels', () => {
  it('reads the FX tile off the view: BSP rate with its series and date, the modeled budget rate opening its derivation, the forward and spot vs budget', async () => {
    renderPage()
    await cockpit()
    const fx = panelOf('USD/PHP')
    expect(within(fx).getByText('63.143')).toBeInTheDocument()
    expect(fx).toHaveTextContent('BSP daily weighted average · 06 Nov 2026')
    expect(within(fx).getByRole('button', { name: '63.65' })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(within(fx).getByText('Modeled')).toBeInTheDocument()
    expect(fx).toHaveTextContent('12-month forward-strip average')
    expect(within(fx).getByText('64.111')).toBeInTheDocument()
    expect(within(fx).getByText('−0.80%')).toBeInTheDocument()
    expect(fx).toHaveTextContent('Peso stronger than the budget rate')
    expect(provenance(fx)).toBe('BSP weighted average (USDPHP_BSP); budget = 12M forward strip (Modeled) · data through 06 Nov 2026')
  })

  it('renders a missing budget rate as an em dash with the reason, never a Modeled chip on a figure that does not exist', async () => {
    serve = async () => ({ data: { ...base, fx: { ...base.fx, budgetRate: null, budgetDerivationId: null } } })
    renderPage()
    await cockpit()
    const stat = screen.getByText('Budget rate').parentElement!
    expect(stat).toHaveTextContent(/^Budget rate—No forward strip stored$/)
    expect(within(stat).queryByText('Modeled')).toBeNull()
    expect(screen.getByText('Spot vs budget').parentElement).toHaveTextContent('Needs both rates')
  })

  it('renders the regime strip: the ENSO phase as a watch chip with its indices, and the flags with dates and sources', async () => {
    renderPage()
    await cockpit()
    const regime = panelOf('ENSO and policy flags')
    expect(within(regime).getByText('El Niño · very strong')).toHaveClass('chip-watch')
    expect(regime).toHaveTextContent('ONI +2.46 · RONI +1.97 · 31 Oct 2026')
    expect(regime).toHaveTextContent('EO 62 cliff — Reduced rice and corn tariff schedule ends 2029-01-01 · 01 Jan 2029')
    expect(provenance(regime)).toBe('NOAA CPC ONI / RONI, ASO 2026 · data through 31 Oct 2026')
  })

  it('sources the alerts provenance from the view: the latest alert date, the server’s own sentence only when the note carries it, and no date without alerts', async () => {
    renderPage()
    await cockpit()
    let panel = panelOf('Open alerts')
    expect(panel).toHaveTextContent('5 breach · 2 watch · 1 info')
    expect(within(panel).getByText('Breach · 5')).toBeInTheDocument()
    expect(within(panel).getAllByText('Breach')).toHaveLength(5)
    expect(provenance(panel)).toBe('proc_alerts · data through 06 Nov 2026')
    cleanup()
    const note = `${NO_RUN} · Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of`
    serve = async () => ({ data: { ...base, provenance: { ...base.provenance, note } } })
    renderPage()
    const table = await cockpit()
    // the job that raised the set in words, on the alerts panel and in the cockpit's own provenance (which prints the whole note)
    expect(provenance(panelOf('Open alerts'))).toBe('proc_alerts · data through 06 Nov 2026 · Alerts are the live open set the latest daily mark job raised, not filtered to the as-of')
    expect(provenance(table.closest('section')!)).toContain('Alerts are the live open set the latest daily mark job raised, not filtered to the as-of')
    expect(document.body).not.toHaveTextContent(/procurement\.mark/)
    cleanup()
    serve = async () => ({ data: { ...base, alerts: [] } })
    renderPage()
    await cockpit()
    panel = panelOf('Open alerts')
    expect(within(panel).getByText('No open alerts')).toBeInTheDocument()
    expect(panel).toHaveTextContent('Alerts')
    expect(provenance(panel)).toBe('proc_alerts')
  })

  it('says an operator remedy in the cockpit’s notes as where the fix lives, never an API path, a command or a series id', async () => {
    const note =
      'Sugar (domestic, SRA-regulated): no budget row for 2026-12 set on or before 2026-11-06 — POST /api/procurement/budgets/from-strip · Sugar (domestic, SRA-regulated) PH 2026-12: landed cost missing millsite, domestic — no SRA millsite point (PH_SUGAR_MILLSITE_COMPOSITE) on or before 2026-11-06 — run npm run proc:data'
    serve = async () => ({ data: { ...base, provenance: { ...base.provenance, note } } })
    renderPage()
    const table = await cockpit()
    const text = provenance(table.closest('section')!)
    expect(text).toContain('no budget row for 2026-12 set on or before 2026-11-06 — build the budget in Settings › Procurement policy › Budgets from the strip')
    expect(text).toContain('no SRA millsite point on or before 2026-11-06 — refresh the procurement data (Data Center › Jobs)')
    expect(text).not.toMatch(/\/api\/|npm run|PH_SUGAR_MILLSITE_COMPOSITE/)
  })
})

describe('OverviewPage · honest states', () => {
  it('shows the loading skeleton while the request is pending but paused offline, never a blank page', () => {
    onlineManager.setOnline(false)
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
  })

  it('shows the module-off state with its Settings link when the 403 body arrives on a plain Error', async () => {
    serve = async () => {
      throw moduleOff()
    }
    renderPage()
    expect(await screen.findByRole('link', { name: 'Open Settings → Modules' })).toHaveAttribute('href', '/settings')
    expect(screen.getByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows the coded error with a retry, and the not-configured state with its keys', async () => {
    serve = async () => {
      throw Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: 'invalid', message: 'asOf must be a date' } } })
    }
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('asOf must be a date')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    cleanup()
    serve = async () => ({ data: { status: 'not_configured', missing: ['PROC_DATA'], message: 'The procurement feeds are not configured' } })
    renderPage()
    expect(await screen.findByText('Integration not configured')).toBeInTheDocument()
    expect(screen.getByText('PROC_DATA')).toBeInTheDocument()
  })

  it('names the seed command when no requirement row is loaded, and keeps the panels', async () => {
    serve = async () => ({ data: { ...base, rows: [], demo: { db: 'data/gold.db', seeded: false }, totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null } } })
    renderPage()
    expect(await screen.findByText('No procurement requirements are loaded')).toBeInTheDocument()
    expect(screen.getByText('DB_PATH=data/demo.db npm run proc:seed-demo')).toBeInTheDocument()
    expect(screen.queryByText('Demo book')).toBeNull()
    expect(screen.queryByText('Volumes modeled')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('heading', { name: 'USD/PHP' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Open alerts' })).toBeInTheDocument()
  })

  it('renders a commodity without requirement rows as an em dash with the server’s reason, never a modeled zero', async () => {
    serve = async () => ({ data: { ...base, rows: [unseeded(base.rows[0]), ...base.rows.slice(1)] } })
    renderPage()
    const table = await cockpit()
    const corn = bodyRows(table)[0]
    const cells = within(corn).getAllByRole('cell')
    expect(cells[0]).toHaveTextContent('No requirements for Yellow corn: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes')
    expect(cells[1]).toHaveTextContent(/^—$/)
    expect(within(corn).queryByText('Modeled')).toBeNull()
    expect(within(corn).queryByText(/P10–P90/)).toBeNull()
    expect(within(corn).getByText('No requirement')).toBeInTheDocument()
    expect(within(corn).getByText(NO_RUN)).toBeInTheDocument()
    // the other assets still carry their figures and the group total
    expect(screen.getByText('Volumes modeled')).toBeInTheDocument()
    expect(footerCells(table)[0]).toHaveTextContent('3,160.0 kt')
  })

  it('renders the group total as an em dash when no line on the page carries a figure', async () => {
    serve = async () => ({ data: { ...base, rows: base.rows.map(unseeded), totals: { ...base.totals, requirementT: 0 } } })
    renderPage()
    const table = await cockpit()
    expect(footerCells(table)[0]).toHaveTextContent(/^—$/)
    expect(within(table).queryByText('Modeled')).toBeNull()
    expect(within(table).queryByText('0.0 kt')).toBeNull()
    expect(screen.queryByText('Volumes modeled')).toBeNull()
    expect(screen.getAllByText(/^No requirements for /)).toHaveLength(8)
  })
})

describe('OverviewPage · layout', () => {
  /** The value beside a head on a cockpit card (its dt's dd); a label is its head's lines, each in a span of its own. */
  const pair = (row: HTMLElement, head: string) => within(row).getByText((_, el) => el?.tagName === 'DT' && el.textContent === head).nextElementSibling as HTMLElement
  const heads = (row: HTMLElement) => Array.from(row.querySelectorAll('dt'), (dt) => dt.textContent)
  /** The parts of a card label that never break (its head's lines). */
  const unbreakable = (row: HTMLElement, head: string) => Array.from(within(row).getByText((_, el) => el?.tagName === 'DT' && el.textContent === head).querySelectorAll('.whitespace-nowrap'), (s) => s.textContent)

  it('keeps the eight columns in the table on a wide panel: long heads on two lines with their text whole, figures that break only between them', async () => {
    renderPage()
    const table = await cockpit()
    const columns = within(table).getAllByRole('columnheader')
    expect(columns.map((th) => th.textContent)).toEqual(['Commodity', 'Requirement 12 m', 'Price-protected 3 m · 12 m', 'Policy', 'Budget → landed ₱/t', 'PPV YTD', 'CFaR 95', 'Next action'])
    expect(columns.filter((th) => th.querySelector('br'))).toHaveLength(3)
    const corn = bodyRows(table)[0]
    // no-break spaces inside each figure: the pair breaks only after its arrow, the band only around its dash
    expect(within(corn).getByText('₱21,400 /t → ₱21,968 /t').textContent).toBe('₱21,400 /t → ₱21,968 /t')
    expect(within(corn).getByText('P10–P90 903.7 kt – 1,201.9 kt').textContent).toBe('P10–P90 903.7 kt – 1,201.9 kt')
    // the 12-month figure never breaks and sits right with its chip
    expect(within(corn).getByRole('button', { name: '1,080.0 kt' }).parentElement).toHaveClass('whitespace-nowrap', 'justify-end')
    // a signed figure never breaks after its sign ('+' / '₱12.5M' once PPV is filled in), nor a compact one; the group's neither
    expect(within(corn).getByText('−₱238M')).toHaveClass('whitespace-nowrap')
    expect(within(corn).getByText('₱3.3B')).toHaveClass('whitespace-nowrap')
    const foot = table.querySelector('tfoot tr') as HTMLElement
    for (const figure of ['3,160.0 kt', '−₱412M', '₱3.3B']) expect(within(foot).getByText(figure)).toHaveClass('whitespace-nowrap')
  })

  it('reads each row as a card on a panel too narrow for the eight columns: every figure the row carries beside its head, once, inside the same captioned table', async () => {
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(362)
    try {
      renderPage()
      const table = await cockpit()
      expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Commodity'])
      const rows = bodyRows(table)
      expect(rows).toHaveLength(10)
      // corn, one line merged into the asset row: all six figures, then the next action with its link
      const corn = rows[0]
      expect(heads(corn)).toEqual(['Requirement 12 m', 'Price-protected 3 m · 12 m', 'Policy', 'Budget → landed ₱/t', 'PPV YTD', 'CFaR 95'])
      expect(pair(corn, 'Requirement 12 m')).toHaveTextContent('1,080.0 ktModeledP10–P90 903.7 kt – 1,201.9 kt')
      expect(within(pair(corn, 'Requirement 12 m')).getByRole('button', { name: '1,080.0 kt' })).toHaveAttribute('aria-haspopup', 'dialog')
      expect(pair(corn, 'Price-protected 3 m · 12 m')).toHaveTextContent('80% · 49%30 days of stock')
      expect(pair(corn, 'Policy')).toHaveTextContent('Below min')
      expect(pair(corn, 'Budget → landed ₱/t')).toHaveTextContent('₱21,400 /t → ₱21,968 /tModeled+2.7%9 modeled legs')
      expect(pair(corn, 'PPV YTD')).toHaveTextContent('−₱238M')
      expect(pair(corn, 'CFaR 95')).toHaveTextContent('₱3.3B')
      expect(within(corn).getByText('Next action').parentElement).toHaveTextContent(/^Next actionLayer 12,000 t for Mar-2027/)
      expect(within(corn).getByRole('link', { name: /^Open Layer 12,000 t for Mar-2027/ })).toHaveAttribute('href', '/procurement/strategy#rec-101')
      // wheat: the asset's aggregate figures; its lines carry cover, policy and landed cost, never the asset's PPV, CFaR or next action
      expect(heads(rows[1])).toEqual(['Requirement 12 m', 'Policy', 'PPV YTD', 'CFaR 95'])
      expect(heads(rows[2])).toEqual(['Requirement 12 m', 'Price-protected 3 m · 12 m', 'Policy', 'Budget → landed ₱/t'])
      expect(within(rows[2]).queryByText('Next action')).toBeNull()
      // the group totals as a card in the footer, the note in the contract's words
      const group = table.querySelector('tfoot') as HTMLElement
      expect(pair(group, 'Requirement 12 m')).toHaveTextContent('3,160.0 kt')
      expect(pair(group, 'PPV YTD')).toHaveTextContent('−₱412M')
      expect(pair(group, 'CFaR 95')).toHaveTextContent('₱3.3B')
      expect(group).toHaveTextContent('Expected 12-month spend ₱73B · earnings at risk ₱101.7M (95% quarterly MTM swing of the non-designated hedges)')
      // a label breaks only where the table's head does, between its lines: a unit never splits, nor 'Price-protected' at its hyphen
      expect(unbreakable(corn, 'Requirement 12 m')).toEqual(['Requirement', '12 m'])
      expect(unbreakable(corn, 'Price-protected 3 m · 12 m')).toEqual(['Price-protected', '3 m · 12 m'])
      expect(unbreakable(corn, 'Budget → landed ₱/t')).toEqual(['Budget → landed', '₱/t'])
      expect(unbreakable(group, 'CFaR 95')).toEqual(['CFaR 95'])
      // and a figure never breaks inside: the PPV after its sign, the group's figures
      expect(within(pair(corn, 'PPV YTD')).getByText('−₱238M')).toHaveClass('whitespace-nowrap')
      for (const [head, figure] of [['Requirement 12 m', '3,160.0 kt'], ['PPV YTD', '−₱412M'], ['CFaR 95', '₱3.3B']]) expect(within(pair(group, head)).getByText(figure)).toHaveClass('whitespace-nowrap')
      // a card wraps its text (phone table cells are nowrap in index.css) and a figure is in the DOM once
      expect(corn.querySelector('td > div')).toHaveClass('whitespace-normal')
      expect(screen.getAllByText('1,080.0 kt')).toHaveLength(1)
    } finally {
      width.mockRestore()
    }
  })

  it('lets each panel under the cockpit take its own height: FX over the regime strip in one column, the alerts beside them', async () => {
    renderPage()
    await cockpit()
    const fx = panelOf('USD/PHP')
    const regime = panelOf('ENSO and policy flags')
    const alerts = panelOf('Open alerts')
    expect(fx.parentElement).toBe(regime.parentElement)
    expect(alerts.parentElement).not.toBe(fx.parentElement)
    const grid = fx.parentElement!.parentElement!
    expect(alerts.parentElement!.parentElement).toBe(grid)
    expect(grid).toHaveClass('items-start')
  })
})

describe('overview helpers (PURE)', () => {
  it('keeps a figure whole and picks the cockpit layout from its panel width', () => {
    expect(h.unbroken('₱21,400 /t')).toBe('₱21,400 /t')
    expect(h.unbroken('1,201.9 kt')).toBe('1,201.9 kt')
    expect(h.unbroken('—')).toBe('—')
    // re-measured with every figure unbroken: the table needs a 991 px panel once PPV is filled in (999 px of table less the
    // wrapper's 8), and a 1366 px screen gives the panel 1,036 px, 1,019 with a classic scrollbar; the constant sits between
    expect(h.COCKPIT_TABLE_MIN_PX).toBe(1000)
    expect(h.COCKPIT_TABLE_MIN_PX).toBeGreaterThanOrEqual(991)
    expect(h.COCKPIT_TABLE_MIN_PX).toBeLessThanOrEqual(1019)
    // no layout yet (or jsdom) keeps the table
    expect(h.cockpitLayout(0)).toBe('table')
    expect(h.cockpitLayout(1036)).toBe('table')
    expect(h.cockpitLayout(1019)).toBe('table')
    expect(h.cockpitLayout(1000)).toBe('table')
    expect(h.cockpitLayout(999)).toBe('cards')
    expect(h.cockpitLayout(362)).toBe('cards')
  })

  it('flattens the view into one row per asset plus sub-rows for a multi-line asset, and knows which rows carry a figure', () => {
    const rows = h.cockpitRows(base)
    expect(rows.map((r) => r.key)).toEqual(['corn', 'wheat', 'wheat:milling_wheat', 'wheat:feed_wheat', 'soymeal', 'sugar', 'sugar:sugar', 'sugar:molasses', 'sugar:ethanol', 'barley'])
    expect(rows[0]).toMatchObject({ kind: 'asset', line: { line: 'corn' } })
    expect(rows[1]).toMatchObject({ kind: 'asset', line: null })
    expect(rows[2]).toMatchObject({ kind: 'line', asset: 'wheat' })
    expect(h.hasFigure(base.rows[0].lines)).toBe(true)
    expect(h.hasFigure(base.rows[3].lines)).toBe(true)
    expect(h.hasFigure(unseeded(base.rows[3]).lines)).toBe(false)
    expect(h.anyFigure(base)).toBe(true)
    expect(h.anyFigure({ rows: base.rows.map(unseeded) })).toBe(false)
    expect(h.anyFigure({ rows: [] })).toBe(false)
    expect(h.volumesModeled(base)).toBe(true)
    expect(h.volumesModeled({ rows: base.rows.map(unseeded) })).toBe(false)
  })

  it('words and tones the policy chip from the engine’s tone', () => {
    expect(h.policyChip('capped')).toEqual({ label: 'Capped at P10', tone: 'watch' })
    expect(h.policyChip('below_min')).toEqual({ label: 'Below min', tone: 'avoid' })
    expect(h.policyChip('above_max')).toEqual({ label: 'Above max', tone: 'avoid' })
    expect(h.policyChip('in_band')).toEqual({ label: 'In band', tone: 'strong' })
    expect(h.policyChip('no_band')).toEqual({ label: 'No band', tone: 'neutral' })
    expect(h.policyChip('no_requirement')).toEqual({ label: 'No requirement', tone: 'neutral' })
  })

  it('lists a line’s caveats in reading order and never repeats a bought-in line’s empty state', () => {
    expect(h.lineNotes(line('corn'))).toEqual([])
    expect(h.lineNotes(line('feed_wheat'))).toEqual(['CBOT ZW is a directional proxy; Australian feed wheat has no liquid futures'])
    expect(h.lineNotes(line('malt'))).toEqual([
      'The P10 cap sits below the band minimum, so the hard cap wins and the floor is lowered to it',
      'Contract coverage (crop-year maltster contracts): the band asks a fixed share of the crop year, no derivative cover',
      'No listed futures; the barley series is US feed barley (IMF via FRED), never a malt price',
    ])
    expect(h.lineNotes(line('sugar'))).toEqual([
      'SRA-regulated: physical cover only',
      'ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
    ])
    // the policy chip's title keeps the full regulated hint
    expect(h.policyTitle(line('sugar'))).toMatch(/^SRA-regulated: physical cover only; ICE No\. 11 is the world reference, never the price paid/)
    expect(h.lineNotes(line('ethanol'))).toEqual(['Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes'])
    expect(h.lineNotes({ ...line('ethanol'), emptyReason: null })).toEqual(['No reference price: volume cover only', 'No free price series and no listed reference: explicit empty state'])
    expect(h.lineNotes(unseeded(base.rows[0]).lines[0])).toEqual(['No requirements for Yellow corn: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes'])
    expect(h.policyTitle(line('corn'))).toBeUndefined()
    expect(h.policyTitle(line('malt'))).toBe('Contract coverage (crop-year maltster contracts): the band asks a fixed share of the crop year, no derivative cover · The P10 cap sits below the band minimum, so the hard cap wins and the floor is lowered to it')
    expect(h.priceSourceTitle('sugar')).toBe('ICE No. 11 is a world reference only; the domestic price is set by SRA allocation')
    expect(h.priceSourceTitle('corn')).toBeUndefined()
  })

  it('formats coverage, stock, the landed variance and the modeled-leg count through the formatters', () => {
    const corn = line('corn')
    expect(h.coverageText(corn.coverage)).toBe('80% · 49%')
    expect(h.coverageText(null)).toBe('—')
    expect(h.stockText(corn.coverage)).toBe('30 days of stock')
    expect(h.stockText(null)).toBeNull()
    expect(h.landedVariance(corn)).toBeCloseTo(0.02654, 4)
    expect(h.landedVariance({ budgetPhpT: null, landed: corn.landed })).toBeNull()
    expect(h.landedVariance({ budgetPhpT: 0, landed: corn.landed })).toBeNull()
    expect(h.landedVariance({ budgetPhpT: 21400, landed: null })).toBeNull()
    const one: WaterfallKey[] = ['freight']
    expect(h.modeledLegsText([])).toBeNull()
    expect(h.modeledLegsText(one)).toBe('1 modeled leg')
    expect(h.modeledLegsText(corn.landed!.modeledLegs)).toBe('9 modeled legs')
    expect(h.modeledLegsTitle(corn.landed!.modeledLegs)).toBe('Modeled legs: freight, insurance, handling, port dues, brokerage, shrink, demurrage, inland, finance')
    expect(h.modeledLegsTitle([])).toBeUndefined()
    expect(h.ppvSign(-238e6)).toBe(238e6)
    expect(h.ppvSign(null)).toBeNull()
  })

  it('writes the group note in the contract’s words with the formatters’ spacing, and keeps one demo caveat for both surfaces', () => {
    const note = h.groupNote(base.totals)
    expect(note).toBe('Expected 12-month spend ₱73B · earnings at risk ₱101.7M (95% quarterly MTM swing of the non-designated hedges)')
    expect(note).not.toMatch(/hedge-accounted|95 %/)
    expect(h.groupNote({ ...base.totals, spendPhp: null, earningsAtRiskPhp: null })).toBe('Expected 12-month spend — · earnings at risk — (95% quarterly MTM swing of the non-designated hedges)')
    // the fund overview slot renders DEMO_NOTE as a standalone note and pins this exact sentence
    expect(h.DEMO_NOTE).toBe('Demo book · fictional, never a statement about the client’s positions')
    expect(h.DEMO_NOTE).toBe(`Demo book · ${h.DEMO_CAVEAT}`)
    expect(h.SEED_COMMAND).toBe('DB_PATH=data/demo.db npm run proc:seed-demo')
  })

  it('reads the FX tile and the ENSO tone', () => {
    expect(h.spotVsBudget(base.fx)).toBeCloseTo(-0.00797, 4)
    expect(h.spotVsBudget({ bspRate: 63.1, budgetRate: null })).toBeNull()
    expect(h.spotVsBudget({ bspRate: null, budgetRate: 63.65 })).toBeNull()
    expect(h.spotVsBudget({ bspRate: 63.1, budgetRate: 0 })).toBeNull()
    expect(h.BSP_SERIES_LABEL.rerb).toBe('BSP reference exchange rate bulletin')
    expect(h.ensoTone(2.46)).toBe('watch')
    expect(h.ensoTone(-1)).toBe('watch')
    expect(h.ensoTone(0.4)).toBe('neutral')
    expect(h.ensoTone(null)).toBe('neutral')
  })

  it('groups the alerts by severity, counts them, finds the asset to focus and sources the panel’s provenance from the view', () => {
    const groups = h.alertGroups(base.alerts)
    expect(groups.map((g) => [g.severity, g.tone, g.items.length])).toEqual([
      ['breach', 'avoid', 5],
      ['watch', 'watch', 2],
      ['info', 'neutral', 1],
    ])
    expect(h.alertCounts(groups)).toBe('5 breach · 2 watch · 1 info')
    expect(h.alertCounts([])).toBeNull()
    expect(h.alertGroups([])).toEqual([])
    expect(h.alertAsset({ commodity: 'malt' })).toBe('barley')
    expect(h.alertAsset({ commodity: 'molasses' })).toBe('sugar')
    expect(h.alertAsset({ commodity: null })).toBeNull()
    expect(h.latestAlertDate([])).toBeUndefined()
    expect(h.latestAlertDate([{ asOf: '2026-11-01' }, { asOf: '2026-11-06' }, { asOf: '2026-10-30' }])).toBe('2026-11-06')
    expect(h.alertsNote(undefined)).toBeUndefined()
    expect(h.alertsNote('DEMO personas are asserted, never authenticated')).toBeUndefined()
    expect(h.alertsNote('x · Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of · y')).toBe('Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of')
    expect(h.alertsProvenance(base)).toEqual({ source: 'proc_alerts', asOf: '2026-11-06', note: undefined })
    expect(h.alertsProvenance({ alerts: [], provenance: base.provenance })).toEqual({ source: 'proc_alerts', asOf: undefined, note: undefined })
    // the served sentence (views.ts ALERTS_NOTE) with its job in words
    const ALERTS = 'Alerts are the live open set the latest procurement.mark raised, not filtered to the as-of'
    const SAID = 'Alerts are the live open set the latest daily mark job raised, not filtered to the as-of'
    expect(h.alertsProvenance({ alerts: [], provenance: { ...base.provenance, note: `x · ${ALERTS} · y` } }).note).toBe(SAID)
    // the cockpit's note: the alert-set sentence in words, a remedy said as where the fix lives, any other sentence as served
    expect(h.cockpitNote(`DEMO personas · ${ALERTS} · no landed-cost parameters for corn:US — PUT /api/procurement/landed-params · after procurement.mark runs`)).toBe(
      `DEMO personas · ${SAID} · no landed-cost parameters for corn:US — an administrator sets the landed-cost parameters · after procurement.mark runs`,
    )
  })
})
