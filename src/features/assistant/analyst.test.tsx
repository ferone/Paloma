// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { AiAnalysis, AnalystReadResponse } from '@shared/analyst'
import type { AssistantUsage } from '@shared/assistant'
import { SettingsProvider, useSettings } from '../../store/settings-context'
import { AiAnalyst } from './AiAnalyst'
import { AssistantProvider } from './AssistantProvider'
import { useAssistantContext } from './context'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }))

const usage = (over: Partial<AssistantUsage> = {}): AssistantUsage => ({ monthSpendUsd: 0.5, capUsd: 10, model: 'anthropic/claude-sonnet-4.6', fallbackModel: 'google/gemini-2.5-flash', configured: true, state: 'ok', ...over })

const analysis = (over: Partial<AiAnalysis> = {}): AiAnalysis => ({
  id: 7,
  route: '/quant',
  asset: 'gold',
  model: 'anthropic/claude-sonnet-4.6',
  fallback: false,
  status: 'succeeded',
  error: null,
  headline: 'Three outright signals, none validated',
  reading: [
    { text: 'The scanner ranks 3 BUY signals; the best z is +2.1.', numbers: [{ text: '3', onPage: true }, { text: '+2.1', onPage: true }], supported: true },
    { text: 'Open interest of 999 contracts is thin.', numbers: [{ text: '999', onPage: false }], supported: false },
  ],
  caveats: ['OOS status not shown'],
  watch: ['A z beyond 3'],
  confidence: 'medium',
  unsupportedCount: 1,
  context: [{ name: 'Quant snapshot', present: true, asOf: '2026-11-06' }],
  serverAsOf: '2026-11-06',
  summaryDigest: 'abcdefabcdefabcd',
  tokens: 900,
  costUsd: 0.004,
  createdAt: '2026-11-10T08:00:00Z',
  ...over,
})

function Page({ label, summary }: { label: string; summary: string }) {
  useAssistantContext(() => ({ label, summary }), [label, summary])
  return <h1>{label}</h1>
}

function mount(usageData: AssistantUsage | null = usage(), withProvider = true, page = { label: 'Scanner · Gold', summary: 'Ranked opportunities: 3 BUY, best z +2.1' }, route = '/quant') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  if (usageData) qc.setQueryData(['assistant', 'usage'], usageData)
  const tree = (
    <>
      <Page {...page} />
      <AiAnalyst />
    </>
  )
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <MemoryRouter initialEntries={[route]}>{withProvider ? <AssistantProvider>{tree}</AssistantProvider> : tree}</MemoryRouter>
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

const answerGet = (body: AnalystReadResponse | { status: 'not_configured'; missing: string[]; message: string }) => get.mockImplementation(async (url: string) => ({ data: url.includes('/ai/analyst/read') ? body : usage() }))

