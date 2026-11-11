import { describe, expect, it, vi } from 'vitest'
import { approvalFromRecommendationSchema } from '@shared/procurement'
import { api } from '../../api/client'
import { postRecommendation, procErrorMessage, procKeys } from './api'

vi.mock('../../api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

// An axios rejection as the interceptor chain delivers it: `response.data` holds the server body.
const axiosError = (status: number, data: unknown) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data } })

describe('procErrorMessage', () => {
  it('maps every ProcErrorBody variant', () => {
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'cfo', limitPhp: 320_000_000, limitUsd: null, ladder: 'physical' }))).toBe(
      'Exceeds the physical procurement authority limit of ₱320M — requires CFO',
    )
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'cfo', limitPhp: 320_000_000, limitUsd: 5_027_494, ladder: 'derivative' }))).toBe(
      'Exceeds the derivative and FX authority limit of ₱320M (≈ $5M) — requires CFO',
    )
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'risk_committee', limitPhp: 1_600_000_000, limitUsd: 25_137_470, ladder: 'physical' }))).toBe(
      'Exceeds the physical procurement authority limit of ₱1.6B (≈ $25.1M) — requires Risk Committee',
    )
    expect(procErrorMessage(axiosError(403, { error: 'maker_checker' }))).toBe('The approver must differ from the maker (maker-checker)')
    expect(procErrorMessage(axiosError(409, { error: 'invalid_transition', from: 'executed', action: 'approve' }))).toBe('Cannot approve an executed item')
    expect(procErrorMessage(axiosError(409, { error: 'invalid_transition', from: 'draft', action: 'execute' }))).toBe('Cannot execute a draft item')
    expect(procErrorMessage(axiosError(403, { error: 'persona_not_allowed' }))).toBe('This persona may not perform that action')
    expect(procErrorMessage(axiosError(400, { error: 'invalid_persona', allowed: ['desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee'] }))).toBe(
      'Unknown persona; allowed: desk, head_procurement, treasury, cfo, risk_committee',
    )
    expect(procErrorMessage(axiosError(422, { error: 'no_reference_price', message: 'Ethanol has no free reference price' }))).toBe('Ethanol has no free reference price')
    expect(procErrorMessage(axiosError(403, { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' }))).toBe(
      'Commodity Procurement is switched off in Settings → Modules',
    )
    expect(procErrorMessage(axiosError(403, { status: 'module_disabled', module: 'procurement' }))).toBe('Commodity Procurement is switched off in Settings → Modules')
  })

  it('reads a zero limit as no authority on the ladder and a null limit as unlimited (no peso amount), per the hub DoaPolicy', () => {
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'head_procurement', limitPhp: 0, limitUsd: 0, ladder: 'physical' }))).toBe(
      'No physical procurement authority for this persona — requires Head of Procurement',
    )
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'treasury', limitPhp: 0, limitUsd: null, ladder: 'derivative' }))).toBe(
      'No derivative and FX authority for this persona — requires Treasury',
    )
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'risk_committee', limitPhp: null, limitUsd: null, ladder: 'physical' }))).toBe(
      'Exceeds the physical procurement authority limit — requires Risk Committee',
    )
    // A server that omits the USD figure still gets the peso message.
    expect(procErrorMessage(axiosError(403, { error: 'doa_exceeded', requiredTier: 'cfo', limitPhp: 320_000_000, ladder: 'physical' }))).toBe(
      'Exceeds the physical procurement authority limit of ₱320M — requires CFO',
    )
  })

  it('reads a zod 400 as its issues, path first', () => {
    expect(
      procErrorMessage(
        axiosError(400, {
          error: 'invalid',
          issues: [
            { path: 'policy.hardRules.timeTriggerBizDays', message: 'Too big: expected number to be <=30' },
            { path: '', message: 'minPct ≤ targetPct ≤ maxPct' },
          ],
        }),
      ),
    ).toBe('policy.hardRules.timeTriggerBizDays: Too big: expected number to be <=30; minPct ≤ targetPct ≤ maxPct')
    expect(procErrorMessage(axiosError(400, { error: 'invalid', issues: [] }))).toBe('invalid')
  })

  it('falls back to the server message, then the error code, then the axios message, then a generic one', () => {
    expect(procErrorMessage(axiosError(400, { error: 'invalid', message: 'month must be YYYY-MM' }))).toBe('month must be YYYY-MM')
    expect(procErrorMessage(axiosError(401, { error: 'admin_required', pinSet: true }))).toBe('Admin PIN required')
    expect(procErrorMessage(axiosError(500, { error: 'boom' }))).toBe('boom')
    expect(procErrorMessage(axiosError(502, 'Bad gateway'))).toBe('Request failed with status code 502')
    expect(procErrorMessage(new Error('Network Error'))).toBe('Network Error')
    expect(procErrorMessage(null)).toBe('Request failed')
    expect(procErrorMessage({})).toBe('Request failed')
  })
})

describe('postRecommendation', () => {
  it('posts { recommendationId, note } to /procurement/approvals/from-recommendation, a body the hub schema accepts as is', async () => {
    const row = { id: 8, state: 'submitted' }
    vi.mocked(api.post).mockResolvedValueOnce({ data: row })
    const body = { recommendationId: 101, note: 'Layer 1 of 3' }
    await expect(postRecommendation(body)).resolves.toEqual(row)
    expect(api.post).toHaveBeenCalledWith('/procurement/approvals/from-recommendation', body)
    expect(approvalFromRecommendationSchema.parse(body)).toEqual(body)
    expect(approvalFromRecommendationSchema.parse({ recommendationId: 101 })).toEqual({ recommendationId: 101, note: null })
    expect(approvalFromRecommendationSchema.safeParse({ recommendationId: 101, persona: 'desk' }).success).toBe(true)
    expect(approvalFromRecommendationSchema.safeParse({ recommendationId: 'x' }).success).toBe(false)
  })
})

describe('procKeys', () => {
  it('prefixes every key with procurement and keys the strategy view by asset, origin and fx', () => {
    const keys = [
      procKeys.all,
      procKeys.meta(),
      procKeys.overview(),
      procKeys.requirements('corn'),
      procKeys.outlook('barley'),
      procKeys.strategy('corn', 'US', 'budget'),
      procKeys.book(),
      procKeys.report(),
      procKeys.derivation('req_corn_12m'),
      procKeys.derivation(null),
      procKeys.policy(),
      procKeys.coverage('wheat'),
      procKeys.landedCost({ commodity: 'corn', origin: 'US', month: '2027-03' }),
      procKeys.landedCost(null),
      procKeys.approvals(),
      procKeys.audit(),
    ]
    for (const k of keys) expect(k[0]).toBe('procurement')
    expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(keys.length)
    expect(procKeys.strategy('corn', 'US', 'budget')).toEqual(['procurement', 'views', 'strategy', 'corn', 'US', 'budget'])
    expect(procKeys.strategy('corn', null, 'spot')).not.toEqual(procKeys.strategy('corn', 'US', 'spot'))
    expect(procKeys.strategy('corn', 'US', 'spot')).not.toEqual(procKeys.strategy('corn', 'US', 'budget'))
  })
})
