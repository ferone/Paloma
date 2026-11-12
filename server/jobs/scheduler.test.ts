import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { listJobs, registerJob } from './registry.js'
import { setSetting } from '../db/repo.js'
import {
  DEFAULT_SCHEDULE,
  SCHEDULE_KEY,
  getScheduleConfig,
  getScheduleStatus,
  isDefaultSchedule,
  isDue,
  nextRunAt,
  runScheduledJobs,
  schedulerAllowed,
  setScheduleConfig,
  tick,
} from './scheduler.js'

const cfg = { ...DEFAULT_SCHEDULE, enabled: true, timeUtc: '22:30', jobs: [] as string[] }
const at = (iso: string) => new Date(iso)

describe('scheduler timing', () => {
  it('is due after the configured UTC time on weekdays only, once per day', () => {
    expect(isDue(cfg, at('2026-09-30T22:29:00Z'), null)).toBe(false)
    expect(isDue(cfg, at('2026-09-30T22:30:00Z'), null)).toBe(true)
    expect(isDue(cfg, at('2026-09-30T23:10:00Z'), '2026-09-30')).toBe(false)
    expect(isDue(cfg, at('2026-10-03T23:00:00Z'), null)).toBe(false) // Saturday
    expect(isDue({ ...cfg, skipWeekends: false }, at('2026-10-03T23:00:00Z'), null)).toBe(true)
    expect(isDue({ ...cfg, enabled: false }, at('2026-09-30T23:00:00Z'), null)).toBe(false)
  })
  it('computes the next run, skipping weekends and completed days', () => {
    expect(nextRunAt(cfg, at('2026-09-30T10:00:00Z'), null)?.toISOString()).toBe('2026-09-30T22:30:00.000Z')
    expect(nextRunAt(cfg, at('2026-10-02T23:00:00Z'), '2026-10-02')?.toISOString()).toBe('2026-10-05T22:30:00.000Z')
    expect(nextRunAt({ ...cfg, enabled: false }, at('2026-09-30T10:00:00Z'), null)).toBeNull()
  })
})

