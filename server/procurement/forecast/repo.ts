// Repository of the procurement FORECAST tables (migration 086): runs, backtest points / scores /
// tests / forecast-value-added rows, the immutable live vintages, the actuals and the live scores.
// The ONLY place that reads or writes them. Decisions a reader must know:
// - Storing a pipeline RESULT: storeResult(runId, json, input) is THE path. It validates the JSON
//   with forecastResultFileSchema itself and stores what the schema returns (never the raw JSON: the
//   0 / 1 flags of liveScores become booleans there). It refuses a RESULT that does not fit its run
//   (the kind RUN_KIND_BY_RESULT names — backtest → 'backtest', forecast → 'live', score → 'score' —
//   and the run's own commodity and target, since every insert* files rows under the run's line; a
//   live score, keyed by its vintage id alone, must name a vintage of that line and target),
//   writes every row and completes the run in ONE transaction, and on any refusal stores nothing
//   and marks the run failed with the reason. It refuses to run inside a caller's transaction: an
//   enclosing rollback would undo that failure mark.
// - Run lifecycle. createRun() opens a run 'running'; rows are added only while it runs (every
//   insert* refuses a finished run, so a completed run never changes); completeRun() → 'succeeded'
//   and failRun() → 'failed' leave 'running' only. markInterruptedRuns() fails every run still
//   'running': call it once at boot, before a job can start (a CLI run in another process at that
//   moment is failed too, as in ml/repo.ts). latestRun() returns the latest SUCCEEDED run by
//   default, so a view never reads the partial rows of an interrupted run. A caller that composes
//   the insert* calls itself wraps them and completeRun() in one getDb().transaction() (the inner
//   transactions become savepoints), as storeResult() does.
// - Validation happens BEFORE a transaction opens, with the row's index in the message: vocabularies
//   (the TS constants, so a new metric id needs no migration), shapes (an origin on its month's last
//   day, target month = origin month + horizon), and finite numbers — better-sqlite3 binds NaN as
//   NULL, which on a nullable column would be a silently invented gap; NULL is stored only for an
//   explicit null. 086's CHECKs are the backstop; a SQLite constraint failure becomes a
//   ForecastRepoError carrying the SQLite code. Instants go through releaseInstant() (whole seconds).
// - insertPoints() writes multi-row statements of POINT_CHUNK_ROWS rows inside ONE transaction: a bad
//   row anywhere leaves none of the call's rows stored.
// - Live vintages are permanent. 086's triggers abort an UPDATE, a DELETE and an insert that names a
//   stored id, and drop a second insert of a stored (commodity, target, method, origin, horizon).
//   insertLive() appends with ON CONFLICT (that key) DO NOTHING: only a stored key is skipped (it
//   counts as ignored, and the FIRST vintage stays), while any other constraint failure throws (OR
//   IGNORE would have skipped CHECK and NOT NULL failures too, reported as 'ignored'). Only a running
//   'live' run holds vintages; a vintage carries a point (a fit that fails is filled with the
//   no-change forecast upstream, and a vintage without a point could never be scored); and
//   insertLive() runs only inside a transaction, the one that completes its run: a vintage committed
//   by a run that then fails would still be the first vintage of its origin, served by readLive()
//   and latestLiveOrigin() and ignoring every re-run of that origin.
// - Actuals and live scores: upsertActual() keeps computed_at when nothing changed; unscoredLive()
//   lists the vintages whose month has an actual and either no score or a score taken on a different
//   actual (a revised actual is scored again); insertLiveScore() writes or replaces one vintage's score.
// - The promotion gate (Stage 8 decision 7, facts §5b) reads the stored rrmse_futures and
//   dm_p_futures rows of the non-benchmark methods: horizon rows (gateByHorizon) or bucket rows
//   (gateByBucket), no regime, window 'expanding' unless asked. validationByHorizon() =
//   validationStatus() of the method with the lowest rRMSE at each h; promotedByHorizon() = the
//   PASSED method with the lowest rRMSE, else 'futures'. The two can disagree on purpose (the
//   lowest-rRMSE method fails DM while a runner-up passes: validation 'failed', a promoted method that
//   is not futures); the tests pin it. A gate's n is the smaller n of the two rows (on a bucket row,
//   the origins scored at every horizon of the bucket).
// - Group-level runs (kind lp | cfar with no commodity) are not created or read here.
import Database from 'better-sqlite3'
import { getDb } from '../../db/client.js'
import { BENCHMARK_METHODS, FORECAST_METHOD_IDS, FORECAST_METRICS, PROC_COMMODITY_IDS, isCalendarDate, type ForecastMethodId, type ProcCommodityId } from '../../../shared/procurement.js'
import {
  FORECAST_TARGETS,
  FVA_STEPS,
  HORIZON_BUCKET_IDS,
  HORIZONS,
  QUANTILES,
  forecastResultFileSchema,
  horizonBucketOf,
  validationStatus,
  type ForecastActual,
  type ForecastParams,
  type ForecastPoint,
  type ForecastResultFile,
  type ForecastRun,
  type ForecastRunSummary,
  type ForecastScore,
  type ForecastTarget,
  type ForecastTest,
  type ForecastWindow,
  type FvaStep,
  type HorizonBucket,
  type InputManifest,
  type LiveForecast,
  type LiveScore,
  type MetricId,
  type QuantileKey,
  type ValidationStatus,
} from '../../../shared/procurement/forecast.js'
import { RELEASE_INSTANT_RE, isInstantInput, releaseInstant } from '../../../shared/procurement/releases.js'

/** A row or argument the forecast repository refuses, or a SQLite constraint failure (`code` is then the SQLite code). */
export class ForecastRepoError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message)
  }
}

/** Rows per multi-row INSERT of insertPoints() (11 parameters a row, far under SQLite's 32,766). */
export const POINT_CHUNK_ROWS = 500

type RunKind = ForecastRun['kind']
type RunStatus = ForecastRun['status']
type RunTag = ForecastRun['tag']

const METHODS: ReadonlySet<string> = new Set(FORECAST_METHOD_IDS)
const COMMODITIES: ReadonlySet<string> = new Set(PROC_COMMODITY_IDS)
const TARGETS: ReadonlySet<string> = new Set(FORECAST_TARGETS)
const WINDOWS: ReadonlySet<string> = new Set<ForecastWindow>(['expanding', 'fixed', 'live'])
const BUCKETS: ReadonlySet<string> = new Set(HORIZON_BUCKET_IDS)
const METRICS: ReadonlySet<string> = new Set(FORECAST_METRICS)
const STEPS: ReadonlySet<string> = new Set(FVA_STEPS)
const FVA_METRICS: ReadonlySet<string> = new Set<FvaStep['metric']>(['mae', 'wape'])
const TEST_NAMES: ReadonlySet<string> = new Set<ForecastTest['test']>(['dm_hln', 'gw', 'pt'])
const LOSSES: ReadonlySet<string> = new Set<ForecastTest['loss']>(['se', 'ae', 'pinball'])
const KINDS: ReadonlySet<string> = new Set<RunKind>(['backtest', 'live', 'score', 'lp', 'cfar'])
const STATUSES: ReadonlySet<string> = new Set<RunStatus>(['running', 'succeeded', 'failed'])
const TAGS: ReadonlySet<string> = new Set<RunTag>(['live', 'DEMO'])
const QUANTILE_KEYS = QUANTILES.map(String) as QuantileKey[]
const METHOD_ORDER = new Map<string, number>(FORECAST_METHOD_IDS.map((m, i) => [m, i]))
const BUCKET_ORDER = new Map<string, number>(HORIZON_BUCKET_IDS.map((b, i) => [b, i]))
const STEP_ORDER = new Map<string, number>(FVA_STEPS.map((s, i) => [s, i]))
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

