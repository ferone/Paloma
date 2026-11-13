// @vitest-environment jsdom
// The Requirements page against the demo fixture served by a mocked api: the Plan matrix (month
// headers by the window served, the unit switch, client-figure chips, the band read-out in a
// status region that empties on blur, a cell opening the derivation drawer, sums without an
// anchor), the national-share panel (window-scoped chips, the client-figure action on the first
// modeled month or disabled with its reason) and the override log; the Drivers tab (priors, driver
// charts with the server's note under them, coefficients with "Ask SMC" opening coef:<id>, the
// track-record sentence); and the honest states (no rows, partial rows, module off, not
// configured, no driver series loaded, a commodity without a free series, a driver not fetched).
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Persona } from '@shared/procurement'
import { driverIdsFor, driverNotes } from '@shared/procurement/drivers'
import type { RequirementCell, RequirementsView } from '@shared/procurement-views'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationDrawer } from '../components/DerivationDrawer'
import { DerivationProvider } from '../components/derivation-context'
import RequirementsPage from './RequirementsPage'
import { centralNote, driverNotesOf, driverThrough, driversEmpty, entryTarget, entryWording, footerNote, heatTint, lineMonthStates, lineState, matrixRows, monthTotals, priorProfile, rowState, shareOutside, sumNote } from './requirements-helpers'

// The page's builder is stubbed (it is tested on its own); the rest of the module stays real, so the derivation drawer
// publishes what it shows (derivationSummary) beside the page.
vi.mock('../../assistant/summaries-procurement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../assistant/summaries-procurement')>()),
  requirementsSummary: (v: RequirementsView, tab = 'plan') => ({ label: `Requirements · ${v.asset}`, summary: `MODELED stub · ${v.cells.length} cells · tab ${tab}` }),
}))

const get = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const base = fixture['/views/requirements?asset=corn'] as unknown as RequirementsView
let view: unknown = base

/** The live BFF's anchor shape, req:<line>:<bu>:<month> (the fixture carries one derived 12-month id on every cell). */
const liveAnchor = (c: RequirementCell): RequirementCell => ({ ...c, derivationId: c.derivationId ? `req:${c.line}:${c.bu}:${c.month}` : null })
/** The cell as a plan row: a client figure without a derivation. */
const planned = (c: RequirementCell): RequirementCell => ({ ...c, source: 'plan', state: 'client', derivationId: null })
const yearLater = (month: string): string => `${Number(month.slice(0, 4)) + 1}-${month.slice(5)}`

/** The fixture is keyed by API path (query string included for the asset views); the requirements view is swappable per test; a live-shaped req: anchor is served as the fixture's derivation under that id. */
function serveFixture() {
  get.mockImplementation(async (path: string) => {
    if (path === '/procurement/views/requirements') return { data: view }
    if (path.startsWith('/procurement/derivations/req%3A')) {
      const id = decodeURIComponent(path.slice('/procurement/derivations/'.length))
      return { data: { ...fixture['/derivations/req_corn_12m'], id, label: `Yellow corn · B-MEG · ${id.slice(-7)}`, value: 70875 } }
    }
    const key = path.replace(/^\/procurement/, '')
    if (key in fixture) return { data: (fixture as Record<string, unknown>)[key] }
    throw new Error(`No fixture for ${path}`)
  })
}

function renderPage(tab: 'plan' | 'drivers', persona: Persona = 'desk') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const registry = createRegistry()
  render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantCtx.Provider value={{ isOpen: false, open() {}, close() {}, toggle() {}, registry }}>
          <MemoryRouter>
            <DerivationProvider>
              <RequirementsPage tab={tab} />
              <DerivationDrawer persona={persona} />
            </DerivationProvider>
          </MemoryRouter>
        </AssistantCtx.Provider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return registry
}

const moduleOff = () => Object.assign(new Error('Request failed with status code 403'), { response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' } } })
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i
// no copy on the Drivers tab names a build stage
const STAGE = /\bStage \d/
const sharePanel = async () => (await screen.findByRole('heading', { name: 'National share sanity' })).closest('section')!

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
  view = base
  get.mockReset()
  serveFixture()
})
afterEach(cleanup)

