// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetId } from '@shared/universe'
import type { ModuleId } from '@shared/modules'
import { getPersona, setPersona } from '../api/persona'
import { AssistantProvider } from '../features/assistant/AssistantProvider'
import { SettingsProvider } from '../store/settings-context'
import { ThemeProvider, useThemeOverride } from './theme'
import { TopBar } from './TopBar'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'silver', 'corn', 'wheat'] as AssetId[] }
vi.mock('../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))
// The ticker fetches live quotes: a stub stands in for it, so the slot the bar gives it can be read.
vi.mock('./TickerStrip', async () => {
  const { createElement } = await import('react')
  return { TickerStrip: () => createElement('div', { role: 'group', 'aria-label': 'Ticker strip (stub)' }) }
})

function renderAt(path: string, { assistant = false }: { assistant?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const bar = <TopBar menuButton={null} />
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <SettingsProvider>
          <MemoryRouter initialEntries={[path]}>{assistant ? <AssistantProvider>{bar}</AssistantProvider> : bar}</MemoryRouter>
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

// jsdom has no layout engine: these pin the structure and the classes that do the work. The widths
// themselves were measured in Chromium (one 56 px row at 1440x900 with the assistant open, a grown
// bar with every control inside it at 1280x800, the closed bar and phones unchanged).
describe('TopBar layout: one row while the main column holds it, the ticker giving way first', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setPersona('desk')
    modules.enabled = ['fund', 'procurement']
  })

  it('gives the ticker the leftover room only, whole quotes or none, and folds it away whole, gap included, when it could not show one', () => {
    renderAt('/procurement')
    const slot = screen.getByRole('group', { name: 'Ticker strip (stub)' }).parentElement!
    // Flex basis 0 from sm: the controls never shrink while the ticker has room. With a basis of
    // auto both shrank, and the controls wrapped inside the fixed 56 px bar (the persona select
    // clipped at its top, the asset picker and the buttons dropped onto the page).
    expect(slot).toHaveClass('min-w-0', 'sm:flex-1', 'sm:basis-0')
    expect(slot.className).not.toMatch(/basis-auto/)
    // A quote that does not fit wraps onto the clipped second line of the strip's list: never "Whe".
    expect(slot).toHaveClass('sm:[&_dl]:flex-wrap', 'sm:[&_dl]:h-4', 'sm:[&_dl]:overflow-hidden')
    // Below 16rem the whole strip folds away, and the gap to the controls rides on it.
    expect(slot).toHaveClass('@container/ticker', 'sm:@max-[16rem]/ticker:[&>*]:hidden', 'sm:-mr-4', 'sm:[&>*]:mr-4')
    // Phones keep the ticker on its own full-width last row, where it scrolls and never folds away (a 280 px phone included).
    expect(slot).toHaveClass('order-last', 'basis-full', 'sm:order-none')
    expect(slot.className.split(/\s+/).filter((c) => c.includes('hidden') && !c.startsWith('sm:'))).toEqual([])
  })

  it('never shrinks or clips the persona or the controls: the bar grows from 56 px, the asset picker and buttons move as one unit after the persona, and its chip goes under its select last', () => {
    renderAt('/procurement', { assistant: true })
    const bar = screen.getByRole('banner')
    expect(bar).toHaveClass('sm:min-h-14', 'sm:flex-nowrap')
    expect(bar.className.split(/\s+/)).not.toContain('sm:h-14')

    const personaSlot = screen.getByRole('combobox', { name: 'Demo persona' }).parentElement!.parentElement!
    expect(personaSlot).toHaveClass('sm:[&>div]:flex-wrap', 'sm:[&>div]:justify-end')
    expect(personaSlot).toHaveTextContent('Demo persona · not authenticated')

    const unit = screen.getByRole('button', { name: /Asset in focus/ }).parentElement!.parentElement!
    for (const name of ['Toggle live refresh', 'Toggle assistant', /Switch to (light|dark) theme/]) expect(unit).toContainElement(screen.getByRole('button', { name }))
    // One unit from sm, never wrapping inside; display: contents on phones, where its buttons wrap one by one as before.
    expect(unit).toHaveClass('contents', 'sm:flex', 'sm:gap-1.5')
    expect(unit.className).not.toMatch(/flex-wrap/)

    // The persona leads the wrapping group, so the unit is what moves to the next line.
    const controls = unit.parentElement!
    expect(controls).toHaveClass('flex-wrap', 'justify-end')
    expect([...controls.children]).toEqual([personaSlot, unit])
  })

  it('holds the one unit and no persona slot outside /procurement', () => {
    renderAt('/markets')
    const unit = screen.getByRole('button', { name: /Asset in focus/ }).parentElement!.parentElement!
    expect([...unit.parentElement!.children]).toEqual([unit])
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
