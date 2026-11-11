// @vitest-environment jsdom
// Stage 6 of the Commodity Procurement section as the app mounts it: the REAL route objects
// (ModuleGate, ProcurementLayout with its header, section tabs and the one derivation drawer, the
// lazy pages with their tabs) under the app's providers (QueryClient, Modules, Settings, and the
// Assistant where the analyst matters), with the api mocked to answer every GET from
// __fixtures__/smc-demo.json by its path. Three decisions: the mock is persona-aware — the
// X-Persona interceptor is mocked away with the client, so the mock reads the persona store the
// way the server reads the header and stamps the book's approvals with the actions the seeded
// server computes for that persona (probed on the live BFF, see SERVER_ACTIONS) — which lets the
// inline picker drive "the CFO sees Approve" for real; the module gate is exercised through the
// real ModulesProvider over a mocked /status, both ways (the client cache says off; the server
// says off while the cache says on); and the drawer is opened from figures that own a derivation
// on the live server too (the budget FX rate, a matrix month) with the requirement anchors served
// live-shaped (req:<line>:<bu>:<month>), so a drawer always headlines the figure that was clicked
// and the suite does not lean on which derivation ids the fixture happens to carry.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import { DEFAULT_HORIZON_BAND, type Derivation, type Persona, type ProcAction, type SourceRef } from '@shared/procurement'
import { driverNotes } from '@shared/procurement/drivers'
import type { ApprovalRow, BookView, OutlookView, ProcOverview, RequirementCell, RequirementsView } from '@shared/procurement-views'
import { getPersona, setPersona } from '../../api/persona'
import { ThemeProvider } from '../../app/theme'
import { TopBar } from '../../app/TopBar'
import { fmtKt } from '../../design/format'
import { ModulesProvider } from '../../store/modules-context'
import { SettingsProvider } from '../../store/settings-context'
import { AssistantProvider } from '../assistant/AssistantProvider'
import fixture from './__fixtures__/smc-demo.json'
import { routes } from './routes'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(), delete: vi.fn() } }))
// The ticker fetches live quotes; the TopBar case is about the persona picker beside it.
vi.mock('../../app/TickerStrip', () => ({ TickerStrip: () => null }))

const overview = fixture['/views/overview'] as unknown as ProcOverview
const requirements = fixture['/views/requirements?asset=corn'] as unknown as RequirementsView
const book = fixture['/views/book'] as unknown as BookView
const fxBudget = fixture['/derivations/fx_budget_rate'] as unknown as Derivation
const cornRow = overview.rows.find((r) => r.asset === 'corn')!
const SEED = 'DB_PATH=data/demo.db npm run proc:seed-demo'
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i
/** The live BFF's anchor of a requirement month (the fixture carries one derived 12-month id on every cell). */
const ANCHOR = 'req:corn:bmeg:2026-12'
const liveAnchor = (c: RequirementCell): RequirementCell => ({ ...c, derivationId: `req:${c.line}:${c.bu}:${c.month}` })

/** A requirement derivation as the live BFF serves one business unit's month (requirements.ts derivationDetail): the template of the live-shaped anchors, so the tests never depend on the fixture carrying a derivation under any particular id. */
function monthDerivation(id: string, label: string, value: number): Derivation {
  const gain: SourceRef = { name: 'USDA FAS GAIN RP2025-0017 (Philippines grain and feed annual)', url: 'https://apps.fas.usda.gov/newgainapi/', date: '2025-04-01' }
  return {
    id,
    label,
    value,
    unit: 't',
    low: value * 0.95,
    high: value * 1.05,
    formula: 'annual tonnes × business-unit share × seasonal index of the month',
    inputs: [
      { anchorId: 'feed_total_mt', label: 'PH compound feed production', value: 2.7, unit: 'Mt', source: gain, tier: 'C' },
      { anchorId: 'corn_share_feed', label: 'Corn share of feed', value: 0.4, unit: '', source: gain, tier: 'C' },
    ],
    sources: [gain],
    confidence: 'C',
    askSmc: true,
    askSmcQuestion: 'What is the plant’s actual monthly corn intake?',
    override: null,
    scalePrior: null,
    horizonBand: DEFAULT_HORIZON_BAND,
  }
}

