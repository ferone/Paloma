import type { JobStatus, JobVariant, RegisteredJob } from '../../shared/api.js'
import { startJob } from '../db/repo.js'

// In-process background job runner shared by every domain (marketdata
// refreshes, macro/COT pulls, ML training, AI reports, NAV snapshots).
// One run per job name at a time; each run is recorded in job_runs.
//
// Variants (generic): any job may declare the ways it can be run
// (registerJob opts.variants: an id, a label, the params). listJobs() carries
// them only for a job that declared some, so GET /api/jobs and Data Center →
// Jobs offer them (a select beside Run now, the first selected; Run posts the
// chosen variant's params). They are a menu, not a rule: runJob() takes any
// params as before and the job validates them itself.

export interface JobContext {
  /** Report progress 0..1 and an optional status line. */
  progress(fraction: number, message?: string): void
  log(message: string): void
  /** The job_runs id of this run (startJob); null for a caller that builds a context by hand (a CLI, a test, a direct call). */
  runId: number | null
}

export type JobFn = (ctx: JobContext, params?: unknown) => Promise<string | void>

export interface RegisterJobOptions {
  /** The ways to run the job, the default first: at least one, ids unique within the job. */
  variants?: readonly JobVariant[]
}

interface JobDef {
  name: string
  description: string
  fn: JobFn
  variants?: readonly JobVariant[]
}

const defs = new Map<string, JobDef>()
const live = new Map<string, JobStatus>()

/** A copy of a variant list for a reader (GET /api/jobs serialises it; nobody can alter the registered one). */
const copyVariants = (variants: readonly JobVariant[]): JobVariant[] => variants.map((v) => ({ id: v.id, label: v.label, params: { ...v.params } }))

/**
 * Register (or replace) a job. `opts.variants`, when given, must hold at least one variant with
 * unique, non-empty ids and labels: a list the Jobs page could not offer is a programming error,
 * thrown here at registration.
 */
export function registerJob(name: string, description: string, fn: JobFn, opts: RegisterJobOptions = {}): void {
  const { variants } = opts
  if (variants !== undefined) {
    if (variants.length === 0) throw new Error(`registerJob(${name}): variants, when given, need at least one entry`)
    const ids = variants.map((v) => v.id)
    if (ids.some((id) => id.trim() === '') || variants.some((v) => v.label.trim() === '')) throw new Error(`registerJob(${name}): every variant needs an id and a label`)
    if (new Set(ids).size !== ids.length) throw new Error(`registerJob(${name}): variant ids must be unique (${ids.join(', ')})`)
  }
  defs.set(name, { name, description, fn, ...(variants !== undefined ? { variants: copyVariants(variants) } : {}) })
  if (!live.has(name)) live.set(name, { name, state: 'idle', startedAt: null, finishedAt: null, message: null })
}

/** Every registered job with its live status and description; `variants` only for a job that declared some. */
export function listJobs(): RegisteredJob[] {
  return [...defs.values()].map((d) => ({ ...live.get(d.name)!, description: d.description, ...(d.variants !== undefined ? { variants: copyVariants(d.variants) } : {}) }))
}

export function jobStatus(name: string): JobStatus | undefined {
  return live.get(name)
}

export class JobBusyError extends Error {}
export class UnknownJobError extends Error {}

/**
 * Start a job in the background. Returns immediately with the running status.
 * Throws JobBusyError if the same job is already running.
 */
export function runJob(name: string, params?: unknown): JobStatus {
  const def = defs.get(name)
  if (!def) throw new UnknownJobError(`Unknown job: ${name}`)
  const current = live.get(name)
  if (current?.state === 'running') throw new JobBusyError(`${name} is already running`)

  const status: JobStatus = { name, state: 'running', startedAt: new Date().toISOString(), finishedAt: null, message: null, progress: 0 }
  live.set(name, status)
  const record = startJob(name)
  const logs: string[] = []
  const ctx: JobContext = {
    runId: record.id,
    progress(fraction, message) {
      status.progress = Math.max(0, Math.min(1, fraction))
      if (message) status.message = message
    },
    log(message) {
      logs.push(`${new Date().toISOString()} ${message}`)
      status.message = message
    },
  }

  def
    .fn(ctx, params)
    .then((result) => {
      status.state = 'succeeded'
      status.progress = 1
      status.message = typeof result === 'string' ? result : status.message
      record.succeed(status.message ?? undefined, { logs })
    })
    .catch((err: unknown) => {
      status.state = 'failed'
      status.message = err instanceof Error ? err.message : String(err)
      record.fail(status.message, { logs })
      console.error(`[job:${name}]`, err)
    })
    .finally(() => {
      status.finishedAt = new Date().toISOString()
    })

  return { ...status }
}