// ---------------------------------------------------------------------------
// Validation helpers (all throw ForecastRepoError with the field's path)
// ---------------------------------------------------------------------------

const show = (x: unknown): string => (typeof x === 'number' || x === undefined ? String(x) : JSON.stringify(x))

/** Run a write; a SQLite constraint failure becomes a ForecastRepoError that keeps the message and the code. */
function guarded<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof Database.SqliteError && err.code.startsWith('SQLITE_CONSTRAINT')) throw new ForecastRepoError(err.message, err.code)
    throw err
  }
}

function vocab<T extends string>(set: ReadonlySet<string>, x: unknown, what: string): T {
  if (typeof x !== 'string' || !set.has(x)) throw new ForecastRepoError(`${what}: expected one of ${[...set].join(' | ')}, got ${show(x)}`)
  return x as T
}

function finite(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new ForecastRepoError(`${what}: expected a finite number, got ${show(x)}`)
  return x
}

/** null stays null (an explicit gap); anything else must be a finite number. */
function finiteOrNull(x: unknown, what: string): number | null {
  return x == null ? null : finite(x, what)
}

function count(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 0) throw new ForecastRepoError(`${what}: expected a non-negative integer, got ${show(x)}`)
  return x
}

function horizonOf(x: unknown, what: string): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > HORIZONS) throw new ForecastRepoError(`${what}: expected an integer horizon 1..${HORIZONS}, got ${show(x)}`)
  return x
}

function text(x: unknown, what: string): string {
  if (typeof x !== 'string' || x.trim() === '') throw new ForecastRepoError(`${what}: expected a non-empty string, got ${show(x)}`)
  return x
}

function isMonthEnd(d: string): boolean {
  if (!isCalendarDate(d)) return false
  const [y, m, day] = d.split('-').map(Number)
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return day === (m === 2 && leap ? 29 : DAYS_IN_MONTH[m - 1])
}

/** 'YYYY-MM-01' of the month `months` after the month of a calendar date. */
function monthAfter(date: string, months: number): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`
}

function originOf(x: unknown, what: string): string {
  if (typeof x !== 'string' || !isMonthEnd(x)) throw new ForecastRepoError(`${what}: an origin is the last calendar day of its month (YYYY-MM-DD), got ${show(x)}`)
  return x
}

function monthOf(x: unknown, what: string): string {
  if (typeof x !== 'string' || !isCalendarDate(x) || !x.endsWith('-01')) throw new ForecastRepoError(`${what}: expected a month as YYYY-MM-01, got ${show(x)}`)
  return x
}

/** The target month, which must be the origin's month + horizon. */
function alignedMonth(x: unknown, origin: string, horizon: number, what: string): string {
  const month = monthOf(x, what)
  const expected = monthAfter(origin, horizon)
  if (month !== expected) throw new ForecastRepoError(`${what}: the target month of origin ${origin} at horizon ${horizon} is ${expected}, got ${month}`)
  return month
}

function bool01(x: unknown, what: string): number {
  if (typeof x !== 'boolean') throw new ForecastRepoError(`${what}: expected a boolean, got ${show(x)}`)
  return x ? 1 : 0
}

function bool01OrNull(x: unknown, what: string): number | null {
  return x == null ? null : bool01(x, what)
}

/** Quantiles as canonical JSON (QUANTILES order); a key outside QUANTILES or a non-finite value throws. */
function quantilesJson(q: unknown, what: string): string {
  if (q == null || typeof q !== 'object' || Array.isArray(q)) throw new ForecastRepoError(`${what}: expected an object keyed by quantile, got ${show(q)}`)
  const given = q as Record<string, unknown>
  for (const k of Object.keys(given)) if (!(QUANTILE_KEYS as string[]).includes(k)) throw new ForecastRepoError(`${what}: '${k}' is not a quantile of QUANTILES (${QUANTILE_KEYS.join(', ')})`)
  const out: Partial<Record<QuantileKey, number>> = {}
  for (const k of QUANTILE_KEYS) if (k in given) out[k] = finite(given[k], `${what}['${k}']`)
  return JSON.stringify(out)
}

const nowIso = (): string => releaseInstant(new Date().toISOString())

/**
 * A caller's instant normalised to 'YYYY-MM-DDTHH:MM:SSZ' (the shape 086's GLOB CHECKs require); now
 * when omitted. An instant that rounds past the year 9999 has no such shape and is refused here.
 */
function stamp(x: string | undefined, what: string): string {
  if (x == null) return nowIso()
  if (!isInstantInput(x)) throw new ForecastRepoError(`${what}: expected an ISO instant with a zone (YYYY-MM-DDTHH:MM:SSZ), got ${show(x)}`)
  const s = releaseInstant(x)
  if (!RELEASE_INSTANT_RE.test(s)) throw new ForecastRepoError(`${what}: ${show(x)} normalises to ${s}, outside the years 0000–9999`)
  return s
}

function jsonObject(x: unknown, what: string): string {
  if (x == null || typeof x !== 'object' || Array.isArray(x)) throw new ForecastRepoError(`${what}: expected an object, got ${show(x)}`)
  return JSON.stringify(x)
}

const placeholders = (n: number): string => Array(n).fill('?').join(', ')

/** WHERE builder: an omitted value is no filter; a list matches any of its values (an empty list matches nothing). */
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
  oneOf(column: string, value: string | readonly string[] | undefined): this {
    if (value === undefined) return this
    const values = typeof value === 'string' ? [value] : value
    return values.length === 0 ? this.add('0') : this.add(`${column} IN (${placeholders(values.length)})`, ...values)
  }
  get sql(): string {
    return this.clauses.length ? `WHERE ${this.clauses.join(' AND ')}` : ''
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** A stored run: the shared ForecastRun plus where its RESULT JSON was written. */
export interface ForecastRunRecord extends ForecastRun {
  /** The RESULT JSON the pipeline wrote; null until the run completes with one. */
  resultPath: string | null
}

interface RunDbRow {
  id: number
  kind: RunKind
  commodity: ProcCommodityId | null
  target: ForecastTarget | null
  status: RunStatus
  params: string
  manifest: string
  env: string
  startedAt: string
  finishedAt: string | null
  durationSec: number | null
  dataThrough: string | null
  resultPath: string | null
  summary: string | null
  error: string | null
  jobRunId: number | null
  tag: RunTag
}

const RUN_COLS = `id, kind, commodity, target, status, params, manifest, env, started_at AS startedAt, finished_at AS finishedAt,
  duration_sec AS durationSec, data_through AS dataThrough, result_path AS resultPath, summary, error, job_run_id AS jobRunId, tag`

/** Line-level runs only: a group-level run (no commodity) is not a ForecastRun. */
const LINE_RUNS = 'commodity IS NOT NULL AND target IS NOT NULL'

function toRun(r: RunDbRow): ForecastRunRecord {
  return {
    id: r.id,
    kind: r.kind,
    commodity: r.commodity as ProcCommodityId,
    target: r.target as ForecastTarget,
    status: r.status,
    params: JSON.parse(r.params) as ForecastParams,
    manifest: JSON.parse(r.manifest) as InputManifest,
    env: JSON.parse(r.env) as ForecastRun['env'],
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    durationSec: r.durationSec,
    dataThrough: r.dataThrough,
    summary: r.summary == null ? null : (JSON.parse(r.summary) as ForecastRunSummary),
    error: r.error,
    jobRunId: r.jobRunId,
    tag: r.tag,
    resultPath: r.resultPath,
  }
}

function runRow(runId: number, what: string): RunDbRow {
  if (!Number.isInteger(runId) || runId <= 0) throw new ForecastRepoError(`${what}: a run id is a positive integer, got ${show(runId)}`)
  const row = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_forecast_runs WHERE id = ?`).get(runId) as RunDbRow | undefined
  if (row == null) throw new ForecastRepoError(`${what}: run ${runId} does not exist`)
  return row
}

