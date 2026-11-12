import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { getDb, useTestDb } from '../db/client.js'
import { getSetting, readArtifact, upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { JobBusyError, jobStatus, listJobs, runJob, type JobContext } from '../jobs/registry.js'
import { setEnabledModules } from '../lib/modules.js'
import { ARTIFACTS, type ProcurementStrategyLite } from '../../shared/artifacts.js'
import { PROC_COMMODITY_IDS, addMonths, monthRange, type BudgetRow, type Hedge, type ProcCommodityId, type RequirementLine } from '../../shared/procurement.js'
import { DATA_SOURCE_IDS } from '../../shared/procurement/dataApi.js'
import { DRIVER_JOB } from '../../shared/procurement/drivers.js'
import type { ForecastParams, InputManifest } from '../../shared/procurement/forecast.js'
import type { StrategyBacktestResult } from '../../shared/procurement/strategy.js'
import { UsageError, backtestOptions, backtestRows, forecastOptions, isCliEntry, main, parseArgs, parseCommand, strategyOptions, strategyRows } from './cli.js'
import { readLastRun } from './data/refresh.js'
import { completeRun, createRun, getRun, listRuns, readLive, readLiveScores } from './forecast/repo.js'
import { DEFAULT_BUDGET_SEC, DEFAULT_FORECAST_LINES, __setForecastDepsForTests, backtestTimeoutMs, lastOriginKey, uncalibratedMessage, type ForecastDeps } from './forecast/service.js'
import {
  BACKTEST_ASOF_FORECAST,
  BACKTEST_BUDGET_STRATEGY,
  BACKTEST_DESCRIPTION,
  BACKTEST_KINDS,
  BACKTEST_VARIANTS,
  DATA_REFRESH_DESCRIPTION,
  FORECAST_DESCRIPTION,
  FORECAST_FOLDER_JOBS,
  JOB_BACKTEST,
  JOB_DATA_REFRESH,
  JOB_FORECAST,
  JOB_MARK,
  JOB_SCORE,
  JOB_STRATEGY,
  MARK_DESCRIPTION,
  MAX_BACKTEST_BUDGET_SEC,
  ORPHANED_RUN_HOURS,
  PROCUREMENT_JOBS,
  RISK_HORIZON_MONTHS,
  SCORE_DESCRIPTION,
  SKIPPED_MODULE_OFF,
  STRATEGY_DESCRIPTION,
  assertForecastJobsIdle,
  backtestJobParamsSchema,
  dataRefreshParamsSchema,
  forecastJobParamsSchema,
  failInterruptedForecastRuns,
  failInterruptedStrategyRuns,
  registerProcurementJobs,
  runBacktestJob,
  runDataRefresh,
  runForecastJob,
  runMark,
  runScoreJob,
  runStrategyDailyJob,
  strategyBacktestLineText,
  strategyLineText,
  type GroupTotals,
} from './jobs.js'
import { contractSymbol } from './prices.js'
import { currentPolicy, demoCounts, ensureProcurement, latestGroupMark, listGroupMarks, listMarks, openAlerts, upsertBudgets, upsertHedge, upsertRequirements } from './repo.js'
import type { StrategyBacktestLineResult, StrategyBacktestRunResult } from './strategy/backtest/engine.js'
import { VALIDATION_CHIP_LABEL, backtestAttemptText } from './strategy/recommend.js'
import { completeStrategyRun, createStrategyRun, getStrategyRun, insertStrategyBacktests, latestRecommendations, latestStrategyBacktests, listStrategyRuns, readRecommendations, type StrategyRun } from './strategy/repo.js'
import { StrategyAsOfError, type StrategyLineResult } from './strategy/service.js'

// The decision backtest behind a stand-in that calls the real engine unless a test holds it (gate),
// answers for it (fake) or makes it throw; every call is recorded. jobs.ts and cli.ts both reach it.
const engine = vi.hoisted(() => ({
  calls: [] as unknown[],
  gate: null as Promise<void> | null,
  fake: null as unknown,
  throwWith: null as string | null,
}))
vi.mock('./strategy/backtest/engine.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./strategy/backtest/engine.js')>()
  return {
    ...real,
    runStrategyBacktest: async (...args: Parameters<typeof real.runStrategyBacktest>) => {
      engine.calls.push(args[1] ?? {})
      if (engine.gate) await engine.gate
      if (engine.throwWith != null) throw new Error(engine.throwWith)
      if (engine.fake != null) return engine.fake as Awaited<ReturnType<typeof real.runStrategyBacktest>>
      return real.runStrategyBacktest(...args)
    },
  }
})

// The strategy repository with completeStrategyRun refusing one line's run when a test asks (a line that
// fails), and runningStrategyRuns throwing when a test asks (a stored run the boot sweep cannot read).
const failing = vi.hoisted(() => ({ complete: null as string | null, running: null as string | null }))
vi.mock('./strategy/repo.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./strategy/repo.js')>()
  return {
    ...mod,
    completeStrategyRun: (runId: number, input: Parameters<typeof mod.completeStrategyRun>[1]) => {
      if (failing.complete != null && mod.getStrategyRun(runId)?.commodity === failing.complete) throw new Error(`test: completeStrategyRun refused for ${failing.complete}`)
      return mod.completeStrategyRun(runId, input)
    },
    runningStrategyRuns: () => {
      if (failing.running != null) throw new Error(failing.running)
      return mod.runningStrategyRuns()
    },
  }
})

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143
const MONTHS = monthRange('2026-11', RISK_HORIZON_MONTHS + 1)
const SUMMARY = /^marked 8 lines · group CFaR95 (₱[\d.,]+( [BM])?|— \(.+\)) · scored \d+ decisions · \d+ alerts open$/
/** The as-of of the strategy tests (the Stage 9 demo day; never after the real clock). */
const STRATEGY_AS_OF = '2026-11-12'

const ctx: JobContext = { progress() {}, log() {}, runId: null }