/** What the seeded server answers for the rows these tests inspect, per persona (probed on the live BFF over the demo book): the Head is refused the corn purchase above the ₱320 M limit and may reject or escalate; the CFO decides; the desk (the fixture's persona) may only withdraw its own item. */
const HEAD_DOA = 'Exceeds the Head of Procurement physical limit of ₱320 M (≈ US$5.0 M) — requires CFO'
type Stamp = { allowedActions: ProcAction[]; blockedReason: string | null; blocked?: Partial<Record<ProcAction, string>> }
const SERVER_ACTIONS: Partial<Record<Persona, Record<number, Stamp>>> = {
  head_procurement: {
    1: { allowedActions: ['reject', 'escalate'], blockedReason: null, blocked: { approve: HEAD_DOA } },
    3: { allowedActions: [], blockedReason: 'Escalated — requires CFO' },
    4: { allowedActions: ['supersede'], blockedReason: null },
  },
  cfo: {
    1: { allowedActions: ['approve', 'reject', 'escalate'], blockedReason: null },
    3: { allowedActions: ['approve', 'reject', 'escalate'], blockedReason: null },
    4: { allowedActions: ['supersede'], blockedReason: null },
  },
}

/** The book view as the server answers it for the persona in the X-Persona header. */
function bookFor(persona: Persona): BookView {
  if (persona === 'desk') return book
  const stamps: Record<number, Stamp | undefined> = SERVER_ACTIONS[persona] ?? {}
  return {
    ...book,
    persona,
    approvals: book.approvals.map((a) => {
      const stamp = stamps[a.id]
      return stamp ? { ...a, ...stamp } : { ...a, allowedActions: [], blockedReason: a.blockedReason ?? 'No action for this persona' }
    }),
  }
}

const moduleOff = () =>
  Object.assign(new Error('Request failed with status code 403'), {
    response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' } },
  })

/** What /status reports as enabled (the client cache is seeded to the same set). */
let modules: ModuleId[]
/** The server refuses the module (403) although the client cache says it is on. */
let serverOff: boolean
/** Per-path replacements of the fixture payloads (an empty book, a view with live-shaped anchors). */
let served: Record<string, unknown>
/** Derivations served under ids the fixture does not carry (live-shaped requirement anchors). */
let derivations: Record<string, Derivation>

function serveFixture() {
  get.mockImplementation(async (path: string, config?: { params?: Record<string, unknown> }) => {
    if (path === '/status') return { data: { modules: { enabled: modules, source: 'settings' } } }
    if (path === '/ai/assistant/usage') return { data: { monthSpendUsd: 0, capUsd: 10, model: '', fallbackModel: '', configured: false, state: 'ok' } }
    if (path === '/ai/analyst/read') return { data: { status: 'not_configured', missing: ['OPENROUTER_API_KEY'], message: 'The AI analyst needs an OpenRouter API key.' } }
    if (!path.startsWith('/procurement/')) return { data: {} }
    if (serverOff) throw moduleOff()
    const asset = config?.params?.asset
    const key = `${path.slice('/procurement'.length)}${asset ? `?asset=${String(asset)}` : ''}`
    if (key.startsWith('/derivations/')) {
      const id = decodeURIComponent(key.slice('/derivations/'.length))
      const d = derivations[id] ?? (fixture as Record<string, unknown>)[`/derivations/${id}`]
      if (d) return { data: d }
      throw Object.assign(new Error('Request failed with status code 404'), { response: { status: 404, data: { error: 'not_found', message: `derivation ${id} not found` } } })
    }
    if (key in served) return { data: served[key] }
    if (key === '/views/book') return { data: bookFor(getPersona()) }
    const body = (fixture as Record<string, unknown>)[key]
    if (body === undefined) throw new Error(`No fixture for ${key}`)
    return { data: body }
  })
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

/** The section as the app mounts it: the real routes under the app's providers. */
function mount(path: string, { assistant = false } = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const tree = <RouterProvider router={router} />
  render(
    <QueryClientProvider client={client()}>
      <ModulesProvider>
        <SettingsProvider>{assistant ? <AssistantProvider>{tree}</AssistantProvider> : tree}</SettingsProvider>
      </ModulesProvider>
    </QueryClientProvider>,
  )
}

function mountTopBar(path: string) {
  render(
    <QueryClientProvider client={client()}>
      <ModulesProvider>
        <ThemeProvider>
          <SettingsProvider>
            <MemoryRouter initialEntries={[path]}>
              <TopBar menuButton={null} />
            </MemoryRouter>
          </SettingsProvider>
        </ThemeProvider>
      </ModulesProvider>
    </QueryClientProvider>,
  )
}

const cockpit = () => screen.findByRole('table', { name: /Procurement cockpit/ })
const panelOf = (heading: string) => screen.getByRole('heading', { name: heading }).closest('section') as HTMLElement
const approvalRow = async (id: number) => (await screen.findByText(`#${id}`)).closest('tr') as HTMLElement
const procurementCalls = () => get.mock.calls.filter(([path]) => String(path).startsWith('/procurement/'))

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('gid.asset', 'corn')
  setPersona('desk')
  modules = ['fund', 'procurement']
  serverOff = false
  served = {}
  derivations = {}
  get.mockReset()
  post.mockReset()
  serveFixture()
})

