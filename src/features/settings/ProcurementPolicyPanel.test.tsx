// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { DEFAULT_POLICY } from '@shared/procurement'
import type { PolicyView } from '@shared/procurement-views'
import { fmtDate } from '../../design/format'
import fixture from '../procurement/__fixtures__/smc-demo.json'
import { draftOf, isDirty, isPolicyView, policyOf } from './procurement-policy'

const get = vi.fn()
const put = vi.fn()
const post = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a), post: (...a: unknown[]) => post(...a), delete: vi.fn() } }))

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn'] as AssetId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

import { ProcurementPolicyPanel } from './ProcurementPolicyPanel'

/** The served policy: the fixture's Book policy view, which is DEFAULT_POLICY with limits at the 63.65 budget rate. */
const view = fixture['/views/book'].policy as unknown as PolicyView

const axiosError = (status: number, data: unknown) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data } })

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ProcurementPolicyPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const limitInput = (persona: string, ladder: 'physical' | 'derivative') =>
  screen.getByLabelText(`${persona} · ${ladder === 'physical' ? 'Physical procurement authority' : 'Derivative and FX authority'} (PHP)`)

describe('procurement-policy (PURE)', () => {
  it('maps the stored policy to string drafts and back without touching what the form does not edit', () => {
    const draft = draftOf(DEFAULT_POLICY)
    expect(draft.limits.physical).toEqual({ desk: '0', head_procurement: '320000000', treasury: '0', cfo: '1600000000', risk_committee: '' })
    expect(draft.rules).toEqual({ timeTriggerBizDays: '10', valuePctBuy: '30', valuePctRestrict: '80', programmaticShare: '60', originMaxShare: '60', marginStressMaxOfFacility: '50', budgetAtRiskMax: '20' })
    expect(draft.ceilings).toEqual({ milling_wheat: '20', feed_wheat: '20', soymeal: '20', corn: '25' })
    expect(isDirty(DEFAULT_POLICY, draft)).toBe(false)
    expect(isDirty(DEFAULT_POLICY, { ...draft, note: 'just a note' })).toBe(false)
    const r = policyOf(DEFAULT_POLICY, draft)
    expect(r.ok && r.policy).toEqual(DEFAULT_POLICY)
    const edited = policyOf(DEFAULT_POLICY, { ...draft, limits: { ...draft.limits, derivative: { ...draft.limits.derivative, treasury: '' } }, rules: { ...draft.rules, programmaticShare: '55' } })
    expect(edited.ok && edited.policy.doa.derivativePhp.treasury).toBeNull()
    expect(edited.ok && edited.policy.hardRules.programmaticShare).toBe(0.55)
    expect(policyOf(DEFAULT_POLICY, { ...draft, rules: { ...draft.rules, timeTriggerBizDays: 'ten' } })).toEqual({ ok: false, error: 'Time trigger (business days): enter a number' })
  })

  it('names a field by its accessible name, refuses a fractional day count, and calls a cosmetic edit clean', () => {
    const draft = draftOf(DEFAULT_POLICY)
    expect(policyOf(DEFAULT_POLICY, { ...draft, limits: { ...draft.limits, physical: { ...draft.limits.physical, cfo: 'abc' } } })).toEqual({ ok: false, error: 'CFO · Physical procurement authority (PHP): enter a number' })
    expect(policyOf(DEFAULT_POLICY, { ...draft, ceilings: { ...draft.ceilings, corn: '' } })).toEqual({ ok: false, error: 'Yellow corn hedge ceiling (%): enter a number' })
    expect(policyOf(DEFAULT_POLICY, { ...draft, rules: { ...draft.rules, timeTriggerBizDays: '10.5' } })).toEqual({ ok: false, error: 'Time trigger (business days): enter a whole number' })
    expect(isDirty(DEFAULT_POLICY, { ...draft, rules: { ...draft.rules, programmaticShare: '60.0' } })).toBe(false)
    expect(isDirty(DEFAULT_POLICY, { ...draft, limits: { ...draft.limits, physical: { ...draft.limits.physical, cfo: '1600000000.0' } } })).toBe(false)
    expect(isDirty(DEFAULT_POLICY, { ...draft, rules: { ...draft.rules, programmaticShare: '60.5' } })).toBe(true)
    expect(isDirty(DEFAULT_POLICY, { ...draft, rules: { ...draft.rules, timeTriggerBizDays: 'ten' } })).toBe(true)
  })

  it('recognises a policy view and rejects any other 200 body', () => {
    expect(isPolicyView(view)).toBe(true)
    expect(isPolicyView({ status: 'not_configured', missing: ['X'], message: 'nope' })).toBe(false)
    expect(isPolicyView({})).toBe(false)
    expect(isPolicyView(null)).toBe(false)
    expect(isPolicyView({ ...view, policy: null })).toBe(false)
  })
})