const req = (month: string, tag: RequirementLine['tag'] = 'live'): RequirementLine => ({ id: `M-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'modeled', p10: 85_000, p50: 90_000, p90: 99_000, derivation: null, modelId: null, asOf: SNAP, tag })

const budget = (month: string): BudgetRow => ({ id: `B-v1-corn-${month}`, fiscalYear: Number(month.slice(0, 4)), version: 1, commodity: 'corn', month, budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-01T00:00:00Z', setBy: 'cfo', tag: 'live' })

/** Plan requirements of a line for 25 months from 2026-11 (P50 100 kt): what the strategy run sizes twelve recommendations against. */
const planRequirements = (line: ProcCommodityId): RequirementLine[] =>
  monthRange('2026-11', 25).map((month) => ({ id: `R-${line}-${month}`, entityId: 'bmeg', commodity: line, month, scenario: 'base', source: 'plan', p10: 94_000, p50: 100_000, p90: 106_000, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' }))

const hedge: Hedge = {
  id: 'H-ZC',
  entityId: null,
  commodity: 'corn',
  instrument: 'futures',
  root: 'ZC',
  contractMonth: '2027-03',
  side: 'buy',
  lots: 50,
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
}

/** The corn book the mark prices: modeled B-MEG requirements over the horizon, a budget for every month, a ZC hedge; ZCH27 settle, ZC=F front, PHP=X and the freight proxy. */
function seedBook(o: { fx?: boolean; budgets?: boolean } = {}): void {
  upsertRequirements(MONTHS.map((m) => req(m)))
  if (o.budgets !== false) upsertBudgets(MONTHS.map(budget))
  upsertHedge(hedge)
  upsertContractBars([{ symbol: 'ZCH27', date: SNAP, open: null, high: null, low: null, close: 441.5, volume: null, openInterest: null, source: 'yahoo' }])
  upsertDailyBars([{ symbol: 'ZC=F', date: SNAP, close: 441.5, source: 'yahoo' }])
  if (o.fx !== false) upsertDailyBars([{ symbol: 'PHP=X', date: SNAP, close: PHP, source: 'yahoo' }])
  upsertMacro([{ seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' }])
}

/** No test of this file may reach the network: the data job's adapters fall back to the global fetch. */
const noNetwork = (async (input: string | URL | Request) => {
  throw new Error(`jobs.test: no network (${String(input)})`)
}) as unknown as typeof fetch

/** The refusal as [code, path, unknown keys] per zod issue; anything but a ZodError fails the comparison. */
const zodIssuesOf = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof ZodError ? e.issues.map((i) => [i.code, i.path.join('.'), ...('keys' in i ? [i.keys] : [])]) : `not a ZodError: ${String(e)}`),
  )

/** cli.ts main() with console.log / .error / .table captured: the exit code, what it printed (the forecast describe's own: its deps are stubbed there). */
async function runCli(argv: string[]): Promise<{ code: number; out: string[]; err: string[]; tables: unknown[] }> {
  const out: string[] = []
  const err: string[] = []
  const tables: unknown[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    out.push(a.map(String).join(' '))
  })
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    err.push(a.map(String).join(' '))
  })
  const table = vi.spyOn(console, 'table').mockImplementation((rows: unknown) => {
    tables.push(rows)
  })
  try {
    return { code: await main(argv), out, err, tables }
  } finally {
    log.mockRestore()
    error.mockRestore()
    table.mockRestore()
  }
}

/** The newest job_runs row of a job, its logs parsed from the detail. */
const lastJobRun = (name: string): { id: number; state: string; message: string; logs: string[] } => {
  const row = getDb().prepare(`SELECT id, state, message, detail FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(name) as { id: number; state: string; message: string; detail: string | null }
  const logs = row.detail ? ((JSON.parse(row.detail) as { logs?: string[] }).logs ?? []) : []
  return { id: row.id, state: row.state, message: row.message, logs: logs.map((l) => l.replace(/^\S+ /, '')) }
}
/** The strategy run and the decision backtest each take a few hundred ms on the in-memory database. */
const STRATEGY_WAIT = { timeout: 30_000, interval: 20 }
const jobSettled = (name: string) => vi.waitFor(() => expect(jobStatus(name)?.state).not.toBe('running'), STRATEGY_WAIT)

/** A decision backtest result the engine stand-in answers with: each line with the status given, a run id unless 'empty'. */
function fakeBacktest(asOf: string, lines: { line: ProcCommodityId; status: StrategyBacktestLineResult['status'] }[]): StrategyBacktestRunResult {
  return {
    asOf,
    lines: lines.map(({ line, status }, i) => ({ line, status, runId: status === 'empty' ? null : 900 + i, message: `${line} ${status}`, durationMs: 1, ladderModel: null })),
    summary: `strategy backtest as of ${asOf}: ${lines.map((l) => `${l.line} ${l.status}`).join(', ')}`,
  }
}

beforeEach(() => {
  useTestDb()
  ensureProcurement()
  delete process.env.MODULES
  vi.stubGlobal('fetch', noNetwork)
})

afterEach(() => {
  delete process.env.MODULES
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  engine.calls.length = 0
  engine.gate = null
  engine.fake = null
  engine.throwWith = null
  failing.complete = null
  failing.running = null
})

describe('registerProcurementJobs', () => {
  it('registers the data refresh, the mark, the three forecast jobs and the strategy run once each, with their descriptions; the six job names are documented', () => {
    registerProcurementJobs()
    registerProcurementJobs()
    const jobs = listJobs().filter((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j.name))
    expect(jobs.map((j) => j.name)).toEqual([JOB_DATA_REFRESH, JOB_MARK, JOB_FORECAST, JOB_SCORE, JOB_STRATEGY, JOB_BACKTEST])
    expect(jobs.map((j) => j.name)).toEqual([...PROCUREMENT_JOBS]) // every documented name is registered, in the contract's order
    expect(jobs.find((j) => j.name === JOB_MARK)?.description).toBe(MARK_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_DATA_REFRESH)?.description).toBe(DATA_REFRESH_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_FORECAST)?.description).toBe(FORECAST_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_SCORE)?.description).toBe(SCORE_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_BACKTEST)?.description).toBe(BACKTEST_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_STRATEGY)?.description).toBe(STRATEGY_DESCRIPTION)
    expect(JOB_STRATEGY).toBe('procurement.strategy')
    expect(BACKTEST_DESCRIPTION).toMatch(/^Rolling-origin forecast backtests of every lite method against the futures benchmark, about 2 min per line \(params line, budgetSec\); params kind strategy /)
    expect(BACKTEST_KINDS).toEqual(['forecast', 'strategy', 'both'])
    expect(PROCUREMENT_JOBS).toEqual(['procurement.data.refresh', 'procurement.mark', 'procurement.forecast', 'procurement.score', 'procurement.strategy', 'procurement.backtest'])
    expect([JOB_FORECAST, JOB_SCORE, JOB_BACKTEST].every((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j))).toBe(true)
    expect(FORECAST_FOLDER_JOBS).toEqual([JOB_FORECAST, JOB_SCORE, JOB_BACKTEST]) // the strategy run writes no hand-off folder; the decision backtest is inside through procurement.backtest
    // One literal for the job: the Drivers tab names it (DRIVER_JOB) and the Data Center's freshness matches LIKE 'procurement.data.%'.
    expect(JOB_DATA_REFRESH).toBe('procurement.data.refresh')
    expect(JOB_DATA_REFRESH).toBe(DRIVER_JOB)
    expect(PROCUREMENT_JOBS[0]).toBe(JOB_DATA_REFRESH)
  })

  it('procurement.backtest declares its three kinds as variants, forecast first, each a valid params body; no other procurement job declares any', () => {
    registerProcurementJobs()
    const jobs = listJobs().filter((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j.name))
    expect(jobs.find((j) => j.name === JOB_BACKTEST)?.variants).toEqual([
      { id: 'forecast', label: 'Price forecasts', params: { kind: 'forecast' } },
      { id: 'strategy', label: 'Decision backtest', params: { kind: 'strategy' } },
      { id: 'both', label: 'Both (forecasts first)', params: { kind: 'both' } },
    ])
    expect(jobs.find((j) => j.name === JOB_BACKTEST)?.variants).toEqual([...BACKTEST_VARIANTS])
    expect(BACKTEST_VARIANTS.map((v) => v.params.kind)).toEqual([...BACKTEST_KINDS]) // the default kind first
    for (const v of BACKTEST_VARIANTS) expect(backtestJobParamsSchema.parse(v.params), v.id).toEqual(v.params)
    expect(jobs.filter((j) => j.variants !== undefined).map((j) => j.name)).toEqual([JOB_BACKTEST])
    // procurement.forecast takes params.uncalibrated (a boolean), beside line and force.
    expect(forecastJobParamsSchema.parse({ line: 'corn', force: true, uncalibrated: true })).toEqual({ line: 'corn', force: true, uncalibrated: true })
    expect(forecastJobParamsSchema.safeParse({ uncalibrated: 'yes' }).error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_type', 'uncalibrated']])
    expect(FORECAST_DESCRIPTION).toMatch(/a line without a calibrated backtest is not forecast unless params uncalibrated \(params line, force, uncalibrated\)$/)
  })

  it('skips itself when the module is off (direct call and through the registry, recorded as succeeded) and runs again once it is back on', async () => {
    setEnabledModules(['fund'])
    expect(await runMark(ctx, { asOf: AS_OF })).toBe(SKIPPED_MODULE_OFF)
    expect(listMarks()).toEqual([])
    registerProcurementJobs()
    expect(runJob(JOB_MARK, { asOf: AS_OF }).state).toBe('running')
    await vi.waitFor(() => expect(jobStatus(JOB_MARK)?.state).toBe('succeeded'))
    expect(jobStatus(JOB_MARK)?.message).toBe(SKIPPED_MODULE_OFF)
    expect(getDb().prepare(`SELECT state, message FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(JOB_MARK)).toEqual({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    expect(listMarks()).toEqual([])

    setEnabledModules(['fund', 'procurement'])
    const summary = await runMark(ctx, { asOf: AS_OF })
    expect(summary).toMatch(SUMMARY)
    expect(listMarks().map((m) => m.commodity).sort()).toEqual([...PROC_COMMODITY_IDS].sort())
  })

  it('a bad params body through the registry fails the run (closed job_runs row) instead of wedging the job as running', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs every failed run
    try {
      registerProcurementJobs()
      expect(runJob(JOB_MARK, { asOf: 'tomorrow' }).state).toBe('running')
      await vi.waitFor(() => expect(jobStatus(JOB_MARK)?.state).toBe('failed'))
      expect(jobStatus(JOB_MARK)?.message).toMatch(/asOf/)
      const run = getDb().prepare(`SELECT state, finished_at AS finishedAt FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(JOB_MARK) as { state: string; finishedAt: string | null }
      expect(run.state).toBe('failed')
      expect(run.finishedAt).not.toBeNull()
      expect(listMarks()).toEqual([])
      expect(runJob(JOB_MARK, { asOf: AS_OF }).state).toBe('running') // not JobBusyError
      await vi.waitFor(() => expect(jobStatus(JOB_MARK)?.state).toBe('succeeded'))
      expect(jobStatus(JOB_MARK)?.message).toMatch(SUMMARY)
      expect(listMarks()).toHaveLength(8)
      const { id } = getDb().prepare(`SELECT id FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(JOB_MARK) as { id: number }
      expect(listMarks().every((m) => m.jobRunId === id)).toBe(true) // a registry run stamps its job_runs id on the marks
    } finally {
      quiet.mockRestore()
    }
  })

  it('at boot a forecast run the registry started is failed; a command-line run is left to its own process until it is older than any pipeline timeout', () => {
    const open = (jobRunId: number | null, startedAt: string): number =>
      createRun({ kind: 'backtest', commodity: 'corn', target: 'price_usd', params: { lite: true } as unknown as ForecastParams, manifest: {} as InputManifest, env: { interpreter: 'x', mode: 'lite', versions: {} }, jobRunId, startedAt })
    const now = Date.parse('2026-11-11T12:00:00Z')
    const byJob = open(7, '2026-11-11T11:00:00Z')
    const cliFresh = open(null, '2026-11-11T09:00:00Z')
    const cliJustUnder = open(null, '2026-11-08T11:00:01Z') // 72 h 59 min 59 s before now
    const cliOld = open(null, '2026-11-08T10:59:59Z') // 73 h 0 min 1 s before now
    const done = open(9, '2026-11-11T08:00:00Z')
    completeRun(done, { dataThrough: null, summary: null, finishedAt: '2026-11-11T08:30:00Z' })

    expect(ORPHANED_RUN_HOURS).toBe(73)
    expect(ORPHANED_RUN_HOURS * 3_600_000).toBeGreaterThan(backtestTimeoutMs(MAX_BACKTEST_BUDGET_SEC)) // 48 h 10 min at the budget cap
    expect(failInterruptedForecastRuns(now)).toBe(2)
    expect(getRun(byJob)).toMatchObject({ status: 'failed', finishedAt: '2026-11-11T12:00:00Z', error: 'Interrupted: the server restarted while its job ran (no job survives a restart)' })
    expect(getRun(cliOld)).toMatchObject({ status: 'failed', error: 'Interrupted: a command-line run still running 73 h after it started (the process running it stopped)' })
    expect([getRun(cliFresh)?.status, getRun(cliJustUnder)?.status, getRun(done)?.status]).toEqual(['running', 'running', 'succeeded'])
    expect(failInterruptedForecastRuns(now)).toBe(0)
  })

  it('at boot a strategy run the registry started is failed — recommend, backtest and group-level LP runs alike; a command-line run is left alone until it is older than ORPHANED_RUN_HOURS', () => {
    const policyVersion = currentPolicy().version
    const open = (jobRunId: number | null, startedAt: string, kind: StrategyRun['kind'] = 'recommend', commodity: ProcCommodityId | null = 'corn'): number =>
      createStrategyRun({ kind, commodity, asOf: '2026-11-11', params: {}, manifest: {}, policyVersion, jobRunId, startedAt })
    const now = Date.parse('2026-11-11T12:00:00Z')
    const byJob = open(7, '2026-11-11T11:00:00Z')
    const backtestByJob = open(8, '2026-11-11T11:30:00Z', 'backtest', 'soymeal')
    const lpByJob = open(9, '2026-11-11T11:45:00Z', 'lp', null)
    const cliFresh = open(null, '2026-11-11T09:00:00Z')
    const cliJustUnder = open(null, '2026-11-08T11:00:01Z') // 72 h 59 min 59 s before now
    const cliOld = open(null, '2026-11-08T10:59:59Z', 'backtest', 'feed_wheat') // 73 h 0 min 1 s before now
    const done = open(10, '2026-11-11T08:00:00Z')
    completeStrategyRun(done, { summary: null, finishedAt: '2026-11-11T08:30:00Z' })

    expect(failInterruptedStrategyRuns(now)).toBe(4)
    for (const id of [byJob, backtestByJob, lpByJob]) {
      expect(getStrategyRun(id)).toMatchObject({ status: 'failed', finishedAt: '2026-11-11T12:00:00Z', error: 'Interrupted: the server restarted while its job ran (no job survives a restart)' })
    }
    expect(getStrategyRun(byJob)?.durationMs).toBe(3_600_000) // its duration runs to the sweep
    expect(getStrategyRun(cliOld)).toMatchObject({ status: 'failed', finishedAt: '2026-11-11T12:00:00Z', error: 'Interrupted: a command-line run still running 73 h after it started (the process running it stopped)' })
    expect([getStrategyRun(cliFresh)?.status, getStrategyRun(cliJustUnder)?.status, getStrategyRun(done)?.status]).toEqual(['running', 'running', 'succeeded'])
    expect(failInterruptedStrategyRuns(now)).toBe(0)
    expect(listRuns()).toEqual([]) // the forecast runs are the other sweep's
  })
})

describe('procurement.strategy', () => {
  afterEach(async () => {
    // Never leave a strategy job running into the next test (the registry is process-wide).
    await vi.waitFor(() => expect([JOB_STRATEGY, JOB_BACKTEST].filter((j) => jobStatus(j)?.state === 'running')).toEqual([]), STRATEGY_WAIT)
  })

  it('skips itself when the module is off, directly and through the registry, as procurement.backtest of kind strategy does; nothing is read or written', async () => {
    setEnabledModules(['fund'])
    upsertRequirements(planRequirements('corn'))
    expect(await runStrategyDailyJob(ctx)).toBe(SKIPPED_MODULE_OFF)
    expect(await runStrategyDailyJob(ctx, { asOf: '2099-01-01' })).toBe(SKIPPED_MODULE_OFF) // the skip comes before the params, as for every job of the module
    expect(await runBacktestJob(ctx, { kind: 'strategy' })).toBe(SKIPPED_MODULE_OFF)
    registerProcurementJobs()
    expect(runJob(JOB_STRATEGY).state).toBe('running')
    await jobSettled(JOB_STRATEGY)
    expect(lastJobRun(JOB_STRATEGY)).toMatchObject({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    expect(runJob(JOB_BACKTEST, { kind: 'strategy' }).state).toBe('running')
    await jobSettled(JOB_BACKTEST)
    expect(lastJobRun(JOB_BACKTEST)).toMatchObject({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    expect(engine.calls).toEqual([])
    expect(listStrategyRuns()).toEqual([])
    expect(readArtifact(ARTIFACTS.procurementStrategy)).toBeNull()
  })

  it('through the registry: twelve recommendations for a line with requirements, its run stamped with the job_runs id, one log line per line, the artifact; without params every line runs', async () => {
    upsertRequirements(planRequirements('corn'))
    registerProcurementJobs()
    expect(runJob(JOB_STRATEGY, { asOf: STRATEGY_AS_OF, line: 'corn', paths: 200 }).state).toBe('running')
    await jobSettled(JOB_STRATEGY)
    const one = lastJobRun(JOB_STRATEGY)
    expect(one).toMatchObject({ state: 'succeeded', message: `strategy as of ${STRATEGY_AS_OF}: 1 of 1 line (12 recommendations) · value triggers: none` })
    const corn = latestRecommendations('corn')!
    expect(corn.run).toMatchObject({ kind: 'recommend', asOf: STRATEGY_AS_OF, status: 'succeeded', jobRunId: one.id })
    expect(corn.recommendations.map((r) => r.deliveryMonth)).toEqual(monthRange('2026-11', 12))
    expect(one.logs).toHaveLength(1)
    expect(one.logs[0]).toMatch(new RegExp(`^corn: run #${corn.run.id} — 12 recommendations, \\d+ with tonnes \\([\\d,]+ t\\)$`))
    expect(readArtifact<ProcurementStrategyLite>(ARTIFACTS.procurementStrategy)?.data).toMatchObject({ asOf: STRATEGY_AS_OF, byAsset: { corn: { line: 'corn' } } })

    expect(runJob(JOB_STRATEGY, { asOf: STRATEGY_AS_OF, paths: 200 }).state).toBe('running')
    await jobSettled(JOB_STRATEGY)
    const every = lastJobRun(JOB_STRATEGY)
    expect(every).toMatchObject({ state: 'succeeded', message: `strategy as of ${STRATEGY_AS_OF}: 8 of 8 lines (12 recommendations) · value triggers: none` })
    expect(every.logs.map((l) => l.slice(0, l.indexOf(':')))).toEqual([...PROC_COMMODITY_IDS])
    expect(every.logs.find((l) => l.startsWith('malt:'))).toMatch(/^malt: run #\d+ — 0 recommendations, 0 with tonnes \(0 t\), 12 month\(s\) skipped \(/)
    const runs = listStrategyRuns({ kind: 'recommend' })
    expect(runs).toHaveLength(9)
    expect(runs.filter((r) => r.jobRunId === every.id)).toHaveLength(8)
    expect(latestRecommendations('corn')!.run.id).not.toBe(corn.run.id) // a second run the same day becomes the line's latest
  })

  it('bad params fail before anything runs, and a future as-of is refused before anything is read or written, directly and through the registry', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs every failed run
    try {
      upsertRequirements(planRequirements('corn'))
      expect(await zodIssuesOf(runStrategyDailyJob(ctx, { lines: ['corn'] }))).toEqual([['unrecognized_keys', '', ['lines']]])
      expect(await zodIssuesOf(runStrategyDailyJob(ctx, { line: 'barley' }))).toEqual([['invalid_value', 'line']])
      expect(await zodIssuesOf(runStrategyDailyJob(ctx, { asOf: '2026-02-30' }))).toEqual([['custom', 'asOf']])
      expect(await zodIssuesOf(runStrategyDailyJob(ctx, { paths: 1 }))).toEqual([['too_small', 'paths']])
      await expect(runStrategyDailyJob(ctx, { asOf: '2099-01-01', line: 'corn' })).rejects.toThrow(StrategyAsOfError)
      registerProcurementJobs()
      expect(runJob(JOB_STRATEGY, { asOf: '2099-01-01' }).state).toBe('running')
      await jobSettled(JOB_STRATEGY)
      const job = lastJobRun(JOB_STRATEGY)
      expect(job.state).toBe('failed')
      expect(job.message).toMatch(/^as-of 2099-01-01 is in the future \(today is \d{4}-\d{2}-\d{2}\): a run dated in the future would stay the latest and make every later run stale for the seam$/)
      expect(listStrategyRuns()).toEqual([])
      expect(readArtifact(ARTIFACTS.procurementStrategy)).toBeNull()
    } finally {
      quiet.mockRestore()
    }
  })

  it('a line that fails does not stop the others; the run fails only when every line failed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      upsertRequirements(planRequirements('corn'))
      registerProcurementJobs()
      failing.complete = 'corn'
      runJob(JOB_STRATEGY, { asOf: STRATEGY_AS_OF, line: 'corn', paths: 200 })
      await jobSettled(JOB_STRATEGY)
      const only = lastJobRun(JOB_STRATEGY)
      expect(only.state).toBe('failed')
      expect(only.message).toBe(`strategy as of ${STRATEGY_AS_OF}: 0 of 1 line (0 recommendations) · failed: corn (test: completeStrategyRun refused for corn) · value triggers: none`)
      expect(only.logs).toEqual(['corn: failed — test: completeStrategyRun refused for corn']) // runStrategy's own line; the job adds none for a failed line

      runJob(JOB_STRATEGY, { asOf: STRATEGY_AS_OF, paths: 200 })
      await jobSettled(JOB_STRATEGY)
      const every = lastJobRun(JOB_STRATEGY)
      expect(every.state).toBe('succeeded')
      expect(every.message).toContain('7 of 8 lines (0 recommendations) · failed: corn (test: completeStrategyRun refused for corn)')
      expect(listStrategyRuns({ kind: 'recommend', status: 'failed' }).map((r) => r.commodity)).toEqual(['corn', 'corn'])
    } finally {
      quiet.mockRestore()
    }
  })

  it('strategyLineText and strategyBacktestLineText: one line per line of a run, failures with their run', () => {
    const line: StrategyLineResult = { line: 'corn', status: 'succeeded', runId: 12, recommendations: 12, tonnes: 143_709, trigger: 'value_trigger_buy', triggerCreated: true, triggersResolved: 1, triggersNotSynced: null, message: '12 recommendations, 9 with tonnes (143,709 t)' }
    expect(strategyLineText(line)).toBe('corn: run #12 — 12 recommendations, 9 with tonnes (143,709 t) · value trigger buy raised · 1 value trigger resolved')
    expect(strategyLineText({ ...line, trigger: 'value_trigger_restrict', triggerCreated: false, triggersResolved: 0 })).toBe('corn: run #12 — 12 recommendations, 9 with tonnes (143,709 t) · value trigger restrict open')
    expect(strategyLineText({ ...line, status: 'failed', runId: 13, message: 'boom' })).toBe('corn: failed — boom (run #13)')
    expect(strategyLineText({ ...line, status: 'failed', runId: null, message: 'boom' })).toBe('corn: failed — boom')
    const bt = fakeBacktest(STRATEGY_AS_OF, [{ line: 'corn', status: 'unavailable' }, { line: 'sugar', status: 'empty' }])
    expect(bt.lines.map(strategyBacktestLineText)).toEqual(['corn: decision backtest unavailable (run #900) — corn unavailable', 'sugar: decision backtest empty — sugar empty'])
  })
})

