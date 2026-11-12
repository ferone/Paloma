// HTTP tests of the strategy router (createStrategyRouter), mounted here by hand at
// /api/procurement/strategy with the module's own error wrapper and an ensureProcurement middleware (the
// real mount in server/procurement/router.ts is a later unit's): the empty states, the read routes over
// a run stored by runStrategy, POST /run with a stand-in for the procurement.strategy job, and the AI
// window check of a card (Stage 10) in every status, OpenRouter replaced by an injected fetch. One fresh
// in-memory database per test; no network, no Python.
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb, useTestDb } from '../../db/client.js'
import { upsertContractBars, upsertMacro } from '../../db/shared-repo.js'
import { jobStatus, registerJob, type JobContext } from '../../jobs/registry.js'
import { addMonths, monthRange, type ProcCommodityId } from '../../../shared/procurement.js'
import type { ReleaseRow } from '../../../shared/procurement/releases.js'
import type { StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import { WINDOW_CHECK_INELIGIBLE, type WindowCheckResponse } from '../../../shared/procurement/windowCheck.js'
import { NOT_CONFIGURED } from '../../ai/service.js'
import { __setWindowCheckDeps } from '../ai/windowCheck.js'
import { upsertReleases } from '../data/repo.js'
import { tradingCoverMonth } from '../forecast/targets.js'
import { contractSymbol } from '../prices.js'
import { ensureProcurement, upsertBudgets, upsertRequirements } from '../repo.js'
import { wrap } from '../router.js'
import { carryPair } from './carry.js'
import { completeStrategyRun, createStrategyRun, insertRecommendations, insertStrategyBacktests, type RecommendationInput } from './repo.js'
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

describe('GET and POST /recommendations/:id/window-check (the AI window check, Stage 10)', () => {
  const NOW = new Date('2026-11-12T12:00:00Z')
  const RUN_AS_OF = '2026-11-05'
  const SAVED = { key: process.env.OPENROUTER_API_KEY, modules: process.env.MODULES }
  const FORBIDDEN = (async () => {
    throw new Error('no network in this test')
  }) as typeof fetch
  const REPLY = {
    verdict: 'aligned',
    stance: 'layer',
    thesis: 'The card layers 12,000 t into a month covered at 71.76% against an 85% target.',
    supporting: [{ text: 'Cover is 71.76% against an 85% target.', evidence: 'PROPOSED WINDOW · 71.76%' }],
    risks: ['No WASDE balance is stored.'],
    dissent: 'The value chip is MODELED and the forecast tilt is absent, so waiting costs little.',
    watch: ['The next WASDE'],
    confidence: 'low',
  }
  /** OpenRouter as a counter: every call answers `reply` with `cost`. */
  const ai = { calls: 0, reply: '', cost: 0 }
  const fetchImpl = (async () => {
    ai.calls++
    return new Response(JSON.stringify({ choices: [{ message: { content: ai.reply }, finish_reason: 'stop' }], usage: { total_tokens: 7_400, cost: ai.cost } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

  const LAYER: RecommendationInput = {
    commodity: 'corn',
    asOf: RUN_AS_OF,
    deliveryMonth: '2027-03',
    action: 'layer',
    tonnes: 12_000,
    tonnesRange: [8_000, 16_000],
    instrument: 'cfr_basis_fix_futures',
    tranches: { count: 1, cadenceDays: 7, completeBy: '2026-11-12' },
    confidence: 'medium',
    expectedSavingVsRatablePhpPerT: { mean: 420, ciLo: -110, ciHi: 950, n: 150 },
    worstCasePhpPerT: -2_600,
    validation: 'failed',
    evidence: [{ kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (buy below the 30th)', asOf: '2026-11-04', stance: 'supports', modeled: true, source: 'contract_bars ZCZ26' }],
    counterArgument: 'The curve carries $5/t to March.',
    agreementScore: 0.6,
    clips: [],
    coverage: { current: 71.76, target: 85, min: 70, max: 90.91, p10Cap: 90.91 },
    policyVersion: 1,
    text: 'Layer in 12,000 t of Mar 2027 corn as a CFR basis contract.',
    modeled: true,
    provenance: { source: 'proc_strategy_runs (2026-11-05)', asOf: RUN_AS_OF, modeled: true },
    horizon: 5,
    score: 1.5,
    lead: 4,
    requiredTier: 'head_procurement',
  }

  /** One card in its own recommend run of `commodity` (completed unless `running`); returns its id. */
  function card(over: Partial<RecommendationInput> = {}, opts: { commodity?: ProcCommodityId; tag?: 'live' | 'DEMO'; running?: boolean; asOf?: string } = {}): number {
    const commodity = opts.commodity ?? 'corn'
    const asOf = opts.asOf ?? RUN_AS_OF
    const run = createStrategyRun({ kind: 'recommend', commodity, asOf, params: {}, manifest: {}, policyVersion: 1, tag: opts.tag })
    const [rec] = insertRecommendations(run, [{ ...LAYER, asOf, ...over, commodity }])
    if (!opts.running) completeStrategyRun(run, { summary: {} })
    return rec.id
  }
  const path = (id: number | string): string => `${P}/recommendations/${id}/window-check`
  const rows = () => getDb().prepare('SELECT status, cost_usd AS cost FROM proc_window_checks ORDER BY id').all()
  const checkId = (b: WindowCheckResponse): number => (b as { check: { id: number } }).check.id

  /** WASDE-676 and -677 (10 November: after the run's as-of) of the corn tables. */
  function insertWasde(): void {
    const row = (attribute: string, region: string, vintage: string, pub: string, values: [number, number], unit: string): ReleaseRow[] =>
      (['2025/26', '2026/27'] as const).map((marketYear, i) => ({ source: 'wasde', report: 'WASDE', seriesKey: `WASDE:Corn:${region}:${attribute}`, effectiveDate: i === 0 ? '2025-09-01' : '2026-09-01', pubTimestamp: pub, vintage, value: values[i], unit, meta: { marketYear, projEstFlag: i === 0 ? 'Est.' : 'Proj.' } }))
    for (const [vintage, pub] of [
      ['676', '2026-10-09T17:00:00Z'],
      ['677', '2026-11-10T17:00:00Z'],
    ] as const) {
      upsertReleases([...row('Production', 'United States', vintage, pub, [16964, 15_893], 'Million Bushels'), ...row('Ending Stocks', 'United States', vintage, pub, [2095, 1_758], 'Million Bushels'), ...row('StocksToUse', 'United States', vintage, pub, [0.1273, 0.1082], 'ratio')])
    }
  }

  beforeEach(() => {
    ensureProcurement()
    process.env.OPENROUTER_API_KEY = 'test-key'
    delete process.env.MODULES
    Object.assign(ai, { calls: 0, reply: JSON.stringify(REPLY), cost: 0.034 })
    __setWindowCheckDeps({ fetchImpl, now: () => NOW })
  })

  afterAll(() => {
    __setWindowCheckDeps({ fetchImpl: FORBIDDEN })
    if (SAVED.key === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = SAVED.key
    if (SAVED.modules === undefined) delete process.env.MODULES
    else process.env.MODULES = SAVED.modules
  })

  it('without an OpenRouter key both answer not configured (200) and nothing is called', async () => {
    const id = card()
    delete process.env.OPENROUTER_API_KEY
    expect(await call('GET', path(id))).toEqual({ status: 200, body: NOT_CONFIGURED })
    expect(await call('POST', path(id), {})).toEqual({ status: 200, body: NOT_CONFIGURED })
    expect(ai.calls).toBe(0)
    expect(rows()).toEqual([])
  })

  it('an unknown card is a 404; a malformed id or body a 400; nothing is called', async () => {
    expect(await call('GET', path(999_999))).toEqual({ status: 404, body: { error: 'not_found', message: 'recommendation 999999 not found' } })
    expect((await call('POST', path(999_999), {})).status).toBe(404)
    const id = card()
    for (const bad of ['abc', '0', '1.5']) expect((await call('GET', path(bad))).status, bad).toBe(400)
    expect((await call('POST', path(id), { force: 'yes' })).status).toBe(400)
    expect((await call('POST', path(id), { bogus: 1 })).status).toBe(400)
    expect(ai.calls).toBe(0)
  })

  it('ineligible (200) with the reason, for each reason, on the GET and the POST, without a call', async () => {
    const replaced = card()
    card() // the newer corn run
    const running = card({}, { running: true })
    const demo = card({}, { commodity: 'soymeal', tag: 'DEMO' })
    const restrict = card({ action: 'restrict' }, { commodity: 'milling_wheat' })
    const sugar = card({}, { commodity: 'sugar' })
    const past = card({ deliveryMonth: '2026-10', lead: 0 }, { commodity: 'feed_wheat', asOf: '2026-10-05' })
    const cases: [number, string][] = [
      [replaced, WINDOW_CHECK_INELIGIBLE.replaced],
      [running, WINDOW_CHECK_INELIGIBLE.notSucceeded],
      [demo, WINDOW_CHECK_INELIGIBLE.bookChanged],
      [restrict, WINDOW_CHECK_INELIGIBLE.action],
      [sugar, WINDOW_CHECK_INELIGIBLE.regulated],
      [past, WINDOW_CHECK_INELIGIBLE.past],
    ]
    for (const [id, start] of cases) {
      for (const method of ['GET', 'POST'] as const) {
        const r = await call<{ status: string; reason: string }>(method, path(id), method === 'POST' ? {} : undefined)
        expect(r.status, `${method} ${start}`).toBe(200)
        expect(r.body.status, start).toBe('ineligible')
        expect(r.body.reason.startsWith(start), `${r.body.reason} starts with ${start}`).toBe(true)
      }
    }
    expect((await call('GET', path(sugar))).body).toEqual({ status: 'ineligible', reason: "the SRA regime sets this line's cover, not the market" })
    expect((await call<{ reason: string }>('GET', path(past))).body.reason).toBe('its delivery month has passed (2026-10; today is 2026-11-12)')
    expect(ai.calls).toBe(0)
    expect(rows()).toEqual([])
  })

  it('fresh: the GET offers the click, the POST checks once (fresh, not cached), then the GET and a second POST serve it cached without a call', async () => {
    const id = card()
    const before = await call<WindowCheckResponse>('GET', path(id))
    expect(before).toEqual({ status: 200, body: { status: 'stale', check: null, estimateUsd: null, model: expect.stringMatching(/\//) } })
    const post = await call<WindowCheckResponse>('POST', path(id), {})
    expect(post.status).toBe(200)
    expect(post.body).toMatchObject({ status: 'fresh', cached: false, capUsd: 10, check: { recommendationId: id, windowId: '2027-03:layer', status: 'succeeded', verdict: 'aligned', stance: 'layer', agrees: true, confidence: 'low', costUsd: 0.034, serverAsOf: RUN_AS_OF } })
    expect(ai.calls).toBe(1)
    const got = await call<WindowCheckResponse>('GET', path(id))
    expect(got.body).toMatchObject({ status: 'fresh', cached: true, capUsd: 10 })
    expect(checkId(got.body)).toBe(checkId(post.body))
    const again = await call<WindowCheckResponse>('POST', path(id), {})
    expect(again.body).toMatchObject({ status: 'fresh', cached: true })
    expect(checkId(again.body)).toBe(checkId(post.body))
    expect(ai.calls).toBe(1)
    expect(rows()).toEqual([{ status: 'succeeded', cost: 0.034 }])
  })

  it('force makes a new row with a new call', async () => {
    const id = card()
    const first = await call<WindowCheckResponse>('POST', path(id), {})
    const forced = await call<WindowCheckResponse>('POST', path(id), { force: true })
    expect(forced.body).toMatchObject({ status: 'fresh', cached: false })
    expect(checkId(forced.body)).not.toBe(checkId(first.body))
    expect(ai.calls).toBe(2)
    expect(rows()).toEqual([
      { status: 'succeeded', cost: 0.034 },
      { status: 'succeeded', cost: 0.034 },
    ])
  })

  it('stale with the latest: once a WASDE published after the run moves the data date, the GET serves the last check with the model a click would use', async () => {
    const id = card()
    const first = await call<WindowCheckResponse>('POST', path(id), {})
    insertWasde()
    const stale = await call<WindowCheckResponse>('GET', path(id))
    expect(stale.status).toBe(200)
    expect(stale.body).toMatchObject({ status: 'stale', estimateUsd: null, model: expect.stringMatching(/\//), check: { id: checkId(first.body), serverAsOf: RUN_AS_OF, verdict: 'aligned' } })
    const next = await call<WindowCheckResponse>('POST', path(id), {})
    expect(next.body).toMatchObject({ status: 'fresh', cached: false, check: { serverAsOf: '2026-11-10' } })
    expect(ai.calls).toBe(2)
  })

  it('capped: 402 with the message and no call, nothing stored; the GET keeps answering', async () => {
    const id = card()
    getDb().prepare("INSERT INTO ai_chat_messages (session_id, role, content, cost_usd) VALUES ('s', 'assistant', 'x', 10)").run()
    const r = await call<WindowCheckResponse>('POST', path(id), {})
    expect(r.status).toBe(402)
    expect(r.body).toEqual({ status: 'capped', message: 'The AI budget is used up ($10.00 of $10.00). It resets on the 1st (UTC), or raise the cap in Settings → Assistant.', monthSpendUsd: 10, capUsd: 10 })
    expect(ai.calls).toBe(0)
    expect(rows()).toEqual([])
    expect((await call<WindowCheckResponse>('GET', path(id))).body).toMatchObject({ status: 'stale', check: null })
  })

  it('failed: an invalid reply is stored and billed (200 failed) and counted in the month’s spend; the GET still offers the click', async () => {
    const id = card()
    ai.reply = JSON.stringify({ ...REPLY, confidence: 'medium' })
    ai.cost = 0.031
    const r = await call<WindowCheckResponse>('POST', path(id), {})
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ status: 'failed', check: { recommendationId: id, status: 'failed', verdict: null, costUsd: 0.031, error: 'The reply\'s confidence "medium" is not one of high, moderate, low.' } })
    expect(rows()).toEqual([{ status: 'failed', cost: 0.031 }])
    expect((await call<WindowCheckResponse>('GET', path(id))).body).toMatchObject({ status: 'stale', check: null })
    // The next click calls again (a failed row is never fresh), and the spend counts both attempts.
    ai.reply = JSON.stringify(REPLY)
    ai.cost = 0.034
    const ok = await call<WindowCheckResponse>('POST', path(id), {})
    expect(ok.body).toMatchObject({ status: 'fresh', cached: false })
    expect((ok.body as { monthSpendUsd: number }).monthSpendUsd).toBeCloseTo(0.065)
    expect(ai.calls).toBe(2)
  })
})
