import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { useTestDb } from '../db/client.js'
import { BUSINESS_UNITS, DEFAULT_COEFFICIENTS, DEFAULT_POLICY, type Approval, type CfarResult, type Contract, type Decision, type Hedge, type Inventory, type ProcPolicy, type RequirementLine, type Supplier } from '../../shared/procurement.js'
import { tariffFor } from '../../shared/procurement/landedCost.js'
import { FREIGHT_ROUTES, FX_FORWARDS, LANDED_PARAMS, POLICY_EVENTS, TARIFF_ROWS } from './reference-data.js'
import {
  ProcInvariantError,
  ProcNotFoundError,
  acknowledgeAlert,
  addFixation,
  appendPolicy,
  auditProc,
  budgetFor,
  canonicalJson,
  createApproval,
  currentPolicy,
  deleteDemoRows,
  deleteInventory,
  deleteRequirements,
  demoCounts,
  ensureCoefficients,
  ensureCommodities,
  ensureEntities,
  ensurePolicy,
  ensureProcurement,
  ensureReferenceData,
  getContract,
  getDecision,
  getHedge,
  getSupplier,
  hashRow,
  insertDecision,
  landedParamsFor,
  latestBudgetVersion,
  latestGroupMark,
  latestMark,
  latestSnapshot,
  listAlerts,
  listApprovals,
  listAudit,
  listBudgets,
  listCoefficients,
  listCommodities,
  listConsumptionModels,
  listContracts,
  listDecisions,
  listEntities,
  listFixations,
  listFxForwards,
  listGroupMarks,
  listHedges,
  listInventory,
  listMarks,
  listPolicyEvents,
  listPolicyVersions,
  listRequirements,
  listSuppliers,
  listTariffs,
  openAlerts,
  patchCoefficient,
  policyVersion,
  raiseAlert,
  resolveAlert,
  resolveAlertsNotIn,
  setContractStatus,
  setHedgeStatus,
  updateApproval,
  upsertBudgets,
  upsertConsumptionModel,
  upsertContract,
  upsertDecisionOutcome,
  upsertFreightRoute,
  upsertFxForwards,
  upsertGroupMark,
  upsertHedge,
  upsertInventory,
  upsertLandedParams,
  upsertMark,
  upsertPolicyEvent,
  upsertPriceSnapshots,
  upsertRequirements,
  upsertSupplier,
  upsertTariff,
  verifyChain,
  withTransaction,
  type MarkInput,
} from './repo.js'

/** The options-program columns (088) a hedge reads back as null when it was stored without them. */
const NO_OPTION_FIELDS = { structureId: null, structureKind: null, optionExpiry: null, quoteSource: null, quoteAt: null, impliedVol: null, parentHedgeId: null, closeReason: null }

/** The thrown error, so a test can read its class and SQLite code. */
function caught(fn: () => unknown): unknown {
  try {
    fn()
  } catch (err) {
    return err
  }
  throw new Error('expected a throw')
}

const REFERENCE_TABLES = ['proc_commodities', 'proc_entities', 'proc_coefficients', 'proc_policy_versions', 'proc_tariff_rates', 'proc_freight_routes', 'proc_landed_params', 'proc_fx_forwards', 'proc_policy_events'] as const

function useFreshDb() {
  const db = useTestDb()
  ensureProcurement()
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  return { db, count }
}

const contract = (id: string, o: Partial<Contract> = {}): Contract => ({
  id,
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: 'New Orleans',
  dischargePort: 'Mariveles',
  incoterm: 'CFR',
  quantityT: 35_000,
  tolerancePct: 0.05,
  shipmentStart: '2026-11-05',
  shipmentEnd: '2026-11-18',
  deliveryMonth: '2026-12',
  priceType: 'basis',
  currency: 'USD',
  fixedPrice: null,
  basis: 50,
  futuresRoot: 'ZC',
  futuresMonth: '2027-03',
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'in',
  status: 'open',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'live',
  createdAt: '2026-10-01T02:00:00Z',
  updatedAt: '2026-10-01T02:00:00Z',
  ...o,
})

const hedge = (id: string, o: Partial<Hedge> = {}): Hedge => ({
  id,
  entityId: 'bmeg',
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 150,
  notionalUsd: null,
  price: 455.25,
  strike: null,
  premium: null,
  delta: 1,
  deltaSource: 'linear',
  tradeDate: '2026-10-21',
  counterparty: 'SMC Treasury',
  linkedMonths: [{ month: '2027-02', share: 0.5 }, { month: '2027-03', share: 0.5 }],
  status: 'open',
  closePrice: null,
  closeDate: null,
  approvalId: null,
  executedVia: 'SMC',
  hedgeAccounted: false,
  docThresholdMet: true,
  ndfNoPreterminate: true,
  notes: null,
  tag: 'live',
  ...o,
})

const inventory = (id: string, asOf: string, tonnes: number, o: Partial<Inventory> = {}): Inventory => ({ id, entityId: 'bmeg', commodity: 'corn', asOf, location: 'Mariveles silo', tonnes, avgCostPhpT: 20_850, source: 'test', tag: 'live', ...o })

const requirement = (id: string, o: Partial<RequirementLine> = {}): RequirementLine => ({ id, entityId: 'bmeg', commodity: 'corn', month: '2027-01', scenario: 'base', source: 'modeled', p10: 80_000, p50: 90_000, p90: 105_000, derivation: null, modelId: null, asOf: '2026-11-06', tag: 'live', ...o })

const supplier = (id: string, o: Partial<Supplier> = {}): Supplier => ({ id, name: `Supplier ${id}`, kind: 'trader', country: 'US', origins: ['US'], commodities: ['corn', 'soymeal'], accredited: true, notes: null, sourceNote: null, tag: 'live', ...o })

const approval = (o: Partial<Approval> = {}): Omit<Approval, 'id' | 'createdAt' | 'updatedAt'> => ({
  subjectType: 'contract',
  subjectId: 'C1',
  commodity: 'corn',
  ladder: 'physical',
  notionalPhp: 903_830_000,
  notionalUsd: 14_200_000,
  volumeT: 60_000,
  windowStart: '2027-03-15',
  windowEnd: '2027-04-10',
  state: 'submitted',
  requiredTier: 'cfo',
  makerPersona: 'desk',
  decidedBy: null,
  decisionNote: null,
  policyVersion: 1,
  policyBreach: false,
  evidence: { pricesAsOf: '2026-11-06', forecastRunId: 7 },
  tag: 'live',
  ...o,
})

const decision = (id: string, o: Partial<Decision> = {}): Decision => ({
  id,
  asOf: '2026-11-06',
  commodity: 'corn',
  entityId: 'bmeg',
  kind: 'recommendation',
  targetMonth: '2027-03',
  action: 'buy_physical',
  tonnes: 30_000,
  rationale: 'ratable tranche',
  signals: { pctile: 0.3 },
  referenceUsdT: 229.22,
  referencePhpT: 14_477,
  benchmarks: { ratablePhpT: 14_500, budgetLockPhpT: null, futuresCurvePhpT: 14_600 },
  forecastRunId: null,
  policyVersion: 1,
  approvalId: null,
  overrideOf: null,
  reasonCode: null,
  tag: 'live',
  createdAt: '',
  outcome: null,
  ...o,
})

const cfar: CfarResult = {
  asOf: '2026-11-06',
  horizonMonths: 12,
  paths: 10,
  seed: 20261108,
  currency: 'PHP',
  expectedCostPhp: 1,
  p05Php: 1,
  p50Php: 1,
  p95Php: 2,
  cfar95Php: 1,
  cfar95Pct: 0.5,
  budgetPhp: null,
  budgetAtRisk: null,
  byCommodity: [],
  earningsAtRisk: null,
  sensitivities: [],
  inputs: { vols: {}, corr: [], factors: [], source: 'default', windowMonths: 36 },
  modeled: true,
  note: 'test',
}

