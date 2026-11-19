// @vitest-environment jsdom
// The Book page over the demo fixture: the four tabs render from the hook data, the demo chip
// and the server's notes are on every tab, the approvals flow posts the server-computed action
// with a reason, renders the coded refusals and keeps keyboard focus in the flow, the audit chain
// chip reads the verify block, and the empty, module-off and not-configured states say what is
// missing. The pure helpers are tested at the bottom.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import { PROC_ACTIONS, PROC_COMMODITIES, type ProcAction, type ProcState } from '@shared/procurement'
import type { ApprovalRow, BookView, CoverageCell } from '@shared/procurement-views'
import type { AssetId } from '@shared/universe'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationProvider } from '../components/derivation-context'
import type { BookTab } from '../tabs'
import BookPage from './BookPage'
import {
  actionNote,
  basisDates,
  canEverApprove,
  chainChip,
  concentration,
  contractSymbol,
  filterApprovals,
  fmtHedgePrice,
  hedgeSizeText,
  ladderModeled,
  ladderStatusLine,
  limitText,
  markedTotalLabel,
  originShares,
  provenanceNotes,
  ruleText,
  showsSeedState,
  splitTotal,
  unmarkedLines,
  varianceLegs,
} from './book-helpers'
import { RULES } from '../../settings/procurement-policy'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[] }
vi.mock('../../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const get = vi.fn()
const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(), delete: vi.fn() } }))

const book = fixture['/views/book'] as unknown as BookView
// 3- to 8-digit hex (#fff, #ffffff, #ffffff80): colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i
// The server names a line by its full label in its notes (views.ts label(line)): 'Molasses (Ginebra)', 'Sugar (domestic, SRA-regulated)'
const MOLASSES = PROC_COMMODITIES.molasses.label
const SUGAR = PROC_COMMODITIES.sugar.label

/** What GET /views/book answers; a test overrides it for the empty, refused and unconfigured states. */
let served: () => Promise<{ data: unknown }> = async () => ({ data: book })

/** The render result and its query client (a test refetches the book through it, as a refocus or another write would). */
function mount(tab: BookTab) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const result = render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <MemoryRouter initialEntries={['/procurement/book']}>
          <DerivationProvider>
            <BookPage tab={tab} />
          </DerivationProvider>
        </MemoryRouter>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return Object.assign(result, { qc })
}

/** The page mounted under an assistant registry: what it publishes to the assistant and the AI analyst is read back from it. */
function mountPublishing(tab: BookTab) {
  const registry = createRegistry()
  const controls = { isOpen: false, open: () => {}, close: () => {}, toggle: () => {}, registry }
  /** The page entries published now (one expected) and the summary of the last. */
  const published = () => registry.getSnapshot().filter((e) => e.layer === 'page')
  // Every page summary the registry emitted, in order, from before the first render (N13: a tab's first context is its
  // final one — one lookup, one digest).
  const history: string[] = []
  registry.subscribe(() => {
    const s = published().at(-1)?.summary
    if (s != null && history.at(-1) !== s) history.push(s)
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const result = render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <MemoryRouter initialEntries={['/procurement/book']}>
          <AssistantCtx.Provider value={controls}>
            <DerivationProvider>
              <BookPage tab={tab} />
            </DerivationProvider>
          </AssistantCtx.Provider>
        </MemoryRouter>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return Object.assign(result, { published, summary: () => published().at(-1)?.summary ?? '', history: () => [...history] })
}

/** The server's sentence for an action refused from a state with no transition (governance.ts sentenceFor, invalid_transition). */
const notAvailable = (action: ProcAction, state: ProcState): string => `${action.charAt(0).toUpperCase()}${action.slice(1)} is not available from ${state}`

/** A row as the BFF serves it in a terminal state (views.ts approvalRow): every action refused, the approval's refusal the headline. */
function servedTerminal(row: ApprovalRow, state: 'executed' | 'rejected' | 'withdrawn' | 'superseded'): ApprovalRow & { blocked: Partial<Record<ProcAction, string>> } {
  return { ...row, state, allowedActions: [], blocked: Object.fromEntries(PROC_ACTIONS.map((a) => [a, notAvailable(a, state)])), blockedReason: notAvailable('approve', state) }
}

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
  served = async () => ({ data: book })
  get.mockReset()
  post.mockReset()
  get.mockImplementation(async (path: string) => {
    if (path === '/procurement/views/book') return served()
    if (path === '/procurement/derivations/fx_budget_rate') return { data: fixture['/derivations/fx_budget_rate'] }
    return { data: {} }
  })
})

afterEach(() => cleanup())

