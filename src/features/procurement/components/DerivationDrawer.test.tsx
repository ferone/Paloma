// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Derivation, Persona } from '@shared/procurement'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationProvider } from './derivation-context'
import { DerivationDrawer } from './DerivationDrawer'
import { ModeledFigure } from './ModeledFigure'
import { isDerivation, overrideKind, placeholderFor } from './units'

const get = vi.fn()
const post = vi.fn()
const del = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: (...a: unknown[]) => del(...a), put: vi.fn() } }))

// The fixture's 12-month aggregate is served under the id the live BFF uses for a modeled month: its requirement anchor.
const ANCHOR = 'req:corn:bmeg:2026-11'
const base: Derivation = { ...(fixture['/derivations/req_corn_12m'] as unknown as Derivation), id: ANCHOR }
const overridden: Derivation = { ...base, override: { value: 1_250_000, at: '2026-11-10T08:00:00.000Z', note: 'Mill plan FY2027', persona: 'cfo' } }
const fxBudget = fixture['/derivations/fx_budget_rate'] as unknown as Derivation

/** The derivation the mocked API serves: the POST flips it to the overridden one, the DELETE back. */
let served: unknown = base

function mount(persona: Persona = 'cfo', derivationId = ANCHOR, value = '1,080,000 t') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const tree = (p: Persona) => (
    <QueryClientProvider client={qc}>
      <DerivationProvider>
        <p>
          Corn 12 m <ModeledFigure value={value} state="modeled" derivationId={derivationId} />
        </p>
        <DerivationDrawer persona={p} />
      </DerivationProvider>
    </QueryClientProvider>
  )
  const r = render(tree(persona))
  return { ...r, setPersona: (p: Persona) => r.rerender(tree(p)) }
}

async function openDrawer(persona: Persona = 'cfo') {
  const mounted = mount(persona)
  const figure = screen.getByRole('button', { name: '1,080,000 t' })
  expect(figure).toHaveAttribute('aria-haspopup', 'dialog')
  figure.focus()
  fireEvent.click(figure)
  return { ...mounted, dialog: await screen.findByRole('dialog', { name: base.label }) }
}

/** The headline section (value, state chip, override note): the forecast-band paragraph carries its own Modeled chip. */
const headline = (dialog: HTMLElement) => within(dialog.querySelector('section') as HTMLElement)

describe('units (PURE)', () => {
  it('mirrors the server override target rule, builds the placeholder at the unit precision and recognises a derivation body', () => {
    expect(overrideKind('req:corn:bmeg:2026-11')).toBe('requirement')
    expect(overrideKind('coef:feed_total_mt')).toBe('coefficient')
    expect(overrideKind('fx_budget_rate')).toBeNull()
    expect(overrideKind('req_corn_12m')).toBeNull()
    expect(placeholderFor(1_080_000, 't')).toBe('1,080,000')
    expect(placeholderFor(63.65, '₱/$')).toBe('63.65')
    expect(placeholderFor(2.7, 'Mt')).toBe('2.70')
    expect(placeholderFor(0.4, 'share')).toBe('0.400')
    expect(placeholderFor(87.6, 'USD/t')).toBe('87.6')
    expect(placeholderFor(21_944.4, 'PHP/t')).toBe('21,944')
    expect(placeholderFor(null, 't')).toBe('')
    expect(isDerivation(base)).toBe(true)
    expect(isDerivation({ status: 'not_configured', missing: ['X'], message: 'm' })).toBe(false)
    expect(isDerivation(null)).toBe(false)
  })
})