// ---------------------------------------------------------------------------
// The command line (cli.ts): its parsers, and main() against the in-memory database with the
// console captured. main() never runs at import (the entry guard), so importing it here starts nothing.
// ---------------------------------------------------------------------------

describe('the command line (cli.ts)', () => {
  const TODAY = '2026-11-12'
  /** corn's ladder_model row of a stored decision backtest (the demo's figures: no significant saving vs ratable, p 0.91 over 126 shifts). */
  const LADDER_MODEL_CORN: StrategyBacktestResult = {
    commodity: 'corn',
    strategy: 'ladder_model',
    periodFrom: '2015-06',
    periodTo: '2026-11',
    achievedPhpPerT: 1,
    ratablePhpPerT: 1,
    savingPhpPerT: { mean: -82.4, ciLo: -225.2, ciHi: 17.1 },
    pBeatRatable: 0.41,
    worst12m: -610.2,
    cfar95: null,
    turnover: 1,
    permutation: { pValue: 0.9134, nullMean: 0, null95: 0, nShifts: 126 },
    regimes: [],
    modeledComponents: [],
    path: [],
  }
  const usage = (fn: () => unknown): string => {
    try {
      fn()
    } catch (err) {
      return err instanceof UsageError ? err.message : `not a UsageError: ${String(err)}`
    }
    return 'no error'
  }

  /** main() with console.log / .error / .table captured: the exit code (null when it rejected), what it printed, what it threw. */
  async function cli(argv: string[]): Promise<{ code: number | null; thrown: unknown; out: string[]; err: string[]; tables: unknown[] }> {
    const out: string[] = []
    const err: string[] = []
    const tables: unknown[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      out.push(a.map(String).join(' '))
    })
    const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      err.push(a.map(String).join(' '))
    })
    const table = vi.spyOn(console, 'table').mockImplementation((rows: unknown) => {
      tables.push(rows)
    })
    try {
      return { code: await main(argv), thrown: undefined, out, err, tables }
    } catch (e) {
      return { code: null, thrown: e, out, err, tables }
    } finally {
      log.mockRestore()
      error.mockRestore()
      table.mockRestore()
    }
  }

  it('parses key=value arguments (a bare key is yes, a leading -- is dropped) and refuses an unknown command or a key the command does not take', () => {
    expect(parseArgs(['line=corn,soymeal', '--asOf=2026-11-12', 'backtest', 'paths='])).toEqual({ line: 'corn,soymeal', asOf: '2026-11-12', backtest: 'yes', paths: '' })
    expect(parseCommand(['strategy', 'line=corn', 'backtest=yes'])).toEqual({ cmd: 'strategy', args: { line: 'corn', backtest: 'yes' } })
    expect(parseCommand(['backtest', 'kind=strategy', 'asOf=2026-11-12'])).toEqual({ cmd: 'backtest', args: { kind: 'strategy', asOf: '2026-11-12' } })
    expect(usage(() => parseCommand([]))).toBe('no command given')
    expect(usage(() => parseCommand(['strategies']))).toBe('unknown command "strategies"')
    expect(usage(() => parseCommand(['strategy', 'lines=corn', 'kind=strategy']))).toBe('strategy does not take lines=, kind=')
    expect(usage(() => parseCommand(['forecast', 'asOf=2026-11-12']))).toBe('forecast does not take asOf=')
  })

  it('forecast: uncalibrated=yes parses beside line= and force= (yes or no, a bare key is yes); no other command takes it', () => {
    expect(parseCommand(['forecast', 'line=corn', 'uncalibrated=yes'])).toEqual({ cmd: 'forecast', args: { line: 'corn', uncalibrated: 'yes' } })
    expect(parseCommand(['forecast', 'uncalibrated'])).toEqual({ cmd: 'forecast', args: { uncalibrated: 'yes' } })
    expect(forecastOptions({})).toEqual({ lines: [...DEFAULT_FORECAST_LINES], force: false, uncalibrated: false })
    expect(forecastOptions({ line: 'feed_wheat,corn', force: 'yes', uncalibrated: 'yes' })).toEqual({ lines: ['milling_wheat', 'corn'], force: true, uncalibrated: true })
    expect(forecastOptions({ commodity: 'soymeal', uncalibrated: 'no' })).toEqual({ lines: ['soymeal'], force: false, uncalibrated: false })
    expect(usage(() => forecastOptions({ uncalibrated: 'maybe' }))).toBe('uncalibrated=maybe: use uncalibrated=yes or uncalibrated=no')
    expect(usage(() => forecastOptions({ line: 'malt', uncalibrated: 'yes' }))).toBe('malt has no listed future: no price forecast (a cost build-up applies)')
    expect(usage(() => parseCommand(['score', 'uncalibrated=yes']))).toBe('score does not take uncalibrated=')
    expect(usage(() => parseCommand(['backtest', 'uncalibrated=yes']))).toBe('backtest does not take uncalibrated=')
  })

  it('strategy: any line as named (feed wheat its own run, malt allowed), an as-of never in the future, backtest= and paths= checked', () => {
    expect(strategyOptions({}, TODAY)).toEqual({ lines: null, asOf: TODAY, backtest: false, paths: undefined })
    expect(strategyOptions({ line: 'corn, feed_wheat,corn,malt', asOf: '2026-09-15', backtest: 'yes', paths: '200' }, TODAY)).toEqual({ lines: ['corn', 'feed_wheat', 'malt'], asOf: '2026-09-15', backtest: true, paths: 200 })
    expect(strategyOptions({ commodity: 'soymeal', asOf: TODAY, backtest: 'no' }, TODAY)).toEqual({ lines: ['soymeal'], asOf: TODAY, backtest: false, paths: undefined })
    expect(usage(() => strategyOptions({ line: 'barley' }, TODAY))).toBe('unknown line "barley" (one of corn, feed_wheat, milling_wheat, soymeal, malt, sugar, molasses, ethanol)')
    expect(usage(() => strategyOptions({ line: ' , ' }, TODAY))).toBe('line= needs at least one line, e.g. line=corn')
    expect(usage(() => strategyOptions({ line: 'corn', commodity: 'soymeal' }, TODAY))).toBe('line= and commodity= are the same key: give one')
    expect(usage(() => strategyOptions({ asOf: '2026-11-13' }, TODAY))).toBe(
      'asOf=2026-11-13: as-of 2026-11-13 is in the future (today is 2026-11-12): a run dated in the future would stay the latest and make every later run stale for the seam',
    )
    expect(usage(() => strategyOptions({ asOf: '2026-02-30' }, TODAY))).toBe('asOf=2026-02-30: as-of must be a calendar date YYYY-MM-DD (got "2026-02-30")')
    expect(usage(() => strategyOptions({ backtest: 'maybe' }, TODAY))).toBe('backtest=maybe: use backtest=yes or backtest=no')
    for (const paths of ['99', '50001', '200.5', 'x', '']) expect(usage(() => strategyOptions({ paths }, TODAY))).toBe(`paths=${paths}: a whole number of simulation paths from 100 to 50000`)
  })

  it('backtest: kind forecast by default (Stage 8’s lines and budget), kind strategy takes lines raw and an as-of, kind both the two; a key of the other kind is refused', () => {
    expect(backtestOptions({}, TODAY)).toEqual({ kind: 'forecast', forecast: { lines: [...DEFAULT_FORECAST_LINES], budgetSec: DEFAULT_BUDGET_SEC }, strategy: null })
    expect(backtestOptions({ line: 'feed_wheat,corn', budgetSec: '90' }, TODAY)).toEqual({ kind: 'forecast', forecast: { lines: ['milling_wheat', 'corn'], budgetSec: 90 }, strategy: null })
    expect(backtestOptions({ kind: 'strategy' }, TODAY)).toEqual({ kind: 'strategy', forecast: null, strategy: { lines: null, asOf: TODAY } })
    expect(backtestOptions({ kind: 'strategy', line: 'feed_wheat,malt,feed_wheat', asOf: '2026-10-30' }, TODAY)).toEqual({ kind: 'strategy', forecast: null, strategy: { lines: ['feed_wheat', 'malt'], asOf: '2026-10-30' } })
    expect(backtestOptions({ kind: 'both', commodity: 'feed_wheat', budgetSec: '60' }, TODAY)).toEqual({ kind: 'both', forecast: { lines: ['milling_wheat'], budgetSec: 60 }, strategy: { lines: ['feed_wheat'], asOf: TODAY } })
    expect(usage(() => backtestOptions({ kind: 'decision' }, TODAY))).toBe('kind=decision: one of forecast, strategy, both')
    expect(usage(() => backtestOptions({ asOf: '2026-11-01' }, TODAY))).toBe('asOf= is the decision backtest’s as-of: give kind=strategy or kind=both (the forecast backtest takes none)')
    expect(usage(() => backtestOptions({ kind: 'forecast', asOf: '2026-11-01' }, TODAY))).toBe('asOf= is the decision backtest’s as-of: give kind=strategy or kind=both (the forecast backtest takes none)')
    expect(usage(() => backtestOptions({ kind: 'strategy', budgetSec: '60' }, TODAY))).toBe('budgetSec= is the forecast backtest’s: give kind=forecast or kind=both (the decision backtest takes none)')
    expect(usage(() => backtestOptions({ kind: 'strategy', target: 'price_usd' }, TODAY))).toBe('target= is the forecast backtest’s: give kind=forecast or kind=both (the decision backtest takes none)')
    expect(usage(() => backtestOptions({ kind: 'both', line: 'malt' }, TODAY))).toBe('malt has no listed future: no price forecast (a cost build-up applies)')
    expect(usage(() => backtestOptions({ kind: 'strategy', line: 'barley' }, TODAY))).toMatch(/^unknown line "barley"/)
    expect(usage(() => backtestOptions({ kind: 'both', asOf: '2026-11-13' }, TODAY))).toMatch(/^asOf=2026-11-13: as-of 2026-11-13 is in the future/)
    expect(usage(() => backtestOptions({ budgetSec: String(MAX_BACKTEST_BUDGET_SEC + 1) }, TODAY))).toBe('budgetSec=86401: a number of seconds above 0 and at most 86400')
  })

  it('strategy line=corn prints the run id, the validation its cards read and the twelve months read back from that run, then the run summary; exit 0', async () => {
    upsertRequirements(planRequirements('corn'))
    const r = await cli(['strategy', 'line=corn', `asOf=${STRATEGY_AS_OF}`, 'paths=200'])
    expect(r.thrown).toBeUndefined()
    expect(r.code).toBe(0)
    expect(r.err).toEqual([])
    expect(r.out[0]).toBe('database: :memory:')
    const corn = latestRecommendations('corn')!
    expect(r.out).toContainEqual(expect.stringMatching(new RegExp(`^corn: run #${corn.run.id} — 12 recommendations, \\d+ with tonnes \\([\\d,]+ t\\)$`)))
    expect(r.out).toContain('corn: validation untested — No strategy backtest yet')
    expect(r.tables).toEqual([strategyRows(readRecommendations(corn.run.id))])
    const rows = r.tables[0] as ReturnType<typeof strategyRows>
    expect(rows.map((x) => x.month)).toEqual(monthRange('2026-11', 12))
    expect(Object.keys(rows[0])).toEqual(['month', 'action', 'tonnes', 'instrument', 'confidence', 'validation', 'tier'])
    expect(rows.every((x) => /^[\d,]+$/.test(x.tonnes) && x.validation === 'untested')).toBe(true)
    expect(r.out.at(-1)).toBe(`strategy as of ${STRATEGY_AS_OF}: 1 of 1 line (12 recommendations) · value triggers: none`)
    expect(corn.run.jobRunId).toBeNull() // a command-line run: the boot sweep leaves it to its process
  })

  it('strategy prints the run it made, not the latest: a backdated run is read back by its own id', async () => {
    upsertRequirements(planRequirements('corn'))
    expect((await cli(['strategy', 'line=corn', `asOf=${STRATEGY_AS_OF}`, 'paths=200'])).code).toBe(0)
    const latest = latestRecommendations('corn')!
    const r = await cli(['strategy', 'line=corn', 'asOf=2026-11-10', 'paths=200'])
    expect(r.code).toBe(0)
    const backdated = listStrategyRuns({ kind: 'recommend' })[0]
    expect(backdated).toMatchObject({ asOf: '2026-11-10', status: 'succeeded' })
    expect(latestRecommendations('corn')!.run.id).toBe(latest.run.id) // the newer as-of stays the latest
    expect(r.tables).toEqual([strategyRows(readRecommendations(backdated.id))])
    expect(r.out).toContainEqual(expect.stringMatching(new RegExp(`^corn: run #${backdated.id} — `)))
  })

  it('strategy backtest=yes runs the decision backtest of the same lines first, then the strategy; a line without history states it and is not a failure', async () => {
    upsertRequirements(planRequirements('corn'))
    const r = await cli(['strategy', 'line=corn,sugar', `asOf=${STRATEGY_AS_OF}`, 'backtest=yes', 'paths=200'])
    expect(r.thrown).toBeUndefined()
    expect(r.code).toBe(0)
    expect(engine.calls).toEqual([
      { asOf: STRATEGY_AS_OF, line: 'corn' },
      { asOf: STRATEGY_AS_OF, line: 'sugar' },
    ])
    const backtest = listStrategyRuns({ kind: 'backtest' })
    const recommend = listStrategyRuns({ kind: 'recommend' })
    expect(backtest.map((x) => x.commodity)).toEqual(['corn']) // sugar has no decision backtest by design: nothing stored
    expect(recommend.map((x) => x.commodity)).toEqual(['sugar', 'corn'])
    expect(Math.max(...backtest.map((x) => x.id))).toBeLessThan(Math.min(...recommend.map((x) => x.id))) // the order the gate needs
    const out = r.out.join('\n')
    expect(out).toContain(`decision backtest first, as of ${STRATEGY_AS_OF}: the cards' validation, confidence and expected saving read it`)
    expect(out).toMatch(new RegExp(`corn: decision backtest unavailable \\(run #${backtest[0].id}\\) — No decision backtest: no complete month of ZC history`))
    expect(out).toContain('sugar: decision backtest empty — No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only)')
    expect(out).toContain(`strategy backtest as of ${STRATEGY_AS_OF}: 0 of 1 line · unavailable: corn (No decision backtest: no complete month of ZC history`)
    // The corn cards read that run's state (B3: a line whose only backtest stored no rows keeps its reason).
    expect(out).toMatch(new RegExp(`corn: validation untested — No decision backtest: no complete month of ZC history.*\\(strategy backtest run #${backtest[0].id}\\)`))
    // The twelve corn months; sugar has no requirement in this store, so no card: its twelve months with the run's reason instead.
    expect(r.tables).toHaveLength(2)
    expect(r.out).toContain('sugar: 12 months not recommended')
    expect(r.tables[1]).toEqual(monthRange('2026-11', 12).map((month) => ({ month, reason: expect.stringMatching(/^no requirement for /) })))
  })

  it('backtest kind=strategy prints each line and its five strategies; exit 1 when a line failed, 0 when the lines only state why they have none', async () => {
    const r = await cli(['backtest', 'kind=strategy', 'line=corn,malt', `asOf=${STRATEGY_AS_OF}`])
    expect(r.code).toBe(0)
    expect(r.out.join('\n')).toContain('malt: decision backtest empty — No decision backtest')
    expect(r.tables).toEqual([])

    engine.fake = fakeBacktest(STRATEGY_AS_OF, [
      { line: 'corn', status: 'failed' },
      { line: 'soymeal', status: 'unavailable' },
    ])
    const bad = await cli(['backtest', 'kind=strategy', `asOf=${STRATEGY_AS_OF}`])
    expect(bad.code).toBe(1)
    expect(bad.err).toEqual(['corn: decision backtest failed (run #900) — corn failed'])
    expect(bad.out).toContain('soymeal: decision backtest unavailable (run #901) — soymeal unavailable')
    expect(engine.calls.at(-1)).toEqual({ asOf: STRATEGY_AS_OF, line: undefined }) // every line: one engine call

    // The five strategies of a line that stored rows, as the table prints them.
    expect(backtestRows([LADDER_MODEL_CORN])).toEqual([{ strategy: 'Policy ladder + signal tilt', savingPhpT: '-82', ci: '-225…17', permutationP: '0.913 (126 shifts)', beatRatable: '0.41', worst12mPhpT: '-610' }])
  })

  it('strategy says a newer decision backtest that stored no results beside the validation its cards read (5b B3), in the words of the card’s chip', async () => {
    upsertRequirements(planRequirements('corn'))
    // corn's decision backtest WITH results (ladder_model: no significant saving, p 0.91) …
    const good = createStrategyRun({ kind: 'backtest', commodity: 'corn', asOf: '2026-11-10', params: {}, manifest: {}, policyVersion: currentPolicy().version })
    insertStrategyBacktests(good, [LADDER_MODEL_CORN])
    completeStrategyRun(good, { summary: null })
    // … then a newer one on this store without ZC bars: it stores no rows and says why.
    expect((await cli(['backtest', 'kind=strategy', 'line=corn', `asOf=${STRATEGY_AS_OF}`])).code).toBe(0)
    const read = latestStrategyBacktests('corn')
    expect(read?.run.id).toBe(good) // the run with results stays the one read …
    expect(read?.latestAttempt).toBeTruthy() // … with the newer attempt beside it
    const attempt = read!.latestAttempt!
    expect(attempt.run).toMatchObject({ kind: 'backtest', commodity: 'corn', asOf: STRATEGY_AS_OF, status: 'succeeded' })
    expect(attempt.run.id).toBeGreaterThan(good)
    expect(attempt.reason).toMatch(/^No decision backtest: no complete month of ZC history/)
    const said = backtestAttemptText({ runId: attempt.run.id, asOf: attempt.run.asOf, reason: attempt.reason })

    const r = await cli(['strategy', 'line=corn', `asOf=${STRATEGY_AS_OF}`, 'paths=200'])
    expect(r.thrown).toBeUndefined()
    expect(r.code).toBe(0)
    const text = 'Strategy backtest: no significant saving vs ratable (p 0.91)'
    expect(r.out).toContain(`corn: validation failed — ${text} (strategy backtest run #${good}) · ${said}`)
    const cards = latestRecommendations('corn')!.recommendations
    expect(cards).toHaveLength(12)
    for (const card of cards) expect(card.evidence.find((e) => e.label === VALIDATION_CHIP_LABEL)?.value).toBe(`${text} · ${said}`) // the card says the same
  })

  it('main() runs when this file is the process entry in any spelling Windows opens it by, never when a test imports it', () => {
    for (const entry of [
      'C:\\Development Projects\\Paloma\\server\\procurement\\cli.ts',
      'C:\\Development Projects\\Paloma\\server\\procurement\\CLI.ts', // npx tsx server/procurement/CLI.ts
      'C:\\Development Projects\\Paloma\\server\\procurement\\cli', // npx tsx server/procurement/cli
      'C:/Development Projects/Paloma/server/procurement/cli.TS',
      '/srv/paloma/server/procurement/cli.js',
      '/srv/paloma/dist/server/procurement/cli.mjs',
    ]) {
      expect(isCliEntry(entry), entry).toBe(true)
    }
    for (const entry of [
      undefined,
      '',
      'C:\\Development Projects\\Paloma\\node_modules\\vitest\\vitest.mjs',
      'C:\\Development Projects\\Paloma\\server\\procurement\\seed-demo.ts',
      'C:\\Development Projects\\Paloma\\server\\procurement\\client.ts',
      'C:\\Development Projects\\Paloma\\server\\procurement\\cli.test.ts',
      'C:\\Development Projects\\Paloma\\server\\procurement\\cli.tsx',
      'C:\\Development Projects\\Paloma\\server\\macro\\cli.ts',
    ]) {
      expect(isCliEntry(entry), String(entry)).toBe(false)
    }
    expect(isCliEntry(process.argv[1])).toBe(false) // this test process: importing cli.ts started nothing
  })

  it('a future as-of is refused before the database is touched; a failing strategy line exits 1', async () => {
    const r = await cli(['strategy', 'asOf=2099-01-01'])
    expect(r.code).toBeNull()
    expect(r.thrown).toBeInstanceOf(UsageError)
    expect((r.thrown as Error).message).toMatch(/^asOf=2099-01-01: as-of 2099-01-01 is in the future/)
    expect(r.out).toEqual([]) // not even the database line: nothing was opened or written
    expect((await cli(['backtest', 'kind=both', 'asOf=2099-01-01'])).thrown).toBeInstanceOf(UsageError)
    expect(listStrategyRuns()).toEqual([])
    expect(engine.calls).toEqual([])

    upsertRequirements(planRequirements('corn'))
    failing.complete = 'corn'
    const failed = await cli(['strategy', 'line=corn', `asOf=${STRATEGY_AS_OF}`, 'paths=200'])
    expect(failed.code).toBe(1)
    expect(failed.err).toEqual([expect.stringMatching(/^corn: failed — test: completeStrategyRun refused for corn \(run #\d+\)$/)])
  })
})

describe('procurement.data.refresh', () => {
  const lastRun = (name: string) => getDb().prepare(`SELECT state, message, finished_at AS finishedAt FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(name) as { state: string; message: string; finishedAt: string | null }
  const settled = async (): Promise<void> => vi.waitFor(() => expect(jobStatus(JOB_DATA_REFRESH)?.state).not.toBe('running'))

  it('skips itself when the module is off (direct call and through the registry, recorded as succeeded) and touches no source', async () => {
    setEnabledModules(['fund'])
    expect(await runDataRefresh(ctx, {})).toBe(SKIPPED_MODULE_OFF)
    registerProcurementJobs()
    expect(runJob(JOB_DATA_REFRESH).state).toBe('running')
    await settled()
    expect(jobStatus(JOB_DATA_REFRESH)).toMatchObject({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    expect(lastRun(JOB_DATA_REFRESH)).toMatchObject({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    for (const id of DATA_SOURCE_IDS) expect(readLastRun(id), id).toBeNull()
  })

  it('OFFLINE=1: the run SUCCEEDS through the registry without params (as the scheduler starts it); every network source reads skipped (offline) and derived ran', async () => {
    vi.stubEnv('OFFLINE', '1')
    registerProcurementJobs()
    expect(runJob(JOB_DATA_REFRESH).state).toBe('running')
    await settled()
    const status = jobStatus(JOB_DATA_REFRESH)
    expect(status?.state).toBe('succeeded')
    expect(status?.message).toMatch(/^procurement data: 1 ok, 0 partial, 0 failed, 11 skipped — fred: skipped \(offline\) \| agtransport: skipped \(offline\) \|/)
    expect(lastRun(JOB_DATA_REFRESH)).toMatchObject({ state: 'succeeded', message: status?.message })
    for (const id of DATA_SOURCE_IDS) {
      if (id === 'derived') expect(readLastRun(id)).toMatchObject({ state: 'ok', summary: expect.stringMatching(/^derived: 2 series · 0 points/) })
      else expect(readLastRun(id), id).toMatchObject({ state: 'skipped', summary: 'skipped (offline)', lastOkAt: null })
    }
  })

  it('a bad params body fails the run (closed job_runs row) — an unknown source, an unknown key, a date that does not exist, a since after today — and nothing runs', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs every failed run
    try {
      registerProcurementJobs()
      expect(runJob(JOB_DATA_REFRESH, { only: ['fred', 'nope'] }).state).toBe('running')
      await settled()
      expect(jobStatus(JOB_DATA_REFRESH)?.state).toBe('failed')
      expect(jobStatus(JOB_DATA_REFRESH)?.message).toMatch(/only/)
      expect(lastRun(JOB_DATA_REFRESH)).toMatchObject({ state: 'failed', finishedAt: expect.any(String) })
      await expect(runDataRefresh(ctx, { sources: ['fred'] })).rejects.toThrow(/sources/)
      await expect(runDataRefresh(ctx, { only: ['fred'], since: '2026-02-30' })).rejects.toThrow(/calendar date/)
      await expect(runDataRefresh(ctx, { only: ['fred'], since: '2099-01-01' })).rejects.toThrow(/since must not be after today/)
      const today = new Date().toISOString().slice(0, 10) // the bound is today's UTC date, read when the body is parsed
      expect(dataRefreshParamsSchema.parse({ since: today })).toEqual({ since: today })
      await expect(runDataRefresh(ctx, { force: 'yes' })).rejects.toThrow()
      for (const id of DATA_SOURCE_IDS) expect(readLastRun(id), id).toBeNull()
    } finally {
      quiet.mockRestore()
    }
  })
})

describe('runMark', () => {
  it('writes one proc_marks row per line with its prices, ladder, exposure and risk slice, and the group row with CFaR/EaR and the totals; a re-run upserts the same rows', async () => {
    seedBook()
    const summary = await runMark(ctx, { asOf: AS_OF })
    expect(summary).toMatch(SUMMARY)
    expect(summary).toMatch(/^marked 8 lines · group CFaR95 ₱[\d.,]+ [BM] · scored 0 decisions · \d+ alerts open$/)

    const marks = listMarks()
    expect(marks).toHaveLength(8)
    expect(marks.map((m) => m.commodity).sort()).toEqual([...PROC_COMMODITY_IDS].sort())
    expect(marks.every((m) => m.asOf === AS_OF && m.tag === 'live' && m.jobRunId === null)).toBe(true)
    const corn = marks.find((m) => m.commodity === 'corn')!
    expect(corn.prices).toMatchObject({ root: 'ZC', front: { price: 441.5, asOf: SNAP }, fx: { usdPhp: PHP, asOf: SNAP }, note: null })
    expect(marks.find((m) => m.commodity === 'sugar')!.prices.note).toContain('world reference only')
    expect(corn.prices.months.find((m) => m.month === '2027-03')).toMatchObject({ settle: 441.5, asOf: SNAP })
    expect(corn.coverage).toMatchObject({ commodity: 'corn', asOf: AS_OF, policyVersion: 1 })
    expect(corn.coverage.cells).toHaveLength(25)
    expect(corn.coverage.cells.find((c) => c.month === '2027-01')).toMatchObject({ r50: 90_000, openUsdExposure: 90_000 * 300 })
    expect(corn.exposure).toMatchObject({ commodity: 'corn', hedgeMtmUsd: (441.5 - 455.25) * 50 * 50 })
    expect(corn.exposure.openTonnesByMonth).toHaveLength(25)
    expect(corn.risk).toMatchObject({ commodity: 'corn' })
    expect(corn.risk!.openTonnes).toBeGreaterThan(0)
    expect(corn.risk!.cfar95Php).toBeGreaterThan(0)
    const malt = marks.find((m) => m.commodity === 'malt')!
    expect(malt).toMatchObject({ risk: null })
    expect(malt.coverage.cells.every((c) => c.status === 'no_requirement')).toBe(true)
    expect(malt.exposure).toMatchObject({ commodity: 'malt', hedgeMtmUsd: null, marginStressUsd: null })

    const group = latestGroupMark()!
    expect(group).toMatchObject({ asOf: AS_OF, tag: 'live', jobRunId: null })
    expect(group.risk).toMatchObject({ asOf: AS_OF, horizonMonths: RISK_HORIZON_MONTHS, paths: 10_000, seed: 20261108, currency: 'PHP', modeled: true })
    expect(group.risk.cfar95Php).toBeGreaterThan(0)
    expect(group.risk.byCommodity.map((b) => b.commodity)).toEqual(['corn'])
    expect(group.risk.byCommodity[0]).toEqual(corn.risk)
    expect(group.risk.budgetPhp).toBeCloseTo(13 * 90_000 * 300 * 63.65, 3)
    expect(group.risk.budgetAtRisk).not.toBeNull()
    expect(group.risk.earningsAtRisk).toMatchObject({ derivativeNotionalUsd: expect.any(Number) })
    expect(group.risk.earningsAtRisk!.quarterlyMtmSwing95Php).toBeGreaterThan(0)
    expect(group.risk.earningsAtRisk!.note).toContain("today's marks (ZC)")
    const totals = group.totals as GroupTotals
    expect(totals).toMatchObject({ requirementT: 13 * 90_000, openUsdUnpriced: 0, hedgeMtmUnmarked: [], marginStressUnmarked: [], lines: ['corn'], horizonMonths: RISK_HORIZON_MONTHS, budgetMissing: 0, marks: { ZC: 441.5 }, fx: { usdPhp: PHP, asOf: SNAP }, factors: 'default' })
    expect(totals.openUsd).toBe(13 * 90_000 * 300)
    expect(totals.hedgeMtmUsd).toBe((441.5 - 455.25) * 50 * 50)
    expect(totals.marginStressUsd).toBeGreaterThan(0)
    expect(totals.budgetPhp).toBeCloseTo(13 * 90_000 * 300 * 63.65, 3)
    expect(openAlerts().length).toBeGreaterThan(0)
    expect(summary.endsWith(`${openAlerts().length} alerts open`)).toBe(true)

    const again = await runMark({ ...ctx, runId: 42 }, { asOf: AS_OF, paths: 500 })
    expect(again).toMatch(SUMMARY)
    const rerun = listMarks()
    expect(rerun).toHaveLength(8)
    expect(rerun.map((m) => m.id)).toEqual(marks.map((m) => m.id))
    expect(rerun.every((m) => m.jobRunId === 42)).toBe(true) // the registry's run id (JobContext.runId) is stored on every mark
    expect(listGroupMarks()).toHaveLength(1)
    expect(latestGroupMark()).toMatchObject({ jobRunId: 42 })
    expect(latestGroupMark()!.risk.paths).toBe(500)
  })

  it('without a USD/PHP rate the line marks are written with risk null, no group row, and the summary names the fix', async () => {
    seedBook({ fx: false })
    const summary = await runMark(ctx, { asOf: AS_OF })
    expect(summary).toMatch(SUMMARY)
    expect(summary).toContain('group CFaR95 — (no USD/PHP rate stored on or before 2026-11-08 — run npm run data:yahoo')
    expect(listMarks()).toHaveLength(8)
    expect(listMarks().every((m) => m.risk === null)).toBe(true)
    expect(latestGroupMark()).toBeNull()
    expect(openAlerts().some((a) => a.dedupeKey === 'data_stale::USDPHP')).toBe(true)
  })

  it('the group totals never hold a partial sum: a line with an unmarked leg makes hedgeMtmUsd null and is named, the other line’s figure is not passed off as the total; unpriced open exposure is counted', async () => {
    /** Two hedged lines: corn ZC futures with NO ZCH27 settle (unmarkable), soymeal ZM futures with one; the ZC front and PHP=X; corn requirements with or without their budgets. */
    const seedTwoLines = (budgets: boolean): void => {
      upsertRequirements(MONTHS.map((m) => req(m)))
      if (budgets) upsertBudgets(MONTHS.map(budget))
      upsertHedge(hedge)
      upsertHedge({ ...hedge, id: 'H-ZM', commodity: 'soymeal', root: 'ZM', lots: 10, price: 300 })
      upsertContractBars([{ symbol: 'ZMH27', date: SNAP, open: null, high: null, low: null, close: 310, volume: null, openInterest: null, source: 'yahoo' }])
      upsertDailyBars([
        { symbol: 'ZC=F', date: SNAP, close: 441.5, source: 'yahoo' },
        { symbol: 'PHP=X', date: SNAP, close: PHP, source: 'yahoo' },
      ])
    }
    seedTwoLines(true)
    await runMark(ctx, { asOf: AS_OF, paths: 500 })
    const marks = listMarks()
    expect(marks.find((m) => m.commodity === 'corn')!.exposure.hedgeMtmUsd).toBeNull()
    expect(marks.find((m) => m.commodity === 'soymeal')!.exposure.hedgeMtmUsd).toBe((310 - 300) * 100 * 10)
    const totals = latestGroupMark()!.totals as GroupTotals
    expect(totals.hedgeMtmUsd).toBeNull()
    expect(totals.hedgeMtmUnmarked).toEqual(['corn'])
    expect(totals.marginStressUsd).toBeGreaterThan(0) // both lines carry a margin figure (soymeal's at the trade price, noted by the exposure)
    expect(totals.marginStressUnmarked).toEqual([])
    expect(totals).toMatchObject({ openUsd: 13 * 90_000 * 300, openUsdUnpriced: 0 })

    useTestDb()
    ensureProcurement()
    delete process.env.MODULES
    seedTwoLines(false) // no budget and no ZC strip: no corn month has a reference price, so the open exposure is not priced and the count says so
    await runMark(ctx, { asOf: AS_OF, paths: 500 })
    expect(latestGroupMark()!.totals).toMatchObject({ openUsd: 0, openUsdUnpriced: 13, budgetPhp: null, budgetMissing: 13, hedgeMtmUsd: null, hedgeMtmUnmarked: ['corn'] })
  })

  it('an incomplete budget leaves the group budget null (never a partial sum), a DEMO book writes DEMO rows (a live re-run re-tags the marks, open alerts keep their first tag), and bad params are refused before any write', async () => {
    seedBook({ budgets: false })
    upsertBudgets([budget('2027-01')])
    await runMark(ctx, { asOf: AS_OF, paths: 500 })
    const group = latestGroupMark()!
    expect(group.risk.budgetPhp).toBeNull()
    expect(group.risk.budgetAtRisk).toBeNull()
    expect(group.totals).toMatchObject({ budgetPhp: null, budgetMissing: 12 })

    useTestDb()
    ensureProcurement()
    delete process.env.MODULES
    upsertRequirements(MONTHS.map((m) => req(m, 'DEMO')))
    upsertDailyBars([{ symbol: 'PHP=X', date: SNAP, close: PHP, source: 'yahoo' }])
    upsertContractBars([{ symbol: 'ZCH27', date: SNAP, open: null, high: null, low: null, close: 455.25, volume: null, openInterest: null, source: 'yahoo' }])
    await runMark(ctx, { asOf: AS_OF, paths: 500 })
    expect(demoCounts()).toMatchObject({ proc_marks: 8, proc_marks_group: 1 })
    const demoAlerts = openAlerts()
    expect(demoCounts().proc_alerts).toBe(demoAlerts.length)
    expect(demoAlerts.length).toBeGreaterThan(0)
    await runMark(ctx, { asOf: AS_OF, paths: 500, tag: 'live' })
    expect(demoCounts()).toMatchObject({ proc_marks: 0, proc_marks_group: 0, proc_alerts: demoAlerts.length }) // the alert rows still fire: kept with their first raise's tag (alerts.ts header)
    expect(openAlerts().map((a) => a.id).sort()).toEqual(demoAlerts.map((a) => a.id).sort())

    useTestDb()
    ensureProcurement()
    delete process.env.MODULES
    seedBook()
    await expect(runMark(ctx, { asOf: 'tomorrow' })).rejects.toThrow()
    await expect(runMark(ctx, { paths: 1 })).rejects.toThrow()
    await expect(runMark(ctx, { asOf: '2026-13-01' })).rejects.toThrow(/asOf/)
    await expect(runMark(ctx, { asOf: '2026-02-30' })).rejects.toThrow(/calendar date/) // a day overflow passes the hub's regex and the pure ladder's month check
    expect(listMarks()).toEqual([])
    expect(listGroupMarks()).toEqual([])
    expect(openAlerts()).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The forecast jobs: a stand-in for run.py set through the service's test seam (the registry
// starts the jobs with no way to hand one in), the hand-off folders in a temporary directory, the
// clock pinned to the seeded history.
// ---------------------------------------------------------------------------

describe('the forecast jobs', () => {
  const weekdays = (from: string, to: string): string[] => {
    const out: string[] = []
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10))
    return out
  }
  /** Contracts of 2015–2024 of a CBOT grain root (ZC and ZW share the Mar/May/Jul/Sep/Dec months) dated on or before `through`: 108 complete months through 2023-12 as of 2024-01-15 (origins 2022-12-31 … 2023-12-31). */
  const seedRoot = (root: 'ZC' | 'ZW', through: string): void => {
    const rows = []
    for (let y = 2015; y <= 2024; y++) {
      for (const m of [3, 5, 7, 9, 12]) {
        const c = `${y}-${String(m).padStart(2, '0')}`
        for (const date of weekdays(`${addMonths(c, -14)}-01`, `${c}-12`)) if (date <= through) rows.push({ symbol: contractSymbol(root, c), date, open: null, high: null, low: null, close: 400 + y - 2015 + m, volume: null, openInterest: null, source: 'databento' })
      }
    }
    upsertContractBars(rows)
  }
  const seedZc = (through: string): void => seedRoot('ZC', through)
  const H = Array.from({ length: 12 }, (_, i) => i + 1)
  const ENV = { interpreter: 'C:/Python313/python.exe', mode: 'lite', versions: { python: '3.13.2', statsmodels: '0.14.6', xgboost: '3.1.3' } }
  const PARAMS = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
  const csv = (path: string): Record<string, string>[] => {
    const [head, ...rows] = readFileSync(path, 'utf8').trim().split('\n')
    return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [head.split(',')[i], v])))
  }

  let tmp: string
  let calls: string[][]
  /** While set, the stand-in waits for it (a run in progress). */
  let hold: Promise<void> | null
  /** When set and answering a reason for the hand-off folder, the stand-in fails with it. */
  let failFor: ((dir: string) => string | null) | null

  /** The smallest RESULT of each command that stores: a backtest with no row, the futures vintages h 1..12, a score of every due vintage. */
  const pipeline: ForecastDeps['pipeline'] = async (args) => {
    calls.push(args)
    if (hold) await hold
    const dir = args[args.indexOf('--data-dir') + 1]
    const reason = failFor?.(dir)
    if (reason) throw new Error(reason)
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { commodity: string; dataThrough: string | null }
    const doc: Record<string, unknown> = { kind: args[0], commodity: manifest.commodity, target: 'price_usd', params: PARAMS, env: ENV, dataThrough: manifest.dataThrough, manifest, points: [], scores: [], tests: [], fva: [], runtimeSec: 0.1, warnings: [] }
    if (args[0] === 'forecast') {
      const origin = args[args.indexOf('--origin') + 1]
      doc.points = H.map((h) => ({ method: 'futures', origin, horizon: h, targetMonth: `${addMonths(origin.slice(0, 7), h)}-01`, point: 180 + h, quantiles: { '0.1': 170 + h, '0.5': 180 + h, '0.9': 190 + h }, window: 'live', clean: true }))
    }
    if (args[0] === 'score') {
      const actuals = new Map(csv(join(dir, 'actuals.csv')).map((r) => [r.target_month, Number(r.actual)]))
      doc.liveScores = csv(join(dir, 'live.csv')).map((r) => {
        const actual = actuals.get(r.target_month) as number
        const error = actual - Number(r.point)
        return { liveId: Number(r.live_id), actual, error, absErr: Math.abs(error), pctErr: error / actual, pinball: {}, crps: null, in80: null, in90: null, pit: null }
      })
    }
    const path = join(dir, `${args[0]}_price_usd.json`)
    writeFileSync(path, JSON.stringify(doc))
    return path
  }

  /** The export reads the whole ZC history (~15k bars): longer than vi.waitFor's 1 s default. */
  const WAIT = { timeout: 30_000, interval: 20 }
  const settled = (name: string) => vi.waitFor(() => expect(jobStatus(name)?.state).not.toBe('running'), WAIT)
  const lastRunOf = (name: string) => getDb().prepare(`SELECT id, state, message FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get(name) as { id: number; state: string; message: string }
  const pinClock = (iso: string): void => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
  }

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'paloma-forecast-jobs-'))
    calls = []
    hold = null
    failFor = null
    __setForecastDepsForTests({ pipeline, interpreter: async () => 'fake-python', dataDir: (line) => join(tmp, line) })
    registerProcurementJobs()
  })

  afterEach(async () => {
    hold = null
    engine.gate = null
    // Never leave a forecast job, the decision backtest or the strategy run running into the next test (the registry is process-wide).
    await vi.waitFor(() => expect([...FORECAST_FOLDER_JOBS, JOB_STRATEGY].filter((j) => jobStatus(j)?.state === 'running')).toEqual([]), WAIT)
    __setForecastDepsForTests(null)
    vi.useRealTimers()
    rmSync(tmp, { recursive: true, force: true })
  })

  it('each skips itself when the module is off, directly and through the registry, and touches no line', async () => {
    setEnabledModules(['fund'])
    expect(await runForecastJob(ctx)).toBe(SKIPPED_MODULE_OFF)
    expect(await runScoreJob(ctx, { line: 'corn' })).toBe(SKIPPED_MODULE_OFF)
    expect(await runBacktestJob(ctx, { budgetSec: 60 })).toBe(SKIPPED_MODULE_OFF)
    for (const job of FORECAST_FOLDER_JOBS) {
      expect(runJob(job).state).toBe('running')
      await settled(job)
      expect(lastRunOf(job)).toMatchObject({ state: 'succeeded', message: SKIPPED_MODULE_OFF })
    }
    expect(calls).toEqual([])
    expect(listRuns()).toEqual([])
  })

  it('bad params fail the run (a closed job_runs row) before anything runs: an unknown key, an unknown line, a line without a listed future, a budget out of range', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs every failed run
    try {
      expect(runJob(JOB_FORECAST, { line: 'corn', asOf: '2024-01-15' }).state).toBe('running') // no backdating through the params
      await settled(JOB_FORECAST)
      expect(lastRunOf(JOB_FORECAST)).toMatchObject({ state: 'failed', message: expect.stringMatching(/asOf/) })
      /** The refusal as [code, path, unknown keys] per zod issue; anything but a ZodError fails the comparison. */
      const issuesOf = (p: Promise<unknown>): Promise<unknown> =>
        p.then(
          () => 'resolved',
          (e: unknown) => (e instanceof ZodError ? e.issues.map((i) => [i.code, i.path.join('.'), ...('keys' in i ? [i.keys] : [])]) : `not a ZodError: ${String(e)}`),
        )
      expect(await issuesOf(runBacktestJob(ctx, { line: 'barley' }))).toEqual([['invalid_value', 'line']])
      await expect(runBacktestJob(ctx, { line: 'malt' })).rejects.toThrow('malt has no listed future: no price forecast (a cost build-up applies)')
      expect(await issuesOf(runBacktestJob(ctx, { budgetSec: 0 }))).toEqual([['too_small', 'budgetSec']])
      expect(await issuesOf(runBacktestJob(ctx, { budgetSec: MAX_BACKTEST_BUDGET_SEC + 1 }))).toEqual([['too_big', 'budgetSec']])
      expect(await issuesOf(runForecastJob(ctx, { force: 'yes' }))).toEqual([['invalid_type', 'force']])
      expect(await issuesOf(runScoreJob(ctx, { lines: ['corn'] }))).toEqual([['unrecognized_keys', '', ['lines']]])
      expect(calls).toEqual([])
      expect(listRuns()).toEqual([])
    } finally {
      quiet.mockRestore()
    }
  })

  it('procurement.backtest without params runs every price-run line: corn through run.py, the lines short of 96 months answer their sentence without Python; each run carries the job_runs id', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    expect(runJob(JOB_BACKTEST).state).toBe('running')
    await settled(JOB_BACKTEST)
    const job = lastRunOf(JOB_BACKTEST)
    expect(job.state).toBe('succeeded')
    expect(job.message).toMatch(
      /^procurement\.backtest: corn: backtest run \d+ — 0 origins, 0 scored at h6 \(track record building: 24 needed\); the futures benchmark wins at every horizon · milling_wheat: needs 96 months of contract history; 0 available — no backtest origin \(Python not started\) · soymeal: needs 96 months .* · sugar: needs 96 months .*$/,
    )
    expect(calls).toEqual([['backtest', '--data-dir', resolve(tmp, 'corn'), '--budget-sec', '1800']])
    const runs = listRuns({ kind: 'backtest' })
    expect(runs.map((r) => [r.commodity, r.status, r.jobRunId])).toEqual(['sugar', 'soymeal', 'milling_wheat', 'corn'].map((c) => [c, 'succeeded', job.id]))

    expect(runJob(JOB_BACKTEST, { line: 'feed_wheat', budgetSec: 90 }).state).toBe('running')
    await settled(JOB_BACKTEST)
    expect(lastRunOf(JOB_BACKTEST).message).toBe('procurement.backtest: milling_wheat: needs 96 months of contract history; 0 available — no backtest origin (Python not started)')
  })

  it('procurement.forecast closes each month once: the first run stores the due origin, the next answers already forecast, force runs it again keeping the first vintage', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    // No backtest is stored here: uncalibrated asks for the models' own bands (Stage 10's guard refuses them otherwise).
    expect(runJob(JOB_FORECAST, { line: 'corn', uncalibrated: true }).state).toBe('running')
    await settled(JOB_FORECAST)
    expect(lastRunOf(JOB_FORECAST)).toMatchObject({ state: 'succeeded', message: expect.stringMatching(/^procurement\.forecast: corn: live forecast for 2023-12-31 \(run \d+\) — 12 vintage\(s\) stored; calibration: no stored backtest/) })
    expect(getSetting(lastOriginKey('corn'), null)).toBe('2023-12-31')
    expect(readLive({ commodity: 'corn' })).toHaveLength(12)

    expect(runJob(JOB_FORECAST).state).toBe('running') // every price-run line, as the scheduler starts it
    await settled(JOB_FORECAST)
    expect(lastRunOf(JOB_FORECAST).message).toBe(
      'procurement.forecast: corn: already forecast for 2023-12-31 · milling_wheat: needs 96 months of contract history; 0 available — no live forecast · soymeal: needs 96 months of contract history; 0 available — no live forecast · sugar: needs 96 months of contract history; 0 available — no live forecast',
    )
    expect(calls).toHaveLength(1)

    expect(runJob(JOB_FORECAST, { line: 'corn', force: true, uncalibrated: true }).state).toBe('running')
    await settled(JOB_FORECAST)
    expect(lastRunOf(JOB_FORECAST).message).toMatch(/— 0 vintage\(s\) stored, 12 already stored for that origin \(the first vintage stays\)/)
    expect(readLive({ commodity: 'corn' })).toHaveLength(12)
  })

  it('procurement.forecast without a calibrated backtest: each line answers not forecast (the guard), reported in the summary and never a failure, nothing stored; params.uncalibrated stores the models’ own bands', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    const own = "the live bands are the models' own"
    const noBacktest = uncalibratedMessage('corn', `calibration: no stored backtest — ${own}`, '2024-01-15', '2023-12-31')
    expect(noBacktest).toBe(
      `corn: not forecast — calibration: no stored backtest — ${own}; a live vintage is never backdated, so store a calibrated backtest (npm run proc:backtest -- line=corn) and forecast by 2024-01-31, or the 2023-12-31 origin is lost for good (npm run proc:forecast -- line=corn uncalibrated=yes stores the models' own bands for good instead)`,
    )
    expect(await zodIssuesOf(runForecastJob(ctx, { line: 'corn', uncalibrated: 'yes' }))).toEqual([['invalid_type', 'uncalibrated']])

    expect(runJob(JOB_FORECAST, { line: 'corn' }).state).toBe('running')
    await settled(JOB_FORECAST)
    const one = lastJobRun(JOB_FORECAST)
    expect(one).toMatchObject({ state: 'succeeded', message: `procurement.forecast: ${noBacktest}` })
    expect(one.logs).toEqual([noBacktest])
    const nothingStored = (): void => {
      expect(listRuns({ kind: 'live' })).toEqual([])
      expect(readLive()).toEqual([])
      expect(getSetting(lastOriginKey('corn'), null)).toBeNull()
      expect(calls.filter((c) => c[0] === 'forecast')).toEqual([])
    }
    nothingStored()

    // Every price-run line, as the scheduler starts it: corn refused, the others their own state; the run still succeeds.
    runJob(JOB_FORECAST)
    await settled(JOB_FORECAST)
    const needs = (line: string) => `${line}: needs 96 months of contract history; 0 available — no live forecast`
    expect(lastRunOf(JOB_FORECAST)).toMatchObject({ state: 'succeeded', message: `procurement.forecast: ${[noBacktest, needs('milling_wheat'), needs('soymeal'), needs('sugar')].join(' · ')}` })
    nothingStored()

    // The stand-in's backtest names no conformal sidecar: it hands nothing over, and the reason changes with it.
    runJob(JOB_BACKTEST, { line: 'corn' })
    await settled(JOB_BACKTEST)
    const [bt] = listRuns({ kind: 'backtest', commodity: 'corn' })
    runJob(JOB_FORECAST, { line: 'corn' })
    await settled(JOB_FORECAST)
    const noState = uncalibratedMessage('corn', `calibration: backtest run ${bt.id} holds no conformal state (no backtest origin) — ${own}`, '2024-01-15', '2023-12-31')
    expect(lastRunOf(JOB_FORECAST)).toMatchObject({ state: 'succeeded', message: `procurement.forecast: ${noState}` })
    nothingStored()

    // params.uncalibrated: the Stage 8 behaviour, the calibration note in the summary; the month closes.
    runJob(JOB_FORECAST, { line: 'corn', uncalibrated: true })
    await settled(JOB_FORECAST)
    expect(lastRunOf(JOB_FORECAST)).toMatchObject({
      state: 'succeeded',
      message: expect.stringMatching(new RegExp(`^procurement\\.forecast: corn: live forecast for 2023-12-31 \\(run \\d+\\) — 12 vintage\\(s\\) stored; calibration: backtest run ${bt.id} holds no conformal state`)),
    })
    expect(readLive({ commodity: 'corn' })).toHaveLength(12)
    expect(getSetting(lastOriginKey('corn'), null)).toBe('2023-12-31')
    expect(calls.map((c) => c[0])).toEqual(['backtest', 'forecast'])
  })

  it('the CLI forecast command shares the guard: not forecast and exit 0 without a calibrated backtest; uncalibrated=yes stores and prints the fan', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    const refused = await runCli(['forecast', 'line=corn'])
    expect(refused.code).toBe(0)
    expect(refused.err).toEqual([])
    expect(refused.out).toContain(uncalibratedMessage('corn', "calibration: no stored backtest — the live bands are the models' own", '2024-01-15', '2023-12-31'))
    expect(refused.tables).toEqual([])
    expect(listRuns({ kind: 'live' })).toEqual([])
    expect(calls).toEqual([])

    const stored = await runCli(['forecast', 'line=corn', 'uncalibrated=yes'])
    expect(stored.code).toBe(0)
    expect(stored.out).toContainEqual(expect.stringMatching(/^corn: live forecast for 2023-12-31 \(run \d+\) — 12 vintage\(s\) stored; calibration: no stored backtest — the live bands are the models' own$/))
    expect(stored.tables).toHaveLength(1) // the fan of the stored vintages
    expect(readLive({ commodity: 'corn' })).toHaveLength(12)
    expect(calls).toEqual([['forecast', '--data-dir', resolve(tmp, 'corn'), '--origin', '2023-12-31']])
    expect(listRuns({ kind: 'live' })[0]?.jobRunId).toBeNull() // a command-line run
  })

  it('procurement.score writes the actuals then scores the vintages whose month ended; nothing due is still a success', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    runJob(JOB_FORECAST, { line: 'corn', uncalibrated: true }) // no backtest stored: the models' own bands, asked for
    await settled(JOB_FORECAST)
    seedZc('2024-02-20')
    vi.setSystemTime(new Date('2024-02-20T23:00:00Z'))
    expect(runJob(JOB_SCORE).state).toBe('running')
    await settled(JOB_SCORE)
    expect(lastRunOf(JOB_SCORE)).toMatchObject({ state: 'succeeded', message: expect.stringMatching(/^procurement\.score: actuals 109 written \(109 new, 0 revised\) · corn: 1 live vintage\(s\) scored \(run \d+\) · milling_wheat: no live vintage due for scoring/) })
    expect(readLiveScores({ commodity: 'corn' })).toHaveLength(1)
    runJob(JOB_SCORE, { line: 'corn' })
    await settled(JOB_SCORE)
    expect(lastRunOf(JOB_SCORE)).toMatchObject({ state: 'succeeded', message: 'procurement.score: actuals 0 written (0 new, 0 revised) · corn: no live vintage due for scoring' })
  })

  it('forecast, backtest and score never run together: each refuses with JobBusyError while another runs, and runs once it has finished', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      seedZc('2024-01-15')
      pinClock('2024-01-15T23:00:00Z')
      let release!: () => void
      hold = new Promise<void>((r) => (release = r))
      expect(runJob(JOB_BACKTEST, { line: 'corn' }).state).toBe('running')
      await vi.waitFor(() => expect(calls).toHaveLength(1), WAIT) // inside run.py
      expect(() => runJob(JOB_BACKTEST)).toThrow(JobBusyError) // the registry: one run per job name
      expect(() => assertForecastJobsIdle(JOB_FORECAST)).toThrow(JobBusyError)
      expect(() => assertForecastJobsIdle(JOB_BACKTEST)).not.toThrow()
      for (const job of [JOB_FORECAST, JOB_SCORE]) {
        expect(runJob(job, { line: 'corn' }).state).toBe('running')
        await settled(job)
        expect(lastRunOf(job)).toMatchObject({ state: 'failed', message: `procurement.backtest is running; ${job} starts once it finishes (both write the forecast hand-off folders)` })
      }
      expect(calls).toHaveLength(1)
      release()
      await settled(JOB_BACKTEST)
      expect(lastRunOf(JOB_BACKTEST).state).toBe('succeeded')
      // The stand-in's backtest holds no conformal state: uncalibrated keeps this a forecast through run.py.
      runJob(JOB_FORECAST, { line: 'corn', uncalibrated: true })
      await settled(JOB_FORECAST)
      expect(lastRunOf(JOB_FORECAST).state).toBe('succeeded')
    } finally {
      quiet.mockRestore()
    }
  })

  it('a line that fails does not stop the others; the run fails when every line that ran failed, and a line answering a state never masks it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      seedRoot('ZC', '2024-01-15')
      seedRoot('ZW', '2024-01-15')
      pinClock('2024-01-15T23:00:00Z')
      failFor = (dir) => (dir.endsWith('corn') ? 'run.py backtest exited with 1: MemoryError' : null)
      runJob(JOB_BACKTEST)
      await settled(JOB_BACKTEST)
      const one = lastRunOf(JOB_BACKTEST)
      expect(one.state).toBe('succeeded')
      expect(one.message).toMatch(/^procurement\.backtest: corn: failed — run\.py backtest exited with 1: MemoryError · milling_wheat: backtest run \d+ — 0 origins, .* · soymeal: needs 96 months .* · sugar: needs 96 months .*$/)
      expect(listRuns({ kind: 'backtest', commodity: 'corn' })).toEqual([expect.objectContaining({ status: 'failed', error: 'run.py backtest exited with 1: MemoryError' })])
      expect(listRuns({ kind: 'backtest', commodity: 'milling_wheat' })).toEqual([expect.objectContaining({ status: 'succeeded' })])

      // No interpreter: every line with history fails; soymeal's and sugar's needs-96 answers must not turn the run into a success.
      const noPython = 'No Python interpreter found for the procurement pipeline (set PROC_PYTHON, run npm run proc:venv, or install Python 3 and pip install -r ml/procurement/requirements.txt)'
      failFor = () => noPython
      runJob(JOB_BACKTEST)
      await settled(JOB_BACKTEST)
      const none = lastRunOf(JOB_BACKTEST)
      expect(none.state).toBe('failed')
      expect(none.message).toBe(
        `procurement.backtest: corn: failed — ${noPython} · milling_wheat: failed — ${noPython} · soymeal: needs 96 months of contract history; 0 available — no backtest origin (Python not started) · sugar: needs 96 months of contract history; 0 available — no backtest origin (Python not started)`,
      )

      failFor = (dir) => (dir.endsWith('corn') ? 'run.py backtest exited with 1: MemoryError' : null)
      runJob(JOB_BACKTEST, { line: 'corn' })
      await settled(JOB_BACKTEST)
      expect(lastRunOf(JOB_BACKTEST)).toMatchObject({ state: 'failed', message: 'procurement.backtest: corn: failed — run.py backtest exited with 1: MemoryError' })
    } finally {
      quiet.mockRestore()
    }
  })

  // -------------------------------------------------------------------------
  // procurement.backtest params.kind (Stage 9 decision 18): inside this describe so that a refusal
  // that did not happen could only ever reach the run.py stand-in, never a real interpreter.
  // -------------------------------------------------------------------------

  it('kind forecast is Stage 8’s run: the same message and run.py call with or without kind, and never the decision backtest', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    runJob(JOB_BACKTEST, { line: 'corn' })
    await settled(JOB_BACKTEST)
    const plain = lastRunOf(JOB_BACKTEST)
    expect(runJob(JOB_BACKTEST, { kind: 'forecast', line: 'corn' }).state).toBe('running')
    await settled(JOB_BACKTEST)
    const forecast = lastRunOf(JOB_BACKTEST)
    const runIdFree = (m: string): string => m.replace(/backtest run \d+/, 'backtest run N')
    expect([plain.state, forecast.state]).toEqual(['succeeded', 'succeeded'])
    expect(plain.message).toMatch(/^procurement\.backtest: corn: backtest run \d+ — 0 origins, 0 scored at h6 /)
    expect(runIdFree(forecast.message)).toBe(runIdFree(plain.message))
    expect(calls).toEqual([0, 1].map(() => ['backtest', '--data-dir', resolve(tmp, 'corn'), '--budget-sec', '1800']))
    expect(engine.calls).toEqual([])
    expect(listStrategyRuns()).toEqual([])
  })

  it('kind strategy runs the decision backtest: every line with a landed path its own run carrying the job_runs id, the others their state; no Python, no forecast run', async () => {
    expect(runJob(JOB_BACKTEST, { kind: 'strategy', asOf: STRATEGY_AS_OF }).state).toBe('running')
    await settled(JOB_BACKTEST)
    const job = lastJobRun(JOB_BACKTEST)
    expect(job.state).toBe('succeeded') // the lines only stated why they have none: nothing ran and failed
    expect(job.message).toMatch(new RegExp(`^procurement\\.backtest: strategy backtest as of ${STRATEGY_AS_OF}: 0 of 4 lines · unavailable: corn \\(No decision backtest: no complete month of ZC history`))
    expect(job.message).toMatch(/ · no decision backtest: malt, sugar, molasses, ethanol$/)
    expect(engine.calls).toEqual([{ asOf: STRATEGY_AS_OF, line: undefined }])
    expect(calls).toEqual([])
    expect(listRuns()).toEqual([])
    expect(listStrategyRuns({ kind: 'backtest' }).map((r) => [r.commodity, r.status, r.jobRunId])).toEqual(['soymeal', 'milling_wheat', 'feed_wheat', 'corn'].map((c) => [c, 'succeeded', job.id]))
    expect(job.logs.some((l) => l.startsWith('corn: inputs read in '))).toBe(true) // the engine's own line per line

    // params.line is the line itself, never its price run: feed wheat is its own run, malt its explicit state.
    runJob(JOB_BACKTEST, { kind: 'strategy', line: 'feed_wheat', asOf: STRATEGY_AS_OF })
    await settled(JOB_BACKTEST)
    expect(lastJobRun(JOB_BACKTEST).state).toBe('succeeded')
    expect(listStrategyRuns({ kind: 'backtest' })[0]).toMatchObject({ commodity: 'feed_wheat' })
    runJob(JOB_BACKTEST, { kind: 'strategy', line: 'malt' })
    await settled(JOB_BACKTEST)
    expect(lastJobRun(JOB_BACKTEST)).toMatchObject({ state: 'succeeded', message: expect.stringMatching(/^procurement\.backtest: strategy backtest as of \d{4}-\d{2}-\d{2}: 0 of 0 lines · no decision backtest: malt$/) })
    expect(engine.calls.slice(1)).toEqual([
      { asOf: STRATEGY_AS_OF, line: 'feed_wheat' },
      { asOf: new Date().toISOString().slice(0, 10), line: 'malt' }, // UTC today when omitted
    ])
    expect(calls).toEqual([])
  })

  it('kind both runs the forecast backtest of the price run, then the decision backtest of the line itself, in one summary', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    engine.fake = fakeBacktest('2024-01-15', [{ line: 'corn', status: 'succeeded' }])
    expect(runJob(JOB_BACKTEST, { kind: 'both', line: 'corn', budgetSec: 90 }).state).toBe('running')
    await settled(JOB_BACKTEST)
    const job = lastJobRun(JOB_BACKTEST)
    expect(job.state).toBe('succeeded')
    expect(job.message).toMatch(/^procurement\.backtest: corn: backtest run \d+ — 0 origins, .* · strategy backtest as of 2024-01-15: corn succeeded$/)
    expect(calls).toEqual([['backtest', '--data-dir', resolve(tmp, 'corn'), '--budget-sec', '90']])
    expect(engine.calls).toEqual([{ asOf: '2024-01-15', line: 'corn' }])
    expect(job.logs).toContain('corn: decision backtest succeeded (run #900) — corn succeeded')

    runJob(JOB_BACKTEST, { kind: 'both', line: 'feed_wheat' })
    await settled(JOB_BACKTEST)
    expect(engine.calls.at(-1)).toEqual({ asOf: '2024-01-15', line: 'feed_wheat' }) // the decision backtest of feed wheat itself
    expect(lastJobRun(JOB_BACKTEST).message).toMatch(/^procurement\.backtest: milling_wheat: needs 96 months .* · strategy backtest as of 2024-01-15: corn succeeded$/) // the forecast backtest of its price run
  })

  it('bad params of a kind fail before anything runs: an as-of for kind forecast, a budget for kind strategy, an unknown kind, a future or impossible as-of, a both without a price run', async () => {
    expect(await zodIssuesOf(runBacktestJob(ctx, { asOf: '2026-11-01' }))).toEqual([['custom', 'asOf']])
    expect(await zodIssuesOf(runBacktestJob(ctx, { kind: 'forecast', asOf: '2026-11-01' }))).toEqual([['custom', 'asOf']])
    expect(await zodIssuesOf(runBacktestJob(ctx, { kind: 'strategy', budgetSec: 60 }))).toEqual([['custom', 'budgetSec']])
    expect(await zodIssuesOf(runBacktestJob(ctx, { kind: 'decision' }))).toEqual([['invalid_value', 'kind']])
    expect(await zodIssuesOf(runBacktestJob(ctx, { kind: 'strategy', asOf: '2026-02-30' }))).toEqual([['custom', 'asOf']])
    await expect(runBacktestJob(ctx, { kind: 'forecast', asOf: '2026-11-01' })).rejects.toThrow(BACKTEST_ASOF_FORECAST)
    await expect(runBacktestJob(ctx, { kind: 'strategy', budgetSec: 60 })).rejects.toThrow(BACKTEST_BUDGET_STRATEGY)
    await expect(runBacktestJob(ctx, { kind: 'strategy', asOf: '2099-01-01' })).rejects.toThrow(StrategyAsOfError)
    await expect(runBacktestJob(ctx, { kind: 'both', asOf: '2099-01-01' })).rejects.toThrow(/^as-of 2099-01-01 is in the future/)
    await expect(runBacktestJob(ctx, { kind: 'both', line: 'malt' })).rejects.toThrow('malt has no listed future: no price forecast (a cost build-up applies)')
    expect(calls).toEqual([])
    expect(engine.calls).toEqual([])
    expect(listRuns()).toEqual([])
    expect(listStrategyRuns()).toEqual([])
  })

  it('the decision backtest joins the forecast mutual exclusion both ways; the strategy run stays outside it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      seedZc('2024-01-15')
      pinClock('2024-01-15T23:00:00Z')
      // A forecast job runs: the decision backtest is refused before it reads or writes anything.
      let release!: () => void
      hold = new Promise<void>((r) => (release = r))
      // No backtest is stored here: uncalibrated keeps the forecast running into run.py (Stage 10's guard would answer first).
      expect(runJob(JOB_FORECAST, { line: 'corn', uncalibrated: true }).state).toBe('running')
      await vi.waitFor(() => expect(calls).toHaveLength(1), WAIT) // inside run.py
      for (const params of [{ kind: 'strategy' }, { kind: 'both' }]) {
        expect(runJob(JOB_BACKTEST, params).state).toBe('running')
        await settled(JOB_BACKTEST)
        expect(lastRunOf(JOB_BACKTEST)).toMatchObject({ state: 'failed', message: 'procurement.forecast is running; procurement.backtest starts once it finishes (both write the forecast hand-off folders)' })
      }
      expect(engine.calls).toEqual([])
      expect(listStrategyRuns()).toEqual([])
      release()
      await settled(JOB_FORECAST)
      expect(lastRunOf(JOB_FORECAST).state).toBe('succeeded')
      hold = null

      // The decision backtest runs: forecast and score are refused; the strategy run is not.
      let releaseEngine!: () => void
      engine.gate = new Promise<void>((r) => (releaseEngine = r))
      engine.fake = fakeBacktest('2024-01-15', [{ line: 'corn', status: 'succeeded' }])
      expect(runJob(JOB_BACKTEST, { kind: 'strategy' }).state).toBe('running')
      await vi.waitFor(() => expect(engine.calls).toHaveLength(1), WAIT) // inside the decision backtest
      expect(() => assertForecastJobsIdle(JOB_FORECAST)).toThrow(JobBusyError)
      expect(() => assertForecastJobsIdle(JOB_SCORE)).toThrow(JobBusyError)
      for (const job of [JOB_FORECAST, JOB_SCORE]) {
        expect(runJob(job, { line: 'corn' }).state).toBe('running')
        await settled(job)
        expect(lastRunOf(job)).toMatchObject({ state: 'failed', message: `procurement.backtest is running; ${job} starts once it finishes (both write the forecast hand-off folders)` })
      }
      expect(calls).toHaveLength(1)
      expect(runJob(JOB_STRATEGY, { line: 'malt', paths: 200 }).state).toBe('running')
      await jobSettled(JOB_STRATEGY)
      expect(lastJobRun(JOB_STRATEGY)).toMatchObject({ state: 'succeeded', message: 'strategy as of 2024-01-15: 1 of 1 line (0 recommendations) · value triggers: none' })
      releaseEngine()
      await settled(JOB_BACKTEST)
      expect(lastRunOf(JOB_BACKTEST)).toMatchObject({ state: 'succeeded', message: 'procurement.backtest: strategy backtest as of 2024-01-15: corn succeeded' })
    } finally {
      quiet.mockRestore()
    }
  })

  it('a decision-backtest line stating why it has none never fails the run nor masks a failure; the run fails only when every line that ran, across both kinds, failed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      seedZc('2024-01-15')
      pinClock('2024-01-15T23:00:00Z')
      const day = '2024-01-15'
      const run = async (params: Record<string, unknown>): Promise<{ state: string; message: string }> => {
        runJob(JOB_BACKTEST, params)
        await settled(JOB_BACKTEST)
        return lastRunOf(JOB_BACKTEST)
      }
      engine.fake = fakeBacktest(day, [
        { line: 'corn', status: 'failed' },
        { line: 'milling_wheat', status: 'unavailable' },
        { line: 'malt', status: 'empty' },
      ])
      expect(await run({ kind: 'strategy' })).toMatchObject({ state: 'failed', message: `procurement.backtest: strategy backtest as of ${day}: corn failed, milling_wheat unavailable, malt empty` })
      engine.fake = fakeBacktest(day, [
        { line: 'corn', status: 'failed' },
        { line: 'soymeal', status: 'succeeded' },
      ])
      expect((await run({ kind: 'strategy' })).state).toBe('succeeded')
      engine.fake = fakeBacktest(day, [{ line: 'sugar', status: 'empty' }])
      expect(await run({ kind: 'strategy', line: 'sugar' })).toMatchObject({ state: 'succeeded', message: `procurement.backtest: strategy backtest as of ${day}: sugar empty` }) // nothing ran: not a failure
      engine.fake = fakeBacktest(day, [{ line: 'corn', status: 'unavailable' }])
      expect((await run({ kind: 'strategy', line: 'corn' })).state).toBe('succeeded')

      // kind both: the forecast half's stored line keeps a failed decision backtest from failing the run, and the other way round.
      engine.fake = fakeBacktest(day, [{ line: 'corn', status: 'failed' }])
      expect((await run({ kind: 'both', line: 'corn' })).state).toBe('succeeded')
      failFor = (dir) => (dir.endsWith('corn') ? 'run.py backtest exited with 1: MemoryError' : null)
      engine.fake = fakeBacktest(day, [{ line: 'corn', status: 'succeeded' }])
      expect((await run({ kind: 'both', line: 'corn' })).state).toBe('succeeded')
      engine.fake = fakeBacktest(day, [{ line: 'corn', status: 'failed' }])
      expect(await run({ kind: 'both', line: 'corn' })).toMatchObject({ state: 'failed', message: `procurement.backtest: corn: failed — run.py backtest exited with 1: MemoryError · strategy backtest as of ${day}: corn failed` })
    } finally {
      quiet.mockRestore()
    }
  })

  it('kind both: a throw of the decision backtest after the forecast half ran is one failed line named in the summary; kind strategy fails with it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      seedZc('2024-01-15')
      pinClock('2024-01-15T23:00:00Z')
      engine.throwWith = 'boom'
      runJob(JOB_BACKTEST, { kind: 'both', line: 'corn' })
      await settled(JOB_BACKTEST)
      const both = lastJobRun(JOB_BACKTEST)
      expect(both.state).toBe('succeeded')
      expect(both.message).toMatch(/^procurement\.backtest: corn: backtest run \d+ — 0 origins, .* · decision backtest: failed — boom$/)
      expect(both.logs).toContain('decision backtest: failed — boom')
      expect(listRuns({ kind: 'backtest', commodity: 'corn' })).toEqual([expect.objectContaining({ status: 'succeeded' })]) // the forecast half's run stands

      failFor = () => 'run.py backtest exited with 1: MemoryError'
      runJob(JOB_BACKTEST, { kind: 'both', line: 'corn' })
      await settled(JOB_BACKTEST)
      expect(lastJobRun(JOB_BACKTEST)).toMatchObject({ state: 'failed', message: 'procurement.backtest: corn: failed — run.py backtest exited with 1: MemoryError · decision backtest: failed — boom' })

      runJob(JOB_BACKTEST, { kind: 'strategy' })
      await settled(JOB_BACKTEST)
      expect(lastJobRun(JOB_BACKTEST)).toMatchObject({ state: 'failed', message: 'boom' })
    } finally {
      quiet.mockRestore()
    }
  })
})

