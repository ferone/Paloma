// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ModuleId } from '@shared/modules'
import type { ProcOverview, ProcOverviewLine } from '@shared/procurement-views'
import fixture from '../procurement/__fixtures__/smc-demo.json'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ enabled: modules.enabled, assets: [], isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const get = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) } }))

import { ProcurementSlot } from './ProcurementSlot'
import { alertBreakdown, alertCounts, breachText, ppvReading, slotGroups, slotNote, slotSummary } from './procurement-slot'
import { AssistantCtx, createRegistry, resolveContext, type ContextRegistry } from '../assistant/context'
import { DEMO_NOTE, policyChip } from '../procurement/pages/overview-helpers'

const overview = fixture['/views/overview'] as unknown as ProcOverview
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i

/** The BFF's answer for a database without requirement rows (server/procurement/views.ts, `!seeded`). */
const UNSEEDED: ProcOverview = {
  ...overview,
  rows: [],
  totals: { requirementT: 0, spendPhp: null, ppvYtdPhp: null, cfar95Php: null, earningsAtRiskPhp: null },
  alerts: [],
  demo: { db: 'data/gold.db', seeded: false },
  provenance: { source: 'proc_requirements', asOf: null, modeled: false, note: 'No procurement requirements loaded: run DB_PATH=data/demo.db npm run proc:seed-demo · No strategy run yet: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy' },
}

/** The fixture with one line patched (a CFO override flips milling wheat to a client figure). */
function withLine(line: ProcOverviewLine['line'], patch: Partial<ProcOverviewLine>): ProcOverview {
  return { ...overview, rows: overview.rows.map((r) => ({ ...r, lines: r.lines.map((l) => (l.line === line ? { ...l, ...patch } : l)) })) }
}

function mount(registry?: ContextRegistry) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ProcurementSlot />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return render(registry ? <AssistantCtx.Provider value={{ isOpen: false, open: () => {}, close: () => {}, toggle: () => {}, registry }}>{tree}</AssistantCtx.Provider> : tree)
}

/** The row groups of the slot table: one <tbody> per asset, after the <thead>. */
const groupsOf = (table: HTMLElement) => within(table).getAllByRole('rowgroup').slice(1)
const rowOf = (scope: HTMLElement, label: string) => within(scope).getByText(label).closest('tr') as HTMLElement

