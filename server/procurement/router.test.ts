// HTTP tests of the procurement router through mountRoutes — the real mounting order (module gate,
// admin pre-registrations, domain router) on a throwaway express app — one fresh in-memory DB per
// test, the persona asserted by the X-Persona header and the admin PIN flow of settings.test.ts.
// The committee report's figures are report.test.ts's; here its route, its validation, the module
// gate and the group window sum it opens.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { getDb, useTestDb } from '../db/client.js'
import { __resetAdminForTests } from '../lib/admin.js'
import { setEnabledModules } from '../lib/modules.js'
import { mountRoutes } from '../routes/index.js'
import { DEFAULT_HORIZON_BAND, DEFAULT_POLICY, PERSONAS, PROC_COMMODITY_IDS, monthRange, type Alert, type Approval, type Contract, type Decision, type Derivation, type FreightRoute, type ProcMeta, type RequirementLine, type TariffRate } from '../../shared/procurement.js'
import type { ApprovalRow, CommitteeReportView, OutlookView, PolicyView, StrategyView } from '../../shared/procurement-views.js'
import { tariffFor } from '../../shared/procurement/landedCost.js'
import type { JobContext } from '../jobs/registry.js'
import { bookTag } from './alerts.js'
import { createRun, storeResult } from './forecast/repo.js'
import { budgetRate } from './fx.js'
import { resolveLandedInput } from './landedCost.js'
import {
  deleteDemoRows,
  demoCounts,
  ensureProcurement,
  getContract,
  landedParamsFor,
  listApprovals,
  listCoefficients,
  listContracts,
  listDecisions,
  listEntities,
  listTariffs,
  upsertConsumptionModel,
  upsertContract,
  upsertPriceSnapshots,
  upsertRequirements,
  type ConsumptionModelSpec,
} from './repo.js'
import { modeledRowsFor } from './requirements.js'
import type { ProcOverviewResponse } from './router.js'
import { getRecommendation, latestRecommendations, type StoredRecommendation } from './strategy/repo.js'
import type { StrategyLineResponse } from './strategy/router.js'
import { runStrategy } from './strategy/service.js'
import { OUTLOOK_MALT_REASON } from './views.js'

const P = '/api/procurement'
const AS_OF = '2026-11-10'
const SNAP = '2026-11-06'
const PHP = 63.143
const ANCHOR = 'req:corn:bmeg:2027-03'

let server: Server
let base = ''

interface CallOptions {
  token?: string
  persona?: string
}

/** One request; an empty body (204) reads as null. */
async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, o: CallOptions = {}): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (o.token) headers['x-admin-token'] = o.token
  if (o.persona !== undefined) headers['x-persona'] = o.persona
  const r = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : null) as T }
}

const admin = async (): Promise<string> => (await call<{ token: string }>('POST', '/api/admin/pin', { pin: '2468' })).body.token

/** The demo tick as dated snapshots (the price reader's last, labelled fallback): ZCH27 455.25 ¢/bu → 179.22 USD/t, USD/PHP 63.143. */
function seedSnapshots(): void {
  upsertPriceSnapshots([
    { asOf: SNAP, symbol: 'ZCH27', price: 455.25, source: 'CME settle (demo snapshot)' },
    { asOf: SNAP, symbol: 'USDPHP', price: PHP, source: 'BSP (demo snapshot)' },
  ])
}

/** A modeled B-MEG corn month whose derivation id is the override anchor (what the drawer, POST /overrides and DELETE /overrides/:anchorId name). */
function seedModeledMonth(): void {
  const derivation: Derivation = { id: ANCHOR, label: 'Yellow corn · B-MEG · 2027-03', value: 90_000, unit: 't', low: 70_000, high: 110_000, formula: 'test', inputs: [], sources: [], confidence: 'C', askSmc: false, askSmcQuestion: null, override: null, scalePrior: null, horizonBand: null }
  const row: RequirementLine = { id: 'M-corn-bmeg-2027-03', entityId: 'bmeg', commodity: 'corn', month: '2027-03', scenario: 'base', source: 'modeled', p10: 80_000, p50: 90_000, p90: 100_000, derivation, modelId: null, asOf: SNAP, tag: 'live' }
  upsertRequirements([row])
}

/** The B-MEG corn model of requirements.test.ts: 1e6 t/Mt × feed_total_mt 2.7 × corn_share_feed 0.4 × (1 − 0.01) = 1,069,200 t/yr, split by feed_season (12 weights summing to 12; March 0.96). */
const CORN_SPEC: ConsumptionModelSpec = {
  driver: { kind: 'constant', annualT: 1_000_000, unit: 't/Mt', seasonalityCoefficientId: 'feed_season' },
  coefficientIds: ['feed_total_mt', 'corn_share_feed'],
  scalePrior: { low: 760_000, high: 1_490_000, unit: 't', note: 'Feed 2.1–3.3 Mt × corn share 36–45 %' },
  horizonBand: DEFAULT_HORIZON_BAND,
  lossPct: 0.01,
  note: 'B-MEG feed model',
}

/** The corn model stored and evaluated over 2027-03 as of the snapshot date (what PUT /coefficients/:id must re-evaluate). */
function seedCornModel(): void {
  ensureProcurement()
  const model = upsertConsumptionModel({ id: 'CM-bmeg-corn', entityId: 'bmeg', commodity: 'corn', spec: CORN_SPEC, tag: 'live' })
  upsertRequirements(modeledRowsFor(model, listCoefficients(), ['2027-03'], SNAP))
}

/** A DEMO-tagged draft of CONTRACT written through the repo, the demo seed's path: a router write on it must audit under the DEMO tag. */
function seedDemoContract(): Contract {
  ensureProcurement()
  const at = '2026-11-06T00:00:00Z'
  return upsertContract({
    id: 'DEMO-CT-0001',
    entityId: 'bmeg',
    commodity: 'corn',
    supplierId: null,
    origin: 'US',
    loadPort: 'New Orleans',
    dischargePort: 'Mariveles',
    incoterm: 'CFR',
    quantityT: 60_000,
    tolerancePct: 0.05,
    shipmentStart: '2027-02-10',
    shipmentEnd: '2027-02-28',
    deliveryMonth: '2027-03',
    priceType: 'basis',
    currency: 'USD',
    fixedPrice: null,
    basis: 50,
    futuresRoot: 'ZC',
    futuresMonth: '2027-03',
    indexRef: null,
    fxRateLocked: null,
    quotaBucket: 'in',
    status: 'draft',
    approvalId: null,
    vessel: null,
    notes: null,
    tag: 'DEMO',
    createdAt: at,
    updatedAt: at,
  })
}

/** 60 kt of corn priced off ZCH27 + 50 USD/t basis: ≈ US$13.75 M ≈ ₱875 M at the 63.65 budget rate governance sizes with — above the Head's ₱320 M, under the CFO's ₱1.6 B. */
const CONTRACT = {
  entityId: 'bmeg',
  commodity: 'corn',
  origin: 'US',
  loadPort: 'New Orleans',
  dischargePort: 'Mariveles',
  incoterm: 'CFR',
  quantityT: 60_000,
  shipmentStart: '2027-02-10',
  shipmentEnd: '2027-02-28',
  deliveryMonth: '2027-03',
  priceType: 'basis',
  basis: 50,
  futuresRoot: 'ZC',
  futuresMonth: '2027-03',
  quotaBucket: 'in',
}

const HEDGE = { entityId: null, commodity: 'corn', instrument: 'futures', root: 'ZC', contractMonth: '2027-03', side: 'buy', lots: 10, price: 455.25, tradeDate: '2026-11-09', linkedMonths: [{ month: '2027-03', share: 1 }] }

const ADMIN_WRITES: [string, string][] = [
  ['PUT', '/policy'],
  ['PUT', '/budgets'],
  ['POST', '/budgets/from-strip'],
  ['PUT', '/coefficients/malt_kg_per_hl'],
  ['PUT', '/landed-params'],
  ['PUT', '/tariffs'],
  ['PUT', '/freight-routes'],
  ['PUT', '/requirements/plan'],
]

type ApprovalBody = Approval & ApprovalRow & { blocked: Record<string, string>; persona: string; authenticated: boolean }
type FxBody = { kind: string; tenorMonths: number | null; quote: { usdPhp: number; kind: string; source: string } | null; budgetRate: { usdPhp: number; kind: string } | null; forwards: unknown[]; provenance: { modeled?: boolean; note?: string } }
type ErrorBody = { error: string; message?: string; issues?: { path: string; message: string }[]; [k: string]: unknown }
type Rows<T> = { rows: T[]; provenance: { source: string; asOf: string | null; note?: string; modeled?: boolean } }

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  mountRoutes(app)
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  useTestDb()
  __resetAdminForTests()
  delete process.env.MODULES
})

