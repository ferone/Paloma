// Repository of the procurement STRATEGY tables (migration 087): strategy runs, the recommendations
// of a recommend run, the decision-backtest rows of a backtest run, feed LP runs and AI window
// checks. The ONLY place that reads or writes them (the demo clear of ../repo.ts deletes their DEMO
// rows, the AI window checks excepted — a spend ledger the monthly cap sums, their card link turning
// NULL: TAGGED_TABLES). Decisions a reader must know:
// - Run lifecycle, as forecast/repo.ts: createStrategyRun() opens a run 'running'; rows are added only
//   while it runs (every insert* refuses a finished run, so a completed run never changes);
//   completeStrategyRun() → 'succeeded' and failStrategyRun() → 'failed' leave 'running' only.
//   runningStrategyRuns() lists every run still 'running' — group-level LP runs included — for the
//   boot sweep jobs.ts builds: a run with a jobRunId was started by the job registry, which no run
//   survives; one without came from the CLI and may still be running in its own process.
// - "Latest" is the latest SUCCEEDED run of a kind and line by default — the newest as-of, then the
//   newest id (a run computed later for an earlier as-of never displaces today's) — so a view never
//   reads the rows of a failed or interrupted run. latestRecommendations() returns that run with ITS
//   rows (possibly none): never an older run's rows, which would be stale advice.
// - Rows of a run belong to the run: an insert into a run of another kind or a finished run is
//   refused, and so is a recommendation or backtest row naming another line, as-of or policy version
//   than its run (Stage 9 decision 15: recommendations are per run and per line). Child rows take the
//   run's tag, so the demo clear removes a DEMO run with its rows and never a live child of it.
// - Recommendations are insert-only (decision 15). 087's triggers abort every UPDATE but the seam's,
//   every REPLACE and every insert born with a link; linkRecommendation() is that one update:
//   approval_id and decision_id together, once, from NULL. A link can never be undone, so it must be
//   the seam's (decision 12): a contract or hedge approval of the recommendation's line and the
//   decision recorded with that approval. No function here deletes a recommendation; a row that
//   holds an approval stays reachable by id.
// - Validation happens BEFORE a transaction opens, with the field's path in the message: vocabularies
//   (the lists below, compile-time complete against the frozen unions), shapes (an as-of a calendar
//   date, a month 'YYYY-MM', lead = months from the as-of month), finite numbers anywhere, JSON
//   included — better-sqlite3 binds NaN as NULL and JSON.stringify writes NaN as null: either would be
//   a silently invented gap. The JSON columns of a recommendation and a backtest row are rebuilt from
//   the frozen types' keys, so a row reads back exactly as the shared Recommendation /
//   StrategyBacktestResult it was written from. 087's CHECKs are the backstop.
// - Errors: StrategyRepoError IS a ProcInvariantError (code null for a refused argument,
//   'already_linked' for a second link, the SQLite code for a constraint failure) and
//   StrategyNotFoundError IS a ProcNotFoundError, so the module's `wrap` (../router.ts) answers them
//   400 / 409 / 404 without a local layer.
import Database from 'better-sqlite3'
import type { Provenance } from '../../../shared/api.js'
import { PERSONAS, PROC_COMMODITY_IDS, isCalendarDate, isMonth, type ApprovalSubject, type Persona, type ProcCommodityId } from '../../../shared/procurement.js'
import type { ValidationStatus } from '../../../shared/procurement/forecast.js'
import { RELEASE_INSTANT_RE, isInstantInput, releaseInstant } from '../../../shared/procurement/releases.js'
import type {
  ClipRule,
  EvidenceChip,
  EvidenceKind,
  EvidenceStance,
  PolicyClip,
  Recommendation,
  RecommendationAction,
  StrategyBacktestResult,
  StrategyId,
  StrategyInstrument,
  RecommendationHedge,
} from '../../../shared/procurement/strategy.js'
import { getDb } from '../../db/client.js'
import { ProcInvariantError, ProcNotFoundError, type ProcTag } from '../repo.js'

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A row or argument the strategy repository refuses. `code`: null for a refused argument,
 * 'already_linked' for a second link of a recommendation, else the SQLite constraint code
 * (SQLITE_CONSTRAINT_CHECK, _UNIQUE, _FOREIGNKEY, _NOTNULL, _TRIGGER …). A ProcInvariantError, so
 * the module's `wrap` answers 400 for CHECK / NOT NULL / FOREIGN KEY codes and 409 otherwise.
 */
export class StrategyRepoError extends ProcInvariantError {
  override name = 'StrategyRepoError'
}

/** A run or recommendation a write names does not exist. A ProcNotFoundError, so `wrap` answers 404. */
export class StrategyNotFoundError extends ProcNotFoundError {
  override name = 'StrategyNotFoundError'
}

// ---------------------------------------------------------------------------
// Vocabularies (087's CHECKs list the same members; repo.test.ts pins each one)
// ---------------------------------------------------------------------------

/** A literal list that must name every member of the union U (checked at compile time). */
const allOf =
  <U extends string>() =>
  <const L extends readonly U[]>(list: L & ([U] extends [L[number]] ? unknown : never)): L =>
    list

export const STRATEGY_RUN_KINDS = ['recommend', 'backtest', 'lp'] as const
export type StrategyRunKind = (typeof STRATEGY_RUN_KINDS)[number]
export const STRATEGY_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const
export type StrategyRunStatus = (typeof STRATEGY_RUN_STATUSES)[number]
export const LP_STATUSES = ['optimal', 'infeasible', 'failed'] as const
export type LpStatus = (typeof LP_STATUSES)[number]
export const WINDOW_CHECK_STATUSES = ['succeeded', 'failed'] as const
export type WindowCheckStatus = (typeof WINDOW_CHECK_STATUSES)[number]
export type RecommendationConfidence = Recommendation['confidence']

export const RECOMMENDATION_ACTIONS = allOf<RecommendationAction>()(['buy_now', 'layer', 'wait', 'restrict'])
export const STRATEGY_INSTRUMENTS = allOf<StrategyInstrument>()(['cfr_basis_fix_futures', 'physical_fixed', 'futures', 'call', 'collar', 'none'])
export const RECOMMENDATION_CONFIDENCES = allOf<RecommendationConfidence>()(['high', 'medium', 'low'])
export const VALIDATION_STATUSES = allOf<ValidationStatus>()(['passed', 'failed', 'untested'])
/** In STRATEGY_LABEL order: the order backtest rows are read back in. */
export const STRATEGY_IDS = allOf<StrategyId>()(['ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight'])
export const EVIDENCE_KINDS = allOf<EvidenceKind>()(['seasonal', 'value', 'carry', 'forecast', 'cot', 'coverage', 'substitution', 'fx', 'freight', 'fundamental', 'ai'])
export const EVIDENCE_STANCES = allOf<EvidenceStance>()(['supports', 'contradicts', 'neutral', 'absent'])
export const CLIP_RULES = allOf<ClipRule>()(['min', 'max', 'p10cap', 'authority', 'liquidity', 'value_restrict', 'margin', 'release_blackout', 'hedge_ceiling'])
const TAG_LIST = allOf<ProcTag>()(['live', 'DEMO'])

const set = (list: readonly string[]): ReadonlySet<string> => new Set(list)
const KINDS = set(STRATEGY_RUN_KINDS)
const STATUSES = set(STRATEGY_RUN_STATUSES)
const LP_STATUS_SET = set(LP_STATUSES)
const WC_STATUSES = set(WINDOW_CHECK_STATUSES)
const ACTIONS = set(RECOMMENDATION_ACTIONS)
const INSTRUMENTS = set(STRATEGY_INSTRUMENTS)
const CONFIDENCES = set(RECOMMENDATION_CONFIDENCES)
const VALIDATIONS = set(VALIDATION_STATUSES)
const STRATEGIES = set(STRATEGY_IDS)
const EVIDENCE_KIND_SET = set(EVIDENCE_KINDS)
const STANCES = set(EVIDENCE_STANCES)
const CLIPS = set(CLIP_RULES)
const TAGS = set(TAG_LIST)
const COMMODITIES = set(PROC_COMMODITY_IDS)
const PERSONA_SET = set(PERSONAS)
const STRATEGY_ORDER = new Map<string, number>(STRATEGY_IDS.map((s, i) => [s, i]))
/** The approval subjects the seam drafts (decision 12: a Contract for physical_fixed / cfr_basis_fix_futures, a Hedge for call). */
const SEAM_SUBJECTS: ReadonlySet<ApprovalSubject> = new Set<ApprovalSubject>(['contract', 'hedge'])

// ---------------------------------------------------------------------------
// Validation helpers (all throw StrategyRepoError with the field's path)
// ---------------------------------------------------------------------------