describe('procurement-slot (PURE)', () => {
  it('serves every figure per line and never blends an asset’s lines', () => {
    const groups = slotGroups(overview)
    expect(groups.map((g) => g.label)).toEqual(['Corn', 'Wheat', 'Soybean meal', 'Sugar', 'Barley'])
    expect(groups.map((g) => g.status)).toEqual(['below_min', 'in_band', 'in_band', 'in_band', 'capped'])
    const [corn, wheat, , sugar, barley] = groups
    expect(corn.lines).toHaveLength(1)
    expect(corn.lines[0]).toMatchObject({ line: 'corn', status: 'below_min', breaches: 3, state: 'modeled', note: null })
    expect(corn.lines[0].coverPct).toBeCloseTo(49.3145298312, 9)
    // wheat: the two served shares, nothing weighted between them
    expect(wheat.lines.map((l) => l.label)).toEqual(['Milling wheat', 'Feed wheat'])
    expect(wheat.lines[0].coverPct).toBeCloseTo(92.5261528003, 9)
    expect(wheat.lines[1].coverPct).toBeCloseTo(80.5825242718, 9)
    expect(wheat.lines.map((l) => l.breaches)).toEqual([0, 0])
    expect(groups.flatMap((g) => g.lines).some((l) => l.coverPct != null && Math.abs(l.coverPct - 87.84) < 0.1)).toBe(false)
    // sugar: ethanol has no model and no ladder — the served empty reason, no figure
    expect(sugar.lines.map((l) => l.label)).toEqual(['Sugar', 'Molasses', 'Ethanol'])
    expect(sugar.lines[2]).toMatchObject({ coverPct: null, status: 'no_requirement', note: expect.stringMatching(/^Bought-in alcohol/) })
    expect(barley.lines[0]).toMatchObject({ label: 'Malt', status: 'capped', breaches: 1 })
    expect(barley.lines[0].coverPct).toBeCloseTo(96.9609595756, 9)
    // a line with a ladder but no P50 in the window, and one without a ladder, say so
    const [noP50] = slotGroups(withLine('corn', { coverage: { ...overview.rows[0].lines[0].coverage!, next12mPriceProtectedPct: null } })).map((g) => g.lines[0])
    expect(noP50).toMatchObject({ coverPct: null, note: 'No P50 requirement in the next 12 months' })
    const [noLadder] = slotGroups(withLine('corn', { coverage: null })).map((g) => g.lines[0])
    expect(noLadder).toMatchObject({ coverPct: null, breaches: 0, note: 'No coverage ladder for this line' })
  })

  it('words the served breach count per line through the formatter', () => {
    expect(breachText(1)).toBe('1 month in breach')
    expect(breachText(3)).toBe('3 months in breach')
    expect(breachText(1234)).toBe('1,234 months in breach')
    // two lines breaching the same month stay two per-line counts, never a line-month sum
    const wheat = slotGroups(withLine('milling_wheat', { coverage: { ...overview.rows[1].lines[0].coverage!, breaches: 1 } }))[1]
    expect(wheat.lines.map((l) => l.breaches)).toEqual([1, 0])
  })

  it('takes the chip wording and tone from the cockpit’s policyChip', () => {
    expect(policyChip('in_band')).toEqual({ label: 'In band', tone: 'strong' })
    expect(policyChip('below_min').tone).toBe('avoid')
    expect(policyChip('capped')).toEqual({ label: 'Capped at P10', tone: 'watch' })
    expect(policyChip('no_requirement').tone).toBe('neutral')
  })

  it('reads the adverse-positive PPV with a word beside the sign, and names why a withheld figure is withheld', () => {
    expect(ppvReading(-412_000_000, null)).toEqual({ text: '−₱412M', word: 'below budget', signValue: 412_000_000, hint: null })
    expect(ppvReading(9_000_000, null)).toEqual({ text: '+₱9M', word: 'above budget', signValue: -9_000_000, hint: null })
    expect(ppvReading(0, null)).toMatchObject({ text: '₱0', word: 'on budget', signValue: -0 })
    const note = 'No strategy run yet: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy · PPV YTD withheld: Yellow corn has delivered contracts that could not be priced (see the exposure note) · Alerts are the live open set'
    expect(ppvReading(null, note)).toEqual({ text: '—', word: null, signValue: null, hint: 'PPV YTD withheld: Yellow corn has delivered contracts that could not be priced (see the exposure note)' })
    expect(ppvReading(null, undefined).hint).toBe('No purchases priced against budget yet')
    expect(ppvReading(Number.NaN, 'PPV YTD withheld: x').hint).toBe('PPV YTD withheld: x')
  })

  it('counts open alerts by severity and words only the non-zero ones through the formatter', () => {
    const counts = alertCounts(overview.alerts)
    expect(counts).toEqual({ open: 8, breach: 5, watch: 2, info: 1 })
    expect(alertBreakdown(counts)).toBe('5 breach · 2 watch · 1 info')
    expect(alertBreakdown({ open: 2, breach: 0, watch: 2, info: 0 })).toBe('2 watch')
    expect(alertBreakdown({ open: 1234, breach: 1234, watch: 0, info: 0 })).toBe('1,234 breach')
    expect(alertCounts([])).toEqual({ open: 0, breach: 0, watch: 0, info: 0 })
  })

  it('writes the reading note with the caveats, and the demo caveat only while the demo book is seeded', () => {
    const seeded = slotNote(overview)
    expect(seeded).toContain('cover = price-protected share of each line’s next-12-month P50 requirement')
    expect(seeded).toContain('policy chip = the most severe of those 12 months')
    expect(seeded).toContain('breach months span the whole coverage ladder')
    expect(seeded).toContain('alerts are the live open set')
    expect(seeded.endsWith(DEMO_NOTE)).toBe(true)
    expect(slotNote({ demo: { db: 'data/gold.db', seeded: false } })).not.toContain('Demo book')
  })

  it('summarises exactly the slot’s figures for the assistant, prefixed MODELED and DEMO PERSONA', () => {
    const s = slotSummary(overview)
    expect(s.label).toBe('Procurement (overview slot)')
    const lines = s.summary.split('\n')
    expect(lines[0]).toMatch(/^MODELED volumes/)
    expect(lines[1]).toBe('DEMO PERSONA: Desk (buyer), not authenticated.')
    expect(lines[2]).toContain('as of 2026-11-06')
    expect(lines[2]).toContain('demo book data/demo.db (DEMO rows, fictional)')
    expect(lines).toContain('- Corn: below min, cover 49.3%, 3 months in breach')
    expect(lines).toContain('- Wheat in band: Milling wheat in band, cover 92.5%; Feed wheat in band, cover 80.6%')
    expect(lines).toContain('- Sugar in band: Sugar in band, cover 39.0%; Molasses in band, cover 0.0%; Ethanol: Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes')
    expect(lines).toContain('- Barley: capped at p10, cover 97.0%, 1 month in breach')
    expect(lines).toContain('Landed vs budget YTD (group PPV, adverse-positive): −₱412M below budget.')
    expect(lines).toContain('Open alerts: 8 (5 breach · 2 watch · 1 info).')
    expect(s.summary).not.toContain('88')
    // nothing the slot does not show: no FX, regime, CFaR or landed cost per line
    expect(s.summary).not.toMatch(/BSP|ENSO|CFaR|landed \d/)
    // a client figure is named; a withheld PPV carries its reason; an unseeded database says so
    const client = slotSummary(withLine('milling_wheat', { state: 'client' })).summary
    expect(client).toContain('Milling wheat in band, cover 92.5%, CLIENT FIGURE')
    const withheld = slotSummary({ ...overview, totals: { ...overview.totals, ppvYtdPhp: null }, alerts: [], provenance: { ...overview.provenance, note: 'PPV YTD withheld: Yellow corn has delivered contracts that could not be priced' } }).summary
    expect(withheld).toContain('withheld — PPV YTD withheld: Yellow corn has delivered contracts that could not be priced.')
    expect(withheld).toContain('Open alerts: none raised by the last mark.')
    const empty = slotSummary(UNSEEDED).summary
    expect(empty.split('\n')[0]).toBe('No volumes loaded: the database holds no procurement requirement rows.')
    expect(slotSummary({ ...overview, provenance: { ...overview.provenance, modeled: false }, rows: overview.rows.map((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l, state: 'actual' as const })) })) }).summary.split('\n')[0]).toMatch(/^Volumes: client or actual figures only/)
    expect(empty).toContain('database data/gold.db not seeded')
    // N12: the AI context names the seed in the server's words, never the operator command (the screen's EmptyState keeps it)
    expect(empty).toContain('No procurement requirements loaded: seed the demo book (an operator step, demo database only) or enter plan volumes')
    expect(empty).not.toMatch(/npm run|DB_PATH=/)
  })
})

