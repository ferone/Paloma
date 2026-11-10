import { describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { DEFAULT_HORIZON_BAND, figureState, monthRange, type Coefficient, type RequirementLine } from '../../shared/procurement.js'
import { ProcNotFoundError, ensureProcurement, getCoefficient, listAudit, listCoefficients, listRequirements, patchCoefficient, upsertConsumptionModel, upsertRequirements, type ConsumptionModel, type ConsumptionModelSpec } from './repo.js'
import {
  EMPTY_REQUIREMENTS_NOTE,
  OverrideTargetError,
  applyOverride,
  coefficientDerivation,
  derivationDetail,
  evaluateConsumptionModel,
  modeledRowsFor,
  nationalShare,
  overrideAllowed,
  parseRequirementAnchor,
  recomputeModeledRows,
  requirementsResponse,
  resolveByEntity,
  resolveRequirements,
  revertOverride,
  writePlan,
} from './requirements.js'

/** 1e6 t/Mt × feed_total_mt 2.7 Mt × corn_share_feed 0.40 × (1 − 0.01) = 1,069,200 t/yr, split by feed_season (12 weights summing to 12). */
const CORN_ANNUAL = 1_069_200
const CORN_SPEC: ConsumptionModelSpec = {
  driver: { kind: 'constant', annualT: 1_000_000, unit: 't/Mt', seasonalityCoefficientId: 'feed_season' },
  coefficientIds: ['feed_total_mt', 'corn_share_feed'],
  scalePrior: { low: 760_000, high: 1_490_000, unit: 't', note: 'Feed 2.1–3.3 Mt × corn share 36–45 %' },
  horizonBand: DEFAULT_HORIZON_BAND,
  lossPct: 0.01,
  note: 'B-MEG feed model',
}
const FLAT_SPEC: ConsumptionModelSpec = { driver: { kind: 'constant', annualT: 120_000, unit: 't', seasonalityCoefficientId: null }, coefficientIds: [], scalePrior: null, horizonBand: DEFAULT_HORIZON_BAND, lossPct: 0, note: null }
const ASOF = '2026-11-06'
const AT = '2026-11-06T02:00:00Z'

const req = (id: string, o: Partial<RequirementLine> = {}): RequirementLine => ({ id, entityId: 'bmeg', commodity: 'corn', month: '2027-01', scenario: 'base', source: 'modeled', p10: 80_000, p50: 90_000, p90: 105_000, derivation: null, modelId: null, asOf: ASOF, tag: 'live', ...o })

function useFreshDb(): void {
  useTestDb()
  ensureProcurement()
}

/** A fresh DB with the B-MEG corn model evaluated over `months` as of 2026-11-06. */
function useCornSeed(months = monthRange('2026-11', 6)): ConsumptionModel {
  useFreshDb()
  const model = upsertConsumptionModel({ id: 'CM-bmeg-corn', entityId: 'bmeg', commodity: 'corn', spec: CORN_SPEC, tag: 'live' })
  upsertRequirements(modeledRowsFor(model, listCoefficients(), months, ASOF))
  return model
}

const bmegCorn = (from: string, to: string) => resolveRequirements({ commodity: 'corn', entityId: 'bmeg', from, to })

describe('requirements: resolution', () => {
  it('resolves each month by actual > plan > modeled with mixed sources', () => {
    useFreshDb()
    upsertRequirements([
      req('M-01', { month: '2027-01' }),
      req('M-02', { month: '2027-02' }),
      req('M-03', { month: '2027-03' }),
      req('P-02', { month: '2027-02', source: 'plan', p10: 70_000, p50: 80_000, p90: 90_000 }),
      req('P-03', { month: '2027-03', source: 'plan', p10: 70_000, p50: 80_000, p90: 90_000 }),
      req('A-03', { month: '2027-03', source: 'actual', p10: 78_500, p50: 78_500, p90: 78_500 }),
    ])
    const r = bmegCorn('2027-01', '2027-03')
    expect(r.map((x) => [x.month, x.sourceUsed, x.p50, x.lineIds])).toEqual([
      ['2027-01', 'modeled', 90_000, ['M-01']],
      ['2027-02', 'plan', 80_000, ['P-02']],
      ['2027-03', 'actual', 78_500, ['A-03']],
    ])
    expect(r.every((x) => x.entityId === 'bmeg' && x.commodity === 'corn')).toBe(true)
    expect(bmegCorn('2027-01', '2027-03').map((x) => x.p10)).toEqual([80_000, 70_000, 78_500])
  })

  it("entity 'all' (or omitted) sums the entities per month and reports the weakest source used", () => {
    useFreshDb()
    upsertRequirements([
      req('M-bmeg-01'),
      req('P-mag-01', { entityId: 'magnolia', source: 'plan', p10: 18_000, p50: 20_000, p90: 22_000 }),
      req('A-bmeg-02', { month: '2027-02', source: 'actual', p10: 88_000, p50: 88_000, p90: 88_000 }),
      req('A-mag-02', { entityId: 'magnolia', month: '2027-02', source: 'actual', p10: 21_000, p50: 21_000, p90: 21_000 }),
      req('M-bmeg-wheat', { commodity: 'feed_wheat', p10: 10_000, p50: 12_000, p90: 14_000 }),
    ])
    const all = resolveRequirements({ commodity: 'corn', from: '2027-01', to: '2027-02' })
    expect(all).toEqual([
      { commodity: 'corn', entityId: 'all', month: '2027-01', p10: 98_000, p50: 110_000, p90: 127_000, sourceUsed: 'modeled', lineIds: ['M-bmeg-01', 'P-mag-01'] },
      { commodity: 'corn', entityId: 'all', month: '2027-02', p10: 109_000, p50: 109_000, p90: 109_000, sourceUsed: 'actual', lineIds: ['A-bmeg-02', 'A-mag-02'] },
    ])
    expect(resolveRequirements({ commodity: 'corn', entityId: 'all', from: '2027-01', to: '2027-02' })).toEqual(all)
    expect(resolveByEntity({ commodity: 'corn', from: '2027-01', to: '2027-02' }).map((r) => [r.month, r.entityId, r.sourceUsed])).toEqual([
      ['2027-01', 'bmeg', 'modeled'],
      ['2027-01', 'magnolia', 'plan'],
      ['2027-02', 'bmeg', 'actual'],
      ['2027-02', 'magnolia', 'actual'],
    ])
    const every = resolveRequirements({ from: '2027-01', to: '2027-02' })
    expect(every.map((r) => [r.commodity, r.month, r.p50])).toEqual([
      ['corn', '2027-01', 110_000],
      ['corn', '2027-02', 109_000],
      ['feed_wheat', '2027-01', 12_000],
    ])
  })

  it('keeps the as-of month when the caller asks from a date inside it', () => {
    useCornSeed()
    expect(bmegCorn('2026-11-06', '2027-01-31').map((r) => r.month)).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(bmegCorn('2026-11', '2026-11')).toHaveLength(1)
    expect(resolveRequirements({ commodity: 'corn', entityId: 'bmeg', scenario: 'stress', from: '2026-11', to: '2027-04' })).toEqual([])
  })
})

describe('requirements: consumption models', () => {
  it('splits the annual tonnes by a monthly profile (sum = annual × Π coefficients × (1 − loss))', () => {
    useFreshDb()
    const { annualT, rows } = evaluateConsumptionModel(CORN_SPEC, listCoefficients(), monthRange('2027-01', 12), '2027-01-01')
    expect(annualT).toBeCloseTo(CORN_ANNUAL, 6)
    expect(rows.reduce((s, r) => s + r.p50, 0)).toBeCloseTo(CORN_ANNUAL, 6)
    expect(rows[0].p50).toBeCloseTo((CORN_ANNUAL * 0.97) / 12, 6)
    expect(rows[10].p50).toBeCloseTo((CORN_ANNUAL * 1.07) / 12, 6)
    expect(rows.map((r) => r.month)).toEqual(monthRange('2027-01', 12))
    const flat = evaluateConsumptionModel(FLAT_SPEC, [], monthRange('2027-01', 12), '2027-01-01')
    expect(flat.rows.every((r) => Math.abs(r.p50 - 10_000) < 1e-9)).toBe(true)
  })

  it('splits by a quarterly profile evenly over each quarter, and a /<id> entry divides', () => {
    useFreshDb()
    const coefs = listCoefficients()
    const beer: ConsumptionModelSpec = { ...FLAT_SPEC, driver: { ...FLAT_SPEC.driver, seasonalityCoefficientId: 'beer_season_q' } }
    const { rows } = evaluateConsumptionModel(beer, coefs, monthRange('2027-01', 12), '2027-01-01')
    const sum = 0.955 + 0.985 + 0.935 + 1.126
    expect(rows[0].p50).toBeCloseTo((120_000 * 0.955) / (3 * sum), 6)
    expect(rows[1].p50).toBe(rows[0].p50)
    expect(rows[2].p50).toBe(rows[0].p50)
    expect(rows[11].p50).toBeCloseTo((120_000 * 1.126) / (3 * sum), 6)
    expect(rows.reduce((s, r) => s + r.p50, 0)).toBeCloseTo(120_000, 6)
    expect(rows[0].derivation.inputs.at(-1)).toMatchObject({ anchorId: 'beer_season_q', coefficientId: 'beer_season_q', value: 0.955, unit: 'index' })

    const molasses: ConsumptionModelSpec = { ...FLAT_SPEC, driver: { kind: 'constant', annualT: 1_000, unit: 'kL AA', seasonalityCoefficientId: null }, coefficientIds: ['gsmi_cases_m', '/molasses_l_aa_per_t'] }
    const m = evaluateConsumptionModel(molasses, coefs, ['2027-01'], '2027-01-01')
    expect(m.annualT).toBeCloseTo((1_000 * 51) / 250, 9)
    expect(m.rows[0].derivation.formula).toContain('× gsmi_cases_m 51 ÷ molasses_l_aa_per_t 250 = 204 t/yr')
    expect(m.rows[0].derivation.inputs.map((i) => i.anchorId)).toEqual(['driver', 'gsmi_cases_m', 'molasses_l_aa_per_t'])
  })

  it('widens P10/P90 with the horizon through the hub requirementBand', () => {
    useFreshDb()
    const { rows } = evaluateConsumptionModel(FLAT_SPEC, [], ['2026-11', '2026-12', '2027-11', '2028-11', '2030-01'], ASOF)
    expect(rows.map((r) => [r.p10 / r.p50, r.p90 / r.p50].map((x) => Number(x.toFixed(6))))).toEqual([
      [0.95, 1.05],
      [0.95, 1.05],
      [0.8, 1.2],
      [0.7, 1.3],
      [0.7, 1.3],
    ])
    expect(rows[2].derivation).toMatchObject({ low: rows[2].p10, high: rows[2].p90, horizonBand: DEFAULT_HORIZON_BAND })
    expect(rows[2].derivation.formula).toContain('P10/P90 ±20 % (h = 12, horizon band)')
    const tight = evaluateConsumptionModel({ ...FLAT_SPEC, horizonBand: { h1Pct: 0.02, h12Pct: 0.1, h24Pct: 0.15 } }, [], ['2027-11'], ASOF).rows[0]
    expect(tight.p10 / tight.p50).toBeCloseTo(0.9, 9)
  })

  it('derivations carry the scale prior, the horizon band, anchored inputs, the weakest tier and askSmc', () => {
    useFreshDb()
    const coefs = listCoefficients()
    const d = evaluateConsumptionModel(CORN_SPEC, coefs, ['2027-01'], ASOF, { commodity: 'corn', entityId: 'bmeg' }).rows[0].derivation
    expect(d).toMatchObject({ id: 'req:corn:bmeg:2027-01', label: 'Yellow corn · B-MEG · 2027-01', unit: 't', scalePrior: CORN_SPEC.scalePrior, horizonBand: DEFAULT_HORIZON_BAND, confidence: 'C', askSmc: true, override: null })
    expect(d.inputs.map((i) => i.anchorId)).toEqual(['driver', 'feed_total_mt', 'corn_share_feed', 'feed_season'])
    expect(d.inputs[1]).toMatchObject({ coefficientId: 'feed_total_mt', value: 2.7, unit: 'Mt', tier: 'C' })
    expect(d.inputs[2].source).toMatchObject({ name: expect.stringContaining('GAIN') })
    expect(d.askSmcQuestion).toContain('Commercial and captive feed tonnage')
    expect(d.formula).toBe(`1,000,000 t/Mt × feed_total_mt 2.7 × corn_share_feed 0.4 × (1 − loss 0.01) = 1,069,200 t/yr; 2027-01: share 0.0808 (feed_season[Jan] 0.97 ÷ 12) → 86,427 t; P10/P90 ±6.4 % (h = 2, horizon band)`)
    expect(d.sources.map((s) => s.name)).toEqual(['B-MEG feed model', 'Analyst estimate (Total feed produced (commercial plus captive))', expect.stringContaining('GAIN'), 'Sep–Dec +10 %, Q2 dip'])

    const series: ConsumptionModelSpec = { ...FLAT_SPEC, driver: { kind: 'series', seriesId: 'FEED_PRODUCTION', annualT: 100, unit: 'kt', seasonalityCoefficientId: null }, coefficientIds: ['corn_incl_layer'] }
    const b = evaluateConsumptionModel(series, coefs, ['2027-01'], ASOF).rows[0].derivation
    expect(b).toMatchObject({ id: 'req:2027-01', confidence: 'B', askSmc: false, askSmcQuestion: null })
    expect(b.inputs[0]).toMatchObject({ anchorId: 'FEED_PRODUCTION', tier: 'B', value: 100 })
    expect(evaluateConsumptionModel({ ...series, coefficientIds: ['corn_incl_layer', 'corn_share_feed'] }, coefs, ['2027-01'], ASOF).rows[0].derivation.confidence).toBe('C')
  })

  it('refuses a driver without an annual value, an unknown coefficient, a malformed profile, month or as-of', () => {
    useFreshDb()
    const coefs = listCoefficients()
    expect(() => evaluateConsumptionModel({ ...FLAT_SPEC, driver: { kind: 'series', seriesId: 'BEER_HL', unit: 'hL', seasonalityCoefficientId: null } }, coefs, ['2027-01'], ASOF)).toThrow(/series BEER_HL has no annual value: set driver.annualT/)
    expect(() => evaluateConsumptionModel({ ...FLAT_SPEC, coefficientIds: ['no_such_coef'] }, coefs, ['2027-01'], ASOF)).toThrow(/no_such_coef, which is not in the coefficient set/)
    patchCoefficient('feed_season', { value: 1, profile: [1, 1, 1, 1, 1] }, 'admin')
    expect(() => evaluateConsumptionModel(CORN_SPEC, listCoefficients(), ['2027-01'], ASOF)).toThrow(/feed_season needs a positive profile of 12 monthly or 4 quarterly indices \(found 5\)/)
    expect(() => evaluateConsumptionModel(FLAT_SPEC, [], ['2027-13'], ASOF)).toThrow(/month must be YYYY-MM/)
    expect(() => evaluateConsumptionModel(FLAT_SPEC, [], ['2027-01'], '2026-11-06T00:00:00Z')).toThrow(/asOf must be/)
  })

  it('modeledRowsFor names rows and anchors; recomputeModeledRows keeps the stored as-of and the override stamps', () => {
    const model = useCornSeed()
    const rows = listRequirements({ source: 'modeled' })
    expect(rows.map((r) => r.id)).toEqual(monthRange('2026-11', 6).map((m) => `MOD-bmeg-corn-${m}-base`))
    expect(rows[0]).toMatchObject({ entityId: 'bmeg', commodity: 'corn', scenario: 'base', modelId: 'CM-bmeg-corn', asOf: ASOF, tag: 'live' })
    expect(rows.map((r) => r.derivation?.id)).toEqual(monthRange('2026-11', 6).map((m) => `req:corn:bmeg:${m}`))
    expect(modeledRowsFor(model, listCoefficients(), ['2027-01'], '2026-12-01', { scenario: 'stress', tag: 'DEMO' })[0]).toMatchObject({ id: 'MOD-bmeg-corn-2027-01-stress', scenario: 'stress', tag: 'DEMO', asOf: '2026-12-01' })

    upsertRequirements([{ ...rows[2], derivation: { ...rows[2].derivation!, override: { value: 1, at: AT, note: null, persona: 'cfo' } } }])
    patchCoefficient('corn_share_feed', { value: 0.5 }, 'admin')
    expect(recomputeModeledRows(model, listCoefficients())).toBe(6)
    const after = listRequirements({ source: 'modeled' })
    after.forEach((r, i) => {
      expect(r.p50).toBeCloseTo(rows[i].p50 * 1.25, 6)
      expect(r.asOf).toBe(ASOF)
      expect(r.id).toBe(rows[i].id)
    })
    expect(after[2].derivation?.override?.value).toBe(1)
    expect(after[3].derivation?.override).toBeNull()
    expect(recomputeModeledRows({ ...model, id: 'CM-none', entityId: 'magnolia' }, listCoefficients())).toBe(0)
  })
})

describe('requirements: plan rows and derivations', () => {
  it('writePlan replaces a modeled month only for that month, defaults the bands from the horizon band and audits', () => {
    useCornSeed()
    const { written, auditId } = writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-03', p50: 70_000, note: 'Mill turnaround' }], scenario: 'base' }, 'admin', { asOf: ASOF, at: AT })
    expect(written).toBe(1)
    const resolved = bmegCorn('2026-11', '2027-04')
    expect(resolved.map((r) => r.sourceUsed)).toEqual(['modeled', 'modeled', 'modeled', 'modeled', 'plan', 'modeled'])
    const plan = resolved[4]
    expect(plan).toMatchObject({ month: '2027-03', p50: 70_000, lineIds: ['PLAN-bmeg-corn-2027-03-base'] })
    const pct = 0.05 + (3 / 11) * 0.15
    expect(plan.p10).toBeCloseTo(70_000 * (1 - pct), 6)
    expect(plan.p90).toBeCloseTo(70_000 * (1 + pct), 6)
    expect(listRequirements({ source: 'plan' })[0]).toMatchObject({ derivation: null, modelId: null, asOf: ASOF, tag: 'live' })
    const audit = listAudit({ entity: 'requirements' })[0]
    expect(audit).toMatchObject({ id: auditId, entityId: 'plan:base', action: 'update', actorPersona: 'admin', at: AT, before: [] })
    expect(audit.after).toEqual([{ id: 'PLAN-bmeg-corn-2027-03-base', entityId: 'bmeg', commodity: 'corn', month: '2027-03', p10: plan.p10, p50: 70_000, p90: plan.p90, note: 'Mill turnaround' }])
    expect(audit.context).toMatchObject({ scenario: 'base', entries: 1, bandsDefaulted: ['req:corn:bmeg:2027-03'] })

    expect(writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-03', p50: 72_000, p10: 65_000, p90: 80_000 }], scenario: 'base' }, 'admin', { asOf: ASOF }).written).toBe(1)
    expect(listRequirements({ source: 'plan' })).toMatchObject([{ id: 'PLAN-bmeg-corn-2027-03-base', p10: 65_000, p50: 72_000, p90: 80_000 }])
    const second = listAudit({ entity: 'requirements' })[0]
    expect(second.before).toMatchObject([{ id: 'PLAN-bmeg-corn-2027-03-base', p50: 70_000 }])
    expect(second.context).toMatchObject({ bandsDefaulted: [] })
  })

  it('derivationDetail serves anchors, other stored ids and coefficient derivations', () => {
    useCornSeed()
    expect(derivationDetail('req:corn:bmeg:2027-01')).toMatchObject({ id: 'req:corn:bmeg:2027-01', scalePrior: CORN_SPEC.scalePrior })
    expect(derivationDetail('req:corn:bmeg:2099-01')).toBeNull()
    expect(derivationDetail('req:corn:bmeg')).toBeNull()
    const custom = { ...derivationDetail('req:corn:bmeg:2027-01')!, id: 'req_corn_12m' }
    upsertRequirements([req('R-custom', { entityId: 'magnolia', derivation: custom })])
    expect(derivationDetail('req_corn_12m')?.label).toBe(custom.label)

    const c = derivationDetail('coef:feed_total_mt')
    expect(c).toMatchObject({ id: 'coef:feed_total_mt', value: 2.7, unit: 'Mt', low: 2.1, high: 3.3, confidence: 'C', askSmc: true, override: null, scalePrior: null, horizonBand: null })
    expect(c?.inputs[0]).toMatchObject({ anchorId: 'feed_total_mt', coefficientId: 'feed_total_mt' })
    expect(c?.formula).toBe('Total feed produced (commercial plus captive) = 2.7 Mt (range 2.1–3.3); tier C')
    expect(derivationDetail('coef:feed_season')?.formula).toContain('Seasonal index profile (monthly): 0.97, 0.95')
    expect(derivationDetail('coef:nope')).toBeNull()
    expect(coefficientDerivation(getCoefficient('corn_share_feed')!, null).override).toBeNull()
    expect(parseRequirementAnchor('req:corn:bmeg:2027-01')).toEqual({ commodity: 'corn', entityId: 'bmeg', month: '2027-01' })
    expect(parseRequirementAnchor('req:gold:bmeg:2027-01')).toBeNull()
  })

  it('requirementsResponse reports the empty state, the referenced coefficients and the modeled flag', () => {
    useFreshDb()
    expect(requirementsResponse({ commodity: 'corn', from: '2026-11', to: '2027-04' })).toEqual({ rows: [], resolved: [], coefficients: [], provenance: { source: 'proc_requirements', asOf: null, modeled: false, note: EMPTY_REQUIREMENTS_NOTE } })
    useCornSeed()
    const res = requirementsResponse({ commodity: 'corn', from: '2026-11', to: '2027-04' })
    expect(res.rows).toHaveLength(6)
    expect(res.resolved).toHaveLength(6)
    expect(res.resolved[0].entityId).toBe('all')
    expect(res.coefficients.map((c) => c.id).sort()).toEqual(['corn_share_feed', 'feed_season', 'feed_total_mt'])
    expect(res.provenance).toEqual({ source: 'proc_requirements', asOf: ASOF, modeled: true, note: 'Resolved per month: actual > plan > modeled' })
    writePlan({ entries: monthRange('2026-11', 6).map((month) => ({ entityId: 'bmeg' as const, commodity: 'corn' as const, month, p50: 80_000 })), scenario: 'base' }, 'admin', { asOf: '2026-11-07' })
    const planned = requirementsResponse({ commodity: 'corn', entityId: 'bmeg', from: '2026-11', to: '2027-04' })
    expect(planned.rows).toHaveLength(12)
    expect(planned.resolved.every((r) => r.sourceUsed === 'plan')).toBe(true)
    expect(planned.provenance).toMatchObject({ asOf: '2026-11-07', modeled: false })
  })

  it('nationalShare compares the 12-month resolved volume with the sourced national total', () => {
    useFreshDb()
    expect(nationalShare('corn', ASOF)).toBeNull()
    expect(nationalShare('molasses', ASOF)).toBeNull()
    expect(nationalShare('ethanol', ASOF)).toBeNull()
    useCornSeed(monthRange('2026-11', 12))
    const share = nationalShare('corn', ASOF)!
    expect(share.smcCentralT).toBeCloseTo(CORN_ANNUAL, 6)
    expect(share).toMatchObject({ commodity: 'corn', nationalT: 11_100_000, months: { from: '2026-11', to: '2027-10', covered: 12 } })
    expect(share.sharePct).toBeCloseTo((100 * CORN_ANNUAL) / 11_100_000, 9)
    expect(share.nationalSource).toMatchObject({ url: 'https://apps.fas.usda.gov/psdonline/', date: '2026-10-09' })
    expect(share.nationalLabel).toContain('USDA PSD')
    expect(nationalShare('corn', '2027-05-01')?.months).toEqual({ from: '2027-05', to: '2028-04', covered: 6 })
  })
})

describe('requirements: CFO override', () => {
  it("applyOverride('requirement') flips the figure to a client plan row and stamps the modeled derivation", () => {
    useCornSeed()
    const modeled = bmegCorn('2027-02', '2027-02')[0]
    const out = applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: 75_000, note: 'Mill turnaround' }, 'cfo', { asOf: ASOF, at: AT })
    expect(out).toMatchObject({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', anchorId: 'req:corn:bmeg:2027-02', before: modeled.p50, after: 75_000, affected: 2 })
    expect(out.derivation?.override).toEqual({ value: 75_000, at: AT, note: 'Mill turnaround', persona: 'cfo' })
    expect(figureState(out.derivation!)).toBe('client')
    expect(figureState(derivationDetail('req:corn:bmeg:2027-01')!)).toBe('modeled')

    const r = bmegCorn('2027-02', '2027-02')[0]
    const pct = 0.05 + (2 / 11) * 0.15
    expect(r).toMatchObject({ sourceUsed: 'plan', p50: 75_000, lineIds: ['PLAN-bmeg-corn-2027-02-base'] })
    expect(r.p10).toBeCloseTo(75_000 * (1 - pct), 6)
    expect(r.p90).toBeCloseTo(75_000 * (1 + pct), 6)
    expect(bmegCorn('2026-11', '2027-04').filter((x) => x.sourceUsed === 'plan')).toHaveLength(1)
    expect(listRequirements({ source: 'modeled', from: '2027-02', to: '2027-02' })[0]).toMatchObject({ p50: modeled.p50, asOf: ASOF })
    expect(derivationDetail('req:corn:bmeg:2027-02')?.override?.persona).toBe('cfo')

    const audit = listAudit({ entity: 'override' })[0]
    expect(audit).toMatchObject({ id: out.auditId, entityId: 'req:corn:bmeg:2027-02', action: 'override', actorPersona: 'cfo', reason: 'Mill turnaround', at: AT })
    expect(audit.before).toEqual({ p50: modeled.p50, source: 'modeled', plan: null, override: null })
    expect(audit.after).toMatchObject({ p50: 75_000, source: 'plan' })
    expect(audit.context).toMatchObject({ kind: 'requirement', commodity: 'corn', entityId: 'bmeg', month: '2027-02', label: 'Yellow corn · B-MEG · 2027-02', unit: 't', planRowId: 'PLAN-bmeg-corn-2027-02-base' })

    const again = applyOverride({ kind: 'requirement', target: 'MOD-bmeg-corn-2027-02-base', value: 72_000, note: null }, 'head_procurement', { asOf: ASOF })
    expect(again).toMatchObject({ anchorId: 'req:corn:bmeg:2027-02', before: 75_000, after: 72_000 })
    expect(listAudit({ entity: 'override' })[0].before).toMatchObject({ source: 'plan', plan: { id: 'PLAN-bmeg-corn-2027-02-base', p50: 75_000 } })
    expect(listRequirements({ source: 'plan' })).toHaveLength(1)

    const bare = applyOverride({ kind: 'requirement', target: 'req:corn:magnolia:2027-02', value: 5_000, note: null }, 'cfo', { asOf: ASOF })
    expect(bare).toMatchObject({ before: null, after: 5_000, affected: 1, derivation: null })
    expect(resolveRequirements({ commodity: 'corn', from: '2027-02', to: '2027-02' })[0]).toMatchObject({ entityId: 'all', p50: 77_000, sourceUsed: 'plan' })

    expect(() => applyOverride({ kind: 'requirement', target: 'req:corn:nobody:2027-01', value: 1, note: null }, 'cfo')).toThrow(OverrideTargetError)
    expect(() => applyOverride({ kind: 'requirement', target: 'nope', value: 1, note: null }, 'cfo')).toThrow(ProcNotFoundError)
    upsertRequirements([req('M-stress', { scenario: 'stress' })])
    expect(() => applyOverride({ kind: 'requirement', target: 'M-stress', value: 1, note: null }, 'cfo')).toThrow(/stress scenario row/)
    expect(overrideAllowed('cfo')).toEqual({ allowed: true, blockedReason: null })
    expect(overrideAllowed('desk').blockedReason).toMatch(/Only the CFO or the Head of Procurement/)
  })

  it("applyOverride('coefficient') patches the coefficient and re-evaluates the models that list it", () => {
    useCornSeed()
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: 75_000, note: null }, 'cfo', { asOf: ASOF, at: AT })
    const before = listRequirements({ source: 'modeled' })
    const out = applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.44, note: 'GAIN revision' }, 'cfo', { at: AT })
    expect(out).toMatchObject({ kind: 'coefficient', target: 'corn_share_feed', anchorId: 'corn_share_feed', before: 0.4, after: 0.44, affected: 6 })
    expect(out.derivation).toMatchObject({ id: 'coef:corn_share_feed', value: 0.44, override: { value: 0.44, at: AT, note: 'GAIN revision', persona: 'cfo' } })
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.44)

    const after = listRequirements({ source: 'modeled' })
    after.forEach((r, i) => {
      expect(r.p50).toBeCloseTo(before[i].p50 * 1.1, 6)
      expect(r.p10).toBeCloseTo(before[i].p10 * 1.1, 6)
      expect(r.asOf).toBe(ASOF)
      expect(r.derivation?.inputs.find((x) => x.anchorId === 'corn_share_feed')?.value).toBe(0.44)
    })
    expect(after[3].derivation?.override?.value).toBe(75_000)
    expect(after[2].derivation?.override).toBeNull()
    expect(bmegCorn('2027-02', '2027-02')[0]).toMatchObject({ sourceUsed: 'plan', p50: 75_000 })
    expect(derivationDetail('coef:corn_share_feed')?.override).toEqual({ value: 0.44, at: AT, note: 'GAIN revision', persona: 'cfo' })

    expect(listAudit({ entity: 'override' })[0]).toMatchObject({ id: out.auditId, entityId: 'corn_share_feed', action: 'override', actorPersona: 'cfo', before: { value: 0.4 }, after: { value: 0.44 } })
    expect(listAudit({ entity: 'override' })[0].context).toMatchObject({ kind: 'coefficient', label: 'Corn share of feed', unit: 'share', affectedRows: 6, models: ['CM-bmeg-corn'] })
    expect(listAudit({ entity: 'coefficient', entityId: 'corn_share_feed' })[0]).toMatchObject({ action: 'update', actorPersona: 'cfo', reason: 'GAIN revision' })

    expect(applyOverride({ kind: 'coefficient', target: 'coef:feed_total_mt', value: 3.0, note: null }, 'head_procurement')).toMatchObject({ anchorId: 'feed_total_mt', before: 2.7, after: 3, affected: 6 })
    expect(applyOverride({ kind: 'coefficient', target: 'hog_fcr', value: 2.6, note: null }, 'cfo')).toMatchObject({ affected: 0 })
    expect(() => applyOverride({ kind: 'coefficient', target: 'no_such', value: 1, note: null }, 'cfo')).toThrow(ProcNotFoundError)
  })

  it('revertOverride restores the modeled figure, or the coefficient value, and never deletes a manual plan', () => {
    useCornSeed()
    const original = listRequirements({ source: 'modeled' })
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: 75_000, note: null }, 'cfo', { asOf: ASOF, at: AT })
    const rev = revertOverride('req:corn:bmeg:2027-02', 'cfo', { at: AT })
    expect(rev).toMatchObject({ anchorId: 'req:corn:bmeg:2027-02', reverted: 2 })
    expect(rev.derivation?.override).toBeNull()
    expect(figureState(derivationDetail('req:corn:bmeg:2027-02')!)).toBe('modeled')
    expect(bmegCorn('2027-02', '2027-02')[0]).toMatchObject({ sourceUsed: 'modeled', p50: original[3].p50, lineIds: ['MOD-bmeg-corn-2027-02-base'] })
    expect(listRequirements({ source: 'plan' })).toEqual([])
    expect(listAudit({ entity: 'override' })[0]).toMatchObject({ id: rev.auditId, action: 'revert', actorPersona: 'cfo', at: AT })
    expect(listAudit({ entity: 'override' })[0].before).toMatchObject({ p50: 75_000, source: 'plan', override: { value: 75_000 } })
    expect(revertOverride('req:corn:bmeg:2027-02', 'cfo')).toMatchObject({ reverted: 0, auditId: null })

    applyOverride({ kind: 'requirement', target: 'req:corn:magnolia:2027-02', value: 5_000, note: null }, 'cfo', { asOf: ASOF })
    expect(revertOverride('req:corn:magnolia:2027-02', 'cfo')).toMatchObject({ reverted: 1, derivation: null })
    expect(listRequirements({ entityId: 'magnolia' })).toEqual([])

    writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-04', p50: 70_000 }], scenario: 'base' }, 'admin', { asOf: ASOF })
    expect(revertOverride('req:corn:bmeg:2027-04', 'cfo')).toMatchObject({ reverted: 0 })
    expect(listRequirements({ source: 'plan' })).toHaveLength(1)

    applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.44, note: null }, 'cfo')
    const back = revertOverride('coef:corn_share_feed', 'cfo')
    expect(back).toMatchObject({ anchorId: 'corn_share_feed', reverted: 7 })
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.4)
    listRequirements({ source: 'modeled' }).forEach((r, i) => expect(r.p50).toBeCloseTo(original[i].p50, 6))
    expect(back.derivation).toMatchObject({ id: 'coef:corn_share_feed', value: 0.4, override: null })
    expect(derivationDetail('coef:corn_share_feed')?.override).toBeNull()
    expect(revertOverride('corn_share_feed', 'cfo')).toMatchObject({ reverted: 0, auditId: null })
    expect(() => revertOverride('req:bad', 'cfo')).toThrow(OverrideTargetError)
    expect(() => revertOverride('no_such', 'cfo')).toThrow(ProcNotFoundError)
  })
})