function show(x: unknown): string {
  if (typeof x === 'number' || typeof x === 'bigint' || x === undefined) return String(x)
  let s: string
  try {
    s = JSON.stringify(x) ?? String(x)
  } catch {
    s = String(x)
  }
  return s.length > 120 ? `${s.slice(0, 117)}...` : s
}

/** Refuse an argument (a function declaration, so the type checker narrows after a call). */
function refuse(message: string): never {
  throw new StrategyRepoError(message)
}

/** Run a write; a SQLite constraint failure becomes a StrategyRepoError that keeps the message and the code. */
function guarded<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof Database.SqliteError && err.code.startsWith('SQLITE_CONSTRAINT')) throw new StrategyRepoError(err.message, err.code)
    throw err
  }
}

function vocab<T extends string>(allowed: ReadonlySet<string>, x: unknown, what: string): T {
  if (typeof x !== 'string' || !allowed.has(x)) refuse(`${what}: expected one of ${[...allowed].join(' | ')}, got ${show(x)}`)
  return x as T
}

function finite(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) refuse(`${what}: expected a finite number, got ${show(x)}`)
  return x as number
}

/** null (or a missing key) stays null — an explicit gap; anything else must be a finite number. */
function finiteOrNull(x: unknown, what: string): number | null {
  return x == null ? null : finite(x, what)
}

function nonNegative(x: unknown, what: string): number {
  const n = finite(x, what)
  if (n < 0) refuse(`${what}: expected ≥ 0, got ${n}`)
  return n
}

function integer(x: unknown, what: string, min: number): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < min) refuse(`${what}: expected an integer ≥ ${min}, got ${show(x)}`)
  return x as number
}

function positiveId(x: unknown, what: string): number {
  return integer(x, what, 1)
}

/** Any integer, whatever its sign (a horizon from a stale or a later origin lies outside 1..12). */
function wholeNumber(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isInteger(x)) refuse(`${what}: expected an integer, got ${show(x)}`)
  return x as number
}

function text(x: unknown, what: string): string {
  if (typeof x !== 'string' || x.trim() === '') refuse(`${what}: expected a non-empty string, got ${show(x)}`)
  return x as string
}

function textOrNull(x: unknown, what: string): string | null {
  return x == null ? null : text(x, what)
}

function bool(x: unknown, what: string): boolean {
  if (typeof x !== 'boolean') refuse(`${what}: expected a boolean, got ${show(x)}`)
  return x as boolean
}

function calendarDate(x: unknown, what: string): string {
  if (typeof x !== 'string' || !isCalendarDate(x)) refuse(`${what}: expected a calendar date YYYY-MM-DD, got ${show(x)}`)
  return x as string
}

function month(x: unknown, what: string): string {
  if (!isMonth(x)) refuse(`${what}: expected a month YYYY-MM, got ${show(x)}`)
  return x as string
}

function record(x: unknown, what: string): Record<string, unknown> {
  if (x == null || typeof x !== 'object' || Array.isArray(x)) refuse(`${what}: expected an object, got ${show(x)}`)
  return x as Record<string, unknown>
}

function list(x: unknown, what: string): unknown[] {
  if (!Array.isArray(x)) refuse(`${what}: expected an array, got ${show(x)}`)
  return x as unknown[]
}

const monthIndex = (yyyyMm: string): number => Number(yyyyMm.slice(0, 4)) * 12 + Number(yyyyMm.slice(5, 7)) - 1

const isPlain = (x: object): boolean => {
  const proto = Object.getPrototypeOf(x) as unknown
  return proto === Object.prototype || proto === null
}

/** Throw unless `x` is JSON data with every number finite (an undefined property is dropped, as JSON.stringify drops it). */
function assertJson(x: unknown, what: string, depth = 0): void {
  if (depth > 64) refuse(`${what}: nested deeper than 64 levels`)
  if (x === null || typeof x === 'string' || typeof x === 'boolean') return
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) refuse(`${what}: expected a finite number, got ${x}`)
    return
  }
  if (Array.isArray(x)) {
    x.forEach((v, i) => assertJson(v, `${what}[${i}]`, depth + 1))
    return
  }
  if (typeof x === 'object' && isPlain(x)) {
    for (const [k, v] of Object.entries(x)) if (v !== undefined) assertJson(v, `${what}.${k}`, depth + 1)
    return
  }
  refuse(`${what}: not JSON data (${x === undefined ? 'undefined' : typeof x})`)
}

/** JSON text of any JSON value (refused when it holds a non-finite number or a non-JSON value). */
function jsonText(x: unknown, what: string): string {
  assertJson(x, what)
  return JSON.stringify(x)
}

/** JSON text of a plain object. */
function jsonObjectText(x: unknown, what: string): string {
  if (x == null || typeof x !== 'object' || Array.isArray(x) || !isPlain(x)) refuse(`${what}: expected a plain object, got ${show(x)}`)
  return jsonText(x, what)
}

const nowIso = (): string => releaseInstant(new Date().toISOString())

/** A caller's instant normalised to 'YYYY-MM-DDTHH:MM:SSZ' (the shape 087's GLOB CHECKs require); now when omitted. */
function stamp(x: string | undefined, what: string): string {
  if (x == null) return nowIso()
  if (!isInstantInput(x)) refuse(`${what}: expected an ISO instant with a zone (YYYY-MM-DDTHH:MM:SSZ), got ${show(x)}`)
  const s = releaseInstant(x)
  if (!RELEASE_INSTANT_RE.test(s)) refuse(`${what}: ${show(x)} normalises to ${s}, outside the years 0000–9999`)
  return s
}

const parse = <T>(s: string): T => JSON.parse(s) as T
const parseOrNull = <T>(s: string | null): T | null => (s == null ? null : (JSON.parse(s) as T))

