// HTTP tests of the strategy router (createStrategyRouter), mounted here by hand at
// /api/procurement/strategy with the module's own error wrapper and an ensureProcurement middleware (the
// real mount in server/procurement/router.ts is a later unit's): the empty states, the read routes over
// a run stored by runStrategy, and POST /run with a stand-in for the procurement.strategy job. One fresh
// in-memory database per test; no network, no Python.
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb, useTestDb } from '../../db/client.js'
import { upsertContractBars, upsertMacro } from '../../db/shared-repo.js'
import { jobStatus, registerJob, type JobContext } from '../../jobs/registry.js'
import { addMonths, monthRange } from '../../../shared/procurement.js'
import type { StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import { tradingCoverMonth } from '../forecast/targets.js'
import { contractSymbol } from '../prices.js'
import { ensureProcurement, upsertBudgets, upsertRequirements } from '../repo.js'
import { wrap } from '../router.js'
import { carryPair } from './carry.js'
import { completeStrategyRun, createStrategyRun, insertStrategyBacktests } from './repo.js'
import { createStrategyRouter, type StrategyBacktestResponse, type StrategyCfarResponse, type StrategyLineResponse, type StrategyRunAccepted } from './router.js'
import { readSeasonalSignal } from './seasonal.js'
import { JOB_STRATEGY, NO_STRATEGY_BACKTEST, REGULATED_WORLD_PRICE_REASON, SUGAR_NO_BACKTEST, runStrategy } from './service.js'
import { CPI_SERIES } from './value.js'

const P = '/api/procurement/strategy'
const AS_OF = '2026-11-12'
const NOOP: JobContext = { progress() {}, log() {}, runId: null }
const today = (): string => new Date().toISOString().slice(0, 10)

// The module router (../router.js, imported for its `wrap`) registers the procurement jobs at import,
// procurement.strategy included once the jobs unit wires it: the "not registered" state is simulated by
// making runJob answer as the registry does for an unknown job (the rest of the registry is real).
const registry = vi.hoisted(() => ({ unregistered: false }))
vi.mock('../../jobs/registry.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../jobs/registry.js')>()
  return {
    ...mod,
    runJob: (name: string, params?: unknown) => {
      if (registry.unregistered) throw new mod.UnknownJobError(`unknown job ${name}`)
      return mod.runJob(name, params)
    },
  }
})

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
    expect(bt.body).toMatchObject({ run: null, results: [], validation: { status: 'untested', text: NO_STRATEGY_BACKTEST }, message: 'No strategy backtest yet for Yellow corn: run npm run proc:backtest -- kind=strategy or npm run proc:strategy -- backtest=yes (the Data Center’s Run now starts the price-forecast backtest, procurement.backtest’s default kind)' })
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

describe('POST /run when the job is not registered', () => {
  it('answers 503 naming the registration, not a 500', async () => {
    registry.unregistered = true
    try {
      const r = await call('POST', `${P}/run`, {})
      expect(r.status).toBe(503)
      expect(r.body).toMatchObject({ error: 'unavailable', message: 'procurement.strategy is not registered on this server (server/procurement/jobs.ts registers it)' })
    } finally {
      registry.unregistered = false
    }
  })
})