/** The run a write adds rows to: it must exist, be a line-level run and still be running. */
function runningRun(runId: number, what: string): RunDbRow & { commodity: ProcCommodityId; target: ForecastTarget } {
  const run = runRow(runId, what)
  if (run.status !== 'running') throw new ForecastRepoError(`${what}: run ${runId} is ${run.status}; rows are added only while a run is running`)
  if (run.commodity == null || run.target == null) throw new ForecastRepoError(`${what}: run ${runId} is a group-level run (no commodity)`)
  return run as RunDbRow & { commodity: ProcCommodityId; target: ForecastTarget }
}

export interface CreateRunInput {
  kind: RunKind
  commodity: ProcCommodityId
  target: ForecastTarget
  /** What the pipeline is asked to do (completeRun may replace it with the RESULT's echo). */
  params: ForecastParams
  /** The export manifest (completeRun may replace it with the RESULT's echo). */
  manifest: InputManifest
  env: ForecastRun['env']
  jobRunId?: number | null
  tag?: RunTag
  /** An ISO instant; now when omitted. */
  startedAt?: string
}

/** Open a run in status 'running'; returns its id. */
export function createRun(input: CreateRunInput): number {
  const at = 'createRun'
  const kind = vocab<RunKind>(KINDS, input.kind, `${at}: kind`)
  const commodity = vocab<ProcCommodityId>(COMMODITIES, input.commodity, `${at}: commodity`)
  const target = vocab<ForecastTarget>(TARGETS, input.target, `${at}: target`)
  const tag = vocab<RunTag>(TAGS, input.tag ?? 'live', `${at}: tag`)
  const jobRunId = input.jobRunId ?? null
  if (jobRunId != null && (!Number.isInteger(jobRunId) || jobRunId <= 0)) throw new ForecastRepoError(`${at}: jobRunId must be null or a positive integer, got ${show(jobRunId)}`)
  const params = jsonObject(input.params, `${at}: params`)
  const manifest = jsonObject(input.manifest, `${at}: manifest`)
  const env = jsonObject(input.env, `${at}: env`)
  const startedAt = stamp(input.startedAt, `${at}: startedAt`)
  return guarded(() =>
    Number(
      getDb()
        .prepare(`INSERT INTO proc_forecast_runs (kind, commodity, target, status, params, manifest, env, started_at, job_run_id, tag) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)`)
        .run(kind, commodity, target, params, manifest, env, startedAt, jobRunId, tag).lastInsertRowid,
    ),
  )
}

export interface CompleteRunInput {
  /** The last date of data the run saw (YYYY-MM-DD), or null. */
  dataThrough: string | null
  summary: ForecastRunSummary | null
  resultPath?: string | null
  /** Replace the stored params / manifest / env (the RESULT's echo); omitted keeps the stored ones. */
  params?: ForecastParams
  manifest?: InputManifest
  env?: ForecastRun['env']
  /** Wall time in seconds; omitted = finishedAt − startedAt. */
  durationSec?: number
  /** An ISO instant; now when omitted. */
  finishedAt?: string
}

/** Mark a running run 'succeeded'. Throws when the run does not exist or is no longer running (an interrupted or failed run is never completed). */
export function completeRun(runId: number, input: CompleteRunInput): ForecastRunRecord {
  const at = `completeRun(${runId})`
  if (input.dataThrough != null && !isCalendarDate(input.dataThrough)) throw new ForecastRepoError(`${at}: dataThrough must be null or a calendar date YYYY-MM-DD, got ${show(input.dataThrough)}`)
  const finishedAt = stamp(input.finishedAt, `${at}: finishedAt`)
  const durationGiven = input.durationSec == null ? null : finite(input.durationSec, `${at}: durationSec`)
  if (durationGiven != null && durationGiven < 0) throw new ForecastRepoError(`${at}: durationSec must be ≥ 0, got ${durationGiven}`)
  const summary = input.summary == null ? null : jsonObject(input.summary, `${at}: summary`)
  const params = input.params == null ? null : jsonObject(input.params, `${at}: params`)
  const manifest = input.manifest == null ? null : jsonObject(input.manifest, `${at}: manifest`)
  const env = input.env == null ? null : jsonObject(input.env, `${at}: env`)
  const resultPath = input.resultPath == null ? null : text(input.resultPath, `${at}: resultPath`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const run = runRow(runId, at)
      if (run.status !== 'running') throw new ForecastRepoError(`${at}: run ${runId} is ${run.status}, not running`)
      if (finishedAt < run.startedAt) throw new ForecastRepoError(`${at}: finishedAt ${finishedAt} is before startedAt ${run.startedAt}`)
      const duration = durationGiven ?? (Date.parse(finishedAt) - Date.parse(run.startedAt)) / 1000
      db.prepare(
        `UPDATE proc_forecast_runs SET status = 'succeeded', finished_at = ?, duration_sec = ?, data_through = ?, summary = ?, result_path = ?,
           params = COALESCE(?, params), manifest = COALESCE(?, manifest), env = COALESCE(?, env), error = NULL
         WHERE id = ? AND status = 'running'`,
      ).run(finishedAt, duration, input.dataThrough ?? null, summary, resultPath, params, manifest, env, runId)
      return toRun(runRow(runId, at))
    })(),
  )
}

/**
 * Mark a running run 'failed' with its reason (cut to 2,000 characters). Returns false, changing
 * nothing, when the run had already finished; throws when it does not exist.
 */
export function failRun(runId: number, error: string, finishedAt?: string): boolean {
  const at = `failRun(${runId})`
  const message = (typeof error === 'string' && error.trim() !== '' ? error : 'failed without a message').slice(0, 2000)
  const fin = stamp(finishedAt, `${at}: finishedAt`)
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const run = runRow(runId, at)
      if (run.status !== 'running') return false
      const duration = Math.max(0, (Date.parse(fin) - Date.parse(run.startedAt)) / 1000)
      db.prepare(`UPDATE proc_forecast_runs SET status = 'failed', finished_at = ?, duration_sec = ?, error = ? WHERE id = ? AND status = 'running'`).run(
        fin < run.startedAt ? run.startedAt : fin,
        duration,
        message,
        runId,
      )
      return true
    })(),
  )
}

/**
 * Fail every run still 'running' (optionally only those started before an instant): at boot, such a
 * run was interrupted. Its duration stays null. Returns the number of runs marked.
 */
export function markInterruptedRuns(opts: { startedBefore?: string; error?: string } = {}): number {
  const before = opts.startedBefore == null ? null : stamp(opts.startedBefore, 'markInterruptedRuns: startedBefore')
  const error = opts.error ?? 'Interrupted: the process running it stopped before it finished'
  return guarded(
    () =>
      getDb()
        .prepare(`UPDATE proc_forecast_runs SET status = 'failed', finished_at = ?, error = ? WHERE status = 'running' AND (? IS NULL OR started_at < ?)`)
        .run(nowIso(), error, before, before).changes,
  )
}

