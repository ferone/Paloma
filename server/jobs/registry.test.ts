import { beforeEach, describe, expect, it } from 'vitest'
import type { JobVariant } from '../../shared/api.js'
import { getDb, useTestDb } from '../db/client.js'
import { JobBusyError, jobStatus, listJobs, registerJob, runJob } from './registry.js'

describe('job registry', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('runs a job in the background, rejects overlap, records completion, hands the job_runs id to the context', async () => {
    let release!: () => void
    let seenRunId: number | null = null
    const gate = new Promise<void>((r) => (release = r))
    registerJob('t.slow', 'test', async (ctx) => {
      seenRunId = ctx.runId
      ctx.progress(0.5, 'half')
      await gate
      return 'finished'
    })
    expect(runJob('t.slow').state).toBe('running')
    expect(() => runJob('t.slow')).toThrow(JobBusyError)
    release()
    await new Promise((r) => setTimeout(r, 0))
    expect(jobStatus('t.slow')).toMatchObject({ state: 'succeeded', message: 'finished', progress: 1 })
    const run = getDb().prepare(`SELECT id FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT 1`).get('t.slow') as { id: number }
    expect(seenRunId).toBe(run.id)
  })

  it('captures failures', async () => {
    registerJob('t.fail', 'test', async () => {
      throw new Error('boom')
    })
    runJob('t.fail')
    await new Promise((r) => setTimeout(r, 0))
    expect(jobStatus('t.fail')).toMatchObject({ state: 'failed', message: 'boom' })
  })
})

describe('job variants', () => {
  beforeEach(() => {
    useTestDb()
  })

  const VARIANTS: JobVariant[] = [
    { id: 'quick', label: 'Quick', params: { kind: 'quick' } },
    { id: 'full', label: 'Full (slow)', params: { kind: 'full', budgetSec: 60 } },
  ]

  it('listJobs carries variants only for a job that declared them, in their order, as copies', () => {
    registerJob('t.variants.plain', 'no variants', async () => {})
    registerJob('t.variants.menu', 'two variants', async () => {}, { variants: VARIANTS })
    const jobs = new Map(listJobs().map((j) => [j.name, j]))
    expect(jobs.get('t.variants.plain')).not.toHaveProperty('variants')
    expect(jobs.get('t.variants.plain')).toMatchObject({ name: 't.variants.plain', description: 'no variants', state: 'idle' })
    expect(jobs.get('t.variants.menu')).toMatchObject({ description: 'two variants', state: 'idle', variants: VARIANTS })
    // A reader cannot alter the registered list (GET /api/jobs serialises it), nor can the caller after registering.
    jobs.get('t.variants.menu')!.variants![0].params.kind = 'tampered'
    VARIANTS[1].params.budgetSec = 1
    expect(listJobs().find((j) => j.name === 't.variants.menu')?.variants).toEqual([
      { id: 'quick', label: 'Quick', params: { kind: 'quick' } },
      { id: 'full', label: 'Full (slow)', params: { kind: 'full', budgetSec: 60 } },
    ])
    VARIANTS[1].params.budgetSec = 60
    // Re-registering without variants drops them (registerJob replaces the definition).
    registerJob('t.variants.menu', 'two variants', async () => {})
    expect(listJobs().find((j) => j.name === 't.variants.menu')).not.toHaveProperty('variants')
  })

  it('refuses a variant list the Jobs page could not offer: empty, a blank id or label, a repeated id', () => {
    const fn = async () => {}
    expect(() => registerJob('t.variants.empty', 'x', fn, { variants: [] })).toThrow('registerJob(t.variants.empty): variants, when given, need at least one entry')
    expect(() => registerJob('t.variants.blank', 'x', fn, { variants: [{ id: ' ', label: 'A', params: {} }] })).toThrow('registerJob(t.variants.blank): every variant needs an id and a label')
    expect(() => registerJob('t.variants.nolabel', 'x', fn, { variants: [{ id: 'a', label: '', params: {} }] })).toThrow('every variant needs an id and a label')
    expect(() => registerJob('t.variants.dup', 'x', fn, { variants: [VARIANTS[0], { ...VARIANTS[1], id: 'quick' }] })).toThrow('registerJob(t.variants.dup): variant ids must be unique (quick, quick)')
    const refused = ['t.variants.empty', 't.variants.blank', 't.variants.nolabel', 't.variants.dup']
    expect(listJobs().filter((j) => refused.includes(j.name))).toEqual([]) // nothing was registered
  })

  it('runJob is unchanged: the job receives whatever params are posted, a variant’s or any other', async () => {
    const seen: unknown[] = []
    registerJob('t.variants.run', 'records its params', async (_ctx, params) => {
      seen.push(params)
    }, { variants: VARIANTS })
    runJob('t.variants.run', VARIANTS[1].params)
    await new Promise((r) => setTimeout(r, 0))
    runJob('t.variants.run', { kind: 'not-a-variant' })
    await new Promise((r) => setTimeout(r, 0))
    runJob('t.variants.run')
    await new Promise((r) => setTimeout(r, 0))
    expect(seen).toEqual([{ kind: 'full', budgetSec: 60 }, { kind: 'not-a-variant' }, undefined])
    expect(jobStatus('t.variants.run')?.state).toBe('succeeded')
  })
})