describe('5b B3 and B1 on the read routes', () => {
  const row = (over: Partial<StrategyBacktestResult> = {}): StrategyBacktestResult => ({
    commodity: 'corn',
    strategy: 'ladder_model',
    periodFrom: '2019-01',
    periodTo: '2022-12',
    achievedPhpPerT: 19_180,
    ratablePhpPerT: 19_600,
    savingPhpPerT: { mean: 420, ciLo: -110, ciHi: 950 },
    pBeatRatable: 0.6,
    worst12m: -1_300,
    cfar95: null,
    turnover: 1,
    permutation: { pValue: 0.31, nullMean: 40, null95: 410, nShifts: 25 },
    regimes: [],
    modeledComponents: ['freight'],
    path: [{ month: '2022-12', achieved: 19_000, ratable: 19_400, coverage: 0.5 }],
    ...over,
  })

  it('GET /:line/backtest serves the latest backtest WITH results and names a newer run that stored none beside the validation', async () => {
    ensureProcurement()
    const good = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-10', params: {}, manifest: {}, policyVersion: 1 })
    insertStrategyBacktests(good, [row()])
    completeStrategyRun(good, { summary: { reason: null } })
    const lost = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-12', params: {}, manifest: {}, policyVersion: 1 })
    completeStrategyRun(lost, { summary: { reason: 'No decision backtest: no demand path' } })
    const r = await call<StrategyBacktestResponse>('GET', `${P}/corn/backtest`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ run: { id: good }, results: [row()], latestAttempt: { run: { id: lost, asOf: '2026-11-12' }, reason: 'No decision backtest: no demand path' } })
    expect(r.body.validation).toMatchObject({ status: 'failed', runId: good, text: 'Strategy backtest: no significant saving vs ratable (p 0.31)', latestAttempt: { runId: lost, asOf: '2026-11-12', reason: 'No decision backtest: no demand path' } })
    expect(r.body.message).toBe(`The latest strategy backtest of Yellow corn (#${lost}, as of 2026-11-12) stored no results: No decision backtest: no demand path — the validation reads #${good} (as of 2026-11-10), the latest with results`)
    // A line whose only runs stored nothing keeps its reason, and no attempt beside it.
    const empty = createStrategyRun({ kind: 'backtest', commodity: 'soymeal', asOf: AS_OF, params: {}, manifest: {}, policyVersion: 1 })
    completeStrategyRun(empty, { summary: { reason: 'No decision backtest: no ZM contract bars' } })
    const sbm = await call<StrategyBacktestResponse>('GET', `${P}/soymeal/backtest`)
    expect(sbm.body).toMatchObject({ run: { id: empty }, results: [], latestAttempt: null, validation: { status: 'untested', text: 'No decision backtest: no ZM contract bars' }, message: 'No decision backtest: no ZM contract bars' })
  })

  it('GET /sugar/value and /sugar/carry agree with the cards: the ICE No. 11 reads come gated with the B1 reason, their readings kept', async () => {
    ensureProcurement()
    // SB: five closes of each month's covering contract 2022-08 … 2026-10 (rising 20 → 22.4 ¢/lb), the near
    // contract at 18 and the far at 19 on 2026-11-11 (value at the bottom, the curve paying above storage).
    const rows = []
    for (let m = '2022-08'; m <= '2026-10'; m = addMonths(m, 1)) {
      const symbol = contractSymbol('SB', tradingCoverMonth('SB', m))
      for (const day of [3, 4, 5, 6, 7]) rows.push({ symbol, date: `${m}-0${day}`, open: null, high: null, low: null, close: 20 + 0.05 * (rows.length / 5), volume: null, openInterest: null, source: 'databento' })
    }
    const pair = carryPair('SB', AS_OF)
    rows.push({ symbol: contractSymbol('SB', pair.near), date: '2026-11-11', open: null, high: null, low: null, close: 18, volume: null, openInterest: null, source: 'databento' })
    rows.push({ symbol: contractSymbol('SB', pair.far), date: '2026-11-11', open: null, high: null, low: null, close: 19, volume: null, openInterest: null, source: 'databento' })
    upsertContractBars(rows)
    upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: CPI_SERIES, date: `${m}-01`, value: 300, source: 'fred' })))
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
    const value = await call<Record<string, unknown>>('GET', `${P}/sugar/value?asOf=${AS_OF}`)
    expect(value.status).toBe(200)
    expect(value.body).toMatchObject({ line: 'sugar', key: 'value', gated: true, score: null, stance: null, gateReason: REGULATED_WORLD_PRICE_REASON, pct: 0 })
    expect((value.body.chip as { value: string }).value).toMatch(new RegExp(`^0th percentile: .* — not scored: ${REGULATED_WORLD_PRICE_REASON}$`))
    const carry = await call<Record<string, unknown>>('GET', `${P}/sugar/carry?asOf=${AS_OF}`)
    expect(carry.body).toMatchObject({ line: 'sugar', key: 'carry', gated: true, score: null, read: null, verdict: null, instrumentHint: null, gateReason: REGULATED_WORLD_PRICE_REASON })
    // Feed wheat is not a regulated line: its route serves the reader as is (no ZW bars here: the reader's own gate).
    const fw = await call<Record<string, unknown>>('GET', `${P}/feed_wheat/value?asOf=${AS_OF}`)
    expect(fw.status).toBe(200)
    expect(fw.body).toMatchObject({ line: 'feed_wheat', key: 'value' })
    expect(fw.body.gateReason).not.toBe(REGULATED_WORLD_PRICE_REASON)
  })

  it('GET /sugar/windows agrees with the cards: a passed SB.out window comes gated with the B1 reason, the windows and the block still served', async () => {
    ensureProcurement()
    // SB.out: one long window 22 Nov → 7 Dec (2024, 2025), its walk-forward passed — at the as-of it starts in 10 days.
    const path = (year: number, at: Record<number, number>) => ({ year, points: Object.entries(at).map(([doy, value]) => ({ doy: Number(doy), value })) })
    const doyDate = (year: number, doy: number) => new Date(Date.UTC(year, 0, doy)).toISOString().slice(0, 10)
    const detail = {
      id: 'SB.out',
      label: 'Sugar No. 11 outright',
      kind: 'outright',
      metal: 'sugar',
      unit: '%',
      originDoy: 1,
      monthTicks: [{ doy: 1, label: 'Jan' }],
      rebase: 'rebasePct',
      envelope: [{ doy: 2, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, mean: 0 }],
      current: path(2026, { 2: 0, 315: 2.5 }),
      perYear: [path(2024, { 2: 0, 326: 10, 341: 21 }), path(2025, { 2: 0, 326: 20, 341: 26 })],
      monthly: { basis: 'pct', years: [], cells: [], summary: [] },
      windows: [
        {
          entryDoy: 326,
          exitDoy: 341,
          entryLabel: '22 Nov',
          exitLabel: '7 Dec',
          side: 'long',
          years: 2,
          winRate: 1,
          avgPnl: 100,
          medianPnl: 100,
          tStat: 3,
          profitFactor: 999,
          avgMae: 0,
          avgMfe: 0,
          active: false,
          perYear: [2024, 2025].map((year) => ({ year, entryDate: doyDate(year, 326), exitDate: doyDate(year, 341), pnl: 1, mae: 0, mfe: 1 })),
        },
      ],
      oos: { status: 'passed', method: 'seasonal-window', reason: 'test: walk-forward passed', trades: 11, winRate: 0.8, avgPnl: 27.95, totalPnl: 307.5, sharpe: 1, tStat: 3, maxDrawdown: -100, pnlUnit: '$', yearly: [], regime: null },
      asOf: '2026-11-11',
      dataThrough: '2026-11-11',
      provenance: { source: 'test', asOf: '2026-11-11' },
    }
    getDb().prepare(`INSERT INTO quant_instruments (id, metal, kind, label, run_id, detail, seasonality) VALUES ('SB.out', 'sugar', 'outright', 'SB.out', 1, ?, ?)`).run(JSON.stringify({ asOf: '2026-11-11' }), JSON.stringify(detail))
    // Not vacuous: the reader itself scores the window +1.
    const raw = readSeasonalSignal('sugar', AS_OF)
    expect(raw).toMatchObject({ gated: false, score: 1 })
    const r = await call<Record<string, unknown>>('GET', `${P}/sugar/windows?asOf=${AS_OF}`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ line: 'sugar', asOf: AS_OF, key: 'seasonal', gated: true, score: null, gateReason: REGULATED_WORLD_PRICE_REASON, counting: [], windows: raw.windows, oos: { status: 'passed' } })
    expect(r.body.block).toEqual(raw.block)
    expect((r.body.chip as { value: string; stance: string })).toMatchObject({ value: `${raw.chip.value} — not scored: ${REGULATED_WORLD_PRICE_REASON}`, stance: 'neutral' })
    // Feed wheat's windows are its reader's own (no ZW.out stored here), never B1-gated.
    const fw = await call<Record<string, unknown>>('GET', `${P}/feed_wheat/windows?asOf=${AS_OF}`)
    expect(fw.status).toBe(200)
    expect(fw.body).toMatchObject({ line: 'feed_wheat', key: 'seasonal', gated: true, gateReason: 'no quant seasonality for ZW.out — run quant.recompute (Data Center → Jobs) or npm run quant:recompute' })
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