describe('scheduler defaults', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('is ON with the full daily job list for an install that never saved a schedule', () => {
    expect(isDefaultSchedule()).toBe(true)
    const c = getScheduleConfig()
    expect(c).toMatchObject({ enabled: true, timeUtc: '22:30', skipWeekends: true })
    // Ingestion first, then everything that reads it; the NAV snapshot last.
    expect(c.jobs).toEqual([
      'marketdata.yahoo',
      'marketdata.databento.incremental',
      'macro.refresh',
      'procurement.data.refresh',
      'quant.recompute',
      'ml.infer',
      'procurement.score',
      'procurement.forecast',
      'procurement.mark',
      'procurement.strategy',
      'portfolio.nav',
    ])
    // The procurement data refresh runs after the macro refresh (FRED, COT) and before the engine that reads both.
    expect(c.jobs.indexOf('macro.refresh')).toBeLessThan(c.jobs.indexOf('procurement.data.refresh'))
    expect(c.jobs.indexOf('procurement.data.refresh')).toBeLessThan(c.jobs.indexOf('quant.recompute'))
    const s = getScheduleStatus(at('2026-09-30T10:00:00Z'))
    expect(s.isDefault).toBe(true)
    expect(s.nextRunAt).toBe('2026-09-30T22:30:00.000Z')
    expect(isDue(c, at('2026-09-30T22:31:00Z'), null)).toBe(true)
  })

  it('orders the procurement jobs: data first, scoring before the month’s forecast, the forecast and the mark before the strategy; the backtest never scheduled', () => {
    const jobs = DEFAULT_SCHEDULE.jobs
    const pos = (name: string): number => {
      const i = jobs.indexOf(name)
      expect(i, `${name} is in the default list`).toBeGreaterThanOrEqual(0)
      return i
    }
    const procurement = jobs.filter((j) => j.startsWith('procurement.'))
    expect(procurement).toEqual(['procurement.data.refresh', 'procurement.score', 'procurement.forecast', 'procurement.mark', 'procurement.strategy'])
    // Data first: the refresh before every procurement job that reads what it stored, and after the market and macro ingestion.
    for (const j of ['marketdata.yahoo', 'marketdata.databento.incremental', 'macro.refresh']) expect(pos(j)).toBeLessThan(pos('procurement.data.refresh'))
    for (const j of procurement.slice(1)) expect(pos('procurement.data.refresh')).toBeLessThan(pos(j))
    // The four daily procurement jobs run after the fund's engines (quant, ML) and before the NAV snapshot, which stays last.
    for (const j of procurement.slice(1)) {
      expect(pos('ml.infer')).toBeLessThan(pos(j))
      expect(pos(j)).toBeLessThan(pos('portfolio.nav'))
    }
    expect(jobs.at(-1)).toBe('portfolio.nav')
    expect(pos('procurement.score')).toBeLessThan(pos('procurement.forecast')) // the month just ended is scored before the new origin is forecast
    expect(pos('procurement.forecast')).toBeLessThan(pos('procurement.strategy')) // the cards read the live forecast cell
    expect(pos('procurement.mark')).toBeLessThan(pos('procurement.strategy')) // the mark before the strategy
    expect(jobs).not.toContain('procurement.backtest') // minutes per line through run.py: never scheduled
    expect(new Set(jobs).size).toBe(jobs.length)
  })

  it('respects an explicitly saved "off" (and any other saved choice)', () => {
    setScheduleConfig({ ...DEFAULT_SCHEDULE, enabled: false })
    expect(isDefaultSchedule()).toBe(false)
    expect(getScheduleConfig().enabled).toBe(false)
    expect(getScheduleStatus(at('2026-09-30T23:00:00Z'))).toMatchObject({ enabled: false, nextRunAt: null, isDefault: false })
    setScheduleConfig({ ...DEFAULT_SCHEDULE, timeUtc: '23:15', jobs: ['portfolio.nav'] })
    expect(getScheduleConfig()).toMatchObject({ enabled: true, timeUtc: '23:15', jobs: ['portfolio.nav'] })
  })

  it('a saved config from before the default flipped keeps its explicit enabled flag', () => {
    setSetting(SCHEDULE_KEY, { enabled: false, timeUtc: '22:30', skipWeekends: true, jobs: ['marketdata.yahoo'] })
    expect(getScheduleConfig().enabled).toBe(false)
  })

  it('a schedule saved before a job joined the default list does not gain it', () => {
    // The six jobs an install saved before the procurement data refresh existed.
    const saved = ['marketdata.yahoo', 'marketdata.databento.incremental', 'macro.refresh', 'quant.recompute', 'ml.infer', 'portfolio.nav']
    setSetting(SCHEDULE_KEY, { enabled: true, timeUtc: '22:30', skipWeekends: true, jobs: saved })
    expect(isDefaultSchedule()).toBe(false)
    expect(getScheduleConfig().jobs).toEqual(saved)
    expect(getScheduleStatus(at('2026-09-30T10:00:00Z')).jobs).toEqual(saved)
    // Saving only the on/off switch (Settings → Daily refresh sends the list it was given) keeps it that way.
    setScheduleConfig({ ...getScheduleConfig(), enabled: false })
    expect(getScheduleConfig().jobs).toEqual(saved)
  })

  it('a schedule saved before the four daily procurement jobs joined the list keeps its own (the demo database’s shape)', () => {
    // data/demo.db's saved list on 2026-11-12: the data refresh is its only procurement job.
    const saved = ['marketdata.yahoo', 'macro.refresh', 'procurement.data.refresh', 'quant.recompute', 'ml.infer', 'portfolio.nav']
    setSetting(SCHEDULE_KEY, { enabled: true, timeUtc: '22:30', skipWeekends: true, jobs: saved })
    expect(getScheduleConfig().jobs).toEqual(saved)
    const status = getScheduleStatus(at('2026-11-12T10:00:00Z'))
    expect(status).toMatchObject({ isDefault: false, jobs: saved })
    for (const j of ['procurement.score', 'procurement.forecast', 'procurement.mark', 'procurement.strategy']) expect(status.jobs).not.toContain(j)
  })

  it('never runs in OFFLINE or SCHEDULER=0 processes', () => {
    expect(schedulerAllowed({})).toBe(true)
    expect(schedulerAllowed({ OFFLINE: '1' })).toBe(false)
    expect(schedulerAllowed({ SCHEDULER: '0' })).toBe(false)
  })
})

