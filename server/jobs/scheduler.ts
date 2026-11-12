import { z } from 'zod'
import type { ScheduleConfig, ScheduleStatus } from '../../shared/marketdata.js'
import { getSetting, setSetting } from '../db/repo.js'
import { JobBusyError, UnknownJobError, jobStatus, listJobs, runJob } from './registry.js'

// Daily scheduler, ON by default. After the CME close (default 22:30 UTC) on
// weekdays it runs a configured list of registered jobs, sequentially, by
// name. Jobs are owned by their domains (marketdata.*, macro.*, ml.*,
// portfolio.nav, quant.recompute…); unknown names are skipped and reported,
// never fatal. Config lives in settings key `scheduler` (an install that never
// saved one runs DEFAULT_SCHEDULE; a saved "off" is always respected); the last
// run in `scheduler.lastRun` so a restart never double-runs a day. Paid pulls
// stay bounded: marketdata.databento.incremental is capped by DATABENTO_BUDGET
// and INCREMENTAL_CAP, and skips itself when Databento is not configured.
//
// The order is ingestion first, then everything that reads it, the NAV snapshot
// last:
// - Data first. procurement.data.refresh (the Commodity Procurement data layer:
//   IMF / FRED prices, freight, FX, PSA, ENSO, SRA, the WASDE / PSD / NASS
//   vintages and the GAIN reports; free sources, cadence-gated per source) runs
//   after macro.refresh (FRED, COT), so the macro-owned series the module reads
//   are current, and before quant.recompute and every procurement job that
//   reads what it stored.
// - Then the four daily procurement jobs, after ml.infer, in this order:
//   procurement.score, procurement.forecast, procurement.mark,
//   procurement.strategy. Scoring before the month's forecast: score is the
//   single actuals writer and scores the vintages whose month has ended, so on
//   the night a month's last settles land the month just ended is scored before
//   the new origin is forecast (the two also exclude each other: they write the
//   same hand-off folders). The forecast before the strategy: the strategy's
//   cards read the line's live forecast cell at its origin. The mark before the
//   strategy: the mark stores the day's ladders, exposure, group cost-at-risk,
//   decision scores and alerts, which the procurement Overview shows on the same
//   row as the strategy's next action, so both stand on the same day's settles
//   (server/procurement/views.ts overviewView). Each is daily-safe: score and
//   forecast spawn Python only when something is due (a month closes once per
//   line; a live forecast without a calibrated backtest is refused and named,
//   never stored: forecast/service.ts), the mark and the strategy never do.
//   procurement.backtest (minutes per line, run.py) is never scheduled. Each
//   procurement job skips itself when its module is switched off.
// - Only an install that never saved a schedule runs this list. A SAVED schedule
//   keeps the jobs it was saved with and does not gain one added here: tick it
//   under Data Center → Jobs → Daily schedule (Settings → Daily refresh links
//   there). A newly ticked job goes to the END of the saved list. Verified on
//   2026-11-12: data/gold.db and data/demo.db both hold saved schedules
//   (gold.db's lists no procurement job; demo.db's lists procurement.data.refresh
//   only), so neither database gains a job from the four added here.
// - Settings → Daily refresh states this list in one sentence
//   (src/features/settings/SchedulerPanel.tsx): a job added here is named there.
// - A name no domain has registered (a procurement job, in a process that never
//   loaded the procurement router) is skipped and reported: 'skipped (not
//   registered)' in the run, ScheduleStatus.unknownJobs in the status. Never fatal.

export const SCHEDULE_KEY = 'scheduler'
const LAST_RUN_KEY = 'scheduler.lastRun'

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  enabled: true,
  timeUtc: '22:30',
  skipWeekends: true,
  jobs: [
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
  ],
}

export const scheduleSchema = z.object({
  enabled: z.boolean(),
  timeUtc: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h, UTC)'),
  skipWeekends: z.boolean(),
  jobs: z.array(z.string().min(1).max(100).regex(/^[\w.:-]+$/)).max(50),
})

type LastRun = NonNullable<ScheduleStatus['lastRun']>

/** True when the install never saved a schedule (DEFAULT_SCHEDULE applies). */
export function isDefaultSchedule(): boolean {
  return getSetting<Partial<ScheduleConfig> | null>(SCHEDULE_KEY, null) === null
}

export function getScheduleConfig(): ScheduleConfig {
  const parsed = scheduleSchema.safeParse({ ...DEFAULT_SCHEDULE, ...getSetting<Partial<ScheduleConfig>>(SCHEDULE_KEY, {}) })
  return parsed.success ? parsed.data : DEFAULT_SCHEDULE
}

export function setScheduleConfig(input: unknown): ScheduleConfig {
  const cfg = scheduleSchema.parse(input)
  cfg.jobs = [...new Set(cfg.jobs)]
  setSetting(SCHEDULE_KEY, cfg)
  return cfg
}