/** WHERE builder: an omitted value is no filter. */
class Where {
  readonly args: unknown[] = []
  private readonly clauses: string[] = []
  add(clause: string, ...values: unknown[]): this {
    this.clauses.push(clause)
    this.args.push(...values)
    return this
  }
  eq(column: string, value: unknown): this {
    return value === undefined ? this : this.add(`${column} = ?`, value)
  }
  /** undefined: no filter; null: IS NULL; a value: equal. */
  nullable(column: string, value: unknown): this {
    if (value === undefined) return this
    return value === null ? this.add(`${column} IS NULL`) : this.add(`${column} = ?`, value)
  }
  get sql(): string {
    return this.clauses.length ? `WHERE ${this.clauses.join(' AND ')}` : ''
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** A stored strategy run (proc_strategy_runs). */
export interface StrategyRun {
  id: number
  kind: StrategyRunKind
  /** The requirement line; null only for a group-level LP run. */
  commodity: ProcCommodityId | null
  /** The date the run computes at (YYYY-MM-DD). */
  asOf: string
  status: StrategyRunStatus
  /** What the run was asked to do (the JSON object it was opened or completed with). */
  params: Record<string, unknown>
  /** The inputs it read (JSON object). */
  manifest: Record<string, unknown>
  /** What it produced (JSON object); null until it completes, or when it completed without one. */
  summary: Record<string, unknown> | null
  error: string | null
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  /** job_runs.id of the job that ran it; null from the CLI or a direct call. */
  jobRunId: number | null
  /** The policy version it read (proc_policy_versions). */
  policyVersion: number
  tag: ProcTag
}

interface RunDbRow {
  id: number
  kind: StrategyRunKind
  commodity: ProcCommodityId | null
  asOf: string
  status: StrategyRunStatus
  params: string
  manifest: string
  summary: string | null
  error: string | null
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  jobRunId: number | null
  policyVersion: number
  tag: ProcTag
}

const RUN_COLS = `id, kind, commodity, as_of AS asOf, status, params, manifest, summary, error, started_at AS startedAt, finished_at AS finishedAt,
  duration_ms AS durationMs, job_run_id AS jobRunId, policy_version AS policyVersion, tag`

function toRun(r: RunDbRow): StrategyRun {
  return {
    id: r.id,
    kind: r.kind,
    commodity: r.commodity,
    asOf: r.asOf,
    status: r.status,
    params: parse<Record<string, unknown>>(r.params),
    manifest: parse<Record<string, unknown>>(r.manifest),
    summary: parseOrNull<Record<string, unknown>>(r.summary),
    error: r.error,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    durationMs: r.durationMs,
    jobRunId: r.jobRunId,
    policyVersion: r.policyVersion,
    tag: r.tag,
  }
}

function runRow(runId: number, what: string): RunDbRow {
  positiveId(runId, `${what}: run id`)
  const row = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs WHERE id = ?`).get(runId) as RunDbRow | undefined
  if (row == null) throw new StrategyNotFoundError(`${what}: strategy run ${runId} does not exist`)
  return row
}

/** The run a write adds rows to: it must exist, be of `kind` and still be running. */
function runningRun(runId: number, kind: StrategyRunKind, what: string): RunDbRow {
  const run = runRow(runId, what)
  if (run.kind !== kind) refuse(`${what}: run ${runId} is a ${run.kind} run; these rows belong to a ${kind} run`)
  if (run.status !== 'running') refuse(`${what}: run ${runId} is ${run.status}; rows are added only while a run is running`)
  return run
}

export interface CreateStrategyRunInput {
  kind: StrategyRunKind
  /** The requirement line; null only for a group-level LP run. */
  commodity: ProcCommodityId | null
  /** The date the run computes at (YYYY-MM-DD). */
  asOf: string
  /** What the run is asked to do: a plain JSON object (completeStrategyRun may replace it). */
  params: object
  /** The inputs it reads: a plain JSON object (completeStrategyRun may replace it). */
  manifest: object
  /** The policy version the run reads; it must exist in proc_policy_versions. */
  policyVersion: number
  /** The job registry's run id (JobContext.runId); null or omitted from the CLI. */
  jobRunId?: number | null
  /** Default 'live'; the book's tag (alerts.ts bookTag) for a run over the book. */
  tag?: ProcTag
  /** An ISO instant with a zone; now when omitted. Stored in whole seconds (a fraction rounds up). */
  startedAt?: string
}

/** Open a run in status 'running'; returns its id. */
export function createStrategyRun(input: CreateStrategyRunInput): number {
  const at = 'createStrategyRun'
  record(input, `${at}: input`)
  const kind = vocab<StrategyRunKind>(KINDS, input.kind, `${at}: kind`)
  const commodity = input.commodity == null ? null : vocab<ProcCommodityId>(COMMODITIES, input.commodity, `${at}: commodity`)
  if (commodity == null && kind !== 'lp') refuse(`${at}: a ${kind} run belongs to a requirement line (commodity); only an LP run may be group-level`)
  const asOf = calendarDate(input.asOf, `${at}: asOf`)
  const params = jsonObjectText(input.params, `${at}: params`)
  const manifest = jsonObjectText(input.manifest, `${at}: manifest`)
  const policyVersion = positiveId(input.policyVersion, `${at}: policyVersion`)
  const jobRunId = input.jobRunId == null ? null : positiveId(input.jobRunId, `${at}: jobRunId`)
  const tag = vocab<ProcTag>(TAGS, input.tag ?? 'live', `${at}: tag`)
  const startedAt = stamp(input.startedAt, `${at}: startedAt`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM proc_policy_versions WHERE version = ?').get(policyVersion) == null) refuse(`${at}: policy version ${policyVersion} does not exist (proc_policy_versions)`)
      return Number(
        db
          .prepare(`INSERT INTO proc_strategy_runs (kind, commodity, as_of, status, params, manifest, started_at, job_run_id, policy_version, tag) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)`)
          .run(kind, commodity, asOf, params, manifest, startedAt, jobRunId, policyVersion, tag).lastInsertRowid,
      )
    })(),
  )
}

export interface CompleteStrategyRunInput {
  /** What the run produced (a plain JSON object), or null. */
  summary: object | null
  /** Replace the stored params / manifest (omitted keeps them). */
  params?: object
  manifest?: object
  /** Wall time in milliseconds (rounded); omitted = finishedAt − startedAt. */
  durationMs?: number
  /** An ISO instant with a zone; now when omitted. */
  finishedAt?: string
}

/** Mark a running run 'succeeded'. Throws when it does not exist (StrategyNotFoundError) or is no longer running. */
export function completeStrategyRun(runId: number, input: CompleteStrategyRunInput): StrategyRun {
  const at = `completeStrategyRun(${runId})`
  record(input, `${at}: input`)
  const finishedAt = stamp(input.finishedAt, `${at}: finishedAt`)
  const durationGiven = input.durationMs == null ? null : Math.round(nonNegative(input.durationMs, `${at}: durationMs`))
  const summary = input.summary == null ? null : jsonObjectText(input.summary, `${at}: summary`)
  const params = input.params == null ? null : jsonObjectText(input.params, `${at}: params`)
  const manifest = input.manifest == null ? null : jsonObjectText(input.manifest, `${at}: manifest`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const run = runRow(runId, at)
      if (run.status !== 'running') refuse(`${at}: run ${runId} is ${run.status}, not running`)
      if (finishedAt < run.startedAt) refuse(`${at}: finishedAt ${finishedAt} is before startedAt ${run.startedAt}`)
      const duration = durationGiven ?? Date.parse(finishedAt) - Date.parse(run.startedAt)
      db.prepare(
        `UPDATE proc_strategy_runs SET status = 'succeeded', finished_at = ?, duration_ms = ?, summary = ?, params = COALESCE(?, params), manifest = COALESCE(?, manifest), error = NULL
         WHERE id = ? AND status = 'running'`,
      ).run(finishedAt, duration, summary, params, manifest, runId)
      return toRun(runRow(runId, at))
    })(),
  )
}

/**
 * Mark a running run 'failed' with its reason (cut to 2,000 characters). Returns false, changing
 * nothing, when the run had already finished; throws StrategyNotFoundError when it does not exist.
 */
export function failStrategyRun(runId: number, error: string, finishedAt?: string): boolean {
  const at = `failStrategyRun(${runId})`
  const message = (typeof error === 'string' && error.trim() !== '' ? error : 'failed without a message').slice(0, 2000)
  const fin = stamp(finishedAt, `${at}: finishedAt`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const run = runRow(runId, at)
      if (run.status !== 'running') return false
      const end = fin < run.startedAt ? run.startedAt : fin
      db.prepare(`UPDATE proc_strategy_runs SET status = 'failed', finished_at = ?, duration_ms = ?, error = ? WHERE id = ? AND status = 'running'`).run(
        end,
        Date.parse(end) - Date.parse(run.startedAt),
        message,
        runId,
      )
      return true
    })(),
  )
}

/** One run (any kind, group-level included), or null. */
export function getStrategyRun(runId: number): StrategyRun | null {
  const row = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs WHERE id = ?`).get(runId) as RunDbRow | undefined
  return row == null ? null : toRun(row)
}

export interface StrategyRunFilter {
  kind?: StrategyRunKind
  /** A line; null = the group-level runs only; omitted = every run. */
  commodity?: ProcCommodityId | null
  status?: StrategyRunStatus
  tag?: ProcTag
  /** Default 50. */
  limit?: number
}

function runWhere(filter: StrategyRunFilter, at: string): Where {
  const w = new Where()
  if (filter.kind !== undefined) w.add('kind = ?', vocab(KINDS, filter.kind, `${at}: kind`))
  if (filter.commodity != null) vocab(COMMODITIES, filter.commodity, `${at}: commodity`)
  w.nullable('commodity', filter.commodity)
  if (filter.status !== undefined) w.add('status = ?', vocab(STATUSES, filter.status, `${at}: status`))
  if (filter.tag !== undefined) w.add('tag = ?', vocab(TAGS, filter.tag, `${at}: tag`))
  return w
}

/** Runs of every kind (group-level LP runs included), newest first (by id). */
export function listStrategyRuns(filter: StrategyRunFilter = {}): StrategyRun[] {
  const at = 'listStrategyRuns'
  const limit = integer(filter.limit ?? 50, `${at}: limit`, 1)
  const w = runWhere(filter, at)
  const rows = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs ${w.sql} ORDER BY id DESC LIMIT ?`).all(...w.args, limit) as RunDbRow[]
  return rows.map(toRun)
}

/**
 * Every run still 'running', oldest first, no limit — group-level LP runs included: what the boot
 * sweep reads (fail those with a jobRunId; leave a CLI run to its own process until it is orphaned).
 */
export function runningStrategyRuns(): StrategyRun[] {
  const rows = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs WHERE status = 'running' ORDER BY id`).all() as RunDbRow[]
  return rows.map(toRun)
}

/**
 * The latest run of a kind for a line (null = a group-level run): by default the latest SUCCEEDED one
 * (what a view and the seam's staleness check read); `status: 'any'` for the latest attempt. Latest =
 * the newest as-of, then the newest id.
 */