/** One line-level run, or null. */
export function getRun(runId: number): ForecastRunRecord | null {
  const row = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_forecast_runs WHERE id = ? AND ${LINE_RUNS}`).get(runId) as RunDbRow | undefined
  return row == null ? null : toRun(row)
}

export interface RunFilter {
  kind?: RunKind
  commodity?: ProcCommodityId
  target?: ForecastTarget
  status?: RunStatus
  tag?: RunTag
  /** Default 50. */
  limit?: number
}

/** Line-level runs, newest first. */
export function listRuns(filter: RunFilter = {}): ForecastRunRecord[] {
  const limit = filter.limit ?? 50
  if (!Number.isInteger(limit) || limit <= 0) throw new ForecastRepoError(`listRuns: limit must be a positive integer, got ${show(limit)}`)
  if (filter.status !== undefined) vocab(STATUSES, filter.status, 'listRuns: status')
  const w = new Where().add(LINE_RUNS).eq('kind', filter.kind).eq('commodity', filter.commodity).eq('target', filter.target).eq('status', filter.status).eq('tag', filter.tag)
  const rows = getDb().prepare(`SELECT ${RUN_COLS} FROM proc_forecast_runs ${w.sql} ORDER BY id DESC LIMIT ?`).all(...w.args, limit) as RunDbRow[]
  return rows.map(toRun)
}

/**
 * The latest run of a kind for a line and target: by default the latest SUCCEEDED one (what a view
 * reads); `status: 'any'` for the latest attempt whatever its outcome.
 */
export function latestRun(kind: RunKind, commodity: ProcCommodityId, target: ForecastTarget, opts: { status?: RunStatus | 'any'; tag?: RunTag } = {}): ForecastRunRecord | null {
  const status = opts.status ?? 'succeeded'
  return listRuns({ kind, commodity, target, status: status === 'any' ? undefined : status, tag: opts.tag, limit: 1 })[0] ?? null
}

// ---------------------------------------------------------------------------
// Backtest rows: points, scores, tests, FVA
// ---------------------------------------------------------------------------

interface PointRow {
  method: string
  window: string
  origin: string
  horizon: number
  targetMonth: string
  point: number | null
  quantiles: string
  clean: number
}

function pointRow(p: ForecastPoint, what: string): PointRow {
  if (p == null || typeof p !== 'object') throw new ForecastRepoError(`${what}: expected a point, got ${show(p)}`)
  const origin = originOf(p.origin, `${what}.origin`)
  const horizon = horizonOf(p.horizon, `${what}.horizon`)
  return {
    method: vocab(METHODS, p.method, `${what}.method`),
    window: vocab(WINDOWS, p.window, `${what}.window`),
    origin,
    horizon,
    targetMonth: alignedMonth(p.targetMonth, origin, horizon, `${what}.targetMonth`),
    point: finiteOrNull(p.point, `${what}.point`),
    quantiles: quantilesJson(p.quantiles, `${what}.quantiles`),
    clean: bool01(p.clean, `${what}.clean`),
  }
}

/**
 * Store a running run's forecast points in ONE transaction, POINT_CHUNK_ROWS rows per statement.
 * Every point is validated first; any failure stores nothing. Returns the number of points stored.
 */
export function insertPoints(runId: number, points: readonly ForecastPoint[]): number {
  const at = `insertPoints(${runId})`
  const rows = points.map((p, i) => pointRow(p, `${at}: points[${i}]`))
  const db = getDb()
  const cols = '(run_id, commodity, target, method, window, origin, horizon, target_month, point, quantiles, clean)'
  const tuple = `(${placeholders(11)})`
  guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, at)
      const flat = (r: PointRow): unknown[] => [runId, run.commodity, run.target, r.method, r.window, r.origin, r.horizon, r.targetMonth, r.point, r.quantiles, r.clean]
      let i = 0
      if (rows.length >= POINT_CHUNK_ROWS) {
        const many = db.prepare(`INSERT INTO proc_forecast_points ${cols} VALUES ${Array(POINT_CHUNK_ROWS).fill(tuple).join(', ')}`)
        for (; i + POINT_CHUNK_ROWS <= rows.length; i += POINT_CHUNK_ROWS) many.run(rows.slice(i, i + POINT_CHUNK_ROWS).flatMap(flat))
      }
      const one = db.prepare(`INSERT INTO proc_forecast_points ${cols} VALUES ${tuple}`)
      for (; i < rows.length; i++) one.run(flat(rows[i]))
    })(),
  )
  return rows.length
}

function scoreRow(s: ForecastScore, what: string): unknown[] {
  if (s == null || typeof s !== 'object') throw new ForecastRepoError(`${what}: expected a score, got ${show(s)}`)
  const horizon = s.horizon == null ? null : horizonOf(s.horizon, `${what}.horizon`)
  const bucket = vocab<HorizonBucket>(BUCKETS, s.bucket, `${what}.bucket`)
  if (horizon != null && bucket !== horizonBucketOf(horizon)) throw new ForecastRepoError(`${what}.bucket: a horizon-${horizon} row sits in bucket '${horizonBucketOf(horizon)}', got '${bucket}'`)
  if (s.regime != null && typeof s.regime !== 'string') throw new ForecastRepoError(`${what}.regime: expected a string or null, got ${show(s.regime)}`)
  return [
    vocab(METHODS, s.method, `${what}.method`),
    vocab(WINDOWS, s.window, `${what}.window`),
    horizon,
    bucket,
    vocab(METRICS, s.metric, `${what}.metric`),
    finiteOrNull(s.value, `${what}.value`),
    finiteOrNull(s.ciLo, `${what}.ciLo`),
    finiteOrNull(s.ciHi, `${what}.ciHi`),
    count(s.n, `${what}.n`),
    s.benchmark == null ? null : vocab(METHODS, s.benchmark, `${what}.benchmark`),
    s.regime ?? null,
  ]
}

/** Store a running run's score rows in one transaction; returns the number stored. */
export function insertScores(runId: number, scores: readonly ForecastScore[]): number {
  const at = `insertScores(${runId})`
  const rows = scores.map((s, i) => scoreRow(s, `${at}: scores[${i}]`))
  const db = getDb()
  guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, at)
      const stmt = db.prepare(
        `INSERT INTO proc_forecast_scores (run_id, commodity, target, method, window, horizon, bucket, metric, value, ci_lo, ci_hi, n, benchmark, regime)
         VALUES (?, ?, ?, ${placeholders(11)})`,
      )
      for (const r of rows) stmt.run(runId, run.commodity, run.target, ...r)
    })(),
  )
  return rows.length
}

function testRow(t: ForecastTest, what: string): unknown[] {
  if (t == null || typeof t !== 'object') throw new ForecastRepoError(`${what}: expected a test, got ${show(t)}`)
  return [
    vocab(METHODS, t.methodA, `${what}.methodA`),
    vocab(METHODS, t.methodB, `${what}.methodB`),
    horizonOf(t.horizon, `${what}.horizon`),
    vocab(TEST_NAMES, t.test, `${what}.test`),
    finiteOrNull(t.statistic, `${what}.statistic`),
    finiteOrNull(t.pValue, `${what}.pValue`),
    count(t.n, `${what}.n`),
    vocab(LOSSES, t.loss, `${what}.loss`),
  ]
}

/** Store a running run's test rows in one transaction; returns the number stored. */
export function insertTests(runId: number, tests: readonly ForecastTest[]): number {
  const at = `insertTests(${runId})`
  const rows = tests.map((t, i) => testRow(t, `${at}: tests[${i}]`))
  const db = getDb()
  guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, at)
      const stmt = db.prepare(
        `INSERT INTO proc_forecast_tests (run_id, commodity, target, method_a, method_b, horizon, test, statistic, p_value, n, loss) VALUES (?, ?, ?, ${placeholders(8)})`,
      )
      for (const r of rows) stmt.run(runId, run.commodity, run.target, ...r)
    })(),
  )
  return rows.length
}

function fvaRow(f: FvaStep, what: string): unknown[] {
  if (f == null || typeof f !== 'object') throw new ForecastRepoError(`${what}: expected an FVA step, got ${show(f)}`)
  return [
    vocab(BUCKETS, f.bucket, `${what}.bucket`),
    vocab(STEPS, f.step, `${what}.step`),
    vocab(FVA_METRICS, f.metric, `${what}.metric`),
    finiteOrNull(f.value, `${what}.value`),
    finiteOrNull(f.deltaVsPrev, `${what}.deltaVsPrev`),
    count(f.n, `${what}.n`),
  ]
}

/** Store a running run's forecast-value-added rows in one transaction; returns the number stored. */
export function insertFva(runId: number, rows: readonly FvaStep[]): number {
  const at = `insertFva(${runId})`
  const params = rows.map((f, i) => fvaRow(f, `${at}: fva[${i}]`))
  const db = getDb()
  guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, at)
      const stmt = db.prepare(`INSERT INTO proc_forecast_fva (run_id, commodity, target, bucket, step, metric, value, delta_vs_prev, n) VALUES (?, ?, ?, ${placeholders(6)})`)
      for (const p of params) stmt.run(runId, run.commodity, run.target, ...p)
    })(),
  )
  return params.length
}

interface PointDbRow {
  method: ForecastMethodId
  origin: string
  horizon: number
  targetMonth: string
  point: number | null
  quantiles: string
  window: ForecastWindow
  clean: number
}

export interface PointFilter {
  method?: ForecastMethodId | readonly ForecastMethodId[]
  window?: ForecastWindow
  horizon?: number
  origin?: string
}

/** Points of a run, ordered by method, window, origin, horizon. */
export function readPoints(runId: number, filter: PointFilter = {}): ForecastPoint[] {
  const w = new Where().add('run_id = ?', runId).oneOf('method', filter.method).eq('window', filter.window).eq('horizon', filter.horizon).eq('origin', filter.origin)
  const rows = getDb()
    .prepare(`SELECT method, origin, horizon, target_month AS targetMonth, point, quantiles, window, clean FROM proc_forecast_points ${w.sql} ORDER BY method, window, origin, horizon`)
    .all(...w.args) as PointDbRow[]
  return rows.map((r) => ({ ...r, quantiles: JSON.parse(r.quantiles) as Partial<Record<QuantileKey, number>>, clean: r.clean === 1 }))
}

export interface ScoreFilter {
  method?: ForecastMethodId | readonly ForecastMethodId[]
  window?: ForecastWindow
  /** A horizon; null = the bucket rows only. */
  horizon?: number | null
  bucket?: HorizonBucket
  metric?: MetricId | readonly MetricId[]
  /** A regime; null = the rows without one. */
  regime?: string | null
}

/** Score rows of a run, ordered by method, window, metric, horizon rows before bucket rows, regime. */
export function readScores(runId: number, filter: ScoreFilter = {}): ForecastScore[] {
  const w = new Where()
    .add('run_id = ?', runId)
    .oneOf('method', filter.method)
    .eq('window', filter.window)
    .nullable('horizon', filter.horizon)
    .eq('bucket', filter.bucket)
    .oneOf('metric', filter.metric)
    .nullable('regime', filter.regime)
  return getDb()
    .prepare(
      `SELECT method, window, horizon, bucket, metric, value, ci_lo AS ciLo, ci_hi AS ciHi, n, benchmark, regime FROM proc_forecast_scores ${w.sql}
       ORDER BY method, window, metric, horizon IS NULL, horizon, bucket, regime`,
    )
    .all(...w.args) as ForecastScore[]
}

export interface TestFilter {
  methodA?: ForecastMethodId
  methodB?: ForecastMethodId
  horizon?: number
  test?: ForecastTest['test']
}

/** Test rows of a run, ordered by methodA, methodB, test, horizon. */
export function readTests(runId: number, filter: TestFilter = {}): ForecastTest[] {
  const w = new Where().add('run_id = ?', runId).eq('method_a', filter.methodA).eq('method_b', filter.methodB).eq('horizon', filter.horizon).eq('test', filter.test)
  return getDb()
    .prepare(`SELECT method_a AS methodA, method_b AS methodB, horizon, test, statistic, p_value AS pValue, n, loss FROM proc_forecast_tests ${w.sql} ORDER BY method_a, method_b, test, horizon`)
    .all(...w.args) as ForecastTest[]
}

/** FVA rows of a run in process order: bucket (HORIZON_BUCKET_IDS), then step (FVA_STEPS), then metric. */
export function readFva(runId: number, filter: { bucket?: HorizonBucket } = {}): FvaStep[] {
  const w = new Where().add('run_id = ?', runId).eq('bucket', filter.bucket)
  const rows = getDb().prepare(`SELECT bucket, step, metric, value, delta_vs_prev AS deltaVsPrev, n FROM proc_forecast_fva ${w.sql}`).all(...w.args) as FvaStep[]
  const order = (f: FvaStep): number[] => [BUCKET_ORDER.get(f.bucket) ?? 99, STEP_ORDER.get(f.step) ?? 99, f.metric === 'mae' ? 0 : 1]
  return rows.sort((a, b) => {
    const [x, y] = [order(a), order(b)]
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  })
}

// ---------------------------------------------------------------------------
// Live vintages, actuals and live scores
// ---------------------------------------------------------------------------

/** One live vintage as the forecast job hands it over (the run gives commodity and target). */
export interface LiveForecastInput {
  method: ForecastMethodId
  origin: string
  horizon: number
  targetMonth: string
  /** Required: a vintage without a point could never be scored, and vintages are permanent. */
  point: number
  quantiles: Partial<Record<QuantileKey, number>>
  /** e.g. `${method}@${libVersion}#${paramsHash}`. */
  modelVersion: string
  /** Hash of the input files the vintage was computed from. */
  inputHash: string
  /** An ISO instant; now when omitted. */
  createdAt?: string
}

