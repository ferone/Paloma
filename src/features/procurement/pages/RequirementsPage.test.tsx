// @vitest-environment jsdom
// The Requirements page against the demo fixture served by a mocked api: the Plan matrix (month
// headers by the window served, the unit switch, client-figure chips, the band read-out in a
// status region that empties on blur, a cell opening the derivation drawer, sums without an
// anchor), the national-share panel (window-scoped chips, the client-figure action on the first
// modeled month or disabled with its reason) and the override log; the Drivers tab (priors, driver
// charts, coefficients with "Ask SMC" opening coef:<id>, the track-record sentence); and the
// honest states (no rows, partial rows, module off, not configured, drivers absent, a driver not
// fetched).
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Persona } from '@shared/procurement'
import type { RequirementCell, RequirementsView } from '@shared/procurement-views'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationDrawer } from '../components/DerivationDrawer'
import { DerivationProvider } from '../components/derivation-context'
import RequirementsPage from './RequirementsPage'
import { centralNote, entryTarget, entryWording, footerNote, heatTint, lineMonthStates, lineState, matrixRows, monthTotals, priorProfile, rowState, shareOutside, sumNote } from './requirements-helpers'

vi.mock('../../assistant/summaries-procurement', () => ({
  requirementsSummary: (v: RequirementsView) => ({ label: `Requirements · ${v.asset}`, summary: `MODELED stub · ${v.cells.length} cells` }),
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

  it('shows the honest states: no rows names the seed command, a bought-in line is an explicit row, the module off and a not-configured body', async () => {
    view = { ...base, cells: [], overrides: [], nationalShare: [] }
    renderPage('plan')
    expect(await screen.findByText('No requirement rows for Corn')).toBeInTheDocument()
    expect(screen.getByText('DB_PATH=data/demo.db npm run proc:seed-demo')).toBeInTheDocument()
    expect(screen.getByText('No client figures yet — every number is modeled.')).toBeInTheDocument()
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
  })

  it('shows the Stage 7 empty state without drivers, a not-fetched chart for a driver without points, and the scorecard once scored', async () => {
    view = { ...base, drivers: [] }
    renderPage('drivers')
    expect(await screen.findByText('Driver series arrive with Stage 7 (npm run proc:data)')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    cleanup()
    view = {
      ...base,
      drivers: [{ ...base.drivers[0], points: [] }],
      scoredQuarters: 8,
      scorecard: [{ line: 'corn', horizonQ: 1, wape: 0.062, bias: -0.012, maseVsSeasonalNaive: 0.84, coverage80: 0.79, nOrigins: 8 }],
    }
    renderPage('drivers')
    expect(await screen.findByText('Not fetched yet · Data Center → Jobs → procurement.data.refresh')).toBeInTheDocument()
    const card = screen.getByRole('table', { name: 'Demand forecast scorecard' })
    expect(within(card).getByText('Corn · 1Q ahead')).toBeInTheDocument()
    expect(within(card).getByText('6.2%')).toBeInTheDocument()
    expect(within(card).getByText('−1.2%')).toBeInTheDocument()
    expect(within(card).getByText('Beats naive')).toBeInTheDocument()
    expect(screen.queryByText(/Track record building/)).toBeNull()
  })
})