describe('mounting and gates', () => {
  it('403 module_disabled beats 401 on a PIN-gated write and blocks every read while the module is off', async () => {
    setEnabledModules(['fund'])
    const write = await call<ErrorBody>('PUT', `${P}/policy`, { policy: DEFAULT_POLICY })
    expect(write.status).toBe(403)
    expect(write.body).toMatchObject({ status: 'module_disabled', module: 'procurement' })
    expect((await call('GET', `${P}/meta`)).status).toBe(403)
    setEnabledModules(['fund', 'procurement'])
    expect((await call('GET', `${P}/meta`)).status).toBe(200)
  })

  it('the eight config writes answer 401 admin_required without a token and act as admin with the PIN', async () => {
    for (const [method, path] of ADMIN_WRITES) {
      const r = await call<ErrorBody>(method, `${P}${path}`, {})
      expect(r.status, `${method} ${path}`).toBe(401)
      expect(r.body.error, `${method} ${path}`).toBe('admin_required')
    }
    const token = await admin()
    const bad = await call<ErrorBody>('PUT', `${P}/policy`, { policy: { ...DEFAULT_POLICY, hardRules: { ...DEFAULT_POLICY.hardRules, timeTriggerBizDays: 99 } } }, { token })
    expect(bad.status).toBe(400)
    expect(bad.body.error).toBe('invalid')
    expect(bad.body.issues?.some((i) => i.path.includes('timeTriggerBizDays'))).toBe(true)

    // PUT and GET /policy answer the client's PolicyView: the budget rate the USD equivalents use and both DOA ladders per persona.
    const v2 = await call<PolicyView>('PUT', `${P}/policy`, { policy: DEFAULT_POLICY, note: 'calibrated with treasury' }, { token })
    expect(v2.status).toBe(200)
    expect(v2.body).toMatchObject({ version: 2, setBy: 'admin', note: 'calibrated with treasury', fxSource: expect.stringMatching(/^12M forward-strip average/) })
    expect(v2.body.fxRate).toBeCloseTo(63.65, 2)
    const policy = await call<PolicyView & { provenance: { source: string } }>('GET', `${P}/policy`)
    expect(policy.body).toMatchObject({ version: 2, setBy: 'admin', provenance: { source: expect.stringMatching(/proc_policy_versions/) } })
    expect(policy.body.limits).toHaveLength(10)
    expect(policy.body.limits.find((l) => l.ladder === 'physical' && l.persona === 'head_procurement')).toMatchObject({ limitPhp: 320_000_000 })
    expect(policy.body.fxRate).not.toBeNull() // the seeded strip gives the budget rate; null only names the fix on an empty install
    expect(policy.body.limits.find((l) => l.ladder === 'derivative' && l.persona === 'treasury')?.limitUsd).toBeCloseTo(320_000_000 / policy.body.fxRate!, 4)
    expect(policy.body.limits.find((l) => l.ladder === 'derivative' && l.persona === 'risk_committee')).toMatchObject({ limitPhp: null, limitUsd: null })
    expect(policy.body.policy.doa.chains.physical).toEqual(['head_procurement', 'cfo', 'risk_committee'])
    expect((await call<Rows<{ version: number }>>('GET', `${P}/policy/versions`)).body.rows.map((r) => r.version)).toEqual([1, 2])
    const audit = await call<Rows<{ action: string; actorPersona: string }>>('GET', `${P}/audit?entity=policy`)
    expect(audit.body.rows[0]).toMatchObject({ action: 'policy_update', actorPersona: 'admin' })

    const tariff = await call<{ id: string; ratePct: number }>('PUT', `${P}/tariffs`, { commodity: 'corn', hsCode: '1005.90', regime: 'MFN', quotaBucket: 'in', ratePct: 35, validFrom: '2029-01-01', source: 'EO 62 reversion', confidence: 'high' }, { token })
    expect(tariff.status).toBe(200)
    expect(tariff.body).toMatchObject({ id: 'corn_mfn_in_2029', ratePct: 35 })
    expect((await call<Rows<{ actorPersona: string }>>('GET', `${P}/audit?entity=tariff`)).body.rows[0].actorPersona).toBe('admin')
  })

  it('PUT /tariffs and PUT /freight-routes edit a stored row on its natural key — one row remains and the resolvers read the correction; a new key gets a derived id', async () => {
    const token = await admin()
    const cornRows = listTariffs('corn').length
    const corrected = { commodity: 'corn', hsCode: '1005.90', regime: 'MFN', quotaBucket: 'in', ratePct: 40, validFrom: '2029-01-01', source: 'EO 62 reversion, corrected', confidence: 'high' }
    const edit = await call<TariffRate>('PUT', `${P}/tariffs`, corrected, { token })
    expect(edit.status).toBe(200)
    expect(edit.body).toMatchObject({ id: 'corn_mfn_in_2029', ratePct: 40, source: 'EO 62 reversion, corrected' })
    const after = listTariffs('corn')
    expect(after).toHaveLength(cornRows)
    expect(tariffFor(after, { commodity: 'corn', origin: 'US', quotaBucket: 'in', date: '2029-03' })).toMatchObject({ id: 'corn_mfn_in_2029', ratePct: 40 })
    const audit = await call<Rows<{ action: string; before: TariffRate | null }>>('GET', `${P}/audit?entity=tariff`)
    expect(audit.body.rows[0]).toMatchObject({ action: 'update', before: { id: 'corn_mfn_in_2029', ratePct: 35 } })
    const fresh = await call<TariffRate>('PUT', `${P}/tariffs`, { ...corrected, validFrom: '2030-01-01', ratePct: 30 }, { token })
    expect(fresh.body.id).toBe('corn_mfn_in_20300101')
    expect(listTariffs('corn')).toHaveLength(cornRows + 1)
    expect((await call<Rows<{ action: string }>>('GET', `${P}/audit?entity=tariff`)).body.rows[0].action).toBe('create')

    const routes = (await call<Rows<FreightRoute>>('GET', `${P}/freight-routes`)).body.rows
    const gulf = await call<FreightRoute>('PUT', `${P}/freight-routes`, { origin: 'us', originLabel: 'US Gulf', dischargePort: 'Batangas', proxySeries: null, distanceFactor: 1.1, parcelPremiumUsdT: 4, fixedUsdT: 95, vesselClass: 'Panamax', confidence: 'medium' }, { token })
    expect(gulf.status).toBe(200)
    expect(gulf.body).toMatchObject({ id: 'us_gulf', origin: 'US', fixedUsdT: 95, proxySeries: null })
    const east = await call<FreightRoute>('PUT', `${P}/freight-routes`, { origin: 'AU', originLabel: 'Australia east (Newcastle / Geelong)', dischargePort: 'Batangas', distanceFactor: 1, parcelPremiumUsdT: 0, fixedUsdT: 999, vesselClass: 'Supramax', confidence: 'low' }, { token })
    expect(east.body.id).toBe('australia_east')
    expect((await call<Rows<FreightRoute>>('GET', `${P}/freight-routes`)).body.rows).toHaveLength(routes.length)
    // The default-route resolver reads the edited row: malt from Australia ships on australia_east.
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'USDPHP', price: PHP, source: 'BSP (demo snapshot)' }])
    const malt = await call<{ inputs: { freightUsdT: number | null } | null }>('GET', `${P}/landed-cost?commodity=malt&origin=AU&month=2027-03&asOf=${AS_OF}`)
    expect(malt.status).toBe(200)
    expect(malt.body.inputs?.freightUsdT).toBe(999)
  })

  it('coefficient patches, plan rows, landed params and freight routes act as admin and are audited', async () => {
    const token = await admin()
    const coef = await call<{ id: string; value: number }>('PUT', `${P}/coefficients/malt_kg_per_hl`, { value: 6 }, { token })
    expect(coef.status).toBe(200)
    expect(coef.body).toMatchObject({ id: 'malt_kg_per_hl', value: 6 })
    expect((await call('PUT', `${P}/coefficients/nope`, { value: 1 }, { token })).status).toBe(404)

    const plan = await call<{ written: number; auditId: number }>('PUT', `${P}/requirements/plan`, { entries: [{ entityId: 'bmeg', commodity: 'corn', month: '2027-03', p50: 70_000 }] }, { token })
    expect(plan.status).toBe(200)
    expect(plan.body.written).toBe(1)
    const req = await call<{ resolved: { sourceUsed: string; p50: number }[] }>('GET', `${P}/requirements?commodity=corn&from=2027-03&to=2027-03`)
    expect(req.body.resolved[0]).toMatchObject({ sourceUsed: 'plan', p50: 70_000 })
    expect((await call<Rows<{ actorPersona: string }>>('GET', `${P}/audit?entity=requirements`)).body.rows[0].actorPersona).toBe('admin')

    const params = await call<{ id: string; origin: string | null }>(
      'PUT',
      `${P}/landed-params`,
      { commodity: 'corn', origin: 'br', insurancePct: 0.001, wharfagePhpT: 18.325, handlingPhpT: 120, portDuesUsdT: 0.2, brokeragePhpT: 150, sraFeePhpT: 0, shrinkPct: 0.0075, inlandPhpT: 400, financeDays: 45, financeRate: 0.065, vatExempt: true, demurrageExpPhpT: 60, source: 'test' },
      { token },
    )
    expect(params.status).toBe(200)
    // The origin is stored uppercase, the key the resolver looks up (a lowercase row would be written but never read).
    expect(params.body).toMatchObject({ id: 'corn:BR', origin: 'BR' })
    expect(landedParamsFor('corn', 'br')).toMatchObject({ id: 'corn:BR', handlingPhpT: 120 })
    const route = await call<{ id: string }>('PUT', `${P}/freight-routes`, { origin: 'UA', originLabel: 'Ukraine (Odesa)', dischargePort: 'Batangas', distanceFactor: 1.2, parcelPremiumUsdT: 5, fixedUsdT: 70, vesselClass: 'Panamax', confidence: 'low' }, { token })
    expect(route.status).toBe(200)
    expect(route.body.id).toBe('ua_ukraine_odesa')
    const audit = await call<Rows<{ entity: string; actorPersona: string }>>('GET', `${P}/audit?limit=10`)
    expect(audit.body.rows.map((r) => r.entity)).toEqual(expect.arrayContaining(['freight_route', 'landed_params', 'requirements', 'coefficient']))
    expect(audit.body.rows.every((r) => r.actorPersona === 'admin')).toBe(true)
  })
})

describe('meta and persona', () => {
  it('GET /meta: 8 lines, 7 business units, 5 personas with both limits, never authenticated, demo not seeded', async () => {
    const r = await call<ProcMeta>('GET', `${P}/meta`)
    expect(r.status).toBe(200)
    expect(r.body.commodities.map((c) => c.id)).toEqual([...PROC_COMMODITY_IDS])
    expect(r.body.businessUnits).toHaveLength(7)
    expect(r.body.personas.map((p) => p.id)).toEqual([...PERSONAS])
    expect(r.body.personas.find((p) => p.id === 'treasury')).toMatchObject({ physicalLimitPhp: 0, derivativeLimitPhp: 320_000_000 })
    expect(r.body.personas.find((p) => p.id === 'risk_committee')).toMatchObject({ physicalLimitPhp: null, derivativeLimitPhp: null })
    expect(r.body).toMatchObject({ policyVersion: 1, authenticated: false, demo: { seeded: false } })
    expect(r.body.buckets).toHaveLength(7)
    expect(typeof r.body.demo.db).toBe('string')
  })

  it('GET /persona: the desk by default, treasury on the derivative ladder, a bad header is 400 with the allowed list', async () => {
    const desk = await call<{ persona: string; authenticated: boolean; limitsPhp: { physical: number | null; derivative: number | null }; actions: Record<string, string[]> }>('GET', `${P}/persona`)
    expect(desk.body).toMatchObject({ persona: 'desk', authenticated: false, limitsPhp: { physical: 0, derivative: 0 } })
    expect(desk.body.actions.draft).toEqual(['submit', 'withdraw'])
    const treasury = await call<typeof desk.body>('GET', `${P}/persona`, undefined, { persona: ' treasury ' })
    expect(treasury.body).toMatchObject({ persona: 'treasury', limitsPhp: { physical: 0, derivative: 320_000_000 } })
    expect(treasury.body.actions.submitted).toEqual(['approve', 'reject', 'escalate'])
    expect(treasury.body.actions.approved).toEqual(['execute', 'supersede'])
    const ceo = await call<ErrorBody>('GET', `${P}/persona`, undefined, { persona: 'ceo' })
    expect(ceo.status).toBe(400)
    expect(ceo.body).toMatchObject({ error: 'invalid_persona', allowed: [...PERSONAS] })
    const write = await call<ErrorBody>('POST', `${P}/approvals`, { subjectType: 'contract', subjectId: 'X' }, { persona: 'ceo' })
    expect(write.status).toBe(400)
    expect(write.body.error).toBe('invalid_persona')
  })
})

describe('approval flow over HTTP', () => {
  it('desk submits a 60 kt corn contract priced off the snapshots; head doa_exceeded → escalate → cfo approve → desk execute → contract open; the chain verifies', async () => {
    seedSnapshots()
    const created = await call<{ id: string; status: string; tag: string }>('POST', `${P}/contracts`, CONTRACT, { persona: 'desk' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ status: 'draft', tag: 'live' })
    expect(created.body.id).toMatch(/^CT-\d{8}-001$/)
    const contractId = created.body.id

    const submitted = await call<ApprovalBody>('POST', `${P}/approvals?asOf=${AS_OF}`, { subjectType: 'contract', subjectId: contractId, note: 'ratable tranche' }, { persona: 'desk' })
    expect(submitted.status).toBe(201)
    expect(submitted.body).toMatchObject({ state: 'submitted', ladder: 'physical', commodity: 'corn', requiredTier: 'cfo', makerPersona: 'desk', policyBreach: false, volumeT: 60_000, persona: 'desk', authenticated: false, allowedActions: ['withdraw'], blockedReason: null })
    // The client's ApprovalRow fields beside the hub's row: the line and its asset, a title from the stored subject, the window.
    expect(submitted.body).toMatchObject({ line: 'corn', asset: 'corn', title: 'Corn 60,000 t US CFR, ZCH27 + $50/t, Mar-2027', window: { from: '2027-02-10', to: '2027-02-28' } })
    expect(submitted.body.notionalUsd).toBeGreaterThan(13_700_000)
    expect(submitted.body.notionalUsd).toBeLessThan(13_800_000)
    // Sized at the one resolver's budget rate (fx.ts governanceFx), the tick the demo seed sizes with — never the spot.
    const budget = budgetRate(AS_OF)!
    expect(budget).toMatchObject({ kind: 'budget', source: expect.stringMatching(/^12M forward-strip average/) })
    expect(budget.usdPhp).toBeCloseTo(63.65, 2)
    expect(submitted.body.notionalPhp).toBeCloseTo(submitted.body.notionalUsd! * budget.usdPhp, 2)
    expect(submitted.body.evidence.notional).toMatchObject({ priceSource: expect.stringMatching(/^ZCH27 snapshot 2026-11-06/), fxSource: expect.stringMatching(/^USD\/PHP 63\.65\d* \(12M forward-strip average/) })
    const id = submitted.body.id
    expect((await call<{ status: string; approval: { id: number } | null }>('GET', `${P}/contracts/${contractId}`)).body).toMatchObject({ status: 'submitted', approval: { id } })

    const head = await call<ErrorBody>('POST', `${P}/approvals/${id}/approve`, {}, { persona: 'head_procurement' })
    expect(head.status).toBe(403)
    expect(head.body).toMatchObject({ error: 'doa_exceeded', requiredTier: 'cfo', limitPhp: 320_000_000, ladder: 'physical' })
    expect(head.body.limitUsd).toBeCloseTo(320_000_000 / budget.usdPhp, 4)
    expect(head.body.message).toMatch(/requires CFO$/)

    const list = await call<{ asOf: string; rows: ApprovalBody[]; persona: string; authenticated: boolean }>('GET', `${P}/approvals?state=submitted`, undefined, { persona: 'head_procurement' })
    expect(list.body).toMatchObject({ persona: 'head_procurement', authenticated: false, asOf: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect(list.body.rows).toHaveLength(1)
    expect(list.body.rows[0]).toMatchObject({ id, line: 'corn', asset: 'corn', allowedActions: ['reject', 'escalate'], blockedReason: null })
    expect(list.body.rows[0].blocked.approve).toMatch(/requires CFO$/)

    const escalated = await call<ApprovalBody>('POST', `${P}/approvals/${id}/escalate`, { reason: 'above my authority' }, { persona: 'head_procurement' })
    expect(escalated.status).toBe(200)
    expect(escalated.body).toMatchObject({ state: 'escalated', requiredTier: 'cfo', allowedActions: [], blockedReason: 'Escalated — requires CFO' })
    const detail = await call<ApprovalBody & { subject: { status: string } | null; audit: { action: string }[] }>('GET', `${P}/approvals/${id}`, undefined, { persona: 'head_procurement' })
    expect(detail.body.subject?.status).toBe('submitted')
    expect(detail.body.audit.map((a) => a.action)).toEqual(['escalate', 'submit', 'create'])
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/approve`, {}, { persona: 'head_procurement' })).body.error).toBe('persona_not_allowed')

    const approved = await call<ApprovalBody>('POST', `${P}/approvals/${id}/approve`, { reason: 'within limit' }, { persona: 'cfo' })
    expect(approved.status).toBe(200)
    expect(approved.body).toMatchObject({ state: 'approved', decidedBy: 'cfo', decisionNote: 'within limit' })
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/execute`, {}, { persona: 'treasury' })).status).toBe(403)
    const executed = await call<ApprovalBody>('POST', `${P}/approvals/${id}/execute`, {}, { persona: 'desk' })
    expect(executed.body).toMatchObject({ state: 'executed', allowedActions: [] })
    expect((await call<{ status: string }>('GET', `${P}/contracts/${contractId}`)).body.status).toBe('open')

    const terminal = await call<ErrorBody>('POST', `${P}/approvals/${id}/approve`, {}, { persona: 'cfo' })
    expect(terminal.status).toBe(409)
    expect(terminal.body).toMatchObject({ error: 'invalid_transition', from: 'executed', action: 'approve' })

    const verify = await call<{ ok: boolean; rows: number; brokenAt: number | null }>('GET', `${P}/audit/verify`)
    expect(verify.body).toMatchObject({ ok: true, brokenAt: null })
    expect(verify.body.rows).toBeGreaterThanOrEqual(9)

    const unknown = await call<ErrorBody>('POST', `${P}/approvals/${id}/frobnicate`, {}, { persona: 'cfo' })
    expect(unknown.status).toBe(400)
    expect(unknown.body.issues?.[0].path).toBe('action')
    expect((await call('GET', `${P}/approvals/999`)).status).toBe(404)
    expect((await call('POST', `${P}/approvals/abc/approve`, {})).status).toBe(400)
  })

  it('a malformed body or query is a zod 400 with the issues', async () => {
    const contract = await call<ErrorBody>('POST', `${P}/contracts`, { ...CONTRACT, futuresRoot: null, futuresMonth: null })
    expect(contract.status).toBe(400)
    expect(contract.body.error).toBe('invalid')
    expect(contract.body.issues?.some((i) => /basis/.test(i.message))).toBe(true)
    const asOf = await call<ErrorBody>('GET', `${P}/coverage?asOf=2026-13-01`)
    expect(asOf.status).toBe(400)
    expect(asOf.body.issues?.[0].path).toBe('asOf')
    const month = await call<ErrorBody>('GET', `${P}/landed-cost?commodity=corn&origin=US&month=2027-3`)
    expect(month.status).toBe(400)
    expect(month.body.issues?.[0].path).toBe('month')
    expect((await call('GET', `${P}/risk?paths=5`)).status).toBe(400)
    expect((await call('GET', `${P}/requirements?asset=gold`)).status).toBe(400)
  })
})

