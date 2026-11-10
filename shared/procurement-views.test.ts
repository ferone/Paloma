import { describe, expect, it } from 'vitest'
import { COVERAGE_STATUSES, PERSONAS, PERSONA_LABEL, PROC_ASSETS, PROC_COMMODITY_IDS, approvalFromRecommendationSchema, commoditiesForAsset, figureState } from './procurement'
import { FX_MODES, PROC_VIEW_PATHS, coverageTone, requirementStateLabel, type ApprovalFromRecommendationBody, type CoverageStatus, type FigureState } from './procurement-views'

describe('coverage tone', () => {
  it('reads breaches as negative, a binding P10 cap as a watch state, no band or requirement as muted', () => {
    expect(coverageTone('in_band')).toBe('pos')
    expect(coverageTone('below_min')).toBe('neg')
    expect(coverageTone('above_max')).toBe('neg')
    expect(coverageTone('capped')).toBe('watch')
    expect(coverageTone('no_band')).toBe('muted')
    expect(coverageTone('no_requirement')).toBe('muted')
    for (const s of COVERAGE_STATUSES) expect(['pos', 'neg', 'watch', 'muted']).toContain(coverageTone(s))
    expect(coverageTone('bogus' as CoverageStatus)).toBe('muted')
  })
})

describe('requirement state label', () => {
  it('words the chip from the hub labels and never renders undefined', () => {
    expect(requirementStateLabel('modeled')).toBe('Modeled')
    expect(requirementStateLabel('client')).toBe('Client figure')
    expect(requirementStateLabel('actual')).toBe('Actual')
    expect(requirementStateLabel(figureState({ override: { value: 1, at: '2026-11-10', note: null, persona: 'cfo' } }))).toBe('Client figure')
    expect(requirementStateLabel('nope' as FigureState)).toBe('Unknown')
  })
})

describe('contract integrity', () => {
  it('places every requirement line under exactly one asset via commoditiesForAsset', () => {
    const seen = new Map<string, number>()
    for (const a of PROC_ASSETS) for (const c of commoditiesForAsset(a)) seen.set(c, (seen.get(c) ?? 0) + 1)
    for (const id of PROC_COMMODITY_IDS) expect(seen.get(id)).toBe(1)
    expect(seen.size).toBe(PROC_COMMODITY_IDS.length)
  })

  it('has the treasury persona and distinct view paths', () => {
    expect(PERSONAS).toContain('treasury')
    expect(PERSONA_LABEL.treasury).toBe('Treasury')
    const paths = Object.values(PROC_VIEW_PATHS)
    for (const p of paths) expect(p).toMatch(/^\/[a-z][a-z/-]*$/)
    expect(new Set(paths).size).toBe(paths.length)
    expect(FX_MODES).toEqual(['spot', 'forward', 'budget', 'locked'])
  })

  it('submits a recommendation to its own path with the hub body (no persona field: the header carries it)', () => {
    expect(PROC_VIEW_PATHS.approvalsFromRecommendation).toBe('/approvals/from-recommendation')
    const body: ApprovalFromRecommendationBody = { recommendationId: 101 }
    expect(approvalFromRecommendationSchema.parse(body)).toEqual({ recommendationId: 101, note: null })
    expect(approvalFromRecommendationSchema.parse({ recommendationId: 101, note: 'Tranche 1 of 3' })).toEqual({ recommendationId: 101, note: 'Tranche 1 of 3' })
    expect(approvalFromRecommendationSchema.safeParse({ recommendationId: 0 }).success).toBe(false)
  })
})
