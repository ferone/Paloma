// HTTP tests of the strategy router (createStrategyRouter), mounted here by hand at
// /api/procurement/strategy with the module's own error wrapper and an ensureProcurement middleware (the
// real mount in server/procurement/router.ts is a later unit's): the empty states, the read routes over
// a run stored by runStrategy, and POST /run with a stand-in for the procurement.strategy job. One fresh
// in-memory database per test; no network, no Python.
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertMacro } from '../../db/shared-repo.js'
import { jobStatus, registerJob, type JobContext } from '../../jobs/registry.js'
import { monthRange } from '../../../shared/procurement.js'
import type { StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import { ensureProcurement, upsertBudgets, upsertRequirements } from '../repo.js'
import { wrap } from '../router.js'
import { completeStrategyRun, createStrategyRun, insertStrategyBacktests } from './repo.js'
import { createStrategyRouter, type StrategyBacktestResponse, type StrategyCfarResponse, type StrategyLineResponse, type StrategyRunAccepted } from './router.js'
import { JOB_STRATEGY, NO_STRATEGY_BACKTEST, SUGAR_NO_BACKTEST, runStrategy } from './service.js'

const P = '/api/procurement/strategy'
const AS_OF = '2026-11-12'
const NOOP: JobContext = { progress() {}, log() {}, runId: null }
const today = (): string => new Date().toISOString().slice(0, 10)

let server: Server
let base = ''

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : null) as T }
}

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use(P, (_req, _res, next) => {
    ensureProcurement()
    next()
  })
  app.use(P, createStrategyRouter(wrap))
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  useTestDb()
})

afterEach(async () => {
  await vi.waitFor(() => expect(jobStatus(JOB_STRATEGY)?.state).not.toBe('running'), { timeout: 10_000, interval: 20 })
})