describe('Book · Positions', () => {
  it('renders the three registers with the demo chip, the hedge prices in their own units and the concentration line', async () => {
    const { container } = mount('positions')
    expect(await screen.findByRole('heading', { name: 'Physical contracts' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Hedges' })).toBeInTheDocument()
    expect(screen.getByText('Demo book')).toBeInTheDocument()
    expect(screen.getByText('Book as of 06 Nov 2026')).toBeInTheDocument()
    expect(screen.getByText('DEMO-CT-0001')).toBeInTheDocument()
    // cents for the CBOT corn future, dollars per short ton for meal, pesos per dollar for the FX leg (no mark yet: a bare dash)
    expect(screen.getByText('455.25¢ → 441.50¢')).toBeInTheDocument()
    expect(screen.getByText('$296.50 → $300.00')).toBeInTheDocument()
    expect(screen.getByText('63.611 ₱/$ → —')).toBeInTheDocument()
    expect(screen.getByText('+$52.5K')).toHaveClass('text-pos-text')
    expect(screen.getByText('−$103.1K')).toHaveClass('text-neg-text')
    // the header note plus one chip per leg (nothing is hedge-accounted)
    expect(screen.getAllByText('Not hedge-accounted')).toHaveLength(1 + book.hedges.length)
    const via = screen.getAllByText('via SMC')
    expect(via).toHaveLength(book.hedges.length)
    expect(via[0]).toHaveAttribute('title', 'Executed through group treasury: the desk never trades derivatives itself')
    expect(screen.getByRole('heading', { name: 'Suppliers' })).toBeInTheDocument()
    expect(screen.getByText(/Top supplier Gulf Grain Trading \(US\) 41% · top origin United States 45%/)).toBeInTheDocument()
    expect(screen.getByText('within the 60% origin limit')).toBeInTheDocument()
    // the two percentages come from two places and the caption says so instead of claiming one base
    expect(screen.getByText(/Supplier shares as served by the register; the origin share is computed on this page from the contract rows/)).toBeInTheDocument()
    expect(screen.queryByText(/same twelve months/)).toBeNull()
    // the one-sentence server note reads inline next to the Modeled chip it explains
    expect(screen.getByText('Fictional book, never a statement about the client positions')).toBeInTheDocument()
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('keeps ids, unit codes, figures and chips whole: the hedge register folds the instrument and side under the contract and the treatment under the status', async () => {
    mount('positions')
    const contracts = await screen.findByRole('table', { name: 'Physical contracts' })
    const hedges = screen.getByRole('table', { name: 'Hedges' })
    const heads = (t: HTMLElement) => within(t).getAllByRole('columnheader').map((th) => (th.textContent ?? '').replace(/[▲▼]/g, ''))
    expect(heads(hedges)).toEqual(['Id', 'Line', 'Contract', 'Size', 'Strike', 'Entry → mark', 'MTM', 'Δ', 'Linked months', 'Status · treatment', 'Position'])
    expect(heads(contracts)).toEqual(['Id', 'Line · unit', 'Supplier', 'Origin', 'Incoterm', 'Price', 'Volume', 'Shipment → delivery', 'Status', 'Fixed', 'Value'])
    // ids never break at their hyphens, nor a business-unit code; the server's price terms keep each number beside its unit
    expect(within(contracts).getByText('DEMO-CT-0001')).toHaveClass('whitespace-nowrap')
    expect(within(hedges).getByText('DEMO-HG-0001')).toHaveClass('whitespace-nowrap')
    const ct1 = within(contracts).getByText('DEMO-CT-0001').closest('tr') as HTMLElement
    expect(within(ct1).getByText('· B-MEG')).toHaveClass('whitespace-nowrap')
    expect(within(ct1).getByText(/^ZCH27 \+/).textContent).toBe('ZCH27 + $50/t CFR, fixed 100 % at 455.25 ¢/bu')
    // a hedge row: the contract over its instrument and side, each figure whole, the status then the treatment chips in one cell
    const cells = within(within(hedges).getByText('DEMO-HG-0001').closest('tr') as HTMLElement).getAllByRole('cell')
    expect(cells[2]).toHaveTextContent('ZCH27Futures · buy')
    expect(cells[3].textContent).toBe('150 lots · 19.1 kt')
    expect(cells[8].textContent).toBe('Feb ’27 100%')
    expect(Array.from(cells[9].children[0].children, (c) => c.textContent)).toEqual(['open', 'via SMC', 'Not hedge-accounted'])
    const fx = within(within(hedges).getByText('DEMO-HG-0004').closest('tr') as HTMLElement).getAllByRole('cell')
    expect(fx[2]).toHaveTextContent('USD/PHP May ’27FX forward · buy')
    // a line may break before the notional's figure, never inside it; the entry keeps its arrow (no arrow alone on a line)
    expect(fx[3].textContent).toBe('notional $10M')
    expect(fx[5].textContent).toBe('63.611 ₱/$ → —')
  })

  it('fits both registers to a 1280 px screen: long heads on two lines, ids a size smaller, the shipment window breaking only after its arrow', async () => {
    mount('positions')
    const contracts = await screen.findByRole('table', { name: 'Physical contracts' })
    const hedges = screen.getByRole('table', { name: 'Hedges' })
    const twoLine = (t: HTMLElement) => within(t).getAllByRole('columnheader').filter((th) => th.querySelector('br')).map((th) => (th.textContent ?? '').replace(/[▲▼]/g, ''))
    expect(twoLine(contracts)).toEqual(['Line · unit', 'Shipment → delivery'])
    expect(twoLine(hedges)).toEqual(['Entry → mark', 'Linked months', 'Status · treatment'])
    expect(within(contracts).getByText('DEMO-CT-0001')).toHaveClass('whitespace-nowrap', 'text-xs')
    expect(within(hedges).getByText('DEMO-HG-0001')).toHaveClass('whitespace-nowrap', 'text-xs')
    const ship = within(within(contracts).getByText('DEMO-CT-0001').closest('tr') as HTMLElement).getAllByRole('cell')[7]
    expect(Array.from(ship.querySelectorAll('.whitespace-nowrap'), (s) => s.textContent)).toEqual(['05 Nov 2026 →', '18 Nov 2026', '· Dec ’26'])
  })

  it('titles the via chip per execution route and folds several server notes into a disclosure on every tab', async () => {
    const note = ['Demo book: a fictional book, never a statement about the client positions', `${MOLASSES} MTM not served: no budget row for 2026-11`, 'KE–ZW basis: no Yahoo KE=F / ZW=F history stored — run npm run data:yahoo'].join(' · ')
    served = async () => ({ data: { ...book, provenance: { ...book.provenance, note }, hedges: book.hedges.map((h, i) => (i === 0 ? { ...h, executedVia: 'broker' } : h)) } })
    mount('positions')
    expect((await screen.findByText('via broker')).getAttribute('title')).toBe('Executed through a broker on treasury’s instruction')
    expect(screen.getByText('Server notes (3)')).toBeInTheDocument()
    expect(screen.getByText(/run npm run data:yahoo/)).toBeInTheDocument()
    expect(screen.getByText(`${MOLASSES} MTM not served: no budget row for 2026-11`)).toBeInTheDocument()
    cleanup()
    mount('governance')
    expect(await screen.findByText('Server notes (3)')).toBeInTheDocument()
  })
})

describe('Book · Positions: acting on an open position (options program Stage 6)', () => {
  it('shows the actions the server allows this persona, posts the one confirmed, and prints a refusal in the server’s words', async () => {
    const leg = { ...book.hedges[0], id: 'HG-OPT-1', instrument: 'option_call' as const, status: 'open' as const, strike: 480, premium: 12.5, mark: 21, positionActions: ['close' as const, 'exercise' as const], positionBlocked: null }
    const blocked = { ...book.hedges[0], id: 'HG-OPT-2', instrument: 'option_call' as const, status: 'open' as const, strike: 480, positionActions: [], positionBlocked: 'HG-OPT-2 was approved by this persona: another derivative signatory (Treasury, CFO or Risk Committee) acts on it' }
    served = async () => ({ data: { ...book, hedges: [leg, blocked, ...book.hedges.slice(1)] } })
    mount('positions')
    const table = await screen.findByRole('table', { name: 'Hedges' })
    const row = within(table).getByText('HG-OPT-1').closest('tr') as HTMLElement
    expect(within(row).getByRole('button', { name: 'Sell' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Settle at expiry' })).toBeNull()
    const refused = within(within(table).getByText('HG-OPT-2').closest('tr') as HTMLElement).getByText('You approved it: another signatory acts')
    expect(refused).toHaveAttribute('title', expect.stringContaining('was approved by this persona'))
    // Exercise with the stored settle (the price left blank) and a reason.
    fireEvent.click(within(row).getByRole('button', { name: 'Exercise' }))
    const form = within(row).getByRole('form', { name: 'Exercise HG-OPT-1' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'physical still open' } })
    post.mockRejectedValueOnce({ response: { status: 409, data: { error: 'not_in_the_money', message: 'HG-OPT-1 (strike 480) is not in the money at 470' } } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    expect(await within(form).findByText('HG-OPT-1 (strike 480) is not in the money at 470')).toBeInTheDocument()
    expect(post).toHaveBeenCalledWith('/procurement/hedges/HG-OPT-1/exercise', { settle: null, reason: 'physical still open' })
    // Sell: the price prefilled from the mark (premium basis).
    fireEvent.click(within(row).getByRole('button', { name: 'Sell' }))
    const sell = within(row).getByRole('form', { name: 'Sell HG-OPT-1' })
    expect(within(sell).getByLabelText('Sale price (premium basis)')).toHaveValue('21')
  })
})

describe('Book · Coverage & MTM', () => {
  it('draws the ladder of the line in focus with its status line, the month drill-down, the pool, the MTM table and the basis monitor', async () => {
    mount('coverage')
    const ladder = await screen.findByRole('group', { name: /^Coverage ladder, 11 months Nov ’26 to Sep ’27, in tonnes/ })
    expect(ladder).toBeInTheDocument()
    expect(screen.getByText(/^2 months below min · 0 above max · 1 capped at P10 · 11 months from Nov ’26\./)).toBeInTheDocument()
    expect(screen.getByText('Corn · Yellow corn')).toBeInTheDocument()
    // the unit switch redraws in percent of P50
    fireEvent.click(screen.getByRole('button', { name: '% of P50' }))
    expect(screen.getByRole('group', { name: /in percent of P50/ })).toBeInTheDocument()
    // a month is a keyboard-reachable button; its drill-down lists the stock counts the engine linked
    const nov = screen.getByRole('button', { name: 'Nov ’26: in band' })
    fireEvent.click(nov)
    const drill = screen.getByRole('region', { name: 'Rows linked to Nov ’26' })
    expect(within(drill).getByText('P50 96,300 t')).toBeInTheDocument()
    expect(within(drill).getByText('Modeled')).toBeInTheDocument()
    expect(within(drill).getByText(/Mariveles silo · 60,000 t/)).toBeInTheDocument()
    // Close unmounts its own button, so focus goes back to the month that opened the drill
    fireEvent.click(within(drill).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Rows linked to Nov ’26' })).toBeNull()
    expect(document.activeElement).toBe(nov)
    expect(screen.getByText('Feed-energy pool (corn-equivalent)')).toBeInTheDocument()
    // MTM: adverse-positive, hedge gain reads negative, one split waterfall for the selected line; the pressed Split reads as pressed on the control
    expect(screen.getByText('MTM and P&L attribution')).toBeInTheDocument()
    expect(screen.getAllByText(/Hedge P&L is shown next to the physical cost it offsets/).length).toBeGreaterThan(0)
    expect(screen.getByRole('img', { name: /^Variance split of Yellow corn/ })).toBeInTheDocument()
    const splits = screen.getAllByRole('button', { name: 'Split' })
    expect(splits[0]).toHaveAttribute('aria-pressed', 'true')
    expect(splits[0]).toHaveClass('bg-surface')
    expect(splits[3]).toHaveAttribute('aria-pressed', 'false')
    expect(splits[3]).not.toHaveClass('bg-surface')
    fireEvent.click(splits[3])
    expect(screen.getByRole('img', { name: /^Variance split of Soybean meal/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Split' })[3]).toHaveClass('bg-surface')
    // the footer totals only the marked lines and the unmarked ladder line is named with its reason
    expect(screen.getByText(`Total of the ${book.mtm.length} marked lines`)).toBeInTheDocument()
    const unmarked = screen.getByRole('list', { name: 'Lines not marked' })
    expect(unmarked).toHaveTextContent(`${MOLASSES}: not marked — see the server notes at the top of the page`)
    expect(screen.getByRole('img', { name: /Gulf corn basis/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /HRW – SRW wheat spread/ })).toBeInTheDocument()
  })

  it('names what the breach tile counts and over what: months off policy over the whole ladder, its first twelve, and the P10-cap months (the hard rule) apart', async () => {
    // the fixture's eleven-month ladder: three months below their floor, none over the P10 cap
    mount('coverage')
    await screen.findByRole('heading', { name: 'Coverage ladder' })
    const tile = () => screen.getByText('Breach months').parentElement as HTMLElement
    expect(tile()).toHaveTextContent(/^Breach months3off policy, of 11 months from Nov ’26 · none over the P10 cap \(hard rule\)$/)
    expect(screen.queryByText(/hard rules over the horizon/)).toBeNull()
    cleanup()
    // the rehearsal's corn ladder: 25 months, 4 below the floor and 1 capped under its lowered floor — 5 in all, 4 in the
    // first twelve (the report's 3 below minimum and 1 capped); then malt's: 3 months over the P10 cap, 10 below the floor
    const corn = book.ladders.find((l) => l.commodity === 'corn')!
    const month = (i: number) => `${Math.floor((2026 * 12 + 10 + i) / 12)}-${String(((10 + i) % 12) + 1).padStart(2, '0')}`
    const ladderOf = (breachOf: (i: number) => CoverageCell['breaches'], statusOf: (i: number) => CoverageCell['status']) => {
      const cells = Array.from({ length: 25 }, (_, i) => ({ ...corn.cells[i % corn.cells.length], month: month(i), monthsAhead: i, breaches: breachOf(i), status: statusOf(i) }))
      return { ...corn, cells, summary: { ...corn.summary, breaches: cells.filter((c) => c.breaches.length > 0).length } }
    }
    const below = new Set([2, 5, 11, 12])
    const rehearsal = ladderOf(
      (i) => (below.has(i) || i === 8 ? ['below_min'] : []),
      (i) => (i === 8 ? 'capped' : below.has(i) ? 'below_min' : 'in_band'),
    )
    served = async () => ({ data: { ...book, ladders: book.ladders.map((l) => (l.commodity === 'corn' ? rehearsal : l)) } })
    mount('coverage')
    await screen.findByRole('heading', { name: 'Coverage ladder' })
    expect(tile()).toHaveTextContent(/^Breach months5off policy, of 25 months from Nov ’26 \(4 in the first 12\) · none over the P10 cap \(hard rule\)$/)
    // the caption under the chart reconciles: 4 below min + 1 capped = 5
    expect(screen.getByText(/^4 months below min · 0 above max · 1 capped at P10 · 25 months from Nov ’26\./)).toBeInTheDocument()
    cleanup()
    const malt = ladderOf(
      (i) => (i < 3 ? ['p10_cap', 'above_max'] : i < 13 ? ['below_min'] : []),
      (i) => (i < 3 ? 'capped' : i < 13 ? 'below_min' : 'in_band'),
    )
    served = async () => ({ data: { ...book, ladders: book.ladders.map((l) => (l.commodity === 'corn' ? malt : l)) } })
    mount('coverage')
    await screen.findByRole('heading', { name: 'Coverage ladder' })
    expect(tile()).toHaveTextContent(/^Breach months13off policy, of 25 months from Nov ’26 \(12 in the first 12\) · 3 over the P10 cap \(hard rule\)$/)
  })

  it('names a withheld mark with the server sentence and the lines without a requirement', async () => {
    const note = `${book.provenance.note} · ${SUGAR} MTM not served: no budget row for 2026-11 — POST /api/procurement/budgets/from-strip`
    served = async () => ({
      data: {
        ...book,
        provenance: { ...book.provenance, note },
        mtm: book.mtm.filter((m) => m.line !== 'sugar'),
        ladders: book.ladders.map((l) => (l.commodity === 'molasses' ? { ...l, cells: l.cells.map((c) => ({ ...c, r50: 0 })) } : l)),
      },
    })
    mount('coverage')
    const unmarked = await screen.findByRole('list', { name: 'Lines not marked' })
    expect(within(unmarked).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `${SUGAR}: not marked — no budget row for 2026-11 — POST /api/procurement/budgets/from-strip`,
      `${MOLASSES}: not marked — no requirement to mark`,
    ])
    expect(screen.getByText('Total of the 5 marked lines')).toBeInTheDocument()
  })

  it('switches the line for an asset with several without dropping focus, and names the missing futures of barley', async () => {
    localStorage.setItem('gid.asset', 'wheat')
    mount('coverage')
    const lines = await screen.findByRole('group', { name: 'Requirement line' })
    expect(within(lines).getByRole('button', { name: 'Milling wheat' })).toHaveAttribute('aria-pressed', 'true')
    const feed = within(lines).getByRole('button', { name: 'Feed wheat' })
    feed.focus()
    fireEvent.click(feed)
    expect(screen.getByText('Wheat · Feed wheat')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /^Coverage ladder, 3 months/ })).toBeInTheDocument()
    // the panel is not remounted: the pressed button is still in the document and still focused
    expect(feed.isConnected).toBe(true)
    expect(document.activeElement).toBe(feed)
    // a drill-down belongs to its line: switching back shows no stale month
    fireEvent.click(screen.getAllByRole('button', { name: /^Nov ’26:/ })[0])
    expect(screen.getByRole('region', { name: 'Rows linked to Nov ’26' })).toBeInTheDocument()
    fireEvent.click(within(lines).getByRole('button', { name: 'Milling wheat' }))
    expect(screen.queryByRole('region', { name: /^Rows linked to/ })).toBeNull()
    cleanup()
    localStorage.setItem('gid.asset', 'barley')
    mount('coverage')
    expect(await screen.findByText(/Barley · Barley malt · No listed futures/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Requirement line' })).toBeNull()
  })

  it('publishes what the tab shows to the assistant (A6): the line of its switch, its ladder month by month and the month drilled into, in one page entry', async () => {
    localStorage.setItem('gid.asset', 'wheat')
    const m = mountPublishing('coverage')
    const lines = await screen.findByRole('group', { name: 'Requirement line' })
    await waitFor(() => expect(m.summary()).toContain('Coverage ladder on screen: Milling wheat (the tab'))
    expect(m.published()).toHaveLength(1)
    expect(m.published()[0].label).toBe('Book — Coverage & MTM')
    expect(m.summary()).toContain('Ladder by month (price-protected % of P50, corridor, status): Nov ’26 ')
    expect(m.summary()).toContain('No month drilled into')
    // the line switch moves the summary with it
    fireEvent.click(within(lines).getByRole('button', { name: 'Feed wheat' }))
    await waitFor(() => expect(m.summary()).toContain('Coverage ladder on screen: Feed wheat (the tab'))
    // a drilled month is read as the panel shows it; closing it says so
    fireEvent.click(screen.getAllByRole('button', { name: /^Nov ’26:/ })[0])
    await waitFor(() => expect(m.summary()).toContain('Month drilled into on screen: Nov ’26'))
    fireEvent.click(within(screen.getByRole('region', { name: 'Rows linked to Nov ’26' })).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(m.summary()).toContain('No month drilled into'))
    expect(m.published()).toHaveLength(1)
  })

  it('publishes the tab’s final context on its first render (N13): Coverage & MTM with the line of its switch and Approvals with its filter, each set once', async () => {
    localStorage.setItem('gid.asset', 'wheat')
    const cov = mountPublishing('coverage')
    await screen.findByRole('group', { name: 'Requirement line' })
    await waitFor(() => expect(cov.summary()).toContain('Coverage ladder on screen: Milling wheat (the tab'))
    expect(cov.history()).toHaveLength(1)
    expect(cov.history()[0]).toContain('No month drilled into')
    cleanup()
    const appr = mountPublishing('approvals')
    await waitFor(() => expect(appr.summary()).toContain('Approvals on screen: filter Open'))
    expect(appr.history()).toHaveLength(1)
    // the opening state never stands in for what the tab reports: a filter change still moves the summary
    fireEvent.click(within(screen.getByRole('group', { name: 'Approval state' })).getByRole('button', { name: 'All' }))
    await waitFor(() => expect(appr.summary()).toContain('Approvals on screen: filter All'))
    expect(appr.history()).toHaveLength(2)
  })

  it('shows served ladders when the registers are empty, and drops the Modeled chip from a ladder of plan and actual months', async () => {
    const corn = book.ladders.find((l) => l.commodity === 'corn')!
    served = async () => ({
      data: {
        ...book,
        contracts: [],
        hedges: [],
        approvals: [],
        ladders: book.ladders.map((l) => (l.commodity === 'corn' ? { ...l, cells: l.cells.map((c, i) => ({ ...c, sourceUsed: i % 2 ? 'plan' : 'actual' })) } : l)),
      },
    })
    mount('coverage')
    expect(await screen.findByRole('heading', { name: 'Coverage ladder' })).toBeInTheDocument()
    expect(screen.queryByText('No book yet')).toBeNull()
    expect(screen.getByRole('group', { name: new RegExp(`^Coverage ladder, ${corn.cells.length} months`) })).toBeInTheDocument()
    expect(screen.getByText('MTM and P&L attribution')).toBeInTheDocument()
    expect(screen.getByText('Basis monitor')).toBeInTheDocument()
    // the ladder panel's provenance carries no Modeled chip when every month is a plan row or an actual
    const panel = screen.getByRole('heading', { name: 'Coverage ladder' }).closest('section') as HTMLElement
    expect(within(panel).queryByText('Modeled')).toBeNull()
    expect(within(panel).getByText(/P50 requirement from client plan rows and actuals/)).toBeInTheDocument()
  })
})

describe('Book · Approvals', () => {
  it('shows the server-computed actions for the desk, posts a transition with its reason and renders a coded refusal', async () => {
    mount('approvals')
    expect(await screen.findByRole('heading', { name: 'Approvals' })).toBeInTheDocument()
    expect(screen.getByText(/acting as/)).toHaveTextContent('acting as Desk (buyer)')
    expect(screen.getByLabelText('Demo persona')).toBeInTheDocument()
    // open items only: the executed SBM hedge (#2) is under Closed, its actions cell saying the chain has ended (never the
    // headline the row carries, the fixture's or the server's refusal of an action)
    expect(screen.queryByText('#2')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }))
    expect(within(screen.getByText('#2').closest('tr') as HTMLElement).getByText('No further action: executed')).toBeInTheDocument()
    expect(screen.queryByText(book.approvals.find((r) => r.id === 2)!.blockedReason!)).toBeNull()
    expect(screen.getByText('No further action: rejected')).toBeInTheDocument()
    expect(screen.getByText('No further action: withdrawn')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    // the draft FX forward (#6) may be submitted or withdrawn by its maker; nothing says Approve for the desk
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    post.mockResolvedValueOnce({ data: { ...book.approvals[0], state: 'withdrawn' } })
    const row1 = screen.getByText('#1').closest('tr') as HTMLElement
    const withdraw = within(row1).getByRole('button', { name: 'Withdraw' })
    fireEvent.click(withdraw)
    const form = screen.getByRole('form', { name: 'Withdraw approval #1' })
    // focus follows the flow: the reason box on open, the opener on cancel, the status line on success
    expect(document.activeElement).toBe(within(form).getByLabelText('Reason'))
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('form', { name: 'Withdraw approval #1' })).toBeNull()
    expect(document.activeElement).toBe(withdraw)
    fireEvent.click(withdraw)
    const reopened = screen.getByRole('form', { name: 'Withdraw approval #1' })
    const confirm = within(reopened).getByRole('button', { name: 'Confirm' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(reopened).getByLabelText('Reason'), { target: { value: 'Re-tendering the parcel' } })
    expect(confirm).toBeEnabled()
    const reads = get.mock.calls.length
    fireEvent.click(confirm)
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/1/withdraw', { reason: 'Re-tendering the parcel' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Withdraw recorded for #1 as Desk (buyer) — the row stays in view with its new state until the filter changes; the queue and the audit trail refresh from the server.'))
    expect(document.activeElement).toBe(screen.getByRole('status'))
    expect(screen.queryByRole('form', { name: 'Withdraw approval #1' })).toBeNull()
    // the book was re-read after the write (the hook invalidates procKeys.all)
    expect(get.mock.calls.length).toBeGreaterThan(reads)
    // a maker-checker refusal renders the exact sentence and keeps the form open
    post.mockRejectedValueOnce({ response: { status: 403, data: { error: 'maker_checker' } } })
    const row6 = screen.getByText('#6').closest('tr') as HTMLElement
    fireEvent.click(within(row6).getByRole('button', { name: 'Submit' }))
    const form6 = screen.getByRole('form', { name: 'Submit approval #6' })
    fireEvent.change(within(form6).getByLabelText('Reason'), { target: { value: 'Hedge the May cargo' } })
    fireEvent.click(within(form6).getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The approver must differ from the maker (maker-checker)')
    expect(screen.getByRole('form', { name: 'Submit approval #6' })).toBeInTheDocument()
    expect(screen.getByText(/The UI hides buttons the persona may not use/)).toBeInTheDocument()
  })

  it('keeps a row the persona just executed in view under Open, with its new state, until the filter changes or the page reloads', async () => {
    const approved = book.approvals.find((r) => r.id === 4)!
    expect(approved).toMatchObject({ state: 'approved', allowedActions: ['execute'] })
    // as the server serves it after the write: every action refused with its invalid_transition sentence
    const executed = servedTerminal(approved, 'executed')
    expect(executed.blockedReason).toBe('Approve is not available from executed')
    mount('approvals')
    const row4 = (await screen.findByText('#4')).closest('tr') as HTMLElement
    expect(screen.getByText('4 open · 7 in total')).toBeInTheDocument()
    // every removal of row #4 from the page is recorded: the refetch that lands before the confirmation must never drop it
    const removed: string[] = []
    const watch = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.removedNodes) if (n instanceof HTMLElement && n.tagName === 'TR' && n.textContent?.includes('#4')) removed.push(n.textContent)
    })
    watch.observe(document.body, { childList: true, subtree: true })
    // the server after the write: #4 executed, a closed state the Open filter leaves out
    post.mockResolvedValueOnce({ data: executed })
    served = async () => ({ data: { ...book, approvals: book.approvals.map((r) => (r.id === 4 ? executed : r)) } })
    fireEvent.click(within(row4).getByRole('button', { name: 'Execute' }))
    const form = screen.getByRole('form', { name: 'Execute approval #4' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Vessel nominated, contract opened' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/4/execute', { reason: 'Vessel nominated, contract opened' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Execute recorded for #4 as Desk (buyer) — the row stays in view with its new state until the filter changes; the queue and the audit trail refresh from the server.'))
    watch.disconnect()
    // still under Open, as the server now serves it: executed, no button, said to be no longer open, and its actions cell
    // saying the chain has ended — never the server's refusal of the first action under the action the desk just took
    expect(screen.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-pressed', 'true')
    const kept = screen.getByText('#4').closest('tr') as HTMLElement
    expect(within(kept).getByText('executed')).toBeInTheDocument()
    expect(within(kept).getByText('no longer open')).toBeInTheDocument()
    expect(within(kept).getByText('No further action: executed')).toBeInTheDocument()
    expect(within(kept).queryByText(/is not available from/)).toBeNull()
    expect(kept.querySelectorAll('button')).toHaveLength(0)
    expect(removed).toEqual([])
    // the eyebrow counts what the server holds open
    expect(screen.getByText('3 open · 7 in total')).toBeInTheDocument()
    // the rows still open never carry the note
    expect(screen.getAllByText('no longer open')).toHaveLength(1)
    // pressing the filter already shown changes nothing
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText('#4')).toBeInTheDocument()
    // another filter lets it go: under Closed it belongs (no note), back under Open it is gone
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }))
    expect(within(screen.getByText('#4').closest('tr') as HTMLElement).queryByText('no longer open')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.queryByText('#4')).toBeNull()
    expect(screen.getByText('#1')).toBeInTheDocument()
    // a reload starts clean: the executed row is under Closed only
    cleanup()
    mount('approvals')
    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.queryByText('#4')).toBeNull()
  })

  it('publishes the queue as it stands to the assistant (A7): the filter on screen, a row kept after an action closed with no action, never the server’s refusal', async () => {
    const approved = book.approvals.find((r) => r.id === 4)!
    const executed = servedTerminal(approved, 'executed')
    const m = mountPublishing('approvals')
    await screen.findByText('#4')
    await waitFor(() => expect(m.summary()).toContain('Approvals on screen: filter Open, 4 of 7 rows (3 more under Closed), newest first; actions as Desk (buyer).'))
    expect(m.summary()).toContain('- #4 SBM 11,000 t AR CFR')
    // execute #4: it stays in view under Open, and the summary says so with its new state
    post.mockResolvedValueOnce({ data: executed })
    served = async () => ({ data: { ...book, approvals: book.approvals.map((r) => (r.id === 4 ? executed : r)) } })
    fireEvent.click(within(screen.getByText('#4').closest('tr') as HTMLElement).getByRole('button', { name: 'Execute' }))
    const form = screen.getByRole('form', { name: 'Execute approval #4' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Vessel nominated' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(m.summary()).toContain('— executed (kept in view after this session’s action), '))
    expect(m.summary()).toMatch(/- #4 [^\n]*closed \(executed\), no action\./)
    expect(m.summary()).not.toContain('not available from')
    // another filter: the summary follows it
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(m.summary()).toContain('Approvals on screen: filter All, 7 of 7 rows, newest first;'))
    expect(m.summary()).not.toContain('kept in view')
    expect(m.published()).toHaveLength(1)
  })

  it('keeps the row of an open form rendered when a refetch serves it executed before the confirmation lands (the acting guard), then keeps it', async () => {
    const executed = servedTerminal(book.approvals.find((r) => r.id === 4)!, 'executed')
    const { qc } = mount('approvals')
    const row4 = (await screen.findByText('#4')).closest('tr') as HTMLElement
    expect(screen.getByText('4 open · 7 in total')).toBeInTheDocument()
    // the POST is held open: its confirmation has not run when the refetch lands
    let land: (value: { data: unknown }) => void = () => {}
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = resolve
        }),
    )
    fireEvent.click(within(row4).getByRole('button', { name: 'Execute' }))
    const form = screen.getByRole('form', { name: 'Execute approval #4' })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Vessel nominated, contract opened' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/4/execute', { reason: 'Vessel nominated, contract opened' }))
    // a refetch (a refocus, another write) serves #4 executed — outside Open — while the POST is still in flight
    served = async () => ({ data: { ...book, approvals: book.approvals.map((r) => (r.id === 4 ? executed : r)) } })
    await act(async () => {
      await qc.invalidateQueries()
    })
    await waitFor(() => expect(screen.getByText('3 open · 7 in total')).toBeInTheDocument())
    // the row of the open form stays rendered, read as the server now serves it; nothing is recorded yet
    const acting = screen.getByText('#4').closest('tr') as HTMLElement
    expect(within(acting).getByText('executed')).toBeInTheDocument()
    expect(within(acting).getByText('no longer open')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('form', { name: 'Execute approval #4' })).toBe(form)
    // the confirmation lands: the status line says so, the form closes and the row is kept under Open
    await act(async () => {
      land({ data: executed })
    })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^Execute recorded for #4 as Desk \(buyer\) — the row stays in view/))
    expect(screen.queryByRole('form', { name: 'Execute approval #4' })).toBeNull()
    expect(within(screen.getByText('#4').closest('tr') as HTMLElement).getByText('No further action: executed')).toBeInTheDocument()
  })

  it('a form opened under one filter never carries its row into another, before or after its confirmation', async () => {
    mount('approvals')
    const row1 = (await screen.findByText('#1')).closest('tr') as HTMLElement
    fireEvent.click(within(row1).getByRole('button', { name: 'Withdraw' }))
    const form = screen.getByRole('form', { name: 'Withdraw approval #1' })
    // the form stays open under Closed, but its submitted row does not show there (it would read 'no longer closed')
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }))
    const queue = () => screen.getByRole('table', { name: 'Approvals queue' })
    expect(within(queue()).queryByText('#1')).toBeNull()
    expect(screen.queryByText(/^no longer /)).toBeNull()
    expect(screen.getByRole('form', { name: 'Withdraw approval #1' })).toBe(form)
    // confirmed there, a row the server still holds open is not kept under Closed either
    post.mockResolvedValueOnce({ data: book.approvals[0] })
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Re-tendering the parcel' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^Withdraw recorded for #1 as Desk \(buyer\)/))
    expect(within(queue()).queryByText('#1')).toBeNull()
    expect(screen.queryByText(/^no longer /)).toBeNull()
  })

  it('never tells the desk it cannot approve: the refused-approval sentence shows only to a persona on the ladder chain', async () => {
    const DESK = 'Desk (buyer) cannot approve physical purchases'
    served = async () => ({
      data: {
        ...book,
        approvals: book.approvals.map((r) => (r.id === 1 ? { ...r, blocked: { approve: DESK, reject: DESK, escalate: DESK, execute: 'Execute is not available from submitted', supersede: 'Supersede is not available from submitted' } } : r)),
      },
    })
    mount('approvals')
    const row1 = (await screen.findByText('#1')).closest('tr') as HTMLElement
    expect(within(row1).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument()
    expect(within(row1).queryByText(DESK)).toBeNull()
    expect(screen.queryByText(/cannot approve/)).toBeNull()
  })

  it('shows the Head of Procurement the DOA sentence beside Reject and Escalate when the approval sits above the limit', async () => {
    const DOA = 'Exceeds the Head of Procurement physical limit of ₱320,000,000 (≈ $5.0M) — requires CFO'
    sessionStorage.setItem('gid.persona', 'head_procurement')
    served = async () => ({
      data: {
        ...book,
        persona: 'head_procurement',
        approvals: book.approvals.map((r) => (r.id === 1 ? { ...r, allowedActions: ['reject', 'escalate'], blockedReason: null, blocked: { approve: DOA } } : r)),
      },
    })
    mount('approvals')
    const row1 = (await screen.findByText('#1')).closest('tr') as HTMLElement
    expect(within(row1).getByRole('button', { name: 'Escalate' })).toBeInTheDocument()
    expect(within(row1).queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(within(row1).getByText(DOA)).toBeInTheDocument()
    expect(screen.getByText(/acting as/)).toHaveTextContent('acting as Head of Procurement')
  })
})

describe('Book · Audit & policy', () => {
  it('lists the hash-chained timeline newest first with the chain chip, and the read-only policy with its DOA ladders', async () => {
    mount('governance')
    expect(await screen.findByText('Audit trail')).toBeInTheDocument()
    // each panel takes its own height: the audit trail never stretches to the policy's
    expect(screen.getByText('Audit trail').closest('section')!.parentElement).toHaveClass('items-start')
    expect(screen.getByText('Chain verified · head …a460e6')).toBeInTheDocument()
    const items = screen.getAllByRole('listitem')
    expect(items.length).toBeGreaterThanOrEqual(book.audit.rows.length)
    expect(items[0]).toHaveTextContent('#7')
    expect(screen.getByText('System (job)')).toBeInTheDocument()
    // the entity filter narrows the timeline
    fireEvent.change(screen.getByRole('combobox', { name: 'Entity' }), { target: { value: 'coefficient' } })
    expect(screen.getAllByText(/override/)).not.toHaveLength(0)
    expect(screen.queryByText('System (job)')).toBeNull()
    // policy: limits per ladder, the budget FX rate as a derivation button, the bands of the line in focus, the ceilings
    expect(screen.getByText('Policy (read-only)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit in Settings → Procurement policy' })).toHaveAttribute('href', '/settings')
    expect(screen.getAllByText('Unlimited (policy-bound)')).toHaveLength(2)
    expect(screen.getAllByText('No authority').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₱320M (≈ $5M)')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '63.650 ₱/$' })).toHaveAttribute('aria-haspopup', 'dialog')
    // the price basis reads in words, never as the stored enum
    expect(screen.getByText(/Price basis: Futures \+ basis · generic bands of the price basis/)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Policy line' }), { target: { value: 'feed_wheat' } })
    expect(screen.getByText(/line-specific override bands/)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Policy line' }), { target: { value: 'sugar' } })
    expect(screen.getByText(/Price basis: Regulated \(SRA\)/)).toBeInTheDocument()
    expect(screen.queryByText(/Price basis: regulated/)).toBeNull()
    expect(screen.getAllByText('hedge ceiling (disclosed)')).toHaveLength(3)
    expect(screen.getByText('Price-protected cover ≤ P10 requirement (capAtP10) — never editable.')).toBeInTheDocument()
  })
})

describe('Book · states', () => {
  it('names the seed command for an empty book, still shows the policy on Audit & policy, and renders the module-off and unconfigured states', async () => {
    served = async () => ({ data: { ...book, contracts: [], hedges: [], suppliers: [], approvals: [], demo: { db: 'gold.db', seeded: false } } })
    mount('positions')
    expect(await screen.findByText('No book yet')).toBeInTheDocument()
    expect(screen.getByText('DB_PATH=data/demo.db npm run proc:seed-demo')).toBeInTheDocument()
    expect(screen.queryByText('Demo book')).toBeNull()
    cleanup()
    mount('approvals')
    expect(await screen.findByText('No book yet')).toBeInTheDocument()
    cleanup()
    mount('governance')
    expect(await screen.findByText('Policy (read-only)')).toBeInTheDocument()
    cleanup()
    // Coverage & MTM falls back to the seed command only when there is no ladder either
    served = async () => ({ data: { ...book, contracts: [], hedges: [], suppliers: [], approvals: [], ladders: [], pool: null, mtm: [], demo: { db: 'gold.db', seeded: false } } })
    mount('coverage')
    expect(await screen.findByText('No book yet')).toBeInTheDocument()
    cleanup()
    served = async () => {
      throw { response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'off' } } }
    }
    mount('positions')
    expect(await screen.findByText(/is switched off/)).toBeInTheDocument()
    cleanup()
    served = async () => ({ data: { status: 'not_configured', missing: ['SOMETHING'], message: 'Needs a key' } })
    mount('positions')
    expect(await screen.findByText('Integration not configured')).toBeInTheDocument()
  })
})

describe('book-helpers (PURE)', () => {
  it('words symbols, prices and sizes per root, filters approvals by terminal state and reads the chain block', () => {
    expect(contractSymbol('ZC', '2027-03')).toBe('ZCH27')
    expect(contractSymbol('USDPHP', '2027-05')).toBe('USD/PHP May ’27')
    expect(fmtHedgePrice(455.25, 'ZC')).toBe('455.25¢')
    expect(fmtHedgePrice(296.5, 'ZM')).toBe('$296.50')
    // the FX leg carries its unit like every commodity leg (the DOA table prints the same rate the same way); nothing is appended to a missing mark
    expect(fmtHedgePrice(63.611, 'USDPHP')).toBe('63.611 ₱/$')
    expect(fmtHedgePrice(null, 'USDPHP')).toBe('—')
    expect(fmtHedgePrice(null, 'ZW')).toBe('—')
    expect(hedgeSizeText({ root: 'ZC', lots: 150, tonnes: 19050.86, notionalUsd: null })).toBe('150 lots · 19.1 kt')
    expect(hedgeSizeText({ root: 'USDPHP', lots: 1, tonnes: null, notionalUsd: 10_000_000 })).toBe('notional $10M')
    expect(filterApprovals(book.approvals, 'open').map((r) => r.id)).toEqual([1, 3, 4, 6])
    expect(filterApprovals(book.approvals, 'closed').map((r) => r.id)).toEqual([2, 5, 7])
    expect(filterApprovals(book.approvals, 'all')).toHaveLength(7)
    // the server headline wins; a decision a chain persona may not approve surfaces the refused approval; off the chain, or otherwise, nothing
    // a terminal state: the chain has ended for every persona, whatever headline the row carries (the server's is its
    // invalid_transition sentence for the approval), on the ladder's chain or off it
    for (const state of ['executed', 'rejected', 'withdrawn', 'superseded'] as const) {
      const served = servedTerminal(book.approvals[0], state)
      expect(actionNote(served, true)).toBe(`No further action: ${state}`)
      expect(actionNote(served, false)).toBe(`No further action: ${state}`)
    }
    expect(actionNote({ state: 'executed', allowedActions: [], blockedReason: null }, true)).toBe('No further action: executed')
    // a state still open keeps the server's headline when the persona can do nothing
    expect(actionNote({ state: 'escalated', allowedActions: [], blockedReason: 'Escalated — requires CFO' }, true)).toBe('Escalated — requires CFO')
    expect(actionNote({ state: 'submitted', allowedActions: ['reject', 'escalate'], blockedReason: null, blocked: { approve: 'Exceeds the limit — requires CFO' } }, true)).toBe('Exceeds the limit — requires CFO')
    expect(actionNote({ state: 'submitted', allowedActions: ['withdraw'], blockedReason: null, blocked: { approve: 'Desk (buyer) cannot approve physical purchases' } }, false)).toBeNull()
    expect(actionNote({ state: 'submitted', allowedActions: ['withdraw'], blockedReason: null }, true)).toBeNull()
    expect(actionNote({ state: 'approved', allowedActions: ['execute'], blockedReason: null, blocked: { approve: 'Approve is not available from approved' } }, true)).toBeNull()
    const chains = book.policy.policy.doa.chains
    expect(canEverApprove(chains, 'physical', 'head_procurement')).toBe(true)
    expect(canEverApprove(chains, 'physical', 'desk')).toBe(false)
    expect(canEverApprove(chains, 'physical', 'treasury')).toBe(false)
    expect(canEverApprove(chains, 'derivative', 'treasury')).toBe(true)
    expect(canEverApprove(chains, 'derivative', 'head_procurement')).toBe(false)
    expect(chainChip(null)).toEqual({ tone: 'neutral', text: 'Not verified' })
    expect(chainChip({ ok: true, rows: 7, brokenAt: null, head: 'abcdef123456' })).toEqual({ tone: 'strong', text: 'Chain verified · head …123456' })
    expect(chainChip({ ok: false, rows: 7, brokenAt: 4, head: null })).toEqual({ tone: 'avoid', text: 'Chain broken at #4' })
    expect(ladderStatusLine([{ status: 'below_min' }, { status: 'capped' }, { status: 'in_band' }])).toBe('1 month below min · 0 above max · 1 capped at P10')
  })

  it('mirrors the server share window for the origin concentration and ties the split waterfall at peso precision', () => {
    const origins = originShares(book.contracts, book.asOf)
    expect(origins[0].origin).toBe('US')
    expect(origins[0].share).toBeCloseTo(253_000 / 560_800, 6)
    const c = concentration(book.suppliers, origins, 0.6)
    expect(c.topSupplier).toEqual({ name: 'Gulf Grain Trading (US)', share: 0.41 })
    expect(c.originBreach).toBe(false)
    expect(concentration(book.suppliers, origins, 0.4).originBreach).toBe(true)
    expect(originShares([], book.asOf)).toEqual([])
    const legs = varianceLegs(book.mtm[0])
    expect(legs.map((l) => l.key)).toEqual(['price', 'basis', 'freight', 'fx', 'volume'])
    expect(legs.every((l) => l.modeled)).toBe(true)
    // the fixture's split is rounded to 12 significant digits: the legs miss the stored variance by a thousandth of a peso, so the drawn total is their own sum
    const legSum = legs.reduce((s, l) => s + l.phpT, 0)
    expect(Math.abs(legSum - book.mtm[0].physicalVariancePhp)).toBeLessThan(1)
    expect(splitTotal(book.mtm[0])).toBe(legSum)
    expect(splitTotal({ physicalVariancePhp: 100, varianceSplit: { price: 10, basis: 0, freight: 0, fx: 0, volume: 0 } })).toBe(100)
    expect(splitTotal({ physicalVariancePhp: 100, varianceSplit: null })).toBe(100)
    expect(limitText(0, 0)).toBe('No authority')
    expect(limitText(null, null)).toBe('Unlimited (policy-bound)')
    expect(limitText(320_000_000, 5_027_494)).toBe('₱320M (≈ $5M)')
    expect(limitText(320_000_000, null)).toBe('₱320M')
    expect(limitText(1_600_000_000, 25_137_470)).toBe('₱1.6B (≈ $25.1M)')
    const rules = book.policy.policy.hardRules
    expect(ruleText(rules, RULES[0])).toBe('10 business days')
    expect(ruleText(rules, RULES[1])).toBe('P30')
    expect(ruleText(rules, RULES[4])).toBe('60%')
    expect(basisDates(['2025-12', '2026-01-15'])).toEqual(['2025-12-01', '2026-01-15'])
  })

  it('reads the server notes, names the unmarked lines, flags a ladder modeled from its months and scopes the seed state per tab', () => {
    expect(provenanceNotes(undefined)).toEqual([])
    expect(provenanceNotes('')).toEqual([])
    expect(provenanceNotes('A · B ·  · C · B')).toEqual(['A', 'B', 'C'])
    // every ladder line without an MTM row, with the server's own sentence when it wrote one
    expect(unmarkedLines(book)).toEqual([{ line: 'molasses', reason: 'see the server notes at the top of the page' }])
    const withNote = { ...book, provenance: { ...book.provenance, note: `${book.provenance.note} · ${MOLASSES} MTM not served: no budget row for 2026-11` } }
    expect(unmarkedLines(withNote)).toEqual([{ line: 'molasses', reason: 'no budget row for 2026-11' }])
    // a short name is not the server's format, so it is not mistaken for the sentence
    expect(unmarkedLines({ ...book, provenance: { ...book.provenance, note: 'Molasses MTM not served: x' } })).toEqual([{ line: 'molasses', reason: 'see the server notes at the top of the page' }])
    const noRequirement = { ...book, ladders: book.ladders.map((l) => (l.commodity === 'molasses' ? { ...l, cells: l.cells.map((c) => ({ ...c, r50: 0 })) } : l)) }
    expect(unmarkedLines(noRequirement)).toEqual([{ line: 'molasses', reason: 'no requirement to mark' }])
    expect(unmarkedLines({ ...book, ladders: [] })).toEqual([])
    expect(markedTotalLabel(1)).toBe('Total of the 1 marked line')
    expect(markedTotalLabel(6)).toBe('Total of the 6 marked lines')
    // a null source counts as modeled, like figureStateOfSource reads it
    expect(ladderModeled([{ sourceUsed: 'plan' }, { sourceUsed: 'actual' }])).toBe(false)
    expect(ladderModeled([{ sourceUsed: 'plan' }, { sourceUsed: 'modeled' }])).toBe(true)
    expect(ladderModeled([{ sourceUsed: null }])).toBe(true)
    expect(ladderModeled([])).toBe(false)
    // the seed state: the registers for Positions and Approvals, the ladders too for Coverage, never for Audit & policy
    const bare = { contracts: [], hedges: [], approvals: [], ladders: book.ladders }
    expect(showsSeedState(bare, 'positions')).toBe(true)
    expect(showsSeedState(bare, 'approvals')).toBe(true)
    expect(showsSeedState(bare, 'coverage')).toBe(false)
    expect(showsSeedState({ ...bare, ladders: [] }, 'coverage')).toBe(true)
    expect(showsSeedState({ ...bare, ladders: [] }, 'governance')).toBe(false)
    expect(showsSeedState({ ...bare, approvals: book.approvals }, 'positions')).toBe(false)
  })
})