describe('empty states', () => {
  it('requirements, coverage and exposure answer their shapes with notes on an empty database', async () => {
    const req = await call<{ rows: unknown[]; resolved: unknown[]; coefficients: unknown[]; provenance: { note?: string } }>('GET', `${P}/requirements`)
    expect(req.status).toBe(200)
    expect(req.body).toMatchObject({ rows: [], resolved: [], coefficients: [] })
    expect(req.body.provenance.note).toMatch(/proc:seed-demo/)
    const wheat = await call<typeof req.body>('GET', `${P}/requirements?asset=wheat`)
    expect(wheat.body.rows).toEqual([])
    expect(wheat.body.provenance.note).toMatch(/proc:seed-demo/)

    const cov = await call<{ ladders: { commodity: string; cells: { status: string }[] }[]; pool: unknown; policyVersion: number; provenance: { note?: string } }>('GET', `${P}/coverage`)
    expect(cov.status).toBe(200)
    expect(cov.body.ladders.map((l) => l.commodity)).toEqual([...PROC_COMMODITY_IDS])
    expect(cov.body.policyVersion).toBe(1)
    expect(cov.body.provenance.note).toMatch(/No requirements/)
    const corn = await call<typeof cov.body>('GET', `${P}/coverage?asset=corn&horizonMonths=3&asOf=${AS_OF}`)
    expect(corn.body.ladders).toHaveLength(1)
    expect(corn.body.ladders[0].cells).toHaveLength(4)
    expect(corn.body.ladders[0].cells.every((c) => c.status === 'no_requirement')).toBe(true)

    const exp = await call<{ byCommodity: unknown[]; prices: unknown[]; provenance: { source: string } }>('GET', `${P}/exposure?asOf=${AS_OF}`)
    expect(exp.status).toBe(200)
    expect(exp.body.byCommodity).toHaveLength(8)
    expect(exp.body.prices).toHaveLength(8)
    expect(exp.body.provenance.source).toMatch(/no USD\/PHP rate/)
  })

  it('landed cost without settles is result null with the fix named, through GET and the what-if quote', async () => {
    const bare = await call<{ result: unknown; inputs: unknown; alternatives: unknown[]; provenance: { note?: string } }>('GET', `${P}/landed-cost?commodity=corn&origin=US&month=2027-03&asOf=${AS_OF}`)
    expect(bare.status).toBe(200)
    expect(bare.body).toMatchObject({ result: null, inputs: null })
    expect(bare.body.provenance.note).toMatch(/no USD\/PHP rate/)
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'USDPHP', price: PHP, source: 'BSP (demo snapshot)' }])
    const r = await call<typeof bare.body>('GET', `${P}/landed-cost?commodity=corn&origin=US&month=2027-03&asOf=${AS_OF}`)
    expect(r.body).toMatchObject({ result: null, inputs: null })
    expect(r.body.provenance.note).toMatch(/No stored settlements for ZC/)
    expect(r.body.alternatives.length).toBeGreaterThan(0)
    const quote = await call<typeof bare.body>('POST', `${P}/landed-cost/quote`, { commodity: 'corn', origin: 'US', month: '2027-03', asOf: AS_OF })
    expect(quote.status).toBe(200)
    expect(quote.body.result).toBeNull()
    expect(quote.body.provenance.note).toMatch(/No stored settlements/)
    // Without landed params the gap names the route the router serves (the reference rows are ensured once per connection, so the deletion holds).
    getDb().prepare(`DELETE FROM proc_landed_params WHERE commodity = 'corn'`).run()
    const noParams = await call<typeof bare.body>('GET', `${P}/landed-cost?commodity=corn&origin=US&month=2027-03&asOf=${AS_OF}`)
    expect(noParams.body).toMatchObject({ result: null, inputs: null })
    expect(noParams.body.provenance.note).toMatch(/no landed-cost parameters for corn:US or corn:\* — PUT \/api\/procurement\/landed-params/)
  })

  it('GET /risk: no FX rate is risk null with the fix; with a USD/PHP tick the engine answers its empty result, seeded as asked', async () => {
    const none = await call<{ risk: unknown; note: string; fx: unknown; lines: string[] }>('GET', `${P}/risk?asOf=${AS_OF}`)
    expect(none.status).toBe(200)
    expect(none.body).toMatchObject({ risk: null, fx: null, lines: [] })
    expect(none.body.note).toMatch(/no USD\/PHP rate/)
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'USDPHP', price: PHP, source: 'BSP (demo snapshot)' }])
    const empty = await call<{ risk: { empty: boolean; seed: number; paths: number; cfar95Php: number; modeled: boolean }; note: string; fx: { usdPhp: number } }>('GET', `${P}/risk?asOf=${AS_OF}&seed=7&paths=100`)
    expect(empty.status).toBe(200)
    expect(empty.body.risk).toMatchObject({ empty: true, seed: 7, paths: 100, cfar95Php: 0, modeled: true })
    expect(empty.body.note).toMatch(/nothing to simulate/)
    expect(empty.body.fx.usdPhp).toBe(PHP)
  })

  it('GET /overview on an empty database: the coverage strip, no marks, no alerts, no forecast backtest yet', async () => {
    const r = await call<ProcOverviewResponse>('GET', `${P}/overview?asOf=${AS_OF}`)
    expect(r.status).toBe(200)
    expect(r.body.coverage.map((c) => c.commodity)).toEqual([...PROC_COMMODITY_IDS])
    expect(r.body.coverage.every((c) => c.status === 'no_requirement' && c.next12mPct === null)).toBe(true)
    expect(r.body).toMatchObject({ asOf: AS_OF, policyVersion: 1, costVsBudget: [], exposure: null, alerts: { open: 0, bySeverity: { info: 0, watch: 0, breach: 0 } }, forecastSkill: { scoredOrigins: 0, ready: false }, demo: { seeded: false } })
    expect(r.body.forecastSkill.note).toBe('No forecast backtest yet: run procurement.backtest (Data Center → Jobs) or npm run proc:backtest')
    expect(r.body.forecastSkill.note).not.toMatch(/Stage/)
    expect(r.body.forecastSkill.byLine.map((l) => [l.line, l.runId, l.scoredOrigins, l.ready])).toEqual(['corn', 'milling_wheat', 'soymeal', 'sugar'].map((l) => [l, null, 0, false]))
    expect(r.body.provenance.note).toMatch(/No marks yet/)
  })

  it('GET /overview forecastSkill reads the latest backtest of each price-run line: the origins scored 6 months ahead, ready from 24; /forecast is mounted behind the module gate', async () => {
    const env = { interpreter: 'C:/Python313/python.exe', mode: 'lite' as const, versions: {} }
    const params = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['futures' as const, 'ensemble' as const], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
    const manifest = { targetSource: 'contract_settles' as const, firstOrigin: '2018-05-31', originCount: {}, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
    /** A succeeded corn backtest whose ensemble and futures scored `n` origins at every horizon. */
    const backtest = (n: number): number => {
      const id = createRun({ kind: 'backtest', commodity: 'corn', target: 'price_usd', params, manifest, env })
      const scores = (['futures', 'ensemble'] as const).flatMap((method) =>
        Array.from({ length: 12 }, (_, i) => ({ method, window: 'expanding', horizon: i + 1, bucket: i < 3 ? 'h1-3' : i < 6 ? 'h4-6' : 'h7-12', metric: 'rmse', value: 10, ciLo: null, ciHi: null, n, benchmark: null, regime: null })),
      )
      storeResult(id, { kind: 'backtest', commodity: 'corn', target: 'price_usd', params, env, dataThrough: '2026-10-30', manifest, points: [], scores, tests: [], fva: [], runtimeSec: 1, warnings: [] }, { resultPath: 'data/procurement/test/corn/backtest_price_usd.json', summary: null })
      return id
    }
    const building = backtest(12)
    const early = (await call<ProcOverviewResponse>('GET', `${P}/overview?asOf=${AS_OF}`)).body.forecastSkill
    expect(early).toMatchObject({ scoredOrigins: 12, ready: false })
    expect(early.byLine[0]).toEqual({ line: 'corn', runId: building, scoredOrigins: 12, ready: false, note: null })
    expect(early.note).toMatch(/^Origins scored 6 months ahead in the latest backtest of each line: corn 12 · milling_wheat — no forecast backtest of milling_wheat yet .* \(track record building: a scorecard needs 24\)$/)

    const ready = backtest(95)
    const skill = (await call<ProcOverviewResponse>('GET', `${P}/overview?asOf=${AS_OF}`)).body.forecastSkill
    expect(skill).toMatchObject({ scoredOrigins: 95, ready: true })
    expect(skill.byLine[0]).toMatchObject({ runId: ready, scoredOrigins: 95, ready: true })
    expect(skill.note).not.toMatch(/track record building/)

    const runs = await call<{ rows: { id: number }[] }>('GET', `${P}/forecast/runs`)
    expect(runs.status).toBe(200)
    expect(runs.body.rows.map((r) => r.id)).toEqual([ready, building])
    expect((await call<{ status: string; scoredOrigins: number }>('GET', `${P}/forecast/corn/scorecard`)).body).toMatchObject({ status: 'ok', scoredOrigins: 95 })
    setEnabledModules(['fund'])
    expect((await call('GET', `${P}/forecast/runs`)).status).toBe(403)
  })

  it('GET /views/outlook: a procurement asset answers its line with the empty reason; malt has no fan; an unknown or fund asset is a 400', async () => {
    const corn = await call<OutlookView>('GET', `${P}/views/outlook?asset=corn&asOf=${AS_OF}`, undefined, { persona: 'cfo' })
    expect(corn.status).toBe(200)
    expect(corn.body).toMatchObject({ asset: 'corn', line: 'corn', asOf: AS_OF, runId: null, scoredOrigins: 0, fans: { usdT: null, landedPhpT: null }, persona: 'cfo', authenticated: false })
    expect(corn.body.emptyReason).toMatch(/96 months/)
    const malt = await call<OutlookView>('GET', `${P}/views/outlook?asset=barley&asOf=${AS_OF}`)
    expect(malt.status).toBe(200)
    expect(malt.body).toMatchObject({ asset: 'barley', line: 'malt', emptyReason: OUTLOOK_MALT_REASON, fans: { usdT: null, landedPhpT: null } })
    for (const bad of ['asset=gold', 'asset=nonsense', '', 'asset=corn&asOf=2026-13-01']) {
      const r = await call<ErrorBody>('GET', `${P}/views/outlook?${bad}`)
      expect(r.status, bad).toBe(400)
    }
  })

  it('POST /alerts/recompute raises the data_stale rows of an empty store; ack stamps the persona', async () => {
    // The client's AlertRecomputeResult: `open` is the count; the open rows travel under `rows`.
    const r = await call<{ asOf: string; raised: number; resolved: number; open: number; rows: Alert[] }>('POST', `${P}/alerts/recompute?asOf=${AS_OF}`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ asOf: AS_OF, resolved: 0 })
    expect(r.body.raised).toBeGreaterThan(0)
    expect(r.body.open).toBe(r.body.rows.length)
    expect(r.body.rows.some((a) => a.kind === 'data_stale')).toBe(true)
    const open = await call<Rows<Alert>>('GET', `${P}/alerts?open=1`)
    expect(open.body.rows).toHaveLength(r.body.open)
    const ack = await call<Alert>('POST', `${P}/alerts/${r.body.rows[0].id}/ack`, {}, { persona: 'cfo' })
    expect(ack.status).toBe(200)
    expect(ack.body.acknowledgedBy).toBe('cfo')
    expect((await call('POST', `${P}/alerts/999999/ack`, {})).status).toBe(404)
    const again = await call<typeof r.body>('POST', `${P}/alerts/recompute?asOf=${AS_OF}`)
    expect(again.body.raised).toBe(0)
    expect(again.body.open).toBe(r.body.open)
  })

  it('marks, decisions, fx, calendar, policy events, reference rows and budgets answer empty or seeded shapes', async () => {
    const marks = await call<{ rows: unknown[]; group: unknown[]; provenance: { note?: string } }>('GET', `${P}/marks`)
    expect(marks.body).toMatchObject({ rows: [], group: [] })
    expect(marks.body.provenance.note).toMatch(/procurement\.mark/)
    expect((await call<{ rows: unknown[]; group: unknown }>('GET', `${P}/marks/latest`)).body).toMatchObject({ rows: [], group: null })
    expect((await call<Rows<unknown>>('GET', `${P}/decisions`)).body.rows).toEqual([])
    const backtest = await call<{ n: number; scored: number; provenance: { note?: string } }>('GET', `${P}/decisions/backtest`)
    expect(backtest.body).toMatchObject({ n: 0, scored: 0 })
    expect(backtest.body.provenance.note).toMatch(/nothing is backdated/)

    const noFx = await call<FxBody>('GET', `${P}/fx?asOf=${AS_OF}`)
    expect(noFx.body.quote).toBeNull()
    expect(noFx.body.provenance).toMatchObject({ modeled: false, note: expect.stringMatching(/no USD\/PHP rate/) })
    expect(noFx.body.forwards).toHaveLength(13)
    expect(noFx.body.budgetRate?.kind).toBe('budget')
    expect(noFx.body.budgetRate?.usdPhp).toBeCloseTo(63.65, 2)
    upsertPriceSnapshots([{ asOf: SNAP, symbol: 'USDPHP', price: PHP, source: 'BSP (demo snapshot)' }])
    const spot = await call<FxBody>('GET', `${P}/fx?asOf=${AS_OF}`)
    expect(spot.body.quote).toMatchObject({ usdPhp: PHP, kind: 'spot', source: 'snapshot:BSP (demo snapshot)' })
    expect(spot.body.provenance).toEqual({ source: 'snapshot:BSP (demo snapshot)', asOf: SNAP, modeled: false })
    const fwd = await call<FxBody>('GET', `${P}/fx?asOf=${AS_OF}&kind=forward&tenorMonths=6`)
    expect(fwd.body).toMatchObject({ tenorMonths: 6, quote: { usdPhp: 63.611, kind: 'forward' }, provenance: { modeled: false } })
    expect(fwd.body.provenance.note).toBeUndefined()
    // A forward needs its tenor (never the spot under kind 'forward'); modeled follows the quote answered; a stand-in says so.
    const noTenor = await call<ErrorBody>('GET', `${P}/fx?asOf=${AS_OF}&kind=forward`)
    expect(noTenor.status).toBe(400)
    expect(noTenor.body.issues?.[0].path).toBe('tenorMonths')
    const budget = await call<FxBody>('GET', `${P}/fx?asOf=${AS_OF}&kind=budget`)
    expect(budget.body).toMatchObject({ kind: 'budget', quote: { kind: 'budget' }, provenance: { modeled: true } })
    expect(budget.body.provenance.note).toBeUndefined()
    upsertPriceSnapshots([{ asOf: '2026-11-01', symbol: 'USDPHP', price: 62.9, source: 'BSP (demo snapshot)' }])
    const standIn = await call<FxBody>('GET', `${P}/fx?asOf=2026-11-01&kind=budget`)
    expect(standIn.body).toMatchObject({ kind: 'budget', quote: { kind: 'spot', usdPhp: 62.9 }, provenance: { modeled: false } })
    expect(standIn.body.provenance.note).toMatch(/spot stands in for the budget rate/)

    // The release calendar of the default window (7 days back, 60 ahead of now) from the seeded rows; the clock is pinned so the window is too.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'))
    try {
      type Row = { source: string; report: string; releaseAt: string; label: string; tentative: boolean }
      const calendar = await call<{ rows: Row[]; next: Row | null; provenance: { source: string; asOf: string | null; note?: string } }>('GET', `${P}/calendar`)
      expect(calendar.status).toBe(200)
      expect(calendar.body.rows[0]).toMatchObject({ source: 'worldbank', report: 'Pink Sheet', releaseAt: '2026-11-04T00:00:00Z', tentative: true })
      expect(calendar.body.rows.every((r) => r.releaseAt >= '2026-11-02T12:00:00Z' && r.releaseAt <= '2027-01-08T12:00:00Z')).toBe(true)
      expect(calendar.body.rows.filter((r) => r.report === 'WASDE').map((r) => r.label)).toEqual(['WASDE-677', 'WASDE-678'])
      expect(calendar.body.next).toMatchObject({ source: 'usda', releaseAt: '2026-11-10T17:00:00Z', tentative: false })
      expect(calendar.body.provenance).toMatchObject({ source: 'proc_release_calendar', asOf: '2026-11-09', note: expect.stringMatching(/^Releases from 2026-11-02T12:00:00Z to 2027-01-08T12:00:00Z; a tentative row/) })
      expect(calendar.body.provenance.note).not.toMatch(/Stage 7/)
    } finally {
      vi.useRealTimers()
    }
    for (const path of ['/policy-events', '/tariffs', '/freight-routes', '/landed-params', '/coefficients']) {
      const r = await call<Rows<unknown>>('GET', `${P}${path}`)
      expect(r.status, path).toBe(200)
      expect(r.body.rows.length, path).toBeGreaterThan(0)
      expect(r.body.provenance.source, path).toBeTruthy()
    }
    expect((await call<Rows<unknown>>('GET', `${P}/tariffs?commodity=malt`)).body.rows).toHaveLength(3)
    const models = await call<Rows<unknown>>('GET', `${P}/consumption-models`)
    expect(models.body.rows).toEqual([])
    expect(models.body.provenance.note).toMatch(/proc:seed-demo/)
    expect((await call<Rows<unknown>>('GET', `${P}/suppliers`)).body.rows).toEqual([])
    const budgets = await call<Rows<unknown> & { versions: unknown[] }>('GET', `${P}/budgets`)
    expect(budgets.body).toMatchObject({ rows: [], versions: [] })
    expect(budgets.body.provenance.note).toMatch(/No budget set/)
  })
})