const mark = (asOf: string, usdPhp: number): MarkInput => ({
  asOf,
  commodity: 'corn',
  prices: { root: 'ZC', months: [{ month: '2027-03', settle: 455.25, source: 'yahoo', asOf }], front: null, fx: { usdPhp, audPhp: null, asOf, source: 'test' }, note: null },
  coverage: { commodity: 'corn', asOf, policyVersion: 1, cells: [], summary: { next3mPriceProtectedPct: null, next12mPriceProtectedPct: null, next12mVolumeSecuredPct: null, derivativeSharePct: null, daysOfCover: null, breaches: 0 } },
  exposure: { commodity: 'corn', openTonnesByMonth: [], hedgeMtmUsd: null, hedgeMtmPhp: null, contractMtmUsd: null, realisedYtdUsd: null, ppvVsBudgetPhp: null, ppvSplit: null, marginStressUsd: null },
  risk: { commodity: 'corn', expectedPhp: 1, cfar95Php: 2, openTonnes: 3 },
  jobRunId: null,
  tag: 'live',
})

describe('procurement repo: ensure functions', () => {
  it('seeds the spec-derived and reference rows idempotently: running everything twice yields identical counts', () => {
    const { count } = useFreshDb()
    const before = Object.fromEntries(REFERENCE_TABLES.map((t) => [t, count(t)]))
    ensureCommodities()
    ensureEntities()
    ensureCoefficients()
    ensurePolicy()
    ensureReferenceData()
    ensureProcurement()
    expect(Object.fromEntries(REFERENCE_TABLES.map((t) => [t, count(t)]))).toEqual(before)
    expect(before).toEqual({
      proc_commodities: 8,
      proc_entities: 7,
      proc_coefficients: DEFAULT_COEFFICIENTS.length,
      proc_policy_versions: 1,
      proc_tariff_rates: TARIFF_ROWS.length,
      proc_freight_routes: FREIGHT_ROUTES.length,
      proc_landed_params: LANDED_PARAMS.length,
      proc_fx_forwards: FX_FORWARDS.length,
      proc_policy_events: POLICY_EVENTS.length,
    })
    const corn = listCommodities().find((c) => c.id === 'corn')
    expect(corn).toMatchObject({ sort: 1, label: 'Yellow corn', asset: 'corn', priceBasis: 'futures', hsCode: '1005.90', hedgeable: true, subLineOf: null })
    expect(listCommodities().find((c) => c.id === 'molasses')).toMatchObject({ hedgeable: false, subLineOf: 'sugar' })
    expect(listEntities()).toEqual(BUSINESS_UNITS)
    expect(listPolicyEvents().map((e) => e.id)).toEqual(['eo62_sugar', 'bsp_circular_1212', 'eo129_mav_2026', 'wasde_release_2026_11', 'eo62_corn_reversion'])
    expect(listPolicyEvents({ commodity: 'corn', activeOn: '2026-11-10' }).map((e) => e.id)).toEqual(['bsp_circular_1212', 'eo129_mav_2026'])
  })

  it('ensurePolicy seeds version 1 from DEFAULT_POLICY and a second call adds no row', () => {
    const { count } = useFreshDb()
    const v1 = ensurePolicy()
    expect(v1).toMatchObject({ version: 1, setBy: 'system', note: 'default policy (proposal)' })
    expect(v1.policy).toEqual(DEFAULT_POLICY)
    expect(ensurePolicy().version).toBe(1)
    expect(currentPolicy().version).toBe(1)
    expect(count('proc_policy_versions')).toBe(1)
    const versions = listPolicyVersions()
    expect(versions).toHaveLength(1)
    expect(versions[0]).not.toHaveProperty('policy')
  })

  it('appendPolicy validates, appends version 2 and audits the version numbers', () => {
    const { count } = useFreshDb()
    const next: ProcPolicy = { ...DEFAULT_POLICY, hardRules: { ...DEFAULT_POLICY.hardRules, timeTriggerBizDays: 12 } }
    const v2 = appendPolicy(next, 'admin', 'desk asked for a longer top-up window')
    expect(v2).toMatchObject({ version: 2, setBy: 'admin', note: 'desk asked for a longer top-up window' })
    expect(v2.policy.hardRules.timeTriggerBizDays).toBe(12)
    expect(currentPolicy().version).toBe(2)
    expect(policyVersion(1)?.policy).toEqual(DEFAULT_POLICY)
    expect(policyVersion(9)).toBeNull()
    const rows = listAudit({ entity: 'policy' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entityId: '2', action: 'policy_update', actorPersona: 'admin', actorNote: null, reason: 'desk asked for a longer top-up window', before: 1, after: 2 })

    const v3 = appendPolicy(next, 'pin-holder', null)
    expect(listAudit({ entity: 'policy', entityId: '3' })[0]).toMatchObject({ actorPersona: 'admin', actorNote: 'pin-holder' })
    expect(v3.version).toBe(3)

    const broken = { ...next, ladder: { ...next.ladder, contract: next.ladder.contract.map((b, i) => (i === 0 ? { ...b, minPct: 110, maxPct: 100 } : b)) } }
    expect(() => appendPolicy(broken, 'admin', null)).toThrow(ZodError)
    expect(count('proc_policy_versions')).toBe(3)
    expect(verifyChain()).toMatchObject({ ok: true, rows: 2 })
  })

  it('patchCoefficient keeps the edit on re-ensure and audits before/after', () => {
    useFreshDb()
    const after = patchCoefficient('malt_kg_per_hl', { value: 6.2, low: null, askSmc: false }, 'cfo', 'client grist figure')
    expect(after).toMatchObject({ id: 'malt_kg_per_hl', value: 6.2, low: null, high: 6.5, askSmc: false })
    ensureCoefficients()
    ensureProcurement()
    expect(listCoefficients().find((c) => c.id === 'malt_kg_per_hl')).toMatchObject({ value: 6.2, low: null, askSmc: false })
    const [row] = listAudit({ entity: 'coefficient', entityId: 'malt_kg_per_hl' })
    expect(row).toMatchObject({ action: 'update', actorPersona: 'cfo', reason: 'client grist figure' })
    expect(row.before).toMatchObject({ value: 5.8, low: 5, askSmc: true })
    expect(row.after).toMatchObject({ value: 6.2, low: null, askSmc: false })
    expect(() => patchCoefficient('nope', { value: 1 }, 'cfo')).toThrow(ProcNotFoundError)
  })
})

