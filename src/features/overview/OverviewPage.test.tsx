// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AssetId } from '@shared/universe'
import type { ModuleId } from '@shared/modules'
import type { OverviewResponse } from '@shared/overview'
import procurement from '../procurement/__fixtures__/smc-demo.json'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc'] as AssetId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const overview: OverviewResponse = {
  asOf: '2026-11-08T10:00:00Z',
  markets: [
    { symbol: 'GC=F', label: 'Gold', price: 4000, change: 10, changePercent: 0.25, marketState: 'REGULAR' },
    { symbol: 'SI=F', label: 'Silver', price: 50, change: 0.5, changePercent: 1, marketState: 'REGULAR' },
    { symbol: 'DX-Y.NYB', label: 'Dollar index', price: 99.5, change: -0.1, changePercent: -0.1, marketState: 'REGULAR' },
  ],
  portfolio: null,
  quant: null,
  ml: null,
  macro: null,
}
// The page's own request and the procurement slot's: the mock answers by path.
vi.mock('../../api/client', () => ({ api: { get: vi.fn(async (url: string) => ({ data: url.startsWith('/procurement') ? procurement['/views/overview'] : overview })) } }))

import { api } from '../../api/client'
import { SettingsProvider } from '../../store/settings-context'
import OverviewPage from './OverviewPage'

const procurementRequested = () => vi.mocked(api.get).mock.calls.some(([url]) => String(url).startsWith('/procurement'))

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <MemoryRouter>
          <OverviewPage />
        </MemoryRouter>
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

describe('OverviewPage per module', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(api.get).mockClear()
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver
  })

  it('both modules: plain "Overview" with the fund panel and every quote', async () => {
    modules.enabled = ['fund', 'procurement']
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    expect(await screen.findByText('No fund activity recorded yet')).toBeTruthy()
    expect(screen.getByText('Silver')).toBeTruthy()
    // the procurement slot sits in the same column, one link away from its own overview
    expect(await screen.findByRole('link', { name: 'Open procurement →' })).toBeTruthy()
    expect(await screen.findByText('Below min')).toBeTruthy()
    expect(procurementRequested()).toBe(true)
  })

  it('fund only: no procurement slot and no procurement request', async () => {
    modules.enabled = ['fund']
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: 'Fund overview' })).toBeTruthy()
    expect(await screen.findByText('No fund activity recorded yet')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Open procurement →' })).toBeNull()
    expect(procurementRequested()).toBe(false)
  })

  it('procurement only: no fund panel, quotes of disabled assets hidden, macro references kept', async () => {
    modules.enabled = ['procurement']
    modules.assets = ['silver'] // stands in for the procurement assets until they exist
    renderPage()
    expect(await screen.findByRole('heading', { level: 1, name: 'Procurement overview' })).toBeTruthy()
    expect(await screen.findByText('Dollar index')).toBeTruthy()
    expect(screen.getByText('Silver')).toBeTruthy()
    expect(screen.queryByText('No fund activity recorded yet')).toBeNull()
    expect(screen.queryByText('Gold')).toBeNull()
  })
})