describe('<AiAnalyst />', () => {
  beforeEach(() => {
    cleanup()
    get.mockReset()
    post.mockReset()
    localStorage.setItem('gid.asset', 'gold')
  })

  it('renders nothing outside the assistant provider', () => {
    mount(usage(), false)
    expect(screen.queryByText('AI analyst')).toBeNull()
  })

  it('shows the not-configured state and never offers a paid read', async () => {
    answerGet({ status: 'not_configured', missing: ['OPENROUTER_API_KEY'], message: 'The AI analyst needs an OpenRouter API key.' })
    mount()
    expect(await screen.findByText('Integration not configured')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Read this page/ })).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('a stale lookup offers the read with its estimate; a click posts the page context and renders the reading', async () => {
    answerGet({ status: 'stale', analysis: null, estimateUsd: 0.0195, model: 'anthropic/claude-sonnet-4.6' })
    post.mockResolvedValue({ data: { status: 'fresh', analysis: analysis({ fallback: true }), cached: false, monthSpendUsd: 0.504, capUsd: 10 } satisfies AnalystReadResponse })
    mount()
    const btn = await screen.findByRole('button', { name: /Read this page/ })
    expect(btn.textContent).toContain('≈ $0.02')
    expect(btn.textContent).toContain('claude-sonnet-4.6')
    fireEvent.click(btn)
    expect(await screen.findByText('Three outright signals, none validated')).toBeTruthy()
    expect(post).toHaveBeenCalledTimes(1)
    const [url, body, opts] = post.mock.calls[0] as [string, { route: string; asset?: string; page: { label: string; summary: string }; force: boolean }, { timeout: number }]
    expect(url).toBe('/ai/analyst/read')
    // The registry joins page contexts under their labels (resolveContext), and that joined text is what the server digests.
    expect(body).toEqual({ route: '/quant', asset: 'gold', page: { label: 'Scanner · Gold', summary: '[Scanner · Gold]\nRanked opportunities: 3 BUY, best z +2.1' }, force: false })
    expect(opts.timeout).toBe(120_000)
    // Number chips, the unsupported reading, the fallback chip and the cost footer.
    expect(screen.getByText('+2.1')).toBeTruthy()
    expect(screen.getByText('999 · not on page')).toBeTruthy()
    expect(screen.getByText('Unsupported')).toBeTruthy()
    expect(screen.getByText('Fallback')).toBeTruthy()
    expect(screen.getByText('confidence medium')).toBeTruthy()
    expect(screen.getByText(/cost \$0\.0040/)).toBeTruthy()
    expect(screen.getByText('OOS status not shown')).toBeTruthy()
    // Regenerate asks for a new row.
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect((post.mock.calls[1][1] as { force: boolean }).force).toBe(true)
  })

  it('a fresh lookup renders the cached reading without any POST; a stale one dims the previous reading', async () => {
    answerGet({ status: 'fresh', analysis: analysis(), cached: true, monthSpendUsd: 0.5, capUsd: 10 })
    mount()
    expect(await screen.findByText('Three outright signals, none validated')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Read this page/ })).toBeNull()
    expect(post).not.toHaveBeenCalled()
    cleanup()
    answerGet({ status: 'stale', analysis: analysis(), estimateUsd: null, model: 'anthropic/claude-sonnet-4.6' })
    mount()
    expect(await screen.findByText('Stale · data changed')).toBeTruthy()
    expect(screen.getByText('Three outright signals, none validated')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Read this page/ })).toBeTruthy()
  })

  it('keys the Book’s Coverage & MTM reading by the commodity in focus (its summary reads the ladder of that line); the other Book tabs share one reading', async () => {
    localStorage.setItem('gid.asset', 'soymeal')
    answerGet({ status: 'stale', analysis: null, estimateUsd: null, model: 'm' })
    post.mockResolvedValue({ data: { status: 'fresh', analysis: analysis({ route: '/procurement/book/coverage', asset: 'soymeal' }), cached: false, monthSpendUsd: 0.5, capUsd: 10 } satisfies AnalystReadResponse })
    mount(usage(), true, { label: 'Book — Coverage & MTM', summary: 'Coverage ladder on screen: Soybean meal' }, '/procurement/book/coverage')
    fireEvent.click(await screen.findByRole('button', { name: /Read this page/ }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect((post.mock.calls[0][1] as { route: string; asset?: string }).asset).toBe('soymeal')
    // the free lookup carries the asset too
    expect(get.mock.calls.some(([u, o]) => String(u).includes('/ai/analyst/read') && JSON.stringify(o ?? {}).includes('soymeal'))).toBe(true)
    cleanup()
    post.mockClear()
    mount(usage(), true, { label: 'Book — Approvals', summary: 'Approvals on screen: filter Open' }, '/procurement/book/approvals')
    fireEvent.click(await screen.findByRole('button', { name: /Read this page/ }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect((post.mock.calls[0][1] as { asset?: string }).asset).toBeUndefined()
  })

  it('a reading generated for one asset never shows after the asset in focus changes', async () => {
    answerGet({ status: 'stale', analysis: null, estimateUsd: null, model: 'm' })
    post.mockResolvedValue({ data: { status: 'fresh', analysis: analysis({ route: '/macro', headline: 'Gold macro reading' }), cached: false, monthSpendUsd: 0.5, capUsd: 10 } satisfies AnalystReadResponse })
    function Switcher() {
      const { asset, setAsset } = useSettings()
      return (
        <>
          <Page label={`Macro · ${asset}`} summary={`Macro scorecard for ${asset}`} />
          <button onClick={() => setAsset('btc')}>focus btc</button>
        </>
      )
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    qc.setQueryData(['assistant', 'usage'], usage())
    render(
      <QueryClientProvider client={qc}>
        <SettingsProvider>
          <MemoryRouter initialEntries={['/macro']}>
            <AssistantProvider>
              <Switcher />
              <AiAnalyst />
            </AssistantProvider>
          </MemoryRouter>
        </SettingsProvider>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Read this page/ }))
    expect(await screen.findByText('Gold macro reading')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'focus btc' }))
    // The bitcoin lookup has no reading: the panel offers a read, and the gold reading is gone.
    expect(await screen.findByRole('button', { name: /Read this page/ })).toBeTruthy()
    expect(screen.queryByText('Gold macro reading')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull()
  })

  it('a 402 from the server shows the budget message with a link to Settings', async () => {
    answerGet({ status: 'stale', analysis: null, estimateUsd: null, model: 'm' })
    post.mockRejectedValue(Object.assign(new Error('Request failed with status code 402'), { isAxiosError: true, response: { status: 402, data: { status: 'capped', message: 'The AI budget is used up ($10.00 of $10.00).' } } }))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Read this page/ }))
    expect(await screen.findByText(/budget is used up/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Settings/ }).getAttribute('href')).toBe('/settings')
  })

  it('waits for the page to publish its data before offering anything', async () => {
    answerGet({ status: 'stale', analysis: null, estimateUsd: null, model: 'm' })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(['assistant', 'usage'], usage())
    render(
      <QueryClientProvider client={qc}>
        <SettingsProvider>
          <MemoryRouter initialEntries={['/quant']}>
            <AssistantProvider>
              <AiAnalyst />
            </AssistantProvider>
          </MemoryRouter>
        </SettingsProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByText(/Waiting for the page/)).toBeTruthy()
    expect(get.mock.calls.some(([u]) => String(u).includes('/ai/analyst/read'))).toBe(false)
  })
})
