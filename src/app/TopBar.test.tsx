// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetId } from '@shared/universe'
import type { ModuleId } from '@shared/modules'
import { getPersona, setPersona } from '../api/persona'
import { SettingsProvider } from '../store/settings-context'
import { ThemeProvider, useThemeOverride } from './theme'
import { TopBar } from './TopBar'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'silver', 'corn', 'wheat'] as AssetId[] }
vi.mock('../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))
// The ticker fetches live quotes; the persona picker is what this test is about.
vi.mock('./TickerStrip', () => ({ TickerStrip: () => null }))

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <SettingsProvider>
          <MemoryRouter initialEntries={[path]}>
            <TopBar menuButton={null} />
          </MemoryRouter>
        </SettingsProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

describe('TopBar persona picker', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setPersona('desk')
    modules.enabled = ['fund', 'procurement']
  })

  it('renders the picker with the honesty chip under /procurement and switches the persona', () => {
    renderAt('/procurement/book/approvals')
    const select = screen.getByRole('combobox', { name: 'Demo persona' })
    expect(select).toHaveValue('desk')
    expect(screen.getByText('Demo persona · not authenticated')).toBeInTheDocument()
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Desk (buyer)', 'Head of Procurement', 'Treasury', 'CFO', 'Risk Committee'])
    fireEvent.change(select, { target: { value: 'cfo' } })
    expect(getPersona()).toBe('cfo')
    expect(select).toHaveValue('cfo')
    // the asset picker stays beside it
    expect(screen.getByRole('button', { name: /Asset in focus/ })).toBeInTheDocument()
  })

  it('keeps the caveat visible at every width: "Demo" below md, the full chip from md up, and a select never capped narrower than its labels', () => {
    renderAt('/procurement')
    expect(screen.getByText('Demo')).toHaveClass('md:hidden')
    expect(screen.getByText('Demo persona · not authenticated')).toHaveClass('hidden', 'md:inline')
    const select = screen.getByRole('combobox', { name: 'Demo persona' })
    expect(select.className).not.toMatch(/max-w-/)
    expect(select).toHaveAccessibleDescription(/Demo persona · not authenticated/)
  })

  it('shows nothing persona-related outside /procurement', () => {
    renderAt('/markets')
    expect(screen.queryByRole('combobox', { name: 'Demo persona' })).toBeNull()
    expect(screen.queryByText('Demo persona · not authenticated')).toBeNull()
  })

  it('hides the picker under /procurement when the module is off (the gate shows the switched-off state instead)', () => {
    modules.enabled = ['fund']
    renderAt('/procurement')
    expect(screen.queryByRole('combobox', { name: 'Demo persona' })).toBeNull()
  })
})

describe('TopBar theme switch', () => {
  /** A page that holds the light theme while mounted, as the committee report does. */
  function HoldsLight() {
    useThemeOverride('light')
    return null
  }

  function tree(held: boolean) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return (
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <SettingsProvider>
            <MemoryRouter initialEntries={['/procurement/report']}>
              <TopBar menuButton={null} />
              {held && <HoldsLight />}
            </MemoryRouter>
          </SettingsProvider>
        </ThemeProvider>
      </QueryClientProvider>
    )
  }

  it('stands down while a page holds the theme: disabled with its reason, a click writes nothing, and it is back once the page is left', () => {
    localStorage.setItem('gid.theme', 'dark')
    document.documentElement.classList.add('dark')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { rerender } = render(tree(true))
    const held = screen.getByRole('button', { name: 'Switch to dark theme' })
    expect(held).toBeDisabled()
    expect(held).toHaveAttribute('title', 'The committee report is shown in the light theme for print; the theme switch returns when you leave it')
    fireEvent.click(held)
    expect(write.mock.calls.filter(([key]) => key === 'gid.theme')).toEqual([])
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    rerender(tree(false))
    const back = screen.getByRole('button', { name: 'Switch to light theme' })
    expect(back).toBeEnabled()
    expect(back).not.toHaveAttribute('title')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    fireEvent.click(back)
    expect(localStorage.getItem('gid.theme')).toBe('light')
    write.mockRestore()
  })
})
