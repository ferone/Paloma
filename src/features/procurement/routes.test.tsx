// @vitest-environment jsdom
// Smoke test of the section wiring: the real route objects mount the layout (header, commodity
// switch, section tabs), the placeholder pages with their tab prop, the report outside the layout
// and the module gate — no API is called by the shell itself.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { SettingsProvider } from '../../store/settings-context'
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
    modules.enabled = ['fund', 'procurement']
  })
  afterEach(cleanup)

  it('mounts the layout with the header, the commodity switch clamped to corn, the five tabs and the overview placeholder', async () => {
    localStorage.setItem('gid.asset', 'gold')
    renderAt('/procurement')
    expect(await screen.findByText('Page arrives in this stage')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Commodity Procurement' })).toBeInTheDocument()
    const sw = screen.getByRole('group', { name: 'Commodity in focus' })
    expect(sw.querySelector('[aria-pressed="true"]')).toHaveTextContent('Corn')
    // entering with a fund asset in focus writes the clamp back, so the TopBar picker agrees with the switch
    expect(localStorage.getItem('gid.asset')).toBe('corn')
    expect(screen.getByText('Yellow corn')).toBeInTheDocument()
    const tabs = screen.getByRole('navigation', { name: 'Section' })
    expect(tabs.querySelectorAll('a')).toHaveLength(5)
    expect(tabs.querySelector('[aria-current="page"]')).toHaveTextContent('Overview')
    // the switch writes the global asset in focus
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    expect(localStorage.getItem('gid.asset')).toBe('wheat')
    expect(screen.getByText('Milling wheat · Feed wheat')).toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
  })

  it('routes a nested tab to the page with its tab prop and keeps the section tab active', async () => {
    renderAt('/procurement/book/approvals')
    expect(await screen.findByText(/Book · approvals:/)).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Section' }).querySelector('[aria-current="page"]')).toHaveTextContent('Book')
    cleanup()
    renderAt('/procurement/strategy/landed-cost')
    expect(await screen.findByText('Strategy arrives with Stage 9')).toBeInTheDocument()
    expect(screen.getByText(/landed-cost waterfall per origin/)).toBeInTheDocument()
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
