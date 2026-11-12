// @vitest-environment jsdom
// The AI window check of a strategy card (Stage 10, decision 29 with A1): the not-configured state
// without a paid button, the ineligible reason, the click (never a request on mount) and the check it
// draws — verdict, stance against the card, thesis, supporting points in or not in the data, risks,
// the strongest case against, what would change the call, confidence and the footnote — a fresh check
// without Regenerate, a stale one dimmed with Regenerate and its cost, a failed one with Regenerate,
// the capped message in place of every paid button (after a click, and before any click when the
// assistant's usage reads capped; a stale check staying on screen, dimmed), a click that errors,
// the lookup as the source once a click answered fresh (a later stale answer shows), the usage
// refetched after every billed attempt, a lookup deferred while the card's row is closed, an unknown
// answer drawing nothing, and no status or alert role in any state.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantUsage } from '@shared/assistant'
import { WINDOW_CHECK_ADVISORY_TEXT, WINDOW_CHECK_NOT_CONFIGURED_TEXT, windowCheckCappedMessage, type WindowCheck as Check, type WindowCheckResponse } from '@shared/procurement/windowCheck'
import { WindowCheck } from './WindowCheck'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(), delete: vi.fn() } }))

const PATH = '/procurement/strategy/recommendations/7/window-check'

const check = (over: Partial<Check> = {}): Check => ({
  id: 41,
  recommendationId: 7,
  commodity: 'corn',
  windowId: '2027-03:layer',
  model: 'anthropic/claude-sonnet-4.6',
  fallback: false,
  status: 'succeeded',
  verdict: 'partly',
  stance: 'wait',
  agrees: false,
  thesis: 'The card layers 12,000 t into a month covered at 71.76% against an 85% target.',
  supporting: [
    { text: 'The top of the range is 16,000 t.', evidence: 'PROPOSED WINDOW · 16,000 t', onData: true },
    { text: 'US ending stocks of 2,345 million bushels look comfortable.', evidence: 'WASDE balance · 2,345', onData: false },
  ],
  risks: ['No WASDE balance in the data.'],
  dissent: 'Waiting risks paying more: the cover of 71.76% sits near the 70% floor.',
  watch: ['The next WASDE'],
  confidence: 'moderate',
  unsupportedCount: 1,
  context: [{ name: 'Recommendations', present: true, asOf: '2026-11-05' }],
  serverAsOf: '2026-11-05',
  tokens: 7_400,
  costUsd: 0.034,
  createdAt: '2026-11-12T12:00:00Z',
  error: null,
  ...over,
})

const USAGE: AssistantUsage = { monthSpendUsd: 0.5, capUsd: 10, model: 'anthropic/claude-sonnet-4.6', fallbackModel: 'google/gemini-2.5-flash', configured: true, state: 'ok' }
/** The month's AI budget used up (the assistant's usage, as GET /ai/assistant/usage reads it). */
const CAPPED: AssistantUsage = { ...USAGE, monthSpendUsd: 10, capUsd: 10, state: 'capped' }
const CAPPED_TEXT = 'The AI budget is used up ($10.00 of $10.00). It resets on the 1st (UTC), or raise the cap in Settings → Assistant.'

/** What GET /ai/assistant/usage answers when the card refetches it (after a billed attempt). */
let usageServed: AssistantUsage = USAGE

function mount(node: ReactNode = <WindowCheck recommendationId={7} action="layer" />, usage: AssistantUsage = USAGE): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  qc.setQueryData(['assistant', 'usage'], usage)
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
  return qc
}

/** The lookup answers `body` for the card's path and the usage `usageServed`; any other path has no fixture. */
const answer = (body: WindowCheckResponse | Record<string, unknown>) =>
  get.mockImplementation(async (path: string) => {
    if (path === PATH) return { data: body }
    if (path === '/ai/assistant/usage') return { data: usageServed }
    throw new Error(`No fixture for ${path}`)
  })
const usageRefetched = () => get.mock.calls.some(([path]) => path === '/ai/assistant/usage')
const region = () => screen.getByRole('region', { name: 'AI window check, recommendation 7' })
const STALE_EMPTY: WindowCheckResponse = { status: 'stale', check: null, estimateUsd: 0.04, model: 'anthropic/claude-sonnet-4.6' }

/** No state of the check takes the status or alert role (the card's outcome line owns status). */
function expectNoLiveRoles() {
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
}

beforeEach(() => {
  get.mockReset()
  post.mockReset()
  usageServed = USAGE
})
afterEach(cleanup)