export function latestStrategyRun(kind: StrategyRunKind, commodity: ProcCommodityId | null, opts: { status?: StrategyRunStatus | 'any'; tag?: ProcTag } = {}): StrategyRun | null {
  const at = 'latestStrategyRun'
  const status = opts.status ?? 'succeeded'
  const w = runWhere({ kind, commodity, status: status === 'any' ? undefined : status, tag: opts.tag }, at)
  const row = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs ${w.sql} ORDER BY as_of DESC, id DESC LIMIT 1`).get(...w.args) as RunDbRow | undefined
  return row == null ? null : toRun(row)
}

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

/** What a recommend run stores per delivery month: the frozen Recommendation (but its id and run) plus four columns. */
export interface RecommendationInput extends Omit<Recommendation, 'id' | 'runId'> {
  /**
   * The forecast horizon of the delivery month counted from the live forecast's ORIGIN month (Stage 9
   * decision 1: Mar-2027 from the 2026-10-31 origin is 5); null without a live origin. Not bounded
   * to 1..12: a stale origin puts the far months beyond h12.
   */
  horizon: number | null
  /** S = Σ weight × component over the non-gated components (decision 6). */
  score: number
  /** Months from the as-of month to the delivery month (0 = the as-of month); checked. */
  lead: number
  /** The tier that must approve it (requiredTier over the policy's DOA). */
  requiredTier: Persona
}

/** A stored recommendation: the frozen Recommendation plus its columns and the seam's links. */
export interface StoredRecommendation extends Recommendation {
  horizon: number | null
  score: number
  lead: number
  requiredTier: Persona
  /** The approval the seam created from it; null until it is submitted. */
  approvalId: number | null
  /** The decision the seam recorded with that approval; null until it is submitted. */
  decisionId: string | null
  /** Its run's tag. */
  tag: ProcTag
  createdAt: string
}

interface RecDbRow {
  id: number
  runId: number
  commodity: ProcCommodityId
  asOf: string
  deliveryMonth: string
  horizon: number | null
  lead: number
  action: RecommendationAction
  tonnes: number
  tonnesRange: string
  instrument: StrategyInstrument
  tranches: string
  confidence: RecommendationConfidence
  expectedSaving: string | null
  worstCasePhpT: number | null
  validation: ValidationStatus
  evidence: string
  counterArgument: string
  agreementScore: number
  clips: string
  coverage: string
  policyVersion: number
  text: string
  provenance: string
  score: number
  requiredTier: Persona
  approvalId: number | null
  decisionId: string | null
  tag: ProcTag
  createdAt: string
  hedge: string | null
}

const REC_COLS = `id, run_id AS runId, commodity, as_of AS asOf, delivery_month AS deliveryMonth, horizon, lead, action, tonnes, tonnes_range AS tonnesRange, instrument,
  tranches, confidence, expected_saving AS expectedSaving, worst_case_php_t AS worstCasePhpT, validation, evidence, counter_argument AS counterArgument,
  agreement_score AS agreementScore, clips, coverage, policy_version AS policyVersion, text, provenance, score, required_tier AS requiredTier,
  approval_id AS approvalId, decision_id AS decisionId, tag, created_at AS createdAt, hedge`

function toStored(r: RecDbRow): StoredRecommendation {
  return {
    id: r.id,
    runId: r.runId,
    commodity: r.commodity,
    asOf: r.asOf,
    deliveryMonth: r.deliveryMonth,
    action: r.action,
    tonnes: r.tonnes,
    tonnesRange: parse<[number, number]>(r.tonnesRange),
    instrument: r.instrument,
    tranches: parse<Recommendation['tranches']>(r.tranches),
    confidence: r.confidence,
    expectedSavingVsRatablePhpPerT: parseOrNull<NonNullable<Recommendation['expectedSavingVsRatablePhpPerT']>>(r.expectedSaving),
    worstCasePhpPerT: r.worstCasePhpT,
    validation: r.validation,
    evidence: parse<EvidenceChip[]>(r.evidence),
    counterArgument: r.counterArgument,
    agreementScore: r.agreementScore,
    clips: parse<PolicyClip[]>(r.clips),
    coverage: parse<Recommendation['coverage']>(r.coverage),
    policyVersion: r.policyVersion,
    text: r.text,
    modeled: true,
    provenance: parse<Provenance>(r.provenance),
    horizon: r.horizon,
    score: r.score,
    lead: r.lead,
    requiredTier: r.requiredTier,
    approvalId: r.approvalId,
    decisionId: r.decisionId,
    tag: r.tag,
    createdAt: r.createdAt,
    hedge: parseOrNull<RecommendationHedge>(r.hedge),
  }
}

/** Exactly the frozen Recommendation of a stored one (the columns and links left out). */
export function toRecommendation(s: StoredRecommendation): Recommendation {
  return {
    id: s.id,
    runId: s.runId,
    commodity: s.commodity,
    asOf: s.asOf,
    deliveryMonth: s.deliveryMonth,
    action: s.action,
    tonnes: s.tonnes,
    tonnesRange: s.tonnesRange,
    instrument: s.instrument,
    tranches: s.tranches,
    confidence: s.confidence,
    expectedSavingVsRatablePhpPerT: s.expectedSavingVsRatablePhpPerT,
    worstCasePhpPerT: s.worstCasePhpPerT,
    validation: s.validation,
    evidence: s.evidence,
    counterArgument: s.counterArgument,
    agreementScore: s.agreementScore,
    clips: s.clips,
    coverage: s.coverage,
    policyVersion: s.policyVersion,
    text: s.text,
    modeled: true,
    provenance: s.provenance,
    hedge: s.hedge ?? null,
  }
}

function chipOf(x: unknown, what: string): EvidenceChip {
  const c = record(x, what)
  return {
    kind: vocab<EvidenceKind>(EVIDENCE_KIND_SET, c.kind, `${what}.kind`),
    label: text(c.label, `${what}.label`),
    value: text(c.value, `${what}.value`),
    asOf: textOrNull(c.asOf, `${what}.asOf`),
    stance: vocab<EvidenceStance>(STANCES, c.stance, `${what}.stance`),
    modeled: bool(c.modeled, `${what}.modeled`),
    source: text(c.source, `${what}.source`),
  }
}

function clipOf(x: unknown, what: string): PolicyClip {
  const c = record(x, what)
  return { rule: vocab<ClipRule>(CLIPS, c.rule, `${what}.rule`), before: nonNegative(c.before, `${what}.before`), after: nonNegative(c.after, `${what}.after`), reason: text(c.reason, `${what}.reason`) }
}

function provenanceOf(x: unknown, what: string): Provenance {
  const p = record(x, what)
  const out: Provenance = { source: text(p.source, `${what}.source`), asOf: textOrNull(p.asOf, `${what}.asOf`) }
  if (p.modeled !== undefined) out.modeled = bool(p.modeled, `${what}.modeled`)
  if (p.note !== undefined) {
    if (typeof p.note !== 'string') refuse(`${what}.note: expected a string, got ${show(p.note)}`)
    out.note = p.note as string
  }
  return out
}

function savingOf(x: unknown, what: string): Recommendation['expectedSavingVsRatablePhpPerT'] {
  if (x == null) return null
  const s = record(x, what)
  const out = { mean: finite(s.mean, `${what}.mean`), ciLo: finite(s.ciLo, `${what}.ciLo`), ciHi: finite(s.ciHi, `${what}.ciHi`), n: integer(s.n, `${what}.n`, 0) }
  if (out.ciLo > out.ciHi) refuse(`${what}: ciLo ${out.ciLo} is above ciHi ${out.ciHi}`)
  return out
}

/** The named parameters of one recommendation row (run id and tag added at insert). */
interface RecParams {
  commodity: ProcCommodityId
  hedge: string | null
  asOf: string
  deliveryMonth: string
  horizon: number | null
  lead: number
  action: RecommendationAction
  tonnes: number
  tonnesRange: string
  instrument: StrategyInstrument
  tranches: string
  confidence: RecommendationConfidence
  expectedSaving: string | null
  worstCasePhpT: number | null
  validation: ValidationStatus
  evidence: string
  counterArgument: string
  agreementScore: number
  clips: string
  coverage: string
  policyVersion: number
  text: string
  provenance: string
  score: number
  requiredTier: Persona
}

function recParams(input: RecommendationInput, what: string): RecParams {
  const r = record(input, what)
  const asOf = calendarDate(r.asOf, `${what}.asOf`)
  const deliveryMonth = month(r.deliveryMonth, `${what}.deliveryMonth`)
  const lead = integer(r.lead, `${what}.lead`, 0)
  const expectedLead = monthIndex(deliveryMonth) - monthIndex(asOf.slice(0, 7))
  if (lead !== expectedLead) refuse(`${what}.lead: ${deliveryMonth} is ${expectedLead} month(s) from the as-of month of ${asOf}, got ${lead}`)
  const range = list(r.tonnesRange, `${what}.tonnesRange`)
  if (range.length !== 2) refuse(`${what}.tonnesRange: expected [lo, hi], got ${show(range)}`)
  const lo = nonNegative(range[0], `${what}.tonnesRange[0]`)
  const hi = nonNegative(range[1], `${what}.tonnesRange[1]`)
  if (lo > hi) refuse(`${what}.tonnesRange: lo ${lo} is above hi ${hi}`)
  const tr = record(r.tranches, `${what}.tranches`)
  const tranches: Recommendation['tranches'] = {
    count: integer(tr.count, `${what}.tranches.count`, 0),
    cadenceDays: integer(tr.cadenceDays, `${what}.tranches.cadenceDays`, 0),
    completeBy: calendarDate(tr.completeBy, `${what}.tranches.completeBy`),
  }
  const cv = record(r.coverage, `${what}.coverage`)
  const coverage: Recommendation['coverage'] = {
    current: finite(cv.current, `${what}.coverage.current`),
    target: finite(cv.target, `${what}.coverage.target`),
    min: finite(cv.min, `${what}.coverage.min`),
    max: finite(cv.max, `${what}.coverage.max`),
    p10Cap: finite(cv.p10Cap, `${what}.coverage.p10Cap`),
  }
  if (r.modeled !== true) refuse(`${what}.modeled: a recommendation is modeled (true), got ${show(r.modeled)}`)
  const agreementScore = finite(r.agreementScore, `${what}.agreementScore`)
  if (agreementScore < 0 || agreementScore > 1) refuse(`${what}.agreementScore: expected a share 0..1, got ${agreementScore}`)
  const saving = savingOf(r.expectedSavingVsRatablePhpPerT, `${what}.expectedSavingVsRatablePhpPerT`)
  return {
    commodity: vocab<ProcCommodityId>(COMMODITIES, r.commodity, `${what}.commodity`),
    asOf,
    deliveryMonth,
    horizon: r.horizon == null ? null : wholeNumber(r.horizon, `${what}.horizon`),
    lead,
    action: vocab<RecommendationAction>(ACTIONS, r.action, `${what}.action`),
    tonnes: nonNegative(r.tonnes, `${what}.tonnes`),
    tonnesRange: JSON.stringify([lo, hi]),
    instrument: vocab<StrategyInstrument>(INSTRUMENTS, r.instrument, `${what}.instrument`),
    tranches: JSON.stringify(tranches),
    confidence: vocab<RecommendationConfidence>(CONFIDENCES, r.confidence, `${what}.confidence`),
    expectedSaving: saving == null ? null : JSON.stringify(saving),
    worstCasePhpT: finiteOrNull(r.worstCasePhpPerT, `${what}.worstCasePhpPerT`),
    validation: vocab<ValidationStatus>(VALIDATIONS, r.validation, `${what}.validation`),
    evidence: JSON.stringify(list(r.evidence, `${what}.evidence`).map((c, i) => chipOf(c, `${what}.evidence[${i}]`))),
    counterArgument: text(r.counterArgument, `${what}.counterArgument`),
    agreementScore,
    clips: JSON.stringify(list(r.clips, `${what}.clips`).map((c, i) => clipOf(c, `${what}.clips[${i}]`))),
    coverage: JSON.stringify(coverage),
    policyVersion: positiveId(r.policyVersion, `${what}.policyVersion`),
    text: text(r.text, `${what}.text`),
    provenance: JSON.stringify(provenanceOf(r.provenance, `${what}.provenance`)),
    score: finite(r.score, `${what}.score`),
    requiredTier: vocab<Persona>(PERSONA_SET, r.requiredTier, `${what}.requiredTier`),
    // The structures compared (options program): an object or nothing; its figures are the engine's, stored as given.
    hedge: r.hedge == null ? null : JSON.stringify(record(r.hedge, `${what}.hedge`)),
  }
}

function recById(id: number): RecDbRow | undefined {
  return getDb().prepare(`SELECT ${REC_COLS} FROM proc_recommendations WHERE id = ?`).get(id) as RecDbRow | undefined
}

/**
 * Store the recommendations of a running 'recommend' run in ONE statement batch: every row is
 * validated first and must carry the run's line, as-of and policy version, one per delivery month;
 * any failure stores nothing. The rows take the run's tag. Returns the stored rows (with their ids)
 * in the order given.
 */
export function insertRecommendations(runId: number, recs: readonly RecommendationInput[]): StoredRecommendation[] {
  const at = `insertRecommendations(${runId})`
  const rows = list(recs, `${at}: recs`).map((r, i) => recParams(r as RecommendationInput, `${at}: recs[${i}]`))
  const firstOf = new Map<string, number>()
  rows.forEach((r, i) => {
    const prev = firstOf.get(r.deliveryMonth)
    if (prev != null) refuse(`${at}: recs[${i}] repeats the delivery month ${r.deliveryMonth} of recs[${prev}] (one recommendation per run, line and month)`)
    firstOf.set(r.deliveryMonth, i)
  })
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, 'recommend', at)
      rows.forEach((r, i) => {
        if (r.commodity !== run.commodity) refuse(`${at}: recs[${i}].commodity is ${r.commodity}; run ${runId} is a ${String(run.commodity)} run`)
        if (r.asOf !== run.asOf) refuse(`${at}: recs[${i}].asOf is ${r.asOf}; run ${runId} computes as of ${run.asOf}`)
        if (r.policyVersion !== run.policyVersion) refuse(`${at}: recs[${i}].policyVersion is ${r.policyVersion}; run ${runId} reads policy version ${run.policyVersion}`)
      })
      const stmt = db.prepare(
        `INSERT INTO proc_recommendations (run_id, commodity, as_of, delivery_month, horizon, lead, action, tonnes, tonnes_range, instrument, tranches, confidence,
           expected_saving, worst_case_php_t, validation, evidence, counter_argument, agreement_score, clips, coverage, policy_version, text, provenance, score,
           required_tier, tag, hedge)
         VALUES (@runId, @commodity, @asOf, @deliveryMonth, @horizon, @lead, @action, @tonnes, @tonnesRange, @instrument, @tranches, @confidence,
           @expectedSaving, @worstCasePhpT, @validation, @evidence, @counterArgument, @agreementScore, @clips, @coverage, @policyVersion, @text, @provenance, @score,
           @requiredTier, @tag, @hedge)`,
      )
      return rows.map((r) => toStored(recById(Number(stmt.run({ ...r, runId, tag: run.tag }).lastInsertRowid))!))
    })(),
  )
}

/** The recommendations of a run (optionally one delivery month), in delivery-month order. */
export function readRecommendations(runId: number, filter: { deliveryMonth?: string } = {}): StoredRecommendation[] {
  const w = new Where().add('run_id = ?', runId).eq('delivery_month', filter.deliveryMonth)
  const rows = getDb().prepare(`SELECT ${REC_COLS} FROM proc_recommendations ${w.sql} ORDER BY delivery_month, id`).all(...w.args) as RecDbRow[]
  return rows.map(toStored)
}

/**
 * The latest SUCCEEDED recommend run of a line and ITS recommendations (possibly none: then the line
 * has nothing to recommend, never an older run's advice), read in one snapshot; null before the first.
 */
export function latestRecommendations(commodity: ProcCommodityId, opts: { tag?: ProcTag } = {}): { run: StrategyRun; recommendations: StoredRecommendation[] } | null {
  const db = getDb()
  return db.transaction(() => {
    const run = latestStrategyRun('recommend', commodity, { tag: opts.tag })
    return run == null ? null : { run, recommendations: readRecommendations(run.id) }
  })()
}

/** One recommendation by id (whatever its run's status or age), or null. */
export function getRecommendation(id: number): StoredRecommendation | null {
  const row = recById(id)
  return row == null ? null : toStored(row)
}

/** The recommendation an approval was created from (the seam), or null. */
export function recommendationForApproval(approvalId: number): StoredRecommendation | null {
  const row = getDb().prepare(`SELECT ${REC_COLS} FROM proc_recommendations WHERE approval_id = ?`).get(approvalId) as RecDbRow | undefined
  return row == null ? null : toStored(row)
}

/**
 * The seam's one update (decision 12): set the approval and the decision a recommendation became,
 * together and once. 087's triggers make the link permanent, so a link that is not the seam's is
 * refused before it is written: both rows must exist and belong to the recommendation's line, the
 * approval's subject must be a contract or a hedge (the only subjects the seam drafts) and the
 * decision must name that approval (the seam calls recordDecision(…, { approvalId })). Throws
 * StrategyNotFoundError for an unknown recommendation; StrategyRepoError 'already_linked' when it
 * already holds a link; StrategyRepoError with code null for a refused approval or decision; and
 * StrategyRepoError SQLITE_CONSTRAINT_TRIGGER when the approval or the decision already backs another
 * recommendation (087's link-once trigger). Composes with a caller's transaction (the seam runs it
 * inside its own: a throw rolls back the subject, the approval and the decision with it).
 */
export function linkRecommendation(id: number, link: { approvalId: number; decisionId: string }): StoredRecommendation {
  const at = `linkRecommendation(${id})`
  positiveId(id, `${at}: id`)
  const l = record(link, `${at}: link`)
  const approvalId = positiveId(l.approvalId, `${at}: approvalId`)
  const decisionId = text(l.decisionId, `${at}: decisionId`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const rec = recById(id)
      if (rec == null) throw new StrategyNotFoundError(`${at}: recommendation ${id} does not exist`)
      if (rec.approvalId != null || rec.decisionId != null) {
        throw new StrategyRepoError(`${at}: recommendation ${id} already holds approval ${String(rec.approvalId)} and decision ${String(rec.decisionId)}; a recommendation is linked once`, 'already_linked')
      }
      const approval = db.prepare('SELECT commodity, subject_type AS subjectType FROM proc_approvals WHERE id = ?').get(approvalId) as { commodity: string; subjectType: ApprovalSubject } | undefined
      if (approval == null) refuse(`${at}: approval ${approvalId} does not exist`)
      if (approval.commodity !== rec.commodity) refuse(`${at}: approval ${approvalId} is a ${approval.commodity} approval; recommendation ${id} is ${rec.commodity}`)
      const decision = db.prepare('SELECT commodity, approval_id AS approvalId FROM proc_decisions WHERE id = ?').get(decisionId) as { commodity: string; approvalId: number | null } | undefined
      if (decision == null) refuse(`${at}: decision ${decisionId} does not exist`)
      if (decision.commodity !== rec.commodity) refuse(`${at}: decision ${decisionId} is a ${decision.commodity} decision; recommendation ${id} is ${rec.commodity}`)
      if (!SEAM_SUBJECTS.has(approval.subjectType)) refuse(`${at}: approval ${approvalId} is a ${approval.subjectType} approval; the seam submits a contract or a hedge`)
      if (decision.approvalId !== approvalId) {
        const named = decision.approvalId == null ? 'names no approval' : `names approval ${decision.approvalId}`
        refuse(`${at}: decision ${decisionId} ${named}; the seam records the decision with the approval it links (${approvalId})`)
      }
      db.prepare(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ? AND approval_id IS NULL AND decision_id IS NULL`).run(approvalId, decisionId, id)
      return toStored(recById(id)!)
    })(),
  )
}

