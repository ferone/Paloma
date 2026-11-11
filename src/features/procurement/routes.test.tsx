// @vitest-environment jsdom
// Smoke test of the section wiring: the real route objects mount the layout (header, commodity
// switch, section tabs), the pages with their tab prop (the pages read the fixture served by API
// path; Strategy reads its view by asset and shows its no-run state here; the report is still its
// stage's placeholder), the report outside the layout and the module gate.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { SettingsProvider } from '../../store/settings-context'
import fixture from './__fixtures__/smc-demo.json'
import { routes } from './routes'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const get = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <RouterProvider router={router} />
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

describe('procurement routes', () => {
  beforeEach(() => {
    localStorage.clear()
    get.mockReset()
    // the pages' GETs answer from the fixture by API path (no asset-scoped view is read here)
    get.mockImplementation(async (path: string) => ({ data: (fixture as Record<string, unknown>)[path.replace(/^\/procurement/, '')] ?? {} }))
    modules.enabled = ['fund', 'procurement']
  })
  afterEach(cleanup)

  it('mounts the layout with the header, the commodity switch clamped to corn, the five tabs and the overview cockpit', async () => {
    localStorage.setItem('gid.asset', 'gold')
    renderAt('/procurement')
    expect(await screen.findByRole('table', { name: /Procurement cockpit/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeInTheDocument()
    const sw = screen.getByRole('group', { name: 'Commodity in focus' })
    expect(sw.querySelector('[aria-pressed="true"]')).toHaveTextContent('Corn')
    // entering with a fund asset in focus writes the clamp back, so the TopBar picker agrees with the switch
    expect(localStorage.getItem('gid.asset')).toBe('corn')
    // the header's line label comes first in the document; the cockpit repeats it on the corn row
    expect(screen.getAllByText('Yellow corn')[0]).toBeInTheDocument()
    const tabs = screen.getByRole('navigation', { name: 'Section' })
    expect(tabs.querySelectorAll('a')).toHaveLength(5)
    expect(tabs.querySelector('[aria-current="page"]')).toHaveTextContent('Overview')
    // the switch writes the global asset in focus
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    expect(localStorage.getItem('gid.asset')).toBe('wheat')
    expect(screen.getByText('Milling wheat · Feed wheat')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/overview')
  })

  it('routes a nested tab to the page with its tab prop and keeps the section tab active', async () => {
    renderAt('/procurement/book/approvals')
    expect(await screen.findByRole('heading', { name: 'Approvals' })).toBeInTheDocument()
    // the layout's section tabs come first in the document, the Book page's own tabs after them (both are labelled "Section")
    expect(screen.getAllByRole('navigation', { name: 'Section' })[0].querySelector('[aria-current="page"]')).toHaveTextContent('Book')
    cleanup()
    // the Strategy view is read by asset; here the database holds no strategy run (decision 16), the landed cost still renders
    const strategy = fixture['/views/strategy?asset=corn']
    get.mockImplementation(async (path: string, config?: { params?: { asset?: string } }) => {
      const key = path.replace(/^\/procurement/, '')
      if (key === '/views/strategy') return { data: { ...strategy, asset: config?.params?.asset ?? 'corn', runId: null, recommendations: [], backtest: null, cfar: null } }
      return { data: (fixture as Record<string, unknown>)[key] ?? {} }
    })
    renderAt('/procurement/strategy/landed-cost')
    expect(await screen.findByText('No strategy run yet')).toBeInTheDocument()
    expect(screen.getByText(/run procurement\.strategy \(Data Center → Jobs\) or/)).toBeInTheDocument()
    expect(screen.getByText('npm run proc:strategy', { selector: 'code' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/views/strategy', { params: { asset: 'corn', origin: undefined, fx: 'spot' } })
    const [section, pageTabs] = screen.getAllByRole('navigation', { name: 'Section' })
    expect(section.querySelector('[aria-current="page"]')).toHaveTextContent('Strategy')
    expect(pageTabs.querySelector('[aria-current="page"]')).toHaveTextContent('Landed cost')
    expect(screen.getByRole('heading', { name: 'Landed cost build-up — CFR Manila to mill' })).toBeInTheDocument()
  })

  it('renders the committee report outside the layout: its own header, no section tabs, no commodity switch', async () => {
    renderAt('/procurement/report')
    expect(await screen.findByText('Committee report arrives with Stage 11')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Committee report' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Section' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Commodity in focus' })).toBeNull()
  })

  it('shows the switched-off state behind the gate, for the layout and for the report alike', async () => {
    modules.enabled = ['fund']
    renderAt('/procurement/requirements')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeNull()
    cleanup()
    renderAt('/procurement/report')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
  })
})