/**
 * Append live vintages to a running 'live' run. A (commodity, target, method, origin, horizon)
 * already stored keeps its FIRST vintage and counts as ignored (also a repeat within the call);
 * any other constraint failure throws. Every row is validated first (a null point is refused);
 * any failure stores nothing. Runs only inside a transaction — the one that completes the run, as
 * storeResult() does — so a run that fails before completing leaves no permanent vintage.
 */
export function insertLive(runId: number, rows: readonly LiveForecastInput[]): { inserted: number; ignored: number } {
  const at = `insertLive(${runId})`
  const db = getDb()
  if (!db.inTransaction) throw new ForecastRepoError(`${at}: live vintages are permanent; append them inside the transaction that completes their run (storeResult() does), so a run that fails leaves none`)
  const params = rows.map((r, i) => {
    const what = `${at}: rows[${i}]`
    if (r == null || typeof r !== 'object') throw new ForecastRepoError(`${what}: expected a live forecast, got ${show(r)}`)
    const origin = originOf(r.origin, `${what}.origin`)
    const horizon = horizonOf(r.horizon, `${what}.horizon`)
    return [
      vocab(METHODS, r.method, `${what}.method`),
      origin,
      horizon,
      alignedMonth(r.targetMonth, origin, horizon, `${what}.targetMonth`),
      finite(r.point, `${what}.point`),
      quantilesJson(r.quantiles, `${what}.quantiles`),
      text(r.modelVersion, `${what}.modelVersion`),
      text(r.inputHash, `${what}.inputHash`),
      stamp(r.createdAt, `${what}.createdAt`),
    ]
  })
  const inserted = guarded(() =>
    db.transaction(() => {
      const run = runningRun(runId, at)
      if (run.kind !== 'live') throw new ForecastRepoError(`${at}: run ${runId} is a ${run.kind} run; live vintages belong to a 'live' run`)
      // The upsert skips a stored KEY only (086's trigger already drops it whatever the verb);
      // unlike OR IGNORE, it lets a CHECK, NOT NULL or other UNIQUE failure through as an error.
      const stmt = db.prepare(
        `INSERT INTO proc_forecast_live (run_id, commodity, target, method, origin, horizon, target_month, point, quantiles, model_version, input_hash, created_at)
         VALUES (?, ?, ?, ${placeholders(9)})
         ON CONFLICT (commodity, target, method, origin, horizon) DO NOTHING`,
      )
      return params.reduce((n, p) => n + stmt.run(runId, run.commodity, run.target, ...p).changes, 0)
    })(),
  )
  return { inserted, ignored: params.length - inserted }
}