// ---------------------------------------------------------------------------
// Decision backtest rows
// ---------------------------------------------------------------------------

/** The figures of a StrategyBacktestResult kept in the metrics column. */
type BacktestMetrics = Pick<StrategyBacktestResult, 'achievedPhpPerT' | 'ratablePhpPerT' | 'savingPhpPerT' | 'pBeatRatable' | 'worst12m' | 'cfar95' | 'turnover' | 'permutation' | 'regimes'>

interface BacktestParams {
  commodity: ProcCommodityId
  strategy: StrategyId
  periodFrom: string
  periodTo: string
  metrics: string
  path: string
  modeledComponents: string
}

function share(x: unknown, what: string): number {
  const n = finite(x, what)
  if (n < 0 || n > 1) refuse(`${what}: expected a probability 0..1, got ${n}`)
  return n
}

function backtestParams(input: StrategyBacktestResult, what: string): BacktestParams {
  const b = record(input, what)
  const periodFrom = month(b.periodFrom, `${what}.periodFrom`)
  const periodTo = month(b.periodTo, `${what}.periodTo`)
  if (periodFrom > periodTo) refuse(`${what}: periodFrom ${periodFrom} is after periodTo ${periodTo}`)
  const sv = record(b.savingPhpPerT, `${what}.savingPhpPerT`)
  const saving = { mean: finite(sv.mean, `${what}.savingPhpPerT.mean`), ciLo: finite(sv.ciLo, `${what}.savingPhpPerT.ciLo`), ciHi: finite(sv.ciHi, `${what}.savingPhpPerT.ciHi`) }
  if (saving.ciLo > saving.ciHi) refuse(`${what}.savingPhpPerT: ciLo ${saving.ciLo} is above ciHi ${saving.ciHi}`)
  let permutation: StrategyBacktestResult['permutation'] = null
  if (b.permutation != null) {
    const p = record(b.permutation, `${what}.permutation`)
    permutation = { pValue: share(p.pValue, `${what}.permutation.pValue`), nullMean: finite(p.nullMean, `${what}.permutation.nullMean`), null95: finite(p.null95, `${what}.permutation.null95`), nShifts: integer(p.nShifts, `${what}.permutation.nShifts`, 0) }
  }
  const turnover = finiteOrNull(b.turnover, `${what}.turnover`)
  if (turnover != null && turnover < 0) refuse(`${what}.turnover: expected ≥ 0, got ${turnover}`)
  const metrics: BacktestMetrics = {
    achievedPhpPerT: finite(b.achievedPhpPerT, `${what}.achievedPhpPerT`),
    ratablePhpPerT: finite(b.ratablePhpPerT, `${what}.ratablePhpPerT`),
    savingPhpPerT: saving,
    pBeatRatable: b.pBeatRatable == null ? null : share(b.pBeatRatable, `${what}.pBeatRatable`),
    worst12m: finiteOrNull(b.worst12m, `${what}.worst12m`),
    cfar95: finiteOrNull(b.cfar95, `${what}.cfar95`),
    turnover,
    permutation,
    regimes: list(b.regimes, `${what}.regimes`).map((x, i) => {
      const g = record(x, `${what}.regimes[${i}]`)
      return { name: text(g.name, `${what}.regimes[${i}].name`), months: integer(g.months, `${what}.regimes[${i}].months`, 0), savingExRegime: finiteOrNull(g.savingExRegime, `${what}.regimes[${i}].savingExRegime`) }
    }),
  }
  const path = list(b.path, `${what}.path`).map((x, i) => {
    const p = record(x, `${what}.path[${i}]`)
    return { month: month(p.month, `${what}.path[${i}].month`), achieved: finite(p.achieved, `${what}.path[${i}].achieved`), ratable: finite(p.ratable, `${what}.path[${i}].ratable`), coverage: finite(p.coverage, `${what}.path[${i}].coverage`) }
  })
  const modeled = list(b.modeledComponents, `${what}.modeledComponents`).map((x, i) => text(x, `${what}.modeledComponents[${i}]`))
  return {
    commodity: vocab<ProcCommodityId>(COMMODITIES, b.commodity, `${what}.commodity`),
    strategy: vocab<StrategyId>(STRATEGIES, b.strategy, `${what}.strategy`),
    periodFrom,
    periodTo,
    metrics: JSON.stringify(metrics),
    path: JSON.stringify(path),
    modeledComponents: JSON.stringify(modeled),
  }
}