describe('procurement repo: requirements, models, budgets, suppliers', () => {
  it('upsertRequirements updates on the natural key and deleteRequirements refuses an empty filter', () => {
    useFreshDb()
    expect(upsertRequirements([requirement('R1'), requirement('R2', { entityId: 'magnolia', p10: 15_000, p50: 20_000, p90: 24_000 })])).toBe(2)
    expect(listRequirements()).toHaveLength(2)
    upsertRequirements([requirement('R1', { p50: 95_000, derivation: null, asOf: '2026-11-08' })])
    expect(listRequirements({ entityId: 'bmeg' })).toMatchObject([{ id: 'R1', p50: 95_000, asOf: '2026-11-08' }])
    upsertRequirements([requirement('R1-other-id', { p50: 97_000 })])
    const rows = listRequirements({ entityId: 'bmeg' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'R1', p50: 97_000 })
    expect(() => deleteRequirements({})).toThrow(/filter/)
    expect(deleteRequirements({ tag: 'DEMO' })).toBe(0)
    expect(deleteRequirements({ commodity: 'corn', entityId: 'magnolia' })).toBe(1)
    expect(listRequirements()).toHaveLength(1)
  })

  it('listRequirements filters by month range, source and commodity', () => {
    useFreshDb()
    const months = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04']
    upsertRequirements(months.map((month) => requirement(`M-${month}`, { month })))
    upsertRequirements([requirement('P-2027-01', { month: '2027-01', source: 'plan', p50: 80_000, p10: 70_000, p90: 90_000 }), requirement('W-2027-01', { month: '2027-01', commodity: 'feed_wheat', entityId: 'bmeg' })])
    expect(listRequirements({ commodity: 'corn', from: '2027-01', to: '2027-02' }).map((r) => r.id)).toEqual(['M-2027-01', 'P-2027-01', 'M-2027-02'])
    expect(listRequirements({ commodity: 'corn', from: '2027-03-15', to: '2027-12-31' }).map((r) => r.month)).toEqual(['2027-03', '2027-04'])
    expect(listRequirements({ source: 'plan' })).toMatchObject([{ id: 'P-2027-01', p50: 80_000 }])
    expect(listRequirements({ commodity: 'feed_wheat' })).toHaveLength(1)
    expect(listRequirements({ scenario: 'stress' })).toHaveLength(0)
  })

  it('stores consumption models, budgets per version and suppliers with their JSON columns', () => {
    useFreshDb()
    const model = upsertConsumptionModel({
      id: 'CM-bmeg-corn',
      entityId: 'bmeg',
      commodity: 'corn',
      spec: { driver: { kind: 'constant', annualT: 2_700_000, unit: 't', seasonalityCoefficientId: 'feed_season' }, coefficientIds: ['corn_share_feed', 'corn_import_share'], scalePrior: { low: 760_000, high: 1_490_000, unit: 't', note: 'national-share range' }, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 }, lossPct: 0.01, note: null },
      tag: 'live',
    })
    expect(model.spec.coefficientIds).toEqual(['corn_share_feed', 'corn_import_share'])
    expect(listConsumptionModels({ commodity: 'corn' })).toHaveLength(1)
    upsertConsumptionModel({ ...model, spec: { ...model.spec, lossPct: 0.02 } })
    expect(listConsumptionModels()[0].spec.lossPct).toBe(0.02)

    const budget = (id: string, version: number, month: string, usd: number) => ({ id, fiscalYear: 2027, version, commodity: 'corn' as const, month, budgetUsdT: usd, budgetPhpT: usd * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-06T00:00:00Z', setBy: 'admin', tag: 'live' as const })
    expect(latestBudgetVersion(2027)).toBe(0)
    expect(upsertBudgets([budget('B1', 1, '2027-01', 330), budget('B2', 1, '2027-02', 331)])).toBe(2)
    expect(upsertBudgets([budget('B3', 2, '2027-01', 340)])).toBe(1)
    expect(latestBudgetVersion(2027)).toBe(2)
    expect(budgetFor('corn', '2027-01')).toMatchObject({ id: 'B3', version: 2, budgetUsdT: 340 })
    expect(budgetFor('corn', '2027-02')).toMatchObject({ id: 'B2', version: 1 })
    expect(budgetFor('corn', '2027-03')).toBeNull()
    upsertBudgets([budget('B1-again', 1, '2027-01', 335)])
    expect(listBudgets({ version: 1 }).map((b) => [b.id, b.budgetUsdT])).toEqual([['B1', 335], ['B2', 331]])

    upsertSupplier(supplier('S-1'))
    upsertSupplier(supplier('S-2', { name: 'Maltster', kind: 'maltster', country: 'BE', origins: ['EU'], commodities: ['malt'], accredited: false }))
    expect(getSupplier('S-1')).toMatchObject({ origins: ['US'], commodities: ['corn', 'soymeal'], accredited: true })
    expect(listSuppliers({ commodity: 'malt' }).map((s) => s.id)).toEqual(['S-2'])
    upsertSupplier(supplier('S-1', { accredited: false, notes: 'audit pending' }))
    expect(getSupplier('S-1')).toMatchObject({ accredited: false, notes: 'audit pending' })
    expect(listSuppliers()).toHaveLength(2)
  })
})

describe('procurement repo: book', () => {
  it('contracts round-trip, filter and audit their status changes', () => {
    useFreshDb()
    upsertContract(contract('C1'))
    upsertContract(contract('C2', { deliveryMonth: '2027-02', status: 'approved', priceType: 'fixed', fixedPrice: 262, basis: null, futuresRoot: null, futuresMonth: null, origin: 'BR' }))
    expect(getContract('C1')).toEqual(contract('C1'))
    expect(listContracts({ status: ['open'] }).map((c) => c.id)).toEqual(['C1'])
    expect(listContracts({ deliveryFrom: '2027-01', deliveryTo: '2027-12' }).map((c) => c.id)).toEqual(['C2'])
    expect(listContracts({ commodity: 'soymeal' })).toHaveLength(0)
    upsertContract(contract('C1', { quantityT: 36_000, updatedAt: '2026-10-02T00:00:00Z' }))
    const updated = getContract('C1')!
    expect(updated).toMatchObject({ quantityT: 36_000, createdAt: '2026-10-01T02:00:00Z' })
    expect(updated.updatedAt > '2026-10-02T00:00:00Z').toBe(true)
    expect(updated.updatedAt).toBe(getContract('C1')!.updatedAt)

    const shipped = setContractStatus('C1', 'shipped', 'desk', 'vessel sailed')
    expect(shipped.status).toBe('shipped')
    expect(listAudit({ entity: 'contract', entityId: 'C1' })[0]).toMatchObject({ action: 'update', actorPersona: 'desk', reason: 'vessel sailed', before: { status: 'open' }, after: { status: 'shipped' } })
    expect(() => setContractStatus('nope', 'open', 'desk')).toThrow(ProcNotFoundError)
    expect(verifyChain().ok).toBe(true)
  })

  it('fixations get table-assigned string ids and never exceed the contract quantity plus tolerance', () => {
    useFreshDb()
    upsertContract(contract('C1'))
    const f1 = addFixation({ contractId: 'C1', fixedAt: '2026-10-05', tonnes: 20_000, futuresPrice: 455.25, note: null })
    const f2 = addFixation({ contractId: 'C1', fixedAt: '2026-10-09', tonnes: 15_000, futuresPrice: 448, note: 'balance' })
    expect([f1.id, f2.id]).toEqual(['1', '2'])
    expect(listFixations('C1')).toEqual([f1, f2])
    expect(() => addFixation({ contractId: 'C1', fixedAt: '2026-10-10', tonnes: 2_000, futuresPrice: 450, note: null })).toThrow(ProcInvariantError)
    expect(addFixation({ contractId: 'C1', fixedAt: '2026-10-10', tonnes: 1_750, futuresPrice: 450, note: null }).id).toBe('3')
    expect(() => addFixation({ contractId: 'nope', fixedAt: '2026-10-10', tonnes: 1, futuresPrice: 450, note: null })).toThrow(ProcNotFoundError)
    expect(listFixations()).toHaveLength(3)
    upsertContract(contract('C2', { deliveryMonth: '2027-02' }))
    addFixation({ contractId: 'C2', fixedAt: '2026-10-11', tonnes: 5_000, futuresPrice: 452, note: null })
    expect(listFixations(['C1', 'C2']).map((f) => f.contractId)).toEqual(['C1', 'C1', 'C1', 'C2'])
    expect(listFixations(['C2', 'nope']).map((f) => f.contractId)).toEqual(['C2'])
    expect(listFixations([])).toEqual([])
  })

  it('hedges round-trip their JSON and booleans and audit a close', () => {
    useFreshDb()
    upsertHedge(hedge('H1'))
    upsertHedge(hedge('H2', { commodity: 'milling_wheat', instrument: 'option_call', root: 'ZW', strike: 600, premium: 22.5, delta: 0.41, deltaSource: 'black76', docThresholdMet: null }))
    expect(getHedge('H1')).toEqual({ ...hedge('H1'), ...NO_OPTION_FIELDS })
    expect(getHedge('H2')).toMatchObject({ docThresholdMet: null, linkedMonths: [{ month: '2027-02', share: 0.5 }, { month: '2027-03', share: 0.5 }] })
    const closed = setHedgeStatus('H1', 'closed', 'treasury', { closePrice: 462.5, closeDate: '2027-02-01' }, 'rolled to May')
    expect(closed).toMatchObject({ status: 'closed', closePrice: 462.5, closeDate: '2027-02-01' })
    expect(listHedges({ status: ['closed'] }).map((h) => h.id)).toEqual(['H1'])
    expect(listHedges({ commodity: 'corn', status: ['open'] })).toHaveLength(0)
    expect(listAudit({ entity: 'hedge' })[0]).toMatchObject({ entityId: 'H1', actorPersona: 'treasury', reason: 'rolled to May', before: { status: 'open', closePrice: null, closeDate: null }, after: { status: 'closed', closePrice: 462.5, closeDate: '2027-02-01' } })
    expect(setHedgeStatus('H2', 'cancelled', 'treasury').closePrice).toBeNull()
    expect(() => setHedgeStatus('nope', 'closed', 'treasury')).toThrow(ProcNotFoundError)
  })

  it('inventory upserts on (entity, commodity, as-of, location), filters by as-of and deletes', () => {
    useFreshDb()
    upsertInventory(inventory('I1', '2026-11-06', 60_000))
    upsertInventory(inventory('I2', '2026-12-06', 42_000))
    expect(upsertInventory(inventory('I1-again', '2026-11-06', 58_000))).toMatchObject({ id: 'I1', tonnes: 58_000 })
    expect(listInventory()).toHaveLength(2)
    expect(listInventory({ asOfMax: '2026-11-30' }).map((i) => i.id)).toEqual(['I1'])
    expect(listInventory({ commodity: 'corn', entityId: 'smb' })).toHaveLength(0)
    expect(deleteInventory('I2')).toBe(true)
    expect(deleteInventory('I2')).toBe(false)
    expect(listInventory()).toHaveLength(1)
  })

  it('marks upsert on (as-of, commodity) and group marks on as-of', () => {
    const { count } = useFreshDb()
    upsertMark(mark('2026-11-06', 63.143))
    const again = upsertMark(mark('2026-11-06', 63.2))
    upsertMark(mark('2026-11-09', 63.3))
    expect(count('proc_marks')).toBe(2)
    expect(again.prices.fx.usdPhp).toBe(63.2)
    expect(again.coverage.policyVersion).toBe(1)
    expect(again.risk).toEqual({ commodity: 'corn', expectedPhp: 1, cfar95Php: 2, openTonnes: 3 })
    expect(latestMark('corn')?.asOf).toBe('2026-11-09')
    expect(latestMark('soymeal')).toBeNull()
    expect(listMarks({ commodity: 'corn', from: '2026-11-07' })).toHaveLength(1)
    expect(listMarks({ to: '2026-11-06' })[0].prices.months[0].settle).toBe(455.25)

    upsertGroupMark({ asOf: '2026-11-06', risk: cfar, totals: { requirementT: 1 }, jobRunId: 3, tag: 'live' })
    upsertGroupMark({ asOf: '2026-11-06', risk: cfar, totals: { requirementT: 2 }, jobRunId: 4, tag: 'live' })
    upsertGroupMark({ asOf: '2026-11-09', risk: cfar, totals: { requirementT: 3 }, jobRunId: 5, tag: 'live' })
    expect(count('proc_marks_group')).toBe(2)
    expect(latestGroupMark()).toMatchObject({ asOf: '2026-11-09', totals: { requirementT: 3 }, jobRunId: 5 })
    expect(listGroupMarks('2026-11-07')).toHaveLength(1)
    expect(listGroupMarks()[0]).toMatchObject({ asOf: '2026-11-06', totals: { requirementT: 2 }, jobRunId: 4 })
    expect(listGroupMarks()[0].risk).toEqual(cfar)
  })
})

describe('procurement repo: landed-cost reference and prices', () => {
  it('landedParamsFor resolves the origin row, then the generic row, then null', () => {
    useFreshDb()
    expect(landedParamsFor('corn', 'PH')).toMatchObject({ id: 'corn:PH', origin: 'PH', inlandPhpT: 350, handlingPhpT: 0, wharfagePhpT: 0, vatExempt: true })
    expect(landedParamsFor('corn', 'ph')?.id).toBe('corn:PH')
    expect(landedParamsFor('corn', 'US')).toMatchObject({ id: 'corn:*', origin: null, handlingPhpT: null, brokeragePhpT: 150, inlandPhpT: 400, shrinkPct: 0.0075, vatExempt: true, modeled: true })
    expect(landedParamsFor('ethanol', 'AR')).toMatchObject({ id: 'ethanol:*', vatExempt: false })
    expect(landedParamsFor('soymeal', 'AR')?.vatNote).toMatch(/RMC 55-2014/)
    upsertLandedParams({ ...landedParamsFor('soymeal', 'AR')!, id: 'soymeal:AR', origin: 'AR', inlandPhpT: 420 })
    expect(landedParamsFor('soymeal', 'AR')).toMatchObject({ id: 'soymeal:AR', inlandPhpT: 420 })
    expect(listTariffs().length).toBe(TARIFF_ROWS.length)
  })

  it('the sourced tariff rows resolve through the pure tariffFor the way the landed-cost spec expects', () => {
    useFreshDb()
    const rows = listTariffs()
    const pick = (origin: string, quotaBucket: 'in' | 'out' | 'na', date: string, commodity: Parameters<typeof landedParamsFor>[0] = 'corn') => tariffFor(rows, { commodity, origin, quotaBucket, date })
    expect(pick('US', 'in', '2027-03')).toMatchObject({ regime: 'MFN', ratePct: 5 })
    expect(pick('US', 'out', '2027-03')).toMatchObject({ regime: 'MFN', ratePct: 15 })
    expect(pick('US', 'in', '2029-03')).toMatchObject({ regime: 'MFN', ratePct: 35 })
    expect(pick('US', 'out', '2029-03')).toMatchObject({ regime: 'MFN', ratePct: 50 })
    expect(pick('AU', 'in', '2027-03')).toMatchObject({ regime: 'MFN', ratePct: 5 })
    expect(pick('AU', 'in', '2029-03')).toMatchObject({ regime: 'AANZFTA', ratePct: 28, note: 'beats MFN only after the 2029 reversion' })
    expect(pick('MM', 'in', '2027-03')).toMatchObject({ regime: 'MFN', ratePct: 5 })
    expect(pick('VN', 'out', '2027-03')).toMatchObject({ regime: 'ATIGA', ratePct: 5, confidence: 'low', note: 'unverified; ASEAN sensitive list — confirm with a broker' })
    expect(pick('AU', 'na', '2027-03', 'feed_wheat')).toMatchObject({ regime: 'AANZFTA', ratePct: 0 })
    expect(pick('US', 'na', '2027-03', 'feed_wheat')).toMatchObject({ regime: 'MFN', ratePct: 7 })
    expect(pick('US', 'na', '2027-03', 'soymeal')).toMatchObject({ regime: 'MFN', ratePct: 0 })
    expect(pick('EU', 'na', '2027-03', 'malt')).toMatchObject({ regime: 'MFN', ratePct: 1 })
    expect(pick('TH', 'in', '2027-03', 'sugar')).toMatchObject({ regime: 'ATIGA', ratePct: 5 })
    expect(pick('US', 'out', '2027-03', 'sugar')).toMatchObject({ regime: 'MFN', ratePct: 65 })
    expect(pick('US', 'out', '2029-03', 'sugar')).toBeNull()
    expect(rows.filter((r) => r.id.startsWith('sugar_mfn')).map((r) => r.validTo)).toEqual(['2028-12-31', '2028-12-31'])
    expect(POLICY_EVENTS.find((e) => e.id === 'eo62_sugar')?.effectiveTo).toBe('2028-12-31')
    expect(pick('US', 'na', '2027-03', 'molasses')).toMatchObject({ ratePct: 5, confidence: 'low' })
    expect(pick('US', 'na', '2027-03', 'ethanol')).toBeNull()
    expect(rows.filter((r) => r.commodity === 'corn' && r.regime === 'AANZFTA').every((r) => r.note === 'beats MFN only after the 2029 reversion')).toBe(true)
    expect(rows.find((r) => r.id === 'milling_wheat_mfn')).not.toHaveProperty('note')
  })

  it('listFxForwards picks the latest strip dated on or before asOfMax', () => {
    useFreshDb()
    const live = listFxForwards()
    expect(live).toHaveLength(13)
    expect(live.map((f) => f.tenorMonths)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 24])
    expect(live[0]).toMatchObject({ asOf: '2026-11-06', pair: 'USDPHP', mid: 63.171, bid: null, ask: null, indicative: true, source: 'FXEmpire indicative mids' })
    const budget = live.filter((f) => f.tenorMonths <= 12).reduce((s, f) => s + f.mid, 0) / 12
    expect(budget).toBeCloseTo(63.65, 2)
    upsertFxForwards([
      { asOf: '2026-11-20', pair: 'USDPHP', tenorMonths: 1, mid: 63.3, bid: 63.29, ask: 63.31, source: 'test', indicative: false },
      { asOf: '2026-11-20', pair: 'USDPHP', tenorMonths: 2, mid: 63.4, bid: null, ask: null, source: 'test', indicative: false },
    ])
    expect(listFxForwards().map((f) => [f.asOf, f.tenorMonths, f.indicative])).toEqual([['2026-11-20', 1, false], ['2026-11-20', 2, false]])
    expect(listFxForwards('2026-11-10')).toHaveLength(13)
    expect(listFxForwards('2026-11-20')[0].bid).toBe(63.29)
    expect(listFxForwards('2026-01-01')).toEqual([])
    expect(listFxForwards(undefined, 'AUDPHP')).toEqual([])
  })

  it('price snapshots keep the latest observation on or before asOfMax', () => {
    const { count } = useFreshDb()
    expect(upsertPriceSnapshots([
      { asOf: '2026-11-04', symbol: 'ZCH27', price: 452, source: 'Yahoo listed month' },
      { asOf: '2026-11-06', symbol: 'ZCH27', price: 455.25, source: 'Yahoo listed month', note: 'snapshot', tag: 'DEMO' },
      { asOf: '2026-11-06', symbol: 'USDPHP', price: 63.143, source: 'BSP reference rate' },
    ])).toBe(3)
    expect(latestSnapshot('ZCH27')).toEqual({ asOf: '2026-11-06', price: 455.25, source: 'Yahoo listed month', note: 'snapshot' })
    expect(latestSnapshot('ZCH27', '2026-11-05')).toMatchObject({ asOf: '2026-11-04', price: 452, note: null })
    expect(latestSnapshot('ZCH27', '2026-11-01')).toBeNull()
    expect(latestSnapshot('SBH27')).toBeNull()
    upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCH27', price: 456, source: 'corrected' }])
    expect(count('proc_price_snapshots')).toBe(3)
    expect(latestSnapshot('ZCH27')?.price).toBe(456)
  })
})