interface LiveDbRow {
  id: number
  runId: number
  commodity: ProcCommodityId
  target: ForecastTarget
  method: ForecastMethodId
  origin: string
  horizon: number
  targetMonth: string
  point: number | null
  quantiles: string
  modelVersion: string
  inputHash: string
  createdAt: string
  actual: number | null
  scoredAt: string | null
  error: number | null
}

const LIVE_COLS = `l.id, l.run_id AS runId, l.commodity, l.target, l.method, l.origin, l.horizon, l.target_month AS targetMonth, l.point, l.quantiles,
  l.model_version AS modelVersion, l.input_hash AS inputHash, l.created_at AS createdAt`

const toLive = (r: LiveDbRow): LiveForecast => ({ ...r, quantiles: JSON.parse(r.quantiles) as Partial<Record<QuantileKey, number>> })

export interface LiveFilter {
  commodity?: ProcCommodityId
  target?: ForecastTarget
  method?: ForecastMethodId | readonly ForecastMethodId[]
  origin?: string
  horizon?: number
  runId?: number
}

/**
 * Live vintages, ordered by origin, method, horizon. `actual`, `scoredAt` and `error` describe the
 * score when there is one (the actual it was scored on); an unscored vintage shows the stored actual
 * of its month, if any, with scoredAt and error null.
 */
export function readLive(filter: LiveFilter = {}): LiveForecast[] {
  const w = new Where().eq('l.commodity', filter.commodity).eq('l.target', filter.target).oneOf('l.method', filter.method).eq('l.origin', filter.origin).eq('l.horizon', filter.horizon).eq('l.run_id', filter.runId)
  const rows = getDb()
    .prepare(
      `SELECT ${LIVE_COLS}, COALESCE(s.actual, a.actual) AS actual, s.scored_at AS scoredAt, s.error
       FROM proc_forecast_live l
       LEFT JOIN proc_forecast_live_scores s ON s.live_id = l.id
       LEFT JOIN proc_forecast_actuals a ON a.commodity = l.commodity AND a.target = l.target AND a.target_month = l.target_month
       ${w.sql} ORDER BY l.origin, l.method, l.horizon`,
    )
    .all(...w.args) as LiveDbRow[]
  return rows.map(toLive)
}

/** The latest origin with a live vintage for a line and target, or null. */
export function latestLiveOrigin(commodity: ProcCommodityId, target: ForecastTarget): string | null {
  const row = getDb().prepare(`SELECT MAX(origin) AS origin FROM proc_forecast_live WHERE commodity = ? AND target = ?`).get(commodity, target) as { origin: string | null }
  return row.origin
}

/** A vintage to score: `actual` is its month's CURRENT actual; scoredAt / error belong to a stale score, if any. */
export type UnscoredLive = LiveForecast & { actual: number }

/**
 * Vintages whose target month has an actual and either no score or a score taken on a different
 * actual (a revised actual is scored again), ordered by commodity, target, origin, method, horizon.
 */
export function unscoredLive(filter: { commodity?: ProcCommodityId; target?: ForecastTarget } = {}): UnscoredLive[] {
  const w = new Where().add('(s.live_id IS NULL OR s.actual IS NOT a.actual)').eq('l.commodity', filter.commodity).eq('l.target', filter.target)
  const rows = getDb()
    .prepare(
      `SELECT ${LIVE_COLS}, a.actual, s.scored_at AS scoredAt, s.error
       FROM proc_forecast_live l
       JOIN proc_forecast_actuals a ON a.commodity = l.commodity AND a.target = l.target AND a.target_month = l.target_month
       LEFT JOIN proc_forecast_live_scores s ON s.live_id = l.id
       ${w.sql} ORDER BY l.commodity, l.target, l.origin, l.method, l.horizon`,
    )
    .all(...w.args) as (LiveDbRow & { actual: number })[]
  return rows.map((r) => ({ ...toLive(r), actual: r.actual }))
}

/** Relative tolerance within which a scored actual IS the stored actual (a round trip through CSV and JSON may move the last bit). */
const SAME_ACTUAL_REL = 1e-9

/**
 * Write the score of one vintage, or replace the score it had (a re-score on a revised actual).
 * An actual within SAME_ACTUAL_REL of the month's stored actual is stored as the stored value, so a
 * last-bit drift on the way through the pipeline never makes the vintage look stale to
 * unscoredLive(). Throws when the vintage does not exist (FOREIGN KEY) or a field is invalid.
 */
export function insertLiveScore(score: LiveScore, scoredAt?: string): 'inserted' | 'updated' {
  const at = 'insertLiveScore'
  if (score == null || typeof score !== 'object') throw new ForecastRepoError(`${at}: expected a live score, got ${show(score)}`)
  if (!Number.isInteger(score.liveId) || score.liveId <= 0) throw new ForecastRepoError(`${at}: liveId is a positive integer, got ${show(score.liveId)}`)
  const what = `${at}(${score.liveId})`
  const absErr = finite(score.absErr, `${what}.absErr`)
  if (absErr < 0) throw new ForecastRepoError(`${what}.absErr: expected ≥ 0, got ${absErr}`)
  const row = {
    liveId: score.liveId,
    actual: finite(score.actual, `${what}.actual`),
    error: finite(score.error, `${what}.error`),
    absErr,
    pctErr: finiteOrNull(score.pctErr, `${what}.pctErr`),
    pinball: quantilesJson(score.pinball, `${what}.pinball`),
    crps: finiteOrNull(score.crps, `${what}.crps`),
    in80: bool01OrNull(score.in80, `${what}.in80`),
    in90: bool01OrNull(score.in90, `${what}.in90`),
    pit: finiteOrNull(score.pit, `${what}.pit`),
    scoredAt: stamp(scoredAt, `${what}: scoredAt`),
  }
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const stored = db
        .prepare(
          `SELECT a.actual FROM proc_forecast_live l
           JOIN proc_forecast_actuals a ON a.commodity = l.commodity AND a.target = l.target AND a.target_month = l.target_month WHERE l.id = ?`,
        )
        .get(row.liveId) as { actual: number } | undefined
      if (stored != null && Math.abs(stored.actual - row.actual) <= SAME_ACTUAL_REL * Math.max(1, Math.abs(stored.actual))) row.actual = stored.actual
      const existed = db.prepare(`SELECT 1 FROM proc_forecast_live_scores WHERE live_id = ?`).get(row.liveId) != null
      db.prepare(
        `INSERT INTO proc_forecast_live_scores (live_id, actual, error, abs_err, pct_err, pinball, crps, in80, in90, pit, scored_at)
         VALUES (@liveId, @actual, @error, @absErr, @pctErr, @pinball, @crps, @in80, @in90, @pit, @scoredAt)
         ON CONFLICT(live_id) DO UPDATE SET actual = excluded.actual, error = excluded.error, abs_err = excluded.abs_err, pct_err = excluded.pct_err,
           pinball = excluded.pinball, crps = excluded.crps, in80 = excluded.in80, in90 = excluded.in90, pit = excluded.pit, scored_at = excluded.scored_at`,
      ).run(row)
      return existed ? ('updated' as const) : ('inserted' as const)
    })(),
  )
}

/** A stored live score with when it was taken. */
export type StoredLiveScore = LiveScore & { scoredAt: string }

/** Live scores, optionally of one line / target / origin, ordered by origin, method, horizon of their vintage. */
export function readLiveScores(filter: { commodity?: ProcCommodityId; target?: ForecastTarget; origin?: string } = {}): StoredLiveScore[] {
  const w = new Where().eq('l.commodity', filter.commodity).eq('l.target', filter.target).eq('l.origin', filter.origin)
  const rows = getDb()
    .prepare(
      `SELECT s.live_id AS liveId, s.actual, s.error, s.abs_err AS absErr, s.pct_err AS pctErr, s.pinball, s.crps, s.in80, s.in90, s.pit, s.scored_at AS scoredAt
       FROM proc_forecast_live_scores s JOIN proc_forecast_live l ON l.id = s.live_id
       ${w.sql} ORDER BY l.origin, l.method, l.horizon`,
    )
    .all(...w.args) as (Omit<StoredLiveScore, 'pinball' | 'in80' | 'in90'> & { pinball: string; in80: number | null; in90: number | null })[]
  return rows.map((r) => ({
    ...r,
    pinball: JSON.parse(r.pinball) as Partial<Record<QuantileKey, number>>,
    in80: r.in80 == null ? null : r.in80 === 1,
    in90: r.in90 == null ? null : r.in90 === 1,
  }))
}

