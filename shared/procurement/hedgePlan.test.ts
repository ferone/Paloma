import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, TRANSITIONS, lotTonnes, monthRange, type Contract, type Hedge, type ResolvedRequirement } from '../procurement'
import { coverageLadder, type CoverageInputs } from './coverage'
import { hedgePlan, nextStepOf, noHedgeReason, planLayers, planOptions, reportPlan, type PlanLineInput, type PlanRec } from './hedgePlan'

const ZC = lotTonnes('ZC')
const AS_OF = '2026-11-19'
const MONTHS = monthRange('2026-11', 12)

const req = (month: string): ResolvedRequirement => ({ commodity: 'corn', entityId: 'all', month, p10: 63_000, p50: 90_000, p90: 124_000, sourceUsed: 'modeled', lineIds: [] })
const contract = (o: Pick<Contract, 'id' | 'deliveryMonth' | 'quantityT' | 'priceType'> & Partial<Contract>): Contract => ({
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: null,
  dischargePort: null,
  incoterm: 'CFR',
  tolerancePct: 0.05,
  shipmentStart: '2027-03-01',
  shipmentEnd: '2027-03-20',
  currency: 'USD',
  fixedPrice: null,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'na',
  status: 'open',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'DEMO',
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...o,
})
const hedge = (o: Pick<Hedge, 'id' | 'lots'> & Partial<Hedge>): Hedge => ({
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: '2026-11-06',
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
  tag: 'DEMO',
  ...o,
})