describe('overrides', () => {
  it('POST /overrides: the desk is refused, the CFO writes a client figure the derivation shows; DELETE reverts it', async () => {
    seedModeledMonth()
    const body = { kind: 'requirement', target: ANCHOR, value: 75_000, note: 'client figure' }
    const desk = await call<ErrorBody>('POST', `${P}/overrides`, body, { persona: 'desk' })
    expect(desk.status).toBe(403)
    expect(desk.body).toMatchObject({ error: 'persona_not_allowed', message: expect.stringMatching(/CFO/) })

    const cfo = await call<{ kind: string; target: string; anchorId: string; before: number | null; after: number; affected: number; auditId: number; derivation: Derivation | null; recomputed: string[]; persona: string; authenticated: boolean }>('POST', `${P}/overrides?asOf=${AS_OF}`, body, { persona: 'cfo' })
    expect(cfo.status).toBe(200)
    // The client's OverrideResult (kind, target, derivation, auditId, recomputed) beside the service's outcome.
    expect(cfo.body).toMatchObject({ kind: 'requirement', target: ANCHOR, anchorId: ANCHOR, before: 90_000, after: 75_000, affected: 2, recomputed: ['requirements', 'coverage', 'cfar'], persona: 'cfo', authenticated: false })
    expect(cfo.body.auditId).toBeGreaterThan(0)
    expect(cfo.body.derivation?.override).toMatchObject({ value: 75_000, persona: 'cfo', note: 'client figure' })
    const drawer = await call<Derivation>('GET', `${P}/derivations/${ANCHOR}`)
    expect(drawer.status).toBe(200)
    expect(drawer.body.override).toMatchObject({ value: 75_000, persona: 'cfo' })
    const req = await call<{ resolved: { sourceUsed: string; p50: number }[] }>('GET', `${P}/requirements?commodity=corn&from=2027-03&to=2027-03`)
    expect(req.body.resolved[0]).toMatchObject({ sourceUsed: 'plan', p50: 75_000 })
    expect((await call<Rows<{ actorPersona: string; action: string }>>('GET', `${P}/audit?entity=override`)).body.rows[0]).toMatchObject({ actorPersona: 'cfo', action: 'override' })

    expect((await call('DELETE', `${P}/overrides/${ANCHOR}`, undefined, { persona: 'desk' })).status).toBe(403)
    const revert = await call<{ kind: string; target: string; anchorId: string; reverted: number; derivation: Derivation | null; recomputed: string[] }>('DELETE', `${P}/overrides/${ANCHOR}`, undefined, { persona: 'cfo' })
    expect(revert.status).toBe(200)
    expect(revert.body.reverted).toBeGreaterThan(0)
    expect(revert.body).toMatchObject({ kind: 'requirement', target: ANCHOR, anchorId: ANCHOR, recomputed: ['requirements', 'coverage', 'cfar'] })
    expect((await call<Derivation>('GET', `${P}/derivations/${ANCHOR}`)).body.override).toBeNull()
    expect((await call<{ resolved: { sourceUsed: string }[] }>('GET', `${P}/requirements?commodity=corn&from=2027-03&to=2027-03`)).body.resolved[0].sourceUsed).toBe('modeled')

    expect((await call('GET', `${P}/derivations/req:corn:bmeg:2030-01`)).status).toBe(404)
    const negative = await call<ErrorBody>('POST', `${P}/overrides`, { ...body, value: -1 }, { persona: 'cfo' })
    expect(negative.status).toBe(400)
    expect(negative.body.message).toMatch(/positive/)
  })
})