/** An actual to store: ForecastActual with `asOf` (the instant it was computed) defaulting to now. */
export type ActualInput = Omit<ForecastActual, 'asOf'> & { asOf?: string }

/**
 * Store the realised target of a month (`month` is YYYY-MM-01). An identical value and source is
 * 'unchanged' and keeps its computed_at; otherwise the row is inserted or replaced.
 */
export function upsertActual(a: ActualInput): 'inserted' | 'updated' | 'unchanged' {
  const at = 'upsertActual'
  if (a == null || typeof a !== 'object') throw new ForecastRepoError(`${at}: expected an actual, got ${show(a)}`)
  const row = {
    commodity: vocab<ProcCommodityId>(COMMODITIES, a.commodity, `${at}: commodity`),
    target: vocab<ForecastTarget>(TARGETS, a.target, `${at}: target`),
    month: monthOf(a.month, `${at}: month`),
    value: finite(a.value, `${at}: value`),
    source: text(a.source, `${at}: source`),
    computedAt: stamp(a.asOf, `${at}: asOf`),
  }
  const db = getDb()
  return guarded(() =>
    db.transaction(() => {
      const existing = db.prepare(`SELECT actual, source FROM proc_forecast_actuals WHERE commodity = ? AND target = ? AND target_month = ?`).get(row.commodity, row.target, row.month) as
        | { actual: number; source: string }
        | undefined
      if (existing != null && existing.actual === row.value && existing.source === row.source) return 'unchanged' as const
      db.prepare(
        `INSERT INTO proc_forecast_actuals (commodity, target, target_month, actual, source, computed_at) VALUES (@commodity, @target, @month, @value, @source, @computedAt)
         ON CONFLICT(commodity, target, target_month) DO UPDATE SET actual = excluded.actual, source = excluded.source, computed_at = excluded.computed_at`,
      ).run(row)
      return existing == null ? ('inserted' as const) : ('updated' as const)
    })(),
  )
}

/** Stored actuals of a line and target, ascending by month; `from` / `to` are inclusive YYYY-MM-01 months. */
export function readActuals(commodity: ProcCommodityId, target: ForecastTarget, opts: { from?: string; to?: string } = {}): ForecastActual[] {
  const w = new Where().add('commodity = ?', commodity).add('target = ?', target)
  if (opts.from != null) w.add('target_month >= ?', monthOf(opts.from, 'readActuals: from'))
  if (opts.to != null) w.add('target_month <= ?', monthOf(opts.to, 'readActuals: to'))
  return getDb()
    .prepare(`SELECT commodity, target, target_month AS month, actual AS value, source, computed_at AS asOf FROM proc_forecast_actuals ${w.sql} ORDER BY target_month`)
    .all(...w.args) as ForecastActual[]
}

// ---------------------------------------------------------------------------
// Storing a pipeline RESULT (the one path orchestration uses)
// ---------------------------------------------------------------------------

/** The kind of run that stores each RESULT kind: a `forecast` RESULT holds a 'live' run's vintages. */
export const RUN_KIND_BY_RESULT: Readonly<Record<ForecastResultFile['kind'], RunKind>> = { backtest: 'backtest', forecast: 'live', score: 'score' }

export interface StoreResultInput {
  /** Where the RESULT JSON was written (stored as the run's resultPath). */
  resultPath: string
  /** The run summary, or a function called inside the transaction once the rows are stored (it may read e.g. gateByBucket(runId)). */
  summary: ForecastRunSummary | null | ((runId: number) => ForecastRunSummary | null)
  /** Required by a forecast RESULT with points: what every live vintage records (the RESULT carries neither). */
  live?: {
    /** The model version of a method's vintages, e.g. `${method}@${libVersion}#${paramsHash}` (non-empty). */
    modelVersion: (method: ForecastMethodId) => string
    /** Hash of the input files the vintages were computed from. */
    inputHash: string
    /** An ISO instant; now when omitted. */
    createdAt?: string
  }
  /** Wall time in seconds; omitted = finishedAt − startedAt. */
  durationSec?: number
  /** An ISO instant; now when omitted. */
  finishedAt?: string
}

/** What storeResult() stored, with the run it completed. */
export interface StoredResult {
  run: ForecastRunRecord
  /** Backtest points (a forecast RESULT's points are live vintages, counted in `live`). */
  points: number
  scores: number
  tests: number
  fva: number
  live: { inserted: number; ignored: number }
  liveScores: { inserted: number; updated: number }
}

/** At most this many schema issues are quoted in a refusal; the rest are counted. */
const ISSUES_QUOTED = 8

/**
 * Store a pipeline RESULT (the JSON `ml/procurement/run.py` announced) under its run and complete
 * the run, in ONE transaction. The JSON is validated here with forecastResultFileSchema and what the
 * schema returns is stored. The RESULT must fit the run: running, of kind RUN_KIND_BY_RESULT[kind],
 * with the RESULT's commodity and target. A forecast RESULT's points become live vintages
 * (`input.live` gives their model version and input hash); another kind's points are backtest
 * points. A score RESULT's liveScores are written with insertLiveScore(), each for a stored vintage
 * of the run's own commodity and target; another kind may carry none. The run is completed with the
 * RESULT's dataThrough and its echoed params, manifest and env.
 * On any refusal nothing is stored, the run is marked failed with the reason (when it is still
 * running) and the error is thrown. Refuses to run inside a transaction (an enclosing rollback would
 * undo the failure mark), without touching the run.
 */