describe('<WindowCheck />', () => {
  it('without an OpenRouter key: says so with the way to add one and offers no paid button', async () => {
    answer({ status: 'not_configured', missing: ['OPENROUTER_API_KEY'], message: 'The AI analyst needs an OpenRouter API key.' })
    mount()
    const line = await within(region()).findByText(/^AI not configured/)
    // The shared text, word for word, its settings part the link.
    expect(line.textContent).toBe(WINDOW_CHECK_NOT_CONFIGURED_TEXT)
    expect(within(line).getByRole('link', { name: 'Settings → API keys' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('button')).toBeNull()
    expect(region()).toHaveClass('no-print')
    expect(post).not.toHaveBeenCalled()
    expectNoLiveRoles()
  })

  it('a card the check is not offered on: the reason in one muted line, no button', async () => {
    answer({ status: 'ineligible', reason: "the SRA regime sets this line's cover, not the market" })
    mount()
    expect(await within(region()).findByText("Not offered: the SRA regime sets this line's cover, not the market")).toHaveClass('text-muted')
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('before a check: the button with its estimate, no request on mount; a click posts and draws the check (fresh: no Regenerate)', async () => {
    answer(STALE_EMPTY)
    const fresh: WindowCheckResponse = { status: 'fresh', check: check(), cached: false, monthSpendUsd: 0.534, capUsd: 10 }
    post.mockResolvedValue({ data: fresh })
    const qc = mount()
    const button = await screen.findByRole('button', { name: 'Is this window aligned? ≈ $0.04' })
    expect(button).toHaveAttribute('title', 'OpenRouter · anthropic/claude-sonnet-4.6')
    expect(get).toHaveBeenCalledTimes(1)
    expect(post).not.toHaveBeenCalled()
    // What the server's usage reads once the check is billed.
    usageServed = { ...USAGE, monthSpendUsd: 0.534 }
    fireEvent.click(button)
    const r = within(region())
    expect(await r.findByText('Partly aligned')).toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(1)
    const [path, body, opts] = post.mock.calls[0] as [string, unknown, { timeout: number; validateStatus: (s: number) => boolean }]
    expect(path).toBe(PATH)
    expect(body).toEqual({})
    expect(opts.timeout).toBe(120_000)
    expect([200, 402, 500].map(opts.validateStatus)).toEqual([true, true, false])
    // The stance against the card's own action, the thesis and the points, each marked.
    expect(r.getByText(/^AI would wait/)).toHaveTextContent('AI would wait · differs from the card (Layer in)')
    expect(r.getByText(check().thesis)).toBeInTheDocument()
    const points = r.getByRole('list', { name: 'Supporting points' })
    const items = within(points).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('The top of the range is 16,000 t. — PROPOSED WINDOW · 16,000 t in the data')
    expect(items[1]).toHaveTextContent('US ending stocks of 2,345 million bushels look comfortable. — WASDE balance · 2,345 not found in the data')
    expect(r.getByText('No WASDE balance in the data.')).toBeInTheDocument()
    expect(r.getByText('Strongest case against')).toBeInTheDocument()
    expect(r.getByText(check().dissent)).toBeInTheDocument()
    expect(r.getByText('What would change the call')).toBeInTheDocument()
    expect(r.getByText('The next WASDE')).toBeInTheDocument()
    // The footnote: confidence, model, cost, data date, the off-data count and the advisory line.
    expect(r.getByText('confidence moderate')).toBeInTheDocument()
    const foot = r.getByText('claude-sonnet-4.6').parentElement!
    expect(foot).toHaveTextContent('· cost $0.034')
    expect(foot).toHaveTextContent('· data through 05 Nov 2026')
    expect(foot).toHaveTextContent('· 1 not found in the data')
    expect(foot).toHaveTextContent(`· ${WINDOW_CHECK_ADVISORY_TEXT}`)
    // A fresh check offers no Regenerate (A1); the month's spend follows in the assistant's usage, read again after the billed check.
    expect(screen.queryByRole('button')).toBeNull()
    expect(qc.getQueryData<AssistantUsage>(['assistant', 'usage'])).toMatchObject({ monthSpendUsd: 0.534, capUsd: 10 })
    await waitFor(() => expect(usageRefetched()).toBe(true))
    expectNoLiveRoles()
  })

  it('a fresh check from the lookup is drawn without any POST; one that agrees says so', async () => {
    answer({ status: 'fresh', check: check({ verdict: 'aligned', stance: 'layer', agrees: true, fallback: true }), cached: true, monthSpendUsd: 0.5, capUsd: 10 })
    mount()
    const r = within(region())
    expect(await r.findByText('Aligned')).toBeInTheDocument()
    expect(r.getByText(/^AI would layer in/)).toHaveTextContent('AI would layer in · agrees with the card')
    expect(r.getByText('Fallback')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('a stale check is dimmed with “data changed since” and a Regenerate button showing the cost, which posts', async () => {
    answer({ status: 'stale', check: check(), estimateUsd: 0.04, model: 'anthropic/claude-sonnet-4.6' })
    post.mockResolvedValue({ data: { status: 'fresh', check: check({ id: 42, serverAsOf: '2026-11-10', verdict: 'not_aligned' }), cached: false, monthSpendUsd: 0.6, capUsd: 10 } satisfies WindowCheckResponse })
    mount()
    const chip = await within(region()).findByText('Stale · data changed since')
    // The old check is dimmed; its stale chip and Regenerate stay at full strength.
    expect(within(region()).getByText('Partly aligned').closest('.opacity-70')).not.toBeNull()
    expect(chip.closest('.opacity-70')).toBeNull()
    expect(screen.getByRole('button', { name: 'Regenerate ≈ $0.04' }).closest('.opacity-70')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate ≈ $0.04' }))
    expect(await within(region()).findByText('Not aligned')).toBeInTheDocument()
    expect(post).toHaveBeenCalledWith(PATH, {}, expect.objectContaining({ timeout: 120_000 }))
    expect(within(region()).queryByText('Stale · data changed since')).toBeNull()
    expect(within(region()).getByText(/data through 10 Nov 2026/)).toBeInTheDocument()
  })

  it('a failed check says why and offers Regenerate; the capped answer shows its message with the way to Settings', async () => {
    answer(STALE_EMPTY)
    post.mockResolvedValueOnce({ data: { status: 'failed', check: check({ status: 'failed', verdict: null, stance: null, agrees: null, confidence: null, thesis: '', supporting: [], risks: [], dissent: '', watch: [], costUsd: 0.031, error: 'The reply\'s verdict "maybe" is not one of aligned, partly, not_aligned.' }) } satisfies WindowCheckResponse })
    post.mockResolvedValueOnce({ data: { status: 'capped', message: 'The AI budget is used up ($10.00 of $10.00). It resets on the 1st (UTC), or raise the cap in Settings → Assistant.', monthSpendUsd: 10, capUsd: 10 } satisfies WindowCheckResponse })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Is this window aligned\?/ }))
    expect(await within(region()).findByText('The check failed: The reply\'s verdict "maybe" is not one of aligned, partly, not_aligned.')).toHaveClass('text-neg-text')
    expectNoLiveRoles()
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate ≈ $0.04' }))
    expect(await within(region()).findByText(/^The AI budget is used up/)).toHaveClass('text-neg-text')
    expect(within(region()).getByRole('link', { name: 'Settings → Assistant' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('with the month’s AI budget used up before any click: the capped line with the way to Settings in place of the button, and no request', async () => {
    answer(STALE_EMPTY)
    mount(<WindowCheck recommendationId={7} action="layer" />, CAPPED)
    const line = await within(region()).findByText(/^The AI budget is used up/)
    expect(line).toHaveTextContent(CAPPED_TEXT)
    expect(line).toHaveClass('text-neg-text')
    expect(within(line).getByRole('link', { name: 'Settings → Assistant' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).not.toHaveBeenCalled()
    expectNoLiveRoles()
  })

  it('capped with a stale check: the check stays dimmed with its chip and the capped line replaces Regenerate; a fresh check draws no capped line', async () => {
    answer({ status: 'stale', check: check(), estimateUsd: 0.04, model: 'anthropic/claude-sonnet-4.6' })
    mount(<WindowCheck recommendationId={7} action="layer" />, CAPPED)
    const chip = await within(region()).findByText('Stale · data changed since')
    expect(within(region()).getByText('Partly aligned').closest('.opacity-70')).not.toBeNull()
    expect(chip.closest('.opacity-70')).toBeNull()
    const line = within(region()).getByText(/^The AI budget is used up/)
    expect(line).toHaveTextContent(CAPPED_TEXT)
    expect(line.closest('.opacity-70')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    answer({ status: 'fresh', check: check(), cached: true, monthSpendUsd: 10, capUsd: 10 })
    mount(<WindowCheck recommendationId={7} action="layer" />, CAPPED)
    expect(await within(region()).findByText('Partly aligned')).toBeInTheDocument()
    expect(within(region()).queryByText(/^The AI budget is used up/)).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('a click answered capped on a stale check: the check stays dimmed with its chip, the capped line takes Regenerate’s place', async () => {
    answer({ status: 'stale', check: check(), estimateUsd: 0.04, model: 'anthropic/claude-sonnet-4.6' })
    post.mockResolvedValueOnce({ data: { status: 'capped', message: windowCheckCappedMessage(10.02, 10), monthSpendUsd: 10.02, capUsd: 10 } satisfies WindowCheckResponse })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate ≈ $0.04' }))
    const line = await within(region()).findByText(/^The AI budget is used up/)
    expect(line).toHaveTextContent(windowCheckCappedMessage(10.02, 10))
    expect(line.closest('.opacity-70')).toBeNull()
    expect(within(region()).getByText('Stale · data changed since')).toBeInTheDocument()
    expect(within(region()).getByText('Partly aligned').closest('.opacity-70')).not.toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).toHaveBeenCalledTimes(1)
    expectNoLiveRoles()
  })

  it('a click that errors says why and offers the button again — or, once the usage it reads again is capped, the capped line in its place', async () => {
    answer(STALE_EMPTY)
    post.mockRejectedValueOnce(new Error('timeout of 120000ms exceeded'))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Is this window aligned\?/ }))
    expect(await within(region()).findByText('The check could not run: timeout of 120000ms exceeded')).toHaveClass('text-neg-text')
    expect(screen.getByRole('button', { name: 'Is this window aligned? ≈ $0.04' })).toBeInTheDocument()
    await waitFor(() => expect(usageRefetched()).toBe(true))
    cleanup()
    // The same, the server's usage reading capped after the attempt (a timed-out call may still have been billed).
    usageServed = CAPPED
    post.mockRejectedValueOnce(new Error('timeout of 120000ms exceeded'))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Is this window aligned\?/ }))
    expect(await within(region()).findByText('The check could not run: timeout of 120000ms exceeded')).toBeInTheDocument()
    expect(await within(region()).findByText(/^The AI budget is used up/)).toHaveTextContent(CAPPED_TEXT)
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('a failed click reads the usage again; once it reads capped, the capped line replaces Regenerate', async () => {
    answer(STALE_EMPTY)
    post.mockResolvedValueOnce({ data: { status: 'failed', check: check({ status: 'failed', verdict: null, stance: null, agrees: null, confidence: null, thesis: '', supporting: [], risks: [], dissent: '', watch: [], costUsd: 0.4, error: 'OpenRouter HTTP 500' }) } satisfies WindowCheckResponse })
    // What the server's usage reads once the failed attempt is billed.
    usageServed = CAPPED
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Is this window aligned\?/ }))
    expect(await within(region()).findByText('The check failed: OpenRouter HTTP 500')).toBeInTheDocument()
    await waitFor(() => expect(usageRefetched()).toBe(true))
    expect(await within(region()).findByText(/^The AI budget is used up/)).toHaveTextContent(CAPPED_TEXT)
    expect(screen.queryByRole('button')).toBeNull()
    expect(post).toHaveBeenCalledTimes(1)
    expectNoLiveRoles()
  })

  it('after a click answered fresh, the lookup is the source: a later stale lookup shows the chip, the dimmed check and Regenerate', async () => {
    answer(STALE_EMPTY)
    post.mockResolvedValue({ data: { status: 'fresh', check: check(), cached: false, monthSpendUsd: 0.534, capUsd: 10 } satisfies WindowCheckResponse })
    const qc = mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Is this window aligned\?/ }))
    expect(await within(region()).findByText('Partly aligned')).toBeInTheDocument()
    expect(within(region()).queryByText('Stale · data changed since')).toBeNull()
    expect(qc.getQueryData(['procurement', 'window-check', 7])).toMatchObject({ status: 'fresh', check: { id: 41 } })
    // The data move on: the next lookup (a module write or a refocus refetches it) answers stale with that check.
    answer({ status: 'stale', check: check(), estimateUsd: 0.04, model: 'anthropic/claude-sonnet-4.6' })
    await qc.invalidateQueries({ queryKey: ['procurement', 'window-check', 7] })
    const chip = await within(region()).findByText('Stale · data changed since')
    expect(chip.closest('.opacity-70')).toBeNull()
    expect(within(region()).getByText('Partly aligned').closest('.opacity-70')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Regenerate ≈ $0.04' })).toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('in a later month’s closed row the lookup waits until the row is opened', async () => {
    answer(STALE_EMPTY)
    mount(
      <details data-testid="row">
        <summary>Mar ’27</summary>
        <div>
          <WindowCheck recommendationId={7} />
        </div>
      </details>,
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(get).not.toHaveBeenCalled()
    const row = screen.getByTestId('row') as HTMLDetailsElement
    row.open = true
    fireEvent(row, new Event('toggle'))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('button', { name: 'Is this window aligned? ≈ $0.04' })).toBeInTheDocument()
  })

  it('an answer it does not know draws nothing but its label; a failed lookup says so in a muted line', async () => {
    answer({ status: 'something_else' })
    mount()
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    expect(region()).toHaveTextContent(/^AI window check$/)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    get.mockReset()
    get.mockRejectedValue(new Error('Network Error'))
    mount()
    expect(await within(region()).findByText('The window check is unavailable: Network Error')).toHaveClass('text-muted')
    expectNoLiveRoles()
  })
})