describe('book writes', () => {
  it('hedges, inventory and suppliers get generated ids and persona-stamped audit rows; inventory deletes', async () => {
    const h1 = await call<{ id: string; status: string; hedgeAccounted: boolean; executedVia: string }>('POST', `${P}/hedges`, HEDGE, { persona: 'treasury' })
    expect(h1.status).toBe(201)
    expect(h1.body).toMatchObject({ status: 'draft', hedgeAccounted: false, executedVia: 'SMC' })
    expect(h1.body.id).toMatch(/^HG-\d{8}-001$/)
    const h2 = await call<{ id: string }>('POST', `${P}/hedges`, HEDGE, { persona: 'treasury' })
    expect(h2.body.id).toMatch(/^HG-\d{8}-002$/)
    const close = await call<ErrorBody>('POST', `${P}/hedges/${h1.body.id}/close`, { closePrice: 460, closeDate: '2026-11-12' }, { persona: 'treasury' })
    expect(close.status).toBe(409)
    expect(close.body).toMatchObject({ error: 'invalid_transition', from: 'draft', action: 'close' })
    expect((await call('POST', `${P}/hedges/HG-nope/close`, { closePrice: 460, closeDate: '2026-11-12' })).status).toBe(404)
    expect((await call<Rows<unknown>>('GET', `${P}/hedges?status=draft`)).body.rows).toHaveLength(2)
    expect((await call<Rows<{ actorPersona: string; action: string }>>('GET', `${P}/audit?entity=hedge`)).body.rows[0]).toMatchObject({ actorPersona: 'treasury', action: 'create' })

    const stock = await call<{ id: string; tonnes: number; tag: string }>('POST', `${P}/inventory`, { entityId: 'bmeg', commodity: 'corn', asOf: '2026-11-08', location: 'Mariveles silo', tonnes: 12_000, avgCostPhpT: 15_000 }, { persona: 'desk' })
    expect(stock.status).toBe(201)
    expect(stock.body).toMatchObject({ id: 'INV-bmeg-corn-2026-11-08-mariveles-silo', tonnes: 12_000, tag: 'live' })
    expect((await call<Rows<unknown>>('GET', `${P}/inventory?commodity=corn`)).body.rows).toHaveLength(1)
    expect((await call<Rows<{ actorPersona: string; action: string }>>('GET', `${P}/audit?entity=inventory`)).body.rows[0]).toMatchObject({ actorPersona: 'desk', action: 'create' })
    // A second count on the natural key refreshes the row: 200, the same id, audited as an update.
    const refreshed = await call<{ id: string; tonnes: number }>('POST', `${P}/inventory`, { entityId: 'bmeg', commodity: 'corn', asOf: '2026-11-08', location: 'Mariveles silo', tonnes: 11_500, avgCostPhpT: 15_000 }, { persona: 'desk' })
    expect(refreshed.status).toBe(200)
    expect(refreshed.body).toMatchObject({ id: stock.body.id, tonnes: 11_500 })
    expect((await call<Rows<unknown>>('GET', `${P}/inventory?commodity=corn`)).body.rows).toHaveLength(1)
    expect((await call<Rows<{ action: string }>>('GET', `${P}/audit?entity=inventory`)).body.rows.map((r) => r.action)).toEqual(['update', 'create'])
    expect((await call('DELETE', `${P}/inventory/${stock.body.id}`, undefined, { persona: 'desk' })).status).toBe(204)
    expect((await call('DELETE', `${P}/inventory/${stock.body.id}`, undefined, { persona: 'desk' })).status).toBe(404)
    expect((await call<Rows<unknown>>('GET', `${P}/inventory`)).body.rows).toEqual([])

    const supplier = await call<{ id: string; accredited: boolean }>('POST', `${P}/suppliers`, { name: 'Cargill Asia', kind: 'trader', commodities: ['corn', 'soymeal'] }, { persona: 'head_procurement' })
    expect(supplier.status).toBe(201)
    expect(supplier.body).toMatchObject({ id: 'SUP-cargill-asia', accredited: false })
    expect((await call('POST', `${P}/suppliers`, { name: 'Cargill Asia', kind: 'trader', commodities: ['corn'] })).status).toBe(409)
    expect((await call<Rows<unknown>>('GET', `${P}/suppliers?commodity=soymeal`)).body.rows).toHaveLength(1)
    expect((await call<Rows<unknown>>('GET', `${P}/suppliers?commodity=malt`)).body.rows).toHaveLength(0)
    expect((await call<Rows<{ actorPersona: string }>>('GET', `${P}/audit?entity=supplier`)).body.rows[0].actorPersona).toBe('head_procurement')
  })

  it('contracts: fixations are recorded by the persona and capped at the quantity plus tolerance', async () => {
    seedSnapshots()
    const { body: contract } = await call<{ id: string }>('POST', `${P}/contracts`, CONTRACT, { persona: 'desk' })
    const fix = await call<{ id: string; contractId: string; tonnes: number }>('POST', `${P}/contracts/${contract.id}/fixations`, { fixedAt: '2026-11-09', tonnes: 30_000, futuresPrice: 455 }, { persona: 'desk' })
    expect(fix.status).toBe(201)
    expect(fix.body).toMatchObject({ contractId: contract.id, tonnes: 30_000 })
    const over = await call<ErrorBody>('POST', `${P}/contracts/${contract.id}/fixations`, { fixedAt: '2026-11-10', tonnes: 40_000, futuresPrice: 456 }, { persona: 'desk' })
    expect(over.status).toBe(409)
    expect(over.body.message).toMatch(/above the contract/)
    expect((await call('POST', `${P}/contracts/CT-nope/fixations`, { fixedAt: '2026-11-10', tonnes: 1, futuresPrice: 456 })).status).toBe(404)
    const list = await call<{ rows: { id: string }[]; fixations: { contractId: string }[] }>('GET', `${P}/contracts?commodity=corn&status=draft`)
    expect(list.body.rows.map((c) => c.id)).toEqual([contract.id])
    expect(list.body.fixations).toHaveLength(1)
    expect((await call<Rows<{ action: string; actorPersona: string }>>('GET', `${P}/audit?entity=contract&entityId=${contract.id}`)).body.rows.map((r) => r.action)).toEqual(['update', 'create'])
    expect((await call('GET', `${P}/contracts/CT-nope`)).status).toBe(404)
    // A contract naming a supplier that is not in the book is refused before any write, naming it (never a raw FOREIGN KEY 409).
    const orphan = await call<ErrorBody>('POST', `${P}/contracts`, { ...CONTRACT, supplierId: 'SUP-nope' }, { persona: 'desk' })
    expect(orphan.status).toBe(404)
    expect(orphan.body).toMatchObject({ error: 'not_found', message: 'supplier SUP-nope not found' })
    expect((await call<{ rows: unknown[] }>('GET', `${P}/contracts?commodity=corn`)).body.rows).toHaveLength(1)
  })

  it('a fixation on a DEMO contract is audited under the DEMO tag (the subject tag, as governance audits), so the demo counters stay honest', async () => {
    seedSnapshots()
    seedDemoContract()
    expect(demoCounts()).toMatchObject({ proc_contracts: 1, proc_fixations: 0, proc_audit_log: 0 })
    const fix = await call<{ contractId: string; tonnes: number }>('POST', `${P}/contracts/DEMO-CT-0001/fixations`, { fixedAt: '2026-11-09', tonnes: 20_000, futuresPrice: 455 }, { persona: 'desk' })
    expect(fix.status).toBe(201)
    expect(fix.body).toMatchObject({ contractId: 'DEMO-CT-0001', tonnes: 20_000 })
    // The fixation inherits the contract's tag in the store (the hub's Fixation carries none); the audit row now does too.
    expect(demoCounts()).toMatchObject({ proc_fixations: 1, proc_audit_log: 1 })
    expect((await call<Rows<{ action: string; actorPersona: string }>>('GET', `${P}/audit?entity=contract&entityId=DEMO-CT-0001`)).body.rows[0]).toMatchObject({ action: 'update', actorPersona: 'desk' })
  })

  it('budgets: PUT writes the next version as admin and audits; GET lists the versions; from-strip skips unpriced lines', async () => {
    const token = await admin()
    const rows = [
      { commodity: 'corn', month: '2027-01', budgetUsdT: 300, budgetPhpT: 19_095, fxAssumption: 63.65 },
      { commodity: 'corn', month: '2027-02', budgetUsdT: 305, budgetPhpT: 19_413, fxAssumption: 63.65 },
    ]
    const v1 = await call<{ version: number; written: number; rows: { id: string; setBy: string; tag: string }[] }>('PUT', `${P}/budgets`, { fiscalYear: 2027, rows }, { token })
    expect(v1.status).toBe(200)
    expect(v1.body).toMatchObject({ version: 1, written: 2 })
    expect(v1.body.rows[0]).toMatchObject({ id: 'B-2027-v1-corn-2027-01', setBy: 'admin', tag: 'live' })
    expect((await call<{ version: number }>('PUT', `${P}/budgets`, { fiscalYear: 2027, rows }, { token })).body.version).toBe(2)
    const all = await call<{ rows: unknown[]; versions: { version: number; rows: number; setBy: string }[] }>('GET', `${P}/budgets?fiscalYear=2027`)
    expect(all.body.rows).toHaveLength(4)
    expect(all.body.versions).toEqual([expect.objectContaining({ version: 1, rows: 2, setBy: 'admin' }), expect.objectContaining({ version: 2, rows: 2, setBy: 'admin' })])
    expect((await call<{ rows: unknown[] }>('GET', `${P}/budgets?fiscalYear=2027&version=2`)).body.rows).toHaveLength(2)
    expect((await call<Rows<{ actorPersona: string; entityId: string }>>('GET', `${P}/audit?entity=budget`)).body.rows[0]).toMatchObject({ actorPersona: 'admin', entityId: '2027:v2' })

    const strip = await call<{ rows: unknown[]; skipped: { commodity: string; reason: string }[] }>('POST', `${P}/budgets/from-strip?asOf=${AS_OF}`, { fiscalYear: 2027, commodities: ['corn', 'soymeal'] }, { token })
    expect(strip.status).toBe(200)
    expect(strip.body.rows).toEqual([])
    expect(strip.body.skipped.map((s) => s.commodity)).toEqual(['corn', 'soymeal'])
  })

  it('decisions: recorded by the persona with null benchmarks on an empty store, scored and backtested honestly', async () => {
    const body = { commodity: 'corn', entityId: 'bmeg', kind: 'recommendation', targetMonth: '2027-03', action: 'buy_physical', tonnes: 10_000, rationale: 'ratable tranche' }
    const rec = await call<{ id: string; asOf: string; benchmarks: Record<string, number | null>; policyVersion: number; outcome: unknown }>('POST', `${P}/decisions?asOf=${AS_OF}`, body, { persona: 'head_procurement' })
    expect(rec.status).toBe(201)
    expect(rec.body).toMatchObject({ asOf: AS_OF, benchmarks: { ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null }, policyVersion: 1, outcome: null })
    expect((await call<Rows<{ id: string }>>('GET', `${P}/decisions?commodity=corn`)).body.rows.map((d) => d.id)).toEqual([rec.body.id])
    expect((await call<Rows<{ actorPersona: string }>>('GET', `${P}/audit?entity=decision`)).body.rows[0].actorPersona).toBe('head_procurement')
    const past = await call<ErrorBody>('POST', `${P}/decisions?asOf=${AS_OF}`, { ...body, targetMonth: '2026-10' }, { persona: 'head_procurement' })
    expect(past.status).toBe(400)
    expect(past.body.message).toMatch(/before the as-of month/)
    const score = await call<{ asOf: string; scored: number; skipped: { id: string }[] }>('POST', `${P}/decisions/score?asOf=${AS_OF}`)
    expect(score.body).toMatchObject({ asOf: AS_OF, scored: 0 })
    expect(score.body.skipped.map((s) => s.id)).toEqual([rec.body.id])
    const backtest = await call<{ n: number; scored: number; pBeatRatable: number | null; provenance: { note?: string } }>('GET', `${P}/decisions/backtest?commodity=corn&asOf=${AS_OF}`)
    expect(backtest.body).toMatchObject({ n: 1, scored: 0, pBeatRatable: null })
    expect(backtest.body.provenance.note).toMatch(/Track record building/)
  })
})