export function storeResult(runId: number, json: unknown, input: StoreResultInput): StoredResult {
  const at = `storeResult(${runId})`
  const db = getDb()
  if (db.inTransaction) throw new ForecastRepoError(`${at}: call it outside any transaction (a refusal is recorded as the run's failure, which an enclosing rollback would undo)`)
  try {
    if (input == null || typeof input !== 'object') throw new ForecastRepoError(`${at}: expected the store input (resultPath, summary, live), got ${show(input)}`)
    const parsed = forecastResultFileSchema.safeParse(json)
    if (!parsed.success) {
      const issues = parsed.error.issues
      const quoted = issues.slice(0, ISSUES_QUOTED).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      const more = issues.length > ISSUES_QUOTED ? `; and ${issues.length - ISSUES_QUOTED} more` : ''
      throw new ForecastRepoError(`${at}: the RESULT does not match the contract — ${quoted.join('; ')}${more}`)
    }
    const result = parsed.data
    return guarded(() =>
      db.transaction((): StoredResult => {
        const run = runningRun(runId, at)
        const kind = RUN_KIND_BY_RESULT[result.kind]
        if (run.kind !== kind) throw new ForecastRepoError(`${at}: a ${result.kind} RESULT is stored by a '${kind}' run; run ${runId} is a '${run.kind}' run`)
        if (result.commodity !== run.commodity || result.target !== run.target)
          throw new ForecastRepoError(`${at}: the RESULT is for ${result.commodity} ${result.target}; run ${runId} is for ${run.commodity} ${run.target}`)
        const liveScores = result.liveScores ?? []
        if (result.kind !== 'score' && liveScores.length > 0) throw new ForecastRepoError(`${at}: a ${result.kind} RESULT carries no liveScores (a score RESULT does)`)
        // A live score is keyed by its vintage id alone: it must score a vintage of the run's own line.
        const vintageLine = db.prepare(`SELECT commodity, target FROM proc_forecast_live WHERE id = ?`)
        liveScores.forEach((s, i) => {
          const v = vintageLine.get(s.liveId) as { commodity: string; target: string } | undefined
          if (v == null) throw new ForecastRepoError(`${at}: liveScores[${i}]: no live vintage ${s.liveId}`)
          if (v.commodity !== run.commodity || v.target !== run.target)
            throw new ForecastRepoError(`${at}: liveScores[${i}] scores vintage ${s.liveId} of ${v.commodity} ${v.target}; run ${runId} is for ${run.commodity} ${run.target}`)
        })

        let points = 0
        let live = { inserted: 0, ignored: 0 }
        if (result.kind !== 'forecast') points = insertPoints(runId, result.points)
        else if (result.points.length > 0) {
          const provenance = input.live
          if (provenance == null) throw new ForecastRepoError(`${at}: a forecast RESULT needs input.live (the model version and input hash of its vintages)`)
          const rows = result.points.map((p, i): LiveForecastInput => {
            if (p.point == null) throw new ForecastRepoError(`${at}: points[${i}].point is null; a live vintage carries a point (a fit that fails is filled with the no-change forecast)`)
            return { method: p.method, origin: p.origin, horizon: p.horizon, targetMonth: p.targetMonth, point: p.point, quantiles: p.quantiles, modelVersion: provenance.modelVersion(p.method), inputHash: provenance.inputHash, createdAt: provenance.createdAt }
          })
          live = insertLive(runId, rows)
        }
        const scores = insertScores(runId, result.scores)
        const tests = insertTests(runId, result.tests)
        const fva = insertFva(runId, result.fva)
        const scored = { inserted: 0, updated: 0 }
        for (const s of liveScores) scored[insertLiveScore(s)]++
        const summary = typeof input.summary === 'function' ? input.summary(runId) : input.summary
        const completed = completeRun(runId, {
          dataThrough: result.dataThrough,
          summary,
          resultPath: input.resultPath,
          params: result.params,
          manifest: result.manifest,
          env: result.env,
          durationSec: input.durationSec,
          finishedAt: input.finishedAt,
        })
        return { run: completed, points, scores, tests, fva, live, liveScores: scored }
      })(),
    )
  } catch (err) {
    // The transaction has rolled back: record the refusal as the run's failure. A finished run is
    // left as it is (failRun answers false); an unknown run has nothing to mark.
    try {
      failRun(runId, err instanceof Error ? err.message : String(err))
    } catch {
      // the run does not exist (or the id is not one)
    }
    throw err
  }
}

// ---------------------------------------------------------------------------
// The promotion gate (decision 7; facts §5b)
// ---------------------------------------------------------------------------

/** One non-benchmark method's evidence against the futures benchmark at a horizon or bucket. */
export interface GateCandidate {
  method: ForecastMethodId
  /** The stored rrmse_futures: RMSE(method) / RMSE(futures). */
  rrmse: number
  /** The stored dm_p_futures (DM/HLN, squared loss); null when absent or not computed. */
  dmP: number | null
  /** Scored origins: the smaller n of the two rows. */
  n: number
  status: ValidationStatus
}

export interface GateResult {
  /** validationStatus() of `best`; 'untested' when no non-benchmark method has an rRMSE. */
  status: ValidationStatus
  /** The non-benchmark method with the lowest rRMSE (ties: FORECAST_METHOD_IDS order). */
  best: GateCandidate | null
  /** The PASSED method with the lowest rRMSE, else 'futures' (the method the fan shows). */
  promoted: ForecastMethodId
  /** Every non-benchmark method with an rRMSE, best first. */
  candidates: GateCandidate[]
}

export type HorizonGate = GateResult & { horizon: number }
export type BucketGate = GateResult & { bucket: HorizonBucket }

interface GateDbRow {
  method: ForecastMethodId
  horizon: number | null
  bucket: HorizonBucket
  metric: 'rrmse_futures' | 'dm_p_futures'
  value: number | null
  n: number
}

function gateRows(runId: number, window: ForecastWindow, horizonRows: boolean): GateDbRow[] {
  vocab(WINDOWS, window, 'gate: window')
  return getDb()
    .prepare(
      `SELECT method, horizon, bucket, metric, value, n FROM proc_forecast_scores
       WHERE run_id = ? AND window = ? AND regime IS NULL AND metric IN ('rrmse_futures', 'dm_p_futures') AND horizon IS ${horizonRows ? 'NOT NULL' : 'NULL'}`,
    )
    .all(runId, window) as GateDbRow[]
}

function gateOf(rows: readonly GateDbRow[]): GateResult {
  const byMethod = new Map<ForecastMethodId, { rrmse?: GateDbRow; dm?: GateDbRow }>()
  for (const r of rows) {
    if (BENCHMARK_METHODS.includes(r.method)) continue
    const entry = byMethod.get(r.method) ?? {}
    if (r.metric === 'rrmse_futures') entry.rrmse = r
    else entry.dm = r
    byMethod.set(r.method, entry)
  }
  const candidates: GateCandidate[] = []
  for (const [method, { rrmse, dm }] of byMethod) {
    if (rrmse?.value == null) continue
    const dmP = dm?.value ?? null
    const n = dm == null ? rrmse.n : Math.min(rrmse.n, dm.n)
    candidates.push({ method, rrmse: rrmse.value, dmP, n, status: validationStatus(rrmse.value, dmP, n) })
  }
  candidates.sort((a, b) => a.rrmse - b.rrmse || (METHOD_ORDER.get(a.method) ?? 99) - (METHOD_ORDER.get(b.method) ?? 99))
  const best = candidates[0] ?? null
  return { status: best?.status ?? 'untested', best, promoted: candidates.find((c) => c.status === 'passed')?.method ?? 'futures', candidates }
}

/** The gate at every horizon 1..HORIZONS from the run's horizon rows (window 'expanding' unless asked). */
export function gateByHorizon(runId: number, window: ForecastWindow = 'expanding'): HorizonGate[] {
  const rows = gateRows(runId, window, true)
  return Array.from({ length: HORIZONS }, (_, i) => ({ horizon: i + 1, ...gateOf(rows.filter((r) => r.horizon === i + 1)) }))
}

/** The gate of every bucket (HORIZON_BUCKET_IDS) from the run's bucket rows (window 'expanding' unless asked). */
export function gateByBucket(runId: number, window: ForecastWindow = 'expanding'): BucketGate[] {
  const rows = gateRows(runId, window, false)
  return HORIZON_BUCKET_IDS.map((bucket) => ({ bucket, ...gateOf(rows.filter((r) => r.bucket === bucket)) }))
}

/** validationStatus() of the lowest-rRMSE non-benchmark method at each horizon 1..HORIZONS. */
export function validationByHorizon(runId: number, window: ForecastWindow = 'expanding'): Record<number, ValidationStatus> {
  return Object.fromEntries(gateByHorizon(runId, window).map((g) => [g.horizon, g.status]))
}

/** The method the fan shows at each horizon 1..HORIZONS: the passed method with the lowest rRMSE, else 'futures'. */
export function promotedByHorizon(runId: number, window: ForecastWindow = 'expanding'): Record<number, ForecastMethodId> {
  return Object.fromEntries(gateByHorizon(runId, window).map((g) => [g.horizon, g.promoted]))
}

/** validationStatus() of the lowest-rRMSE non-benchmark method of each bucket (the Outlook's validationByBucket). */
export function validationByBucket(runId: number, window: ForecastWindow = 'expanding'): Record<HorizonBucket, ValidationStatus> {
  return Object.fromEntries(gateByBucket(runId, window).map((g) => [g.bucket, g.status])) as Record<HorizonBucket, ValidationStatus>
}