interface BacktestDbRow {
  commodity: ProcCommodityId
  strategy: StrategyId
  periodFrom: string
  periodTo: string
  metrics: string
  path: string
  modeledComponents: string
}

function toBacktest(r: BacktestDbRow): StrategyBacktestResult {
  const m = parse<BacktestMetrics>(r.metrics)
  return {
    commodity: r.commodity,
    strategy: r.strategy,
    periodFrom: r.periodFrom,
    periodTo: r.periodTo,
    achievedPhpPerT: m.achievedPhpPerT,
    ratablePhpPerT: m.ratablePhpPerT,
    savingPhpPerT: m.savingPhpPerT,
    pBeatRatable: m.pBeatRatable,
    worst12m: m.worst12m,
    cfar95: m.cfar95,
    turnover: m.turnover,
    permutation: m.permutation,
    regimes: m.regimes,
    modeledComponents: parse<string[]>(r.modeledComponents),
    path: parse<StrategyBacktestResult['path']>(r.path),
  }
}

/**
 * Store the decision-backtest rows of a running 'backtest' run: one per strategy, each naming the
 * run's line; every row is validated first and any failure stores nothing. Rows take the run's tag.
 * Returns the number stored.
 */
export function insertStrategyBacktests(runId: number, results: readonly StrategyBacktestResult[]): number {
  const at = `insertStrategyBacktests(${runId})`
  const rows = list(results, `${at}: results`).map((r, i) => backtestParams(r as StrategyBacktestResult, `${at}: results[${i}]`))
  const firstOf = new Map<string, number>()
  rows.forEach((r, i) => {
    const prev = firstOf.get(r.strategy)
    if (prev != null) refuse(`${at}: results[${i}] repeats the strategy ${r.strategy} of results[${prev}] (one row per run, line and strategy)`)
    firstOf.set(r.strategy, i)
  })
  const db = getDb()
  guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, 'backtest', at)
      rows.forEach((r, i) => {
        if (r.commodity !== run.commodity) refuse(`${at}: results[${i}].commodity is ${r.commodity}; run ${runId} is a ${String(run.commodity)} run`)
      })
      const stmt = db.prepare(
        `INSERT INTO proc_strategy_backtests (run_id, commodity, strategy, period_from, period_to, metrics, path, modeled_components, tag)
         VALUES (@runId, @commodity, @strategy, @periodFrom, @periodTo, @metrics, @path, @modeledComponents, @tag)`,
      )
      for (const r of rows) stmt.run({ ...r, runId, tag: run.tag })
    })(),
  )
  return rows.length
}