describe('options booking (options program Stage 2)', () => {
  const CALL = { ...HEDGE, instrument: 'option_call', lots: 20, strike: 470, premium: 12.5 }
  type HedgeBody = { id: string; optionExpiry: string | null; quoteSource: string | null; impliedVol: number | null; delta: number; deltaSource: string; structureId: string | null; structureKind: string | null; side: string; instrument: string }

  it('stamps the option expiry and the Black-76 delta at booking; a broker quote stores its implied vol', async () => {
    const model = await call<HedgeBody>('POST', `${P}/hedges`, CALL, { persona: 'treasury' })
    expect(model.status).toBe(201)
    expect(model.body).toMatchObject({ optionExpiry: '2027-02-19', quoteSource: null, impliedVol: null, deltaSource: 'black76' })
    expect(model.body.delta).toBeGreaterThan(0.2)
    expect(model.body.delta).toBeLessThan(0.6)
    const broker = await call<HedgeBody>('POST', `${P}/hedges`, { ...CALL, quoteSource: 'broker' }, { persona: 'treasury' })
    expect(broker.status).toBe(201)
    expect(broker.body.quoteSource).toBe('broker')
    expect(broker.body.impliedVol).toBeGreaterThan(0.05)
    expect(broker.body.impliedVol).toBeLessThan(1)
  })

  it('refuses a written option outside a collar, a premium no volatility explains, and an unlisted month', async () => {
    const sold = await call<ErrorBody>('POST', `${P}/hedges`, { ...CALL, side: 'sell' }, { persona: 'treasury' })
    expect(sold.status).toBe(400)
    expect(JSON.stringify(sold.body)).toContain('collar')
    const below = await call<ErrorBody>('POST', `${P}/hedges`, { ...CALL, strike: 400, premium: 10, quoteSource: 'broker' }, { persona: 'treasury' })
    expect(below.status).toBe(422)
    expect(below.body).toMatchObject({ error: 'quote_not_priceable' })
    const serial = await call<ErrorBody>('POST', `${P}/hedges`, { ...CALL, contractMonth: '2027-04', linkedMonths: [{ month: '2027-04', share: 1 }] }, { persona: 'treasury' })
    expect(serial.status).toBe(422)
    expect(serial.body.message).toContain('no listed standard option')
  })

  it('books a collar as a bought call and a sold put sharing one structure id, both audited', async () => {
    const body = { ...HEDGE, lots: 20, callStrike: 480, callPremium: 11, putStrike: 420, putPremium: 9 }
    delete (body as Record<string, unknown>).instrument
    delete (body as Record<string, unknown>).side
    const r = await call<{ structureId: string; legs: HedgeBody[] }>('POST', `${P}/hedges/collar`, body, { persona: 'treasury' })
    expect(r.status).toBe(201)
    expect(r.body.structureId).toMatch(/^ST-\d{8}-001$/)
    expect(r.body.legs.map((l) => [l.instrument, l.side, l.structureKind, l.structureId])).toEqual([
      ['option_call', 'buy', 'collar', r.body.structureId],
      ['option_put', 'sell', 'collar', r.body.structureId],
    ])
    expect(r.body.legs[1].delta).toBeLessThan(0)
    expect((await call<Rows<{ action: string }>>('GET', `${P}/audit?entity=hedge`)).body.rows).toHaveLength(2)
    const inverted = await call<ErrorBody>('POST', `${P}/hedges/collar`, { ...body, putStrike: 490 }, { persona: 'treasury' })
    expect(inverted.status).toBe(400)
  })

  it('governs a collar as one unit: the sold leg is never submitted alone, both legs move with the approval, the Head advises, the approver never executes, the call never closes before the put', async () => {
    seedSnapshots()
    const body = { ...HEDGE, lots: 20, callStrike: 480, callPremium: 11, putStrike: 420, putPremium: 9 }
    delete (body as Record<string, unknown>).instrument
    delete (body as Record<string, unknown>).side
    const { legs } = (await call<{ legs: HedgeBody[] }>('POST', `${P}/hedges/collar`, body, { persona: 'desk' })).body
    const [callLeg, putLeg] = legs
    const alone = await call<ErrorBody>('POST', `${P}/approvals`, { subjectType: 'hedge', subjectId: putLeg.id }, { persona: 'desk' })
    expect(alone.status).toBe(409)
    expect(alone.body.message).toContain(`submit the structure by its bought leg ${callLeg.id}`)
    const sub = await call<ApprovalBody>('POST', `${P}/approvals`, { subjectType: 'hedge', subjectId: callLeg.id }, { persona: 'desk' })
    expect(sub.status).toBe(201)
    const id = sub.body.id
    const status = async () => (await call<Rows<{ id: string; status: string }>>('GET', `${P}/hedges`)).body.rows.map((h) => [h.id, h.status])
    expect(await status()).toEqual([[callLeg.id, 'submitted'], [putLeg.id, 'submitted']])

    // Advice: the Head of Procurement advises on a derivative; Treasury (an approver) does not; the approval does not move.
    const asHead = await call<ApprovalBody>('GET', `${P}/approvals/${id}`, undefined, { persona: 'head_procurement' })
    expect(asHead.body).toMatchObject({ canAdvise: true, allowedActions: [], advice: [] })
    const advised = await call<{ advice: { stance: string; persona: string }; approval: ApprovalBody }>('POST', `${P}/approvals/${id}/advice`, { stance: 'support', note: 'Physical is 60 % fixed for March; the cap protects the rest' }, { persona: 'head_procurement' })
    expect(advised.status).toBe(201)
    expect(advised.body.advice).toMatchObject({ stance: 'support', persona: 'head_procurement' })
    expect(advised.body.approval).toMatchObject({ state: 'submitted', advice: [{ stance: 'support' }] })
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/advice`, { stance: 'note', note: 'x' }, { persona: 'treasury' })).body).toMatchObject({ error: 'persona_not_allowed' })
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/advice`, { stance: 'maybe', note: 'x' }, { persona: 'head_procurement' })).status).toBe(400)
    expect((await call<Rows<{ action: string; actorPersona: string }>>('GET', `${P}/audit?entity=approval&entityId=${id}`)).body.rows[0]).toMatchObject({ action: 'advise', actorPersona: 'head_procurement' })

    expect((await call<ApprovalBody>('POST', `${P}/approvals/${id}/approve`, { reason: 'within limit' }, { persona: 'treasury' })).body.state).toBe('approved')
    expect(await status()).toEqual([[callLeg.id, 'approved'], [putLeg.id, 'approved']])
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/advice`, { stance: 'note', note: 'late' }, { persona: 'head_procurement' })).body).toMatchObject({ error: 'invalid_transition' })
    expect((await call<ErrorBody>('POST', `${P}/approvals/${id}/execute`, {}, { persona: 'treasury' })).body).toMatchObject({ error: 'approver_cannot_execute' })
    expect((await call<ApprovalBody>('POST', `${P}/approvals/${id}/execute`, { reason: 'filled' }, { persona: 'cfo' })).body.state).toBe('executed')
    expect(await status()).toEqual([[callLeg.id, 'open'], [putLeg.id, 'open']])

    const early = await call<ErrorBody>('POST', `${P}/hedges/${callLeg.id}/close`, { closePrice: 15, closeDate: '2026-11-12' }, { persona: 'cfo' })
    expect(early.status).toBe(409)
    expect(early.body.message).toContain(`close the sold leg ${putLeg.id} first`)
    // Stage 6: selling a derivative is a trade — never the desk, never its approver (Treasury here); the CFO sells, the reason 'sold'.
    expect((await call<ErrorBody>('POST', `${P}/hedges/${putLeg.id}/close`, { closePrice: 4, closeDate: '2026-11-12' }, { persona: 'desk' })).body).toMatchObject({ error: 'persona_not_allowed' })
    expect((await call<ErrorBody>('POST', `${P}/hedges/${putLeg.id}/close`, { closePrice: 4, closeDate: '2026-11-12' }, { persona: 'treasury' })).body).toMatchObject({ error: 'approver_cannot_execute' })
    // A collar's leg is never exercised alone, and it is not past its expiry.
    expect((await call<ErrorBody>('POST', `${P}/hedges/${callLeg.id}/exercise`, { settle: { quote: 600, date: '2026-11-12' } }, { persona: 'cfo' })).body).toMatchObject({ error: 'invalid_transition', message: expect.stringContaining('naked') })
    expect((await call<ErrorBody>('POST', `${P}/hedges/${callLeg.id}/expire`, {}, { persona: 'cfo' })).body).toMatchObject({ error: 'invalid_transition', message: expect.stringContaining('before then exercise or sell it') })
    expect((await call<ErrorBody>('POST', `${P}/hedges/HG-nope/expire`, {}, { persona: 'cfo' })).status).toBe(404)
    expect((await call<{ closeReason: string }>('POST', `${P}/hedges/${putLeg.id}/close`, { closePrice: 4, closeDate: '2026-11-12' }, { persona: 'cfo' })).body).toMatchObject({ closeReason: 'sold' })
    expect((await call('POST', `${P}/hedges/${callLeg.id}/close`, { closePrice: 15, closeDate: '2026-11-12' }, { persona: 'cfo' })).status).toBe(200)
  })
})

describe('coefficient edits', () => {
  it('PUT /coefficients/:id re-evaluates the models reading the coefficient: a value edit and a profile edit move the modeled P50; a bad edit is a 400 that changes nothing', async () => {
    seedCornModel()
    const token = await admin()
    type Req = { resolved: { p50: number; sourceUsed: string }[]; rows: RequirementLine[] }
    const path = `${P}/requirements?commodity=corn&from=2027-03&to=2027-03`
    const before = (await call<Req>('GET', path)).body
    expect(before.resolved[0]).toMatchObject({ sourceUsed: 'modeled' })
    expect(before.resolved[0].p50).toBeCloseTo((1_069_200 * 0.96) / 12, 6)

    const edit = await call<{ id: string; value: number; recomputedRows: number }>('PUT', `${P}/coefficients/corn_share_feed`, { value: 0.5 }, { token })
    expect(edit.status).toBe(200)
    expect(edit.body).toMatchObject({ id: 'corn_share_feed', value: 0.5, recomputedRows: 1 })
    const after = (await call<Req>('GET', path)).body
    expect(after.resolved[0].p50).toBeCloseTo(before.resolved[0].p50 * 1.25, 6)
    expect(after.rows[0]).toMatchObject({ id: 'MOD-bmeg-corn-2027-03-base', asOf: SNAP })
    expect(after.rows[0].derivation?.inputs.find((i) => i.anchorId === 'corn_share_feed')?.value).toBe(0.5)

    const flat = await call<{ id: string; recomputedRows: number; profile: number[] | null }>('PUT', `${P}/coefficients/feed_season`, { value: 1, profile: Array.from({ length: 12 }, () => 1) }, { token })
    expect(flat.status).toBe(200)
    expect(flat.body).toMatchObject({ id: 'feed_season', recomputedRows: 1 })
    const flatP50 = (1_000_000 * 2.7 * 0.5 * 0.99) / 12
    expect((await call<Req>('GET', path)).body.resolved[0].p50).toBeCloseTo(flatP50, 6)

    const zero = await call<ErrorBody>('PUT', `${P}/coefficients/corn_share_feed`, { value: 0 }, { token })
    expect(zero.status).toBe(400)
    expect(zero.body.issues?.[0].path).toBe('value')
    const short = await call<ErrorBody>('PUT', `${P}/coefficients/feed_season`, { value: 1, profile: [1, 1, 1] }, { token })
    expect(short.status).toBe(400)
    expect(short.body.issues?.[0].path).toBe('profile')
    expect((await call<Req>('GET', path)).body.resolved[0].p50).toBeCloseTo(flatP50, 6)
    expect((await call<Rows<{ id: string; value: number }>>('GET', `${P}/coefficients`)).body.rows.find((c) => c.id === 'corn_share_feed')?.value).toBe(0.5)
  })
})

// ---------------------------------------------------------------------------
// Stage 9: the /strategy mount, GET /views/strategy and the recommendation → decision → approval seam
// ---------------------------------------------------------------------------

const S_AS_OF = '2026-11-12'
const NOOP: JobContext = { progress() {}, log() {}, runId: null }
type SeamBody = ApprovalBody & { recommendationId: number; decisionId: string }
type StrategyBody = StrategyView & { persona: string; authenticated: boolean }

/**
 * A corn book the engine can recommend on without contract bars (the e2e shape): plan requirements of
 * 50 kt a month from 2026-11 (P10 47 kt), the dated snapshots of ZCZ26, ZCH27, ZCK27 and ZCN27 and
 * USD/PHP (none for ZCU27 or ZCZ27: the Aug–Oct-27 cards cannot be drafted), and an approved 40 kt
 * fixed-price contract on Aug-27 (above its 70 % maximum: a hold at the minimum, 0 t). `from` moves the
 * plan's first month (its rows dated the 1st of it) and `snapAsOf` the snapshots' date.
 */
function seedStrategyBook(tag: 'live' | 'DEMO' = 'live', o: { from?: string; snapAsOf?: string } = {}): void {
  ensureProcurement()
  const from = o.from ?? '2026-11'
  upsertRequirements(monthRange(from, 25).map((month) => ({ id: `R-corn-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'plan', p10: 47_000, p50: 50_000, p90: 53_000, derivation: null, modelId: null, asOf: `${from}-01`, tag })))
  upsertPriceSnapshots(
    [
      ['ZCZ26', 434.25],
      ['ZCH27', 441.5],
      ['ZCK27', 450],
      ['ZCN27', 457.75],
      ['USDPHP', PHP],
    ].map(([symbol, price]) => ({ asOf: o.snapAsOf ?? SNAP, symbol: String(symbol), price: Number(price), source: 'CME settle (test snapshot)', tag })),
  )
  const at = '2026-11-06T00:00:00Z'
  const aug: Contract = { id: 'T-CT-AUG', entityId: 'bmeg', commodity: 'corn', supplierId: null, origin: 'US', loadPort: null, dischargePort: null, incoterm: 'CFR', quantityT: 40_000, tolerancePct: 0.05, shipmentStart: '2027-07-10', shipmentEnd: '2027-07-31', deliveryMonth: '2027-08', priceType: 'fixed', currency: 'USD', fixedPrice: 230, basis: null, futuresRoot: null, futuresMonth: null, indexRef: null, fxRateLocked: null, quotaBucket: 'in', status: 'approved', approvalId: null, vessel: null, notes: null, tag, createdAt: at, updatedAt: at }
  upsertContract(aug)
}