/** Corn requirements (P50 100 kt for 25 months), a USD/PHP spot and a Mar-2027 budget of 250 USD/t. */
function seedCorn(): void {
  upsertRequirements(monthRange('2026-11', 25).map((month) => ({ id: `R-corn-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'plan', p10: 94_000, p50: 100_000, p90: 106_000, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' })))
  upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
  upsertBudgets([{ id: 'BUD-TEST-corn-2027-03', fiscalYear: 2027, version: 1, commodity: 'corn', month: '2027-03', budgetUsdT: 250, budgetPhpT: 250 * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-10T17:03:17Z', setBy: 'test', tag: 'live' }])
}

describe('empty states', () => {
  it('a line without a run answers 200 with the sentence that names the job, never a 404', async () => {
    const line = await call<StrategyLineResponse>('GET', `${P}/corn`)
    expect(line.status).toBe(200)
    expect(line.body).toMatchObject({ line: 'corn', run: null, runId: null, recommendations: [], calendar: null, message: 'No strategy run yet for Yellow corn: run procurement.strategy (Data Center → Jobs) or npm run proc:strategy' })
    const cfar = await call<StrategyCfarResponse>('GET', `${P}/corn/cfar`)
    expect(cfar.body).toMatchObject({ line: 'corn', cfar: null, state: null, message: line.body.message })
    const bt = await call<StrategyBacktestResponse>('GET', `${P}/corn/backtest`)
    expect(bt.body).toMatchObject({ run: null, results: [], validation: { status: 'untested', text: NO_STRATEGY_BACKTEST }, message: 'No strategy backtest yet for Yellow corn: run procurement.backtest with kind strategy (Data Center → Jobs) or npm run proc:strategy -- backtest=yes' })
    expect((await call<StrategyBacktestResponse>('GET', `${P}/malt/backtest`)).body.message).toBe('No decision backtest: cash-only / regulated line (malt: no listed future, priced by supplier contract)')
    expect((await call<StrategyBacktestResponse>('GET', `${P}/sugar/backtest`)).body.message).toBe(SUGAR_NO_BACKTEST)
  })

  it('an unknown line is a 400', async () => {
    const r = await call('GET', `${P}/barley`)
    expect(r.status).toBe(400)
    expect(r.body).toMatchObject({ error: 'invalid' })
    expect((await call('GET', `${P}/nope/value`)).status).toBe(400)
  })
})

describe('the read routes over a stored run', () => {
  it('GET /:line serves the latest run’s twelve recommendations with its run, policy version and calendar; /cfar the stored CFaR', async () => {
    seedCorn()
    const res = await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const runId = res.lines[0].runId
    const r = await call<StrategyLineResponse>('GET', `${P}/corn`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ line: 'corn', runId, asOf: AS_OF, policyVersion: 1, message: null, skipped: [], provenance: { asOf: AS_OF, modeled: true } })
    expect(r.body.run).toMatchObject({ id: runId, kind: 'recommend', status: 'succeeded' })
    expect(r.body.recommendations.map((x) => x.deliveryMonth)).toEqual(monthRange('2026-11', 12))
    expect(r.body.recommendations.every((x) => x.runId === runId && x.approvalId == null && x.decisionId == null && x.policyVersion === 1)).toBe(true)
    expect(r.body.calendar!.months).toEqual(monthRange('2026-11', 12))
    const cfar = await call<StrategyCfarResponse>('GET', `${P}/corn/cfar`)
    expect(cfar.body).toMatchObject({ runId, asOf: AS_OF, state: 'ok', message: null, cfar: { nPaths: 200, seed: 20261108 } })
    expect(cfar.body.cfar!.after).not.toBeNull()
    // A line of the run with nothing to recommend says so.
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'ethanol', paths: 200 })
    const eth = await call<StrategyLineResponse>('GET', `${P}/ethanol`)
    expect(eth.body.recommendations).toEqual([])
    expect(eth.body.message).toMatch(/^The latest strategy run of Ethanol \(bought-in, Ginebra\) \(#\d+, 2026-11-12\) holds no recommendation: no requirement for Nov-26$/)
  })

  it('GET /:line/backtest serves the latest strategy backtest with the validation the cards read', async () => {
    ensureProcurement()
    const run = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: 1 })
    const row: StrategyBacktestResult = {
      commodity: 'corn',
      strategy: 'ladder_model',
      periodFrom: '2020-07',
      periodTo: '2026-10',
      achievedPhpPerT: 19_180,
      ratablePhpPerT: 19_600,
      savingPhpPerT: { mean: 420, ciLo: 110, ciHi: 950 },
      pBeatRatable: 0.7,
      worst12m: -1_300,
      cfar95: null,
      turnover: 1.9,
      permutation: { pValue: 0.03, nullMean: 40, null95: 410, nShifts: 53 },
      regimes: [],
      modeledComponents: ['freight'],
      path: [{ month: '2026-10', achieved: 19_000, ratable: 19_400, coverage: 0.5 }],
    }
    insertStrategyBacktests(run, [row])
    completeStrategyRun(run, { summary: {} })
    const r = await call<StrategyBacktestResponse>('GET', `${P}/corn/backtest`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ line: 'corn', run: { id: run, kind: 'backtest', status: 'succeeded' }, message: null, results: [row] })
    expect(r.body.validation).toMatchObject({ status: 'passed', runId: run, saving: { mean: 420, ciLo: 110, ciHi: 950, n: 76 }, text: 'Strategy backtest: saving vs ratable PHP 420/t, CI 110…950, p 0.03' })
  })

  it('the signal routes read at the latest run’s as-of by default, at ?asOf= otherwise, never after today', async () => {
    seedCorn()
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, line: 'corn', paths: 200 })
    const value = await call<Record<string, unknown>>('GET', `${P}/corn/value`)
    expect(value.status).toBe(200)
    expect(value.body).toMatchObject({ line: 'corn', asOf: AS_OF, key: 'value', gated: true })
    const windows = await call<Record<string, unknown>>('GET', `${P}/corn/windows`)
    expect(windows.body).toMatchObject({ line: 'corn', asOf: AS_OF, key: 'seasonal', gated: true, block: null })
    const carry = await call<Record<string, unknown>>('GET', `${P}/corn/carry?asOf=2026-11-01`)
    expect(carry.body).toMatchObject({ line: 'corn', asOf: '2026-11-01', key: 'carry', gated: true })
    const future = await call<{ error: string; issues: { path: string; message: string }[] }>('GET', `${P}/corn/value?asOf=2999-01-01`)
    expect(future.status).toBe(400)
    expect(future.body.issues[0].path).toBe('asOf')
    // Without a run of the line: today.
    expect((await call<Record<string, unknown>>('GET', `${P}/soymeal/value`)).body.asOf).toBe(today())
  })
})

describe('POST /run before the job is registered', () => {
  it('answers 503 naming the registration, not a 500', async () => {
    const r = await call('POST', `${P}/run`, {})
    expect(r.status).toBe(503)
    expect(r.body).toMatchObject({ error: 'unavailable', message: 'procurement.strategy is not registered on this server (server/procurement/jobs.ts registers it)' })
  })
})

describe('POST /run', () => {
  const calls: unknown[] = []
  let hold: Promise<void> | null = null

  beforeAll(() => {
    // A stand-in for the job a later unit registers: records its params and finishes.
    registerJob(JOB_STRATEGY, 'stand-in', async (_ctx, params) => {
      calls.push(params)
      if (hold) await hold
      return 'stand-in done'
    })
  })

  it('starts procurement.strategy with the validated params (202)', async () => {
    const d = today()
    const r = await call<StrategyRunAccepted>('POST', `${P}/run`, { asOf: d, line: 'corn', paths: 200 })
    expect(r.status).toBe(202)
    expect(r.body).toMatchObject({ job: JOB_STRATEGY, state: 'running', asOf: d, line: 'corn' })
    await vi.waitFor(() => expect(jobStatus(JOB_STRATEGY)?.state).toBe('succeeded'), { timeout: 10_000, interval: 20 })
    expect(calls.at(-1)).toEqual({ asOf: d, line: 'corn', paths: 200 })
    const every = await call<StrategyRunAccepted>('POST', `${P}/run`, {})
    expect(every.status).toBe(202)
    expect(every.body).toMatchObject({ asOf: null, line: null })
  })

  it('refuses a future as-of, an unknown line or key (400) and a second run while one runs (409)', async () => {
    const future = await call<{ error: string; issues: { path: string; message: string }[] }>('POST', `${P}/run`, { asOf: '2999-01-01' })
    expect(future.status).toBe(400)
    expect(future.body.issues).toEqual([{ path: 'asOf', message: 'the as-of must not be after today: a run dated in the future would make every later run stale for the seam' }])
    expect((await call('POST', `${P}/run`, { line: 'nope' })).status).toBe(400)
    expect((await call('POST', `${P}/run`, { bogus: 1 })).status).toBe(400)
    expect((await call('POST', `${P}/run`, { paths: 5 })).status).toBe(400)
    let release!: () => void
    hold = new Promise<void>((resolve) => (release = resolve))
    expect((await call('POST', `${P}/run`, {})).status).toBe(202)
    const busy = await call('POST', `${P}/run`, {})
    expect(busy.status).toBe(409)
    expect(busy.body).toMatchObject({ error: 'busy' })
    release()
    hold = null
  })
})
