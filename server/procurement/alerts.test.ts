import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars } from '../db/shared-repo.js'
import { ALERT_KINDS, isCalendarDate, lotTonnes, type CfarResult, type Contract, type Hedge, type RequirementLine } from '../../shared/procurement.js'
import { OWNED_KINDS, STALE_DAYS, bookTag, businessDaysToMonthEnd, calendarDateOf, calendarDateSchema, daysBetween, formatPhp, pctApart, recomputeAlerts, settleFix } from './alerts.js'
import { coverageFor } from './coverage.js'
import { acknowledgeAlert, demoCounts, ensureProcurement, listAlerts, openAlerts, upsertContract, upsertGroupMark, upsertHedge, upsertPriceSnapshots, upsertRequirements } from './repo.js'

const AS_OF = '2026-11-08' // a Sunday: 16 business days to month end
const LATE = '2026-11-20' // a Friday: 6 business days to month end
const SNAP = '2026-11-06'
const PHP = 63.143

const req = (id: string, o: Partial<RequirementLine> = {}): RequirementLine => ({ id, entityId: 'bmeg', commodity: 'corn', month: '2027-01', scenario: 'base', source: 'modeled', p10: 85_000, p50: 90_000, p90: 99_000, derivation: null, modelId: null, asOf: SNAP, tag: 'live', ...o })

const contract = (o: Pick<Contract, 'id' | 'deliveryMonth' | 'quantityT'> & Partial<Contract>): Contract => ({
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: null,
  dischargePort: null,
  incoterm: 'CFR',
  tolerancePct: 0.05,
  shipmentStart: '2026-12-01',
  shipmentEnd: '2026-12-20',
  priceType: 'fixed',
  currency: 'USD',
  fixedPrice: 265,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'in',
  status: 'approved',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'live',
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...o,
})

const hedge = (o: Pick<Hedge, 'id'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 10,
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: SNAP,
  counterparty: null,
  linkedMonths: [{ month: '2027-03', share: 1 }],
  status: 'open',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: null,
  ndfNoPreterminate: true,
  notes: null,
  tag: 'live',
  ...o,
})

/** A settle for every root the lines price off and a USD/PHP spot, all dated `date` (fresh at AS_OF). */
function seedFreshPrices(date = SNAP): void {
  upsertContractBars(['ZCH27', 'ZWH27', 'ZMH27', 'SBH27'].map((symbol) => ({ symbol, date, open: null, high: null, low: null, close: 455.25, volume: null, openInterest: null, source: 'yahoo' })))
  upsertDailyBars([{ symbol: 'PHP=X', date, close: PHP, source: 'yahoo' }])
}

const groupMark = (asOf: string, budgetAtRisk: number | null) =>
  upsertGroupMark({
    asOf,
    risk: { asOf, horizonMonths: 12, paths: 100, seed: 1, currency: 'PHP', expectedCostPhp: 5e9, p05Php: 4.5e9, p50Php: 5e9, p95Php: 5.9e9, cfar95Php: 9e8, cfar95Pct: 0.18, budgetPhp: 5.2e9, budgetAtRisk, byCommodity: [], earningsAtRisk: null, sensitivities: [], inputs: { vols: {}, corr: [], factors: [], source: 'default', windowMonths: 36 }, modeled: true, note: 'test' } satisfies CfarResult,
    totals: {},
    jobRunId: null,
    tag: 'live',
  })

const keys = (rows: { dedupeKey: string }[]): string[] => rows.map((r) => r.dedupeKey).sort()
/** The coverage-cell keys only: a single-origin fixture also trips the origin-concentration rule (100 % from one origin), which has its own test. */
const cellKeys = (rows: { dedupeKey: string }[]): string[] => keys(rows).filter((k) => !k.startsWith('origin_concentration'))
const byKey = <T extends { dedupeKey: string }>(rows: T[], key: string): T | undefined => rows.find((r) => r.dedupeKey === key)

beforeEach(() => {
  useTestDb()
  ensureProcurement()
})

