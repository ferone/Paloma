import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb, useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertMacro } from '../db/shared-repo.js'
import { jobStatus, listJobs, runJob, type JobContext } from '../jobs/registry.js'
import { setEnabledModules } from '../lib/modules.js'
import { PROC_COMMODITY_IDS, monthRange, type BudgetRow, type Hedge, type RequirementLine } from '../../shared/procurement.js'
import { DATA_SOURCE_IDS } from '../../shared/procurement/dataApi.js'
import { DRIVER_JOB } from '../../shared/procurement/drivers.js'
import { readLastRun } from './data/refresh.js'
import {
  DATA_REFRESH_DESCRIPTION,
  JOB_DATA_REFRESH,
  JOB_MARK,
  MARK_DESCRIPTION,
  PROCUREMENT_JOBS,
  RISK_HORIZON_MONTHS,
  SKIPPED_MODULE_OFF,
  dataRefreshParamsSchema,
  registerProcurementJobs,
  runDataRefresh,
  runMark,
  type GroupTotals,
} from './jobs.js'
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
  it('registers the data refresh and the mark once each, with their contract descriptions; the six job names are documented', () => {
    registerProcurementJobs()
    registerProcurementJobs()
    const jobs = listJobs().filter((j) => (PROCUREMENT_JOBS as readonly string[]).includes(j.name))
    expect(jobs.map((j) => j.name)).toEqual([JOB_DATA_REFRESH, JOB_MARK])
    expect(jobs.find((j) => j.name === JOB_MARK)?.description).toBe(MARK_DESCRIPTION)
    expect(jobs.find((j) => j.name === JOB_DATA_REFRESH)?.description).toBe(DATA_REFRESH_DESCRIPTION)
    expect(PROCUREMENT_JOBS).toEqual(['procurement.data.refresh', 'procurement.mark', 'procurement.forecast', 'procurement.score', 'procurement.strategy', 'procurement.backtest'])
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