describe('DerivationDrawer', () => {
  beforeEach(() => {
    get.mockReset()
    post.mockReset()
    del.mockReset()
    served = base
    get.mockImplementation(async () => ({ data: served }))
    post.mockImplementation(async () => {
      served = overridden
      return { data: { kind: 'requirement', target: ANCHOR, derivation: overridden, auditId: 9, recomputed: ['requirements', 'coverage', 'cfar'] } }
    })
    del.mockImplementation(async () => {
      served = base
      return { data: { kind: 'requirement', target: ANCHOR, derivation: base, auditId: 10, recomputed: ['requirements', 'coverage', 'cfar'] } }
    })
  })

  it('opens from a ModeledFigure, fetches the derivation and shows the value, formula, anchored inputs with tier chips, sources, the scale prior and the Ask SMC question', async () => {
    const { dialog } = await openDrawer()
    expect(get).toHaveBeenCalledWith(`/procurement/derivations/${encodeURIComponent(ANCHOR)}`)
    expect(headline(dialog).getByText('1,080,000 t', { selector: 'div' })).toBeInTheDocument()
    expect(headline(dialog).getByText('Modeled')).toBeInTheDocument()
    expect(within(dialog).getByText(/range 760,000 t – 1,490,000 t/)).toBeInTheDocument()
    expect(within(dialog).getByText(base.formula, { selector: 'code' })).toBeInTheDocument()
    const inputs = within(dialog).getByRole('table', { name: 'Derivation inputs' })
    expect(within(inputs).getAllByRole('row')).toHaveLength(1 + base.inputs.length)
    expect(within(inputs).getByText('feed_total_mt')).toBeInTheDocument()
    expect(within(inputs).getByText('2.70 Mt')).toBeInTheDocument()
    expect(within(inputs).getAllByText('C', { selector: 'span' })).toHaveLength(2)
    expect(within(inputs).getAllByText('A', { selector: 'span' })).toHaveLength(2)
    expect(within(inputs).getAllByRole('link', { name: /USDA GAIN RP2025-0017/ })[0]).toHaveAttribute('href', expect.stringContaining('apps.fas.usda.gov'))
    expect(within(dialog).getByText('Ask SMC')).toBeInTheDocument()
    expect(within(dialog).getByText(base.askSmcQuestion!)).toBeInTheDocument()
    expect(within(dialog).getByText(/Feed 2.1–3.3 Mt × corn share 36–45 %/)).toBeInTheDocument()
    expect(within(dialog).getByText(/±5% at 1 month → ±20% at 12 → ±30% at 24/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Derivation · tier C · Analyst estimate/)).toBeInTheDocument()
    expect(dialog).toHaveAttribute('aria-describedby')
    // the placeholder is the figure at its unit's precision, not rounded to whole units
    expect(within(dialog).getByLabelText('Client figure')).toHaveAttribute('placeholder', '1,080,000')
  })

  it('posts the hub override body for the CFO, flips the chip to Client figure and offers a revert that flips it back', async () => {
    const { dialog } = await openDrawer()
    expect(within(dialog).queryByRole('button', { name: 'Revert to modeled' })).toBeNull()
    const submit = within(dialog).getByRole('button', { name: 'Use this as the client figure' })
    expect(submit).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Client figure'), { target: { value: '1250000' } })
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: 'Mill plan FY2027' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post).toHaveBeenCalledWith('/procurement/overrides', { kind: 'requirement', target: ANCHOR, value: 1_250_000, note: 'Mill plan FY2027' })
    expect(await headline(dialog).findByText('Client figure', { selector: 'span' })).toBeInTheDocument()
    expect(headline(dialog).getByText('1,250,000 t', { selector: 'div' })).toBeInTheDocument()
    expect(within(dialog).getByText(/Client figure entered 10 Nov 2026 by CFO — Mill plan FY2027\. Modeled value 1,080,000 t\./)).toBeInTheDocument()
    const revert = within(dialog).getByRole('button', { name: 'Revert to modeled' })
    fireEvent.click(revert)
    await waitFor(() => expect(del).toHaveBeenCalledWith(`/procurement/overrides/${encodeURIComponent(ANCHOR)}`))
    expect(await headline(dialog).findByText('Modeled', { selector: 'span' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Revert to modeled' })).toBeNull()
  })

  it('reads the Modeled chip as a coefficient override for coef: ids, places the figure at its precision and surfaces the server refusal as a sentence', async () => {
    served = { ...base, id: 'coef:feed_total_mt', label: 'Total feed produced', value: 2.7, unit: 'Mt', low: 2.1, high: 3.3, scalePrior: null, horizonBand: null }
    post.mockImplementation(async () => {
      throw { isAxiosError: true, message: 'Request failed with status code 403', response: { status: 403, data: { error: 'persona_not_allowed' } } }
    })
    mount('cfo', 'coef:feed_total_mt', '2.7 Mt')
    fireEvent.click(screen.getByRole('button', { name: '2.7 Mt' }))
    const dialog = await screen.findByRole('dialog', { name: 'Total feed produced' })
    expect(within(dialog).getByLabelText('Client figure')).toHaveAttribute('placeholder', '2.70')
    fireEvent.change(within(dialog).getByLabelText('Client figure'), { target: { value: '3.1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this as the client figure' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/overrides', { kind: 'coefficient', target: 'coef:feed_total_mt', value: 3.1, note: null }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This persona may not perform that action')
    expect(within(dialog).getByText('Modeled')).toBeInTheDocument()
  })

  it('offers no client-figure form for a figure derived from other inputs (the budget FX rate), whatever the persona, and says why', async () => {
    served = fxBudget
    mount('cfo', 'fx_budget_rate', '63.65 ₱/$')
    fireEvent.click(screen.getByRole('button', { name: '63.65 ₱/$' }))
    const dialog = await screen.findByRole('dialog', { name: fxBudget.label })
    expect(within(dialog).getByText(fxBudget.formula, { selector: 'code' })).toBeInTheDocument()
    expect(within(dialog).getByRole('table', { name: 'Derivation inputs' })).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Client figure')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Use this as the client figure' })).toBeNull()
    expect(within(dialog).getByText(/Derived figure — it follows from the inputs above, so there is no client figure to enter here/)).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it('disables the override form for the desk with the sentence, re-enables it when the persona switches to the CFO, and closes on Escape', async () => {
    const { dialog, setPersona } = await openDrawer('desk')
    expect(within(dialog).getByLabelText('Client figure')).toBeDisabled()
    expect(within(dialog).getByLabelText('Note')).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Use this as the client figure' })).toBeDisabled()
    expect(within(dialog).getByText(/Only the CFO or the Head of Procurement may enter a client figure · demo persona: Desk \(buyer\)/)).toBeInTheDocument()
    expect(within(dialog).getByText(base.formula, { selector: 'code' })).toBeInTheDocument()
    // the persona is a prop of the drawer: a switch while it is open re-renders the form
    setPersona('cfo')
    expect(within(dialog).getByLabelText('Client figure')).toBeEnabled()
    expect(within(dialog).getByText(/Entered as CFO · persona-stamped and audited, no PIN/)).toBeInTheDocument()
    setPersona('desk')
    expect(within(dialog).getByLabelText('Client figure')).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1,080,000 t' }))
  })

  it('publishes the derivation it shows to the assistant while open, a client figure once entered, and nothing before it loads or once closed (A11)', async () => {
    const registry = createRegistry()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    let land: (v: { data: unknown }) => void = () => {}
    get.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)))
    render(
      <QueryClientProvider client={qc}>
        <AssistantCtx.Provider value={{ isOpen: false, open() {}, close() {}, toggle() {}, registry }}>
          <DerivationProvider>
            <ModeledFigure value="1,080,000 t" state="modeled" derivationId={ANCHOR} />
            <DerivationDrawer persona="cfo" />
          </DerivationProvider>
        </AssistantCtx.Provider>
      </QueryClientProvider>,
    )
    expect(registry.getSnapshot()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '1,080,000 t' }))
    // open but still loading: nothing to read yet
    await screen.findByRole('dialog', { name: 'Loading derivation…' })
    expect(registry.getSnapshot()).toEqual([])
    land({ data: base })
    const dialog = await screen.findByRole('dialog', { name: base.label })
    await waitFor(() => expect(registry.getSnapshot().map((e) => [e.layer, e.label])).toEqual([['page', `Derivation open — ${base.label}`]]))
    const first = registry.getSnapshot()[0].summary
    expect(first).toContain('the figure the user opened (the label above): 1,080,000 t MODELED (range 760,000 t – 1,490,000 t); tier C (Analyst estimate).')
    expect(first).toContain(`Formula: ${base.formula.replace(/\s+/g, ' ').trim().slice(0, 40)}`)
    expect(first).toContain('Forecast band (defines P10 / P90): ±5% at 1 month → ±20% at 12 → ±30% at 24.')
    // a client figure entered in the drawer reaches the assistant with the figure on screen
    fireEvent.change(within(dialog).getByLabelText('Client figure'), { target: { value: '1250000' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this as the client figure' }))
    await waitFor(() => expect(registry.getSnapshot()[0].summary).toContain('1,250,000 t CLIENT FIGURE'))
    expect(registry.getSnapshot()[0].summary).toContain('Client figure entered 2026-11-10 by CFO (Mill plan FY2027); modeled value 1,080,000 t.')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(registry.getSnapshot()).toEqual([])
  })

  it('shows the API refusal instead of a figure when the derivation cannot be fetched', async () => {
    get.mockImplementation(async () => {
      throw { isAxiosError: true, message: 'Request failed with status code 404', response: { status: 404, data: { error: 'not_found', message: `derivation ${ANCHOR} not found` } } }
    })
    mount()
    fireEvent.click(screen.getByRole('button', { name: '1,080,000 t' }))
    const dialog = await screen.findByRole('dialog', { name: 'Derivation unavailable' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(`derivation ${ANCHOR} not found`)
    expect(within(dialog).queryByRole('button', { name: 'Use this as the client figure' })).toBeNull()
  })

  it('keeps the drawer alive when a 200 body is not a derivation: the body message, a retry, no form', async () => {
    served = { status: 'not_configured', missing: ['X_KEY'], message: 'Derivations need X_KEY' }
    mount()
    fireEvent.click(screen.getByRole('button', { name: '1,080,000 t' }))
    const dialog = await screen.findByRole('dialog', { name: 'Derivation unavailable' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Derivations need X_KEY')
    expect(within(dialog).queryByLabelText('Client figure')).toBeNull()
    served = base
    fireEvent.click(within(dialog).getByRole('button', { name: /retry/i }))
    expect(await screen.findByRole('dialog', { name: base.label })).toBeInTheDocument()
  })
})

describe('ModeledFigure', () => {
  it('is a native, focusable button with aria-haspopup when it owns a derivation, and plain text with the state chip otherwise', () => {
    const qc = new QueryClient()
    render(
      <QueryClientProvider client={qc}>
        <DerivationProvider>
          <ModeledFigure value="620,000 t" state="client" derivationId="req:milling_wheat:smmi:2027-03" />
          <ModeledFigure value="3,160,000 t" state="actual" derivationId={null} />
        </DerivationProvider>
      </QueryClientProvider>,
    )
    const button = screen.getByRole('button', { name: '620,000 t' })
    expect(button.tagName).toBe('BUTTON')
    button.focus()
    expect(document.activeElement).toBe(button)
    expect(screen.getByText('Client figure')).toBeInTheDocument()
    expect(screen.getByText('Actual')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '3,160,000 t' })).toBeNull()
    expect(screen.getByText('3,160,000 t')).toBeInTheDocument()
  })

  it('fails loudly outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<ModeledFigure value="x" state="modeled" derivationId="req:corn:bmeg:2026-11" />)).toThrow(/inside <DerivationProvider>/)
    spy.mockRestore()
  })
})