afterEach(cleanup)

describe('Overview', () => {
  it('renders the layout header and the CFO cockpit from the fixture: modeled figures with their chips, the FX tile, the demo chip, no raw colour', async () => {
    mount('/procurement')
    const table = await cockpit()
    expect(screen.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Commodity in focus' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/overview')
    // one row per asset with the lines of a multi-line asset beneath it
    expect(table.querySelectorAll('tbody tr')).toHaveLength(10)
    // the corn row: the twelve-month P50 with the P10–P90 hint the view carries (a sum, so whether it opens a drawer is the aggregate case below)
    expect(within(table).getByText('1,080.0 kt')).toBeInTheDocument()
    expect(within(table).getByText(`P10–P90 ${fmtKt(cornRow.requirement12m.p10)} – ${fmtKt(cornRow.requirement12m.p90)}`)).toBeInTheDocument()
    expect(within(table).getAllByText('Modeled').length).toBeGreaterThanOrEqual(5)
    expect(within(table).getByText('Below min')).toBeInTheDocument()
    expect(within(table).getByText('Capped at P10')).toBeInTheDocument()
    // the FX tile: the BSP tick, the modeled budget rate opening its derivation
    const fx = panelOf('USD/PHP')
    expect(within(fx).getByText('63.143')).toBeInTheDocument()
    expect(within(fx).getByRole('button', { name: '63.65' })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(within(fx).getByText('Modeled')).toBeInTheDocument()
    expect(screen.getByText('Demo book')).toBeInTheDocument()
    expect(screen.getByText('Volumes modeled')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Open alerts' })).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('opens the one derivation drawer of the layout from a figure that owns its derivation, headlines the figure clicked and closes on Escape with focus restored', async () => {
    mount('/procurement')
    await cockpit()
    const figure = within(panelOf('USD/PHP')).getByRole('button', { name: '63.65' })
    figure.focus()
    fireEvent.click(figure)
    const dialog = await screen.findByRole('dialog', { name: fxBudget.label })
    expect(get).toHaveBeenCalledWith('/procurement/derivations/fx_budget_rate')
    // the headline is the clicked figure in its own unit, with its chip
    const headline = within(dialog.querySelector('section') as HTMLElement)
    expect(headline.getByText('63.65 ₱/$', { selector: 'div' })).toBeInTheDocument()
    expect(headline.getByText('Modeled')).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'Formula' })).toBeInTheDocument()
    expect(within(dialog).getByText(fxBudget.formula, { selector: 'code' })).toBeInTheDocument()
    const inputs = within(dialog).getByRole('table', { name: 'Derivation inputs' })
    expect(within(inputs).getAllByRole('row')).toHaveLength(1 + fxBudget.inputs.length)
    expect(within(dialog).getByRole('heading', { name: 'Sources' })).toBeInTheDocument()
    expect(within(dialog).getByText(/Derivation · tier B/)).toBeInTheDocument()
    // a rate derived from the strip takes no client figure: a sentence instead of the form
    expect(within(dialog).queryByRole('form', { name: 'Client figure override' })).toBeNull()
    expect(within(dialog).getByText(/Derived figure — it follows from the inputs above/)).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(figure)
  })

  it('the twelve-month figure of the cockpit either carries no anchor or opens a derivation whose headline is that figure, never one business unit’s month', async () => {
    mount('/procurement')
    const table = await cockpit()
    const figure = within(table).getByText('1,080.0 kt')
    const button = figure.closest('button')
    if (!button) {
      // a sum rendered as plain text beside its chip (the Requirements page's SumFigure rule)
      expect(figure.parentElement).toHaveTextContent('Modeled')
      return
    }
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('1,080,000 t', { selector: 'div' })).toBeInTheDocument()
  })

  it('names the seed command when the server answers an unseeded database, and keeps the FX and alert panels', async () => {
    served['/views/overview'] = { ...overview, rows: [], demo: { db: 'data/gold.db', seeded: false }, totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null } }
    mount('/procurement')
    expect(await screen.findByText('No procurement requirements are loaded')).toBeInTheDocument()
    expect(screen.getByText(SEED)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Demo book')).toBeNull()
    expect(screen.getByRole('heading', { name: 'USD/PHP' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Open alerts' })).toBeInTheDocument()
  })
})

describe('Requirements', () => {
  it('shows the business unit × line matrix of the commodity in focus with the national-share panel, under the section and page tabs', async () => {
    mount('/procurement/requirements')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    expect(get).toHaveBeenCalledWith('/procurement/views/requirements', { params: { asset: 'corn' } })
    expect(within(table).getByRole('rowheader', { name: 'B-MEG · Corn' })).toBeInTheDocument()
    expect(within(table).getByRole('rowheader', { name: 'Magnolia · Corn' })).toBeInTheDocument()
    expect(within(table).getAllByRole('columnheader')).toHaveLength(14)
    expect(within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt/ })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(within(table).getByRole('rowheader', { name: 'All units' })).toBeInTheDocument()
    const share = panelOf('National share sanity')
    expect(within(share).getByText('11.5%')).toBeInTheDocument()
    expect(within(share).getByText('1,080.0 kt')).toBeInTheDocument()
    expect(within(share).getByText('760.0 kt – 1,490.0 kt')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Override log' })).toBeInTheDocument()
    // the layout's section tabs come first in the document, the page's own tabs after them (both are labelled "Section")
    const [section, pageTabs] = screen.getAllByRole('navigation', { name: 'Section' })
    expect(section.querySelector('[aria-current="page"]')).toHaveTextContent('Requirements')
    expect(within(pageTabs).getByRole('link', { name: 'Drivers' })).toHaveAttribute('href', '/procurement/requirements/drivers')
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('shows the Drivers tab with an explicit empty state when no driver series is stored (the series named with the command that loads them), beside the priors, coefficients and the track-record sentence', async () => {
    served['/views/requirements?asset=corn'] = { ...requirements, drivers: [], driverNotes: driverNotes(requirements.lines, []) }
    mount('/procurement/requirements/drivers')
    const drivers = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(drivers).getByText('No driver series to show yet')).toBeInTheDocument()
    expect(within(drivers).getByText('Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)')).toBeInTheDocument()
    expect(within(drivers).getByText('refreshed by procurement.data.refresh')).toBeInTheDocument()
    expect(drivers.textContent).not.toMatch(/\bStage \d/) // the copy names the job, never a build stage
    expect(screen.getByRole('heading', { name: 'Seasonality priors' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Technical coefficients' })).toBeInTheDocument()
    expect(screen.getAllByText('Ask SMC').length).toBeGreaterThan(0)
    expect(screen.getByText('Track record building: 0 of 8 quarters scored')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('lets the CFO enter a client figure from a modeled month: the override posts the hub body and the chip flips to Client figure', async () => {
    setPersona('cfo')
    served['/views/requirements?asset=corn'] = { ...requirements, persona: 'cfo', override: { allowed: true, blockedReason: null }, cells: requirements.cells.map(liveAnchor) }
    const base = monthDerivation(ANCHOR, 'Yellow corn · B-MEG · 2026-12', 70_875)
    const overridden: Derivation = { ...base, override: { value: 75_000, at: '2026-11-11T08:00:00.000Z', note: 'Mill plan FY2027', persona: 'cfo' } }
    derivations[ANCHOR] = base
    post.mockImplementation(async () => {
      derivations[ANCHOR] = overridden
      return { data: { kind: 'requirement', target: ANCHOR, derivation: overridden, auditId: 41, recomputed: ['requirements', 'coverage', 'cfar'] } }
    })
    mount('/procurement/requirements')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    fireEvent.click(within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt/ }))
    const dialog = await screen.findByRole('dialog', { name: base.label })
    expect(get).toHaveBeenCalledWith(`/procurement/derivations/${encodeURIComponent(ANCHOR)}`)
    const headline = within(dialog.querySelector('section') as HTMLElement)
    // the drawer headlines the month that was clicked (70.9 kt in the matrix) until the client figure replaces it
    expect(headline.getByText('70,875 t', { selector: 'div' })).toBeInTheDocument()
    expect(headline.getByText('Modeled')).toBeInTheDocument()
    expect(within(dialog).getByText(/Entered as CFO · persona-stamped and audited, no PIN/)).toBeInTheDocument()
    const input = within(dialog).getByRole('spinbutton', { name: 'Client figure' })
    expect(input).toBeEnabled()
    fireEvent.change(input, { target: { value: '75000' } })
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: 'Mill plan FY2027' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this as the client figure' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/overrides', { kind: 'requirement', target: ANCHOR, value: 75_000, note: 'Mill plan FY2027' }))
    expect(await headline.findByText('Client figure')).toBeInTheDocument()
    expect(headline.getByText('75,000 t', { selector: 'div' })).toBeInTheDocument()
    expect(within(dialog).getByText(/Client figure entered 11 Nov 2026 by CFO — Mill plan FY2027\. Modeled value 70,875 t\./)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Revert to modeled' })).toBeInTheDocument()
  })

  it('keeps the override form disabled for the desk and says who may enter a client figure', async () => {
    served['/views/requirements?asset=corn'] = { ...requirements, cells: requirements.cells.map(liveAnchor) }
    derivations[ANCHOR] = monthDerivation(ANCHOR, 'Yellow corn · B-MEG · 2026-12', 70_875)
    mount('/procurement/requirements')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    fireEvent.click(within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Yellow corn · B-MEG · 2026-12' })
    expect(await within(dialog).findByRole('spinbutton', { name: 'Client figure' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Use this as the client figure' })).toBeDisabled()
    expect(within(dialog).getByText(/Only the CFO or the Head of Procurement may enter a client figure · demo persona: Desk \(buyer\)/)).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })
})

// Stage 8: the Price outlook under the real layout (outlook cases; the page's own states are in pages/OutlookPage.test.tsx).
describe('Outlook', () => {
  const outlook = fixture['/views/outlook?asset=corn'] as unknown as OutlookView

  it('/procurement/outlook draws the twelve-month fan as an image with the unit switch, the budget line, the coverage sentence and the reliability read, under the section and page tabs', async () => {
    mount('/procurement/outlook')
    const fan = (await screen.findByRole('heading', { name: 'Twelve-month fan' })).closest('section') as HTMLElement
    expect(get).toHaveBeenCalledWith('/procurement/views/outlook', { params: { asset: 'corn' } })
    const chart = within(fan).getByRole('img', { name: /^Corn in landed PHP\/t: 6 observed months, then a 12-month fan/ })
    expect(within(fan).getByRole('group', { name: 'Fan unit' })).toBeInTheDocument()
    expect(within(fan).getByText('Landed legs modeled')).toBeInTheDocument()
    expect(within(chart).getByText('Budget')).toBeInTheDocument()
    expect(within(fan).getByText('The 80% band held 77 of 96 backtest outcomes (80%; a calibrated band holds 80%).')).toBeInTheDocument()
    expect(screen.getByText(outlook.reliability.sentence!)).toBeInTheDocument()
    const [section, pageTabs] = screen.getAllByRole('navigation', { name: 'Section' })
    expect(section.querySelector('[aria-current="page"]')).toHaveTextContent('Price outlook')
    expect(within(pageTabs).getByRole('link', { name: 'Scorecard' })).toHaveAttribute('href', '/procurement/outlook/scorecard')
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('barley malt in focus: no fan — the malt sentence alone, no origin, no gate chip and no track record, the no-forecast reading in their place', async () => {
    const barley = fixture['/views/outlook?asset=barley'] as unknown as OutlookView
    localStorage.setItem('gid.asset', 'barley')
    mount('/procurement/outlook')
    expect(await screen.findByText('No price fan for Barley malt')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/outlook', { params: { asset: 'barley' } })
    expect(screen.getByText(barley.emptyReason!)).toBeInTheDocument()
    expect(screen.getByText('No forecast to score')).toBeInTheDocument()
    expect(screen.queryByText(/Track record building/)).toBeNull()
    expect(screen.queryByText(/^h1–3 · /)).toBeNull()
    expect(screen.queryByText(/· origin/)).toBeNull()
    const fan = screen.getByRole('heading', { name: 'Twelve-month fan' }).closest('section') as HTMLElement
    expect(within(fan).queryByRole('img')).toBeNull()
  })

  it('/procurement/outlook/scorecard renders the skill heatmap with twelve horizons and the leaderboard sorted by rRMSE vs futures, a row under 24 origins withheld and last', async () => {
    const lb = outlook.leaderboard
    served['/views/outlook?asset=corn'] = { ...outlook, leaderboard: [lb[7], lb[3], lb[0], lb[6], lb[1], lb[5], lb[2], lb[4]] }
    mount('/procurement/outlook/scorecard')
    const heat = await screen.findByRole('table', { name: /^Relative RMSE by horizon vs the futures-implied path/ })
    expect(within(heat).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Line · target', ...Array.from({ length: 12 }, (_, i) => `h${i + 1}`)])
    const board = screen.getByRole('table', { name: 'Method leaderboard' })
    const ids = within(board)
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.querySelector('td:first-child .num')?.textContent)
    // by rRMSE vs futures; chronos is scored over 12 origins (below 24): its figures withheld, the row last
    expect(ids).toEqual(['ensemble', 'lgbm', 'arimax', 'theta', 'ets', 'futures', 'naive', 'chronos'])
    expect(lb.find((r) => r.method === 'chronos')?.n).toBe(12)
    expect(screen.getByRole('heading', { name: 'Forecast value added' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Track record (hedgehog)' })).toBeInTheDocument()
  })
})

describe('Book', () => {
  it('Positions lists every contract and hedge of the demo book, Not hedge-accounted on each leg, the suppliers and the demo chip', async () => {
    mount('/procurement/book')
    expect(await screen.findByRole('heading', { name: 'Physical contracts' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/book')
    const contracts = screen.getByRole('table', { name: 'Physical contracts' })
    expect(within(contracts).getAllByRole('row')).toHaveLength(1 + book.contracts.length)
    expect(book.contracts).toHaveLength(21)
    expect(within(contracts).getByText('DEMO-CT-0001')).toBeInTheDocument()
    const hedges = screen.getByRole('table', { name: 'Hedges' })
    expect(within(hedges).getAllByRole('row')).toHaveLength(1 + book.hedges.length)
    // the header note plus one chip per leg: nothing is hedge-accounted (PFRS 9)
    expect(screen.getAllByText('Not hedge-accounted')).toHaveLength(1 + book.hedges.length)
    expect(screen.getAllByText('via SMC')).toHaveLength(book.hedges.length)
    expect(screen.getByRole('heading', { name: 'Suppliers' })).toBeInTheDocument()
    expect(screen.getByText('Demo book')).toBeInTheDocument()
    expect(screen.getByText('Book as of 06 Nov 2026')).toBeInTheDocument()
    expect(screen.getAllByRole('navigation', { name: 'Section' })[0].querySelector('[aria-current="page"]')).toHaveTextContent('Book')
  })

  // The fixture is generated from the seed's inputs (scripts/procurement/gen-fixture.ts): the five
  // hedges (DEMO-HG-0005 is the KE strip hedge) and the horizon-shaped P10–P90 band on the corn
  // row are the numbers the seeded server serves (e2e/procurement.spec.ts pins them live); the
  // approvals stay the fixture's own seven against the seed's six.
  it('pins the demo book the seed serves: 5 hedges on the Positions tab and the horizon-band P10–P90 hint on the cockpit', async () => {
    expect(book.hedges).toHaveLength(5)
    expect(book.hedges.map((h) => h.id)).toContain('DEMO-HG-0005')
    mount('/procurement')
    expect(await screen.findByText('P10–P90 903.7 kt – 1,201.9 kt')).toBeInTheDocument()
  })

  it('Coverage & MTM draws the coverage ladder as a keyboard-reachable group with its months, the MTM attribution table and the variance split', async () => {
    mount('/procurement/book/coverage')
    const ladder = await screen.findByRole('group', { name: /^Coverage ladder, 11 months Nov ’26 to Sep ’27, in tonnes/ })
    expect(ladder).toBeInTheDocument()
    expect(within(ladder).getByRole('button', { name: 'Nov ’26: in band' })).toBeInTheDocument()
    expect(screen.getByText(/^2 months below min · 0 above max · 1 capped at P10/)).toBeInTheDocument()
    const mtm = screen.getByRole('table', { name: 'Mark-to-market attribution per line' })
    expect(within(mtm).getAllByRole('row')).toHaveLength(1 + book.mtm.length + 1)
    expect(screen.getAllByText(/Hedge P&L is shown next to the physical cost it offsets/).length).toBeGreaterThan(0)
    expect(screen.getByRole('img', { name: /^Variance split of Yellow corn/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Basis monitor' })).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('Approvals: the desk sees Withdraw on the corn purchase and never Approve; the inline picker switches to the CFO, re-reads the queue and shows Approve', async () => {
    mount('/procurement/book/approvals')
    const row = await approvalRow(1)
    expect(row).toHaveTextContent('Corn 60,000 t')
    expect(within(row).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getByText(/acting as/)).toHaveTextContent('acting as Desk (buyer)')
    const reads = procurementCalls().length
    fireEvent.change(screen.getByRole('combobox', { name: 'Demo persona' }), { target: { value: 'cfo' } })
    expect(getPersona()).toBe('cfo')
    await waitFor(() => expect(screen.getByText(/acting as/)).toHaveTextContent('acting as CFO'))
    expect(procurementCalls().length).toBeGreaterThan(reads)
    const asCfo = await approvalRow(1)
    expect(within(asCfo).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(within(asCfo).getByRole('button', { name: 'Escalate' })).toBeInTheDocument()
    expect(within(asCfo).queryByRole('button', { name: 'Withdraw' })).toBeNull()
  })

  it('Approvals: the Head of Procurement reads the DOA sentence beside Reject and Escalate, never an Approve button', async () => {
    setPersona('head_procurement')
    mount('/procurement/book/approvals')
    const row = await approvalRow(1)
    expect(within(row).getByRole('button', { name: 'Escalate' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Reject' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(within(row).getByText(HEAD_DOA)).toBeInTheDocument()
    expect(screen.getByText(/acting as/)).toHaveTextContent('acting as Head of Procurement')
  })

  it('Approvals: a maker-checker refusal renders its sentence and keeps the form open', async () => {
    // A draft the desk may submit, served beside the fixture's rows: the refusal path does not depend on which demo items the fixture carries.
    const draft: ApprovalRow = { ...book.approvals[0], id: 99, state: 'draft', title: 'USD/PHP forward, buy $10.0 M (6M), May-2027 corn cargo', allowedActions: ['submit'], blockedReason: null }
    served['/views/book'] = { ...book, approvals: [...book.approvals, draft] }
    post.mockRejectedValueOnce({ response: { status: 403, data: { error: 'maker_checker' } } })
    mount('/procurement/book/approvals')
    const row = await approvalRow(99)
    fireEvent.click(within(row).getByRole('button', { name: 'Submit' }))
    const form = screen.getByRole('form', { name: 'Submit approval #99' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Hedge the May cargo' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/99/submit', { reason: 'Hedge the May cargo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The approver must differ from the maker (maker-checker)')
    expect(screen.getByRole('form', { name: 'Submit approval #99' })).toBeInTheDocument()
  })

  it('Approvals: a DOA refusal on the CFO’s approve renders the limit, its USD equivalent and the tier it requires', async () => {
    setPersona('cfo')
    post.mockRejectedValueOnce({ response: { status: 403, data: { error: 'doa_exceeded', requiredTier: 'risk_committee', limitPhp: 1_600_000_000, limitUsd: 25_137_470, ladder: 'physical' } } })
    mount('/procurement/book/approvals')
    const row = await approvalRow(1)
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }))
    const form = screen.getByRole('form', { name: 'Approve approval #1' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Within the FY2027 plan' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/1/approve', { reason: 'Within the FY2027 plan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Exceeds the physical procurement authority limit of ₱1.6B (≈ $25.1M) — requires Risk Committee')
  })

  it('Audit & policy lists the hash-chained timeline with Chain verified and the read-only policy with its DOA ladders', async () => {
    mount('/procurement/book/governance')
    expect(await screen.findByText('Audit trail')).toBeInTheDocument()
    expect(screen.getByText(/^Chain verified · head …[0-9a-f]{6}$/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(book.audit.rows.length)
    expect(screen.getByText('Policy (read-only)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit in Settings → Procurement policy' })).toHaveAttribute('href', '/settings')
    expect(screen.getAllByText('₱320M (≈ $5M)')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '63.650 ₱/$' })).toHaveAttribute('aria-haspopup', 'dialog')
  })

  it('names the seed command for an empty book on the registers, and still shows the policy on Audit & policy', async () => {
    served['/views/book'] = { ...book, contracts: [], hedges: [], suppliers: [], approvals: [], demo: { db: 'data/gold.db', seeded: false } }
    mount('/procurement/book')
    expect(await screen.findByText('No book yet')).toBeInTheDocument()
    expect(screen.getByText(SEED)).toBeInTheDocument()
    expect(screen.queryByText('Demo book')).toBeNull()
    cleanup()
    mount('/procurement/book/governance')
    expect(await screen.findByText('Policy (read-only)')).toBeInTheDocument()
  })
})

describe('Module gate and shell', () => {
  it('module off: every procurement route shows the switched-off state with its Settings link and never fetches a view', async () => {
    modules = ['fund']
    localStorage.setItem('gid.modules', JSON.stringify(modules))
    mount('/procurement')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings → Modules' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeNull()
    cleanup()
    mount('/procurement/book/approvals')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    cleanup()
    mount('/procurement/report')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(procurementCalls()).toEqual([])
  })

  it('module switched off on the server while the client cache says on: the 403 lands on the page as the switched-off state', async () => {
    serverOff = true
    mount('/procurement')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings → Modules' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    // the layout stays: the section header is the app's, the refusal is the page's
    expect(screen.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeInTheDocument()
  })

  it('the TopBar shows the persona picker with its honesty chip under /procurement only, and writes the persona store', async () => {
    mountTopBar('/procurement/book/approvals')
    const select = await screen.findByRole('combobox', { name: 'Demo persona' })
    expect(select).toHaveValue('desk')
    expect(screen.getByText('Demo persona · not authenticated')).toBeInTheDocument()
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Desk (buyer)', 'Head of Procurement', 'Treasury', 'CFO', 'Risk Committee'])
    fireEvent.change(select, { target: { value: 'treasury' } })
    expect(getPersona()).toBe('treasury')
    expect(sessionStorage.getItem('gid.persona')).toBe('treasury')
    cleanup()
    mountTopBar('/markets')
    expect(await screen.findByRole('button', { name: /Asset in focus/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Demo persona' })).toBeNull()
    expect(screen.queryByText('Demo persona · not authenticated')).toBeNull()
  })

  it('mounts the AI analyst once in the layout and shows its not-configured state without offering a paid read', async () => {
    mount('/procurement', { assistant: true })
    await cockpit()
    expect(await screen.findByText(/needs an OpenRouter API key/)).toBeInTheDocument()
    expect(screen.getAllByText('AI analyst')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'What the data says' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Read this page/ })).toBeNull()
    expect(get).toHaveBeenCalledWith('/ai/assistant/usage')
  })
})