describe('procurement repo: audit chain', () => {
  it('canonicalJson sorts keys recursively and serialises undefined as null; hashRow is deterministic', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [1, undefined, { z: 1, y: 2 }] } })).toBe('{"a":{"c":[1,null,{"y":2,"z":1}],"d":null},"b":1}')
    expect(canonicalJson(undefined)).toBe('null')
    expect(canonicalJson({ at: new Date('2026-11-10T00:00:00Z') })).toBe('{"at":"2026-11-10T00:00:00.000Z"}')
    const payload = { entity: 'x', entityId: '1', action: 'create' as const, actorPersona: 'desk' as const, actorNote: null, reason: null, before: null, after: { b: 2, a: 1 }, context: null, at: '2026-11-10T00:00:00Z' }
    expect(hashRow(null, payload)).toBe(hashRow(null, { ...payload, after: { a: 1, b: 2 } }))
    expect(hashRow(null, payload)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashRow('abc', payload)).not.toBe(hashRow(null, payload))
  })

  it('auditProc chains the rows and verifyChain reports the first forged row', () => {
    const { db } = useFreshDb()
    const r1 = auditProc({ entity: 'approval', entityId: '1', action: 'submit', actorPersona: 'desk', after: { state: 'submitted', evidence: { b: 1, a: undefined } }, at: '2026-11-10T00:00:00Z' })
    const r2 = auditProc({ entity: 'approval', entityId: '1', action: 'approve', actorPersona: 'cfo', actorNote: 'via demo persona', reason: 'within limit', before: { state: 'submitted' }, after: { state: 'approved' }, context: { notionalPhp: 903_830_000 } })
    const r3 = auditProc({ entity: 'seed', entityId: 'DEMO', action: 'seed', actorPersona: 'system', tag: 'DEMO' })
    expect(r1.prevHash).toBeNull()
    expect(r2.prevHash).toBe(r1.rowHash)
    expect(r3.prevHash).toBe(r2.rowHash)
    expect(r1.after).toEqual({ state: 'submitted', evidence: { a: null, b: 1 } })
    expect(r2.rowHash).toBe(hashRow(r1.rowHash, { entity: 'approval', entityId: '1', action: 'approve', actorPersona: 'cfo', actorNote: 'via demo persona', reason: 'within limit', before: { state: 'submitted' }, after: { state: 'approved' }, context: { notionalPhp: 903_830_000 }, at: r2.at }))
    expect(verifyChain()).toEqual({ ok: true, rows: 3, brokenAt: null, head: r3.rowHash })
    expect(listAudit().map((r) => r.id)).toEqual([3, 2, 1])
    expect(listAudit({ entity: 'approval', limit: 1 })).toHaveLength(1)

    db.prepare(`INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, at, prev_hash, row_hash) VALUES ('approval', '1', 'execute', 'desk', '2026-11-11T00:00:00Z', ?, 'forged')`).run(r3.rowHash)
    expect(verifyChain()).toEqual({ ok: false, rows: 4, brokenAt: 4, head: 'forged' })
    const r5 = auditProc({ entity: 'approval', entityId: '2', action: 'submit', actorPersona: 'desk' })
    expect(r5.prevHash).toBe('forged')
    expect(verifyChain()).toMatchObject({ ok: false, brokenAt: 4, head: r5.rowHash })
  })

  it('verifyChain also catches a broken previous-hash link', () => {
    const { db } = useFreshDb()
    const r1 = auditProc({ entity: 'contract', entityId: 'C1', action: 'create', actorPersona: 'desk', at: '2026-11-10T00:00:00Z' })
    const payload = { entity: 'contract', entityId: 'C1', action: 'update' as const, actorPersona: 'desk' as const, actorNote: null, reason: null, before: null, after: null, context: null, at: '2026-11-10T00:00:01Z' }
    db.prepare(`INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, at, prev_hash, row_hash) VALUES ('contract', 'C1', 'update', 'desk', '2026-11-10T00:00:01Z', 'not-the-head', ?)`).run(hashRow(r1.rowHash, payload))
    expect(verifyChain()).toMatchObject({ ok: false, rows: 2, brokenAt: 2 })
  })
})