describe('recomputeAlerts: coverage cells', () => {
  it('raises coverage_below_min with its key, the effective floor and the shortfall, and resolves it once the ladder is back in band', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    const first = recomputeAlerts(AS_OF)
    expect(keys(first.open)).toEqual(['coverage_below_min:corn:2027-01'])
    expect(first).toMatchObject({ raised: 1, resolved: 0 })
    const a = first.open[0]
    expect(a).toMatchObject({ kind: 'coverage_below_min', severity: 'breach', commodity: 'corn', month: '2027-01', resolvedAt: null, acknowledgedBy: null })
    expect(a.payload).toMatchObject({ bucket: 'M0-2', pct: 0, bandMinPct: 90, effectiveMinPct: 90, targetPct: 90, shortfallT: 81_000, status: 'below_min' })
    expect(a.message).toContain('Yellow corn 2027-01')
    expect(a.message).toContain('81,000 t to fix')

    // A figure that moved: 30 kt arrive, the cell is still under its floor, and the open row (same id, raisedAt and acknowledgement) now carries the new shortfall.
    expect(acknowledgeAlert(a.id, 'desk')?.acknowledgedBy).toBe('desk')
    upsertContract(contract({ id: 'C-PART', deliveryMonth: '2027-01', quantityT: 30_000 }))
    const moved = recomputeAlerts(AS_OF)
    expect(moved).toMatchObject({ raised: 1, resolved: 0 }) // the one contract is 100 % US: the origin rule fires too
    const refreshed = byKey(moved.open, 'coverage_below_min:corn:2027-01')!
    expect(refreshed).toMatchObject({ id: a.id, raisedAt: a.raisedAt, acknowledgedBy: 'desk' })
    expect(refreshed.payload).toMatchObject({ pct: (100 * 30_000) / 90_000, shortfallT: 51_000, priceProtectedT: 30_000 })
    expect(refreshed.message).toContain('51,000 t to fix')
    expect(refreshed.message).not.toContain('81,000')
    expect(listAlerts({})).toHaveLength(2)

    upsertContract(contract({ id: 'C-JAN', deliveryMonth: '2027-01', quantityT: 55_000 }))
    expect(coverageFor({ commodity: 'corn', asOf: AS_OF }).ladders[0].cells.find((c) => c.month === '2027-01')?.status).toBe('in_band')
    const second = recomputeAlerts(AS_OF)
    expect(second).toMatchObject({ raised: 0, resolved: 1 }) // the origin row keeps firing (refreshed), the cell alert clears
    expect(cellKeys(second.open)).toEqual([])
    const closed = listAlerts({ open: false })
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({ id: a.id, dedupeKey: 'coverage_below_min:corn:2027-01' })
    expect(closed[0].resolvedAt).not.toBeNull()
  })

  it('a capped cell inside its lowered corridor is an info alert only — no below_min, no p10_cap_breach', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01', { p10: 80_000, p50: 90_000 })])
    upsertContract(contract({ id: 'C-JAN', deliveryMonth: '2027-01', quantityT: 80_000 }))
    const cell = coverageFor({ commodity: 'corn', asOf: AS_OF }).ladders[0].cells.find((c) => c.month === '2027-01')!
    expect(cell).toMatchObject({ status: 'capped', breaches: [] })
    const res = recomputeAlerts(AS_OF)
    expect(cellKeys(res.open)).toEqual(['coverage_capped:corn:2027-01'])
    const a = byKey(res.open, 'coverage_capped:corn:2027-01')!
    expect(a).toMatchObject({ kind: 'coverage_capped', severity: 'info', commodity: 'corn', month: '2027-01' })
    expect(a.payload).toMatchObject({ bandMinPct: 90, p10CapPct: cell.p10CapPct, effectiveMinPct: cell.p10CapPct, effectiveMaxPct: cell.p10CapPct })
    expect(a.message).toContain('not a breach by itself')
  })

  it('a capped cell under its lowered floor raises the info and the breach, the breach naming the effective minimum as the target', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01', { p10: 45_000, p50: 90_000 })])
    upsertContract(contract({ id: 'C-JAN', deliveryMonth: '2027-01', quantityT: 27_000 }))
    const res = recomputeAlerts(AS_OF)
    expect(cellKeys(res.open)).toEqual(['coverage_below_min:corn:2027-01', 'coverage_capped:corn:2027-01'])
    const below = byKey(res.open, 'coverage_below_min:corn:2027-01')!
    expect(below.payload).toMatchObject({ targetPct: 50, shortfallT: 18_000, bandMinPct: 90, effectiveMinPct: 50 })
    expect(below.message).toContain('50.0 % effective minimum')
    expect(below.message).toContain('lowered by the P10 cap')
  })

  it('hedge_ceiling names the disclosed 20 % ceiling and its source; p10_cap_breach and above_max fire on their breaches', () => {
    seedFreshPrices()
    upsertRequirements([req('M-SBM', { commodity: 'soymeal', month: '2027-03', p10: 9_500, p50: 10_000, p90: 10_500 })])
    upsertHedge(hedge({ id: 'H-ZM', commodity: 'soymeal', root: 'ZM', lots: 30 }))
    const res = recomputeAlerts(AS_OF)
    const ceiling = byKey(res.open, 'hedge_ceiling:soymeal:2027-03')!
    expect(ceiling).toMatchObject({ kind: 'hedge_ceiling', severity: 'breach', commodity: 'soymeal', month: '2027-03' })
    // both compared figures carry the same decimals, and the tonnes over the ceiling are said
    expect(ceiling.message).toMatch(/derivative cover 27\.2 % of P50 exceeds the hedge ceiling \(disclosed\) of 20\.0 % by 722 t — /)
    expect(ceiling.message).toContain('SMFB generally hedges up to 20%')
    expect(ceiling.payload).toMatchObject({ ceilingPct: 20, ceilingBasis: 'disclosed', includesPhysicalForwards: true })
    expect(ceiling.payload.excessT).toBeCloseTo(30 * lotTonnes('ZM') - 2_000, 6)
    expect(ceiling.payload.derivativePct).toBeCloseTo((100 * 30 * lotTonnes('ZM')) / 10_000, 6)
    expect(byKey(res.open, 'coverage_below_min:soymeal:2027-03')).toBeDefined()

    upsertRequirements([req('M-2027-01', { p10: 85_000, p50: 90_000 })])
    upsertContract(contract({ id: 'C-OVER', deliveryMonth: '2027-01', quantityT: 100_000 }))
    const over = recomputeAlerts(AS_OF)
    expect(byKey(over.open, 'p10_cap_breach:corn:2027-01')).toMatchObject({ severity: 'breach', payload: expect.objectContaining({ excessT: 15_000 }) })
    // figures far apart keep one decimal; the tonnes over are said
    expect(byKey(over.open, 'p10_cap_breach:corn:2027-01')!.message).toBe('Yellow corn 2027-01: price-protected 111.1 % of P50 (100,000 t) exceeds the P10 cap of 94.4 % (85,000 t low case) by 15,000 t — hard rule, never overridable')
    expect(byKey(over.open, 'coverage_above_max:corn:2027-01')).toMatchObject({ severity: 'watch' })
    expect(byKey(over.open, 'coverage_below_min:corn:2027-01')).toBeUndefined()
  })

  it('a breach whose figures tie at one decimal prints the decimals that tell them apart and the tonnes over — the rule itself is unchanged', () => {
    seedFreshPrices()
    // 9,502 t price-protected against a P10 of 9,500 t on a P50 of 10,000 t: 95.02 % against the 95.00 % cap, which also lowers the M0-2 maximum (105 %)
    upsertRequirements([req('M-2027-01', { p10: 9_500, p50: 10_000, p90: 10_500 })])
    upsertContract(contract({ id: 'C-TIE', deliveryMonth: '2027-01', quantityT: 9_502 }))
    const res = recomputeAlerts(AS_OF)
    const cap = byKey(res.open, 'p10_cap_breach:corn:2027-01')!
    expect(cap.message).toBe('Yellow corn 2027-01: price-protected 95.02 % of P50 (9,502 t) exceeds the P10 cap of 95.00 % (9,500 t low case) by 2 t — hard rule, never overridable')
    expect(cap.payload).toMatchObject({ excessT: 2 })
    const max = byKey(res.open, 'coverage_above_max:corn:2027-01')!
    expect(max.message).toBe('Yellow corn 2027-01: price-protected 95.02 % of P50 exceeds the 95.00 % effective maximum (the M0-2 band maximum of 105.0 % lowered by the P10 cap) — 2 t over')
    // a fraction of a tonne over: three decimals tell the figures apart, and the excess never reads '0 t'
    upsertContract(contract({ id: 'C-TIE', deliveryMonth: '2027-01', quantityT: 9_500.3 }))
    const thin = recomputeAlerts(AS_OF)
    expect(byKey(thin.open, 'p10_cap_breach:corn:2027-01')!.message).toBe('Yellow corn 2027-01: price-protected 95.003 % of P50 (9,500 t) exceeds the P10 cap of 95.000 % (9,500 t low case) by less than 1 t — hard rule, never overridable')
    expect(byKey(thin.open, 'coverage_above_max:corn:2027-01')!.message).toMatch(/ 95\.003 % of P50 exceeds the 95\.000 % effective maximum .* — less than 1 t over$/)
  })

  it('a tie under the floor or at the band minimum reads apart too: 89.96 % against 90.00 %, with the tonnes to fix', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01', { p10: 9_500, p50: 10_000, p90: 10_500 })])
    upsertContract(contract({ id: 'C-UNDER', deliveryMonth: '2027-01', quantityT: 8_996 }))
    expect(byKey(recomputeAlerts(AS_OF).open, 'coverage_below_min:corn:2027-01')!.message).toBe('Yellow corn 2027-01: price-protected 89.96 % of P50 is below the 90.00 % minimum of the M0-2 band — 4 t to fix')
    // a P10 cap a hair under the band minimum: the capped note names both apart, and the lowered corridor at the same decimals
    upsertRequirements([req('M-2027-01', { p10: 8_996, p50: 10_000, p90: 10_500 })])
    const capped = recomputeAlerts(AS_OF)
    expect(byKey(capped.open, 'coverage_capped:corn:2027-01')!.message).toBe('Yellow corn 2027-01: the P10 cap (89.96 %) sits below the M0-2 band minimum (90.00 %) — the corridor is lowered to 89.96 %–89.96 %; not a breach by itself')
    expect(byKey(capped.open, 'coverage_below_min:corn:2027-01')).toBeUndefined()
  })

  it('time_trigger fires for an open option inside its expiry warn window (Stage 6): a collar once, by its bought leg; an approved one never; past expiry a breach', () => {
    // ZCZ26 options expire Fri 20 Nov 2026 (CBOT: the last Friday at least two business days before the 30 Nov first notice day).
    const opt = (o: Partial<Hedge> & Pick<Hedge, 'id'>): Hedge => hedge({ instrument: 'option_call', contractMonth: '2026-12', lots: 20, strike: 450, premium: 9, delta: 0.5, deltaSource: 'manual', linkedMonths: [{ month: '2026-12', share: 1 }], ...o })
    upsertHedge(opt({ id: 'H-CALL-DEC' }))
    upsertHedge(opt({ id: 'H-COL-C', structureId: 'ST-9', structureKind: 'collar' }))
    upsertHedge(opt({ id: 'H-COL-P', instrument: 'option_put', side: 'sell', strike: 400, structureId: 'ST-9', structureKind: 'collar' }))
    upsertHedge(opt({ id: 'H-APPROVED', status: 'approved' }))
    const early = recomputeAlerts('2026-11-02')
    expect(early.open.filter((a) => a.dedupeKey.includes(':option:'))).toEqual([])
    const near = recomputeAlerts('2026-11-12').open.filter((a) => a.dedupeKey.includes(':option:'))
    expect(near.map((a) => a.dedupeKey).sort()).toEqual(['time_trigger:corn:option:H-CALL-DEC', 'time_trigger:corn:option:H-COL-C'])
    const call = near.find((a) => a.dedupeKey.endsWith('H-CALL-DEC'))!
    expect(call).toMatchObject({ kind: 'time_trigger', severity: 'watch', month: '2026-12', payload: { expiry: '2026-11-20', bizDaysLeft: 6, expiryWarnDays: 10 } })
    expect(call.message).toBe('Yellow corn call H-CALL-DEC (20 lots ZC 2026-12, strike 450) expires 2026-11-20: decide whether to exercise, sell or let it lapse — the advice on Strategy › Monthly plan (Expiry watch), the action on Book › Positions')
    const after = recomputeAlerts('2026-11-23').open
    expect(after.find((a) => a.dedupeKey === 'time_trigger:corn:option:H-CALL-DEC')).toBeUndefined()
    const past = after.find((a) => a.dedupeKey === 'time_trigger:corn:option:H-CALL-DEC:expired')!
    expect(past).toMatchObject({ severity: 'breach' })
    expect(past.message).toContain('expired on 2026-11-20 and is still open')
  })

  it('time_trigger fires inside the business-day window for a cell of the next two months under its EFFECTIVE floor (never the band minimum above the cap)', () => {
    expect(businessDaysToMonthEnd(AS_OF)).toBe(16)
    expect(businessDaysToMonthEnd(LATE)).toBe(6)
    expect(businessDaysToMonthEnd('2026-11-30')).toBe(0)
    seedFreshPrices()
    upsertRequirements([req('M-2026-12', { month: '2026-12', p10: 45_000, p50: 90_000 })])
    upsertContract(contract({ id: 'C-DEC', deliveryMonth: '2026-12', quantityT: 27_000, shipmentStart: '2026-11-10', shipmentEnd: '2026-11-20' }))
    expect(byKey(recomputeAlerts(AS_OF).open, 'time_trigger:corn:2026-12')).toBeUndefined()
    const late = recomputeAlerts(LATE)
    const t = byKey(late.open, 'time_trigger:corn:2026-12')!
    expect(t).toMatchObject({ kind: 'time_trigger', severity: 'watch', commodity: 'corn', month: '2026-12' })
    expect(t.payload).toMatchObject({ targetPct: 50, topUpT: 18_000, bizDaysLeft: 6, timeTriggerBizDays: 10, bandMinPct: 90 })
    expect(t.message).toContain('top up 18,000 t to 50.0 %')
    expect(byKey(late.open, 'coverage_capped:corn:2026-12')).toBeDefined()
    expect(byKey(late.open, 'coverage_below_min:corn:2026-12')).toBeDefined()
  })

  it('pctApart: two compared percentages at one decimal, or as many more as it takes to tell them apart, at most four', () => {
    expect(pctApart(51.546, 90)).toEqual(['51.5 %', '90.0 %'])
    // the malt cell of the rehearsal: a cover of 95.02 % against an effective maximum stored as 94.99999999999999
    expect(pctApart(95.0236, 94.99999999999999)).toEqual(['95.02 %', '95.00 %'])
    expect(pctApart(95.003, 95)).toEqual(['95.003 %', '95.000 %'])
    // bounded: a hair of float noise stops at four decimals (the message then says the tonnes, 'less than 1 t')
    expect(pctApart(95.000001, 95)).toEqual(['95.0000 %', '95.0000 %'])
    expect(pctApart(95, 95)).toEqual(['95.0 %', '95.0 %'])
    expect(pctApart(null, 90)).toEqual(['—', '90.0 %'])
  })
})