// Mar-27: 10 kt fixed physical, a 60 kt basis contract with 20 kt fixed, 200 lots of futures half on March,
// a bare call (100 lots at 0.4) and a collar (50 lots: call 0.35 bought, put −0.25 sold), and an FX forward.
const HEDGES: Hedge[] = [
  hedge({ id: 'H-FUT', lots: 200, linkedMonths: [{ month: '2027-03', share: 0.5 }, { month: '2027-04', share: 0.5 }] }),
  hedge({ id: 'H-CALL', instrument: 'option_call', lots: 100, strike: 480, premium: 12.5, delta: 0.4, deltaSource: 'black76', optionExpiry: '2027-02-19' }),
  hedge({ id: 'H-COL-C', instrument: 'option_call', lots: 50, strike: 500, premium: 9, delta: 0.35, deltaSource: 'black76', structureId: 'ST-1', structureKind: 'collar', optionExpiry: '2027-02-19' }),
  hedge({ id: 'H-COL-P', instrument: 'option_put', side: 'sell', lots: 50, strike: 420, premium: 9, delta: -0.25, deltaSource: 'black76', structureId: 'ST-1', structureKind: 'collar', optionExpiry: '2027-02-19' }),
  hedge({ id: 'H-FX', root: 'USDPHP', instrument: 'fx_forward', lots: 1, notionalUsd: 10_000_000, price: 63.5 }),
]
const inputs = (o: Partial<CoverageInputs> = {}): CoverageInputs => ({
  asOf: AS_OF,
  commodity: 'corn',
  requirements: MONTHS.map(req),
  contracts: [
    contract({ id: 'C-FIX', deliveryMonth: '2027-03', quantityT: 10_000, priceType: 'fixed', fixedPrice: 265 }),
    contract({ id: 'C-BASIS', deliveryMonth: '2027-03', quantityT: 60_000, priceType: 'basis', basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03' }),
  ],
  fixations: [{ id: 'F-1', contractId: 'C-BASIS', fixedAt: '2026-11-05', tonnes: 20_000, futuresPrice: 441.5, note: null }],
  hedges: HEDGES,
  inventory: [],
  policy: DEFAULT_POLICY,
  policyVersion: 1,
  referenceUsdT: {},
  ...o,
})
const byId = (hs: Hedge[]) => new Map(hs.map((h) => [h.id, h]))
const marOf = (i: CoverageInputs) => coverageLadder(i).cells.find((c) => c.month === '2027-03')!

describe('planLayers: the ladder cell split by instrument', () => {
  it('stock + physical + futures + calls + collars + other = the cell’s price-protected tonnes; options at their delta', () => {
    const cell = marOf(inputs())
    const l = planLayers(cell, byId(HEDGES))
    expect(l.physicalT).toBeCloseTo(30_000, 6) // 10 kt fixed + 20 kt of the basis contract fixed
    expect(l.futuresT).toBeCloseTo(100 * ZC, 6)
    expect(l.callsT).toBeCloseTo(40 * ZC, 6)
    expect(l.collarsT).toBeCloseTo(50 * ZC * (0.35 + 0.25), 6) // the sold put adds cover: (−1) × (−0.25)
    expect(l.inventoryT + l.physicalT + l.futuresT + l.callsT + l.collarsT + l.otherT).toBeCloseTo(cell.priceProtectedT, 6)
    expect(l.priceOpenT).toBeCloseTo(40_000, 6) // bought on basis, futures not fixed
    expect(l.openT).toBeCloseTo(90_000 - cell.priceProtectedT, 6)
    expect(l.netShortT).toBe(0)
  })

  it('a net-short derivative book protects nothing: its layers are 0 and the short is said, the sum still holding', () => {
    const short = [hedge({ id: 'H-SHORT', side: 'sell', lots: 50 })]
    const cell = marOf(inputs({ hedges: short }))
    const l = planLayers(cell, byId(short))
    expect(l).toMatchObject({ futuresT: 0, callsT: 0, collarsT: 0, otherT: 0 })
    expect(l.netShortT).toBeCloseTo(50 * ZC, 6)
    expect(l.inventoryT + l.physicalT).toBeCloseTo(cell.priceProtectedT, 6)
  })

  it('lists the booked options, a collar’s two legs as one entry with its cap, floor and expiry', () => {
    const opts = planOptions(marOf(inputs()), byId(HEDGES))
    expect(opts).toHaveLength(2)
    expect(opts[0]).toMatchObject({ hedgeId: 'H-CALL', kind: 'call', capQuote: 480, floorQuote: null, unit: '¢/bu', expiry: '2027-02-19', notionalT: 100 * ZC })
    expect(opts[1]).toMatchObject({ hedgeId: 'H-COL-C', structureId: 'ST-1', kind: 'collar', capQuote: 500, floorQuote: 420, lots: 50 })
    expect(opts[1].coverT).toBeCloseTo(50 * ZC * 0.6, 6)
    // A row booked before its expiry was stamped reads the exchange calendar (ZCH27: 19 Feb 2027).
    const old = HEDGES.map((h) => (h.id === 'H-CALL' ? { ...h, optionExpiry: null } : h))
    expect(planOptions(marOf(inputs({ hedges: old })), byId(old))[0].expiry).toBe('2027-02-19')
  })
})

describe('nextStepOf: who moves an action next (persona-free)', () => {
  it('the desk submits; an approval waits on its tier and above; the Head of Procurement advises on a derivative', () => {
    expect(nextStepOf({ state: null, ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }, true)).toEqual({ step: 'submit', who: ['desk'], label: 'Desk submits' })
    expect(nextStepOf({ state: null, ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }, false).step).toBe('none')
    expect(nextStepOf({ state: 'submitted', ladder: 'physical', requiredTier: 'cfo', decidedBy: null }, true)).toEqual({ step: 'approve', who: ['cfo', 'risk_committee'], label: 'CFO or Risk Committee approves' })
    expect(nextStepOf({ state: 'submitted', ladder: 'derivative', requiredTier: 'treasury', decidedBy: null }, true)).toEqual({ step: 'approve', who: ['treasury', 'cfo', 'risk_committee'], label: 'Treasury, CFO or Risk Committee approves (Head of Procurement advises)' })
  })

  it('a derivative executes by a signatory other than its approver; physical by the desk; closed states say so', () => {
    expect(nextStepOf({ state: 'approved', ladder: 'derivative', requiredTier: 'treasury', decidedBy: 'cfo' }, true)).toMatchObject({ step: 'execute', who: ['treasury', 'risk_committee'], label: expect.stringContaining('not the CFO, who approved') })
    expect(nextStepOf({ state: 'approved', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: 'head_procurement' }, true)).toMatchObject({ step: 'execute', who: ['desk'] })
    expect(nextStepOf({ state: 'executed', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: 'cfo' }, true).step).toBe('done')
    expect(nextStepOf({ state: 'rejected', ladder: 'derivative', requiredTier: 'treasury', decidedBy: 'cfo' }, true).step).toBe('closed')
  })
})

describe('hedgePlan: rows per delivery month, this month’s to-dos across them', () => {
  const ladder = coverageLadder(inputs())
  const rec = (o: Partial<PlanRec> & Pick<PlanRec, 'id' | 'deliveryMonth'>): PlanRec => ({ action: 'layer', instrument: 'cfr_basis_fix_futures', tonnes: 10_000, text: 't', hedge: null, requiredTier: 'head_procurement', approvalId: null, ...o })
  const windows: Record<number, { from: string; to: string }> = { 1: { from: '2026-11-20', to: '2026-12-15' }, 2: { from: '2027-01-05', to: '2027-02-01' }, 3: { from: '2027-02-01', to: '2027-03-01' } }
  const line = (recs: PlanRec[], approvals: PlanLineInput['approvals'] = new Map(), pending: PlanLineInput['pending'] = []): PlanLineInput => ({
    line: 'corn',
    cells: ladder.cells,
    hedges: HEDGES,
    run: { id: 7, asOf: AS_OF },
    recs,
    windowOf: (r) => windows[r.id],
    submittable: (r) => r.tonnes > 0,
    approvals,
    ladderOf: (r) => (r.instrument === 'call' || r.instrument === 'collar' ? 'derivative' : 'physical'),
    pending,
    cfar: null,
    optionMarks: new Map(),
  })

  it('twelve delivery months; a window open this month is a to-do, a later one is not; a submitted approval is due whatever its window', () => {
    const plan = hedgePlan([line([rec({ id: 1, deliveryMonth: '2027-03' }), rec({ id: 2, deliveryMonth: '2027-05' }), rec({ id: 3, deliveryMonth: '2027-06', approvalId: 40 })], new Map([[40, { state: 'submitted', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }]]))], AS_OF, DEFAULT_POLICY)
    expect(plan.month).toBe('2026-11')
    expect(plan.lines[0].rows.map((r) => r.month)).toEqual(MONTHS)
    expect(plan.thisMonth.items.map((x) => [x.recommendationId, x.next.step])).toEqual([
      [1, 'submit'],
      [3, 'approve'],
    ])
    expect(plan.thisMonth.premiumPhp).toBeNull()
    const mar = plan.lines[0].rows.find((r) => r.month === '2027-03')!
    // A CFR basis contract grows the physical layer (bought on basis, priced as its futures are fixed).
    expect(mar.action).toMatchObject({ layer: 'physical', dueNow: true, next: { label: 'Desk submits' } })
    // Lead ≥ 3 with tonnes and no comparison stored: said, not blank.
    expect(mar.action!.noHedgeReason).toContain('re-run the strategy')
  })

  it('an open approval no card links is on its delivery months and a to-do once, at its first; one a card links is the card’s', () => {
    const pending: PlanLineInput['pending'] = [
      { approval: { id: 1, state: 'submitted', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }, title: 'Corn 60,000 t US FOB, Apr-2027', layer: 'physical', months: [{ month: '2027-04', tonnes: 60_000 }] },
      { approval: { id: 9, state: 'approved', ladder: 'derivative', requiredTier: 'treasury', decidedBy: 'treasury' }, title: 'Corn ZCK27 collar', layer: 'options', months: [{ month: '2027-04', tonnes: 2_540 }, { month: '2027-05', tonnes: 2_540 }] },
      { approval: { id: 40, state: 'submitted', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }, title: 'linked', layer: 'physical', months: [{ month: '2027-06', tonnes: 10_000 }] },
    ]
    const plan = hedgePlan([line([rec({ id: 3, deliveryMonth: '2027-06', approvalId: 40 })], new Map([[40, { state: 'submitted', ladder: 'physical', requiredTier: 'head_procurement', decidedBy: null }]]), pending)], AS_OF, DEFAULT_POLICY)
    const rows = plan.lines[0].rows
    expect(rows.find((r) => r.month === '2027-04')!.pending.map((p) => [p.approvalId, p.tonnes, p.next.step])).toEqual([
      [1, 60_000, 'approve'],
      [9, 2_540, 'execute'],
    ])
    expect(rows.find((r) => r.month === '2027-05')!.pending.map((p) => p.approvalId)).toEqual([9])
    expect(rows.find((r) => r.month === '2027-06')!.pending).toEqual([]) // the card's own approval
    expect(plan.thisMonth.items.map((x) => [x.recommendationId, x.approvalId, x.month, x.next.label])).toEqual([
      [3, 40, '2027-06', 'Head of Procurement, CFO or Risk Committee approves'],
      [null, 1, '2027-04', 'Head of Procurement, CFO or Risk Committee approves'],
      [null, 9, '2027-04', 'CFO or Risk Committee executes (not the Treasury, who approved)'],
    ])
  })

  it('expiry watch (Stage 6): each open option judged today, a collar as one, the decisions a to-do of the derivative signatories', () => {
    const marks = new Map([
      ['H-CALL', { settle: { quote: 500, date: '2027-02-09' }, valueQuote: 21, decidedBy: 'cfo' as const }],
      ['H-COL-C', { settle: { quote: 500, date: '2027-02-09' }, valueQuote: 9.5, decidedBy: 'treasury' as const }],
      ['H-COL-P', { settle: { quote: 500, date: '2027-02-09' }, valueQuote: 0.2, decidedBy: 'treasury' as const }],
    ])
    const plan = hedgePlan([{ ...line([]), optionMarks: marks }], AS_OF, DEFAULT_POLICY, { today: '2027-02-10', warnDays: 10, usdPhp: 60 })
    expect(plan.today).toBe('2027-02-10')
    expect(plan.expiries.map((e) => [e.hedgeId, e.kind, e.watch.window, e.watch.moneyness, e.watch.action])).toEqual([
      ['H-CALL', 'call', 'watch', 'in', 'exercise_or_sell'],
      ['H-COL-C', 'collar', 'watch', 'above_cap', 'exercise_or_sell'],
    ])
    expect(plan.expiries[0].next.label).toBe('Treasury or Risk Committee decides at expiry (not the CFO, who approved)')
    const mar = plan.lines[0].rows.find((r) => r.month === '2027-03')!
    expect(mar.options.every((o) => o.watch != null)).toBe(true)
    expect(plan.thisMonth.items.filter((x) => x.recommendationId == null && x.approvalId == null).map((x) => x.title)).toEqual([
      'call H-CALL 2027-03, expires 2027-02-19: exercise at expiry, or sell',
      'collar H-COL-C 2027-03, expires 2027-02-19: exercise at expiry, or sell',
    ])
    // Months ahead of the window: held, not a to-do; an approved option not yet executed is not a position.
    const early = hedgePlan([{ ...line([]), optionMarks: marks }], AS_OF, DEFAULT_POLICY, { today: AS_OF, warnDays: 10, usdPhp: 60 })
    expect(early.expiries.map((e) => e.watch.action)).toEqual(['hold', 'hold'])
    expect(early.thisMonth.items).toEqual([])
  })

  it('unwind: stock and physical price the month to its target while bought derivatives sit on it', () => {
    const covered = coverageLadder(inputs({ contracts: [contract({ id: 'C-FIX', deliveryMonth: '2027-03', quantityT: 80_000, priceType: 'fixed', fixedPrice: 265 })], fixations: [] }))
    const plan = hedgePlan([{ ...line([]), cells: covered.cells }], AS_OF, DEFAULT_POLICY)
    const mar = plan.lines[0].rows.find((r) => r.month === '2027-03')!
    expect(mar.unwind).toMatchObject({ hedgeIds: ['H-FUT', 'H-CALL', 'H-COL-C'] })
    expect(mar.unwind!.why).toMatch(/^stock and physical price 89% of 2027-03 \(target 85%\): H-FUT, H-CALL, H-COL-C protect tonnes already priced — unwind \(sell\) them$/)
    expect(plan.lines[0].rows.find((r) => r.month === '2027-04')!.unwind).toBeNull()
  })

  it('who acts is read off the transition table, never a copy of it', () => {
    const approvers = (ladder: 'physical' | 'derivative') => TRANSITIONS.submitted.filter((t) => t.action === 'approve' && t.ladders?.includes(ladder)).flatMap((t) => t.personas)
    for (const ladder of ['physical', 'derivative'] as const) expect(nextStepOf({ state: 'submitted', ladder, requiredTier: approvers(ladder)[0], decidedBy: null }, true).who).toEqual(approvers(ladder))
    const executors = TRANSITIONS.approved.filter((t) => t.action === 'execute' && t.ladders?.includes('derivative')).flatMap((t) => t.personas)
    expect(nextStepOf({ state: 'approved', ladder: 'derivative', requiredTier: 'treasury', decidedBy: 'risk_committee' }, true).who).toEqual(executors.filter((p) => p !== 'risk_committee'))
  })

  it('an option to-do carries its premium; the month total sums them; a near month says why no option was compared', () => {
    const hedge = { premiumPhpTotal: 1_250_000 } as unknown as NonNullable<PlanRec['hedge']>
    const plan = hedgePlan([line([rec({ id: 1, deliveryMonth: '2027-03', instrument: 'collar', hedge }), rec({ id: 3, deliveryMonth: '2027-01', instrument: 'physical_fixed' })])], AS_OF, DEFAULT_POLICY)
    expect(plan.thisMonth.items).toHaveLength(1)
    expect(plan.thisMonth.items[0]).toMatchObject({ layer: 'options', premiumPhp: 1_250_000, next: { who: ['desk'] } })
    expect(plan.thisMonth.premiumPhp).toBe(1_250_000)
    expect(noHedgeReason('corn', { monthsAhead: 2, bucket: 'M0-2' }, DEFAULT_POLICY)).toContain('bought physical at a fixed price')
    // On paper: the months that need something, each comparison trimmed to its pick.
    const paper = reportPlan({ ...plan, lines: plan.lines.map((l) => ({ ...l, rows: l.rows.map((x) => (x.action?.hedge ? { ...x, action: { ...x.action, hedge: { ...x.action.hedge, pick: 'collar' as const, candidates: [{ kind: 'lock' }, { kind: 'collar' }] as never } } } : x)) })) })
    expect(paper.lines[0].rows.map((x) => x.month)).toEqual(['2027-01', '2027-03'])
    expect(paper.lines[0].rows[1].action!.hedge!.candidates.map((c) => c.kind)).toEqual(['collar'])
    expect(paper.thisMonth).toEqual(plan.thisMonth)
    expect(noHedgeReason('sugar', { monthsAhead: 5, bucket: 'M5-6' }, DEFAULT_POLICY)).toContain('no listed future')
  })
})
