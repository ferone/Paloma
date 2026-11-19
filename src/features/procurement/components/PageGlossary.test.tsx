// @vitest-environment jsdom
// "Terms on this page" (Stage 10, decision 13): the strategy page lists its terms and the overview
// its own, a tab lists its page's, nothing renders outside the section; the list and each body are
// rendered only once opened, a body reads as the quant explainers do and its "Ask about this" opens
// the assistant on the term; the layout mounts it once, lazily, between the page and the AI analyst;
// and the client-only constants the glossary states (the national-share band, the demand
// scorecard's quarter floor) are pinned here.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { glossaryEntry, glossaryForPage } from '@shared/glossary'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantProvider } from '../../assistant/AssistantProvider'
import { AssistantCtx, askPrompt, createRegistry } from '../../assistant/context'
import { ProcurementLayout } from '../ProcurementLayout'
import { SCORECARD_MIN_QUARTERS, SHARE_BAND } from '../pages/requirements-helpers'
import { PageGlossary } from './PageGlossary'

// The layout's providers read the enabled modules and call the API: both stubbed, as ProcurementLayout.test.tsx does.
const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[] }
vi.mock('../../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))
vi.mock('../../../api/client', () => ({
  api: {
    get: async (path: string) =>
      path === '/ai/assistant/usage' ? { data: { monthSpendUsd: 0, capUsd: 10, model: 'm', fallbackModel: 'f', configured: false, state: 'ok' } } : path === '/ai/analyst/read' ? { data: { status: 'nothing', message: 'Nothing to read yet' } } : { data: {} },
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

function renderAt(path: string, open: (prefill?: string) => void = () => {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AssistantCtx.Provider value={{ isOpen: false, open, close() {}, toggle() {}, registry: createRegistry() }}>
        <PageGlossary />
      </AssistantCtx.Provider>
    </MemoryRouter>,
  )
}

/** Opens the list and returns its items' terms, in order. */
async function openList(): Promise<HTMLElement> {
  fireEvent.click(screen.getByText(/^Terms on this page/))
  return screen.findByRole('list', { name: 'Terms on this page' })
}

const termsOf = (list: HTMLElement) => within(list).getAllByRole('listitem').map((li) => li.querySelector('summary .font-medium')?.textContent)

afterEach(cleanup)

describe('PageGlossary', () => {
  it('lists the strategy page’s terms, collapsed, in glossary order, and none of another page’s', async () => {
    renderAt('/procurement/strategy')
    const expected = glossaryForPage('/procurement/strategy')
    const details = screen.getByText(/^Terms on this page/).closest('details')!
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveClass('no-print')
    expect(screen.getByText(/^Terms on this page/)).toHaveTextContent(`Terms on this page (${expected.length})`)
    // closed: no term is in the document
    expect(screen.queryByText('Decision backtest')).toBeNull()
    const list = await openList()
    expect(termsOf(list)).toEqual(expected.map((e) => e.term))
    expect(termsOf(list)).toEqual(expect.arrayContaining(['Carry signal', 'Decision backtest', 'Action rule and window score', 'Validation chip', 'AI window check']))
    expect(termsOf(list)).not.toContain('Demo book')
    expect(termsOf(list)).not.toContain('OU half-life')
    expect(within(list).getByText(/— The plain benchmark: buy the same share of each delivery month/)).toBeInTheDocument()
  })

  it('lists the overview’s own terms, and a tab its page’s', async () => {
    renderAt('/procurement')
    const list = await openList()
    expect(termsOf(list)).toEqual(glossaryForPage('/procurement').map((e) => e.term))
    expect(termsOf(list)).toEqual(expect.arrayContaining(['Demo book', 'Purchase-price variance (PPV)', 'Coverage ladder']))
    expect(termsOf(list)).not.toContain('Decision backtest')
    cleanup()
    renderAt('/procurement/book/governance')
    expect(screen.getByText(/^Terms on this page/)).toHaveTextContent(`(${glossaryForPage('/procurement/book').length})`)
    expect(termsOf(await openList())).toEqual(expect.arrayContaining(['Audit chain', 'Maker-checker']))
  })

  it('opens a term to its body and asks the assistant about it', async () => {
    const open = vi.fn()
    renderAt('/procurement/strategy/evidence', open)
    const list = await openList()
    const item = within(list).getAllByRole('listitem').find((li) => li.textContent?.startsWith('›Decision backtest'))!
    const summary = item.querySelector('summary')!
    expect(item.querySelector('details')).not.toHaveAttribute('open')
    expect(within(item).queryByText(/moving-block bootstrap/)).toBeNull()
    fireEvent.click(summary)
    const body = await within(item).findByText(/moving-block bootstrap/)
    expect(body).toBeVisible()
    expect(item.querySelector('details')).toHaveAttribute('open')
    // rendered as the quant explainers render a body: bold markup and a list
    expect(within(item).getByText('Ratable (buy evenly)', { selector: 'strong' })).toBeInTheDocument()
    expect(within(item).getAllByRole('listitem').length).toBe(6)
    fireEvent.click(within(item).getByRole('button', { name: 'Ask about this' }))
    expect(open).toHaveBeenCalledWith(askPrompt('Decision backtest'))
  })

  it('is mounted once by the layout, lazily, between the page and the AI analyst', async () => {
    localStorage.setItem('gid.asset', 'corn')
    const router = createMemoryRouter([{ path: '/procurement', element: <ProcurementLayout />, children: [{ path: 'strategy', element: <p>Strategy page body</p> }] }], { initialEntries: ['/procurement/strategy'] })
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SettingsProvider>
          <AssistantProvider>
            <RouterProvider router={router} />
          </AssistantProvider>
        </SettingsProvider>
      </QueryClientProvider>,
    )
    const summary = await screen.findByText(/^Terms on this page/)
    expect(screen.getAllByText(/^Terms on this page/)).toHaveLength(1)
    expect(summary).toHaveTextContent(`(${glossaryForPage('/procurement/strategy').length})`)
    const glossary = summary.closest('details')!
    const page = screen.getByText('Strategy page body')
    const analyst = screen.getByText('AI analyst', { exact: true })
    expect(page.compareDocumentPosition(glossary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(glossary.compareDocumentPosition(analyst) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    localStorage.clear()
  })

  it('renders nothing outside the section or on a page it does not know', () => {
    for (const path of ['/quant', '/', '/procurementx', '/procurement/unknown']) {
      const { container } = renderAt(path)
      expect(container).toBeEmptyDOMElement()
      cleanup()
    }
  })

  it('pins the client-only constants the glossary states', () => {
    expect(glossaryEntry('national-share').short).toContain(`${SHARE_BAND.lowPct}–${SHARE_BAND.highPct} %`)
    expect(glossaryEntry('national-share').body).toContain(`**${SHARE_BAND.lowPct}–${SHARE_BAND.highPct} %**`)
    expect(glossaryEntry('national-share').more).toContain(`The plausible band runs from ${SHARE_BAND.lowPct} % to ${SHARE_BAND.highPct} % of the national balance`)
    expect(glossaryEntry('track-record').short).toContain(`${SCORECARD_MIN_QUARTERS} quarters for demand`)
    expect(glossaryEntry('track-record').body).toContain(`below ${SCORECARD_MIN_QUARTERS} scored quarters`)
    expect(glossaryEntry('track-record').more).toContain(`${SCORECARD_MIN_QUARTERS} scored quarters for demand`)
  })
})
