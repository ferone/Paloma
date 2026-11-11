// @vitest-environment jsdom
// The layout's two asset decisions: entering the section with a fund asset in focus writes the
// clamp back, so the AI analyst's reading is keyed by the commodity the header shows; and the
// layout summary names the commodity only on the asset-scoped pages, so a switch on a group page
// (overview, book) never marks their shared reading stale.
import '@testing-library/jest-dom/vitest'
import { useSyncExternalStore } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { SettingsProvider, useSettings } from '../../store/settings-context'
import { AssistantProvider } from '../assistant/AssistantProvider'
import { resolveContext, useAssistant, useAssistantContext } from '../assistant/context'
import { ProcurementLayout } from './ProcurementLayout'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const get = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

/** A page that publishes a page context at once (so the analyst is ready in the first frame) and prints the global asset and the resolved summary. */
function ProbePage() {
  useAssistantContext(() => ({ label: 'Probe page', summary: 'Requirement 12M: 1,080,000 t' }), [])
  const { asset } = useSettings()
  const a = useAssistant()!
  const entries = useSyncExternalStore(a.registry.subscribe, a.registry.getSnapshot, a.registry.getSnapshot)
  return (
    <>
      <output data-testid="asset">{asset}</output>
      <pre data-testid="summary">{resolveContext(entries, { label: '', summary: '' }).summary}</pre>
    </>
  )
}

const routes = [
  {
    path: '/procurement',
    element: <ProcurementLayout />,
    children: [
      { index: true, element: <ProbePage /> },
      { path: 'requirements', element: <ProbePage /> },
      { path: 'book/coverage', element: <ProbePage /> },
    ],
  },
]

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantProvider>
          <RouterProvider router={router} />
        </AssistantProvider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

/** The `asset` parameter of every GET /ai/analyst/read so far, in call order. */
const readAssets = () => get.mock.calls.filter(([path]) => path === '/ai/analyst/read').map(([, config]) => (config as { params: { asset?: string } }).params.asset)

const settle = () => new Promise((r) => setTimeout(r, 30))

describe('ProcurementLayout', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    get.mockReset()
    get.mockImplementation(async (path: string) => {
      if (path === '/ai/assistant/usage') return { data: { monthSpendUsd: 0, capUsd: 10, model: 'm', fallbackModel: 'f', configured: true, state: 'ok' } }
      if (path === '/ai/analyst/read') return { data: { status: 'nothing', message: 'Nothing to read yet' } }
      return { data: {} }
    })
  })
  afterEach(cleanup)

  it('writes the clamp back on entry, so the analyst reads the page for the commodity shown and never for the fund asset', async () => {
    localStorage.setItem('gid.asset', 'gold')
    renderAt('/procurement/requirements')
    expect(await screen.findByTestId('asset')).toHaveTextContent('corn')
    expect(localStorage.getItem('gid.asset')).toBe('corn')
    await waitFor(() => expect(readAssets().length).toBeGreaterThan(0))
    expect(readAssets().every((a) => a === 'corn')).toBe(true)
    expect(get).toHaveBeenCalledWith('/ai/analyst/read', { params: expect.objectContaining({ route: '/procurement/requirements', asset: 'corn' }) })
    expect(screen.getByTestId('summary')).toHaveTextContent('Commodity in focus: Corn (requirement lines: Yellow corn)')
    // a switch on an asset-scoped page re-keys the reading
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    await waitFor(() => expect(readAssets()).toContain('wheat'))
    expect(screen.getByTestId('summary')).toHaveTextContent('Commodity in focus: Wheat (requirement lines: Milling wheat, Feed wheat)')
  })

  it('keeps a procurement asset in focus as it is', async () => {
    localStorage.setItem('gid.asset', 'wheat')
    renderAt('/procurement/requirements')
    expect(await screen.findByTestId('asset')).toHaveTextContent('wheat')
    expect(localStorage.getItem('gid.asset')).toBe('wheat')
  })

  it('does not name the commodity on the group pages, so a switch there leaves their shared reading alone', async () => {
    localStorage.setItem('gid.asset', 'corn')
    renderAt('/procurement')
    await waitFor(() => expect(readAssets().length).toBeGreaterThan(0))
    expect(readAssets()).toEqual([undefined])
    const summary = screen.getByTestId('summary')
    expect(summary).not.toHaveTextContent('Commodity in focus')
    expect(summary).toHaveTextContent('MODELED. Module: Commodity Procurement')
    expect(summary).toHaveTextContent('DEMO PERSONA: Desk (buyer)')
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    expect(screen.getByTestId('asset')).toHaveTextContent('wheat')
    await settle()
    expect(summary).not.toHaveTextContent('Commodity in focus')
    expect(readAssets()).toEqual([undefined])
    cleanup()
    renderAt('/procurement/book/coverage')
    expect(await screen.findByTestId('summary')).not.toHaveTextContent('Commodity in focus')
  })
})
