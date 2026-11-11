import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { getDb, useTestDb } from '../db/client.js'
import { getSetting, upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { JobBusyError, jobStatus, listJobs, runJob, type JobContext } from '../jobs/registry.js'
import { setEnabledModules } from '../lib/modules.js'
import { PROC_COMMODITY_IDS, addMonths, monthRange, type BudgetRow, type Hedge, type RequirementLine } from '../../shared/procurement.js'
import { DATA_SOURCE_IDS } from '../../shared/procurement/dataApi.js'
import { DRIVER_JOB } from '../../shared/procurement/drivers.js'
import type { ForecastParams, InputManifest } from '../../shared/procurement/forecast.js'
import { readLastRun } from './data/refresh.js'
import { completeRun, createRun, getRun, listRuns, readLive, readLiveScores } from './forecast/repo.js'
import { __setForecastDepsForTests, backtestTimeoutMs, lastOriginKey, type ForecastDeps } from './forecast/service.js'
import {
  BACKTEST_DESCRIPTION,
  DATA_REFRESH_DESCRIPTION,
  FORECAST_DESCRIPTION,
  FORECAST_FOLDER_JOBS,
  JOB_BACKTEST,
  JOB_DATA_REFRESH,
  JOB_FORECAST,
  JOB_MARK,
  JOB_SCORE,
  MARK_DESCRIPTION,
  MAX_BACKTEST_BUDGET_SEC,
  ORPHANED_RUN_HOURS,
  PROCUREMENT_JOBS,
  RISK_HORIZON_MONTHS,
  SCORE_DESCRIPTION,
  SKIPPED_MODULE_OFF,
  assertForecastJobsIdle,
  dataRefreshParamsSchema,
  failInterruptedForecastRuns,
  registerProcurementJobs,
  runBacktestJob,
  runDataRefresh,
  runForecastJob,
  runMark,
  runScoreJob,
  type GroupTotals,
} from './jobs.js'
import { contractSymbol } from './prices.js'
import { demoCounts, ensureProcurement, latestGroupMark, listGroupMarks, listMarks, openAlerts, upsertBudgets, upsertHedge, upsertRequirements } from './repo.js'

const AS_OF = '2026-11-08'
const SNAP = '2026-11-06'
const PHP = 63.143
const MONTHS = monthRange('2026-11', RISK_HORIZON_MONTHS + 1)
const SUMMARY = /^marked 8 lines · group CFaR95 (₱[\d.,]+( [BM])?|— \(.+\)) · scored \d+ decisions · \d+ alerts open$/

const ctx: JobContext = { progress() {}, log() {}, runId: null }

const req = (month: string, tag: RequirementLine['tag'] = 'live'): RequirementLine => ({ id: `M-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'modeled', p10: 85_000, p50: 90_000, p90: 99_000, derivation: null, modelId: null, asOf: SNAP, tag })

const budget = (month: string): BudgetRow => ({ id: `B-v1-corn-${month}`, fiscalYear: Number(month.slice(0, 4)), version: 1, commodity: 'corn', month, budgetUsdT: 300, budgetPhpT: 300 * 63.65, fxAssumption: 63.65, components: null, setAt: '2026-11-01T00:00:00Z', setBy: 'cfo', tag: 'live' })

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
})

describe('registerProcurementJobs', () => {
  it('registers the data refresh, the mark and the three forecast jobs once each, with their descriptions; the six job names are documented', () => {
    registerProcurementJobs()
    registerProcurementJobs()
    const jobs = listJobs().filter((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j.name))
    expect(jobs.map((j) => j.name)).toEqual([JOB_DATA_REFRESH, JOB_MARK, JOB_FORECAST, JOB_SCORE, JOB_BACKTEST])
    expect(jobs.find((j) => j.name === JOB_MARK)?.description).toBe(MARK_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_DATA_REFRESH)?.description).toBe(DATA_REFRESH_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_FORECAST)?.description).toBe(FORECAST_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_SCORE)?.description).toBe(SCORE_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_BACKTEST)?.description).toBe(BACKTEST_DESCRIPTION)
    expect(PROCUREMENT_JOBS).toEqual(['procurement.data.refresh', 'procurement.mark', 'procurement.forecast', 'procurement.score', 'procurement.strategy', 'procurement.backtest'])
    expect([JOB_FORECAST, JOB_SCORE, JOB_BACKTEST].every((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j))).toBe(true)
    expect(FORECAST_FOLDER_JOBS).toEqual([JOB_FORECAST, JOB_SCORE, JOB_BACKTEST])
    // One literal for the job: the Drivers tab names it (DRIVER_JOB) and the Data Center's freshness matches LIKE 'procurement.data.%'.
    expect(JOB_DATA_REFRESH).toBe('procurement.data.refresh')
    expect(JOB_DATA_REFRESH).toBe(DRIVER_JOB)
    expect(PROCUREMENT_JOBS[0]).toBe(JOB_DATA_REFRESH)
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
    // Never leave a forecast job running into the next test (the registry is process-wide).
    await vi.waitFor(() => expect(FORECAST_FOLDER_JOBS.filter((j) => jobStatus(j)?.state === 'running')).toEqual([]), WAIT)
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
    expect(runJob(JOB_FORECAST, { line: 'corn' }).state).toBe('running')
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

    expect(runJob(JOB_FORECAST, { line: 'corn', force: true }).state).toBe('running')
    await settled(JOB_FORECAST)
    expect(lastRunOf(JOB_FORECAST).message).toMatch(/— 0 vintage\(s\) stored, 12 already stored for that origin \(the first vintage stays\)/)
    expect(readLive({ commodity: 'corn' })).toHaveLength(12)
  })

  it('procurement.score writes the actuals then scores the vintages whose month ended; nothing due is still a success', async () => {
    seedZc('2024-01-15')
    pinClock('2024-01-15T23:00:00Z')
    runJob(JOB_FORECAST, { line: 'corn' })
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
      runJob(JOB_FORECAST, { line: 'corn' })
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
})