describe('ProcurementPolicyPanel', () => {
  beforeEach(() => {
    get.mockReset()
    put.mockReset()
    post.mockReset()
    modules.enabled = ['fund', 'procurement']
    get.mockResolvedValue({ data: view })
  })

  it('renders the stored limits in pesos with their USD equivalents at the budget rate, the ceilings with their basis and the hard rules', async () => {
    mount()
    expect(await screen.findByText('Procurement policy')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/procurement/policy')
    expect(await screen.findByText(`proc_policy_versions · v1 set ${fmtDate(view.setAt)} by ${view.setBy}`)).toBeInTheDocument()
    expect(limitInput('Head of Procurement', 'physical')).toHaveValue(320_000_000)
    expect(limitInput('Treasury', 'derivative')).toHaveValue(320_000_000)
    expect(limitInput('Risk Committee', 'physical')).toHaveValue(null)
    const table = screen.getByRole('table', { name: 'Delegation-of-authority limits' })
    const row = (persona: string) => within(table).getByRole('row', { name: new RegExp(persona) })
    expect(within(row('Head of Procurement')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['', '$5M', '', 'no authority'])
    expect(within(row('CFO')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['', '$25.1M', '', '$25.1M'])
    expect(within(row('Risk Committee')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['', 'unlimited', '', 'unlimited'])
    expect(screen.getByText(/63\.65 ₱\/\$/)).toBeInTheDocument()
    expect(screen.getAllByText('Hedge ceiling (disclosed)')).toHaveLength(3)
    expect(screen.getByText('Proposal')).toHaveAttribute('title', expect.stringContaining('Not disclosed by SMFB'))
    expect(screen.getByLabelText('Yellow corn hedge ceiling (%)')).toHaveValue(25)
    expect(screen.getByLabelText('Time trigger (business days)')).toHaveValue(10)
    expect(screen.getByLabelText('Programmatic share (%)')).toHaveValue(60)
    expect(screen.getByText('P10 cap · always on')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save policy' })).toBeDisabled()
  })

  it('posts the whole policy with the edited limit through PUT /policy and reports the new version', async () => {
    put.mockResolvedValue({ data: { ...view, version: 2 } })
    mount()
    const cfo = await screen.findByLabelText('CFO · Physical procurement authority (PHP)')
    fireEvent.change(cfo, { target: { value: '2000000000' } })
    expect(within(screen.getByRole('row', { name: /CFO/ })).getAllByRole('cell')[1]).toHaveTextContent('$31.4M')
    fireEvent.change(screen.getByLabelText('Version note'), { target: { value: 'Raise the CFO ceiling' } })
    const save = screen.getByRole('button', { name: 'Save policy' })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    const [path, body] = put.mock.calls[0] as [string, { policy: typeof DEFAULT_POLICY; note?: string }]
    expect(path).toBe('/procurement/policy')
    expect(body.note).toBe('Raise the CFO ceiling')
    expect(body.policy.doa.physicalPhp).toEqual({ ...DEFAULT_POLICY.doa.physicalPhp, cfo: 2_000_000_000 })
    expect(body.policy.doa.derivativePhp).toEqual(DEFAULT_POLICY.doa.derivativePhp)
    expect(body.policy.hardRules).toEqual(DEFAULT_POLICY.hardRules)
    expect(body.policy.ladder).toEqual(DEFAULT_POLICY.ladder)
    expect(body.policy.hedgeCeilingPct).toEqual(DEFAULT_POLICY.hedgeCeilingPct)
    expect(await screen.findByText('Saved as policy v2')).toBeInTheDocument()
  })

  it('shows the refusal when the admin PIN is cancelled (the interceptor rejects with the 401 body) and the zod issues of a 400', async () => {
    put.mockRejectedValueOnce(axiosError(401, { error: 'admin_required', pinSet: true }))
    mount()
    fireEvent.change(await screen.findByLabelText('Time trigger (business days)'), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save policy' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin PIN required')
    expect(put).toHaveBeenCalledTimes(1)
    put.mockRejectedValueOnce(axiosError(400, { error: 'invalid', issues: [{ path: 'policy.hardRules.timeTriggerBizDays', message: 'Too big: expected number to be <=30' }] }))
    fireEvent.click(screen.getByRole('button', { name: 'Save policy' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/policy\.hardRules\.timeTriggerBizDays: Too big/)).toBeInTheDocument()
  })

  it('builds budgets from the strip for a fiscal year and names the skipped lines; writes one plan volume for a buying business unit', async () => {
    post.mockResolvedValue({
      data: {
        rows: [{ id: 'B-2027-v2-corn-2027-01', fiscalYear: 2027, version: 2, commodity: 'corn', month: '2027-01', budgetUsdT: 300, budgetPhpT: 19_000, fxAssumption: 63.65, components: null, setAt: '2026-11-10', setBy: 'admin', tag: 'live' }],
        skipped: [{ commodity: 'ethanol', months: ['2027-01', '2027-02'], reason: 'no reference price' }],
      },
    })
    put.mockResolvedValue({ data: { written: 1, auditId: 42 } })
    mount()
    const fy = await screen.findByLabelText('Fiscal year')
    fireEvent.change(fy, { target: { value: '2027' } })
    fireEvent.click(screen.getByRole('button', { name: 'Build budgets' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/budgets/from-strip', { fiscalYear: 2027 }))
    expect(await screen.findByText(/budget rows for FY2027 v2/)).toBeInTheDocument()
    expect(screen.getByText(/Ethanol \(bought-in, Ginebra\): 2 months skipped — no reference price/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Line'), { target: { value: 'milling_wheat' } })
    const bu = screen.getByLabelText('Business unit') as HTMLSelectElement
    expect([...bu.options].map((o) => o.value)).toEqual(['smmi'])
    expect(screen.getByRole('button', { name: 'Save plan volume' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2027-03' } })
    fireEvent.change(screen.getByLabelText('P50 (tonnes)'), { target: { value: '52000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan volume' }))
    await waitFor(() => expect(put).toHaveBeenCalledWith('/procurement/requirements/plan', { entries: [{ entityId: 'smmi', commodity: 'milling_wheat', month: '2027-03', p50: 52_000 }], scenario: 'base' }))
    expect(await screen.findByText(/Written 1 plan row · audit #42/)).toBeInTheDocument()
  })

  it('caps the inputs under the primitive’s full width, steps the time trigger by whole days and marks the budget rate Modeled in the footer and beside the rate', async () => {
    mount()
    const cfo = await screen.findByLabelText('CFO · Physical procurement authority (PHP)')
    expect(cfo).toHaveClass('w-full', 'max-w-36')
    expect(cfo).not.toHaveClass('w-36')
    const corn = screen.getByLabelText('Yellow corn hedge ceiling (%)')
    expect(corn).toHaveClass('w-full', 'max-w-20')
    expect(corn).not.toHaveClass('w-20')
    expect(screen.getByLabelText('Time trigger (business days)')).toHaveAttribute('step', '1')
    expect(screen.getByLabelText('Programmatic share (%)')).toHaveAttribute('step', 'any')
    expect(screen.getAllByText('Modeled')).toHaveLength(2)
  })

  it('treats a cosmetic edit as clean; a fractional time trigger fails the input’s own validity (the click never submits) and, past that, the form names the field', async () => {
    mount()
    const cfo = await screen.findByLabelText('CFO · Physical procurement authority (PHP)')
    fireEvent.change(cfo, { target: { value: '1600000000.0' } })
    expect(screen.getByRole('button', { name: 'Save policy' })).toBeDisabled()
    const trigger = screen.getByLabelText('Time trigger (business days)')
    fireEvent.change(trigger, { target: { value: '10.5' } })
    expect(trigger).toBeInvalid()
    const save = screen.getByRole('button', { name: 'Save policy' })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(put).not.toHaveBeenCalled()
    // the same draft submitted past the browser's validation (a programmatic submit) is refused by the form itself
    fireEvent.submit(trigger.closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('Time trigger (business days): enter a whole number')
    expect(put).not.toHaveBeenCalled()
  })

  it('renders a one-line empty state when no line carries a ceiling', async () => {
    get.mockResolvedValue({ data: { ...view, policy: { ...view.policy, hedgeCeilingPct: {} } } })
    mount()
    expect(await screen.findByText('No hedge ceiling is set for any line.')).toBeInTheDocument()
    expect(screen.queryAllByRole('spinbutton', { name: /hedge ceiling/ })).toHaveLength(0)
  })

  it('shows the not-configured state or a refusal for a 200 body that is not a policy view, instead of throwing', async () => {
    get.mockResolvedValue({ data: { status: 'not_configured', missing: ['X'], message: 'nope' } })
    mount()
    expect(await screen.findByText('Integration not configured')).toBeInTheDocument()
    expect(screen.getByText('nope')).toBeInTheDocument()
    cleanup()
    get.mockResolvedValue({ data: {} })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('The server answered without a policy')
    expect(screen.queryByRole('button', { name: 'Save policy' })).toBeNull()
  })

  it('renders nothing and fetches nothing when the module is off', () => {
    modules.enabled = ['fund']
    const { container } = mount()
    expect(container).toBeEmptyDOMElement()
    expect(get).not.toHaveBeenCalled()
  })
})