describe('recomputeAlerts: book, marks, calendar, freshness', () => {
  it('origin_concentration: one origin above 60 % of the approved and open tonnes of the next 12 months; balanced again → resolved; drafts never count', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    upsertContract(contract({ id: 'C-US', deliveryMonth: '2027-01', quantityT: 70_000 }))
    upsertContract(contract({ id: 'C-BR', deliveryMonth: '2027-02', quantityT: 30_000, origin: 'BR', status: 'open' }))
    upsertContract(contract({ id: 'C-DRAFT', deliveryMonth: '2027-02', quantityT: 90_000, origin: 'AR', status: 'draft' }))
    upsertContract(contract({ id: 'C-FAR', deliveryMonth: '2027-12', quantityT: 90_000, origin: 'AR', shipmentStart: '2027-11-01', shipmentEnd: '2027-11-20' }))
    const res = recomputeAlerts(AS_OF)
    const o = byKey(res.open, 'origin_concentration:corn:')!
    expect(o).toMatchObject({ kind: 'origin_concentration', severity: 'watch', commodity: 'corn', month: null })
    expect(o.payload).toMatchObject({ origin: 'US', sharePct: 70, tonnes: 70_000, totalT: 100_000, maxSharePct: 60, from: '2026-11', to: '2027-10', contractIds: ['C-US'] })
    expect(o.message).toContain('US supplies 70.0 % of the 100,000 t contracted for 2026-11–2027-10 (approved and open), above the 60.0 % origin limit')
    upsertContract(contract({ id: 'C-AR', deliveryMonth: '2027-03', quantityT: 40_000, origin: 'AR' }))
    const again = recomputeAlerts(AS_OF)
    expect(byKey(again.open, 'origin_concentration:corn:')).toBeUndefined()
    expect(again.resolved).toBe(1)
  })

  it('budget_at_risk reads the latest group mark on or before the as-of against hardRules.budgetAtRiskMax', () => {
    seedFreshPrices()
    groupMark('2026-11-07', 0.35)
    const res = recomputeAlerts(AS_OF)
    const b = byKey(res.open, 'budget_at_risk::')!
    expect(b).toMatchObject({ kind: 'budget_at_risk', severity: 'breach', commodity: null, month: null })
    expect(b.payload).toMatchObject({ budgetAtRisk: 0.35, budgetAtRiskMax: 0.2, markAsOf: '2026-11-07', budgetPhp: 5.2e9 })
    expect(b.message).toContain('35.0 % probability')
    expect(b.message).toContain(formatPhp(5.2e9))
    groupMark('2026-11-08', 0.1)
    expect(byKey(recomputeAlerts(AS_OF).open, 'budget_at_risk::')).toBeUndefined()
    groupMark('2026-11-09', 0.9)
    expect(byKey(recomputeAlerts(AS_OF).open, 'budget_at_risk::')).toBeUndefined()
    expect(byKey(recomputeAlerts('2026-11-09').open, 'budget_at_risk::')).toBeDefined()
    expect(formatPhp(1_234_000_000)).toBe('₱1.23 B')
    expect(formatPhp(45_600_000)).toBe('₱45.6 M')
    expect(formatPhp(12_345.6)).toBe('₱12,346')
  })

  it('policy_event fires inside alert_days_before of the effective date, keyed by the event id; nothing for past or far events', () => {
    seedFreshPrices()
    expect(recomputeAlerts(AS_OF).open.filter((a) => a.kind === 'policy_event')).toEqual([])
    const wasde = byKey(recomputeAlerts('2026-11-09').open, 'policy_event::wasde_release_2026_11')!
    expect(wasde).toMatchObject({ kind: 'policy_event', severity: 'info', commodity: null, month: '2026-11' })
    expect(wasde.payload).toMatchObject({ eventId: 'wasde_release_2026_11', daysUntil: 1, alertDaysBefore: 1 })
    expect(wasde.message).toContain('effective 2026-11-10 (in 1 day)')
    const eo62 = byKey(recomputeAlerts('2028-08-01').open, 'policy_event:corn:eo62_corn_reversion')!
    expect(eo62).toMatchObject({ commodity: 'corn', month: '2029-01' })
    expect(eo62.payload).toMatchObject({ daysUntil: daysBetween('2028-08-01', '2029-01-01'), alertDaysBefore: 180 })
    expect(byKey(recomputeAlerts('2028-07-01').open, 'policy_event:corn:eo62_corn_reversion')).toBeUndefined()
  })

  it('data_stale: an empty price store raises one row per root (the first line carries it) and one for USD/PHP; fresh settles resolve them, an old one stays stale', () => {
    const empty = recomputeAlerts(AS_OF)
    const stale = empty.open.filter((a) => a.kind === 'data_stale')
    expect(keys(stale)).toEqual(['data_stale::USDPHP', 'data_stale:corn:ZC', 'data_stale:milling_wheat:ZW', 'data_stale:soymeal:ZM', 'data_stale:sugar:SB'])
    expect(byKey(stale, 'data_stale:corn:ZC')).toMatchObject({ severity: 'watch', commodity: 'corn', month: null, payload: { root: 'ZC', lines: ['corn'], newest: null, ageDays: null, maxAgeDays: STALE_DAYS } })
    expect(byKey(stale, 'data_stale:sugar:SB')!.payload.lines).toEqual(['sugar', 'molasses'])
    expect(byKey(stale, 'data_stale:corn:ZC')!.message).toContain('run npm run data:yahoo')
    // ICE sugar months are never mirrored by Yahoo (yahooMonths false): the fix names the snapshots or the Databento import, not data:yahoo
    expect(byKey(stale, 'data_stale:sugar:SB')!.message).toContain('proc_price_snapshots')
    expect(byKey(stale, 'data_stale:sugar:SB')!.message).not.toContain('data:yahoo')
    expect(byKey(stale, 'data_stale:sugar:SB')!.payload.fix).toBe(settleFix('SB'))
    expect(settleFix('SB')).toContain('npm run data:import-cf -- cf=<its data dir> roots=SB')
    expect(settleFix('SB')).not.toContain('roots=SB confirm=yes') // never pre-supplies the paid-import confirmation
    expect((['ZC', 'ZW', 'KE', 'ZM'] as const).map(settleFix)).toEqual(Array(4).fill('run npm run data:yahoo'))
    expect(byKey(stale, 'data_stale::USDPHP')).toMatchObject({ commodity: null, payload: { pair: 'USDPHP', newest: null } })
    expect(byKey(stale, 'data_stale::USDPHP')!.message).toContain('no USD/PHP rate stored on or before 2026-11-08')
    expect(empty.open.some((a) => a.dedupeKey.startsWith('data_stale:malt') || a.dedupeKey.startsWith('data_stale:ethanol'))).toBe(false)

    seedFreshPrices()
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-10-20', open: null, high: null, low: null, close: 450, volume: null, openInterest: null, source: 'yahoo' }])
    const fresh = recomputeAlerts(AS_OF)
    expect(fresh.resolved).toBe(5)
    expect(fresh.open.filter((a) => a.kind === 'data_stale')).toEqual([])

    useTestDb()
    ensureProcurement()
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-10-20', open: null, high: null, low: null, close: 450, volume: null, openInterest: null, source: 'yahoo' }])
    upsertDailyBars([{ symbol: 'PHP=X', date: '2026-11-01', close: PHP, source: 'yahoo' }])
    const old = recomputeAlerts(AS_OF)
    expect(byKey(old.open, 'data_stale:corn:ZC')!.payload).toMatchObject({ newest: '2026-10-20', ageDays: 19, frontAsOf: null })
    expect(byKey(old.open, 'data_stale:corn:ZC')!.message).toContain('19 days old')
    expect(byKey(old.open, 'data_stale::USDPHP')!.payload).toMatchObject({ newest: '2026-11-01', ageDays: 7 })
  })

  it('data_stale judges the STRIP settles: a fresh continuous front never masks a stale strip (the front rides in the payload as information)', () => {
    upsertContractBars(['ZWH27', 'ZMH27', 'SBH27'].map((symbol) => ({ symbol, date: SNAP, open: null, high: null, low: null, close: 455.25, volume: null, openInterest: null, source: 'yahoo' })))
    upsertContractBars([{ symbol: 'ZCH27', date: '2026-10-20', open: null, high: null, low: null, close: 450, volume: null, openInterest: null, source: 'yahoo' }])
    upsertDailyBars([
      { symbol: 'ZC=F', date: AS_OF, close: 441.5, source: 'yahoo' },
      { symbol: 'PHP=X', date: SNAP, close: PHP, source: 'yahoo' },
    ])
    const res = recomputeAlerts(AS_OF)
    expect(keys(res.open.filter((a) => a.kind === 'data_stale'))).toEqual(['data_stale:corn:ZC'])
    const zc = byKey(res.open, 'data_stale:corn:ZC')!
    expect(zc.payload).toMatchObject({ root: 'ZC', newest: '2026-10-20', ageDays: 19, frontAsOf: AS_OF, maxAgeDays: STALE_DAYS })
    expect(zc.message).toContain('the newest ZC contract settle on or before 2026-11-08 is dated 2026-10-20, 19 days old')
    // The continuous Databento front ('ZC.c.0') is not a contract month either; a dated snapshot of any contract month of the root is.
    upsertDailyBars([{ symbol: 'ZC.c.0', date: AS_OF, close: 441.5, source: 'databento' }])
    expect(byKey(recomputeAlerts(AS_OF).open, 'data_stale:corn:ZC')!.payload).toMatchObject({ newest: '2026-10-20' })
    upsertPriceSnapshots([{ asOf: '2026-10-25', symbol: 'ZCZ26', price: 440, source: 'demo' }])
    expect(byKey(recomputeAlerts(AS_OF).open, 'data_stale:corn:ZC')!.payload).toMatchObject({ newest: '2026-10-25', ageDays: 14 })
    upsertContractBars([{ symbol: 'ZCH27', date: SNAP, open: null, high: null, low: null, close: 441.5, volume: null, openInterest: null, source: 'yahoo' }])
    expect(recomputeAlerts(AS_OF).open.filter((a) => a.kind === 'data_stale')).toEqual([])
  })

  it('fx_doc_threshold: approved and open FX legs at or above the BSP threshold without documents, one row per hedge', () => {
    seedFreshPrices()
    const fx = (id: string, o: Partial<Hedge> = {}) => hedge({ id, instrument: 'fx_forward', root: 'USDPHP', contractMonth: '2027-02', notionalUsd: 2_000_000, price: 58.5, linkedMonths: [{ month: '2027-02', share: 1 }], ...o })
    upsertHedge(fx('H-FX-OPEN'))
    upsertHedge(fx('H-FX-APPROVED', { status: 'approved', docThresholdMet: false }))
    upsertHedge(fx('H-FX-DOCS', { docThresholdMet: true }))
    upsertHedge(fx('H-FX-SMALL', { notionalUsd: 500_000 }))
    upsertHedge(fx('H-FX-CLOSED', { status: 'closed', closePrice: 59, closeDate: SNAP }))
    const res = recomputeAlerts(AS_OF)
    const rows = res.open.filter((a) => a.kind === 'fx_doc_threshold')
    expect(keys(rows)).toEqual(['fx_doc_threshold:corn:H-FX-APPROVED', 'fx_doc_threshold:corn:H-FX-OPEN'])
    expect(byKey(rows, 'fx_doc_threshold:corn:H-FX-OPEN')).toMatchObject({ severity: 'watch', commodity: 'corn', month: '2027-02', payload: { hedgeId: 'H-FX-OPEN', notionalUsd: 2_000_000, docThresholdUsd: 1_000_000, docThresholdMet: null } })
    expect(byKey(rows, 'fx_doc_threshold:corn:H-FX-OPEN')!.message).toContain('not recorded')
    expect(byKey(rows, 'fx_doc_threshold:corn:H-FX-APPROVED')!.message).toContain('recorded as not met')
  })
})