/** The backtest rows of a run (optionally one strategy), in STRATEGY_IDS order. */
export function readStrategyBacktests(runId: number, filter: { strategy?: StrategyId } = {}): StrategyBacktestResult[] {
  const w = new Where().add('run_id = ?', runId).eq('strategy', filter.strategy)
  const rows = getDb()
    .prepare(`SELECT commodity, strategy, period_from AS periodFrom, period_to AS periodTo, metrics, path, modeled_components AS modeledComponents FROM proc_strategy_backtests ${w.sql}`)
    .all(...w.args) as BacktestDbRow[]
  return rows.sort((a, b) => (STRATEGY_ORDER.get(a.strategy) ?? 99) - (STRATEGY_ORDER.get(b.strategy) ?? 99)).map(toBacktest)
}

/** A succeeded backtest run of a line that stored no rows, newer than the one latestStrategyBacktests returns, and why (5b B3). */
export interface StrategyBacktestAttempt {
  run: StrategyRun
  /** The run's summary.reason (the decision backtest's explicit state), else a sentence saying it gave none. */
  reason: string
}

/** Why a zero-row backtest run stored nothing: its summary's reason, else said explicitly. */
function attemptReason(run: StrategyRun): string {
  const said = run.summary?.reason
  return typeof said === 'string' && said.trim() !== '' ? said : `strategy backtest #${run.id} (as of ${run.asOf}) succeeded without results and states no reason`
}

/**
 * The latest strategy backtest of a line WITH results (5b B3), read in one snapshot:
 * - the latest SUCCEEDED backtest run that holds rows, with its rows — a newer run that stored none (the
 *   store lost an input, a partial requirement profile …) never hides an older one that has results;
 * - when no succeeded run of the line holds a row, the latest succeeded run (zero rows: its summary says
 *   why), so a line that never had a backtest keeps its reason;
 * - `latestAttempt`: the line's latest succeeded run when it is NEWER than the one returned (latestStrategyRun's
 *   order: newest as-of, then newest id) — it then holds no rows — with its reason, shown beside the
 *   validation; null otherwise (and null when the run returned is itself that zero-row fallback).
 * Failed and running runs never count. null before the first succeeded run.
 */
export function latestStrategyBacktests(commodity: ProcCommodityId, opts: { tag?: ProcTag } = {}): { run: StrategyRun; results: StrategyBacktestResult[]; latestAttempt?: StrategyBacktestAttempt | null } | null {
  const at = 'latestStrategyBacktests'
  const db = getDb()
  return db.transaction(() => {
    const latest = latestStrategyRun('backtest', commodity, { tag: opts.tag })
    if (latest == null) return null
    const w = runWhere({ kind: 'backtest', commodity, status: 'succeeded', tag: opts.tag }, at).add('EXISTS (SELECT 1 FROM proc_strategy_backtests b WHERE b.run_id = proc_strategy_runs.id)')
    const row = db.prepare(`SELECT ${RUN_COLS} FROM proc_strategy_runs ${w.sql} ORDER BY as_of DESC, id DESC LIMIT 1`).get(...w.args) as RunDbRow | undefined
    if (row == null) return { run: latest, results: readStrategyBacktests(latest.id), latestAttempt: null }
    const run = toRun(row)
    return { run, results: readStrategyBacktests(run.id), latestAttempt: run.id === latest.id ? null : { run: latest, reason: attemptReason(latest) } }
  })()
}

// ---------------------------------------------------------------------------
// Feed LP runs (descoped in Stage 9: the table and these functions wait for a later job)
// ---------------------------------------------------------------------------

export interface LpRunInput {
  /** The running 'lp' strategy run it belongs to (its as-of must match); null for a standalone solve. */
  runId: number | null
  /** The feed species ('poultry', 'swine', …: left open). */
  species: string
  /** YYYY-MM-DD. */
  asOf: string
  /** JSON data: prices, nutrient matrix, constraints. */
  inputs: unknown
  /** JSON data or null; required when the status is 'optimal'. */
  solution: unknown
  /** JSON data or null. */
  shadowPrices: unknown
  /** JSON data or null. */
  breakevens: unknown
  status: LpStatus
  /** Default: the run's tag (another tag is refused), else 'live'. */
  tag?: ProcTag
  /** An ISO instant with a zone; now when omitted. */
  createdAt?: string
}

export interface LpRunRecord {
  id: number
  runId: number | null
  species: string
  asOf: string
  inputs: unknown
  solution: unknown
  shadowPrices: unknown
  breakevens: unknown
  status: LpStatus
  tag: ProcTag
  createdAt: string
}

interface LpDbRow {
  id: number
  runId: number | null
  species: string
  asOf: string
  inputs: string
  solution: string | null
  shadowPrices: string | null
  breakevens: string | null
  status: LpStatus
  tag: ProcTag
  createdAt: string
}

const LP_COLS = 'id, run_id AS runId, species, as_of AS asOf, inputs, solution, shadow_prices AS shadowPrices, breakevens, status, tag, created_at AS createdAt'

const toLp = (r: LpDbRow): LpRunRecord => ({
  id: r.id,
  runId: r.runId,
  species: r.species,
  asOf: r.asOf,
  inputs: parse<unknown>(r.inputs),
  solution: parseOrNull<unknown>(r.solution),
  shadowPrices: parseOrNull<unknown>(r.shadowPrices),
  breakevens: parseOrNull<unknown>(r.breakevens),
  status: r.status,
  tag: r.tag,
  createdAt: r.createdAt,
})