/** The corn card of a delivery month in the line's latest run. */
const card = (month: string): StoredRecommendation => latestRecommendations('corn')!.recommendations.find((r) => r.deliveryMonth === month)!

/** What a refused seam call must leave untouched. */
const bookCounts = () => ({ contracts: listContracts().length, approvals: listApprovals().length, decisions: listDecisions().length })

describe('strategy (Stage 9): the /strategy mount, GET /views/strategy and POST /approvals/from-recommendation', () => {
  beforeEach(() => {
    // The seam dates its rows the submit day (today) and the view drafts at it: pinned, so the run's months stay ahead of it.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${S_AS_OF}T03:00:00Z`))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('mounts the strategy router behind the module gate with the module’s wrapper; GET /views/strategy validates asset, origin and fx', async () => {
    const line = await call<StrategyLineResponse>('GET', `${P}/strategy/corn`)
    expect(line.status).toBe(200)
    expect(line.body).toMatchObject({ line: 'corn', runId: null, message: 'No strategy run yet for Yellow corn: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy' })
    const bad = await call<ErrorBody>('GET', `${P}/strategy/barley`)
    expect(bad.status).toBe(400)
    expect(bad.body.error).toBe('invalid')
    for (const q of ['asset=gold', '', 'asset=corn&origin=CA', 'asset=corn&origin=XX', 'asset=corn&fx=bogus', 'asset=corn&asOf=2026-13-01']) {
      const r = await call<ErrorBody>('GET', `${P}/views/strategy?${q}`)
      expect(r.status, q).toBe(400)
      expect(r.body.error, q).toBe('invalid')
    }
    expect((await call<ErrorBody>('GET', `${P}/views/strategy?asset=corn&origin=CA`)).body.issues?.[0]).toMatchObject({ path: 'origin', message: expect.stringMatching(/^CA is not an origin of corn/) })
    const empty = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn&asOf=${S_AS_OF}`, undefined, { persona: 'cfo' })
    expect(empty.status).toBe(200)
    expect(empty.body).toMatchObject({ asset: 'corn', line: 'corn', lines: ['corn'], asOf: S_AS_OF, runId: null, recommendations: [], persona: 'cfo', authenticated: false, calendar: { months: [], components: [], total: [] } })
    const wheat = await call<StrategyBody>('GET', `${P}/views/strategy?asset=wheat&origin=CA&fx=locked`)
    expect(wheat.status).toBe(200)
    expect(wheat.body.lines).toEqual(['milling_wheat', 'feed_wheat'])
    setEnabledModules(['fund'])
    expect((await call('GET', `${P}/strategy/corn`)).status).toBe(403)
    expect((await call('GET', `${P}/views/strategy?asset=corn`)).status).toBe(403)
    expect((await call('POST', `${P}/approvals/from-recommendation`, { recommendationId: 1 })).status).toBe(403)
  })

  it('refuses before writing: a malformed body or persona 400, an unknown recommendation 404, nothing to submit 422, a month without a reference price 422, an older run 409 stale_recommendation naming the latest', async () => {
    seedStrategyBook()
    expect((await call('POST', `${P}/approvals/from-recommendation`, {})).status).toBe(400)
    expect((await call('POST', `${P}/approvals/from-recommendation`, { recommendationId: 'x' })).status).toBe(400)
    const first = await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const old = card('2027-02')
    expect(old.runId).toBe(first.lines[0].runId)
    const persona = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: old.id }, { persona: 'ceo' })
    expect(persona.status).toBe(400)
    expect(persona.body.error).toBe('invalid_persona')
    const before = bookCounts()

    const missing = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: 999_999 })
    expect(missing.status).toBe(404)
    expect(missing.body).toMatchObject({ error: 'not_found', message: 'recommendation 999999 not found' })

    // The Aug-27 month sits above its maximum: a hold at the minimum with 0 t — nothing to submit, whatever the persona.
    const hold = card('2027-08')
    expect(hold).toMatchObject({ action: 'restrict', instrument: 'none', tonnes: 0 })
    const nothing = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: hold.id })
    expect(nothing.status).toBe(422)
    expect(nothing.body).toMatchObject({ error: 'nothing_to_submit', message: 'No tonnes to submit: the recommendation is to hold the minimum' })

    // Sep-27 is covered by ZCU27, which has no settle and no snapshot: the draft cannot be priced.
    const sep = card('2027-09')
    expect(sep.tonnes).toBeGreaterThan(0)
    const noPrice = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: sep.id })
    expect(noPrice.status).toBe(422)
    expect(noPrice.body.error).toBe('no_reference_price')
    expect(noPrice.body.message).toMatch(/^no ZCU27 settle on or before 2026-11-12 \(the contract covering 2027-09\)/)

    // A second run makes the first one's cards stale: refused, naming the latest run.
    const second = await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const latestId = second.lines[0].runId!
    expect(latestId).not.toBe(old.runId)
    const stale = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: old.id })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ error: 'stale_recommendation', recommendationId: old.id, runId: old.runId, latestRunId: latestId, latestAsOf: S_AS_OF })
    expect(stale.body.message).toBe(`recommendation ${old.id} is from strategy run #${old.runId} (as of ${S_AS_OF}); the latest strategy run of Yellow corn is #${latestId} (as of ${S_AS_OF}): submit one of its recommendations`)
    expect(bookCounts()).toEqual(before)
    expect(getRecommendation(old.id)).toMatchObject({ approvalId: null, decisionId: null })
  })

  it('the desk submits a card: one draft CFR basis contract, its approval and decision, the card linked; Book › Approvals shows it, the Head escalates, the CFO approves; a second submit is 409 and creates nothing', async () => {
    seedStrategyBook()
    await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    // Feb-27 (M3: target 85 % of P50, under the P10 cap): a layer through a CFR basis contract on ZCH27.
    const rec = card('2027-02')
    expect(rec).toMatchObject({ action: 'layer', instrument: 'cfr_basis_fix_futures' })
    const view = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`)
    expect(view.body.recommendations.find((r) => r.id === rec.id)).toMatchObject({ approvalId: null, state: null, allowedActions: ['submit'], blockedReason: null })

    const sent = await call<SeamBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id, note: 'per the committee' }, { persona: 'desk' })
    expect(sent.status).toBe(201)
    const buyer = listEntities().find((e) => e.buys.includes('corn'))!
    const contract = getContract(sent.body.subjectId)!
    expect(contract).toMatchObject({ entityId: buyer.id, commodity: 'corn', origin: 'US', incoterm: 'CFR', priceType: 'basis', futuresRoot: 'ZC', futuresMonth: '2027-03', deliveryMonth: '2027-02', shipmentStart: '2027-02-01', shipmentEnd: '2027-02-28', currency: 'USD', quotaBucket: 'in', fxRateLocked: null, supplierId: null, status: 'submitted', approvalId: sent.body.id, tag: 'live' })
    expect(contract.quantityT).toBe(rec.tonnes)
    // The CFR premium over futures: the policy's US FOB basis (50 USD/t) + the route's freight as the landed resolver prices it at the submit day.
    const freight = resolveLandedInput({ commodity: 'corn', origin: 'US', month: '2027-02', asOf: S_AS_OF, fxKind: 'spot', entityId: buyer.id }).input?.freightUsdT ?? Number.NaN
    expect(freight).toBeGreaterThan(0)
    expect(contract.basis).toBe(Math.round((50 + freight) * 100) / 100)
    expect(contract.id).toMatch(/^CT-20261112-\d{3}$/)
    expect(sent.body).toMatchObject({ subjectType: 'contract', subjectId: contract.id, state: 'submitted', ladder: 'physical', requiredTier: 'cfo', makerPersona: 'desk', policyBreach: false, line: 'corn', asset: 'corn', allowedActions: ['withdraw'], persona: 'desk', authenticated: false, recommendationId: rec.id })
    expect(sent.body.title).toBe(`Corn ${Math.round(rec.tonnes).toLocaleString('en-US')} t US CFR, ZCH27 + $${contract.basis}/t, Feb-2027`)
    expect(sent.body.evidence).toMatchObject({ recommendationId: rec.id, runId: rec.runId, runAsOf: S_AS_OF, deliveryMonth: '2027-02', action: 'layer', instrument: 'cfr_basis_fix_futures', tonnes: rec.tonnes, recommendation: rec.text, note: 'per the committee', requestedBy: 'desk' })
    // Readable in Book › Approvals (one line per key): the seam's keys are scalars; governance adds its own sizing objects.
    for (const [k, x] of Object.entries(sent.body.evidence)) if (!['notional', 'policyBreachReasons', 'policyUnjudged'].includes(k)) expect(x === null || typeof x !== 'object', k).toBe(true)
    expect(sent.body.notionalPhp).toBeGreaterThan(320_000_000)
    expect(sent.body.notionalPhp).toBeLessThan(1_600_000_000)
    const decision = listDecisions({ commodity: 'corn' }).find((d) => d.id === sent.body.decisionId) as Decision
    expect(decision).toMatchObject({ asOf: S_AS_OF, kind: 'recommendation', action: 'buy_physical', targetMonth: '2027-02', tonnes: rec.tonnes, approvalId: sent.body.id, entityId: buyer.id, tag: 'live', forecastRunId: null })
    expect(decision.rationale).toBe(rec.text)
    expect(decision.signals).toMatchObject({ recommendationId: rec.id, runId: rec.runId })
    expect(getRecommendation(rec.id)).toMatchObject({ approvalId: sent.body.id, decisionId: decision.id })
    const audit = await call<Rows<{ entity: string; action: string; actorPersona: string; context: Record<string, unknown> }>>('GET', `${P}/audit?limit=20`)
    expect(audit.body.rows.find((r) => r.entity === 'contract' && r.action === 'create')).toMatchObject({ actorPersona: 'desk', context: { recommendationId: rec.id, runId: rec.runId } })

    // A second click: 409, and nothing new is written.
    const counts = bookCounts()
    const again = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'desk' })
    expect(again.status).toBe(409)
    expect(again.body).toMatchObject({ error: 'already_linked', approvalId: sent.body.id, decisionId: decision.id, state: 'submitted' })
    expect(bookCounts()).toEqual(counts)

    // Book › Approvals: the Head is refused above the limit, escalates; the CFO approves; the card follows the approval.
    const book = await call<{ approvals: (ApprovalRow & { blocked: Record<string, string> })[] }>('GET', `${P}/views/book`, undefined, { persona: 'head_procurement' })
    const row = book.body.approvals.find((a) => a.id === sent.body.id)!
    expect(row).toMatchObject({ title: sent.body.title, state: 'submitted', allowedActions: ['reject', 'escalate'] })
    expect(row.blocked.approve).toMatch(/requires CFO$/)
    expect((await call<ErrorBody>('POST', `${P}/approvals/${sent.body.id}/approve`, {}, { persona: 'head_procurement' })).body.error).toBe('doa_exceeded')
    expect((await call<ApprovalBody>('POST', `${P}/approvals/${sent.body.id}/escalate`, { reason: 'above my authority' }, { persona: 'head_procurement' })).body).toMatchObject({ state: 'escalated', requiredTier: 'cfo' })
    expect((await call<ApprovalBody>('POST', `${P}/approvals/${sent.body.id}/approve`, { reason: 'within the plan' }, { persona: 'cfo' })).body).toMatchObject({ state: 'approved', decidedBy: 'cfo' })
    const after = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`, undefined, { persona: 'desk' })
    expect(after.body.recommendations.find((r) => r.id === rec.id)).toMatchObject({ approvalId: sent.body.id, state: 'approved', allowedActions: ['execute'], blockedReason: null })
    const asHead = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`, undefined, { persona: 'head_procurement' })
    expect(asHead.body.recommendations.find((r) => r.id === rec.id)).toMatchObject({ state: 'approved', allowedActions: ['supersede'] })
    expect((await call<{ ok: boolean }>('GET', `${P}/audit/verify`)).body.ok).toBe(true)
  })

  it('rolls everything back on a refusal after the first write — the Head (403, after the draft), the decision’s insert and the link (after the approval) — leaving no contract, approval or decision, the card unlinked and the chain whole; without a USD/PHP rate the card is refused before writing, as the view says', async () => {
    seedStrategyBook()
    await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const rec = card('2027-02')
    const before = bookCounts()
    // governance.submit refuses the Head after the seam wrote the draft contract and its audit row.
    const head = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'head_procurement' })
    expect(head.status).toBe(403)
    expect(head.body).toMatchObject({ error: 'persona_not_allowed', message: 'Only the desk can submit (X-Persona head_procurement)' })
    expect(bookCounts()).toEqual(before)
    expect(getRecommendation(rec.id)).toMatchObject({ approvalId: null, decisionId: null })
    // The view says the same before anyone tries: only the desk is offered Send to committee.
    const asHead = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`, undefined, { persona: 'head_procurement' })
    expect(asHead.body.recommendations.find((r) => r.id === rec.id)).toMatchObject({ allowedActions: [], blockedReason: 'Only the desk can submit' })

    // A refusal after submit(): a test trigger aborts the decision's insert (the approval is written by then), then
    // the link, the LAST step (the decision too). Each attempt leaves the book, the card and the chain as they were.
    for (const [table, op] of [
      ['proc_decisions', 'INSERT'],
      ['proc_recommendations', 'UPDATE'],
    ] as const) {
      getDb().exec(`CREATE TRIGGER test_refuse_seam BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT, 'test: ${table} refused'); END`)
      const late = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'desk' })
      getDb().exec('DROP TRIGGER test_refuse_seam')
      expect(late.status, table).toBe(409)
      expect(late.body, table).toMatchObject({ error: 'conflict', message: expect.stringContaining(`test: ${table} refused`), code: 'SQLITE_CONSTRAINT_TRIGGER' })
      expect(bookCounts(), table).toEqual(before)
      expect(getRecommendation(rec.id), table).toMatchObject({ approvalId: null, decisionId: null })
      expect((await call<{ ok: boolean }>('GET', `${P}/audit/verify`)).body.ok, table).toBe(true)
    }
    // The same card then goes through, and the chain continues from the rows that stood.
    const sent = await call<SeamBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'desk' })
    expect(sent.status).toBe(201)
    expect(getRecommendation(rec.id)).toMatchObject({ approvalId: sent.body.id, decisionId: sent.body.decisionId })
    expect((await call<{ ok: boolean }>('GET', `${P}/audit/verify`)).body.ok).toBe(true)

    // No USD/PHP at all: every seam draft is in USD and governance sizes it in pesos at that tick, so the view
    // withholds Send to committee and the seam refuses before writing, in governance's own sentence.
    const nov = card('2026-11')
    expect(nov).toMatchObject({ action: 'layer', instrument: 'physical_fixed' })
    getDb().prepare('DELETE FROM proc_fx_forwards').run()
    getDb().prepare(`DELETE FROM proc_price_snapshots WHERE symbol = 'USDPHP'`).run()
    const fxGap = `no USD/PHP rate to size the peso notional: none stored on or before ${S_AS_OF} — run npm run data:yahoo (Yahoo PHP=X) or npm run proc:data (BSP)`
    const view = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`, undefined, { persona: 'desk' })
    expect(view.body.recommendations.find((r) => r.id === nov.id)).toMatchObject({ allowedActions: [], blockedReason: fxGap })
    const counts = bookCounts()
    const unsized = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: nov.id }, { persona: 'desk' })
    expect(unsized.status).toBe(422)
    expect(unsized.body).toMatchObject({ error: 'no_reference_price', message: fxGap })
    expect(bookCounts()).toEqual(counts)
    expect(getRecommendation(nov.id)).toMatchObject({ approvalId: null, decisionId: null })
    expect((await call<{ ok: boolean }>('GET', `${P}/audit/verify`)).body.ok).toBe(true)
  })

  it('a card whose delivery month has passed is not offered and is refused before writing (409 stale_recommendation): the latest run of last month, read on the next business day', async () => {
    // A run on the last business day of October; the next one has not run yet on Monday 2 November.
    vi.setSystemTime(new Date('2026-10-30T03:00:00Z'))
    seedStrategyBook('live', { from: '2026-10', snapAsOf: '2026-10-28' })
    await runStrategy(NOOP, { asOf: '2026-10-30', today: '2026-10-30', line: 'corn', paths: 200 })
    const oct = card('2026-10')
    expect(oct).toMatchObject({ instrument: 'physical_fixed' })
    expect(oct.tonnes).toBeGreaterThan(0)
    const nov = card('2026-11')
    expect(nov.tonnes).toBeGreaterThan(0)
    vi.setSystemTime(new Date('2026-11-02T03:00:00Z'))
    const passed = 'delivery month 2026-10 has passed (submit day 2026-11-02): run procurement.strategy (Data Center → Jobs) or npm run proc:strategy for a current recommendation'
    const view = await call<StrategyBody>('GET', `${P}/views/strategy?asset=corn`, undefined, { persona: 'desk' })
    expect(view.body.asOf).toBe('2026-10-30')
    expect(view.body.recommendations.find((r) => r.id === oct.id)).toMatchObject({ approvalId: null, allowedActions: [], blockedReason: passed })
    // The run is still the line's latest: its current and later months stay the desk's to send.
    expect(view.body.recommendations.find((r) => r.id === nov.id)).toMatchObject({ allowedActions: ['submit'], blockedReason: null })
    const before = bookCounts()
    const sent = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: oct.id }, { persona: 'desk' })
    expect(sent.status).toBe(409)
    expect(sent.body).toMatchObject({ error: 'stale_recommendation', message: passed, recommendationId: oct.id, runId: oct.runId, runAsOf: '2026-10-30', deliveryMonth: '2026-10', submitDay: '2026-11-02' })
    expect(bookCounts()).toEqual(before)
    expect(getRecommendation(oct.id)).toMatchObject({ approvalId: null, decisionId: null })
    expect((await call<{ ok: boolean }>('GET', `${P}/audit/verify`)).body.ok).toBe(true)
  })

  it('takes the book’s tag: on an all-DEMO book the run, the draft, its approval and the decision are DEMO (a demo clear removes them together)', async () => {
    seedStrategyBook('DEMO')
    await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const rec = card('2027-02')
    expect(rec.tag).toBe('DEMO')
    const sent = await call<SeamBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'desk' })
    expect(sent.status).toBe(201)
    expect(sent.body.tag).toBe('DEMO')
    expect(getContract(sent.body.subjectId)!.tag).toBe('DEMO')
    expect(listDecisions({ commodity: 'corn' }).find((d) => d.id === sent.body.decisionId)!.tag).toBe('DEMO')
    expect(demoCounts()).toMatchObject({ proc_approvals: 1, proc_decisions: 1 })
    // A demo clear removes them together: no live row points into them, so nothing is refused and nothing is left.
    expect(() => deleteDemoRows()).not.toThrow()
    expect(getRecommendation(rec.id)).toBeNull()
    expect(latestRecommendations('corn')).toBeNull()
    expect(getContract(sent.body.subjectId)).toBeNull()
    expect(bookCounts()).toEqual({ contracts: 0, approvals: 0, decisions: 0 })
  })

  it('refuses a card whose run sized a book of another tag (409 stale_recommendation) and writes nothing', async () => {
    seedStrategyBook('DEMO')
    await runStrategy(NOOP, { asOf: S_AS_OF, today: S_AS_OF, line: 'corn', paths: 200 })
    const rec = card('2027-02')
    expect(rec.tag).toBe('DEMO')
    // The client enters its first real contract: the book is live now, and the DEMO run sized another book.
    upsertContract({ ...listContracts()[0], id: 'CT-LIVE-0001', tag: 'live' })
    expect(bookTag()).toBe('live')
    const before = bookCounts()
    const sent = await call<ErrorBody>('POST', `${P}/approvals/from-recommendation`, { recommendationId: rec.id }, { persona: 'desk' })
    expect(sent.status).toBe(409)
    expect(sent.body).toMatchObject({ error: 'stale_recommendation', recommendationId: rec.id, runId: rec.runId, runTag: 'DEMO', bookTag: 'live' })
    expect(sent.body.message).toMatch(/^the book changed since strategy run #\d+ \(its recommendations are DEMO, the book is now live\): /)
    expect(bookCounts()).toEqual(before)
    expect(getRecommendation(rec.id)).toMatchObject({ approvalId: null, decisionId: null })
  })
})

describe('committee report (Stage 11): GET /views/report and the group window sum', () => {
  /** Plan rows of a B-MEG line over the report window (the client's figures: no model behind them). */
  const plan = (commodity: 'corn' | 'soymeal', p50: number): RequirementLine[] =>
    monthRange('2026-11', 12).map((month) => ({ id: `R-${commodity}-${month}`, entityId: 'bmeg', commodity, month, scenario: 'base', source: 'plan', p10: p50 * 0.9, p50, p90: p50 * 1.1, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' }))

  it('answers the asserted persona read-only with the as-of validated; a bad as-of or persona is a 400; the module gate answers 403', async () => {
    const r = await call<CommitteeReportView>('GET', `${P}/views/report?asOf=2026-11-10`, undefined, { persona: 'cfo' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ persona: 'cfo', authenticated: false, preparedBy: 'cfo', asOf: '2026-11-10', period: 'November 2026', decisions: [], ladders: [], scorecard: [], ppvBridge: { legs: [], totalPhp: 0 } })
    expect(r.body.sixNumbers.requirement12mT).toEqual({ value: 0, state: 'modeled', derivationId: null })
    // Typed number in the frozen contract, null on the wire without a group mark: never an invented 0.
    expect(r.body.exposure.cfar95Php).toBeNull()
    expect(r.body.methodology).toHaveLength(7)
    expect(r.body.provenance.note).toMatch(/Decisions: no strategy run yet/)
    const byDefault = await call<CommitteeReportView>('GET', `${P}/views/report`)
    expect(byDefault.body).toMatchObject({ persona: 'desk', preparedBy: 'desk', authenticated: false })
    expect(byDefault.body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect((await call<ErrorBody>('GET', `${P}/views/report?asOf=2026-13-40`)).status).toBe(400)
    const bad = await call<ErrorBody>('GET', `${P}/views/report`, undefined, { persona: 'intern' })
    expect(bad.status).toBe(400)
    expect(bad.body.error).toBe('invalid_persona')
    setEnabledModules(['fund'])
    const off = await call<ErrorBody>('GET', `${P}/views/report`)
    expect(off.status).toBe(403)
    expect(off.body).toMatchObject({ status: 'module_disabled', module: 'procurement' })
  })

  it('GET /derivations/sum:group:… is the group window sum the report’s requirement opens; 404 for a window without rows or a reversed one', async () => {
    ensureProcurement()
    upsertRequirements([...plan('corn', 50_000), ...plan('soymeal', 20_000)])
    const report = (await call<CommitteeReportView>('GET', `${P}/views/report?asOf=2026-11-10`)).body
    expect(report.sixNumbers.requirement12mT).toEqual({ value: 12 * 70_000, state: 'client', derivationId: 'sum:group:2026-11:2027-10' })
    const d = await call<Derivation>('GET', `${P}/derivations/sum:group:2026-11:2027-10?asOf=2026-11-10`)
    expect(d.status).toBe(200)
    expect(d.body).toMatchObject({ id: 'sum:group:2026-11:2027-10', label: 'All procurement lines · 12-month requirement (Nov-2026 – Oct-2027)', value: 840_000, low: 756_000, unit: 't', override: null, scalePrior: null })
    expect(d.body.high).toBeCloseTo(924_000, 6)
    expect(d.body.inputs).toHaveLength(24)
    expect(d.body.formula).toBe(
      'Σ P50 of Yellow corn + Soybean meal over Nov-2026…Oct-2027 across the business units (24 plan month rows) = 840,000 t; P10 and P90 summed the same way; no requirement rows for Milling wheat, Feed wheat, Sugar (domestic, SRA-regulated), Molasses (Ginebra), Ethanol (bought-in, Ginebra), Barley malt',
    )
    expect(report.derivations[0]).toEqual(d.body)
    expect((await call('GET', `${P}/derivations/sum:group:2030-01:2030-12`)).status).toBe(404)
    expect((await call('GET', `${P}/derivations/sum:group:2027-10:2026-11`)).status).toBe(404)
    // An impossible month is no window: 404, never a sum labelled 'undefined-2026' over the rows it matches.
    expect((await call('GET', `${P}/derivations/sum:group:2026-13:2027-10`)).status).toBe(404)
    expect((await call('GET', `${P}/derivations/sum:group:2026-11:2027-00`)).status).toBe(404)
  })
})