describe('procurement repo: governance rows, decisions, alerts', () => {
  it('approvals are created, listed and patched without an audit row of their own', () => {
    useFreshDb()
    const a = createApproval(approval())
    expect(a).toMatchObject({ id: 1, state: 'submitted', policyBreach: false, evidence: { pricesAsOf: '2026-11-06', forecastRunId: 7 } })
    expect(a.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(createApproval(approval({ subjectType: 'hedge', subjectId: 'H1', ladder: 'derivative', notionalPhp: 1, requiredTier: 'treasury', createdAt: '2026-11-01T00:00:00Z' } as Partial<Approval>)).createdAt).toBe('2026-11-01T00:00:00Z')
    expect(() => createApproval(approval({ policyVersion: 99 }))).toThrow(ProcInvariantError)
    expect(() => createApproval(approval({ policyVersion: 99 }))).toThrow(/FOREIGN KEY/)
    const patched = updateApproval(1, { state: 'approved', decidedBy: 'cfo', decisionNote: 'ok', policyBreach: true })
    expect(patched).toMatchObject({ state: 'approved', decidedBy: 'cfo', decisionNote: 'ok', policyBreach: true, requiredTier: 'cfo' })
    expect(listApprovals({ state: ['approved'] }).map((x) => x.id)).toEqual([1])
    expect(listApprovals({ state: 'submitted', commodity: 'corn' }).map((x) => x.id)).toEqual([2])
    expect(listApprovals({ subjectType: 'hedge', subjectId: 'H1' })).toHaveLength(1)
    expect(() => updateApproval(9, { state: 'approved' })).toThrow(ProcNotFoundError)
    expect(listAudit()).toHaveLength(0)
  })

  it('decisions are append-only and carry their scored outcome', () => {
    useFreshDb()
    const d = insertDecision(decision('D-1'))
    expect(d).toMatchObject({ id: 'D-1', outcome: null, signals: { pctile: 0.3 }, benchmarks: { ratablePhpT: 14_500, budgetLockPhpT: null, futuresCurvePhpT: 14_600 } })
    expect(d.createdAt).toMatch(/^\d{4}-/)
    insertDecision(decision('D-2', { kind: 'override', overrideOf: 'D-1', targetMonth: '2027-05', createdAt: '2026-11-07T00:00:00Z' }))
    expect(() => insertDecision(decision('D-1'))).toThrow(ProcInvariantError)
    expect(() => insertDecision(decision('D-1'))).toThrow(/UNIQUE|PRIMARY/)
    expect(listDecisions({ scored: false })).toHaveLength(2)
    expect(listDecisions({ targetMonthTo: '2027-03' }).map((x) => x.id)).toEqual(['D-1'])
    expect(listDecisions({ kind: 'override' })[0]).toMatchObject({ overrideOf: 'D-1', createdAt: '2026-11-07T00:00:00Z' })
    const outcome = upsertDecisionOutcome({ decisionId: 'D-1', realisedPhpT: 14_300, realisedUsdT: 226, vsRatablePhpT: -200, vsBudgetPhpT: null, vsCurvePhpT: -300, scoredAt: '2027-04-01T00:00:00Z', method: 'landedCost@v1', note: null })
    expect(outcome.vsRatablePhpT).toBe(-200)
    expect(getDecision('D-1')?.outcome).toEqual(outcome)
    expect(listDecisions({ scored: true }).map((x) => x.id)).toEqual(['D-1'])
    upsertDecisionOutcome({ ...outcome, realisedPhpT: 14_350 })
    expect(getDecision('D-1')?.outcome?.realisedPhpT).toBe(14_350)
    expect(() => upsertDecisionOutcome({ ...outcome, decisionId: 'nope' })).toThrow(ProcNotFoundError)
  })

  it('raiseAlert refreshes the open row with the same key (id, raisedAt, tag and acknowledgement kept), allows a new one after resolve, and bulk-resolves the keys not seen', () => {
    useFreshDb()
    const base = { kind: 'coverage_below_min' as const, severity: 'breach' as const, commodity: 'corn' as const, month: '2027-01', dedupeKey: 'corn:2027-01:below', message: 'Corn Jan-2027 below minimum', payload: { pct: 42 }, raisedAt: '2026-11-10T00:00:00Z', tag: 'DEMO' as const }
    const a1 = raiseAlert(base)
    expect(acknowledgeAlert(a1.id, 'desk')?.acknowledgedBy).toBe('desk')
    const a2 = raiseAlert({ ...base, message: 'changed', payload: { pct: 40 }, raisedAt: '2026-11-11T00:00:00Z', tag: 'live' })
    expect(a2).toEqual({ ...a1, message: 'changed', payload: { pct: 40 }, acknowledgedBy: 'desk', acknowledgedAt: expect.any(String) })
    expect(a2.raisedAt).toBe('2026-11-10T00:00:00Z')
    expect(demoCounts().proc_alerts).toBe(1)
    expect(openAlerts()).toHaveLength(1)
    expect(resolveAlert(a1.id, '2026-11-11T00:00:00Z')?.resolvedAt).toBe('2026-11-11T00:00:00Z')
    const a3 = raiseAlert({ ...base, raisedAt: '2026-11-12T00:00:00Z' })
    expect(a3.id).not.toBe(a1.id)
    expect(a3.raisedAt).toBe('2026-11-12T00:00:00Z')
    expect(openAlerts({ commodity: 'corn', kind: 'coverage_below_min' }).map((a) => a.id)).toEqual([a3.id])
    raiseAlert({ ...base, kind: 'time_trigger', severity: 'watch', dedupeKey: 'corn:2027-01:time' })
    raiseAlert({ ...base, kind: 'data_stale', severity: 'info', commodity: null, month: null, dedupeKey: 'stale:PHP=X' })
    expect(resolveAlertsNotIn(['corn:2027-01:time'], ['coverage_below_min', 'time_trigger'])).toBe(1)
    expect(openAlerts().map((a) => a.dedupeKey).sort()).toEqual(['corn:2027-01:time', 'stale:PHP=X'])
    expect(acknowledgeAlert(a3.id, 'desk')).toMatchObject({ acknowledgedBy: 'desk', resolvedAt: expect.any(String) })
    expect(listAlerts({ open: false }).map((a) => a.id).sort()).toEqual([a1.id, a3.id].sort())
    expect(listAlerts({ open: true, limit: 1 })).toHaveLength(1)
    expect(resolveAlertsNotIn([])).toBe(2)
    expect(openAlerts()).toHaveLength(0)
    expect(resolveAlert(999)).toBeNull()
  })
})

describe('procurement repo: demo rows and transactions', () => {
  it('demoCounts and deleteDemoRows clear every DEMO row in FK-safe order and keep the audit rows', () => {
    const { db, count } = useFreshDb()
    const liveTariffs = count('proc_tariff_rates')
    withTransaction(() => {
      upsertSupplier(supplier('DEMO-S', { tag: 'DEMO' }))
      upsertContract(contract('DEMO-C', { supplierId: 'DEMO-S', tag: 'DEMO' }))
      addFixation({ contractId: 'DEMO-C', fixedAt: '2026-10-05', tonnes: 10_000, futuresPrice: 455, note: null })
      upsertHedge(hedge('DEMO-H', { tag: 'DEMO' }))
      upsertInventory(inventory('DEMO-I', '2026-11-06', 1_000, { tag: 'DEMO' }))
      upsertConsumptionModel({ id: 'DEMO-CM', entityId: 'bmeg', commodity: 'corn', spec: { driver: { kind: 'constant', annualT: 1, unit: 't', seasonalityCoefficientId: null }, coefficientIds: [], scalePrior: null, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 }, lossPct: 0, note: null }, tag: 'DEMO' })
      upsertRequirements([requirement('DEMO-R', { modelId: 'DEMO-CM', tag: 'DEMO' })])
      upsertBudgets([{ id: 'DEMO-B', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-01', budgetUsdT: 330, budgetPhpT: 21_000, fxAssumption: 63.65, components: null, setAt: '2026-11-06T00:00:00Z', setBy: 'system', tag: 'DEMO' }])
      createApproval(approval({ tag: 'DEMO' }))
      insertDecision(decision('DEMO-D', { tag: 'DEMO' }))
      upsertDecisionOutcome({ decisionId: 'DEMO-D', realisedPhpT: 1, realisedUsdT: 1, vsRatablePhpT: null, vsBudgetPhpT: null, vsCurvePhpT: null, scoredAt: '2027-04-01T00:00:00Z', method: 'test', note: null })
      raiseAlert({ kind: 'coverage_capped', severity: 'watch', commodity: 'corn', month: '2027-01', dedupeKey: 'demo:capped', message: 'm', payload: {}, tag: 'DEMO' })
      upsertMark({ ...mark('2026-11-06', 63.143), tag: 'DEMO' })
      upsertGroupMark({ asOf: '2026-11-06', risk: cfar, totals: {}, jobRunId: null, tag: 'DEMO' })
      upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCH27', price: 455.25, source: 'snapshot', tag: 'DEMO' }])
      upsertFxForwards([{ asOf: '2026-11-07', pair: 'USDPHP', tenorMonths: 1, mid: 63.2, bid: null, ask: null, source: 'demo', indicative: true }], 'DEMO')
      upsertLandedParams({ ...landedParamsFor('corn', 'US')!, id: 'corn:BR', origin: 'BR' }, 'DEMO')
      auditProc({ entity: 'seed', entityId: 'DEMO', action: 'seed', actorPersona: 'system', tag: 'DEMO' })
      auditProc({ entity: 'seed', entityId: 'DEMO', action: 'seed', actorPersona: 'system', tag: 'DEMO' })
    })
    const counts = demoCounts()
    expect(counts).toMatchObject({
      proc_suppliers: 1,
      proc_contracts: 1,
      proc_fixations: 1,
      proc_hedges: 1,
      proc_inventory: 1,
      proc_consumption_models: 1,
      proc_requirements: 1,
      proc_budgets: 1,
      proc_approvals: 1,
      proc_decisions: 1,
      proc_decision_outcomes: 1,
      proc_alerts: 1,
      proc_marks: 1,
      proc_marks_group: 1,
      proc_price_snapshots: 1,
      proc_fx_forwards: 1,
      proc_landed_params: 1,
      proc_tariff_rates: 0,
      proc_freight_routes: 0,
      proc_policy_events: 0,
      proc_audit_log: 2,
    })

    const deleted = deleteDemoRows()
    expect(deleted).toMatchObject({ proc_contracts: 1, proc_fixations: 1, proc_decisions: 1, proc_decision_outcomes: 1, proc_approvals: 1, proc_landed_params: 1, proc_tariff_rates: 0, proc_audit_log_kept: 2 })
    expect(deleted).not.toHaveProperty('proc_audit_log')
    const after = demoCounts()
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([['proc_audit_log', 2]])
    expect(count('proc_audit_log')).toBe(2)
    expect(count('proc_tariff_rates')).toBe(liveTariffs)
    expect(listFxForwards()).toHaveLength(13)
    expect(landedParamsFor('corn', 'BR')?.id).toBe('corn:*')
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(verifyChain()).toMatchObject({ ok: true, rows: 2 })
    expect(deleteDemoRows()).toMatchObject({ proc_contracts: 0, proc_audit_log_kept: 2 })
  })

  it('withTransaction commits a returned value and rolls back on throw', () => {
    useFreshDb()
    expect(withTransaction(() => upsertSupplier(supplier('S-ok')).id)).toBe('S-ok')
    expect(() =>
      withTransaction(() => {
        upsertSupplier(supplier('S-rolled-back'))
        setContractStatus('nope', 'open', 'desk')
      }),
    ).toThrow(ProcNotFoundError)
    expect(getSupplier('S-rolled-back')).toBeNull()
    expect(getSupplier('S-ok')).not.toBeNull()
    expect(listAudit()).toHaveLength(0)
  })

  it('a first ensure inside a transaction that rolls back does not leave the reference tables empty', () => {
    useTestDb()
    expect(() =>
      withTransaction(() => {
        expect(listTariffs()).toHaveLength(TARIFF_ROWS.length)
        throw new Error('abort')
      }),
    ).toThrow('abort')
    expect(listTariffs()).toHaveLength(TARIFF_ROWS.length)
    expect(listEntities()).toHaveLength(7)
    expect(currentPolicy().version).toBe(1)
  })
})

describe('procurement repo: tag rule, constraint errors, ensure-on-write (fix pass)', () => {
  it('a DEMO write never replaces a live reference row, a live write promotes a DEMO row, and a clear re-ensures the sourced rows', () => {
    const { db, count } = useFreshDb()
    const liveParams = landedParamsFor('corn', 'US')!
    expect(() => upsertFxForwards(FX_FORWARDS, 'DEMO')).toThrow(ProcInvariantError)
    expect(() => upsertTariff(TARIFF_ROWS[0], 'DEMO')).toThrow(/proc_tariff_rates corn_mfn_in_eo62 is a live row/)
    expect(() => upsertFreightRoute(FREIGHT_ROUTES[0], 'DEMO')).toThrow(ProcInvariantError)
    expect(() => upsertLandedParams({ ...liveParams, brokeragePhpT: 1 }, 'DEMO')).toThrow(ProcInvariantError)
    expect(() => upsertPolicyEvent(POLICY_EVENTS[0], 'DEMO')).toThrow(ProcInvariantError)
    // a batch with one live key writes nothing at all
    expect(() => upsertFxForwards([{ ...FX_FORWARDS[0], asOf: '2026-11-07' }, FX_FORWARDS[0]], 'DEMO')).toThrow(ProcInvariantError)
    expect(demoCounts()).toMatchObject({ proc_tariff_rates: 0, proc_freight_routes: 0, proc_landed_params: 0, proc_fx_forwards: 0, proc_policy_events: 0 })
    expect(listFxForwards().map((f) => f.asOf)).toEqual(Array(13).fill('2026-11-06'))
    expect(landedParamsFor('corn', 'US')).toEqual(liveParams)
    // live over live is an edit; DEMO on a new id is allowed and a live write then promotes it
    expect(upsertTariff({ ...TARIFF_ROWS[0], ratePct: 6 }).ratePct).toBe(6)
    upsertTariff({ ...TARIFF_ROWS[0], id: 'demo_corn' }, 'DEMO')
    expect(demoCounts().proc_tariff_rates).toBe(1)
    upsertTariff({ ...TARIFF_ROWS[0], id: 'demo_corn' }, 'live')
    expect(demoCounts().proc_tariff_rates).toBe(0)
    expect(deleteDemoRows().proc_tariff_rates).toBe(0)
    expect(listTariffs()).toHaveLength(TARIFF_ROWS.length + 1)
    // a clear restores sourced rows that went missing (never by this repo; a manual delete)
    db.prepare(`DELETE FROM proc_tariff_rates WHERE id IN ('corn_atiga', 'demo_corn')`).run()
    db.prepare(`DELETE FROM proc_fx_forwards`).run()
    db.prepare(`DELETE FROM proc_landed_params WHERE id = 'corn:*'`).run()
    deleteDemoRows()
    expect(count('proc_tariff_rates')).toBe(TARIFF_ROWS.length)
    expect(listFxForwards()).toHaveLength(13)
    expect(landedParamsFor('corn', 'US')).toEqual(liveParams)
  })

  it('constraint failures are ProcInvariantErrors carrying the SQLite code', () => {
    useFreshDb()
    const band = caught(() => upsertRequirements([requirement('R-bad', { p10: 100, p50: 50, p90: 200 })])) as ProcInvariantError
    expect(band).toBeInstanceOf(ProcInvariantError)
    expect(band.code).toBe('SQLITE_CONSTRAINT_CHECK')
    expect(band.message).toMatch(/p50 >= p10/)
    upsertSupplier(supplier('S-1'))
    const dup = caught(() => upsertSupplier(supplier('S-2', { name: 'Supplier S-1' }))) as ProcInvariantError
    expect(dup).toBeInstanceOf(ProcInvariantError)
    expect(dup.code).toBe('SQLITE_CONSTRAINT_UNIQUE')
    upsertInventory(inventory('I1', '2026-11-06', 1))
    const pk = caught(() => upsertInventory(inventory('I1', '2026-11-07', 1))) as ProcInvariantError
    expect(pk).toBeInstanceOf(ProcInvariantError)
    expect(pk.code).toMatch(/^SQLITE_CONSTRAINT/)
    expect(pk.message).toMatch(/proc_inventory\.id/)
    expect(caught(() => upsertHedge(hedge('H-bad', { root: 'GC' as Hedge['root'] })))).toMatchObject({ code: 'SQLITE_CONSTRAINT_CHECK' })
    expect(() => patchCoefficient('malt_kg_per_hl', { value: 1, tier: 'Z' as 'A' }, 'cfo')).toThrow(ProcInvariantError)
    expect(() => upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'ZCH27', price: -1, source: 'x' }])).toThrow(ProcInvariantError)
    upsertContract(contract('C1'))
    upsertHedge(hedge('H1'))
    expect(caught(() => setContractStatus('C1', 'bogus' as Contract['status'], 'desk'))).toMatchObject({ code: 'SQLITE_CONSTRAINT_CHECK' })
    expect(caught(() => setHedgeStatus('H1', 'bogus' as Hedge['status'], 'treasury'))).toMatchObject({ code: 'SQLITE_CONSTRAINT_CHECK' })
    expect(getContract('C1')?.status).toBe('open')
    expect(listAudit()).toHaveLength(0)
    expect(listSuppliers()).toHaveLength(1)
  })

  it('deleteDemoRows names the live rows that reference DEMO rows instead of aborting on a foreign key', () => {
    useFreshDb()
    upsertContract(contract('DEMO-C', { tag: 'DEMO' }))
    const live = addFixation({ contractId: 'DEMO-C', fixedAt: '2026-10-05', tonnes: 1_000, futuresPrice: 455, note: null, tag: 'live' })
    upsertSupplier(supplier('DEMO-S', { tag: 'DEMO' }))
    upsertContract(contract('C-live', { supplierId: 'DEMO-S' }))
    const err = caught(() => deleteDemoRows()) as ProcInvariantError
    expect(err).toBeInstanceOf(ProcInvariantError)
    expect(err.message).toMatch(/proc_fixations of DEMO contracts: 1/)
    expect(err.message).toMatch(/proc_contracts of DEMO suppliers: C-live/)
    expect(getContract('DEMO-C')).not.toBeNull()
    expect(getSupplier('DEMO-S')).not.toBeNull()
    expect(listFixations('DEMO-C')).toEqual([live])
    useFreshDb()
    upsertConsumptionModel({ id: 'DEMO-CM', entityId: 'bmeg', commodity: 'corn', spec: { driver: { kind: 'constant', annualT: 1, unit: 't', seasonalityCoefficientId: null }, coefficientIds: [], scalePrior: null, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 }, lossPct: 0, note: null }, tag: 'DEMO' })
    upsertRequirements([requirement('R-live', { modelId: 'DEMO-CM' })])
    insertDecision(decision('DEMO-D', { tag: 'DEMO' }))
    insertDecision(decision('D-live', { kind: 'override', overrideOf: 'DEMO-D' }))
    expect(() => deleteDemoRows()).toThrow(/proc_requirements on DEMO consumption models: R-live; proc_decisions overriding DEMO decisions: D-live/)
    expect(demoCounts()).toMatchObject({ proc_consumption_models: 1, proc_decisions: 1 })
  })

  const writers: [string, () => unknown][] = [
    ['upsertContract', () => upsertContract(contract('C1'))],
    ['createApproval', () => createApproval(approval())],
    ['upsertHedge', () => upsertHedge(hedge('H1'))],
    ['upsertInventory', () => upsertInventory(inventory('I1', '2026-11-06', 1))],
    ['upsertRequirements', () => upsertRequirements([requirement('R1')])],
    ['insertDecision', () => insertDecision(decision('D-1'))],
    ['upsertBudgets', () => upsertBudgets([{ id: 'B1', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-01', budgetUsdT: 1, budgetPhpT: 1, fxAssumption: 1, components: null, setAt: '2026-11-06T00:00:00Z', setBy: 'admin', tag: 'live' }])],
    ['upsertMark', () => upsertMark(mark('2026-11-06', 63.143))],
    ['raiseAlert', () => raiseAlert({ kind: 'data_stale', severity: 'info', commodity: 'corn', month: null, dedupeKey: 'k', message: 'm', payload: {} })],
    ['upsertTariff', () => upsertTariff({ ...TARIFF_ROWS[0], id: 'new_tariff' }, 'DEMO')],
  ]
  it.each(writers)('%s seeds the spec-derived and reference rows itself on a fresh connection', (_name, write) => {
    const db = useTestDb()
    expect(() => write()).not.toThrow()
    expect((db.prepare(`SELECT COUNT(*) AS n FROM proc_entities`).get() as { n: number }).n).toBe(BUSINESS_UNITS.length)
    expect((db.prepare(`SELECT COUNT(*) AS n FROM proc_fx_forwards`).get() as { n: number }).n).toBe(FX_FORWARDS.length)
    expect(createApproval(approval()).policyVersion).toBe(1)
  })

  it('budgetFor takes the newest fiscal year first, then its highest version', () => {
    useFreshDb()
    const budget = (id: string, fiscalYear: number, version: number, usd: number) => ({ id, fiscalYear, version, commodity: 'corn' as const, month: '2027-01', budgetUsdT: usd, budgetPhpT: usd * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-06T00:00:00Z', setBy: 'admin', tag: 'live' as const })
    upsertBudgets([budget('FY26-v1', 2026, 1, 290), budget('FY26-v2', 2026, 2, 300)])
    expect(budgetFor('corn', '2027-01')).toMatchObject({ id: 'FY26-v2' })
    upsertBudgets([budget('FY27-v1', 2027, 1, 340)])
    expect(budgetFor('corn', '2027-01-15')).toMatchObject({ id: 'FY27-v1', fiscalYear: 2027, version: 1, budgetUsdT: 340 })
    upsertBudgets([budget('FY27-v2', 2027, 2, 350)])
    expect(budgetFor('corn', '2027-01')).toMatchObject({ id: 'FY27-v2', version: 2 })
    expect(latestBudgetVersion(2026)).toBe(2)
    // With an as-of only the rows set on or before it (date part of set_at) are seen, in the same order.
    upsertBudgets([{ ...budget('FY27-v3', 2027, 3, 360), setAt: '2026-11-20T22:30:00Z' }])
    expect(budgetFor('corn', '2027-01')).toMatchObject({ id: 'FY27-v3' })
    expect(budgetFor('corn', '2027-01', '2026-11-20')).toMatchObject({ id: 'FY27-v3' })
    expect(budgetFor('corn', '2027-01', '2026-11-19')).toMatchObject({ id: 'FY27-v2' })
    expect(budgetFor('corn', '2027-01', '2026-11-06')).toMatchObject({ id: 'FY27-v2' })
    expect(budgetFor('corn', '2027-01', '2026-11-05')).toBeNull()
  })

  it('upsertRequirements refuses a DEMO row on a live natural key and lets a live row promote a DEMO one', () => {
    useFreshDb()
    upsertRequirements([requirement('R-live')])
    expect(() => upsertRequirements([requirement('R-demo', { tag: 'DEMO', p50: 91_000 })])).toThrow(/proc_requirements bmeg\/corn\/2027-01\/base\/modeled is a live row/)
    expect(listRequirements().map((r) => [r.id, r.tag, r.p50])).toEqual([['R-live', 'live', 90_000]])
    upsertRequirements([requirement('R-demo', { month: '2027-06', tag: 'DEMO' })])
    expect(demoCounts().proc_requirements).toBe(1)
    upsertRequirements([requirement('R-promoted', { month: '2027-06', p50: 92_000 })])
    expect(listRequirements({ from: '2027-06', to: '2027-06' }).map((r) => [r.id, r.tag, r.p50])).toEqual([['R-demo', 'live', 92_000]])
    expect(demoCounts().proc_requirements).toBe(0)
    expect(deleteRequirements({ tag: 'DEMO' })).toBe(0)
  })

  it('verifyChain reports a row whose payload is not JSON and listAudit still reads it', () => {
    const { db } = useFreshDb()
    const r1 = auditProc({ entity: 'approval', entityId: '1', action: 'submit', actorPersona: 'desk', before: 0, after: false, context: '' })
    expect(r1).toMatchObject({ before: 0, after: false, context: '' })
    expect(verifyChain()).toMatchObject({ ok: true, rows: 1 })
    db.prepare(`INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, before, at, prev_hash, row_hash) VALUES ('approval', '1', 'approve', 'cfo', 'not json', '2026-11-11T00:00:00Z', ?, 'forged')`).run(r1.rowHash)
    expect(verifyChain()).toEqual({ ok: false, rows: 2, brokenAt: 2, head: 'forged' })
    expect(listAudit()[0]).toMatchObject({ id: 2, before: 'not json', after: null })
  })

  it('updateApproval ignores undefined keys and an empty list filter matches no row', () => {
    useFreshDb()
    const a = createApproval(approval({ state: 'approved', decidedBy: 'cfo', decisionNote: 'ok' }))
    expect(updateApproval(a.id, { state: 'executed', decidedBy: undefined, decisionNote: undefined })).toMatchObject({ state: 'executed', decidedBy: 'cfo', decisionNote: 'ok' })
    expect(updateApproval(a.id, { decisionNote: null })).toMatchObject({ state: 'executed', decidedBy: 'cfo', decisionNote: null })
    expect(listApprovals({ state: [] })).toEqual([])
    expect(listApprovals({ state: ['executed'] })).toHaveLength(1)
    expect(listApprovals()).toHaveLength(1)
    upsertContract(contract('C1'))
    expect(listContracts({ status: [] })).toEqual([])
    expect(listContracts()).toHaveLength(1)
    upsertHedge(hedge('H1'))
    expect(listHedges({ status: [] })).toEqual([])
    raiseAlert({ kind: 'data_stale', severity: 'info', commodity: null, month: null, dedupeKey: 'k', message: 'm', payload: {} })
    expect(resolveAlertsNotIn([], [])).toBe(0)
    expect(resolveAlertsNotIn([])).toBe(1)
  })
})