/** Store one LP solve; returns the stored record. */
export function insertLpRun(input: LpRunInput): LpRunRecord {
  const at = 'insertLpRun'
  const i = record(input, `${at}: input`)
  const runId = i.runId == null ? null : positiveId(i.runId, `${at}: runId`)
  const species = text(i.species, `${at}: species`)
  const asOf = calendarDate(i.asOf, `${at}: asOf`)
  if (i.inputs == null) refuse(`${at}: inputs: expected JSON data, got ${show(i.inputs)}`)
  const inputs = jsonText(i.inputs, `${at}: inputs`)
  const status = vocab<LpStatus>(LP_STATUS_SET, i.status, `${at}: status`)
  const solution = i.solution == null ? null : jsonText(i.solution, `${at}: solution`)
  if (status === 'optimal' && solution == null) refuse(`${at}: an optimal solve carries its solution`)
  const shadowPrices = i.shadowPrices == null ? null : jsonText(i.shadowPrices, `${at}: shadowPrices`)
  const breakevens = i.breakevens == null ? null : jsonText(i.breakevens, `${at}: breakevens`)
  const given = i.tag == null ? null : vocab<ProcTag>(TAGS, i.tag, `${at}: tag`)
  const createdAt = stamp(i.createdAt as string | undefined, `${at}: createdAt`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      let tag: ProcTag = given ?? 'live'
      if (runId != null) {
        const run = runningRun(runId, 'lp', at)
        if (run.asOf !== asOf) refuse(`${at}: asOf is ${asOf}; run ${runId} computes as of ${run.asOf}`)
        if (given != null && given !== run.tag) refuse(`${at}: tag ${given} differs from run ${runId}'s ${run.tag}`)
        tag = run.tag
      }
      const id = Number(
        db
          .prepare(`INSERT INTO proc_lp_runs (run_id, species, as_of, inputs, solution, shadow_prices, breakevens, status, tag, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(runId, species, asOf, inputs, solution, shadowPrices, breakevens, status, tag, createdAt).lastInsertRowid,
      )
      return toLp(db.prepare(`SELECT ${LP_COLS} FROM proc_lp_runs WHERE id = ?`).get(id) as LpDbRow)
    })(),
  )
}

export function getLpRun(id: number): LpRunRecord | null {
  const row = getDb().prepare(`SELECT ${LP_COLS} FROM proc_lp_runs WHERE id = ?`).get(id) as LpDbRow | undefined
  return row == null ? null : toLp(row)
}

/** The newest LP solve of a species (optionally of one status), or null. */
export function latestLpRun(species: string, opts: { status?: LpStatus } = {}): LpRunRecord | null {
  const w = new Where().add('species = ?', species)
  if (opts.status !== undefined) w.add('status = ?', vocab(LP_STATUS_SET, opts.status, 'latestLpRun: status'))
  const row = getDb().prepare(`SELECT ${LP_COLS} FROM proc_lp_runs ${w.sql} ORDER BY id DESC LIMIT 1`).get(...w.args) as LpDbRow | undefined
  return row == null ? null : toLp(row)
}

// ---------------------------------------------------------------------------
// AI window checks (Stage 10 builds the check; this is its storage)
// ---------------------------------------------------------------------------

export interface WindowCheckInput {
  cacheKey: string
  commodity: ProcCommodityId
  /** The window judged, e.g. `${deliveryMonth}:${action}` (Blueprint D). */
  windowId: string
  /** The recommendation it read; null when none. */
  recommendationId: number | null
  model: string
  fallback: boolean
  promptVersion: number
  status: WindowCheckStatus
  /** The normalised reply (JSON data; Stage 10 owns its shape): required when succeeded, null allowed when failed. */
  response: unknown
  /** The blocks the check read (a JSON array, e.g. [{ name, present, asOf }]). */
  context: unknown[]
  rawText: string | null
  /** Why it failed: required when failed. */
  error: string | null
  tokens: number | null
  costUsd: number | null
  unsupportedCount: number
  /** The newest data date of the blocks it read: with commodity and windowId, the freshness key. */
  serverAsOf: string | null
  /** Default: the tag of the recommendation it read, else 'live'. */
  tag?: ProcTag
  /** An ISO instant with a zone; now when omitted. */
  createdAt?: string
}

export interface WindowCheckRecord {
  id: number
  cacheKey: string
  commodity: ProcCommodityId
  windowId: string
  /** null when none was named, or once the recommendation was deleted (a demo clear). */
  recommendationId: number | null
  model: string
  fallback: boolean
  promptVersion: number
  status: WindowCheckStatus
  response: unknown
  context: unknown[]
  rawText: string | null
  error: string | null
  tokens: number | null
  costUsd: number | null
  unsupportedCount: number
  serverAsOf: string | null
  tag: ProcTag
  createdAt: string
}

interface WindowCheckDbRow {
  id: number
  cacheKey: string
  commodity: ProcCommodityId
  windowId: string
  recommendationId: number | null
  model: string
  fallback: number
  promptVersion: number
  status: WindowCheckStatus
  response: string | null
  context: string
  rawText: string | null
  error: string | null
  tokens: number | null
  costUsd: number | null
  unsupportedCount: number
  serverAsOf: string | null
  tag: ProcTag
  createdAt: string
}

const WC_COLS = `id, cache_key AS cacheKey, commodity, window_id AS windowId, recommendation_id AS recommendationId, model, fallback, prompt_version AS promptVersion, status,
  response, context, raw_text AS rawText, error, tokens, cost_usd AS costUsd, unsupported_count AS unsupportedCount, server_as_of AS serverAsOf, tag, created_at AS createdAt`

const toWindowCheck = (r: WindowCheckDbRow): WindowCheckRecord => ({
  ...r,
  fallback: r.fallback === 1,
  response: parseOrNull<unknown>(r.response),
  context: parse<unknown[]>(r.context),
})

/** Always a new row (succeeded or failed, both billed); returns the stored record. */
export function insertWindowCheck(input: WindowCheckInput): WindowCheckRecord {
  const at = 'insertWindowCheck'
  const i = record(input, `${at}: input`)
  const status = vocab<WindowCheckStatus>(WC_STATUSES, i.status, `${at}: status`)
  const response = i.response == null ? null : jsonText(i.response, `${at}: response`)
  if (status === 'succeeded' && response == null) refuse(`${at}: a succeeded check carries its response`)
  const error = textOrNull(i.error, `${at}: error`)
  if (status === 'failed' && error == null) refuse(`${at}: a failed check says why (error)`)
  const tokens = i.tokens == null ? null : integer(i.tokens, `${at}: tokens`, 0)
  const costUsd = finiteOrNull(i.costUsd, `${at}: costUsd`)
  if (costUsd != null && costUsd < 0) refuse(`${at}: costUsd: expected ≥ 0, got ${costUsd}`)
  if (i.rawText != null && typeof i.rawText !== 'string') refuse(`${at}: rawText: expected a string or null, got ${show(i.rawText)}`)
  const row = {
    cacheKey: text(i.cacheKey, `${at}: cacheKey`),
    commodity: vocab<ProcCommodityId>(COMMODITIES, i.commodity, `${at}: commodity`),
    windowId: text(i.windowId, `${at}: windowId`),
    recommendationId: i.recommendationId == null ? null : positiveId(i.recommendationId, `${at}: recommendationId`),
    model: text(i.model, `${at}: model`),
    fallback: bool(i.fallback, `${at}: fallback`) ? 1 : 0,
    promptVersion: positiveId(i.promptVersion, `${at}: promptVersion`),
    status,
    response,
    context: jsonText(list(i.context, `${at}: context`), `${at}: context`),
    rawText: (i.rawText as string | null | undefined) ?? null,
    error,
    tokens,
    costUsd,
    unsupportedCount: integer(i.unsupportedCount, `${at}: unsupportedCount`, 0),
    serverAsOf: textOrNull(i.serverAsOf, `${at}: serverAsOf`),
    createdAt: stamp(i.createdAt as string | undefined, `${at}: createdAt`),
  }
  const given = i.tag == null ? null : vocab<ProcTag>(TAGS, i.tag, `${at}: tag`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      let tag: ProcTag = given ?? 'live'
      if (row.recommendationId != null) {
        const rec = recById(row.recommendationId)
        if (rec == null) refuse(`${at}: recommendation ${row.recommendationId} does not exist`)
        if (rec.commodity !== row.commodity) refuse(`${at}: recommendation ${row.recommendationId} is ${rec.commodity}, not ${row.commodity}`)
        tag = given ?? rec.tag
      }
      const id = Number(
        db
          .prepare(
            `INSERT INTO proc_window_checks (cache_key, commodity, window_id, recommendation_id, model, fallback, prompt_version, status, response, context, raw_text, error,
               tokens, cost_usd, unsupported_count, server_as_of, tag, created_at)
             VALUES (@cacheKey, @commodity, @windowId, @recommendationId, @model, @fallback, @promptVersion, @status, @response, @context, @rawText, @error,
               @tokens, @costUsd, @unsupportedCount, @serverAsOf, @tag, @createdAt)`,
          )
          .run({ ...row, tag }).lastInsertRowid,
      )
      return toWindowCheck(db.prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE id = ?`).get(id) as WindowCheckDbRow)
    })(),
  )
}

export function getWindowCheck(id: number): WindowCheckRecord | null {
  const row = getDb().prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE id = ?`).get(id) as WindowCheckDbRow | undefined
  return row == null ? null : toWindowCheck(row)
}

/** The newest SUCCEEDED check of exactly this window and data day — the freshness lookup (model-agnostic; a null serverAsOf matches a null one). */
export function findFreshWindowCheck(q: { commodity: ProcCommodityId; windowId: string; serverAsOf: string | null }): WindowCheckRecord | null {
  const row = getDb()
    .prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE commodity = ? AND window_id = ? AND server_as_of IS ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1`)
    .get(q.commodity, q.windowId, q.serverAsOf) as WindowCheckDbRow | undefined
  return row == null ? null : toWindowCheck(row)
}

/** The newest SUCCEEDED check of a window whatever its data day (shown as stale), or null. */
export function findLatestWindowCheck(commodity: ProcCommodityId, windowId: string): WindowCheckRecord | null {
  const row = getDb()
    .prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE commodity = ? AND window_id = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1`)
    .get(commodity, windowId) as WindowCheckDbRow | undefined
  return row == null ? null : toWindowCheck(row)
}

/**
 * The newest SUCCEEDED check stored under a cache key, or null: the window check's freshness lookup
 * (Stage 10, ai/windowCheck.ts: the key covers the prompt version, the line, the window, the judged
 * text, the book's tag, the data date and the text of the blocks read, never the model).
 */
export function findFreshWindowCheckByKey(cacheKey: string): WindowCheckRecord | null {
  const row = getDb().prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE cache_key = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1`).get(cacheKey) as WindowCheckDbRow | undefined
  return row == null ? null : toWindowCheck(row)
}

/** The newest SUCCEEDED check of one recommendation whatever its data day (shown as stale), or null. */
export function findLatestWindowCheckForRecommendation(recommendationId: number): WindowCheckRecord | null {
  const row = getDb().prepare(`SELECT ${WC_COLS} FROM proc_window_checks WHERE recommendation_id = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1`).get(recommendationId) as WindowCheckDbRow | undefined
  return row == null ? null : toWindowCheck(row)
}