// ---------------------------------------------------------------------------
// MUST STAY THE LAST DESCRIBE OF THIS FILE. vi.resetModules() leaves the fresh module graph in the
// module cache, and runStrategy loads simulateGroup with a call-time import('../jobs.js'): any test
// after this one would get the fresh jobs.js, whose connection is this test's in-memory database, so
// its CFaR would read a stale, empty store.
// ---------------------------------------------------------------------------

describe('the boot sweep at registration (a fresh process)', () => {
  it('registerProcurementJobs runs the strategy sweep at its first call in a process, and only then', async () => {
    // A fresh module graph (a fresh registry, connection and `registered` flag), as a server boot has.
    vi.resetModules()
    const client = await import('../db/client.js')
    client.useTestDb()
    const procRepo = await import('./repo.js')
    procRepo.ensureProcurement()
    const repo = await import('./strategy/repo.js')
    const jobs = await import('./jobs.js')
    const open = (jobRunId: number | null): number => repo.createStrategyRun({ kind: 'recommend', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: procRepo.currentPolicy().version, jobRunId })
    const byJob = open(7)
    const cli = open(null)
    jobs.registerProcurementJobs()
    expect(repo.getStrategyRun(byJob)).toMatchObject({ status: 'failed', error: 'Interrupted: the server restarted while its job ran (no job survives a restart)' })
    expect(repo.getStrategyRun(cli)?.status).toBe('running') // a fresh command-line run is left to its own process
    const later = open(8)
    jobs.registerProcurementJobs() // once per process: no second sweep
    expect(repo.getStrategyRun(later)?.status).toBe('running')
  })

  it('a strategy sweep that throws is logged and never stops the registration: the six jobs still register, so the API still boots', async () => {
    vi.resetModules()
    const client = await import('../db/client.js')
    client.useTestDb()
    const procRepo = await import('./repo.js')
    procRepo.ensureProcurement()
    const registry = await import('../jobs/registry.js') // the fresh graph's registry: the file's own import already holds the six jobs
    const repo = await import('./strategy/repo.js')
    const jobs = await import('./jobs.js')
    const procurementJobs = (): string[] => registry.listJobs().map((j) => j.name).filter((n) => n.startsWith('procurement.'))
    const byJob = repo.createStrategyRun({ kind: 'recommend', commodity: 'corn', asOf: '2026-11-11', params: {}, manifest: {}, policyVersion: procRepo.currentPolicy().version, jobRunId: 7 })
    expect(procurementJobs()).toEqual([])
    const errors: string[] = []
    const quiet = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      errors.push(a.map(String).join(' '))
    })
    failing.running = 'test: a stored strategy run the sweep cannot read'
    try {
      expect(() => jobs.registerProcurementJobs()).not.toThrow()
    } finally {
      quiet.mockRestore()
      failing.running = null
    }
    expect(errors).toEqual(['[procurement] strategy boot sweep failed: test: a stored strategy run the sweep cannot read'])
    expect(procurementJobs()).toEqual([...jobs.PROCUREMENT_JOBS])
    expect(repo.getStrategyRun(byJob)?.status).toBe('running') // the sweep never reached it: it stays 'running'
  })
})