function isWeekend(d: Date): boolean {
  const w = d.getUTCDay()
  return w === 0 || w === 6
}

/** Next run instant strictly after `now`, or null when disabled. PURE. */
export function nextRunAt(cfg: ScheduleConfig, now: Date, lastRunDate: string | null): Date | null {
  if (!cfg.enabled) return null
  const [hh, mm] = cfg.timeUtc.split(':').map(Number)
  for (let k = 0; k < 8; k++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + k, hh, mm))
    const day = d.toISOString().slice(0, 10)
    if (cfg.skipWeekends && isWeekend(d)) continue
    if (day === lastRunDate) continue
    if (d.getTime() <= now.getTime() && k > 0) continue
    // Today's slot already passed but hasn't run yet → it's due now.
    return d.getTime() <= now.getTime() ? now : d
  }
  return null
}

/** Is a run due at `now`? Today's slot has passed, today is eligible and hasn't run. PURE. */
export function isDue(cfg: ScheduleConfig, now: Date, lastRunDate: string | null): boolean {
  if (!cfg.enabled) return false
  if (cfg.skipWeekends && isWeekend(now)) return false
  const today = now.toISOString().slice(0, 10)
  if (lastRunDate === today) return false
  const [hh, mm] = cfg.timeUtc.split(':').map(Number)
  return now.getUTCHours() * 60 + now.getUTCMinutes() >= hh * 60 + mm
}

let running = false
let timer: ReturnType<typeof setInterval> | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitForJob(name: string, pollMs: number, timeoutMs: number): Promise<string> {
  const t0 = Date.now()
  for (;;) {
    const s = jobStatus(name)
    if (!s || s.state !== 'running') return s?.state ?? 'unknown'
    if (Date.now() - t0 > timeoutMs) return 'timeout (still running)'
    await sleep(pollMs)
  }
}

/** Run the configured job list now (sequentially). Returns per-job outcomes. */
export async function runScheduledJobs(
  cfg: ScheduleConfig = getScheduleConfig(),
  opts: { pollMs?: number; timeoutMs?: number; now?: Date } = {},
): Promise<LastRun> {
  if (running) throw new JobBusyError('Scheduled run already in progress')
  running = true
  const now = opts.now ?? new Date()
  const run: LastRun = { date: now.toISOString().slice(0, 10), startedAt: now.toISOString(), finishedAt: null, results: [] }
  setSetting(LAST_RUN_KEY, run)
  try {
    for (const name of cfg.jobs) {
      let outcome: string
      try {
        runJob(name)
        outcome = await waitForJob(name, opts.pollMs ?? 2000, opts.timeoutMs ?? 6 * 3600_000)
      } catch (err) {
        if (err instanceof UnknownJobError) outcome = 'skipped (not registered)'
        else if (err instanceof JobBusyError) outcome = 'skipped (already running)'
        else outcome = `error: ${err instanceof Error ? err.message : String(err)}`
      }
      run.results.push({ job: name, outcome })
      setSetting(LAST_RUN_KEY, run)
    }
  } finally {
    run.finishedAt = new Date().toISOString()
    setSetting(LAST_RUN_KEY, run)
    running = false
  }
  return run
}

export function getScheduleStatus(now = new Date()): ScheduleStatus {
  const cfg = getScheduleConfig()
  const lastRun = getSetting<LastRun | null>(LAST_RUN_KEY, null)
  const registered = new Set(listJobs().map((j) => j.name))
  const next = nextRunAt(cfg, now, lastRun?.date ?? null)
  return {
    ...cfg,
    nextRunAt: next ? next.toISOString() : null,
    lastRun,
    running,
    unknownJobs: cfg.jobs.filter((j) => !registered.has(j)),
    isDefault: isDefaultSchedule(),
  }
}

/** Check once; start a run when due. Exposed for tests. */
export async function tick(now = new Date()): Promise<boolean> {
  if (running) return false
  const cfg = getScheduleConfig()
  const last = getSetting<LastRun | null>(LAST_RUN_KEY, null)
  if (!isDue(cfg, now, last?.date ?? null)) return false
  await runScheduledJobs(cfg, { now })
  return true
}

/**
 * The scheduler never runs in OFFLINE=1 processes (golden captures, offline
 * demos) or with SCHEDULER=0, so a throwaway server can't start paid pulls.
 */
export function schedulerAllowed(envVars: NodeJS.ProcessEnv = process.env): boolean {
  return envVars.OFFLINE !== '1' && envVars.SCHEDULER !== '0'
}

/**
 * Start the in-process scheduler (checks every minute). Call once from
 * server/index.ts after the DB is open. Idempotent.
 */
export function startScheduler(intervalMs = 60_000): void {
  if (timer || !schedulerAllowed()) return
  timer = setInterval(() => {
    tick().catch((err) => console.error('[scheduler]', err))
  }, intervalMs)
  timer.unref?.()
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}