describe('requirements helpers (PURE)', () => {
  it('builds one row per business unit and line over the window with the weakest-source state, the months present, the sum note and the month totals', () => {
    const months = base.months.slice(0, 12)
    const rows = matrixRows(base, months)
    expect(rows.map((r) => r.label)).toEqual(['B-MEG · Corn', 'Magnolia · Corn'])
    expect(rows[0].cells).toHaveLength(12)
    expect(rows[0].state).toBe('modeled')
    expect(rows[0].monthsPresent).toBe(12)
    // eleven modeled months and July's plan row: the total names them and the way in, not an anchor
    expect(rows[0].note).toBe('Σ of 12 months, 11 modeled — open a month for its derivation')
    expect(rows[0]).not.toHaveProperty('derivationId')
    expect(rows[0].total.p50).toBeCloseTo(base.cells.filter((c) => c.bu === 'bmeg').reduce((s, c) => s + c.p50, 0))
    expect(monthTotals(rows, months)[0]).toEqual({ p50: 70875 + 23625, state: 'modeled' })
    expect(monthTotals(rows, months)[7]).toEqual({ p50: 67500 + 22500, state: 'client' })
    expect(rowState(['client', 'actual'])).toBe('client')
    expect(rowState(['actual', 'actual'])).toBe('actual')
    expect(rowState(['client', 'modeled'])).toBe('modeled')
    expect(rowState([])).toBe('modeled')
    expect(lineState(base.cells, 'corn')).toBe('modeled')
    // scoped to a window: July alone is the client's plan
    expect(lineState(base.cells, 'corn', ['2027-07'])).toBe('client')
    expect(lineMonthStates(base.cells, 'corn', months)).toHaveLength(12)
    expect(lineMonthStates(base.cells, 'corn', ['2027-07', '2030-01'])).toEqual(['client'])
    expect(matrixRows({ lines: ['corn'], cells: [] }, months)).toEqual([])
  })

  it('names a partial sum, a full sum by its modeled months, the central and the footer by their window state', () => {
    expect(sumNote(['modeled', 'modeled'], 12)).toBe('Σ of 2 of 12 months — extend the requirement horizon or enter plan volumes')
    expect(sumNote(Array<'modeled'>(12).fill('modeled'), 12)).toBe('Σ of 12 months, all modeled — open a month for its derivation')
    expect(sumNote([...Array<'client'>(10).fill('client'), 'modeled', 'modeled'], 12)).toBe('Σ of 12 months, 2 modeled — open a month for its derivation')
    expect(sumNote(Array<'client'>(12).fill('client'), 12)).toBe('Σ of 12 months of client figures')
    expect(sumNote(Array<'actual'>(12).fill('actual'), 12)).toBe('Σ of 12 months of actuals')
    expect(centralNote('modeled', 12)).toBe('Modeled over the 12-month window — open a month in the matrix for its derivation')
    expect(centralNote('client', 12)).toBe('Client figures over the 12-month window')
    expect(centralNote('actual', 12)).toBe('Actuals over the 12-month window')
    expect(footerNote('modeled')).toBe('Sum of the rows above, modeled wherever a row is — open a month for its derivation')
    expect(footerNote('client')).toBe('Sum of the rows above, all client figures')
    // a partial row in a full window
    const months = base.months.slice(0, 12)
    const rows = matrixRows({ lines: ['corn'], cells: base.cells.filter((c) => c.bu === 'bmeg' || months.indexOf(c.month) < 6) }, months)
    expect(rows[1].monthsPresent).toBe(6)
    expect(rows[1].note).toBe('Σ of 6 of 12 months — extend the requirement horizon or enter plan volumes')
    expect(rows[1].cells.filter((c) => c == null)).toHaveLength(6)
  })

  it('targets the first modeled cell the server can override, month order first, and words the action for it or says why it is disabled', () => {
    const months = base.months.slice(0, 12)
    // the fixture's anchors are one derived 12-month figure: nothing to enter directly
    expect(entryTarget(matrixRows(base, months), months)).toEqual({ kind: 'derived', anchorId: 'req_corn_12m' })
    expect(entryWording({ kind: 'derived', anchorId: 'req_corn_12m' })).toEqual({ label: 'Enter a client figure', reason: 'The modeled months in view are derived figures (req_corn_12m) that take no client figure directly — open a month and override one of its inputs instead.' })
    // live-shaped anchors: the first modeled month of the first unit
    const live = base.cells.map(liveAnchor)
    const t = entryTarget(matrixRows({ lines: base.lines, cells: live }, months), months)
    expect(t.kind).toBe('cell')
    expect(t.kind === 'cell' && t.derivationId).toBe('req:corn:bmeg:2026-12')
    expect(entryWording(t)).toEqual({ label: 'Enter a client figure for Dec ’26 · B-MEG · Corn', reason: null })
    // month order beats row order (the server's first modeled anchor): with B-MEG's December planned, Magnolia's December comes before B-MEG's January
    const decPlanned = live.map((c) => (c.bu === 'bmeg' && c.month === '2026-12' ? planned(c) : c))
    const t2 = entryTarget(matrixRows({ lines: base.lines, cells: decPlanned }, months), months)
    expect(t2.kind === 'cell' && t2.derivationId).toBe('req:corn:magnolia:2026-12')
    // a window without a modeled month
    expect(entryTarget(matrixRows({ lines: base.lines, cells: base.cells.map(planned) }, months), months)).toEqual({ kind: 'none' })
    expect(entryWording({ kind: 'none' })).toEqual({ label: 'Enter a client figure', reason: 'No modeled month in view — every figure is already a client figure or an actual, or no requirement rows are stored.' })
    expect(entryTarget([], months)).toEqual({ kind: 'none' })
  })

  it('tints with the ink only, caps the tint, questions a share outside 10–25% and shapes the prior profiles', () => {
    expect(heatTint(100, 100)).toBe('color-mix(in oklch, var(--surface-2), var(--foreground) 26%)')
    expect(heatTint(50, 100)).toBe('color-mix(in oklch, var(--surface-2), var(--foreground) 13%)')
    expect(heatTint(0, 100)).toBeUndefined()
    expect(heatTint(100, 0)).toBeUndefined()
    expect(heatTint(null, 100)).toBeUndefined()
    expect(shareOutside(11.49)).toBe(false)
    expect(shareOutside(8)).toBe(true)
    expect(shareOutside(30)).toBe(true)
    expect(priorProfile({ quarters: [0.9, 1, 1.1, 1], halves: null, months: null })).toEqual({ heads: ['Q1', 'Q2', 'Q3', 'Q4'], values: [0.9, 1, 1.1, 1] })
    expect(priorProfile({ quarters: null, halves: [0.44, 0.56], months: null })?.heads).toEqual(['H1', 'H2'])
    expect(priorProfile({ quarters: null, halves: null, months: base.priors[0].months })?.heads).toHaveLength(12)
    expect(priorProfile({ quarters: null, halves: null, months: null })).toBeNull()
  })

  it('words the Drivers empty state by whether any series is mapped, reads the notes off the view and dates a driver on its own observations', () => {
    // series are mapped but none can be shown: "yet", no data yet, and the job that loads them
    expect(driversEmpty(['corn'], 'Corn')).toEqual({ title: 'No driver series to show yet', provenance: { source: 'Stored catalog series', asOf: null, note: 'refreshed by procurement.data.refresh' } })
    expect(driversEmpty(['milling_wheat', 'feed_wheat'], 'Wheat').title).toBe('No driver series to show yet')
    // nothing is mapped: no "yet", no "no data yet" (asOf absent), no job — no refresh can fill it
    const barley = driversEmpty(['malt'], 'Barley')
    expect(barley).toEqual({ title: 'No free driver series for Barley', provenance: { source: 'Stored catalog series', note: "no series is mapped to this commodity's lines" } })
    expect(barley.provenance).not.toHaveProperty('asOf')
    // the sentences served decide the wording when series are mapped. Nothing stored (not loaded, or a refresh that ran and stored nothing): "yet" and "no data yet"
    const nothingStored = { title: 'No driver series to show yet', provenance: { source: 'Stored catalog series', asOf: null, note: 'refreshed by procurement.data.refresh' } }
    expect(driversEmpty(['corn'], 'Corn', driverNotes(['corn'], []))).toEqual(nothingStored)
    const sraRan = driverNotes(['molasses'], [], undefined, [{ ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-10', summary: 'sra: not loaded' }])
    expect(sraRan).toEqual(['Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: sra: not loaded)'])
    expect(driversEmpty(['molasses'], 'Sugar', sraRan)).toEqual(nothingStored)
    expect(driversEmpty(['corn'], 'Corn', [])).toEqual(nothingStored) // an older payload: no sentence at all
    // every mapped series is stored, only after the as-of: no "yet", and no "no data yet" beside "later points are stored"
    const later = driversEmpty(['corn'], 'Corn', driverNotes(['corn'], [], { ids: driverIdsFor(['corn']), asOf: '1949-12-31' }))
    expect(later).toEqual({ title: 'No driver series on or before the as-of', provenance: { source: 'Stored catalog series', note: 'refreshed by procurement.data.refresh' } })
    expect(later.provenance).not.toHaveProperty('asOf')
    // some stored later, some not loaded: still waiting for a load ("yet"), but the store is not empty
    const mixed = driversEmpty(['corn'], 'Corn', driverNotes(['corn'], [], { ids: ['ENSO_ONI'], asOf: '1949-12-31' }))
    expect(mixed).toEqual({ title: 'No driver series to show yet', provenance: { source: 'Stored catalog series', note: 'refreshed by procurement.data.refresh' } })
    // a line without a free series beside it changes nothing: wheat's milling line has its reason, feed wheat's series are stored later
    expect(driversEmpty(['milling_wheat', 'feed_wheat'], 'Wheat', driverNotes(['milling_wheat', 'feed_wheat'], [], { ids: driverIdsFor(['feed_wheat']), asOf: '1949-12-31' })).title).toBe('No driver series on or before the as-of')
    // nothing mapped wins over any sentence
    expect(driversEmpty(['malt'], 'Barley', ['No stored point on or before 1949-12-31 (later points are stored): x'])).toEqual(barley)
    expect(driverNotesOf(base)).toEqual(base.driverNotes)
    expect(base.driverNotes).toEqual(driverNotes(base.lines, base.drivers.map((d) => d.id))) // the fixture's sentence is the shared builder's
    // an older payload without the field, or junk in it, is no notes — never a crash
    expect(driverNotesOf({} as RequirementsView)).toEqual([])
    expect(driverNotesOf({ driverNotes: ['kept', '', '  ', 7] } as unknown as RequirementsView)).toEqual(['kept'])
    const swine = base.drivers[0]
    expect(driverThrough(swine)).toBe('2026-07-01')
    expect(driverThrough({ points: swine.points, source: { ...swine.source, date: null } })).toBe('2026-07-01')
    expect(driverThrough({ points: [], source: { ...swine.source, date: null } })).toBeNull()
  })
})

describe('RequirementsPage · Plan', () => {
  it('renders the matrix for the commodity in focus with twelve month headers, the unit switch, client-figure chips, anchorless sums and the band read-out', async () => {
    const registry = renderPage('plan')
    expect(await screen.findByRole('heading', { name: 'Twelve-month requirement by business unit' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/requirements', { params: { asset: 'corn' } })
    const table = screen.getByRole('table', { name: /Monthly P50 requirement/ })
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Unit · line', 'Dec ’26', 'Jan ’27', 'Feb ’27', 'Mar ’27', 'Apr ’27', 'May ’27', 'Jun ’27', 'Jul ’27', 'Aug ’27', 'Sep ’27', 'Oct ’27', 'Nov ’27', '12 months'])
    expect(within(table).getByRole('rowheader', { name: 'B-MEG · Corn' })).toHaveAttribute('title', 'B-MEG Feeds · Yellow corn')
    expect(within(table).getByRole('rowheader', { name: 'Magnolia · Corn' })).toBeInTheDocument()
    // kt by default; the band travels in the accessible name
    const dec = within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt · P50 70\.9 kt · P90 74\.4 kt$/ })
    expect(dec).toHaveAttribute('aria-haspopup', 'dialog')
    expect(dec).toHaveAttribute('title', 'P10 67.3 kt · P50 70.9 kt · P90 74.4 kt')
    // the two July plan rows are client figures without a derivation: focusable notes named by figure and band, with the chip
    const notes = within(table).getAllByRole('note')
    expect(notes).toHaveLength(2)
    expect(notes[0]).toHaveAccessibleName('67.5 kt, P10 16.9 kt · P50 67.5 kt · P90 77.3 kt')
    expect(notes[0]).toHaveAttribute('tabindex', '0')
    expect(within(table).getAllByText('Client figure')).toHaveLength(2)
    // the twelve-month total is a sum: its chip, no button (a month's anchor is one unit and one month), the way in as title and sr text
    const bmeg = within(table).getByRole('rowheader', { name: 'B-MEG · Corn' }).closest('tr')!
    expect(within(bmeg).queryByRole('button', { name: /810\.0 kt/ })).toBeNull()
    expect(within(bmeg).getByText('810.0 kt').closest('[title]')).toHaveAttribute('title', 'Σ of 12 months, 11 modeled — open a month for its derivation')
    expect(within(bmeg).getByText(', Σ of 12 months, 11 modeled — open a month for its derivation')).toHaveClass('sr-only')
    expect(within(bmeg).getAllByText('Modeled')).toHaveLength(1)
    // the footer sums every unit, names the state of each sum and chips the grand total
    const footer = within(table).getByRole('rowheader', { name: 'All units' }).closest('tr')!
    const first = within(footer).getAllByRole('cell')[0]
    expect(first).toHaveTextContent('94.5 kt')
    expect(first).toHaveAttribute('title', 'Modeled sum of the rows above')
    expect(within(footer).getAllByRole('cell')[7]).toHaveAttribute('title', 'Client figure sum of the rows above')
    expect(within(footer).getByText('1,080.0 kt').closest('[title]')).toHaveAttribute('title', 'Sum of the rows above, modeled wherever a row is — open a month for its derivation')
    expect(within(footer).getAllByText('Modeled')).toHaveLength(1)
    // hover and focus read the band out in the status region, which holds nothing else; the hint is static text beside it
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('')
    fireEvent.focus(dec)
    expect(status).toHaveTextContent('Dec ’26 · B-MEG · Corn: P10 67.3 kt · P50 70.9 kt · P90 74.4 kt')
    fireEvent.blur(dec)
    expect(status.textContent).toBe('')
    fireEvent.focus(notes[0])
    expect(status).toHaveTextContent('Jul ’27 · B-MEG · Corn: P10 16.9 kt · P50 67.5 kt · P90 77.3 kt')
    fireEvent.mouseLeave(notes[0])
    expect(status.textContent).toBe('')
    const hint = screen.getByText(/Hover or focus a cell for its P10–P90 band/)
    expect(hint).not.toHaveAttribute('role')
    expect(hint).not.toHaveAttribute('aria-live')
    // the unit switch reformats every cell
    fireEvent.click(within(screen.getByRole('group', { name: 'Matrix unit' })).getByRole('button', { name: 'Tonnes' }))
    expect(within(table).getByRole('button', { name: /^70,875 t, P10 67,331 t · P50 70,875 t · P90 74,419 t$/ })).toBeInTheDocument()
    expect(within(footer).getAllByRole('cell')[0]).toHaveTextContent('94,500 t')
    // provenance is the server's; no hex colour anywhere (the tint is a color-mix of tokens, asserted on the PURE helper)
    expect(screen.getByText(/proc_requirements \(modeled\)/)).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(HEX)
    // the page published its summary through the sibling builder
    await waitFor(() => expect(registry.getSnapshot().map((e) => e.label)).toEqual(['Requirements · corn']))
    expect(registry.getSnapshot()[0].summary).toContain('MODELED stub · 24 cells')
  })

  it('opens the derivation drawer from a cell, explains the desk cannot override, and keeps the client-figure action disabled while the anchors are derived figures', async () => {
    renderPage('plan')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    // Dec ’26 (Sep ’27 shares its P50 at the same seasonal index, but not its band)
    fireEvent.click(within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt · P50 70\.9 kt · P90 74\.4 kt$/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Yellow corn, 12-month requirement (all feed entities)')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/derivations/req_corn_12m')
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // the national-share panel: the central is a sum with its chip and the way in, never a button
    const share = await sharePanel()
    expect(within(share).getByText('11.5%')).toBeInTheDocument()
    expect(within(share).queryByText('Check scale')).toBeNull()
    expect(within(share).queryByRole('button', { name: /1,080\.0 kt/ })).toBeNull()
    expect(within(share).getByText('1,080.0 kt').closest('[title]')).toHaveAttribute('title', 'Modeled over the 12-month window — open a month in the matrix for its derivation')
    expect(within(share).getByText('Modeled', { selector: '[title] span' })).toBeInTheDocument()
    expect(within(share).getByText('760.0 kt – 1,490.0 kt')).toHaveAttribute('title', 'Feed 2.1–3.3 Mt × corn share 36–45 %')
    expect(within(share).getByRole('link', { name: 'USDA FAS PSD Online, corn, Philippines, 2025/26' })).toHaveAttribute('href', 'https://apps.fas.usda.gov/psdonline/')
    expect(within(share).getByText('Only the CFO or the Head of Procurement may override a modeled figure')).toBeInTheDocument()
    // the fixture's anchors are one derived figure the server cannot override: the action says so instead of opening a drawer that refuses entry
    expect(within(share).getByRole('button', { name: 'Enter a client figure' })).toBeDisabled()
    expect(within(share).getByText('The modeled months in view are derived figures (req_corn_12m) that take no client figure directly — open a month and override one of its inputs instead.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('publishes the tab on screen (A5) and, while it is open, the derivation drawer beside the page (A11)', async () => {
    const registry = renderPage('plan')
    const page = () => registry.getSnapshot().filter((e) => e.layer === 'page')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    await waitFor(() => expect(page().map((e) => e.summary)).toEqual(['MODELED stub · 24 cells · tab plan']))
    fireEvent.click(within(table).getByRole('button', { name: /^70\.9 kt, P10 67\.3 kt · P50 70\.9 kt · P90 74\.4 kt$/ }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Yellow corn, 12-month requirement (all feed entities)')
    // the drawer's entry comes after the page's, so its label is the one the assistant shows
    await waitFor(() => expect(page().map((e) => e.label)).toEqual(['Requirements · corn', 'Derivation open — Yellow corn, 12-month requirement (all feed entities)']))
    const drawer = page()[1].summary
    expect(drawer).toContain('Derivation drawer open over the page — the figure the user opened (the label above): ')
    expect(drawer).toContain('Formula: ')
    expect(drawer).toContain('Inputs (value, tier): ')
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }))
    await waitFor(() => expect(page().map((e) => e.label)).toEqual(['Requirements · corn']))
    cleanup()
    const drivers = renderPage('drivers')
    await waitFor(() => expect(drivers.getSnapshot().filter((e) => e.layer === 'page').map((e) => e.summary)).toEqual(['MODELED stub · 24 cells · tab drivers']))
  })

  it('with live-shaped anchors the action opens the first modeled month of the first unit, worded for it, and the drawer shows that month with its form', async () => {
    view = { ...base, cells: base.cells.map(liveAnchor) }
    renderPage('plan')
    const share = await sharePanel()
    const cta = within(share).getByRole('button', { name: 'Enter a client figure for Dec ’26 · B-MEG · Corn' })
    expect(cta).toBeEnabled()
    expect(within(share).queryByText(/derived figures/)).toBeNull()
    fireEvent.click(cta)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Yellow corn · B-MEG · 2026-12')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/derivations/req%3Acorn%3Abmeg%3A2026-12')
    expect(within(dialog).getByText('70,875 t')).toBeInTheDocument()
    // a req: anchor takes the client-figure form (disabled for the desk persona)
    expect(within(dialog).getByRole('form', { name: 'Client figure override' })).toBeInTheDocument()
    expect(within(dialog).getByRole('spinbutton', { name: 'Client figure' })).toBeDisabled()
    // the row total is still a sum, not a button, whatever the anchors look like
    const table = screen.getByRole('table', { name: /Monthly P50 requirement/ })
    const bmeg = within(table).getByRole('rowheader', { name: 'B-MEG · Corn' }).closest('tr')!
    expect(within(bmeg).queryByRole('button', { name: /810\.0 kt/ })).toBeNull()
  })

  it('names a partial sum on the total, keeps the em dash in the empty cells and heads the total column by the months served', async () => {
    // Magnolia holds cells in the first six months only
    view = { ...base, cells: base.cells.filter((c) => c.bu === 'bmeg' || base.months.indexOf(c.month) < 6) }
    renderPage('plan')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    const mag = within(table).getByRole('rowheader', { name: 'Magnolia · Corn' }).closest('tr')!
    expect(within(mag).getByText('131.2 kt').closest('[title]')).toHaveAttribute('title', 'Σ of 6 of 12 months — extend the requirement horizon or enter plan volumes')
    expect(within(mag).getByText(', Σ of 6 of 12 months — extend the requirement horizon or enter plan volumes')).toHaveClass('sr-only')
    expect(within(mag).getAllByRole('cell').filter((c) => c.textContent === '—')).toHaveLength(6)
    const footer = within(table).getByRole('rowheader', { name: 'All units' }).closest('tr')!
    expect(within(footer).getAllByRole('cell')[6]).toHaveTextContent('65.5 kt')
    cleanup()
    // a view serving six months heads the column by what it serves
    view = { ...base, months: base.months.slice(0, 6), cells: base.cells.filter((c) => base.months.indexOf(c.month) < 6) }
    renderPage('plan')
    const six = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    expect(within(six).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Unit · line', 'Dec ’26', 'Jan ’27', 'Feb ’27', 'Mar ’27', 'Apr ’27', 'May ’27', '6 months'])
    expect(screen.getByText(/next 6 of 6 served months/)).toBeInTheDocument()
    const bmeg = within(six).getByRole('rowheader', { name: 'B-MEG · Corn' }).closest('tr')!
    // 70,875 + 65,475 + 64,125 + 64,800 + 64,125 + 64,125 t
    expect(within(bmeg).getByText('393.5 kt').closest('[title]')).toHaveAttribute('title', 'Σ of 6 months, all modeled — open a month for its derivation')
  })

  it('chips the central and the panel by the plan window, not the 24 served months, and disables the action when nothing in view is modeled', async () => {
    // the first twelve months are the client's plan; months 13–24 are modeled with live-shaped anchors
    const later = base.cells.map((c) => liveAnchor({ ...c, month: yearLater(c.month), source: 'modeled', state: 'modeled', derivationId: 'x' }))
    view = { ...base, months: [...base.months, ...base.months.map(yearLater)], cells: [...base.cells.map(planned), ...later] }
    renderPage('plan')
    const share = await sharePanel()
    expect(within(share).getByText('Client figure')).toBeInTheDocument()
    expect(within(share).queryByText('Modeled')).toBeNull()
    expect(within(share).getByText('1,080.0 kt').closest('[title]')).toHaveAttribute('title', 'Client figures over the 12-month window')
    expect(within(share).getByRole('button', { name: 'Enter a client figure' })).toBeDisabled()
    expect(within(share).getByText('No modeled month in view — every figure is already a client figure or an actual, or no requirement rows are stored.')).toBeInTheDocument()
    expect(screen.getByText(/next 12 of 24 served months/)).toBeInTheDocument()
    const table = screen.getByRole('table', { name: /Monthly P50 requirement/ })
    // 24 cells, two row totals and the grand total
    expect(within(table).getAllByText('Client figure')).toHaveLength(27)
    expect(within(table).queryByText('Modeled')).toBeNull()
    expect(within(table).queryByRole('button')).toBeNull()
  })

  it('lists the override log with the before → after in the anchor unit, the persona and the pending FVA', async () => {
    renderPage('plan')
    const log = (await screen.findByRole('heading', { name: 'Override log' })).closest('section')!
    const row = within(log).getByText('Imported share of corn').closest('tr')!
    expect(within(row).getByText('0.300 share → 0.350 share')).toBeInTheDocument()
    expect(within(row).getByText('CFO')).toBeInTheDocument()
    expect(within(row).getByText('coefficient · corn_import_share')).toBeInTheDocument()
    expect(within(row).getByText('— pending actuals')).toBeInTheDocument()
    expect(within(row).getByText('Imports will carry 35 % with the El Niño harvest')).toBeInTheDocument()
  })

  it('says an empty override log in the panel, outside any table, and keeps the scale prior on one line', async () => {
    view = { ...base, overrides: [] }
    renderPage('plan')
    const log = (await screen.findByRole('heading', { name: 'Override log' })).closest('section')!
    // the matrix shows the fixture's two July plan rows as Client figure: the empty log names them, never "every number is modeled"
    const table = screen.getByRole('table', { name: /Monthly P50 requirement/ })
    const clientCells = matrixRows(base, base.months.slice(0, 12)).flatMap((r) => r.cells).filter((c) => c?.state === 'client')
    expect(clientCells).toHaveLength(2)
    expect(clientCells.every((c) => c!.source === 'plan')).toBe(true)
    expect(within(table).getAllByText('Client figure').length).toBeGreaterThanOrEqual(2)
    // a table that scrolls sideways on a phone would centre (and cut) the sentence across its width
    expect(within(log).getByText('No override entered yet. The 2 cells marked Client figure in the matrix are plan rows, not overrides.').closest('table')).toBeNull()
    // who supplied a plan row is not said (on the demo database they are the fictional Demo book's)
    expect(log).not.toHaveTextContent(/client supplied/)
    expect(log).not.toHaveTextContent(/every (number|figure) .*is modeled/)
    expect(within(log).queryByRole('table')).toBeNull()
    expect(within(await sharePanel()).getByText('760.0 kt – 1,490.0 kt')).toHaveClass('whitespace-nowrap')
  })

  it('words the empty override log for what the matrix shows: all modeled, actuals, one plan row, both kinds', async () => {
    const months = base.months.slice(0, 12)
    const inWindow = (c: RequirementCell) => months.includes(c.month)
    const cases: { cells: RequirementCell[]; text: string }[] = [
      { cells: base.cells.map((c) => ({ ...c, source: 'modeled', state: 'modeled' })), text: 'No override entered yet — every figure in the matrix is modeled.' },
      // three months of actuals and no plan row
      {
        cells: base.cells.map((c) => (inWindow(c) && c.bu === 'bmeg' && months.indexOf(c.month) < 3 ? { ...c, source: 'actual', state: 'actual' } : { ...c, source: 'modeled', state: 'modeled' })),
        text: 'No override entered yet. The 3 cells marked Actual in the matrix are observed offtake, not overrides.',
      },
      // one plan row and one actual month
      {
        cells: base.cells.map((c) => (inWindow(c) && c.bu === 'bmeg' && c.month === months[0] ? { ...c, source: 'actual', state: 'actual' } : c.state === 'client' && c.bu === 'magnolia' ? { ...c, source: 'modeled', state: 'modeled' } : c)),
        text: 'No override entered yet. The cell marked Client figure in the matrix is a plan row and the one marked Actual is observed offtake, not overrides.',
      },
    ]
    for (const k of cases) {
      view = { ...base, cells: k.cells, overrides: [] }
      renderPage('plan')
      const log = (await screen.findByRole('heading', { name: 'Override log' })).closest('section')!
      expect(within(log).getByText(k.text)).toBeInTheDocument()
      cleanup()
    }
  })

  it('shows the honest states: no rows names the seed command, a bought-in line is an explicit row, the module off and a not-configured body', async () => {
    view = { ...base, cells: [], overrides: [], nationalShare: [] }
    renderPage('plan')
    expect(await screen.findByText('No requirement rows for Corn')).toBeInTheDocument()
    expect(screen.getByText('DB_PATH=data/demo.db npm run proc:seed-demo')).toBeInTheDocument()
    // no matrix at all: the log says only what it knows
    expect(screen.getByText('No override entered yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enter a client figure' })).toBeDisabled()
    expect(screen.getByText(/No modeled month in view/)).toBeInTheDocument()
    cleanup()
    // a sugar view whose ethanol line has no rows: the line is named, not dropped
    view = { ...base, asset: 'sugar', lines: ['sugar', 'ethanol'], cells: base.cells.map((c) => ({ ...c, line: 'sugar' })) }
    renderPage('plan')
    const table = await screen.findByRole('table', { name: /Monthly P50 requirement/ })
    expect(within(table).getByRole('rowheader', { name: 'B-MEG · Sugar' })).toBeInTheDocument()
    expect(within(table).getByText(/No rows: bought-in alcohol has no free price series/)).toBeInTheDocument()
    cleanup()
    get.mockImplementation(async () => {
      throw moduleOff()
    })
    renderPage('plan')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()
    view = { status: 'not_configured', missing: ['DATABENTO_API_KEY'], message: 'A price feed is needed first' }
    serveFixture()
    renderPage('plan')
    expect(await screen.findByText('Integration not configured')).toBeInTheDocument()
    expect(screen.getByText('A price feed is needed first')).toBeInTheDocument()
  })
})

describe('RequirementsPage · Drivers', () => {
  it('renders the priors with their flags, one chart per driver, the coefficients opening coef:<id> and the track-record sentence', async () => {
    renderPage('drivers')
    const priors = (await screen.findByRole('heading', { name: 'Seasonality priors' })).closest('section')!
    expect(within(priors).getAllByText('Unverified')).toHaveLength(2)
    expect(within(priors).getByText('Applied')).toBeInTheDocument()
    expect(within(priors).getByText('Not applied')).toBeInTheDocument()
    expect(within(priors).getByText('Q4')).toBeInTheDocument()
    expect(within(priors).getByText('1.030')).toBeInTheDocument()
    expect(within(priors).getByRole('link', { name: 'DA ASF vaccine rollout memo' })).toBeInTheDocument()
    // charts: role img with the series, unit and frequency in the name
    expect(screen.getByRole('img', { name: /PH swine inventory, total, heads, quarterly, 4 points through 01 Jul 2026/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /PH yellow corn farmgate, PHP\/kg, monthly, 6 points/ })).toBeInTheDocument()
    expect(screen.getAllByText(/refreshed by procurement\.data\.refresh/)).toHaveLength(2)
    // each panel is dated on its own last observation, never on the view's as-of (06 Nov 2026)
    const swine = screen.getByRole('heading', { name: 'PH swine inventory, total' }).closest('section')!
    expect(within(swine).getByText('data through 01 Jul 2026')).toBeInTheDocument()
    expect(within(screen.getByRole('heading', { name: 'PH yellow corn farmgate' }).closest('section')!).getByText('data through 01 Sep 2026')).toBeInTheDocument()
    // two of the corn line's six series are served: the other four are named under the grid, with the command that loads them
    const note = screen.getByRole('note', { name: 'Driver series not shown' })
    expect(note).toHaveTextContent('Not loaded yet: PH swine inventory, commercial; PH broiler inventory; PH layer inventory; ENSO ONI — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)')
    expect(note.querySelectorAll('p')).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'Driver series' })).toBeNull() // no empty-state panel beside served panels
    // coefficients
    const coefs = screen.getByRole('heading', { name: 'Technical coefficients' }).closest('section')!
    expect(within(coefs).getAllByText('Ask SMC')).toHaveLength(2)
    expect(within(coefs).getByText('Commercial and captive feed tonnage by mill')).toBeInTheDocument()
    expect(within(coefs).getByText('Client figure')).toBeInTheDocument()
    expect(within(coefs).getByText('12-point index')).toBeInTheDocument()
    expect(within(coefs).getByText('0.360 share – 0.450 share')).toBeInTheDocument()
    fireEvent.click(within(coefs).getByRole('button', { name: '2.70 Mt' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await waitFor(() => expect(get).toHaveBeenCalledWith('/procurement/derivations/coef%3Afeed_total_mt'))
    // scorecard below the floor
    expect(screen.getByText('Track record building: 0 of 8 quarters scored')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Demand forecast scorecard' })).toBeNull()
    expect(document.body.innerHTML).not.toMatch(HEX)
    expect(document.body.textContent).not.toMatch(STAGE)
  })

  it('gives every coefficient the same shape: the value over its chip in one right-aligned stack, never broken, and the range on one line', async () => {
    renderPage('drivers')
    const table = await screen.findByRole('table', { name: 'Technical coefficients' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      const stack = within(row).getAllByRole('cell')[1].firstElementChild as HTMLElement
      // the child variants restack ModeledFigure's own row: a column, right-aligned (they outrank its items-baseline)
      expect(stack).toHaveClass('whitespace-nowrap', '[&>span]:flex-col', '[&>span]:items-end')
      const figure = stack.firstElementChild as HTMLElement
      expect(stack.children).toHaveLength(1)
      expect(figure.lastElementChild).toHaveTextContent(/^(Modeled|Client figure|Actual)$/)
    }
    expect(within(table).getByText('0.360 share – 0.450 share')).toHaveClass('whitespace-nowrap')
  })

  it('says nothing under the grid once every mapped series is served', async () => {
    view = { ...base, driverNotes: [] }
    renderPage('drivers')
    expect(await screen.findByRole('img', { name: /PH swine inventory, total/ })).toBeInTheDocument()
    expect(screen.queryByRole('note', { name: 'Driver series not shown' })).toBeNull()
    expect(screen.queryByText(/Not loaded yet/)).toBeNull()
  })

  it('prints a single stored observation as a figure instead of blank axes, and draws the line from the second', async () => {
    view = {
      ...base,
      drivers: [
        { ...base.drivers[0], points: base.drivers[0].points.slice(-1) },
        { ...base.drivers[1], points: base.drivers[1].points.slice(-2) },
      ],
    }
    renderPage('drivers')
    const one = (await screen.findByRole('heading', { name: 'PH swine inventory, total' })).closest('section')!
    expect(one).toHaveTextContent('One observation so far: 10,120,000 heads on 01 Jul 2026 · charted from the second')
    expect(within(one).getByText('10,120,000 heads')).toHaveClass('num')
    expect(within(one).queryByRole('img')).toBeNull()
    expect(within(one).getByText('data through 01 Jul 2026')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /PH yellow corn farmgate, PHP\/kg, monthly, 2 points through 01 Sep 2026/ })).toBeInTheDocument()
  })

  it('shows an explicit empty state when no driver series is loaded: every mapped series named with the command that loads it, the job in the provenance, no chart', async () => {
    view = { ...base, drivers: [], driverNotes: driverNotes(base.lines, []) }
    renderPage('drivers')
    const panel = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(panel).getByText('No driver series to show yet')).toBeInTheDocument()
    expect(within(panel).getByText('Not loaded yet: PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)')).toBeInTheDocument()
    expect(within(panel).getByText('Stored catalog series')).toBeInTheDocument()
    expect(within(panel).getByText('no data yet')).toBeInTheDocument()
    expect(within(panel).getByText('refreshed by procurement.data.refresh')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByRole('note', { name: 'Driver series not shown' })).toBeNull() // the notes are the empty state's body, not a second line
    // the rest of the tab stands, and no copy names a build stage
    expect(screen.getByRole('heading', { name: 'Seasonality priors' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Technical coefficients' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(STAGE)
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('a commodity whose lines have no free series says why, without "no data yet" or a job that could never fill it; a line without a series is named beside the panels of the other', async () => {
    view = { ...base, asset: 'barley', lines: ['malt'], cells: [], priors: [], coefficients: [], nationalShare: [], overrides: [], drivers: [], driverNotes: driverNotes(['malt'], []) }
    renderPage('drivers')
    const panel = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(panel).getByText('No free driver series for Barley')).toBeInTheDocument()
    expect(within(panel).getByText('Barley malt: no driver series — the excise-implied beer volume is not a free series')).toBeInTheDocument()
    expect(within(panel).getByText("no series is mapped to this commodity's lines")).toBeInTheDocument()
    expect(within(panel).queryByText('no data yet')).toBeNull()
    expect(within(panel).queryByText(/refreshed by/)).toBeNull()
    expect(within(panel).queryByText(/proc:data/)).toBeNull()
    cleanup()
    // wheat: feed wheat's series are charted (the fixture's two are both mapped to it), milling wheat has none
    const wheat = ['milling_wheat', 'feed_wheat'] as const
    view = { ...base, asset: 'wheat', lines: [...wheat], cells: [], nationalShare: [], drivers: base.drivers, driverNotes: driverNotes(wheat, base.drivers.map((d) => d.id)) }
    renderPage('drivers')
    expect(await screen.findByRole('img', { name: /PH swine inventory, total/ })).toBeInTheDocument()
    const note = screen.getByRole('note', { name: 'Driver series not shown' })
    expect([...note.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Not loaded yet: PH broiler inventory; PH layer inventory — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)',
      'Milling wheat: no driver series — flour demand has no free monthly series',
    ])
  })

  it('never prints "no data yet" beside "later points are stored": a pinned as-of before every stored point words the empty state by the as-of', async () => {
    // what GET /views/requirements?asset=corn&asOf=1949-12-31 serves once the six series are stored (the page itself never pins an as-of)
    const sentence = 'No stored point on or before 1949-12-31 (later points are stored): PH swine inventory, total; PH swine inventory, commercial; PH broiler inventory; PH layer inventory; PH yellow corn farmgate; ENSO ONI'
    view = { ...base, asOf: '1949-12-31', cells: [], nationalShare: [], overrides: [], drivers: [], driverNotes: driverNotes(base.lines, [], { ids: driverIdsFor(base.lines), asOf: '1949-12-31' }) }
    renderPage('drivers')
    const panel = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(panel).getByText('No driver series on or before the as-of')).toBeInTheDocument()
    expect(within(panel).getByText(sentence)).toBeInTheDocument()
    expect(within(panel).getByText('Stored catalog series')).toBeInTheDocument()
    expect(within(panel).getByText('refreshed by procurement.data.refresh')).toBeInTheDocument()
    expect(within(panel).queryByText('no data yet')).toBeNull()
    expect(within(panel).queryByText(/to show yet/)).toBeNull()
    expect(within(panel).queryByText(/proc:data/)).toBeNull() // the series are loaded: no command is named
    cleanup()
    // some series stored later, the rest not loaded: still waiting for a load, but the store is not empty
    view = { ...base, asOf: '1949-12-31', cells: [], nationalShare: [], overrides: [], drivers: [], driverNotes: driverNotes(base.lines, [], { ids: ['ENSO_ONI'], asOf: '1949-12-31' }) }
    renderPage('drivers')
    const mixed = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(mixed).getByText('No driver series to show yet')).toBeInTheDocument()
    expect(within(mixed).getByText(/^Not loaded yet: PH swine inventory, total; .* — run npm run proc:data/)).toBeInTheDocument()
    expect(within(mixed).getByText('No stored point on or before 1949-12-31 (later points are stored): ENSO ONI')).toBeInTheDocument()
    expect(within(mixed).queryByText('no data yet')).toBeNull()
    cleanup()
    // a refresh that ran and stored nothing: nothing is stored, so "no data yet" stands, with the run quoted and no command
    const sraRan = driverNotes(['sugar', 'molasses', 'ethanol'], [], undefined, [
      { ids: ['PH_SUGAR_MILLSITE_COMPOSITE'], at: '2026-11-10T22:31:07Z', summary: 'sra: not loaded — HTTP 508' },
      { ids: ['ENSO_ONI'], at: '2026-11-10T22:30:12Z', summary: 'failed — HTTP 503' },
    ])
    view = { ...base, asset: 'sugar', lines: ['sugar', 'molasses', 'ethanol'], cells: [], priors: [], coefficients: [], nationalShare: [], overrides: [], drivers: [], driverNotes: sraRan }
    renderPage('drivers')
    const ran = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(ran).getByText('No driver series to show yet')).toBeInTheDocument()
    expect([...ran.querySelectorAll('p')].map((p) => p.textContent).filter((t) => /^(Refresh ran|Ethanol)/.test(t ?? ''))).toEqual([
      'Refresh ran, nothing stored: PH sugar millsite composite (last run 2026-11-10: sra: not loaded — HTTP 508)',
      'Refresh ran, nothing stored: ENSO ONI (last run 2026-11-10: failed — HTTP 503)',
      'Ethanol (bought-in, Ginebra): no driver series — bought-in alcohol has no public volume or price series',
    ])
    expect(within(ran).getByText('no data yet')).toBeInTheDocument()
    expect(within(ran).getByText('refreshed by procurement.data.refresh')).toBeInTheDocument()
    expect(within(ran).queryByText(/proc:data/)).toBeNull()
    expect(document.body.textContent).not.toMatch(STAGE)
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('survives a payload without driver notes, shows a not-fetched chart dated "no data yet" for a driver without points, and the scorecard once scored', async () => {
    const older: Record<string, unknown> = { ...base, drivers: [] }
    delete older.driverNotes
    view = older
    renderPage('drivers')
    const panel = (await screen.findByRole('heading', { name: 'Driver series' })).closest('section')!
    expect(within(panel).getByText('No driver series to show yet')).toBeInTheDocument()
    expect(within(panel).getByText("No series and no note were served for this commodity's lines.")).toBeInTheDocument()
    cleanup()
    view = {
      ...base,
      drivers: [{ ...base.drivers[0], points: [], source: { ...base.drivers[0].source, date: null } }],
      scoredQuarters: 8,
      scorecard: [{ line: 'corn', horizonQ: 1, wape: 0.062, bias: -0.012, maseVsSeasonalNaive: 0.84, coverage80: 0.79, nOrigins: 8 }],
    }
    renderPage('drivers')
    expect(await screen.findByText('Not fetched yet · Data Center → Jobs → procurement.data.refresh')).toBeInTheDocument()
    // a series without a point is never dated on the view's as-of
    const unfetched = screen.getByRole('heading', { name: 'PH swine inventory, total' }).closest('section')!
    expect(within(unfetched).getByText('no data yet')).toBeInTheDocument()
    expect(within(unfetched).queryByText(/data through/)).toBeNull()
    const card = screen.getByRole('table', { name: 'Demand forecast scorecard' })
    expect(within(card).getByText('Corn · 1Q ahead')).toBeInTheDocument()
    expect(within(card).getByText('6.2%')).toBeInTheDocument()
    expect(within(card).getByText('−1.2%')).toBeInTheDocument()
    expect(within(card).getByText('Beats naive')).toBeInTheDocument()
    expect(screen.queryByText(/Track record building/)).toBeNull()
  })
})