describe('scheduler runs', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('validates and persists config', () => {
    expect(getScheduleConfig()).toEqual(DEFAULT_SCHEDULE)
    expect(() => setScheduleConfig({ ...cfg, timeUtc: '25:00' })).toThrow()
    setScheduleConfig({ ...cfg, jobs: ['a.b', 'a.b', 'c'] })
    expect(getScheduleConfig()).toMatchObject({ enabled: true, jobs: ['a.b', 'c'] })
  })

  it('runs registered jobs in order and tolerates unknown ones', async () => {
    const order: string[] = []
    registerJob('t.sched.one', 'test', async () => {
      order.push('one')
    })
    registerJob('t.sched.two', 'test', async () => {
      order.push('two')
      throw new Error('nope')
    })
    const run = await runScheduledJobs({ ...cfg, jobs: ['t.sched.one', 'macro.not-yet', 't.sched.two'] }, { pollMs: 1 })
    expect(order).toEqual(['one', 'two'])
    expect(run.results).toEqual([
      { job: 't.sched.one', outcome: 'succeeded' },
      { job: 'macro.not-yet', outcome: 'skipped (not registered)' },
      { job: 't.sched.two', outcome: 'failed' },
    ])
    expect(run.finishedAt).not.toBeNull()
  })

  it('runs the default list in a process where the procurement data refresh is not registered: skipped and reported, never fatal', async () => {
    // No domain router is loaded here, so no default job is registered; one stand-in proves the run goes on past the gap.
    const STAND_IN = 'quant.recompute'
    const order: string[] = []
    registerJob(STAND_IN, 'test stand-in', async () => {
      order.push(STAND_IN)
    })
    // GUARD, before anything runs: this test hands the PRODUCTION list to the runner. It may only do
    // so while the stand-in is the one name of that list this process has registered — a domain
    // module imported here one day would otherwise have its real job (a download, a paid pull) started.
    const notRegistered = DEFAULT_SCHEDULE.jobs.filter((j) => j !== STAND_IN)
    expect(listJobs().map((j) => j.name).filter((n) => DEFAULT_SCHEDULE.jobs.includes(n))).toEqual([STAND_IN])
    expect(getScheduleStatus(at('2026-09-30T10:00:00Z')).unknownJobs).toEqual(notRegistered)
    expect(notRegistered).toEqual(expect.arrayContaining(['procurement.data.refresh', 'procurement.score', 'procurement.forecast', 'procurement.mark', 'procurement.strategy']))

    const run = await runScheduledJobs(DEFAULT_SCHEDULE, { pollMs: 1 })
    // Every name of the list has an outcome, in order: the stand-in ran, all the others were skipped.
    expect(run.results).toEqual(DEFAULT_SCHEDULE.jobs.map((job) => ({ job, outcome: job === STAND_IN ? 'succeeded' : 'skipped (not registered)' })))
    expect(order).toEqual([STAND_IN])
    expect(run.finishedAt).not.toBeNull()
  })

  it('tick runs once per due day and reports unknown jobs in status', async () => {
    let n = 0
    registerJob('t.sched.count', 'test', async () => {
      n++
    })
    setScheduleConfig({ ...cfg, jobs: ['t.sched.count', 'ml.predict.unknown'] })
    expect(await tick(at('2026-09-30T21:00:00Z'))).toBe(false)
    expect(await tick(at('2026-09-30T22:31:00Z'))).toBe(true)
    await new Promise((r) => setTimeout(r, 10))
    expect(await tick(at('2026-09-30T23:00:00Z'))).toBe(false)
    expect(n).toBe(1)
    const s = getScheduleStatus(at('2026-09-30T23:00:00Z'))
    expect(s.lastRun?.date).toBe('2026-09-30')
    expect(s.unknownJobs).toEqual(['ml.predict.unknown'])
    expect(s.nextRunAt).toBe('2026-10-01T22:30:00.000Z')
  })
})