describe('ProcurementSlot', () => {
  beforeEach(() => {
    modules.enabled = ['fund', 'procurement']
    get.mockReset()
    get.mockResolvedValue({ data: overview })
  })

  it('renders one row group per commodity with the served policy chips and per-line cover, the group PPV, the alerts and the way in', async () => {
    const { container } = mount()
    const table = await screen.findByRole('table', { name: 'Cover against policy by commodity and requirement line, next 12 months' })
    expect(get).toHaveBeenCalledWith('/procurement/views/overview')
    // header + 5 assets + 2 wheat lines + 3 sugar lines
    expect(within(table).getAllByRole('row')).toHaveLength(11)
    const [corn, wheat, soymeal, sugar, barley] = groupsOf(table)
    expect(within(corn).getAllByRole('row')).toHaveLength(1)
    expect(within(corn).getByText('Below min')).toBeInTheDocument()
    expect(within(corn).getByText('3 months in breach')).toBeInTheDocument()
    expect(within(corn).getByText('49%')).toBeInTheDocument()
    // wheat: the asset heads its lines with the served asset status and no cover of its own
    const wheatRows = within(wheat).getAllByRole('row')
    expect(wheatRows).toHaveLength(3)
    expect(within(wheatRows[0]).getByText('Wheat')).toBeInTheDocument()
    expect(within(wheatRows[0]).getByText('In band')).toBeInTheDocument()
    expect(within(wheatRows[0]).queryByText(/%/)).toBeNull()
    expect(within(rowOf(wheat, 'Milling wheat')).getByText('93%')).toBeInTheDocument()
    expect(within(rowOf(wheat, 'Feed wheat')).getByText('81%')).toBeInTheDocument()
    expect(screen.queryByText('88%')).toBeNull()
    expect(within(soymeal).getByText('92%')).toBeInTheDocument()
    expect(within(rowOf(sugar, 'Molasses')).getByText('0%')).toBeInTheDocument()
    const ethanol = rowOf(sugar, 'Ethanol')
    expect(within(ethanol).getByText('—')).toBeInTheDocument()
    expect(within(ethanol).getByText('No requirement')).toBeInTheDocument()
    expect(within(ethanol).getByText(/^Bought-in alcohol/)).toBeInTheDocument()
    expect(within(barley).getByText('Capped at P10')).toBeInTheDocument()
    expect(within(barley).getByText('1 month in breach')).toBeInTheDocument()
    expect(within(barley).getByText('97%')).toBeInTheDocument()
    // the group PPV: served adverse-positive, so a negative figure reads as below budget and colours as a gain
    const ppv = screen.getByText('−₱412M')
    expect(ppv).toHaveClass('text-pos-text')
    expect(screen.getByText('below budget')).toBeInTheDocument()
    expect(screen.getByText('Landed vs budget, YTD')).toBeInTheDocument()
    expect(screen.getByText('Open alerts')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    expect(screen.getByText('5 breach · 2 watch · 1 info')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open procurement →' })).toHaveAttribute('href', '/procurement')
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('shows the view’s own provenance: the served source, the as-of date and one Modeled chip', async () => {
    mount()
    await screen.findByRole('table')
    expect(screen.getAllByText('Modeled')).toHaveLength(1)
    expect(screen.getByText('server/procurement/views.ts (DEMO seed, 2026-11-06 snapshot prices)')).toBeInTheDocument()
    expect(screen.getByText('data through 06 Nov 2026')).toBeInTheDocument()
    expect(screen.queryByText('Client figure')).toBeNull()
  })

  it('names a client figure beside the cover once an override is in force', async () => {
    get.mockResolvedValue({ data: withLine('milling_wheat', { state: 'client' }) })
    mount()
    const table = await screen.findByRole('table')
    const milling = rowOf(table, 'Milling wheat')
    expect(within(milling).getByText('Client figure')).toBeInTheDocument()
    expect(within(milling).getByText('93%')).toBeInTheDocument()
    expect(within(groupsOf(table)[0]).queryByText('Client figure')).toBeNull()
    expect(screen.getAllByText('Modeled')).toHaveLength(1)
  })

  it('keeps every caveat in visible text, never only in a tooltip', async () => {
    mount()
    await screen.findByRole('table')
    expect(screen.getByText('Demo book')).not.toHaveAttribute('title')
    for (const chip of screen.getAllByText(/^(Below min|In band|Capped at P10|No requirement)$/)) expect(chip).not.toHaveAttribute('title')
    const note = screen.getByText(/policy chip = the most severe of those 12 months/)
    expect(note).toHaveTextContent('breach months span the whole coverage ladder')
    expect(note).toHaveTextContent('Demo book · fictional, never a statement about the client’s positions')
  })

  it('publishes exactly its figures to the assistant on the layout layer, so the landing page keeps its label', async () => {
    const registry = createRegistry()
    registry.set('page', { label: 'Overview', summary: 'fund figures' }, 'page')
    mount(registry)
    await screen.findByRole('table')
    const entries = registry.getSnapshot()
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ layer: 'layout', label: 'Procurement (overview slot)' })
    expect(entries[0].summary).toContain('- Corn: below min, cover 49.3%, 3 months in breach')
    const ctx = resolveContext(entries, { label: 'fallback', summary: '' })
    expect(ctx.label).toBe('Overview')
    expect(ctx.summary.startsWith('[Procurement (overview slot)]\nMODELED volumes')).toBe(true)
    expect(ctx.summary.endsWith('[Overview]\nfund figures')).toBe(true)
  })

  it('withholds the PPV with the server’s reason and says when no alert is open', async () => {
    const note = `${overview.provenance.note} · PPV YTD withheld: Yellow corn has delivered contracts that could not be priced (see the exposure note)`
    get.mockResolvedValue({ data: { ...overview, totals: { ...overview.totals, ppvYtdPhp: null }, alerts: [], provenance: { ...overview.provenance, note } } })
    mount()
    const table = await screen.findByRole('table')
    // the PPV stat (the ethanol line carries the table's other em dash)
    expect(screen.getAllByText('—')).toHaveLength(2)
    expect(within(table).getAllByText('—')).toHaveLength(1)
    expect(screen.getByText(/^PPV YTD withheld: Yellow corn has delivered contracts/)).toBeInTheDocument()
    expect(screen.queryByText('below budget')).toBeNull()
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByText('None raised by the last mark')).toBeInTheDocument()
  })

  it('is hidden and never fetches while the procurement module is off', () => {
    modules.enabled = ['fund']
    const { container } = mount()
    expect(container.innerHTML).toBe('')
    expect(get).not.toHaveBeenCalled()
  })

  it('names the seed command on the BFF’s unseeded answer, with its provenance and no date, source or caveat of its own', async () => {
    get.mockResolvedValue({ data: UNSEEDED })
    mount()
    expect(await screen.findByText('No procurement requirements loaded')).toBeInTheDocument()
    expect(screen.getByText('DB_PATH=data/demo.db npm run proc:seed-demo')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Demo book')).toBeNull()
    expect(screen.getByRole('link', { name: 'Open procurement →' })).toBeInTheDocument()
    expect(screen.getByText('proc_requirements')).toBeInTheDocument()
    expect(screen.getByText('no data yet')).toBeInTheDocument()
    expect(screen.queryByText(/data through/)).toBeNull()
    expect(screen.queryByText('Modeled')).toBeNull()
    expect(screen.queryByText(/cover = /)).toBeNull()
    expect(screen.queryByText(/never a statement/)).toBeNull()
  })

  it('renders the switched-off state on a 403 module_disabled, the module’s wording on a coded refusal, and a retryable note otherwise', async () => {
    get.mockRejectedValue({ response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off' } } })
    const first = mount()
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings → Modules' })).toBeInTheDocument()
    first.unmount()
    // a stale persona in sessionStorage: the server's 400 invalid_persona body, worded by procErrorMessage
    get.mockRejectedValue({ message: 'Request failed with status code 400', response: { status: 400, data: { error: 'invalid_persona', allowed: ['desk', 'cfo'] } } })
    const second = mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown persona; allowed: desk, cfo')
    expect(screen.queryByText(/Request failed with status code 400/)).toBeNull()
    second.unmount()
    get.mockRejectedValue(new Error('Network Error'))
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