describe('requirements: review fixes', () => {
  it('refuses a zero, negative or non-finite override value for both kinds before any write (no SQL message, nothing audited)', () => {
    useCornSeed()
    const rows = listRequirements()
    for (const value of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value, note: null }, 'cfo')).toThrow(OverrideTargetError)
      expect(() => applyOverride({ kind: 'coefficient', target: 'molasses_l_aa_per_t', value, note: null }, 'cfo')).toThrow(OverrideTargetError)
      expect(() => applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value, note: null }, 'cfo', { asOf: ASOF })).toThrow(OverrideTargetError)
    }
    expect(() => applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: -1, note: null }, 'cfo', { asOf: ASOF })).toThrow(/override value must be a positive number \(got -1\)/)
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.4)
    expect(getCoefficient('molasses_l_aa_per_t')?.value).toBe(250)
    expect(listRequirements()).toEqual(rows)
    expect(listAudit({ entity: 'override' })).toEqual([])
    expect(listAudit({ entity: 'coefficient' })).toEqual([])
  })

  it('evaluateConsumptionModel refuses a zero, negative or non-finite input naming it, and a coefficient override that breaks a dependent model rolls back', () => {
    useFreshDb()
    const coefs = listCoefficients()
    const withValue = (id: string, value: number): Coefficient[] => coefs.map((c) => (c.id === id ? { ...c, value } : c))
    expect(() => evaluateConsumptionModel(CORN_SPEC, withValue('corn_share_feed', 0), ['2027-01'], ASOF)).toThrow(/coefficient corn_share_feed is 0; .*PUT \/coefficients\/corn_share_feed or revert its override/)
    const molasses: ConsumptionModelSpec = { ...FLAT_SPEC, driver: { kind: 'constant', annualT: 1_000, unit: 'kL AA', seasonalityCoefficientId: null }, coefficientIds: ['gsmi_cases_m', '/molasses_l_aa_per_t'] }
    expect(() => evaluateConsumptionModel(molasses, withValue('molasses_l_aa_per_t', 0), ['2027-01'], ASOF)).toThrow(/coefficient molasses_l_aa_per_t is 0/)
    expect(() => evaluateConsumptionModel(molasses, withValue('molasses_l_aa_per_t', Number.NaN), ['2027-01'], ASOF)).toThrow(/coefficient molasses_l_aa_per_t is NaN/)
    expect(() => evaluateConsumptionModel({ ...FLAT_SPEC, driver: { ...FLAT_SPEC.driver, annualT: 0 } }, [], ['2027-01'], ASOF)).toThrow(/constant driver annualT is 0/)
    expect(() => evaluateConsumptionModel({ ...FLAT_SPEC, driver: { ...FLAT_SPEC.driver, annualT: -120_000 } }, [], ['2027-01'], ASOF)).toThrow(/positive finite number/)
    expect(() => evaluateConsumptionModel({ ...FLAT_SPEC, lossPct: 1 }, [], ['2027-01'], ASOF)).toThrow(/lossPct must be a share in \[0, 1\) \(got 1\)/)
    expect(() => evaluateConsumptionModel(CORN_SPEC, coefs.map((c) => (c.id === 'feed_season' ? { ...c, profile: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1] } : c)), ['2027-01'], ASOF)).toThrow(/feed_season has a non-finite, negative or all-zero profile .*PUT \/coefficients\/feed_season/)
    expect(evaluateConsumptionModel(CORN_SPEC, coefs, ['2027-01'], ASOF).rows[0].p50).toBeGreaterThan(0)

    useCornSeed()
    const before = listRequirements({ source: 'modeled' })
    patchCoefficient('feed_total_mt', { value: 0 }, 'admin')
    expect(() => applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.44, note: null }, 'cfo')).toThrow(/coefficient feed_total_mt is 0/)
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.4)
    expect(listRequirements({ source: 'modeled' })).toEqual(before)
    expect(listAudit({ entity: 'override' })).toEqual([])
    expect(listAudit({ entity: 'coefficient', entityId: 'corn_share_feed' })).toEqual([])
  })

  it('refuses an override on a month with an actual figure (by anchor and by the actual row id) and reports the figure in force as before', () => {
    useCornSeed()
    upsertRequirements([req('A-02', { month: '2027-02', source: 'actual', p10: 88_000, p50: 88_000, p90: 88_000 })])
    const rows = listRequirements()
    expect(() => applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: 75_000, note: null }, 'cfo', { asOf: ASOF })).toThrow(/req:corn:bmeg:2027-02 has an actual figure \(A-02\); overrides address modeled or planned months/)
    expect(() => applyOverride({ kind: 'requirement', target: 'A-02', value: 70_000, note: null }, 'cfo', { asOf: ASOF })).toThrow(OverrideTargetError)
    expect(listRequirements()).toEqual(rows)
    expect(listAudit({ entity: 'override' })).toEqual([])
    expect(bmegCorn('2027-02', '2027-02')[0]).toMatchObject({ sourceUsed: 'actual', p50: 88_000, lineIds: ['A-02'] })

    writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-03', p50: 70_000 }], scenario: 'base' }, 'admin', { asOf: ASOF })
    expect(applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-03', value: 75_000, note: null }, 'cfo', { asOf: ASOF })).toMatchObject({ before: 70_000, after: 75_000 })
    expect(listAudit({ entity: 'override' })[0].before).toMatchObject({ p50: 70_000, source: 'plan', plan: { id: 'PLAN-bmeg-corn-2027-03-base', p50: 70_000, asOf: ASOF, tag: 'live' }, override: null })
  })

  it('an admin plan supersedes an override (stamp cleared, audited) so a revert keeps it; a revert restores the manual plan an override replaced; chained overrides unwind one at a time', () => {
    useCornSeed()
    const modeled = listRequirements({ source: 'modeled' })
    // (b) override, then an admin plan on the same month: the stamp goes, the admin's figure stays through a revert
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-03', value: 75_000, note: null }, 'cfo', { asOf: ASOF, at: AT })
    const { auditId } = writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-03', p50: 72_000 }], scenario: 'base' }, 'admin', { asOf: ASOF })
    expect(derivationDetail('req:corn:bmeg:2027-03')?.override).toBeNull()
    expect(figureState(derivationDetail('req:corn:bmeg:2027-03')!)).toBe('modeled')
    expect(listAudit({ entity: 'requirements' })[0]).toMatchObject({ id: auditId, context: { supersedes: ['req:corn:bmeg:2027-03'], bandsDefaulted: ['req:corn:bmeg:2027-03'] } })
    expect(bmegCorn('2027-03', '2027-03')[0]).toMatchObject({ sourceUsed: 'plan', p50: 72_000 })
    expect(revertOverride('req:corn:bmeg:2027-03', 'cfo')).toMatchObject({ reverted: 0, auditId: null })
    expect(listRequirements({ source: 'plan', from: '2027-03', to: '2027-03' })).toMatchObject([{ id: 'PLAN-bmeg-corn-2027-03-base', p50: 72_000 }])
    // (c) the same on a month without a modeled row
    applyOverride({ kind: 'requirement', target: 'req:corn:magnolia:2027-02', value: 5_000, note: null }, 'cfo', { asOf: ASOF })
    writePlan({ entries: [{ entityId: 'magnolia', commodity: 'corn', month: '2027-02', p50: 6_000 }], scenario: 'base' }, 'admin', { asOf: ASOF })
    expect(listAudit({ entity: 'requirements' })[0].context).toMatchObject({ supersedes: [] })
    expect(revertOverride('req:corn:magnolia:2027-02', 'cfo')).toMatchObject({ reverted: 0, auditId: null })
    expect(listRequirements({ entityId: 'magnolia' })).toMatchObject([{ source: 'plan', p50: 6_000 }])
    // (a) a manual plan, then an override, then a revert: the manual plan comes back exactly
    writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-04', p50: 70_000 }], scenario: 'base' }, 'admin', { asOf: ASOF })
    const manual = listRequirements({ source: 'plan', from: '2027-04', to: '2027-04' })[0]
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-04', value: 75_000, note: null }, 'cfo', { asOf: ASOF, at: AT })
    expect(bmegCorn('2027-04', '2027-04')[0].p50).toBe(75_000)
    const rev = revertOverride('req:corn:bmeg:2027-04', 'cfo', { at: AT })
    expect(rev).toMatchObject({ reverted: 2 })
    expect(rev.derivation?.override).toBeNull()
    expect(listRequirements({ source: 'plan', from: '2027-04', to: '2027-04' })).toEqual([manual])
    expect(bmegCorn('2027-04', '2027-04')[0]).toMatchObject({ sourceUsed: 'plan', p50: 70_000, lineIds: ['PLAN-bmeg-corn-2027-04-base'] })
    expect(listAudit({ entity: 'override' })[0]).toMatchObject({ action: 'revert', after: { p50: 70_000, source: 'plan', override: null }, context: { restoredPlanRowId: 'PLAN-bmeg-corn-2027-04-base' } })
    expect(revertOverride('req:corn:bmeg:2027-04', 'cfo')).toMatchObject({ reverted: 0 })
    // chained: override A, override B, revert → A is in force (plan and stamp), revert → modeled, revert → 0
    const first = applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-01', value: 80_000, note: 'A' }, 'cfo', { asOf: ASOF, at: AT })
    const second = applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-01', value: 82_000, note: 'B' }, 'head_procurement', { asOf: ASOF, at: '2026-11-07T02:00:00Z' })
    expect(second).toMatchObject({ before: 80_000, after: 82_000 })
    expect(listAudit({ entity: 'override' })[0].before).toMatchObject({ plan: { p50: 80_000 }, override: { value: 80_000, at: AT, note: 'A', persona: 'cfo' } })
    const undoB = revertOverride('req:corn:bmeg:2027-01', 'cfo')
    expect(undoB).toMatchObject({ reverted: 2 })
    expect(undoB.derivation?.override).toEqual({ value: 80_000, at: AT, note: 'A', persona: 'cfo' })
    expect(figureState(derivationDetail('req:corn:bmeg:2027-01')!)).toBe('client')
    expect(bmegCorn('2027-01', '2027-01')[0]).toMatchObject({ sourceUsed: 'plan', p50: 80_000 })
    expect(listAudit({ entity: 'override' })[0].context).toMatchObject({ overrideAuditId: second.auditId })
    const undoA = revertOverride('req:corn:bmeg:2027-01', 'cfo')
    expect(undoA).toMatchObject({ reverted: 2 })
    expect(undoA.derivation?.override).toBeNull()
    expect(listAudit({ entity: 'override' })[0].context).toMatchObject({ overrideAuditId: first.auditId })
    expect(bmegCorn('2027-01', '2027-01')[0]).toMatchObject({ sourceUsed: 'modeled', p50: modeled[2].p50 })
    expect(revertOverride('req:corn:bmeg:2027-01', 'cfo')).toMatchObject({ reverted: 0 })
  })

  it('nationalShare annualises a partly covered window and says so; a full window is exact', () => {
    useCornSeed()
    const sixT = listRequirements({ source: 'modeled' }).reduce((s, r) => s + r.p50, 0)
    const share = nationalShare('corn', ASOF)!
    expect(share.months).toEqual({ from: '2026-11', to: '2027-10', covered: 6 })
    expect(share.annualised).toBe(true)
    expect(share.smcCentralT).toBeCloseTo(sixT * 2, 6)
    expect(share.sharePct).toBeCloseTo((100 * sixT * 2) / 11_100_000, 9)
    expect(share.provenance).toMatchObject({ source: 'proc_requirements', asOf: ASOF, modeled: true })
    expect(share.provenance.note).toMatch(/^Annualised from 6 of 12 months \(.* × 12\/6; seasonality not corrected\): extend the requirement horizon to 2027-10/)

    useCornSeed(monthRange('2026-11', 12))
    const full = nationalShare('corn', '2026-11')!
    expect(full).toMatchObject({ annualised: false, months: { from: '2026-11', to: '2027-10', covered: 12 } })
    expect(full.smcCentralT).toBeCloseTo(CORN_ANNUAL, 6)
    expect(full.provenance).toMatchObject({ asOf: '2026-11-01', modeled: true })
    expect(full.provenance.note).not.toMatch(/Annualised/)
  })

  it('derivationDetail answers the base row of an anchor whatever scenario row was stored first', () => {
    useFreshDb()
    const model = upsertConsumptionModel({ id: 'CM-bmeg-corn', entityId: 'bmeg', commodity: 'corn', spec: CORN_SPEC, tag: 'live' })
    upsertRequirements(modeledRowsFor(model, listCoefficients(), ['2027-02'], ASOF, { scenario: 'stress' }))
    upsertRequirements(modeledRowsFor(model, listCoefficients(), ['2027-02'], ASOF))
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-02', value: 75_000, note: null }, 'cfo', { asOf: ASOF })
    const stamps = Object.fromEntries(listRequirements({ from: '2027-02', to: '2027-02', source: 'modeled' }).map((r) => [r.scenario, r.derivation?.override?.value ?? null]))
    expect(stamps).toEqual({ base: 75_000, stress: null })
    expect(derivationDetail('req:corn:bmeg:2027-02')?.override?.value).toBe(75_000)
    expect(figureState(derivationDetail('req:corn:bmeg:2027-02')!)).toBe('client')
  })

  it('refuses a kind that disagrees with its target (400, not 404)', () => {
    useCornSeed()
    expect(() => applyOverride({ kind: 'requirement', target: 'coef:feed_total_mt', value: 3, note: null }, 'cfo')).toThrow(OverrideTargetError)
    expect(() => applyOverride({ kind: 'requirement', target: 'coef:feed_total_mt', value: 3, note: null }, 'cfo')).toThrow(/is a coefficient: send kind 'coefficient'/)
    expect(() => applyOverride({ kind: 'coefficient', target: 'req:corn:bmeg:2027-02', value: 3, note: null }, 'cfo')).toThrow(/is a requirement anchor: send kind 'requirement'/)
    expect(getCoefficient('feed_total_mt')?.value).toBe(2.7)
    expect(listRequirements({ source: 'plan' })).toEqual([])
    expect(listAudit({ entity: 'override' })).toEqual([])
  })

  it('refuses a value override on a seasonal-profile coefficient (the engine reads the profile)', () => {
    useCornSeed()
    const rows = listRequirements({ source: 'modeled' })
    expect(() => applyOverride({ kind: 'coefficient', target: 'feed_season', value: 2, note: null }, 'cfo')).toThrow(OverrideTargetError)
    expect(() => applyOverride({ kind: 'coefficient', target: 'coef:beer_season_q', value: 2, note: null }, 'cfo')).toThrow(/beer_season_q is a seasonal index profile.*PUT \/coefficients\/beer_season_q/)
    expect(getCoefficient('feed_season')?.value).toBe(1)
    expect(listRequirements({ source: 'modeled' })).toEqual(rows)
    expect(listAudit({ entity: 'override' })).toEqual([])
  })

  it('a coefficient override is in force only while the coefficient holds its value; chained overrides undo one at a time', () => {
    useCornSeed()
    applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.44, note: null }, 'cfo', { at: AT })
    patchCoefficient('corn_share_feed', { value: 0.42 }, 'admin')
    expect(derivationDetail('coef:corn_share_feed')).toMatchObject({ value: 0.42, override: null })
    expect(revertOverride('corn_share_feed', 'cfo')).toMatchObject({ reverted: 0, auditId: null })
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.42)

    useCornSeed()
    const original = listRequirements({ source: 'modeled' })
    const first = applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.44, note: 'first' }, 'cfo', { at: AT })
    const second = applyOverride({ kind: 'coefficient', target: 'corn_share_feed', value: 0.46, note: 'second' }, 'head_procurement', { at: '2026-11-07T02:00:00Z' })
    const undoSecond = revertOverride('corn_share_feed', 'cfo')
    expect(undoSecond).toMatchObject({ reverted: 7 })
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.44)
    expect(undoSecond.derivation?.override).toEqual({ value: 0.44, at: AT, note: 'first', persona: 'cfo' })
    expect(derivationDetail('coef:corn_share_feed')?.override).toMatchObject({ value: 0.44, persona: 'cfo' })
    expect(listAudit({ entity: 'override' })[0].context).toMatchObject({ overrideAuditId: second.auditId })
    listRequirements({ source: 'modeled' }).forEach((r, i) => expect(r.p50).toBeCloseTo(original[i].p50 * 1.1, 6))
    const undoFirst = revertOverride('corn_share_feed', 'cfo')
    expect(undoFirst).toMatchObject({ reverted: 7 })
    expect(getCoefficient('corn_share_feed')?.value).toBe(0.4)
    expect(undoFirst.derivation?.override).toBeNull()
    expect(listAudit({ entity: 'override' })[0].context).toMatchObject({ overrideAuditId: first.auditId })
    listRequirements({ source: 'modeled' }).forEach((r, i) => expect(r.p50).toBeCloseTo(original[i].p50, 6))
    expect(revertOverride('corn_share_feed', 'cfo')).toMatchObject({ reverted: 0 })
  })

  it('a constant driver beside coefficients is a unit scale (tier A) and never weakens the confidence; alone it is the estimate (tier C)', () => {
    useFreshDb()
    const coefs = listCoefficients()
    const scale: ConsumptionModelSpec = { ...FLAT_SPEC, driver: { kind: 'constant', annualT: 1_000_000, unit: 't/Mt', seasonalityCoefficientId: null }, coefficientIds: ['corn_incl_layer'] }
    const d = evaluateConsumptionModel(scale, coefs, ['2027-01'], ASOF).rows[0].derivation
    expect(d.confidence).toBe('A')
    expect(d.inputs.map((i) => [i.anchorId, i.tier])).toEqual([
      ['driver', 'A'],
      ['corn_incl_layer', 'A'],
    ])
    expect(d.inputs[0]).toMatchObject({ label: 'Driver (unit scale)', source: { name: 'Consumption model driver (unit scale)', date: ASOF } })
    expect(evaluateConsumptionModel({ ...scale, coefficientIds: ['corn_incl_layer', 'malt_barley_ratio'] }, coefs, ['2027-01'], ASOF).rows[0].derivation.confidence).toBe('B')
    const alone = evaluateConsumptionModel(FLAT_SPEC, [], ['2027-01'], ASOF).rows[0].derivation
    expect(alone.confidence).toBe('C')
    expect(alone.inputs[0]).toMatchObject({ label: 'Driver (annual base)', tier: 'C' })
  })

  it('stores a month as-of as its first day and a datetime as its date (provenance.asOf is an ISO date)', () => {
    useFreshDb()
    const model = upsertConsumptionModel({ id: 'CM-bmeg-corn', entityId: 'bmeg', commodity: 'corn', spec: CORN_SPEC, tag: 'live' })
    const rows = modeledRowsFor(model, listCoefficients(), ['2027-01'], '2026-11')
    expect(rows[0].asOf).toBe('2026-11-01')
    expect(rows[0].derivation?.inputs[0].source.date).toBe('2026-11-01')
    upsertRequirements(rows)
    expect(requirementsResponse({ commodity: 'corn', from: '2027-01', to: '2027-01' }).provenance.asOf).toBe('2026-11-01')
    writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-02', p50: 70_000 }], scenario: 'base' }, 'admin', { asOf: '2026-11' })
    expect(listRequirements({ source: 'plan' })[0].asOf).toBe('2026-11-01')
    applyOverride({ kind: 'requirement', target: 'req:corn:bmeg:2027-01', value: 80_000, note: null }, 'cfo', { asOf: '2026-11-06T09:00:00Z' })
    expect(listRequirements({ source: 'plan', from: '2027-01', to: '2027-01' })[0].asOf).toBe('2026-11-06')
    expect(() => writePlan({ entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-02', p50: 70_000 }], scenario: 'base' }, 'admin', { asOf: 'yesterday' })).toThrow(/as-of must be YYYY-MM-DD or YYYY-MM/)
    expect(() => modeledRowsFor(model, listCoefficients(), ['2027-01'], '2026-11-06T09:00:00Z')).toThrow(/asOf must be/)
  })
})
