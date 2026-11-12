// Cross-cutting API contracts shared by server and client.
// Domain-specific contracts live in shared/<domain>.ts (owned by each domain).

import type { ModuleId } from './modules.js'

export type { KeySource } from './settings.js'

/** Every server response that can be partial or unconfigured uses this envelope. */
export interface Provenance {
  source: string
  /** ISO date of the latest data point included. */
  asOf: string | null
  /** True when figures are estimated/modeled rather than observed. */
  modeled?: boolean
  note?: string
}

export interface NotConfigured {
  status: 'not_configured'
  /** Env var(s) the user must set. */
  missing: string[]
  message: string
}

/** 403 body of a route whose product module is switched off (server/lib/modules.ts requireModule). */
export interface ModuleDisabled {
  status: 'module_disabled'
  module: ModuleId
  message: string
}

export function isModuleDisabled(x: unknown): x is ModuleDisabled {
  return typeof x === 'object' && x !== null && (x as { status?: unknown }).status === 'module_disabled'
}

export interface IntegrationStatus {
  databento: boolean
  openrouter: boolean
  fred: boolean
  cftc: boolean
  openrouterModel: string | null
  dbPath: string
  dbReady: boolean
  /** Enabled product modules and where the choice came from. */
  modules: { enabled: ModuleId[]; source: 'settings' | 'env' | 'default' }
}

export type JobState = 'idle' | 'running' | 'succeeded' | 'failed'

export interface JobStatus {
  name: string
  state: JobState
  startedAt: string | null
  finishedAt: string | null
  message: string | null
  progress?: number
}

/**
 * One way to run a registered job that a job declares (server/jobs/registry.ts registerJob
 * opts.variants): Data Center → Jobs shows a job's variants in a select beside Run now, the first
 * one selected, and POST /api/jobs/:name/run sends the chosen variant's params as its body.
 */
export interface JobVariant {
  /** Unique within its job. */
  id: string
  /** What the select shows. */
  label: string
  /** The job's params this variant runs with. */
  params: Record<string, unknown>
}

/** A job as GET /api/jobs lists it: its live status, what it does, and its variants when it declares any. */
export interface RegisteredJob extends JobStatus {
  description: string
  /** Present only when the job declares variants (never empty); the first is the default. */
  variants?: JobVariant[]
}