describe('recomputeAlerts: idempotency, acknowledgement, scope, tags', () => {
  it('re-running on an unchanged book raises and resolves nothing and keeps the same ids', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01'), req('M-SBM', { commodity: 'soymeal', month: '2027-03', p10: 9_500, p50: 10_000, p90: 10_500 })])
    upsertHedge(hedge({ id: 'H-ZM', commodity: 'soymeal', root: 'ZM', lots: 30 }))
    const first = recomputeAlerts(AS_OF)
    expect(first.raised).toBe(first.open.length)
    expect(first.open.length).toBeGreaterThanOrEqual(3)
    const again = recomputeAlerts(AS_OF)
    expect(again).toMatchObject({ raised: 0, resolved: 0 })
    expect(again.open.map((a) => a.id).sort()).toEqual(first.open.map((a) => a.id).sort())
    expect(listAlerts({})).toHaveLength(first.open.length)
  })

  it('an acknowledged alert stays open (same row, acknowledgement kept) while its condition holds and resolves when it clears', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    const a = byKey(recomputeAlerts(AS_OF).open, 'coverage_below_min:corn:2027-01')!
    const acked = acknowledgeAlert(a.id, 'desk')!
    expect(acked).toMatchObject({ id: a.id, acknowledgedBy: 'desk', resolvedAt: null })
    expect(acked.acknowledgedAt).not.toBeNull()
    const held = recomputeAlerts(AS_OF)
    expect(held).toMatchObject({ raised: 0, resolved: 0 })
    expect(byKey(held.open, 'coverage_below_min:corn:2027-01')).toMatchObject({ id: a.id, acknowledgedBy: 'desk', resolvedAt: null })
    upsertContract(contract({ id: 'C-JAN', deliveryMonth: '2027-01', quantityT: 85_000 }))
    const cleared = recomputeAlerts(AS_OF)
    expect(cleared.resolved).toBe(1)
    expect(byKey(cleared.open, 'coverage_below_min:corn:2027-01')).toBeUndefined()
    expect(listAlerts({ open: false })[0]).toMatchObject({ id: a.id, acknowledgedBy: 'desk' })
    expect(listAlerts({ open: false })[0].resolvedAt).not.toBeNull()
  })

  it('owns every kind but the value triggers, accepts the mark job’s whole-scope coverage and refuses another date, a partial scope or a shorter horizon', () => {
    expect([...OWNED_KINDS]).toEqual(ALERT_KINDS.filter((k) => k !== 'value_trigger_buy' && k !== 'value_trigger_restrict'))
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    const coverage = coverageFor({ asOf: AS_OF })
    const res = recomputeAlerts(AS_OF, { coverage })
    expect(cellKeys(res.open)).toEqual(['coverage_below_min:corn:2027-01'])
    expect(() => recomputeAlerts('2026-11-09', { coverage })).toThrow(/as of 2026-11-08, not 2026-11-09/)
    expect(() => recomputeAlerts(AS_OF, { coverage: coverageFor({ commodity: 'corn', asOf: AS_OF }) })).toThrow(/lacks feed_wheat/)
    expect(() => recomputeAlerts(AS_OF, { coverage: coverageFor({ asOf: AS_OF, horizonMonths: 6 }) })).toThrow(/spans 7 months, not the default 25/)
    expect(() => recomputeAlerts('yesterday')).toThrow(/ISO date/)
    expect(openAlerts()).toHaveLength(1)
  })

  it('refuses an as-of that is not a calendar date before any read or write (the hub regex lets a day overflow through)', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    expect(() => recomputeAlerts('2026-02-30')).toThrow(/calendar date \(got 2026-02-30\)/)
    expect(() => recomputeAlerts('2026-11-31')).toThrow(/calendar date/)
    expect(listAlerts({})).toEqual([])
    expect(recomputeAlerts('2026-11-08T10:00:00Z').open.length).toBeGreaterThan(0) // a datetime is truncated to its date
    expect(isCalendarDate('2024-02-29')).toBe(true)
    expect(isCalendarDate('2026-02-29')).toBe(false)
    expect(calendarDateOf('2026-11-08T10:00:00Z')).toBe('2026-11-08')
    expect(calendarDateSchema.safeParse('2026-02-30').success).toBe(false)
    expect(calendarDateSchema.safeParse('2026-02-28').success).toBe(true)
  })

  it('rows carry the book’s tag: DEMO when the book is entirely DEMO, live otherwise, unless the caller names one', () => {
    seedFreshPrices()
    expect(bookTag()).toBe('live')
    upsertRequirements([req('M-2027-01', { tag: 'DEMO' })])
    expect(bookTag()).toBe('DEMO')
    recomputeAlerts(AS_OF)
    expect(demoCounts().proc_alerts).toBe(1)
    upsertContract(contract({ id: 'C-LIVE', deliveryMonth: '2027-02', quantityT: 1_000 }))
    expect(bookTag()).toBe('live')
    useTestDb()
    ensureProcurement()
    seedFreshPrices()
    upsertRequirements([req('M-2027-01')])
    recomputeAlerts(AS_OF, { tag: 'DEMO' })
    expect(demoCounts().proc_alerts).toBe(1)
  })

  it('an open row keeps the tag of its first raise while its key fires: a live pass over a still-firing DEMO row neither replaces nor re-tags it (header)', () => {
    seedFreshPrices()
    upsertRequirements([req('M-2027-01', { tag: 'DEMO' })])
    const demo = recomputeAlerts(AS_OF)
    expect(demoCounts().proc_alerts).toBe(demo.open.length)
    const live = recomputeAlerts(AS_OF, { tag: 'live' })
    expect(live).toMatchObject({ raised: 0, resolved: 0 })
    expect(live.open.map((a) => a.id).sort()).toEqual(demo.open.map((a) => a.id).sort())
    expect(demoCounts().proc_alerts).toBe(demo.open.length)
  })
})
